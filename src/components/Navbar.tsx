import React from 'react';
import { BookOpen } from 'lucide-react';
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
  const navItems: { id: PageRoute; label: string }[] = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'new-project', label: 'Proyek Baru' },
    { id: 'workspace', label: 'Workspace Klip' },
    { id: 'export', label: 'Ekspor MP4' },
    { id: 'publishing', label: 'Publishing Studio' },
    { id: 'settings', label: 'Pengaturan' },
  ];

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-neutral-950 border-b border-neutral-800 sticky top-0 z-30">
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => onNavigate('dashboard')}
        className="text-lg font-bold tracking-tight text-neutral-100 hover:text-lime-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        Klipin AI
      </button>

      {/* Zone 2: 5 concise single-line navigation links */}
      <nav aria-label="Navigasi utama" className="hidden xl:flex items-center gap-4 text-sm font-medium">
        {navItems.map((item) => {
          const isActive = currentRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                isActive
                  ? 'text-lime-400 border-lime-400 font-semibold'
                  : 'text-neutral-400 border-transparent hover:text-neutral-100'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Help Guide + Primary Action */}
      <div className="flex items-center gap-2.5 shrink-0">
        {onOpenHelpGuide && (
          <button
            type="button"
            onClick={onOpenHelpGuide}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-md hover:border-lime-400/50 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-lime-400" />
            <span>Panduan</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => onNavigate('new-project')}
          className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-md hover:bg-lime-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Mulai Klipin
        </button>
      </div>
    </header>
  );
};
