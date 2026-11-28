import test from 'node:test';
import assert from 'node:assert/strict';
import { selectEligibleAudienceMembers } from '../functions/src/sessionAudience.js';

test('activation snapshot includes each active staff identity once across selected departments', () => {
  const staffDocuments = [
    { id: 'ST001', data: { status: 'ACTIVE', department: 'Pentadbiran', name: 'Staff One' } },
    { id: 'ST001', data: { status: 'ACTIVE', department: 'Akademik', name: 'Staff One' } },
    { id: 'ST002', data: { status: 'ACTIVE', department: 'Akademik', name: 'Staff Two' } },
    { id: 'ST003', data: { status: 'INACTIVE', department: 'Akademik', name: 'Staff Three' } }
  ];

  const result = selectEligibleAudienceMembers(staffDocuments, ['Pentadbiran', 'Akademik']);

  assert.deepEqual(result.map(({ id }) => id), ['ST001', 'ST002']);
});

test('activation snapshot includes all active staff when no department filter is selected', () => {
  const staffDocuments = [
    { id: 'ST001', data: { status: 'ACTIVE', department: 'Pentadbiran', name: 'Staff One' } },
    { id: 'ST002', data: { status: 'ACTIVE', department: 'Akademik', name: 'Staff Two' } },
    { id: 'ST003', data: { status: 'INACTIVE', department: 'Akademik', name: 'Staff Three' } }
  ];

  assert.deepEqual(selectEligibleAudienceMembers(staffDocuments, null).map(({ id }) => id), ['ST001', 'ST002']);
});
