import test from 'node:test';
import assert from 'node:assert/strict';
import { selectAudienceStaff } from '../src/utils/sessionAudience.ts';

test('selectAudienceStaff counts active staff once across selected departments', () => {
  const staff = [
    { id: 'ST001', name: 'STAFF ONE', status: 'ACTIVE', department: 'Pentadbiran' },
    { id: 'ST001', name: 'STAFF ONE', status: 'ACTIVE', department: 'Akademik' },
    { id: 'ST002', name: 'STAFF TWO', status: 'ACTIVE', department: 'Akademik' },
    { id: 'ST003', name: 'STAFF THREE', status: 'INACTIVE', department: 'Akademik' },
    { id: 'ST004', name: 'STAFF FOUR', status: 'ACTIVE', department: 'Kewangan' }
  ];

  const result = selectAudienceStaff(staff, ['Pentadbiran', 'Akademik']);

  assert.deepEqual(result.map(({ id }) => id), ['ST001', 'ST002']);
});

test('selectAudienceStaff treats a null department selection as all active staff', () => {
  const staff = [
    { id: 'ST001', name: 'STAFF ONE', status: 'ACTIVE', department: 'Pentadbiran' },
    { id: 'ST001', name: 'STAFF ONE', status: 'ACTIVE', department: 'Akademik' },
    { id: 'ST002', name: 'STAFF TWO', status: 'INACTIVE', department: 'Akademik' }
  ];

  assert.deepEqual(selectAudienceStaff(staff, null).map(({ id }) => id), ['ST001']);
});
