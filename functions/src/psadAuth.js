import { createHash, randomUUID } from 'node:crypto';
import {
  buildFailedPinAttemptUpdate,
  buildPinChangeCredentialUpdate,
  buildSuccessfulPinAuthUpdate,
  evaluatePsadBruteForceState,
  validatePsadPinFormat,
  verifyPsadPin
} from './psadSecurity.js';
import { normalizePsadStaffEmail } from './psadProvisioning.js';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const IP_RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60 * 1000;

function psadError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function genericLoginError() {
  return psadError('unauthenticated', 'Emel institusi atau PIN tidak sah.');
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function staffPath(institutionId, staffId) {
  return `institutions/${institutionId}/staff/${staffId}`;
}

function staffCollectionPath(institutionId) {
  return `institutions/${institutionId}/staff`;
}

function credentialPath(institutionId, staffId) {
  return `institutions/${institutionId}/psadCredentials/${staffId}`;
}

function auditPath(institutionId) {
  return `institutions/${institutionId}/psadCredentialAudit/${randomUUID()}`;
}

function emailDigest(email) {
  return sha256(email);
}

function rateLimitRef(db, institutionId, type, value) {
  return db.doc(`institutions/${institutionId}/psadLoginRateLimits/${type}_${sha256(value)}`);
}

function snapshotData(snapshot) {
  return snapshot?.exists ? snapshot.data() : null;
}

function activeEmailMatches(snapshot, email) {
  return (snapshot.docs || []).filter((document) => {
    const data = document.data() || {};
    if (data.status !== 'ACTIVE' || data.institutionId === undefined) return false;
    try { return normalizePsadStaffEmail(data.email) === email; } catch { return false; }
  });
}

function isRateWindowBlocked(bucket, nowMs, limit) {
  if (!bucket) return false;
  const windowStart = bucket.rateLimitWindowStart instanceof Date
    ? bucket.rateLimitWindowStart.getTime()
    : Number(bucket.rateLimitWindowStart);
  return Number.isFinite(windowStart) && nowMs - windowStart >= 0 && nowMs - windowStart < RATE_WINDOW_MS &&
    (Number(bucket.rateLimitAttempts) || 0) >= limit;
}

function buildRateWindowUpdate(bucket, now, limit = 5) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const windowStart = bucket?.rateLimitWindowStart instanceof Date
    ? bucket.rateLimitWindowStart.getTime()
    : Number(bucket?.rateLimitWindowStart);
  const activeWindow = Number.isFinite(windowStart) && nowDate.getTime() >= windowStart &&
    nowDate.getTime() - windowStart < RATE_WINDOW_MS;
  const attempts = activeWindow ? (Number(bucket?.rateLimitAttempts) || 0) + 1 : 1;
  return {
    rateLimitWindowStart: activeWindow ? new Date(windowStart) : nowDate,
    rateLimitAttempts: Math.min(attempts, limit),
    updatedAt: nowDate
  };
}

function checkCredentialIdentity({ staffDocument, credential, institutionId, staffId, uid, email }) {
  const staff = staffDocument?.data?.();
  if (!staffDocument?.exists || !staff || staff.id !== staffId || staff.institutionId !== institutionId ||
      staff.status !== 'ACTIVE' || normalizePsadStaffEmail(staff.email) !== email ||
      !credential || credential.institutionId !== institutionId || credential.staffId !== staffId ||
      credential.emailDigest !== emailDigest(email) || credential.activationStatus !== 'ACTIVE' ||
      credential.activatedUid !== uid || !Number.isInteger(credential.pinVersion) || credential.pinVersion < 1) {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  return staff;
}

function getPsadSessionClaims(request) {
  const uid = request?.auth?.uid;
  const token = request?.auth?.token;
  if (!VALID_ID.test(uid || '') || token?.psadSession !== true ||
      token?.firebase?.sign_in_provider !== 'custom' || !VALID_ID.test(token?.institutionId || '') ||
      !VALID_ID.test(token?.staffId || '') || !Number.isInteger(token?.credentialVersion) ||
      token.credentialVersion < 1 || typeof token.mustChangePin !== 'boolean') {
    throw psadError('unauthenticated', 'Sesi PSAD tidak sah.');
  }
  return { uid, institutionId: token.institutionId, staffId: token.staffId, token };
}

async function readCurrentPsadSession(transaction, db, claims, { allowMustChangePin = false } = {}) {
  const staffCollection = db.collection(staffCollectionPath(claims.institutionId));
  const staffRef = db.doc(staffPath(claims.institutionId, claims.staffId));
  const credentialRef = db.doc(credentialPath(claims.institutionId, claims.staffId));
  const [allStaffSnapshot, staffDocument, credentialSnapshot] = await Promise.all([
    transaction.get(staffCollection),
    transaction.get(staffRef),
    transaction.get(credentialRef)
  ]);
  const credential = snapshotData(credentialSnapshot);
  let email;
  try { email = normalizePsadStaffEmail(staffDocument.data()?.email); } catch {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  const matches = activeEmailMatches(allStaffSnapshot, email);
  if (matches.length !== 1 || matches[0].id !== claims.staffId) {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  const staff = checkCredentialIdentity({
    staffDocument,
    credential,
    institutionId: claims.institutionId,
    staffId: claims.staffId,
    uid: claims.uid,
    email
  });
  if (claims.token.credentialVersion !== credential.pinVersion ||
      claims.token.mustChangePin !== credential.mustChangePin) {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  if (credential.mustChangePin && !allowMustChangePin) {
    throw psadError('failed-precondition', 'Tukar PIN sebelum menggunakan fungsi PSAD.');
  }
  return { staff, credential, staffRef, credentialRef, email };
}

function tokenClaims({ institutionId, staffId, credential }) {
  return {
    psadSession: true,
    institutionId,
    staffId,
    credentialVersion: credential.pinVersion,
    mustChangePin: Boolean(credential.mustChangePin)
  };
}

async function assertActivatedFirebaseAccount(auth, uid, registeredEmail) {
  let userRecord;
  try { userRecord = await auth.getUser(uid); } catch {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  let verifiedEmail;
  try { verifiedEmail = normalizePsadStaffEmail(userRecord.email); } catch {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
  if (userRecord.disabled || userRecord.emailVerified !== true || verifiedEmail !== registeredEmail) {
    throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
  }
}

/**
 * Authenticates only by tenant + normalized registered email + PIN. Rate buckets
 * are transactionally reserved before scrypt work; the account lockout itself is
 * incremented transactionally after a failed PIN check.
 */
export async function authenticatePsadPin({
  db,
  auth,
  institutionId,
  email: rawEmail,
  pin,
  pepper,
  ipAddress,
  now = new Date()
}) {
  if (!db || !auth || !VALID_ID.test(institutionId || '')) throw genericLoginError();
  let email;
  try { email = normalizePsadStaffEmail(rawEmail); } catch { throw genericLoginError(); }
  if (typeof pin !== 'string' || !/^\d{4}$/.test(pin)) throw genericLoginError();
  const nowDate = now instanceof Date ? now : new Date(now);
  const ip = typeof ipAddress === 'string' && ipAddress.trim() ? ipAddress.trim().slice(0, 128) : 'unavailable';
  const emailRateRef = rateLimitRef(db, institutionId, 'email', email);
  const ipRateRef = rateLimitRef(db, institutionId, 'ip', ip);
  const staffCollection = db.collection(staffCollectionPath(institutionId));

  const reservation = await db.runTransaction(async (transaction) => {
    const staffSnapshot = await transaction.get(staffCollection);
    const [emailRateSnapshot, ipRateSnapshot] = await Promise.all([
      transaction.get(emailRateRef), transaction.get(ipRateRef)
    ]);
    const matches = activeEmailMatches(staffSnapshot, email);
    let staffId = null;
    let credentialRef = null;
    let credentialSnapshot = null;
    if (matches.length === 1 && matches[0].id && VALID_ID.test(matches[0].id)) {
      staffId = matches[0].id;
      credentialRef = db.doc(credentialPath(institutionId, staffId));
      credentialSnapshot = await transaction.get(credentialRef);
    }
    const emailRate = snapshotData(emailRateSnapshot);
    const ipRate = snapshotData(ipRateSnapshot);
    const credential = snapshotData(credentialSnapshot);
    const nowMs = nowDate.getTime();
    const isBlocked = evaluatePsadBruteForceState(emailRate, { now: nowDate }).blocked ||
      isRateWindowBlocked(ipRate, nowMs, IP_RATE_LIMIT) ||
      (credential && evaluatePsadBruteForceState(credential, { now: nowDate }).blocked);
    if (isBlocked) return { status: 'BLOCKED' };

    transaction.set(emailRateRef, {
      institutionId,
      bucketType: 'EMAIL',
      ...buildRateWindowUpdate(emailRate, nowDate, 5)
    }, { merge: true });
    transaction.set(ipRateRef, {
      institutionId,
      bucketType: 'IP',
      ...buildRateWindowUpdate(ipRate, nowDate, IP_RATE_LIMIT)
    }, { merge: true });

    if (matches.length !== 1 || !credential || credential.institutionId !== institutionId ||
        credential.staffId !== staffId || credential.emailDigest !== emailDigest(email) ||
        credential.activationStatus !== 'ACTIVE' || !credential.activatedUid ||
        credential.mustChangePin !== true && credential.mustChangePin !== false) {
      return { status: 'INVALID' };
    }
    const matchedStaff = matches[0].data() || {};
    if (matchedStaff.id !== staffId || matchedStaff.institutionId !== institutionId) {
      return { status: 'INVALID' };
    }
    return { status: 'READY', staffId, credentialRef, credential };
  });

  if (reservation.status !== 'READY') throw genericLoginError();
  // A missing/short Secret Manager pepper throws before any token can be issued.
  const pinMatches = await verifyPsadPin(pin, reservation.credential, { pepper });
  if (!pinMatches) {
    await db.runTransaction(async (transaction) => {
      const currentSnapshot = await transaction.get(reservation.credentialRef);
      if (!currentSnapshot.exists) return;
      const current = currentSnapshot.data();
      if (current.pinVersion !== reservation.credential.pinVersion || current.pinHash !== reservation.credential.pinHash) return;
      if (evaluatePsadBruteForceState(current, { now: nowDate }).blocked) return;
      transaction.update(reservation.credentialRef, buildFailedPinAttemptUpdate(current, { now: nowDate }));
    });
    throw genericLoginError();
  }

  const authenticated = await db.runTransaction(async (transaction) => {
    const [allStaffSnapshot, staffDocument, currentCredentialSnapshot] = await Promise.all([
      transaction.get(staffCollection),
      transaction.get(db.doc(staffPath(institutionId, reservation.staffId))),
      transaction.get(reservation.credentialRef)
    ]);
    const currentCredential = snapshotData(currentCredentialSnapshot);
    const staffMatches = activeEmailMatches(allStaffSnapshot, email);
    if (staffMatches.length !== 1 || staffMatches[0].id !== reservation.staffId ||
        !currentCredential || currentCredential.pinVersion !== reservation.credential.pinVersion ||
        currentCredential.pinHash !== reservation.credential.pinHash) {
      throw genericLoginError();
    }
    checkCredentialIdentity({
      staffDocument,
      credential: currentCredential,
      institutionId,
      staffId: reservation.staffId,
      uid: currentCredential.activatedUid,
      email
    });
    transaction.update(reservation.credentialRef, buildSuccessfulPinAuthUpdate({ now: nowDate }));
    return currentCredential;
  });

  await assertActivatedFirebaseAccount(auth, authenticated.activatedUid, email);
  const customToken = await auth.createCustomToken(authenticated.activatedUid, tokenClaims({
    institutionId,
    staffId: reservation.staffId,
    credential: authenticated
  }));
  return {
    customToken,
    mustChangePin: authenticated.mustChangePin,
    credentialVersion: authenticated.pinVersion
  };
}

/** Revalidates tenant, current staff row, uniqueness, activation and pinVersion on every PSAD callable. */
export async function requirePsadStaffSession({ db, auth, request, allowMustChangePin = false }) {
  const claims = getPsadSessionClaims(request);
  const session = await db.runTransaction((transaction) => readCurrentPsadSession(transaction, db, claims, { allowMustChangePin }));
  await assertActivatedFirebaseAccount(auth, claims.uid, session.email);
  return session;
}

export async function changePsadStaffPin({
  db,
  auth,
  request,
  currentPin,
  newPin,
  pepper,
  now = new Date()
}) {
  const claims = getPsadSessionClaims(request);
  const currentSession = await db.runTransaction((transaction) =>
    readCurrentPsadSession(transaction, db, claims, { allowMustChangePin: true })
  );
  await assertActivatedFirebaseAccount(auth, claims.uid, currentSession.email);
  if (typeof currentPin !== 'string' || typeof newPin !== 'string' || !/^\d{4}$/.test(currentPin) || !/^\d{4}$/.test(newPin)) {
    throw psadError('invalid-argument', 'PIN semasa dan PIN baharu mesti mengandungi empat digit.');
  }
  try {
    validatePsadPinFormat(newPin, { rejectInitialPin: true });
  } catch (error) {
    throw psadError('invalid-argument', error.message);
  }
  if (currentPin === newPin) throw psadError('invalid-argument', 'PIN baharu mesti berbeza daripada PIN semasa.');
  if (!await verifyPsadPin(currentPin, currentSession.credential, { pepper })) {
    throw psadError('permission-denied', 'PIN semasa tidak sah.');
  }
  const nowDate = now instanceof Date ? now : new Date(now);
  const pinUpdate = await buildPinChangeCredentialUpdate({
    currentCredential: currentSession.credential,
    newPin,
    staffId: claims.staffId,
    pepper,
    now: nowDate
  });

  const changedCredential = await db.runTransaction(async (transaction) => {
    const latest = await readCurrentPsadSession(transaction, db, claims, { allowMustChangePin: true });
    if (latest.credential.pinHash !== currentSession.credential.pinHash ||
        latest.credential.pinVersion !== currentSession.credential.pinVersion) {
      throw psadError('unauthenticated', 'Sesi PSAD tidak lagi sah.');
    }
    transaction.update(latest.credentialRef, pinUpdate);
    transaction.create(db.doc(auditPath(claims.institutionId)), {
      institutionId: claims.institutionId,
      staffId: claims.staffId,
      actorUid: claims.uid,
      actorType: 'USER',
      action: 'CREDENTIAL_PIN_CHANGED',
      reason: latest.credential.mustChangePin ? 'FIRST_LOGIN_PIN_CHANGE' : 'SELF_SERVICE_PIN_CHANGE',
      createdAt: nowDate
    });
    return { ...latest.credential, ...pinUpdate };
  });

  const customToken = await auth.createCustomToken(claims.uid, tokenClaims({
    institutionId: claims.institutionId,
    staffId: claims.staffId,
    credential: changedCredential
  }));
  return {
    customToken,
    mustChangePin: false,
    credentialVersion: changedCredential.pinVersion
  };
}
