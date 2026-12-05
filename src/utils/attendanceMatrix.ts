import type { AttendanceRecord, AttendanceRemarkRecord, EventItem, Staff } from '../types.ts';
import { sanitizeCSVCell } from './csvHelper.ts';
import {
  formatDateInTimezone,
  formatShortDisplayDate,
  getCurrentDateInTimezone,
  resolveEventDate,
  resolveValidTimezone
} from './eventDate.ts';
import { selectAudienceStaff } from './sessionAudience.ts';

export type MatrixCellStatus =
  | 'PRESENT'
  | 'ABSENT'
  | 'EXCUSED'
  | 'OPEN_EMPTY'
  | 'NOT_ELIGIBLE'
  | 'UNKNOWN';

export function isCellManageable(status: MatrixCellStatus): boolean {
  return (
    status === 'PRESENT' ||
    status === 'EXCUSED' ||
    status === 'ABSENT' ||
    status === 'OPEN_EMPTY'
  );
}

export function hasManualAttendanceOverride(record?: AttendanceRecord): boolean {
  if (!record) return false;
  return Boolean(
    record.isManualOverride === true ||
      record.method === 'MANUAL_OVERRIDE' ||
      record.attendanceStatus === 'EXCUSED' ||
      record.originalScan
  );
}

export interface MatrixEventColumn {
  event: EventItem;
  resolvedDate: string | null;
  dateSource: 'explicit' | 'createdAt_fallback' | 'none';
  sameDateIndex: number | null;
  sameDateTotal: number;
  shortDateLabel: string;
  columnHeaderDateLabel: string;
}

export interface MatrixCell {
  status: MatrixCellStatus;
  record?: AttendanceRecord;
  remark?: string;
  remarkRecord?: AttendanceRemarkRecord;
}

export interface MatrixStaffRow {
  staff: Staff;
  isHistoricalGhost: boolean;
  cells: MatrixCell[];
  totalPresent: number;
  totalAbsent: number;
  totalOpenEmpty: number;
  totalNotEligible: number;
  totalUnknown: number;
  totalEligibleSessions: number;
  attendancePercentage: number | null;
}

export interface DepartmentSummary {
  department: string;
  staffCount: number;
  totalPresent: number;
  totalAbsent: number;
  totalOpenEmpty: number;
  totalUnknown: number;
  totalEligibleSessions: number;
  attendancePercentage: number | null;
}

export interface AttendanceMatrixSummary {
  totalStaff: number;
  totalEvents: number;
  totalAttendanceRecords: number;
  totalEligibleOpportunities: number;
  totalAbsent: number;
  totalOpenEmpty: number;
  totalUnknown: number;
  averageAttendancePercentage: number | null;
  departments: DepartmentSummary[];
}

export interface MatrixFilterOptions {
  department: string; // 'ALL' or department name
  eventId: string; // 'ALL' or event ID
  startDate: string; // YYYY-MM-DD or ''
  endDate: string; // YYYY-MM-DD or ''
  searchTerm: string;
  isCustomDateRange?: boolean;
  /** When true, hides staff who are NOT_ELIGIBLE across every column in the matrix. */
  hideIneligibleStaff?: boolean;
}

export interface AttendanceMatrixResult {
  columns: MatrixEventColumn[];
  rows: MatrixStaffRow[];
  summary: AttendanceMatrixSummary;
  availableDepartments: string[];
  availableEvents: Array<{ event: EventItem; resolvedDate: string | null }>;
}

export function resolveDateRangeBounds(params: {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  timezone?: string | null;
  now?: Date;
}): { earliestDate: string; currentDate: string } {
  const tz = resolveValidTimezone(params.timezone);
  const currentDate = getCurrentDateInTimezone(tz, params.now);

  const eventIdsWithRecords = new Set(params.attendanceRecords.map((r) => r.eventId));
  const candidateDates: string[] = [];

  for (const event of params.events) {
    if (event.status === 'DRAFT' && !eventIdsWithRecords.has(event.id)) continue;
    const { date } = resolveEventDate(event, tz);
    if (date) candidateDates.push(date);
  }

  for (const rec of params.attendanceRecords) {
    const recDate = formatDateInTimezone(rec.timestamp, tz);
    if (recDate) candidateDates.push(recDate);
  }

  if (candidateDates.length === 0) {
    return { earliestDate: currentDate, currentDate };
  }

  candidateDates.sort();
  return {
    earliestDate: candidateDates[0],
    currentDate
  };
}

export function buildMatrixEventColumns(params: {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  timezone?: string | null;
  startDate?: string;
  endDate?: string;
  selectedEventId?: string;
  isCustomDateRange?: boolean;
}): MatrixEventColumn[] {
  const tz = resolveValidTimezone(params.timezone);
  const eventIdsWithRecords = new Set(params.attendanceRecords.map((r) => r.eventId));

  const recordDatesByEvent = new Map<string, Set<string>>();
  for (const rec of params.attendanceRecords) {
    const recDate = formatDateInTimezone(rec.timestamp, tz);
    if (!recDate) continue;
    if (!recordDatesByEvent.has(rec.eventId)) {
      recordDatesByEvent.set(rec.eventId, new Set());
    }
    recordDatesByEvent.get(rec.eventId)!.add(recDate);
  }

  const filtered = params.events
    .filter((event) => event.status !== 'DRAFT' || eventIdsWithRecords.has(event.id))
    .map((event) => {
      const resolved = resolveEventDate(event, tz);
      return {
        event,
        resolvedDate: resolved.date,
        dateSource: resolved.source
      };
    })
    .filter(({ event, resolvedDate }) => {
      if (params.selectedEventId && params.selectedEventId !== 'ALL' && event.id !== params.selectedEventId) {
        return false;
      }

      if (resolvedDate) {
        if (params.startDate && resolvedDate < params.startDate) return false;
        if (params.endDate && resolvedDate > params.endDate) return false;
        return true;
      }

      // Historical event without resolvable date
      if (!params.isCustomDateRange) return true;
      const dates = recordDatesByEvent.get(event.id);
      if (!dates || dates.size === 0) return false;
      return Array.from(dates).some(
        (d) => (!params.startDate || d >= params.startDate) && (!params.endDate || d <= params.endDate)
      );
    });

  filtered.sort((a, b) => {
    const dateA = a.resolvedDate ?? '9999-99-99';
    const dateB = b.resolvedDate ?? '9999-99-99';
    if (dateA !== dateB) return dateA.localeCompare(dateB);

    const timeA = new Date(a.event.openedAt || a.event.createdAt || 0).getTime() || 0;
    const timeB = new Date(b.event.openedAt || b.event.createdAt || 0).getTime() || 0;
    if (timeA !== timeB) return timeA - timeB;

    return a.event.id.localeCompare(b.event.id);
  });

  const dateCounts = new Map<string, number>();
  for (const item of filtered) {
    if (!item.resolvedDate) continue;
    dateCounts.set(item.resolvedDate, (dateCounts.get(item.resolvedDate) || 0) + 1);
  }

  const dateSeen = new Map<string, number>();
  return filtered.map((item) => {
    const d = item.resolvedDate;
    const totalForDate = d ? dateCounts.get(d) || 1 : 1;
    let sameDateIndex: number | null = null;
    if (d && totalForDate > 1) {
      const nextIndex = (dateSeen.get(d) || 0) + 1;
      dateSeen.set(d, nextIndex);
      sameDateIndex = nextIndex;
    }

    const shortDateLabel = formatShortDisplayDate(d);
    const columnHeaderDateLabel =
      sameDateIndex !== null ? `${shortDateLabel} · S${sameDateIndex}` : shortDateLabel;

    return {
      event: item.event,
      resolvedDate: d,
      dateSource: item.dateSource,
      sameDateIndex,
      sameDateTotal: totalForDate,
      shortDateLabel,
      columnHeaderDateLabel
    };
  });
}

export function resolveCellStatus(params: {
  staff: Staff;
  isHistoricalGhost: boolean;
  event: EventItem;
  record?: AttendanceRecord;
  remarkRecord?: AttendanceRemarkRecord;
  currentEligibleCount?: number;
}): MatrixCell {
  const { staff, isHistoricalGhost, event, record, remarkRecord, currentEligibleCount } = params;

  const resolvedRemark =
    (typeof remarkRecord?.remark === 'string' && remarkRecord.remark.trim()) ||
    (typeof record?.remark === 'string' && record.remark.trim()) ||
    undefined;

  const attachRemark = (cell: MatrixCell): MatrixCell => ({
    ...cell,
    ...(resolvedRemark ? { remark: resolvedRemark } : {}),
    ...(remarkRecord ? { remarkRecord } : {})
  });

  // A remark-only record (without valid scan/override proof) must NEVER be interpreted as PRESENT.
  const isValidAttendanceProof = Boolean(
    record &&
      (record.attendanceStatus === 'EXCUSED' ||
        record.attendanceStatus === 'PRESENT' ||
        Boolean(record.method))
  );

  if (isValidAttendanceProof && record?.attendanceStatus === 'EXCUSED') {
    return attachRemark({ status: 'EXCUSED', record });
  }
  if (isValidAttendanceProof && record) {
    return attachRemark({ status: 'PRESENT', record });
  }

  if (isHistoricalGhost) {
    return attachRemark({ status: 'UNKNOWN' });
  }

  // Historical or DRAFT events without a reliable activation snapshot must never fabricate absence.
  if (
    event.status === 'DRAFT' ||
    typeof event.audienceSnapshotCount !== 'number' ||
    !event.openedAt
  ) {
    return attachRemark({ status: 'UNKNOWN' });
  }

  const openedMs = new Date(event.openedAt).getTime();
  const staffUpdatedMs = staff.updatedAt ? new Date(staff.updatedAt).getTime() : Number.NaN;
  const staffUnchangedSinceOpen =
    !Number.isNaN(openedMs) && !Number.isNaN(staffUpdatedMs) && staffUpdatedMs <= openedMs;

  const snapshotMatchesCurrentDirectory =
    typeof currentEligibleCount === 'number' &&
    currentEligibleCount === event.audienceSnapshotCount;

  // When targetDepartments is undefined on a snapshot event, we can only verify eligibility
  // if the active staff directory size still matches the exact snapshot count.
  if (event.targetDepartments === undefined) {
    if (!snapshotMatchesCurrentDirectory) {
      return attachRemark({ status: 'UNKNOWN' });
    }
    if (staff.status !== 'ACTIVE') {
      return attachRemark({ status: 'NOT_ELIGIBLE' });
    }
    return attachRemark({ status: event.status === 'OPEN' ? 'OPEN_EMPTY' : 'ABSENT' });
  }

  if (!snapshotMatchesCurrentDirectory && !staffUnchangedSinceOpen) {
    return attachRemark({ status: 'UNKNOWN' });
  }

  if (staff.status !== 'ACTIVE') {
    return attachRemark({ status: 'NOT_ELIGIBLE' });
  }

  if (Array.isArray(event.targetDepartments)) {
    const cleanDept = staff.department.trim();
    if (!event.targetDepartments.includes(cleanDept)) {
      return attachRemark({ status: 'NOT_ELIGIBLE' });
    }
  }

  return attachRemark({ status: event.status === 'OPEN' ? 'OPEN_EMPTY' : 'ABSENT' });
}

export function buildAttendanceMatrix(params: {
  staffList: Staff[];
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  attendanceRemarks?: AttendanceRemarkRecord[];
  timezone?: string | null;
  filters: MatrixFilterOptions;
}): AttendanceMatrixResult {
  const { staffList, events, attendanceRecords, attendanceRemarks = [], timezone, filters } = params;
  const tz = resolveValidTimezone(timezone);

  const columns = buildMatrixEventColumns({
    events,
    attendanceRecords,
    timezone: tz,
    startDate: filters.startDate,
    endDate: filters.endDate,
    selectedEventId: filters.eventId,
    isCustomDateRange: filters.isCustomDateRange
  });

  // Lookup map: `${eventId}__${staffId}` -> AttendanceRecord
  const recordLookup = new Map<string, AttendanceRecord>();
  for (const rec of attendanceRecords) {
    const key = `${rec.eventId}__${rec.staffId}`;
    if (!recordLookup.has(key)) {
      recordLookup.set(key, rec);
    }
  }

  // Independent remark lookup map: `${eventId}__${staffId}` -> AttendanceRemarkRecord
  const remarkLookup = new Map<string, AttendanceRemarkRecord>();
  for (const rem of attendanceRemarks) {
    const key = `${rem.eventId}__${rem.staffId}`;
    if (!remarkLookup.has(key)) {
      remarkLookup.set(key, rem);
    }
  }

  // Merge current staffList + any historical staff present in attendanceRecords but absent from directory
  const staffMap = new Map<string, { staff: Staff; isHistoricalGhost: boolean }>();
  for (const staff of staffList) {
    staffMap.set(staff.id, { staff, isHistoricalGhost: false });
  }
  for (const rec of attendanceRecords) {
    if (!staffMap.has(rec.staffId)) {
      staffMap.set(rec.staffId, {
        staff: {
          id: rec.staffId,
          institutionId: rec.institutionId,
          name: rec.staffName,
          department: rec.staffDepartment || 'Not Specified',
          position: 'Historical Record',
          email: '',
          status: 'INACTIVE'
        },
        isHistoricalGhost: true
      });
    }
  }

  const allStaffEntries = Array.from(staffMap.values());

  // Precompute current eligible count per event for reliable snapshot consistency checking
  const activeStaffOnly = staffList.filter((s) => s.status === 'ACTIVE');
  const currentEligibleCountByEvent = new Map<string, number>();
  for (const col of columns) {
    if (col.event.targetDepartments === undefined) {
      currentEligibleCountByEvent.set(col.event.id, activeStaffOnly.length);
    } else {
      const eligible = selectAudienceStaff(activeStaffOnly, col.event.targetDepartments ?? null);
      currentEligibleCountByEvent.set(col.event.id, eligible.length);
    }
  }

  // Apply staff-level filters (Department + Search)
  const searchLower = filters.searchTerm.trim().toLowerCase();
  const filteredStaffEntries = allStaffEntries.filter(({ staff }) => {
    if (filters.department !== 'ALL' && staff.department !== filters.department) {
      return false;
    }
    if (searchLower) {
      const matches =
        staff.name.toLowerCase().includes(searchLower) ||
        staff.id.toLowerCase().includes(searchLower) ||
        staff.department.toLowerCase().includes(searchLower) ||
        (staff.position || '').toLowerCase().includes(searchLower);
      if (!matches) return false;
    }
    return true;
  });

  // Stable sort: Department -> Staff ID
  filteredStaffEntries.sort((a, b) => {
    const deptCmp = a.staff.department.localeCompare(b.staff.department);
    if (deptCmp !== 0) return deptCmp;
    return a.staff.id.localeCompare(b.staff.id);
  });

  const computedRows: MatrixStaffRow[] = filteredStaffEntries.map(({ staff, isHistoricalGhost }) => {
    let totalPresent = 0;
    let totalAbsent = 0;
    let totalExcused = 0;
    let totalOpenEmpty = 0;
    let totalNotEligible = 0;
    let totalUnknown = 0;

    const cells: MatrixCell[] = columns.map((col) => {
      const cellKey = `${col.event.id}__${staff.id}`;
      const record = recordLookup.get(cellKey);
      const remarkRecord = remarkLookup.get(cellKey);
      const cell = resolveCellStatus({
        staff,
        isHistoricalGhost,
        event: col.event,
        record,
        remarkRecord,
        currentEligibleCount: currentEligibleCountByEvent.get(col.event.id)
      });

      if (cell.status === 'PRESENT') totalPresent += 1;
      else if (cell.status === 'ABSENT') totalAbsent += 1;
      else if (cell.status === 'EXCUSED') totalExcused += 1;
      else if (cell.status === 'OPEN_EMPTY') totalOpenEmpty += 1;
      else if (cell.status === 'NOT_ELIGIBLE') totalNotEligible += 1;
      else totalUnknown += 1;

      return cell;
    });

    const totalEligibleSessions = totalPresent + totalAbsent + totalOpenEmpty;
    const attendancePercentage =
      totalEligibleSessions > 0 ? Math.round((totalPresent / totalEligibleSessions) * 100) : null;

    return {
      staff,
      isHistoricalGhost,
      cells,
      totalPresent,
      totalAbsent,
      totalOpenEmpty,
      totalNotEligible,
      totalUnknown,
      totalEligibleSessions,
      attendancePercentage
    };
  });

  const rows: MatrixStaffRow[] =
    filters.hideIneligibleStaff && columns.length > 0
      ? computedRows.filter((row) => row.cells.some((cell) => cell.status !== 'NOT_ELIGIBLE'))
      : computedRows;

  // Department summaries & overall summary derived directly from the filtered rows
  const deptAcc = new Map<string, DepartmentSummary>();
  let totalAttendanceRecords = 0;
  let totalEligibleOpportunities = 0;
  let totalAbsent = 0;
  let totalOpenEmpty = 0;
  let totalUnknown = 0;

  for (const row of rows) {
    totalAttendanceRecords += row.totalPresent;
    totalEligibleOpportunities += row.totalEligibleSessions;
    totalAbsent += row.totalAbsent;
    totalOpenEmpty += row.totalOpenEmpty;
    totalUnknown += row.totalUnknown;

    const deptName = row.staff.department || 'Not Specified';
    if (!deptAcc.has(deptName)) {
      deptAcc.set(deptName, {
        department: deptName,
        staffCount: 0,
        totalPresent: 0,
        totalAbsent: 0,
        totalOpenEmpty: 0,
        totalUnknown: 0,
        totalEligibleSessions: 0,
        attendancePercentage: null
      });
    }
    const d = deptAcc.get(deptName)!;
    d.staffCount += 1;
    d.totalPresent += row.totalPresent;
    d.totalAbsent += row.totalAbsent;
    d.totalOpenEmpty += row.totalOpenEmpty;
    d.totalUnknown += row.totalUnknown;
    d.totalEligibleSessions += row.totalEligibleSessions;
  }

  const departments = Array.from(deptAcc.values())
    .map((d) => ({
      ...d,
      attendancePercentage:
        d.totalEligibleSessions > 0
          ? Math.round((d.totalPresent / d.totalEligibleSessions) * 100)
          : null
    }))
    .sort((a, b) => a.department.localeCompare(b.department));

  const availableDepartments = Array.from(
    new Set(allStaffEntries.map(({ staff }) => staff.department).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const eventIdsWithRecords = new Set(attendanceRecords.map((r) => r.eventId));
  const availableEvents = events
    .filter((ev) => ev.status !== 'DRAFT' || eventIdsWithRecords.has(ev.id))
    .map((ev) => ({
      event: ev,
      resolvedDate: resolveEventDate(ev, tz).date
    }))
    .sort((a, b) => {
      const dateA = a.resolvedDate ?? '0000-00-00';
      const dateB = b.resolvedDate ?? '0000-00-00';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return new Date(b.event.createdAt || 0).getTime() - new Date(a.event.createdAt || 0).getTime();
    });

  return {
    columns,
    rows,
    summary: {
      totalStaff: rows.length,
      totalEvents: columns.length,
      totalAttendanceRecords,
      totalEligibleOpportunities,
      totalAbsent,
      totalOpenEmpty,
      totalUnknown,
      averageAttendancePercentage:
        totalEligibleOpportunities > 0
          ? Math.round((totalAttendanceRecords / totalEligibleOpportunities) * 100)
          : null,
      departments
    },
    availableDepartments,
    availableEvents
  };
}

export function formatMatrixCellExportValue(status: MatrixCellStatus): string {
  switch (status) {
    case 'PRESENT':
      return 'PRESENT';
    case 'EXCUSED':
      return 'EXCUSED';
    case 'ABSENT':
      return 'ABSENT';
    case 'OPEN_EMPTY':
      return 'OPEN';
    case 'NOT_ELIGIBLE':
      return 'NOT ELIGIBLE';
    case 'UNKNOWN':
      return 'UNKNOWN';
  }
}

export function exportMatrixToCSV(params: {
  columns: MatrixEventColumn[];
  rows: MatrixStaffRow[];
}): string {
  const { columns, rows } = params;

  const eventHeaders = columns.map((col) => {
    const datePart = col.resolvedDate || 'Date Not Specified';
    const seqPart = col.sameDateIndex !== null ? ` (S${col.sameDateIndex})` : '';
    return `"${sanitizeCSVCell(`${datePart}${seqPart} - ${col.event.name}`)}"`;
  });

  const headers = [
    '"No."',
    '"Staff ID"',
    '"Staff Name"',
    '"Department"',
    '"Position"',
    ...eventHeaders,
    '"Total Present"',
    '"Total Sessions"',
    '"Attendance Rate (%)"'
  ];

  const csvRows = rows.map((row, idx) => {
    const pctText = row.attendancePercentage === null ? '-' : `${row.attendancePercentage}%`;
    const cells = row.cells.map((c) => `"${sanitizeCSVCell(formatMatrixCellExportValue(c.status))}"`);
    return [
      `"${idx + 1}"`,
      `"${sanitizeCSVCell(row.staff.id)}"`,
      `"${sanitizeCSVCell(row.staff.name)}"`,
      `"${sanitizeCSVCell(row.staff.department)}"`,
      `"${sanitizeCSVCell(row.staff.position)}"`,
      ...cells,
      `"${row.totalPresent}"`,
      `"${row.totalEligibleSessions}"`,
      `"${sanitizeCSVCell(pctText)}"`
    ].join(',');
  });

  return [headers.join(','), ...csvRows].join('\n');
}

export function exportAllRecordsCSV(params: {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  timezone?: string | null;
}): string {
  const tz = resolveValidTimezone(params.timezone);
  const eventMap = new Map<string, EventItem>();
  for (const ev of params.events) {
    eventMap.set(ev.id, ev);
  }

  const headers = [
    '"Record ID"',
    '"Event ID"',
    '"Event Date"',
    '"Event Name"',
    '"Staff ID"',
    '"Staff Name"',
    '"Department"',
    '"Scan Date"',
    '"Scan Time"',
    '"Method"'
  ];

  const rows = params.attendanceRecords.map((rec) => {
    const ev = eventMap.get(rec.eventId);
    const eventDate = ev
      ? resolveEventDate(ev, tz).date || formatDateInTimezone(rec.timestamp, tz) || ''
      : formatDateInTimezone(rec.timestamp, tz) || '';
    const eventName = ev?.name || rec.eventName;
    const scanDate = formatDateInTimezone(rec.timestamp, tz) || '';

    return [
      `"${sanitizeCSVCell(rec.id)}"`,
      `"${sanitizeCSVCell(rec.eventId)}"`,
      `"${sanitizeCSVCell(eventDate)}"`,
      `"${sanitizeCSVCell(eventName)}"`,
      `"${sanitizeCSVCell(rec.staffId)}"`,
      `"${sanitizeCSVCell(rec.staffName)}"`,
      `"${sanitizeCSVCell(rec.staffDepartment)}"`,
      `"${sanitizeCSVCell(scanDate)}"`,
      `"${sanitizeCSVCell(rec.formattedTime)}"`,
      `"${sanitizeCSVCell(rec.method)}"`
    ].join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function buildInstitutionJSONBackup(params: {
  institutionId: string;
  institutionName?: string;
  timezone?: string | null;
  staffList: Staff[];
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  exportedAt?: string;
}): string {
  const tz = resolveValidTimezone(params.timezone);
  const payload = {
    schemaVersion: 'staffattend-backup-v1',
    institutionId: params.institutionId,
    institutionName: params.institutionName || params.institutionId,
    timezone: tz,
    exportedAt: params.exportedAt || new Date().toISOString(),
    counts: {
      staff: params.staffList.length,
      events: params.events.length,
      attendanceRecords: params.attendanceRecords.length
    },
    staff: params.staffList,
    events: params.events.map((ev) => ({
      ...ev,
      resolvedDate: resolveEventDate(ev, tz).date
    })),
    attendanceRecords: params.attendanceRecords
  };
  return JSON.stringify(payload, null, 2);
}
