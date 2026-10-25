# IMPLEMENTATION_ROADMAP.md — Cloud AI Clipper (Klipin AI)

**Status:** Active Execution Document  
**Metodologi:** Iteratif, Test-Driven, As-Built Verification  
**Target Referensi Benchmark:** Clippost (`https://clippost.id/`) & Loka Clip (`https://lokaclip.pro/`)  
**Prinsip Desain:** Arsitektur mandiri, anti-slop, clean-room implementation, zero proprietary code leakage.

---

## 1. Ringkasan Eksekutif & Prinsip Milestone

Implementasi Klipin AI dirancang sebagai platform **Cloud & Web-Native Video Clipper** mandiri yang mengatasi keterbatasan referensi:
- **Clippost:** Terbatas pada klien mobile Android (.apk), membutuhkan device berkemampuan tinggi.
- **Loka Clip:** Terbatas pada aplikasi desktop (Windows/macOS) dengan komputasi lokal berat.
- **Klipin AI:** Web-first (Next.js/React + TypeScript + FastAPI/Node), scalable cloud processing, multi-provider BYOK aman, serta dual-codec rendering (MP4 + WebM).

### Matriks Kesiapan (Readiness Matrix)

```
┌─────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   MILESTONE 1   │ ──> │   MILESTONE 2    │ ──> │   MILESTONE 3    │
│ Foundation & REA│     │ Core Ingestion & │     │ Transcription &  │
│ [STATUS: LIVE]  │     │ Storage Pipeline │     │ AI Highlight     │
│                 │     │ [STATUS: LIVE]   │     │ [STATUS: LIVE]   │
└─────────────────┘     └──────────────────┘     └──────────────────┘
         │
         ▼
┌─────────────────┐     ┌──────────────────┐     ┌──────────────────┐
│   MILESTONE 4   │ ──> │   MILESTONE 5    │ ──> │   MILESTONE 6    │
│ Auto Split &    │     │ Reframing & Face │     │ BYOK Security &  │
│ Subtitle Engine │     │ Speaker Tracking │     │ Cost Governance  │
│ [STATUS: LIVE]  │     │ [STATUS: ACTIVE] │     │ [STATUS: LIVE]   │
└─────────────────┘     └──────────────────┘     └──────────────────┘
         │
         ▼
┌─────────────────┐     ┌──────────────────┐
│   MILESTONE 7   │ ──> │   MILESTONE 8    │
│ Production Test │     │ Deployment & Ops │
│ & E2E Validation│     │ Observability    │
│ [STATUS: VERIF] │     │ [STATUS: ACTIVE] │
└─────────────────┘     └──────────────────┘
```

---

## 2. Rincian Milestone & Tahapan Eksekusi

### Milestone 1: Audit, Reverse Engineering Analysis & Spesifikasi (Status: DONE / VERIFIED)
- [x] Observasi pasif legal terhadap situs publik `clippost.id` dan `lokaclip.pro`.
- [x] Pembuatan 6 dokumen spesifikasi REA:
  - `REA_REPORT.md` (Pemisahan fakta, inferensi, dan unknowns)
  - `FEATURE_MATRIX.md` (Komparasi kapabilitas produk)
  - `USER_FLOWS.md` (State machine alur pengguna & pekerjaan)
  - `SYSTEM_ARCHITECTURE.md` (Arsitektur as-built vs target modular)
  - `API_CONTRACTS.md` (Kontrak skema data REST & SSE)
  - `SECURITY_AND_COST_PLAN.md` (Mitigasi SSRF, enkripsi AES-256-GCM, kuota token)
- [x] Penyusunan `IMPLEMENTATION_ROADMAP.md` (Dokumen ini).

---

### Milestone 2: Video Ingestion & Robust Storage (Status: LIVE / VERIFIED)
- [x] **Resumable Multipart Chunk Upload:**
  - Chunk size terkonfigurasi (8 MB default; rentang 64 KB–32 MB).
  - Alur: `POST /api/uploads/init` → `POST /api/uploads/chunk` → `POST /api/uploads/complete`.
  - Penulisan berkas `.part` dengan byte offset eksak (idempoten dan tahan interupsi jaringan).
- [x] **Validasi & Proteksi Berkas:**
  - Validasi MIME type, container MP4/MOV/MKV, dan magic bytes via FFprobe.
  - Pemeriksaan sisa kapasitas disk lokal sebelum menerima upload (HTTP 507 Insufficient Storage).
  - Streaming SHA-256 fingerprinting untuk deduplikasi dan integritas berkas.
- [x] **URL Import Terproteksi SSRF:**
  - Whitelist domain resmi (YouTube, direct MP4 HTTP/HTTPS).
  - Larangan alamat IP privat RFC 1918 (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.1`, loopback, link-local metadata cloud `169.254.169.254`).
  - Streaming size guard (membatalkan download jika melebihi batas kuota upload).
- [x] **Storage Sanitization & Dual-Format Serving:**
  - Endpoint pemutaran `/storage/uploads/` dan `/storage/clips/`.
  - Penanganan file MP4 bersih dari corrupt bin_data track YouTube (`-map 0:a:0? -sn -dn -map_chapters -1`).
  - Dukungan otomatis WebM (`VP8/Opus`) untuk browser Linux/Firefox tanpa paket codec paten.

---

### Milestone 3: Transkripsi & AI Highlight Intelligence (Status: LIVE / VERIFIED)
- [x] **Pipeline Transkripsi Multi-Provider:**
  - Ekstraksi audio mono 16kHz WAV termodulasi.
  - Chunked transcription untuk video panjang (1–3 jam) tanpa memory spike.
  - Provider modular: `faster-whisper` (lokal CTranslate2 jika GPU/CPU tersedia), fallback ke Groq Whisper Cloud API (`whisper-large-v3-turbo`), dan fallback multimodal Gemini Flash Audio.
  - Word-level timestamp generation untuk sinkronisasi subtitle presisi kata.
- [x] **AI Highlight Ranking Engine:**
  - Pembagian transkrip ke unit semantik mandiri (semantic topic segmentation).
  - Penilaian multi-dimensi (skor 1–100):
    1. *Hook Strength* (kekuatan pembuka 3 detik pertama)
    2. *Completeness of Idea* (keutuhan argumen tanpa menggantung)
    3. *Emotional/Entertainment Resonance* (dinamika narasi/punchline)
    4. *Standalone Context* (dapat dimengerti tanpa menonton video utuh)
  - Pengurutan kandidat klip dan metadata ringkasan alasan (`summary_id`, `key_quote`).
  - Batas durasi target terkonfigurasi (15–30s, 30–60s, 60–90s, atau kustom).
  - Deduplikasi dan window overlap policy agar segmen tidak bertabrakan.
- [x] **Otomatisasi Judul, Hook & Caption:**
  - Generasi 3 opsi judul viral per klip (Gemini / LLaMA / rule-based fallback).
  - Rekomendasi hook 3-baris punchy untuk overlay atas.
  - Generasi caption sosial lengkap dengan hashtags (#shorts, #reels, #foryou).

---

### Milestone 4: Auto Split Mode & Subtitle Engine (Status: LIVE / VERIFIED)
- [x] **Auto Split Mode:**
  - Fitur independen dari AI Highlight.
  - Pembagian seluruh timeline video menjadi segmen berurutan secara matematis.
  - Zero-gap dan zero-overlap verification (seluruh durasi tercover 100%).
  - Segmen sisa di akhir timeline diproses tanpa dibuang.
  - Sentence-aligned boundary adjustment opsional untuk menghindari pemotongan kata di tengah kalimat.
- [x] **Subtitle Engine Mandiri:**
  - 9 Preset visual original (`yellow_bold`, `neon_green`, `cyber_cyan`, `minimal_clean`, `comic_pop`, `red_danger`, `purple_glow`, `sunset_warm`, `classic_white`).
  - Mode Karaoke dinamis (kata aktif tersorot warna highlight dan sedikit membesar scale 1.06).
  - Mode Static subtitle.
  - Kontrol konfigurasi: `fontSize`, `fontFamily`, `primaryColor`, `highlightColor`, `bgColor`, `allCaps`, `maxWordsPerLine`, dan `position` (top, middle, bottom).
  - Export ASS (Advanced SubStation Alpha) subtitle generator dengan sinkronisasi waktu per milidetik.
  - Konsistensi antara Web Preview (React SVG/Canvas overlay) dan Final Render (FFmpeg `libass` filter).

---

### Milestone 5: Layout, Automatic Reframing & Speaker Tracking (Status: ACTIVE SPRINT)
- [x] **Aspect Ratio Layouts (LIVE):**
  - Vertikal 9:16 (1080x1920) untuk Shorts / Reels / TikTok.
  - Persegi 1:1 (1080x1080) untuk Feed Instagram / LinkedIn.
  - Horizontal 16:9 (1920x1080) untuk YouTube Landscape.
  - Mode Blurred Background: Menjaga proporsi video asli di tengah dengan latar belakang blur tebal di sisi tepi.
  - Mode Center Crop: Memotong fokus tengah langsung ke 9:16.
- [ ] **Face & Speaker Tracking Module (IN PROGRESS):**
  - Implementasi deteksi wajah modular menggunakan OpenCV / MediaPipe / YOLOv8-face di `backend_python/tracking.py`.
  - Fallback aman: Jika dependensi tracking tidak terpasang atau tidak menemukan wajah, otomatis kembali ke *Center Crop* atau *Blurred Background* tanpa menggagalkan job render.
  - Smoothing trajectory kamera: Memastikan pergeseran crop (pan/tilt) tidak bergetar (jitter-free) saat pembicara bergerak.
  - Speaker Diarization linking: Mengaitkan bbox wajah pembicara aktif dengan segmen audio aktif.

---

### Milestone 6: AI Provider Interface & BYOK Cost Governance (Status: LIVE / VERIFIED)
- [x] **Multi-Provider Abstract Interface:**
  - Dukungan Google Gemini (`gemini-2.5-flash`, `gemini-1.5-pro`), Groq (`whisper-large-v3`, `llama-3.3-70b-versatile`), dan OpenAI API kompatibel.
  - Model switching transparan tanpa merusak logika bisnis.
- [x] **Keamanan Kredensial BYOK:**
  - Enkripsi kunci API pengguna menggunakan AES-256-GCM + SHA-256 salt sebelum disimpan ke disk (`storage/klipin_db.json`).
  - Kunci API tidak pernah diekspos di response REST API (hanya berupa masked `sk-****...`).
  - Opsi "Gunakan Sesi Ini Saja" (kunci tidak disimpan permanen di server).
- [x] **Token & Cost Optimization:**
  - Cache hasil transkripsi dan LLM berdasarkan SHA-256 payload dan fingerprint video.
  - Hanya mengirim transkrip berstempel waktu dan teks ringkas ke LLM, BUKAN file video biner utuh.
  - Strict token truncation dan context budgeting untuk mencegah pembengkakan biaya API.

---

### Milestone 7: Job Pipeline, Idempotency & Resiliency (Status: LIVE / VERIFIED)
- [x] **Persistent State Machine:**
  - `uploaded` → `queued` → `probing` → `transcribing` → `analyzing` → `ready_for_review` → `rendering` → `completed`.
  - Status terminasi: `failed`, `canceled`, `expired`.
- [x] **Concurrency & Idempotency Control:**
  - Job ID berbasis UUID v4 dengan idempotency lock untuk mencegah duplikasi eksekusi render.
  - Concurrency limiter (`KLIPIN_MAX_CONCURRENT_JOBS`) menjaga pemakaian CPU/GPU tidak melebihi kapasitas host.
  - Checkpoint state: Jika worker restart, job `rendering` atau `analyzing` ditandai resumable tanpa menghapus segmen klip yang telah selesai dirender sebelumnya.
- [x] **SSE & Polling Real-Time Feedback:**
  - Endpoint progress real-time berbasis state mesin nyata (bukan angka simulasi palsu).
  - Log audit tersimpan per proyek (`project.logs`) untuk kemudahan troubleshooting.

---

### Milestone 8: Automated Test Suite & Production Hardening (Status: VERIFIED)
- [x] **Unit & Integration Tests:**
  - Test suite TypeScript/Node terisolasi (`tests/isolated_storage.ts`) tanpa merusak data pengguna asli.
  - Pengujian Auto Split (coverage timeline 100%, 0 gap, 0 overlap).
  - Pengujian Ingest chunked upload dan validasi magic bytes.
  - Pengujian sanitasi berkas FFmpeg (penghapusan stream korup YouTube).
- [x] **End-to-End Browser Verification:**
  - Otomatisasi pengujian antarmuka dengan `playwright-cli`.
  - Verifikasi responsivitas mobile & desktop (Dashboard, New Project, Workspace, Processing, Export, Settings).
  - Audit Web Design Guidelines (kontras tombol, aksesibilitas screen reader, tap-target mobile 44px).
  - Pengujian pemutaran video langsung di browser engine (Chromium & Firefox).

---

## 3. Matriks Tugas & Prioritas Selanjutnya

| ID | Tugas / Fitur | Kategori | Prioritas | Dependensi | Target File |
|---|---|---|---|---|---|
| T-5.1 | Integrasi deteksi wajah (Face Tracking) modular | Layout / Reframing | P1 | MediaPipe / OpenCV | `backend_python/tracking.py` |
| T-5.2 | Kamera smoothing & Fallback Center Crop | Layout / Reframing | P1 | T-5.1 | `backend_python/ffmpeg_tools.py` |
| T-6.1 | Token usage estimator sebelum menjalankan LLM | Cost Control | P2 | API Provider | `src/components/AIContentAssistantModal.tsx` |
| T-8.1 | Docker Compose multi-service (App + Python Worker) | Deployment | P2 | Docker | `docker-compose.yml`, `Dockerfile` |
| T-8.2 | Automated Garbage Collection untuk berkas kedaluwarsa | Storage Lifecycle | P2 | Storage Manager | `server.ts` |

---

## 4. Kriteria Keberhasilan (Acceptance Criteria)

1. **Clean-Room Compliance:** Seluruh arsitektur, CSS/Tailwind, kode React, endpoint Express/Python, dan template subtitle dibangun 100% mandiri tanpa aset berhak cipta referensi.
2. **Reliable Video Output:** Semua video hasil render MP4 (H.264/AAC) dan WebM (VP8/Opus) dapat diunduh dan diputar langsung pada semua browser desktop dan mobile tanpa error format.
3. **True Backend Integration:** Tidak ada satupun tombol atau indikator progres yang menggunakan `setTimeout` simulasi; seluruh tahapan berasal dari event emitter dan worker aktual.
4. **Resumable Long-Form Processing:** Mampu mengolah video podcast/seminar berdurasi 1–3 jam secara stabil melalui windowed audio transcription dan segmented FFmpeg pipeline.
