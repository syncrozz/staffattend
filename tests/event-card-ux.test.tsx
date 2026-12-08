import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { EventManagementView } from '../src/components/EventManagementView.tsx';
import type { AttendanceRecord, EventItem, Staff } from '../src/types.ts';

const eventMgmtSource = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');

const sampleStaff: Staff[] = [
  {
    id: 'ST001',
    institutionId: 'kpmbp',
    name: 'Aina Razak',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'aina@kpmbp.edu.my',
    status: 'ACTIVE'
  },
  {
    id: 'ST002',
    institutionId: 'kpmbp',
    name: 'Bala Krishnan',
    department: 'Pentadbiran',
    position: 'Pegawai',
    email: 'bala@kpmbp.edu.my',
    status: 'ACTIVE'
  }
];

function makeEvent(overrides: Partial<EventItem> & { id: string; name: string }): EventItem {
  return {
    institutionId: 'kpmbp',
    date: '2026-12-05',
    status: 'DRAFT',
    targetDepartments: null,
    targetCount: 2,
    createdByUid: 'uid-admin',
    createdAt: '2026-12-05T01:00:00.000Z',
    ...overrides
  };
}

function renderEventsView(props: Partial<React.ComponentProps<typeof EventManagementView>> = {}): string {
  return renderToStaticMarkup(
    React.createElement(EventManagementView, {
      events: [],
      attendanceRecords: [],
      staffList: sampleStaff,
      institutionTimezone: 'Asia/Kuala_Lumpur',
      isInstitutionAdmin: true,
      isDepartmentManager: false,
      managedDepartments: [],
      currentUserUid: 'uid-admin',
      canScan: true,
      onSetEventStatus: async () => {},
      onActivateEvent: async () => {},
      onStartNewSessionForActivity: async () => {},
      onCreateEvent: async () => {},
      onRenameEvent: async () => {},
      onDeleteEvent: async () => {},
      onOpenEventReport: () => {},
      onOpenScanner: () => {},
      ...props
    })
  );
}

test('Event Card renders green full-width Activate Session primary button for DRAFT events', () => {
  const draftEvent = makeEvent({
    id: 'EV-DRAFT-1',
    name: 'Mesyuarat Pengurusan KPMBP 2026',
    status: 'DRAFT'
  });

  const html = renderEventsView({ events: [draftEvent] });

  assert.match(html, /Mesyuarat Pengurusan KPMBP 2026/);
  assert.match(html, /1 session/);
  assert.match(html, /DRAFT/);
  assert.match(html, /w-full bg-emerald-600[\s\S]*Activate Session/);
  assert.doesNotMatch(html, /Close Session/);
  assert.doesNotMatch(html, /New Session/);
  assert.match(html, /aria-label="More actions for Mesyuarat Pengurusan KPMBP 2026"/);
});

test('Event Card renders red full-width Close Session primary button for OPEN events with attendance progress', () => {
  const openEvent = makeEvent({
    id: 'EV-OPEN-1',
    name: 'Perhimpunan Bulanan Staf',
    status: 'OPEN',
    openedAt: '2026-12-05T01:30:00.000Z'
  });

  const records: AttendanceRecord[] = [
    {
      id: 'EV-OPEN-1__ST001',
      institutionId: 'kpmbp',
      eventId: 'EV-OPEN-1',
      eventName: 'Perhimpunan Bulanan Staf',
      staffId: 'ST001',
      staffName: 'Aina Razak',
      staffDepartment: 'Akademik',
      timestamp: '2026-12-05T01:35:00.000Z',
      formattedTime: '09:35 AM',
      method: 'CAMERA_SCAN'
    }
  ];

  const html = renderEventsView({ events: [openEvent], attendanceRecords: records });

  assert.match(html, /Perhimpunan Bulanan Staf/);
  assert.match(html, /OPEN/);
  assert.match(html, /1 \/ 2 \(50%\)/);
  assert.match(html, /bg-rose-600[\s\S]*Close Session[\s\S]*bg-emerald-600[\s\S]*Open Scanner/);
  assert.doesNotMatch(html, /Activate Session/);
  assert.doesNotMatch(html, /New Session/);
});

test('Event Card renders indigo full-width New Session primary button for CLOSED events with no competing primary buttons', () => {
  const closedOlder = makeEvent({
    id: 'EV-CLOSED-1',
    name: 'Taklimat Peperiksaan',
    status: 'CLOSED',
    date: '2026-11-10',
    createdAt: '2026-11-10T01:00:00.000Z',
    closedAt: '2026-11-10T03:00:00.000Z'
  });
  const closedLatest = makeEvent({
    id: 'EV-CLOSED-2',
    name: 'Taklimat Peperiksaan',
    status: 'CLOSED',
    date: '2026-12-01',
    createdAt: '2026-12-01T01:00:00.000Z',
    closedAt: '2026-12-01T03:00:00.000Z'
  });

  const html = renderEventsView({ events: [closedOlder, closedLatest] });

  assert.match(html, /Taklimat Peperiksaan/);
  assert.match(html, /2 sessions/);
  assert.match(html, /1 previous session/);
  assert.match(html, /w-full bg-indigo-600[\s\S]*New Session/);
  // Secondary View Report and View Session History are inside the closed dropdown menu, not competing on the card
  assert.doesNotMatch(html, /View Report/);
  assert.doesNotMatch(html, /View Session History/);
});

test('Empty state displays Create First Event for authorized admins and hides creation for read-only users', () => {
  const adminEmpty = renderEventsView({ events: [], isInstitutionAdmin: true });
  assert.match(adminEmpty, /No events created yet/);
  assert.match(adminEmpty, /Create First Event/);

  const readOnlyEmpty = renderEventsView({
    events: [],
    isInstitutionAdmin: false,
    isDepartmentManager: false
  });
  assert.match(readOnlyEmpty, /No events created yet/);
  assert.doesNotMatch(readOnlyEmpty, /Create First Event/);
});

test('Restricted department manager does not receive unauthorized primary mutation actions on another department event', () => {
  const otherDeptEvent = makeEvent({
    id: 'EV-OTHER-DEPT',
    name: 'Mesyuarat Pentadbiran',
    status: 'CLOSED',
    targetDepartments: ['Pentadbiran'],
    createdByUid: 'uid-other-manager'
  });

  const html = renderEventsView({
    events: [otherDeptEvent],
    isInstitutionAdmin: false,
    isDepartmentManager: true,
    managedDepartments: ['Akademik'],
    currentUserUid: 'uid-akademik-mgr'
  });

  assert.doesNotMatch(html, /New Session/);
  assert.doesNotMatch(html, /Activate Session/);
  assert.doesNotMatch(html, /Close Session/);
  assert.match(html, /View Report/);
});

test('Top-right three-dot menu consolidates all 5 required secondary actions with visual separator and role guards', () => {
  const menuStart = eventMgmtSource.indexOf('{/* Top-Right Three-Dot Dropdown Menu */}');
  const menuEnd = eventMgmtSource.indexOf('{/* B. Current Session Status & Attendance Summary */}', menuStart);
  assert.ok(menuStart > -1 && menuEnd > menuStart);
  const menuMarkup = eventMgmtSource.slice(menuStart, menuEnd);

  assert.match(menuMarkup, /role="menu"/);
  assert.match(menuMarkup, /View Report/);
  assert.match(menuMarkup, /View Session History/);
  assert.match(menuMarkup, /Rename Event/);
  assert.match(menuMarkup, /Archive Event/);
  assert.match(menuMarkup, /role="separator"/);
  assert.match(menuMarkup, /Delete Event/);
  assert.match(menuMarkup, /text-rose-400/);
  // Never reopen closed historical sessions directly from card menu
  assert.doesNotMatch(menuMarkup, /Reopen/);
});

test('closed and archived sessions expose their existing public link while archived sessions hide mutations', () => {
  assert.match(eventMgmtSource, /Copy Public Report Link/);
  assert.match(eventMgmtSource, /event\.reportSlug && \['CLOSED', 'ARCHIVED'\]\.includes\(event\.status\)/);
  assert.match(eventMgmtSource, /Anyone with the link can view this report; share it responsibly/);
  assert.match(eventMgmtSource, /canEditEvent && event\.status !== 'ARCHIVED'/);
  assert.match(eventMgmtSource, /event\.status === 'ARCHIVED' \|\| isSubmitting/);
});

test('pending rename exposes a locked-target recovery action only to session managers', () => {
  const pendingRename = makeEvent({
    id: 'EV-RENAME-PENDING',
    name: 'Stored target title',
    status: 'CLOSED',
    renameRecoveryAvailable: true
  });
  const authorizedMarkup = renderEventsView({
    events: [pendingRename],
    onResumeRenameEvent: async () => {}
  });
  const unauthorizedMarkup = renderEventsView({
    events: [pendingRename],
    isInstitutionAdmin: false,
    isDepartmentManager: false,
    onResumeRenameEvent: async () => {}
  });

  assert.match(authorizedMarkup, /Rename interrupted; the original target is locked\./);
  assert.match(authorizedMarkup, /Resume interrupted rename/);
  assert.doesNotMatch(authorizedMarkup, /Rename Event/);
  assert.doesNotMatch(unauthorizedMarkup, /Resume interrupted rename|original target is locked/);
});

test('Department manager sees Activate Session primary action on their own department DRAFT event', () => {
  const ownDeptDraft = makeEvent({
    id: 'EV-DEPT-DRAFT-1',
    name: 'Taklimat Jabatan Akademik',
    status: 'DRAFT',
    targetDepartments: ['Akademik'],
    ownerUid: 'uid-akademik-mgr',
    createdByUid: 'uid-akademik-mgr'
  });

  const html = renderEventsView({
    events: [ownDeptDraft],
    isInstitutionAdmin: false,
    isDepartmentManager: true,
    managedDepartments: ['Akademik'],
    currentUserUid: 'uid-akademik-mgr'
  });

  assert.match(html, /Taklimat Jabatan Akademik/);
  assert.match(html, /w-full bg-emerald-600[\s\S]*Activate Session/);
  assert.match(eventMgmtSource, /id="event-create-and-activate-btn"/);
  assert.match(eventMgmtSource, /onCreateAndActivateEvent\?:/);
});

test('Department manager can activate another owner’s DRAFT session within managed departments', () => {
  const delegatedDraft = makeEvent({
    id: 'EV-DEPT-DRAFT-OTHER-OWNER',
    name: 'Taklimat Akademik',
    status: 'DRAFT',
    targetDepartments: ['Akademik'],
    ownerUid: 'uid-institution-admin',
    createdByUid: 'uid-institution-admin'
  });

  const html = renderEventsView({
    events: [delegatedDraft],
    isInstitutionAdmin: false,
    isDepartmentManager: true,
    managedDepartments: ['Akademik'],
    currentUserUid: 'uid-akademik-mgr'
  });

  assert.match(html, /Activate Session/);
});

test('Department manager cannot activate a session that includes an unmanaged department', () => {
  const outOfScopeDraft = makeEvent({
    id: 'EV-DEPT-DRAFT-OUT-OF-SCOPE',
    name: 'Mesyuarat Bersama',
    status: 'DRAFT',
    targetDepartments: ['Akademik', 'Kewangan'],
    ownerUid: 'uid-institution-admin',
    createdByUid: 'uid-institution-admin'
  });

  const html = renderEventsView({
    events: [outOfScopeDraft],
    isInstitutionAdmin: false,
    isDepartmentManager: true,
    managedDepartments: ['Akademik'],
    currentUserUid: 'uid-akademik-mgr'
  });

  assert.doesNotMatch(html, /Activate Session/);
});

