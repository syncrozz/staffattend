import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from './firebase';
import {
  AccessRequestCounts,
  AccessRequestStatusFilter,
  ApprovableAccessRole,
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

export interface ListInstitutionAccessRequestsResult {
  institution: PublicInstitutionSummary;
  requests: InstitutionAccessRequest[];
  counts: AccessRequestCounts;
}

export interface ApproveInstitutionAccessRequestInput {
  institutionId: string;
  requestId: string;
  role: ApprovableAccessRole;
  managedDepartments?: string[] | null;
}

export interface ApproveInstitutionAccessRequestResult {
  approved: boolean;
  request: InstitutionAccessRequest | null;
  membership: {
    uid: string;
    institutionId: string;
    email: string;
    displayName: string;
    role: ApprovableAccessRole;
    managedDepartments: string[] | null;
    status: 'ACTIVE';
  } | null;
}

export interface RejectInstitutionAccessRequestInput {
  institutionId: string;
  requestId: string;
  rejectionNote?: string | null;
}

export interface RejectInstitutionAccessRequestResult {
  rejected: boolean;
  request: InstitutionAccessRequest | null;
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

export async function listInstitutionAccessRequests(
  institutionId: string,
  status: 'ALL' | AccessRequestStatusFilter = 'ALL'
): Promise<ListInstitutionAccessRequestsResult> {
  const fn = httpsCallable<
    { institutionId: string; status: 'ALL' | AccessRequestStatusFilter },
    ListInstitutionAccessRequestsResult
  >(functions, 'listInstitutionAccessRequests');
  const res = await fn({ institutionId, status });
  return res.data;
}

export async function approveInstitutionAccessRequest(
  input: ApproveInstitutionAccessRequestInput
): Promise<ApproveInstitutionAccessRequestResult> {
  const fn = httpsCallable<
    ApproveInstitutionAccessRequestInput,
    ApproveInstitutionAccessRequestResult
  >(functions, 'approveInstitutionAccessRequest');
  const res = await fn(input);
  return res.data;
}

export async function rejectInstitutionAccessRequest(
  input: RejectInstitutionAccessRequestInput
): Promise<RejectInstitutionAccessRequestResult> {
  const fn = httpsCallable<
    RejectInstitutionAccessRequestInput,
    RejectInstitutionAccessRequestResult
  >(functions, 'rejectInstitutionAccessRequest');
  const res = await fn(input);
  return res.data;
}

