import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deleteEventReportSlugMapping,
  generateReportSlug,
  isValidReportSlug,
  prepareSessionCloseReportSlugInTransaction
} from './reportSlug.js';
import {
  PSAD_HASH_ALGORITHM,
  PSAD_INITIAL_PIN,
  PSAD_MAX_FAILED_ATTEMPTS,
  PSAD_SCRYPT_PARAMS,
  buildAdminPinResetCredentialUpdate,
  buildFailedPinAttemptUpdate,
  buildInitialPsadCredential,
  buildPinChangeCredentialUpdate,
  buildSuccessfulPinAuthUpdate,
  canActorResetStaffPsadPin,
  evaluatePsadBruteForceState,
  hashPsadPin,
  sanitizeCredentialMetadata,
  validatePsadPinFormat,
  verifyPsadPin
} from './psadSecurity.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const functionsIndexSource = fs.readFileSync(path.join(__dirname, 'index.js'), 'utf8');
const sessionOperationsSource = fs.readFileSync(path.join(__dirname, 'sessionOperations.js'), 'utf8');
const rulesSource = fs.readFileSync(path.join(__dirname, '../../firestore.rules'), 'utf8');
const blueprintSource = fs.readFileSync(path.join(__dirname, '../../firebase-blueprint.json'), 'utf8');

function createFakeFirestore(initialDocs = {}) {
  const store = new Map(Object.entries(initialDocs));

  const doc = (docPath) => ({
    path: docPath,
    async get() {
      const data = store.get(docPath);
      return {
        exists: data !== undefined,
        data: () => (data === undefined ? undefined : structuredClone(data))
      };
    },
    async delete() {
      store.delete(docPath);
    }
  });

  const db = {
    doc,
    _store: store,
    createTransaction() {
      let wrote = false;
      const operations = [];
      const transaction = {
        async get(ref) {
          if (wrote) {
            throw new Error('Firestore transactions require all reads before writes!');
          }
          return ref.get();
        },
        create(ref, data) {
          wrote = true;
          if (store.has(ref.path)) {
            throw new Error(`Document already exists at ${ref.path}`);
          }
          operations.push(() => store.set(ref.path, structuredClone(data)));
        },
        commit() {
          for (const op of operations) op();
        }
      };
      return transaction;
    }
  };

  return db;
}

test('generateReportSlug creates unpredictable unique URL-safe slugs without leaking IDs', () => {
  const slugs = new Set();
  for (let i = 0; i < 500; i += 1) {
    const slug = generateReportSlug();
    assert.equal(isValidReportSlug(slug), true);
    assert.equal(slug.length, 22);
    assert.doesNotMatch(slug, /inst_|evt_|kpmbp/i);
    assert.equal(slugs.has(slug), false);
    slugs.add(slug);
  }
  assert.equal(isValidReportSlug('short'), false);
  assert.equal(isValidReportSlug('invalid slug with spaces'), false);
});

test('prepareSessionCloseReportSlugInTransaction generates atomic slug & lookup doc on first close, retries on collision, and preserves on reopen/reclose', async () => {
  const db = createFakeFirestore({
    'publicReportSlugs/taken_existing_slug_1234': {
      reportSlug: 'taken_existing_slug_1234',
      institutionId: 'other_inst',
      eventId: 'other_evt',
      createdAt: 'SERVER_TS'
    }
  });

  // 1) First close with collision retry
  let generatorCalls = 0;
  const tx1 = db.createTransaction();
  const res1 = await prepareSessionCloseReportSlugInTransaction({
    db,
    transaction: tx1,
    institutionId: 'inst_a',
    eventId: 'evt_1',
    eventData: { status: 'OPEN' },
    serverTimestamp: () => 'SERVER_TS_1',
    slugGenerator: () => {
      generatorCalls += 1;
      return generatorCalls === 1 ? 'taken_existing_slug_1234' : 'unique_report_slug_0001';
    }
  });

  assert.equal(res1.reportSlug, 'unique_report_slug_0001');
  assert.equal(res1.createdNewSlug, true);
  assert.deepEqual(res1.eventPatch, {
    reportSlug: 'unique_report_slug_0001',
    reportSlugCreatedAt: 'SERVER_TS_1'
  });
  assert.ok(res1.slugDocToCreate);
  tx1.create(res1.slugDocToCreate.ref, res1.slugDocToCreate.data);
  tx1.commit();

  assert.deepEqual(db._store.get('publicReportSlugs/unique_report_slug_0001'), {
    reportSlug: 'unique_report_slug_0001',
    institutionId: 'inst_a',
    eventId: 'evt_1',
    createdAt: 'SERVER_TS_1'
  });

  // 2) Reopen & re-close preserves the exact existing reportSlug untouched
  const tx2 = db.createTransaction();
  const res2 = await prepareSessionCloseReportSlugInTransaction({
    db,
    transaction: tx2,
    institutionId: 'inst_a',
    eventId: 'evt_1',
    eventData: {
      status: 'OPEN',
      reportSlug: 'unique_report_slug_0001',
      reportSlugCreatedAt: 'SERVER_TS_1'
    },
    serverTimestamp: () => 'SERVER_TS_2',
    slugGenerator: () => {
      throw new Error('Should not generate a new slug when one already exists');
    }
  });

  assert.equal(res2.reportSlug, 'unique_report_slug_0001');
  assert.equal(res2.createdNewSlug, false);
  assert.deepEqual(res2.eventPatch, {});
  assert.equal(res2.slugDocToCreate, null);

  // 3) Self-heals missing mapping doc while preserving slug if mapping doc disappeared
  db._store.delete('publicReportSlugs/unique_report_slug_0001');
  const tx3 = db.createTransaction();
  const res3 = await prepareSessionCloseReportSlugInTransaction({
    db,
    transaction: tx3,
    institutionId: 'inst_a',
    eventId: 'evt_1',
    eventData: {
      status: 'OPEN',
      reportSlug: 'unique_report_slug_0001',
      reportSlugCreatedAt: 'SERVER_TS_1'
    },
    serverTimestamp: () => 'SERVER_TS_3'
  });
  assert.equal(res3.reportSlug, 'unique_report_slug_0001');
  assert.deepEqual(res3.eventPatch, {});
  assert.ok(res3.slugDocToCreate);
  tx3.create(res3.slugDocToCreate.ref, res3.slugDocToCreate.data);
  tx3.commit();

  // 4) Cleanup only deletes mapping belonging to same institutionId & eventId
  assert.equal(
    await deleteEventReportSlugMapping({
      db,
      institutionId: 'inst_other',
      eventId: 'evt_1',
      reportSlug: 'unique_report_slug_0001'
    }),
    false
  );
  assert.equal(
    await deleteEventReportSlugMapping({
      db,
      institutionId: 'inst_a',
      eventId: 'evt_1',
      reportSlug: 'unique_report_slug_0001'
    }),
    true
  );
  assert.equal(db._store.has('publicReportSlugs/unique_report_slug_0001'), false);
});

test('functions/src/index.js integrates atomic slug allocation on CLOSED, preserves on OPEN/ARCHIVED, and cleans up on delete', () => {
  const statusFnStart = functionsIndexSource.indexOf('async function executeSetSessionStatus(');
  const statusFnEnd = functionsIndexSource.indexOf('export const manageSessionLifecycle =', statusFnStart);
  const statusFnBody = functionsIndexSource.slice(statusFnStart, statusFnEnd);

  assert.match(statusFnBody, /prepareSessionCloseReportSlugInTransaction/);
  assert.match(statusFnBody, /slugResolution\?\.slugDocToCreate/);
  assert.match(statusFnBody, /\.\.\.\(slugResolution\?\.eventPatch \|\| \{\}\)/);
  // Reopen deletes closedAt/closedByUid/closingRemark ONLY — never reportSlug
  const reopenStart = statusFnBody.indexOf("status === 'OPEN' ?");
  const reopenEnd = statusFnBody.indexOf('} : {})', reopenStart);
  const reopenBlock = statusFnBody.slice(reopenStart, reopenEnd);
  assert.doesNotMatch(reopenBlock, /reportSlug/);

  const deleteStart = functionsIndexSource.indexOf('export const deleteSession =');
  const deleteEnd = functionsIndexSource.indexOf('async function requirePlatformOwner(', deleteStart);
  const deleteBody = functionsIndexSource.slice(deleteStart, deleteEnd);
  assert.match(deleteBody, /executeDeleteSessionOperation/);
  assert.match(sessionOperationsSource, /transaction\.delete\(slugRef\)/);
});

test('hashPsadPin and verifyPsadPin enforce salted scrypt hashing, random salt, pepper sensitivity, and timingSafeEqual', async () => {
  const hashA = await hashPsadPin('4829', { pepper: 'test-pepper-1'.repeat(3) });
  const hashB = await hashPsadPin('4829', { pepper: 'test-pepper-1'.repeat(3) });

  assert.equal(hashA.hashAlgorithm, PSAD_HASH_ALGORITHM);
  assert.deepEqual(hashA.pinParams, PSAD_SCRYPT_PARAMS);
  assert.equal(hashA.pinSalt.length, 32); // 16 bytes hex
  assert.equal(hashA.pinHash.length, 128); // 64 bytes hex
  assert.notEqual(hashA.pinSalt, hashB.pinSalt);
  assert.notEqual(hashA.pinHash, hashB.pinHash);
  assert.deepEqual(Object.keys(hashA).sort(), ['hashAlgorithm', 'pinHash', 'pinParams', 'pinSalt']);

  assert.equal(await verifyPsadPin('4829', hashA, { pepper: 'test-pepper-1'.repeat(3) }), true);
  assert.equal(await verifyPsadPin('0000', hashA, { pepper: 'test-pepper-1'.repeat(3) }), false);
  assert.equal(await verifyPsadPin('4829', hashA, { pepper: 'wrong-pepper'.repeat(3) }), false);
  assert.equal(await verifyPsadPin('482', hashA, { pepper: 'test-pepper-1'.repeat(3) }), false);
  assert.equal(
    await verifyPsadPin('4829', { ...hashA, hashAlgorithm: 'sha256' }, { pepper: 'test-pepper-1'.repeat(3) }),
    false
  );

  assert.throws(() => validatePsadPinFormat('12a4'), /4 digit/);
  assert.throws(() => validatePsadPinFormat(PSAD_INITIAL_PIN, { rejectInitialPin: true }), /1234/);
});

test('PSAD PIN hashing fails closed when the Secret Manager pepper is absent or too short', async () => {
  const previousPepper = process.env.PSAD_PIN_PEPPER;
  const validCredential = await hashPsadPin('1234', { pepper: 'valid-unit-test-pepper'.repeat(2) });
  delete process.env.PSAD_PIN_PEPPER;
  try {
    await assert.rejects(hashPsadPin('1234'), /PSAD_PIN_PEPPER must be configured/);
    await assert.rejects(verifyPsadPin('1234', validCredential), /PSAD_PIN_PEPPER must be configured/);
    await assert.rejects(
      buildInitialPsadCredential({ institutionId: 'inst_a', staffId: 'ST001' }),
      /PSAD_PIN_PEPPER must be configured/
    );
    await assert.rejects(hashPsadPin('1234', { pepper: 'too-short' }), /at least 32 characters/);
  } finally {
    if (previousPepper === undefined) delete process.env.PSAD_PIN_PEPPER;
    else process.env.PSAD_PIN_PEPPER = previousPepper;
  }
});

test('PSAD credential lifecycle enforces initial PIN 1234 -> forced rotation -> pinVersion bump -> admin/manager reset', async () => {
  const pepper = 'unit-test-pepper'.repeat(3);
  const initialCred = await buildInitialPsadCredential({
    institutionId: 'inst_a',
    staffId: 'ST001',
    pepper,
    now: new Date('2026-12-01T00:00:00.000Z')
  });

  assert.equal(initialCred.pinVersion, 1);
  assert.equal(initialCred.mustChangePin, true);
  assert.equal(initialCred.failedAttempts, 0);
  assert.equal(initialCred.lockedUntil, null);
  assert.equal(await verifyPsadPin(PSAD_INITIAL_PIN, initialCred, { pepper }), true);

  // Reject keeping initial PIN 1234 during mandatory PIN change
  await assert.rejects(
    buildPinChangeCredentialUpdate({
      currentCredential: initialCred,
      newPin: PSAD_INITIAL_PIN,
      staffId: 'ST001',
      pepper
    }),
    /1234/
  );

  const rotatedPatch = await buildPinChangeCredentialUpdate({
    currentCredential: initialCred,
    newPin: '7391',
    staffId: 'ST001',
    pepper,
    now: new Date('2026-12-01T01:00:00.000Z')
  });
  const rotatedCred = { ...initialCred, ...rotatedPatch };

  assert.equal(rotatedCred.pinVersion, 2);
  assert.equal(rotatedCred.mustChangePin, false);
  assert.equal(await verifyPsadPin('7391', rotatedCred, { pepper }), true);
  assert.equal(await verifyPsadPin(PSAD_INITIAL_PIN, rotatedCred, { pepper }), false);

  // Admin reset restores initial PIN 1234 with mustChangePin = true and pinVersion = 3
  const resetPatch = await buildAdminPinResetCredentialUpdate({
    currentCredential: rotatedCred,
    institutionId: 'inst_a',
    staffId: 'ST001',
    actorUid: 'admin_uid_1',
    pepper,
    now: new Date('2026-12-02T00:00:00.000Z')
  });
  const resetCred = { ...rotatedCred, ...resetPatch };

  assert.equal(resetCred.pinVersion, 3);
  assert.equal(resetCred.mustChangePin, true);
  assert.equal(resetCred.resetByUid, 'admin_uid_1');
  assert.equal(await verifyPsadPin(PSAD_INITIAL_PIN, resetCred, { pepper }), true);
  assert.equal(await verifyPsadPin('7391', resetCred, { pepper }), false);

  const sanitized = sanitizeCredentialMetadata(resetCred);
  assert.equal('pinHash' in sanitized, false);
  assert.equal('pinSalt' in sanitized, false);
  assert.equal(sanitized.pinVersion, 3);
  assert.equal(sanitized.mustChangePin, true);
});

test('brute-force lockout & rate-limit helpers enforce failed attempt threshold and clean resets', () => {
  let state = {
    failedAttempts: 0,
    lockedUntil: null,
    rateLimitWindowStart: null,
    rateLimitAttempts: 0
  };
  const t0 = new Date('2026-12-05T10:00:00.000Z');

  for (let i = 0; i < PSAD_MAX_FAILED_ATTEMPTS; i += 1) {
    const update = buildFailedPinAttemptUpdate(state, { now: new Date(t0.getTime() + i * 1000) });
    state = { ...state, ...update };
  }

  assert.equal(state.failedAttempts, PSAD_MAX_FAILED_ATTEMPTS);
  assert.ok(state.lockedUntil instanceof Date);

  const blocked = evaluatePsadBruteForceState(state, { now: new Date(t0.getTime() + 10_000) });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.reason, 'LOCKED');
  assert.ok(blocked.retryAfterSeconds > 0);

  // After lockout expiry, state unblocks and resets cleanly on auth success
  const afterExpiry = evaluatePsadBruteForceState(state, {
    now: new Date(state.lockedUntil.getTime() + 1000)
  });
  assert.equal(afterExpiry.blocked, false);

  const cleared = buildSuccessfulPinAuthUpdate({ now: new Date(state.lockedUntil.getTime() + 1000) });
  assert.equal(cleared.failedAttempts, 0);
  assert.equal(cleared.lockedUntil, null);
});

test('canActorResetStaffPsadPin enforces INSTITUTION_ADMIN institution-wide and DEPARTMENT_MANAGER scoped authority', () => {
  assert.equal(
    canActorResetStaffPsadPin({
      actorRole: 'INSTITUTION_ADMIN',
      actorManagedDepartments: null,
      staffDepartment: 'Kewangan'
    }),
    true
  );
  assert.equal(
    canActorResetStaffPsadPin({
      actorRole: 'DEPARTMENT_MANAGER',
      actorManagedDepartments: ['Akademik', 'IT'],
      staffDepartment: 'Akademik'
    }),
    true
  );
  assert.equal(
    canActorResetStaffPsadPin({
      actorRole: 'DEPARTMENT_MANAGER',
      actorManagedDepartments: ['Akademik'],
      staffDepartment: 'Kewangan'
    }),
    false
  );
  assert.equal(
    canActorResetStaffPsadPin({
      actorRole: 'OPERATOR',
      actorManagedDepartments: null,
      staffDepartment: 'Akademik'
    }),
    false
  );
});

test('firestore.rules and firebase-blueprint.json lock down psadCredentials, publicReportSlugs, staff email, and attendanceDeclarations', () => {
  assert.match(rulesSource, /match \/publicReportSlugs\/\{reportSlug\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesSource, /match \/psadCredentials\/\{staffId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesSource, /match \/psadStaffEmailMappings\/\{mappingId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesSource, /match \/psadCredentialAudit\/\{auditId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesSource, /match \/psadLoginRateLimits\/\{bucketId\}[\s\S]*?allow read, write: if false;/);
  assert.match(rulesSource, /function isValidNormalizedEmail\(email\)/);
  assert.match(rulesSource, /match \/attendanceDeclarations\/\{recordId\}[\s\S]*?allow create, update, delete: if false;/);

  const blueprint = JSON.parse(blueprintSource);
  assert.equal(blueprint.entities.Staff.properties.email.minLength, 5);
  assert.ok(blueprint.entities.Event.properties.reportSlug);
  assert.ok(blueprint.entities.PsadCredential);
  assert.ok(blueprint.entities.PublicReportSlug);
  assert.ok(blueprint.entities.AttendanceDeclaration);
});
