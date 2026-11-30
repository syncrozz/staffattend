import React, { useCallback, useEffect, useState } from 'react';
import {
  Building2,
  Plus,
  ShieldCheck,
  UserPlus,
  CheckCircle2,
  Ban,
  ArrowRight,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  X
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useInstitution } from '../contexts/InstitutionContext';
import { AppointmentStatus, InstitutionAdminAppointment, InstitutionRole } from '../types';

interface PlatformAdminViewProps {
  onEnterInstitutionDashboard: () => void;
}

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ms-MY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export const PlatformAdminView: React.FC<PlatformAdminViewProps> = ({
  onEnterInstitutionDashboard
}) => {
  const { platformOwner, isPlatformOwner } = useAuth();
  const {
    allInstitutions,
    activeInstitutionId,
    selectInstitution,
    createInstitution,
    toggleInstitutionStatus,
    assignInstitutionMember,
    appointInstitutionAdmin,
    listInstitutionAdminAppointments,
    revokeInstitutionAdminAppointment
  } = useInstitution();

  const [instForm, setInstForm] = useState({
    name: '',
    code: ''
  });
  const [adminForm, setAdminForm] = useState({
    institutionId: activeInstitutionId || '',
    email: '',
    displayName: ''
  });
  const [memberForm, setMemberForm] = useState({
    institutionId: activeInstitutionId || '',
    email: '',
    displayName: '',
    role: 'OPERATOR' as InstitutionRole
  });
  const [appointments, setAppointments] = useState<InstitutionAdminAppointment[]>([]);
  const [appointmentsLoading, setAppointmentsLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | AppointmentStatus>('ALL');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [pendingStatusToggle, setPendingStatusToggle] = useState<{
    id: string;
    name: string;
    code: string;
    nextStatus: 'ACTIVE' | 'SUSPENDED';
  } | null>(null);
  const [statusToggleBusy, setStatusToggleBusy] = useState(false);

  const refreshAppointments = useCallback(async () => {
    if (!isPlatformOwner || !platformOwner) return;
    setAppointmentsLoading(true);
    try {
      const list = await listInstitutionAdminAppointments();
      setAppointments(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuatkan rekod pelantikan Institution Admin.');
    } finally {
      setAppointmentsLoading(false);
    }
  }, [isPlatformOwner, platformOwner, listInstitutionAdminAppointments]);

  useEffect(() => {
    void refreshAppointments();
  }, [refreshAppointments]);

  useEffect(() => {
    if (!pendingStatusToggle) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !statusToggleBusy) {
        setPendingStatusToggle(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingStatusToggle, statusToggleBusy]);

  const handleConfirmInstitutionStatusToggle = async () => {
    if (!pendingStatusToggle || statusToggleBusy) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setStatusToggleBusy(true);
    try {
      await toggleInstitutionStatus(pendingStatusToggle.id, pendingStatusToggle.nextStatus);
      setStatusMsg(
        pendingStatusToggle.nextStatus === 'SUSPENDED'
          ? `Institusi "${pendingStatusToggle.name}" (${pendingStatusToggle.code}) telah digantung.`
          : `Institusi "${pendingStatusToggle.name}" (${pendingStatusToggle.code}) telah diaktifkan semula.`
      );
      setPendingStatusToggle(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengemas kini status institusi.');
      setPendingStatusToggle(null);
    } finally {
      setStatusToggleBusy(false);
    }
  };

  if (!isPlatformOwner || !platformOwner) {
    return (
      <div className="p-6 bg-rose-950/40 border border-rose-500/40 rounded-2xl text-xs text-rose-200">
        Akses ditolak: Hanya Platform Owner yang disahkan oleh Firestore boleh mengakses konsol ini.
      </div>
    );
  }

  const handleCreateInstitution = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const id = await createInstitution(instForm);
      setStatusMsg(`Institusi "${instForm.name}" (${id}) berjaya diwujudkan.`);
      setInstForm({ name: '', code: '' });
      setAdminForm((prev) => ({ ...prev, institutionId: id }));
      setMemberForm((prev) => ({ ...prev, institutionId: id }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mencipta institusi.');
    } finally {
      setBusy(false);
    }
  };

  const handleAppointAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const targetInstId = adminForm.institutionId || activeInstitutionId || allInstitutions[0]?.id;
    if (!targetInstId) {
      setErrorMsg('Sila pilih institusi sasaran terlebih dahulu.');
      return;
    }
    setBusy(true);
    try {
      const result = await appointInstitutionAdmin({
        institutionId: targetInstId,
        email: adminForm.email,
        displayName: adminForm.displayName
      });
      setStatusMsg(
        result.status === 'ACTIVE'
          ? `Pelantikan Institution Admin untuk ${result.email} di ${targetInstId} diaktifkan serta-merta untuk UID Google yang disahkan (${result.acceptedUid}).`
          : `Pelantikan Institution Admin untuk ${result.email} di ${targetInstId} disimpan (PENDING). Penerima wajib log masuk menggunakan akaun Google beremel tersebut untuk mengaktifkan akses.`
      );
      setAdminForm((prev) => ({ ...prev, email: '', displayName: '' }));
      await refreshAppointments();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal melantik Institution Admin.');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAppointment = async (appointment: InstitutionAdminAppointment) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setRevokingId(appointment.id);
    try {
      const result = await revokeInstitutionAdminAppointment(appointment.institutionId, appointment.id);
      setStatusMsg(
        result.revokedUid
          ? `Pelantikan Institution Admin untuk ${appointment.email} telah dibatalkan dan akses UID ${result.revokedUid} ditarik balik.`
          : `Pelantikan menunggu untuk ${appointment.email} telah dibatalkan.`
      );
      await refreshAppointments();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membatalkan pelantikan.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleAssignMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const targetInstId = memberForm.institutionId || activeInstitutionId || allInstitutions[0]?.id;
    if (!targetInstId) {
      setErrorMsg('Sila pilih institusi sasaran terlebih dahulu.');
      return;
    }
    setBusy(true);
    try {
      const result = await assignInstitutionMember({
        ...memberForm,
        institutionId: targetInstId
      });
      setStatusMsg(
        result.status === 'ACTIVE'
          ? `${result.email} kini ahli aktif (${result.role}) di ${targetInstId}.`
          : `Jemputan untuk ${result.email} (${result.role}) disimpan di ${targetInstId}. Minta penerima log masuk dengan Microsoft 365 atau Google untuk mengaktifkan akses.`
      );
      setMemberForm((prev) => ({ ...prev, email: '', displayName: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mendaftar ahli institusi.');
    } finally {
      setBusy(false);
    }
  };

  const filteredAppointments = appointments.filter(
    (item) => statusFilter === 'ALL' || item.status === statusFilter
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-slate-900 border border-indigo-500/30 rounded-2xl p-5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2">
            <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase">
              Platform Owner Console
            </span>
            <span className="text-xs text-emerald-400 font-mono">UID: {platformOwner.uid}</span>
          </div>
          <h2 className="text-xl font-bold">Pengurusan Platform & Multi-Institusi</h2>
          <p className="text-xs text-slate-400">
            Disahkan sebagai Platform Owner ({platformOwner.email}). Urus institusi, pelantikan rasmi Pentadbir Institusi (Google), dan akses operasi.
          </p>
        </div>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Owner-Appointed Institution Admin Section */}
      <div className="bg-slate-900 border border-amber-500/30 rounded-2xl p-5 space-y-5 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center space-x-2">
              <KeyRound className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold text-white">
                Pelantikan Pentadbir Institusi (Owner-Appointed Institution Admin)
              </h3>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              Hanya Platform Owner boleh melantik <code className="text-amber-300 font-mono">INSTITUTION_ADMIN</code>. Individu yang dilantik mesti log masuk melalui <strong>Google Authentication</strong> dengan emel yang disahkan untuk menuntut akses.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void refreshAppointments()}
            disabled={appointmentsLoading}
            className="self-start sm:self-auto px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl border border-slate-700 flex items-center space-x-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${appointmentsLoading ? 'animate-spin' : ''}`} />
            <span>Muat Semula</span>
          </button>
        </div>

        <form onSubmit={handleAppointAdmin} className="grid grid-cols-1 md:grid-cols-4 gap-3 p-4 rounded-xl bg-slate-950/60 border border-slate-800">
          <div>
            <label className="block text-slate-400 mb-1">Institusi *</label>
            <select
              required
              value={adminForm.institutionId || activeInstitutionId || ''}
              onChange={(e) => setAdminForm({ ...adminForm, institutionId: e.target.value })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
            >
              <option value="">Pilih institusi...</option>
              {allInstitutions
                .filter((inst) => inst.status === 'ACTIVE')
                .map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name} ({inst.code})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-400 mb-1" htmlFor="appoint-admin-email">
              Emel Google Admin Dilantik *
            </label>
            <input
              id="appoint-admin-email"
              type="email"
              required
              placeholder="pentadbir@gmail.com"
              value={adminForm.email}
              onChange={(e) => setAdminForm({ ...adminForm, email: e.target.value })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 mb-1">Nama Paparan (Pilihan)</label>
            <input
              type="text"
              placeholder="Nama penuh pentadbir"
              value={adminForm.displayName}
              onChange={(e) => setAdminForm({ ...adminForm, displayName: e.target.value })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div className="flex flex-col justify-end">
            <button
              type="submit"
              disabled={busy}
              className="w-full bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white font-bold py-2 px-3 rounded-xl cursor-pointer flex items-center justify-center space-x-1.5"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Lantik Admin (Google)</span>
            </button>
          </div>
        </form>

        <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/20 flex items-start space-x-2 text-[11px] text-amber-200/90">
          <ShieldAlert className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
          <span>
            Kawalan Ketat: Pentadbir Institusi sedia ada tidak dibenarkan melantik Pentadbir Institusi lain, dan akaun Microsoft 365 atau pengguna Google tanpa pelantikan tidak boleh menuntut peranan <code className="font-mono text-white">INSTITUTION_ADMIN</code>.
          </span>
        </div>

        {/* Appointment Directory / History */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-bold text-white">
              Rekod & Sejarah Pelantikan Pentadbir Institusi ({filteredAppointments.length})
            </h4>
            <div className="flex items-center space-x-1.5">
              {(['ALL', 'PENDING', 'ACCEPTED', 'REVOKED'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer border ${
                    statusFilter === status
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                  }`}
                >
                  {status}
                </button>
              ))}
            </div>
          </div>

          {filteredAppointments.length === 0 ? (
            <div className="p-6 text-center rounded-xl bg-slate-950/40 border border-slate-800 text-slate-500">
              {appointmentsLoading
                ? 'Sedang memuatkan rekod pelantikan...'
                : 'Tiada rekod pelantikan Institution Admin untuk penapis ini.'}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-left border-collapse min-w-[820px]">
                <thead>
                  <tr className="bg-slate-950/80 text-[10px] uppercase tracking-wider text-slate-400 border-b border-slate-800">
                    <th className="py-2.5 px-3">Emel & Nama</th>
                    <th className="py-2.5 px-3">Institusi</th>
                    <th className="py-2.5 px-3">Peranan</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3">Firebase UID Dituntut</th>
                    <th className="py-2.5 px-3">Tarikh Lantikan</th>
                    <th className="py-2.5 px-3">Status Pembatalan</th>
                    <th className="py-2.5 px-3 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredAppointments.map((appt) => {
                    const isRevoked = appt.status === 'REVOKED';
                    const isAccepted = appt.status === 'ACCEPTED';
                    return (
                      <tr key={appt.id} className="hover:bg-slate-800/30">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-white">{appt.email}</div>
                          <div className="text-[11px] text-slate-400">{appt.displayName}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-200">{appt.institutionName}</div>
                          <div className="text-[10px] font-mono text-indigo-300">{appt.institutionCode}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-slate-800 text-amber-300 border border-slate-700">
                            {appt.role}
                          </span>
                          <div className="text-[10px] text-slate-500 mt-0.5">Google Auth</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              isAccepted
                                ? 'bg-emerald-950 text-emerald-300 border-emerald-500/30'
                                : isRevoked
                                ? 'bg-rose-950 text-rose-300 border-rose-500/30'
                                : 'bg-amber-950 text-amber-300 border-amber-500/30'
                            }`}
                          >
                            {appt.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-300">
                          {appt.acceptedUid ? appt.acceptedUid : <span className="text-slate-500">Belum dituntut</span>}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-300">
                          <div>{formatDateTime(appt.createdAt)}</div>
                          {appt.acceptedAt && (
                            <div className="text-[10px] text-emerald-400">
                              Dituntut: {formatDateTime(appt.acceptedAt)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-[11px]">
                          {isRevoked ? (
                            <div className="text-rose-300">
                              <div>Dibatalkan</div>
                              <div className="text-[10px] text-slate-400">{formatDateTime(appt.revokedAt)}</div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Tidak dibatalkan</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {!isRevoked ? (
                            <button
                              type="button"
                              disabled={revokingId === appt.id}
                              onClick={() => void handleRevokeAppointment(appt)}
                              className="px-2.5 py-1 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 text-rose-300 border border-rose-500/30 rounded-lg text-[11px] font-semibold inline-flex items-center space-x-1 cursor-pointer"
                            >
                              <Ban className="w-3 h-3" />
                              <span>{revokingId === appt.id ? 'Membatalkan...' : 'Batal / Tarik Balik'}</span>
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-500">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Create Institution */}
        <form onSubmit={handleCreateInstitution} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-white flex items-center space-x-2">
            <Plus className="w-4 h-4 text-indigo-400" />
            <span>Wujudkan Institusi Baharu</span>
          </h3>
          <div>
            <label className="block text-slate-400 mb-1">Nama Institusi *</label>
            <input
              type="text"
              required
              placeholder="e.g. Kolej Profesional MARA Bandar Penawar"
              value={instForm.name}
              onChange={(e) => setInstForm({ ...instForm, name: e.target.value })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
            />
          </div>
          <div>
            <label className="block text-slate-400 mb-1">Kod Unik (A-Z / 0-9) *</label>
            <input
              type="text"
              required
              placeholder="e.g. KPMBP"
              value={instForm.code}
              onChange={(e) => setInstForm({ ...instForm, code: e.target.value.toUpperCase() })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono uppercase"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl cursor-pointer"
          >
            Cipta Institusi
          </button>
        </form>

        {/* Assign Operational Member (Operator / Viewer) */}
        <form onSubmit={handleAssignMember} className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
          <h3 className="text-sm font-bold text-white flex items-center space-x-2">
            <UserPlus className="w-4 h-4 text-emerald-400" />
            <span>Jemput Pengurus Jabatan / Staf Operasi</span>
          </h3>
          <div>
            <label className="block text-slate-400 mb-1">Institusi Sasaran *</label>
            <select
              value={memberForm.institutionId || activeInstitutionId || ''}
              onChange={(e) => setMemberForm({ ...memberForm, institutionId: e.target.value })}
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
            >
              <option value="">Pilih institusi...</option>
              {allInstitutions.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name} ({inst.code})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-400 mb-1">Emel Penerima (Microsoft 365 / Google) *</label>
              <input
                type="email"
                required
                placeholder="nama@mara.gov.my"
                value={memberForm.email}
                onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Peranan *</label>
              <select
                value={memberForm.role}
                onChange={(e) => setMemberForm({ ...memberForm, role: e.target.value as InstitutionRole })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
              >
                <option value="OPERATOR">OPERATOR</option>
              </select>
            </div>
          </div>
          <div>
            <div>
              <label className="block text-slate-400 mb-1">Nama Paparan (Pilihan)</label>
              <input
                type="text"
                placeholder="Nama penerima"
                value={memberForm.displayName}
                onChange={(e) => setMemberForm({ ...memberForm, displayName: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white"
              />
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Untuk peranan <code className="font-mono text-slate-200">OPERATOR</code>, penerima boleh mengesahkan akses melalui Microsoft 365 atau Google. Pelantikan <code className="font-mono text-indigo-300">DEPARTMENT_MANAGER</code> berserta jabatan seliaan diuruskan dalam <strong>Tetapan Institusi</strong>, manakala <code className="font-mono text-amber-300">INSTITUTION_ADMIN</code> dilantik melalui bahagian di atas.
          </p>
          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2.5 rounded-xl cursor-pointer"
          >
            Jemput / Tetapkan Peranan
          </button>
        </form>
      </div>

      {/* Institutions Directory */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center space-x-2">
          <Building2 className="w-4 h-4 text-indigo-400" />
          <span>Senarai Institusi Berdaftar ({allInstitutions.length})</span>
        </h3>

        {allInstitutions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            Tiada institusi dicipta lagi. Gunakan borang di atas untuk mewujudkan institusi pertama.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {allInstitutions.map((inst) => {
              const isSelected = inst.id === activeInstitutionId;
              return (
                <div
                  key={inst.id}
                  className={`p-4 rounded-xl border space-y-3 ${
                    isSelected ? 'bg-indigo-950/30 border-indigo-500/50' : 'bg-slate-800/50 border-slate-700/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-slate-800 text-indigo-300 border border-slate-700">
                      {inst.code}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        inst.status === 'ACTIVE'
                          ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/30'
                          : 'bg-rose-950 text-rose-400 border border-rose-500/30'
                      }`}
                    >
                      {inst.status}
                    </span>
                  </div>
                  <div>
                    <div className="font-bold text-sm text-white">{inst.name}</div>
                    <div className="text-[11px] text-slate-400 font-mono">ID: {inst.id}</div>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
                    <button
                      onClick={() => {
                        selectInstitution(inst.id);
                        onEnterInstitutionDashboard();
                      }}
                      className="flex-1 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold py-1.5 px-3 rounded-lg flex items-center justify-center space-x-1 cursor-pointer"
                    >
                      <span>Buka</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      id={`platform-toggle-inst-status-${inst.id}`}
                      onClick={() =>
                        setPendingStatusToggle({
                          id: inst.id,
                          name: inst.name,
                          code: inst.code,
                          nextStatus: inst.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE'
                        })
                      }
                      aria-label={inst.status === 'ACTIVE' ? `Gantung institusi ${inst.name}` : `Aktifkan semula institusi ${inst.name}`}
                      className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs cursor-pointer"
                      title={inst.status === 'ACTIVE' ? 'Gantung Institusi' : 'Aktifkan Semula'}
                    >
                      {inst.status === 'ACTIVE' ? (
                        <Ban className="w-3.5 h-3.5 text-rose-400" />
                      ) : (
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmInstitutionStatusModal
        pending={pendingStatusToggle}
        isBusy={statusToggleBusy}
        onCancel={() => {
          if (!statusToggleBusy) setPendingStatusToggle(null);
        }}
        onConfirm={() => {
          void handleConfirmInstitutionStatusToggle();
        }}
      />
    </div>
  );
};

export interface ConfirmInstitutionStatusModalProps {
  pending: {
    id: string;
    name: string;
    code: string;
    nextStatus: 'ACTIVE' | 'SUSPENDED';
  } | null;
  isBusy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const ConfirmInstitutionStatusModal: React.FC<ConfirmInstitutionStatusModalProps> = ({
  pending,
  isBusy,
  onCancel,
  onConfirm
}) => {
  if (!pending) return null;

  const isSuspending = pending.nextStatus === 'SUSPENDED';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="platform-inst-status-modal-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`p-2 rounded-xl border shrink-0 ${
                isSuspending
                  ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
                  : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
              }`}
            >
              {isSuspending ? <Ban className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
            </div>
            <div className="space-y-1">
              <h3 id="platform-inst-status-modal-title" className="text-base font-bold text-white">
                {isSuspending ? 'Gantung Institusi?' : 'Aktifkan Semula Institusi?'}
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                {isSuspending ? (
                  <>
                    Adakah anda pasti mahu menggantung <strong className="text-white">{pending.name}</strong>{' '}
                    (<span className="font-mono text-indigo-300">{pending.code}</span>)? Semua pentadbir, pengurus jabatan dan operator bagi institusi ini tidak akan dapat mengurus sesi atau merekod imbasan kehadiran sehingga diaktifkan semula.
                  </>
                ) : (
                  <>
                    Adakah anda pasti mahu mengaktifkan semula <strong className="text-white">{pending.name}</strong>{' '}
                    (<span className="font-mono text-indigo-300">{pending.code}</span>)? Akses operasi ahli aktif di institusi ini akan dipulihkan.
                  </>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            aria-label="Tutup dialog"
            className="p-1 text-slate-400 hover:text-white disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="pt-2 flex items-center justify-end gap-2">
          <button
            id="platform-cancel-inst-status-btn"
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-medium text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer"
          >
            Batal
          </button>
          <button
            id="platform-confirm-inst-status-btn"
            type="button"
            disabled={isBusy}
            onClick={onConfirm}
            className={`disabled:opacity-50 text-white font-semibold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer ${
              isSuspending ? 'bg-rose-600 hover:bg-rose-500' : 'bg-emerald-600 hover:bg-emerald-500'
            }`}
          >
            {isBusy
              ? 'Memproses...'
              : isSuspending
              ? 'Ya, Gantung Institusi'
              : 'Ya, Aktifkan Semula'}
          </button>
        </div>
      </div>
    </div>
  );
};
