import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { User, onAuthStateChanged, signInWithPopup, linkWithPopup, signOut } from 'firebase/auth';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  onSnapshot,
  query,
  where,
  serverTimestamp
} from 'firebase/firestore';
import {
  app,
  auth,
  authInitError,
  db,
  googleProvider,
  microsoftProvider,
  validateAuthenticatedConnection,
  handleFirestoreError,
  normalizeTimestamp,
  OperationType
} from '../services/firebase';
import { PlatformOwner, UserMembershipSummary } from '../types';
import {
  ApprovedAuthProviderId,
  extractLinkedApprovedProviders,
  getMicrosoftAuthEnabled,
  isApprovedAuthProvider,
  isPlatformOwnerBootstrapEligible,
  mapAuthError,
  verifyAuthenticatedIdentity
} from '../utils/authIdentity';

const functions = getFunctions(app, 'asia-southeast1');

export const APPROVED_PLATFORM_OWNER_EMAILS = new Set([
  'khaikerr@gmail.com',
  'festivalseni.kpmbp@gmail.com'
]);

export interface LinkFeedback {
  type: 'success' | 'info' | 'error';
  message: string;
}

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isSigningIn: boolean;
  signingInProvider: ApprovedAuthProviderId | null;
  authError: string | null;
  authConflictRecovery: boolean;
  invitationClaimError: string | null;
  googleAdminClaimRequired: boolean;
  activeSignInProvider: ApprovedAuthProviderId | null;
  linkedProviders: ApprovedAuthProviderId[];
  isLinkingMicrosoft: boolean;
  linkFeedback: LinkFeedback | null;
  platformOwner: PlatformOwner | null;
  isPlatformOwner: boolean;
  memberships: UserMembershipSummary[];
  membershipsLoaded: boolean;
  signInWithMicrosoft: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  linkMicrosoftAccount: () => Promise<void>;
  reconcileMembershipAccess: () => Promise<void>;
  clearLinkFeedback: () => void;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(!auth);
  const [signingInProvider, setSigningInProvider] = useState<ApprovedAuthProviderId | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authConflictRecovery, setAuthConflictRecovery] = useState<boolean>(false);
  const [invitationClaimError, setInvitationClaimError] = useState<string | null>(null);
  const [googleAdminClaimRequired, setGoogleAdminClaimRequired] = useState<boolean>(false);
  const [activeSignInProvider, setActiveSignInProvider] = useState<ApprovedAuthProviderId | null>(null);
  const [linkedProviders, setLinkedProviders] = useState<ApprovedAuthProviderId[]>([]);
  const [isLinkingMicrosoft, setIsLinkingMicrosoft] = useState<boolean>(false);
  const [linkFeedback, setLinkFeedback] = useState<LinkFeedback | null>(null);
  const [platformOwner, setPlatformOwner] = useState<PlatformOwner | null>(null);
  const [memberships, setMemberships] = useState<UserMembershipSummary[]>([]);
  const [membershipsLoaded, setMembershipsLoaded] = useState<boolean>(!auth);

  const claimPendingInvitations = useCallback(async () => {
    try {
      const claimInvitations = httpsCallable<
        unknown,
        { claimedCount: number; skippedGoogleOnlyAdminCount?: number }
      >(functions, 'claimInstitutionInvitations');
      const result = await claimInvitations({});
      setInvitationClaimError(null);
      setGoogleAdminClaimRequired(Boolean((result.data?.skippedGoogleOnlyAdminCount || 0) > 0));
    } catch (err) {
      console.warn('Institution invitation claim notice:', err);
      setGoogleAdminClaimRequired(false);
      setInvitationClaimError('Unable to verify invitations yet. Reload the page to try again.');
    }
  }, []);

  useEffect(() => {
    if (!auth) {
      setAuthReady(true);
      setMembershipsLoaded(true);
      return;
    }

    let unsubMemberships: (() => void) | null = null;
    let unsubOwner: (() => void) | null = null;
    let cancelled = false;

    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubMemberships) {
        unsubMemberships();
        unsubMemberships = null;
      }
      if (unsubOwner) {
        unsubOwner();
        unsubOwner = null;
      }

      if (!firebaseUser) {
        setUser(null);
        setPlatformOwner(null);
        setMemberships([]);
        setActiveSignInProvider(null);
        setLinkedProviders([]);
        setInvitationClaimError(null);
        setGoogleAdminClaimRequired(false);
        setLinkFeedback(null);
        setMembershipsLoaded(true);
        setAuthReady(true);
        return;
      }

      let tokenSignInProvider: string | null = null;
      try {
        const tokenResult = await firebaseUser.getIdTokenResult();
        tokenSignInProvider = tokenResult.signInProvider ?? null;
      } catch {
        tokenSignInProvider = null;
      }

      if (cancelled) return;

      const verification = verifyAuthenticatedIdentity(firebaseUser, tokenSignInProvider);
      if (verification.valid === false || 'message' in verification) {
        setAuthError('message' in verification ? verification.message : 'Account verification failed.');
        setAuthConflictRecovery(false);
        await signOut(auth).catch(() => {});
        setUser(null);
        setPlatformOwner(null);
        setMemberships([]);
        setActiveSignInProvider(null);
        setLinkedProviders([]);
        setMembershipsLoaded(true);
        setAuthReady(true);
        return;
      }

      setUser(firebaseUser);
      setActiveSignInProvider(verification.activeProvider);
      setLinkedProviders(verification.linkedProviders);
      setAuthError(null);
      setAuthConflictRecovery(false);
      setInvitationClaimError(null);
      setGoogleAdminClaimRequired(false);
      setMembershipsLoaded(false);

      const normalizedEmail = verification.email;
      const displayName = (firebaseUser.displayName || normalizedEmail.split('@')[0] || 'User').slice(0, 120);

      // Validate Firestore connectivity once authenticated
      validateAuthenticatedConnection(firebaseUser.uid).catch(() => {});

      // Sync own user profile record (/users/{uid})
      const userDocRef = doc(db, 'users', firebaseUser.uid);
      try {
        await setDoc(
          userDocRef,
          {
            uid: firebaseUser.uid,
            email: normalizedEmail,
            displayName,
            ...(firebaseUser.photoURL ? { photoURL: firebaseUser.photoURL.slice(0, 500) } : {}),
            updatedAt: serverTimestamp()
          },
          { merge: true }
        );
      } catch (err) {
        console.warn('User profile sync warning:', err);
      }

      // Claim invitations only after Firebase confirms this verified identity.
      await claimPendingInvitations();
      if (cancelled) return;

      // Dual Platform Owner verified UID bootstrap + Firestore-enforced resolution.
      // Strictly restricted to verified Google sign-in + allowlist; Microsoft sign-in cannot bootstrap Platform Owner.
      const ownerEligible = isPlatformOwnerBootstrapEligible({
        email: normalizedEmail,
        emailVerified: firebaseUser.emailVerified,
        signInProvider: verification.activeProvider,
        allowlistedEmails: APPROVED_PLATFORM_OWNER_EMAILS
      });

      const ownerDocRef = doc(db, 'platformOwners', firebaseUser.uid);
      if (ownerEligible) {
        try {
          const ownerSnap = await getDoc(ownerDocRef);
          if (!ownerSnap.exists()) {
            await setDoc(ownerDocRef, {
              uid: firebaseUser.uid,
              email: normalizedEmail,
              displayName,
              role: 'PLATFORM_OWNER',
              status: 'ACTIVE',
              createdAt: serverTimestamp(),
              lastLoginAt: serverTimestamp()
            });
          } else {
            await updateDoc(ownerDocRef, {
              displayName,
              lastLoginAt: serverTimestamp()
            });
          }
        } catch (err) {
          console.warn('Platform owner bootstrap/sync notice:', err);
        }

        // Subscribe strictly to the authoritative /platformOwners/{uid} record for eligible Google owners
        unsubOwner = onSnapshot(
          ownerDocRef,
          (snap) => {
            if (snap.exists()) {
              const data = snap.data();
              if (data.role === 'PLATFORM_OWNER' && data.status === 'ACTIVE' && data.uid === firebaseUser.uid) {
                setPlatformOwner({
                  uid: data.uid,
                  email: data.email,
                  displayName: data.displayName,
                  role: 'PLATFORM_OWNER',
                  status: 'ACTIVE',
                  createdAt: normalizeTimestamp(data.createdAt),
                  lastLoginAt: data.lastLoginAt ? normalizeTimestamp(data.lastLoginAt) : undefined
                });
              } else {
                setPlatformOwner(null);
              }
            } else {
              setPlatformOwner(null);
            }
          },
          () => {
            // Non-owners receive PERMISSION_DENIED on /platformOwners/{theirUid} — expected under Default Deny
            setPlatformOwner(null);
          }
        );
      } else {
        setPlatformOwner(null);
      }

      // Subscribe strictly to user's own membership index (/users/{uid}/memberships)
      const membershipsColRef = query(
        collection(db, 'users', firebaseUser.uid, 'memberships'),
        where('uid', '==', firebaseUser.uid)
      );
      unsubMemberships = onSnapshot(
        membershipsColRef,
        (snapshot) => {
          const list: UserMembershipSummary[] = [];
          snapshot.forEach((docSnap) => {
            const d = docSnap.data();
            if (d.status === 'ACTIVE') {
              list.push({
                uid: d.uid,
                institutionId: d.institutionId,
                institutionName: d.institutionName,
                institutionCode: d.institutionCode,
                role: d.role,
                status: d.status,
                managedDepartments: Array.isArray(d.managedDepartments) ? d.managedDepartments : null,
                updatedAt: normalizeTimestamp(d.updatedAt)
              });
            }
          });
          setMemberships(list);
          setMembershipsLoaded(true);
          setAuthReady(true);
        },
        (error) => {
          setMemberships([]);
          setMembershipsLoaded(true);
          setAuthReady(true);
          handleFirestoreError(error, OperationType.LIST, `users/${firebaseUser.uid}/memberships`);
        }
      );
    });

    return () => {
      cancelled = true;
      unsubAuth();
      if (unsubMemberships) unsubMemberships();
      if (unsubOwner) unsubOwner();
    };
  }, [claimPendingInvitations]);

  const signInWithProvider = useCallback(async (providerId: ApprovedAuthProviderId) => {
    if (!auth) {
      setAuthError(
        authInitError ||
          'Firebase Authentication could not be initialized from firebase-applet-config.json.'
      );
      setAuthConflictRecovery(false);
      return;
    }

    setSigningInProvider(providerId);
    setAuthError(null);
    setAuthConflictRecovery(false);

    try {
      const oauthProvider = providerId === 'microsoft.com' ? microsoftProvider : googleProvider;
      await signInWithPopup(auth, oauthProvider);
    } catch (error) {
      const mapped = mapAuthError(error, providerId, 'signin');
      setAuthError(mapped.message);
      setAuthConflictRecovery(mapped.isAccountConflict);
    } finally {
      setSigningInProvider(null);
    }
  }, []);

  const signInWithMicrosoft = useCallback(async () => {
    if (!getMicrosoftAuthEnabled()) {
      return;
    }
    await signInWithProvider('microsoft.com');
  }, [signInWithProvider]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithProvider('google.com');
  }, [signInWithProvider]);

  const linkMicrosoftAccount = useCallback(async () => {
    if (!getMicrosoftAuthEnabled()) {
      return;
    }
    if (!auth || !auth.currentUser) {
      setLinkFeedback({
        type: 'error',
        message: 'Please sign in first before linking a Microsoft 365 account.'
      });
      return;
    }

    const currentProviders = extractLinkedApprovedProviders(auth.currentUser.providerData);
    if (currentProviders.includes('microsoft.com')) {
      setLinkedProviders(currentProviders);
      setLinkFeedback({
        type: 'info',
        message: 'A Microsoft 365 account is already linked to this UID.'
      });
      return;
    }

    setIsLinkingMicrosoft(true);
    setLinkFeedback(null);

    try {
      const result = await linkWithPopup(auth.currentUser, microsoftProvider);
      await result.user.reload();
      await result.user.getIdToken(true);
      const updatedProviders = extractLinkedApprovedProviders(result.user.providerData);
      setLinkedProviders(updatedProviders);
      await claimPendingInvitations();
      setLinkFeedback({
        type: 'success',
        message:
          'Your Microsoft 365 account has been successfully linked to your existing Firebase UID. All your institution memberships remain active.'
      });
    } catch (error) {
      const mapped = mapAuthError(error, 'microsoft.com', 'link');
      setLinkFeedback({
        type: mapped.isCancellation ? 'info' : 'error',
        message: mapped.message
      });
    } finally {
      setIsLinkingMicrosoft(false);
    }
  }, [claimPendingInvitations]);

  const clearLinkFeedback = useCallback(() => {
    setLinkFeedback(null);
  }, []);

  const signOutUser = useCallback(async () => {
    if (!auth) return;
    await signOut(auth);
  }, []);

  const isSigningIn = signingInProvider !== null;

  // Platform Owner privilege strictly requires the verified Google sign-in + verified Firestore record
  const isPlatformOwner = Boolean(
    user &&
      user.emailVerified &&
      isApprovedAuthProvider(activeSignInProvider) &&
      activeSignInProvider === 'google.com' &&
      platformOwner &&
      platformOwner.status === 'ACTIVE' &&
      platformOwner.role === 'PLATFORM_OWNER' &&
      platformOwner.uid === user.uid
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isSigningIn,
        signingInProvider,
        authError,
        authConflictRecovery,
        invitationClaimError,
        googleAdminClaimRequired,
        activeSignInProvider,
        linkedProviders,
        isLinkingMicrosoft,
        linkFeedback,
        platformOwner,
        isPlatformOwner,
        memberships,
        membershipsLoaded,
        signInWithMicrosoft,
        signInWithGoogle,
        linkMicrosoftAccount,
        reconcileMembershipAccess: claimPendingInvitations,
        clearLinkFeedback,
        signOutUser
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
