export const DEFAULT_INSTITUTION_TIMEZONE = 'Asia/Kuala_Lumpur';

export function resolveValidTimezone(timezone) {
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

export function resolveInstitutionTimezone({ institution = null, settingsTimezone = null } = {}) {
  if (typeof settingsTimezone === 'string' && settingsTimezone.trim()) {
    const candidate = settingsTimezone.trim();
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
      return candidate;
    } catch {
      // Fall through to institution location / documented default
    }
  }

  const domain = typeof institution?.domain === 'string' ? institution.domain.trim().toLowerCase() : '';
  const code = typeof institution?.code === 'string' ? institution.code.trim().toLowerCase() : '';
  const name = typeof institution?.name === 'string' ? institution.name.trim().toLowerCase() : '';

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

export function formatDateInTimezone(dateInput, timezone = DEFAULT_INSTITUTION_TIMEZONE) {
  const date = dateInput && typeof dateInput.toDate === 'function'
    ? dateInput.toDate()
    : dateInput instanceof Date
    ? dateInput
    : new Date(dateInput);

  if (Number.isNaN(date.getTime())) {
    throw new Error('Tarikh masa penciptaan sesi tidak sah.');
  }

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

  if (!year || !month || !day) {
    throw new Error('Gagal memformat tarikh sesi mengikut zon masa institusi.');
  }

  return `${year}-${month}-${day}`;
}

export const EVENT_CATEGORIES = Object.freeze([
  'Mesyuarat',
  'Program',
  'Kursus',
  'Taklimat',
  'Aktiviti',
  'Lain-lain'
]);

export function normalizeEventCategory(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return EVENT_CATEGORIES.includes(trimmed) ? trimmed : null;
}

export function buildSessionDraftDocument({
  eventId,
  institutionId,
  name,
  category,
  targetDepartments,
  actorUid,
  timezone,
  createdAt
}) {
  const resolvedTimezone = resolveValidTimezone(timezone);
  const eventDate = formatDateInTimezone(createdAt, resolvedTimezone);
  const normalizedCategory = normalizeEventCategory(category);

  return {
    id: eventId,
    institutionId,
    name: name.trim(),
    ...(normalizedCategory ? { category: normalizedCategory } : {}),
    date: eventDate,
    targetDepartments,
    status: 'DRAFT',
    ownerUid: actorUid,
    createdByUid: actorUid,
    createdAt,
    updatedAt: createdAt
  };
}
