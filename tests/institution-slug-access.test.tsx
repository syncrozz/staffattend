import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseInstitutionPath } from '../src/utils/institutionSlug.ts';
import { InstitutionAccessEntryCard } from '../src/components/InstitutionAccessEntryView.tsx';

const ACTIVE_INST = {
  institutionId: 'kpmbp',
  slug: 'kpmbp',
  name: 'Kolej Profesional MARA Bandar Penawar',
  code: 'KPMBP',
  status: 'ACTIVE' as const
};

const SUSPENDED_INST = {
  ...ACTIVE_INST,
  status: 'SUSPENDED' as const
};

const GOOGLE_USER = {
  uid: 'uid_google_123',
  email: 'ahmad@gmail.com',
  displayName: 'Ahmad Penawar',
  photoURL: 'https://lh3.googleusercontent.com/a/avatar.png'
};

function renderEntryCard(overrides: Partial<React.ComponentProps<typeof InstitutionAccessEntryCard>> = {}) {
  return renderToStaticMarkup(
    React.createElement(InstitutionAccessEntryCard, {
      requestedSlug: 'kpmbp',
      isLoadingInstitution: false,
      lookupReason: null,
      lookupError: null,
      institution: ACTIVE_INST,
      user: null,
      isSigningIn: false,
      authError: null,
      isCheckingAccess: false,
      accessStatus: null,
      memberRole: null,
      isPlatformOwner: false,
      accessRequest: null,
      isSubmittingRequest: false,
      submitError: null,
      submitJustCreated: false,
      hasOtherWorkspace: false,
      projectId: 'syncrozzstaffattend',
      onSignInWithGoogle: () => {},
      onSubmitAccessRequest: () => {},
      onEnterInstitution: () => {},
      onReturnHome: () => {},
      onSignOut: () => {},
      ...overrides
    })
  );
}

test('URL path parser identifies valid institution slugs, root paths, and invalid paths cleanly', () => {
  assert.deepEqual(parseInstitutionPath('/'), {
    hasSlugAttempt: false,
    slug: null,
    invalidSlugInput: null
  });
  assert.deepEqual(parseInstitutionPath('/index.html'), {
    hasSlugAttempt: false,
    slug: null,
    invalidSlugInput: null
  });
  assert.deepEqual(parseInstitutionPath('/KPMBP/'), {
    hasSlugAttempt: true,
    slug: 'kpmbp',
    invalidSlugInput: null
  });
  assert.deepEqual(parseInstitutionPath('/kpmbp/unknown'), {
    hasSlugAttempt: true,
    slug: null,
    invalidSlugInput: 'kpmbp/unknown'
  });
});

test('Step A & B — Unauthenticated visitor on active slug sees institution identity & Google Auth only', () => {
  const html = renderEntryCard({ user: null });

  assert.match(html, /Kolej Profesional MARA Bandar Penawar/);
  assert.doesNotMatch(html, /Code: KPMBP/);
  assert.doesNotMatch(html, /Slug: \/kpmbp/);
  assert.doesNotMatch(html, />\/kpmbp<\/span>/);
  assert.match(html, /id="slug-entry-google-btn"/);
  assert.match(html, /Sign in with Google/);
  assert.doesNotMatch(html, /Microsoft/i);
  assert.doesNotMatch(html, /id="request-access-btn"/);
});

test('Step A — Invalid, non-existent, and suspended institution slugs render clear error states and block requests', () => {
  const notFoundHtml = renderEntryCard({
    requestedSlug: 'tiada-inst',
    lookupReason: 'NOT_FOUND',
    institution: null
  });
  assert.match(notFoundHtml, /id="slug-invalid-state"/);
  assert.match(notFoundHtml, /Institution Not Found/);
  assert.doesNotMatch(notFoundHtml, /id="slug-entry-google-btn"/);
  assert.doesNotMatch(notFoundHtml, /id="request-access-btn"/);

  const suspendedHtml = renderEntryCard({
    institution: SUSPENDED_INST,
    user: GOOGLE_USER
  });
  assert.match(suspendedHtml, /id="slug-inactive-state"/);
  assert.match(suspendedHtml, /Institution Inactive \/ Suspended/);
  assert.doesNotMatch(suspendedHtml, /id="request-access-btn"/);
});

test('Step C & D — Authenticated Google user with NONE status sees Request Access action and no extra fields', () => {
  const html = renderEntryCard({
    user: GOOGLE_USER,
    accessStatus: 'NONE'
  });

  assert.match(html, /Ahmad Penawar/);
  assert.match(html, /ahmad@gmail\.com/);
  assert.match(html, /id="slug-request-access-section"/);
  assert.match(html, /id="request-access-btn"/);
  assert.match(html, /Request Access to KPMBP/);
});

test('Step C — PENDING, REJECTED, REVOKED, and ACTIVE_MEMBER states render cleanly without duplicate request actions', () => {
  const pendingHtml = renderEntryCard({
    user: GOOGLE_USER,
    accessStatus: 'PENDING',
    submitJustCreated: true,
    accessRequest: {
      requestId: 'kpmbp__uid_google_123',
      institutionId: 'kpmbp',
      institutionSlug: 'kpmbp',
      userId: 'uid_google_123',
      userEmail: 'ahmad@gmail.com',
      userDisplayName: 'Ahmad Penawar',
      status: 'PENDING',
      requestedAt: '2026-11-29T10:00:00.000Z',
      updatedAt: '2026-11-29T10:00:00.000Z'
    }
  });
  assert.match(pendingHtml, /id="slug-pending-request-state"/);
  assert.match(pendingHtml, /Access Request Submitted/);
  assert.match(pendingHtml, /PENDING/);
  assert.doesNotMatch(pendingHtml, /id="request-access-btn"/);

  const rejectedHtml = renderEntryCard({
    user: GOOGLE_USER,
    accessStatus: 'REJECTED'
  });
  assert.match(rejectedHtml, /id="slug-rejected-state"/);
  assert.match(rejectedHtml, /Access Request Rejected/);
  assert.doesNotMatch(rejectedHtml, /id="request-access-btn"/);

  const revokedHtml = renderEntryCard({
    user: GOOGLE_USER,
    accessStatus: 'REVOKED'
  });
  assert.match(revokedHtml, /id="slug-revoked-state"/);
  assert.match(revokedHtml, /Institution Access Revoked/);
  assert.doesNotMatch(revokedHtml, /id="request-access-btn"/);

  const activeHtml = renderEntryCard({
    user: GOOGLE_USER,
    accessStatus: 'ACTIVE_MEMBER',
    memberRole: 'OPERATOR'
  });
  assert.match(activeHtml, /id="slug-active-member-state"/);
  assert.match(activeHtml, /id="enter-institution-btn"/);
  assert.match(activeHtml, /OPERATOR/);
});

test('Hosting configs (vercel.json and firebase.json) rewrite direct slug URLs like /kpmbp to /index.html', () => {
  const rootDir = path.resolve(import.meta.dirname, '..');
  const vercelConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'vercel.json'), 'utf8'));
  assert.ok(
    Array.isArray(vercelConfig.rewrites) &&
      vercelConfig.rewrites.some(
        (rule: { source?: string; destination?: string }) =>
          rule.source === '/(.*)' && rule.destination === '/index.html'
      ),
    'vercel.json must rewrite SPA routes like /kpmbp to /index.html'
  );

  const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, 'firebase.json'), 'utf8'));
  assert.ok(
    Array.isArray(firebaseConfig.hosting?.rewrites) &&
      firebaseConfig.hosting.rewrites.some(
        (rule: { source?: string; destination?: string }) =>
          rule.source === '**' && rule.destination === '/index.html'
      ),
    'firebase.json must rewrite SPA routes to /index.html'
  );
});

