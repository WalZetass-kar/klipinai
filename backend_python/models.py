"""
Klipin AI - Python Video Processing Service Models
Typed Pydantic models for the FastAPI video clipper backend.
Supports long-form video processing (1-3+ hours) and resumable chunked uploads up to 10 GB.
"""

from typing import List, Optional, Dict, Any, Literal
from pydantic import BaseModel, Field


HookStyleType = Literal["3-baris", "default"]


class Hook3Lines(BaseModel):
    line1: str = Field(..., description="Opening context line (2-4 words)")
    line2: str = Field(..., description="High-impact punchline keyword in ALL CAPS")
    line3: str = Field(..., description="Continuation or provocative question")


class HookConfig(BaseModel):
    style: HookStyleType = "3-baris"
    scale: float = Field(default=1.0, ge=0.5, le=2.5, description="Hook text size multiplier")
    primary_color_hex: str = Field(default="#EF4444", description="Accent color for main hook keyword")
    position_y: float = Field(default=0.35, ge=0.05, le=0.90, description="Normalized Y position from top (0.0 to 1.0)")
    custom_text: Optional[Dict[str, str]] = None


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
    preset_name: str = "electric_lime"
    font_family: str = "Plus Jakarta Sans"
    font_size: int = 24
    primary_color: str = "#FFFFFF"
    highlight_color: str = "#A3E635"  # Electric lime
    bg_color: str = "rgba(0, 0, 0, 0.75)"
    position: Literal["bottom", "middle", "top"] = "bottom"
    all_caps: bool = True
    karaoke_enabled: bool = True
    max_words_per_line: int = 4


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


class AnalyzeMomentsRequest(BaseModel):
    transcript_segments: List[SubtitleSegment]
    target_aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    min_duration: float = 15.0
    max_duration: float = 60.0
    sensitivity: Literal["sensitive", "balanced", "selective"] = "balanced"
    use_gemini: bool = True
    preserve_chronological_order: bool = True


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
    source_duration: float = Field(..., gt=0.0)
    target_segment_duration: float = Field(..., gt=0.0)
    align_to_sentences: bool = False
    transcript_segments: Optional[List[SubtitleSegment]] = None
    output_dir: str = "/tmp/klipin_temp"
    job_id: str = "preview"


class RenderClipRequest(BaseModel):
    source_video_path: str
    output_filename: Optional[str] = None
    start_time: float
    end_time: float
    aspect_ratio: Literal["9:16", "1:1", "16:9", "original"] = "9:16"
    preserve_original: bool = False
    subtitle_style: SubtitleStyleConfig = Field(default_factory=SubtitleStyleConfig)
    subtitles: Optional[List[SubtitleSegment]] = None
    crop_mode: Literal["blur_background", "center_crop", "fit_bars", "none"] = "blur_background"
    hook_config: Optional[HookConfig] = None
    hook_3lines: Optional[Hook3Lines] = None
    hook_default: Optional[str] = None


SplitModeType = Literal["auto_split", "ai_highlight"]


class JobCreateRequest(BaseModel):
    source_video_path: str
    title: Optional[str] = None
    split_mode: SplitModeType = "ai_highlight"
    target_aspect_ratio: Literal["9:16", "1:1", "16:9"] = "9:16"
    target_duration: Literal["15-30", "30-60", "60-90"] = "30-60"
    min_duration: Optional[float] = None
    max_duration: Optional[float] = None
    target_segment_duration: float = 30.0
    align_to_sentences: bool = False
    preserve_original_format: bool = True
    burn_subtitles: bool = False
    subtitle_preset: str = "yellow_bold"
    language: str = "id"
    use_gemini: bool = True
    groq_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None
    max_retries: int = 2
    segment_window_sec: float = 600.0
    crop_mode: Literal["blur_background", "center_crop", "fit_bars", "none"] = "blur_background"
    hook_config: Optional[HookConfig] = None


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
    filename: str
    total_bytes: Optional[int] = Field(default=None, gt=0)
    total_size_bytes: Optional[int] = Field(default=None, gt=0)
    chunk_size_bytes: int = Field(default=8 * 1024 * 1024, gt=0)
    mime_type: Optional[str] = "video/mp4"
    upload_id: Optional[str] = None
    expected_sha256: Optional[str] = None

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
