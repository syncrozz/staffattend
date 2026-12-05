import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegacyViewerNoticeView } from '../src/components/LegacyViewerNoticeView.tsx';
import { SidebarNav } from '../src/components/SidebarNav.tsx';
import { ScannerView } from '../src/components/ScannerView.tsx';
import { ReportsView } from '../src/components/ReportsView.tsx';
import { InstitutionAccessEntryCard } from '../src/components/InstitutionAccessEntryView.tsx';
import { resolveScannerViewState } from '../src/utils/scannerState.ts';
import {
  canActorScanStaffForEvent,
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  isStaffDepartmentEligibleForEvent
} from '../src/utils/departmentManager.ts';
import type { EventItem, Staff } from '../src/types.ts';

const rulesSource = fs.readFileSync('firestore.rules', 'utf8');
const attendanceEngineSource = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');
const institutionSettingsSource = fs.readFileSync('src/components/InstitutionSettingsView.tsx', 'utf8');
const platformAdminSource = fs.readFileSync('src/components/PlatformAdminView.tsx', 'utf8');
const accessRequestsPanelSource = fs.readFileSync('src/components/AccessRequestsPanel.tsx', 'utf8');
const functionsIndexSource = fs.readFileSync('functions/src/index.js', 'utf8');
const appSource = fs.readFileSync('src/App.tsx', 'utf8');

function makeEvent(overrides: Partial<EventItem> & { id: string; name: string }): EventItem {
  return {
    institutionId: 'inst-s2',
    date: '2026-11-29',
    category: 'Program',
    status: 'OPEN',
    createdAt: '2026-11-29T01:00:00.000Z',
    ...overrides
  };
}

const sampleStaff: Staff[] = [
  {
    id: 'ST01',
    institutionId: 'inst-s2',
    name: 'Siti Aisyah',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'aisyah@inst.edu.my',
    status: 'ACTIVE'
  }
];

test('Stage 2 (DEPARTMENT_MANAGER) — frontend scope helpers and scanner state enforce department isolation', () => {
  const ownEvent = makeEvent({ id: 'ev-akad', name: 'Sesi Akademik', targetDepartments: ['Akademik'] });
  const otherEvent = makeEvent({ id: 'ev-kew', name: 'Sesi Kewangan', targetDepartments: ['Kewangan'] });
  const allEvent = makeEvent({ id: 'ev-all', name: 'Perhimpunan', targetDepartments: null });

  assert.equal(isDepartmentInManagedScope(['Akademik'], 'Akademik'), true);
  assert.equal(isDepartmentInManagedScope(['Akademik'], 'Kewangan'), false);
  assert.equal(isEventTargetedToDepartmentManager(['Akademik'], ownEvent), true);
  assert.equal(isEventTargetedToDepartmentManager(['Akademik'], otherEvent), false);
  assert.equal(isEventTargetedToDepartmentManager(['Akademik'], allEvent), false);
  assert.equal(isStaffDepartmentEligibleForEvent('Akademik', ownEvent), true);
  assert.equal(isStaffDepartmentEligibleForEvent('Kewangan', ownEvent), false);

  // Scanner state filters out other departments & institution-wide events for DEPARTMENT_MANAGER
  const resolved = resolveScannerViewState({
    canScan: true,
    isInstitutionActive: true,
    institutionId: 'inst-s2',
    events: [ownEvent, otherEvent, allEvent],
    selectedEventId: 'ev-kew',
    activeEvent: otherEvent,
    isDepartmentManager: true,
    managedDepartments: ['Akademik']
  });

  assert.equal(resolved.eligibleOpenEvents.length, 1);
  assert.equal(resolved.eligibleOpenEvents[0].id, 'ev-akad');
  assert.equal(resolved.authorizedActiveEvent, null);
  assert.equal(resolved.uiState, 'SELECT_REQUIRED');
  assert.match(resolved.authorizationError || '', /outside your managed department scope/);

  // Cross-department scan guard denies Kewangan staff on Akademik event
  const crossScan = canActorScanStaffForEvent({
    role: 'DEPARTMENT_MANAGER',
    managedDepartments: ['Akademik'],
    staffDepartment: 'Kewangan',
    event: ownEvent
  });
  assert.equal(crossScan, false);
});

test('Stage 2 (OPERATOR) — SidebarNav hides operational consoles and ScannerView renders safe wait notice without Dashboard link', () => {
  const operatorNavHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      activeTab: 'scanner',
      onTabChange: () => {},
      activeEventName: null,
      todayCount: 0,
      canScan: true,
      canManageInstitution: false,
      canViewOperationalConsole: false,
      isPlatformOwner: false,
      hasActiveInstitution: true
    })
  );

  // Operator sees ONLY Pengimbas QR and Panduan Konsep
  assert.match(operatorNavHtml, /id="nav-tab-scanner"/);
  assert.match(operatorNavHtml, /id="nav-tab-concept"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-dashboard"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-events"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-staff"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-reports"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-institution"/);
  assert.doesNotMatch(operatorNavHtml, /id="nav-tab-platform"/);

  // Operator ScannerView with no open session and no Dashboard callback displays calm wait notice
  const operatorScannerHtml = renderToStaticMarkup(
    React.createElement(ScannerView, {
      activeEvent: null,
      events: [],
      selectedEventId: '',
      onSelectEvent: () => {},
      staffList: [],
      isInstitutionAdmin: false,
      isDepartmentManager: false,
      institutionId: 'inst-s2',
      isInstitutionActive: true,
      canScan: true,
      allowManualOverride: false,
      qrPrefix: 'S2C',
      onProcessScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      onGoToEvents: () => {},
      onGoToDashboard: undefined,
      soundEnabled: true,
      onToggleSound: () => {}
    })
  );

  assert.match(operatorScannerHtml, /id="scanner-operator-wait-notice"/);
  assert.doesNotMatch(operatorScannerHtml, /Go to Events/);
  assert.doesNotMatch(operatorScannerHtml, /View Operational Status/);
});

test('Stage 2 (ReportsView) — Institution-wide Backup Data menu is Admin-only and hidden from Department Manager', () => {
  const deptManagerReportsHtml = renderToStaticMarkup(
    React.createElement(ReportsView, {
      attendanceRecords: [],
      events: [],
      staffList: sampleStaff,
      isInstitutionAdmin: false,
      institutionId: 'inst-s2',
      institutionName: 'Stage 2 College',
      onGoToEvents: () => {},
      onClearRecords: async () => {}
    })
  );

  assert.doesNotMatch(deptManagerReportsHtml, /id="reports-backup-menu-btn"/);
  assert.match(deptManagerReportsHtml, /id="reports-export-menu-btn"/);
  assert.match(deptManagerReportsHtml, /Export \/ Print/);

  const adminReportsHtml = renderToStaticMarkup(
    React.createElement(ReportsView, {
      attendanceRecords: [],
      events: [],
      staffList: sampleStaff,
      isInstitutionAdmin: true,
      institutionId: 'inst-s2',
      institutionName: 'Stage 2 College',
      onGoToEvents: () => {},
      onClearRecords: async () => {}
    })
  );

  assert.match(adminReportsHtml, /id="reports-backup-menu-btn"/);
});

test('Stage 2 (VIEWER deprecation) — LegacyViewerNoticeView and slug entry block operational entry with clear notice', () => {
  const noticeHtml = renderToStaticMarkup(
    React.createElement(LegacyViewerNoticeView, {
      userEmail: 'legacy.viewer@gmail.com',
      institutionName: 'Kolej Profesional MARA Bandar Penawar',
      institutionCode: 'KPMBP',
      onSignOut: () => {}
    })
  );

  assert.match(noticeHtml, /id="legacy-viewer-notice-view"/);
  assert.match(noticeHtml, /VIEWER Role Access Is No Longer Active/);
  assert.match(noticeHtml, /legacy\.viewer@gmail\.com/);
  assert.match(noticeHtml, /Kolej Profesional MARA Bandar Penawar \(KPMBP\)/);
  assert.match(noticeHtml, /DISABLED/);
  assert.match(noticeHtml, /id="legacy-viewer-signout-btn"/);
  assert.doesNotMatch(noticeHtml, /nav-tab-dashboard|nav-tab-reports|nav-tab-staff/);

  // Slug entry card also blocks legacy VIEWER from entering operational workspace
  const slugViewerHtml = renderToStaticMarkup(
    React.createElement(InstitutionAccessEntryCard, {
      requestedSlug: 'kpmbp',
      isLoadingInstitution: false,
      lookupReason: null,
      lookupError: null,
      institution: {
        institutionId: 'kpmbp',
        slug: 'kpmbp',
        name: 'Kolej Profesional MARA Bandar Penawar',
        code: 'KPMBP',
        status: 'ACTIVE'
      },
      user: {
        uid: 'uid_legacy_v',
        email: 'legacy.viewer@gmail.com',
        displayName: 'Legacy Viewer'
      },
      isSigningIn: false,
      authError: null,
      isCheckingAccess: false,
      accessStatus: 'ACTIVE_MEMBER',
      memberRole: 'VIEWER',
      isPlatformOwner: false,
      accessRequest: null,
      isSubmittingRequest: false,
      submitError: null,
      submitJustCreated: false,
      hasOtherWorkspace: false,
      projectId: 'syncrozzstaffattend',
      onSignInWithGoogle: () => {},
      onSubmitAccessRequest: () => {},
      onEnterInstitution: () => {},
      onReturnHome: () => {},
      onSignOut: () => {}
    })
  );

  assert.match(slugViewerHtml, /id="slug-legacy-viewer-state"/);
  assert.match(slugViewerHtml, /Legacy VIEWER Role Discontinued/);
  assert.doesNotMatch(slugViewerHtml, /id="enter-institution-btn"/);
  assert.doesNotMatch(slugViewerHtml, /id="slug-active-member-state"/);
});

test('Stage 2 (VIEWER removal) — no new assignment, invitation, or approval flow allows selecting VIEWER', () => {
  assert.doesNotMatch(institutionSettingsSource, /<option value="VIEWER"/);
  assert.doesNotMatch(platformAdminSource, /<option value="VIEWER"/);
  assert.doesNotMatch(accessRequestsPanelSource, /value:\s*'VIEWER'/);
  assert.match(functionsIndexSource, /Peranan VIEWER telah ditamatkan/);
});

test('Stage 2 (Firestore Rules & Subscriptions) — enforces department scope, Operator least-privilege, scan validation, and VIEWER operational denial', () => {
  // Operational rules no longer grant reads via isInstitutionViewer
  assert.doesNotMatch(rulesSource, /function isInstitutionViewer\(/);
  assert.match(rulesSource, /function isOperationalMember\(institutionId\)/);
  assert.match(rulesSource, /function isOperatorOnly\(institutionId\)/);
  assert.match(rulesSource, /function isDepartmentInManagedScope\(institutionId, department\)/);
  assert.match(rulesSource, /function isEventTargetedToDepartmentManager\(institutionId, eventData\)/);
  assert.match(rulesSource, /function isStaffDepartmentEligibleForEvent\(staffDepartment, eventData\)/);

  // Historical schema validators still preserve legacy VIEWER documents
  assert.match(rulesSource, /data\.role in \['INSTITUTION_ADMIN', 'DEPARTMENT_MANAGER', 'OPERATOR', 'VIEWER'\]/);

  // Staff list denies OPERATOR & VIEWER; allows Admin + scoped Department Manager
  assert.match(
    rulesSource,
    /match \/staff\/\{staffId\}[\s\S]*?allow list: if[\s\S]*?isInstitutionAdmin\(institutionId\)[\s\S]*?isDepartmentManager\(institutionId\)[\s\S]*?isDepartmentInManagedScope\(institutionId, existing\(\)\.department\)/
  );

  // Events restrict OPERATOR to OPEN sessions and DEPARTMENT_MANAGER to managed targetDepartments
  assert.match(
    rulesSource,
    /match \/events\/\{eventId\}[\s\S]*?isOperatorOnly\(institutionId\) && existing\(\)\.status == 'OPEN'/
  );

  // AttendanceRecords list restricts OPERATOR to own scans and create validates actual staff department + event targetDepartments
  assert.match(
    rulesSource,
    /match \/attendanceRecords\/\{recordId\}[\s\S]*?isOperatorOnly\(institutionId\) && existing\(\)\.recordedByUid == request\.auth\.uid/
  );
  assert.match(
    rulesSource,
    /incoming\(\)\.staffDepartment == get\(\/databases\/\$\(database\)\/documents\/institutions\/\$\(institutionId\)\/staff\/\$\(incoming\(\)\.staffId\)\)\.data\.department/
  );
  assert.match(
    rulesSource,
    /isStaffDepartmentEligibleForEvent\([\s\S]*?get\(\/databases\/\$\(database\)\/documents\/institutions\/\$\(institutionId\)\/staff\/\$\(incoming\(\)\.staffId\)\)\.data\.department/
  );

  // Frontend queries & subscriptions satisfy rules per role
  assert.match(attendanceEngineSource, /where\('department', 'in', deptChunk\)/);
  assert.match(attendanceEngineSource, /where\('targetDepartments', 'array-contains-any', deptChunk\)/);
  assert.match(attendanceEngineSource, /where\('staffDepartment', 'in', deptChunk\)/);
  assert.match(attendanceEngineSource, /where\('recordedByUid', '==', scope\.actorUid\)/);
  assert.match(appSource, /if \(isLegacyViewer\)/);
  assert.match(appSource, /canViewOperationalData\s*\?\s*attendanceEngine\.subscribeStaff/);

  // participantSnapshot grants OPERATOR read strictly when parent event status == 'OPEN'
  assert.match(
    rulesSource,
    /match \/participantSnapshot\/\{staffId\}[\s\S]*?isOperatorOnly\(institutionId\)[\s\S]*?\.data\.status == 'OPEN'/
  );
  assert.match(
    rulesSource,
    /match \/participantSnapshot\/\{staffId\}[\s\S]*?allow create, update, delete: if false;/
  );
});

test('Stage 2 (OPERATOR) — ScannerView shows read-only Live Session Attendance (Checked In & Remaining) only when session is OPEN', () => {
  const openEvent = makeEvent({ id: 'ev-live', name: 'Perhimpunan Rasmi', status: 'OPEN' });
  const closedEvent = makeEvent({ id: 'ev-closed', name: 'Sesi Tamat', status: 'CLOSED' });

  const openHtml = renderToStaticMarkup(
    React.createElement(ScannerView, {
      activeEvent: openEvent,
      events: [openEvent],
      selectedEventId: 'ev-live',
      onSelectEvent: () => {},
      staffList: [],
      sessionParticipants: [
        { staffId: 'ST01', staffName: 'Siti Aisyah', staffDepartment: 'Akademik' },
        { staffId: 'ST02', staffName: 'Ahmad Kamil', staffDepartment: 'Pentadbiran' }
      ],
      sessionAttendanceRecords: [
        {
          id: 'ev-live__ST01',
          institutionId: 'inst-s2',
          eventId: 'ev-live',
          eventName: 'Perhimpunan Rasmi',
          staffId: 'ST01',
          staffName: 'Siti Aisyah',
          staffDepartment: 'Akademik',
          timestamp: '2026-11-29T01:15:00.000Z',
          formattedTime: '09:15 AM',
          method: 'CAMERA_SCAN',
          recordedByUid: 'op-uid'
        }
      ],
      isInstitutionAdmin: false,
      isDepartmentManager: false,
      institutionId: 'inst-s2',
      isInstitutionActive: true,
      canScan: true,
      allowManualOverride: false,
      qrPrefix: 'S2C',
      onProcessScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      onGoToEvents: () => {},
      soundEnabled: true,
      onToggleSound: () => {}
    })
  );

  assert.match(openHtml, /id="scanner-live-attendance-panel"/);
  assert.match(openHtml, /Live Session Attendance/);
  assert.match(openHtml, /Remaining \(1\)/);
  assert.match(openHtml, /Checked In \(1\)/);
  assert.match(openHtml, /AHMAD KAMIL/i);
  assert.doesNotMatch(openHtml, /id="scanner-mode-sim-btn"/);

  const closedHtml = renderToStaticMarkup(
    React.createElement(ScannerView, {
      activeEvent: closedEvent,
      events: [closedEvent],
      selectedEventId: 'ev-closed',
      onSelectEvent: () => {},
      staffList: [],
      sessionParticipants: [
        { staffId: 'ST01', staffName: 'Siti Aisyah', staffDepartment: 'Akademik' }
      ],
      sessionAttendanceRecords: [],
      isInstitutionAdmin: false,
      isDepartmentManager: false,
      institutionId: 'inst-s2',
      isInstitutionActive: true,
      canScan: true,
      allowManualOverride: false,
      qrPrefix: 'S2C',
      onProcessScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      onGoToEvents: () => {},
      soundEnabled: true,
      onToggleSound: () => {}
    })
  );

  assert.doesNotMatch(closedHtml, /id="scanner-live-attendance-panel"/);
  assert.doesNotMatch(closedHtml, /Siti Aisyah/);
});

test('Stage 2 (Tenant Switch & Live Revocation Safety) — InstitutionContext matches activeInstitutionId and real-time listeners never throw uncaught errors', () => {
  const instContextSrc = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');
  const engineSrc = fs.readFileSync('src/services/attendanceEngine.ts', 'utf8');
  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');

  assert.match(instContextSrc, /activeInstitution\?\.id === activeInstitutionId/);
  assert.match(instContextSrc, /activeMember\?\.institutionId === activeInstitutionId/);
  assert.match(appSrc, /activeInstitution\?\.id !== activeInstitutionId/);

  // Real-time onSnapshot listeners in subscribeStaff / subscribeEvents / subscribeAttendanceRecords
  // must clear data and warn rather than throwing uncaught exceptions inside async callbacks
  const subscribeSectionStart = engineSrc.indexOf('public subscribeStaff(');
  const subscribeSectionEnd = engineSrc.indexOf('public subscribeEventParticipantSnapshot(');
  assert.notEqual(subscribeSectionStart, -1);
  assert.notEqual(subscribeSectionEnd, -1);
  const subscribeSection = engineSrc.slice(subscribeSectionStart, subscribeSectionEnd);
  assert.doesNotMatch(subscribeSection, /handleFirestoreError\(/);
});

