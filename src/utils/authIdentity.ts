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
      message: 'User authentication session not found.'
    };
  }

  const normalizedEmail = typeof user.email === 'string' ? user.email.trim().toLowerCase() : '';
  if (!normalizedEmail) {
    return {
      valid: false,
      reason: 'MISSING_EMAIL',
      message: 'The account did not return a valid official email address.'
    };
  }

  if (user.emailVerified !== true) {
    return {
      valid: false,
      reason: 'UNVERIFIED_EMAIL',
      message:
        'Your account email address is not verified (email_verified). Please use a verified Microsoft 365 or Google account.'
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
        'Authentication provider is not allowed. STAFFATTEND only accepts verified Microsoft 365 or Google sign-ins.'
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
      message: `The ${providerLabel} sign-in window was closed before completion. You can try again anytime.`
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `Your browser blocked the ${providerLabel} popup window. Please allow popups for this site and try again.`
    };
  }

  if (code === 'auth/account-exists-with-different-credential') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: true,
      message:
        'This email is already registered with an existing sign-in method (such as Google). For security, accounts are not merged automatically. Please sign in with your existing account first, then use "Link Microsoft 365" in the account panel to link both identities to the same UID.'
    };
  }

  if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: true,
      message:
        'This Microsoft 365 account is already linked to a different Firebase UID. For security, STAFFATTEND does not automatically merge two UIDs. Sign in directly using Microsoft 365 for that account, or contact your Institution Admin to transfer your role.'
    };
  }

  if (code === 'auth/provider-already-linked') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `This ${providerLabel} account is already linked to your current UID.`
    };
  }

  if (code === 'auth/requires-recent-login') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message:
        'Your session needs to be refreshed before linking a new provider. Please sign out and sign in again first.'
    };
  }

  if (code === 'auth/operation-not-allowed') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message:
        provider === 'microsoft.com'
          ? 'Microsoft sign-in is not currently enabled. Please use Google sign-in.'
          : 'Google sign-in provider is not enabled in the authentication system.'
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: 'Sign-in is not currently permitted from this application domain. Please contact your system administrator.'
    };
  }

  if (code === 'auth/user-disabled') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: 'This user account has been disabled. Please contact a Platform Owner.'
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      isCancellation: false,
      isAccountConflict: false,
      message: `Network connection to the ${providerLabel} server failed. Please check your internet connection.`
    };
  }

  const fallback =
    error instanceof Error && error.message
      ? error.message
      : mode === 'link'
      ? `Failed to link ${providerLabel} account.`
      : `${providerLabel} sign-in failed.`;

  return {
    code,
    isCancellation: false,
    isAccountConflict: false,
    message: fallback
  };
}
