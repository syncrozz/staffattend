import type { EventItem } from '../types';

export type ScannerUIState =
  | 'UNAUTHORIZED'
  | 'NO_ACTIVE_SESSION'
  | 'SELECT_REQUIRED'
  | 'SESSION_SELECTED';

export interface ScannerViewStateResolution {
  uiState: ScannerUIState;
  eligibleOpenEvents: EventItem[];
  authorizedActiveEvent: EventItem | null;
  authorizationError: string | null;
}

export function getEligibleOpenSessions(
  events: EventItem[],
  institutionId?: string | null
): EventItem[] {
  return events.filter(
    (event) =>
      event.status === 'OPEN' &&
      (!institutionId || event.institutionId === institutionId)
  );
}

export function resolveScannerViewState(params: {
  canScan: boolean;
  isInstitutionActive?: boolean;
  institutionId?: string | null;
  events: EventItem[];
  selectedEventId?: string | null;
  activeEvent?: EventItem | null;
}): ScannerViewStateResolution {
  const {
    canScan,
    isInstitutionActive = true,
    institutionId,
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
        'Peranan anda tidak mempunyai kebenaran untuk mengimbas atau merekod kehadiran.'
    };
  }

  if (!isInstitutionActive) {
    return {
      uiState: 'UNAUTHORIZED',
      eligibleOpenEvents: [],
      authorizedActiveEvent: null,
      authorizationError:
        'Institusi ini sedang digantung. Pengimbasan kehadiran tidak dibenarkan.'
    };
  }

  const eligibleOpenEvents = getEligibleOpenSessions(events, institutionId);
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
      ? 'Sesi yang dipilih tidak tergolong dalam institusi aktif ini dan telah dinyahaktifkan.'
      : candidate.status !== 'OPEN'
      ? null
      : 'Anda tidak mempunyai kebenaran untuk mengimbas bagi sesi ini.';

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
        'Sesi yang dipilih tidak sah atau tidak lagi tersedia untuk institusi ini.'
    };
  }

  return {
    uiState: eligibleOpenEvents.length === 0 ? 'NO_ACTIVE_SESSION' : 'SELECT_REQUIRED',
    eligibleOpenEvents,
    authorizedActiveEvent: null,
    authorizationError: null
  };
}
