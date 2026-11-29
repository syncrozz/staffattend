import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSignedInRequest,
  assertVerifiedFirebaseUserRecord,
  canUserAutoActivateAdmin,
  isVerifiedPlatformOwnerRecord,
  requireVerifiedPlatformOwnerAuth,
  resolveVerifiedClaimEmail
} from './authGuard.js';
import { findClaimableInvitations } from './memberInvitations.js';

class MockHttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

test('assertSignedInRequest accepts verified Microsoft 365 and Google tokens', () => {
  const msAuth = assertSignedInRequest(
    {
      auth: {
        uid: 'uid_ms_001',
        token: {
          email: 'Staff.MARA@mara.gov.my',
          email_verified: true,
          firebase: { sign_in_provider: 'microsoft.com' }
        }
      }
    },
    MockHttpsError
  );
  assert.deepEqual(msAuth, {
    uid: 'uid_ms_001',
    email: 'staff.mara@mara.gov.my',
    signInProvider: 'microsoft.com'
  });

  const googleAuth = assertSignedInRequest(
    {
      auth: {
        uid: 'uid_google_001',
        token: {
          email: 'Admin@gmail.com',
          email_verified: true,
          firebase: { sign_in_provider: 'google.com' }
        }
      }
    },
    MockHttpsError
  );
  assert.deepEqual(googleAuth, {
    uid: 'uid_google_001',
    email: 'admin@gmail.com',
    signInProvider: 'google.com'
  });
});

test('assertSignedInRequest rejects unverified email and unapproved providers', () => {
  assert.throws(
    () =>
      assertSignedInRequest(
        {
          auth: {
            uid: 'uid_ms_unverified',
            token: {
              email: 'staff@mara.gov.my',
              email_verified: false,
              firebase: { sign_in_provider: 'microsoft.com' }
            }
          }
        },
        MockHttpsError
      ),
    (err) => err.code === 'unauthenticated'
  );

  assert.throws(
    () =>
      assertSignedInRequest(
        {
          auth: {
            uid: 'uid_google_unverified',
            token: {
              email: 'admin@gmail.com',
              email_verified: false,
              firebase: { sign_in_provider: 'google.com' }
            }
          }
        },
        MockHttpsError
      ),
    (err) => err.code === 'unauthenticated'
  );

  assert.throws(
    () =>
      assertSignedInRequest(
        {
          auth: {
            uid: 'uid_bad_provider',
            token: {
              email: 'staff@mara.gov.my',
              email_verified: true,
              firebase: { sign_in_provider: 'password' }
            }
          }
        },
        MockHttpsError
      ),
    (err) => err.code === 'unauthenticated'
  );
});

test('assertVerifiedFirebaseUserRecord rejects disabled users and unlinked providers', () => {
  assert.throws(
    () =>
      assertVerifiedFirebaseUserRecord(
        {
          uid: 'uid_disabled',
          disabled: true,
          emailVerified: true,
          email: 'staff@mara.gov.my',
          providerData: [{ providerId: 'microsoft.com', email: 'staff@mara.gov.my' }]
        },
        'microsoft.com',
        MockHttpsError
      ),
    (err) => err.code === 'permission-denied'
  );

  assert.throws(
    () =>
      assertVerifiedFirebaseUserRecord(
        {
          uid: 'uid_wrong_link',
          disabled: false,
          emailVerified: true,
          email: 'staff@mara.gov.my',
          providerData: [{ providerId: 'google.com', email: 'staff@mara.gov.my' }]
        },
        'microsoft.com',
        MockHttpsError
      ),
    (err) => err.code === 'permission-denied'
  );
});

test('resolveVerifiedClaimEmail supports Microsoft invitation claiming including linked Google->Microsoft accounts', () => {
  const msRecord = {
    uid: 'uid_ms_mara',
    disabled: false,
    emailVerified: true,
    email: 'nurul@mara.gov.my',
    providerData: [{ providerId: 'microsoft.com', email: 'nurul@mara.gov.my' }]
  };

  const claimedEmail = resolveVerifiedClaimEmail(
    'Nurul@MARA.gov.my',
    'microsoft.com',
    msRecord,
    MockHttpsError
  );
  assert.equal(claimedEmail, 'nurul@mara.gov.my');

  const invitations = [
    { id: 'inv_1', status: 'PENDING', email: 'nurul@mara.gov.my', institutionId: 'kpmbp', role: 'OPERATOR' },
    { id: 'inv_2', status: 'PENDING', email: 'other@mara.gov.my', institutionId: 'kpmbp', role: 'VIEWER' }
  ];
  assert.deepEqual(
    findClaimableInvitations(invitations, claimedEmail).map((i) => i.id),
    ['inv_1']
  );

  const linkedUserRecord = {
    uid: 'uid_existing_google',
    disabled: false,
    emailVerified: true,
    email: 'nurul@gmail.com',
    providerData: [
      { providerId: 'google.com', email: 'nurul@gmail.com' },
      { providerId: 'microsoft.com', email: 'nurul@mara.gov.my' }
    ]
  };
  assert.equal(
    resolveVerifiedClaimEmail('nurul@mara.gov.my', 'microsoft.com', linkedUserRecord, MockHttpsError),
    'nurul@mara.gov.my'
  );
});

test('resolveVerifiedClaimEmail rejects unverified Google accounts even when email matches an appointment', () => {
  const unverifiedGoogleRecord = {
    uid: 'uid_unverified_google',
    disabled: false,
    emailVerified: false,
    email: 'appointed@gmail.com',
    providerData: [{ providerId: 'google.com', email: 'appointed@gmail.com' }]
  };

  assert.throws(
    () =>
      resolveVerifiedClaimEmail(
        'appointed@gmail.com',
        'google.com',
        unverifiedGoogleRecord,
        MockHttpsError
      ),
    (err) => err.code === 'permission-denied'
  );
});

test('isVerifiedPlatformOwnerRecord and requireVerifiedPlatformOwnerAuth enforce Google-only Owner privileges', () => {
  const ownerRecord = {
    uid: 'uid_owner_2',
    disabled: false,
    emailVerified: true,
    email: 'festivalseni.kpmbp@gmail.com',
    providerData: [
      { providerId: 'google.com', email: 'festivalseni.kpmbp@gmail.com' },
      { providerId: 'microsoft.com', email: 'festivalseni.kpmbp@mara.gov.my' }
    ]
  };
  const ownerDoc = {
    uid: 'uid_owner_2',
    email: 'festivalseni.kpmbp@gmail.com',
    role: 'PLATFORM_OWNER',
    status: 'ACTIVE'
  };

  assert.equal(
    isVerifiedPlatformOwnerRecord({
      uid: 'uid_owner_2',
      tokenEmail: 'festivalseni.kpmbp@gmail.com',
      signInProvider: 'google.com',
      userRecord: ownerRecord,
      ownerSnapshotExists: true,
      ownerSnapshotData: ownerDoc
    }),
    true
  );

  assert.doesNotThrow(() =>
    requireVerifiedPlatformOwnerAuth(
      {
        uid: 'uid_owner_2',
        tokenEmail: 'festivalseni.kpmbp@gmail.com',
        signInProvider: 'google.com',
        userRecord: ownerRecord,
        ownerSnapshotExists: true,
        ownerSnapshotData: ownerDoc
      },
      MockHttpsError
    )
  );

  // Even if email matches allowlist, Microsoft sign-in never receives Platform Owner privilege
  assert.equal(
    isVerifiedPlatformOwnerRecord({
      uid: 'uid_owner_2',
      tokenEmail: 'festivalseni.kpmbp@gmail.com',
      signInProvider: 'microsoft.com',
      userRecord: ownerRecord,
      ownerSnapshotExists: true,
      ownerSnapshotData: ownerDoc
    }),
    false
  );

  // Institution Admin (non-Platform-Owner) cannot pass requireVerifiedPlatformOwnerAuth
  assert.throws(
    () =>
      requireVerifiedPlatformOwnerAuth(
        {
          uid: 'uid_inst_admin',
          tokenEmail: 'inst.admin@gmail.com',
          signInProvider: 'google.com',
          userRecord: {
            uid: 'uid_inst_admin',
            disabled: false,
            emailVerified: true,
            email: 'inst.admin@gmail.com',
            providerData: [{ providerId: 'google.com', email: 'inst.admin@gmail.com' }]
          },
          ownerSnapshotExists: false,
          ownerSnapshotData: null
        },
        MockHttpsError
      ),
    (err) => err.code === 'permission-denied'
  );
});

test('canUserAutoActivateAdmin only auto-activates verified Google-linked records matching the appointed email', () => {
  assert.equal(
    canUserAutoActivateAdmin(
      {
        uid: 'uid_g_verified',
        disabled: false,
        emailVerified: true,
        email: 'admin@gmail.com',
        providerData: [{ providerId: 'google.com', email: 'admin@gmail.com' }]
      },
      'Admin@gmail.com'
    ),
    true
  );

  assert.equal(
    canUserAutoActivateAdmin(
      {
        uid: 'uid_ms_only',
        disabled: false,
        emailVerified: true,
        email: 'admin@mara.gov.my',
        providerData: [{ providerId: 'microsoft.com', email: 'admin@mara.gov.my' }]
      },
      'admin@mara.gov.my'
    ),
    false
  );

  assert.equal(
    canUserAutoActivateAdmin(
      {
        uid: 'uid_mixed_mismatch',
        disabled: false,
        emailVerified: true,
        email: 'admin@mara.gov.my',
        providerData: [
          { providerId: 'microsoft.com', email: 'admin@mara.gov.my' },
          { providerId: 'google.com', email: 'other@gmail.com' }
        ]
      },
      'admin@mara.gov.my'
    ),
    false
  );

  assert.equal(
    canUserAutoActivateAdmin(
      {
        uid: 'uid_g_unverified',
        disabled: false,
        emailVerified: false,
        email: 'admin@gmail.com',
        providerData: [{ providerId: 'google.com', email: 'admin@gmail.com' }]
      },
      'admin@gmail.com'
    ),
    false
  );
});
