import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Download,
  FileText,
  Copy,
  Check,
  Film,
  ArrowLeft,
  RefreshCw,
  AlertCircle,
  Layers,
  FolderArchive,
  BookOpen,
  FileJson,
  Scissors,
  Sparkles,
  HardDrive,
  Trash2,
  Share2,
} from 'lucide-react';
import { ClipCandidate, PageRoute, Project, SocialContentMetadata, SocialPlatform } from '../types';
import { HelpGuide } from '../components/HelpGuide';
import { AIContentAssistantModal } from '../components/AIContentAssistantModal';
import { useConfirm } from '../components/ConfirmModal';
import { api, resolveMediaUrl } from '../services/api';

interface ExportPageProps {
  project: Project;
  onRerenderClip: (projectId: string, clipId: string) => Promise<void>;
  onRetrySegment?: (projectId: string, clipId: string) => Promise<void>;
  onRenderAllClips: (projectId: string) => Promise<void>;
  onDownloadZip?: (projectId: string) => Promise<{ blob: Blob; filename: string }>;
  onDeleteSourceVideo?: (projectId: string) => Promise<void>;
  onDeleteClipFile?: (projectId: string, clipId: string) => Promise<void>;
  onNavigate: (route: PageRoute) => void;
}

export const ExportPage: React.FC<ExportPageProps> = ({
  project,
  onRerenderClip,
  onRetrySegment,
  onRenderAllClips,
  onDownloadZip,
  onDeleteSourceVideo,
  onDeleteClipFile,
  onNavigate,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [renderingClipId, setRenderingClipId] = useState<string | null>(null);
  const [deletingClipId, setDeletingClipId] = useState<string | null>(null);
  const [isDeletingSource, setIsDeletingSource] = useState(false);
  const [isBatchRendering, setIsBatchRendering] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [showHelpGuide, setShowHelpGuide] = useState(false);
  const [showManifestModal, setShowManifestModal] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [selectedClipForSocial, setSelectedClipForSocial] = useState<ClipCandidate | null>(null);
  const { confirm: confirmDialog } = useConfirm();

  const handleApproveAndEnqueue = async (
    metadata: SocialContentMetadata,
    targetPlatforms: SocialPlatform[],
    publishNow: boolean,
    scheduledAt?: string
  ) => {
    if (!selectedClipForSocial) return;
    try {
      await api.enqueueSocialPublish({
        projectId: project.id,
        clipId: selectedClipForSocial.id,
        clipTitle: selectedClipForSocial.titleId,
        clipDuration: selectedClipForSocial.duration,
        renderedUrl: selectedClipForSocial.renderedUrl || '',
        downloadUrl: selectedClipForSocial.downloadUrl,
        platforms: targetPlatforms,
        metadata,
        publishNow,
        scheduledAt,
      });
      setSelectedClipForSocial(null);
      setExportStatus(
        publishNow
          ? 'Klip dikirim untuk dipublikasikan sekarang!'
          : 'Klip berhasil dijadwalkan ke antrean publikasi medsos!'
      );
    } catch (err: any) {
      setExportStatus(`Gagal menambahkan ke antrean: ${err.message || 'Kesalahan'}`);
      throw err;
    }
  };

  const isAutoSplit = project.splitMode === 'auto_split';

  const handleRemoveSourceVideo = async () => {
    if (!onDeleteSourceVideo) return;
    const ok = await confirmDialog({
      title: 'Hapus Video Sumber dari Server?',
      description: 'Berkas video sumber mentah akan dihapus dari penyimpanan server untuk menghemat disk. Seluruh klip MP4 yang sudah dirender tetap aman dan dapat diunduh kapan saja.',
      confirmText: 'Hapus Video Sumber',
      cancelText: 'Batal',
      variant: 'warning',
      icon: 'trash',
      badge: 'Hemat Penyimpanan',
    });
    if (!ok) return;
    setIsDeletingSource(true);
    setExportStatus(null);
    try {
      await onDeleteSourceVideo(project.id);
      setExportStatus(
        'Berkas video sumber asli telah dihapus dari server untuk menghemat disk. Seluruh klip MP4 yang sudah di-render tetap aman dan dapat diunduh.'
      );
    } catch (err: any) {
      setExportStatus(err.message || 'Gagal menghapus berkas video sumber.');
    } finally {
      setIsDeletingSource(false);
    }
  };

  const handleRemoveClipMp4 = async (clip: ClipCandidate) => {
    if (!onDeleteClipFile) return;
    const ok = await confirmDialog({
      title: `Hapus Berkas MP4 "${clip.titleId}"?`,
      description: 'Berkas MP4 klip ini akan dihapus dari server. Anda masih dapat melakukan render ulang klip ini sewaktu-waktu dari Workspace.',
      confirmText: 'Hapus Klip MP4',
      cancelText: 'Batal',
      variant: 'danger',
      icon: 'trash',
      badge: 'Hapus Berkas',
    });
    if (!ok) return;
    setDeletingClipId(clip.id);
    setExportStatus(null);
    try {
      await onDeleteClipFile(project.id, clip.id);
      setExportStatus(`Berkas MP4 untuk "${clip.titleId}" telah dihapus dari disk server.`);
    } catch (err: any) {
      setExportStatus(err.message || 'Gagal menghapus berkas MP4 klip.');
    } finally {
      setDeletingClipId(null);
    }
  };

  const formatSrtTimestamp = (seconds: number) => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
      secs
    ).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  };

  const buildSrtContent = (clip: ClipCandidate) => {
    const relevantSegs = project.transcript.filter(
      (s) => s.end >= clip.startTime && s.start <= clip.endTime
    );

    const srtLines = relevantSegs.map((seg, i) => {
      const relStart = Math.max(0, seg.start - clip.startTime);
      const relEnd = Math.min(clip.duration, Math.max(relStart + 0.4, seg.end - clip.startTime));
      return `${i + 1}\n${formatSrtTimestamp(relStart)} --> ${formatSrtTimestamp(relEnd)}\n${
        clip.subtitleStyle.allCaps ? seg.text.toUpperCase() : seg.text
      }\n`;
    });

    return (
      srtLines.join('\n') ||
      `1\n00:00:00,000 --> ${formatSrtTimestamp(clip.duration)}\n${clip.titleId}\n`
    );
  };

  const handleDownloadSrt = (clip: ClipCandidate) => {
    const content = buildSrtContent(clip);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clip.id}_indonesia.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadManifestJson = () => {
    if (!project.manifest) return;
    const blob = new Blob([JSON.stringify(project.manifest, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.id}_manifest.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExportStatus(`Manifest Auto Split (${project.manifest.segments.length} segmen) berhasil diunduh.`);
  };

  const handleBatchDownloadSrt = () => {
    project.clips.forEach((clip, idx) => {
      setTimeout(() => {
        handleDownloadSrt(clip);
      }, idx * 250);
    });
    setExportStatus(`Mengunduh ${project.clips.length} berkas subtitle .SRT...`);
  };

  const handleCopyCaption = (clip: ClipCandidate) => {
    const caption = `${clip.titleId}\n\n"${clip.keyQuote}"\n\n${clip.summaryId}\n\n#klipinai #kreatorindonesia #fypindonesia #reelsindonesia #shortsindonesia`;
    navigator.clipboard.writeText(caption);
    setCopiedId(clip.id);
    setTimeout(() => setCopiedId(null), 2500);
  };

  const triggerMp4Download = (downloadUrl: string, filename: string) => {
    const a = document.createElement('a');
    a.href = resolveMediaUrl(downloadUrl);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleRenderAndDownload = async (clip: ClipCandidate, isRetry = false) => {
    if (project.isDemo) {
      setExportStatus(
        'Proyek ini adalah Sampel Demo. Untuk mengunduh hasil render MP4 dari FFmpeg, unggah berkas video asli di halaman Proyek Baru.'
      );
      return;
    }

    if (!isRetry && clip.isRendered && clip.downloadUrl) {
      triggerMp4Download(clip.downloadUrl, `${clip.titleId.replace(/\s+/g, '_')}.mp4`);
      return;
    }

    setRenderingClipId(clip.id);
    setExportStatus(null);
    try {
      if (isRetry && onRetrySegment) {
        await onRetrySegment(project.id, clip.id);
      } else {
        await onRerenderClip(project.id, clip.id);
      }
      setExportStatus(`Segmen/Klip "${clip.titleId}" selesai di-render dan siap diunduh.`);
    } catch (err: any) {
      setExportStatus(err.message || 'Gagal me-render klip.');
    } finally {
      setRenderingClipId(null);
    }
  };

  const handleBatchRenderAndDownloadAll = async () => {
    if (project.isDemo) {
      setExportStatus(
        'Mode Sampel Demo: Batch render MP4 menggunakan FFmpeg hanya tersedia untuk berkas video yang diunggah.'
      );
      return;
    }

    setIsBatchRendering(true);
    setExportStatus('Menjalankan batch render FFmpeg untuk seluruh segmen/klip...');
    try {
      await onRenderAllClips(project.id);
      setExportStatus(
        `Seluruh ${project.clips.length} segmen/klip selesai di-render! Anda kini dapat mengunduh semua berkas MP4 atau bundel .ZIP.`
      );
    } catch (err: any) {
      setExportStatus(err.message || 'Gagal melakukan batch render.');
    } finally {
      setIsBatchRendering(false);
    }
  };

  const handleDownloadAllRenderedMp4 = () => {
    const renderedClips = project.clips.filter(
      (c) => c.isRendered && c.downloadUrl && !project.isDemo
    );
    if (renderedClips.length === 0) {
      setExportStatus(
        'Belum ada klip MP4 yang selesai di-render. Klik "Render Semua Klip MP4" atau "Unduh Semua Klip (.ZIP)" terlebih dahulu.'
      );
      return;
    }
    renderedClips.forEach((clip, idx) => {
      setTimeout(() => {
        if (clip.downloadUrl) {
          triggerMp4Download(clip.downloadUrl, `${clip.titleId.replace(/\s+/g, '_')}.mp4`);
        }
      }, idx * 350);
    });
    setExportStatus(`Mengunduh ${renderedClips.length} berkas MP4 secara berurutan...`);
  };

  const handleDownloadZipBundle = async () => {
    if (project.isDemo) {
      setExportStatus(
        'Mode Sampel Demo: Unduh bundel .ZIP berisi video MP4 hanya tersedia untuk proyek video asli. Gunakan tombol "Unduh Semua .SRT" untuk sampel demo.'
      );
      return;
    }

    setIsZipping(true);
    setExportStatus(
      'Menyiapkan arsip .ZIP di server (me-render segmen yang belum selesai & mengemas seluruh MP4 + Manifest + SRT)...'
    );
    try {
      let blob: Blob;
      let filename: string;
      if (onDownloadZip) {
        const res = await onDownloadZip(project.id);
        blob = res.blob;
        filename = res.filename;
      } else {
        const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/export-zip`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ renderMissing: true }),
        });
        if (!response.ok) {
          const errData = await response.json().catch(() => ({}));
          throw new Error(errData.error || `Gagal mengunduh bundel ZIP (${response.status})`);
        }
        const disposition = response.headers.get('content-disposition') || '';
        const match = disposition.match(/filename="?([^"]+)"?/i);
        filename = match?.[1] || `${project.id}_klipin_bundle.zip`;
        blob = await response.blob();
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setExportStatus(
        `Berhasil mengunduh bundel "${filename}" (${(blob.size / (1024 * 1024)).toFixed(2)} MB) berisi seluruh klip MP4${project.manifest ? ', manifest.json,' : ''} & subtitle!`
      );
    } catch (err: any) {
      setExportStatus(err.message || 'Gagal mengunduh arsip .ZIP.');
    } finally {
      setIsZipping(false);
    }
  };

  const renderedCount = project.clips.filter(
    (c) => c.isRendered && c.downloadUrl && !project.isDemo
  ).length;

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8 min-w-0">
      {/* Page Header (Linear / Vercel Two-Tier Architecture) */}
      <div className="space-y-4 border-b border-neutral-800/80 pb-5 sm:pb-6">
        {/* Tier 1: Breadcrumb + Title Block + Top Primary Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <button
              type="button"
              onClick={() => onNavigate('workspace')}
              className="inline-flex items-center gap-1.5 text-xs text-neutral-400 hover:text-lime-400 transition-colors cursor-pointer group font-mono"
            >
              <ArrowLeft className="w-3.5 h-3.5 transition-transform group-hover:-translate-x-1" />
              <span>Kembali ke Workspace Review</span>
            </button>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
              <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold tracking-tight text-neutral-100">
                Ekspor &amp; Unduh Klip
              </h1>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-semibold bg-neutral-900/80 border border-lime-400/30 text-lime-400 rounded-lg">
                {isAutoSplit ? (
                  <>
                    <Scissors className="w-3.5 h-3.5" />
                    <span>Auto Split</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>AI Highlight</span>
                  </>
                )}
              </span>
            </div>

            <p className="text-xs text-neutral-400 font-mono pt-0.5">
              <span className="text-neutral-200 font-semibold">{project.title}</span>
              <span className="mx-2 text-neutral-700">·</span>
              <span className="text-lime-400 font-semibold tabular-nums">{renderedCount}/{project.clips.length}</span> MP4 siap diunduh
            </p>
          </div>

          {/* Top Quick Primary Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!project.isDemo && (
              <button
                type="button"
                onClick={handleDownloadZipBundle}
                disabled={isZipping || isBatchRendering}
                className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-xl hover:bg-lime-300 disabled:opacity-50 transition-all cursor-pointer shadow-sm shadow-lime-400/20 text-center"
              >
                <FolderArchive className={`w-3.5 h-3.5 shrink-0 ${isZipping ? 'animate-bounce' : ''}`} />
                <span className="whitespace-nowrap">
                  {isZipping ? 'Mengemas Bundel .ZIP...' : 'Unduh Semua Klip (.ZIP)'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => onNavigate('publishing')}
              className="flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-gradient-to-r from-lime-400 to-emerald-400 rounded-xl hover:from-lime-300 hover:to-emerald-300 transition-all cursor-pointer shadow-sm shadow-lime-500/20 text-center"
            >
              <Share2 className="w-3.5 h-3.5 shrink-0" />
              <span className="whitespace-nowrap">Publishing Studio</span>
            </button>
          </div>
        </div>

        {/* Tier 2: Dedicated Batch Operations Toolbar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-neutral-900/60 border border-neutral-800/80 rounded-2xl p-2.5 sm:p-3 backdrop-blur-sm">
          {/* Left Toolbar Pill Info */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-neutral-400">
            <span className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800/80 text-neutral-300">
              Total <span className="text-lime-400 font-semibold">{project.clips.length}</span> Klip
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800/80 text-neutral-300">
              Rasio <span className="text-lime-400 font-semibold">{project.targetAspectRatio || '9:16'}</span>
            </span>
            {!project.isDemo && project.sourceVideoDeleted && (
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-[11px]">
                Video Asli Dihapus (Hemat Disk)
              </span>
            )}
          </div>

          {/* Right Toolbar Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowHelpGuide((v) => !v)}
              className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-300 hover:text-lime-400 bg-neutral-950 border border-neutral-800 rounded-lg hover:border-lime-400/40 transition-colors cursor-pointer shadow-sm"
            >
              <BookOpen className="w-3.5 h-3.5 text-lime-400 shrink-0" />
              <span className="whitespace-nowrap">{showHelpGuide ? 'Tutup Panduan' : 'Panduan'}</span>
            </button>

            {project.manifest && (
              <>
                <button
                  type="button"
                  onClick={() => setShowManifestModal((v) => !v)}
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-lg hover:border-neutral-700 transition-colors cursor-pointer shadow-sm"
                >
                  <FileJson className="w-3.5 h-3.5 text-lime-400 shrink-0" />
                  <span className="whitespace-nowrap">{showManifestModal ? 'Tutup Manifest' : 'Manifest'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadManifestJson}
                  className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-lg hover:border-neutral-700 transition-colors cursor-pointer shadow-sm"
                >
                  <Download className="w-3.5 h-3.5 text-lime-400 shrink-0" />
                  <span className="whitespace-nowrap">.JSON</span>
                </button>
              </>
            )}

            {(!isAutoSplit || project.transcript.length > 0) && (
              <button
                type="button"
                onClick={handleBatchDownloadSrt}
                className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-lg hover:border-neutral-700 transition-colors cursor-pointer shadow-sm"
              >
                <FileText className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                <span className="whitespace-nowrap">Semua .SRT</span>
              </button>
            )}

            {!project.isDemo && (
              <>
                {!project.sourceVideoDeleted && project.metadata?.filepath && onDeleteSourceVideo && (
                  <button
                    type="button"
                    onClick={handleRemoveSourceVideo}
                    disabled={isDeletingSource || isBatchRendering || isZipping}
                    className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-400 hover:text-amber-300 bg-neutral-950 border border-neutral-800 rounded-lg hover:border-amber-500/40 disabled:opacity-50 transition-colors cursor-pointer shadow-sm"
                    title="Hapus berkas video sumber mentah dari server untuk menghemat disk"
                  >
                    <HardDrive className="w-3.5 h-3.5 shrink-0" />
                    <span className="whitespace-nowrap">{isDeletingSource ? 'Menghapus...' : 'Hapus Sumber Asli'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleBatchRenderAndDownloadAll}
                  disabled={isBatchRendering || isZipping}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-neutral-100 bg-neutral-800 border border-neutral-700 rounded-lg hover:bg-neutral-700 disabled:opacity-50 transition-colors cursor-pointer shadow-sm"
                >
                  <Layers className={`w-3.5 h-3.5 shrink-0 ${isBatchRendering ? 'animate-spin' : ''}`} />
                  <span className="whitespace-nowrap">
                    {isBatchRendering
                      ? 'Memproses Batch...'
                      : `Render Semua MP4 (${project.clips.length})`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {showHelpGuide && (
          <motion.div
            key="export-help-guide"
            initial={{ opacity: 0, height: 0, y: -8 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <HelpGuide
              defaultTab="export"
              onClose={() => setShowHelpGuide(false)}
              onNavigate={onNavigate}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Auto Split Manifest Viewer Drawer */}
      <AnimatePresence>
        {showManifestModal && project.manifest && (
          <motion.div
            key="manifest-drawer"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-bold uppercase font-mono text-lime-400">
                    Manifest Auto Split ({project.manifest.segments.length} Segmen Kontigu Tanpa Celah)
                  </h2>
                  <p className="text-[11px] font-mono text-neutral-400">
                    Durasi Sumber: {project.manifest.source_duration}d · Target Segmen:{' '}
                    {project.manifest.target_segment_duration}d · Penyelarasan Kalimat:{' '}
                    {project.manifest.align_to_sentences ? 'Aktif' : 'Nonaktif'} · Format Asli:{' '}
                    {project.manifest.preserve_original_format ? 'Ya' : 'Tidak'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadManifestJson}
                  className="px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 cursor-pointer"
                >
                  Unduh berkas manifest.json
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto overflow-x-auto no-scrollbar border border-neutral-800 rounded-xl bg-neutral-950 p-3 font-mono text-[11px] text-neutral-300">
                <table className="w-full min-w-[500px] text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-800 text-neutral-500">
                      <th className="py-1 pr-3">#</th>
                      <th className="py-1 pr-3">Mulai (d)</th>
                      <th className="py-1 pr-3">Selesai (d)</th>
                      <th className="py-1 pr-3">Durasi (d)</th>
                      <th className="py-1 pr-3">Status</th>
                      <th className="py-1">Output Path</th>
                    </tr>
                  </thead>
                  <tbody>
                    {project.manifest.segments.map((seg) => (
                      <tr key={seg.index} className="border-b border-neutral-900">
                        <td className="py-1 pr-3 text-lime-400 font-bold">#{seg.index}</td>
                        <td className="py-1 pr-3">{seg.start_time.toFixed(2)}s</td>
                        <td className="py-1 pr-3">{seg.end_time.toFixed(2)}s</td>
                        <td className="py-1 pr-3">{seg.duration.toFixed(2)}s</td>
                        <td className="py-1 pr-3">
                          <span
                            className={
                              seg.status === 'completed'
                                ? 'text-lime-400'
                                : seg.status === 'failed'
                                ? 'text-red-400'
                                : 'text-amber-400'
                            }
                          >
                            {seg.status}
                          </span>
                        </td>
                        <td className="py-1 truncate max-w-xs text-neutral-400">
                          {seg.output_path}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {project.isDemo && (
        <div className="p-4 bg-neutral-900 border border-neutral-800 rounded-md flex items-start gap-3 text-xs text-neutral-300">
          <AlertCircle className="w-4 h-4 text-lime-400 shrink-0 mt-0.5" />
          <div>
            <span className="font-semibold text-neutral-100">Mode Sampel Demo Aktif: </span>
            <span>
              Klip di bawah ini menggunakan data sampel transkrip Bahasa Indonesia. Anda dapat mengunduh berkas subtitle `.SRT` (individual maupun batch) atau menyalin caption. Untuk mengunduh video `.MP4` atau bundel `.ZIP` hasil potongan FFmpeg asli, buat proyek baru dengan mengunggah berkas video Anda.
            </span>
          </div>
        </div>
      )}

      {exportStatus && (
        <div role="status" aria-live="polite" className="p-3.5 bg-neutral-900 border border-lime-400/50 rounded-md text-xs text-lime-300 font-mono">
          {exportStatus}
        </div>
      )}

      {/* Numbered Clips Grid with Individual Previews, Time Ranges, Downloads & Retries */}
      {project.clips.length === 0 ? (
        <div className="p-10 text-center bg-neutral-900 border border-dashed border-neutral-800 rounded-xl">
          <Film className="w-8 h-8 text-neutral-500 mx-auto mb-3" />
          <h2 className="text-sm font-semibold text-neutral-200">Belum ada klip untuk diekspor</h2>
          <p className="mt-2 text-xs text-neutral-400">Tunggu pemrosesan selesai atau kembali ke Workspace untuk meninjau kandidat.</p>
          <button type="button" onClick={() => onNavigate('workspace')} className="mt-4 px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded">Buka Workspace</button>
        </div>
      ) : <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {project.clips.map((clip, idx) => {
          const isRenderingThis = renderingClipId === clip.id || isBatchRendering;
          const sizeMb = clip.filesizeBytes
            ? `${(clip.filesizeBytes / (1024 * 1024)).toFixed(2)} MB`
            : null;
          const numberLabel = String(clip.segmentIndex || idx + 1).padStart(2, '0');
          const previewVideoSrc = resolveMediaUrl(
            clip.isRendered && clip.renderedUrl
              ? clip.renderedUrl
              : project.videoUrl
              ? `${project.videoUrl}#t=${clip.startTime},${clip.endTime}`
              : ''
          );
          const isFailedSeg = clip.segmentStatus === 'failed';

          return (
            <div
              key={clip.id}
              className={`bg-neutral-900/40 border rounded-2xl p-4 sm:p-6 flex flex-col justify-between space-y-4 sm:space-y-5 shadow-sm backdrop-blur-sm transition-all hover:border-neutral-700/80 ${
                isFailedSeg ? 'border-red-500/60 ring-1 ring-red-500/20' : 'border-neutral-800/80'
              }`}
            >
              <div className="space-y-3.5">
                {/* Numbered Header & Time Range */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-mono">
                  <span className="px-2.5 py-1 bg-neutral-950 border border-neutral-800 text-lime-400 font-bold rounded-lg shadow-sm shrink-0">
                    #{numberLabel} · {clip.startTime.toFixed(1)}s – {clip.endTime.toFixed(1)}s
                  </span>
                  <span className="text-neutral-400 shrink-0">
                    {clip.duration.toFixed(1)}d {sizeMb ? `· ${sizeMb}` : ''}
                  </span>
                </div>

                {/* Individual Inline Video Preview */}
                {previewVideoSrc && !project.isDemo ? (
                  <div className="relative w-full bg-neutral-950 border border-neutral-800/80 rounded-xl overflow-hidden aspect-video shadow-inner">
                    <video
                      key={previewVideoSrc}
                      src={previewVideoSrc}
                      controls
                      preload="metadata"
                      onError={(e) => {
                        const target = e.currentTarget;
                        const fallbackUrl = project.videoUrl ? `${resolveMediaUrl(project.videoUrl)}#t=${clip.startTime},${clip.endTime}` : '';
                        if (fallbackUrl && target.src !== fallbackUrl) {
                          target.src = fallbackUrl;
                        }
                      }}
                      className="w-full h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="w-full bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-4 sm:p-5 text-center text-xs text-neutral-400 font-mono leading-relaxed">
                    {project.isDemo
                      ? 'Pratinjau MP4 tersedia untuk video unggahan asli'
                      : 'Klik Render / Retry untuk membuat pratinjau MP4'}
                  </div>
                )}

                <h3 className="text-sm sm:text-base font-bold text-neutral-100 leading-snug break-words">
                  {clip.titleId}
                </h3>

                <p className="text-xs text-neutral-400 line-clamp-2 leading-relaxed break-words">{clip.summaryId}</p>

                <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-neutral-400 pt-1 border-t border-neutral-900">
                  <span>
                    Rasio: {clip.aspectRatio === 'original' ? 'Asli (Tanpa Crop)' : clip.aspectRatio}
                  </span>
                  {!isAutoSplit && (
                    <>
                      <span aria-hidden="true" className="text-neutral-700">·</span>
                      <span className="text-lime-400 font-semibold">Hook {clip.hookScore}/100</span>
                    </>
                  )}
                  {isFailedSeg && (
                    <>
                      <span aria-hidden="true" className="text-neutral-700">·</span>
                      <span className="text-red-400 font-semibold">Gagal Render</span>
                    </>
                  )}
                </div>

                {clip.segmentError && (
                  <p className="text-xs font-mono text-red-300 bg-red-950/40 border border-red-800/60 rounded-xl p-3 leading-relaxed break-words">
                    {clip.segmentError}
                  </p>
                )}
              </div>

              <div className="space-y-2.5 pt-4 border-t border-neutral-800/80">
                {clip.isRendered && clip.downloadUrl && !project.isDemo ? (
                  <div className="flex items-center gap-2">
                    <a
                      href={resolveMediaUrl(clip.downloadUrl)}
                      download={`${clip.titleId.replace(/\s+/g, '_')}.mp4`}
                      className="flex-1 min-w-0 flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-xl hover:bg-lime-300 transition-all shadow-sm shadow-lime-400/20 truncate"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span className="truncate">Unduh MP4 (#{numberLabel})</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => handleRenderAndDownload(clip, true)}
                      disabled={isRenderingThis}
                      title="Render ulang segmen ini"
                      className="p-2.5 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-xl hover:border-neutral-700 disabled:opacity-50 cursor-pointer transition-colors shadow-sm shrink-0"
                    >
                      <RefreshCw className={`w-4 h-4 shrink-0 ${isRenderingThis ? 'animate-spin' : ''}`} />
                    </button>
                    {onDeleteClipFile && (
                      <button
                        type="button"
                        onClick={() => handleRemoveClipMp4(clip)}
                        disabled={deletingClipId === clip.id || isRenderingThis}
                        title="Hapus berkas MP4 klip ini dari penyimpanan server"
                        className="p-2.5 text-xs font-medium text-neutral-400 bg-neutral-950 border border-neutral-800 rounded-xl hover:text-red-400 hover:border-red-500/40 disabled:opacity-50 cursor-pointer transition-colors shadow-sm shrink-0"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleRenderAndDownload(clip, true)}
                    disabled={isRenderingThis}
                    className="w-full flex items-center justify-center gap-2 px-3 sm:px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-xl hover:bg-lime-300 disabled:opacity-50 transition-all cursor-pointer shadow-sm shadow-lime-400/20 text-center"
                  >
                    {isRenderingThis ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                        <span className="truncate">Me-render FFmpeg...</span>
                      </>
                    ) : (
                      <>
                        <Film className="w-4 h-4 shrink-0" />
                        <span className="truncate">
                          {project.isDemo
                            ? 'Unduh MP4 (Khusus Video Asli)'
                            : isFailedSeg
                            ? `Coba Lagi Segmen #${numberLabel} (Retry)`
                            : `Render & Unduh MP4 (#${numberLabel})`}
                        </span>
                      </>
                    )}
                  </button>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadSrt(clip)}
                    className="flex items-center justify-center gap-1.5 sm:gap-2 px-3 py-2 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-xl hover:border-neutral-700 transition-colors cursor-pointer shadow-sm text-center truncate"
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">Unduh .SRT</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleCopyCaption(clip)}
                    className="flex items-center justify-center gap-1.5 sm:gap-2 px-3 py-2 text-xs font-medium text-neutral-200 bg-neutral-950 border border-neutral-800 rounded-xl hover:border-neutral-700 transition-colors cursor-pointer shadow-sm text-center truncate"
                  >
                    {copiedId === clip.id ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-lime-400 shrink-0" />
                        <span className="text-lime-400 font-semibold truncate">Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">Salin Info</span>
                      </>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setSelectedClipForSocial(clip)}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-gradient-to-r from-lime-400 to-emerald-400 rounded-xl hover:from-lime-300 hover:to-emerald-300 transition-all cursor-pointer shadow-sm shadow-lime-500/10 text-center"
                >
                  <Sparkles className="w-3.5 h-3.5 text-neutral-950 shrink-0" />
                  <span className="truncate">AI Social Studio (IG, TikTok, Shorts)</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>}

        {selectedClipForSocial && (
          <AIContentAssistantModal
            clip={selectedClipForSocial}
            transcriptText={
              (project.transcript || [])
                .filter(
                  (s) =>
                    s.end >= selectedClipForSocial.startTime &&
                    s.start <= selectedClipForSocial.endTime
                )
                .map((s) => s.text)
                .join(' ') || selectedClipForSocial.titleId
            }
            isOpen={Boolean(selectedClipForSocial)}
            onClose={() => setSelectedClipForSocial(null)}
            onApproveAndEnqueue={handleApproveAndEnqueue}
          />
        )}
      </div>
    );
  };
