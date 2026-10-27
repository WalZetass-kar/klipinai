import React, { useEffect, useState } from 'react';
import {
  Scissors,
  Type,
  FileText,
  Sparkles,
  RefreshCw,
  Download,
  Check,
  AlertCircle,
  Layers,
  Music,
  Volume2,
  Share2,
  Copy,
  CheckCheck,
  Video,
  Radio,
  Flame,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ExternalLink,
  ArrowRight,
  Bot,
} from 'lucide-react';
import {
  AiHookOption,
  AspectRatio,
  AudioMixConfig,
  BgMusicTrack,
  BRollConfig,
  ClipCandidate,
  CreativeAngle,
  CropMode,
  HookConfig,
  HookStyleType,
  PageRoute,
  Project,
  SocialContentMetadata,
  SocialPlatform,
  SubtitlePresetId,
  SubtitleStyle,
  TranscriptSegment,
  WatermarkConfig,
  CampaignBrief,
  ClipComplianceReport,
  OrchestratorPlan,
  OrchestratorAction,
} from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';
import { VideoPreviewPlayer } from '../components/VideoPreviewPlayer';
import { AIContentAssistantModal } from '../components/AIContentAssistantModal';
import { api } from '../services/api';
import { useNavigationGuard } from '../hooks/useNavigationGuard';

interface WorkspacePageProps {
  project: Project;
  onUpdateClip: (
    projectId: string,
    clipId: string,
    updates: Partial<ClipCandidate> & { transcript?: TranscriptSegment[]; activeClipId?: string }
  ) => Promise<void>;
  onRerenderClip: (projectId: string, clipId: string) => Promise<void>;
  onRenderAllClips?: (projectId: string) => Promise<void>;
  onGenerateTitles: (transcriptText: string) => Promise<{
    titles: string[];
    source: 'gemini' | 'rule-based';
  }>;
  /** Runs a server mutation that returns the updated project and stores it in app state. */
  onProjectMutation: (work: () => Promise<Project>) => Promise<Project>;
  onNavigate: (route: PageRoute) => void;
}

const selectedClipStorageKey = (projectId: string) => `klipin.selectedClip.${projectId}`;

/**
 * The hook a clip renders with. Mirrors the server: clip.hookConfig, else (AI highlight only)
 * project.hookConfig. With neither, the hook is OFF, which is also what the renderer does.
 */
function initialHookConfigFor(clip: ClipCandidate | undefined, project: Project): HookConfig {
  const configured = clip?.hookConfig || (project.splitMode !== 'auto_split' ? project.hookConfig : undefined);
  if (configured) return configured;
  return {
    enabled: false,
    style: 'capcut_pill',
    scale: 1.0,
    primaryColorHex: '#A3E635',
    positionOffsetY: 0.32,
    customText: {
      line1: clip?.hook3Lines?.line1 ?? '',
      line2: clip?.hook3Lines?.line2 ?? clip?.titleId ?? '',
      line3: clip?.hook3Lines?.line3 ?? '',
      default: clip?.hookDefault ?? clip?.titleId ?? '',
    },
  };
}

export const WorkspacePage: React.FC<WorkspacePageProps> = ({
  project,
  onUpdateClip,
  onRerenderClip,
  onRenderAllClips,
  onGenerateTitles,
  onProjectMutation,
  onNavigate,
}) => {
  const [isBatchRendering, setIsBatchRendering] = useState(false);
  const [selectedClipId, setSelectedClipIdState] = useState<string>(() => {
    try {
      const stored = localStorage.getItem(selectedClipStorageKey(project.id));
      if (stored && project.clips.some((c) => c.id === stored)) return stored;
    } catch {}
    return project.activeClipId || project.clips[0]?.id || '';
  });
  const setSelectedClipId = (id: string) => {
    setSelectedClipIdState(id);
    try {
      localStorage.setItem(selectedClipStorageKey(project.id), id);
    } catch {}
  };
  // Candidates were regenerated (IDs are content-derived): never keep pointing at a vanished clip.
  useEffect(() => {
    if (project.clips.length > 0 && !project.clips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(
        project.clips.some((c) => c.id === project.activeClipId) ? project.activeClipId! : project.clips[0].id
      );
    }
  }, [project.clips, project.activeClipId, selectedClipId]);
  const [activeTab, setActiveTab] = useState<
    'ai_orchestrator' | 'moments' | 'trim' | 'subtitles' | 'audio_broll' | 'social_copy' | 'campaign_compliance' | 'transcript'
  >('ai_orchestrator');

  // AI Orchestrator State
  const [orchestratorPrompt, setOrchestratorPrompt] = useState('');
  const [isPlanning, setIsPlanning] = useState(false);
  const [isExecutingPlan, setIsExecutingPlan] = useState(false);
  const [orchestratorPlan, setOrchestratorPlan] = useState<OrchestratorPlan | null>(null);
  const [selectedActionIds, setSelectedActionIds] = useState<string[]>([]);
  const [orchestratorError, setOrchestratorError] = useState<string | null>(null);
  const [orchestratorSuccessMsg, setOrchestratorSuccessMsg] = useState<string | null>(null);

  // Campaign Brief & Compliance State
  const [availableBriefs, setAvailableBriefs] = useState<CampaignBrief[]>([]);
  const [activeBrief, setActiveBrief] = useState<CampaignBrief | null>(null);
  const [isEvaluatingCompliance, setIsEvaluatingCompliance] = useState(false);
  const [campaignCaptions, setCampaignCaptions] = useState<any | null>(null);
  const [isGeneratingCampaignCaption, setIsGeneratingCampaignCaption] = useState(false);
  const [campaignCaptionPlatform, setCampaignCaptionPlatform] = useState<
    'tiktok' | 'instagram' | 'youtube' | 'threads'
  >('tiktok');
  const [copiedCampaignCaption, setCopiedCampaignCaption] = useState(false);

  useEffect(() => {
    api
      .getCampaignBriefs()
      .then((list) => {
        setAvailableBriefs(list);
        if (project.campaignBriefId) {
          const found = list.find((b) => b.id === project.campaignBriefId);
          if (found) setActiveBrief(found);
        }
      })
      .catch(() => {});
  }, [project.campaignBriefId]);

  const activeClip =
    project.clips.find((c) => c.id === selectedClipId) || project.clips[0];

  const [currentTime, setCurrentTime] = useState<number>(activeClip?.startTime || 0);
  const [titleInput, setTitleInput] = useState<string>(activeClip?.titleId || '');
  const [startTimeInput, setStartTimeInput] = useState<number>(activeClip?.startTime || 0);
  const [endTimeInput, setEndTimeInput] = useState<number>(activeClip?.endTime || 30);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(activeClip?.aspectRatio || '9:16');
  const [cropMode, setCropMode] = useState<CropMode>(activeClip?.cropMode || project.cropMode || 'blur_background');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(
    activeClip?.subtitleStyle || SUBTITLE_PRESETS.electric_lime
  );
  const [watermark, setWatermark] = useState<WatermarkConfig>(
    activeClip?.watermark || project.watermark || { enabled: false, text: '', position: 'bottom-right', opacity: 0.8 }
  );
  const [hookConfig, setHookConfig] = useState<HookConfig>(() => initialHookConfigFor(activeClip, project));
  const [audioMix, setAudioMix] = useState<AudioMixConfig>(
    activeClip?.audioMix || project.audioMix || { bgMusic: 'none', bgMusicVolume: 0.25, audioDucking: true, soundFx: false }
  );
  const [brollConfig, setBrollConfig] = useState<BRollConfig>(
    activeClip?.brollConfig || project.brollConfig || { enabled: false, frequency: 'medium' }
  );
  const [socialPlatform, setSocialPlatform] = useState<'tiktok' | 'reels' | 'shorts'>('tiktok');
  const [creativeAngle, setCreativeAngle] = useState<CreativeAngle>('curiosity_hook');
  const [customInstructions, setCustomInstructions] = useState<string>('');
  const [aiGeneratedMetadata, setAiGeneratedMetadata] = useState<SocialContentMetadata | null>(null);
  const [isGeneratingCopy, setIsGeneratingCopy] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localTranscript, setLocalTranscript] = useState<TranscriptSegment[]>(
    project.transcript || []
  );

  const [suggestedTitles, setSuggestedTitles] = useState<string[]>([]);
  const [titleSource, setTitleSource] = useState<string | null>(null);
  const [isGeneratingTitles, setIsGeneratingTitles] = useState(false);
  // Suggestions belong to the clip they were generated for; switching clips discards them.
  const [aiHookSuggestions, setAiHookSuggestions] = useState<{ clipId: string; hooks: AiHookOption[] } | null>(null);
  const visibleHookSuggestions =
    (aiHookSuggestions && aiHookSuggestions.clipId === activeClip?.id ? aiHookSuggestions.hooks : null) ||
    activeClip?.hookCandidates ||
    [];
  const [hookSource, setHookSource] = useState<string | null>(null);
  const [isGeneratingHooks, setIsGeneratingHooks] = useState<boolean>(false);
  const [customCaptions, setCustomCaptions] = useState<Record<string, string>>({});
  const [captionCompliance, setCaptionCompliance] = useState<Record<string, any>>({});
  const [isCheckingCaption, setIsCheckingCaption] = useState(false);
  const [isSavingCaption, setIsSavingCaption] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRerendering, setIsRerendering] = useState(false);
  const [statusToast, setStatusToast] = useState<string | null>(null);
  const [boundaryError, setBoundaryError] = useState<string | null>(null);
  const [showSocialModal, setShowSocialModal] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleApproveAndEnqueue = async (
    metadata: SocialContentMetadata,
    targetPlatforms: SocialPlatform[],
    publishNow: boolean,
    scheduledAt?: string
  ) => {
    try {
      await api.enqueueSocialPublish({
        projectId: project.id,
        clipId: activeClip.id,
        clipTitle: activeClip.titleId,
        clipDuration: activeClip.duration,
        renderedUrl: activeClip.renderedUrl || '',
        downloadUrl: activeClip.downloadUrl,
        platforms: targetPlatforms,
        metadata,
        publishNow,
        scheduledAt,
      });
      setShowSocialModal(false);
      showToast(
        publishNow
          ? 'Klip dikirim untuk dipublikasikan sekarang!'
          : 'Klip berhasil dijadwalkan ke antrean publikasi!'
      );
    } catch (err: any) {
      setActionError(err.message || 'Gagal menambahkan ke antrean.');
      showToast(`Gagal menambahkan ke antrean: ${err.message || 'Kesalahan'}`);
      throw err;
    }
  };

  const handleGenerateOrchestratorPlan = async (customPrompt?: string) => {
    const promptToUse = (customPrompt || orchestratorPrompt).trim();
    if (!promptToUse) return;
    setIsPlanning(true);
    setOrchestratorError(null);
    setOrchestratorSuccessMsg(null);
    try {
      const plan = await api.createOrchestratorPlan({
        projectId: project.id,
        clipId: activeClip?.id,
        prompt: promptToUse,
        freeOnly: true,
      });
      setOrchestratorPlan(plan);
      setSelectedActionIds(
        plan.actions.filter((a: OrchestratorAction) => !a.isRiskyOrDestructive).map((a: OrchestratorAction) => a.id)
      );
    } catch (err: any) {
      setOrchestratorError(err.message || 'Gagal menyusun rencana AI Orchestrator.');
    } finally {
      setIsPlanning(false);
    }
  };

  const handleExecuteOrchestratorPlan = async () => {
    if (!orchestratorPlan) return;
    setIsExecutingPlan(true);
    setOrchestratorError(null);
    setOrchestratorSuccessMsg(null);
    try {
      await onProjectMutation(async () => {
        const res = await api.executeOrchestratorPlan({
          projectId: project.id,
          plan: orchestratorPlan,
          approvedActionIds: selectedActionIds,
        });
        const successCount = res.appliedActions?.filter((a: any) => a.status === 'SUCCESS').length || 0;
        setOrchestratorSuccessMsg(`Berhasil menerapkan ${successCount} tindakan ke proyek secara otomatis!`);
        showToast(`Berhasil menerapkan ${successCount} konfigurasi video!`);
        return res.project;
      });
      setOrchestratorPlan(null);
      setOrchestratorPrompt('');
    } catch (err: any) {
      setOrchestratorError(err.message || 'Gagal mengeksekusi rencana AI Orchestrator.');
      showToast(`Gagal eksekusi: ${err.message}`);
    } finally {
      setIsExecutingPlan(false);
    }
  };

  useEffect(() => {
    if (activeClip) {
      setTitleInput(activeClip.titleId);
      setStartTimeInput(activeClip.startTime);
      setEndTimeInput(activeClip.endTime);
      setAspectRatio(activeClip.aspectRatio);
      setCropMode(activeClip.cropMode || project.cropMode || 'blur_background');
      setSubtitleStyle(activeClip.subtitleStyle);
      setWatermark(activeClip.watermark || project.watermark || { enabled: false, text: '', position: 'bottom-right', opacity: 0.8 });
      setHookConfig(initialHookConfigFor(activeClip, project));
      setAiHookSuggestions(null);
      setAudioMix(activeClip.audioMix || project.audioMix || { bgMusic: 'none', bgMusicVolume: 0.25, audioDucking: true, soundFx: false });
      setBrollConfig(activeClip.brollConfig || project.brollConfig || { enabled: false, frequency: 'medium' });
      setCurrentTime(activeClip.startTime);
      setBoundaryError(null);
      if (Array.isArray(activeClip.campaignCaptions)) {
        const caps: Record<string, string> = {};
        for (const c of activeClip.campaignCaptions) {
          caps[c.platform] = c.text;
        }
        setCustomCaptions(caps);
      }
    }
  }, [selectedClipId, activeClip?.id]);

  useEffect(() => {
    setLocalTranscript(project.transcript || []);
  }, [project.transcript]);

  const hasUnsavedEdits = Boolean(activeClip && (
    titleInput !== activeClip.titleId ||
    Math.abs(startTimeInput - activeClip.startTime) > 0.05 ||
    Math.abs(endTimeInput - activeClip.endTime) > 0.05 ||
    aspectRatio !== activeClip.aspectRatio ||
    cropMode !== (activeClip.cropMode || project.cropMode || 'blur_background') ||
    JSON.stringify(subtitleStyle) !== JSON.stringify(activeClip.subtitleStyle) ||
    JSON.stringify(watermark) !== JSON.stringify(activeClip.watermark || project.watermark || { enabled: false, text: '', position: 'bottom-right', opacity: 0.8 }) ||
    JSON.stringify(hookConfig) !== JSON.stringify(initialHookConfigFor(activeClip, project)) ||
    JSON.stringify(audioMix) !== JSON.stringify(activeClip.audioMix || project.audioMix || { bgMusic: 'none', bgMusicVolume: 0.25, audioDucking: true, soundFx: false }) ||
    JSON.stringify(brollConfig) !== JSON.stringify(activeClip.brollConfig || project.brollConfig || { enabled: false, frequency: 'medium' })
  ));
  useNavigationGuard(hasUnsavedEdits, 'Perubahan workspace belum disimpan. Tinggalkan halaman dan buang perubahan?');

  if (!activeClip) {
    return (
      <div className="max-w-4xl mx-auto px-6 py-12 text-center space-y-4">
        <p className="text-sm text-neutral-400">Tidak ada kandidat klip pada proyek ini.</p>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded cursor-pointer"
        >
          Kembali ke Dashboard
        </button>
      </div>
    );
  }

  const maxVideoDuration = project.metadata?.duration > 0 ? project.metadata.duration : 3600;

  const showToast = (msg: string) => {
    setStatusToast(msg);
    setTimeout(() => setStatusToast(null), 3500);
  };

  const validateBoundaries = (start: number, end: number): boolean => {
    if (isNaN(start) || isNaN(end) || start < 0) {
      setBoundaryError('Waktu mulai tidak boleh kurang dari 0 detik.');
      return false;
    }
    if (end <= start + 1) {
      setBoundaryError('Durasi klip minimal 1.5 detik (Waktu Selesai harus > Waktu Mulai).');
      return false;
    }
    if (end > maxVideoDuration + 0.5) {
      setBoundaryError(
        `Waktu selesai (${end.toFixed(1)}s) melebihi durasi sumber (${maxVideoDuration.toFixed(1)}s).`
      );
      return false;
    }
    setBoundaryError(null);
    return true;
  };

  const handleSaveChanges = async () => {
    if (!validateBoundaries(startTimeInput, endTimeInput)) {
      setActiveTab('trim');
      return;
    }
    setIsSaving(true);
    try {
      await onUpdateClip(project.id, activeClip.id, {
        titleId: titleInput.trim() || activeClip.titleId,
        startTime: Number(startTimeInput.toFixed(2)),
        endTime: Number(endTimeInput.toFixed(2)),
        duration: Number(Math.max(1, endTimeInput - startTimeInput).toFixed(2)),
        aspectRatio,
        cropMode,
        subtitleStyle,
        watermark,
        hookConfig,
        hookCandidates: activeClip.hookCandidates || (aiHookSuggestions?.clipId === activeClip.id ? aiHookSuggestions.hooks : undefined),
        audioMix,
        brollConfig,
        transcript: localTranscript,
        activeClipId: activeClip.id,
      });
      showToast('Perubahan klip, hook, audio & B-roll tersimpan.');
    } catch (err: any) {
      setActionError(err.message || 'Gagal menyimpan perubahan');
    } finally {
      setIsSaving(false);
    }
  };

  const handleTriggerRerender = async () => {
    if (!validateBoundaries(startTimeInput, endTimeInput)) {
      setActiveTab('trim');
      return;
    }
    if (project.isDemo) {
      showToast('Mode Sampel Demo: Pratinjau diperbarui secara instan (tanpa FFmpeg).');
      await handleSaveChanges();
      return;
    }
    setIsRerendering(true);
    try {
      await onUpdateClip(project.id, activeClip.id, {
        titleId: titleInput.trim() || activeClip.titleId,
        startTime: Number(startTimeInput.toFixed(2)),
        endTime: Number(endTimeInput.toFixed(2)),
        duration: Number(Math.max(1, endTimeInput - startTimeInput).toFixed(2)),
        aspectRatio,
        cropMode,
        subtitleStyle,
        watermark,
        hookConfig,
        hookCandidates: activeClip.hookCandidates || (aiHookSuggestions?.clipId === activeClip.id ? aiHookSuggestions.hooks : undefined),
        audioMix,
        brollConfig,
        transcript: localTranscript,
        activeClipId: activeClip.id,
      });
      await onRerenderClip(project.id, activeClip.id);
      showToast('Klip MP4 berhasil di-render ulang dengan Hook CapCut, BGM & B-roll!');
    } catch (err: any) {
      setActionError(err.message || 'Gagal me-render klip');
    } finally {
      setIsRerendering(false);
    }
  };

  const handleRenderAll = async () => {
    if (!onRenderAllClips || isBatchRendering) return;
    setIsBatchRendering(true);
    setActionError(null);
    try {
      await onRenderAllClips(project.id);
      showToast('Seluruh klip kandidat berhasil dirender sekaligus!');
    } catch (err: any) {
      setActionError(err.message || 'Gagal me-render seluruh klip');
    } finally {
      setIsBatchRendering(false);
    }
  };

  const handleSuggestTitles = async () => {
    setIsGeneratingTitles(true);
    try {
      const clipSegments = localTranscript.filter(
        (s) => s.end >= startTimeInput && s.start <= endTimeInput
      );
      const text = clipSegments.map((s) => s.text).join(' ');
      const res = await onGenerateTitles(text || activeClip.summaryId);
      setSuggestedTitles(res.titles);
      setTitleSource(res.source === 'gemini' ? 'Gemini AI' : 'Analisis Kalimat Transkrip');
    } catch (err: any) {
      setActionError(err.message || 'Gagal membuat variasi judul');
    } finally {
      setIsGeneratingTitles(false);
    }
  };

  const handleGenerateAiHooks = async () => {
    setIsGeneratingHooks(true);
    setActionError(null);
    try {
      const clipSegments = localTranscript.filter(
        (s) => s.end >= startTimeInput && s.start <= endTimeInput
      );
      const text =
        clipSegments.map((s) => s.text).join(' ') ||
        activeClip?.summaryId ||
        activeClip?.keyQuote ||
        titleInput;
      const requestedFor = activeClip.id;
      const res = await api.generateAiHooks(
        text,
        titleInput || activeClip?.titleId,
        project.clipperNotes,
        project.isDemo ? undefined : { projectId: project.id, clipId: requestedFor }
      );
      if (res?.hooks && res.hooks.length > 0) {
        setAiHookSuggestions({ clipId: requestedFor, hooks: res.hooks });
        setHookSource(res.source === 'gemini' ? 'Gemini AI' : 'Analisis Kalimat Transkrip');
      }
    } catch (err: any) {
      setActionError(err?.message || 'Gagal meracik formula Hook AI');
    } finally {
      setIsGeneratingHooks(false);
    }
  };

  const handleApplyAiHook = (hookOpt: AiHookOption) => {
    setHookConfig((prev) => ({
      ...prev,
      enabled: true,
      selectedHookId: hookOpt.id,
      customText: {
        ...prev.customText,
        line1: hookOpt.line1,
        line2: hookOpt.line2,
        line3: hookOpt.line3,
        default: hookOpt.default,
      },
    }));
    if (typeof hookOpt.startTime === 'number' && Number.isFinite(hookOpt.startTime)) {
      setCurrentTime(hookOpt.startTime);
    }
  };

  const handleGenerateCreativeCopy = async (targetAngle?: CreativeAngle) => {
    const angleToUse = targetAngle || creativeAngle;
    setIsGeneratingCopy(true);
    try {
      const clipSegments = localTranscript.filter(
        (s) => s.end >= startTimeInput && s.start <= endTimeInput
      );
      const text =
        clipSegments.map((s) => s.text).join(' ') ||
        activeClip.summaryId ||
        activeClip.keyQuote ||
        titleInput;

      const mergedInstructions = [
        project.clipperNotes ? `Panduan Materi Clipper: ${project.clipperNotes}` : '',
        customInstructions.trim(),
      ].filter(Boolean).join('\n\n') || undefined;

      const res = await api.generateSocialContent({
        transcriptText: text,
        style: 'engaging',
        creativeAngle: angleToUse,
        customInstructions: mergedInstructions,
        durationSec: activeClip.duration,
        clipTitle: titleInput || activeClip.titleId,
      });

      setAiGeneratedMetadata(res);
      showToast(
        `Caption AI (${res.generatedBy === 'gemini' ? 'Gemini AI' : 'Smart Angle'}) berhasil dibuat!`
      );
    } catch (err: any) {
      showToast(`Gagal membuat caption: ${err.message || 'Kesalahan'}`);
    } finally {
      setIsGeneratingCopy(false);
    }
  };

  const handleEvaluateCompliance = async (briefToUse?: CampaignBrief) => {
    const brief = briefToUse || activeBrief;
    if (!brief) {
      showToast('Pilih atau tautkan campaign brief terlebih dahulu.');
      return;
    }
    setIsEvaluatingCompliance(true);
    try {
      const clipSegments = localTranscript.filter(
        (s) => s.end >= startTimeInput && s.start <= endTimeInput
      );
      const text = clipSegments.map((s) => s.text).join(' ') || activeClip.summaryId;
      const report = await api.validateClipCompliance(brief.id, {
        clip: {
          ...activeClip,
          startTime: startTimeInput,
          endTime: endTimeInput,
          duration: endTimeInput - startTimeInput,
          titleId: titleInput,
        },
        projectId: project.id,
        clipId: activeClip.id,
        transcriptText: text,
        targetPlatform: campaignCaptionPlatform,
      });

      await onUpdateClip(project.id, activeClip.id, {
        complianceReport: report,
      });
      showToast(`Audit kepatuhan selesai: Status ${report.overallStatus} (${report.overallScore}%)`);
    } catch (err: any) {
      showToast(`Gagal mengevaluasi kepatuhan: ${err.message || 'Kesalahan'}`);
    } finally {
      setIsEvaluatingCompliance(false);
    }
  };

  const handleGenerateCampaignCaption = async () => {
    if (!activeBrief) {
      showToast('Tautkan campaign brief terlebih dahulu untuk meracik caption kampanye.');
      return;
    }
    setIsGeneratingCampaignCaption(true);
    try {
      const clipSegments = localTranscript.filter(
        (s) => s.end >= startTimeInput && s.start <= endTimeInput
      );
      const text = clipSegments.map((s) => s.text).join(' ') || activeClip.summaryId;
      const res = await api.generateCampaignCaption(activeBrief.id, {
        clipTitle: titleInput || activeClip.titleId,
        transcriptText: text,
        platform: campaignCaptionPlatform,
        ...(project.isDemo ? {} : { projectId: project.id, clipId: activeClip.id }),
      });
      setCampaignCaptions({ ...res.captions, compliance: res.compliance });
      if (res.captions) {
        setCustomCaptions({
          tiktok: res.captions.tiktok?.fullCaption || '',
          instagram: res.captions.instagram?.fullCaption || '',
          youtube: res.captions.youtube?.fullCaption || '',
          threads: res.captions.threads?.fullCaption || '',
        });
      }
      if (res.compliance) {
        setCaptionCompliance(res.compliance);
      }
      showToast('Caption kampanye patuh brief berhasil dibuat!');
    } catch (err: any) {
      showToast(`Gagal membuat caption: ${err.message || 'Kesalahan'}`);
    } finally {
      setIsGeneratingCampaignCaption(false);
    }
  };

  const handleCheckCaption = async () => {
    if (!activeBrief) return;
    setIsCheckingCaption(true);
    try {
      const currentText =
        customCaptions[campaignCaptionPlatform] ||
        campaignCaptions?.[campaignCaptionPlatform]?.fullCaption ||
        '';
      const res = await api.checkCampaignCaption(activeBrief.id, {
        caption: currentText,
        platform: campaignCaptionPlatform,
        projectId: project.id,
        clipId: activeClip.id,
        startTime: startTimeInput,
        endTime: endTimeInput,
      });
      setCaptionCompliance((prev) => ({ ...prev, [campaignCaptionPlatform]: res }));
      showToast(
        `Audit caption: Status ${res.overallStatus} (${res.passedCount}/${res.passedCount + res.failedCount} aturan patuh)`
      );
    } catch (err: any) {
      showToast(`Gagal memeriksa caption: ${err.message || 'Kesalahan'}`);
    } finally {
      setIsCheckingCaption(false);
    }
  };

  const handleSaveEditedCaption = async () => {
    if (!activeBrief) return;
    setIsSavingCaption(true);
    try {
      const currentText =
        customCaptions[campaignCaptionPlatform] ||
        campaignCaptions?.[campaignCaptionPlatform]?.fullCaption ||
        '';
      const res = await api.saveCampaignCaption(project.id, activeClip.id, {
        campaignBriefId: activeBrief.id,
        platform: campaignCaptionPlatform,
        text: currentText,
      });
      setCaptionCompliance((prev) => ({ ...prev, [campaignCaptionPlatform]: res.compliance }));
      showToast(`Caption ${campaignCaptionPlatform} berhasil disimpan ke proyek.`);
    } catch (err: any) {
      showToast(`Gagal menyimpan caption: ${err.message || 'Kesalahan'}`);
    } finally {
      setIsSavingCaption(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 min-w-0">
      {/* Top Workspace Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-neutral-800/80">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono text-neutral-400">
            <span className="truncate max-w-sm">{project.title}</span>
            {project.isDemo && (
              <>
                <span aria-hidden="true" className="text-neutral-700">·</span>
                <span className="text-lime-400 font-semibold">SAMPEL DEMO</span>
              </>
            )}
            <span aria-hidden="true" className="text-neutral-700">·</span>
            <span className={`px-2 py-0.5 rounded-md text-xs font-mono font-semibold ${
              activeClip.isRendered && !hasUnsavedEdits
                ? 'bg-lime-400/10 text-lime-400 border border-lime-400/30'
                : 'bg-amber-400/10 text-amber-300 border border-amber-400/30'
            }`}>
              {project.isDemo
                ? 'Pratinjau Live'
                : activeClip.isRendered && !hasUnsavedEdits
                ? 'MP4 Siap Diunduh'
                : activeClip.isRendered && hasUnsavedEdits
                ? 'Ada Perubahan (Perlu Render Ulang)'
                : 'Pratinjau Live (Belum Di-render)'}
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100 truncate">
            {titleInput || 'Klip Tanpa Judul'}
          </h1>
        </div>

        <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
          {actionError && (
            <span role="alert" className="w-full text-xs text-red-200 bg-red-950/60 border border-red-800 px-3.5 py-2 rounded-xl">
              {actionError}
            </span>
          )}
          {statusToast && (
            <span role="status" aria-live="polite" className="w-full sm:w-auto text-xs font-mono text-lime-400 bg-neutral-900/90 border border-neutral-800 px-4 py-2 rounded-xl flex items-center justify-center gap-2 shadow-sm">
              <Check className="w-4 h-4" />
              {statusToast}
            </span>
          )}

          {/* Primary Action Row on Mobile */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleTriggerRerender}
              disabled={isRerendering}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 rounded-xl hover:bg-lime-300 disabled:opacity-50 transition-all cursor-pointer shadow-sm shadow-lime-400/20"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRerendering ? 'animate-spin' : ''}`} />
              <span className="truncate">
                {isRerendering
                  ? 'Rendering...'
                  : !activeClip.isRendered
                  ? 'Render Klip'
                  : 'Render Ulang'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowSocialModal(true)}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-neutral-950 bg-gradient-to-r from-lime-400 to-emerald-400 rounded-xl hover:from-lime-300 hover:to-emerald-300 transition-all cursor-pointer shadow-sm shadow-lime-500/20"
              title="Buka AI Content Assistant dan Jadwalkan ke Instagram, TikTok, atau YouTube"
            >
              <Sparkles className="w-3.5 h-3.5 text-neutral-950" />
              <span>AI Studio</span>
            </button>
          </div>

          {/* Secondary Actions Row */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleSaveChanges}
              disabled={isSaving}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-xl hover:bg-neutral-800 hover:text-white transition-all cursor-pointer shadow-sm"
            >
              <Check className="w-3.5 h-3.5 text-neutral-400" />
              <span>{isSaving ? 'Menyimpan...' : 'Simpan'}</span>
            </button>
            {onRenderAllClips && (
              <button
                type="button"
                onClick={handleRenderAll}
                disabled={isBatchRendering || project.clips.every((c) => c.isRendered)}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-xl hover:border-lime-400/50 hover:text-white disabled:opacity-40 transition-all cursor-pointer shadow-sm"
                title="Render seluruh klip kandidat sekaligus secara otomatis"
              >
                <Layers className={`w-3.5 h-3.5 text-lime-400 ${isBatchRendering ? 'animate-spin' : ''}`} />
                <span className="truncate">
                  {isBatchRendering
                    ? 'Rendering...'
                    : project.clips.every((c) => c.isRendered)
                    ? 'Semua Siap'
                    : `Batch (${project.clips.filter((c) => !c.isRendered).length})`}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('export')}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-200 bg-neutral-900 border border-neutral-800 rounded-xl hover:bg-neutral-800 hover:text-white transition-all cursor-pointer shadow-sm"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Ekspor</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Vertical Video Preview & Aspect Ratio Selector */}
        <div className="lg:col-span-5 bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 flex flex-col items-center space-y-5 shadow-sm backdrop-blur-sm">
          <div className="w-full flex flex-col gap-2.5 border-b border-neutral-800/80 pb-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-200 tracking-wide">Rasio Aspek</span>
              <div className="flex items-center gap-1.5 bg-neutral-950 p-1 rounded-xl border border-neutral-800">
                {(['9:16', '4:5', '1:1', '16:9'] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() => setAspectRatio(ratio)}
                    className={`px-2.5 py-1 text-xs font-mono rounded-lg transition-all cursor-pointer ${
                      aspectRatio === ratio
                        ? 'bg-lime-400 text-neutral-950 font-bold shadow-sm'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-neutral-200 tracking-wide">Layout Video</span>
              <div className="flex items-center gap-1 bg-neutral-950 p-1 rounded-xl border border-neutral-800 overflow-x-auto no-scrollbar">
                {[
                  { id: 'blur_background', label: 'Blur Latar' },
                  { id: 'center_crop', label: 'Crop Tengah' },
                  { id: 'fit_bars', label: 'Fit Bar' },
                  { id: 'smart_speaker_track', label: 'Smart Track' },
                  { id: 'split_screen', label: 'Split Screen', disabled: aspectRatio === '16:9' || aspectRatio === '1:1' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    disabled={m.disabled}
                    onClick={() => setCropMode(m.id as CropMode)}
                    className={`px-2 py-1 text-[11px] font-medium rounded-lg transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                      cropMode === m.id
                        ? 'bg-neutral-800 text-lime-400 border border-neutral-700 shadow-xs'
                        : 'text-neutral-400 hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <VideoPreviewPlayer
            sourceVideoUrl={project.videoUrl}
            renderedClipUrl={activeClip.renderedUrl}
            isRendered={Boolean(activeClip.isRendered && !hasUnsavedEdits)}
            isDemo={project.isDemo}
            startTime={startTimeInput}
            endTime={endTimeInput}
            aspectRatio={aspectRatio}
            subtitleStyle={subtitleStyle}
            watermark={watermark}
            hookConfig={hookConfig}
            hookFallback={{ hook3Lines: activeClip.hook3Lines, hookDefault: activeClip.hookDefault }}
            cropMode={cropMode}
            transcript={localTranscript}
            clipTitle={titleInput}
            currentTime={currentTime}
            onTimeUpdate={setCurrentTime}
            onTriggerRender={handleTriggerRerender}
            isRendering={isRerendering}
          />
        </div>

        {/* Right Column: Inspector Tabs */}
        <div className="lg:col-span-7 bg-neutral-900/40 border border-neutral-800/80 rounded-2xl overflow-hidden shadow-sm backdrop-blur-sm">
          {/* Inspector Navigation Tabs */}
          <div className="flex items-center overflow-x-auto no-scrollbar border-b border-neutral-800/80 bg-neutral-950/80 p-1.5 sm:p-2 gap-1 sm:gap-1.5">
            {[
              { id: 'ai_orchestrator', label: 'AI Orchestrator', icon: Bot, isHighlight: true },
              { id: 'moments', label: 'Kandidat', icon: Sparkles },
              { id: 'trim', label: 'Potong', icon: Scissors },
              { id: 'subtitles', label: 'Subtitle & Hook', icon: Type },
              { id: 'audio_broll', label: 'Audio & B-Roll', icon: Music },
              { id: 'social_copy', label: 'Caption AI', icon: Share2 },
              { id: 'campaign_compliance', label: 'Brief & Compliance', icon: ShieldCheck },
              { id: 'transcript', label: 'Transkrip', icon: FileText },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`shrink-0 flex items-center justify-center gap-1.5 py-2 px-3 sm:px-3.5 text-xs font-semibold rounded-xl transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                      : tab.isHighlight
                      ? 'text-lime-400/90 hover:text-lime-300 hover:bg-lime-950/30'
                      : 'text-neutral-400 hover:text-neutral-200 hover:bg-neutral-900/60'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="p-6 sm:p-7 space-y-6">
            {/* TAB: AI ORCHESTRATOR */}
            {activeTab === 'ai_orchestrator' && (
              <div className="space-y-6">
                {/* Header Card */}
                <div className="bg-neutral-950/80 border border-neutral-800 p-5 rounded-2xl space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-lime-400/10 border border-lime-400/20 flex items-center justify-center text-lime-400">
                        <Bot className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-white tracking-wide uppercase flex items-center gap-2">
                          <span>AI Video Orchestrator</span>
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-lime-400/10 text-lime-400 border border-lime-400/20">
                            TERHUBUNG LANGSUNG
                          </span>
                        </h3>
                        <p className="text-xs text-neutral-400 mt-0.5">
                          Kendalikan seluruh pipeline video melalui bahasa natural. AI akan menyusun Action Plan terstruktur yang langsung memodifikasi rasio, layout, subtitle, hook, caption, hingga render.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 self-start sm:self-center">
                      <span className="text-[11px] font-mono px-2.5 py-1 rounded-md bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 font-semibold flex items-center gap-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                        FREE-ONLY GUARD
                      </span>
                    </div>
                  </div>

                  {/* Context State Indicator */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-neutral-800/80 text-[11px] font-mono">
                    <div className="bg-neutral-900/60 p-2 rounded-lg border border-neutral-800/60">
                      <span className="text-neutral-500 block text-[10px]">Rasio Aktif</span>
                      <span className="text-neutral-200 font-semibold">{aspectRatio}</span>
                    </div>
                    <div className="bg-neutral-900/60 p-2 rounded-lg border border-neutral-800/60">
                      <span className="text-neutral-500 block text-[10px]">Layout Mode</span>
                      <span className="text-neutral-200 font-semibold">{cropMode}</span>
                    </div>
                    <div className="bg-neutral-900/60 p-2 rounded-lg border border-neutral-800/60">
                      <span className="text-neutral-500 block text-[10px]">Subtitle Preset</span>
                      <span className="text-lime-400 font-semibold">{subtitleStyle.presetName || 'Custom'}</span>
                    </div>
                    <div className="bg-neutral-900/60 p-2 rounded-lg border border-neutral-800/60">
                      <span className="text-neutral-500 block text-[10px]">Brief Campaign</span>
                      <span className="text-neutral-200 truncate block font-semibold">
                        {activeBrief ? activeBrief.campaignName : 'Tidak Terhubung'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Instruction Input Area */}
                <div className="space-y-3">
                  <label className="text-xs font-semibold text-neutral-200 flex items-center justify-between">
                    <span>Instruksi Alur Video (Bahasa Indonesia Natural)</span>
                    <span className="text-[11px] text-neutral-500">Ketik instruksi atau pilih pintasan di bawah</span>
                  </label>
                  <textarea
                    rows={3}
                    value={orchestratorPrompt}
                    onChange={(e) => setOrchestratorPrompt(e.target.value)}
                    placeholder="Contoh: Ubah rasio ke 9:16 portrait, buat layout blur background, pakai subtitle cyber yellow, dan pilih hook cand 99..."
                    className="w-full bg-neutral-900 border border-neutral-800 rounded-xl p-3.5 text-xs text-neutral-100 placeholder:text-neutral-600 focus:outline-none focus:border-lime-400 transition-all font-sans"
                  />

                  {/* Quick Action Chips */}
                  <div className="flex flex-wrap gap-2">
                    {[
                      {
                        label: '📱 Format TikTok 9:16',
                        prompt: 'Ubah rasio aspek ke 9:16, layout blur background, dan gunakan subtitle electric lime',
                      },
                      {
                        label: '🔥 Hook & Subtitle Cyber Yellow',
                        prompt: 'Pilih hook kandidat terbaik dan gunakan subtitle preset cyber yellow',
                      },
                      {
                        label: '📋 Patuhi Brief Campaign & Caption',
                        prompt: 'Sesuaikan klip dengan brief campaign, buat caption TikTok patuh, dan jalankan audit kepatuhan',
                      },
                      {
                        label: '🎬 Render Klip Final',
                        prompt: 'Render klip ini menjadi video final 1080p sekarang',
                      },
                    ].map((chip, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setOrchestratorPrompt(chip.prompt);
                          handleGenerateOrchestratorPlan(chip.prompt);
                        }}
                        className="text-[11px] px-3 py-1.5 rounded-lg bg-neutral-950 border border-neutral-800 text-neutral-300 hover:text-lime-300 hover:border-lime-500/40 transition-all cursor-pointer font-medium"
                      >
                        {chip.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => handleGenerateOrchestratorPlan()}
                      disabled={isPlanning || !orchestratorPrompt.trim()}
                      className="px-5 py-2.5 rounded-xl bg-lime-400 text-neutral-950 font-bold text-xs hover:bg-lime-300 transition-all shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {isPlanning ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>Menyusun Action Plan...</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Susun Action Plan AI</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Notifications */}
                {orchestratorError && (
                  <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-800/60 text-xs text-red-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
                    <span>{orchestratorError}</span>
                  </div>
                )}
                {orchestratorSuccessMsg && (
                  <div className="p-3.5 rounded-xl bg-lime-950/40 border border-lime-800/60 text-xs text-lime-300 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-lime-400" />
                    <span>{orchestratorSuccessMsg}</span>
                  </div>
                )}

                {/* Generated Action Plan View */}
                {orchestratorPlan && (
                  <div className="bg-neutral-950 border border-neutral-800 rounded-2xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-800/80 pb-3">
                      <div>
                        <span className="text-[10px] font-mono uppercase text-neutral-500">Ringkasan Maksud Pengguna</span>
                        <h4 className="text-xs font-bold text-white mt-0.5">
                          {orchestratorPlan.intentSummary}
                        </h4>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-lime-950/60 text-lime-400 border border-lime-800/40">
                          {orchestratorPlan.providerUsed} · {orchestratorPlan.modelUsed}
                        </span>
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-900 text-neutral-300 border border-neutral-800">
                          {Math.round(orchestratorPlan.confidenceScore * 100)}% Confidence
                        </span>
                      </div>
                    </div>

                    {/* Actions List with Checkboxes */}
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between text-xs text-neutral-400">
                        <span>Tindakan Terencana ({selectedActionIds.length}/{orchestratorPlan.actions.length} Terpilih):</span>
                        <span className="text-[11px] text-neutral-500">Centang tindakan yang ingin diterapkan</span>
                      </div>

                      {orchestratorPlan.actions.map((act) => {
                        const isChecked = selectedActionIds.includes(act.id);
                        return (
                          <div
                            key={act.id}
                            onClick={() => {
                              setSelectedActionIds((prev) =>
                                isChecked ? prev.filter((id) => id !== act.id) : [...prev, act.id]
                              );
                            }}
                            className={`p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                              isChecked
                                ? 'bg-neutral-900/90 border-lime-500/50'
                                : 'bg-neutral-900/30 border-neutral-800/60 opacity-60'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}}
                              className="mt-0.5 accent-lime-400 rounded cursor-pointer"
                            />
                            <div className="space-y-1 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-neutral-800 text-neutral-300 font-semibold">
                                  {act.type}
                                </span>
                                <h5 className="text-xs font-semibold text-neutral-100">{act.title}</h5>
                                {act.isRiskyOrDestructive && (
                                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-950/60 text-amber-400 border border-amber-800/40">
                                    ⚠️ Butuh Konfirmasi
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-neutral-400 leading-relaxed">{act.reasoning}</p>
                              {act.payload && Object.keys(act.payload).length > 0 && (
                                <div className="pt-1 flex flex-wrap gap-1.5 font-mono text-[10px] text-neutral-400">
                                  {Object.entries(act.payload).map(([k, v]) => (
                                    <span key={k} className="px-1.5 py-0.5 rounded bg-neutral-950 border border-neutral-800">
                                      {k}: {String(v)}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Bottom Action Controls */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-neutral-800/80">
                      <div className="text-[11px] text-neutral-400 font-mono">
                        Estimasi Biaya: <span className="text-lime-400 font-bold">{orchestratorPlan.estimatedCost || 'FREE (Rp 0)'}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setOrchestratorPlan(null)}
                          className="px-4 py-2 rounded-xl bg-neutral-900 border border-neutral-700 text-neutral-300 text-xs font-medium hover:bg-neutral-800 transition-all cursor-pointer"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          onClick={handleExecuteOrchestratorPlan}
                          disabled={isExecutingPlan || selectedActionIds.length === 0}
                          className="px-5 py-2 rounded-xl bg-lime-400 text-neutral-950 font-bold text-xs hover:bg-lime-300 transition-all shadow-sm flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isExecutingPlan ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Menerapkan Tindakan...</span>
                            </>
                          ) : (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Terapkan {selectedActionIds.length} Tindakan Terpilih</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 1: MOMENTS & INDONESIAN TITLE */}
            {activeTab === 'moments' && (
              <div className="space-y-6">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-neutral-200">
                      Judul Klip Bahasa Indonesia
                    </label>
                    <button
                      type="button"
                      onClick={handleSuggestTitles}
                      disabled={isGeneratingTitles}
                      className="flex items-center gap-1.5 text-xs text-lime-400 hover:underline cursor-pointer font-medium"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>
                        {isGeneratingTitles
                          ? 'Menganalisis Transkrip...'
                          : 'Buat Variasi Judul dari Transkrip'}
                      </span>
                    </button>
                  </div>
                  <input
                    type="text"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                    className="w-full px-4 py-2.5 text-sm bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
                  />

                  {suggestedTitles.length > 0 && (
                    <div className="bg-neutral-950 border border-neutral-800/80 rounded-xl p-4 space-y-3 mt-3">
                      <p className="text-xs font-mono text-neutral-400">
                        Rekomendasi Judul ({titleSource}) — Klik untuk menerapkan:
                      </p>
                      <div className="space-y-2">
                        {suggestedTitles.map((t, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setTitleInput(t)}
                            className="block w-full text-left px-3.5 py-2.5 text-xs text-neutral-200 bg-neutral-900/80 hover:bg-neutral-800 rounded-lg transition-colors cursor-pointer leading-relaxed"
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Candidate Clips List */}
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-neutral-300">
                    Daftar Kandidat Momen ({project.clips.length} Klip)
                  </h3>
                  <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                    {project.clips.map((clip, index) => {
                      const isSelected = clip.id === activeClip.id;
                      return (
                         <button
                           type="button"
                          key={clip.id}
                          onClick={() => setSelectedClipId(clip.id)}
                          aria-pressed={isSelected}
                          className={`w-full p-4 sm:p-5 rounded-xl border text-left cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-neutral-950 border-lime-400 ring-1 ring-lime-400/20'
                              : 'bg-neutral-950/40 border-neutral-800/80 hover:border-neutral-700 hover:bg-neutral-950/70'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <span className="text-sm font-semibold text-neutral-100">
                              0{index + 1}. {clip.titleId}
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {clip.complianceReport && (
                                <span
                                  className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold uppercase ${
                                    clip.complianceReport.overallStatus === 'PASS'
                                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                      : clip.complianceReport.overallStatus === 'NEEDS_REVIEW'
                                      ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                                      : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                                  }`}
                                >
                                  {clip.complianceReport.overallStatus} ({clip.complianceReport.overallScore}%)
                                </span>
                              )}
                              <span className="text-xs font-mono tabular-nums text-lime-400 font-semibold px-2 py-0.5 rounded bg-lime-400/10">
                                Skor Hook {clip.hookScore}/100
                              </span>
                            </div>
                          </div>
                          <p className="text-xs text-neutral-400 mt-2 line-clamp-2 leading-relaxed">
                            {clip.summaryId}
                          </p>
                          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono tabular-nums text-neutral-400 mt-3 pt-2 border-t border-neutral-900">
                            <span>
                              {clip.startTime.toFixed(1)}s – {clip.endTime.toFixed(1)}s (
                              {clip.duration.toFixed(1)}s)
                            </span>
                            <span aria-hidden="true" className="text-neutral-700">·</span>
                            <span>Relevansi {clip.relevanceScore}%</span>
                            <span aria-hidden="true" className="text-neutral-700">·</span>
                            <span>Utuh {clip.completenessScore}%</span>
                            {!project.isDemo && (
                              <>
                                <span aria-hidden="true" className="text-neutral-700">·</span>
                                <span className={clip.isRendered ? 'text-lime-400 font-semibold' : 'text-neutral-500'}>
                                  {clip.isRendered ? 'MP4 Siap' : 'Belum Di-render'}
                                </span>
                              </>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: TRIM START/END */}
            {activeTab === 'trim' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-base font-semibold text-neutral-100">
                    Rentang Waktu Klip (Start &amp; End)
                  </h3>
                  <p className="text-xs text-neutral-400 mt-1 leading-relaxed">
                    Sesuaikan batas awal dan akhir klip agar kalimat pembuka dan penutup tidak terpotong (maksimal {maxVideoDuration.toFixed(1)}s).
                  </p>
                </div>

                {boundaryError && (
                  <div className="p-3 bg-red-950/50 border border-red-800 rounded flex items-center gap-2 text-xs text-red-200">
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                    <span>{boundaryError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="bg-neutral-950 border border-neutral-800 rounded p-4 space-y-2">
                    <label className="block text-xs text-neutral-400">
                      Waktu Mulai (Detik)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={Math.max(0, endTimeInput - 1.5)}
                        value={startTimeInput}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setStartTimeInput(val);
                          validateBoundaries(val, endTimeInput);
                        }}
                        className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-neutral-900 border border-neutral-800 rounded text-neutral-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = Number(Math.max(0, startTimeInput - 0.5).toFixed(2));
                          setStartTimeInput(next);
                          validateBoundaries(next, endTimeInput);
                        }}
                        className="px-2.5 py-1.5 text-xs font-mono bg-neutral-800 rounded hover:bg-neutral-700 cursor-pointer"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = Number(Math.min(endTimeInput - 1.5, startTimeInput + 0.5).toFixed(2));
                          setStartTimeInput(next);
                          validateBoundaries(next, endTimeInput);
                        }}
                        className="px-2.5 py-1.5 text-xs font-mono bg-neutral-800 rounded hover:bg-neutral-700 cursor-pointer"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>

                  <div className="bg-neutral-950 border border-neutral-800 rounded p-4 space-y-2">
                    <label className="block text-xs text-neutral-400">
                      Waktu Selesai (Detik)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.5"
                        min={startTimeInput + 1.5}
                        max={maxVideoDuration}
                        value={endTimeInput}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setEndTimeInput(val);
                          validateBoundaries(startTimeInput, val);
                        }}
                        className="w-full px-3 py-1.5 text-sm font-mono tabular-nums bg-neutral-900 border border-neutral-800 rounded text-neutral-100"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = Number(Math.max(startTimeInput + 1.5, endTimeInput - 0.5).toFixed(2));
                          setEndTimeInput(next);
                          validateBoundaries(startTimeInput, next);
                        }}
                        className="px-2.5 py-1.5 text-xs font-mono bg-neutral-800 rounded hover:bg-neutral-700 cursor-pointer"
                      >
                        -0.5s
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = Number(Math.min(maxVideoDuration, endTimeInput + 0.5).toFixed(2));
                          setEndTimeInput(next);
                          validateBoundaries(startTimeInput, next);
                        }}
                        className="px-2.5 py-1.5 text-xs font-mono bg-neutral-800 rounded hover:bg-neutral-700 cursor-pointer"
                      >
                        +0.5s
                      </button>
                    </div>
                  </div>
                </div>

                <div className="bg-neutral-950 border border-neutral-800 rounded p-4 flex items-center justify-between text-xs font-mono">
                  <span className="text-neutral-400">Total Durasi Klip:</span>
                  <span className="text-lime-400 font-bold tabular-nums">
                    {Math.max(0, endTimeInput - startTimeInput).toFixed(2)} detik
                  </span>
                </div>
              </div>
            )}

            {/* TAB 3: SUBTITLE & HOOK STYLING */}
            {activeTab === 'subtitles' && (
              <div className="space-y-6">
                {/* 1. CapCut Viral Hook Section */}
                <div className="bg-neutral-950/60 border border-neutral-800/90 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-neutral-800/80">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-neutral-100 flex items-center gap-1.5">
                          <span>🔥</span> Hook Viral Video (Gaya CapCut)
                        </span>
                        <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-lime-400/10 text-lime-400 border border-lime-400/20 font-bold whitespace-nowrap shrink-0">
                          0 – 4.5s
                        </span>
                      </div>
                      <p className="text-[11px] text-neutral-400 mt-1 leading-relaxed">
                        Tampilkan kartu hook kinetik menarik di detik awal video untuk mendongkrak retensi penonton.
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={hookConfig.enabled !== false}
                        onChange={(e) =>
                          setHookConfig({ ...hookConfig, enabled: e.target.checked })
                        }
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-neutral-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-neutral-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-lime-400"></div>
                    </label>
                  </div>

                  {hookConfig.enabled !== false && (
                    <div className="space-y-4 pt-1">
                      {/* Pilihan Gaya CapCut */}
                      <div>
                        <label className="block text-xs font-semibold text-neutral-300 mb-2">
                          Pilih Format Tampilan Hook
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          {[
                            {
                              id: 'capcut_pill',
                              title: 'CapCut Viral Pill',
                              desc: 'Kapsul neon highlight kontras (Top TikTok Trend)',
                              badge: 'POPULER',
                            },
                            {
                              id: 'capcut_box',
                              title: 'Contrast Box',
                              desc: 'Blok hitam pekat bertepi tajam dengan teks aksen',
                              badge: 'RETENSI TINGGI',
                            },
                            {
                              id: 'default',
                              title: 'TikTok Quote Card',
                              desc: 'Kartu kutipan kaca glassmorphic elegan',
                              badge: 'MINIMALIS',
                            },
                          ].map((styleOpt) => {
                            const isCur =
                              (hookConfig.style || 'capcut_pill') === styleOpt.id ||
                              (styleOpt.id === 'capcut_pill' && hookConfig.style === '3-baris');
                            return (
                              <button
                                key={styleOpt.id}
                                type="button"
                                onClick={() =>
                                  setHookConfig({
                                    ...hookConfig,
                                    style: styleOpt.id as HookStyleType,
                                  })
                                }
                                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                                  isCur
                                    ? 'bg-neutral-900 border-lime-400 text-lime-400 ring-1 ring-lime-400/30'
                                    : 'bg-neutral-950/70 border-neutral-800/80 text-neutral-300 hover:border-neutral-700'
                                }`}
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-bold text-neutral-100">
                                    {styleOpt.title}
                                  </span>
                                  {isCur && <Check className="w-3.5 h-3.5 text-lime-400" />}
                                </div>
                                <p className="text-[11px] text-neutral-400 leading-tight">
                                  {styleOpt.desc}
                                </p>
                                <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-300 w-fit">
                                  {styleOpt.badge}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Teks Hook Custom (3 Baris / Multi-line) */}
                      {hookConfig.style !== 'default' ? (
                        <div className="space-y-3 bg-neutral-900/60 p-3.5 rounded-xl border border-neutral-800/80">
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-semibold text-neutral-200">
                              Teks Hook 3 Baris Kinetik
                            </label>
                            <button
                              type="button"
                              onClick={handleGenerateAiHooks}
                              disabled={isGeneratingHooks}
                              className="inline-flex items-center gap-1.5 text-xs text-lime-400 hover:text-lime-300 hover:underline cursor-pointer font-medium disabled:opacity-50"
                            >
                              {isGeneratingHooks ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isGeneratingHooks ? 'Meracik Formula Hook...' : '✨ Buat Auto Hook AI'}
                              </span>
                            </button>
                          </div>

                          {visibleHookSuggestions.length > 0 && (
                            <div className="bg-neutral-950/90 border border-neutral-800 rounded-xl p-3 space-y-2.5">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-mono text-neutral-400">
                                  Rekomendasi Hook AI ({hookSource}) — Klik untuk terapkan:
                                </span>
                                <span className="text-[10px] text-lime-400 font-mono">1-Klik Terapkan</span>
                              </div>
                              <div className="space-y-2">
                                {visibleHookSuggestions.map((h) => {
                                  const isApplied = Boolean(h.id) && hookConfig.selectedHookId === h.id;
                                  return (
                                    <button
                                      key={h.id}
                                      type="button"
                                      aria-pressed={isApplied}
                                      onClick={() => handleApplyAiHook(h)}
                                      className={`w-full text-left p-2.5 rounded-lg border transition-all cursor-pointer ${
                                        isApplied
                                          ? 'bg-lime-400/10 border-lime-400/60 ring-1 ring-lime-400/30'
                                          : 'bg-neutral-900/80 border-neutral-800 hover:border-neutral-700 hover:bg-neutral-800/60'
                                      }`}
                                    >
                                      <div className="flex items-center justify-between mb-1">
                                        <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-neutral-800 text-lime-300 border border-lime-400/20">
                                          {h.angle}
                                        </span>
                                        {isApplied && (
                                          <span className="text-[10px] font-mono text-lime-400 flex items-center gap-1">
                                            <Check className="w-3 h-3" /> Terpilih
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[10px] font-mono text-neutral-400 uppercase">
                                        [{h.line1}]
                                      </div>
                                      <div className="text-xs font-bold text-neutral-100">
                                        {h.line2}
                                      </div>
                                      <div className="text-[11px] text-neutral-400 italic">
                                        "{h.line3}"
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="grid grid-cols-1 gap-2.5">
                            <div>
                              <span className="text-[11px] text-neutral-400 font-mono block mb-1">
                                Baris 1: Mini Badge (Kategori / Teaser)
                              </span>
                              <input
                                type="text"
                                value={hookConfig.customText?.line1 ?? 'BONGKAR RAHASIA'}
                                onChange={(e) =>
                                  setHookConfig({
                                    ...hookConfig,
                                    selectedHookId: undefined,
                                    customText: {
                                      ...hookConfig.customText,
                                      line1: e.target.value,
                                    },
                                  })
                                }
                                placeholder="Contoh: BONGKAR RAHASIA"
                                className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                              />
                            </div>
                            <div>
                              <span className="text-[11px] text-neutral-400 font-mono block mb-1">
                                Baris 2: Judul Utama Highlight (Warna Terpilih)
                              </span>
                              <input
                                type="text"
                                value={hookConfig.customText?.line2 ?? titleInput}
                                onChange={(e) =>
                                  setHookConfig({
                                    ...hookConfig,
                                    selectedHookId: undefined,
                                    customText: {
                                      ...hookConfig.customText,
                                      line2: e.target.value,
                                    },
                                  })
                                }
                                placeholder="Contoh: CARA DAPAT 100 JUTA"
                                className="w-full px-3 py-2 text-xs font-bold bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                              />
                            </div>
                            <div>
                              <span className="text-[11px] text-neutral-400 font-mono block mb-1">
                                Baris 3: Sub-Hook / Ajakan Simak
                              </span>
                              <input
                                type="text"
                                value={hookConfig.customText?.line3 ?? 'wajib simak sampai habis!'}
                                onChange={(e) =>
                                  setHookConfig({
                                    ...hookConfig,
                                    selectedHookId: undefined,
                                    customText: {
                                      ...hookConfig.customText,
                                      line3: e.target.value,
                                    },
                                  })
                                }
                                placeholder="Contoh: wajib simak sampai habis!"
                                className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                              />
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 bg-neutral-900/60 p-3.5 rounded-xl border border-neutral-800/80">
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-semibold text-neutral-200">
                              Teks Kutipan Hook (TikTok Quote Card)
                            </label>
                            <button
                              type="button"
                              onClick={handleGenerateAiHooks}
                              disabled={isGeneratingHooks}
                              className="inline-flex items-center gap-1.5 text-xs text-lime-400 hover:text-lime-300 hover:underline cursor-pointer font-medium disabled:opacity-50"
                            >
                              {isGeneratingHooks ? (
                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Sparkles className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isGeneratingHooks ? 'Meracik Hook AI...' : '✨ Buat Auto Hook AI'}
                              </span>
                            </button>
                          </div>

                          {visibleHookSuggestions.length > 0 && (
                            <div className="bg-neutral-950/90 border border-neutral-800 rounded-xl p-3 space-y-2">
                              <span className="text-[11px] font-mono text-neutral-400 block">
                                Pilihan Formula Hook Viral ({hookSource}) — Klik untuk terapkan:
                              </span>
                              <div className="space-y-1.5">
                                {visibleHookSuggestions.map((h) => (
                                  <button
                                    key={h.id}
                                    type="button"
                                    aria-pressed={hookConfig.selectedHookId === h.id}
                                    onClick={() => handleApplyAiHook(h)}
                                    className={`w-full text-left p-2 rounded-lg text-xs text-neutral-200 transition-colors border cursor-pointer ${
                                      hookConfig.selectedHookId === h.id
                                        ? 'bg-lime-400/10 border-lime-400/60'
                                        : 'bg-neutral-900 hover:bg-neutral-800 border-neutral-800'
                                    }`}
                                  >
                                    <span className="text-[10px] text-lime-400 font-mono block mb-0.5">
                                      {h.angle}
                                    </span>
                                    "{h.default || `${h.line1}: ${h.line2}`}"
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}

                          <input
                            type="text"
                            value={hookConfig.customText?.default ?? titleInput}
                            onChange={(e) =>
                              setHookConfig({
                                ...hookConfig,
                                selectedHookId: undefined,
                                customText: {
                                  ...hookConfig.customText,
                                  default: e.target.value,
                                },
                              })
                            }
                            placeholder="Tulis kalimat hook penarik perhatian..."
                            className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                          />
                        </div>
                      )}

                      {/* Warna Aksen Hook & Posisi */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-neutral-300">
                            Warna Aksen Highlight Hook
                          </label>
                          <div className="flex items-center gap-2">
                            {[
                              { label: 'Lime Neon', hex: '#A3E635' },
                              { label: 'Yellow Pop', hex: '#FACC15' },
                              { label: 'Red Impact', hex: '#EF4444' },
                              { label: 'Cyan Glow', hex: '#06B6D4' },
                              { label: 'White', hex: '#FFFFFF' },
                            ].map((c) => (
                              <button
                                key={c.hex}
                                type="button"
                                title={c.label}
                                onClick={() =>
                                  setHookConfig({ ...hookConfig, primaryColorHex: c.hex })
                                }
                                className={`w-7 h-7 rounded-full border transition-all cursor-pointer ${
                                  (hookConfig.primaryColorHex || '#A3E635').toLowerCase() ===
                                  c.hex.toLowerCase()
                                    ? 'ring-2 ring-lime-400 ring-offset-2 ring-offset-neutral-950 scale-110 border-white'
                                    : 'border-white/20 hover:scale-105'
                                }`}
                                style={{ backgroundColor: c.hex }}
                              />
                            ))}
                            <input
                              type="color"
                              value={hookConfig.primaryColorHex || '#A3E635'}
                              onChange={(e) =>
                                setHookConfig({ ...hookConfig, primaryColorHex: e.target.value })
                              }
                              className="w-7 h-7 rounded-lg bg-transparent border border-neutral-700 cursor-pointer p-0.5 ml-1"
                              title="Pilih warna custom"
                            />
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="block text-xs font-semibold text-neutral-300">
                              Posisi Vertikal Hook
                            </label>
                            <span className="text-xs font-mono text-lime-400">
                              {Math.round((hookConfig.positionOffsetY ?? 0.32) * 100)}%
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.15}
                            max={0.75}
                            step={0.02}
                            value={hookConfig.positionOffsetY ?? 0.32}
                            onChange={(e) =>
                              setHookConfig({
                                ...hookConfig,
                                positionOffsetY: Number(e.target.value),
                              })
                            }
                            className="w-full accent-lime-400 cursor-pointer"
                          />
                        </div>
                      </div>

                      {/* Skala Ukuran Hook */}
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-center justify-between">
                          <label className="block text-xs font-semibold text-neutral-300">
                            Skala Ukuran Teks Hook
                          </label>
                          <span className="text-xs font-mono text-lime-400">
                            {(hookConfig.scale ?? 1.0).toFixed(1)}x
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.7}
                          max={1.5}
                          step={0.05}
                          value={hookConfig.scale ?? 1.0}
                          onChange={(e) =>
                            setHookConfig({
                              ...hookConfig,
                              scale: Number(e.target.value),
                            })
                          }
                          className="w-full accent-lime-400 cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. Preset Gaya Subtitle */}
                <div className="pt-2 space-y-3">
                  <label className="block text-xs font-semibold text-neutral-200">
                    Preset Gaya Subtitle Transkrip
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {(Object.keys(SUBTITLE_PRESETS) as SubtitlePresetId[]).map((presetKey) => {
                      const preset = SUBTITLE_PRESETS[presetKey];
                      const isSelected = subtitleStyle.presetName === presetKey;
                      return (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => setSubtitleStyle({ ...preset })}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col justify-between gap-2 ${
                            isSelected
                              ? 'bg-neutral-950 border-lime-400 text-lime-400 ring-1 ring-lime-400/20 shadow-sm'
                              : 'bg-neutral-950/40 border-neutral-800/80 text-neutral-300 hover:border-neutral-700 hover:bg-neutral-950/70'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                              style={{ backgroundColor: preset.highlightColor }}
                            />
                            <span className="text-xs font-bold uppercase tracking-wide truncate">
                              {presetKey.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="text-[11px] text-neutral-400 font-mono truncate">
                            {preset.fontSize}px · {preset.position}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-neutral-300">
                      Ukuran Huruf Subtitle ({subtitleStyle.fontSize}px)
                    </label>
                    <input
                      type="range"
                      min={14}
                      max={30}
                      value={subtitleStyle.fontSize}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          fontSize: Number(e.target.value),
                        })
                      }
                      className="w-full accent-lime-400 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-neutral-300">
                      Posisi Vertikal Subtitle
                    </label>
                    <select
                      value={subtitleStyle.position}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          position: e.target.value as 'bottom' | 'middle' | 'top',
                        })
                      }
                      className="w-full px-3.5 py-2 text-xs bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100"
                    >
                      <option value="bottom">Bawah (Safe Zone TikTok/Reels)</option>
                      <option value="middle">Tengah Layar</option>
                      <option value="top">Atas</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-neutral-300">
                      Warna Teks Utama
                    </label>
                    <input
                      type="color"
                      value={subtitleStyle.primaryColor}
                      onChange={(e) =>
                        setSubtitleStyle({ ...subtitleStyle, primaryColor: e.target.value })
                      }
                      className="w-full h-10 bg-neutral-950 border border-neutral-800/80 rounded-xl p-1.5 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-neutral-300">
                      Warna Highlight Karaoke
                    </label>
                    <input
                      type="color"
                      value={subtitleStyle.highlightColor}
                      onChange={(e) =>
                        setSubtitleStyle({ ...subtitleStyle, highlightColor: e.target.value })
                      }
                      className="w-full h-10 bg-neutral-950 border border-neutral-800/80 rounded-xl p-1.5 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-6 pt-3">
                  <label className="flex items-center gap-2.5 text-xs font-semibold text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subtitleStyle.karaokeEnabled}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          karaokeEnabled: e.target.checked,
                          mode: e.target.checked ? 'karaoke' : 'static',
                        })
                      }
                      className="accent-lime-400 w-4 h-4 rounded"
                    />
                    <span>Highlight Kata demi Kata (Karaoke)</span>
                  </label>

                  <label className="flex items-center gap-2.5 text-xs font-semibold text-neutral-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subtitleStyle.allCaps}
                      onChange={(e) =>
                        setSubtitleStyle({
                          ...subtitleStyle,
                          allCaps: e.target.checked,
                        })
                      }
                      className="accent-lime-400 w-4 h-4 rounded"
                    />
                    <span>Huruf Kapital Semua (ALL CAPS)</span>
                  </label>
                </div>

                {/* Animasi & Tipe Subtitle */}
                <div className="pt-4 border-t border-neutral-800/80 space-y-3">
                  <label className="block text-xs font-semibold text-neutral-200">
                    Mode Tampilan Animasi
                  </label>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { id: 'karaoke', label: 'Karaoke', desc: 'Sorot kata aktif' },
                      { id: 'cumulative', label: 'Cumulative', desc: 'Kata bertumpuk' },
                      { id: 'static', label: 'Statis', desc: 'Teks tetap' },
                    ].map((m) => {
                      const isCur = (subtitleStyle.mode || (subtitleStyle.karaokeEnabled ? 'karaoke' : 'static')) === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setSubtitleStyle({
                            ...subtitleStyle,
                            mode: m.id as any,
                            karaokeEnabled: m.id === 'karaoke',
                          })}
                          className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                            isCur
                              ? 'bg-neutral-950 border-lime-400 text-lime-400 font-semibold ring-1 ring-lime-400/20'
                              : 'bg-neutral-950/40 border-neutral-800/80 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-950/70'
                          }`}
                        >
                          <div className="text-xs font-bold">{m.label}</div>
                          <div className="text-xs text-neutral-400 mt-1">{m.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Watermark / Brand Handle Overlay */}
                <div className="pt-4 border-t border-neutral-800/80 space-y-4">
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2.5 text-xs font-semibold text-neutral-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={watermark.enabled}
                        onChange={(e) => setWatermark({ ...watermark, enabled: e.target.checked })}
                        className="accent-lime-400 w-4 h-4 rounded"
                      />
                      <span>Tampilkan Watermark / Brand Handle</span>
                    </label>
                    <span className="text-xs text-neutral-400 font-mono">Pojok Video</span>
                  </div>

                  {watermark.enabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-neutral-950/80 p-4 rounded-xl border border-neutral-800/80">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-neutral-400">Teks / Handle</label>
                        <input
                          type="text"
                          value={watermark.text || ''}
                          onChange={(e) => setWatermark({ ...watermark, text: e.target.value })}
                          placeholder="@username_anda"
                          className="w-full px-3 py-2 text-xs font-mono bg-neutral-900 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-neutral-400">Posisi</label>
                        <select
                          value={watermark.position || 'bottom-right'}
                          onChange={(e) => setWatermark({ ...watermark, position: e.target.value as any })}
                          className="w-full px-3 py-2 text-xs bg-neutral-900 border border-neutral-800 rounded-lg text-neutral-100"
                        >
                          <option value="bottom-right">Kanan Bawah</option>
                          <option value="bottom-left">Kiri Bawah</option>
                          <option value="top-right">Kanan Atas</option>
                          <option value="top-left">Kiri Atas</option>
                        </select>
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-medium text-neutral-400">
                          Transparansi ({Math.round((watermark.opacity || 0.8) * 100)}%)
                        </label>
                        <input
                          type="range"
                          min={0.2}
                          max={1.0}
                          step={0.05}
                          value={watermark.opacity || 0.8}
                          onChange={(e) => setWatermark({ ...watermark, opacity: Number(e.target.value) })}
                          className="w-full accent-lime-400 cursor-pointer"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB: AUDIO & B-ROLL OVERLAY */}
            {activeTab === 'audio_broll' && (
              <div className="space-y-6">
                {/* Background Music Selector */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-neutral-200 tracking-wide uppercase flex items-center gap-2">
                        <Music className="w-3.5 h-3.5 text-lime-400" />
                        <span>Musik Latar (Royalty-Free Loop)</span>
                      </h3>
                      <p className="text-[11px] text-neutral-400 mt-0.5">
                        Pilih musik latar bebas hak cipta untuk meningkatkan retensi penonton.
                      </p>
                    </div>
                    {audioMix.bgMusic && audioMix.bgMusic !== 'none' && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-lime-400/10 text-lime-400 border border-lime-400/30">
                        {audioMix.bgMusic.replace('_', ' ').toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { id: 'none', label: 'Tanpa Musik', desc: 'Audio Asli Bersih' },
                      { id: 'lofi_chill', label: 'Lo-Fi Chill', desc: 'Santai, Podcast, Tips' },
                      { id: 'tech_upbeat', label: 'Tech Upbeat', desc: 'Modern, Edukasi Cepat' },
                      { id: 'cinematic_ambient', label: 'Cinematic', desc: 'Inspirasi, Narasi Epik' },
                    ].map((track) => {
                      const isSel = (audioMix.bgMusic || 'none') === track.id;
                      return (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() =>
                            setAudioMix({
                              ...audioMix,
                              bgMusic: track.id as BgMusicTrack,
                            })
                          }
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            isSel
                              ? 'bg-neutral-950 border-lime-400 text-lime-400 font-semibold ring-1 ring-lime-400/20 shadow-sm'
                              : 'bg-neutral-950/40 border-neutral-800/80 text-neutral-400 hover:text-neutral-200 hover:bg-neutral-950/70'
                          }`}
                        >
                          <div className="text-xs font-bold truncate">{track.label}</div>
                          <div className="text-[10px] text-neutral-500 mt-1 truncate">{track.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Music Volume & Ducking Configuration */}
                {audioMix.bgMusic && audioMix.bgMusic !== 'none' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 bg-neutral-950/80 rounded-xl border border-neutral-800/80">
                    <div className="space-y-2">
                      <div className="flex justify-between items-center text-xs font-semibold text-neutral-300">
                        <span className="flex items-center gap-1.5">
                          <Volume2 className="w-3.5 h-3.5 text-neutral-400" />
                          <span>Volume Musik Latar</span>
                        </span>
                        <span className="font-mono text-lime-400">
                          {Math.round((audioMix.bgMusicVolume ?? 0.25) * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.8}
                        step={0.05}
                        value={audioMix.bgMusicVolume ?? 0.25}
                        onChange={(e) =>
                          setAudioMix({ ...audioMix, bgMusicVolume: Number(e.target.value) })
                        }
                        className="w-full accent-lime-400 cursor-pointer"
                      />
                      <p className="text-[10px] text-neutral-500">
                        Disarankan 20-30% agar suara narasi tetap terdengar paling jernih.
                      </p>
                    </div>

                    <div className="space-y-2 border-t sm:border-t-0 sm:border-l border-neutral-800/80 pt-3 sm:pt-0 sm:pl-4">
                      <label className="flex items-center justify-between cursor-pointer">
                        <span className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5 text-lime-400" />
                          <span>Smart Audio Ducking</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={audioMix.audioDucking ?? true}
                          onChange={(e) =>
                            setAudioMix({ ...audioMix, audioDucking: e.target.checked })
                          }
                          className="accent-lime-400 w-4 h-4 rounded cursor-pointer"
                        />
                      </label>
                      <p className="text-[11px] text-neutral-400 leading-relaxed">
                        FFmpeg otomatis menurunkan volume musik ke <span className="text-lime-400 font-mono">-18dB</span> saat pembicara bicara dan kembali naik saat jeda hening.
                      </p>
                    </div>
                  </div>
                )}

                {/* Auto B-Roll Cutaway Overlay */}
                <div className="pt-4 border-t border-neutral-800/80 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-neutral-200 tracking-wide uppercase flex items-center gap-2">
                        <Video className="w-3.5 h-3.5 text-lime-400" />
                        <span>Auto B-Roll &amp; Visual Cutaways</span>
                      </h3>
                      <p className="text-[11px] text-neutral-400 mt-0.5">
                        Menyisipkan klip visual tambahan (b-roll cutaway) untuk memperkuat pesan dan mencegah penonton bosan.
                      </p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={brollConfig.enabled}
                        onChange={(e) =>
                          setBrollConfig({ ...brollConfig, enabled: e.target.checked })
                        }
                        className="sr-only peer"
                      />
                      <div className="w-11 h-6 bg-neutral-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-neutral-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-lime-400"></div>
                    </label>
                  </div>

                  {brollConfig.enabled && (
                    <div className="space-y-4 p-4 bg-neutral-950/80 rounded-xl border border-neutral-800/80">
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-neutral-300">
                          Frekuensi Sisipan Cutaway
                        </label>
                        <div className="grid grid-cols-3 gap-2.5">
                          {[
                            { id: 'low', label: 'Minimal', desc: '1 cutaway per klip' },
                            { id: 'medium', label: 'Seimbang', desc: 'Tiap 10-15 detik' },
                            { id: 'high', label: 'Dinamis', desc: 'Tiap 5-8 detik' },
                          ].map((freq) => {
                            const isFreq = (brollConfig.frequency || 'medium') === freq.id;
                            return (
                              <button
                                key={freq.id}
                                type="button"
                                onClick={() =>
                                  setBrollConfig({ ...brollConfig, frequency: freq.id as any })
                                }
                                className={`p-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                                  isFreq
                                    ? 'bg-neutral-900 border-lime-400 text-lime-400 font-semibold'
                                    : 'bg-neutral-950 border-neutral-800 text-neutral-400 hover:text-white'
                                }`}
                              >
                                <div className="text-xs font-semibold">{freq.label}</div>
                                <div className="text-[10px] text-neutral-500">{freq.desc}</div>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-2 border-t border-neutral-900 flex items-center justify-between text-[11px] text-neutral-400">
                        <span>Pustaka B-Roll Terpasang:</span>
                        <span className="font-mono text-lime-400">Teknologi, Finansial, Pertumbuhan Startup</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Transition Sound FX */}
                <div className="pt-4 border-t border-neutral-800/80 flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-semibold text-neutral-200">
                      Sound FX Whoosh / Ding Transition
                    </h4>
                    <p className="text-[11px] text-neutral-400">
                      Efek suara gesekan halus saat kalimat pembuka (hook) atau segmen berpindah.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={audioMix.soundFx ?? false}
                    onChange={(e) => setAudioMix({ ...audioMix, soundFx: e.target.checked })}
                    className="accent-lime-400 w-4 h-4 rounded cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* TAB: AI VIRAL CAPTION & HASHTAG GENERATOR (CREATIVE ANGLES & ANTI-PARROTING) */}
            {activeTab === 'social_copy' && (
              <div className="space-y-6">
                {/* Header & Generate Button */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-neutral-800/80 pb-4">
                  <div>
                    <h3 className="text-xs font-bold text-neutral-200 tracking-wide uppercase flex items-center gap-2">
                      <Flame className="w-3.5 h-3.5 text-lime-400" />
                      <span>Generator Caption &amp; Tagar AI Cerdas</span>
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-lime-400/10 text-lime-400 border border-lime-400/30">
                        {aiGeneratedMetadata?.generatedBy === 'gemini' ? 'Gemini AI' : 'Creative Angle Engine'}
                      </span>
                    </h3>
                    <p className="text-[11px] text-neutral-400 mt-0.5">
                      Caption pelengkap bernilai tinggi yang relate dengan video tanpa mengulang transkrip kata-demi-kata.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleGenerateCreativeCopy()}
                    disabled={isGeneratingCopy}
                    className="flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded-xl transition-all cursor-pointer shadow-sm shadow-lime-400/20 shrink-0"
                  >
                    <Sparkles className={`w-3.5 h-3.5 text-neutral-950 ${isGeneratingCopy ? 'animate-spin' : ''}`} />
                    <span>{isGeneratingCopy ? 'Menganalisis Konteks...' : 'Buat Ulang dengan AI'}</span>
                  </button>
                </div>

                {/* Creative Angle Selector */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-neutral-300">
                    <span>Pilih Sudut Pandang Copywriting (Creative Angle):</span>
                    <span className="text-[11px] font-mono text-neutral-500">Klik sudut pandang untuk mengubah pendekatan</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                    {[
                      {
                        id: 'curiosity_hook',
                        icon: '💡',
                        title: 'Rasa Ingin Tahu',
                        desc: 'Patahkan mitos & curiosity gap',
                      },
                      {
                        id: 'relatable_story',
                        icon: '📖',
                        title: 'Cerita & Empati',
                        desc: 'Relatable dengan masalah nyata',
                      },
                      {
                        id: 'actionable_checklist',
                        icon: '⚡',
                        title: 'Rangkuman Aksi',
                        desc: '3 langkah praktis takeaways',
                      },
                      {
                        id: 'debate_starter',
                        icon: '🔥',
                        title: 'Diskusi & Debat',
                        desc: 'Pancing komentar & interaksi',
                      },
                    ].map((angle) => {
                      const isSel = creativeAngle === angle.id;
                      return (
                        <button
                          key={angle.id}
                          type="button"
                          onClick={() => {
                            setCreativeAngle(angle.id as CreativeAngle);
                            handleGenerateCreativeCopy(angle.id as CreativeAngle);
                          }}
                          className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                            isSel
                              ? 'bg-neutral-950 border-lime-400 text-lime-400 ring-1 ring-lime-400/20 shadow-sm'
                              : 'bg-neutral-950/40 border-neutral-800/80 text-neutral-400 hover:text-white hover:bg-neutral-950/70'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-bold truncate">
                            <span>{angle.icon}</span>
                            <span>{angle.title}</span>
                          </div>
                          <div className="text-[10px] text-neutral-500 mt-1 truncate">{angle.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Custom Instructions Input */}
                <div className="p-3 bg-neutral-950/60 border border-neutral-800/80 rounded-xl space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-neutral-400">
                    <span className="font-semibold">Instruksi Khusus untuk AI (Opsional):</span>
                    <span className="text-[10px] text-neutral-500">Contoh: "Gaya santai Jaksel", "Fokus pemula", dll.</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={customInstructions}
                      onChange={(e) => setCustomInstructions(e.target.value)}
                      placeholder="Ketik instruksi tambahan untuk menyelaraskan gaya penulisan..."
                      className="flex-1 px-3 py-1.5 text-xs bg-neutral-900 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400 font-sans"
                    />
                    <button
                      type="button"
                      onClick={() => handleGenerateCreativeCopy()}
                      disabled={isGeneratingCopy}
                      className="px-3 py-1.5 text-xs font-semibold text-neutral-300 bg-neutral-800 hover:bg-neutral-700 hover:text-white rounded-lg transition-colors cursor-pointer shrink-0"
                    >
                      Terapkan
                    </button>
                  </div>
                </div>

                {/* Platform Selector Tabs */}
                <div className="flex items-center justify-between pt-2">
                  <span className="text-xs font-semibold text-neutral-300">Format Target Platform:</span>
                  <div className="flex items-center gap-1.5 bg-neutral-950 p-1 rounded-xl border border-neutral-800">
                    {[
                      { id: 'tiktok', label: 'TikTok' },
                      { id: 'reels', label: 'Reels' },
                      { id: 'shorts', label: 'Shorts' },
                    ].map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSocialPlatform(p.id as any)}
                        className={`px-3 py-1 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
                          socialPlatform === p.id
                            ? 'bg-lime-400 text-neutral-950 shadow-sm'
                            : 'text-neutral-400 hover:text-white'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Generated Platform Copy */}
                {(() => {
                  const clipTitle = titleInput || activeClip.titleId || 'Klip Edukasi Menarik';
                  let fullText = '';
                  let hashtags: string[] = [];

                  if (aiGeneratedMetadata) {
                    hashtags = aiGeneratedMetadata.hashtags || [];
                    if (socialPlatform === 'tiktok') {
                      fullText = aiGeneratedMetadata.tiktokCaption;
                    } else if (socialPlatform === 'reels') {
                      fullText = aiGeneratedMetadata.instagramCaption;
                    } else {
                      fullText = `${aiGeneratedMetadata.youtubeTitle}\n\n${aiGeneratedMetadata.youtubeDescription}`;
                    }
                  } else {
                    // Smart fallback based on selected creativeAngle
                    const topicWord = clipTitle.split(/\s+/).slice(0, 3).join(' ');
                    if (creativeAngle === 'curiosity_hook') {
                      if (socialPlatform === 'tiktok') {
                        fullText = `🔥 Banyak yang salah paham soal ${topicWord}! Jangan lakukan kesalahan ini kalau mau hasil maksimal. Simak pembahasannya sampai habis! 👀\n\nKira-kira kamu pernah ngalamin hal yang sama? Drop cerita kamu di bawah! 👇\n\n#fyp #serunyabelajar #tipsandtricks #klipinai`;
                      } else if (socialPlatform === 'reels') {
                        fullText = `💡 RAHASIA DI BALIK ${topicWord.toUpperCase()}\n\nBanyak orang terjebak di pola yang sama tanpa sadar kalau kuncinya bukan kerja keras tanpa arah, tapi pemahaman mendalam atas hal ini.\n\n📌 Simpan postingan ini biar ga lupa dan bagikan ke teman yang butuh baca ini! 🚀\n\n#reelsindonesia #kontenkreator #mindset #produktif #klipinai`;
                      } else {
                        fullText = `${clipTitle} #Shorts\n\nPembahasan penting seputar ${topicWord} yang sering dilewatkan orang banyak.\n\nLike & Subscribe untuk wawasan penting berikutnya! 🔔\n\n#shorts #trending #klipinai`;
                      }
                    } else if (creativeAngle === 'relatable_story') {
                      if (socialPlatform === 'tiktok') {
                        fullText = `💭 Pernah ga ngerasa udah usaha mati-matian tapi hasilnya stuck? Video ini ngena banget buat kamu yang lagi di fase ini.\n\nKira-kira siapa yang lagi ngerasain hal serupa? Drop komen ya! 👇\n\n#fyp #relatebanget #mindset #klipinai`;
                      } else if (socialPlatform === 'reels') {
                        fullText = `✨ JANGAN MENYERAH DI FASE INI\n\nKadang yang bikin kita lelah bukan perjalanannya, tapi ekspektasi instan yang membebani pikiran. Poin di video di atas jadi pengingat berharga buat kita semua.\n\n📌 Bagikan ke orang terdekatmu sebagai penyemangat hari ini!\n\n#reelsindonesia #ceritahidup #motivasiharian #klipinai`;
                      } else {
                        fullText = `Relate Banget: ${clipTitle} #Shorts\n\nRefleksi penting untuk kita semua yang sedang berjuang mencapai tujuan.\n\n#shorts #inspirasi #klipinai`;
                      }
                    } else if (creativeAngle === 'actionable_checklist') {
                      if (socialPlatform === 'tiktok') {
                        fullText = `⚡ 3 Langkah Praktis setelah nonton video ini:\n1. Evaluasi prosesmu\n2. Terapkan prinsip utama\n3. Lakukan konsisten tiap hari\n\nNomor berapa yang mau kamu mulai duluan? Tulis di komen! 👇\n\n#fyp #carasukses #belajarbisnis #klipinai`;
                      } else if (socialPlatform === 'reels') {
                        fullText = `✅ CHECKLIST TINDAKAN HARI INI:\n\n1️⃣ Mulai dari hal kecil yang paling berdampak\n2️⃣ Hindari distraksi yang tidak relevan\n3️⃣ Ukur progress setiap akhir pekan\n\n📌 Simpan panduan ringkas ini agar bisa kamu jadikan acuan harian!\n\n#reelsindonesia #langkahpraktis #tips #produktif #klipinai`;
                      } else {
                        fullText = `Panduan Aksi: ${clipTitle} #Shorts\n\nLangkah konkret yang bisa langsung kamu terapkan mulai hari ini.\n\n#shorts #edukasi #klipinai`;
                      }
                    } else {
                      // debate_starter
                      if (socialPlatform === 'tiktok') {
                        fullText = `👀 Kalian di tim mana: Cara Lama atau Cara Baru seperti di video ini? Drop argumen kalian di kolom komentar ya! 👇\n\n#fyp #debatkreator #opini #klipinai`;
                      } else if (socialPlatform === 'reels') {
                        fullText = `🗣️ MENURUT KALIAN GIMANA?\n\nAda dua pandangan berbeda soal topik ini. Sebagian setuju pendekatan A, sebagian lagi yakin pendekatan B lebih efektif jangka panjang.\n\nTulis pendapat dan pengalamanmu di komentar, yuk diskusi bareng! 💬\n\n#reelsindonesia #diskusi #perspektif #klipinai`;
                      } else {
                        fullText = `Dilema Menarik: ${clipTitle} #Shorts\n\nBagaimana pandanganmu tentang pembahasan ini? Tulis di komentar!\n\n#shorts #diskusi #klipinai`;
                      }
                    }
                    hashtags = ['#fyp', '#reelsindonesia', '#shorts', '#klipinai', '#kreatorindonesia'];
                  }

                  const handleCopy = async (text: string, key: string) => {
                    try {
                      await navigator.clipboard.writeText(text);
                      setCopiedKey(key);
                      setTimeout(() => setCopiedKey(null), 2500);
                      showToast('Teks berhasil disalin ke clipboard!');
                    } catch {
                      showToast('Gagal menyalin secara otomatis');
                    }
                  };

                  return (
                    <div className="space-y-4">
                      {/* Copy Preview Box */}
                      <div className="p-4 bg-neutral-950 border border-neutral-800 rounded-xl space-y-3 font-sans">
                        <div className="flex items-center justify-between text-xs text-neutral-400 border-b border-neutral-900 pb-2">
                          <span className="font-mono text-lime-400">
                            Pratinjau Format {socialPlatform.toUpperCase()}
                          </span>
                          <span className="font-mono text-neutral-500">
                            {fullText.length} karakter
                          </span>
                        </div>
                        <div className="text-xs text-neutral-200 whitespace-pre-wrap leading-relaxed max-h-56 overflow-y-auto pr-2">
                          {fullText}
                        </div>
                      </div>

                      {/* Action Buttons */}
                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleCopy(fullText, 'full')}
                          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-all cursor-pointer shadow-sm shadow-lime-400/20"
                        >
                          {copiedKey === 'full' ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 text-neutral-950" />
                              <span>Tersalin ke Clipboard!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-neutral-950" />
                              <span>Salin Seluruh Caption &amp; Tag</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopy(hashtags.join(' '), 'tags')}
                          className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-300 bg-neutral-900 border border-neutral-800 hover:border-neutral-700 hover:text-white rounded-xl transition-all cursor-pointer"
                        >
                          {copiedKey === 'tags' ? (
                            <>
                              <CheckCheck className="w-3.5 h-3.5 text-lime-400" />
                              <span>Tag Tersalin!</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5 text-neutral-400" />
                              <span>Salin Tag Saja</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => setShowSocialModal(true)}
                          className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-neutral-300 bg-neutral-900 border border-neutral-800 hover:border-lime-400/50 hover:text-white rounded-xl transition-all cursor-pointer ml-auto"
                        >
                          <Share2 className="w-3.5 h-3.5 text-lime-400" />
                          <span>Jadwalkan di AI Studio</span>
                        </button>
                      </div>

                      {/* Hashtag Badges */}
                      <div className="p-3 bg-neutral-950/60 border border-neutral-800/80 rounded-xl space-y-1.5">
                        <div className="text-[11px] font-semibold text-neutral-400">Target Hashtag Bertingkat (Niche &amp; Algoritma):</div>
                        <div className="flex flex-wrap gap-1.5">
                          {hashtags.map((tag, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-neutral-900 border border-neutral-800 text-[11px] font-mono text-lime-400/90"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* TAB: CAMPAIGN BRIEF & COMPLIANCE STUDIO */}
            {activeTab === 'campaign_compliance' && (
              <div className="space-y-6">
                {/* Header & Brief Linker */}
                <div className="bg-neutral-950/80 border border-neutral-800 p-4 rounded-xl space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-lime-400" />
                        <h4 className="text-xs font-bold text-white uppercase tracking-wider">
                          Campaign Brief &amp; Content Compliance
                        </h4>
                      </div>
                      <p className="text-[11px] text-neutral-400 mt-0.5">
                        Audit kepatuhan klip terhadap seluruh ketentuan campaign kreator (durasi, narasi, tagar, &amp; larangan).
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleEvaluateCompliance()}
                        disabled={isEvaluatingCompliance || !activeBrief}
                        className="px-3.5 py-1.5 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 text-neutral-950 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                      >
                        {isEvaluatingCompliance ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>Mengaudit...</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Audit Kepatuhan Klip</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Brief Switcher */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-neutral-900">
                    <span className="text-xs text-neutral-400 shrink-0">Brief Kampanye:</span>
                    <select
                      value={activeBrief?.id || ''}
                      onChange={(e) => {
                        const bId = e.target.value;
                        const found = availableBriefs.find((b) => b.id === bId) || null;
                        setActiveBrief(found);
                        setCampaignCaptions(null);
                        if (!project.isDemo) {
                          // Persist the link so it survives refresh and drives later AI runs.
                          onProjectMutation(() => api.linkCampaignBrief(project.id, found ? found.id : null)).catch(
                            (err) => showToast(`Gagal menautkan brief: ${err?.message || 'Kesalahan'}`)
                          );
                        }
                      }}
                      className="flex-1 bg-neutral-900 border border-neutral-800 text-xs text-slate-200 px-3 py-1.5 rounded-lg focus:outline-none focus:border-lime-400/50"
                    >
                      <option value="">-- Pilih Campaign Brief untuk Diaudit --</option>
                      {availableBriefs.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.campaignName} {b.brandName ? `(${b.brandName})` : ''}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => onNavigate('campaigns')}
                      className="text-xs text-lime-400 hover:underline px-2 py-1 cursor-pointer shrink-0"
                    >
                      + Kelola Brief
                    </button>
                  </div>
                </div>

                {/* Compliance Report View */}
                {!activeBrief ? (
                  <div className="p-8 text-center bg-neutral-950/40 rounded-xl border border-neutral-800/60">
                    <ShieldAlert className="w-8 h-8 text-neutral-500 mx-auto mb-2" />
                    <p className="text-xs text-neutral-300 font-medium">Belum Ada Campaign Brief Tertaut</p>
                    <p className="text-[11px] text-neutral-500 mt-1 max-w-sm mx-auto">
                      Pilih salah satu brief di atas atau buat brief baru untuk menjalankan audit kepatuhan otomatis.
                    </p>
                  </div>
                ) : (
                  <>
                    {/* Diagnostics & Brief Snapshot Card */}
                    <div className="bg-neutral-950 p-4 rounded-xl border border-neutral-800 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-neutral-900 pb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-lime-400/10 text-lime-400 border border-lime-400/20 font-bold">
                            DIAGNOSTIK KONTEKS BRIEF
                          </span>
                          <span className="text-xs font-semibold text-white">
                            v{project.campaignBriefSnapshot?.version || activeBrief.version || 1}
                          </span>
                          <span className="text-[11px] text-neutral-400 truncate max-w-xs">
                            ({activeBrief.campaignName})
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded font-mono font-medium border flex items-center gap-1 ${
                              activeBrief.isConfirmed
                                ? 'bg-lime-400/15 text-lime-400 border-lime-400/30'
                                : 'bg-amber-400/15 text-amber-300 border-amber-400/30'
                            }`}
                          >
                            {activeBrief.isConfirmed ? <CheckCircle2 className="w-3 h-3" /> : <AlertTriangle className="w-3 h-3" />}
                            <span>{activeBrief.isConfirmed ? 'Terkonfirmasi' : 'Perlu Konfirmasi'}</span>
                          </span>
                        </div>
                      </div>

                      {/* Transcript Grounding Evidence */}
                      {activeClip.briefGrounding && (
                        <div className="space-y-1.5 text-xs">
                          <span className="text-[10px] font-mono uppercase text-neutral-400 block">
                            Bukti Grounding Transkrip Klip:
                          </span>
                          {activeClip.briefGrounding.isGrounded ? (
                            <div className="p-2.5 rounded-lg bg-emerald-950/20 border border-emerald-500/30 space-y-1">
                              <div className="flex items-center gap-1.5 text-emerald-400 font-semibold text-[11px]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Klip terbukti membahas materi narasi wajib:</span>
                              </div>
                              <ul className="space-y-1 text-[11px] text-neutral-300 pl-1">
                                {activeClip.briefGrounding.matchedNarratives.map((m, idx) => (
                                  <li key={idx}>
                                    <strong className="text-white">{m.rule}:</strong>
                                    <span className="italic text-neutral-400 block pl-2 mt-0.5">
                                      "{m.transcriptQuote}" (⏱️ {m.timestamp[0].toFixed(1)}s - {m.timestamp[1].toFixed(1)}s)
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : (
                            <div className="p-2.5 rounded-lg bg-amber-950/20 border border-amber-500/30 text-amber-200 space-y-1">
                              <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-[11px]">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                <span>Klip Umum (Tidak Membahas Narasi Wajib Brief)</span>
                              </div>
                              {activeClip.briefGrounding.warning && (
                                <p className="text-[11px] text-amber-200/90 leading-relaxed">
                                  {activeClip.briefGrounding.warning}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Brief Conflicts Warning */}
                      {(activeBrief.ambiguitiesOrConflicts || []).length > 0 && (
                        <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-amber-200 text-xs space-y-1">
                          <div className="flex items-center gap-1.5 font-semibold text-amber-300 text-[11px]">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Peringatan Konflik Aturan:</span>
                          </div>
                          <ul className="list-disc list-inside space-y-0.5 text-[11px] text-amber-200/80 pl-1">
                            {activeBrief.ambiguitiesOrConflicts.map((c, idx) => (
                              <li key={idx}>{c}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>

                    {/* Compliance Overview Cards */}
                    {activeClip.complianceReport && activeClip.complianceReport.campaignBriefId === activeBrief.id ? (
                      <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl">
                            <span className="text-[10px] text-neutral-500 uppercase font-mono font-semibold">
                              Status Kepatuhan
                            </span>
                            <div className="mt-1 flex items-center gap-1.5">
                              {activeClip.complianceReport.overallStatus === 'PASS' && (
                                <>
                                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                                  <span className="text-sm font-bold text-emerald-400">LOLOS (PASS)</span>
                                </>
                              )}
                              {activeClip.complianceReport.overallStatus === 'NEEDS_REVIEW' && (
                                <>
                                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                                  <span className="text-sm font-bold text-amber-400">BUTUH TINJAUAN</span>
                                </>
                              )}
                              {activeClip.complianceReport.overallStatus === 'FAIL' && (
                                <>
                                  <XCircle className="w-4 h-4 text-rose-400" />
                                  <span className="text-sm font-bold text-rose-400">TIDAK LOLOS</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl">
                            <span className="text-[10px] text-neutral-500 uppercase font-mono font-semibold">
                              Skor Kepatuhan
                            </span>
                            <div className="mt-1 flex items-baseline gap-1">
                              <span className="text-xl font-bold font-mono text-lime-400">
                                {activeClip.complianceReport.overallScore}%
                              </span>
                              <span className="text-[10px] text-neutral-500">kesesuaian brief</span>
                            </div>
                          </div>

                          <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl">
                            <span className="text-[10px] text-neutral-500 uppercase font-mono font-semibold">
                              Aturan Terpenuhi
                            </span>
                            <div className="mt-1 flex items-baseline gap-1">
                              <span className="text-xl font-bold font-mono text-emerald-400">
                                {activeClip.complianceReport.passedCount}
                              </span>
                              <span className="text-[10px] text-neutral-500">
                                dari {activeClip.complianceReport.checks.length} checks
                              </span>
                            </div>
                          </div>

                          <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl">
                            <span className="text-[10px] text-neutral-500 uppercase font-mono font-semibold">
                              Catatan Revisi
                            </span>
                            <div className="mt-1 flex items-baseline gap-1">
                              <span className="text-xl font-bold font-mono text-amber-400">
                                {activeClip.complianceReport.reviewCount + activeClip.complianceReport.failedCount}
                              </span>
                              <span className="text-[10px] text-neutral-500">butuh perbaikan</span>
                            </div>
                          </div>
                        </div>

                        {/* Checklist Details */}
                        <div className="space-y-2">
                          <h4 className="text-xs font-semibold text-neutral-300">
                            Checklist Rincian Audit Kepatuhan:
                          </h4>
                          <div className="space-y-2">
                            {activeClip.complianceReport.checks.map((check, idx) => (
                              <div
                                key={idx}
                                className={`p-3 rounded-xl border text-xs space-y-1.5 transition-all ${
                                  check.status === 'PASS'
                                    ? 'bg-neutral-950/40 border-neutral-800/80'
                                    : check.status === 'NEEDS_REVIEW'
                                    ? 'bg-amber-500/5 border-amber-500/30'
                                    : 'bg-rose-500/5 border-rose-500/30'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    {check.status === 'PASS' && (
                                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                                    )}
                                    {check.status === 'NEEDS_REVIEW' && (
                                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                                    )}
                                    {check.status === 'FAIL' && (
                                      <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                                    )}
                                    <span className="font-semibold text-neutral-100">{check.ruleName}</span>
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-900 border border-neutral-800 font-mono text-neutral-400 uppercase">
                                      {check.verifiedBy === 'deterministic' ? 'Deterministik' : 'Analisis AI'}
                                    </span>
                                  </div>

                                  {check.timestampRange && (
                                    <button
                                      type="button"
                                      onClick={() => setCurrentTime(check.timestampRange![0])}
                                      className="text-[10px] font-mono text-lime-400 hover:underline bg-lime-400/10 px-2 py-0.5 rounded shrink-0 cursor-pointer"
                                      title="Lompat ke detik ini pada video"
                                    >
                                      ⏱️ {check.timestampRange[0].toFixed(1)}s - {check.timestampRange[1].toFixed(1)}s
                                    </button>
                                  )}
                                </div>

                                <p className="text-neutral-400 pl-6 leading-relaxed text-[11px]">
                                  {check.evidence}
                                </p>

                                {check.recommendation && (
                                  <div className="ml-6 p-2 bg-neutral-900/80 border border-amber-500/20 rounded-lg text-amber-300/90 text-[11px]">
                                    💡 <strong>Saran Perbaikan:</strong> {check.recommendation}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-6 text-center bg-neutral-950/60 rounded-xl border border-neutral-800">
                        <p className="text-xs text-neutral-400">
                          Klip ini belum diaudit terhadap brief "{activeBrief.campaignName}".
                        </p>
                        <button
                          type="button"
                          onClick={() => handleEvaluateCompliance()}
                          disabled={isEvaluatingCompliance}
                          className="mt-3 px-4 py-1.5 bg-lime-400 text-neutral-950 text-xs font-bold rounded-lg cursor-pointer"
                        >
                          Mulai Audit Sekarang
                        </button>
                      </div>
                    )}

                    {/* Campaign Caption Generator Studio */}
                    <div className="pt-4 border-t border-neutral-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="text-xs font-bold text-white flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                            <span>Campaign Caption Generator (Patuh Brief)</span>
                          </h4>
                          <p className="text-[11px] text-neutral-400 mt-0.5">
                            Menghasilkan caption dengan opening hook wajib, mention resmi, dan tagar wajib yang terpisah rapi.
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={handleGenerateCampaignCaption}
                          disabled={isGeneratingCampaignCaption}
                          className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-lime-400 text-xs font-semibold rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          {isGeneratingCampaignCaption ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>{campaignCaptions ? 'Regenerate Caption' : 'Buat Caption Kampanye'}</span>
                        </button>
                      </div>

                      {/* Platform selector */}
                      <div className="flex items-center gap-1.5 bg-neutral-950 p-1 rounded-xl border border-neutral-800 max-w-sm">
                        {(['tiktok', 'instagram', 'youtube', 'threads'] as const).map((plat) => (
                          <button
                            key={plat}
                            type="button"
                            onClick={() => setCampaignCaptionPlatform(plat)}
                            className={`flex-1 py-1 text-[11px] font-semibold rounded-lg capitalize transition-colors cursor-pointer ${
                              campaignCaptionPlatform === plat
                                ? 'bg-neutral-800 text-lime-400 border border-neutral-700/80 shadow-sm'
                                : 'text-neutral-400 hover:text-white'
                            }`}
                          >
                            {plat}
                          </button>
                        ))}
                      </div>

                      {/* Caption Editor & Compliance Box */}
                      {(campaignCaptions || customCaptions[campaignCaptionPlatform]) && (
                        <div className="space-y-3">
                          {(() => {
                            const currentText =
                              customCaptions[campaignCaptionPlatform] ??
                              campaignCaptions?.[campaignCaptionPlatform]?.fullCaption ??
                              '';
                            const currentComp = captionCompliance[campaignCaptionPlatform];
                            return (
                              <div className="p-3.5 bg-neutral-950 border border-neutral-800 rounded-xl space-y-3">
                                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                                  <span className="font-semibold text-lime-400 capitalize">
                                    Editor Caption {campaignCaptionPlatform} ({currentText.length} Karakter)
                                  </span>
                                  {currentComp && (
                                    <span
                                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase ${
                                        currentComp.overallStatus === 'PASS'
                                          ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                                          : 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                                      }`}
                                    >
                                      {currentComp.overallStatus === 'PASS' ? '✓ 100% Patuh Brief' : '✕ Melanggar Aturan Brief'}
                                    </span>
                                  )}
                                </div>

                                <textarea
                                  rows={5}
                                  value={currentText}
                                  onChange={(e) =>
                                    setCustomCaptions((prev) => ({
                                      ...prev,
                                      [campaignCaptionPlatform]: e.target.value,
                                    }))
                                  }
                                  placeholder="Tulis atau edit caption kampanye di sini..."
                                  className="w-full bg-neutral-900 border border-neutral-800 rounded-lg p-2.5 text-xs text-neutral-200 font-sans leading-relaxed focus:outline-none focus:border-lime-400/80 resize-y"
                                />

                                {currentComp && Array.isArray(currentComp.checks) && currentComp.checks.length > 0 && (
                                  <div className="space-y-1.5 pt-1">
                                    <span className="text-[10px] font-mono text-neutral-500 uppercase block">
                                      Hasil Validasi Aturan Wajib:
                                    </span>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                      {currentComp.checks.map((ck: any, idx: number) => (
                                        <div
                                          key={idx}
                                          className={`text-[11px] px-2.5 py-1.5 rounded-lg border flex items-center justify-between ${
                                            ck.status === 'PASS'
                                              ? 'bg-emerald-950/30 border-emerald-800/40 text-emerald-300'
                                              : 'bg-rose-950/30 border-rose-800/40 text-rose-300'
                                          }`}
                                        >
                                          <span className="font-medium truncate mr-2">{ck.ruleName}</span>
                                          <span className="text-[10px] font-mono shrink-0">
                                            {ck.status === 'PASS' ? '✓ Lulus' : '✕ Kurang'}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                    {currentComp.problems && currentComp.problems.length > 0 && (
                                      <div className="mt-1 text-[11px] text-rose-400 bg-rose-950/40 border border-rose-900/50 p-2 rounded-lg space-y-0.5">
                                        {currentComp.problems.map((p: string, i: number) => (
                                          <div key={i}>• {p}</div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}

                                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-neutral-900">
                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={handleCheckCaption}
                                      disabled={isCheckingCaption}
                                      className="px-3 py-1.5 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      {isCheckingCaption ? (
                                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-lime-400" />
                                      ) : (
                                        <ShieldCheck className="w-3.5 h-3.5 text-lime-400" />
                                      )}
                                      <span>Audit Kepatuhan Teks</span>
                                    </button>

                                    <button
                                      type="button"
                                      onClick={handleSaveEditedCaption}
                                      disabled={isSavingCaption}
                                      className="px-3 py-1.5 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-neutral-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      {isSavingCaption ? (
                                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-lime-400" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5 text-lime-400" />
                                      )}
                                      <span>Simpan Caption</span>
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        navigator.clipboard.writeText(currentText);
                                        setCopiedCampaignCaption(true);
                                        setTimeout(() => setCopiedCampaignCaption(false), 2000);
                                      }}
                                      className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 text-xs font-semibold text-neutral-200 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      {copiedCampaignCaption ? (
                                        <>
                                          <CheckCheck className="w-3.5 h-3.5 text-lime-400" />
                                          <span>Tersalin!</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3.5 h-3.5 text-neutral-400" />
                                          <span>Salin Teks</span>
                                        </>
                                      )}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => onNavigate('publishing')}
                                      className="px-3 py-1.5 bg-lime-400/15 hover:bg-lime-400/25 text-lime-400 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                                    >
                                      <Share2 className="w-3.5 h-3.5" />
                                      <span>Jadwalkan di Publishing Studio</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 4: EDITABLE TRANSCRIPT */}
            {activeTab === 'transcript' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Klik waktu untuk melompat ke detik tersebut, atau sunting ejaan Bahasa Indonesia secara langsung.
                  </p>
                </div>

                <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                  {localTranscript.map((seg, idx) => {
                    const isWithinClip =
                      seg.end >= startTimeInput && seg.start <= endTimeInput;
                    return (
                      <div
                        key={seg.id}
                        className={`p-4 rounded-xl border space-y-2 transition-colors ${
                          isWithinClip
                            ? 'bg-neutral-950/80 border-neutral-800/80'
                            : 'bg-neutral-950/30 border-neutral-900 opacity-50'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-mono">
                          <button
                            type="button"
                            onClick={() => setCurrentTime(seg.start)}
                            className="text-lime-400 hover:underline cursor-pointer tabular-nums font-semibold"
                          >
                            [{seg.start.toFixed(1)}s – {seg.end.toFixed(1)}s]
                          </button>
                          <span className="text-neutral-400 text-xs">
                            {isWithinClip ? 'Aktif di Klip' : 'Di Luar Rentang Klip'}
                          </span>
                        </div>
                        <input
                          type="text"
                          value={seg.text}
                          onChange={(e) => {
                            const newText = e.target.value;
                            const updated = [...localTranscript];
                            const rawWords = newText.trim().split(/\s+/).filter(Boolean);
                            const step =
                              Math.max(0.2, seg.end - seg.start) / Math.max(1, rawWords.length);
                            updated[idx] = {
                              ...seg,
                              text: newText,
                              words: rawWords.map((w, wIdx) => ({
                                word: w,
                                start: Number((seg.start + wIdx * step).toFixed(2)),
                                end: Number((seg.start + (wIdx + 1) * step).toFixed(2)),
                              })),
                            };
                            setLocalTranscript(updated);
                          }}
                          className="w-full px-3.5 py-2 text-xs bg-neutral-900 border border-neutral-800 rounded-lg text-neutral-100 focus:outline-none focus:border-lime-400 leading-relaxed"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {showSocialModal && activeClip && (
        <AIContentAssistantModal
          clip={activeClip}
          transcriptText={
            (project.transcript || [])
              .filter((s) => s.end >= activeClip.startTime && s.start <= activeClip.endTime)
              .map((s) => s.text)
              .join(' ') || activeClip.titleId
          }
          isOpen={showSocialModal}
          onClose={() => setShowSocialModal(false)}
          onApproveAndEnqueue={handleApproveAndEnqueue}
        />
      )}
    </div>
  );
};
