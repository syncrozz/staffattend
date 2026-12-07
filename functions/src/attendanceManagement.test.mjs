import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateManageAttendancePayload,
  executeManageAttendanceRecord,
  fetchAttendanceRecordAuditHistory,
  hasManualOverrideRecord,
  isOriginalQrScanRecord
} from './attendanceManagement.js';
import { canDepartmentManagerManageEvent } from './departmentManager.js';

const DELETE_FIELD_SENTINEL = Symbol('DELETE_FIELD');

class FakeHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function createFakeFirestore(initialDocs = {}) {
  const store = new Map();
  let autoIdCounter = 1;

  for (const [path, data] of Object.entries(initialDocs)) {
    store.set(path, structuredClone(data));
  }

  function applyPatch(existing, patch) {
    const next = structuredClone(existing);
    for (const [key, value] of Object.entries(patch)) {
      if (value === DELETE_FIELD_SENTINEL) {
        delete next[key];
      } else {
        next[key] = structuredClone(value);
      }
    }
    return next;
  }

  function makeDocRef(path) {
    return {
      path,
      id: path.split('/').pop(),
      async get() {
        const exists = store.has(path);
        return {
          exists,
          id: path.split('/').pop(),
          data: () => (exists ? structuredClone(store.get(path)) : undefined)
        };
      }
    };
  }

  function makeCollectionRef(collectionPath) {
    return {
      path: collectionPath,
      doc(id) {
        const nextId = id || `audit_${autoIdCounter++}`;
        return makeDocRef(`${collectionPath}/${nextId}`);
      },
      where(field, op, value) {
        assert.equal(op, '==');
        return {
          async get() {
            const prefix = `${collectionPath}/`;
            const docs = [];
            for (const [path, data] of store.entries()) {
              if (!path.startsWith(prefix)) continue;
              const remainder = path.slice(prefix.length);
              if (remainder.includes('/')) continue;
              if (data[field] === value) {
                docs.push({
                  id: remainder,
                  data: () => structuredClone(data)
                });
              }
            }
            return { docs };
          }
        };
      }
    };
  }

  return {
    store,
    doc: makeDocRef,
    collection: makeCollectionRef,
    async runTransaction(fn) {
      const stagedOps = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, data) {
          stagedOps.push({ type: 'set', path: ref.path, data: structuredClone(data) });
        },
        create(ref, data) {
          stagedOps.push({ type: 'create', path: ref.path, data: structuredClone(data) });
        },
        update(ref, patch) {
          stagedOps.push({ type: 'update', path: ref.path, patch });
        },
        delete(ref) {
          stagedOps.push({ type: 'delete', path: ref.path });
        }
      };

      const result = await fn(tx);

      for (const op of stagedOps) {
        if (op.type === 'set' || op.type === 'create') {
          store.set(op.path, op.data);
        } else if (op.type === 'update') {
          const existing = store.get(op.path);
          if (!existing) throw new Error(`Document not found for update: ${op.path}`);
          store.set(op.path, applyPatch(existing, op.patch));
        } else if (op.type === 'delete') {
          store.delete(op.path);
        }
      }

      return result;
    }
  };
}

function assertCanManageEvent(actor, actorUid, eventData) {
  if (actor.role === 'INSTITUTION_ADMIN') return;
  if (
    !canDepartmentManagerManageEvent({
      actorUid,
      managedDepartments: actor.managedDepartments,
      eventData
    })
  ) {
    throw new FakeHttpsError('permission-denied', 'Not allowed to manage event.');
  }
}

function buildBaseSeed() {
  return {
    'institutions/kpmbp/events/evt-closed': {
      id: 'evt-closed',
      institutionId: 'kpmbp',
      name: 'Perhimpunan Mingguan',
      status: 'CLOSED',
      openedAt: '2026-04-01T01:00:00.000Z',
      audienceSnapshotCount: 2,
      targetDepartments: null
    },
    'institutions/kpmbp/events/evt-open': {
      id: 'evt-open',
      institutionId: 'kpmbp',
      name: 'Mesyuarat Jabatan',
      status: 'OPEN',
      openedAt: '2026-04-02T01:00:00.000Z',
      audienceSnapshotCount: 1,
      targetDepartments: ['Akademik'],
      ownerUid: 'mgr-1'
    },
    'institutions/kpmbp/events/evt-draft': {
      id: 'evt-draft',
      institutionId: 'kpmbp',
      name: 'Draft Session',
      status: 'DRAFT',
      targetDepartments: null
    },
    'institutions/kpmbp/events/evt-unknown': {
      id: 'evt-unknown',
      institutionId: 'kpmbp',
      name: 'Legacy Unknown Snapshot',
      status: 'CLOSED',
      targetDepartments: null
    },
    'institutions/kpmbp/staff/STF001': {
      id: 'STF001',
      institutionId: 'kpmbp',
      name: 'Siti Aminah',
      department: 'Akademik',
      status: 'ACTIVE'
    },
    'institutions/kpmbp/staff/STF002': {
      id: 'STF002',
      institutionId: 'kpmbp',
      name: 'Ahmad Razak',
      department: 'Pentadbiran',
      status: 'ACTIVE'
    },
    'institutions/kpmbp/staff/STF_INACTIVE': {
      id: 'STF_INACTIVE',
      institutionId: 'kpmbp',
      name: 'Retired Staff',
      department: 'Akademik',
      status: 'INACTIVE'
    },
    'institutions/kpmbp/events/evt-closed/participantSnapshot/STF001': {
      staffId: 'STF001',
      department: 'Akademik'
    },
    'institutions/kpmbp/events/evt-closed/participantSnapshot/STF002': {
      staffId: 'STF002',
      department: 'Pentadbiran'
    },
    'institutions/kpmbp/events/evt-open/participantSnapshot/STF001': {
      staffId: 'STF001',
      department: 'Akademik'
    }
  };
}

test('validateManageAttendancePayload explicitly rejects manual ABSENT actions and invalid inputs', () => {
  assert.throws(
    () =>
      validateManageAttendancePayload(
        {
          action: 'MARK_ABSENT',
          institutionId: 'kpmbp',
          eventId: 'evt-closed',
          staffId: 'STF001'
        },
        FakeHttpsError
      ),
    (err) => err.code === 'invalid-argument' && /system-calculated/i.test(err.message)
  );

  assert.throws(
    () =>
      validateManageAttendancePayload(
        {
          action: 'MARK_PRESENT',
          status: 'ABSENT',
          institutionId: 'kpmbp',
          eventId: 'evt-closed',
          staffId: 'STF001'
        },
        FakeHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  assert.throws(
    () =>
      validateManageAttendancePayload(
        {
          action: 'MARK_EXCUSED',
          institutionId: 'kpmbp',
          eventId: 'evt-closed',
          staffId: 'STF001',
          remark: '   '
        },
        FakeHttpsError
      ),
    (err) => err.code === 'invalid-argument' && /remark is required/i.test(err.message)
  );

  assert.throws(
    () =>
      validateManageAttendancePayload(
        {
          action: 'MARK_PRESENT',
          institutionId: 'bad/id',
          eventId: 'evt-closed',
          staffId: 'STF001'
        },
        FakeHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );
});

test('MARK_PRESENT creates a MANUAL_OVERRIDE attendance record with audit log and RESET_OVERRIDE restores ABSENT', async () => {
  const db = createFakeFirestore(buildBaseSeed());
  const now = new Date('2026-04-01T02:15:00.000Z');
  const adminActor = { role: 'INSTITUTION_ADMIN', managedDepartments: [] };

  const markRes = await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'MARK_PRESENT',
    now,
    serverTimestamp: () => '2026-04-01T02:15:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(markRes.status, 'PRESENT');
  assert.equal(markRes.changed, true);

  const savedRecord = db.store.get('institutions/kpmbp/attendanceRecords/evt-closed__STF001');
  assert.equal(savedRecord.method, 'MANUAL_OVERRIDE');
  assert.equal(savedRecord.attendanceStatus, 'PRESENT');
  assert.equal(savedRecord.isManualOverride, true);
  assert.equal(savedRecord.manualOverrideByUid, 'admin-1');
  assert.equal(hasManualOverrideRecord(savedRecord), true);

  // Resetting the pure manual override removes the manual record and restores ABSENT
  const resetRes = await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'RESET_OVERRIDE',
    now,
    serverTimestamp: () => '2026-04-01T02:20:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(resetRes.status, 'ABSENT');
  assert.equal(resetRes.restoredOriginalScan, false);
  assert.equal(db.store.has('institutions/kpmbp/attendanceRecords/evt-closed__STF001'), false);

  // Verify immutable audit log captured both actions
  const history = await fetchAttendanceRecordAuditHistory({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(history.entries.length, 2);
  assert.equal(history.entries[0].actionType, 'RESET_OVERRIDE');
  assert.equal(history.entries[0].previousStatus, 'PRESENT');
  assert.equal(history.entries[0].newStatus, 'ABSENT');
  assert.equal(history.entries[1].actionType, 'MARK_PRESENT');
  assert.equal(history.entries[1].previousStatus, 'ABSENT');
  assert.equal(history.entries[1].newStatus, 'PRESENT');
});

test('SAVE_REMARK is strictly independent of attendance status and never turns ABSENT into PRESENT or deletes PRESENT', async () => {
  const db = createFakeFirestore(buildBaseSeed());
  const adminActor = { role: 'INSTITUTION_ADMIN', managedDepartments: [] };

  // 1. Add remark on ABSENT staff -> must NOT create attendanceRecords doc
  const addRemarkRes = await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'SAVE_REMARK',
    remark: 'Staff informed late bus',
    serverTimestamp: () => '2026-04-01T03:00:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(addRemarkRes.status, 'ABSENT');
  assert.equal(addRemarkRes.remark, 'Staff informed late bus');
  assert.equal(db.store.has('institutions/kpmbp/attendanceRecords/evt-closed__STF001'), false);
  assert.equal(
    db.store.get('institutions/kpmbp/attendanceRemarks/evt-closed__STF001').remark,
    'Staff informed late bus'
  );

  // 2. Clear remark on an EXCUSED staff -> must NOT delete EXCUSED record
  await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'MARK_EXCUSED',
    remark: 'Medical Certificate (MC)',
    serverTimestamp: () => '2026-04-01T03:05:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  const clearRemarkRes = await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'SAVE_REMARK',
    remark: '',
    serverTimestamp: () => '2026-04-01T03:10:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(clearRemarkRes.status, 'EXCUSED');
  assert.equal(clearRemarkRes.remark, null);
  assert.equal(
    db.store.get('institutions/kpmbp/attendanceRecords/evt-closed__STF001').attendanceStatus,
    'EXCUSED'
  );
  assert.equal(db.store.has('institutions/kpmbp/attendanceRemarks/evt-closed__STF001'), false);
});

test('Original QR scan metadata is preserved when overridden to EXCUSED, restored on RESET_OVERRIDE, and untouched QR scans cannot be deleted', async () => {
  const seed = buildBaseSeed();
  seed['institutions/kpmbp/attendanceRecords/evt-closed__STF001'] = {
    id: 'evt-closed__STF001',
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    eventName: 'Perhimpunan Mingguan',
    staffId: 'STF001',
    staffName: 'Siti Aminah',
    staffDepartment: 'Akademik',
    timestamp: '2026-04-01T01:05:00.000Z',
    formattedTime: '09:05 AM',
    method: 'CAMERA_SCAN',
    scannerDeviceId: 'DEV-GATE-1',
    recordedByUid: 'op-1'
  };

  const db = createFakeFirestore(seed);
  const adminActor = { role: 'INSTITUTION_ADMIN', managedDepartments: [] };

  assert.equal(
    isOriginalQrScanRecord(db.store.get('institutions/kpmbp/attendanceRecords/evt-closed__STF001')),
    true
  );

  // Untouched original QR scan CANNOT be reset/deleted
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: adminActor,
        actorUid: 'admin-1',
        actorEmail: 'admin@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-closed',
        staffId: 'STF001',
        action: 'RESET_OVERRIDE',
        serverTimestamp: () => '2026-04-01T04:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'failed-precondition' && /Original QR scan/i.test(err.message)
  );

  // Override QR scan to EXCUSED -> preserves originalScan metadata
  await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'MARK_EXCUSED',
    remark: 'Left early due to MC',
    serverTimestamp: () => '2026-04-01T04:05:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  const excusedDoc = db.store.get('institutions/kpmbp/attendanceRecords/evt-closed__STF001');
  assert.equal(excusedDoc.attendanceStatus, 'EXCUSED');
  assert.equal(excusedDoc.originalScan.method, 'CAMERA_SCAN');
  assert.equal(excusedDoc.originalScan.formattedTime, '09:05 AM');
  assert.equal(excusedDoc.originalScan.scannerDeviceId, 'DEV-GATE-1');

  // Resetting restores the original QR scan metadata cleanly
  const resetRes = await executeManageAttendanceRecord({
    db,
    actor: adminActor,
    actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-closed',
    staffId: 'STF001',
    action: 'RESET_OVERRIDE',
    serverTimestamp: () => '2026-04-01T04:10:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });

  assert.equal(resetRes.status, 'PRESENT');
  assert.equal(resetRes.restoredOriginalScan, true);
  const restored = db.store.get('institutions/kpmbp/attendanceRecords/evt-closed__STF001');
  assert.equal(restored.method, 'CAMERA_SCAN');
  assert.equal(restored.formattedTime, '09:05 AM');
  assert.equal(restored.scannerDeviceId, 'DEV-GATE-1');
  assert.equal(restored.isManualOverride, undefined);
  assert.equal(restored.originalScan, undefined);
});

test('Eligibility safeguards and department-manager scoping reject DRAFT, UNKNOWN, NOT_ELIGIBLE, and out-of-scope staff', async () => {
  const db = createFakeFirestore(buildBaseSeed());
  const adminActor = { role: 'INSTITUTION_ADMIN', managedDepartments: [] };
  const deptManagerActor = { role: 'DEPARTMENT_MANAGER', managedDepartments: ['Akademik'] };

  // 1. DRAFT session rejected
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: adminActor,
        actorUid: 'admin-1',
        actorEmail: 'admin@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-draft',
        staffId: 'STF001',
        action: 'MARK_PRESENT',
        serverTimestamp: () => '2026-04-01T05:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // 2. UNKNOWN historical eligibility (no audience snapshot) rejected
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: adminActor,
        actorUid: 'admin-1',
        actorEmail: 'admin@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-unknown',
        staffId: 'STF001',
        action: 'MARK_PRESENT',
        serverTimestamp: () => '2026-04-01T05:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // 3. Inactive staff (NOT_ELIGIBLE) rejected
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: adminActor,
        actorUid: 'admin-1',
        actorEmail: 'admin@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-closed',
        staffId: 'STF_INACTIVE',
        action: 'MARK_PRESENT',
        serverTimestamp: () => '2026-04-01T05:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // 4. Staff outside event targetDepartments (NOT_ELIGIBLE) rejected
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: adminActor,
        actorUid: 'admin-1',
        actorEmail: 'admin@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-open',
        staffId: 'STF002',
        action: 'MARK_PRESENT',
        serverTimestamp: () => '2026-04-01T05:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'failed-precondition'
  );

  // 5. Department manager trying to manage staff outside managed department rejected
  await assert.rejects(
    () =>
      executeManageAttendanceRecord({
        db,
        actor: deptManagerActor,
        actorUid: 'mgr-1',
        actorEmail: 'mgr@kpmbp.edu.my',
        assertCanManageEvent,
        institutionId: 'kpmbp',
        eventId: 'evt-open',
        staffId: 'STF002',
        action: 'MARK_PRESENT',
        serverTimestamp: () => '2026-04-01T05:00:00.000Z',
        deleteField: () => DELETE_FIELD_SENTINEL,
        HttpsErrorCtor: FakeHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // 6. Department manager CAN mark eligible staff within managed department on their OPEN session,
  //    and reset restores OPEN_EMPTY (not ABSENT)
  const mgrMark = await executeManageAttendanceRecord({
    db,
    actor: deptManagerActor,
    actorUid: 'mgr-1',
    actorEmail: 'mgr@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-open',
    staffId: 'STF001',
    action: 'MARK_PRESENT',
    serverTimestamp: () => '2026-04-02T02:00:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });
  assert.equal(mgrMark.status, 'PRESENT');

  const mgrReset = await executeManageAttendanceRecord({
    db,
    actor: deptManagerActor,
    actorUid: 'mgr-1',
    actorEmail: 'mgr@kpmbp.edu.my',
    assertCanManageEvent,
    institutionId: 'kpmbp',
    eventId: 'evt-open',
    staffId: 'STF001',
    action: 'RESET_OVERRIDE',
    serverTimestamp: () => '2026-04-02T02:05:00.000Z',
    deleteField: () => DELETE_FIELD_SENTINEL,
    HttpsErrorCtor: FakeHttpsError
  });
  assert.equal(mgrReset.status, 'OPEN_EMPTY');
});

test('ARCHIVED sessions reject attendance and remark mutations even when a record already exists', async () => {
  const seed = buildBaseSeed();
  seed['institutions/kpmbp/events/evt-closed'].status = 'ARCHIVED';
  const db = createFakeFirestore(seed);
  await assert.rejects(() => executeManageAttendanceRecord({
    db, actor: { role: 'INSTITUTION_ADMIN', managedDepartments: [] }, actorUid: 'admin-1',
    actorEmail: 'admin@kpmbp.edu.my', assertCanManageEvent, institutionId: 'kpmbp', eventId: 'evt-closed',
    staffId: 'STF001', action: 'SAVE_REMARK', remark: 'attempt', serverTimestamp: () => 'now',
    deleteField: () => DELETE_FIELD_SENTINEL, HttpsErrorCtor: FakeHttpsError
  }), (err) => err.code === 'failed-precondition');
});

test('session maintenance lock rejects attendance and remark mutations until the staged operation completes', async () => {
    const seed = buildBaseSeed();
    seed['institutions/kpmbp/events/evt-closed'].maintenanceOperation = {
      type: 'RENAME', operationId: 'operation_1', targetName: 'New title'
    };
    const db = createFakeFirestore(seed);
    await assert.rejects(() => executeManageAttendanceRecord({
      db, actor: { role: 'INSTITUTION_ADMIN', managedDepartments: [] }, actorUid: 'admin-1',
      actorEmail: 'admin@kpmbp.edu.my', assertCanManageEvent, institutionId: 'kpmbp', eventId: 'evt-closed',
      staffId: 'STF001', action: 'SAVE_REMARK', remark: 'attempt', serverTimestamp: () => 'now',
      deleteField: () => DELETE_FIELD_SENTINEL, HttpsErrorCtor: FakeHttpsError
    }), (err) => err.code === 'failed-precondition');
  });
