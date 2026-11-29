import React, { useEffect, useState } from 'react';
import { QrCode, ShieldCheck, Users, UserPlus, CheckCircle2, Ban } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useInstitution } from '../contexts/InstitutionContext';
import { attendanceEngine } from '../services/attendanceEngine';
import { InstitutionInvitation, InstitutionMember, InstitutionRole } from '../types';
import { formatDisplayName } from '../utils/staffUtils';

export const InstitutionSettingsView: React.FC = () => {
  const { user, isPlatformOwner } = useAuth();
  const {
    activeInstitutionId,
    activeInstitution,
    activeSettings,
    isInstitutionAdmin,
    assignInstitutionMember,
    listInstitutionInvitations,
    cancelInstitutionInvitation,
    revokeInstitutionMember,
    updateInstitutionSettings
  } = useInstitution();

  const [members, setMembers] = useState<InstitutionMember[]>([]);
  const [invitations, setInvitations] = useState<InstitutionInvitation[]>([]);

  const [settingsForm, setSettingsForm] = useState({
    qrPrefix: 'STAFF',
    allowManualOverride: true
  });

  const [memberForm, setMemberForm] = useState({
    email: '',
    displayName: '',
    role: 'OPERATOR' as InstitutionRole
  });

  const [notice, setNotice] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberBusy, setMemberBusy] = useState(false);

  useEffect(() => {
    if (activeSettings) {
      setSettingsForm({
        qrPrefix: activeSettings.qrPrefix || 'STAFF',
        allowManualOverride: activeSettings.allowManualOverride
      });
    }
  }, [activeSettings]);

  useEffect(() => {
    if (!activeInstitutionId || (!isInstitutionAdmin && !isPlatformOwner)) {
      setMembers([]);
      setInvitations([]);
      return;
    }

    setMemberError(null);
    const unsubMembers = attendanceEngine.subscribeMembers(
      activeInstitutionId,
      (nextMembers) => {
        setMembers(nextMembers);
      },
      (error) => {
        setMemberError(
          error instanceof Error
            ? `Gagal memuatkan senarai ahli institusi: ${error.message}`
            : 'Gagal memuatkan senarai ahli institusi.'
        );
      }
    );
    let isCurrentInstitution = true;
    setInvitations([]);
    listInstitutionInvitations(activeInstitutionId)
      .then((nextInvitations) => {
        if (isCurrentInstitution) setInvitations(nextInvitations);
      })
      .catch((error) => {
        if (isCurrentInstitution) {
          setMemberError(error instanceof Error ? error.message : 'Gagal memuatkan jemputan.');
        }
      });
    return () => {
      isCurrentInstitution = false;
      unsubMembers();
    };
  }, [activeInstitutionId, isInstitutionAdmin, isPlatformOwner, listInstitutionInvitations]);

  if (!activeInstitutionId || !activeInstitution) {
    return (
      <div className="p-6 bg-slate-900 border border-slate-800 rounded-2xl text-xs text-slate-400">
        Tiada institusi aktif dipilih.
      </div>
    );
  }

  if (!isInstitutionAdmin && !isPlatformOwner) {
    return (
      <div className="p-6 bg-rose-950/40 border border-rose-500/40 rounded-2xl text-xs text-rose-200">
        Hanya Pentadbir Institusi (`INSTITUTION_ADMIN`) boleh mengubah tetapan dan pengurusan ahli institusi.
      </div>
    );
  }

  const normalizedPrefixPreview = settingsForm.qrPrefix.trim().toUpperCase() || 'STAFF';

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrefix = settingsForm.qrPrefix.trim().toUpperCase();
    if (!cleanPrefix || cleanPrefix.length > 32) {
      setSettingsError('Awalan QR Staf diperlukan (1 hingga 32 aksara).');
      setNotice(null);
      return;
    }

    setSettingsSaving(true);
    setSettingsError(null);
    setNotice(null);
    try {
      await updateInstitutionSettings({
        qrPrefix: cleanPrefix,
        allowManualOverride: settingsForm.allowManualOverride
      });
      setSettingsForm((prev) => ({ ...prev, qrPrefix: cleanPrefix }));
      setNotice('Tetapan institusi berjaya disimpan.');
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Gagal menyimpan tetapan institusi.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberBusy(true);
    setMemberError(null);
    try {
      const result = await assignInstitutionMember({
        institutionId: activeInstitutionId,
        ...memberForm
      });
      setMemberForm({ email: '', displayName: '', role: 'OPERATOR' });
      if (result.status === 'ACTIVE') {
        setNotice(`${result.email} kini ahli aktif dengan peranan ${result.role}.`);
      } else {
        setNotice(`Jemputan untuk ${result.email} disimpan. Minta penerima log masuk dengan Microsoft 365 atau Google untuk mengaktifkan akses.`);
      }
      await listInstitutionInvitations(activeInstitutionId).then(setInvitations).catch(() => {});
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : 'Jemputan ahli tidak dapat diproses.');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleCancelInvitation = async (invitationId: string) => {
    setMemberError(null);
    try {
      await cancelInstitutionInvitation(activeInstitutionId, invitationId);
      setInvitations((current) => current.filter((invitation) => invitation.id !== invitationId));
      setNotice('Jemputan berjaya dibatalkan.');
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : 'Jemputan tidak dapat dibatalkan.');
    }
  };

  const activeMembers = members.filter((m) => m.status === 'ACTIVE');
  const inactiveMembers = members.filter((m) => m.status !== 'ACTIVE');

  return (
    <div id="institution-settings-view" className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Tetapan Institusi</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Urus tetapan asas operasi institusi anda.
          </p>
        </div>
        <div className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-indigo-950/60 border border-indigo-500/30 text-xs">
          <span className="font-mono font-bold text-indigo-300">{activeInstitution.code}</span>
          <span className="text-slate-400 mx-1.5">•</span>
          <span className="font-semibold text-white">{activeInstitution.name}</span>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {settingsError && (
        <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3.5 text-xs text-rose-200">
          {settingsError}
        </p>
      )}
      {memberError && (
        <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3.5 text-xs text-rose-200">
          {memberError}
        </p>
      )}

      {/* Simplified Institution Settings Form: 2 Core Sections */}
      <form
        id="institution-settings-form"
        onSubmit={handleSaveSettings}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5 text-xs shadow-lg"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Section 1: Identiti QR Staf */}
          <section className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center space-x-2">
              <QrCode className="w-4 h-4 text-indigo-400" />
              <span>Identiti QR Staf</span>
            </h3>

            <div>
              <label htmlFor="institution-qr-prefix-input" className="block text-slate-300 font-semibold mb-1.5">
                Awalan Kod QR Staf
              </label>
              <input
                id="institution-qr-prefix-input"
                type="text"
                required
                maxLength={32}
                placeholder="e.g. KPMBP"
                value={settingsForm.qrPrefix}
                onChange={(e) => setSettingsForm({ ...settingsForm, qrPrefix: e.target.value.toUpperCase() })}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/20 flex items-center justify-between gap-2">
              <span className="text-slate-400">Contoh ID QR:</span>
              <code className="font-mono font-bold text-indigo-300 text-xs">
                {normalizedPrefixPreview}|ST001
              </code>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              Kad QR yang telah dicetak sebelum ini kekal serasi dan masih boleh diimbas walaupun awalan ditukar.
            </p>
          </section>

          {/* Section 2: Polisi Kehadiran */}
          <section className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Polisi Kehadiran</span>
              </h3>

              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <label
                    htmlFor="institution-manual-override-toggle"
                    className="font-semibold text-white block cursor-pointer"
                  >
                    Benarkan Rekod Kehadiran Manual
                  </label>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Pentadbir Institusi boleh merekod kehadiran secara manual tanpa mengimbas QR. Pengguna <code className="font-mono text-slate-300">OPERATOR</code> biasa kekal hanya boleh mengimbas melalui kamera, dan semua tindakan manual direkodkan.
                  </p>
                </div>

                <button
                  id="institution-manual-override-toggle"
                  type="button"
                  role="switch"
                  aria-checked={settingsForm.allowManualOverride}
                  onClick={() =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      allowManualOverride: !prev.allowManualOverride
                    }))
                  }
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    settingsForm.allowManualOverride
                      ? 'bg-emerald-600 border-emerald-500'
                      : 'bg-slate-700 border-slate-600'
                  }`}
                >
                  <span className="sr-only">Benarkan Rekod Kehadiran Manual</span>
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      settingsForm.allowManualOverride ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-400">
              Status semasa:{' '}
              <span className={settingsForm.allowManualOverride ? 'text-emerald-400 font-semibold' : 'text-slate-300 font-semibold'}>
                {settingsForm.allowManualOverride ? 'Aktif untuk Pentadbir Institusi' : 'Dimatikan (Imbasan QR sahaja)'}
              </span>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            Tetapan ini hanya terpakai untuk institusi aktif: <strong className="text-slate-200">{activeInstitution.name}</strong>.
          </p>
          <button
            id="institution-save-settings-btn"
            type="submit"
            disabled={settingsSaving}
            className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold px-5 py-2.5 rounded-xl cursor-pointer transition-colors self-start sm:self-auto"
          >
            {settingsSaving ? 'Menyimpan...' : 'Simpan Tetapan'}
          </button>
        </div>
      </form>

      {/* Members Management (Operator / Viewer access follows the appointed person) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 text-xs shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center space-x-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>Ahli & Peranan Institusi ({members.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Pengendali (`OPERATOR`) mengimbas menggunakan telefon pintar masing-masing melalui akaun yang aktif.
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleAddMember} className="space-y-2.5 p-3.5 bg-slate-800/50 rounded-xl border border-slate-700/60 self-start">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="sr-only" htmlFor="institution-member-email">Emel Akaun (Microsoft 365 / Google) *</label>
              <input
                id="institution-member-email"
                type="email"
                required
                placeholder="nama@mara.gov.my"
                value={memberForm.email}
                onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              />
              <select
                value={memberForm.role}
                onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value as InstitutionRole })}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              >
                <option value="OPERATOR">OPERATOR</option>
                <option value="VIEWER">VIEWER</option>
              </select>
            </div>
            <div>
              <input
                type="text"
                placeholder="Nama paparan (pilihan)"
                value={memberForm.displayName}
                onChange={(e) => setMemberForm({ ...memberForm, displayName: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              />
            </div>
            <p className="text-[10px] leading-relaxed text-slate-400">
              UID dipadankan secara automatik apabila pemilik emel log masuk dengan Microsoft 365 atau Google. Pelantikan <code className="font-mono text-amber-300">INSTITUTION_ADMIN</code> dikawal dan hanya boleh dibuat oleh Platform Owner.
            </p>
            <button
              type="submit"
              disabled={memberBusy}
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2 rounded-lg flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{memberBusy ? 'Memproses...' : 'Jemput / Tetapkan Peranan'}</span>
            </button>
          </form>

          <div className="space-y-3">
            {invitations.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-bold text-amber-200">Jemputan Menunggu ({invitations.length})</h4>
                {invitations.map((invitation) => (
                  <div key={invitation.id} className="p-2.5 rounded-xl bg-amber-950/20 border border-amber-500/20 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{invitation.displayName}</div>
                      <div className="text-[10px] text-slate-400 truncate">{invitation.email}</div>
                      <div className="text-[10px] font-mono text-amber-200">{invitation.role}</div>
                    </div>
                    {(invitation.role !== 'INSTITUTION_ADMIN' || isPlatformOwner) && (
                      <button
                        type="button"
                        onClick={() => void handleCancelInvitation(invitation.id)}
                        className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg cursor-pointer"
                        title="Batalkan jemputan"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 max-h-72 overflow-y-auto">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-emerald-300">Ahli Aktif ({activeMembers.length})</h4>
              </div>
              {activeMembers.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-slate-400 text-[11px]">
                  Belum ada ahli aktif dalam institusi ini.
                </div>
              ) : (
                activeMembers.map((m) => (
                  <div key={m.uid} className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center justify-between gap-2">
                    <div className="overflow-hidden min-w-0">
                      <div className="font-bold text-white truncate">{formatDisplayName(m.displayName)}</div>
                      <div className="text-[10px] text-slate-400 truncate">{m.email}</div>
                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-mono font-semibold text-indigo-300">{m.role}</span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/30">
                          AKTIF
                        </span>
                      </div>
                    </div>
                    {m.uid !== user?.uid && (m.role !== 'INSTITUTION_ADMIN' || isPlatformOwner) && (
                      <button
                        onClick={() => revokeInstitutionMember(activeInstitutionId, m.uid)}
                        className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg cursor-pointer"
                        title="Tarik balik akses"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            {inactiveMembers.length > 0 && (
              <div className="space-y-2 max-h-40 overflow-y-auto pt-1 border-t border-slate-800">
                <h4 className="font-bold text-slate-400">Akses Ditarik Balik ({inactiveMembers.length})</h4>
                {inactiveMembers.map((m) => (
                  <div key={m.uid} className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2 opacity-75">
                    <div className="overflow-hidden min-w-0">
                      <div className="font-semibold text-slate-300 truncate">{formatDisplayName(m.displayName)}</div>
                      <div className="text-[10px] text-slate-500 truncate">{m.email}</div>
                      <div className="text-[10px] font-mono text-rose-300">{m.role} • {m.status}</div>
                    </div>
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
