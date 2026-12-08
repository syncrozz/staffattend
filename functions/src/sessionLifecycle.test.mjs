import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { canTransitionSessionStatus, normalizeSessionName } from './sessionLifecycle.js';

const indexSource = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');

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

test('backend session mutation endpoints reject ARCHIVED records while retaining existing authorization', () => {
  const renameStart = indexSource.indexOf('export const updateSessionName = onCall(');
  const renameEnd = indexSource.indexOf('export const manageAttendanceRecord = onCall(', renameStart);
  const deleteStart = indexSource.indexOf('export const deleteSession = onCall(');
  const deleteEnd = indexSource.indexOf('export const', deleteStart + 20);
  assert.ok(renameStart >= 0 && renameEnd > renameStart && deleteStart >= 0 && deleteEnd > deleteStart);
  assert.match(indexSource.slice(renameStart, renameEnd), /executeUpdateSessionNameOperation\([\s\S]*assertCanManageEvent: assertCanManageExistingEvent/);
  assert.match(indexSource.slice(deleteStart, deleteEnd), /executeDeleteSessionOperation\([\s\S]*assertCanManageEvent: assertCanManageExistingEvent/);
  assert.match(indexSource, /assertSessionOperationAvailable\(eventData, HttpsError\)/);
  assert.match(indexSource, /if \(eventData\.status === 'ARCHIVED'\)[\s\S]*canTransitionSessionStatus\(currentStatus, status\)/);
});

test('manageSessionLifecycle enforces auth-first ordering and consolidates WARMUP, CREATE_DRAFT, ACTIVATE, START_NEW, and SET_STATUS', () => {
  const fnMatch = indexSource.match(
    /export const manageSessionLifecycle = onCall\([\s\S]*?async \(request\) => \{([\s\S]*?)\r?\n\s*\}\r?\n\);/
  );
  assert.ok(fnMatch, 'manageSessionLifecycle must be exported as a Gen2 onCall function');
  const body = fnMatch[1];
  const authIdx = body.indexOf('requireSignedIn(request)');
  const warmupIdx = body.indexOf("action === 'WARMUP'");
  const startNewIdx = body.indexOf("action === 'START_NEW'");
  const setStatusIdx = body.indexOf("action === 'SET_STATUS'");
  assert.ok(authIdx >= 0 && warmupIdx > authIdx && startNewIdx > warmupIdx && setStatusIdx > startNewIdx);

  // executeActivateSession must not invoke requireSessionActor twice
  const actStart = indexSource.indexOf('async function executeActivateSession(');
  const actEnd = indexSource.indexOf('async function executeStartNewSession(', actStart);
  const actBody = indexSource.slice(actStart, actEnd);
  const actorCalls = actBody.match(/requireSessionActor\(/g) || [];
  assert.equal(actorCalls.length, 1, 'executeActivateSession should verify actor once and re-check membership in transaction');
  assert.match(actBody, /writeParticipantSnapshot\(/);
  assert.match(indexSource, /async function commitParallelBatches\([\s\S]*Promise\.all\(commits\)/);
});

test('executeActivateSession and executeStartNewSession allow concurrent open sessions while preserving department scope', () => {
  const actStart = indexSource.indexOf('async function executeActivateSession(');
  const actEnd = indexSource.indexOf('async function executeStartNewSession(', actStart);
  const startNewEnd = indexSource.indexOf('export const setSessionStatus = onCall(', actEnd);
  assert.ok(actStart > -1 && actEnd > actStart && startNewEnd > actEnd);

  const actBody = indexSource.slice(actStart, actEnd);
  const startNewBody = indexSource.slice(actEnd, startNewEnd);

  assert.doesNotMatch(actBody, /openSessionsQuery|otherOpenSession|Close active session/);
  assert.doesNotMatch(startNewBody, /openSessionsQuery|latestOpenSnapshot|Close active session/);
  assert.match(actBody, /assertCanActivateSession\(/);
  assert.match(startNewBody, /isDepartmentSelectionAllowedForManager\(/);
});

