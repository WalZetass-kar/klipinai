"""
Klipin AI - Python Video Processing Service Models
Typed Pydantic models for the FastAPI video clipper backend.
Supports long-form video processing (1-3+ hours) and resumable chunked uploads up to 10 GB.
"""

from typing import List, Optional, Dict, Any, Literal
from pydantic import AliasChoices, BaseModel, ConfigDict, Field


HookStyleType = Literal["3-baris", "default"]


class Hook3Lines(BaseModel):
    line1: str = Field(..., description="Opening context line (2-4 words)")
    line2: str = Field(..., description="High-impact punchline keyword in ALL CAPS")
    line3: str = Field(..., description="Continuation or provocative question")


class HookConfig(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    style: HookStyleType = "3-baris"
    scale: float = Field(default=1.0, ge=0.5, le=2.5, description="Hook text size multiplier")
    primary_color_hex: str = Field(
        default="#EF4444",
        validation_alias=AliasChoices("primary_color_hex", "primaryColorHex"),
        description="Accent color for main hook keyword",
    )
    position_y: float = Field(
        default=0.35,
        validation_alias=AliasChoices("position_y", "positionY", "positionOffsetY"),
        ge=0.05,
        le=0.90,
        description="Normalized Y position from top (0.0 to 1.0)",
    )
    custom_text: Optional[Dict[str, str]] = Field(
        default=None,
        validation_alias=AliasChoices("custom_text", "customText"),
    )


class SubtitleWord(BaseModel):
    word: str
    start: float = Field(..., description="Start timestamp in seconds")
    end: float = Field(..., description="End timestamp in seconds")
    confidence: Optional[float] = 1.0


class SubtitleSegment(BaseModel):
    id: int
    start: float
    end: float
    text: str
    words: List[SubtitleWord] = []


class VideoStreamInfo(BaseModel):
    width: int
    height: int
    fps: float
    duration: float
    codec_name: str
    bitrate: Optional[int] = None


class AudioStreamInfo(BaseModel):
    codec_name: str
    sample_rate: int
    channels: int
    duration: float
    bitrate: Optional[int] = None


class VideoMetadata(BaseModel):
    filename: str
    filepath: str
    filesize_bytes: int
    format_name: str
    duration: float
    sha256: Optional[str] = None
    video_stream: Optional[VideoStreamInfo] = None
    audio_stream: Optional[AudioStreamInfo] = None


class SubtitleStyleConfig(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    preset_name: str = Field(default="electric_lime", validation_alias=AliasChoices("preset_name", "presetName"))
    font_family: str = Field(default="Plus Jakarta Sans", validation_alias=AliasChoices("font_family", "fontFamily"))
    font_size: int = Field(default=24, validation_alias=AliasChoices("font_size", "fontSize"))
    primary_color: str = Field(default="#FFFFFF", validation_alias=AliasChoices("primary_color", "primaryColor"))
    highlight_color: str = Field(
        default="#A3E635",
        validation_alias=AliasChoices("highlight_color", "highlightColor"),
    )  # Electric lime
    bg_color: str = Field(
        default="rgba(0, 0, 0, 0.75)",
        validation_alias=AliasChoices("bg_color", "bgColor"),
    )
    position: Literal["bottom", "middle", "top"] = "bottom"
    all_caps: bool = Field(default=True, validation_alias=AliasChoices("all_caps", "allCaps"))
    karaoke_enabled: bool = Field(
        default=True,
        validation_alias=AliasChoices("karaoke_enabled", "karaokeEnabled"),
    )
    max_words_per_line: int = Field(
        default=4,
        validation_alias=AliasChoices("max_words_per_line", "maxWordsPerLine"),
    )


class MomentCandidate(BaseModel):
    id: str
    start_time: float
    end_time: float
    duration: float
    hook_score: float = Field(..., ge=0, le=100, description="Estimated viral hook potential (0-100)")
    relevance_score: float = Field(..., ge=0, le=100)
    completeness_score: float = Field(..., ge=0, le=100)
    standalone_score: float = Field(..., ge=0, le=100)
    title_id: str = Field(..., description="Indonesian title grounded in transcript")
    summary_id: str = Field(..., description="Indonesian summary of the moment")
    key_quote: str
    segment_ids: List[int] = []
    ranking_source: Literal["deterministic", "gemini"] = "deterministic"
    hook_3lines: Optional[Hook3Lines] = None
    hook_default: Optional[str] = None
    hook_config: Optional[HookConfig] = None
    hook_candidates: Optional[List[Dict[str, Any]]] = None
    crop_mode: Optional[str] = None
    selection_reason: Optional[str] = None
    campaign_compliance_score: Optional[float] = None
    brief_grounding: Optional[Dict[str, Any]] = None


class AnalyzeMomentsRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    transcript_segments: List[SubtitleSegment] = Field(
        ..., validation_alias=AliasChoices("transcript_segments", "transcriptSegments")
    )
    target_aspect_ratio: Literal["9:16", "1:1", "16:9", "4:5", "original"] = Field(
        default="9:16",
        validation_alias=AliasChoices("target_aspect_ratio", "targetAspectRatio"),
    )
    min_duration: float = Field(default=15.0, validation_alias=AliasChoices("min_duration", "minDuration"))
    max_duration: float = Field(default=60.0, validation_alias=AliasChoices("max_duration", "maxDuration"))
    sensitivity: Literal["sensitive", "balanced", "selective"] = "balanced"
    use_gemini: bool = Field(default=True, validation_alias=AliasChoices("use_gemini", "useGemini"))
    groq_api_key: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("groq_api_key", "groqApiKey")
    )
    gemini_api_key: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("gemini_api_key", "geminiApiKey")
    )
    preserve_chronological_order: bool = Field(
        default=True,
        validation_alias=AliasChoices("preserve_chronological_order", "preserveChronologicalOrder"),
    )
    clipper_notes: Optional[str] = Field(
        default=None,
        validation_alias=AliasChoices("clipper_notes", "clipperNotes"),
    )
    campaign_brief: Optional[Dict[str, Any]] = Field(
        default=None,
        validation_alias=AliasChoices("campaign_brief", "campaignBrief"),
    )


class SplitManifestEntry(BaseModel):
    index: int = Field(..., ge=1, description="1-based chronological segment index")
    clip_id: str
    start_time: float = Field(..., ge=0.0, description="Source start timestamp in seconds")
    end_time: float = Field(..., gt=0.0, description="Source end timestamp in seconds")
    duration: float = Field(..., gt=0.0, description="Segment duration in seconds")
    output_path: str = Field(..., description="Target or rendered MP4 file path")
    download_url: Optional[str] = None
    status: Literal["pending", "rendering", "completed", "failed"] = "pending"
    error: Optional[str] = None
    retry_count: int = 0
    filesize_bytes: Optional[int] = None


class SplitManifest(BaseModel):
    job_id: str
    source_video_path: str
    source_duration: float
    target_segment_duration: float
    align_to_sentences: bool = False
    preserve_original_format: bool = True
    burn_subtitles: bool = False
    total_segments: int
    completed_segments: int = 0
    segments: List[SplitManifestEntry] = []


class AutoSplitPlanRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    source_duration: float = Field(..., gt=0.0, validation_alias=AliasChoices("source_duration", "sourceDuration"))
    target_segment_duration: float = Field(
        ..., gt=0.0, validation_alias=AliasChoices("target_segment_duration", "targetSegmentDuration")
    )
    align_to_sentences: bool = Field(
        default=False, validation_alias=AliasChoices("align_to_sentences", "alignToSentences")
    )
    transcript_segments: Optional[List[SubtitleSegment]] = Field(
        default=None, validation_alias=AliasChoices("transcript_segments", "transcriptSegments")
    )
    output_dir: str = Field(default="/tmp/klipin_temp", validation_alias=AliasChoices("output_dir", "outputDir"))
    job_id: str = Field(default="preview", validation_alias=AliasChoices("job_id", "jobId"))


class RenderClipRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    source_video_path: str = Field(..., validation_alias=AliasChoices("source_video_path", "sourceVideoPath"))
    output_filename: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("output_filename", "outputFilename")
    )
    start_time: float = Field(..., validation_alias=AliasChoices("start_time", "startTime"))
    end_time: float = Field(..., validation_alias=AliasChoices("end_time", "endTime"))
    aspect_ratio: Literal["9:16", "1:1", "16:9", "original"] = Field(
        default="9:16", validation_alias=AliasChoices("aspect_ratio", "aspectRatio")
    )
    preserve_original: bool = Field(
        default=False, validation_alias=AliasChoices("preserve_original", "preserveOriginal")
    )
    subtitle_style: SubtitleStyleConfig = Field(
        default_factory=SubtitleStyleConfig,
        validation_alias=AliasChoices("subtitle_style", "subtitleStyle"),
    )
    subtitles: Optional[List[SubtitleSegment]] = None
    crop_mode: Literal["blur_background", "center_crop", "fit_bars", "none"] = Field(
        default="blur_background", validation_alias=AliasChoices("crop_mode", "cropMode")
    )
    hook_config: Optional[HookConfig] = Field(
        default=None, validation_alias=AliasChoices("hook_config", "hookConfig")
    )
    hook_3lines: Optional[Hook3Lines] = None
    hook_default: Optional[str] = None


SplitModeType = Literal["auto_split", "ai_highlight"]


class JobCreateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    source_video_path: str = Field(..., validation_alias=AliasChoices("source_video_path", "sourceVideoPath"))
    title: Optional[str] = None
    split_mode: SplitModeType = Field(default="ai_highlight", validation_alias=AliasChoices("split_mode", "splitMode"))
    target_aspect_ratio: Literal["9:16", "1:1", "16:9", "4:5", "original"] = Field(
        default="9:16", validation_alias=AliasChoices("target_aspect_ratio", "targetAspectRatio")
    )
    target_duration: Literal["15-30", "30-60", "60-90"] = Field(
        default="30-60", validation_alias=AliasChoices("target_duration", "targetDuration")
    )
    min_duration: Optional[float] = Field(
        default=None, validation_alias=AliasChoices("min_duration", "minDuration")
    )
    max_duration: Optional[float] = Field(
        default=None, validation_alias=AliasChoices("max_duration", "maxDuration")
    )
    target_segment_duration: float = Field(
        default=30.0, validation_alias=AliasChoices("target_segment_duration", "targetSegmentDuration")
    )
    align_to_sentences: bool = Field(
        default=False, validation_alias=AliasChoices("align_to_sentences", "alignToSentences")
    )
    preserve_original_format: bool = Field(
        default=True, validation_alias=AliasChoices("preserve_original_format", "preserveOriginalFormat")
    )
    burn_subtitles: bool = Field(
        default=False, validation_alias=AliasChoices("burn_subtitles", "burnSubtitles")
    )
    subtitle_preset: str = Field(
        default="yellow_bold", validation_alias=AliasChoices("subtitle_preset", "subtitlePreset")
    )
    language: str = "id"
    use_gemini: bool = Field(default=True, validation_alias=AliasChoices("use_gemini", "useGemini"))
    groq_api_key: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("groq_api_key", "groqApiKey")
    )
    gemini_api_key: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("gemini_api_key", "geminiApiKey")
    )
    max_retries: int = Field(default=2, validation_alias=AliasChoices("max_retries", "maxRetries"))
    segment_window_sec: float = Field(
        default=600.0, validation_alias=AliasChoices("segment_window_sec", "segmentWindowSec")
    )
    crop_mode: Literal["blur_background", "center_crop", "fit_bars", "none"] = Field(
        default="blur_background", validation_alias=AliasChoices("crop_mode", "cropMode")
    )
    hook_config: Optional[HookConfig] = Field(
        default=None, validation_alias=AliasChoices("hook_config", "hookConfig")
    )


JobStatusType = Literal["queued", "transcribing", "analyzing", "rendering", "completed", "failed", "cancelled"]


class JobStatusResponse(BaseModel):
    job_id: str
    split_mode: SplitModeType = "ai_highlight"
    status: JobStatusType
    progress: int = Field(..., ge=0, le=100)
    current_stage: str
    message: str
    error: Optional[str] = None
    retry_count: int = 0
    max_retries: int = 2
    transcript_cached: bool = False
    ranking_source: str = "deterministic"
    created_at: str
    updated_at: str
    metadata: Optional[VideoMetadata] = None
    transcript: Optional[List[SubtitleSegment]] = None
    candidate_moments: Optional[List[MomentCandidate]] = None
    rendered_clips: Optional[List[Dict[str, Any]]] = None
    manifest: Optional[SplitManifest] = None


class UploadInitRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    filename: str
    total_bytes: Optional[int] = Field(
        default=None, gt=0, validation_alias=AliasChoices("total_bytes", "totalBytes")
    )
    total_size_bytes: Optional[int] = Field(
        default=None, gt=0, validation_alias=AliasChoices("total_size_bytes", "totalSizeBytes")
    )
    chunk_size_bytes: int = Field(
        default=8 * 1024 * 1024,
        gt=0,
        validation_alias=AliasChoices("chunk_size_bytes", "chunkSizeBytes"),
    )
    mime_type: Optional[str] = Field(default="video/mp4", validation_alias=AliasChoices("mime_type", "mimeType"))
    upload_id: Optional[str] = Field(default=None, validation_alias=AliasChoices("upload_id", "uploadId"))
    expected_sha256: Optional[str] = Field(
        default=None, validation_alias=AliasChoices("expected_sha256", "expectedSha256")
    )

    @property
    def resolved_total_bytes(self) -> int:
        val = self.total_bytes if self.total_bytes is not None else self.total_size_bytes
        if not val or val <= 0:
            raise ValueError("total_bytes or total_size_bytes must be > 0")
        return int(val)


class UploadInitResponse(BaseModel):
    upload_id: str
    filename: str
    total_bytes: int
    chunk_size_bytes: int
    total_chunks: int
    received_chunks: List[int] = []
    completed_chunks: List[int] = []
    accumulated_bytes: int = 0
    effective_max_upload_bytes: int
    free_disk_bytes: int
    resumed: bool = False


class UploadStatusResponse(BaseModel):
    upload_id: str
    filename: str
    total_bytes: int
    chunk_size_bytes: int
    total_chunks: int
    received_chunks: List[int] = []
    completed_chunks: List[int] = []
    missing_chunks: List[int] = []
    accumulated_bytes: int = 0
    status: Literal["uploading", "completed", "cancelled", "not_found"] = "uploading"
    created_at: str
    updated_at: str


class CleanupRequest(BaseModel):
    older_than_hours: int = 24
    delete_temp_only: bool = True
    clear_transcript_cache: bool = False
    abandoned_upload_minutes: int = 120


class CleanupResponse(BaseModel):
    freed_bytes: int
    freed_mb: float
    files_removed: int
    abandoned_uploads_removed: int = 0
    message: str


class StorageConfigInfo(BaseModel):
    configured_max_upload_bytes: int
    effective_max_upload_bytes: int
    chunk_size_bytes: int
    free_disk_bytes: int
    total_disk_bytes: int
    used_storage_bytes: int
    max_concurrent_jobs: int
    active_jobs_count: int
    supported_duration_hours: int = 3


class HealthCheckResponse(BaseModel):
    status: str
    service: str
    version: str
    ffmpeg_available: bool
    ffprobe_available: bool
    faster_whisper_available: bool = False
    ffmpeg_version: Optional[str] = None
    storage_writable: bool
    storage_config: Optional[StorageConfigInfo] = None
