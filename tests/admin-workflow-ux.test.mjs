import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { computeSingleEventSummary, getLastClosedEvent } from '../src/utils/eventContext.ts';

const appSource = fs.readFileSync('src/App.tsx', 'utf8');
const eventMgmtSource = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
const dashboardSource = fs.readFileSync('src/components/DashboardView.tsx', 'utf8');
const reportsSource = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');

test('getLastClosedEvent picks the most recently closed event by closure timestamps and ignores newer DRAFT/OPEN/ARCHIVED events', () => {
  const events = [
    {
      id: 'EV-DRAFT-NEWEST',
      institutionId: 'kpmbp',
      name: 'New Draft',
      status: 'DRAFT',
      createdAt: '2026-11-28T10:00:00.000Z'
    },
    {
      id: 'EV-OPEN-ACTIVE',
      institutionId: 'kpmbp',
      name: 'Active Session',
      status: 'OPEN',
      openedAt: '2026-11-28T09:00:00.000Z',
      createdAt: '2026-11-28T08:00:00.000Z'
    },
    {
      id: 'EV-CLOSED-OLDER',
      institutionId: 'kpmbp',
      name: 'Closed Earlier',
      status: 'CLOSED',
      closedAt: '2026-11-25T08:00:00.000Z',
      createdAt: '2026-11-25T01:00:00.000Z'
    },
    {
      id: 'EV-CLOSED-RECENT',
      institutionId: 'kpmbp',
      name: 'Closed Most Recently',
      status: 'CLOSED',
      closedAt: '2026-11-27T11:00:00.000Z',
      createdAt: '2026-11-20T01:00:00.000Z'
    },
    {
      id: 'EV-ARCHIVED-NEW',
      institutionId: 'kpmbp',
      name: 'Archived Event',
      status: 'ARCHIVED',
      closedAt: '2026-11-28T05:00:00.000Z',
      createdAt: '2026-11-27T01:00:00.000Z'
    }
  ];

  const lastClosed = getLastClosedEvent(events);
  assert.equal(lastClosed?.id, 'EV-CLOSED-RECENT');

  assert.equal(
    getLastClosedEvent(events.filter((e) => e.status !== 'CLOSED')),
    null
  );
});

test('computeSingleEventSummary computes verified metrics and never counts UNKNOWN eligibility as ABSENT', () => {
  const staffList = [
    {
      id: 'ST001',
      institutionId: 'kpmbp',
      name: 'Aina',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'aina@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-11-01T00:00:00.000Z'
    },
    {
      id: 'ST002',
      institutionId: 'kpmbp',
      name: 'Bala',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'bala@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-11-01T00:00:00.000Z'
    },
    {
      id: 'ST003',
      institutionId: 'kpmbp',
      name: 'Citra',
      department: 'Kewangan',
      position: 'Kerani',
      email: 'citra@kpm.edu.my',
      status: 'ACTIVE',
      updatedAt: '2026-11-01T00:00:00.000Z'
    }
  ];

  const verifiedClosedEvent = {
    id: 'EV-VERIFIED',
    institutionId: 'kpmbp',
    name: 'Taklimat Akademik',
    date: '2026-11-20',
    status: 'CLOSED',
    targetDepartments: ['Akademik'],
    audienceSnapshotCount: 2,
    openedAt: '2026-11-20T01:00:00.000Z',
    createdAt: '2026-11-20T00:30:00.000Z'
  };

  const legacyEvent = {
    id: 'EV-LEGACY',
    institutionId: 'kpmbp',
    name: 'Acara Lama',
    date: '2025-02-01',
    status: 'CLOSED',
    createdAt: '2025-02-01T01:00:00.000Z'
  };

  const records = [
    {
      id: 'EV-VERIFIED__ST001',
      institutionId: 'kpmbp',
      eventId: 'EV-VERIFIED',
      eventName: 'Taklimat Akademik',
      staffId: 'ST001',
      staffName: 'Aina',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-20T01:05:00.000Z',
      formattedTime: '09:05 AM',
      method: 'QR_SCAN'
    },
    {
      id: 'EV-LEGACY__ST001',
      institutionId: 'kpmbp',
      eventId: 'EV-LEGACY',
      eventName: 'Acara Lama',
      staffId: 'ST001',
      staffName: 'Aina',
      staffDepartment: 'Akademik',
      timestamp: '2025-02-01T01:05:00.000Z',
      formattedTime: '09:05 AM',
      method: 'QR_SCAN'
    }
  ];

  const verifiedSummary = computeSingleEventSummary({
    event: verifiedClosedEvent,
    staffList,
    attendanceRecords: records
  });
  assert.deepEqual(verifiedSummary, {
    eventId: 'EV-VERIFIED',
    totalEligible: 2,
    totalPresent: 1,
    totalAbsent: 1,
    totalUnknown: 0,
    attendancePercentage: 50
  });

  const legacySummary = computeSingleEventSummary({
    event: legacyEvent,
    staffList,
    attendanceRecords: records
  });
  assert.equal(legacySummary.totalPresent, 1);
  assert.equal(legacySummary.totalEligible, null);
  assert.equal(legacySummary.totalAbsent, null);
  assert.equal(legacySummary.totalUnknown, 2);
  assert.equal(legacySummary.attendancePercentage, null);
});

test('workflow optimization enforces contextual report navigation, progressive disclosure, and minimal cards', () => {
  // 1. Closing an event records recentlyClosedEventId without auto-navigating to reports
  const setStatusStart = appSource.indexOf('const handleSetEventStatus = async');
  const setStatusEnd = appSource.indexOf('const handleOpenEventReport =', setStatusStart);
  const setStatusBody = appSource.slice(setStatusStart, setStatusEnd);
  assert.match(setStatusBody, /setRecentlyClosedEventId\(eventId\)/);
  assert.doesNotMatch(setStatusBody, /setActiveTab\(['"]reports['"]\)/);

  // Explicit Lihat Laporan click navigates to reports with contextual event
  assert.match(appSource, /const handleOpenEventReport = \(eventId: string\) =>/);
  assert.match(appSource, /setReportContext\(\{ eventId, nonce: Date\.now\(\) \}\)/);
  assert.match(appSource, /setActiveTab\('reports'\)/);

  // 2. EventManagementView: clean cards + contextual Lihat Laporan + secondary ID inside detail modal
  assert.match(eventMgmtSource, /Activate Session/);
  assert.match(eventMgmtSource, /Close Session/);
  assert.match(eventMgmtSource, /View Report/);
  assert.match(eventMgmtSource, /Reopen/);
  assert.match(eventMgmtSource, /Archive/);
  assert.match(eventMgmtSource, /Delete Event/);
  const gridStart = eventMgmtSource.indexOf('{/* Events List Grid */}');
  const createModalStart = eventMgmtSource.indexOf('{/* Modal: Create New Event */}', gridStart);
  const gridMarkup = eventMgmtSource.slice(gridStart, createModalStart);
  assert.doesNotMatch(gridMarkup, /ID:\s*\{event\.id\}/);
  assert.match(eventMgmtSource.slice(createModalStart), /ID:\s*\{selectedEventForDetail\.id\}/);

  // 3. DashboardView: contextual Lihat Laporan + streamlined layout without Total Scan Records or Quick Scan Simulator
  assert.match(dashboardSource, /View Report/);
  assert.doesNotMatch(dashboardSource, /Quick Scan Simulator \(Admin Only\)/);
  assert.doesNotMatch(dashboardSource, /Total Scan Records/);

  // 4. ReportsView: Default spotlight + single-event compact summary + progressive disclosure triggers
  assert.match(reportsSource, /ATTENDANCE REPORT/);
  assert.match(reportsSource, /Backup Data/);
  assert.match(reportsSource, /Filters/);
  assert.match(reportsSource, /reports-search-toggle-btn/);
  assert.match(reportsSource, /Print Report/);
  assert.match(reportsSource, /Export CSV/);
  assert.match(reportsSource, /Export \/ Print/);
  assert.match(reportsSource, /reports-export-menu-btn/);
  assert.match(reportsSource, /event\.key === 'Escape'/);
  assert.match(reportsSource, /Total Eligible/);
  assert.match(reportsSource, /Total Present/);
  assert.match(reportsSource, /Total Absent/);
  assert.match(reportsSource, /Attendance Rate/);
  assert.match(dashboardSource, /dashboard-active-session-card/);
  assert.match(dashboardSource, /SESSION ACTIVE/);
  assert.match(dashboardSource, /No Active Session/);
  assert.match(dashboardSource, /Welcome to StaffAttend/);
  assert.match(dashboardSource, /dashboard-recent-activity/);
  assert.doesNotMatch(dashboardSource, /No Active Event \(OPEN\)/);
  assert.doesNotMatch(dashboardSource, /dashboard-last-closed-card/);
  assert.doesNotMatch(reportsSource, /reports-last-closed-card/);
});

test('admin can rename event titles via Pencil trigger backed by updateSessionName Cloud Function', () => {
  const functionsIndexSource = fs.readFileSync('functions/src/index.js', 'utf8');
  const engineSource = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');

  assert.match(functionsIndexSource, /export const updateSessionName = onCall/);
  assert.match(functionsIndexSource, /requireSessionActor\(uid,\s*institutionId,\s*signInProvider\)/);
  assert.match(functionsIndexSource, /assertCanManageExistingEvent\(actor,\s*uid,\s*eventSnapshot\.data\(\)\)/);
  assert.match(functionsIndexSource, /normalizeSessionName\(name\)/);
  assert.match(functionsIndexSource, /writeAudit\(transaction,\s*eventRef,\s*uid,\s*'SESSION_RENAMED'\)/);
  assert.match(functionsIndexSource, /eventName:\s*cleanName/);

  assert.match(engineSource, /renameEvent\(/);
  assert.match(engineSource, /httpsCallable[\s\S]*?'updateSessionName'/);
  assert.match(engineSource, /updateDoc\(doc\(db,\s*'institutions',\s*institutionId,\s*'events',\s*eventId\)/);

  assert.match(appSource, /const handleRenameEvent = async \(eventId:\s*string,\s*name:\s*string\)/);
  assert.match(appSource, /onRenameEvent=\{handleRenameEvent\}/);

  assert.match(eventMgmtSource, /Pencil/);
  assert.match(eventMgmtSource, /onRenameEvent/);
  assert.match(eventMgmtSource, /Rename event/);
  assert.match(eventMgmtSource, /handleSubmitRename/);
  assert.match(eventMgmtSource, /Dismiss error message/);

  assert.match(reportsSource, /eventNameMap\.get\(rec\.eventId\)\s*\|\|\s*rec\.eventName/);
});
