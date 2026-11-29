import React, { useState } from 'react';
import {
  Plus,
  Lock,
  Archive,
  Clock,
  MapPin,
  Search,
  RotateCcw,
  Eye,
  Users,
  Trash2
} from 'lucide-react';
import { EventItem, EventStatus, AttendanceRecord, Staff } from '../types';
import { formatDisplayName } from '../utils/staffUtils';
import { selectAudienceStaff } from '../utils/sessionAudience';
import { formatShortDisplayDate, resolveEventDate } from '../utils/eventDate';

interface EventManagementViewProps {
  events: EventItem[];
  attendanceRecords: AttendanceRecord[];
  staffList: Staff[];
  institutionTimezone?: string;
  isInstitutionAdmin: boolean;
  canScan: boolean;
  onSetEventStatus: (eventId: string, newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED') => Promise<void>;
  onActivateEvent: (eventId: string) => Promise<void>;
  onCreateEvent: (newEvent: { name: string; targetDepartments: string[] | null }) => Promise<void>;
  onDeleteEvent: (eventId: string) => Promise<void>;
}

export const EventManagementView: React.FC<EventManagementViewProps> = ({
  events,
  attendanceRecords,
  staffList,
  institutionTimezone,
  isInstitutionAdmin,
  canScan,
  onSetEventStatus,
  onActivateEvent,
  onCreateEvent,
  onDeleteEvent,
}) => {
  const [statusFilter, setStatusFilter] = useState<'ALL' | EventStatus>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [selectedEventForDetail, setSelectedEventForDetail] = useState<EventItem | null>(null);

  // New Event Form State
  const [formData, setFormData] = useState({
    name: '',
    targetDepartments: null as string[] | null
  });

  const activeStaff = staffList.filter((staff) => staff.status === 'ACTIVE');
  const availableDepartments = Array.from(
    new Set<string>(activeStaff.map((staff) => staff.department.trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));
  const targetStaff = selectAudienceStaff(activeStaff, formData.targetDepartments);
  const targetStaffCount = new Set(targetStaff.map((staff) => staff.id)).size;

  const filteredEvents = events.filter((e) => {
    const matchesStatus = statusFilter === 'ALL' || e.status === statusFilter;
    const matchesSearch =
      e.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (e.location || '').toLowerCase().includes(searchTerm.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const handleSubmitNewEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isInstitutionAdmin || !formData.name.trim() || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await onCreateEvent({
        name: formData.name.trim(),
        targetDepartments: formData.targetDepartments
      });

      setIsCreateModalOpen(false);
      setFormData({
        name: '',
        targetDepartments: null
      });
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Gagal mencipta sesi. Sila cuba lagi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleEventStatus = async (
    eventId: string,
    newStatus: 'OPEN' | 'CLOSED' | 'ARCHIVED'
  ) => {
    if (!isInstitutionAdmin || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await onSetEventStatus(eventId, newStatus);
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Gagal mengubah status sesi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteEvent = async (event: EventItem, attendeeCount: number) => {
    if (!isInstitutionAdmin || isSubmitting) return;
    const attendanceWarning = attendeeCount > 0
      ? ` Sebanyak ${attendeeCount} rekod kehadiran juga akan dipadam.`
      : '';
    if (!window.confirm(
      `Padam sesi "${event.name}" secara kekal?${attendanceWarning} Sesi aktif akan dihentikan dahulu. Tindakan ini tidak boleh dibatalkan.`
    )) return;

    setIsSubmitting(true);
    try {
      await onDeleteEvent(event.id);
      setCreateError(null);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Gagal memadam sesi.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div id="event-management-view" className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white shadow-lg">
        <div>
          <div className="flex items-center space-x-2">
            <span className="bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
              Context Engine
            </span>
            <span className="text-slate-400 text-xs">Lifecycle: DRAFT &rarr; OPEN &harr; CLOSED &rarr; ARCHIVED</span>
          </div>
          <h2 className="text-xl font-bold tracking-tight text-white mt-1">
            Pengurusan Acara & Program (Events)
          </h2>
          <p className="text-xs text-slate-400">
            Event menentukan konteks kehadiran. Hanya event berstatus <span className="text-emerald-400 font-bold">OPEN</span> akan merekod imbasan QR.
          </p>
        </div>

        {isInstitutionAdmin ? (
          <button
            id="event-create-new-btn"
            onClick={() => setIsCreateModalOpen(true)}
            className="bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs px-4 py-2.5 rounded-xl transition-all shadow-md flex items-center justify-center space-x-2 cursor-pointer whitespace-nowrap w-full sm:w-auto"
          >
            <Plus className="w-4 h-4 flex-shrink-0" />
            <span>Tambah Acara Baharu</span>
          </button>
        ) : (
          <div className="inline-flex items-center space-x-1.5 bg-slate-800 border border-slate-700 text-slate-400 text-xs px-3 py-2 rounded-xl">
            <Lock className="w-3.5 h-3.5 text-amber-400" />
            <span>Mod Bacaan Sahaja (Perlu Peranan Admin)</span>
          </div>
        )}
      </div>

      {createError && !isCreateModalOpen && (
        <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          {createError}
        </p>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-900/60 p-3 rounded-xl border border-slate-800">
        <div className="flex items-center space-x-1.5 overflow-x-auto no-scrollbar">
          {(['ALL', 'DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED'] as const).map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === st
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-white'
              }`}
            >
              {st === 'ALL'
                ? 'Semua Event'
                : st === 'OPEN'
                ? 'Aktif (OPEN)'
                : st === 'DRAFT'
                ? 'Draf (DRAFT)'
                : st === 'CLOSED'
                ? 'Ditutup (CLOSED)'
                : 'Arkib (ARCHIVED)'}
            </button>
          ))}
        </div>

        <div className="relative min-w-[220px]">
          <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-500" />
          <input
            type="text"
            placeholder="Cari acara..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-slate-800 border border-slate-700 text-white text-xs pl-9 pr-3 py-2 rounded-lg focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {/* Events List Grid */}
      {filteredEvents.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500">
          Tiada acara ditemui untuk institusi ini.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredEvents.map((event) => {
            const eventAttendees = attendanceRecords.filter((r) => r.eventId === event.id);
            const attendeeCount = eventAttendees.length;

            return (
              <div
                key={event.id}
                className={`bg-slate-900 border rounded-2xl p-5 shadow-sm transition-all flex flex-col justify-between space-y-4 ${
                  event.status === 'OPEN'
                    ? 'border-emerald-500/50 shadow-emerald-950/20'
                    : event.status === 'CLOSED'
                    ? 'border-slate-800'
                    : 'border-slate-800/60 opacity-85'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-mono font-bold px-2 py-0.5 rounded">
                      ID: {event.id}
                    </span>

                    {event.status === 'OPEN' ? (
                      <span className="bg-emerald-950 border border-emerald-500/40 text-emerald-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                        <span>OPEN (AKTIF)</span>
                      </span>
                    ) : event.status === 'DRAFT' ? (
                      <span className="bg-amber-950/60 border border-amber-500/40 text-amber-300 font-bold text-[10px] px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                        <span>DRAFT</span>
                      </span>
                    ) : event.status === 'CLOSED' ? (
                      <span className="bg-slate-800 text-slate-400 font-bold text-[10px] px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                        <Lock className="w-3 h-3" />
                        <span>CLOSED</span>
                      </span>
                    ) : (
                      <span className="bg-slate-800/80 text-slate-500 font-bold text-[10px] px-2.5 py-0.5 rounded-full flex items-center space-x-1">
                        <Archive className="w-3 h-3" />
                        <span>ARCHIVED</span>
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="font-bold text-white text-base leading-snug line-clamp-2">
                      {event.name}
                    </h3>
                    {event.category && (
                      <span className="inline-block mt-1 bg-indigo-500/10 text-indigo-300 text-[10px] font-medium px-2 py-0.5 rounded border border-indigo-500/20">
                        {event.category}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-400">
                    {(() => {
                      const resolvedDate = resolveEventDate(event, institutionTimezone).date;
                      const displayDate = resolvedDate ? formatShortDisplayDate(resolvedDate) : null;
                      const timeText = event.startTime && event.endTime
                        ? `${event.startTime} - ${event.endTime}`
                        : event.startTime || event.endTime;
                      if (!displayDate && !timeText) return null;
                      return (
                        <div className="flex items-center space-x-2">
                          <Clock className="w-3.5 h-3.5 text-indigo-400" />
                          <span>{[displayDate, timeText].filter(Boolean).join(' • ')}</span>
                        </div>
                      );
                    })()}
                    {event.location && event.location !== 'Tidak dinyatakan' && (
                      <div className="flex items-center space-x-2">
                        <MapPin className="w-3.5 h-3.5 text-indigo-400" />
                        <span>{event.location}</span>
                      </div>
                    )}
                    {event.targetDepartments && event.targetDepartments.length > 0 && (
                      <p className="text-[11px] text-slate-500">Bahagian sasaran: {event.targetDepartments.join(', ')}</p>
                    )}
                    {event.targetDepartments === null && (
                      <p className="text-[11px] text-slate-500">Bahagian sasaran: Semua bahagian</p>
                    )}
                    {event.description && (
                      <p className="whitespace-pre-line text-[11px] leading-relaxed text-slate-500 line-clamp-3">
                        {event.description}
                      </p>
                    )}
                  </div>

                  {/* Attendees counter */}
                  <div className="p-3 rounded-xl bg-slate-800/50 border border-slate-700/50 space-y-1.5">
                    <div className="flex justify-between items-center text-xs">
                      <span className="text-slate-400">Rekod Kehadiran:</span>
                      <span className="text-white font-bold font-mono">
                        {attendeeCount} / {event.targetCount ?? '-'} orang
                      </span>
                    </div>
                    <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                      <div
                        className="bg-indigo-500 h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.round((attendeeCount / (event.targetCount || 1)) * 100))}%`
                        }}
                      ></div>
                    </div>
                  </div>
                </div>

                {/* Status Toggle & Detail Actions */}
                <div className="pt-2 border-t border-slate-800 flex items-center justify-between gap-2">
                  <button
                    onClick={() => setSelectedEventForDetail(event)}
                    className="p-2 text-slate-400 hover:text-white bg-slate-800 rounded-xl transition-colors cursor-pointer text-xs flex items-center space-x-1"
                    title="Lihat senarai peserta"
                  >
                    <Eye className="w-4 h-4" />
                    <span>Senarai</span>
                  </button>

                  {isInstitutionAdmin && (
                    <div className="flex items-center space-x-1">
                      {event.status === 'DRAFT' ? (
                        <button
                          disabled={isSubmitting}
                          onClick={async () => {
                            setIsSubmitting(true);
                            try {
                              await onActivateEvent(event.id);
                            } catch (error) {
                              setCreateError(error instanceof Error ? error.message : 'Gagal membuka sesi.');
                            } finally {
                              setIsSubmitting(false);
                            }
                          }}
                          className="bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold text-xs px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
                        >
                          Aktifkan
                        </button>
                      ) : event.status === 'OPEN' ? (
                        <button
                          disabled={isSubmitting}
                          onClick={() => handleToggleEventStatus(event.id, 'CLOSED')}
                          className="bg-slate-800 hover:bg-rose-950 disabled:opacity-50 text-rose-300 font-medium text-xs px-3 py-1.5 rounded-xl transition-colors border border-slate-700 cursor-pointer"
                        >
                          Tutup (CLOSE)
                        </button>
                      ) : null}

                      {event.status === 'CLOSED' && (
                        <>
                          <button
                            disabled={isSubmitting}
                            onClick={() => handleToggleEventStatus(event.id, 'OPEN')}
                            className="px-2.5 py-1.5 text-emerald-300 hover:text-white bg-emerald-950/50 hover:bg-emerald-900/70 disabled:opacity-50 border border-emerald-500/30 rounded-xl cursor-pointer text-xs font-semibold inline-flex items-center space-x-1"
                            title="Buka semula acara"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Buka Semula</span>
                          </button>
                          <button
                            disabled={isSubmitting}
                            onClick={() => handleToggleEventStatus(event.id, 'ARCHIVED')}
                            className="p-1.5 text-slate-500 hover:text-slate-300 bg-slate-800/60 disabled:opacity-50 rounded-xl cursor-pointer"
                            title="Arkibkan event"
                          >
                            <Archive className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        disabled={isSubmitting}
                        onClick={() => void handleDeleteEvent(event, attendeeCount)}
                        className="p-1.5 text-rose-300 hover:text-white hover:bg-rose-900/70 bg-rose-950/40 disabled:opacity-50 border border-rose-500/30 rounded-xl cursor-pointer"
                        title="Padam sesi dan rekod kehadiran"
                        aria-label={`Padam sesi ${event.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Create New Event */}
      {isCreateModalOpen && isInstitutionAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-white">
            <h3 className="text-lg font-bold">Tambah Acara / Program Baharu</h3>

            <form onSubmit={handleSubmitNewEvent} className="space-y-3 text-xs">
              {createError && (
                <p role="alert" className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-rose-200">
                  {createError}
                </p>
              )}
              <div>
                <label className="block text-slate-400 mb-1 font-semibold">Nama Acara / Program *</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Mesyuarat Agung Tahunan 2026"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <label className="block text-slate-400 font-semibold">Sasaran Bahagian</label>
                    <span className="text-[11px] text-indigo-300">{targetStaffCount} staf aktif</span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500">Pilih bahagian yang dijemput. Jumlah peserta dikira automatik.</p>
                <div className="mt-2 flex flex-wrap gap-2">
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
                    Semua Bahagian ({new Set(activeStaff.map((staff) => staff.id)).size})
                  </button>
                  {availableDepartments.map((department) => {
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
                {availableDepartments.length === 0 && (
                  <p className="mt-2 text-[11px] text-amber-300">
                    Tiada staf aktif ditemui. Tambah atau import staf untuk mengira sasaran bahagian.
                  </p>
                )}
                <p className="mt-3 text-[11px] text-slate-500">
                  Sesi dicipta sebagai DRAFT. Aktifkan apabila sedia untuk mula mengimbas; waktu sebenar direkod secara automatik.
                </p>
              </div>

              <div className="pt-3 flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="bg-slate-800 text-slate-300 font-medium px-4 py-2 rounded-xl cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting || !formData.name.trim() || targetStaffCount === 0}
                  className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl shadow-md cursor-pointer"
                >
                  Cipta Sesi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Event Detail Attendee List */}
      {selectedEventForDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-xl w-full p-6 shadow-2xl space-y-4 text-white">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div>
                <h3 className="font-bold text-base">{selectedEventForDetail.name}</h3>
                <p className="text-xs text-slate-400">
                  {(() => {
                    const resolvedDate = resolveEventDate(selectedEventForDetail, institutionTimezone).date;
                    const displayDate = resolvedDate ? formatShortDisplayDate(resolvedDate) : null;
                    const timeText = selectedEventForDetail.startTime && selectedEventForDetail.endTime
                      ? `${selectedEventForDetail.startTime} - ${selectedEventForDetail.endTime}`
                      : selectedEventForDetail.startTime || selectedEventForDetail.endTime;
                    return [displayDate, timeText].filter(Boolean).join(' • ');
                  })()}
                  {selectedEventForDetail.location && selectedEventForDetail.location !== 'Tidak dinyatakan' && ` • ${selectedEventForDetail.location}`}
                </p>
                {selectedEventForDetail.description && (
                  <p className="mt-1 whitespace-pre-line text-[11px] leading-relaxed text-slate-500">
                    {selectedEventForDetail.description}
                  </p>
                )}
              </div>
              <button
                onClick={() => setSelectedEventForDetail(null)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-2 max-h-[350px] overflow-y-auto">
              <h4 className="text-xs font-bold text-indigo-400">Senarai Peserta Hadir:</h4>
              {attendanceRecords.filter((r) => r.eventId === selectedEventForDetail.id).length > 0 ? (
                attendanceRecords
                  .filter((r) => r.eventId === selectedEventForDetail.id)
                  .map((rec) => (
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
                      <span className="text-emerald-400 font-mono text-[11px] bg-emerald-950/60 border border-emerald-500/30 px-2 py-0.5 rounded-md">
                        {rec.formattedTime}
                      </span>
                    </div>
                  ))
              ) : (
                <div className="text-center py-6 text-slate-500 text-xs">
                  Belum ada peserta yang mengimbas kehadiran.
                </div>
              )}
            </div>

            <div className="pt-2 text-right">
              <button
                onClick={() => setSelectedEventForDetail(null)}
                className="bg-indigo-600 text-white font-medium text-xs px-4 py-2 rounded-xl cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
