export const CAMERA_SCAN_FPS = 6;
export const DEFAULT_POST_SCAN_PAUSE_SECONDS = 2;
export const POST_SCAN_PAUSE_OPTIONS = [2, 3, 4, 5] as const;
export const SAME_QR_HOLD_COOLDOWN_MS = 8000;
export const CAMERA_MISS_FRAMES_TO_REARM = 3;

export interface CameraScanGateState {
  isSubmitting: boolean;
  isPaused: boolean;
  lastCameraQr: string | null;
  lastCameraScanAt: number;
  qrClearedSinceLastScan: boolean;
  consecutiveMissFrames: number;
}

export type CameraScanGateDecision =
  | { accept: true }
  | { accept: false; reason: 'LOCKED' | 'SAME_QR_STILL_HELD' };

export function createInitialCameraScanGateState(): CameraScanGateState {
  return {
    isSubmitting: false,
    isPaused: false,
    lastCameraQr: null,
    lastCameraScanAt: 0,
    qrClearedSinceLastScan: true,
    consecutiveMissFrames: 0
  };
}

export function normalizeScannerPauseSeconds(value: unknown): number {
  const numeric = typeof value === 'number' ? value : Number(value);
  if (POST_SCAN_PAUSE_OPTIONS.includes(numeric as (typeof POST_SCAN_PAUSE_OPTIONS)[number])) {
    return numeric;
  }
  return DEFAULT_POST_SCAN_PAUSE_SECONDS;
}

export function evaluateCameraScanGate(
  state: CameraScanGateState,
  rawQr: string,
  nowMs: number,
  sameQrHoldCooldownMs: number = SAME_QR_HOLD_COOLDOWN_MS
): CameraScanGateDecision {
  if (state.isSubmitting || state.isPaused) {
    return { accept: false, reason: 'LOCKED' };
  }

  const normalizedQr = rawQr.trim();
  if (!normalizedQr) {
    return { accept: false, reason: 'LOCKED' };
  }

  if (
    state.lastCameraQr === normalizedQr &&
    !state.qrClearedSinceLastScan &&
    nowMs - state.lastCameraScanAt < sameQrHoldCooldownMs
  ) {
    return { accept: false, reason: 'SAME_QR_STILL_HELD' };
  }

  return { accept: true };
}

export function markCameraScanStarted(state: CameraScanGateState): CameraScanGateState {
  return {
    ...state,
    isSubmitting: true,
    isPaused: true
  };
}

export function markCameraScanCompleted(
  state: CameraScanGateState,
  rawQr: string,
  completedAtMs: number,
  isCameraScan: boolean
): CameraScanGateState {
  return {
    ...state,
    isSubmitting: false,
    isPaused: true,
    ...(isCameraScan
      ? {
          lastCameraQr: rawQr.trim(),
          lastCameraScanAt: completedAtMs,
          qrClearedSinceLastScan: false,
          consecutiveMissFrames: 0
        }
      : {})
  };
}

export function noteCameraFrameMiss(
  state: CameraScanGateState,
  missFramesToRearm: number = CAMERA_MISS_FRAMES_TO_REARM
): CameraScanGateState {
  if (state.isSubmitting || state.isPaused || state.qrClearedSinceLastScan) {
    return state;
  }

  const nextMisses = state.consecutiveMissFrames + 1;
  if (nextMisses >= missFramesToRearm) {
    return {
      ...state,
      consecutiveMissFrames: nextMisses,
      qrClearedSinceLastScan: true
    };
  }

  return {
    ...state,
    consecutiveMissFrames: nextMisses
  };
}
