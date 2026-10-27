/**
 * Klipin AI - Core TypeScript Definitions & API Contracts
 */

export * from './campaign';

export type AspectRatio = '9:16' | '1:1' | '16:9' | '4:5' | 'original';

export type SplitMode = 'auto_split' | 'ai_highlight';

export type JobStage =
  | 'queued'
  | 'transcribing'
  | 'analyzing'
  | 'rendering'
  | 'completed'
  | 'failed'
  | 'cancelled';

export type PageRoute =
  | 'dashboard'
  | 'new-project'
  | 'processing'
  | 'workspace'
  | 'export'
  | 'publishing'
  | 'campaigns'
  | 'settings';

export type SocialPlatform = 'instagram' | 'tiktok' | 'youtube';

export type ContentStyle = 'casual' | 'educational' | 'professional' | 'engaging';

export type CreativeAngle =
  | 'curiosity_hook'
  | 'relatable_story'
  | 'actionable_checklist'
  | 'debate_starter';

export interface SocialContentMetadata {
  titles: [string, string, string];
  selectedTitle: string;
  instagramCaption: string;
  tiktokCaption: string;
  youtubeTitle: string;
  youtubeDescription: string;
  youtubeTags: string[];
  hashtags: string[];
  callToAction: string;
  coverText: string;
  coverTimestamp: number;
  style: ContentStyle;
  creativeAngle?: CreativeAngle;
  customInstructions?: string;
  approvedByUser: boolean;
  generatedBy?: 'gemini' | 'rule-based';
}

export interface SocialAccount {
  id: string;
  ownerId?: string;
  platform: SocialPlatform;
  accountName: string;
  accountHandle: string;
  avatarUrl?: string;
  connected: boolean;
  connectedAt?: string;
  expiresAt?: string;
  accountType?: string;
  error?: string;
  isExpired?: boolean;
  needsReconnect?: boolean;
  requiredScopes?: string[];
  grantedScopes?: string[];
}

export type SocialPublishStatus =
  | 'queued'
  | 'scheduled'
  | 'uploading'
  | 'processing'
  | 'published'
  | 'failed'
  | 'cancelled';

export interface PublishingJob {
  id: string;
  ownerId?: string;
  projectId: string;
  clipId: string;
  clipTitle: string;
  clipDuration: number;
  renderedUrl: string;
  downloadUrl?: string;
  platform: SocialPlatform;
  accountId: string;
  accountName: string;
  accountHandle?: string;
  status: SocialPublishStatus;
  metadata: SocialContentMetadata;
  coverTimestamp: number;
  scheduledAt?: string; // ISO 8601 with timezone (Asia/Jakarta)
  publishedAt?: string;
  platformPostId?: string;
  platformPostUrl?: string;
  remoteContainerId?: string;
  retryCount: number;
  maxRetries: number;
  errorDetails?: string;
  idempotencyKey: string;
  createdAt: string;
  updatedAt: string;
}

export interface PlatformSetupChecklist {
  platform: SocialPlatform;
  name: string;
  configured: boolean;
  connected: boolean;
  account?: SocialAccount;
  portalUrl: string;
  requiredScopes: string[];
  callbackUrlDev: string;
  callbackUrlProd: string;
  missingEnvVars: string[];
  prerequisites: string[];
}

export interface SocialOAuthCredentials {
  youtubeClientId?: string;
  youtubeClientSecret?: string;
  metaAppId?: string;
  metaAppSecret?: string;
  tiktokClientKey?: string;
  tiktokClientSecret?: string;
}

export interface SocialOAuthCredentialsStatus {
  youtubeConfigured: boolean;
  youtubeClientIdMasked?: string;
  metaConfigured: boolean;
  metaAppIdMasked?: string;
  tiktokConfigured: boolean;
  tiktokClientKeyMasked?: string;
}

export interface TranscriptWord {
  word: string;
  start: number;
  end: number;
  confidence?: number;
}

export interface TranscriptSegment {
  id: number;
  start: number;
  end: number;
  text: string;
  words: TranscriptWord[];
}

export interface VideoMetadata {
  filename: string;
  filepath: string;
  filesizeBytes: number;
  formatName: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  videoCodec: string;
  audioCodec: string;
  channels: number;
  sampleRate: number;
  sha256?: string;
}

export type HookStyleType = 'capcut_pill' | 'capcut_box' | '3-baris' | 'default';

export interface Hook3Lines {
  line1: string;
  line2: string;
  line3: string;
}

export interface HookConfig {
  enabled?: boolean;
  style: HookStyleType;
  scale: number;
  primaryColorHex: string;
  positionOffsetY: number;
  customText?: {
    line1?: string;
    line2?: string;
    line3?: string;
    default?: string;
  };
  /** Stable ID of the AI hook option the user picked (never an array index). */
  selectedHookId?: string;
}

export interface AiHookOption {
  /** Stable content-derived ID, unique per clip. */
  id: string;
  clipId?: string;
  startTime?: number;
  endTime?: number;
  sourceRef?: string;
  transcript?: string;
  line1: string;
  line2: string;
  line3: string;
  default: string;
  angle: string;
  score?: number;
}

export interface WatermarkConfig {
  enabled: boolean;
  text?: string;
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  opacity?: number;
  fontSize?: number;
}

export type SubtitlePresetId =
  | 'hormozi_bold'
  | 'mrbeast_pop'
  | 'yellow_bold'
  | 'high_impact_red'
  | 'electric_lime'
  | 'cyber_purple'
  | 'clean_minimal'
  | 'clean_box'
  | 'italic_dynamic'
  | 'uppercase_cyan'
  | 'classic_white';

export type CropMode =
  | 'blur_background'
  | 'center_crop'
  | 'fit_bars'
  | 'auto_speaker'
  | 'smart_speaker_track'
  | 'split_screen'
  | 'none';

export interface SubtitleStyle {
  presetName: SubtitlePresetId;
  fontFamily: string;
  fontSize: number;
  primaryColor: string;
  highlightColor: string;
  bgColor: string;
  position: 'bottom' | 'middle' | 'top';
  allCaps: boolean;
  karaokeEnabled: boolean;
  mode?: 'karaoke' | 'cumulative' | 'static';
  maxWordsPerLine: number;
}

export interface SplitManifestEntry {
  index: number;
  start_time: number;
  end_time: number;
  duration: number;
  output_path: string;
  rendered_url?: string;
  download_url?: string;
  status: 'pending' | 'rendering' | 'completed' | 'failed';
  error?: string;
  filesize_bytes?: number;
}

export interface SplitManifest {
  job_id: string;
  split_mode: SplitMode;
  source_duration: number;
  target_segment_duration: number;
  align_to_sentences: boolean;
  preserve_original_format: boolean;
  estimated_segment_count: number;
  segments: SplitManifestEntry[];
}

export type BgMusicTrack = 'none' | 'lofi_chill' | 'tech_upbeat' | 'cinematic_ambient';

export interface AudioMixConfig {
  bgMusic?: BgMusicTrack;
  bgMusicVolume?: number;
  audioDucking?: boolean;
  soundFx?: boolean;
}

export interface BRollConfig {
  enabled: boolean;
  frequency?: 'low' | 'medium' | 'high';
}

export type ClipRenderStatus = 'queued' | 'processing' | 'completed' | 'failed' | 'cancelled';

/** Facts about the last render attempt, measured from the output file with ffprobe. */
export interface ClipRenderInfo {
  jobId: string;
  status: ClipRenderStatus;
  stage?: string;
  attempts: number;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  requestedAspectRatio: AspectRatio;
  layout?: string;
  expectedWidth?: number;
  expectedHeight?: number;
  width?: number;
  height?: number;
  durationSeconds?: number;
  expectedDurationSeconds?: number;
  hasAudio?: boolean;
  videoCodec?: string;
  audioCodec?: string;
  fileSizeBytes?: number;
  sourceStartTime: number;
  sourceEndTime: number;
  hookEnabled: boolean;
  hookText?: { line1: string; line2: string; line3: string; default: string };
  selectedHookId?: string;
  campaignBriefId?: string;
  subjectTracking?: 'opencv_haar' | 'rule_based_fallback' | 'not_applicable';
}

export interface ClipCampaignCaption {
  campaignBriefId: string;
  campaignBriefVersion: number;
  platform: 'tiktok' | 'instagram' | 'youtube' | 'threads';
  text: string;
  generatedBy: 'gemini' | 'rule-based' | 'user-edited';
  updatedAt: string;
}

export interface ClipCandidate {
  id: string;
  segmentIndex?: number;
  startTime: number;
  endTime: number;
  duration: number;
  hookScore: number;
  relevanceScore: number;
  completenessScore: number;
  standaloneScore: number;
  titleId: string;
  summaryId: string;
  keyQuote: string;
  aspectRatio: AspectRatio;
  cropMode?: CropMode;
  preserveOriginalFormat?: boolean;
  burnSubtitles?: boolean;
  subtitleStyle: SubtitleStyle;
  rankingSource?: 'deterministic' | 'gemini';
  hook3Lines?: Hook3Lines;
  hookDefault?: string;
  hookConfig?: HookConfig;
  hookCandidates?: AiHookOption[];
  watermark?: WatermarkConfig;
  audioMix?: AudioMixConfig;
  brollConfig?: BRollConfig;
  renderedUrl?: string;
  downloadUrl?: string;
  isRendered: boolean;
  segmentStatus?: 'pending' | 'queued' | 'rendering' | 'completed' | 'failed';
  segmentError?: string;
  renderInfo?: ClipRenderInfo;
  campaignCaptions?: ClipCampaignCaption[];
  retryCount?: number;
  filesizeBytes?: number;
  campaignBriefId?: string;
  campaignBriefSnapshot?: import('./campaign').CampaignBriefSnapshot;
  briefGrounding?: {
    isGrounded: boolean;
    matchedNarratives: Array<{ rule: string; transcriptQuote: string; timestamp: [number, number] }>;
    unmatchedNarratives: string[];
    warning?: string;
  };
  complianceReport?: import('./campaign').ClipComplianceReport;
}

export interface Project {
  id: string;
  title: string;
  ownerId?: string;
  isDemo?: boolean;
  splitMode?: SplitMode;
  sourceType: 'upload' | 'url' | 'demo';
  sourceUrl?: string;
  sourceFilename: string;
  videoUrl: string;
  sourceVideoDeleted?: boolean;
  metadata: VideoMetadata;
  targetAspectRatio: AspectRatio;
  targetDurationRange: '15-30' | '30-60' | '60-90';
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  targetSegmentDuration?: number;
  alignToSentences?: boolean;
  preserveOriginalFormat?: boolean;
  burnSubtitles?: boolean;
  cropMode?: 'blur_background' | 'center_crop' | 'smart_speaker_track' | 'auto_speaker' | 'split_screen' | 'fit_bars' | 'none';
  hookConfig?: HookConfig;
  watermark?: WatermarkConfig;
  normalizeAudio?: boolean;
  audioMix?: AudioMixConfig;
  brollConfig?: BRollConfig;
  clipperNotes?: string;
  campaignBriefId?: string;
  campaignBriefSnapshot?: import('./campaign').CampaignBriefSnapshot;
  estimatedSegmentCount?: number;
  manifest?: SplitManifest;
  status: JobStage;
  progress: number;
  currentStage: string;
  stageDetail?: string;
  stageStartedAt?: string;
  estimatedRemainingSeconds?: number;
  retryCount?: number;
  transcriptCached?: boolean;
  rankingSource?: 'deterministic' | 'gemini';
  /** Set once transcription + AI candidate analysis succeeded; retries then only re-render. */
  analysisCompletedAt?: string;
  logs: string[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  transcript: TranscriptSegment[];
  clips: ClipCandidate[];
  activeClipId?: string;
}

export interface AppSettings {
  pythonBackendUrl: string;
  defaultAspectRatio: AspectRatio;
  defaultSubtitlePreset: SubtitlePresetId;
  defaultFontFamily: string;
  defaultPrimaryColor: string;
  defaultHighlightColor: string;
  defaultLanguage: 'id';
  outputResolution: '1080p' | '720p';
  demoModeEnabled: boolean;
  youtubeCookiesTxt?: string;
  youtubeProxyUrl?: string;
  chunkSizeMb?: number;
  groqApiKey?: string;
  geminiApiKey?: string;
  openrouterApiKey?: string;
  hasGroqApiKey?: boolean;
  hasGeminiApiKey?: boolean;
  hasOpenrouterApiKey?: boolean;
  groqApiKeyMasked?: string;
  geminiApiKeyMasked?: string;
  openrouterApiKeyMasked?: string;
  groqApiKeyEnc?: string;
  geminiApiKeyEnc?: string;
  openrouterApiKeyEnc?: string;
  freeOnlyAiMode?: boolean;
  preferredAiProvider?: AIProviderId;
  customAiEndpoint?: string;
}

export interface StorageConfigInfo {
  configuredMaxUploadBytes: number;
  configuredMaxUploadGb: number;
  effectiveMaxUploadBytes: number;
  effectiveMaxUploadGb: number;
  chunkSizeBytes: number;
  freeDiskBytes: number;
  freeDiskGb: number;
  totalDiskBytes: number;
  totalDiskGb: number;
  usedStorageBytes: number;
  uploadsBytes: number;
  uploadsStorageBytes: number;
  clipsBytes: number;
  clipsStorageBytes: number;
  tempBytes: number;
  tempStorageBytes: number;
  orphanedBytes?: number;
  orphanedCount?: number;
  activeUploadSessions: number;
  maxConcurrentJobs: number;
  activeJobsCount: number;
  activeJobs: number;
  queuedJobsCount: number;
  queuedJobs: number;
  supportedDurationHours: number;
}

export interface UploadSessionStatus {
  uploadId: string;
  filename: string;
  totalBytes: number;
  chunkSizeBytes: number;
  totalChunks: number;
  receivedChunks: number[];
  completedChunks?: number[];
  missingChunks: number[];
  accumulatedBytes: number;
  resumed?: boolean;
  status: 'uploading' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

export interface BackendHealth {
  connected: boolean;
  pythonServiceReachable: boolean;
  fasterWhisperAvailable?: boolean;
  localFfmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  ffmpegVersion?: string;
  pythonBackendUrl: string;
  geminiConfigured: boolean;
  groqConfigured?: boolean;
  tempStorageBytes: number;
  storageConfig?: StorageConfigInfo;
  message: string;
}

export interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'user';
}

export interface AuthSessionResponse {
  token: string;
  user: AuthUser;
  expiresAt: number;
}

export type AIProviderId = 'groq' | 'openrouter' | 'gemini' | 'custom';

export interface AIModelInfo {
  id: string;
  name: string;
  provider: AIProviderId;
  isFree: boolean;
  contextWindow: number;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
  supportsToolCalling: boolean;
  recommendedFor: string[];
}

export interface OrchestratorAction {
  id: string;
  type: string;
  title: string;
  reasoning: string;
  payload: Record<string, any>;
  isRiskyOrDestructive: boolean;
  requiresConfirmation: boolean;
}

export interface OrchestratorPlan {
  id: string;
  projectId: string;
  clipId?: string;
  userPrompt: string;
  intentSummary: string;
  confidenceScore: number;
  actions: OrchestratorAction[];
  clarificationsOrConflicts: string[];
  requiresUserConfirmation: boolean;
  estimatedCost: 'FREE' | 'PAID';
  providerUsed: string;
  modelUsed: string;
  createdAt: string;
}
