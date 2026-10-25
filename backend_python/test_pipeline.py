"""
Klipin AI - Comprehensive Video Processing Backend Test Suite
Tests:
- Safe upload validation & filename sanitization
- ffprobe metadata & FFmpeg audio extraction
- faster-whisper word-level timestamp normalization, SHA-256 transcript caching, and retries
- Strict failure honesty (never inventing results when transcription fails)
- Deterministic sentence-boundary-preserving highlight candidate generation
- Optional server-side Gemini ranking & grounded Indonesian title fallback
- Synchronized ASS word-level karaoke & SRT subtitle generation
- Real end-to-end FFmpeg clip rendering with burned-in synchronized subtitles
"""

import json
import os
import subprocess
import tempfile
import time
import unittest
from types import SimpleNamespace
from fastapi.testclient import TestClient

from backend_python.ffmpeg_tools import (
    FFMPEG_BIN,
    check_ffmpeg_installed,
    probe_video,
    create_ass_subtitles,
    create_srt_subtitles,
    format_ass_time,
    format_srt_time,
    hex_to_ass_bgr,
)
from backend_python.transcription import (
    TranscriptionError,
    normalize_word_timestamps,
    transcribe_indonesian_audio_with_meta,
    clear_transcript_cache,
)
import backend_python.transcription as transcription_module
from backend_python.analyzer import (
    split_segments_into_sentences,
    score_hook_strength,
    generate_indonesian_title,
    identify_candidate_moments,
    rank_candidates_with_gemini,
    estimate_auto_split_count,
    calculate_auto_split_segments,
    generate_auto_split_manifest,
)
from backend_python.models import SubtitleSegment, SubtitleWord, SplitManifestEntry
from backend_python.main import app, sanitize_filename, validate_video_magic_bytes
from backend_python.worker import (
    _subtitle_style_for_preset,
    submit_job,
    get_job,
    cancel_job,
    retry_job,
    retry_segment,
    run_processing_pipeline,
    cleanup_temp_files,
)


class FakeWhisperModel:
    """Deterministic faster-whisper stub for testing retries, caching, and word timestamps."""

    def __init__(self, fail_times: int = 0):
        self.fail_times = fail_times
        self.calls = 0

    def transcribe(self, audio_path: str, **kwargs):
        self.calls += 1
        if self.calls <= self.fail_times:
            raise RuntimeError("Transient Whisper runtime error")

        seg1 = SimpleNamespace(
            start=0.0,
            end=4.2,
            text="Rahasia sukses konten kreator ada di tiga detik pertama.",
            words=[
                SimpleNamespace(word="Rahasia", start=0.0, end=0.6, probability=0.98),
                SimpleNamespace(word="sukses", start=0.6, end=1.1, probability=0.97),
                SimpleNamespace(word="konten", start=1.1, end=1.6, probability=0.99),
                SimpleNamespace(word="kreator", start=1.6, end=2.1, probability=0.96),
                SimpleNamespace(word="ada", start=2.1, end=2.4, probability=0.99),
                SimpleNamespace(word="di", start=2.4, end=2.6, probability=0.99),
                SimpleNamespace(word="tiga", start=2.6, end=3.0, probability=0.98),
                SimpleNamespace(word="detik", start=3.0, end=3.5, probability=0.98),
                SimpleNamespace(word="pertama.", start=3.5, end=4.2, probability=0.99),
            ],
        )
        return [seg1], SimpleNamespace(language="id")


class TestKlipinPipeline(unittest.TestCase):

    def setUp(self):
        self.client = TestClient(app)
        clear_transcript_cache()

    def test_ffmpeg_available(self):
        info = check_ffmpeg_installed()
        self.assertTrue(info["ffmpeg"], "FFmpeg binary must be installed and executable")
        self.assertTrue(info["ffprobe"], "ffprobe binary must be installed and executable")
        self.assertIsNotNone(info["version"])

    def test_filename_sanitization(self):
        self.assertEqual(sanitize_filename("../../etc/passwd"), "passwd")
        self.assertEqual(sanitize_filename("my video #1 (special).mp4"), "my_video__1__special_.mp4")
        self.assertTrue(sanitize_filename("").startswith("video_"))

    def test_magic_bytes_validation(self):
        mp4_header = b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00"
        self.assertTrue(validate_video_magic_bytes(mp4_header))

        webm_header = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81"
        self.assertTrue(validate_video_magic_bytes(webm_header))

        text_header = b"This is not a video file at all"
        self.assertFalse(validate_video_magic_bytes(text_header))

    def test_word_timestamp_normalization(self):
        # Overlapping word timestamps and a second segment missing word objects
        raw_segments = [
            SubtitleSegment(
                id=1,
                start=1.0,
                end=3.0,
                text="Halo teman semua.",
                words=[
                    SubtitleWord(word="Halo", start=1.0, end=1.8),
                    SubtitleWord(word="teman", start=1.6, end=2.2),  # overlaps 1.8
                    SubtitleWord(word="semua.", start=2.2, end=2.2),  # zero duration
                ],
            ),
            SubtitleSegment(
                id=2,
                start=3.0,
                end=5.0,
                text="Ini kalimat kedua.",
                words=[],  # should interpolate 3 words
            ),
        ]

        norm = normalize_word_timestamps(raw_segments)
        self.assertEqual(len(norm), 2)

        # Verify monotonicity in segment 1
        w0, w1, w2 = norm[0].words
        self.assertEqual(w0.start, 1.0)
        self.assertGreaterEqual(w1.start, w0.end)
        self.assertGreater(w2.end, w2.start)

        # Verify interpolated words in segment 2
        self.assertEqual(len(norm[1].words), 3)
        self.assertAlmostEqual(norm[1].words[0].start, 3.0, places=2)
        self.assertAlmostEqual(norm[1].words[-1].end, 5.0, places=2)

    def test_transcript_caching_and_retries(self):
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp.write(b"RIFF____WAVEfmt_test_audio_payload_12345")
            wav_path = tmp.name

        try:
            fake_model = FakeWhisperModel(fail_times=1)
            # First call: fails once, retries, succeeds, and caches result
            segments1, hit1 = transcribe_indonesian_audio_with_meta(
                audio_path=wav_path,
                language="id",
                use_cache=True,
                max_retries=2,
                retry_delay_sec=0.01,
                model_factory=lambda _size: fake_model,
            )
            self.assertFalse(hit1)
            self.assertEqual(fake_model.calls, 2)
            self.assertEqual(len(segments1), 1)
            self.assertEqual(len(segments1[0].words), 9)

            # Second call with same audio file: must be served from SHA-256 cache without calling model
            segments2, hit2 = transcribe_indonesian_audio_with_meta(
                audio_path=wav_path,
                language="id",
                use_cache=True,
                max_retries=0,
                model_factory=lambda _size: (_ for _ in ()).throw(
                    AssertionError("Model should not be called on cache hit")
                ),
            )
            self.assertTrue(hit2)
            self.assertEqual(len(segments2), 1)
            self.assertEqual(segments2[0].text, segments1[0].text)

            # Language is part of the cache identity. A different language must
            # not silently reuse the Indonesian transcript for the same bytes.
            other_language_model = FakeWhisperModel(fail_times=0)
            transcribe_indonesian_audio_with_meta(
                audio_path=wav_path,
                language="en",
                use_cache=True,
                max_retries=0,
                model_factory=lambda _size: other_language_model,
            )
            self.assertEqual(other_language_model.calls, 1)
        finally:
            if os.path.exists(wav_path):
                os.remove(wav_path)

    def test_transcription_never_invents_results_on_failure(self):
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp.write(b"RIFF____WAVEfmt_corrupt_payload")
            wav_path = tmp.name

        try:
            always_failing_model = FakeWhisperModel(fail_times=5)
            with self.assertRaises(TranscriptionError):
                transcribe_indonesian_audio_with_meta(
                    audio_path=wav_path,
                    use_cache=False,
                    max_retries=1,
                    retry_delay_sec=0.01,
                    model_factory=lambda _size: always_failing_model,
                )
        finally:
            if os.path.exists(wav_path):
                os.remove(wav_path)

    def test_sentence_boundary_preservation(self):
        # Segment 1 has two sentences inside one segment; Segment 2 & 3 form a single sentence split across two segments
        seg1 = SubtitleSegment(
            id=1,
            start=0.0,
            end=6.0,
            text="Halo teman-teman. Rahasianya ada di tiga detik pertama!",
            words=[
                SubtitleWord(word="Halo", start=0.0, end=0.8),
                SubtitleWord(word="teman-teman.", start=0.8, end=1.8),
                SubtitleWord(word="Rahasianya", start=2.0, end=3.0),
                SubtitleWord(word="ada", start=3.0, end=3.5),
                SubtitleWord(word="di", start=3.5, end=3.8),
                SubtitleWord(word="tiga", start=3.8, end=4.4),
                SubtitleWord(word="detik", start=4.4, end=5.1),
                SubtitleWord(word="pertama!", start=5.1, end=6.0),
            ],
        )
        seg2 = SubtitleSegment(
            id=2,
            start=6.1,
            end=9.0,
            text="Jangan pernah mulai video dengan",
            words=[
                SubtitleWord(word="Jangan", start=6.1, end=6.7),
                SubtitleWord(word="pernah", start=6.7, end=7.3),
                SubtitleWord(word="mulai", start=7.3, end=7.9),
                SubtitleWord(word="video", start=7.9, end=8.5),
                SubtitleWord(word="dengan", start=8.5, end=9.0),
            ],
        )
        seg3 = SubtitleSegment(
            id=3,
            start=9.0,
            end=12.5,
            text="intro yang membosankan.",
            words=[
                SubtitleWord(word="intro", start=9.0, end=9.8),
                SubtitleWord(word="yang", start=9.8, end=10.5),
                SubtitleWord(word="membosankan.", start=10.5, end=12.5),
            ],
        )

        sentences = split_segments_into_sentences([seg1, seg2, seg3])
        self.assertEqual(len(sentences), 3)
        self.assertEqual(sentences[0].text, "Halo teman-teman.")
        self.assertEqual(sentences[0].start, 0.0)
        self.assertEqual(sentences[0].end, 1.8)

        self.assertEqual(sentences[1].text, "Rahasianya ada di tiga detik pertama!")
        self.assertEqual(sentences[1].start, 2.0)
        self.assertEqual(sentences[1].end, 6.0)

        # Seg2 and Seg3 merged into a complete sentence ending with period
        self.assertEqual(sentences[2].text, "Jangan pernah mulai video dengan intro yang membosankan.")
        self.assertEqual(sentences[2].start, 6.1)
        self.assertEqual(sentences[2].end, 12.5)

        candidates = identify_candidate_moments([seg1, seg2, seg3], min_duration=8.0, max_duration=20.0)
        self.assertGreater(len(candidates), 0)
        for cand in candidates:
            # Must end on a sentence boundary (1.8, 6.0, or 12.5), never at mid-sentence 9.0
            self.assertIn(cand.end_time, [1.8, 6.0, 12.5])

    def test_gemini_ranking_and_deterministic_fallback(self):
        segments = [
            SubtitleSegment(
                id=1,
                start=0.0,
                end=8.0,
                text="Rahasia kenapa banyak kreator gagal di tiga bulan pertama.",
                words=[],
            ),
            SubtitleSegment(
                id=2,
                start=8.0,
                end=18.0,
                text="Faktanya mereka lupa mengoptimalkan kalimat pembuka dan subtitle.",
                words=[],
            ),
        ]

        # 1. Test with mock Gemini HTTP response
        def fake_gemini_http(_url: str, _body: bytes, _headers: dict) -> bytes:
            payload = {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        [
                                            {
                                                "id": "clip-01",
                                                "title_id": "Rahasia Kreator Gagal di 3 Bulan Pertama",
                                                "summary_id": "Membahas pentingnya kalimat pembuka dan subtitle bagi kreator.",
                                                "hook_score": 96.0,
                                                "standalone_score": 95.0,
                                            }
                                        ]
                                    )
                                }
                            ]
                        }
                    }
                ]
            }
            return json.dumps(payload).encode("utf-8")

        gemini_cands = identify_candidate_moments(
            segments,
            min_duration=10.0,
            max_duration=25.0,
            use_gemini=True,
            gemini_api_key="test-server-key",
            gemini_http_post_fn=fake_gemini_http,
        )
        self.assertEqual(len(gemini_cands), 1)
        self.assertEqual(gemini_cands[0].ranking_source, "gemini")
        self.assertEqual(gemini_cands[0].title_id, "Rahasia Kreator Gagal di 3 Bulan Pertama")
        self.assertEqual(gemini_cands[0].hook_score, 96.0)

        # 2. Test fallback when Gemini errors
        def failing_gemini_http(_url: str, _body: bytes, _headers: dict) -> bytes:
            raise RuntimeError("Network timeout")

        fallback_cands = identify_candidate_moments(
            segments,
            min_duration=10.0,
            max_duration=25.0,
            use_gemini=True,
            gemini_api_key="test-server-key",
            gemini_http_post_fn=failing_gemini_http,
        )
        self.assertEqual(len(fallback_cands), 1)
        self.assertEqual(fallback_cands[0].ranking_source, "deterministic")
        self.assertIn("Rahasia", fallback_cands[0].title_id)

    def test_subtitle_synchronization_and_karaoke_tags(self):
        self.assertEqual(format_ass_time(0.0), "0:00:00.00")
        self.assertEqual(format_ass_time(65.25), "0:01:05.25")
        self.assertEqual(format_srt_time(65.25), "00:01:05,250")
        self.assertEqual(hex_to_ass_bgr("#A3E635"), "&H0035E6A3")

        segments = [
            SubtitleSegment(
                id=1,
                start=5.0,
                end=9.0,
                text="Kalimat sebelum klip dimulai.",
                words=[
                    SubtitleWord(word="Kalimat", start=5.0, end=7.0),
                    SubtitleWord(word="sebelum.", start=7.0, end=9.0),
                ],
            ),
            SubtitleSegment(
                id=2,
                start=10.0,
                end=13.0,
                text="Satu dua tiga empat lima.",
                words=[
                    SubtitleWord(word="Satu", start=10.0, end=10.5),
                    SubtitleWord(word="dua", start=10.5, end=11.0),
                    SubtitleWord(word="tiga", start=11.0, end=11.6),
                    SubtitleWord(word="empat", start=11.6, end=12.2),
                    SubtitleWord(word="lima.", start=12.2, end=13.0),
                ],
            ),
        ]

        with tempfile.NamedTemporaryFile(suffix=".ass", delete=False) as tmp_ass, \
             tempfile.NamedTemporaryFile(suffix=".srt", delete=False) as tmp_srt:
            ass_path = tmp_ass.name
            srt_path = tmp_srt.name

        try:
            # Clip starts at 10.0s with duration 5.0s and max 3 words per line
            create_ass_subtitles(
                subtitles=segments,
                output_ass_path=ass_path,
                clip_offset=10.0,
                clip_duration=5.0,
                karaoke_enabled=True,
                all_caps=True,
                max_words_per_line=3,
            )
            with open(ass_path, "r", encoding="utf-8") as f:
                ass_content = f.read()

            # Segment 1 (5.0-9.0s) must be excluded because clip_offset=10.0s
            self.assertNotIn("KALIMAT", ass_content)
            # Segment 2 (10.0-13.0s) must be shifted to 0:00:00.00 -> 0:00:01.60 for first 3 words
            self.assertIn("Dialogue: 0,0:00:00.00,0:00:01.60", ass_content)
            # Karaoke tag for "Satu" (0.5s = 50 centiseconds)
            self.assertIn("{\\k50}SATU", ass_content)
            # Second chunk ("empat lima.") starts at 11.6 - 10.0 = 1.60s -> 3.00s
            self.assertIn("Dialogue: 0,0:00:01.60,0:00:03.00", ass_content)

            create_srt_subtitles(
                subtitles=segments,
                output_srt_path=srt_path,
                clip_offset=10.0,
                clip_duration=5.0,
            )
            with open(srt_path, "r", encoding="utf-8") as f:
                srt_content = f.read()
            self.assertIn("00:00:00,000 --> 00:00:03,000", srt_content)
            self.assertNotIn("Kalimat sebelum", srt_content)
        finally:
            for p in (ass_path, srt_path):
                if os.path.exists(p):
                    os.remove(p)

    def test_karaoke_breaks_dialogue_at_long_word_pause(self):
        segments = [
            SubtitleSegment(
                id=1,
                start=0.0,
                end=2.0,
                text="Pertama kedua",
                words=[
                    SubtitleWord(word="Pertama", start=0.0, end=0.5),
                    SubtitleWord(word="kedua", start=1.5, end=2.0),
                ],
            )
        ]
        with tempfile.NamedTemporaryFile(suffix=".ass", delete=False) as tmp_ass:
            ass_path = tmp_ass.name
        try:
            create_ass_subtitles(
                subtitles=segments,
                output_ass_path=ass_path,
                clip_offset=0.0,
                clip_duration=2.0,
                karaoke_enabled=True,
                all_caps=True,
                max_words_per_line=4,
            )
            with open(ass_path, "r", encoding="utf-8") as f:
                dialogue_lines = [line for line in f if line.startswith("Dialogue: 0,")]
            self.assertEqual(len(dialogue_lines), 2)
            self.assertIn("Dialogue: 0,0:00:00.00,0:00:00.50", dialogue_lines[0])
            self.assertIn("Dialogue: 0,0:00:01.50,0:00:02.00", dialogue_lines[1])
        finally:
            if os.path.exists(ass_path):
                os.remove(ass_path)

    def test_long_form_transcription_propagates_api_keys_and_window_failures(self):
        captured_keys = []
        calls = 0

        def fake_extract_audio_segment(**kwargs):
            with open(kwargs["output_wav_path"], "wb") as f:
                f.write(b"RIFF_fake_audio")
            return kwargs["output_wav_path"]

        def fake_transcribe(audio_path, **kwargs):
            nonlocal calls
            calls += 1
            captured_keys.append((kwargs.get("groq_api_key"), kwargs.get("gemini_api_key")))
            if calls == 2:
                raise RuntimeError("transient window decode error")
            return [
                SubtitleSegment(
                    id=1,
                    start=0.1,
                    end=0.5,
                    text="Ucapan pertama.",
                    words=[],
                )
            ], False

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp_video:
            video_path = tmp_video.name
            tmp_video.write(b"video")
        temp_dir = tempfile.mkdtemp(prefix="long-form-test-")
        try:
            original_extract = transcription_module.extract_audio_segment
            original_transcribe = transcription_module.transcribe_indonesian_audio_with_meta
            transcription_module.extract_audio_segment = fake_extract_audio_segment
            transcription_module.transcribe_indonesian_audio_with_meta = fake_transcribe
            try:
                with self.assertRaises(RuntimeError):
                    transcription_module.transcribe_long_form_video(
                        video_path=video_path,
                        total_duration=2.0,
                        temp_dir=temp_dir,
                        window_seconds=1.0,
                        use_cache=False,
                        max_retries=0,
                        groq_api_key="groq-test-key",
                        gemini_api_key="gemini-test-key",
                    )
            finally:
                transcription_module.extract_audio_segment = original_extract
                transcription_module.transcribe_indonesian_audio_with_meta = original_transcribe

            self.assertEqual(captured_keys, [("groq-test-key", "gemini-test-key")] * 2)
        finally:
            if os.path.exists(video_path):
                os.remove(video_path)
            if os.path.exists(temp_dir):
                for name in os.listdir(temp_dir):
                    os.remove(os.path.join(temp_dir, name))
                os.rmdir(temp_dir)

    def test_real_ffmpeg_end_to_end_pipeline_and_retry(self):
        # Generate a real 5-second test MP4 video with sine audio using FFmpeg lavfi
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp_vid:
            video_path = tmp_vid.name

        try:
            subprocess.run(
                [
                    FFMPEG_BIN,
                    "-y",
                    "-f", "lavfi",
                    "-i", "testsrc=duration=5:size=640x360:rate=24",
                    "-f", "lavfi",
                    "-i", "sine=frequency=440:duration=5",
                    "-c:v", "libx264",
                    "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-ar", "48000",
                    "-shortest",
                    video_path,
                ],
                capture_output=True,
                check=True,
                timeout=30,
            )

            # Submit job and run synchronously with FakeWhisperModel
            fake_whisper = FakeWhisperModel(fail_times=0)
            job_id = submit_job(
                source_video_path=video_path,
                target_aspect="9:16",
                use_gemini=False,
                whisper_model_factory=lambda _sz: fake_whisper,
            )

            # Poll until completed (max 45s for full 1080x1920 render)
            deadline = time.time() + 45.0
            final_job = None
            while time.time() < deadline:
                final_job = get_job(job_id)
                if final_job and final_job.status in ("completed", "failed"):
                    break
                time.sleep(0.25)

            self.assertIsNotNone(final_job)
            self.assertEqual(final_job.status, "completed", f"Job failed with: {final_job.error}")
            self.assertEqual(final_job.progress, 100)
            self.assertTrue(len(final_job.rendered_clips) > 0)

            rendered_path = final_job.rendered_clips[0]["file_path"]
            self.assertTrue(os.path.exists(rendered_path))
            rendered_meta = probe_video(rendered_path)
            self.assertEqual(rendered_meta.video_stream.width, 1080)
            self.assertEqual(rendered_meta.video_stream.height, 1920)
            self.assertEqual(rendered_meta.audio_stream.sample_rate, 48000)
        finally:
            if os.path.exists(video_path):
                os.remove(video_path)

    def test_api_health_endpoint(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["status"], "ok")
        self.assertTrue(data["ffmpeg_available"])
        self.assertTrue(data["ffprobe_available"])
        self.assertIn("faster_whisper_available", data)

        storage_response = self.client.get("/api/storage/status")
        self.assertEqual(storage_response.status_code, 200)
        self.assertIn("effective_max_upload_bytes", storage_response.json())

    def test_auto_split_20_minute_source_and_non_divisible_final_segment(self):
        # 1. 21 minutes 17.4 seconds (1277.4s) split with 120s (2-minute) target duration
        source_dur = 1277.4
        target_dur = 120.0
        est_count = estimate_auto_split_count(source_dur, target_dur)
        self.assertEqual(est_count, 11)  # 10 full 120s segments + 1 final 77.4s segment

        manifest = generate_auto_split_manifest(
            job_id="job-20min",
            source_video_path="/tmp/source_20m.mp4",
            source_duration=source_dur,
            target_segment_duration=target_dur,
            align_to_sentences=False,
        )
        self.assertEqual(manifest.total_segments, 11)
        self.assertEqual(len(manifest.segments), 11)

        # Verify contiguous coverage [0, 1277.4] with zero gaps and zero overlaps
        self.assertEqual(manifest.segments[0].start_time, 0.0)
        self.assertEqual(manifest.segments[-1].end_time, 1277.4)
        self.assertAlmostEqual(manifest.segments[-1].duration, 77.4, places=3)

        total_covered = 0.0
        for idx, seg in enumerate(manifest.segments):
            self.assertEqual(seg.index, idx + 1)
            if idx > 0:
                self.assertEqual(
                    seg.start_time,
                    manifest.segments[idx - 1].end_time,
                    f"Gap or overlap detected between segment {idx} and {idx + 1}",
                )
            self.assertAlmostEqual(seg.duration, round(seg.end_time - seg.start_time, 3), places=3)
            total_covered = round(total_covered + seg.duration, 3)

        self.assertAlmostEqual(total_covered, source_dur, places=3)

    def test_auto_split_sentence_aligned_cuts_no_gaps_or_overlaps(self):
        # Source video 95.0s, target segment duration 30.0s
        # Sentences end at 14.0s, 28.4s (near 30s), 45.0s, 58.2s (near 60s), 95.0s
        transcript = [
            SubtitleSegment(
                id=1,
                start=0.0,
                end=14.0,
                text="Pembukaan diskusi mengenai arsitektur sistem terdistribusi.",
                words=[
                    SubtitleWord(word="Pembukaan", start=0.0, end=5.0),
                    SubtitleWord(word="diskusi.", start=5.0, end=14.0),
                ],
            ),
            SubtitleSegment(
                id=2,
                start=14.2,
                end=28.4,
                text="Kalimat kedua selesai tepat sebelum detik ketiga puluh.",
                words=[
                    SubtitleWord(word="Kalimat", start=14.2, end=20.0),
                    SubtitleWord(word="puluh.", start=20.0, end=28.4),
                ],
            ),
            SubtitleSegment(
                id=3,
                start=29.0,
                end=58.2,
                text="Bagian tengah menjelaskan alur kerja pemrosesan video secara mendalam.",
                words=[
                    SubtitleWord(word="Bagian", start=29.0, end=40.0),
                    SubtitleWord(word="mendalam.", start=40.0, end=58.2),
                ],
            ),
            SubtitleSegment(
                id=4,
                start=58.5,
                end=95.0,
                text="Penutup video merangkum seluruh poin penting hingga akhir.",
                words=[
                    SubtitleWord(word="Penutup", start=58.5, end=75.0),
                    SubtitleWord(word="akhir.", start=75.0, end=95.0),
                ],
            ),
        ]

        segments = calculate_auto_split_segments(
            source_duration=95.0,
            target_segment_duration=30.0,
            align_to_sentences=True,
            transcript_segments=transcript,
        )
        self.assertEqual(len(segments), 3)
        # First cut snaps to sentence boundary 28.4s instead of mid-sentence 30.0s
        self.assertEqual(segments[0].start_time, 0.0)
        self.assertEqual(segments[0].end_time, 28.4)
        # Second segment starts at 28.4s (zero gap!) and snaps to 58.2s
        self.assertEqual(segments[1].start_time, 28.4)
        self.assertEqual(segments[1].end_time, 58.2)
        # Final segment starts at 58.2s and ends at 95.0s
        self.assertEqual(segments[2].start_time, 58.2)
        self.assertEqual(segments[2].end_time, 95.0)
        self.assertAlmostEqual(
            sum(s.duration for s in segments), 95.0, places=3
        )

    def test_auto_split_resumable_job_and_segment_retry(self):
        # Create a 6-second real video and split into three 2-second segments
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp_vid:
            video_path = tmp_vid.name

        try:
            subprocess.run(
                [
                    FFMPEG_BIN,
                    "-y",
                    "-f", "lavfi",
                    "-i", "testsrc=duration=6:size=320x240:rate=24",
                    "-f", "lavfi",
                    "-i", "sine=frequency=440:duration=6",
                    "-c:v", "libx264",
                    "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-shortest",
                    video_path,
                ],
                capture_output=True,
                check=True,
                timeout=30,
            )

            render_attempts = {}

            def flaky_segment_renderer(entry: SplitManifestEntry) -> str:
                render_attempts[entry.index] = render_attempts.get(entry.index, 0) + 1
                # Fail segment #2 on its first attempt
                if entry.index == 2 and render_attempts[entry.index] == 1:
                    raise RuntimeError("Simulated FFmpeg I/O failure on segment #2")
                with open(entry.output_path, "wb") as f:
                    f.write(b"\x00\x00\x00\x18ftypmp42_simulated_segment_bytes")
                return entry.output_path

            job_id = submit_job(
                source_video_path=video_path,
                split_mode="auto_split",
                target_segment_duration=2.0,
                align_to_sentences=False,
                preserve_original_format=True,
                burn_subtitles=False,
                segment_render_fn=flaky_segment_renderer,
            )

            deadline = time.time() + 10.0
            job_state = None
            while time.time() < deadline:
                job_state = get_job(job_id)
                if job_state and job_state.status in ("completed", "failed"):
                    break
                time.sleep(0.1)

            self.assertIsNotNone(job_state)
            self.assertEqual(job_state.status, "failed")
            self.assertEqual(job_state.manifest.total_segments, 3)
            self.assertEqual(job_state.manifest.completed_segments, 2)
            # Segment 1 and 3 completed, Segment 2 failed
            self.assertEqual(job_state.manifest.segments[0].status, "completed")
            self.assertEqual(job_state.manifest.segments[1].status, "failed")
            self.assertEqual(job_state.manifest.segments[2].status, "completed")

            # Retry ONLY segment #2 via retry_segment; segments #1 and #3 must NOT be re-rendered
            retried_job = retry_segment(
                job_id=job_id,
                segment_index=2,
                segment_render_fn=flaky_segment_renderer,
            )
            self.assertEqual(retried_job.status, "completed")
            self.assertEqual(retried_job.manifest.completed_segments, 3)
            self.assertEqual(render_attempts[1], 1, "Segment 1 should not be re-rendered")
            self.assertEqual(render_attempts[2], 2, "Segment 2 should be rendered on retry")
            self.assertEqual(render_attempts[3], 1, "Segment 3 should not be re-rendered")
        finally:
            if os.path.exists(video_path):
                os.remove(video_path)

    def test_invalid_inputs_validation(self):
        with self.assertRaises(ValueError):
            calculate_auto_split_segments(source_duration=0.0, target_segment_duration=30.0)
        with self.assertRaises(ValueError):
            calculate_auto_split_segments(source_duration=120.0, target_segment_duration=-15.0)
        with self.assertRaises(ValueError):
            identify_candidate_moments([], min_duration=60.0, max_duration=15.0)

        # FastAPI validation endpoint check
        bad_resp = self.client.post(
            "/api/auto-split/plan",
            json={"source_duration": -10, "target_segment_duration": 30},
        )
        self.assertIn(bad_resp.status_code, (400, 422))

    def test_api_accepts_frontend_camel_case_and_rejects_external_media_paths(self):
        from backend_python.models import JobCreateRequest, RenderClipRequest

        job_req = JobCreateRequest(
            sourceVideoPath="/managed/video.mp4",
            splitMode="auto_split",
            targetSegmentDuration=12,
            preserveOriginalFormat=True,
            segmentWindowSec=120,
            hookConfig={"primaryColorHex": "#00FF00", "positionOffsetY": 0.5},
        )
        self.assertEqual(job_req.source_video_path, "/managed/video.mp4")
        self.assertEqual(job_req.split_mode, "auto_split")
        self.assertEqual(job_req.hook_config.primary_color_hex, "#00FF00")
        self.assertEqual(job_req.hook_config.position_y, 0.5)

        render_req = RenderClipRequest(
            sourceVideoPath="/managed/video.mp4",
            startTime=0,
            endTime=2,
            aspectRatio="original",
            preserveOriginal=True,
            subtitleStyle={"fontFamily": "DejaVu Sans", "maxWordsPerLine": 3},
        )
        self.assertEqual(render_req.aspect_ratio, "original")
        self.assertEqual(render_req.subtitle_style.font_family, "DejaVu Sans")
        self.assertEqual(render_req.subtitle_style.max_words_per_line, 3)

        outside = self.client.post("/api/probe", data={"video_path": "/etc/passwd"})
        self.assertEqual(outside.status_code, 400)

        yellow = _subtitle_style_for_preset("yellow_bold")
        self.assertEqual(yellow.highlight_color, "#FACC15")
        self.assertEqual(yellow.max_words_per_line, 3)
        self.assertTrue(_subtitle_style_for_preset("unknown").karaoke_enabled)

    def test_multi_hour_3_hour_source_and_segmented_transcription_offsets(self):
        from backend_python.transcription import (
            shift_and_merge_segmented_transcripts,
            transcribe_long_form_video,
        )

        # 1. Test 3-hour 17.6s (10817.6s) long-form source video auto-split
        source_dur_3h = 10817.6
        target_dur_5m = 300.0
        est = estimate_auto_split_count(source_dur_3h, target_dur_5m)
        self.assertEqual(est, 37)  # 36 * 300s (10800s) + 17.6s final segment

        manifest_3h = generate_auto_split_manifest(
            job_id="job-3hour",
            source_video_path="/tmp/source_3h.mp4",
            source_duration=source_dur_3h,
            target_segment_duration=target_dur_5m,
        )
        self.assertEqual(len(manifest_3h.segments), 37)
        self.assertEqual(manifest_3h.segments[0].start_time, 0.0)
        self.assertEqual(manifest_3h.segments[-1].start_time, 10800.0)
        self.assertEqual(manifest_3h.segments[-1].end_time, 10817.6)
        self.assertAlmostEqual(manifest_3h.segments[-1].duration, 17.6, places=3)

        # 2. Test timestamp shifting across 3 windows (0-600s, 600-1200s, 1200-1800s)
        win0 = [
            SubtitleSegment(
                id=1,
                start=1.5,
                end=4.5,
                text="Kalimat pembuka di menit pertama.",
                words=[
                    SubtitleWord(word="Kalimat", start=1.5, end=2.5),
                    SubtitleWord(word="pertama.", start=2.5, end=4.5),
                ],
            )
        ]
        win1 = [
            SubtitleSegment(
                id=1,
                start=2.0,
                end=6.0,
                text="Kalimat pada menit kesepuluh.",
                words=[
                    SubtitleWord(word="Kalimat", start=2.0, end=3.5),
                    SubtitleWord(word="kesepuluh.", start=3.5, end=6.0),
                ],
            )
        ]
        win2 = [
            SubtitleSegment(
                id=1,
                start=5.25,
                end=9.75,
                text="Kalimat pada menit kedua puluh.",
                words=[
                    SubtitleWord(word="Kalimat", start=5.25, end=7.0),
                    SubtitleWord(word="puluh.", start=7.0, end=9.75),
                ],
            )
        ]
        merged = shift_and_merge_segmented_transcripts(
            [(0.0, win0), (600.0, win1), (1200.0, win2)]
        )
        self.assertEqual(len(merged), 3)
        self.assertEqual([s.id for s in merged], [1, 2, 3])
        self.assertEqual(merged[0].start, 1.5)
        self.assertEqual(merged[1].start, 602.0)
        self.assertEqual(merged[1].end, 606.0)
        self.assertEqual(merged[1].words[0].start, 602.0)
        self.assertEqual(merged[2].start, 1205.25)
        self.assertEqual(merged[2].end, 1209.75)
        self.assertEqual(merged[2].words[-1].end, 1209.75)

        # 3. Real segmented audio extraction + transcription across 3 windows on a 6s video
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp_vid:
            video_path = tmp_vid.name
        try:
            subprocess.run(
                [
                    FFMPEG_BIN,
                    "-y",
                    "-f", "lavfi",
                    "-i", "testsrc=duration=6:size=320x240:rate=24",
                    "-f", "lavfi",
                    "-i", "sine=frequency=440:duration=6",
                    "-c:v", "libx264",
                    "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-shortest",
                    video_path,
                ],
                capture_output=True,
                check=True,
                timeout=30,
            )
            fake_whisper = FakeWhisperModel(fail_times=0)
            segs, all_cached = transcribe_long_form_video(
                video_path=video_path,
                total_duration=6.0,
                temp_dir=tempfile.gettempdir(),
                job_id="segtest",
                segment_window_sec=2.0,
                use_cache=False,
                model_factory=lambda _sz: fake_whisper,
            )
            self.assertFalse(all_cached)
            self.assertEqual(len(segs), 3)
            # Window 1 starts at 0.0, Window 2 starts at 2.0, Window 3 starts at 4.0
            self.assertAlmostEqual(segs[0].start, 0.0, places=2)
            self.assertAlmostEqual(segs[1].start, 2.0, places=2)
            self.assertAlmostEqual(segs[2].start, 4.0, places=2)
        finally:
            if os.path.exists(video_path):
                os.remove(video_path)

    def test_resumable_chunked_upload_duplicate_chunks_insufficient_disk_and_cleanup(self):
        # Create a real 3-second MP4 to upload in 2 chunks
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp_vid:
            video_path = tmp_vid.name

        try:
            subprocess.run(
                [
                    FFMPEG_BIN,
                    "-y",
                    "-f", "lavfi",
                    "-i", "testsrc=duration=3:size=320x240:rate=24",
                    "-f", "lavfi",
                    "-i", "sine=frequency=440:duration=3",
                    "-c:v", "libx264",
                    "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p",
                    "-c:a", "aac",
                    "-shortest",
                    video_path,
                ],
                capture_output=True,
                check=True,
                timeout=30,
            )
            with open(video_path, "rb") as f:
                full_bytes = f.read()

            total_size = len(full_bytes)
            chunk_size = (total_size // 2) + 128
            chunk0 = full_bytes[:chunk_size]
            chunk1 = full_bytes[chunk_size:]

            # 1. Simulate insufficient disk space (507)
            os.environ["KLIPIN_SIMULATE_FREE_DISK_BYTES"] = "1024"
            try:
                low_disk_res = self.client.post(
                    "/api/uploads/init",
                    json={
                        "filename": "large_test.mp4",
                        "total_size_bytes": total_size,
                        "chunk_size_bytes": chunk_size,
                    },
                )
                self.assertEqual(low_disk_res.status_code, 507)
            finally:
                os.environ.pop("KLIPIN_SIMULATE_FREE_DISK_BYTES", None)

            # 2. Initialize resumable upload session
            init_res = self.client.post(
                "/api/uploads/init",
                json={
                    "filename": "resumable_test.mp4",
                    "total_size_bytes": total_size,
                    "chunk_size_bytes": chunk_size,
                },
            )
            self.assertEqual(init_res.status_code, 200)
            init_data = init_res.json()
            upload_id = init_data["upload_id"]
            self.assertEqual(init_data["total_chunks"], 2)

            short_chunk_res = self.client.post(
                f"/api/uploads/{upload_id}/chunk",
                data={"chunk_index": "0"},
                files={"chunk": ("resumable_test.mp4", chunk0[:-1], "video/mp4")},
            )
            self.assertEqual(short_chunk_res.status_code, 400)

            # 3. Upload chunk 0
            c0_res = self.client.post(
                f"/api/uploads/{upload_id}/chunk",
                data={
                    "chunk_index": "0",
                    "total_chunks": "2",
                    "chunk_size_bytes": str(chunk_size),
                    "total_size_bytes": str(total_size),
                    "filename": "resumable_test.mp4",
                },
                files={"chunk": ("resumable_test.mp4", chunk0, "video/mp4")},
            )
            self.assertEqual(c0_res.status_code, 200)

            # 4. Check status after interruption -> chunk 0 is completed, chunk 1 is missing
            st_res = self.client.get(f"/api/uploads/{upload_id}")
            self.assertEqual(st_res.status_code, 200)
            st_data = st_res.json()
            self.assertEqual(st_data["completed_chunks"], [0])
            self.assertEqual(st_data["missing_chunks"], [1])

            # 5. Submit duplicate chunk 0 again (must overwrite at offset 0 idempotently!)
            dup_res = self.client.post(
                f"/api/uploads/{upload_id}/chunk",
                data={
                    "chunk_index": "0",
                    "total_chunks": "2",
                    "chunk_size_bytes": str(chunk_size),
                    "total_size_bytes": str(total_size),
                    "filename": "resumable_test.mp4",
                },
                files={"chunk": ("resumable_test.mp4", chunk0, "video/mp4")},
            )
            self.assertEqual(dup_res.status_code, 200)

            # 6. Trying to complete before chunk 1 is uploaded must fail with 400
            premature_res = self.client.post(f"/api/uploads/{upload_id}/complete")
            self.assertEqual(premature_res.status_code, 400)

            # 7. Upload chunk 1 and complete
            c1_res = self.client.post(
                f"/api/uploads/{upload_id}/chunk",
                data={
                    "chunk_index": "1",
                    "total_chunks": "2",
                    "chunk_size_bytes": str(chunk_size),
                    "total_size_bytes": str(total_size),
                    "filename": "resumable_test.mp4",
                },
                files={"chunk": ("resumable_test.mp4", chunk1, "video/mp4")},
            )
            self.assertEqual(c1_res.status_code, 200)

            comp_res = self.client.post(f"/api/uploads/{upload_id}/complete")
            self.assertEqual(comp_res.status_code, 200)
            comp_meta = comp_res.json()
            self.assertEqual(comp_meta["filesize_bytes"], total_size)
            self.assertTrue(len(comp_meta.get("sha256", "")) == 64)
            if os.path.exists(comp_meta["filepath"]):
                os.remove(comp_meta["filepath"])
        finally:
            if os.path.exists(video_path):
                os.remove(video_path)


if __name__ == "__main__":
    unittest.main()
