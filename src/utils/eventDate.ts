import type { EventItem } from '../types.ts';

export const DEFAULT_INSTITUTION_TIMEZONE = 'Asia/Kuala_Lumpur';

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value.trim())) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.trim().split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

export function resolveValidTimezone(timezone?: string | null): string {
  if (typeof timezone !== 'string' || !timezone.trim()) {
    return DEFAULT_INSTITUTION_TIMEZONE;
  }
  const candidate = timezone.trim();
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return candidate;
  } catch {
    return DEFAULT_INSTITUTION_TIMEZONE;
  }
}

export interface InstitutionLocationHint {
  domain?: string | null;
  code?: string | null;
  name?: string | null;
}

function isValidIanaTimezone(candidate: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves the institution's IANA timezone automatically without relying on browser/device timezone:
 * 1. Preserves any existing valid IANA timezone stored in institution settings.
 * 2. Detects Malaysian institutions from registered domain/code/name -> Asia/Kuala_Lumpur.
 * 3. Falls back safely to the documented default (Asia/Kuala_Lumpur).
 */
export function resolveInstitutionTimezone(params?: {
  institution?: InstitutionLocationHint | null;
  settingsTimezone?: string | null;
}): string {
  const stored = typeof params?.settingsTimezone === 'string' ? params.settingsTimezone.trim() : '';
  if (stored && isValidIanaTimezone(stored)) {
    return stored;
  }

  const domain = (params?.institution?.domain || '').trim().toLowerCase();
  const code = (params?.institution?.code || '').trim().toLowerCase();
  const name = (params?.institution?.name || '').trim().toLowerCase();

  if (
    domain.endsWith('.my') ||
    domain.includes('.edu.my') ||
    domain.includes('.gov.my') ||
    code.startsWith('kpm') ||
    code.includes('mara') ||
    name.includes('malaysia') ||
    name.includes('kolej profesional mara')
  ) {
    return 'Asia/Kuala_Lumpur';
  }

  return DEFAULT_INSTITUTION_TIMEZONE;
}

export function formatDateInTimezone(
  input: Date | string | number | null | undefined,
  timezone?: string | null
): string | null {
  if (input === null || input === undefined || input === '') return null;
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;

  const validTimezone = resolveValidTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: validTimezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;

  if (!year || !month || !day) return null;
  return `${year}-${month}-${day}`;
}

export function getCurrentDateInTimezone(
  timezone?: string | null,
  now: Date = new Date()
): string {
  return formatDateInTimezone(now, timezone) || new Date().toISOString().slice(0, 10);
}

export interface ResolvedEventDate {
  date: string | null;
  source: 'explicit' | 'createdAt_fallback' | 'none';
}

export function resolveEventDate(
  event: Pick<EventItem, 'date' | 'createdAt' | 'openedAt'>,
  timezone?: string | null
): ResolvedEventDate {
  if (isIsoCalendarDate(event.date)) {
    return { date: event.date.trim(), source: 'explicit' };
  }

  const createdFallback = formatDateInTimezone(event.createdAt, timezone);
  if (createdFallback) {
    return { date: createdFallback, source: 'createdAt_fallback' };
  }

  const openedFallback = formatDateInTimezone(event.openedAt, timezone);
  if (openedFallback) {
    return { date: openedFallback, source: 'createdAt_fallback' };
  }

  return { date: null, source: 'none' };
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogos', 'Sep', 'Okt', 'Nov', 'Dis'];

export function formatShortDisplayDate(isoDate: string | null): string {
  if (!isIsoCalendarDate(isoDate)) return 'Tarikh tidak dinyatakan';
  const [yearStr, monthStr, dayStr] = isoDate.split('-');
  const monthIndex = Number(monthStr) - 1;
  const dayNum = Number(dayStr);
  const monthLabel = SHORT_MONTHS[monthIndex] || monthStr;
  return `${String(dayNum).padStart(2, '0')} ${monthLabel} ${yearStr}`;
}
