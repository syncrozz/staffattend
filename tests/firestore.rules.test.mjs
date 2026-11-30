/**
 * SYNCROZZ StaffAttend — Repeatable Firestore Security Rules Test Suite (SES v4.4)
 *
 * Requires Java 11+ and `@firebase/rules-unit-testing` dev dependency:
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore --project syncrozzstaffattend "node --test tests/firestore.rules.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

let initializeTestEnvironment;
let assertFails;
let assertSucceeds;

try {
  ({ initializeTestEnvironment, assertFails, assertSucceeds } = await import('@firebase/rules-unit-testing'));
} catch {
  console.error(
    'Missing @firebase/rules-unit-testing. Install via `npm i -D @firebase/rules-unit-testing` and run inside `firebase emulators:exec --only firestore` with Java 11+.'
  );
  process.exit(1);
}

const {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} = await import('firebase/firestore');

const PROJECT_ID = 'syncrozzstaffattend';
const OWNER_1_UID = 'uid_owner_khaikerr_001';
const OWNER_1_EMAIL = 'khaikerr@gmail.com';
const OWNER_2_UID = 'uid_owner_festivalseni_002';
const OWNER_2_EMAIL = 'festivalseni.kpmbp@gmail.com';
const THIRD_PARTY_UID = 'uid_third_party_003';
const THIRD_PARTY_EMAIL = 'unrelated.user@gmail.com';
const INST_A_ADMIN_UID = 'uid_insta_admin_004';
const INST_A_OPERATOR_UID = 'uid_insta_op_005';
const INST_B_ADMIN_UID = 'uid_instb_admin_006';

let testEnv;

function providerAuth(uid, email, signInProvider, emailVerified = true) {
  return {
    sub: uid,
    email,
    email_verified: emailVerified,
    firebase: { sign_in_provider: signInProvider }
  };
}

function googleAuth(uid, email, emailVerified = true) {
  return providerAuth(uid, email, 'google.com', emailVerified);
}

function microsoftAuth(uid, email, emailVerified = true) {
  return providerAuth(uid, email, 'microsoft.com', emailVerified);
}

test.before(async () => {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules }
  });
});

test.after(async () => {
  await testEnv?.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
});

test('1. Unauthenticated reads and writes are denied everywhere (Default Deny)', async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthDb, 'platformOwners', OWNER_1_UID)));
  await assertFails(getDoc(doc(unauthDb, 'institutions', 'kpmbp')));
  await assertFails(getDoc(doc(unauthDb, 'institutions', 'kpmbp', 'staff', 'ST001')));
  await assertFails(
    setDoc(doc(unauthDb, 'platformOwners', 'fake_uid'), {
      uid: 'fake_uid',
      email: 'fake@gmail.com',
      displayName: 'Fake',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp()
    })
  );
});

test('2. Dual Platform Owners can bootstrap ONLY their own verified UID doc and receive identical privileges', async () => {
  const owner1Db = testEnv.authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL)).firestore();
  const owner2Db = testEnv.authenticatedContext(OWNER_2_UID, googleAuth(OWNER_2_UID, OWNER_2_EMAIL)).firestore();

  // Unverified email must fail
  const unverifiedDb = testEnv
    .authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL, false))
    .firestore();
  await assertFails(
    setDoc(doc(unverifiedDb, 'platformOwners', OWNER_1_UID), {
      uid: OWNER_1_UID,
      email: OWNER_1_EMAIL,
      displayName: 'Owner 1',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Owner 1 bootstraps own UID record
  await assertSucceeds(
    setDoc(doc(owner1Db, 'platformOwners', OWNER_1_UID), {
      uid: OWNER_1_UID,
      email: OWNER_1_EMAIL,
      displayName: 'Owner 1',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Owner 2 bootstraps own UID record
  await assertSucceeds(
    setDoc(doc(owner2Db, 'platformOwners', OWNER_2_UID), {
      uid: OWNER_2_UID,
      email: OWNER_2_EMAIL,
      displayName: 'Owner 2',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Both can create/manage institutions identically
  await assertSucceeds(
    setDoc(doc(owner1Db, 'institutions', 'inst_a'), {
      id: 'inst_a',
      name: 'Institusi A',
      code: 'INSTA',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );

  await assertSucceeds(
    setDoc(doc(owner2Db, 'institutions', 'inst_b'), {
      id: 'inst_b',
      name: 'Institusi B',
      code: 'INSTB',
      status: 'ACTIVE',
      createdByUid: OWNER_2_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );
});

test('3. Cross-owner impersonation and immutable owner fields are strictly blocked', async () => {
  const owner1Db = testEnv.authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL)).firestore();
  const owner2Db = testEnv.authenticatedContext(OWNER_2_UID, googleAuth(OWNER_2_UID, OWNER_2_EMAIL)).firestore();

  await assertSucceeds(
    setDoc(doc(owner1Db, 'platformOwners', OWNER_1_UID), {
      uid: OWNER_1_UID,
      email: OWNER_1_EMAIL,
      displayName: 'Owner 1',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Owner 2 cannot create or overwrite Owner 1's record
  await assertFails(
    setDoc(doc(owner2Db, 'platformOwners', OWNER_1_UID), {
      uid: OWNER_1_UID,
      email: OWNER_1_EMAIL,
      displayName: 'Hijacked',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Owner 1 cannot mutate immutable role/email/uid/status/createdAt or delete own doc
  await assertFails(
    updateDoc(doc(owner1Db, 'platformOwners', OWNER_1_UID), {
      email: 'other@gmail.com',
      lastLoginAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(owner1Db, 'platformOwners', OWNER_1_UID)));
});

test('4. Unrelated third-party Google account cannot self-register as Platform Owner or elevate privileges', async () => {
  const thirdPartyDb = testEnv
    .authenticatedContext(THIRD_PARTY_UID, googleAuth(THIRD_PARTY_UID, THIRD_PARTY_EMAIL))
    .firestore();

  await assertFails(
    setDoc(doc(thirdPartyDb, 'platformOwners', THIRD_PARTY_UID), {
      uid: THIRD_PARTY_UID,
      email: THIRD_PARTY_EMAIL,
      displayName: 'Attacker',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );

  // Unassigned user cannot read or create institutions or self-assign membership
  await assertFails(getDoc(doc(thirdPartyDb, 'institutions', 'inst_a')));
  await assertFails(
    setDoc(doc(thirdPartyDb, 'institutions', 'inst_a', 'members', THIRD_PARTY_UID), {
      uid: THIRD_PARTY_UID,
      institutionId: 'inst_a',
      email: THIRD_PARTY_EMAIL,
      displayName: 'Attacker',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: THIRD_PARTY_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );
});

test('5. Strict multi-institution tenant isolation (Inst A cannot access Inst B) & RBAC enforcement', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'inst_a'), {
      id: 'inst_a',
      name: 'Institusi A',
      code: 'INSTA',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_b'), {
      id: 'inst_b',
      name: 'Institusi B',
      code: 'INSTB',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_a', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'inst_a',
      email: 'admin.a@inst.edu.my',
      displayName: 'Admin A',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_a', 'members', INST_A_OPERATOR_UID), {
      uid: INST_A_OPERATOR_UID,
      institutionId: 'inst_a',
      email: 'op.a@inst.edu.my',
      displayName: 'Operator A',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_b', 'members', INST_B_ADMIN_UID), {
      uid: INST_B_ADMIN_UID,
      institutionId: 'inst_b',
      email: 'admin.b@inst.edu.my',
      displayName: 'Admin B',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_b', 'staff', 'ST001'), {
      id: 'ST001',
      institutionId: 'inst_b',
      name: 'Staf B',
      department: 'IT',
      position: 'Pegawai',
      email: 'staf@b.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_B_ADMIN_UID,
      updatedAt: new Date()
    });
  });

  const adminADb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my'))
    .firestore();
  const opADb = testEnv
    .authenticatedContext(INST_A_OPERATOR_UID, googleAuth(INST_A_OPERATOR_UID, 'op.a@inst.edu.my'))
    .firestore();

  // Admin A can create staff in Inst A
  await assertSucceeds(
    setDoc(doc(adminADb, 'institutions', 'inst_a', 'staff', 'ST001'), {
      id: 'ST001',
      institutionId: 'inst_a',
      name: 'Staf A',
      department: 'IT',
      position: 'Pensyarah',
      email: 'staf@a.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  // Operator A cannot create staff in Inst A (Admin only)
  await assertFails(
    setDoc(doc(opADb, 'institutions', 'inst_a', 'staff', 'ST002'), {
      id: 'ST002',
      institutionId: 'inst_a',
      name: 'Unauthorized Staff',
      department: 'IT',
      position: 'Staf',
      email: 'staf2@a.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_OPERATOR_UID,
      updatedAt: serverTimestamp()
    })
  );

  // Admin A is completely blocked from reading or writing Inst B
  await assertFails(getDoc(doc(adminADb, 'institutions', 'inst_b')));
  await assertFails(getDoc(doc(adminADb, 'institutions', 'inst_b', 'staff', 'ST001')));
  await assertFails(
    setDoc(doc(adminADb, 'institutions', 'inst_b', 'staff', 'ST999'), {
      id: 'ST999',
      institutionId: 'inst_b',
      name: 'Cross Tenant Write',
      department: 'IT',
      position: 'Hacker',
      email: 'h@b.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  const checkName = assert.ok;
  checkName(true);
});

test('6. Institution admin can read tenant-scoped events but cannot create or mutate sessions directly', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'kpmbp',
      email: 'admin.a@inst.edu.my',
      displayName: 'Admin A',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'events', 'EVT-OLD'), {
      id: 'EVT-OLD',
      institutionId: 'kpmbp',
      name: 'Event Lama',
      category: 'Mesyuarat',
      date: '2026-11-27',
      startTime: '09:00',
      endTime: '12:00',
      location: 'Dewan Utama',
      status: 'OPEN',
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });

  const adminDb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my'))
    .firestore();
  const events = collection(adminDb, 'institutions', 'kpmbp', 'events');

  // Rules are not filters: without the document tenant constraint, Firestore rejects the query.
  await assertFails(getDocs(query(events, where('status', '==', 'OPEN'))));

  const openEvents = await assertSucceeds(
    getDocs(query(events, where('status', '==', 'OPEN'), where('institutionId', '==', 'kpmbp')))
  );
  const quickDraft = {
    id: 'EVT-NEW',
    institutionId: 'kpmbp',
    name: 'Sesi Quick Create',
    targetDepartments: ['IT'],
    status: 'DRAFT',
    ownerUid: INST_A_ADMIN_UID,
    createdByUid: INST_A_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  await assertFails(setDoc(doc(events, 'EVT-NEW'), quickDraft));
  await assertSucceeds(updateDoc(doc(events, 'EVT-OLD'), { name: 'Tajuk Dikemas Kini', updatedAt: serverTimestamp() }));
  await assertFails(updateDoc(doc(events, 'EVT-OLD'), { status: 'CLOSED', updatedAt: serverTimestamp() }));
  await assertFails(setDoc(doc(events, 'EVT-OPEN'), { ...quickDraft, status: 'OPEN' }));
  await assertFails(setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', THIRD_PARTY_UID), {
    uid: THIRD_PARTY_UID,
    institutionId: 'kpmbp',
    email: THIRD_PARTY_EMAIL,
    displayName: 'Third Party',
    role: 'INSTITUTION_ADMIN',
    status: 'ACTIVE',
    assignedByUid: INST_A_ADMIN_UID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  }));
});

test('7. Attendance for a session with an audience snapshot is limited to snapshot participants', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'institutions', 'kpmbp'), {
      id: 'kpmbp', name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE', createdByUid: OWNER_1_UID,
      createdAt: new Date(), updatedAt: new Date()
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID, institutionId: 'kpmbp', email: 'admin.a@inst.edu.my', displayName: 'Admin A',
      role: 'INSTITUTION_ADMIN', status: 'ACTIVE', assignedByUid: OWNER_1_UID,
      createdAt: new Date(), updatedAt: new Date()
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'events', 'EVT-SNAPSHOT'), {
      id: 'EVT-SNAPSHOT', institutionId: 'kpmbp', name: 'Sesi Sasaran', status: 'OPEN',
      audienceSnapshotCount: 1, createdByUid: INST_A_ADMIN_UID, ownerUid: INST_A_ADMIN_UID,
      createdAt: new Date(), updatedAt: new Date()
    });
    for (const staffId of ['ST-IN', 'ST-OUT']) {
      await setDoc(doc(db, 'institutions', 'kpmbp', 'staff', staffId), {
        id: staffId, institutionId: 'kpmbp', name: staffId, department: 'IT', position: 'Officer',
        email: `${staffId.toLowerCase()}@inst.edu.my`, status: 'ACTIVE', updatedByUid: INST_A_ADMIN_UID,
        updatedAt: new Date()
      });
    }
    await setDoc(doc(db, 'institutions', 'kpmbp', 'events', 'EVT-SNAPSHOT', 'participantSnapshot', 'ST-IN'), {
      staffId: 'ST-IN', staffName: 'ST-IN', staffDepartment: 'IT', snapshotAt: new Date()
    });
  });

  const db = testEnv.authenticatedContext(
    INST_A_ADMIN_UID,
    googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my')
  ).firestore();
  const attendanceCollection = collection(db, 'institutions', 'kpmbp', 'attendanceRecords');
  const attendanceRecord = (staffId) => ({
    id: `EVT-SNAPSHOT__${staffId}`,
    institutionId: 'kpmbp',
    eventId: 'EVT-SNAPSHOT',
    eventName: 'Sesi Sasaran',
    staffId,
    staffName: staffId,
    staffDepartment: 'IT',
    timestamp: serverTimestamp(),
    formattedTime: '09:00 AM',
    method: 'MANUAL_OVERRIDE',
    recordedByUid: INST_A_ADMIN_UID
  });

  await assertFails(setDoc(doc(attendanceCollection, 'EVT-SNAPSHOT__ST-OUT'), attendanceRecord('ST-OUT')));
  await assertSucceeds(setDoc(doc(attendanceCollection, 'EVT-SNAPSHOT__ST-IN'), attendanceRecord('ST-IN')));
});

test('8. Clients cannot read or write server-managed institution invitations', async () => {
  const db = testEnv.authenticatedContext(
    INST_A_ADMIN_UID,
    googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my')
  ).firestore();
  const invitationRef = doc(db, 'institutionInvitations', 'private-hash');

  await assertFails(getDoc(invitationRef));
  await assertFails(setDoc(invitationRef, {
    institutionId: 'kpmbp', email: 'tahira@mara.gov.my', role: 'INSTITUTION_ADMIN', status: 'PENDING'
  }));
});

test('9. Verified Microsoft 365 users with UID-bound membership can access only their bound institution', async () => {
  const msAdminUid = 'uid_ms_mara_admin_007';
  const msAdminEmail = 'ahmad@mara.gov.my';
  const msUnassignedUid = 'uid_ms_mara_unassigned_008';
  const msUnassignedEmail = 'pelawat@mara.gov.my';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', msAdminUid), {
      uid: msAdminUid,
      institutionId: 'kpmbp',
      email: msAdminEmail,
      displayName: 'Ahmad MARA',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });

  const msAdminDb = testEnv
    .authenticatedContext(msAdminUid, microsoftAuth(msAdminUid, msAdminEmail))
    .firestore();
  const msUnassignedDb = testEnv
    .authenticatedContext(msUnassignedUid, microsoftAuth(msUnassignedUid, msUnassignedEmail))
    .firestore();

  // Verified Microsoft member can create own user profile and manage staff in bound institution
  await assertSucceeds(
    setDoc(doc(msAdminDb, 'users', msAdminUid), {
      uid: msAdminUid,
      email: msAdminEmail,
      displayName: 'Ahmad MARA',
      updatedAt: serverTimestamp()
    })
  );
  await assertSucceeds(
    setDoc(doc(msAdminDb, 'institutions', 'kpmbp', 'staff', 'ST100'), {
      id: 'ST100',
      institutionId: 'kpmbp',
      name: 'Staf MARA',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'staf@mara.gov.my',
      status: 'ACTIVE',
      updatedByUid: msAdminUid,
      updatedAt: serverTimestamp()
    })
  );

  // @mara.gov.my email alone without UID-bound membership is denied
  await assertFails(getDoc(doc(msUnassignedDb, 'institutions', 'kpmbp')));
  await assertFails(getDoc(doc(msUnassignedDb, 'institutions', 'kpmbp', 'staff', 'ST100')));
});

test('10. Unverified Microsoft 365 emails and unapproved providers are strictly rejected', async () => {
  const unverifiedMsUid = 'uid_ms_unverified_009';
  const unapprovedUid = 'uid_password_user_010';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    for (const [uid, email] of [
      [unverifiedMsUid, 'unverified@mara.gov.my'],
      [unapprovedUid, 'password@mara.gov.my']
    ]) {
      await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', uid), {
        uid,
        institutionId: 'kpmbp',
        email,
        displayName: 'Blocked User',
        role: 'INSTITUTION_ADMIN',
        status: 'ACTIVE',
        assignedByUid: OWNER_1_UID,
        createdAt: new Date(),
        updatedAt: new Date()
      });
    }
  });

  const unverifiedMsDb = testEnv
    .authenticatedContext(unverifiedMsUid, microsoftAuth(unverifiedMsUid, 'unverified@mara.gov.my', false))
    .firestore();
  const passwordDb = testEnv
    .authenticatedContext(unapprovedUid, providerAuth(unapprovedUid, 'password@mara.gov.my', 'password', true))
    .firestore();

  await assertFails(getDoc(doc(unverifiedMsDb, 'institutions', 'kpmbp')));
  await assertFails(
    setDoc(doc(unverifiedMsDb, 'users', unverifiedMsUid), {
      uid: unverifiedMsUid,
      email: 'unverified@mara.gov.my',
      displayName: 'Unverified',
      updatedAt: serverTimestamp()
    })
  );

  await assertFails(getDoc(doc(passwordDb, 'institutions', 'kpmbp')));
  await assertFails(
    setDoc(doc(passwordDb, 'users', unapprovedUid), {
      uid: unapprovedUid,
      email: 'password@mara.gov.my',
      displayName: 'Password User',
      updatedAt: serverTimestamp()
    })
  );
});

test('11. Microsoft sign-in cannot bootstrap or claim Platform Owner even with an allowlisted email', async () => {
  const spoofedOwnerUid = 'uid_ms_owner_spoof_011';
  const msSpoofDb = testEnv
    .authenticatedContext(spoofedOwnerUid, microsoftAuth(spoofedOwnerUid, OWNER_2_EMAIL, true))
    .firestore();

  await assertFails(
    setDoc(doc(msSpoofDb, 'platformOwners', spoofedOwnerUid), {
      uid: spoofedOwnerUid,
      email: OWNER_2_EMAIL,
      displayName: 'Microsoft Spoof',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp()
    })
  );
});

test('12. Institution Admins cannot create, elevate to, modify, or revoke INSTITUTION_ADMIN memberships', async () => {
  const secondAdminUid = 'uid_second_admin_012';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'platformOwners', OWNER_1_UID), {
      uid: OWNER_1_UID,
      email: OWNER_1_EMAIL,
      displayName: 'Owner 1',
      role: 'PLATFORM_OWNER',
      status: 'ACTIVE',
      createdAt: new Date(),
      lastLoginAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'kpmbp',
      email: 'admin.a@inst.edu.my',
      displayName: 'Admin A',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', secondAdminUid), {
      uid: secondAdminUid,
      institutionId: 'kpmbp',
      email: 'second.admin@gmail.com',
      displayName: 'Second Admin',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', INST_A_OPERATOR_UID), {
      uid: INST_A_OPERATOR_UID,
      institutionId: 'kpmbp',
      email: 'op.a@inst.edu.my',
      displayName: 'Operator A',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });

  const instAdminDb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my'))
    .firestore();
  const unappointedGoogleDb = testEnv
    .authenticatedContext(THIRD_PARTY_UID, googleAuth(THIRD_PARTY_UID, THIRD_PARTY_EMAIL))
    .firestore();
  const ownerDb = testEnv
    .authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL))
    .firestore();

  // Unappointed Google user CANNOT self-register as INSTITUTION_ADMIN
  await assertFails(
    setDoc(doc(unappointedGoogleDb, 'institutions', 'kpmbp', 'members', THIRD_PARTY_UID), {
      uid: THIRD_PARTY_UID,
      institutionId: 'kpmbp',
      email: THIRD_PARTY_EMAIL,
      displayName: 'Unappointed',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: THIRD_PARTY_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );

  // Institution Admin CANNOT appoint another INSTITUTION_ADMIN
  await assertFails(
    setDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', THIRD_PARTY_UID), {
      uid: THIRD_PARTY_UID,
      institutionId: 'kpmbp',
      email: THIRD_PARTY_EMAIL,
      displayName: 'Third Admin',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );

  // Institution Admin CANNOT elevate an existing OPERATOR to INSTITUTION_ADMIN
  await assertFails(
    updateDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', INST_A_OPERATOR_UID), {
      role: 'INSTITUTION_ADMIN',
      assignedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  // Institution Admin CANNOT revoke or delete another INSTITUTION_ADMIN
  await assertFails(
    updateDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', secondAdminUid), {
      status: 'REVOKED',
      assignedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', secondAdminUid)));

  // Institution Admin CAN manage non-admin OPERATOR role
  await assertSucceeds(
    updateDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', INST_A_OPERATOR_UID), {
      role: 'VIEWER',
      assignedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  // Platform Owner CAN bootstrap own INSTITUTION_ADMIN record and revoke another INSTITUTION_ADMIN
  await assertSucceeds(
    setDoc(doc(ownerDb, 'institutions', 'kpmbp', 'members', OWNER_1_UID), {
      uid: OWNER_1_UID,
      institutionId: 'kpmbp',
      email: OWNER_1_EMAIL,
      displayName: 'Owner 1',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'institutions', 'kpmbp', 'members', secondAdminUid), {
      status: 'REVOKED',
      assignedByUid: OWNER_1_UID,
      updatedAt: serverTimestamp()
    })
  );
});

test('13. DEPARTMENT_MANAGER can scan via camera and rename own department event, but cannot override manually or edit staff/settings', async () => {
  const deptMgrUid = 'uid_dept_mgr_013';
  const otherMgrUid = 'uid_dept_mgr_014';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'members', deptMgrUid), {
      uid: deptMgrUid,
      institutionId: 'kpmbp',
      email: 'ketua.akademik@mara.gov.my',
      displayName: 'Ketua Akademik',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE',
      managedDepartments: ['Akademik'],
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'staff', 'ST200'), {
      id: 'ST200',
      institutionId: 'kpmbp',
      name: 'Staf Akademik',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'staf.akademik@mara.gov.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'events', 'EVT-OWN-DEPT'), {
      id: 'EVT-OWN-DEPT',
      institutionId: 'kpmbp',
      name: 'Taklimat Akademik',
      status: 'OPEN',
      targetDepartments: ['Akademik'],
      ownerUid: deptMgrUid,
      createdByUid: deptMgrUid,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'events', 'EVT-OTHER-DEPT'), {
      id: 'EVT-OTHER-DEPT',
      institutionId: 'kpmbp',
      name: 'Taklimat Lain',
      status: 'OPEN',
      targetDepartments: ['Kewangan'],
      ownerUid: otherMgrUid,
      createdByUid: otherMgrUid,
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });

  const deptMgrDb = testEnv
    .authenticatedContext(deptMgrUid, microsoftAuth(deptMgrUid, 'ketua.akademik@mara.gov.my'))
    .firestore();

  // Can rename own event within managedDepartments
  await assertSucceeds(
    updateDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'events', 'EVT-OWN-DEPT'), {
      name: 'Taklimat Akademik Pindaan',
      updatedAt: serverTimestamp()
    })
  );

  // Cannot rename another manager's or outside-department event
  await assertFails(
    updateDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'events', 'EVT-OTHER-DEPT'), {
      name: 'Hijacked Title',
      updatedAt: serverTimestamp()
    })
  );

  // Can record CAMERA_SCAN attendance, but CANNOT record MANUAL_OVERRIDE or create staff
  await assertSucceeds(
    setDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-OWN-DEPT__ST200'), {
      id: 'EVT-OWN-DEPT__ST200',
      institutionId: 'kpmbp',
      eventId: 'EVT-OWN-DEPT',
      eventName: 'Taklimat Akademik Pindaan',
      staffId: 'ST200',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:15 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: deptMgrUid
    })
  );
  await assertFails(
    setDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-OTHER-DEPT__ST200'), {
      id: 'EVT-OTHER-DEPT__ST200',
      institutionId: 'kpmbp',
      eventId: 'EVT-OTHER-DEPT',
      eventName: 'Taklimat Lain',
      staffId: 'ST200',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:16 AM',
      method: 'MANUAL_OVERRIDE',
      recordedByUid: deptMgrUid
    })
  );
  await assertFails(
    setDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'staff', 'ST201'), {
      id: 'ST201',
      institutionId: 'kpmbp',
      name: 'Unauthorized',
      department: 'Akademik',
      position: 'Staf',
      email: 'unauth@mara.gov.my',
      status: 'ACTIVE',
      updatedByUid: deptMgrUid,
      updatedAt: serverTimestamp()
    })
  );
});

test('14. institutionAccessRequests block direct client writes/approvals and pending users have zero tenant data access', async () => {
  const requesterUid = 'uid_requester_014';
  const requesterEmail = 'pemohon@gmail.com';
  const otherUserUid = 'uid_other_user_015';
  const otherUserEmail = 'oranglain@gmail.com';
  const reqId = `kpmbp__${requesterUid}`;

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'kpmbp'), {
      id: 'kpmbp',
      slug: 'kpmbp',
      name: 'KPMBP',
      code: 'KPMBP',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'kpmbp', 'staff', 'ST300'), {
      id: 'ST300',
      institutionId: 'kpmbp',
      name: 'Staf Sulit',
      department: 'IT',
      position: 'Pegawai',
      email: 'sulit@mara.gov.my',
      status: 'ACTIVE',
      updatedByUid: OWNER_1_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutionAccessRequests', reqId), {
      requestId: reqId,
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: requesterUid,
      userEmail: requesterEmail,
      userDisplayName: 'Pemohon Sah',
      status: 'PENDING',
      requestedAt: new Date(),
      updatedAt: new Date()
    });
  });

  const requesterDb = testEnv
    .authenticatedContext(requesterUid, googleAuth(requesterUid, requesterEmail))
    .firestore();
  const otherDb = testEnv
    .authenticatedContext(otherUserUid, googleAuth(otherUserUid, otherUserEmail))
    .firestore();

  // Requester can read own request record but cannot read other users' or blanket list all
  await assertSucceeds(getDoc(doc(requesterDb, 'institutionAccessRequests', reqId)));
  await assertSucceeds(
    getDocs(query(collection(requesterDb, 'institutionAccessRequests'), where('userId', '==', requesterUid)))
  );
  await assertFails(getDoc(doc(otherDb, 'institutionAccessRequests', reqId)));
  await assertFails(getDocs(collection(requesterDb, 'institutionAccessRequests')));

  // Direct client create, self-approval update, or delete are strictly blocked (must go through Cloud Functions)
  await assertFails(
    setDoc(doc(otherDb, 'institutionAccessRequests', `kpmbp__${otherUserUid}`), {
      requestId: `kpmbp__${otherUserUid}`,
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: otherUserUid,
      userEmail: otherUserEmail,
      userDisplayName: 'Spoofed',
      status: 'PENDING',
      requestedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(
    updateDoc(doc(requesterDb, 'institutionAccessRequests', reqId), {
      status: 'APPROVED',
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(requesterDb, 'institutionAccessRequests', reqId)));

  // Pending request does NOT grant read access to institution doc, staff, events, or attendance records
  await assertFails(getDoc(doc(requesterDb, 'institutions', 'kpmbp')));
  await assertFails(getDoc(doc(requesterDb, 'institutions', 'kpmbp', 'staff', 'ST300')));
  await assertFails(
    getDocs(query(collection(requesterDb, 'institutions', 'kpmbp', 'events'), where('institutionId', '==', 'kpmbp')))
  );
  await assertFails(
    getDocs(
      query(
        collection(requesterDb, 'institutions', 'kpmbp', 'attendanceRecords'),
        where('institutionId', '==', 'kpmbp')
      )
    )
  );
});
