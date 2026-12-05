import React from 'react';
import { 
  BookOpen, 
  CheckCircle2, 
  QrCode, 
  Layers, 
  Cpu, 
  Database, 
  Volume2, 
  ShieldCheck, 
  ArrowRight,
  Sparkles,
  HelpCircle,
  FileCode2,
  Workflow
} from 'lucide-react';

export const ConceptGuideView: React.FC = () => {
  return (
    <div id="concept-guide-container" className="max-w-5xl mx-auto space-y-8 pb-12">
      {/* Hero Title Card */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-indigo-500/30 rounded-2xl p-6 text-white shadow-xl space-y-3">
        <div className="flex items-center space-x-2">
          <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
            Architecture Concept Documentation
          </span>
          <span className="text-slate-400 text-xs font-mono">• Event-Based Attendance Engine</span>
        </div>

        <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          Concept Guide & System Design Philosophy
        </h2>

        <p className="text-slate-300 text-xs sm:text-sm leading-relaxed max-w-3xl">
          At its core, this system is an <strong className="text-indigo-300">event-based attendance platform</strong>. It is much more than a simple QR code scanner app.
        </p>

        <div className="p-4 rounded-xl bg-indigo-950/60 border border-indigo-500/30 text-indigo-200 text-xs font-medium flex items-center space-x-3">
          <Sparkles className="w-5 h-5 text-indigo-400 flex-shrink-0" />
          <span>
            <strong>Core Concept Formula:</strong> <code className="bg-black/40 px-2 py-0.5 rounded text-indigo-300">STAFF + PERMANENT QR + ACTIVE EVENT + VALIDATION = ATTENDANCE TRANSACTION</code>
          </span>
        </div>
      </div>

      {/* Grid of the 17 Core Principles */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Principle 1 & 2 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">01</span>
            <h3>The Problem We Solve</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Conventional systems generate a different QR code for every event. As a result, QR codes must be regenerated repeatedly, data gets mixed up, duplicate attendance is hard to prevent, and teams rely on manual spreadsheets.
          </p>
          <div className="bg-slate-800/60 p-3 rounded-xl border border-slate-700/60 text-[11px] text-slate-300 space-y-1 font-mono">
            <div>This System:</div>
            <div className="text-emerald-400">STAFF &rarr; Permanent QR &rarr; Scan &rarr; Active Event Check &rarr; Automated Attendance Record</div>
          </div>
        </div>

        {/* Principle 3 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">02</span>
            <h3>Staff QR Is a Permanent Identity</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            The QR code only contains the staff identity (e.g., <code className="text-indigo-400 font-mono">STAFF|ST001</code>). It does not store EventID, Date, Time, or Event Status. Each staff member keeps just one QR code for all programs throughout the year.
          </p>
          <div className="flex items-center space-x-2 text-[11px] text-emerald-400 bg-emerald-950/40 p-2.5 rounded-xl border border-emerald-500/30">
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
            <span>One permanent QR code works across Meetings, Courses, Programs, Briefings & Activities.</span>
          </div>
        </div>

        {/* Principle 4 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">03</span>
            <h3>Events Act as the &quot;Context Engine&quot;</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            When a QR code is scanned, the backend determines which event is currently <strong className="text-emerald-400">OPEN</strong>. Event lifecycle:
          </p>
          <div className="grid grid-cols-3 gap-2 text-center text-[10px] font-mono">
            <div className="p-2 rounded-lg bg-emerald-950 border border-emerald-500/40 text-emerald-300 font-bold">
              OPEN<br/><span className="text-[9px] font-sans font-normal">Recording scans</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-400">
              CLOSED<br/><span className="text-[9px] font-sans font-normal">Registration closed</span>
            </div>
            <div className="p-2 rounded-lg bg-slate-800/50 border border-slate-800 text-slate-500">
              ARCHIVED<br/><span className="text-[9px] font-sans font-normal">Historical archive</span>
            </div>
          </div>
        </div>

        {/* Principle 5 & 11 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">04</span>
            <h3>Scanner Is Not a Database (Thin Client)</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            The scanner is purely a lightweight client UI that reads the QR code, sends it to the backend API, and displays visual and audio feedback. It does not store the database directly.
          </p>
          <div className="p-2.5 bg-slate-800/80 rounded-xl border border-slate-700 text-[11px] text-slate-300 flex justify-between items-center font-mono">
            <span>Camera &rarr; QR Detect &rarr; API &rarr; Backend Validation</span>
          </div>
        </div>

        {/* Principle 6 & 7 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md md:col-span-2">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">05</span>
            <h3>Validation Flow (Scan Flow) & Duplicate Detection</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5 bg-slate-800/50 p-3.5 rounded-xl border border-slate-700">
              <div className="font-bold text-white mb-1">Backend Validation Steps:</div>
              <div className="text-slate-300 font-mono text-[11px] space-y-1">
                <div>1. Extract StaffID from QR</div>
                <div>2. Check Active Event (OPEN?)</div>
                <div>3. Verify Staff exists in Master Staff Directory</div>
                <div>4. Check for Duplicate (<code className="text-amber-400">StaffID + EventID</code>)</div>
                <div>5. Save Attendance Transaction</div>
              </div>
            </div>

            <div className="space-y-2 bg-slate-800/50 p-3.5 rounded-xl border border-slate-700">
              <div className="font-bold text-white mb-1">User Feedback Signals:</div>
              <div className="space-y-1 text-[11px]">
                <div className="text-emerald-400 font-bold">✓ ATTENDANCE RECORDED (Success Chime)</div>
                <div className="text-amber-400 font-bold">⚠ ALREADY RECORDED (Double Warning Beep)</div>
                <div className="text-rose-400 font-bold">✕ NO ACTIVE EVENT / INVALID QR (Error Buzzer)</div>
              </div>
            </div>
          </div>
        </div>

        {/* Principle 14 */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 shadow-md md:col-span-2">
          <div className="flex items-center space-x-2 text-indigo-400 font-bold text-sm">
            <span className="p-1.5 bg-indigo-500/10 rounded-lg">06</span>
            <h3>Philosophy: &quot;Operators Shouldn&apos;t Have to Think About the System&quot;</h3>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            On-duty Operators only need to follow 5 simple steps without worrying about databases, queries, or spreadsheets:
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs font-semibold">
            <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white">1. Open Event</div>
            <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white">2. Open Scanner</div>
            <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white">3. Scan QR</div>
            <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white">4. View Result</div>
            <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 text-white">5. Close Event</div>
          </div>
        </div>
      </div>
    </div>
  );
};
