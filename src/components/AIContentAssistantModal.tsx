import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  X,
  Check,
  RefreshCw,
  Instagram,
  Youtube,
  Clock,
  Tag,
  MessageSquare,
  Image as ImageIcon,
  Send,
  AlertCircle,
  HelpCircle,
} from 'lucide-react';
import {
  ClipCandidate,
  ContentStyle,
  CreativeAngle,
  SocialContentMetadata,
  SocialPlatform,
} from '../types';
import { api } from '../services/api';
import { Modal } from './Modal';
import { fromWibInput, tomorrowEveningWib } from '../utils/schedule';

interface AIContentAssistantModalProps {
  clip: ClipCandidate;
  transcriptText: string;
  isOpen: boolean;
  onClose: () => void;
  onApproveAndEnqueue: (
    metadata: SocialContentMetadata,
    targetPlatforms: SocialPlatform[],
    publishNow: boolean,
    scheduledAt?: string
  ) => Promise<void>;
}

export const AIContentAssistantModal: React.FC<AIContentAssistantModalProps> = ({
  clip,
  transcriptText,
  isOpen,
  onClose,
  onApproveAndEnqueue,
}) => {
  const [style, setStyle] = useState<ContentStyle>('engaging');
  const [creativeAngle, setCreativeAngle] = useState<CreativeAngle>('curiosity_hook');
  const [customInstructions, setCustomInstructions] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [metadata, setMetadata] = useState<SocialContentMetadata | null>(null);
  const [activeTab, setActiveTab] = useState<'instagram' | 'tiktok' | 'youtube'>('instagram');
  const [selectedPlatforms, setSelectedPlatforms] = useState<Record<SocialPlatform, boolean>>({
    instagram: true,
    tiktok: true,
    youtube: true,
  });
  const [approved, setApproved] = useState<boolean>(false);
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledDateTime, setScheduledDateTime] = useState<string>('');
  const [newTagInput, setNewTagInput] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const requestId = React.useRef(0);

  // Generate initial content on open
  useEffect(() => {
    if (isOpen) {
      loadContent(style, creativeAngle);
      // Set default schedule time to tomorrow 19:00 WIB
      setScheduledDateTime(tomorrowEveningWib());
      setApproved(false);
      setErrorMsg('');
    }
  }, [isOpen, clip.id]);

  const loadContent = async (targetStyle: ContentStyle, targetAngle?: CreativeAngle) => {
    const currentRequest = ++requestId.current;
    setLoading(true);
    setErrorMsg('');
    try {
      const result = await api.generateSocialContent({
        transcriptText: transcriptText || clip.keyQuote || clip.titleId,
        style: targetStyle,
        creativeAngle: targetAngle || creativeAngle,
        customInstructions: customInstructions.trim() || undefined,
        durationSec: clip.duration,
        clipTitle: clip.titleId,
      });
      if (currentRequest === requestId.current) setMetadata(result);
    } catch (err: any) {
      if (currentRequest === requestId.current) setErrorMsg(err.message || 'Gagal menghasilkan konten AI.');
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  };

  const handleStyleChange = (newStyle: ContentStyle) => {
    setStyle(newStyle);
    loadContent(newStyle, creativeAngle);
  };

  const handleAngleChange = (newAngle: CreativeAngle) => {
    setCreativeAngle(newAngle);
    loadContent(style, newAngle);
  };

  const handleTitleSelect = (title: string) => {
    if (!metadata) return;
    setMetadata({
      ...metadata,
      selectedTitle: title,
      youtubeTitle: `${title.slice(0, 85)} #Shorts`,
    });
  };

  const handleAddHashtag = () => {
    if (!metadata || !newTagInput.trim()) return;
    let clean = newTagInput.trim().toLowerCase();
    if (!clean.startsWith('#')) clean = `#${clean}`;
    if (!metadata.hashtags.includes(clean)) {
      setMetadata({
        ...metadata,
        hashtags: [...metadata.hashtags, clean],
      });
    }
    setNewTagInput('');
  };

  const handleRemoveHashtag = (tagToRemove: string) => {
    if (!metadata) return;
    setMetadata({
      ...metadata,
      hashtags: metadata.hashtags.filter((t) => t !== tagToRemove),
    });
  };

  const handleTogglePlatform = (p: SocialPlatform) => {
    setSelectedPlatforms((prev) => ({
      ...prev,
      [p]: !prev[p],
    }));
  };

  const handleFinalSubmit = async () => {
    if (!metadata) return;
    const targets = (Object.keys(selectedPlatforms) as SocialPlatform[]).filter(
      (p) => selectedPlatforms[p]
    );

    if (targets.length === 0) {
      setErrorMsg('Pilih minimal satu platform tujuan publikasi.');
      return;
    }

    if (!approved) {
      setErrorMsg('Harap centang persetujuan review metadata sebelum mengirim ke antrean.');
      return;
    }

    if (metadata.instagramCaption.length > 2200 || metadata.tiktokCaption.length > 2200 || metadata.youtubeTitle.length > 100 || metadata.youtubeDescription.length > 5000) {
      setErrorMsg('Periksa batas karakter metadata sebelum mengirim ke antrean.');
      return;
    }

    const scheduledIso = scheduleMode === 'schedule' ? fromWibInput(scheduledDateTime) : undefined;
    if (scheduleMode === 'schedule' && !scheduledIso) {
      setErrorMsg('Masukkan jadwal WIB yang valid.');
      return;
    }

    const finalMeta: SocialContentMetadata = {
      ...metadata,
      approvedByUser: true,
    };

    try {
      await onApproveAndEnqueue(finalMeta, targets, scheduleMode === 'now', scheduledIso);
      onClose();
    } catch {
      // Parent callback owns the visible error message.
    }
  };

  if (!isOpen) return null;

  return (
    <Modal label="AI Social Content Studio" onClose={onClose} busy={loading} className="max-w-4xl bg-neutral-900 border border-neutral-800 rounded-xl shadow-2xl overflow-hidden p-0">
      <div className="relative w-full flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-800 bg-neutral-950">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-lime-400/10 border border-lime-400/20 rounded-lg text-lime-400">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-neutral-100 flex items-center gap-2">
                <span>AI Social Content Studio</span>
                <span className="text-xs px-2 py-0.5 rounded bg-lime-400/20 text-lime-400 font-semibold uppercase tracking-wider">
                  Multi-Platform
                </span>
              </h3>
              <p className="text-xs text-neutral-400">
                Klip: <span className="text-neutral-200 font-medium">"{clip.titleId}"</span> ({clip.duration.toFixed(1)} detik)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup AI Social Content Studio"
            disabled={loading}
            className="p-1.5 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Creative Angle Selector */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                <span>1. Sudut Pandang Copywriting (Anti-Parroting):</span>
              </label>
              <button
                type="button"
                onClick={() => loadContent(style, creativeAngle)}
                disabled={loading}
                className="flex items-center gap-1.5 text-xs text-lime-400 hover:text-lime-300 font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Buat Ulang (Regenerate)</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { id: 'curiosity_hook', icon: '💡', label: 'Rasa Ingin Tahu', desc: 'Curiosity gap & mitos' },
                { id: 'relatable_story', icon: '📖', label: 'Cerita & Empati', desc: 'Masalah nyata audiens' },
                { id: 'actionable_checklist', icon: '⚡', label: 'Rangkuman Aksi', desc: '3 langkah takeaways' },
                { id: 'debate_starter', icon: '🔥', label: 'Diskusi & Debat', desc: 'Pancing komentar ramai' },
              ].map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => handleAngleChange(a.id as CreativeAngle)}
                  disabled={loading}
                  className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    creativeAngle === a.id
                      ? 'bg-lime-400/10 border-lime-400 text-lime-400'
                      : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200'
                  }`}
                >
                  <p className="text-xs font-bold leading-tight flex items-center gap-1">
                    <span>{a.icon}</span>
                    <span>{a.label}</span>
                  </p>
                  <p className="text-[10px] text-neutral-400 mt-0.5">{a.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {/* Style Selector Tabs */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
                2. Pilih Persona & Gaya Bahasa:
              </label>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { id: 'engaging', label: 'Viral & Hook Kuat', desc: 'Memicu interaksi & klik' },
                { id: 'casual', label: 'Santai & Akrab', desc: 'Gaya gaul sehari-hari' },
                { id: 'educational', label: 'Edukasi & Teratur', desc: 'Transfer poin ilmu' },
                { id: 'professional', label: 'Profesional & Bisnis', desc: 'Lugas & kredibel' },
              ].map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleStyleChange(s.id as ContentStyle)}
                  disabled={loading}
                  className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                    style === s.id
                      ? 'bg-lime-400/10 border-lime-400 text-lime-400'
                      : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:border-neutral-700 hover:text-neutral-200'
                  }`}
                >
                  <p className="text-xs font-bold leading-tight">{s.label}</p>
                  <p className="text-[10px] text-neutral-400 mt-0.5">{s.desc}</p>
                </button>
              ))}
            </div>
          </div>

          {loading ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 text-neutral-400">
              <div className="w-8 h-8 border-2 border-lime-400 border-t-transparent rounded-full animate-spin" />
              <p className="text-sm font-medium animate-pulse">
                Menganalisis transkrip klip & meracik copywriting media sosial terbaik...
              </p>
            </div>
          ) : metadata ? (
            <>
              {/* 3 Title Options */}
              <div>
                <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider mb-2 block">
                  2. Pilih Opsi Judul Terbaik (atau ketik langsung):
                </label>
                <div className="space-y-2">
                  {metadata.titles.map((t, idx) => {
                    const isSelected = metadata.selectedTitle === t;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleTitleSelect(t)}
                        className={`w-full p-3 rounded-lg border text-left flex items-center justify-between gap-3 transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-lime-400/10 border-lime-400 text-neutral-100 ring-1 ring-lime-400/50'
                            : 'bg-neutral-950 border-neutral-800 text-neutral-300 hover:border-neutral-700'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 h-5 rounded-full bg-neutral-800 text-neutral-300 text-[10px] flex items-center justify-center font-bold">
                            {idx + 1}
                          </span>
                          <span className="text-sm font-semibold">{t}</span>
                        </div>
                        {isSelected && <Check className="w-4 h-4 text-lime-400 shrink-0" />}
                      </button>
                    );
                  })}
                  <input
                    type="text"
                    value={metadata.selectedTitle}
                    onChange={(e) => handleTitleSelect(e.target.value)}
                    placeholder="Atau sunting judul kustom Anda sendiri di sini..."
                    className="w-full mt-1.5 px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                  />
                </div>
              </div>

              {/* Platform-Specific Preview & Editor Tabs */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-semibold text-neutral-300 uppercase tracking-wider">
                    3. Pratinjau & Sunting Per Platform:
                  </label>
                  <span className="text-[11px] text-neutral-400">
                    Karakter tervalidasi sesuai kebijakan masing-masing platform
                  </span>
                </div>

                <div className="border border-neutral-800 rounded-xl bg-neutral-950 overflow-hidden">
                  <div className="flex border-b border-neutral-800 bg-neutral-900/50">
                    <button
                      type="button"
                      onClick={() => setActiveTab('instagram')}
                      className={`flex-1 py-2.5 px-4 text-xs font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                        activeTab === 'instagram'
                          ? 'border-pink-500 text-pink-400 bg-pink-500/5'
                          : 'border-transparent text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      <Instagram className="w-4 h-4" />
                      <span>Instagram Reels</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('tiktok')}
                      className={`flex-1 py-2.5 px-4 text-xs font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                        activeTab === 'tiktok'
                          ? 'border-cyan-400 text-cyan-400 bg-cyan-400/5'
                          : 'border-transparent text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      <span className="font-mono text-sm leading-none">♪</span>
                      <span>TikTok Video</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('youtube')}
                      className={`flex-1 py-2.5 px-4 text-xs font-bold flex items-center justify-center gap-2 border-b-2 transition-colors cursor-pointer ${
                        activeTab === 'youtube'
                          ? 'border-red-500 text-red-400 bg-red-500/5'
                          : 'border-transparent text-neutral-400 hover:text-neutral-200'
                      }`}
                    >
                      <Youtube className="w-4 h-4" />
                      <span>YouTube Shorts</span>
                    </button>
                  </div>

                  <div className="p-4">
                    {activeTab === 'instagram' && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-xs text-neutral-400">
                          <span>Caption Instagram Reels (Maksimal 2.200 karakter)</span>
                          <span
                            className={
                              metadata.instagramCaption.length > 2200
                                ? 'text-red-400 font-bold'
                                : 'text-neutral-400'
                            }
                          >
                            {metadata.instagramCaption.length} / 2.200
                          </span>
                        </div>
                        <textarea
                          rows={7}
                          value={metadata.instagramCaption}
                          onChange={(e) =>
                            setMetadata({ ...metadata, instagramCaption: e.target.value })
                          }
                          className="w-full p-3 bg-neutral-900 border border-neutral-800 rounded-lg text-xs text-neutral-200 font-sans focus:outline-none focus:border-pink-500"
                        />
                      </div>
                    )}

                    {activeTab === 'tiktok' && (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between text-xs text-neutral-400">
                          <span>Caption & Judul TikTok (Maksimal 2.200 karakter)</span>
                          <span
                            className={
                              metadata.tiktokCaption.length > 2200
                                ? 'text-red-400 font-bold'
                                : 'text-neutral-400'
                            }
                          >
                            {metadata.tiktokCaption.length} / 2.200
                          </span>
                        </div>
                        <textarea
                          rows={6}
                          value={metadata.tiktokCaption}
                          onChange={(e) =>
                            setMetadata({ ...metadata, tiktokCaption: e.target.value })
                          }
                          className="w-full p-3 bg-neutral-900 border border-neutral-800 rounded-lg text-xs text-neutral-200 font-sans focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                    )}

                    {activeTab === 'youtube' && (
                      <div className="space-y-3">
                        <div>
                          <div className="flex items-center justify-between text-xs text-neutral-400 mb-1">
                            <span>Judul YouTube Shorts (Maksimal 100 karakter)</span>
                            <span
                              className={
                                metadata.youtubeTitle.length > 100
                                  ? 'text-red-400 font-bold'
                                  : 'text-neutral-400'
                              }
                            >
                              {metadata.youtubeTitle.length} / 100
                            </span>
                          </div>
                          <input
                            type="text"
                            value={metadata.youtubeTitle}
                            onChange={(e) =>
                              setMetadata({ ...metadata, youtubeTitle: e.target.value })
                            }
                            className="w-full px-3 py-2 bg-neutral-900 border border-neutral-800 rounded-lg text-xs text-neutral-100 focus:outline-none focus:border-red-500"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-xs text-neutral-400 mb-1">
                            <span>Deskripsi YouTube (Maksimal 5.000 karakter)</span>
                            <span>{metadata.youtubeDescription.length} / 5.000</span>
                          </div>
                          <textarea
                            rows={6}
                            value={metadata.youtubeDescription}
                            onChange={(e) =>
                              setMetadata({ ...metadata, youtubeDescription: e.target.value })
                            }
                            className="w-full p-3 bg-neutral-900 border border-neutral-800 rounded-lg text-xs text-neutral-200 font-sans focus:outline-none focus:border-red-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Cover Text, Timestamp & Call To Action */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 bg-neutral-950 border border-neutral-800 rounded-xl space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-neutral-200">
                    <ImageIcon className="w-4 h-4 text-lime-400" />
                    <span>Rekomendasi Teks & Waktu Cover</span>
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">Teks Cover (3-5 Kata)</label>
                    <input
                      type="text"
                      value={metadata.coverText}
                      onChange={(e) =>
                        setMetadata({ ...metadata, coverText: e.target.value.toUpperCase() })
                      }
                      className="w-full mt-1 px-3 py-1.5 bg-neutral-900 border border-neutral-800 rounded text-xs text-lime-400 font-bold tracking-wider focus:outline-none focus:border-lime-400"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">
                      Detik Frame Cover: <span className="text-white font-mono">{metadata.coverTimestamp}s</span>
                    </label>
                    <input
                      type="range"
                      min={0.5}
                      max={Math.min(clip.duration, 15)}
                      step={0.1}
                      value={metadata.coverTimestamp}
                      onChange={(e) =>
                        setMetadata({
                          ...metadata,
                          coverTimestamp: Number(parseFloat(e.target.value).toFixed(1)),
                        })
                      }
                      className="w-full mt-1 accent-lime-400 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="p-4 bg-neutral-950 border border-neutral-800 rounded-xl space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-neutral-200">
                    <MessageSquare className="w-4 h-4 text-lime-400" />
                    <span>Call To Action (CTA) & Tagar</span>
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">Kalimat Ajakan (CTA)</label>
                    <input
                      type="text"
                      value={metadata.callToAction}
                      onChange={(e) =>
                        setMetadata({ ...metadata, callToAction: e.target.value })
                      }
                      className="w-full mt-1 px-3 py-1.5 bg-neutral-900 border border-neutral-800 rounded text-xs text-neutral-200 focus:outline-none focus:border-lime-400"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-neutral-400">
                      Daftar Tagar ({metadata.hashtags.length})
                    </label>
                    <div className="flex flex-wrap gap-1.5 mt-1.5 max-h-20 overflow-y-auto p-1 bg-neutral-900 rounded border border-neutral-800">
                      {metadata.hashtags.map((h, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 bg-neutral-800 text-neutral-300 rounded"
                        >
                          <span>{h}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveHashtag(h)}
                            className="hover:text-red-400 cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2 mt-2">
                      <input
                        aria-label="Tagar baru"
                        value={newTagInput}
                        onChange={(event) => setNewTagInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            handleAddHashtag();
                          }
                        }}
                        placeholder="#tagar"
                        className="min-w-0 flex-1 px-2.5 py-1.5 bg-neutral-900 border border-neutral-800 rounded text-xs"
                      />
                      <button type="button" onClick={handleAddHashtag} className="px-2.5 py-1.5 text-xs bg-neutral-800 rounded">Tambah</button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Destination Platforms & Scheduling */}
              <div className="p-4 bg-neutral-950 border border-neutral-800 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-neutral-200">
                    4. Pilih Platform Tujuan & Waktu Publikasi:
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedPlatforms.instagram}
                      onChange={() => handleTogglePlatform('instagram')}
                      className="accent-pink-500 rounded"
                    />
                    <Instagram className="w-4 h-4 text-pink-400" />
                    <span>Instagram Reels</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedPlatforms.tiktok}
                      onChange={() => handleTogglePlatform('tiktok')}
                      className="accent-cyan-400 rounded"
                    />
                    <span className="font-mono text-sm leading-none text-cyan-400">♪</span>
                    <span>TikTok</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedPlatforms.youtube}
                      onChange={() => handleTogglePlatform('youtube')}
                      className="accent-red-500 rounded"
                    />
                    <Youtube className="w-4 h-4 text-red-500" />
                    <span>YouTube Shorts</span>
                  </label>
                </div>

                <div className="pt-2 border-t border-neutral-800/80 flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      id="opt-now"
                      name="scheduleMode"
                      checked={scheduleMode === 'now'}
                      onChange={() => setScheduleMode('now')}
                      className="accent-lime-400 cursor-pointer"
                    />
                    <label htmlFor="opt-now" className="text-xs text-neutral-300 cursor-pointer">
                      Terbitkan Sekarang (Publish Now)
                    </label>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="radio"
                      id="opt-sched"
                      name="scheduleMode"
                      checked={scheduleMode === 'schedule'}
                      onChange={() => setScheduleMode('schedule')}
                      className="accent-lime-400 cursor-pointer"
                    />
                    <label htmlFor="opt-sched" className="text-xs text-neutral-300 cursor-pointer">
                      Jadwalkan Waktu (Asia/Jakarta, WIB)
                    </label>
                  </div>
                  {scheduleMode === 'schedule' && (
                    <input
                      type="datetime-local"
                      value={scheduledDateTime}
                      onChange={(e) => setScheduledDateTime(e.target.value)}
                      className="px-2.5 py-1 text-xs bg-neutral-900 border border-neutral-700 rounded text-neutral-200 focus:outline-none focus:border-lime-400"
                    />
                  )}
                </div>
              </div>

              {/* Approval Checkbox (Safety requirement) */}
              <div className="p-3.5 bg-neutral-950/80 border border-neutral-800 rounded-lg flex items-start gap-3">
                <input
                  type="checkbox"
                  id="chk-approve"
                  checked={approved}
                  onChange={(e) => setApproved(e.target.checked)}
                  className="mt-0.5 accent-lime-400 cursor-pointer w-4 h-4 rounded"
                />
                <label htmlFor="chk-approve" className="text-xs text-neutral-300 cursor-pointer">
                  <span className="font-semibold text-white">Konfirmasi Persetujuan Kreator:</span>{' '}
                  Saya telah meninjau dan menyetujui seluruh judul, caption, tagar, dan rekomendasi
                  cover sebelum klip ini dikirim ke antrean publikasi studio.
                </label>
              </div>

              {errorMsg && (
                <div className="p-3 bg-red-950/40 border border-red-800/60 rounded-lg text-xs text-red-300 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-neutral-950 border-t border-neutral-800 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-neutral-400 hover:text-white transition-colors cursor-pointer"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={handleFinalSubmit}
            disabled={loading || !metadata || !approved}
            className="flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shadow-md"
          >
            <Send className="w-4 h-4" />
            <span>
              {scheduleMode === 'now'
                ? 'Setujui & Publikasikan Sekarang'
                : 'Setujui & Masukkan ke Jadwal Publikasi'}
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );
};
