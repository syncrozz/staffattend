import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from './firebase';
import { extractCallableErrorMessage } from './accessRequestService';
import type {
  AttendanceReportScope,
  AuthorizedAttendanceReportPayload
} from '../types';

const functions = getFunctions(app, 'asia-southeast1');

export interface FetchAuthorizedAttendanceReportInput {
  institutionId: string;
  reportScope: AttendanceReportScope;
  department?: string;
  eventId?: string;
  startDate?: string | null;
  endDate?: string | null;
}

export async function fetchAuthorizedAttendanceReport(
  input: FetchAuthorizedAttendanceReportInput
): Promise<AuthorizedAttendanceReportPayload> {
  const callable = httpsCallable<
    FetchAuthorizedAttendanceReportInput,
    AuthorizedAttendanceReportPayload
  >(functions, 'getAuthorizedAttendanceReport');

  try {
    const response = await callable({
      institutionId: input.institutionId,
      reportScope: input.reportScope,
      department: input.department || 'ALL',
      eventId: input.eventId || 'ALL',
      startDate: input.startDate || null,
      endDate: input.endDate || null
    });
    return response.data;
  } catch (error) {
    throw new Error(
      extractCallableErrorMessage(
        error,
        'Gagal mendapatkan data laporan yang dibenarkan daripada pelayan.'
      )
    );
  }
}
