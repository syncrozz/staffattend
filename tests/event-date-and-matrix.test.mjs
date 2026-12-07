import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEFAULT_INSTITUTION_TIMEZONE,
  isIsoCalendarDate,
  resolveValidTimezone,
  formatDateInTimezone,
  getCurrentDateInTimezone,
  resolveEventDate,
  formatShortDisplayDate
} from '../src/utils/eventDate.ts';
import {
  resolveDateRangeBounds,
  buildMatrixEventColumns,
  resolveCellStatus,
  buildAttendanceMatrix,
  exportMatrixToCSV,
  exportAllRecordsCSV,
  buildInstitutionJSONBackup
} from '../src/utils/attendanceMatrix.ts';
import { buildSessionDraftDocument } from '../functions/src/eventDate.js';

const reportsViewSource = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
const eventMgmtSource = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
const dashboardSource = fs.readFileSync('src/components/DashboardView.tsx', 'utf8');
const appSource = fs.readFileSync('src/App.tsx', 'utf8');
const functionsIndexSource = fs.readFileSync('functions/src/index.js', 'utf8');
const rulesSource = fs.readFileSync('firestore.rules', 'utf8');
const attendanceEngineSource = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');

// 1 & 2. Automatic Event Date & Institution Timezone Tests
test('timezone validation and calendar date formatting work consistently across institution timezones', () => {
  assert.equal(resolveValidTimezone('Asia/Kuala_Lumpur'), 'Asia/Kuala_Lumpur');
  assert.equal(resolveValidTimezone('America/New_York'), 'America/New_York');
  assert.equal(resolveValidTimezone('Bad/Zone'), DEFAULT_INSTITUTION_TIMEZONE);
  assert.equal(resolveValidTimezone(undefined), DEFAULT_INSTITUTION_TIMEZONE);

  assert.equal(isIsoCalendarDate('2026-11-29'), true);
  assert.equal(isIsoCalendarDate('2026-02-30'), false);
  assert.equal(isIsoCalendarDate('29-11-2026'), false);

  // Instant near midnight UTC: 2026-11-28T20:00:00Z -> Nov 29 in KL (+8), Nov 28 in NY (-5)
  const instant = new Date('2026-11-28T20:00:00.000Z');
  assert.equal(formatDateInTimezone(instant, 'Asia/Kuala_Lumpur'), '2026-11-29');
  assert.equal(formatDateInTimezone(instant, 'America/New_York'), '2026-11-28');
  assert.equal(getCurrentDateInTimezone('Asia/Kuala_Lumpur', instant), '2026-11-29');
});

test('backend buildSessionDraftDocument derives date from trusted Timestamp in institution timezone without manual input', () => {
  const instant = new Date('2026-11-28T20:00:00.000Z');
  const trustedTimestamp = { toDate: () => instant };

  const klDraft = buildSessionDraftDocument({
    eventId: 'EVT-KL',
    institutionId: 'inst-kl',
    name: 'Perhimpunan KL',
    targetDepartments: null,
    actorUid: 'uid-1',
    timezone: 'Asia/Kuala_Lumpur',
    createdAt: trustedTimestamp
  });
  const nyDraft = buildSessionDraftDocument({
    eventId: 'EVT-NY',
    institutionId: 'inst-ny',
    name: 'Morning Briefing NY',
    targetDepartments: ['Admin'],
    actorUid: 'uid-2',
    timezone: 'America/New_York',
    createdAt: trustedTimestamp
  });

  assert.equal(klDraft.status, 'DRAFT');
  assert.equal(klDraft.date, '2026-11-29');
  assert.equal(klDraft.createdAt, trustedTimestamp);
  assert.equal(nyDraft.date, '2026-11-28');
  assert.equal(nyDraft.createdAt, trustedTimestamp);

  // Verify createSessionDraft Cloud Function reads settings/general.timezone and uses Timestamp.now()
  const fnStart = functionsIndexSource.indexOf('export const createSessionDraft');
  const fnEnd = functionsIndexSource.indexOf('export const activateSession', fnStart);
  const createFnBody = functionsIndexSource.slice(fnStart, fnEnd);
  assert.match(createFnBody, /settings\/general/);
  assert.match(createFnBody, /Timestamp\.now\(\)/);
  assert.match(createFnBody, /buildSessionDraftDocument/);

  // Verify no manual date/time inputs exist in EventManagementView Quick Create modal
  const createModalStart = eventMgmtSource.indexOf('{/* Modal: Create New Event */}');
  const createModalEnd = eventMgmtSource.indexOf('{/* Modal: Event Detail Attendee List */}', createModalStart);
  const createModalMarkup = eventMgmtSource.slice(createModalStart, createModalEnd);
  assert.doesNotMatch(createModalMarkup, /type="date"|type="time"/);
});

// 3. Historical Event Date Fallback Tests
test('resolveEventDate prioritizes explicit date, falls back to createdAt/openedAt, and never fabricates missing dates', () => {
  assert.deepEqual(
    resolveEventDate({ date: '2025-04-10', createdAt: '2025-04-11T00:00:00.000Z' }, 'Asia/Kuala_Lumpur'),
    { date: '2025-04-10', source: 'explicit' }
  );

  // Missing explicit date -> uses createdAt in institution timezone
  assert.deepEqual(
    resolveEventDate({ createdAt: '2025-01-15T20:00:00.000Z' }, 'Asia/Kuala_Lumpur'),
    { date: '2025-01-16', source: 'createdAt_fallback' }
  );

  // Missing explicit date and createdAt -> uses openedAt
  assert.deepEqual(
    resolveEventDate({ openedAt: '2025-02-01T02:00:00.000Z' }, 'Asia/Kuala_Lumpur'),
    { date: '2025-02-01', source: 'createdAt_fallback' }
  );

  // No date fields at all -> never fabricates a date
  assert.deepEqual(
    resolveEventDate({}, 'Asia/Kuala_Lumpur'),
    { date: null, source: 'none' }
  );
  assert.equal(formatShortDisplayDate(null), 'No Date');
});

// 4. All-Time History Date Range & Empty Dataset Tests
test('resolveDateRangeBounds resolves earliest historical event or attendance date and handles empty datasets gracefully', () => {
  const now = new Date('2026-11-28T10:00:00.000Z'); // 2026-11-28 in Asia/Kuala_Lumpur

  // Empty dataset falls back cleanly to current date in institution timezone
  assert.deepEqual(
    resolveDateRangeBounds({ events: [], attendanceRecords: [], timezone: 'Asia/Kuala_Lumpur', now }),
    { earliestDate: '2026-11-28', currentDate: '2026-11-28' }
  );

  // Ignores DRAFT events with no attendance records; picks earliest valid historical event/record
  const bounds = resolveDateRangeBounds({
    events: [
      { id: 'DRAFT-OLD', institutionId: 'kpmbp', name: 'Draft', date: '2020-01-01', status: 'DRAFT' },
      { id: 'EV-2024', institutionId: 'kpmbp', name: 'Old Event', createdAt: '2024-03-05T08:00:00.000Z', status: 'CLOSED' },
      { id: 'EV-2026', institutionId: 'kpmbp', name: 'New Event', date: '2026-10-01', status: 'OPEN' }
    ],
    attendanceRecords: [
      {
        id: 'EV-2024__ST001',
        institutionId: 'kpmbp',
        eventId: 'EV-2024',
        eventName: 'Old Event',
        staffId: 'ST001',
        staffName: 'Ali',
        staffDepartment: 'Akademik',
        timestamp: '2024-03-05T08:15:00.000Z',
        formattedTime: '04:15 PM',
        method: 'QR_SCAN'
      }
    ],
    timezone: 'Asia/Kuala_Lumpur',
    now
  });

  assert.deepEqual(bounds, {
    earliestDate: '2024-03-05',
    currentDate: '2026-11-28'
  });
});

// 5. Same-Date Event Differentiation & Chronological Ordering
test('buildMatrixEventColumns sorts chronologically and differentiates multiple sessions on the same date', () => {
  const columns = buildMatrixEventColumns({
    events: [
      {
        id: 'EV-B',
        institutionId: 'kpmbp',
        name: 'Bengkel Petang',
        date: '2026-11-20',
        status: 'CLOSED',
        createdAt: '2026-11-20T06:00:00.000Z'
      },
      {
        id: 'EV-A',
        institutionId: 'kpmbp',
        name: 'Perhimpunan Pagi',
        date: '2026-11-20',
        status: 'CLOSED',
        createdAt: '2026-11-20T00:30:00.000Z'
      },
      {
        id: 'EV-EARLIER',
        institutionId: 'kpmbp',
        name: 'Taklimat Awal',
        date: '2026-11-18',
        status: 'CLOSED',
        createdAt: '2026-11-18T01:00:00.000Z'
      }
    ],
    attendanceRecords: [],
    timezone: 'Asia/Kuala_Lumpur',
    isCustomDateRange: false
  });

  assert.deepEqual(
    columns.map((c) => c.event.id),
    ['EV-EARLIER', 'EV-A', 'EV-B']
  );
  assert.equal(columns[0].sameDateIndex, null);
  assert.equal(columns[0].columnHeaderDateLabel, '18 Nov 2026');
  assert.equal(columns[1].sameDateIndex, 1);
  assert.equal(columns[1].columnHeaderDateLabel, '20 Nov 2026 · S1');
  assert.equal(columns[2].sameDateIndex, 2);
  assert.equal(columns[2].columnHeaderDateLabel, '20 Nov 2026 · S2');
});

// 6. Strict Attendance Status Integrity Tests
test('resolveCellStatus distinguishes PRESENT, ABSENT, OPEN_EMPTY, NOT_ELIGIBLE, and UNKNOWN without fabricating absences', () => {
  const staffActiveAkademik = {
    id: 'ST001',
    institutionId: 'kpmbp',
    name: 'Aina',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'aina@example.com',
    status: 'ACTIVE',
    updatedAt: '2026-11-01T00:00:00.000Z'
  };
  const staffActiveKewangan = {
    ...staffActiveAkademik,
    id: 'ST002',
    name: 'Bala',
    department: 'Kewangan'
  };
  const staffInactive = {
    ...staffActiveAkademik,
    id: 'ST003',
    name: 'Cikgu Lama',
    status: 'INACTIVE'
  };
  const staffChangedAfterOpen = {
    ...staffActiveAkademik,
    id: 'ST004',
    name: 'Baru Tukar',
    updatedAt: '2026-11-12T00:00:00.000Z'
  };

  const closedSnapshotEvent = {
    id: 'EV-CLOSED',
    institutionId: 'kpmbp',
    name: 'Sesi Tertutup',
    date: '2026-11-10',
    status: 'CLOSED',
    targetDepartments: ['Akademik'],
    audienceSnapshotCount: 2,
    openedAt: '2026-11-10T01:00:00.000Z'
  };

  const openSnapshotEvent = {
    ...closedSnapshotEvent,
    id: 'EV-OPEN',
    status: 'OPEN'
  };

  const legacyEventWithoutSnapshot = {
    id: 'EV-LEGACY',
    institutionId: 'kpmbp',
    name: 'Sesi Lama Tanpa Snapshot',
    date: '2025-05-01',
    status: 'CLOSED'
  };

  const sampleRecord = {
    id: 'EV-CLOSED__ST001',
    institutionId: 'kpmbp',
    eventId: 'EV-CLOSED',
    eventName: 'Sesi Tertutup',
    staffId: 'ST001',
    staffName: 'Aina',
    staffDepartment: 'Akademik',
    timestamp: '2026-11-10T01:05:00.000Z',
    formattedTime: '09:05 AM',
    method: 'QR_SCAN'
  };

  // 1) PRESENT when attendance record exists (even for legacy or ghost staff)
  assert.equal(
    resolveCellStatus({
      staff: staffActiveAkademik,
      isHistoricalGhost: false,
      event: legacyEventWithoutSnapshot,
      record: sampleRecord
    }).status,
    'PRESENT'
  );

  // 2) ABSENT when CLOSED, verified snapshot eligibility, and no record
  assert.equal(
    resolveCellStatus({
      staff: staffActiveAkademik,
      isHistoricalGhost: false,
      event: closedSnapshotEvent,
      currentEligibleCount: 2
    }).status,
    'ABSENT'
  );

  // 3) OPEN_EMPTY when OPEN, verified snapshot eligibility, and no record yet
  assert.equal(
    resolveCellStatus({
      staff: staffActiveAkademik,
      isHistoricalGhost: false,
      event: openSnapshotEvent,
      currentEligibleCount: 2
    }).status,
    'OPEN_EMPTY'
  );

  // 4) NOT_ELIGIBLE when excluded by targetDepartments or INACTIVE status (with snapshot consistency)
  assert.equal(
    resolveCellStatus({
      staff: staffActiveKewangan,
      isHistoricalGhost: false,
      event: closedSnapshotEvent,
      currentEligibleCount: 2
    }).status,
    'NOT_ELIGIBLE'
  );
  assert.equal(
    resolveCellStatus({
      staff: staffInactive,
      isHistoricalGhost: false,
      event: closedSnapshotEvent,
      currentEligibleCount: 2
    }).status,
    'NOT_ELIGIBLE'
  );

  // 5) UNKNOWN for legacy event without snapshot, ghost staff without record, or drifted directory
  assert.equal(
    resolveCellStatus({
      staff: staffActiveAkademik,
      isHistoricalGhost: false,
      event: legacyEventWithoutSnapshot
    }).status,
    'UNKNOWN'
  );
  assert.equal(
    resolveCellStatus({
      staff: staffActiveAkademik,
      isHistoricalGhost: true,
      event: closedSnapshotEvent,
      currentEligibleCount: 2
    }).status,
    'UNKNOWN'
  );
  assert.equal(
    resolveCellStatus({
      staff: staffChangedAfterOpen,
      isHistoricalGhost: false,
      event: closedSnapshotEvent,
      currentEligibleCount: 99 // drifted directory count
    }).status,
    'UNKNOWN'
  );
});

// 7, 8 & 9. Full Matrix Calculation, Combined Filters, Statistics Integrity, CSV & JSON Export
test('buildAttendanceMatrix applies all 5 filters, computes accurate stats excluding NOT_ELIGIBLE/UNKNOWN, and exports consistent CSV/JSON', () => {
  const staffList = [
    {
      id: 'ST001',
      institutionId: 'kpmbp',
      name: 'Siti Aminah',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'siti@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    {
      id: 'ST002',
      institutionId: 'kpmbp',
      name: '=HYPERLINK("http://evil")',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'evil@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    {
      id: 'ST003',
      institutionId: 'kpmbp',
      name: 'Farid Kamil',
      department: 'Kewangan',
      position: 'Akauntan',
      email: 'farid@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-01-01T00:00:00.000Z'
    }
  ];

  const events = [
    {
      id: 'EV-ALL-CLOSED',
      institutionId: 'kpmbp',
      name: 'Perhimpunan Bulanan',
      date: '2026-11-10',
      status: 'CLOSED',
      targetDepartments: null,
      audienceSnapshotCount: 3,
      openedAt: '2026-11-10T01:00:00.000Z',
      createdAt: '2026-11-10T00:30:00.000Z'
    },
    {
      id: 'EV-AKAD-OPEN',
      institutionId: 'kpmbp',
      name: 'Mesyuarat Akademik',
      date: '2026-11-10',
      status: 'OPEN',
      targetDepartments: ['Akademik'],
      audienceSnapshotCount: 2,
      openedAt: '2026-11-10T04:00:00.000Z',
      createdAt: '2026-11-10T03:00:00.000Z'
    },
    {
      id: 'EV-LEGACY',
      institutionId: 'kpmbp',
      name: 'Arkib Lama',
      date: '2025-08-01',
      status: 'CLOSED',
      createdAt: '2025-08-01T01:00:00.000Z'
    }
  ];

  const attendanceRecords = [
    {
      id: 'EV-ALL-CLOSED__ST001',
      institutionId: 'kpmbp',
      eventId: 'EV-ALL-CLOSED',
      eventName: 'Perhimpunan Bulanan',
      staffId: 'ST001',
      staffName: 'Siti Aminah',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-10T01:15:00.000Z',
      formattedTime: '09:15 AM',
      method: 'QR_SCAN'
    },
    {
      id: 'EV-AKAD-OPEN__ST001',
      institutionId: 'kpmbp',
      eventId: 'EV-AKAD-OPEN',
      eventName: 'Mesyuarat Akademik',
      staffId: 'ST001',
      staffName: 'Siti Aminah',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-10T04:10:00.000Z',
      formattedTime: '12:10 PM',
      method: 'MANUAL_TEST'
    },
    {
      id: 'EV-ALL-CLOSED__ST003',
      institutionId: 'kpmbp',
      eventId: 'EV-ALL-CLOSED',
      eventName: 'Perhimpunan Bulanan',
      staffId: 'ST003',
      staffName: 'Farid Kamil',
      staffDepartment: 'Kewangan',
      timestamp: '2026-11-10T01:20:00.000Z',
      formattedTime: '09:20 AM',
      method: 'QR_SCAN'
    },
    // Ghost historical staff present only in Arkib Lama
    {
      id: 'EV-LEGACY__ST999',
      institutionId: 'kpmbp',
      eventId: 'EV-LEGACY',
      eventName: 'Arkib Lama',
      staffId: 'ST999',
      staffName: 'Staf Bersara',
      staffDepartment: 'Pentadbiran',
      timestamp: '2025-08-01T01:30:00.000Z',
      formattedTime: '09:30 AM',
      method: 'QR_SCAN'
    }
  ];

  // Full ALL-TIME HISTORY view (no active filters)
  const fullMatrix = buildAttendanceMatrix({
    staffList,
    events,
    attendanceRecords,
    timezone: 'Asia/Kuala_Lumpur',
    filters: {
      department: 'ALL',
      eventId: 'ALL',
      startDate: '2025-08-01',
      endDate: '2026-11-28',
      searchTerm: '',
      isCustomDateRange: false
    }
  });

  assert.equal(fullMatrix.columns.length, 3);
  assert.equal(fullMatrix.rows.length, 4); // 3 current + 1 historical ghost

  // Check ST001: PRESENT in EV-ALL-CLOSED, PRESENT in EV-AKAD-OPEN, UNKNOWN in EV-LEGACY
  // Denominator must exclude UNKNOWN -> totalEligibleSessions = 2, totalPresent = 2, 100%
  const st001 = fullMatrix.rows.find((r) => r.staff.id === 'ST001');
  assert.ok(st001);
  assert.equal(st001.totalPresent, 2);
  assert.equal(st001.totalUnknown, 1);
  assert.equal(st001.totalEligibleSessions, 2);
  assert.equal(st001.attendancePercentage, 100);

  // Check ST003 (Kewangan): PRESENT in EV-ALL-CLOSED, NOT_ELIGIBLE in EV-AKAD-OPEN, UNKNOWN in EV-LEGACY
  // Denominator must exclude both NOT_ELIGIBLE and UNKNOWN -> totalEligibleSessions = 1, totalPresent = 1, 100%
  const st003 = fullMatrix.rows.find((r) => r.staff.id === 'ST003');
  assert.ok(st003);
  assert.equal(st003.totalPresent, 1);
  assert.equal(st003.totalNotEligible, 1);
  assert.equal(st003.totalUnknown, 1);
  assert.equal(st003.totalEligibleSessions, 1);
  assert.equal(st003.attendancePercentage, 100);

  // Combined filters: Department = Akademik, Event = ALL, Date = 2026-11-01..2026-11-30, Search = "ST00"
  const filtered = buildAttendanceMatrix({
    staffList,
    events,
    attendanceRecords,
    timezone: 'Asia/Kuala_Lumpur',
    filters: {
      department: 'Akademik',
      eventId: 'ALL',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      searchTerm: 'ST00',
      isCustomDateRange: true
    }
  });

  assert.equal(filtered.columns.length, 2);
  assert.equal(filtered.columns[0].columnHeaderDateLabel, '10 Nov 2026 · S1');
  assert.equal(filtered.columns[1].columnHeaderDateLabel, '10 Nov 2026 · S2');
  assert.equal(filtered.rows.length, 2); // ST001 & ST002
  assert.equal(filtered.summary.totalStaff, 2);
  assert.equal(filtered.summary.totalAttendanceRecords, 2);
  assert.equal(filtered.summary.totalEligibleOpportunities, 4);
  assert.equal(filtered.summary.averageAttendancePercentage, 50);

  // CSV Matrix export matches displayed totals and neutralizes formula injection
  const matrixCsv = exportMatrixToCSV({ columns: filtered.columns, rows: filtered.rows });
  assert.match(matrixCsv, /"2026-11-10 \(S1\) - Perhimpunan Bulanan"/);
  assert.match(matrixCsv, /"2026-11-10 \(S2\) - Mesyuarat Akademik"/);
  assert.match(matrixCsv, /"'=HYPERLINK/);
  assert.match(matrixCsv, /"ST001","Siti Aminah","Akademik","Pensyarah","PRESENT","PRESENT","2","2","100%"/);

  // Backup All CSV & JSON Backup
  const allCsv = exportAllRecordsCSV({ events, attendanceRecords, timezone: 'Asia/Kuala_Lumpur' });
  assert.match(allCsv, /EV-ALL-CLOSED__ST001/);
  assert.match(allCsv, /2025-08-01/);

  const backupJson = JSON.parse(
    buildInstitutionJSONBackup({
      institutionId: 'kpmbp',
      institutionName: 'KPM Beranang',
      timezone: 'Asia/Kuala_Lumpur',
      staffList,
      events,
      attendanceRecords
    })
  );
  assert.equal(backupJson.schemaVersion, 'staffattend-backup-v1');
  assert.equal(backupJson.institutionId, 'kpmbp');
  assert.equal(backupJson.counts.events, 3);
  assert.equal(backupJson.counts.attendanceRecords, 4);
});

// 10, 11 & 12. UI, Print Landscape, Multi-Institution Isolation, RBAC & Lifecycle Regressions
test('ReportsView and sibling views enforce SES v4.5 UI, print layout, isolation, RBAC, and lifecycle invariants', () => {
  // Header & Modes
  assert.match(reportsViewSource, /ATTENDANCE REPORT/);
  assert.match(reportsViewSource, /Backup All \(CSV\)/);
  assert.match(reportsViewSource, /Backup JSON/);
  assert.match(reportsViewSource, /Attendance Matrix/);
  assert.match(reportsViewSource, /By Department/);
  assert.match(reportsViewSource, /Transaction Log/);

  // Unfrozen horizontal columns & summary columns
  assert.match(reportsViewSource, /NO\./);
  assert.match(reportsViewSource, /STAFF ID/);
  assert.match(reportsViewSource, /STAFF NAME/);
  assert.match(reportsViewSource, /TOTAL PRESENT/);
  assert.match(reportsViewSource, /TOTAL SESSIONS/);
  assert.doesNotMatch(reportsViewSource, /sticky left-/);
  assert.match(reportsViewSource, /matrix-sticky-head sticky top-0/);

  // Print landscape layout & institution metadata
  assert.match(reportsViewSource, /@page\s*\{\s*size:\s*landscape;/);
  assert.match(reportsViewSource, /id="printable-attendance-report"/);
  assert.match(reportsViewSource, /Generated On:/);
  assert.match(reportsViewSource, /Date Range:/);
  assert.match(reportsViewSource, /visibilitychange/);

  // RBAC: Clear Records restricted strictly to Institution Admin
  assert.match(reportsViewSource, /\{isInstitutionAdmin && \(/);
  assert.match(reportsViewSource, /Clear Records/);

  // App wiring resolves institutionTimezone automatically from institution location / settings and passes institutionId cleanly
  assert.match(appSource, /resolveInstitutionTimezone\(\{[\s\S]*settingsTimezone:\s*activeSettings\?\.timezone/);
  assert.match(appSource, /institutionTimezone=\{resolvedInstitutionTimezone\}/);
  assert.match(appSource, /<ReportsView[\s\S]*institutionId=\{activeInstitutionId\}/);

  // DashboardView and EventManagementView use resolveEventDate fallback cleanly
  assert.match(dashboardSource, /resolveEventDate/);
  assert.match(eventMgmtSource, /resolveEventDate/);

  // No client-side N+1 participantSnapshot reads & no broadened firestore rules
  assert.doesNotMatch(reportsViewSource, /participantSnapshot/);
  assert.doesNotMatch(attendanceEngineSource, /collectionGroup\(/);
  assert.match(attendanceEngineSource, /archivedEventIds = new Set\([\s\S]*status === 'ARCHIVED'[\s\S]*attendanceDoc\.data\(\)\.eventId/);
  assert.match(rulesSource, /match \/participantSnapshot\/\{staffId\}[\s\S]*?allow create, update, delete: if false;/);
  assert.match(rulesSource, /isOperatorOnly\(institutionId\)[\s\S]*?\.data\.status == 'OPEN'/);
  assert.match(rulesSource, /match \/\{document=\*\*\}[\s\S]*allow read, write: if false;/);
});
