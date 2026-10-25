# REA_REPORT.md — Reverse Engineering Analysis

**Target referensi:** `https://clippost.id/` · `https://lokaclip.pro/`
**Tanggal observasi:** 2026-10-25
**Metode:** observasi publik (HTTP pasif, HTML, aset JS publik, FAQ, halaman harga). Tidak ada autentikasi, pembelian, bypass lisensi, atau akses endpoint privat.
**Batasan:** kedua produk adalah aplikasi **klien** (Android APK / desktop). Artefak klien tidak diunduh, tidak didekompilasi, dan tidak dianalisis pada fase ini. Semua klaim internal produk di bawah ini ditandai menurut tingkat keyakinannya.

---

## 1. Ringkasan Eksekutif

Kedua produk menyelesaikan masalah yang sama dengan dua strategi teknis yang berbeda secara fundamental:

| | Clippost | Loka Clip |
|---|---|---|
| Bentuk produk | Aplikasi Android (APK) | Aplikasi desktop Windows/macOS |
| Distribusi | Link APK via WhatsApp/email setelah bayar Lynk.id | Installer dari situs + kode lisensi |
| Letak komputasi | Tidak terverifikasi (klaim "AI menganalisis video") | Diklaim lokal: Rust + FFmpeg; AI di cloud |
| Monetisasi | Sekali bayar (Rp55.000 / Rp98.900) | Sekali bayar + bulanan; "Token AI" terpisah dari lisensi |
| Model AI | BYOK (API key milik pengguna) | Token AI dari vendor **atau** BYOK |
| Halaman web | Landing/marketing statis, bukan aplikasi web | Landing/marketing Next.js, bukan aplikasi web |

**Temuan kunci untuk proyek kita:** tidak ada satu pun target yang mengekspos aplikasi web ber-fitur. Keduanya adalah *client-side tool*. Karena itu, "meniru fitur" berarti meniru **kapabilitas produk**, bukan meniru arsitektur. Klipin AI justru dapat memposisikan diri sebagai **web/cloud-native clipper** — celah yang tidak diisi kedua referensi.

---

## 2. Fakta Terverifikasi (Observed)

### 2.1 clippost.id

| # | Fakta | Bukti |
|---|---|---|
| C-01 | Halaman adalah situs statis satu bundel JS: `/assets/index-CmIzm6I4.js` (340 KB) + `/assets/styles-BLoigxc0.css` | HTML source |
| C-02 | Di-host di Hostinger CDN: header `platform: hostinger`, `panel: hpanel`, `server: hcdn` | HTTP response headers |
| C-03 | Produk **Android only**; minimum Android 10+, RAM 4 GB | Bagian "Spesifikasi Minimum" |
| C-04 | Harga: Basic Rp55.000 (akses 2 bulan, 1 style subtitle), Pro Lifetime Rp98.900 (selamanya, 9 style subtitle) | Halaman harga |
| C-05 | Pembayaran via Lynk.id; APK dikirim via WhatsApp + email | Bagian "Setelah Pembayaran" |
| C-06 | Fitur yang diklaim: hook text default + 3 baris, subtitle otomatis, layout normal + background blur, export hingga 1080p, "puluhan klip per hari", proses cepat | Grid fitur + tabel perbandingan paket |
| C-07 | AI memakai **API key milik pengguna (BYOK)**; tersedia panduan memperoleh API key gratis di dalam aplikasi | Tabel paket, FAQ |
| C-08 | Tidak ada dokumentasi API publik, tidak ada endpoint unggah di web, tidak ada akun web | Crawl permukaan halaman |
| C-09 | Kalkulator ROI (views × CPM) berjalan murni di klien | Interaksi slider, tanpa request jaringan |

### 2.2 lokaclip.pro

| # | Fakta | Bukti |
|---|---|---|
| L-01 | Next.js App Router, prerender statis (`x-nextjs-prerender: 1,1`), di belakang Cloudflare (`server: cloudflare`, `x-opennext: 1`) | Response headers |
| L-02 | Bundle halaman: `/_next/static/chunks/app/page-*.js` (~72 KB) dengan konten i18n ID/EN di dalam payload | Source map chunk |
| L-03 | Produk **desktop**: Windows 10/11 dan macOS 12+ | FAQ |
| L-04 | Rendering klip diklaim **100% lokal** memakai **Rust + FFmpeg**; hemat RAM; video hasil tidak diunggah | FAQ (ID + EN) |
| L-05 | Analisis momen viral berjalan **di cloud**; butuh internet | FAQ |
| L-06 | Impor video dari YouTube memerlukan internet (klaim "menarik video dari YouTube") | FAQ |
| L-07 | Akun gratis: 6 analisis AI (1 analisis = 1 video); klip hasil bisa diedit & di-export ulang tanpa batas | FAQ |
| L-08 | Monetisasi ganda: lisensi (Lifetime / Bulanan 30 hari) **plus** "Token AI" terpisah; alternatif BYOK | FAQ harga |
| L-09 | Tidak ada watermark pada klip hasil | FAQ |
| L-10 | Aktivasi via **kode lisensi** yang dikirim lewat email, login akun sama di aplikasi desktop | FAQ |
| L-11 | Menyebut deteksi pembicara sebagai fitur yang dibahas penulis di kolom komentar (bukti lemah, hanya testimoni) | Teks testimoni di bundle |
| L-12 | Installer diklaim ditandatangani digital, namun Windows SmartScreen masih memperingatkan | FAQ |

---

## 3. Inferensi Teknis (Inferred — bukan fakta)

Ditandai jelas agar tidak menjadi asumsi arsitektural yang salah.

| # | Inferensi | Dasar | Keyakinan |
|---|---|---|---|
| I-01 | Clippost memproses video **on-device** (Android), memakai FFmpeg mobile atau MediaCodec, karena produk berjalan tanpa backend web dan memakai BYOK | Android-only + BYOK + tidak ada API web | Sedang |
| I-02 | "9 style subtitle" pada Clippost adalah preset statis yang di-burn ke video (bukan track subtitle terpisah), karena output target platform sosial | Pola umum aplikasi clipper mobile | Sedang |
| I-03 | Loka Clip memakai Rust untuk compositing/encoding (mis. bindings FFmpeg + filter graph) guna menghindari overhead Node/Electron | Klaim Rust + FFmpeg + "hemat RAM" | Sedang |
| I-04 | Analisis cloud Loka Clip menerima **transkrip/audio**, bukan video penuh, karena klaim privasi "video tidak diunggah" | FAQ privasi + model token | Sedang |
| I-05 | Model komersial "Token AI" mengindikasikan biaya LLM di-*pass-through* per analisis, dengan kuota per akun | Harga terpisah dari lisensi | Tinggi |
| I-06 | Deteksi pembicara Loka Clip berbasis diarization atau face tracking, tidak dapat dipastikan | Hanya testimoni pengguna | Rendah |
| I-07 | Keduanya membatasi durasi klip mendekati 60–90 detik karena algoritma platform Shorts/Reels/TikTok | Standar platform | Sedang |

---

## 4. Yang Tidak Diketahui (Unknown — jangan dikarang)

1. Model AI/LLM apa yang dipakai untuk highlight ranking di kedua produk.
2. Apakah Clippost benar-benar on-device atau memakai server tersembunyi (tidak ada bukti salah satu arah).
3. Skema database, format job, dan struktur internal job queue kedua produk.
4. Apakah Loka Clip melakukan diarization nyata atau hanya face tracking.
5. Algoritma scoring kandidat klip, ambang batas, dan kebijakan overlap.
6. Format lisensi/kode aktivasi dan mekanisme anti-tamper.
7. Kebijakan retensi file di sisi klien.
8. Apakah ada API privat untuk integrasi (tidak terlihat dari permukaan publik).

**Aturan proyek:** semua poin di atas **tidak boleh** diisi dengan asumsi lalu dipresentasikan sebagai hasil reverse engineering. Implementasi kita memilih desain sendiri dan mendokumentasikannya sebagai keputusan, bukan sebagai "temuan".

---

## 5. Konsekuensi Desain untuk Klipin AI

| Temuan | Keputusan desain kita |
|---|---|
| Kedua referensi adalah aplikasi klien, bukan web app | Klipin AI mengambil posisi **web/cloud-native**: tanpa install, lintas OS, output konsisten |
| BYOK adalah norma pasar di segmen ini | BYOK wajib didukung, tetapi **terenkripsi at-rest** dan **tidak pernah** dikembalikan ke browser |
| "Token AI" vendor menimbulkan biaya variabel | Kita sediakan kontrol biaya eksplisit: estimasi sebelum job, batas per job, cache transkrip |
| Loka Clip menjual privasi lokal | Kita jual transparansi: metadata job, log error aman, dan endpoint hapus aset |
| Clippost menjual kesederhanaan 3 langkah | Alur kita: unggah → proses → review → export, dengan state machine eksplisit |
| Keduanya tanpa API publik | Kita dokumentasikan kontrak API sendiri (lihat `API_CONTRACTS.md`) |

---

## 6. Kepatuhan & Clean-Room

- Tidak ada kode, aset, font, ikon, string merek, atau endpoint privat yang disalin.
- Seluruh implementasi ditulis dari nol berdasarkan spesifikasi fungsional dan dokumentasi resmi dependensi.
- Nama merek referensi hanya muncul di dokumen analisis, tidak di UI produk.
- Semua dependensi runtime memakai lisensi permisif (MIT/BSD/Apache/LGPL untuk FFmpeg build) — lihat `SECURITY_AND_COST_PLAN.md` §Lisensi.

---

## 7. Status Audit Repositori (kondisi nyata sebelum perubahan)

Dijalankan pada commit `f59988e` + working tree:

| Komponen | Kondisi terukur |
|---|---|
| Frontend | React 19 + Vite 8 + Tailwind 4, 20 file di `src/`, router internal (bukan Next.js) |
| Server utama | `server.ts`, 4.694 baris Express; melayani API + static build |
| Servis Python | `backend_python/` FastAPI, 924 baris `main.py`, dipanggil server via subprocess `python3 -c` untuk analyzer/ffmpeg/transcription |
| Database | JSON tunggal `storage/klipin_db.json` (bukan PostgreSQL) |
| Queue | In-memory `jobQueue` + `Set` (bukan Redis) |
| Storage | Disk lokal (bukan S3) |
| Auth | **Tidak ada** — aplikasi single-tenant |
| Realtime | Polling HTTP 1.200 ms (bukan SSE/WS) |
| Rate limit / kuota | **Tidak ada** |
| Kunci API | Disimpan **plaintext** di JSON dan dikembalikan utuh oleh `GET /api/settings` |
| Test | `pytest`: 20 lulus. E2E TS: 11 grup lulus. `tsc --noEmit`: bersih |

Kesimpulan audit: **vertical slice berfungsi**, tetapi lapisan produksi (auth, durable queue, object storage, kuota, realtime) belum ada. Roadmap di `IMPLEMENTATION_ROADMAP.md` disusun dari gap ini, bukan dari daftar fitur referensi.
