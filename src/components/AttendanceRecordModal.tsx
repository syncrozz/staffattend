import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  History,
  Info,
  Loader2,
  MessageSquareText,
  RotateCcw,
  ShieldCheck,
  User,
  X
} from 'lucide-react';
import type {
  AttendanceAuditEntry,
  AttendanceRecord,
  EventItem,
  ManageAttendanceAction,
  ManageAttendanceResult,
  ScanMethod,
  Staff
} from '../types';
import {
  hasManualAttendanceOverride,
  type MatrixCellStatus
} from '../utils/attendanceMatrix';
import { formatDisplayName } from '../utils/staffUtils';

const EXCUSE_PRESETS = [
  'Medical Certificate (MC)',
  'Official MARA Duty',
  'Emergency Leave',
  'Approved Absence'
] as const;

export interface AttendanceRecordModalProps {
  staff: Staff;
  event: EventItem;
  sessionDateLabel: string;
  currentStatus: MatrixCellStatus;
  record?: AttendanceRecord;
  remark?: string;
  onClose: () => void;
  onManageRecord: (params: {
    action: ManageAttendanceAction;
    eventId: string;
    staffId: string;
    remark?: string;
  }) => Promise<ManageAttendanceResult>;
  onLoadAuditHistory: (eventId: string, staffId: string) => Promise<AttendanceAuditEntry[]>;
}

function formatMethodLabel(method?: ScanMethod): string {
  switch (method) {
    case 'CAMERA_SCAN':
      return 'QR Camera Scan';
    case 'KIOSK_SCAN':
      return 'QR Kiosk Scan';
    case 'SIMULATOR':
      return 'Simulator Scan';
    case 'MANUAL_OVERRIDE':
      return 'Manual Override';
    default:
      return 'Not recorded';
  }
}

function getStatusBadgeMeta(status: MatrixCellStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'PRESENT':
      return {
        label: 'PRESENT',
        className: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
      };
    case 'EXCUSED':
      return {
        label: 'EXCUSED / MC',
        className: 'bg-amber-500/15 border-amber-500/40 text-amber-300'
      };
    case 'ABSENT':
      return {
        label: 'ABSENT (Auto)',
        className: 'bg-rose-500/15 border-rose-500/40 text-rose-300'
      };
    case 'OPEN_EMPTY':
      return {
        label: 'OPEN (Not Yet Scanned)',
        className: 'bg-sky-500/15 border-sky-500/40 text-sky-300'
      };
    case 'NOT_ELIGIBLE':
      return {
        label: 'NOT ELIGIBLE',
        className: 'bg-slate-800 border-slate-700 text-slate-400'
      };
    default:
      return {
        label: 'UNKNOWN',
        className: 'bg-amber-950/40 border-amber-500/30 text-amber-300'
      };
  }
}

function formatAuditActionLabel(actionType: AttendanceAuditEntry['actionType']): string {
  switch (actionType) {
    case 'MARK_PRESENT':
      return 'Confirmed Present';
    case 'MARK_EXCUSED':
      return 'Marked Excused / MC';
    case 'UPDATE_REMARK':
      return 'Updated Remark';
    case 'CLEAR_REMARK':
      return 'Cleared Remark';
    case 'RESET_OVERRIDE':
      return 'Reset Manual Override';
    default:
      return actionType;
  }
}

function formatAuditTimestampLabel(iso: string | null): string {
  if (!iso) return 'Just now';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(parsed);
  } catch {
    return iso;
  }
}

export const AttendanceRecordModal: React.FC<AttendanceRecordModalProps> = ({
  staff,
  event,
  sessionDateLabel,
  currentStatus,
  record,
  remark,
  onClose,
  onManageRecord,
  onLoadAuditHistory
}) => {
  const [excuseRemark, setExcuseRemark] = useState<string>(
    currentStatus === 'EXCUSED' ? remark || record?.remark || '' : ''
  );
  const [showExcusePanel, setShowExcusePanel] = useState<boolean>(currentStatus === 'EXCUSED');
  const [independentRemark, setIndependentRemark] = useState<string>(
    remark || record?.remark || ''
  );
  const [confirmingReset, setConfirmingReset] = useState<boolean>(false);

  const [submittingAction, setSubmittingAction] = useState<ManageAttendanceAction | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const [auditEntries, setAuditEntries] = useState<AttendanceAuditEntry[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(true);
  const [historyNotice, setHistoryNotice] = useState<string | null>(null);

  const isBusy = submittingAction !== null;
  const canReset = hasManualAttendanceOverride(record);
  const hasOriginalScan = Boolean(record?.originalScan);
  const statusMeta = getStatusBadgeMeta(currentStatus);

  // Sync remark inputs when reactive Firestore data updates
  useEffect(() => {
    const latest = remark || record?.remark || '';
    setIndependentRemark(latest);
    if (currentStatus === 'EXCUSED' && latest) {
      setExcuseRemark(latest);
    }
  }, [remark, record?.remark, currentStatus]);

  const loadHistory = async () => {
    setIsLoadingHistory(true);
    setHistoryNotice(null);
    try {
      const entries = await onLoadAuditHistory(event.id, staff.id);
      setAuditEntries(entries);
    } catch {
      setAuditEntries([]);
      setHistoryNotice('Modification history will appear once backend functions are deployed.');
    } finally {
      setIsLoadingHistory(false);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [event.id, staff.id]);

  // Close on Escape key when not submitting
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBusy) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isBusy, onClose]);

  const runAction = async (
    action: ManageAttendanceAction,
    payloadRemark: string | undefined,
    successMessage: string
  ) => {
    if (isBusy) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmittingAction(action);
    try {
      await onManageRecord({
        action,
        eventId: event.id,
        staffId: staff.id,
        remark: payloadRemark
      });
      setConfirmingReset(false);
      setFeedbackSuccess(successMessage);
      await loadHistory();
    } catch (error) {
      setFeedbackError(
        error instanceof Error ? error.message : 'Failed to update attendance record.'
      );
    } finally {
      setSubmittingAction(null);
    }
  };

  const handleMarkPresent = () => {
    void runAction(
      'MARK_PRESENT',
      undefined,
      'Attendance confirmed as PRESENT.'
    );
  };

  const handleMarkExcused = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = excuseRemark.trim();
    if (!trimmed) {
      setFeedbackError('Please enter a remark before marking this staff member as Excused / MC.');
      return;
    }
    void runAction(
      'MARK_EXCUSED',
      trimmed,
      'Attendance classified as EXCUSED / MC.'
    );
  };

  const handleSaveRemark = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = independentRemark.trim();
    void runAction(
      'SAVE_REMARK',
      trimmed,
      trimmed
        ? 'Attendance remark saved without changing status.'
        : 'Attendance remark cleared without changing status.'
    );
  };

  const handleClearRemark = () => {
    setIndependentRemark('');
    void runAction(
      'SAVE_REMARK',
      '',
      'Attendance remark cleared without changing status.'
    );
  };

  const handleConfirmReset = () => {
    void runAction(
      'RESET_OVERRIDE',
      undefined,
      hasOriginalScan
        ? 'Manual override reset. Original QR scan record restored.'
        : 'Manual override removed. System-derived status restored.'
    );
  };

  return (
    <div
      id="attendance-record-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-record-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-xs p-4 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div
        id="attendance-record-modal"
        className="w-full max-w-xl bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl text-slate-100 overflow-hidden my-auto"
      >
        {/* Modal Header */}
        <div className="px-5 py-4 bg-slate-950/80 border-b border-slate-800 flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <h3
              id="attendance-record-modal-title"
              className="text-base font-bold text-white tracking-tight"
            >
              Manage Attendance Record
            </h3>
            <p className="text-xs text-slate-400">
              Controlled manual attendance confirmation, excuse classification, and remarks.
            </p>
          </div>
          <button
            id="attendance-modal-close-btn"
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close Manage Attendance Record modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-40 cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 max-h-[78vh] overflow-y-auto">
          {/* Staff & Session Metadata Summary */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <User className="w-4 h-4 text-indigo-400 shrink-0" />
                  <span className="text-sm font-bold text-white break-words">
                    {formatDisplayName(staff.name)}
                  </span>
                </div>
                <div className="text-xs text-slate-400 font-mono tabular-nums">
                  {staff.id} · {staff.department}
                </div>
              </div>

              <span
                id="attendance-modal-current-status"
                role="status"
                className={`px-2.5 py-1 rounded-md border text-[11px] font-bold font-mono tracking-wide shrink-0 ${statusMeta.className}`}
              >
                {statusMeta.label}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-800/80 text-xs">
              <div className="flex items-center gap-2 text-slate-300 min-w-0">
                <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <div className="min-w-0 truncate" title={`${event.name} · ${sessionDateLabel}`}>
                  <span className="font-semibold text-white">{event.name}</span>
                  <span className="text-slate-400"> · {sessionDateLabel}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 text-slate-300">
                <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span className="font-mono tabular-nums">
                  {record?.formattedTime ? record.formattedTime : 'No scan time'}
                </span>
                <span className="text-slate-600">·</span>
                <span className="text-slate-400">{formatMethodLabel(record?.method)}</span>
              </div>
            </div>

            {record?.originalScan && (
              <div className="flex items-center gap-2 rounded-lg bg-emerald-950/40 border border-emerald-500/30 px-3 py-2 text-[11px] text-emerald-200">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Original QR scan preserved: <strong>{record.originalScan.formattedTime}</strong> ({formatMethodLabel(record.originalScan.method)}).
                </span>
              </div>
            )}
          </div>

          {/* Feedback Banners */}
          {feedbackSuccess && (
            <div
              id="attendance-modal-success"
              role="status"
              className="flex items-start gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-200"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{feedbackSuccess}</span>
            </div>
          )}

          {feedbackError && (
            <div
              id="attendance-modal-error"
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{feedbackError}</span>
            </div>
          )}

          {/* Section A & B: Attendance Classification Actions (NO Mark Absent!) */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300">
                Attendance Status Actions
              </h4>
              <span className="text-[11px] text-slate-500">
                ABSENT is calculated automatically
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                id="attendance-action-mark-present"
                type="button"
                disabled={isBusy || currentStatus === 'PRESENT'}
                onClick={handleMarkPresent}
                className="px-3.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer"
              >
                {submittingAction === 'MARK_PRESENT' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {currentStatus === 'PRESENT' ? 'Already Present' : 'Mark as Present'}
                </span>
              </button>

              <button
                id="attendance-action-toggle-excused"
                type="button"
                disabled={isBusy}
                onClick={() => {
                  setFeedbackError(null);
                  setShowExcusePanel((prev) => !prev);
                }}
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-colors flex items-center justify-center gap-2 cursor-pointer ${
                  showExcusePanel
                    ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-amber-300'
                }`}
              >
                <FileCheck2 className="w-4 h-4" />
                <span>{currentStatus === 'EXCUSED' ? 'Update Excused / MC' : 'Excused / MC'}</span>
              </button>
            </div>

            {showExcusePanel && (
              <form
                onSubmit={handleMarkExcused}
                className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 space-y-3"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="attendance-excuse-remark-input"
                    className="block text-xs font-semibold text-amber-200"
                  >
                    Excuse / MC Reason (Required)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {EXCUSE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isBusy}
                        onClick={() => setExcuseRemark(preset)}
                        className="px-2 py-1 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300 hover:text-white cursor-pointer transition-colors"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    id="attendance-excuse-remark-input"
                    type="text"
                    maxLength={500}
                    value={excuseRemark}
                    onChange={(e) => setExcuseRemark(e.target.value)}
                    placeholder="e.g., Medical Certificate (MC), Official MARA Duty..."
                    className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setShowExcusePanel(false)}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    id="attendance-action-confirm-excused"
                    type="submit"
                    disabled={isBusy || !excuseRemark.trim()}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {submittingAction === 'MARK_EXCUSED' && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>Save as Excused / MC</span>
                  </button>
                </div>
              </form>
            )}

            <div className="flex items-start gap-2 text-[11px] text-slate-400 bg-slate-950/50 border border-slate-800/80 rounded-xl px-3 py-2">
              <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
              <span>
                ABSENT cannot be assigned manually. It is derived automatically by the system after a session is closed when an eligible staff member has no attendance record.
              </span>
            </div>
          </div>

          {/* Section C: Independent Attendance Remark */}
          <form
            onSubmit={handleSaveRemark}
            className="space-y-2.5 pt-3 border-t border-slate-800"
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="attendance-independent-remark"
                className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
              >
                <MessageSquareText className="w-3.5 h-3.5 text-indigo-400" />
                <span>Attendance Remark</span>
              </label>
              <span className="text-[11px] text-slate-500">
                Does not change attendance status
              </span>
            </div>

            <textarea
              id="attendance-independent-remark"
              rows={2}
              maxLength={500}
              value={independentRemark}
              onChange={(e) => setIndependentRemark(e.target.value)}
              placeholder="Add an administrative note or observation (optional)..."
              className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 resize-none"
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-500">
                Clearing a remark keeps PRESENT or EXCUSED status intact.
              </span>
              <div className="flex items-center gap-2">
                {(remark || record?.remark) && (
                  <button
                    id="attendance-action-clear-remark"
                    type="button"
                    disabled={isBusy}
                    onClick={handleClearRemark}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-45 text-slate-300 text-xs font-medium cursor-pointer"
                  >
                    Clear Remark
                  </button>
                )}
                <button
                  id="attendance-action-save-remark"
                  type="submit"
                  disabled={isBusy}
                  className="px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {submittingAction === 'SAVE_REMARK' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>Save Remark</span>
                </button>
              </div>
            </div>
          </form>

          {/* Section D: Reset Manual Record (only when a manual override exists) */}
          {canReset && (
            <div className="pt-3 border-t border-slate-800 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-300">
                    Reset Manual Record
                  </h4>
                  <p className="text-[11px] text-slate-400">
                    {hasOriginalScan
                      ? 'Restores the original QR scan record and removes the manual override.'
                      : 'Removes this manual override and restores the system-derived status.'}
                  </p>
                </div>

                {!confirmingReset ? (
                  <button
                    id="attendance-action-reset-override"
                    type="button"
                    disabled={isBusy}
                    onClick={() => setConfirmingReset(true)}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 text-rose-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Manual Record</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmingReset(false)}
                      className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      id="attendance-action-confirm-reset"
                      type="button"
                      disabled={isBusy}
                      onClick={handleConfirmReset}
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-45 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {submittingAction === 'RESET_OVERRIDE' && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      )}
                      <span>Confirm Reset</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Section E: Modification History (Immutable Audit Trail) */}
          <div className="pt-3 border-t border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-slate-400" />
                <span>Modification History</span>
              </h4>
              <span className="text-[11px] text-slate-500">Read-only audit log</span>
            </div>

            {isLoadingHistory ? (
              <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading audit history...</span>
              </div>
            ) : historyNotice ? (
              <p className="text-xs text-slate-500">{historyNotice}</p>
            ) : auditEntries.length === 0 ? (
              <p className="text-xs text-slate-500">
                No manual modifications recorded for this attendance entry.
              </p>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                {auditEntries.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-2 text-[11px] space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-slate-200">
                        {formatAuditActionLabel(entry.actionType)}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500">
                        {formatAuditTimestampLabel(entry.timestamp)}
                      </span>
                    </div>
                    <div className="text-slate-400 font-mono">
                      {entry.previousStatus} → <span className="text-slate-200">{entry.newStatus}</span>
                      {entry.modifiedByEmail ? ` · by ${entry.modifiedByEmail}` : ''}
                    </div>
                    {entry.newRemark !== entry.previousRemark && (
                      <div className="text-slate-400 break-words">
                        Remark: {entry.newRemark ? `"${entry.newRemark}"` : '(cleared)'}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
