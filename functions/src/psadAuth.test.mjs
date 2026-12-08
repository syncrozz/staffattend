import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildInitialPsadCredential } from './psadSecurity.js';
import {
  authenticatePsadPin,
  changePsadStaffPin,
  requirePsadStaffSession
} from './psadAuth.js';

function createMemoryFirestore(seed = {}) {
  const store = new Map(Object.entries(seed));
  let transactionTail = Promise.resolve();
  const doc = (path) => ({ path });
  const collection = (path) => ({ path, isCollection: true });
  const makeSnapshot = (path) => ({
    id: path.split('/').at(-1),
    ref: doc(path),
    exists: store.has(path),
    data: () => (store.has(path) ? structuredClone(store.get(path)) : undefined)
  });
  const db = {
    doc,
    collection,
    _store: store,
    async runTransaction(callback) {
      const result = transactionTail.then(async () => {
        const writes = [];
        let writeStarted = false;
        const tx = {
          async get(ref) {
            if (writeStarted) throw new Error('Firestore transactions require reads before writes.');
            if (ref.isCollection) {
              const prefix = `${ref.path}/`;
              const docs = [...store.keys()]
                .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
                .map(makeSnapshot);
              return { docs, size: docs.length, empty: docs.length === 0 };
            }
            return makeSnapshot(ref.path);
          },
          set(ref, data, options = {}) {
            writeStarted = true;
            writes.push(() => store.set(ref.path, options.merge
              ? { ...(store.get(ref.path) || {}), ...structuredClone(data) }
              : structuredClone(data)));
          },
          update(ref, data) {
            writeStarted = true;
            writes.push(() => {
              if (!store.has(ref.path)) throw new Error(`Document does not exist: ${ref.path}`);
              store.set(ref.path, { ...store.get(ref.path), ...structuredClone(data) });
            });
          },
          create(ref, data) {
            writeStarted = true;
            writes.push(() => {
              if (store.has(ref.path)) throw new Error(`Document already exists: ${ref.path}`);
              store.set(ref.path, structuredClone(data));
            });
          },
          delete(ref) { writeStarted = true; writes.push(() => store.delete(ref.path)); }
        };
        const value = await callback(tx);
        writes.forEach((write) => write());
        return value;
      });
      transactionTail = result.catch(() => {});
      return result;
    }
  };
  return db;
}

const institutionId = 'inst_a';
const staffId = 'ST001';
const email = 'staff@example.org';
const uid = 'uid_staff_1';
const pepper = 'phase-two-test-pepper'.repeat(2);
const staffPath = `institutions/${institutionId}/staff/${staffId}`;
const credentialPath = `institutions/${institutionId}/psadCredentials/${staffId}`;

async function createFixture({ status = 'ACTIVE', emailValue = email, pin = '1234', mustChangePin = true } = {}) {
  const initial = await buildInitialPsadCredential({ institutionId, staffId, pepper });
  return createMemoryFirestore({
    [staffPath]: { id: staffId, institutionId, email: emailValue, status, department: 'Akademik' },
    [credentialPath]: {
      ...initial,
      emailDigest: createHash('sha256').update(email).digest('hex'),
      activationStatus: 'ACTIVE',
      activatedUid: uid,
      activatedAt: new Date('2026-12-08T00:00:00Z'),
      mustChangePin
    }
  });
}

function createAuthStub() {
  return {
    issued: [],
    async getUser(tokenUid) {
      return { uid: tokenUid, email, emailVerified: true, disabled: false };
    },
    async createCustomToken(tokenUid, claims) {
      this.issued.push({ uid: tokenUid, claims: structuredClone(claims) });
      return `custom-token-${this.issued.length}`;
    }
  };
}

function loginArgs(db, auth, overrides = {}) {
  return {
    db, auth, institutionId, email, pin: '1234', pepper, ipAddress: '203.0.113.8',
    now: new Date('2026-12-08T01:00:00Z'), ...overrides
  };
}

test('correct PIN issues a PSAD-only custom token; unknown email and wrong PIN have the same safe failure', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  const result = await authenticatePsadPin(loginArgs(db, auth));
  assert.deepEqual(result, { customToken: 'custom-token-1', mustChangePin: true, credentialVersion: 1 });
  assert.deepEqual(auth.issued[0], {
    uid,
    claims: { psadSession: true, institutionId, staffId, credentialVersion: 1, mustChangePin: true }
  });
  assert.doesNotMatch(JSON.stringify(result), /pinHash|pinSalt|pepper|email|staffId|institutionId/i);

  await assert.rejects(
    authenticatePsadPin(loginArgs(db, auth, { pin: '9999' })),
    (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
  );
  await assert.rejects(
    authenticatePsadPin(loginArgs(db, auth, { email: 'missing@example.org', pin: '1234' })),
    (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
  );
});

test('five concurrent incorrect PIN attempts are serialized into lockout and the next login is blocked', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  const attempts = await Promise.allSettled(Array.from({ length: 5 }, (_, index) =>
    authenticatePsadPin(loginArgs(db, auth, {
      pin: '9999',
      ipAddress: `203.0.113.${index + 1}`,
      now: new Date(Date.parse('2026-12-08T01:00:00Z') + index * 1000)
    }))
  ));
  assert.ok(attempts.every((attempt) => attempt.status === 'rejected'));
  const credential = db._store.get(credentialPath);
  assert.equal(credential.failedAttempts, 5);
  assert.ok(credential.lockedUntil instanceof Date);
  await assert.rejects(
    authenticatePsadPin(loginArgs(db, auth)),
    (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
  );
  assert.equal(auth.issued.length, 0);
});

test('email and IP rate limit buckets throttle abuse without storing raw email or address', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await assert.rejects(authenticatePsadPin(loginArgs(db, auth, { pin: '9999' })), /Emel institusi atau PIN tidak sah/);
  }
  const rateRecords = [...db._store.entries()].filter(([path]) => path.includes('/psadLoginRateLimits/'));
  assert.ok(rateRecords.length >= 2);
  assert.doesNotMatch(JSON.stringify(rateRecords), /staff@example\.org|203\.0\.113\.8/i);
  await assert.rejects(authenticatePsadPin(loginArgs(db, auth, { pin: '1234' })), /Emel institusi atau PIN tidak sah/);
});

test('first-login token is restricted to PIN change; PIN change increments version and invalidates old PIN and token', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  await authenticatePsadPin(loginArgs(db, auth));
  const oldRequest = { auth: { uid, token: { ...auth.issued[0].claims, firebase: { sign_in_provider: 'custom' } } } };
  await assert.rejects(requirePsadStaffSession({ db, auth, request: oldRequest }), /Tukar PIN/i);

  const changed = await changePsadStaffPin({
    db, auth, request: oldRequest, currentPin: '1234', newPin: '7391', pepper,
    now: new Date('2026-12-08T01:02:00Z')
  });
  assert.equal(changed.mustChangePin, false);
  assert.equal(changed.credentialVersion, 2);
  assert.equal(db._store.get(credentialPath).pinVersion, 2);
  assert.equal(db._store.get(credentialPath).mustChangePin, false);
  await assert.rejects(requirePsadStaffSession({ db, auth, request: oldRequest }), /sesi PSAD tidak lagi sah/i);
  await assert.rejects(authenticatePsadPin(loginArgs(db, auth, { pin: '1234', ipAddress: '203.0.113.90' })), /Emel institusi atau PIN tidak sah/);
  const login = await authenticatePsadPin(loginArgs(db, auth, { pin: '7391', ipAddress: '203.0.113.91' }));
  assert.equal(login.mustChangePin, false);
});

test('stale, forged, cross-institution and non-PSAD sessions are rejected on every authenticated request', async () => {
  const db = await createFixture({ mustChangePin: false });
  const validRequest = { auth: { uid, token: {
    psadSession: true, institutionId, staffId, credentialVersion: 1, mustChangePin: false,
    firebase: { sign_in_provider: 'custom' }
  } } };
  const auth = createAuthStub();
  const session = await requirePsadStaffSession({ db, auth, request: validRequest });
  assert.equal(session.staff.id, staffId);

  await assert.rejects(requirePsadStaffSession({ db, auth, request: { auth: { uid, token: { ...validRequest.auth.token, psadSession: false } } } }), /sesi PSAD tidak sah/i);
  await assert.rejects(requirePsadStaffSession({ db, auth, request: { auth: { uid, token: { ...validRequest.auth.token, institutionId: 'inst_b' } } } }), /sesi PSAD tidak lagi sah/i);
  await assert.rejects(requirePsadStaffSession({ db, auth, request: { auth: { uid, token: { ...validRequest.auth.token, firebase: { sign_in_provider: 'google.com' } } } } }), /sesi PSAD tidak sah/i);

  db._store.set('institutions/inst_a/staff/ST002', { id: 'ST002', institutionId: 'inst_a', email, status: 'ACTIVE' });
  await assert.rejects(requirePsadStaffSession({ db, auth, request: validRequest }), /sesi PSAD tidak lagi sah/i);
});

test('inactive staff, pending email activation, missing pepper, and PIN reuse cannot authenticate or change PIN', async () => {
  const inactiveDb = await createFixture({ status: 'INACTIVE' });
  await assert.rejects(authenticatePsadPin(loginArgs(inactiveDb, createAuthStub())), /Emel institusi atau PIN tidak sah/);

  const pendingDb = await createFixture();
  pendingDb._store.get(credentialPath).activationStatus = 'PENDING_EMAIL_VERIFICATION';
  await assert.rejects(authenticatePsadPin(loginArgs(pendingDb, createAuthStub())), /Emel institusi atau PIN tidak sah/);

  const disabledAuth = createAuthStub();
  disabledAuth.getUser = async (tokenUid) => ({ uid: tokenUid, email, emailVerified: true, disabled: true });
  await assert.rejects(authenticatePsadPin(loginArgs(await createFixture(), disabledAuth)), /Emel institusi atau PIN tidak sah/);
  assert.equal(disabledAuth.issued.length, 0);

  const db = await createFixture();
  const auth = createAuthStub();
  await authenticatePsadPin(loginArgs(db, auth));
  const request = { auth: { uid, token: { ...auth.issued[0].claims, firebase: { sign_in_provider: 'custom' } } } };
  await assert.rejects(changePsadStaffPin({ db, auth, request, currentPin: '1234', newPin: '1234', pepper }), /1234/);
  await assert.rejects(changePsadStaffPin({ db, auth, request, currentPin: '0000', newPin: '7391', pepper }), /PIN semasa/i);
  await assert.rejects(authenticatePsadPin(loginArgs(db, auth, { pepper: undefined, ipAddress: '203.0.113.30' })), /PSAD_PIN_PEPPER/);
});
