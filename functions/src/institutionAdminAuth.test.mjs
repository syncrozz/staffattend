import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  evaluateInstitutionAdminAccess,
  isAcceptedAdminAppointmentValid
} from './institutionAdminAuth.js';

const INST_ID = 'kpmbp';
const ACTIVE_INST = { id: INST_ID, name: 'KPMBP', code: 'KPMBP', status: 'ACTIVE' };
const SUSPENDED_INST = { id: INST_ID, name: 'KPMBP', code: 'KPMBP', status: 'SUSPENDED' };

function makeUserRecord(uid, email, providers = ['google.com']) {
  return {
    uid,
    email,
    emailVerified: true,
    disabled: false,
    providerData: providers.map((providerId) => ({ providerId, email }))
  };
}

test('Security Matrix 1: Original active Institution Admin -> ALLOW', () => {
  const uid = 'uid_original_admin';
  const email = 'creator@inst.edu.my';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: {
      uid,
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: {
      uid,
      institutionId: INST_ID,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    appointmentData: null,
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, true);
  assert.equal(result.needsReconciliation, false);
});

test('Security Matrix 2: Appointed and accepted Institution Admin -> ALLOW (including safe reconciliation when membership docs are missing or stale)', () => {
  const uid = 'uid_appointed_admin';
  const email = 'appointed.admin@gmail.com';
  const acceptedAppointment = {
    institutionId: INST_ID,
    email,
    role: 'INSTITUTION_ADMIN',
    status: 'ACCEPTED',
    requiredProvider: 'google.com',
    acceptedUid: uid,
    appointedByUid: 'uid_owner_1'
  };

  // Case 2a: Missing members/{uid} and missing users/{uid}/memberships/{inst}
  const missingMemberResult = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: null,
    userMembershipData: null,
    appointmentData: acceptedAppointment,
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });
  assert.equal(missingMemberResult.allowed, true);
  assert.equal(missingMemberResult.needsReconciliation, true);
  assert.equal(missingMemberResult.reconcileMember, true);
  assert.equal(missingMemberResult.reconcileUserMembership, true);

  // Case 2b: Existing member doc had stale OPERATOR role before promotion
  const staleRoleResult = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: {
      uid,
      institutionId: INST_ID,
      email,
      role: 'OPERATOR',
      status: 'ACTIVE'
    },
    userMembershipData: {
      uid,
      institutionId: INST_ID,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    appointmentData: acceptedAppointment,
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });
  assert.equal(staleRoleResult.allowed, true);
  assert.equal(staleRoleResult.needsReconciliation, true);
  assert.equal(staleRoleResult.reconcileMember, true);

  // Case 2c: Canonical member and user membership both active and synced
  const syncedResult = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: {
      uid,
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: {
      uid,
      institutionId: INST_ID,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    appointmentData: acceptedAppointment,
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });
  assert.equal(syncedResult.allowed, true);
  assert.equal(syncedResult.needsReconciliation, false);
});

test('Security Matrix 3: Pending appointment -> DENY (never repaired into active membership)', () => {
  const uid = 'uid_pending_admin';
  const email = 'pending.admin@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: null,
    userMembershipData: null,
    appointmentData: {
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'PENDING',
      requiredProvider: 'google.com'
    },
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.needsReconciliation, false);
  assert.equal(result.reason, 'APPOINTMENT_PENDING');
});

test('Security Matrix 4: Revoked appointment -> DENY (even if stale active member doc lingered)', () => {
  const uid = 'uid_revoked_admin';
  const email = 'revoked.admin@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: {
      uid,
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: null,
    appointmentData: {
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'REVOKED',
      revokedAt: '2026-11-28T00:00:00.000Z',
      acceptedUid: uid
    },
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.needsReconciliation, false);
  assert.equal(result.reason, 'APPOINTMENT_REVOKED');
});

test('Security Matrix 5 & 6: Operator and Viewer -> DENY', () => {
  for (const role of ['OPERATOR', 'VIEWER']) {
    const uid = `uid_${role.toLowerCase()}`;
    const email = `${role.toLowerCase()}@inst.edu.my`;
    const result = evaluateInstitutionAdminAccess({
      uid,
      institutionId: INST_ID,
      institutionData: ACTIVE_INST,
      memberData: {
        uid,
        institutionId: INST_ID,
        email,
        role,
        status: 'ACTIVE'
      },
      userMembershipData: {
        uid,
        institutionId: INST_ID,
        role,
        status: 'ACTIVE'
      },
      appointmentData: null,
      userRecord: makeUserRecord(uid, email),
      signInProvider: 'google.com'
    });
    assert.equal(result.allowed, false);
    assert.equal(result.needsReconciliation, false);
  }
});

test('Security Matrix 7: Platform Owner without institution admin membership -> DENY', () => {
  const uid = 'uid_platform_owner';
  const email = 'festivalseni.kpmbp@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: null,
    userMembershipData: null,
    appointmentData: null,
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.needsReconciliation, false);
});

test('Security Matrix 8: Admin from another institution -> DENY', () => {
  const uid = 'uid_other_inst_admin';
  const email = 'other.admin@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: null,
    userMembershipData: null,
    appointmentData: {
      institutionId: 'other_inst',
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACCEPTED',
      requiredProvider: 'google.com',
      acceptedUid: uid
    },
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.needsReconciliation, false);
});

test('Security Matrix 9: Accepted appointment with mismatched UID -> DENY', () => {
  const uid = 'uid_attacker';
  const email = 'appointed.admin@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: ACTIVE_INST,
    memberData: null,
    userMembershipData: null,
    appointmentData: {
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACCEPTED',
      requiredProvider: 'google.com',
      acceptedUid: 'uid_legitimate_admin'
    },
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.needsReconciliation, false);
});

test('Security Matrix 10: Suspended institution -> DENY', () => {
  const uid = 'uid_appointed_admin';
  const email = 'appointed.admin@gmail.com';
  const result = evaluateInstitutionAdminAccess({
    uid,
    institutionId: INST_ID,
    institutionData: SUSPENDED_INST,
    memberData: {
      uid,
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    userMembershipData: {
      uid,
      institutionId: INST_ID,
      role: 'INSTITUTION_ADMIN',
      status: 'ACTIVE'
    },
    appointmentData: {
      institutionId: INST_ID,
      email,
      role: 'INSTITUTION_ADMIN',
      status: 'ACCEPTED',
      requiredProvider: 'google.com',
      acceptedUid: uid
    },
    userRecord: makeUserRecord(uid, email),
    signInProvider: 'google.com'
  });

  assert.equal(result.allowed, false);
  assert.equal(result.reason, 'INSTITUTION_INACTIVE');
});

test('Google provider requirement is enforced for accepted Institution Admin appointment reconciliation', () => {
  const uid = 'uid_ms_user';
  const email = 'appointed.admin@gmail.com';
  const appointmentData = {
    institutionId: INST_ID,
    email,
    role: 'INSTITUTION_ADMIN',
    status: 'ACCEPTED',
    requiredProvider: 'google.com',
    acceptedUid: uid
  };

  assert.equal(
    isAcceptedAdminAppointmentValid({
      uid,
      institutionId: INST_ID,
      institutionData: ACTIVE_INST,
      appointmentData,
      userRecord: makeUserRecord(uid, email, ['microsoft.com']),
      signInProvider: 'microsoft.com'
    }),
    false
  );
});

test('Backend & frontend wiring ensures reconciliation without hardcoding any user accounts', () => {
  const functionsIndex = fs.readFileSync('functions/src/index.js', 'utf8');
  const institutionContext = fs.readFileSync('src/contexts/InstitutionContext.tsx', 'utf8');
  const authContext = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');

  assert.match(functionsIndex, /evaluateInstitutionAdminAccess/);
  assert.match(functionsIndex, /reconcileInstitutionAdminMembershipDocs/);
  assert.match(institutionContext, /reconcileMembershipAccess/);
  assert.match(institutionContext, /isInstitutionActive/);
  assert.match(authContext, /reconcileMembershipAccess:\s*claimPendingInvitations/);

  assert.doesNotMatch(functionsIndex, /kpmbp2u@gmail\.com/i);
  assert.doesNotMatch(institutionContext, /kpmbp2u@gmail\.com/i);
  assert.doesNotMatch(authContext, /kpmbp2u@gmail\.com/i);
});
