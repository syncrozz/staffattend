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

  // Direct client-side membership updates and deletes are denied (must use trusted Cloud Functions)
  await assertFails(
    updateDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', INST_A_OPERATOR_UID), {
      role: 'VIEWER',
      assignedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(instAdminDb, 'institutions', 'kpmbp', 'members', INST_A_OPERATOR_UID)));

  // Platform Owner CAN bootstrap own initial INSTITUTION_ADMIN record, but direct client updates/deletes are denied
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
  await assertFails(
    updateDoc(doc(ownerDb, 'institutions', 'kpmbp', 'members', secondAdminUid), {
      status: 'REVOKED',
      assignedByUid: OWNER_1_UID,
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(ownerDb, 'institutions', 'kpmbp', 'members', secondAdminUid)));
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

  // Department Managers cannot directly change their own role or managed departments.
  await assertFails(
    updateDoc(doc(deptMgrDb, 'institutions', 'kpmbp', 'members', deptMgrUid), {
      managedDepartments: ['Kewangan'],
      updatedAt: serverTimestamp()
    })
  );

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

test('15. Phase 2 access request review rules enforce admin tenant scoping, audit log immutability, and block direct client approval/rejection', async () => {
  const applicantUid = 'uid_applicant_phase2';
  const applicantEmail = 'pemohon.phase2@gmail.com';
  const reqId = `inst_a__${applicantUid}`;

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
    await setDoc(doc(adminDb, 'institutions', 'inst_a'), {
      id: 'inst_a',
      slug: 'inst-a',
      name: 'Institusi A',
      code: 'INSTA',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_b'), {
      id: 'inst_b',
      slug: 'inst-b',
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
    await setDoc(doc(adminDb, 'institutionAccessRequests', reqId), {
      requestId: reqId,
      institutionId: 'inst_a',
      institutionSlug: 'inst-a',
      userId: applicantUid,
      userEmail: applicantEmail,
      userDisplayName: 'Pemohon Phase 2',
      status: 'APPROVED',
      requestedAt: new Date(),
      updatedAt: new Date(),
      reviewedByUid: INST_A_ADMIN_UID,
      reviewedByEmail: 'admin.a@inst.edu.my',
      reviewedAt: new Date(),
      assignedRole: 'DEPARTMENT_MANAGER',
      assignedDepartments: ['Akademik']
    });
    await setDoc(doc(adminDb, 'institutionAccessRequests', reqId, 'auditLogs', 'log_1'), {
      requestId: reqId,
      institutionId: 'inst_a',
      applicantUid,
      approverUid: INST_A_ADMIN_UID,
      action: 'ACCESS_REQUEST_APPROVED',
      assignedRole: 'DEPARTMENT_MANAGER',
      assignedDepartments: ['Akademik'],
      createdAt: new Date()
    });
  });

  const adminADb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my'))
    .firestore();
  const adminBDb = testEnv
    .authenticatedContext(INST_B_ADMIN_UID, googleAuth(INST_B_ADMIN_UID, 'admin.b@inst.edu.my'))
    .firestore();
  const ownerDb = testEnv
    .authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL))
    .firestore();
  const applicantDb = testEnv
    .authenticatedContext(applicantUid, googleAuth(applicantUid, applicantEmail))
    .firestore();

  // Inst A Admin, Platform Owner, and Applicant can read approved request document
  await assertSucceeds(getDoc(doc(adminADb, 'institutionAccessRequests', reqId)));
  await assertSucceeds(getDoc(doc(ownerDb, 'institutionAccessRequests', reqId)));
  await assertSucceeds(getDoc(doc(applicantDb, 'institutionAccessRequests', reqId)));

  // Tenant-scoped list queries succeed for Inst A Admin, Platform Owner, and Applicant (own docs)
  await assertSucceeds(
    getDocs(query(collection(adminADb, 'institutionAccessRequests'), where('institutionId', '==', 'inst_a')))
  );
  await assertSucceeds(
    getDocs(query(collection(ownerDb, 'institutionAccessRequests'), where('institutionId', '==', 'inst_a')))
  );
  await assertSucceeds(
    getDocs(query(collection(applicantDb, 'institutionAccessRequests'), where('userId', '==', applicantUid)))
  );

  // Inst B Admin CANNOT read or list Inst A's access requests
  await assertFails(getDoc(doc(adminBDb, 'institutionAccessRequests', reqId)));
  await assertFails(
    getDocs(query(collection(adminBDb, 'institutionAccessRequests'), where('institutionId', '==', 'inst_a')))
  );
  await assertFails(getDocs(collection(adminADb, 'institutionAccessRequests')));

  // Neither Admin A nor Platform Owner nor Applicant may mutate access request directly from client SDK
  await assertFails(
    updateDoc(doc(adminADb, 'institutionAccessRequests', reqId), {
      status: 'REJECTED',
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(
    updateDoc(doc(ownerDb, 'institutionAccessRequests', reqId), {
      assignedRole: 'OPERATOR',
      updatedAt: serverTimestamp()
    })
  );

  // Audit logs subcollection is strictly server-only (zero client reads/writes)
  await assertFails(getDoc(doc(adminADb, 'institutionAccessRequests', reqId, 'auditLogs', 'log_1')));
  await assertFails(
    setDoc(doc(adminADb, 'institutionAccessRequests', reqId, 'auditLogs', 'log_spoof'), {
      requestId: reqId,
      institutionId: 'inst_a',
      applicantUid,
      approverUid: INST_A_ADMIN_UID,
      action: 'ACCESS_REQUEST_APPROVED',
      createdAt: serverTimestamp()
    })
  );
});

test('16. Phase 3 Stage 1 enforces parent institution status == ACTIVE and blocks direct client membership mutations', async () => {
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
    await setDoc(doc(adminDb, 'institutions', 'inst_susp'), {
      id: 'inst_susp',
      slug: 'inst_susp',
      name: 'Suspended Institution',
      code: 'SUSP',
      status: 'SUSPENDED',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_susp', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'inst_susp',
      email: 'admin.a@inst.edu.my',
      displayName: 'Admin A',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'users', INST_A_OPERATOR_UID, 'memberships', 'inst_susp'), {
      uid: INST_A_OPERATOR_UID,
      institutionId: 'inst_susp',
      institutionName: 'Suspended Institution',
      institutionCode: 'SUSP',
      role: 'OPERATOR',
      status: 'ACTIVE',
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_susp', 'staff', 'ST900'), {
      id: 'ST900',
      institutionId: 'inst_susp',
      name: 'Suspended Staff',
      department: 'IT',
      position: 'Pegawai',
      email: 'st900@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });
  });

  const suspAdminDb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my'))
    .firestore();
  const ownerDb = testEnv
    .authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL))
    .firestore();

  // Active member of a SUSPENDED institution cannot read or write operational data
  await assertFails(getDoc(doc(suspAdminDb, 'institutions', 'inst_susp')));
  await assertFails(getDoc(doc(suspAdminDb, 'institutions', 'inst_susp', 'staff', 'ST900')));
  await assertFails(
    setDoc(doc(suspAdminDb, 'institutions', 'inst_susp', 'staff', 'ST901'), {
      id: 'ST901',
      institutionId: 'inst_susp',
      name: 'Blocked Staff',
      department: 'IT',
      position: 'Pegawai',
      email: 'st901@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  // Platform Owner retains governance read/reactivation access on SUSPENDED institution
  await assertSucceeds(getDoc(doc(ownerDb, 'institutions', 'inst_susp')));
  await assertSucceeds(
    updateDoc(doc(ownerDb, 'institutions', 'inst_susp'), {
      status: 'ACTIVE',
      updatedAt: serverTimestamp()
    })
  );

  // Direct client updates/deletes on users/{uid}/memberships/{institutionId} are strictly denied
  await assertFails(
    updateDoc(doc(ownerDb, 'users', INST_A_OPERATOR_UID, 'memberships', 'inst_susp'), {
      status: 'REVOKED',
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(deleteDoc(doc(ownerDb, 'users', INST_A_OPERATOR_UID, 'memberships', 'inst_susp')));
});

test('17. Phase 3 Stage 2 enforces DEPARTMENT_MANAGER isolation, OPERATOR scanner-only scope, attendance validation, and legacy VIEWER denial', async () => {
  const deptMgrUid = 'uid_stage2_dept_mgr';
  const operatorUid = 'uid_stage2_operator';
  const legacyViewerUid = 'uid_stage2_legacy_viewer';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const adminDb = ctx.firestore();
    await setDoc(doc(adminDb, 'institutions', 'inst_s2'), {
      id: 'inst_s2',
      slug: 'inst-s2',
      name: 'Stage 2 College',
      code: 'S2C',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'settings', 'general'), {
      institutionId: 'inst_s2',
      institutionName: 'Stage 2 College',
      qrPrefix: 'S2C',
      allowManualOverride: true,
      timezone: 'Asia/Kuala_Lumpur',
      updatedByUid: OWNER_1_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'inst_s2',
      email: 'admin.s2@inst.edu.my',
      displayName: 'Admin S2',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'members', deptMgrUid), {
      uid: deptMgrUid,
      institutionId: 'inst_s2',
      email: 'mgr.s2@inst.edu.my',
      displayName: 'Pengurus Akademik',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE',
      managedDepartments: ['Akademik'],
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'members', operatorUid), {
      uid: operatorUid,
      institutionId: 'inst_s2',
      email: 'op.s2@inst.edu.my',
      displayName: 'Operator S2',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'members', legacyViewerUid), {
      uid: legacyViewerUid,
      institutionId: 'inst_s2',
      email: 'viewer.s2@inst.edu.my',
      displayName: 'Legacy Viewer S2',
      role: 'VIEWER',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'users', legacyViewerUid, 'memberships', 'inst_s2'), {
      uid: legacyViewerUid,
      institutionId: 'inst_s2',
      institutionName: 'Stage 2 College',
      institutionCode: 'S2C',
      role: 'VIEWER',
      status: 'ACTIVE',
      updatedAt: new Date()
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'staff', 'ST_AKAD'), {
      id: 'ST_AKAD',
      institutionId: 'inst_s2',
      name: 'Staf Akademik',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'akad@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'staff', 'ST_KEW'), {
      id: 'ST_KEW',
      institutionId: 'inst_s2',
      name: 'Staf Kewangan',
      department: 'Kewangan',
      position: 'Pegawai',
      email: 'kew@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'events', 'EVT_AKAD_OPEN'), {
      id: 'EVT_AKAD_OPEN',
      institutionId: 'inst_s2',
      name: 'Sesi Akademik',
      status: 'OPEN',
      targetDepartments: ['Akademik'],
      ownerUid: deptMgrUid,
      createdByUid: deptMgrUid,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'events', 'EVT_KEW_OPEN'), {
      id: 'EVT_KEW_OPEN',
      institutionId: 'inst_s2',
      name: 'Sesi Kewangan',
      status: 'OPEN',
      targetDepartments: ['Kewangan'],
      ownerUid: INST_A_ADMIN_UID,
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'events', 'EVT_CLOSED'), {
      id: 'EVT_CLOSED',
      institutionId: 'inst_s2',
      name: 'Sesi Ditutup',
      status: 'CLOSED',
      targetDepartments: ['Akademik'],
      ownerUid: INST_A_ADMIN_UID,
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'), {
      id: 'EVT_CLOSED__ST_AKAD',
      institutionId: 'inst_s2',
      eventId: 'EVT_CLOSED',
      eventName: 'Sesi Ditutup',
      staffId: 'ST_AKAD',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: new Date(),
      formattedTime: '08:00 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: INST_A_ADMIN_UID
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_KEW_OPEN__ST_KEW'), {
      id: 'EVT_KEW_OPEN__ST_KEW',
      institutionId: 'inst_s2',
      eventId: 'EVT_KEW_OPEN',
      eventName: 'Sesi Kewangan',
      staffId: 'ST_KEW',
      staffName: 'Staf Kewangan',
      staffDepartment: 'Kewangan',
      timestamp: new Date(),
      formattedTime: '08:05 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: INST_A_ADMIN_UID
    });
  });

  const deptMgrDb = testEnv
    .authenticatedContext(deptMgrUid, googleAuth(deptMgrUid, 'mgr.s2@inst.edu.my'))
    .firestore();
  const operatorDb = testEnv
    .authenticatedContext(operatorUid, googleAuth(operatorUid, 'op.s2@inst.edu.my'))
    .firestore();
  const legacyViewerDb = testEnv
    .authenticatedContext(legacyViewerUid, googleAuth(legacyViewerUid, 'viewer.s2@inst.edu.my'))
    .firestore();

  // 1) DEPARTMENT_MANAGER: strictly isolated to managedDepartments
  await assertSucceeds(getDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'staff', 'ST_AKAD')));
  await assertFails(getDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'staff', 'ST_KEW')));
  await assertSucceeds(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s2', 'staff'),
        where('institutionId', '==', 'inst_s2'),
        where('department', 'in', ['Akademik'])
      )
    )
  );
  await assertFails(
    getDocs(
      query(collection(deptMgrDb, 'institutions', 'inst_s2', 'staff'), where('institutionId', '==', 'inst_s2'))
    )
  );
  await assertSucceeds(getDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'events', 'EVT_AKAD_OPEN')));
  await assertFails(getDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'events', 'EVT_KEW_OPEN')));
  await assertSucceeds(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s2', 'events'),
        where('institutionId', '==', 'inst_s2'),
        where('targetDepartments', 'array-contains-any', ['Akademik'])
      )
    )
  );
  await assertFails(
    getDocs(
      query(collection(deptMgrDb, 'institutions', 'inst_s2', 'events'), where('institutionId', '==', 'inst_s2'))
    )
  );
  await assertFails(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s2', 'events'),
        where('institutionId', '==', 'inst_s2'),
        where('targetDepartments', 'array-contains-any', ['Kewangan'])
      )
    )
  );
  await assertSucceeds(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s2', 'attendanceRecords'),
        where('institutionId', '==', 'inst_s2'),
        where('staffDepartment', 'in', ['Akademik'])
      )
    )
  );
  await assertFails(
    getDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_KEW_OPEN__ST_KEW'))
  );
  // Cross-department scan & spoofed staffDepartment rejected
  await assertFails(
    setDoc(doc(deptMgrDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_AKAD_OPEN__ST_KEW'), {
      id: 'EVT_AKAD_OPEN__ST_KEW',
      institutionId: 'inst_s2',
      eventId: 'EVT_AKAD_OPEN',
      eventName: 'Sesi Akademik',
      staffId: 'ST_KEW',
      staffName: 'Staf Kewangan',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:00 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: deptMgrUid
    })
  );

  // 2) OPERATOR: single-doc staff get only (NO list), OPEN events only, own attendance list only
  await assertSucceeds(getDoc(doc(operatorDb, 'institutions', 'inst_s2', 'staff', 'ST_AKAD')));
  await assertFails(
    getDocs(
      query(collection(operatorDb, 'institutions', 'inst_s2', 'staff'), where('institutionId', '==', 'inst_s2'))
    )
  );
  await assertSucceeds(
    getDocs(
      query(
        collection(operatorDb, 'institutions', 'inst_s2', 'events'),
        where('institutionId', '==', 'inst_s2'),
        where('status', '==', 'OPEN')
      )
    )
  );
  await assertFails(getDoc(doc(operatorDb, 'institutions', 'inst_s2', 'events', 'EVT_CLOSED')));
  await assertFails(
    getDocs(
      query(
        collection(operatorDb, 'institutions', 'inst_s2', 'attendanceRecords'),
        where('institutionId', '==', 'inst_s2')
      )
    )
  );
  await assertSucceeds(
    getDocs(
      query(
        collection(operatorDb, 'institutions', 'inst_s2', 'attendanceRecords'),
        where('institutionId', '==', 'inst_s2'),
        where('recordedByUid', '==', operatorUid)
      )
    )
  );
  // Operator cannot scan staff whose department is outside event targetDepartments
  await assertFails(
    setDoc(doc(operatorDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_AKAD_OPEN__ST_KEW'), {
      id: 'EVT_AKAD_OPEN__ST_KEW',
      institutionId: 'inst_s2',
      eventId: 'EVT_AKAD_OPEN',
      eventName: 'Sesi Akademik',
      staffId: 'ST_KEW',
      staffName: 'Staf Kewangan',
      staffDepartment: 'Kewangan',
      timestamp: serverTimestamp(),
      formattedTime: '09:01 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: operatorUid
    })
  );

  // 3) LEGACY VIEWER: retains own membership summary read, DENIED all operational reads/writes
  await assertSucceeds(getDoc(doc(legacyViewerDb, 'users', legacyViewerUid, 'memberships', 'inst_s2')));
  await assertFails(getDoc(doc(legacyViewerDb, 'institutions', 'inst_s2')));
  await assertFails(getDoc(doc(legacyViewerDb, 'institutions', 'inst_s2', 'settings', 'general')));
  await assertFails(getDoc(doc(legacyViewerDb, 'institutions', 'inst_s2', 'staff', 'ST_AKAD')));
  await assertFails(getDoc(doc(legacyViewerDb, 'institutions', 'inst_s2', 'events', 'EVT_AKAD_OPEN')));
  await assertFails(
    getDoc(doc(legacyViewerDb, 'institutions', 'inst_s2', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'))
  );
});

test('18. Phase 3 Stage 5 security negative-test matrix: Platform Owner without membership, revoked/rejected users, forged staffDepartment, cross-department queries, and Operator/Manager/Viewer attacks', async () => {
  const deptMgrUid = 'uid_s5_dept_mgr';
  const operatorUid = 'uid_s5_operator';
  const otherOperatorUid = 'uid_s5_operator_2';
  const legacyViewerUid = 'uid_s5_viewer';
  const revokedUid = 'uid_s5_revoked';
  const rejectedUid = 'uid_s5_rejected';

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
    await setDoc(doc(adminDb, 'institutions', 'inst_s5'), {
      id: 'inst_s5',
      slug: 'inst-s5',
      name: 'Stage 5 Security College',
      code: 'S5C',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'settings', 'general'), {
      institutionId: 'inst_s5',
      qrPrefix: 'S5C',
      allowManualOverride: true,
      requireAuthorizedDevice: false,
      timezone: 'Asia/Kuala_Lumpur',
      updatedByUid: OWNER_1_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'inst_s5',
      email: 'admin.s5@inst.edu.my',
      displayName: 'Admin S5',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'members', deptMgrUid), {
      uid: deptMgrUid,
      institutionId: 'inst_s5',
      email: 'mgr.s5@inst.edu.my',
      displayName: 'Manager Akademik',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE',
      managedDepartments: ['Akademik'],
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'members', operatorUid), {
      uid: operatorUid,
      institutionId: 'inst_s5',
      email: 'op.s5@inst.edu.my',
      displayName: 'Operator S5',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'members', legacyViewerUid), {
      uid: legacyViewerUid,
      institutionId: 'inst_s5',
      email: 'viewer.s5@inst.edu.my',
      displayName: 'Legacy Viewer S5',
      role: 'VIEWER',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'members', revokedUid), {
      uid: revokedUid,
      institutionId: 'inst_s5',
      email: 'revoked.s5@inst.edu.my',
      displayName: 'Revoked Admin S5',
      role: 'INSTITUTION_ADMIN',
      status: 'REVOKED',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutionAccessRequests', `inst_s5__${rejectedUid}`), {
      requestId: `inst_s5__${rejectedUid}`,
      institutionId: 'inst_s5',
      institutionSlug: 'inst-s5',
      userId: rejectedUid,
      userEmail: 'rejected.s5@gmail.com',
      userDisplayName: 'Rejected Applicant',
      status: 'REJECTED',
      requestedAt: new Date(),
      updatedAt: new Date(),
      reviewedByUid: INST_A_ADMIN_UID,
      reviewedByEmail: 'admin.s5@inst.edu.my',
      reviewedAt: new Date(),
      rejectionNote: 'Bukan staf institusi'
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'staff', 'ST_AKAD'), {
      id: 'ST_AKAD',
      institutionId: 'inst_s5',
      name: 'Staf Akademik',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'akad@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'staff', 'ST_KEW'), {
      id: 'ST_KEW',
      institutionId: 'inst_s5',
      name: 'Staf Kewangan',
      department: 'Kewangan',
      position: 'Pegawai',
      email: 'kew@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: new Date()
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'events', 'EVT_AKAD_OPEN'), {
      id: 'EVT_AKAD_OPEN',
      institutionId: 'inst_s5',
      name: 'Sesi Akademik',
      status: 'OPEN',
      targetDepartments: ['Akademik'],
      ownerUid: deptMgrUid,
      createdByUid: deptMgrUid,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'events', 'EVT_ALL_OPEN'), {
      id: 'EVT_ALL_OPEN',
      institutionId: 'inst_s5',
      name: 'Perhimpunan Institusi',
      status: 'OPEN',
      targetDepartments: null,
      ownerUid: INST_A_ADMIN_UID,
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'events', 'EVT_DRAFT'), {
      id: 'EVT_DRAFT',
      institutionId: 'inst_s5',
      name: 'Draf Sesi',
      status: 'DRAFT',
      targetDepartments: ['Akademik'],
      ownerUid: INST_A_ADMIN_UID,
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'events', 'EVT_CLOSED'), {
      id: 'EVT_CLOSED',
      institutionId: 'inst_s5',
      name: 'Sesi Ditutup',
      status: 'CLOSED',
      targetDepartments: ['Akademik'],
      ownerUid: INST_A_ADMIN_UID,
      createdByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });

    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'), {
      id: 'EVT_CLOSED__ST_AKAD',
      institutionId: 'inst_s5',
      eventId: 'EVT_CLOSED',
      eventName: 'Sesi Ditutup',
      staffId: 'ST_AKAD',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: new Date(),
      formattedTime: '08:00 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: otherOperatorUid
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_s5', 'scannerDevices', 'DEV_1'), {
      id: 'DEV_1',
      institutionId: 'inst_s5',
      label: 'Kaunter Utama',
      status: 'ACTIVE',
      registeredByUid: INST_A_ADMIN_UID,
      createdAt: new Date()
    });
  });

  // Note: OWNER_1_UID is a Platform Owner with NO membership record in inst_s5
  const ownerNoMemberDb = testEnv
    .authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL))
    .firestore();
  const adminDb = testEnv
    .authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.s5@inst.edu.my'))
    .firestore();
  const deptMgrDb = testEnv
    .authenticatedContext(deptMgrUid, googleAuth(deptMgrUid, 'mgr.s5@inst.edu.my'))
    .firestore();
  const operatorDb = testEnv
    .authenticatedContext(operatorUid, googleAuth(operatorUid, 'op.s5@inst.edu.my'))
    .firestore();
  const legacyViewerDb = testEnv
    .authenticatedContext(legacyViewerUid, googleAuth(legacyViewerUid, 'viewer.s5@inst.edu.my'))
    .firestore();
  const revokedDb = testEnv
    .authenticatedContext(revokedUid, googleAuth(revokedUid, 'revoked.s5@inst.edu.my'))
    .firestore();
  const rejectedDb = testEnv
    .authenticatedContext(rejectedUid, googleAuth(rejectedUid, 'rejected.s5@gmail.com'))
    .firestore();

  // 1) Platform Owner WITHOUT operational membership: governance allowed, operational DENIED
  await assertSucceeds(getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5')));
  await assertSucceeds(getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5', 'settings', 'general')));
  await assertSucceeds(
    getDocs(query(collection(ownerNoMemberDb, 'institutions', 'inst_s5', 'members'), where('institutionId', '==', 'inst_s5')))
  );
  await assertFails(getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5', 'staff', 'ST_AKAD')));
  await assertFails(
    getDocs(query(collection(ownerNoMemberDb, 'institutions', 'inst_s5', 'staff'), where('institutionId', '==', 'inst_s5')))
  );
  await assertFails(getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5', 'events', 'EVT_AKAD_OPEN')));
  await assertFails(
    getDocs(query(collection(ownerNoMemberDb, 'institutions', 'inst_s5', 'events'), where('institutionId', '==', 'inst_s5')))
  );
  await assertFails(
    getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'))
  );
  await assertFails(getDoc(doc(ownerNoMemberDb, 'institutions', 'inst_s5', 'scannerDevices', 'DEV_1')));

  // 2) Forged staffDepartment is denied for ALL roles (Admin, Operator, Manager)
  for (const [actorDb, actorUid, method] of [
    [adminDb, INST_A_ADMIN_UID, 'MANUAL_OVERRIDE'],
    [operatorDb, operatorUid, 'CAMERA_SCAN'],
    [deptMgrDb, deptMgrUid, 'CAMERA_SCAN']
  ]) {
    await assertFails(
      setDoc(doc(actorDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_AKAD_OPEN__ST_AKAD'), {
        id: 'EVT_AKAD_OPEN__ST_AKAD',
        institutionId: 'inst_s5',
        eventId: 'EVT_AKAD_OPEN',
        eventName: 'Sesi Akademik',
        staffId: 'ST_AKAD',
        staffName: 'Staf Akademik',
        staffDepartment: 'Kewangan', // FORGED: actual staff department is Akademik
        timestamp: serverTimestamp(),
        formattedTime: '09:00 AM',
        method,
        recordedByUid: actorUid
      })
    );
  }

  // 3) OPERATOR: valid CAMERA_SCAN on OPEN event succeeds; MANUAL_OVERRIDE, CLOSED event, DRAFT read, and other-operator CLOSED record get fail
  await assertSucceeds(
    setDoc(doc(operatorDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_AKAD_OPEN__ST_AKAD'), {
      id: 'EVT_AKAD_OPEN__ST_AKAD',
      institutionId: 'inst_s5',
      eventId: 'EVT_AKAD_OPEN',
      eventName: 'Sesi Akademik',
      staffId: 'ST_AKAD',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:05 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: operatorUid
    })
  );
  await assertFails(
    setDoc(doc(operatorDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_ALL_OPEN__ST_KEW'), {
      id: 'EVT_ALL_OPEN__ST_KEW',
      institutionId: 'inst_s5',
      eventId: 'EVT_ALL_OPEN',
      eventName: 'Perhimpunan Institusi',
      staffId: 'ST_KEW',
      staffName: 'Staf Kewangan',
      staffDepartment: 'Kewangan',
      timestamp: serverTimestamp(),
      formattedTime: '09:06 AM',
      method: 'MANUAL_OVERRIDE',
      recordedByUid: operatorUid
    })
  );
  await assertFails(
    setDoc(doc(operatorDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_KEW'), {
      id: 'EVT_CLOSED__ST_KEW',
      institutionId: 'inst_s5',
      eventId: 'EVT_CLOSED',
      eventName: 'Sesi Ditutup',
      staffId: 'ST_KEW',
      staffName: 'Staf Kewangan',
      staffDepartment: 'Kewangan',
      timestamp: serverTimestamp(),
      formattedTime: '09:07 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: operatorUid
    })
  );
  await assertFails(getDoc(doc(operatorDb, 'institutions', 'inst_s5', 'events', 'EVT_DRAFT')));
  await assertFails(getDoc(doc(operatorDb, 'institutions', 'inst_s5', 'events', 'EVT_CLOSED')));
  await assertFails(
    getDoc(doc(operatorDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'))
  );

  // 4) DEPARTMENT_MANAGER: cross-department queries and institution-wide (targetDepartments: null) event access/scans denied
  await assertFails(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s5', 'staff'),
        where('institutionId', '==', 'inst_s5'),
        where('department', 'in', ['Kewangan'])
      )
    )
  );
  await assertFails(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s5', 'attendanceRecords'),
        where('institutionId', '==', 'inst_s5'),
        where('staffDepartment', 'in', ['Kewangan'])
      )
    )
  );
  await assertFails(
    getDocs(
      query(
        collection(deptMgrDb, 'institutions', 'inst_s5', 'events'),
        where('institutionId', '==', 'inst_s5'),
        where('targetDepartments', 'array-contains-any', ['Kewangan'])
      )
    )
  );
  await assertFails(getDoc(doc(deptMgrDb, 'institutions', 'inst_s5', 'events', 'EVT_ALL_OPEN')));
  await assertFails(
    setDoc(doc(deptMgrDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_ALL_OPEN__ST_AKAD'), {
      id: 'EVT_ALL_OPEN__ST_AKAD',
      institutionId: 'inst_s5',
      eventId: 'EVT_ALL_OPEN',
      eventName: 'Perhimpunan Institusi',
      staffId: 'ST_AKAD',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:08 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: deptMgrUid
    })
  );

  // 5) Attendance records are immutable (no client updates even by Admin)
  await assertFails(
    updateDoc(doc(adminDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'), {
      staffDepartment: 'Kewangan'
    })
  );

  // 6) LEGACY VIEWER direct write attempts fail
  await assertFails(
    setDoc(doc(legacyViewerDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_ALL_OPEN__ST_AKAD'), {
      id: 'EVT_ALL_OPEN__ST_AKAD',
      institutionId: 'inst_s5',
      eventId: 'EVT_ALL_OPEN',
      eventName: 'Perhimpunan Institusi',
      staffId: 'ST_AKAD',
      staffName: 'Staf Akademik',
      staffDepartment: 'Akademik',
      timestamp: serverTimestamp(),
      formattedTime: '09:09 AM',
      method: 'CAMERA_SCAN',
      recordedByUid: legacyViewerUid
    })
  );

  // 7) REVOKED member (stale frontend state) and REJECTED applicant have ZERO operational access
  for (const blockedDb of [revokedDb, rejectedDb]) {
    await assertFails(getDoc(doc(blockedDb, 'institutions', 'inst_s5')));
    await assertFails(getDoc(doc(blockedDb, 'institutions', 'inst_s5', 'staff', 'ST_AKAD')));
    await assertFails(getDoc(doc(blockedDb, 'institutions', 'inst_s5', 'events', 'EVT_AKAD_OPEN')));
    await assertFails(
      getDoc(doc(blockedDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_CLOSED__ST_AKAD'))
    );
    await assertFails(
      setDoc(doc(blockedDb, 'institutions', 'inst_s5', 'attendanceRecords', 'EVT_ALL_OPEN__ST_AKAD'), {
        id: 'EVT_ALL_OPEN__ST_AKAD',
        institutionId: 'inst_s5',
        eventId: 'EVT_ALL_OPEN',
        eventName: 'Perhimpunan Institusi',
        staffId: 'ST_AKAD',
        staffName: 'Staf Akademik',
        staffDepartment: 'Akademik',
        timestamp: serverTimestamp(),
        formattedTime: '09:10 AM',
        method: 'CAMERA_SCAN',
        recordedByUid: blockedDb === revokedDb ? revokedUid : rejectedUid
      })
    );
  }
});

test('19. PSAD Phase 1 security rules: psadCredentials & publicReportSlugs deny-all, normalized staff email enforcement, and attendanceDeclarations RBAC', async () => {
  const deptMgrUid = 'uid_psad_mgr';
  const operatorUid = 'uid_psad_op';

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
    await setDoc(doc(adminDb, 'institutions', 'inst_psad'), {
      id: 'inst_psad',
      slug: 'inst-psad',
      name: 'PSAD Test College',
      code: 'PSAD',
      status: 'ACTIVE',
      createdByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'members', INST_A_ADMIN_UID), {
      uid: INST_A_ADMIN_UID,
      institutionId: 'inst_psad',
      email: 'admin.psad@inst.edu.my',
      displayName: 'Admin PSAD',
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE',
      assignedByUid: OWNER_1_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'members', deptMgrUid), {
      uid: deptMgrUid,
      institutionId: 'inst_psad',
      email: 'mgr.psad@inst.edu.my',
      displayName: 'Manager Akademik',
      role: 'DEPARTMENT_MANAGER',
      status: 'ACTIVE',
      managedDepartments: ['Akademik'],
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'members', operatorUid), {
      uid: operatorUid,
      institutionId: 'inst_psad',
      email: 'op.psad@inst.edu.my',
      displayName: 'Operator PSAD',
      role: 'OPERATOR',
      status: 'ACTIVE',
      assignedByUid: INST_A_ADMIN_UID,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'psadCredentials', 'ST001'), {
      staffId: 'ST001',
      institutionId: 'inst_psad',
      pinHash: 'a'.repeat(128),
      pinSalt: 'b'.repeat(32),
      hashAlgorithm: 'scrypt-v1',
      pinVersion: 1,
      mustChangePin: true,
      failedAttempts: 0,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'publicReportSlugs', 'psad_report_slug_0001'), {
      reportSlug: 'psad_report_slug_0001',
      institutionId: 'inst_psad',
      eventId: 'EVT_1',
      createdAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD'), {
      id: 'EVT_1__ST_AKAD',
      institutionId: 'inst_psad',
      eventId: 'EVT_1',
      staffId: 'ST_AKAD',
      staffDepartment: 'Akademik',
      declarationStatus: 'DECLARED',
      reasonCode: 'MC',
      remark: 'Demam panas',
      updatedAt: new Date()
    });
    await setDoc(doc(adminDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_KEW'), {
      id: 'EVT_1__ST_KEW',
      institutionId: 'inst_psad',
      eventId: 'EVT_1',
      staffId: 'ST_KEW',
      staffDepartment: 'Kewangan',
      declarationStatus: 'DECLARED',
      reasonCode: 'TL',
      remark: 'Mesyuarat luar',
      updatedAt: new Date()
    });
  });

  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const ownerDb = testEnv.authenticatedContext(OWNER_1_UID, googleAuth(OWNER_1_UID, OWNER_1_EMAIL)).firestore();
  const adminDb = testEnv.authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.psad@inst.edu.my')).firestore();
  const deptMgrDb = testEnv.authenticatedContext(deptMgrUid, googleAuth(deptMgrUid, 'mgr.psad@inst.edu.my')).firestore();
  const operatorDb = testEnv.authenticatedContext(operatorUid, googleAuth(operatorUid, 'op.psad@inst.edu.my')).firestore();
  const psadCustomTokenDb = testEnv.authenticatedContext('uid_psad_custom', providerAuth('uid_psad_custom', 'staff.psad@inst.edu.my', 'custom')).firestore();

  // 1) PSAD credentials, email uniqueness indexes, audit events, and public slugs deny ALL client reads and writes.
  for (const ctxDb of [unauthDb, ownerDb, adminDb, deptMgrDb, operatorDb, psadCustomTokenDb]) {
    await assertFails(getDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadCredentials', 'ST001')));
    await assertFails(setDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadCredentials', 'ST002'), { staffId: 'ST002' }));
    await assertFails(getDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadStaffEmailMappings', 'email_digest')));
    await assertFails(setDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadStaffEmailMappings', 'email_digest'), { staffId: 'ST002' }));
    await assertFails(getDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadCredentialAudit', 'audit_1')));
    await assertFails(setDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadCredentialAudit', 'audit_2'), { action: 'CREDENTIAL_PROVISIONED' }));
    await assertFails(getDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadLoginRateLimits', 'email_bucket')));
    await assertFails(setDoc(doc(ctxDb, 'institutions', 'inst_psad', 'psadLoginRateLimits', 'email_bucket'), { rateLimitAttempts: 1 }));
    await assertFails(getDoc(doc(ctxDb, 'publicReportSlugs', 'psad_report_slug_0001')));
    await assertFails(setDoc(doc(ctxDb, 'publicReportSlugs', 'psad_report_slug_9999'), { eventId: 'EVT_1' }));
  }
  await assertFails(getDoc(doc(psadCustomTokenDb, 'institutions', 'inst_psad')));
  await assertFails(getDoc(doc(psadCustomTokenDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD')));

  // 2) Staff writes enforce non-empty normalized lowercase valid email
  await assertFails(
    setDoc(doc(adminDb, 'institutions', 'inst_psad', 'staff', 'ST_EMPTY'), {
      id: 'ST_EMPTY',
      institutionId: 'inst_psad',
      name: 'No Email',
      department: 'Akademik',
      position: 'Pensyarah',
      email: '',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );
  await assertFails(
    setDoc(doc(adminDb, 'institutions', 'inst_psad', 'staff', 'ST_UPPER'), {
      id: 'ST_UPPER',
      institutionId: 'inst_psad',
      name: 'Upper Email',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'Upper@Inst.Edu.My',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );
  await assertSucceeds(
    setDoc(doc(adminDb, 'institutions', 'inst_psad', 'staff', 'ST_VALID'), {
      id: 'ST_VALID',
      institutionId: 'inst_psad',
      name: 'Valid Email Staff',
      department: 'Akademik',
      position: 'Pensyarah',
      email: 'valid.staff@inst.edu.my',
      status: 'ACTIVE',
      updatedByUid: INST_A_ADMIN_UID,
      updatedAt: serverTimestamp()
    })
  );

  // 3) attendanceDeclarations: Institution Admin reads all; Dept Manager reads own department only; Operator/unauth denied; all client writes denied
  await assertSucceeds(getDoc(doc(adminDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD')));
  await assertSucceeds(getDoc(doc(adminDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_KEW')));
  await assertSucceeds(getDoc(doc(deptMgrDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD')));
  await assertFails(getDoc(doc(deptMgrDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_KEW')));
  await assertFails(getDoc(doc(operatorDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD')));
  await assertFails(getDoc(doc(unauthDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_AKAD')));
  await assertFails(
    setDoc(doc(adminDb, 'institutions', 'inst_psad', 'attendanceDeclarations', 'EVT_1__ST_NEW'), {
      id: 'EVT_1__ST_NEW',
      institutionId: 'inst_psad',
      eventId: 'EVT_1',
      staffId: 'ST_NEW',
      staffDepartment: 'Akademik',
      declarationStatus: 'DECLARED',
      reasonCode: 'MC',
      updatedAt: serverTimestamp()
    })
  );
});

test('20. ARCHIVED session records remain readable but cannot be renamed, deleted, or exposed through direct public slug reads', async () => {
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
    await setDoc(doc(db, 'institutions', 'kpmbp', 'events', 'EVT-ARCHIVE'), {
      id: 'EVT-ARCHIVE', institutionId: 'kpmbp', name: 'Frozen session', status: 'ARCHIVED',
      createdByUid: INST_A_ADMIN_UID, ownerUid: INST_A_ADMIN_UID, createdAt: new Date(), updatedAt: new Date()
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'events', 'EVT-LOCKED'), {
      id: 'EVT-LOCKED', institutionId: 'kpmbp', name: 'Locked session', status: 'OPEN',
      targetDepartments: ['IT'], maintenanceOperation: { type: 'RENAME', operationId: 'operation_1' },
      createdByUid: INST_A_ADMIN_UID, ownerUid: INST_A_ADMIN_UID, createdAt: new Date(), updatedAt: new Date()
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'events', 'EVT-OPEN-DELETE'), {
      id: 'EVT-OPEN-DELETE', institutionId: 'kpmbp', name: 'Delete allowed', status: 'CLOSED',
      createdByUid: INST_A_ADMIN_UID, ownerUid: INST_A_ADMIN_UID, createdAt: new Date(), updatedAt: new Date()
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'staff', 'ST-LOCKED'), {
      id: 'ST-LOCKED', institutionId: 'kpmbp', name: 'Locked Test Staff', department: 'IT', status: 'ACTIVE'
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-ARCHIVE__ST-1'), {
      id: 'EVT-ARCHIVE__ST-1', institutionId: 'kpmbp', eventId: 'EVT-ARCHIVE', eventName: 'Frozen session',
      staffId: 'ST-1', staffName: 'Example', staffDepartment: 'IT', timestamp: new Date(), formattedTime: '09:00 AM',
      method: 'CAMERA_SCAN', recordedByUid: INST_A_ADMIN_UID
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-OPEN-DELETE__ST-OK'), {
      id: 'EVT-OPEN-DELETE__ST-OK', institutionId: 'kpmbp', eventId: 'EVT-OPEN-DELETE', eventName: 'Delete allowed',
      staffId: 'ST-OK', staffName: 'Example', staffDepartment: 'IT', timestamp: new Date(), formattedTime: '09:00 AM',
      method: 'CAMERA_SCAN', recordedByUid: INST_A_ADMIN_UID
    });
    await setDoc(doc(db, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-LOCKED__ST-LOCKED'), {
      id: 'EVT-LOCKED__ST-LOCKED', institutionId: 'kpmbp', eventId: 'EVT-LOCKED', eventName: 'Locked session',
      staffId: 'ST-LOCKED', staffName: 'Locked Test Staff', staffDepartment: 'IT', timestamp: new Date(),
      formattedTime: '09:00 AM', method: 'CAMERA_SCAN', recordedByUid: INST_A_ADMIN_UID
    });
    await setDoc(doc(db, 'publicReportSlugs', 'public_slug_test_123456'), {
      reportSlug: 'public_slug_test_123456', institutionId: 'kpmbp', eventId: 'EVT-ARCHIVE', createdAt: new Date()
    });
  });

  const adminDb = testEnv.authenticatedContext(INST_A_ADMIN_UID, googleAuth(INST_A_ADMIN_UID, 'admin.a@inst.edu.my')).firestore();
  const archivedEvent = doc(adminDb, 'institutions', 'kpmbp', 'events', 'EVT-ARCHIVE');
  const archivedRecord = doc(adminDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-ARCHIVE__ST-1');
  await assertSucceeds(getDoc(archivedEvent));
  await assertSucceeds(getDoc(archivedRecord));
  await assertFails(updateDoc(archivedEvent, { name: 'Attempted change', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(archivedEvent));
  await assertFails(deleteDoc(archivedRecord));
  await assertSucceeds(deleteDoc(doc(adminDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-OPEN-DELETE__ST-OK')));
  const lockedEvent = doc(adminDb, 'institutions', 'kpmbp', 'events', 'EVT-LOCKED');
  await assertFails(updateDoc(lockedEvent, { name: 'Race rename', updatedAt: serverTimestamp() }));
  await assertFails(deleteDoc(lockedEvent));
  const lockedRecord = doc(adminDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-LOCKED__ST-LOCKED');
  await assertFails(deleteDoc(lockedRecord));
  await assertFails(updateDoc(lockedRecord, { eventName: 'Changed' }));
  await assertFails(setDoc(doc(adminDb, 'institutions', 'kpmbp', 'attendanceRecords', 'EVT-LOCKED__ST-LOCKED'), {
    id: 'EVT-LOCKED__ST-LOCKED', institutionId: 'kpmbp', eventId: 'EVT-LOCKED', eventName: 'Locked session',
    staffId: 'ST-LOCKED', staffName: 'Locked Test Staff', staffDepartment: 'IT', timestamp: serverTimestamp(),
    formattedTime: '09:00 AM', method: 'CAMERA_SCAN', recordedByUid: INST_A_ADMIN_UID
  }));
  await assertFails(getDoc(doc(testEnv.unauthenticatedContext().firestore(), 'publicReportSlugs', 'public_slug_test_123456')));
});

