import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeRevokeInstitutionMemberTransaction,
  validateRevokeInstitutionMemberPayload
} from './memberRevocation.js';
import { invitationDocumentId } from './memberInvitations.js';
import { evaluateInstitutionAdminAccess } from './institutionAdminAuth.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const SERVER_TS = { __serverTimestamp: true };

function createTransactionalMockDb(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs).map(([k, v]) => [k, structuredClone(v)]));

  const makeRef = (path) => ({
    path,
    id: path.split('/').pop()
  });

  return {
    store,
    doc(path) {
      return makeRef(path);
    },
    async runTransaction(callback) {
      const staging = new Map(Array.from(store.entries()).map(([k, v]) => [k, structuredClone(v)]));
      const tx = {
        async get(ref) {
          const val = staging.get(ref.path);
          return {
            id: ref.id,
            exists: val !== undefined,
            data: () => (val !== undefined ? structuredClone(val) : undefined),
            ref
          };
        },
        set(ref, data) {
          staging.set(ref.path, structuredClone(data));
        },
        update(ref, patch) {
          const existing = staging.get(ref.path);
          if (!existing) throw new Error(`Missing doc for update: ${ref.path}`);
          staging.set(ref.path, { ...existing, ...structuredClone(patch) });
        }
      };

      const result = await callback(tx);
      store.clear();
      for (const [k, v] of staging.entries()) store.set(k, v);
      return result;
    }
  };
}

test('validateRevokeInstitutionMemberPayload validates institutionId and target uid cleanly', () => {
  assert.deepEqual(
    validateRevokeInstitutionMemberPayload({ institutionId: ' kpmbp ', uid: ' uid_op_1 ' }, MockHttpsError),
    { institutionId: 'kpmbp', targetUid: 'uid_op_1' }
  );

  assert.deepEqual(
    validateRevokeInstitutionMemberPayload({ institutionId: 'kpmbp', targetUid: 'uid_op_2' }, MockHttpsError),
    { institutionId: 'kpmbp', targetUid: 'uid_op_2' }
  );

  assert.throws(
    () => validateRevokeInstitutionMemberPayload({ institutionId: 'bad/id', uid: 'uid_1' }, MockHttpsError),
    (err) => err.code === 'invalid-argument'
  );
  assert.throws(
    () => validateRevokeInstitutionMemberPayload({ institutionId: 'kpmbp', uid: '' }, MockHttpsError),
    (err) => err.code === 'invalid-argument'
  );
});

test('Institution Admin atomically revokes OPERATOR/DEPARTMENT_MANAGER across member and user membership docs', async () => {
  const db = createTransactionalMockDb({
    'institutions/kpmbp': {
      id: 'kpmbp',
      name: 'Kolej Profesional MARA Bandar Penawar',
      code: 'KPMBP',
      status: 'ACTIVE'
    },
    'institutions/kpmbp/members/uid_dept_mgr': {
      uid: 'uid_dept_mgr',
      institutionId: 'kpmbp',
      email: 'ketua.akademik@gmail.com',
      displayName: 'Ketua Akademik',
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      status: 'ACTIVE',
      assignedByUid: 'uid_admin_1'
    },
    'users/uid_dept_mgr/memberships/kpmbp': {
      uid: 'uid_dept_mgr',
      institutionId: 'kpmbp',
      institutionName: 'Kolej Profesional MARA Bandar Penawar',
      institutionCode: 'KPMBP',
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: ['Akademik'],
      status: 'ACTIVE'
    }
  });

  const result = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_dept_mgr',
    actorUid: 'uid_admin_1',
    isPlatformOwner: false,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.status, 'REVOKED');
  assert.equal(result.alreadyRevoked, false);
  assert.equal(result.role, 'DEPARTMENT_MANAGER');

  const memberDoc = db.store.get('institutions/kpmbp/members/uid_dept_mgr');
  const summaryDoc = db.store.get('users/uid_dept_mgr/memberships/kpmbp');
  assert.equal(memberDoc.status, 'REVOKED');
  assert.equal(memberDoc.assignedByUid, 'uid_admin_1');
  assert.deepEqual(memberDoc.updatedAt, SERVER_TS);
  assert.equal(summaryDoc.status, 'REVOKED');
  assert.deepEqual(summaryDoc.updatedAt, SERVER_TS);

  // Repeat revocation is safely idempotent
  const repeat = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_dept_mgr',
    actorUid: 'uid_admin_1',
    isPlatformOwner: false,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(repeat.status, 'REVOKED');
  assert.equal(repeat.alreadyRevoked, true);
});

test('Revocation backfills missing user membership summary as REVOKED to prevent split-brain', async () => {
  const db = createTransactionalMockDb({
    'institutions/kpmbp': {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE'
    },
    'institutions/kpmbp/members/uid_op': {
      uid: 'uid_op',
      institutionId: 'kpmbp',
      email: 'op@gmail.com',
      displayName: 'Operator',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: 'uid_admin_1'
    }
  });

  const result = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_op',
    actorUid: 'uid_admin_1',
    isPlatformOwner: false,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.status, 'REVOKED');
  assert.equal(db.store.get('institutions/kpmbp/members/uid_op').status, 'REVOKED');
  const summaryDoc = db.store.get('users/uid_op/memberships/kpmbp');
  assert.equal(summaryDoc.status, 'REVOKED');
  assert.equal(summaryDoc.role, 'OPERATOR');
  assert.equal(summaryDoc.institutionCode, 'KPMBP');
});

test('Self-revocation, Institution Admin revoking INSTITUTION_ADMIN, and suspended-institution admin revocation are strictly denied', async () => {
  const db = createTransactionalMockDb({
    'institutions/kpmbp': { id: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' },
    'institutions/suspended_inst': { id: 'suspended_inst', name: 'Suspended', code: 'SUSP', status: 'SUSPENDED' },
    'institutions/kpmbp/members/uid_admin_2': {
      uid: 'uid_admin_2',
      institutionId: 'kpmbp',
      email: 'admin2@gmail.com',
      displayName: 'Admin 2',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: 'uid_owner_1'
    },
    'users/uid_admin_2/memberships/kpmbp': {
      uid: 'uid_admin_2',
      institutionId: 'kpmbp',
      institutionName: 'KPMBP',
      institutionCode: 'KPMBP',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    'institutions/suspended_inst/members/uid_op_susp': {
      uid: 'uid_op_susp',
      institutionId: 'suspended_inst',
      email: 'op.susp@gmail.com',
      displayName: 'Op Susp',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: 'uid_admin_susp'
    }
  });

  // Self-revocation blocked
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'kpmbp',
        targetUid: 'uid_admin_1',
        actorUid: 'uid_admin_1',
        isPlatformOwner: true,
        serverTimestamp: () => SERVER_TS,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // Institution Admin CANNOT revoke another INSTITUTION_ADMIN
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'kpmbp',
        targetUid: 'uid_admin_2',
        actorUid: 'uid_admin_1',
        isPlatformOwner: false,
        serverTimestamp: () => SERVER_TS,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );
  assert.equal(db.store.get('institutions/kpmbp/members/uid_admin_2').status, 'ACTIVE');
  assert.equal(db.store.get('users/uid_admin_2/memberships/kpmbp').status, 'ACTIVE');

  // Non-owner Institution Admin CANNOT revoke members in a SUSPENDED institution
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'suspended_inst',
        targetUid: 'uid_op_susp',
        actorUid: 'uid_admin_susp',
        isPlatformOwner: false,
        serverTimestamp: () => SERVER_TS,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );
  assert.equal(db.store.get('institutions/suspended_inst/members/uid_op_susp').status, 'ACTIVE');

  // Platform Owner governance CAN revoke a member even in a SUSPENDED institution
  const ownerSuspResult = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'suspended_inst',
    targetUid: 'uid_op_susp',
    actorUid: 'uid_owner_1',
    isPlatformOwner: true,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(ownerSuspResult.status, 'REVOKED');
  assert.equal(db.store.get('institutions/suspended_inst/members/uid_op_susp').status, 'REVOKED');
});

test('Platform Owner revoking an appointed INSTITUTION_ADMIN atomically revokes membership, summary, and appointment to block reconciliation resurrection', async () => {
  const adminEmail = 'appointed.admin@gmail.com';
  const appointmentId = invitationDocumentId('kpmbp', adminEmail);
  const db = createTransactionalMockDb({
    'institutions/kpmbp': { id: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' },
    'institutions/kpmbp/members/uid_appointed_admin': {
      uid: 'uid_appointed_admin',
      institutionId: 'kpmbp',
      email: adminEmail,
      displayName: 'Appointed Admin',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: 'uid_owner_1'
    },
    'users/uid_appointed_admin/memberships/kpmbp': {
      uid: 'uid_appointed_admin',
      institutionId: 'kpmbp',
      institutionName: 'KPMBP',
      institutionCode: 'KPMBP',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    [`institutionInvitations/${appointmentId}`]: {
      id: appointmentId,
      institutionId: 'kpmbp',
      email: adminEmail,
      role: 'INSTITUTION_ADMIN',
      status: 'ACCEPTED',
      acceptedUid: 'uid_appointed_admin',
      requiredProvider: 'google.com'
    }
  });

  const result = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_appointed_admin',
    actorUid: 'uid_owner_1',
    isPlatformOwner: true,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.status, 'REVOKED');
  assert.equal(result.appointmentRevoked, true);
  assert.equal(db.store.get('institutions/kpmbp/members/uid_appointed_admin').status, 'REVOKED');
  assert.equal(db.store.get('users/uid_appointed_admin/memberships/kpmbp').status, 'REVOKED');
  assert.equal(db.store.get(`institutionInvitations/${appointmentId}`).status, 'REVOKED');
  assert.equal(db.store.get(`institutionInvitations/${appointmentId}`).revokedByUid, 'uid_owner_1');

  // Verify admin auth evaluation denies access after revocation (no resurrection)
  const postRevokeEval = evaluateInstitutionAdminAccess({
    uid: 'uid_appointed_admin',
    institutionId: 'kpmbp',
    institutionData: db.store.get('institutions/kpmbp'),
    memberData: db.store.get('institutions/kpmbp/members/uid_appointed_admin'),
    userMembershipData: db.store.get('users/uid_appointed_admin/memberships/kpmbp'),
    appointmentData: db.store.get(`institutionInvitations/${appointmentId}`),
    userRecord: {
      uid: 'uid_appointed_admin',
      email: adminEmail,
      emailVerified: true,
      disabled: false,
      providerData: [{ providerId: 'google.com', email: adminEmail }]
    },
    signInProvider: 'google.com'
  });
  assert.equal(postRevokeEval.allowed, false);
  assert.equal(postRevokeEval.reason, 'APPOINTMENT_REVOKED');
});
