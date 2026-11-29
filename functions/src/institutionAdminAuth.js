import { assertVerifiedFirebaseUserRecord, canUserAutoActivateAdmin } from './authGuard.js';
import { resolveRequiredProvider } from './memberInvitations.js';

export function normalizeAuthEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

export function isRevokedAdminAppointment(appointmentData, institutionId, verifiedEmail) {
  if (!appointmentData || appointmentData.role !== 'INSTITUTION_ADMIN') return false;
  if (appointmentData.institutionId !== institutionId) return false;
  if (normalizeAuthEmail(appointmentData.email) !== normalizeAuthEmail(verifiedEmail)) return false;
  return appointmentData.status === 'REVOKED' || Boolean(appointmentData.revokedAt);
}

export function isAcceptedAdminAppointmentValid({
  uid,
  institutionId,
  institutionData,
  appointmentData,
  userRecord,
  signInProvider
}) {
  if (!uid || !institutionId || !institutionData || institutionData.status !== 'ACTIVE') {
    return false;
  }
  if (!appointmentData || appointmentData.institutionId !== institutionId) {
    return false;
  }
  if (appointmentData.role !== 'INSTITUTION_ADMIN') {
    return false;
  }
  if (appointmentData.status !== 'ACCEPTED') {
    return false;
  }
  if (appointmentData.revokedAt || appointmentData.revokedByUid) {
    return false;
  }
  if (typeof appointmentData.acceptedUid !== 'string' || appointmentData.acceptedUid !== uid) {
    return false;
  }

  const verifiedEmail = normalizeAuthEmail(userRecord?.email);
  const appointmentEmail = normalizeAuthEmail(appointmentData.email);
  if (!verifiedEmail || !appointmentEmail || verifiedEmail !== appointmentEmail) {
    return false;
  }

  if (resolveRequiredProvider(appointmentData) === 'google.com' && signInProvider !== 'google.com') {
    return false;
  }

  return canUserAutoActivateAdmin(userRecord, appointmentEmail);
}

export function evaluateInstitutionAdminAccess({
  uid,
  institutionId,
  institutionData,
  memberData,
  userMembershipData,
  appointmentData,
  userRecord,
  signInProvider
}) {
  if (!uid || !institutionId) {
    return { allowed: false, reason: 'INVALID_CONTEXT', needsReconciliation: false };
  }

  if (!institutionData || institutionData.status !== 'ACTIVE') {
    return { allowed: false, reason: 'INSTITUTION_INACTIVE', needsReconciliation: false };
  }

  let verifiedRecord;
  try {
    verifiedRecord = assertVerifiedFirebaseUserRecord(
      userRecord,
      signInProvider,
      Error,
      'permission-denied'
    );
  } catch {
    return { allowed: false, reason: 'UNVERIFIED_USER', needsReconciliation: false };
  }

  const verifiedEmail = normalizeAuthEmail(verifiedRecord.email || userRecord?.email);
  if (!verifiedEmail) {
    return { allowed: false, reason: 'MISSING_EMAIL', needsReconciliation: false };
  }

  // A revoked admin appointment must always deny admin access, even if a stale member record existed.
  if (isRevokedAdminAppointment(appointmentData, institutionId, verifiedEmail)) {
    return { allowed: false, reason: 'APPOINTMENT_REVOKED', needsReconciliation: false };
  }

  const hasMatchingMemberEmail =
    !memberData ||
    !memberData.email ||
    normalizeAuthEmail(memberData.email) === verifiedEmail;

  const hasCanonicalActiveMember = Boolean(
    memberData &&
      memberData.uid === uid &&
      memberData.status === 'ACTIVE' &&
      memberData.role === 'INSTITUTION_ADMIN' &&
      hasMatchingMemberEmail
  );

  // If canonical active member exists, also check whether an active accepted appointment binds a different UID.
  if (
    hasCanonicalActiveMember &&
    appointmentData &&
    appointmentData.role === 'INSTITUTION_ADMIN' &&
    appointmentData.institutionId === institutionId &&
    appointmentData.status === 'ACCEPTED' &&
    typeof appointmentData.acceptedUid === 'string' &&
    appointmentData.acceptedUid !== uid
  ) {
    return { allowed: false, reason: 'APPOINTMENT_UID_MISMATCH', needsReconciliation: false };
  }

  const userMembershipSynced = Boolean(
    userMembershipData &&
      userMembershipData.uid === uid &&
      userMembershipData.institutionId === institutionId &&
      userMembershipData.role === 'INSTITUTION_ADMIN' &&
      userMembershipData.status === 'ACTIVE'
  );

  if (hasCanonicalActiveMember) {
    return {
      allowed: true,
      reason: 'CANONICAL_MEMBER',
      needsReconciliation: !userMembershipSynced,
      verifiedEmail,
      reconcileMember: false,
      reconcileUserMembership: !userMembershipSynced
    };
  }

  // PENDING appointments must never grant access or be repaired into active membership.
  if (
    appointmentData &&
    appointmentData.role === 'INSTITUTION_ADMIN' &&
    appointmentData.status === 'PENDING'
  ) {
    return { allowed: false, reason: 'APPOINTMENT_PENDING', needsReconciliation: false };
  }

  // Accepted appointment reconciliation: only when all verification & UID binding checks pass.
  const validAcceptedAppointment = isAcceptedAdminAppointmentValid({
    uid,
    institutionId,
    institutionData,
    appointmentData,
    userRecord,
    signInProvider
  });

  if (validAcceptedAppointment && hasMatchingMemberEmail) {
    return {
      allowed: true,
      reason: 'ACCEPTED_APPOINTMENT_RECONCILED',
      needsReconciliation: true,
      verifiedEmail,
      reconcileMember: true,
      reconcileUserMembership: !userMembershipSynced
    };
  }

  return { allowed: false, reason: 'NOT_INSTITUTION_ADMIN', needsReconciliation: false };
}
