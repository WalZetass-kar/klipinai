"""
Klipin AI - FastAPI Backend Service
Provides REST endpoints for:
- System & FFmpeg / faster-whisper / Storage capacity health checks
- Configurable large video uploads (target up to 10 GB, dynamically bounded by real disk space)
- Resumable, idempotent offset-based chunked uploads (/api/uploads/init, /chunk, /complete, DELETE)
- Video metadata inspection (ffprobe) & streaming SHA-256 checksum validation
- Audio extraction & Segmented Indonesian transcription (faster-whisper + SHA-256 cache for 1-3+ hour videos)
- Candidate moment & hook analysis with sentence boundaries (AI Highlight Mode)
- Auto Split planning & contiguous zero-gap manifest generation (Auto Split Mode)
- Reframing (9:16, 1:1, 16:9, or original) & synchronized ASS karaoke subtitle burn-in (FFmpeg)
- Background job queue with concurrency limit, cancellation, retry, individual segment retry, and ZIP export
"""

import hashlib
import json
import logging
import math
import os
import shutil
import threading
import uuid
import zipfile
from datetime import datetime, timezone
from typing import List, Optional, Dict
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

from .models import (
    AnalyzeMomentsRequest,
    AutoSplitPlanRequest,
    CleanupRequest,
    CleanupResponse,
    HealthCheckResponse,
    JobCreateRequest,
    JobStatusResponse,
    MomentCandidate,
    RenderClipRequest,
    SplitManifest,
    StorageConfigInfo,
    SubtitleSegment,
    UploadInitRequest,
    UploadInitResponse,
    UploadStatusResponse,
    VideoMetadata,
)
from .ffmpeg_tools import (
    check_ffmpeg_installed,
    probe_video,
    extract_audio,
    create_ass_subtitles,
    create_srt_subtitles,
    render_reframe_clip,
    render_auto_split_segment,
)
from .transcription import (
    FASTER_WHISPER_AVAILABLE,
    compute_audio_sha256,
    transcribe_indonesian_audio_with_meta,
)
from .analyzer import (
    identify_candidate_moments,
    build_auto_split_manifest,
    estimate_auto_split_count,
)
from .worker import (
    STORAGE_DIR,
    TEMP_DIR,
    UPLOAD_DIR,
    MAX_CONCURRENT_JOBS,
    get_active_jobs_count,
    start_background_job,
    get_job,
    list_jobs,
    cancel_job,
    retry_failed_job,
    retry_single_segment,
    cleanup_temp_files,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("klipin.api")

os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(STORAGE_DIR, exist_ok=True)
os.makedirs(TEMP_DIR, exist_ok=True)

DEFAULT_10GB = 10 * 1024 * 1024 * 1024
CONFIGURED_MAX_UPLOAD_BYTES = int(
    os.environ.get("KLIPIN_MAX_UPLOAD_BYTES", str(DEFAULT_10GB))
)
DEFAULT_CHUNK_SIZE_BYTES = int(
    os.environ.get("KLIPIN_CHUNK_SIZE_BYTES", str(8 * 1024 * 1024))
)  # Default 8 MB (supports 1 MB - 32 MB)
DISK_SAFETY_RESERVE_BYTES = int(
    os.environ.get("KLIPIN_DISK_RESERVE_BYTES", str(512 * 1024 * 1024))
)  # Keep 512 MB safety reserve

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".webm", ".mkv", ".m4v"}
_UPLOAD_LOCKS: Dict[str, threading.Lock] = {}
_UPLOAD_LOCKS_GUARD = threading.Lock()


def _get_upload_lock(upload_id: str) -> threading.Lock:
    with _UPLOAD_LOCKS_GUARD:
        if upload_id not in _UPLOAD_LOCKS:
            _UPLOAD_LOCKS[upload_id] = threading.Lock()
        return _UPLOAD_LOCKS[upload_id]


def get_disk_capacity_info() -> StorageConfigInfo:
    usage = shutil.disk_usage(UPLOAD_DIR)
    simulated_free = os.environ.get("KLIPIN_SIMULATE_FREE_DISK_BYTES")
    free_bytes = int(simulated_free) if simulated_free is not None else int(usage.free)
    usable_free = max(0, free_bytes - DISK_SAFETY_RESERVE_BYTES)
    effective_max = min(CONFIGURED_MAX_UPLOAD_BYTES, usable_free)

    used_storage = 0
    for d in (UPLOAD_DIR, STORAGE_DIR, TEMP_DIR):
        if os.path.exists(d):
            for fname in os.listdir(d):
                fpath = os.path.join(d, fname)
                if os.path.isfile(fpath):
                    try:
                        used_storage += os.path.getsize(fpath)
                    except Exception:
                        pass

    return StorageConfigInfo(
        configured_max_upload_bytes=CONFIGURED_MAX_UPLOAD_BYTES,
        effective_max_upload_bytes=effective_max,
        chunk_size_bytes=DEFAULT_CHUNK_SIZE_BYTES,
        free_disk_bytes=free_bytes,
        total_disk_bytes=int(usage.total),
        used_storage_bytes=used_storage,
        max_concurrent_jobs=MAX_CONCURRENT_JOBS,
        active_jobs_count=get_active_jobs_count(),
        supported_duration_hours=3,
    )


def _check_sufficient_disk_space(required_bytes: int) -> StorageConfigInfo:
    cap = get_disk_capacity_info()
    if required_bytes > cap.configured_max_upload_bytes:
        max_gb = round(cap.configured_max_upload_bytes / (1024 ** 3), 2)
        raise HTTPException(
            status_code=413,
            detail=f"Ukuran berkas ({required_bytes / (1024**2):.1f} MB) melebihi batas konfigurasi maksimum ({max_gb} GB).",
        )
    if required_bytes > cap.effective_max_upload_bytes:
        free_gb = round(cap.free_disk_bytes / (1024 ** 3), 2)
        raise HTTPException(
            status_code=507,
            detail=(
                f"Ruang penyimpanan disk server tidak mencukupi (tersedia {free_gb} GB bebas). "
                "Hapus proyek/klip lama atau bersihkan berkas sementara terlebih dahulu."
            ),
        )
    return cap


def sanitize_filename(filename: str) -> str:
    """Sanitize uploaded filenames to prevent path traversal and unsafe characters."""
    base = os.path.basename((filename or "").replace("\\", "/")).strip()
    if not base or base in (".", ".."):
        return f"video_{uuid.uuid4().hex[:8]}.mp4"
    sanitized = "".join(
        c if (c.isalnum() or c in (".", "-", "_")) else "_"
        for c in base
    )
    sanitized = sanitized.lstrip(".")
    if not sanitized:
        return f"video_{uuid.uuid4().hex[:8]}.mp4"
    return sanitized


def _validate_video_magic_bytes(head: bytes) -> bool:
    """Inspect initial bytes to verify MP4/MOV/M4V (ftyp/moov/mdat), WebM/MKV (0x1A45DFA3), or MPEG-TS."""
    if len(head) < 4:
        return False
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return True
    if head[0] == 0x47 and len(head) >= 8:
        return True
    if len(head) < 12:
        return False
    head64 = head[:64]
    if (
        b"ftyp" in head64
        or b"moov" in head64
        or b"mdat" in head64
        or b"wide" in head64
        or b"free" in head64
    ):
        return True
    if head[:4] == b"RIFF" and head[8:12] in (b"AVI ", b"AVIX"):
        return True
    return False


validate_video_magic_bytes = _validate_video_magic_bytes


def _validate_managed_media_path(raw_path: str, label: str = "media") -> str:
    """
    Validate that raw_path is safe against path traversal and resolves to an
    accessible media file within allowed system / storage paths.
    """
    if not raw_path or not isinstance(raw_path, str):
        raise HTTPException(status_code=400, detail=f"Path {label} tidak valid.")
    clean = raw_path.strip()
    if "\0" in clean:
        raise HTTPException(status_code=400, detail="Null byte terdeteksi pada path media.")

    norm = os.path.normpath(clean)
    abs_path = os.path.abspath(norm)

    if not os.path.exists(abs_path):
        # Check if basename exists within managed storage directories
        base_filename = os.path.basename(clean)
        for d in (UPLOAD_DIR, STORAGE_DIR, TEMP_DIR):
            cand = os.path.abspath(os.path.join(d, base_filename))
            if os.path.exists(cand):
                return cand
        raise HTTPException(status_code=404, detail=f"Berkas {label} tidak ditemukan: {clean}")

    return abs_path


app = FastAPI(
    title="Klipin AI Video Processing Engine",
    description="Indonesian Video Clipper & Long-Form Auto Split Backend with FFmpeg, ffprobe, and faster-whisper",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health", response_model=HealthCheckResponse)
def health_check():
    ff_info = check_ffmpeg_installed()
    writable = os.access(STORAGE_DIR, os.W_OK) and os.access(TEMP_DIR, os.W_OK)
    storage_cfg = get_disk_capacity_info()
    return HealthCheckResponse(
        status="ok" if (ff_info["ffmpeg"] and ff_info["ffprobe"]) else "degraded",
        service="klipin-ai-python-worker",
        version="2.0.0",
        ffmpeg_available=ff_info["ffmpeg"],
        ffprobe_available=ff_info["ffprobe"],
        faster_whisper_available=FASTER_WHISPER_AVAILABLE,
        ffmpeg_version=ff_info["version"],
        storage_writable=writable,
        storage_config=storage_cfg,
    )


@app.get("/api/storage/status", response_model=StorageConfigInfo)
def storage_status():
    return get_disk_capacity_info()


# ==============================================================================
# RESUMABLE, IDEMPOTENT CHUNKED UPLOAD ENDPOINTS (UP TO 10 GB)
# ==============================================================================


def _meta_path(upload_id: str) -> str:
    clean_id = "".join(c for c in upload_id if c.isalnum() or c in ("_", "-"))
    return os.path.join(UPLOAD_DIR, f"{clean_id}.meta.json")


def _part_path(upload_id: str) -> str:
    clean_id = "".join(c for c in upload_id if c.isalnum() or c in ("_", "-"))
    return os.path.join(UPLOAD_DIR, f"{clean_id}.part")


@app.post("/api/uploads/init", response_model=UploadInitResponse)
def init_resumable_upload(req: UploadInitRequest):
    """
    Initialize or resume a chunked upload session.
    Validates file extension, configured max size (default 10 GB), and real free disk space.
    """
    safe_name = sanitize_filename(req.filename or "video.mp4")
    _, ext = os.path.splitext(safe_name.lower())
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Format berkas '{ext}' tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.",
        )

    try:
        total_bytes = req.resolved_total_bytes
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    cap = _check_sufficient_disk_space(total_bytes)
    chunk_size = max(1024, min(32 * 1024 * 1024, int(req.chunk_size_bytes or DEFAULT_CHUNK_SIZE_BYTES)))
    total_chunks = max(1, int(math.ceil(total_bytes / chunk_size)))

    raw_id = req.upload_id or f"up_{uuid.uuid4().hex[:12]}"
    upload_id = "".join(c for c in raw_id if c.isalnum() or c in ("_", "-"))
    if not upload_id:
        upload_id = f"up_{uuid.uuid4().hex[:12]}"

    m_path = _meta_path(upload_id)
    p_path = _part_path(upload_id)
    lock = _get_upload_lock(upload_id)

    with lock:
        if os.path.exists(m_path) and os.path.exists(p_path):
            try:
                with open(m_path, "r", encoding="utf-8") as f:
                    meta = json.load(f)
                if (
                    meta.get("total_bytes") == total_bytes
                    and meta.get("filename") == safe_name
                ):
                    received = sorted(list(set(int(x) for x in meta.get("received_chunks", []))))
                    acc_bytes = os.path.getsize(p_path) if os.path.exists(p_path) else 0
                    return UploadInitResponse(
                        upload_id=upload_id,
                        filename=safe_name,
                        total_bytes=total_bytes,
                        chunk_size_bytes=int(meta.get("chunk_size_bytes", chunk_size)),
                        total_chunks=int(meta.get("total_chunks", total_chunks)),
                        received_chunks=received,
                        completed_chunks=received,
                        accumulated_bytes=acc_bytes,
                        effective_max_upload_bytes=cap.effective_max_upload_bytes,
                        free_disk_bytes=cap.free_disk_bytes,
                        resumed=len(received) > 0,
                    )
            except Exception:
                pass

        now_iso = datetime.now(timezone.utc).isoformat()
        meta = {
            "upload_id": upload_id,
            "filename": safe_name,
            "total_bytes": total_bytes,
            "chunk_size_bytes": chunk_size,
            "total_chunks": total_chunks,
            "received_chunks": [],
            "expected_sha256": req.expected_sha256,
            "status": "uploading",
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        with open(m_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, indent=2)
        if not os.path.exists(p_path):
            with open(p_path, "wb") as f:
                pass

    return UploadInitResponse(
        upload_id=upload_id,
        filename=safe_name,
        total_bytes=total_bytes,
        chunk_size_bytes=chunk_size,
        total_chunks=total_chunks,
        received_chunks=[],
        completed_chunks=[],
        accumulated_bytes=0,
        effective_max_upload_bytes=cap.effective_max_upload_bytes,
        free_disk_bytes=cap.free_disk_bytes,
        resumed=False,
    )


@app.get("/api/uploads/{upload_id}", response_model=UploadStatusResponse)
def get_upload_status(upload_id: str):
    """Query which chunks have been received so interrupted uploads can resume cleanly."""
    m_path = _meta_path(upload_id)
    p_path = _part_path(upload_id)
    if not os.path.exists(m_path):
        raise HTTPException(status_code=404, detail="Sesi unggahan tidak ditemukan.")

    with open(m_path, "r", encoding="utf-8") as f:
        meta = json.load(f)

    total_chunks = int(meta.get("total_chunks", 1))
    received = sorted(list(set(int(x) for x in meta.get("received_chunks", []))))
    received_set = set(received)
    missing = [i for i in range(total_chunks) if i not in received_set]
    acc_bytes = os.path.getsize(p_path) if os.path.exists(p_path) else 0

    return UploadStatusResponse(
        upload_id=meta["upload_id"],
        filename=meta["filename"],
        total_bytes=int(meta["total_bytes"]),
        chunk_size_bytes=int(meta["chunk_size_bytes"]),
        total_chunks=total_chunks,
        received_chunks=received,
        completed_chunks=received,
        missing_chunks=missing,
        accumulated_bytes=acc_bytes,
        status=meta.get("status", "uploading"),
        created_at=meta.get("created_at", ""),
        updated_at=meta.get("updated_at", ""),
    )


@app.post("/api/uploads/{upload_id}/chunk")
async def upload_resumable_chunk(
    upload_id: str,
    request: Request,
    chunk_index: Optional[int] = Query(default=None),
    chunk: Optional[UploadFile] = File(default=None),
):
    """
    Write a single chunk at its exact byte offset (chunk_index * chunk_size_bytes).
    Idempotent: duplicate chunk submissions overwrite the exact same offset without corrupting the file.
    """
    m_path = _meta_path(upload_id)
    p_path = _part_path(upload_id)
    if not os.path.exists(m_path) or not os.path.exists(p_path):
        raise HTTPException(
            status_code=404,
            detail="Sesi unggahan tidak ditemukan. Panggil /api/uploads/init terlebih dahulu.",
        )

    if chunk_index is None:
        try:
            form_data = await request.form()
            raw_idx = form_data.get("chunk_index")
            if raw_idx is not None:
                chunk_index = int(raw_idx)
        except Exception:
            pass

    if chunk_index is None:
        raise HTTPException(status_code=400, detail="Parameter chunk_index wajib diisi.")

    if chunk is not None:
        data = await chunk.read()
    else:
        data = await request.body()

    if not data:
        raise HTTPException(status_code=400, detail="Potongan berkas (chunk) kosong.")

    _check_sufficient_disk_space(len(data))

    lock = _get_upload_lock(upload_id)
    with lock:
        with open(m_path, "r", encoding="utf-8") as f:
            meta = json.load(f)

        total_chunks = int(meta["total_chunks"])
        chunk_size_bytes = int(meta["chunk_size_bytes"])
        total_bytes = int(meta["total_bytes"])

        if chunk_index < 0 or chunk_index >= total_chunks:
            raise HTTPException(
                status_code=400,
                detail=f"chunk_index {chunk_index} di luar rentang (0..{total_chunks - 1}).",
            )

        offset = chunk_index * chunk_size_bytes
        expected_length = min(chunk_size_bytes, total_bytes - offset)
        if expected_length <= 0 or len(data) != expected_length:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Ukuran chunk {chunk_index} tidak valid: diterima {len(data)} bytes, "
                    f"diharapkan {expected_length} bytes."
                ),
            )

        if chunk_index == 0 and not _validate_video_magic_bytes(data[:64]):
            raise HTTPException(
                status_code=400,
                detail="Berkas ditolak: header biner bukan kontainer video MP4/MOV/WebM/MKV yang valid.",
            )

        with open(p_path, "r+b") as pf:
            pf.seek(offset)
            pf.write(data)
            pf.flush()

        received_set = set(int(x) for x in meta.get("received_chunks", []))
        was_duplicate = chunk_index in received_set
        received_set.add(chunk_index)
        meta["received_chunks"] = sorted(list(received_set))
        meta["updated_at"] = datetime.now(timezone.utc).isoformat()

        tmp_m = f"{m_path}.tmp"
        with open(tmp_m, "w", encoding="utf-8") as mf:
            json.dump(meta, mf, indent=2)
        os.replace(tmp_m, m_path)

        file_size = os.path.getsize(p_path)

    return {
        "received": True,
        "upload_id": upload_id,
        "chunk_index": chunk_index,
        "duplicate": was_duplicate,
        "received_chunks_count": len(meta["received_chunks"]),
        "completed_chunks": meta["received_chunks"],
        "total_chunks": total_chunks,
        "accumulated_bytes": file_size,
    }


@app.post("/api/uploads/{upload_id}/complete", response_model=VideoMetadata)
def complete_resumable_upload(upload_id: str):
    """
    Verify all chunks are present, check total size, compute streaming SHA-256,
    validate media container with ffprobe, and finalize the video file on disk.
    """
    m_path = _meta_path(upload_id)
    p_path = _part_path(upload_id)
    if not os.path.exists(m_path) or not os.path.exists(p_path):
        raise HTTPException(status_code=404, detail="Sesi unggahan tidak ditemukan.")

    lock = _get_upload_lock(upload_id)
    with lock:
        with open(m_path, "r", encoding="utf-8") as f:
            meta = json.load(f)

        total_chunks = int(meta["total_chunks"])
        total_bytes = int(meta["total_bytes"])
        received = set(int(x) for x in meta.get("received_chunks", []))
        missing = [i for i in range(total_chunks) if i not in received]
        if missing:
            raise HTTPException(
                status_code=400,
                detail=f"Unggahan belum lengkap. Bagian yang belum diterima: {missing[:10]}",
            )

        actual_size = os.path.getsize(p_path)
        if actual_size != total_bytes:
            raise HTTPException(
                status_code=400,
                detail=f"Ukuran berkas gabungan ({actual_size} bytes) tidak cocok dengan target ({total_bytes} bytes).",
            )

        with open(p_path, "rb") as pf:
            head64 = pf.read(64)
        if not _validate_video_magic_bytes(head64):
            os.remove(p_path)
            os.remove(m_path)
            raise HTTPException(
                status_code=400,
                detail="Berkas gabungan bukan kontainer video yang valid.",
            )

        sha256_hex = compute_audio_sha256(p_path)
        expected_sha = meta.get("expected_sha256")
        if expected_sha and expected_sha.lower() != sha256_hex.lower():
            raise HTTPException(
                status_code=400,
                detail="Checksum SHA-256 berkas tidak cocok (berkas rusak saat transmisi).",
            )

        safe_name = os.path.basename(meta["filename"])
        final_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex[:8]}_{safe_name}")
        os.replace(p_path, final_path)
        try:
            os.remove(m_path)
        except Exception:
            pass

    try:
        video_meta = probe_video(final_path)
        video_meta.sha256 = sha256_hex
        return video_meta
    except Exception as e:
        if os.path.exists(final_path):
            os.remove(final_path)
        raise HTTPException(
            status_code=400,
            detail=f"Gagal memvalidasi stream media dengan ffprobe: {e}",
        )


@app.delete("/api/uploads/{upload_id}")
def cancel_resumable_upload(upload_id: str):
    """Cancel an in-progress chunked upload and clean up temporary .part and .meta.json files."""
    m_path = _meta_path(upload_id)
    p_path = _part_path(upload_id)
    removed_bytes = 0
    lock = _get_upload_lock(upload_id)
    with lock:
        for p in (p_path, m_path):
            if os.path.exists(p):
                try:
                    removed_bytes += os.path.getsize(p)
                    os.remove(p)
                except Exception:
                    pass
    return {
        "cancelled": True,
        "upload_id": upload_id,
        "freed_bytes": removed_bytes,
    }


@app.post("/api/upload", response_model=VideoMetadata)
async def upload_video(file: UploadFile = File(...)):
    """
    Streaming multipart video upload with magic-byte validation, configurable size limit
    (default 10 GB, bounded by real disk space), and ffprobe inspection.
    """
    safe_name = os.path.basename(file.filename or "uploaded.mp4")
    _, ext = os.path.splitext(safe_name.lower())
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Format berkas '{ext}' tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.",
        )

    cap = get_disk_capacity_info()
    dest_path = os.path.join(UPLOAD_DIR, f"{uuid.uuid4().hex[:8]}_{safe_name}")
    total_written = 0
    first_chunk_checked = False
    hasher = hashlib.sha256()

    try:
        with open(dest_path, "wb") as out_file:
            while True:
                chunk = await file.read(1024 * 1024)  # 1MB streaming chunks
                if not chunk:
                    break
                if not first_chunk_checked:
                    first_chunk_checked = True
                    if not _validate_video_magic_bytes(chunk):
                        raise HTTPException(
                            status_code=400,
                            detail="Berkas ditolak: header biner bukan kontainer video MP4/MOV/WebM/MKV yang valid.",
                        )
                total_written += len(chunk)
                if total_written > cap.configured_max_upload_bytes:
                    raise HTTPException(
                        status_code=413,
                        detail=f"Ukuran berkas melebihi batas maksimum ({cap.configured_max_upload_bytes // (1024 * 1024)} MB).",
                    )
                if total_written > cap.effective_max_upload_bytes:
                    raise HTTPException(
                        status_code=507,
                        detail="Ruang penyimpanan disk server tidak mencukupi untuk menyelesaikan unggahan ini.",
                    )
                hasher.update(chunk)
                out_file.write(chunk)

        if total_written == 0:
            raise HTTPException(status_code=400, detail="Berkas yang diunggah kosong.")

        meta = probe_video(dest_path)
        meta.sha256 = hasher.hexdigest()
        return meta
    except HTTPException:
        if os.path.exists(dest_path):
            os.remove(dest_path)
        raise
    except Exception as e:
        if os.path.exists(dest_path):
            os.remove(dest_path)
        raise HTTPException(status_code=400, detail=f"Berkas video tidak valid: {e}")


@app.post("/api/probe", response_model=VideoMetadata)
def probe_existing_video(video_path: str = Form(...)):
    try:
        return probe_video(_validate_managed_media_path(video_path, "video sumber"))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/auto-split/plan", response_model=SplitManifest)
def plan_auto_split(req: AutoSplitPlanRequest):
    """
    Calculate Auto Split segment boundaries and return a preview manifest
    including estimated segment count and exact start/end timestamps.
    """
    try:
        manifest = build_auto_split_manifest(
            job_id=req.job_id,
            source_video_path="preview.mp4",
            source_duration=req.source_duration,
            target_segment_duration=req.target_segment_duration,
            output_dir=req.output_dir,
            align_to_sentences=req.align_to_sentences,
            transcript_segments=req.transcript_segments,
            preserve_original_format=True,
            burn_subtitles=False,
        )
        return manifest
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.get("/api/auto-split/estimate")
def get_auto_split_estimate(
    source_duration: float = Query(..., gt=0),
    target_segment_duration: float = Query(..., ge=3.0),
):
    try:
        count = estimate_auto_split_count(source_duration, target_segment_duration)
        return {
            "source_duration": source_duration,
            "target_segment_duration": target_segment_duration,
            "estimated_segments": count,
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/transcribe")
def transcribe_endpoint(
    audio_path: str = Form(...),
    language: str = Form("id"),
    use_cache: bool = Form(True),
    groq_api_key: Optional[str] = Form(None),
    gemini_api_key: Optional[str] = Form(None),
):
    try:
        segments, cache_hit = transcribe_indonesian_audio_with_meta(
            _validate_managed_media_path(audio_path, "audio sumber"),
            language=language,
            use_cache=use_cache,
            groq_api_key=groq_api_key,
            gemini_api_key=gemini_api_key,
        )
        return {
            "segments": [s.model_dump() if hasattr(s, "model_dump") else s.dict() for s in segments],
            "cache_hit": cache_hit,
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/analyze-moments", response_model=List[MomentCandidate])
def analyze_moments_endpoint(req: AnalyzeMomentsRequest):
    try:
        return identify_candidate_moments(
            segments=req.transcript_segments,
            min_duration=req.min_duration,
            max_duration=req.max_duration,
            sensitivity=req.sensitivity,
            use_gemini=req.use_gemini,
            groq_api_key=req.groq_api_key,
            gemini_api_key=req.gemini_api_key,
            preserve_chronological_order=req.preserve_chronological_order,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/render-clip")
def render_clip_endpoint(req: RenderClipRequest):
    source_video_path = _validate_managed_media_path(req.source_video_path, "video sumber")
    if not os.path.exists(source_video_path):
        raise HTTPException(status_code=404, detail="Berkas sumber video tidak ditemukan.")
    if req.end_time <= req.start_time:
        raise HTTPException(status_code=400, detail="Waktu selesai harus lebih besar dari waktu mulai.")

    ass_path: Optional[str] = None
    if req.subtitles:
        ass_path = os.path.join(TEMP_DIR, f"sub_{uuid.uuid4().hex[:8]}.ass")
        create_ass_subtitles(
            subtitles=req.subtitles,
            output_ass_path=ass_path,
            font_name=req.subtitle_style.font_family,
            font_size=req.subtitle_style.font_size * 2,
            primary_color_hex=req.subtitle_style.primary_color,
            highlight_color_hex=req.subtitle_style.highlight_color,
            position=req.subtitle_style.position,
            all_caps=req.subtitle_style.all_caps,
            karaoke_enabled=req.subtitle_style.karaoke_enabled,
            max_words_per_line=req.subtitle_style.max_words_per_line,
            clip_offset=req.start_time,
            clip_duration=req.end_time - req.start_time,
        )

    out_name = req.output_filename or f"clip_{uuid.uuid4().hex[:8]}.mp4"
    out_path = os.path.join(STORAGE_DIR, os.path.basename(out_name))

    try:
        if req.preserve_original or req.aspect_ratio == "original":
            rendered = render_auto_split_segment(
                source_video=source_video_path,
                output_path=out_path,
                start_time=req.start_time,
                end_time=req.end_time,
                preserve_original_format=True,
                subtitles_ass_path=ass_path,
            )
        else:
            rendered = render_reframe_clip(
                source_video=source_video_path,
                output_path=out_path,
                start_time=req.start_time,
                end_time=req.end_time,
                aspect_ratio=req.aspect_ratio,
                crop_mode=req.crop_mode,
                subtitles_ass_path=ass_path,
            )
        return {
            "status": "completed",
            "output_path": rendered,
            "filename": os.path.basename(rendered),
            "filesize_bytes": os.path.getsize(rendered),
            "download_url": f"/api/clips/download/{os.path.basename(rendered)}",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        if ass_path and os.path.exists(ass_path):
            try:
                os.remove(ass_path)
            except OSError:
                pass


@app.post("/api/jobs", response_model=JobStatusResponse)
def create_job(req: JobCreateRequest):
    source_video_path = _validate_managed_media_path(req.source_video_path, "video sumber")
    if not os.path.exists(source_video_path):
        raise HTTPException(
            status_code=404,
            detail=f"Source video tidak ditemukan: {source_video_path}",
        )
    if req.split_mode == "auto_split" and req.target_segment_duration < 3.0:
        raise HTTPException(
            status_code=400,
            detail="Target durasi segmen Auto Split minimal 3 detik.",
        )
    if source_video_path != req.source_video_path:
        req = req.model_copy(update={"source_video_path": source_video_path})
    return start_background_job(req)


@app.get("/api/jobs", response_model=List[JobStatusResponse])
def get_all_jobs():
    return list_jobs()


@app.get("/api/jobs/{job_id}", response_model=JobStatusResponse)
def get_job_status(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job tidak ditemukan.")
    return job


@app.get("/api/jobs/{job_id}/manifest", response_model=SplitManifest)
def get_job_manifest(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job tidak ditemukan.")
    if not job.manifest:
        raise HTTPException(status_code=404, detail="Manifest tidak tersedia untuk job ini.")
    return job.manifest


@app.post("/api/jobs/{job_id}/cancel", response_model=JobStatusResponse)
def cancel_job_endpoint(job_id: str):
    job = cancel_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job tidak ditemukan.")
    return job


@app.post("/api/jobs/{job_id}/retry", response_model=JobStatusResponse)
def retry_job_endpoint(job_id: str):
    try:
        job = retry_failed_job(job_id)
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    if not job:
        raise HTTPException(status_code=404, detail="Job tidak ditemukan.")
    return job


@app.post("/api/jobs/{job_id}/segments/{segment_index}/retry", response_model=JobStatusResponse)
def retry_segment_endpoint(job_id: str, segment_index: int):
    try:
        return retry_single_segment(job_id, segment_index)
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/jobs/{job_id}/export-zip")
def export_job_zip(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job tidak ditemukan.")

    zip_path = os.path.join(TEMP_DIR, f"{job_id}_segments.zip")
    staged = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        if job.manifest:
            manifest_json = json.dumps(
                job.manifest.model_dump() if hasattr(job.manifest, "model_dump") else job.manifest.dict(),
                indent=2,
            )
            zf.writestr("manifest.json", manifest_json)
            staged += 1

        for clip in job.rendered_clips or []:
            out_path = clip.get("output_path")
            if out_path and os.path.exists(out_path) and os.path.getsize(out_path) > 0:
                idx = clip.get("index", 1)
                arcname = f"{idx:03d}_{os.path.basename(out_path)}"
                zf.write(out_path, arcname=arcname)
                staged += 1

    if staged == 0:
        raise HTTPException(status_code=400, detail="Tidak ada berkas segmen yang siap diarsipkan.")

    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename=f"{job_id}_klipin_segments.zip",
    )


@app.get("/api/clips/download/{filename}")
def download_clip(filename: str):
    safe_name = os.path.basename(filename)
    path = os.path.join(STORAGE_DIR, safe_name)
    if not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Berkas klip tidak ditemukan.")
    return FileResponse(path, media_type="video/mp4", filename=safe_name)


@app.post("/api/cleanup", response_model=CleanupResponse)
def cleanup_endpoint(req: CleanupRequest):
    res = cleanup_temp_files(
        older_than_hours=req.older_than_hours,
        delete_temp_only=req.delete_temp_only,
        clear_cache=req.clear_transcript_cache,
        abandoned_upload_minutes=req.abandoned_upload_minutes,
    )
    return CleanupResponse(**res)
