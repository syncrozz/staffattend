import { assertVerifiedFirebaseUserRecord } from './authGuard.js';
import {
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  normalizeManagedDepartments
} from './departmentManager.js';
import { formatDateInTimezone, resolveInstitutionTimezone } from './eventDate.js';
import { evaluateInstitutionAdminAccess, normalizeAuthEmail } from './institutionAdminAuth.js';

export const REPORT_SCOPES = Object.freeze(['MATRIX', 'DEPARTMENT', 'INSTITUTION_BACKUP']);
const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FIRESTORE_IN_QUERY_LIMIT = 30;

function createError(HttpsErrorCtor, code, message) {
  if (typeof HttpsErrorCtor === 'function') {
    return new HttpsErrorCtor(code, message);
  }
  const error = new Error(message);
  error.code = code;
  return error;
}

function isValidIsoDateString(value) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function chunkArray(items, chunkSize) {
  const chunks = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

export function serializeReportTimestamp(value) {
  if (!value) return undefined;
  if (typeof value === 'string') return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString();
  }
  if (typeof value.toDate === 'function') {
    const converted = value.toDate();
    if (converted instanceof Date && !Number.isNaN(converted.getTime())) {
      return converted.toISOString();
    }
  }
  if (typeof value.seconds === 'number') {
    const ms = value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
    const converted = new Date(ms);
    if (!Number.isNaN(converted.getTime())) {
      return converted.toISOString();
    }
  }
  return undefined;
}

function resolveServerEventDate(eventData, timezone) {
  if (typeof eventData?.date === 'string' && isValidIsoDateString(eventData.date.trim())) {
    return eventData.date.trim();
  }
  const fallbackTimestamp = eventData?.openedAt || eventData?.createdAt || eventData?.closedAt;
  if (!fallbackTimestamp) return null;
  try {
    return formatDateInTimezone(fallbackTimestamp, timezone);
  } catch {
    return null;
  }
}

export function validateAttendanceReportRequest(data, HttpsErrorCtor = Error) {
  const payload = data && typeof data === 'object' ? data : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  if (!institutionId || !VALID_ID_PATTERN.test(institutionId)) {
    throw createError(HttpsErrorCtor, 'invalid-argument', 'Konteks institusi tidak sah.');
  }

  const rawScope =
    payload.reportScope === undefined || payload.reportScope === null || payload.reportScope === ''
      ? 'MATRIX'
      : String(payload.reportScope).trim().toUpperCase();
  if (!REPORT_SCOPES.includes(rawScope)) {
    throw createError(
      HttpsErrorCtor,
      'invalid-argument',
      'Skop laporan tidak sah. Pilih MATRIX, DEPARTMENT atau INSTITUTION_BACKUP.'
    );
  }

  if (rawScope === 'INSTITUTION_BACKUP') {
    return {
      institutionId,
      reportScope: rawScope,
      department: 'ALL',
      eventId: 'ALL',
      startDate: null,
      endDate: null
    };
  }

  let department = 'ALL';
  if (payload.department !== undefined && payload.department !== null && payload.department !== '') {
    if (typeof payload.department !== 'string') {
      throw createError(HttpsErrorCtor, 'invalid-argument', 'Penapis jabatan tidak sah.');
    }
    const trimmedDepartment = payload.department.trim();
    if (!trimmedDepartment || trimmedDepartment.length > 120) {
      throw createError(HttpsErrorCtor, 'invalid-argument', 'Penapis jabatan tidak sah.');
    }
    department = trimmedDepartment;
  }

  let eventId = 'ALL';
  if (payload.eventId !== undefined && payload.eventId !== null && payload.eventId !== '') {
    if (typeof payload.eventId !== 'string') {
      throw createError(HttpsErrorCtor, 'invalid-argument', 'Penapis acara/sesi tidak sah.');
    }
    const trimmedEventId = payload.eventId.trim();
    if (trimmedEventId !== 'ALL' && !VALID_ID_PATTERN.test(trimmedEventId)) {
      throw createError(HttpsErrorCtor, 'invalid-argument', 'ID acara/sesi tidak sah.');
    }
    eventId = trimmedEventId;
  }

  let startDate = null;
  if (payload.startDate !== undefined && payload.startDate !== null && payload.startDate !== '') {
    if (typeof payload.startDate !== 'string' || !isValidIsoDateString(payload.startDate.trim())) {
      throw createError(
        HttpsErrorCtor,
        'invalid-argument',
        'Tarikh mula laporan mestilah dalam format YYYY-MM-DD yang sah.'
      );
    }
    startDate = payload.startDate.trim();
  }

  let endDate = null;
  if (payload.endDate !== undefined && payload.endDate !== null && payload.endDate !== '') {
    if (typeof payload.endDate !== 'string' || !isValidIsoDateString(payload.endDate.trim())) {
      throw createError(
        HttpsErrorCtor,
        'invalid-argument',
        'Tarikh tamat laporan mestilah dalam format YYYY-MM-DD yang sah.'
      );
    }
    endDate = payload.endDate.trim();
  }

  if (startDate && endDate && startDate > endDate) {
    throw createError(
      HttpsErrorCtor,
      'invalid-argument',
      'Tarikh mula tidak boleh melebihi tarikh tamat laporan.'
    );
  }

  return {
    institutionId,
    reportScope: rawScope,
    department,
    eventId,
    startDate,
    endDate
  };
}

export function authorizeAttendanceReportActor({
  uid,
  institutionId,
  institutionData,
  memberData,
  userMembershipData,
  appointmentData,
  userRecord,
  signInProvider = null,
  HttpsErrorCtor = Error
}) {
  if (!uid || !institutionId) {
    throw createError(HttpsErrorCtor, 'permission-denied', 'Akses laporan kehadiran tidak dibenarkan.');
  }

  if (!institutionData || institutionData.status !== 'ACTIVE') {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Institusi tidak aktif atau telah digantung. Penjanaan laporan tidak dibenarkan.'
    );
  }

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    signInProvider,
    HttpsErrorCtor,
    'permission-denied'
  );
  const verifiedEmail = normalizeAuthEmail(verifiedRecord.email || userRecord?.email);

  const adminEvaluation = evaluateInstitutionAdminAccess({
    uid,
    institutionId,
    institutionData,
    memberData,
    userMembershipData,
    appointmentData,
    userRecord,
    signInProvider
  });

  if (adminEvaluation.allowed) {
    return {
      role: 'INSTITUTION_ADMIN',
      managedDepartments: null,
      verifiedEmail,
      adminEvaluation
    };
  }

  if (!memberData || memberData.uid !== uid) {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Anda bukan ahli aktif bagi institusi ini untuk mengakses laporan kehadiran.'
    );
  }

  if (memberData.status !== 'ACTIVE' || userMembershipData?.status === 'REVOKED') {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Keahlian anda tidak aktif atau telah dibatalkan.'
    );
  }

  if (memberData.email && normalizeAuthEmail(memberData.email) !== verifiedEmail) {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Identiti e-mel akaun tidak sepadan dengan rekod keahlian institusi.'
    );
  }

  if (memberData.role === 'OPERATOR') {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Operator imbasan tidak dibenarkan menjana atau mengeksport laporan kehadiran.'
    );
  }

  if (memberData.role === 'VIEWER') {
    throw createError(
      HttpsErrorCtor,
      'permission-denied',
      'Peranan Viewer legasi telah ditamatkan dan tidak dibenarkan mengakses laporan kehadiran.'
    );
  }

  if (memberData.role === 'DEPARTMENT_MANAGER') {
    const managedDepartments = normalizeManagedDepartments(memberData.managedDepartments);
    if (managedDepartments.length === 0) {
      throw createError(
        HttpsErrorCtor,
        'permission-denied',
        'Akaun Pengurus Jabatan belum mempunyai jabatan seliaan yang ditetapkan.'
      );
    }

    return {
      role: 'DEPARTMENT_MANAGER',
      managedDepartments,
      verifiedEmail,
      adminEvaluation: null
    };
  }

  throw createError(
    HttpsErrorCtor,
    'permission-denied',
    'Akses laporan kehadiran tidak dibenarkan untuk peranan ini.'
  );
}

export function validateReportFiltersAgainstScope({
  actor,
  reportScope,
  department,
  HttpsErrorCtor = Error
}) {
  if (!actor || (actor.role !== 'INSTITUTION_ADMIN' && actor.role !== 'DEPARTMENT_MANAGER')) {
    throw createError(HttpsErrorCtor, 'permission-denied', 'Akses laporan kehadiran tidak dibenarkan.');
  }

  if (actor.role === 'DEPARTMENT_MANAGER') {
    if (reportScope === 'INSTITUTION_BACKUP') {
      throw createError(
        HttpsErrorCtor,
        'permission-denied',
        'Hanya Pentadbir Institusi dibenarkan memuat turun sandaran penuh institusi.'
      );
    }

    if (
      department &&
      department !== 'ALL' &&
      !isDepartmentInManagedScope(actor.managedDepartments, department)
    ) {
      throw createError(
        HttpsErrorCtor,
        'permission-denied',
        'Anda hanya dibenarkan menjana laporan bagi jabatan seliaan anda.'
      );
    }
  }
}

function serializeStaffDocument(docId, data, institutionId) {
  return {
    id: docId,
    institutionId: data.institutionId || institutionId,
    name: typeof data.name === 'string' ? data.name : '',
    department: typeof data.department === 'string' ? data.department : '',
    position: typeof data.position === 'string' ? data.position : '',
    email: typeof data.email === 'string' ? data.email : '',
    ...(typeof data.phone === 'string' && data.phone ? { phone: data.phone } : {}),
    ...(typeof data.avatarUrl === 'string' && data.avatarUrl ? { avatarUrl: data.avatarUrl } : {}),
    status: data.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
    ...(typeof data.updatedByUid === 'string' ? { updatedByUid: data.updatedByUid } : {}),
    ...(serializeReportTimestamp(data.updatedAt) ? { updatedAt: serializeReportTimestamp(data.updatedAt) } : {})
  };
}

function serializeEventDocument(docId, data, institutionId) {
  return {
    id: docId,
    institutionId: data.institutionId || institutionId,
    name: typeof data.name === 'string' ? data.name : '',
    ...(typeof data.category === 'string' && data.category ? { category: data.category } : {}),
    ...(typeof data.date === 'string' && data.date ? { date: data.date } : {}),
    ...(typeof data.startTime === 'string' && data.startTime ? { startTime: data.startTime } : {}),
    ...(typeof data.endTime === 'string' && data.endTime ? { endTime: data.endTime } : {}),
    ...(typeof data.location === 'string' && data.location ? { location: data.location } : {}),
    status: typeof data.status === 'string' ? data.status : 'DRAFT',
    ...(typeof data.ownerUid === 'string' ? { ownerUid: data.ownerUid } : {}),
    targetDepartments: Array.isArray(data.targetDepartments) ? data.targetDepartments : null,
    ...(serializeReportTimestamp(data.openedAt) ? { openedAt: serializeReportTimestamp(data.openedAt) } : {}),
    ...(typeof data.openedByUid === 'string' ? { openedByUid: data.openedByUid } : {}),
    ...(serializeReportTimestamp(data.closedAt) ? { closedAt: serializeReportTimestamp(data.closedAt) } : {}),
    ...(typeof data.closedByUid === 'string' ? { closedByUid: data.closedByUid } : {}),
    ...(typeof data.reportSlug === 'string' && data.reportSlug ? { reportSlug: data.reportSlug } : {}),
    ...(serializeReportTimestamp(data.reportSlugCreatedAt)
      ? { reportSlugCreatedAt: serializeReportTimestamp(data.reportSlugCreatedAt) }
      : {}),
    ...(typeof data.audienceSnapshotCount === 'number'
      ? { audienceSnapshotCount: data.audienceSnapshotCount }
      : {}),
    ...(typeof data.description === 'string' && data.description ? { description: data.description } : {}),
    ...(typeof data.targetCount === 'number' ? { targetCount: data.targetCount } : {}),
    ...(typeof data.createdByUid === 'string' ? { createdByUid: data.createdByUid } : {}),
    createdAt: serializeReportTimestamp(data.createdAt) || new Date(0).toISOString(),
    ...(serializeReportTimestamp(data.updatedAt) ? { updatedAt: serializeReportTimestamp(data.updatedAt) } : {})
  };
}

function serializeAttendanceDocument(docId, data, institutionId) {
  return {
    id: docId,
    institutionId: data.institutionId || institutionId,
    eventId: typeof data.eventId === 'string' ? data.eventId : '',
    eventName: typeof data.eventName === 'string' ? data.eventName : '',
    staffId: typeof data.staffId === 'string' ? data.staffId : '',
    staffName: typeof data.staffName === 'string' ? data.staffName : '',
    staffDepartment: typeof data.staffDepartment === 'string' ? data.staffDepartment : '',
    timestamp: serializeReportTimestamp(data.timestamp) || new Date(0).toISOString(),
    formattedTime: typeof data.formattedTime === 'string' ? data.formattedTime : '',
    method: typeof data.method === 'string' ? data.method : 'CAMERA_SCAN',
    ...(typeof data.scannerDeviceId === 'string' ? { scannerDeviceId: data.scannerDeviceId } : {}),
    ...(typeof data.recordedByUid === 'string' ? { recordedByUid: data.recordedByUid } : {}),
    ...(data.attendanceStatus === 'EXCUSED' || data.attendanceStatus === 'PRESENT'
      ? { attendanceStatus: data.attendanceStatus }
      : {}),
    ...(typeof data.remark === 'string' && data.remark ? { remark: data.remark } : {}),
    ...(typeof data.remarkUpdatedByUid === 'string' ? { remarkUpdatedByUid: data.remarkUpdatedByUid } : {}),
    ...(data.isManualOverride === true ? { isManualOverride: true } : {}),
    ...(typeof data.manualOverrideByUid === 'string' ? { manualOverrideByUid: data.manualOverrideByUid } : {}),
    ...(serializeReportTimestamp(data.manualOverrideAt)
      ? { manualOverrideAt: serializeReportTimestamp(data.manualOverrideAt) }
      : {})
  };
}

async function queryStaffForReport({ db, institutionId, actor, department }) {
  const staffCollection = db.collection(`institutions/${institutionId}/staff`);
  const docsById = new Map();

  if (actor.role === 'INSTITUTION_ADMIN') {
    const snap =
      department !== 'ALL'
        ? await staffCollection.where('department', '==', department).get()
        : await staffCollection.get();
    for (const docSnap of snap.docs) {
      docsById.set(docSnap.id, docSnap.data());
    }
  } else {
    const scopedDepartments = department !== 'ALL' ? [department] : actor.managedDepartments;
    const chunks = chunkArray(scopedDepartments, FIRESTORE_IN_QUERY_LIMIT);
    const snapshots = await Promise.all(
      chunks.map((chunk) => staffCollection.where('department', 'in', chunk).get())
    );
    for (const snap of snapshots) {
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        if (isDepartmentInManagedScope(scopedDepartments, data?.department)) {
          docsById.set(docSnap.id, data);
        }
      }
    }
  }

  return Array.from(docsById.entries())
    .map(([docId, data]) => serializeStaffDocument(docId, data, institutionId))
    .filter((item) => item.institutionId === institutionId)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

async function queryEventsForReport({
  db,
  institutionId,
  actor,
  department,
  eventId,
  startDate,
  endDate,
  reportScope,
  timezone,
  HttpsErrorCtor
}) {
  const eventsCollection = db.collection(`institutions/${institutionId}/events`);
  const docsById = new Map();

  if (eventId !== 'ALL') {
    const eventSnap = await db.doc(`institutions/${institutionId}/events/${eventId}`).get();
    if (!eventSnap.exists) {
      throw createError(HttpsErrorCtor, 'not-found', 'Acara atau sesi yang dipilih tidak dijumpai.');
    }
    const eventData = eventSnap.data();
    if (actor.role === 'DEPARTMENT_MANAGER') {
      const scopedDepartments = department !== 'ALL' ? [department] : actor.managedDepartments;
      if (!isEventTargetedToDepartmentManager(scopedDepartments, eventData)) {
        throw createError(
          HttpsErrorCtor,
          'permission-denied',
          'Anda tidak dibenarkan mengakses laporan bagi sesi di luar jabatan seliaan anda.'
        );
      }
    }
    docsById.set(eventSnap.id, eventData);
  } else if (actor.role === 'INSTITUTION_ADMIN') {
    const snap = await eventsCollection.get();
    for (const docSnap of snap.docs) {
      docsById.set(docSnap.id, docSnap.data());
    }
  } else {
    const scopedDepartments = department !== 'ALL' ? [department] : actor.managedDepartments;
    const chunks = chunkArray(scopedDepartments, FIRESTORE_IN_QUERY_LIMIT);
    const snapshots = await Promise.all(
      chunks.map((chunk) =>
        eventsCollection.where('targetDepartments', 'array-contains-any', chunk).get()
      )
    );
    for (const snap of snapshots) {
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
        if (isEventTargetedToDepartmentManager(scopedDepartments, data)) {
          docsById.set(docSnap.id, data);
        }
      }
    }
  }

  let events = Array.from(docsById.entries())
    .map(([docId, data]) => serializeEventDocument(docId, data, institutionId))
    .filter((item) => item.institutionId === institutionId);

  if (reportScope !== 'INSTITUTION_BACKUP' && eventId === 'ALL' && (startDate || endDate)) {
    events = events.filter((eventItem) => {
      const resolvedDate = resolveServerEventDate(eventItem, timezone);
      if (!resolvedDate) return false;
      if (startDate && resolvedDate < startDate) return false;
      if (endDate && resolvedDate > endDate) return false;
      return true;
    });
  }

  return events.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id));
}

async function queryAttendanceForReport({
  db,
  institutionId,
  actor,
  department,
  eventId,
  authorizedEventIds,
  staffDepartmentById
}) {
  const attendanceCollection = db.collection(`institutions/${institutionId}/attendanceRecords`);
  const docsById = new Map();

  if (eventId !== 'ALL') {
    const snap = await attendanceCollection.where('eventId', '==', eventId).get();
    for (const docSnap of snap.docs) {
      docsById.set(docSnap.id, docSnap.data());
    }
  } else if (actor.role === 'INSTITUTION_ADMIN') {
    const snap =
      department !== 'ALL'
        ? await attendanceCollection.where('staffDepartment', '==', department).get()
        : await attendanceCollection.get();
    for (const docSnap of snap.docs) {
      docsById.set(docSnap.id, docSnap.data());
    }
  } else {
    const scopedDepartments = department !== 'ALL' ? [department] : actor.managedDepartments;
    const chunks = chunkArray(scopedDepartments, FIRESTORE_IN_QUERY_LIMIT);
    const snapshots = await Promise.all(
      chunks.map((chunk) => attendanceCollection.where('staffDepartment', 'in', chunk).get())
    );
    for (const snap of snapshots) {
      for (const docSnap of snap.docs) {
        docsById.set(docSnap.id, docSnap.data());
      }
    }
  }

  const scopedDepartments =
    actor.role === 'DEPARTMENT_MANAGER'
      ? department !== 'ALL'
        ? [department]
        : actor.managedDepartments
      : department !== 'ALL'
      ? [department]
      : null;

  return Array.from(docsById.entries())
    .map(([docId, data]) => serializeAttendanceDocument(docId, data, institutionId))
    .filter((record) => {
      if (record.institutionId !== institutionId) return false;
      if (!authorizedEventIds.has(record.eventId)) return false;
      if (scopedDepartments) {
        if (!isDepartmentInManagedScope(scopedDepartments, record.staffDepartment)) {
          return false;
        }
        const canonicalStaffDepartment = staffDepartmentById.get(record.staffId);
        if (actor.role === 'DEPARTMENT_MANAGER' && !canonicalStaffDepartment) {
          return false;
        }
        if (
          canonicalStaffDepartment &&
          !isDepartmentInManagedScope(scopedDepartments, canonicalStaffDepartment)
        ) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || '') || a.id.localeCompare(b.id));
}

export async function executeAuthorizedAttendanceReport({
  db,
  institutionId,
  institutionData,
  settingsData = null,
  actor,
  issuerUid,
  issuerEmail,
  reportScope = 'MATRIX',
  department = 'ALL',
  eventId = 'ALL',
  startDate = null,
  endDate = null,
  now = new Date(),
  HttpsErrorCtor = Error
}) {
  validateReportFiltersAgainstScope({
    actor,
    reportScope,
    department,
    HttpsErrorCtor
  });

  const timezone = resolveInstitutionTimezone({
    institution: institutionData,
    settingsTimezone: settingsData?.timezone || null
  });

  const [staff, events] = await Promise.all([
    queryStaffForReport({
      db,
      institutionId,
      actor,
      department
    }),
    queryEventsForReport({
      db,
      institutionId,
      actor,
      department,
      eventId,
      startDate,
      endDate,
      reportScope,
      timezone,
      HttpsErrorCtor
    })
  ]);

  const authorizedEventIds = new Set(events.map((item) => item.id));
  const staffDepartmentById = new Map(staff.map((item) => [item.id, item.department]));

  const attendanceRecords =
    authorizedEventIds.size === 0
      ? []
      : await queryAttendanceForReport({
          db,
          institutionId,
          actor,
          department,
          eventId,
          authorizedEventIds,
          staffDepartmentById
        });

  const generatedAt = now instanceof Date ? now.toISOString() : new Date(now).toISOString();

  return {
    metadata: {
      institutionId,
      institutionName:
        typeof institutionData?.name === 'string' && institutionData.name.trim()
          ? institutionData.name.trim()
          : institutionId,
      institutionCode:
        typeof institutionData?.code === 'string' && institutionData.code.trim()
          ? institutionData.code.trim()
          : institutionId.toUpperCase(),
      timezone,
      reportScope,
      scopeType: actor.role === 'INSTITUTION_ADMIN' ? 'INSTITUTION' : 'DEPARTMENT',
      authorizedDepartments:
        actor.role === 'INSTITUTION_ADMIN' ? null : [...actor.managedDepartments],
      requestedDepartment: department,
      requestedEventId: eventId,
      startDate: startDate || null,
      endDate: endDate || null,
      generatedAt,
      issuerUid,
      issuerEmail: issuerEmail || actor.verifiedEmail || '',
      issuerRole: actor.role
    },
    staff,
    events,
    attendanceRecords
  };
}
