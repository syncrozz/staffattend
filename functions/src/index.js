import { randomUUID } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { selectEligibleAudienceMembers } from './sessionAudience.js';
import {
  findClaimableInvitations,
  invitationDocumentId,
  normalizeInvitationEmail
} from './memberInvitations.js';

if (getApps().length === 0) initializeApp();

const db = getFirestore();
const auth = getAuth();
const REGION = 'asia-southeast1';
const BATCH_LIMIT = 400;
const ACTIVATION_LOCK_TTL_MS = 15 * 60 * 1000;
const validId = /^[a-zA-Z0-9_-]{1,128}$/;

function requireSignedIn(request) {
  const uid = request.auth?.uid;
  const token = request.auth?.token;
  if (
    !uid ||
    token?.email_verified !== true ||
    token?.firebase?.sign_in_provider !== 'google.com'
  ) {
    throw new HttpsError('unauthenticated', 'Sila log masuk dengan akaun Google institusi yang sah.');
  }
  return uid;
}

async function requireInstitutionAdmin(uid, institutionId) {
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const [institutionSnapshot, memberSnapshot, userRecord] = await Promise.all([
    db.doc(`institutions/${institutionId}`).get(),
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    auth.getUser(uid)
  ]);

  if (
    userRecord.disabled ||
    !institutionSnapshot.exists ||
    institutionSnapshot.data()?.status !== 'ACTIVE' ||
    !memberSnapshot.exists ||
    memberSnapshot.data()?.uid !== uid ||
    memberSnapshot.data()?.status !== 'ACTIVE' ||
    memberSnapshot.data()?.role !== 'INSTITUTION_ADMIN'
  ) {
    throw new HttpsError('permission-denied', 'Akses pentadbir institusi tidak dibenarkan.');
  }
}

function normalizeDepartments(value) {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new HttpsError('invalid-argument', 'Pilih sekurang-kurangnya satu bahagian.');
  }
  const departments = [...new Set(value.map((department) => {
    if (typeof department !== 'string') throw new HttpsError('invalid-argument', 'Bahagian tidak sah.');
    return department.trim();
  }).filter(Boolean))];
  if (departments.length === 0 || departments.some((department) => department.length > 120)) {
    throw new HttpsError('invalid-argument', 'Bahagian tidak sah.');
  }
  return departments;
}

function writeAudit(transaction, eventRef, actorUid, action) {
  const auditRef = eventRef.collection('auditLogs').doc();
  transaction.create(auditRef, {
    institutionId: eventRef.parent.parent.id,
    eventId: eventRef.id,
    actorUid,
    action,
    createdAt: FieldValue.serverTimestamp()
  });
}

export const createSessionDraft = onCall({ region: REGION }, async (request) => {
  const uid = requireSignedIn(request);
  const { institutionId, name } = request.data || {};
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 200) {
    throw new HttpsError('invalid-argument', 'Nama sesi diperlukan (maksimum 200 aksara).');
  }
  const targetDepartments = normalizeDepartments(request.data?.targetDepartments);
  await requireInstitutionAdmin(uid, institutionId);

  const eventRef = db.collection('institutions').doc(institutionId).collection('events').doc();
  const event = {
    id: eventRef.id,
    institutionId,
    name: name.trim(),
    targetDepartments,
    status: 'DRAFT',
    ownerUid: uid,
    createdByUid: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  };
  await db.runTransaction(async (transaction) => {
    transaction.create(eventRef, event);
    writeAudit(transaction, eventRef, uid, 'SESSION_CREATED');
  });

  return { eventId: eventRef.id };
});

export const activateSession = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const uid = requireSignedIn(request);
  const { institutionId, eventId } = request.data || {};
  if (typeof eventId !== 'string' || !validId.test(eventId)) {
    throw new HttpsError('invalid-argument', 'Sesi tidak sah.');
  }
  await requireInstitutionAdmin(uid, institutionId);

  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const lockRef = eventRef.collection('_system').doc('activation');
  const lockToken = randomUUID();
  const lockResult = await db.runTransaction(async (transaction) => {
    const [eventSnapshot, lockSnapshot] = await Promise.all([transaction.get(eventRef), transaction.get(lockRef)]);
    if (!eventSnapshot.exists) throw new HttpsError('not-found', 'Sesi tidak ditemui.');
    const event = eventSnapshot.data();
    if (event.status === 'OPEN' && event.openedAt && event.openedByUid) return 'already-open';
    if (event.status !== 'DRAFT') throw new HttpsError('failed-precondition', 'Hanya sesi DRAFT boleh diaktifkan.');
    const lock = lockSnapshot.data();
    const lockTime = lock?.startedAt instanceof Timestamp ? lock.startedAt.toMillis() : 0;
    if (lockSnapshot.exists && Date.now() - lockTime < ACTIVATION_LOCK_TTL_MS) {
      throw new HttpsError('aborted', 'Aktivasi sesi ini sedang berjalan.');
    }
    transaction.set(lockRef, { token: lockToken, actorUid: uid, startedAt: Timestamp.now() });
    return 'claimed';
  });
  if (lockResult === 'already-open') return { eventId, status: 'OPEN' };

  const eventSnapshot = await eventRef.get();
  const targetDepartments = eventSnapshot.data()?.targetDepartments;
  const staffSnapshot = await db.collection(`institutions/${institutionId}/staff`)
    .where('status', '==', 'ACTIVE')
    .get();
  const eligibleStaff = selectEligibleAudienceMembers(
    staffSnapshot.docs.map((document) => ({ id: document.id, data: document.data() })),
    targetDepartments ?? null
  );
  if (eligibleStaff.length === 0) {
    await lockRef.delete().catch(() => {});
    throw new HttpsError('failed-precondition', 'Tiada staf aktif dalam sasaran bahagian sesi ini.');
  }

  const participantCollection = eventRef.collection('participantSnapshot');
  const previousSnapshot = await participantCollection.get();
  for (let offset = 0; offset < previousSnapshot.docs.length; offset += BATCH_LIMIT) {
    const batch = db.batch();
    previousSnapshot.docs.slice(offset, offset + BATCH_LIMIT).forEach((document) => batch.delete(document.ref));
    await batch.commit();
  }

  for (let offset = 0; offset < eligibleStaff.length; offset += BATCH_LIMIT) {
    const batch = db.batch();
    eligibleStaff.slice(offset, offset + BATCH_LIMIT).forEach(({ id, data }) => {
      batch.set(participantCollection.doc(id), {
        staffId: id,
        staffName: typeof data.name === 'string' ? data.name.slice(0, 150) : '',
        staffDepartment: typeof data.department === 'string' ? data.department.slice(0, 120) : '',
        snapshotAt: FieldValue.serverTimestamp()
      });
    });
    await batch.commit();
  }

  await requireInstitutionAdmin(uid, institutionId);
  await db.runTransaction(async (transaction) => {
    const [currentEvent, currentLock] = await Promise.all([transaction.get(eventRef), transaction.get(lockRef)]);
    if (!currentEvent.exists || currentEvent.data()?.status !== 'DRAFT') {
      throw new HttpsError('failed-precondition', 'Sesi telah berubah dan tidak boleh diaktifkan.');
    }
    if (currentLock.data()?.token !== lockToken) {
      throw new HttpsError('aborted', 'Aktivasi sesi telah diambil alih oleh permintaan lain.');
    }
    transaction.update(eventRef, {
      status: 'OPEN',
      targetCount: eligibleStaff.length,
      audienceSnapshotCount: eligibleStaff.length,
      openedAt: FieldValue.serverTimestamp(),
      openedByUid: uid,
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.delete(lockRef);
    writeAudit(transaction, eventRef, uid, 'SESSION_ACTIVATED');
  });

  return { eventId, status: 'OPEN', targetCount: eligibleStaff.length };
});

export const setSessionStatus = onCall({ region: REGION }, async (request) => {
  const uid = requireSignedIn(request);
  const { institutionId, eventId, status } = request.data || {};
  if (typeof eventId !== 'string' || !validId.test(eventId) || !['CLOSED', 'ARCHIVED'].includes(status)) {
    throw new HttpsError('invalid-argument', 'Perubahan status sesi tidak sah.');
  }
  await requireInstitutionAdmin(uid, institutionId);

  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw new HttpsError('not-found', 'Sesi tidak ditemui.');
    const currentStatus = eventSnapshot.data()?.status;
    if (status === 'CLOSED' && currentStatus !== 'OPEN') {
      throw new HttpsError('failed-precondition', 'Hanya sesi OPEN boleh ditutup.');
    }
    if (status === 'ARCHIVED' && currentStatus !== 'CLOSED') {
      throw new HttpsError('failed-precondition', 'Hanya sesi CLOSED boleh diarkibkan.');
    }
    transaction.update(eventRef, {
      status,
      updatedAt: FieldValue.serverTimestamp(),
      ...(status === 'CLOSED' ? { closedAt: FieldValue.serverTimestamp(), closedByUid: uid } : {})
    });
    writeAudit(transaction, eventRef, uid, status === 'CLOSED' ? 'SESSION_CLOSED' : 'SESSION_ARCHIVED');
  });

  return { eventId, status };
});

async function requireInstitutionMemberAdmin(uid, institutionId) {
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const [institutionSnapshot, memberSnapshot, ownerSnapshot, userRecord] = await Promise.all([
    db.doc(`institutions/${institutionId}`).get(),
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    db.doc(`platformOwners/${uid}`).get(),
    auth.getUser(uid)
  ]);

  const member = memberSnapshot.data();
  const owner = ownerSnapshot.data();
  const isInstitutionAdmin = memberSnapshot.exists &&
    member?.uid === uid &&
    member?.status === 'ACTIVE' &&
    member?.role === 'INSTITUTION_ADMIN';
  const isPlatformOwner = ownerSnapshot.exists &&
    owner?.uid === uid &&
    owner?.status === 'ACTIVE' &&
    owner?.role === 'PLATFORM_OWNER';

  if (
    userRecord.disabled ||
    !institutionSnapshot.exists ||
    institutionSnapshot.data()?.status !== 'ACTIVE' ||
    (!isInstitutionAdmin && !isPlatformOwner)
  ) {
    throw new HttpsError('permission-denied', 'Akses pengurusan ahli institusi tidak dibenarkan.');
  }

  return institutionSnapshot;
}

function normalizeInvitationRole(value) {
  if (!['INSTITUTION_ADMIN', 'OPERATOR', 'VIEWER'].includes(value)) {
    throw new HttpsError('invalid-argument', 'Peranan ahli tidak sah.');
  }
  return value;
}

function invitationError(error) {
  if (error instanceof HttpsError) return error;
  if (error instanceof Error && error.message.startsWith('Emel')) {
    return new HttpsError('invalid-argument', error.message);
  }
  return new HttpsError('internal', 'Jemputan ahli tidak dapat diproses. Sila cuba lagi.');
}

async function assertNoOtherActiveMemberForEmail(institutionId, email, uid) {
  const duplicateSnapshot = await db.collection(`institutions/${institutionId}/members`)
    .where('email', '==', email)
    .get();
  if (duplicateSnapshot.docs.some((document) => document.id !== uid && document.data().status === 'ACTIVE')) {
    throw new HttpsError(
      'already-exists',
      'Emel ini terikat kepada ahli aktif dengan UID lain. Tarik balik keahlian lama dahulu.'
    );
  }
}

async function writeInstitutionMembership({
  institutionId,
  institution,
  uid,
  email,
  displayName,
  role,
  assignedByUid,
  invitationRef = null,
  requirePendingInvitation = false
}) {
  const memberRef = db.doc(`institutions/${institutionId}/members/${uid}`);
  const membershipRef = db.doc(`users/${uid}/memberships/${institutionId}`);

  await db.runTransaction(async (transaction) => {
    const reads = await Promise.all([
      transaction.get(memberRef),
      transaction.get(membershipRef),
      transaction.get(db.doc(`institutions/${institutionId}`)),
      ...(invitationRef ? [transaction.get(invitationRef)] : [])
    ]);
    const [memberSnapshot, membershipSnapshot, institutionSnapshot, invitationSnapshot] = reads;
    if (!institutionSnapshot.exists || institutionSnapshot.data()?.status !== 'ACTIVE') {
      throw new HttpsError('failed-precondition', 'Institusi tidak aktif.');
    }
    if (
      invitationRef &&
      ((invitationSnapshot.exists &&
        (invitationSnapshot.data()?.institutionId !== institutionId ||
          invitationSnapshot.data()?.email !== email)) ||
        (requirePendingInvitation &&
          (!invitationSnapshot.exists || invitationSnapshot.data()?.status !== 'PENDING')))
    ) {
      throw new HttpsError('failed-precondition', 'Jemputan ini tidak lagi aktif.');
    }

    const currentMember = memberSnapshot.data();
    if (memberSnapshot.exists && currentMember?.email?.toLowerCase() !== email) {
      throw new HttpsError('already-exists', 'UID ini telah dipautkan kepada emel lain dalam institusi.');
    }
    const now = FieldValue.serverTimestamp();
    transaction.set(memberRef, {
      uid,
      institutionId,
      email,
      displayName,
      role,
      status: 'ACTIVE',
      assignedByUid,
      ...(!memberSnapshot.exists ? { createdAt: now } : {}),
      updatedAt: now
    });
    transaction.set(membershipRef, {
      uid,
      institutionId,
      institutionName: institutionSnapshot.data().name || institution.name || institutionId,
      institutionCode: institutionSnapshot.data().code || institution.code || institutionId.toUpperCase(),
      role,
      status: 'ACTIVE',
      updatedAt: now
    });
    if (invitationRef && invitationSnapshot?.exists) {
      transaction.update(invitationRef, {
        status: 'ACCEPTED',
        acceptedUid: uid,
        acceptedAt: now,
        updatedAt: now
      });
    }
  });
}

export const createInstitutionInvitation = onCall({ region: REGION }, async (request) => {
  const actorUid = requireSignedIn(request);
  const { institutionId } = request.data || {};
  let email;
  try {
    email = normalizeInvitationEmail(request.data?.email);
  } catch (error) {
    throw invitationError(error);
  }
  const role = normalizeInvitationRole(request.data?.role);
  const requestedName = typeof request.data?.displayName === 'string'
    ? request.data.displayName.trim().slice(0, 120)
    : '';
  const institutionSnapshot = await requireInstitutionMemberAdmin(actorUid, institutionId);
  const institution = institutionSnapshot.data();
  const invitationRef = db.collection('institutionInvitations')
    .doc(invitationDocumentId(institutionId, email));

  let targetUser;
  try {
    targetUser = await auth.getUserByEmail(email);
  } catch (error) {
    if (error?.code !== 'auth/user-not-found') {
      throw invitationError(error);
    }
  }

  if (targetUser) {
    if (targetUser.disabled) {
      throw new HttpsError('failed-precondition', 'Akaun Google penerima tidak aktif.');
    }
    if (targetUser.email?.toLowerCase() !== email) {
      throw new HttpsError('permission-denied', 'Emel akaun Google tidak sepadan dengan jemputan.');
    }
    if (!targetUser.emailVerified || !targetUser.providerData.some((provider) => provider.providerId === 'google.com')) {
      throw new HttpsError('failed-precondition', 'Penerima perlu menggunakan akaun Google yang disahkan.');
    }
    await assertNoOtherActiveMemberForEmail(institutionId, email, targetUser.uid);
    const displayName = requestedName || targetUser.displayName || email.split('@')[0];
    await writeInstitutionMembership({
      institutionId,
      institution,
      uid: targetUser.uid,
      email,
      displayName,
      role,
      assignedByUid: actorUid,
      invitationRef
    });
    return { status: 'ACTIVE', email, role };
  }

  await assertNoOtherActiveMemberForEmail(institutionId, email, '');
  try {
    await db.runTransaction(async (transaction) => {
      const [currentInstitution, existingInvitation] = await Promise.all([
        transaction.get(db.doc(`institutions/${institutionId}`)),
        transaction.get(invitationRef)
      ]);
      if (!currentInstitution.exists || currentInstitution.data()?.status !== 'ACTIVE') {
        throw new HttpsError('failed-precondition', 'Institusi tidak aktif.');
      }
      const now = FieldValue.serverTimestamp();
      transaction.set(invitationRef, {
        institutionId,
        email,
        displayName: requestedName || email.split('@')[0],
        role,
        status: 'PENDING',
        invitedByUid: actorUid,
        ...(!existingInvitation.exists ? { createdAt: now } : {}),
        updatedAt: now
      });
    });
  } catch (error) {
    throw invitationError(error);
  }

  return { status: 'PENDING', email, role };
});

export const claimInstitutionInvitations = onCall({ region: REGION }, async (request) => {
  const uid = requireSignedIn(request);
  let email;
  try {
    email = normalizeInvitationEmail(request.auth?.token?.email);
  } catch (error) {
    throw new HttpsError('permission-denied', 'Akaun Google tidak mempunyai emel yang disahkan.');
  }
  const userRecord = await auth.getUser(uid);
  if (userRecord.disabled || !userRecord.emailVerified || userRecord.email?.toLowerCase() !== email) {
    throw new HttpsError('permission-denied', 'Akaun Google tidak dapat disahkan.');
  }

  const invitationSnapshot = await db.collection('institutionInvitations').where('email', '==', email).get();
  const invitations = findClaimableInvitations(
    invitationSnapshot.docs.map((document) => ({ id: document.id, ...document.data() })),
    email
  );
  let claimedCount = 0;

  for (const invitation of invitations) {
    const institutionId = invitation.institutionId;
    if (typeof institutionId !== 'string' || !validId.test(institutionId)) continue;
    const institutionSnapshot = await db.doc(`institutions/${institutionId}`).get();
    if (!institutionSnapshot.exists || institutionSnapshot.data()?.status !== 'ACTIVE') continue;
    const role = normalizeInvitationRole(invitation.role);
    await assertNoOtherActiveMemberForEmail(institutionId, email, uid);
    const displayName = invitation.displayName || userRecord.displayName || email.split('@')[0];
    await writeInstitutionMembership({
      institutionId,
      institution: institutionSnapshot.data(),
      uid,
      email,
      displayName,
      role,
      assignedByUid: invitation.invitedByUid,
      invitationRef: db.doc(`institutionInvitations/${invitation.id}`),
      requirePendingInvitation: true
    });
    claimedCount += 1;
  }

  return { claimedCount };
});

export const listInstitutionInvitations = onCall({ region: REGION }, async (request) => {
  const uid = requireSignedIn(request);
  const { institutionId } = request.data || {};
  await requireInstitutionMemberAdmin(uid, institutionId);
  const snapshot = await db.collection('institutionInvitations').where('institutionId', '==', institutionId).get();
  const invitations = snapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .filter((invitation) => invitation.status === 'PENDING')
    .map(({ id, email, displayName, role, createdAt }) => ({
      id,
      email,
      displayName,
      role,
      createdAt: createdAt?.toDate?.().toISOString() || null
    }));
  return { invitations };
});

export const cancelInstitutionInvitation = onCall({ region: REGION }, async (request) => {
  const uid = requireSignedIn(request);
  const { institutionId, invitationId } = request.data || {};
  await requireInstitutionMemberAdmin(uid, institutionId);
  if (typeof invitationId !== 'string' || !/^[a-f0-9]{64}$/.test(invitationId)) {
    throw new HttpsError('invalid-argument', 'Jemputan tidak sah.');
  }
  const invitationRef = db.doc(`institutionInvitations/${invitationId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(invitationRef);
    if (!snapshot.exists || snapshot.data()?.institutionId !== institutionId || snapshot.data()?.status !== 'PENDING') {
      throw new HttpsError('not-found', 'Jemputan aktif tidak ditemui.');
    }
    transaction.update(invitationRef, {
      status: 'REVOKED',
      revokedByUid: uid,
      revokedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { status: 'REVOKED' };
});
