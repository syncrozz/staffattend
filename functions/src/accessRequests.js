const VALID_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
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
    updatedAt: normalizeTimestampIso(data.updatedAt)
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
