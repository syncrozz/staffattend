import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarNav } from '../src/components/SidebarNav.tsx';
import { ReportsView } from '../src/components/ReportsView.tsx';
import { StaffDirectoryView } from '../src/components/StaffDirectoryView.tsx';
import {
  extractRequestedTabFromLocation,
  getDefaultTabForRole,
  getPermittedTabs,
  isTabAuthorized,
  resolveAuthorizedTab,
  type RoleNavigationContext
} from '../src/utils/roleNavigation.ts';
import { parseInstitutionPath } from '../src/utils/institutionSlug.ts';
import { paginateQrCardsForA4 } from '../src/utils/qrPdfExport.ts';
import type { AttendanceRecord, EventItem, Staff } from '../src/types.ts';

const ADMIN_CTX: RoleNavigationContext = {
  isPlatformOwner: false,
  hasActiveInstitution: true,
  isInstitutionActive: true,
  isInstitutionAdmin: true,
  isDepartmentManager: false,
  isOperator: true,
  isOperatorOnly: false,
  isLegacyViewer: false,
  canViewOperationalData: true
};

const DEPT_MANAGER_CTX: RoleNavigationContext = {
  isPlatformOwner: false,
  hasActiveInstitution: true,
  isInstitutionActive: true,
  isInstitutionAdmin: false,
  isDepartmentManager: true,
  isOperator: true,
  isOperatorOnly: false,
  isLegacyViewer: false,
  canViewOperationalData: true
};

const OPERATOR_CTX: RoleNavigationContext = {
  isPlatformOwner: false,
  hasActiveInstitution: true,
  isInstitutionActive: true,
  isInstitutionAdmin: false,
  isDepartmentManager: false,
  isOperator: true,
  isOperatorOnly: true,
  isLegacyViewer: false,
  canViewOperationalData: false
};

const LEGACY_VIEWER_CTX: RoleNavigationContext = {
  isPlatformOwner: false,
  hasActiveInstitution: true,
  isInstitutionActive: true,
  isInstitutionAdmin: false,
  isDepartmentManager: false,
  isOperator: false,
  isOperatorOnly: false,
  isLegacyViewer: true,
  canViewOperationalData: false
};

const SUSPENDED_MEMBER_CTX: RoleNavigationContext = {
  isPlatformOwner: false,
  hasActiveInstitution: true,
  isInstitutionActive: false,
  isInstitutionAdmin: false,
  isDepartmentManager: false,
  isOperator: false,
  isOperatorOnly: false,
  isLegacyViewer: false,
  canViewOperationalData: false
};

const MIXED_STAFF: Staff[] = [
  {
    id: 'ST001',
    institutionId: 'kpmbp',
    name: 'Siti Aminah',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'siti@kpmbp.edu.my',
    status: 'ACTIVE'
  },
  {
    id: 'ST003',
    institutionId: 'kpmbp',
    name: 'Nurul Huda',
    department: 'Kewangan',
    position: 'Pegawai Akaun',
    email: 'nurul@kpmbp.edu.my',
    status: 'ACTIVE'
  }
];

const MIXED_EVENTS: EventItem[] = [
  {
    id: 'EVT_AKAD',
    institutionId: 'kpmbp',
    name: 'Mesyuarat Akademik',
    date: '2026-11-10',
    status: 'CLOSED',
    targetDepartments: ['Akademik'],
    createdAt: '2026-11-10T01:00:00.000Z'
  },
  {
    id: 'EVT_KEW',
    institutionId: 'kpmbp',
    name: 'Audit Kewangan',
    date: '2026-11-11',
    status: 'CLOSED',
    targetDepartments: ['Kewangan'],
    createdAt: '2026-11-11T01:00:00.000Z'
  },
  {
    id: 'EVT_ALL',
    institutionId: 'kpmbp',
    name: 'Perhimpunan Institusi',
    date: '2026-11-12',
    status: 'CLOSED',
    targetDepartments: null,
    createdAt: '2026-11-12T01:00:00.000Z'
  }
];

const MIXED_RECORDS: AttendanceRecord[] = [
  {
    id: 'EVT_AKAD__ST001',
    institutionId: 'kpmbp',
    eventId: 'EVT_AKAD',
    eventName: 'Mesyuarat Akademik',
    staffId: 'ST001',
    staffName: 'Siti Aminah',
    staffDepartment: 'Akademik',
    timestamp: '2026-11-10T01:15:00.000Z',
    formattedTime: '09:15 AM',
    method: 'CAMERA_SCAN'
  },
  {
    id: 'EVT_KEW__ST003',
    institutionId: 'kpmbp',
    eventId: 'EVT_KEW',
    eventName: 'Audit Kewangan',
    staffId: 'ST003',
    staffName: 'Nurul Huda',
    staffDepartment: 'Kewangan',
    timestamp: '2026-11-11T01:20:00.000Z',
    formattedTime: '09:20 AM',
    method: 'CAMERA_SCAN'
  }
];

test('Stage 4.1 — Role-based navigation permits exact tabs per role across SidebarNav and route guards', () => {
  assert.deepEqual(getPermittedTabs(ADMIN_CTX), [
    'dashboard',
    'scanner',
    'events',
    'staff',
    'reports',
    'institution',
    'concept'
  ]);
  assert.equal(getDefaultTabForRole(ADMIN_CTX), 'dashboard');

  assert.deepEqual(getPermittedTabs(DEPT_MANAGER_CTX), [
    'dashboard',
    'scanner',
    'events',
    'staff',
    'reports',
    'concept'
  ]);
  assert.equal(getDefaultTabForRole(DEPT_MANAGER_CTX), 'dashboard');

  assert.deepEqual(getPermittedTabs(OPERATOR_CTX), ['scanner', 'concept']);
  assert.equal(getDefaultTabForRole(OPERATOR_CTX), 'scanner');

  assert.deepEqual(getPermittedTabs(LEGACY_VIEWER_CTX), []);
  assert.deepEqual(getPermittedTabs(SUSPENDED_MEMBER_CTX), []);

  // SidebarNav rendering for INSTITUTION_ADMIN
  const adminNavHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      activeTab: 'dashboard',
      onTabChange: () => {},
      todayCount: 3,
      canScan: true,
      canManageInstitution: true,
      canViewOperationalConsole: true,
      isPlatformOwner: false,
      hasActiveInstitution: true
    })
  );
  for (const tab of ['dashboard', 'scanner', 'events', 'staff', 'reports', 'institution', 'concept']) {
    assert.match(adminNavHtml, new RegExp(`id="nav-tab-${tab}"`));
  }
  assert.doesNotMatch(adminNavHtml, /id="nav-tab-platform"/);

  // SidebarNav rendering for DEPARTMENT_MANAGER
  const managerNavHtml = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      activeTab: 'dashboard',
      onTabChange: () => {},
      todayCount: 1,
      canScan: true,
      canManageInstitution: false,
      canViewOperationalConsole: true,
      isPlatformOwner: false,
      hasActiveInstitution: true
    })
  );
  for (const tab of ['dashboard', 'scanner', 'events', 'staff', 'reports', 'concept']) {
    assert.match(managerNavHtml, new RegExp(`id="nav-tab-${tab}"`));
  }
  assert.doesNotMatch(managerNavHtml, /id="nav-tab-institution"/);
  assert.doesNotMatch(managerNavHtml, /id="nav-tab-platform"/);
});

test('Stage 4.2 — Direct manual URL tab/hash and path attempts cannot bypass role authorization', () => {
  assert.equal(extractRequestedTabFromLocation({ search: '?tab=reports', hash: '' }), 'reports');
  assert.equal(extractRequestedTabFromLocation({ search: '', hash: '#staff' }), 'staff');
  assert.equal(extractRequestedTabFromLocation({ search: '', hash: '#/platform' }), 'platform');
  assert.equal(extractRequestedTabFromLocation({ search: '?tab=invalid', hash: '' }), null);

  // OPERATOR manually attempting ?tab=reports, #staff, #dashboard, #events, #institution, #platform
  for (const forbidden of ['dashboard', 'events', 'staff', 'reports', 'institution', 'platform'] as const) {
    assert.equal(isTabAuthorized(forbidden, OPERATOR_CTX), false);
    assert.equal(resolveAuthorizedTab(forbidden, OPERATOR_CTX), 'scanner');
  }
  assert.equal(resolveAuthorizedTab('scanner', OPERATOR_CTX), 'scanner');

  // DEPARTMENT_MANAGER manually attempting #institution or #platform
  assert.equal(isTabAuthorized('institution', DEPT_MANAGER_CTX), false);
  assert.equal(isTabAuthorized('platform', DEPT_MANAGER_CTX), false);
  assert.equal(resolveAuthorizedTab('institution', DEPT_MANAGER_CTX), 'dashboard');
  assert.equal(resolveAuthorizedTab('platform', DEPT_MANAGER_CTX), 'dashboard');
  assert.equal(resolveAuthorizedTab('reports', DEPT_MANAGER_CTX), 'reports');

  // INSTITUTION_ADMIN manually attempting #platform
  assert.equal(isTabAuthorized('platform', ADMIN_CTX), false);
  assert.equal(resolveAuthorizedTab('platform', ADMIN_CTX), 'dashboard');

  // Manual path /reports or /staff routes into slug lookup (never directly renders ReportsView/StaffDirectoryView)
  assert.equal(parseInstitutionPath('/reports').hasSlugAttempt, true);
  assert.equal(parseInstitutionPath('/staff').hasSlugAttempt, true);
});

test('Stage 4.3 — ReportsView enforces role-scoped export controls and hides unauthorized departments from filters and tables', () => {
  // Department Manager receiving mixed props must still only see Akademik data & never see Backup Data menu
  const managerHtml = renderToStaticMarkup(
    React.createElement(ReportsView, {
      attendanceRecords: MIXED_RECORDS,
      events: MIXED_EVENTS,
      staffList: MIXED_STAFF,
      isInstitutionAdmin: false,
      isDepartmentManager: true,
      managedDepartments: ['Akademik'],
      institutionId: 'kpmbp',
      institutionName: 'KPM Beranang',
      onGoToEvents: () => {},
      onClearRecords: async () => {}
    })
  );

  // Allowed controls for Department Manager
  assert.match(managerHtml, /id="reports-export-menu-btn"/);
  assert.match(managerHtml, /Export \/ Print/);
  assert.match(managerHtml, /Department Scope: Akademik/);

  // Forbidden Admin-only controls hidden from Department Manager
  assert.doesNotMatch(managerHtml, /id="reports-backup-menu-btn"/);
  assert.doesNotMatch(managerHtml, /Backup All \(CSV\)/);
  assert.doesNotMatch(managerHtml, /Backup JSON/);

  // Unauthorized department staff & events completely absent
  assert.match(managerHtml, /Siti Aminah/);
  assert.match(managerHtml, /Mesyuarat Akademik/);
  assert.doesNotMatch(managerHtml, /Nurul Huda/);
  assert.doesNotMatch(managerHtml, /Audit Kewangan/);
  assert.doesNotMatch(managerHtml, /Perhimpunan Institusi/);

  // Institution Admin sees all departments and Admin-only Backup Data control
  const adminHtml = renderToStaticMarkup(
    React.createElement(ReportsView, {
      attendanceRecords: MIXED_RECORDS,
      events: MIXED_EVENTS,
      staffList: MIXED_STAFF,
      isInstitutionAdmin: true,
      isDepartmentManager: false,
      managedDepartments: [],
      institutionId: 'kpmbp',
      institutionName: 'KPM Beranang',
      onGoToEvents: () => {},
      onClearRecords: async () => {}
    })
  );

  assert.match(adminHtml, /id="reports-backup-menu-btn"/);
  assert.match(adminHtml, /id="reports-export-menu-btn"/);
  assert.match(adminHtml, /Siti Aminah/);
  assert.match(adminHtml, /Nurul Huda/);
});

test('Stage 4.4 — StaffDirectoryView and QR PDF export strictly enforce Department Manager scope and hide Admin-only controls', () => {
  const managerDirHtml = renderToStaticMarkup(
    React.createElement(StaffDirectoryView, {
      staffList: MIXED_STAFF,
      institutionId: 'kpmbp',
      isInstitutionAdmin: false,
      isDepartmentManager: true,
      managedDepartments: ['Akademik'],
      canScan: true,
      qrPrefix: 'KPMBP',
      onAddStaff: async () => {},
      onDeleteStaff: async () => {},
      onSimulateScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      onOpenCSVImport: () => {}
    })
  );

  // Authorized managed department staff visible; unauthorized department excluded
  assert.match(managerDirHtml, /ST001/);
  assert.match(managerDirHtml, /SITI AMINAH/i);
  assert.match(managerDirHtml, /Department Scope: Akademik/);
  assert.doesNotMatch(managerDirHtml, /ST003/);
  assert.doesNotMatch(managerDirHtml, /NURUL HUDA/i);
  assert.doesNotMatch(managerDirHtml, /Kewangan/);

  // Admin-only mutations hidden; scoped QR PDF & CSV exports available
  assert.doesNotMatch(managerDirHtml, /id="add-new-staff-btn"/);
  assert.doesNotMatch(managerDirHtml, /id="sync-csv-staff-btn"/);
  assert.doesNotMatch(managerDirHtml, /id="staff-card-delete-btn-ST001"/);
  assert.match(managerDirHtml, /id="print-qr-pdf-by-dept-btn"/);
  assert.match(managerDirHtml, /id="staff-export-csv-btn"/);

  // QR PDF pagination on scoped staff includes only Akademik
  const scopedStaff = MIXED_STAFF.filter((s) => s.department === 'Akademik');
  const qrPlan = paginateQrCardsForA4(scopedStaff, { department: 'ALL', activeOnly: true });
  assert.equal(qrPlan.totalCards, 1);
  assert.equal(qrPlan.pages[0].items[0].id, 'ST001');

  // Admin sees full staff directory and mutation controls
  const adminDirHtml = renderToStaticMarkup(
    React.createElement(StaffDirectoryView, {
      staffList: MIXED_STAFF,
      institutionId: 'kpmbp',
      isInstitutionAdmin: true,
      isDepartmentManager: false,
      managedDepartments: [],
      canScan: true,
      qrPrefix: 'KPMBP',
      onAddStaff: async () => {},
      onDeleteStaff: async () => {},
      onSimulateScan: async () => ({ status: 'SUCCESS', title: 'OK', message: 'OK' }),
      onOpenCSVImport: () => {}
    })
  );
  assert.match(adminDirHtml, /ST001/);
  assert.match(adminDirHtml, /ST003/);
  assert.match(adminDirHtml, /id="add-new-staff-btn"/);
  assert.match(adminDirHtml, /id="sync-csv-staff-btn"/);
});

test('Stage 4.5 — Route guards, listeners, revocation/suspension cleanup, and settings path are consistent across modules', () => {
  const appSource = fs.readFileSync('src/App.tsx', 'utf8');
  const institutionContextSource = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');
  const reportsViewSource = fs.readFileSync('src/components/ReportsView.tsx', 'utf8');
  const functionsIndexSource = fs.readFileSync('functions/src/index.js', 'utf8');

  // App.tsx enforces active institution check in operational subscriptions & clears stale state on revocation/suspension
  assert.match(appSource, /activeInstitution\?\.status !== 'ACTIVE'/);
  assert.match(appSource, /id="institution-suspended-notice"/);
  assert.match(appSource, /resolveAuthorizedTab\(activeTab, navContext\)/);
  assert.match(appSource, /window\.addEventListener\('hashchange'/);
  assert.match(appSource, /window\.history\.replaceState/);
  assert.match(appSource, /\{isPlatformOwner && activeInstitutionId && !isOperator && !isLegacyViewer/);

  // App.tsx forwards department scope props to StaffDirectoryView and ReportsView
  assert.match(appSource, /<StaffDirectoryView[\s\S]*isDepartmentManager=\{isDepartmentManager\}[\s\S]*managedDepartments=\{managedDepartments\}/);
  assert.match(appSource, /<ReportsView[\s\S]*isDepartmentManager=\{isDepartmentManager\}[\s\S]*managedDepartments=\{managedDepartments\}/);

  // InstitutionContext clears stale localStorage on revocation and avoids redundant listener churn
  assert.match(institutionContextSource, /localStorage\.removeItem\(ACTIVE_INSTITUTION_STORAGE_KEY\)/);
  assert.match(institutionContextSource, /isInstitutionSuspended/);
  assert.match(institutionContextSource, /\}, \[user, activeInstitutionId, knownLegacyViewerSummary\]\);/);

  // ReportsView consolidates PDF, CSV, and Print inside Export / Print dropdown and exposes clear loading, success, and error states
  assert.match(reportsViewSource, /id="reports-export-menu-btn"/);
  assert.match(reportsViewSource, /id="reports-export-menu"/);
  assert.match(reportsViewSource, /id="reports-export-pdf-btn"/);
  assert.match(reportsViewSource, /id="reports-export-matrix-csv-btn"/);
  assert.match(reportsViewSource, /id="reports-print-btn"/);
  assert.match(reportsViewSource, /id="reports-export-success-banner"/);
  assert.match(reportsViewSource, /id="reports-export-error-banner"/);
  assert.match(reportsViewSource, /Generating PDF\.\.\./);
  assert.match(reportsViewSource, /Exporting CSV\.\.\./);

  // Backend report callable reads canonical settings/general doc (not settings/default)
  assert.match(functionsIndexSource, /db\.doc\(`institutions\/\$\{institutionId\}\/settings\/general`\)\.get\(\)/);
  assert.doesNotMatch(functionsIndexSource, /settings\/default/);
});
