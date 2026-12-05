import React, { useEffect, useState } from 'react';
import { QrCode, ShieldCheck, Users, UserPlus, CheckCircle2, Ban } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useInstitution } from '../contexts/InstitutionContext';
import { attendanceEngine } from '../services/attendanceEngine';
import { InstitutionInvitation, InstitutionMember, InstitutionRole, Staff } from '../types';
import { formatDisplayName } from '../utils/staffUtils';
import { normalizeManagedDepartments } from '../utils/departmentManager';
import { AccessRequestsPanel } from './AccessRequestsPanel';

interface InstitutionSettingsViewProps {
  staffList?: Staff[];
}

export const InstitutionSettingsView: React.FC<InstitutionSettingsViewProps> = ({
  staffList = []
}) => {
  const { user, isPlatformOwner } = useAuth();
  const {
    activeInstitutionId,
    activeInstitution,
    activeSettings,
    isInstitutionAdmin,
    assignInstitutionMember,
    listInstitutionInvitations,
    cancelInstitutionInvitation,
    revokeInstitutionMember,
    updateInstitutionSettings
  } = useInstitution();

  const [members, setMembers] = useState<InstitutionMember[]>([]);
  const [invitations, setInvitations] = useState<InstitutionInvitation[]>([]);

  const [settingsForm, setSettingsForm] = useState({
    qrPrefix: 'STAFF',
    allowManualOverride: true
  });

  const [memberForm, setMemberForm] = useState({
    email: '',
    displayName: '',
    role: 'OPERATOR' as InstitutionRole,
    managedDepartments: [] as string[]
  });
  const [editingMemberUid, setEditingMemberUid] = useState<string | null>(null);
  const [customDepartmentInput, setCustomDepartmentInput] = useState('');

  const [notice, setNotice] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [memberError, setMemberError] = useState<string | null>(null);
  const [memberBusy, setMemberBusy] = useState(false);
  const [revokingMemberUid, setRevokingMemberUid] = useState<string | null>(null);

  useEffect(() => {
    if (activeSettings) {
      setSettingsForm({
        qrPrefix: activeSettings.qrPrefix || 'STAFF',
        allowManualOverride: activeSettings.allowManualOverride
      });
    }
  }, [activeSettings]);

  useEffect(() => {
    if (!activeInstitutionId || (!isInstitutionAdmin && !isPlatformOwner)) {
      setMembers([]);
      setInvitations([]);
      return;
    }

    setMemberError(null);
    const unsubMembers = attendanceEngine.subscribeMembers(
      activeInstitutionId,
      (nextMembers) => {
        setMembers(nextMembers);
      },
      (error) => {
        setMemberError(
          error instanceof Error
            ? `Failed to load institution members: ${error.message}`
            : 'Failed to load institution members.'
        );
      }
    );
    let isCurrentInstitution = true;
    setInvitations([]);
    listInstitutionInvitations(activeInstitutionId)
      .then((nextInvitations) => {
        if (isCurrentInstitution) setInvitations(nextInvitations);
      })
      .catch((error) => {
        if (isCurrentInstitution) {
          setMemberError(error instanceof Error ? error.message : 'Failed to load invitations.');
        }
      });
    return () => {
      isCurrentInstitution = false;
      unsubMembers();
    };
  }, [activeInstitutionId, isInstitutionAdmin, isPlatformOwner, listInstitutionInvitations]);

  if (!activeInstitutionId || !activeInstitution) {
    return (
      <div className="p-6 bg-slate-900 border border-slate-800 rounded-2xl text-xs text-slate-400">
        No active institution selected.
      </div>
    );
  }

  if (!isInstitutionAdmin && !isPlatformOwner) {
    return (
      <div className="p-6 bg-rose-950/40 border border-rose-500/40 rounded-2xl text-xs text-rose-200">
        Only Institution Admins (`INSTITUTION_ADMIN`) can modify Institution Settings and manage institution members.
      </div>
    );
  }

  const normalizedPrefixPreview = settingsForm.qrPrefix.trim().toUpperCase() || 'STAFF';

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrefix = settingsForm.qrPrefix.trim().toUpperCase();
    if (!cleanPrefix || cleanPrefix.length > 32) {
      setSettingsError('Staff QR prefix is required (1 to 32 characters).');
      setNotice(null);
      return;
    }

    setSettingsSaving(true);
    setSettingsError(null);
    setNotice(null);
    try {
      await updateInstitutionSettings({
        qrPrefix: cleanPrefix,
        allowManualOverride: settingsForm.allowManualOverride
      });
      setSettingsForm((prev) => ({ ...prev, qrPrefix: cleanPrefix }));
      setNotice('Institution settings saved successfully.');
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Failed to save institution settings.');
    } finally {
      setSettingsSaving(false);
    }
  };

  const availableDepartments = Array.from(
    new Set<string>([
      ...staffList
        .filter((staff) => staff.status === 'ACTIVE')
        .map((staff) => staff.department.trim())
        .filter(Boolean),
      ...memberForm.managedDepartments
    ])
  ).sort((a, b) => a.localeCompare(b));

  const toggleManagedDepartment = (department: string) => {
    setMemberForm((prev) => {
      const exists = prev.managedDepartments.includes(department);
      return {
        ...prev,
        managedDepartments: exists
          ? prev.managedDepartments.filter((item) => item !== department)
          : [...prev.managedDepartments, department]
      };
    });
  };

  const handleAddCustomDepartment = () => {
    const cleanDept = customDepartmentInput.trim();
    if (!cleanDept || cleanDept.length > 120) return;
    setMemberForm((prev) => ({
      ...prev,
      managedDepartments: prev.managedDepartments.includes(cleanDept)
        ? prev.managedDepartments
        : [...prev.managedDepartments, cleanDept]
    }));
    setCustomDepartmentInput('');
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);

    const normalizedDepartments =
      memberForm.role === 'DEPARTMENT_MANAGER'
        ? normalizeManagedDepartments(memberForm.managedDepartments)
        : [];
    if (memberForm.role === 'DEPARTMENT_MANAGER' && normalizedDepartments.length === 0) {
      setMemberError('Select or enter at least one department for Department Manager.');
      return;
    }

    setMemberBusy(true);
    try {
      const result = await assignInstitutionMember({
        institutionId: activeInstitutionId,
        email: memberForm.email,
        displayName: memberForm.displayName,
        role: memberForm.role,
        ...(memberForm.role === 'DEPARTMENT_MANAGER'
          ? { managedDepartments: normalizedDepartments }
          : {})
      });
      setMemberForm({ email: '', displayName: '', role: 'OPERATOR', managedDepartments: [] });
      setEditingMemberUid(null);
      setCustomDepartmentInput('');
      if (editingMemberUid) {
        setNotice(`Access updated for ${result.email} with role ${result.role}.`);
      } else if (result.status === 'ACTIVE') {
        setNotice(`${result.email} is now an active member with role ${result.role}.`);
      } else {
        setNotice(`Invitation for ${result.email} saved. Ask the recipient to sign in with Microsoft 365 or Google to activate access.`);
      }
      await listInstitutionInvitations(activeInstitutionId).then(setInvitations).catch(() => {});
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : 'Unable to process member invitation.');
    } finally {
      setMemberBusy(false);
    }
  };

  const handleEditMember = (member: InstitutionMember) => {
    if (
      member.uid === user?.uid ||
      (member.role !== 'OPERATOR' && member.role !== 'DEPARTMENT_MANAGER')
    ) {
      return;
    }
    setMemberError(null);
    setNotice(null);
    setMemberForm({
      email: member.email,
      displayName: member.displayName,
      role: member.role,
      managedDepartments: normalizeManagedDepartments(member.managedDepartments)
    });
    setCustomDepartmentInput('');
    setEditingMemberUid(member.uid);
  };

  const handleCancelMemberEdit = () => {
    setMemberForm({ email: '', displayName: '', role: 'OPERATOR', managedDepartments: [] });
    setCustomDepartmentInput('');
    setEditingMemberUid(null);
    setMemberError(null);
  };

  const handleCancelInvitation = async (invitationId: string) => {
    setMemberError(null);
    try {
      await cancelInstitutionInvitation(activeInstitutionId, invitationId);
      setInvitations((current) => current.filter((invitation) => invitation.id !== invitationId));
      setNotice('Invitation cancelled successfully.');
    } catch (error) {
      setMemberError(error instanceof Error ? error.message : 'Unable to cancel invitation.');
    }
  };

  const handleRevokeMember = async (member: InstitutionMember) => {
    if (revokingMemberUid) return;
    setMemberError(null);
    setNotice(null);
    setRevokingMemberUid(member.uid);
    try {
      await revokeInstitutionMember(activeInstitutionId, member.uid);
      setNotice(`Membership access for ${member.email} has been revoked.`);
    } catch (error) {
      setMemberError(
        error instanceof Error ? error.message : 'Failed to revoke institution member access.'
      );
    } finally {
      setRevokingMemberUid(null);
    }
  };

  const activeMembers = members.filter((m) => m.status === 'ACTIVE');
  const inactiveMembers = members.filter((m) => m.status !== 'ACTIVE');

  return (
    <div id="institution-settings-view" className="space-y-6">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 text-white shadow-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">Institution Settings</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Manage core operational settings for your institution.
          </p>
        </div>
        <div className="self-start sm:self-auto px-3 py-1.5 rounded-xl bg-indigo-950/60 border border-indigo-500/30 text-xs">
          <span className="font-mono font-bold text-indigo-300">{activeInstitution.code}</span>
          <span className="text-slate-400 mx-1.5">•</span>
          <span className="font-semibold text-white">{activeInstitution.name}</span>
        </div>
      </div>

      {notice && (
        <div className="p-3.5 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-xs text-emerald-200 flex items-center space-x-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {settingsError && (
        <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3.5 text-xs text-rose-200">
          {settingsError}
        </p>
      )}
      {memberError && (
        <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/40 p-3.5 text-xs text-rose-200">
          {memberError}
        </p>
      )}

      {/* Simplified Institution Settings Form: 2 Core Sections */}
      <form
        id="institution-settings-form"
        onSubmit={handleSaveSettings}
        className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-5 text-xs shadow-lg"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Section 1: Staff QR Identity */}
          <section className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 space-y-3">
            <h3 className="text-sm font-bold text-white flex items-center space-x-2">
              <QrCode className="w-4 h-4 text-indigo-400" />
              <span>Staff QR Identity</span>
            </h3>

            <div>
              <label htmlFor="institution-qr-prefix-input" className="block text-slate-300 font-semibold mb-1.5">
                Staff QR Code Prefix
              </label>
              <input
                id="institution-qr-prefix-input"
                type="text"
                required
                maxLength={32}
                placeholder="e.g. KPMBP"
                value={settingsForm.qrPrefix}
                onChange={(e) => setSettingsForm({ ...settingsForm, qrPrefix: e.target.value.toUpperCase() })}
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2.5 text-white font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div className="p-3 rounded-xl bg-indigo-950/30 border border-indigo-500/20 flex items-center justify-between gap-2">
              <span className="text-slate-400">Sample QR ID:</span>
              <code className="font-mono font-bold text-indigo-300 text-xs">
                {normalizedPrefixPreview}|ST001
              </code>
            </div>

            <p className="text-[11px] leading-relaxed text-slate-400">
              Previously printed QR cards remain compatible and can still be scanned even after changing the prefix.
            </p>
          </section>

          {/* Section 2: Attendance Policy */}
          <section className="p-4 rounded-xl bg-slate-950/50 border border-slate-800 space-y-3 flex flex-col justify-between">
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-white flex items-center space-x-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Attendance Policy</span>
              </h3>

              <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <label
                    htmlFor="institution-manual-override-toggle"
                    className="font-semibold text-white block cursor-pointer"
                  >
                    Allow Manual Attendance Override
                  </label>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Institution Admins can record attendance manually without scanning a QR code. Regular <code className="font-mono text-slate-300">OPERATOR</code> users remain restricted to camera scanning, and all manual actions are logged.
                  </p>
                </div>

                <button
                  id="institution-manual-override-toggle"
                  type="button"
                  role="switch"
                  aria-checked={settingsForm.allowManualOverride}
                  onClick={() =>
                    setSettingsForm((prev) => ({
                      ...prev,
                      allowManualOverride: !prev.allowManualOverride
                    }))
                  }
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    settingsForm.allowManualOverride
                      ? 'bg-emerald-600 border-emerald-500'
                      : 'bg-slate-700 border-slate-600'
                  }`}
                >
                  <span className="sr-only">Allow Manual Attendance Override</span>
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      settingsForm.allowManualOverride ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="text-[11px] text-slate-400">
              Current status:{' '}
              <span className={settingsForm.allowManualOverride ? 'text-emerald-400 font-semibold' : 'text-slate-300 font-semibold'}>
                {settingsForm.allowManualOverride ? 'Active for Institution Admins' : 'Disabled (QR scan only)'}
              </span>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="pt-4 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-[11px] text-slate-400">
            These settings apply only to the active institution: <strong className="text-slate-200">{activeInstitution.name}</strong>.
          </p>
          <button
            id="institution-save-settings-btn"
            type="submit"
            disabled={settingsSaving}
            className="bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-bold px-5 py-2.5 rounded-xl cursor-pointer transition-colors self-start sm:self-auto"
          >
            {settingsSaving ? 'Saving...' : 'Save Changes'}
          </button>
        </div>
      </form>

      {/* Access Requests Review & Approval (Phase 2) */}
      <AccessRequestsPanel
        institutionId={activeInstitutionId}
        institutionName={activeInstitution.name}
        institutionCode={activeInstitution.code}
        currentUserUid={user?.uid || ''}
        staffList={staffList}
        onMembershipApproved={(message) => setNotice(message)}
      />

      {/* Members Management (Operator / Department Manager access follows the appointed person) */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 text-xs shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white flex items-center space-x-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <span>Institution Members & Roles ({members.length})</span>
          </h3>
          <span className="text-[11px] text-slate-400">
            Operators (`OPERATOR`) scan attendance using their own smartphones via an active account.
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleAddMember} className="space-y-2.5 p-3.5 bg-slate-800/50 rounded-xl border border-slate-700/60 self-start">
            <h4 className="font-bold text-white">
              {editingMemberUid ? 'Edit Member Access' : 'Invite / Assign a Member'}
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="sr-only" htmlFor="institution-member-email">Account Email (Microsoft 365 / Google) *</label>
              <input
                id="institution-member-email"
                type="email"
                required
                placeholder="name@institution.edu"
                value={memberForm.email}
                readOnly={Boolean(editingMemberUid)}
                onChange={(e) => setMemberForm({ ...memberForm, email: e.target.value })}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              />
              <select
                id="institution-member-role-select"
                aria-label="Institution member role"
                value={memberForm.role}
                onChange={(e) => {
                  const nextRole = e.target.value as InstitutionRole;
                  setMemberForm((prev) => ({
                    ...prev,
                    role: nextRole,
                    managedDepartments: nextRole === 'DEPARTMENT_MANAGER' ? prev.managedDepartments : []
                  }));
                }}
                className="bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              >
                <option value="OPERATOR">OPERATOR</option>
                <option value="DEPARTMENT_MANAGER">DEPARTMENT_MANAGER (Department Manager)</option>
              </select>
            </div>
            <div>
              <input
                type="text"
                placeholder="Display name (optional)"
                value={memberForm.displayName}
                onChange={(e) => setMemberForm({ ...memberForm, displayName: e.target.value })}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-2 text-white"
              />
            </div>
            {memberForm.role === 'DEPARTMENT_MANAGER' && (
              <div
                id="institution-member-departments-box"
                className="p-3 rounded-lg bg-slate-900/90 border border-indigo-500/30 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-indigo-200 text-[11px]">
                    Managed Departments *
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {memberForm.managedDepartments.length} selected
                  </span>
                </div>
                {availableDepartments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {availableDepartments.map((department) => {
                      const selected = memberForm.managedDepartments.includes(department);
                      return (
                        <button
                          key={department}
                          type="button"
                          aria-pressed={selected}
                          onClick={() => toggleManagedDepartment(department)}
                          className={`rounded-lg border px-2.5 py-1 text-[10px] font-semibold transition-colors cursor-pointer ${
                            selected
                              ? 'border-indigo-400 bg-indigo-600/30 text-indigo-100'
                              : 'border-slate-700 bg-slate-800 text-slate-300 hover:text-white'
                          }`}
                        >
                          {department}
                        </button>
                      );
                    })}
                  </div>
                )}
                <div className="flex items-center gap-1.5">
                  <input
                    id="institution-member-custom-dept-input"
                    type="text"
                    maxLength={120}
                    placeholder="Add department name (e.g., Academic)"
                    value={customDepartmentInput}
                    onChange={(e) => setCustomDepartmentInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddCustomDepartment();
                      }
                    }}
                    className="flex-1 bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-[11px] text-white"
                  />
                  <button
                    id="institution-member-add-dept-btn"
                    type="button"
                    onClick={handleAddCustomDepartment}
                    disabled={!customDepartmentInput.trim()}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] font-semibold text-indigo-300 border border-slate-700 cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  Department Managers can create and manage sessions and QR scans for their selected departments only.
                </p>
              </div>
            )}
            <p className="text-[10px] leading-relaxed text-slate-400">
              UID is matched automatically when the email owner signs in with Microsoft 365 or Google. <code className="font-mono text-amber-300">INSTITUTION_ADMIN</code> appointments are restricted and can only be made by the Platform Owner.
            </p>
            <button
              type="submit"
              disabled={memberBusy}
              className="w-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold py-2 rounded-lg flex items-center justify-center space-x-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>
                {memberBusy
                  ? 'Processing...'
                  : editingMemberUid
                  ? 'Save Member Access'
                  : 'Invite / Assign Role'}
              </span>
            </button>
            {editingMemberUid && (
              <button
                type="button"
                disabled={memberBusy}
                onClick={handleCancelMemberEdit}
                className="w-full rounded-lg border border-slate-600 px-3 py-2 text-slate-300 hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
              >
                Cancel Editing
              </button>
            )}
          </form>

          <div className="space-y-3">
            {invitations.length > 0 && (
              <div className="space-y-2">
                <h4 className="font-bold text-amber-200">Pending Invitations ({invitations.length})</h4>
                {invitations.map((invitation) => (
                  <div key={invitation.id} className="p-2.5 rounded-xl bg-amber-950/20 border border-amber-500/20 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-white truncate">{invitation.displayName}</div>
                      <div className="text-[10px] text-slate-400 truncate">{invitation.email}</div>
                      <div className="text-[10px] font-mono text-amber-200">{invitation.role}</div>
                      {invitation.role === 'DEPARTMENT_MANAGER' && invitation.managedDepartments && invitation.managedDepartments.length > 0 && (
                        <div className="text-[10px] text-indigo-300 truncate">
                          Departments: {invitation.managedDepartments.join(', ')}
                        </div>
                      )}
                    </div>
                    {(invitation.role !== 'INSTITUTION_ADMIN' || isPlatformOwner) && (
                      <button
                        type="button"
                        onClick={() => void handleCancelInvitation(invitation.id)}
                        className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-lg cursor-pointer"
                        title="Cancel invitation"
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-2 max-h-72 overflow-y-auto">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-emerald-300">Active Members ({activeMembers.length})</h4>
              </div>
              {activeMembers.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-slate-400 text-[11px]">
                  No active members in this institution yet.
                </div>
              ) : (
                activeMembers.map((m) => (
                  <div key={m.uid} className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center justify-between gap-2">
                    <div className="overflow-hidden min-w-0">
                      <div className="font-bold text-white truncate">{formatDisplayName(m.displayName)}</div>
                      <div className="text-[10px] text-slate-400 truncate">{m.email}</div>
                      <div className="mt-1 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[10px] font-mono font-semibold text-indigo-300">{m.role}</span>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/30">
                          ACTIVE
                        </span>
                      </div>
                      {m.role === 'DEPARTMENT_MANAGER' && m.managedDepartments && m.managedDepartments.length > 0 && (
                        <div className="mt-1 text-[10px] text-slate-300 truncate">
                          Departments: {m.managedDepartments.join(', ')}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      {m.uid !== user?.uid &&
                        (m.role === 'OPERATOR' || m.role === 'DEPARTMENT_MANAGER') && (
                          <button
                            id={`institution-member-edit-btn-${m.uid}`}
                            type="button"
                            disabled={memberBusy}
                            onClick={() => handleEditMember(m)}
                            className="rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-1 text-[10px] font-semibold text-indigo-200 hover:bg-indigo-500/20 disabled:opacity-50 cursor-pointer"
                            title={`Edit role and department access for ${m.email}`}
                          >
                            Edit Access
                          </button>
                        )}
                      {m.uid !== user?.uid && (m.role !== 'INSTITUTION_ADMIN' || isPlatformOwner) && (
                        <button
                          type="button"
                          disabled={revokingMemberUid === m.uid}
                          onClick={() => void handleRevokeMember(m)}
                          className="p-1.5 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 text-rose-400 rounded-lg cursor-pointer"
                          title="Revoke access"
                        >
                          <Ban className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {inactiveMembers.length > 0 && (
              <div className="space-y-2 max-h-40 overflow-y-auto pt-1 border-t border-slate-800">
                <h4 className="font-bold text-slate-400">Revoked Access ({inactiveMembers.length})</h4>
                {inactiveMembers.map((m) => (
                  <div key={m.uid} className="p-2.5 rounded-xl bg-slate-900/60 border border-slate-800 flex items-center justify-between gap-2 opacity-75">
                    <div className="overflow-hidden min-w-0">
                      <div className="font-semibold text-slate-300 truncate">{formatDisplayName(m.displayName)}</div>
                      <div className="text-[10px] text-slate-500 truncate">{m.email}</div>
                      <div className="text-[10px] font-mono text-rose-300">{m.role} • {m.status}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
