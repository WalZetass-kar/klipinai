import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu,
  X,
  LayoutDashboard,
  Scissors,
  Film,
  Download,
  Share2,
  Settings,
  BookOpen,
  Sparkles,
  ChevronRight,
  HardDrive,
  Activity,
} from 'lucide-react';
import { PageRoute } from '../types';

interface NavbarProps {
  currentRoute: PageRoute;
  onNavigate: (route: PageRoute) => void;
  onOpenHelpGuide?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentRoute,
  onNavigate,
  onOpenHelpGuide,
}) => {
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);

  // Close drawer on route change or Escape key
  useEffect(() => {
    setIsDrawerOpen(false);
  }, [currentRoute]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDrawerOpen) {
        setIsDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isDrawerOpen]);

  const navItems: {
    id: PageRoute;
    label: string;
    sublabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: string;
  }[] = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      sublabel: 'Daftar proyek & ringkasan kerja',
      icon: LayoutDashboard,
    },
    {
      id: 'new-project',
      label: 'Proyek Baru',
      sublabel: 'Unggah MP4 atau impor link YouTube',
      icon: Scissors,
      badge: 'Utama',
    },
    {
      id: 'workspace',
      label: 'Workspace Klip',
      sublabel: 'Timeline, subtitle karaoke, & reframe 9:16',
      icon: Film,
    },
    {
      id: 'export',
      label: 'Ekspor MP4',
      sublabel: 'Unduh klip, subtitle SRT, & bundel ZIP',
      icon: Download,
    },
    {
      id: 'publishing',
      label: 'Publishing Studio',
      sublabel: 'Jadwalkan ke Instagram, TikTok, & YouTube',
      icon: Share2,
      badge: 'Sosial',
    },
    {
      id: 'campaigns',
      label: 'Campaign Brief',
      sublabel: 'Brief kampanye, narasi wajib, & compliance AI',
      icon: Sparkles,
      badge: 'AI',
    },
    {
      id: 'settings',
      label: 'Pengaturan & Storage',
      sublabel: 'API Keys BYOK, Groq, & pembersih disk',
      icon: Settings,
    },
  ];

  const currentItem = navItems.find((n) => n.id === currentRoute);

  return (
    <>
      <header className="sticky top-0 z-40 bg-neutral-950/85 backdrop-blur-md border-b border-neutral-800/80 px-4 sm:px-6 lg:px-8 py-3 transition-colors">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          {/* Left Zone: Brand Mark & Breadcrumb */}
          <div className="flex items-center gap-3.5">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none"
            >
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-lime-400 to-emerald-500 p-0.5 flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                <div className="w-full h-full bg-neutral-950 rounded-[6px] flex items-center justify-center">
                  <Scissors className="w-4 h-4 text-lime-400" />
                </div>
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-bold tracking-tight text-neutral-100 group-hover:text-lime-400 transition-colors">
                  Klipin AI
                </span>
                <span className="text-[10px] text-neutral-400 font-mono tracking-wider uppercase -mt-0.5">
                  Studio v2.0
                </span>
              </div>
            </button>

            {/* Subtle Breadcrumb Separator */}
            {currentItem && (
              <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-neutral-800 text-xs">
                <span className="text-neutral-500">/</span>
                <span className="font-medium text-neutral-300">
                  {currentItem.label}
                </span>
              </div>
            )}
          </div>

          {/* Right Zone: Panduan, Primary Action, and Burger Button */}
          <div className="flex items-center gap-2.5">
            {onOpenHelpGuide && (
              <button
                type="button"
                onClick={onOpenHelpGuide}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-300 bg-neutral-900/90 border border-neutral-800 rounded-md hover:border-lime-400/50 hover:text-white transition-all cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-lime-400" />
                <span>Panduan</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('new-project')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-md shadow-sm transition-all cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Proyek Baru</span>
            </button>

            {/* Hamburger Menu Toggle Button */}
            <button
              type="button"
              onClick={() => setIsDrawerOpen((prev) => !prev)}
              aria-label={isDrawerOpen ? 'Tutup navigasi menu' : 'Buka navigasi menu'}
              className="relative p-2 rounded-lg bg-neutral-900 border border-neutral-800 text-neutral-200 hover:text-white hover:border-neutral-700 transition-colors cursor-pointer focus:outline-none focus:ring-2 focus:ring-lime-400/40"
            >
              <div className="w-5 h-5 flex items-center justify-center">
                {isDrawerOpen ? (
                  <X className="w-5 h-5 text-lime-400 transition-transform rotate-90 duration-200" />
                ) : (
                  <Menu className="w-5 h-5 transition-transform duration-200" />
                )}
              </div>
            </button>
          </div>
        </div>
      </header>

      {/* Slide-over Drawer Navigation */}
      <AnimatePresence>
        {isDrawerOpen && (
          <div className="fixed inset-0 z-50 overflow-hidden">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              onClick={() => setIsDrawerOpen(false)}
              className="fixed inset-0 bg-black/75 backdrop-blur-sm cursor-pointer"
            />

            {/* Drawer Panel */}
            <div className="fixed inset-y-0 right-0 max-w-full flex pl-10">
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-label="Menu navigasi utama"
                initial={{ x: '100%' }}
                animate={{ x: 0 }}
                exit={{ x: '100%' }}
                transition={{ type: 'spring', damping: 28, stiffness: 280 }}
                className="w-screen max-w-sm sm:max-w-md bg-neutral-950 border-l border-neutral-800 shadow-2xl flex flex-col justify-between"
              >
                {/* Drawer Header */}
                <div className="px-6 py-5 border-b border-neutral-800 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-2 h-2 rounded-full bg-lime-400 animate-pulse" />
                    <span className="text-xs font-mono font-semibold uppercase tracking-wider text-neutral-400">
                      Navigasi Halaman
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsDrawerOpen(false)}
                    aria-label="Tutup navigasi menu"
                    className="p-1.5 rounded-md text-neutral-400 hover:text-neutral-100 hover:bg-neutral-900 transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Drawer Body — Spacious Nav Links */}
                <div className="flex-1 overflow-y-auto px-4 py-5 space-y-2">
                  <p className="px-3 text-[11px] font-mono text-neutral-500 uppercase tracking-wider pb-1">
                    Menu Aplikasi
                  </p>
                  {navItems.map((item) => {
                    const isActive = currentRoute === item.id;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onNavigate(item.id);
                          setIsDrawerOpen(false);
                        }}
                        className={`w-full flex items-center justify-between p-3.5 rounded-xl border text-left transition-all cursor-pointer group ${
                          isActive
                            ? 'bg-neutral-900/90 border-lime-400/60 shadow-sm'
                            : 'bg-neutral-900/30 border-neutral-900 hover:bg-neutral-900/60 hover:border-neutral-800'
                        }`}
                      >
                        <div className="flex items-center gap-3.5 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                              isActive
                                ? 'bg-lime-400 text-neutral-950'
                                : 'bg-neutral-900 text-neutral-400 group-hover:text-lime-400 group-hover:bg-neutral-800'
                            }`}
                          >
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span
                                className={`text-sm font-semibold truncate ${
                                  isActive
                                    ? 'text-lime-400 font-bold'
                                    : 'text-neutral-200 group-hover:text-white'
                                }`}
                              >
                                {item.label}
                              </span>
                              {item.badge && (
                                <span className="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded bg-lime-400/15 text-lime-400 border border-lime-400/30">
                                  {item.badge}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-neutral-400 leading-relaxed truncate mt-0.5">
                              {item.sublabel}
                            </p>
                          </div>
                        </div>

                        <ChevronRight
                          className={`w-4 h-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
                            isActive
                              ? 'text-lime-400'
                              : 'text-neutral-600 group-hover:text-neutral-400'
                          }`}
                        />
                      </button>
                    );
                  })}

                  {/* Extra section inside drawer: Panduan */}
                  {onOpenHelpGuide && (
                    <div className="pt-4">
                      <p className="px-3 text-[11px] font-mono text-neutral-500 uppercase tracking-wider pb-2">
                        Bantuan &amp; Panduan
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenHelpGuide();
                          setIsDrawerOpen(false);
                        }}
                        className="w-full flex items-center gap-3 p-3.5 rounded-xl border border-neutral-800/80 bg-neutral-900/40 hover:bg-neutral-900 hover:border-neutral-700 text-neutral-200 hover:text-white transition-all cursor-pointer"
                      >
                        <div className="w-9 h-9 rounded-lg bg-neutral-900 flex items-center justify-center shrink-0 text-lime-400">
                          <BookOpen className="w-4 h-4" />
                        </div>
                        <div className="text-left min-w-0">
                          <p className="text-sm font-semibold">Panduan Lengkap</p>
                          <p className="text-xs text-neutral-400 leading-relaxed">
                            Tutorial cara potong klip, subtitle, &amp; bypass YouTube
                          </p>
                        </div>
                      </button>
                    </div>
                  )}
                </div>

                {/* Drawer Footer — Live Engine Status & Shortcuts */}
                <div className="p-5 border-t border-neutral-800 bg-neutral-950/70 space-y-3">
                  <div className="p-3 rounded-lg bg-neutral-900/60 border border-neutral-800/80 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <Activity className="w-3.5 h-3.5 text-lime-400" />
                      <span className="text-neutral-300 font-medium">Status Engine</span>
                    </div>
                    <span className="text-[11px] font-mono text-lime-400 bg-lime-950/60 border border-lime-800/40 px-2 py-0.5 rounded">
                      FFmpeg 7.0 + Whisper Siap
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-neutral-500 font-mono">
                    <span>Tekan [Esc] untuk menutup</span>
                    <span>Klipin AI v2.0</span>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
};
