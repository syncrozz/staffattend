import { getApps, initializeApp } from 'firebase/app';
import {
  browserSessionPersistence,
  getAuth,
  getIdTokenResult,
  isSignInWithEmailLink,
  initializeAuth,
  sendSignInLinkToEmail,
  signInWithCustomToken,
  signInWithEmailLink,
  signOut,
  type Auth
} from 'firebase/auth';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { firebaseConfig } from './firebase';

const PSAD_APP_NAME = 'staff-psad';
const REGION = 'asia-southeast1';
const activationEmailKey = 'staffattend.psad.activation-email';
const activationInstitutionKey = 'staffattend.psad.activation-institution';

const existingPsadApp = getApps().find((firebaseApp) => firebaseApp.name === PSAD_APP_NAME);
const psadApp = existingPsadApp || initializeApp(firebaseConfig, PSAD_APP_NAME);
let psadAuth: Auth;
try {
  psadAuth = existingPsadApp
    ? getAuth(psadApp)
    : initializeAuth(psadApp, { persistence: browserSessionPersistence });
} catch {
  psadAuth = getAuth(psadApp);
}

const psadFunctions = getFunctions(psadApp, REGION);

export interface PsadSessionState {
  mustChangePin: boolean;
  credentialVersion: number;
}

function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

function normalizeInstitutionId(value: string): string {
  return value.trim();
}

function activationSettings() {
  return {
    url: `${window.location.origin}/staff-psad?flow=verify`,
    handleCodeInApp: true
  };
}

function getActivationStorage() {
  return window.sessionStorage;
}

export const isPsadEmailVerificationLink = (link = window.location.href): boolean =>
  isSignInWithEmailLink(psadAuth, link);

export async function sendPsadEmailVerificationLink(institutionId: string, email: string): Promise<void> {
  const normalizedInstitutionId = normalizeInstitutionId(institutionId);
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedInstitutionId || !normalizedEmail) throw new Error('Masukkan ID institusi dan emel berdaftar.');
  getActivationStorage().setItem(activationInstitutionKey, normalizedInstitutionId);
  getActivationStorage().setItem(activationEmailKey, normalizedEmail);
  await sendSignInLinkToEmail(psadAuth, normalizedEmail, activationSettings());
}

export async function completePsadEmailActivation(
  institutionId: string,
  email: string,
  link = window.location.href
): Promise<void> {
  const normalizedInstitutionId = normalizeInstitutionId(institutionId);
  const normalizedEmail = normalizeEmail(email);
  try {
    const credential = await signInWithEmailLink(psadAuth, normalizedEmail, link);
    await credential.user.getIdToken(true);
    if (!credential.user.emailVerified || normalizeEmail(credential.user.email || '') !== normalizedEmail) {
      throw new Error('Pengesahan emel tidak sepadan dengan akaun ini.');
    }
    const activate = httpsCallable<{ institutionId: string }, { activated: boolean; mustChangePin: boolean }>(
      psadFunctions,
      'activatePsadStaffCredential'
    );
    await activate({ institutionId: normalizedInstitutionId });
    getActivationStorage().removeItem(activationEmailKey);
    getActivationStorage().removeItem(activationInstitutionKey);
  } finally {
    await signOut(psadAuth);
  }
}

async function acceptCustomSession(customToken: string, expectedInstitutionId: string): Promise<PsadSessionState> {
  const credential = await signInWithCustomToken(psadAuth, customToken);
  const tokenResult = await getIdTokenResult(credential.user, true);
  const claims = tokenResult.claims;
  const credentialVersion = claims.credentialVersion;
  if (claims.psadSession !== true || claims.institutionId !== expectedInstitutionId ||
      typeof claims.mustChangePin !== 'boolean' || typeof credentialVersion !== 'number' ||
      !Number.isInteger(credentialVersion)) {
    await signOut(psadAuth);
    throw new Error('Sesi PSAD yang diterima tidak sah.');
  }
  return { mustChangePin: claims.mustChangePin, credentialVersion };
}

export async function loginWithPsadPin(
  institutionId: string,
  email: string,
  pin: string
): Promise<PsadSessionState> {
  const login = httpsCallable<
    { institutionId: string; email: string; pin: string },
    { customToken: string }
  >(psadFunctions, 'psadPinLogin');
  const { data } = await login({
    institutionId: normalizeInstitutionId(institutionId),
    email: normalizeEmail(email),
    pin
  });
  return acceptCustomSession(data.customToken, normalizeInstitutionId(institutionId));
}

export async function changePsadPin(currentPin: string, newPin: string): Promise<PsadSessionState> {
  const change = httpsCallable<
    { currentPin: string; newPin: string },
    { customToken: string }
  >(psadFunctions, 'changePsadStaffPin');
  const { data } = await change({ currentPin, newPin });
  const institutionId = psadAuth.currentUser
    ? (await getIdTokenResult(psadAuth.currentUser)).claims.institutionId
    : null;
  if (typeof institutionId !== 'string') throw new Error('Sesi PSAD tidak lagi sah. Log masuk semula.');
  return acceptCustomSession(data.customToken, institutionId);
}

export async function getCurrentPsadSession(): Promise<PsadSessionState | null> {
  const currentUser = psadAuth.currentUser;
  if (!currentUser) return null;
  const result = await getIdTokenResult(currentUser);
  const claims = result.claims;
  if (claims.psadSession !== true || typeof claims.mustChangePin !== 'boolean' ||
      typeof claims.credentialVersion !== 'number' || !Number.isInteger(claims.credentialVersion)) {
    await signOut(psadAuth);
    return null;
  }
  return { mustChangePin: claims.mustChangePin, credentialVersion: claims.credentialVersion };
}

export async function signOutPsadStaff(): Promise<void> {
  await signOut(psadAuth);
}

export { psadAuth };
