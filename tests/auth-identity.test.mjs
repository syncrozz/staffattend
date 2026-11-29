import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  extractLinkedApprovedProviders,
  getMicrosoftAuthEnabled,
  isMicrosoftAuthUiEnabled,
  isPlatformOwnerBootstrapEligible,
  mapAuthError,
  MICROSOFT_AUTH_ENABLED,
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

test('Microsoft Auth internal feature flag defaults strictly to false with no environment variable required', () => {
  assert.equal(MICROSOFT_AUTH_ENABLED, false);
  assert.equal(getMicrosoftAuthEnabled(), false);
  assert.equal(isMicrosoftAuthUiEnabled(), false);
  assert.equal(isMicrosoftAuthUiEnabled(false), false);
  assert.equal(isMicrosoftAuthUiEnabled(true), true);
});

test('Unauthorized domain error does not expose Firebase Authorized Domains configuration warning', () => {
  const mapped = mapAuthError({ code: 'auth/unauthorized-domain' }, 'google.com', 'signin');
  assert.doesNotMatch(mapped.message, /Authorized Domains/i);
  assert.doesNotMatch(mapped.message, /Firebase/i);
});

test('AuthContext preserves Microsoft implementation behind gate and LoginView simplifies to Google-primary without new env vars', () => {
  const authContext = fs.readFileSync('src/contexts/AuthContext.tsx', 'utf8');
  const loginView = fs.readFileSync('src/components/LoginView.tsx', 'utf8');
  const authIdentity = fs.readFileSync('src/utils/authIdentity.ts', 'utf8');
  const envExample = fs.readFileSync('.env.example', 'utf8');

  assert.doesNotMatch(envExample, /VITE_MICROSOFT_AUTH_ENABLED/);
  assert.doesNotMatch(envExample, /FIREBASE_API_KEY/);
  assert.doesNotMatch(authIdentity, /VITE_MICROSOFT_AUTH_ENABLED/);
  assert.doesNotMatch(loginView, /VITE_MICROSOFT_AUTH_ENABLED/);

  assert.match(authContext, /linkWithPopup\(auth\.currentUser,\s*microsoftProvider\)/);
  assert.match(authContext, /signInWithMicrosoft/);
  assert.match(authContext, /signInWithGoogle/);
  assert.match(authContext, /if\s*\(!getMicrosoftAuthEnabled\(\)\)/);

  assert.match(loginView, /id="login-google-btn"/);
  assert.match(loginView, /Log Masuk dengan Google/);
  assert.match(loginView, /\{microsoftAuthEnabled && \(/);
  assert.match(loginView, /id="login-microsoft-btn"/);
  assert.match(loginView, /Default Deny \+ Tenant Isolated/);

  assert.doesNotMatch(loginView, /Pengesahan Rasmi Microsoft 365 MARA/);
  assert.doesNotMatch(loginView, /login\.microsoftonline\.com/);
  assert.doesNotMatch(loginView, /Gunakan akaun rasmi Microsoft 365 MARA\./);
  assert.doesNotMatch(loginView, /Authorized Domains/i);
  assert.doesNotMatch(loginView, /type="password"/);
});
