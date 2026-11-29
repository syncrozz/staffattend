import assert from 'node:assert/strict';
import test from 'node:test';
import { canTransitionSessionStatus } from './sessionLifecycle.js';

test('closed sessions can reopen while archived sessions remain terminal', () => {
  assert.equal(canTransitionSessionStatus('CLOSED', 'OPEN'), true);
  assert.equal(canTransitionSessionStatus('OPEN', 'CLOSED'), true);
  assert.equal(canTransitionSessionStatus('CLOSED', 'ARCHIVED'), true);
  assert.equal(canTransitionSessionStatus('ARCHIVED', 'OPEN'), false);
  assert.equal(canTransitionSessionStatus('DRAFT', 'OPEN'), false);
  assert.equal(canTransitionSessionStatus('OPEN', 'OPEN'), false);
});
