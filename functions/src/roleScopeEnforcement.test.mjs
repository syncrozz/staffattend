import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canActorScanStaffForEvent,
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  isStaffDepartmentEligibleForEvent
} from './departmentManager.js';
import {
  APPROVABLE_ACCESS_REQUEST_ROLES,
  executeApproveAccessRequestTransaction,
  validateApproveAccessRequestPayload
} from './accessRequests.js';
import {
  ASSIGNABLE_INVITATION_ROLES,
  canProviderClaimInvitation,
  isDeprecatedInvitationRole
} from './memberInvitations.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

test('Stage 2 (DEPARTMENT_MANAGER) — department scope and event target matching enforce strict isolation', () => {
  const managed = ['Akademik', 'HEP'];

  assert.equal(isDepartmentInManagedScope(managed, 'Akademik'), true);
  assert.equal(isDepartmentInManagedScope(managed, '  HEP '), true);
  assert.equal(isDepartmentInManagedScope(managed, 'Kewangan'), false);
  assert.equal(isDepartmentInManagedScope([], 'Akademik'), false);

  // Event targeting matches only when targetDepartments intersects managedDepartments
  assert.equal(
    isEventTargetedToDepartmentManager(managed, { targetDepartments: ['Akademik'] }),
    true
  );
  assert.equal(
    isEventTargetedToDepartmentManager(managed, { targetDepartments: ['Kewangan', 'HEP'] }),
    true
  );
  assert.equal(
    isEventTargetedToDepartmentManager(managed, { targetDepartments: ['Kewangan'] }),
    false
  );
  // Institution-wide (targetDepartments: null or []) is NOT inside Department Manager scope
  assert.equal(
    isEventTargetedToDepartmentManager(managed, { targetDepartments: null }),
    false
  );
  assert.equal(
    isEventTargetedToDepartmentManager(managed, { targetDepartments: [] }),
    false
  );
});

test('Stage 2 (DEPARTMENT_MANAGER) — cross-department scanning is denied even on OPEN sessions', () => {
  const ownEvent = { id: 'ev_akad', status: 'OPEN', targetDepartments: ['Akademik'] };
  const otherEvent = { id: 'ev_kew', status: 'OPEN', targetDepartments: ['Kewangan'] };
  const institutionWideEvent = { id: 'ev_all', status: 'OPEN', targetDepartments: null };
  const closedOwnEvent = { id: 'ev_closed', status: 'CLOSED', targetDepartments: ['Akademik'] };

  // Allowed: own managed department + matching OPEN targeted event
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Akademik',
      eventData: ownEvent
    }),
    true
  );

  // Denied: CLOSED session even for own managed department
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Akademik',
      eventData: closedOwnEvent
    }),
    false
  );

  // Denied: staff from Kewangan scanned into Akademik event
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Kewangan',
      eventData: ownEvent
    }),
    false
  );

  // Denied: staff from Akademik scanned into Kewangan event
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Akademik',
      eventData: otherEvent
    }),
    false
  );

  // Denied: institution-wide event (outside managedDepartments) even if staff is in Akademik
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Akademik',
      eventData: institutionWideEvent
    }),
    false
  );

  // Denied: staff outside managedDepartments even if event targets both Akademik and Kewangan
  const multiDeptEvent = { id: 'ev_multi', status: 'OPEN', targetDepartments: ['Akademik', 'Kewangan'] };
  assert.equal(
    canActorScanStaffForEvent({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      staffDepartment: 'Kewangan',
      eventData: multiDeptEvent
    }),
    false
  );
});

test('Stage 2 (OPERATOR & INSTITUTION_ADMIN) — validates staff eligibility against event targetDepartments and denies legacy VIEWER', () => {
  const targetedEvent = { id: 'ev_akad', status: 'OPEN', targetDepartments: ['Akademik'] };
  const openAllEvent = { id: 'ev_all', status: 'OPEN', targetDepartments: null };
  const closedEvent = { id: 'ev_closed', status: 'CLOSED', targetDepartments: null };

  assert.equal(isStaffDepartmentEligibleForEvent('Akademik', targetedEvent), true);
  assert.equal(isStaffDepartmentEligibleForEvent('Kewangan', targetedEvent), false);
  assert.equal(isStaffDepartmentEligibleForEvent('Kewangan', openAllEvent), true);

  // OPERATOR can scan eligible staff on OPEN targeted or institution-wide sessions, but NOT ineligible or CLOSED sessions
  assert.equal(
    canActorScanStaffForEvent({
      role: 'OPERATOR',
      staffDepartment: 'Akademik',
      eventData: targetedEvent
    }),
    true
  );
  assert.equal(
    canActorScanStaffForEvent({
      role: 'OPERATOR',
      staffDepartment: 'Kewangan',
      eventData: openAllEvent
    }),
    true
  );
  assert.equal(
    canActorScanStaffForEvent({
      role: 'OPERATOR',
      staffDepartment: 'Kewangan',
      eventData: targetedEvent
    }),
    false
  );
  assert.equal(
    canActorScanStaffForEvent({
      role: 'OPERATOR',
      staffDepartment: 'Kewangan',
      eventData: closedEvent
    }),
    false
  );

  // INSTITUTION_ADMIN preserves institution-wide operational scan eligibility
  assert.equal(
    canActorScanStaffForEvent({
      role: 'INSTITUTION_ADMIN',
      staffDepartment: 'Kewangan',
      eventData: openAllEvent
    }),
    true
  );

  // Legacy VIEWER is explicitly denied scanning
  assert.equal(
    canActorScanStaffForEvent({
      role: 'VIEWER',
      staffDepartment: 'Akademik',
      eventData: openAllEvent
    }),
    false
  );
});

test('Stage 2 (VIEWER deprecation) — VIEWER is removed from new approvals and invitation assignments', async () => {
  assert.deepEqual(APPROVABLE_ACCESS_REQUEST_ROLES, ['DEPARTMENT_MANAGER', 'OPERATOR']);
  assert.equal(APPROVABLE_ACCESS_REQUEST_ROLES.includes('VIEWER'), false);
  assert.equal(ASSIGNABLE_INVITATION_ROLES.includes('VIEWER'), false);
  assert.equal(isDeprecatedInvitationRole('VIEWER'), true);
  assert.equal(isDeprecatedInvitationRole('OPERATOR'), false);

  assert.throws(
    () =>
      validateApproveAccessRequestPayload(
        { institutionId: 'kpmbp', requestId: 'kpmbp__u1', role: 'VIEWER' },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  // Even direct transaction invocation rejects VIEWER before touching Firestore
  await assert.rejects(
    () =>
      executeApproveAccessRequestTransaction({
        db: { runTransaction: async () => { throw new Error('should not run transaction'); } },
        institutionId: 'kpmbp',
        requestId: 'kpmbp__u1',
        role: 'VIEWER',
        managedDepartments: null,
        actorUid: 'admin_1',
        actorEmail: 'admin@gmail.com',
        verifiedApplicantEmail: 'user@gmail.com',
        verifiedApplicantDisplayName: 'User',
        serverTimestamp: () => 'TS',
        deleteField: () => 'DEL',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'invalid-argument'
  );

  // Legacy VIEWER invitations cannot be claimed
  assert.equal(
    canProviderClaimInvitation({ status: 'PENDING', role: 'VIEWER', email: 'v@gmail.com' }, 'google.com'),
    false
  );
});
