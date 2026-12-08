import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { ShieldAlert, Loader2 } from 'lucide-react';
import {
  ActiveTab,
  EventCategory,
  EventItem,
  Staff,
  SessionParticipantSnapshotItem,
  AttendanceRecord,
  AttendanceRemarkRecord,
  ScanResult,
  ScanMethod
} from './types';
import { useAuth } from './contexts/AuthContext';
import { useInstitution } from './contexts/InstitutionContext';
import { attendanceEngine, OperationalSubscriptionScope } from './services/attendanceEngine';

import { LoginView } from './components/LoginView';
import { PendingAccessView } from './components/PendingAccessView';
import { LegacyViewerNoticeView } from './components/LegacyViewerNoticeView';
import { InstitutionAccessEntryView } from './components/InstitutionAccessEntryView';
import { parseInstitutionPath, ParsedInstitutionPath } from './utils/institutionSlug';
import { resolveInstitutionTimezone } from './utils/eventDate';
import { Header } from './components/Header';
import { SidebarNav } from './components/SidebarNav';
import { DashboardView } from './components/DashboardView';
import { ScannerView } from './components/ScannerView';
import { EventManagementView } from './components/EventManagementView';
import { StaffDirectoryView } from './components/StaffDirectoryView';
import { ReportsView } from './components/ReportsView';
import { ConceptGuideView } from './components/ConceptGuideView';
import { InstitutionSettingsView } from './components/InstitutionSettingsView';
import { PlatformAdminView } from './components/PlatformAdminView';
import { CSVImportModal } from './components/CSVImportModal';
import { canActorActivateSession, canActorManageSession } from './utils/departmentManager';
import {
  extractRequestedTabFromLocation,
  getDefaultTabForRole,
  isTabAuthorized,
  resolveAuthorizedTab,
  type RoleNavigationContext
} from './utils/roleNavigation';

export default function App() {
  const {
    user,
    authReady,
    isPlatformOwner,
    memberships,
    membershipsLoaded,
    signOutUser
  } = useAuth();

  const {
    activeInstitutionId,
    activeInstitution,
    activeSettings,
    effectiveRole,
    isInstitutionAdmin,
    isDepartmentManager,
    managedDepartments,
    isOperator,
    isOperatorOnly,
    isLegacyViewer,
    isInstitutionSuspended,
    canViewOperationalData,
    allInstitutions,
    institutionReady,
    selectInstitution
  } = useInstitution();

  const [activeTab, setActiveTab] = useState<ActiveTab>(() =>
    typeof window !== 'undefined'
      ? extractRequestedTabFromLocation(window.location) || 'dashboard'
      : 'dashboard'
  );
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [pendingOpenEventSelection, setPendingOpenEventSelection] = useState<{
    eventId: string;
    institutionId: string;
  } | null>(null);
  const [recentlyClosedEventId, setRecentlyClosedEventId] = useState<string | null>(null);
  const [eventsSyncError, setEventsSyncError] = useState<{
    code: string | null;
    message: string;
    indexUrl: string | null;
  } | null>(null);
  const [reportContext, setReportContext] = useState<{ eventId: string; nonce: number } | null>(null);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [attendanceRemarks, setAttendanceRemarks] = useState<AttendanceRemarkRecord[]>([]);
  const [sessionParticipants, setSessionParticipants] = useState<SessionParticipantSnapshotItem[]>([]);
  const [peerSessionAttendanceRecords, setPeerSessionAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [isRefreshingSessionAttendance, setIsRefreshingSessionAttendance] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isCSVModalOpen, setIsCSVModalOpen] = useState<boolean>(false);
  const [entryPath, setEntryPath] = useState<ParsedInstitutionPath>(() =>
    typeof window !== 'undefined'
      ? parseInstitutionPath(window.location.pathname)
      : { hasSlugAttempt: false, slug: null, invalidSlugInput: null }
  );
  const [slugGateDismissed, setSlugGateDismissed] = useState<boolean>(false);

  const slugGateActive = entryPath.hasSlugAttempt && !slugGateDismissed;

  const navContext: RoleNavigationContext = useMemo(
    () => ({
      isPlatformOwner,
      hasActiveInstitution: Boolean(activeInstitutionId),
      isInstitutionActive: activeInstitution?.status === 'ACTIVE',
      isInstitutionAdmin,
      isDepartmentManager,
      isOperator,
      isOperatorOnly,
      isLegacyViewer,
      canViewOperationalData
    }),
    [
      isPlatformOwner,
      activeInstitutionId,
      activeInstitution?.status,
      isInstitutionAdmin,
      isDepartmentManager,
      isOperator,
      isOperatorOnly,
      isLegacyViewer,
      canViewOperationalData
    ]
  );

  const handleTabChange = (requestedTab: ActiveTab) => {
    setActiveTab(resolveAuthorizedTab(requestedTab, navContext));
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleLocationChange = () => {
      setEntryPath(parseInstitutionPath(window.location.pathname));
      setSlugGateDismissed(false);
      const requestedTab = extractRequestedTabFromLocation(window.location);
      if (requestedTab) {
        setActiveTab(requestedTab);
      }
    };
    window.addEventListener('popstate', handleLocationChange);
    window.addEventListener('hashchange', handleLocationChange);
    return () => {
      window.removeEventListener('popstate', handleLocationChange);
      window.removeEventListener('hashchange', handleLocationChange);
    };
  }, []);

  // Merge institutions available to user for Header Switcher
  const institutionOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string; slug: string }>();
    memberships.forEach((m) => {
      map.set(m.institutionId, {
        id: m.institutionId,
        name: m.institutionName,
        code: m.institutionCode,
        slug: m.institutionId
      });
    });
    allInstitutions.forEach((inst) => {
      map.set(inst.id, {
        id: inst.id,
        name: inst.name,
        code: inst.code,
        slug: inst.slug || inst.id
      });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [memberships, allInstitutions]);

  const managedDepartmentsKey = managedDepartments.join('\u0000');

  // Role- and tenant-scoped real-time Firestore subscriptions (satisfies Firestore Rules)
  useEffect(() => {
    if (
      slugGateActive ||
      !user ||
      !activeInstitutionId ||
      activeInstitution?.id !== activeInstitutionId ||
      activeInstitution?.status !== 'ACTIVE' ||
      !isOperator ||
      isLegacyViewer ||
      !effectiveRole ||
      effectiveRole === 'VIEWER'
    ) {
      setStaffList([]);
      setEvents([]);
      setEventsSyncError(null);
      setAttendanceRecords([]);
      setAttendanceRemarks([]);
      setSelectedEventId(null);
      setRecentlyClosedEventId(null);
      setReportContext(null);
      setIsCSVModalOpen(false);
      return;
    }

    const scope: OperationalSubscriptionScope = {
      role: effectiveRole,
      managedDepartments,
      actorUid: user.uid
    };

    setStaffList([]);
    setEvents([]);
    setEventsSyncError(null);
    setAttendanceRecords([]);
    setAttendanceRemarks([]);
    const unsubStaff = canViewOperationalData
      ? attendanceEngine.subscribeStaff(activeInstitutionId, setStaffList, undefined, scope)
      : () => {};
    const unsubEvents = attendanceEngine.subscribeEvents(
      activeInstitutionId,
      (nextEvents) => {
        setEventsSyncError(null);
        setEvents(nextEvents);
      },
      (err) => {
        const rawCode =
          typeof err === 'object' && err !== null && 'code' in err && typeof (err as { code?: unknown }).code === 'string'
            ? (err as { code: string }).code
            : null;
        const message = err instanceof Error ? err.message : String(err || 'Failed to sync events.');
        const urlMatch = message.match(/https:\/\/console\.firebase\.google\.com\/[^\s"'<>]+/);
        setEventsSyncError({
          code: rawCode,
          message,
          indexUrl: urlMatch ? urlMatch[0] : null
        });
      },
      scope
    );
    const unsubRecords = attendanceEngine.subscribeAttendanceRecords(
      activeInstitutionId,
      setAttendanceRecords,
      undefined,
      scope
    );
    const unsubRemarks = canViewOperationalData
      ? attendanceEngine.subscribeAttendanceRemarks(
          activeInstitutionId,
          setAttendanceRemarks,
          undefined,
          scope
        )
      : () => {};

    return () => {
      unsubStaff();
      unsubEvents();
      unsubRecords();
      unsubRemarks();
    };
  }, [
    slugGateActive,
    user,
    activeInstitutionId,
    activeInstitution?.id,
    activeInstitution?.status,
    isOperator,
    isLegacyViewer,
    canViewOperationalData,
    effectiveRole,
    managedDepartmentsKey
  ]);

  const activeOpenEventId = useMemo(
    () => events.find((event) => event.id === selectedEventId && event.status === 'OPEN')?.id || null,
    [events, selectedEventId]
  );

  // Open-session-only participant snapshot subscription for live attendance checking on Scanner
  useEffect(() => {
    if (
      slugGateActive ||
      !user ||
      !activeInstitutionId ||
      activeInstitution?.id !== activeInstitutionId ||
      activeInstitution?.status !== 'ACTIVE' ||
      !isOperator ||
      isLegacyViewer ||
      activeTab !== 'scanner' ||
      !activeOpenEventId
    ) {
      setSessionParticipants([]);
      setPeerSessionAttendanceRecords([]);
      return;
    }

    const unsubParticipants = attendanceEngine.subscribeEventParticipantSnapshot(
      activeInstitutionId,
      activeOpenEventId,
      setSessionParticipants
    );

    return () => {
      unsubParticipants();
    };
  }, [
    slugGateActive,
    user,
    activeInstitutionId,
    activeInstitution?.id,
    activeInstitution?.status,
    isOperator,
    isLegacyViewer,
    activeTab,
    activeOpenEventId
  ]);

  const refreshOpenSessionAttendance = useCallback(async () => {
    if (
      !isOperatorOnly ||
      activeTab !== 'scanner' ||
      !activeInstitutionId ||
      !activeOpenEventId ||
      sessionParticipants.length === 0
    ) {
      setPeerSessionAttendanceRecords([]);
      return;
    }

    setIsRefreshingSessionAttendance(true);
    try {
      const fetched = await attendanceEngine.fetchOpenSessionAttendanceForParticipants(
        activeInstitutionId,
        activeOpenEventId,
        sessionParticipants.map((p) => p.staffId)
      );
      setPeerSessionAttendanceRecords(fetched);
    } finally {
      setIsRefreshingSessionAttendance(false);
    }
  }, [
    isOperatorOnly,
    activeTab,
    activeInstitutionId,
    activeOpenEventId,
    sessionParticipants
  ]);

  useEffect(() => {
    if (
      !isOperatorOnly ||
      activeTab !== 'scanner' ||
      !activeInstitutionId ||
      !activeOpenEventId ||
      sessionParticipants.length === 0
    ) {
      setPeerSessionAttendanceRecords([]);
      return;
    }

    void refreshOpenSessionAttendance();
    const intervalId = setInterval(() => {
      void refreshOpenSessionAttendance();
    }, 15000);

    return () => {
      clearInterval(intervalId);
    };
  }, [
    isOperatorOnly,
    activeTab,
    activeInstitutionId,
    activeOpenEventId,
    sessionParticipants.length,
    refreshOpenSessionAttendance
  ]);

  const scannerSessionAttendanceRecords = useMemo(() => {
    if (!activeOpenEventId) return [];
    const byStaffId = new Map<string, AttendanceRecord>();
    peerSessionAttendanceRecords
      .filter((r) => r.eventId === activeOpenEventId)
      .forEach((r) => byStaffId.set(r.staffId, r));
    attendanceRecords
      .filter((r) => r.eventId === activeOpenEventId)
      .forEach((r) => byStaffId.set(r.staffId, r));
    return Array.from(byStaffId.values()).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
  }, [activeOpenEventId, attendanceRecords, peerSessionAttendanceRecords]);

  useEffect(() => {
    setRecentlyClosedEventId(null);
    setReportContext(null);
    if (!activeInstitutionId) {
      setSelectedEventId(null);
      return;
    }
    try {
      setSelectedEventId(localStorage.getItem(`staffattend:selected-session:${activeInstitutionId}`));
    } catch {
      setSelectedEventId(null);
    }
  }, [activeInstitutionId]);

  useEffect(() => {
    if (!selectedEventId || events.length === 0) return;
    if (!events.some((event) => event.id === selectedEventId && event.status === 'OPEN')) {
      setSelectedEventId(null);
      if (activeInstitutionId) {
        try {
          localStorage.removeItem(`staffattend:selected-session:${activeInstitutionId}`);
        } catch {
          // Selection remains cleared in memory when browser storage is unavailable.
        }
      }
    }
  }, [activeInstitutionId, events, selectedEventId]);

  useEffect(() => {
    if (!activeInstitutionId || selectedEventId || events.length === 0) return;

    const openSessions = events.filter((event) =>
      event.status === 'OPEN' && event.institutionId === activeInstitutionId
    );
    if (openSessions.length === 0) return;
    if (openSessions.length > 1 && isOperatorOnly) return;

    const preferredSession =
      openSessions.length === 1
        ? openSessions[0]
        : [...openSessions].sort((a, b) => {
            const aOwned =
              user?.uid &&
              (a.ownerUid === user.uid || a.createdByUid === user.uid || a.openedByUid === user.uid)
                ? 1
                : 0;
            const bOwned =
              user?.uid &&
              (b.ownerUid === user.uid || b.createdByUid === user.uid || b.openedByUid === user.uid)
                ? 1
                : 0;
            if (aOwned !== bOwned) return bOwned - aOwned;
            const aTime = new Date(a.openedAt || a.createdAt || 0).getTime();
            const bTime = new Date(b.openedAt || b.createdAt || 0).getTime();
            return bTime - aTime;
          })[0];

    setSelectedEventId(preferredSession.id);
    try {
      localStorage.setItem(
        `staffattend:selected-session:${activeInstitutionId}`,
        preferredSession.id
      );
    } catch {
      // Selection remains active in memory when browser storage is unavailable.
    }
  }, [activeInstitutionId, events, selectedEventId, isOperatorOnly, user?.uid]);

  useEffect(() => {
    if (!pendingOpenEventSelection) return;
    if (pendingOpenEventSelection.institutionId !== activeInstitutionId) {
      setPendingOpenEventSelection(null);
      return;
    }
    if (!events.some((event) => event.id === pendingOpenEventSelection.eventId && event.status === 'OPEN')) {
      return;
    }

    setSelectedEventId(pendingOpenEventSelection.eventId);
    try {
      localStorage.setItem(
        `staffattend:selected-session:${pendingOpenEventSelection.institutionId}`,
        pendingOpenEventSelection.eventId
      );
    } catch {
      // Keep the reopened event selected in memory when browser storage is unavailable.
    }
    setPendingOpenEventSelection(null);
  }, [activeInstitutionId, events, pendingOpenEventSelection]);

  // Route guard when role, institution context, or manual URL tab changes
  useEffect(() => {
    if (!authReady || !membershipsLoaded || !institutionReady) return;
    if (isLegacyViewer) return;

    const authorizedTab = resolveAuthorizedTab(activeTab, navContext);
    if (authorizedTab !== activeTab) {
      setActiveTab(authorizedTab);
    }

    // Strip unauthorized manual URL ?tab= or #tab attempts so direct URL entry cannot linger
    if (typeof window !== 'undefined' && !slugGateActive) {
      const requestedFromUrl = extractRequestedTabFromLocation(window.location);
      if (requestedFromUrl && !isTabAuthorized(requestedFromUrl, navContext)) {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('tab');
        cleanUrl.hash = '';
        window.history.replaceState({}, '', `${cleanUrl.pathname}${cleanUrl.search}`);
      }
    }
  }, [
    authReady,
    membershipsLoaded,
    institutionReady,
    activeTab,
    navContext,
    isLegacyViewer,
    slugGateActive
  ]);

  // Silently pre-warm the unified session lifecycle container so open/close clicks stay responsive
  useEffect(() => {
    if (!authReady || !membershipsLoaded || !institutionReady || !activeInstitutionId || !user) return;
    if (!isInstitutionAdmin && !isDepartmentManager) return;
    if (activeTab !== 'events' && activeTab !== 'reports' && activeTab !== 'dashboard') return;
    attendanceEngine.warmupSessionLifecycle();
  }, [
    authReady,
    membershipsLoaded,
    institutionReady,
    activeInstitutionId,
    user,
    isInstitutionAdmin,
    isDepartmentManager,
    activeTab
  ]);

  // Auth / Tenant Initialization Gate
  if (!authReady || !membershipsLoaded || !institutionReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col items-center justify-center p-6 space-y-3">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <p className="text-xs text-slate-400">Connecting to StaffAttend Cloud...</p>
      </div>
    );
  }

  // Institution Slug Access Entry Route (e.g. staffattend.syncrozz.com/kpmbp)
  if (slugGateActive) {
    return (
      <InstitutionAccessEntryView
        requestedSlug={entryPath.slug || entryPath.invalidSlugInput || ''}
        validSlug={entryPath.slug}
        hasOtherWorkspace={Boolean(user && (isPlatformOwner || memberships.length > 0))}
        onEnterInstitution={(institutionId) => {
          selectInstitution(institutionId);
          setActiveTab(getDefaultTabForRole(navContext));
          setSlugGateDismissed(true);
        }}
        onReturnHome={() => {
          if (typeof window !== 'undefined' && window.location.pathname !== '/') {
            window.history.pushState({}, '', '/');
          }
          setEntryPath({ hasSlugAttempt: false, slug: null, invalidSlugInput: null });
          setSlugGateDismissed(true);
        }}
      />
    );
  }

  // Require verified Google Sign-In
  if (!user) {
    return <LoginView />;
  }

  // Non-Platform-Owners without any active institution membership see Pending Access screen
  if (!isPlatformOwner && !activeInstitutionId) {
    return <PendingAccessView />;
  }

  // Legacy VIEWER accounts are deprecated and denied operational workspace access
  if (isLegacyViewer) {
    const activeSummary = memberships.find((m) => m.institutionId === activeInstitutionId);
    const otherOperationalInstitutions = memberships.filter(
      (m) => m.status === 'ACTIVE' && m.role !== 'VIEWER' && m.institutionId !== activeInstitutionId
    );
    return (
      <LegacyViewerNoticeView
        userEmail={user.email || ''}
        institutionName={activeSummary?.institutionName || activeInstitution?.name || activeInstitutionId || ''}
        institutionCode={activeSummary?.institutionCode || activeInstitution?.code}
        otherOperationalInstitutions={otherOperationalInstitutions}
        onSelectInstitution={(institutionId) => {
          selectInstitution(institutionId);
        }}
        onSignOut={() => {
          void signOutUser();
        }}
      />
    );
  }

  // Suspended institutions immediately block operational workspace access for non-Platform-Owners
  if (!isPlatformOwner && isInstitutionSuspended && activeInstitutionId) {
    const otherActiveInstitutions = memberships.filter(
      (m) => m.status === 'ACTIVE' && m.role !== 'VIEWER' && m.institutionId !== activeInstitutionId
    );
    return (
      <div
        id="institution-suspended-notice"
        className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6"
      >
        <div className="max-w-lg w-full bg-slate-900 border border-amber-500/40 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shrink-0">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-white">Institution Inactive / Suspended</h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                Operational access for{' '}
                <strong className="text-white">
                  {activeInstitution?.name || activeInstitutionId}
                  {activeInstitution?.code ? ` (${activeInstitution.code})` : ''}
                </strong>{' '}
                is temporarily suspended. Attendance scanning, Staff Directory, and Attendance Reports are unavailable until the institution is reactivated by a Platform Owner.
              </p>
            </div>
          </div>

          {otherActiveInstitutions.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-800">
              <p className="text-xs font-semibold text-slate-300">Switch to another active institution:</p>
              <div className="flex flex-wrap gap-2">
                {otherActiveInstitutions.map((m) => (
                  <button
                    key={m.institutionId}
                    type="button"
                    onClick={() => selectInstitution(m.institutionId)}
                    className="px-3 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    {m.institutionName} ({m.institutionCode})
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between pt-3 border-t border-slate-800">
            <span className="text-[11px] text-slate-400 truncate">{user.email}</span>
            <button
              id="suspended-institution-signout-btn"
              type="button"
              onClick={() => {
                void signOutUser();
              }}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const openSessions = events.filter(
    (event) => event.status === 'OPEN' && (!activeInstitutionId || event.institutionId === activeInstitutionId)
  );
  const activeEvent = events.find((event) => event.id === selectedEventId && event.status === 'OPEN') || null;

  const handleSelectEvent = (eventId: string | null) => {
    const nextEventId = eventId && events.some((event) => event.id === eventId && event.status === 'OPEN')
      ? eventId
      : null;
    setSelectedEventId(nextEventId);
    if (activeInstitutionId) {
      try {
        const storageKey = `staffattend:selected-session:${activeInstitutionId}`;
        if (nextEventId) localStorage.setItem(storageKey, nextEventId);
        else localStorage.removeItem(storageKey);
      } catch {
        // Keep the explicit selection in memory for the current page session.
      }
    }
  };

  const canManageSessionEvent = (eventId: string): boolean => {
    if (isInstitutionAdmin) return true;
    if (!isDepartmentManager) return false;
    const targetEvent = events.find((ev) => ev.id === eventId);
    if (!targetEvent) return false;
    return canActorManageSession({
      role: 'DEPARTMENT_MANAGER',
      actorUid: user.uid,
      managedDepartments,
      event: targetEvent
    });
  };

  const canCloseCurrentActiveEvent = activeEvent
    ? canManageSessionEvent(activeEvent.id)
    : false;

  const handleSetEventStatus = async (
    eventId: string,
    newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED',
    closingRemark: string | undefined = undefined
  ): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.setEventStatus(activeInstitutionId, eventId, newStatus, closingRemark);
    if (newStatus === 'CLOSED') {
      if (selectedEventId === eventId) handleSelectEvent(null);
      setRecentlyClosedEventId(eventId);
    }
    if (newStatus === 'OPEN') {
      setPendingOpenEventSelection({ eventId, institutionId: activeInstitutionId });
      if (recentlyClosedEventId === eventId) setRecentlyClosedEventId(null);
    }
    if (newStatus === 'ARCHIVED' && recentlyClosedEventId === eventId) {
      setRecentlyClosedEventId(null);
    }
  };

  const handleOpenEventReport = (eventId: string) => {
    setReportContext({ eventId, nonce: Date.now() });
    setRecentlyClosedEventId(null);
    setActiveTab('reports');
  };

  const handleCreateEvent = async (
    newEventData: { name: string; category?: EventCategory; targetDepartments: string[] | null }
  ): Promise<void> => {
    if (!activeInstitutionId || (!isInstitutionAdmin && (!isDepartmentManager || managedDepartments.length === 0))) {
      return;
    }
    await attendanceEngine.createEvent(activeInstitutionId, newEventData);
  };

  const handleCreateAndActivateEvent = async (
    newEventData: { name: string; category?: EventCategory; targetDepartments: string[] | null }
  ): Promise<void> => {
    if (!activeInstitutionId || (!isInstitutionAdmin && (!isDepartmentManager || managedDepartments.length === 0))) {
      return;
    }
    const newEventId = await attendanceEngine.startNewSession(activeInstitutionId, newEventData);
    setPendingOpenEventSelection({ eventId: newEventId, institutionId: activeInstitutionId });
    setRecentlyClosedEventId(null);
  };

  const handleActivateEvent = async (eventId: string): Promise<void> => {
    const targetEvent = events.find((event) => event.id === eventId);
    if (
      !activeInstitutionId ||
      !targetEvent ||
      !canActorActivateSession({
        role: isInstitutionAdmin ? 'INSTITUTION_ADMIN' : isDepartmentManager ? 'DEPARTMENT_MANAGER' : null,
        managedDepartments,
        event: targetEvent
      })
    ) return;
    await attendanceEngine.activateEvent(activeInstitutionId, eventId);
    setPendingOpenEventSelection({ eventId, institutionId: activeInstitutionId });
    if (recentlyClosedEventId === eventId) setRecentlyClosedEventId(null);
  };

  const handleStartNewSessionForActivity = async (sourceEvent: EventItem): Promise<void> => {
    if (!activeInstitutionId || (!isInstitutionAdmin && (!isDepartmentManager || managedDepartments.length === 0))) {
      return;
    }
    const newEventId = await attendanceEngine.startNewSession(activeInstitutionId, {
      name: sourceEvent.name,
      ...(sourceEvent.category ? { category: sourceEvent.category } : {}),
      targetDepartments: sourceEvent.targetDepartments ?? null
    });
    setPendingOpenEventSelection({ eventId: newEventId, institutionId: activeInstitutionId });
    setRecentlyClosedEventId(null);
  };

  const handleDeleteEvent = async (eventId: string): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.deleteEvent(activeInstitutionId, eventId);
    if (selectedEventId === eventId) handleSelectEvent(null);
    if (recentlyClosedEventId === eventId) setRecentlyClosedEventId(null);
    if (reportContext?.eventId === eventId) setReportContext(null);
  };

  const handleRenameEvent = async (eventId: string, name: string): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.renameEvent(activeInstitutionId, eventId, name);
  };

  const handleResumeRenameEvent = async (eventId: string): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.resumeEventRename(activeInstitutionId, eventId);
  };

  const handleProcessScan = async (qrString: string, method: ScanMethod, eventId = activeEvent?.id): Promise<ScanResult> => {
    if (!activeInstitutionId || !isOperator || isLegacyViewer || !effectiveRole || effectiveRole === 'VIEWER') {
      return {
        status: 'PERMISSION_DENIED',
        title: '✕ ACCESS DENIED',
        message: 'Your account does not have an active operational role to record attendance scans for this institution.'
      };
    }

    return attendanceEngine.processScan({
      institutionId: activeInstitutionId,
      qrString,
      method,
      recordedByUid: user.uid,
      activeEventId: eventId,
      qrPrefix: activeSettings?.qrPrefix || 'STAFF',
      actorRole: effectiveRole,
      managedDepartments
    });
  };

  const handleQuickSimulateScan = async (staffId: string): Promise<ScanResult> => {
    const prefix = activeSettings?.qrPrefix || 'STAFF';
    return handleProcessScan(`${prefix}|${staffId}`, 'SIMULATOR');
  };

  const handleAddStaff = async (newStaff: Staff): Promise<void> => {
    if (!activeInstitutionId || !isInstitutionAdmin) return;
    await attendanceEngine.upsertStaff(activeInstitutionId, newStaff, user.uid);
  };

  const handleDeleteStaff = async (staffId: string): Promise<void> => {
    if (!activeInstitutionId || !isInstitutionAdmin) return;
    await attendanceEngine.deleteStaff(activeInstitutionId, staffId);
  };

  const handleSyncCSVComplete = async (staffToUpsert: Staff[]): Promise<void> => {
    if (!activeInstitutionId || !isInstitutionAdmin) return;
    await attendanceEngine.syncStaffBatch(activeInstitutionId, staffToUpsert, user.uid);
  };

  const handleClearRecords = async (): Promise<void> => {
    if (!activeInstitutionId || !isInstitutionAdmin) return;
    if (window.confirm('Clear all attendance scan records for this institution?')) {
      await attendanceEngine.clearAttendanceRecords(activeInstitutionId);
    }
  };

  const resolvedInstitutionTimezone = resolveInstitutionTimezone({
    institution: activeInstitution,
    settingsTimezone: activeSettings?.timezone
  });

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans antialiased selection:bg-indigo-500 selection:text-white">
      <Header
        activeEvent={activeEvent}
        openSessionsCount={openSessions.length}
        soundEnabled={soundEnabled}
        userEmail={user.email || ''}
        isPlatformOwner={isPlatformOwner}
        effectiveRole={effectiveRole}
        isInstitutionAdmin={isInstitutionAdmin}
        canCloseActiveEvent={canCloseCurrentActiveEvent}
        activeInstitutionId={activeInstitutionId}
        institutions={institutionOptions}
        canScan={isOperator && Boolean(activeInstitutionId)}
        canManageEvents={isTabAuthorized('events', navContext)}
        onSelectInstitution={(id) => {
          selectInstitution(id);
          handleTabChange(getDefaultTabForRole(navContext));
          const selected = institutionOptions.find((inst) => inst.id === id);
          if (selected) {
            window.history.replaceState({}, '', `/${(selected.slug || selected.code || selected.id).toLowerCase()}`);
          }
        }}
        onToggleSound={(enabled) => setSoundEnabled(enabled)}
        onOpenScanner={() => {
          if (isOperator) handleTabChange('scanner');
        }}
        onOpenEvents={() => {
          if (isTabAuthorized('events', navContext)) handleTabChange('events');
        }}
        onCloseActiveEvent={(eventId, closingRemark) => handleSetEventStatus(eventId, 'CLOSED', closingRemark)}
        onSignOut={() => {
          void signOutUser();
        }}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto flex flex-col md:flex-row">
        <SidebarNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
          activeEventName={activeEvent?.name}
          todayCount={attendanceRecords.length}
          staffCount={staffList.length}
          canScan={isOperator}
          canManageInstitution={isInstitutionAdmin || isPlatformOwner}
          canViewOperationalConsole={canViewOperationalData}
          isPlatformOwner={isPlatformOwner}
          hasActiveInstitution={Boolean(activeInstitutionId)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {eventsSyncError && (
            <div
              id="events-sync-error-banner"
              role="alert"
              className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200 flex items-start justify-between gap-3"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-white">Event Sync Error</span>
                  {eventsSyncError.code && (
                    <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 font-mono text-[10px] text-rose-200">
                      {eventsSyncError.code}
                    </span>
                  )}
                </div>
                {(eventsSyncError.code === 'failed-precondition' ||
                  eventsSyncError.message.toLowerCase().includes('requires an index')) && (
                  <p className="text-rose-100 leading-relaxed">
                    Query event jabatan memerlukan composite index Firestore (<code className="font-mono">institutionId + targetDepartments</code>). Sila klik butang di bawah untuk cipta indeks di Firebase Console atau jalankan <code className="font-mono">firebase deploy --only firestore:indexes</code>.
                  </p>
                )}
                {eventsSyncError.code === 'permission-denied' && (
                  <p className="text-rose-100 leading-relaxed">
                    Akses senarai event disekat oleh Firestore Security Rules. Pastikan <code className="font-mono">firestore.rules</code> terkini telah dideploy dan akaun mempunyai <code className="font-mono">managedDepartments</code> yang sah.
                  </p>
                )}
                <p className="leading-relaxed break-words text-rose-200/90">{eventsSyncError.message}</p>
                {eventsSyncError.indexUrl && (
                  <div className="pt-1">
                    <a
                      href={eventsSyncError.indexUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-semibold transition-colors"
                    >
                      Buka Link Cipta Indeks Firestore
                    </a>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setEventsSyncError(null)}
                className="text-rose-300 hover:text-white font-semibold shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'platform' && isPlatformOwner && (
            <PlatformAdminView onEnterInstitutionDashboard={() => handleTabChange('dashboard')} />
          )}

          {activeTab === 'institution' && (isInstitutionAdmin || isPlatformOwner) && (
            <InstitutionSettingsView staffList={staffList} />
          )}

          {activeTab === 'concept' && <ConceptGuideView />}

          {isPlatformOwner && activeInstitutionId && !isOperator && !isLegacyViewer && activeTab !== 'platform' && activeTab !== 'institution' && activeTab !== 'concept' && (
            <div className="bg-amber-950/40 border border-amber-500/40 rounded-2xl p-6 text-xs text-amber-200 flex items-start space-x-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-sm text-white">Operational Membership Required for This Institution</div>
                <p className="leading-relaxed">
                  You are viewing <strong>{activeInstitution?.name || activeInstitutionId}</strong> as a Platform Owner, but your UID has not been added to this institution&apos;s member list yet. Open <strong>Institution Settings</strong> or <strong>Platform Admin</strong> to assign the <code className="font-mono">INSTITUTION_ADMIN</code> role before accessing staff and attendance data.
                </p>
              </div>
            </div>
          )}

          {activeInstitutionId && canViewOperationalData && activeTab === 'dashboard' && (
            <DashboardView
              activeEvent={activeEvent}
              events={events}
              recentlyClosedEventId={recentlyClosedEventId}
              staffList={staffList}
              attendanceRecords={attendanceRecords}
              institutionTimezone={resolvedInstitutionTimezone}
              isInstitutionAdmin={isInstitutionAdmin}
              canCloseActiveEvent={canCloseCurrentActiveEvent}
              canScan={isOperator}
              onOpenScanner={() => setActiveTab('scanner')}
              onGoToEvents={() => setActiveTab('events')}
              onGoToStaff={() => setActiveTab('staff')}
              onOpenEventReport={handleOpenEventReport}
              onDismissRecentlyClosed={() => setRecentlyClosedEventId(null)}
              onCloseActiveEvent={(id) => {
                void handleSetEventStatus(id, 'CLOSED');
              }}
              onQuickSimulateScan={handleQuickSimulateScan}
            />
          )}

          {activeInstitutionId && isOperator && activeTab === 'scanner' && (
            <ScannerView
              activeEvent={activeEvent}
              staffList={staffList}
              sessionParticipants={sessionParticipants}
              sessionAttendanceRecords={scannerSessionAttendanceRecords}
              isRefreshingSessionAttendance={isRefreshingSessionAttendance}
              onRefreshSessionAttendance={
                isOperatorOnly && activeOpenEventId
                  ? () => {
                      void refreshOpenSessionAttendance();
                    }
                  : undefined
              }
              isInstitutionAdmin={isInstitutionAdmin}
              isDepartmentManager={isDepartmentManager}
              managedDepartments={managedDepartments}
              institutionId={activeInstitutionId}
              isInstitutionActive={activeInstitution?.status === 'ACTIVE'}
              canScan={isOperator}
              allowManualOverride={activeSettings?.allowManualOverride ?? true}
              qrPrefix={activeSettings?.qrPrefix || 'STAFF'}
              events={events}
              selectedEventId={activeEvent?.id || ''}
              onSelectEvent={handleSelectEvent}
              onProcessScan={handleProcessScan}
              onGoToEvents={() => setActiveTab('events')}
              onGoToDashboard={canViewOperationalData ? () => setActiveTab('dashboard') : undefined}
              soundEnabled={soundEnabled}
              onToggleSound={(enabled) => setSoundEnabled(enabled)}
            />
          )}

          {activeInstitutionId && canViewOperationalData && activeTab === 'events' && (
            <EventManagementView
              events={events}
              attendanceRecords={attendanceRecords}
              staffList={staffList}
              institutionTimezone={resolvedInstitutionTimezone}
              recentlyClosedEventId={recentlyClosedEventId}
              isInstitutionAdmin={isInstitutionAdmin}
              isDepartmentManager={isDepartmentManager}
              managedDepartments={managedDepartments}
              currentUserUid={user.uid}
              canScan={isOperator}
              onSetEventStatus={handleSetEventStatus}
              onActivateEvent={handleActivateEvent}
              onStartNewSessionForActivity={handleStartNewSessionForActivity}
              onCreateEvent={handleCreateEvent}
              onCreateAndActivateEvent={handleCreateAndActivateEvent}
              onDeleteEvent={handleDeleteEvent}
              onRenameEvent={handleRenameEvent}
              onResumeRenameEvent={handleResumeRenameEvent}
              onOpenEventReport={handleOpenEventReport}
              onOpenScanner={(eventId) => {
                if (!isOperator) return;
                handleSelectEvent(eventId);
                handleTabChange('scanner');
              }}
              onDismissRecentlyClosed={() => setRecentlyClosedEventId(null)}
            />
          )}

          {activeInstitutionId && canViewOperationalData && activeTab === 'staff' && (
            <StaffDirectoryView
              staffList={staffList}
              institutionId={activeInstitutionId}
              isInstitutionAdmin={isInstitutionAdmin}
              isDepartmentManager={isDepartmentManager}
              managedDepartments={managedDepartments}
              canScan={isOperator}
              qrPrefix={activeSettings?.qrPrefix || 'STAFF'}
              onAddStaff={handleAddStaff}
              onDeleteStaff={handleDeleteStaff}
              onSimulateScan={handleQuickSimulateScan}
              onOpenCSVImport={() => setIsCSVModalOpen(true)}
            />
          )}

          {activeInstitutionId && canViewOperationalData && activeTab === 'reports' && (
            <ReportsView
              attendanceRecords={attendanceRecords}
              attendanceRemarks={attendanceRemarks}
              events={events}
              staffList={staffList}
              isInstitutionAdmin={isInstitutionAdmin}
              isDepartmentManager={isDepartmentManager}
              managedDepartments={managedDepartments}
              institutionId={activeInstitutionId}
              institutionName={activeInstitution?.name}
              institutionTimezone={resolvedInstitutionTimezone}
              contextualReportRequest={reportContext}
              onClearContextualReport={() => setReportContext(null)}
              onGoToEvents={() => handleTabChange('events')}
              onStartNewSessionForActivity={handleStartNewSessionForActivity}
              onDeleteEvent={handleDeleteEvent}
              onUpdateAttendanceRemark={(eventId, staffId, remark) =>
                attendanceEngine.updateAttendanceRemark(activeInstitutionId, eventId, staffId, remark)
              }
              onManageAttendanceRecord={(params) =>
                attendanceEngine.manageAttendanceRecord(activeInstitutionId, params)
              }
              onLoadAttendanceAuditHistory={(eventId, staffId) =>
                attendanceEngine.getAttendanceRecordAuditHistory(activeInstitutionId, eventId, staffId)
              }
              onClearRecords={handleClearRecords}
            />
          )}
        </main>
      </div>

      {activeInstitutionId && isInstitutionAdmin && (
        <CSVImportModal
          isOpen={isCSVModalOpen}
          onClose={() => setIsCSVModalOpen(false)}
          institutionId={activeInstitutionId}
          institutionSlug={activeInstitution?.slug}
          currentStaffList={staffList}
          onSyncComplete={handleSyncCSVComplete}
        />
      )}
    </div>
  );
}
