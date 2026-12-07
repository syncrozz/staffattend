export type EventStatus = 'DRAFT' | 'OPEN' | 'CLOSED' | 'ARCHIVED';

export type EventCategory = 'Mesyuarat' | 'Program' | 'Kursus' | 'Taklimat' | 'Aktiviti' | 'Lain-lain';

export type InstitutionRole = 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER' | 'OPERATOR' | 'VIEWER';

export type ScanMethod = 'CAMERA_SCAN' | 'SIMULATOR' | 'MANUAL_OVERRIDE' | 'KIOSK_SCAN';

export interface PlatformOwner {
  uid: string;
  email: string;
  displayName: string;
  role: 'PLATFORM_OWNER';
  status: 'ACTIVE';
  createdAt: string;
  lastLoginAt?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  updatedAt: string;
}

export interface UserMembershipSummary {
  uid: string;
  institutionId: string;
  institutionName: string;
  institutionCode: string;
  role: InstitutionRole;
  status: 'ACTIVE' | 'REVOKED';
  managedDepartments?: string[] | null;
  updatedAt: string;
}

export interface Institution {
  id: string;
  slug?: string;
  name: string;
  code: string;
  domain?: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface InstitutionSettings {
  institutionId: string;
  defaultEmailDomain?: string;
  avatarBaseUrl?: string;
  qrPrefix: string;
  allowManualOverride: boolean;
  requireAuthorizedDevice: boolean;
  timezone: string;
  updatedByUid: string;
  updatedAt: string;
}

export interface InstitutionMember {
  uid: string;
  institutionId: string;
  email: string;
  displayName: string;
  role: InstitutionRole;
  status: 'ACTIVE' | 'REVOKED';
  managedDepartments?: string[] | null;
  assignedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface InstitutionInvitation {
  id: string;
  email: string;
  displayName: string;
  role: InstitutionRole;
  managedDepartments?: string[] | null;
  createdAt: string | null;
}

export type AppointmentStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED';

export interface InstitutionAdminAppointment {
  id: string;
  institutionId: string;
  institutionName: string;
  institutionCode: string;
  email: string;
  displayName: string;
  role: 'INSTITUTION_ADMIN';
  status: AppointmentStatus;
  requiredProvider: 'google.com';
  appointmentSource: 'PLATFORM_OWNER' | 'INSTITUTION_ADMIN';
  appointedByUid: string;
  appointedByEmail?: string | null;
  acceptedUid?: string | null;
  acceptedAt?: string | null;
  revokedByUid?: string | null;
  revokedAt?: string | null;
  createdAt: string | null;
  updatedAt?: string | null;
}

export type AccessRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVOKED';

export type AccessRequestStatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED';

export type ApprovableAccessRole = 'DEPARTMENT_MANAGER' | 'OPERATOR';

export type InstitutionAccessStatus =
  | 'INSTITUTION_NOT_FOUND'
  | 'INSTITUTION_INACTIVE'
  | 'ACTIVE_MEMBER'
  | 'PENDING'
  | 'REJECTED'
  | 'REVOKED'
  | 'NONE';

export interface PublicInstitutionSummary {
  institutionId: string;
  slug: string;
  name: string;
  code: string;
  status: 'ACTIVE' | 'SUSPENDED';
}

export interface InstitutionAccessRequest {
  requestId: string;
  institutionId: string;
  institutionSlug: string;
  userId: string;
  userEmail: string;
  userDisplayName: string;
  userPhotoURL?: string;
  status: AccessRequestStatus;
  requestedAt: string | null;
  updatedAt: string | null;
  reviewedByUid?: string;
  reviewedByEmail?: string;
  reviewedAt?: string | null;
  assignedRole?: ApprovableAccessRole | 'VIEWER';
  assignedDepartments?: string[];
  rejectionNote?: string;
}

export interface AccessRequestCounts {
  pending: number;
  approved: number;
  rejected: number;
  total: number;
}

export interface InstitutionAccessCheckResult {
  found: boolean;
  reason: 'INVALID_SLUG' | 'NOT_FOUND' | null;
  institution: PublicInstitutionSummary | null;
  accessStatus: InstitutionAccessStatus;
  memberRole: InstitutionRole | null;
  canRequestAccess: boolean;
  isPlatformOwner: boolean;
  accessRequest: InstitutionAccessRequest | null;
}

export interface ScannerDevice {
  id: string;
  institutionId: string;
  label: string;
  status: 'ACTIVE' | 'REVOKED';
  registeredByUid: string;
  createdAt: string;
  lastSeenAt?: string;
}

export interface Staff {
  id: string; // Primary key e.g. "ST001"
  institutionId: string;
  name: string;
  department: string;
  position: string;
  email: string; // Mandatory normalized lowercase email, unique within institution
  phone?: string;
  avatarUrl?: string;
  status: 'ACTIVE' | 'INACTIVE';
  updatedByUid?: string;
  updatedAt?: string;
}

export type PsadDeclarationStatus = 'PENDING' | 'DECLARED';

export type PsadReasonCode = 'MC' | 'CT' | 'TL' | 'KL' | 'UR' | 'OTHER';

export const PSAD_REASON_LABELS: Record<PsadReasonCode, string> = {
  MC: 'Cuti Sakit',
  CT: 'Cuti Tahunan / Rehat',
  TL: 'Tugas Luar / Rasmi',
  KL: 'Kursus / Latihan',
  UR: 'Urusan Kecemasan / Khas',
  OTHER: 'Lain-lain'
};

export interface AttendanceDeclaration {
  id: string; // Deterministic "{eventId}__{staffId}"
  institutionId: string;
  eventId: string;
  staffId: string;
  staffDepartment: string;
  declarationStatus: PsadDeclarationStatus;
  reasonCode: PsadReasonCode;
  remark?: string;
  declaredByStaffId?: string;
  declaredAt?: string;
  updatedAt?: string;
  updatedByType?: 'STAFF' | 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER';
  updatedByActorId?: string;
}

export interface SessionParticipantSnapshotItem {
  staffId: string;
  staffName: string;
  staffDepartment: string;
}

export interface EventItem {
  id: string;
  institutionId: string;
  name: string;
  category?: EventCategory;
  date?: string; // YYYY-MM-DD in institution timezone; may be absent on legacy records
  startTime?: string; // Legacy scheduled time; absent on quick-created sessions
  endTime?: string; // Legacy scheduled time; absent on quick-created sessions
  location?: string;
  status: EventStatus;
  ownerUid?: string;
  targetDepartments?: string[] | null;
  openedAt?: string;
  openedByUid?: string;
  closedAt?: string;
  closedByUid?: string;
  closingRemark?: string;
  reportSlug?: string;
  reportSlugCreatedAt?: string;
  renameRecoveryAvailable?: boolean;
  audienceSnapshotCount?: number;
  description?: string;
  targetCount?: number;
  createdByUid?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OriginalScanMetadata {
  timestamp: string;
  formattedTime: string;
  method: ScanMethod;
  recordedByUid?: string;
  scannerDeviceId?: string;
}

export interface AttendanceRecord {
  id: string; // Deterministic "{eventId}__{staffId}"
  institutionId: string;
  eventId: string;
  eventName: string;
  staffId: string;
  staffName: string;
  staffDepartment: string;
  timestamp: string; // ISO string normalized from Firestore Timestamp
  formattedTime: string; // e.g. "10:02 AM"
  method: ScanMethod;
  scannerDeviceId?: string;
  recordedByUid?: string;
  attendanceStatus?: 'PRESENT' | 'EXCUSED';
  remark?: string;
  remarkUpdatedByUid?: string;
  isManualOverride?: boolean;
  manualOverrideByUid?: string;
  manualOverrideAt?: string;
  originalScan?: OriginalScanMetadata;
}

export interface AttendanceRemarkRecord {
  id: string; // Deterministic "{eventId}__{staffId}"
  institutionId: string;
  eventId: string;
  staffId: string;
  staffDepartment: string;
  remark: string;
  updatedByUid: string;
  updatedByEmail?: string;
  updatedAt?: string;
}

export type AttendanceAuditActionType =
  | 'MARK_PRESENT'
  | 'MARK_EXCUSED'
  | 'UPDATE_REMARK'
  | 'CLEAR_REMARK'
  | 'RESET_OVERRIDE';

export interface AttendanceAuditEntry {
  id: string;
  institutionId: string;
  eventId: string;
  staffId: string;
  previousStatus: string;
  newStatus: string;
  actionType: AttendanceAuditActionType;
  previousRemark: string | null;
  newRemark: string | null;
  modifiedByUid: string;
  modifiedByEmail: string;
  modifiedByRole: 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER';
  source: string;
  timestamp: string | null;
}

export type ManageAttendanceAction =
  | 'MARK_PRESENT'
  | 'MARK_EXCUSED'
  | 'SAVE_REMARK'
  | 'RESET_OVERRIDE';

export interface ManageAttendanceResult {
  status: 'PRESENT' | 'EXCUSED' | 'ABSENT' | 'OPEN_EMPTY';
  changed: boolean;
  restoredOriginalScan?: boolean;
  remark: string | null;
}

export type ScanStatus =
  | 'SUCCESS'
  | 'DUPLICATE'
  | 'NO_ACTIVE_EVENT'
  | 'INVALID_QR'
  | 'STAFF_NOT_FOUND'
  | 'STAFF_INACTIVE'
  | 'PERMISSION_DENIED'
  | 'NETWORK_ERROR';

export interface ScanResult {
  status: ScanStatus;
  title: string;
  message: string;
  staff?: Staff;
  event?: EventItem;
  timestamp?: string;
  existingRecord?: AttendanceRecord;
}

export type ActiveTab =
  | 'dashboard'
  | 'scanner'
  | 'events'
  | 'staff'
  | 'reports'
  | 'concept'
  | 'institution'
  | 'platform';

export type AttendanceReportScope = 'MATRIX' | 'DEPARTMENT' | 'INSTITUTION_BACKUP';

export interface AuthorizedReportMetadata {
  institutionId: string;
  institutionName: string;
  institutionCode: string;
  timezone: string;
  reportScope: AttendanceReportScope;
  scopeType: 'INSTITUTION' | 'DEPARTMENT';
  authorizedDepartments: string[] | null;
  requestedDepartment: string;
  requestedEventId: string;
  startDate: string | null;
  endDate: string | null;
  generatedAt: string;
  issuerUid: string;
  issuerEmail: string;
  issuerRole: 'INSTITUTION_ADMIN' | 'DEPARTMENT_MANAGER';
}

export interface AuthorizedAttendanceReportPayload {
  metadata: AuthorizedReportMetadata;
  staff: Staff[];
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
}

