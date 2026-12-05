import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  Calendar,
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
  resolveEventDate,
  resolveValidTimezone
} from '../utils/eventDate';
import { computeSingleEventSummary, getLastClosedEvent } from '../utils/eventContext';
import { formatDisplayName } from '../utils/staffUtils';
import {
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  normalizeManagedDepartments
} from '../utils/departmentManager';
import { fetchAuthorizedAttendanceReport } from '../services/reportExportService';
import { generateAttendanceReportPdf } from '../utils/attendanceReportPdf';
import {
  EVENT_CATEGORIES,
  UNCATEGORIZED_FILTER,
  UNCATEGORIZED_LABEL,
  eventMatchesCategoryFilter,
  filterByEventCategory,
  getCategoryFilterLabel,
  getEventCategoryLabel,
  summarizeMatrixByCategory,
  toFilenameSegment,
  type EventCategoryFilter
} from '../utils/eventCategory';
import {
  filterByActivityKey,
  groupEventsByActivity,
  normalizeActivityKey,
  toActivityFilenameSegment
} from '../utils/activityGroups';

interface ReportsViewProps {
  attendanceRecords: AttendanceRecord[];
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
  isDepartmentManager = false,
  managedDepartments = [],
  institutionId,
  institutionName,
  institutionTimezone,
  contextualReportRequest,
  onClearContextualReport,
  onGoToEvents,
  onStartNewSessionForActivity,
  onClearRecords
}) => {
  const tz = resolveValidTimezone(institutionTimezone);
  const normalizedManagedDepartments = useMemo(
    () => normalizeManagedDepartments(managedDepartments),
    [managedDepartments]
  );
  const isScopedDepartmentManager = isDepartmentManager && !isInstitutionAdmin;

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

  const [viewMode, setViewMode] = useState<ViewMode>('MATRIX');
  const [selectedDepartment, setSelectedDepartment] = useState<string>('ALL');
  const [selectedEventId, setSelectedEventId] = useState<string>('ALL');
  const [selectedCategory, setSelectedCategory] = useState<EventCategoryFilter>('ALL');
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

  // Progressive disclosure triggers
  const [isFiltersOpen, setIsFiltersOpen] = useState<boolean>(false);
  const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
  const [isBackupMenuOpen, setIsBackupMenuOpen] = useState<boolean>(false);
  const backupMenuRef = useRef<HTMLDivElement | null>(null);

  // Reset state cleanly on institution/timezone switch
  useEffect(() => {
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSelectedDepartment('ALL');
    setSelectedEventId('ALL');
    setSelectedCategory('ALL');
    setSelectedActivityKey('AUTO');
    setSearchTerm('');
    setExpandedDepartment(null);
    setExportError(null);
    setExportSuccess(null);
    setIsFiltersOpen(false);
    setIsSearchOpen(false);
    setIsBackupMenuOpen(false);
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
    setSelectedCategory('ALL');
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
    (selectedCategory !== 'ALL' ? 1 : 0) +
    (selectedEventId !== 'ALL' ? 1 : 0) +
    (isCustomDateRange ? 1 : 0) +
    (searchTerm.trim() ? 1 : 0);

  const lastClosedEvent = useMemo(
    () =>
      getLastClosedEvent(
        scopedEvents.filter((ev) => eventMatchesCategoryFilter(ev, selectedCategory))
      ),
    [scopedEvents, selectedCategory]
  );

  const lastClosedSummary = useMemo(() => {
    if (!lastClosedEvent) return null;
    return computeSingleEventSummary({
      event: lastClosedEvent,
      staffList: scopedStaffList,
      attendanceRecords: scopedAttendanceRecords
    });
  }, [lastClosedEvent, scopedStaffList, scopedAttendanceRecords]);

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
      isCustomDateRange
    }),
    [selectedDepartment, selectedEventId, effectiveStartDate, effectiveEndDate, searchTerm, isCustomDateRange]
  );

  // Activity-type (category) scoping applied on top of role scoping
  const categoryScoped = useMemo(
    () =>
      filterByEventCategory({
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        category: selectedCategory
      }),
    [scopedEvents, scopedAttendanceRecords, selectedCategory]
  );

  // Recurring activity groups (e.g. "Perhimpunan Mingguan", "Mesyuarat Jabatan Pengajian Am")
  const activityGroups = useMemo(
    () =>
      groupEventsByActivity({
        events: categoryScoped.events,
        attendanceRecords: categoryScoped.attendanceRecords,
        timezone: tz
      }),
    [categoryScoped, tz]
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
        events: categoryScoped.events,
        attendanceRecords: categoryScoped.attendanceRecords,
        activityKey: effectiveActivityKey
      }),
    [categoryScoped, effectiveActivityKey]
  );

  // Drop a selected session that no longer belongs to the chosen activity type
  useEffect(() => {
    if (selectedEventId === 'ALL' || selectedCategory === 'ALL') return;
    const ev = scopedEvents.find((item) => item.id === selectedEventId);
    if (ev && !eventMatchesCategoryFilter(ev, selectedCategory)) {
      setSelectedEventId('ALL');
      if (onClearContextualReport) onClearContextualReport();
    }
  }, [selectedCategory, selectedEventId, scopedEvents, onClearContextualReport]);

  // All-category matrix: source for the per-activity-type breakdown and department list
  const allCategoryMatrix = useMemo(
    () =>
      buildAttendanceMatrix({
        staffList: scopedStaffList,
        events: scopedEvents,
        attendanceRecords: scopedAttendanceRecords,
        timezone: tz,
        filters: matrixFilters
      }),
    [scopedStaffList, scopedEvents, scopedAttendanceRecords, tz, matrixFilters]
  );

  const matrix = useMemo(
    () =>
      selectedCategory === 'ALL' && effectiveActivityKey === 'ALL'
        ? allCategoryMatrix
        : buildAttendanceMatrix({
            staffList: scopedStaffList,
            events: activityScoped.events,
            attendanceRecords: activityScoped.attendanceRecords,
            timezone: tz,
            filters: {
              ...matrixFilters,
              hideIneligibleStaff: effectiveActivityKey !== 'ALL'
            }
          }),
    [
      selectedCategory,
      effectiveActivityKey,
      allCategoryMatrix,
      scopedStaffList,
      activityScoped,
      tz,
      matrixFilters
    ]
  );

  const categoryBreakdown = useMemo(
    () => summarizeMatrixByCategory(allCategoryMatrix),
    [allCategoryMatrix]
  );

  const hasUncategorizedEvents = useMemo(
    () => scopedEvents.some((ev) => eventMatchesCategoryFilter(ev, UNCATEGORIZED_FILTER)),
    [scopedEvents]
  );

  const scopedAvailableDepartments = useMemo(() => {
    if (!isScopedDepartmentManager) return allCategoryMatrix.availableDepartments;
    return allCategoryMatrix.availableDepartments.filter((dept) =>
      isDepartmentInManagedScope(normalizedManagedDepartments, dept)
    );
  }, [allCategoryMatrix.availableDepartments, isScopedDepartmentManager, normalizedManagedDepartments]);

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
    setSelectedCategory('ALL');
    setSelectedActivityKey('AUTO');
    setSearchTerm('');
    setDateContextAnchor(new Date());
    if (onClearContextualReport) onClearContextualReport();
  };

  const handleSelectSingleEventReport = (eventId: string) => {
    setSelectedEventId(eventId);
    setSelectedDepartment('ALL');
    setCustomStartDate(null);
    setCustomEndDate(null);
    setSearchTerm('');
    setViewMode('MATRIX');
  };

  const applyCategoryToReportData = <T extends { events: EventItem[]; attendanceRecords: AttendanceRecord[] }>(
    reportData: T
  ): T => {
    const byCategory =
      selectedCategory === 'ALL'
        ? { events: reportData.events, attendanceRecords: reportData.attendanceRecords }
        : filterByEventCategory({
            events: reportData.events,
            attendanceRecords: reportData.attendanceRecords,
            category: selectedCategory
          });
    const byActivity =
      effectiveActivityKey === 'ALL'
        ? byCategory
        : filterByActivityKey({
            events: byCategory.events,
            attendanceRecords: byCategory.attendanceRecords,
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
        `Sesi baharu untuk "${activeActivityGroup.name}" telah dibuka. Lajur baharu kini sedia dalam laporan.`
      );
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal membuka sesi baharu bagi aktiviti ini.'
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
        reportData: applyCategoryToReportData(reportData),
        mode: pdfMode,
        categoryLabel:
          selectedCategory === 'ALL' ? undefined : getCategoryFilterLabel(selectedCategory),
        activityLabel: activeActivityGroup?.name,
        filters: {
          department: selectedDepartment,
          eventId: selectedEventId,
          startDate: isCustomDateRange ? effectiveStartDate : '',
          endDate: isCustomDateRange ? effectiveEndDate : '',
          searchTerm,
          isCustomDateRange,
          hideIneligibleStaff: effectiveActivityKey !== 'ALL'
        },
        download: true
      });
      setExportSuccess(
        `Laporan PDF ${result.filename} (${result.totalPages} halaman) berjaya dimuat turun.`
      );
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal menjana laporan PDF kehadiran.'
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
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
      const stamp = getCurrentDateInTimezone(reportData.metadata.timezone);
      const filename = `Backup_Semua_Kehadiran_${safeInst}_${stamp}.csv`;
      triggerFileDownload(csv, filename, 'text/csv;charset=utf-8;');
      setExportSuccess(`Sandaran CSV institusi ${filename} berjaya dimuat turun.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal memuat turun sandaran CSV institusi.'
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
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
      const stamp = getCurrentDateInTimezone(reportData.metadata.timezone);
      const filename = `Backup_StaffAttend_${safeInst}_${stamp}.json`;
      triggerFileDownload(json, filename, 'application/json;charset=utf-8;');
      setExportSuccess(`Sandaran JSON institusi ${filename} berjaya dimuat turun.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal memuat turun sandaran JSON institusi.'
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
      const scopedReport = applyCategoryToReportData(reportData);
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
          hideIneligibleStaff: effectiveActivityKey !== 'ALL'
        }
      });
      const csv = exportMatrixToCSV({
        columns: authorizedMatrix.columns,
        rows: authorizedMatrix.rows
      });
      const safeInst = institutionId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'institusi';
      const deptSuffix =
        selectedDepartment !== 'ALL'
          ? `_${selectedDepartment.replace(/[^a-zA-Z0-9_-]/g, '_')}`
          : '';
      const filename = `Matriks_Kehadiran_${safeInst}${deptSuffix}${toFilenameSegment(selectedCategory)}${toActivityFilenameSegment(activeActivityGroup?.name)}_${effectiveStartDate}_ke_${effectiveEndDate}.csv`;
      triggerFileDownload(csv, filename, 'text/csv;charset=utf-8;');
      setExportSuccess(`Fail matriks CSV ${filename} berjaya dimuat turun.`);
    } catch (error) {
      setExportError(
        error instanceof Error
          ? error.message
          : 'Gagal mengeksport matriks kehadiran ke CSV.'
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
      ? 'Semua Acara / Sesi'
      : selectedEventObject?.name || selectedEventId;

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
              LAPORAN KEHADIRAN
            </h2>
            <p className="text-xs text-slate-400 font-mono tabular-nums">
              {institutionName || institutionId} · {tz}
              {isScopedDepartmentManager && normalizedManagedDepartments.length > 0
                ? ` · Skop Jabatan: ${normalizedManagedDepartments.join(', ')}`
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
                        ? 'Tiada rekod kehadiran untuk dieksport'
                        : 'Muat turun semua transaksi kehadiran dalam format CSV'
                    }
                    className="w-full text-left px-3.5 py-2.5 text-slate-200 hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Backup Semua (CSV)</span>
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

          <div className="flex flex-wrap items-center gap-2">
            {/* Search icon trigger */}
            <button
              id="reports-search-toggle-btn"
              type="button"
              aria-expanded={isSearchOpen || searchTerm.trim() !== ''}
              onClick={() => setIsSearchOpen((prev) => !prev)}
              title="Cari staf mengikut nama atau ID"
              className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                isSearchOpen || searchTerm.trim() !== ''
                  ? 'border-indigo-500/60 bg-indigo-500/20 text-indigo-200'
                  : 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            {/* Penapis trigger */}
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
              <span>Penapis</span>
              {activeFilterCount > 0 && (
                <span className="font-mono tabular-nums text-[11px]">({activeFilterCount})</span>
              )}
            </button>

            {viewMode !== 'LOG_TRANSACTIONS' && (
              <>
                <button
                  id="reports-print-btn"
                  type="button"
                  onClick={handlePrintReport}
                  className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5 text-indigo-300" />
                  <span>Cetak</span>
                </button>
                <button
                  id="reports-export-pdf-btn"
                  type="button"
                  onClick={handleExportPDF}
                  disabled={matrix.rows.length === 0 || isExporting !== null}
                  title={
                    matrix.rows.length === 0
                      ? 'Tiada baris data untuk dijana ke PDF'
                      : 'Muat turun laporan PDF kendiri yang boleh dikongsi tanpa log masuk'
                  }
                  className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isExporting === 'PDF' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>{isExporting === 'PDF' ? 'Menjana PDF...' : 'Muat Turun PDF'}</span>
                </button>
                <button
                  id="reports-export-matrix-csv-btn"
                  type="button"
                  onClick={handleExportFilteredMatrixCSV}
                  disabled={matrix.rows.length === 0 || isExporting !== null}
                  title={
                    matrix.rows.length === 0
                      ? 'Tiada baris data untuk dieksport mengikut tapisan semasa'
                      : 'Eksport paparan matriks semasa ke fail CSV'
                  }
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                >
                  {isExporting === 'MATRIX_CSV' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isExporting === 'MATRIX_CSV' ? 'Mengeksport...' : 'Eksport'}</span>
                </button>
              </>
            )}
          </div>
        </div>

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
              aria-label="Tutup mesej kejayaan eksport"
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
              aria-label="Tutup mesej ralat eksport"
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
                placeholder="Cari nama atau ID staf..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700 text-white text-xs pl-8 pr-8 py-2 rounded-xl focus:outline-none focus:border-indigo-500"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  aria-label="Kosongkan carian"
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {/* Department */}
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
                  <option value="ALL">
                    {isScopedDepartmentManager
                      ? `Semua Jabatan Seliaan (${scopedAvailableDepartments.length})`
                      : `Semua Jabatan (${scopedAvailableDepartments.length})`}
                  </option>
                  {scopedAvailableDepartments.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
              </div>

              {/* Activity Type (Category) */}
              <div className="space-y-1">
                <label htmlFor="reports-filter-category" className="block text-[11px] font-medium text-slate-400">
                  Jenis Aktiviti
                </label>
                <select
                  id="reports-filter-category"
                  value={selectedCategory}
                  onChange={(e) => setSelectedCategory(e.target.value as EventCategoryFilter)}
                  className="w-full bg-slate-950 border border-slate-700 text-white text-xs px-3 py-2 rounded-xl focus:outline-none focus:border-indigo-500 cursor-pointer"
                >
                  <option value="ALL">Semua Jenis Aktiviti</option>
                  {EVENT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                  {(hasUncategorizedEvents || selectedCategory === UNCATEGORIZED_FILTER) && (
                    <option value={UNCATEGORIZED_FILTER}>{UNCATEGORIZED_LABEL}</option>
                  )}
                </select>
              </div>

              {/* Event / Session */}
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

              {/* Date From */}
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

              {/* Date To */}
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
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
              <div className="font-mono tabular-nums">
                Julat: <strong className="text-slate-200">{formatShortDisplayDate(effectiveStartDate)}</strong> —{' '}
                <strong className="text-slate-200">{formatShortDisplayDate(effectiveEndDate)}</strong> ·{' '}
                {isCustomDateRange ? 'Tapisan manual' : 'Sejarah penuh automatik'}
              </div>
              <button
                id="reports-reset-filters-btn"
                type="button"
                onClick={handleResetFilters}
                disabled={activeFilterCount === 0}
                className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-200 text-xs font-medium transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Set Semula</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Contextual Summary / Default Last Closed Event Card */}
      {viewMode !== 'LOG_TRANSACTIONS' && (
        <div className="no-print">
          {selectedEventObject && selectedEventSummary ? (
            <div
              id="reports-contextual-event-summary"
              className="bg-slate-900 border border-indigo-500/40 rounded-2xl p-5 space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                    <span className="text-indigo-300 font-semibold">Laporan Acara Terpilih</span>
                    <span aria-hidden="true">·</span>
                    <span>{getEventCategoryLabel(selectedEventObject)}</span>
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
                  Semua Sejarah (Matriks Penuh)
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800 text-xs">
                <div>
                  <div className="text-slate-400">Jumlah Layak</div>
                  <div className="text-lg font-bold text-white font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalEligible !== null ? selectedEventSummary.totalEligible : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Jumlah Hadir</div>
                  <div className="text-lg font-bold text-emerald-400 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalPresent}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Jumlah Tidak Hadir</div>
                  <div className="text-lg font-bold text-rose-300 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.totalAbsent !== null ? selectedEventSummary.totalAbsent : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-400">Peratus Kehadiran</div>
                  <div className="text-lg font-bold text-indigo-300 font-mono tabular-nums mt-0.5">
                    {selectedEventSummary.attendancePercentage !== null
                      ? `${selectedEventSummary.attendancePercentage}%`
                      : '—'}
                  </div>
                </div>
              </div>
              {selectedEventSummary.totalUnknown > 0 && (
                <p className="text-[11px] text-amber-300/90">
                  Nota integriti data: {selectedEventSummary.totalUnknown} staf berstatus kelayakan sejarah tidak diketahui (?) dan tidak dikira sebagai tidak hadir.
                </p>
              )}
            </div>
          ) : lastClosedEvent && lastClosedSummary ? (
            <div
              id="reports-last-closed-card"
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 font-mono tabular-nums">
                  <span className="text-emerald-400 font-semibold">Acara Ditutup Terkini</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-indigo-400" />
                    {formatShortDisplayDate(resolveEventDate(lastClosedEvent, tz).date)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>CLOSED</span>
                </div>
                <h3 className="text-base sm:text-lg font-bold text-white">{lastClosedEvent.name}</h3>
                <p className="text-xs text-slate-400 font-mono tabular-nums">
                  {lastClosedSummary.totalPresent} hadir
                  {lastClosedSummary.totalEligible !== null
                    ? ` daripada ${lastClosedSummary.totalEligible} layak (${lastClosedSummary.attendancePercentage ?? 0}%)`
                    : ''}
                </p>
              </div>

              <button
                id="reports-last-closed-view-btn"
                type="button"
                onClick={() => handleSelectSingleEventReport(lastClosedEvent.id)}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Lihat Laporan</span>
              </button>
            </div>
          ) : (
            <div
              id="reports-no-closed-event-empty"
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-white">Belum ada acara yang ditutup</h3>
                <p className="text-xs text-slate-400">
                  Ringkasan acara terkini akan dipaparkan di sini selepas acara ditutup. Matriks sejarah penuh sedia dipaparkan di bawah.
                </p>
              </div>
              <button
                type="button"
                onClick={onGoToEvents}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer self-start sm:self-auto whitespace-nowrap shrink-0"
              >
                Ke Pengurusan Acara
              </button>
            </div>
          )}
        </div>
      )}

      {/* Per-Activity-Type Breakdown */}
      {viewMode !== 'LOG_TRANSACTIONS' && selectedEventId === 'ALL' && categoryBreakdown.length > 0 && (
        <div
          id="reports-category-breakdown"
          className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3 no-print"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">Kehadiran Mengikut Jenis Aktiviti</h3>
            <span className="text-[11px] text-slate-500">
              Klik kad untuk menapis laporan. Mengikut tapisan jabatan & tarikh semasa.
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {categoryBreakdown.map((item) => {
              const isActive = selectedCategory === item.filter;
              return (
                <button
                  key={item.filter}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedCategory(isActive ? 'ALL' : item.filter)}
                  className={`text-left rounded-xl border px-3 py-2.5 transition-colors cursor-pointer ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-600/20'
                      : 'border-slate-800 bg-slate-950 hover:border-slate-600'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-slate-300 truncate">{item.label}</div>
                  <div className="text-lg font-bold text-indigo-300 font-mono tabular-nums mt-0.5">
                    {item.attendancePercentage !== null ? `${item.attendancePercentage}%` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                    {item.totalSessions} sesi · {item.totalPresent}/{item.totalEligible} hadir
                  </div>
                </button>
              );
            })}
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
              <h3 className="text-sm font-bold text-white">Laporan Mengikut Aktiviti</h3>
              <p className="text-[11px] text-slate-400">
                {activeActivityGroup
                  ? `Memaparkan senarai staf layak bagi "${activeActivityGroup.name}". Sesi baharu aktiviti ini akan ditambah sebagai lajur di sebelah kanan.`
                  : 'Memaparkan gabungan semua aktiviti.'}
              </p>
            </div>
            {activeActivityGroup && onStartNewSessionForActivity && (isInstitutionAdmin || isDepartmentManager) && (
              <button
                id="reports-start-new-session-btn"
                type="button"
                disabled={isStartingNewSession}
                onClick={() => void handleStartNewSessionClick()}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isStartingNewSession ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>{isStartingNewSession ? 'Membuka Sesi...' : 'Buka Sesi Baharu'}</span>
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
                      title="Sesi sedang dibuka"
                    />
                  )}
                  <span>{group.name}</span>
                  <span
                    className={`font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded-md ${
                      isActive ? 'bg-indigo-500/50 text-indigo-100' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {group.sessionCount} sesi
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
                Semua Aktiviti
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
                <strong>Jenis:</strong> {getCategoryFilterLabel(selectedCategory)} ·{' '}
                {activeActivityGroup && (
                  <>
                    <strong>Aktiviti:</strong> {activeActivityGroup.name} ·{' '}
                  </>
                )}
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

        {/* VIEW 1: ATTENDANCE MATRIX */}
        {viewMode === 'MATRIX' && (
          <div className="space-y-3">
            {/* Compact Inline Matrix Context & Legend */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs text-slate-400 no-print">
              <div className="font-mono tabular-nums">
                <strong className="text-slate-200">{matrix.summary.totalStaff}</strong> staf ·{' '}
                <strong className="text-slate-200">{matrix.summary.totalEvents}</strong> sesi ·{' '}
                <strong className="text-emerald-400">{matrix.summary.totalAttendanceRecords}</strong> hadir
                {matrix.summary.averageAttendancePercentage !== null
                  ? ` · Purata ${matrix.summary.averageAttendancePercentage}%`
                  : ''}
                <span className="text-slate-500">
                  {' '}
                  ({formatShortDisplayDate(effectiveStartDate)} — {formatShortDisplayDate(effectiveEndDate)})
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1">
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Hadir</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <X className="w-3.5 h-3.5 text-rose-400" />
                  <span>Tidak Hadir</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <CircleDashed className="w-3.5 h-3.5 text-sky-400" />
                  <span>Dibuka</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Minus className="w-3.5 h-3.5 text-slate-500" />
                  <span>Tidak Layak</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <HelpCircle className="w-3.5 h-3.5 text-amber-300/80" />
                  <span>Tidak Diketahui</span>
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
                {activeFilterCount > 0 && (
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
                        <th className="bg-slate-950 w-12 min-w-[48px] max-w-[48px] px-3 py-3 text-center border-r border-slate-800/80">
                          NO.
                        </th>
                        <th className="bg-slate-950 w-24 min-w-[96px] max-w-[96px] px-3 py-3 border-r border-slate-800/80">
                          ID STAF
                        </th>
                        <th className="bg-slate-950 w-56 min-w-[210px] max-w-[240px] px-3 py-3 border-r border-slate-700">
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
