import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findClaimableInvitations,
  invitationDocumentId,
  normalizeInvitationEmail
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
