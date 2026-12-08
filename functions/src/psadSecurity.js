import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { isDepartmentInManagedScope } from './departmentManager.js';

export const PSAD_INITIAL_PIN = '1234';
export const PSAD_PIN_PATTERN = /^\d{4}$/;
export const PSAD_PIN_PEPPER_SECRET_NAME = 'PSAD_PIN_PEPPER';
export const PSAD_HASH_ALGORITHM = 'scrypt-v1';

export const PSAD_DECLARATION_STATUSES = Object.freeze(['PENDING', 'DECLARED']);
export const PSAD_REASON_CODES = Object.freeze(['MC', 'CT', 'TL', 'KL', 'UR', 'OTHER']);

export const PSAD_SCRYPT_PARAMS = Object.freeze({
  N: 16384,
  r: 8,
  p: 1,
  keylen: 64
});

export const PSAD_MAX_FAILED_ATTEMPTS = 5;
export const PSAD_LOCKOUT_DURATION_MS = 15 * 60 * 1000;
export const PSAD_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const PSAD_RATE_LIMIT_MAX_ATTEMPTS = 5;

const SALT_BYTE_LENGTH = 16;

function createSecurityError(HttpsErrorCtor, code, message) {
  if (typeof HttpsErrorCtor === 'function' && HttpsErrorCtor !== Error) {
    return new HttpsErrorCtor(code, message);
  }
  const error = new Error(message);
  error.code = code;
  return error;
}

function toMillis(value) {
  if (!value) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') {
    const d = value.toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.getTime() : null;
  }
  if (typeof value.seconds === 'number') {
    return value.seconds * 1000 + Math.floor((value.nanoseconds || 0) / 1e6);
  }
  return null;
}

function deriveScryptAsync(secretInput, saltBuffer, params) {
  return new Promise((resolve, reject) => {
    scryptCallback(
      secretInput,
      saltBuffer,
      params.keylen,
      { N: params.N, r: params.r, p: params.p },
      (error, derivedKey) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(derivedKey);
      }
    );
  });
}

function resolvePepper(explicitPepper) {
  const pepper = typeof explicitPepper === 'string'
    ? explicitPepper
    : typeof process !== 'undefined'
      ? process.env?.[PSAD_PIN_PEPPER_SECRET_NAME]
      : undefined;
  if (typeof pepper !== 'string' || pepper.trim().length < 32) {
    throw new Error(`${PSAD_PIN_PEPPER_SECRET_NAME} must be configured with at least 32 characters.`);
  }
  return pepper;
}

function composePinInput(pin, pepper) {
  return pepper ? `${pin}:${pepper}` : pin;
}

/**
 * Validates that a PIN is exactly 4 numeric digits and optionally rejects the initial default PIN ('1234').
 */
export function validatePsadPinFormat(
  rawPin,
  { rejectInitialPin = false, HttpsErrorCtor = Error } = {}
) {
  if (typeof rawPin !== 'string' || !PSAD_PIN_PATTERN.test(rawPin)) {
    throw createSecurityError(
      HttpsErrorCtor,
      'invalid-argument',
      'PIN mesti mengandungi tepat 4 digit nombor.'
    );
  }
  if (rejectInitialPin && rawPin === PSAD_INITIAL_PIN) {
    throw createSecurityError(
      HttpsErrorCtor,
      'invalid-argument',
      'PIN baharu tidak boleh menggunakan PIN lalai 1234.'
    );
  }
  return rawPin;
}

/**
 * Hashes a 4-digit PIN using memory-hard Node.js crypto.scrypt with a 16-byte cryptographic random salt
 * and optional server-side pepper from Secret Manager. Plain SHA-256 is intentionally never used.
 */
export async function hashPsadPin(
  rawPin,
  { saltHex = null, pepper = undefined, params = PSAD_SCRYPT_PARAMS, HttpsErrorCtor = Error } = {}
) {
  const pin = validatePsadPinFormat(rawPin, { HttpsErrorCtor });
  const resolvedParams = {
    N: Number.isInteger(params?.N) && params.N > 1 ? params.N : PSAD_SCRYPT_PARAMS.N,
    r: Number.isInteger(params?.r) && params.r >= 1 ? params.r : PSAD_SCRYPT_PARAMS.r,
    p: Number.isInteger(params?.p) && params.p >= 1 ? params.p : PSAD_SCRYPT_PARAMS.p,
    keylen: Number.isInteger(params?.keylen) && params.keylen >= 32 ? params.keylen : PSAD_SCRYPT_PARAMS.keylen
  };

  let saltBuffer;
  if (typeof saltHex === 'string' && /^[a-f0-9]{32,}$/i.test(saltHex)) {
    saltBuffer = Buffer.from(saltHex, 'hex');
  } else {
    saltBuffer = randomBytes(SALT_BYTE_LENGTH);
  }

  const effectivePepper = resolvePepper(pepper);
  const derivedKey = await deriveScryptAsync(
    composePinInput(pin, effectivePepper),
    saltBuffer,
    resolvedParams
  );

  return {
    pinHash: derivedKey.toString('hex'),
    pinSalt: saltBuffer.toString('hex'),
    hashAlgorithm: PSAD_HASH_ALGORITHM,
    pinParams: resolvedParams
  };
}

/**
 * Verifies a 4-digit candidate PIN against a stored credential record using scrypt + crypto.timingSafeEqual.
 */
export async function verifyPsadPin(rawPin, credentialDoc, { pepper = undefined } = {}) {
  if (typeof rawPin !== 'string' || !PSAD_PIN_PATTERN.test(rawPin)) {
    return false;
  }
  if (
    !credentialDoc ||
    typeof credentialDoc.pinHash !== 'string' ||
    typeof credentialDoc.pinSalt !== 'string' ||
    credentialDoc.hashAlgorithm !== PSAD_HASH_ALGORITHM
  ) {
    return false;
  }

  let storedHashBuffer;
  let saltBuffer;
  try {
    storedHashBuffer = Buffer.from(credentialDoc.pinHash, 'hex');
    saltBuffer = Buffer.from(credentialDoc.pinSalt, 'hex');
  } catch {
    return false;
  }

  if (storedHashBuffer.length < 32 || saltBuffer.length < SALT_BYTE_LENGTH) {
    return false;
  }

  const params = {
    N: credentialDoc.pinParams?.N || PSAD_SCRYPT_PARAMS.N,
    r: credentialDoc.pinParams?.r || PSAD_SCRYPT_PARAMS.r,
    p: credentialDoc.pinParams?.p || PSAD_SCRYPT_PARAMS.p,
    keylen: credentialDoc.pinParams?.keylen || storedHashBuffer.length
  };

  const effectivePepper = resolvePepper(pepper);
  const derivedKey = await deriveScryptAsync(
    composePinInput(rawPin, effectivePepper),
    saltBuffer,
    params
  );

  if (derivedKey.length !== storedHashBuffer.length) {
    return false;
  }

  return timingSafeEqual(derivedKey, storedHashBuffer);
}

/**
 * Evaluates current brute-force lockout and per-minute rate-limit state from a credential document.
 */
export function evaluatePsadBruteForceState(credentialDoc, { now = new Date() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const lockedUntilMs = toMillis(credentialDoc?.lockedUntil);
  if (lockedUntilMs && lockedUntilMs > nowMs) {
    return {
      blocked: true,
      reason: 'LOCKED',
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntilMs - nowMs) / 1000)),
      lockedUntilMs,
      failedAttempts: Number(credentialDoc?.failedAttempts) || 0,
      rateLimitAttempts: Number(credentialDoc?.rateLimitAttempts) || 0
    };
  }

  const windowStartMs = toMillis(credentialDoc?.rateLimitWindowStart);
  const inActiveWindow = windowStartMs !== null && nowMs - windowStartMs < PSAD_RATE_LIMIT_WINDOW_MS;
  const currentWindowAttempts = inActiveWindow ? Number(credentialDoc?.rateLimitAttempts) || 0 : 0;

  if (currentWindowAttempts >= PSAD_RATE_LIMIT_MAX_ATTEMPTS) {
    const windowEndsAtMs = windowStartMs + PSAD_RATE_LIMIT_WINDOW_MS;
    return {
      blocked: true,
      reason: 'RATE_LIMITED',
      retryAfterSeconds: Math.max(1, Math.ceil((windowEndsAtMs - nowMs) / 1000)),
      lockedUntilMs: null,
      failedAttempts: Number(credentialDoc?.failedAttempts) || 0,
      rateLimitAttempts: currentWindowAttempts
    };
  }

  return {
    blocked: false,
    reason: null,
    retryAfterSeconds: 0,
    lockedUntilMs: null,
    failedAttempts: Number(credentialDoc?.failedAttempts) || 0,
    rateLimitAttempts: currentWindowAttempts
  };
}

/**
 * Builds atomic state updates for a failed PIN verification attempt, enforcing rate-limiting and lockout.
 */
export function buildFailedPinAttemptUpdate(credentialDoc, { now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const lockedUntilMs = toMillis(credentialDoc?.lockedUntil);
  const lockExpired = lockedUntilMs !== null && lockedUntilMs <= nowMs;

  const baseFailedAttempts = lockExpired ? 0 : Number(credentialDoc?.failedAttempts) || 0;
  const nextFailedAttempts = baseFailedAttempts + 1;
  const shouldLock = nextFailedAttempts >= PSAD_MAX_FAILED_ATTEMPTS;
  const nextLockedUntil = shouldLock ? new Date(nowMs + PSAD_LOCKOUT_DURATION_MS) : null;

  const windowStartMs = toMillis(credentialDoc?.rateLimitWindowStart);
  const inActiveWindow = windowStartMs !== null && nowMs - windowStartMs < PSAD_RATE_LIMIT_WINDOW_MS;
  const nextRateLimitWindowStart = inActiveWindow ? new Date(windowStartMs) : nowDate;
  const nextRateLimitAttempts = inActiveWindow ? (Number(credentialDoc?.rateLimitAttempts) || 0) + 1 : 1;

  return {
    failedAttempts: nextFailedAttempts,
    lockedUntil: nextLockedUntil,
    lastFailedAt: nowDate,
    rateLimitWindowStart: nextRateLimitWindowStart,
    rateLimitAttempts: nextRateLimitAttempts,
    updatedAt: nowDate
  };
}

/**
 * Resets failed attempt & lockout counters on successful PIN authentication.
 */
export function buildSuccessfulPinAuthUpdate({ now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  return {
    failedAttempts: 0,
    lockedUntil: null,
    lastFailedAt: null,
    rateLimitWindowStart: null,
    rateLimitAttempts: 0,
    lastVerifiedAt: nowDate,
    updatedAt: nowDate
  };
}

/**
 * Creates a brand-new server-only credential record for /institutions/{institutionId}/psadCredentials/{staffId}
 * provisioned with initial PIN '1234' (salted scrypt hash) and mandatory change flag.
 */
export async function buildInitialPsadCredential({
  institutionId,
  staffId,
  pepper = undefined,
  now = new Date()
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const hashed = await hashPsadPin(PSAD_INITIAL_PIN, { pepper });
  return {
    staffId,
    institutionId,
    pinHash: hashed.pinHash,
    pinSalt: hashed.pinSalt,
    hashAlgorithm: hashed.hashAlgorithm,
    pinParams: hashed.pinParams,
    pinVersion: 1,
    mustChangePin: true,
    failedAttempts: 0,
    lockedUntil: null,
    lastFailedAt: null,
    rateLimitWindowStart: null,
    rateLimitAttempts: 0,
    pinUpdatedAt: nowDate,
    pinUpdatedBy: 'SYSTEM_PROVISION',
    resetByUid: null,
    resetAt: null,
    createdAt: nowDate,
    updatedAt: nowDate
  };
}

/**
 * Produces an updated credential record for staff self-service PIN rotation (invalidating previous PIN via pinVersion).
 */
export async function buildPinChangeCredentialUpdate({
  currentCredential,
  newPin,
  staffId,
  pepper = undefined,
  now = new Date(),
  HttpsErrorCtor = Error
}) {
  const validPin = validatePsadPinFormat(newPin, { rejectInitialPin: true, HttpsErrorCtor });
  const nowDate = now instanceof Date ? now : new Date(now);
  const hashed = await hashPsadPin(validPin, { pepper, HttpsErrorCtor });
  const currentVersion = Number.isInteger(currentCredential?.pinVersion) && currentCredential.pinVersion >= 1
    ? currentCredential.pinVersion
    : 1;

  return {
    pinHash: hashed.pinHash,
    pinSalt: hashed.pinSalt,
    hashAlgorithm: hashed.hashAlgorithm,
    pinParams: hashed.pinParams,
    pinVersion: currentVersion + 1,
    mustChangePin: false,
    failedAttempts: 0,
    lockedUntil: null,
    lastFailedAt: null,
    rateLimitWindowStart: null,
    rateLimitAttempts: 0,
    pinUpdatedAt: nowDate,
    pinUpdatedBy: staffId,
    updatedAt: nowDate
  };
}

/**
 * Produces an updated credential record when an authorized Institution Admin or Department Manager resets a staff PIN to '1234'.
 */
export async function buildAdminPinResetCredentialUpdate({
  currentCredential = null,
  institutionId,
  staffId,
  actorUid,
  pepper = undefined,
  now = new Date()
}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const hashed = await hashPsadPin(PSAD_INITIAL_PIN, { pepper });
  const currentVersion = Number.isInteger(currentCredential?.pinVersion) && currentCredential.pinVersion >= 1
    ? currentCredential.pinVersion
    : 0;

  return {
    ...(currentCredential ? {} : { staffId, institutionId, createdAt: nowDate }),
    pinHash: hashed.pinHash,
    pinSalt: hashed.pinSalt,
    hashAlgorithm: hashed.hashAlgorithm,
    pinParams: hashed.pinParams,
    pinVersion: currentVersion + 1,
    mustChangePin: true,
    failedAttempts: 0,
    lockedUntil: null,
    lastFailedAt: null,
    rateLimitWindowStart: null,
    rateLimitAttempts: 0,
    pinUpdatedAt: nowDate,
    pinUpdatedBy: actorUid,
    resetByUid: actorUid,
    resetAt: nowDate,
    updatedAt: nowDate
  };
}

/**
 * Authorizes PSAD PIN reset authority according to locked Phase 1 RBAC rules:
 * - INSTITUTION_ADMIN: institution-wide
 * - DEPARTMENT_MANAGER: managed departments only
 * - All other roles: denied
 */
export function canActorResetStaffPsadPin({
  actorRole,
  actorManagedDepartments = null,
  staffDepartment = ''
}) {
  if (actorRole === 'INSTITUTION_ADMIN') {
    return true;
  }
  if (actorRole === 'DEPARTMENT_MANAGER') {
    return isDepartmentInManagedScope(actorManagedDepartments, staffDepartment);
  }
  return false;
}

/**
 * Strips all cryptographic hash/salt/secret fields before returning credential metadata.
 */
export function sanitizeCredentialMetadata(credentialDoc) {
  if (!credentialDoc || typeof credentialDoc !== 'object') return null;
  const lockedUntilMs = toMillis(credentialDoc.lockedUntil);
  return {
    staffId: credentialDoc.staffId || '',
    institutionId: credentialDoc.institutionId || '',
    pinVersion: Number(credentialDoc.pinVersion) || 1,
    mustChangePin: Boolean(credentialDoc.mustChangePin),
    isLocked: Boolean(lockedUntilMs && lockedUntilMs > Date.now()),
    lockedUntil: lockedUntilMs ? new Date(lockedUntilMs).toISOString() : null
  };
}
