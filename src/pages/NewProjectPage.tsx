import React, { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Upload,
  Link as LinkIcon,
  AlertCircle,
  CheckCircle2,
  Film,
  ArrowLeft,
  BookOpen,
  Scissors,
  Sparkles,
  Clock,
  Layers,
  HardDrive,
  Pause,
  Play,
  XCircle,
  Gauge,
} from 'lucide-react';
import {
  AspectRatio,
  HookConfig,
  PageRoute,
  SplitMode,
  StorageConfigInfo,
  SubtitlePresetId,
} from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';
import { HelpGuide } from '../components/HelpGuide';
import { DetailVideoView } from '../components/DetailVideoView';
import { useNavigationGuard } from '../hooks/useNavigationGuard';
import {
  api,
  ProjectCreationOptions,
  UploadControlHandle,
  UploadProgressInfo,
} from '../services/api';

interface NewProjectPageProps {
  defaultAspectRatio: AspectRatio;
  defaultPreset: SubtitlePresetId;
  defaultChunkSizeMb?: number;
  storageConfig?: StorageConfigInfo | null;
  groqConfigured?: boolean;
  onUploadSubmit: (
    params: {
      file: File;
      title: string;
      targetAspectRatio: AspectRatio;
      targetDurationRange: '15-30' | '30-60' | '60-90';
      subtitlePreset: SubtitlePresetId;
      chunkSizeMb?: number;
      signal?: AbortSignal;
      onControlReady?: (handle: UploadControlHandle) => void;
      onProgress?: (info: UploadProgressInfo) => void;
    } & ProjectCreationOptions
  ) => Promise<void>;
  onUrlSubmit: (
    params: {
      sourceUrl: string;
      title: string;
      targetAspectRatio: AspectRatio;
      targetDurationRange: '15-30' | '30-60' | '60-90';
      subtitlePreset: SubtitlePresetId;
      cookiesTxt?: string;
      proxyUrl?: string;
      signal?: AbortSignal;
    } & ProjectCreationOptions
  ) => Promise<void>;
  onNavigate: (route: PageRoute) => void;
}

const ALLOWED_VIDEO_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-matroska',
  'video/x-m4v',
];

const AUTO_SPLIT_PRESETS: { label: string; seconds: number }[] = [
  { label: '15 Detik', seconds: 15 },
  { label: '30 Detik', seconds: 30 },
  { label: '60 Detik', seconds: 60 },
  { label: '90 Detik', seconds: 90 },
  { label: '2 Menit', seconds: 120 },
  { label: '5 Menit', seconds: 300 },
];

function formatDurationHuman(seconds: number): string {
  if (!seconds || seconds <= 0) return 'Mendeteksi saat diproses';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.round((seconds % 60) * 10) / 10;
  if (hrs > 0) {
    return `${hrs}j ${mins}m ${secs}d (${seconds.toFixed(1)}d)`;
  }
  if (mins > 0) {
    return `${mins}m ${secs}d (${seconds.toFixed(1)}d)`;
  }
  return `${secs.toFixed(1)} detik`;
}

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) {
    return `${gb.toFixed(2)} GB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB`;
}

function formatSpeedHuman(bps: number): string {
  if (!bps || bps <= 0) return 'Menghitung...';
  const mbps = bps / (1024 * 1024);
  if (mbps >= 0.1) {
    return `${mbps.toFixed(2)} MB/d`;
  }
  const kbps = bps / 1024;
  return `${kbps.toFixed(0)} KB/d`;
}

function formatEtaHuman(seconds: number | null): string {
  if (seconds === null || seconds < 0) return 'Menghitung...';
  if (seconds === 0) return 'Selesai';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hrs > 0) return `~${hrs}j ${mins}m ${secs}d`;
  if (mins > 0) return `~${mins}m ${secs}d`;
  return `~${secs} detik`;
}

export const NewProjectPage: React.FC<NewProjectPageProps> = ({
  defaultAspectRatio,
  defaultPreset,
  defaultChunkSizeMb = 8,
  storageConfig: initialStorageConfig,
  groqConfigured,
  onUploadSubmit,
  onUrlSubmit,
  onNavigate,
}) => {
  const [inputMode, setInputMode] = useState<'upload' | 'url'>('upload');
  const [splitMode, setSplitMode] = useState<SplitMode>('ai_highlight');
  const [viewMode, setViewMode] = useState<'picker' | 'detail'>('picker');
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [storageInfo, setStorageInfo] = useState<StorageConfigInfo | null>(
    initialStorageConfig || null
  );
  const [storageError, setStorageError] = useState<string | null>(null);

  // File & URL state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [probedDuration, setProbedDuration] = useState<number | null>(null);
  const [isCheckingFile, setIsCheckingFile] = useState(false);
  const [chunkSizeMb, setChunkSizeMb] = useState<number>(defaultChunkSizeMb);
  const [sourceUrl, setSourceUrl] = useState('');
  const [urlVideoInfo, setUrlVideoInfo] = useState<{
    title: string;
    duration: number;
    thumbnail: string;
    channel: string;
    webpageUrl: string;
  } | null>(null);
  const [isFetchingUrlInfo, setIsFetchingUrlInfo] = useState(false);
  const [cookiesTxt, setCookiesTxt] = useState('');
  const [proxyUrl, setProxyUrl] = useState('');
  const [showYoutubeBypass, setShowYoutubeBypass] = useState(false);
  const [showHelpGuide, setShowHelpGuide] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [uploadHandle, setUploadHandle] = useState<UploadControlHandle | null>(null);
  const [isUploadPaused, setIsUploadPaused] = useState(false);
  const [title, setTitle] = useState('');

  // Auto Split settings
  const [targetSegmentPreset, setTargetSegmentPreset] = useState<number | 'custom'>(30);
  const [customSegmentSeconds, setCustomSegmentSeconds] = useState<number>(45);
  const [alignToSentences, setAlignToSentences] = useState<boolean>(false);
  const [preserveOriginalFormat, setPreserveOriginalFormat] = useState<boolean>(true);
  const [burnSubtitles, setBurnSubtitles] = useState<boolean>(false);

  // AI Highlight & Clippost settings
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(defaultAspectRatio);
  const [durationRange, setDurationRange] = useState<'15-30' | '30-60' | '60-90'>('30-60');
  const [minDurationSeconds, setMinDurationSeconds] = useState<number>(30);
  const [maxDurationSeconds, setMaxDurationSeconds] = useState<number>(60);
  const [subtitlePreset, setSubtitlePreset] = useState<SubtitlePresetId>(defaultPreset);
  const [cropMode, setCropMode] = useState<'blur_background' | 'center_crop' | 'smart_speaker_track' | 'fit_bars' | 'none'>('smart_speaker_track');
  const [hookConfig, setHookConfig] = useState<HookConfig>({
    style: '3-baris',
    scale: 1.0,
    primaryColorHex: '#EF4444',
    positionOffsetY: 0.35,
    customText: {
      line1: 'BONGKAR RAHASIA',
      line2: 'POTENSI BESAR INI',
      line3: 'kamu wajib simak sampai habis!',
      default: 'Ternyata Ini Alasan Sebenarnya',
    },
  });

  const [validationError, setValidationError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);
  const submissionRef = useRef<AbortController | null>(null);
  const selectionVersion = useRef(0);
  const probeCleanup = useRef<(() => void) | null>(null);
  useNavigationGuard(isSubmitting, 'Unggahan atau permintaan masih berjalan. Tinggalkan halaman? Pilih berkas yang sama untuk melanjutkan unggahan nanti.');
  useEffect(() => () => {
    submissionRef.current?.abort();
    selectionVersion.current++;
    probeCleanup.current?.();
  }, []);
  useEffect(() => () => {
    if (previewObjectUrl?.startsWith('blob:')) URL.revokeObjectURL(previewObjectUrl);
  }, [previewObjectUrl]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cookiesFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialStorageConfig) {
      setStorageInfo(initialStorageConfig);
      setStorageError(null);
    } else {
      api
        .getStorageStatus()
        .then((s) => { setStorageInfo(s); setStorageError(null); })
        .catch((error) => setStorageError(error instanceof Error ? error.message : 'Status penyimpanan tidak tersedia.'));
    }
  }, [initialStorageConfig]);

  // Effective configured limit in bytes (bounded by server disk capacity, default 10 GB)
  const effectiveMaxUploadBytes =
    storageInfo?.effectiveMaxUploadBytes ?? 10 * 1024 * 1024 * 1024;
  const effectiveMaxUploadGb =
    storageInfo?.effectiveMaxUploadGb ??
    Number((effectiveMaxUploadBytes / (1024 * 1024 * 1024)).toFixed(2));
  const freeDiskGb = storageInfo?.freeDiskGb ?? null;

  const isYoutubeOrSocialUrl = /youtube\.com|youtu\.be|tiktok\.com|instagram\.com/i.test(sourceUrl);

  const effectiveTargetSegmentDuration =
    targetSegmentPreset === 'custom'
      ? Math.max(3, Number(customSegmentSeconds) || 30)
      : targetSegmentPreset;

  const effectiveSourceDuration = probedDuration && probedDuration > 0 ? probedDuration : 0;

  const estimatedSegmentCount =
    effectiveSourceDuration > 0
      ? (() => {
          const full = Math.floor(effectiveSourceDuration / effectiveTargetSegmentDuration);
          const rem = effectiveSourceDuration - full * effectiveTargetSegmentDuration;
          if (full === 0) return 1;
          return rem > 0.05 ? full + 1 : full;
        })()
      : null;

  const finalPartialDuration =
    effectiveSourceDuration > 0 && estimatedSegmentCount
      ? (() => {
          const rem = Number(
            (
              effectiveSourceDuration -
              (estimatedSegmentCount - 1) * effectiveTargetSegmentDuration
            ).toFixed(1)
          );
          return rem > 0 ? rem : effectiveTargetSegmentDuration;
        })()
      : null;

  useEffect(() => {
    if (durationRange === '15-30') {
      setMinDurationSeconds(15);
      setMaxDurationSeconds(30);
    } else if (durationRange === '30-60') {
      setMinDurationSeconds(30);
      setMaxDurationSeconds(60);
    } else if (durationRange === '60-90') {
      setMinDurationSeconds(60);
      setMaxDurationSeconds(90);
    }
  }, [durationRange]);

  const probeLocalVideoDuration = (file: File, version: number) => {
    try {
      const objectUrl = URL.createObjectURL(file);
      const tempVideo = document.createElement('video');
      tempVideo.preload = 'metadata';
      const cleanup = () => {
        tempVideo.onloadedmetadata = null;
        tempVideo.onerror = null;
        tempVideo.removeAttribute('src');
        tempVideo.load();
        URL.revokeObjectURL(objectUrl);
      };
      probeCleanup.current = cleanup;
      tempVideo.onloadedmetadata = () => {
        if (version === selectionVersion.current && tempVideo.duration && isFinite(tempVideo.duration) && tempVideo.duration > 0) {
          setProbedDuration(Math.round(tempVideo.duration * 100) / 100);
        }
        cleanup();
      };
      tempVideo.onerror = () => {
        cleanup();
      };
      tempVideo.src = objectUrl;
    } catch {
      // Ignore metadata probe errors in headless browsers
    }
  };

  const validateAndSelectFile = async (rawFile: File) => {
    if (submissionRef.current || isCancelling) return;
    const version = ++selectionVersion.current;
    probeCleanup.current?.();
    setSelectedFile(null);
    setPreviewObjectUrl(null);
    setIsCheckingFile(false);
    setValidationError(null);
    setProbedDuration(null);

    const ext = rawFile.name.toLowerCase().split('.').pop() || '';
    const validExts = ['mp4', 'mov', 'webm', 'mkv', 'm4v'];

    if (!validExts.includes(ext) && !ALLOWED_VIDEO_TYPES.includes(rawFile.type)) {
      setValidationError(
        `Format berkas .${ext} tidak didukung. Gunakan berkas video MP4, MOV, WebM, atau MKV.`
      );
      setSelectedFile(null);
      return;
    }

    if (rawFile.size > effectiveMaxUploadBytes) {
      setValidationError(
        `Ukuran berkas (${formatBytesHuman(rawFile.size)}) melebihi batas unggahan aktif server saat ini (${effectiveMaxUploadGb} GB).`
      );
      setSelectedFile(null);
      return;
    }

    if (rawFile.size < 1024) {
      setValidationError('Berkas video tidak valid atau kosong (kurang dari 1 KB).');
      setSelectedFile(null);
      return;
    }

    // Verify read permission by inspecting ONLY the first 64 bytes (never loads full file into browser memory!)
    setIsCheckingFile(true);
    try {
      await rawFile.slice(0, Math.min(64, rawFile.size)).arrayBuffer();
      if (version !== selectionVersion.current) return;
      if (previewObjectUrl && previewObjectUrl.startsWith('blob:')) {
        URL.revokeObjectURL(previewObjectUrl);
      }
      const objUrl = URL.createObjectURL(rawFile);
      setPreviewObjectUrl(objUrl);
      setSelectedFile(rawFile);
      probeLocalVideoDuration(rawFile, version);

      if (!title.trim()) {
        const cleanName = rawFile.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' ');
        setTitle(cleanName);
      }

      // Transition to Clippost Detail Video studio if in AI Highlight mode
      if (splitMode === 'ai_highlight') {
        setViewMode('detail');
      }
    } catch {
      if (version !== selectionVersion.current) return;
      setSelectedFile(null);
      setPreviewObjectUrl(null);
      setValidationError(
        `Berkas "${rawFile.name}" tidak dapat dibaca oleh browser (NotReadableError). Pastikan berkas tersimpan secara lokal di perangkat Anda (bukan shortcut cloud yang belum diunduh) lalu pilih kembali.`
      );
    } finally {
      if (version === selectionVersion.current) setIsCheckingFile(false);
    }
  };

  const handlePauseToggle = () => {
    if (!uploadHandle) return;
    if (isUploadPaused) {
      uploadHandle.resume();
      setIsUploadPaused(false);
    } else {
      uploadHandle.pause();
      setIsUploadPaused(true);
    }
  };

  const handleCancelActiveUpload = async () => {
    if (!uploadHandle || isCancelling) return;
    setIsCancelling(true);
    try {
      await uploadHandle.cancel();
      setValidationError('Unggahan dibatalkan dan sesi unggahan telah dibersihkan.');
    } catch (error) {
      setValidationError(error instanceof Error ? error.message : 'Gagal membersihkan sesi unggahan.');
    } finally { setIsCancelling(false); }
  };

  const handleFetchUrlInfo = async (customUrl?: string) => {
    const target = (customUrl || sourceUrl).trim();
    if (!target) return;
    try {
      if (!['http:', 'https:'].includes(new URL(target).protocol)) {
        setValidationError('Protokol URL harus HTTP atau HTTPS');
        return;
      }
    } catch {
      setValidationError('Format URL tidak valid. Gunakan URL HTTP/HTTPS yang benar.');
      return;
    }

    setIsFetchingUrlInfo(true);
    setValidationError(null);
    try {
      const info = await api.fetchUrlInfo({
        url: target,
        cookiesTxt: cookiesTxt.trim() || undefined,
        proxyUrl: proxyUrl.trim() || undefined,
      });
      setUrlVideoInfo(info);
      if (info.title && (!title.trim() || title === 'Proyek Video dari URL')) {
        setTitle(info.title);
      }
      if (info.duration && info.duration > 0) {
        setProbedDuration(info.duration);
      }
      if (info.thumbnail) {
        setPreviewObjectUrl(info.thumbnail);
      }
    } catch (err: any) {
      const msg = err.message || 'Gagal memeriksa info tautan video.';
      setValidationError(msg);
      if (msg.toLowerCase().includes('bot') || msg.toLowerCase().includes('cookies') || err.needsAuth) {
        setShowYoutubeBypass(true);
      }
    } finally {
      setIsFetchingUrlInfo(false);
    }
  };

  const handleProceedToDetailFromUrl = () => {
    const trimmed = sourceUrl.trim();
    if (!trimmed) {
      setValidationError('Masukkan URL video publik atau YouTube terlebih dahulu.');
      return;
    }
    try {
      if (!['https:', 'http:'].includes(new URL(trimmed).protocol)) throw new Error();
    } catch {
      setValidationError('Format URL tidak valid. Gunakan URL HTTP/HTTPS yang benar.');
      return;
    }
    setPreviewObjectUrl(urlVideoInfo?.thumbnail || trimmed);
    if (!title.trim()) {
      setTitle(urlVideoInfo?.title || 'Proyek Video dari URL');
    }
    setViewMode('detail');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submissionRef.current || isCheckingFile || isCancelling) return;
    setValidationError(null);

    if (splitMode === 'auto_split') {
      if (effectiveTargetSegmentDuration < 3 || effectiveTargetSegmentDuration > 3600) {
        setValidationError('Target durasi segmen Auto Split harus antara 3 hingga 3600 detik.');
        return;
      }
    } else {
      if (!Number.isFinite(minDurationSeconds) || !Number.isFinite(maxDurationSeconds) || minDurationSeconds < 3 || minDurationSeconds > 600 || maxDurationSeconds > 900 || maxDurationSeconds <= minDurationSeconds) {
        setValidationError(
          'Durasi maksimum klip AI Highlight harus lebih besar daripada durasi minimum (minimal 3 detik).'
        );
        return;
      }
    }

    const commonSplitOptions: ProjectCreationOptions = {
      splitMode,
      targetSegmentDuration: effectiveTargetSegmentDuration,
      alignToSentences: splitMode === 'auto_split' ? alignToSentences : true,
      preserveOriginalFormat: splitMode === 'auto_split' ? preserveOriginalFormat : false,
      burnSubtitles: splitMode === 'auto_split' ? burnSubtitles : true,
      minDurationSeconds,
      maxDurationSeconds,
      cropMode,
      hookConfig,
    };

    const effectiveAspectRatio: AspectRatio =
      splitMode === 'auto_split' && preserveOriginalFormat ? 'original' : aspectRatio;

    if (inputMode === 'upload') {
      if (!selectedFile) {
        setValidationError('Silakan pilih berkas video MP4, MOV, WebM, atau MKV terlebih dahulu.');
        return;
      }
      setIsSubmitting(true);
      const controller = new AbortController();
      submissionRef.current = controller;
      setIsUploadPaused(false);
      const totalChunks = Math.max(
        1,
        Math.ceil(selectedFile.size / (chunkSizeMb * 1024 * 1024))
      );
      setUploadProgress({
        percent: 0,
        uploadedBytes: 0,
        totalBytes: selectedFile.size,
        currentChunk: 0,
        totalChunks,
        chunkSizeMb,
        speedBps: 0,
        etaSeconds: null,
        resumedFromChunk: 0,
        isPaused: false,
        retryAttempt: 0,
        uploadId: '',
      });
      try {
        await onUploadSubmit({
          file: selectedFile,
          title: title.trim() || selectedFile.name,
          targetAspectRatio: effectiveAspectRatio,
          targetDurationRange: durationRange,
          subtitlePreset,
          chunkSizeMb,
          signal: controller.signal,
          ...commonSplitOptions,
          onControlReady: (handle) => { if (!controller.signal.aborted) setUploadHandle(handle); },
          onProgress: (info) => {
            if (controller.signal.aborted) return;
            setUploadProgress(info);
            setIsUploadPaused(info.isPaused);
          },
        });
      } catch (err: any) {
        if (!controller.signal.aborted) setValidationError(err.message || 'Gagal mengunggah video. Pilih berkas yang sama untuk melanjutkan.');
      } finally {
        submissionRef.current = null;
        setIsSubmitting(false);
        setUploadProgress(null);
        setUploadHandle(null);
        setIsUploadPaused(false);
      }
    } else {
      const trimmedUrl = sourceUrl.trim();
      if (!trimmedUrl) {
        setValidationError('Masukkan URL sumber video yang dapat diakses secara publik.');
        return;
      }
      try {
        const parsed = new URL(trimmedUrl);
        if (!['http:', 'https:'].includes(parsed.protocol)) {
          throw new Error('Protokol URL harus HTTP atau HTTPS');
        }
      } catch {
        setValidationError('Format URL tidak valid. Gunakan URL HTTP/HTTPS yang benar.');
        return;
      }

      setIsSubmitting(true);
      const controller = new AbortController();
      submissionRef.current = controller;
      try {
        await onUrlSubmit({
          sourceUrl: trimmedUrl,
          title: title.trim() || 'Proyek Video dari URL',
          targetAspectRatio: effectiveAspectRatio,
          targetDurationRange: durationRange,
          subtitlePreset,
          cookiesTxt: cookiesTxt.trim() || undefined,
          proxyUrl: proxyUrl.trim() || undefined,
          signal: controller.signal,
          ...commonSplitOptions,
        });
      } catch (err: any) {
        if (controller.signal.aborted) return;
        const msg = err.message || 'Gagal memproses URL video.';
        setValidationError(msg);
        if (msg.toLowerCase().includes('bot') || msg.toLowerCase().includes('cookies')) {
          setShowYoutubeBypass(true);
        }
      } finally {
        submissionRef.current = null;
        setIsSubmitting(false);
      }
    }
  };

  if (viewMode === 'detail' && (selectedFile || sourceUrl)) {
    return (
      <DetailVideoView
        videoUrl={previewObjectUrl || undefined}
        videoDuration={probedDuration || 0}
        filename={selectedFile?.name || (sourceUrl ? 'Tautan Video URL' : 'video.mp4')}
        title={title}
        onTitleChange={setTitle}
        hookConfig={hookConfig}
        onHookConfigChange={setHookConfig}
        cropMode={cropMode}
        onCropModeChange={setCropMode}
        targetAspectRatio={aspectRatio}
        onAspectRatioChange={setAspectRatio}
        subtitlePreset={subtitlePreset}
        onSubtitlePresetChange={setSubtitlePreset}
        targetDurationRange={durationRange}
        onTargetDurationRangeChange={setDurationRange}
        onBack={() => setViewMode('picker')}
        onChangeVideo={() => {
          if (previewObjectUrl && previewObjectUrl.startsWith('blob:')) {
            URL.revokeObjectURL(previewObjectUrl);
          }
          setSelectedFile(null);
          setSourceUrl('');
          setPreviewObjectUrl(null);
          setProbedDuration(null);
          setViewMode('picker');
        }}
        onSubmit={() => {
          const dummyEvent = { preventDefault: () => {} } as React.FormEvent;
          handleSubmit(dummyEvent);
        }}
        isSubmitting={isSubmitting}
        uploadProgress={uploadProgress ? uploadProgress.percent : undefined}
        groqConfigured={groqConfigured}
        errorMessage={validationError}
        uploadControls={isSubmitting && uploadProgress ? (
          <div className="space-y-2 text-xs">
            <p role="status">{uploadProgress.phase === 'finalizing' ? 'Menggabungkan bagian video di server...' : isUploadPaused ? 'Unggahan dijeda.' : `${uploadProgress.currentChunk}/${uploadProgress.totalChunks} bagian terkirim.`}</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!uploadHandle || isCancelling || uploadProgress.phase === 'finalizing'} onClick={handlePauseToggle} className="px-3 py-2 bg-neutral-800 rounded">{isUploadPaused ? 'Lanjutkan Unggahan' : 'Jedakan Unggahan'}</button>
              <button type="button" disabled={!uploadHandle || isCancelling || uploadProgress.phase === 'finalizing'} onClick={handleCancelActiveUpload} className="px-3 py-2 bg-neutral-950 text-red-300 border border-red-800 rounded">{isCancelling ? 'Membatalkan...' : 'Batalkan Unggahan'}</button>
            </div>
          </div>
        ) : undefined}
      />
    );
  }

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 pb-4">
        <div>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="flex items-center gap-1.5 text-xs text-neutral-400 hover:text-neutral-200 mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Kembali ke Dashboard</span>
          </button>
          <h1 className="text-xl sm:text-2xl font-bold text-neutral-100">
            Proyek Video Baru
          </h1>
          <p className="text-xs text-neutral-400 mt-1">
            Pilih video untuk membuat klip vertikal dan subtitle otomatis. Maks {effectiveMaxUploadGb} GB · Audio hingga 3+ Jam.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowHelpGuide((v) => !v)}
          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-lg hover:text-white transition-colors cursor-pointer"
        >
          <BookOpen className="w-3.5 h-3.5 text-lime-400" />
          <span>{showHelpGuide ? 'Tutup Panduan' : 'Panduan Video'}</span>
        </button>
      </div>
      {storageError && <div role="alert" className="p-3 bg-amber-950/40 border border-amber-800 rounded text-xs text-amber-200">Batas unggahan dan ruang disk belum dapat diperiksa. Coba muat ulang halaman sebelum mengunggah. Detail: {storageError}</div>}

      <AnimatePresence>
        {showHelpGuide && (
          <motion.div
            key="new-project-help-guide"
            initial={{ opacity: 0, height: 0, y: -8 }}
            animate={{ opacity: 1, height: 'auto', y: 0 }}
            exit={{ opacity: 0, height: 0, y: -8 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <HelpGuide
              defaultTab="youtube"
              onClose={() => setShowHelpGuide(false)}
              onNavigate={onNavigate}
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Source Input Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-900 border border-neutral-800 rounded-md w-fit max-w-full">
        <button
          type="button"
          disabled={isSubmitting || isCancelling}
          aria-pressed={inputMode === 'upload'}
          onClick={() => {
            setInputMode('upload');
            setValidationError(null);
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded transition-colors cursor-pointer ${
            inputMode === 'upload'
              ? 'bg-neutral-800 text-lime-400'
              : 'text-neutral-400 hover:text-neutral-200'
          }`}
        >
          <Upload className="w-3.5 h-3.5" />
          <span>Unggah Berkas Video (Hingga {effectiveMaxUploadGb} GB)</span>
        </button>
        <button
          type="button"
          disabled={isSubmitting || isCancelling}
          aria-pressed={inputMode === 'url'}
          onClick={() => {
            setInputMode('url');
            setValidationError(null);
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded transition-colors cursor-pointer ${
            inputMode === 'url'
              ? 'bg-neutral-800 text-lime-400'
              : 'text-neutral-400 hover:text-neutral-200'
          }`}
        >
          <LinkIcon className="w-3.5 h-3.5" />
          <span>URL Video / YouTube</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <fieldset disabled={isSubmitting || isCancelling} className="min-w-0 space-y-6">
        {/* Source Input Box */}
        {inputMode === 'upload' ? (
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!isSubmitting && e.dataTransfer.files && e.dataTransfer.files[0]) {
                validateAndSelectFile(e.dataTransfer.files[0]);
              }
            }}
            className={`border border-dashed rounded-md p-8 text-center transition-colors ${
              isSubmitting ? 'cursor-default opacity-80' : 'cursor-pointer'
            } ${
              selectedFile
                ? 'border-lime-400/60 bg-neutral-900'
                : 'border-neutral-700 bg-neutral-900/50 hover:border-neutral-500'
            }`}
          >
            <input
              ref={fileInputRef}
              aria-label="Berkas video sumber"
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v"
              className="sr-only"
              onChange={(e) => {
                if (e.target.files && e.target.files[0]) {
                  validateAndSelectFile(e.target.files[0]);
                }
                e.target.value = '';
              }}
            />
            <button type="button" onClick={() => fileInputRef.current?.click()} className="px-3 py-2 mb-3 rounded bg-neutral-800 text-xs text-neutral-100">{selectedFile ? 'Pilih berkas video lain' : 'Pilih berkas video'}</button>

            {isCheckingFile ? (
              <div className="space-y-2">
                <Film className="w-8 h-8 text-lime-400 mx-auto animate-pulse" />
                <p className="text-sm font-medium text-neutral-200">
                  Memeriksa header berkas video (tanpa memuat seluruh berkas ke memori)...
                </p>
              </div>
            ) : selectedFile ? (
              <div className="space-y-2">
                <CheckCircle2 className="w-8 h-8 text-lime-400 mx-auto" />
                <p className="text-sm font-semibold text-neutral-100">{selectedFile.name}</p>
                <p className="text-xs font-mono text-neutral-400">
                  {formatBytesHuman(selectedFile.size)} (
                  {Math.max(1, Math.ceil(selectedFile.size / (chunkSizeMb * 1024 * 1024)))} bagian{' '}
                  {chunkSizeMb} MB)
                  {probedDuration
                    ? ` · Durasi Asli: ${formatDurationHuman(probedDuration)}`
                    : ' · Siap dianalisis dengan ffprobe'}
                </p>
                {!isSubmitting && (
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setViewMode('detail');
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-500 rounded-md hover:from-orange-400 hover:to-amber-400 shadow-md transition-all cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Buka Studio Detail Video (Gaya Clippost) ➔</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (previewObjectUrl && previewObjectUrl.startsWith('blob:')) {
                          URL.revokeObjectURL(previewObjectUrl);
                        }
                        setSelectedFile(null);
                        setPreviewObjectUrl(null);
                        setProbedDuration(null);
                      }}
                      className="text-xs text-neutral-400 underline hover:text-white cursor-pointer"
                    >
                      Ganti berkas video
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <Film className="w-8 h-8 text-neutral-400 mx-auto" />
                <p className="text-sm font-medium text-neutral-200">
                  Klik untuk memilih video atau seret berkas ke area ini
                </p>
                <p className="text-xs text-neutral-500">
                  Mendukung MP4 (H.264/HEVC), MOV, WebM, dan MKV hingga {effectiveMaxUploadGb} GB (termasuk rekaman 1–3+ jam)
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="bg-neutral-900 border border-neutral-800 rounded-md p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <label className="block text-xs font-semibold text-neutral-200">
                  Tautan Video (YouTube, TikTok, Reels, Twitter/X, atau URL MP4 Langsung)
                </label>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="px-1.5 py-0.5 rounded bg-red-950/60 border border-red-800/40 text-red-400 font-mono">
                    YouTube
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-pink-950/60 border border-pink-800/40 text-pink-400 font-mono">
                    TikTok
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-purple-950/60 border border-purple-800/40 text-purple-400 font-mono">
                    Reels
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-blue-950/60 border border-blue-800/40 text-blue-400 font-mono">
                    X / Twitter
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/40 text-emerald-400 font-mono">
                    MP4 Publik
                  </span>
                </div>
              </div>

              <div className="flex gap-2">
                <input
                  type="url"
                  value={sourceUrl}
                  onChange={(e) => {
                    setSourceUrl(e.target.value);
                    if (urlVideoInfo) setUrlVideoInfo(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleFetchUrlInfo();
                    }
                  }}
                  placeholder="Contoh: https://www.youtube.com/watch?v=... atau https://contoh-cdn.id/video.mp4"
                  className="flex-1 px-3.5 py-2.5 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-lime-400 font-mono"
                />
                <button
                  type="button"
                  disabled={!sourceUrl.trim() || isFetchingUrlInfo}
                  onClick={() => handleFetchUrlInfo()}
                  className="px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
                >
                  {isFetchingUrlInfo ? (
                    <>
                      <span className="w-3.5 h-3.5 rounded-full border-2 border-neutral-950 border-t-transparent animate-spin" />
                      <span>Memeriksa...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Periksa Tautan</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Video Info Preview Card if fetched */}
            {urlVideoInfo && (
              <motion.div
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-3.5 bg-neutral-950 border border-lime-400/30 rounded-md flex flex-col sm:flex-row gap-3.5 items-start sm:items-center justify-between shadow-inner"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {urlVideoInfo.thumbnail ? (
                    <div className="relative w-24 h-16 rounded overflow-hidden bg-neutral-900 shrink-0 border border-neutral-800">
                      <img
                        src={urlVideoInfo.thumbnail}
                        alt="Thumbnail"
                        className="w-full h-full object-cover"
                      />
                      {urlVideoInfo.duration > 0 && (
                        <span className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/85 text-[10px] text-white font-mono font-semibold">
                          {formatDurationHuman(urlVideoInfo.duration)}
                        </span>
                      )}
                    </div>
                  ) : (
                    <div className="w-12 h-12 rounded bg-neutral-800 flex items-center justify-center shrink-0">
                      <Film className="w-5 h-5 text-neutral-400" />
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <p className="text-xs font-bold text-neutral-100 truncate">
                      {urlVideoInfo.title}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-neutral-400">
                      {urlVideoInfo.channel && (
                        <span className="text-lime-400 font-medium">@{urlVideoInfo.channel}</span>
                      )}
                      <span>•</span>
                      <span>
                        {urlVideoInfo.duration > 0
                          ? formatDurationHuman(urlVideoInfo.duration)
                          : 'Durasi terdeteksi saat unduh'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto shrink-0">
                  <button
                    type="button"
                    onClick={handleProceedToDetailFromUrl}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-gradient-to-r from-orange-500 to-amber-500 rounded hover:from-orange-400 hover:to-amber-400 shadow-sm cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Buka Detail Video ➔</span>
                  </button>
                </div>
              </motion.div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-neutral-500">Uji coba cepat:</span>
                <button
                  type="button"
                  onClick={() => {
                    const testUrl = 'https://www.youtube.com/watch?v=jNQXAC9IVRw';
                    setSourceUrl(testUrl);
                    handleFetchUrlInfo(testUrl);
                  }}
                  className="text-[11px] text-lime-400 hover:underline cursor-pointer font-medium"
                >
                  YouTube Sampel (19s)
                </button>
                <span className="text-neutral-700">•</span>
                <button
                  type="button"
                  onClick={() => {
                    const testUrl = 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4';
                    setSourceUrl(testUrl);
                    setPreviewObjectUrl(testUrl);
                    setTitle('Sampel Video Publik (15 Detik)');
                    setProbedDuration(15);
                    setUrlVideoInfo(null);
                    setValidationError(null);
                  }}
                  className="text-[11px] text-neutral-400 hover:underline cursor-pointer"
                >
                  MP4 CDN Publik (15s)
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowYoutubeBypass((v) => !v)}
                className="text-[11px] font-mono text-amber-400 hover:underline cursor-pointer"
              >
                {showYoutubeBypass
                  ? 'Tutup Opsi Cookies / Proxy'
                  : 'Opsi Tambahan: Cookies / Proxy YouTube'}
              </button>
            </div>

            {showYoutubeBypass && (
              <div className="p-4 bg-neutral-950 border border-amber-500/40 rounded space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-amber-300">
                    Mengapa YouTube Meminta &ldquo;Sign in to confirm you&apos;re not a bot&rdquo;?
                  </p>
                  <p className="text-[11px] text-neutral-400 leading-relaxed">
                    Aplikasi ini berjalan di atas IP Server Cloud. YouTube memblokir unduhan otomatis tanpa autentikasi dari IP Cloud. Anda memiliki <strong>2 solusi langsung</strong>:
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                  <div className="p-3 bg-neutral-900 border border-neutral-800 rounded space-y-2">
                    <p className="font-semibold text-lime-400">
                      Cara 1: Unggah File .MP4 (Paling Stabil &amp; Cepat)
                    </p>
                    <p className="text-neutral-400">
                      Unduh video YouTube menjadi file <code>.mp4</code> di perangkat lokal Anda, lalu unggah ke Klipin AI.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('upload');
                        setValidationError(null);
                      }}
                      className="px-3 py-1.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
                    >
                      Pindah ke Tab Unggah Berkas Video
                    </button>
                  </div>

                  <div className="p-3 bg-neutral-900 border border-neutral-800 rounded space-y-2">
                    <p className="font-semibold text-neutral-200">
                      Cara 2: Berikan Cookies YouTube / Proxy ke yt-dlp
                    </p>
                    <p className="text-neutral-400">
                      Ekspor <code>cookies.txt</code> format Netscape dari browser Anda agar <code>yt-dlp --cookies</code> terautentikasi.
                    </p>
                    <input
                      ref={cookiesFileInputRef}
                      type="file"
                      accept=".txt,text/plain"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const text = await file.text();
                          setCookiesTxt(text);
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => cookiesFileInputRef.current?.click()}
                      className="px-3 py-1.5 text-xs font-medium text-neutral-200 bg-neutral-800 border border-neutral-700 rounded hover:bg-neutral-700 transition-colors cursor-pointer"
                    >
                      Pilih File cookies.txt dari Perangkat
                    </button>
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <label className="block text-[11px] font-medium text-neutral-300">
                    Isi Berkas Cookies Netscape (Opsional):
                  </label>
                  <textarea
                    rows={2}
                    value={cookiesTxt}
                    onChange={(e) => setCookiesTxt(e.target.value)}
                    placeholder={'# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t...'}
                    className="w-full px-3 py-2 text-[11px] font-mono bg-neutral-900 border border-neutral-800 rounded text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-lime-400"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[11px] font-medium text-neutral-300">
                    Proxy HTTP / SOCKS5 (Opsional):
                  </label>
                  <input
                    type="text"
                    value={proxyUrl}
                    onChange={(e) => setProxyUrl(e.target.value)}
                    placeholder="http://username:password@proxy-residential.contoh.com:8080"
                    className="w-full px-3 py-1.5 text-[11px] font-mono bg-neutral-900 border border-neutral-800 rounded text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-lime-400"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* VIDEO SPLITTING MODE SELECTOR (Auto Split vs AI Highlight) */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-5 space-y-5">
          <div className="space-y-1">
            <label className="block text-xs font-semibold uppercase font-mono text-lime-400">
              Pilih Mode Pemotongan Video (Video Splitting Mode)
            </label>
            <p className="text-xs text-neutral-400">
              Pilih apakah Anda ingin membagi seluruh video secara utuh berurutan (Auto Split) atau memilih momen paling menarik saja (AI Highlight).
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setSplitMode('auto_split')}
              className={`p-4 rounded-md border text-left transition-all cursor-pointer space-y-2 ${
                splitMode === 'auto_split'
                  ? 'bg-neutral-950 border-lime-400 text-neutral-100'
                  : 'bg-neutral-950/50 border-neutral-800 text-neutral-400 hover:border-neutral-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Scissors
                    className={`w-4 h-4 ${
                      splitMode === 'auto_split' ? 'text-lime-400' : 'text-neutral-400'
                    }`}
                  />
                  <span className="text-sm font-bold text-neutral-100">
                    1. Auto Split — Video Utuh
                  </span>
                </div>
                {splitMode === 'auto_split' && (
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 bg-lime-400/20 text-lime-400 rounded">
                    AKTIF
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Membagi seluruh video dari detik ke-0 hingga akhir secara berurutan tanpa ada bagian yang dilewati. Cocok untuk partisi video 20 menit hingga 3+ jam.
              </p>
            </button>

            <button
              type="button"
              onClick={() => setSplitMode('ai_highlight')}
              className={`p-4 rounded-md border text-left transition-all cursor-pointer space-y-2 ${
                splitMode === 'ai_highlight'
                  ? 'bg-neutral-950 border-lime-400 text-neutral-100'
                  : 'bg-neutral-950/50 border-neutral-800 text-neutral-400 hover:border-neutral-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles
                    className={`w-4 h-4 ${
                      splitMode === 'ai_highlight' ? 'text-lime-400' : 'text-neutral-400'
                    }`}
                  />
                  <span className="text-sm font-bold text-neutral-100">
                    2. AI Highlight — Momen Menarik
                  </span>
                </div>
                {splitMode === 'ai_highlight' && (
                  <span className="text-[10px] font-mono font-semibold px-2 py-0.5 bg-lime-400/20 text-lime-400 rounded">
                    AKTIF
                  </span>
                )}
              </div>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Mentranskripsi &amp; memilih momen paling menarik berdasarkan skor hook dan batas kalimat. Untuk video 1–3+ jam, audio diproses per segmen 10 menit.
              </p>
            </button>
          </div>

          {/* Project Title */}
          <div className="pt-2 border-t border-neutral-800">
            <label className="block text-xs font-medium text-neutral-300 mb-1.5">
              Nama Proyek
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Misal: Podcast Bisnis Episode 12 (Durasi 2 Jam) - Full Partisi / Highlight"
              className="w-full px-3.5 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 placeholder-neutral-500 focus:outline-none focus:border-lime-400"
            />
          </div>

          {/* MODE 1: AUTO SPLIT SETTINGS */}
          {splitMode === 'auto_split' ? (
            <div className="space-y-4 pt-2 border-t border-neutral-800">
              <div className="space-y-2">
                <label className="block text-xs font-medium text-neutral-200">
                  Target Durasi per Segmen (Auto Split)
                </label>
                <div className="grid grid-cols-3 sm:grid-cols-7 gap-2">
                  {AUTO_SPLIT_PRESETS.map((preset) => {
                    const active = targetSegmentPreset === preset.seconds;
                    return (
                      <button
                        key={preset.seconds}
                        type="button"
                        onClick={() => setTargetSegmentPreset(preset.seconds)}
                        className={`px-2.5 py-2 text-xs font-mono rounded border transition-colors cursor-pointer ${
                          active
                            ? 'bg-lime-400 text-neutral-950 border-lime-400 font-bold'
                            : 'bg-neutral-950 text-neutral-300 border-neutral-800 hover:border-neutral-700'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => setTargetSegmentPreset('custom')}
                    className={`px-2.5 py-2 text-xs font-mono rounded border transition-colors cursor-pointer ${
                      targetSegmentPreset === 'custom'
                        ? 'bg-lime-400 text-neutral-950 border-lime-400 font-bold'
                        : 'bg-neutral-950 text-neutral-300 border-neutral-800 hover:border-neutral-700'
                    }`}
                  >
                    Kustom
                  </button>
                </div>

                {targetSegmentPreset === 'custom' && (
                  <div className="flex items-center gap-3 pt-2">
                    <label className="text-xs text-neutral-300">
                      Durasi Segmen Kustom (detik):
                    </label>
                    <input
                      type="number"
                      min={3}
                      max={3600}
                      value={customSegmentSeconds}
                      onChange={(e) => setCustomSegmentSeconds(Number(e.target.value))}
                      className="w-28 px-3 py-1.5 text-xs font-mono bg-neutral-950 border border-neutral-700 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                    />
                    <span className="text-[11px] font-mono text-neutral-500">
                      ({formatDurationHuman(effectiveTargetSegmentDuration)})
                    </span>
                  </div>
                )}
              </div>

              {/* Live Auto Split Estimate Summary Box */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 bg-neutral-950 border border-neutral-800 rounded text-xs font-mono">
                <div className="space-y-0.5">
                  <span className="text-[10px] uppercase text-neutral-500 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-lime-400" />
                    Durasi Video Asli
                  </span>
                  <span className="text-neutral-100 font-semibold block">
                    {effectiveSourceDuration > 0
                      ? formatDurationHuman(effectiveSourceDuration)
                      : 'Terdeteksi otomatis saat unggah'}
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-[10px] uppercase text-neutral-500 flex items-center gap-1">
                    <Scissors className="w-3 h-3 text-lime-400" />
                    Target Durasi Segmen
                  </span>
                  <span className="text-lime-400 font-semibold block">
                    {effectiveTargetSegmentDuration} detik ({formatDurationHuman(effectiveTargetSegmentDuration)})
                  </span>
                </div>
                <div className="space-y-0.5">
                  <span className="text-[10px] uppercase text-neutral-500 flex items-center gap-1">
                    <Layers className="w-3 h-3 text-lime-400" />
                    Estimasi Jumlah Segmen
                  </span>
                  <span className="text-neutral-100 font-semibold block">
                    {estimatedSegmentCount !== null
                      ? `${estimatedSegmentCount} Segmen MP4 (Segmen akhir: ${finalPartialDuration}d)`
                      : `~${Math.ceil(1200 / effectiveTargetSegmentDuration)} segmen per 20 menit`}
                  </span>
                </div>
              </div>

              {/* Optional Sentence-Aligned & Original Preservation Toggles */}
              <div className="space-y-2.5 pt-1">
                <label className="flex items-start gap-2.5 p-3 bg-neutral-950 border border-neutral-800 rounded cursor-pointer hover:border-neutral-700">
                  <input
                    type="checkbox"
                    checked={alignToSentences}
                    onChange={(e) => setAlignToSentences(e.target.checked)}
                    className="mt-0.5 accent-lime-400"
                  />
                  <div className="space-y-0.5 text-xs">
                    <span className="font-semibold text-neutral-200 block">
                      Selaraskan Titik Potong dengan Batas Kalimat (Opsional)
                    </span>
                    <span className="text-neutral-400 text-[11px] block">
                      Menggunakan timestamp transkripsi agar potongan jatuh tepat di akhir kalimat tanpa membuat celah (gap) atau bagian yang terduplikasi.
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 bg-neutral-950 border border-neutral-800 rounded cursor-pointer hover:border-neutral-700">
                  <input
                    type="checkbox"
                    checked={preserveOriginalFormat}
                    onChange={(e) => setPreserveOriginalFormat(e.target.checked)}
                    className="mt-0.5 accent-lime-400"
                  />
                  <div className="space-y-0.5 text-xs">
                    <span className="font-semibold text-neutral-200 block">
                      Pertahankan Resolusi Video &amp; Audio Asli Tanpa Crop (Default Auto Split)
                    </span>
                    <span className="text-neutral-400 text-[11px] block">
                      Menjaga rasio dan visual asli sumber video. Nonaktifkan jika Anda ingin mengubah rasio (9:16 / 1:1 / 16:9).
                    </span>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 bg-neutral-950 border border-neutral-800 rounded cursor-pointer hover:border-neutral-700">
                  <input
                    type="checkbox"
                    checked={burnSubtitles}
                    onChange={(e) => setBurnSubtitles(e.target.checked)}
                    className="mt-0.5 accent-lime-400"
                  />
                  <div className="space-y-0.5 text-xs">
                    <span className="font-semibold text-neutral-200 block">
                      Tambahkan Burn-in Subtitle Karaoke Bahasa Indonesia (Opsional)
                    </span>
                    <span className="text-neutral-400 text-[11px] block">
                      Secara default Auto Split menghasilkan video bersih tanpa teks tambahan. Centang opsi ini jika ingin membakar subtitle ke setiap segmen.
                    </span>
                  </div>
                </label>
              </div>

              {(!preserveOriginalFormat || burnSubtitles) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  {!preserveOriginalFormat && (
                    <div>
                      <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                        Format Rasio Output
                      </label>
                      <select
                        value={aspectRatio}
                        onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                        className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                      >
                        <option value="9:16">9:16 Vertikal (TikTok / Reels / Shorts)</option>
                        <option value="1:1">1:1 Persegi (Feed Instagram)</option>
                        <option value="16:9">16:9 Horizontal (YouTube)</option>
                      </select>
                    </div>
                  )}
                  {burnSubtitles && (
                    <div>
                      <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                        Preset Gaya Subtitle
                      </label>
                      <select
                        value={subtitlePreset}
                        onChange={(e) => setSubtitlePreset(e.target.value as SubtitlePresetId)}
                        className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                      >
                        {Object.keys(SUBTITLE_PRESETS).map((key) => (
                          <option key={key} value={key}>
                            {key.replace('_', ' ').toUpperCase()}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* MODE 2: AI HIGHLIGHT SETTINGS */
            <div className="space-y-4 pt-2 border-t border-neutral-800">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                    Format Rasio Output
                  </label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                    className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                  >
                    <option value="9:16">9:16 Vertikal (TikTok / Reels / Shorts)</option>
                    <option value="1:1">1:1 Persegi (Feed Instagram)</option>
                    <option value="16:9">16:9 Horizontal (YouTube)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                    Preset Rentang Durasi Highlight
                  </label>
                  <select
                    value={durationRange}
                    onChange={(e) => setDurationRange(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                  >
                    <option value="15-30">15 – 30 detik (Cepat &amp; Padat)</option>
                    <option value="30-60">30 – 60 detik (Standar Shorts/Reels)</option>
                    <option value="60-90">60 – 90 detik (Cerita Lengkap)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1.5">
                    Preset Gaya Subtitle
                  </label>
                  <select
                    value={subtitlePreset}
                    onChange={(e) => setSubtitlePreset(e.target.value as SubtitlePresetId)}
                    className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                  >
                    {Object.keys(SUBTITLE_PRESETS).map((key) => (
                      <option key={key} value={key}>
                        {key.replace('_', ' ').toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Custom Minimum & Maximum Clip Duration for AI Highlight */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 bg-neutral-950 border border-neutral-800 rounded">
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">
                    Durasi Klip Minimum (Detik)
                  </label>
                  <input
                    type="number"
                    min={3}
                    max={600}
                    value={minDurationSeconds}
                    onChange={(e) => setMinDurationSeconds(Math.max(3, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-900 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-300 mb-1">
                    Durasi Klip Maksimum (Detik)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={900}
                    value={maxDurationSeconds}
                    onChange={(e) => setMaxDurationSeconds(Math.max(5, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-neutral-900 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
                  />
                </div>
                <p className="sm:col-span-2 text-[11px] text-neutral-400">
                  Mode AI Highlight mendeteksi momen penting dengan batas kalimat utuh dan mengurutkan klip secara kronologis berdasarkan timestamp sumber.
                </p>
              </div>
            </div>
          )}
        </div>

        </fieldset>
        {/* STAGE 1: RESUMABLE CHUNKED UPLOAD PROGRESS & CONTROLS */}
        {isSubmitting && uploadProgress && (
          <div className="p-5 bg-neutral-900 border border-lime-400/50 rounded-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 text-[10px] font-mono font-bold bg-lime-400 text-neutral-950 rounded">
                    TAHAP 1 DARI 2 · UNGGAH BERKAS
                  </span>
                  {uploadProgress.resumedFromChunk > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-mono bg-amber-500/20 text-amber-300 border border-amber-500/30 rounded">
                      Dilanjutkan otomatis dari bagian #{uploadProgress.resumedFromChunk}
                    </span>
                  )}
                  {uploadProgress.retryAttempt > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-mono bg-amber-500/20 text-amber-300 rounded">
                      Retry Bagian #{uploadProgress.currentChunk + 1} (Percobaan {uploadProgress.retryAttempt}/3)
                    </span>
                  )}
                </div>
                <p className="text-xs font-semibold text-neutral-100 pt-1">
                  {uploadProgress.phase === 'finalizing' ? 'Menggabungkan bagian video di server...' : isUploadPaused
                    ? 'Unggahan Dijeda — Klik "Lanjutkan" untuk meneruskan dari bagian terakhir'
                    : `Mengunggah Berkas Video (${
                        uploadProgress.totalChunks > 1
                          ? `Bagian ${uploadProgress.currentChunk}/${uploadProgress.totalChunks} · ${uploadProgress.chunkSizeMb} MB/bagian`
                          : 'Mengirim Berkas'
                      })`}
                </p>
              </div>

              <span className="text-2xl font-mono text-lime-400 font-bold tabular-nums">
                {uploadProgress.percent}%
              </span>
            </div>

            <div role="progressbar" aria-label="Unggahan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress.percent} className="w-full h-2.5 bg-neutral-950 border border-neutral-800 rounded-sm overflow-hidden">
              <div
                style={{ width: `${uploadProgress.percent}%` }}
                className={`h-full transition-all duration-200 ${
                  isUploadPaused ? 'bg-amber-400' : 'bg-lime-400'
                }`}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 bg-neutral-950 border border-neutral-800 rounded text-[11px] font-mono">
              <div>
                <span className="text-neutral-500 block text-[10px] uppercase">Data Terunggah</span>
                <span className="text-neutral-200 font-semibold tabular-nums">
                  {formatBytesHuman(uploadProgress.uploadedBytes)} /{' '}
                  {formatBytesHuman(uploadProgress.totalBytes)}
                </span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[10px] uppercase">Kecepatan Unggah</span>
                <span className="text-lime-400 font-semibold tabular-nums">
                  {isUploadPaused ? 'Dijeda (0 MB/d)' : formatSpeedHuman(uploadProgress.speedBps)}
                </span>
              </div>
              <div>
                <span className="text-neutral-500 block text-[10px] uppercase">Estimasi Sisa Waktu</span>
                <span className="text-neutral-200 font-semibold tabular-nums">
                  {isUploadPaused ? 'Menunggu dilanjutkan' : formatEtaHuman(uploadProgress.etaSeconds)}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-neutral-400">
                Setelah unggahan mencapai 100%, aplikasi otomatis beralih ke <strong>Tahap 2: Pemrosesan &amp; Kliping Video</strong>.
              </p>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePauseToggle}
                  disabled={!uploadHandle || isCancelling || uploadProgress.phase === 'finalizing'}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-neutral-100 bg-neutral-800 border border-neutral-700 rounded hover:bg-neutral-700 transition-colors cursor-pointer"
                >
                  {isUploadPaused ? (
                    <>
                      <Play className="w-3.5 h-3.5 text-lime-400" />
                      <span>Lanjutkan Unggahan</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3.5 h-3.5 text-amber-400" />
                      <span>Jedakan (Pause)</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleCancelActiveUpload}
                  disabled={!uploadHandle || isCancelling || uploadProgress.phase === 'finalizing'}
                  className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-300 bg-neutral-950 border border-red-800/60 rounded hover:border-red-500 transition-colors cursor-pointer"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Batalkan Unggahan</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {validationError && (
          <div role="alert" className="p-3.5 bg-red-950/50 border border-red-800 rounded-md flex items-start gap-2.5 text-xs text-red-200">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span>{validationError}</span>
          </div>
        )}

        {/* Pre-Job Cost & Resource Estimator (Clean-Room REA Feature) */}
        {(selectedFile || sourceUrl) && (
          <div className="bg-neutral-900 border border-neutral-800 rounded-lg p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-neutral-200 flex items-center gap-1.5 font-mono">
                <span className="w-1.5 h-1.5 rounded-full bg-lime-400" />
                <span>Estimasi Kebutuhan &amp; Biaya Token AI</span>
              </span>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-400 border border-emerald-800/40">
                100% Zero-Cost Tier
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-neutral-300 text-xs">
              <div className="bg-neutral-950/70 p-2 rounded border border-neutral-800/80">
                <span className="text-[10px] text-neutral-500 block">Waktu Transkripsi</span>
                <span className="font-semibold text-lime-400 tabular-nums">
                  {effectiveSourceDuration > 0
                    ? `~${Math.max(5, Math.round(effectiveSourceDuration / 20))} detik`
                    : '~10–20 detik'}
                </span>
                <span className="text-[9px] text-neutral-500 block">Groq 300x realtime</span>
              </div>
              <div className="bg-neutral-950/70 p-2 rounded border border-neutral-800/80">
                <span className="text-[10px] text-neutral-500 block">Konsumsi Token AI</span>
                <span className="font-semibold text-neutral-200 tabular-nums">
                  {splitMode === 'auto_split' ? '0 Token (Gratis)' : '~850 Token'}
                </span>
                <span className="text-[9px] text-neutral-500 block">
                  {splitMode === 'auto_split' ? 'Deterministik' : 'BYOK / Free Tier'}
                </span>
              </div>
              <div className="bg-neutral-950/70 p-2 rounded border border-neutral-800/80">
                <span className="text-[10px] text-neutral-500 block">Format Output</span>
                <span className="font-semibold text-neutral-200 font-mono">
                  {cropMode === 'smart_speaker_track'
                    ? '9:16 Speaker Track'
                    : cropMode === 'blur_background'
                    ? '9:16 Blur'
                    : '9:16 Center'}
                </span>
                <span className="text-[9px] text-neutral-500 block">MP4 + WebM</span>
              </div>
              <div className="bg-neutral-950/70 p-2 rounded border border-neutral-800/80">
                <span className="text-[10px] text-neutral-500 block">Biaya Eksekusi</span>
                <span className="font-semibold text-emerald-400 font-mono">$0.00</span>
                <span className="text-[9px] text-neutral-500 block">Tanpa Biaya Tersembunyi</span>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            disabled={isSubmitting}
            onClick={() => onNavigate('dashboard')}
            className="px-4 py-2 text-xs font-medium text-neutral-300 bg-neutral-900 border border-neutral-800 rounded-md hover:bg-neutral-800 disabled:opacity-40 transition-colors cursor-pointer"
          >
            Kembali
          </button>
          <button
            type="submit"
            disabled={isSubmitting || isCheckingFile || isCancelling}
            className="px-5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-md hover:bg-lime-300 disabled:opacity-50 transition-colors cursor-pointer"
          >
            {isSubmitting
              ? uploadProgress
                ? isUploadPaused
                  ? `Unggahan Dijeda (${uploadProgress.percent}%)`
                  : `Tahap 1: Mengunggah Video (${uploadProgress.percent}%)...`
                : 'Memvalidasi & Mengunggah...'
              : splitMode === 'auto_split'
              ? `Unggah & Mulai Auto Split (${
                  estimatedSegmentCount
                    ? `${estimatedSegmentCount} Segmen`
                    : `${effectiveTargetSegmentDuration}d/Segmen`
                })`
              : 'Unggah & Mulai Analisis AI Highlight'}
          </button>
        </div>
      </form>
    </div>
  );
};
