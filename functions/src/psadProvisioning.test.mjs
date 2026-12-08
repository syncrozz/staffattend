import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  activatePsadCredentialForVerifiedEmail,
  assertRecentPsadActivationAuthTime,
  assertVerifiedPsadActivationIdentity,
  normalizePsadStaffEmail,
  provisionPsadStaffCredential
} from './psadProvisioning.js';

function createMemoryFirestore(seed = {}) {
  const store = new Map(Object.entries(seed));
  let transactionTail = Promise.resolve();
  const makeSnapshot = (path) => ({
    id: path.split('/').at(-1),
    ref: doc(path),
    exists: store.has(path),
    data: () => (store.has(path) ? structuredClone(store.get(path)) : undefined)
  });
  const doc = (path) => ({ path });
  const collection = (path) => ({ path, isCollection: true });
  const db = {
    doc,
    collection,
    _store: store,
    async runTransaction(callback) {
      const result = transactionTail.then(async () => {
        const writes = [];
        const tx = {
          async get(ref) {
            if (ref.isCollection) {
              const prefix = `${ref.path}/`;
              const docs = [...store.keys()]
                .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes('/'))
                .map(makeSnapshot);
              return { docs, size: docs.length, empty: docs.length === 0 };
            }
            return makeSnapshot(ref.path);
          },
          set(ref, data, options = {}) { writes.push(() => store.set(ref.path, options.merge ? { ...(store.get(ref.path) || {}), ...structuredClone(data) } : structuredClone(data))); },
          create(ref, data) { writes.push(() => { if (store.has(ref.path)) throw new Error('already exists'); store.set(ref.path, structuredClone(data)); }); },
          delete(ref) { writes.push(() => store.delete(ref.path)); }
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

const staff = (id, institutionId, email, status = 'ACTIVE') => ({
  id, institutionId, email, status, name: `Staff ${id}`, department: 'Akademik'
});

test('email normalization is canonical and duplicate active mappings are detected case-insensitively', async () => {
  assert.equal(normalizePsadStaffEmail('  STAFF@Example.ORG '), 'staff@example.org');
  const db = createMemoryFirestore({
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'staff@example.org'),
    'institutions/inst_a/staff/ST002': staff('ST002', 'inst_a', ' STAFF@EXAMPLE.ORG ')
  });
  const result = await provisionPsadStaffCredential({ db, institutionId: 'inst_a', staffId: 'ST001', pepper: 'x'.repeat(40) });
  assert.equal(result.status, 'DUPLICATE');
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST001'), false);
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST002'), false);
  const auditCount = [...db._store.keys()].filter((path) => path.includes('/psadCredentialAudit/')).length;
  await provisionPsadStaffCredential({ db, institutionId: 'inst_a', staffId: 'ST001', pepper: 'x'.repeat(40) });
  assert.equal([...db._store.keys()].filter((path) => path.includes('/psadCredentialAudit/')).length, auditCount);
  db._store.delete('institutions/inst_a/staff/ST002');
  assert.equal((await provisionPsadStaffCredential({ db, institutionId: 'inst_a', staffId: 'ST001', pepper: 'x'.repeat(40) })).status, 'PROVISIONED');
  assert.equal([...db._store.entries()].some(([path, value]) =>
    path.includes('/psadStaffEmailMappings/') && value.staffId === 'ST001' && value.status === 'UNIQUE'
  ), true);
});

test('activation identity requires an enabled verified account matching the registered email', () => {
  const identity = {
    uid: 'uid_staff_1',
    email: 'staff@example.org',
    emailVerified: true,
    disabled: false,
    providerData: [{ providerId: 'google.com' }]
  };
  assert.equal(assertVerifiedPsadActivationIdentity(identity, ' STAFF@EXAMPLE.ORG '), 'staff@example.org');
  assert.throws(() => assertVerifiedPsadActivationIdentity({ ...identity, emailVerified: false }, 'staff@example.org'), /verified/i);
  assert.throws(() => assertVerifiedPsadActivationIdentity(identity, 'other@example.org'), /does not match/i);
  assert.equal(assertVerifiedPsadActivationIdentity({ ...identity, providerData: [{ providerId: 'password' }] }, 'staff@example.org'), 'staff@example.org');
  assert.throws(() => assertVerifiedPsadActivationIdentity({ ...identity, disabled: true }, 'staff@example.org'), /enabled/i);
});

test('activation requires recent authentication and rejects expired, future or missing auth_time', () => {
  const now = Date.parse('2026-12-07T00:00:00Z');
  assert.equal(assertRecentPsadActivationAuthTime(now / 1000, { now }), now);
  assert.throws(() => assertRecentPsadActivationAuthTime((now - 11 * 60 * 1000) / 1000, { now }), /Recent Firebase authentication/);
  assert.throws(() => assertRecentPsadActivationAuthTime((now + 1000) / 1000, { now }), /Recent Firebase authentication/);
  assert.throws(() => assertRecentPsadActivationAuthTime(undefined, { now }), /Recent Firebase authentication/);
});

test('new and existing active staff are provisioned idempotently; inactive staff never receive credentials', async () => {
  const db = createMemoryFirestore({
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'one@example.org'),
    'institutions/inst_a/staff/ST002': staff('ST002', 'inst_a', 'two@example.org'),
    'institutions/inst_a/staff/ST003': staff('ST003', 'inst_a', 'inactive@example.org', 'INACTIVE')
  });
  const args = { db, institutionId: 'inst_a', pepper: 'test-pepper'.repeat(4) };
  const first = await provisionPsadStaffCredential({ ...args, staffId: 'ST001' });
  const original = db._store.get('institutions/inst_a/psadCredentials/ST001');
  assert.deepEqual(Object.keys(first), ['status']);
  await provisionPsadStaffCredential({ ...args, staffId: 'ST001' });
  const second = await provisionPsadStaffCredential({ ...args, staffId: 'ST002' });
  const inactive = await provisionPsadStaffCredential({ ...args, staffId: 'ST003' });

  assert.equal(first.status, 'PROVISIONED');
  assert.equal(second.status, 'PROVISIONED');
  assert.equal(inactive.status, 'INACTIVE');
  assert.equal(db._store.get('institutions/inst_a/psadCredentials/ST001').pinHash, original.pinHash);
  assert.equal(db._store.get('institutions/inst_a/psadCredentials/ST001').activationStatus, 'PENDING_EMAIL_VERIFICATION');
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST003'), false);
  const auditEntries = [...db._store.entries()].filter(([path]) => path.includes('/psadCredentialAudit/'));
  assert.ok(auditEntries.length >= 2);
  assert.doesNotMatch(JSON.stringify(auditEntries), /one@example|two@example|pinHash|pinSalt|test-pepper/i);
});

test('missing pepper prevents active credential creation without leaking credential material', async () => {
  const db = createMemoryFirestore({
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'one@example.org')
  });
  await assert.rejects(
    provisionPsadStaffCredential({ db, institutionId: 'inst_a', staffId: 'ST001' }),
    /PSAD_PIN_PEPPER must be configured/
  );
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST001'), false);
  assert.equal([...db._store.keys()].some((path) => path.includes('/psadCredentialAudit/')), false);
});

test('changing the registered email invalidates activation and rotates the initial credential', async () => {
  const db = createMemoryFirestore({
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'before@example.org')
  });
  const args = { db, institutionId: 'inst_a', staffId: 'ST001', pepper: 'test-pepper'.repeat(4) };
  await provisionPsadStaffCredential(args);
  const priorCredential = db._store.get('institutions/inst_a/psadCredentials/ST001');
  db._store.set('institutions/inst_a/staff/ST001', staff('ST001', 'inst_a', 'after@example.org'));
  assert.equal((await provisionPsadStaffCredential(args)).status, 'PROVISIONED');
  const nextCredential = db._store.get('institutions/inst_a/psadCredentials/ST001');
  assert.notEqual(nextCredential.pinHash, priorCredential.pinHash);
  assert.equal(nextCredential.pinVersion, priorCredential.pinVersion + 1);
  assert.equal(nextCredential.activationStatus, 'PENDING_EMAIL_VERIFICATION');
  assert.equal(nextCredential.activatedUid, null);
  assert.equal([...db._store.entries()].some(([path, value]) => path.includes('/psadStaffEmailMappings/') && value.status === 'UNIQUE' && value.staffId === 'ST001'), true);
});

test('concurrent provisioning serializes duplicate emails and never provisions either mapping', async () => {
  const db = createMemoryFirestore({
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'same@example.org'),
    'institutions/inst_a/staff/ST002': staff('ST002', 'inst_a', 'SAME@example.org')
  });
  const args = { db, institutionId: 'inst_a', pepper: 'test-pepper'.repeat(4) };
  const results = await Promise.allSettled([
    provisionPsadStaffCredential({ ...args, staffId: 'ST001' }),
    provisionPsadStaffCredential({ ...args, staffId: 'ST002' })
  ]);
  assert.ok(results.every((result) => result.status === 'fulfilled' && result.value.status === 'DUPLICATE'));
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST001'), false);
  assert.equal(db._store.has('institutions/inst_a/psadCredentials/ST002'), false);
});

test('verified activation is tenant-scoped, single-use and idempotent only for the same Firebase UID', async () => {
  const db = createMemoryFirestore({
    'institutions/inst_a': { id: 'inst_a', status: 'ACTIVE' },
    'institutions/inst_b': { id: 'inst_b', status: 'ACTIVE' },
    'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'staff@example.org'),
    'institutions/inst_a/psadCredentials/ST001': {
      staffId: 'ST001', institutionId: 'inst_a',
      emailDigest: createHash('sha256').update('staff@example.org').digest('hex'),
      activationStatus: 'PENDING_EMAIL_VERIFICATION', mustChangePin: true
    },
    'institutions/inst_b/staff/ST009': staff('ST009', 'inst_b', 'staff@example.org')
  });
  const activation = {
    db, institutionId: 'inst_a', email: 'staff@example.org', uid: 'uid_staff_1',
    now: new Date('2026-12-07T00:00:00Z')
  };
  assert.deepEqual(await activatePsadCredentialForVerifiedEmail(activation), { status: 'ACTIVATED', staffId: 'ST001' });
  assert.deepEqual(await activatePsadCredentialForVerifiedEmail(activation), { status: 'ALREADY_ACTIVE', staffId: 'ST001' });
  await assert.rejects(activatePsadCredentialForVerifiedEmail({ ...activation, uid: 'uid_other' }), /already been activated/i);
  assert.equal(db._store.get('institutions/inst_a/psadCredentials/ST001').activatedUid, 'uid_staff_1');
  assert.equal(db._store.has('institutions/inst_b/psadCredentials/ST009'), false);
});

test('suspended or missing institution cannot activate PSAD credentials', async () => {
  for (const status of ['SUSPENDED', null]) {
    const db = createMemoryFirestore({
      ...(status === null ? {} : { 'institutions/inst_a': { id: 'inst_a', status } }),
      'institutions/inst_a/staff/ST001': staff('ST001', 'inst_a', 'staff@example.org'),
      'institutions/inst_a/psadCredentials/ST001': {
        staffId: 'ST001', institutionId: 'inst_a',
        emailDigest: createHash('sha256').update('staff@example.org').digest('hex'),
        activationStatus: 'PENDING_EMAIL_VERIFICATION', mustChangePin: true
      }
    });
    await assert.rejects(
      activatePsadCredentialForVerifiedEmail({
        db, institutionId: 'inst_a', email: 'staff@example.org', uid: 'uid_staff_1',
        now: new Date('2026-12-07T00:00:00Z')
      }),
      /unavailable or inactive/i
    );
    assert.equal(
      db._store.get('institutions/inst_a/psadCredentials/ST001').activationStatus,
      'PENDING_EMAIL_VERIFICATION'
    );
  }
});
