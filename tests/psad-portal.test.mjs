import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const mainSource = fs.readFileSync('src/main.tsx', 'utf8');
const authServiceSource = fs.readFileSync('src/services/psadAuth.ts', 'utf8');
const portalSource = fs.readFileSync('src/components/StaffPsadPortalView.tsx', 'utf8');

test('staff PSAD route is handled before existing Auth and Institution providers', () => {
  const publicReportPosition = mainSource.indexOf('reportRoute ?');
  const staffPortalPosition = mainSource.indexOf('staffPsadRoute ?');
  const authProviderPosition = mainSource.indexOf('<AuthProvider>');
  assert.ok(staffPortalPosition > -1 && staffPortalPosition < authProviderPosition);
  assert.ok(publicReportPosition < authProviderPosition);
});

test('staff portal uses an isolated Auth app, Firebase native email link and callable-only PSAD APIs', () => {
  assert.match(authServiceSource, /const PSAD_APP_NAME = ['"]staff-psad['"]/);
  assert.match(authServiceSource, /initializeApp\(firebaseConfig,\s*PSAD_APP_NAME\)/);
  assert.match(authServiceSource, /sendSignInLinkToEmail/);
  assert.match(authServiceSource, /signInWithEmailLink/);
  assert.match(authServiceSource, /signInWithCustomToken/);
  assert.match(authServiceSource, /activatePsadStaffCredential/);
  assert.match(authServiceSource, /psadPinLogin/);
  assert.match(authServiceSource, /changePsadStaffPin/);
  assert.match(portalSource, /expired-action-code/);
  assert.match(portalSource, /invalid-action-code/);
  assert.doesNotMatch(authServiceSource, /from ['"]firebase\/firestore['"]/);
});

test('staff portal forces first PIN rotation and never reads or writes PSAD records directly', () => {
  assert.match(portalSource, /mustChangePin/);
  assert.match(portalSource, /currentPin/);
  assert.match(portalSource, /newPin/);
  assert.match(portalSource, /signOut/);
  assert.doesNotMatch(portalSource, /from ['"]firebase\/firestore['"]/);
});
