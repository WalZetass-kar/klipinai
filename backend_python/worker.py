"""
Klipin AI - Background Job Worker & Persistent Store
Manages asynchronous processing pipeline jobs (both Auto Split and AI Highlight modes),
resumable segment rendering, individual segment retries, segmented long-form transcription,
worker concurrency control, startup crash recovery, and temporary storage cleanup.
"""

import json
import logging
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, Optional, List
from .models import (
    JobCreateRequest,
    JobStatusResponse,
    SplitManifest,
    SubtitleSegment,
    SubtitleStyleConfig,
)
from .ffmpeg_tools import (
    probe_video,
    extract_audio,
    create_ass_subtitles,
    render_reframe_clip,
    render_auto_split_segment,
)
from .transcription import (
    transcribe_indonesian_audio_with_meta,
    transcribe_long_form_video,
    clear_transcript_cache,
)
from .analyzer import (
    identify_candidate_moments,
    build_auto_split_manifest,
)

logger = logging.getLogger("klipin.worker")

_SUBTITLE_PRESETS: Dict[str, Dict[str, Any]] = {
    "yellow_bold": {
        "font_size": 24, "primary_color": "#FFFFFF", "highlight_color": "#FACC15",
        "bg_color": "rgba(0, 0, 0, 0.85)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 3,
    },
    "high_impact_red": {
        "font_size": 25, "primary_color": "#FFFFFF", "highlight_color": "#EF4444",
        "bg_color": "rgba(0, 0, 0, 0.85)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 3,
    },
    "electric_lime": {
        "font_size": 23, "primary_color": "#FFFFFF", "highlight_color": "#A3E635",
        "bg_color": "rgba(10, 10, 10, 0.75)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 4,
    },
    "cyber_purple": {
        "font_size": 23, "primary_color": "#FFFFFF", "highlight_color": "#C084FC",
        "bg_color": "rgba(0, 0, 0, 0.80)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 4,
    },
    "clean_minimal": {
        "font_size": 20, "primary_color": "#F5F5F5", "highlight_color": "#FFFFFF",
        "bg_color": "rgba(15, 15, 15, 0.65)", "all_caps": False, "karaoke_enabled": True,
        "max_words_per_line": 5,
    },
    "clean_box": {
        "font_size": 21, "primary_color": "#0A0A0A", "highlight_color": "#FFA500",
        "bg_color": "rgba(255, 255, 255, 0.95)", "all_caps": True, "karaoke_enabled": False,
        "max_words_per_line": 4,
    },
    "italic_dynamic": {
        "font_size": 24, "primary_color": "#FFFFFF", "highlight_color": "#FBBF24",
        "bg_color": "rgba(0, 0, 0, 0.85)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 3,
    },
    "uppercase_cyan": {
        "font_size": 24, "primary_color": "#FFFFFF", "highlight_color": "#22D3EE",
        "bg_color": "rgba(0, 0, 0, 0.85)", "all_caps": True, "karaoke_enabled": True,
        "max_words_per_line": 4,
    },
    "classic_white": {
        "font_size": 21, "primary_color": "#F5F5F5", "highlight_color": "#38BDF8",
        "bg_color": "rgba(0, 0, 0, 0.70)", "all_caps": False, "karaoke_enabled": True,
        "max_words_per_line": 5,
    },
}


def _subtitle_style_for_preset(preset_name: str) -> SubtitleStyleConfig:
    """Resolve frontend subtitle preset IDs into the renderer's style fields."""
    values = _SUBTITLE_PRESETS.get(preset_name, _SUBTITLE_PRESETS["yellow_bold"])
    return SubtitleStyleConfig(preset_name=preset_name, **values)

STORAGE_DIR = os.environ.get("KLIPIN_STORAGE_DIR", "/tmp/klipin_storage")
TEMP_DIR = os.environ.get("KLIPIN_TEMP_DIR", "/tmp/klipin_temp")
UPLOAD_DIR = os.environ.get("KLIPIN_UPLOAD_DIR", "/tmp/klipin_uploads")
JOBS_DB_FILE = os.path.join(STORAGE_DIR, "jobs_store.json")

MAX_CONCURRENT_JOBS = max(1, int(os.environ.get("KLIPIN_MAX_CONCURRENT_JOBS", "2")))
_JOB_SEMAPHORE = threading.BoundedSemaphore(MAX_CONCURRENT_JOBS)
_ACTIVE_JOBS_LOCK = threading.Lock()
_ACTIVE_JOB_IDS: set[str] = set()

os.makedirs(STORAGE_DIR, exist_ok=True)
os.makedirs(TEMP_DIR, exist_ok=True)
os.makedirs(UPLOAD_DIR, exist_ok=True)

_JOBS: Dict[str, JobStatusResponse] = {}
_JOB_REQUESTS: Dict[str, JobCreateRequest] = {}
_JOB_HOOKS: Dict[str, Dict[str, Any]] = {}
_CANCELLED_JOBS: set[str] = set()


def get_active_jobs_count() -> int:
    with _ACTIVE_JOBS_LOCK:
        return len(_ACTIVE_JOB_IDS)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _save_jobs() -> None:
    try:
        serializable = {
            k: (v.model_dump() if hasattr(v, "model_dump") else v.dict())
            for k, v in _JOBS.items()
        }
        tmp_file = f"{JOBS_DB_FILE}.{os.getpid()}.{threading.get_ident()}.tmp"
        with open(tmp_file, "w", encoding="utf-8") as f:
            json.dump(serializable, f, ensure_ascii=False, indent=2)
        os.replace(tmp_file, JOBS_DB_FILE)
    except Exception as e:
        logger.warning(f"Failed to persist jobs store: {e}")


def _load_jobs() -> None:
    if not os.path.exists(JOBS_DB_FILE):
        return
    try:
        with open(JOBS_DB_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        for k, v in data.items():
            _JOBS[k] = JobStatusResponse(**v)
    except Exception as e:
        logger.warning(f"Failed to load persisted jobs: {e}")


def recover_interrupted_jobs_on_startup() -> int:
    """
    Inspect persisted jobs on worker startup. Any job left in an active state
    ('queued', 'transcribing', 'analyzing', 'rendering') from an interrupted
    worker process is cleanly marked as 'failed' with a resumable recovery message
    so it can be resumed without losing already-rendered clips or cached transcripts.
    """
    recovered = 0
    for job_id, job in list(_JOBS.items()):
        if job.status in ("queued", "transcribing", "analyzing", "rendering"):
            with _ACTIVE_JOBS_LOCK:
                if job_id in _ACTIVE_JOB_IDS:
                    continue
            job.status = "failed"
            job.error = (
                "Worker dimulai ulang saat tugas sedang berjalan. Klik 'Coba Lagi' untuk melanjutkan dari tahap/segmen terakhir."
            )
            job.current_stage = "Terhenti (Siap Dilanjutkan)"
            job.message = job.error
            job.updated_at = _now_iso()
            recovered += 1
    if recovered > 0:
        _save_jobs()
    return recovered


_load_jobs()
recover_interrupted_jobs_on_startup()


def get_job(job_id: str) -> Optional[JobStatusResponse]:
    return _JOBS.get(job_id)


def list_jobs() -> List[JobStatusResponse]:
    return list(_JOBS.values())


def _update_job(job_id: str, **kwargs) -> None:
    job = _JOBS.get(job_id)
    if not job:
        return
    if job_id in _CANCELLED_JOBS and kwargs.get("status") not in ("cancelled", None):
        return
    data = job.model_dump() if hasattr(job, "model_dump") else job.dict()
    data.update(kwargs)
    data["updated_at"] = _now_iso()
    _JOBS[job_id] = JobStatusResponse(**data)
    _save_jobs()


def cancel_job(job_id: str) -> Optional[JobStatusResponse]:
    """Cancel an active or queued job."""
    job = _JOBS.get(job_id)
    if not job:
        return None
    _CANCELLED_JOBS.add(job_id)
    _update_job(
        job_id,
        status="cancelled",
        current_stage="Dibatalkan oleh Pengguna",
        message="Proses pemotongan video telah dibatalkan oleh pengguna.",
    )
    return _JOBS.get(job_id)


def _check_cancelled(job_id: str) -> None:
    if job_id in _CANCELLED_JOBS:
        raise InterruptedError("Job dibatalkan oleh pengguna.")


def retry_single_segment(
    job_id: str,
    segment_index: int,
    segment_render_fn: Optional[Any] = None,
) -> JobStatusResponse:
    """
    Retry or re-render a single segment in an Auto Split or AI Highlight job
    without reprocessing other completed segments.
    """
    job = _JOBS.get(job_id)
    if not job:
        raise ValueError(f"Job tidak ditemukan: {job_id}")

    req = _JOB_REQUESTS.get(job_id)
    hooks = _JOB_HOOKS.get(job_id, {})
    eff_render_fn = segment_render_fn or hooks.get("segment_render_fn")
    source_video = (
        job.metadata.filepath
        if job.metadata and job.metadata.filepath
        else (req.source_video_path if req else "")
    )
    if not source_video or not os.path.exists(source_video):
        raise FileNotFoundError(f"Berkas sumber video tidak ditemukan: {source_video}")

    if job.split_mode == "auto_split" and job.manifest:
        manifest = job.manifest
        target_entry = next(
            (e for e in manifest.segments if e.index == segment_index), None
        )
        if not target_entry:
            raise ValueError(f"Segmen #{segment_index} tidak ditemukan di dalam manifest.")

        target_entry.status = "rendering"
        target_entry.retry_count += 1
        target_entry.error = None

        ass_path: Optional[str] = None
        if manifest.burn_subtitles and job.transcript:
            ass_path = os.path.join(TEMP_DIR, f"{job_id}_seg_{segment_index}.ass")
            create_ass_subtitles(
                subtitles=job.transcript,
                output_ass_path=ass_path,
                clip_offset=target_entry.start_time,
                clip_duration=target_entry.duration,
            )

        try:
            if eff_render_fn is not None:
                eff_render_fn(target_entry)
            else:
                render_auto_split_segment(
                    source_video=source_video,
                    output_path=target_entry.output_path,
                    start_time=target_entry.start_time,
                    end_time=target_entry.end_time,
                    preserve_original_format=manifest.preserve_original_format,
                    aspect_ratio=req.target_aspect_ratio if req else "9:16",
                    subtitles_ass_path=ass_path,
                )
            target_entry.status = "completed"
            target_entry.filesize_bytes = os.path.getsize(target_entry.output_path)
            target_entry.download_url = f"/api/clips/download/{os.path.basename(target_entry.output_path)}"
        except Exception as e:
            target_entry.status = "failed"
            target_entry.error = str(e)
            _update_job(job_id, manifest=manifest)
            raise

        manifest.completed_segments = sum(
            1 for s in manifest.segments if s.status == "completed"
        )

        # Update rendered_clips list in job
        rendered_clips = list(job.rendered_clips or [])
        updated_clip_dict = {
            "clip_id": target_entry.clip_id,
            "index": target_entry.index,
            "title_id": f"Bagian #{target_entry.index:02d} ({target_entry.start_time:.1f}s - {target_entry.end_time:.1f}s)",
            "output_path": target_entry.output_path,
            "file_path": target_entry.output_path,
            "download_url": target_entry.download_url,
            "start_time": target_entry.start_time,
            "end_time": target_entry.end_time,
            "duration": target_entry.duration,
            "aspect_ratio": "original" if manifest.preserve_original_format else (req.target_aspect_ratio if req else "9:16"),
            "filesize_bytes": target_entry.filesize_bytes,
            "status": target_entry.status,
        }
        replaced = False
        for i, rc in enumerate(rendered_clips):
            if rc.get("index") == target_entry.index or rc.get("clip_id") == target_entry.clip_id:
                rendered_clips[i] = updated_clip_dict
                replaced = True
                break
        if not replaced:
            rendered_clips.append(updated_clip_dict)
            rendered_clips.sort(key=lambda x: x.get("index", 0))

        manifest_file = os.path.join(STORAGE_DIR, f"{job_id}_manifest.json")
        with open(manifest_file, "w", encoding="utf-8") as mf:
            json.dump(
                manifest.model_dump() if hasattr(manifest, "model_dump") else manifest.dict(),
                mf,
                indent=2,
            )

        all_done = manifest.completed_segments == manifest.total_segments
        _update_job(
            job_id,
            status="completed" if all_done else job.status,
            progress=100 if all_done else job.progress,
            current_stage="Selesai" if all_done else job.current_stage,
            error=None if all_done else job.error,
            manifest=manifest,
            rendered_clips=rendered_clips,
        )
        return _JOBS[job_id]

    raise ValueError("Retry segmen individual hanya berlaku untuk proyek dengan manifest.")


def _run_pipeline(job_id: str, req: JobCreateRequest) -> None:
    """
    Background worker function that executes either:
    - Mode 1: Auto Split (Preserve Entire Video, contiguous zero-gap segments, resumable)
    - Mode 2: AI Highlight (Select Interesting Moments based on transcript & hooks)
    Supports 1-3+ hour long-form videos via segmented audio extraction & transcription,
    and respects MAX_CONCURRENT_JOBS semaphore so concurrent jobs do not exhaust RAM/CPU.
    """
    _update_job(
        job_id,
        status="queued",
        progress=3,
        current_stage="Menunggu Slot Worker Aktif",
        message=f"Dalam antrean worker (maksimal {MAX_CONCURRENT_JOBS} pekerjaan paralel)...",
    )

    with _JOB_SEMAPHORE:
        with _ACTIVE_JOBS_LOCK:
            _ACTIVE_JOB_IDS.add(job_id)
        try:
            _execute_pipeline_locked(job_id, req)
        finally:
            with _ACTIVE_JOBS_LOCK:
                _ACTIVE_JOB_IDS.discard(job_id)


def _execute_pipeline_locked(job_id: str, req: JobCreateRequest) -> None:
    try:
        _check_cancelled(job_id)
        _update_job(
            job_id,
            status="transcribing",
            progress=10,
            current_stage="Validasi & Ekstraksi Metadata Video (ffprobe)",
            message="Memeriksa stream video, durasi, dan audio menggunakan ffprobe...",
            error=None,
        )

        meta = probe_video(req.source_video_path)
        _check_cancelled(job_id)

        window_sec = max(60.0, float(getattr(req, "segment_window_sec", 600.0) or 600.0))
        is_long_form = meta.duration > window_sec
        hooks = _JOB_HOOKS.get(job_id, {})
        custom_whisper_factory = hooks.get("whisper_model_factory")

        if req.split_mode == "auto_split":
            # =========================================================================
            # MODE 1: AUTO SPLIT — PRESERVE ENTIRE VIDEO
            # =========================================================================
            segments: List[SubtitleSegment] = []
            cache_hit = False

            if (req.align_to_sentences or req.burn_subtitles) and meta.audio_stream is not None:
                _update_job(
                    job_id,
                    metadata=meta,
                    progress=22,
                    current_stage="Ekstraksi Audio & Transkripsi untuk Penyelarasan Kalimat",
                    message=(
                        f"Memproses audio video panjang ({meta.duration:.1f}d) secara bertahap per {int(window_sec)}d..."
                        if is_long_form
                        else "Mengekstrak audio WAV 16kHz dan mendeteksi batas kalimat..."
                    ),
                )
                try:
                    if is_long_form:
                        def _on_win(cur_w: int, tot_w: int, w_s: float, w_e: float) -> None:
                            pct = 22 + int(round((cur_w / max(1, tot_w)) * 18))
                            _update_job(
                                job_id,
                                progress=min(40, pct),
                                current_stage=f"Transkripsi Segmen Audio {cur_w}/{tot_w} ({w_s:.0f}s-{w_e:.0f}s)",
                                message=f"Mentranskripsi jendela audio {cur_w}/{tot_w} untuk batas kalimat...",
                            )

                        segments, cache_hit = transcribe_long_form_video(
                            video_path=req.source_video_path,
                            total_duration=meta.duration,
                            temp_dir=TEMP_DIR,
                            window_seconds=window_sec,
                            language=req.language,
                            model_size="tiny",
                            use_cache=True,
                            max_retries=req.max_retries,
                            job_id=job_id,
                            model_factory=custom_whisper_factory,
                            groq_api_key=req.groq_api_key,
                            gemini_api_key=req.gemini_api_key,
                            is_cancelled_fn=lambda: job_id in _CANCELLED_JOBS,
                            on_window_progress=_on_win,
                        )
                    else:
                        wav_path = os.path.join(TEMP_DIR, f"{job_id}_audio.wav")
                        try:
                            extract_audio(req.source_video_path, wav_path)
                            _check_cancelled(job_id)
                            segments, cache_hit = transcribe_indonesian_audio_with_meta(
                                wav_path,
                                language=req.language,
                                model_size="tiny",
                                use_cache=True,
                                max_retries=req.max_retries,
                                model_factory=custom_whisper_factory,
                                groq_api_key=req.groq_api_key,
                                gemini_api_key=req.gemini_api_key,
                            )
                        finally:
                            if os.path.exists(wav_path):
                                try:
                                    os.remove(wav_path)
                                except Exception:
                                    pass
                except Exception as tr_err:
                    if req.burn_subtitles:
                        logger.error(
                            f"Subtitle transcription failed ({tr_err}); refusing to render without subtitles."
                        )
                        raise
                    logger.warning(
                        f"Sentence alignment transcription failed ({tr_err}), falling back to exact interval cuts."
                    )
                    segments = []

            _check_cancelled(job_id)

            existing_job = _JOBS.get(job_id)
            if existing_job and existing_job.manifest and existing_job.manifest.segments:
                manifest = existing_job.manifest
            else:
                manifest = build_auto_split_manifest(
                    job_id=job_id,
                    source_video_path=req.source_video_path,
                    source_duration=meta.duration,
                    target_segment_duration=req.target_segment_duration,
                    output_dir=STORAGE_DIR,
                    align_to_sentences=req.align_to_sentences,
                    transcript_segments=segments,
                    preserve_original_format=req.preserve_original_format,
                    burn_subtitles=req.burn_subtitles,
                )

            manifest_file = os.path.join(STORAGE_DIR, f"{job_id}_manifest.json")
            with open(manifest_file, "w", encoding="utf-8") as mf:
                json.dump(
                    manifest.model_dump() if hasattr(manifest, "model_dump") else manifest.dict(),
                    mf,
                    indent=2,
                )

            _update_job(
                job_id,
                metadata=meta,
                status="analyzing",
                progress=45,
                current_stage=f"Menyusun Manifest Auto Split ({manifest.total_segments} Segmen)",
                message=f"Video berdurasi {meta.duration:.1f} detik dibagi menjadi {manifest.total_segments} segmen berurutan.",
                transcript=segments,
                transcript_cached=cache_hit,
                manifest=manifest,
            )

            rendered_clips: List[Dict[str, Any]] = []
            total_segs = max(1, manifest.total_segments)
            failed_segments = 0

            for idx_pos, entry in enumerate(manifest.segments):
                _check_cancelled(job_id)

                if (
                    entry.status == "completed"
                    and os.path.exists(entry.output_path)
                    and os.path.getsize(entry.output_path) > 0
                ):
                    entry.filesize_bytes = os.path.getsize(entry.output_path)
                    entry.download_url = f"/api/clips/download/{os.path.basename(entry.output_path)}"
                    rendered_clips.append(
                        {
                            "clip_id": entry.clip_id,
                            "index": entry.index,
                            "title_id": f"Bagian #{entry.index:02d} ({entry.start_time:.1f}s - {entry.end_time:.1f}s)",
                            "output_path": entry.output_path,
                            "download_url": entry.download_url,
                            "start_time": entry.start_time,
                            "end_time": entry.end_time,
                            "duration": entry.duration,
                            "aspect_ratio": "original" if manifest.preserve_original_format else req.target_aspect_ratio,
                            "filesize_bytes": entry.filesize_bytes,
                            "status": "completed",
                        }
                    )
                    continue

                pct = 50 + int(round((idx_pos / total_segs) * 48))
                entry.status = "rendering"
                _update_job(
                    job_id,
                    status="rendering",
                    progress=min(98, pct),
                    current_stage=f"Me-render Segmen {entry.index}/{total_segs} (FFmpeg)",
                    message=f"Memotong segmen #{entry.index} ({entry.start_time:.1f}s - {entry.end_time:.1f}s)...",
                    manifest=manifest,
                )

                ass_path = None
                if manifest.burn_subtitles and segments:
                    ass_path = os.path.join(TEMP_DIR, f"{job_id}_seg_{entry.index}.ass")
                    create_ass_subtitles(
                        subtitles=segments,
                        output_ass_path=ass_path,
                        clip_offset=entry.start_time,
                        clip_duration=entry.duration,
                    )

                try:
                    hooks = _JOB_HOOKS.get(job_id, {})
                    custom_seg_render = hooks.get("segment_render_fn")
                    if custom_seg_render is not None:
                        custom_seg_render(entry)
                    else:
                        render_auto_split_segment(
                            source_video=req.source_video_path,
                            output_path=entry.output_path,
                            start_time=entry.start_time,
                            end_time=entry.end_time,
                            preserve_original_format=manifest.preserve_original_format,
                            aspect_ratio=req.target_aspect_ratio,
                            subtitles_ass_path=ass_path,
                        )
                    entry.status = "completed"
                    entry.error = None
                    entry.filesize_bytes = os.path.getsize(entry.output_path)
                    entry.download_url = f"/api/clips/download/{os.path.basename(entry.output_path)}"
                except Exception as seg_err:
                    logger.error(f"Segment #{entry.index} failed: {seg_err}")
                    entry.status = "failed"
                    entry.error = str(seg_err)
                    failed_segments += 1
                finally:
                    if ass_path and os.path.exists(ass_path):
                        try:
                            os.remove(ass_path)
                        except Exception:
                            pass

                manifest.completed_segments = sum(
                    1 for s in manifest.segments if s.status == "completed"
                )
                with open(manifest_file, "w", encoding="utf-8") as mf:
                    json.dump(
                        manifest.model_dump() if hasattr(manifest, "model_dump") else manifest.dict(),
                        mf,
                        indent=2,
                    )

                rendered_clips.append(
                    {
                        "clip_id": entry.clip_id,
                        "index": entry.index,
                        "title_id": f"Bagian #{entry.index:02d} ({entry.start_time:.1f}s - {entry.end_time:.1f}s)",
                        "output_path": entry.output_path,
                        "download_url": entry.download_url,
                        "start_time": entry.start_time,
                        "end_time": entry.end_time,
                        "duration": entry.duration,
                        "aspect_ratio": "original" if manifest.preserve_original_format else req.target_aspect_ratio,
                        "filesize_bytes": entry.filesize_bytes,
                        "status": entry.status,
                        "error": entry.error,
                    }
                )
                _update_job(job_id, manifest=manifest, rendered_clips=rendered_clips)

            if failed_segments > 0:
                _update_job(
                    job_id,
                    status="failed",
                    progress=int(round((manifest.completed_segments / total_segs) * 100)),
                    current_stage="Sebagian Segmen Gagal",
                    message=f"{failed_segments} dari {total_segs} segmen gagal di-render. Anda dapat mencoba ulang segmen yang gagal.",
                    error=f"{failed_segments} segmen gagal di-render.",
                    manifest=manifest,
                    rendered_clips=rendered_clips,
                )
                return

            _update_job(
                job_id,
                status="completed",
                progress=100,
                current_stage="Selesai",
                message=f"Seluruh {total_segs} segmen Auto Split berhasil di-render dan siap diunduh!",
                manifest=manifest,
                rendered_clips=rendered_clips,
            )
            return

        # =========================================================================
        # MODE 2: AI HIGHLIGHT — SELECT INTERESTING MOMENTS
        # =========================================================================
        if meta.audio_stream is None:
            raise RuntimeError(
                "Video tidak memiliki stream audio untuk ditranskripsi pada mode AI Highlight."
            )

        if is_long_form:
            def _on_highlight_win(cur_w: int, tot_w: int, w_s: float, w_e: float) -> None:
                pct = 20 + int(round((cur_w / max(1, tot_w)) * 40))
                _update_job(
                    job_id,
                    metadata=meta,
                    status="transcribing",
                    progress=min(60, pct),
                    current_stage=f"Transkripsi Segmen Audio {cur_w}/{tot_w} ({w_s:.0f}s-{w_e:.0f}s)",
                    message=f"Mentranskripsi jendela audio {cur_w}/{tot_w} untuk analisis AI Highlight...",
                )

            segments, cache_hit = transcribe_long_form_video(
                video_path=req.source_video_path,
                total_duration=meta.duration,
                temp_dir=TEMP_DIR,
                window_seconds=window_sec,
                language=req.language,
                model_size="tiny",
                use_cache=True,
                max_retries=req.max_retries,
                job_id=job_id,
                model_factory=custom_whisper_factory,
                groq_api_key=req.groq_api_key,
                gemini_api_key=req.gemini_api_key,
                is_cancelled_fn=lambda: job_id in _CANCELLED_JOBS,
                on_window_progress=_on_highlight_win,
            )
        else:
            _update_job(
                job_id,
                metadata=meta,
                progress=25,
                current_stage="Ekstraksi Audio (FFmpeg)",
                message="Mengekstrak audio WAV 16kHz mono untuk transkripsi Bahasa Indonesia...",
            )
            wav_path = os.path.join(TEMP_DIR, f"{job_id}_audio.wav")
            try:
                extract_audio(req.source_video_path, wav_path)
                _check_cancelled(job_id)

                _update_job(
                    job_id,
                    progress=45,
                    current_stage="Transkripsi Bahasa Indonesia (Whisper / Gemini)",
                    message="Mengubah ucapan Bahasa Indonesia menjadi teks beserta timestamp kata...",
                )
                segments, cache_hit = transcribe_indonesian_audio_with_meta(
                    wav_path,
                    language=req.language,
                    model_size="tiny",
                    use_cache=True,
                    max_retries=req.max_retries,
                    model_factory=custom_whisper_factory,
                    groq_api_key=req.groq_api_key,
                    gemini_api_key=req.gemini_api_key,
                )
            finally:
                if os.path.exists(wav_path):
                    try:
                        os.remove(wav_path)
                    except Exception:
                        pass

        _check_cancelled(job_id)

        _update_job(
            job_id,
            status="analyzing",
            progress=70,
            current_stage="Analisis Momen & Hook Terbaik",
            message="Menganalisis transkrip dengan batas kalimat utuh untuk memilih potongan klip terbaik...",
            transcript=segments,
            transcript_cached=cache_hit,
        )

        dur_map = {
            "15-30": (15.0, 30.0),
            "30-60": (30.0, 60.0),
            "60-90": (60.0, 90.0),
        }
        default_min, default_max = dur_map.get(req.target_duration, (30.0, 60.0))
        min_d = float(req.min_duration) if req.min_duration is not None else default_min
        max_d = float(req.max_duration) if req.max_duration is not None else default_max
        if max_d <= min_d:
            max_d = min_d + 15.0

        moments = identify_candidate_moments(
            segments,
            min_duration=min_d,
            max_duration=max_d,
            use_gemini=req.use_gemini,
            gemini_api_key=req.gemini_api_key,
            groq_api_key=req.groq_api_key,
            preserve_chronological_order=True,
        )
        ranking_src = moments[0].ranking_source if moments else "deterministic"
        _check_cancelled(job_id)

        _update_job(
            job_id,
            status="rendering",
            progress=85,
            current_stage="Rendering Klip Vertikal & Burn-In Subtitle (FFmpeg)",
            message="Memotong video, mengubah rasio 9:16, dan membakar subtitle karaoke...",
            candidate_moments=moments,
            ranking_source=ranking_src,
        )

        rendered_clips = []
        if moments:
            hook_cfg = getattr(req, "hook_config", None)
            hook_style = hook_cfg.style if hook_cfg else "3-baris"
            hook_scale = hook_cfg.scale if hook_cfg else 1.0
            hook_color = hook_cfg.primary_color_hex if hook_cfg else "#EF4444"
            hook_pos_y = hook_cfg.position_y if hook_cfg else 0.35

            # Render top candidate moments with hook overlays and karaoke subtitles
            clips_to_render = moments[:3] if len(moments) > 1 else moments[:1]
            total_render = len(clips_to_render)

            for c_idx, clip_m in enumerate(clips_to_render, start=1):
                _check_cancelled(job_id)
                pct = 75 + int(round((c_idx / total_render) * 20))
                _update_job(
                    job_id,
                    progress=min(95, pct),
                    current_stage=f"Rendering Klip {c_idx}/{total_render}: {clip_m.title_id}",
                    message=f"Rendering video 9:16 background blur & hook grafis untuk klip {c_idx}/{total_render}...",
                )

                ass_path = os.path.join(TEMP_DIR, f"{job_id}_{clip_m.id}.ass")
                style = _subtitle_style_for_preset(req.subtitle_preset)

                h_l1 = (
                    hook_cfg.custom_text.get("line1")
                    if (hook_cfg and hook_cfg.custom_text and hook_cfg.custom_text.get("line1"))
                    else (clip_m.hook_3lines.line1 if clip_m.hook_3lines else None)
                )
                h_l2 = (
                    hook_cfg.custom_text.get("line2")
                    if (hook_cfg and hook_cfg.custom_text and hook_cfg.custom_text.get("line2"))
                    else (clip_m.hook_3lines.line2 if clip_m.hook_3lines else None)
                )
                h_l3 = (
                    hook_cfg.custom_text.get("line3")
                    if (hook_cfg and hook_cfg.custom_text and hook_cfg.custom_text.get("line3"))
                    else (clip_m.hook_3lines.line3 if clip_m.hook_3lines else None)
                )
                h_def = (
                    hook_cfg.custom_text.get("default")
                    if (hook_cfg and hook_cfg.custom_text and hook_cfg.custom_text.get("default"))
                    else (clip_m.hook_default if clip_m.hook_default else clip_m.title_id)
                )

                create_ass_subtitles(
                    subtitles=segments,
                    output_ass_path=ass_path,
                    font_name=style.font_family,
                    font_size=style.font_size * 2,
                    primary_color_hex=style.primary_color,
                    highlight_color_hex=style.highlight_color,
                    position=style.position,
                    all_caps=style.all_caps,
                    karaoke_enabled=style.karaoke_enabled,
                    max_words_per_line=style.max_words_per_line,
                    clip_offset=clip_m.start_time,
                    clip_duration=clip_m.duration,
                    hook_style=hook_style,
                    hook_scale=hook_scale,
                    hook_color_hex=hook_color,
                    hook_position_y=hook_pos_y,
                    hook_line1=h_l1,
                    hook_line2=h_l2,
                    hook_line3=h_l3,
                    hook_default=h_def,
                )
                out_mp4 = os.path.join(STORAGE_DIR, f"{job_id}_{clip_m.id}.mp4")
                render_reframe_clip(
                    source_video=req.source_video_path,
                    output_path=out_mp4,
                    start_time=clip_m.start_time,
                    end_time=clip_m.end_time,
                    aspect_ratio=req.target_aspect_ratio,
                    crop_mode=getattr(req, "crop_mode", "blur_background") or "blur_background",
                    subtitles_ass_path=ass_path,
                )
                rendered_clips.append(
                    {
                        "clip_id": clip_m.id,
                        "index": c_idx,
                        "title_id": clip_m.title_id,
                        "output_path": out_mp4,
                        "file_path": out_mp4,
                        "download_url": f"/api/clips/download/{os.path.basename(out_mp4)}",
                        "start_time": clip_m.start_time,
                        "end_time": clip_m.end_time,
                        "duration": clip_m.duration,
                        "aspect_ratio": req.target_aspect_ratio,
                        "filesize_bytes": os.path.getsize(out_mp4),
                        "status": "completed",
                        "hook_3lines": clip_m.hook_3lines.model_dump() if hasattr(clip_m.hook_3lines, "model_dump") else (clip_m.hook_3lines.dict() if clip_m.hook_3lines else None),
                        "hook_default": clip_m.hook_default,
                    }
                )

        _update_job(
            job_id,
            status="completed",
            progress=100,
            current_stage="Selesai",
            message="Seluruh proses analisis dan rendering klip telah selesai!",
            rendered_clips=rendered_clips,
        )

    except InterruptedError as ie:
        logger.info(f"Job {job_id} cancelled: {ie}")
        _update_job(
            job_id,
            status="cancelled",
            current_stage="Dibatalkan oleh Pengguna",
            message=str(ie),
        )
    except Exception as e:
        logger.exception(f"Job {job_id} failed: {e}")
        _update_job(
            job_id,
            status="failed",
            progress=0,
            current_stage="Gagal",
            message="Terjadi kesalahan saat memproses video.",
            error=str(e),
        )


def start_background_job(req: JobCreateRequest) -> JobStatusResponse:
    job_id = f"job_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    initial = JobStatusResponse(
        job_id=job_id,
        split_mode=req.split_mode,
        status="queued",
        progress=0,
        current_stage="Dalam Antrean",
        message="Menunggu giliran worker pemrosesan video...",
        retry_count=0,
        max_retries=req.max_retries,
        created_at=now,
        updated_at=now,
    )
    _JOBS[job_id] = initial
    _JOB_REQUESTS[job_id] = req
    _save_jobs()

    t = threading.Thread(target=_run_pipeline, args=(job_id, req), daemon=True)
    t.start()
    return initial


def retry_failed_job(job_id: str) -> Optional[JobStatusResponse]:
    """Retry a failed or cancelled job, preserving already-rendered Auto Split segments."""
    job = _JOBS.get(job_id)
    if not job:
        return None
    req = _JOB_REQUESTS.get(job_id)
    if not req and job.metadata and job.metadata.filepath:
        req = JobCreateRequest(
            source_video_path=job.metadata.filepath,
            split_mode=job.split_mode,
        )
        _JOB_REQUESTS[job_id] = req
    if not req:
        raise ValueError("Konfigurasi sumber video untuk job ini tidak ditemukan.")

    _CANCELLED_JOBS.discard(job_id)
    new_retry_count = job.retry_count + 1
    _update_job(
        job_id,
        status="queued",
        progress=5,
        current_stage=f"Mengulang Proses (Percobaan #{new_retry_count})",
        message="Memulai ulang pipeline pemrosesan video...",
        error=None,
        retry_count=new_retry_count,
    )

    t = threading.Thread(target=_run_pipeline, args=(job_id, req), daemon=True)
    t.start()
    return _JOBS.get(job_id)


def cleanup_temp_files(
    older_than_hours: int = 24,
    delete_temp_only: bool = True,
    clear_cache: bool = False,
    abandoned_upload_minutes: int = 120,
) -> Dict[str, Any]:
    now = time.time()
    cutoff = now - (older_than_hours * 3600)
    upload_cutoff = now - (max(1, abandoned_upload_minutes) * 60)
    target_dirs = [TEMP_DIR] if delete_temp_only else [TEMP_DIR, STORAGE_DIR]

    freed_bytes = 0
    files_removed = 0
    abandoned_uploads_removed = 0

    for d in target_dirs:
        if not os.path.exists(d):
            continue
        for fname in os.listdir(d):
            if fname == "jobs_store.json":
                continue
            fpath = os.path.join(d, fname)
            if os.path.isfile(fpath):
                mtime = os.path.getmtime(fpath)
                if older_than_hours <= 0 or mtime < cutoff:
                    size = os.path.getsize(fpath)
                    try:
                        os.remove(fpath)
                        freed_bytes += size
                        files_removed += 1
                    except Exception as e:
                        logger.warning(f"Failed to delete {fpath}: {e}")

    # Also clean up abandoned chunk upload sessions (.part and .meta.json) in UPLOAD_DIR
    if os.path.exists(UPLOAD_DIR):
        for fname in os.listdir(UPLOAD_DIR):
            if fname.endswith(".part") or fname.endswith(".meta.json"):
                fpath = os.path.join(UPLOAD_DIR, fname)
                if os.path.isfile(fpath):
                    mtime = os.path.getmtime(fpath)
                    if abandoned_upload_minutes <= 0 or mtime < upload_cutoff:
                        size = os.path.getsize(fpath)
                        try:
                            os.remove(fpath)
                            freed_bytes += size
                            files_removed += 1
                            if fname.endswith(".part"):
                                abandoned_uploads_removed += 1
                        except Exception as e:
                            logger.warning(f"Failed to delete abandoned upload {fpath}: {e}")

    cache_entries = 0
    if clear_cache:
        cache_entries = clear_transcript_cache()

    freed_mb = round(freed_bytes / (1024 * 1024), 2)
    return {
        "freed_bytes": freed_bytes,
        "freed_mb": freed_mb,
        "files_removed": files_removed,
        "abandoned_uploads_removed": abandoned_uploads_removed,
        "message": (
            f"Berhasil menghapus {files_removed} berkas sementara ({freed_mb} MB dibebaskan)"
            + (f", {abandoned_uploads_removed} unggahan terputus" if abandoned_uploads_removed else "")
            + (f", dan {cache_entries} cache transkrip" if clear_cache else "")
            + "."
        ),
    }


def submit_job(
    source_video_path: str,
    target_aspect: str = "9:16",
    split_mode: str = "ai_highlight",
    target_segment_duration: float = 30.0,
    align_to_sentences: bool = False,
    preserve_original_format: bool = True,
    burn_subtitles: bool = False,
    use_gemini: bool = False,
    whisper_model_factory: Optional[Any] = None,
    segment_render_fn: Optional[Any] = None,
) -> str:
    """Submit a job with optional test hooks and return job_id."""
    req = JobCreateRequest(
        source_video_path=source_video_path,
        split_mode=split_mode,  # type: ignore
        target_aspect_ratio=target_aspect,  # type: ignore
        target_segment_duration=target_segment_duration,
        align_to_sentences=align_to_sentences,
        preserve_original_format=preserve_original_format,
        burn_subtitles=burn_subtitles,
        use_gemini=use_gemini,
        min_duration=2.0,
        max_duration=30.0,
    )
    job_id = f"job_{uuid.uuid4().hex[:10]}"
    now = _now_iso()
    initial = JobStatusResponse(
        job_id=job_id,
        split_mode=req.split_mode,
        status="queued",
        progress=0,
        current_stage="Dalam Antrean",
        message="Menunggu giliran worker pemrosesan video...",
        retry_count=0,
        max_retries=req.max_retries,
        created_at=now,
        updated_at=now,
    )
    _JOBS[job_id] = initial
    _JOB_REQUESTS[job_id] = req
    _JOB_HOOKS[job_id] = {
        "whisper_model_factory": whisper_model_factory,
        "segment_render_fn": segment_render_fn,
    }
    _save_jobs()

    t = threading.Thread(target=_run_pipeline, args=(job_id, req), daemon=True)
    t.start()
    return job_id


retry_job = retry_failed_job
retry_segment = retry_single_segment
run_processing_pipeline = _run_pipeline

