import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Keyboard,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Volume2,
  VolumeX,
  RefreshCw,
  Lock,
  CalendarClock,
  Info,
  ArrowRight
} from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { EventItem, Staff, ScanResult, ScanMethod } from '../types';
import { classifyCameraError, getCameraPermissionState } from '../utils/cameraSupport';
import { formatDisplayName } from '../utils/staffUtils';
import {
  CAMERA_SCAN_FPS,
  DEFAULT_POST_SCAN_PAUSE_SECONDS,
  POST_SCAN_PAUSE_OPTIONS,
  createInitialCameraScanGateState,
  evaluateCameraScanGate,
  markCameraScanCompleted,
  markCameraScanStarted,
  normalizeScannerPauseSeconds,
  noteCameraFrameMiss
} from '../utils/scannerPace';
import {
  getScannerEventStatusDisplay,
  resolveScannerViewState
} from '../utils/scannerState';

export interface ActiveEventContextBannerProps {
  event: Pick<EventItem, 'name' | 'status'>;
}

export const ActiveEventContextBanner: React.FC<ActiveEventContextBannerProps> = ({ event }) => {
  const statusDisplay = getScannerEventStatusDisplay(event.status);

  const toneStyles =
    statusDisplay.tone === 'active'
      ? {
          container: 'bg-emerald-950/60 border-emerald-500/40',
          label: 'text-emerald-400',
          dotPing: 'bg-emerald-400',
          dotCore: 'bg-emerald-500',
          badge: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
          description: 'text-emerald-200/80'
        }
      : statusDisplay.tone === 'draft'
      ? {
          container: 'bg-amber-950/50 border-amber-500/40',
          label: 'text-amber-400',
          dotPing: '',
          dotCore: 'bg-amber-400',
          badge: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
          description: 'text-amber-200/80'
        }
      : {
          container: 'bg-slate-900/80 border-slate-700',
          label: 'text-slate-400',
          dotPing: '',
          dotCore: 'bg-slate-500',
          badge: 'bg-slate-800 border-slate-700 text-slate-300',
          description: 'text-slate-400'
        };

  return (
    <div
      id="scanner-active-event-context"
      className={`${toneStyles.container} border rounded-xl p-3.5 flex flex-wrap sm:flex-nowrap items-start sm:items-center justify-between gap-3 text-xs select-none`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <span className="relative flex h-3 w-3 shrink-0 mt-1" aria-hidden="true">
          {statusDisplay.tone === 'active' && (
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full ${toneStyles.dotPing} opacity-75`}
            ></span>
          )}
          <span className={`relative inline-flex rounded-full h-3 w-3 ${toneStyles.dotCore}`}></span>
        </span>
        <div className="min-w-0 space-y-0.5">
          <div className={`${toneStyles.label} text-[10px] font-bold uppercase tracking-wider`}>
            ACTIVE EVENT CONTEXT
          </div>
          <div className="text-white text-sm font-semibold break-words leading-snug">
            {event.name}
          </div>
          <p className={`${toneStyles.description} text-[11px] leading-relaxed`}>
            {statusDisplay.description}
          </p>
        </div>
      </div>

      <span
        id="scanner-active-event-status"
        role="status"
        aria-live="polite"
        className={`${toneStyles.badge} border inline-flex items-center gap-1.5 font-mono px-2.5 py-1 rounded-md text-[11px] font-bold tracking-wide shrink-0 pointer-events-none cursor-default select-none`}
      >
        <span
          className={`inline-block w-1.5 h-1.5 rounded-full ${toneStyles.dotCore}`}
          aria-hidden="true"
        ></span>
        <span>{statusDisplay.label}</span>
      </span>
    </div>
  );
};

interface ScannerViewProps {
  activeEvent: EventItem | null;
  events: EventItem[];
  selectedEventId: string;
  onSelectEvent: (eventId: string | null) => void;
  staffList: Staff[];
  isInstitutionAdmin: boolean;
  isDepartmentManager?: boolean;
  managedDepartments?: string[];
  institutionId?: string | null;
  isInstitutionActive?: boolean;
  canScan: boolean;
  allowManualOverride: boolean;
  qrPrefix?: string;
  onProcessScan: (qrString: string, method: ScanMethod, eventId: string) => Promise<ScanResult>;
  onGoToEvents: () => void;
  onGoToDashboard?: () => void;
  soundEnabled: boolean;
  onToggleSound: (enabled: boolean) => void;
}

const SCAN_PAUSE_STORAGE_KEY = 'staffattend_scan_pause_seconds';

function readInitialPauseSeconds(): number {
  if (typeof window === 'undefined') return DEFAULT_POST_SCAN_PAUSE_SECONDS;
  try {
    return normalizeScannerPauseSeconds(window.localStorage.getItem(SCAN_PAUSE_STORAGE_KEY));
  } catch {
    return DEFAULT_POST_SCAN_PAUSE_SECONDS;
  }
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  activeEvent,
  events,
  selectedEventId,
  onSelectEvent,
  staffList,
  isInstitutionAdmin,
  isDepartmentManager = false,
  managedDepartments = [],
  institutionId = null,
  isInstitutionActive = true,
  canScan,
  allowManualOverride,
  qrPrefix = 'STAFF',
  onProcessScan,
  onGoToEvents,
  onGoToDashboard,
  soundEnabled,
  onToggleSound
}) => {
  const [scanMode, setScanMode] = useState<'SIMULATOR' | 'CAMERA'>('CAMERA');
  const [manualCode, setManualCode] = useState('');
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pauseCountdown, setPauseCountdown] = useState(0);
  const [pauseSeconds, setPauseSeconds] = useState<number>(readInitialPauseSeconds);
  const [holdingSameQrHint, setHoldingSameQrHint] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraRetryKey, setCameraRetryKey] = useState(0);
  const [closedSessionNotice, setClosedSessionNotice] = useState<string | null>(null);
  const [rejectedSelectionNotice, setRejectedSelectionNotice] = useState<string | null>(null);

  const html5QrCodeRef = useRef<Html5Qrcode | null>(null);
  const scanGateRef = useRef(createInitialCameraScanGateState());
  const cooldownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const handleExecuteScanRef = useRef<(rawQr: string, method: ScanMethod) => Promise<void>>(async () => {});
  const handleCameraMissRef = useRef<() => void>(() => {});
  const previousActiveEventRef = useRef<EventItem | null>(null);
  const previousInstitutionIdRef = useRef<string | null>(institutionId);
  const manualDeselectRef = useRef(false);
  const qrRegionId = 'html5qr-code-full-region';

  const canUseSimulator = isInstitutionAdmin && allowManualOverride;
  const canManageSessions = isInstitutionAdmin || isDepartmentManager;

  const {
    uiState,
    eligibleOpenEvents,
    authorizedActiveEvent,
    authorizationError
  } = resolveScannerViewState({
    canScan,
    isInstitutionActive,
    institutionId,
    events,
    selectedEventId,
    activeEvent,
    isDepartmentManager,
    managedDepartments
  });

  useEffect(() => {
    if (previousInstitutionIdRef.current !== institutionId) {
      previousInstitutionIdRef.current = institutionId;
      previousActiveEventRef.current = null;
      manualDeselectRef.current = false;
      setClosedSessionNotice(null);
      setRejectedSelectionNotice(null);
      setScanResult(null);
      setCameraError(null);
    }
  }, [institutionId]);

  useEffect(() => {
    const prev = previousActiveEventRef.current;
    if (
      prev &&
      !authorizedActiveEvent &&
      (!institutionId || prev.institutionId === institutionId)
    ) {
      if (manualDeselectRef.current) {
        manualDeselectRef.current = false;
      } else {
        const updated = events.find((ev) => ev.id === prev.id);
        if (updated && updated.status !== 'OPEN') {
          setClosedSessionNotice(
            `Session "${updated.name}" has been closed. Scanning stopped automatically.`
          );
        } else if (!updated && events.length > 0) {
          setClosedSessionNotice(
            `Session "${prev.name}" is no longer active. Scanning stopped.`
          );
        }
      }
      setScanResult(null);
    }
    previousActiveEventRef.current = authorizedActiveEvent;
  }, [authorizedActiveEvent, events, institutionId]);

  useEffect(() => {
    if (authorizationError && uiState !== 'UNAUTHORIZED') {
      setRejectedSelectionNotice(authorizationError);
      if (selectedEventId) {
        onSelectEvent(null);
      }
    }
  }, [authorizationError, uiState, selectedEventId, onSelectEvent]);

  useEffect(() => {
    if (uiState === 'SELECT_REQUIRED' && eligibleOpenEvents.length === 1) {
      onSelectEvent(eligibleOpenEvents[0].id);
    }
  }, [uiState, eligibleOpenEvents, onSelectEvent]);

  useEffect(() => {
    if (!canUseSimulator && scanMode === 'SIMULATOR') {
      setScanMode('CAMERA');
    }
  }, [canUseSimulator, scanMode]);

  const clearCooldownTimer = () => {
    if (cooldownIntervalRef.current) {
      clearInterval(cooldownIntervalRef.current);
      cooldownIntervalRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearCooldownTimer();
    };
  }, []);

  const handlePauseSecondsChange = (nextSeconds: number) => {
    const normalized = normalizeScannerPauseSeconds(nextSeconds);
    setPauseSeconds(normalized);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(SCAN_PAUSE_STORAGE_KEY, String(normalized));
      } catch {
        // Ignore storage quota errors
      }
    }
  };

  const handleSessionSelectionChange = (nextId: string) => {
    setClosedSessionNotice(null);
    setRejectedSelectionNotice(null);
    setScanResult(null);
    if (!nextId) {
      manualDeselectRef.current = true;
      onSelectEvent(null);
      return;
    }
    manualDeselectRef.current = false;
    onSelectEvent(nextId);
  };

  const handleExecuteScan = async (rawQr: string, method: ScanMethod) => {
    if (!canScan || !isInstitutionActive || !authorizedActiveEvent || uiState !== 'SESSION_SELECTED') return;

    const nowMs = Date.now();
    if (method === 'CAMERA_SCAN') {
      const gateDecision = evaluateCameraScanGate(scanGateRef.current, rawQr, nowMs);
      if (gateDecision.accept === false) {
        if (gateDecision.reason === 'SAME_QR_STILL_HELD') {
          setHoldingSameQrHint(true);
        }
        return;
      }
    } else if (scanGateRef.current.isSubmitting || scanGateRef.current.isPaused) {
      return;
    }

    clearCooldownTimer();
    setHoldingSameQrHint(false);
    scanGateRef.current = markCameraScanStarted(scanGateRef.current);

    setIsSubmitting(true);
    setIsPaused(true);
    setPauseCountdown(pauseSeconds);

    try {
      const result = await onProcessScan(rawQr, method, authorizedActiveEvent.id);
      setScanResult(result);
    } finally {
      scanGateRef.current = markCameraScanCompleted(
        scanGateRef.current,
        rawQr,
        Date.now(),
        method === 'CAMERA_SCAN'
      );
      setIsSubmitting(false);
    }

    let remaining = pauseSeconds;
    cooldownIntervalRef.current = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        clearCooldownTimer();
        scanGateRef.current = {
          ...scanGateRef.current,
          isPaused: false
        };
        setIsPaused(false);
        setPauseCountdown(0);
      } else {
        setPauseCountdown(remaining);
      }
    }, 1000);
  };

  handleExecuteScanRef.current = handleExecuteScan;
  handleCameraMissRef.current = () => {
    const nextState = noteCameraFrameMiss(scanGateRef.current);
    if (nextState !== scanGateRef.current) {
      scanGateRef.current = nextState;
      if (nextState.qrClearedSinceLastScan) {
        setHoldingSameQrHint(false);
      }
    }
  };

  useEffect(() => {
    let isMounted = true;
    clearCooldownTimer();
    scanGateRef.current = createInitialCameraScanGateState();
    setIsSubmitting(false);
    setIsPaused(false);
    setPauseCountdown(0);
    setHoldingSameQrHint(false);

    const startScanner = async () => {
      if (
        uiState !== 'SESSION_SELECTED' ||
        scanMode !== 'CAMERA' ||
        !canScan ||
        !isInstitutionActive ||
        !authorizedActiveEvent
      ) {
        setCameraError(null);
        return;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        if (isMounted) {
          setCameraError(classifyCameraError('mediadevices not supported').message);
        }
        return;
      }

      const permissionState = await getCameraPermissionState();
      if (!isMounted) return;
      if (permissionState === 'denied') {
        setCameraError(classifyCameraError('NotAllowedError: Permission denied').message);
        return;
      }

      if (html5QrCodeRef.current) {
        try {
          if (html5QrCodeRef.current.isScanning) {
            await html5QrCodeRef.current.stop();
          }
          html5QrCodeRef.current.clear();
        } catch (_) {}
        html5QrCodeRef.current = null;
      }

      const container = document.getElementById(qrRegionId);
      if (container) {
        container.innerHTML = '';
      }

      if (!isMounted) return;

      try {
        const html5QrCode = new Html5Qrcode(qrRegionId);
        html5QrCodeRef.current = html5QrCode;

        await html5QrCode.start(
          { facingMode: 'environment' },
          {
            fps: CAMERA_SCAN_FPS,
            qrbox: { width: 250, height: 250 }
          },
          (decodedText) => {
            if (isMounted) {
              void handleExecuteScanRef.current(decodedText, 'CAMERA_SCAN');
            }
          },
          () => {
            if (isMounted) {
              handleCameraMissRef.current();
            }
          }
        );

        if (!isMounted) {
          if (html5QrCode.isScanning) {
            await html5QrCode.stop();
            try {
              html5QrCode.clear();
            } catch (_) {}
          }
          const el = document.getElementById(qrRegionId);
          if (el) el.innerHTML = '';
        } else {
          setCameraError(null);
        }
      } catch (err) {
        if (isMounted) {
          const classified = classifyCameraError(err);
          setCameraError(classified.message);
        }
      }
    };

    startScanner();

    return () => {
      isMounted = false;
      if (html5QrCodeRef.current) {
        const scanner = html5QrCodeRef.current;
        html5QrCodeRef.current = null;

        const cleanup = async () => {
          try {
            if (scanner.isScanning) {
              await scanner.stop();
            }
            scanner.clear();
          } catch (_) {}
          const el = document.getElementById(qrRegionId);
          if (el) el.innerHTML = '';
        };
        cleanup();
      } else {
        const el = document.getElementById(qrRegionId);
        if (el) el.innerHTML = '';
      }
    };
  }, [uiState, scanMode, canScan, isInstitutionActive, authorizedActiveEvent?.id, cameraRetryKey]);

  if (uiState === 'UNAUTHORIZED') {
    return (
      <div id="scanner-view-container" className="max-w-4xl mx-auto">
        <div
          role="alert"
          className="p-6 bg-rose-950/40 border border-rose-500/40 rounded-2xl text-xs text-rose-200 flex items-center gap-3"
        >
          <Lock className="w-4 h-4 text-rose-400 shrink-0" />
          <span>
            {authorizationError ||
              'Your account does not have operational permission to record attendance scans.'}
          </span>
        </div>
      </div>
    );
  }

  const noticeMessage = rejectedSelectionNotice || closedSessionNotice;

  return (
    <div id="scanner-view-container" className="max-w-4xl mx-auto space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white shadow-lg space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                Attendance QR Scanner
              </span>
              <span className="text-slate-400 text-xs">Server-Confirmed Transaction</span>
            </div>
            <h2 className="text-xl font-bold tracking-tight text-white">
              Staff QR Scanner
            </h2>
          </div>

          {uiState === 'SESSION_SELECTED' && (
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="scanner-pause-select"
                className="bg-slate-800 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs text-slate-300 flex items-center gap-1.5"
              >
                <span>Scan pause:</span>
                <select
                  id="scanner-pause-select"
                  value={pauseSeconds}
                  onChange={(e) => handlePauseSecondsChange(Number(e.target.value))}
                  className="bg-transparent text-white font-semibold focus:outline-none cursor-pointer"
                >
                  {POST_SCAN_PAUSE_OPTIONS.map((sec) => (
                    <option key={sec} value={sec} className="bg-slate-900 text-white">
                      {sec}s
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={() => onToggleSound(!soundEnabled)}
                className={`p-2 rounded-xl border text-xs font-medium flex items-center space-x-1.5 cursor-pointer ${
                  soundEnabled
                    ? 'bg-slate-800 border-slate-700 text-emerald-400'
                    : 'bg-slate-800/50 border-slate-800 text-slate-500'
                }`}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                <span>{soundEnabled ? 'Sound On' : 'Sound Muted'}</span>
              </button>
            </div>
          )}
        </div>

        {noticeMessage && (
          <div
            id="scanner-context-notice"
            role="status"
            className={`rounded-xl p-3.5 border flex items-start gap-2.5 text-xs ${
              rejectedSelectionNotice
                ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
                : 'bg-amber-950/40 border-amber-500/30 text-amber-200'
            }`}
          >
            <Info className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="min-w-0 break-words">{noticeMessage}</span>
          </div>
        )}

        {uiState === 'SELECT_REQUIRED' && eligibleOpenEvents.length > 1 && (
          <div id="scanner-session-selector-panel" className="space-y-1.5">
            <label htmlFor="scanner-session-select" className="block text-xs font-semibold text-slate-200">
              Select Session for This Device
            </label>
            <select
              id="scanner-session-select"
              value=""
              onChange={(event) => handleSessionSelectionChange(event.target.value)}
              className="w-full min-w-0 bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
            >
              <option value="">Select active session...</option>
              {eligibleOpenEvents.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400">
              Select an OPEN session before starting to scan.
            </p>
          </div>
        )}

        {uiState === 'SESSION_SELECTED' && authorizedActiveEvent && (
          <ActiveEventContextBanner event={authorizedActiveEvent} />
        )}
      </div>

      {uiState === 'NO_ACTIVE_SESSION' && (
        <div
          id="scanner-empty-state"
          className="bg-slate-900 border border-slate-800 rounded-2xl p-8 sm:p-10 shadow-xl text-center space-y-5"
        >
          <div className="w-14 h-14 mx-auto rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-300">
            <CalendarClock className="w-7 h-7" />
          </div>

          <div className="max-w-md mx-auto space-y-2">
            <h3 className="text-lg font-bold text-white tracking-tight">No Active Session</h3>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              There is currently no open attendance session available for scanning.
            </p>
            <p className="text-xs text-slate-400 leading-relaxed">
              An attendance session must be created and activated by an administrator before scanning can begin.
            </p>
          </div>

          <div className="pt-1">
            {canManageSessions ? (
              <button
                id="scanner-empty-action-btn"
                type="button"
                onClick={onGoToEvents}
                className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-5 py-2.5 rounded-xl shadow-md transition-colors cursor-pointer"
              >
                <span>Go to Events</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : onGoToDashboard ? (
              <button
                id="scanner-empty-action-btn"
                type="button"
                onClick={onGoToDashboard}
                className="inline-flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-5 py-2.5 rounded-xl shadow-md transition-colors cursor-pointer"
              >
                <span>View Operational Status</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <div
                id="scanner-operator-wait-notice"
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-slate-800/80 border border-slate-700 text-xs text-slate-300"
              >
                <Info className="w-4 h-4 text-indigo-400 shrink-0" />
                <span>Scanner device is ready. Open sessions will appear automatically once activated by an administrator.</span>
              </div>
            )}
          </div>
        </div>
      )}

      {uiState === 'SESSION_SELECTED' && authorizedActiveEvent && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-6 shadow-xl space-y-6">
          <div className="flex rounded-xl bg-slate-800/80 p-1 border border-slate-700 max-w-md mx-auto">
            {canUseSimulator ? (
              <button
                id="scanner-mode-sim-btn"
                type="button"
                onClick={() => setScanMode('SIMULATOR')}
                className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center space-x-2 cursor-pointer ${
                  scanMode === 'SIMULATOR'
                    ? 'bg-indigo-600 text-white shadow-md'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Keyboard className="w-4 h-4" />
                <span>Simulator & Card Lookup</span>
              </button>
            ) : (
              <div className="flex-1 py-2 text-xs font-semibold rounded-lg text-slate-500 flex items-center justify-center space-x-1.5">
                <Lock className="w-3.5 h-3.5" />
                <span>Simulator (Admin Only)</span>
              </div>
            )}

            <button
              id="scanner-mode-camera-btn"
              type="button"
              onClick={() => setScanMode('CAMERA')}
              className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-all flex items-center justify-center space-x-2 cursor-pointer ${
                scanMode === 'CAMERA'
                  ? 'bg-indigo-600 text-white shadow-md'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Camera className="w-4 h-4" />
              <span>Live QR Camera</span>
            </button>
          </div>

          {scanMode === 'CAMERA' && (
            <div className="space-y-4 max-w-md mx-auto">
              <div className="relative rounded-2xl overflow-hidden bg-slate-950 border-2 border-indigo-500/50 shadow-inner">
                <div id={qrRegionId} className="w-full min-h-[300px]"></div>

                {(isPaused || isSubmitting) && (
                  <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-xs flex flex-col items-center justify-center text-white space-y-2 z-20 px-4 text-center">
                    <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
                    <span className="font-bold text-sm">
                      {isSubmitting ? 'Confirming Firestore transaction...' : 'Scan recorded. Please move the QR code away...'}
                    </span>
                    {!isSubmitting && <span className="text-xs text-slate-400">Auto-pause ({pauseCountdown}s)</span>}
                  </div>
                )}
              </div>

              {holdingSameQrHint && !isPaused && !isSubmitting && (
                <div className="bg-amber-950/50 border border-amber-500/40 rounded-xl px-3.5 py-2 text-xs text-amber-200 text-center">
                  The same QR code is still in front of the camera. Please move the card away briefly before the next scan.
                </div>
              )}

              {cameraError && (
                <div className="bg-rose-950/40 border border-rose-800/40 p-3.5 rounded-xl text-xs text-rose-300 text-center space-y-2.5">
                  <p>{cameraError}</p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCameraError(null);
                        setCameraRetryKey((k) => k + 1);
                      }}
                      className="bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white px-3 py-1.5 rounded-lg font-medium cursor-pointer inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Camera</span>
                    </button>
                    {canUseSimulator && (
                      <button
                        type="button"
                        onClick={() => setScanMode('SIMULATOR')}
                        className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1.5 rounded-lg font-medium cursor-pointer"
                      >
                        Use Admin Simulator / Manual Mode
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {canUseSimulator && scanMode === 'SIMULATOR' && (
            <div className="space-y-6">
              <div className="max-w-md mx-auto space-y-2">
                <label className="text-xs font-semibold text-slate-300 block">
                  Enter / Paste Staff QR Code (Example: <code className="text-indigo-400">{qrPrefix}|ST001</code>)
                </label>
                <div className="flex gap-2">
                  <input
                    id="scanner-manual-qr-input"
                    type="text"
                    placeholder={`e.g. ${qrPrefix}|ST001`}
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && manualCode.trim()) {
                        handleExecuteScan(manualCode, 'MANUAL_OVERRIDE');
                        setManualCode('');
                      }
                    }}
                    className="flex-1 min-w-0 bg-slate-800 border border-slate-700 text-white text-xs px-3.5 py-2.5 rounded-xl focus:outline-none focus:border-indigo-500 font-mono"
                  />
                  <button
                    id="scanner-submit-manual-btn"
                    type="button"
                    onClick={() => {
                      if (manualCode.trim()) {
                        handleExecuteScan(manualCode, 'MANUAL_OVERRIDE');
                        setManualCode('');
                      }
                    }}
                    disabled={!manualCode.trim() || isPaused || isSubmitting}
                    className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer shrink-0"
                  >
                    Scan
                  </button>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-300">Select Staff to Scan (Permanent QR Identity):</span>
                  <span className="text-slate-400">Click a staff card to scan QR</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {staffList.map((staf) => (
                    <button
                      key={staf.id}
                      type="button"
                      id={`scan-card-staff-${staf.id}`}
                      onClick={() => handleExecuteScan(`${qrPrefix}|${staf.id}`, 'SIMULATOR')}
                      disabled={isPaused || isSubmitting || !authorizedActiveEvent}
                      className="p-3 bg-slate-800/80 hover:bg-slate-700 border border-slate-700/80 hover:border-indigo-500/50 rounded-xl transition-all text-left cursor-pointer group flex items-center space-x-3 disabled:opacity-50"
                    >
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="text-xs font-semibold text-white group-hover:text-indigo-300 transition-colors truncate">
                          {formatDisplayName(staf.name)}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono flex items-center gap-1">
                          <span className="text-indigo-400 font-bold">{qrPrefix}|{staf.id}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{staf.department}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {scanResult && (
            <div
              className={`p-5 rounded-2xl border transition-all animate-fadeIn ${
                scanResult.status === 'SUCCESS'
                  ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-100 shadow-lg shadow-emerald-950/50'
                  : scanResult.status === 'DUPLICATE'
                  ? 'bg-amber-950/80 border-amber-500/60 text-amber-100 shadow-lg shadow-amber-950/50'
                  : 'bg-rose-950/80 border-rose-500/60 text-rose-100 shadow-lg shadow-rose-950/50'
              }`}
            >
              <div className="flex items-start space-x-4">
                <div className="p-3 rounded-2xl bg-white/10 flex-shrink-0">
                  {scanResult.status === 'SUCCESS' ? (
                    <CheckCircle2 className="w-8 h-8 text-emerald-400" />
                  ) : scanResult.status === 'DUPLICATE' ? (
                    <AlertTriangle className="w-8 h-8 text-amber-400" />
                  ) : (
                    <XCircle className="w-8 h-8 text-rose-400" />
                  )}
                </div>

                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-lg font-extrabold tracking-tight">{scanResult.title}</h3>
                    {scanResult.timestamp && (
                      <span className="text-xs font-mono bg-black/30 px-2.5 py-1 rounded-full border border-white/10">
                        {scanResult.timestamp}
                      </span>
                    )}
                  </div>

                  <p className="text-xs sm:text-sm font-medium leading-relaxed opacity-90 break-words">
                    {scanResult.message}
                  </p>

                  {scanResult.staff && (
                    <div className="pt-2 flex flex-wrap items-center gap-3 border-t border-white/10 mt-2">
                      <div className="text-xs">
                        <span className="opacity-70">Staff Name: </span>
                        <span className="font-bold">{formatDisplayName(scanResult.staff.name)}</span>
                      </div>
                      <span className="opacity-40">•</span>
                      <div className="text-xs font-mono">
                        <span className="opacity-70">ID: </span>
                        <span className="font-bold">{scanResult.staff.id}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
