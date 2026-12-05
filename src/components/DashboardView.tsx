import React, { useState } from 'react';
import {
  Calendar,
  QrCode,
  Clock,
  Zap,
  ArrowRight,
  Building2,
  FileText,
  CheckCircle2,
  Play,
  ChevronDown,
  ChevronUp,
  X
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { EventItem, Staff, AttendanceRecord, ScanResult } from '../types';
import { formatDisplayName } from '../utils/staffUtils';
import { formatShortDisplayDate, resolveEventDate } from '../utils/eventDate';
import { getLastClosedEvent } from '../utils/eventContext';

interface DashboardViewProps {
  activeEvent: EventItem | null;
  events: EventItem[];
  recentlyClosedEventId?: string | null;
  staffList: Staff[];
  attendanceRecords: AttendanceRecord[];
  institutionTimezone?: string;
  isInstitutionAdmin: boolean;
  canCloseActiveEvent?: boolean;
  canScan: boolean;
  onOpenScanner: () => void;
  onGoToEvents: () => void;
  onGoToStaff: () => void;
  onOpenEventReport: (eventId: string) => void;
  onDismissRecentlyClosed?: () => void;
  onCloseActiveEvent: (eventId: string) => void;
  onQuickSimulateScan: (staffId: string) => Promise<ScanResult>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  activeEvent,
  events,
  recentlyClosedEventId,
  staffList,
  attendanceRecords,
  institutionTimezone,
  isInstitutionAdmin,
  canCloseActiveEvent,
  canScan,
  onOpenScanner,
  onGoToEvents,
  onGoToStaff,
  onOpenEventReport,
  onDismissRecentlyClosed,
  onCloseActiveEvent,
  onQuickSimulateScan
}) => {
  const [showSimulator, setShowSimulator] = useState(false);

  const activeEventRecords = activeEvent
    ? attendanceRecords.filter((r) => r.eventId === activeEvent.id)
    : [];

  const activeCount = activeEventRecords.length;
  const targetCount = activeEvent?.targetCount || staffList.length || 0;
  const attendancePercentage =
    targetCount > 0 ? Math.min(100, Math.round((activeCount / targetCount) * 100)) : 0;

  const recentlyClosedEvent = recentlyClosedEventId
    ? events.find((ev) => ev.id === recentlyClosedEventId && ev.status === 'CLOSED') || null
    : null;
  const lastClosedEvent = getLastClosedEvent(events);

  const deptMap: Record<string, number> = {};
  const chartSourceRecords = activeEvent ? activeEventRecords : attendanceRecords;
  chartSourceRecords.forEach((r) => {
    deptMap[r.staffDepartment] = (deptMap[r.staffDepartment] || 0) + 1;
  });

  const departmentChartData = Object.keys(deptMap).map((dept) => ({
    name: dept.replace('Jabatan ', ''),
    hadir: deptMap[dept]
  }));

  return (
    <div id="dashboard-view-container" className="space-y-5">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white">
        <div className="space-y-1">
          <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
            Attendance Operations Dashboard
          </h2>
          <p className="text-slate-400 text-xs sm:text-sm">
            Focus on the current active event, real-time scans, and quick access to reports.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            id="dashboard-goto-events-btn"
            type="button"
            onClick={onGoToEvents}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium px-3.5 py-2.5 rounded-xl transition-colors border border-slate-700 flex items-center justify-center gap-1.5 cursor-pointer flex-1 sm:flex-none whitespace-nowrap shrink-0"
          >
            <Calendar className="w-4 h-4 text-indigo-400 flex-shrink-0" />
            <span>Manage Events</span>
          </button>
          {canScan && (
            <button
              id="dashboard-open-scanner-primary-btn"
              type="button"
              onClick={onOpenScanner}
              className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer flex-1 sm:flex-none whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4 flex-shrink-0" />
              <span>QR Scanner</span>
            </button>
          )}
        </div>
      </div>

      {/* Contextual Banner After Closing Event */}
      {recentlyClosedEvent && (
        <div
          id="dashboard-recently-closed-banner"
          className="bg-emerald-950/50 border border-emerald-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-white">
                Event closed successfully: {recentlyClosedEvent.name}
              </div>
              <p className="text-xs text-emerald-200/80 font-mono tabular-nums">
                {formatShortDisplayDate(resolveEventDate(recentlyClosedEvent, institutionTimezone).date)} ·{' '}
                {attendanceRecords.filter((r) => r.eventId === recentlyClosedEvent.id).length} attendance records finalized
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="dashboard-closed-view-report-btn"
              type="button"
              onClick={() => onOpenEventReport(recentlyClosedEvent.id)}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>View Report</span>
            </button>
            {onDismissRecentlyClosed && (
              <button
                type="button"
                onClick={onDismissRecentlyClosed}
                aria-label="Dismiss notice"
                className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Primary Operational Hero */}
      {activeEvent ? (
        <div className="bg-slate-900 border border-emerald-500/40 rounded-2xl p-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="space-y-2 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-emerald-400 font-bold tracking-wide">
                  OPEN · IN PROGRESS
                </span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span className="text-slate-400 font-mono tabular-nums">
                  {formatShortDisplayDate(resolveEventDate(activeEvent, institutionTimezone).date)}
                </span>
              </div>

              <h3 className="text-lg sm:text-xl font-bold text-white leading-snug">
                {activeEvent.name}
              </h3>

              <p className="text-xs text-slate-400 font-mono tabular-nums">
                {activeCount} / {targetCount || '-'} present ({attendancePercentage}%)
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
              {(canCloseActiveEvent ?? isInstitutionAdmin) && (
                <button
                  id="dashboard-close-event-btn"
                  type="button"
                  onClick={() => onCloseActiveEvent(activeEvent.id)}
                  className="text-xs text-rose-300 hover:text-white bg-slate-800 hover:bg-rose-950/70 border border-slate-700 px-3.5 py-2.5 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  Close Session
                </button>
              )}
              {canScan && (
                <button
                  id="dashboard-go-to-scanner-btn"
                  type="button"
                  onClick={onOpenScanner}
                  className="text-xs bg-indigo-600 hover:bg-indigo-500 text-white font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Start QR Scan</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 w-full bg-slate-800 h-2 rounded-full overflow-hidden">
            <div
              className="bg-emerald-500 h-full rounded-full transition-all duration-300"
              style={{ width: `${attendancePercentage}%` }}
            />
          </div>
        </div>
      ) : (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-amber-300">
              No Active Event (OPEN)
            </div>
            {lastClosedEvent && !recentlyClosedEvent ? (
              <>
                <h3 className="text-base font-bold text-white">
                  Most recently closed event: {lastClosedEvent.name}
                </h3>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  {formatShortDisplayDate(resolveEventDate(lastClosedEvent, institutionTimezone).date)} ·{' '}
                  {attendanceRecords.filter((r) => r.eventId === lastClosedEvent.id).length} present
                </p>
              </>
            ) : (
              <p className="text-xs text-slate-400">
                Activate or create a new event in Events to begin QR scanning.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {lastClosedEvent && !recentlyClosedEvent && (
              <button
                type="button"
                onClick={() => onOpenEventReport(lastClosedEvent.id)}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>View Report</span>
              </button>
            )}
            <button
              id="dashboard-activate-event-now-btn"
              type="button"
              onClick={onGoToEvents}
              className={`font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                lastClosedEvent && !recentlyClosedEvent
                  ? 'bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200'
                  : 'bg-indigo-600 hover:bg-indigo-500 text-white'
              }`}
            >
              Manage &amp; Activate Events
            </button>
          </div>
        </div>
      )}

      {/* Compact Operational Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-400">Active Event Attendance</div>
            <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
              {activeEvent ? `${activeCount} / ${targetCount}` : '—'}
            </div>
          </div>
          <span className="text-xs font-mono tabular-nums text-emerald-400 font-semibold">
            {activeEvent ? `${attendancePercentage}%` : 'No session'}
          </span>
        </div>

        <button
          type="button"
          onClick={onGoToStaff}
          className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-xl px-4 py-3 flex items-center justify-between text-left cursor-pointer transition-colors"
        >
          <div>
            <div className="text-xs text-slate-400">Registered Staff</div>
            <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
              {staffList.length}
            </div>
          </div>
          <span className="text-xs text-indigo-400 font-medium">Directory &rarr;</span>
        </button>

        <div className="bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between">
          <div>
            <div className="text-xs text-slate-400">Total Scan Records</div>
            <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
              {attendanceRecords.length}
            </div>
          </div>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {events.length} events
          </span>
        </div>
      </div>

      {/* Progressive Disclosure: Admin Quick Interactive Simulator (Available when activeEvent & staff exist) */}
      {isInstitutionAdmin && activeEvent && staffList.length > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowSimulator((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Zap className="w-4 h-4 text-amber-400" />
              <span>Quick Scan Simulator (Admin Only)</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-400">
              <span>{showSimulator ? 'Hide' : 'Open'}</span>
              {showSimulator ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </div>
          </button>

          {showSimulator && (
            <div className="px-5 pb-5 pt-2 border-t border-slate-800 space-y-3">
              <p className="text-xs text-slate-400">
                Click a staff card to test atomic Firestore transactions for the current active event:
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {staffList.slice(0, 8).map((staf) => {
                  const isHadir = activeEventRecords.some((r) => r.staffId === staf.id);
                  return (
                    <button
                      key={staf.id}
                      type="button"
                      id={`sim-scan-staff-${staf.id}`}
                      onClick={() => onQuickSimulateScan(staf.id)}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer flex items-center gap-2.5 ${
                        isHadir
                          ? 'bg-emerald-950/30 border-emerald-500/40 hover:bg-emerald-900/40'
                          : 'bg-slate-800/80 border-slate-700/80 hover:bg-slate-700 hover:border-indigo-500/50'
                      }`}
                    >
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="text-[11px] font-semibold text-white truncate">
                          {formatDisplayName(`${staf.name.split(' ')[0]} ${staf.name.split(' ')[1] || ''}`)}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {staf.id} {isHadir ? '· Present' : ''}
                        </div>
                      </div>
                      <Play className="w-3 h-3 text-indigo-400 shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Charts & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 lg:col-span-2 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-400" />
            <span>Attendance by Department ({activeEvent?.name || 'All'})</span>
          </h3>

          {departmentChartData.length > 0 ? (
            <div className="h-60 w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={departmentChartData}>
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} tickLine={false} />
                  <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                  <Tooltip
                    contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '8px', color: '#fff' }}
                  />
                  <Bar dataKey="hadir" name="Present" fill="#6366f1" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-slate-500 text-xs">
              No scan records available for this view yet.
            </div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-400" />
              <span>Recent Scans</span>
            </h3>
            <span className="text-[11px] text-slate-400 font-mono">Real-Time</span>
          </div>

          <div className="space-y-2 max-h-[260px] overflow-y-auto pr-1">
            {attendanceRecords.length > 0 ? (
              attendanceRecords.slice(0, 7).map((rec) => (
                <div
                  key={rec.id}
                  className="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 text-xs flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-white truncate">{formatDisplayName(rec.staffName)}</div>
                    <div className="text-[10px] text-slate-400 font-mono truncate">
                      {rec.staffId} · {rec.staffDepartment}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums font-semibold text-emerald-400 shrink-0">
                    {rec.formattedTime}
                  </span>
                </div>
              ))
            ) : (
              <div className="p-8 text-center text-slate-500 text-xs">
                No scan records.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
