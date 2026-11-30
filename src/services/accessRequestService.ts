import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from './firebase';
import {
  InstitutionAccessCheckResult,
  InstitutionAccessRequest,
  PublicInstitutionSummary
} from '../types';

const functions = getFunctions(app, 'asia-southeast1');

export interface ResolveInstitutionBySlugResult {
  found: boolean;
  reason: 'INVALID_SLUG' | 'NOT_FOUND' | null;
  institution: PublicInstitutionSummary | null;
}

export interface SubmitInstitutionAccessRequestResult {
  created: boolean;
  institution: PublicInstitutionSummary;
  accessStatus: 'PENDING';
  accessRequest: InstitutionAccessRequest | null;
}

export function extractCallableErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim()) return msg.trim();
  }
  return fallback;
}

export async function resolveInstitutionBySlug(
  slug: string
): Promise<ResolveInstitutionBySlugResult> {
  const fn = httpsCallable<{ slug: string }, ResolveInstitutionBySlugResult>(
    functions,
    'resolveInstitutionBySlug'
  );
  const res = await fn({ slug });
  return res.data;
}

export async function getInstitutionAccessStatus(
  slug: string
): Promise<InstitutionAccessCheckResult> {
  const fn = httpsCallable<{ slug: string }, InstitutionAccessCheckResult>(
    functions,
    'getInstitutionAccessStatus'
  );
  const res = await fn({ slug });
  return res.data;
}

export async function submitInstitutionAccessRequest(
  slug: string
): Promise<SubmitInstitutionAccessRequestResult> {
  const fn = httpsCallable<{ slug: string }, SubmitInstitutionAccessRequestResult>(
    functions,
    'submitInstitutionAccessRequest'
  );
  const res = await fn({ slug });
  return res.data;
}
