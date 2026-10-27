import React, { useState } from 'react';
import {
  Plus,
  Film,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Trash2,
  ArrowUpRight,
  Download,
  Terminal,
  RefreshCw,
  HardDrive,
} from 'lucide-react';
import { BackendHealth, PageRoute, Project } from '../types';
import { useConfirm } from '../components/ConfirmModal';

interface DashboardPageProps {
  projects: Project[];
  health: BackendHealth | null;
  isLoading?: boolean;
  loadError?: string | null;
  onSelectProject: (project: Project, targetRoute: PageRoute) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onDeleteSourceVideo?: (projectId: string) => Promise<void>;
  onRetryJob: (projectId: string) => Promise<void>;
  onNavigate: (route: PageRoute) => void;
  onLoadDemoProject: () => void;
  onRefreshHealth: () => void;
}

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  projects,
  health,
  isLoading = false,
  loadError,
  onSelectProject,
  onDeleteProject,
  onDeleteSourceVideo,
  onRetryJob,
  onNavigate,
  onLoadDemoProject,
  onRefreshHealth,
}) => {
  const [filterStatus, setFilterStatus] = useState<'all' | 'completed' | 'processing' | 'failed' | 'demo'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const { confirm: confirmDialog } = useConfirm();

  const runProjectAction = async (projectId: string, action: () => Promise<void>) => {
    if (pendingProjectId) return;
    setPendingProjectId(projectId);
    setActionError(null);
    try { await action(); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Tindakan gagal. Coba lagi.'); }
    finally { setPendingProjectId(null); }
  };

  const filteredProjects = projects.filter((p) => {
    const matchesSearch =
      p.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      p.sourceFilename.toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;
    if (filterStatus === 'all') return true;
    if (filterStatus === 'completed') return p.status === 'completed';
    if (filterStatus === 'failed') return p.status === 'failed' || p.status === 'cancelled';
    if (filterStatus === 'demo') return Boolean(p.isDemo);
    return ['queued', 'transcribing', 'analyzing', 'rendering'].includes(p.status);
  });

  const totalClips = projects.reduce((acc, p) => acc + p.clips.length, 0);
  const completedCount = projects.filter((p) => p.status === 'completed').length;
  const totalDurationSec = projects.reduce((acc, p) => acc + (p.metadata?.duration || 0), 0);

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (h > 0) return `${h}j ${m}m ${s}s`;
    return `${m}m ${s}s`;
  };

  const handleRemoveSourceVideo = async (project: Project) => {
    if (!onDeleteSourceVideo) return;
    const ok = await confirmDialog({
      title: `Hapus Video Sumber "${project.title}"?`,
      description: 'Berkas video sumber mentah akan dihapus dari server untuk menghemat kapasitas disk. Seluruh klip MP4 yang sudah dirender akan tetap tersimpan dengan aman.',
      confirmText: 'Hapus Video Sumber',
      cancelText: 'Batal',
      variant: 'warning',
      icon: 'trash',
      badge: 'Hemat Penyimpanan',
    });
    if (!ok) return;
    setDeletingSourceId(project.id);
    setStorageNotice(null);
    try {
      await onDeleteSourceVideo(project.id);
      setStorageNotice(
        `Berkas video sumber untuk "${project.title}" berhasil dihapus untuk menghemat disk. Seluruh klip hasil render tetap tersimpan.`
      );
      onRefreshHealth();
    } catch (err: any) {
      setStorageNotice(err.message || 'Gagal menghapus berkas video sumber.');
    } finally {
      setDeletingSourceId(null);
    }
  };

  const storageConfig = health?.storageConfig;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 pb-6 border-b border-neutral-800/80">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100">
            Koleksi Klip
          </h1>
          <p className="text-sm text-neutral-400 leading-relaxed max-w-xl">
            Kelola dan potong video panjang menjadi klip vertikal siap posting ke TikTok, Reels, dan YouTube Shorts.
          </p>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={onLoadDemoProject}
            className="flex-1 sm:flex-none px-4 py-2.5 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 hover:text-white transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none min-h-[40px] flex items-center justify-center"
          >
            Muat Sampel Demo
          </button>
          <button
            type="button"
            onClick={() => onNavigate('new-project')}
            className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-all shadow-sm hover:shadow-lime-400/20 cursor-pointer focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>Proyek Baru</span>
          </button>
        </div>
      </div>

      {/* Compact Engine & Storage Status Bar */}
      {health && (
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 bg-neutral-900/40 border border-neutral-800/80 rounded-2xl text-xs">
          <div className="flex flex-wrap items-center gap-3 font-mono">
            <span className="flex items-center gap-2 text-neutral-300">
              <span className={`w-2 h-2 rounded-full ${health.localFfmpegAvailable ? 'bg-lime-400' : 'bg-red-400'}`} />
              <span className="font-semibold">FFmpeg 7.0</span>
            </span>
            <span className="text-neutral-700">·</span>
            <span className="text-neutral-300">
              STT: {health.groqConfigured ? '⚡ Groq Whisper V3 (~300x realtime)' : health.fasterWhisperAvailable ? 'Local Whisper' : 'Offline'}
            </span>
            {storageConfig && (
              <>
                <span className="text-neutral-700">·</span>
                <span className="text-neutral-400">
                  Disk: <strong className="text-neutral-200">{storageConfig.freeDiskGb} GB</strong> bebas (Maks {storageConfig.effectiveMaxUploadGb} GB)
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onRefreshHealth}
              className="p-1.5 rounded-md text-neutral-400 hover:text-white hover:bg-neutral-800 transition-colors cursor-pointer"
              title="Perbarui status sistem"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-xs text-lime-400 hover:underline cursor-pointer font-medium"
            >
              Pengaturan Engine ➔
            </button>
          </div>
        </div>
      )}

      {storageNotice && (
        <div role="status" className="p-4 bg-neutral-900/60 border border-lime-400/50 rounded-xl text-xs text-lime-300 font-mono leading-relaxed">
          {storageNotice}
        </div>
      )}
      {actionError && <p role="alert" className="p-4 bg-red-950/40 border border-red-800 rounded-xl text-sm text-red-200 leading-relaxed">{actionError}</p>}

      {/* Key Metrics Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-5 sm:p-6 space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Total Proyek</span>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-neutral-100">
            {projects.length}
          </p>
        </div>
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-5 sm:p-6 space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Proyek Selesai</span>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-lime-400">
            {completedCount}
          </p>
        </div>
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-5 sm:p-6 space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Total Kandidat Klip</span>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-neutral-100">
            {totalClips}
          </p>
        </div>
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-5 sm:p-6 space-y-1.5">
          <span className="text-xs font-medium text-neutral-400">Durasi Terproses</span>
          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-neutral-100">
            {formatDuration(totalDurationSec)}
          </p>
        </div>
      </div>

      {/* Filter & Search Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1.5 p-1 bg-neutral-900/70 border border-neutral-800/80 rounded-xl w-fit overflow-x-auto max-w-full">
          {[
            { id: 'all', label: 'Semua Proyek' },
            { id: 'completed', label: 'Selesai' },
            { id: 'processing', label: 'Sedang Diproses' },
            { id: 'failed', label: 'Gagal' },
            { id: 'demo', label: 'Sampel Demo' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id as any)}
              aria-pressed={filterStatus === tab.id}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer min-h-[36px] flex items-center focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none ${
                filterStatus === tab.id
                  ? 'bg-neutral-800 text-lime-400 font-semibold shadow-sm'
                  : 'text-neutral-400 hover:text-neutral-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <input
          aria-label="Cari proyek berdasarkan judul atau nama berkas"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Cari judul proyek atau nama berkas..."
          className="px-4 py-2.5 text-xs bg-neutral-900/70 border border-neutral-800/80 rounded-xl text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-lime-400 w-full sm:w-80 font-medium"
        />
      </div>

      {/* Projects Table / List */}
      {isLoading && projects.length === 0 ? (
        <p role="status" className="p-8 text-sm text-neutral-300">
          Memuat proyek...
        </p>
      ) : loadError && projects.length === 0 ? null : filteredProjects.length === 0 ? (
        <div className="bg-neutral-900/30 border border-neutral-800/80 rounded-2xl p-12 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-neutral-900 flex items-center justify-center mx-auto text-neutral-400 border border-neutral-800">
            <Film className="w-6 h-6 text-lime-400" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-neutral-200">
              {projects.length ? 'Tidak ada proyek yang cocok' : 'Belum Ada Video'}
            </h3>
            <p className="text-sm text-neutral-400 max-w-md mx-auto leading-relaxed">
              {projects.length
                ? 'Ubah pencarian atau filter untuk melihat proyek lain.'
                : 'Unggah video atau muat sampel demo untuk melihat klip vertikal dan subtitle karaoke otomatis.'}
            </p>
          </div>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('new-project')}
              className="px-5 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-colors cursor-pointer"
            >
              Mulai Unggah Video
            </button>
            <button
              type="button"
              onClick={onLoadDemoProject}
              className="px-5 py-2.5 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 hover:text-white transition-colors cursor-pointer"
            >
              Coba Sampel Demo
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredProjects.map((project) => {
            const isProcessing = ['queued', 'transcribing', 'analyzing', 'rendering'].includes(
              project.status
            );
            const hasActiveSourceFile =
              !project.isDemo &&
              !project.sourceVideoDeleted &&
              Boolean(project.metadata?.filepath);

            return (
              <div
                key={project.id}
                className="p-5 sm:p-6 rounded-2xl bg-neutral-900/30 border border-neutral-800/80 hover:border-neutral-700/80 hover:bg-neutral-900/50 transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-5"
              >
                <div className="space-y-2.5 min-w-0 flex-1">
                  <div className="flex items-center gap-3">
                    {project.status === 'completed' && (
                      <CheckCircle2 className="w-5 h-5 text-lime-400 shrink-0" />
                    )}
                    {isProcessing && (
                      <Loader2 className="w-5 h-5 text-amber-400 animate-spin shrink-0" />
                    )}
                    {(project.status === 'failed' || project.status === 'cancelled') && (
                      <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
                    )}
                    <h3 className="text-base font-semibold text-neutral-100 leading-snug">
                      {project.title}
                    </h3>
                  </div>

                  {/* Clean spacious metadata tags */}
                  <div className="flex flex-wrap items-center gap-2.5 text-xs text-neutral-400 leading-relaxed font-mono">
                    {project.isDemo && (
                      <span className="px-2 py-0.5 rounded bg-lime-400/10 text-lime-400 border border-lime-400/20 font-bold">
                        SAMPEL DEMO
                      </span>
                    )}
                    <span className="text-neutral-300">{project.sourceFilename}</span>
                    <span className="text-neutral-700">·</span>
                    {project.metadata?.filesizeBytes ? (
                      <>
                        <span>
                          {project.sourceVideoDeleted
                            ? 'Video Asli Dihapus (Hemat Disk)'
                            : formatBytesHuman(project.metadata.filesizeBytes)}
                        </span>
                        <span className="text-neutral-700">·</span>
                      </>
                    ) : null}
                    <span>{formatDuration(project.metadata?.duration || 0)}</span>
                    <span className="text-neutral-700">·</span>
                    <span>Rasio {project.targetAspectRatio}</span>
                    <span className="text-neutral-700">·</span>
                    <span className="text-neutral-200 font-semibold">{project.clips.length} klip</span>
                    <span className="text-neutral-700">·</span>
                    <span>
                      Status:{' '}
                      <strong
                        className={
                          project.status === 'completed'
                            ? 'text-lime-400 font-semibold'
                            : project.status === 'failed'
                            ? 'text-red-400 font-semibold'
                            : 'text-amber-400 font-semibold'
                        }
                      >
                        {project.currentStage}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2.5 shrink-0 pt-2 lg:pt-0">
                  {isProcessing ? (
                    <button
                      type="button"
                      onClick={() => onSelectProject(project, 'processing')}
                      className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-lg hover:border-amber-400 transition-colors whitespace-nowrap cursor-pointer min-h-[38px] focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-none"
                    >
                      <Clock className="w-4 h-4" />
                      <span>Pantau Progres ({project.progress}%)</span>
                    </button>
                  ) : project.status === 'completed' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectProject(project, 'workspace')}
                        className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-colors whitespace-nowrap cursor-pointer shadow-sm min-h-[38px] focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none"
                      >
                        <span>Review &amp; Edit Klip</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectProject(project, 'export')}
                        className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 hover:text-white transition-colors whitespace-nowrap cursor-pointer min-h-[38px] focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Ekspor MP4</span>
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectProject(project, 'processing')}
                      className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 hover:text-white transition-colors whitespace-nowrap cursor-pointer min-h-[38px] focus-visible:ring-2 focus-visible:ring-lime-400 focus-visible:outline-none"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Detail Eror &amp; Log</span>
                    </button>
                  )}

                  {/* Context menu actions: Delete source / Delete project */}
                  <div className="flex items-center gap-1.5 pl-2 border-l border-neutral-800">
                    {hasActiveSourceFile && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSourceVideo(project)}
                        disabled={deletingSourceId === project.id}
                        className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-neutral-400 hover:text-amber-300 hover:bg-neutral-900 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-none"
                        title="Hapus video sumber asli untuk hemat disk (klip MP4 tetap tersimpan)"
                        aria-label={`Hapus berkas video sumber asli ${project.title}`}
                      >
                        <HardDrive className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteProject(project.id)}
                      className="p-2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-neutral-500 hover:text-red-400 hover:bg-neutral-900 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-red-400 focus-visible:outline-none"
                      title="Hapus proyek ini"
                      aria-label={`Hapus seluruh proyek ${project.title}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
