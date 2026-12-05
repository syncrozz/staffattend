import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  EVENT_CATEGORIES,
  UNCATEGORIZED_FILTER,
  eventMatchesCategoryFilter,
  filterByEventCategory,
  getCategoryFilterLabel,
  getEventCategoryLabel,
  summarizeMatrixByCategory,
  toFilenameSegment
} from '../src/utils/eventCategory.ts';
import { buildAttendanceMatrix } from '../src/utils/attendanceMatrix.ts';
import { buildSessionDraftDocument, normalizeEventCategory } from '../functions/src/eventDate.js';

const TZ = 'Asia/Kuala_Lumpur';

const staff = [
  { id: 'S1', institutionId: 'inst', name: 'Ali', department: 'IT', position: 'P', email: '', status: 'ACTIVE' },
  { id: 'S2', institutionId: 'inst', name: 'Bala', department: 'IT', position: 'P', email: '', status: 'ACTIVE' }
];

const baseEvent = {
  institutionId: 'inst',
  status: 'CLOSED',
  targetDepartments: null,
  audienceSnapshotCount: 2,
  openedAt: '2026-11-01T01:00:00.000Z',
  createdAt: '2026-11-01T01:00:00.000Z'
};

const events = [
  { ...baseEvent, id: 'E1', name: 'Mesyuarat Bulanan', category: 'Mesyuarat', date: '2026-11-02' },
  { ...baseEvent, id: 'E2', name: 'Kursus Excel', category: 'Kursus', date: '2026-11-03' },
  { ...baseEvent, id: 'E3', name: 'Sesi Lama', date: '2026-11-04' }
];

const rec = (eventId, staffId, date) => ({
  id: `${eventId}__${staffId}`,
  institutionId: 'inst',
  eventId,
  eventName: eventId,
  staffId,
  staffName: staffId,
  staffDepartment: 'IT',
  timestamp: `${date}T02:00:00.000Z`,
  formattedTime: '10:00 AM',
  method: 'CAMERA_SCAN'
});

const records = [
  rec('E1', 'S1', '2026-11-02'),
  rec('E1', 'S2', '2026-11-02'),
  rec('E2', 'S1', '2026-11-03'),
  rec('E3', 'S2', '2026-11-04')
];

const filters = {
  department: 'ALL',
  eventId: 'ALL',
  startDate: '2026-11-01',
  endDate: '2026-11-30',
  searchTerm: '',
  isCustomDateRange: true
};

test('category helpers resolve labels and legacy uncategorised sessions', () => {
  assert.deepEqual([...EVENT_CATEGORIES], ['Mesyuarat', 'Program', 'Kursus', 'Taklimat', 'Aktiviti', 'Lain-lain']);
  assert.equal(getEventCategoryLabel(events[0]), 'Meeting');
  assert.equal(getEventCategoryLabel(events[2]), 'Uncategorized');
  assert.equal(getEventCategoryLabel({ category: 'Bogus' }), 'Uncategorized');
  assert.equal(eventMatchesCategoryFilter(events[2], UNCATEGORIZED_FILTER), true);
  assert.equal(eventMatchesCategoryFilter(events[0], UNCATEGORIZED_FILTER), false);
  assert.equal(eventMatchesCategoryFilter(events[1], 'ALL'), true);
  assert.equal(getCategoryFilterLabel('ALL'), 'All Activity Types');
  assert.equal(toFilenameSegment('ALL'), '');
  assert.equal(toFilenameSegment('Kursus'), '_Course');
  assert.equal(toFilenameSegment(UNCATEGORIZED_FILTER), '_Uncategorized');
});

test('filterByEventCategory narrows both events and attendance records', () => {
  const kursus = filterByEventCategory({ events, attendanceRecords: records, category: 'Kursus' });
  assert.deepEqual(kursus.events.map((e) => e.id), ['E2']);
  assert.deepEqual(kursus.attendanceRecords.map((r) => r.id), ['E2__S1']);

  const all = filterByEventCategory({ events, attendanceRecords: records, category: 'ALL' });
  assert.equal(all.events, events);
  assert.equal(all.attendanceRecords, records);
});

test('summarizeMatrixByCategory computes attendance % per activity type', () => {
  const matrix = buildAttendanceMatrix({ staffList: staff, events, attendanceRecords: records, timezone: TZ, filters });
  const summary = summarizeMatrixByCategory(matrix);
  const byKey = Object.fromEntries(summary.map((s) => [s.filter, s]));

  assert.deepEqual(summary.map((s) => s.filter), ['Mesyuarat', 'Kursus', UNCATEGORIZED_FILTER]);
  assert.equal(byKey.Mesyuarat.attendancePercentage, 100);
  assert.equal(byKey.Kursus.totalPresent, 1);
  assert.equal(byKey.Kursus.totalEligible, 2);
  assert.equal(byKey.Kursus.attendancePercentage, 50);
  assert.equal(byKey[UNCATEGORIZED_FILTER].label, 'Uncategorized');
});

test('backend draft builder supports title-only creation and stores only valid legacy categories', () => {
  assert.equal(normalizeEventCategory('Kursus'), 'Kursus');
  assert.equal(normalizeEventCategory(' Taklimat '), 'Taklimat');
  assert.equal(normalizeEventCategory('Hack'), null);
  assert.equal(normalizeEventCategory(undefined), null);

  const createdAt = new Date('2026-11-28T20:00:00.000Z');
  const titleOnly = buildSessionDraftDocument({
    eventId: 'E-TITLE', institutionId: 'inst', name: 'Mesyuarat Pengurusan KPMBP 2026',
    targetDepartments: null, actorUid: 'u', timezone: TZ, createdAt
  });
  assert.equal(titleOnly.id, 'E-TITLE');
  assert.equal(titleOnly.name, 'Mesyuarat Pengurusan KPMBP 2026');
  assert.equal(titleOnly.status, 'DRAFT');
  assert.equal(titleOnly.targetDepartments, null);
  assert.equal('category' in titleOnly, false);

  const withDepartments = buildSessionDraftDocument({
    eventId: 'E-DEPT', institutionId: 'inst', name: 'Mesyuarat Jabatan IT',
    targetDepartments: ['IT'], actorUid: 'u', timezone: TZ, createdAt
  });
  assert.deepEqual(withDepartments.targetDepartments, ['IT']);
  assert.equal('category' in withDepartments, false);

  const withCategory = buildSessionDraftDocument({
    eventId: 'E', institutionId: 'inst', name: 'Kursus', category: 'Kursus',
    targetDepartments: null, actorUid: 'u', timezone: TZ, createdAt
  });
  assert.equal(withCategory.category, 'Kursus');

  const invalid = buildSessionDraftDocument({
    eventId: 'E', institutionId: 'inst', name: 'X', category: 'Hack',
    targetDepartments: null, actorUid: 'u', timezone: TZ, createdAt
  });
  assert.equal('category' in invalid, false);
});

test('Add New Event and Reports UI remove Activity Type controls while preserving legacy data compatibility', () => {
  const reports = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
  const eventMgmt = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
  const scanner = fs.readFileSync('src/components/ScannerView.tsx', 'utf8');
  const fnIndex = fs.readFileSync('functions/src/index.js', 'utf8');

  // Backend legacy compatibility preserved
  assert.match(fnIndex, /normalizeEventCategory\(rawCategory\)/);

  // Reports UI: Activity Type filter & breakdown removed; activity grouping retained
  assert.doesNotMatch(reports, /id="reports-filter-category"/);
  assert.doesNotMatch(reports, /id="reports-category-breakdown"/);
  assert.doesNotMatch(reports, /All Activity Types/);
  assert.match(reports, /id="reports-activity-selector"/);

  // Add New Event form simplified: no Activity Type selection, validation, or category labels
  assert.doesNotMatch(eventMgmt, /Activity Type/);
  assert.doesNotMatch(eventMgmt, /create-event-category-label/);
  assert.doesNotMatch(eventMgmt, /EVENT_CATEGORIES/);
  assert.doesNotMatch(eventMgmt, /getEventCategoryLabel/);
  assert.match(eventMgmt, /Event Name \*/);
  assert.match(eventMgmt, /Create Event/);
  assert.match(eventMgmt, /Target Departments/);
  assert.match(eventMgmt, /handleSubmitRename/);
  assert.doesNotMatch(scanner, /getEventCategoryLabel/);
});
