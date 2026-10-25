import React, { useEffect, useState } from 'react';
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
} from 'lucide-react';
import { PageRoute, Project } from '../types';

interface ProcessingPageProps {
  project: Project;
  onCancelJob: (projectId: string) => void;
  onRetryJob: (projectId: string) => void;
  onNavigate: (route: PageRoute) => void;
}

interface PipelineStepSpec {
  key: string;
  shortLabel: string;
  label: string;
  detail: string;
  startPct: number;
  endPct: number;
}

const AI_HIGHLIGHT_STEPS: PipelineStepSpec[] = [
  {
    key: 'queued',
    shortLabel: 'Metadata & Audio',
    label: '01. Validasi Kontainer & Ekstraksi Audio WAV 16kHz (ffprobe + FFmpeg)',
    detail: 'Memeriksa codec, resolusi, frame rate, dan mengekstrak jalur audio mono 16kHz.',
    startPct: 0,
    endPct: 25,
  },
  {
    key: 'transcribing',
    shortLabel: 'Transkripsi Bahasa Indonesia',
    label: '02. Transkripsi Bahasa Indonesia & Word Timestamps (faster-whisper / Cache SHA-256)',
    detail: 'Mengubah ucapan menjadi teks bahasa Indonesia dengan penanda waktu per kata untuk karaoke.',
    startPct: 25,
    endPct: 65,
  },
  {
    key: 'analyzing',
    shortLabel: 'Deteksi Momen & Hook',
    label: '03. Analisis Batas Kalimat Utuh & Skor Hook Klip',
    detail: 'Menyusun kandidat klip tanpa memotong kalimat di tengah pembicaraan.',
    startPct: 65,
    endPct: 80,
  },
  {
    key: 'rendering',
    shortLabel: 'Render MP4 & Subtitle ASS',
    label: '04. Reframing Vertikal & Burn-in Subtitle Karaoke ASS (FFmpeg)',
    detail: 'Mengenkode video MP4 (H.264 + AAC) dengan subtitle karaoke yang tersinkronisasi.',
    startPct: 80,
    endPct: 100,
  },
];

const AUTO_SPLIT_STEPS: PipelineStepSpec[] = [
  {
    key: 'queued',
    shortLabel: 'Validasi ffprobe',
    label: '01. Validasi Kontainer Video & Durasi Sumber (ffprobe)',
    detail: 'Memeriksa durasi eksak, resolusi asli, frame rate, dan stream audio.',
    startPct: 0,
    endPct: 25,
  },
  {
    key: 'transcribing',
    shortLabel: 'Penyelarasan Kalimat',
    label: '02. Penyelarasan Batas Kalimat / Interval Waktu Kontigu',
    detail: 'Menghitung titik potong berurutan tanpa celah (zero-gap) di sepanjang durasi video.',
    startPct: 25,
    endPct: 50,
  },
  {
    key: 'analyzing',
    shortLabel: 'Manifest Auto Split',
    label: '03. Penyusunan Manifest Segmen & Validasi Segmen Akhir',
    detail: 'Membuat manifest.json berisi indeks, waktu mulai, waktu selesai, dan path setiap segmen.',
    startPct: 50,
    endPct: 55,
  },
  {
    key: 'rendering',
    shortLabel: 'Render Segmen MP4',
    label: '04. Pemotongan & Rendering Segmen MP4 Berurutan (FFmpeg Resumable)',
    detail: 'Mengekspor setiap segmen menjadi berkas MP4 terpisah dengan kualitas video & audio asli.',
    startPct: 55,
    endPct: 100,
  },
];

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
  const PIPELINE_STEPS = isAutoSplit ? AUTO_SPLIT_STEPS : AI_HIGHLIGHT_STEPS;

  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning]);

  // Calculate elapsed seconds since project creation (or stage start)
  const createdMs = Date.parse(project.createdAt) || nowMs;
  const updatedMs = Date.parse(project.updatedAt) || nowMs;
  const elapsedSeconds = Math.max(1, Math.floor((nowMs - createdMs) / 1000));
  const secondsSinceLastUpdate = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));

  // Compute dynamic ETA (Estimasi Waktu Sisa) based on API status, video duration, and live progress rate
  const computeEstimatedRemainingSeconds = (): number => {
    if (project.status === 'completed') return 0;
    if (!isRunning) return 0;

    // 1. If backend provided an explicit estimate, count down smoothly from last update timestamp
    if (
      typeof project.estimatedRemainingSeconds === 'number' &&
      project.estimatedRemainingSeconds > 0
    ) {
      return Math.max(2, project.estimatedRemainingSeconds - secondsSinceLastUpdate);
    }

    // 2. Fallback heuristic based on video duration, stage, and progress velocity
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

  // Determine current active pipeline step and its sub-stage completion percentage
  const activeStep =
    PIPELINE_STEPS.find(
      (s) => project.progress >= s.startPct && project.progress < s.endPct
    ) || PIPELINE_STEPS[PIPELINE_STEPS.length - 1];

  const activeStepSpan = Math.max(1, activeStep.endPct - activeStep.startPct);
  const activeStepSubProgress =
    project.status === 'completed'
      ? 100
      : Math.max(
          5,
          Math.min(
            99,
            Math.round(((project.progress - activeStep.startPct) / activeStepSpan) * 100)
          )
        );

  const getStagePredictionText = (): string => {
    if (project.status === 'completed') {
      return isAutoSplit
        ? 'Seluruh segmen Auto Split dan berkas manifest telah selesai di-render.'
        : 'Seluruh proses transkripsi, analisis hook, dan rendering FFmpeg telah selesai.';
    }
    if (project.status === 'failed') {
      return 'Proses terhenti karena kendala teknis. Silakan periksa pesan error di bawah atau klik Coba Lagi.';
    }
    if (project.status === 'cancelled') {
      return 'Proses dibatalkan oleh pengguna.';
    }
    if (isAutoSplit) {
      const doneSegs = project.manifest?.segments.filter((s) => s.status === 'completed').length || 0;
      const totalSegs = project.manifest?.segments.length || project.estimatedSegmentCount || 0;
      if (totalSegs > 0) {
        return `Memotong segmen berurutan (${doneSegs}/${totalSegs} segmen selesai) — estimasi selesai dalam ~${formatDurationId(
          etaSeconds
        )}.`;
      }
    }
    if (project.status === 'queued' || project.progress < 25) {
      return 'Mengekstrak metadata ffprobe & jalur audio WAV 16kHz sebelum memulai analisis.';
    }
    if (project.status === 'transcribing' || project.progress < 65) {
      return `Proses transkripsi Bahasa Indonesia sedang berjalan — diperkirakan selesai dalam ~${formatDurationId(
        Math.max(2, Math.round(etaSeconds * 0.6))
      )}.`;
    }
    if (project.status === 'analyzing' || project.progress < 80) {
      return `Menyusun potongan kalimat utuh & skor hook — siap masuk tahap rendering FFmpeg dalam ~${formatDurationId(
        Math.max(2, Math.round(etaSeconds * 0.35))
      )}.`;
    }
    return `FFmpeg sedang me-render video MP4 — selesai dalam ~${formatDurationId(
      etaSeconds
    )}.`;
  };

  return (
    <div className="max-w-3xl mx-auto px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-800 pb-4">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Dashboard</span>
          </button>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-lime-400/20 text-lime-400 border border-lime-400/40 rounded">
              TAHAP 1 UNGGAH SELESAI (100%)
            </span>
            <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-neutral-900 text-neutral-200 border border-neutral-700 rounded">
              TAHAP 2 · PEMROSESAN &amp; KLIPING VIDEO
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-neutral-100">{project.title}</h1>
            <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-neutral-900 border border-lime-400/40 text-lime-400 rounded">
              {isAutoSplit
                ? `Auto Split (${project.targetSegmentDuration || 30}d/segmen)`
                : `AI Highlight (${project.minDurationSeconds || 30}-${project.maxDurationSeconds || 60}d)`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-neutral-400 mt-0.5">
            <span>ID Tugas: {project.id}</span>
            <span aria-hidden="true">·</span>
            <span>Berkas: {project.sourceFilename}</span>
            {project.metadata?.duration > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>Durasi Sumber: {project.metadata.duration.toFixed(1)}d</span>
              </>
            )}
            {project.manifest && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-lime-400">
                  Segmen:{' '}
                  {project.manifest.segments.filter((s) => s.status === 'completed').length}/
                  {project.manifest.segments.length}
                </span>
              </>
            )}
            {project.retryCount ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-400">Retry #{project.retryCount}</span>
              </>
            ) : null}
            {project.transcriptCached ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-lime-400">Cache Transkrip Aktif</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isRunning && (
            <button
              type="button"
              onClick={() => onCancelJob(project.id)}
              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-300 bg-neutral-900 border border-neutral-800 rounded hover:border-red-500/50 transition-colors cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Batalkan Proses</span>
            </button>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={() => onRetryJob(project.id)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Coba Lagi (Retry)</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Progress & ETA Card */}
      <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase font-mono text-neutral-400">Tahap Saat Ini</span>
              {isRunning && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono bg-lime-400/15 text-lime-400 rounded">
                  <Activity className="w-3 h-3 animate-pulse" />
                  AKTIF
                </span>
              )}
            </div>
            <p className="text-base font-semibold text-neutral-100">{project.currentStage}</p>
            <p className="text-xs text-neutral-400">
              {project.stageDetail || getStagePredictionText()}
            </p>
          </div>

          <div className="text-right space-y-1">
            <span className="text-3xl font-bold font-mono tabular-nums text-lime-400 block">
              {project.progress}%
            </span>
            {isRunning && (
              <div className="flex items-center justify-end gap-1.5 text-xs font-mono text-amber-300">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>ETA: ~{formatDurationId(etaSeconds)} tersisa</span>
              </div>
            )}
            {project.status === 'completed' && (
              <span className="text-xs font-mono text-lime-400 block">Selesai (0 detik tersisa)</span>
            )}
          </div>
        </div>

        {/* ETA & Timing Metrics Banner */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 bg-neutral-950 border border-neutral-800 rounded text-xs font-mono">
          <div>
            <span className="text-neutral-500 block text-[10px] uppercase">Waktu Berjalan</span>
            <span className="text-neutral-200 font-semibold tabular-nums">
              {formatClock(elapsedSeconds)}
            </span>
          </div>
          <div>
            <span className="text-neutral-500 block text-[10px] uppercase">Estimasi Waktu Sisa (ETA)</span>
            <span className="text-lime-400 font-semibold tabular-nums">
              {isRunning
                ? `~${formatDurationId(etaSeconds)}`
                : project.status === 'completed'
                ? 'Selesai'
                : '-'}
            </span>
          </div>
          <div>
            <span className="text-neutral-500 block text-[10px] uppercase">Progres Sub-Tahap Aktif</span>
            <span className="text-neutral-200 font-semibold tabular-nums">
              {activeStep.shortLabel} ({activeStepSubProgress}%)
            </span>
          </div>
        </div>

        {/* Master Segmented Progress Bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
            <span>Progres Keseluruhan Pipeline</span>
            <span>{project.progress}% dari 100%</span>
          </div>
          <div className="w-full h-3 bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden p-0.5">
            <div
              style={{ width: `${project.progress}%` }}
              className={`h-full transition-all duration-500 rounded-xs ${
                project.status === 'failed'
                  ? 'bg-red-500'
                  : project.status === 'cancelled'
                  ? 'bg-neutral-600'
                  : 'bg-lime-400'
              }`}
            />
          </div>

          {/* 4-Phase Multi-Segment Visual Bar */}
          <div className="grid grid-cols-4 gap-1.5 pt-1">
            {PIPELINE_STEPS.map((step) => {
              const span = step.endPct - step.startPct;
              const segFill =
                project.status === 'completed' || project.progress >= step.endPct
                  ? 100
                  : project.progress <= step.startPct
                  ? 0
                  : Math.round(((project.progress - step.startPct) / span) * 100);

              return (
                <div key={step.key} className="space-y-1">
                  <div className="h-1.5 bg-neutral-950 border border-neutral-800 rounded-xs overflow-hidden">
                    <div
                      style={{ width: `${segFill}%` }}
                      className={`h-full transition-all duration-300 ${
                        segFill === 100 ? 'bg-lime-400' : segFill > 0 ? 'bg-amber-400' : 'bg-transparent'
                      }`}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400">
                    <span className="truncate">{step.shortLabel}</span>
                    <span className="tabular-nums">{segFill}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Detailed Stepper List */}
        <div className="space-y-2.5 pt-2">
          {PIPELINE_STEPS.map((step) => {
            const isDone =
              project.status === 'completed' || project.progress >= step.endPct;
            const isCurrent =
              isRunning &&
              project.progress >= step.startPct &&
              project.progress < step.endPct;

            return (
              <div
                key={step.key}
                className={`p-3 rounded border text-xs transition-colors ${
                  isDone
                    ? 'bg-neutral-950/60 border-neutral-800 text-neutral-200'
                    : isCurrent
                    ? 'bg-neutral-950 border-lime-400/60 text-lime-400'
                    : 'bg-neutral-950/30 border-neutral-800/50 text-neutral-500'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-lime-400 shrink-0" />
                    ) : isCurrent ? (
                      <Loader2 className="w-4 h-4 text-lime-400 animate-spin shrink-0" />
                    ) : (
                      <div className="w-4 h-4 rounded-full border border-neutral-700 shrink-0" />
                    )}
                    <span className={isCurrent ? 'font-semibold' : ''}>{step.label}</span>
                  </div>
                  <span className="font-mono text-[11px] shrink-0">
                    {isDone
                      ? 'Selesai (100%)'
                      : isCurrent
                      ? `Memproses (${activeStepSubProgress}%)`
                      : 'Menunggu'}
                  </span>
                </div>
                {isCurrent && (
                  <p className="text-[11px] text-neutral-400 mt-1.5 pl-6">
                    {step.detail}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Error Message if Failed */}
        {project.status === 'failed' && (
          <div className="p-4 bg-red-950/40 border border-red-800 rounded-md flex items-start justify-between gap-3 text-xs text-red-200">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Pemrosesan Gagal (Tanpa Data Palsu)</p>
                <p className="font-mono text-[11px] text-red-300">
                  {project.errorMessage || 'Terjadi kesalahan saat mengeksekusi pipeline video.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onRetryJob(project.id)}
              className="px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 shrink-0 cursor-pointer"
            >
              Ulangi
            </button>
          </div>
        )}

        {/* Action when Completed */}
        {project.status === 'completed' && (
          <div className="pt-2 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={() => onNavigate('export')}
              className="px-4 py-2 text-xs font-medium text-neutral-200 bg-neutral-800 rounded hover:bg-neutral-700 transition-colors cursor-pointer"
            >
              Ke Halaman Ekspor &amp; ZIP
            </button>
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
            >
              <span>Buka Workspace Review Klip</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Execution Logs Console */}
      <div className="bg-neutral-950 border border-neutral-800 rounded-md p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-mono text-neutral-400 pb-2 border-b border-neutral-900">
          <Terminal className="w-3.5 h-3.5 text-lime-400" />
          <span>Log Eksekusi Pipeline Real-Time</span>
        </div>
        <div className="font-mono text-[11px] text-neutral-400 space-y-1 max-h-48 overflow-y-auto">
          {(project.logs && project.logs.length > 0
            ? project.logs
            : ['[INFO] Menunggu inisialisasi job...']
          ).map((line, i) => (
            <div key={i} className="leading-relaxed">
              {line}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
