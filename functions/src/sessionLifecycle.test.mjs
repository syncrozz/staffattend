import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionSessionStatus, normalizeSessionName } from './sessionLifecycle.js';

test('closed sessions can reopen while archived sessions remain terminal', () => {
  assert.equal(canTransitionSessionStatus('CLOSED', 'OPEN'), true);
  assert.equal(canTransitionSessionStatus('OPEN', 'CLOSED'), true);
  assert.equal(canTransitionSessionStatus('CLOSED', 'ARCHIVED'), true);
  assert.equal(canTransitionSessionStatus('ARCHIVED', 'OPEN'), false);
  assert.equal(canTransitionSessionStatus('DRAFT', 'OPEN'), false);
  assert.equal(canTransitionSessionStatus('OPEN', 'OPEN'), false);
});

test('normalizeSessionName trims valid titles and rejects empty or oversized input', () => {
  assert.equal(normalizeSessionName('  Bacaan Yassin 28 Nov  '), 'Bacaan Yassin 28 Nov');
  assert.equal(normalizeSessionName('   '), null);
  assert.equal(normalizeSessionName(''), null);
  assert.equal(normalizeSessionName(null), null);
  assert.equal(normalizeSessionName('a'.repeat(201)), null);
  assert.equal(normalizeSessionName('a'.repeat(200)), 'a'.repeat(200));
});
