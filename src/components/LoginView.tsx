import React from 'react';
import { ShieldCheck, AlertTriangle, Lock, Globe, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { firebaseConfig } from '../services/firebase';

const MicrosoftLogo: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 21 21" className={className} aria-hidden="true">
    <rect x="1" y="1" width="9" height="9" fill="#F25022" />
    <rect x="11" y="1" width="9" height="9" fill="#7FBA00" />
    <rect x="1" y="11" width="9" height="9" fill="#00A4EF" />
    <rect x="11" y="11" width="9" height="9" fill="#FFB900" />
  </svg>
);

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

export const LoginView: React.FC = () => {
  const {
    signInWithMicrosoft,
    signInWithGoogle,
    isSigningIn,
    signingInProvider,
    authError,
    authConflictRecovery
  } = useAuth();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-7 shadow-2xl space-y-5">
        <div className="flex items-center space-x-3">
          <img
            src="https://raw.githubusercontent.com/syncrozz/syncrozz-assets/main/logo/StaffAttend/android-chrome-192x192.png"
            alt="StaffAttend Logo"
            className="w-11 h-11 rounded-2xl object-contain shadow-md"
            referrerPolicy="no-referrer"
          />
          <div>
            <h1 className="text-xl font-extrabold tracking-tight">
              <span className="text-white">STAFF</span>
              <span className="text-blue-400">ATTEND</span>
            </h1>
            <p className="text-xs text-slate-400">Platform Kehadiran Multi-Institusi (SES v4.5)</p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-indigo-950/40 border border-indigo-500/30 space-y-2 text-xs text-slate-300">
          <div className="flex items-center space-x-2 text-indigo-300 font-bold">
            <ShieldCheck className="w-4 h-4 flex-shrink-0" />
            <span>Pengesahan Rasmi Microsoft 365 MARA</span>
          </div>
          <p className="leading-relaxed text-slate-300/90">
            Anda akan dibawa ke laman rasmi Microsoft untuk mengesahkan identiti. STAFFATTEND tidak meminta atau menyimpan kata laluan Microsoft anda.
          </p>
          <div className="pt-1.5 border-t border-indigo-500/20 flex items-start space-x-2 text-[11px] text-indigo-200/90">
            <Globe className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0 mt-0.5" />
            <span>
              Semak dan pastikan domain rasmi Microsoft (<code className="font-mono text-white">login.microsoftonline.com</code>) dipaparkan pada tetingkap log masuk sebelum memasukkan kelayakan akaun anda.
            </span>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className={`p-3.5 rounded-2xl border text-xs flex items-start space-x-2.5 ${
              authConflictRecovery
                ? 'bg-amber-950/50 border-amber-500/40 text-amber-200'
                : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
            }`}
          >
            {authConflictRecovery ? (
              <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              {authConflictRecovery && (
                <div className="font-bold text-amber-100">Konflik Identiti Akaun Dikesan</div>
              )}
              <span className="leading-relaxed block">{authError}</span>
            </div>
          </div>
        )}

        <div className="space-y-3">
          {/* Primary Sign-In: Microsoft 365 */}
          <div className="space-y-1.5">
            <button
              id="login-microsoft-btn"
              type="button"
              onClick={signInWithMicrosoft}
              disabled={isSigningIn}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm py-3.5 px-4 rounded-2xl transition-all shadow-lg shadow-indigo-600/25 flex items-center justify-center space-x-2.5 cursor-pointer"
            >
              <MicrosoftLogo className="w-4 h-4 flex-shrink-0" />
              <span>
                {signingInProvider === 'microsoft.com'
                  ? 'Sedang Mengesahkan Microsoft 365...'
                  : 'Log Masuk dengan Microsoft'}
              </span>
            </button>
            <p className="text-[11px] text-center text-slate-400">
              Gunakan akaun rasmi Microsoft 365 MARA.
            </p>
          </div>

          <div className="relative py-1">
            <div className="absolute inset-0 flex items-center" aria-hidden="true">
              <div className="w-full border-t border-slate-800" />
            </div>
            <div className="relative flex justify-center text-[10px] uppercase tracking-wider">
              <span className="bg-slate-900 px-2.5 text-slate-500 font-semibold">
                Atau Akses Sokongan / Platform Owner
              </span>
            </div>
          </div>

          {/* Secondary Sign-In: Google */}
          <div className="space-y-2">
            <button
              id="login-google-btn"
              type="button"
              onClick={signInWithGoogle}
              disabled={isSigningIn}
              className="w-full bg-slate-800/90 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 font-semibold text-xs py-2.5 px-4 rounded-xl border border-slate-700 transition-all flex items-center justify-center space-x-2 cursor-pointer"
            >
              <GoogleLogo className="w-4 h-4 flex-shrink-0" />
              <span>
                {signingInProvider === 'google.com'
                  ? 'Sedang Mengesahkan Google...'
                  : 'Log Masuk dengan Google'}
              </span>
            </button>
            <p className="text-[11px] leading-relaxed text-center text-slate-400">
              Log masuk Google tidak memberikan akses pentadbir secara automatik. Akses Pentadbir Institusi hanya diaktifkan selepas pelantikan rasmi oleh Platform Owner.
            </p>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span className="flex items-center space-x-1">
            <Lock className="w-3 h-3" />
            <span>Default Deny + Tenant Isolated</span>
          </span>
          <span className="font-mono">{firebaseConfig.projectId}</span>
        </div>
      </div>
    </div>
  );
};
