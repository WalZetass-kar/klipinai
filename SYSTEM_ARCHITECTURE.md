# SYSTEM_ARCHITECTURE.md

Dokumen ini memisahkan **arsitektur yang berjalan sekarang (as-built)** dari **arsitektur target**. Gap dinyatakan eksplisit; tidak ada komponen yang diklaim ada padahal belum.

---

## 1. As-Built (terverifikasi dari kode)

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser (React 19 + Vite 8 + Tailwind 4)                            │
│  App.tsx (state proyek, polling 1.2 s)                              │
│  pages/: Dashboard, NewProject, Processing, Workspace, Export,       │
│          Publishing, Settings                                        │
│  services/api.ts — typed client, resumable chunk upload              │
└───────────────────────────────┬──────────────────────────────────────┘
                                │ HTTP/JSON + multipart
┌───────────────────────────────▼──────────────────────────────────────┐
│ server.ts — Express 4 (satu proses)                                  │
│  • REST API (60+ route)                                              │
│  • Static serve dist/                                                │
│  • Job queue in-memory + concurrency semaphore                       │
│  • Upload chunk writer (offset eksak)                                │
│  • SSRF guard, magic-byte validation, disk check                     │
│  • AES-256-GCM untuk token sosial (reuse untuk BYOK → batch 1)       │
└──────┬─────────────────────────┬──────────────────────┬──────────────┘
       │ spawn python3 -c        │ fs (JSON + media)    │ HTTPS
┌──────▼─────────────────┐  ┌────▼──────────────┐  ┌────▼─────────────┐
│ backend_python/        │  │ storage/          │  │ Provider eksternal│
│  analyzer.py           │  │  klipin_db.json   │  │  Groq (Whisper,   │
│  transcription.py      │  │  transcript_cache │  │    LLaMA)         │
│  ffmpeg_tools.py       │  │  uploads/*.part   │  │  Gemini           │
│  worker.py (FastAPI    │  │  clips/*.mp4      │  │  IG/TikTok/YouTube│
│   service, opsional)   │  │  temp/            │  │  (OAuth resmi)    │
└──────┬─────────────────┘  └───────────────────┘  └───────────────────┘
       │
┌──────▼─────────────┐
│ FFmpeg 7 + FFprobe │  (filter graph, ASS burn-in, reframe)
└────────────────────┘
```

### 1.1 Fakta operasional

| Aspek | Nilai terukur |
|---|---|
| Proses | 1 Node process + subprocess Python per tugas berat |
| Concurrency | `KLIPIN_MAX_CONCURRENT_JOBS` (default 2) |
| Chunk upload | 8 MB default, dapat dikonfigurasi 64 KB–32 MB |
| Batas unggah | `min(KLIPIN_MAX_UPLOAD_GB, free_disk − reserve)` |
| Transkripsi | faster-whisper (bila terpasang) → Groq REST → Gemini REST |
| Jendela audio | 600 s per potongan, offset-mapping balik ke timeline |
| Cache | `transcript_cache.json` berkunci `sha256(audio)` + versi konfigurasi |
| Subtitle | ASS via libass, 9 preset, karaoke `\k` |
| Render | H.264 `yuv420p` + AAC, 1080p default |
| Persistensi | File JSON (atomic write via tmp+rename) |

### 1.2 Konsekuensi arsitektur (jujur)

| Keterbatasan | Dampak | Mitigasi saat ini |
|---|---|---|
| Queue in-memory | Job hilang bila proses mati total (bukan restart) | `recoverInterruptedProjectsOnStartup` menandai & mengulang |
| JSON store | Tidak aman untuk multi-instance; write contention | Atomic rename; single-writer |
| Tanpa auth | Satu deployment = satu pengguna | Ditempatkan sebagai gap prioritas |
| Tanpa object storage | Disk lokal, tidak horizontal | Interface storage belum diabstraksi |
| Polling 1.2 s | ±50 request/menit per klien | SSE ditambahkan (batch 1) |
| Python via `-c` | Overhead startup ~0.3–1 s per panggilan | Dapat dipindah ke service persisten |

---

## 2. Target Architecture

```
                      ┌──────────────┐
                      │  Next.js/SPA │
                      └──────┬───────┘
                             │ REST + SSE
┌────────────────────────────▼─────────────────────────────┐
│ API layer (FastAPI atau Express — satu yang dipilih)     │
│  auth · quota · rate limit · project/clip CRUD · SSE     │
└───────┬──────────────────┬───────────────────┬───────────┘
        │                  │                   │
┌───────▼───────┐  ┌───────▼────────┐  ┌───────▼──────────┐
│ PostgreSQL    │  │ Redis          │  │ S3-compatible    │
│ users/projects│  │ queue + locks  │  │ source, clips,   │
│ assets/jobs   │  │ progress pub   │  │ thumbs (signed)  │
│ clips/usage   │  │ sub            │  │                  │
└───────────────┘  └───────┬────────┘  └──────────────────┘
                           │
                  ┌────────▼─────────┐
                  │ Worker pool      │
                  │  probe→transcribe│
                  │  →analyze→render │
                  │  FFmpeg sandbox  │
                  └────────┬─────────┘
                           │
                  ┌────────▼─────────┐
                  │ AI adapter layer │
                  │  Groq/Gemini/... │
                  │  BYOK encrypted  │
                  └──────────────────┘
```

### 2.1 Keputusan teknologi & alasan

| Keputusan | Alasan | Alternatif yang ditolak |
|---|---|---|
| Pertahankan Express sebagai API utama | Sudah berfungsi, 4.694 baris, seluruh UI terikat | Rewrite ke FastAPI total = risiko regresi tinggi tanpa manfaat langsung |
| FastAPI tetap sebagai service pemrosesan | Sudah memuat analyzer/transcription/ffmpeg teruji (20 test) | Memindahkan semuanya ke TS = menulis ulang algoritma tanpa keuntungan |
| PostgreSQL untuk metadata | Butuh transaksi, index, isolasi per pengguna | JSON tetap dipakai sebagai fallback dev (`KLIPIN_DB=json`) |
| Redis untuk queue/lock | Job harus bertahan lintas restart & multi-worker | In-memory queue hanya untuk mode single-node |
| S3 untuk media | Signed URL, lifecycle policy, tidak ada video di DB | Disk lokal tetap didukung untuk self-host kecil |
| SSE untuk progres | Satu arah, lewat proxy standar, lebih sederhana dari WS | WebSocket hanya bila butuh kolaborasi realtime |

**Prinsip migrasi:** adapter pattern. Setiap lapisan mendapat interface (`ProjectRepository`, `JobQueue`, `AssetStore`, `AiProvider`) dengan implementasi default yang **berperilaku sama seperti hari ini**, lalu implementasi Postgres/Redis/S3 ditambahkan tanpa mengubah pemanggil. Fitur yang sudah berjalan tidak dihapus.

---

## 3. Data Model (target, selaras dengan `src/types`)

```sql
users (id, email, password_hash, created_at, plan, quota_json)
projects (id, user_id, title, split_mode, source_type, source_url,
          source_filename, storage_key, source_deleted,
          metadata_json, target_aspect, target_duration_range,
          status, progress, current_stage, stage_detail,
          transcript_cached, ranking_source, error_message,
          created_at, updated_at, expires_at)
clips (id, project_id, index, start_time, end_time, duration,
       hook_score, relevance_score, completeness_score, standalone_score,
       title_id, summary_id, key_quote, subtitle_style_json,
       hook_json, crop_mode, status, filesize_bytes, storage_key, retry_count)
jobs (id, project_id, idempotency_key UNIQUE, state, attempts,
      max_attempts, checkpoint_json, locked_by, locked_at,
      next_run_at, last_error, created_at, updated_at)
assets (id, project_id, kind, storage_key, bytes, sha256, created_at)
usage_events (id, user_id, project_id, provider, model, input_tokens,
              output_tokens, estimated_cost_micros, created_at)
usage_counters (user_id, window_start, jobs_started, render_seconds,
                ai_tokens, cost_micros)
```

**Aturan:**
- Tidak ada blob video di kolom database. Yang disimpan hanya `storage_key` + metadata.
- `jobs.idempotency_key` unik mencegah duplikasi pekerjaan.
- `jobs.locked_by/locked_at` mencegah dua worker memproses job yang sama.
- `usage_events` append-only → sumber kebenaran biaya.

---

## 4. State Machine Job

```
uploaded ──► queued ──► probing ──► transcribing ──► analyzing
                                                       │
                                                       ▼
                                              ready_for_review
                                                       │
                                                    rendering
                                                       │
                                                       ▼
                                                   completed
     │          │          │          │            │
     └──────────┴──────────┴──────────┴────────────┴──► failed
                                                        canceled
                                                        expired (aset dihapus)
```

Implementasi saat ini memakai subset: `queued → transcribing → analyzing → rendering → completed`, plus `failed`/`cancelled`. Status `uploaded`, `probing`, `ready_for_review`, `expired` ditambahkan pada batch 1 tanpa memutus UI (UI memperlakukan status tak dikenal sebagai "tidak berjalan").

**Guardrail:**
- Transisi hanya lewat satu fungsi `transition(job, nextState)` yang memvalidasi legalitas.
- Setiap transisi menulis `updated_at` + `progress` yang monoton naik (kecuali reset eksplisit saat retry).
- Retry memakai exponential backoff: `min(2^attempt × base, cap)`.

---

## 5. Pipeline Pemrosesan

```
source file
   │ ffprobe (stream, codec, durasi, fps)
   ▼
[probe] ──► validasi codec/container, catat metadata
   │
   ▼
[transcribe]  per 600 s: ffmpeg -ss -t → wav 16k mono → STT → shift timestamps
   │           cache: sha256(audio) + config_version
   ▼
[analyze]     kalimat → skor deterministik → (opsional) LLM rank + metadata
   │           keluaran: kandidat {start,end,skor,alasan}
   ▼
[review]      user dapat mengubah boundary/judul/subtitle
   │
   ▼
[render]      satu proses FFmpeg per klip:
   │            trim → scale/pad/blur reframe → ASS burn → H.264/AAC
   ▼
completed → signed URL / file lokal
```

**Checkpoint yang mahal dan wajib disimpan:** hasil transkripsi per jendela, daftar kandidat, status per segmen (untuk Auto Split). Retry tidak boleh mengulang tahap yang sudah berhasil.

---

## 6. Deployability

| Kebutuhan | Saat ini | Target |
|---|---|---|
| Dockerfile | Ada (node22 + python3 + ffmpeg + libass + fonts) | Tambah stage worker terpisah |
| docker-compose | 1 service | + postgres, redis, minio |
| Health check | `/api/backend-health` (ffmpeg + python) | + `/healthz` dependency-aware |
| Migrasi DB | Tidak ada (JSON) | Alembic/SQL migrations |
| Observability | Log konsol | Structured log + metrics queue depth, durasi stage, biaya |
| Sandbox FFmpeg | Timeout per proses | Batas CPU/mem (`prlimit`/cgroup), direktori kerja terisolasi |

---

## 7. Risiko Teknis Berperingkat

| Risiko | Probabilitas | Dampak | Rencana |
|---|---|---|---|
| OOM saat video panjang | Sedang | Tinggi | Streaming + per-window; uji beban sebelum klaim 3 jam |
| JSON write race pada multi-instance | Tinggi bila diskalakan | Tinggi | Pindah ke Postgres sebelum scale-out |
| Biaya LLM membengkak | Sedang | Sedang | Cache, batas token, kuota, estimasi pra-job |
| SSRF lewat redirect | Rendah | Tinggi | Validasi per hop, blokir IP privat setelah redirect |
| Path traversal pada unduhan | Rendah | Tinggi | Whitelist nama berkas + `path.resolve` check |
| Job menggantung | Sedang | Sedang | Watchdog `locked_at` + timeout per stage |
