import React, { useState, useEffect, useMemo } from 'react';
import { ShieldAlert, Loader2 } from 'lucide-react';
import {
  ActiveTab,
  EventItem,
  Staff,
  AttendanceRecord,
  ScanResult,
  ScanMethod
} from './types';
import { useAuth } from './contexts/AuthContext';
import { useInstitution } from './contexts/InstitutionContext';
import { attendanceEngine } from './services/attendanceEngine';

import { LoginView } from './components/LoginView';
import { PendingAccessView } from './components/PendingAccessView';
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
import { canActorManageSession } from './utils/departmentManager';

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
    isViewer,
    allInstitutions,
    institutionReady,
    selectInstitution
  } = useInstitution();

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [pendingOpenEventSelection, setPendingOpenEventSelection] = useState<{
    eventId: string;
    institutionId: string;
  } | null>(null);
  const [recentlyClosedEventId, setRecentlyClosedEventId] = useState<string | null>(null);
  const [reportContext, setReportContext] = useState<{ eventId: string; nonce: number } | null>(null);
  const [attendanceRecords, setAttendanceRecords] = useState<AttendanceRecord[]>([]);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [isCSVModalOpen, setIsCSVModalOpen] = useState<boolean>(false);
  const [entryPath, setEntryPath] = useState<ParsedInstitutionPath>(() =>
    typeof window !== 'undefined'
      ? parseInstitutionPath(window.location.pathname)
      : { hasSlugAttempt: false, slug: null, invalidSlugInput: null }
  );
  const [slugGateDismissed, setSlugGateDismissed] = useState<boolean>(false);

  const slugGateActive = entryPath.hasSlugAttempt && !slugGateDismissed;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setEntryPath(parseInstitutionPath(window.location.pathname));
      setSlugGateDismissed(false);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Merge institutions available to user for Header Switcher
  const institutionOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; code: string }>();
    memberships.forEach((m) => {
      map.set(m.institutionId, {
        id: m.institutionId,
        name: m.institutionName,
        code: m.institutionCode
      });
    });
    allInstitutions.forEach((inst) => {
      map.set(inst.id, {
        id: inst.id,
        name: inst.name,
        code: inst.code
      });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [memberships, allInstitutions]);

  // Tenant-scoped real-time Firestore subscriptions (only attached when authenticated & active member)
  useEffect(() => {
    if (slugGateActive || !user || !activeInstitutionId || !isViewer) {
      setStaffList([]);
      setEvents([]);
      setAttendanceRecords([]);
      return;
    }

    setStaffList([]);
    setEvents([]);
    setAttendanceRecords([]);
    const unsubStaff = attendanceEngine.subscribeStaff(activeInstitutionId, setStaffList);
    const unsubEvents = attendanceEngine.subscribeEvents(activeInstitutionId, setEvents);
    const unsubRecords = attendanceEngine.subscribeAttendanceRecords(
      activeInstitutionId,
      setAttendanceRecords
    );

    return () => {
      unsubStaff();
      unsubEvents();
      unsubRecords();
    };
  }, [slugGateActive, user, activeInstitutionId, isViewer]);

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

  // Route guard when role or institution context changes
  useEffect(() => {
    if (isPlatformOwner && !activeInstitutionId && activeTab !== 'concept') {
      setActiveTab('platform');
      return;
    }
    if (activeTab === 'scanner' && !isOperator) {
      setActiveTab('dashboard');
    } else if (activeTab === 'institution' && !isInstitutionAdmin && !isPlatformOwner) {
      setActiveTab('dashboard');
    } else if (activeTab === 'platform' && !isPlatformOwner) {
      setActiveTab('dashboard');
    }
  }, [activeTab, activeInstitutionId, isPlatformOwner, isInstitutionAdmin, isOperator]);

  // Auth / Tenant Initialization Gate
  if (!authReady || !membershipsLoaded || !institutionReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-200 flex flex-col items-center justify-center p-6 space-y-3">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <p className="text-xs text-slate-400">Menyambung ke StaffAttend Cloud...</p>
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
          setActiveTab('dashboard');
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
    newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED'
  ): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.setEventStatus(activeInstitutionId, eventId, newStatus);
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
    newEventData: { name: string; targetDepartments: string[] | null }
  ): Promise<void> => {
    if (!activeInstitutionId || (!isInstitutionAdmin && (!isDepartmentManager || managedDepartments.length === 0))) {
      return;
    }
    await attendanceEngine.createEvent(activeInstitutionId, newEventData);
  };

  const handleActivateEvent = async (eventId: string): Promise<void> => {
    if (!activeInstitutionId || !canManageSessionEvent(eventId)) return;
    await attendanceEngine.activateEvent(activeInstitutionId, eventId);
    handleSelectEvent(eventId);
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

  const handleProcessScan = async (qrString: string, method: ScanMethod, eventId = activeEvent?.id): Promise<ScanResult> => {
    if (!activeInstitutionId || !isOperator) {
      return {
        status: 'PERMISSION_DENIED',
        title: '✕ AKSES DITOLAK',
        message: 'Akaun anda tidak mempunyai peranan Operator atau Admin institusi ini.'
      };
    }

    return attendanceEngine.processScan({
      institutionId: activeInstitutionId,
      qrString,
      method,
      recordedByUid: user.uid,
      activeEventId: eventId,
      qrPrefix: activeSettings?.qrPrefix || 'STAFF'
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
    if (window.confirm('Kosongkan semua rekod transaksi imbasan kehadiran bagi institusi ini?')) {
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
        soundEnabled={soundEnabled}
        userEmail={user.email || ''}
        isPlatformOwner={isPlatformOwner}
        effectiveRole={effectiveRole}
        isInstitutionAdmin={isInstitutionAdmin}
        canCloseActiveEvent={canCloseCurrentActiveEvent}
        activeInstitutionId={activeInstitutionId}
        institutions={institutionOptions}
        canScan={isOperator && Boolean(activeInstitutionId)}
        onSelectInstitution={(id) => {
          selectInstitution(id);
          setActiveTab('dashboard');
        }}
        onToggleSound={(enabled) => setSoundEnabled(enabled)}
        onOpenScanner={() => {
          if (isOperator) setActiveTab('scanner');
        }}
        onCloseActiveEvent={(eventId) => handleSetEventStatus(eventId, 'CLOSED')}
        onSignOut={() => {
          void signOutUser();
        }}
      />

      <div className="flex-1 max-w-7xl w-full mx-auto flex flex-col md:flex-row">
        <SidebarNav
          activeTab={activeTab}
          onTabChange={(tab) => setActiveTab(tab)}
          activeEventName={activeEvent?.name}
          todayCount={attendanceRecords.length}
          canScan={isOperator}
          canManageInstitution={isInstitutionAdmin || isPlatformOwner}
          isPlatformOwner={isPlatformOwner}
          hasActiveInstitution={Boolean(activeInstitutionId)}
        />

        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {activeTab === 'platform' && isPlatformOwner && (
            <PlatformAdminView onEnterInstitutionDashboard={() => setActiveTab('dashboard')} />
          )}

          {activeTab === 'institution' && (isInstitutionAdmin || isPlatformOwner) && (
            <InstitutionSettingsView staffList={staffList} />
          )}

          {activeTab === 'concept' && <ConceptGuideView />}

          {activeInstitutionId && !isViewer && activeTab !== 'platform' && activeTab !== 'institution' && activeTab !== 'concept' && (
            <div className="bg-amber-950/40 border border-amber-500/40 rounded-2xl p-6 text-xs text-amber-200 flex items-start space-x-3">
              <ShieldAlert className="w-5 h-5 text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-bold text-sm text-white">Keahlian Operasi Diperlukan untuk Institusi Ini</div>
                <p className="leading-relaxed">
                  Anda sedang melihat institusi <strong>{activeInstitution?.name || activeInstitutionId}</strong> sebagai Platform Owner, namun UID anda belum ditambah ke senarai ahli institusi ini. Buka <strong>Tetapan Institusi</strong> atau <strong>Konsol Platform</strong> untuk melantik peranan <code className="font-mono">INSTITUTION_ADMIN</code> sebelum mengakses data staf dan kehadiran.
                </p>
              </div>
            </div>
          )}

          {activeInstitutionId && isViewer && activeTab === 'dashboard' && (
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
              isInstitutionAdmin={isInstitutionAdmin}
              isDepartmentManager={isDepartmentManager}
              institutionId={activeInstitutionId}
              isInstitutionActive={!activeInstitution || activeInstitution.status === 'ACTIVE'}
              canScan={isOperator}
              allowManualOverride={activeSettings?.allowManualOverride ?? true}
              qrPrefix={activeSettings?.qrPrefix || 'STAFF'}
              events={events}
              selectedEventId={activeEvent?.id || ''}
              onSelectEvent={handleSelectEvent}
              onProcessScan={handleProcessScan}
              onGoToEvents={() => setActiveTab('events')}
              onGoToDashboard={() => setActiveTab('dashboard')}
              soundEnabled={soundEnabled}
              onToggleSound={(enabled) => setSoundEnabled(enabled)}
            />
          )}

          {activeInstitutionId && isViewer && activeTab === 'events' && (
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
              onCreateEvent={handleCreateEvent}
              onDeleteEvent={handleDeleteEvent}
              onRenameEvent={handleRenameEvent}
              onOpenEventReport={handleOpenEventReport}
              onDismissRecentlyClosed={() => setRecentlyClosedEventId(null)}
            />
          )}

          {activeInstitutionId && isViewer && activeTab === 'staff' && (
            <StaffDirectoryView
              staffList={staffList}
              institutionId={activeInstitutionId}
              isInstitutionAdmin={isInstitutionAdmin}
              canScan={isOperator}
              qrPrefix={activeSettings?.qrPrefix || 'STAFF'}
              onAddStaff={handleAddStaff}
              onDeleteStaff={handleDeleteStaff}
              onSimulateScan={handleQuickSimulateScan}
              onOpenCSVImport={() => setIsCSVModalOpen(true)}
            />
          )}

          {activeInstitutionId && isViewer && activeTab === 'reports' && (
            <ReportsView
              attendanceRecords={attendanceRecords}
              events={events}
              staffList={staffList}
              isInstitutionAdmin={isInstitutionAdmin}
              institutionId={activeInstitutionId}
              institutionName={activeInstitution?.name}
              institutionTimezone={resolvedInstitutionTimezone}
              contextualReportRequest={reportContext}
              onClearContextualReport={() => setReportContext(null)}
              onGoToEvents={() => setActiveTab('events')}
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
          currentStaffList={staffList}
          onSyncComplete={handleSyncCSVComplete}
        />
      )}
    </div>
  );
}
