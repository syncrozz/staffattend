import { createHash, randomUUID } from 'node:crypto';
import { buildInitialPsadCredential } from './psadSecurity.js';

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_DUPLICATE_MAPPINGS = 100;
export const PSAD_ACTIVATION_AUTH_MAX_AGE_MS = 10 * 60 * 1000;

export function normalizePsadStaffEmail(value) {
  if (typeof value !== 'string') throw new Error('A registered staff email is required.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new Error('A valid registered staff email is required.');
  }
  return email;
}

export function assertVerifiedPsadActivationIdentity(userRecord, registeredEmail) {
  if (!userRecord || userRecord.disabled || userRecord.emailVerified !== true) {
    throw new Error('An enabled Firebase account with a verified email is required.');
  }
  const email = normalizePsadStaffEmail(userRecord.email);
  if (email !== normalizePsadStaffEmail(registeredEmail)) {
    throw new Error('The verified email does not match the registered staff email.');
  }
  return email;
}

export function assertRecentPsadActivationAuthTime(authTime, { now = Date.now(), maxAgeMs = PSAD_ACTIVATION_AUTH_MAX_AGE_MS } = {}) {
  const authTimeMs = typeof authTime === 'number' ? authTime * 1000 : NaN;
  if (!Number.isFinite(authTimeMs) || authTimeMs > now || now - authTimeMs > maxAgeMs) {
    throw new Error('Recent Firebase authentication is required to activate PSAD.');
  }
  return authTimeMs;
}

function emailDigest(email) {
  return createHash('sha256').update(email).digest('hex');
}

function auditRef(db, institutionId) {
  return db.doc(`institutions/${institutionId}/psadCredentialAudit/${randomUUID()}`);
}

function staffCollectionPath(institutionId) {
  return `institutions/${institutionId}/staff`;
}

function staffCredentialPath(institutionId, staffId) {
  return `institutions/${institutionId}/psadCredentials/${staffId}`;
}

function emailMappingPath(institutionId, digest) {
  return `institutions/${institutionId}/psadStaffEmailMappings/${digest}`;
}

function matchingActiveStaff(staffSnapshot, email) {
  return (staffSnapshot.docs || []).filter((document) => {
    const data = document.data() || {};
    if (data.status !== 'ACTIVE') return false;
    try {
      return normalizePsadStaffEmail(data.email) === email;
    } catch {
      return false;
    }
  });
}

function isValidStaffSnapshot(snapshot, institutionId, staffId) {
  const data = snapshot?.data?.();
  return Boolean(
    snapshot?.exists && data && data.id === staffId && data.institutionId === institutionId &&
    data.status === 'ACTIVE' && VALID_ID.test(snapshot.id || '')
  );
}

function credentialFieldsMatch(credential, institutionId, staffId) {
  return credential?.institutionId === institutionId && credential?.staffId === staffId;
}

function makeAuditEntry({ institutionId, staffId, actorUid = null, action, reason, now }) {
  return {
    institutionId,
    staffId,
    action,
    reason,
    actorType: actorUid ? 'USER' : 'SYSTEM',
    ...(actorUid ? { actorUid } : {}),
    createdAt: now
  };
}

/**
 * Server-side, idempotent provisioning. The transaction re-reads the staff row and
 * all institution staff so a duplicate normalized email fails closed even when
 * multiple document triggers run concurrently.
 */
export async function provisionPsadStaffCredential({
  db,
  institutionId,
  staffId,
  pepper,
  actorUid = null,
  now = new Date()
}) {
  if (!db || !VALID_ID.test(institutionId || '') || !VALID_ID.test(staffId || '')) {
    throw new Error('Invalid PSAD provisioning document path.');
  }
  const staffRef = db.doc(`${staffCollectionPath(institutionId)}/${staffId}`);
  const credentialRef = db.doc(staffCredentialPath(institutionId, staffId));
  const staffCollection = db.collection(staffCollectionPath(institutionId));
  const result = await db.runTransaction(async (transaction) => {
    const [staffSnapshot, allStaffSnapshot, credentialSnapshot] = await Promise.all([
      transaction.get(staffRef),
      transaction.get(staffCollection),
      transaction.get(credentialRef)
    ]);
    const currentCredential = credentialSnapshot.exists ? credentialSnapshot.data() : null;
    const oldMappingRef = currentCredential?.emailDigest
      ? db.doc(emailMappingPath(institutionId, currentCredential.emailDigest))
      : null;
    const currentEmail = staffSnapshot.exists ? staffSnapshot.data()?.email : null;
    let normalizedEmail = null;
    try { normalizedEmail = normalizePsadStaffEmail(currentEmail); } catch { /* inactive/invalid staff are revoked below */ }
    const nextDigest = normalizedEmail ? emailDigest(normalizedEmail) : null;
    const newMappingRef = nextDigest ? db.doc(emailMappingPath(institutionId, nextDigest)) : null;
    const mappingRefs = new Map();
    for (const ref of [oldMappingRef, newMappingRef]) {
      if (ref && !mappingRefs.has(ref.path)) mappingRefs.set(ref.path, await transaction.get(ref));
    }

    const validActiveStaff = isValidStaffSnapshot(staffSnapshot, institutionId, staffId);
    if (!validActiveStaff || !normalizedEmail) {
      if (credentialSnapshot.exists) transaction.delete(credentialRef);
      const oldMapping = oldMappingRef ? mappingRefs.get(oldMappingRef.path) : null;
      if (oldMapping?.exists && oldMapping.data()?.staffId === staffId) transaction.delete(oldMappingRef);
      const currentMapping = newMappingRef ? mappingRefs.get(newMappingRef.path) : null;
      if (currentMapping?.exists && currentMapping.data()?.staffId === staffId &&
          newMappingRef.path !== oldMappingRef?.path) transaction.delete(newMappingRef);
      if (credentialSnapshot.exists) {
        transaction.create(auditRef(db, institutionId), makeAuditEntry({
          institutionId, staffId, actorUid, action: 'CREDENTIAL_REVOKED', reason: 'STAFF_INACTIVE_OR_INVALID', now
        }));
      }
      return { status: 'INACTIVE' };
    }

    const matches = matchingActiveStaff(allStaffSnapshot, normalizedEmail);
    if (matches.length > MAX_DUPLICATE_MAPPINGS) {
      throw new Error('Duplicate staff email mapping exceeds the safe transaction limit.');
    }
    const mappingSnapshot = mappingRefs.get(newMappingRef.path);
    const mappingOwner = mappingSnapshot?.exists ? mappingSnapshot.data()?.staffId : null;
    const duplicateMapping = matches.length !== 1 || matches[0]?.id !== staffId ||
      (mappingOwner && mappingOwner !== staffId && matches.some((item) => item.id === mappingOwner));

    if (duplicateMapping) {
      const duplicateCredentialRefs = matches.map((document) =>
        db.doc(staffCredentialPath(institutionId, document.id))
      );
      const duplicateCredentialSnapshots = await Promise.all(duplicateCredentialRefs.map((ref) => transaction.get(ref)));
      transaction.set(newMappingRef, {
        institutionId,
        status: 'DUPLICATE',
        updatedAt: now
      });
      let removedCredential = false;
      duplicateCredentialRefs.forEach((ref, index) => {
        const snapshot = duplicateCredentialSnapshots[index];
        if (snapshot.exists) {
          removedCredential = true;
          transaction.delete(ref);
        }
      });
      const oldMapping = oldMappingRef ? mappingRefs.get(oldMappingRef.path) : null;
      if (oldMappingRef && oldMappingRef.path !== newMappingRef.path &&
          oldMapping?.exists && oldMapping.data()?.staffId === staffId) transaction.delete(oldMappingRef);
      if (mappingSnapshot?.data()?.status !== 'DUPLICATE' || removedCredential) {
        transaction.create(auditRef(db, institutionId), makeAuditEntry({
          institutionId, staffId, actorUid, action: 'CREDENTIAL_PROVISIONING_BLOCKED', reason: 'DUPLICATE_EMAIL_MAPPING', now
        }));
      }
      return { status: 'DUPLICATE' };
    }

    if (oldMappingRef && oldMappingRef.path !== newMappingRef.path) {
      const oldMapping = mappingRefs.get(oldMappingRef.path);
      if (oldMapping?.exists && oldMapping.data()?.staffId === staffId) transaction.delete(oldMappingRef);
    }
    transaction.set(newMappingRef, {
      institutionId,
      staffId,
      status: 'UNIQUE',
      updatedAt: now
    });

    const emailChanged = currentCredential && currentCredential.emailDigest !== nextDigest;
    if (!credentialSnapshot.exists || emailChanged || !credentialFieldsMatch(currentCredential, institutionId, staffId)) {
      // Hash only after eligibility and uniqueness are transactionally established.
      const initialCredential = await buildInitialPsadCredential({ institutionId, staffId, pepper, now });
      const nextCredential = {
        ...initialCredential,
        emailDigest: nextDigest,
        activationStatus: 'PENDING_EMAIL_VERIFICATION',
        activatedUid: null,
        activatedAt: null,
        ...(currentCredential ? {
          pinVersion: Math.max(1, Number(currentCredential.pinVersion) || 0) + 1,
          createdAt: currentCredential.createdAt || now
        } : {})
      };
      transaction.set(credentialRef, nextCredential);
      transaction.create(auditRef(db, institutionId), makeAuditEntry({
        institutionId,
        staffId,
        actorUid,
        action: emailChanged ? 'CREDENTIAL_EMAIL_REBOUND' : 'CREDENTIAL_PROVISIONED',
        reason: emailChanged ? 'REGISTERED_EMAIL_CHANGED' : 'ACTIVE_STAFF_MAPPING',
        now
      }));
      return { status: 'PROVISIONED' };
    }
    return { status: 'ALREADY_PROVISIONED' };
  });

  return result;
}

/**
 * Activates a pending credential only after the caller has proved current email
 * ownership. The unique staff mapping is rechecked transactionally; clients never
 * provide a staff ID, credential path, activation token, or email authority.
 */
export async function activatePsadCredentialForVerifiedEmail({
  db,
  institutionId,
  email,
  uid,
  now = new Date()
}) {
  const normalizedEmail = normalizePsadStaffEmail(email);
  if (!db || !VALID_ID.test(institutionId || '') || !VALID_ID.test(uid || '')) {
    throw new Error('Invalid PSAD activation context.');
  }
  return db.runTransaction(async (transaction) => {
    const institutionRef = db.doc(`institutions/${institutionId}`);
    const staffCollection = db.collection(staffCollectionPath(institutionId));
    const [institutionSnapshot, staffSnapshot] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(staffCollection)
    ]);
    if (!institutionSnapshot?.exists || institutionSnapshot.data()?.status !== 'ACTIVE') {
      throw new Error('Institution is unavailable or inactive.');
    }
    const matches = matchingActiveStaff(staffSnapshot, normalizedEmail);
    if (matches.length !== 1) throw new Error('Registered staff mapping is unavailable or ambiguous.');
    const staffId = matches[0].id;
    if (!VALID_ID.test(staffId)) throw new Error('Registered staff mapping is invalid.');
    const staffRef = db.doc(`${staffCollectionPath(institutionId)}/${staffId}`);
    const credentialRef = db.doc(staffCredentialPath(institutionId, staffId));
    const [currentStaff, credentialSnapshot] = await Promise.all([
      transaction.get(staffRef), transaction.get(credentialRef)
    ]);
    if (!isValidStaffSnapshot(currentStaff, institutionId, staffId) ||
      normalizePsadStaffEmail(currentStaff.data()?.email) !== normalizedEmail || !credentialSnapshot.exists) {
      throw new Error('Registered staff credential is unavailable.');
    }
    const credential = credentialSnapshot.data();
    if (!credentialFieldsMatch(credential, institutionId, staffId)) {
      throw new Error('Registered staff credential is invalid.');
    }
    if (credential.emailDigest !== emailDigest(normalizedEmail) || credential.mustChangePin !== true) {
      throw new Error('Registered staff credential is not ready for email activation.');
    }
    if (credential.activationStatus === 'ACTIVE' && credential.activatedUid === uid) {
      return { status: 'ALREADY_ACTIVE', staffId };
    }
    if (credential.activationStatus !== 'PENDING_EMAIL_VERIFICATION' || credential.activatedUid) {
      throw new Error('Credential has already been activated by another account or is unavailable.');
    }
    transaction.set(credentialRef, {
      activationStatus: 'ACTIVE',
      activatedUid: uid,
      activatedAt: now,
      updatedAt: now
    }, { merge: true });
    transaction.create(auditRef(db, institutionId), makeAuditEntry({
      institutionId, staffId, actorUid: uid, action: 'CREDENTIAL_ACTIVATED', reason: 'VERIFIED_REGISTERED_EMAIL', now
    }));
    return { status: 'ACTIVATED', staffId };
  });
}
