import { isValidReportSlug } from './reportSlug.js';

const unavailable = () => ({ available: false });
const validMethods = new Set(['CAMERA_SCAN', 'SIMULATOR', 'MANUAL_OVERRIDE', 'KIOSK_SCAN']);
const validDeclarationReasons = new Set(['MC', 'CT', 'TL', 'KL', 'UR', 'OTHER']);

function isNonEmptyString(value, max = 200) {
  return typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;
}

function isSafeDocumentId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}

function projectStatus(record) {
  if (!record) return 'ABSENT';
  if (record.attendanceStatus === 'EXCUSED') return 'EXCUSED';
  if (record.attendanceStatus === 'PRESENT' || validMethods.has(record.method)) return 'PRESENT';
  return null;
}

/** Public bearer-link resolver. Its only caller-controlled lookup key is the report slug. */
export async function resolvePublicSessionReport({ db, slug }) {
  if (!isValidReportSlug(slug)) return unavailable();
  const safeSlug = slug.trim();
  const mappingSnapshot = await db.doc(`publicReportSlugs/${safeSlug}`).get();
  if (!mappingSnapshot.exists) return unavailable();
  const mapping = mappingSnapshot.data() || {};
  const { institutionId, eventId } = mapping;
  if (!isSafeDocumentId(institutionId) || !isSafeDocumentId(eventId) || mapping.reportSlug !== safeSlug) return unavailable();

  const eventSnapshot = await db.doc(`institutions/${institutionId}/events/${eventId}`).get();
  if (!eventSnapshot.exists) return unavailable();
  const event = eventSnapshot.data() || {};
  if (
    event.institutionId !== institutionId || (event.id !== undefined && event.id !== eventId) || event.reportSlug !== safeSlug ||
    !['CLOSED', 'ARCHIVED'].includes(event.status) || !event.closedAt || !event.openedAt
  ) return unavailable();

  const expectedCount = event.audienceSnapshotCount;
  if (!Number.isSafeInteger(expectedCount) || expectedCount < 1) return unavailable();
  const snapshot = await db.collection(`institutions/${institutionId}/events/${eventId}/participantSnapshot`).get();
  if (!Array.isArray(snapshot.docs) || snapshot.docs.length !== expectedCount) return unavailable();
  const participants = [];
  const staffIds = new Set();
  const departmentByStaff = new Map();
  for (const document of snapshot.docs) {
    const person = document.data() || {};
    if (
      !isSafeDocumentId(person.staffId) || person.staffId !== document.id || staffIds.has(person.staffId) ||
      !isNonEmptyString(person.staffName, 150) || !isNonEmptyString(person.staffDepartment, 120)
    ) return unavailable();
    staffIds.add(person.staffId);
    departmentByStaff.set(person.staffId, person.staffDepartment.trim());
    participants.push({ staffId: person.staffId, name: person.staffName.trim(), department: person.staffDepartment.trim() });
  }

  const [attendanceSnapshot, declarationSnapshot] = await Promise.all([
    db.collection(`institutions/${institutionId}/attendanceRecords`).where('eventId', '==', eventId).get(),
    db.collection(`institutions/${institutionId}/attendanceDeclarations`).where('eventId', '==', eventId).get()
  ]);
  const attendanceByStaff = new Map();
  for (const document of attendanceSnapshot.docs) {
    const record = document.data() || {};
    if (
      record.institutionId !== institutionId || record.eventId !== eventId ||
      !staffIds.has(record.staffId) || document.id !== `${eventId}__${record.staffId}` ||
      attendanceByStaff.has(record.staffId)
    ) return unavailable();
    const status = projectStatus(record);
    if (!status) return unavailable();
    attendanceByStaff.set(record.staffId, status);
  }

  const declarationByStaff = new Map();
  for (const document of declarationSnapshot.docs) {
    const declaration = document.data() || {};
    if (
      declaration.institutionId !== institutionId || declaration.eventId !== eventId ||
      !staffIds.has(declaration.staffId) || document.id !== `${eventId}__${declaration.staffId}` ||
      declaration.staffDepartment !== departmentByStaff.get(declaration.staffId) ||
      !['PENDING', 'DECLARED'].includes(declaration.declarationStatus) ||
      !validDeclarationReasons.has(declaration.reasonCode)
    ) continue;
    if (declarationByStaff.has(declaration.staffId)) return unavailable();
    declarationByStaff.set(declaration.staffId, declaration.declarationStatus);
  }

  return {
    available: true,
    report: {
      sessionName: isNonEmptyString(event.name) ? event.name.trim() : 'Attendance report',
      ...(typeof event.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(event.date) ? { date: event.date } : {}),
      participants: participants.map(({ staffId, name, department }) => ({
        name,
        department,
        attendanceStatus: attendanceByStaff.get(staffId) || 'ABSENT',
        ...(declarationByStaff.has(staffId) ? { declarationStatus: declarationByStaff.get(staffId) } : {})
      }))
    }
  };
}
