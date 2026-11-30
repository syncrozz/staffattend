import { createHash } from 'node:crypto';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeInvitationEmail(value) {
  if (typeof value !== 'string') throw new Error('Emel akaun yang sah diperlukan.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new Error('Emel akaun yang sah diperlukan.');
  }
  return email;
}

export function invitationDocumentId(institutionId, email) {
  return createHash('sha256')
    .update(`${institutionId}\u0000${normalizeInvitationEmail(email)}`)
    .digest('hex');
}

export const ASSIGNABLE_INVITATION_ROLES = Object.freeze([
  'INSTITUTION_ADMIN',
  'DEPARTMENT_MANAGER',
  'OPERATOR'
]);

export function isDeprecatedInvitationRole(role) {
  return role === 'VIEWER';
}

export function resolveRequiredProvider(invitation) {
  if (invitation?.requiredProvider === 'google.com' || invitation?.role === 'INSTITUTION_ADMIN') {
    return 'google.com';
  }
  return 'ANY_APPROVED';
}

export function canProviderClaimInvitation(invitation, signInProvider) {
  if (!invitation || invitation.status !== 'PENDING') return false;
  if (invitation.acceptedUid || invitation.revokedAt) return false;
  if (isDeprecatedInvitationRole(invitation.role)) return false;

  const requiredProvider = resolveRequiredProvider(invitation);
  if (requiredProvider === 'google.com') {
    return signInProvider === 'google.com';
  }
  return signInProvider === 'google.com' || signInProvider === 'microsoft.com';
}

export function findClaimableInvitations(invitations, email, signInProvider = null) {
  const normalizedEmail = normalizeInvitationEmail(email);
  return invitations.filter((invitation) => {
    if (
      invitation?.status !== 'PENDING' ||
      invitation?.acceptedUid ||
      invitation?.revokedAt ||
      typeof invitation?.email !== 'string' ||
      invitation.email.toLowerCase() !== normalizedEmail
    ) {
      return false;
    }
    if (signInProvider !== null) {
      return canProviderClaimInvitation(invitation, signInProvider);
    }
    return true;
  });
}

export function partitionInvitationsForClaim(invitations, email, signInProvider) {
  const normalizedEmail = normalizeInvitationEmail(email);
  const claimable = [];
  const skippedGoogleOnlyAdmin = [];

  for (const invitation of invitations) {
    if (
      invitation?.status !== 'PENDING' ||
      invitation?.acceptedUid ||
      invitation?.revokedAt ||
      typeof invitation?.email !== 'string' ||
      invitation.email.toLowerCase() !== normalizedEmail
    ) {
      continue;
    }

    if (canProviderClaimInvitation(invitation, signInProvider)) {
      claimable.push(invitation);
    } else if (resolveRequiredProvider(invitation) === 'google.com') {
      skippedGoogleOnlyAdmin.push(invitation);
    }
  }

  return { claimable, skippedGoogleOnlyAdmin };
}
