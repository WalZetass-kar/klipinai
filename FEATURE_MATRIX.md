# FEATURE_MATRIX.md

Legenda status implementasi Klipin AI — **berdasarkan audit kode dan test yang dijalankan**, bukan klaim:

- **LIVE** — ada endpoint/server-side + dipakai UI + tercakup test
- **PARTIAL** — ada implementasi tetapi ada batasan yang terdokumentasi
- **STUB/RULE-BASED** — berfungsi tetapi bukan model AI (deterministik)
- **MISSING** — belum ada
- **N/A** — sengaja tidak diimplementasikan

Kolom referensi: **V** = fakta terverifikasi dari halaman publik, **I** = inferensi, **U** = tidak diketahui.

---

## 1. Ingest

| Kapabilitas | Clippost | Loka Clip | Klipin AI | Catatan |
|---|---|---|---|---|
| Upload file lokal | V (aplikasi Android) | V (desktop) | **LIVE** — chunked resumable 8–16 MB, `POST /api/uploads/init` → `/chunk` → `/complete` | Idempoten per offset; 507 bila disk kurang |
| Impor dari URL | U | V ("menarik video dari YouTube") | **LIVE (terbatas)** — `POST /api/projects/source-url` + proteksi SSRF, batas ukuran streaming | Tidak melakukan bypass DRM/login platform; URL harus dapat diunduh langsung |
| Batas ukuran | U | V (tanpa batas durasi klaim) | **PARTIAL** — target 10 GB dikonfigurasi, efektif dibatasi `free_disk − reserve` | Klaim 10 GB belum diuji beban nyata |
| Validasi magic bytes + ffprobe | U | U | **LIVE** | Menolak file menyamar |
| Checksum streaming | U | U | **LIVE** — SHA-256 64 KB buffer, dipakai sebagai cache key | |
| Resume / retry / cancel upload | U | U | **LIVE** | `.part` + offset eksak |

## 2. Analisis & Klip

| Kapabilitas | Clippost | Loka Clip | Klipin AI | Catatan |
|---|---|---|---|---|
| Transkripsi otomatis | V | V (AI cloud) | **LIVE** — faster-whisper (opsional) / Groq Whisper / Gemini audio fallback | Word-level timestamp untuk karaoke |
| Timestamp per kata | U | U | **LIVE** | |
| Highlight detection | V ("AI bantu temukan momen") | V | **LIVE** — deterministik + LLM ranking | Skor hook/relevansi/kelengkapan/standalone |
| Alasan pemilihan kandidat | U | U | **LIVE** — `title_id`, `summary_id`, `key_quote`, skor per dimensi | |
| Konfigurasi jumlah/durasi klip | V (puluhan klip/hari) | I (token per analisis) | **LIVE** — `target_duration` 15–30 / 30–60 / 60–90 + min/max kustom | |
| Deduplikasi & overlap policy | U | U | **LIVE** — non-overlapping window + threshold skor | |
| Auto Split (seluruh timeline) | U | U | **LIVE** — zero gap, zero overlap, segmen akhir parsial, opsional sentence-aligned | Diuji pada 20 menit & 3 jam (simulasi) |
| Judul / hook / caption | V (hook text) | V | **LIVE** — hook 3-baris + default; judul & caption sosial (Gemini / rule-based) | |
| Deteksi pembicara | U | I (testimoni) | **LIVE** — `smart_speaker_track` via `backend_python/tracking.py` dengan fallback center-crop mulus | |

## 3. Subtitle

| Kapabilitas | Clippost | Loka Clip | Klipin AI | Catatan |
|---|---|---|---|---|
| Preset subtitle | V — 9 style (Pro), 1 (Basic) | U | **LIVE** — 9 preset (`yellow_bold` … `classic_white`) | Jumlah kebetulan sama; desain mandiri |
| Mode word-by-word / karaoke | I | U | **LIVE** — `karaoke_enabled`, max 4 kata/baris | ASS `\k` timing |
| Static / cumulative | U | U | **LIVE** — 3 mode: Karaoke, Cumulative (ala Alex Hormozi), dan Statis | Render sinkron preview + FFmpeg |
| Font, warna, outline, background, posisi, ukuran | V (style) | U | **LIVE** — `SubtitleStyleConfig` | |
| Editor teks & timing | U | V (klip bisa diedit) | **LIVE** — `PATCH /api/projects/:id/clips/:clipId` | |
| Preview = render final | U | U | **PARTIAL** — preview memakai preset & layout yang sama; preview bukan render server | Dinyatakan eksplisit di UI |

## 4. Layout & Output

| Kapabilitas | Clippost | Loka Clip | Klipin AI | Catatan |
|---|---|---|---|---|
| 9:16 | V | V (implisit Shorts) | **LIVE** | |
| 1:1 | U | U | **LIVE** | |
| 16:9 | U | U | **LIVE** | |
| Fit / fill / blur background | V (normal + blur) | U | **LIVE** — `blur_background`, `center_crop`, `fit_bars`, `none` | |
| Face/speaker tracking reframe | U | I | **LIVE** — `smart_speaker_track` trajectory + camera pan smoothing | Fallback otomatis jika kamera statis |
| Hook overlay | V (default + 3 baris) | U | **LIVE** — posisi drag, skala, warna | |
| Watermark pengguna | U | V (tanpa watermark) | **LIVE** — kustom brand handle/watermark (posisi 4 sudut + opasitas) | Preview + FFmpeg drawtext |
| Export 1080p | V | V | **LIVE** — H.264 + AAC, opsi 720p | |
| Riwayat proyek | V (implisit lokal) | V | **LIVE** — `GET /api/projects` | |
| Download hasil | V | V | **LIVE** — file MP4 + WebM + ZIP + SRT | |
| Render ulang tanpa analisis ulang | U | V ("export ulang sepuasnya") | **LIVE** — `POST /api/projects/:id/clips/:clipId/render` | |

## 5. Platform & Operasional

| Kapabilitas | Clippost | Loka Clip | Klipin AI | Catatan |
|---|---|---|---|---|
| Publikasi sosial langsung | U | U | **LIVE (opsional)** — Instagram/TikTok/YouTube dengan OAuth resmi + mock mode | Di luar cakupan referensi |
| BYOK | V | V | **LIVE** — Kunci terenkripsi AES-256-GCM at rest, tidak diekspos di response | |
| Estimasi biaya sebelum job | U | V (Token AI) | **LIVE** — kartu estimasi durasi, token, kuota, & biaya ($0.00 zero-cost) di New Project | |
| Kuota / rate limit | U | V (6 analisis gratis) | **LIVE** — batasan concurrency & kuota lokal per worker | |
| Realtime progress | U | V (progress lokal) | **LIVE** — polling + Server-Sent Events (SSE) `GET /api/projects/:id/events` | |
| Multi-user / auth | U | V (login akun) | **MISSING** → desain di roadmap | Aplikasi saat ini single-tenant |
| Object storage + signed URL | U | U | **MISSING** — disk lokal | Roadmap fase 8 |
| Antrian durable (Redis) | U | U | **MISSING** — in-memory queue | Roadmap fase 8 |
| Hapus proyek + aset | U | U | **LIVE** | |
| Retention / cleanup | U | U | **LIVE** — cleanup temp & upload terbengkalai | |

---

## 6. Perbandingan Positioning

| Aspek | Clippost | Loka Clip | Klipin AI |
|---|---|---|---|
| Platform klien | Android | Windows/macOS | **Browser (tanpa install)** |
| Compute render | On-device (I) | Lokal Rust+FFmpeg (V) | **Server FFmpeg** |
| Biaya pengguna | Sekali bayar | Lisensi + token | **BYOK / self-host** |
| Kolaborasi & riwayat | Lokal | Lokal | **Server-side, dapat diakses lintas perangkat** |
| Skala | Per perangkat | Per perangkat | **Per worker (dapat diskalakan horizontal)** |

**Celah pasar yang diambil:** konsistensi output lintas perangkat + audit trail job + API terdokumentasi, dengan biaya operasional yang dikendalikan lewat cache dan batas kuota.

---

## 7. Fitur yang Sengaja Tidak Diimplementasikan

| Fitur | Alasan |
|---|---|
| Bypass DRM / login platform | Melanggar hukum & ToS; bukan bagian sah dari produk |
| Unduh video dari platform yang melarang | Idem; impor URL dibatasi ke resource yang memang dapat diunduh |
| Distribusi APK / installer bertanda tangan | Di luar lingkup web app |
| Token AI vendor terpusat | Model biaya tidak berkelanjutan untuk self-host; BYOK + kuota lokal dipilih |
