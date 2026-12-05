import type { AttendanceRecord, EventCategory, EventItem } from '../types';
import { resolveEventDate } from './eventDate';
import { resolveEventCategory } from './eventCategory';

export interface ActivityGroup {
  key: string;
  name: string;
  category: EventCategory | null;
  sessionCount: number;
  latestDate: string | null;
  latestEvent: EventItem;
  hasOpenSession: boolean;
  eventIds: string[];
}

export function normalizeActivityKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Groups reportable events (non-DRAFT, or DRAFT that already have records) into
 * recurring activities by normalized name, ordered by most recent session first.
 */
export function groupEventsByActivity(params: {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  timezone?: string | null;
}): ActivityGroup[] {
  const { events, attendanceRecords, timezone } = params;
  const eventIdsWithRecords = new Set(attendanceRecords.map((r) => r.eventId));

  const reportable = events
    .filter((ev) => ev.status !== 'DRAFT' || eventIdsWithRecords.has(ev.id))
    .map((ev) => ({
      event: ev,
      resolvedDate: resolveEventDate(ev, timezone).date
    }));

  const map = new Map<
    string,
    {
      items: Array<{ event: EventItem; resolvedDate: string | null }>;
    }
  >();

  for (const item of reportable) {
    const key = normalizeActivityKey(item.event.name);
    if (!key) continue;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      map.set(key, { items: [item] });
    }
  }

  const groups: ActivityGroup[] = [];
  for (const [key, { items }] of map.entries()) {
    // Sort items newest first to pick latest metadata
    items.sort((a, b) => {
      const dateA = a.resolvedDate ?? '0000-00-00';
      const dateB = b.resolvedDate ?? '0000-00-00';
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      const timeA = a.event.openedAt || a.event.createdAt || '';
      const timeB = b.event.openedAt || b.event.createdAt || '';
      return timeB.localeCompare(timeA);
    });

    const latest = items[0];
    const latestCategory =
      items.map((i) => resolveEventCategory(i.event)).find((c) => c !== null) ?? null;

    groups.push({
      key,
      name: latest.event.name.trim(),
      category: latestCategory,
      sessionCount: items.length,
      latestDate: latest.resolvedDate,
      latestEvent: latest.event,
      hasOpenSession: items.some((i) => i.event.status === 'OPEN'),
      eventIds: items.map((i) => i.event.id)
    });
  }

  groups.sort((a, b) => {
    const dateA = a.latestDate ?? '0000-00-00';
    const dateB = b.latestDate ?? '0000-00-00';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.name.localeCompare(b.name);
  });

  return groups;
}

export function filterByActivityKey<E extends EventItem, R extends AttendanceRecord>(params: {
  events: E[];
  attendanceRecords: R[];
  activityKey: string;
}): { events: E[]; attendanceRecords: R[] } {
  const { events, attendanceRecords, activityKey } = params;
  if (!activityKey || activityKey === 'ALL') {
    return { events, attendanceRecords };
  }
  const filteredEvents = events.filter(
    (ev) => normalizeActivityKey(ev.name) === activityKey
  );
  const allowedIds = new Set(filteredEvents.map((ev) => ev.id));
  return {
    events: filteredEvents,
    attendanceRecords: attendanceRecords.filter((rec) => allowedIds.has(rec.eventId))
  };
}

export function toActivityFilenameSegment(activityName: string | null | undefined): string {
  if (!activityName) return '';
  const cleaned = activityName
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return cleaned ? `_${cleaned}` : '';
}
