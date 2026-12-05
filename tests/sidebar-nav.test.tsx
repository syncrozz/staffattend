import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SidebarNav } from '../src/components/SidebarNav.tsx';

const sidebarSource = fs.readFileSync('src/components/SidebarNav.tsx', 'utf8');

test('SidebarNav renders horizontally scrollable icon and caption bar on mobile while keeping desktop icon-only by default', () => {
  const html = renderToStaticMarkup(
    React.createElement(SidebarNav, {
      activeTab: 'dashboard',
      onTabChange: () => {},
      activeEventName: 'Sesi Pagi',
      todayCount: 12,
      staffCount: 77,
      canScan: true,
      canManageInstitution: true,
      isPlatformOwner: true,
      hasActiveInstitution: true
    })
  );

  assert.match(html, /id="main-sidebar-nav"/);
  assert.match(html, /id="sidebar-nav-scroll"/);
  assert.match(html, /flex-nowrap/);
  assert.match(html, /overflow-x-auto/);
  assert.match(html, /id="nav-tab-dashboard"/);
  assert.match(html, /id="nav-tab-staff"[\s\S]*?>77</);
  assert.match(html, /aria-label="Dashboard"/);
  assert.match(html, /aria-label="QR Scanner"/);
  assert.match(html, /aria-label="Institution Settings"/);
  // Mobile captions are visible (< md) while hidden on desktop (md:hidden) by default
  assert.match(html, /id="nav-caption-dashboard"[^>]*class="flex md:hidden/);
  assert.match(html, /data-captions-visible="false"/);
  assert.match(html, /md:w-\[76px\]/);
  assert.doesNotMatch(html, /md:-translate-x-full/);
});

test('SidebarNav keeps desktop icons visible and auto-appears captions on cursor enter/focus while auto-hiding on leave', () => {
  assert.match(sidebarSource, /onMouseEnter=\{\(\) => setIsExpanded\(true\)\}/);
  assert.match(sidebarSource, /onMouseLeave=\{\(\) => setIsExpanded\(false\)\}/);
  assert.match(sidebarSource, /isExpanded[\s\S]*?'md:w-64 md:shadow-2xl'[\s\S]*?'md:w-\[76px\]'/);
  assert.match(sidebarSource, /isExpanded \? 'flex' : 'flex md:hidden'/);
  assert.match(sidebarSource, /id=\{`nav-caption-\$\{item\.id\}`\}/);
  assert.match(sidebarSource, /event\.key === 'Escape'/);
});
