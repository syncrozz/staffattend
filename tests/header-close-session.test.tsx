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

test('Admin active event badge renders interactive quick-close button', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: sampleEvent,
      canQuickClose: true,
      onRequestClose: () => {}
    })
  );

  assert.match(html, /id="header-active-event-close-btn"/);
  assert.match(html, /Mesyuarat Pengurusan KPMBP/);
  assert.match(html, /Close Session/);
});

test('Non-admin active event badge stays read-only without close trigger', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: sampleEvent,
      canQuickClose: false,
      onRequestClose: () => {}
    })
  );

  assert.doesNotMatch(html, /id="header-active-event-close-btn"/);
  assert.doesNotMatch(html, /Close Session/);
  assert.match(html, /Mesyuarat Pengurusan KPMBP/);
});

test('No active event renders TIADA EVENT AKTIF without quick-close button', () => {
  const html = renderToStaticMarkup(
    React.createElement(ActiveEventStatusBadge, {
      activeEvent: null,
      canQuickClose: false,
      onRequestClose: () => {}
    })
  );

  assert.match(html, /NO ACTIVE EVENT/);
  assert.doesNotMatch(html, /id="header-active-event-close-btn"/);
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
});
