import { useEffect, useState } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../services/firebase';

interface PublicParticipant {
  name: string;
  department: string;
  attendanceStatus: 'PRESENT' | 'ABSENT' | 'EXCUSED';
  declarationStatus?: 'PENDING' | 'DECLARED';
}

interface PublicReport {
  sessionName: string;
  date?: string;
  participants: PublicParticipant[];
}

interface PublicReportResponse {
  available: boolean;
  report?: PublicReport;
}

const functions = getFunctions(app, 'asia-southeast1');

export function PublicSessionReportView({ slug }: { slug: string }) {
  const [state, setState] = useState<'loading' | 'available' | 'unavailable' | 'error'>('loading');
  const [report, setReport] = useState<PublicReport | null>(null);

  useEffect(() => {
    let active = true;
    const resolver = httpsCallable<{ slug: string }, PublicReportResponse>(functions, 'getPublicSessionReport');
    resolver({ slug }).then(({ data }) => {
      if (!active) return;
      if (data?.available === true && data.report && Array.isArray(data.report.participants)) {
        setReport(data.report);
        setState('available');
      } else {
        setState('unavailable');
      }
    }).catch(() => {
      if (active) setState('error');
    });
    return () => { active = false; };
  }, [slug]);

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 px-4 py-10">
      <section className="mx-auto max-w-4xl space-y-6">
        <header className="border-b border-slate-800 pb-5">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-300">StaffAttend</p>
          <h1 className="mt-2 text-2xl font-bold">Public Session Report</h1>
          <p className="mt-2 text-sm text-slate-400">Read-only attendance summary.</p>
        </header>
        {state === 'loading' && <p role="status" className="text-sm text-slate-300">Loading report…</p>}
        {state === 'unavailable' && <p role="status" className="rounded-xl border border-slate-800 bg-slate-900 p-5 text-sm text-slate-300">This report is unavailable.</p>}
        {state === 'error' && <p role="alert" className="rounded-xl border border-rose-900 bg-rose-950/40 p-5 text-sm text-rose-200">The report could not be loaded. Please try again later.</p>}
        {state === 'available' && report && (
          <>
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h2 className="text-lg font-semibold">{report.sessionName}</h2>
              {report.date && <p className="mt-1 text-sm text-slate-400">{report.date}</p>}
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-800/70 text-xs uppercase text-slate-300">
                  <tr><th className="px-4 py-3">Staff name</th><th className="px-4 py-3">Department</th><th className="px-4 py-3">Attendance</th><th className="px-4 py-3">Declaration</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {report.participants.map((participant, index) => (
                    <tr key={`${participant.name}-${index}`}>
                      <td className="px-4 py-3">{participant.name}</td>
                      <td className="px-4 py-3 text-slate-300">{participant.department}</td>
                      <td className="px-4 py-3">{participant.attendanceStatus}</td>
                      <td className="px-4 py-3 text-slate-300">{participant.declarationStatus || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-500">This link grants access to this report. Please share it responsibly.</p>
          </>
        )}
      </section>
    </main>
  );
}
