import React from 'react';
import { Clock, LogOut, ShieldAlert } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export const PendingAccessView: React.FC = () => {
  const { user, signOutUser, invitationClaimError } = useAuth();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-slate-900 border border-slate-800 rounded-3xl p-7 shadow-2xl space-y-5">
        <div className="flex items-center space-x-3">
          <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400">
            <Clock className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">Menunggu Jemputan Institusi</h2>
            <p className="text-xs text-slate-400">Log masuk Google berjaya, namun akaun anda belum didaftarkan ke mana-mana institusi.</p>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5 text-xs">
          <div className="flex justify-between items-center">
            <span className="text-slate-400">Emel Google Disahkan:</span>
            <span className="text-white font-semibold">{user?.email}</span>
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-slate-800/60 border border-slate-700/60 text-xs text-slate-300 flex items-start space-x-2">
          <ShieldAlert className="w-4 h-4 text-indigo-400 flex-shrink-0 mt-0.5" />
          <p className="leading-relaxed">
            Log masuk tidak memberikan peranan secara automatik. Berikan emel Google di atas kepada admin institusi supaya mereka boleh menjemput anda. Selepas jemputan dibuat, akses akan dipautkan kepada akaun ini secara automatik—UID tidak perlu disalin.
          </p>
        </div>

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
