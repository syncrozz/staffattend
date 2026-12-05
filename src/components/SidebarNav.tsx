import React, { useEffect, useRef, useState } from 'react';
import {
  Gauge,
  QrCode,
  Calendar,
  Users,
  FileText,
  BookOpen,
  Settings,
  ShieldCheck
} from 'lucide-react';
import { ActiveTab } from '../types';

interface SidebarNavProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  activeEventName?: string | null;
  todayCount: number;
  staffCount?: number;
  canScan: boolean;
  canManageInstitution: boolean;
  canViewOperationalConsole?: boolean;
  isPlatformOwner: boolean;
  hasActiveInstitution: boolean;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onTabChange,
  activeEventName,
  todayCount,
  staffCount = 0,
  canScan,
  canManageInstitution,
  canViewOperationalConsole = true,
  isPlatformOwner,
  hasActiveInstitution
}) => {
  const navRef = useRef<HTMLElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  useEffect(() => {
    if (!isExpanded) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setIsExpanded(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsExpanded(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isExpanded]);

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    visible: boolean;
  }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: Gauge,
      visible: hasActiveInstitution && canViewOperationalConsole
    },
    {
      id: 'scanner',
      label: 'QR Scanner',
      icon: QrCode,
      badge: activeEventName ? 'ACTIVE' : undefined,
      visible: hasActiveInstitution && canScan
    },
    {
      id: 'events',
      label: 'Events',
      icon: Calendar,
      visible: hasActiveInstitution && canViewOperationalConsole
    },
    {
      id: 'staff',
      label: 'Staff Directory',
      icon: Users,
      badge: staffCount > 0 ? staffCount : undefined,
      visible: hasActiveInstitution && canViewOperationalConsole
    },
    {
      id: 'reports',
      label: 'Attendance Reports',
      icon: FileText,
      badge: todayCount > 0 ? todayCount : undefined,
      visible: hasActiveInstitution && canViewOperationalConsole
    },
    {
      id: 'institution',
      label: 'Institution Settings',
      icon: Settings,
      visible: hasActiveInstitution && canManageInstitution
    },
    {
      id: 'platform',
      label: 'Platform Admin',
      icon: ShieldCheck,
      badge: 'OWNER',
      visible: isPlatformOwner
    },
    {
      id: 'concept',
      label: 'Concept Guide',
      icon: BookOpen,
      visible: true
    }
  ];

  const visibleItems = navItems.filter((item) => item.visible);

  return (
    <nav
      ref={navRef}
      id="main-sidebar-nav"
      aria-label="Main Navigation"
      data-captions-visible={isExpanded ? 'true' : 'false'}
      onMouseEnter={() => setIsExpanded(true)}
      onMouseLeave={() => setIsExpanded(false)}
      onFocus={() => setIsExpanded(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsExpanded(false);
        }
      }}
      className="relative z-30 w-full md:w-[76px] flex-shrink-0 md:min-h-[calc(100vh-65px)]"
    >
      <div
        id="sidebar-nav-rail"
        className={`bg-slate-900/95 backdrop-blur-md border-b md:border-b-0 md:border-r border-slate-800 px-2.5 py-2 md:p-2.5 md:sticky md:top-[65px] md:h-[calc(100vh-65px)] transition-[width,box-shadow] duration-200 ease-out ${
          isExpanded
            ? 'md:w-64 md:shadow-2xl'
            : 'md:w-[76px]'
        }`}
      >
        <div
          id="sidebar-nav-scroll"
          className="flex md:flex-col flex-nowrap items-center md:items-stretch justify-start gap-2 md:gap-1.5 overflow-x-auto md:overflow-visible scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {visibleItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <div
                key={item.id}
                className="relative flex items-center shrink-0 md:shrink md:justify-start"
              >
                <button
                  type="button"
                  id={`nav-tab-${item.id}`}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  aria-expanded={isExpanded}
                  onClick={() => onTabChange(item.id)}
                  className={`relative flex items-center h-10 px-3 gap-2 rounded-xl whitespace-nowrap transition-all cursor-pointer ${
                    isExpanded
                      ? 'md:w-full md:h-11 md:px-3 md:gap-3 md:justify-start'
                      : 'md:w-12 md:h-12 md:px-0 md:gap-0 md:mx-auto md:justify-center'
                  } ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className={`w-4 h-4 md:w-5 md:h-5 shrink-0 ${isActive ? 'text-white' : 'text-slate-300'}`} />

                  <span
                    id={`nav-caption-${item.id}`}
                    className={`${
                      isExpanded ? 'flex' : 'flex md:hidden'
                    } flex-1 min-w-0 items-center justify-between gap-2 text-xs font-semibold whitespace-nowrap`}
                  >
                    <span className="md:truncate">{item.label}</span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold shrink-0 ${
                          item.badge === 'ACTIVE'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : item.badge === 'OWNER'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : isActive
                            ? 'bg-white text-indigo-700'
                            : 'bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </span>

                  {!isExpanded && item.badge === 'ACTIVE' && (
                    <span
                      aria-hidden="true"
                      className="hidden md:block absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-slate-900"
                    />
                  )}
                  {!isExpanded && item.badge === 'OWNER' && (
                    <span
                      aria-hidden="true"
                      className="hidden md:block absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-slate-900"
                    />
                  )}
                  {!isExpanded && typeof item.badge === 'number' && (
                    <span
                      aria-hidden="true"
                      className={`hidden md:flex absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-mono font-bold items-center justify-center border ${
                        isActive
                          ? 'bg-white text-indigo-700 border-indigo-600'
                          : 'bg-slate-800 text-slate-200 border-slate-700'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
