import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConfirmInstitutionStatusModal } from '../src/components/PlatformAdminView.tsx';

const platformAdminSource = fs.readFileSync('src/components/PlatformAdminView.tsx', 'utf8');

test('ConfirmInstitutionStatusModal renders suspend confirmation dialog with explicit prompt and buttons', () => {
  const html = renderToStaticMarkup(
    React.createElement(ConfirmInstitutionStatusModal, {
      pending: {
        id: 'kpmbp',
        name: 'Kolej Profesional MARA Bandar Penawar',
        code: 'KPMBP',
        nextStatus: 'SUSPENDED'
      },
      isBusy: false,
      onCancel: () => {},
      onConfirm: () => {}
    })
  );

  assert.match(html, /role="dialog"/);
  assert.match(html, /Gantung Institusi\?/);
  assert.match(html, /Adakah anda pasti mahu menggantung/);
  assert.match(html, /KPMBP/);
  assert.match(html, /id="platform-confirm-inst-status-btn"/);
  assert.match(html, /Ya, Gantung Institusi/);
  assert.match(html, /id="platform-cancel-inst-status-btn"/);
});

test('ConfirmInstitutionStatusModal renders reactivate confirmation dialog when nextStatus is ACTIVE', () => {
  const html = renderToStaticMarkup(
    React.createElement(ConfirmInstitutionStatusModal, {
      pending: {
        id: 'kpmbp',
        name: 'Kolej Profesional MARA Bandar Penawar',
        code: 'KPMBP',
        nextStatus: 'ACTIVE'
      },
      isBusy: false,
      onCancel: () => {},
      onConfirm: () => {}
    })
  );

  assert.match(html, /Aktifkan Semula Institusi\?/);
  assert.match(html, /Adakah anda pasti mahu mengaktifkan semula/);
  assert.match(html, /Ya, Aktifkan Semula/);
});

test('PlatformAdminView requires confirmation modal before calling toggleInstitutionStatus', () => {
  const buttonIdx = platformAdminSource.indexOf('id={`platform-toggle-inst-status-${inst.id}`}');
  assert.notEqual(buttonIdx, -1);
  const buttonSnippet = platformAdminSource.slice(buttonIdx, buttonIdx + 300);
  assert.match(buttonSnippet, /setPendingStatusToggle\(/);
  assert.doesNotMatch(buttonSnippet, /toggleInstitutionStatus\(/);
});
