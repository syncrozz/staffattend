import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_INSTITUTION_TIMEZONE,
  resolveValidTimezone,
  formatDateInTimezone,
  buildSessionDraftDocument
} from './eventDate.js';

test('resolveValidTimezone returns valid IANA timezone or falls back to Asia/Kuala_Lumpur', () => {
  assert.equal(resolveValidTimezone('Asia/Kuala_Lumpur'), 'Asia/Kuala_Lumpur');
  assert.equal(resolveValidTimezone('America/Los_Angeles'), 'America/Los_Angeles');
  assert.equal(resolveValidTimezone('Invalid/Timezone'), DEFAULT_INSTITUTION_TIMEZONE);
  assert.equal(resolveValidTimezone(''), DEFAULT_INSTITUTION_TIMEZONE);
  assert.equal(resolveValidTimezone(null), DEFAULT_INSTITUTION_TIMEZONE);
});

test('formatDateInTimezone resolves different calendar dates across institution timezones for the same instant', () => {
  // 2026-11-28T20:30:00Z -> 2026-11-29 in Asia/Kuala_Lumpur (+8), 2026-11-28 in America/New_York (-5)
  const utcInstant = new Date('2026-11-28T20:30:00.000Z');
  assert.equal(formatDateInTimezone(utcInstant, 'Asia/Kuala_Lumpur'), '2026-11-29');
  assert.equal(formatDateInTimezone(utcInstant, 'America/New_York'), '2026-11-28');
  assert.equal(formatDateInTimezone(utcInstant, 'UTC'), '2026-11-28');
});

test('buildSessionDraftDocument sets consistent date and createdAt from trusted backend Timestamp', () => {
  const instant = new Date('2026-11-28T17:00:00.000Z');
  const backendTimestamp = {
    seconds: Math.floor(instant.getTime() / 1000),
    nanoseconds: 0,
    toDate: () => instant
  };
  const draft = buildSessionDraftDocument({
    eventId: 'EVT-001',
    institutionId: 'kpmbp',
    name: 'Perhimpunan Pagi',
    targetDepartments: ['Akademik'],
    actorUid: 'uid-admin-1',
    timezone: 'Asia/Kuala_Lumpur',
    createdAt: backendTimestamp
  });

  assert.equal(draft.status, 'DRAFT');
  assert.equal(draft.date, '2026-11-29');
  assert.equal(draft.createdAt, backendTimestamp);
  assert.equal(draft.updatedAt, backendTimestamp);
  assert.equal(draft.date, formatDateInTimezone(draft.createdAt, 'Asia/Kuala_Lumpur'));
});
