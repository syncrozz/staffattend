import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DashboardView, RecentActivitySection } from '../src/components/DashboardView.tsx';
import { computeSingleEventSummary, getLastClosedEvent } from '../src/utils/eventContext.ts';
import type { AttendanceRecord, EventItem, Staff } from '../src/types.ts';

const dashboardSource = fs.readFileSync('src/components/DashboardView.tsx', 'utf8');

const sampleStaff: Staff[] = [
  {
    id: 'ST001',
    institutionId: 'inst-1',
    name: 'Ahmad Razak',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'ahmad@example.edu.my',
    status: 'ACTIVE'
  },
  {
    id: 'ST002',
    institutionId: 'inst-1',
    name: 'Siti Aminah',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'siti@example.edu.my',
    status: 'ACTIVE'
  }
];

function makeEvent(overrides: Partial<EventItem> & { id: string; name: string }): EventItem {
  return {
    institutionId: 'inst-1',
    date: '2026-12-01',
    category: 'Program',
    status: 'CLOSED',
    createdAt: '2026-12-01T01:00:00.000Z',
    openedAt: '2026-12-01T01:05:00.000Z',
    closedAt: '2026-12-01T03:00:00.000Z',
    audienceSnapshotCount: 2,
    ...overrides
  };
}

function makeRecord(eventId: string, staffId: string): AttendanceRecord {
  return {
    id: `${eventId}__${staffId}`,
    institutionId: 'inst-1',
    eventId,
    eventName: 'Event',
    staffId,
    staffName: staffId === 'ST001' ? 'Ahmad Razak' : 'Siti Aminah',
    staffDepartment: 'Akademik',
    method: 'CAMERA_SCAN',
    timestamp: '2026-12-01T01:15:00.000Z',
    formattedTime: '09:15'
  };
}

function renderDashboard(props: Partial<React.ComponentProps<typeof DashboardView>> = {}): string {
  return renderToStaticMarkup(
    React.createElement(DashboardView, {
      activeEvent: null,
      events: [],
      recentlyClosedEventId: null,
      staffList: sampleStaff,
      attendanceRecords: [],
      institutionTimezone: 'Asia/Kuala_Lumpur',
      isInstitutionAdmin: true,
      canCloseActiveEvent: true,
      canScan: true,
      onOpenScanner: () => {},
      onGoToEvents: () => {},
      onGoToStaff: () => {},
      onOpenEventReport: () => {},
      onDismissRecentlyClosed: () => {},
      onCloseActiveEvent: () => {},
      onQuickSimulateScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      ...props
    })
  );
}

test('STATE A: Active session displays prominent Active Session card, SESSION ACTIVE badge, Open QR Scanner, and Close Session without No Active Session', () => {
  const activeEvent = makeEvent({
    id: 'ev-open',
    name: 'Perhimpunan Pagi',
    status: 'OPEN',
    closedAt: undefined
  });
  const html = renderDashboard({
    activeEvent,
    events: [activeEvent],
    attendanceRecords: [makeRecord('ev-open', 'ST001')]
  });

  assert.match(html, /id="dashboard-active-session-card"/);
  assert.match(html, /id="dashboard-active-session-badge"[^>]*role="status"/);
  assert.match(html, /SESSION ACTIVE/);
  assert.match(html, /Perhimpunan Pagi/);
  assert.match(html, /1 \/ 2 present \(50%\)/);
  assert.match(html, /id="dashboard-go-to-scanner-btn"/);
  assert.match(html, /Open QR Scanner/);
  assert.match(html, /id="dashboard-close-event-btn"/);
  assert.match(html, /Close Session/);

  assert.doesNotMatch(html, /id="dashboard-no-active-session-card"/);
  assert.doesNotMatch(html, /id="dashboard-empty-state-card"/);
  assert.doesNotMatch(html, /id="dashboard-recent-activity"/);
});

test('STATE B: No active session with closed events displays No Active Session and compact Recent Activity for the latest closed event', () => {
  const olderClosed = makeEvent({
    id: 'ev-old',
    name: 'Taklimat Awal',
    date: '2026-11-10',
    closedAt: '2026-11-10T04:00:00.000Z'
  });
  const latestClosed = makeEvent({
    id: 'ev-latest',
    name: 'Mesyuarat Jabatan',
    date: '2026-12-03',
    closedAt: '2026-12-03T05:00:00.000Z'
  });
  const newerDraft = makeEvent({
    id: 'ev-draft',
    name: 'Draf Akan Datang',
    status: 'DRAFT',
    closedAt: undefined,
    openedAt: undefined,
    createdAt: '2026-12-04T01:00:00.000Z'
  });

  const events = [olderClosed, latestClosed, newerDraft];
  assert.equal(getLastClosedEvent(events)?.id, 'ev-latest');

  const html = renderDashboard({
    activeEvent: null,
    events,
    attendanceRecords: [makeRecord('ev-latest', 'ST001')]
  });

  assert.match(html, /id="dashboard-no-active-session-card"/);
  assert.match(html, /No Active Session/);
  assert.match(html, /There is currently no session accepting attendance scans\./);
  assert.match(html, /id="dashboard-no-active-manage-events-btn"/);

  // Only one Manage Events button (not duplicated in header)
  const manageEventsMatches = html.match(/Manage Events/g) || [];
  assert.equal(manageEventsMatches.length, 1);

  // Compact Recent Activity displays genuinely latest closed event and View Report text action
  assert.match(html, /id="dashboard-recent-activity"/);
  assert.match(html, /Recent Activity/);
  assert.match(html, /Mesyuarat Jabatan/);
  assert.match(html, /1 \/ 2 present \(50%\)/);
  assert.match(html, /id="dashboard-recent-activity-view-report-btn"/);
  assert.match(html, /View Report/);
  assert.doesNotMatch(html, /Taklimat Awal/);
  assert.doesNotMatch(html, /Draf Akan Datang/);
  assert.doesNotMatch(html, /No Active Event \(OPEN\)/);
  assert.doesNotMatch(html, /Manage &amp; Activate Events/);
});

test('STATE C: No active or closed events displays Welcome to StaffAttend empty state and hides Recent Activity', () => {
  const html = renderDashboard({
    activeEvent: null,
    events: []
  });

  assert.match(html, /id="dashboard-empty-state-card"/);
  assert.match(html, /Welcome to StaffAttend/);
  assert.match(html, /Create your first event to start managing staff attendance\./);
  assert.match(html, /id="dashboard-create-first-event-btn"/);
  assert.match(html, /Create First Event/);

  assert.doesNotMatch(html, /id="dashboard-no-active-session-card"/);
  assert.doesNotMatch(html, /id="dashboard-active-session-card"/);
  assert.doesNotMatch(html, /id="dashboard-recent-activity"/);
});

test('Recently closed notification displays concise feedback with dismissal and avoids duplicating Recent Activity', () => {
  const closedEvent = makeEvent({
    id: 'ev-just-closed',
    name: 'Bengkel Pengurusan',
    closedAt: '2026-12-04T06:00:00.000Z'
  });

  const htmlWithBanner = renderDashboard({
    activeEvent: null,
    events: [closedEvent],
    recentlyClosedEventId: 'ev-just-closed',
    attendanceRecords: [makeRecord('ev-just-closed', 'ST001')]
  });

  assert.match(htmlWithBanner, /id="dashboard-recently-closed-banner"/);
  assert.match(htmlWithBanner, /Session closed:/);
  assert.match(htmlWithBanner, /Bengkel Pengurusan/);
  assert.match(htmlWithBanner, /id="dashboard-closed-view-report-btn"/);
  assert.match(htmlWithBanner, /aria-label="Dismiss notice"/);

  // Avoid duplicate View Report & duplicate recent-event card while banner is visible
  const viewReportMatches = htmlWithBanner.match(/View Report/g) || [];
  assert.equal(viewReportMatches.length, 1);
  assert.doesNotMatch(htmlWithBanner, /id="dashboard-recent-activity"/);

  // After dismissing recentlyClosedEventId, Recent Activity appears cleanly
  const htmlAfterDismiss = renderDashboard({
    activeEvent: null,
    events: [closedEvent],
    recentlyClosedEventId: null,
    attendanceRecords: [makeRecord('ev-just-closed', 'ST001')]
  });

  assert.doesNotMatch(htmlAfterDismiss, /id="dashboard-recently-closed-banner"/);
  assert.match(htmlAfterDismiss, /id="dashboard-recent-activity"/);
  assert.match(htmlAfterDismiss, /Bengkel Pengurusan/);
});

test('RecentActivitySection triggers report navigation with selected closed event ID and preserves simulator & navigation handlers', () => {
  const closedEvent = makeEvent({ id: 'ev-42', name: 'Kursus Integriti' });
  const summary = computeSingleEventSummary({
    event: closedEvent,
    staffList: sampleStaff,
    attendanceRecords: [makeRecord('ev-42', 'ST001'), makeRecord('ev-42', 'ST002')]
  });

  const sectionHtml = renderToStaticMarkup(
    React.createElement(RecentActivitySection, {
      event: closedEvent,
      summary,
      institutionTimezone: 'Asia/Kuala_Lumpur',
      onViewReport: () => {}
    })
  );

  assert.match(sectionHtml, /Kursus Integriti/);
  assert.match(sectionHtml, /2 \/ 2 present \(100%\)/);
  assert.doesNotMatch(dashboardSource, /Quick Scan Simulator \(Admin Only\)/);
  assert.doesNotMatch(dashboardSource, /Total Scan Records/);
  assert.match(dashboardSource, /onClick=\{\(\) => onViewReport\(event\.id\)\}/);
  assert.match(dashboardSource, /onClick=\{onGoToEvents\}/);
  assert.match(dashboardSource, /onClick=\{onOpenScanner\}/);
});
