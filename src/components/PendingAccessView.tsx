import React from 'react';
import { Clock, LogOut, ShieldAlert, Link2, CheckCircle2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getMicrosoftAuthEnabled } from '../utils/authIdentity';

export const PendingAccessView: React.FC = () => {
  const {
    user,
    activeSignInProvider,
    linkedProviders,
    isLinkingMicrosoft,
    linkFeedback,
    linkMicrosoftAccount,
    signOutUser,
    invitationClaimError,
    googleAdminClaimRequired
  } = useAuth();

  const hasMicrosoft = linkedProviders.includes('microsoft.com');
  const microsoftAuthEnabled = getMicrosoftAuthEnabled();
  const activeProviderLabel = activeSignInProvider === 'microsoft.com' ? 'Microsoft 365' : 'Google';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-7 shadow-2xl space-y-5">
        <div className="flex items-center space-x-3">
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Menunggu Jemputan Institusi</h2>
            <p className="text-xs text-slate-400">
              Log masuk {activeProviderLabel} berjaya, namun akaun anda belum mempunyai akses institusi yang aktif.
            </p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs">
          <div className="flex justify-between items-center gap-2">
            <span className="text-slate-400">Emel Disahkan ({activeProviderLabel}):</span>
            <span className="text-white font-semibold truncate">{user?.email}</span>
          </div>
        </div>

        {googleAdminClaimRequired && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-amber-950/50 border border-amber-500/40 text-xs text-amber-200 flex items-start space-x-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Terdapat pelantikan <strong>Pentadbir Institusi (INSTITUTION_ADMIN)</strong> untuk emel ini yang hanya boleh dituntut melalui <strong>Google Authentication</strong>. Sila log keluar dan pilih <strong>Log Masuk dengan Google</strong> menggunakan emel yang sama.
            </p>
          </div>
        )}

        <div className="p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700/60 text-xs text-slate-300 flex items-start space-x-2">
          <ShieldAlert className="w-4 h-4 text-indigo-400 flex-shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Log masuk Microsoft 365 atau Google tidak memberikan akses pentadbir secara automatik. Peranan Staf/Operasi memerlukan jemputan Pentadbir Institusi, manakala peranan <strong>Pentadbir Institusi</strong> hanya diaktifkan melalui pelantikan rasmi oleh Platform Owner dan pengesahan Google.
          </p>
        </div>

        {microsoftAuthEnabled && !hasMicrosoft && (
          <div className="p-3.5 rounded-2xl bg-indigo-950/30 border border-indigo-500/30 space-y-2.5 text-xs">
            <p className="text-slate-300 leading-relaxed">
              Ingin menggunakan Microsoft 365 MARA pada UID yang sama? Pautkan akaun Microsoft 365 anda sekarang.
            </p>
            <button
              type="button"
              onClick={linkMicrosoftAccount}
              disabled={isLinkingMicrosoft}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-2 px-3.5 rounded-xl flex items-center justify-center space-x-2 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{isLinkingMicrosoft ? 'Sedang Memautkan Microsoft 365...' : 'Pautkan Microsoft 365'}</span>
            </button>
          </div>
        )}

        {linkFeedback && (
          <div
            role="alert"
            className={`p-3 rounded-xl border text-xs flex items-start space-x-2 ${
              linkFeedback.type === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : linkFeedback.type === 'info'
                ? 'bg-indigo-950/50 border-indigo-500/40 text-indigo-200'
                : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
            }`}
          >
            {linkFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{linkFeedback.message}</span>
          </div>
        )}

        {invitationClaimError && (
          <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-950/40 p-3 text-xs text-amber-200">
            {invitationClaimError}
          </p>
        )}

        <button
          onClick={signOutUser}
          className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold py-2.5 px-4 rounded-xl border border-slate-700 flex items-center justify-center space-x-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Log Keluar</span>
        </button>
      </div>
    </div>
  );
};
