import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActiveEventStatusBadge, CloseActiveSessionModal } from '../src/components/Header.tsx';
import type { EventItem } from '../src/types.ts';

const sampleEvent: EventItem = {
  id: 'EVT-001',
  institutionId: 'kpmbp',
  name: 'Mesyuarat Pengurusan KPMBP',
  status: 'OPEN',
  createdByUid: 'uid-admin-1',
  createdAt: '2026-11-28T08:00:00.000Z',
  updatedAt: '2026-11-28T08:00:00.000Z'
};

test('Active event badge opens scanner', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: sampleEvent,
      canOpenScanner: true,
      onOpenScanner: () => {},
    })
  );

  assert.match(html, /id="header-active-event-open-scanner-btn"/);
  assert.match(html, /Mesyuarat Pengurusan KPMBP/);
  assert.match(html, /Open Scanner/);
});

test('Active event badge stays read-only when scanner is unavailable', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: sampleEvent,
      canOpenScanner: false,
      onOpenScanner: () => {},
    })
  );

  assert.doesNotMatch(html, /id="header-active-event-open-scanner-btn"/);
  assert.match(html, /Mesyuarat Pengurusan KPMBP/);
});

test('No active event badge allows authorized event managers to open Events', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: null,
      canOpenScanner: false,
      canManageEvents: true,
      onOpenScanner: () => {},
      onOpenEvents: () => {}
    })
  );

  assert.match(html, /id="header-no-active-event-manage-btn"/);
  assert.match(html, /NO ACTIVE EVENT/i);
  assert.match(html, /Open Event Management/);
});

test('No active event badge stays read-only for unauthorized event managers', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: null,
      canOpenScanner: false,
      canManageEvents: false,
      onOpenScanner: () => {},
      onOpenEvents: () => {}
    })
  );

  assert.doesNotMatch(html, /<button/);
  assert.match(html, /No Active Event/);
});

test('CloseActiveSessionModal renders confirmation dialog with Ya, Tutup Sesi and error notice when open', () => {
  const html = renderToStaticMarkup(
    React.createElement(CloseActiveSessionModal, {
      isOpen: true,
      activeEvent: sampleEvent,
      isClosing: false,
      errorMessage: 'Gagal menutup sesi aktif.',
      onCancel: () => {},
      onConfirm: () => {}
    })
  );

  assert.match(html, /role="dialog"/);
  assert.match(html, /Close Active Session\?/);
  assert.match(html, /Mesyuarat Pengurusan KPMBP/);
  assert.match(html, /id="header-close-session-confirm-btn"/);
  assert.match(html, /Yes, Close Session/);
  assert.match(html, /id="header-close-session-cancel-btn"/);
  assert.match(html, /Gagal menutup sesi aktif\./);
  assert.doesNotMatch(html, /Closing Remark|header-close-session-remark/);
});

test('ActiveEventStatusBadge shows active sessions count instead of No Active Event when open sessions exist', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: null,
      openSessionsCount: 2,
      canOpenScanner: true,
      canManageEvents: true,
      onOpenScanner: () => {},
      onOpenEvents: () => {}
    })
  );

  assert.match(html, /id="header-multiple-active-events-btn"/);
  assert.match(html, /2 Active Sessions/);
  assert.doesNotMatch(html, /No Active Event/);
});

