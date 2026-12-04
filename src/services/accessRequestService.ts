import { getFunctions, httpsCallable } from 'firebase/functions';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { app, db, normalizeTimestamp } from './firebase';
import {
  AccessRequestCounts,
  AccessRequestStatusFilter,
  ApprovableAccessRole,
  InstitutionAccessCheckResult,
  InstitutionAccessRequest,
  PublicInstitutionSummary
} from '../types';
import { normalizeManagedDepartments } from '../utils/departmentManager';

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

const VALID_INSTITUTION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

function getCallableErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code.trim().toLowerCase();
  }
  return '';
}

export function isCallableTransportFailure(error: unknown): boolean {
  const code = getCallableErrorCode(error);
  if (
    code === 'functions/internal' ||
    code === 'internal' ||
    code === 'functions/unavailable' ||
    code === 'unavailable' ||
    code === 'functions/not-found'
  ) {
    return true;
  }
  const msg =
    error instanceof Error
      ? error.message.trim().toLowerCase()
      : typeof error === 'object' && error !== null && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message.trim().toLowerCase()
      : '';
  return msg === 'internal' || msg.includes('failed to fetch') || msg.includes('networkerror');
}

function normalizeOptionalTimestampIso(value: unknown): string | null {
  if (!value) return null;
  return normalizeTimestamp(value);
}

function serializeFirestoreAccessRequest(
  data: Record<string, unknown> | undefined,
  fallbackId: string
): InstitutionAccessRequest | null {
  if (!data || typeof data !== 'object') return null;
  const assignedRole =
    typeof data.assignedRole === 'string' && data.assignedRole
      ? (data.assignedRole as InstitutionAccessRequest['assignedRole'])
      : undefined;
  const assignedDepartments =
    assignedRole === 'DEPARTMENT_MANAGER' && Array.isArray(data.assignedDepartments)
      ? normalizeManagedDepartments(data.assignedDepartments)
      : undefined;

  return {
    requestId: typeof data.requestId === 'string' && data.requestId ? data.requestId : fallbackId,
    institutionId: typeof data.institutionId === 'string' ? data.institutionId : '',
    institutionSlug: typeof data.institutionSlug === 'string' ? data.institutionSlug : '',
    userId: typeof data.userId === 'string' ? data.userId : '',
    userEmail: typeof data.userEmail === 'string' ? data.userEmail : '',
    userDisplayName: typeof data.userDisplayName === 'string' ? data.userDisplayName : '',
    ...(typeof data.userPhotoURL === 'string' && data.userPhotoURL
      ? { userPhotoURL: data.userPhotoURL }
      : {}),
    status: (data.status as InstitutionAccessRequest['status']) || 'PENDING',
    requestedAt: normalizeOptionalTimestampIso(data.requestedAt),
    updatedAt: normalizeOptionalTimestampIso(data.updatedAt),
    ...(typeof data.reviewedByUid === 'string' && data.reviewedByUid
      ? { reviewedByUid: data.reviewedByUid }
      : {}),
    ...(typeof data.reviewedByEmail === 'string' && data.reviewedByEmail
      ? { reviewedByEmail: data.reviewedByEmail }
      : {}),
    ...(data.reviewedAt ? { reviewedAt: normalizeOptionalTimestampIso(data.reviewedAt) } : {}),
    ...(assignedRole ? { assignedRole } : {}),
    ...(assignedDepartments && assignedDepartments.length > 0 ? { assignedDepartments } : {}),
    ...(typeof data.rejectionNote === 'string' && data.rejectionNote.trim()
      ? { rejectionNote: data.rejectionNote.trim() }
      : {})
  };
}

export function buildScopedAccessRequestListResult(
  institutionId: string,
  rawDocuments: Array<{ id: string; data: Record<string, unknown> | undefined }>,
  statusFilter: 'ALL' | AccessRequestStatusFilter,
  instData: Record<string, unknown> | null
): ListInstitutionAccessRequestsResult {
  const normalizedInstitutionId = typeof institutionId === 'string' ? institutionId.trim() : '';
  if (!VALID_INSTITUTION_ID_PATTERN.test(normalizedInstitutionId)) {
    throw new Error('Konteks institusi tidak sah.');
  }

  const counts: AccessRequestCounts = {
    pending: 0,
    approved: 0,
    rejected: 0,
    total: 0
  };

  const allRequests: InstitutionAccessRequest[] = [];
  for (const docItem of rawDocuments) {
    const entry = serializeFirestoreAccessRequest(docItem.data, docItem.id);
    // Defense-in-depth: never include any document whose institutionId does not strictly match.
    if (!entry || entry.institutionId !== normalizedInstitutionId) continue;
    counts.total += 1;
    if (entry.status === 'PENDING') counts.pending += 1;
    else if (entry.status === 'APPROVED') counts.approved += 1;
    else if (entry.status === 'REJECTED') counts.rejected += 1;
    allRequests.push(entry);
  }

  allRequests.sort((a, b) => {
    const aMs = a.requestedAt ? new Date(a.requestedAt).getTime() : 0;
    const bMs = b.requestedAt ? new Date(b.requestedAt).getTime() : 0;
    return bMs - aMs;
  });

  const requests =
    statusFilter !== 'ALL'
      ? allRequests.filter((entry) => entry.status === statusFilter)
      : allRequests;

  const institution: PublicInstitutionSummary = {
    institutionId: normalizedInstitutionId,
    slug:
      typeof instData?.slug === 'string' && instData.slug.trim()
        ? instData.slug.trim()
        : normalizedInstitutionId.toLowerCase(),
    name:
      typeof instData?.name === 'string' && instData.name.trim()
        ? instData.name.trim()
        : normalizedInstitutionId,
    code:
      typeof instData?.code === 'string' && instData.code.trim()
        ? instData.code.trim()
        : normalizedInstitutionId.toUpperCase(),
    status: instData?.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED'
  };

  return { institution, requests, counts };
}

async function listInstitutionAccessRequestsFromFirestore(
  institutionId: string,
  statusFilter: 'ALL' | AccessRequestStatusFilter
): Promise<ListInstitutionAccessRequestsResult> {
  const normalizedInstitutionId = typeof institutionId === 'string' ? institutionId.trim() : '';
  if (!VALID_INSTITUTION_ID_PATTERN.test(normalizedInstitutionId)) {
    throw new Error('Konteks institusi tidak sah.');
  }

  const [reqSnapshot, instSnapshot] = await Promise.all([
    getDocs(
      query(
        collection(db, 'institutionAccessRequests'),
        where('institutionId', '==', normalizedInstitutionId)
      )
    ),
    getDoc(doc(db, 'institutions', normalizedInstitutionId)).catch(() => null)
  ]);

  const rawDocuments = reqSnapshot.docs.map((docSnap) => ({
    id: docSnap.id,
    data: docSnap.data() as Record<string, unknown>
  }));
  const instData =
    instSnapshot && instSnapshot.exists()
      ? (instSnapshot.data() as Record<string, unknown>)
      : null;

  return buildScopedAccessRequestListResult(
    normalizedInstitutionId,
    rawDocuments,
    statusFilter,
    instData
  );
}

export function extractCallableErrorMessage(error: unknown, fallback: string): string {
  const code = getCallableErrorCode(error);
  const rawMessage =
    error instanceof Error
      ? error.message.trim()
      : typeof error === 'object' && error !== null && 'message' in error && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message.trim()
      : '';

  if (
    !rawMessage ||
    rawMessage.toLowerCase() === 'internal' ||
    code === 'functions/internal'
  ) {
    return fallback;
  }
  return rawMessage;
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
  try {
    const res = await fn({ institutionId, status });
    return res.data;
  } catch (error) {
    if (isCallableTransportFailure(error)) {
      return listInstitutionAccessRequestsFromFirestore(institutionId, status);
    }
    throw error;
  }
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

