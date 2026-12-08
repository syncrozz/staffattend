import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  changePsadPin,
  completePsadEmailActivation,
  getCurrentPsadSession,
  isPsadEmailVerificationLink,
  loginWithPsadPin,
  sendPsadEmailVerificationLink,
  signOutPsadStaff,
  type PsadSessionState
} from '../services/psadAuth';

type PortalMode = 'activate' | 'login';
type PortalSession = PsadSessionState | null;

const panelClass = 'rounded-2xl border border-slate-800 bg-slate-900/90 p-5 shadow-xl';
const inputClass = 'mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400';

function getErrorMessage(error: unknown, fallback: string): string {
  const code = typeof error === 'object' && error !== null && 'code' in error
    ? String((error as { code?: unknown }).code)
    : '';
  if (code === 'functions/unauthenticated' || code === 'functions/permission-denied') {
    return 'Maklumat tidak sah, sesi tamat atau cubaan sementara disekat. Semak maklumat dan cuba lagi kemudian.';
  }
  if (code === 'auth/expired-action-code' || code === 'auth/invalid-action-code') {
    return 'Pautan pengesahan telah tamat tempoh atau sudah digunakan. Minta pautan baharu.';
  }
  return fallback;
}

export function StaffPsadPortalView() {
  const [mode, setMode] = useState<PortalMode>('login');
  const [institutionId, setInstitutionId] = useState('');
  const [email, setEmail] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [session, setSession] = useState<PortalSession>(null);
  const [emailLinkOpen, setEmailLinkOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const activationHandled = useRef(false);

  useEffect(() => {
    const linkOpen = isPsadEmailVerificationLink();
    setEmailLinkOpen(linkOpen);
    if (linkOpen) {
      setMode('activate');
      setInstitutionId(window.sessionStorage.getItem('staffattend.psad.activation-institution') || '');
      setEmail(window.sessionStorage.getItem('staffattend.psad.activation-email') || '');
    }
    getCurrentPsadSession().then((currentSession) => {
      if (currentSession) setSession(currentSession);
    }).catch(() => setSession(null));
  }, []);

  async function handleSendVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await sendPsadEmailVerificationLink(institutionId, email);
      setNotice('Jika emel itu berdaftar untuk institusi ini, pautan pengesahan Firebase akan dihantar. Pautan hanya boleh digunakan sekali dan akan luput.');
    } catch (sendError) {
      setError(getErrorMessage(sendError, 'Pautan pengesahan tidak dapat dihantar. Semak input dan cuba lagi.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteVerification(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (activationHandled.current) return;
    activationHandled.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await completePsadEmailActivation(institutionId, email);
      setEmailLinkOpen(false);
      setMode('login');
      setNotice('Emel institusi disahkan. Log masuk menggunakan PIN awal 1234 dan tukar PIN apabila diminta.');
      window.history.replaceState({}, document.title, '/staff-psad');
    } catch (activationError) {
      activationHandled.current = false;
      setError(getErrorMessage(activationError, 'Pengesahan tidak berjaya. Pautan mungkin tamat tempoh atau sudah digunakan.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const authenticated = await loginWithPsadPin(institutionId, email, loginPin);
      setSession(authenticated);
      setLoginPin('');
      setCurrentPin('');
      setNotice(authenticated.mustChangePin ? '' : 'Log masuk berjaya.');
    } catch (loginError) {
      setError(getErrorMessage(loginError, 'Emel institusi atau PIN tidak sah. Jika akaun baharu, sahkan emel dahulu.'));
    } finally {
      setBusy(false);
    }
  }

  async function handlePinChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (newPin !== confirmPin) {
      setError('Pengesahan PIN baharu tidak sepadan.');
      return;
    }
    setBusy(true);
    try {
      const updated = await changePsadPin(currentPin, newPin);
      setSession(updated);
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
      setNotice('PIN berjaya ditukar. Sesi PSAD anda telah dikemas kini.');
    } catch (pinError) {
      setError(getErrorMessage(pinError, 'PIN tidak dapat dikemas kini. Semak PIN semasa dan cuba lagi.'));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setBusy(true);
    try {
      await signOutPsadStaff();
      setSession(null);
      setNotice('Anda telah log keluar.');
      setError('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 px-4 py-10 text-slate-100">
      <section className="mx-auto max-w-lg space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">StaffAttend · PSAD</p>
          <h1 className="text-2xl font-bold">Portal Staf</h1>
          <p className="text-sm text-slate-400">Gunakan emel institusi berdaftar. Rekod attendance dan declaration tidak diakses terus oleh portal ini.</p>
        </header>

        {error && <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/50 p-3 text-sm text-rose-200">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-emerald-800 bg-emerald-950/40 p-3 text-sm text-emerald-200">{notice}</p>}

        {session?.mustChangePin ? (
          <form className={`${panelClass} space-y-4`} onSubmit={handlePinChange}>
            <div>
              <h2 className="text-lg font-semibold">Tukar PIN pertama</h2>
              <p className="mt-1 text-sm text-slate-400">PIN 1234 hanya untuk aktivasi. Tetapkan PIN baharu sebelum meneruskan.</p>
            </div>
            <label className="block text-sm">PIN semasa
              <input className={inputClass} type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} pattern="[0-9]{4}" value={currentPin} onChange={(event) => setCurrentPin(event.target.value)} required />
            </label>
            <label className="block text-sm">PIN baharu
              <input className={inputClass} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} pattern="[0-9]{4}" value={newPin} onChange={(event) => setNewPin(event.target.value)} required />
            </label>
            <label className="block text-sm">Sahkan PIN baharu
              <input className={inputClass} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4} pattern="[0-9]{4}" value={confirmPin} onChange={(event) => setConfirmPin(event.target.value)} required />
            </label>
            <button className="w-full rounded-lg bg-indigo-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} type="submit">
              {busy ? 'Mengemas kini…' : 'Simpan PIN baharu'}
            </button>
          </form>
        ) : session ? (
          <section className={`${panelClass} space-y-4`}>
            <div>
              <h2 className="text-lg font-semibold">Sesi staf disahkan</h2>
              <p className="mt-1 text-sm text-slate-400">Sesi PSAD aktif. Fungsi declaration akan tersedia dalam fasa seterusnya.</p>
            </div>
            <p className="text-xs text-slate-500">Versi kelayakan: {session.credentialVersion}</p>
            <button className="rounded-lg border border-slate-700 px-4 py-2 text-sm hover:bg-slate-800 disabled:opacity-50" onClick={handleSignOut} disabled={busy} type="button">Log keluar</button>
          </section>
        ) : emailLinkOpen ? (
          <form className={`${panelClass} space-y-4`} onSubmit={handleCompleteVerification}>
            <div>
              <h2 className="text-lg font-semibold">Sahkan emel institusi</h2>
              <p className="mt-1 text-sm text-slate-400">Masukkan emel dan ID institusi yang digunakan untuk meminta pautan ini.</p>
            </div>
            <label className="block text-sm">ID institusi
              <input className={inputClass} autoComplete="organization" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)} required />
            </label>
            <label className="block text-sm">Emel institusi
              <input className={inputClass} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </label>
            <button className="w-full rounded-lg bg-indigo-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} type="submit">
              {busy ? 'Mengesahkan…' : 'Sahkan dan aktifkan'}
            </button>
          </form>
        ) : (
          <>
            <div className="grid grid-cols-2 rounded-xl border border-slate-800 bg-slate-900 p-1">
              <button type="button" onClick={() => { setMode('login'); setError(''); }} className={`rounded-lg px-3 py-2 text-sm ${mode === 'login' ? 'bg-indigo-500 text-white' : 'text-slate-400'}`}>Log masuk PIN</button>
              <button type="button" onClick={() => { setMode('activate'); setError(''); }} className={`rounded-lg px-3 py-2 text-sm ${mode === 'activate' ? 'bg-indigo-500 text-white' : 'text-slate-400'}`}>Aktivasi emel</button>
            </div>

            {mode === 'activate' ? (
              <form className={`${panelClass} space-y-4`} onSubmit={handleSendVerification}>
                <div>
                  <h2 className="text-lg font-semibold">Aktifkan akaun staf</h2>
                  <p className="mt-1 text-sm text-slate-400">Pautan dihantar melalui Firebase ke emel berdaftar. Respons tidak mendedahkan sama ada emel wujud.</p>
                </div>
                <label className="block text-sm">ID institusi
                  <input className={inputClass} autoComplete="organization" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)} required />
                </label>
                <label className="block text-sm">Emel institusi berdaftar
                  <input className={inputClass} type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />
                </label>
                <button className="w-full rounded-lg bg-indigo-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} type="submit">
                  {busy ? 'Menghantar…' : 'Hantar pautan pengesahan'}
                </button>
              </form>
            ) : (
              <form className={`${panelClass} space-y-4`} onSubmit={handleLogin}>
                <div>
                  <h2 className="text-lg font-semibold">Log masuk staf</h2>
                  <p className="mt-1 text-sm text-slate-400">ID institusi, emel berdaftar dan PIN empat digit diperlukan.</p>
                </div>
                <label className="block text-sm">ID institusi
                  <input className={inputClass} autoComplete="organization" value={institutionId} onChange={(event) => setInstitutionId(event.target.value)} required />
                </label>
                <label className="block text-sm">Emel institusi
                  <input className={inputClass} type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} required />
                </label>
                <label className="block text-sm">PIN
                  <input className={inputClass} type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} pattern="[0-9]{4}" value={loginPin} onChange={(event) => setLoginPin(event.target.value)} required />
                </label>
                <button className="w-full rounded-lg bg-indigo-500 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} type="submit">
                  {busy ? 'Mengesahkan…' : 'Log masuk'}
                </button>
              </form>
            )}
          </>
        )}
      </section>
    </main>
  );
}
