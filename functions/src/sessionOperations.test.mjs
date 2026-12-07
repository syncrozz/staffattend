import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSessionOperationAvailable,
  executeDeleteSessionOperation,
  executeUpdateSessionNameOperation
} from './sessionOperations.js';

const DELETE_FIELD = Symbol('delete-field');
const institutionId = 'inst_a';
const eventId = 'event_a';
const slug = 'safe_report_slug_123456';
const eventPath = `institutions/${institutionId}/events/${eventId}`;
const recordsPath = `institutions/${institutionId}/attendanceRecords`;
const remarksPath = `institutions/${institutionId}/attendanceRemarks`;
const mapPath = `publicReportSlugs/${slug}`;

class FakeHttpsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

class FakeFirestore {
  constructor(seed = {}) {
    this.store = new Map(Object.entries(structuredClone(seed)));
    this.queryHook = null;
  }

  snapshot(path) {
    const value = this.store.get(path);
    return { exists: value !== undefined, id: path.split('/').at(-1), data: () => value === undefined ? undefined : structuredClone(value) };
  }

  doc(path) {
    const db = this;
    return {
      path,
      id: path.split('/').at(-1),
      collection(name) { return db.collection(`${path}/${name}`); },
      async get() { return db.snapshot(path); }
    };
  }

  collection(path) {
    const db = this;
    return {
      path,
      doc(id) { return db.doc(`${path}/${id}`); },
      where(field, operator, value) {
        assert.equal(operator, '==');
        return makeQuery(db, path, field, value);
      },
      limit(count) { return makeQuery(db, path, null, null).limit(count); },
      get() { return makeQuery(db, path, null, null).get(); }
    };
  }

  async runTransaction(callback) {
    const writes = [];
    const transaction = {
      async get(ref) { return thisDb.snapshot(ref.path); },
      update(ref, patch) {
        writes.push({ type: 'update', ref, patch: Object.fromEntries(Object.entries(patch).map(([key, value]) => [key, value === DELETE_FIELD ? value : structuredClone(value)])) });
      },
      delete(ref) { writes.push({ type: 'delete', ref }); }
    };
    const thisDb = this;
    const result = await callback(transaction);
    for (const write of writes) {
      if (write.type === 'delete') {
        this.store.delete(write.ref.path);
        continue;
      }
      const existing = this.store.get(write.ref.path);
      if (existing === undefined) throw new Error(`Missing doc ${write.ref.path}`);
      const next = structuredClone(existing);
      for (const [key, value] of Object.entries(write.patch)) {
        if (value === DELETE_FIELD) delete next[key];
        else next[key] = structuredClone(value);
      }
      this.store.set(write.ref.path, next);
    }
    return result;
  }

  async recursiveDelete(ref) {
    for (const path of this.store.keys()) {
      if (path === ref.path || path.startsWith(`${ref.path}/`)) this.store.delete(path);
    }
  }
}

function makeQuery(db, path, field, value, count = Number.MAX_SAFE_INTEGER, cursor = null) {
  return {
    where(nextField, operator, nextValue) {
      assert.equal(operator, '==');
      return makeQuery(db, path, nextField, nextValue, count, cursor);
    },
    limit(nextCount) { return makeQuery(db, path, field, value, nextCount, cursor); },
    startAfter(document) { return makeQuery(db, path, field, value, count, document.id); },
    async get() {
      if (db.queryHook) await db.queryHook(path);
      const prefix = `${path}/`;
      const entries = [...db.store.entries()]
        .filter(([key, data]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/') && (field === null || data[field] === value))
        .sort(([a], [b]) => a.localeCompare(b));
      const afterCursor = cursor ? entries.filter(([key]) => key.slice(prefix.length).localeCompare(cursor) > 0) : entries;
      const selected = afterCursor.slice(0, count);
      return { docs: selected.map(([key, data]) => ({ id: key.slice(prefix.length), ref: db.doc(key), data: () => structuredClone(data) })) };
    }
  };
}

function createSeed(recordCount = 3) {
  const seed = {
    [eventPath]: { id: eventId, institutionId, name: 'Old title', status: 'CLOSED', closedAt: 'closed', reportSlug: slug },
    [mapPath]: { reportSlug: slug, institutionId, eventId }
  };
  for (let i = 0; i < recordCount; i += 1) {
    const staffId = `staff_${String(i).padStart(3, '0')}`;
    seed[`${recordsPath}/${eventId}__${staffId}`] = { eventId, institutionId, staffId, eventName: 'Old title', attendanceStatus: 'PRESENT' };
    seed[`${remarksPath}/${eventId}__${staffId}`] = { eventId, institutionId, staffId, remark: `remark ${i}` };
  }
  return seed;
}

const operationDependencies = (db, extra = {}) => ({
  db,
  institutionId,
  eventId,
  actor: { role: 'INSTITUTION_ADMIN' },
  actorUid: 'admin_uid',
  assertCanManageEvent: (actor, uid, event) => {
    assert.equal(actor.role, 'INSTITUTION_ADMIN');
    assert.equal(uid, 'admin_uid');
    assert.equal(event.institutionId, institutionId);
  },
  serverTimestamp: () => 'SERVER_TIME',
  deleteField: () => DELETE_FIELD,
  activationLockRef: db.doc(`institutions/${institutionId}/events/${eventId}/_system/activation`),
  activationLockTtlMs: 60_000,
  HttpsErrorCtor: FakeHttpsError,
  ...extra
});

async function attemptArchive(db) {
  return db.runTransaction(async (transaction) => {
    const eventRef = db.doc(eventPath);
    const snapshot = await transaction.get(eventRef);
    assertSessionOperationAvailable(snapshot.data(), FakeHttpsError);
    transaction.update(eventRef, { status: 'ARCHIVED' });
  });
}

test('rename holds an event operation lock so a concurrent archive cannot interleave with record updates', async () => {
  const db = new FakeFirestore(createSeed(3));
  let archiveError;
  let attempted = false;
  db.queryHook = async (path) => {
    if (attempted || path !== recordsPath) return;
    attempted = true;
    try { await attemptArchive(db); } catch (error) { archiveError = error; }
  };

  await executeUpdateSessionNameOperation(operationDependencies(db, { name: 'New title', writeAudit: () => {} }));

  assert.equal(attempted, true);
  assert.equal(archiveError?.code, 'failed-precondition');
  assert.equal(db.store.get(eventPath).status, 'CLOSED');
  assert.equal(db.store.get(eventPath).name, 'New title');
  assert.equal('maintenanceOperation' in db.store.get(eventPath), false);
  for (const [, record] of [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`))) {
    assert.equal(record.eventName, 'New title');
  }
});

test('rename attempted after archive is rejected without changing archived attendance data', async () => {
  const db = new FakeFirestore(createSeed(2));
  await attemptArchive(db);
  const before = [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`));

  await assert.rejects(
    executeUpdateSessionNameOperation(operationDependencies(db, { name: 'New title', writeAudit: () => {} })),
    (error) => error.code === 'failed-precondition'
  );

  assert.equal(db.store.get(eventPath).status, 'ARCHIVED');
  assert.deepEqual([...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`)), before);
});

test('delete locks lifecycle before cleanup so a concurrent archive cannot race its destructive stages', async () => {
  const db = new FakeFirestore(createSeed(3));
  let archiveError;
  let attempted = false;
  db.queryHook = async (path) => {
    if (attempted || path !== recordsPath) return;
    attempted = true;
    try { await attemptArchive(db); } catch (error) { archiveError = error; }
  };

  await executeDeleteSessionOperation(operationDependencies(db));

  assert.equal(attempted, true);
  assert.equal(archiveError?.code, 'failed-precondition');
  assert.equal(db.store.has(eventPath), false);
  assert.equal(db.store.has(mapPath), false);
  assert.equal([...db.store.keys()].some((path) => path.startsWith(`${recordsPath}/`)), false);
  assert.equal([...db.store.keys()].some((path) => path.startsWith(`${remarksPath}/`)), false);
});

test('delete attempted after archive rejects and leaves event, mapping, records and remarks intact', async () => {
  const db = new FakeFirestore(createSeed(2));
  await attemptArchive(db);
  const before = [...db.store];

  await assert.rejects(
    executeDeleteSessionOperation(operationDependencies(db)),
    (error) => error.code === 'failed-precondition'
  );

  assert.equal(db.store.get(eventPath).status, 'ARCHIVED');
  assert.deepEqual([...db.store], before);
});

test('normal rename and deletion remain functional; a failed staged operation can be retried safely', async () => {
  const db = new FakeFirestore(createSeed(3));
  let auditCount = 0;
  let failOnce = true;
  db.queryHook = async (path) => {
    if (path === recordsPath && failOnce) {
      failOnce = false;
      throw new Error('transient query failure');
    }
  };

  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'New title', writeAudit: () => { auditCount += 1; }
  })), /transient query failure/);
  assert.equal(db.store.get(eventPath).name, 'New title');
  assert.equal(db.store.get(eventPath).maintenanceOperation.type, 'RENAME');
  await assert.rejects(attemptArchive(db), (error) => error.code === 'failed-precondition');

  db.queryHook = null;
  await executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'New title', writeAudit: () => { auditCount += 1; }
  }));
  assert.equal(auditCount, 1);
  assert.equal('maintenanceOperation' in db.store.get(eventPath), false);
  for (const [, record] of [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`))) assert.equal(record.eventName, 'New title');

  await executeDeleteSessionOperation(operationDependencies(db));
  assert.equal(db.store.has(eventPath), false);
  assert.equal(db.store.has(mapPath), false);
});

test('partial deletion failure leaves a closed locked session and can resume without permitting archive', async () => {
  const db = new FakeFirestore(createSeed(2));
  let failed = false;
  db.queryHook = async (path) => {
    if (!failed && path === remarksPath) {
      failed = true;
      throw new Error('transient remarks query failure');
    }
  };

  await assert.rejects(executeDeleteSessionOperation(operationDependencies(db)), /transient remarks query failure/);
  assert.equal(db.store.get(eventPath).status, 'CLOSED');
  assert.equal(db.store.get(eventPath).maintenanceOperation.type, 'DELETE');
  assert.equal(db.store.has(mapPath), false);
  assert.equal([...db.store.keys()].some((path) => path.startsWith(`${recordsPath}/`)), false);
  assert.equal([...db.store.keys()].some((path) => path.startsWith(`${remarksPath}/`)), true);
  await assert.rejects(attemptArchive(db), (error) => error.code === 'failed-precondition');

  db.queryHook = null;
  await executeDeleteSessionOperation(operationDependencies(db));
  assert.equal(db.store.has(eventPath), false);
  assert.equal(db.store.has(mapPath), false);
  assert.equal([...db.store.keys()].some((path) => path.startsWith(`${remarksPath}/`)), false);
});

test('interrupted rename recovery resumes only the stored target and updates every stored record', async () => {
  const db = new FakeFirestore(createSeed(3));
  let failed = false;
  db.queryHook = async (path) => {
    if (path === recordsPath && !failed) {
      failed = true;
      throw new Error('interrupted rename');
    }
  };
  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Original target', writeAudit: () => {}
  })), /interrupted rename/);
  db.queryHook = null;
  const { executeResumeSessionNameOperation } = await import('./sessionOperations.js');

  const result = await executeResumeSessionNameOperation(operationDependencies(db));

  assert.deepEqual(result, { eventId, name: 'Original target', resumed: true });
  assert.equal(db.store.get(eventPath).name, 'Original target');
  assert.equal('maintenanceOperation' in db.store.get(eventPath), false);
  for (const [, record] of [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`))) {
    assert.equal(record.eventName, 'Original target');
  }
});

test('an active rename cannot be replaced with a user-supplied target', async () => {
  const db = new FakeFirestore(createSeed(2));
  let failed = false;
  db.queryHook = async (path) => {
    if (path === recordsPath && !failed) {
      failed = true;
      throw new Error('interrupted rename');
    }
  };
  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Original target', writeAudit: () => {}
  })), /interrupted rename/);
  db.queryHook = null;

  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Replacement target', writeAudit: () => {}
  })), (error) => error.code === 'failed-precondition');

  assert.equal(db.store.get(eventPath).name, 'Original target');
  assert.equal(db.store.get(eventPath).maintenanceOperation.targetName, 'Original target');
  for (const [, record] of [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`))) {
    assert.equal(record.eventName, 'Old title');
  }
});

test('repeated rename recovery is idempotent after the marker has been released', async () => {
  const db = new FakeFirestore(createSeed(2));
  await executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Original target', writeAudit: () => {}
  }));
  const { executeResumeSessionNameOperation } = await import('./sessionOperations.js');
  const first = await executeResumeSessionNameOperation(operationDependencies(db));
  const stateAfterFirst = [...db.store].map(([path, data]) => [path, structuredClone(data)]);

  const second = await executeResumeSessionNameOperation(operationDependencies(db));

  assert.deepEqual(first, { eventId, name: 'Original target', resumed: false });
  assert.deepEqual(second, first);
  assert.deepEqual([...db.store], stateAfterFirst);
});

test('unauthorized user cannot resume a pending rename or alter stored data', async () => {
  const db = new FakeFirestore(createSeed(2));
  let failed = false;
  db.queryHook = async (path) => {
    if (path === recordsPath && !failed) {
      failed = true;
      throw new Error('interrupted rename');
    }
  };
  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Original target', writeAudit: () => {}
  })), /interrupted rename/);
  db.queryHook = null;
  const before = [...db.store].map(([path, data]) => [path, structuredClone(data)]);
  const { executeResumeSessionNameOperation } = await import('./sessionOperations.js');
  const dependencies = operationDependencies(db, {
    assertCanManageEvent: () => { throw new FakeHttpsError('permission-denied', 'not authorized'); }
  });

  await assert.rejects(executeResumeSessionNameOperation(dependencies), (error) => error.code === 'permission-denied');

  assert.deepEqual([...db.store], before);
});

test('failed rename recovery retains its original marker and can be retried safely', async () => {
  const db = new FakeFirestore(createSeed(2));
  let initialFailure = false;
  db.queryHook = async (path) => {
    if (path === recordsPath && !initialFailure) {
      initialFailure = true;
      throw new Error('initial interruption');
    }
  };
  await assert.rejects(executeUpdateSessionNameOperation(operationDependencies(db, {
    name: 'Original target', writeAudit: () => {}
  })), /initial interruption/);
  const { executeResumeSessionNameOperation } = await import('./sessionOperations.js');
  let recoveryFailure = false;
  db.queryHook = async (path) => {
    if (path === recordsPath && !recoveryFailure) {
      recoveryFailure = true;
      throw new Error('recovery interrupted');
    }
  };

  await assert.rejects(executeResumeSessionNameOperation(operationDependencies(db)), /recovery interrupted/);

  assert.equal(db.store.get(eventPath).maintenanceOperation.type, 'RENAME');
  assert.equal(db.store.get(eventPath).maintenanceOperation.targetName, 'Original target');
  db.queryHook = null;
  const result = await executeResumeSessionNameOperation(operationDependencies(db));
  assert.deepEqual(result, { eventId, name: 'Original target', resumed: true });
  assert.equal('maintenanceOperation' in db.store.get(eventPath), false);
  for (const [, record] of [...db.store].filter(([path]) => path.startsWith(`${recordsPath}/`))) {
    assert.equal(record.eventName, 'Original target');
  }
});
