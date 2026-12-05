import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ActiveEventContextBanner, ScannerView } from '../src/components/ScannerView.tsx';
import {
  getEligibleOpenSessions,
  getScannerEventStatusDisplay,
  resolveScannerViewState
} from '../src/utils/scannerState.ts';
import type { EventItem, Staff } from '../src/types.ts';

const scannerViewSource = fs.readFileSync('src/components/ScannerView.tsx', 'utf8');

const sampleStaff: Staff[] = [
  {
    id: 'ST001',
    institutionId: 'inst-a',
    name: 'Ahmad Razak',
    department: 'Akademik',
    position: 'Pensyarah',
    email: 'ahmad@kpmbp.edu.my',
    status: 'ACTIVE'
  }
];

function makeEvent(overrides: Partial<EventItem> & { id: string; name: string }): EventItem {
  return {
    institutionId: 'inst-a',
    date: '2026-11-29',
    category: 'Program',
    status: 'OPEN',
    createdAt: '2026-11-29T01:00:00.000Z',
    ...overrides
  };
}

function renderScanner(props: Partial<React.ComponentProps<typeof ScannerView>> = {}): string {
  return renderToStaticMarkup(
    React.createElement(ScannerView, {
      activeEvent: null,
      events: [],
      selectedEventId: '',
      onSelectEvent: () => {},
      staffList: sampleStaff,
      isInstitutionAdmin: true,
      isDepartmentManager: false,
      institutionId: 'inst-a',
      isInstitutionActive: true,
      canScan: true,
      allowManualOverride: true,
      qrPrefix: 'KPMBP',
      onProcessScan: async () => ({
        status: 'SUCCESS',
        title: 'OK',
        message: 'Berjaya'
      }),
      onGoToEvents: () => {},
      onGoToDashboard: () => {},
      soundEnabled: true,
      onToggleSound: () => {},
      ...props
    })
  );
}

test('STATE A: No OPEN session displays clean Empty State for Admin and hides scanner controls', () => {
  const closedOnly = [
    makeEvent({ id: 'ev-draft', name: 'Perhimpunan Pagi', status: 'DRAFT' }),
    makeEvent({ id: 'ev-closed', name: 'Bengkel Petang', status: 'CLOSED' })
  ];

  const html = renderScanner({
    events: closedOnly,
    isInstitutionAdmin: true
  });

  // Page title & Empty State requirements
  assert.match(html, /Staff QR Scanner/);
  assert.match(html, /id="scanner-empty-state"/);
  assert.match(html, /No Active Session/);
  assert.match(
    html,
    /There is currently no open attendance session available for scanning\./
  );
  assert.match(
    html,
    /An attendance session must be created and activated by an administrator before scanning can begin\./
  );
  assert.match(html, /id="scanner-empty-action-btn"/);
  assert.match(html, /Go to Events/);

  // Hidden irrelevant controls & no alarming red error banner
  assert.doesNotMatch(html, /id="scanner-session-select"/);
  assert.doesNotMatch(html, /id="html5qr-code-full-region"/);
  assert.doesNotMatch(html, /id="scanner-mode-sim-btn"/);
  assert.doesNotMatch(html, /id="scanner-mode-camera-btn"/);
  assert.doesNotMatch(html, /id="scanner-pause-select"/);
  assert.doesNotMatch(html, /Sound On|Sound Muted/);
  assert.doesNotMatch(html, /bg-rose-950/);
});

test('STATE A: Ordinary Operator sees safe navigation button instead of admin session management', () => {
  const html = renderScanner({
    events: [],
    isInstitutionAdmin: false,
    isDepartmentManager: false,
    canScan: true
  });

  assert.match(html, /id="scanner-empty-state"/);
  assert.match(html, /No Active Session/);
  assert.match(html, /View Operational Status/);
  assert.doesNotMatch(html, /Go to Events/);
  assert.doesNotMatch(html, /id="scanner-session-select"/);
  assert.doesNotMatch(html, /id="html5qr-code-full-region"/);
});

test('STATE B: Single OPEN session is available for automatic selection and has no manual selector', () => {
  const oneOpen = [makeEvent({ id: 'ev-1', name: 'Taklimat Pagi', status: 'OPEN' })];

  const resolved = resolveScannerViewState({
    canScan: true,
    institutionId: 'inst-a',
    events: oneOpen,
    selectedEventId: '',
    activeEvent: null
  });

  assert.equal(resolved.uiState, 'SELECT_REQUIRED');
  assert.equal(resolved.authorizedActiveEvent, null);
  assert.equal(resolved.eligibleOpenEvents.length, 1);

  const html = renderScanner({
    events: oneOpen,
    selectedEventId: '',
    activeEvent: null
  });

  assert.doesNotMatch(html, /Select Session for This Device/);
  assert.doesNotMatch(html, /id="scanner-session-select"/);
  assert.doesNotMatch(html, /Select an OPEN session before starting to scan\./);
  assert.doesNotMatch(html, /Taklimat Pagi/);
  // The component effect auto-selects this only session.
  // Camera & controls remain hidden until the active session state is established.
  assert.doesNotMatch(html, /id="html5qr-code-full-region"/);
  assert.doesNotMatch(html, /id="scanner-mode-sim-btn"/);
  assert.doesNotMatch(html, /id="scanner-pause-select"/);
  assert.doesNotMatch(html, /ACTIVE EVENT CONTEXT/);
});

test('STATE B: Multiple OPEN sessions lists only eligible OPEN sessions for the active institution', () => {
  const events = [
    makeEvent({ id: 'ev-open-1', name: 'Sesi Dewan Utama', status: 'OPEN', institutionId: 'inst-a' }),
    makeEvent({ id: 'ev-open-2', name: 'Sesi Makmal IT', status: 'OPEN', institutionId: 'inst-a' }),
    makeEvent({ id: 'ev-draft', name: 'Sesi Draf', status: 'DRAFT', institutionId: 'inst-a' }),
    makeEvent({ id: 'ev-closed', name: 'Sesi Tamat', status: 'CLOSED', institutionId: 'inst-a' }),
    makeEvent({ id: 'ev-other-inst', name: 'Sesi Institusi Lain', status: 'OPEN', institutionId: 'inst-b' })
  ];

  const eligible = getEligibleOpenSessions(events, 'inst-a');
  assert.deepEqual(
    eligible.map((e) => e.id),
    ['ev-open-1', 'ev-open-2']
  );

  const html = renderScanner({
    events,
    institutionId: 'inst-a',
    selectedEventId: '',
    activeEvent: null
  });

  assert.match(html, /Sesi Dewan Utama/);
  assert.match(html, /Sesi Makmal IT/);
  assert.doesNotMatch(html, /Sesi Draf/);
  assert.doesNotMatch(html, /Sesi Tamat/);
  assert.doesNotMatch(html, /Sesi Institusi Lain/);
  assert.doesNotMatch(html, /id="html5qr-code-full-region"/);
});

test('STATE C: Selected OPEN session displays active card, pause, sound, camera and admin simulator', () => {
  const openEvent = makeEvent({ id: 'ev-open-1', name: 'Mesyuarat Agung Staf', status: 'OPEN' });

  const htmlAdmin = renderScanner({
    events: [openEvent],
    selectedEventId: 'ev-open-1',
    activeEvent: openEvent,
    isInstitutionAdmin: true,
    allowManualOverride: true
  });

  assert.match(htmlAdmin, /ACTIVE EVENT CONTEXT/);
  assert.match(htmlAdmin, /Mesyuarat Agung Staf/);
  assert.match(htmlAdmin, /SCANNING ACTIVE/);
  assert.match(htmlAdmin, /QR scanning enabled\./);
  assert.match(htmlAdmin, /id="scanner-active-event-status"[^>]*role="status"/);
  assert.doesNotMatch(htmlAdmin, />OPEN</);
  assert.doesNotMatch(htmlAdmin, /id="scanner-session-select"/);
  assert.match(htmlAdmin, /id="scanner-pause-select"/);
  assert.match(htmlAdmin, /Sound On/);
  assert.match(htmlAdmin, /id="scanner-mode-camera-btn"/);
  assert.match(htmlAdmin, /Live QR Camera/);
  assert.match(htmlAdmin, /id="scanner-mode-sim-btn"/);
  assert.match(htmlAdmin, /Simulator &amp; Card Lookup/);
  assert.match(htmlAdmin, /id="html5qr-code-full-region"/);

  // Operator must not get simulator controls even when session is selected
  const htmlOperator = renderScanner({
    events: [openEvent],
    selectedEventId: 'ev-open-1',
    activeEvent: openEvent,
    isInstitutionAdmin: false,
    allowManualOverride: true
  });
  assert.doesNotMatch(htmlOperator, /id="scanner-mode-sim-btn"/);
  assert.match(htmlOperator, /Simulator \(Admin Only\)/);
  assert.match(htmlOperator, /id="html5qr-code-full-region"/);
});

test('State transitions safely reject CLOSED sessions, invalid selections, and cross-institution events', () => {
  const closedEvent = makeEvent({ id: 'ev-1', name: 'Sesi Pagi', status: 'CLOSED' });
  const anotherOpen = makeEvent({ id: 'ev-2', name: 'Sesi Petang', status: 'OPEN' });
  const foreignOpen = makeEvent({
    id: 'ev-foreign',
    name: 'Sesi Luar',
    status: 'OPEN',
    institutionId: 'inst-b'
  });

  // Case 1: Selected session becomes CLOSED with no remaining OPEN sessions -> State A
  const closedNoOther = resolveScannerViewState({
    canScan: true,
    institutionId: 'inst-a',
    events: [closedEvent],
    selectedEventId: 'ev-1',
    activeEvent: closedEvent
  });
  assert.equal(closedNoOther.uiState, 'NO_ACTIVE_SESSION');
  assert.equal(closedNoOther.authorizedActiveEvent, null);

  // Case 2: Selected session becomes CLOSED while another OPEN session exists -> State B
  const closedWithOther = resolveScannerViewState({
    canScan: true,
    institutionId: 'inst-a',
    events: [closedEvent, anotherOpen],
    selectedEventId: 'ev-1',
    activeEvent: closedEvent
  });
  assert.equal(closedWithOther.uiState, 'SELECT_REQUIRED');
  assert.equal(closedWithOther.authorizedActiveEvent, null);
  assert.deepEqual(
    closedWithOther.eligibleOpenEvents.map((e) => e.id),
    ['ev-2']
  );

  // Case 3: Cross-institution event must be rejected with clear error and no active scanner
  const crossInst = resolveScannerViewState({
    canScan: true,
    institutionId: 'inst-a',
    events: [anotherOpen, foreignOpen],
    selectedEventId: 'ev-foreign',
    activeEvent: foreignOpen
  });
  assert.equal(crossInst.uiState, 'SELECT_REQUIRED');
  assert.equal(crossInst.authorizedActiveEvent, null);
  assert.match(crossInst.authorizationError || '', /does not belong to this active institution/);

  // Case 4: Unauthorized operator / suspended institution blocks all scanning
  const unauthorized = resolveScannerViewState({
    canScan: false,
    institutionId: 'inst-a',
    events: [anotherOpen],
    selectedEventId: 'ev-2',
    activeEvent: anotherOpen
  });
  assert.equal(unauthorized.uiState, 'UNAUTHORIZED');
  assert.equal(unauthorized.authorizedActiveEvent, null);

  const suspendedHtml = renderScanner({
    events: [anotherOpen],
    selectedEventId: 'ev-2',
    activeEvent: anotherOpen,
    isInstitutionActive: false
  });
  assert.match(suspendedHtml, /role="alert"/);
  assert.match(suspendedHtml, /suspended/);
  assert.doesNotMatch(suspendedHtml, /id="html5qr-code-full-region"/);
});

test('ScannerView effect stops camera whenever uiState or authorizedActiveEvent changes away from active session', () => {
  assert.match(
    scannerViewSource,
    /\[uiState,\s*scanMode,\s*canScan,\s*isInstitutionActive,\s*authorizedActiveEvent\?\.id,\s*cameraRetryKey\]/
  );
  assert.match(scannerViewSource, /if\s*\(scanner\.isScanning\)\s*\{\s*await scanner\.stop\(\);/);
  assert.match(scannerViewSource, /const canUseSimulator = isInstitutionAdmin && allowManualOverride;/);
  assert.doesNotMatch(scannerViewSource, /console\.error\(/);
});

test('ActiveEventContextBanner maps OPEN, CLOSED, and DRAFT statuses to clear non-interactive indicators', () => {
  // 1. OPEN -> SCANNING ACTIVE (green, accepting scans, no button)
  const openDisplay = getScannerEventStatusDisplay('OPEN');
  assert.equal(openDisplay.label, 'SCANNING ACTIVE');
  assert.equal(openDisplay.tone, 'active');
  assert.match(openDisplay.description, /QR scanning enabled/i);

  const openHtml = renderToStaticMarkup(
    React.createElement(ActiveEventContextBanner, {
      event: { name: 'Perjumpaan Mingguan', status: 'OPEN' }
    })
  );
  assert.match(openHtml, /ACTIVE EVENT CONTEXT/);
  assert.match(openHtml, /Perjumpaan Mingguan/);
  assert.match(openHtml, /SCANNING ACTIVE/);
  assert.match(openHtml, /QR scanning enabled\./);
  assert.match(openHtml, /role="status"/);
  assert.match(openHtml, /bg-emerald-950\/60/);
  assert.match(openHtml, /pointer-events-none/);
  assert.doesNotMatch(openHtml, /<button/i);
  assert.doesNotMatch(openHtml, />OPEN</);

  // 2. CLOSED -> SCANNING CLOSED (non-interactive, no button)
  const closedDisplay = getScannerEventStatusDisplay('CLOSED');
  assert.equal(closedDisplay.label, 'SCANNING CLOSED');
  assert.equal(closedDisplay.tone, 'closed');

  const closedHtml = renderToStaticMarkup(
    React.createElement(ActiveEventContextBanner, {
      event: { name: 'Perjumpaan Mingguan', status: 'CLOSED' }
    })
  );
  assert.match(closedHtml, /ACTIVE EVENT CONTEXT/);
  assert.match(closedHtml, /Perjumpaan Mingguan/);
  assert.match(closedHtml, /SCANNING CLOSED/);
  assert.match(closedHtml, /QR scanning is closed for this session\./);
  assert.match(closedHtml, /role="status"/);
  assert.doesNotMatch(closedHtml, /<button/i);

  // 3. DRAFT -> NOT YET ACTIVE (non-interactive, no button)
  const draftDisplay = getScannerEventStatusDisplay('DRAFT');
  assert.equal(draftDisplay.label, 'NOT YET ACTIVE');
  assert.equal(draftDisplay.tone, 'draft');

  const draftHtml = renderToStaticMarkup(
    React.createElement(ActiveEventContextBanner, {
      event: { name: 'Perjumpaan Mingguan', status: 'DRAFT' }
    })
  );
  assert.match(draftHtml, /ACTIVE EVENT CONTEXT/);
  assert.match(draftHtml, /Perjumpaan Mingguan/);
  assert.match(draftHtml, /NOT YET ACTIVE/);
  assert.match(draftHtml, /Session has not been activated yet/);
  assert.match(draftHtml, /role="status"/);
  assert.doesNotMatch(draftHtml, /<button/i);
});

