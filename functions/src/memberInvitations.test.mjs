import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canProviderClaimInvitation,
  findClaimableInvitations,
  invitationDocumentId,
  normalizeInvitationEmail,
  partitionInvitationsForClaim,
  resolveRequiredProvider
} from './memberInvitations.js';

test('normalizeInvitationEmail trims and lowercases a valid email', () => {
  assert.equal(normalizeInvitationEmail('  Tahira@MARA.gov.my  '), 'tahira@mara.gov.my');
});

test('normalizeInvitationEmail rejects malformed email values', () => {
  assert.throws(() => normalizeInvitationEmail('not-an-email'), /Emel/);
});

test('invitationDocumentId is deterministic and does not expose its email input', () => {
  const first = invitationDocumentId('kpmbp', 'tahira@mara.gov.my');
  assert.equal(first, invitationDocumentId('kpmbp', 'TAHIRA@MARA.GOV.MY'));
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.doesNotMatch(first, /tahira|mara/i);
});

test('findClaimableInvitations returns only pending invites for the authenticated email', () => {
  const invitations = [
    { id: 'match', status: 'PENDING', email: 'tahira@mara.gov.my' },
    { id: 'other', status: 'PENDING', email: 'other@mara.gov.my' },
    { id: 'revoked', status: 'REVOKED', email: 'tahira@mara.gov.my' }
  ];

  assert.deepEqual(
    findClaimableInvitations(invitations, ' TAHIRA@mara.gov.my ').map(({ id }) => id),
    ['match']
  );
});

test('resolveRequiredProvider enforces Google-only for INSTITUTION_ADMIN and ANY_APPROVED for staff roles', () => {
  assert.equal(resolveRequiredProvider({ role: 'INSTITUTION_ADMIN' }), 'google.com');
  assert.equal(resolveRequiredProvider({ role: 'OPERATOR', requiredProvider: 'google.com' }), 'google.com');
  assert.equal(resolveRequiredProvider({ role: 'OPERATOR' }), 'ANY_APPROVED');
  assert.equal(resolveRequiredProvider({ role: 'VIEWER' }), 'ANY_APPROVED');
});

test('appointed Google user claims INSTITUTION_ADMIN while Microsoft and unappointed users are blocked', () => {
  const adminAppointment = {
    id: 'admin_appt',
    status: 'PENDING',
    email: 'admin.dilantik@gmail.com',
    role: 'INSTITUTION_ADMIN',
    requiredProvider: 'google.com'
  };
  const staffInvite = {
    id: 'staff_inv',
    status: 'PENDING',
    email: 'admin.dilantik@gmail.com',
    role: 'OPERATOR'
  };

  // Appointed Google user claims both
  const googleResult = partitionInvitationsForClaim(
    [adminAppointment, staffInvite],
    'Admin.Dilantik@gmail.com',
    'google.com'
  );
  assert.deepEqual(googleResult.claimable.map((i) => i.id), ['admin_appt', 'staff_inv']);
  assert.equal(googleResult.skippedGoogleOnlyAdmin.length, 0);

  // Microsoft user cannot claim Google-only Institution Admin appointment, only staff invite
  const msResult = partitionInvitationsForClaim(
    [adminAppointment, staffInvite],
    'admin.dilantik@gmail.com',
    'microsoft.com'
  );
  assert.deepEqual(msResult.claimable.map((i) => i.id), ['staff_inv']);
  assert.deepEqual(msResult.skippedGoogleOnlyAdmin.map((i) => i.id), ['admin_appt']);

  // Unappointed Google user receives no claimable appointments
  const unappointedResult = partitionInvitationsForClaim(
    [adminAppointment],
    'stranger@gmail.com',
    'google.com'
  );
  assert.equal(unappointedResult.claimable.length, 0);
  assert.equal(unappointedResult.skippedGoogleOnlyAdmin.length, 0);
});

test('revoked or already-claimed appointments cannot be claimed by any UID or provider', () => {
  const revokedByStatus = {
    id: 'revoked_status',
    status: 'REVOKED',
    email: 'admin@gmail.com',
    role: 'INSTITUTION_ADMIN',
    requiredProvider: 'google.com'
  };
  const revokedByTimestamp = {
    id: 'revoked_ts',
    status: 'PENDING',
    revokedAt: '2026-11-28T00:00:00Z',
    email: 'admin@gmail.com',
    role: 'INSTITUTION_ADMIN',
    requiredProvider: 'google.com'
  };
  const alreadyClaimed = {
    id: 'claimed',
    status: 'ACCEPTED',
    acceptedUid: 'uid_original_admin',
    email: 'admin@gmail.com',
    role: 'INSTITUTION_ADMIN',
    requiredProvider: 'google.com'
  };
  const pendingWithAcceptedUid = {
    id: 'locked_uid',
    status: 'PENDING',
    acceptedUid: 'uid_original_admin',
    email: 'admin@gmail.com',
    role: 'INSTITUTION_ADMIN',
    requiredProvider: 'google.com'
  };

  assert.equal(canProviderClaimInvitation(revokedByStatus, 'google.com'), false);
  assert.equal(canProviderClaimInvitation(revokedByTimestamp, 'google.com'), false);
  assert.equal(canProviderClaimInvitation(alreadyClaimed, 'google.com'), false);
  assert.equal(canProviderClaimInvitation(pendingWithAcceptedUid, 'google.com'), false);

  assert.deepEqual(
    findClaimableInvitations(
      [revokedByStatus, revokedByTimestamp, alreadyClaimed, pendingWithAcceptedUid],
      'admin@gmail.com',
      'google.com'
    ),
    []
  );
});

test('Phase 3 Stage 2 blocks claiming legacy deprecated VIEWER invitations across all providers', () => {
  const legacyViewerInvite = {
    id: 'legacy_viewer_inv',
    status: 'PENDING',
    email: 'viewer.legacy@gmail.com',
    role: 'VIEWER'
  };

  assert.equal(canProviderClaimInvitation(legacyViewerInvite, 'google.com'), false);
  assert.equal(canProviderClaimInvitation(legacyViewerInvite, 'microsoft.com'), false);

  const partitioned = partitionInvitationsForClaim(
    [legacyViewerInvite],
    'viewer.legacy@gmail.com',
    'google.com'
  );
  assert.equal(partitioned.claimable.length, 0);
  assert.equal(partitioned.skippedGoogleOnlyAdmin.length, 0);
});

