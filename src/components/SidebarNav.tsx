import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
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
  canScan: boolean;
  canManageInstitution: boolean;
  isPlatformOwner: boolean;
  hasActiveInstitution: boolean;
}

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeTab,
  onTabChange,
  activeEventName,
  todayCount,
  canScan,
  canManageInstitution,
  isPlatformOwner,
  hasActiveInstitution
}) => {
  const navRef = useRef<HTMLElement | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [hoveredTab, setHoveredTab] = useState<ActiveTab | null>(null);
  const [clickedTab, setClickedTab] = useState<ActiveTab | null>(null);

  useEffect(() => {
    if (!clickedTab && !isExpanded) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setClickedTab(null);
        setIsExpanded(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setClickedTab(null);
        setIsExpanded(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [clickedTab, isExpanded]);

  const navItems: {
    id: ActiveTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string | number;
    visible: boolean;
  }[] = [
    {
      id: 'dashboard',
      label: 'Pusat Operasi',
      icon: LayoutDashboard,
      visible: hasActiveInstitution
    },
    {
      id: 'scanner',
      label: 'Pengimbas QR',
      icon: QrCode,
      badge: activeEventName ? 'AKTIF' : undefined,
      visible: hasActiveInstitution && canScan
    },
    {
      id: 'events',
      label: 'Pengurusan Event',
      icon: Calendar,
      visible: hasActiveInstitution
    },
    {
      id: 'staff',
      label: 'Direktori Staf & QR',
      icon: Users,
      visible: hasActiveInstitution
    },
    {
      id: 'reports',
      label: 'Laporan Kehadiran',
      icon: FileText,
      badge: todayCount > 0 ? todayCount : undefined,
      visible: hasActiveInstitution
    },
    {
      id: 'institution',
      label: 'Tetapan Institusi',
      icon: Settings,
      visible: hasActiveInstitution && canManageInstitution
    },
    {
      id: 'platform',
      label: 'Konsol Platform',
      icon: ShieldCheck,
      badge: 'OWNER',
      visible: isPlatformOwner
    },
    {
      id: 'concept',
      label: 'Panduan Konsep',
      icon: BookOpen,
      visible: true
    }
  ];

  const visibleItems = navItems.filter((item) => item.visible);

  return (
    <nav
      ref={navRef}
      id="main-sidebar-nav"
      aria-label="Navigasi Utama"
      data-captions-visible={isExpanded ? 'true' : 'false'}
      onMouseEnter={() => setIsExpanded(true)}
      onMouseLeave={() => {
        setIsExpanded(false);
        setHoveredTab(null);
        setClickedTab(null);
      }}
      onFocus={() => setIsExpanded(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsExpanded(false);
          setHoveredTab(null);
        }
      }}
      className="relative z-30 w-full md:w-[76px] flex-shrink-0 md:min-h-[calc(100vh-65px)]"
    >
      <div
        id="sidebar-nav-rail"
        className={`bg-slate-900/95 backdrop-blur-md border-b md:border-b-0 md:border-r border-slate-800 p-2 sm:p-2.5 md:sticky md:top-[65px] md:h-[calc(100vh-65px)] transition-[width,box-shadow] duration-200 ease-out ${
          isExpanded
            ? 'md:w-64 md:shadow-2xl'
            : 'md:w-[76px]'
        }`}
      >
        <div className="flex md:flex-col flex-wrap items-center md:items-stretch justify-center md:justify-start gap-1.5">
          {visibleItems.map((item, index) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const isMobileCaptionOpen = hoveredTab === item.id || clickedTab === item.id;
            const mobileAlignClass =
              index === 0
                ? 'left-0'
                : index === visibleItems.length - 1
                ? 'right-0'
                : 'left-1/2 -translate-x-1/2';

            return (
              <div
                key={item.id}
                className="relative flex items-center justify-center md:justify-start"
                onMouseEnter={() => setHoveredTab(item.id)}
                onMouseLeave={() => setHoveredTab((current) => (current === item.id ? null : current))}
              >
                <button
                  type="button"
                  id={`nav-tab-${item.id}`}
                  aria-label={item.label}
                  aria-current={isActive ? 'page' : undefined}
                  aria-expanded={isExpanded || isMobileCaptionOpen}
                  onClick={() => {
                    onTabChange(item.id);
                    setClickedTab((current) => (current === item.id ? null : item.id));
                  }}
                  onFocus={() => setHoveredTab(item.id)}
                  onBlur={() => setHoveredTab((current) => (current === item.id ? null : current))}
                  className={`relative flex items-center rounded-xl transition-all cursor-pointer ${
                    isExpanded
                      ? 'w-11 h-11 md:w-full md:h-11 md:px-3 md:gap-3 justify-center md:justify-start'
                      : 'w-11 h-11 md:w-12 md:h-12 md:mx-auto justify-center'
                  } ${
                    isActive
                      ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className={`w-5 h-5 shrink-0 ${isActive ? 'text-white' : 'text-slate-300'}`} />

                  {isExpanded && (
                    <span
                      id={`nav-caption-${item.id}`}
                      className="hidden md:flex flex-1 min-w-0 items-center justify-between gap-2 text-xs font-semibold whitespace-nowrap"
                    >
                      <span className="truncate">{item.label}</span>
                      {item.badge !== undefined && (
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold shrink-0 ${
                            item.badge === 'AKTIF'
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
                  )}

                  {!isExpanded && item.badge === 'AKTIF' && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-slate-900"
                    />
                  )}
                  {!isExpanded && item.badge === 'OWNER' && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-slate-900"
                    />
                  )}
                  {!isExpanded && typeof item.badge === 'number' && (
                    <span
                      aria-hidden="true"
                      className={`absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-mono font-bold flex items-center justify-center border ${
                        isActive
                          ? 'bg-white text-indigo-700 border-indigo-600'
                          : 'bg-slate-800 text-slate-200 border-slate-700'
                      }`}
                    >
                      {item.badge > 99 ? '99+' : item.badge}
                    </span>
                  )}
                </button>

                {isMobileCaptionOpen && (
                  <div
                    role="tooltip"
                    id={`nav-mobile-caption-${item.id}`}
                    className={`md:hidden pointer-events-none absolute top-full mt-2 ${mobileAlignClass} z-50 bg-slate-900 border border-slate-700 text-white text-xs font-semibold px-3 py-2 rounded-xl shadow-2xl whitespace-nowrap flex items-center gap-2`}
                  >
                    <span>{item.label}</span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                          item.badge === 'AKTIF'
                            ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                            : item.badge === 'OWNER'
                            ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                            : 'bg-slate-800 text-slate-300 border border-slate-700'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </nav>
  );
};
