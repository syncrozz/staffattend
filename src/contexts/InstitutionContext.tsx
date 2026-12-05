import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  serverTimestamp
} from 'firebase/firestore';
import {
  app,
  db,
  handleFirestoreError,
  normalizeTimestamp,
  OperationType
} from '../services/firebase';
import { useAuth } from './AuthContext';
import {
  Institution,
  InstitutionAdminAppointment,
  InstitutionMember,
  InstitutionRole,
  InstitutionInvitation,
  InstitutionSettings
} from '../types';
import { resolveInstitutionTimezone } from '../utils/eventDate';
import { normalizeManagedDepartments } from '../utils/departmentManager';
import { extractCallableErrorMessage } from '../services/accessRequestService';

const functions = getFunctions(app, 'asia-southeast1');

const ACTIVE_INSTITUTION_STORAGE_KEY = 'staffattend_active_institution_v2';

interface InstitutionContextValue {
  activeInstitutionId: string | null;
  activeInstitution: Institution | null;
  activeSettings: InstitutionSettings | null;
  activeMember: InstitutionMember | null;
  effectiveRole: InstitutionRole | null;
  isInstitutionAdmin: boolean;
  isDepartmentManager: boolean;
  isOperatorOnly: boolean;
  isLegacyViewer: boolean;
  isInstitutionSuspended: boolean;
  canViewOperationalData: boolean;
  managedDepartments: string[];
  isOperator: boolean;
  isViewer: boolean;
  allInstitutions: Institution[];
  institutionReady: boolean;
  selectInstitution: (institutionId: string) => void;
  createInstitution: (input: { name: string; code: string; domain?: string; defaultEmailDomain?: string }) => Promise<string>;
  toggleInstitutionStatus: (institutionId: string, status: 'ACTIVE' | 'SUSPENDED') => Promise<void>;
  assignInstitutionMember: (input: {
    institutionId: string;
    email: string;
    displayName: string;
    role: InstitutionRole;
    managedDepartments?: string[] | null;
  }) => Promise<{ status: 'ACTIVE' | 'PENDING'; email: string; role: InstitutionRole }>;
  appointInstitutionAdmin: (input: {
    institutionId: string;
    email: string;
    displayName?: string;
  }) => Promise<{ status: 'ACTIVE' | 'PENDING'; email: string; role: 'INSTITUTION_ADMIN'; acceptedUid: string | null }>;
  listInstitutionAdminAppointments: (institutionId?: string) => Promise<InstitutionAdminAppointment[]>;
  revokeInstitutionAdminAppointment: (institutionId: string, appointmentId: string) => Promise<{ status: 'REVOKED'; revokedUid: string | null }>;
  deleteInstitutionAdminAppointment: (institutionId: string, appointmentId: string) => Promise<void>;
  listInstitutionInvitations: (institutionId: string) => Promise<InstitutionInvitation[]>;
  cancelInstitutionInvitation: (institutionId: string, invitationId: string) => Promise<void>;
  revokeInstitutionMember: (institutionId: string, uid: string) => Promise<void>;
  updateInstitutionSettings: (settings: Partial<InstitutionSettings>) => Promise<void>;
}

const InstitutionContext = createContext<InstitutionContextValue | undefined>(undefined);

export const InstitutionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    authReady,
    activeSignInProvider,
    isPlatformOwner,
    memberships,
    membershipsLoaded,
    reconcileMembershipAccess
  } = useAuth();

  const [activeInstitutionId, setActiveInstitutionId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_INSTITUTION_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [activeInstitution, setActiveInstitution] = useState<Institution | null>(null);
  const [activeSettings, setActiveSettings] = useState<InstitutionSettings | null>(null);
  const [activeMember, setActiveMember] = useState<InstitutionMember | null>(null);
  const [activeMemberLoaded, setActiveMemberLoaded] = useState<boolean>(false);
  const [allInstitutions, setAllInstitutions] = useState<Institution[]>([]);
  const [institutionReady, setInstitutionReady] = useState<boolean>(false);
  const reconciledKeyRef = React.useRef<string | null>(null);

  // Platform owners can list all institutions
  useEffect(() => {
    if (!authReady || !user || !isPlatformOwner) {
      setAllInstitutions([]);
      return;
    }

    const unsub = onSnapshot(
      query(collection(db, 'institutions'), where('status', 'in', ['ACTIVE', 'SUSPENDED'])),
      (snap) => {
        const list: Institution[] = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data();
          list.push({
            id: d.id,
            slug: typeof d.slug === 'string' && d.slug ? d.slug : d.id,
            name: d.name,
            code: d.code,
            domain: d.domain,
            status: d.status,
            createdByUid: d.createdByUid,
            createdAt: normalizeTimestamp(d.createdAt),
            updatedAt: normalizeTimestamp(d.updatedAt)
          });
        });
        list.sort((a, b) => a.name.localeCompare(b.name));
        setAllInstitutions(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, 'institutions');
      }
    );

    return () => unsub();
  }, [authReady, user, isPlatformOwner]);

  // Select active institution automatically from memberships or platform institutions
  useEffect(() => {
    if (!authReady || !membershipsLoaded) return;

    if (!user) {
      setActiveInstitutionId(null);
      setActiveInstitution(null);
      setActiveSettings(null);
      setActiveMember(null);
      setInstitutionReady(true);
      return;
    }

    const availableIds = new Set<string>([
      ...memberships.map((m) => m.institutionId),
      ...allInstitutions.map((i) => i.id)
    ]);

    if (activeInstitutionId && availableIds.has(activeInstitutionId)) {
      setInstitutionReady(true);
      return;
    }

    if (memberships.length > 0) {
      const preferredMembership =
        memberships.find((m) => m.role !== 'VIEWER') || memberships[0];
      const nextId = preferredMembership.institutionId;
      setActiveInstitutionId(nextId);
      try {
        localStorage.setItem(ACTIVE_INSTITUTION_STORAGE_KEY, nextId);
      } catch {}
    } else if (isPlatformOwner && allInstitutions.length > 0) {
      const nextId = allInstitutions[0].id;
      setActiveInstitutionId(nextId);
      try {
        localStorage.setItem(ACTIVE_INSTITUTION_STORAGE_KEY, nextId);
      } catch {}
    } else {
      setActiveInstitutionId(null);
      try {
        localStorage.removeItem(ACTIVE_INSTITUTION_STORAGE_KEY);
      } catch {}
    }

    setInstitutionReady(true);
  }, [authReady, membershipsLoaded, user, memberships, allInstitutions, activeInstitutionId, isPlatformOwner]);

  const selectedMembershipSummary = memberships.find(
    (m) => m.institutionId === activeInstitutionId && m.status === 'ACTIVE'
  );
  const knownLegacyViewerSummary = Boolean(
    !isPlatformOwner && selectedMembershipSummary?.role === 'VIEWER'
  );

  // Subscribe to active institution, settings, and authoritative member record
  useEffect(() => {
    setActiveInstitution(null);
    setActiveSettings(null);
    setActiveMember(null);
    setActiveMemberLoaded(false);

    if (!user || !activeInstitutionId) {
      return;
    }

    let unsubInst: () => void = () => {};
    let unsubSettings: () => void = () => {};

    if (knownLegacyViewerSummary) {
      setActiveInstitution(null);
      setActiveSettings(null);
    } else {
      unsubInst = onSnapshot(
        doc(db, 'institutions', activeInstitutionId),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setActiveInstitution({
              id: d.id,
              slug: typeof d.slug === 'string' && d.slug ? d.slug : d.id,
              name: d.name,
              code: d.code,
              domain: d.domain,
              status: d.status,
              createdByUid: d.createdByUid,
              createdAt: normalizeTimestamp(d.createdAt),
              updatedAt: normalizeTimestamp(d.updatedAt)
            });
          } else {
            setActiveInstitution(null);
          }
        },
        (error) => {
          console.warn('Institution listener notice:', error);
          setActiveInstitution(null);
        }
      );

      unsubSettings = onSnapshot(
        doc(db, 'institutions', activeInstitutionId, 'settings', 'general'),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setActiveSettings({
              institutionId: d.institutionId,
              defaultEmailDomain: d.defaultEmailDomain,
              avatarBaseUrl: d.avatarBaseUrl,
              qrPrefix: d.qrPrefix || 'STAFF',
              allowManualOverride: Boolean(d.allowManualOverride),
              requireAuthorizedDevice: Boolean(d.requireAuthorizedDevice),
              timezone: d.timezone || 'Asia/Kuala_Lumpur',
              updatedByUid: d.updatedByUid,
              updatedAt: normalizeTimestamp(d.updatedAt)
            });
          } else {
            setActiveSettings(null);
          }
        },
        (error) => {
          console.warn('Settings listener notice:', error);
          setActiveSettings(null);
        }
      );
    }

    const unsubMember = onSnapshot(
      doc(db, 'institutions', activeInstitutionId, 'members', user.uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          const memberUid = typeof d.uid === 'string' && d.uid ? d.uid : snap.id;
          if (d.status === 'ACTIVE' && memberUid === user.uid) {
            setActiveMember({
              uid: memberUid,
              institutionId: d.institutionId || activeInstitutionId,
              email: d.email,
              displayName: d.displayName,
              role: d.role,
              status: d.status,
              managedDepartments: Array.isArray(d.managedDepartments) ? d.managedDepartments : null,
              assignedByUid: d.assignedByUid,
              createdAt: normalizeTimestamp(d.createdAt),
              updatedAt: normalizeTimestamp(d.updatedAt)
            });
          } else {
            setActiveMember(null);
          }
        } else {
          setActiveMember(null);
        }
        setActiveMemberLoaded(true);
      },
      () => {
        setActiveMember(null);
        setActiveMemberLoaded(true);
      }
    );

    return () => {
      unsubInst();
      unsubSettings();
      unsubMember();
    };
  }, [user, activeInstitutionId, knownLegacyViewerSummary]);

  // If user's membership summary indicates active INSTITUTION_ADMIN via Google but canonical member doc is missing or stale,
  // request server-authoritative reconciliation (server verifies ACCEPTED appointment before repairing docs).
  useEffect(() => {
    if (
      !user ||
      !activeInstitutionId ||
      !activeMemberLoaded ||
      activeSignInProvider !== 'google.com'
    ) {
      return;
    }

    const activeSummary = memberships.find(
      (m) => m.institutionId === activeInstitutionId && m.status === 'ACTIVE'
    );
    const hasCanonicalAdminMember =
      activeMember?.status === 'ACTIVE' &&
      activeMember.uid === user.uid &&
      activeMember.role === 'INSTITUTION_ADMIN';

    if (activeSummary?.role === 'INSTITUTION_ADMIN' && !hasCanonicalAdminMember) {
      const attemptKey = `${user.uid}:${activeInstitutionId}`;
      if (reconciledKeyRef.current !== attemptKey) {
        reconciledKeyRef.current = attemptKey;
        void reconcileMembershipAccess();
      }
    }
  }, [
    user,
    activeInstitutionId,
    activeMemberLoaded,
    activeMember,
    memberships,
    activeSignInProvider,
    reconcileMembershipAccess
  ]);

  const selectInstitution = useCallback((institutionId: string) => {
    setActiveInstitutionId(institutionId);
    try {
      localStorage.setItem(ACTIVE_INSTITUTION_STORAGE_KEY, institutionId);
    } catch {}
  }, []);

  const createInstitution = useCallback(
    async (input: {
      name: string;
      code: string;
      domain?: string;
      defaultEmailDomain?: string;
    }): Promise<string> => {
      if (!user || !isPlatformOwner) {
        throw new Error('Only a verified Platform Owner can create institutions.');
      }

      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Institution name must be at least 2 characters.');
      }

      const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const instId = cleanCode.toLowerCase();
      if (!instId || instId.length < 2) {
        throw new Error('Institution code must be at least 2 alphanumeric characters.');
      }

      const instRef = doc(db, 'institutions', instId);
      const settingsRef = doc(db, 'institutions', instId, 'settings', 'general');
      const memberRef = doc(db, 'institutions', instId, 'members', user.uid);
      const userMembershipRef = doc(db, 'users', user.uid, 'memberships', instId);

      const [instSnap, memberSnap, userMembershipSnap] = await Promise.all([
        getDoc(instRef),
        getDoc(memberRef).catch(() => null),
        getDoc(userMembershipRef).catch(() => null)
      ]);

      if (instSnap.exists()) {
        const existingStatus = instSnap.data().status || 'UNKNOWN';
        throw new Error(
          `An institution with code "${cleanCode}" already exists (status: ${existingStatus}). Select the existing institution to manage its status.`
        );
      }

      if (allInstitutions.some((inst) => (inst.slug || inst.id).toLowerCase() === instId)) {
        throw new Error(`Institution slug "${instId}" is already in use by another institution.`);
      }

      const batch = writeBatch(db);

      batch.set(instRef, {
        id: instId,
        slug: instId,
        name: trimmedName.slice(0, 150),
        code: cleanCode.slice(0, 32),
        ...(input.domain ? { domain: input.domain.trim().slice(0, 150) } : {}),
        status: 'ACTIVE',
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      batch.set(settingsRef, {
        institutionId: instId,
        ...(input.defaultEmailDomain ? { defaultEmailDomain: input.defaultEmailDomain.trim().slice(0, 150) } : {}),
        qrPrefix: 'STAFF',
        allowManualOverride: true,
        requireAuthorizedDevice: false,
        timezone: resolveInstitutionTimezone({
          institution: { domain: input.domain, code: cleanCode, name: trimmedName }
        }),
        updatedByUid: user.uid,
        updatedAt: serverTimestamp()
      });

      // Creator Platform Owner becomes initial INSTITUTION_ADMIN so they can manage tenant data safely.
      // Note: Firestore rules deny client-side updates on `members` and `users/{uid}/memberships` (`allow update: if false`).
      // If an institution document was previously deleted manually from the console leaving orphaned
      // ACTIVE INSTITUTION_ADMIN docs behind, skip overwriting them so the batch create succeeds cleanly.
      const email = (user.email || '').toLowerCase();
      const displayName = (user.displayName || email.split('@')[0] || 'Admin').slice(0, 120);

      if (memberSnap?.exists()) {
        const existingMember = memberSnap.data();
        if (existingMember.role !== 'INSTITUTION_ADMIN' || existingMember.status !== 'ACTIVE') {
          throw new Error(
            `An orphaned member record already exists at institutions/${instId}/members/${user.uid}. Remove it in Firestore or choose a different institution code.`
          );
        }
      } else {
        batch.set(memberRef, {
          uid: user.uid,
          institutionId: instId,
          email,
          displayName,
          role: 'INSTITUTION_ADMIN',
          status: 'ACTIVE',
          assignedByUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      }

      if (userMembershipSnap?.exists()) {
        const existingMembership = userMembershipSnap.data();
        if (existingMembership.role !== 'INSTITUTION_ADMIN' || existingMembership.status !== 'ACTIVE') {
          throw new Error(
            `An orphaned membership record already exists at users/${user.uid}/memberships/${instId}. Remove it in Firestore or choose a different institution code.`
          );
        }
      } else {
        batch.set(userMembershipRef, {
          uid: user.uid,
          institutionId: instId,
          institutionName: trimmedName.slice(0, 150),
          institutionCode: cleanCode.slice(0, 32),
          role: 'INSTITUTION_ADMIN',
          status: 'ACTIVE',
          updatedAt: serverTimestamp()
        });
      }

      try {
        await batch.commit();
        selectInstitution(instId);
        return instId;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `institutions/${instId}`);
      }
    },
    [user, isPlatformOwner, allInstitutions, selectInstitution]
  );

  const toggleInstitutionStatus = useCallback(
    async (institutionId: string, status: 'ACTIVE' | 'SUSPENDED') => {
      if (!user || !isPlatformOwner) throw new Error('Platform Owner access is required.');
      try {
        await updateDoc(doc(db, 'institutions', institutionId), {
          status,
          updatedAt: serverTimestamp()
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `institutions/${institutionId}`);
      }
    },
    [user, isPlatformOwner]
  );

  const assignInstitutionMember = useCallback(
    async (input: {
      institutionId: string;
      email: string;
      displayName: string;
      role: InstitutionRole;
      managedDepartments?: string[] | null;
    }): Promise<{ status: 'ACTIVE' | 'PENDING'; email: string; role: InstitutionRole }> => {
      if (!user) throw new Error('Please sign in first.');
      try {
        const invite = httpsCallable<
          {
            institutionId: string;
            email: string;
            displayName: string;
            role: InstitutionRole;
            managedDepartments?: string[] | null;
          },
          { status: 'ACTIVE' | 'PENDING'; email: string; role: InstitutionRole }
        >(functions, 'createInstitutionInvitation');
        const result = await invite(input);
        return result.data;
      } catch (error) {
        throw error instanceof Error ? error : new Error('Unable to process member invitation.');
      }
    },
    [user]
  );

  const appointInstitutionAdmin = useCallback(
    async (input: {
      institutionId: string;
      email: string;
      displayName?: string;
    }): Promise<{ status: 'ACTIVE' | 'PENDING'; email: string; role: 'INSTITUTION_ADMIN'; acceptedUid: string | null }> => {
      if (!user || !isPlatformOwner) {
        throw new Error('Only a verified Platform Owner can appoint an Institution Admin.');
      }
      const appoint = httpsCallable<
        { institutionId: string; email: string; displayName?: string },
        { status: 'ACTIVE' | 'PENDING'; email: string; role: 'INSTITUTION_ADMIN'; acceptedUid: string | null }
      >(functions, 'appointInstitutionAdmin');
      const result = await appoint(input);
      return result.data;
    },
    [user, isPlatformOwner]
  );

  const listInstitutionAdminAppointments = useCallback(
    async (institutionId?: string): Promise<InstitutionAdminAppointment[]> => {
      if (!user || !isPlatformOwner) {
        throw new Error('Only a verified Platform Owner can view the appointments list.');
      }
      const list = httpsCallable<
        { institutionId?: string },
        { appointments: InstitutionAdminAppointment[] }
      >(functions, 'listInstitutionAdminAppointments');
      const result = await list(institutionId ? { institutionId } : {});
      return result.data.appointments;
    },
    [user, isPlatformOwner]
  );

  const revokeInstitutionAdminAppointment = useCallback(
    async (institutionId: string, appointmentId: string): Promise<{ status: 'REVOKED'; revokedUid: string | null }> => {
      if (!user || !isPlatformOwner) {
        throw new Error('Only a verified Platform Owner can revoke appointments.');
      }
      const revoke = httpsCallable<
        { institutionId: string; appointmentId: string },
        { status: 'REVOKED'; revokedUid: string | null }
      >(functions, 'revokeInstitutionAdminAppointment');
      const result = await revoke({ institutionId, appointmentId });
      return result.data;
    },
    [user, isPlatformOwner]
  );

  const deleteInstitutionAdminAppointment = useCallback(
    async (institutionId: string, appointmentId: string): Promise<void> => {
      if (!user || !isPlatformOwner) {
        throw new Error('Only a verified Platform Owner can delete appointments.');
      }
      const remove = httpsCallable<{ institutionId: string; appointmentId: string }, { status: 'DELETED' }>(
        functions,
        'deleteInstitutionAdminAppointment'
      );
      await remove({ institutionId, appointmentId });
    },
    [user, isPlatformOwner]
  );

  const listInstitutionInvitations = useCallback(async (institutionId: string) => {
    const list = httpsCallable<{ institutionId: string }, { invitations: InstitutionInvitation[] }>(
      functions,
      'listInstitutionInvitations'
    );
    const result = await list({ institutionId });
    return result.data.invitations;
  }, []);

  const cancelInstitutionInvitation = useCallback(async (institutionId: string, invitationId: string) => {
    const cancel = httpsCallable<
      { institutionId: string; invitationId: string },
      { status: 'REVOKED' }
    >(functions, 'cancelInstitutionInvitation');
    await cancel({ institutionId, invitationId });
  }, []);

  const revokeInstitutionMember = useCallback(
    async (institutionId: string, uid: string) => {
      if (!user) throw new Error('Please sign in first.');
      try {
        const revoke = httpsCallable<
          { institutionId: string; uid: string },
          {
            status: 'REVOKED';
            uid: string;
            institutionId: string;
            role: InstitutionRole | null;
            alreadyRevoked?: boolean;
          }
        >(functions, 'revokeInstitutionMember');
        await revoke({ institutionId, uid });
      } catch (error) {
        throw new Error(
          extractCallableErrorMessage(error, 'Failed to revoke institution member access.')
        );
      }
    },
    [user]
  );

  const updateInstitutionSettings = useCallback(
    async (settingsPatch: Partial<InstitutionSettings>) => {
      if (!user || !activeInstitutionId) throw new Error('No active institution.');
      const ref = doc(db, 'institutions', activeInstitutionId, 'settings', 'general');
      const resolvedTimezone = resolveInstitutionTimezone({
        institution: activeInstitution,
        settingsTimezone: settingsPatch.timezone ?? activeSettings?.timezone
      });
      const payload = {
        institutionId: activeInstitutionId,
        qrPrefix: settingsPatch.qrPrefix ?? activeSettings?.qrPrefix ?? 'STAFF',
        allowManualOverride: settingsPatch.allowManualOverride ?? activeSettings?.allowManualOverride ?? true,
        requireAuthorizedDevice: settingsPatch.requireAuthorizedDevice ?? activeSettings?.requireAuthorizedDevice ?? false,
        timezone: resolvedTimezone,
        ...(settingsPatch.defaultEmailDomain !== undefined
          ? { defaultEmailDomain: settingsPatch.defaultEmailDomain }
          : activeSettings?.defaultEmailDomain
          ? { defaultEmailDomain: activeSettings.defaultEmailDomain }
          : {}),
        ...(settingsPatch.avatarBaseUrl !== undefined
          ? { avatarBaseUrl: settingsPatch.avatarBaseUrl }
          : activeSettings?.avatarBaseUrl
          ? { avatarBaseUrl: activeSettings.avatarBaseUrl }
          : {}),
        updatedByUid: user.uid,
        updatedAt: serverTimestamp()
      };

      try {
        await setDoc(ref, payload);
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `institutions/${activeInstitutionId}/settings/general`);
      }
    },
    [user, activeInstitutionId, activeInstitution, activeSettings]
  );

  const matchedInstitution =
    activeInstitutionId && activeInstitution?.id === activeInstitutionId
      ? activeInstitution
      : null;
  const matchedSettings =
    activeInstitutionId && activeSettings?.institutionId === activeInstitutionId
      ? activeSettings
      : null;
  const matchedMember =
    user &&
    activeInstitutionId &&
    activeMemberLoaded &&
    activeMember?.institutionId === activeInstitutionId &&
    activeMember.uid === user.uid
      ? activeMember
      : null;

  const activeMembershipSummary = memberships.find(
    (m) => m.institutionId === activeInstitutionId && m.status === 'ACTIVE'
  );
  const isLegacyViewer =
    !isPlatformOwner &&
    (matchedMember?.role === 'VIEWER' ||
      (!matchedMember && activeMembershipSummary?.role === 'VIEWER'));
  const isInstitutionActive = matchedInstitution?.status === 'ACTIVE';
  const isInstitutionSuspended = Boolean(matchedInstitution && matchedInstitution.status === 'SUSPENDED');
  const effectiveRole: InstitutionRole | null = isLegacyViewer
    ? 'VIEWER'
    : isInstitutionActive && matchedMember?.status === 'ACTIVE' && matchedMember.role !== 'VIEWER'
    ? matchedMember.role
    : null;
  const isInstitutionAdmin = effectiveRole === 'INSTITUTION_ADMIN' && isInstitutionActive;
  const isDepartmentManager = effectiveRole === 'DEPARTMENT_MANAGER' && isInstitutionActive;
  const isOperatorOnly = effectiveRole === 'OPERATOR' && isInstitutionActive;
  const managedDepartments = isDepartmentManager
    ? normalizeManagedDepartments(matchedMember?.managedDepartments)
    : [];
  const isOperator =
    isInstitutionActive &&
    (effectiveRole === 'INSTITUTION_ADMIN' ||
      effectiveRole === 'DEPARTMENT_MANAGER' ||
      effectiveRole === 'OPERATOR');
  const canViewOperationalData =
    isInstitutionActive &&
    (effectiveRole === 'INSTITUTION_ADMIN' || effectiveRole === 'DEPARTMENT_MANAGER');
  // Legacy VIEWER is explicitly excluded from operational reads.
  const isViewer =
    isInstitutionActive &&
    (effectiveRole === 'INSTITUTION_ADMIN' ||
      effectiveRole === 'DEPARTMENT_MANAGER' ||
      effectiveRole === 'OPERATOR');

  return (
    <InstitutionContext.Provider
      value={{
        activeInstitutionId,
        activeInstitution: matchedInstitution,
        activeSettings: matchedSettings,
        activeMember: matchedMember,
        effectiveRole,
        isInstitutionAdmin,
        isDepartmentManager,
        isOperatorOnly,
        isLegacyViewer,
        isInstitutionSuspended,
        canViewOperationalData,
        managedDepartments,
        isOperator,
        isViewer,
        allInstitutions,
        institutionReady,
        selectInstitution,
        createInstitution,
        toggleInstitutionStatus,
        assignInstitutionMember,
        appointInstitutionAdmin,
        listInstitutionAdminAppointments,
        revokeInstitutionAdminAppointment,
        deleteInstitutionAdminAppointment,
        listInstitutionInvitations,
        cancelInstitutionInvitation,
        revokeInstitutionMember,
        updateInstitutionSettings
      }}
    >
      {children}
    </InstitutionContext.Provider>
  );
};

export function useInstitution(): InstitutionContextValue {
  const ctx = useContext(InstitutionContext);
  if (!ctx) throw new Error('useInstitution must be used inside InstitutionProvider');
  return ctx;
}
