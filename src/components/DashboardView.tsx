import React from 'react';
import {
  Calendar,
  QrCode,
  Clock,
  ArrowRight,
  Building2,
  CheckCircle2,
  Plus,
  Lock,
  X
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip } from 'recharts';
import { EventItem, Staff, AttendanceRecord, ScanResult } from '../types';
import { formatDisplayName } from '../utils/staffUtils';
import { formatShortDisplayDate, resolveEventDate } from '../utils/eventDate';
import {
  computeSingleEventSummary,
  getLastClosedEvent,
  type SingleEventSummary
} from '../utils/eventContext';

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

interface RecentActivityProps {
  event: EventItem;
  summary: SingleEventSummary;
  institutionTimezone?: string;
  onViewReport: (eventId: string) => void;
}

export const RecentActivitySection: React.FC<RecentActivityProps> = ({
  event,
  summary,
  institutionTimezone,
  onViewReport
}) => {
  const displayDate = formatShortDisplayDate(
    resolveEventDate(event, institutionTimezone).date
  );
  const attendanceText =
    summary.totalEligible !== null
      ? `${summary.totalPresent} / ${summary.totalEligible} present (${summary.attendancePercentage ?? 0}%)`
      : `${summary.totalPresent} present`;

  return (
    <section
      id="dashboard-recent-activity"
      aria-label="Recent Activity"
      className="bg-slate-900/70 border border-slate-800 rounded-xl px-4 py-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
          Recent Activity
        </h3>
        <span className="text-[11px] text-slate-500 font-mono">Latest Closed Session</span>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
        <div className="min-w-0 space-y-0.5">
          <div className="text-sm font-semibold text-white truncate">{event.name}</div>
          <div className="text-xs text-slate-400 font-mono tabular-nums flex flex-wrap items-center gap-1.5">
            <span>{displayDate}</span>
            <span aria-hidden="true">·</span>
            <span>{attendanceText}</span>
          </div>
        </div>

        <button
          id="dashboard-recent-activity-view-report-btn"
          type="button"
          onClick={() => onViewReport(event.id)}
          className="text-xs font-semibold text-indigo-400 hover:text-indigo-300 transition-colors inline-flex items-center gap-1 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <span>View Report</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </section>
  );
};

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
  onOpenEventReport,
  onDismissRecentlyClosed,
  onCloseActiveEvent
}) => {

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
  const showRecentActivity = Boolean(
    !activeEvent && lastClosedEvent && lastClosedEvent.id !== recentlyClosedEvent?.id
  );
  const lastClosedSummary =
    showRecentActivity && lastClosedEvent
      ? computeSingleEventSummary({
          event: lastClosedEvent,
          staffList,
          attendanceRecords
        })
      : null;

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

        {activeEvent && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              id="dashboard-goto-events-btn"
              type="button"
              onClick={onGoToEvents}
              className="bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium px-3.5 py-2.5 rounded-xl transition-colors border border-slate-700 flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Calendar className="w-4 h-4 text-indigo-400 flex-shrink-0" />
              <span>Manage Events</span>
            </button>
          </div>
        )}
      </div>

      {/* Concise Notification After Closing Event */}
      {recentlyClosedEvent && (
        <div
          id="dashboard-recently-closed-banner"
          role="status"
          className="bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-emerald-100">
              Session closed: <strong className="text-white">{recentlyClosedEvent.name}</strong>
            </span>
            <span className="text-emerald-200/80 font-mono tabular-nums">
              ({formatShortDisplayDate(resolveEventDate(recentlyClosedEvent, institutionTimezone).date)} ·{' '}
              {attendanceRecords.filter((r) => r.eventId === recentlyClosedEvent.id).length} recorded)
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="dashboard-closed-view-report-btn"
              type="button"
              onClick={() => onOpenEventReport(recentlyClosedEvent.id)}
              className="text-xs font-semibold text-emerald-300 hover:text-emerald-200 underline-offset-2 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              View Report
            </button>
            {onDismissRecentlyClosed && (
              <button
                type="button"
                onClick={onDismissRecentlyClosed}
                aria-label="Dismiss notice"
                className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Contextual Primary Dashboard State */}
      {activeEvent ? (
        /* STATE A — ACTIVE SESSION */
        <div
          id="dashboard-active-session-card"
          className="bg-gradient-to-br from-emerald-950/40 via-slate-900 to-slate-900 border border-emerald-500/40 rounded-2xl p-5 sm:p-6 shadow-lg shadow-emerald-950/25 space-y-5"
        >
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <span
                id="dashboard-active-session-badge"
                role="status"
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold tracking-wider text-emerald-300 pointer-events-none select-none"
              >
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                <span>SESSION ACTIVE</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-slate-300 font-mono tabular-nums bg-slate-950/60 border border-slate-800 px-2.5 py-1 rounded-lg">
                <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{formatShortDisplayDate(resolveEventDate(activeEvent, institutionTimezone).date)}</span>
              </span>
            </div>

            <h3 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight leading-snug break-words">
              {activeEvent.name}
            </h3>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
            <div className="w-full sm:w-[60%] bg-slate-950/60 border border-slate-800/80 rounded-xl p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-400 font-medium">Attendance Progress</span>
                <span className="text-emerald-300 font-mono tabular-nums font-semibold">
                  {activeCount} / {targetCount || '-'} present ({attendancePercentage}%)
                </span>
              </div>
              <div className="w-full bg-slate-800 h-2.5 rounded-full overflow-hidden">
                <div
                  className="bg-gradient-to-r from-emerald-500 to-teal-400 h-full rounded-full transition-all duration-300"
                  style={{ width: `${attendancePercentage}%` }}
                />
              </div>
            </div>

            {(canScan || (canCloseActiveEvent ?? isInstitutionAdmin)) && (
              <div className="w-full sm:w-[40%] flex flex-col items-start sm:items-end justify-center">
                <div className="inline-flex flex-col items-stretch gap-2.5">
                  {canScan && (
                    <button
                      id="dashboard-go-to-scanner-btn"
                      type="button"
                      onClick={onOpenScanner}
                      className="w-full text-xs bg-indigo-600 hover:bg-indigo-500 text-white font-semibold border border-transparent px-4 py-2.5 rounded-xl shadow-md shadow-indigo-600/25 transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <QrCode className="w-4 h-4 shrink-0" />
                      <span>Open QR Scanner</span>
                      <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  )}
                  {(canCloseActiveEvent ?? isInstitutionAdmin) && (
                    <button
                      id="dashboard-close-event-btn"
                      type="button"
                      onClick={() => onCloseActiveEvent(activeEvent.id)}
                      className="w-full text-xs font-medium text-rose-300 hover:text-white bg-slate-900/90 hover:bg-rose-950/70 border border-rose-500/30 hover:border-rose-500/50 px-4 py-2.5 rounded-xl transition-colors inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                    >
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Close Session</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : lastClosedEvent ? (
        /* STATE B — NO ACTIVE SESSION, PREVIOUS EVENT EXISTS */
        <div className="space-y-3">
          <div
            id="dashboard-no-active-session-card"
            className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="space-y-1">
              <h3 className="text-base font-bold text-white">No Active Session</h3>
              <p className="text-xs text-slate-400">
                There is currently no session accepting attendance scans.
              </p>
            </div>

            <button
              id="dashboard-no-active-manage-events-btn"
              type="button"
              onClick={onGoToEvents}
              className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Manage Events</span>
            </button>
          </div>

          {showRecentActivity && lastClosedSummary && (
            <RecentActivitySection
              event={lastClosedEvent}
              summary={lastClosedSummary}
              institutionTimezone={institutionTimezone}
              onViewReport={onOpenEventReport}
            />
          )}
        </div>
      ) : (
        /* STATE C — NO EVENTS EXIST */
        <div
          id="dashboard-empty-state-card"
          className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="space-y-1">
            <h3 className="text-base sm:text-lg font-bold text-white">Welcome to StaffAttend</h3>
            <p className="text-xs sm:text-sm text-slate-400">
              Create your first event to start managing staff attendance.
            </p>
          </div>

          <button
            id="dashboard-create-first-event-btn"
            type="button"
            onClick={onGoToEvents}
            className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create First Event</span>
          </button>
        </div>
      )}

      {/* Charts & Recent Scans */}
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
