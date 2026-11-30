import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authorizeAttendanceReportActor,
  executeAuthorizedAttendanceReport,
  validateAttendanceReportRequest
} from './attendanceReports.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function createMockFirestore(collectionsData = {}) {
  const docsByPath = new Map();
  const collectionsByPath = new Map();

  for (const [collectionPath, items] of Object.entries(collectionsData)) {
    const entries = items.map((item) => ({
      id: item.id,
      data: () => ({ ...item })
    }));
    collectionsByPath.set(collectionPath, entries);
    for (const item of items) {
      docsByPath.set(`${collectionPath}/${item.id}`, item);
    }
  }

  function buildQuery(collectionPath, filters = []) {
    return {
      where(field, op, value) {
        return buildQuery(collectionPath, [...filters, { field, op, value }]);
      },
      async get() {
        const allDocs = collectionsByPath.get(collectionPath) || [];
        const matched = allDocs.filter((docSnap) => {
          const docData = docSnap.data();
          return filters.every(({ field, op, value }) => {
            const actual = docData[field];
            if (op === '==') return actual === value;
            if (op === 'in') return Array.isArray(value) && value.includes(actual);
            if (op === 'array-contains-any') {
              return (
                Array.isArray(actual) &&
                Array.isArray(value) &&
                actual.some((entry) => value.includes(entry))
              );
            }
            throw new Error(`Unsupported mock operator: ${op}`);
          });
        });
        return { docs: matched };
      }
    };
  }

  return {
    collection(collectionPath) {
      return buildQuery(collectionPath, []);
    },
    doc(docPath) {
      return {
        async get() {
          const found = docsByPath.get(docPath);
          return {
            id: docPath.split('/').pop(),
            exists: Boolean(found),
            data: () => (found ? { ...found } : undefined)
          };
        }
      };
    }
  };
}

function createVerifiedUserRecord(uid, email, displayName = 'Pengguna Sah') {
  return {
    uid,
    email,
    emailVerified: true,
    disabled: false,
    displayName,
    providerData: [{ providerId: 'google.com', email }]
  };
}

const ACTIVE_INSTITUTION = {
  id: 'kpmbp',
  name: 'Kolej Profesional MARA Beranang',
  code: 'KPMBP',
  domain: 'kpmbp.edu.my',
  status: 'ACTIVE'
};

const FIXTURE_DATA = {
  'institutions/kpmbp/staff': [
    {
      id: 'ST001',
      institutionId: 'kpmbp',
      name: 'Siti Aminah',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'siti@kpmbp.edu.my',
      status: 'ACTIVE'
    },
    {
      id: 'ST002',
      institutionId: 'kpmbp',
      name: 'Ahmad Zaki',
      department: 'Akademik',
      position: 'Ketua Jabatan',
      email: 'zaki@kpmbp.edu.my',
      status: 'ACTIVE'
    },
    {
      id: 'ST003',
      institutionId: 'kpmbp',
      name: 'Nurul Huda',
      department: 'Kewangan',
      position: 'Pegawai Akaun',
      email: 'nurul@kpmbp.edu.my',
      status: 'ACTIVE'
    },
    {
      id: 'ST004',
      institutionId: 'kpmbp',
      name: 'Farid Kamil',
      department: 'Pentadbiran',
      position: 'Penolong Pegawai',
      email: 'farid@kpmbp.edu.my',
      status: 'ACTIVE'
    }
  ],
  'institutions/kpmbp/events': [
    {
      id: 'EVT_AKAD',
      institutionId: 'kpmbp',
      name: 'Mesyuarat Jabatan Akademik',
      date: '2026-11-10',
      status: 'CLOSED',
      targetDepartments: ['Akademik'],
      createdAt: '2026-11-10T01:00:00.000Z'
    },
    {
      id: 'EVT_KEW',
      institutionId: 'kpmbp',
      name: 'Audit Dalaman Kewangan',
      date: '2026-11-11',
      status: 'CLOSED',
      targetDepartments: ['Kewangan'],
      createdAt: '2026-11-11T01:00:00.000Z'
    },
    {
      id: 'EVT_ALL',
      institutionId: 'kpmbp',
      name: 'Perhimpunan Bulanan Institusi',
      date: '2026-11-12',
      status: 'CLOSED',
      targetDepartments: null,
      createdAt: '2026-11-12T01:00:00.000Z'
    }
  ],
  'institutions/kpmbp/attendanceRecords': [
    {
      id: 'EVT_AKAD__ST001',
      institutionId: 'kpmbp',
      eventId: 'EVT_AKAD',
      eventName: 'Mesyuarat Jabatan Akademik',
      staffId: 'ST001',
      staffName: 'Siti Aminah',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-10T01:15:00.000Z',
      formattedTime: '09:15 AM',
      method: 'CAMERA_SCAN'
    },
    {
      id: 'EVT_KEW__ST003',
      institutionId: 'kpmbp',
      eventId: 'EVT_KEW',
      eventName: 'Audit Dalaman Kewangan',
      staffId: 'ST003',
      staffName: 'Nurul Huda',
      staffDepartment: 'Kewangan',
      timestamp: '2026-11-11T01:20:00.000Z',
      formattedTime: '09:20 AM',
      method: 'CAMERA_SCAN'
    },
    {
      id: 'EVT_ALL__ST001',
      institutionId: 'kpmbp',
      eventId: 'EVT_ALL',
      eventName: 'Perhimpunan Bulanan Institusi',
      staffId: 'ST001',
      staffName: 'Siti Aminah',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-12T01:10:00.000Z',
      formattedTime: '09:10 AM',
      method: 'CAMERA_SCAN'
    },
    // Spoofed/stale staffDepartment record belonging to Kewangan staff ST003
    {
      id: 'EVT_AKAD__ST003',
      institutionId: 'kpmbp',
      eventId: 'EVT_AKAD',
      eventName: 'Mesyuarat Jabatan Akademik',
      staffId: 'ST003',
      staffName: 'Nurul Huda',
      staffDepartment: 'Akademik',
      timestamp: '2026-11-10T01:25:00.000Z',
      formattedTime: '09:25 AM',
      method: 'MANUAL_OVERRIDE'
    }
  ]
};

test('validateAttendanceReportRequest validates inputs and rejects invalid scopes or date ranges', () => {
  const valid = validateAttendanceReportRequest(
    {
      institutionId: 'kpmbp',
      reportScope: 'MATRIX',
      department: 'Akademik',
      eventId: 'EVT_AKAD',
      startDate: '2026-11-01',
      endDate: '2026-11-30'
    },
    MockHttpsError
  );
  assert.equal(valid.institutionId, 'kpmbp');
  assert.equal(valid.reportScope, 'MATRIX');
  assert.equal(valid.department, 'Akademik');
  assert.equal(valid.eventId, 'EVT_AKAD');

  assert.throws(
    () =>
      validateAttendanceReportRequest(
        { institutionId: 'kpmbp', reportScope: 'PUBLIC_LINK' },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  assert.throws(
    () =>
      validateAttendanceReportRequest(
        {
          institutionId: 'kpmbp',
          reportScope: 'MATRIX',
          startDate: '2026-11-30',
          endDate: '2026-11-01'
        },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );

  assert.throws(
    () =>
      validateAttendanceReportRequest(
        { institutionId: '../bad', reportScope: 'MATRIX' },
        MockHttpsError
      ),
    (err) => err.code === 'invalid-argument'
  );
});

test('authorizeAttendanceReportActor allows INSTITUTION_ADMIN and DEPARTMENT_MANAGER on ACTIVE institution', () => {
  const adminActor = authorizeAttendanceReportActor({
    uid: 'admin-1',
    institutionId: 'kpmbp',
    institutionData: ACTIVE_INSTITUTION,
    memberData: {
      uid: 'admin-1',
      institutionId: 'kpmbp',
      email: 'admin@kpmbp.edu.my',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: {
      uid: 'admin-1',
      institutionId: 'kpmbp',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    appointmentData: null,
    userRecord: createVerifiedUserRecord('admin-1', 'admin@kpmbp.edu.my'),
    signInProvider: 'google.com',
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(adminActor.role, 'INSTITUTION_ADMIN');
  assert.equal(adminActor.managedDepartments, null);

  const managerActor = authorizeAttendanceReportActor({
    uid: 'mgr-1',
    institutionId: 'kpmbp',
    institutionData: ACTIVE_INSTITUTION,
    memberData: {
      uid: 'mgr-1',
      institutionId: 'kpmbp',
      email: 'mgr@kpmbp.edu.my',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE',
      managedDepartments: ['Akademik']
    },
    userMembershipData: {
      uid: 'mgr-1',
      institutionId: 'kpmbp',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE'
    },
    appointmentData: null,
    userRecord: createVerifiedUserRecord('mgr-1', 'mgr@kpmbp.edu.my'),
    signInProvider: 'google.com',
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(managerActor.role, 'DEPARTMENT_MANAGER');
  assert.deepEqual(managerActor.managedDepartments, ['Akademik']);
});

test('authorizeAttendanceReportActor explicitly denies OPERATOR, legacy VIEWER, revoked, pending, cross-institution, and suspended institutions', () => {
  const deniedCases = [
    {
      name: 'OPERATOR',
      institutionData: ACTIVE_INSTITUTION,
      memberData: {
        uid: 'op-1',
        institutionId: 'kpmbp',
        email: 'op@kpmbp.edu.my',
        role: 'OPERATOR',
        status: 'ACTIVE'
      },
      userRecord: createVerifiedUserRecord('op-1', 'op@kpmbp.edu.my')
    },
    {
      name: 'legacy VIEWER',
      institutionData: ACTIVE_INSTITUTION,
      memberData: {
        uid: 'viewer-1',
        institutionId: 'kpmbp',
        email: 'viewer@kpmbp.edu.my',
        role: 'VIEWER',
        status: 'ACTIVE'
      },
      userRecord: createVerifiedUserRecord('viewer-1', 'viewer@kpmbp.edu.my')
    },
    {
      name: 'REVOKED member',
      institutionData: ACTIVE_INSTITUTION,
      memberData: {
        uid: 'rev-1',
        institutionId: 'kpmbp',
        email: 'rev@kpmbp.edu.my',
        role: 'DEPARTMENT_MANAGER',
        status: 'REVOKED',
        managedDepartments: ['Akademik']
      },
      userRecord: createVerifiedUserRecord('rev-1', 'rev@kpmbp.edu.my')
    },
    {
      name: 'PENDING or non-member (no member doc)',
      institutionData: ACTIVE_INSTITUTION,
      memberData: null,
      userRecord: createVerifiedUserRecord('pending-1', 'pending@kpmbp.edu.my')
    },
    {
      name: 'Cross-institution member (wrong uid / absent in target institution)',
      institutionData: ACTIVE_INSTITUTION,
      memberData: {
        uid: 'other-uid',
        institutionId: 'kpmbp',
        email: 'cross@other.edu.my',
        role: 'INSTITUTION_ADMIN',
        status: 'ACTIVE'
      },
      userRecord: createVerifiedUserRecord('cross-1', 'cross@other.edu.my')
    },
    {
      name: 'SUSPENDED institution',
      institutionData: { ...ACTIVE_INSTITUTION, status: 'SUSPENDED' },
      memberData: {
        uid: 'admin-1',
        institutionId: 'kpmbp',
        email: 'admin@kpmbp.edu.my',
        role: 'INSTITUTION_ADMIN',
        status: 'ACTIVE'
      },
      userRecord: createVerifiedUserRecord('admin-1', 'admin@kpmbp.edu.my')
    },
    {
      name: 'DEPARTMENT_MANAGER with empty managedDepartments',
      institutionData: ACTIVE_INSTITUTION,
      memberData: {
        uid: 'mgr-empty',
        institutionId: 'kpmbp',
        email: 'empty@kpmbp.edu.my',
        role: 'DEPARTMENT_MANAGER',
        status: 'ACTIVE',
        managedDepartments: []
      },
      userRecord: createVerifiedUserRecord('mgr-empty', 'empty@kpmbp.edu.my')
    }
  ];

  for (const testCase of deniedCases) {
    assert.throws(
      () =>
        authorizeAttendanceReportActor({
          uid: testCase.userRecord.uid,
          institutionId: 'kpmbp',
          institutionData: testCase.institutionData,
          memberData: testCase.memberData,
          userMembershipData: null,
          appointmentData: null,
          userRecord: testCase.userRecord,
          signInProvider: 'google.com',
          HttpsErrorCtor: MockHttpsError
        }),
      (err) => err.code === 'permission-denied',
      `Expected permission-denied for ${testCase.name}`
    );
  }
});

test('INSTITUTION_ADMIN receives complete institution report and INSTITUTION_BACKUP with metadata', async () => {
  const db = createMockFirestore(FIXTURE_DATA);
  const actor = {
    role: 'INSTITUTION_ADMIN',
    managedDepartments: null,
    verifiedEmail: 'admin@kpmbp.edu.my'
  };

  const backup = await executeAuthorizedAttendanceReport({
    db,
    institutionId: 'kpmbp',
    institutionData: ACTIVE_INSTITUTION,
    settingsData: { timezone: 'Asia/Kuala_Lumpur' },
    actor,
    issuerUid: 'admin-1',
    issuerEmail: 'admin@kpmbp.edu.my',
    reportScope: 'INSTITUTION_BACKUP',
    now: new Date('2026-11-29T08:00:00.000Z'),
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(backup.metadata.institutionId, 'kpmbp');
  assert.equal(backup.metadata.institutionCode, 'KPMBP');
  assert.equal(backup.metadata.scopeType, 'INSTITUTION');
  assert.equal(backup.metadata.authorizedDepartments, null);
  assert.equal(backup.metadata.issuerRole, 'INSTITUTION_ADMIN');
  assert.equal(backup.metadata.generatedAt, '2026-11-29T08:00:00.000Z');
  assert.equal(backup.staff.length, 4);
  assert.equal(backup.events.length, 3);
  assert.equal(backup.attendanceRecords.length, 4);
});

test('DEPARTMENT_MANAGER receives ONLY managedDepartments data and never leaks other departments', async () => {
  const db = createMockFirestore(FIXTURE_DATA);
  const actor = {
    role: 'DEPARTMENT_MANAGER',
    managedDepartments: ['Akademik'],
    verifiedEmail: 'mgr@kpmbp.edu.my'
  };

  const report = await executeAuthorizedAttendanceReport({
    db,
    institutionId: 'kpmbp',
    institutionData: ACTIVE_INSTITUTION,
    settingsData: { timezone: 'Asia/Kuala_Lumpur' },
    actor,
    issuerUid: 'mgr-1',
    issuerEmail: 'mgr@kpmbp.edu.my',
    reportScope: 'MATRIX',
    department: 'ALL',
    eventId: 'ALL',
    now: new Date('2026-11-29T08:30:00.000Z'),
    HttpsErrorCtor: MockHttpsError
  });

  assert.equal(report.metadata.scopeType, 'DEPARTMENT');
  assert.deepEqual(report.metadata.authorizedDepartments, ['Akademik']);
  assert.equal(report.metadata.issuerRole, 'DEPARTMENT_MANAGER');

  // Only Akademik staff (ST001, ST002); Kewangan (ST003) and Pentadbiran (ST004) excluded
  assert.deepEqual(
    report.staff.map((s) => s.id).sort(),
    ['ST001', 'ST002']
  );

  // Only Akademik-targeted event (EVT_AKAD); Kewangan (EVT_KEW) and institution-wide (EVT_ALL) excluded
  assert.deepEqual(
    report.events.map((e) => e.id),
    ['EVT_AKAD']
  );

  // Only genuine Akademik staff record (EVT_AKAD__ST001); spoofed ST003 record and EVT_ALL/EVT_KEW excluded
  assert.deepEqual(
    report.attendanceRecords.map((r) => r.id),
    ['EVT_AKAD__ST001']
  );
});

test('DEPARTMENT_MANAGER is denied when requesting unauthorized department, event, or INSTITUTION_BACKUP', async () => {
  const db = createMockFirestore(FIXTURE_DATA);
  const actor = {
    role: 'DEPARTMENT_MANAGER',
    managedDepartments: ['Akademik'],
    verifiedEmail: 'mgr@kpmbp.edu.my'
  };

  // Cross-department filter denied
  await assert.rejects(
    () =>
      executeAuthorizedAttendanceReport({
        db,
        institutionId: 'kpmbp',
        institutionData: ACTIVE_INSTITUTION,
        actor,
        issuerUid: 'mgr-1',
        issuerEmail: 'mgr@kpmbp.edu.my',
        reportScope: 'MATRIX',
        department: 'Kewangan',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // Cross-department single event denied
  await assert.rejects(
    () =>
      executeAuthorizedAttendanceReport({
        db,
        institutionId: 'kpmbp',
        institutionData: ACTIVE_INSTITUTION,
        actor,
        issuerUid: 'mgr-1',
        issuerEmail: 'mgr@kpmbp.edu.my',
        reportScope: 'MATRIX',
        department: 'ALL',
        eventId: 'EVT_KEW',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // Institution-wide event (targetDepartments: null) denied for Department Manager
  await assert.rejects(
    () =>
      executeAuthorizedAttendanceReport({
        db,
        institutionId: 'kpmbp',
        institutionData: ACTIVE_INSTITUTION,
        actor,
        issuerUid: 'mgr-1',
        issuerEmail: 'mgr@kpmbp.edu.my',
        reportScope: 'MATRIX',
        department: 'ALL',
        eventId: 'EVT_ALL',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );

  // Institution-wide backup denied for Department Manager
  await assert.rejects(
    () =>
      executeAuthorizedAttendanceReport({
        db,
        institutionId: 'kpmbp',
        institutionData: ACTIVE_INSTITUTION,
        actor,
        issuerUid: 'mgr-1',
        issuerEmail: 'mgr@kpmbp.edu.my',
        reportScope: 'INSTITUTION_BACKUP',
        HttpsErrorCtor: MockHttpsError
      }),
    (err) => err.code === 'permission-denied'
  );
});
