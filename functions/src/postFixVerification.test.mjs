import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertSignedInRequest,
  isVerifiedPlatformOwnerRecord
} from './authGuard.js';
import { evaluateInstitutionAdminAccess } from './institutionAdminAuth.js';
import {
  validateListAccessRequestsPayload,
  filterAndSummarizeAccessRequests
} from './accessRequests.js';
import {
  validateRevokeInstitutionMemberPayload,
  executeRevokeInstitutionMemberTransaction
} from './memberRevocation.js';
import { invitationDocumentId } from './memberInvitations.js';
import {
  validateAttendanceReportRequest,
  authorizeAttendanceReportActor,
  executeAuthorizedAttendanceReport
} from './attendanceReports.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function makeVerifiedUser(uid, email, providerId = 'google.com') {
  return {
    uid,
    email,
    emailVerified: true,
    disabled: false,
    providerData: [{ providerId, email }]
  };
}

function createInMemoryFirestore(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs).map(([k, v]) => [k, structuredClone(v)]));

  function docRef(docPath) {
    return {
      path: docPath,
      id: docPath.split('/').pop(),
      async get() {
        const value = store.get(docPath);
        return {
          id: docPath.split('/').pop(),
          exists: value !== undefined,
          data: () => (value === undefined ? undefined : structuredClone(value))
        };
      }
    };
  }

  function collectionRef(collectionPath, filters = []) {
    return {
      where(field, op, value) {
        return collectionRef(collectionPath, [...filters, { field, op, value }]);
      },
      async get() {
        const prefix = `${collectionPath}/`;
        const docs = [];
        for (const [docPath, data] of store.entries()) {
          if (!docPath.startsWith(prefix)) continue;
          const rest = docPath.slice(prefix.length);
          if (rest.includes('/')) continue;
          const matches = filters.every(({ field, op, value }) => {
            if (op === '==') return data?.[field] === value;
            if (op === 'in') return Array.isArray(value) && value.includes(data?.[field]);
            return false;
          });
          if (matches) {
            docs.push({
              id: rest,
              ref: docRef(docPath),
              data: () => structuredClone(data)
            });
          }
        }
        return { empty: docs.length === 0, docs };
      }
    };
  }

  return {
    store,
    doc: docRef,
    collection: (collectionPath) => collectionRef(collectionPath),
    async runTransaction(fn) {
      const stagedWrites = [];
      const tx = {
        async get(refOrQuery) {
          return refOrQuery.get();
        },
        set(ref, payload, opts) {
          stagedWrites.push({ type: 'set', path: ref.path, payload, opts });
        },
        update(ref, patch) {
          stagedWrites.push({ type: 'update', path: ref.path, patch });
        }
      };
      const result = await fn(tx);
      for (const write of stagedWrites) {
        if (write.type === 'set') {
          const prev = write.opts?.merge ? store.get(write.path) || {} : {};
          store.set(write.path, { ...prev, ...structuredClone(write.payload) });
        } else if (write.type === 'update') {
          const prev = store.get(write.path) || {};
          store.set(write.path, { ...prev, ...structuredClone(write.patch) });
        }
      }
      return result;
    }
  };
}

// ============================================================================
// 1. CLOUD RUN INVOKER & AUTH-FIRST ORDERING INVARIANTS
// ============================================================================

test('SES v4.4 static audit: all three Gen2 onCall functions enforce public invoker + mandatory auth + authorization before data access', () => {
  const indexSource = fs.readFileSync(path.resolve('functions/src/index.js'), 'utf8');
  assert.doesNotMatch(indexSource, /onRequest\(/);

  // 1) listInstitutionAccessRequests
  const listMatch = indexSource.match(
    /export const listInstitutionAccessRequests = onCall\(\{ region: REGION, invoker: 'public' \}, async \(request\) => \{([\s\S]*?)\n\}\);/
  );
  assert.ok(listMatch, 'listInstitutionAccessRequests must declare onCall({ region: REGION, invoker: "public" })');
  const listBody = listMatch[1];
  const listAuthIdx = listBody.indexOf('requireSignedIn(request)');
  const listAdminIdx = listBody.indexOf('requireInstitutionMemberAdmin(');
  const listQueryIdx = listBody.indexOf(".collection('institutionAccessRequests')");
  assert.ok(listAuthIdx >= 0 && listAdminIdx > listAuthIdx && listQueryIdx > listAdminIdx);

  // 2) revokeInstitutionMember
  const revokeMatch = indexSource.match(
    /export const revokeInstitutionMember = onCall\(\{ region: REGION, invoker: 'public' \}, async \(request\) => \{([\s\S]*?)\n\}\);/
  );
  assert.ok(revokeMatch, 'revokeInstitutionMember must declare onCall({ region: REGION, invoker: "public" })');
  const revokeBody = revokeMatch[1];
  const revokeAuthIdx = revokeBody.indexOf('requireSignedIn(request)');
  const revokeAdminIdx = revokeBody.indexOf('requireInstitutionMemberAdmin(');
  const revokeTxIdx = revokeBody.indexOf('executeRevokeInstitutionMemberTransaction(');
  assert.ok(revokeAuthIdx >= 0 && revokeAdminIdx > revokeAuthIdx && revokeTxIdx > revokeAdminIdx);

  // 3) getAuthorizedAttendanceReport
  const reportMatch = indexSource.match(
    /export const getAuthorizedAttendanceReport = onCall\(\{ region: REGION, invoker: 'public' \}, async \(request\) => \{([\s\S]*?)\n\}\);/
  );
  assert.ok(reportMatch, 'getAuthorizedAttendanceReport must declare onCall({ region: REGION, invoker: "public" })');
  const reportBody = reportMatch[1];
  const reportAuthIdx = reportBody.indexOf('requireSignedIn(request)');
  const reportAuthorizeIdx = reportBody.indexOf('authorizeAttendanceReportActor(');
  const reportExecIdx = reportBody.indexOf('executeAuthorizedAttendanceReport(');
  assert.ok(reportAuthIdx >= 0 && reportAuthorizeIdx > reportAuthIdx && reportExecIdx > reportAuthorizeIdx);
});

// ============================================================================
// 2. INDEPENDENT REGRESSION SUITE: listInstitutionAccessRequests
// ============================================================================

test('listInstitutionAccessRequests: enforces UNAUTHENTICATED for missing/unverified/unsupported callers', () => {
  assert.throws(
    () => assertSignedInRequest({ auth: null }, MockHttpsError),
    (err) => err instanceof MockHttpsError && err.code === 'unauthenticated'
  );
  assert.throws(
    () =>
      assertSignedInRequest(
        {
          auth: {
            uid: 'uid_unverified',
            token: {
              email: 'admin@inst.edu.my',
              email_verified: false,
              firebase: { sign_in_provider: 'google.com' }
            }
          }
        },
        MockHttpsError
      ),
    (err) => err instanceof MockHttpsError && err.code === 'unauthenticated'
  );
  assert.throws(
    () =>
      assertSignedInRequest(
        {
          auth: {
            uid: 'uid_pwd',
            token: {
              email: 'admin@inst.edu.my',
              email_verified: true,
              firebase: { sign_in_provider: 'password' }
            }
          }
        },
        MockHttpsError
      ),
    (err) => err instanceof MockHttpsError && err.code === 'unauthenticated'
  );
});

test('listInstitutionAccessRequests: allows valid Institution Admin and Platform Owner; denies unauthorized roles, cross-institution, and suspended institutions', () => {
  const activeInst = { id: 'inst_a', status: 'ACTIVE', name: 'Institusi A', code: 'INSTA' };
  const suspendedInst = { id: 'inst_a', status: 'SUSPENDED', name: 'Institusi A', code: 'INSTA' };
  const adminUser = makeVerifiedUser('uid_admin_a', 'admin.a@inst.edu.my');

  // Valid authenticated Institution Admin on active institution
  const validAdminEval = evaluateInstitutionAdminAccess({
    uid: 'uid_admin_a',
    institutionId: 'inst_a',
    institutionData: activeInst,
    memberData: {
      uid: 'uid_admin_a',
      institutionId: 'inst_a',
      email: 'admin.a@inst.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: null,
    appointmentData: null,
    userRecord: adminUser,
    signInProvider: 'google.com'
  });
  assert.equal(validAdminEval.allowed, true);

  // Unauthorized roles: OPERATOR, DEPARTMENT_MANAGER, VIEWER, and REVOKED admin
  for (const role of ['OPERATOR', 'DEPARTMENT_MANAGER', 'VIEWER']) {
    const res = evaluateInstitutionAdminAccess({
      uid: 'uid_role_user',
      institutionId: 'inst_a',
      institutionData: activeInst,
      memberData: {
        uid: 'uid_role_user',
        institutionId: 'inst_a',
        email: 'user@inst.edu.my',
        role,
        status: 'ACTIVE'
      },
      userMembershipData: null,
      appointmentData: null,
      userRecord: makeVerifiedUser('uid_role_user', 'user@inst.edu.my'),
      signInProvider: 'google.com'
    });
    assert.equal(res.allowed, false, `Role ${role} must be denied`);
  }

  // Cross-institution access: Admin of Inst B has no member doc in Inst A
  const crossInstEval = evaluateInstitutionAdminAccess({
    uid: 'uid_admin_b',
    institutionId: 'inst_a',
    institutionData: activeInst,
    memberData: null,
    userMembershipData: null,
    appointmentData: null,
    userRecord: makeVerifiedUser('uid_admin_b', 'admin.b@inst.edu.my'),
    signInProvider: 'google.com'
  });
  assert.equal(crossInstEval.allowed, false);

  // Suspended institution denied for Institution Admin
  const suspendedEval = evaluateInstitutionAdminAccess({
    uid: 'uid_admin_a',
    institutionId: 'inst_a',
    institutionData: suspendedInst,
    memberData: {
      uid: 'uid_admin_a',
      institutionId: 'inst_a',
      email: 'admin.a@inst.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: null,
    appointmentData: null,
    userRecord: adminUser,
    signInProvider: 'google.com'
  });
  assert.equal(suspendedEval.allowed, false);
  assert.equal(suspendedEval.reason, 'INSTITUTION_INACTIVE');

  // Platform Owner verified governance access
  const ownerOk = isVerifiedPlatformOwnerRecord({
    uid: 'uid_owner',
    tokenEmail: 'khaikerr@gmail.com',
    signInProvider: 'google.com',
    userRecord: makeVerifiedUser('uid_owner', 'khaikerr@gmail.com', 'google.com'),
    ownerSnapshotExists: true,
    ownerSnapshotData: {
      uid: 'uid_owner',
      email: 'khaikerr@gmail.com',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE'
    }
  });
  assert.equal(ownerOk, true);

  // Spoofed Platform Owner (non-allowlisted email) denied
  const fakeOwnerOk = isVerifiedPlatformOwnerRecord({
    uid: 'uid_fake_owner',
    tokenEmail: 'attacker@gmail.com',
    signInProvider: 'google.com',
    userRecord: makeVerifiedUser('uid_fake_owner', 'attacker@gmail.com', 'google.com'),
    ownerSnapshotExists: true,
    ownerSnapshotData: {
      uid: 'uid_fake_owner',
      email: 'attacker@gmail.com',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE'
    }
  });
  assert.equal(fakeOwnerOk, false);
});

test('listInstitutionAccessRequests: handles empty collection and PENDING/APPROVED/REJECTED statuses accurately', () => {
  const validated = validateListAccessRequestsPayload(
    { institutionId: 'inst_a', status: 'ALL' },
    MockHttpsError
  );
  assert.deepEqual(validated, { institutionId: 'inst_a', statusFilter: 'ALL' });

  // Empty request collection
  const emptyResult = filterAndSummarizeAccessRequests([], 'PENDING');
  assert.deepEqual(emptyResult.requests, []);
  assert.deepEqual(emptyResult.counts, { pending: 0, approved: 0, rejected: 0, total: 0 });

  // Existing PENDING, APPROVED, REJECTED requests
  const rawDocs = [
    {
      id: 'inst_a__u1',
      data: {
        requestId: 'inst_a__u1',
        institutionId: 'inst_a',
        institutionSlug: 'inst-a',
        userId: 'u1',
        userEmail: 'pending@inst.edu.my',
        userDisplayName: 'Pending User',
        status: 'PENDING',
        requestedAt: new Date('2026-11-29T09:00:00.000Z'),
        updatedAt: new Date('2026-11-29T09:00:00.000Z')
      }
    },
    {
      id: 'inst_a__u2',
      data: {
        requestId: 'inst_a__u2',
        institutionId: 'inst_a',
        institutionSlug: 'inst-a',
        userId: 'u2',
        userEmail: 'approved@inst.edu.my',
        userDisplayName: 'Approved User',
        status: 'APPROVED',
        assignedRole: 'OPERATOR',
        requestedAt: new Date('2026-11-29T10:00:00.000Z'),
        updatedAt: new Date('2026-11-29T10:05:00.000Z')
      }
    },
    {
      id: 'inst_a__u3',
      data: {
        requestId: 'inst_a__u3',
        institutionId: 'inst_a',
        institutionSlug: 'inst-a',
        userId: 'u3',
        userEmail: 'rejected@inst.edu.my',
        userDisplayName: 'Rejected User',
        status: 'REJECTED',
        rejectionNote: 'Bukan staf.',
        requestedAt: new Date('2026-11-29T11:00:00.000Z'),
        updatedAt: new Date('2026-11-29T11:05:00.000Z')
      }
    }
  ];

  const all = filterAndSummarizeAccessRequests(rawDocs, 'ALL');
  assert.deepEqual(all.counts, { pending: 1, approved: 1, rejected: 1, total: 3 });
  assert.deepEqual(
    all.requests.map((r) => r.requestId),
    ['inst_a__u3', 'inst_a__u2', 'inst_a__u1']
  );

  assert.equal(filterAndSummarizeAccessRequests(rawDocs, 'PENDING').requests.length, 1);
  assert.equal(filterAndSummarizeAccessRequests(rawDocs, 'APPROVED').requests.length, 1);
  assert.equal(filterAndSummarizeAccessRequests(rawDocs, 'REJECTED').requests.length, 1);
});

// ============================================================================
// 3. INDEPENDENT REGRESSION SUITE: revokeInstitutionMember
// ============================================================================

test('revokeInstitutionMember: validates payload, enforces RBAC/self-revocation, and revokes member & admin appointment atomically', async () => {
  assert.throws(
    () => validateRevokeInstitutionMemberPayload({ institutionId: '../bad', uid: 'u1' }, MockHttpsError),
    (err) => err instanceof MockHttpsError && err.code === 'invalid-argument'
  );

  const db = createInMemoryFirestore({
    'institutions/inst_a': {
      id: 'inst_a',
      name: 'Institusi A',
      code: 'INSTA',
      status: 'ACTIVE'
    },
    'institutions/inst_susp': {
      id: 'inst_susp',
      name: 'Institusi Digantung',
      code: 'SUSP',
      status: 'SUSPENDED'
    },
    'institutions/inst_susp/members/uid_susp_op': {
      uid: 'uid_susp_op',
      institutionId: 'inst_susp',
      email: 'op.susp@inst.edu.my',
      role: 'OPERATOR',
      status: 'ACTIVE'
    },
    'users/uid_susp_op/memberships/inst_susp': {
      uid: 'uid_susp_op',
      institutionId: 'inst_susp',
      role: 'OPERATOR',
      status: 'ACTIVE'
    },
    'institutions/inst_a/members/uid_op': {
      uid: 'uid_op',
      institutionId: 'inst_a',
      email: 'op@inst.edu.my',
      role: 'OPERATOR',
      status: 'ACTIVE'
    },
    'users/uid_op/memberships/inst_a': {
      uid: 'uid_op',
      institutionId: 'inst_a',
      role: 'OPERATOR',
      status: 'ACTIVE'
    },
    'institutions/inst_a/members/uid_admin_2': {
      uid: 'uid_admin_2',
      institutionId: 'inst_a',
      email: 'admin2@inst.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    'users/uid_admin_2/memberships/inst_a': {
      uid: 'uid_admin_2',
      institutionId: 'inst_a',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    [`institutionInvitations/${invitationDocumentId('inst_a', 'admin2@inst.edu.my')}`]: {
      institutionId: 'inst_a',
      email: 'admin2@inst.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACCEPTED',
      acceptedUid: 'uid_admin_2'
    }
  });

  // Self-revocation blocked with permission-denied
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'inst_a',
        targetUid: 'uid_admin_1',
        actorUid: 'uid_admin_1',
        isPlatformOwner: false,
        serverTimestamp: () => 'SERVER_TS',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
  );

  // Suspended institution revocation blocked for Institution Admin, allowed for Platform Owner
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'inst_susp',
        targetUid: 'uid_susp_op',
        actorUid: 'uid_admin_1',
        isPlatformOwner: false,
        serverTimestamp: () => 'SERVER_TS',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
  );
  const ownerSuspRevoke = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'inst_susp',
    targetUid: 'uid_susp_op',
    actorUid: 'uid_owner',
    isPlatformOwner: true,
    serverTimestamp: () => 'SERVER_TS',
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(ownerSuspRevoke.status, 'REVOKED');

  // Institution Admin cannot revoke another Institution Admin (Platform Owner only)
  await assert.rejects(
    () =>
      executeRevokeInstitutionMemberTransaction({
        db,
        institutionId: 'inst_a',
        targetUid: 'uid_admin_2',
        actorUid: 'uid_admin_1',
        isPlatformOwner: false,
        serverTimestamp: () => 'SERVER_TS',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
  );

  // Institution Admin revokes OPERATOR successfully
  const opRevoke = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'inst_a',
    targetUid: 'uid_op',
    actorUid: 'uid_admin_1',
    isPlatformOwner: false,
    serverTimestamp: () => 'SERVER_TS',
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(opRevoke.status, 'REVOKED');
  assert.equal(db.store.get('institutions/inst_a/members/uid_op').status, 'REVOKED');
  assert.equal(db.store.get('users/uid_op/memberships/inst_a').status, 'REVOKED');

  // Platform Owner revokes INSTITUTION_ADMIN and cascades revocation to accepted appointment
  const adminRevoke = await executeRevokeInstitutionMemberTransaction({
    db,
    institutionId: 'inst_a',
    targetUid: 'uid_admin_2',
    actorUid: 'uid_owner',
    isPlatformOwner: true,
    serverTimestamp: () => 'SERVER_TS',
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(adminRevoke.status, 'REVOKED');
  assert.equal(adminRevoke.appointmentRevoked, true);
  assert.equal(db.store.get('institutions/inst_a/members/uid_admin_2').status, 'REVOKED');
  assert.equal(
    db.store.get(`institutionInvitations/${invitationDocumentId('inst_a', 'admin2@inst.edu.my')}`).status,
    'REVOKED'
  );
});

// ============================================================================
// 4. INDEPENDENT REGRESSION SUITE: getAuthorizedAttendanceReport
// ============================================================================

test('getAuthorizedAttendanceReport: enforces role/tenant/status boundaries and handles empty collections cleanly', async () => {
  const activeInst = { id: 'inst_a', name: 'Institusi A', code: 'INSTA', status: 'ACTIVE' };
  const suspendedInst = { id: 'inst_a', name: 'Institusi A', code: 'INSTA', status: 'SUSPENDED' };

  // Unauthorized roles (OPERATOR, VIEWER, non-member, Platform Owner without institution membership) denied
  for (const role of ['OPERATOR', 'VIEWER']) {
    assert.throws(
      () =>
        authorizeAttendanceReportActor({
          uid: 'uid_unauth',
          institutionId: 'inst_a',
          institutionData: activeInst,
          memberData: {
            uid: 'uid_unauth',
            institutionId: 'inst_a',
            email: 'u@inst.edu.my',
            role,
            status: 'ACTIVE'
          },
          userMembershipData: null,
          appointmentData: null,
          userRecord: makeVerifiedUser('uid_unauth', 'u@inst.edu.my'),
          signInProvider: 'google.com',
          HttpsErrorCtor: MockHttpsError
        }),
      (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
    );
  }

  // Platform Owner without active institution membership is denied operational report access
  assert.throws(
    () =>
      authorizeAttendanceReportActor({
        uid: 'uid_owner',
        institutionId: 'inst_a',
        institutionData: activeInst,
        memberData: null,
        userMembershipData: null,
        appointmentData: null,
        userRecord: makeVerifiedUser('uid_owner', 'khaikerr@gmail.com'),
        signInProvider: 'google.com',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
  );

  // Suspended institution denied even for active Institution Admin
  assert.throws(
    () =>
      authorizeAttendanceReportActor({
        uid: 'uid_admin_a',
        institutionId: 'inst_a',
        institutionData: suspendedInst,
        memberData: {
          uid: 'uid_admin_a',
          institutionId: 'inst_a',
          email: 'admin.a@inst.edu.my',
          role: 'INSTITUTION_ADMIN',
          status: 'ACTIVE'
        },
        userMembershipData: null,
        appointmentData: null,
        userRecord: makeVerifiedUser('uid_admin_a', 'admin.a@inst.edu.my'),
        signInProvider: 'google.com',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err instanceof MockHttpsError && err.code === 'permission-denied'
  );

  // Valid Institution Admin executing report over empty collections succeeds with clean empty arrays
  const actor = authorizeAttendanceReportActor({
    uid: 'uid_admin_a',
    institutionId: 'inst_a',
    institutionData: activeInst,
    memberData: {
      uid: 'uid_admin_a',
      institutionId: 'inst_a',
      email: 'admin.a@inst.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: null,
    appointmentData: null,
    userRecord: makeVerifiedUser('uid_admin_a', 'admin.a@inst.edu.my'),
    signInProvider: 'google.com',
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(actor.role, 'INSTITUTION_ADMIN');

  const validatedReq = validateAttendanceReportRequest(
    { institutionId: 'inst_a', reportScope: 'MATRIX' },
    MockHttpsError
  );
  const emptyDb = createInMemoryFirestore({});
  const report = await executeAuthorizedAttendanceReport({
    db: emptyDb,
    institutionId: validatedReq.institutionId,
    institutionData: activeInst,
    settingsData: { timezone: 'Asia/Kuala_Lumpur' },
    actor,
    issuerUid: 'uid_admin_a',
    issuerEmail: 'admin.a@inst.edu.my',
    reportScope: validatedReq.reportScope,
    department: validatedReq.department,
    eventId: validatedReq.eventId,
    startDate: validatedReq.startDate,
    endDate: validatedReq.endDate,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(report.metadata.institutionId, 'inst_a');
  assert.equal(report.metadata.issuerRole, 'INSTITUTION_ADMIN');
  assert.deepEqual(report.staff, []);
  assert.deepEqual(report.events, []);
  assert.deepEqual(report.attendanceRecords, []);
});
