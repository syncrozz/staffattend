import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { classifyCameraError } from '../src/utils/cameraSupport.ts';

const scannerSource = fs.readFileSync('src/components/ScannerView.tsx', 'utf8');

test('classifyCameraError maps NotAllowedError and Permission denied cleanly', () => {
  const err = classifyCameraError('Error getting userMedia, error = NotAllowedError: Permission denied');
  assert.equal(err.code, 'PERMISSION_DENIED');
  assert.match(err.message, /kebenaran kamera/i);
});

test('classifyCameraError maps missing camera and in-use hardware errors cleanly', () => {
  assert.equal(classifyCameraError(new Error('NotFoundError: Requested device not found')).code, 'NO_CAMERA');
  assert.equal(classifyCameraError(new Error('NotReadableError: Could not start video source')).code, 'CAMERA_IN_USE');
});

test('ScannerView handles camera permission denial without console.error and supports retry', () => {
  assert.doesNotMatch(scannerSource, /console\.error\(/);
  assert.match(scannerSource, /getCameraPermissionState/);
  assert.match(scannerSource, /Cuba Semula Kamera/);
});
