import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  filterByActivityKey,
  groupEventsByActivity,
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

test('UI wires activity report selector and Buka Sesi Baharu action', () => {
  const reports = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
  const eventMgmt = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
  assert.match(reports, /id="reports-activity-selector"/);
  assert.match(reports, /id="reports-start-new-session-btn"/);
  assert.match(reports, /hideIneligibleStaff/);
  assert.match(eventMgmt, /onStartNewSessionForActivity/);
  assert.match(eventMgmt, /Sesi Baharu/);
});
