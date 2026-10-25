# Klipin AI — Professional Long-Form Indonesian Video Splitter & Clipper (1–3+ Hours / Up to 10 GB)

Klipin AI adalah aplikasi produksi video berbahasa Indonesia yang mendukung pemrosesan **video berdurasi panjang (`1–3+ jam`)** dan **berkas video berukuran besar (target terkonfigurasi hingga `10 GB`, disesuaikan secara dinamis dengan kapasitas disk server)** tanpa memuat seluruh berkas ke dalam memori browser maupun RAM server.

Aplikasi menyediakan dua mode pemotongan video (*Video Splitting Modes*):
1. **Mode 1: Auto Split — Preserve the Entire Video (`splitMode: 'auto_split'`)**: Membagi seluruh video sumber dari detik `0.0` hingga akhir secara kronologis tanpa celah (*zero gaps*) dan tanpa tumpang tindih (*zero overlaps*), mendukung video berdurasi **20 menit hingga 3+ jam**, durasi segmen preset (`15d`, `30d`, `60d`, `90d`, `2 menit`, `5 menit`, atau **kustom**), penyelarasan batas kalimat opsional (`alignToSentences`), pelestarian resolusi video & audio asli tanpa crop/subtitle secara default (`preserveOriginalFormat: true`), pembuatan `manifest.json`, serta proses render FFmpeg yang *resumable* dengan retry per segmen individual.
2. **Mode 2: AI Highlight — Select Interesting Moments (`splitMode: 'ai_highlight'`)**: Menggunakan pipeline transkripsi Bahasa Indonesia bersegmen (`600 detik` / 10 menit per jendela audio dengan `faster-whisper` / Gemini Audio fallback dan cache SHA-256) sehingga video `1–3+ jam` dapat ditranskripsi tanpa menghabiskan RAM, lengkap dengan pemetaan timestamp akurat kembali ke timeline video asli.

---

## Arsitektur Unggahan Berkas Besar & Batasan Infrastruktur Deployment

Menaikkan konstanta di sisi frontend saja **tidak** cukup untuk mendukung unggahan multi-gigabyte. Klipin AI mengatasi setiap batasan infrastruktur secara menyeluruh:

| Lapisan Infrastruktur | Batasan Umum | Implementasi & Mitigasi di Klipin AI |
| :--- | :--- | :--- |
| **Memori Browser (Frontend RAM)** | Memanggil `file.arrayBuffer()` pada berkas `>500 MB` menyebabkan tab browser crash (`Out of Memory`) atau `NotReadableError`. | Browser hanya membaca `64 byte` pertama saat pemilihan berkas, lalu memotong (*slice*) hanya bagian aktif (`8 MB` atau `16 MB`) tepat sebelum dikirim melalui jaringan. |
| **Reverse Proxy / Cloud Run HTTP/1.1 Limit** | Google Cloud Run (HTTP/1.1) membatasi ukuran body per request sebesar `32 MB`, sedangkan Nginx default membatasi `1 MB`–`50 MB` (`413 Payload Too Large`). | Mengimplementasikan **Resumable Chunked Upload** berukuran `8 MB`–`16 MB` per request (`POST /api/uploads/init`, `POST /api/projects/upload-chunk`, `POST /api/projects/upload-complete`), sehingga berkas `10 GB` dikirim melalui potongan kecil yang aman melewati proxy apa pun. |
| **Penulisan Disk & Idempotensi Retry** | Koneksi terputus di tengah unggahan besar atau pengiriman ulang chunk yang sama dapat merusak berkas gabungan. | Setiap chunk ditulis langsung ke berkas `<uploadId>.part` di disk pada *byte offset* eksak (`chunkIndex * chunkSizeBytes` via `fs.writeSync` / `pf.seek`). Pengiriman chunk duplikat bersifat **100% idempoten**. |
| **Kapasitas Disk & Validasi `507`** | Klaim batas `10 GB` tidak valid jika disk server penuh. | Endpoint `GET /api/storage/status` dan `/api/uploads/init` memeriksa ruang disk bebas secara real-time (`fs.statfsSync` / `shutil.disk_usage`) dikurangi cadangan aman `1 GB` (`KLIPIN_MIN_FREE_DISK_BYTES`), dan mengembalikan HTTP `507 Insufficient Storage` jika ruang tidak mencukupi. |
| **RAM Server & Checksum SHA-256** | Membaca berkas `10 GB` ke buffer Node.js/Python untuk menghitung SHA-256 akan memicu `OOM Killer`. | Checksum SHA-256 dihitung secara *streaming* menggunakan buffer `64 KB`, dan audio video panjang diekstrak secara bertahap per jendela `600 detik` (`ffmpeg -ss <offset> -t 600`). |
| **Konkurensi Worker & Pemulihan Restart** | Menjalankan banyak job FFmpeg/`faster-whisper` secara bersamaan dapat membebani CPU/RAM. | Dilengkapi antrean worker terbatasi (`KLIPIN_MAX_CONCURRENT_JOBS=2`), pemulihan otomatis saat server restart (`recoverInterruptedProjectsOnStartup`), dan pembersihan otomatis berkas `.part` yang ditinggalkan (`cleanupAbandonedUploads`). |

> **Catatan Reverse Proxy Eksternal (Nginx / Cloudflare)**:
> - Jika menempatkan Nginx di depan server, pastikan `client_max_body_size 32M;` (cukup untuk menerima chunk `8–16 MB`) dan `proxy_read_timeout 300s;`.
> - Untuk deployment multi-instance (serverless stateless), arahkan `KLIPIN_STORAGE_DIR` ke penyimpanan bersama (Network File System / Persistent Volume) atau gunakan *Direct-to-Object-Storage Multipart Upload* (S3/GCS).

---

## Endpoint API Utama (`server.ts` & `backend_python/main.py`)

| Metode | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/api/storage/status` | Mengambil batas unggahan aktif (`effectiveMaxUploadGb`), ruang disk bebas (`freeDiskGb`), dan rincian pemakaian disk |
| `POST` | `/api/uploads/init` | Menginisialisasi atau melanjutkan sesi unggahan *resumable* serta memvalidasi kapasitas disk (`413` / `507`) |
| `GET` | `/api/uploads/:uploadId/status` | Memeriksa daftar `completedChunks` dan `missingChunks` untuk melanjutkan unggahan yang terputus |
| `POST` | `/api/projects/upload-chunk` | Mengunggah potongan berkas `8–16 MB` pada *byte offset* eksak secara idempoten |
| `POST` | `/api/projects/upload-complete` | Memvalidasi kelengkapan seluruh chunk, *magic bytes*, `ffprobe`, SHA-256 streaming, dan memulai job |
| `DELETE` | `/api/uploads/:uploadId` | Membatalkan unggahan yang sedang berjalan dan menghapus berkas `.part` dari disk |
| `DELETE` | `/api/projects/:id/source-video` | Menghapus berkas video sumber berukuran besar dari disk setelah selesai diproses (klip MP4 tetap aman) |
| `DELETE` | `/api/projects/:id/clips/:clipId/file` | Menghapus berkas MP4 klip individual dari disk server |
| `POST` | `/api/auto-split/plan` | Menghitung estimasi segmen & preview manifest Auto Split (termasuk video `1–3+ jam`) |
| `POST` | `/api/projects/:id/segments/:clipId/retry` | Mengulang render segmen individual yang gagal tanpa mengulang segmen yang sudah selesai |
| `POST` | `/api/projects/:id/export-zip` | Mengemas seluruh MP4, `manifest.json`, `.SRT`, dan ringkasan caption ke dalam satu arsip `.ZIP` |

---

## Menjalankan Pengujian (Automated Test Suites)

1. **Unit & Pipeline Test Python (`pytest`)**:
   ```bash
   PYTHONPATH=/root/.local/lib/python3.10/site-packages:. /root/.local/bin/pytest backend_python/test_pipeline.py -v
   ```
2. **End-to-End API, Resumable Upload, Long-Form 3-Hour Split & FFmpeg Integration Test (`tsx`)**:
   ```bash
   npx tsx tests/integration.test.ts
   ```
3. **AI Social Publishing Studio Test Suite (`tsx`)**:
   ```bash
   npx tsx tests/social_publishing.test.ts
   ```
4. **Pemeriksaan Tipe TypeScript & Build Produksi**:
   ```bash
   npm run lint
   npm run build
   ```

---

## AI Social Publishing Studio (Instagram Reels, TikTok & YouTube Shorts)

Klipin AI dilengkapi Studio Publikasi Sosial terintegrasi:

- **AI Content Assistant**: Menganalisis transkrip klip untuk menghasilkan:
  - 3 variasi judul Bahasa Indonesia yang menarik.
  - Caption spesifik platform untuk Instagram Reels, TikTok, dan YouTube Shorts.
  - Tagar berbasis konten aktual video (100% fakta berakar pada transkrip tanpa halusinasi).
  - Deskripsi panjang YouTube dan tag kata kunci SEO.
  - Call to Action (CTA) dan rekomendasi teks cover beserta timestamp detik cover.
  - 4 gaya penulisan persona (*Casual/Santai*, *Edukatif*, *Profesional*, *Engaging/Viral*).
- **Official Platform Integrations**:
  - **Instagram Graph API**: Publikasi Instagram Reels (rasio 9:16, maks 90s untuk rekomendasi optimal, hingga 15 menit dengan peringatan, batas caption 2.200 karakter, maksimal 30 tagar).
  - **TikTok Content Posting API v2**: Publikasi TikTok langsung/Creator Inbox (rasio 9:16 atau 1:1, maks 600 detik / 10 menit, judul maks 2.200 karakter).
  - **YouTube Data API v3**: Publikasi YouTube Shorts vertikal (rasio 9:16 atau 1:1, judul maks 100 karakter, deskripsi maks 5.000 karakter, auto-tag `#Shorts`).
- **Keamanan & Standar Resmi**:
  - Seluruh token OAuth disimpan di sisi server dan dienkripsi saat diam (*encrypted at rest*) menggunakan **AES-256-GCM**. Token tidak pernah terekspos ke kode browser.
  - URL pengiriman video menggunakan token HMAC bertanda tangan waktu singkat (`/api/media/publish-delivery/:token`) sehingga video sumber privat tidak terekspos ke publik.
  - Mekanisme idempotensi (`idempotencyKey`) untuk mencegah postingan ganda akibat network retry.
  - Mode pengujian lokal (`KLIPIN_MOCK_PUBLISHING=true`) memungkinkan eksekusi end-to-end tanpa memerlukan kredensial developer aktif.

---

## Studio Detail Video & AI Engine Mandiri (Clippost-Inspired Clean Room)

Klipin AI mengadopsi antarmuka visual mobile-first yang terinspirasi oleh studi mendalam terhadap Clippost tanpa menyalin aset kepemilikan:

1. **Kanvas Preview Vertikal Interaktif 9:16**:
   - Tarik & geser posisi hook text secara bebas pada layar pratinjau ponsel.
   - Pilihan gaya hook: **Default** dan **3-Baris Berwarna** (dengan custom picker & 4 preset warna).
   - Stepper penyesuaian skala font (70% - 130%).
   - Toggle **Latar Belakang Blur** (Reframing 9:16 dari video horizontal) serta preset subtitle karaoke dinamis.
2. **Pipeline Pemrosesan Real-time 3-Tahap**:
   - `1. Baca Audio & Ekstraksi Suara`
   - `2. Deteksi Momen & Transkripsi Subtitle`
   - `3. Potong Klip & Ekspor MP4`
   - Running time clock, dynamic ETA, tombol "Hentikan Proses" (*graceful abort*), dan log teknis transparan.
3. **Groq Cloud Whisper & LLaMA 3.3 70B (BYOK — Bring Your Own Key)**:
   - Transkripsi super cepat via Groq Cloud Whisper-large-v3 (~300x real-time) menghasilkan word-level timestamp untuk subtitle karaoke.
   - Analisis momen otomatis menggunakan LLaMA 3.3 70B Versatile.
   - Kunci API dapat dimasukkan langsung di GUI Halaman Pengaturan atau via environment variable `GROQ_API_KEY`.
4. **Progressive Web App (PWA Mobile-Installable)**:
   - Terpasang sebagai aplikasi standalone di Android, iOS, Windows, dan macOS.
   - Offline-capable app shell caching via `sw.js` dan Web App Manifest.
   - Banner pemasangan otomatis yang tidak mengganggu.

---

## Deployment Menggunakan Docker & Docker Compose

Jalankan seluruh ekosistem Klipin AI (Node.js 22, Python 3.11, FFmpeg 6+ libass, fonts, dan storage) dengan satu perintah:

```bash
# 1. Atur kunci API (opsional) di .env
cp .env.example .env

# 2. Build dan jalankan container
docker compose up -d --build

# 3. Buka di browser
# http://localhost:3000
```


