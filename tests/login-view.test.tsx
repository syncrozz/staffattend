import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LoginCard } from '../src/components/LoginView.tsx';

test('TEST A — Microsoft Disabled: renders Google primary login without Microsoft UI or Authorized Domains warnings', () => {
  const html = renderToStaticMarkup(
    React.createElement(LoginCard, {
      isSigningIn: false,
      signingInProvider: null,
      authError: null,
      authConflictRecovery: false,
      microsoftAuthEnabled: false,
      projectId: 'syncrozzstaffattend',
      onSignInWithGoogle: () => {},
      onSignInWithMicrosoft: () => {}
    })
  );

  assert.match(html, /STAFF.*ATTEND/);
  assert.match(html, /Platform Kehadiran Multi-Institusi \(SES v4\.5\)/);
  assert.match(html, /id="login-google-btn"/);
  assert.match(html, /Log Masuk dengan Google/);
  assert.match(html, /Default Deny \+ Tenant Isolated/);
  assert.match(html, /syncrozzstaffattend/);

  assert.doesNotMatch(html, /id="login-microsoft-btn"/);
  assert.doesNotMatch(html, /Microsoft/i);
  assert.doesNotMatch(html, /login\.microsoftonline\.com/i);
  assert.doesNotMatch(html, /Authorized Domains/i);
});

test('TEST B — Microsoft Enabled: renders Microsoft login alongside Google login and displays auth errors cleanly', () => {
  const html = renderToStaticMarkup(
    React.createElement(LoginCard, {
      isSigningIn: false,
      signingInProvider: null,
      authError: 'Sambungan rangkaian ke pelayan Microsoft 365 gagal.',
      authConflictRecovery: false,
      microsoftAuthEnabled: true,
      projectId: 'syncrozzstaffattend',
      onSignInWithGoogle: () => {},
      onSignInWithMicrosoft: () => {}
    })
  );

  assert.match(html, /id="login-google-btn"/);
  assert.match(html, /Log Masuk dengan Google/);
  assert.match(html, /id="login-microsoft-btn"/);
  assert.match(html, /Log Masuk dengan Microsoft/);
  assert.match(html, /Sambungan rangkaian ke pelayan Microsoft 365 gagal\./);
  assert.doesNotMatch(html, /login\.microsoftonline\.com/i);
  assert.doesNotMatch(html, /Authorized Domains/i);
});
