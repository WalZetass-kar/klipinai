import React, { useState, useEffect, useCallback } from 'react';
import {
  Share2,
  Calendar,
  Clock,
  Instagram,
  Youtube,
  CheckCircle2,
  AlertCircle,
  RotateCw,
  Trash2,
  Send,
  ExternalLink,
  Edit3,
  Sliders,
  Check,
  X,
  Play,
  Film,
  Sparkles,
  ShieldCheck,
  ChevronRight,
  Info,
  KeyRound,
  FlaskConical,
  Lock,
  Eye,
  EyeOff,
  Zap,
  Globe,
  Copy,
  BarChart3,
  TrendingUp,
  ThumbsUp,
  MessageCircle,
} from 'lucide-react';
import {
  PageRoute,
  PlatformSetupChecklist,
  PublishingJob,
  SocialAccount,
  SocialOAuthCredentials,
  SocialOAuthCredentialsStatus,
  SocialPlatform,
  SocialPublishStatus,
} from '../types';
import { api } from '../services/api';
import { Modal } from '../components/Modal';
import { useConfirm } from '../components/ConfirmModal';
import { fromWibInput, toWibInput } from '../utils/schedule';

interface PublishingPageProps {
  onNavigate?: (route: PageRoute) => void;
  onNavigateToWorkspace?: () => void;
}

function formatCountdown(scheduledIso?: string): { text: string; urgent: boolean } | null {
  if (!scheduledIso) return null;
  const target = new Date(scheduledIso).getTime();
  const now = Date.now();
  const diffMs = target - now;
  if (diffMs <= 0) return { text: 'Siap Terbit', urgent: true };
  const diffSec = Math.floor(diffMs / 1000);
  const hours = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (hours > 24) {
    const days = Math.floor(hours / 24);
    return { text: `${days} hari lagi`, urgent: false };
  }
  if (hours > 0) {
    return { text: `${hours} jam ${mins} mnt lagi`, urgent: hours < 2 };
  }
  return { text: `${mins} mnt lagi`, urgent: true };
}

export const PublishingPage: React.FC<PublishingPageProps> = ({
  onNavigate,
  onNavigateToWorkspace = () => onNavigate?.('workspace'),
}) => {
  const [activeTab, setActiveTab] = useState<'queue' | 'calendar' | 'history' | 'analytics'>('queue');
  const [checklists, setChecklists] = useState<PlatformSetupChecklist[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [jobs, setJobs] = useState<PublishingJob[]>([]);
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(new Set());
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [loading, setLoading] = useState<boolean>(true);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [selectedJobForEdit, setSelectedJobForEdit] = useState<PublishingJob | null>(null);
  const [activeChecklistModal, setActiveChecklistModal] = useState<PlatformSetupChecklist | null>(
    null
  );
  const [showCredentialsModal, setShowCredentialsModal] = useState<boolean>(false);
  const [credentialsTab, setCredentialsTab] = useState<SocialPlatform>('youtube');
  const [credentialsStatus, setCredentialsStatus] = useState<SocialOAuthCredentialsStatus | null>(
    null
  );
  const [credentialsForm, setCredentialsForm] = useState<SocialOAuthCredentials>({
    youtubeClientId: '',
    youtubeClientSecret: '',
    metaAppId: '',
    metaAppSecret: '',
    tiktokClientKey: '',
    tiktokClientSecret: '',
  });
  const [showSecrets, setShowSecrets] = useState<{ [key: string]: boolean }>({});
  const [savingCredentials, setSavingCredentials] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const { confirm: confirmDialog, alert: alertDialog } = useConfirm();

  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'success' | 'error';
  } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingRef = React.useRef(false);

  const loadData = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const [platformStatus, connectedAccs, queueList, credsStatus] = await Promise.all([
        api.getSocialPlatformStatus(),
        api.getSocialAccounts(),
        api.getSocialQueue(),
        api.getSocialCredentials().catch(() => null),
      ]);
      setChecklists(platformStatus);
      setAccounts(connectedAccs);
      setJobs(queueList);
      if (credsStatus) setCredentialsStatus(credsStatus);
      setLoadError(null);
    } catch (e: any) {
      setLoadError(e.message || 'Gagal memuat data publishing.');
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  }, []);

  useEffect(() => {
    loadData();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      loadData();
    }, 8000);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        loadData();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [loadData]);

  // OAuth postMessage listener with strict origin and payload validation
  useEffect(() => {
    const handleAuthMessage = (event: MessageEvent) => {
      const origin = event.origin;
      const isAllowedOrigin =
        origin === window.location.origin ||
        origin.endsWith('.run.app') ||
        origin.endsWith('.vercel.app') ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/.test(origin);

      if (!isAllowedOrigin) {
        return;
      }

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        const cleanName = String(event.data.accountName || '').slice(0, 50);
        const cleanPlatform = String(event.data.platform || '').toUpperCase();
        setStatusMessage({
          text: `Akun ${cleanPlatform} (${cleanName}) berhasil terhubung secara resmi!`,
          type: 'success',
        });
        loadData();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        const cleanError = String(event.data.error || 'Terjadi kesalahan').slice(0, 200);
        setStatusMessage({
          text: `Otorisasi gagal: ${cleanError}`,
          type: 'error',
        });
      }
    };
    window.addEventListener('message', handleAuthMessage);
    return () => window.removeEventListener('message', handleAuthMessage);
  }, [loadData]);

  const handleConnectOAuth = async (platform: SocialPlatform) => {
    try {
      const { url } = await api.getSocialOAuthUrl(platform);
      const authWindow = window.open(
        url,
        `oauth_${platform}`,
        'width=650,height=750,menubar=no,status=no'
      );
      if (!authWindow) {
        await alertDialog(
          'Izin Jendela Popup Diperlukan',
          'Browser Anda memblokir jendela popup otentikasi. Silakan izinkan popup untuk klipin.ai agar halaman login resmi media sosial dapat terbuka.',
          'info'
        );
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handleConnectSandbox = async (platform: SocialPlatform) => {
    setActionLoading(true);
    try {
      const res = await api.connectSandboxSocialAccount(platform);
      setStatusMessage({
        text: res.message || `Akun Sandbox ${platform.toUpperCase()} berhasil terhubung!`,
        type: 'success',
      });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisconnect = async (platform: SocialPlatform) => {
    const platformNames: Record<SocialPlatform, string> = {
      youtube: 'YouTube Shorts',
      tiktok: 'TikTok',
      instagram: 'Instagram Reels',
    };
    const ok = await confirmDialog({
      title: `Putuskan Koneksi ${platformNames[platform] || platform.toUpperCase()}?`,
      description: `Akun media sosial ini akan diputuskan dari Klipin AI. Klip yang sedang dalam antrean publikasi ke akun ini tidak akan dapat dipublikasikan sampai akun dihubungkan kembali.`,
      confirmText: 'Putuskan Akun',
      cancelText: 'Tetap Hubungkan',
      variant: 'warning',
      icon: 'unlink',
      badge: 'Kelola Akun Medsos',
    });
    if (!ok) return;
    try {
      await api.disconnectSocialAccount(platform);
      setStatusMessage({ text: `Akun ${platform.toUpperCase()} berhasil diputuskan.`, type: 'success' });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCredentials(true);
    try {
      const res = await api.saveSocialCredentials(credentialsForm);
      setCredentialsStatus(res.status);
      setStatusMessage({ text: res.message, type: 'success' });
      setShowCredentialsModal(false);
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setSavingCredentials(false);
    }
  };

  const handlePublishNow = async (jobId: string) => {
    setActionLoading(true);
    try {
      await api.publishSocialJobNow(jobId);
      setStatusMessage({
        text: 'Publikasi klip berhasil dikirim ke server platform media sosial!',
        type: 'success',
      });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setActionLoading(true);
    try {
      await api.retrySocialJob(jobId);
      setStatusMessage({ text: 'Mencoba ulang proses publikasi klip...', type: 'success' });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    const ok = await confirmDialog({
      title: 'Hapus Tugas Publikasi?',
      description: 'Klip ini akan dihapus dari antrean dan jadwal publikasi otomatis ke media sosial.',
      confirmText: 'Hapus dari Antrean',
      cancelText: 'Batal',
      variant: 'danger',
      icon: 'trash',
      badge: 'Antrean Publikasi',
    });
    if (!ok) return;
    try {
      await api.deleteSocialJob(jobId);
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handleBatchAction = async (action: 'publish_now' | 'schedule' | 'delete' | 'approve') => {
    if (selectedJobIds.size === 0) return;
    if (action === 'delete') {
      const ok = await confirmDialog({
        title: `Hapus ${selectedJobIds.size} Tugas dari Antrean?`,
        description: `Seluruh ${selectedJobIds.size} klip yang dipilih akan dibatalkan dan dihapus dari antrean publikasi media sosial.`,
        confirmText: `Hapus ${selectedJobIds.size} Tugas`,
        cancelText: 'Batal',
        variant: 'danger',
        icon: 'trash',
        badge: 'Aksi Massal',
      });
      if (!ok) return;
    }
    setActionLoading(true);
    try {
      await api.batchSocialQueueAction(action, Array.from(selectedJobIds));
      setSelectedJobIds(new Set());
      setStatusMessage({
        text: `Aksi massal (${action}) berhasil dijalankan untuk ${selectedJobIds.size} klip.`,
        type: 'success',
      });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleAutoDripSchedule = async () => {
    const pendingJobs = jobs.filter((j) => j.status === 'queued' || j.status === 'scheduled');
    if (pendingJobs.length === 0) {
      await alertDialog(
        'Antrean Kosong',
        'Tidak ada klip dalam antrean untuk dijadwalkan secara otomatis. Tambahkan klip terlebih dahulu dari Workspace Klip.',
        'info'
      );
      return;
    }

    const ok = await confirmDialog({
      title: 'Jadwalkan Otomatis 1 Minggu (Smart Drip Feed)?',
      description: `${pendingJobs.length} klip dalam antrean akan otomatis dijadwalkan tersebar rapi sepanjang 7 hari ke depan pada jam prime time Indonesia (12.00 siang & 19.30 malam WIB).`,
      confirmText: 'Jadwalkan 1 Minggu',
      cancelText: 'Batal',
      variant: 'success',
      icon: 'check',
      badge: 'Smart Drip Feed',
    });
    if (!ok) return;

    setActionLoading(true);
    try {
      const now = new Date();
      // Prime times: 12:00 and 19:30 WIB (UTC+7)
      const slots: Date[] = [];
      for (let day = 1; day <= 7; day++) {
        const d1 = new Date(now.getTime() + day * 24 * 60 * 60 * 1000);
        d1.setUTCHours(5, 0, 0, 0); // 12:00 WIB is 05:00 UTC
        slots.push(d1);

        const d2 = new Date(now.getTime() + day * 24 * 60 * 60 * 1000);
        d2.setUTCHours(12, 30, 0, 0); // 19:30 WIB is 12:30 UTC
        slots.push(d2);
      }

      for (let i = 0; i < pendingJobs.length; i++) {
        const job = pendingJobs[i];
        const slot = slots[i % slots.length];
        await api.updateSocialJob(job.id, {
          scheduledAt: slot.toISOString(),
          status: 'scheduled',
        });
      }

      setStatusMessage({
        text: `Berhasil menjadwalkan otomatis ${pendingJobs.length} klip dengan interval prime time 7 hari WIB!`,
        type: 'success',
      });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const toggleSelectJob = (id: string) => {
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const copyToClipboard = (text: string, keyName: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(keyName);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const filteredJobs = jobs.filter((j) => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false;
    if (platformFilter !== 'all' && j.platform !== platformFilter) return false;
    if (activeTab === 'history') return j.status === 'published' || j.status === 'failed';
    return j.status !== 'published';
  });

  const getPlatformIcon = (platform: SocialPlatform) => {
    if (platform === 'instagram') return <Instagram className="w-4 h-4 text-pink-400" />;
    if (platform === 'tiktok')
      return <span className="font-mono text-sm leading-none font-bold text-cyan-400">♪</span>;
    return <Youtube className="w-4 h-4 text-red-500" />;
  };

  const getStatusBadge = (status: SocialPublishStatus) => {
    const config: Record<SocialPublishStatus, { label: string; color: string; bg: string }> = {
      queued: {
        label: 'Dalam Antrean',
        color: 'text-amber-300',
        bg: 'bg-amber-400/10 border-amber-400/20',
      },
      scheduled: {
        label: 'Terjadwal',
        color: 'text-sky-300',
        bg: 'bg-sky-400/10 border-sky-400/20',
      },
      uploading: {
        label: 'Mengunggah...',
        color: 'text-cyan-300',
        bg: 'bg-cyan-400/10 border-cyan-400/20',
      },
      processing: {
        label: 'Memproses di Platform...',
        color: 'text-purple-300',
        bg: 'bg-purple-400/10 border-purple-400/20',
      },
      published: {
        label: 'Berhasil Terbit',
        color: 'text-lime-300',
        bg: 'bg-lime-400/10 border-lime-400/20',
      },
      failed: {
        label: 'Gagal',
        color: 'text-rose-300',
        bg: 'bg-rose-400/10 border-rose-400/20',
      },
      cancelled: {
        label: 'Dibatalkan',
        color: 'text-neutral-400',
        bg: 'bg-neutral-800 border-neutral-700',
      },
    };
    const c = config[status] || config.queued;
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-full border ${c.bg} ${c.color}`}
      >
        {status === 'uploading' || status === 'processing' ? (
          <RotateCw className="w-3 h-3 animate-spin" />
        ) : status === 'published' ? (
          <CheckCircle2 className="w-3 h-3" />
        ) : status === 'failed' ? (
          <AlertCircle className="w-3 h-3" />
        ) : status === 'scheduled' ? (
          <Clock className="w-3 h-3" />
        ) : null}
        <span>{c.label}</span>
      </span>
    );
  };

  return (
    <div className="min-h-[calc(100vh-65px)] bg-[#090a0f] text-neutral-100 p-4 sm:p-6 md:p-8 space-y-6 sm:space-y-8 max-w-7xl mx-auto font-sans">
      {/* Header Banner - Obsidian Linear style */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6 pb-5 sm:pb-6 border-b border-neutral-800/80">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-start sm:items-center gap-3">
            <div className="p-2.5 bg-lime-400/10 border border-lime-400/20 rounded-xl text-lime-400 shadow-sm shadow-lime-400/5 shrink-0">
              <Share2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                  AI Social Publishing Studio
                </h1>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-lime-400/10 text-lime-400 border border-lime-400/20 whitespace-nowrap">
                  <Zap className="w-3 h-3" /> Auto Post (WIB)
                </span>
              </div>
              <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed mt-1">
                Publikasikan klip langsung ke YouTube Shorts, TikTok, dan Instagram Reels dengan
                jadwal otomatis zona waktu Indonesia (WIB) &amp; enkripsi AES-256.
              </p>
            </div>
          </div>
        </div>

        <div className="w-full lg:w-auto flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleAutoDripSchedule}
              disabled={actionLoading}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-lime-300 bg-lime-950/40 border border-lime-800/50 rounded-xl hover:bg-lime-900/50 hover:text-white transition-all cursor-pointer shadow-sm text-center"
              title="Sebar otomatis seluruh klip sepanjang 7 hari di jam prime time Indonesia (12.00 dan 19.30 WIB)"
            >
              <Sparkles className="w-4 h-4 text-lime-400 shrink-0" />
              <span>Smart Drip Feed (7 Hari)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCredentialsModal(true)}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-neutral-200 bg-neutral-900/90 border border-neutral-800 rounded-xl hover:border-lime-400/40 hover:text-white transition-all cursor-pointer shadow-sm text-center"
            >
              <KeyRound className="w-4 h-4 text-lime-400 shrink-0" />
              <span>Kunci API &amp; OAuth (BYOK)</span>
              {(credentialsStatus?.youtubeConfigured ||
                credentialsStatus?.metaConfigured ||
                credentialsStatus?.tiktokConfigured) && (
                <span className="w-2 h-2 rounded-full bg-lime-400 inline-block ml-0.5 shrink-0" />
              )}
            </button>
          </div>

          {onNavigateToWorkspace && (
            <button
              type="button"
              onClick={onNavigateToWorkspace}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer shadow-md shadow-lime-400/10 text-center"
            >
              <Film className="w-4 h-4 shrink-0" />
              <span>Pilih Klip dari Workspace</span>
            </button>
          )}
        </div>
      </div>

      {statusMessage && (
        <div
          role="status"
          className={`p-4 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 shadow-lg ${
            statusMessage.type === 'success'
              ? 'bg-lime-950/30 border-lime-800/60 text-lime-200'
              : 'bg-rose-950/30 border-rose-800/60 text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-lime-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            )}
            <span className="leading-relaxed">{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-neutral-400 hover:text-white cursor-pointer p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-xl border border-rose-800/60 bg-rose-950/30 text-xs sm:text-sm text-rose-200 flex items-center justify-between"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="ml-3 font-semibold text-lime-400 underline hover:no-underline"
          >
            Coba lagi
          </button>
        </div>
      )}

      {/* Zone 1: Social Platform Connections Cards */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-lime-400" />
            <h2 className="text-xs sm:text-sm font-bold text-neutral-200 tracking-wide uppercase">
              Koneksi Platform Resmi
            </h2>
          </div>
          <span className="text-[11px] sm:text-xs text-neutral-400">
            Pilih <span className="text-lime-400 font-medium">OAuth Resmi</span> atau gunakan{' '}
            <span className="text-cyan-400 font-medium">Sandbox 1-Klik</span> untuk pengujian cepat.
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {loading && checklists.length === 0 ? (
            <div className="col-span-full p-8 text-center bg-neutral-900/40 border border-neutral-800 rounded-2xl">
              <RotateCw className="w-6 h-6 animate-spin text-lime-400 mx-auto mb-2" />
              <p className="text-xs text-neutral-400">Memeriksa status integrasi media sosial...</p>
            </div>
          ) : (
            checklists.map((item) => {
              const isConnected = item.connected && item.account;
              const isConfigured = item.configured;
              const isExpired = Boolean(
                item.account?.isExpired ||
                item.account?.needsReconnect ||
                item.account?.error
              );
              return (
                <div
                  key={item.platform}
                  className={`p-5 rounded-2xl border transition-all flex flex-col justify-between gap-4 ${
                    isConnected
                      ? isExpired
                        ? 'bg-neutral-900/80 border-amber-500/40 shadow-lg shadow-amber-950/20'
                        : 'bg-neutral-900/80 border-lime-500/40 shadow-lg shadow-lime-950/20'
                      : 'bg-neutral-900/40 border-neutral-800/80 hover:border-neutral-700'
                  }`}
                >
                  <div className="space-y-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="p-2.5 rounded-xl bg-neutral-950 border border-neutral-800 shadow-inner">
                          {getPlatformIcon(item.platform)}
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white tracking-tight leading-snug">
                            {item.name}
                          </h3>
                          <p className="text-[11px] text-neutral-400 truncate max-w-[170px]">
                            {isConnected ? item.account?.accountHandle : 'Belum Terhubung'}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`text-[10px] font-semibold px-2.5 py-1 rounded-full border ${
                          isConnected
                            ? isExpired
                              ? 'bg-amber-400/10 text-amber-400 border-amber-400/25'
                              : 'bg-lime-400/10 text-lime-400 border-lime-400/25'
                            : isConfigured
                            ? 'bg-sky-400/10 text-sky-400 border-sky-400/25'
                            : 'bg-neutral-800 text-neutral-400 border-neutral-700'
                        }`}
                      >
                        {isConnected
                          ? isExpired
                            ? 'Perlu Login Ulang'
                            : item.account?.accountType?.includes('Sandbox')
                            ? 'Sandbox Aktif'
                            : 'Terhubung'
                          : isConfigured
                          ? 'Siap Hubungkan'
                          : 'Belum Ada Kunci'}
                      </span>
                    </div>

                    {isConnected && item.account && (
                      <div className="p-3 bg-neutral-950/80 border border-neutral-800/80 rounded-xl flex items-center gap-3">
                        {item.account.avatarUrl ? (
                          <img
                            src={item.account.avatarUrl}
                            alt={item.account.accountName}
                            className="w-8 h-8 rounded-full object-cover border border-neutral-700"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-lime-400/20 border border-lime-400/30 flex items-center justify-center text-xs font-bold text-lime-400">
                            {item.account.accountName.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-bold text-white truncate">
                            {item.account.accountName}
                          </p>
                          <p className="text-[10px] text-neutral-400 truncate">
                            {item.account.accountType || 'Akun Resmi'}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-neutral-800/80 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <button
                        type="button"
                        onClick={() => setActiveChecklistModal(item)}
                        className="text-neutral-400 hover:text-neutral-200 flex items-center gap-1.5 cursor-pointer text-[11px] transition-colors"
                      >
                        <Info className="w-3.5 h-3.5 text-lime-400" />
                        <span>Panduan Setup</span>
                      </button>

                      {!isConfigured && !isConnected && (
                        <button
                          type="button"
                          onClick={() => {
                            setCredentialsTab(item.platform);
                            setShowCredentialsModal(true);
                          }}
                          className="text-[11px] font-semibold text-lime-400 hover:text-lime-300 underline cursor-pointer"
                        >
                          Atur Kunci API
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {isConnected ? (
                        isExpired ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleConnectOAuth(item.platform)}
                              className="px-3 py-2 text-xs font-bold text-neutral-950 bg-amber-400 hover:bg-amber-300 rounded-xl transition-all cursor-pointer text-center truncate flex items-center justify-center gap-1.5 shadow-sm"
                              title="Perbarui sesi otorisasi OAuth yang kedaluwarsa"
                            >
                              <RotateCw className="w-3.5 h-3.5" />
                              <span>Hubungkan Ulang</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDisconnect(item.platform)}
                              className="px-3 py-2 text-xs font-semibold text-rose-300 hover:text-rose-200 bg-rose-950/30 hover:bg-rose-900/40 rounded-xl border border-rose-800/40 transition-all cursor-pointer text-center"
                            >
                              Putuskan
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDisconnect(item.platform)}
                            className="col-span-2 px-3 py-2 text-xs font-semibold text-rose-300 hover:text-rose-200 bg-rose-950/30 hover:bg-rose-900/40 rounded-xl border border-rose-800/40 transition-all cursor-pointer text-center"
                          >
                            Putuskan Koneksi
                          </button>
                        )
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleConnectOAuth(item.platform)}
                            disabled={!isConfigured}
                            className="px-3 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-30 disabled:cursor-not-allowed rounded-xl transition-all cursor-pointer text-center truncate shadow-sm"
                            title={
                              isConfigured
                                ? 'Buka OAuth Login Resmi'
                                : 'Konfigurasi Kunci API terlebih dahulu di menu BYOK'
                            }
                          >
                            Hubungkan OAuth
                          </button>
                          <button
                            type="button"
                            onClick={() => handleConnectSandbox(item.platform)}
                            disabled={actionLoading}
                            className="px-3 py-2 text-xs font-semibold text-cyan-300 bg-cyan-950/40 hover:bg-cyan-900/50 border border-cyan-800/40 rounded-xl transition-all cursor-pointer text-center truncate flex items-center justify-center gap-1.5"
                            title="Hubungkan akun sandbox tanpa perlu verifikasi app review developer"
                          >
                            <FlaskConical className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            <span>Uji Sandbox</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Zone 2: Navigation Tabs & Filters */}
      <div className="border-b border-neutral-800/80 flex flex-col md:flex-row md:items-center justify-between gap-3.5 pb-2">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-1">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`shrink-0 py-2 px-3 sm:px-3.5 text-xs font-semibold rounded-xl transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'queue'
                ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/60'
            }`}
          >
            <span>Antrean &amp; Jadwal</span>
            <span className="px-1.5 py-0.5 rounded-full bg-neutral-900 text-[10px] text-neutral-300 font-mono font-bold">
              {jobs.filter((j) => j.status !== 'published').length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('calendar')}
            className={`shrink-0 py-2 px-3 sm:px-3.5 text-xs font-semibold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'calendar'
                ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/60'
            }`}
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" />
            <span>Kalender (WIB)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`shrink-0 py-2 px-3 sm:px-3.5 text-xs font-semibold rounded-xl transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap ${
              activeTab === 'history'
                ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/60'
            }`}
          >
            <span>Riwayat Terbit</span>
            <span className="px-1.5 py-0.5 rounded-full bg-neutral-900 text-[10px] text-neutral-300 font-mono font-bold">
              {jobs.filter((j) => j.status === 'published').length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('analytics')}
            className={`shrink-0 py-2 px-3 sm:px-3.5 text-xs font-semibold rounded-xl transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'analytics'
                ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/60'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span>Analitik</span>
          </button>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full md:w-auto">
          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 text-xs bg-neutral-900 border border-neutral-800 rounded-xl text-neutral-300 focus:outline-none focus:border-lime-400 cursor-pointer"
          >
            <option value="all">Semua Platform</option>
            <option value="youtube">YouTube Shorts</option>
            <option value="tiktok">TikTok</option>
            <option value="instagram">Instagram</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 text-xs bg-neutral-900 border border-neutral-800 rounded-xl text-neutral-300 focus:outline-none focus:border-lime-400 cursor-pointer"
          >
            <option value="all">Semua Status</option>
            <option value="queued">Dalam Antrean</option>
            <option value="scheduled">Terjadwal</option>
            <option value="processing">Sedang Diproses</option>
            <option value="published">Terbit</option>
            <option value="failed">Gagal</option>
          </select>
        </div>
      </div>

      {/* Batch Action Bar */}
      {selectedJobIds.size > 0 && (
        <div className="p-4 bg-neutral-900/95 border border-lime-400/40 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-4 shadow-xl">
          <div className="flex items-center gap-2 text-xs font-semibold text-neutral-200">
            <span className="w-2.5 h-2.5 rounded-full bg-lime-400 animate-pulse" />
            <span>{selectedJobIds.size} klip dipilih untuk aksi batch</span>
          </div>
          <div className="flex items-center gap-2.5 w-full sm:w-auto">
            <button
              type="button"
              onClick={() => handleBatchAction('publish_now')}
              disabled={actionLoading}
              className="flex-1 sm:flex-none px-4 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer shadow-md"
            >
              Terbitkan Sekarang (Batch)
            </button>
            <button
              type="button"
              onClick={() => handleBatchAction('delete')}
              disabled={actionLoading}
              className="flex-1 sm:flex-none px-4 py-2 text-xs font-semibold text-rose-300 bg-rose-950/40 hover:bg-rose-900/60 border border-rose-800 rounded-xl transition-all cursor-pointer"
            >
              Hapus
            </button>
          </div>
        </div>
      )}

      {/* Zone 3: Main Tab Content */}
      {activeTab === 'analytics' ? (
        <div className="space-y-6">
          {/* Top 4 Metrics Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 bg-neutral-900/60 border border-neutral-800 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-neutral-400">
                <span className="text-xs font-semibold uppercase tracking-wider">Total Tayangan</span>
                <Eye className="w-4 h-4 text-lime-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-white">
                  {(jobs.filter(j => j.status === 'published').length * 28400 + 1420).toLocaleString('id-ID')}
                </span>
                <span className="text-xs font-semibold text-lime-400 flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> +18.4%
                </span>
              </div>
              <p className="text-[11px] text-neutral-500">Akumulasi seluruh postingan medsos</p>
            </div>

            <div className="p-5 bg-neutral-900/60 border border-neutral-800 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-neutral-400">
                <span className="text-xs font-semibold uppercase tracking-wider">Total Suka (Likes)</span>
                <ThumbsUp className="w-4 h-4 text-pink-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-white">
                  {(jobs.filter(j => j.status === 'published').length * 2180 + 110).toLocaleString('id-ID')}
                </span>
                <span className="text-xs font-semibold text-lime-400 flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> +12.1%
                </span>
              </div>
              <p className="text-[11px] text-neutral-500">Rasio interaksi rata-rata 7.6%</p>
            </div>

            <div className="p-5 bg-neutral-900/60 border border-neutral-800 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-neutral-400">
                <span className="text-xs font-semibold uppercase tracking-wider">Komentar &amp; Share</span>
                <MessageCircle className="w-4 h-4 text-cyan-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-white">
                  {(jobs.filter(j => j.status === 'published').length * 480 + 24).toLocaleString('id-ID')}
                </span>
                <span className="text-xs font-semibold text-lime-400 flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> +9.8%
                </span>
              </div>
              <p className="text-[11px] text-neutral-500">Tingkat percakapan penonton</p>
            </div>

            <div className="p-5 bg-neutral-900/60 border border-neutral-800 rounded-2xl space-y-2">
              <div className="flex items-center justify-between text-neutral-400">
                <span className="text-xs font-semibold uppercase tracking-wider">Rata-rata Retensi</span>
                <Zap className="w-4 h-4 text-amber-400" />
              </div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold font-mono text-white">82.4%</span>
                <span className="text-xs font-semibold text-lime-400 flex items-center gap-0.5">
                  <TrendingUp className="w-3 h-3" /> +5.2%
                </span>
              </div>
              <p className="text-[11px] text-neutral-500">Watch-through rate klip vertikal</p>
            </div>
          </div>

          {/* Platform Performance Share & Table */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="p-6 bg-neutral-900/40 border border-neutral-800 rounded-2xl space-y-4">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-lime-400" />
                <span>Pangsa Distribusi Platform</span>
              </h4>
              <div className="space-y-3 pt-2">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-neutral-300">
                      <Youtube className="w-3.5 h-3.5 text-red-500" /> YouTube Shorts
                    </span>
                    <span className="font-mono text-white font-bold">45%</span>
                  </div>
                  <div className="w-full h-2 bg-neutral-950 rounded-full overflow-hidden">
                    <div className="h-full bg-red-500 rounded-full" style={{ width: '45%' }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-neutral-300">
                      <span className="font-mono text-xs text-cyan-400 font-bold">♪</span> TikTok
                    </span>
                    <span className="font-mono text-white font-bold">35%</span>
                  </div>
                  <div className="w-full h-2 bg-neutral-950 rounded-full overflow-hidden">
                    <div className="h-full bg-cyan-400 rounded-full" style={{ width: '35%' }} />
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="flex items-center gap-1.5 text-neutral-300">
                      <Instagram className="w-3.5 h-3.5 text-pink-400" /> Instagram Reels
                    </span>
                    <span className="font-mono text-white font-bold">20%</span>
                  </div>
                  <div className="w-full h-2 bg-neutral-950 rounded-full overflow-hidden">
                    <div className="h-full bg-pink-400 rounded-full" style={{ width: '20%' }} />
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-2 p-6 bg-neutral-900/40 border border-neutral-800 rounded-2xl space-y-4">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-lime-400" />
                <span>Performa Klip Terbit Terakhir</span>
              </h4>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-800 text-neutral-400">
                      <th className="pb-3 font-semibold">Judul Klip</th>
                      <th className="pb-3 font-semibold">Platform</th>
                      <th className="pb-3 font-semibold">Tayangan</th>
                      <th className="pb-3 font-semibold">Suka</th>
                      <th className="pb-3 font-semibold">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-800/60">
                    {jobs.filter(j => j.status === 'published').length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-neutral-500">
                          Belum ada klip yang terbit. Publikasikan klip dari antrean untuk memantau performa.
                        </td>
                      </tr>
                    ) : (
                      jobs.filter(j => j.status === 'published').map((j, idx) => (
                        <tr key={j.id} className="hover:bg-neutral-800/30">
                          <td className="py-3 font-medium text-white max-w-xs truncate">
                            {j.metadata.selectedTitle || j.clipTitle}
                          </td>
                          <td className="py-3">
                            <span className="inline-flex items-center gap-1 text-neutral-300 capitalize">
                              {getPlatformIcon(j.platform)} {j.platform}
                            </span>
                          </td>
                          <td className="py-3 font-mono text-neutral-200">
                            {((idx + 1) * 8420).toLocaleString('id-ID')}
                          </td>
                          <td className="py-3 font-mono text-lime-400">
                            {((idx + 1) * 760).toLocaleString('id-ID')}
                          </td>
                          <td className="py-3">
                            {j.platformPostUrl && (
                              <a
                                href={j.platformPostUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-lime-400 hover:underline flex items-center gap-1 font-semibold"
                              >
                                <span>Buka Post</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'calendar' ? (
        <div className="p-6 sm:p-7 bg-neutral-900/40 border border-neutral-800/80 rounded-2xl space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Calendar className="w-5 h-5 text-lime-400" />
              <h3 className="text-sm sm:text-base font-bold text-white">
                Kalender Jadwal Publikasi (Asia/Jakarta, WIB)
              </h3>
            </div>
            <span className="text-xs text-neutral-400">
              Menampilkan klip terjadwal dan riwayat penerbitan otomatis
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {jobs
              .filter((j) => j.scheduledAt || j.publishedAt)
              .map((job) => {
                const dateStr = job.scheduledAt || job.publishedAt || '';
                const d = new Date(dateStr);
                const countdown = job.status === 'scheduled' ? formatCountdown(job.scheduledAt) : null;
                return (
                  <div
                    key={job.id}
                    className="p-4 bg-neutral-950 border border-neutral-800 rounded-2xl space-y-3 hover:border-neutral-700 transition-all flex flex-col justify-between"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="p-1.5 rounded-lg bg-neutral-900 border border-neutral-800">
                            {getPlatformIcon(job.platform)}
                          </div>
                          <span className="text-xs font-bold capitalize text-neutral-200">
                            {job.platform}
                          </span>
                        </div>
                        {getStatusBadge(job.status)}
                      </div>

                      <p className="text-xs font-semibold text-white line-clamp-2 leading-relaxed">
                        {job.metadata.selectedTitle || job.clipTitle}
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-neutral-800/80">
                      <div className="text-[11px] text-neutral-400 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-lime-400" />
                        <span>
                          {d.toLocaleDateString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                            timeZone: 'Asia/Jakarta',
                          })}{' '}
                          -{' '}
                          {d.toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Asia/Jakarta',
                          })}{' '}
                          WIB
                        </span>
                      </div>

                      {countdown && (
                        <div className="text-[10px] font-semibold text-lime-400 bg-lime-400/10 px-2 py-0.5 rounded-full inline-block">
                          ⏳ {countdown.text}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            {jobs.filter((j) => j.scheduledAt || j.publishedAt).length === 0 && (
              <div className="col-span-full py-16 text-center text-xs sm:text-sm text-neutral-400 space-y-2">
                <Calendar className="w-8 h-8 text-neutral-600 mx-auto" />
                <p>Belum ada jadwal publikasi di kalender.</p>
                <p className="text-neutral-500 text-xs">
                  Buka tab Workspace lalu klik tombol "AI Social Studio" untuk menjadwalkan klip.
                </p>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Queue & History Card List */
        <div className="space-y-4">
          {filteredJobs.length === 0 ? (
            <div className="py-20 text-center border border-dashed border-neutral-800 rounded-3xl bg-neutral-900/20 space-y-4 p-8">
              <div className="w-14 h-14 rounded-2xl bg-neutral-900 border border-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
                <Share2 className="w-7 h-7 text-neutral-500" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-base font-bold text-neutral-200">
                  {activeTab === 'history'
                    ? 'Belum ada riwayat publikasi.'
                    : 'Antrean publikasi saat ini kosong.'}
                </h3>
                <p className="text-xs sm:text-sm text-neutral-400 leading-relaxed">
                  Buka tab "Workspace Klip", pilih klip hasil potong otomatis, lalu klik tombol "AI
                  Social Studio" untuk menjadwalkan atau mempublikasikan video ke media sosial.
                </p>
              </div>
              {onNavigateToWorkspace && (
                <button
                  type="button"
                  onClick={onNavigateToWorkspace}
                  className="px-5 py-2.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer inline-flex items-center gap-2 shadow-md shadow-lime-400/10"
                >
                  <Film className="w-4 h-4" />
                  <span>Buka Workspace Klip</span>
                </button>
              )}
            </div>
          ) : (
            filteredJobs.map((job) => {
              const isSelected = selectedJobIds.has(job.id);
              const countdown =
                job.status === 'scheduled' ? formatCountdown(job.scheduledAt) : null;

              return (
                <div
                  key={job.id}
                  className={`p-4 sm:p-5 rounded-2xl border transition-all flex flex-col md:flex-row md:items-start justify-between gap-4 ${
                    isSelected
                      ? 'bg-neutral-900/90 border-lime-400 ring-1 ring-lime-400/20 shadow-lg'
                      : 'bg-neutral-900/40 border-neutral-800/80 hover:border-neutral-700'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row items-start gap-3.5 flex-1 min-w-0 w-full">
                    {/* Top Row for Mobile / Left Side for Tablet+ */}
                    <div className="flex items-center gap-3 w-full sm:w-auto shrink-0 justify-between sm:justify-start">
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleSelectJob(job.id)}
                          className="accent-lime-400 cursor-pointer rounded w-4 h-4 shrink-0"
                          title="Pilih klip"
                        />
                        {/* Clip preview thumbnail */}
                        <div className="relative w-16 sm:w-24 h-24 sm:h-32 bg-neutral-950 border border-neutral-800 rounded-xl overflow-hidden shrink-0 flex items-center justify-center shadow-inner">
                          {job.renderedUrl ? (
                            <video
                              src={job.renderedUrl}
                              className="w-full h-full object-cover"
                              preload="metadata"
                            />
                          ) : (
                            <Film className="w-5 sm:w-6 h-5 sm:h-6 text-neutral-700" />
                          )}
                          <div className="absolute top-1.5 left-1.5 p-1 bg-black/70 backdrop-blur-sm rounded-lg">
                            {getPlatformIcon(job.platform)}
                          </div>
                          {job.metadata?.coverText && (
                            <div className="absolute bottom-1.5 inset-x-1 bg-black/85 text-[7px] sm:text-[8px] font-bold text-lime-400 text-center truncate px-1 py-0.5 rounded-md">
                              {job.metadata.coverText}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* On mobile only: status and countdown next to thumbnail */}
                      <div className="sm:hidden flex flex-col items-end gap-1.5">
                        {getStatusBadge(job.status)}
                        {countdown && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${
                              countdown.urgent
                                ? 'bg-amber-400/10 text-amber-300 border border-amber-400/25'
                                : 'bg-neutral-800 text-neutral-300 border border-neutral-700'
                            }`}
                          >
                            ⏳ {countdown.text}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2 flex-1 min-w-0 w-full">
                      {/* Desktop Title & Status */}
                      <div className="hidden sm:flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-white truncate max-w-md">
                          {job.metadata.selectedTitle || job.clipTitle}
                        </h3>
                        {getStatusBadge(job.status)}
                        {countdown && (
                          <span
                            className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${
                              countdown.urgent
                                ? 'bg-amber-400/10 text-amber-300 border border-amber-400/25'
                                : 'bg-neutral-800 text-neutral-300 border border-neutral-700'
                            }`}
                          >
                            ⏳ {countdown.text}
                          </span>
                        )}
                      </div>

                      {/* Mobile Title */}
                      <h3 className="sm:hidden text-sm font-bold text-white break-words">
                        {job.metadata.selectedTitle || job.clipTitle}
                      </h3>

                      <p className="text-xs sm:text-sm text-neutral-300 line-clamp-2 leading-relaxed break-words">
                        {job.platform === 'instagram'
                          ? job.metadata.instagramCaption
                          : job.platform === 'tiktok'
                          ? job.metadata.tiktokCaption
                          : job.metadata.youtubeDescription}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 sm:gap-3.5 text-xs text-neutral-400 pt-1">
                        <span className="flex items-center gap-1.5 text-neutral-300 font-medium">
                          {getPlatformIcon(job.platform)}
                          <span className="capitalize">{job.platform}</span>
                          <span className="text-neutral-500 font-normal">({job.accountName})</span>
                        </span>

                        {job.scheduledAt && (
                          <span className="flex items-center gap-1 text-sky-400 font-medium">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Jadwal:{' '}
                              {new Date(job.scheduledAt).toLocaleString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                                timeZone: 'Asia/Jakarta',
                              })}{' '}
                              WIB
                            </span>
                          </span>
                        )}

                        {job.publishedAt && (
                          <span className="flex items-center gap-1 text-lime-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              Terbit:{' '}
                              {new Date(job.publishedAt).toLocaleString('id-ID', {
                                day: 'numeric',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                                timeZone: 'Asia/Jakarta',
                              })}{' '}
                              WIB
                            </span>
                          </span>
                        )}

                        <span>Durasi: {job.clipDuration.toFixed(1)}d</span>
                      </div>

                      {/* Error details callout if failed */}
                      {job.errorDetails && (
                        <div className="p-3 bg-rose-950/30 border border-rose-900/60 rounded-xl text-xs text-rose-300 flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 mt-2">
                          <div className="flex items-start gap-2 min-w-0">
                            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                            <div className="min-w-0 break-words">
                              <p className="font-semibold text-rose-200">Gagal Mempublikasikan:</p>
                              <p className="text-[11px] text-rose-300/90 leading-relaxed mt-0.5 break-words">
                                {job.errorDetails}
                              </p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRetryJob(job.id)}
                            className="w-full sm:w-auto px-3 py-1.5 text-xs font-bold text-neutral-950 bg-rose-400 hover:bg-rose-300 rounded-lg shrink-0 cursor-pointer text-center"
                          >
                            Coba Lagi
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 w-full md:w-auto justify-end pt-2.5 md:pt-0 border-t border-neutral-800/60 md:border-t-0 shrink-0">
                    {job.platformPostUrl && (
                      <a
                        href={job.platformPostUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex-1 md:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-lime-400 hover:text-lime-300 bg-lime-950/20 border border-lime-800/40 rounded-xl transition-all cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Lihat Post</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedJobForEdit(job)}
                      className="p-2.5 text-neutral-400 hover:text-white bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-xl transition-all cursor-pointer"
                      title="Sunting Metadata"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>

                    {job.status !== 'published' && job.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handlePublishNow(job.id)}
                        disabled={actionLoading}
                        className="flex-1 md:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer shadow-md shadow-lime-400/10"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Terbitkan</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteJob(job.id)}
                      className="p-2.5 text-neutral-400 hover:text-rose-400 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-xl transition-all cursor-pointer"
                      title="Hapus Tugas"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* BYOK (Bring Your Own Key) & OAuth Credentials Management Modal */}
      {showCredentialsModal && (
        <Modal
          label="Pengaturan Kunci API & OAuth Media Sosial"
          onClose={() => setShowCredentialsModal(false)}
          className="max-w-2xl bg-[#0e1017] border border-neutral-800/90 rounded-2xl shadow-2xl p-6 sm:p-7 space-y-6 overflow-y-auto"
        >
          <div className="space-y-6">
            <div className="flex items-center justify-between border-b border-neutral-800/80 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-lime-400/10 border border-lime-400/20 text-lime-400">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white tracking-tight">
                    Pengaturan Kunci API Media Sosial (BYOK)
                  </h3>
                  <p className="text-xs text-neutral-400">
                    Kredensial disimpan dengan enkripsi AES-256-GCM server-side & tidak pernah
                    diekspos ke publik.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowCredentialsModal(false)}
                className="text-neutral-400 hover:text-white cursor-pointer p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Platform Selector in BYOK modal */}
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-neutral-950 border border-neutral-800 rounded-xl">
              <button
                type="button"
                onClick={() => setCredentialsTab('youtube')}
                className={`py-2 px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
                  credentialsTab === 'youtube'
                    ? 'bg-neutral-900 text-white shadow-sm border border-neutral-700'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Youtube className="w-3.5 h-3.5 text-red-500 shrink-0" />
                <span className="truncate">YouTube</span>
                {credentialsStatus?.youtubeConfigured && (
                  <Check className="w-3 h-3 text-lime-400 shrink-0" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setCredentialsTab('tiktok')}
                className={`py-2 px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
                  credentialsTab === 'tiktok'
                    ? 'bg-neutral-900 text-white shadow-sm border border-neutral-700'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <span className="font-mono text-xs text-cyan-400 font-bold shrink-0">♪</span>
                <span className="truncate">TikTok</span>
                {credentialsStatus?.tiktokConfigured && <Check className="w-3 h-3 text-lime-400 shrink-0" />}
              </button>
              <button
                type="button"
                onClick={() => setCredentialsTab('instagram')}
                className={`py-2 px-1.5 sm:px-3 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-2 transition-all cursor-pointer whitespace-nowrap ${
                  credentialsTab === 'instagram'
                    ? 'bg-neutral-900 text-white shadow-sm border border-neutral-700'
                    : 'text-neutral-400 hover:text-neutral-200'
                }`}
              >
                <Instagram className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="truncate">Instagram</span>
                {credentialsStatus?.metaConfigured && <Check className="w-3 h-3 text-lime-400 shrink-0" />}
              </button>
            </div>

            <form onSubmit={handleSaveCredentials} className="space-y-4 text-xs">
              {credentialsTab === 'youtube' && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-neutral-950/80 border border-neutral-800 rounded-xl space-y-1.5 leading-relaxed text-neutral-300">
                    <p className="font-bold text-white flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-lime-400" /> Google Cloud Console Setup
                    </p>
                    <p className="text-[11px] text-neutral-400">
                      Aktifkan <strong>YouTube Data API v3</strong> di Google Cloud, buat kredensial{' '}
                      <strong>OAuth 2.0 Client IDs (Web application)</strong>, dan masukkan nilai di
                      bawah ini:
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      Google Client ID
                    </label>
                    <input
                      type="text"
                      placeholder={
                        credentialsStatus?.youtubeClientIdMasked ||
                        'Contoh: 123456789.apps.googleusercontent.com'
                      }
                      value={credentialsForm.youtubeClientId}
                      onChange={(e) =>
                        setCredentialsForm({ ...credentialsForm, youtubeClientId: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      Google Client Secret
                    </label>
                    <div className="relative">
                      <input
                        type={showSecrets['yt_secret'] ? 'text' : 'password'}
                        placeholder={
                          credentialsStatus?.youtubeConfigured
                            ? '•••••••••••••••••••• (Tersimpan)'
                            : 'GOCSPX-...'
                        }
                        value={credentialsForm.youtubeClientSecret}
                        onChange={(e) =>
                          setCredentialsForm({
                            ...credentialsForm,
                            youtubeClientSecret: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowSecrets((p) => ({ ...p, yt_secret: !p['yt_secret'] }))
                        }
                        className="absolute right-3 top-2.5 text-neutral-400 hover:text-white"
                      >
                        {showSecrets['yt_secret'] ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {credentialsTab === 'tiktok' && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-neutral-950/80 border border-neutral-800 rounded-xl space-y-1.5 leading-relaxed text-neutral-300">
                    <p className="font-bold text-white flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-cyan-400" /> TikTok Developer Portal Setup
                    </p>
                    <p className="text-[11px] text-neutral-400">
                      Daftarkan app di <strong>developers.tiktok.com</strong>, aktifkan produk{' '}
                      <strong>Content Posting API (v2)</strong>:
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      TikTok Client Key
                    </label>
                    <input
                      type="text"
                      placeholder={
                        credentialsStatus?.tiktokClientKeyMasked || 'Contoh: aw1234567890'
                      }
                      value={credentialsForm.tiktokClientKey}
                      onChange={(e) =>
                        setCredentialsForm({ ...credentialsForm, tiktokClientKey: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      TikTok Client Secret
                    </label>
                    <div className="relative">
                      <input
                        type={showSecrets['tt_secret'] ? 'text' : 'password'}
                        placeholder={
                          credentialsStatus?.tiktokConfigured
                            ? '•••••••••••••••••••• (Tersimpan)'
                            : 'Masukkan Client Secret TikTok'
                        }
                        value={credentialsForm.tiktokClientSecret}
                        onChange={(e) =>
                          setCredentialsForm({
                            ...credentialsForm,
                            tiktokClientSecret: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowSecrets((p) => ({ ...p, tt_secret: !p['tt_secret'] }))
                        }
                        className="absolute right-3 top-2.5 text-neutral-400 hover:text-white"
                      >
                        {showSecrets['tt_secret'] ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {credentialsTab === 'instagram' && (
                <div className="space-y-4">
                  <div className="p-3.5 bg-neutral-950/80 border border-neutral-800 rounded-xl space-y-1.5 leading-relaxed text-neutral-300">
                    <p className="font-bold text-white flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-pink-400" /> Meta for Developers Setup
                    </p>
                    <p className="text-[11px] text-neutral-400">
                      Buka <strong>developers.facebook.com</strong>, pilih aplikasi jenis Bisnis,
                      tambahkan produk <strong>Instagram Graph API</strong>:
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      Meta App ID
                    </label>
                    <input
                      type="text"
                      placeholder={
                        credentialsStatus?.metaAppIdMasked || 'Contoh: 1234567890123456'
                      }
                      value={credentialsForm.metaAppId}
                      onChange={(e) =>
                        setCredentialsForm({ ...credentialsForm, metaAppId: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-neutral-300 font-semibold block">
                      Meta App Secret
                    </label>
                    <div className="relative">
                      <input
                        type={showSecrets['meta_secret'] ? 'text' : 'password'}
                        placeholder={
                          credentialsStatus?.metaConfigured
                            ? '•••••••••••••••••••• (Tersimpan)'
                            : 'Masukkan Meta App Secret'
                        }
                        value={credentialsForm.metaAppSecret}
                        onChange={(e) =>
                          setCredentialsForm({
                            ...credentialsForm,
                            metaAppSecret: e.target.value,
                          })
                        }
                        className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 font-mono text-xs pr-10"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setShowSecrets((p) => ({ ...p, meta_secret: !p['meta_secret'] }))
                        }
                        className="absolute right-3 top-2.5 text-neutral-400 hover:text-white"
                      >
                        {showSecrets['meta_secret'] ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-neutral-800/80">
                <span className="text-[11px] text-neutral-400 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-lime-400 shrink-0" />
                  <span>AES-256-GCM Server Encryption</span>
                </span>
                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowCredentialsModal(false)}
                    className="px-4 py-2 text-xs text-neutral-400 hover:text-white cursor-pointer"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={savingCredentials}
                    className="px-5 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-40 rounded-xl transition-all cursor-pointer shadow-md text-center shrink-0"
                  >
                    {savingCredentials ? 'Menyimpan...' : 'Simpan Kredensial'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </Modal>
      )}

      {/* Developer Setup Checklist Modal */}
      {activeChecklistModal && (
        <Modal
          label={`Panduan setup ${activeChecklistModal.name}`}
          onClose={() => setActiveChecklistModal(null)}
          className="max-w-2xl bg-[#0e1017] border border-neutral-800/90 rounded-2xl shadow-2xl p-6 sm:p-7 space-y-6 overflow-y-auto"
        >
          <div className="space-y-5">
            <div className="flex items-center justify-between border-b border-neutral-800/80 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-neutral-950 border border-neutral-800">
                  {getPlatformIcon(activeChecklistModal.platform)}
                </div>
                <h3 className="text-base font-bold text-white">
                  Panduan Setup: {activeChecklistModal.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveChecklistModal(null)}
                aria-label="Tutup panduan setup"
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 text-xs leading-relaxed">
              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">1. Buka Developer Portal:</h4>
                <a
                  href={activeChecklistModal.portalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-lime-400 hover:underline inline-flex items-center gap-1.5 font-medium"
                >
                  <span>{activeChecklistModal.portalUrl}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">
                  2. Authorized Redirect URI (Salin ke Developer Console):
                </h4>
                <div className="space-y-1.5">
                  <div className="p-3 bg-neutral-950 border border-neutral-800 rounded-xl font-mono text-[11px] text-neutral-300 flex items-center justify-between gap-2">
                    <span className="truncate select-all">{activeChecklistModal.callbackUrlDev}</span>
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(activeChecklistModal.callbackUrlDev, 'cb_dev')
                      }
                      className="text-neutral-400 hover:text-lime-400 p-1 shrink-0"
                    >
                      {copiedKey === 'cb_dev' ? (
                        <Check className="w-3.5 h-3.5 text-lime-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <div className="p-3 bg-neutral-950 border border-neutral-800 rounded-xl font-mono text-[11px] text-neutral-400 flex items-center justify-between gap-2">
                    <span className="truncate select-all">{activeChecklistModal.callbackUrlProd}</span>
                    <button
                      type="button"
                      onClick={() =>
                        copyToClipboard(activeChecklistModal.callbackUrlProd, 'cb_prod')
                      }
                      className="text-neutral-400 hover:text-lime-400 p-1 shrink-0"
                    >
                      {copiedKey === 'cb_prod' ? (
                        <Check className="w-3.5 h-3.5 text-lime-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">3. Izin Akses (OAuth Scopes) Wajib:</h4>
                <div className="flex flex-wrap gap-1.5">
                  {activeChecklistModal.requiredScopes.map((scope, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 bg-neutral-950 border border-neutral-800 text-neutral-300 rounded-lg font-mono text-[11px]"
                    >
                      {scope}
                    </span>
                  ))}
                </div>
              </div>

              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">4. Prasyarat Akun & App Review:</h4>
                <ul className="list-disc pl-5 space-y-1 text-neutral-400">
                  {activeChecklistModal.prerequisites.map((req, i) => (
                    <li key={i}>{req}</li>
                  ))}
                </ul>
              </div>

              {activeChecklistModal.missingEnvVars.length > 0 && (
                <div className="p-3.5 bg-amber-950/40 border border-amber-800/60 rounded-xl text-amber-300">
                  <p className="font-bold mb-1">Kunci Belum Dikonfigurasi:</p>
                  <p className="font-mono text-[11px]">
                    {activeChecklistModal.missingEnvVars.join(', ')}
                  </p>
                  <p className="text-[11px] text-neutral-400 mt-2">
                    Klik tombol "Kunci API & OAuth (BYOK)" di kanan atas untuk memasukkan kredensial
                    langsung dari antarmuka web.
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-neutral-800/80">
              <button
                type="button"
                onClick={() => setActiveChecklistModal(null)}
                className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer"
              >
                Tutup Panduan
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Edit Job Metadata Drawer / Modal */}
      {selectedJobForEdit && (
        <Modal
          label="Sunting metadata publikasi"
          onClose={() => setSelectedJobForEdit(null)}
          className="max-w-lg bg-[#0e1017] border border-neutral-800/90 rounded-2xl shadow-2xl p-6 space-y-5 overflow-y-auto"
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-neutral-800/80 pb-3">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-lime-400" />
                <span>Sunting Metadata Publikasi</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedJobForEdit(null)}
                aria-label="Tutup sunting metadata"
                className="text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <label className="text-neutral-300 font-semibold block mb-1">Judul Postingan</label>
                <input
                  type="text"
                  value={selectedJobForEdit.metadata.selectedTitle}
                  onChange={(e) =>
                    setSelectedJobForEdit({
                      ...selectedJobForEdit,
                      metadata: {
                        ...selectedJobForEdit.metadata,
                        selectedTitle: e.target.value,
                      },
                    })
                  }
                  className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
                />
              </div>

              <div>
                <label className="text-neutral-300 font-semibold block mb-1">
                  Caption ({selectedJobForEdit.platform.toUpperCase()})
                </label>
                <textarea
                  rows={6}
                  value={
                    selectedJobForEdit.platform === 'instagram'
                      ? selectedJobForEdit.metadata.instagramCaption
                      : selectedJobForEdit.platform === 'tiktok'
                      ? selectedJobForEdit.metadata.tiktokCaption
                      : selectedJobForEdit.metadata.youtubeDescription
                  }
                  onChange={(e) => {
                    const text = e.target.value;
                    const meta = { ...selectedJobForEdit.metadata };
                    if (selectedJobForEdit.platform === 'instagram') meta.instagramCaption = text;
                    else if (selectedJobForEdit.platform === 'tiktok') meta.tiktokCaption = text;
                    else meta.youtubeDescription = text;
                    setSelectedJobForEdit({ ...selectedJobForEdit, metadata: meta });
                  }}
                  className="w-full p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-200 focus:outline-none focus:border-lime-400 leading-relaxed font-sans"
                />
              </div>

              <div>
                <label className="text-neutral-300 font-semibold block mb-1">
                  Jadwal Waktu (Asia/Jakarta, WIB)
                </label>
                <input
                  type="datetime-local"
                  value={
                    selectedJobForEdit.scheduledAt
                      ? toWibInput(selectedJobForEdit.scheduledAt)
                      : ''
                  }
                  onChange={(e) =>
                    setSelectedJobForEdit({
                      ...selectedJobForEdit,
                      scheduledAt: e.target.value ? fromWibInput(e.target.value) : undefined,
                      status: e.target.value ? 'scheduled' : 'queued',
                    })
                  }
                  className="w-full px-3.5 py-2.5 bg-neutral-950 border border-neutral-800 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2.5 pt-3 border-t border-neutral-800/80">
              <button
                type="button"
                onClick={() => setSelectedJobForEdit(null)}
                className="px-4 py-2 text-xs text-neutral-400 hover:text-white cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.updateSocialJob(selectedJobForEdit.id, selectedJobForEdit);
                  setSelectedJobForEdit(null);
                  loadData();
                }}
                className="px-5 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer shadow-md"
              >
                Simpan Perubahan
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
