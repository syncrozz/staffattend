import { randomBytes } from 'node:crypto';

export const REPORT_SLUG_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export const REPORT_SLUG_LENGTH = 22;
export const REPORT_SLUG_PATTERN = /^[a-z0-9_-]{16,64}$/;
const MAX_SLUG_GENERATION_ATTEMPTS = 8;

function createSlugError(HttpsErrorCtor, code, message) {
  if (typeof HttpsErrorCtor === 'function' && HttpsErrorCtor !== Error) {
    return new HttpsErrorCtor(code, message);
  }
  const error = new Error(message);
  error.code = code;
  return error;
}

export function isValidReportSlug(value) {
  return typeof value === 'string' && REPORT_SLUG_PATTERN.test(value.trim());
}

/**
 * Generates a cryptographically random, unpredictable, URL-safe report slug
 * with zero dependency on sequential IDs, timestamps, institutionId, or eventId.
 */
export function generateReportSlug(length = REPORT_SLUG_LENGTH) {
  const safeLength = Number.isInteger(length) && length >= 16 && length <= 64 ? length : REPORT_SLUG_LENGTH;
  const alphabetLen = REPORT_SLUG_ALPHABET.length;
  const maxUnbiasedByte = Math.floor(256 / alphabetLen) * alphabetLen;
  let result = '';

  while (result.length < safeLength) {
    const bytes = randomBytes(safeLength * 2);
    for (let i = 0; i < bytes.length && result.length < safeLength; i += 1) {
      const byte = bytes[i];
      if (byte < maxUnbiasedByte) {
        result += REPORT_SLUG_ALPHABET[byte % alphabetLen];
      }
    }
  }

  return result;
}

/**
 * Resolves and allocates (if absent) a unique report slug for an event inside an active Firestore transaction.
 * Performs all transaction.get() reads BEFORE returning any writes so callers can apply writes cleanly.
 * Preserves any existing valid reportSlug unchanged across CLOSED -> OPEN -> CLOSED and ARCHIVED transitions.
 */
export async function prepareSessionCloseReportSlugInTransaction({
  db,
  transaction,
  institutionId,
  eventId,
  eventData,
  serverTimestamp,
  slugGenerator = generateReportSlug,
  HttpsErrorCtor = Error
}) {
  const existingSlug = typeof eventData?.reportSlug === 'string' ? eventData.reportSlug.trim() : '';

  if (isValidReportSlug(existingSlug)) {
    const existingSlugRef = db.doc(`publicReportSlugs/${existingSlug}`);
    const existingSlugSnap = await transaction.get(existingSlugRef);

    if (!existingSlugSnap.exists) {
      return {
        reportSlug: existingSlug,
        createdNewSlug: false,
        eventPatch: {},
        slugDocToCreate: {
          ref: existingSlugRef,
          data: {
            reportSlug: existingSlug,
            institutionId,
            eventId,
            createdAt: eventData?.reportSlugCreatedAt || serverTimestamp()
          }
        }
      };
    }

    const mappingData = existingSlugSnap.data() || {};
    if (mappingData.institutionId === institutionId && mappingData.eventId === eventId) {
      return {
        reportSlug: existingSlug,
        createdNewSlug: false,
        eventPatch: {},
        slugDocToCreate: null
      };
    }

    throw createSlugError(
      HttpsErrorCtor,
      'failed-precondition',
      'Pemetaan slug laporan tidak sepadan dengan sesi ini.'
    );
  }

  for (let attempt = 0; attempt < MAX_SLUG_GENERATION_ATTEMPTS; attempt += 1) {
    const candidate = slugGenerator();
    if (!isValidReportSlug(candidate)) {
      continue;
    }

    const slugRef = db.doc(`publicReportSlugs/${candidate}`);
    const slugSnap = await transaction.get(slugRef);
    if (!slugSnap.exists) {
      const createdAt = serverTimestamp();
      return {
        reportSlug: candidate,
        createdNewSlug: true,
        eventPatch: {
          reportSlug: candidate,
          reportSlugCreatedAt: createdAt
        },
        slugDocToCreate: {
          ref: slugRef,
          data: {
            reportSlug: candidate,
            institutionId,
            eventId,
            createdAt
          }
        }
      };
    }
  }

  throw createSlugError(
    HttpsErrorCtor,
    'internal',
    'Gagal menjana pautan laporan unik. Sila cuba tutup sesi sekali lagi.'
  );
}

/**
 * Deletes the publicReportSlugs lookup document for a deleted session if it belongs to that session.
 */
export async function deleteEventReportSlugMapping({
  db,
  institutionId,
  eventId,
  reportSlug
}) {
  if (!isValidReportSlug(reportSlug)) return false;
  const slugRef = db.doc(`publicReportSlugs/${reportSlug.trim()}`);
  const snap = await slugRef.get();
  if (!snap.exists) return false;
  const data = snap.data() || {};
  if (data.institutionId === institutionId && data.eventId === eventId) {
    await slugRef.delete();
    return true;
  }
  return false;
}
