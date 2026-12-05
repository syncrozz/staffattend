import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  canActorActivateSession,
  canActorManageSession,
  isDepartmentSelectionAllowedForManager,
  normalizeManagedDepartments
} from '../src/utils/departmentManager.ts';
import {
  canDepartmentManagerActivateEvent,
  canDepartmentManagerManageEvent,
  isDepartmentSelectionAllowedForManager as isBackendDeptSelectionAllowed,
  normalizeManagedDepartments as normalizeBackendManagedDepartments
} from '../functions/src/departmentManager.js';
import {
  canProviderClaimInvitation,
  partitionInvitationsForClaim,
  resolveRequiredProvider
} from '../functions/src/memberInvitations.js';

const institutionSettingsSource = fs.readFileSync('src/components/InstitutionSettingsView.tsx', 'utf8');
const eventManagementSource = fs.readFileSync('src/components/EventManagementView.tsx', 'utf8');
const rulesSource = fs.readFileSync('firestore.rules', 'utf8');
const blueprintSource = fs.readFileSync('firebase-blueprint.json', 'utf8');
const functionsSource = fs.readFileSync('functions/src/index.js', 'utf8');
const institutionContextSource = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');

test('normalizeManagedDepartments trims, deduplicates, and filters invalid values across frontend and backend', () => {
  const input = ['  Akademik ', '', 'Hal Ehwal Pelajar', 'Akademik', null, 42, '   ', 'Pengurusan'];
  assert.deepEqual(normalizeManagedDepartments(input), ['Akademik', 'Hal Ehwal Pelajar', 'Pengurusan']);
  assert.deepEqual(normalizeBackendManagedDepartments(input), ['Akademik', 'Hal Ehwal Pelajar', 'Pengurusan']);
  assert.deepEqual(normalizeManagedDepartments(null), []);
  assert.deepEqual(normalizeBackendManagedDepartments('Akademik'), []);
});

test('isDepartmentSelectionAllowedForManager blocks all-department (null), empty, and out-of-scope selections', () => {
  const managed = ['Akademik', 'Hal Ehwal Pelajar'];

  assert.equal(isDepartmentSelectionAllowedForManager(managed, ['Akademik']), true);
  assert.equal(isDepartmentSelectionAllowedForManager(managed, ['Akademik', 'Hal Ehwal Pelajar']), true);
  assert.equal(isDepartmentSelectionAllowedForManager(managed, null), false);
  assert.equal(isDepartmentSelectionAllowedForManager(managed, []), false);
  assert.equal(isDepartmentSelectionAllowedForManager(managed, ['Kewangan']), false);
  assert.equal(isDepartmentSelectionAllowedForManager(managed, ['Akademik', 'Kewangan']), false);
  assert.equal(isDepartmentSelectionAllowedForManager([], ['Akademik']), false);

  assert.equal(isBackendDeptSelectionAllowed(managed, ['Akademik']), true);
  assert.equal(isBackendDeptSelectionAllowed(managed, null), false);
  assert.equal(isBackendDeptSelectionAllowed(managed, ['Akademik', 'Kewangan']), false);
});

test('canActorManageSession & canDepartmentManagerManageEvent enforce owner and department boundaries', () => {
  const managerUid = 'uid_mgr_001';
  const otherUid = 'uid_mgr_002';
  const managed = ['Akademik', 'Unit IT'];

  const ownDeptSession = {
    ownerUid: managerUid,
    createdByUid: managerUid,
    targetDepartments: ['Akademik']
  };
  const legacyCreatedBySession = {
    createdByUid: managerUid,
    targetDepartments: ['Unit IT']
  };
  const otherOwnerSession = {
    ownerUid: otherUid,
    createdByUid: otherUid,
    targetDepartments: ['Akademik']
  };
  const allDeptSession = {
    ownerUid: managerUid,
    createdByUid: managerUid,
    targetDepartments: null
  };
  const outsideDeptSession = {
    ownerUid: managerUid,
    createdByUid: managerUid,
    targetDepartments: ['Akademik', 'Kewangan']
  };

  // INSTITUTION_ADMIN can manage any session
  assert.equal(
    canActorManageSession({ role: 'INSTITUTION_ADMIN', actorUid: otherUid, event: allDeptSession }),
    true
  );

  // OPERATOR and VIEWER cannot manage sessions
  assert.equal(
    canActorManageSession({ role: 'OPERATOR', actorUid: managerUid, event: ownDeptSession }),
    false
  );
  assert.equal(
    canActorManageSession({ role: 'VIEWER', actorUid: managerUid, event: ownDeptSession }),
    false
  );

  // DEPARTMENT_MANAGER can manage only owned sessions strictly inside managedDepartments
  assert.equal(
    canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: managerUid,
      managedDepartments: managed,
      event: ownDeptSession
    }),
    true
  );
  assert.equal(
    canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: managerUid,
      managedDepartments: managed,
      event: legacyCreatedBySession
    }),
    true
  );
  assert.equal(
    canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: managerUid,
      managedDepartments: managed,
      event: otherOwnerSession
    }),
    false
  );
  assert.equal(
    canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: managerUid,
      managedDepartments: managed,
      event: allDeptSession
    }),
    false
  );
  assert.equal(
    canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: managerUid,
      managedDepartments: managed,
      event: outsideDeptSession
    }),
    false
  );

  // Backend helper parity
  assert.equal(
    canDepartmentManagerManageEvent({ actorUid: managerUid, managedDepartments: managed, eventData: ownDeptSession }),
    true
  );
  assert.equal(
    canDepartmentManagerManageEvent({ actorUid: managerUid, managedDepartments: managed, eventData: otherOwnerSession }),
    false
  );
  assert.equal(
    canDepartmentManagerManageEvent({ actorUid: managerUid, managedDepartments: managed, eventData: outsideDeptSession }),
    false
  );

  assert.equal(
    canActorActivateSession({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: managed,
      event: otherOwnerSession
    }),
    true
  );
  assert.equal(
    canActorActivateSession({
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: managed,
      event: outsideDeptSession
    }),
    false
  );
  assert.equal(
    canDepartmentManagerActivateEvent({
      managedDepartments: managed,
      eventData: otherOwnerSession
    }),
    true
  );
  assert.equal(
    canDepartmentManagerActivateEvent({
      managedDepartments: managed,
      eventData: outsideDeptSession
    }),
    false
  );
});

test('DEPARTMENT_MANAGER invitations work with Google and Microsoft 365 accounts', () => {
  const invite = {
    id: 'dept_mgr_invite',
    status: 'PENDING',
    email: 'ketua.jabatan@mara.gov.my',
    role: 'DEPARTMENT_MANAGER',
    managedDepartments: ['Akademik']
  };

  assert.equal(resolveRequiredProvider(invite), 'ANY_APPROVED');
  assert.equal(canProviderClaimInvitation(invite, 'microsoft.com'), true);
  assert.equal(canProviderClaimInvitation(invite, 'google.com'), true);

  const msClaim = partitionInvitationsForClaim([invite], 'Ketua.Jabatan@mara.gov.my', 'microsoft.com');
  assert.deepEqual(msClaim.claimable.map((item) => item.id), ['dept_mgr_invite']);
  assert.equal(msClaim.skippedGoogleOnlyAdmin.length, 0);
});

test('InstitutionSettingsView exposes DEPARTMENT_MANAGER option with department scope selector and excludes INSTITUTION_ADMIN', () => {
  assert.match(institutionSettingsSource, /<option value="DEPARTMENT_MANAGER">/);
  assert.match(institutionSettingsSource, /id="institution-member-departments-box"/);
  assert.match(institutionSettingsSource, /institution-member-edit-btn-\$\{m\.uid\}/);
  assert.match(institutionSettingsSource, /managedDepartments: normalizeManagedDepartments\(member\.managedDepartments\)/);
  assert.match(institutionSettingsSource, /assignInstitutionMember\(\{/);
  assert.match(institutionSettingsSource, /\? 'Save Member Access'/);
  assert.match(institutionSettingsSource, /Managed Departments \*/);
  assert.doesNotMatch(institutionSettingsSource, /<option value="INSTITUTION_ADMIN">/);
});

test('Institution Admin member assignment protects self and clears stale manager scope when role changes', () => {
  assert.match(
    functionsSource,
    /normalizeAuthEmail\(actorAuth\.email\)\s*===\s*email[\s\S]*permission-denied[\s\S]*createOrActivateAppointment/
  );
  const assignmentStart = functionsSource.indexOf('async function createOrActivateAppointment(');
  const assignmentEnd = functionsSource.indexOf('export const createInstitutionInvitation', assignmentStart);
  const assignmentSource = functionsSource.slice(assignmentStart, assignmentEnd);
  assert.ok(assignmentStart >= 0 && assignmentEnd > assignmentStart);
  assert.match(assignmentSource, /transaction\.set\(memberRef,[\s\S]*role === 'DEPARTMENT_MANAGER'[\s\S]*managedDepartments: normalizedDepartments/);
  assert.match(assignmentSource, /transaction\.set\(membershipRef,[\s\S]*role === 'DEPARTMENT_MANAGER'[\s\S]*managedDepartments: normalizedDepartments/);
  assert.match(assignmentSource, /role === 'DEPARTMENT_MANAGER' && normalizedDepartments\?\.length[\s\S]*managedDepartments: FieldValue\.delete\(\)/);
});

test('EventManagementView allows DEPARTMENT_MANAGER to create department-scoped sessions without "Semua Bahagian"', () => {
  assert.match(eventManagementSource, /isDepartmentManager\?: boolean/);
  assert.match(eventManagementSource, /\{isInstitutionAdmin && \([\s\S]*?All Departments/);
  assert.match(eventManagementSource, /canActorManageSession/);
});

test('Firestore rules, blueprint, Cloud Functions, and InstitutionContext enforce DEPARTMENT_MANAGER boundaries', () => {
  const blueprint = JSON.parse(blueprintSource);
  assert.ok(blueprint.entities.UserMembership.properties.role.enum.includes('DEPARTMENT_MANAGER'));
  assert.ok(blueprint.entities.InstitutionMember.properties.role.enum.includes('DEPARTMENT_MANAGER'));
  assert.ok(blueprint.entities.UserMembership.properties.managedDepartments);
  assert.ok(blueprint.entities.InstitutionMember.properties.managedDepartments);

  // Admin stays exclusively INSTITUTION_ADMIN; DEPARTMENT_MANAGER can operate/view & rename own dept events
  assert.match(rulesSource, /function isInstitutionAdmin\(institutionId\) \{\s*return hasInstitutionRole\(institutionId, \['INSTITUTION_ADMIN'\]\);/);
  assert.match(rulesSource, /function isInstitutionOperator\(institutionId\) \{\s*return hasInstitutionRole\(institutionId, \['INSTITUTION_ADMIN', 'DEPARTMENT_MANAGER', 'OPERATOR'\]\);/);
  assert.match(rulesSource, /function isDepartmentManagerEventOwner\(institutionId\)/);
  assert.match(rulesSource, /\(isInstitutionAdmin\(institutionId\) \|\| isDepartmentManagerEventOwner\(institutionId\)\)/);

  // Cloud Functions validate managedDepartments and session actor boundaries
  assert.match(functionsSource, /normalizeRoleManagedDepartments/);
  assert.match(functionsSource, /requireSessionActor/);
  assert.match(functionsSource, /assertCanManageExistingEvent/);
  assert.match(functionsSource, /isDepartmentSelectionAllowedForManager/);

  // InstitutionContext exposes isDepartmentManager and managedDepartments
  assert.match(institutionContextSource, /isDepartmentManager:\s*boolean/);
  assert.match(institutionContextSource, /managedDepartments:\s*string\[\]/);

  // Department managers can activate or create-and-activate their own sessions independently
  assert.match(eventManagementSource, /id="event-create-and-activate-btn"/);
  assert.doesNotMatch(functionsSource, /Close active session "/);
});

