import React, { useRef, useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowLeft,
  RefreshCw,
  Minus,
  Plus,
  Sparkles,
  Layers,
  Sliders,
  Type,
  Maximize2,
  Clock,
  Check,
  AlertTriangle,
  FileText,
  CheckCircle2,
  Info,
  ShieldAlert,
} from 'lucide-react';
import { AspectRatio, CropMode, HookConfig, HookStyleType, SubtitlePresetId } from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';

interface DetailVideoViewProps {
  videoUrl?: string;
  videoDuration: number;
  filename: string;
  title: string;
  onTitleChange: (newTitle: string) => void;
  clipperNotes?: string;
  onClipperNotesChange?: (notes: string) => void;
  campaignBriefId?: string;
  onCampaignBriefIdChange?: (id: string) => void;
  availableBriefs?: import('../types').CampaignBrief[];
  hookConfig: HookConfig;
  onHookConfigChange: (newConfig: HookConfig) => void;
  cropMode: CropMode;
  onCropModeChange: (mode: CropMode) => void;
  targetAspectRatio: AspectRatio;
  onAspectRatioChange: (ratio: AspectRatio) => void;
  subtitlePreset: SubtitlePresetId;
  onSubtitlePresetChange: (preset: SubtitlePresetId) => void;
  targetDurationRange: '15-30' | '30-60' | '60-90';
  onTargetDurationRangeChange: (range: '15-30' | '30-60' | '60-90') => void;
  onBack: () => void;
  onChangeVideo: () => void;
  onSubmit: () => void;
  isSubmitting: boolean;
  uploadProgress?: number;
  groqConfigured?: boolean;
  errorMessage?: string | null;
  uploadControls?: React.ReactNode;
}

const PRESET_HOOK_COLORS = [
  { name: 'Merah', hex: '#EF4444' },
  { name: 'Kuning', hex: '#FACC15' },
  { name: 'Hijau', hex: '#10B981' },
  { name: 'Ungu', hex: '#A855F7' },
];

const PRESET_SUBTITLE_LABELS: Record<SubtitlePresetId, { label: string; desc: string }> = {
  hormozi_bold: { label: 'Hormozi Bold', desc: 'Font tebal sans, highlight kuning/hijau punchy' },
  mrbeast_pop: { label: 'MrBeast Pop', desc: 'Gaya animasi pop-in cerah energetik' },
  yellow_bold: { label: 'TikTok Yellow', desc: 'Teks putih, highlight kuning tebal' },
  high_impact_red: { label: 'High Impact', desc: 'Font tebal, aksen merah tajam' },
  electric_lime: { label: 'Neon Green', desc: 'Aksen hijau terang bergaya podcast' },
  cyber_purple: { label: 'Cyber Purple', desc: 'Font modern, aksen ungu menyala' },
  clean_minimal: { label: 'Clean Minimal', desc: 'Sederhana dan elegan tanpa ornamen' },
  clean_box: { label: 'Box Punch', desc: 'Teks dalam kotak putih tegas' },
  italic_dynamic: { label: 'Italic Dynamic', desc: 'Huruf miring dinamis ala creator' },
  uppercase_cyan: { label: 'Uppercase Cyan', desc: 'Semua kapital, aksen biru cerah' },
  classic_white: { label: 'Classic Caption', desc: 'Subtitle standar dengan drop shadow' },
};

function formatTime(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds <= 0) return '00:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export const DetailVideoView: React.FC<DetailVideoViewProps> = ({
  videoUrl,
  videoDuration,
  filename,
  title,
  onTitleChange,
  clipperNotes = '',
  onClipperNotesChange,
  campaignBriefId = '',
  onCampaignBriefIdChange,
  availableBriefs = [],
  hookConfig,
  onHookConfigChange,
  cropMode,
  onCropModeChange,
  targetAspectRatio,
  onAspectRatioChange,
  subtitlePreset,
  onSubtitlePresetChange,
  targetDurationRange,
  onTargetDurationRangeChange,
  onBack,
  onChangeVideo,
  onSubmit,
  isSubmitting,
  uploadProgress,
  groqConfigured,
  errorMessage,
  uploadControls,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [activeWordIdx, setActiveWordIdx] = useState(0);
  const backgroundVideoRef = useRef<HTMLVideoElement>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [sourceRatio, setSourceRatio] = useState(16 / 9);

  // Subtitle karaoke simulation for preview
  useEffect(() => {
    if (!previewPlaying) return;
    const timer = setInterval(() => {
      setActiveWordIdx((prev) => (prev + 1) % 4);
    }, 550);
    return () => clearInterval(timer);
  }, [previewPlaying]);
  useEffect(() => { setPreviewError(false); setPreviewPlaying(false); }, [videoUrl]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (isSubmitting || e.target instanceof HTMLVideoElement) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    handlePointerMove(e);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging && e.type !== 'pointerdown') return;
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const ratio = Math.max(0.12, Math.min(0.82, offsetY / rect.height));
    onHookConfigChange({
      ...hookConfig,
      positionOffsetY: Math.round(ratio * 100) / 100,
    });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
  };

  const currentPresetStyle = SUBTITLE_PRESETS[subtitlePreset] || SUBTITLE_PRESETS.yellow_bold;

  return (
    <div className="min-h-screen bg-[#0E1013] text-neutral-100 flex flex-col">
      {/* Sub-header Bar */}
      <div className="bg-neutral-900/60 border-b border-neutral-800/80 px-4 py-3 flex items-center justify-between">
        <button
          type="button"
          onClick={onBack}
          disabled={isSubmitting}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali</span>
        </button>

        <span className="text-xs font-bold tracking-wide text-neutral-200">Konfigurasi Pratinjau Klip</span>

        <button
          type="button"
          onClick={onChangeVideo}
          disabled={isSubmitting}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-lime-400 hover:text-lime-300 transition-colors cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Ganti Sumber</span>
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 max-w-4xl w-full mx-auto p-4 md:p-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
        {/* Left Column: 9:16 Interactive Video Preview Canvas */}
        <div className="md:col-span-5 flex flex-col items-center">
          <div
            ref={containerRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            style={{ aspectRatio: targetAspectRatio === 'original' ? sourceRatio : targetAspectRatio.replace(':', ' / ') }}
            className="relative w-full max-w-[320px] bg-black rounded-2xl overflow-hidden shadow-2xl border border-neutral-800 select-none cursor-grab active:cursor-grabbing group touch-none"
          >
            {/* Background Layer: Normal vs Blur Background */}
            {cropMode === 'blur_background' && videoUrl ? (
              <video
                ref={backgroundVideoRef}
                src={videoUrl}
                muted
                loop
                playsInline
                className="absolute inset-0 w-full h-full object-cover blur-xl scale-125 opacity-70 pointer-events-none"
              />
            ) : null}

            {/* Foreground Main Video */}
            {videoUrl ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <video
                  src={videoUrl}
                  muted
                  loop
                  controls
                  aria-label="Pratinjau video sumber"
                  onLoadedMetadata={(event) => {
                    const video = event.currentTarget;
                    if (video.videoWidth && video.videoHeight) setSourceRatio(video.videoWidth / video.videoHeight);
                  }}
                  onPlay={() => {
                    setPreviewPlaying(true);
                    void backgroundVideoRef.current?.play().catch(() => {});
                  }}
                  onPause={() => { setPreviewPlaying(false); backgroundVideoRef.current?.pause(); }}
                  onSeeked={(event) => { if (backgroundVideoRef.current) backgroundVideoRef.current.currentTime = event.currentTarget.currentTime; }}
                  onError={() => setPreviewError(true)}
                  playsInline
                  className={`w-full ${
                    cropMode === 'center_crop'
                      ? 'h-full object-cover'
                      : cropMode === 'blur_background'
                      ? 'max-h-[56%] object-contain'
                      : 'h-full object-contain'
                  }`}
                />
              </div>
            ) : (
              <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-neutral-900 to-black text-neutral-500 text-xs">
                Pratinjau Video 9:16
              </div>
            )}

            {/* Video Duration Badge (Bottom-Right) */}
            <div className="absolute bottom-3 right-3 z-20 px-2 py-0.5 rounded-md bg-black/75 backdrop-blur-sm text-[11px] font-mono text-neutral-300 pointer-events-none flex items-center gap-1 border border-white/10">
              <Clock className="w-3 h-3 text-orange-400" />
              <span>{formatTime(videoDuration)}</span>
            </div>

            {/* Interactive Draggable CapCut Viral Hook Overlay */}
            <div
              style={{
                top: `${(hookConfig.positionOffsetY || 0.35) * 100}%`,
                transform: 'translate(-50%, -50%)',
              }}
              className="absolute left-1/2 z-20 w-[90%] pointer-events-none transition-all duration-75 flex flex-col items-center justify-center text-center select-none"
            >
              <div className="w-full flex flex-col items-center justify-center rounded-lg p-1.5 transition-all">
                {hookConfig.style === 'default' ? (
                  /* CapCut / TikTok Quotation Badge Card */
                  <div className="flex flex-col items-center gap-1.5 max-w-[280px]">
                    <div className="bg-neutral-950/90 border border-white/20 rounded-2xl p-3 shadow-2xl backdrop-blur-md flex flex-col items-center text-center ring-1 ring-white/10">
                      <span className="text-lg leading-none mb-1 text-lime-400 font-serif">“</span>
                      <span
                        style={{
                          fontSize: `${Math.round(15 * (hookConfig.scale || 1.0))}px`,
                          color: hookConfig.primaryColorHex || '#FFFFFF',
                        }}
                        className="font-black tracking-tight leading-snug uppercase text-center"
                      >
                        {hookConfig.customText?.default || 'Ternyata Ini Alasan Sebenarnya'}
                      </span>
                    </div>
                  </div>
                ) : hookConfig.style === 'capcut_box' ? (
                  /* CapCut Contrast Box Style */
                  <div className="flex flex-col items-center gap-1">
                    {hookConfig.customText?.line1 && (
                      <span
                        style={{ fontSize: `${Math.round(13 * (hookConfig.scale || 1.0))}px` }}
                        className="bg-black text-white font-black px-3 py-1 rounded-md uppercase tracking-wider shadow-lg border border-neutral-700"
                      >
                        {hookConfig.customText.line1}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: `${Math.round(20 * (hookConfig.scale || 1.0))}px`,
                        color: hookConfig.primaryColorHex || '#A3E635',
                      }}
                      className="bg-black font-black px-4 py-1.5 rounded-lg uppercase tracking-tight shadow-xl border-2 border-neutral-800 scale-105 my-0.5"
                    >
                      {hookConfig.customText?.line2 || 'KATA KUNCI'}
                    </span>
                    {hookConfig.customText?.line3 && (
                      <span
                        style={{ fontSize: `${Math.round(12 * (hookConfig.scale || 1.0))}px` }}
                        className="bg-black text-neutral-200 font-extrabold px-3 py-0.5 rounded-md uppercase tracking-wide shadow-md border border-neutral-800"
                      >
                        {hookConfig.customText.line3}
                      </span>
                    )}
                  </div>
                ) : (
                  /* CapCut Viral Pill (Top Trend) */
                  <div className="flex flex-col items-center gap-0.5">
                    <span
                      style={{ fontSize: `${Math.round(12 * (hookConfig.scale || 1.0))}px` }}
                      className="bg-neutral-950/90 backdrop-blur-md px-3.5 py-1 rounded-full text-white font-black tracking-wider uppercase border border-white/20 shadow-lg"
                    >
                      {hookConfig.customText?.line1 || 'MISALNYA BEGINI'}
                    </span>
                    <span
                      style={{
                        fontSize: `${Math.round(21 * (hookConfig.scale || 1.0))}px`,
                        backgroundColor: hookConfig.primaryColorHex || '#A3E635',
                        color: '#090A0F',
                      }}
                      className="font-black px-4 py-1.5 rounded-xl uppercase tracking-tight shadow-2xl scale-105 my-1 inline-block transform -rotate-1 ring-2 ring-black/40"
                    >
                      {hookConfig.customText?.line2 || 'KATA KUNCI'}
                    </span>
                    <span
                      style={{ fontSize: `${Math.round(11 * (hookConfig.scale || 1.0))}px` }}
                      className="bg-neutral-950/90 backdrop-blur-md text-neutral-100 font-extrabold px-3 py-0.5 rounded-lg text-center shadow-md border border-white/10"
                    >
                      {hookConfig.customText?.line3 || 'lanjutan kalimatnya'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Subtitle Karaoke Preview Overlay (Lower Third) */}
            <div className="absolute bottom-10 inset-x-3 z-10 flex items-center justify-center pointer-events-none">
              <div
                style={{
                  backgroundColor: currentPresetStyle.bgColor || 'rgba(0,0,0,0.85)',
                  fontSize: `${currentPresetStyle.fontSize - 6}px`,
                }}
                className="px-3 py-1.5 rounded-lg text-center font-bold tracking-wide shadow-xl flex items-center justify-center gap-1.5 flex-wrap border border-white/5"
              >
                {['Ini', 'Contoh', 'Teks', 'Subtitle'].map((word, i) => (
                  <span
                    key={i}
                    style={{
                      color:
                        i === activeWordIdx
                          ? currentPresetStyle.highlightColor
                          : currentPresetStyle.primaryColor,
                      transform: i === activeWordIdx ? 'scale(1.08)' : 'scale(1)',
                      transition: 'all 0.15s ease',
                    }}
                    className={i === activeWordIdx ? 'font-extrabold' : 'font-semibold opacity-90'}
                  >
                    {word}
                  </span>
                ))}
              </div>
            </div>

            {/* Drag Hint Watermark */}
            <div className="absolute top-3 inset-x-0 flex justify-center z-10 pointer-events-none">
              <span className="px-2.5 py-1 rounded-full bg-black/60 backdrop-blur-md text-[11px] font-medium text-amber-300 flex items-center gap-1 border border-amber-500/20">
                👇 Tarik teks di atas buat atur posisinya
              </span>
            </div>
          </div>
          {previewError && <p role="status" className="mt-3 text-xs text-amber-300">Pratinjau sumber tidak tersedia di browser. Tautan halaman video akan diunduh oleh server saat diproses.</p>}
          <label className="w-full mt-4 text-xs text-neutral-300">
            Posisi vertikal hook ({Math.round(hookConfig.positionOffsetY * 100)}%)
            <input type="range" min={12} max={82} value={Math.round(hookConfig.positionOffsetY * 100)} disabled={isSubmitting} onChange={(event) => onHookConfigChange({ ...hookConfig, positionOffsetY: Number(event.target.value) / 100 })} className="w-full accent-orange-400" />
          </label>
        </div>

        {/* Right Column: Controls & Configuration Panel */}
        <div className="md:col-span-7 flex flex-col gap-6">
          {/* Title Input */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-4 flex flex-col gap-1.5 shadow-sm">
            <label className="text-xs font-semibold text-neutral-400 uppercase tracking-wider">
              Judul Proyek / Video
            </label>
            <input
              aria-label="Judul proyek / video"
              disabled={isSubmitting}
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="Masukkan judul klip..."
              className="bg-[#0E1013] border border-neutral-700/70 focus:border-orange-500 rounded-lg px-3 py-2 text-sm text-white placeholder-neutral-500 outline-none transition-colors"
            />
            <span className="text-[11px] text-neutral-500 truncate">Berkas: {filename}</span>
          </div>

          {/* Campaign Brief Selector */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-4 flex flex-col gap-2 shadow-sm">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                <span>Campaign Creator Brief (Opsional)</span>
              </label>
              <span className="text-[10px] font-mono text-lime-400/90">Compliance</span>
            </div>
            <select
              disabled={isSubmitting}
              value={campaignBriefId}
              onChange={(e) => onCampaignBriefIdChange?.(e.target.value)}
              className="bg-[#0E1013] border border-neutral-700/70 focus:border-lime-400 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
            >
              <option value="">-- Tanpa Campaign Brief (Mode Reguler) --</option>
              {availableBriefs.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.campaignName} {b.brandName ? `(${b.brandName})` : ''} - {b.requiredNarratives?.length || 0} narasi
                </option>
              ))}
            </select>

            {(() => {
              const selectedBrief = availableBriefs.find((b) => b.id === campaignBriefId);
              if (!selectedBrief) return null;
              const hasConflicts = (selectedBrief.ambiguitiesOrConflicts || []).length > 0;
              const isConfirmed = Boolean(selectedBrief.isConfirmed);

              return (
                <div className="mt-2 pt-3 border-t border-neutral-800/80 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-neutral-200 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-lime-400" />
                      <span>{selectedBrief.campaignName}</span>
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-medium flex items-center gap-1 ${
                        isConfirmed
                          ? 'bg-lime-400/15 text-lime-400 border border-lime-400/30'
                          : 'bg-amber-400/15 text-amber-300 border border-amber-400/30'
                      }`}
                    >
                      {isConfirmed ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Terkonfirmasi</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3 h-3" />
                          <span>Perlu Ditinjau</span>
                        </>
                      )}
                    </span>
                  </div>

                  {/* Conflict alert */}
                  {hasConflicts && (
                    <div className="bg-amber-950/30 border border-amber-500/40 rounded-lg p-2.5 text-xs text-amber-200 space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-[11px]">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Peringatan Konflik / Ambiguitas Aturan:</span>
                      </div>
                      <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-200/90 pl-1">
                        {selectedBrief.ambiguitiesOrConflicts.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Brief Rules Overview */}
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="bg-neutral-900/80 rounded-lg p-2 border border-neutral-800/60">
                      <span className="text-neutral-400 block text-[10px] font-mono">DURASI TARGET</span>
                      <span className="text-neutral-100 font-medium">
                        {selectedBrief.minimumDurationSeconds ?? 0}s - {selectedBrief.maximumDurationSeconds ?? 'bebas'}s
                      </span>
                    </div>
                    <div className="bg-neutral-900/80 rounded-lg p-2 border border-neutral-800/60">
                      <span className="text-neutral-400 block text-[10px] font-mono">MENTION WAJIB</span>
                      <span className="text-neutral-100 font-medium truncate block">
                        {(selectedBrief.requiredMentions || []).length > 0
                          ? selectedBrief.requiredMentions.join(', ')
                          : '(Tidak ada)'}
                      </span>
                    </div>
                  </div>

                  {/* Mandatory Narratives */}
                  {(selectedBrief.requiredNarratives || []).length > 0 && (
                    <div className="bg-neutral-900/60 rounded-lg p-2.5 border border-neutral-800/50 space-y-1">
                      <span className="text-[10px] font-mono text-lime-400/90 block">
                        NARASI WAJIB YANG HARUS DIBAHAS VIDEO:
                      </span>
                      <ul className="space-y-1 text-[11px] text-neutral-300">
                        {selectedBrief.requiredNarratives.slice(0, 3).map((n) => (
                          <li key={n.id} className="flex items-start gap-1.5">
                            <span className="text-lime-400 text-xs leading-none">•</span>
                            <span className="flex-1">
                              {n.rule}
                              {n.quote && (
                                <span className="block text-[10px] text-neutral-500 italic">
                                  "{n.quote}"
                                </span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Don'ts Rules */}
                  {(selectedBrief.dontRules || []).length > 0 && (
                    <div className="bg-neutral-900/60 rounded-lg p-2.5 border border-red-950/40 space-y-1">
                      <span className="text-[10px] font-mono text-red-400 block">
                        LARANGAN (DON'TS):
                      </span>
                      <ul className="space-y-0.5 text-[11px] text-red-200/90">
                        {selectedBrief.dontRules.slice(0, 2).map((d) => (
                          <li key={d.id} className="flex items-start gap-1.5">
                            <span className="text-red-400 text-xs leading-none">✕</span>
                            <span>{d.rule}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Materi & Brief Clipper untuk AI */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-4 flex flex-col gap-2 shadow-sm">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                <span>Materi &amp; Brief Clipper untuk AI (Opsional)</span>
              </label>
              <span className="text-[10px] font-mono text-lime-400/90">Konteks AI</span>
            </div>
            <p className="text-[11px] text-neutral-400 leading-relaxed">
              Tulis catatan materi, outline, script, atau poin yang ingin di-highlight agar AI memprioritaskan klip sesuai materi.
            </p>
            <textarea
              aria-label="Materi dan brief clipper untuk AI"
              rows={2}
              disabled={isSubmitting}
              value={clipperNotes}
              onChange={(e) => onClipperNotesChange?.(e.target.value)}
              placeholder="Misal: Fokus pada materi strategi jualan online, highlight bagian tips hemat modal..."
              className="bg-[#0E1013] border border-neutral-700/70 focus:border-lime-400 rounded-lg px-3 py-2 text-xs text-white placeholder-neutral-500 outline-none transition-colors leading-relaxed font-sans"
            />
          </div>

          {/* AI Engine Status Badge */}
          <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-[#14161A] border border-neutral-800 text-xs shadow-sm">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${groqConfigured ? 'bg-lime-400 animate-pulse' : 'bg-neutral-500'}`} />
              <span className="text-neutral-300 font-medium">
                Engine Transkripsi: {groqConfigured ? '⚡ Groq Whisper-v3 (~300x Real-time)' : 'Local Whisper / Offline'}
              </span>
            </div>
            {!groqConfigured && (
              <span className="text-[11px] text-neutral-500 font-mono">
                BYOK Tersedia di Pengaturan
              </span>
            )}
          </div>

          {/* Primary Action Button */}
          <button
            type="button"
            onClick={onSubmit}
            disabled={isSubmitting}
            className="w-full h-12 sm:h-14 rounded-xl bg-lime-400 hover:bg-lime-300 text-neutral-950 text-sm sm:text-base font-bold shadow-lg shadow-lime-500/20 flex items-center justify-center gap-2 transition-all transform active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Sparkles className="w-5 h-5 fill-neutral-950 text-neutral-950" />
            <span>{isSubmitting ? 'Sedang Memproses...' : 'Buat Klip Sekali Klik (Proses AI)'}</span>
          </button>

          {errorMessage && <div role="alert" className="p-3 rounded-lg border border-red-800 bg-red-950/40 text-xs text-red-200">{errorMessage}</div>}
          {uploadControls}
          {isSubmitting && uploadProgress !== undefined && (
            <div className="w-full bg-[#14161A] border border-neutral-800 rounded-xl p-3 flex flex-col gap-2">
              <div className="flex justify-between text-xs text-neutral-300 font-medium">
                <span>Mengunggah berkas video...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div role="progressbar" aria-label="Unggahan video" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploadProgress} className="w-full h-2 bg-neutral-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-orange-500 transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <fieldset disabled={isSubmitting} className="min-w-0 flex flex-col gap-6">
          {/* Settings Section: Gaya Hook */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-5 flex flex-col gap-4 shadow-sm">
            <h2 className="text-sm font-bold text-neutral-200 flex items-center gap-2">
              <Type className="w-4 h-4 text-orange-400" />
              <span>Gaya Hook</span>
            </h2>

            {/* CapCut Hook Style Selector Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* CapCut Viral Pill Card */}
              <button
                type="button"
                onClick={() => onHookConfigChange({ ...hookConfig, style: 'capcut_pill' })}
                aria-pressed={hookConfig.style === 'capcut_pill' || hookConfig.style === '3-baris'}
                className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                  hookConfig.style === 'capcut_pill' || hookConfig.style === '3-baris'
                    ? 'border-lime-400 bg-lime-950/20 ring-1 ring-lime-400/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-neutral-200">CapCut Viral Pill</span>
                  {(hookConfig.style === 'capcut_pill' || hookConfig.style === '3-baris') && <Check className="w-4 h-4 text-lime-400" />}
                </div>
                <div className="h-14 flex flex-col items-center justify-center bg-black/60 rounded-lg p-1 gap-0.5">
                  <span className="text-[8px] bg-neutral-900 px-1.5 py-0.5 rounded-full text-white font-bold">ATAS</span>
                  <span
                    style={{ backgroundColor: hookConfig.primaryColorHex || '#A3E635', color: '#000' }}
                    className="text-[10px] font-black px-2 py-0.5 rounded font-mono"
                  >
                    NEON PILL
                  </span>
                </div>
              </button>

              {/* CapCut Box Card */}
              <button
                type="button"
                onClick={() => onHookConfigChange({ ...hookConfig, style: 'capcut_box' })}
                aria-pressed={hookConfig.style === 'capcut_box'}
                className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                  hookConfig.style === 'capcut_box'
                    ? 'border-lime-400 bg-lime-950/20 ring-1 ring-lime-400/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-neutral-200">Contrast Box</span>
                  {hookConfig.style === 'capcut_box' && <Check className="w-4 h-4 text-lime-400" />}
                </div>
                <div className="h-14 flex flex-col items-center justify-center bg-black/60 rounded-lg p-1 gap-0.5">
                  <span className="text-[8px] bg-black text-white px-2 py-0.5 rounded border border-neutral-700 font-bold">BLACK BOX</span>
                  <span
                    style={{ color: hookConfig.primaryColorHex || '#A3E635' }}
                    className="text-[10px] font-black bg-black px-2 py-0.5 rounded border border-neutral-700"
                  >
                    HIGHLIGHT
                  </span>
                </div>
              </button>

              {/* Default Quote Card */}
              <button
                type="button"
                onClick={() => onHookConfigChange({ ...hookConfig, style: 'default' })}
                aria-pressed={hookConfig.style === 'default'}
                className={`p-3 rounded-xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                  hookConfig.style === 'default'
                    ? 'border-lime-400 bg-lime-950/20 ring-1 ring-lime-400/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-neutral-200">TikTok Quote</span>
                  {hookConfig.style === 'default' && <Check className="w-4 h-4 text-lime-400" />}
                </div>
                <div className="h-14 flex items-center justify-center bg-black/60 rounded-lg p-2">
                  <span className="text-[10px] font-bold bg-neutral-900 border border-neutral-700 text-white px-2 py-1 rounded-lg shadow">
                    “ Quote Hook
                  </span>
                </div>
              </button>
            </div>

            {/* Hook Controls: Stepper Ukuran & Color Palette */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-neutral-800/80">
              {/* Ukuran Hook Stepper */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-neutral-400">Ukuran Hook</label>
                <div className="flex items-center bg-[#0E1013] border border-neutral-700/80 rounded-lg p-1 w-fit">
                  <button
                    type="button"
                    aria-label="Perkecil hook"
                    onClick={() =>
                      onHookConfigChange({
                        ...hookConfig,
                        scale: Math.max(0.6, Math.round((hookConfig.scale - 0.1) * 10) / 10),
                      })
                    }
                    className="w-8 h-8 rounded flex items-center justify-center hover:bg-neutral-800 text-neutral-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="px-3 text-sm font-semibold font-mono text-neutral-100">
                    {hookConfig.scale.toFixed(1)}x
                  </span>
                  <button
                    type="button"
                    aria-label="Perbesar hook"
                    onClick={() =>
                      onHookConfigChange({
                        ...hookConfig,
                        scale: Math.min(2.0, Math.round((hookConfig.scale + 0.1) * 10) / 10),
                      })
                    }
                    className="w-8 h-8 rounded flex items-center justify-center hover:bg-neutral-800 text-neutral-300 hover:text-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Warna Hook Utama */}
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-neutral-400">Warna Hook Utama</label>
                <div className="flex items-center gap-2.5">
                  {PRESET_HOOK_COLORS.map((c) => {
                    const isSelected =
                      (hookConfig.primaryColorHex || '#EF4444').toLowerCase() ===
                      c.hex.toLowerCase();
                    return (
                      <button
                        key={c.hex}
                        type="button"
                        title={c.name}
                        aria-label={`Warna hook ${c.name}`}
                        aria-pressed={isSelected}
                        onClick={() =>
                          onHookConfigChange({
                            ...hookConfig,
                            primaryColorHex: c.hex,
                          })
                        }
                        className={`w-7 h-7 rounded-full transition-transform cursor-pointer relative ${
                          isSelected ? 'scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#14161A]' : 'opacity-85 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: c.hex }}
                      />
                    );
                  })}
                  <input
                    aria-label="Warna hook kustom"
                    type="color"
                    value={hookConfig.primaryColorHex || '#EF4444'}
                    onChange={(e) =>
                      onHookConfigChange({
                        ...hookConfig,
                        primaryColorHex: e.target.value,
                      })
                    }
                    className="w-7 h-7 rounded-full bg-transparent cursor-pointer border-none outline-none"
                    title="Pilih warna custom"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Settings Section: Rasio Aspek & Layout */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-5 flex flex-col gap-4 shadow-sm">
            <h2 className="text-sm font-bold text-neutral-200 flex items-center gap-2">
              <Layers className="w-4 h-4 text-orange-400" />
              <span>Rasio Aspek & Layout Video</span>
            </h2>

            <div className="grid grid-cols-2 gap-3">
              {/* Smart Speaker Track Layout */}
              <button
                type="button"
                aria-pressed={cropMode === 'smart_speaker_track'}
                onClick={() => {
                  onCropModeChange('smart_speaker_track');
                  onAspectRatioChange('9:16');
                }}
                className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                  cropMode === 'smart_speaker_track'
                    ? 'border-lime-400 bg-lime-950/25 ring-1 ring-lime-400/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-neutral-200 flex items-center gap-1">
                    <span>Pelacak Wajah (AI)</span>
                    <span className="text-[9px] px-1 py-0.2 rounded bg-lime-400/20 text-lime-400 font-mono">Baru</span>
                  </div>
                  <div className="text-[11px] text-neutral-400">Ikuti posisi pembicara aktif</div>
                </div>
                {cropMode === 'smart_speaker_track' && <Check className="w-4 h-4 text-lime-400" />}
              </button>

              {/* Background Blur Layout */}
              <button
                type="button"
                aria-pressed={cropMode === 'blur_background'}
                onClick={() => {
                  onCropModeChange('blur_background');
                  onAspectRatioChange('9:16');
                }}
                className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                  cropMode === 'blur_background'
                    ? 'border-orange-500 bg-orange-950/20 ring-1 ring-orange-500/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-neutral-200">Background Blur</div>
                  <div className="text-[11px] text-neutral-400">Latar belakang blur sinematik</div>
                </div>
                {cropMode === 'blur_background' && <Check className="w-4 h-4 text-orange-400" />}
              </button>

              {/* Center Crop Layout */}
              <button
                type="button"
                aria-pressed={cropMode === 'center_crop'}
                onClick={() => {
                  onCropModeChange('center_crop');
                  onAspectRatioChange('9:16');
                }}
                className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                  cropMode === 'center_crop'
                    ? 'border-orange-500 bg-orange-950/20 ring-1 ring-orange-500/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-neutral-200">Center Crop</div>
                  <div className="text-[11px] text-neutral-400">Potong fokus tengah langsung</div>
                </div>
                {cropMode === 'center_crop' && <Check className="w-4 h-4 text-orange-400" />}
              </button>

              {/* Normal Fit Layout */}
              <button
                type="button"
                aria-pressed={cropMode === 'fit_bars'}
                onClick={() => {
                  onCropModeChange('fit_bars');
                  onAspectRatioChange('9:16');
                }}
                className={`p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                  cropMode === 'fit_bars'
                    ? 'border-orange-500 bg-orange-950/20 ring-1 ring-orange-500/50'
                    : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                }`}
              >
                <div>
                  <div className="text-xs font-bold text-neutral-200">Normal (Fit)</div>
                  <div className="text-[11px] text-neutral-400">Fit dengan bar hitam</div>
                </div>
                {cropMode === 'fit_bars' && <Check className="w-4 h-4 text-orange-400" />}
              </button>
            </div>

            <label className="text-xs text-neutral-300">Rasio video
              <select value={targetAspectRatio} onChange={(event) => onAspectRatioChange(event.target.value as AspectRatio)} className="w-full mt-2 bg-neutral-950 border border-neutral-700 rounded p-2">
                <option value="9:16">9:16 Vertikal</option>
                <option value="1:1">1:1 Persegi</option>
                <option value="16:9">16:9 Landscape</option>
                <option value="original">Rasio asli</option>
              </select>
            </label>
            {/* Target Duration Range */}
            <div className="pt-2 border-t border-neutral-800/80 flex flex-col gap-2">
              <label className="text-xs font-medium text-neutral-400">Target Durasi Klip</label>
              <div className="grid grid-cols-3 gap-2">
                {(['15-30', '30-60', '60-90'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => onTargetDurationRangeChange(r)}
                    aria-pressed={targetDurationRange === r}
                    className={`py-2 px-3 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                      targetDurationRange === r
                        ? 'border-orange-500 bg-orange-950/25 text-orange-300'
                        : 'border-neutral-800 bg-[#1A1D22] text-neutral-300 hover:border-neutral-700'
                    }`}
                  >
                    {r} Detik
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Settings Section: Gaya Subtitle (9 Presets) */}
          <div className="bg-[#14161A] border border-neutral-800/80 rounded-xl p-5 flex flex-col gap-3 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-200 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-orange-400" />
                <span>Gaya Subtitle (9 Style Pro)</span>
              </h2>
              <span className="text-[11px] text-orange-400 font-medium">Animasi Karaoke Aktif</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
              {(Object.keys(PRESET_SUBTITLE_LABELS) as SubtitlePresetId[]).map((presetKey) => {
                const info = PRESET_SUBTITLE_LABELS[presetKey];
                const isSelected = subtitlePreset === presetKey;
                const styleDef = SUBTITLE_PRESETS[presetKey];

                return (
                  <button
                    key={presetKey}
                    type="button"
                    onClick={() => onSubtitlePresetChange(presetKey)}
                    aria-pressed={isSelected}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between gap-1.5 transition-all cursor-pointer ${
                      isSelected
                        ? 'border-orange-500 bg-orange-950/20 ring-1 ring-orange-500/50'
                        : 'border-neutral-800 bg-[#1A1D22] hover:border-neutral-700'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-neutral-200 truncate">{info.label}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-orange-400 shrink-0" />}
                    </div>
                    <div
                      style={{ backgroundColor: styleDef?.bgColor || 'rgba(0,0,0,0.8)' }}
                      className="px-2 py-1 rounded text-center text-[11px] font-bold truncate"
                    >
                      <span style={{ color: styleDef?.highlightColor || '#FACC15' }}>Contoh </span>
                      <span style={{ color: styleDef?.primaryColor || '#FFFFFF' }}>Teks</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
          </fieldset>
        </div>
      </div>
    </div>
  );
};
