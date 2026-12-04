import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  X,
  XCircle
} from 'lucide-react';
import {
  AccessRequestCounts,
  AccessRequestStatusFilter,
  ApprovableAccessRole,
  InstitutionAccessRequest,
  Staff
} from '../types';
import {
  approveInstitutionAccessRequest,
  extractCallableErrorMessage,
  listInstitutionAccessRequests,
  rejectInstitutionAccessRequest
} from '../services/accessRequestService';
import { normalizeManagedDepartments } from '../utils/departmentManager';
import { formatDisplayName } from '../utils/staffUtils';

const APPROVABLE_ROLES: { value: ApprovableAccessRole; label: string; description: string }[] = [
  {
    value: 'OPERATOR',
    label: 'OPERATOR (Pengendali Pengimbas)',
    description: 'Boleh mengimbas kehadiran QR melalui kamera untuk sesi aktif.'
  },
  {
    value: 'DEPARTMENT_MANAGER',
    label: 'DEPARTMENT_MANAGER (Pengurus Jabatan)',
    description: 'Boleh mengurus sesi dan mengimbas kehadiran bagi jabatan seliaan yang dipilih.'
  }
];

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString('ms-MY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function statusBadgeClass(status: InstitutionAccessRequest['status']): string {
  if (status === 'APPROVED') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (status === 'REJECTED' || status === 'REVOKED') {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
  return 'bg-amber-500/15 text-amber-200 border-amber-500/35';
}

export interface AccessRequestReviewModalProps {
  request: InstitutionAccessRequest | null;
  institutionName: string;
  institutionCode: string;
  currentUserUid: string;
  availableDepartments: string[];
  selectedRole: ApprovableAccessRole | '';
  selectedDepartments: string[];
  customDepartmentInput: string;
  rejectionNote: string;
  actionMode: 'APPROVE' | 'REJECT';
  isSubmitting: boolean;
  errorMessage: string | null;
  onSelectRole: (role: ApprovableAccessRole | '') => void;
  onToggleDepartment: (department: string) => void;
  onChangeCustomDepartment: (value: string) => void;
  onAddCustomDepartment: () => void;
  onChangeRejectionNote: (value: string) => void;
  onChangeActionMode: (mode: 'APPROVE' | 'REJECT') => void;
  onApprove: () => void;
  onReject: () => void;
  onClose: () => void;
}

export const AccessRequestReviewModal: React.FC<AccessRequestReviewModalProps> = ({
  request,
  institutionName,
  institutionCode,
  currentUserUid,
  availableDepartments,
  selectedRole,
  selectedDepartments,
  customDepartmentInput,
  rejectionNote,
  actionMode,
  isSubmitting,
  errorMessage,
  onSelectRole,
  onToggleDepartment,
  onChangeCustomDepartment,
  onAddCustomDepartment,
  onChangeRejectionNote,
  onChangeActionMode,
  onApprove,
  onReject,
  onClose
}) => {
  if (!request) return null;

  const isPending = request.status === 'PENDING';
  const isSelfRequest = request.userId === currentUserUid;
  const normalizedSelectedDepartments = normalizeManagedDepartments(selectedDepartments);
  const canSubmitApprove =
    isPending &&
    !isSelfRequest &&
    !isSubmitting &&
    selectedRole !== '' &&
    (selectedRole !== 'DEPARTMENT_MANAGER' || normalizedSelectedDepartments.length > 0);
  const canSubmitReject = isPending && !isSelfRequest && !isSubmitting;

  const mergedDepartments = Array.from(
    new Set<string>([...availableDepartments, ...selectedDepartments])
  ).sort((a, b) => a.localeCompare(b));

  return (
    <div
      id="access-request-review-overlay"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        id="access-request-review-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="access-request-review-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-5 text-xs text-slate-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 id="access-request-review-title" className="text-base font-bold text-white">
              Semakan Permintaan Akses
            </h3>
            <p className="text-[11px] text-slate-400">
              Sahkan identiti pemohon dan tetapkan peranan institusi sebelum meluluskan akses.
            </p>
          </div>
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            aria-label="Tutup semakan permintaan"
            className="p-1 text-slate-400 hover:text-white disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Applicant & Institution Summary */}
        <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center space-x-3 min-w-0">
              {request.userPhotoURL ? (
                <img
                  src={request.userPhotoURL}
                  alt={request.userDisplayName}
                  className="w-10 h-10 rounded-full object-cover border border-slate-700 flex-shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-indigo-600/25 border border-indigo-500/40 text-indigo-200 font-bold text-sm flex items-center justify-center flex-shrink-0">
                  {(request.userDisplayName || request.userEmail || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">
                  {formatDisplayName(request.userDisplayName)}
                </div>
                <div className="text-[11px] text-slate-300 truncate">{request.userEmail}</div>
              </div>
            </div>

            <span
              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider flex-shrink-0 ${statusBadgeClass(
                request.status
              )}`}
            >
              {request.status}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2.5 border-t border-slate-800/80 text-[11px]">
            <div>
              <span className="text-slate-500 block">Institusi Sasaran</span>
              <span className="font-semibold text-white flex items-center gap-1 mt-0.5">
                <Building2 className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0" />
                <span className="truncate">
                  {institutionName} ({institutionCode})
                </span>
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Tarikh Permohonan</span>
              <span className="font-semibold text-slate-200 mt-0.5 block">
                {formatDateTime(request.requestedAt)}
              </span>
            </div>
            <div className="sm:col-span-2">
              <span className="text-slate-500 block">Identiti Google UID</span>
              <code className="font-mono text-[10px] text-slate-300 break-all">
                {request.userId}
              </code>
            </div>
          </div>
        </div>

        {/* Self-approval block */}
        {isPending && isSelfRequest && (
          <div
            id="access-request-self-approval-warning"
            role="alert"
            className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-500/40 text-amber-200 flex items-start space-x-2"
          >
            <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Anda tidak dibenarkan meluluskan atau menolak permintaan akses anda sendiri. Sila minta pentadbir lain menyemak permintaan ini.
            </p>
          </div>
        )}

        {/* Error Alert */}
        {errorMessage && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-rose-950/55 border border-rose-500/40 text-rose-200 flex items-start space-x-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            <span className="leading-relaxed">{errorMessage}</span>
          </div>
        )}

        {/* Pending Request Action Controls */}
        {isPending && (
          <div className="space-y-4">
            {/* Action Mode Switch */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                id="access-request-mode-approve-btn"
                type="button"
                disabled={isSubmitting || isSelfRequest}
                onClick={() => onChangeActionMode('APPROVE')}
                className={`py-2 px-3 rounded-lg font-bold flex items-center justify-center space-x-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  actionMode === 'APPROVE'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Luluskan</span>
              </button>
              <button
                id="access-request-mode-reject-btn"
                type="button"
                disabled={isSubmitting || isSelfRequest}
                onClick={() => onChangeActionMode('REJECT')}
                className={`py-2 px-3 rounded-lg font-bold flex items-center justify-center space-x-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  actionMode === 'REJECT'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Tolak</span>
              </button>
            </div>

            {actionMode === 'APPROVE' ? (
              <div className="space-y-3 p-4 rounded-xl bg-slate-950/70 border border-slate-800">
                <div>
                  <label
                    htmlFor="access-request-role-select"
                    className="block font-semibold text-white mb-1.5"
                  >
                    Tetapkan Peranan Institusi *
                  </label>
                  <select
                    id="access-request-role-select"
                    aria-label="Pilih peranan institusi untuk kelulusan"
                    disabled={isSubmitting || isSelfRequest}
                    value={selectedRole}
                    onChange={(e) => onSelectRole(e.target.value as ApprovableAccessRole | '')}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-indigo-500"
                  >
                    <option value="">-- Pilih Peranan Institusi --</option>
                    {APPROVABLE_ROLES.map((roleOption) => (
                      <option key={roleOption.value} value={roleOption.value}>
                        {roleOption.label}
                      </option>
                    ))}
                  </select>
                  {selectedRole && (
                    <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                      {APPROVABLE_ROLES.find((item) => item.value === selectedRole)?.description}
                    </p>
                  )}
                </div>

                {selectedRole === 'DEPARTMENT_MANAGER' && (
                  <div
                    id="access-request-departments-box"
                    className="p-3 rounded-xl bg-slate-900/90 border border-indigo-500/30 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-indigo-200 text-[11px]">
                        Jabatan Seliaan Wajib *
                      </span>
                      <span className="text-[10px] text-slate-400">
                        {normalizedSelectedDepartments.length} dipilih
                      </span>
                    </div>

                    {mergedDepartments.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {mergedDepartments.map((department) => {
                          const selected = selectedDepartments.includes(department);
                          return (
                            <button
                              key={department}
                              type="button"
                              aria-pressed={selected}
                              disabled={isSubmitting || isSelfRequest}
                              onClick={() => onToggleDepartment(department)}
                              className={`rounded-lg border px-2.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                                selected
                                  ? 'border-indigo-400 bg-indigo-600/30 text-indigo-100'
                                  : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                              }`}
                            >
                              {department}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <input
                        id="access-request-custom-dept-input"
                        type="text"
                        maxLength={120}
                        disabled={isSubmitting || isSelfRequest}
                        placeholder="Tambah nama jabatan (cth: Akademik)"
                        value={customDepartmentInput}
                        onChange={(e) => onChangeCustomDepartment(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            onAddCustomDepartment();
                          }
                        }}
                        className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white"
                      />
                      <button
                        id="access-request-add-dept-btn"
                        type="button"
                        disabled={isSubmitting || isSelfRequest || !customDepartmentInput.trim()}
                        onClick={onAddCustomDepartment}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] font-semibold text-indigo-300 border border-slate-700 cursor-pointer"
                      >
                        Tambah
                      </button>
                    </div>
                  </div>
                )}

                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Peranan <code className="font-mono text-amber-300">INSTITUTION_ADMIN</code> tidak boleh diberikan di sini dan kekal di bawah pelantikan rasmi Platform Owner.
                </p>

                <button
                  id="access-request-confirm-approve-btn"
                  type="button"
                  disabled={!canSubmitApprove}
                  onClick={onApprove}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sedang Meluluskan Akses...</span>
                    </>
                  ) : (
                    <>
                      <UserCheck className="w-4 h-4" />
                      <span>Sahkan & Luluskan Akses</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-3 p-4 rounded-xl bg-rose-950/20 border border-rose-500/30">
                <div>
                  <label
                    htmlFor="access-request-rejection-note"
                    className="block font-semibold text-rose-100 mb-1.5"
                  >
                    Nota Penolakan Pentadbir (Pilihan)
                  </label>
                  <textarea
                    id="access-request-rejection-note"
                    rows={3}
                    maxLength={500}
                    disabled={isSubmitting || isSelfRequest}
                    placeholder="Contoh: Akaun bukan staf berdaftar bagi institusi ini."
                    value={rejectionNote}
                    onChange={(e) => onChangeRejectionNote(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white placeholder:text-slate-500 focus:outline-none focus:border-rose-500"
                  />
                  <div className="text-right text-[10px] text-slate-400 mt-1">
                    {rejectionNote.length}/500 aksara
                  </div>
                </div>

                <p className="text-[10px] text-rose-200/80 leading-relaxed">
                  Penolakan akan menukar status kepada <code className="font-mono">REJECTED</code> tanpa mencipta keahlian institusi dan mengekalkan rekod sejarah permintaan.
                </p>

                <button
                  id="access-request-confirm-reject-btn"
                  type="button"
                  disabled={!canSubmitReject}
                  onClick={onReject}
                  className="w-full bg-rose-600 hover:bg-rose-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sedang Menolak Permintaan...</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="w-4 h-4" />
                      <span>Sahkan Penolakan</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* Read-only Review Audit Trail for Approved / Rejected */}
        {!isPending && (
          <div
            id="access-request-audit-summary"
            className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 space-y-2 text-[11px]"
          >
            <div className="font-bold text-slate-200">Rekod Keputusan Pentadbir</div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Disemak Oleh:</span>
              <span className="text-white font-semibold truncate">
                {request.reviewedByEmail || request.reviewedByUid || '—'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Tarikh Keputusan:</span>
              <span className="text-slate-200">{formatDateTime(request.reviewedAt)}</span>
            </div>
            {request.assignedRole && (
              <div className="flex justify-between gap-2">
                <span className="text-slate-400">Peranan Diberikan:</span>
                <span className="font-mono font-bold text-emerald-300">{request.assignedRole}</span>
              </div>
            )}
            {request.assignedRole === 'DEPARTMENT_MANAGER' &&
              request.assignedDepartments &&
              request.assignedDepartments.length > 0 && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-400">Jabatan Seliaan:</span>
                  <span className="text-indigo-200 text-right">
                    {request.assignedDepartments.join(', ')}
                  </span>
                </div>
              )}
            {request.rejectionNote && (
              <div className="pt-2 border-t border-slate-800">
                <span className="text-slate-400 block mb-0.5">Nota Penolakan:</span>
                <p className="text-rose-200 leading-relaxed">{request.rejectionNote}</p>
              </div>
            )}
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer disabled:opacity-50"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};

export interface AccessRequestsPanelContentProps {
  requests: InstitutionAccessRequest[];
  counts: AccessRequestCounts;
  statusFilter: AccessRequestStatusFilter;
  isLoading: boolean;
  errorMessage: string | null;
  noticeMessage: string | null;
  onChangeFilter: (filter: AccessRequestStatusFilter) => void;
  onRefresh: () => void;
  onSelectRequest: (request: InstitutionAccessRequest) => void;
}

export const AccessRequestsPanelContent: React.FC<AccessRequestsPanelContentProps> = ({
  requests,
  counts,
  statusFilter,
  isLoading,
  errorMessage,
  noticeMessage,
  onChangeFilter,
  onRefresh,
  onSelectRequest
}) => {
  const filterTabs: { id: AccessRequestStatusFilter; label: string; count: number }[] = [
    { id: 'PENDING', label: 'Menunggu', count: counts.pending },
    { id: 'APPROVED', label: 'Diluluskan', count: counts.approved },
    { id: 'REJECTED', label: 'Ditolak', count: counts.rejected }
  ];

  return (
    <section
      id="institution-access-requests-section"
      className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 text-xs shadow-lg"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center space-x-2 flex-wrap gap-y-1">
            <h3 className="text-sm font-bold text-white flex items-center space-x-2">
              <Inbox className="w-4 h-4 text-indigo-400" />
              <span>Permintaan Akses Institusi</span>
            </h3>
            <span
              id="access-requests-pending-count"
              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                counts.pending > 0
                  ? 'bg-amber-500/20 text-amber-200 border-amber-500/40'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {counts.pending} Menunggu
            </span>
          </div>
          <p className="text-[11px] text-slate-400">
            Semak dan luluskan permintaan akses yang dihantar melalui pautan slug institusi anda.
          </p>
        </div>

        <button
          id="access-requests-refresh-btn"
          type="button"
          onClick={onRefresh}
          disabled={isLoading}
          className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 font-semibold flex items-center space-x-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Muat Semula</span>
        </button>
      </div>

      {/* Filter Tabs */}
      <div
        role="tablist"
        aria-label="Penapis status permintaan akses"
        className="flex flex-wrap items-center gap-2"
      >
        {filterTabs.map((tab) => {
          const active = statusFilter === tab.id;
          return (
            <button
              key={tab.id}
              id={`access-requests-filter-${tab.id.toLowerCase()}`}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChangeFilter(tab.id)}
              className={`px-3 py-1.5 rounded-xl border font-semibold transition-colors cursor-pointer flex items-center space-x-1.5 ${
                active
                  ? 'bg-indigo-600/25 border-indigo-500/60 text-white'
                  : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
              }`}
            >
              <span>{tab.label}</span>
              <span className="px-1.5 py-0.5 rounded bg-slate-900/90 text-[10px] font-mono text-slate-300">
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {noticeMessage && (
        <div className="p-3 rounded-xl bg-emerald-950/55 border border-emerald-500/40 text-emerald-200 flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{noticeMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200 flex items-start space-x-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
          <span>{errorMessage}</span>
        </div>
      )}

      {isLoading ? (
        <div className="p-6 rounded-xl bg-slate-950/50 border border-slate-800 flex items-center justify-center space-x-2.5 text-slate-400">
          <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
          <span>Memuatkan senarai permintaan akses...</span>
        </div>
      ) : requests.length === 0 ? (
        <div
          id="access-requests-empty-state"
          className="p-6 rounded-xl bg-slate-950/40 border border-slate-800 text-center space-y-1"
        >
          <Clock className="w-5 h-5 text-slate-500 mx-auto" />
          <p className="text-slate-300 font-semibold">
            Tiada permintaan akses berstatus {statusFilter} buat masa ini.
          </p>
          <p className="text-[11px] text-slate-500">
            Permintaan baharu melalui pautan slug institusi akan dipaparkan di sini secara automatik.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {requests.map((req) => (
            <div
              key={req.requestId}
              className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 hover:border-slate-700 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start space-x-3 min-w-0">
                {req.userPhotoURL ? (
                  <img
                    src={req.userPhotoURL}
                    alt={req.userDisplayName}
                    className="w-9 h-9 rounded-full object-cover border border-slate-700 flex-shrink-0 mt-0.5"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-9 h-9 rounded-full bg-indigo-600/20 border border-indigo-500/35 text-indigo-200 font-bold text-xs flex items-center justify-center flex-shrink-0 mt-0.5">
                    {(req.userDisplayName || req.userEmail || 'U').charAt(0).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center flex-wrap gap-2">
                    <span className="font-bold text-white truncate">
                      {formatDisplayName(req.userDisplayName)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-bold uppercase ${statusBadgeClass(
                        req.status
                      )}`}
                    >
                      {req.status}
                    </span>
                    {req.assignedRole && (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 border border-indigo-500/30 font-mono text-[10px] text-indigo-200">
                        {req.assignedRole}
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate">{req.userEmail}</div>
                  <div className="text-[10px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                    <span>Dimohon: {formatDateTime(req.requestedAt)}</span>
                    {req.reviewedAt && <span>Disemak: {formatDateTime(req.reviewedAt)}</span>}
                    {req.assignedDepartments && req.assignedDepartments.length > 0 && (
                      <span className="text-indigo-300">
                        Jabatan: {req.assignedDepartments.join(', ')}
                      </span>
                    )}
                  </div>
                  {req.rejectionNote && (
                    <div className="text-[10px] text-rose-300/90 pt-0.5">
                      Nota: {req.rejectionNote}
                    </div>
                  )}
                </div>
              </div>

              <button
                id={`review-access-request-btn-${req.requestId}`}
                type="button"
                onClick={() => onSelectRequest(req)}
                className={`self-start sm:self-center px-3.5 py-2 rounded-xl font-bold text-[11px] transition-colors cursor-pointer flex-shrink-0 ${
                  req.status === 'PENDING'
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                }`}
              >
                {req.status === 'PENDING' ? 'Semak Permintaan' : 'Lihat Butiran'}
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

export interface AccessRequestsPanelProps {
  institutionId: string;
  institutionName: string;
  institutionCode: string;
  currentUserUid: string;
  staffList: Staff[];
  onMembershipApproved?: (message: string) => void;
}

export const AccessRequestsPanel: React.FC<AccessRequestsPanelProps> = ({
  institutionId,
  institutionName,
  institutionCode,
  currentUserUid,
  staffList,
  onMembershipApproved
}) => {
  const [statusFilter, setStatusFilter] = useState<AccessRequestStatusFilter>('PENDING');
  const [requests, setRequests] = useState<InstitutionAccessRequest[]>([]);
  const [counts, setCounts] = useState<AccessRequestCounts>({
    pending: 0,
    approved: 0,
    rejected: 0,
    total: 0
  });
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [panelNotice, setPanelNotice] = useState<string | null>(null);

  const [selectedRequest, setSelectedRequest] = useState<InstitutionAccessRequest | null>(null);
  const [actionMode, setActionMode] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [selectedRole, setSelectedRole] = useState<ApprovableAccessRole | ''>('');
  const [selectedDepartments, setSelectedDepartments] = useState<string[]>([]);
  const [customDepartmentInput, setCustomDepartmentInput] = useState<string>('');
  const [rejectionNote, setRejectionNote] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const availableDepartments = useMemo(
    () =>
      Array.from(
        new Set<string>(
          staffList
            .filter((staff) => staff.status === 'ACTIVE')
            .map((staff) => staff.department.trim())
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b)),
    [staffList]
  );

  const fetchSeqRef = useRef<number>(0);

  const fetchRequests = useCallback(
    async (filterToLoad: AccessRequestStatusFilter) => {
      if (!institutionId) return;
      const reqSeq = ++fetchSeqRef.current;
      setIsLoading(true);
      setLoadError(null);
      try {
        const result = await listInstitutionAccessRequests(institutionId, filterToLoad);
        if (fetchSeqRef.current !== reqSeq) return;
        setRequests(result.requests);
        setCounts(result.counts);
      } catch (error) {
        if (fetchSeqRef.current !== reqSeq) return;
        setLoadError(
          extractCallableErrorMessage(
            error,
            'Gagal memuatkan senarai permintaan akses institusi.'
          )
        );
      } finally {
        if (fetchSeqRef.current === reqSeq) {
          setIsLoading(false);
        }
      }
    },
    [institutionId]
  );

  useEffect(() => {
    setSelectedRequest(null);
    setPanelNotice(null);
    void fetchRequests(statusFilter);
  }, [institutionId, statusFilter, fetchRequests]);

  useEffect(() => {
    if (!selectedRequest) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        setSelectedRequest(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedRequest, isSubmitting]);

  const handleOpenReview = (req: InstitutionAccessRequest) => {
    setSelectedRequest(req);
    setActionMode('APPROVE');
    setSelectedRole('');
    setSelectedDepartments([]);
    setCustomDepartmentInput('');
    setRejectionNote('');
    setModalError(null);
  };

  const handleToggleDepartment = (department: string) => {
    setSelectedDepartments((prev) =>
      prev.includes(department)
        ? prev.filter((item) => item !== department)
        : [...prev, department]
    );
  };

  const handleAddCustomDepartment = () => {
    const clean = customDepartmentInput.trim();
    if (!clean || clean.length > 120) return;
    setSelectedDepartments((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setCustomDepartmentInput('');
  };

  const handleConfirmApprove = async () => {
    if (!selectedRequest || isSubmitting) return;
    if (!selectedRole) {
      setModalError('Sila pilih peranan institusi terlebih dahulu.');
      return;
    }

    const normalizedDepartments =
      selectedRole === 'DEPARTMENT_MANAGER'
        ? normalizeManagedDepartments(selectedDepartments)
        : null;

    if (selectedRole === 'DEPARTMENT_MANAGER' && (!normalizedDepartments || normalizedDepartments.length === 0)) {
      setModalError('Pilih sekurang-kurangnya satu jabatan untuk peranan DEPARTMENT_MANAGER.');
      return;
    }

    setIsSubmitting(true);
    setModalError(null);
    try {
      const result = await approveInstitutionAccessRequest({
        institutionId,
        requestId: selectedRequest.requestId,
        role: selectedRole,
        ...(selectedRole === 'DEPARTMENT_MANAGER'
          ? { managedDepartments: normalizedDepartments }
          : {})
      });
      const successMsg = `Permintaan akses ${selectedRequest.userEmail} diluluskan dengan peranan ${result.membership?.role || selectedRole}.`;
      setSelectedRequest(null);
      setPanelNotice(successMsg);
      onMembershipApproved?.(successMsg);
      await fetchRequests(statusFilter);
    } catch (error) {
      setModalError(
        extractCallableErrorMessage(error, 'Kelulusan permintaan akses gagal diproses.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!selectedRequest || isSubmitting) return;
    setIsSubmitting(true);
    setModalError(null);
    try {
      await rejectInstitutionAccessRequest({
        institutionId,
        requestId: selectedRequest.requestId,
        rejectionNote: rejectionNote.trim() || null
      });
      setSelectedRequest(null);
      setPanelNotice(`Permintaan akses ${selectedRequest.userEmail} telah ditolak.`);
      await fetchRequests(statusFilter);
    } catch (error) {
      setModalError(
        extractCallableErrorMessage(error, 'Penolakan permintaan akses gagal diproses.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <AccessRequestsPanelContent
        requests={requests}
        counts={counts}
        statusFilter={statusFilter}
        isLoading={isLoading}
        errorMessage={loadError}
        noticeMessage={panelNotice}
        onChangeFilter={(nextFilter) => {
          setPanelNotice(null);
          setStatusFilter(nextFilter);
        }}
        onRefresh={() => {
          void fetchRequests(statusFilter);
        }}
        onSelectRequest={handleOpenReview}
      />

      <AccessRequestReviewModal
        request={selectedRequest}
        institutionName={institutionName}
        institutionCode={institutionCode}
        currentUserUid={currentUserUid}
        availableDepartments={availableDepartments}
        selectedRole={selectedRole}
        selectedDepartments={selectedDepartments}
        customDepartmentInput={customDepartmentInput}
        rejectionNote={rejectionNote}
        actionMode={actionMode}
        isSubmitting={isSubmitting}
        errorMessage={modalError}
        onSelectRole={(role) => {
          setSelectedRole(role);
          if (role !== 'DEPARTMENT_MANAGER') {
            setSelectedDepartments([]);
          }
          setModalError(null);
        }}
        onToggleDepartment={handleToggleDepartment}
        onChangeCustomDepartment={setCustomDepartmentInput}
        onAddCustomDepartment={handleAddCustomDepartment}
        onChangeRejectionNote={setRejectionNote}
        onChangeActionMode={(mode) => {
          setActionMode(mode);
          setModalError(null);
        }}
        onApprove={() => {
          void handleConfirmApprove();
        }}
        onReject={() => {
          void handleConfirmReject();
        }}
        onClose={() => setSelectedRequest(null)}
      />
    </>
  );
};
