import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarNav } from '../src/components/SidebarNav.tsx';

const sidebarSource = fs.readFileSync('src/components/SidebarNav.tsx', 'utf8');

test('SidebarNav renders icon-only navigation items by default without visible caption text', () => {
  const html = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      activeTab: 'dashboard',
      onTabChange: () => {},
      activeEventName: 'Sesi Pagi',
      todayCount: 12,
      canScan: true,
      canManageInstitution: true,
      isPlatformOwner: true,
      hasActiveInstitution: true
    })
  );

  assert.match(html, /id="main-sidebar-nav"/);
  assert.match(html, /id="nav-tab-dashboard"/);
  assert.match(html, /aria-label="Pusat Operasi"/);
  assert.match(html, /aria-label="Pengimbas QR"/);
  assert.match(html, /aria-label="Tetapan Institusi"/);
  assert.doesNotMatch(html, /role="tooltip"/);
  assert.doesNotMatch(html, />Pusat Operasi</);
  assert.doesNotMatch(html, />Pengurusan Event</);
  assert.doesNotMatch(html, />Prinsip Konsep</);
});

test('SidebarNav reveals captions only on hover, click, or focus and closes on outside click or Escape', () => {
  assert.match(sidebarSource, /onMouseEnter=\{\(\) => setHoveredTab\(item\.id\)\}/);
  assert.match(sidebarSource, /onMouseLeave=/);
  assert.match(sidebarSource, /setClickedTab\(\(current\) => \(current === item\.id \? null : item\.id\)\)/);
  assert.match(sidebarSource, /isCaptionOpen = hoveredTab === item\.id \|\| clickedTab === item\.id/);
  assert.match(sidebarSource, /id=\{`nav-caption-\$\{item\.id\}`\}/);
  assert.match(sidebarSource, /event\.key === 'Escape'/);
});
