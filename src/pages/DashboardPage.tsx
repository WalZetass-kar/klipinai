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
  const [filterStatus, setFilterStatus] = useState<'all' | 'completed' | 'processing' | 'failed'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [deletingSourceId, setDeletingSourceId] = useState<string | null>(null);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [pendingProjectId, setPendingProjectId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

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
    if (!window.confirm(`Hapus video sumber "${project.title}" dari server? Klip MP4 yang sudah dirender tetap disimpan.`)) return;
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
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-neutral-100">
            Koleksi Klip
          </h1>
          <p className="text-xs sm:text-sm text-neutral-400 mt-0.5">
            Potong video panjang jadi klip vertikal siap posting ke TikTok, Reels, dan Shorts.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onLoadDemoProject}
            className="px-3 py-2 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:bg-neutral-800 hover:text-white transition-colors cursor-pointer"
          >
            Muat Sampel Demo
          </button>
          <button
            type="button"
            onClick={() => onNavigate('new-project')}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-colors shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Proyek Baru</span>
          </button>
        </div>
      </div>

      {/* Compact Engine & Storage Status Bar */}
      {health && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-neutral-900/80 border border-neutral-800/80 rounded-xl text-xs">
          <div className="flex flex-wrap items-center gap-2.5 font-mono">
            <span className="flex items-center gap-1.5 text-neutral-300">
              <span className={`w-2 h-2 rounded-full ${health.localFfmpegAvailable ? 'bg-lime-400' : 'bg-red-400'}`} />
              <span>FFmpeg</span>
            </span>
            <span className="text-neutral-600">·</span>
            <span className="text-neutral-300">
              STT: {health.groqConfigured ? '⚡ Groq Whisper V3 (~300x)' : health.fasterWhisperAvailable ? 'Local Whisper' : 'Offline'}
            </span>
            {storageConfig && (
              <>
                <span className="text-neutral-600">·</span>
                <span className="text-neutral-400">
                  Disk: {storageConfig.freeDiskGb} GB bebas (Maks {storageConfig.effectiveMaxUploadGb} GB)
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefreshHealth}
              className="p-1 rounded text-neutral-400 hover:text-white transition-colors cursor-pointer"
              title="Perbarui status sistem"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('settings')}
              className="text-[11px] text-lime-400 hover:underline cursor-pointer"
            >
              Pengaturan Engine ➔
            </button>
          </div>
        </div>
      )}

      {storageNotice && (
        <div role="status" className="p-3.5 bg-neutral-900 border border-lime-400/50 rounded-md text-xs text-lime-300 font-mono">
          {storageNotice}
        </div>
      )}
      {actionError && <p role="alert" className="p-3 bg-red-950/40 border border-red-800 rounded text-sm text-red-200">{actionError}</p>}

      {/* Key Metrics Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4">
          <span className="text-xs text-neutral-400">Total Proyek</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-neutral-100 mt-1">
            {projects.length}
          </p>
        </div>
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4">
          <span className="text-xs text-neutral-400">Proyek Selesai</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-lime-400 mt-1">
            {completedCount}
          </p>
        </div>
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4">
          <span className="text-xs text-neutral-400">Total Kandidat / Segmen Klip</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-neutral-100 mt-1">
            {totalClips}
          </p>
        </div>
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4">
          <span className="text-xs text-neutral-400">Durasi Sumber Terproses</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-neutral-100 mt-1">
            {formatDuration(totalDurationSec)}
          </p>
        </div>
      </div>

      {/* Filter & Search Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-neutral-900 border border-neutral-800 rounded-md w-fit overflow-x-auto max-w-full">
          {[
            { id: 'all', label: 'Semua Proyek' },
            { id: 'completed', label: 'Selesai' },
            { id: 'processing', label: 'Sedang Diproses' },
            { id: 'failed', label: 'Gagal' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterStatus(tab.id as any)}
              aria-pressed={filterStatus === tab.id}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                filterStatus === tab.id
                  ? 'bg-neutral-800 text-lime-400'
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
          className="px-3.5 py-2 text-xs bg-neutral-900 border border-neutral-800 rounded-md text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-lime-400 w-full sm:w-72"
        />
      </div>

      {/* Projects Table / List */}
      {isLoading && projects.length === 0 ? <p role="status" className="p-8 text-sm text-neutral-300">Memuat proyek...</p> : loadError && projects.length === 0 ? null : filteredProjects.length === 0 ? (
        <div className="bg-neutral-900 border border-neutral-800 rounded-xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-neutral-800 flex items-center justify-center mx-auto text-neutral-400">
            <Film className="w-6 h-6 text-lime-400" />
          </div>
          <h3 className="text-sm font-semibold text-neutral-200">{projects.length ? 'Tidak ada proyek yang cocok' : 'Belum Ada Video'}</h3>
          <p className="text-xs text-neutral-400 max-w-sm mx-auto">
            {projects.length ? 'Ubah pencarian atau filter untuk melihat proyek lain.' : 'Unggah video atau muat sampel demo untuk melihat klip vertikal dan subtitle karaoke otomatis.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('new-project')}
              className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-lg hover:bg-lime-300 transition-colors cursor-pointer"
            >
              Mulai Unggah Video
            </button>
            <button
              type="button"
              onClick={onLoadDemoProject}
              className="px-4 py-2 text-xs font-medium text-neutral-300 bg-neutral-800 rounded-lg hover:bg-neutral-700 hover:text-white transition-colors cursor-pointer"
            >
              Coba Sampel Demo
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-neutral-900 border border-neutral-800 rounded-md divide-y divide-neutral-800">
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
                className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-neutral-900/60 transition-colors"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center gap-2.5">
                    {project.status === 'completed' && (
                      <CheckCircle2 className="w-4 h-4 text-lime-400 shrink-0" />
                    )}
                    {isProcessing && (
                      <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                    )}
                    {(project.status === 'failed' || project.status === 'cancelled') && (
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                    )}
                    <h3 className="text-sm font-semibold text-neutral-100 truncate">
                      {project.title}
                    </h3>
                  </div>

                  {/* Unboxed clean metadata with typographic separators */}
                  <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400 font-mono tabular-nums">
                    {project.isDemo && (
                      <>
                        <span className="text-lime-400">SAMPEL DEMO</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span className="break-all">{project.sourceFilename}</span>
                    {project.metadata?.filesizeBytes ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {project.sourceVideoDeleted
                            ? 'Video Sumber Dihapus (Hemat Disk)'
                            : formatBytesHuman(project.metadata.filesizeBytes)}
                        </span>
                      </>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <span>{formatDuration(project.metadata?.duration || 0)}</span>
                    <span aria-hidden="true">·</span>
                    <span>Rasio {project.targetAspectRatio}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-neutral-300">{project.clips.length} klip</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Status:{' '}
                      <strong
                        className={
                          project.status === 'completed'
                            ? 'text-lime-400 font-normal'
                            : project.status === 'failed'
                            ? 'text-red-400 font-normal'
                            : 'text-amber-400 font-normal'
                        }
                      >
                        {project.currentStage}
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {isProcessing ? (
                    <button
                      type="button"
                      onClick={() => onSelectProject(project, 'processing')}
                      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-neutral-950 border border-neutral-800 rounded hover:border-amber-400/50 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>Pantau Progres ({project.progress}%)</span>
                    </button>
                  ) : project.status === 'completed' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onSelectProject(project, 'workspace')}
                        className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <span>Review &amp; Edit Klip</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onSelectProject(project, 'export')}
                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded hover:border-neutral-700 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Ekspor MP4</span>
                      </button>
                      {hasActiveSourceFile && onDeleteSourceVideo && (
                        <button
                          type="button"
                          disabled={deletingSourceId === project.id}
                          onClick={() => handleRemoveSourceVideo(project)}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-neutral-300 bg-neutral-950 border border-neutral-800 rounded hover:text-amber-300 hover:border-amber-500/40 transition-colors whitespace-nowrap cursor-pointer"
                          title="Hapus berkas video sumber asli untuk menghemat disk (klip hasil render tetap tersimpan)"
                        >
                          <HardDrive className="w-3.5 h-3.5" />
                          <span>
                            {deletingSourceId === project.id ? 'Menghapus...' : 'Hapus Video Sumber'}
                          </span>
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {!project.isDemo && (
                        <button
                          type="button"
                          disabled={pendingProjectId !== null}
                          onClick={() => void runProjectAction(project.id, () => onRetryJob(project.id))}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          <span>Coba Lagi</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectProject(project, 'processing')}
                        className="px-3 py-1.5 text-xs font-medium text-red-300 bg-neutral-950 border border-neutral-800 rounded hover:border-red-500/40 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Lihat Log Error
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    disabled={pendingProjectId !== null}
                    aria-label={`Hapus proyek ${project.title}`}
                    onClick={() => void runProjectAction(project.id, () => onDeleteProject(project.id))}
                    className="p-1.5 text-neutral-500 hover:text-red-400 transition-colors cursor-pointer"
                    title="Hapus proyek beserta seluruh klip"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
