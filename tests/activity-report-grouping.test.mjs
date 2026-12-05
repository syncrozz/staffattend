import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  filterByActivityKey,
  groupEventsByActivity,
  groupEventsIntoActivityCards,
  normalizeActivityKey,
  toActivityFilenameSegment
} from '../src/utils/activityGroups.ts';
import { buildAttendanceMatrix } from '../src/utils/attendanceMatrix.ts';

const TZ = 'Asia/Kuala_Lumpur';

const staff = [
  { id: 'S1', institutionId: 'inst', name: 'Ali', department: 'Kaunseling', position: 'P', email: '', status: 'ACTIVE' },
  { id: 'S2', institutionId: 'inst', name: 'Anis', department: 'Pengajian Am', position: 'P', email: '', status: 'ACTIVE' },
  { id: 'S3', institutionId: 'inst', name: 'Afif', department: 'Pengajian Am', position: 'P', email: '', status: 'ACTIVE' }
];

const events = [
  {
    id: 'E1',
    institutionId: 'inst',
    name: 'Perhimpunan Mingguan',
    category: 'Program',
    date: '2026-11-29',
    status: 'CLOSED',
    targetDepartments: null,
    audienceSnapshotCount: 3,
    openedAt: '2026-11-29T01:00:00.000Z',
    createdAt: '2026-11-29T01:00:00.000Z'
  },
  {
    id: 'E2',
    institutionId: 'inst',
    name: 'Mesyuarat Jabatan Pengajian Am',
    category: 'Mesyuarat',
    date: '2026-11-29',
    status: 'CLOSED',
    targetDepartments: ['Pengajian Am'],
    audienceSnapshotCount: 2,
    openedAt: '2026-11-29T02:00:00.000Z',
    createdAt: '2026-11-29T02:00:00.000Z'
  },
  {
    id: 'E3',
    institutionId: 'inst',
    name: '  perhimpunan   mingguan ',
    category: 'Program',
    date: '2026-12-05',
    status: 'OPEN',
    targetDepartments: null,
    audienceSnapshotCount: 3,
    openedAt: '2026-12-05T01:00:00.000Z',
    createdAt: '2026-12-05T01:00:00.000Z'
  }
];

const records = [
  {
    id: 'E2__S2',
    institutionId: 'inst',
    eventId: 'E2',
    eventName: 'Mesyuarat Jabatan Pengajian Am',
    staffId: 'S2',
    staffName: 'Anis',
    staffDepartment: 'Pengajian Am',
    timestamp: '2026-11-29T02:05:00.000Z',
    formattedTime: '10:05 AM',
    method: 'CAMERA_SCAN'
  },
  {
    id: 'E3__S1',
    institutionId: 'inst',
    eventId: 'E3',
    eventName: 'Perhimpunan Mingguan',
    staffId: 'S1',
    staffName: 'Ali',
    staffDepartment: 'Kaunseling',
    timestamp: '2026-12-05T01:05:00.000Z',
    formattedTime: '09:05 AM',
    method: 'CAMERA_SCAN'
  }
];

test('groupEventsByActivity groups recurring sessions by normalized name and orders newest first', () => {
  assert.equal(normalizeActivityKey('  Perhimpunan   Mingguan '), 'perhimpunan mingguan');
  assert.equal(toActivityFilenameSegment('Perhimpunan Mingguan'), '_Perhimpunan_Mingguan');

  const groups = groupEventsByActivity({ events, attendanceRecords: records, timezone: TZ });
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, 'perhimpunan mingguan');
  assert.equal(groups[0].sessionCount, 2);
  assert.equal(groups[0].hasOpenSession, true);
  assert.equal(groups[0].latestDate, '2026-12-05');

  assert.equal(groups[1].key, 'mesyuarat jabatan pengajian am');
  assert.equal(groups[1].sessionCount, 1);
  assert.equal(groups[1].hasOpenSession, false);
});

test('filterByActivityKey isolates columns for a recurring activity with new sessions to the right', () => {
  const scoped = filterByActivityKey({
    events,
    attendanceRecords: records,
    activityKey: 'perhimpunan mingguan'
  });
  const matrix = buildAttendanceMatrix({
    staffList: staff,
    events: scoped.events,
    attendanceRecords: scoped.attendanceRecords,
    timezone: TZ,
    filters: {
      department: 'ALL',
      eventId: 'ALL',
      startDate: '2026-11-01',
      endDate: '2026-12-31',
      searchTerm: '',
      isCustomDateRange: true,
      hideIneligibleStaff: true
    }
  });

  // Only the two Perhimpunan Mingguan sessions appear, chronologically left-to-right
  assert.deepEqual(matrix.columns.map((c) => c.event.id), ['E1', 'E3']);
  assert.equal(matrix.rows.length, 3);
});

test('hideIneligibleStaff hides non-target department staff in department-scoped activity reports', () => {
  const scoped = filterByActivityKey({
    events,
    attendanceRecords: records,
    activityKey: 'mesyuarat jabatan pengajian am'
  });
  const matrix = buildAttendanceMatrix({
    staffList: staff,
    events: scoped.events,
    attendanceRecords: scoped.attendanceRecords,
    timezone: TZ,
    filters: {
      department: 'ALL',
      eventId: 'ALL',
      startDate: '2026-11-01',
      endDate: '2026-12-31',
      searchTerm: '',
      isCustomDateRange: true,
      hideIneligibleStaff: true
    }
  });

  // Kaunseling (S1) is NOT_ELIGIBLE and hidden; only Pengajian Am (S2, S3) remain
  assert.deepEqual(matrix.rows.map((r) => r.staff.id), ['S2', 'S3']);
  assert.equal(matrix.summary.totalStaff, 2);
});

test('groupEventsIntoActivityCards collapses recurring sessions into 1 card per activity preferring OPEN/latest', () => {
  const cards = groupEventsIntoActivityCards({ events, timezone: TZ });
  // E1 (CLOSED) and E3 (OPEN) share "Perhimpunan Mingguan" -> single card showing E3 (OPEN)
  assert.equal(cards.length, 2);
  assert.equal(cards[0].key, 'perhimpunan mingguan');
  assert.equal(cards[0].primaryEvent.id, 'E3');
  assert.equal(cards[0].totalSessionCount, 2);
  assert.equal(cards[0].previousSessionCount, 1);
  assert.equal(cards[0].hasOpenSession, true);
  assert.deepEqual(cards[0].sessions.map((s) => s.id), ['E3', 'E1']);

  assert.equal(cards[1].key, 'mesyuarat jabatan pengajian am');
  assert.equal(cards[1].primaryEvent.id, 'E2');
  assert.equal(cards[1].totalSessionCount, 1);
  assert.equal(cards[1].previousSessionCount, 0);
  assert.equal(cards[1].hasOpenSession, false);
});

test('groupEventsIntoActivityCards handles single session, multiple CLOSED sessions, and all status filters without distorting current session', () => {
  const mixedEvents = [
    ...events,
    // Multiple CLOSED sessions for "Kursus Pedagogi"
    {
      id: 'K1',
      institutionId: 'inst',
      name: 'Kursus Pedagogi',
      category: 'Kursus',
      date: '2026-10-10',
      status: 'CLOSED',
      targetDepartments: null,
      createdAt: '2026-10-10T01:00:00.000Z'
    },
    {
      id: 'K2',
      institutionId: 'inst',
      name: 'Kursus Pedagogi',
      category: 'Kursus',
      date: '2026-11-15',
      status: 'CLOSED',
      targetDepartments: null,
      createdAt: '2026-11-15T01:00:00.000Z'
    },
    // Single DRAFT activity
    {
      id: 'D1',
      institutionId: 'inst',
      name: 'Program Hari Keluarga',
      category: 'Program',
      date: '2026-12-20',
      status: 'DRAFT',
      targetDepartments: null,
      createdAt: '2026-12-05T01:00:00.000Z'
    },
    // Single ARCHIVED activity
    {
      id: 'A1',
      institutionId: 'inst',
      name: 'Taklimat Tahunan 2025',
      category: 'Taklimat',
      date: '2025-12-01',
      status: 'ARCHIVED',
      targetDepartments: null,
      createdAt: '2025-12-01T01:00:00.000Z'
    }
  ];

  // Filter CLOSED: Perhimpunan Mingguan matches because it has E1 (CLOSED),
  // BUT its primaryEvent MUST remain E3 (OPEN) — never overwritten to CLOSED!
  const closedCards = groupEventsIntoActivityCards({
    events: mixedEvents,
    statusFilter: 'CLOSED',
    timezone: TZ
  });
  const perhimpunan = closedCards.find((c) => c.key === 'perhimpunan mingguan');
  assert.ok(perhimpunan);
  assert.equal(perhimpunan.primaryEvent.id, 'E3');
  assert.equal(perhimpunan.primaryEvent.status, 'OPEN');
  assert.equal(perhimpunan.hasOpenSession, true);
  assert.equal(perhimpunan.matchingFilterCount, 1);

  // Multiple CLOSED sessions -> 1 card showing newest CLOSED (K2)
  const kursus = closedCards.find((c) => c.key === 'kursus pedagogi');
  assert.ok(kursus);
  assert.equal(kursus.primaryEvent.id, 'K2');
  assert.equal(kursus.totalSessionCount, 2);
  assert.equal(kursus.previousSessionCount, 1);
  assert.equal(kursus.hasOpenSession, false);

  // Filter OPEN
  const openCards = groupEventsIntoActivityCards({
    events: mixedEvents,
    statusFilter: 'OPEN',
    timezone: TZ
  });
  assert.deepEqual(openCards.map((c) => c.key), ['perhimpunan mingguan']);

  // Filter DRAFT
  const draftCards = groupEventsIntoActivityCards({
    events: mixedEvents,
    statusFilter: 'DRAFT',
    timezone: TZ
  });
  assert.deepEqual(draftCards.map((c) => c.key), ['program hari keluarga']);

  // Filter ARCHIVED
  const archivedCards = groupEventsIntoActivityCards({
    events: mixedEvents,
    statusFilter: 'ARCHIVED',
    timezone: TZ
  });
  assert.deepEqual(archivedCards.map((c) => c.key), ['taklimat tahunan 2025']);

  // Search by activity name
  const searched = groupEventsIntoActivityCards({
    events: mixedEvents,
    searchTerm: 'pedagogi',
    timezone: TZ
  });
  assert.deepEqual(searched.map((c) => c.key), ['kursus pedagogi']);
});

test('UI wires activity-centric card hierarchy, session history, and strict per-session ID actions', () => {
  const reports = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
  const eventMgmt = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
  assert.match(reports, /id="reports-activity-selector"/);
  assert.match(reports, /id="reports-start-new-session-btn"/);
  assert.match(reports, /hideIneligibleStaff/);
  assert.match(eventMgmt, /onStartNewSessionForActivity/);
  assert.match(eventMgmt, /groupEventsIntoActivityCards/);
  assert.match(eventMgmt, /Current Session Attendance/);
  assert.match(eventMgmt, /View Session History/);
  assert.match(eventMgmt, /Session History/);
  assert.match(eventMgmt, /New Session/);
  assert.match(eventMgmt, /!hasOpenSession/);
  // Modal actions strictly reference selectedEventForDetail.id (not primaryEvent)
  assert.match(eventMgmt, /const id = selectedEventForDetail\.id;[\s\S]*onOpenEventReport\(id\)/);
  assert.match(eventMgmt, /onActivateEvent\(selectedEventForDetail\.id\)/);
});
