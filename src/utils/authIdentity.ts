export const APPROVED_AUTH_PROVIDER_IDS = ['microsoft.com', 'google.com'] as const;

export type ApprovedAuthProviderId = (typeof APPROVED_AUTH_PROVIDER_IDS)[number];

export interface AuthProviderInfoLike {
  providerId?: string | null;
  email?: string | null;
}

export interface AuthUserLike {
  uid?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
  providerData?: AuthProviderInfoLike[] | null;
}

export type VerifiedIdentityResult =
  | {
      valid: true;
      email: string;
      activeProvider: ApprovedAuthProviderId | null;
      linkedProviders: ApprovedAuthProviderId[];
    }
  | {
      valid: false;
      reason: 'MISSING_USER' | 'UNVERIFIED_EMAIL' | 'MISSING_EMAIL' | 'UNAPPROVED_PROVIDER';
      message: string;
    };

export interface MappedAuthError {
  code: string;
  isCancellation: boolean;
  isAccountConflict: boolean;
  message: string;
}

export const MICROSOFT_AUTH_ENABLED = false;

export function isMicrosoftAuthUiEnabled(flag: boolean = MICROSOFT_AUTH_ENABLED): boolean {
  return flag === true;
}

export function getMicrosoftAuthEnabled(): boolean {
  return MICROSOFT_AUTH_ENABLED;
}

export function isApprovedAuthProvider(
  providerId: string | null | undefined
): providerId is ApprovedAuthProviderId {
  return providerId === 'microsoft.com' || providerId === 'google.com';
}

export function extractLinkedApprovedProviders(
  providerData: AuthProviderInfoLike[] | null | undefined
): ApprovedAuthProviderId[] {
  if (!Array.isArray(providerData)) return [];
  const seen = new Set<ApprovedAuthProviderId>();
  for (const entry of providerData) {
    if (isApprovedAuthProvider(entry?.providerId)) {
      seen.add(entry.providerId);
    }
  }
  return Array.from(seen);
}

export function verifyAuthenticatedIdentity(
  user: AuthUserLike | null | undefined,
  signInProvider?: string | null
): VerifiedIdentityResult {
  if (!user || !user.uid) {
    return {
      valid: false,
      reason: 'MISSING_USER',
      message: 'Sesi pengesahan pengguna tidak ditemui.'
    };
  }

  const normalizedEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!normalizedEmail) {
    return {
      valid: false,
      reason: 'MISSING_EMAIL',
      message: 'Akaun tidak memulangkan alamat emel rasmi yang sah.'
    };
  }

  if (user.emailVerified !== true) {
    return {
      valid: false,
      reason: 'UNVERIFIED_EMAIL',
      message:
        'Alamat emel akaun anda belum disahkan (email_verified). Sila gunakan akaun Microsoft 365 atau Google yang disahkan.'
    };
  }

  const linkedProviders = extractLinkedApprovedProviders(user.providerData);
  const activeProvider = signInProvider
    ? isApprovedAuthProvider(signInProvider)
      ? signInProvider
      : null
    : linkedProviders[0] ?? null;

  if ((signInProvider && !activeProvider) || linkedProviders.length === 0) {
    return {
      valid: false,
      reason: 'UNAPPROVED_PROVIDER',
      message:
        'Pembekal pengesahan tidak dibenarkan. STAFFATTEND hanya menerima log masuk Microsoft 365 atau Google yang disahkan.'
    };
  }

  return {
    valid: true,
    email: normalizedEmail,
    activeProvider,
    linkedProviders
  };
}

export function isPlatformOwnerBootstrapEligible(params: {
  email: string | null | undefined;
  emailVerified: boolean | null | undefined;
  signInProvider: string | null | undefined;
  allowlistedEmails: Set<string>;
}): boolean {
  if (params.emailVerified !== true) return false;
  if (params.signInProvider !== 'google.com') return false;
  if (typeof params.email !== 'string') return false;
  return params.allowlistedEmails.has(params.email.trim().toLowerCase());
}

export function getAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return '';
}

export function mapAuthError(
  error: unknown,
  provider: ApprovedAuthProviderId,
  mode: 'signin' | 'link' = 'signin'
): MappedAuthError {
  const code = getAuthErrorCode(error);
  const providerLabel = provider === 'microsoft.com' ? 'Microsoft 365' : 'Google';

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      isCancellation: true,
      isAccountConflict: false,
      message: `Tetingkap log masuk ${providerLabel} ditutup sebelum selesai. Anda boleh mencuba semula bila-bila masa.`
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `Pelayar menyekat tetingkap timbul (popup) ${providerLabel}. Sila benarkan popup untuk laman ini dan cuba semula.`
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: true,
      message:
        'Emel ini telah didaftarkan dengan kaedah log masuk sedia ada (seperti Google). Demi keselamatan, akaun tidak digabungkan secara automatik. Sila log masuk menggunakan akaun sedia ada anda terlebih dahulu, kemudian gunakan pilihan "Pautkan Microsoft 365" pada panel akaun untuk memautkan identiti kepada UID yang sama.'
    };
  }

  if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: true,
      message:
        'Akaun Microsoft 365 ini telahpun dipautkan kepada UID Firebase yang berbeza. Demi keselamatan, STAFFATTEND tidak menggabungkan dua UID secara automatik. Log masuk terus menggunakan Microsoft 365 untuk akaun tersebut, atau hubungi pentadbir institusi untuk memindahkan peranan anda.'
    };
  }

  if (code === 'auth/provider-already-linked') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `Akaun ${providerLabel} telahpun dipautkan kepada UID semasa anda.`
    };
  }

  if (code === 'auth/requires-recent-login') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message:
        'Sesi anda perlu disegarkan sebelum memautkan pembekal baharu. Sila log keluar dan log masuk semula dahulu.'
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message:
        provider === 'microsoft.com'
          ? 'Log masuk Microsoft belum diaktifkan buat masa ini. Sila gunakan log masuk Google.'
          : 'Pembekal log masuk Google belum diaktifkan pada sistem pengesahan.'
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: 'Log masuk tidak dibenarkan daripada domain aplikasi ini buat masa ini. Sila hubungi pentadbir sistem.'
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: 'Akaun pengguna ini telah dinyahaktifkan. Sila hubungi pentadbir platform.'
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `Sambungan rangkaian ke pelayan ${providerLabel} gagal. Sila semak sambungan internet anda.`
    };
  }

  const fallback =
    error instanceof Error && error.message
      ? error.message
      : mode === 'link'
      ? `Pemautan akaun ${providerLabel} gagal.`
      : `Log masuk ${providerLabel} gagal.`;

  return {
    code,
    isCancellation: false,
    isAccountConflict: false,
    message: fallback
  };
}
