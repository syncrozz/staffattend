import type { AttendanceRecord, EventItem, Staff } from '../types.ts';
import { resolveCellStatus } from './attendanceMatrix.ts';
import { selectAudienceStaff } from './sessionAudience.ts';

function toTimestampMs(iso?: string): number {
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Returns the most recently closed event using actual status ('CLOSED') and closure timestamps.
 * Never confuses recently created (DRAFT/OPEN) or ARCHIVED events with the most recently closed event.
 */
export function getLastClosedEvent(events: EventItem[]): EventItem | null {
  const closedEvents = events.filter((ev) => ev.status === 'CLOSED');
  if (closedEvents.length === 0) return null;

  const sorted = [...closedEvents].sort((a, b) => {
    const closedDiff = toTimestampMs(b.closedAt) - toTimestampMs(a.closedAt);
    if (closedDiff !== 0) return closedDiff;

    const updatedDiff = toTimestampMs(b.updatedAt) - toTimestampMs(a.updatedAt);
    if (updatedDiff !== 0) return updatedDiff;

    const openedDiff = toTimestampMs(b.openedAt) - toTimestampMs(a.openedAt);
    if (openedDiff !== 0) return openedDiff;

    const createdDiff = toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
    if (createdDiff !== 0) return createdDiff;

    return a.id.localeCompare(b.id);
  });

  return sorted[0];
}

export interface SingleEventSummary {
  eventId: string;
  totalEligible: number | null;
  totalPresent: number;
  totalAbsent: number | null;
  totalUnknown: number;
  attendancePercentage: number | null;
}

/**
 * Computes reliable summary metrics for a single event without fabricating absence when
 * historical snapshot evidence is unavailable or directory drift makes eligibility UNKNOWN.
 */
export function computeSingleEventSummary(params: {
  event: EventItem;
  staffList: Staff[];
  attendanceRecords: AttendanceRecord[];
}): SingleEventSummary {
  const { event, staffList, attendanceRecords } = params;
  const eventRecords = attendanceRecords.filter((rec) => rec.eventId === event.id);
  const recordByStaff = new Map<string, AttendanceRecord>();
  for (const rec of eventRecords) {
    if (!recordByStaff.has(rec.staffId)) {
      recordByStaff.set(rec.staffId, rec);
    }
  }

  const activeStaff = staffList.filter((s) => s.status === 'ACTIVE');
  const currentEligibleCount =
    event.targetDepartments === undefined
      ? activeStaff.length
      : selectAudienceStaff(activeStaff, event.targetDepartments ?? null).length;

  let present = 0;
  let absent = 0;
  let openEmpty = 0;
  let unknown = 0;

  const seenStaffIds = new Set<string>();
  for (const staff of staffList) {
    seenStaffIds.add(staff.id);
    const cell = resolveCellStatus({
      staff,
      isHistoricalGhost: false,
      event,
      record: recordByStaff.get(staff.id),
      currentEligibleCount
    });
    if (cell.status === 'PRESENT') present += 1;
    else if (cell.status === 'ABSENT') absent += 1;
    else if (cell.status === 'OPEN_EMPTY') openEmpty += 1;
    else if (cell.status === 'UNKNOWN') unknown += 1;
  }

  for (const rec of eventRecords) {
    if (!seenStaffIds.has(rec.staffId) && rec.attendanceStatus !== 'EXCUSED') {
      present += 1;
    }
  }

  const eligibleVerified = present + absent + openEmpty;
  const hasReliableSnapshot =
    typeof event.audienceSnapshotCount === 'number' &&
    Boolean(event.openedAt) &&
    eligibleVerified > 0;

  return {
    eventId: event.id,
    totalEligible: hasReliableSnapshot ? eligibleVerified : null,
    totalPresent: present,
    totalAbsent: hasReliableSnapshot && event.status === 'CLOSED' ? absent : null,
    totalUnknown: unknown,
    attendancePercentage:
      hasReliableSnapshot && eligibleVerified > 0
        ? Math.round((present / eligibleVerified) * 100)
        : null
  };
}
