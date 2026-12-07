import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  writeBatch,
  runTransaction,
  query,
  where,
  serverTimestamp
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import {
  app,
  db,
  sanitizeForFirestore,
  normalizeTimestamp,
  handleFirestoreError,
  OperationType
} from './firebase';
import {
  Staff,
  SessionParticipantSnapshotItem,
  EventItem,
  AttendanceRecord,
  AttendanceRemarkRecord,
  AttendanceAuditEntry,
  ManageAttendanceAction,
  ManageAttendanceResult,
  ScanResult,
  ScanMethod,
  ScannerDevice,
  InstitutionMember,
  InstitutionRole
} from '../types';
import { formatDisplayName } from '../utils/staffUtils';
import {
  canActorManageSession,
  isDepartmentInManagedScope,
  isEventTargetedToDepartmentManager,
  isStaffDepartmentEligibleForEvent,
  normalizeManagedDepartments
} from '../utils/departmentManager';
import { normalizeStaffEmail, validateStaffEmail } from '../utils/csvHelper';
import { soundService } from './soundService';

const functions = getFunctions(app, 'asia-southeast1');
const FIRESTORE_IN_QUERY_LIMIT = 30;

export interface OperationalSubscriptionScope {
  role: 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER' | 'OPERATOR';
  managedDepartments?: string[];
  actorUid?: string;
}

function chunkValues<T>(values: T[], chunkSize: number = FIRESTORE_IN_QUERY_LIMIT): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += chunkSize) {
    chunks.push(values.slice(i, i + chunkSize));
  }
  return chunks;
}

class AttendanceEngine {
  // Parse QR string into StaffID (preserves STAFF|{id}, custom prefix, JSON, or raw ID)
  public parseQR(qrRaw: string, qrPrefix: string = 'STAFF'): string | null {
    if (!qrRaw || typeof qrRaw !== 'string') return null;

    const trimmed = qrRaw.trim();
    const upperPrefix = `${qrPrefix.toUpperCase()}|`;

    if (trimmed.toUpperCase().startsWith(upperPrefix)) {
      const extracted = trimmed.slice(upperPrefix.length).trim().toUpperCase();
      return /^[A-Za-z0-9_-]+$/.test(extracted) ? extracted : null;
    }

    if (trimmed.toUpperCase().startsWith('STAFF|')) {
      const extracted = trimmed.slice(6).trim().toUpperCase();
      return /^[A-Za-z0-9_-]+$/.test(extracted) ? extracted : null;
    }

    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        const candidate = (parsed.staffId || parsed.id || '').toString().trim().toUpperCase();
        return /^[A-Za-z0-9_-]+$/.test(candidate) ? candidate : null;
      } catch {
        return null;
      }
    }

    if (/^[A-Za-z0-9_-]+$/.test(trimmed)) {
      return trimmed.toUpperCase();
    }

    return null;
  }

  // Role- and tenant-scoped real-time subscriptions (must satisfy Firestore Rules constraints)
  public subscribeStaff(
    institutionId: string,
    onData: (staff: Staff[]) => void,
    onError?: (err: unknown) => void,
    scope: OperationalSubscriptionScope = { role: 'INSTITUTION_ADMIN' }
  ): () => void {
    if (!institutionId || scope.role === 'OPERATOR') {
      onData([]);
      return () => {};
    }

    const path = `institutions/${institutionId}/staff`;
    const mapStaffDoc = (docSnap: { id: string; data: () => Record<string, any> }): Staff => {
      const d = docSnap.data();
      return {
        id: d.id || docSnap.id,
        institutionId: d.institutionId || institutionId,
        name: d.name,
        department: d.department,
        position: d.position,
        email: d.email,
        phone: d.phone,
        avatarUrl: d.avatarUrl,
        status: d.status || 'ACTIVE',
        updatedByUid: d.updatedByUid,
        updatedAt: normalizeTimestamp(d.updatedAt)
      };
    };

    if (scope.role === 'DEPARTMENT_MANAGER') {
      const departments = normalizeManagedDepartments(scope.managedDepartments);
      if (departments.length === 0) {
        onData([]);
        return () => {};
      }
      const chunks = chunkValues(departments);
      const chunkResults = new Map<number, Staff[]>();
      const emitMerged = () => {
        const merged = new Map<string, Staff>();
        chunkResults.forEach((items) => {
          items.forEach((item) => merged.set(item.id, item));
        });
        const list = Array.from(merged.values()).sort((a, b) => a.id.localeCompare(b.id));
        onData(list);
      };

      const unsubs = chunks.map((deptChunk, idx) =>
        onSnapshot(
          query(
            collection(db, 'institutions', institutionId, 'staff'),
            where('institutionId', '==', institutionId),
            where('department', 'in', deptChunk)
          ),
          (snapshot) => {
            const items: Staff[] = [];
            snapshot.forEach((docSnap) => items.push(mapStaffDoc(docSnap)));
            chunkResults.set(idx, items);
            emitMerged();
          },
          (error) => {
            chunkResults.set(idx, []);
            emitMerged();
            if (onError) onError(error);
            console.warn(`Staff listener notice (${path}):`, error);
          }
        )
      );
      return () => {
        unsubs.forEach((unsub) => unsub());
      };
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'staff'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: Staff[] = [];
        snapshot.forEach((docSnap) => {
          list.push(mapStaffDoc(docSnap));
        });
        list.sort((a, b) => a.id.localeCompare(b.id));
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn(`Staff listener notice (${path}):`, error);
      }
    );
  }

  public subscribeEvents(
    institutionId: string,
    onData: (events: EventItem[]) => void,
    onError?: (err: unknown) => void,
    scope: OperationalSubscriptionScope = { role: 'INSTITUTION_ADMIN' }
  ): () => void {
    if (!institutionId) {
      onData([]);
      return () => {};
    }

    const path = `institutions/${institutionId}/events`;
    const mapEventDoc = (docSnap: { id: string; data: () => Record<string, any> }): EventItem => {
      const d = docSnap.data();
      const event: EventItem = {
        id: d.id || docSnap.id,
        institutionId: d.institutionId || institutionId,
        name: d.name,
        category: d.category,
        date: d.date,
        startTime: d.startTime,
        endTime: d.endTime,
        location: d.location,
        status: d.status,
        ownerUid: d.ownerUid,
        targetDepartments: Array.isArray(d.targetDepartments) ? d.targetDepartments : d.targetDepartments === null ? null : undefined,
        openedAt: d.openedAt ? normalizeTimestamp(d.openedAt) : undefined,
        openedByUid: d.openedByUid,
        closedAt: d.closedAt ? normalizeTimestamp(d.closedAt) : undefined,
        closedByUid: d.closedByUid,
        closingRemark: typeof d.closingRemark === 'string' ? d.closingRemark : undefined,
        reportSlug: typeof d.reportSlug === 'string' ? d.reportSlug : undefined,
        reportSlugCreatedAt: d.reportSlugCreatedAt ? normalizeTimestamp(d.reportSlugCreatedAt) : undefined,
        audienceSnapshotCount: typeof d.audienceSnapshotCount === 'number' ? d.audienceSnapshotCount : undefined,
        description: d.description,
        targetCount: d.targetCount,
        createdByUid: d.createdByUid,
        createdAt: normalizeTimestamp(d.createdAt),
        updatedAt: normalizeTimestamp(d.updatedAt)
      };
      const canManageEvent = scope.role === 'INSTITUTION_ADMIN' || (
        scope.role === 'DEPARTMENT_MANAGER' && canActorManageSession({
          role: 'DEPARTMENT_MANAGER',
          actorUid: scope.actorUid,
          managedDepartments: scope.managedDepartments,
          event
        })
      );
      if (canManageEvent && d.maintenanceOperation?.type === 'RENAME') {
        event.renameRecoveryAvailable = true;
      }
      return event;
    };

    if (scope.role === 'OPERATOR') {
      return onSnapshot(
        query(
          collection(db, 'institutions', institutionId, 'events'),
          where('institutionId', '==', institutionId),
          where('status', '==', 'OPEN')
        ),
        (snapshot) => {
          const list: EventItem[] = [];
          snapshot.forEach((docSnap) => list.push(mapEventDoc(docSnap)));
          list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          onData(list);
        },
        (error) => {
          onData([]);
          if (onError) onError(error);
          console.warn(`Events listener notice (${path}):`, error);
        }
      );
    }

    if (scope.role === 'DEPARTMENT_MANAGER') {
      const departments = normalizeManagedDepartments(scope.managedDepartments);
      if (departments.length === 0) {
        onData([]);
        return () => {};
      }
      const chunks = chunkValues(departments);
      const chunkResults = new Map<number, EventItem[]>();
      const emitMerged = () => {
        const merged = new Map<string, EventItem>();
        chunkResults.forEach((items) => {
          items.forEach((item) => merged.set(item.id, item));
        });
        const list = Array.from(merged.values()).sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        onData(list);
      };

      const unsubs = chunks.map((deptChunk, idx) =>
        onSnapshot(
          query(
            collection(db, 'institutions', institutionId, 'events'),
            where('institutionId', '==', institutionId),
            where('targetDepartments', 'array-contains-any', deptChunk)
          ),
          (snapshot) => {
            const items: EventItem[] = [];
            snapshot.forEach((docSnap) => items.push(mapEventDoc(docSnap)));
            chunkResults.set(idx, items);
            emitMerged();
          },
          (error) => {
            chunkResults.set(idx, []);
            emitMerged();
            if (onError) onError(error);
            console.warn(`Events listener notice (${path}):`, error);
          }
        )
      );
      return () => {
        unsubs.forEach((unsub) => unsub());
      };
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'events'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: EventItem[] = [];
        snapshot.forEach((docSnap) => {
          list.push(mapEventDoc(docSnap));
        });
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn(`Events listener notice (${path}):`, error);
      }
    );
  }

  public subscribeAttendanceRecords(
    institutionId: string,
    onData: (records: AttendanceRecord[]) => void,
    onError?: (err: unknown) => void,
    scope: OperationalSubscriptionScope = { role: 'INSTITUTION_ADMIN' }
  ): () => void {
    if (!institutionId) {
      onData([]);
      return () => {};
    }

    const path = `institutions/${institutionId}/attendanceRecords`;
    const mapRecordDoc = (docSnap: { id: string; data: () => Record<string, any> }): AttendanceRecord => {
      const d = docSnap.data();
      return {
        id: d.id || docSnap.id,
        institutionId: d.institutionId || institutionId,
        eventId: d.eventId,
        eventName: d.eventName,
        staffId: d.staffId,
        staffName: d.staffName,
        staffDepartment: d.staffDepartment,
        timestamp: normalizeTimestamp(d.timestamp),
        formattedTime: d.formattedTime,
        method: d.method,
        scannerDeviceId: d.scannerDeviceId,
        recordedByUid: d.recordedByUid,
        attendanceStatus:
          d.attendanceStatus === 'EXCUSED' || d.attendanceStatus === 'PRESENT'
            ? d.attendanceStatus
            : undefined,
        remark: typeof d.remark === 'string' ? d.remark : undefined,
        remarkUpdatedByUid: d.remarkUpdatedByUid,
        isManualOverride: d.isManualOverride === true ? true : undefined,
        manualOverrideByUid:
          typeof d.manualOverrideByUid === 'string' ? d.manualOverrideByUid : undefined,
        manualOverrideAt: d.manualOverrideAt ? normalizeTimestamp(d.manualOverrideAt) : undefined,
        originalScan:
          d.originalScan && typeof d.originalScan === 'object'
            ? {
                timestamp: normalizeTimestamp(d.originalScan.timestamp),
                formattedTime:
                  typeof d.originalScan.formattedTime === 'string'
                    ? d.originalScan.formattedTime
                    : '',
                method: d.originalScan.method,
                ...(typeof d.originalScan.scannerDeviceId === 'string'
                  ? { scannerDeviceId: d.originalScan.scannerDeviceId }
                  : {}),
                ...(typeof d.originalScan.recordedByUid === 'string'
                  ? { recordedByUid: d.originalScan.recordedByUid }
                  : {})
              }
            : undefined
      };
    };

    if (scope.role === 'OPERATOR') {
      if (!scope.actorUid) {
        onData([]);
        return () => {};
      }
      return onSnapshot(
        query(
          collection(db, 'institutions', institutionId, 'attendanceRecords'),
          where('institutionId', '==', institutionId),
          where('recordedByUid', '==', scope.actorUid)
        ),
        (snapshot) => {
          const list: AttendanceRecord[] = [];
          snapshot.forEach((docSnap) => list.push(mapRecordDoc(docSnap)));
          list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
          onData(list);
        },
        (error) => {
          onData([]);
          if (onError) onError(error);
          console.warn(`Attendance records listener notice (${path}):`, error);
        }
      );
    }

    if (scope.role === 'DEPARTMENT_MANAGER') {
      const departments = normalizeManagedDepartments(scope.managedDepartments);
      if (departments.length === 0) {
        onData([]);
        return () => {};
      }
      const chunks = chunkValues(departments);
      const chunkResults = new Map<number, AttendanceRecord[]>();
      const emitMerged = () => {
        const merged = new Map<string, AttendanceRecord>();
        chunkResults.forEach((items) => {
          items.forEach((item) => merged.set(item.id, item));
        });
        const list = Array.from(merged.values()).sort(
          (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        );
        onData(list);
      };

      const unsubs = chunks.map((deptChunk, idx) =>
        onSnapshot(
          query(
            collection(db, 'institutions', institutionId, 'attendanceRecords'),
            where('institutionId', '==', institutionId),
            where('staffDepartment', 'in', deptChunk)
          ),
          (snapshot) => {
            const items: AttendanceRecord[] = [];
            snapshot.forEach((docSnap) => items.push(mapRecordDoc(docSnap)));
            chunkResults.set(idx, items);
            emitMerged();
          },
          (error) => {
            chunkResults.set(idx, []);
            emitMerged();
            if (onError) onError(error);
            console.warn(`Attendance records listener notice (${path}):`, error);
          }
        )
      );
      return () => {
        unsubs.forEach((unsub) => unsub());
      };
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'attendanceRecords'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: AttendanceRecord[] = [];
        snapshot.forEach((docSnap) => {
          list.push(mapRecordDoc(docSnap));
        });
        list.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn(`Attendance records listener notice (${path}):`, error);
      }
    );
  }

  public subscribeAttendanceRemarks(
    institutionId: string,
    onData: (remarks: AttendanceRemarkRecord[]) => void,
    onError?: (err: unknown) => void,
    scope: OperationalSubscriptionScope = { role: 'INSTITUTION_ADMIN' }
  ): () => void {
    if (!institutionId || scope.role === 'OPERATOR') {
      onData([]);
      return () => {};
    }

    const mapRemarkDoc = (docSnap: {
      id: string;
      data: () => Record<string, any>;
    }): AttendanceRemarkRecord => {
      const d = docSnap.data();
      return {
        id: d.id || docSnap.id,
        institutionId: d.institutionId || institutionId,
        eventId: d.eventId,
        staffId: d.staffId,
        staffDepartment: d.staffDepartment,
        remark: typeof d.remark === 'string' ? d.remark : '',
        updatedByUid: d.updatedByUid,
        updatedByEmail: d.updatedByEmail,
        updatedAt: d.updatedAt ? normalizeTimestamp(d.updatedAt) : undefined
      };
    };

    if (scope.role === 'DEPARTMENT_MANAGER') {
      const departments = normalizeManagedDepartments(scope.managedDepartments);
      if (departments.length === 0) {
        onData([]);
        return () => {};
      }
      const chunks = chunkValues(departments);
      const chunkResults = new Map<number, AttendanceRemarkRecord[]>();
      const emitMerged = () => {
        const merged = new Map<string, AttendanceRemarkRecord>();
        chunkResults.forEach((items) => {
          items.forEach((item) => merged.set(item.id, item));
        });
        onData(Array.from(merged.values()));
      };

      const unsubs = chunks.map((deptChunk, idx) =>
        onSnapshot(
          query(
            collection(db, 'institutions', institutionId, 'attendanceRemarks'),
            where('institutionId', '==', institutionId),
            where('staffDepartment', 'in', deptChunk)
          ),
          (snapshot) => {
            const items: AttendanceRemarkRecord[] = [];
            snapshot.forEach((docSnap) => items.push(mapRemarkDoc(docSnap)));
            chunkResults.set(idx, items);
            emitMerged();
          },
          (error) => {
            chunkResults.set(idx, []);
            emitMerged();
            if (onError) onError(error);
            console.warn('Attendance remarks listener notice:', error);
          }
        )
      );
      return () => {
        unsubs.forEach((unsub) => unsub());
      };
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'attendanceRemarks'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: AttendanceRemarkRecord[] = [];
        snapshot.forEach((docSnap) => list.push(mapRemarkDoc(docSnap)));
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn('Attendance remarks listener notice:', error);
      }
    );
  }

  public subscribeEventParticipantSnapshot(
    institutionId: string,
    eventId: string,
    onData: (participants: SessionParticipantSnapshotItem[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!institutionId || !eventId) {
      onData([]);
      return () => {};
    }

    return onSnapshot(
      collection(db, 'institutions', institutionId, 'events', eventId, 'participantSnapshot'),
      (snapshot) => {
        const list: SessionParticipantSnapshotItem[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            staffId: typeof d.staffId === 'string' && d.staffId ? d.staffId : docSnap.id,
            staffName: typeof d.staffName === 'string' ? d.staffName : '',
            staffDepartment: typeof d.staffDepartment === 'string' ? d.staffDepartment : ''
          });
        });
        list.sort((a, b) =>
          (a.staffName || a.staffId).localeCompare(b.staffName || b.staffId)
        );
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
      }
    );
  }

  public async fetchOpenSessionAttendanceForParticipants(
    institutionId: string,
    eventId: string,
    staffIds: string[]
  ): Promise<AttendanceRecord[]> {
    if (!institutionId || !eventId || staffIds.length === 0) {
      return [];
    }

    const uniqueIds = Array.from(new Set(staffIds.filter(Boolean)));
    const chunks = chunkValues(uniqueIds, 40);
    const records: AttendanceRecord[] = [];

    for (const chunk of chunks) {
      const snaps = await Promise.all(
        chunk.map((staffId) =>
          getDoc(
            doc(
              db,
              'institutions',
              institutionId,
              'attendanceRecords',
              `${eventId}__${staffId}`
            )
          ).catch(() => null)
        )
      );

      snaps.forEach((docSnap) => {
        if (!docSnap || !docSnap.exists()) return;
        const d = docSnap.data();
        records.push({
          id: d.id || docSnap.id,
          institutionId: d.institutionId || institutionId,
          eventId: d.eventId || eventId,
          eventName: d.eventName || '',
          staffId: d.staffId || '',
          staffName: d.staffName || '',
          staffDepartment: d.staffDepartment || '',
          timestamp: normalizeTimestamp(d.timestamp),
          formattedTime: d.formattedTime || '',
          method: d.method,
          scannerDeviceId: d.scannerDeviceId,
          recordedByUid: d.recordedByUid,
          attendanceStatus:
            d.attendanceStatus === 'EXCUSED' || d.attendanceStatus === 'PRESENT'
              ? d.attendanceStatus
              : undefined,
          remark: typeof d.remark === 'string' ? d.remark : undefined,
          remarkUpdatedByUid: d.remarkUpdatedByUid,
          isManualOverride: d.isManualOverride === true ? true : undefined,
          manualOverrideByUid:
            typeof d.manualOverrideByUid === 'string' ? d.manualOverrideByUid : undefined,
          manualOverrideAt: d.manualOverrideAt ? normalizeTimestamp(d.manualOverrideAt) : undefined
        });
      });
    }

    records.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return records;
  }

  public subscribeMembers(
    institutionId: string,
    onData: (members: InstitutionMember[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!institutionId) {
      onData([]);
      return () => {};
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'members'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: InstitutionMember[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            uid: d.uid || docSnap.id,
            institutionId: d.institutionId || institutionId,
            email: d.email,
            displayName: d.displayName,
            role: d.role,
            status: d.status,
            managedDepartments: Array.isArray(d.managedDepartments) ? d.managedDepartments : null,
            assignedByUid: d.assignedByUid,
            createdAt: normalizeTimestamp(d.createdAt),
            updatedAt: normalizeTimestamp(d.updatedAt)
          });
        });
        list.sort((a, b) => (a.email || '').localeCompare(b.email || ''));
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn('Members listener notice:', error);
      }
    );
  }

  public subscribeScannerDevices(
    institutionId: string,
    onData: (devices: ScannerDevice[]) => void,
    onError?: (err: unknown) => void
  ): () => void {
    if (!institutionId) {
      onData([]);
      return () => {};
    }

    return onSnapshot(
      query(
        collection(db, 'institutions', institutionId, 'scannerDevices'),
        where('institutionId', '==', institutionId)
      ),
      (snapshot) => {
        const list: ScannerDevice[] = [];
        snapshot.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            id: d.id || docSnap.id,
            institutionId: d.institutionId || institutionId,
            label: d.label,
            status: d.status,
            registeredByUid: d.registeredByUid,
            createdAt: normalizeTimestamp(d.createdAt),
            lastSeenAt: d.lastSeenAt ? normalizeTimestamp(d.lastSeenAt) : undefined
          });
        });
        list.sort((a, b) => a.label.localeCompare(b.label));
        onData(list);
      },
      (error) => {
        onData([]);
        if (onError) onError(error);
        console.warn('Scanner devices listener notice:', error);
      }
    );
  }

  // Staff CRUD (Authoritative Firestore, no auto-seed, no resurrection, normalized unique email)
  public async upsertStaff(institutionId: string, staff: Staff, actorUid: string): Promise<void> {
    const cleanId = staff.id.trim().toUpperCase();
    const { email: normalizedEmail, error: emailError } = validateStaffEmail(staff.email);
    if (emailError) {
      throw new Error(emailError);
    }

    const path = `institutions/${institutionId}/staff/${cleanId}`;
    try {
      const duplicateSnap = await getDocs(
        query(
          collection(db, 'institutions', institutionId, 'staff'),
          where('institutionId', '==', institutionId),
          where('email', '==', normalizedEmail)
        )
      );
      const conflictDoc = duplicateSnap.docs.find((docSnap) => docSnap.id.toUpperCase() !== cleanId);
      if (conflictDoc) {
        throw new Error(
          `Email "${normalizedEmail}" is already registered to staff ${conflictDoc.id} in this institution.`
        );
      }

      await setDoc(
        doc(db, 'institutions', institutionId, 'staff', cleanId),
        sanitizeForFirestore({
          ...staff,
          id: cleanId,
          institutionId,
          email: normalizedEmail,
          updatedByUid: actorUid,
          updatedAt: serverTimestamp()
        })
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes('already registered')) {
        throw error;
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  public async syncStaffBatch(institutionId: string, staffItems: Staff[], actorUid: string): Promise<void> {
    const normalizedItems: Staff[] = [];
    const incomingEmailOwnerByEmail = new Map<string, string>();
    const incomingEmailById = new Map<string, string>();

    for (const item of staffItems) {
      const cleanId = item.id.trim().toUpperCase();
      const { email: normalizedEmail, error: emailError } = validateStaffEmail(item.email);
      if (emailError) {
        throw new Error(`Staff ${cleanId}: ${emailError}`);
      }

      const priorEmail = incomingEmailById.get(cleanId);
      if (priorEmail && priorEmail !== normalizedEmail) {
        if (incomingEmailOwnerByEmail.get(priorEmail) === cleanId) {
          incomingEmailOwnerByEmail.delete(priorEmail);
        }
      }

      const existingBatchOwner = incomingEmailOwnerByEmail.get(normalizedEmail);
      if (existingBatchOwner && existingBatchOwner !== cleanId) {
        throw new Error(
          `Duplicate email "${normalizedEmail}" between staff ${existingBatchOwner} and ${cleanId} in this batch.`
        );
      }

      incomingEmailOwnerByEmail.set(normalizedEmail, cleanId);
      incomingEmailById.set(cleanId, normalizedEmail);
      normalizedItems.push({
        ...item,
        id: cleanId,
        institutionId,
        email: normalizedEmail
      });
    }

    const uniqueNormalizedEmails = Array.from(new Set(normalizedItems.map((item) => normalizeStaffEmail(item.email)).filter(Boolean)));
    const emailChunks = chunkValues(uniqueNormalizedEmails, FIRESTORE_IN_QUERY_LIMIT);

    for (const emailChunk of emailChunks) {
      const existingSnap = await getDocs(
        query(
          collection(db, 'institutions', institutionId, 'staff'),
          where('institutionId', '==', institutionId),
          where('email', 'in', emailChunk)
        )
      );
      for (const docSnap of existingSnap.docs) {
        const docId = docSnap.id.toUpperCase();
        const existingEmail = normalizeStaffEmail(docSnap.data()?.email);
        const targetId = incomingEmailOwnerByEmail.get(existingEmail);
        if (!targetId || targetId === docId) continue;

        // Allow swaps within the same batch if docId is explicitly updated to a different email
        const nextEmailForDocId = incomingEmailById.get(docId);
        if (nextEmailForDocId && nextEmailForDocId !== existingEmail) {
          continue;
        }

        throw new Error(
          `Duplicate email "${existingEmail}" is already assigned to existing staff ${docId} in this institution.`
        );
      }
    }

    const chunkSize = 400;
    for (let i = 0; i < normalizedItems.length; i += chunkSize) {
      const chunk = normalizedItems.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      chunk.forEach((s) => {
        const ref = doc(db, 'institutions', institutionId, 'staff', s.id);
        batch.set(
          ref,
          sanitizeForFirestore({
            ...s,
            institutionId,
            updatedByUid: actorUid,
            updatedAt: serverTimestamp()
          })
        );
      });
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `institutions/${institutionId}/staff`);
      }
    }
  }

  public async deleteStaff(institutionId: string, staffId: string): Promise<void> {
    const path = `institutions/${institutionId}/staff/${staffId}`;
    try {
      await deleteDoc(doc(db, 'institutions', institutionId, 'staff', staffId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  private unifiedLifecycleSupported: boolean | null = null;
  private lastLifecycleWarmupAt = 0;

  private isUnifiedLifecycleMissingError(error: unknown): boolean {
    if (this.unifiedLifecycleSupported === true) return false;
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    return (
      code === 'functions/not-found' ||
      code === 'not-found' ||
      code === 'functions/unimplemented' ||
      code === 'unimplemented' ||
      code === 'functions/internal' ||
      code === 'internal'
    );
  }

  private async invokeUnifiedSessionLifecycle<TPayload extends Record<string, unknown>, TResult>(
    payload: TPayload
  ): Promise<TResult> {
    const fn = httpsCallable<TPayload, TResult>(functions, 'manageSessionLifecycle');
    const result = await fn(payload);
    this.unifiedLifecycleSupported = true;
    return result.data;
  }

  public warmupSessionLifecycle(): void {
    if (this.unifiedLifecycleSupported === false) return;
    const now = Date.now();
    if (now - this.lastLifecycleWarmupAt < 4 * 60 * 1000) return;
    this.lastLifecycleWarmupAt = now;
    void this.invokeUnifiedSessionLifecycle<{ action: 'WARMUP' }, { ok: boolean }>({
      action: 'WARMUP'
    }).catch((error) => {
      if (this.isUnifiedLifecycleMissingError(error)) {
        this.unifiedLifecycleSupported = false;
      }
    });
  }

  // Session lifecycle: DRAFT creation and authoritative activation are separate operations,
  // routed through the unified warm manageSessionLifecycle callable with automatic legacy fallback.
  public async createEvent(
    institutionId: string,
    newEventData: Pick<EventItem, 'name' | 'targetDepartments' | 'category'>
  ): Promise<string> {
    try {
      if (this.unifiedLifecycleSupported !== false) {
        try {
          const data = await this.invokeUnifiedSessionLifecycle<
            typeof newEventData & { action: 'CREATE_DRAFT'; institutionId: string },
            { eventId: string }
          >({ action: 'CREATE_DRAFT', ...newEventData, institutionId });
          return data.eventId;
        } catch (unifiedError) {
          if (!this.isUnifiedLifecycleMissingError(unifiedError)) throw unifiedError;
          this.unifiedLifecycleSupported = false;
        }
      }
      const createSession = httpsCallable<typeof newEventData & { institutionId: string }, { eventId: string }>(functions, 'createSessionDraft');
      const result = await createSession({ ...newEventData, institutionId });
      return result.data.eventId;
    } catch (error) {
      throw error instanceof Error ? error : new Error('Failed to create DRAFT session.');
    }
  }

  public async activateEvent(institutionId: string, eventId: string): Promise<void> {
    try {
      if (this.unifiedLifecycleSupported !== false) {
        try {
          await this.invokeUnifiedSessionLifecycle<
            { action: 'ACTIVATE'; institutionId: string; eventId: string },
            { eventId: string; status: 'OPEN'; targetCount: number }
          >({ action: 'ACTIVATE', institutionId, eventId });
          return;
        } catch (unifiedError) {
          if (!this.isUnifiedLifecycleMissingError(unifiedError)) throw unifiedError;
          this.unifiedLifecycleSupported = false;
        }
      }
      const activate = httpsCallable<{ institutionId: string; eventId: string }, { eventId: string; status: 'OPEN'; targetCount: number }>(functions, 'activateSession');
      await activate({ institutionId, eventId });
    } catch (error) {
      throw error instanceof Error ? error : new Error('Failed to activate session.');
    }
  }

  public async startNewSession(
    institutionId: string,
    newEventData: Pick<EventItem, 'name' | 'targetDepartments' | 'category'>
  ): Promise<string> {
    try {
      if (this.unifiedLifecycleSupported !== false) {
        try {
          const data = await this.invokeUnifiedSessionLifecycle<
            typeof newEventData & { action: 'START_NEW'; institutionId: string },
            { eventId: string; status: 'OPEN'; targetCount: number }
          >({ action: 'START_NEW', ...newEventData, institutionId });
          return data.eventId;
        } catch (unifiedError) {
          if (!this.isUnifiedLifecycleMissingError(unifiedError)) throw unifiedError;
          this.unifiedLifecycleSupported = false;
        }
      }
      const newEventId = await this.createEvent(institutionId, newEventData);
      await this.activateEvent(institutionId, newEventId);
      return newEventId;
    } catch (error) {
      throw error instanceof Error ? error : new Error('Failed to start new session.');
    }
  }

  public async setEventStatus(
    institutionId: string,
    eventId: string,
    newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED',
    closingRemark?: string
  ): Promise<void> {
    try {
      if (this.unifiedLifecycleSupported !== false) {
        try {
          await this.invokeUnifiedSessionLifecycle<
            {
              action: 'SET_STATUS';
              institutionId: string;
              eventId: string;
              status: 'OPEN' | 'CLOSED' | 'ARCHIVED';
              closingRemark?: string;
            },
            { eventId: string; status: 'OPEN' | 'CLOSED' | 'ARCHIVED' }
          >({
            action: 'SET_STATUS',
            institutionId,
            eventId,
            status: newStatus,
            ...(closingRemark ? { closingRemark } : {})
          });
          return;
        } catch (unifiedError) {
          if (!this.isUnifiedLifecycleMissingError(unifiedError)) throw unifiedError;
          this.unifiedLifecycleSupported = false;
        }
      }
      const setStatus = httpsCallable<
        { institutionId: string; eventId: string; status: 'OPEN' | 'CLOSED' | 'ARCHIVED'; closingRemark?: string },
        { eventId: string; status: 'OPEN' | 'CLOSED' | 'ARCHIVED' }
      >(functions, 'setSessionStatus');
      await setStatus({ institutionId, eventId, status: newStatus, ...(closingRemark ? { closingRemark } : {}) });
    } catch (error) {
      throw error instanceof Error ? error : new Error('Failed to update session status.');
    }
  }

  public async renameEvent(
    institutionId: string,
    eventId: string,
    name: string
  ): Promise<string> {
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 200) {
      throw new Error('Event title is required (maximum 200 characters).');
    }

    try {
      const renameSession = httpsCallable<
        { institutionId: string; eventId: string; name: string },
        { eventId: string; name: string }
      >(functions, 'updateSessionName');
      const result = await renameSession({ institutionId, eventId, name: trimmed });
      return result.data.name;
    } catch (callableError) {
      const code =
        typeof callableError === 'object' && callableError !== null && 'code' in callableError
          ? String((callableError as { code?: unknown }).code || '')
          : '';
      if (
        code === 'functions/permission-denied' ||
        code === 'permission-denied' ||
        code === 'functions/invalid-argument' ||
        code === 'invalid-argument'
      ) {
        throw callableError instanceof Error
          ? callableError
          : new Error('Failed to update event title.');
      }

      try {
        await updateDoc(doc(db, 'institutions', institutionId, 'events', eventId), {
          name: trimmed,
          updatedAt: serverTimestamp()
        });
        return trimmed;
      } catch (fallbackError) {
        const fbCode =
          typeof fallbackError === 'object' && fallbackError !== null && 'code' in fallbackError
            ? String((fallbackError as { code?: unknown }).code || '')
            : '';
        if (fbCode === 'permission-denied') {
          throw new Error('Only an authorized institution admin or department manager can rename this event.');
        }
        throw new Error('Failed to update event title. Please try again shortly.');
      }
    }
  }

  public async resumeEventRename(institutionId: string, eventId: string): Promise<string> {
    const resumeSessionName = httpsCallable<
      { institutionId: string; eventId: string },
      { eventId: string; name: string; resumed: boolean }
    >(functions, 'resumeSessionName');
    const result = await resumeSessionName({ institutionId, eventId });
    return result.data.name;
  }

  public async updateAttendanceRemark(
    institutionId: string,
    eventId: string,
    staffId: string,
    remark: string
  ): Promise<void> {
    const updateRemark = httpsCallable<
      { institutionId: string; eventId: string; staffId: string; remark: string },
      { status: 'EXCUSED' | 'CLEARED' | 'PRESENT' | 'ABSENT' | 'OPEN_EMPTY' }
    >(functions, 'updateAttendanceRemark');
    await updateRemark({ institutionId, eventId, staffId, remark });
  }

  public async manageAttendanceRecord(
    institutionId: string,
    params: {
      action: ManageAttendanceAction;
      eventId: string;
      staffId: string;
      remark?: string;
    }
  ): Promise<ManageAttendanceResult> {
    const manageFn = httpsCallable<
      {
        action: ManageAttendanceAction;
        institutionId: string;
        eventId: string;
        staffId: string;
        remark?: string;
        source: string;
      },
      ManageAttendanceResult
    >(functions, 'manageAttendanceRecord');
    const result = await manageFn({
      action: params.action,
      institutionId,
      eventId: params.eventId,
      staffId: params.staffId,
      ...(typeof params.remark === 'string' ? { remark: params.remark } : {}),
      source: 'ACTIVITY_REPORT_MODAL'
    });
    return result.data;
  }

  public async getAttendanceRecordAuditHistory(
    institutionId: string,
    eventId: string,
    staffId: string
  ): Promise<AttendanceAuditEntry[]> {
    const historyFn = httpsCallable<
      {
        action: 'GET_HISTORY';
        institutionId: string;
        eventId: string;
        staffId: string;
      },
      { entries: AttendanceAuditEntry[] }
    >(functions, 'manageAttendanceRecord');
    const result = await historyFn({
      action: 'GET_HISTORY',
      institutionId,
      eventId,
      staffId
    });
    return Array.isArray(result.data?.entries) ? result.data.entries : [];
  }

  public async deleteEvent(institutionId: string, eventId: string): Promise<void> {
    try {
      const deleteSession = httpsCallable<
        { institutionId: string; eventId: string },
        { eventId: string; deleted: true }
      >(functions, 'deleteSession');
      await deleteSession({ institutionId, eventId });
    } catch (error) {
      throw error instanceof Error ? error : new Error('Failed to delete session.');
    }
  }

  // Atomic Firestore Transaction Scan Processing (Server-Authoritative Confirmation)
  public async processScan(params: {
    institutionId: string;
    qrString: string;
    method: ScanMethod;
    recordedByUid: string;
    actorRole?: InstitutionRole | null;
    managedDepartments?: string[];
    activeEventId?: string;
    qrPrefix?: string;
    scannerDeviceId?: string;
  }): Promise<ScanResult> {
    const {
      institutionId,
      qrString,
      method,
      recordedByUid,
      actorRole = null,
      managedDepartments = [],
      activeEventId,
      qrPrefix = 'STAFF',
      scannerDeviceId
    } = params;

    if (actorRole === 'VIEWER') {
      soundService.playError();
      soundService.triggerVibrate([200, 100, 200]);
      return {
        status: 'PERMISSION_DENIED',
        title: '✕ ACCESS DENIED',
        message: 'The VIEWER role has been deprecated and is not permitted to record attendance.'
      };
    }

    // 1. Parse QR
    const staffId = this.parseQR(qrString, qrPrefix);
    if (!staffId) {
      soundService.playError();
      soundService.triggerVibrate([200, 100, 200]);
      return {
        status: 'INVALID_QR',
        title: '✕ INVALID QR',
        message: 'Unrecognized QR format. Please scan a valid Staff Identity QR card.'
      };
    }

    try {
      // 2. Require an explicitly selected OPEN Session Instance; never choose the first OPEN event.
      const targetEventId = activeEventId;

      if (!targetEventId) {
        soundService.playError();
        soundService.triggerVibrate([300, 100, 300]);
        return {
          status: 'NO_ACTIVE_EVENT',
          title: '✕ NO ACTIVE EVENT',
          message: 'No event or session is currently open (OPEN). Please open an event in Events first.'
        };
      }

      const staffRef = doc(db, 'institutions', institutionId, 'staff', staffId);
      const eventRef = doc(db, 'institutions', institutionId, 'events', targetEventId);
      const recordId = `${targetEventId}__${staffId}`;
      const recordRef = doc(db, 'institutions', institutionId, 'attendanceRecords', recordId);

      const now = new Date();
      const formattedTime = now.toLocaleTimeString('en-US', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });

      // 3. Atomic Firestore Transaction (verifies Staff, Event OPEN, and Duplicate prevention on server)
      const txResult = await runTransaction<ScanResult>(db, async (tx) => {
        const [staffSnap, eventSnap, recordSnap] = await Promise.all([
          tx.get(staffRef),
          tx.get(eventRef),
          tx.get(recordRef)
        ]);

        if (!staffSnap.exists()) {
          return {
            status: 'STAFF_NOT_FOUND',
            title: '✕ STAFF NOT FOUND',
            message: `Staff ID "${staffId}" does not exist in this institution's staff directory.`
          };
        }

        const staffData = staffSnap.data() as Staff;
        if (staffData.status !== 'ACTIVE') {
          return {
            status: 'STAFF_INACTIVE',
            title: '✕ STAFF INACTIVE',
            message: `Staff status for ${formatDisplayName(staffData.name)} (${staffId}) is INACTIVE.`,
            staff: staffData
          };
        }

        if (!eventSnap.exists() || eventSnap.data().status !== 'OPEN') {
          return {
            status: 'NO_ACTIVE_EVENT',
            title: '✕ NO ACTIVE EVENT',
            message: 'The selected event is no longer OPEN.',
            staff: staffData
          };
        }

        const eventData = eventSnap.data() as EventItem;

        if (!isStaffDepartmentEligibleForEvent(staffData.department, eventData)) {
          return {
            status: 'PERMISSION_DENIED',
            title: '✕ OUTSIDE TARGET DEPARTMENT',
            message: `${formatDisplayName(staffData.name)} (${staffData.department}) is not in the target department for session "${eventData.name}".`,
            staff: staffData,
            event: eventData
          };
        }

        if (
          actorRole === 'DEPARTMENT_MANAGER' &&
          (!isDepartmentInManagedScope(managedDepartments, staffData.department) ||
            !isEventTargetedToDepartmentManager(managedDepartments, eventData))
        ) {
          return {
            status: 'PERMISSION_DENIED',
            title: '✕ OUTSIDE DEPARTMENT SCOPE',
            message: `Department Managers are not permitted to scan staff or sessions outside their managed departments (${staffData.department}).`,
            staff: staffData,
            event: eventData
          };
        }

        if (recordSnap.exists()) {
          const existingData = recordSnap.data();
          const existingRecord: AttendanceRecord = {
            id: recordSnap.id,
            institutionId,
            eventId: existingData.eventId,
            eventName: existingData.eventName,
            staffId: existingData.staffId,
            staffName: existingData.staffName,
            staffDepartment: existingData.staffDepartment,
            timestamp: normalizeTimestamp(existingData.timestamp),
            formattedTime: existingData.formattedTime,
            method: existingData.method,
            scannerDeviceId: existingData.scannerDeviceId,
            recordedByUid: existingData.recordedByUid
          };
          return {
            status: 'DUPLICATE',
            title: '⚠ ALREADY RECORDED',
            message: `Attendance for ${formatDisplayName(staffData.name)} in "${eventData.name}" has already been recorded.`,
            staff: staffData,
            event: eventData,
            existingRecord
          };
        }

        tx.set(
          recordRef,
          sanitizeForFirestore({
            id: recordId,
            institutionId,
            eventId: targetEventId,
            eventName: eventData.name.slice(0, 200),
            staffId: staffData.id,
            staffName: staffData.name.slice(0, 150),
            staffDepartment: staffData.department.slice(0, 120),
            timestamp: serverTimestamp(),
            formattedTime,
            method,
            ...(scannerDeviceId ? { scannerDeviceId } : {}),
            recordedByUid
          })
        );

        return {
          status: 'SUCCESS',
          title: '✓ ATTENDANCE RECORDED',
          message: `Attendance successfully recorded and server-confirmed for ${formatDisplayName(staffData.name)}.`,
          staff: staffData,
          event: eventData,
          timestamp: formattedTime
        };
      });

      if (txResult.status === 'SUCCESS') {
        soundService.playSuccess();
        soundService.triggerVibrate(150);
      } else if (txResult.status === 'DUPLICATE') {
        soundService.playDuplicate();
        soundService.triggerVibrate([100, 80, 100]);
      } else {
        soundService.playError();
        soundService.triggerVibrate([200, 100, 200]);
      }

      return txResult;
    } catch (error) {
      soundService.playError();
      soundService.triggerVibrate([250, 100, 250]);
      const msg = error instanceof Error ? error.message : String(error);
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        return {
          status: 'PERMISSION_DENIED',
          title: '✕ ACCESS DENIED',
          message: 'Operation rejected by Firestore Security Rules. Ensure your account has an active Operator or Institution Admin role.'
        };
      }
      return {
        status: 'NETWORK_ERROR',
        title: '✕ CONNECTION ERROR',
        message: `Record could not be confirmed by Firestore: ${msg}`
      };
    }
  }

  // Clear Attendance Records (Admin only, chunked batch delete)
  public async clearAttendanceRecords(institutionId: string): Promise<void> {
    const path = `institutions/${institutionId}/attendanceRecords`;
    try {
      const snap = await getDocs(
        query(
          collection(db, 'institutions', institutionId, 'attendanceRecords'),
          where('institutionId', '==', institutionId)
        )
      );
      const eventSnapshot = await getDocs(
        query(
          collection(db, 'institutions', institutionId, 'events'),
          where('institutionId', '==', institutionId)
        )
      );
      const maintenanceEvent = eventSnapshot.docs.find((eventDoc) => Boolean(eventDoc.data().maintenanceOperation));
      if (maintenanceEvent) {
        throw new Error('Attendance records cannot be cleared while a session operation is in progress. Retry after it completes.');
      }
      const archivedEventIds = new Set(
        eventSnapshot.docs.filter((eventDoc) => eventDoc.data().status === 'ARCHIVED').map((eventDoc) => eventDoc.id)
      );
      const docs = snap.docs.filter((attendanceDoc) => !archivedEventIds.has(attendanceDoc.data().eventId));
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  // Scanner Device Management
  public async registerScannerDevice(institutionId: string, label: string, actorUid: string): Promise<string> {
    const deviceId = `DEV-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const path = `institutions/${institutionId}/scannerDevices/${deviceId}`;
    try {
      await setDoc(doc(db, 'institutions', institutionId, 'scannerDevices', deviceId), {
        id: deviceId,
        institutionId,
        label: label.trim().slice(0, 120),
        status: 'ACTIVE',
        registeredByUid: actorUid,
        createdAt: serverTimestamp(),
        lastSeenAt: serverTimestamp()
      });
      return deviceId;
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  public async setScannerDeviceStatus(
    institutionId: string,
    deviceId: string,
    status: 'ACTIVE' | 'REVOKED'
  ): Promise<void> {
    const path = `institutions/${institutionId}/scannerDevices/${deviceId}`;
    try {
      await setDoc(
        doc(db, 'institutions', institutionId, 'scannerDevices', deviceId),
        { status, lastSeenAt: serverTimestamp() },
        { merge: true }
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  public async deleteScannerDevice(institutionId: string, deviceId: string): Promise<void> {
    const path = `institutions/${institutionId}/scannerDevices/${deviceId}`;
    try {
      await deleteDoc(doc(db, 'institutions', institutionId, 'scannerDevices', deviceId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export const attendanceEngine = new AttendanceEngine();
