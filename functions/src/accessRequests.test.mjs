import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessRequestDocumentId,
  evaluateInstitutionAccessState,
  executeApproveAccessRequestTransaction,
  executeRejectAccessRequestTransaction,
  extractVerifiedRequesterIdentity,
  filterAndSummarizeAccessRequests,
  normalizeInstitutionSlug,
  pickPublicInstitutionSummary,
  resolveInstitutionRecordBySlug,
  validateApproveAccessRequestPayload,
  validateListAccessRequestsPayload,
  validateRejectAccessRequestPayload,
  validateSubmitAccessRequestPayload
} from './accessRequests.js';
import { evaluateInstitutionAdminAccess } from './institutionAdminAuth.js';
import { isVerifiedPlatformOwnerRecord } from './authGuard.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function createMockDb({ institutions = [] } = {}) {
  const byId = new Map(institutions.map((item) => [item.id, item.data]));

  const makeSnap = (id, data) => ({
    id,
    exists: data !== undefined,
    data: () => data,
    ref: { id, path: `institutions/${id}` }
  });

  return {
    collection(name) {
      assert.equal(name, 'institutions');
      return {
        where(field, op, value) {
          assert.equal(field, 'slug');
          assert.equal(op, '==');
          return {
            limit() {
              return {
                async get() {
                  const docs = [];
                  for (const [id, data] of byId.entries()) {
                    if (data.slug === value) {
                      docs.push(makeSnap(id, data));
                    }
                  }
                  return { docs };
                }
              };
            }
          };
        }
      };
    },
    doc(path) {
      const [col, id] = path.split('/');
      assert.equal(col, 'institutions');
      return {
        async get() {
          return makeSnap(id, byId.get(id));
        }
      };
    }
  };
}

test('1. Valid institution slug resolves exact institution via slug or legacy document ID without leaking private fields', async () => {
  const db = createMockDb({
    institutions: [
      {
        id: 'inst_kpmbp_custom',
        data: {
          id: 'inst_kpmbp_custom',
          slug: 'kpmbp',
          name: 'Kolej Profesional MARA Bandar Penawar',
          code: 'KPMBP',
          status: 'ACTIVE',
          createdByUid: 'secret_owner_uid_123'
        }
      },
      {
        id: 'kpmim',
        data: {
          id: 'kpmim',
          name: 'Kolej Profesional MARA Indera Mahkota',
          code: 'KPMIM',
          status: 'ACTIVE',
          createdByUid: 'secret_owner_uid_456'
        }
      }
    ]
  });

  const resolvedSlug = await resolveInstitutionRecordBySlug(db, '  /KPMBP/ ', MockHttpsError);
  assert.equal(resolvedSlug.found, true);
  assert.deepEqual(resolvedSlug.institution, {
    institutionId: 'inst_kpmbp_custom',
    slug: 'kpmbp',
    name: 'Kolej Profesional MARA Bandar Penawar',
    code: 'KPMBP',
    status: 'ACTIVE'
  });
  assert.equal('createdByUid' in resolvedSlug.institution, false);

  const resolvedLegacy = await resolveInstitutionRecordBySlug(db, 'kpmim', MockHttpsError);
  assert.equal(resolvedLegacy.found, true);
  assert.equal(resolvedLegacy.institution.institutionId, 'kpmim');
  assert.equal(resolvedLegacy.institution.slug, 'kpmim');
});

test('2. Invalid, reserved, or unknown institution slugs return clean INVALID_SLUG / NOT_FOUND states', async () => {
  const db = createMockDb({
    institutions: [
      {
        id: 'kpmbp',
        data: { id: 'kpmbp', slug: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' }
      }
    ]
  });

  assert.equal(normalizeInstitutionSlug('index.html'), null);
  assert.equal(normalizeInstitutionSlug('bad/path'), null);
  assert.equal(normalizeInstitutionSlug('a'), null);

  const invalidResult = await resolveInstitutionRecordBySlug(db, 'bad!slug', MockHttpsError);
  assert.deepEqual(invalidResult, {
    found: false,
    reason: 'INVALID_SLUG',
    normalizedSlug: null,
    institution: null,
    ref: null,
    rawData: null
  });

  const missingResult = await resolveInstitutionRecordBySlug(db, 'unknown-inst', MockHttpsError);
  assert.equal(missingResult.found, false);
  assert.equal(missingResult.reason, 'NOT_FOUND');
  assert.equal(missingResult.institution, null);
});

test('3 & 4 & 6 & 7. evaluateInstitutionAccessState handles SUSPENDED, ACTIVE_MEMBER, PENDING, REJECTED, REVOKED, and NONE accurately', () => {
  const activeInst = { id: 'kpmbp', slug: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' };
  const suspendedInst = { ...activeInst, status: 'SUSPENDED' };

  assert.equal(
    evaluateInstitutionAccessState({ uid: 'u1', institutionData: suspendedInst }).accessStatus,
    'INSTITUTION_INACTIVE'
  );
  assert.equal(
    evaluateInstitutionAccessState({ uid: 'u1', institutionData: suspendedInst }).canRequestAccess,
    false
  );

  const activeMember = evaluateInstitutionAccessState({
    uid: 'u1',
    institutionData: activeInst,
    memberData: { uid: 'u1', role: 'OPERATOR', status: 'ACTIVE' }
  });
  assert.equal(activeMember.accessStatus, 'ACTIVE_MEMBER');
  assert.equal(activeMember.memberRole, 'OPERATOR');
  assert.equal(activeMember.canRequestAccess, false);

  const pendingState = evaluateInstitutionAccessState({
    uid: 'u1',
    institutionData: activeInst,
    accessRequestData: {
      requestId: 'kpmbp__u1',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'u1',
      userEmail: 'staf@gmail.com',
      userDisplayName: 'Staf Satu',
      status: 'PENDING'
    }
  });
  assert.equal(pendingState.accessStatus, 'PENDING');
  assert.equal(pendingState.canRequestAccess, false);

  const rejectedState = evaluateInstitutionAccessState({
    uid: 'u1',
    institutionData: activeInst,
    accessRequestData: { status: 'REJECTED' }
  });
  assert.equal(rejectedState.accessStatus, 'REJECTED');
  assert.equal(rejectedState.canRequestAccess, false);

  const revokedState = evaluateInstitutionAccessState({
    uid: 'u1',
    institutionData: activeInst,
    memberData: { uid: 'u1', status: 'REVOKED' }
  });
  assert.equal(revokedState.accessStatus, 'REVOKED');
  assert.equal(revokedState.canRequestAccess, false);

  const noneState = evaluateInstitutionAccessState({
    uid: 'u1',
    institutionData: activeInst
  });
  assert.equal(noneState.accessStatus, 'NONE');
  assert.equal(noneState.canRequestAccess, true);
});

test('5 & 8. Access request validation prevents impersonation, self-approval, and derives deterministic identity & request ID', () => {
  assert.equal(accessRequestDocumentId('kpmbp', 'uid_google_123'), 'kpmbp__uid_google_123');

  assert.throws(
    () =>
      validateSubmitAccessRequestPayload({
        rawData: { slug: 'kpmbp', userId: 'victim_uid' },
        callerUid: 'attacker_uid',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  assert.throws(
    () =>
      validateSubmitAccessRequestPayload({
        rawData: { slug: 'kpmbp', status: 'APPROVED' },
        callerUid: 'caller_uid',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  const valid = validateSubmitAccessRequestPayload({
    rawData: { slug: 'KPMBP' },
    callerUid: 'caller_uid',
    HttpsErrorCtor: MockHttpsError
  });
  assert.equal(valid.normalizedSlug, 'kpmbp');

  const identity = extractVerifiedRequesterIdentity({
    uid: 'caller_uid',
    verifiedEmail: 'Pengguna.Sah@gmail.com',
    userRecord: {
      displayName: '  Ahmad Penawar ',
      photoURL: 'https://lh3.googleusercontent.com/a/photo.png'
    }
  });
  assert.deepEqual(identity, {
    userId: 'caller_uid',
    userEmail: 'pengguna.sah@gmail.com',
    userDisplayName: 'Ahmad Penawar',
    userPhotoURL: 'https://lh3.googleusercontent.com/a/photo.png'
  });

  const summary = pickPublicInstitutionSummary('kpmbp', {
    name: 'KPM Bandar Penawar',
    code: 'KPMBP',
    status: 'ACTIVE',
    createdByUid: 'owner_uid'
  });
  assert.deepEqual(summary, {
    institutionId: 'kpmbp',
    slug: 'kpmbp',
    name: 'KPM Bandar Penawar',
    code: 'KPMBP',
    status: 'ACTIVE'
  });
});

// =============================================================================
// PHASE 2 — ADMIN ACCESS REQUEST REVIEW & MEMBERSHIP APPROVAL TESTS
// =============================================================================

const SERVER_TS = { __serverTimestamp: true, toDate: () => new Date('2026-11-30T02:00:00.000Z') };
const DELETE_FIELD = { __deleteField: true };

function createTransactionalMockDb(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs).map(([k, v]) => [k, structuredClone(v)]));
  const auditLogs = [];

  const makeRef = (path) => ({
    path,
    id: path.split('/').pop(),
    collection(subName) {
      return {
        doc(customId) {
          const logId = customId || `log_${auditLogs.length + 1}`;
          return makeRef(`${path}/${subName}/${logId}`);
        }
      };
    }
  });

  const applyPatch = (target, patch) => {
    const next = { ...target };
    for (const [key, val] of Object.entries(patch)) {
      if (val && val.__deleteField) {
        delete next[key];
      } else {
        next[key] = val;
      }
    }
    return next;
  };

  return {
    store,
    auditLogs,
    doc(path) {
      return makeRef(path);
    },
    async runTransaction(callback) {
      const staging = new Map(Array.from(store.entries()).map(([k, v]) => [k, structuredClone(v)]));
      const stagedAudits = [];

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
          staging.set(ref.path, applyPatch({}, data));
        },
        update(ref, patch) {
          const existing = staging.get(ref.path);
          if (!existing) throw new Error(`Missing doc for update: ${ref.path}`);
          staging.set(ref.path, applyPatch(existing, patch));
        },
        create(ref, data) {
          if (staging.has(ref.path)) throw new Error(`Already exists: ${ref.path}`);
          const docData = applyPatch({}, data);
          staging.set(ref.path, docData);
          if (ref.path.includes('/auditLogs/')) {
            stagedAudits.push({ path: ref.path, data: docData });
          }
        }
      };

      const result = await callback(tx);
      store.clear();
      for (const [k, v] of staging.entries()) store.set(k, v);
      auditLogs.push(...stagedAudits);
      return result;
    }
  };
}

test('Phase 2 (1, 2, 3) — Admin views own institution requests, cross-institution admin is denied, Platform Owner has governance access', () => {
  const { institutionId, statusFilter } = validateListAccessRequestsPayload(
    { institutionId: 'kpmbp', status: 'pending' },
    MockHttpsError
  );
  assert.equal(institutionId, 'kpmbp');
  assert.equal(statusFilter, 'PENDING');

  assert.throws(
    () => validateListAccessRequestsPayload({ institutionId: 'kpmbp', status: 'INVALID' }, MockHttpsError),
    (err) => err.code === 'invalid-argument'
  );

  // Own Institution Admin check (kpmbp admin accessing kpmbp)
  const adminUser = {
    uid: 'uid_admin_a',
    email: 'admin.a@gmail.com',
    emailVerified: true,
    disabled: false,
    providerData: [{ providerId: 'google.com', email: 'admin.a@gmail.com' }]
  };
  const ownAccess = evaluateInstitutionAdminAccess({
    uid: 'uid_admin_a',
    institutionId: 'kpmbp',
    institutionData: { id: 'kpmbp', status: 'ACTIVE' },
    memberData: { uid: 'uid_admin_a', role: 'INSTITUTION_ADMIN', status: 'ACTIVE', email: 'admin.a@gmail.com' },
    userMembershipData: { uid: 'uid_admin_a', institutionId: 'kpmbp', role: 'INSTITUTION_ADMIN', status: 'ACTIVE' },
    appointmentData: null,
    userRecord: adminUser,
    signInProvider: 'google.com'
  });
  assert.equal(ownAccess.allowed, true);

  // Cross-institution Admin check (kpmbp admin has no member record in kpmim)
  const crossAccess = evaluateInstitutionAdminAccess({
    uid: 'uid_admin_a',
    institutionId: 'kpmim',
    institutionData: { id: 'kpmim', status: 'ACTIVE' },
    memberData: null,
    userMembershipData: null,
    appointmentData: null,
    userRecord: adminUser,
    signInProvider: 'google.com'
  });
  assert.equal(crossAccess.allowed, false);

  // Platform Owner governance access check
  const ownerAllowed = isVerifiedPlatformOwnerRecord({
    uid: 'uid_owner_1',
    tokenEmail: 'khaikerr@gmail.com',
    signInProvider: 'google.com',
    userRecord: {
      uid: 'uid_owner_1',
      email: 'khaikerr@gmail.com',
      emailVerified: true,
      disabled: false,
      providerData: [{ providerId: 'google.com', email: 'khaikerr@gmail.com' }]
    },
    ownerSnapshotExists: true,
    ownerSnapshotData: {
      uid: 'uid_owner_1',
      email: 'khaikerr@gmail.com',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE'
    }
  });
  assert.equal(ownerAllowed, true);

  // Listing counts & filtering by PENDING / APPROVED / REJECTED
  const raw = [
    {
      id: 'kpmbp__u1',
      data: {
        requestId: 'kpmbp__u1',
        institutionId: 'kpmbp',
        institutionSlug: 'kpmbp',
        userId: 'u1',
        userEmail: 'u1@gmail.com',
        userDisplayName: 'User One',
        status: 'PENDING',
        requestedAt: '2026-11-29T08:00:00.000Z',
        updatedAt: '2026-11-29T08:00:00.000Z'
      }
    },
    {
      id: 'kpmbp__u2',
      data: {
        requestId: 'kpmbp__u2',
        institutionId: 'kpmbp',
        institutionSlug: 'kpmbp',
        userId: 'u2',
        userEmail: 'u2@gmail.com',
        userDisplayName: 'User Two',
        status: 'APPROVED',
        assignedRole: 'OPERATOR',
        requestedAt: '2026-11-29T09:00:00.000Z',
        updatedAt: '2026-11-29T09:30:00.000Z'
      }
    },
    {
      id: 'kpmbp__u3',
      data: {
        requestId: 'kpmbp__u3',
        institutionId: 'kpmbp',
        institutionSlug: 'kpmbp',
        userId: 'u3',
        userEmail: 'u3@gmail.com',
        userDisplayName: 'User Three',
        status: 'REJECTED',
        rejectionNote: 'Bukan staf berdaftar',
        requestedAt: '2026-11-29T07:00:00.000Z',
        updatedAt: '2026-11-29T07:30:00.000Z'
      }
    }
  ];

  const pendingResult = filterAndSummarizeAccessRequests(raw, 'PENDING');
  assert.deepEqual(pendingResult.counts, { pending: 1, approved: 1, rejected: 1, total: 3 });
  assert.equal(pendingResult.requests.length, 1);
  assert.equal(pendingResult.requests[0].userId, 'u1');

  const approvedResult = filterAndSummarizeAccessRequests(raw, 'APPROVED');
  assert.equal(approvedResult.requests.length, 1);
  assert.equal(approvedResult.requests[0].assignedRole, 'OPERATOR');

  const rejectedResult = filterAndSummarizeAccessRequests(raw, 'REJECTED');
  assert.equal(rejectedResult.requests.length, 1);
  assert.equal(rejectedResult.requests[0].rejectionNote, 'Bukan staf berdaftar');
});

test('Phase 2 (6 & 7) — Role assignment & department validation block INSTITUTION_ADMIN and enforce DEPARTMENT_MANAGER departments', () => {
  // INSTITUTION_ADMIN must never be assignable through request approval
  assert.throws(
    () =>
      validateApproveAccessRequestPayload(
        { institutionId: 'kpmbp', requestId: 'kpmbp__u1', role: 'INSTITUTION_ADMIN' },
        MockHttpsError
      ),
    (err) => err.code === 'permission-denied'
  );

  // Missing or unknown role rejected
  assert.throws(
    () =>
      validateApproveAccessRequestPayload(
        { institutionId: 'kpmbp', requestId: 'kpmbp__u1', role: '' },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  // DEPARTMENT_MANAGER without departments rejected
  assert.throws(
    () =>
      validateApproveAccessRequestPayload(
        { institutionId: 'kpmbp', requestId: 'kpmbp__u1', role: 'DEPARTMENT_MANAGER', managedDepartments: [] },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  // DEPARTMENT_MANAGER with valid departments succeeds & deduplicates
  const deptPayload = validateApproveAccessRequestPayload(
    {
      institutionId: 'kpmbp',
      requestId: 'kpmbp__u1',
      role: 'DEPARTMENT_MANAGER',
      managedDepartments: [' Akademik ', 'Akademik', 'HEP']
    },
    MockHttpsError
  );
  assert.equal(deptPayload.role, 'DEPARTMENT_MANAGER');
  assert.deepEqual(deptPayload.managedDepartments, ['Akademik', 'HEP']);

  // OPERATOR and VIEWER ignore/nullify managedDepartments
  const opPayload = validateApproveAccessRequestPayload(
    {
      institutionId: 'kpmbp',
      requestId: 'kpmbp__u1',
      role: 'OPERATOR',
      managedDepartments: ['Akademik']
    },
    MockHttpsError
  );
  assert.equal(opPayload.role, 'OPERATOR');
  assert.equal(opPayload.managedDepartments, null);

  // Legacy VIEWER is deprecated and rejected for new approvals (Stage 2)
  assert.throws(
    () =>
      validateApproveAccessRequestPayload(
        { institutionId: 'kpmbp', requestId: 'kpmbp__u1', role: 'VIEWER' },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument' && /VIEWER|ditamatkan/i.test(err.message)
  );
});

test('Phase 2 (4 & 12) — Successful approval atomically creates member, user membership summary, updates request, and writes audit log', async () => {
  const db = createTransactionalMockDb({
    'institutions/kpmbp': {
      id: 'kpmbp',
      slug: 'kpmbp',
      name: 'Kolej Profesional MARA Bandar Penawar',
      code: 'KPMBP',
      status: 'ACTIVE'
    },
    'institutionAccessRequests/kpmbp__uid_applicant': {
      requestId: 'kpmbp__uid_applicant',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_applicant',
      userEmail: 'staf.baru@gmail.com',
      userDisplayName: 'Nurul Huda',
      status: 'PENDING',
      requestedAt: '2026-11-29T08:00:00.000Z',
      updatedAt: '2026-11-29T08:00:00.000Z'
    }
  });

  const result = await executeApproveAccessRequestTransaction({
    db,
    institutionId: 'kpmbp',
    requestId: 'kpmbp__uid_applicant',
    role: 'DEPARTMENT_MANAGER',
    managedDepartments: ['Akademik', 'Kewangan'],
    actorUid: 'uid_admin_kpmbp',
    actorEmail: 'Admin.KPMBP@gmail.com',
    verifiedApplicantEmail: 'staf.baru@gmail.com',
    verifiedApplicantDisplayName: 'Nurul Huda',
    serverTimestamp: () => SERVER_TS,
    deleteField: () => DELETE_FIELD,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.approved, true);
  assert.equal(result.request.status, 'APPROVED');
  assert.equal(result.request.assignedRole, 'DEPARTMENT_MANAGER');
  assert.deepEqual(result.request.assignedDepartments, ['Akademik', 'Kewangan']);
  assert.equal(result.request.reviewedByUid, 'uid_admin_kpmbp');

  // Verify member doc consistency
  const memberDoc = db.store.get('institutions/kpmbp/members/uid_applicant');
  assert.equal(memberDoc.uid, 'uid_applicant');
  assert.equal(memberDoc.institutionId, 'kpmbp');
  assert.equal(memberDoc.email, 'staf.baru@gmail.com');
  assert.equal(memberDoc.role, 'DEPARTMENT_MANAGER');
  assert.deepEqual(memberDoc.managedDepartments, ['Akademik', 'Kewangan']);
  assert.equal(memberDoc.status, 'ACTIVE');
  assert.equal(memberDoc.assignedByUid, 'uid_admin_kpmbp');
  assert.equal(memberDoc.createdAt, SERVER_TS);
  assert.equal(memberDoc.updatedAt, SERVER_TS);

  // Verify user membership summary consistency
  const summaryDoc = db.store.get('users/uid_applicant/memberships/kpmbp');
  assert.equal(summaryDoc.uid, 'uid_applicant');
  assert.equal(summaryDoc.institutionId, 'kpmbp');
  assert.equal(summaryDoc.institutionName, 'Kolej Profesional MARA Bandar Penawar');
  assert.equal(summaryDoc.institutionCode, 'KPMBP');
  assert.equal(summaryDoc.role, 'DEPARTMENT_MANAGER');
  assert.deepEqual(summaryDoc.managedDepartments, ['Akademik', 'Kewangan']);
  assert.equal(summaryDoc.status, 'ACTIVE');
  assert.equal(summaryDoc.updatedAt, SERVER_TS);

  // Verify audit log entry
  assert.equal(db.auditLogs.length, 1);
  assert.equal(db.auditLogs[0].data.requestId, 'kpmbp__uid_applicant');
  assert.equal(db.auditLogs[0].data.institutionId, 'kpmbp');
  assert.equal(db.auditLogs[0].data.applicantUid, 'uid_applicant');
  assert.equal(db.auditLogs[0].data.approverUid, 'uid_admin_kpmbp');
  assert.equal(db.auditLogs[0].data.assignedRole, 'DEPARTMENT_MANAGER');
  assert.deepEqual(db.auditLogs[0].data.assignedDepartments, ['Akademik', 'Kewangan']);
  assert.equal(db.auditLogs[0].data.action, 'ACCESS_REQUEST_APPROVED');
  assert.equal(db.auditLogs[0].data.createdAt, SERVER_TS);

  // Verify evaluateInstitutionAccessState now sees ACTIVE_MEMBER + APPROVED request
  const postApprovalState = evaluateInstitutionAccessState({
    uid: 'uid_applicant',
    institutionData: db.store.get('institutions/kpmbp'),
    memberData: memberDoc,
    userMembershipData: summaryDoc,
    accessRequestData: db.store.get('institutionAccessRequests/kpmbp__uid_applicant'),
    requestId: 'kpmbp__uid_applicant'
  });
  assert.equal(postApprovalState.accessStatus, 'ACTIVE_MEMBER');
  assert.equal(postApprovalState.memberRole, 'DEPARTMENT_MANAGER');
  assert.equal(postApprovalState.accessRequest.status, 'APPROVED');
});

test('Phase 2 (5) — Successful rejection updates request, records audit log, preserves history, and creates NO membership', async () => {
  const validated = validateRejectAccessRequestPayload(
    {
      institutionId: 'kpmbp',
      requestId: 'kpmbp__uid_reject',
      rejectionNote: '  Emel tidak sepadan dengan senarai staf KPMBP. '
    },
    MockHttpsError
  );
  assert.equal(validated.rejectionNote, 'Emel tidak sepadan dengan senarai staf KPMBP.');

  assert.throws(
    () =>
      validateRejectAccessRequestPayload(
        {
          institutionId: 'kpmbp',
          requestId: 'kpmbp__uid_reject',
          rejectionNote: 'x'.repeat(501)
        },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  const db = createTransactionalMockDb({
    'institutions/kpmbp': {
      id: 'kpmbp',
      slug: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE'
    },
    'institutionAccessRequests/kpmbp__uid_reject': {
      requestId: 'kpmbp__uid_reject',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_reject',
      userEmail: 'luar@gmail.com',
      userDisplayName: 'Pelawat Luar',
      status: 'PENDING',
      requestedAt: '2026-11-29T08:00:00.000Z',
      updatedAt: '2026-11-29T08:00:00.000Z'
    }
  });

  const result = await executeRejectAccessRequestTransaction({
    db,
    institutionId: 'kpmbp',
    requestId: 'kpmbp__uid_reject',
    rejectionNote: validated.rejectionNote,
    actorUid: 'uid_admin_kpmbp',
    actorEmail: 'admin@gmail.com',
    serverTimestamp: () => SERVER_TS,
    deleteField: () => DELETE_FIELD,
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(result.rejected, true);
  assert.equal(result.request.status, 'REJECTED');
  assert.equal(result.request.rejectionNote, 'Emel tidak sepadan dengan senarai staf KPMBP.');
  assert.equal(result.request.reviewedByUid, 'uid_admin_kpmbp');

  // Membership records must NOT exist
  assert.equal(db.store.get('institutions/kpmbp/members/uid_reject'), undefined);
  assert.equal(db.store.get('users/uid_reject/memberships/kpmbp'), undefined);

  // Audit log recorded
  assert.equal(db.auditLogs.length, 1);
  assert.equal(db.auditLogs[0].data.action, 'ACCESS_REQUEST_REJECTED');
  assert.equal(db.auditLogs[0].data.assignedRole, null);
  assert.equal(db.auditLogs[0].data.rejectionNote, 'Emel tidak sepadan dengan senarai staf KPMBP.');

  // Rejected user cannot re-submit or get access
  const postRejectState = evaluateInstitutionAccessState({
    uid: 'uid_reject',
    institutionData: db.store.get('institutions/kpmbp'),
    memberData: null,
    userMembershipData: null,
    accessRequestData: db.store.get('institutionAccessRequests/kpmbp__uid_reject'),
    requestId: 'kpmbp__uid_reject'
  });
  assert.equal(postRejectState.accessStatus, 'REJECTED');
  assert.equal(postRejectState.canRequestAccess, false);
});

test('Phase 2 (8, 9, 10, 11) — Self-approval, cross-institution approval, duplicate approval, and existing membership conflicts are strictly blocked', async () => {
  const baseDocs = {
    'institutions/kpmbp': { id: 'kpmbp', slug: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' },
    'institutions/kpmim': { id: 'kpmim', slug: 'kpmim', name: 'KPMIM', code: 'KPMIM', status: 'ACTIVE' },
    'institutionAccessRequests/kpmbp__uid_self': {
      requestId: 'kpmbp__uid_self',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_self',
      userEmail: 'self@gmail.com',
      userDisplayName: 'Self User',
      status: 'PENDING',
      requestedAt: '2026-11-29T08:00:00.000Z',
      updatedAt: '2026-11-29T08:00:00.000Z'
    },
    'institutionAccessRequests/kpmbp__uid_dup': {
      requestId: 'kpmbp__uid_dup',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_dup',
      userEmail: 'dup@gmail.com',
      userDisplayName: 'Dup User',
      status: 'APPROVED',
      assignedRole: 'OPERATOR',
      requestedAt: '2026-11-29T08:00:00.000Z',
      updatedAt: '2026-11-29T09:00:00.000Z'
    },
    'institutionAccessRequests/kpmbp__uid_conflict': {
      requestId: 'kpmbp__uid_conflict',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_conflict',
      userEmail: 'conflict@gmail.com',
      userDisplayName: 'Conflict User',
      status: 'PENDING',
      requestedAt: '2026-11-29T08:00:00.000Z',
      updatedAt: '2026-11-29T08:00:00.000Z'
    },
    'institutions/kpmbp/members/uid_conflict': {
      uid: 'uid_conflict',
      institutionId: 'kpmbp',
      email: 'conflict@gmail.com',
      displayName: 'Conflict User',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: 'uid_admin_kpmbp'
    }
  };

  const db = createTransactionalMockDb(baseDocs);

  // 9. Self-approval blocked
  await assert.rejects(
    () =>
      executeApproveAccessRequestTransaction({
        db,
        institutionId: 'kpmbp',
        requestId: 'kpmbp__uid_self',
        role: 'OPERATOR',
        managedDepartments: null,
        actorUid: 'uid_self',
        actorEmail: 'self@gmail.com',
        verifiedApplicantEmail: 'self@gmail.com',
        verifiedApplicantDisplayName: 'Self User',
        serverTimestamp: () => SERVER_TS,
        deleteField: () => DELETE_FIELD,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // 8. Cross-institution approval attempt blocked (request belongs to kpmbp, actor passes kpmim)
  await assert.rejects(
    () =>
      executeApproveAccessRequestTransaction({
        db,
        institutionId: 'kpmim',
        requestId: 'kpmbp__uid_self',
        role: 'OPERATOR',
        managedDepartments: null,
        actorUid: 'uid_admin_kpmim',
        actorEmail: 'admin.kpmim@gmail.com',
        verifiedApplicantEmail: 'self@gmail.com',
        verifiedApplicantDisplayName: 'Self User',
        serverTimestamp: () => SERVER_TS,
        deleteField: () => DELETE_FIELD,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // 10. Duplicate approval blocked
  await assert.rejects(
    () =>
      executeApproveAccessRequestTransaction({
        db,
        institutionId: 'kpmbp',
        requestId: 'kpmbp__uid_dup',
        role: 'OPERATOR',
        managedDepartments: null,
        actorUid: 'uid_admin_kpmbp',
        actorEmail: 'admin@gmail.com',
        verifiedApplicantEmail: 'dup@gmail.com',
        verifiedApplicantDisplayName: 'Dup User',
        serverTimestamp: () => SERVER_TS,
        deleteField: () => DELETE_FIELD,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // 11. Existing active membership conflict blocked without modifying existing member role
  await assert.rejects(
    () =>
      executeApproveAccessRequestTransaction({
        db,
        institutionId: 'kpmbp',
        requestId: 'kpmbp__uid_conflict',
        role: 'OPERATOR',
        managedDepartments: null,
        actorUid: 'uid_admin_kpmbp',
        actorEmail: 'admin@gmail.com',
        verifiedApplicantEmail: 'conflict@gmail.com',
        verifiedApplicantDisplayName: 'Conflict User',
        serverTimestamp: () => SERVER_TS,
        deleteField: () => DELETE_FIELD,
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'already-exists'
  );
  assert.equal(db.store.get('institutions/kpmbp/members/uid_conflict').role, 'OPERATOR');
  assert.equal(db.auditLogs.length, 0);
});

