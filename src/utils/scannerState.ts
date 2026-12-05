import type { EventItem, EventStatus } from '../types';
import { isEventTargetedToDepartmentManager } from './departmentManager';

export type ScannerUIState =
  | 'UNAUTHORIZED'
  | 'NO_ACTIVE_SESSION'
  | 'SELECT_REQUIRED'
  | 'SESSION_SELECTED';

export interface ScannerEventStatusDisplay {
  status: EventStatus;
  label: 'SCANNING ACTIVE' | 'SCANNING CLOSED' | 'NOT YET ACTIVE';
  description: string;
  tone: 'active' | 'closed' | 'draft';
}

export function getScannerEventStatusDisplay(status: EventStatus): ScannerEventStatusDisplay {
  if (status === 'OPEN') {
    return {
      status,
      label: 'SCANNING ACTIVE',
      description: 'QR scanning enabled. Accepting attendance scans.',
      tone: 'active'
    };
  }

  if (status === 'DRAFT') {
    return {
      status,
      label: 'NOT YET ACTIVE',
      description: 'Session has not been activated yet. QR scanning is unavailable.',
      tone: 'draft'
    };
  }

  return {
    status,
    label: 'SCANNING CLOSED',
    description: 'QR scanning is closed for this session.',
    tone: 'closed'
  };
}

export interface ScannerViewStateResolution {
  uiState: ScannerUIState;
  eligibleOpenEvents: EventItem[];
  authorizedActiveEvent: EventItem | null;
  authorizationError: string | null;
}

export function getEligibleOpenSessions(
  events: EventItem[],
  institutionId?: string | null,
  options?: {
    isDepartmentManager?: boolean;
    managedDepartments?: string[] | null;
  }
): EventItem[] {
  const isDeptManager = Boolean(options?.isDepartmentManager);
  const managedDepartments = options?.managedDepartments || [];
  return events.filter((event) => {
    if (event.status !== 'OPEN') return false;
    if (institutionId && event.institutionId !== institutionId) return false;
    if (isDeptManager && !isEventTargetedToDepartmentManager(managedDepartments, event)) {
      return false;
    }
    return true;
  });
}

export function resolveScannerViewState(params: {
  canScan: boolean;
  isInstitutionActive?: boolean;
  institutionId?: string | null;
  isDepartmentManager?: boolean;
  managedDepartments?: string[] | null;
  events: EventItem[];
  selectedEventId?: string | null;
  activeEvent?: EventItem | null;
}): ScannerViewStateResolution {
  const {
    canScan,
    isInstitutionActive = true,
    institutionId,
    isDepartmentManager = false,
    managedDepartments = null,
    events,
    selectedEventId,
    activeEvent
  } = params;

  if (!canScan) {
    return {
      uiState: 'UNAUTHORIZED',
      eligibleOpenEvents: [],
      authorizedActiveEvent: null,
      authorizationError:
        'Your role does not have permission to scan or record attendance.'
    };
  }

  if (!isInstitutionActive) {
    return {
      uiState: 'UNAUTHORIZED',
      eligibleOpenEvents: [],
      authorizedActiveEvent: null,
      authorizationError:
        'This institution is currently suspended. Attendance scanning is not permitted.'
    };
  }

  const eligibleOpenEvents = getEligibleOpenSessions(events, institutionId, {
    isDepartmentManager,
    managedDepartments
  });
  const cleanSelectedId = typeof selectedEventId === 'string' ? selectedEventId.trim() : '';

  const candidate =
    activeEvent ||
    (cleanSelectedId ? events.find((event) => event.id === cleanSelectedId) || null : null);

  if (candidate) {
    const matchesInstitution = !institutionId || candidate.institutionId === institutionId;
    const isOpenAndEligible =
      candidate.status === 'OPEN' &&
      matchesInstitution &&
      eligibleOpenEvents.some((event) => event.id === candidate.id);

    if (isOpenAndEligible) {
      return {
        uiState: 'SESSION_SELECTED',
        eligibleOpenEvents,
        authorizedActiveEvent: candidate,
        authorizationError: null
      };
    }

    const authorizationError = !matchesInstitution
      ? 'The selected session does not belong to this active institution and has been deselected.'
      : candidate.status !== 'OPEN'
      ? null
      : isDepartmentManager
      ? 'The selected session is outside your managed department scope and has been deselected.'
      : 'You do not have permission to scan for this session.';

    return {
      uiState: eligibleOpenEvents.length === 0 ? 'NO_ACTIVE_SESSION' : 'SELECT_REQUIRED',
      eligibleOpenEvents,
      authorizedActiveEvent: null,
      authorizationError
    };
  }

  if (cleanSelectedId) {
    return {
      uiState: eligibleOpenEvents.length === 0 ? 'NO_ACTIVE_SESSION' : 'SELECT_REQUIRED',
      eligibleOpenEvents,
      authorizedActiveEvent: null,
      authorizationError:
        'The selected session is invalid or no longer available for this institution.'
    };
  }

  return {
    uiState: eligibleOpenEvents.length === 0 ? 'NO_ACTIVE_SESSION' : 'SELECT_REQUIRED',
    eligibleOpenEvents,
    authorizedActiveEvent: null,
    authorizationError: null
  };
}
