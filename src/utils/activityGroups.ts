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

export interface ActivityCardGroup {
  key: string;
  primaryEvent: EventItem;
  sessions: EventItem[];
  totalSessionCount: number;
  hasOpenSession: boolean;
}

const STATUS_PRIORITY: Record<EventItem['status'], number> = {
  OPEN: 0,
  DRAFT: 1,
  CLOSED: 2,
  ARCHIVED: 3
};

/**
 * Collapses multiple sessions of the same recurring activity into a single card
 * for Event Management, always surfacing the active (OPEN) or most recent session
 * while retaining the full session history for inspection.
 */
export function groupEventsIntoActivityCards(params: {
  events: EventItem[];
  allEvents?: EventItem[];
  timezone?: string | null;
}): ActivityCardGroup[] {
  const { events, allEvents = events, timezone } = params;

  const sortNewestFirst = (a: EventItem, b: EventItem): number => {
    const dateA = resolveEventDate(a, timezone).date ?? '0000-00-00';
    const dateB = resolveEventDate(b, timezone).date ?? '0000-00-00';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    const timeA = a.openedAt || a.createdAt || '';
    const timeB = b.openedAt || b.createdAt || '';
    return timeB.localeCompare(timeA);
  };

  const allByKey = new Map<string, EventItem[]>();
  for (const ev of allEvents) {
    const key = normalizeActivityKey(ev.name) || ev.id;
    const list = allByKey.get(key);
    if (list) list.push(ev);
    else allByKey.set(key, [ev]);
  }
  for (const list of allByKey.values()) {
    list.sort(sortNewestFirst);
  }

  const filteredByKey = new Map<string, EventItem[]>();
  for (const ev of events) {
    const key = normalizeActivityKey(ev.name) || ev.id;
    const list = filteredByKey.get(key);
    if (list) list.push(ev);
    else filteredByKey.set(key, [ev]);
  }

  const cards: ActivityCardGroup[] = [];
  for (const [key, list] of filteredByKey.entries()) {
    const sorted = [...list].sort((a, b) => {
      const prioDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
      if (prioDiff !== 0) return prioDiff;
      return sortNewestFirst(a, b);
    });
    const fullHistory = allByKey.get(key) ?? sorted;
    cards.push({
      key,
      primaryEvent: sorted[0],
      sessions: fullHistory,
      totalSessionCount: fullHistory.length,
      hasOpenSession: fullHistory.some((ev) => ev.status === 'OPEN')
    });
  }

  cards.sort((a, b) => {
    const prioDiff = STATUS_PRIORITY[a.primaryEvent.status] - STATUS_PRIORITY[b.primaryEvent.status];
    if (prioDiff !== 0) return prioDiff;
    return sortNewestFirst(a.primaryEvent, b.primaryEvent);
  });

  return cards;
}

