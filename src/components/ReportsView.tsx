import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  CircleDashed,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  Minus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react';
import type { AttendanceRecord, EventItem, Staff } from '../types';
import {
  buildAttendanceMatrix,
  buildInstitutionJSONBackup,
  exportAllRecordsCSV,
  exportMatrixToCSV,
  resolveDateRangeBounds,
  type MatrixCellStatus
} from '../utils/attendanceMatrix';
import {
  formatDateInTimezone,
  formatShortDisplayDate,
  getCurrentDateInTimezone,
  resolveValidTimezone
} from '../utils/eventDate';
import { formatDisplayName } from '../utils/staffUtils';

interface ReportsViewProps {
  attendanceRecords: AttendanceRecord[];
  events: EventItem[];
  staffList: Staff[];
  isInstitutionAdmin: boolean;
  institutionId: string;
  institutionName?: string;
  institutionTimezone?: string;
  onClearRecords: () => Promise<void>;
}

type ViewMode = 'MATRIX' | 'DEPARTMENT' | 'LOG_TRANSACTIONS';

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getStatusCellMeta(status: MatrixCellStatus): {
  symbol: string;
  label: string;
  cellClass: string;
  printText: string;
} {
  switch (status) {
    case 'PRESENT':
      return {
        symbol: '✓',
        label: 'Hadir',
        cellClass: 'text-emerald-300 bg-emerald-950/35 border-emerald-500/20',
        printText: '✓'
      };
    case 'ABSENT':
      return {
        symbol: '✕',
        label: 'Tidak Hadir (Sesi Ditutup)',
        cellClass: 'text-rose-300 bg-rose-950/30 border-rose-500/20',
        printText: '✕'
      };
    case 'OPEN_EMPTY':
      return {
        symbol: '○',
        label: 'Sesi Dibuka (Belum Imbas)',
        cellClass: 'text-sky-300 bg-sky-950/30 border-sky-500/20',
        printText: '○'
      };
    case 'NOT_ELIGIBLE':
      return {
        symbol: '—',
        label: 'Tidak Layak / Bukan Sasaran',
        cellClass: 'text-slate-500 bg-slate-900/40 border-slate-800/40',
        printText: '—'
      };
    case 'UNKNOWN':
      return {
        symbol: '?',
        label: 'Kelayakan Sejarah Tidak Diketahui',
        cellClass: 'text-amber-300/80 bg-amber-950/20 border-amber-500/20',
        printText: '?'
      };
  }
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  attendanceRecords,
  events,
  staffList,
  isInstitutionAdmin,
  institutionId,
  institutionName,
  institutionTimezone,
  onClearRecords
}) => {
  const tz = resolveValidTimezone(institutionTimezone);

  const [viewMode, setViewMode] = useState<ViewMode>('MATRIX');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('ALL');
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [customStartDate, setCustomStartDate] = useState<string | null>(null);
  const [customEndDate, setCustomEndDate] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [dateContextAnchor, setDateContextAnchor] = useState<Date>(() => new Date());
  const [expandedDepartment, setExpandedDepartment] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState<boolean>(false);

  // Refresh default date context when institution or timezone changes or report reopens
  useEffect(() => {
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSelectedDepartment('ALL');
    setSelectedEventId('ALL');
    setSearchTerm('');
    setExpandedDepartment(null);
    setDateContextAnchor(new Date());
  }, [institutionId, tz]);

  // Refresh default End Date context when window regains focus or visibility
  useEffect(() => {
    const refreshAnchor = () => setDateContextAnchor(new Date());
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        refreshAnchor();
      }
    };
    window.addEventListener('focus', refreshAnchor);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('focus', refreshAnchor);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const dateRangeBounds = useMemo(
    () =>
      resolveDateRangeBounds({
        events,
        attendanceRecords,
        timezone: tz,
        now: dateContextAnchor
      }),
    [events, attendanceRecords, tz, dateContextAnchor]
  );

  const effectiveStartDate = customStartDate ?? dateRangeBounds.earliestDate;
  const effectiveEndDate = customEndDate ?? dateRangeBounds.currentDate;
  const isCustomDateRange = customStartDate !== null || customEndDate !== null;

  const hasActiveFilters =
    isCustomDateRange ||
    selectedDepartment !== 'ALL' ||
    selectedEventId !== 'ALL' ||
    searchTerm.trim() !== '';

  const matrix = useMemo(
    () =>
      buildAttendanceMatrix({
        staffList,
        events,
        attendanceRecords,
        timezone: tz,
        filters: {
          department: selectedDepartment,
          eventId: selectedEventId,
          startDate: effectiveStartDate,
          endDate: effectiveEndDate,
          searchTerm,
          isCustomDateRange
        }
      }),
    [
      staffList,
      events,
      attendanceRecords,
      tz,
      selectedDepartment,
      selectedEventId,
      effectiveStartDate,
      effectiveEndDate,
      searchTerm,
      isCustomDateRange
    ]
  );

  const filteredLogRecords = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return attendanceRecords.filter((rec) => {
      if (selectedEventId !== 'ALL' && rec.eventId !== selectedEventId) return false;
      if (selectedDepartment !== 'ALL' && rec.staffDepartment !== selectedDepartment) return false;

      const recDate = formatDateInTimezone(rec.timestamp, tz);
      if (recDate) {
        if (effectiveStartDate && recDate < effectiveStartDate) return false;
        if (effectiveEndDate && recDate > effectiveEndDate) return false;
      }

      if (query) {
        const matches =
          rec.staffName.toLowerCase().includes(query) ||
          rec.staffId.toLowerCase().includes(query) ||
          rec.eventName.toLowerCase().includes(query) ||
          rec.staffDepartment.toLowerCase().includes(query);
        if (!matches) return false;
      }

      return true;
    });
  }, [
    attendanceRecords,
    selectedEventId,
    selectedDepartment,
    effectiveStartDate,
    effectiveEndDate,
    searchTerm,
    tz
  ]);

  const handleResetFilters = () => {
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSelectedDepartment('ALL');
    setSelectedEventId('ALL');
    setSearchTerm('');
    setDateContextAnchor(new Date());
  };

  const handleExportAllCSV = () => {
    const csv = exportAllRecordsCSV({ events, attendanceRecords, timezone: tz });
    const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
    const stamp = getCurrentDateInTimezone(tz);
    triggerFileDownload(csv, `Backup_Semua_Kehadiran_${safeInst}_${stamp}.csv`, 'text/csv;charset=utf-8;');
  };

  const handleExportJSONBackup = () => {
    const json = buildInstitutionJSONBackup({
      institutionId,
      institutionName,
      timezone: tz,
      staffList,
      events,
      attendanceRecords
    });
    const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
    const stamp = getCurrentDateInTimezone(tz);
    triggerFileDownload(json, `Backup_StaffAttend_${safeInst}_${stamp}.json`, 'application/json;charset=utf-8;');
  };

  const handleExportFilteredMatrixCSV = () => {
    const csv = exportMatrixToCSV({
      columns: matrix.columns,
      rows: matrix.rows
    });
    const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
    const deptSuffix =
      selectedDepartment !== 'ALL'
        ? `_${selectedDepartment.replace(/[^a-zA-Z0-9_-]/g, '_')}`
        : '';
    triggerFileDownload(
      csv,
      `Matriks_Kehadiran_${safeInst}${deptSuffix}_${effectiveStartDate}_ke_${effectiveEndDate}.csv`,
      'text/csv;charset=utf-8;'
    );
  };

  const handlePrintReport = () => {
    setDateContextAnchor(new Date());
    window.print();
  };

  const reportGeneratedDate = formatShortDisplayDate(getCurrentDateInTimezone(tz, dateContextAnchor));
  const selectedEventLabel =
    selectedEventId === 'ALL'
      ? 'Semua Acara / Sesi'
      : matrix.availableEvents.find((item) => item.event.id === selectedEventId)?.event.name || selectedEventId;

  return (
    <div id="reports-view-container" className="space-y-5">
      <style>{`
        @page {
          size: landscape;
          margin: 12mm;
        }
        @media print {
          body * {
            visibility: hidden;
          }
          #printable-attendance-report, #printable-attendance-report * {
            visibility: visible;
          }
          #printable-attendance-report {
            position: absolute;
            left: 0;
            top: 0;
            width: 100%;
            background: #ffffff !important;
            color: #0f172a !important;
            padding: 0;
          }
          .no-print {
            display: none !important;
          }
          .matrix-scroll-container {
            overflow: visible !important;
            max-height: none !important;
            border: 1px solid #cbd5e1 !important;
          }
          .matrix-sticky-col,
          .matrix-sticky-head {
            position: static !important;
            background: transparent !important;
            color: #0f172a !important;
            box-shadow: none !important;
          }
          .matrix-print-table {
            width: 100% !important;
            font-size: 9pt !important;
            border-collapse: collapse !important;
          }
          .matrix-print-table th,
          .matrix-print-table td {
            border: 1px solid #cbd5e1 !important;
            color: #0f172a !important;
            background: #ffffff !important;
          }
          .matrix-print-table thead th {
            background: #f1f5f9 !important;
          }
        }
      `}</style>

      {/* Report Header */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white space-y-4 no-print">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{institutionName || institutionId}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{tz}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {isCustomDateRange ? 'Julat Tersuai' : 'Semua Rekod Sejarah'}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              LAPORAN KEHADIRAN
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="reports-backup-all-csv-btn"
              type="button"
              onClick={handleExportAllCSV}
              disabled={attendanceRecords.length === 0}
              className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              <span>Backup Semua (CSV)</span>
            </button>

            <button
              id="reports-backup-json-btn"
              type="button"
              onClick={handleExportJSONBackup}
              className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileJson className="w-3.5 h-3.5 text-indigo-400" />
              <span>Backup JSON</span>
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
          <div className="inline-flex items-center bg-slate-950 p-1 rounded-xl border border-slate-800 overflow-x-auto max-w-full">
            <button
              id="reports-tab-matrix"
              type="button"
              onClick={() => setViewMode('MATRIX')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'MATRIX'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Matriks Kehadiran</span>
            </button>

            <button
              id="reports-tab-department"
              type="button"
              onClick={() => setViewMode('DEPARTMENT')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'DEPARTMENT'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>Mengikut Jabatan</span>
            </button>

            <button
              id="reports-tab-log"
              type="button"
              onClick={() => setViewMode('LOG_TRANSACTIONS')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'LOG_TRANSACTIONS'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Log Transaksi</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {viewMode !== 'LOG_TRANSACTIONS' && (
              <>
                <button
                  id="reports-print-btn"
                  type="button"
                  onClick={handlePrintReport}
                  className="px-3.5 py-2 rounded-xl border border-indigo-500/30 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak</span>
                </button>
                <button
                  id="reports-export-matrix-csv-btn"
                  type="button"
                  onClick={handleExportFilteredMatrixCSV}
                  disabled={matrix.rows.length === 0}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Eksport Matriks (CSV)</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Compact 5-Filter Control Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 no-print">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {/* 1. Choose Department */}
          <div className="space-y-1">
            <label htmlFor="reports-filter-department" className="block text-[11px] font-medium text-slate-400">
              Jabatan
            </label>
            <select
              id="reports-filter-department"
              value={selectedDepartment}
              onChange={(e) => setSelectedDepartment(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="ALL">Semua Jabatan ({matrix.availableDepartments.length})</option>
              {matrix.availableDepartments.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          </div>

          {/* 2. Choose Event / Session */}
          <div className="space-y-1">
            <label htmlFor="reports-filter-event" className="block text-[11px] font-medium text-slate-400">
              Acara / Sesi
            </label>
            <select
              id="reports-filter-event"
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              <option value="ALL">Semua Acara / Sesi ({matrix.availableEvents.length})</option>
              {matrix.availableEvents.map(({ event, resolvedDate }) => (
                <option key={event.id} value={event.id}>
                  {event.name} ({resolvedDate ? formatShortDisplayDate(resolvedDate) : 'Tiada Tarikh'})
                </option>
              ))}
            </select>
          </div>

          {/* 3. Date From */}
          <div className="space-y-1">
            <label htmlFor="reports-filter-date-from" className="block text-[11px] font-medium text-slate-400">
              Dari Tarikh
            </label>
            <input
              id="reports-filter-date-from"
              type="date"
              value={effectiveStartDate}
              max={effectiveEndDate || undefined}
              onChange={(e) => setCustomStartDate(e.target.value || null)}
              className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 font-mono tabular-nums"
            />
          </div>

          {/* 4. Date To */}
          <div className="space-y-1">
            <label htmlFor="reports-filter-date-to" className="block text-[11px] font-medium text-slate-400">
              Hingga Tarikh
            </label>
            <input
              id="reports-filter-date-to"
              type="date"
              value={effectiveEndDate}
              min={effectiveStartDate || undefined}
              onChange={(e) => setCustomEndDate(e.target.value || null)}
              className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 font-mono tabular-nums"
            />
          </div>

          {/* 5. Search Staff */}
          <div className="space-y-1">
            <label htmlFor="reports-filter-search" className="block text-[11px] font-medium text-slate-400">
              Cari Staf
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
              <input
                id="reports-filter-search"
                type="text"
                placeholder="Nama atau ID Staf..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 text-white text-xs pl-8 pr-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/80 text-xs text-slate-400">
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span>
              Julat aktif: <strong className="text-slate-200">{formatShortDisplayDate(effectiveStartDate)}</strong> —{' '}
              <strong className="text-slate-200">{formatShortDisplayDate(effectiveEndDate)}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>{isCustomDateRange ? 'Tapisan tarikh manual' : 'Sejarah penuh automatik'}</span>
          </div>

          <button
            id="reports-reset-filters-btn"
            type="button"
            onClick={handleResetFilters}
            disabled={!hasActiveFilters}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Set Semula</span>
          </button>
        </div>
      </div>

      {/* Summary KPIs + Printable Report Area */}
      <div id="printable-attendance-report" className="space-y-5">
        {/* Print-only Header */}
        <div className="hidden print:block border-b-2 border-slate-800 pb-3 mb-4 text-slate-900">
          <div className="flex justify-between items-start gap-4">
            <div>
              <h1 className="text-lg font-bold uppercase tracking-wide">
                LAPORAN KEHADIRAN — {viewMode === 'DEPARTMENT' ? 'MENGIKUT JABATAN' : 'MATRIKS KEHADIRAN'}
              </h1>
              <p className="text-xs font-semibold">{institutionName || institutionId}</p>
            </div>
            <div className="text-right text-[11px] space-y-0.5 font-mono tabular-nums">
              <p>
                <strong>Tarikh Jana:</strong> {reportGeneratedDate} ({tz})
              </p>
              <p>
                <strong>Julat Tarikh:</strong> {effectiveStartDate} — {effectiveEndDate}
              </p>
              <p>
                <strong>Jabatan:</strong> {selectedDepartment === 'ALL' ? 'Semua Jabatan' : selectedDepartment} ·{' '}
                <strong>Acara:</strong> {selectedEventLabel}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-4 gap-2 text-xs border border-slate-400 p-2 bg-slate-100 font-mono tabular-nums">
            <div>
              <strong>Jumlah Staf:</strong> {matrix.summary.totalStaff}
            </div>
            <div>
              <strong>Jumlah Sesi:</strong> {matrix.summary.totalEvents}
            </div>
            <div>
              <strong>Jumlah Hadir:</strong> {matrix.summary.totalAttendanceRecords}
            </div>
            <div>
              <strong>Purata Kehadiran:</strong>{' '}
              {matrix.summary.averageAttendancePercentage !== null
                ? `${matrix.summary.averageAttendancePercentage}%`
                : '—'}
            </div>
          </div>
        </div>

        {/* Summary Statistics Strip */}
        {viewMode !== 'LOG_TRANSACTIONS' && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
            <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
              <div className="text-xs text-slate-400 font-medium">Jumlah Staf</div>
              <div className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
                {matrix.summary.totalStaff}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {selectedDepartment === 'ALL'
                  ? `${matrix.summary.departments.length} jabatan`
                  : selectedDepartment}
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
              <div className="text-xs text-slate-400 font-medium">Acara / Sesi</div>
              <div className="text-2xl font-bold text-white mt-1 font-mono tabular-nums">
                {matrix.summary.totalEvents}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {matrix.summary.totalEligibleOpportunities} peluang layak
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
              <div className="text-xs text-slate-400 font-medium">Rekod Kehadiran</div>
              <div className="text-2xl font-bold text-emerald-400 mt-1 font-mono tabular-nums">
                {matrix.summary.totalAttendanceRecords}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {matrix.summary.totalAbsent} tidak hadir · {matrix.summary.totalOpenEmpty} dibuka
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 p-4 rounded-xl">
              <div className="text-xs text-slate-400 font-medium">Purata Kehadiran</div>
              <div className="text-2xl font-bold text-indigo-300 mt-1 font-mono tabular-nums">
                {matrix.summary.averageAttendancePercentage !== null
                  ? `${matrix.summary.averageAttendancePercentage}%`
                  : '—'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                {matrix.summary.totalEligibleOpportunities > 0
                  ? `${matrix.summary.totalAttendanceRecords} / ${matrix.summary.totalEligibleOpportunities} sesi layak`
                  : 'Tiada peluang layak disahkan'}
              </div>
            </div>
          </div>
        )}

        {/* VIEW 1: ATTENDANCE MATRIX */}
        {viewMode === 'MATRIX' && (
          <div className="space-y-4">
            {/* Compact Department Attendance Counts Strip */}
            {matrix.summary.departments.length > 0 && (
              <div className="bg-slate-900 border border-slate-800 rounded-xl p-3.5 no-print">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <h3 className="text-xs font-semibold text-slate-300">
                    Ringkasan Kehadiran Mengikut Jabatan
                  </h3>
                  <button
                    type="button"
                    onClick={() => setViewMode('DEPARTMENT')}
                    className="text-xs text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
                  >
                    Lihat Perbandingan Jabatan &rarr;
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {matrix.summary.departments.map((dept) => (
                    <button
                      key={dept.department}
                      type="button"
                      onClick={() =>
                        setSelectedDepartment((curr) =>
                          curr === dept.department ? 'ALL' : dept.department
                        )
                      }
                      className={`text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                        selectedDepartment === dept.department
                          ? 'bg-indigo-600/20 border-indigo-500/50 text-white'
                          : 'bg-slate-950/70 border-slate-800 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold truncate">{dept.department}</span>
                        <span className="text-xs font-mono tabular-nums text-indigo-300 shrink-0">
                          {dept.attendancePercentage !== null ? `${dept.attendancePercentage}%` : '—'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        {dept.totalPresent} hadir · {dept.staffCount} staf
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Status Legend */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-400">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Hadir</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <X className="w-3.5 h-3.5 text-rose-400" />
                  <span>Tidak Hadir (Sesi Ditutup)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CircleDashed className="w-3.5 h-3.5 text-sky-400" />
                  <span>Sesi Dibuka</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Minus className="w-3.5 h-3.5 text-slate-500" />
                  <span>Tidak Layak</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-amber-300/80" />
                  <span>Kelayakan Sejarah Tidak Diketahui</span>
                </span>
              </div>
            </div>

            {/* Attendance Matrix Grid */}
            {matrix.rows.length === 0 || matrix.columns.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-white">
                  {matrix.rows.length === 0
                    ? 'Tiada rekod staf sepadan dengan tapisan semasa.'
                    : 'Tiada acara atau sesi ditemui dalam julat tarikh yang dipilih.'}
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Cuba ubah julat tarikh atau set semula tapisan untuk memaparkan semua rekod sejarah institusi.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Set Semula ke Sejarah Penuh</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="matrix-scroll-container overflow-x-auto overflow-y-auto max-h-[65vh]">
                  <table className="matrix-print-table w-full border-collapse text-left text-xs text-slate-200">
                    <thead className="matrix-sticky-head sticky top-0 z-30 bg-slate-950 border-b border-slate-800 text-[11px] font-semibold text-slate-300">
                      <tr>
                        <th className="matrix-sticky-col sticky left-0 z-40 bg-slate-950 w-12 min-w-[48px] max-w-[48px] px-3 py-3 text-center border-r border-slate-800/80">
                          NO.
                        </th>
                        <th className="matrix-sticky-col sticky left-[48px] z-40 bg-slate-950 w-24 min-w-[96px] max-w-[96px] px-3 py-3 border-r border-slate-800/80">
                          ID STAF
                        </th>
                        <th className="matrix-sticky-col sticky left-[144px] z-40 bg-slate-950 w-56 min-w-[210px] max-w-[240px] px-3 py-3 border-r border-slate-700">
                          NAMA STAF
                        </th>

                        {matrix.columns.map((col) => (
                          <th
                            key={col.event.id}
                            title={`${col.event.name} · ${col.columnHeaderDateLabel} · Status: ${col.event.status}`}
                            className="min-w-[132px] max-w-[168px] px-2.5 py-2.5 text-center border-r border-slate-800/70 align-top"
                          >
                            <div className="font-mono tabular-nums text-[10px] text-indigo-300 whitespace-nowrap">
                              {col.columnHeaderDateLabel}
                            </div>
                            <div className="text-[11px] font-semibold text-white line-clamp-2 leading-snug mt-0.5">
                              {col.event.name}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-0.5 font-mono">
                              {col.event.status}
                            </div>
                          </th>
                        ))}

                        <th className="min-w-[96px] px-3 py-3 text-center bg-slate-950 border-l border-slate-700 whitespace-nowrap">
                          JUMLAH HADIR
                        </th>
                        <th className="min-w-[96px] px-3 py-3 text-center bg-slate-950 border-l border-slate-800 whitespace-nowrap">
                          JUMLAH SESI
                        </th>
                        <th className="min-w-[76px] px-3 py-3 text-center bg-slate-950 border-l border-slate-800 whitespace-nowrap">
                          %
                        </th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-800/70">
                      {matrix.rows.map((row, idx) => (
                        <tr
                          key={row.staff.id}
                          className="hover:bg-slate-800/35 transition-colors"
                        >
                          <td className="matrix-sticky-col sticky left-0 z-20 bg-slate-900 w-12 min-w-[48px] max-w-[48px] px-3 py-2.5 text-center font-mono tabular-nums text-slate-400 border-r border-slate-800/80">
                            {idx + 1}
                          </td>
                          <td className="matrix-sticky-col sticky left-[48px] z-20 bg-slate-900 w-24 min-w-[96px] max-w-[96px] px-3 py-2.5 font-mono tabular-nums font-semibold text-indigo-300 border-r border-slate-800/80 whitespace-nowrap">
                            {row.staff.id}
                          </td>
                          <td className="matrix-sticky-col sticky left-[144px] z-20 bg-slate-900 w-56 min-w-[210px] max-w-[240px] px-3 py-2.5 border-r border-slate-700">
                            <div className="font-semibold text-white truncate" title={row.staff.name}>
                              {formatDisplayName(row.staff.name)}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {row.staff.department}
                              {row.isHistoricalGhost ? ' · Rekod Sejarah' : ''}
                            </div>
                          </td>

                          {row.cells.map((cell, cellIdx) => {
                            const col = matrix.columns[cellIdx];
                            const meta = getStatusCellMeta(cell.status);
                            const detailTitle = cell.record
                              ? `${meta.label} · ${cell.record.formattedTime} (${cell.record.method})`
                              : `${meta.label} · ${col.event.name}`;

                            return (
                              <td
                                key={`${row.staff.id}__${col.event.id}`}
                                title={detailTitle}
                                aria-label={detailTitle}
                                className="px-2 py-2 text-center border-r border-slate-800/60"
                              >
                                <span
                                  className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border font-bold text-xs ${meta.cellClass}`}
                                >
                                  <span className="print:hidden">{meta.symbol}</span>
                                  <span className="hidden print:inline">{meta.printText}</span>
                                </span>
                              </td>
                            );
                          })}

                          <td className="px-3 py-2.5 text-center font-mono tabular-nums font-bold text-emerald-400 border-l border-slate-700">
                            {row.totalPresent}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums text-slate-200 border-l border-slate-800">
                            {row.totalEligibleSessions}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono tabular-nums font-semibold text-indigo-300 border-l border-slate-800">
                            {row.attendancePercentage !== null ? `${row.attendancePercentage}%` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* VIEW 2: BY DEPARTMENT */}
        {viewMode === 'DEPARTMENT' && (
          <div className="space-y-5">
            {matrix.summary.departments.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-400">
                Tiada data jabatan sepadan dengan tapisan semasa.
              </div>
            ) : (
              <>
                <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">
                      Perbandingan Kehadiran Mengikut Jabatan
                    </h3>
                    <span className="text-xs text-slate-400 font-mono tabular-nums">
                      {matrix.summary.departments.length} jabatan
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="matrix-print-table w-full text-left text-xs text-slate-200">
                      <thead className="bg-slate-950 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Jabatan</th>
                          <th className="px-3 py-3 text-right">Staf</th>
                          <th className="px-3 py-3 text-right">Hadir</th>
                          <th className="px-3 py-3 text-right">Tidak Hadir</th>
                          <th className="px-3 py-3 text-right">Sesi Dibuka</th>
                          <th className="px-3 py-3 text-right">Sesi Layak</th>
                          <th className="px-4 py-3 min-w-[160px]">Peratus Kehadiran</th>
                          <th className="px-4 py-3 text-right no-print">Tindakan</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {matrix.summary.departments.map((dept) => {
                          const pct = dept.attendancePercentage ?? 0;
                          const isExpanded = expandedDepartment === dept.department;
                          return (
                            <tr key={dept.department} className="hover:bg-slate-800/35 transition-colors">
                              <td className="px-4 py-3 font-semibold text-white">
                                {dept.department}
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums">
                                {dept.staffCount}
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums font-bold text-emerald-400">
                                {dept.totalPresent}
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-rose-300">
                                {dept.totalAbsent}
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums text-sky-300">
                                {dept.totalOpenEmpty}
                              </td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums">
                                {dept.totalEligibleSessions}
                              </td>
                              <td className="px-4 py-3">
                                <div className="flex items-center gap-2.5">
                                  <div className="flex-1 bg-slate-800 h-2 rounded-full overflow-hidden">
                                    <div
                                      className="bg-indigo-500 h-full rounded-full"
                                      style={{ width: `${dept.attendancePercentage !== null ? pct : 0}%` }}
                                    />
                                  </div>
                                  <span className="font-mono tabular-nums font-semibold text-indigo-300 w-10 text-right">
                                    {dept.attendancePercentage !== null ? `${pct}%` : '—'}
                                  </span>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right no-print">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedDepartment(isExpanded ? null : dept.department)
                                    }
                                    className="px-2.5 py-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    {isExpanded ? 'Tutup Staf' : 'Lihat Staf'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedDepartment(dept.department);
                                      setViewMode('MATRIX');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Tapis Matriks
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Staff-level detail per department */}
                <div className="space-y-4">
                  {matrix.summary.departments
                    .filter((dept) => !expandedDepartment || expandedDepartment === dept.department)
                    .map((dept) => {
                      const deptRows = matrix.rows.filter(
                        (r) => (r.staff.department || 'Tidak Dinyatakan') === dept.department
                      );
                      return (
                        <div
                          key={dept.department}
                          className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden"
                        >
                          <div className="px-5 py-3 bg-slate-950/70 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Building2 className="w-4 h-4 text-indigo-400" />
                              <h4 className="text-sm font-bold text-white">{dept.department}</h4>
                              <span className="text-xs text-slate-400 font-mono tabular-nums">
                                · {dept.staffCount} staf
                              </span>
                            </div>
                            <div className="text-xs text-slate-300 font-mono tabular-nums">
                              Hadir {dept.totalPresent} / {dept.totalEligibleSessions} sesi (
                              {dept.attendancePercentage !== null ? `${dept.attendancePercentage}%` : '—'})
                            </div>
                          </div>

                          <div className="overflow-x-auto">
                            <table className="matrix-print-table w-full text-left text-xs text-slate-300">
                              <thead className="bg-slate-950/40 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                                <tr>
                                  <th className="px-4 py-2.5 w-12 text-center">No.</th>
                                  <th className="px-3 py-2.5 w-28">ID Staf</th>
                                  <th className="px-3 py-2.5">Nama Staf</th>
                                  <th className="px-3 py-2.5">Jawatan</th>
                                  <th className="px-3 py-2.5 text-right">Jumlah Hadir</th>
                                  <th className="px-3 py-2.5 text-right">Jumlah Sesi</th>
                                  <th className="px-4 py-2.5 text-right">%</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/60">
                                {deptRows.map((row, idx) => (
                                  <tr key={row.staff.id} className="hover:bg-slate-800/30">
                                    <td className="px-4 py-2.5 text-center font-mono tabular-nums text-slate-400">
                                      {idx + 1}
                                    </td>
                                    <td className="px-3 py-2.5 font-mono tabular-nums font-semibold text-indigo-300">
                                      {row.staff.id}
                                    </td>
                                    <td className="px-3 py-2.5 font-semibold text-white">
                                      {formatDisplayName(row.staff.name)}
                                    </td>
                                    <td className="px-3 py-2.5 text-slate-400">{row.staff.position}</td>
                                    <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-emerald-400">
                                      {row.totalPresent}
                                    </td>
                                    <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                                      {row.totalEligibleSessions}
                                    </td>
                                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-indigo-300">
                                      {row.attendancePercentage !== null ? `${row.attendancePercentage}%` : '—'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </>
            )}
          </div>
        )}

        {/* Print Signature Block */}
        {viewMode !== 'LOG_TRANSACTIONS' && (
          <div className="hidden print:block pt-8 text-slate-900">
            <div className="text-[10px] text-slate-600 mb-6">
              Petunjuk Matriks: ✓ Hadir · ✕ Tidak Hadir (Sesi Ditutup) · ○ Sesi Dibuka · — Tidak Layak · ? Kelayakan Sejarah Tidak Diketahui
            </div>
            <div className="grid grid-cols-2 gap-10 text-xs">
              <div>
                <p className="font-bold border-b border-slate-800 pb-1 mb-2">Disediakan Oleh (Urus Setia):</p>
                <div className="h-14" />
                <p>Nama: ___________________________</p>
                <p>Jawatan: Urus Setia Kehadiran</p>
                <p>Tarikh: ___________________________</p>
              </div>
              <div>
                <p className="font-bold border-b border-slate-800 pb-1 mb-2">Disahkan Oleh (Ketua Jabatan / Pengurusan):</p>
                <div className="h-14" />
                <p>Nama: ___________________________</p>
                <p>Jawatan: _________________________</p>
                <p>Tarikh: ___________________________</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* VIEW 3: TRANSACTION LOG (Preserved) */}
      {viewMode === 'LOG_TRANSACTIONS' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-white">Log Transaksi Imbasan Masa Nyata</h3>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {filteredLogRecords.length} rekod transaksi ditemui
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800 text-[11px]">
                <tr>
                  <th className="p-3.5 pl-5">ID Staf & Nama</th>
                  <th className="p-3.5">Jabatan</th>
                  <th className="p-3.5">Acara / Sesi</th>
                  <th className="p-3.5">Tarikh & Masa Imbasan</th>
                  <th className="p-3.5">Kaedah</th>
                  <th className="p-3.5 pr-5 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {filteredLogRecords.length > 0 ? (
                  filteredLogRecords.map((rec) => {
                    const recDate = formatDateInTimezone(rec.timestamp, tz);
                    return (
                      <tr key={rec.id} className="hover:bg-slate-800/40 transition-colors">
                        <td className="p-3.5 pl-5">
                          <div className="font-bold text-white">{formatDisplayName(rec.staffName)}</div>
                          <div className="text-[11px] text-indigo-400 font-mono tabular-nums">
                            {rec.staffId}
                          </div>
                        </td>
                        <td className="p-3.5 text-slate-300">{rec.staffDepartment}</td>
                        <td className="p-3.5 max-w-[240px]">
                          <div className="font-medium text-white truncate" title={rec.eventName}>
                            {rec.eventName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {rec.eventId}
                          </div>
                        </td>
                        <td className="p-3.5 font-mono tabular-nums text-emerald-400 font-semibold">
                          <div>{rec.formattedTime}</div>
                          {recDate && (
                            <div className="text-[11px] text-slate-400 font-normal">
                              {formatShortDisplayDate(recDate)}
                            </div>
                          )}
                        </td>
                        <td className="p-3.5 text-slate-300 font-mono text-[11px]">
                          {rec.method}
                        </td>
                        <td className="p-3.5 pr-5 text-right text-emerald-400 font-semibold">
                          Rekod Sah
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-500 text-xs">
                      Tiada rekod imbasan yang sepadan dengan tapisan carian.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-3.5 bg-slate-950/60 border-t border-slate-800 flex flex-wrap justify-between items-center gap-3 text-xs text-slate-400">
            <div className="font-mono tabular-nums">
              Menunjukkan <strong className="text-white">{filteredLogRecords.length}</strong> daripada{' '}
              <strong className="text-white">{attendanceRecords.length}</strong> rekod.
            </div>
            {isInstitutionAdmin && (
              <button
                type="button"
                disabled={isClearing}
                onClick={() => {
                  setIsClearing(true);
                  void onClearRecords().finally(() => setIsClearing(false));
                }}
                className="text-xs text-rose-400 hover:text-rose-300 cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Kosongkan Rekod</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
