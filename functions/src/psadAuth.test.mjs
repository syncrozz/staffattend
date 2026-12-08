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
const institutionPath = `institutions/${institutionId}`;
const staffPath = `institutions/${institutionId}/staff/${staffId}`;
const credentialPath = `institutions/${institutionId}/psadCredentials/${staffId}`;

async function createFixture({
  institutionStatus = 'ACTIVE',
  status = 'ACTIVE',
  emailValue = email,
  mustChangePin = true
} = {}) {
  const initial = await buildInitialPsadCredential({ institutionId, staffId, pepper });
  const seed = {
    ...(institutionStatus === null ? {} : {
      [institutionPath]: { id: institutionId, name: 'Institusi A', code: 'INSTA', status: institutionStatus }
    }),
    [staffPath]: { id: staffId, institutionId, email: emailValue, status, department: 'Akademik' },
    [credentialPath]: {
      ...initial,
      emailDigest: createHash('sha256').update(email).digest('hex'),
      activationStatus: 'ACTIVE',
      activatedUid: uid,
      activatedAt: new Date('2026-12-08T00:00:00Z'),
      mustChangePin
    }
  };
  return createMemoryFirestore(seed);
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

test('incorrect currentPin atomically increments failedAttempts, locks on 5/6 attempts, and blocks rotation even with correct currentPin', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  await authenticatePsadPin(loginArgs(db, auth));
  const request = { auth: { uid, token: { ...auth.issued[0].claims, firebase: { sign_in_provider: 'custom' } } } };
  const t0 = Date.parse('2026-12-08T02:00:00Z');

  // Spread attempts >60s apart so per-minute rate limit window expires and account lockout is specifically proven.
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await assert.rejects(
      changePsadStaffPin({
        db, auth, request, currentPin: '9999', newPin: '7391', pepper,
        now: new Date(t0 + attempt * 70 * 1000)
      }),
      (error) => error.code === 'permission-denied' && /PIN semasa/i.test(error.message)
    );
    assert.equal(db._store.get(credentialPath).failedAttempts, attempt);
  }
  const lockedCred = db._store.get(credentialPath);
  assert.equal(lockedCred.failedAttempts, 5);
  assert.ok(lockedCred.lockedUntil instanceof Date);
  const originalPinHash = lockedCred.pinHash;

  // 6th incorrect attempt while locked must reject without altering failedAttempts.
  await assert.rejects(
    changePsadStaffPin({
      db, auth, request, currentPin: '9999', newPin: '7391', pepper,
      now: new Date(t0 + 6 * 70 * 1000)
    }),
    (error) => error.code === 'permission-denied' && /dikunci/i.test(error.message)
  );
  assert.equal(db._store.get(credentialPath).failedAttempts, 5);

  // Even the correct currentPin cannot rotate PIN while locked.
  await assert.rejects(
    changePsadStaffPin({
      db, auth, request, currentPin: '1234', newPin: '7391', pepper,
      now: new Date(t0 + 6 * 70 * 1000 + 1000)
    }),
    (error) => error.code === 'permission-denied' && /dikunci/i.test(error.message)
  );
  assert.equal(db._store.get(credentialPath).pinVersion, 1);
  assert.equal(db._store.get(credentialPath).mustChangePin, true);
  assert.equal(db._store.get(credentialPath).pinHash, originalPinHash);
});

test('concurrent incorrect currentPin attempts serialize into lockout without bypass', async () => {
  const db = await createFixture();
  const auth = createAuthStub();
  await authenticatePsadPin(loginArgs(db, auth));
  const request = { auth: { uid, token: { ...auth.issued[0].claims, firebase: { sign_in_provider: 'custom' } } } };
  const now = new Date('2026-12-08T03:00:00Z');

  const results = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      changePsadStaffPin({ db, auth, request, currentPin: '9999', newPin: '7391', pepper, now })
    )
  );
  assert.ok(results.every((result) => result.status === 'rejected' && result.reason.code === 'permission-denied'));
  const credential = db._store.get(credentialPath);
  assert.equal(credential.failedAttempts, 5);
  assert.ok(credential.lockedUntil instanceof Date);
  assert.equal(credential.pinVersion, 1);
});

test('disabled, unverified, or mismatched Firebase account fails with generic error and preserves lockout counters', async () => {
  const expiredLock = new Date('2026-12-08T00:30:00Z');
  const loginTime = new Date('2026-12-08T01:00:00Z');

  for (const variant of [
    { email, emailVerified: true, disabled: true },
    { email, emailVerified: false, disabled: false },
    { email: 'other@example.org', emailVerified: true, disabled: false }
  ]) {
    const db = await createFixture();
    db._store.set(credentialPath, {
      ...db._store.get(credentialPath),
      failedAttempts: 4,
      lockedUntil: expiredLock
    });
    const auth = createAuthStub();
    auth.getUser = async (tokenUid) => ({ uid: tokenUid, ...variant });

    await assert.rejects(
      authenticatePsadPin(loginArgs(db, auth, { now: loginTime })),
      (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
    );
    assert.equal(auth.issued.length, 0);
    const cred = db._store.get(credentialPath);
    assert.equal(cred.failedAttempts, 4);
    assert.equal(cred.lockedUntil.getTime(), expiredLock.getTime());
  }
});

test('concurrent PIN change and login cannot bypass credential version checks', async () => {
  const db = await createFixture();
  const baseAuth = createAuthStub();
  await authenticatePsadPin(loginArgs(db, baseAuth));
  const v1Request = { auth: { uid, token: { ...baseAuth.issued[0].claims, firebase: { sign_in_provider: 'custom' } } } };

  // Test 1: Parallel changePsadStaffPin calls — only one succeeds and increments pinVersion to 2.
  const parallelChanges = await Promise.allSettled([
    changePsadStaffPin({ db, auth: baseAuth, request: v1Request, currentPin: '1234', newPin: '7391', pepper }),
    changePsadStaffPin({ db, auth: baseAuth, request: v1Request, currentPin: '1234', newPin: '8426', pepper })
  ]);
  const fulfilled = parallelChanges.filter((item) => item.status === 'fulfilled');
  const rejected = parallelChanges.filter((item) => item.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'unauthenticated');
  assert.equal(db._store.get(credentialPath).pinVersion, 2);

  // Test 2: Login paused after PIN verification rejects when PIN rotates concurrently before final transaction.
  const db2 = await createFixture();
  const auth2 = createAuthStub();
  let releaseGetUser;
  const pausedInAuth = new Promise((resolve) => { releaseGetUser = resolve; });
  let signalPaused;
  const reachedGetUser = new Promise((resolve) => { signalPaused = resolve; });
  const slowLoginAuth = {
    ...createAuthStub(),
    async getUser(tokenUid) {
      signalPaused();
      await pausedInAuth;
      return { uid: tokenUid, email, emailVerified: true, disabled: false };
    }
  };
  const loginFirst = await authenticatePsadPin(loginArgs(db2, auth2));
  const changeRequest = {
    auth: {
      uid,
      token: {
        psadSession: true,
        institutionId,
        staffId,
        credentialVersion: loginFirst.credentialVersion,
        mustChangePin: loginFirst.mustChangePin,
        firebase: { sign_in_provider: 'custom' }
      }
    }
  };
  const concurrentLogin = authenticatePsadPin(loginArgs(db2, slowLoginAuth, { ipAddress: '203.0.113.55' }));
  await reachedGetUser;
  await changePsadStaffPin({ db: db2, auth: auth2, request: changeRequest, currentPin: '1234', newPin: '7391', pepper });
  releaseGetUser();

  await assert.rejects(
    concurrentLogin,
    (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
  );
  assert.equal(slowLoginAuth.issued.length, 0);
  assert.equal(db2._store.get(credentialPath).pinVersion, 2);
});

test('suspended or missing institution blocks PIN login, session verification, and PIN change', async () => {
  for (const institutionStatus of ['SUSPENDED', null]) {
    const db = await createFixture({ institutionStatus, mustChangePin: false });
    const auth = createAuthStub();
    const request = {
      auth: {
        uid,
        token: {
          psadSession: true, institutionId, staffId, credentialVersion: 1, mustChangePin: false,
          firebase: { sign_in_provider: 'custom' }
        }
      }
    };
    await assert.rejects(
      authenticatePsadPin(loginArgs(db, auth)),
      (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
    );
    await assert.rejects(
      requirePsadStaffSession({ db, auth, request }),
      (error) => error.code === 'unauthenticated' && /sesi PSAD tidak lagi sah/i.test(error.message)
    );
    await assert.rejects(
      changePsadStaffPin({ db, auth, request, currentPin: '1234', newPin: '7391', pepper }),
      (error) => error.code === 'unauthenticated' && /sesi PSAD tidak lagi sah/i.test(error.message)
    );
    assert.equal(auth.issued.length, 0);
  }
});

test('missing or untrustworthy IP skips IP bucket instead of sharing unavailable bucket while keeping email rate limit and lockout', async () => {
  const db = await createFixture();
  const initial2 = await buildInitialPsadCredential({ institutionId, staffId: 'ST002', pepper });
  const email2 = 'staff2@example.org';
  db._store.set(`institutions/${institutionId}/staff/ST002`, {
    id: 'ST002', institutionId, email: email2, status: 'ACTIVE', department: 'Akademik'
  });
  db._store.set(`institutions/${institutionId}/psadCredentials/ST002`, {
    ...initial2,
    emailDigest: createHash('sha256').update(email2).digest('hex'),
    activationStatus: 'ACTIVE',
    activatedUid: 'uid_staff_2',
    activatedAt: new Date('2026-12-08T00:00:00Z'),
    mustChangePin: true
  });

  const auth = {
    issued: [],
    async getUser(tokenUid) {
      return {
        uid: tokenUid,
        email: tokenUid === 'uid_staff_2' ? email2 : email,
        emailVerified: true,
        disabled: false
      };
    },
    async createCustomToken(tokenUid, claims) {
      this.issued.push({ uid: tokenUid, claims: structuredClone(claims) });
      return `custom-token-${this.issued.length}`;
    }
  };

  for (const missingIp of [undefined, null, '', '   ', 'unavailable']) {
    await assert.rejects(
      authenticatePsadPin(loginArgs(db, auth, { pin: '9999', ipAddress: missingIp })),
      (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
    );
  }

  const ipBuckets = [...db._store.keys()].filter((path) => path.includes('/psadLoginRateLimits/ip_'));
  assert.equal(ipBuckets.length, 0);
  const emailBuckets = [...db._store.keys()].filter((path) => path.includes('/psadLoginRateLimits/email_'));
  assert.equal(emailBuckets.length, 1);

  // First staff email is now locked/rate-limited even with correct PIN and no IP.
  await assert.rejects(
    authenticatePsadPin(loginArgs(db, auth, { pin: '1234', ipAddress: undefined })),
    (error) => error.code === 'unauthenticated' && error.message === 'Emel institusi atau PIN tidak sah.'
  );

  // Another staff member without an IP is unaffected and still logs in cleanly.
  const otherLogin = await authenticatePsadPin(loginArgs(db, auth, { email: email2, pin: '1234', ipAddress: undefined }));
  assert.equal(otherLogin.credentialVersion, 1);
  assert.equal(auth.issued.length, 1);
});
