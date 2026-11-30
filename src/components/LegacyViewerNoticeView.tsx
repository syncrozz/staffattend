import React from 'react';
import { ShieldAlert, LogOut, Building2, ArrowRight, Lock } from 'lucide-react';
import { UserMembershipSummary } from '../types';

export interface LegacyViewerNoticeViewProps {
  userEmail: string;
  institutionName: string;
  institutionCode?: string;
  otherOperationalInstitutions?: UserMembershipSummary[];
  onSelectInstitution?: (institutionId: string) => void;
  onSignOut: () => void;
}

export const LegacyViewerNoticeView: React.FC<LegacyViewerNoticeViewProps> = ({
  userEmail,
  institutionName,
  institutionCode,
  otherOperationalInstitutions = [],
  onSelectInstitution,
  onSignOut
}) => {
  return (
    <div
      id="legacy-viewer-notice-view"
      className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4"
    >
      <div className="max-w-lg w-full bg-slate-900 border border-amber-500/35 rounded-3xl p-7 shadow-2xl space-y-6">
        <div className="flex items-start space-x-3.5">
          <div className="p-3 rounded-2xl bg-amber-500/15 border border-amber-500/35 text-amber-300 flex-shrink-0">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-mono font-bold text-amber-200 uppercase tracking-wider">
              PERANAN LEGASI DITAMATKAN · VIEWER
            </div>
            <h1 className="text-xl font-bold text-white leading-snug">
              Akses Peranan VIEWER Tidak Lagi Aktif
            </h1>
            <p className="text-xs text-slate-300 leading-relaxed">
              Peranan legasi <code className="font-mono text-amber-200">VIEWER</code> telah ditamatkan sebagai sebahagian daripada pengukuhan kawalan keselamatan data institusi. Akses bacaan dan operasi untuk akaun ini telah dinyahaktifkan.
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Akaun Log Masuk</span>
            <span className="font-semibold text-white truncate">{userEmail || '—'}</span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <span className="text-slate-400">Institusi Rekod Legasi</span>
            <span className="font-semibold text-slate-200 truncate">
              {institutionName}
              {institutionCode ? ` (${institutionCode})` : ''}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
            <span className="text-slate-400">Status Akses Operasi</span>
            <span className="font-mono font-bold text-rose-300">DINYAHAKTIFKAN</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-800/45 border border-slate-700/60 text-xs text-slate-300 space-y-1.5 leading-relaxed">
          <p className="font-semibold text-white">Tindakan Seterusnya</p>
          <p>
            Rekod keahlian sejarah anda dikekalkan untuk tujuan audit. Sekiranya anda masih memerlukan akses operasi, sila hubungi <strong>Pentadbir Institusi</strong> anda untuk menetapkan peranan aktif (<code className="font-mono text-indigo-300">OPERATOR</code> bagi pengimbasan QR atau <code className="font-mono text-indigo-300">DEPARTMENT_MANAGER</code> bagi pengurusan jabatan).
          </p>
        </div>

        {otherOperationalInstitutions.length > 0 && onSelectInstitution && (
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Atau Buka Institusi Aktif Lain Anda
            </div>
            <div className="space-y-2">
              {otherOperationalInstitutions.map((membership) => (
                <button
                  key={membership.institutionId}
                  type="button"
                  onClick={() => onSelectInstitution(membership.institutionId)}
                  className="w-full p-3 rounded-xl bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors"
                >
                  <div className="flex items-center space-x-2.5 min-w-0">
                    <Building2 className="w-4 h-4 text-indigo-300 flex-shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {membership.institutionName}
                      </div>
                      <div className="text-[10px] font-mono text-indigo-200">
                        {membership.institutionCode} · {membership.role}
                      </div>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-indigo-300 flex-shrink-0" />
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="pt-1 flex items-center justify-between gap-3">
          <span className="inline-flex items-center space-x-1.5 text-[11px] text-slate-500">
            <Lock className="w-3.5 h-3.5" />
            <span>Tiada data institusi dimuatkan</span>
          </span>
          <button
            id="legacy-viewer-signout-btn"
            type="button"
            onClick={onSignOut}
            className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center space-x-1.5 cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Log Keluar</span>
          </button>
        </div>
      </div>
    </div>
  );
};
