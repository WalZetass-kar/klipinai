"""
Klipin AI - Indonesian Speech-to-Text Transcription Service
Supports:
1. Local faster-whisper transcription with word-level timestamps & VAD filtering
2. Server-side Gemini audio transcription fallback with word timing synthesis
3. SHA-256 audio file caching to avoid redundant re-transcription
4. Segmented long-form audio extraction & transcription (1-3+ hours) in manageable windows
   with accurate timestamp offset mapping back to the original video timeline
5. Configurable retry with exponential backoff on transient failures
6. Strict truthfulness: never invents or fabricates fake transcripts when transcription fails
"""

import hashlib
import json
import logging
import math
import os
import time
import urllib.request
from typing import Callable, List, Optional, Tuple, Dict, Any
from .models import SubtitleSegment, SubtitleWord
from .ffmpeg_tools import extract_audio_segment

logger = logging.getLogger("klipin.transcription")

FASTER_WHISPER_AVAILABLE = False
try:
    from faster_whisper import WhisperModel  # type: ignore
    FASTER_WHISPER_AVAILABLE = True
except ImportError:
    FASTER_WHISPER_AVAILABLE = False

_MODEL_INSTANCE = None
_MODEL_NAME = None

CACHE_DIR = os.environ.get("KLIPIN_CACHE_DIR", "/tmp/klipin_cache")
os.makedirs(CACHE_DIR, exist_ok=True)
TRANSCRIPT_CACHE_FILE = os.path.join(CACHE_DIR, "transcript_cache.json")


def _transcript_cache_key(
    content_sha256: str,
    language: str,
    model_size: str,
    scope: str = "audio",
) -> str:
    """Separate cached transcripts by the settings that change their output."""
    return f"v2:{scope}:{language.strip().lower()}:{model_size.strip().lower()}:{content_sha256}"


def compute_audio_sha256(audio_path: str) -> str:
    """Compute SHA-256 hash of an audio/video file in 64KB streaming chunks (never loads whole file into RAM)."""
    h = hashlib.sha256()
    with open(audio_path, "rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def get_cached_transcript(audio_sha256: str) -> Optional[List[SubtitleSegment]]:
    """Return cached SubtitleSegment list for audio_sha256 if available."""
    if not os.path.exists(TRANSCRIPT_CACHE_FILE):
        return None
    try:
        with open(TRANSCRIPT_CACHE_FILE, "r", encoding="utf-8") as f:
            data = json.load(f)
        raw_list = data.get(audio_sha256)
        if not raw_list:
            return None
        return [SubtitleSegment(**item) for item in raw_list]
    except Exception as e:
        logger.warning(f"Failed to read transcript cache: {e}")
        return None


def save_cached_transcript(audio_sha256: str, segments: List[SubtitleSegment]) -> None:
    """Persist SubtitleSegment list in disk cache keyed by audio SHA-256."""
    try:
        store = {}
        if os.path.exists(TRANSCRIPT_CACHE_FILE):
            try:
                with open(TRANSCRIPT_CACHE_FILE, "r", encoding="utf-8") as f:
                    store = json.load(f)
            except Exception:
                store = {}
        store[audio_sha256] = [
            s.model_dump() if hasattr(s, "model_dump") else s.dict() for s in segments
        ]
        tmp_path = f"{TRANSCRIPT_CACHE_FILE}.{os.getpid()}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump(store, f, ensure_ascii=False, indent=2)
        os.replace(tmp_path, TRANSCRIPT_CACHE_FILE)
    except Exception as e:
        logger.warning(f"Failed to write transcript cache: {e}")


def clear_transcript_cache() -> int:
    """Clear all entries from the transcript cache and return count cleared."""
    if not os.path.exists(TRANSCRIPT_CACHE_FILE):
        return 0
    try:
        with open(TRANSCRIPT_CACHE_FILE, "r", encoding="utf-8") as f:
            store = json.load(f)
        count = len(store)
        os.remove(TRANSCRIPT_CACHE_FILE)
        return count
    except Exception:
        return 0


def _get_whisper_model(model_size: str = "tiny"):
    global _MODEL_INSTANCE, _MODEL_NAME
    if not FASTER_WHISPER_AVAILABLE:
        raise RuntimeError(
            "Modul faster-whisper tidak terinstal. Jalankan: pip install faster-whisper"
        )
    if _MODEL_INSTANCE is None or _MODEL_NAME != model_size:
        logger.info(f"Loading faster-whisper model: {model_size}")
        _MODEL_INSTANCE = WhisperModel(model_size, device="cpu", compute_type="int8")
        _MODEL_NAME = model_size
    return _MODEL_INSTANCE


def normalize_transcript_segments(raw_segments: List[SubtitleSegment]) -> List[SubtitleSegment]:
    """
    Normalize segment and word timestamps so they are strictly monotonic,
    non-overlapping, and always have word-level timestamps for karaoke subtitles.
    """
    normalized: List[SubtitleSegment] = []
    cursor = 0.0

    for idx, seg in enumerate(raw_segments, start=1):
        text = (seg.text or "").strip()
        if not text:
            continue

        start = max(cursor, round(float(seg.start), 2))
        end = max(start + 0.1, round(float(seg.end), 2))

        words: List[SubtitleWord] = []
        if seg.words:
            w_cursor = start
            for w in seg.words:
                w_text = (w.word or "").strip()
                if not w_text:
                    continue
                w_start = max(w_cursor, round(float(w.start), 2))
                w_end = max(w_start + 0.04, round(float(w.end), 2))
                words.append(
                    SubtitleWord(
                        word=w_text,
                        start=w_start,
                        end=w_end,
                        confidence=round(float(w.confidence or 0.95), 3),
                    )
                )
                w_cursor = w_end
            if words:
                start = min(start, words[0].start)
                end = max(end, words[-1].end)
        else:
            tokens = [t for t in text.split() if t]
            step = max(0.08, (end - start) / max(1, len(tokens)))
            for i, tok in enumerate(tokens):
                w_start = round(start + i * step, 2)
                w_end = round(max(w_start + 0.04, start + (i + 1) * step), 2)
                words.append(
                    SubtitleWord(word=tok, start=w_start, end=w_end, confidence=0.92)
                )

        normalized.append(
            SubtitleSegment(
                id=idx,
                start=round(start, 2),
                end=round(end, 2),
                text=text,
                words=words,
            )
        )
        cursor = round(end, 2)

    return normalized


def shift_and_merge_segmented_transcripts(
    window_results: List[Tuple[float, List[SubtitleSegment]]]
) -> List[SubtitleSegment]:
    """
    Merge transcript segments from multiple audio windows [(window_offset_sec, segments), ...]
    by shifting every segment and word timestamp by window_offset_sec and normalizing
    monotonically across the entire long-form video timeline (1-3+ hours).
    """
    shifted_all: List[SubtitleSegment] = []
    next_id = 1

    for offset_sec, segs in window_results:
        offset = max(0.0, float(offset_sec))
        for seg in segs:
            text = (seg.text or "").strip()
            if not text:
                continue
            shifted_words: List[SubtitleWord] = []
            for w in seg.words or []:
                w_text = (w.word or "").strip()
                if not w_text:
                    continue
                shifted_words.append(
                    SubtitleWord(
                        word=w_text,
                        start=round(float(w.start) + offset, 2),
                        end=round(float(w.end) + offset, 2),
                        confidence=w.confidence,
                    )
                )
            shifted_all.append(
                SubtitleSegment(
                    id=next_id,
                    start=round(float(seg.start) + offset, 2),
                    end=round(float(seg.end) + offset, 2),
                    text=text,
                    words=shifted_words,
                )
            )
            next_id += 1

    return normalize_transcript_segments(shifted_all)


def _transcribe_with_gemini_rest(audio_path: str, api_key: str) -> List[SubtitleSegment]:
    """
    Fallback server-side transcription via Gemini API when faster-whisper is not installed.
    Rotates across multiple Gemini models if one hits a 429 Free Tier rate limit.
    Only used for audio segments <= 19MB.
    """
    import base64

    file_size = os.path.getsize(audio_path)
    if file_size > 19 * 1024 * 1024:
        raise RuntimeError("Ukuran berkas audio melebihi batas payload inline Gemini API (19MB).")

    with open(audio_path, "rb") as f:
        b64_audio = base64.b64encode(f.read()).decode("ascii")

    prompt_text = (
        "Transkripsikan ucapan dalam audio Bahasa Indonesia ini secara akurat. "
        "Kembalikan JSON dengan properti 'segments', masing-masing berisi "
        "'start' (detik), 'end' (detik), dan 'text' (kalimat Bahasa Indonesia). "
        "Jika tidak ada ucapan manusia (misalnya hanya nada atau hening), kembalikan segments kosong []."
    )

    payload = {
        "contents": [
            {
                "parts": [
                    {"inlineData": {"mimeType": "audio/wav", "data": b64_audio}},
                    {"text": prompt_text},
                ]
            }
        ],
        "generationConfig": {
            "responseMimeType": "application/json",
        },
    }

    fallback_models = [
        "gemini-3.8-flash",
        "gemini-3-flash-preview",
        "gemini-2.5-flash-lite",
    ]
    last_err: Optional[Exception] = None

    for model_name in fallback_models:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_name}:generateContent?key={api_key}"
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "User-Agent": "aistudio-build",
            },
            method="POST",
        )

        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                body = json.loads(resp.read().decode("utf-8"))

            candidates = body.get("candidates", [])
            if not candidates:
                raise RuntimeError("Gemini API tidak mengembalikan kandidat transkrip.")

            text_part = candidates[0]["content"]["parts"][0]["text"]
            parsed = json.loads(text_part)
            raw_list = parsed.get("segments", [])
            if not raw_list:
                raise RuntimeError("Tidak terdeteksi ucapan Bahasa Indonesia di dalam berkas audio.")

            built: List[SubtitleSegment] = []
            for i, item in enumerate(raw_list, start=1):
                built.append(
                    SubtitleSegment(
                        id=i,
                        start=float(item.get("start", 0.0)),
                        end=float(item.get("end", 1.0)),
                        text=str(item.get("text", "")).strip(),
                        words=[],
                    )
                )
            return normalize_transcript_segments(built)
        except Exception as e:
            err_str = str(e)
            if "429" in err_str or "RESOURCE_EXHAUSTED" in err_str:
                last_err = RuntimeError(
                    "Batas kuota Gemini API Free Tier tercapai (429 Rate Limit). Silakan tunggu 30 detik lalu klik Coba Lagi."
                )
                continue
            last_err = e
            break

    raise last_err or RuntimeError("Gagal menghubungi Gemini API untuk transkripsi audio.")


def _transcribe_with_groq_rest(
    audio_path: str,
    api_key: str,
    language: str = "id",
    http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
) -> List[SubtitleSegment]:
    """
    Transcribes audio using Groq Cloud API (whisper-large-v3) with word-level timestamps.
    Groq runs at ~300x realtime (e.g. 10 minutes transcribed in < 2 seconds).
    Returns list of SubtitleSegment with accurate SubtitleWord timestamps.
    """
    if not os.path.exists(audio_path):
        raise FileNotFoundError(f"Audio file not found: {audio_path}")

    with open(audio_path, "rb") as f:
        file_bytes = f.read()

    ext = os.path.splitext(audio_path)[1].lower()
    mime_type = "audio/wav"
    if ext == ".mp3":
        mime_type = "audio/mpeg"
    elif ext in [".m4a", ".mp4"]:
        mime_type = "audio/mp4"

    boundary = f"----WebKitFormBoundary{hashlib.md5(str(time.time()).encode()).hexdigest()}"
    parts = []

    fields = [
        ("model", "whisper-large-v3"),
        ("response_format", "verbose_json"),
        ("language", language),
        ("timestamp_granularities[]", "word"),
        ("timestamp_granularities[]", "segment"),
    ]
    for k, v in fields:
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )

    file_header = (
        f"--{boundary}\r\n"
        f"Content-Disposition: form-data; name=\"file\"; filename=\"{os.path.basename(audio_path)}\"\r\n"
        f"Content-Type: {mime_type}\r\n\r\n"
    ).encode("utf-8")
    parts.append(file_header + file_bytes + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))

    payload = b"".join(parts)
    headers = {
        "Authorization": f"Bearer {api_key.strip()}",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
        "User-Agent": "KlipinAI/1.0",
    }
    url = "https://api.groq.com/openai/v1/audio/transcriptions"

    if http_post_fn is not None:
        resp_bytes = http_post_fn(url, payload, headers)
    else:
        req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=90) as response:
            resp_bytes = response.read()

    data = json.loads(resp_bytes.decode("utf-8"))

    groq_words: List[SubtitleWord] = []
    for w in data.get("words", []):
        word_text = str(w.get("word", "")).strip()
        if not word_text:
            continue
        try:
            start_t = round(float(w.get("start", 0.0)), 2)
            end_t = round(float(w.get("end", start_t + 0.3)), 2)
            if end_t <= start_t:
                end_t = round(start_t + 0.25, 2)
            groq_words.append(
                SubtitleWord(
                    word=word_text,
                    start=start_t,
                    end=end_t,
                    confidence=1.0,
                )
            )
        except Exception:
            continue

    raw_segments: List[SubtitleSegment] = []
    groq_segs = data.get("segments", [])
    if groq_segs:
        for idx, s in enumerate(groq_segs, start=1):
            seg_text = str(s.get("text", "")).strip()
            seg_start = round(float(s.get("start", 0.0)), 2)
            seg_end = round(float(s.get("end", seg_start + 1.0)), 2)
            seg_words = [
                w for w in groq_words
                if w.start >= (seg_start - 0.1) and w.end <= (seg_end + 0.1)
            ]
            raw_segments.append(
                SubtitleSegment(
                    id=idx,
                    start=seg_start,
                    end=seg_end,
                    text=seg_text,
                    words=seg_words,
                )
            )
    elif groq_words:
        current_chunk: List[SubtitleWord] = []
        seg_id = 1
        for i, w in enumerate(groq_words):
            current_chunk.append(w)
            is_end = w.word.endswith((".", "!", "?")) or len(current_chunk) >= 8 or i == len(groq_words) - 1
            if is_end:
                raw_segments.append(
                    SubtitleSegment(
                        id=seg_id,
                        start=current_chunk[0].start,
                        end=current_chunk[-1].end,
                        text=" ".join(cw.word for cw in current_chunk),
                        words=current_chunk,
                    )
                )
                current_chunk = []
                seg_id += 1

    return normalize_transcript_segments(raw_segments)


class TranscriptionError(RuntimeError):
    """Raised when Indonesian speech-to-text transcription fails after retries."""
    pass


normalize_word_timestamps = normalize_transcript_segments


def transcribe_indonesian_audio_with_meta(
    audio_path: str,
    language: str = "id",
    model_size: str = "tiny",
    use_cache: bool = True,
    max_retries: int = 2,
    retry_delay_sec: float = 0.5,
    model_factory: Optional[Callable[[str], object]] = None,
    groq_api_key: Optional[str] = None,
    gemini_api_key: Optional[str] = None,
    groq_http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
) -> Tuple[List[SubtitleSegment], bool]:
    """
    Transcribe 16kHz WAV audio into Indonesian SubtitleSegments with word-level timestamps.
    Order of preference:
    1. Groq Cloud Whisper (whisper-large-v3, ultra fast & high accuracy)
    2. Local faster-whisper (if model installed)
    3. Google Gemini Audio transcription fallback
    Returns (segments, cache_hit).
    Never fabricates fake transcripts on failure.
    """
    if not os.path.exists(audio_path):
        raise FileNotFoundError(f"Audio file not found: {audio_path}")

    audio_sha256 = compute_audio_sha256(audio_path)
    cache_key = _transcript_cache_key(audio_sha256, language, model_size)
    if use_cache:
        cached = get_cached_transcript(cache_key)
        if cached:
            logger.info(f"Transcript cache HIT for SHA-256 {audio_sha256[:12]} ({language}/{model_size})")
            return cached, True

    last_error: Optional[Exception] = None

    for attempt in range(max_retries + 1):
        try:
            # 1. Groq Cloud Whisper (Ultra fast & zero GPU required)
            effective_groq = groq_api_key or os.environ.get("GROQ_API_KEY", "")
            if effective_groq and effective_groq != "MY_GROQ_API_KEY":
                try:
                    logger.info("Transcribing audio using Groq Cloud Whisper (whisper-large-v3)...")
                    normalized = _transcribe_with_groq_rest(
                        audio_path,
                        effective_groq,
                        language=language,
                        http_post_fn=groq_http_post_fn,
                    )
                    if normalized:
                        if use_cache:
                            save_cached_transcript(cache_key, normalized)
                        return normalized, False
                except Exception as groq_err:
                    logger.warning(f"Groq Cloud Whisper failed ({groq_err}), falling back to local faster-whisper or Gemini...")

            # 2. Local faster-whisper
            if model_factory is not None or FASTER_WHISPER_AVAILABLE:
                model = (
                    model_factory(model_size)
                    if model_factory is not None
                    else _get_whisper_model(model_size)
                )
                segments_gen, info = model.transcribe(
                    audio_path,
                    language=language,
                    word_timestamps=True,
                    vad_filter=True,
                    vad_parameters=dict(min_silence_duration_ms=400),
                )
                lang_prob = getattr(info, "language_probability", 1.0)
                logger.info(
                    f"Detected language '{getattr(info, 'language', language)}' (prob={lang_prob:.2f})"
                )
                raw_results: List[SubtitleSegment] = []
                for idx, seg in enumerate(segments_gen, start=1):
                    words: List[SubtitleWord] = []
                    if getattr(seg, "words", None):
                        for w in seg.words:
                            words.append(
                                SubtitleWord(
                                    word=w.word.strip(),
                                    start=round(float(w.start), 2),
                                    end=round(float(w.end), 2),
                                    confidence=round(float(getattr(w, "probability", 1.0)), 3),
                                )
                            )
                    raw_results.append(
                        SubtitleSegment(
                            id=idx,
                            start=round(float(seg.start), 2),
                            end=round(float(seg.end), 2),
                            text=seg.text.strip(),
                            words=words,
                        )
                    )

                normalized = normalize_transcript_segments(raw_results)
                if normalized:
                    if use_cache:
                        save_cached_transcript(cache_key, normalized)
                    return normalized, False
                raise TranscriptionError("faster-whisper tidak mendeteksi ucapan dalam berkas audio.")

            # 3. Fallback to server-side Gemini Audio transcription if GEMINI_API_KEY is configured
            effective_gemini = gemini_api_key or os.environ.get("GEMINI_API_KEY", "")
            if effective_gemini and effective_gemini != "MY_GEMINI_API_KEY":
                logger.info("Transcribing audio using Google Gemini Flash fallback...")
                normalized = _transcribe_with_gemini_rest(audio_path, effective_gemini)
                if normalized:
                    if use_cache:
                        save_cached_transcript(cache_key, normalized)
                    return normalized, False

            raise TranscriptionError(
                "Layanan transkripsi belum siap: masukkan GROQ_API_KEY (gratis di console.groq.com), instal 'faster-whisper', atau konfigurasikan GEMINI_API_KEY di server."
            )

        except Exception as e:
            last_error = e
            logger.warning(f"Transcription attempt {attempt + 1}/{max_retries + 1} failed: {e}")
            if attempt < max_retries:
                time.sleep(retry_delay_sec * (2 ** attempt))

    raise TranscriptionError(f"Transkripsi Bahasa Indonesia gagal: {last_error}")


def transcribe_indonesian_audio(
    audio_path: str,
    language: str = "id",
    model_size: str = "tiny",
    use_cache: bool = True,
    max_retries: int = 2,
    retry_delay_sec: float = 0.5,
    model_factory: Optional[Callable[[str], object]] = None,
) -> List[SubtitleSegment]:
    """Backwards-compatible wrapper returning List[SubtitleSegment]."""
    segments, _ = transcribe_indonesian_audio_with_meta(
        audio_path=audio_path,
        language=language,
        model_size=model_size,
        use_cache=use_cache,
        max_retries=max_retries,
        retry_delay_sec=retry_delay_sec,
        model_factory=model_factory,
    )
    return segments


def transcribe_long_form_video(
    video_path: str,
    total_duration: float,
    temp_dir: str = "/tmp/klipin_temp",
    window_seconds: float = 600.0,
    segment_window_sec: Optional[float] = None,
    language: str = "id",
    model_size: str = "tiny",
    use_cache: bool = True,
    max_retries: int = 2,
    job_id: str = "longform",
    model_factory: Optional[Callable[[str], object]] = None,
    groq_api_key: Optional[str] = None,
    gemini_api_key: Optional[str] = None,
    is_cancelled_fn: Optional[Callable[[], bool]] = None,
    on_window_progress: Optional[Callable[[int, int, float, float], None]] = None,
) -> Tuple[List[SubtitleSegment], bool]:
    """
    Process long-form video (e.g., 20 minutes to 3+ hours) in manageable audio segments
    (default 600s / 10 minutes per window).
    Extracts each window's 16kHz mono WAV via FFmpeg input-seeking (-ss before -i),
    transcribes with faster-whisper, maps word and segment timestamps back to the
    original video timeline (+ window_start), and deletes the temporary window WAV
    immediately so complete audio is never kept in RAM or disk.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Source video not found: {video_path}")

    os.makedirs(temp_dir, exist_ok=True)
    effective_dur = max(1.0, float(total_duration))
    win_sec = max(1.0, float(segment_window_sec if segment_window_sec is not None else window_seconds))

    # Check whole-video SHA-256 cache first
    video_sha256 = compute_audio_sha256(video_path)
    cache_key = _transcript_cache_key(
        video_sha256,
        language,
        model_size,
        scope=f"video-{win_sec:g}s",
    )
    if use_cache:
        cached = get_cached_transcript(cache_key)
        if cached:
            logger.info(
                f"Long-form video transcript cache HIT for {video_sha256[:12]} "
                f"({language}/{model_size}/{win_sec:g}s)"
            )
            return cached, True

    total_windows = max(1, int(math.ceil(effective_dur / win_sec)))
    window_results: List[Tuple[float, List[SubtitleSegment]]] = []
    any_cache_hit = False

    for w_idx in range(total_windows):
        if is_cancelled_fn and is_cancelled_fn():
            raise InterruptedError("Transkripsi dibatalkan oleh pengguna.")

        win_start = round(w_idx * win_sec, 2)
        win_dur = round(min(win_sec, effective_dur - win_start), 2)
        if win_dur <= 0.1:
            break

        if on_window_progress:
            on_window_progress(w_idx + 1, total_windows, win_start, win_start + win_dur)

        wav_window_path = os.path.join(
            temp_dir, f"{job_id}_win_{w_idx + 1:03d}_{int(win_start)}s.wav"
        )
        try:
            extract_audio_segment(
                video_path=video_path,
                output_wav_path=wav_window_path,
                start_time=win_start,
                duration=win_dur,
            )
            try:
                segs, hit = transcribe_indonesian_audio_with_meta(
                    audio_path=wav_window_path,
                    language=language,
                    model_size=model_size,
                    use_cache=use_cache,
                    max_retries=max_retries,
                    model_factory=model_factory,
                    groq_api_key=groq_api_key,
                    gemini_api_key=gemini_api_key,
                )
                if hit:
                    any_cache_hit = True
                clamped_segs: List[SubtitleSegment] = []
                for s in segs:
                    if s.start >= win_dur:
                        continue
                    c_start = round(max(0.0, min(s.start, win_dur - 0.05)), 2)
                    c_end = round(max(c_start + 0.05, min(s.end, win_dur)), 2)
                    scale = (c_end - c_start) / max(0.05, s.end - s.start) if s.end > win_dur else 1.0
                    c_words: List[SubtitleWord] = []
                    for w in s.words or []:
                        w_s = round(c_start + (w.start - s.start) * scale, 2)
                        w_e = round(max(w_s + 0.02, min(c_end, c_start + (w.end - s.start) * scale)), 2)
                        c_words.append(
                            SubtitleWord(word=w.word, start=w_s, end=w_e, confidence=w.confidence)
                        )
                    clamped_segs.append(
                        SubtitleSegment(
                            id=s.id,
                            start=c_start,
                            end=c_end,
                            text=s.text,
                            words=c_words,
                        )
                    )
                window_results.append((win_start, clamped_segs))
            except Exception as win_err:
                message = str(win_err).lower()
                no_speech_window = "tidak mendeteksi ucapan" in message or "no speech" in message
                if no_speech_window:
                    logger.info(
                        f"Window {w_idx + 1}/{total_windows} ({win_start}s-{win_start + win_dur}s) berisi audio tanpa ucapan."
                    )
                else:
                    logger.warning(
                        f"Window {w_idx + 1}/{total_windows} ({win_start}s-{win_start + win_dur}s) transcription failed: {win_err}"
                    )
                    raise
        finally:
            if os.path.exists(wav_window_path):
                try:
                    os.remove(wav_window_path)
                except Exception:
                    pass

    merged = shift_and_merge_segmented_transcripts(window_results)
    if not merged:
        raise TranscriptionError(
            "Tidak terdeteksi ucapan Bahasa Indonesia yang dapat ditranskripsi di seluruh segmen audio video."
        )

    if use_cache:
        save_cached_transcript(cache_key, merged)

    return merged, any_cache_hit
