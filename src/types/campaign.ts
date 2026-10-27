/**
 * Klipin AI - Campaign Brief & Content Compliance Type Definitions
 */

export type RuleImportance = 'required' | 'optional';

export interface CampaignRuleItem {
  id: string;
  rule: string;
  importance: RuleImportance;
  sourceReference?: string;
  confidenceScore: number; // 0.0 - 1.0
  ruleType?: 'explicit' | 'inferred';
  quote?: string;
  needsUserConfirmation?: boolean;
  confirmationReason?: string;
}

export interface CampaignAssetRequirement {
  id: string;
  assetType: 'logo' | 'watermark' | 'opening_video' | 'audio_track' | 'font';
  name: string;
  importance: RuleImportance;
  assetUrl?: string;
  instructions?: string;
}

export type TargetCampaignPlatform = 'tiktok' | 'instagram' | 'youtube' | 'threads';

export interface CampaignSourceMaterial {
  id: string;
  type: 'file' | 'url' | 'manual_text';
  name: string;
  urlOrPath?: string;
  filesizeBytes?: number;
  mimeType?: string;
  fetchedAt?: string;
  textContentPreview?: string;
}

export interface CampaignBrief {
  id: string;
  ownerId: string;
  campaignName: string;
  brandName?: string;
  description: string;
  sourceMaterials: CampaignSourceMaterial[];
  targetPlatforms: TargetCampaignPlatform[];

  // Narasi & Konten
  requiredNarratives: CampaignRuleItem[];
  optionalNarratives: CampaignRuleItem[];

  // Batasan Durasi
  minimumDurationSeconds?: number;
  maximumDurationSeconds?: number;

  // Elemen Visual & Hook
  requiredOpeningCaption?: string;
  requiredVideoOverlay?: string;
  assets: CampaignAssetRequirement[];

  // Tagar, Mention & CTA
  toneOfVoice?: string;
  requiredMentions: string[];
  mentionPosition?: 'start' | 'end' | 'inline' | 'any';
  requiredHashtags: string[];
  suggestedHashtags: string[];
  /** Hashtags the brief prohibits; stripped from generated captions and flagged by the checker. */
  forbiddenHashtags?: string[];
  requiredCTA?: string;
  forbiddenCTA?: string[];

  // Aturan Konten & Safety
  doRules: CampaignRuleItem[];
  dontRules: CampaignRuleItem[];
  prohibitedTopics: string[];
  contentSafetyRules: string[];
  originalityRequirements?: string;
  publicationRequirements?: string;

  // Status Konfirmasi & Audit
  isConfirmed?: boolean;
  confirmedAt?: string;
  confirmedBy?: string;
  unparsedSections?: Array<{ sectionName: string; reason: string }>;

  // Meta & Audit
  extractionConfidence: number; // 0.0 - 1.0
  ambiguitiesOrConflicts: string[];
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignBriefSnapshot {
  snapshotId: string;
  briefId: string;
  version: number;
  capturedAt: string;
  brief: CampaignBrief;
}

export interface CampaignDiagnosticsSummary {
  briefUnderstood: {
    name: string;
    version: number;
    isConfirmed: boolean;
    explicitRulesCount: number;
    inferredRulesCount: number;
    ambiguities: string[];
    unparsedSections: Array<{ sectionName: string; reason: string }>;
  };
  clipGroundingEvidence?: {
    clipId: string;
    isGrounded: boolean;
    matchedNarratives: Array<{ rule: string; transcriptQuote: string; timestamp: [number, number] }>;
    unmatchedNarratives: string[];
    warning?: string;
  };
  captionRulesApplied?: {
    openingHookApplied: boolean;
    mentionsApplied: string[];
    hashtagsApplied: string[];
    forbiddenCtaAvoided: boolean;
    repairAttemptsCount?: number;
  };
  pipelineFailures?: string[];
}

export type ComplianceStatus = 'PASS' | 'NEEDS_REVIEW' | 'FAIL';

export interface ComplianceCheckResult {
  ruleId: string;
  ruleName: string;
  category:
    | 'duration'
    | 'narrative'
    | 'caption_hook'
    | 'mentions'
    | 'hashtags'
    | 'cta'
    | 'safety_dos_donts'
    | 'assets'
    | 'platform';
  importance: RuleImportance;
  status: ComplianceStatus;
  evidence: string;
  timestampRange?: [number, number];
  recommendation?: string;
  verifiedBy: 'deterministic' | 'ai';
}

export interface ClipComplianceReport {
  clipId: string;
  campaignBriefId: string;
  campaignName?: string;
  overallStatus: ComplianceStatus;
  overallScore: number; // 0 - 100
  passedCount: number;
  reviewCount: number;
  failedCount: number;
  checks: ComplianceCheckResult[];
  evaluatedAt: string;
}
