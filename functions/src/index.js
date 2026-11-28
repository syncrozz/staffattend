import { randomUUID } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { selectEligibleAudienceMembers } from './sessionAudience.js';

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
