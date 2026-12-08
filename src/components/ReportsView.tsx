import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Filter,
  HelpCircle,
  Loader2,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react';
import type {
  AttendanceAuditEntry,
  AttendanceRecord,
  AttendanceRemarkRecord,
  EventItem,
  ManageAttendanceAction,
  ManageAttendanceResult,
  Staff
} from '../types';
import {
  buildAttendanceMatrix,
  buildInstitutionJSONBackup,
  exportAllRecordsCSV,
  exportMatrixToCSV,
  isCellManageable,
  resolveDateRangeBounds,
  type MatrixCellStatus
} from '../utils/attendanceMatrix';
import { AttendanceRecordModal } from './AttendanceRecordModal';
import {
  formatDateInTimezone,
  formatShortDisplayDate,
  getCurrentDateInTimezone,
  resolveEventDate,
  resolveValidTimezone
} from '../utils/eventDate';
import { computeSingleEventSummary } from '../utils/eventContext';
import { formatDisplayName } from '../utils/staffUtils';
import {
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  normalizeManagedDepartments
} from '../utils/departmentManager';
import { fetchAuthorizedAttendanceReport } from '../services/reportExportService';
import { generateAttendanceReportPdf } from '../utils/attendanceReportPdf';
import {
  filterByActivityKey,
  groupEventsByActivity,
  normalizeActivityKey,
  toActivityFilenameSegment
} from '../utils/activityGroups';

interface ReportsViewProps {
  attendanceRecords: AttendanceRecord[];
  attendanceRemarks?: AttendanceRemarkRecord[];
  events: EventItem[];
  staffList: Staff[];
  isInstitutionAdmin: boolean;
  isDepartmentManager?: boolean;
  managedDepartments?: string[];
  institutionId: string;
  institutionName?: string;
  institutionTimezone?: string;
  contextualReportRequest?: { eventId: string; nonce: number } | null;
  onClearContextualReport?: () => void;
  onGoToEvents: () => void;
  onStartNewSessionForActivity?: (sourceEvent: EventItem) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onUpdateAttendanceRemark?: (eventId: string, staffId: string, remark: string) => Promise<void>;
  onManageAttendanceRecord?: (params: {
    action: ManageAttendanceAction;
    eventId: string;
    staffId: string;
    remark?: string;
  }) => Promise<ManageAttendanceResult>;
  onLoadAttendanceAuditHistory?: (
    eventId: string,
    staffId: string
  ) => Promise<AttendanceAuditEntry[]>;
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
        label: 'Present',
        cellClass: 'text-emerald-300 bg-emerald-950/35 border-emerald-500/20',
        printText: '✓'
      };
    case 'EXCUSED':
      return {
        symbol: 'E',
        label: 'Excused / MC',
        cellClass: 'text-amber-300 bg-amber-950/30 border-amber-500/20',
        printText: 'E'
      };
    case 'ABSENT':
      return {
        symbol: '✕',
        label: 'Absent (Session Closed)',
        cellClass: 'text-rose-300 bg-rose-950/30 border-rose-500/20',
        printText: '✕'
      };
    case 'OPEN_EMPTY':
      return {
        symbol: '○',
        label: 'Open (Not Yet Scanned)',
        cellClass: 'text-sky-300 bg-sky-950/30 border-sky-500/20',
        printText: '○'
      };
    case 'NOT_ELIGIBLE':
      return {
        symbol: '—',
        label: 'Not Eligible / Not Targeted',
        cellClass: 'text-slate-500 bg-slate-900/40 border-slate-800/40',
        printText: '—'
      };
    case 'UNKNOWN':
      return {
        symbol: '?',
        label: 'Unknown Historical Eligibility',
        cellClass: 'text-amber-300/80 bg-amber-950/20 border-amber-500/20',
        printText: '?'
      };
  }
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  attendanceRecords,
  attendanceRemarks = [],
  events,
  staffList,
  isInstitutionAdmin,
  isDepartmentManager = false,
  managedDepartments = [],
  institutionId,
  institutionName,
  institutionTimezone,
  contextualReportRequest,
  onClearContextualReport,
  onGoToEvents,
  onStartNewSessionForActivity,
  onDeleteEvent,
  onUpdateAttendanceRemark,
  onManageAttendanceRecord,
  onLoadAttendanceAuditHistory,
  onClearRecords
}) => {
  const tz = resolveValidTimezone(institutionTimezone);
  const normalizedManagedDepartments = useMemo(
    () => normalizeManagedDepartments(managedDepartments),
    [managedDepartments]
  );
  const isScopedDepartmentManager = isDepartmentManager && !isInstitutionAdmin;
  const canManageAttendanceRecords = isInstitutionAdmin || isDepartmentManager;

  // Defense-in-depth UI scoping: Department Manager reports and filters never expose unauthorized departments
  const scopedStaffList = useMemo(() => {
    if (!isScopedDepartmentManager) return staffList;
    if (normalizedManagedDepartments.length === 0) return [];
    return staffList.filter((s) =>
      isDepartmentInManagedScope(normalizedManagedDepartments, s.department)
    );
  }, [staffList, isScopedDepartmentManager, normalizedManagedDepartments]);

  const scopedEvents = useMemo(() => {
    if (!isScopedDepartmentManager) return events;
    if (normalizedManagedDepartments.length === 0) return [];
    return events.filter((ev) =>
      isEventTargetedToDepartmentManager(normalizedManagedDepartments, ev)
    );
  }, [events, isScopedDepartmentManager, normalizedManagedDepartments]);

  const scopedAttendanceRecords = useMemo(() => {
    if (!isScopedDepartmentManager) return attendanceRecords;
    if (normalizedManagedDepartments.length === 0) return [];
    const allowedEventIds = new Set(scopedEvents.map((ev) => ev.id));
    return attendanceRecords.filter(
      (rec) =>
        isDepartmentInManagedScope(normalizedManagedDepartments, rec.staffDepartment) &&
        allowedEventIds.has(rec.eventId)
    );
  }, [attendanceRecords, scopedEvents, isScopedDepartmentManager, normalizedManagedDepartments]);

  const scopedAttendanceRemarks = useMemo(() => {
    if (!isScopedDepartmentManager) return attendanceRemarks;
    if (normalizedManagedDepartments.length === 0) return [];
    const allowedEventIds = new Set(scopedEvents.map((ev) => ev.id));
    return attendanceRemarks.filter(
      (rem) =>
        isDepartmentInManagedScope(normalizedManagedDepartments, rem.staffDepartment) &&
        allowedEventIds.has(rem.eventId)
    );
  }, [attendanceRemarks, scopedEvents, isScopedDepartmentManager, normalizedManagedDepartments]);

  const [viewMode, setViewMode] = useState<ViewMode>('MATRIX');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('ALL');
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [selectedActivityKey, setSelectedActivityKey] = useState<string>('AUTO');
  const [isStartingNewSession, setIsStartingNewSession] = useState<boolean>(false);
  const [customStartDate, setCustomStartDate] = useState<string | null>(null);
  const [customEndDate, setCustomEndDate] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [dateContextAnchor, setDateContextAnchor] = useState<Date>(() => new Date());
  const [expandedDepartment, setExpandedDepartment] = useState<string | null>(null);
  const [isClearing, setIsClearing] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<
    'PDF' | 'MATRIX_CSV' | 'BACKUP_CSV' | 'BACKUP_JSON' | null
  >(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  // Progressive disclosure triggers & Attendance Record Management Modal state
  const [isFiltersOpen, setIsFiltersOpen] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isBackupMenuOpen, setIsBackupMenuOpen] = useState<boolean>(false);
  const [isExportMenuOpen, setIsExportMenuOpen] = useState<boolean>(false);
  const [activeModalCell, setActiveModalCell] = useState<{
    eventId: string;
    staffId: string;
  } | null>(null);
  const backupMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  // Reset state cleanly on institution/timezone switch
  useEffect(() => {
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSelectedDepartment('ALL');
    setSelectedEventId('ALL');
    setSelectedActivityKey('AUTO');
    setSearchTerm('');
    setExpandedDepartment(null);
    setExportError(null);
    setExportSuccess(null);
    setIsFiltersOpen(false);
    setIsSearchOpen(false);
    setIsBackupMenuOpen(false);
    setIsExportMenuOpen(false);
    setActiveModalCell(null);
    setDateContextAnchor(new Date());
  }, [institutionId, tz]);

  // Prevent stale unauthorized department selection for Department Managers
  useEffect(() => {
    if (
      isScopedDepartmentManager &&
      selectedDepartment !== 'ALL' &&
      !isDepartmentInManagedScope(normalizedManagedDepartments, selectedDepartment)
    ) {
      setSelectedDepartment('ALL');
    }
  }, [isScopedDepartmentManager, normalizedManagedDepartments, selectedDepartment]);

  // Apply contextual event report navigation when invoked from Event Management or Dashboard
  useEffect(() => {
    if (!contextualReportRequest?.eventId) return;
    setSelectedEventId(contextualReportRequest.eventId);
    setSelectedDepartment('ALL');
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSearchTerm('');
    setViewMode('MATRIX');
    setIsFiltersOpen(false);
    setDateContextAnchor(new Date());
  }, [contextualReportRequest]);

  // Guard against stale event selection if event is deleted or absent
  useEffect(() => {
    if (selectedEventId === 'ALL' || scopedEvents.length === 0) return;
    if (!scopedEvents.some((ev) => ev.id === selectedEventId)) {
      setSelectedEventId('ALL');
      if (onClearContextualReport) onClearContextualReport();
    }
  }, [scopedEvents, selectedEventId, onClearContextualReport]);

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

  // Close Backup menu on outside click
  useEffect(() => {
    if (!isBackupMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (backupMenuRef.current && !backupMenuRef.current.contains(event.target as Node)) {
        setIsBackupMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isBackupMenuOpen]);

  // Close Export / Print menu on outside click or Escape key
  useEffect(() => {
    if (!isExportMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(event.target as Node)) {
        setIsExportMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExportMenuOpen]);

  useEffect(() => {
    if (viewMode === 'LOG_TRANSACTIONS') {
      setIsExportMenuOpen(false);
    }
  }, [viewMode]);

  const dateRangeBounds = useMemo(
    () =>
      resolveDateRangeBounds({
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        timezone: tz,
        now: dateContextAnchor
      }),
    [scopedEvents, scopedAttendanceRecords, tz, dateContextAnchor]
  );

  const effectiveStartDate = customStartDate ?? dateRangeBounds.earliestDate;
  const effectiveEndDate = customEndDate ?? dateRangeBounds.currentDate;
  const isCustomDateRange = customStartDate !== null || customEndDate !== null;

  const activeFilterCount =
    (selectedDepartment !== 'ALL' ? 1 : 0) +
    (selectedEventId !== 'ALL' ? 1 : 0) +
    (isCustomDateRange ? 1 : 0) +
    (searchTerm.trim() ? 1 : 0);

  const activeFilterLabels = [
    selectedDepartment !== 'ALL' ? `Department: ${selectedDepartment}` : null,
    selectedEventId !== 'ALL'
      ? `Event: ${scopedEvents.find((event) => event.id === selectedEventId)?.name || 'Selected event'}`
      : null,
    isCustomDateRange
      ? `Date: ${formatShortDisplayDate(effectiveStartDate)} to ${formatShortDisplayDate(effectiveEndDate)}`
      : null,
    searchTerm.trim() ? `Search: ${searchTerm.trim()}` : null
  ].filter((label): label is string => Boolean(label));

  const selectedEventObject = useMemo(
    () =>
      selectedEventId !== 'ALL'
        ? scopedEvents.find((ev) => ev.id === selectedEventId) || null
        : null,
    [scopedEvents, selectedEventId]
  );

  const selectedEventSummary = useMemo(() => {
    if (!selectedEventObject) return null;
    return computeSingleEventSummary({
      event: selectedEventObject,
      staffList: scopedStaffList,
      attendanceRecords: scopedAttendanceRecords
    });
  }, [selectedEventObject, scopedStaffList, scopedAttendanceRecords]);

  const matrixFilters = useMemo(
    () => ({
      department: selectedDepartment,
      eventId: selectedEventId,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      searchTerm,
      isCustomDateRange,
      hideIneligibleStaff: true
    }),
    [selectedDepartment, selectedEventId, effectiveStartDate, effectiveEndDate, searchTerm, isCustomDateRange]
  );

  // Recurring activity groups (e.g. "Perhimpunan Mingguan", "Mesyuarat Jabatan Pengajian Am")
  const activityGroups = useMemo(
    () =>
      groupEventsByActivity({
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        timezone: tz
      }),
    [scopedEvents, scopedAttendanceRecords, tz]
  );

  const effectiveActivityKey = useMemo(() => {
    if (selectedEventId !== 'ALL') {
      const ev = scopedEvents.find((item) => item.id === selectedEventId);
      return ev ? normalizeActivityKey(ev.name) : 'ALL';
    }
    if (selectedActivityKey === 'ALL') return 'ALL';
    if (selectedActivityKey === 'AUTO') return activityGroups[0]?.key ?? 'ALL';
    if (activityGroups.some((g) => g.key === selectedActivityKey)) {
      return selectedActivityKey;
    }
    return activityGroups[0]?.key ?? 'ALL';
  }, [selectedEventId, scopedEvents, selectedActivityKey, activityGroups]);

  const activeActivityGroup = useMemo(
    () =>
      effectiveActivityKey !== 'ALL'
        ? activityGroups.find((g) => g.key === effectiveActivityKey) ?? null
        : null,
    [activityGroups, effectiveActivityKey]
  );

  const activityScoped = useMemo(
    () =>
      filterByActivityKey({
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        activityKey: effectiveActivityKey
      }),
    [scopedEvents, scopedAttendanceRecords, effectiveActivityKey]
  );

  // Full matrix across all events: source for the department list and unfiltered view
  const allEventsMatrix = useMemo(
    () =>
      buildAttendanceMatrix({
        staffList: scopedStaffList,
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        attendanceRemarks: scopedAttendanceRemarks,
        timezone: tz,
        filters: matrixFilters
      }),
    [
      scopedStaffList,
      scopedEvents,
      scopedAttendanceRecords,
      scopedAttendanceRemarks,
      tz,
      matrixFilters
    ]
  );

  const matrix = useMemo(
    () =>
      effectiveActivityKey === 'ALL'
        ? allEventsMatrix
        : buildAttendanceMatrix({
            staffList: scopedStaffList,
            events: activityScoped.events,
            attendanceRecords: activityScoped.attendanceRecords,
            attendanceRemarks: scopedAttendanceRemarks,
            timezone: tz,
            filters: {
              ...matrixFilters,
              hideIneligibleStaff: true
            }
          }),
    [
      effectiveActivityKey,
      allEventsMatrix,
      scopedStaffList,
      activityScoped,
      scopedAttendanceRemarks,
      tz,
      matrixFilters
    ]
  );

  const activeModalContext = useMemo(() => {
    if (!activeModalCell || !canManageAttendanceRecords) return null;
    const colIndex = matrix.columns.findIndex((c) => c.event.id === activeModalCell.eventId);
    if (colIndex === -1) return null;
    const col = matrix.columns[colIndex];
    const row = matrix.rows.find((r) => r.staff.id === activeModalCell.staffId);
    if (!row) return null;
    const cell = row.cells[colIndex];
    if (!cell || col.event.status === 'ARCHIVED' || !isCellManageable(cell.status)) return null;
    return {
      staff: row.staff,
      event: col.event,
      sessionDateLabel: col.columnHeaderDateLabel,
      cell
    };
  }, [activeModalCell, canManageAttendanceRecords, matrix]);

  const handleManageAttendanceRecordAction = async (params: {
    action: ManageAttendanceAction;
    eventId: string;
    staffId: string;
    remark?: string;
  }): Promise<ManageAttendanceResult> => {
    if (onManageAttendanceRecord) {
      return onManageAttendanceRecord(params);
    }
    if (params.action === 'SAVE_REMARK' && onUpdateAttendanceRemark) {
      await onUpdateAttendanceRemark(params.eventId, params.staffId, params.remark || '');
      return {
        status: activeModalContext?.cell.status === 'PRESENT'
          ? 'PRESENT'
          : activeModalContext?.cell.status === 'EXCUSED'
          ? 'EXCUSED'
          : activeModalContext?.cell.status === 'OPEN_EMPTY'
          ? 'OPEN_EMPTY'
          : 'ABSENT',
        changed: true,
        remark: params.remark?.trim() ? params.remark.trim() : null
      };
    }
    throw new Error('Attendance record management service is not available.');
  };

  const handleLoadAttendanceAuditHistory = async (
    eventId: string,
    staffId: string
  ): Promise<AttendanceAuditEntry[]> => {
    if (!onLoadAttendanceAuditHistory) return [];
    return onLoadAttendanceAuditHistory(eventId, staffId);
  };

  const scopedAvailableDepartments = useMemo(() => {
    if (!isScopedDepartmentManager) return allEventsMatrix.availableDepartments;
    return allEventsMatrix.availableDepartments.filter((dept) =>
      isDepartmentInManagedScope(normalizedManagedDepartments, dept)
    );
  }, [allEventsMatrix.availableDepartments, isScopedDepartmentManager, normalizedManagedDepartments]);

  const eventNameMap = useMemo(() => {
    const map = new Map<string, string>();
    scopedEvents.forEach((ev) => {
      map.set(ev.id, ev.name);
    });
    return map;
  }, [scopedEvents]);

  const filteredLogRecords = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return activityScoped.attendanceRecords.filter((rec) => {
      if (selectedEventId !== 'ALL' && rec.eventId !== selectedEventId) return false;
      if (selectedDepartment !== 'ALL' && rec.staffDepartment !== selectedDepartment) return false;

      const recDate = formatDateInTimezone(rec.timestamp, tz);
      if (recDate) {
        if (effectiveStartDate && recDate < effectiveStartDate) return false;
        if (effectiveEndDate && recDate > effectiveEndDate) return false;
      }

      if (query) {
        const displayEventName = eventNameMap.get(rec.eventId) || rec.eventName;
        const matches =
          rec.staffName.toLowerCase().includes(query) ||
          rec.staffId.toLowerCase().includes(query) ||
          displayEventName.toLowerCase().includes(query) ||
          rec.staffDepartment.toLowerCase().includes(query);
        if (!matches) return false;
      }

      return true;
    });
  }, [
    activityScoped,
    eventNameMap,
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
    setSelectedActivityKey('AUTO');
    setSearchTerm('');
    setExpandedDepartment(null);
    setDateContextAnchor(new Date());
    if (onClearContextualReport) onClearContextualReport();
  };

  const applyActivityToReportData = <T extends { events: EventItem[]; attendanceRecords: AttendanceRecord[] }>(
    reportData: T
  ): T => {
    const byActivity =
      effectiveActivityKey === 'ALL'
        ? { events: reportData.events, attendanceRecords: reportData.attendanceRecords }
        : filterByActivityKey({
            events: reportData.events,
            attendanceRecords: reportData.attendanceRecords,
            activityKey: effectiveActivityKey
          });
    return {
      ...reportData,
      events: byActivity.events,
      attendanceRecords: byActivity.attendanceRecords
    };
  };

  const handleStartNewSessionClick = async () => {
    if (!activeActivityGroup || !onStartNewSessionForActivity || isStartingNewSession) return;
    setExportError(null);
    setExportSuccess(null);
    setIsStartingNewSession(true);
    try {
      await onStartNewSessionForActivity(activeActivityGroup.latestEvent);
      setSelectedEventId('ALL');
      setSelectedActivityKey(activeActivityGroup.key);
      setExportSuccess(
        `New session for "${activeActivityGroup.name}" has been opened. A new column is now ready in the report.`
      );
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Failed to open a new session for this activity.'
      );
    } finally {
      setIsStartingNewSession(false);
    }
  };

  const handleExportPDF = async () => {
    if (isExporting) return;
    setExportError(null);
    setExportSuccess(null);
    setIsExporting('PDF');
    try {
      const pdfMode = viewMode === 'DEPARTMENT' ? 'DEPARTMENT' : 'MATRIX';
      const reportData = await fetchAuthorizedAttendanceReport({
        institutionId,
        reportScope: pdfMode,
        department: selectedDepartment,
        eventId: selectedEventId,
        startDate: isCustomDateRange ? effectiveStartDate : null,
        endDate: isCustomDateRange ? effectiveEndDate : null
      });

      const result = generateAttendanceReportPdf({
        reportData: applyActivityToReportData(reportData),
        mode: pdfMode,
        activityLabel: activeActivityGroup?.name,
        filters: {
          department: selectedDepartment,
          eventId: selectedEventId,
          startDate: isCustomDateRange ? effectiveStartDate : '',
          endDate: isCustomDateRange ? effectiveEndDate : '',
          searchTerm,
          isCustomDateRange,
          hideIneligibleStaff: true
        },
        download: true
      });
      setExportSuccess(
        `PDF report ${result.filename} (${result.totalPages} ${result.totalPages === 1 ? 'page' : 'pages'}) downloaded successfully.`
      );
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Failed to generate attendance PDF report.'
      );
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportAllCSV = async () => {
    if (!isInstitutionAdmin || isExporting) return;
    setExportError(null);
    setExportSuccess(null);
    setIsBackupMenuOpen(false);
    setIsExporting('BACKUP_CSV');
    try {
      const reportData = await fetchAuthorizedAttendanceReport({
        institutionId,
        reportScope: 'INSTITUTION_BACKUP'
      });
      const csv = exportAllRecordsCSV({
        events: reportData.events,
        attendanceRecords: reportData.attendanceRecords,
        timezone: reportData.metadata.timezone
      });
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institution';
      const stamp = getCurrentDateInTimezone(reportData.metadata.timezone);
      const filename = `Backup_All_Attendance_${safeInst}_${stamp}.csv`;
      triggerFileDownload(csv, filename, 'text/csv;charset=utf-8;');
      setExportSuccess(`Institution CSV backup ${filename} downloaded successfully.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Failed to download institution CSV backup.'
      );
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportJSONBackup = async () => {
    if (!isInstitutionAdmin || isExporting) return;
    setExportError(null);
    setExportSuccess(null);
    setIsBackupMenuOpen(false);
    setIsExporting('BACKUP_JSON');
    try {
      const reportData = await fetchAuthorizedAttendanceReport({
        institutionId,
        reportScope: 'INSTITUTION_BACKUP'
      });
      const json = buildInstitutionJSONBackup({
        institutionId: reportData.metadata.institutionId,
        institutionName: reportData.metadata.institutionName,
        timezone: reportData.metadata.timezone,
        staffList: reportData.staff,
        events: reportData.events,
        attendanceRecords: reportData.attendanceRecords
      });
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institution';
      const stamp = getCurrentDateInTimezone(reportData.metadata.timezone);
      const filename = `Backup_StaffAttend_${safeInst}_${stamp}.json`;
      triggerFileDownload(json, filename, 'application/json;charset=utf-8;');
      setExportSuccess(`Institution JSON backup ${filename} downloaded successfully.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Failed to download institution JSON backup.'
      );
    } finally {
      setIsExporting(null);
    }
  };

  const handleExportFilteredMatrixCSV = async () => {
    if (isExporting) return;
    setExportError(null);
    setExportSuccess(null);
    setIsExporting('MATRIX_CSV');
    try {
      const reportData = await fetchAuthorizedAttendanceReport({
        institutionId,
        reportScope: 'MATRIX',
        department: selectedDepartment,
        eventId: selectedEventId,
        startDate: isCustomDateRange ? effectiveStartDate : null,
        endDate: isCustomDateRange ? effectiveEndDate : null
      });
      const scopedReport = applyActivityToReportData(reportData);
      const authorizedMatrix = buildAttendanceMatrix({
        staffList: reportData.staff,
        events: scopedReport.events,
        attendanceRecords: scopedReport.attendanceRecords,
        timezone: reportData.metadata.timezone,
        filters: {
          department: selectedDepartment,
          eventId: selectedEventId,
          startDate: isCustomDateRange ? effectiveStartDate : '',
          endDate: isCustomDateRange ? effectiveEndDate : '',
          searchTerm,
          isCustomDateRange,
          hideIneligibleStaff: true
        }
      });
      const csv = exportMatrixToCSV({
        columns: authorizedMatrix.columns,
        rows: authorizedMatrix.rows
      });
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institution';
      const deptSuffix =
        selectedDepartment !== 'ALL'
          ? `_${selectedDepartment.replace(/[^a-zA-Z0-9_-]/g, '_')}`
          : '';
      const filename = `Attendance_Matrix_${safeInst}${deptSuffix}${toActivityFilenameSegment(activeActivityGroup?.name)}_${effectiveStartDate}_to_${effectiveEndDate}.csv`;
      triggerFileDownload(csv, filename, 'text/csv;charset=utf-8;');
      setExportSuccess(`Matrix CSV file ${filename} downloaded successfully.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Failed to export attendance matrix to CSV.'
      );
    } finally {
      setIsExporting(null);
    }
  };

  const handlePrintReport = () => {
    setDateContextAnchor(new Date());
    window.print();
  };

  const reportGeneratedDate = formatShortDisplayDate(getCurrentDateInTimezone(tz, dateContextAnchor));
  const selectedEventLabel =
    selectedEventId === 'ALL'
      ? 'All Events / Sessions'
      : selectedEventObject?.name || selectedEventId;

  return (
    <div id="reports-view-container" className="space-y-5">
      <style>{`
        @keyframes reports-filter-status-flash {
          0%, 4%, 100% { opacity: 1; filter: brightness(1); }
          2% { opacity: 0.68; filter: brightness(1.18); }
        }
        #reports-active-filter-status {
          animation: reports-filter-status-flash 5s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          #reports-active-filter-status {
            animation: none;
          }
        }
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

      {/* Clean Report Header + Progressive Disclosure Toolbar */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
              Attendance Reports
            </h2>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              {institutionName || institutionId} · {tz}
              {isScopedDepartmentManager && normalizedManagedDepartments.length > 0
                ? ` · Department Scope: ${normalizedManagedDepartments.join(', ')}`
                : ''}
            </p>
          </div>

          {/* Secondary Action: Institution-Wide Backup Data Menu (Admin Only) */}
          {isInstitutionAdmin && (
            <div className="relative self-start sm:self-auto" ref={backupMenuRef}>
              <button
                id="reports-backup-menu-btn"
                type="button"
                aria-haspopup="menu"
                aria-expanded={isBackupMenuOpen}
                disabled={isExporting !== null}
                onClick={() => setIsBackupMenuOpen((prev) => !prev)}
                className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 disabled:cursor-not-allowed text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isExporting === 'BACKUP_CSV' || isExporting === 'BACKUP_JSON' ? (
                  <Loader2 className="w-3.5 h-3.5 text-indigo-400 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-indigo-400" />
                )}
                <span>Backup Data</span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {isBackupMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-52 bg-slate-950 border border-slate-700 rounded-xl shadow-xl py-1 z-40 text-xs"
                >
                  <button
                    id="reports-backup-all-csv-btn"
                    type="button"
                    role="menuitem"
                    onClick={handleExportAllCSV}
                    disabled={attendanceRecords.length === 0 || isExporting !== null}
                    title={
                      attendanceRecords.length === 0
                        ? 'No attendance records to export'
                        : 'Download all attendance transactions in CSV format'
                    }
                    className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Backup All (CSV)</span>
                  </button>
                  <button
                    id="reports-backup-json-btn"
                    type="button"
                    role="menuitem"
                    onClick={handleExportJSONBackup}
                    disabled={isExporting !== null}
                    className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                  >
                    <FileJson className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    <span>Backup JSON</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Navigation Destinations + Progressive Disclosure Triggers */}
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
              <span>Attendance Matrix</span>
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
              <span>By Department</span>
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
              <span>Transaction Log</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Search icon trigger */}
            <button
              id="reports-search-toggle-btn"
              type="button"
              aria-expanded={isSearchOpen || searchTerm.trim() !== ''}
              onClick={() => setIsSearchOpen((prev) => !prev)}
              title="Search staff by name or ID"
              className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                isSearchOpen || searchTerm.trim() !== ''
                  ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                  : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Filters trigger */}
            <button
              id="reports-filters-toggle-btn"
              type="button"
              aria-expanded={isFiltersOpen}
              onClick={() => setIsFiltersOpen((prev) => !prev)}
              className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                isFiltersOpen || activeFilterCount > 0
                  ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                  : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200'
              }`}
            >
              <Filter className="w-3.5 h-3.5" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="font-mono tabular-nums text-[11px]">({activeFilterCount})</span>
              )}
            </button>

            {activeFilterCount > 0 && (
              <button
                id="reports-clear-filters-btn"
                type="button"
                onClick={handleResetFilters}
                className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}

            {viewMode !== 'LOG_TRANSACTIONS' && (
              <div className="relative" ref={exportMenuRef}>
                <button
                  id="reports-export-menu-btn"
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={isExportMenuOpen}
                  disabled={isExporting !== null}
                  onClick={() => setIsExportMenuOpen((prev) => !prev)}
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
                >
                  {isExporting === 'PDF' || isExporting === 'MATRIX_CSV' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isExporting === 'PDF'
                      ? 'Generating PDF...'
                      : isExporting === 'MATRIX_CSV'
                        ? 'Exporting CSV...'
                        : 'Export / Print'}
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-indigo-200 transition-transform ${
                      isExportMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {isExportMenuOpen && (
                  <div
                    id="reports-export-menu"
                    role="menu"
                    aria-labelledby="reports-export-menu-btn"
                    className="absolute right-0 mt-1.5 w-64 max-w-[calc(100vw-2rem)] bg-slate-950 border border-slate-700 rounded-xl shadow-2xl py-1.5 z-40 text-xs"
                  >
                    <button
                      id="reports-export-pdf-btn"
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        void handleExportPDF();
                      }}
                      disabled={matrix.rows.length === 0 || isExporting !== null}
                      title={
                        matrix.rows.length === 0
                          ? 'No data rows available to generate PDF'
                          : 'Download a standalone PDF report that can be shared without signing in'
                      }
                      className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800/90 disabled:opacity-40 disabled:cursor-not-allowed flex items-start gap-2.5 cursor-pointer transition-colors"
                    >
                      {isExporting === 'PDF' ? (
                        <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0 mt-0.5" />
                      ) : (
                        <FileText className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-white">Download PDF</div>
                        <div className="text-[11px] text-slate-400 leading-snug">
                          Standalone attendance report
                        </div>
                      </div>
                    </button>

                    <button
                      id="reports-export-matrix-csv-btn"
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        void handleExportFilteredMatrixCSV();
                      }}
                      disabled={matrix.rows.length === 0 || isExporting !== null}
                      title={
                        matrix.rows.length === 0
                          ? 'No data rows to export with current filters'
                          : 'Export current matrix view to a CSV file'
                      }
                      className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800/90 disabled:opacity-40 disabled:cursor-not-allowed flex items-start gap-2.5 cursor-pointer transition-colors"
                    >
                      {isExporting === 'MATRIX_CSV' ? (
                        <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0 mt-0.5" />
                      ) : (
                        <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-white">Export CSV</div>
                        <div className="text-[11px] text-slate-400 leading-snug">
                          Filtered attendance matrix
                        </div>
                      </div>
                    </button>

                    <div className="my-1 border-t border-slate-800" role="separator" />

                    <button
                      id="reports-print-btn"
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIsExportMenuOpen(false);
                        handlePrintReport();
                      }}
                      disabled={isExporting !== null}
                      className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800/90 disabled:opacity-40 disabled:cursor-not-allowed flex items-start gap-2.5 cursor-pointer transition-colors"
                    >
                      <Printer className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="font-semibold text-white">Print Report</div>
                        <div className="text-[11px] text-slate-400 leading-snug">
                          Open browser print dialog
                        </div>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {activeFilterCount > 0 && (
          <div
            id="reports-active-filter-status"
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/60 bg-amber-500/15 px-4 py-2.5 text-xs text-amber-50 shadow-md shadow-amber-500/10"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <Filter className="w-4 h-4 shrink-0 text-amber-300" />
              <strong className="whitespace-nowrap text-amber-200 font-bold">Filtered view</strong>
              <span className="text-amber-300/60" aria-hidden="true">·</span>
              <span className="break-words text-amber-100/90 font-medium">{activeFilterLabels.join(' · ')}</span>
            </div>
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs px-3.5 py-1.5 shadow-sm shadow-amber-500/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>View All (Clear Filter)</span>
            </button>
          </div>
        )}

        {exportSuccess && (
          <div
            id="reports-export-success-banner"
            role="status"
            className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-200"
          >
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{exportSuccess}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportSuccess(null)}
              aria-label="Close export success message"
              className="text-emerald-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {exportError && (
          <div
            id="reports-export-error-banner"
            role="alert"
            className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{exportError}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportError(null)}
              aria-label="Close export error message"
              className="text-rose-300 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Progressive Disclosure: Staff Search Input */}
        {(isSearchOpen || searchTerm.trim() !== '') && (
          <div className="pt-2 border-t border-slate-800/80 flex items-center gap-2">
            <div className="relative flex-1 max-w-md">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-500" />
              <input
                id="reports-filter-search"
                type="text"
                placeholder="Search staff name or ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 text-white text-xs pl-8 pr-8 py-2 rounded-xl focus:outline-none focus:border-indigo-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Progressive Disclosure: Filter Controls Panel */}
        {isFiltersOpen && (
          <div id="reports-filter-panel" className="pt-3 border-t border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* Department */}
              <div className="space-y-1">
                <label htmlFor="reports-filter-department" className="block text-[11px] font-medium text-slate-400">
                  Department
                </label>
                <select
                  id="reports-filter-department"
                  value={selectedDepartment}
                  onChange={(e) => setSelectedDepartment(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="ALL">
                    {isScopedDepartmentManager
                      ? `All Managed Departments (${scopedAvailableDepartments.length})`
                      : `All Departments (${scopedAvailableDepartments.length})`}
                  </option>
                  {scopedAvailableDepartments.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>

              {/* Event / Session */}
              <div className="space-y-1">
                <label htmlFor="reports-filter-event" className="block text-[11px] font-medium text-slate-400">
                  Event / Session
                </label>
                <select
                  id="reports-filter-event"
                  value={selectedEventId}
                  onChange={(e) => setSelectedEventId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="ALL">All Events / Sessions ({matrix.availableEvents.length})</option>
                  {matrix.availableEvents.map(({ event, resolvedDate }) => (
                    <option key={event.id} value={event.id}>
                      {event.name} ({resolvedDate ? formatShortDisplayDate(resolvedDate) : 'No Date'})
                    </option>
                  ))}
                </select>
              </div>

              {/* Date From */}
              <div className="space-y-1">
                <label htmlFor="reports-filter-date-from" className="block text-[11px] font-medium text-slate-400">
                  From Date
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

              {/* Date To */}
              <div className="space-y-1">
                <label htmlFor="reports-filter-date-to" className="block text-[11px] font-medium text-slate-400">
                  To Date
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
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div className="font-mono tabular-nums">
                Range: <strong className="text-slate-200">{formatShortDisplayDate(effectiveStartDate)}</strong> —{' '}
                <strong className="text-slate-200">{formatShortDisplayDate(effectiveEndDate)}</strong> ·{' '}
                {isCustomDateRange ? 'Custom filter' : 'Automatic full history'}
              </div>
              <button
                id="reports-reset-filters-btn"
                type="button"
                onClick={handleResetFilters}
                disabled={activeFilterCount === 0}
                className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Contextual Selected Event Summary */}
      {viewMode !== 'LOG_TRANSACTIONS' && selectedEventObject && selectedEventSummary && (
        <div className="no-print">
          <div
            id="reports-contextual-event-summary"
              className="bg-slate-900 border border-indigo-500/40 rounded-2xl p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                    <span className="text-indigo-300 font-semibold">Selected Event Report</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatShortDisplayDate(resolveEventDate(selectedEventObject, tz).date)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{selectedEventObject.status}</span>
                  </div>
                  <h3 className="text-lg font-bold text-white">{selectedEventObject.name}</h3>
                </div>

                <button
                  id="reports-back-all-history-btn"
                  type="button"
                  onClick={handleResetFilters}
                  className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
                >
                  All History (Full Matrix)
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800 text-xs">
                <div>
                  <div className="text-slate-400">Total Eligible</div>
                  <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalEligible !== null ? selectedEventSummary.totalEligible : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Total Present</div>
                  <div className="text-lg font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalPresent}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Total Absent</div>
                  <div className="text-lg font-bold text-rose-300 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalAbsent !== null ? selectedEventSummary.totalAbsent : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Attendance Rate</div>
                  <div className="text-lg font-bold text-indigo-300 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.attendancePercentage !== null
                      ? `${selectedEventSummary.attendancePercentage}%`
                      : '—'}
                  </div>
                </div>
              </div>
              {selectedEventSummary.totalUnknown > 0 && (
                <p className="text-[11px] text-amber-300/90">
                  Data integrity note: {selectedEventSummary.totalUnknown} staff have unknown historical eligibility (?) and are not counted as absent.
                </p>
              )}
          </div>
        </div>
      )}

      {/* Per-Activity Report Selector (each recurring activity gets its own attendance list + columns) */}
      {selectedEventId === 'ALL' && activityGroups.length > 0 && (
        <div
          id="reports-activity-selector"
          className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-3 no-print"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-white">Activity Reports</h3>
              <p className="text-[11px] text-slate-400">
                {activeActivityGroup
                  ? `Showing eligible staff for "${activeActivityGroup.name}". New sessions for this activity will be added as columns on the right.`
                  : 'Showing all activities combined.'}
              </p>
            </div>
            {activeActivityGroup && onStartNewSessionForActivity && (isInstitutionAdmin || isDepartmentManager) && (
              <button
                id="reports-start-new-session-btn"
                type="button"
                disabled={isStartingNewSession || events.some((event) => event.status === 'OPEN')}
                title={events.some((event) => event.status === 'OPEN')
                  ? 'Close the current active session before starting a new one'
                  : 'Start a new session for this activity'}
                onClick={() => void handleStartNewSessionClick()}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isStartingNewSession ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>
                  {isStartingNewSession
                    ? 'Starting Session...'
                    : events.some((event) => event.status === 'OPEN')
                      ? 'Close Active Session First'
                      : 'Start New Session'}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activityGroups.map((group) => {
              const isActive = effectiveActivityKey === group.key;
              return (
                <button
                  key={group.key}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedActivityKey(group.key)}
                  className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors inline-flex items-center gap-2 cursor-pointer ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-600 text-white'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500 hover:text-white'
                  }`}
                >
                  {group.hasOpenSession && (
                    <span
                      className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"
                      title="Session currently open"
                    />
                  )}
                  <span>{group.name}</span>
                  <span
                    className={`font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded-md ${
                      isActive ? 'bg-indigo-500/50 text-indigo-100' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {group.sessionCount} {group.sessionCount === 1 ? 'session' : 'sessions'}
                  </span>
                </button>
              );
            })}

            {activityGroups.length > 1 && (
              <button
                type="button"
                aria-pressed={effectiveActivityKey === 'ALL'}
                onClick={() => setSelectedActivityKey('ALL')}
                className={`px-3 py-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                  effectiveActivityKey === 'ALL'
                    ? 'border-indigo-400 bg-indigo-600 text-white'
                    : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-white'
                }`}
              >
                All Activities
              </button>
            )}
          </div>
        </div>
      )}

      {/* Printable Report Area */}
      <div id="printable-attendance-report" className="space-y-4">
        {/* Print-only Header */}
        <div className="hidden print:block border-b-2 border-slate-800 pb-3 mb-4 text-slate-900">
          <div className="flex justify-between items-start gap-4">
            <div>
              <h1 className="text-lg font-bold uppercase tracking-wide">
                ATTENDANCE REPORT — {viewMode === 'DEPARTMENT' ? 'BY DEPARTMENT' : 'ATTENDANCE MATRIX'}
              </h1>
              <p className="text-xs font-semibold">{institutionName || institutionId}</p>
            </div>
            <div className="text-right text-[11px] space-y-0.5 font-mono tabular-nums">
              <p>
                <strong>Generated On:</strong> {reportGeneratedDate} ({tz})
              </p>
              <p>
                <strong>Date Range:</strong> {effectiveStartDate} — {effectiveEndDate}
              </p>
              <p>
                <strong>Department:</strong> {selectedDepartment === 'ALL' ? 'All Departments' : selectedDepartment} ·{' '}
                {activeActivityGroup && (
                  <>
                    <strong>Activity:</strong> {activeActivityGroup.name} ·{' '}
                  </>
                )}
                <strong>Event:</strong> {selectedEventLabel}
              </p>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-4 gap-2 text-xs border border-slate-400 p-2 bg-slate-100 font-mono tabular-nums">
            <div>
              <strong>Total Staff:</strong> {matrix.summary.totalStaff}
            </div>
            <div>
              <strong>Total Sessions:</strong> {matrix.summary.totalEvents}
            </div>
            <div>
              <strong>Total Present:</strong> {matrix.summary.totalAttendanceRecords}
            </div>
            <div>
              <strong>Average Attendance:</strong>{' '}
              {matrix.summary.averageAttendancePercentage !== null
                ? `${matrix.summary.averageAttendancePercentage}%`
                : '—'}
            </div>
          </div>
        </div>

        {/* VIEW 1: ATTENDANCE MATRIX */}
        {viewMode === 'MATRIX' && (
          <div className="space-y-3">
            {/* Compact Inline Matrix Context & Legend */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-400 no-print">
              <div className="font-mono tabular-nums">
                <strong className="text-slate-200">{matrix.summary.totalStaff}</strong> staff ·{' '}
                <strong className="text-slate-200">{matrix.summary.totalEvents}</strong> {matrix.summary.totalEvents === 1 ? 'session' : 'sessions'} ·{' '}
                <strong className="text-emerald-400">{matrix.summary.totalAttendanceRecords}</strong> present
                {matrix.summary.averageAttendancePercentage !== null
                  ? ` · Avg ${matrix.summary.averageAttendancePercentage}%`
                  : ''}
                <span className="text-slate-500">
                  {' '}
                  ({formatShortDisplayDate(effectiveStartDate)} — {formatShortDisplayDate(effectiveEndDate)})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Present</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-flex items-center justify-center w-3.5 h-3.5 text-[11px] font-bold text-amber-300">
                    E
                  </span>
                  <span>Excused / MC</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <X className="w-3.5 h-3.5 text-rose-400" />
                  <span>Absent</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <CircleDashed className="w-3.5 h-3.5 text-sky-400" />
                  <span>Open</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Minus className="w-3.5 h-3.5 text-slate-500" />
                  <span>Not Eligible</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <HelpCircle className="w-3.5 h-3.5 text-amber-300/80" />
                  <span>Unknown</span>
                </span>
              </div>
            </div>

            {/* Attendance Matrix Grid */}
            {matrix.rows.length === 0 || matrix.columns.length === 0 ? (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
                <p className="text-sm font-semibold text-white">
                  {matrix.rows.length === 0
                    ? 'No staff records match the current filters.'
                    : 'No events or sessions found in the selected date range.'}
                </p>
                <p className="text-xs text-slate-400 max-w-md mx-auto">
                  Try adjusting the date range or resetting filters to view all historical institution records.
                </p>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset to Full History</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <div className="matrix-scroll-container overflow-x-auto overflow-y-auto max-h-[65vh]">
                  <table className="matrix-print-table w-full border-collapse text-left text-xs text-slate-200">
                    <thead className="matrix-sticky-head sticky top-0 z-30 bg-slate-950 border-b border-slate-800 text-[11px] font-semibold text-slate-300">
                      <tr>
                        <th className="bg-slate-950 w-12 min-w-[48px] max-w-[48px] px-3 py-3 text-center border-r border-slate-800/80">
                          NO.
                        </th>
                        <th className="bg-slate-950 w-24 min-w-[96px] max-w-[96px] px-3 py-3 border-r border-slate-800/80">
                          STAFF ID
                        </th>
                        <th className="bg-slate-950 w-56 min-w-[210px] max-w-[240px] px-3 py-3 border-r border-slate-700">
                          STAFF NAME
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
                            <div className="flex items-center justify-center gap-1.5 mt-1">
                              <span className="text-[10px] text-slate-500 font-mono">{col.event.status}</span>
                              <button
                                type="button"
                                title={`Delete session: ${col.event.name}`}
                                aria-label={`Delete session: ${col.event.name}`}
                                onClick={() => {
                                  const attendeeCount = attendanceRecords.filter((record) => record.eventId === col.event.id).length;
                                  const warning = attendeeCount > 0
                                    ? ` ${attendeeCount} attendance ${attendeeCount === 1 ? 'record' : 'records'} will also be deleted.`
                                    : '';
                                  if (!window.confirm(`Permanently delete session "${col.event.name}"?${warning} This action cannot be undone.`)) return;
                                  void onDeleteEvent(col.event.id).catch((error) => {
                                    setExportError(error instanceof Error ? error.message : 'Failed to delete session.');
                                  });
                                }}
                                className="inline-flex items-center justify-center w-5 h-5 rounded-md border border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </th>
                        ))}

                        <th className="min-w-[96px] px-3 py-3 text-center bg-slate-950 border-l border-slate-700 whitespace-nowrap">
                          TOTAL PRESENT
                        </th>
                        <th className="min-w-[96px] px-3 py-3 text-center bg-slate-950 border-l border-slate-800 whitespace-nowrap">
                          TOTAL SESSIONS
                        </th>
                        <th className="min-w-[76px] px-3 py-3 text-center bg-slate-950 border-l border-slate-800 whitespace-nowrap">
                          %
                        </th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-800/70">
                      {matrix.rows.map((row, idx) => (
                        <tr key={row.staff.id} className="hover:bg-slate-800/35 transition-colors">
                          <td className="w-12 min-w-[48px] max-w-[48px] px-3 py-2.5 text-center font-mono tabular-nums text-slate-400 border-r border-slate-800/80">
                            {idx + 1}
                          </td>
                          <td className="w-24 min-w-[96px] max-w-[96px] px-3 py-2.5 font-mono tabular-nums font-semibold text-indigo-300 border-r border-slate-800/80 whitespace-nowrap">
                            {row.staff.id}
                          </td>
                          <td className="w-56 min-w-[210px] max-w-[240px] px-3 py-2.5 border-r border-slate-700">
                            <div className="font-semibold text-white truncate" title={row.staff.name}>
                              {formatDisplayName(row.staff.name)}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {row.staff.department}
                              {row.isHistoricalGhost ? ' · Historical Record' : ''}
                            </div>
                          </td>

                          {row.cells.map((cell, cellIdx) => {
                            const col = matrix.columns[cellIdx];
                            const meta = getStatusCellMeta(cell.status);
                            const effectiveRemark = (cell.remark || cell.record?.remark || '').trim();
                            const canClickCell = canManageAttendanceRecords && col.event.status !== 'ARCHIVED' && isCellManageable(cell.status);
                            const statusDetail =
                              cell.status === 'EXCUSED'
                                ? `${meta.label}${effectiveRemark ? `: ${effectiveRemark}` : ''}`
                                : cell.status === 'PRESENT' && cell.record
                                ? `${meta.label} · ${cell.record.formattedTime} (${cell.record.method})${effectiveRemark ? ` · Remark: ${effectiveRemark}` : ''}`
                                : `${meta.label}${effectiveRemark ? ` · Remark: ${effectiveRemark}` : ''}`;
                            const detailTitle = canClickCell
                              ? `${statusDetail} · ${col.event.name} — Click to manage attendance record`
                              : `${statusDetail} · ${col.event.name}`;

                            return (
                              <td
                                key={`${row.staff.id}__${col.event.id}`}
                                title={detailTitle}
                                aria-label={detailTitle}
                                className="px-2 py-2 text-center border-r border-slate-800/60"
                              >
                                {canClickCell ? (
                                  <button
                                    type="button"
                                    title={detailTitle}
                                    aria-label={`Manage attendance for ${formatDisplayName(row.staff.name)} in ${col.event.name} (${meta.label})`}
                                    onClick={() =>
                                      setActiveModalCell({
                                        eventId: col.event.id,
                                        staffId: row.staff.id
                                      })
                                    }
                                    className={`relative inline-flex items-center justify-center w-7 h-7 rounded-lg border font-bold text-xs cursor-pointer transition-all hover:ring-2 hover:ring-indigo-400/70 hover:scale-105 focus:outline-none focus:ring-2 focus:ring-indigo-400 ${meta.cellClass}`}
                                  >
                                    <span className="print:hidden">{meta.symbol}</span>
                                    <span className="hidden print:inline">{meta.printText}</span>
                                    {effectiveRemark && (
                                      <span
                                        className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-400 ring-2 ring-slate-900 print:hidden"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </button>
                                ) : (
                                  <span
                                    className={`relative inline-flex items-center justify-center w-7 h-7 rounded-lg border font-bold text-xs ${meta.cellClass}`}
                                  >
                                    <span className="print:hidden">{meta.symbol}</span>
                                    <span className="hidden print:inline">{meta.printText}</span>
                                    {effectiveRemark && (
                                      <span
                                        className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-indigo-400 ring-2 ring-slate-900 print:hidden"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </span>
                                )}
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
                No department data matches the current filters.
              </div>
            ) : (
              <>
                <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">
                      Attendance Comparison by Department
                    </h3>
                    <span className="text-xs text-slate-400 font-mono tabular-nums">
                      {matrix.summary.departments.length} {matrix.summary.departments.length === 1 ? 'department' : 'departments'}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="matrix-print-table w-full text-left text-xs text-slate-200">
                      <thead className="bg-slate-950 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                        <tr>
                          <th className="px-4 py-3">Department</th>
                          <th className="px-3 py-3 text-right">Staff</th>
                          <th className="px-3 py-3 text-right">Present</th>
                          <th className="px-3 py-3 text-right">Absent</th>
                          <th className="px-3 py-3 text-right">Open Sessions</th>
                          <th className="px-3 py-3 text-right">Eligible Sessions</th>
                          <th className="px-4 py-3 min-w-[160px]">Attendance Rate</th>
                          <th className="px-4 py-3 text-right no-print">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {matrix.summary.departments.map((dept) => {
                          const pct = dept.attendancePercentage ?? 0;
                          const isExpanded = expandedDepartment === dept.department;
                          return (
                            <tr key={dept.department} className="hover:bg-slate-800/35 transition-colors">
                              <td className="px-4 py-3 font-semibold text-white">{dept.department}</td>
                              <td className="px-3 py-3 text-right font-mono tabular-nums">{dept.staffCount}</td>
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
                                    {isExpanded ? 'Hide Staff' : 'View Staff'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedDepartment(dept.department);
                                      setExpandedDepartment(dept.department);
                                      setViewMode('MATRIX');
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
                                  >
                                    Filter Matrix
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

                {/* Staff-level detail per department (hidden until a department is explicitly selected) */}
                {expandedDepartment &&
                  matrix.summary.departments.some((dept) => dept.department === expandedDepartment) && (
                    <div id="reports-department-staff-detail" className="space-y-4">
                      {matrix.summary.departments
                        .filter((dept) => expandedDepartment === dept.department)
                        .map((dept) => {
                          const deptRows = matrix.rows.filter(
                            (r) => (r.staff.department || 'Not Specified') === dept.department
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
                                · {dept.staffCount} staff
                              </span>
                            </div>
                            <div className="text-xs text-slate-300 font-mono tabular-nums">
                              Present {dept.totalPresent} / {dept.totalEligibleSessions} {dept.totalEligibleSessions === 1 ? 'session' : 'sessions'} (
                              {dept.attendancePercentage !== null ? `${dept.attendancePercentage}%` : '—'})
                            </div>
                          </div>

                          <div className="overflow-x-auto">
                            <table className="matrix-print-table w-full text-left text-xs text-slate-300">
                              <thead className="bg-slate-950/40 border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                                <tr>
                                  <th className="px-4 py-2.5 w-12 text-center">No.</th>
                                  <th className="px-3 py-2.5 w-28">Staff ID</th>
                                  <th className="px-3 py-2.5">Staff Name</th>
                                  <th className="px-3 py-2.5">Position</th>
                                  <th className="px-3 py-2.5 text-right">Total Present</th>
                                  <th className="px-3 py-2.5 text-right">Total Sessions</th>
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
                  )}
              </>
            )}
          </div>
        )}

        {/* Print Signature Block */}
        {viewMode !== 'LOG_TRANSACTIONS' && (
          <div className="hidden print:block pt-8 text-slate-900">
            <div className="text-[10px] text-slate-600 mb-6">
              Matrix Legend: ✓ Present · E Excused / MC · ✕ Absent (Session Closed) · ○ Open Session · — Not Eligible · ? Unknown Historical Eligibility
            </div>
            <div className="grid grid-cols-2 gap-10 text-xs">
              <div>
                <p className="font-bold border-b border-slate-800 pb-1 mb-2">Prepared By (Secretariat):</p>
                <div className="h-14" />
                <p>Name: ___________________________</p>
                <p>Position: Attendance Secretariat</p>
                <p>Date: ___________________________</p>
              </div>
              <div>
                <p className="font-bold border-b border-slate-800 pb-1 mb-2">Verified By (Head of Department / Management):</p>
                <div className="h-14" />
                <p>Name: ___________________________</p>
                <p>Position: _________________________</p>
                <p>Date: ___________________________</p>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* VIEW 3: TRANSACTION LOG (Preserved) */}
      {viewMode === 'LOG_TRANSACTIONS' && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
          <div className="p-4 bg-slate-950/60 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-white">Real-Time Scan Transaction Log</h3>
            <span className="text-xs text-slate-400 font-mono tabular-nums">
              {filteredLogRecords.length} {filteredLogRecords.length === 1 ? 'transaction record' : 'transaction records'} found
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-300">
              <thead className="bg-slate-950 text-slate-400 font-semibold border-b border-slate-800 text-[11px]">
                <tr>
                  <th className="p-3.5 pl-5">Staff ID & Name</th>
                  <th className="p-3.5">Department</th>
                  <th className="p-3.5">Event / Session</th>
                  <th className="p-3.5">Scan Date & Time</th>
                  <th className="p-3.5">Method</th>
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
                          <div
                            className="font-medium text-white truncate"
                            title={eventNameMap.get(rec.eventId) || rec.eventName}
                          >
                            {eventNameMap.get(rec.eventId) || rec.eventName}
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
                        <td className="p-3.5 text-slate-300 font-mono text-[11px]">{rec.method}</td>
                        <td className="p-3.5 pr-5 text-right text-emerald-400 font-semibold">
                          Valid Record
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-slate-500 text-xs">
                      No scan records match the current search filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="p-3.5 bg-slate-950/60 border-t border-slate-800 flex flex-wrap justify-between items-center gap-3 text-xs text-slate-400">
            <div className="font-mono tabular-nums">
              Showing <strong className="text-white">{filteredLogRecords.length}</strong> of{' '}
              <strong className="text-white">{attendanceRecords.length}</strong> {attendanceRecords.length === 1 ? 'record' : 'records'}.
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
                <span>Clear Records</span>
              </button>
            )}
          </div>
        </div>
      )}
      {activeModalContext && (
        <AttendanceRecordModal
          staff={activeModalContext.staff}
          event={activeModalContext.event}
          sessionDateLabel={activeModalContext.sessionDateLabel}
          currentStatus={activeModalContext.cell.status}
          record={activeModalContext.cell.record}
          remark={activeModalContext.cell.remark}
          onClose={() => setActiveModalCell(null)}
          onManageRecord={handleManageAttendanceRecordAction}
          onLoadAuditHistory={handleLoadAttendanceAuditHistory}
        />
      )}
    </div>
  );
};
