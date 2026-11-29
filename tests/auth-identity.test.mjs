import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  extractLinkedApprovedProviders,
  isPlatformOwnerBootstrapEligible,
  mapAuthError,
  verifyAuthenticatedIdentity
} from '../src/utils/authIdentity.ts';

const ALLOWLIST = new Set(['khaikerr@gmail.com', 'festivalseni.kpmbp@gmail.com']);

test('Microsoft 365 verified sign-in passes identity verification', () => {
  const result = verifyAuthenticatedIdentity(
    {
      uid: 'uid_mara_001',
      email: 'Ahmad.Faris@mara.gov.my',
      emailVerified: true,
      providerData: [{ providerId: 'microsoft.com', email: 'ahmad.faris@mara.gov.my' }]
    },
    'microsoft.com'
  );

  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.email, 'ahmad.faris@mara.gov.my');
    assert.equal(result.activeProvider, 'microsoft.com');
    assert.deepEqual(result.linkedProviders, ['microsoft.com']);
  }
});

test('Google verified sign-in passes identity verification', () => {
  const result = verifyAuthenticatedIdentity(
    {
      uid: 'uid_google_001',
      email: 'festivalseni.kpmbp@gmail.com',
      emailVerified: true,
      providerData: [{ providerId: 'google.com', email: 'festivalseni.kpmbp@gmail.com' }]
    },
    'google.com'
  );

  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.activeProvider, 'google.com');
    assert.deepEqual(result.linkedProviders, ['google.com']);
  }
});

test('Existing Google user who linked Microsoft 365 preserves both providers on the same UID', () => {
  const providers = extractLinkedApprovedProviders([
    { providerId: 'google.com', email: 'admin@gmail.com' },
    { providerId: 'microsoft.com', email: 'admin@mara.gov.my' }
  ]);
  assert.deepEqual(providers, ['google.com', 'microsoft.com']);

  const verifiedViaMs = verifyAuthenticatedIdentity(
    {
      uid: 'uid_linked_001',
      email: 'admin@gmail.com',
      emailVerified: true,
      providerData: [
        { providerId: 'google.com', email: 'admin@gmail.com' },
        { providerId: 'microsoft.com', email: 'admin@mara.gov.my' }
      ]
    },
    'microsoft.com'
  );
  assert.equal(verifiedViaMs.valid, true);
  if (verifiedViaMs.valid) {
    assert.equal(verifiedViaMs.activeProvider, 'microsoft.com');
    assert.deepEqual(verifiedViaMs.linkedProviders, ['google.com', 'microsoft.com']);
  }
});

test('Unverified email is rejected for Microsoft 365 and Google', () => {
  const msResult = verifyAuthenticatedIdentity(
    {
      uid: 'uid_unverified_ms',
      email: 'user@mara.gov.my',
      emailVerified: false,
      providerData: [{ providerId: 'microsoft.com', email: 'user@mara.gov.my' }]
    },
    'microsoft.com'
  );
  assert.equal(msResult.valid, false);
  if (!msResult.valid) {
    assert.equal(msResult.reason, 'UNVERIFIED_EMAIL');
  }

  const googleResult = verifyAuthenticatedIdentity(
    {
      uid: 'uid_unverified_g',
      email: 'user@gmail.com',
      emailVerified: false,
      providerData: [{ providerId: 'google.com', email: 'user@gmail.com' }]
    },
    'google.com'
  );
  assert.equal(googleResult.valid, false);
  if (!googleResult.valid) {
    assert.equal(googleResult.reason, 'UNVERIFIED_EMAIL');
  }
});

test('Unapproved providers are rejected', () => {
  const result = verifyAuthenticatedIdentity(
    {
      uid: 'uid_password_001',
      email: 'user@mara.gov.my',
      emailVerified: true,
      providerData: [{ providerId: 'password', email: 'user@mara.gov.my' }]
    },
    'password'
  );
  assert.equal(result.valid, false);
  if (!result.valid) {
    assert.equal(result.reason, 'UNAPPROVED_PROVIDER');
  }
});

test('Platform Owner bootstrap rejects Microsoft users even when email matches allowlist', () => {
  assert.equal(
    isPlatformOwnerBootstrapEligible({
      email: 'festivalseni.kpmbp@gmail.com',
      emailVerified: true,
      signInProvider: 'microsoft.com',
      allowlistedEmails: ALLOWLIST
    }),
    false
  );

  assert.equal(
    isPlatformOwnerBootstrapEligible({
      email: 'festivalseni.kpmbp@gmail.com',
      emailVerified: true,
      signInProvider: 'google.com',
      allowlistedEmails: ALLOWLIST
    }),
    true
  );
});

test('Account conflict and popup cancellation errors map to clear recovery guidance', () => {
  const conflictSignIn = mapAuthError(
    { code: 'auth/account-exists-with-different-credential' },
    'microsoft.com',
    'signin'
  );
  assert.equal(conflictSignIn.isAccountConflict, true);
  assert.match(conflictSignIn.message, /Pautkan Microsoft 365/);

  const conflictLink = mapAuthError(
    { code: 'auth/credential-already-in-use' },
    'microsoft.com',
    'link'
  );
  assert.equal(conflictLink.isAccountConflict, true);
  assert.match(conflictLink.message, /UID Firebase yang berbeza/);

  const popupClosed = mapAuthError({ code: 'auth/popup-closed-by-user' }, 'microsoft.com', 'signin');
  assert.equal(popupClosed.isCancellation, true);
  assert.equal(popupClosed.isAccountConflict, false);
});

test('AuthContext uses linkWithPopup safely and LoginView shows Microsoft primary and Google secondary without password inputs', () => {
  const authContext = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
  const loginView = fs.readFileSync('src/components/LoginView.tsx', 'utf8');

  assert.match(authContext, /linkWithPopup\(auth\.currentUser,\s*microsoftProvider\)/);
  assert.match(authContext, /signInWithMicrosoft/);
  assert.match(authContext, /signInWithGoogle/);
  assert.match(loginView, /Log Masuk dengan Microsoft/);
  assert.match(loginView, /Gunakan akaun rasmi Microsoft 365 MARA\./);
  assert.match(loginView, /Log Masuk dengan Google/);
  assert.match(
    loginView,
    /Anda akan dibawa ke laman rasmi Microsoft untuk mengesahkan identiti\. STAFFATTEND tidak meminta atau menyimpan kata laluan Microsoft anda\./
  );
  assert.doesNotMatch(loginView, /type="password"/);
});
