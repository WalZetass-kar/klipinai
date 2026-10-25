import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle2,
  Loader2,
  AlertTriangle,
  XCircle,
  ArrowRight,
  Terminal,
  ArrowLeft,
  RefreshCw,
  Clock,
  Activity,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Film,
  Check,
} from 'lucide-react';
import { PageRoute, Project } from '../types';

interface ProcessingPageProps {
  project: Project;
  onCancelJob: (projectId: string) => Promise<void>;
  onRetryJob: (projectId: string) => Promise<void>;
  onNavigate: (route: PageRoute) => void;
}

interface ClippostStageItem {
  id: string;
  number: number;
  title: string;
  desc: string;
  subDetail?: string;
  isDone: boolean;
  isActive: boolean;
  progressPercent: number;
}

function formatDurationId(totalSeconds: number): string {
  const clamped = Math.max(0, Math.round(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${hrs} jam ${mins} menit ${secs} detik`;
  }
  if (mins <= 0) {
    return `${secs} detik`;
  }
  return `${mins} menit ${secs} detik`;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ProcessingPage: React.FC<ProcessingPageProps> = ({
  project,
  onCancelJob,
  onRetryJob,
  onNavigate,
}) => {
  const isRunning = ['queued', 'transcribing', 'analyzing', 'rendering'].includes(project.status);
  const canRetry = project.status === 'failed' || project.status === 'cancelled';
  const isAutoSplit = project.splitMode === 'auto_split';

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [pendingAction, setPendingAction] = useState<'cancel' | 'retry' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const handleAction = async (action: 'cancel' | 'retry') => {
    if (pendingAction) return;
    setPendingAction(action);
    setActionError(null);
    try { await (action === 'cancel' ? onCancelJob(project.id) : onRetryJob(project.id)); }
    catch (error) { setActionError(error instanceof Error ? error.message : 'Tindakan gagal. Coba lagi.'); }
    finally { setPendingAction(null); }
  };

  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning]);

  // Elapsed calculations
  const createdMs = Date.parse(project.createdAt) || nowMs;
  const updatedMs = Date.parse(project.updatedAt) || nowMs;
  const elapsedSeconds = Math.max(0, Math.floor(((isRunning ? nowMs : updatedMs) - createdMs) / 1000));
  const secondsSinceLastUpdate = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));

  // Compute dynamic ETA
  const computeEstimatedRemainingSeconds = (): number => {
    if (project.status === 'completed') return 0;
    if (!isRunning) return 0;

    if (
      typeof project.estimatedRemainingSeconds === 'number' &&
      project.estimatedRemainingSeconds > 0
    ) {
      return Math.max(2, project.estimatedRemainingSeconds - secondsSinceLastUpdate);
    }

    const vidDur = project.metadata?.duration && project.metadata.duration > 0 ? project.metadata.duration : 45;
    const progress = Math.max(5, Math.min(99, project.progress || 5));

    let baseTotalEstimate = Math.max(18, Math.min(3600, Math.round(vidDur * 0.45 + 14)));
    if (project.transcriptCached) {
      baseTotalEstimate = Math.max(10, Math.round(baseTotalEstimate * 0.45));
    }

    const remainingByRatio = Math.round(baseTotalEstimate * ((100 - progress) / 100));
    const velocityEstimate =
      elapsedSeconds > 3 && progress > 8
        ? Math.round((elapsedSeconds / progress) * (100 - progress))
        : remainingByRatio;

    const blended = Math.round(remainingByRatio * 0.6 + velocityEstimate * 0.4);
    return Math.max(2, Math.min(7200, blended - Math.min(blended - 2, Math.floor(secondsSinceLastUpdate * 0.5))));
  };

  const etaSeconds = computeEstimatedRemainingSeconds();

  // Clippost 3-Stage Progress Representation
  const clippostStages: ClippostStageItem[] = isAutoSplit
    ? [
        {
          id: 'stage_1',
          number: 1,
          title: 'Validasi Video & Audio',
          desc: 'Memeriksa kontainer, durasi eksak, dan mengekstrak audio',
          subDetail: 'ffprobe & stream audio mono',
          isDone: project.status === 'completed' || project.progress >= 25,
          isActive: isRunning && project.progress < 25,
          progressPercent:
            project.status === 'completed' || project.progress >= 25
              ? 100
              : Math.min(99, Math.round((project.progress / 25) * 100)),
        },
        {
          id: 'stage_2',
          number: 2,
          title: 'Penyelarasan Kalimat & Manifest',
          desc: 'Menghitung batas potongan berurutan tanpa celah (zero-gap)',
          subDetail: 'Penyusunan manifest segmen berurutan',
          isDone: project.status === 'completed' || project.progress >= 50,
          isActive: isRunning && project.progress >= 25 && project.progress < 50,
          progressPercent:
            project.status === 'completed' || project.progress >= 50
              ? 100
              : project.progress < 25
              ? 0
              : Math.min(99, Math.round(((project.progress - 25) / 25) * 100)),
        },
        {
          id: 'stage_3',
          number: 3,
          title: 'Ekspor Segmen MP4',
          desc: 'Memotong dan merender seluruh segmen MP4 kualitas asli',
          subDetail: project.manifest
            ? `Merender segmen ${
                project.manifest.segments.filter((s) => s.status === 'completed').length
              }/${project.manifest.segments.length}`
            : 'FFmpeg resumable segment renderer',
          isDone: project.status === 'completed' || project.progress >= 100,
          isActive: isRunning && project.progress >= 50,
          progressPercent:
            project.status === 'completed' || project.progress >= 100
              ? 100
              : project.progress < 50
              ? 0
              : Math.min(99, Math.round(((project.progress - 50) / 50) * 100)),
        },
      ]
    : [
        {
          id: 'stage_1',
          number: 1,
          title: 'Baca Audio',
          desc: 'Mengekstrak audio & transkripsi kata demi kata untuk karaoke',
          subDetail: project.transcriptCached
            ? '⚡ Memuat transkrip dari cache lokal'
            : 'faster-whisper Bahasa Indonesia (word timestamps)',
          isDone:
            project.status === 'completed' ||
            ['analyzing', 'rendering'].includes(project.status) ||
            project.progress >= 50,
          isActive:
            isRunning &&
            (['queued', 'transcribing'].includes(project.status) || project.progress < 50),
          progressPercent:
            project.status === 'completed' ||
            ['analyzing', 'rendering'].includes(project.status) ||
            project.progress >= 50
              ? 100
              : Math.min(99, Math.round((project.progress / 50) * 100)),
        },
        {
          id: 'stage_2',
          number: 2,
          title: 'Deteksi Momen',
          desc: 'Deteksi hook 3-baris / quote, batas kalimat utuh & skor virality',
          subDetail: '⏳ Menganalisis bagian momen kandidat...',
          isDone:
            project.status === 'completed' ||
            project.status === 'rendering' ||
            project.progress >= 75,
          isActive:
            isRunning &&
            (project.status === 'analyzing' ||
              (project.progress >= 50 && project.progress < 75)),
          progressPercent:
            project.status === 'completed' ||
            project.status === 'rendering' ||
            project.progress >= 75
              ? 100
              : project.progress < 50
              ? 0
              : Math.min(99, Math.round(((project.progress - 50) / 25) * 100)),
        },
        {
          id: 'stage_3',
          number: 3,
          title: 'Ekspor Klip',
          desc: 'Reframing vertikal 1080p, background blur & burn-in karaoke ASS',
          subDetail: 'FFmpeg 1080p (H.264 + AAC + Subtitle ASS)',
          isDone: project.status === 'completed' || project.progress >= 100,
          isActive:
            isRunning &&
            (project.status === 'rendering' ||
              (project.progress >= 75 && project.progress < 100)),
          progressPercent:
            project.status === 'completed' || project.progress >= 100
              ? 100
              : project.progress < 75
              ? 0
              : Math.min(99, Math.round(((project.progress - 75) / 25) * 100)),
        },
      ];

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-[#0E1013] text-neutral-100 flex flex-col justify-center items-center px-4 py-8">
      <div className="w-full max-w-xl space-y-6">
        {/* Top Mini Header Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-white transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Dashboard</span>
          </button>

          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-full bg-neutral-900 border border-neutral-800 text-[11px] font-mono text-neutral-400 flex items-center gap-1">
              <Film className="w-3 h-3 text-orange-400" />
              <span>{project.targetAspectRatio || '9:16'}</span>
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-orange-500/10 border border-orange-500/30 text-[11px] font-mono font-medium text-orange-400">
              {isAutoSplit ? 'Auto Split' : 'AI Highlight (Clippost)'}
            </span>
          </div>
        </div>

        {/* The Clippost Clean 3-Stage Progress Card */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="bg-[#14161A] border border-neutral-800/90 rounded-2xl p-6 md:p-8 shadow-2xl relative overflow-hidden space-y-6"
        >
          {/* Subtle Background Glow when Active */}
          {isRunning && (
            <div className="absolute top-0 right-0 w-64 h-64 bg-orange-500/5 rounded-full blur-3xl pointer-events-none -mr-20 -mt-20" />
          )}

          {/* Project Title & Metadata Header */}
          <div className="space-y-1.5 text-center pb-2 border-b border-neutral-800/60">
            <h1 className="text-lg md:text-xl font-bold text-white tracking-wide truncate px-2">
              {project.title}
            </h1>
            <p className="text-xs text-neutral-400 font-mono truncate">
              {project.sourceFilename}
              {project.metadata?.duration ? ` · Durasi: ${formatClock(project.metadata.duration)}` : ''}
              {project.cropMode === 'blur_background' ? ' · Blur Background' : ''}
            </p>
          </div>

          {/* 3-Stage Stepper List (process.png Layout) */}
          <div className="space-y-3.5">
            {clippostStages.map((stage) => {
              return (
                <div
                  key={stage.id}
                  className={`flex items-start justify-between gap-4 p-4 rounded-xl border transition-all ${
                    stage.isDone
                      ? 'bg-[#181B20]/60 border-neutral-800 text-neutral-200'
                      : stage.isActive
                      ? 'bg-neutral-900 border-orange-500/50 shadow-lg shadow-orange-950/20'
                      : 'bg-neutral-950/40 border-neutral-800/40 text-neutral-500'
                  }`}
                >
                  <div className="flex items-start gap-3.5">
                    {/* Stage Status Icon Badge */}
                    <div className="mt-0.5 shrink-0">
                      {stage.isDone ? (
                        <div className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/60 flex items-center justify-center text-emerald-400">
                          <Check className="w-3.5 h-3.5 stroke-[3]" />
                        </div>
                      ) : stage.isActive ? (
                        <div className="w-6 h-6 rounded-full bg-orange-500/20 border border-orange-500/60 flex items-center justify-center text-orange-400">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        </div>
                      ) : (
                        <div className="w-6 h-6 rounded-full bg-neutral-800/80 border border-neutral-700/60 flex items-center justify-center text-neutral-500 text-xs font-mono font-bold">
                          {stage.number}
                        </div>
                      )}
                    </div>

                    {/* Stage Label & Details */}
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-sm font-bold tracking-tight ${
                            stage.isActive
                              ? 'text-white'
                              : stage.isDone
                              ? 'text-neutral-200'
                              : 'text-neutral-500'
                          }`}
                        >
                          {stage.number}. {stage.title}
                        </span>
                        {stage.isActive && (
                          <span className="px-2 py-0.5 text-[10px] font-mono font-semibold bg-orange-500/20 text-orange-400 rounded-full animate-pulse">
                            Aktif
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-400 leading-snug">{stage.desc}</p>
                      {stage.isActive && stage.subDetail && (
                        <p className="text-[11px] font-mono text-orange-400/90 pt-0.5 flex items-center gap-1">
                          <span>{stage.subDetail}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Stage Progress Indicator */}
                  <div className="shrink-0 text-right font-mono text-xs font-semibold pt-0.5">
                    {stage.isDone ? (
                      <span className="text-emerald-400 flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>100%</span>
                      </span>
                    ) : stage.isActive ? (
                      <span className="text-orange-400">{stage.progressPercent}%</span>
                    ) : (
                      <span className="text-neutral-600">Menunggu</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Master Progress Bar & Live Status */}
          <div className="space-y-3 pt-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-neutral-400 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-orange-400" />
                <span>
                  {project.status === 'completed'
                    ? 'Pemrosesan Selesai (100%)'
                    : project.status === 'failed'
                    ? 'Pemrosesan Terhenti'
                    : project.status === 'cancelled'
                    ? 'Proses Dibatalkan'
                    : project.currentStage || 'Sedang memproses video...'}
                </span>
              </span>
              <span className="text-lg font-bold text-orange-400 tabular-nums">
                {project.progress}%
              </span>
            </div>

            {/* Visual Bar */}
            <div role="progressbar" aria-label="Pemrosesan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.max(0, Math.min(100, project.progress))} className="w-full h-3 bg-neutral-900 border border-neutral-800 rounded-full overflow-hidden p-0.5">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: `${project.progress}%` }}
                transition={{ duration: 0.4 }}
                className={`h-full rounded-full ${
                  project.status === 'failed'
                    ? 'bg-red-500'
                    : project.status === 'cancelled'
                    ? 'bg-neutral-600'
                    : project.status === 'completed'
                    ? 'bg-emerald-400'
                    : 'bg-gradient-to-r from-[#FF5500] to-[#FF8800]'
                }`}
              />
            </div>

            {/* Elapsed Time & ETA Clock Banner */}
            <div className="flex flex-wrap gap-2 items-center justify-between text-xs font-mono text-neutral-400 pt-1">
              <div className="flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-neutral-500" />
                <span>Waktu Berjalan:</span>
                <span className="text-neutral-200 font-semibold">{formatClock(elapsedSeconds)}</span>
              </div>
              <div>
                {isRunning ? (
                  <span className="text-amber-300">
                    Estimasi Sisa: ~{formatDurationId(etaSeconds)}
                  </span>
                ) : project.status === 'completed' ? (
                  <span className="text-emerald-400 font-semibold">✓ Siap Ditinjau</span>
                ) : null}
              </div>
            </div>
          </div>

          {/* Action Buttons Section */}
          <div className="pt-2">
            {actionError && <p role="alert" className="mb-3 p-3 rounded border border-red-800 text-xs text-red-200">{actionError}</p>}
            {isRunning && (
              <button
                type="button"
                onClick={() => void handleAction('cancel')}
                disabled={pendingAction !== null}
                className="w-full py-3 rounded-xl border border-red-500/40 bg-red-950/20 hover:bg-red-950/40 text-red-300 text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
              >
                <XCircle className="w-4 h-4 text-red-400" />
                <span>{pendingAction === 'cancel' ? 'Membatalkan...' : 'Hentikan Proses (Batalkan)'}</span>
              </button>
            )}

            {canRetry && (
              <div className="space-y-3">
                {project.status === 'failed' && (
                  <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800 text-xs text-red-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Pemrosesan Terhenti</p>
                      <p className="font-mono text-[11px] text-red-300 mt-0.5">
                        {project.errorMessage || 'Kendala koneksi atau alokasi pemrosesan.'}
                      </p>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => void handleAction('retry')}
                  disabled={pendingAction !== null}
                  className="w-full py-3 rounded-xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 text-white text-sm font-bold shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{pendingAction === 'retry' ? 'Mengulang...' : 'Ulangi Proses (Retry)'}</span>
                </button>
              </div>
            )}

            {project.status === 'completed' && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-800 text-xs text-emerald-200 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span className="font-semibold">{project.clips.length ? `${project.clips.filter((clip) => clip.isRendered).length} dari ${project.clips.length} klip siap diunduh. Tinjau hasil di Workspace.` : 'Pemrosesan selesai tanpa kandidat klip.'}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigate('export')}
                    className="py-3 px-4 rounded-xl border border-neutral-800 bg-[#181B20] hover:bg-neutral-800 text-neutral-200 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Unduh ZIP &amp; File MP4</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('workspace')}
                    className="py-3 px-4 rounded-xl bg-gradient-to-r from-[#FF5500] to-[#FF3700] hover:from-[#FF6611] hover:to-[#FF4400] text-white text-xs font-bold shadow-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 fill-white" />
                    <span>Buka Workspace Review</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </motion.div>

        {/* Collapsible Technical Drawer & Execution Logs */}
        <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl overflow-hidden shadow-sm">
          <button
            type="button"
            onClick={() => setShowTechnicalDetails((v) => !v)}
            aria-expanded={showTechnicalDetails}
            aria-controls="processing-logs"
            className="w-full px-4 py-3 flex items-center justify-between text-xs font-mono text-neutral-400 hover:text-white transition-colors cursor-pointer bg-[#14161A]"
          >
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-orange-400" />
              <span>Detail Eksekusi Mesin &amp; Log Real-Time</span>
            </div>
            {showTechnicalDetails ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          <AnimatePresence>
            {showTechnicalDetails && (
              <motion.div
                id="processing-logs"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.2 }}
                className="border-t border-neutral-800 p-4 space-y-3 bg-[#0E1013]"
              >
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                  <div className="p-2 bg-[#14161A] border border-neutral-800 rounded">
                    <span className="text-neutral-500 block text-[10px]">ID Tugas</span>
                    <span className="text-neutral-200 truncate block">{project.id}</span>
                  </div>
                  <div className="p-2 bg-[#14161A] border border-neutral-800 rounded">
                    <span className="text-neutral-500 block text-[10px]">Resolusi</span>
                    <span className="text-neutral-200 truncate block">
                      {project.metadata?.width}x{project.metadata?.height}
                    </span>
                  </div>
                  <div className="p-2 bg-[#14161A] border border-neutral-800 rounded">
                    <span className="text-neutral-500 block text-[10px]">Codec</span>
                    <span className="text-neutral-200 truncate block">
                      {project.metadata?.videoCodec} / {project.metadata?.audioCodec}
                    </span>
                  </div>
                  <div className="p-2 bg-[#14161A] border border-neutral-800 rounded">
                    <span className="text-neutral-500 block text-[10px]">Cache Transkrip</span>
                    <span className="text-neutral-200 truncate block">
                      {project.transcriptCached ? 'Aktif (Hit)' : 'Non-aktif'}
                    </span>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] font-mono text-neutral-400 block">
                    Console Logs Real-Time:
                  </span>
                  <div className="p-3 bg-black border border-neutral-800/80 rounded-lg max-h-48 overflow-y-auto font-mono text-[11px] text-neutral-400 space-y-1">
                    {(project.logs && project.logs.length > 0
                      ? project.logs
                      : ['[INFO] Menunggu inisialisasi pipeline video...']
                    ).map((line, i) => (
                      <div key={i} className="leading-relaxed break-all">
                        {line}
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
};
