import {
  isDepartmentInManagedScope,
  isStaffDepartmentEligibleForEvent
} from './departmentManager.js';
import { resolveInstitutionTimezone } from './eventDate.js';
import { assertSessionOperationAvailable } from './sessionOperations.js';

export const ATTENDANCE_MANAGEMENT_ACTIONS = Object.freeze([
  'MARK_PRESENT',
  'MARK_EXCUSED',
  'SAVE_REMARK',
  'RESET_OVERRIDE',
  'GET_HISTORY'
]);

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_REMARK_LENGTH = 500;
const QR_SCAN_METHODS = new Set(['CAMERA_SCAN', 'KIOSK_SCAN', 'SIMULATOR']);

function createError(HttpsErrorCtor, code, message) {
  if (typeof HttpsErrorCtor === 'function') {
    return new HttpsErrorCtor(code, message);
  }
  const err = new Error(message);
  err.code = code;
  return err;
}

export function normalizeAttendanceRemark(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_REMARK_LENGTH);
}

export function formatAttendanceTimeInTimezone(date, timezone) {
  const validTz = resolveInstitutionTimezone({ settingsTimezone: timezone });
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: validTz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kuala_Lumpur',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(date);
  }
}

export function validateManageAttendancePayload(data, HttpsErrorCtor = Error) {
  const payload = data && typeof data === 'object' ? data : {};
  const action = typeof payload.action === 'string' ? payload.action.trim().toUpperCase() : '';

  if (action === 'MARK_ABSENT' || payload.status === 'ABSENT') {
    throw createError(
      HttpsErrorCtor,
      'invalid-argument',
      'ABSENT status is system-calculated and cannot be set manually.'
    );
  }

  if (!ATTENDANCE_MANAGEMENT_ACTIONS.includes(action)) {
    throw createError(
      HttpsErrorCtor,
      'invalid-argument',
      'Invalid attendance management action.'
    );
  }

  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  const eventId = typeof payload.eventId === 'string' ? payload.eventId.trim() : '';
  const staffId = typeof payload.staffId === 'string' ? payload.staffId.trim() : '';

  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw createError(HttpsErrorCtor, 'invalid-argument', 'Konteks institusi tidak sah.');
  }
  if (!VALID_ID_PATTERN.test(eventId)) {
    throw createError(HttpsErrorCtor, 'invalid-argument', 'ID sesi tidak sah.');
  }
  if (!VALID_ID_PATTERN.test(staffId)) {
    throw createError(HttpsErrorCtor, 'invalid-argument', 'ID staf tidak sah.');
  }

  const remark = normalizeAttendanceRemark(payload.remark);
  if (action === 'MARK_EXCUSED' && !remark) {
    throw createError(
      HttpsErrorCtor,
      'invalid-argument',
      'A remark is required when marking attendance as EXCUSED / MC.'
    );
  }

  const source =
    typeof payload.source === 'string' && payload.source.trim()
      ? payload.source.trim().slice(0, 64)
      : 'ACTIVITY_REPORT_MODAL';

  return {
    action,
    institutionId,
    eventId,
    staffId,
    remark,
    source
  };
}

export function isOriginalQrScanRecord(recordData) {
  if (!recordData || typeof recordData !== 'object') return false;
  return QR_SCAN_METHODS.has(recordData.method);
}

export function hasManualOverrideRecord(recordData) {
  if (!recordData || typeof recordData !== 'object') return false;
  return Boolean(
    recordData.isManualOverride === true ||
      recordData.method === 'MANUAL_OVERRIDE' ||
      recordData.attendanceStatus === 'EXCUSED' ||
      recordData.originalScan
  );
}

export function deriveRecordStatusForAudit(recordData, eventData) {
  if (recordData) {
    if (recordData.attendanceStatus === 'EXCUSED') return 'EXCUSED';
    return 'PRESENT';
  }
  return eventData?.status === 'OPEN' ? 'OPEN_EMPTY' : 'ABSENT';
}

export function assertStaffEligibleForManualManagement({
  actor,
  institutionId,
  eventData,
  staffData,
  snapshotDocExists,
  existingRecordData,
  HttpsErrorCtor = Error
}) {
  if (!eventData || eventData.institutionId !== institutionId) {
    throw createError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui dalam institusi ini.');
  }

  if (eventData.status === 'ARCHIVED') {
    throw createError(HttpsErrorCtor, 'failed-precondition', 'Sesi arkib adalah baca sahaja.');
  }
  assertSessionOperationAvailable(eventData, HttpsErrorCtor);

  if (!staffData || staffData.institutionId !== institutionId) {
    throw createError(HttpsErrorCtor, 'not-found', 'Rekod staf tidak ditemui dalam institusi ini.');
  }

  if (actor.role === 'DEPARTMENT_MANAGER') {
    if (!isDepartmentInManagedScope(actor.managedDepartments, staffData.department)) {
      throw createError(
        HttpsErrorCtor,
        'permission-denied',
        'Pengurus Jabatan hanya boleh mengurus rekod kehadiran staf dalam jabatan seliaan sendiri.'
      );
    }
  }

  if (existingRecordData) {
    return;
  }

  if (eventData.status === 'DRAFT') {
    throw createError(
      HttpsErrorCtor,
      'failed-precondition',
      'Rekod kehadiran tidak boleh diubah bagi sesi berstatus DRAFT.'
    );
  }

  const hasAudienceSnapshot =
    typeof eventData.audienceSnapshotCount === 'number' && Boolean(eventData.openedAt);
  if (!hasAudienceSnapshot) {
    throw createError(
      HttpsErrorCtor,
      'failed-precondition',
      'Kelayakan sejarah sesi ini tidak dapat disahkan (UNKNOWN), jadi perubahan manual tidak dibenarkan.'
    );
  }

  if (staffData.status !== 'ACTIVE') {
    throw createError(
      HttpsErrorCtor,
      'failed-precondition',
      'Staf tidak aktif dan tidak layak untuk sesi ini.'
    );
  }

  if (!isStaffDepartmentEligibleForEvent(staffData.department, eventData)) {
    throw createError(
      HttpsErrorCtor,
      'failed-precondition',
      'Staf berada di luar sasaran bahagian bagi sesi ini (NOT_ELIGIBLE).'
    );
  }

  if (eventData.audienceSnapshotCount > 0 && snapshotDocExists === false) {
    throw createError(
      HttpsErrorCtor,
      'failed-precondition',
      'Staf tidak termasuk dalam senarai kelayakan (audience snapshot) bagi sesi ini.'
    );
  }
}

function serializeAuditTimestamp(value) {
  if (!value) return null;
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
  return null;
}

export async function executeManageAttendanceRecord({
  db,
  actor,
  actorUid,
  actorEmail,
  assertCanManageEvent,
  institutionId,
  eventId,
  staffId,
  action,
  remark = '',
  source = 'ACTIVITY_REPORT_MODAL',
  timezone = 'Asia/Kuala_Lumpur',
  now = new Date(),
  serverTimestamp,
  deleteField,
  HttpsErrorCtor = Error
}) {
  const eventRef = db.doc(`institutions/${institutionId}/events/${eventId}`);
  const staffRef = db.doc(`institutions/${institutionId}/staff/${staffId}`);
  const snapshotRef = db.doc(`institutions/${institutionId}/events/${eventId}/participantSnapshot/${staffId}`);
  const recordId = `${eventId}__${staffId}`;
  const recordRef = db.doc(`institutions/${institutionId}/attendanceRecords/${recordId}`);
  const remarkRef = db.doc(`institutions/${institutionId}/attendanceRemarks/${recordId}`);
  const auditCollection = db.collection(`institutions/${institutionId}/events/${eventId}/attendanceAuditLogs`);

  return db.runTransaction(async (transaction) => {
    const [eventSnapshot, staffSnapshot, participantSnapshot, recordSnapshot, remarkSnapshot] = await Promise.all([
      transaction.get(eventRef),
      transaction.get(staffRef),
      transaction.get(snapshotRef),
      transaction.get(recordRef),
      transaction.get(remarkRef)
    ]);

    if (!eventSnapshot.exists) {
      throw createError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
    }
    const eventData = eventSnapshot.data();
    assertCanManageEvent(actor, actorUid, eventData);

    if (!staffSnapshot.exists) {
      throw createError(HttpsErrorCtor, 'not-found', 'Staf tidak ditemui.');
    }
    const staffData = staffSnapshot.data();
    const recordData = recordSnapshot.exists ? recordSnapshot.data() : null;
    const remarkData = remarkSnapshot.exists ? remarkSnapshot.data() : null;

    assertStaffEligibleForManualManagement({
      actor,
      institutionId,
      eventData,
      staffData,
      snapshotDocExists: participantSnapshot.exists,
      existingRecordData: recordData,
      HttpsErrorCtor
    });

    const previousStatus = deriveRecordStatusForAudit(recordData, eventData);
    const previousRemark =
      typeof remarkData?.remark === 'string' && remarkData.remark.trim()
        ? remarkData.remark.trim()
        : typeof recordData?.remark === 'string' && recordData.remark.trim()
        ? recordData.remark.trim()
        : null;

    const ts = serverTimestamp();
    const formattedNow = formatAttendanceTimeInTimezone(now, timezone);

    const writeAuditEntry = ({
      actionType,
      newStatus,
      newRemark
    }) => {
      const auditRef = auditCollection.doc();
      transaction.create(auditRef, {
        id: auditRef.id,
        institutionId,
        eventId,
        staffId,
        previousStatus,
        newStatus,
        actionType,
        previousRemark,
        newRemark,
        modifiedByUid: actorUid,
        modifiedByEmail: actorEmail || '',
        modifiedByRole: actor.role,
        source,
        timestamp: ts
      });
    };

    if (action === 'MARK_PRESENT') {
      if (recordData && recordData.attendanceStatus !== 'EXCUSED') {
        return {
          status: 'PRESENT',
          changed: false,
          remark: previousRemark
        };
      }

      if (recordData?.originalScan) {
        const orig = recordData.originalScan;
        transaction.update(recordRef, {
          attendanceStatus: 'PRESENT',
          timestamp: orig.timestamp,
          formattedTime: orig.formattedTime || formattedNow,
          method: orig.method || 'CAMERA_SCAN',
          recordedByUid: orig.recordedByUid || actorUid,
          ...(orig.scannerDeviceId ? { scannerDeviceId: orig.scannerDeviceId } : {}),
          isManualOverride: deleteField(),
          manualOverrideByUid: deleteField(),
          manualOverrideAt: deleteField(),
          originalScan: deleteField(),
          updatedAt: ts
        });
      } else if (recordData) {
        transaction.update(recordRef, {
          attendanceStatus: 'PRESENT',
          method: 'MANUAL_OVERRIDE',
          timestamp: ts,
          formattedTime: formattedNow,
          recordedByUid: actorUid,
          isManualOverride: true,
          manualOverrideByUid: actorUid,
          manualOverrideAt: ts,
          updatedAt: ts
        });
      } else {
        transaction.set(recordRef, {
          id: recordId,
          institutionId,
          eventId,
          eventName: eventData.name || '',
          staffId,
          staffName: staffData.name || '',
          staffDepartment: staffData.department || '',
          timestamp: ts,
          formattedTime: formattedNow,
          method: 'MANUAL_OVERRIDE',
          recordedByUid: actorUid,
          attendanceStatus: 'PRESENT',
          isManualOverride: true,
          manualOverrideByUid: actorUid,
          manualOverrideAt: ts,
          ...(previousRemark ? { remark: previousRemark, remarkUpdatedByUid: actorUid } : {}),
          updatedAt: ts
        });
      }

      writeAuditEntry({
        actionType: 'MARK_PRESENT',
        newStatus: 'PRESENT',
        newRemark: previousRemark
      });

      return {
        status: 'PRESENT',
        changed: true,
        remark: previousRemark
      };
    }

    if (action === 'MARK_EXCUSED') {
      const cleanRemark = normalizeAttendanceRemark(remark);
      if (!cleanRemark) {
        throw createError(
          HttpsErrorCtor,
          'invalid-argument',
          'A remark is required when marking attendance as EXCUSED / MC.'
        );
      }

      if (recordData) {
        const shouldPreserveOriginalScan =
          !recordData.originalScan && isOriginalQrScanRecord(recordData);
        const preservedOriginalScan = shouldPreserveOriginalScan
          ? {
              timestamp: recordData.timestamp,
              formattedTime: recordData.formattedTime || '',
              method: recordData.method,
              recordedByUid: recordData.recordedByUid || '',
              ...(recordData.scannerDeviceId ? { scannerDeviceId: recordData.scannerDeviceId } : {})
            }
          : recordData.originalScan || null;

        transaction.update(recordRef, {
          attendanceStatus: 'EXCUSED',
          remark: cleanRemark,
          remarkUpdatedByUid: actorUid,
          isManualOverride: true,
          manualOverrideByUid: actorUid,
          manualOverrideAt: ts,
          ...(preservedOriginalScan ? { originalScan: preservedOriginalScan } : {}),
          updatedAt: ts
        });
      } else {
        transaction.set(recordRef, {
          id: recordId,
          institutionId,
          eventId,
          eventName: eventData.name || '',
          staffId,
          staffName: staffData.name || '',
          staffDepartment: staffData.department || '',
          timestamp: ts,
          formattedTime: formattedNow,
          method: 'MANUAL_OVERRIDE',
          recordedByUid: actorUid,
          attendanceStatus: 'EXCUSED',
          remark: cleanRemark,
          remarkUpdatedByUid: actorUid,
          isManualOverride: true,
          manualOverrideByUid: actorUid,
          manualOverrideAt: ts,
          updatedAt: ts
        });
      }

      transaction.set(remarkRef, {
        id: recordId,
        institutionId,
        eventId,
        staffId,
        staffDepartment: staffData.department || '',
        remark: cleanRemark,
        updatedByUid: actorUid,
        updatedByEmail: actorEmail || '',
        updatedAt: ts
      });

      writeAuditEntry({
        actionType: 'MARK_EXCUSED',
        newStatus: 'EXCUSED',
        newRemark: cleanRemark
      });

      return {
        status: 'EXCUSED',
        changed: true,
        remark: cleanRemark
      };
    }

    if (action === 'SAVE_REMARK') {
      const cleanRemark = normalizeAttendanceRemark(remark);

      if (cleanRemark) {
        transaction.set(remarkRef, {
          id: recordId,
          institutionId,
          eventId,
          staffId,
          staffDepartment: staffData.department || '',
          remark: cleanRemark,
          updatedByUid: actorUid,
          updatedByEmail: actorEmail || '',
          updatedAt: ts
        });
        if (recordData) {
          transaction.update(recordRef, {
            remark: cleanRemark,
            remarkUpdatedByUid: actorUid,
            updatedAt: ts
          });
        }
        writeAuditEntry({
          actionType: 'UPDATE_REMARK',
          newStatus: previousStatus,
          newRemark: cleanRemark
        });
        return {
          status: previousStatus,
          changed: previousRemark !== cleanRemark,
          remark: cleanRemark
        };
      }

      // Clearing remark NEVER deletes an attendance record or converts EXCUSED/PRESENT to another status
      if (remarkSnapshot.exists) {
        transaction.delete(remarkRef);
      }
      if (recordData && (recordData.remark !== undefined || recordData.remarkUpdatedByUid !== undefined)) {
        transaction.update(recordRef, {
          remark: deleteField(),
          remarkUpdatedByUid: deleteField(),
          updatedAt: ts
        });
      }
      writeAuditEntry({
        actionType: 'CLEAR_REMARK',
        newStatus: previousStatus,
        newRemark: null
      });
      return {
        status: previousStatus,
        changed: previousRemark !== null,
        remark: null
      };
    }

    if (action === 'RESET_OVERRIDE') {
      if (!recordData || !hasManualOverrideRecord(recordData)) {
        throw createError(
          HttpsErrorCtor,
          'failed-precondition',
          'No manual attendance override exists to reset. Original QR scan records cannot be deleted.'
        );
      }

      if (recordData.originalScan) {
        const orig = recordData.originalScan;
        transaction.update(recordRef, {
          attendanceStatus: 'PRESENT',
          timestamp: orig.timestamp,
          formattedTime: orig.formattedTime || formattedNow,
          method: orig.method || 'CAMERA_SCAN',
          recordedByUid: orig.recordedByUid || actorUid,
          ...(orig.scannerDeviceId ? { scannerDeviceId: orig.scannerDeviceId } : {}),
          isManualOverride: deleteField(),
          manualOverrideByUid: deleteField(),
          manualOverrideAt: deleteField(),
          originalScan: deleteField(),
          updatedAt: ts
        });

        writeAuditEntry({
          actionType: 'RESET_OVERRIDE',
          newStatus: 'PRESENT',
          newRemark: previousRemark
        });

        return {
          status: 'PRESENT',
          changed: true,
          restoredOriginalScan: true,
          remark: previousRemark
        };
      }

      // Pure manual override without an underlying QR scan: remove manual attendance record
      // so the system derives ABSENT (if CLOSED) or OPEN_EMPTY (if OPEN)
      transaction.delete(recordRef);
      const derivedStatus = eventData.status === 'OPEN' ? 'OPEN_EMPTY' : 'ABSENT';
      writeAuditEntry({
        actionType: 'RESET_OVERRIDE',
        newStatus: derivedStatus,
        newRemark: previousRemark
      });

      return {
        status: derivedStatus,
        changed: true,
        restoredOriginalScan: false,
        remark: previousRemark
      };
    }

    throw createError(HttpsErrorCtor, 'invalid-argument', 'Unsupported attendance action.');
  });
}

export async function fetchAttendanceRecordAuditHistory({
  db,
  actor,
  actorUid,
  assertCanManageEvent,
  institutionId,
  eventId,
  staffId,
  HttpsErrorCtor = Error
}) {
  const [eventSnapshot, staffSnapshot] = await Promise.all([
    db.doc(`institutions/${institutionId}/events/${eventId}`).get(),
    db.doc(`institutions/${institutionId}/staff/${staffId}`).get()
  ]);

  if (!eventSnapshot.exists) {
    throw createError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui.');
  }
  const eventData = eventSnapshot.data();
  if (eventData?.institutionId !== institutionId) {
    throw createError(HttpsErrorCtor, 'not-found', 'Sesi tidak ditemui dalam institusi ini.');
  }
  assertCanManageEvent(actor, actorUid, eventData);

  if (staffSnapshot.exists && actor.role === 'DEPARTMENT_MANAGER') {
    const staffData = staffSnapshot.data();
    if (!isDepartmentInManagedScope(actor.managedDepartments, staffData?.department)) {
      throw createError(
        HttpsErrorCtor,
        'permission-denied',
        'Pengurus Jabatan hanya boleh melihat sejarah kehadiran staf dalam jabatan seliaan sendiri.'
      );
    }
  }

  const auditSnap = await db
    .collection(`institutions/${institutionId}/events/${eventId}/attendanceAuditLogs`)
    .where('staffId', '==', staffId)
    .get();

  const entries = auditSnap.docs
    .map((docSnap) => {
      const d = docSnap.data() || {};
      return {
        id: d.id || docSnap.id,
        institutionId: d.institutionId || institutionId,
        eventId: d.eventId || eventId,
        staffId: d.staffId || staffId,
        previousStatus: d.previousStatus || 'UNKNOWN',
        newStatus: d.newStatus || 'UNKNOWN',
        actionType: d.actionType || 'UPDATE_REMARK',
        previousRemark: typeof d.previousRemark === 'string' ? d.previousRemark : null,
        newRemark: typeof d.newRemark === 'string' ? d.newRemark : null,
        modifiedByUid: d.modifiedByUid || '',
        modifiedByEmail: d.modifiedByEmail || '',
        modifiedByRole: d.modifiedByRole || 'INSTITUTION_ADMIN',
        source: d.source || 'ACTIVITY_REPORT_MODAL',
        timestamp: serializeAuditTimestamp(d.timestamp)
      };
    })
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, 25);

  return { entries };
}
