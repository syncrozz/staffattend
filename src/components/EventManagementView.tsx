import React, { useEffect, useState } from 'react';
import {
  Plus,
  Lock,
  Archive,
  Calendar,
  Search,
  RotateCcw,
  Trash2,
  FileText,
  History,
  MoreHorizontal,
  CheckCircle2,
  Pencil,
  Check,
  X,
  Play,
  QrCode,
  Link2
} from 'lucide-react';
import { EventItem, EventStatus, AttendanceRecord, Staff } from '../types';
import { groupEventsIntoActivityCards, normalizeActivityKey } from '../utils/activityGroups';
import { formatDisplayName } from '../utils/staffUtils';
import { selectAudienceStaff } from '../utils/sessionAudience';
import { formatShortDisplayDate, resolveEventDate } from '../utils/eventDate';
import {
  canActorActivateSession,
  canActorManageSession,
  isDepartmentSelectionAllowedForManager,
  normalizeManagedDepartments
} from '../utils/departmentManager';

interface EventManagementViewProps {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  staffList: Staff[];
  institutionTimezone?: string;
  recentlyClosedEventId?: string | null;
  isInstitutionAdmin: boolean;
  isDepartmentManager?: boolean;
  managedDepartments?: string[];
  currentUserUid?: string;
  canScan: boolean;
  onSetEventStatus: (eventId: string, newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED') => Promise<void>;
  onActivateEvent: (eventId: string) => Promise<void>;
  onStartNewSessionForActivity?: (sourceEvent: EventItem) => Promise<void>;
  onCreateEvent: (newEvent: {
    name: string;
    targetDepartments: string[] | null;
  }) => Promise<void>;
  onCreateAndActivateEvent?: (newEvent: {
    name: string;
    targetDepartments: string[] | null;
  }) => Promise<void>;
  onRenameEvent: (eventId: string, name: string) => Promise<void>;
  onResumeRenameEvent?: (eventId: string) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
  onOpenEventReport: (eventId: string) => void;
  onOpenScanner?: (eventId: string) => void;
  onDismissRecentlyClosed?: () => void;
}

export const EventManagementView: React.FC<EventManagementViewProps> = ({
  events,
  attendanceRecords,
  staffList,
  institutionTimezone,
  recentlyClosedEventId,
  isInstitutionAdmin,
  isDepartmentManager = false,
  managedDepartments = [],
  currentUserUid,
  canScan,
  onSetEventStatus,
  onActivateEvent,
  onStartNewSessionForActivity,
  onCreateEvent,
  onCreateAndActivateEvent,
  onRenameEvent,
  onResumeRenameEvent,
  onDeleteEvent,
  onOpenEventReport,
  onOpenScanner,
  onDismissRecentlyClosed
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | EventStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [selectedDetailEventId, setSelectedDetailEventId] = useState<string | null>(null);
  const [openActionMenuId, setOpenActionMenuId] = useState<string | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [renameInProgressEventId, setRenameInProgressEventId] = useState<string | null>(null);
  const [renameStatus, setRenameStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!openActionMenuId) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-event-card-menu="true"]')) return;
      setOpenActionMenuId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenActionMenuId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openActionMenuId]);

  const normalizedManagedDepartments = normalizeManagedDepartments(managedDepartments);
  const canCreateSessions =
    isInstitutionAdmin || (isDepartmentManager && normalizedManagedDepartments.length > 0);
  const canManageThisEvent = (event: EventItem) =>
    canActorManageSession({
      role: isInstitutionAdmin ? 'INSTITUTION_ADMIN' : isDepartmentManager ? 'DEPARTMENT_MANAGER' : null,
      actorUid: currentUserUid,
      managedDepartments: normalizedManagedDepartments,
      event
    });
  const canActivateThisEvent = (event: EventItem) =>
    canActorActivateSession({
      role: isInstitutionAdmin ? 'INSTITUTION_ADMIN' : isDepartmentManager ? 'DEPARTMENT_MANAGER' : null,
      managedDepartments: normalizedManagedDepartments,
      event
    });

  // New Event Form State
  const [formData, setFormData] = useState({
    name: '',
    targetDepartments: null as string[] | null
  });

  const activeStaff = staffList.filter((staff) => staff.status === 'ACTIVE');
  const availableDepartments = Array.from(
    new Set<string>(activeStaff.map((staff) => staff.department.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  const selectableDepartments = isInstitutionAdmin
    ? availableDepartments
    : normalizedManagedDepartments;
  const targetStaff = selectAudienceStaff(activeStaff, formData.targetDepartments);
  const targetStaffCount = new Set(targetStaff.map((staff) => staff.id)).size;

  const recentlyClosedEvent = recentlyClosedEventId
    ? events.find((ev) => ev.id === recentlyClosedEventId && ev.status === 'CLOSED') || null
    : null;

  const activityCards = groupEventsIntoActivityCards({
    events,
    allEvents: events,
    statusFilter,
    searchTerm,
    timezone: institutionTimezone
  });

  const selectedEventForDetail = selectedDetailEventId
    ? events.find((ev) => ev.id === selectedDetailEventId) || null
    : null;

  const selectedActivityGroup = selectedEventForDetail
    ? groupEventsIntoActivityCards({
        events: events.filter(
          (ev) =>
            normalizeActivityKey(ev.name) === normalizeActivityKey(selectedEventForDetail.name)
        ),
        allEvents: events,
        timezone: institutionTimezone
      })[0] ?? null
    : null;

  const selectedActivitySessions = selectedActivityGroup?.sessions ?? (selectedEventForDetail ? [selectedEventForDetail] : []);
  const selectedActivityHasOpenSession = selectedActivityGroup?.hasOpenSession ?? false;
  const selectedActivityPrimaryId = selectedActivityGroup?.primaryEvent.id ?? selectedEventForDetail?.id ?? null;

  const handleOpenCreateModal = () => {
    if (!canCreateSessions) return;
    setCreateError(null);
    setFormData({
      name: '',
      targetDepartments: isInstitutionAdmin ? null : normalizedManagedDepartments
    });
    setIsCreateModalOpen(true);
  };

  const submitEventCreation = async (activateImmediately: boolean) => {
    if (!canCreateSessions || !formData.name.trim() || isSubmitting) return;
    if (
      !isInstitutionAdmin &&
      !isDepartmentSelectionAllowedForManager(normalizedManagedDepartments, formData.targetDepartments)
    ) {
      setCreateError('Select at least one department under your management.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        name: formData.name.trim(),
        targetDepartments: formData.targetDepartments
      };
      if (activateImmediately && onCreateAndActivateEvent) {
        await onCreateAndActivateEvent(payload);
      } else {
        await onCreateEvent(payload);
      }

      setIsCreateModalOpen(false);
      setFormData({
        name: '',
        targetDepartments: isInstitutionAdmin ? null : normalizedManagedDepartments
      });
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to create event. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitNewEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitEventCreation(false);
  };

  const handleStartNewSession = async (event: EventItem) => {
    if (!canManageThisEvent(event) || !onStartNewSessionForActivity || isSubmitting) return;
    setOpenActionMenuId(null);
    setCreateError(null);
    setIsSubmitting(true);
    try {
      await onStartNewSessionForActivity(event);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to start new session.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleEventStatus = async (
    event: EventItem,
    newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED'
  ) => {
    if (!canManageThisEvent(event) || isSubmitting) return;
    setIsSubmitting(true);
    setOpenActionMenuId(null);
    try {
      await onSetEventStatus(event.id, newStatus);
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to update session status.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteEvent = async (event: EventItem, attendeeCount: number) => {
    if (!canManageThisEvent(event) || event.status === 'ARCHIVED' || isSubmitting) return;
    setOpenActionMenuId(null);
    const attendanceWarning = attendeeCount > 0
      ? ` ${attendeeCount} attendance ${attendeeCount === 1 ? 'record' : 'records'} will also be deleted.`
      : '';
    if (!window.confirm(
      `Permanently delete session "${event.name}"?${attendanceWarning} Any active session will be stopped first. This action cannot be undone.`
    )) return;

    setIsSubmitting(true);
    try {
      await onDeleteEvent(event.id);
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to delete session.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartRename = (event: EventItem) => {
    if (!canManageThisEvent(event) || event.status === 'ARCHIVED' || event.renameRecoveryAvailable || isSubmitting) return;
    setOpenActionMenuId(null);
    setCreateError(null);
    setRenameStatus('Normal rename ready.');
    setEditingEventId(event.id);
    setEditingTitle(event.name);
  };

  const handleResumeRename = async (event: EventItem) => {
    if (!canManageThisEvent(event) || !event.renameRecoveryAvailable || !onResumeRenameEvent || isSubmitting) return;
    setOpenActionMenuId(null);
    setCreateError(null);
    setIsSubmitting(true);
    setRenameInProgressEventId(event.id);
    setRenameStatus('Rename in progress…');
    try {
      await onResumeRenameEvent(event.id);
      setRenameStatus(`Rename completed: ${event.name}`);
    } catch (error) {
      setRenameStatus('Rename recovery did not finish. You can safely resume it again.');
      setCreateError(error instanceof Error ? error.message : 'Failed to resume rename.');
    } finally {
      setRenameInProgressEventId(null);
      setIsSubmitting(false);
    }
  };

  const handleCopyReportLink = async (event: EventItem) => {
    if (!event.reportSlug || !['CLOSED', 'ARCHIVED'].includes(event.status)) return;
    const url = `${window.location.origin}/public-report/${encodeURIComponent(event.reportSlug)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopyFeedback('Public report link copied. Anyone with the link can view this report; share it responsibly.');
    } catch {
      setCopyFeedback('Could not copy the report link. Please try again.');
    }
    window.setTimeout(() => setCopyFeedback(null), 5000);
  };

  const handleCancelRename = () => {
    if (isSubmitting) return;
    setEditingEventId(null);
    setEditingTitle('');
  };

  const handleSubmitRename = async (e: React.FormEvent, event: EventItem) => {
    e.preventDefault();
    if (!canManageThisEvent(event) || isSubmitting) return;
    if (event.renameRecoveryAvailable) return;
    const trimmed = editingTitle.trim();
    if (!trimmed) return;
    if (trimmed === event.name.trim()) {
      setEditingEventId(null);
      setEditingTitle('');
      return;
    }

    setIsSubmitting(true);
    setRenameInProgressEventId(event.id);
    setRenameStatus('Rename in progress…');
    try {
      await onRenameEvent(event.id, trimmed);
      setEditingEventId(null);
      setEditingTitle('');
      setCreateError(null);
      setRenameStatus(`Rename completed: ${trimmed}`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Failed to rename event.');
      setRenameStatus('Rename did not finish. If a pending rename is shown, resume it to continue.');
    } finally {
      setRenameInProgressEventId(null);
      setIsSubmitting(false);
    }
  };

  return (
    <div id="event-management-view" className="space-y-5">
      {copyFeedback && <div role="status" className="rounded-xl border border-indigo-500/30 bg-indigo-950/40 px-4 py-3 text-xs text-indigo-100">{copyFeedback}</div>}
      {renameStatus && <div role="status" className="rounded-xl border border-sky-500/30 bg-sky-950/30 px-4 py-3 text-xs text-sky-100">{renameStatus}</div>}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white">
        <div className="space-y-1">
          <h2 className="text-xl font-bold tracking-tight text-white">
            Events & Sessions
          </h2>
          <p className="text-xs text-slate-400">
            Create events, activate to start QR scanning, close when finished, and open reports right away.
          </p>
        </div>

        {canCreateSessions ? (
          <button
            id="event-create-new-btn"
            type="button"
            onClick={handleOpenCreateModal}
            className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap shrink-0 w-full sm:w-auto"
          >
            <Plus className="w-4 h-4 flex-shrink-0" />
            <span>Add New Event</span>
          </button>
        ) : (
          <div className="inline-flex items-center gap-1.5 bg-slate-800 border border-slate-700 text-slate-300 text-xs px-3 py-2 rounded-xl whitespace-nowrap shrink-0">
            <Lock className="w-3.5 h-3.5 text-amber-400" />
            <span>Read-Only Mode</span>
          </div>
        )}
      </div>

      {/* Contextual Action After Closing Event */}
      {recentlyClosedEvent && (
        <div
          id="event-recently-closed-banner"
          className="bg-emerald-950/50 border border-emerald-500/40 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="text-sm font-bold text-white">
                Event closed: {recentlyClosedEvent.name}
              </div>
              <p className="text-xs text-emerald-200/80 font-mono tabular-nums">
                {formatShortDisplayDate(resolveEventDate(recentlyClosedEvent, institutionTimezone).date)} ·{' '}
                {attendanceRecords.filter((r) => r.eventId === recentlyClosedEvent.id).length} attendance records finalized
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              id="event-closed-view-report-btn"
              type="button"
              onClick={() => onOpenEventReport(recentlyClosedEvent.id)}
              className="bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-4 py-2 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>View Report</span>
            </button>
            {onDismissRecentlyClosed && (
              <button
                type="button"
                onClick={onDismissRecentlyClosed}
                aria-label="Dismiss notice"
                className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {createError && !isCreateModalOpen && (
        <p
          role="alert"
          className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200 flex items-center justify-between gap-3"
        >
          <span>{createError}</span>
          <button
            type="button"
            onClick={() => setCreateError(null)}
            aria-label="Dismiss error message"
            className="text-rose-300 hover:text-white p-0.5 rounded cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </p>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-900/70 px-3 py-2 rounded-xl border border-slate-800">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
          {(['ALL', 'OPEN', 'DRAFT', 'CLOSED', 'ARCHIVED'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {st === 'ALL'
                ? 'All'
                : st === 'OPEN'
                ? 'Active'
                : st === 'DRAFT'
                ? 'Draft'
                : st === 'CLOSED'
                ? 'Closed'
                : 'Archived'}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            placeholder="Search events..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-950 border border-slate-700 text-white text-xs pl-9 pr-3 py-2 rounded-lg focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Events List Grid */}
      {activityCards.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-white">
            {events.length === 0 ? 'No events created yet' : 'No activities found for the current filter.'}
          </p>
          <p className="text-xs text-slate-400">
            {events.length === 0
              ? 'Create your first event to start managing attendance sessions and reports.'
              : 'Try adjusting the status filter or search query.'}
          </p>
          {events.length === 0 && canCreateSessions && (
            <div className="pt-1">
              <button
                type="button"
                onClick={handleOpenCreateModal}
                className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors inline-flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Event</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {activityCards.map(({
            key: activityKey,
            primaryEvent: event,
            totalSessionCount,
            previousSessionCount,
            hasOpenSession,
            matchingFilterCount
          }) => {
            const eventAttendees = attendanceRecords.filter((r) => r.eventId === event.id);
            const attendeeCount = eventAttendees.length;
            const resolvedDate = resolveEventDate(event, institutionTimezone).date;
            const displayDate = formatShortDisplayDate(resolvedDate);
            const canEditEvent = canManageThisEvent(event);
            const isMenuOpen = openActionMenuId === event.id;
            const targetTotal =
              typeof event.targetCount === 'number' && event.targetCount > 0
                ? event.targetCount
                : typeof event.audienceSnapshotCount === 'number' && event.audienceSnapshotCount > 0
                ? event.audienceSnapshotCount
                : null;
            const progressPct = targetTotal
              ? Math.min(100, Math.round((attendeeCount / targetTotal) * 100))
              : null;
            const audienceLabel =
              event.targetDepartments && event.targetDepartments.length > 0
                ? event.targetDepartments.join(', ')
                : 'All departments';

            return (
              <div
                key={activityKey}
                className={`bg-slate-900 border rounded-2xl p-5 flex flex-col justify-between gap-4 relative transition-colors ${
                  event.status === 'OPEN'
                    ? 'border-emerald-500/50'
                    : event.status === 'ARCHIVED'
                    ? 'border-slate-800/70 opacity-85'
                    : 'border-slate-800'
                }`}
              >
                <div className="space-y-3.5">
                  {/* A. Header: Event Title + Top-Right Three-Dot Menu + Session Count Badge */}
                  <div className="space-y-2">
                    {canEditEvent && event.renameRecoveryAvailable && (
                      <div className="rounded-lg border border-amber-500/30 bg-amber-950/30 px-3 py-2 space-y-2">
                        <p role="status" className="text-xs text-amber-200">
                          {renameInProgressEventId === event.id ? 'Rename in progress' : 'Rename interrupted; the original target is locked.'}
                        </p>
                        {onResumeRenameEvent && (
                          <button
                            type="button"
                            disabled={isSubmitting}
                            onClick={() => void handleResumeRename(event)}
                            className="inline-flex items-center gap-2 text-xs font-semibold text-sky-300 hover:text-sky-200 disabled:opacity-50"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            {renameInProgressEventId === event.id ? 'Rename in progress' : 'Resume interrupted rename'}
                          </button>
                        )}
                      </div>
                    )}
                    {canEditEvent && editingEventId === event.id ? (
                      <form
                        onSubmit={(e) => void handleSubmitRename(e, event)}
                        className="flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          required
                          maxLength={200}
                          autoFocus
                          disabled={isSubmitting}
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              handleCancelRename();
                            }
                          }}
                          aria-label={`Rename ${event.name}`}
                          className="min-w-0 flex-1 bg-slate-950 border border-indigo-500 rounded-lg px-2.5 py-1.5 text-sm font-bold text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={isSubmitting || !editingTitle.trim()}
                          title="Save event title"
                          aria-label="Save event title"
                          className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors cursor-pointer shrink-0"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isSubmitting}
                          onClick={handleCancelRename}
                          title="Cancel rename"
                          aria-label="Cancel rename"
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 transition-colors cursor-pointer shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-bold text-white text-base leading-snug line-clamp-2 flex-1">
                          {event.name}
                        </h3>

                        {/* Top-Right Three-Dot Dropdown Menu */}
                        <div className="relative shrink-0" data-event-card-menu="true">
                          <button
                            type="button"
                            onClick={() => setOpenActionMenuId(isMenuOpen ? null : event.id)}
                            aria-label={`More actions for ${event.name}`}
                            aria-haspopup="menu"
                            aria-expanded={isMenuOpen}
                            className="p-1.5 -mt-0.5 -mr-1 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors cursor-pointer"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div
                              role="menu"
                              aria-label={`Actions for ${event.name}`}
                              className="absolute right-0 top-full mt-1.5 w-48 bg-slate-950 border border-slate-700/90 rounded-xl shadow-2xl py-1.5 z-30 text-xs"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenActionMenuId(null);
                                  onOpenEventReport(event.id);
                                }}
                                className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>View Report</span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenActionMenuId(null);
                                  setSelectedDetailEventId(event.id);
                                }}
                                className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>View Session History</span>
                              </button>

                              {canEditEvent && event.status !== 'ARCHIVED' && !event.renameRecoveryAvailable && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={isSubmitting}
                                  title="Rename event"
                                  onClick={() => handleStartRename(event)}
                                  className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>Rename Event</span>
                                </button>
                              )}

                              {event.reportSlug && ['CLOSED', 'ARCHIVED'].includes(event.status) && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => void handleCopyReportLink(event)}
                                  className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-800 flex items-center gap-2.5 transition-colors cursor-pointer"
                                >
                                  <Link2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>Copy Public Report Link</span>
                                </button>
                              )}

                              {canEditEvent && event.status === 'CLOSED' && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={isSubmitting}
                                  onClick={() => void handleToggleEventStatus(event, 'ARCHIVED')}
                                  className="w-full text-left px-3 py-2 text-slate-200 hover:bg-slate-800 disabled:opacity-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                >
                                  <Archive className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  <span>Archive Event</span>
                                </button>
                              )}

                              {canEditEvent && event.status !== 'ARCHIVED' && (
                                <>
                                  <div className="my-1 border-t border-slate-800" role="separator" />
                                  <button
                                    type="button"
                                    role="menuitem"
                                    disabled={isSubmitting}
                                    onClick={() => void handleDeleteEvent(event, attendeeCount)}
                                    className="w-full text-left px-3 py-2 text-rose-400 hover:bg-rose-950/60 hover:text-rose-300 disabled:opacity-50 flex items-center gap-2.5 transition-colors cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                    <span>Delete Event</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-300 tabular-nums">
                        {totalSessionCount} {totalSessionCount === 1 ? 'session' : 'sessions'}
                      </span>
                      {hasOpenSession && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-950/40 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                          Active Activity
                        </span>
                      )}
                    </div>
                  </div>

                  {/* B. Current Session Status & Attendance Summary */}
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 text-slate-300 min-w-0">
                        <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold shrink-0">
                          Current Session
                        </span>
                        <span className="text-slate-600" aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-slate-300 font-mono tabular-nums truncate">
                          <Calendar className="w-3 h-3 text-indigo-400 shrink-0" />
                          <span>{displayDate}</span>
                        </span>
                      </div>

                      <span
                        className={`text-[10px] font-bold tracking-wide whitespace-nowrap shrink-0 px-2 py-0.5 rounded-md ${
                          event.status === 'OPEN'
                            ? 'text-emerald-300 bg-emerald-950/60 border border-emerald-500/30'
                            : event.status === 'DRAFT'
                            ? 'text-amber-300 bg-amber-950/50 border border-amber-500/30'
                            : event.status === 'CLOSED'
                            ? 'text-slate-300 bg-slate-800 border border-slate-700'
                            : 'text-slate-500 bg-slate-900 border border-slate-800'
                        }`}
                      >
                        {event.status}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="text-slate-400 text-[11px]">Current Session Attendance</span>
                        <span className="text-white font-bold font-mono tabular-nums">
                          {targetTotal !== null
                            ? `${attendeeCount} / ${targetTotal}${progressPct !== null ? ` (${progressPct}%)` : ''}`
                            : `${attendeeCount} present`}
                        </span>
                      </div>
                      {targetTotal !== null && progressPct !== null && (
                        <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              event.status === 'OPEN' ? 'bg-emerald-500' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  {/* C. Session Information */}
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 px-0.5">
                    <span className="font-mono tabular-nums truncate">
                      {previousSessionCount > 0
                        ? `${previousSessionCount} previous ${previousSessionCount === 1 ? 'session' : 'sessions'}`
                        : 'First session'}
                      {statusFilter !== 'ALL' && event.status !== statusFilter
                        ? ` · ${matchingFilterCount} ${statusFilter}`
                        : ''}
                    </span>
                    <span className="text-slate-500 truncate max-w-[55%] text-right" title={audienceLabel}>
                      {audienceLabel}
                    </span>
                  </div>
                </div>

                {/* D. Primary Action — One Card = One Contextual Full-Width Action */}
                <div className="pt-3 border-t border-slate-800">
                  {event.status === 'DRAFT' && canActivateThisEvent(event) ? (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      title="Activate Session"
                      onClick={async () => {
                        setIsSubmitting(true);
                        try {
                          await onActivateEvent(event.id);
                        } catch (error) {
                          setCreateError(error instanceof Error ? error.message : 'Failed to open session.');
                        } finally {
                          setIsSubmitting(false);
                        }
                      }}
                      className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Activate Session</span>
                    </button>
                  ) : event.status === 'OPEN' && (canEditEvent || (canScan && onOpenScanner)) ? (
                    <div className="flex items-center gap-2">
                      {canEditEvent && (
                        <button
                          type="button"
                          disabled={isSubmitting}
                          title="Close Session"
                          onClick={() => void handleToggleEventStatus(event, 'CLOSED')}
                          className="flex-1 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold text-xs px-3 py-2.5 rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                        >
                          <Lock className="w-3.5 h-3.5 shrink-0" />
                          <span>Close Session</span>
                        </button>
                      )}
                      {canScan && onOpenScanner && (
                        <button
                          type="button"
                          title={`Open QR Scanner for "${event.name}"`}
                          onClick={() => onOpenScanner(event.id)}
                          className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs px-3 py-2.5 rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 shadow-sm whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5 shrink-0" />
                          <span>Open Scanner</span>
                        </button>
                      )}
                    </div>
                  ) : event.status === 'CLOSED' && canEditEvent && onStartNewSessionForActivity && !hasOpenSession ? (
                    <button
                      type="button"
                      disabled={isSubmitting}
                      onClick={() => void handleStartNewSession(event)}
                      title="Create and open a new session for this activity (adds a new date column in reports)"
                      className="w-full bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-2 shadow-sm"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Session</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onOpenEventReport(event.id)}
                      className="w-full bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs px-4 py-2.5 rounded-xl transition-colors cursor-pointer inline-flex items-center justify-center gap-2"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>View Report</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Create New Event */}
      {isCreateModalOpen && canCreateSessions && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-white">
            <h3 className="text-lg font-bold">Add New Event</h3>

            <form onSubmit={handleSubmitNewEvent} className="space-y-3 text-xs">
              {createError && (
                <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-rose-200">
                  {createError}
                </p>
              )}
              <div>
                <label htmlFor="create-event-name-input" className="block text-slate-400 mb-1 font-semibold">Event Name *</label>
                <input
                  id="create-event-name-input"
                  type="text"
                  required
                  placeholder="e.g. Mesyuarat Pengurusan KPMBP 2026"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <label className="block text-slate-400 font-semibold">Target Departments</label>
                  <span className="text-[11px] text-indigo-300">{targetStaffCount} active staff</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">
                  {isInstitutionAdmin
                    ? 'Select invited departments. Target attendee count is calculated automatically.'
                    : 'Your sessions are scoped to the departments you manage.'}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {isInstitutionAdmin && (
                    <button
                      type="button"
                      aria-pressed={formData.targetDepartments === null}
                      onClick={() => setFormData({ ...formData, targetDepartments: null })}
                      className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                        formData.targetDepartments === null
                          ? 'border-indigo-400 bg-indigo-600/30 text-indigo-200'
                          : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      All Departments ({new Set(activeStaff.map((staff) => staff.id)).size})
                    </button>
                  )}
                  {selectableDepartments.map((department) => {
                    const selected = formData.targetDepartments?.includes(department) ?? false;
                    const departmentCount = selectAudienceStaff(activeStaff, [department]).length;

                    return (
                      <button
                        key={department}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setFormData((current) => {
                            const currentSelection = current.targetDepartments;
                            const selection = currentSelection ?? [];
                            const targetDepartments = selection.includes(department)
                              ? selection.filter((item) => item !== department)
                              : [...selection, department];

                            return { ...current, targetDepartments };
                          })
                        }
                        className={`rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                          selected
                            ? 'border-indigo-400 bg-indigo-600/30 text-indigo-200'
                            : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {department} ({departmentCount})
                      </button>
                    );
                  })}
                </div>
                {selectableDepartments.length === 0 && (
                  <p className="mt-2 text-[11px] text-amber-300">
                    No active staff found. Add or import staff to calculate target departments.
                  </p>
                )}
                <p className="mt-3 text-[11px] text-slate-500">
                  {onCreateAndActivateEvent
                    ? 'Save as DRAFT to activate later, or click Create & Activate to open scanning immediately.'
                    : 'Sessions are created as DRAFT. Activate when ready to start scanning; the actual date & time are recorded automatically.'}
                </p>
              </div>

              <div className="pt-3 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setIsCreateModalOpen(false)}
                  className="bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-300 font-medium px-4 py-2 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    isSubmitting ||
                    !formData.name.trim() ||
                    targetStaffCount === 0 ||
                    (!isInstitutionAdmin && (!formData.targetDepartments || formData.targetDepartments.length === 0))
                  }
                  className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl shadow-md cursor-pointer"
                >
                  Create Event
                </button>
                {onCreateAndActivateEvent && (
                  <button
                    id="event-create-and-activate-btn"
                    type="button"
                    disabled={
                      isSubmitting ||
                      !formData.name.trim() ||
                      targetStaffCount === 0 ||
                      (!isInstitutionAdmin && (!formData.targetDepartments || formData.targetDepartments.length === 0))
                    }
                    onClick={() => void submitEventCreation(true)}
                    className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl shadow-md cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Create &amp; Activate</span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Event Detail Attendee List */}
      {selectedEventForDetail && (() => {
        const selectedAttendees = attendanceRecords.filter(
          (r) => r.eventId === selectedEventForDetail.id
        );
        const canManageSelected = canManageThisEvent(selectedEventForDetail);
        const selectedTarget =
          typeof selectedEventForDetail.targetCount === 'number' && selectedEventForDetail.targetCount > 0
            ? selectedEventForDetail.targetCount
            : typeof selectedEventForDetail.audienceSnapshotCount === 'number' &&
              selectedEventForDetail.audienceSnapshotCount > 0
            ? selectedEventForDetail.audienceSnapshotCount
            : null;

        return (
          <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4 text-white">
              <div className="flex items-start justify-between border-b border-slate-800 pb-3 gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-bold text-base">{selectedEventForDetail.name}</h3>
                    <span className="inline-flex items-center rounded-md border border-slate-700 bg-slate-800/70 px-2 py-0.5 text-[10px] font-mono text-slate-300 tabular-nums">
                      {selectedActivitySessions.length} {selectedActivitySessions.length === 1 ? 'session' : 'sessions'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 font-mono tabular-nums">
                    {formatShortDisplayDate(resolveEventDate(selectedEventForDetail, institutionTimezone).date)} · Status:{' '}
                    {selectedEventForDetail.status} · ID: {selectedEventForDetail.id}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Target:{' '}
                    {selectedEventForDetail.targetDepartments && selectedEventForDetail.targetDepartments.length > 0
                      ? selectedEventForDetail.targetDepartments.join(', ')
                      : 'All departments'}
                    {' · '}
                    Session Attendance:{' '}
                    <span className="text-slate-200 font-mono tabular-nums">
                      {selectedTarget !== null
                        ? `${selectedAttendees.length} / ${selectedTarget}`
                        : `${selectedAttendees.length} present`}
                    </span>
                  </p>
                  {selectedEventForDetail.description && (
                    <p className="mt-1 whitespace-pre-line text-[11px] leading-relaxed text-slate-500">
                      {selectedEventForDetail.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDetailEventId(null)}
                  aria-label="Close session history modal"
                  className="p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Session History Selector (chronological, newest first) */}
              <div className="space-y-2 pb-3 border-b border-slate-800">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-bold text-slate-200">
                    Session History ({selectedActivitySessions.length})
                  </h4>
                  <span className="text-[11px] text-slate-500">
                    Select a session to view its details and actions.
                  </span>
                </div>
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {selectedActivitySessions.map((session) => {
                    const isSelected = session.id === selectedEventForDetail.id;
                    const isPrimary = session.id === selectedActivityPrimaryId;
                    const sessionDate = formatShortDisplayDate(
                      resolveEventDate(session, institutionTimezone).date
                    );
                    const sessionCount = attendanceRecords.filter(
                      (r) => r.eventId === session.id
                    ).length;
                    const sessionTarget =
                      typeof session.targetCount === 'number' && session.targetCount > 0
                        ? session.targetCount
                        : typeof session.audienceSnapshotCount === 'number' &&
                          session.audienceSnapshotCount > 0
                        ? session.audienceSnapshotCount
                        : null;

                    return (
                      <button
                        key={session.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedDetailEventId(session.id)}
                        className={`w-full px-3 py-2 rounded-xl border text-left text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-indigo-400 bg-indigo-600/20 text-white'
                            : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="font-mono tabular-nums font-semibold">{sessionDate}</span>
                          <span
                            className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                              session.status === 'OPEN'
                                ? 'text-emerald-300 bg-emerald-950/60 border border-emerald-500/30'
                                : session.status === 'DRAFT'
                                ? 'text-amber-300 bg-amber-950/50 border border-amber-500/30'
                                : session.status === 'CLOSED'
                                ? 'text-slate-300 bg-slate-800 border border-slate-700'
                                : 'text-slate-500 bg-slate-900 border border-slate-800'
                            }`}
                          >
                            {session.status}
                          </span>
                          {isPrimary && (
                            <span className="text-[10px] text-indigo-300 font-semibold">
                              Current Session
                            </span>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-[11px] text-slate-300 shrink-0">
                          {sessionTarget !== null
                            ? `${sessionCount} / ${sessionTarget}`
                            : `${sessionCount} present`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Actions strictly scoped to the selected session ID */}
              <div className="flex flex-wrap items-center gap-2 pb-2 border-b border-slate-800">
                {selectedEventForDetail.status === 'DRAFT' && canManageSelected && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={async () => {
                      setIsSubmitting(true);
                      try {
                        await onActivateEvent(selectedEventForDetail.id);
                      } catch (error) {
                        setCreateError(error instanceof Error ? error.message : 'Failed to open session.');
                      } finally {
                        setIsSubmitting(false);
                      }
                    }}
                    className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-xs px-3.5 py-2 rounded-xl cursor-pointer"
                  >
                    Activate Session
                  </button>
                )}

                {selectedEventForDetail.status === 'OPEN' && canManageSelected && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleToggleEventStatus(selectedEventForDetail, 'CLOSED')}
                    className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-semibold text-xs px-3.5 py-2 rounded-xl cursor-pointer"
                  >
                    Close Session
                  </button>
                )}

                {(selectedEventForDetail.status === 'CLOSED' || selectedEventForDetail.status === 'ARCHIVED') && (
                  <button
                    type="button"
                    onClick={() => {
                      const id = selectedEventForDetail.id;
                      setSelectedDetailEventId(null);
                      onOpenEventReport(id);
                    }}
                    className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-3.5 py-2 rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>View Report</span>
                  </button>
                )}

                {selectedEventForDetail.status === 'CLOSED' && canManageSelected && !selectedActivityHasOpenSession && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleToggleEventStatus(selectedEventForDetail, 'OPEN')}
                    className="bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-emerald-300 font-semibold text-xs px-3 py-2 rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reopen</span>
                  </button>
                )}

                {selectedEventForDetail.status === 'CLOSED' && canManageSelected && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => void handleToggleEventStatus(selectedEventForDetail, 'ARCHIVED')}
                    className="bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-300 font-semibold text-xs px-3 py-2 rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archive</span>
                  </button>
                )}

                {canManageSelected && selectedEventForDetail.status !== 'ARCHIVED' && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={async () => {
                      await handleDeleteEvent(selectedEventForDetail, selectedAttendees.length);
                    }}
                    className="ml-auto bg-rose-950/50 hover:bg-rose-900/60 border border-rose-500/30 disabled:opacity-50 text-rose-300 font-semibold text-xs px-3 py-2 rounded-xl cursor-pointer inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete Session</span>
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-[260px] overflow-y-auto">
                <h4 className="text-xs font-bold text-indigo-400">
                  Present Attendees ({selectedAttendees.length}):
                </h4>
                {selectedAttendees.length > 0 ? (
                  selectedAttendees.map((rec) => (
                    <div
                      key={rec.id}
                      className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/50 text-xs flex justify-between items-center"
                    >
                      <div>
                        <div className="font-semibold text-white">{formatDisplayName(rec.staffName)}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          {rec.staffId} • {rec.staffDepartment}
                        </div>
                      </div>
                      <span className="text-emerald-400 font-mono text-[11px] tabular-nums">
                        {rec.formattedTime}
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-6 text-slate-500 text-xs">
                    No attendees have scanned in for this session yet.
                  </div>
                )}
              </div>

              <div className="pt-2 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => setSelectedDetailEventId(null)}
                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs px-4 py-2 rounded-xl cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
