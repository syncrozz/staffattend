import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Loader2,
  Lock,
  LogOut,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firebaseConfig } from '../services/firebase';
import {
  extractCallableErrorMessage,
  getInstitutionAccessStatus,
  resolveInstitutionBySlug,
  submitInstitutionAccessRequest
} from '../services/accessRequestService';
import {
  InstitutionAccessCheckResult,
  InstitutionAccessRequest,
  InstitutionAccessStatus,
  InstitutionRole,
  PublicInstitutionSummary
} from '../types';

const GoogleLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

const formatDateTime = (iso?: string | null): string | null => {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString('ms-MY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export interface EntryUserSummary {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
}

export interface InstitutionAccessEntryCardProps {
  requestedSlug: string;
  isLoadingInstitution: boolean;
  lookupReason: 'INVALID_SLUG' | 'NOT_FOUND' | null;
  lookupError: string | null;
  institution: PublicInstitutionSummary | null;
  user: EntryUserSummary | null;
  isSigningIn: boolean;
  authError: string | null;
  isCheckingAccess: boolean;
  accessStatus: InstitutionAccessStatus | null;
  memberRole: InstitutionRole | null;
  isPlatformOwner: boolean;
  accessRequest: InstitutionAccessRequest | null;
  isSubmittingRequest: boolean;
  submitError: string | null;
  submitJustCreated: boolean;
  hasOtherWorkspace: boolean;
  projectId: string;
  onSignInWithGoogle: () => void;
  onSubmitAccessRequest: () => void;
  onEnterInstitution: (institutionId: string) => void;
  onRefreshStatus?: () => void;
  onReturnHome: () => void;
  onSignOut: () => void;
}

export const InstitutionAccessEntryCard: React.FC<InstitutionAccessEntryCardProps> = ({
  requestedSlug,
  isLoadingInstitution,
  lookupReason,
  lookupError,
  institution,
  user,
  isSigningIn,
  authError,
  isCheckingAccess,
  accessStatus,
  memberRole,
  isPlatformOwner,
  accessRequest,
  isSubmittingRequest,
  submitError,
  submitJustCreated,
  hasOtherWorkspace,
  projectId,
  onSignInWithGoogle,
  onSubmitAccessRequest,
  onEnterInstitution,
  onRefreshStatus,
  onReturnHome,
  onSignOut
}) => {
  const isInvalidOrMissing =
    !isLoadingInstitution && (!institution || lookupReason === 'INVALID_SLUG' || lookupReason === 'NOT_FOUND');
  const isInactiveInstitution = Boolean(institution && institution.status !== 'ACTIVE');
  const isLegacyViewerMember =
    accessStatus === 'ACTIVE_MEMBER' && memberRole === 'VIEWER' && !isPlatformOwner;
  const formattedRequestTime = formatDateTime(accessRequest?.requestedAt);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 shadow-2xl space-y-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center space-x-3">
            <img
              src="https://raw.githubusercontent.com/syncrozz/syncrozz-assets/main/logo/StaffAttend/android-chrome-192x192.png"
              alt="StaffAttend Logo"
              className="w-10 h-10 rounded-2xl object-contain shadow-md"
              referrerPolicy="no-referrer"
            />
            <div>
              <h1 className="text-lg font-extrabold tracking-tight">
                <span className="text-white">STAFF</span>
                <span className="text-blue-400">ATTEND</span>
              </h1>
              <p className="text-[11px] text-slate-400">Portal Akses Institusi</p>
            </div>
          </div>

          <span className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 font-mono text-[11px] text-slate-300">
            /{requestedSlug}
          </span>
        </div>

        {/* Loading Institution Lookup */}
        {isLoadingInstitution && (
          <div
            id="slug-lookup-loading"
            className="p-6 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-col items-center justify-center text-center space-y-3"
          >
            <Loader2 className="w-7 h-7 text-indigo-400 animate-spin" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">Mengenal pasti institusi...</p>
              <p className="text-xs text-slate-400">Menyemak pautan /{requestedSlug}</p>
            </div>
          </div>
        )}

        {/* Lookup Error / Network Issue */}
        {!isLoadingInstitution && lookupError && (
          <div
            id="slug-lookup-error"
            role="alert"
            className="p-4 rounded-2xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-start space-x-2.5"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-rose-100">Ralat Semakan Institusi</div>
              <p className="leading-relaxed">{lookupError}</p>
            </div>
          </div>
        )}

        {/* Invalid or Unknown Slug State */}
        {isInvalidOrMissing && !lookupError && (
          <div
            id="slug-invalid-state"
            role="alert"
            className="p-5 rounded-2xl bg-rose-950/35 border border-rose-500/35 space-y-3"
          >
            <div className="flex items-start space-x-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 flex-shrink-0">
                <XCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-bold text-white">
                  {lookupReason === 'INVALID_SLUG'
                    ? 'Format Pautan Institusi Tidak Sah'
                    : 'Institusi Tidak Ditemui'}
                </h2>
                <p className="text-xs text-rose-200/90 leading-relaxed">
                  {lookupReason === 'INVALID_SLUG'
                    ? `Pautan "/${requestedSlug}" tidak sah. Pastikan anda membuka URL institusi yang betul.`
                    : `Tiada institusi berdaftar yang sepadan dengan pautan "/${requestedSlug}". Sila semak semula pautan daripada pentadbir institusi anda.`}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Resolved Institution Identity Card */}
        {!isLoadingInstitution && institution && (
          <div
            id="slug-institution-card"
            className={`p-4 rounded-2xl border space-y-2.5 ${
              isInactiveInstitution
                ? 'bg-rose-950/25 border-rose-500/40'
                : 'bg-slate-950 border-slate-800'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start space-x-3 min-w-0">
                <div
                  className={`p-2.5 rounded-xl border flex-shrink-0 ${
                    isInactiveInstitution
                      ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                      : 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
                  }`}
                >
                  <Building2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                    Institusi Dikenal Pasti
                  </div>
                  <h2 className="text-base font-bold text-white leading-snug break-words">
                    {institution.name}
                  </h2>
                </div>
              </div>

              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider flex-shrink-0 ${
                  institution.status === 'ACTIVE'
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                }`}
              >
                {institution.status === 'ACTIVE' ? 'AKTIF' : 'DIGANTUNG'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-slate-400">
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 font-mono text-slate-200">
                Kod: {institution.code}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 font-mono text-slate-300">
                Slug: /{institution.slug}
              </span>
            </div>
          </div>
        )}

        {/* Inactive / Suspended Institution Block */}
        {!isLoadingInstitution && institution && isInactiveInstitution && (
          <div
            id="slug-inactive-state"
            role="alert"
            className="p-4 rounded-2xl bg-rose-950/45 border border-rose-500/40 text-xs text-rose-200 flex items-start space-x-2.5"
          >
            <Ban className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-rose-100">Institusi Tidak Aktif / Digantung</div>
              <p className="leading-relaxed">
                Akses dan permohonan keahlian baharu untuk <strong>{institution.name}</strong> tidak tersedia buat masa ini. Sila hubungi pentadbir institusi atau Platform Owner.
              </p>
            </div>
          </div>
        )}

        {/* Step B: Google Sign-In when unauthenticated and institution is ACTIVE */}
        {!isLoadingInstitution && institution && !isInactiveInstitution && !user && (
          <div id="slug-google-signin-section" className="space-y-3.5">
            {authError && (
              <div
                role="alert"
                className="p-3.5 rounded-2xl bg-rose-950/55 border border-rose-500/40 text-xs text-rose-200 flex items-start space-x-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                <span className="leading-relaxed">{authError}</span>
              </div>
            )}

            <button
              id="slug-entry-google-btn"
              type="button"
              onClick={onSignInWithGoogle}
              disabled={isSigningIn}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm py-3.5 px-4 rounded-2xl transition-all shadow-lg shadow-indigo-600/25 flex items-center justify-center space-x-2.5 cursor-pointer"
            >
              <GoogleLogo className="w-4 h-4 flex-shrink-0" />
              <span>
                {isSigningIn ? 'Sedang Mengesahkan Google...' : 'Log Masuk dengan Google'}
              </span>
            </button>

            <div className="p-3.5 rounded-2xl bg-slate-800/55 border border-slate-700/60 text-[11px] text-slate-300 flex items-start space-x-2">
              <ShieldAlert className="w-4 h-4 text-indigo-400 flex-shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                Log masuk Google mengesahkan identiti anda terlebih dahulu dan tidak memberikan akses data institusi secara automatik.
              </p>
            </div>
          </div>
        )}

        {/* Authenticated User Panel & Access Status Check (Steps C & D) */}
        {!isLoadingInstitution && institution && !isInactiveInstitution && user && (
          <div className="space-y-4">
            {/* Authenticated Identity Banner */}
            <div className="p-3.5 rounded-2xl bg-slate-950/90 border border-slate-800 flex items-center space-x-3">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  className="w-10 h-10 rounded-full object-cover border border-slate-700 flex-shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-indigo-600/25 border border-indigo-500/40 text-indigo-200 font-bold text-sm flex items-center justify-center flex-shrink-0">
                  {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate">{user.displayName}</div>
                <div className="text-[11px] text-slate-400 truncate">{user.email}</div>
              </div>
              <span className="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                Google Sah
              </span>
            </div>

            {isCheckingAccess ? (
              <div
                id="slug-access-checking"
                className="p-5 rounded-2xl bg-slate-950/60 border border-slate-800 flex items-center justify-center space-x-3 text-xs text-slate-300"
              >
                <Loader2 className="w-4 h-4 text-indigo-400 animate-spin" />
                <span>Menyemak status akses anda di {institution.code}...</span>
              </div>
            ) : (
              <>
                {/* Status 1A: Legacy Deprecated VIEWER */}
                {isLegacyViewerMember && (
                  <div
                    id="slug-legacy-viewer-state"
                    role="alert"
                    className="p-4 rounded-2xl bg-amber-950/40 border border-amber-500/40 space-y-2.5"
                  >
                    <div className="flex items-start space-x-3">
                      <ShieldAlert className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-white">
                            Peranan Legasi VIEWER Ditamatkan
                          </h3>
                          <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/35 text-[10px] font-bold text-amber-200 uppercase">
                            LEGACY VIEWER
                          </span>
                        </div>
                        <p className="text-xs text-amber-100/90 leading-relaxed">
                          Keahlian legasi <code className="font-mono text-amber-200">VIEWER</code> bagi <strong>{institution.name}</strong> tidak lagi mempunyai akses operasi. Sila hubungi Pentadbir Institusi anda untuk penetapan peranan aktif (<code className="font-mono text-white">OPERATOR</code> atau <code className="font-mono text-white">DEPARTMENT_MANAGER</code>).
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Status 1B: Active Operational Member or Platform Owner */}
                {(accessStatus === 'ACTIVE_MEMBER' || isPlatformOwner) && !isLegacyViewerMember && (
                  <div
                    id="slug-active-member-state"
                    className="p-4 rounded-2xl bg-emerald-950/35 border border-emerald-500/35 space-y-3"
                  >
                    <div className="flex items-start space-x-3">
                      <ShieldCheck className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-white">
                            {accessRequest?.status === 'APPROVED' && !isPlatformOwner
                              ? 'Permintaan Akses Diluluskan'
                              : 'Akses Institusi Aktif'}
                          </h3>
                          {accessRequest?.status === 'APPROVED' && !isPlatformOwner && (
                            <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-500/35 text-[10px] font-bold text-emerald-200 uppercase">
                              APPROVED
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-emerald-200/90 leading-relaxed">
                          {accessRequest?.status === 'APPROVED' && memberRole && !isPlatformOwner
                            ? `Permintaan akses anda bagi ${institution.name} telah diluluskan dengan peranan ${memberRole}.`
                            : memberRole
                            ? `Akaun anda mempunyai keahlian aktif (${memberRole}) bagi ${institution.name}.`
                            : `Akaun Platform Owner disahkan untuk mengurus ${institution.name}.`}
                        </p>
                        {accessRequest?.assignedRole === 'DEPARTMENT_MANAGER' &&
                          accessRequest.assignedDepartments &&
                          accessRequest.assignedDepartments.length > 0 && (
                            <p className="text-[11px] text-emerald-100/85">
                              Jabatan seliaan: <strong>{accessRequest.assignedDepartments.join(', ')}</strong>
                            </p>
                          )}
                      </div>
                    </div>
                    <button
                      id="enter-institution-btn"
                      type="button"
                      onClick={() => onEnterInstitution(institution.institutionId)}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs py-3 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
                    >
                      <span>Masuk ke Ruang Kerja {institution.code}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Status 2: Pending Access Request */}
                {accessStatus === 'PENDING' && !isPlatformOwner && (
                  <div
                    id="slug-pending-request-state"
                    className="p-4 rounded-2xl bg-amber-950/35 border border-amber-500/35 space-y-2.5"
                  >
                    <div className="flex items-start space-x-3">
                      <Clock className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-white">
                            {submitJustCreated
                              ? 'Permintaan Akses Berjaya Dihantar'
                              : 'Permintaan Akses Menunggu Kelulusan'}
                          </h3>
                          <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/30 text-[10px] font-bold text-amber-200 uppercase">
                            PENDING
                          </span>
                        </div>
                        <p className="text-xs text-amber-100/90 leading-relaxed">
                          Permintaan akses anda untuk menyertai <strong>{institution.name}</strong> telah direkodkan dan sedang menunggu semakan Pentadbir Institusi. Data institusi kekal dilindungi sehingga kelulusan diberikan.
                        </p>
                        {formattedRequestTime && (
                          <p className="text-[11px] text-amber-200/75 pt-0.5">
                            Dihantar pada: {formattedRequestTime}
                          </p>
                        )}
                      </div>
                    </div>
                    {onRefreshStatus && (
                      <button
                        id="slug-refresh-status-btn"
                        type="button"
                        onClick={onRefreshStatus}
                        className="w-full bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-100 font-semibold text-xs py-2 px-3 rounded-xl flex items-center justify-center space-x-1.5 cursor-pointer transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Semak Semula Status Kelulusan</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Status 3A: Rejected */}
                {accessStatus === 'REJECTED' && !isPlatformOwner && (
                  <div
                    id="slug-rejected-state"
                    role="alert"
                    className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/40 space-y-2"
                  >
                    <div className="flex items-start space-x-3">
                      <XCircle className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-white">Permintaan Akses Ditolak</h3>
                          <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/30 text-[10px] font-bold text-rose-200 uppercase">
                            REJECTED
                          </span>
                        </div>
                        <p className="text-xs text-rose-200/90 leading-relaxed">
                          Permintaan akses anda ke <strong>{institution.name}</strong> sebelum ini telah ditolak oleh pentadbir institusi. Sila hubungi pentadbir institusi anda untuk maklumat lanjut.
                        </p>
                        {accessRequest?.rejectionNote && (
                          <p
                            id="slug-rejection-note"
                            className="text-[11px] text-rose-100 bg-rose-950/60 border border-rose-500/30 rounded-lg px-2.5 py-1.5 mt-1.5"
                          >
                            Nota pentadbir: {accessRequest.rejectionNote}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Status 3B: Revoked */}
                {accessStatus === 'REVOKED' && !isPlatformOwner && (
                  <div
                    id="slug-revoked-state"
                    role="alert"
                    className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/40 space-y-2"
                  >
                    <div className="flex items-start space-x-3">
                      <Ban className="w-5 h-5 text-rose-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <div className="flex items-center flex-wrap gap-2">
                          <h3 className="text-sm font-bold text-white">Akses Institusi Dibatalkan</h3>
                          <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/30 text-[10px] font-bold text-rose-200 uppercase">
                            REVOKED
                          </span>
                        </div>
                        <p className="text-xs text-rose-200/90 leading-relaxed">
                          Keahlian atau akses anda untuk <strong>{institution.name}</strong> telah dibatalkan oleh pentadbir institusi. Sila hubungi pentadbir institusi sekiranya akses perlu diaktifkan semula.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {/* Status 4 / Step D: No Record — Submit Request Access */}
                {(accessStatus === 'NONE' || accessStatus === null) && !isPlatformOwner && (
                  <div
                    id="slug-request-access-section"
                    className="p-4 rounded-2xl bg-indigo-950/25 border border-indigo-500/30 space-y-3"
                  >
                    <div className="flex items-start space-x-3">
                      <CheckCircle2 className="w-5 h-5 text-indigo-400 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <h3 className="text-sm font-bold text-white">Mohon Akses Institusi</h3>
                        <p className="text-xs text-slate-300 leading-relaxed">
                          Anda belum mempunyai keahlian bagi <strong>{institution.name}</strong>. Hantar permintaan akses menggunakan identiti Google anda untuk disemak oleh Pentadbir Institusi.
                        </p>
                      </div>
                    </div>

                    {submitError && (
                      <div
                        role="alert"
                        className="p-3 rounded-xl bg-rose-950/55 border border-rose-500/40 text-xs text-rose-200 flex items-start space-x-2"
                      >
                        <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
                        <span>{submitError}</span>
                      </div>
                    )}

                    <button
                      id="request-access-btn"
                      type="button"
                      onClick={onSubmitAccessRequest}
                      disabled={isSubmittingRequest}
                      className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm py-3 px-4 rounded-xl transition-all shadow-lg shadow-indigo-600/20 flex items-center justify-center space-x-2 cursor-pointer"
                    >
                      {isSubmittingRequest ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Sedang Menghantar Permintaan...</span>
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          <span>Mohon Akses ke {institution.code}</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Navigation / Sign Out Actions */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <button
            id="slug-return-home-btn"
            type="button"
            onClick={onReturnHome}
            className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 px-4 rounded-xl border border-slate-700 flex items-center justify-center space-x-2 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>
              {hasOtherWorkspace ? 'Ke Ruang Kerja Aktif Saya' : 'Kembali ke Halaman Utama'}
            </span>
          </button>

          {user && (
            <button
              id="slug-signout-btn"
              type="button"
              onClick={onSignOut}
              className="sm:w-auto bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Keluar</span>
            </button>
          )}
        </div>

        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span className="flex items-center space-x-1">
            <Lock className="w-3 h-3" />
            <span>Default Deny + Tenant Isolated</span>
          </span>
          <span className="font-mono">{projectId}</span>
        </div>
      </div>
    </div>
  );
};

export interface InstitutionAccessEntryViewProps {
  requestedSlug: string;
  validSlug: string | null;
  hasOtherWorkspace: boolean;
  onEnterInstitution: (institutionId: string) => void;
  onReturnHome: () => void;
}

export const InstitutionAccessEntryView: React.FC<InstitutionAccessEntryViewProps> = ({
  requestedSlug,
  validSlug,
  hasOtherWorkspace,
  onEnterInstitution,
  onReturnHome
}) => {
  const { user, isSigningIn, authError, signInWithGoogle, signOutUser, isPlatformOwner } = useAuth();

  const [isLoadingInstitution, setIsLoadingInstitution] = useState<boolean>(Boolean(validSlug));
  const [lookupReason, setLookupReason] = useState<'INVALID_SLUG' | 'NOT_FOUND' | null>(
    validSlug ? null : 'INVALID_SLUG'
  );
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [institution, setInstitution] = useState<PublicInstitutionSummary | null>(null);

  const [isCheckingAccess, setIsCheckingAccess] = useState<boolean>(false);
  const [accessState, setAccessState] = useState<InstitutionAccessCheckResult | null>(null);
  const [isSubmittingRequest, setIsSubmittingRequest] = useState<boolean>(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitJustCreated, setSubmitJustCreated] = useState<boolean>(false);

  // Step A: Resolve institution slug cleanly before authentication
  useEffect(() => {
    if (!validSlug) {
      setIsLoadingInstitution(false);
      setLookupReason('INVALID_SLUG');
      setLookupError(null);
      setInstitution(null);
      return;
    }

    let cancelled = false;
    setIsLoadingInstitution(true);
    setLookupReason(null);
    setLookupError(null);
    setInstitution(null);
    setAccessState(null);
    setSubmitError(null);
    setSubmitJustCreated(false);

    resolveInstitutionBySlug(validSlug)
      .then((result) => {
        if (cancelled) return;
        setInstitution(result.institution);
        setLookupReason(result.reason);
      })
      .catch((error) => {
        if (cancelled) return;
        setLookupError(
          extractCallableErrorMessage(
            error,
            'Gagal mengenal pasti institusi daripada pelayan. Sila cuba sebentar lagi.'
          )
        );
      })
      .finally(() => {
        if (!cancelled) setIsLoadingInstitution(false);
      });

    return () => {
      cancelled = true;
    };
  }, [validSlug]);

  // Step C: Check authenticated user's access status for the resolved institution
  const refreshAccessStatus = useCallback(async () => {
    if (!validSlug || !user || !institution || institution.status !== 'ACTIVE') {
      setAccessState(null);
      setIsCheckingAccess(false);
      return;
    }

    setIsCheckingAccess(true);
    setSubmitError(null);
    try {
      const statusResult = await getInstitutionAccessStatus(validSlug);
      setAccessState(statusResult);
      if (statusResult.institution) {
        setInstitution(statusResult.institution);
      }
      const isNewlyApprovedRequest = statusResult.accessRequest?.status === 'APPROVED';
      const isLegacyViewerRole =
        statusResult.accessStatus === 'ACTIVE_MEMBER' &&
        statusResult.memberRole === 'VIEWER' &&
        !statusResult.isPlatformOwner &&
        !isPlatformOwner;
      if (
        statusResult.institution &&
        statusResult.institution.status === 'ACTIVE' &&
        !isNewlyApprovedRequest &&
        !isLegacyViewerRole &&
        (statusResult.accessStatus === 'ACTIVE_MEMBER' || statusResult.isPlatformOwner || isPlatformOwner)
      ) {
        onEnterInstitution(statusResult.institution.institutionId);
      }
    } catch (error) {
      setLookupError(
        extractCallableErrorMessage(error, 'Gagal menyemak status akses institusi anda.')
      );
    } finally {
      setIsCheckingAccess(false);
    }
  }, [validSlug, user, institution?.institutionId, institution?.status, isPlatformOwner, onEnterInstitution]);

  useEffect(() => {
    if (!user || !institution || institution.status !== 'ACTIVE') {
      setAccessState(null);
      return;
    }
    void refreshAccessStatus();
  }, [user?.uid, institution?.institutionId, institution?.status, refreshAccessStatus]);

  // Step D: Submit Request Access
  const handleSubmitAccessRequest = async () => {
    if (!validSlug || !user || !institution || institution.status !== 'ACTIVE' || isSubmittingRequest) {
      return;
    }
    setIsSubmittingRequest(true);
    setSubmitError(null);
    try {
      const result = await submitInstitutionAccessRequest(validSlug);
      setSubmitJustCreated(true);
      setAccessState((prev) => ({
        found: true,
        reason: null,
        institution: result.institution || institution,
        accessStatus: result.accessStatus,
        memberRole: prev?.memberRole ?? null,
        canRequestAccess: false,
        isPlatformOwner: prev?.isPlatformOwner ?? isPlatformOwner,
        accessRequest: result.accessRequest
      }));
    } catch (error) {
      setSubmitError(
        extractCallableErrorMessage(
          error,
          'Permintaan akses gagal dihantar. Sila cuba semula sebentar lagi.'
        )
      );
      void refreshAccessStatus();
    } finally {
      setIsSubmittingRequest(false);
    }
  };

  const entryUser: EntryUserSummary | null = user
    ? {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email?.split('@')[0] || 'Pengguna Google',
        photoURL: user.photoURL
      }
    : null;

  return (
    <InstitutionAccessEntryCard
      requestedSlug={requestedSlug}
      isLoadingInstitution={isLoadingInstitution}
      lookupReason={lookupReason}
      lookupError={lookupError}
      institution={institution}
      user={entryUser}
      isSigningIn={isSigningIn}
      authError={authError}
      isCheckingAccess={isCheckingAccess}
      accessStatus={accessState?.accessStatus ?? null}
      memberRole={accessState?.memberRole ?? null}
      isPlatformOwner={Boolean(accessState?.isPlatformOwner || isPlatformOwner)}
      accessRequest={accessState?.accessRequest ?? null}
      isSubmittingRequest={isSubmittingRequest}
      submitError={submitError}
      submitJustCreated={submitJustCreated}
      hasOtherWorkspace={hasOtherWorkspace}
      projectId={firebaseConfig.projectId}
      onSignInWithGoogle={() => {
        void signInWithGoogle();
      }}
      onSubmitAccessRequest={() => {
        void handleSubmitAccessRequest();
      }}
      onEnterInstitution={onEnterInstitution}
      onRefreshStatus={() => {
        void refreshAccessStatus();
      }}
      onReturnHome={onReturnHome}
      onSignOut={() => {
        void signOutUser();
      }}
    />
  );
};
