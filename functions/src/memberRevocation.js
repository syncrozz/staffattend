import { normalizeManagedDepartments } from './departmentManager.js';
import { normalizeAuthEmail } from './institutionAdminAuth.js';
import { invitationDocumentId } from './memberInvitations.js';

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function validateRevokeInstitutionMemberPayload(rawData, HttpsErrorCtor) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw new HttpsErrorCtor('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const rawUid =
    typeof payload.uid === 'string'
      ? payload.uid
      : typeof payload.targetUid === 'string'
      ? payload.targetUid
      : '';
  const targetUid = rawUid.trim();
  if (!VALID_ID_PATTERN.test(targetUid)) {
    throw new HttpsErrorCtor('invalid-argument', 'UID ahli institusi tidak sah.');
  }

  return { institutionId, targetUid };
}

export async function executeRevokeInstitutionMemberTransaction({
  db,
  institutionId,
  targetUid,
  actorUid,
  isPlatformOwner,
  serverTimestamp,
  HttpsErrorCtor
}) {
  if (!VALID_ID_PATTERN.test(institutionId) || !VALID_ID_PATTERN.test(targetUid)) {
    throw new HttpsErrorCtor('invalid-argument', 'Parameter pembatalan keahlian tidak sah.');
  }

  if (targetUid === actorUid) {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Anda tidak dibenarkan menarik balik akses akaun anda sendiri.'
    );
  }

  const institutionRef = db.doc(`institutions/${institutionId}`);
  const memberRef = db.doc(`institutions/${institutionId}/members/${targetUid}`);
  const userMembershipRef = db.doc(`users/${targetUid}/memberships/${institutionId}`);

  let result = null;

  await db.runTransaction(async (transaction) => {
    const [instSnap, memberSnap, userMembershipSnap] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(memberRef),
      transaction.get(userMembershipRef)
    ]);

    if (!instSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Institusi tidak ditemui.');
    }

    const instData = instSnap.data() || {};
    if (!isPlatformOwner && instData.status !== 'ACTIVE') {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Institusi ini tidak aktif atau sedang digantung.'
      );
    }

    if (!memberSnap.exists && !userMembershipSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Rekod keahlian ahli tidak ditemui dalam institusi ini.');
    }

    const memberData = memberSnap.exists ? memberSnap.data() : null;
    const userMembershipData = userMembershipSnap.exists ? userMembershipSnap.data() : null;

    if (
      memberData &&
      ((memberData.uid && memberData.uid !== targetUid) ||
        (memberData.institutionId && memberData.institutionId !== institutionId))
    ) {
      throw new HttpsErrorCtor('failed-precondition', 'Rekod keahlian institusi tidak konsisten.');
    }

    if (
      userMembershipData &&
      ((userMembershipData.uid && userMembershipData.uid !== targetUid) ||
        (userMembershipData.institutionId && userMembershipData.institutionId !== institutionId))
    ) {
      throw new HttpsErrorCtor('failed-precondition', 'Ringkasan keahlian pengguna tidak konsisten.');
    }

    const targetRole = memberData?.role || userMembershipData?.role || null;
    const isTargetInstitutionAdmin =
      memberData?.role === 'INSTITUTION_ADMIN' || userMembershipData?.role === 'INSTITUTION_ADMIN';

    if (isTargetInstitutionAdmin && !isPlatformOwner) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Hanya Platform Owner boleh menarik balik keahlian Pentadbir Institusi (INSTITUTION_ADMIN).'
      );
    }

    // If a Platform Owner revokes an INSTITUTION_ADMIN, also inspect any accepted appointment
    // for the same email so admin reconciliation cannot reactivate a revoked admin later.
    let appointmentRef = null;
    let appointmentSnap = null;
    const targetEmail = normalizeAuthEmail(memberData?.email);
    if (isTargetInstitutionAdmin && isPlatformOwner && targetEmail) {
      try {
        appointmentRef = db.doc(
          `institutionInvitations/${invitationDocumentId(institutionId, targetEmail)}`
        );
        appointmentSnap = await transaction.get(appointmentRef);
      } catch {
        appointmentRef = null;
        appointmentSnap = null;
      }
    }

    const appointmentData = appointmentSnap?.exists ? appointmentSnap.data() : null;
    const appointmentMatchesAdmin = Boolean(
      appointmentData &&
        appointmentData.institutionId === institutionId &&
        appointmentData.role === 'INSTITUTION_ADMIN' &&
        appointmentData.status !== 'REVOKED' &&
        (!appointmentData.acceptedUid || appointmentData.acceptedUid === targetUid)
    );

    const memberAlreadyRevoked = !memberSnap.exists || memberData?.status === 'REVOKED';
    const summaryAlreadyRevoked =
      userMembershipSnap.exists
        ? userMembershipData?.status === 'REVOKED'
        : !memberSnap.exists;

    if (memberAlreadyRevoked && summaryAlreadyRevoked && !appointmentMatchesAdmin) {
      result = {
        status: 'REVOKED',
        uid: targetUid,
        institutionId,
        role: targetRole,
        alreadyRevoked: true,
        appointmentRevoked: false
      };
      return;
    }

    const now = serverTimestamp();

    if (memberSnap.exists) {
      transaction.update(memberRef, {
        status: 'REVOKED',
        assignedByUid: actorUid,
        updatedAt: now
      });
    }

    if (userMembershipSnap.exists) {
      transaction.update(userMembershipRef, {
        status: 'REVOKED',
        updatedAt: now
      });
    } else if (memberSnap.exists && targetRole) {
      const normalizedDepartments =
        targetRole === 'DEPARTMENT_MANAGER'
          ? normalizeManagedDepartments(memberData?.managedDepartments)
          : null;
      transaction.set(userMembershipRef, {
        uid: targetUid,
        institutionId,
        institutionName:
          (typeof instData.name === 'string' && instData.name.trim()) || institutionId,
        institutionCode:
          (typeof instData.code === 'string' && instData.code.trim()) || institutionId.toUpperCase(),
        role: targetRole,
        status: 'REVOKED',
        ...(targetRole === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
          ? { managedDepartments: normalizedDepartments }
          : {}),
        updatedAt: now
      });
    }

    if (appointmentRef && appointmentMatchesAdmin) {
      transaction.update(appointmentRef, {
        status: 'REVOKED',
        revokedByUid: actorUid,
        revokedAt: now,
        updatedAt: now
      });
    }

    result = {
      status: 'REVOKED',
      uid: targetUid,
      institutionId,
      role: targetRole,
      alreadyRevoked: false,
      appointmentRevoked: appointmentMatchesAdmin
    };
  });

  return result;
}
