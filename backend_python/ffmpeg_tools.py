"""
Klipin AI - FFmpeg & FFprobe Tools
Handles video metadata extraction, audio extraction, aspect ratio reframing,
synchronized ASS/SRT subtitle generation with word-level karaoke tags,
and MP4 rendering with FFmpeg.
"""

import json
import logging
import os
import re
import shutil
import subprocess
from typing import Dict, Any, Optional, List
from .models import VideoMetadata, VideoStreamInfo, AudioStreamInfo, SubtitleSegment, SubtitleWord

EMOJI_KEYWORDS = {
    "uang": "💸", "cuan": "💸", "kaya": "💰", "duit": "💵", "bayar": "💳", "untung": "📈", "profit": "📈", "omset": "💰",
    "roket": "🚀", "cepat": "⚡", "kilat": "⚡", "terbang": "✈️",
    "api": "🔥", "viral": "🔥", "panas": "🔥", "gila": "🤯", "meledak": "💥",
    "fokus": "🎯", "target": "🎯", "gol": "⚽", "tujuan": "🏁",
    "ide": "💡", "solusi": "💡", "trik": "✨", "rahasia": "🤫",
    "stop": "🛑", "bahaya": "⚠️", "awas": "⚠️", "jangan": "🚫", "salah": "❌",
    "waktu": "⏰", "jam": "⏳", "detik": "⏱️",
    "otak": "🧠", "mikir": "🤔", "cerdas": "💡", "pintar": "🎓",
    "senang": "😄", "ketawa": "😂", "lucu": "🤣", "mantap": "👍", "keren": "😎",
    "cinta": "❤️", "suka": "💖", "hati": "❤️",
}

def enrich_word_with_emoji(word: str) -> str:
    clean = re.sub(r"[^\w]", "", word).lower()
    if clean in EMOJI_KEYWORDS:
        return f"{word} {EMOJI_KEYWORDS[clean]}"
    return word

logger = logging.getLogger("klipin.ffmpeg")

FFMPEG_BIN = shutil.which("ffmpeg") or "/usr/bin/ffmpeg"
FFPROBE_BIN = shutil.which("ffprobe") or "/usr/bin/ffprobe"


def validate_video_container(file_path: str) -> bool:
    """Validate that rendered file exists, is non-empty (>512 bytes), and has a valid video container header."""
    if not os.path.exists(file_path) or os.path.getsize(file_path) < 512:
        return False
    try:
        with open(file_path, "rb") as f:
            head = f.read(64)
            if len(head) < 4:
                return False
            if head[:4] == b"\x1a\x45\xdf\xa3":
                return True
            if head[0] == 0x47 and len(head) >= 8:
                return True
            if head[:4] == b"RIFF" and head[8:12] in (b"AVI ", b"AVIX"):
                return True
            if any(b in head for b in (b"ftyp", b"moov", b"mdat", b"wide", b"free")):
                return True
            return False
    except Exception:
        return False


def check_ffmpeg_installed() -> Dict[str, Any]:
    """Verify FFmpeg and ffprobe binaries are reachable."""
    has_ffmpeg = os.path.exists(FFMPEG_BIN) and os.access(FFMPEG_BIN, os.X_OK)
    has_ffprobe = os.path.exists(FFPROBE_BIN) and os.access(FFPROBE_BIN, os.X_OK)
    version = None
    if has_ffmpeg:
        try:
            res = subprocess.run([FFMPEG_BIN, "-version"], capture_output=True, text=True, timeout=5)
            first_line = res.stdout.splitlines()[0] if res.stdout else ""
            version = first_line.split("Copyright")[0].strip()
        except Exception as e:
            logger.warning(f"Failed to get ffmpeg version: {e}")

    return {
        "ffmpeg": has_ffmpeg,
        "ffprobe": has_ffprobe,
        "version": version,
        "ffmpeg_path": FFMPEG_BIN,
        "ffprobe_path": FFPROBE_BIN,
    }


def probe_video(file_path: str) -> VideoMetadata:
    """Extract metadata using ffprobe with JSON output."""
    if not os.path.exists(file_path):
        raise FileNotFoundError(f"Source video not found: {file_path}")

    cmd = [
        FFPROBE_BIN,
        "-v", "quiet",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        file_path,
    ]

    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=15, check=True)
        data = json.loads(proc.stdout)
    except subprocess.CalledProcessError as e:
        logger.error(f"ffprobe error: {e.stderr}")
        raise RuntimeError(f"Gagal membaca metadata video dengan ffprobe: {e.stderr}")
    except json.JSONDecodeError as e:
        raise RuntimeError(f"Gagal mem-parse output ffprobe: {e}")

    format_info = data.get("format", {})
    streams = data.get("streams", [])

    duration = float(format_info.get("duration", 0.0))
    filesize = int(format_info.get("size", os.path.getsize(file_path)))
    format_name = format_info.get("format_name", "unknown")

    video_info = None
    audio_info = None

    for s in streams:
        codec_type = s.get("codec_type")
        if codec_type == "video" and video_info is None:
            width = int(s.get("width", 0))
            height = int(s.get("height", 0))

            fps = 30.0
            r_frame_rate = s.get("r_frame_rate", "30/1")
            if "/" in r_frame_rate:
                try:
                    num, den = r_frame_rate.split("/")
                    if float(den) > 0:
                        fps = round(float(num) / float(den), 2)
                except Exception:
                    pass

            v_duration = float(s.get("duration", duration))
            video_info = VideoStreamInfo(
                width=width,
                height=height,
                fps=fps,
                duration=v_duration,
                codec_name=s.get("codec_name", "unknown"),
                bitrate=int(s.get("bit_rate")) if s.get("bit_rate") else None,
            )
        elif codec_type == "audio" and audio_info is None:
            audio_info = AudioStreamInfo(
                codec_name=s.get("codec_name", "unknown"),
                sample_rate=int(s.get("sample_rate", 44100)),
                channels=int(s.get("channels", 2)),
                duration=float(s.get("duration", duration)),
                bitrate=int(s.get("bit_rate")) if s.get("bit_rate") else None,
            )

    if video_info is None:
        raise RuntimeError("Berkas tidak memiliki stream video yang valid.")

    return VideoMetadata(
        filename=os.path.basename(file_path),
        filepath=os.path.abspath(file_path),
        filesize_bytes=filesize,
        format_name=format_name,
        duration=duration,
        video_stream=video_info,
        audio_stream=audio_info,
    )


def extract_audio_segment(
    video_path: str,
    output_wav_path: str,
    start_time: float = 0.0,
    duration: Optional[float] = None,
) -> str:
    """
    Extract a 16kHz mono WAV audio segment [start_time, start_time + duration]
    using fast input-side seeking (-ss before -i) so long 1-3+ hour videos
    are processed incrementally without keeping complete audio in RAM or disk.
    """
    if not os.path.exists(video_path):
        raise FileNotFoundError(f"Video file not found: {video_path}")

    os.makedirs(os.path.dirname(os.path.abspath(output_wav_path)), exist_ok=True)

    cmd = [FFMPEG_BIN, "-y"]
    if start_time > 0:
        cmd.extend(["-ss", str(round(start_time, 3))])
    if duration is not None and duration > 0:
        cmd.extend(["-t", str(round(duration, 3))])

    cmd.extend([
        "-i", video_path,
        "-vn",
        "-acodec", "pcm_s16le",
        "-ar", "16000",
        "-ac", "1",
        output_wav_path,
    ])

    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=600)
    except subprocess.CalledProcessError as e:
        logger.error(f"FFmpeg audio extraction failed: {e.stderr}")
        raise RuntimeError(f"Gagal mengekstrak audio: {e.stderr}")

    if not os.path.exists(output_wav_path) or os.path.getsize(output_wav_path) == 0:
        raise RuntimeError("Ekstraksi audio menghasilkan berkas kosong.")

    return output_wav_path


def extract_audio(video_path: str, output_wav_path: str) -> str:
    """
    Extract 16kHz mono WAV audio from video for accurate speech transcription.
    """
    return extract_audio_segment(video_path, output_wav_path, start_time=0.0, duration=None)



def hex_to_ass_bgr(hex_color: str) -> str:
    """Convert #RRGGBB hex string into ASS &H00BBGGRR format."""
    clean = hex_color.strip().lstrip("#")
    if len(clean) == 6:
        r, g, b = clean[0:2], clean[2:4], clean[4:6]
        return f"&H00{b.upper()}{g.upper()}{r.upper()}"
    return "&H00FFFFFF"


def format_ass_time(seconds: float) -> str:
    """Format seconds into ASS subtitle timestamp format: H:MM:SS.cc"""
    clamped = max(0.0, float(seconds))
    total_centis = int(round(clamped * 100))
    hrs = total_centis // 360000
    rem = total_centis % 360000
    mins = rem // 6000
    rem = rem % 6000
    secs = rem // 100
    centis = rem % 100
    return f"{hrs}:{mins:02d}:{secs:02d}.{centis:02d}"


def format_srt_time(seconds: float) -> str:
    """Format seconds into SRT timestamp format: HH:MM:SS,mmm"""
    clamped = max(0.0, float(seconds))
    total_ms = int(round(clamped * 1000))
    hrs = total_ms // 3600000
    rem = total_ms % 3600000
    mins = rem // 60000
    rem = rem % 60000
    secs = rem // 1000
    ms = rem % 1000
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def _sanitize_ass_token(text: str) -> str:
    return text.replace("{", "").replace("}", "").replace("\\", "").strip()


def create_ass_subtitles(
    subtitles: List[SubtitleSegment],
    output_ass_path: str,
    font_name: str = "Plus Jakarta Sans",
    font_size: int = 48,
    primary_color_hex: str = "#FFFFFF",
    highlight_color_hex: str = "#A3E635",
    position: str = "bottom",
    all_caps: bool = True,
    karaoke_enabled: bool = True,
    max_words_per_line: int = 4,
    clip_offset: float = 0.0,
    clip_duration: Optional[float] = None,
    hook_style: Optional[str] = None,
    hook_scale: float = 1.0,
    hook_color_hex: str = "#EF4444",
    hook_position_y: float = 0.35,
    hook_line1: Optional[str] = None,
    hook_line2: Optional[str] = None,
    hook_line3: Optional[str] = None,
    hook_default: Optional[str] = None,
    hook_duration: float = 4.5,
    watermark_text: Optional[str] = None,
    watermark_position: str = "bottom-right",
    watermark_opacity: float = 0.8,
    play_res_x: int = 1080,
    play_res_y: int = 1920,
) -> str:
    """
    Generate an Advanced SubStation Alpha (.ass) file synchronized to a clip's
    [clip_offset, clip_offset + clip_duration] window.
    Supports word-level karaoke timing tags ({\\k<cs>}), line chunking, and
    high-impact Hook Graphic overlays (both 3-Baris and Default Quote Box styles).
    """
    os.makedirs(os.path.dirname(os.path.abspath(output_ass_path)), exist_ok=True)

    primary_bgr = hex_to_ass_bgr(primary_color_hex)
    highlight_bgr = hex_to_ass_bgr(highlight_color_hex)
    hook_color_bgr = hex_to_ass_bgr(hook_color_hex)

    # The script is authored in the exact output pixel space so libass never stretches
    # glyphs on non-9:16 outputs. Sizes were designed for a 1080-wide vertical canvas, so
    # they scale with the short side; vertical offsets scale with the frame height.
    res_x = max(2, int(play_res_x or 1080))
    res_y = max(2, int(play_res_y or 1920))
    fscale = min(res_x, res_y) / 1080.0
    vscale = res_y / 1920.0
    font_size = max(8, int(round(font_size * fscale)))

    # Alignment: 2 = bottom center, 5 = middle center, 8 = top center
    # Bottom margin keeps captions above platform UI (safe area ~14% of height).
    if position == "top":
        alignment = 8
        margin_v = int(round(180 * vscale))
    elif position == "middle":
        alignment = 5
        margin_v = 0
    else:
        alignment = 2
        margin_v = int(round(280 * vscale))
    margin_h = int(round(50 * fscale))

    style_primary = highlight_bgr if karaoke_enabled else primary_bgr
    style_secondary = primary_bgr

    # Vertical coordinate of the hook overlay inside the output canvas
    hook_scale = max(0.5, min(2.5, float(hook_scale or 1.0)))
    hs = hook_scale * fscale
    pos_v = max(int(res_y * 0.05), min(int(res_y * 0.94), int(res_y * (1.0 - float(hook_position_y if hook_position_y is not None else 0.35)))))
    l1_margin = pos_v + int(64 * hs)
    l2_margin = pos_v
    l3_margin = max(int(40 * vscale), pos_v - int(60 * hs))
    hook_margin_h = int(round(40 * fscale))
    wm_margin = int(round(48 * fscale))

    wm_align = 3
    if watermark_position == "bottom-left":
        wm_align = 1
    elif watermark_position == "top-left":
        wm_align = 7
    elif watermark_position == "top-right":
        wm_align = 9

    alpha_hex = format(int(round((1.0 - max(0.1, min(1.0, float(watermark_opacity or 0.8)))) * 255)), "02X")

    header = f"""[Script Info]
Title: Klipin AI Synchronized Subtitles with Hook Overlay
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
PlayResX: {res_x}
PlayResY: {res_y}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{font_name},{font_size},{style_primary},{style_secondary},&H00000000,&H90000000,-1,0,0,0,100,100,0,0,1,{max(1, round(3 * fscale))},{max(1, round(2 * fscale))},{alignment},{margin_h},{margin_h},{margin_v},1
Style: HookL1,{font_name},{int(40 * hs)},&H00FFFFFF,&H00FFFFFF,&H00000000,&H000A0A0A,-1,0,0,0,100,100,1,0,3,{max(1, int(8 * fscale))},0,2,{hook_margin_h},{hook_margin_h},{l1_margin},1
Style: HookL2,{font_name},{int(68 * hs)},{hook_color_bgr},{hook_color_bgr},&H00000000,&H000A0A0A,-1,0,0,0,100,100,2,0,3,{max(1, int(12 * fscale))},0,2,{hook_margin_h},{hook_margin_h},{l2_margin},1
Style: HookL3,{font_name},{int(38 * hs)},&H00E0E0E0,&H00E0E0E0,&H00000000,&H000A0A0A,-1,0,0,0,100,100,1,0,3,{max(1, int(8 * fscale))},0,2,{hook_margin_h},{hook_margin_h},{l3_margin},1
Style: HookDefault,{font_name},{int(48 * hs)},&H00000000,&H00000000,&H00FFFFFF,{hook_color_bgr},-1,0,0,0,100,100,1,0,3,{max(1, int(10 * fscale))},0,2,{hook_margin_h},{hook_margin_h},{pos_v},1
Style: Watermark,{font_name},{max(8, int(32 * fscale))},&H{alpha_hex}FFFFFF,&H{alpha_hex}FFFFFF,&H80000000,&H90000000,1,0,0,0,100,100,0,0,1,2,2,{wm_align},{wm_margin},{wm_margin},{wm_margin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""

    events: List[str] = []

    # Render anti-copas watermark across the entire clip duration
    if watermark_text and watermark_text.strip():
        eff_clip_dur = clip_duration if clip_duration is not None else 3600.0
        wm_end_str = format_ass_time(eff_clip_dur)
        events.append(f"Dialogue: 2,0:00:00.00,{wm_end_str},Watermark,,0,0,0,,{_sanitize_ass_token(watermark_text)}")

    # Render prominent Hook Graphic Overlay during the opening seconds
    if hook_style:
        eff_hook_dur = min(hook_duration, clip_duration if clip_duration is not None else hook_duration)
        h_end_str = format_ass_time(eff_hook_dur)
        if hook_style in ("capcut_pill", "capcut_box", "3-baris"):
            if hook_line1:
                events.append(f"Dialogue: 1,0:00:00.00,{h_end_str},HookL1,,0,0,0,,{_sanitize_ass_token(hook_line1)}")
            if hook_line2:
                events.append(f"Dialogue: 1,0:00:00.00,{h_end_str},HookL2,,0,0,0,,{_sanitize_ass_token(hook_line2.upper())}")
            if hook_line3:
                events.append(f"Dialogue: 1,0:00:00.00,{h_end_str},HookL3,,0,0,0,,{_sanitize_ass_token(hook_line3)}")
        elif hook_default or hook_line1 or hook_line2:
            hook_txt = hook_default or f"{hook_line1 or ''} {hook_line2 or ''}".strip()
            events.append(f"Dialogue: 1,0:00:00.00,{h_end_str},HookDefault,,0,0,0,,[“] {_sanitize_ass_token(hook_txt)}")
    clip_end_abs = (clip_offset + clip_duration) if clip_duration is not None else float("inf")
    chunk_size = max(1, int(max_words_per_line))

    for seg in subtitles:
        if seg.end <= clip_offset or seg.start >= clip_end_abs:
            continue

        # Gather words or synthesize word timings from segment text
        seg_words: List[SubtitleWord] = list(seg.words or [])
        if not seg_words:
            tokens = seg.text.split()
            if not tokens:
                continue
            step = max(0.1, (seg.end - seg.start) / len(tokens))
            for i, tok in enumerate(tokens):
                seg_words.append(
                    SubtitleWord(
                        word=tok,
                        start=round(seg.start + i * step, 2),
                        end=round(seg.start + (i + 1) * step, 2),
                    )
                )

        # Filter words overlapping the clip window
        visible_words = [
            w for w in seg_words if w.end > clip_offset and w.start < clip_end_abs
        ]
        if not visible_words:
            continue

        # Break at audible pauses before applying the line-size limit. Keeping a
        # long pause inside one ASS dialogue makes karaoke advance immediately
        # over the gap because ASS has no implicit timing between words.
        chunks: List[List[SubtitleWord]] = []
        current_chunk: List[SubtitleWord] = []
        for word in visible_words:
            if current_chunk and word.start - current_chunk[-1].end >= 0.35:
                chunks.append(current_chunk)
                current_chunk = []
            current_chunk.append(word)
            if len(current_chunk) == chunk_size:
                chunks.append(current_chunk)
                current_chunk = []
        if current_chunk:
            chunks.append(current_chunk)

        for chunk in chunks:
            rel_start = max(0.0, chunk[0].start - clip_offset)
            rel_end = max(rel_start + 0.08, chunk[-1].end - clip_offset)
            if clip_duration is not None:
                rel_end = min(clip_duration, rel_end)
            if rel_end <= rel_start:
                rel_end = rel_start + 0.08

            start_str = format_ass_time(rel_start)
            end_str = format_ass_time(rel_end)

            if karaoke_enabled:
                parts: List[str] = []
                cursor = rel_start
                for w in chunk:
                    w_rel_start = max(cursor, w.start - clip_offset)
                    w_rel_end = max(w_rel_start + 0.04, w.end - clip_offset)
                    if clip_duration is not None:
                        w_rel_end = min(clip_duration, w_rel_end)
                    dur_cs = max(4, int(round((w_rel_end - w_rel_start) * 100)))
                    raw_token = w.word.upper() if all_caps else w.word
                    raw_token = enrich_word_with_emoji(raw_token)
                    token = _sanitize_ass_token(raw_token)
                    if token:
                        parts.append(f"{{\\k{dur_cs}}}{token}")
                    cursor = w_rel_end
                line_text = " ".join(parts)
            else:
                tokens = [
                    _sanitize_ass_token(enrich_word_with_emoji(w.word.upper() if all_caps else w.word))
                    for w in chunk
                ]
                line_text = " ".join(t for t in tokens if t)

            if line_text:
                events.append(
                    f"Dialogue: 0,{start_str},{end_str},Default,,0,0,0,,{line_text}"
                )

    content = header + "\n".join(events) + "\n"
    with open(output_ass_path, "w", encoding="utf-8") as f:
        f.write(content)

    return output_ass_path


def create_srt_subtitles(
    subtitles: List[SubtitleSegment],
    output_srt_path: str,
    all_caps: bool = False,
    clip_offset: float = 0.0,
    clip_duration: Optional[float] = None,
) -> str:
    """Generate a synchronized .srt subtitle file shifted by clip_offset."""
    os.makedirs(os.path.dirname(os.path.abspath(output_srt_path)), exist_ok=True)
    clip_end_abs = (clip_offset + clip_duration) if clip_duration is not None else float("inf")

    blocks: List[str] = []
    idx = 1
    for seg in subtitles:
        if seg.end <= clip_offset or seg.start >= clip_end_abs:
            continue
        rel_start = max(0.0, seg.start - clip_offset)
        rel_end = max(rel_start + 0.1, seg.end - clip_offset)
        if clip_duration is not None:
            rel_end = min(clip_duration, rel_end)
        text = seg.text.upper() if all_caps else seg.text
        blocks.append(
            f"{idx}\n{format_srt_time(rel_start)} --> {format_srt_time(rel_end)}\n{text.strip()}\n"
        )
        idx += 1

    with open(output_srt_path, "w", encoding="utf-8") as f:
        f.write("\n".join(blocks))
    return output_srt_path


def render_reframe_clip(
    source_video: str,
    output_path: str,
    start_time: float,
    end_time: float,
    aspect_ratio: str = "9:16",
    crop_mode: str = "blur_background",
    subtitles_ass_path: Optional[str] = None,
) -> str:
    """
    Renders clip trimmed to [start_time, end_time], reframed to target aspect ratio
    (default 1080x1920 9:16 vertical), with blurred background filling sides and
    optional burned-in synchronized ASS subtitles.
    """
    if not os.path.exists(source_video):
        raise FileNotFoundError(f"Source video file not found: {source_video}")

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    duration = round(end_time - start_time, 3)
    if duration <= 0:
        raise ValueError("End time must be greater than start time")

    if aspect_ratio == "9:16":
        out_w, out_h = 1080, 1920
    elif aspect_ratio == "4:5":
        out_w, out_h = 1080, 1350
    elif aspect_ratio == "1:1":
        out_w, out_h = 1080, 1080
    else:
        out_w, out_h = 1920, 1080

    if crop_mode == "blur_background":
        filter_str = (
            f"[0:v]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
            f"crop={out_w}:{out_h},boxblur=24:6[bg];"
            f"[0:v]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2[vbase]"
        )
        last_v = "vbase"
    elif crop_mode in ("center_crop", "smart_speaker_track", "auto_speaker"):
        filter_str = (
            f"[0:v]scale={out_w}:{out_h}:force_original_aspect_ratio=increase,"
            f"crop={out_w}:{out_h}:(iw-{out_w})/2:(ih-{out_h})/2[vbase]"
        )
        last_v = "vbase"
    elif crop_mode == "split_screen" and out_h > out_w:
        top_h = (out_h // 4) * 2
        bot_h = out_h - top_h
        filter_str = (
            f"[0:v]split=2[ssl][ssr];"
            f"[ssl]crop=iw/2:ih:0:0,scale={out_w}:{top_h}:force_original_aspect_ratio=increase,crop={out_w}:{top_h}[sstop];"
            f"[ssr]crop=iw/2:ih:iw/2:0,scale={out_w}:{bot_h}:force_original_aspect_ratio=increase,crop={out_w}:{bot_h}[ssbot];"
            f"[sstop][ssbot]vstack=inputs=2[vbase]"
        )
        last_v = "vbase"
    else:
        filter_str = (
            f"[0:v]scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,"
            f"pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black[vbase]"
        )
        last_v = "vbase"

    if subtitles_ass_path and os.path.exists(subtitles_ass_path):
        escaped_ass = (
            os.path.abspath(subtitles_ass_path)
            .replace("\\", "/")
            .replace(":", "\\:")
            .replace("'", "\\'")
        )
        filter_str += f";[{last_v}]ass='{escaped_ass}'[vfinal]"
        last_v = "vfinal"

    cmd = [
        FFMPEG_BIN,
        "-y",
        "-ss", str(round(start_time, 3)),
        "-t", str(duration),
        "-i", source_video,
        "-filter_complex", filter_str,
        "-map", f"[{last_v}]",
        "-map", "0:a:0?",
        "-sn",
        "-dn",
        "-map_chapters", "-1",
        "-c:v", "libx264",
        "-preset", "fast",
        "-crf", "22",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output_path,
    ]

    logger.info(f"Rendering clip: {' '.join(cmd)}")
    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=180)
    except subprocess.CalledProcessError as e:
        logger.error(f"FFmpeg render failed: {e.stderr}")
        raise RuntimeError(f"Gagal me-render video klip: {e.stderr[-400:]}")
    except subprocess.TimeoutExpired:
        raise RuntimeError("Render klip timeout melebihi batas waktu (180 detik)")

    if not validate_video_container(output_path):
        raise RuntimeError("Berkas klip hasil render tidak valid, terpotong, atau korup")

    return output_path




def render_auto_split_segment(
    source_video: str,
    output_path: str,
    start_time: float,
    end_time: float,
    preserve_original_format: bool = True,
    aspect_ratio: str = "9:16",
    crop_mode: str = "blur_background",
    subtitles_ass_path: Optional[str] = None,
) -> str:
    """
    Render a single segment for Auto Split mode.
    By default (preserve_original_format=True, subtitles_ass_path=None), preserves the
    original video dimensions, aspect ratio, and audio without cropping, titles,
    transitions, or subtitles, streaming directly via FFmpeg without loading the
    source video into memory.
    """
    if not os.path.exists(source_video):
        raise FileNotFoundError(f"Source video file not found: {source_video}")

    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    duration = round(end_time - start_time, 3)
    if duration <= 0:
        raise ValueError("End time must be greater than start time")

    if not preserve_original_format:
        return render_reframe_clip(
            source_video=source_video,
            output_path=output_path,
            start_time=start_time,
            end_time=end_time,
            aspect_ratio=aspect_ratio,
            crop_mode=crop_mode,
            subtitles_ass_path=subtitles_ass_path,
        )

    cmd = [
        FFMPEG_BIN,
        "-y",
        "-ss", str(round(start_time, 3)),
        "-t", str(duration),
        "-i", source_video,
    ]

    if subtitles_ass_path and os.path.exists(subtitles_ass_path):
        escaped_ass = (
            os.path.abspath(subtitles_ass_path)
            .replace("\\", "/")
            .replace(":", "\\:")
            .replace("'", "\\'")
        )
        cmd.extend(["-vf", f"ass='{escaped_ass}'"])

    cmd.extend([
        "-map", "0:v:0",
        "-map", "0:a?",
        "-c:v", "libx264",
        "-preset", "ultrafast",
        "-crf", "22",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "192k",
        "-movflags", "+faststart",
        output_path,
    ])

    logger.info(f"Rendering auto-split segment: {' '.join(cmd)}")
    try:
        subprocess.run(cmd, capture_output=True, text=True, check=True, timeout=300)
    except subprocess.CalledProcessError as e:
        logger.error(f"FFmpeg auto-split render failed: {e.stderr}")
        raise RuntimeError(f"Gagal me-render segmen video: {e.stderr[-400:]}")
    except subprocess.TimeoutExpired:
        raise RuntimeError("Render segmen timeout melebihi batas waktu (300 detik)")

    if not validate_video_container(output_path):
        raise RuntimeError("Berkas segmen hasil render tidak valid, terpotong, atau korup")

    return output_path
