import type { AttendanceRecord, EventCategory, EventItem } from '../types';
import type { AttendanceMatrixResult } from './attendanceMatrix';

export const EVENT_CATEGORIES: readonly EventCategory[] = [
  'Mesyuarat',
  'Program',
  'Kursus',
  'Taklimat',
  'Aktiviti',
  'Lain-lain'
];

export const EVENT_CATEGORY_LABELS: Record<EventCategory, string> = {
  Mesyuarat: 'Meeting',
  Program: 'Program',
  Kursus: 'Course',
  Taklimat: 'Briefing',
  Aktiviti: 'Activity',
  'Lain-lain': 'Other'
};

/** Filter value for legacy sessions created before categories were captured. */
export const UNCATEGORIZED_FILTER = '__UNCATEGORIZED__';
export const UNCATEGORIZED_LABEL = 'Uncategorized';

export type EventCategoryFilter = 'ALL' | EventCategory | typeof UNCATEGORIZED_FILTER;

export function resolveEventCategory(event: Pick<EventItem, 'category'>): EventCategory | null {
  const value = typeof event.category === 'string' ? event.category.trim() : '';
  return (EVENT_CATEGORIES as readonly string[]).includes(value) ? (value as EventCategory) : null;
}

export function getEventCategoryLabel(event: Pick<EventItem, 'category'>): string {
  const category = resolveEventCategory(event);
  return category ? EVENT_CATEGORY_LABELS[category] : UNCATEGORIZED_LABEL;
}

export function getCategoryFilterLabel(filter: EventCategoryFilter): string {
  if (filter === 'ALL') return 'All Activity Types';
  if (filter === UNCATEGORIZED_FILTER) return UNCATEGORIZED_LABEL;
  return EVENT_CATEGORY_LABELS[filter] ?? filter;
}

export function eventMatchesCategoryFilter(
  event: Pick<EventItem, 'category'>,
  filter: EventCategoryFilter
): boolean {
  if (filter === 'ALL') return true;
  const category = resolveEventCategory(event);
  if (filter === UNCATEGORIZED_FILTER) return category === null;
  return category === filter;
}

/**
 * Restricts events and attendance records to a single activity type.
 * Records whose event is unknown are dropped when a specific category is selected.
 */
export function filterByEventCategory<E extends EventItem, R extends AttendanceRecord>(params: {
  events: E[];
  attendanceRecords: R[];
  category: EventCategoryFilter;
}): { events: E[]; attendanceRecords: R[] } {
  const { events, attendanceRecords, category } = params;
  if (category === 'ALL') return { events, attendanceRecords };
  const filteredEvents = events.filter((event) => eventMatchesCategoryFilter(event, category));
  const allowedIds = new Set(filteredEvents.map((event) => event.id));
  return {
    events: filteredEvents,
    attendanceRecords: attendanceRecords.filter((rec) => allowedIds.has(rec.eventId))
  };
}

export function toFilenameSegment(filter: EventCategoryFilter): string {
  if (filter === 'ALL') return '';
  const label = filter === UNCATEGORIZED_FILTER ? 'Uncategorized' : EVENT_CATEGORY_LABELS[filter] ?? filter;
  return `_${label.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export interface CategoryAttendanceSummary {
  filter: Exclude<EventCategoryFilter, 'ALL'>;
  label: string;
  totalSessions: number;
  totalPresent: number;
  totalEligible: number;
  attendancePercentage: number | null;
}

/**
 * Summarises an attendance matrix per activity type. Eligible opportunities follow the
 * matrix definition (present + absent + open-but-not-yet-scanned); unknown and
 * not-eligible cells are excluded. Only categories with at least one session are returned.
 */
export function summarizeMatrixByCategory(
  matrix: Pick<AttendanceMatrixResult, 'columns' | 'rows'>
): CategoryAttendanceSummary[] {
  const order: Array<Exclude<EventCategoryFilter, 'ALL'>> = [...EVENT_CATEGORIES, UNCATEGORIZED_FILTER];
  const acc = new Map<string, { sessions: number; present: number; eligible: number }>();

  matrix.columns.forEach((col, index) => {
    const key = resolveEventCategory(col.event) ?? UNCATEGORIZED_FILTER;
    const entry = acc.get(key) ?? { sessions: 0, present: 0, eligible: 0 };
    entry.sessions += 1;
    for (const row of matrix.rows) {
      const status = row.cells[index]?.status;
      if (status === 'PRESENT') {
        entry.present += 1;
        entry.eligible += 1;
      } else if (status === 'ABSENT' || status === 'OPEN_EMPTY') {
        entry.eligible += 1;
      }
    }
    acc.set(key, entry);
  });

  return order
    .filter((key) => acc.has(key))
    .map((key) => {
      const entry = acc.get(key)!;
      return {
        filter: key,
        label: getCategoryFilterLabel(key),
        totalSessions: entry.sessions,
        totalPresent: entry.present,
        totalEligible: entry.eligible,
        attendancePercentage:
          entry.eligible > 0 ? Math.round((entry.present / entry.eligible) * 100) : null
      };
    });
}
