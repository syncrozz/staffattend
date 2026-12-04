import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AccessRequestsPanelContent,
  AccessRequestReviewModal
} from '../src/components/AccessRequestsPanel.tsx';
import { InstitutionAccessEntryCard } from '../src/components/InstitutionAccessEntryView.tsx';
import {
  buildScopedAccessRequestListResult,
  extractCallableErrorMessage,
  isCallableTransportFailure
} from '../src/services/accessRequestService.ts';
import { InstitutionAccessRequest } from '../src/types.ts';

const PENDING_REQ: InstitutionAccessRequest = {
  requestId: 'kpmbp__uid_applicant_01',
  institutionId: 'kpmbp',
  institutionSlug: 'kpmbp',
  userId: 'uid_applicant_01',
  userEmail: 'aisyah.staf@gmail.com',
  userDisplayName: 'Aisyah Binti Ali',
  status: 'PENDING',
  requestedAt: '2026-11-29T09:00:00.000Z',
  updatedAt: '2026-11-29T09:00:00.000Z'
};

const APPROVED_REQ: InstitutionAccessRequest = {
  ...PENDING_REQ,
  requestId: 'kpmbp__uid_approved_02',
  userId: 'uid_approved_02',
  userEmail: 'hakim.dept@gmail.com',
  userDisplayName: 'Hakim Bin Razak',
  status: 'APPROVED',
  reviewedByUid: 'uid_admin_01',
  reviewedByEmail: 'admin.kpmbp@gmail.com',
  reviewedAt: '2026-11-29T10:15:00.000Z',
  assignedRole: 'DEPARTMENT_MANAGER',
  assignedDepartments: ['Akademik', 'HEP']
};

const REJECTED_REQ: InstitutionAccessRequest = {
  ...PENDING_REQ,
  requestId: 'kpmbp__uid_rejected_03',
  userId: 'uid_rejected_03',
  userEmail: 'luar@gmail.com',
  userDisplayName: 'Pengguna Luar',
  status: 'REJECTED',
  reviewedByUid: 'uid_admin_01',
  reviewedByEmail: 'admin.kpmbp@gmail.com',
  reviewedAt: '2026-11-29T10:20:00.000Z',
  rejectionNote: 'Akaun tidak disenaraikan sebagai staf KPMBP.'
};

test('Admin Access Requests Dashboard renders pending count, status filters (PENDING/APPROVED/REJECTED), and applicant metadata', () => {
  const html = renderToStaticMarkup(
    React.createElement(AccessRequestsPanelContent, {
      requests: [PENDING_REQ],
      counts: { pending: 2, approved: 5, rejected: 1, total: 8 },
      statusFilter: 'PENDING',
      isLoading: false,
      errorMessage: null,
      noticeMessage: null,
      onChangeFilter: () => {},
      onRefresh: () => {},
      onSelectRequest: () => {}
    })
  );

  assert.match(html, /id="institution-access-requests-section"/);
  assert.match(html, /id="access-requests-pending-count"/);
  assert.match(html, /2 Menunggu/);
  assert.match(html, /id="access-requests-filter-pending"/);
  assert.match(html, /id="access-requests-filter-approved"/);
  assert.match(html, /id="access-requests-filter-rejected"/);
  assert.match(html, /AISYAH BINTI ALI/);
  assert.match(html, /aisyah\.staf@gmail\.com/);
  assert.match(html, /PENDING/);
  assert.match(html, /Semak Permintaan/);
});

test('Review modal displays applicant identity, supports only DEPARTMENT_MANAGER/OPERATOR, and blocks INSTITUTION_ADMIN and legacy VIEWER options', () => {
  const approveHtml = renderToStaticMarkup(
    React.createElement(AccessRequestReviewModal, {
      request: PENDING_REQ,
      institutionName: 'Kolej Profesional MARA Bandar Penawar',
      institutionCode: 'KPMBP',
      currentUserUid: 'uid_admin_01',
      availableDepartments: ['Akademik', 'Kewangan'],
      selectedRole: 'DEPARTMENT_MANAGER',
      selectedDepartments: ['Akademik'],
      customDepartmentInput: '',
      rejectionNote: '',
      actionMode: 'APPROVE',
      isSubmitting: false,
      errorMessage: null,
      onSelectRole: () => {},
      onToggleDepartment: () => {},
      onChangeCustomDepartment: () => {},
      onAddCustomDepartment: () => {},
      onChangeRejectionNote: () => {},
      onChangeActionMode: () => {},
      onApprove: () => {},
      onReject: () => {},
      onClose: () => {}
    })
  );

  assert.match(approveHtml, /id="access-request-review-modal"/);
  assert.match(approveHtml, /AISYAH BINTI ALI/);
  assert.match(approveHtml, /aisyah\.staf@gmail\.com/);
  assert.match(approveHtml, /Kolej Profesional MARA Bandar Penawar \(KPMBP\)/);
  assert.match(approveHtml, /<option value="OPERATOR"/);
  assert.match(approveHtml, /<option value="DEPARTMENT_MANAGER"/);
  assert.doesNotMatch(approveHtml, /<option value="VIEWER"/);
  assert.doesNotMatch(approveHtml, /<option value="INSTITUTION_ADMIN"/);
  assert.match(approveHtml, /id="access-request-departments-box"/);
  assert.match(approveHtml, /Akademik/);
  assert.match(approveHtml, /Kewangan/);
  assert.match(approveHtml, /id="access-request-confirm-approve-btn"/);

  // Reject mode exposes optional rejection note and confirm reject action
  const rejectHtml = renderToStaticMarkup(
    React.createElement(AccessRequestReviewModal, {
      request: PENDING_REQ,
      institutionName: 'Kolej Profesional MARA Bandar Penawar',
      institutionCode: 'KPMBP',
      currentUserUid: 'uid_admin_01',
      availableDepartments: ['Akademik'],
      selectedRole: '',
      selectedDepartments: [],
      customDepartmentInput: '',
      rejectionNote: 'Bukan staf semasa',
      actionMode: 'REJECT',
      isSubmitting: false,
      errorMessage: null,
      onSelectRole: () => {},
      onToggleDepartment: () => {},
      onChangeCustomDepartment: () => {},
      onAddCustomDepartment: () => {},
      onChangeRejectionNote: () => {},
      onChangeActionMode: () => {},
      onApprove: () => {},
      onReject: () => {},
      onClose: () => {}
    })
  );
  assert.match(rejectHtml, /id="access-request-rejection-note"/);
  assert.match(rejectHtml, /id="access-request-confirm-reject-btn"/);
  assert.match(rejectHtml, /Bukan staf semasa/);
});

test('Review modal prevents self-approval in UI and renders audit details for reviewed requests', () => {
  const selfHtml = renderToStaticMarkup(
    React.createElement(AccessRequestReviewModal, {
      request: PENDING_REQ,
      institutionName: 'KPMBP',
      institutionCode: 'KPMBP',
      currentUserUid: PENDING_REQ.userId,
      availableDepartments: ['Akademik'],
      selectedRole: 'OPERATOR',
      selectedDepartments: [],
      customDepartmentInput: '',
      rejectionNote: '',
      actionMode: 'APPROVE',
      isSubmitting: false,
      errorMessage: null,
      onSelectRole: () => {},
      onToggleDepartment: () => {},
      onChangeCustomDepartment: () => {},
      onAddCustomDepartment: () => {},
      onChangeRejectionNote: () => {},
      onChangeActionMode: () => {},
      onApprove: () => {},
      onReject: () => {},
      onClose: () => {}
    })
  );

  assert.match(selfHtml, /id="access-request-self-approval-warning"/);
  assert.match(selfHtml, /id="access-request-confirm-approve-btn"[^>]*disabled/);

  const approvedAuditHtml = renderToStaticMarkup(
    React.createElement(AccessRequestReviewModal, {
      request: APPROVED_REQ,
      institutionName: 'KPMBP',
      institutionCode: 'KPMBP',
      currentUserUid: 'uid_admin_01',
      availableDepartments: ['Akademik'],
      selectedRole: '',
      selectedDepartments: [],
      customDepartmentInput: '',
      rejectionNote: '',
      actionMode: 'APPROVE',
      isSubmitting: false,
      errorMessage: null,
      onSelectRole: () => {},
      onToggleDepartment: () => {},
      onChangeCustomDepartment: () => {},
      onAddCustomDepartment: () => {},
      onChangeRejectionNote: () => {},
      onChangeActionMode: () => {},
      onApprove: () => {},
      onReject: () => {},
      onClose: () => {}
    })
  );
  assert.match(approvedAuditHtml, /id="access-request-audit-summary"/);
  assert.match(approvedAuditHtml, /admin\.kpmbp@gmail\.com/);
  assert.match(approvedAuditHtml, /DEPARTMENT_MANAGER/);
  assert.match(approvedAuditHtml, /Akademik, HEP/);
  assert.doesNotMatch(approvedAuditHtml, /id="access-request-confirm-approve-btn"/);
});

test('User slug entry card displays approved confirmation with role/departments and rejection note cleanly', () => {
  const baseProps = {
    requestedSlug: 'kpmbp',
    isLoadingInstitution: false,
    lookupReason: null,
    lookupError: null,
    institution: {
      institutionId: 'kpmbp',
      slug: 'kpmbp',
      name: 'Kolej Profesional MARA Bandar Penawar',
      code: 'KPMBP',
      status: 'ACTIVE' as const
    },
    user: {
      uid: 'uid_approved_02',
      email: 'hakim.dept@gmail.com',
      displayName: 'Hakim Bin Razak',
      photoURL: null
    },
    isSigningIn: false,
    authError: null,
    isCheckingAccess: false,
    isPlatformOwner: false,
    isSubmittingRequest: false,
    submitError: null,
    submitJustCreated: false,
    hasOtherWorkspace: false,
    projectId: 'syncrozzstaffattend',
    onSignInWithGoogle: () => {},
    onSubmitAccessRequest: () => {},
    onEnterInstitution: () => {},
    onRefreshStatus: () => {},
    onReturnHome: () => {},
    onSignOut: () => {}
  };

  const approvedHtml = renderToStaticMarkup(
    React.createElement(InstitutionAccessEntryCard, {
      ...baseProps,
      accessStatus: 'ACTIVE_MEMBER',
      memberRole: 'DEPARTMENT_MANAGER',
      accessRequest: APPROVED_REQ
    })
  );
  assert.match(approvedHtml, /Permintaan Akses Diluluskan/);
  assert.match(approvedHtml, /APPROVED/);
  assert.match(approvedHtml, /DEPARTMENT_MANAGER/);
  assert.match(approvedHtml, /Akademik, HEP/);
  assert.match(approvedHtml, /id="enter-institution-btn"/);

  const rejectedHtml = renderToStaticMarkup(
    React.createElement(InstitutionAccessEntryCard, {
      ...baseProps,
      accessStatus: 'REJECTED',
      memberRole: null,
      accessRequest: REJECTED_REQ
    })
  );
  assert.match(rejectedHtml, /id="slug-rejected-state"/);
  assert.match(rejectedHtml, /id="slug-rejection-note"/);
  assert.match(rejectedHtml, /Akaun tidak disenaraikan sebagai staf KPMBP\./);
  assert.doesNotMatch(rejectedHtml, /id="enter-institution-btn"/);
});

test('Phase 2 static security & architecture invariants remain enforced across functions, rules, and UI', () => {
  const functionsSource = fs.readFileSync('functions/src/index.js', 'utf8');
  const rulesSource = fs.readFileSync('firestore.rules', 'utf8');
  const settingsSource = fs.readFileSync('src/components/InstitutionSettingsView.tsx', 'utf8');
  const panelSource = fs.readFileSync('src/components/AccessRequestsPanel.tsx', 'utf8');

  // Trusted callables exported in Cloud Functions
  assert.match(functionsSource, /export const listInstitutionAccessRequests\s*=/);
  assert.match(functionsSource, /export const approveInstitutionAccessRequest\s*=/);
  assert.match(functionsSource, /export const rejectInstitutionAccessRequest\s*=/);

  // Firestore rules strictly forbid client writes on access requests & audit logs
  assert.match(rulesSource, /match \/institutionAccessRequests\/\{requestId\}[\s\S]*allow create, update, delete: if false;/);
  assert.match(rulesSource, /match \/auditLogs\/\{logId\}[\s\S]*allow read, write: if false;/);
  assert.match(rulesSource, /assignedRole in \['DEPARTMENT_MANAGER', 'OPERATOR', 'VIEWER'\]/);

  // UI wires AccessRequestsPanel inside InstitutionSettingsView and never uses direct Firestore writes
  assert.match(settingsSource, /<AccessRequestsPanel/);
  assert.doesNotMatch(panelSource, /setDoc|updateDoc|deleteDoc|writeBatch/);
});

test('Client fallback only activates on transport/invoker errors, never on permission-denied/unauthenticated, and isolates by institutionId', () => {
  // Transport/403-masked callable errors trigger read-only Firestore fallback
  assert.equal(isCallableTransportFailure({ code: 'functions/internal', message: 'internal' }), true);
  assert.equal(isCallableTransportFailure({ code: 'functions/unavailable', message: 'unavailable' }), true);
  assert.equal(isCallableTransportFailure(new Error('Failed to fetch')), true);

  // Auth/permission/validation errors NEVER trigger fallback
  assert.equal(isCallableTransportFailure({ code: 'functions/permission-denied', message: 'Denied' }), false);
  assert.equal(isCallableTransportFailure({ code: 'functions/unauthenticated', message: 'Sign in' }), false);
  assert.equal(isCallableTransportFailure({ code: 'functions/invalid-argument', message: 'Bad arg' }), false);
  assert.equal(isCallableTransportFailure({ code: 'functions/failed-precondition', message: 'Precond' }), false);

  // Invalid institutionId is rejected before processing
  assert.throws(() => buildScopedAccessRequestListResult('../inst_b', [], 'ALL', null));
  assert.throws(() => buildScopedAccessRequestListResult('', [], 'ALL', null));

  // Cross-institution documents are defensively stripped even if present in raw list
  const scoped = buildScopedAccessRequestListResult(
    'kpmbp',
    [
      { id: 'kpmbp__u1', data: { ...PENDING_REQ } },
      { id: 'kpmbp__u2', data: { ...APPROVED_REQ } },
      { id: 'kpmbp__u3', data: { ...REJECTED_REQ } },
      {
        id: 'other_inst__u9',
        data: { ...PENDING_REQ, requestId: 'other_inst__u9', institutionId: 'other_inst', userId: 'u9' }
      }
    ],
    'ALL',
    { name: 'KPMBP', code: 'KPMBP', slug: 'kpmbp', status: 'ACTIVE' }
  );
  assert.deepEqual(scoped.counts, { pending: 1, approved: 1, rejected: 1, total: 3 });
  assert.equal(scoped.requests.every((r) => r.institutionId === 'kpmbp'), true);

  // Empty collection yields zeroed counts
  const empty = buildScopedAccessRequestListResult('kpmbp', [], 'PENDING', {
    name: 'KPMBP',
    code: 'KPMBP',
    slug: 'kpmbp',
    status: 'ACTIVE'
  });
  assert.deepEqual(empty.counts, { pending: 0, approved: 0, rejected: 0, total: 0 });
  assert.deepEqual(empty.requests, []);

  // extractCallableErrorMessage replaces raw 'internal' with clean fallback copy
  assert.equal(
    extractCallableErrorMessage({ code: 'functions/internal', message: 'internal' }, 'Fallback msg'),
    'Fallback msg'
  );
  assert.equal(
    extractCallableErrorMessage({ code: 'functions/permission-denied', message: 'Akses ditolak.' }, 'Fallback msg'),
    'Akses ditolak.'
  );
});
