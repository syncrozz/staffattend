import { randomUUID } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldPath, FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import { defineSecret } from 'firebase-functions/params';
import { selectEligibleAudienceMembers } from './sessionAudience.js';
import {
  ASSIGNABLE_INVITATION_ROLES,
  findClaimableInvitations,
  invitationDocumentId,
  isDeprecatedInvitationRole,
  normalizeInvitationEmail,
  partitionInvitationsForClaim,
  resolveRequiredProvider
} from './memberInvitations.js';
import {
  assertSignedInRequest,
  assertVerifiedFirebaseUserRecord,
  canUserAutoActivateAdmin,
  isVerifiedPlatformOwnerRecord,
  requireVerifiedPlatformOwnerAuth,
  resolveVerifiedClaimEmail
} from './authGuard.js';
import { canTransitionSessionStatus, normalizeSessionName } from './sessionLifecycle.js';
import {
  prepareSessionCloseReportSlugInTransaction
} from './reportSlug.js';
import {
  assertSessionOperationAvailable,
  executeDeleteSessionOperation,
  executeResumeSessionNameOperation,
  executeUpdateSessionNameOperation
} from './sessionOperations.js';
import { resolvePublicSessionReport } from './publicSessionReport.js';
import {
  activatePsadCredentialForVerifiedEmail,
  assertRecentPsadActivationAuthTime,
  assertVerifiedPsadActivationIdentity,
  provisionPsadStaffCredential
} from './psadProvisioning.js';
import {
  authenticatePsadPin,
  changePsadStaffPin as executePsadPinChange
} from './psadAuth.js';
import { PSAD_PIN_PEPPER_SECRET_NAME } from './psadSecurity.js';
import {
  buildSessionDraftDocument,
  normalizeEventCategory,
  resolveInstitutionTimezone
} from './eventDate.js';
import {
  evaluateInstitutionAdminAccess,
  isAcceptedAdminAppointmentValid,
  normalizeAuthEmail
} from './institutionAdminAuth.js';
import {
  canDepartmentManagerActivateEvent,
  canDepartmentManagerManageEvent,
  isDepartmentSelectionAllowedForManager,
  normalizeManagedDepartments
} from './departmentManager.js';
import {
  accessRequestDocumentId,
  evaluateInstitutionAccessState,
  executeApproveAccessRequestTransaction,
  executeRejectAccessRequestTransaction,
  extractVerifiedRequesterIdentity,
  filterAndSummarizeAccessRequests,
  pickPublicInstitutionSummary,
  resolveInstitutionRecordBySlug,
  serializeAccessRequest,
  validateApproveAccessRequestPayload,
  validateListAccessRequestsPayload,
  validateRejectAccessRequestPayload,
  validateSubmitAccessRequestPayload
} from './accessRequests.js';
import {
  executeRevokeInstitutionMemberTransaction,
  validateRevokeInstitutionMemberPayload
} from './memberRevocation.js';
import {
  authorizeAttendanceReportActor,
  executeAuthorizedAttendanceReport,
  validateAttendanceReportRequest
} from './attendanceReports.js';
import {
  executeManageAttendanceRecord,
  fetchAttendanceRecordAuditHistory,
  validateManageAttendancePayload
} from './attendanceManagement.js';

if (getApps().length === 0) initializeApp();

const db = getFirestore();
const auth = getAuth();
const REGION = 'asia-southeast1';
const BATCH_LIMIT = 400;
const PSAD_BACKFILL_PAGE_SIZE = 100;
const psadPinPepper = defineSecret(PSAD_PIN_PEPPER_SECRET_NAME);
const ACTIVATION_LOCK_TTL_MS = 15 * 60 * 1000;
const validId = /^[a-zA-Z0-9_-]{1,128}$/;

function requireSignedIn(request) {
  return assertSignedInRequest(request, HttpsError);
}

async function fetchAdminInvitationSnapshot(institutionId, verifiedEmail) {
  if (!verifiedEmail) return null;
  try {
    return await db.doc(`institutionInvitations/${invitationDocumentId(institutionId, verifiedEmail)}`).get();
  } catch {
    return null;
  }
}

async function reconcileInstitutionAdminMembershipDocs({
  uid,
  institutionId,
  userRecord,
  signInProvider,
  evaluation
}) {
  if (!evaluation?.allowed || !evaluation.needsReconciliation) return;

  const verifiedEmail = evaluation.verifiedEmail || normalizeAuthEmail(userRecord?.email);
  if (!verifiedEmail) return;

  const institutionRef = db.doc(`institutions/${institutionId}`);
  const memberRef = db.doc(`institutions/${institutionId}/members/${uid}`);
  const membershipRef = db.doc(`users/${uid}/memberships/${institutionId}`);
  const invitationRef = db.doc(`institutionInvitations/${invitationDocumentId(institutionId, verifiedEmail)}`);

  await db.runTransaction(async (transaction) => {
    const [institutionSnap, memberSnap, membershipSnap, invitationSnap] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(memberRef),
      transaction.get(membershipRef),
      transaction.get(invitationRef)
    ]);

    const recheck = evaluateInstitutionAdminAccess({
      uid,
      institutionId,
      institutionData: institutionSnap.exists ? institutionSnap.data() : null,
      memberData: memberSnap.exists ? memberSnap.data() : null,
      userMembershipData: membershipSnap.exists ? membershipSnap.data() : null,
      appointmentData: invitationSnap.exists ? invitationSnap.data() : null,
      userRecord,
      signInProvider
    });

    if (!recheck.allowed) {
      throw new HttpsError('permission-denied', 'Akses pentadbir institusi tidak dibenarkan.');
    }
    if (!recheck.needsReconciliation) return;

    const instData = institutionSnap.data() || {};
    const invData = invitationSnap.exists ? invitationSnap.data() : null;
    const memberData = memberSnap.exists ? memberSnap.data() : null;
    const displayName = (
      memberData?.displayName ||
      invData?.displayName ||
      userRecord?.displayName ||
      verifiedEmail.split('@')[0] ||
      'Admin'
    ).slice(0, 120);
    const assignedByUid =
      memberData?.assignedByUid ||
      invData?.appointedByUid ||
      invData?.invitedByUid ||
      uid;
    const now = FieldValue.serverTimestamp();

    if (recheck.reconcileMember) {
      transaction.set(
        memberRef,
        {
          uid,
          institutionId,
          email: verifiedEmail,
          displayName,
          role: 'INSTITUTION_ADMIN',
          status: 'ACTIVE',
          assignedByUid,
          ...(!memberSnap.exists || !memberData?.createdAt ? { createdAt: now } : {}),
          updatedAt: now
        },
        { merge: true }
      );
    }

    if (recheck.reconcileUserMembership) {
      transaction.set(membershipRef, {
        uid,
        institutionId,
        institutionName: instData.name || institutionId,
        institutionCode: instData.code || institutionId.toUpperCase(),
        role: 'INSTITUTION_ADMIN',
        status: 'ACTIVE',
        updatedAt: now
      });
    }
  });
}

async function requireInstitutionAdmin(uid, institutionId, signInProvider = null) {
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const [institutionSnapshot, memberSnapshot, userMembershipSnapshot, userRecord] = await Promise.all([
    db.doc(`institutions/${institutionId}`).get(),
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    db.doc(`users/${uid}/memberships/${institutionId}`).get(),
    auth.getUser(uid)
  ]);

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    signInProvider,
    HttpsError,
    'permission-denied'
  );
  const invitationSnapshot = await fetchAdminInvitationSnapshot(institutionId, verifiedRecord.email);

  const evaluation = evaluateInstitutionAdminAccess({
    uid,
    institutionId,
    institutionData: institutionSnapshot.exists ? institutionSnapshot.data() : null,
    memberData: memberSnapshot.exists ? memberSnapshot.data() : null,
    userMembershipData: userMembershipSnapshot.exists ? userMembershipSnapshot.data() : null,
    appointmentData: invitationSnapshot?.exists ? invitationSnapshot.data() : null,
    userRecord,
    signInProvider
  });

  if (!evaluation.allowed) {
    throw new HttpsError('permission-denied', 'Akses pentadbir institusi tidak dibenarkan.');
  }

  if (evaluation.needsReconciliation) {
    await reconcileInstitutionAdminMembershipDocs({
      uid,
      institutionId,
      userRecord,
      signInProvider,
      evaluation
    });
  }
}

async function requireSessionActor(uid, institutionId, signInProvider = null, tokenEmail = null) {
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const normalizedTokenEmail = normalizeAuthEmail(tokenEmail);
  const [institutionSnapshot, memberSnapshot, userMembershipSnapshot, userRecord, prefetchedInvitationSnapshot] = await Promise.all([
    db.doc(`institutions/${institutionId}`).get(),
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    db.doc(`users/${uid}/memberships/${institutionId}`).get(),
    auth.getUser(uid),
    normalizedTokenEmail
      ? fetchAdminInvitationSnapshot(institutionId, normalizedTokenEmail)
      : Promise.resolve(null)
  ]);

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    signInProvider,
    HttpsError,
    'permission-denied'
  );
  const verifiedEmail = normalizeAuthEmail(verifiedRecord.email || userRecord?.email);
  const invitationSnapshot =
    normalizedTokenEmail && verifiedEmail === normalizedTokenEmail
      ? prefetchedInvitationSnapshot
      : await fetchAdminInvitationSnapshot(institutionId, verifiedRecord.email);

  const institutionData = institutionSnapshot.exists ? institutionSnapshot.data() : null;
  const memberData = memberSnapshot.exists ? memberSnapshot.data() : null;

  const evaluation = evaluateInstitutionAdminAccess({
    uid,
    institutionId,
    institutionData,
    memberData,
    userMembershipData: userMembershipSnapshot.exists ? userMembershipSnapshot.data() : null,
    appointmentData: invitationSnapshot?.exists ? invitationSnapshot.data() : null,
    userRecord,
    signInProvider
  });

  if (evaluation.allowed) {
    if (evaluation.needsReconciliation) {
      await reconcileInstitutionAdminMembershipDocs({
        uid,
        institutionId,
        userRecord,
        signInProvider,
        evaluation
      });
    }
    return { role: 'INSTITUTION_ADMIN', managedDepartments: null, institutionData };
  }

  const memberEmailMatches =
    !memberData?.email || normalizeAuthEmail(memberData.email) === verifiedEmail;

  if (
    institutionData?.status === 'ACTIVE' &&
    memberData &&
    memberData.uid === uid &&
    memberData.status === 'ACTIVE' &&
    memberData.role === 'DEPARTMENT_MANAGER' &&
    memberEmailMatches
  ) {
    const managedDepartments = normalizeManagedDepartments(memberData.managedDepartments);
    if (managedDepartments.length === 0) {
      throw new HttpsError(
        'permission-denied',
        'Akaun Pengurus Jabatan belum mempunyai jabatan yang ditetapkan.'
      );
    }
    return { role: 'DEPARTMENT_MANAGER', managedDepartments, institutionData };
  }

  throw new HttpsError('permission-denied', 'Akses pengurusan sesi tidak dibenarkan.');
}

function assertCanManageExistingEvent(actor, uid, eventData) {
  if (actor.role === 'INSTITUTION_ADMIN') return;
  if (
    actor.role === 'DEPARTMENT_MANAGER' &&
    canDepartmentManagerManageEvent({
      actorUid: uid,
      managedDepartments: actor.managedDepartments,
      eventData
    })
  ) {
    return;
  }
  throw new HttpsError('permission-denied', 'Anda hanya dibenarkan mengurus sesi jabatan anda sendiri.');
}

function assertCanActivateSession(actor, eventData) {
  if (actor.role === 'INSTITUTION_ADMIN') return;
  if (
    actor.role === 'DEPARTMENT_MANAGER' &&
    canDepartmentManagerActivateEvent({
      managedDepartments: actor.managedDepartments,
      eventData
    })
  ) {
    return;
  }
  throw new HttpsError('permission-denied', 'Anda hanya dibenarkan mengaktifkan sesi untuk jabatan di bawah pengurusan anda.');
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

async function commitParallelBatches(items, applyItem) {
  const commits = [];
  for (let offset = 0; offset < items.length; offset += BATCH_LIMIT) {
    const batch = db.batch();
    items.slice(offset, offset + BATCH_LIMIT).forEach((item) => applyItem(batch, item));
    commits.push(batch.commit());
  }
  if (commits.length > 0) {
    await Promise.all(commits);
  }
}

async function writeParticipantSnapshot(participantCollection, eligibleStaff) {
  await commitParallelBatches(eligibleStaff, (batch, { id, data }) => {
    batch.set(participantCollection.doc(id), {
      staffId: id,
      staffName: typeof data.name === 'string' ? data.name.slice(0, 150) : '',
      staffDepartment: typeof data.department === 'string' ? data.department.slice(0, 120) : '',
      snapshotAt: FieldValue.serverTimestamp()
    });
  });
}

function assertActorStillActiveInTransaction(actor, uid, memberSnapshot) {
  const memberData = memberSnapshot.exists ? memberSnapshot.data() : null;
  if (!memberData || memberData.uid !== uid || memberData.status !== 'ACTIVE') {
    throw new HttpsError('permission-denied', 'Akses pengurusan sesi telah berubah atau dibatalkan.');
  }
  if (actor.role === 'INSTITUTION_ADMIN' && memberData.role !== 'INSTITUTION_ADMIN') {
    throw new HttpsError('permission-denied', 'Akses pentadbir institusi tidak lagi aktif.');
  }
  if (actor.role === 'DEPARTMENT_MANAGER') {
    if (memberData.role !== 'DEPARTMENT_MANAGER') {
      throw new HttpsError('permission-denied', 'Akses pengurus jabatan tidak lagi aktif.');
    }
    const latestDepartments = normalizeManagedDepartments(memberData.managedDepartments);
    if (latestDepartments.length === 0) {
      throw new HttpsError('permission-denied', 'Akaun Pengurus Jabatan belum mempunyai jabatan yang ditetapkan.');
    }
    return { ...actor, managedDepartments: latestDepartments };
  }
  return actor;
}

export const createSessionDraft = onCall({ region: REGION, memory: '512MiB', concurrency: 80 }, async (request) => {
  const { uid, email, signInProvider } = requireSignedIn(request);
  return executeCreateSessionDraft({
    uid,
    email,
    signInProvider,
    institutionId: request.data?.institutionId,
    name: request.data?.name,
    rawCategory: request.data?.category,
    rawTargetDepartments: request.data?.targetDepartments
  });
});

async function executeCreateSessionDraft({
  uid,
  email,
  signInProvider,
  institutionId,
  name,
  rawCategory,
  rawTargetDepartments
}) {
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 200) {
    throw new HttpsError('invalid-argument', 'Nama sesi diperlukan (maksimum 200 aksara).');
  }
  const category = normalizeEventCategory(rawCategory);
  if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '' && !category) {
    throw new HttpsError('invalid-argument', 'Jenis aktiviti tidak sah.');
  }
  const targetDepartments = normalizeDepartments(rawTargetDepartments);
  const actor = await requireSessionActor(uid, institutionId, signInProvider, email);
  if (
    actor.role === 'DEPARTMENT_MANAGER' &&
    !isDepartmentSelectionAllowedForManager(actor.managedDepartments, targetDepartments)
  ) {
    throw new HttpsError(
      'permission-denied',
      'Pengurus Jabatan hanya boleh mewujudkan sesi untuk jabatan yang ditetapkan.'
    );
  }

  const settingsSnapshot = await db.doc(`institutions/${institutionId}/settings/general`).get();
  const timezone = resolveInstitutionTimezone({
    institution: actor.institutionData,
    settingsTimezone: settingsSnapshot.exists ? settingsSnapshot.data()?.timezone : undefined
  });
  const createdAt = Timestamp.now();

  const eventRef = db.collection('institutions').doc(institutionId).collection('events').doc();
  const event = buildSessionDraftDocument({
    eventId: eventRef.id,
    institutionId,
    name,
    category,
    targetDepartments,
    actorUid: uid,
    timezone,
    createdAt
  });
  await db.runTransaction(async (transaction) => {
    transaction.create(eventRef, { ...event, status: 'DRAFT' });
    writeAudit(transaction, eventRef, uid, 'SESSION_CREATED');
  });

  return { eventId: eventRef.id, date: event.date };
}

export const activateSession = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB', concurrency: 80 }, async (request) => {
  const { uid, email, signInProvider } = requireSignedIn(request);
  return executeActivateSession({
    uid,
    email,
    signInProvider,
    institutionId: request.data?.institutionId,
    eventId: request.data?.eventId
  });
});

async function executeActivateSession({ uid, email, signInProvider, institutionId, eventId }) {
  if (typeof eventId !== 'string' || !validId.test(eventId)) {
    throw new HttpsError('invalid-argument', 'Sesi tidak sah.');
  }
  const actor = await requireSessionActor(uid, institutionId, signInProvider, email);

  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const lockRef = eventRef.collection('_system').doc('activation');
  const memberRef = db.doc(`institutions/${institutionId}/members/${uid}`);
  const lockToken = randomUUID();

  const lockResult = await db.runTransaction(async (transaction) => {
    const [eventSnapshot, lockSnapshot] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(lockRef)
    ]);
    if (!eventSnapshot.exists) throw new HttpsError('not-found', 'Sesi tidak ditemui.');
    const event = eventSnapshot.data();
    assertCanActivateSession(actor, event);
    if (event.status === 'OPEN' && event.openedAt && event.openedByUid) {
      return { state: 'already-open', targetDepartments: event.targetDepartments ?? null };
    }
    if (event.status !== 'DRAFT') {
      throw new HttpsError('failed-precondition', 'Hanya sesi DRAFT boleh diaktifkan.');
    }
    const lock = lockSnapshot.data();
    const lockTime = lock?.startedAt instanceof Timestamp ? lock.startedAt.toMillis() : 0;
    if (lockSnapshot.exists && Date.now() - lockTime < ACTIVATION_LOCK_TTL_MS) {
      throw new HttpsError('aborted', 'Aktivasi sesi ini sedang berjalan.');
    }
    transaction.set(lockRef, { token: lockToken, actorUid: uid, startedAt: Timestamp.now() });
    return { state: 'claimed', targetDepartments: event.targetDepartments ?? null };
  });
  if (lockResult.state === 'already-open') return { eventId, status: 'OPEN' };

  const participantCollection = eventRef.collection('participantSnapshot');
  const [staffSnapshot, previousSnapshot] = await Promise.all([
    db.collection(`institutions/${institutionId}/staff`).where('status', '==', 'ACTIVE').get(),
    participantCollection.get()
  ]);

  const eligibleStaff = selectEligibleAudienceMembers(
    staffSnapshot.docs.map((document) => ({ id: document.id, data: document.data() })),
    lockResult.targetDepartments
  );
  if (eligibleStaff.length === 0) {
    await lockRef.delete().catch(() => {});
    throw new HttpsError('failed-precondition', 'Tiada staf aktif dalam sasaran bahagian sesi ini.');
  }

  if (previousSnapshot.docs.length > 0) {
    await commitParallelBatches(previousSnapshot.docs, (batch, document) => batch.delete(document.ref));
  }
  await writeParticipantSnapshot(participantCollection, eligibleStaff);

  await db.runTransaction(async (transaction) => {
    const [currentEvent, currentLock, memberSnapshot] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(lockRef),
      transaction.get(memberRef)
    ]);
    const latestActor = assertActorStillActiveInTransaction(actor, uid, memberSnapshot);
    if (!currentEvent.exists || currentEvent.data()?.status !== 'DRAFT') {
      throw new HttpsError('failed-precondition', 'Sesi telah berubah dan tidak boleh diaktifkan.');
    }
    assertCanActivateSession(latestActor, currentEvent.data());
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
}

async function executeStartNewSession({
  uid,
  email,
  signInProvider,
  institutionId,
  name,
  rawCategory,
  rawTargetDepartments
}) {
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 200) {
    throw new HttpsError('invalid-argument', 'Nama sesi diperlukan (maksimum 200 aksara).');
  }
  const category = normalizeEventCategory(rawCategory);
  if (rawCategory !== undefined && rawCategory !== null && rawCategory !== '' && !category) {
    throw new HttpsError('invalid-argument', 'Jenis aktiviti tidak sah.');
  }
  const targetDepartments = normalizeDepartments(rawTargetDepartments);
  const actor = await requireSessionActor(uid, institutionId, signInProvider, email);
  if (
    actor.role === 'DEPARTMENT_MANAGER' &&
    !isDepartmentSelectionAllowedForManager(actor.managedDepartments, targetDepartments)
  ) {
    throw new HttpsError(
      'permission-denied',
      'Pengurus Jabatan hanya boleh mewujudkan sesi untuk jabatan yang ditetapkan.'
    );
  }

  const [settingsSnapshot, staffSnapshot] = await Promise.all([
    db.doc(`institutions/${institutionId}/settings/general`).get(),
    db.collection(`institutions/${institutionId}/staff`).where('status', '==', 'ACTIVE').get()
  ]);

  const eligibleStaff = selectEligibleAudienceMembers(
    staffSnapshot.docs.map((document) => ({ id: document.id, data: document.data() })),
    targetDepartments
  );
  if (eligibleStaff.length === 0) {
    throw new HttpsError('failed-precondition', 'Tiada staf aktif dalam sasaran bahagian sesi ini.');
  }

  const timezone = resolveInstitutionTimezone({
    institution: actor.institutionData,
    settingsTimezone: settingsSnapshot.exists ? settingsSnapshot.data()?.timezone : undefined
  });
  const createdAt = Timestamp.now();
  const eventRef = db.collection('institutions').doc(institutionId).collection('events').doc();
  const memberRef = db.doc(`institutions/${institutionId}/members/${uid}`);
  const draftDoc = buildSessionDraftDocument({
    eventId: eventRef.id,
    institutionId,
    name,
    category,
    targetDepartments,
    actorUid: uid,
    timezone,
    createdAt
  });

  const participantCollection = eventRef.collection('participantSnapshot');
  await writeParticipantSnapshot(participantCollection, eligibleStaff);

  try {
    await db.runTransaction(async (transaction) => {
      const memberSnapshot = await transaction.get(memberRef);
      const latestActor = assertActorStillActiveInTransaction(actor, uid, memberSnapshot);
      if (
        latestActor.role === 'DEPARTMENT_MANAGER' &&
        !isDepartmentSelectionAllowedForManager(latestActor.managedDepartments, targetDepartments)
      ) {
        throw new HttpsError(
          'permission-denied',
          'Pengurus Jabatan hanya boleh mewujudkan sesi untuk jabatan yang ditetapkan.'
        );
      }

      transaction.create(eventRef, {
        ...draftDoc,
        status: 'OPEN',
        targetCount: eligibleStaff.length,
        audienceSnapshotCount: eligibleStaff.length,
        openedAt: FieldValue.serverTimestamp(),
        openedByUid: uid,
        updatedAt: FieldValue.serverTimestamp()
      });
      writeAudit(transaction, eventRef, uid, 'SESSION_CREATED');
      writeAudit(transaction, eventRef, uid, 'SESSION_ACTIVATED');
    });
  } catch (error) {
    const cleanupRefs = eligibleStaff.map(({ id }) => participantCollection.doc(id));
    await commitParallelBatches(cleanupRefs, (batch, ref) => batch.delete(ref)).catch(() => {});
    throw error;
  }

  return {
    eventId: eventRef.id,
    date: draftDoc.date,
    status: 'OPEN',
    targetCount: eligibleStaff.length
  };
}

export const setSessionStatus = onCall({ region: REGION, memory: '512MiB', concurrency: 80 }, async (request) => {
  const { uid, email, signInProvider } = requireSignedIn(request);
  return executeSetSessionStatus({
    uid,
    email,
    signInProvider,
    institutionId: request.data?.institutionId,
    eventId: request.data?.eventId,
    status: request.data?.status,
    closingRemark: request.data?.closingRemark
  });
});

async function executeSetSessionStatus({
  uid,
  email,
  signInProvider,
  institutionId,
  eventId,
  status,
  closingRemark
}) {
  if (typeof eventId !== 'string' || !validId.test(eventId) || !['OPEN', 'CLOSED', 'ARCHIVED'].includes(status)) {
    throw new HttpsError('invalid-argument', 'Perubahan status sesi tidak sah.');
  }
  const actor = await requireSessionActor(uid, institutionId, signInProvider, email);

  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  let resolvedReportSlug = null;

  await db.runTransaction(async (transaction) => {
    const eventSnapshot = await transaction.get(eventRef);
    if (!eventSnapshot.exists) throw new HttpsError('not-found', 'Sesi tidak ditemui.');
    assertCanManageExistingEvent(actor, uid, eventSnapshot.data());
    const eventData = eventSnapshot.data();
    assertSessionOperationAvailable(eventData, HttpsError);
    if (eventData.status === 'ARCHIVED') {
      throw new HttpsError('failed-precondition', 'Sesi arkib adalah baca sahaja.');
    }
    const currentStatus = eventData?.status;
    if (!canTransitionSessionStatus(currentStatus, status)) {
      const message = status === 'CLOSED'
        ? 'Hanya sesi OPEN boleh ditutup.'
        : status === 'ARCHIVED'
        ? 'Hanya sesi CLOSED boleh diarkibkan.'
        : 'Hanya sesi CLOSED boleh dibuka semula.';
      throw new HttpsError('failed-precondition', message);
    }

    let slugResolution = null;
    if (status === 'CLOSED') {
      slugResolution = await prepareSessionCloseReportSlugInTransaction({
        db,
        transaction,
        institutionId,
        eventId,
        eventData,
        serverTimestamp: () => FieldValue.serverTimestamp(),
        HttpsErrorCtor: HttpsError
      });
      resolvedReportSlug = slugResolution.reportSlug;
    } else if (typeof eventData?.reportSlug === 'string' && eventData.reportSlug.trim()) {
      resolvedReportSlug = eventData.reportSlug.trim();
    }

    const normalizedClosingRemark = typeof closingRemark === 'string'
      ? closingRemark.trim().slice(0, 500)
      : '';

    if (slugResolution?.slugDocToCreate) {
      transaction.create(slugResolution.slugDocToCreate.ref, slugResolution.slugDocToCreate.data);
    }

    transaction.update(eventRef, {
      status,
      updatedAt: FieldValue.serverTimestamp(),
      ...(status === 'CLOSED' ? {
        closedAt: FieldValue.serverTimestamp(),
        closedByUid: uid,
        ...(normalizedClosingRemark ? { closingRemark: normalizedClosingRemark } : { closingRemark: FieldValue.delete() }),
        ...(slugResolution?.eventPatch || {})
      } : {}),
      ...(status === 'OPEN' ? {
        closedAt: FieldValue.delete(),
        closedByUid: FieldValue.delete(),
        closingRemark: FieldValue.delete()
      } : {})
    });
    const auditAction = status === 'CLOSED'
      ? 'SESSION_CLOSED'
      : status === 'OPEN'
      ? 'SESSION_REOPENED'
      : 'SESSION_ARCHIVED';
    writeAudit(transaction, eventRef, uid, auditAction);
  });

  return {
    eventId,
    status,
    ...(resolvedReportSlug ? { reportSlug: resolvedReportSlug } : {})
  };
}

export const manageSessionLifecycle = onCall(
  { region: REGION, invoker: 'public', timeoutSeconds: 540, memory: '512MiB', concurrency: 80 },
  async (request) => {
    const { uid, email, signInProvider } = requireSignedIn(request);
    const action = request.data?.action;

    if (action === 'WARMUP') {
      return { ok: true };
    }

    if (action === 'CREATE_DRAFT') {
      return executeCreateSessionDraft({
        uid,
        email,
        signInProvider,
        institutionId: request.data?.institutionId,
        name: request.data?.name,
        rawCategory: request.data?.category,
        rawTargetDepartments: request.data?.targetDepartments
      });
    }

    if (action === 'ACTIVATE') {
      return executeActivateSession({
        uid,
        email,
        signInProvider,
        institutionId: request.data?.institutionId,
        eventId: request.data?.eventId
      });
    }

    if (action === 'START_NEW') {
      return executeStartNewSession({
        uid,
        email,
        signInProvider,
        institutionId: request.data?.institutionId,
        name: request.data?.name,
        rawCategory: request.data?.category,
        rawTargetDepartments: request.data?.targetDepartments
      });
    }

    if (action === 'SET_STATUS') {
      return executeSetSessionStatus({
        uid,
        email,
        signInProvider,
        institutionId: request.data?.institutionId,
        eventId: request.data?.eventId,
        status: request.data?.status,
        closingRemark: request.data?.closingRemark
      });
    }

    throw new HttpsError('invalid-argument', 'Tindakan kitaran hayat sesi tidak sah.');
  }
);

export const updateSessionName = onCall({ region: REGION }, async (request) => {
  const { uid, signInProvider } = requireSignedIn(request);
  const { institutionId, eventId, name } = request.data || {};
  if (typeof eventId !== 'string' || !validId.test(eventId)) {
    throw new HttpsError('invalid-argument', 'Sesi tidak sah.');
  }
  const cleanName = normalizeSessionName(name);
  if (!cleanName) {
    throw new HttpsError('invalid-argument', 'Tajuk acara diperlukan (maksimum 200 aksara).');
  }
  const actor = await requireSessionActor(uid, institutionId, signInProvider);

  return executeUpdateSessionNameOperation({
    db,
    institutionId,
    eventId,
    name: cleanName,
    actor,
    actorUid: uid,
    assertCanManageEvent: assertCanManageExistingEvent,
    writeAudit,
    serverTimestamp: () => FieldValue.serverTimestamp(),
    deleteField: () => FieldValue.delete(),
    HttpsErrorCtor: HttpsError
  });
});

export const resumeSessionName = onCall({ region: REGION }, async (request) => {
  const { uid, signInProvider } = requireSignedIn(request);
  const { institutionId, eventId } = request.data || {};
  if (typeof eventId !== 'string' || !validId.test(eventId)) {
    throw new HttpsError('invalid-argument', 'Sesi tidak sah.');
  }
  const actor = await requireSessionActor(uid, institutionId, signInProvider);
  return executeResumeSessionNameOperation({
    db,
    institutionId,
    eventId,
    actor,
    actorUid: uid,
    assertCanManageEvent: assertCanManageExistingEvent,
    serverTimestamp: () => FieldValue.serverTimestamp(),
    deleteField: () => FieldValue.delete(),
    HttpsErrorCtor: HttpsError
  });
});

export const manageAttendanceRecord = onCall(
  { region: REGION, invoker: 'public', memory: '512MiB', concurrency: 80 },
  async (request) => {
    const { uid, email, signInProvider } = requireSignedIn(request);
    const validated = validateManageAttendancePayload(request.data, HttpsError);
    const actor = await requireSessionActor(uid, validated.institutionId, signInProvider, email);

    if (validated.action === 'GET_HISTORY') {
      return fetchAttendanceRecordAuditHistory({
        db,
        actor,
        actorUid: uid,
        assertCanManageEvent: assertCanManageExistingEvent,
        institutionId: validated.institutionId,
        eventId: validated.eventId,
        staffId: validated.staffId,
        HttpsErrorCtor: HttpsError
      });
    }

    const settingsSnapshot = await db.doc(`institutions/${validated.institutionId}/settings/general`).get();
    const timezone = resolveInstitutionTimezone({
      institution: actor.institutionData,
      settingsTimezone: settingsSnapshot.exists ? settingsSnapshot.data()?.timezone : undefined
    });

    return executeManageAttendanceRecord({
      db,
      actor,
      actorUid: uid,
      actorEmail: email,
      assertCanManageEvent: assertCanManageExistingEvent,
      institutionId: validated.institutionId,
      eventId: validated.eventId,
      staffId: validated.staffId,
      action: validated.action,
      remark: validated.remark,
      source: validated.source,
      timezone,
      serverTimestamp: () => FieldValue.serverTimestamp(),
      deleteField: () => FieldValue.delete(),
      HttpsErrorCtor: HttpsError
    });
  }
);

export const updateAttendanceRemark = onCall(
  { region: REGION, invoker: 'public', memory: '512MiB', concurrency: 80 },
  async (request) => {
    const { uid, email, signInProvider } = requireSignedIn(request);
    const validated = validateManageAttendancePayload(
      {
        action: 'SAVE_REMARK',
        institutionId: request.data?.institutionId,
        eventId: request.data?.eventId,
        staffId: request.data?.staffId,
        remark: request.data?.remark,
        source: 'LEGACY_REMARK_CALLABLE'
      },
      HttpsError
    );
    const actor = await requireSessionActor(uid, validated.institutionId, signInProvider, email);

    const settingsSnapshot = await db.doc(`institutions/${validated.institutionId}/settings/general`).get();
    const timezone = resolveInstitutionTimezone({
      institution: actor.institutionData,
      settingsTimezone: settingsSnapshot.exists ? settingsSnapshot.data()?.timezone : undefined
    });

    return executeManageAttendanceRecord({
      db,
      actor,
      actorUid: uid,
      actorEmail: email,
      assertCanManageEvent: assertCanManageExistingEvent,
      institutionId: validated.institutionId,
      eventId: validated.eventId,
      staffId: validated.staffId,
      action: 'SAVE_REMARK',
      remark: validated.remark,
      source: validated.source,
      timezone,
      serverTimestamp: () => FieldValue.serverTimestamp(),
      deleteField: () => FieldValue.delete(),
      HttpsErrorCtor: HttpsError
    });
  }
);

export const deleteSession = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const { uid, signInProvider } = requireSignedIn(request);
  const { institutionId, eventId } = request.data || {};
  if (typeof eventId !== 'string' || !validId.test(eventId)) {
    throw new HttpsError('invalid-argument', 'Sesi tidak sah.');
  }
  const actor = await requireSessionActor(uid, institutionId, signInProvider);

  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  return executeDeleteSessionOperation({
    db,
    institutionId,
    eventId,
    actor,
    actorUid: uid,
    assertCanManageEvent: assertCanManageExistingEvent,
    activationLockRef: eventRef.collection('_system').doc('activation'),
    activationLockTtlMs: ACTIVATION_LOCK_TTL_MS,
    serverTimestamp: () => FieldValue.serverTimestamp(),
    HttpsErrorCtor: HttpsError
  });
});

async function requirePlatformOwner(uid, { email: tokenEmail, signInProvider }) {
  const [ownerSnapshot, userRecord] = await Promise.all([
    db.doc(`platformOwners/${uid}`).get(),
    auth.getUser(uid)
  ]);

  assertVerifiedFirebaseUserRecord(userRecord, signInProvider, HttpsError, 'permission-denied');
  requireVerifiedPlatformOwnerAuth(
    {
      uid,
      tokenEmail,
      signInProvider,
      userRecord,
      ownerSnapshotExists: ownerSnapshot.exists,
      ownerSnapshotData: ownerSnapshot.data()
    },
    HttpsError
  );

  return { uid, email: tokenEmail, userRecord };
}

async function requireInstitutionMemberAdmin(
  uid,
  institutionId,
  { email: tokenEmail, signInProvider },
  { allowSuspendedForPlatformOwner = false } = {}
) {
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const [institutionSnapshot, memberSnapshot, userMembershipSnapshot, ownerSnapshot, userRecord] = await Promise.all([
    db.doc(`institutions/${institutionId}`).get(),
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    db.doc(`users/${uid}/memberships/${institutionId}`).get(),
    db.doc(`platformOwners/${uid}`).get(),
    auth.getUser(uid)
  ]);

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    signInProvider,
    HttpsError,
    'permission-denied'
  );
  const invitationSnapshot = await fetchAdminInvitationSnapshot(institutionId, verifiedRecord.email);

  const adminEvaluation = evaluateInstitutionAdminAccess({
    uid,
    institutionId,
    institutionData: institutionSnapshot.exists ? institutionSnapshot.data() : null,
    memberData: memberSnapshot.exists ? memberSnapshot.data() : null,
    userMembershipData: userMembershipSnapshot.exists ? userMembershipSnapshot.data() : null,
    appointmentData: invitationSnapshot?.exists ? invitationSnapshot.data() : null,
    userRecord,
    signInProvider
  });

  const isInstitutionAdmin = adminEvaluation.allowed;
  const isPlatformOwner = isVerifiedPlatformOwnerRecord({
    uid,
    tokenEmail,
    signInProvider,
    userRecord,
    ownerSnapshotExists: ownerSnapshot.exists,
    ownerSnapshotData: ownerSnapshot.data()
  });

  const institutionIsActive = institutionSnapshot.data()?.status === 'ACTIVE';
  const statusAllowed = institutionIsActive || (allowSuspendedForPlatformOwner && isPlatformOwner);

  if (!institutionSnapshot.exists || !statusAllowed || (!isInstitutionAdmin && !isPlatformOwner)) {
    throw new HttpsError('permission-denied', 'Akses pengurusan ahli institusi tidak dibenarkan.');
  }

  if (isInstitutionAdmin && adminEvaluation.needsReconciliation) {
    await reconcileInstitutionAdminMembershipDocs({
      uid,
      institutionId,
      userRecord,
      signInProvider,
      evaluation: adminEvaluation
    });
  }

  return { institutionSnapshot, isInstitutionAdmin, isPlatformOwner };
}

function normalizeInvitationRole(value) {
  if (isDeprecatedInvitationRole(value)) {
    throw new HttpsError(
      'invalid-argument',
      'Peranan VIEWER telah ditamatkan dan tidak lagi boleh diberikan melalui jemputan baharu. Sila pilih DEPARTMENT_MANAGER atau OPERATOR.'
    );
  }
  if (!ASSIGNABLE_INVITATION_ROLES.includes(value)) {
    throw new HttpsError('invalid-argument', 'Peranan ahli tidak sah.');
  }
  return value;
}

function normalizeRoleManagedDepartments(role, rawDepartments) {
  if (role !== 'DEPARTMENT_MANAGER') return null;
  const departments = normalizeManagedDepartments(rawDepartments);
  if (departments.length === 0) {
    throw new HttpsError(
      'invalid-argument',
      'Pilih sekurang-kurangnya satu jabatan untuk peranan Pengurus Jabatan (DEPARTMENT_MANAGER).'
    );
  }
  return departments;
}

function invitationError(error) {
  if (error instanceof HttpsError) return error;
  if (error instanceof Error && error.message.startsWith('Emel')) {
    return new HttpsError('invalid-argument', error.message);
  }
  console.error('Institution invitation processing failed:', error);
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
  managedDepartments = null,
  assignedByUid,
  invitationRef = null,
  requirePendingInvitation = false,
  signInProvider = null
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
    if (invitationRef && invitationSnapshot?.exists) {
      const invData = invitationSnapshot.data();
      if (invData?.institutionId !== institutionId || invData?.email !== email) {
        throw new HttpsError('failed-precondition', 'Jemputan ini tidak sepadan dengan institusi atau emel.');
      }
      if (invData?.status === 'REVOKED' || invData?.revokedAt) {
        throw new HttpsError('failed-precondition', 'Pelantikan atau jemputan ini telah dibatalkan.');
      }
      if (invData?.acceptedUid && invData.acceptedUid !== uid) {
        throw new HttpsError('already-exists', 'Pelantikan ini telahpun dituntut oleh UID yang berbeza.');
      }
      if (requirePendingInvitation && invData?.status !== 'PENDING') {
        throw new HttpsError('failed-precondition', 'Jemputan ini tidak lagi aktif.');
      }
      if (
        requirePendingInvitation &&
        resolveRequiredProvider(invData) === 'google.com' &&
        signInProvider !== 'google.com'
      ) {
        throw new HttpsError(
          'permission-denied',
          'Pelantikan Institution Admin memerlukan log masuk Google yang disahkan.'
        );
      }
    } else if (invitationRef && requirePendingInvitation) {
      throw new HttpsError('failed-precondition', 'Jemputan ini tidak ditemui.');
    }

    const currentMember = memberSnapshot.data();
    const currentMemberEmail = normalizeAuthEmail(currentMember?.email);
    if (memberSnapshot.exists && currentMemberEmail && currentMemberEmail !== email) {
      throw new HttpsError('already-exists', 'UID ini telah dipautkan kepada emel lain dalam institusi.');
    }
    const safeAssignedByUid = assignedByUid || uid;
    const now = FieldValue.serverTimestamp();
    const normalizedDepartments =
      role === 'DEPARTMENT_MANAGER' ? normalizeManagedDepartments(managedDepartments) : null;
    transaction.set(memberRef, {
      uid,
      institutionId,
      email,
      displayName,
      role,
      status: 'ACTIVE',
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { managedDepartments: normalizedDepartments }
        : {}),
      assignedByUid: safeAssignedByUid,
      ...(!memberSnapshot.exists || !currentMember?.createdAt ? { createdAt: now } : {}),
      updatedAt: now
    });
    transaction.set(membershipRef, {
      uid,
      institutionId,
      institutionName: institutionSnapshot.data().name || institution.name || institutionId,
      institutionCode: institutionSnapshot.data().code || institution.code || institutionId.toUpperCase(),
      role,
      status: 'ACTIVE',
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { managedDepartments: normalizedDepartments }
        : {}),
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

async function createOrActivateAppointment({
  actorUid,
  actorEmail,
  isPlatformOwnerActor,
  institutionId,
  institution,
  email,
  displayName: requestedName,
  role,
  managedDepartments = null
}) {
  if (role === 'INSTITUTION_ADMIN' && !isPlatformOwnerActor) {
    throw new HttpsError(
      'permission-denied',
      'Hanya Platform Owner boleh melantik Institution Admin.'
    );
  }

  const invitationRef = db.collection('institutionInvitations')
    .doc(invitationDocumentId(institutionId, email));
  const existingInvitationSnap = await invitationRef.get();
  const existingData = existingInvitationSnap.exists ? existingInvitationSnap.data() : null;

  let targetUser;
  try {
    targetUser = await auth.getUserByEmail(email);
  } catch (error) {
    if (error?.code !== 'auth/user-not-found') {
      throw invitationError(error);
    }
  }

  if (existingData && existingData.status === 'ACCEPTED' && existingData.acceptedUid) {
    if (!targetUser || existingData.acceptedUid !== targetUser.uid) {
      throw new HttpsError(
        'already-exists',
        'Pelantikan aktif untuk emel ini telahpun terikat kepada UID sedia ada. Tarik balik pelantikan lama dahulu.'
      );
    }
  }

  const requiredProvider = role === 'INSTITUTION_ADMIN' ? 'google.com' : 'ANY_APPROVED';
  const appointmentSource = isPlatformOwnerActor ? 'PLATFORM_OWNER' : 'INSTITUTION_ADMIN';

  const canAutoActivate = targetUser
    ? role === 'INSTITUTION_ADMIN'
      ? canUserAutoActivateAdmin(targetUser, email)
      : (() => {
          assertVerifiedFirebaseUserRecord(targetUser, null, HttpsError, 'failed-precondition');
          return true;
        })()
    : false;

  if (targetUser && canAutoActivate) {
    if (targetUser.disabled) {
      throw new HttpsError('failed-precondition', 'Akaun penerima tidak aktif.');
    }
    if (targetUser.email?.toLowerCase() !== email) {
      throw new HttpsError('permission-denied', 'Emel akaun tidak sepadan dengan jemputan.');
    }
    await assertNoOtherActiveMemberForEmail(institutionId, email, targetUser.uid);
    const displayName = requestedName || targetUser.displayName || email.split('@')[0];

    const memberRef = db.doc(`institutions/${institutionId}/members/${targetUser.uid}`);
    const membershipRef = db.doc(`users/${targetUser.uid}/memberships/${institutionId}`);

    await db.runTransaction(async (transaction) => {
      const [currentInstitution, currentInv, currentMemberSnap] = await Promise.all([
        transaction.get(db.doc(`institutions/${institutionId}`)),
        transaction.get(invitationRef),
        transaction.get(memberRef)
      ]);
      if (!currentInstitution.exists || currentInstitution.data()?.status !== 'ACTIVE') {
        throw new HttpsError('failed-precondition', 'Institusi tidak aktif.');
      }
      if (
        currentInv.exists &&
        currentInv.data()?.status === 'ACCEPTED' &&
        currentInv.data()?.acceptedUid &&
        currentInv.data()?.acceptedUid !== targetUser.uid
      ) {
        throw new HttpsError('already-exists', 'Pelantikan ini telahpun dituntut oleh UID lain.');
      }
      const existingMemberData = currentMemberSnap.exists ? currentMemberSnap.data() : null;
      const existingMemberEmail = normalizeAuthEmail(existingMemberData?.email);
      if (currentMemberSnap.exists && existingMemberEmail && existingMemberEmail !== email) {
        throw new HttpsError('already-exists', 'UID ini telah dipautkan kepada emel lain dalam institusi.');
      }

      const now = FieldValue.serverTimestamp();
      const preserveCreatedAt =
        currentInv.exists && currentInv.data()?.status !== 'REVOKED'
          ? currentInv.data()?.createdAt || now
          : now;
      const preserveAcceptedAt =
        currentInv.exists &&
        currentInv.data()?.status === 'ACCEPTED' &&
        currentInv.data()?.acceptedUid === targetUser.uid &&
        currentInv.data()?.acceptedAt
          ? currentInv.data().acceptedAt
          : now;

      const normalizedDepartments =
        role === 'DEPARTMENT_MANAGER' ? normalizeManagedDepartments(managedDepartments) : null;

      transaction.set(
        invitationRef,
        {
          institutionId,
          email,
          displayName,
          role,
          ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
            ? { managedDepartments: normalizedDepartments }
            : { managedDepartments: FieldValue.delete() }),
          status: 'ACCEPTED',
          requiredProvider,
          appointmentSource,
          invitedByUid: actorUid,
          appointedByUid: actorUid,
          appointedByEmail: actorEmail,
          createdAt: preserveCreatedAt,
          updatedAt: now,
          revokedAt: FieldValue.delete(),
          revokedByUid: FieldValue.delete(),
          acceptedAt: preserveAcceptedAt,
          acceptedUid: targetUser.uid
        },
        { merge: true }
      );

      transaction.set(memberRef, {
        uid: targetUser.uid,
        institutionId,
        email,
        displayName,
        role,
        status: 'ACTIVE',
        ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
          ? { managedDepartments: normalizedDepartments }
          : {}),
        assignedByUid: actorUid,
        ...(!currentMemberSnap.exists || !existingMemberData?.createdAt ? { createdAt: now } : {}),
        updatedAt: now
      });

      transaction.set(membershipRef, {
        uid: targetUser.uid,
        institutionId,
        institutionName: currentInstitution.data().name || institution.name || institutionId,
        institutionCode: currentInstitution.data().code || institution.code || institutionId.toUpperCase(),
        role,
        status: 'ACTIVE',
        ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
          ? { managedDepartments: normalizedDepartments }
          : {}),
        updatedAt: now
      });
    });
    return { status: 'ACTIVE', email, role, acceptedUid: targetUser.uid };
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
      if (
        existingInvitation.exists &&
        existingInvitation.data()?.status === 'ACCEPTED' &&
        existingInvitation.data()?.acceptedUid
      ) {
        throw new HttpsError('already-exists', 'Pelantikan ini telahpun dituntut oleh UID lain.');
      }
      const now = FieldValue.serverTimestamp();
      const isReappointingRevoked = existingInvitation.exists && existingInvitation.data()?.status === 'REVOKED';
      const normalizedDepartments =
        role === 'DEPARTMENT_MANAGER' ? normalizeManagedDepartments(managedDepartments) : null;
      transaction.set(invitationRef, {
        institutionId,
        email,
        displayName: requestedName || email.split('@')[0],
        role,
        ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
          ? { managedDepartments: normalizedDepartments }
          : { managedDepartments: FieldValue.delete() }),
        status: 'PENDING',
        requiredProvider,
        appointmentSource,
        invitedByUid: actorUid,
        appointedByUid: actorUid,
        appointedByEmail: actorEmail,
        createdAt: existingInvitation.exists && !isReappointingRevoked
          ? existingInvitation.data()?.createdAt || now
          : now,
        updatedAt: now,
        revokedAt: FieldValue.delete(),
        revokedByUid: FieldValue.delete(),
        acceptedAt: FieldValue.delete(),
        acceptedUid: FieldValue.delete()
      }, { merge: true });
    });
  } catch (error) {
    throw invitationError(error);
  }

  return { status: 'PENDING', email, role, acceptedUid: null };
}

export const createInstitutionInvitation = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const actorUid = actorAuth.uid;
  const { institutionId } = request.data || {};
  let email;
  try {
    email = normalizeInvitationEmail(request.data?.email);
  } catch (error) {
    throw invitationError(error);
  }
  const role = normalizeInvitationRole(request.data?.role);
  const managedDepartments = normalizeRoleManagedDepartments(role, request.data?.managedDepartments);
  const requestedName = typeof request.data?.displayName === 'string'
    ? request.data.displayName.trim().slice(0, 120)
    : '';
  const { institutionSnapshot, isPlatformOwner } = await requireInstitutionMemberAdmin(
    actorUid,
    institutionId,
    actorAuth
  );
  if (normalizeAuthEmail(actorAuth.email) === email) {
    throw new HttpsError(
      'permission-denied',
      'Anda tidak dibenarkan mengubah peranan atau jabatan seliaan akaun sendiri.'
    );
  }

  return createOrActivateAppointment({
    actorUid,
    actorEmail: actorAuth.email,
    isPlatformOwnerActor: isPlatformOwner,
    institutionId,
    institution: institutionSnapshot.data(),
    email,
    displayName: requestedName,
    role,
    managedDepartments
  });
});

export const appointInstitutionAdmin = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  await requirePlatformOwner(actorAuth.uid, actorAuth);

  const { institutionId } = request.data || {};
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }

  let email;
  try {
    email = normalizeInvitationEmail(request.data?.email);
  } catch (error) {
    throw invitationError(error);
  }
  const requestedName = typeof request.data?.displayName === 'string'
    ? request.data.displayName.trim().slice(0, 120)
    : '';

  const institutionSnapshot = await db.doc(`institutions/${institutionId}`).get();
  if (!institutionSnapshot.exists || institutionSnapshot.data()?.status !== 'ACTIVE') {
    throw new HttpsError('failed-precondition', 'Institusi tidak aktif atau tidak ditemui.');
  }

  return createOrActivateAppointment({
    actorUid: actorAuth.uid,
    actorEmail: actorAuth.email,
    isPlatformOwnerActor: true,
    institutionId,
    institution: institutionSnapshot.data(),
    email,
    displayName: requestedName,
    role: 'INSTITUTION_ADMIN'
  });
});

export const listInstitutionAdminAppointments = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  await requirePlatformOwner(actorAuth.uid, actorAuth);

  const institutionId = request.data?.institutionId;
  if (institutionId !== undefined && institutionId !== null && institutionId !== '') {
    if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
      throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
    }
  }

  const [appointmentsSnap, institutionsSnap] = await Promise.all([
    db.collection('institutionInvitations')
      .where('role', '==', 'INSTITUTION_ADMIN')
      .get(),
    db.collection('institutions').get()
  ]);

  const institutionMap = new Map();
  institutionsSnap.docs.forEach((document) => {
    const d = document.data();
    institutionMap.set(document.id, {
      name: d.name || document.id,
      code: d.code || document.id.toUpperCase()
    });
  });

  const appointments = appointmentsSnap.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .filter((d) => !institutionId || d.institutionId === institutionId)
    .map((d) => {
      const inst = institutionMap.get(d.institutionId) || {
        name: d.institutionId,
        code: String(d.institutionId || '').toUpperCase()
      };
      return {
        id: d.id,
        institutionId: d.institutionId,
        institutionName: inst.name,
        institutionCode: inst.code,
        email: d.email,
        displayName: d.displayName || d.email,
        role: 'INSTITUTION_ADMIN',
        status: d.status || 'PENDING',
        requiredProvider: resolveRequiredProvider(d),
        appointmentSource: d.appointmentSource || 'PLATFORM_OWNER',
        appointedByUid: d.appointedByUid || d.invitedByUid || '',
        appointedByEmail: d.appointedByEmail || null,
        acceptedUid: d.acceptedUid || null,
        acceptedAt: d.acceptedAt?.toDate?.().toISOString() || null,
        revokedByUid: d.revokedByUid || null,
        revokedAt: d.revokedAt?.toDate?.().toISOString() || null,
        createdAt: d.createdAt?.toDate?.().toISOString() || null,
        updatedAt: d.updatedAt?.toDate?.().toISOString() || null
      };
    })
    .sort((a, b) => {
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bTime - aTime;
    });

  return { appointments };
});

export const revokeInstitutionAdminAppointment = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  await requirePlatformOwner(actorAuth.uid, actorAuth);

  const { institutionId, appointmentId } = request.data || {};
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }
  if (typeof appointmentId !== 'string' || !/^[a-f0-9]{64}$/.test(appointmentId)) {
    throw new HttpsError('invalid-argument', 'ID pelantikan tidak sah.');
  }

  const appointmentRef = db.doc(`institutionInvitations/${appointmentId}`);
  let revokedUid = null;

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(appointmentRef);
    if (
      !snapshot.exists ||
      snapshot.data()?.institutionId !== institutionId ||
      snapshot.data()?.role !== 'INSTITUTION_ADMIN'
    ) {
      throw new HttpsError('not-found', 'Pelantikan Institution Admin tidak ditemui.');
    }
    const data = snapshot.data();
    if (data.status === 'REVOKED') {
      throw new HttpsError('failed-precondition', 'Pelantikan ini telahpun dibatalkan.');
    }

    const acceptedUid = typeof data.acceptedUid === 'string' && data.acceptedUid ? data.acceptedUid : null;
    revokedUid = acceptedUid;

    let memberRef = null;
    let membershipRef = null;
    let memberSnap = null;
    let membershipSnap = null;

    if (acceptedUid) {
      memberRef = db.doc(`institutions/${institutionId}/members/${acceptedUid}`);
      membershipRef = db.doc(`users/${acceptedUid}/memberships/${institutionId}`);
      [memberSnap, membershipSnap] = await Promise.all([
        transaction.get(memberRef),
        transaction.get(membershipRef)
      ]);
    }

    const now = FieldValue.serverTimestamp();
    transaction.update(appointmentRef, {
      status: 'REVOKED',
      revokedByUid: actorAuth.uid,
      revokedAt: now,
      updatedAt: now
    });

    if (acceptedUid && memberSnap?.exists) {
      transaction.update(memberRef, {
        status: 'REVOKED',
        assignedByUid: actorAuth.uid,
        updatedAt: now
      });
    }
    if (acceptedUid && membershipSnap?.exists) {
      transaction.update(membershipRef, {
        status: 'REVOKED',
        updatedAt: now
      });
    }
  });

  return { status: 'REVOKED', revokedUid };
});

export const deleteInstitutionAdminAppointment = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  await requirePlatformOwner(actorAuth.uid, actorAuth);

  const { institutionId, appointmentId } = request.data || {};
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }
  if (typeof appointmentId !== 'string' || !/^[a-f0-9]{64}$/.test(appointmentId)) {
    throw new HttpsError('invalid-argument', 'ID pelantikan tidak sah.');
  }

  const appointmentRef = db.doc(`institutionInvitations/${appointmentId}`);
  const snapshot = await appointmentRef.get();
  if (
    !snapshot.exists ||
    snapshot.data()?.institutionId !== institutionId ||
    snapshot.data()?.role !== 'INSTITUTION_ADMIN'
  ) {
    throw new HttpsError('not-found', 'Pelantikan Institution Admin tidak ditemui.');
  }
  if (snapshot.data()?.status !== 'REVOKED') {
    throw new HttpsError('failed-precondition', 'Hanya rekod yang telah dibatalkan boleh dipadam kekal.');
  }

  await appointmentRef.delete();
  return { status: 'DELETED' };
});

export const claimInstitutionInvitations = onCall({ region: REGION }, async (request) => {
  const { uid, email: tokenEmail, signInProvider } = requireSignedIn(request);
  const userRecord = await auth.getUser(uid);
  const email = resolveVerifiedClaimEmail(tokenEmail, signInProvider, userRecord, HttpsError);

  const invitationSnapshot = await db.collection('institutionInvitations').where('email', '==', email).get();
  const allInvitations = invitationSnapshot.docs.map((document) => ({ id: document.id, ...document.data() }));
  const { claimable: invitations, skippedGoogleOnlyAdmin } = partitionInvitationsForClaim(
    allInvitations,
    email,
    signInProvider
  );
  let claimedCount = 0;

  for (const invitation of invitations) {
    if (isDeprecatedInvitationRole(invitation.role)) continue;
    const institutionId = invitation.institutionId;
    if (typeof institutionId !== 'string' || !validId.test(institutionId)) continue;
    const institutionSnapshot = await db.doc(`institutions/${institutionId}`).get();
    if (!institutionSnapshot.exists || institutionSnapshot.data()?.status !== 'ACTIVE') continue;
    const role = normalizeInvitationRole(invitation.role);
    const managedDepartments =
      role === 'DEPARTMENT_MANAGER' ? normalizeManagedDepartments(invitation.managedDepartments) : null;
    await assertNoOtherActiveMemberForEmail(institutionId, email, uid);
    const displayName = invitation.displayName || userRecord.displayName || email.split('@')[0];
    await writeInstitutionMembership({
      institutionId,
      institution: institutionSnapshot.data(),
      uid,
      email,
      displayName,
      role,
      managedDepartments,
      assignedByUid: invitation.appointedByUid || invitation.invitedByUid || uid,
      invitationRef: db.doc(`institutionInvitations/${invitation.id}`),
      requirePendingInvitation: true,
      signInProvider
    });
    claimedCount += 1;
  }

  // Safely reconcile already-accepted INSTITUTION_ADMIN appointments whose membership docs are missing or stale.
  let reconciledCount = 0;
  for (const invitation of allInvitations) {
    if (
      invitation?.role !== 'INSTITUTION_ADMIN' ||
      invitation?.status !== 'ACCEPTED' ||
      invitation?.acceptedUid !== uid
    ) {
      continue;
    }
    const institutionId = invitation.institutionId;
    if (typeof institutionId !== 'string' || !validId.test(institutionId)) continue;

    const [institutionSnapshot, memberSnapshot, userMembershipSnapshot] = await Promise.all([
      db.doc(`institutions/${institutionId}`).get(),
      db.doc(`institutions/${institutionId}/members/${uid}`).get(),
      db.doc(`users/${uid}/memberships/${institutionId}`).get()
    ]);

    const institutionData = institutionSnapshot.exists ? institutionSnapshot.data() : null;
    if (
      !isAcceptedAdminAppointmentValid({
        uid,
        institutionId,
        institutionData,
        appointmentData: invitation,
        userRecord,
        signInProvider
      })
    ) {
      continue;
    }

    const evaluation = evaluateInstitutionAdminAccess({
      uid,
      institutionId,
      institutionData,
      memberData: memberSnapshot.exists ? memberSnapshot.data() : null,
      userMembershipData: userMembershipSnapshot.exists ? userMembershipSnapshot.data() : null,
      appointmentData: invitation,
      userRecord,
      signInProvider
    });

    if (evaluation.allowed && evaluation.needsReconciliation) {
      await assertNoOtherActiveMemberForEmail(institutionId, email, uid);
      await reconcileInstitutionAdminMembershipDocs({
        uid,
        institutionId,
        userRecord,
        signInProvider,
        evaluation
      });
      reconciledCount += 1;
    }
  }

  return {
    claimedCount,
    reconciledCount,
    skippedGoogleOnlyAdminCount: skippedGoogleOnlyAdmin.length
  };
});

export const listInstitutionInvitations = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId } = request.data || {};
  await requireInstitutionMemberAdmin(actorAuth.uid, institutionId, actorAuth);
  const snapshot = await db.collection('institutionInvitations').where('institutionId', '==', institutionId).get();
  const invitations = snapshot.docs
    .map((document) => ({ id: document.id, ...document.data() }))
    .filter((invitation) => invitation.status === 'PENDING')
    .map(({ id, email, displayName, role, managedDepartments, createdAt }) => ({
      id,
      email,
      displayName,
      role,
      ...(role === 'DEPARTMENT_MANAGER' && Array.isArray(managedDepartments)
        ? { managedDepartments }
        : {}),
      createdAt: createdAt?.toDate?.().toISOString() || null
    }));
  return { invitations };
});

export const cancelInstitutionInvitation = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, invitationId } = request.data || {};
  const { isPlatformOwner } = await requireInstitutionMemberAdmin(actorAuth.uid, institutionId, actorAuth);
  if (typeof invitationId !== 'string' || !/^[a-f0-9]{64}$/.test(invitationId)) {
    throw new HttpsError('invalid-argument', 'Jemputan tidak sah.');
  }
  const invitationRef = db.doc(`institutionInvitations/${invitationId}`);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(invitationRef);
    if (!snapshot.exists || snapshot.data()?.institutionId !== institutionId || snapshot.data()?.status !== 'PENDING') {
      throw new HttpsError('not-found', 'Jemputan aktif tidak ditemui.');
    }
    if (snapshot.data()?.role === 'INSTITUTION_ADMIN' && !isPlatformOwner) {
      throw new HttpsError('permission-denied', 'Hanya Platform Owner boleh membatalkan pelantikan Institution Admin.');
    }
    transaction.update(invitationRef, {
      status: 'REVOKED',
      revokedByUid: actorAuth.uid,
      revokedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { status: 'REVOKED' };
});

export const resolveInstitutionBySlug = onCall({ region: REGION }, async (request) => {
  const rawSlug = request.data?.slug;
  const resolved = await resolveInstitutionRecordBySlug(db, rawSlug, HttpsError);
  if (!resolved.found) {
    return {
      found: false,
      reason: resolved.reason,
      institution: null
    };
  }
  return {
    found: true,
    reason: null,
    institution: resolved.institution
  };
});

export const getInstitutionAccessStatus = onCall({ region: REGION }, async (request) => {
  const { uid, email: tokenEmail, signInProvider } = requireSignedIn(request);
  const rawSlug = request.data?.slug;

  const [userRecord, resolved] = await Promise.all([
    auth.getUser(uid),
    resolveInstitutionRecordBySlug(db, rawSlug, HttpsError)
  ]);

  assertVerifiedFirebaseUserRecord(userRecord, signInProvider, HttpsError, 'permission-denied');

  if (!resolved.found || !resolved.institution) {
    return {
      found: false,
      reason: resolved.reason,
      institution: null,
      accessStatus: 'INSTITUTION_NOT_FOUND',
      memberRole: null,
      canRequestAccess: false,
      isPlatformOwner: false,
      accessRequest: null
    };
  }

  const institutionId = resolved.institution.institutionId;
  const requestId = accessRequestDocumentId(institutionId, uid);

  const [memberSnap, userMembershipSnap, accessRequestSnap, ownerSnap] = await Promise.all([
    db.doc(`institutions/${institutionId}/members/${uid}`).get(),
    db.doc(`users/${uid}/memberships/${institutionId}`).get(),
    db.doc(`institutionAccessRequests/${requestId}`).get(),
    db.doc(`platformOwners/${uid}`).get()
  ]);

  const isPlatformOwner = isVerifiedPlatformOwnerRecord({
    uid,
    tokenEmail,
    signInProvider,
    userRecord,
    ownerSnapshotExists: ownerSnap.exists,
    ownerSnapshotData: ownerSnap.exists ? ownerSnap.data() : null
  });

  const evaluation = evaluateInstitutionAccessState({
    uid,
    institutionData: resolved.rawData,
    memberData: memberSnap.exists ? memberSnap.data() : null,
    userMembershipData: userMembershipSnap.exists ? userMembershipSnap.data() : null,
    accessRequestData: accessRequestSnap.exists ? accessRequestSnap.data() : null,
    requestId
  });

  return {
    found: true,
    reason: null,
    institution: resolved.institution,
    accessStatus: evaluation.accessStatus,
    memberRole: evaluation.memberRole,
    canRequestAccess: evaluation.canRequestAccess,
    isPlatformOwner,
    accessRequest: evaluation.accessRequest
  };
});

export const submitInstitutionAccessRequest = onCall({ region: REGION }, async (request) => {
  const { uid, email: tokenEmail, signInProvider } = requireSignedIn(request);
  const { normalizedSlug } = validateSubmitAccessRequestPayload({
    rawData: request.data,
    callerUid: uid,
    HttpsErrorCtor: HttpsError
  });

  const [userRecord, resolved] = await Promise.all([
    auth.getUser(uid),
    resolveInstitutionRecordBySlug(db, normalizedSlug, HttpsError)
  ]);

  const verifiedEmail = resolveVerifiedClaimEmail(tokenEmail, signInProvider, userRecord, HttpsError);

  if (!resolved.found || !resolved.institution || !resolved.ref) {
    throw new HttpsError('not-found', 'Institusi bagi pautan slug ini tidak ditemui.');
  }

  if (
    typeof request.data?.institutionId === 'string' &&
    request.data.institutionId.trim() &&
    request.data.institutionId.trim() !== resolved.institution.institutionId
  ) {
    throw new HttpsError('permission-denied', 'ID institusi tidak sepadan dengan slug yang disahkan.');
  }

  const institutionId = resolved.institution.institutionId;
  const requestId = accessRequestDocumentId(institutionId, uid);
  const requestRef = db.doc(`institutionAccessRequests/${requestId}`);
  const memberRef = db.doc(`institutions/${institutionId}/members/${uid}`);
  const userMembershipRef = db.doc(`users/${uid}/memberships/${institutionId}`);

  const requesterIdentity = extractVerifiedRequesterIdentity({
    uid,
    verifiedEmail,
    userRecord,
    tokenName: request.auth?.token?.name
  });

  let createdInstitutionSummary = resolved.institution;
  let storedRequest = null;

  await db.runTransaction(async (transaction) => {
    const [instSnap, memberSnap, userMembershipSnap, existingRequestSnap] = await Promise.all([
      transaction.get(resolved.ref),
      transaction.get(memberRef),
      transaction.get(userMembershipRef),
      transaction.get(requestRef)
    ]);

    const evaluation = evaluateInstitutionAccessState({
      uid,
      institutionData: instSnap.exists ? instSnap.data() : null,
      memberData: memberSnap.exists ? memberSnap.data() : null,
      userMembershipData: userMembershipSnap.exists ? userMembershipSnap.data() : null,
      accessRequestData: existingRequestSnap.exists ? existingRequestSnap.data() : null,
      requestId
    });

    if (evaluation.accessStatus === 'INSTITUTION_NOT_FOUND') {
      throw new HttpsError('not-found', 'Institusi tidak ditemui.');
    }
    if (evaluation.accessStatus === 'INSTITUTION_INACTIVE') {
      throw new HttpsError('failed-precondition', 'Institusi ini tidak aktif atau sedang digantung.');
    }
    if (evaluation.accessStatus === 'ACTIVE_MEMBER') {
      throw new HttpsError('already-exists', 'Anda sudah menjadi ahli aktif dalam institusi ini.');
    }
    if (evaluation.accessStatus === 'REVOKED') {
      throw new HttpsError('permission-denied', 'Akses anda bagi institusi ini telah dibatalkan oleh pentadbir.');
    }
    if (evaluation.accessStatus === 'PENDING') {
      throw new HttpsError('already-exists', 'Permintaan akses anda sudah dihantar dan sedang menunggu kelulusan.');
    }
    if (evaluation.accessStatus === 'REJECTED') {
      throw new HttpsError('failed-precondition', 'Permintaan akses anda sebelum ini telah ditolak oleh pentadbir institusi.');
    }

    createdInstitutionSummary = pickPublicInstitutionSummary(instSnap.id, instSnap.data());
    const now = FieldValue.serverTimestamp();
    const recordPayload = {
      requestId,
      institutionId,
      institutionSlug: createdInstitutionSummary.slug,
      userId: requesterIdentity.userId,
      userEmail: requesterIdentity.userEmail,
      userDisplayName: requesterIdentity.userDisplayName,
      ...(requesterIdentity.userPhotoURL ? { userPhotoURL: requesterIdentity.userPhotoURL } : {}),
      status: 'PENDING',
      requestedAt: now,
      updatedAt: now
    };

    transaction.create(requestRef, recordPayload);
    storedRequest = serializeAccessRequest(
      {
        ...recordPayload,
        requestedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      },
      requestId
    );
  });

  return {
    created: true,
    institution: createdInstitutionSummary,
    accessStatus: 'PENDING',
    accessRequest: storedRequest
  };
});

export const listInstitutionAccessRequests = onCall({ region: REGION, invoker: 'public' }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, statusFilter } = validateListAccessRequestsPayload(request.data, HttpsError);

  const { institutionSnapshot } = await requireInstitutionMemberAdmin(
    actorAuth.uid,
    institutionId,
    actorAuth
  );

  const snapshot = await db
    .collection('institutionAccessRequests')
    .where('institutionId', '==', institutionId)
    .get();

  const { requests, counts } = filterAndSummarizeAccessRequests(
    snapshot.docs.map((document) => ({ id: document.id, data: document.data() })),
    statusFilter
  );

  return {
    institution: pickPublicInstitutionSummary(institutionSnapshot.id, institutionSnapshot.data()),
    requests,
    counts
  };
});

export const approveInstitutionAccessRequest = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, requestId, role, managedDepartments } = validateApproveAccessRequestPayload(
    request.data,
    HttpsError
  );

  await requireInstitutionMemberAdmin(actorAuth.uid, institutionId, actorAuth);

  const preflightSnap = await db.doc(`institutionAccessRequests/${requestId}`).get();
  if (!preflightSnap.exists) {
    throw new HttpsError('not-found', 'Permintaan akses tidak ditemui.');
  }

  const preflightData = preflightSnap.data();
  if (preflightData?.institutionId !== institutionId) {
    throw new HttpsError(
      'permission-denied',
      'Permintaan akses ini tidak tergolong dalam institusi yang dipilih.'
    );
  }

  const applicantUid = typeof preflightData?.userId === 'string' ? preflightData.userId.trim() : '';
  if (!validId.test(applicantUid) || accessRequestDocumentId(institutionId, applicantUid) !== requestId) {
    throw new HttpsError('failed-precondition', 'Rekod permintaan akses tidak konsisten.');
  }

  if (applicantUid === actorAuth.uid) {
    throw new HttpsError(
      'permission-denied',
      'Anda tidak dibenarkan meluluskan permintaan akses anda sendiri.'
    );
  }

  if (preflightData?.status === 'APPROVED') {
    throw new HttpsError(
      'failed-precondition',
      'Permintaan akses ini telahpun diluluskan sebelum ini.'
    );
  }
  if (preflightData?.status !== 'PENDING') {
    throw new HttpsError(
      'failed-precondition',
      'Hanya permintaan berstatus PENDING boleh diluluskan.'
    );
  }

  let applicantUserRecord;
  try {
    applicantUserRecord = await auth.getUser(applicantUid);
  } catch (error) {
    if (error?.code === 'auth/user-not-found') {
      throw new HttpsError('failed-precondition', 'Akaun Firebase pemohon tidak ditemui.');
    }
    throw error;
  }

  const verifiedApplicant = assertVerifiedFirebaseUserRecord(
    applicantUserRecord,
    null,
    HttpsError,
    'failed-precondition'
  );

  await assertNoOtherActiveMemberForEmail(institutionId, verifiedApplicant.email, applicantUid);

  return executeApproveAccessRequestTransaction({
    db,
    institutionId,
    requestId,
    role,
    managedDepartments,
    actorUid: actorAuth.uid,
    actorEmail: actorAuth.email,
    verifiedApplicantEmail: verifiedApplicant.email,
    verifiedApplicantDisplayName: applicantUserRecord.displayName || '',
    serverTimestamp: () => FieldValue.serverTimestamp(),
    deleteField: () => FieldValue.delete(),
    HttpsErrorCtor: HttpsError
  });
});

export const rejectInstitutionAccessRequest = onCall({ region: REGION }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, requestId, rejectionNote } = validateRejectAccessRequestPayload(
    request.data,
    HttpsError
  );

  await requireInstitutionMemberAdmin(actorAuth.uid, institutionId, actorAuth);

  return executeRejectAccessRequestTransaction({
    db,
    institutionId,
    requestId,
    rejectionNote,
    actorUid: actorAuth.uid,
    actorEmail: actorAuth.email,
    serverTimestamp: () => FieldValue.serverTimestamp(),
    deleteField: () => FieldValue.delete(),
    HttpsErrorCtor: HttpsError
  });
});

export const revokeInstitutionMember = onCall({ region: REGION, invoker: 'public' }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, targetUid } = validateRevokeInstitutionMemberPayload(
    request.data,
    HttpsError
  );

  const { isPlatformOwner } = await requireInstitutionMemberAdmin(
    actorAuth.uid,
    institutionId,
    actorAuth,
    { allowSuspendedForPlatformOwner: true }
  );

  return executeRevokeInstitutionMemberTransaction({
    db,
    institutionId,
    targetUid,
    actorUid: actorAuth.uid,
    isPlatformOwner,
    serverTimestamp: () => FieldValue.serverTimestamp(),
    HttpsErrorCtor: HttpsError
  });
});

export const getAuthorizedAttendanceReport = onCall({ region: REGION, invoker: 'public' }, async (request) => {
  const actorAuth = requireSignedIn(request);
  const { institutionId, reportScope, department, eventId, startDate, endDate } =
    validateAttendanceReportRequest(request.data, HttpsError);

  const [institutionSnapshot, settingsSnapshot, memberSnapshot, userMembershipSnapshot, userRecord] =
    await Promise.all([
      db.doc(`institutions/${institutionId}`).get(),
      db.doc(`institutions/${institutionId}/settings/general`).get(),
      db.doc(`institutions/${institutionId}/members/${actorAuth.uid}`).get(),
      db.doc(`users/${actorAuth.uid}/memberships/${institutionId}`).get(),
      auth.getUser(actorAuth.uid)
    ]);

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    actorAuth.signInProvider,
    HttpsError,
    'permission-denied'
  );
  const invitationSnapshot = await fetchAdminInvitationSnapshot(institutionId, verifiedRecord.email);

  const institutionData = institutionSnapshot.exists ? institutionSnapshot.data() : null;
  const settingsData = settingsSnapshot.exists ? settingsSnapshot.data() : null;
  const memberData = memberSnapshot.exists ? memberSnapshot.data() : null;
  const userMembershipData = userMembershipSnapshot.exists ? userMembershipSnapshot.data() : null;
  const appointmentData = invitationSnapshot?.exists ? invitationSnapshot.data() : null;

  const actor = authorizeAttendanceReportActor({
    uid: actorAuth.uid,
    institutionId,
    institutionData,
    memberData,
    userMembershipData,
    appointmentData,
    userRecord,
    signInProvider: actorAuth.signInProvider,
    HttpsErrorCtor: HttpsError
  });

  if (actor.adminEvaluation?.needsReconciliation) {
    await reconcileInstitutionAdminMembershipDocs({
      uid: actorAuth.uid,
      institutionId,
      userRecord,
      signInProvider: actorAuth.signInProvider,
      evaluation: actor.adminEvaluation
    });
  }

  return executeAuthorizedAttendanceReport({
    db,
    institutionId,
    institutionData,
    settingsData,
    actor,
    issuerUid: actorAuth.uid,
    issuerEmail: actor.verifiedEmail || actorAuth.email,
    reportScope,
    department,
    eventId,
    startDate,
    endDate,
    HttpsErrorCtor: HttpsError
  });
});

export const getPublicSessionReport = onCall({ region: REGION, invoker: 'public' }, async (request) => {
  const slug = request.data?.slug;
  if (typeof slug !== 'string') return { available: false };
  return resolvePublicSessionReport({ db, slug });
});

// CSV staff writes remain authorized by the existing Firestore Rules. Credential
// provisioning is exclusively server-side and runs from the committed staff row.
export const provisionPsadCredentialOnStaffWrite = onDocumentWritten({
  document: 'institutions/{institutionId}/staff/{staffId}',
  region: REGION,
  secrets: [psadPinPepper]
}, async (event) => {
  const { institutionId, staffId } = event.params;
  try {
    return await provisionPsadStaffCredential({
      db,
      institutionId,
      staffId,
      pepper: psadPinPepper.value()
    });
  } catch (error) {
    // No email, PIN material, secret value, activation data or token is logged.
    console.error('PSAD credential provisioning failed.', {
      institutionId,
      staffId,
      errorCode: typeof error?.code === 'string' ? error.code : 'provisioning-failed'
    });
    throw error;
  }
});

export const backfillPsadCredentials = onCall({
  region: REGION,
  timeoutSeconds: 540,
  secrets: [psadPinPepper]
}, async (request) => {
  const actor = requireSignedIn(request);
  const institutionId = request.data?.institutionId;
  const cursor = request.data?.cursor || null;
  const pageSize = request.data?.pageSize === undefined
    ? PSAD_BACKFILL_PAGE_SIZE
    : request.data.pageSize;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > PSAD_BACKFILL_PAGE_SIZE ||
      (cursor !== null && (typeof cursor !== 'string' || !validId.test(cursor)))) {
    throw new HttpsError('invalid-argument', 'Parameter backfill PSAD tidak sah.');
  }
  await requireInstitutionMemberAdmin(actor.uid, institutionId, actor);

  let query = db.collection(`institutions/${institutionId}/staff`)
    .orderBy(FieldPath.documentId())
    .limit(pageSize);
  if (cursor) query = query.startAfter(cursor);
  const page = await query.get();
  const summary = { processed: 0, provisioned: 0, alreadyProvisioned: 0, duplicates: 0, inactive: 0 };
  for (const staffDocument of page.docs) {
    summary.processed += 1;
    try {
      const result = await provisionPsadStaffCredential({
        db,
        institutionId,
        staffId: staffDocument.id,
        actorUid: actor.uid,
        pepper: psadPinPepper.value()
      });
      if (result.status === 'PROVISIONED') summary.provisioned += 1;
      else if (result.status === 'ALREADY_PROVISIONED') summary.alreadyProvisioned += 1;
      else if (result.status === 'DUPLICATE') summary.duplicates += 1;
      else summary.inactive += 1;
    } catch {
      throw new HttpsError('internal', 'Backfill credential PSAD gagal; ulang halaman yang sama dengan selamat.');
    }
  }
  return {
    ...summary,
    cursor: page.docs.at(-1)?.id || cursor,
    hasMore: page.size === pageSize
  };
});

export const activatePsadStaffCredential = onCall({ region: REGION, invoker: 'public' }, async (request) => {
  const uid = request.auth?.uid;
  const token = request.auth?.token;
  if (typeof uid !== 'string' || !validId.test(uid) || token?.email_verified !== true) {
    throw new HttpsError('unauthenticated', 'Sahkan alamat emel institusi sebelum mengaktifkan akaun PSAD.');
  }
  const institutionId = request.data?.institutionId;
  if (typeof institutionId !== 'string' || !validId.test(institutionId)) {
    throw new HttpsError('invalid-argument', 'Konteks institusi tidak sah.');
  }
  try {
    assertRecentPsadActivationAuthTime(token.auth_time);
    const userRecord = await auth.getUser(uid);
    const email = assertVerifiedPsadActivationIdentity(userRecord, token.email);
    const result = await activatePsadCredentialForVerifiedEmail({ db, institutionId, email, uid });
    return { activated: true, mustChangePin: true, status: result.status };
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    if (error?.message?.includes('Recent Firebase authentication')) {
      throw new HttpsError('unauthenticated', 'Log masuk semula selepas mengesahkan emel institusi.');
    }
    if (error?.message?.includes('verified email') || error?.message?.includes('approved')) {
      throw new HttpsError('permission-denied', 'Akaun ini tidak sepadan dengan emel staf berdaftar.');
    }
    throw new HttpsError('failed-precondition', 'Pemetaan staf atau activation PSAD tidak tersedia.');
  }
});

export const psadPinLogin = onCall({
  region: REGION,
  invoker: 'public',
  secrets: [psadPinPepper],
  maxInstances: 20
}, async (request) => {
  try {
    return await authenticatePsadPin({
      db,
      auth,
      institutionId: request.data?.institutionId,
      email: request.data?.email,
      pin: request.data?.pin,
      ipAddress: request.rawRequest?.ip,
      pepper: psadPinPepper.value()
    });
  } catch (error) {
    if (error?.code === 'unauthenticated') {
      throw new HttpsError('unauthenticated', 'Emel institusi atau PIN tidak sah.');
    }
    console.error('PSAD PIN authentication failed.', {
      errorCode: typeof error?.code === 'string' ? error.code : 'authentication-failed'
    });
    throw new HttpsError('internal', 'Log masuk PSAD tidak dapat diproses. Sila cuba lagi.');
  }
});

export const changePsadStaffPin = onCall({
  region: REGION,
  invoker: 'public',
  secrets: [psadPinPepper],
  maxInstances: 20
}, async (request) => {
  try {
    return await executePsadPinChange({
      db,
      auth,
      request,
      currentPin: request.data?.currentPin,
      newPin: request.data?.newPin,
      pepper: psadPinPepper.value()
    });
  } catch (error) {
    if (error?.code === 'unauthenticated' || error?.code === 'permission-denied' ||
        error?.code === 'failed-precondition' || error?.code === 'invalid-argument') {
      throw new HttpsError(error.code, error.message);
    }
    console.error('PSAD PIN change failed.', {
      errorCode: typeof error?.code === 'string' ? error.code : 'pin-change-failed'
    });
    throw new HttpsError('internal', 'PIN PSAD tidak dapat dikemas kini. Sila cuba lagi.');
  }
});



