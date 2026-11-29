import React, { useEffect, useRef, useState } from 'react';
import { LayoutDashboard, QrCode, Calendar, Users, FileText, BookOpen, Settings, ShieldCheck } from 'lucide-react';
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
  const [hoveredTab, setHoveredTab] = useState<ActiveTab | null>(null);
  const [clickedTab, setClickedTab] = useState<ActiveTab | null>(null);

  useEffect(() => {
    if (!clickedTab) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (navRef.current && !navRef.current.contains(event.target as Node)) {
        setClickedTab(null);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setClickedTab(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [clickedTab]);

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
      className="bg-slate-900/95 border-b md:border-b-0 md:border-r border-slate-800 w-full md:w-[76px] flex-shrink-0 p-2 sm:p-2.5 md:min-h-[calc(100vh-65px)] relative z-30"
    >
      <div className="flex md:flex-col flex-wrap items-center justify-center md:justify-start gap-1.5">
        {visibleItems.map((item, index) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const isCaptionOpen = hoveredTab === item.id || clickedTab === item.id;
          const mobileAlignClass =
            index === 0
              ? 'left-0'
              : index === visibleItems.length - 1
              ? 'right-0'
              : 'left-1/2 -translate-x-1/2';

          return (
            <div
              key={item.id}
              className="relative flex items-center justify-center"
              onMouseEnter={() => setHoveredTab(item.id)}
              onMouseLeave={() => setHoveredTab((current) => (current === item.id ? null : current))}
            >
              <button
                type="button"
                id={`nav-tab-${item.id}`}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                aria-expanded={isCaptionOpen}
                onClick={() => {
                  onTabChange(item.id);
                  setClickedTab((current) => (current === item.id ? null : item.id));
                }}
                onFocus={() => setHoveredTab(item.id)}
                onBlur={() => setHoveredTab((current) => (current === item.id ? null : current))}
                className={`relative flex items-center justify-center w-11 h-11 md:w-12 md:h-12 rounded-xl transition-all cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className={`w-5 h-5 ${isActive ? 'text-white' : 'text-slate-300'}`} />

                {item.badge === 'AKTIF' && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-slate-900"
                  />
                )}
                {item.badge === 'OWNER' && (
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-slate-900"
                  />
                )}
                {typeof item.badge === 'number' && (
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

              {isCaptionOpen && (
                <div
                  role="tooltip"
                  id={`nav-caption-${item.id}`}
                  className={`pointer-events-none absolute top-full mt-2 ${mobileAlignClass} md:top-1/2 md:-translate-y-1/2 md:left-full md:right-auto md:translate-x-0 md:mt-0 md:ml-3 z-50 bg-slate-900 border border-slate-700 text-white text-xs font-semibold px-3 py-2 rounded-xl shadow-2xl whitespace-nowrap flex items-center gap-2`}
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
    </nav>
  );
};
