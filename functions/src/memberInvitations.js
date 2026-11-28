import { createHash } from 'node:crypto';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeInvitationEmail(value) {
  if (typeof value !== 'string') throw new Error('Emel Google yang sah diperlukan.');
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) {
    throw new Error('Emel Google yang sah diperlukan.');
  }
  return email;
}

export function invitationDocumentId(institutionId, email) {
  return createHash('sha256')
    .update(`${institutionId}\u0000${normalizeInvitationEmail(email)}`)
    .digest('hex');
}

export function findClaimableInvitations(invitations, email) {
  const normalizedEmail = normalizeInvitationEmail(email);
  return invitations.filter((invitation) =>
    invitation.status === 'PENDING' &&
    typeof invitation.email === 'string' &&
    invitation.email.toLowerCase() === normalizedEmail
  );
}
