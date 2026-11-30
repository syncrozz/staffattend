import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeRevokeInstitutionMemberTransaction,
  validateRevokeMemberPayload
} from './memberSecurity.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const SERVER_TS = { __serverTimestamp: true };

function createMockDb(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs).map(([k, v]) => [k, structuredClone(v)]));
  return {
    store,
    doc(path) {
      return { path, id: path.split('/').pop() };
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
        update(ref, patch) {
          const existing = staging.get(ref.path);
          if (!existing) throw new Error(`Missing doc: ${ref.path}`);
          staging.set(ref.path, { ...existing, ...patch });
        }
      };
      const result = await callback(tx);
      store.clear();
      for (const [k, v] of staging.entries()) store.set(k, v);
      return result;
    }
  };
}

test('validateRevokeMemberPayload rejects malformed institutionId or uid', () => {
  assert.deepEqual(
    validateRevokeMemberPayload({ institutionId: 'kpmbp', uid: 'uid_op_1' }, MockHttpsError),
    { institutionId: 'kpmbp', targetUid: 'uid_op_1' }
  );
  assert.throws(
    () => validateRevokeMemberPayload({ institutionId: '../bad', uid: 'uid_op_1' }, MockHttpsError),
    (err) => err.code === 'invalid-argument'
  );
  assert.throws(
    () => validateRevokeMemberPayload({ institutionId: 'kpmbp', uid: '' }, MockHttpsError),
    (err) => err.code === 'invalid-argument'
  );
});

test('executeRevokeInstitutionMemberTransaction atomically revokes both member and user membership summary', async () => {
  const db = createMockDb({
    'institutions/kpmbp': { id: 'kpmbp', status: 'ACTIVE' },
    'institutions/kpmbp/members/uid_mgr_1': {
      uid: 'uid_mgr_1',
      institutionId: 'kpmbp',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE'
    },
    'users/uid_mgr_1/memberships/kpmbp': {
      uid: 'uid_mgr_1',
      institutionId: 'kpmbp',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE'
    }
  });

  const result = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_mgr_1',
    actorUid: 'uid_admin_1',
    isPlatformOwner: false,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.status, 'REVOKED');
  assert.equal(result.role, 'DEPARTMENT_MANAGER');
  assert.equal(db.store.get('institutions/kpmbp/members/uid_mgr_1').status, 'REVOKED');
  assert.equal(db.store.get('institutions/kpmbp/members/uid_mgr_1').assignedByUid, 'uid_admin_1');
  assert.equal(db.store.get('users/uid_mgr_1/memberships/kpmbp').status, 'REVOKED');
});

test('executeRevokeInstitutionMemberTransaction blocks Institution Admin from revoking INSTITUTION_ADMIN, self, or suspended institution members', async () => {
  const db = createMockDb({
    'institutions/kpmbp': { id: 'kpmbp', status: 'ACTIVE' },
    'institutions/kpm_susp': { id: 'kpm_susp', status: 'SUSPENDED' },
    'institutions/kpmbp/members/uid_admin_2': {
      uid: 'uid_admin_2',
      institutionId: 'kpmbp',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    'institutions/kpm_susp/members/uid_op_1': {
      uid: 'uid_op_1',
      institutionId: 'kpm_susp',
      role: 'OPERATOR',
      status: 'ACTIVE'
    }
  });

  // Institution Admin cannot revoke another INSTITUTION_ADMIN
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

  // Self-revocation blocked for non-owner
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'kpmbp',
        targetUid: 'uid_admin_1',
        actorUid: 'uid_admin_1',
        isPlatformOwner: false,
        serverTimestamp: () => SERVER_TS,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // Suspended institution blocks Institution Admin revocation
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'kpm_susp',
        targetUid: 'uid_op_1',
        actorUid: 'uid_admin_susp',
        isPlatformOwner: false,
        serverTimestamp: () => SERVER_TS,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // Platform Owner can revoke INSTITUTION_ADMIN
  const ownerRevoke = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'kpmbp',
    targetUid: 'uid_admin_2',
    actorUid: 'uid_owner_1',
    isPlatformOwner: true,
    serverTimestamp: () => SERVER_TS,
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(ownerRevoke.status, 'REVOKED');
  assert.equal(db.store.get('institutions/kpmbp/members/uid_admin_2').status, 'REVOKED');
});
