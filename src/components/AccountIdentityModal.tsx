import React from 'react';
import { X, Link2, CheckCircle2, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { getMicrosoftAuthEnabled } from '../utils/authIdentity';

interface AccountIdentityModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AccountIdentityModal: React.FC<AccountIdentityModalProps> = ({ isOpen, onClose }) => {
  const {
    user,
    activeSignInProvider,
    linkedProviders,
    isLinkingMicrosoft,
    linkFeedback,
    linkMicrosoftAccount,
    clearLinkFeedback
  } = useAuth();

  if (!isOpen || !user) return null;

  const hasMicrosoft = linkedProviders.includes('microsoft.com');
  const hasGoogle = linkedProviders.includes('google.com');
  const microsoftAuthEnabled = getMicrosoftAuthEnabled();

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-identity-title"
    >
      <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-4 text-xs">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center space-x-2.5">
            <div className="p-2 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h2 id="account-identity-title" className="text-sm font-bold text-white">
                Account Identity &amp; Linked Providers
              </h2>
              <p className="text-[11px] text-slate-400">
                {microsoftAuthEnabled || hasMicrosoft
                  ? 'Manage Microsoft 365 and Google links on the same UID'
                  : 'Google authentication identity details for the current UID'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              clearLinkFeedback();
              onClose();
            }}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            aria-label="Close identity dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Verified Email:</span>
            <span className="text-white font-semibold truncate">{user.email}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Active Session Via:</span>
            <span className="font-semibold text-indigo-300">
              {activeSignInProvider === 'microsoft.com' ? 'Microsoft 365' : 'Google'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Firebase UID:</span>
            <span className="font-mono text-[11px] text-slate-300 truncate max-w-[210px]">{user.uid}</span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-slate-300">Linked Providers:</div>
          <div className={`grid gap-2 ${microsoftAuthEnabled || hasMicrosoft ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {(microsoftAuthEnabled || hasMicrosoft) && (
              <div
                className={`p-2.5 rounded-xl border flex items-center justify-between ${
                  hasMicrosoft
                    ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                    : 'bg-slate-800/50 border-slate-700/60 text-slate-400'
                }`}
              >
                <span className="font-semibold">Microsoft 365</span>
                <span>{hasMicrosoft ? 'Active' : 'Not linked'}</span>
              </div>
            )}
            <div
              className={`p-2.5 rounded-xl border flex items-center justify-between ${
                hasGoogle
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                  : 'bg-slate-800/50 border-slate-700/60 text-slate-400'
              }`}
            >
              <span className="font-semibold">Google</span>
              <span>{hasGoogle ? 'Active' : 'Not linked'}</span>
            </div>
          </div>
        </div>

        {linkFeedback && (
          <div
            role="alert"
            className={`p-3 rounded-xl border flex items-start space-x-2 ${
              linkFeedback.type === 'success'
                ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                : linkFeedback.type === 'info'
                ? 'bg-indigo-950/50 border-indigo-500/40 text-indigo-200'
                : 'bg-rose-950/50 border-rose-500/40 text-rose-200'
            }`}
          >
            {linkFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0 mt-0.5" />
            ) : linkFeedback.type === 'info' ? (
              <Info className="w-4 h-4 text-indigo-400 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{linkFeedback.message}</span>
          </div>
        )}

        {microsoftAuthEnabled && !hasMicrosoft && (
          <div className="space-y-2.5 pt-1">
            <p className="text-[11px] leading-relaxed text-slate-400">
              Link your official Microsoft 365 MARA account to this UID so all existing institution memberships and roles remain intact without automatically merging accounts.
            </p>
            <button
              type="button"
              onClick={linkMicrosoftAccount}
              disabled={isLinkingMicrosoft}
              className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-2.5 px-4 rounded-xl flex items-center justify-center space-x-2 cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>{isLinkingMicrosoft ? 'Linking Microsoft 365...' : 'Link Microsoft 365'}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
