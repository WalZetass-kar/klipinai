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
} from 'lucide-react';
import {
  PageRoute,
  PlatformSetupChecklist,
  PublishingJob,
  SocialAccount,
  SocialPlatform,
  SocialPublishStatus,
} from '../types';
import { api } from '../services/api';
import { Modal } from '../components/Modal';
import { fromWibInput, toWibInput } from '../utils/schedule';

interface PublishingPageProps {
  onNavigate?: (route: PageRoute) => void;
  onNavigateToWorkspace?: () => void;
}

export const PublishingPage: React.FC<PublishingPageProps> = ({
  onNavigate,
  onNavigateToWorkspace = () => onNavigate?.('workspace'),
}) => {
  const [activeTab, setActiveTab] = useState<'queue' | 'calendar' | 'history'>('queue');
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
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(
    null
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadingRef = React.useRef(false);

  const loadData = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    try {
      const [platformStatus, connectedAccs, queueList] = await Promise.all([
        api.getSocialPlatformStatus(),
        api.getSocialAccounts(),
        api.getSocialQueue(),
      ]);
      setChecklists(platformStatus);
      setAccounts(connectedAccs);
      setJobs(queueList);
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
    const interval = setInterval(loadData, 8000);
    return () => clearInterval(interval);
  }, [loadData]);

  // OAuth postMessage listener
  useEffect(() => {
    const handleAuthMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (!origin.endsWith('.run.app') && !origin.includes('localhost') && !origin.includes('127.0.0.1')) {
        return;
      }
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        setStatusMessage({
          text: `Akun ${event.data.platform?.toUpperCase() || ''} berhasil terhubung!`,
          type: 'success',
        });
        loadData();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        setStatusMessage({
          text: `Otorisasi gagal: ${event.data.error || 'Terjadi kesalahan'}`,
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
        alert('Mohon izinkan popup di browser Anda untuk menghubungkan akun.');
      }
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handleDisconnect = async (platform: SocialPlatform) => {
    if (!confirm(`Yakin ingin memutuskan koneksi akun ${platform.toUpperCase()}?`)) return;
    try {
      await api.disconnectSocialAccount(platform);
      setStatusMessage({ text: `Akun ${platform.toUpperCase()} diputuskan.`, type: 'success' });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handlePublishNow = async (jobId: string) => {
    setActionLoading(true);
    try {
      await api.publishSocialJobNow(jobId);
      setStatusMessage({ text: 'Publikasi klip sedang dikirim ke platform!', type: 'success' });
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
      setStatusMessage({ text: 'Mencoba ulang publikasi klip...', type: 'success' });
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    if (!confirm('Hapus tugas ini dari antrean publikasi?')) return;
    try {
      await api.deleteSocialJob(jobId);
      loadData();
    } catch (err: any) {
      setStatusMessage({ text: err.message, type: 'error' });
    }
  };

  const handleBatchAction = async (action: 'publish_now' | 'schedule' | 'delete' | 'approve') => {
    if (selectedJobIds.size === 0) return;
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

  const toggleSelectJob = (id: string) => {
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Filtered lists
  const filteredJobs = jobs.filter((j) => {
    if (statusFilter !== 'all' && j.status !== statusFilter) return false;
    if (platformFilter !== 'all' && j.platform !== platformFilter) return false;
    if (activeTab === 'history') return j.status === 'published' || j.status === 'failed';
    return j.status !== 'published';
  });

  const getPlatformIcon = (platform: SocialPlatform) => {
    if (platform === 'instagram') return <Instagram className="w-4 h-4 text-pink-400" />;
    if (platform === 'tiktok') return <span className="font-mono text-sm leading-none text-cyan-400">♪</span>;
    return <Youtube className="w-4 h-4 text-red-500" />;
  };

  const getStatusBadge = (status: SocialPublishStatus) => {
    const config: Record<SocialPublishStatus, { label: string; color: string; bg: string }> = {
      queued: { label: 'Dalam Antrean', color: 'text-amber-400', bg: 'bg-amber-400/10 border-amber-400/20' },
      scheduled: { label: 'Terjadwal', color: 'text-blue-400', bg: 'bg-blue-400/10 border-blue-400/20' },
      uploading: { label: 'Mengunggah...', color: 'text-cyan-400', bg: 'bg-cyan-400/10 border-cyan-400/20' },
      processing: { label: 'Memproses di Server Medsos...', color: 'text-purple-400', bg: 'bg-purple-400/10 border-purple-400/20' },
      published: { label: 'Berhasil Terbit', color: 'text-lime-400', bg: 'bg-lime-400/10 border-lime-400/20' },
      failed: { label: 'Gagal', color: 'text-red-400', bg: 'bg-red-400/10 border-red-400/20' },
      cancelled: { label: 'Dibatalkan', color: 'text-neutral-400', bg: 'bg-neutral-800 border-neutral-700' },
    };
    const c = config[status] || config.queued;
    return (
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded-full border ${c.bg} ${c.color}`}>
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
    <div className="min-h-[calc(100vh-61px)] bg-neutral-950 text-neutral-100 p-6 md:p-8 space-y-8 max-w-7xl mx-auto">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-neutral-800">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-lime-400/10 border border-lime-400/20 rounded-lg text-lime-400">
              <Share2 className="w-5 h-5" />
            </div>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-white">
              AI Social Publishing Studio
            </h1>
          </div>
          <p className="text-xs md:text-sm text-neutral-400 mt-1">
            Publikasikan klip langsung ke Instagram Reels, TikTok, dan YouTube Shorts dengan metadata AI & penjadwalan otomatis WIB (Asia/Jakarta).
          </p>
        </div>

        {onNavigateToWorkspace && (
          <button
            type="button"
            onClick={onNavigateToWorkspace}
            className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-lg hover:border-lime-400/50 hover:text-white transition-colors cursor-pointer self-start md:self-auto"
          >
            <Film className="w-4 h-4 text-lime-400" />
            <span>Pilih Klip dari Workspace</span>
          </button>
        )}
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between gap-3 ${
            statusMessage.type === 'success'
              ? 'bg-lime-950/40 border-lime-800 text-lime-300'
              : 'bg-red-950/40 border-red-800 text-red-300'
          }`}
        >
          <span role="status">{statusMessage.text}</span>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-neutral-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {loadError && <div role="alert" className="p-3.5 rounded-lg border border-red-800 bg-red-950/40 text-xs text-red-200">{loadError} <button type="button" onClick={() => void loadData()} className="ml-2 underline">Coba lagi</button></div>}

      {/* Zone 1: Connected Social Accounts Cards */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold text-neutral-300 uppercase tracking-wider flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-lime-400" />
            <span>Koneksi Akun Resmi Media Sosial</span>
          </h2>
          <span className="text-[11px] text-neutral-400">
            Menggunakan OAuth resmi & enkripsi AES-256 server-side
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {loading && checklists.length === 0 ? <p role="status" className="p-6 text-sm text-neutral-300">Memuat koneksi akun...</p> : checklists.length === 0 ? <p className="p-6 text-sm text-neutral-400">Belum ada informasi koneksi platform.</p> : checklists.map((item) => {
            const isConnected = item.connected && item.account;
            return (
              <div
                key={item.platform}
                className={`p-4 rounded-xl border transition-all ${
                  isConnected
                    ? 'bg-neutral-900/80 border-lime-500/30'
                    : 'bg-neutral-900/40 border-neutral-800'
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-lg bg-neutral-950 border border-neutral-800">
                      {getPlatformIcon(item.platform)}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">{item.name}</h3>
                      <p className="text-[11px] text-neutral-400">
                        {isConnected ? item.account?.accountHandle : 'Belum Terhubung'}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                      isConnected
                        ? 'bg-lime-400/10 text-lime-400 border-lime-400/20'
                        : 'bg-neutral-800 text-neutral-400 border-neutral-700'
                    }`}
                  >
                    {isConnected ? 'Terhubung' : 'Offline'}
                  </span>
                </div>

                <div className="pt-2 border-t border-neutral-800/80 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveChecklistModal(item)}
                    className="text-neutral-400 hover:text-neutral-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5 text-lime-400" />
                    <span>Panduan Setup</span>
                  </button>

                  {isConnected ? (
                    <button
                      type="button"
                      onClick={() => handleDisconnect(item.platform)}
                      className="px-2.5 py-1 text-xs text-red-400 hover:text-red-300 hover:bg-red-950/30 rounded border border-red-900/40 transition-colors cursor-pointer"
                    >
                      Putuskan
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleConnectOAuth(item.platform)}
                      disabled={!item.configured}
                      className="px-3 py-1.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-40 disabled:cursor-not-allowed rounded transition-colors cursor-pointer"
                    >
                      Hubungkan Akun
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Zone 2: Navigation Tabs (Queue, Calendar, History) */}
      <div className="border-b border-neutral-800 flex items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`py-3 text-xs md:text-sm font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeTab === 'queue'
                ? 'border-lime-400 text-lime-400'
                : 'border-transparent text-neutral-400 hover:text-white'
            }`}
          >
            <span>Antrean & Jadwal</span>
            <span className="px-1.5 py-0.5 rounded-full bg-neutral-800 text-[10px] text-neutral-300 font-mono">
              {jobs.filter((j) => j.status !== 'published').length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('calendar')}
            className={`py-3 text-xs md:text-sm font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeTab === 'calendar'
                ? 'border-lime-400 text-lime-400'
                : 'border-transparent text-neutral-400 hover:text-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Kalender Publikasi (WIB)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`py-3 text-xs md:text-sm font-bold border-b-2 transition-colors cursor-pointer flex items-center gap-2 ${
              activeTab === 'history'
                ? 'border-lime-400 text-lime-400'
                : 'border-transparent text-neutral-400 hover:text-white'
            }`}
          >
            <span>Riwayat Terbit</span>
            <span className="px-1.5 py-0.5 rounded-full bg-neutral-800 text-[10px] text-neutral-300 font-mono">
              {jobs.filter((j) => j.status === 'published').length}
            </span>
          </button>
        </div>

        {/* Filters */}
        <div className="flex items-center gap-2.5">
          <select
            value={platformFilter}
            onChange={(e) => setPlatformFilter(e.target.value)}
            className="px-2.5 py-1 text-xs bg-neutral-900 border border-neutral-800 rounded text-neutral-300 focus:outline-none focus:border-lime-400"
          >
            <option value="all">Semua Platform</option>
            <option value="instagram">Instagram</option>
            <option value="tiktok">TikTok</option>
            <option value="youtube">YouTube</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-2.5 py-1 text-xs bg-neutral-900 border border-neutral-800 rounded text-neutral-300 focus:outline-none focus:border-lime-400"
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
        <div className="p-3 bg-neutral-900 border border-lime-400/40 rounded-xl flex items-center justify-between gap-4">
          <span className="text-xs font-semibold text-neutral-200">
            {selectedJobIds.size} klip dipilih
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleBatchAction('publish_now')}
              disabled={actionLoading}
              className="px-3 py-1.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded transition-colors cursor-pointer"
            >
              Terbitkan Sekarang (Batch)
            </button>
            <button
              type="button"
              onClick={() => handleBatchAction('delete')}
              disabled={actionLoading}
              className="px-3 py-1.5 text-xs font-bold text-red-400 bg-red-950/40 hover:bg-red-900/60 border border-red-800 rounded transition-colors cursor-pointer"
            >
              Hapus
            </button>
          </div>
        </div>
      )}

      {/* Zone 3: Main Tab Content */}
      {activeTab === 'calendar' ? (
        <div className="p-6 bg-neutral-900/50 border border-neutral-800 rounded-xl space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-lime-400" />
              <span>Kalender Jadwal Publikasi (Zona Waktu Asia/Jakarta)</span>
            </h3>
            <span className="text-xs text-neutral-400">
              Menampilkan klip yang terjadwal dan telah terbit
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {jobs
              .filter((j) => j.scheduledAt || j.publishedAt)
              .map((job) => {
                const dateStr = job.scheduledAt || job.publishedAt || '';
                const d = new Date(dateStr);
                return (
                  <div
                    key={job.id}
                    className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-lg space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        {getPlatformIcon(job.platform)}
                        <span className="text-xs font-bold capitalize text-neutral-200">
                          {job.platform}
                        </span>
                      </div>
                      {getStatusBadge(job.status)}
                    </div>
                    <p className="text-xs font-semibold text-white line-clamp-2">
                      {job.metadata.selectedTitle || job.clipTitle}
                    </p>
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
                  </div>
                );
              })}
            {jobs.filter((j) => j.scheduledAt || j.publishedAt).length === 0 && (
              <div className="col-span-full py-12 text-center text-xs text-neutral-400">
                Belum ada jadwal publikasi di kalender. Pilih klip dari Workspace lalu klik "AI Social Studio" untuk menjadwalkan.
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Queue & History Card List */
        <div className="space-y-3">
          {filteredJobs.length === 0 ? (
            <div className="py-20 text-center border border-dashed border-neutral-800 rounded-2xl bg-neutral-900/20 space-y-3">
              <div className="w-12 h-12 rounded-full bg-neutral-900 border border-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
                <Share2 className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-neutral-200">
                {activeTab === 'history'
                  ? 'Belum ada riwayat publikasi.'
                  : 'Antrean publikasi saat ini kosong.'}
              </h3>
              <p className="text-xs text-neutral-400 max-w-md mx-auto">
                Buka tab "Workspace Klip" atau "Ekspor MP4", lalu klik tombol "AI Social Studio" pada
                klip yang ingin Anda jadwalkan atau publikasikan ke media sosial.
              </p>
              {onNavigateToWorkspace && (
                <button
                  type="button"
                  onClick={onNavigateToWorkspace}
                  className="px-4 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-2"
                >
                  <Film className="w-4 h-4" />
                  <span>Buka Workspace Klip</span>
                </button>
              )}
            </div>
          ) : (
            filteredJobs.map((job) => {
              const isSelected = selectedJobIds.has(job.id);
              return (
                <div
                  key={job.id}
                  className={`p-4 rounded-xl border transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
                    isSelected
                      ? 'bg-neutral-900/90 border-lime-400/50'
                      : 'bg-neutral-900/40 border-neutral-800 hover:border-neutral-700'
                  }`}
                >
                  <div className="flex items-start gap-3.5 flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleSelectJob(job.id)}
                      className="mt-1 accent-lime-400 cursor-pointer rounded"
                    />

                    {/* Clip preview thumbnail */}
                    <div className="relative w-20 h-28 bg-neutral-950 border border-neutral-800 rounded-lg overflow-hidden shrink-0 flex items-center justify-center">
                      {job.renderedUrl ? (
                        <video
                          src={job.renderedUrl}
                          className="w-full h-full object-cover"
                          preload="metadata"
                        />
                      ) : (
                        <Film className="w-6 h-6 text-neutral-700" />
                      )}
                      <div className="absolute top-1 left-1 p-1 bg-black/60 rounded">
                        {getPlatformIcon(job.platform)}
                      </div>
                      {job.metadata?.coverText && (
                        <div className="absolute bottom-1 inset-x-1 bg-black/80 text-[8px] font-bold text-lime-400 text-center truncate px-1 py-0.5 rounded">
                          {job.metadata.coverText}
                        </div>
                      )}
                    </div>

                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-white truncate max-w-md">
                          {job.metadata.selectedTitle || job.clipTitle}
                        </span>
                        {getStatusBadge(job.status)}
                      </div>

                      <p className="text-xs text-neutral-400 line-clamp-2 font-sans">
                        {job.platform === 'instagram'
                          ? job.metadata.instagramCaption
                          : job.platform === 'tiktok'
                          ? job.metadata.tiktokCaption
                          : job.metadata.youtubeDescription}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-neutral-400 pt-1">
                        <span className="flex items-center gap-1 text-neutral-300">
                          {getPlatformIcon(job.platform)}
                          <span className="capitalize font-semibold">{job.platform}</span>
                          <span className="text-neutral-500">({job.accountName})</span>
                        </span>

                        {job.scheduledAt && (
                          <span className="flex items-center gap-1 text-blue-400">
                            <Clock className="w-3.5 h-3.5" />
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
                          <span className="flex items-center gap-1 text-lime-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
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
                        <div className="p-2.5 bg-red-950/30 border border-red-900/60 rounded text-xs text-red-300 flex items-start gap-2 mt-1.5">
                          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                          <div className="flex-1 min-w-0">
                            <p className="font-semibold">Gagal Mempublikasikan:</p>
                            <p className="text-[11px] text-red-400">{job.errorDetails}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRetryJob(job.id)}
                            className="px-2.5 py-1 text-xs font-bold text-neutral-950 bg-red-400 hover:bg-red-300 rounded shrink-0 cursor-pointer"
                          >
                            Coba Lagi
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 self-end md:self-center shrink-0">
                    {job.platformPostUrl && (
                      <a
                        href={job.platformPostUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-lime-400 hover:text-lime-300 bg-lime-950/20 border border-lime-800/40 rounded-lg transition-colors cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Lihat Postingan</span>
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedJobForEdit(job)}
                      className="p-2 text-neutral-400 hover:text-white bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-lg transition-colors cursor-pointer"
                      title="Sunting Metadata"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>

                    {job.status !== 'published' && job.status !== 'uploading' && (
                      <button
                        type="button"
                        onClick={() => handlePublishNow(job.id)}
                        disabled={actionLoading}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-lg transition-colors cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Terbitkan Sekarang</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDeleteJob(job.id)}
                      className="p-2 text-neutral-400 hover:text-red-400 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-lg transition-colors cursor-pointer"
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

      {/* Developer Setup Checklist Modal */}
      {activeChecklistModal && (
        <Modal label={`Panduan setup ${activeChecklistModal.name}`} onClose={() => setActiveChecklistModal(null)} className="max-w-2xl bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl p-6 space-y-5 overflow-y-auto">
          <div className="relative w-full">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <div className="flex items-center gap-2.5">
                {getPlatformIcon(activeChecklistModal.platform)}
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

            <div className="space-y-4 text-xs">
              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">1. Buka Developer Portal:</h4>
                <a
                  href={activeChecklistModal.portalUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-lime-400 hover:underline flex items-center gap-1.5 font-medium"
                >
                  <span>{activeChecklistModal.portalUrl}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">
                  2. Daftarkan Callback URL (Authorized Redirect URI):
                </h4>
                <div className="p-2.5 bg-neutral-950 border border-neutral-800 rounded font-mono text-[11px] text-neutral-300 break-all select-all">
                  {activeChecklistModal.callbackUrlDev}
                </div>
                <div className="p-2.5 bg-neutral-950 border border-neutral-800 rounded font-mono text-[11px] text-neutral-400 break-all select-all mt-1">
                  {activeChecklistModal.callbackUrlProd}
                </div>
              </div>

              <div>
                <h4 className="font-bold text-neutral-200 mb-1.5">3. Izin Akses (OAuth Scopes) Wajib:</h4>
                <div className="flex flex-wrap gap-1.5">
                  {activeChecklistModal.requiredScopes.map((scope, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 bg-neutral-950 border border-neutral-800 text-neutral-300 rounded font-mono text-[11px]"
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
                <div className="p-3 bg-amber-950/40 border border-amber-800/60 rounded-lg text-amber-300">
                  <p className="font-bold mb-1">Variabel Lingkungan Belum Terpasang di Server:</p>
                  <p className="font-mono text-[11px]">
                    {activeChecklistModal.missingEnvVars.join(', ')}
                  </p>
                </div>
              )}
            </div>

            <div className="flex justify-end pt-3 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => setActiveChecklistModal(null)}
                className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-lg transition-colors cursor-pointer"
              >
                Tutup Panduan
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* Edit Job Metadata Drawer / Modal */}
      {selectedJobForEdit && (
        <Modal label="Sunting metadata publikasi" onClose={() => setSelectedJobForEdit(null)} className="max-w-lg bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl p-6 space-y-4 overflow-y-auto">
          <div className="relative w-full">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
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

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-400 block mb-1">Judul Postingan</label>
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
                  className="w-full px-3 py-2 bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                />
              </div>

              <div>
                <label className="text-neutral-400 block mb-1">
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
                  className="w-full p-3 bg-neutral-950 border border-neutral-800 rounded text-neutral-200 focus:outline-none focus:border-lime-400"
                />
              </div>

              <div>
                <label className="text-neutral-400 block mb-1">Jadwal Waktu (Asia/Jakarta, WIB)</label>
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
                  className="w-full px-3 py-2 bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => setSelectedJobForEdit(null)}
                className="px-3 py-1.5 text-xs text-neutral-400 hover:text-white cursor-pointer"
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
                className="px-4 py-2 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded transition-colors cursor-pointer"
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
