import React, { useState, useEffect } from 'react';
import { QrCode, Volume2, VolumeX, Radio, ShieldCheck, Cloud, Download, LogOut, Building2, Link2, Lock, X } from 'lucide-react';
import { EventItem, InstitutionRole } from '../types';
import { soundService } from '../services/soundService';
import { useAuth } from '../contexts/AuthContext';
import { getMicrosoftAuthEnabled } from '../utils/authIdentity';
import { AccountIdentityModal } from './AccountIdentityModal';

interface InstitutionOption {
  id: string;
  name: string;
  code: string;
  slug?: string;
}

interface HeaderProps {
  activeEvent: EventItem | null;
  openSessionsCount?: number;
  soundEnabled: boolean;
  userEmail: string;
  isPlatformOwner: boolean;
  effectiveRole: InstitutionRole | null;
  isInstitutionAdmin?: boolean;
  canCloseActiveEvent?: boolean;
  activeInstitutionId: string | null;
  institutions: InstitutionOption[];
  canScan: boolean;
  canManageEvents?: boolean;
  onSelectInstitution: (id: string) => void;
  onToggleSound: (enabled: boolean) => void;
  onOpenScanner: () => void;
  onOpenEvents?: () => void;
  onCloseActiveEvent?: (eventId: string, closingRemark?: string) => Promise<void>;
  onSignOut: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeEvent,
  openSessionsCount = 0,
  soundEnabled,
  userEmail,
  isPlatformOwner,
  effectiveRole,
  isInstitutionAdmin = false,
  canCloseActiveEvent,
  activeInstitutionId,
  institutions,
  canScan,
  canManageEvents = false,
  onSelectInstitution,
  onToggleSound,
  onOpenScanner,
  onOpenEvents,
  onCloseActiveEvent,
  onSignOut
}) => {
  const { linkedProviders, activeSignInProvider } = useAuth();
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isIdentityModalOpen, setIsIdentityModalOpen] = useState<boolean>(false);
  const [isCloseSessionModalOpen, setIsCloseSessionModalOpen] = useState<boolean>(false);
  const [isClosingSession, setIsClosingSession] = useState<boolean>(false);
  const [closeSessionError, setCloseSessionError] = useState<string | null>(null);
  const hasMicrosoftLinked = linkedProviders.includes('microsoft.com');
  const microsoftAuthEnabled = getMicrosoftAuthEnabled();
  const showMicrosoftLinkPrompt = microsoftAuthEnabled && !hasMicrosoftLinked;
  const isAuthorizedCloser =
    canCloseActiveEvent !== undefined
      ? canCloseActiveEvent
      : isInstitutionAdmin && effectiveRole === 'INSTITUTION_ADMIN';
  const canQuickCloseActiveEvent = Boolean(
    activeEvent && isAuthorizedCloser && onCloseActiveEvent
  );

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handler);

    if (window.matchMedia('(display-mode: standalone)').matches) {
      setIsInstalled(true);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handler);
    };
  }, []);

  useEffect(() => {
    if (!activeEvent) {
      setIsCloseSessionModalOpen(false);
      setCloseSessionError(null);
    }
  }, [activeEvent]);

  useEffect(() => {
    if (!isCloseSessionModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isClosingSession) {
        setIsCloseSessionModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isCloseSessionModalOpen, isClosingSession]);

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
    }
    setDeferredPrompt(null);
  };

  const handleConfirmCloseSession = async () => {
    if (!activeEvent || !canQuickCloseActiveEvent || !onCloseActiveEvent || isClosingSession) return;
    setIsClosingSession(true);
    setCloseSessionError(null);
    try {
      await onCloseActiveEvent(activeEvent.id);
      setIsCloseSessionModalOpen(false);
    } catch (error) {
      setCloseSessionError(error instanceof Error ? error.message : 'Failed to close active session.');
    } finally {
      setIsClosingSession(false);
    }
  };

  return (
    <header id="main-app-header" className="bg-slate-900 border-b border-slate-800 text-white sticky top-0 z-40 shadow-md">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 sm:gap-3">
        {/* Row 1: Brand identity + Auth & Institution Switcher */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center space-x-2.5">
            <img
              src="https://raw.githubusercontent.com/syncrozz/syncrozz-assets/main/logo/StaffAttend/android-chrome-192x192.png"
              alt="StaffAttend Official Logo"
              className="w-8 h-8 sm:w-9 sm:h-9 object-contain rounded-xl shadow-md flex-shrink-0"
              referrerPolicy="no-referrer"
            />
            <div>
              <div className="flex items-center space-x-1.5 flex-wrap">
                <h1 className="text-base sm:text-lg font-extrabold tracking-tight font-sans leading-tight">
                  <span className="text-white">STAFF</span>
                  <span className="text-blue-400">ATTEND</span>
                </h1>
                <span className="inline-flex items-center space-x-1 bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 text-[10px] sm:text-xs px-2 py-0.5 rounded-full font-sans font-medium">
                  <Cloud className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-emerald-400" />
                  <span>Cloud Synced</span>
                </span>
                {deferredPrompt && (
                  <button
                    onClick={handleInstallClick}
                    className="inline-flex items-center space-x-1 bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/40 text-[10px] sm:text-xs px-2 py-0.5 rounded-full font-sans font-semibold transition-all cursor-pointer animate-pulse"
                    title="Install this app on your device (PWA)"
                  >
                    <Download className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-indigo-400" />
                    <span>Install App</span>
                  </button>
                )}
                {isInstalled && (
                  <span className="hidden md:inline-flex items-center space-x-1 bg-blue-500/10 text-blue-300 border border-blue-500/30 text-[10px] px-2 py-0.5 rounded-full font-sans font-medium">
                    <span>PWA Active</span>
                  </span>
                )}
              </div>
              <p className="text-[10px] sm:text-xs text-slate-400 hidden xs:block truncate">
                {userEmail}
                {isPlatformOwner ? ' • PLATFORM_OWNER' : ''}
                {effectiveRole ? ` • ${effectiveRole}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 flex-shrink-0">
            {isPlatformOwner && (
              <span className="hidden sm:inline-flex items-center space-x-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40">
                <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
                <span>OWNER</span>
              </span>
            )}
            <button
              id="header-account-identity-btn"
              type="button"
              onClick={() => setIsIdentityModalOpen(true)}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold border flex items-center space-x-1 cursor-pointer ${
                showMicrosoftLinkPrompt
                  ? 'bg-indigo-600/20 hover:bg-indigo-600/30 text-indigo-200 border-indigo-500/40'
                  : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title={
                microsoftAuthEnabled
                  ? hasMicrosoftLinked
                    ? `Active identity: ${activeSignInProvider === 'microsoft.com' ? 'Microsoft 365' : 'Google'}`
                    : 'Link Microsoft 365 account to this UID'
                  : 'Account identity details'
              }
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{showMicrosoftLinkPrompt ? 'Link M365' : 'Identity'}</span>
            </button>
            <button
              id="header-signout-btn"
              onClick={onSignOut}
              className="px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white border border-rose-500/60 transition-colors flex items-center space-x-1 cursor-pointer"
              title="Sign out of current session"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Row 2: Institution Switcher + Active Event Banner + Action Controls */}
        <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          {institutions.length > 0 && (
            <div className="flex items-center bg-slate-800 border border-slate-700 rounded-xl px-2 py-1 text-[11px] sm:text-xs flex-shrink-0">
              <Building2 className="w-3.5 h-3.5 text-indigo-400 mr-1.5 flex-shrink-0" />
              <select
                id="header-institution-select"
                aria-label="Select Institution"
                value={activeInstitutionId || ''}
                onChange={(e) => onSelectInstitution(e.target.value)}
                title={institutions.find((inst) => inst.id === activeInstitutionId)?.name || 'Select Institution'}
                className="bg-slate-800 text-white font-semibold focus:outline-none cursor-pointer max-w-[140px] truncate"
              >
                {institutions.map((inst) => (
                  <option key={inst.id} value={inst.id} title={inst.name}>
                    {(inst.slug || inst.code || inst.id).toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
          )}
          {/* Event Status Badge */}
          <div className="flex-1 min-w-0">
            <ActiveEventStatusBadge
              activeEvent={activeEvent}
              openSessionsCount={openSessionsCount}
              canOpenScanner={canScan}
              canManageEvents={canManageEvents}
              onOpenScanner={onOpenScanner}
              onOpenEvents={onOpenEvents}
            />
          </div>

          {/* Quick Controls */}
          <div className="flex items-center space-x-1.5 flex-shrink-0">
            {canQuickCloseActiveEvent && (
              <button
                id="header-quick-close-session-btn"
                type="button"
                onClick={() => {
                  setCloseSessionError(null);
                  setIsCloseSessionModalOpen(true);
                }}
                title="Close active session"
                aria-label="Close active session"
                className="p-1.5 sm:p-2 rounded-xl border border-rose-500/40 bg-rose-600/20 text-rose-300 hover:bg-rose-600/30 transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              id="header-sound-toggle-btn"
              onClick={() => {
                const next = !soundEnabled;
                soundService.setEnabled(next);
                onToggleSound(next);
              }}
              title={soundEnabled ? 'Mute Feedback Sound' : 'Enable Feedback Sound'}
              className={`p-1.5 sm:p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
                soundEnabled
                  ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                  : 'bg-slate-800/50 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
            </button>
          </div>
        </div>
      </div>
      <CloseActiveSessionModal
        isOpen={Boolean(isCloseSessionModalOpen && activeEvent && canQuickCloseActiveEvent)}
        activeEvent={activeEvent}
        isClosing={isClosingSession}
        errorMessage={closeSessionError}
        onCancel={() => {
          if (!isClosingSession) {
            setCloseSessionError(null);
            setIsCloseSessionModalOpen(false);
          }
        }}
        onConfirm={() => {
          void handleConfirmCloseSession();
        }}
      />
      <AccountIdentityModal
        isOpen={isIdentityModalOpen}
        onClose={() => setIsIdentityModalOpen(false)}
      />
    </header>
  );
};

interface ActiveEventStatusBadgeProps {
  activeEvent: EventItem | null;
  openSessionsCount?: number;
  canOpenScanner: boolean;
  canManageEvents?: boolean;
  onOpenScanner: () => void;
  onOpenEvents?: () => void;
}

export const ActiveEventStatusBadge: React.FC<ActiveEventStatusBadgeProps> = ({
  activeEvent,
  openSessionsCount = 0,
  canOpenScanner,
  canManageEvents = false,
  onOpenScanner,
  onOpenEvents
}) => {
  if (!activeEvent) {
    if (openSessionsCount > 0) {
      const targetHandler = canOpenScanner ? onOpenScanner : canManageEvents ? onOpenEvents : undefined;
      const label = `${openSessionsCount} Active ${openSessionsCount === 1 ? 'Session' : 'Sessions'}`;
      if (targetHandler) {
        return (
          <button
            id="header-multiple-active-events-btn"
            type="button"
            onClick={targetHandler}
            title="Select an active session"
            aria-label={`${label}. Select an active session`}
            className="w-full flex items-center justify-between gap-2 bg-emerald-950/80 hover:bg-emerald-900/90 border border-emerald-500/40 hover:border-emerald-400/60 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-emerald-200 transition-colors cursor-pointer text-left min-w-0"
          >
            <span className="flex items-center min-w-0 flex-1">
              <span className="relative flex h-2 w-2 mr-1.5 flex-shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span className="font-medium truncate text-white">{label}</span>
            </span>
            {canOpenScanner && (
              <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300/90 flex-shrink-0 ml-2">
                <QrCode className="w-3 h-3" />
                <span className="hidden sm:inline">Select Session</span>
              </span>
            )}
          </button>
        );
      }

      return (
        <div className="flex items-center bg-emerald-950/80 border border-emerald-500/40 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-emerald-200 min-w-0">
          <Radio className="w-3 h-3 mr-1.5 text-emerald-400 flex-shrink-0" />
          <span className="truncate text-white font-medium">{label}</span>
        </div>
      );
    }

    if (canManageEvents && onOpenEvents) {
      return (
        <button
          id="header-no-active-event-manage-btn"
          type="button"
          onClick={onOpenEvents}
          title="Go to Event Management to open a new session or activity"
          aria-label="No Active Event. Open Event Management to start a new session or activity"
          className="w-full flex items-center bg-amber-950/60 hover:bg-amber-900/70 border border-amber-500/30 hover:border-amber-400/60 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-amber-300 transition-colors cursor-pointer text-left min-w-0"
        >
          <Radio className="w-3 h-3 mr-1 text-amber-400 animate-pulse flex-shrink-0" />
          <span className="truncate">No Active Event</span>
        </button>
      );
    }

    return (
      <div className="flex items-center bg-amber-950/60 border border-amber-500/30 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-amber-300 min-w-0">
        <Radio className="w-3 h-3 mr-1 text-amber-400 animate-pulse flex-shrink-0" />
        <span className="truncate">No Active Event</span>
      </div>
    );
  }

  const content = (
    <>
      <span className="flex items-center min-w-0 flex-1">
        <span className="relative flex h-2 w-2 mr-1.5 flex-shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
          <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
        </span>
        <span className="text-emerald-400 font-semibold mr-1 flex-shrink-0 hidden xs:inline">EVENT:</span>
        <span className="font-medium truncate text-white" title={activeEvent.name}>
          {activeEvent.name}
        </span>
      </span>
      {canOpenScanner && (
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300/90 flex-shrink-0 ml-2">
          <QrCode className="w-3 h-3" />
          <span className="hidden sm:inline">Open Scanner</span>
        </span>
      )}
    </>
  );

  if (canOpenScanner) {
    return (
      <button
        id="header-active-event-open-scanner-btn"
        type="button"
        onClick={onOpenScanner}
        title={`Open scanner for active session "${activeEvent.name}"`}
        aria-label={`Open scanner for active session ${activeEvent.name}`}
        className="w-full flex items-center justify-between gap-2 bg-emerald-950/80 hover:bg-emerald-900/90 border border-emerald-500/40 hover:border-emerald-400/60 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-emerald-200 transition-colors cursor-pointer text-left min-w-0"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="flex items-center bg-emerald-950/80 border border-emerald-500/40 rounded-xl px-2.5 py-1.5 text-[11px] sm:text-xs text-emerald-200 min-w-0">
      {content}
    </div>
  );
};

interface CloseActiveSessionModalProps {
  isOpen: boolean;
  activeEvent: EventItem | null;
  isClosing: boolean;
  errorMessage: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

export const CloseActiveSessionModal: React.FC<CloseActiveSessionModalProps> = ({
  isOpen,
  activeEvent,
  isClosing,
  errorMessage,
  onCancel,
  onConfirm
}) => {
  if (!isOpen || !activeEvent) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="header-close-session-title"
        className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4 text-white"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400 shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 id="header-close-session-title" className="text-base font-bold text-white">
                Close Active Session?
              </h3>
              <p className="text-xs text-slate-300 leading-relaxed">
                Are you sure you want to close the session <strong className="text-white">{activeEvent.name}</strong>? The session status will be changed to <span className="font-mono text-slate-200">CLOSED</span> and attendance scanning for this session will stop.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isClosing}
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1 text-slate-400 hover:text-white disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {errorMessage && (
          <p
            role="alert"
            className="rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200"
          >
            {errorMessage}
          </p>
        )}

        <div className="pt-2 flex items-center justify-center gap-2">
          <button
            id="header-close-session-cancel-btn"
            type="button"
            disabled={isClosing}
            onClick={onCancel}
            className="bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 font-medium text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            id="header-close-session-confirm-btn"
            type="button"
            disabled={isClosing}
            onClick={onConfirm}
            className="bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-semibold text-xs px-4 py-2 rounded-xl transition-colors cursor-pointer"
          >
            {isClosing ? 'Closing Session...' : 'Yes, Close Session'}
          </button>
        </div>
      </div>
    </div>
  );
};
