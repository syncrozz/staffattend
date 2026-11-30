import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accessRequestDocumentId,
  evaluateInstitutionAccessState,
  extractVerifiedRequesterIdentity,
  normalizeInstitutionSlug,
  pickPublicInstitutionSummary,
  resolveInstitutionRecordBySlug,
  validateSubmitAccessRequestPayload
} from './accessRequests.js';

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
