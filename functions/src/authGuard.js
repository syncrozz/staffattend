import { normalizeInvitationEmail } from './memberInvitations.js';

export const APPROVED_SIGN_IN_PROVIDERS = new Set(['google.com', 'microsoft.com']);
export const APPROVED_PLATFORM_OWNER_EMAILS = new Set([
  'khaikerr@gmail.com',
  'festivalseni.kpmbp@gmail.com'
]);

const VALID_UID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export function isApprovedSignInProvider(providerId) {
  return typeof providerId === 'string' && APPROVED_SIGN_IN_PROVIDERS.has(providerId);
}

export function assertSignedInRequest(request, HttpsErrorCtor) {
  const uid = request?.auth?.uid;
  const token = request?.auth?.token;
  const signInProvider = token?.firebase?.sign_in_provider;

  if (
    typeof uid !== 'string' ||
    !VALID_UID_PATTERN.test(uid) ||
    token?.email_verified !== true ||
    !isApprovedSignInProvider(signInProvider)
  ) {
    throw new HttpsErrorCtor(
      'unauthenticated',
      'Sila log masuk dengan akaun Microsoft 365 atau Google institusi yang sah.'
    );
  }

  let email;
  try {
    email = normalizeInvitationEmail(token.email);
  } catch {
    throw new HttpsErrorCtor(
      'unauthenticated',
      'Akaun tidak mempunyai alamat emel yang disahkan.'
    );
  }

  return { uid, email, signInProvider };
}

export function assertVerifiedFirebaseUserRecord(
  userRecord,
  expectedSignInProvider,
  HttpsErrorCtor,
  errorCode = 'permission-denied'
) {
  if (!userRecord || userRecord.disabled) {
    throw new HttpsErrorCtor(errorCode, 'Akaun pengguna tidak aktif atau dinyahaktifkan.');
  }

  if (userRecord.emailVerified !== true) {
    throw new HttpsErrorCtor(errorCode, 'Alamat emel pengguna belum disahkan.');
  }

  const providerList = Array.isArray(userRecord.providerData) ? userRecord.providerData : [];
  const approvedProviders = providerList
    .map((provider) => provider?.providerId)
    .filter((providerId) => isApprovedSignInProvider(providerId));

  if (approvedProviders.length === 0) {
    throw new HttpsErrorCtor(
      errorCode,
      'Akaun perlu menggunakan pembekal Microsoft 365 atau Google yang disahkan.'
    );
  }

  if (expectedSignInProvider && !approvedProviders.includes(expectedSignInProvider)) {
    throw new HttpsErrorCtor(
      errorCode,
      'Pembekal log masuk semasa tidak dipautkan kepada rekod pengguna Firebase.'
    );
  }

  return {
    email: typeof userRecord.email === 'string' ? userRecord.email.trim().toLowerCase() : '',
    approvedProviders
  };
}

export function resolveVerifiedClaimEmail(tokenEmail, signInProvider, userRecord, HttpsErrorCtor) {
  let normalizedTokenEmail;
  try {
    normalizedTokenEmail = normalizeInvitationEmail(tokenEmail);
  } catch {
    throw new HttpsErrorCtor('permission-denied', 'Akaun tidak mempunyai emel yang disahkan.');
  }

  const verifiedRecord = assertVerifiedFirebaseUserRecord(
    userRecord,
    signInProvider,
    HttpsErrorCtor,
    'permission-denied'
  );

  const providerList = Array.isArray(userRecord.providerData) ? userRecord.providerData : [];
  const matchesPrimaryEmail = verifiedRecord.email === normalizedTokenEmail;
  const matchesActiveProviderEmail = providerList.some(
    (provider) =>
      provider?.providerId === signInProvider &&
      typeof provider?.email === 'string' &&
      provider.email.trim().toLowerCase() === normalizedTokenEmail
  );

  if (!matchesPrimaryEmail && !matchesActiveProviderEmail) {
    throw new HttpsErrorCtor('permission-denied', 'Emel token pengesahan tidak sepadan dengan rekod pengguna.');
  }

  return normalizedTokenEmail;
}

export function isVerifiedPlatformOwnerRecord({
  uid,
  tokenEmail,
  signInProvider,
  userRecord,
  ownerSnapshotExists,
  ownerSnapshotData
}) {
  if (signInProvider !== 'google.com') return false;
  if (!userRecord || userRecord.disabled || userRecord.emailVerified !== true) return false;

  const normalizedRecordEmail = typeof userRecord.email === 'string' ? userRecord.email.trim().toLowerCase() : '';
  const normalizedTokenEmail = typeof tokenEmail === 'string' ? tokenEmail.trim().toLowerCase() : '';
  if (!normalizedRecordEmail || normalizedRecordEmail !== normalizedTokenEmail) return false;
  if (!APPROVED_PLATFORM_OWNER_EMAILS.has(normalizedRecordEmail)) return false;

  const hasGoogleProvider = Array.isArray(userRecord.providerData)
    ? userRecord.providerData.some((provider) => provider?.providerId === 'google.com')
    : false;
  if (!hasGoogleProvider) return false;

  return Boolean(
    ownerSnapshotExists &&
      ownerSnapshotData?.uid === uid &&
      ownerSnapshotData?.status === 'ACTIVE' &&
      ownerSnapshotData?.role === 'PLATFORM_OWNER' &&
      typeof ownerSnapshotData?.email === 'string' &&
      ownerSnapshotData.email.trim().toLowerCase() === normalizedRecordEmail
  );
}

export function requireVerifiedPlatformOwnerAuth(params, HttpsErrorCtor) {
  if (!isVerifiedPlatformOwnerRecord(params)) {
    throw new HttpsErrorCtor(
      'permission-denied',
      'Hanya Platform Owner dengan akaun Google yang disahkan boleh melantik atau mengurus Institution Admin.'
    );
  }
}

export function canUserAutoActivateAdmin(userRecord, targetEmail = null) {
  if (!userRecord || userRecord.disabled || userRecord.emailVerified !== true) return false;
  const providerList = Array.isArray(userRecord.providerData) ? userRecord.providerData : [];
  const googleProviders = providerList.filter((provider) => provider?.providerId === 'google.com');
  if (googleProviders.length === 0) return false;

  if (typeof targetEmail === 'string' && targetEmail.trim()) {
    const normalizedTarget = targetEmail.trim().toLowerCase();
    return googleProviders.some((provider) => {
      const providerEmail = typeof provider?.email === 'string' ? provider.email.trim().toLowerCase() : '';
      if (providerEmail) return providerEmail === normalizedTarget;
      return typeof userRecord.email === 'string' && userRecord.email.trim().toLowerCase() === normalizedTarget;
    });
  }

  return true;
}
