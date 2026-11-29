import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CAMERA_SCAN_FPS,
  DEFAULT_POST_SCAN_PAUSE_SECONDS,
  SAME_QR_HOLD_COOLDOWN_MS,
  createInitialCameraScanGateState,
  evaluateCameraScanGate,
  markCameraScanCompleted,
  markCameraScanStarted,
  normalizeScannerPauseSeconds,
  noteCameraFrameMiss
} from '../src/utils/scannerPace.ts';

const scannerViewSource = fs.readFileSync('src/components/ScannerView.tsx', 'utf8');

test('scanner pace defaults to 6 fps and 2s post-scan pause', () => {
  assert.equal(CAMERA_SCAN_FPS, 6);
  assert.equal(DEFAULT_POST_SCAN_PAUSE_SECONDS, 2);
  assert.equal(normalizeScannerPauseSeconds(null), 2);
  assert.equal(normalizeScannerPauseSeconds('4'), 4);
  assert.equal(normalizeScannerPauseSeconds(99), 2);
});

test('camera scan gate blocks concurrent scans while submitting or paused', () => {
  let state = createInitialCameraScanGateState();
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST001', 1000), { accept: true });

  state = markCameraScanStarted(state);
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST001', 1100), {
    accept: false,
    reason: 'LOCKED'
  });
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST002', 1100), {
    accept: false,
    reason: 'LOCKED'
  });
});

test('same QR held in frame after pause is ignored until card is moved away or cooldown expires', () => {
  let state = createInitialCameraScanGateState();
  state = markCameraScanStarted(state);
  state = markCameraScanCompleted(state, 'STAFF|ST001', 2000, true);
  // Pause timer finishes
  state = { ...state, isPaused: false };

  // Still holding ST001 right after 3s pause -> rejected as SAME_QR_STILL_HELD
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST001', 5100), {
    accept: false,
    reason: 'SAME_QR_STILL_HELD'
  });

  // Different staff QR ST002 is accepted immediately after pause
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST002', 5100), {
    accept: true
  });

  // Fewer than 3 empty frames still keeps ST001 blocked
  state = noteCameraFrameMiss(state);
  state = noteCameraFrameMiss(state);
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST001', 5500), {
    accept: false,
    reason: 'SAME_QR_STILL_HELD'
  });

  // After 3rd empty frame (card moved away briefly), ST001 is re-armed for duplicate check
  state = noteCameraFrameMiss(state);
  assert.deepEqual(evaluateCameraScanGate(state, 'STAFF|ST001', 5700), {
    accept: true
  });

  // Or after SAME_QR_HOLD_COOLDOWN_MS elapses even without miss frames
  let staleState = markCameraScanCompleted(markCameraScanStarted(createInitialCameraScanGateState()), 'STAFF|ST001', 2000, true);
  staleState = { ...staleState, isPaused: false };
  assert.deepEqual(
    evaluateCameraScanGate(staleState, 'STAFF|ST001', 2000 + SAME_QR_HOLD_COOLDOWN_MS),
    { accept: true }
  );
});

test('ScannerView routes camera callbacks through refs to prevent stale closure double scans', () => {
  assert.match(scannerViewSource, /scanGateRef/);
  assert.match(scannerViewSource, /handleExecuteScanRef\.current/);
  assert.match(scannerViewSource, /handleCameraMissRef\.current/);
  assert.match(scannerViewSource, /scanner-pause-select/);
});
