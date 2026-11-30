import { normalizeManagedDepartments } from './departmentManager.js';
import { normalizeAuthEmail } from './institutionAdminAuth.js';

const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_ACCESS_REQUEST_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}__[a-zA-Z0-9_-]{1,128}$/;
const VALID_SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const RESERVED_SLUGS = new Set([
  'index.html',
  'manifest.json',
  'favicon.ico',
  'sw.js',
  'assets',
  'api',
  'static',
  'robots.txt',
  'sitemap.xml'
]);

export const APPROVABLE_ACCESS_REQUEST_ROLES = Object.freeze([
  'DEPARTMENT_MANAGER',
  'OPERATOR'
]);

export const ACCESS_REQUEST_LIST_FILTERS = Object.freeze([
  'ALL',
  'PENDING',
  'APPROVED',
  'REJECTED'
]);

const MAX_REJECTION_NOTE_LENGTH = 500;

function normalizeTimestampIso(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value?.toDate === 'function') {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) return value.toISOString();
  return null;
}

export function normalizeInstitutionSlug(rawSlug) {
  if (typeof rawSlug !== 'string') return null;
  const cleaned = rawSlug.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!cleaned || RESERVED_SLUGS.has(cleaned)) return null;
  if (!VALID_SLUG_PATTERN.test(cleaned)) return null;
  return cleaned;
}

export function accessRequestDocumentId(institutionId, uid) {
  if (typeof institutionId !== 'string' || !VALID_ID_PATTERN.test(institutionId)) {
    throw new Error('Invalid institutionId for access request ID.');
  }
  if (typeof uid !== 'string' || !VALID_ID_PATTERN.test(uid)) {
    throw new Error('Invalid uid for access request ID.');
  }
  return `${institutionId}__${uid}`;
}

export function pickPublicInstitutionSummary(institutionId, institutionData) {
  const canonicalSlug =
    normalizeInstitutionSlug(institutionData?.slug) ||
    normalizeInstitutionSlug(institutionId) ||
    String(institutionId || '').toLowerCase();

  return {
    institutionId,
    slug: canonicalSlug,
    name:
      typeof institutionData?.name === 'string' && institutionData.name.trim()
        ? institutionData.name.trim()
        : institutionId,
    code:
      typeof institutionData?.code === 'string' && institutionData.code.trim()
        ? institutionData.code.trim()
        : String(institutionId || '').toUpperCase(),
    status: institutionData?.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED'
  };
}

export function serializeAccessRequest(data, fallbackRequestId = null) {
  if (!data || typeof data !== 'object') return null;
  const assignedDepartments =
    data.assignedRole === 'DEPARTMENT_MANAGER' && Array.isArray(data.assignedDepartments)
      ? normalizeManagedDepartments(data.assignedDepartments)
      : null;

  return {
    requestId: data.requestId || fallbackRequestId,
    institutionId: data.institutionId,
    institutionSlug: data.institutionSlug,
    userId: data.userId,
    userEmail: data.userEmail,
    userDisplayName: data.userDisplayName,
    ...(data.userPhotoURL ? { userPhotoURL: data.userPhotoURL } : {}),
    status: data.status,
    requestedAt: normalizeTimestampIso(data.requestedAt),
    updatedAt: normalizeTimestampIso(data.updatedAt),
    ...(typeof data.reviewedByUid === 'string' && data.reviewedByUid
      ? { reviewedByUid: data.reviewedByUid }
      : {}),
    ...(typeof data.reviewedByEmail === 'string' && data.reviewedByEmail
      ? { reviewedByEmail: data.reviewedByEmail }
      : {}),
    ...(data.reviewedAt ? { reviewedAt: normalizeTimestampIso(data.reviewedAt) } : {}),
    ...(typeof data.assignedRole === 'string' && data.assignedRole
      ? { assignedRole: data.assignedRole }
      : {}),
    ...(assignedDepartments && assignedDepartments.length > 0
      ? { assignedDepartments }
      : {}),
    ...(typeof data.rejectionNote === 'string' && data.rejectionNote.trim()
      ? { rejectionNote: data.rejectionNote.trim() }
      : {})
  };
}

export function validateSubmitAccessRequestPayload({ rawData, callerUid, HttpsErrorCtor }) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};

  if (typeof payload.userId === 'string' && payload.userId.trim() && payload.userId.trim() !== callerUid) {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Anda tidak dibenarkan menghantar permintaan akses bagi pihak pengguna lain.'
    );
  }

  if (typeof payload.status === 'string' && payload.status.trim() && payload.status.trim() !== 'PENDING') {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Status permintaan akses dikawal oleh pelayan dan tidak boleh diluluskan sendiri.'
    );
  }

  const normalizedSlug = normalizeInstitutionSlug(payload.slug);
  if (!normalizedSlug) {
    throw new HttpsErrorCtor('invalid-argument', 'Slug institusi tidak sah.');
  }

  return { normalizedSlug };
}

export function extractVerifiedRequesterIdentity({ uid, verifiedEmail, userRecord, tokenName }) {
  const email = typeof verifiedEmail === 'string' ? verifiedEmail.trim().toLowerCase() : '';
  const rawName =
    (typeof userRecord?.displayName === 'string' && userRecord.displayName.trim()) ||
    (typeof tokenName === 'string' && tokenName.trim()) ||
    email.split('@')[0] ||
    'Pengguna';
  const userDisplayName = rawName.trim().slice(0, 120);
  const rawPhoto = typeof userRecord?.photoURL === 'string' ? userRecord.photoURL.trim() : '';
  const userPhotoURL = rawPhoto ? rawPhoto.slice(0, 500) : null;

  return {
    userId: uid,
    userEmail: email,
    userDisplayName,
    ...(userPhotoURL ? { userPhotoURL } : {})
  };
}

export function evaluateInstitutionAccessState({
  uid,
  institutionData,
  memberData,
  userMembershipData,
  accessRequestData,
  requestId = null
}) {
  if (!institutionData) {
    return {
      accessStatus: 'INSTITUTION_NOT_FOUND',
      memberRole: null,
      canRequestAccess: false,
      accessRequest: null
    };
  }

  if (institutionData.status !== 'ACTIVE') {
    return {
      accessStatus: 'INSTITUTION_INACTIVE',
      memberRole: null,
      canRequestAccess: false,
      accessRequest: serializeAccessRequest(accessRequestData, requestId)
    };
  }

  if (memberData?.status === 'ACTIVE' && memberData?.uid === uid) {
    return {
      accessStatus: 'ACTIVE_MEMBER',
      memberRole: memberData.role || null,
      canRequestAccess: false,
      accessRequest: serializeAccessRequest(accessRequestData, requestId)
    };
  }

  if (
    memberData?.status === 'REVOKED' ||
    userMembershipData?.status === 'REVOKED' ||
    accessRequestData?.status === 'REVOKED'
  ) {
    return {
      accessStatus: 'REVOKED',
      memberRole: null,
      canRequestAccess: false,
      accessRequest: serializeAccessRequest(accessRequestData, requestId)
    };
  }

  if (accessRequestData?.status === 'PENDING') {
    return {
      accessStatus: 'PENDING',
      memberRole: null,
      canRequestAccess: false,
      accessRequest: serializeAccessRequest(accessRequestData, requestId)
    };
  }

  if (accessRequestData?.status === 'REJECTED') {
    return {
      accessStatus: 'REJECTED',
      memberRole: null,
      canRequestAccess: false,
      accessRequest: serializeAccessRequest(accessRequestData, requestId)
    };
  }

  return {
    accessStatus: 'NONE',
    memberRole: null,
    canRequestAccess: true,
    accessRequest: null
  };
}

export async function resolveInstitutionRecordBySlug(db, rawSlug, HttpsErrorCtor) {
  const normalizedSlug = normalizeInstitutionSlug(rawSlug);
  if (!normalizedSlug) {
    return {
      found: false,
      reason: 'INVALID_SLUG',
      normalizedSlug: null,
      institution: null,
      ref: null,
      rawData: null
    };
  }

  const slugQuerySnap = await db
    .collection('institutions')
    .where('slug', '==', normalizedSlug)
    .limit(2)
    .get();

  if (slugQuerySnap.docs.length > 1) {
    throw new HttpsErrorCtor(
      'failed-precondition',
      'Konfigurasi slug institusi bertindih. Sila hubungi pentadbir platform.'
    );
  }

  let matchedDoc = slugQuerySnap.docs[0] || null;
  if (!matchedDoc) {
    const legacyDocSnap = await db.doc(`institutions/${normalizedSlug}`).get();
    if (legacyDocSnap.exists) {
      const legacyData = legacyDocSnap.data();
      const explicitSlug = normalizeInstitutionSlug(legacyData?.slug);
      if (!explicitSlug || explicitSlug === normalizedSlug) {
        matchedDoc = legacyDocSnap;
      }
    }
  }

  if (!matchedDoc || !matchedDoc.exists) {
    return {
      found: false,
      reason: 'NOT_FOUND',
      normalizedSlug,
      institution: null,
      ref: null,
      rawData: null
    };
  }

  const rawData = matchedDoc.data();
  return {
    found: true,
    reason: null,
    normalizedSlug,
    institution: pickPublicInstitutionSummary(matchedDoc.id, rawData),
    ref: matchedDoc.ref,
    rawData
  };
}

// =============================================================================
// PHASE 2 — ADMIN ACCESS REQUEST REVIEW, APPROVAL & REJECTION LOGIC
// =============================================================================

export function validateListAccessRequestsPayload(rawData, HttpsErrorCtor) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw new HttpsErrorCtor('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const rawStatus =
    payload.status === undefined || payload.status === null || payload.status === ''
      ? 'ALL'
      : String(payload.status).trim().toUpperCase();

  if (!ACCESS_REQUEST_LIST_FILTERS.includes(rawStatus)) {
    throw new HttpsErrorCtor(
      'invalid-argument',
      'Penapis status permintaan tidak sah. Gunakan PENDING, APPROVED, REJECTED atau ALL.'
    );
  }

  return { institutionId, statusFilter: rawStatus };
}

export function validateApproveAccessRequestPayload(rawData, HttpsErrorCtor) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw new HttpsErrorCtor('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
  if (!VALID_ACCESS_REQUEST_ID_PATTERN.test(requestId) || requestId.length > 260) {
    throw new HttpsErrorCtor('invalid-argument', 'ID permintaan akses tidak sah.');
  }

  const role = typeof payload.role === 'string' ? payload.role.trim() : '';
  if (role === 'INSTITUTION_ADMIN') {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Peranan INSTITUTION_ADMIN tidak boleh diberikan melalui kelulusan permintaan akses. Gunakan mekanisme pelantikan rasmi Platform Owner.'
    );
  }
  if (role === 'VIEWER') {
    throw new HttpsErrorCtor(
      'invalid-argument',
      'Peranan VIEWER telah ditamatkan dan tidak lagi boleh diberikan. Sila pilih DEPARTMENT_MANAGER atau OPERATOR.'
    );
  }
  if (!APPROVABLE_ACCESS_REQUEST_ROLES.includes(role)) {
    throw new HttpsErrorCtor(
      'invalid-argument',
      'Sila pilih peranan institusi yang sah: DEPARTMENT_MANAGER atau OPERATOR.'
    );
  }

  let managedDepartments = null;
  if (role === 'DEPARTMENT_MANAGER') {
    if (!Array.isArray(payload.managedDepartments)) {
      throw new HttpsErrorCtor(
        'invalid-argument',
        'Pilih sekurang-kurangnya satu jabatan untuk peranan Pengurus Jabatan (DEPARTMENT_MANAGER).'
      );
    }
    for (const item of payload.managedDepartments) {
      if (typeof item !== 'string' || item.trim().length === 0 || item.trim().length > 120) {
        throw new HttpsErrorCtor(
          'invalid-argument',
          'Nama jabatan seliaan tidak sah (1 hingga 120 aksara).'
        );
      }
    }
    const normalized = normalizeManagedDepartments(payload.managedDepartments);
    if (normalized.length === 0 || normalized.length > 100) {
      throw new HttpsErrorCtor(
        'invalid-argument',
        'Pilih sekurang-kurangnya satu jabatan untuk peranan Pengurus Jabatan (DEPARTMENT_MANAGER).'
      );
    }
    managedDepartments = normalized;
  }

  return {
    institutionId,
    requestId,
    role,
    managedDepartments
  };
}

export function validateRejectAccessRequestPayload(rawData, HttpsErrorCtor) {
  const payload = rawData && typeof rawData === 'object' ? rawData : {};
  const institutionId = typeof payload.institutionId === 'string' ? payload.institutionId.trim() : '';
  if (!VALID_ID_PATTERN.test(institutionId)) {
    throw new HttpsErrorCtor('invalid-argument', 'Konteks institusi tidak sah.');
  }

  const requestId = typeof payload.requestId === 'string' ? payload.requestId.trim() : '';
  if (!VALID_ACCESS_REQUEST_ID_PATTERN.test(requestId) || requestId.length > 260) {
    throw new HttpsErrorCtor('invalid-argument', 'ID permintaan akses tidak sah.');
  }

  let rejectionNote = null;
  if (payload.rejectionNote !== undefined && payload.rejectionNote !== null) {
    if (typeof payload.rejectionNote !== 'string') {
      throw new HttpsErrorCtor('invalid-argument', 'Nota penolakan mestilah teks.');
    }
    const trimmed = payload.rejectionNote.trim();
    if (trimmed.length > MAX_REJECTION_NOTE_LENGTH) {
      throw new HttpsErrorCtor(
        'invalid-argument',
        `Nota penolakan tidak boleh melebihi ${MAX_REJECTION_NOTE_LENGTH} aksara.`
      );
    }
    rejectionNote = trimmed.length > 0 ? trimmed : null;
  }

  return {
    institutionId,
    requestId,
    rejectionNote
  };
}

export function filterAndSummarizeAccessRequests(rawItems, statusFilter = 'ALL') {
  const counts = {
    pending: 0,
    approved: 0,
    rejected: 0,
    total: 0
  };

  const serialized = [];
  for (const item of rawItems) {
    const entry = serializeAccessRequest(item.data, item.id);
    if (!entry) continue;
    counts.total += 1;
    if (entry.status === 'PENDING') counts.pending += 1;
    else if (entry.status === 'APPROVED') counts.approved += 1;
    else if (entry.status === 'REJECTED') counts.rejected += 1;
    serialized.push(entry);
  }

  serialized.sort((a, b) => {
    const aMs = a.requestedAt ? new Date(a.requestedAt).getTime() : 0;
    const bMs = b.requestedAt ? new Date(b.requestedAt).getTime() : 0;
    return bMs - aMs;
  });

  const requests =
    statusFilter && statusFilter !== 'ALL'
      ? serialized.filter((entry) => entry.status === statusFilter)
      : serialized;

  return { requests, counts };
}

export async function executeApproveAccessRequestTransaction({
  db,
  institutionId,
  requestId,
  role,
  managedDepartments,
  actorUid,
  actorEmail,
  verifiedApplicantEmail,
  verifiedApplicantDisplayName,
  serverTimestamp,
  deleteField,
  HttpsErrorCtor
}) {
  if (!APPROVABLE_ACCESS_REQUEST_ROLES.includes(role)) {
    throw new HttpsErrorCtor(
      'invalid-argument',
      role === 'VIEWER'
        ? 'Peranan VIEWER telah ditamatkan dan tidak lagi boleh diberikan.'
        : 'Peranan institusi tidak sah untuk kelulusan permintaan akses.'
    );
  }

  const institutionRef = db.doc(`institutions/${institutionId}`);
  const requestRef = db.doc(`institutionAccessRequests/${requestId}`);

  let approvedRequest = null;
  let createdMembership = null;

  await db.runTransaction(async (transaction) => {
    const [instSnap, reqSnap] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(requestRef)
    ]);

    if (!instSnap.exists || instSnap.data()?.status !== 'ACTIVE') {
      throw new HttpsErrorCtor('failed-precondition', 'Institusi tidak aktif atau tidak ditemui.');
    }
    if (!reqSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Permintaan akses tidak ditemui.');
    }

    const reqData = reqSnap.data();
    if (reqData?.institutionId !== institutionId) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Permintaan akses ini tidak tergolong dalam institusi yang dipilih.'
      );
    }

    const applicantUid = typeof reqData.userId === 'string' ? reqData.userId.trim() : '';
    if (!VALID_ID_PATTERN.test(applicantUid) || accessRequestDocumentId(institutionId, applicantUid) !== requestId) {
      throw new HttpsErrorCtor('failed-precondition', 'Rekod permintaan akses tidak konsisten.');
    }

    if (applicantUid === actorUid) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Anda tidak dibenarkan meluluskan permintaan akses anda sendiri.'
      );
    }

    if (reqData.status === 'APPROVED') {
      throw new HttpsErrorCtor(
        'failed-precondition',
        'Permintaan akses ini telahpun diluluskan sebelum ini.'
      );
    }
    if (reqData.status !== 'PENDING') {
      throw new HttpsErrorCtor(
        'failed-precondition',
        'Hanya permintaan berstatus PENDING boleh diluluskan.'
      );
    }

    const memberRef = db.doc(`institutions/${institutionId}/members/${applicantUid}`);
    const userMembershipRef = db.doc(`users/${applicantUid}/memberships/${institutionId}`);
    const [memberSnap, userMembershipSnap] = await Promise.all([
      transaction.get(memberRef),
      transaction.get(userMembershipRef)
    ]);

    const normalizedApplicantEmail = normalizeAuthEmail(verifiedApplicantEmail || reqData.userEmail);
    const requestEmail = normalizeAuthEmail(reqData.userEmail);
    if (!normalizedApplicantEmail || (requestEmail && requestEmail !== normalizedApplicantEmail)) {
      throw new HttpsErrorCtor(
        'failed-precondition',
        'Emel akaun pemohon tidak sepadan dengan rekod permintaan akses.'
      );
    }

    const existingMember = memberSnap.exists ? memberSnap.data() : null;
    if (existingMember) {
      if (existingMember.status === 'ACTIVE') {
        throw new HttpsErrorCtor(
          'already-exists',
          'Pemohon ini sudah mempunyai keahlian aktif dalam institusi ini.'
        );
      }
      if (existingMember.role === 'INSTITUTION_ADMIN') {
        throw new HttpsErrorCtor(
          'permission-denied',
          'Rekod keahlian INSTITUTION_ADMIN tidak boleh diubah melalui kelulusan permintaan akses.'
        );
      }
      const existingMemberEmail = normalizeAuthEmail(existingMember.email);
      if (existingMemberEmail && existingMemberEmail !== normalizedApplicantEmail) {
        throw new HttpsErrorCtor(
          'already-exists',
          'UID ini telah dipautkan kepada emel lain dalam institusi ini.'
        );
      }
    }

    const existingUserMembership = userMembershipSnap.exists ? userMembershipSnap.data() : null;
    if (existingUserMembership) {
      if (existingUserMembership.status === 'ACTIVE') {
        throw new HttpsErrorCtor(
          'already-exists',
          'Ringkasan keahlian aktif bagi pemohon ini sudah wujud.'
        );
      }
      if (existingUserMembership.role === 'INSTITUTION_ADMIN') {
        throw new HttpsErrorCtor(
          'permission-denied',
          'Rekod keahlian INSTITUTION_ADMIN tidak boleh diubah melalui kelulusan permintaan akses.'
        );
      }
    }

    const instData = instSnap.data() || {};
    const displayName = (
      (typeof reqData.userDisplayName === 'string' && reqData.userDisplayName.trim()) ||
      (typeof verifiedApplicantDisplayName === 'string' && verifiedApplicantDisplayName.trim()) ||
      normalizedApplicantEmail.split('@')[0] ||
      'Pengguna'
    ).slice(0, 120);

    const normalizedDepartments =
      role === 'DEPARTMENT_MANAGER' ? normalizeManagedDepartments(managedDepartments) : null;
    const now = serverTimestamp();
    const nowIso = new Date().toISOString();

    const memberPayload = {
      uid: applicantUid,
      institutionId,
      email: normalizedApplicantEmail,
      displayName,
      role,
      status: 'ACTIVE',
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { managedDepartments: normalizedDepartments }
        : {}),
      assignedByUid: actorUid,
      createdAt: existingMember?.createdAt || now,
      updatedAt: now
    };

    const userMembershipPayload = {
      uid: applicantUid,
      institutionId,
      institutionName:
        (typeof instData.name === 'string' && instData.name.trim()) || institutionId,
      institutionCode:
        (typeof instData.code === 'string' && instData.code.trim()) || institutionId.toUpperCase(),
      role,
      status: 'ACTIVE',
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { managedDepartments: normalizedDepartments }
        : {}),
      updatedAt: now
    };

    const requestUpdatePayload = {
      status: 'APPROVED',
      reviewedByUid: actorUid,
      reviewedByEmail: normalizeAuthEmail(actorEmail),
      reviewedAt: now,
      assignedRole: role,
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { assignedDepartments: normalizedDepartments }
        : { assignedDepartments: deleteField() }),
      rejectionNote: deleteField(),
      updatedAt: now
    };

    const auditRef = requestRef.collection('auditLogs').doc();
    const auditPayload = {
      requestId,
      institutionId,
      applicantUid,
      approverUid: actorUid,
      approverEmail: normalizeAuthEmail(actorEmail),
      action: 'ACCESS_REQUEST_APPROVED',
      assignedRole: role,
      ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
        ? { assignedDepartments: normalizedDepartments }
        : {}),
      createdAt: now
    };

    transaction.set(memberRef, memberPayload);
    transaction.set(userMembershipRef, userMembershipPayload);
    transaction.update(requestRef, requestUpdatePayload);
    transaction.create(auditRef, auditPayload);

    approvedRequest = serializeAccessRequest(
      {
        ...reqData,
        status: 'APPROVED',
        reviewedByUid: actorUid,
        reviewedByEmail: normalizeAuthEmail(actorEmail),
        reviewedAt: nowIso,
        assignedRole: role,
        ...(role === 'DEPARTMENT_MANAGER' && normalizedDepartments?.length
          ? { assignedDepartments: normalizedDepartments }
          : { assignedDepartments: null }),
        rejectionNote: null,
        updatedAt: nowIso
      },
      requestId
    );

    createdMembership = {
      uid: applicantUid,
      institutionId,
      email: normalizedApplicantEmail,
      displayName,
      role,
      managedDepartments: normalizedDepartments,
      status: 'ACTIVE'
    };
  });

  return {
    approved: true,
    request: approvedRequest,
    membership: createdMembership
  };
}

export async function executeRejectAccessRequestTransaction({
  db,
  institutionId,
  requestId,
  rejectionNote,
  actorUid,
  actorEmail,
  serverTimestamp,
  deleteField,
  HttpsErrorCtor
}) {
  const institutionRef = db.doc(`institutions/${institutionId}`);
  const requestRef = db.doc(`institutionAccessRequests/${requestId}`);

  let rejectedRequest = null;

  await db.runTransaction(async (transaction) => {
    const [instSnap, reqSnap] = await Promise.all([
      transaction.get(institutionRef),
      transaction.get(requestRef)
    ]);

    if (!instSnap.exists || instSnap.data()?.status !== 'ACTIVE') {
      throw new HttpsErrorCtor('failed-precondition', 'Institusi tidak aktif atau tidak ditemui.');
    }
    if (!reqSnap.exists) {
      throw new HttpsErrorCtor('not-found', 'Permintaan akses tidak ditemui.');
    }

    const reqData = reqSnap.data();
    if (reqData?.institutionId !== institutionId) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Permintaan akses ini tidak tergolong dalam institusi yang dipilih.'
      );
    }

    const applicantUid = typeof reqData.userId === 'string' ? reqData.userId.trim() : '';
    if (!VALID_ID_PATTERN.test(applicantUid) || accessRequestDocumentId(institutionId, applicantUid) !== requestId) {
      throw new HttpsErrorCtor('failed-precondition', 'Rekod permintaan akses tidak konsisten.');
    }

    if (applicantUid === actorUid) {
      throw new HttpsErrorCtor(
        'permission-denied',
        'Anda tidak dibenarkan menolak permintaan akses anda sendiri.'
      );
    }

    if (reqData.status === 'REJECTED') {
      throw new HttpsErrorCtor(
        'failed-precondition',
        'Permintaan akses ini telahpun ditolak sebelum ini.'
      );
    }
    if (reqData.status !== 'PENDING') {
      throw new HttpsErrorCtor(
        'failed-precondition',
        'Hanya permintaan berstatus PENDING boleh ditolak.'
      );
    }

    const now = serverTimestamp();
    const nowIso = new Date().toISOString();

    const requestUpdatePayload = {
      status: 'REJECTED',
      reviewedByUid: actorUid,
      reviewedByEmail: normalizeAuthEmail(actorEmail),
      reviewedAt: now,
      ...(rejectionNote ? { rejectionNote } : { rejectionNote: deleteField() }),
      assignedRole: deleteField(),
      assignedDepartments: deleteField(),
      updatedAt: now
    };

    const auditRef = requestRef.collection('auditLogs').doc();
    const auditPayload = {
      requestId,
      institutionId,
      applicantUid,
      approverUid: actorUid,
      approverEmail: normalizeAuthEmail(actorEmail),
      action: 'ACCESS_REQUEST_REJECTED',
      assignedRole: null,
      ...(rejectionNote ? { rejectionNote } : {}),
      createdAt: now
    };

    transaction.update(requestRef, requestUpdatePayload);
    transaction.create(auditRef, auditPayload);

    rejectedRequest = serializeAccessRequest(
      {
        ...reqData,
        status: 'REJECTED',
        reviewedByUid: actorUid,
        reviewedByEmail: normalizeAuthEmail(actorEmail),
        reviewedAt: nowIso,
        assignedRole: null,
        assignedDepartments: null,
        ...(rejectionNote ? { rejectionNote } : { rejectionNote: null }),
        updatedAt: nowIso
      },
      requestId
    );
  });

  return {
    rejected: true,
    request: rejectedRequest
  };
}

