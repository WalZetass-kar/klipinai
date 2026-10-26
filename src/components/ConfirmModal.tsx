import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  AlertCircle,
  Info,
  CheckCircle2,
  Trash2,
  Unlink,
  X,
  ShieldAlert,
} from 'lucide-react';

export type ConfirmVariant = 'danger' | 'warning' | 'info' | 'success';

export interface ConfirmOptions {
  title: string;
  description: string;
  confirmText?: string;
  cancelText?: string;
  variant?: ConfirmVariant;
  icon?: 'trash' | 'unlink' | 'alert' | 'warning' | 'info' | 'check';
  badge?: string;
  alertMode?: boolean;
}

interface ConfirmContextType {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  alert: (title: string, description: string, variant?: ConfirmVariant) => Promise<void>;
}

const ConfirmContext = createContext<ConfirmContextType | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [dialogState, setDialogState] = useState<{
    isOpen: boolean;
    options: ConfirmOptions;
  }>({
    isOpen: false,
    options: {
      title: '',
      description: '',
    },
  });

  const resolverRef = useRef<((value: boolean) => void) | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      resolverRef.current = resolve;
      setDialogState({
        isOpen: true,
        options,
      });
    });
  }, []);

  const alert = useCallback(
    (title: string, description: string, variant: ConfirmVariant = 'info'): Promise<void> => {
      return new Promise((resolve) => {
        resolverRef.current = () => resolve();
        setDialogState({
          isOpen: true,
          options: {
            title,
            description,
            confirmText: 'Mengerti',
            variant,
            alertMode: true,
          },
        });
      });
    },
    []
  );

  const handleClose = (confirmed: boolean) => {
    setDialogState((prev) => ({ ...prev, isOpen: false }));
    if (resolverRef.current) {
      resolverRef.current(confirmed);
      resolverRef.current = null;
    }
  };

  // Keyboard navigation & auto-focus
  useEffect(() => {
    if (!dialogState.isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    // Focus cancel button by default for safety on danger variant
    const timer = setTimeout(() => {
      if (dialogState.options.alertMode) {
        confirmButtonRef.current?.focus();
      } else if (dialogState.options.variant === 'danger') {
        cancelButtonRef.current?.focus();
      } else {
        confirmButtonRef.current?.focus();
      }
    }, 50);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dialogState.isOpen, dialogState.options]);

  const { options } = dialogState;
  const variant = options.variant || 'danger';
  const isAlertMode = Boolean(options.alertMode);

  const getVariantStyles = () => {
    switch (variant) {
      case 'danger':
        return {
          iconBg: 'bg-rose-500/10 border-rose-500/25 text-rose-400',
          badgeBg: 'bg-rose-500/10 border-rose-500/20 text-rose-400',
          confirmBtn:
            'bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-950/50 hover:shadow-rose-900/60',
          defaultBadge: 'Tindakan Permanen',
          defaultIcon: <Trash2 className="w-6 h-6" />,
        };
      case 'warning':
        return {
          iconBg: 'bg-amber-500/10 border-amber-500/25 text-amber-400',
          badgeBg: 'bg-amber-500/10 border-amber-500/20 text-amber-400',
          confirmBtn:
            'bg-amber-400 hover:bg-amber-300 text-neutral-950 shadow-lg shadow-amber-950/50 hover:shadow-amber-900/60',
          defaultBadge: 'Perhatian',
          defaultIcon: <AlertCircle className="w-6 h-6" />,
        };
      case 'success':
        return {
          iconBg: 'bg-lime-400/10 border-lime-400/25 text-lime-400',
          badgeBg: 'bg-lime-400/10 border-lime-400/20 text-lime-400',
          confirmBtn:
            'bg-lime-400 hover:bg-lime-300 text-neutral-950 shadow-lg shadow-lime-950/50 hover:shadow-lime-900/60',
          defaultBadge: 'Selesai',
          defaultIcon: <CheckCircle2 className="w-6 h-6" />,
        };
      case 'info':
      default:
        return {
          iconBg: 'bg-sky-500/10 border-sky-500/25 text-sky-400',
          badgeBg: 'bg-sky-500/10 border-sky-500/20 text-sky-400',
          confirmBtn:
            'bg-sky-400 hover:bg-sky-300 text-neutral-950 shadow-lg shadow-sky-950/50 hover:shadow-sky-900/60',
          defaultBadge: 'Informasi',
          defaultIcon: <Info className="w-6 h-6" />,
        };
    }
  };

  const vStyles = getVariantStyles();

  const renderIcon = () => {
    if (options.icon === 'trash') return <Trash2 className="w-6 h-6" />;
    if (options.icon === 'unlink') return <Unlink className="w-6 h-6" />;
    if (options.icon === 'alert' || options.icon === 'warning')
      return <AlertTriangle className="w-6 h-6" />;
    if (options.icon === 'info') return <Info className="w-6 h-6" />;
    if (options.icon === 'check') return <CheckCircle2 className="w-6 h-6" />;
    return vStyles.defaultIcon;
  };

  return (
    <ConfirmContext.Provider value={{ confirm, alert }}>
      {children}
      {dialogState.isOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6"
            role="presentation"
          >
            {/* Backdrop with frosted glass effect */}
            <div
              className="fixed inset-0 bg-black/80 backdrop-blur-md transition-opacity duration-200"
              onClick={() => handleClose(false)}
              aria-hidden="true"
            />

            {/* Modal Dialog Card */}
            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="confirm-dialog-title"
              aria-describedby="confirm-dialog-description"
              className="relative w-full max-w-md bg-[#0e1017] border border-neutral-800/90 rounded-2xl shadow-2xl p-6 sm:p-7 space-y-5 z-10 transition-all transform animate-in fade-in zoom-in-95 duration-150 font-sans"
            >
              {/* Top Row: Icon + Badge + Close Button */}
              <div className="flex items-start justify-between gap-4">
                <div
                  className={`w-12 h-12 rounded-2xl border flex items-center justify-center shrink-0 shadow-inner ${vStyles.iconBg}`}
                >
                  {renderIcon()}
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${vStyles.badgeBg}`}
                  >
                    {options.badge || vStyles.defaultBadge}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleClose(false)}
                    aria-label="Tutup dialog"
                    className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800/60 transition-colors cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Title & Description */}
              <div className="space-y-2">
                <h3
                  id="confirm-dialog-title"
                  className="text-base sm:text-lg font-bold text-white tracking-tight leading-snug"
                >
                  {options.title}
                </h3>
                <p
                  id="confirm-dialog-description"
                  className="text-xs sm:text-sm text-neutral-300 leading-relaxed"
                >
                  {options.description}
                </p>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-3 pt-3 border-t border-neutral-800/80">
                {!isAlertMode && (
                  <button
                    ref={cancelButtonRef}
                    type="button"
                    onClick={() => handleClose(false)}
                    className="px-4 py-2.5 rounded-xl text-xs font-semibold text-neutral-300 hover:text-white bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 transition-all cursor-pointer min-h-[40px]"
                  >
                    {options.cancelText || 'Batal'}
                  </button>
                )}

                <button
                  ref={confirmButtonRef}
                  type="button"
                  onClick={() => handleClose(true)}
                  className={`px-5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer min-h-[40px] ${vStyles.confirmBtn}`}
                >
                  {options.confirmText || (isAlertMode ? 'Mengerti' : 'Konfirmasi')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const context = useContext(ConfirmContext);
  if (!context) {
    throw new Error('useConfirm must be used within a ConfirmProvider');
  }
  return context;
}
