import test from 'node:test';
import assert from 'node:assert/strict';
import { resolvePublicSessionReport } from './publicSessionReport.js';

function fakeDb(store) {
  return {
    doc(path) {
      return { async get() { const data = store[path]; return { exists: Boolean(data), data: () => data }; } };
    },
    collection(path) {
      const getDocs = (field, value) => async () => {
        const prefix = `${path}/`;
        return { docs: Object.entries(store).filter(([key, data]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/') && (field === undefined || data[field] === value)).map(([key, data]) => ({ id: key.slice(prefix.length), data: () => data })) };
      };
      return { get: getDocs(), where(field, _op, value) { return { get: getDocs(field, value) }; } };
    }
  };
}

const slug = 'safe_public_report_slug_123';
const base = {
  [`publicReportSlugs/${slug}`]: { reportSlug: slug, institutionId: 'inst_a', eventId: 'event_a' },
  'institutions/inst_a/events/event_a': { institutionId: 'inst_a', reportSlug: slug, status: 'CLOSED', name: 'Conference', date: '2026-01-10', openedAt: 'opened', closedAt: 'closed', audienceSnapshotCount: 2 },
  'institutions/inst_a/events/event_a/participantSnapshot/staff_a': { staffId: 'staff_a', staffName: 'Alice Example', staffDepartment: 'Science' },
  'institutions/inst_a/events/event_a/participantSnapshot/staff_b': { staffId: 'staff_b', staffName: 'Bob Example', staffDepartment: 'Arts' },
  'institutions/inst_a/attendanceRecords/event_a__staff_a': { eventId: 'event_a', staffId: 'staff_a', institutionId: 'inst_a', attendanceStatus: 'PRESENT', method: 'CAMERA_SCAN', email: 'private@example.test', remark: 'private canary', uid: 'uid-canary', deviceId: 'device-canary' },
  'institutions/inst_a/attendanceRecords/event_a__staff_b': { eventId: 'event_a', staffId: 'staff_b', institutionId: 'inst_a', attendanceStatus: 'EXCUSED', method: 'MANUAL_OVERRIDE' },
  'institutions/inst_a/attendanceDeclarations/event_a__staff_a': { eventId: 'event_a', staffId: 'staff_a', institutionId: 'inst_a', staffDepartment: 'Science', declarationStatus: 'DECLARED', reasonCode: 'MC', remark: 'declaration private canary' }
};

test('resolver returns only allowlisted closed-session snapshot report data', async () => {
  const result = await resolvePublicSessionReport({ db: fakeDb(base), slug });
  assert.deepEqual(result, { available: true, report: {
    sessionName: 'Conference', date: '2026-01-10', participants: [
      { name: 'Alice Example', department: 'Science', attendanceStatus: 'PRESENT', declarationStatus: 'DECLARED' },
      { name: 'Bob Example', department: 'Arts', attendanceStatus: 'EXCUSED' }
    ]
  } });
  assert.doesNotMatch(JSON.stringify(result), /private|canary|MC|staff_a|event_a|inst_a|device/i);
});

test('resolver accepts archived sessions and withholds reports for open or draft sessions', async () => {
  for (const status of ['ARCHIVED', 'OPEN', 'DRAFT']) {
    const store = structuredClone(base);
    store[`institutions/inst_a/events/event_a`].status = status;
    const result = await resolvePublicSessionReport({ db: fakeDb(store), slug });
    assert.equal(result.available, status === 'ARCHIVED');
  }
});

test('resolver fails safely for invalid slugs, mismatched mappings, tenant mismatch, and incomplete snapshots', async () => {
  assert.deepEqual(await resolvePublicSessionReport({ db: fakeDb(base), slug: 'short' }), { available: false });
  assert.deepEqual(await resolvePublicSessionReport({ db: fakeDb(base), slug: 'valid_but_missing_report_slug_123' }), { available: false });
  for (const mutate of [
    (store) => { store[`publicReportSlugs/${slug}`].reportSlug = 'other_valid_slug_123456'; },
    (store) => { store[`publicReportSlugs/${slug}`].eventId = 'other_event'; },
    (store) => { store[`institutions/inst_a/events/event_a`].institutionId = 'other_inst'; },
    (store) => { store[`institutions/inst_a/events/event_a`].audienceSnapshotCount = 3; },
    (store) => { delete store['institutions/inst_a/events/event_a/participantSnapshot/staff_b']; }
  ]) {
    const store = structuredClone(base); mutate(store);
    assert.deepEqual(await resolvePublicSessionReport({ db: fakeDb(store), slug }), { available: false });
  }
});

test('public resolver contract takes only slug and does not accept tenant or event authority', async () => {
  assert.deepEqual(await resolvePublicSessionReport({ db: fakeDb(base), slug, institutionId: 'attacker', eventId: 'attacker' }), await resolvePublicSessionReport({ db: fakeDb(base), slug }));
});

test('invalid or unrelated declaration records are excluded from the public projection', async () => {
  const store = structuredClone(base);
  store['institutions/inst_a/attendanceDeclarations/event_a__staff_a'].staffDepartment = 'Wrong department';
  const result = await resolvePublicSessionReport({ db: fakeDb(store), slug });
  assert.equal(result.report.participants[0].declarationStatus, undefined);
});
