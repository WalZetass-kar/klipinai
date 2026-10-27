"""
Klipin AI - Deterministic Sentence-Boundary Moment Analyzer & Optional Gemini Ranker
1. Splits and merges transcript segments strictly along sentence boundaries using word timestamps.
2. Generates deterministic highlight candidates within [min_duration, max_duration].
3. Scores hook strength, completeness, relevance, and standalone value.
4. Generates grounded Indonesian titles directly from transcript excerpts, with optional
   server-side Gemini ranking and title refinement.
"""

import json
import logging
import os
import re
import urllib.request
import urllib.error
from typing import List, Tuple, Optional, Callable, Dict, Any
import math
from .models import (
    SubtitleSegment,
    SubtitleWord,
    MomentCandidate,
    SplitManifest,
    SplitManifestEntry,
    Hook3Lines,
)
from .transcription import normalize_word_timestamps

logger = logging.getLogger("klipin.analyzer")

# High-intent Indonesian hook patterns with deterministic weights
INDONESIAN_HOOK_PATTERNS = [
    (r"\b(rahasia|rahasianya|kuncinya)\b", 24),
    (r"\b(banyak orang (nggak|tidak) tahu|jarang ada yang tahu)\b", 28),
    (r"\b(jangan (pernah|sampai))\b", 20),
    (r"\b(yang paling penting|hal terpenting|poin utamanya)\b", 18),
    (r"\b(pertanyaannya adalah|coba pikirkan|pernah nggak)\b", 18),
    (r"\b(kesalahan (terbesar|fatal|paling sering))\b", 25),
    (r"\b(faktanya|sebenarnya|ternyata)\b", 16),
    (r"\b(cara (mudah|cepat|terbaik|ampuh|praktis))\b", 18),
    (r"\b(tips|strategi|trik|langkah)\b", 14),
    (r"\b(kenapa (bisa|banyak|harus)|bagaimana cara)\b", 16),
    (r"\b(alasan kenapa|inilah kenapa|ini alasan)\b", 18),
    (r"\b(\d+\s*(persen|%|detik|menit|juta|kali|langkah|cara))\b", 15),
]

INDONESIAN_CLOSING_PATTERNS = [
    r"\b(kesimpulannya|jadi intinya|maka dari itu|makanya|itulah kenapa)\b",
    r"\b(semoga bermanfaat|selamat mencoba|mulai sekarang|lihat perbedaannya)\b",
]

INDONESIAN_STOPWORDS = {
    "yang", "di", "dan", "itu", "ini", "untuk", "dengan", "dari", "pada",
    "adalah", "ke", "dalam", "tidak", "akan", "juga", "saya", "kamu", "kita",
    "mereka", "ada", "bisa", "atau", "kalau", "karena", "jadi", "tapi", "sudah",
    "oleh", "sebagai", "bahwa", "ia", "dia", "nya", "lah", "pun", "lagi",
}

WEAK_START_CONJUNCTIONS = {"dan", "atau", "lalu", "kemudian", "terus", "nah", "eh"}
TERMINAL_PUNCTUATION = (".", "!", "?")


def split_segments_into_sentences(segments: List[SubtitleSegment]) -> List[SubtitleSegment]:
    """
    Re-segments transcript into complete sentence units using word-level timestamps
    and punctuation so that candidate clips always start and end on clean sentence boundaries.
    """
    if not segments:
        return []

    normalized = normalize_word_timestamps(segments)
    all_words: List[SubtitleWord] = []
    for seg in normalized:
        all_words.extend(seg.words)

    if not all_words:
        return normalized

    sentences: List[SubtitleSegment] = []
    current_words: List[SubtitleWord] = []
    sent_id = 1

    for i, w in enumerate(all_words):
        current_words.append(w)
        word_str = w.word.strip()
        ends_with_punct = word_str.endswith(TERMINAL_PUNCTUATION)

        # Also split if there is a long natural pause (>= 0.9s) and we have at least 4 words
        next_gap = 0.0
        if i + 1 < len(all_words):
            next_gap = all_words[i + 1].start - w.end

        is_last_word = i == len(all_words) - 1
        long_pause_boundary = next_gap >= 0.9 and len(current_words) >= 4

        if ends_with_punct or long_pause_boundary or is_last_word:
            sent_text = " ".join(cw.word for cw in current_words).strip()
            if sent_text:
                sentences.append(
                    SubtitleSegment(
                        id=sent_id,
                        start=round(current_words[0].start, 2),
                        end=round(current_words[-1].end, 2),
                        text=sent_text,
                        words=list(current_words),
                    )
                )
                sent_id += 1
            current_words = []

    return sentences


def score_hook_strength(opening_text: str, full_text: str) -> float:
    """
    Calculate 0-100 hook score prioritizing signals in the opening sentence
    (the first 3-5 seconds of the clip) as well as the body.
    """
    score = 42.0
    open_lower = opening_text.lower()
    full_lower = full_text.lower()

    for pattern, weight in INDONESIAN_HOOK_PATTERNS:
        if re.search(pattern, open_lower):
            score += weight
        elif re.search(pattern, full_lower):
            score += weight * 0.5

    # Question hook in opening sentence
    if "?" in opening_text:
        score += 10.0

    # Penalty if starting with a weak filler/conjunction
    first_tokens = re.sub(r"[^\w\s]", "", open_lower).split()
    if first_tokens and first_tokens[0] in WEAK_START_CONJUNCTIONS:
        score -= 12.0

    return min(98.0, max(20.0, round(score, 1)))


def score_completeness(first_sent: SubtitleSegment, last_sent: SubtitleSegment) -> float:
    """
    Verify that the clip starts on a clean sentence beginning and concludes
    on terminal punctuation or a resolution statement.
    """
    score = 68.0
    first_text = first_sent.text.strip()
    last_text = last_sent.text.strip()

    if first_text and first_text[0].isupper():
        score += 10.0

    first_word_clean = re.sub(r"[^\w]", "", first_text.split()[0].lower()) if first_text.split() else ""
    if first_word_clean and first_word_clean not in WEAK_START_CONJUNCTIONS:
        score += 6.0

    if last_text.endswith(TERMINAL_PUNCTUATION):
        score += 12.0
    else:
        score -= 15.0

    for pat in INDONESIAN_CLOSING_PATTERNS:
        if re.search(pat, last_text.lower()):
            score += 8.0
            break

    return min(100.0, max(25.0, round(score, 1)))


def score_relevance(full_text: str, duration: float) -> float:
    """
    Evaluate lexical density (ratio of meaningful Indonesian content words)
    and natural speech pacing (2.0 - 3.8 words/sec).
    """
    words = [re.sub(r"[^\w]", "", w.lower()) for w in full_text.split()]
    words = [w for w in words if w]
    if not words or duration <= 0:
        return 30.0

    content_words = [w for w in words if w not in INDONESIAN_STOPWORDS and len(w) > 2]
    unique_content = set(content_words)

    lexical_ratio = len(unique_content) / max(1, len(words))
    wps = len(words) / duration

    score = 50.0 + min(30.0, lexical_ratio * 55.0)
    if 1.8 <= wps <= 4.0:
        score += 14.0
    elif wps < 1.0:
        score -= 12.0

    return min(97.0, max(30.0, round(score, 1)))


def generate_indonesian_title(text_snippet: str, index: int) -> Tuple[str, str]:
    """
    Deterministic extractive Indonesian title and summary grounded strictly
    in the actual words of the transcript excerpt.
    """
    clean_text = " ".join(text_snippet.split()).strip()
    if not clean_text:
        return f"Sorotan Klip #{index}", ""

    sentences = [
        s.strip()
        for s in re.split(r"(?<=[.!?])\s+", clean_text)
        if s.strip()
    ]
    if not sentences:
        sentences = [clean_text]

    # Pick the sentence with the highest hook signal for the grounded title
    best_sent = max(sentences, key=lambda s: score_hook_strength(s, clean_text))

    # Remove leading conversational fillers while keeping real transcript words
    cleaned_clause = re.sub(
        r"^(halo\s+semuanya[,\s]*|halo\s+teman-teman[,\s]*|jadi\s+intinya[:,\s]*|misalnya[:,\s]*|nah[,\s]*)",
        "",
        best_sent,
        flags=re.IGNORECASE,
    ).strip()

    if not cleaned_clause:
        cleaned_clause = best_sent

    words = cleaned_clause.split()
    title_words = words[:8]
    raw_title = " ".join(title_words).rstrip(".,;:")
    if len(words) > 8 and not raw_title.endswith(("?", "!")):
        raw_title += "..."

    # Capitalize each word naturally while preserving acronyms/numbers
    grounded_title = " ".join(
        w if w.isupper() else w.capitalize() for w in raw_title.split()
    )

    summary = " ".join(sentences[:2]).strip()
    if len(summary) > 160:
        summary = summary[:157].rstrip() + "..."

    return grounded_title, summary


def generate_hook_structures(first_sentence: str, full_text: str) -> Tuple[Hook3Lines, str]:
    """
    Synthesize high-impact Indonesian hook structures matching Clippost patterns:
    1. 3-Baris Hook:
       - line1: Context/Opener (e.g. 'Ternyata ini alasan', 'Misalnya begini', 'Karyawan biasa')
       - line2: High-impact punchline keyword in ALL CAPS (e.g. 'KATA KUNCI', 'MIRIP BUDAK', 'MONEY NEVER SLEEPS')
       - line3: Continuation or question (e.g. 'sebenarnya?', 'di era modern ini', 'kamu masih diam?')
    2. Default Hook:
       - 1-line quote badge text (e.g. 'Ternyata Ini Alasan Sebenarnya')
    """
    clean_s = re.sub(
        r"^(halo\s+semuanya[,\s]*|halo\s+teman-teman[,\s]*|jadi\s+intinya[:,\s]*|nah[,\s]*)",
        "",
        first_sentence,
        flags=re.IGNORECASE,
    ).strip()
    words = [w for w in re.split(r"\s+", clean_s) if w]
    if len(words) < 3:
        clean_full = re.sub(
            r"^(halo\s+semuanya[,\s]*|halo\s+teman-teman[,\s]*)",
            "",
            full_text,
            flags=re.IGNORECASE,
        ).strip()
        words = [w for w in re.split(r"\s+", clean_full) if w]

    if len(words) >= 6:
        l1 = " ".join(words[:2]).capitalize()
        l2 = " ".join(words[2:4]).upper()
        l3 = " ".join(words[4:7])
        if not l3.endswith(("?", "!")):
            l3 += "?"
        default_hook = " ".join(words[:6]).title()
    elif len(words) >= 4:
        l1 = words[0].capitalize()
        l2 = " ".join(words[1:3]).upper()
        l3 = " ".join(words[3:])
        if not l3.endswith(("?", "!")):
            l3 += "!"
        default_hook = " ".join(words).title()
    elif len(words) >= 2:
        l1 = "Ternyata ini"
        l2 = words[0].upper()
        l3 = " ".join(words[1:])
        default_hook = f"Ternyata {clean_s}".title()
    else:
        l1 = "Misalnya begini"
        l2 = "KATA KUNCI"
        l3 = "lanjutan kalimatnya"
        default_hook = "Ternyata Ini Alasan Sebenarnya"

    l2 = re.sub(r"[^\w\s]", "", l2).strip()
    if not l2:
        l2 = "PENTING"
    hook_3 = Hook3Lines(line1=l1, line2=l2, line3=l3)
    return hook_3, default_hook


def rank_candidates_with_gemini(
    candidates: List[MomentCandidate],
    transcript_by_id: Dict[str, str],
    api_key: Optional[str] = None,
    http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
    clipper_notes: Optional[str] = None,
    campaign_brief: Optional[Dict[str, Any]] = None,
) -> List[MomentCandidate]:
    """
    Optionally uses server-side Gemini API (`gemini-3.8-flash`) to refine candidate
    rankings and generate grounded Indonesian titles strictly from the transcript excerpt.
    Falls back seamlessly to the deterministic candidates if no API key or on error.
    """
    key = api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")
    if not key or key == "MY_GEMINI_API_KEY" or not candidates:
        return candidates

    items_payload = [
        {
            "id": c.id,
            "start_time": c.start_time,
            "end_time": c.end_time,
            "transcript_excerpt": transcript_by_id.get(c.id, c.summary_id),
        }
        for c in candidates
    ]

    clipper_guidance = ""
    if clipper_notes and clipper_notes.strip():
        clipper_guidance = (
            f"\nPanduan Materi / Brief Khusus dari Clipper:\n\"{clipper_notes.strip()}\"\n"
            "Wajib prioritaskan momen yang selaras dengan panduan materi di atas dan sesuaikan title_id/summary_id agar sesuai fokus materi.\n"
        )
    if campaign_brief and isinstance(campaign_brief, dict):
        b_name = campaign_brief.get("campaignName") or campaign_brief.get("campaign_name") or ""
        req_narr = campaign_brief.get("requiredNarratives") or campaign_brief.get("required_narratives") or []
        narr_texts = [n.get("rule", "") if isinstance(n, dict) else str(n) for n in req_narr if n]
        proh = campaign_brief.get("prohibitedTopics") or campaign_brief.get("prohibited_topics") or []
        proh_texts = [str(p) for p in proh if p]
        clipper_guidance += f"\nPANDUAN CAMPAIGN BRIEF: '{b_name}'\n"
        if narr_texts:
            clipper_guidance += "Narasi Wajib Campaign yang harus dibahas:\n" + "\n".join(f"- {t}" for t in narr_texts) + "\n"
        if proh_texts:
            clipper_guidance += "Topik Terlarang (DILARANG):\n" + "\n".join(f"- {t}" for t in proh_texts) + "\n"
        clipper_guidance += "Wajib beri skor tinggi pada klip yang memenuhi narasi wajib dan beri penalti pada klip yang melanggar larangan.\n"

    prompt = (
        "Anda adalah editor video pendek profesional Indonesia. "
        "Analisis daftar kandidat klip berikut berdasarkan kutipan transkrip aslinya. "
        f"{clipper_guidance}"
        "Aturan wajib:\n"
        "1. Buat `title_id` (judul Bahasa Indonesia, maksimal 8 kata) yang 100% berakar pada isi `transcript_excerpt` (jangan mengarang topik di luar teks).\n"
        "2. Buat `summary_id` (1 kalimat ringkasan padat Bahasa Indonesia sesuai transkrip).\n"
        "3. Berikan `hook_score` (0-100) dan `standalone_score` (0-100).\n"
        "Kembalikan JSON array objek dengan properti: id, title_id, summary_id, hook_score, standalone_score.\n\n"
        f"Kandidat:\n{json.dumps(items_payload, ensure_ascii=False)}"
    )

    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key={key}"
    body = json.dumps(
        {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "temperature": 0.2,
            },
        }
    ).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "aistudio-build",
    }

    try:
        if http_post_fn is not None:
            raw_resp = http_post_fn(url, body, headers)
        else:
            req = urllib.request.Request(url, data=body, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=12) as resp:
                raw_resp = resp.read()

        data = json.loads(raw_resp.decode("utf-8"))
        text_out = (
            data.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "")
        )
        parsed = json.loads(text_out)
        if isinstance(parsed, dict) and "candidates" in parsed:
            parsed = parsed["candidates"]

        if isinstance(parsed, list):
            by_id = {str(item.get("id")): item for item in parsed if isinstance(item, dict)}
            updated: List[MomentCandidate] = []
            for c in candidates:
                gem = by_id.get(c.id)
                if gem:
                    new_title = str(gem.get("title_id") or c.title_id).strip()
                    new_summary = str(gem.get("summary_id") or c.summary_id).strip()
                    new_hook = float(gem.get("hook_score", c.hook_score))
                    new_standalone = float(gem.get("standalone_score", c.standalone_score))
                    updated.append(
                        c.model_copy(
                            update={
                                "title_id": new_title[:80] if new_title else c.title_id,
                                "summary_id": new_summary[:200] if new_summary else c.summary_id,
                                "hook_score": min(100.0, max(0.0, round(new_hook, 1))),
                                "standalone_score": min(100.0, max(0.0, round(new_standalone, 1))),
                                "ranking_source": "gemini",
                            }
                        )
                        if hasattr(c, "model_copy")
                        else MomentCandidate(
                            **{
                                **(c.dict()),
                                "title_id": new_title[:80] if new_title else c.title_id,
                                "summary_id": new_summary[:200] if new_summary else c.summary_id,
                                "hook_score": min(100.0, max(0.0, round(new_hook, 1))),
                                "standalone_score": min(100.0, max(0.0, round(new_standalone, 1))),
                                "ranking_source": "gemini",
                            }
                        )
                    )
                else:
                    updated.append(c)

            updated.sort(key=lambda x: (x.standalone_score, x.hook_score), reverse=True)
            return updated

    except Exception as e:
        logger.warning(f"Gemini ranking fallback to deterministic scores: {e}")

    return candidates


def rank_candidates_with_groq(
    candidates: List[MomentCandidate],
    transcript_by_id: Dict[str, str],
    api_key: Optional[str] = None,
    http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
    clipper_notes: Optional[str] = None,
) -> List[MomentCandidate]:
    """
    Uses Groq Cloud API (llama-3.3-70b-versatile) to refine candidate rankings
    and generate grounded Indonesian titles strictly from transcript excerpts in < 1 second.
    """
    key = api_key if api_key is not None else os.environ.get("GROQ_API_KEY", "")
    if not key or key == "MY_GROQ_API_KEY" or not candidates:
        return candidates

    items_payload = [
        {
            "id": c.id,
            "start_time": c.start_time,
            "end_time": c.end_time,
            "transcript_excerpt": transcript_by_id.get(c.id, c.summary_id),
        }
        for c in candidates
    ]

    clipper_guidance = ""
    if clipper_notes and clipper_notes.strip():
        clipper_guidance = (
            f"\nPanduan Materi / Brief Khusus dari Clipper:\n\"{clipper_notes.strip()}\"\n"
            "Wajib prioritaskan momen yang selaras dengan panduan materi di atas dan sesuaikan title_id/summary_id agar sesuai fokus materi.\n"
        )

    prompt = (
        "Anda adalah editor video pendek profesional Indonesia (TikTok, Reels, Shorts). "
        "Analisis daftar kandidat klip berikut berdasarkan kutipan transkrip aslinya. "
        f"{clipper_guidance}"
        "Aturan wajib:\n"
        "1. Buat `title_id` (judul Bahasa Indonesia viral, maksimal 8 kata) yang 100% berakar pada `transcript_excerpt`.\n"
        "2. Buat `summary_id` (1 kalimat ringkasan padat Bahasa Indonesia sesuai transkrip).\n"
        "3. Berikan `hook_score` (0-100) dan `standalone_score` (0-100).\n"
        "Format output WAJIB JSON: {\"candidates\": [{\"id\": ..., \"title_id\": ..., \"summary_id\": ..., \"hook_score\": ..., \"standalone_score\": ...}]}\n\n"
        f"Kandidat:\n{json.dumps(items_payload, ensure_ascii=False)}"
    )

    url = "https://api.groq.com/openai/v1/chat/completions"
    body = json.dumps(
        {
            "model": "llama-3.3-70b-versatile",
            "messages": [
                {"role": "system", "content": "You are a professional Indonesian video editor. Always respond in valid JSON format only."},
                {"role": "user", "content": prompt},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.3,
        }
    ).encode("utf-8")

    headers = {
        "Authorization": f"Bearer {key.strip()}",
        "Content-Type": "application/json",
        "User-Agent": "KlipinAI/1.0",
    }

    try:
        if http_post_fn is not None:
            raw_resp = http_post_fn(url, body, headers)
        else:
            req = urllib.request.Request(url, data=body, headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=30) as resp:
                raw_resp = resp.read()

        parsed_resp = json.loads(raw_resp.decode("utf-8"))
        choices = parsed_resp.get("choices", [])
        if not choices:
            return candidates

        msg_content = choices[0].get("message", {}).get("content", "{}")
        content_json = json.loads(msg_content)
        ranked_list = content_json.get("candidates") if isinstance(content_json, dict) else content_json
        if not isinstance(ranked_list, list):
            return candidates

        by_id_map = {item["id"]: item for item in ranked_list if isinstance(item, dict) and "id" in item}
        updated: List[MomentCandidate] = []
        for c in candidates:
            if c.id in by_id_map:
                r = by_id_map[c.id]
                new_title = str(r.get("title_id", "")).strip()
                new_summary = str(r.get("summary_id", "")).strip()
                new_hook = float(r.get("hook_score", c.hook_score))
                new_standalone = float(r.get("standalone_score", c.standalone_score))
                updated.append(
                    c.model_copy(
                        update={
                            "title_id": new_title[:80] if new_title else c.title_id,
                            "summary_id": new_summary[:200] if new_summary else c.summary_id,
                            "hook_score": min(100.0, max(0.0, round(new_hook, 1))),
                            "standalone_score": min(100.0, max(0.0, round(new_standalone, 1))),
                            "ranking_source": "gemini",  # AI-ranked
                        }
                    )
                    if hasattr(c, "model_copy")
                    else MomentCandidate(
                        **{
                            **(c.dict()),
                            "title_id": new_title[:80] if new_title else c.title_id,
                            "summary_id": new_summary[:200] if new_summary else c.summary_id,
                            "hook_score": min(100.0, max(0.0, round(new_hook, 1))),
                            "standalone_score": min(100.0, max(0.0, round(new_standalone, 1))),
                            "ranking_source": "gemini",
                        }
                    )
                )
            else:
                updated.append(c)

        updated.sort(key=lambda x: (x.standalone_score, x.hook_score), reverse=True)
        return updated
    except Exception as e:
        logger.warning(f"Groq LLaMA ranking fallback to deterministic scores: {e}")
        return candidates


def identify_candidate_moments(
    segments: List[SubtitleSegment],
    min_duration: float = 15.0,
    max_duration: float = 55.0,
    sensitivity: str = "balanced",
    use_gemini: bool = False,
    gemini_api_key: Optional[str] = None,
    gemini_http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
    preserve_chronological_order: bool = True,
    groq_api_key: Optional[str] = None,
    groq_http_post_fn: Optional[Callable[[str, bytes, Dict[str, str]], bytes]] = None,
    clipper_notes: Optional[str] = None,
    campaign_brief: Optional[Dict[str, Any]] = None,
) -> List[MomentCandidate]:
    """
    Deterministic highlight candidate generator that strictly preserves sentence
    boundaries, computes hook/completeness/relevance scores, and optionally refines
    rankings & Indonesian titles with server-side Gemini or campaign brief guidance.
    Preserves chronological order of selected interesting moments by default.
    """
    # Overwrite duration bounds if campaign brief specifies them
    if campaign_brief and isinstance(campaign_brief, dict):
        b_min = campaign_brief.get("minimumDurationSeconds") or campaign_brief.get("minimum_duration_seconds")
        b_max = campaign_brief.get("maximumDurationSeconds") or campaign_brief.get("maximum_duration_seconds")
        if b_min and float(b_min) > 0:
            min_duration = float(b_min)
        if b_max and float(b_max) > 0:
            max_duration = float(b_max)

    if min_duration <= 0 or max_duration <= 0 or min_duration > max_duration:
        raise ValueError("Rentang durasi (min_duration / max_duration) tidak valid.")

    if not segments:
        return []

    sentences = split_segments_into_sentences(segments)
    if not sentences:
        return []

    total_span = sentences[-1].end - sentences[0].start
    effective_min = min(min_duration, max(3.0, total_span * 0.6))

    candidates: List[MomentCandidate] = []
    transcript_by_id: Dict[str, str] = {}
    used_ranges: List[Tuple[float, float]] = []

    n = len(sentences)
    candidate_idx = 1

    for i in range(n):
        start_sent = sentences[i]
        window_sents: List[SubtitleSegment] = []

        for j in range(i, n):
            cur_sent = sentences[j]
            window_sents.append(cur_sent)
            duration = round(cur_sent.end - start_sent.start, 2)

            if duration < effective_min and j < n - 1:
                continue

            if duration > max_duration and len(window_sents) > 1:
                window_sents.pop()
                break

            # Complete sentence window formed
            first_s = window_sents[0]
            last_s = window_sents[-1]
            clip_start = round(first_s.start, 2)
            clip_end = round(last_s.end, 2)
            clip_dur = round(clip_end - clip_start, 2)

            if clip_dur <= 0:
                break

            # Avoid near-duplicate overlapping windows (> 65% overlap with an existing window)
            overlaps_existing = False
            for u_start, u_end in used_ranges:
                inter = max(0.0, min(clip_end, u_end) - max(clip_start, u_start))
                if inter / max(0.1, min(clip_dur, u_end - u_start)) > 0.65:
                    overlaps_existing = True
                    break

            if overlaps_existing:
                break

            combined_text = " ".join(s.text for s in window_sents).strip()
            hook = score_hook_strength(first_s.text, combined_text)
            comp = score_completeness(first_s, last_s)
            rel = score_relevance(combined_text, clip_dur)

            selection_reason = None
            compliance_score = None

            # Boost relevance & standalone score if moment matches clipper brief/material notes
            if clipper_notes and clipper_notes.strip():
                clean_notes_words = [w.lower() for w in re.findall(r'\b[a-zA-Z0-9]{4,}\b', clipper_notes)]
                if clean_notes_words:
                    matches = sum(1 for w in set(clean_notes_words) if w in combined_text.lower())
                    if matches > 0:
                        match_boost = min(30.0, (matches / len(set(clean_notes_words))) * 40.0 + 10.0)
                        rel = min(100.0, rel + match_boost)
                        selection_reason = "Sesuai dengan materi acuan clipper."

            # Boost relevance & align with campaign brief requirements
            brief_grounding = None
            if campaign_brief and isinstance(campaign_brief, dict):
                req_narr = campaign_brief.get("requiredNarratives") or campaign_brief.get("required_narratives") or []
                matched_narratives = []
                unmatched_narratives = []
                for n in req_narr:
                    n_rule = n.get("rule", "") if isinstance(n, dict) else str(n)
                    n_words = [w.lower() for w in re.findall(r'\b[a-zA-Z0-9]{4,}\b', n_rule)]
                    matched_sentence = None
                    if n_words:
                        for s in current_sentences:
                            s_text = s.text.lower()
                            if sum(1 for w in n_words if w in s_text) >= max(1, len(n_words) // 3):
                                matched_sentence = s.text.strip()
                                break
                    if matched_sentence:
                        matched_narratives.append({
                            "rule": n_rule,
                            "transcriptQuote": matched_sentence,
                            "timestamp": [clip_start, clip_end],
                        })
                    else:
                        unmatched_narratives.append(n_rule)

                narr_matches = len(matched_narratives)
                if narr_matches > 0:
                    rel = min(100.0, rel + min(35.0, narr_matches * 18.0))
                    selection_reason = f"Memenuhi {narr_matches} narasi wajib campaign brief."
                    compliance_score = 90.0
                elif len(req_narr) > 0:
                    compliance_score = 40.0
                    selection_reason = "Klip umum (tidak membahas narasi wajib brief)."

                # Check prohibited topics penalty
                proh = campaign_brief.get("prohibitedTopics") or campaign_brief.get("prohibited_topics") or []
                for p in proh:
                    p_clean = str(p).lower().strip()
                    if p_clean and p_clean in combined_text.lower():
                        rel = max(10.0, rel - 45.0)
                        hook = max(10.0, hook - 35.0)
                        selection_reason = f"Peringatan: Mengandung topik terlarang ({p_clean})"
                        compliance_score = 20.0

                is_grounded = narr_matches > 0 if len(req_narr) > 0 else True
                warning = None
                if len(req_narr) > 0 and not is_grounded:
                    warning = f"Transkrip klip tidak mencakup narasi wajib campaign: {', '.join(unmatched_narratives[:2])}"

                brief_grounding = {
                    "isGrounded": is_grounded,
                    "matchedNarratives": matched_narratives,
                    "unmatchedNarratives": unmatched_narratives,
                    "warning": warning,
                }

            standalone = round(hook * 0.40 + comp * 0.35 + rel * 0.25, 1)

            title_id, summary_id = generate_indonesian_title(combined_text, candidate_idx)
            key_quote = first_s.text.strip()
            hook_3, hook_default = generate_hook_structures(first_s.text, combined_text)

            # Map back to original segment IDs overlapping this sentence window
            orig_seg_ids = [
                seg.id
                for seg in segments
                if seg.end > clip_start and seg.start < clip_end
            ]

            cid = f"clip-{candidate_idx:02d}"
            candidate = MomentCandidate(
                id=cid,
                start_time=clip_start,
                end_time=clip_end,
                duration=clip_dur,
                hook_score=hook,
                relevance_score=rel,
                completeness_score=comp,
                standalone_score=standalone,
                title_id=title_id,
                summary_id=summary_id,
                key_quote=key_quote,
                segment_ids=orig_seg_ids,
                ranking_source="deterministic",
                hook_3lines=hook_3,
                hook_default=hook_default,
                selection_reason=selection_reason,
                campaign_compliance_score=compliance_score,
                brief_grounding=brief_grounding,
            )
            candidates.append(candidate)
            transcript_by_id[cid] = combined_text
            used_ranges.append((clip_start, clip_end))
            candidate_idx += 1
            break

    # Sort deterministically by standalone_score then hook_score to select top moments
    candidates.sort(key=lambda c: (c.standalone_score, c.hook_score), reverse=True)

    # Filter based on sensitivity
    if sensitivity == "selective" and len(candidates) > 2:
        candidates = [c for c in candidates if c.standalone_score >= 65.0] or candidates[:2]
    elif sensitivity == "balanced" and len(candidates) > 5:
        candidates = candidates[:5]

    effective_groq = groq_api_key or os.environ.get("GROQ_API_KEY", "")
    if effective_groq and candidates:
        candidates = rank_candidates_with_groq(
            candidates=candidates,
            transcript_by_id=transcript_by_id,
            api_key=effective_groq,
            http_post_fn=groq_http_post_fn,
            clipper_notes=clipper_notes,
        )
    elif use_gemini and candidates:
        candidates = rank_candidates_with_gemini(
            candidates=candidates,
            transcript_by_id=transcript_by_id,
            api_key=gemini_api_key,
            http_post_fn=gemini_http_post_fn,
            clipper_notes=clipper_notes,
            campaign_brief=campaign_brief,
        )

    if preserve_chronological_order and len(candidates) > 1:
        candidates.sort(key=lambda c: (c.start_time, c.end_time))

    return candidates


def estimate_auto_split_count(source_duration: float, target_segment_duration: float) -> int:
    """
    Estimate the number of chronological segments before processing.
    """
    if source_duration is None or math.isnan(source_duration) or math.isinf(source_duration) or source_duration <= 0:
        raise ValueError("source_duration harus lebih besar dari 0 detik.")
    if (
        target_segment_duration is None
        or math.isnan(target_segment_duration)
        or math.isinf(target_segment_duration)
        or target_segment_duration <= 0
    ):
        raise ValueError("target_segment_duration harus lebih besar dari 0 detik.")

    total_dur = round(float(source_duration), 3)
    target_dur = round(float(target_segment_duration), 3)
    if total_dur <= target_dur + 0.05:
        return 1
    full_count = int(math.floor(total_dur / target_dur))
    rem = round(total_dur - full_count * target_dur, 3)
    return full_count + (1 if rem > 0.05 else 0)


def calculate_auto_split_segments(
    source_duration: float,
    target_segment_duration: float,
    align_to_sentences: bool = False,
    transcript_segments: Optional[List[SubtitleSegment]] = None,
    output_dir: str = "/tmp/klipin_temp",
    job_id: str = "job",
) -> List[SplitManifestEntry]:
    """
    Calculate contiguous chronological segment boundaries across the entire [0, source_duration]
    interval without gaps or overlaps:
    - seg[0].start_time == 0.0
    - seg[i].start_time == seg[i - 1].end_time
    - seg[-1].end_time == round(source_duration, 3)
    - Supports 20+ minute videos and non-divisible remainder segments.
    - When align_to_sentences=True and transcript_segments are provided, snaps cut points
      to the nearest sentence boundary within tolerance while maintaining zero gaps/overlaps.
    """
    if source_duration is None or math.isnan(source_duration) or math.isinf(source_duration) or source_duration <= 0:
        raise ValueError("source_duration harus lebih besar dari 0 detik.")
    if (
        target_segment_duration is None
        or math.isnan(target_segment_duration)
        or math.isinf(target_segment_duration)
        or target_segment_duration <= 0
    ):
        raise ValueError("target_segment_duration harus lebih besar dari 0 detik.")

    total_dur = round(float(source_duration), 3)
    target_dur = round(float(target_segment_duration), 3)

    sentence_boundaries: List[float] = []
    if align_to_sentences and transcript_segments:
        sentences = split_segments_into_sentences(transcript_segments)
        raw_bounds = sorted({round(float(s.end), 3) for s in sentences if 0.0 < s.end < total_dur})
        sentence_boundaries = raw_bounds

    entries: List[SplitManifestEntry] = []
    cursor = 0.0
    idx = 1
    EPSILON = 0.05  # Prevent microscopic floating-point dust segments (< 50ms)

    while round(total_dur - cursor, 3) > target_dur + EPSILON:
        ideal_cut = round(cursor + target_dur, 3)
        chosen_cut = ideal_cut

        if align_to_sentences and sentence_boundaries:
            tolerance = min(15.0, max(2.0, round(target_dur * 0.35, 3)))
            min_allowed = round(cursor + max(1.0, target_dur * 0.3), 3)
            max_allowed = round(total_dur - 0.5, 3)

            valid_bounds = [
                b
                for b in sentence_boundaries
                if min_allowed <= b <= max_allowed and abs(b - ideal_cut) <= tolerance
            ]
            if valid_bounds:
                chosen_cut = min(valid_bounds, key=lambda b: (abs(b - ideal_cut), b))
            elif (total_dur - cursor) <= target_dur * 1.35:
                # Preserve final sentence intact rather than cutting mid-sentence near the end
                break

        end_time = round(chosen_cut, 3)
        if end_time <= cursor or end_time >= total_dur - EPSILON:
            break

        dur = round(end_time - cursor, 3)
        clip_id = f"seg-{idx:03d}"
        out_name = f"{job_id}_{clip_id}.mp4"
        out_path = os.path.join(output_dir, out_name)

        entries.append(
            SplitManifestEntry(
                index=idx,
                clip_id=clip_id,
                start_time=round(cursor, 3),
                end_time=end_time,
                duration=dur,
                output_path=out_path,
                download_url=f"/api/clips/download/{out_name}",
                status="pending",
            )
        )
        cursor = end_time
        idx += 1

    # Final segment includes the remaining duration up to total_dur
    final_start = round(cursor, 3)
    final_end = total_dur
    final_dur = round(final_end - final_start, 3)
    if final_dur > 0.0:
        clip_id = f"seg-{idx:03d}"
        out_name = f"{job_id}_{clip_id}.mp4"
        out_path = os.path.join(output_dir, out_name)
        entries.append(
            SplitManifestEntry(
                index=idx,
                clip_id=clip_id,
                start_time=final_start,
                end_time=final_end,
                duration=final_dur,
                output_path=out_path,
                download_url=f"/api/clips/download/{out_name}",
                status="pending",
            )
        )

    return entries


def generate_auto_split_manifest(
    job_id: str,
    source_video_path: str,
    source_duration: float,
    target_segment_duration: float,
    align_to_sentences: bool = False,
    preserve_original_format: bool = True,
    burn_subtitles: bool = False,
    transcript_segments: Optional[List[SubtitleSegment]] = None,
    output_dir: str = "/tmp/klipin_temp",
) -> SplitManifest:
    """
    Build a complete SplitManifest for an Auto Split job.
    """
    segments = calculate_auto_split_segments(
        source_duration=source_duration,
        target_segment_duration=target_segment_duration,
        align_to_sentences=align_to_sentences,
        transcript_segments=transcript_segments,
        output_dir=output_dir,
        job_id=job_id,
    )
    return SplitManifest(
        job_id=job_id,
        source_video_path=source_video_path,
        source_duration=round(float(source_duration), 3),
        target_segment_duration=round(float(target_segment_duration), 3),
        align_to_sentences=align_to_sentences,
        preserve_original_format=preserve_original_format,
        burn_subtitles=burn_subtitles,
        total_segments=len(segments),
        completed_segments=0,
        segments=segments,
    )


build_auto_split_manifest = generate_auto_split_manifest


