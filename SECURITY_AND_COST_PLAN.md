# SECURITY_AND_COST_PLAN.md

---

# BAGIAN A — SECURITY

## A1. Model Ancaman

**Aset yang dilindungi**
1. Video sumber pengguna (dapat berisi materi belum rilis/pribadi).
2. Hasil render klip.
3. API key provider AI (BYOK) — biaya langsung bila bocor.
4. Token OAuth platform sosial — akses posting atas nama pengguna.
5. Integritas sistem: CPU/disk worker, jaringan internal.

**Aktor**
| Aktor | Kemampuan | Sasaran |
|---|---|---|
| Pengguna anonim | Akses tanpa akun, unggah file | Eksploitasi parser, pengurasan disk/CPU |
| Pengguna terautentikasi nakal | Memiliki akun sah | Akses proyek pengguna lain, eskalasi kuota |
| Penyerang via URL | Mengontrol URL yang diimpor | SSRF ke metadata cloud / layanan internal |
| Penyerang via file | Mengontrol isi berkas | Path traversal, RCE lewat FFmpeg, zip bomb |
| Penyusup penyedia | Akses infrastruktur | Pencurian aset |

**Trust boundary**
```
Browser (untrusted) ──HTTP──► API (trusted) ──spawn──► FFmpeg/Python (semi-trusted)
                                   │
                                   ├──► Object storage (private)
                                   └──► Provider AI (trusted, keluar)
```
Aturan: **tidak ada** nilai dari browser yang dipercaya sebagai path, perintah shell, atau URL.

## A2. Temuan Audit (kondisi sebelum perubahan)

| ID | Temuan | Severity | Bukti | Status |
|---|---|---|---|---|
| F-01 | API key provider disimpan **plaintext** di `storage/klipin_db.json` | **CRITICAL** | `handleUpdateSettings` menulis `db.settings` apa adanya | Diperbaiki batch 1 |
| F-02 | `GET /api/settings` mengembalikan key mentah ke browser | **CRITICAL** | `res.json(db.settings)` | Diperbaiki batch 1 |
| F-03 | Tidak ada autentikasi; semua pengguna melihat semua proyek | **HIGH** | Tidak ada middleware auth | Roadmap fase 8 (dokumentasi arsitektur disiapkan) |
| F-04 | Tidak ada rate limit / kuota; unggah tak terbatas | **HIGH** | Tidak ada middleware | Diperbaiki batch 1 (per-IP + kuota job) |
| F-05 | Key diteruskan ke subprocess lewat `env` — terbaca di `/proc/<pid>/environ` oleh proses milik user yang sama | **MEDIUM** | `runPython` env block | Diterima untuk single-user; roadmap: secret injection via fd/stdin |
| F-06 | `PYTHONPATH` di-hardcode ke `/root/.local/...` | **LOW** | `runPython` | Roadmap: pakai venv proyek |
| F-07 | Header keamanan HTTP tidak diset (CSP, X-Content-Type-Options, dst.) | **MEDIUM** | Respons tidak memuat header tsb. | Diperbaiki batch 1 |
| F-08 | `pythonBackendUrl` dapat diubah dari UI → potensi SSRF ke host internal bila server memanggilnya | **MEDIUM** | `fetch(db.settings.pythonBackendUrl + '/health')` | Diperbaiki batch 1 (validasi loopback/host allowlist) |
| F-09 | Tidak ada sanitasi log: pesan error FFmpeg mentah dapat memuat path internal | **LOW** | `errorMessage` | Diperbaiki sebagian (sanitasi path) |
| F-10 | `GET /api/clips/download/:filename` hanya memakai `path.basename` | **LOW** | `server.ts:4028` | Mitigasi cukup, ditambah cek prefix direktori |

## A3. Kontrol yang Sudah Ada (terverifikasi lewat test)

| Kontrol | Implementasi | Bukti |
|---|---|---|
| SSRF: skema | Hanya `http:`/`https:`; kredensial tertanam ditolak | `validateSafeRemoteUrl` |
| SSRF: IP | Tolak loopback, RFC1918, link-local (termasuk `169.254.169.254`), `.local`, `.internal`, `metadata.google.internal` | Test grup 1 |
| SSRF: DNS | Resolusi semua record A/AAAA; tolak bila **ada** yang privat | Test grup 1 |
| SSRF: redirect | `fetchWithSafeRedirects` memvalidasi setiap hop | Test grup 4 |
| SSRF: ukuran | Batas `KLIPIN_MAX_REMOTE_URL_BYTES` (default 2 GB) saat streaming | Kode |
| Magic bytes | Tolak berkas non-video yang menyamar `.mp4` | Test grup 3 |
| Validasi media | `ffprobe` wajib berhasil sebelum job dibuat | Test grup 5 |
| Path traversal | `path.basename` + direktori tetap | Kode |
| Command injection | Semua pemanggilan memakai `spawn(cmd, args[])` — **tanpa** shell | Kode |
| Batas waktu proses | `timeoutMs` per proses, `SIGKILL` saat lewat | `runPython`/`runFfmpeg` |
| Pembatalan | `cancelledProjects` + kill seluruh child proses proyek | `activeProcesses` |
| Token sosial | AES-256-GCM at-rest; tidak pernah dikirim ke klien | `socialProviders.ts` |
| Signed delivery | HMAC + kedaluwarsa untuk URL pengiriman video | `generateMediaDeliveryToken` |
| Disk guard | `507` bila ruang tidak cukup | Test grup 8 |

## A4. Desain BYOK (target, batch 1)

```
User ──PUT /api/settings {groqApiKey}──► API
                                          │ encryptSecret() AES-256-GCM
                                          ▼
                                   db.settings.groqApiKeyEnc = "iv:tag:cipher"
                                          │
                     resolveKey(): stored(decrypt) → env → null
                                          │
                                          ▼
                                 subprocess env (per-job, tidak persisten)
User ◄── {hasGroqKey:true, groqKeyMasked:"gsk_…a91f"} ── API
```
Aturan keras:
1. Key mentah **tidak pernah** keluar dari proses server (tidak ke response, log, error, atau nama berkas).
2. Key hanya di-*dekripsi* pada saat dibutuhkan, disimpan di variabel lokal, tidak di `process.env` global bila memungkinkan.
3. Kunci master dari `KLIPIN_ENCRYPTION_KEY` (32 byte) atau berkas `storage/secret.key` dengan mode `0600`.
4. Rotasi: mengubah master key harus mendekripsi-lalu-enkripsi ulang; disediakan skrip migrasi.
5. Opsi "jangan simpan key": key hanya berada di memori proses selama job berjalan (`ephemeral: true`).

## A5. Rate Limit & Kuota (target, batch 1)

| Kategori endpoint | Batas default | Kunci |
|---|---|---|
| `POST /api/uploads/init` | 10 / 15 menit | IP |
| `POST /api/projects/upload-chunk` | 240 / menit | sesi upload |
| `POST /api/projects/source-url` | 5 / 15 menit | IP |
| `POST /api/projects/:id/retry` | 10 / jam | proyek |
| Job (analisis + render) | 10 / hari | pengguna/IP |
| AI call (LLM/STT) | 30 / jam + batas token | pengguna |

Tambahan:
- **Concurrency**: maksimum 2 job berat bersamaan (semaphore), mengikuti kapasitas CPU.
- **Disk**: tolak unggah bila `free < size + 1 GB`.
- **Batas biaya per job**: estimasi `tokens × harga`; jika melebihi `KLIPIN_MAX_COST_PER_JOB_USD`, job ditolak dengan pesan jelas.
- **Backoff**: 429 menyertakan `Retry-After`; retry klien eksponensial.

## A6. Sandbox FFmpeg

| Risiko | Kontrol |
|---|---|
| FFmpeg membaca file arbitrer | Argumen selalu dibangun dari nilai tervalidasi; path absolut di dalam direktori kerja proyek |
| FFmpeg menulis ke luar | `-y` hanya ke path hasil yang sudah dihitung; direktori temp unik per job |
| CPU/mem habis | `nice`/`prlimit` (CPU detik, RSS), timeout per proses, satu proses berat per worker slot |
| Parser rentan (container aneh) | Gunakan build FFmpeg terbaru, patch rutin; tolak codec tidak dikenal |
| Berkas hasil sangat besar | Batas ukuran output + verifikasi bitrate/durasi setelah render |

**Target:** jalankan FFmpeg di container terpisah dengan volume baca-saja untuk sumber dan volume tulis khusus hasil, tanpa akses jaringan.

## A7. Header & Transport (batch 1)

```
Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:;
  media-src 'self' blob:; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
Strict-Transport-Security: max-age=31536000; includeSubDomains   (hanya saat HTTPS)
```
Catatan: `unsafe-inline` pada style dibutuhkan Tailwind runtime saat ini; dapat dihapus setelah audit build produksi.

## A8. Retensi & Penghapusan

| Data | Retensi default | Mekanisme |
|---|---|---|
| Video sumber | 7 hari setelah job selesai **atau** dihapus manual | `DELETE /api/projects/:id/source-video`, cleanup job |
| Klip hasil | 30 hari | Cleanup + `expired` |
| `.part` upload terbengkalai | 60–120 menit | `cleanupAbandonedUploads` |
| Cache transkrip | 30 hari | Berkas cache, dapat dihapus dari UI |
| Entri DB | Sampai proyek dihapus | Hard delete + hapus aset |
| Usage events | 90 hari | Agregasi ke harian |

**Hak penghapusan**: `DELETE /api/projects/:id` menghapus DB + semua berkas terkait dalam satu transaksi (file dulu, baru DB, atau tandai `deleting` lalu bersihkan).

---

# BAGIAN B — RENCANA BIAYA

> Semua angka adalah **estimasi perencanaan**, bukan tagihan. Harga provider dan compute harus diverifikasi ulang sebelum dipakai untuk penetapan harga.

## B1. Komponen Biaya

| Komponen | Pemicu | Skala |
|---|---|---|
| Compute API | request, SSE, CRUD | rendah |
| Compute worker | durasi video × rasio encode | **dominan** |
| STT (Whisper) | menit audio | sedang (≈ durasi video) |
| LLM (ranking/metadata) | token teks transkrip | rendah–sedang |
| Storage | GB-bulan video sumber + hasil | sedang |
| Egress | unduhan hasil | sedang |

## B2. Estimasi Komputasi

Asumsi: x264 `veryfast`, 1080p→1080p, 2 vCPU; rasio ≈ **2–3× realtime** untuk satu klip dengan burn-in subtitle; ≈ **5–10× realtime** untuk 9:16 blur-background (dua kali decode + scale + blur).

| Skenario | Durasi sumber | Klip | Encode (menit CPU) 2 vCPU | vCPU-jam |
|---|---|---|---|---|
| Demo | 10 m | 3 × 45 s | 45 × 3 / 2 ≈ 1.1 | ≈ 0.04 |
| Podcast pendek | 60 m | 10 × 60 s | 10 × (60 s × 2.5) ≈ 25 | ≈ 0.8 |
| Podcast panjang | 180 m | 20 × 60 s | 20 × 150 s ≈ 50 | ≈ 1.7 |
| Auto Split | 180 m | 36 × 5 m | 180 m × 2.5 = 450 m | ≈ 15 |

Kesimpulan perencanaan:
- **AI Highlight jauh lebih murah** daripada Auto Split penuh (hanya segmen terpilih yang di-encode).
- Transkripsi jangan diulang: cache SHA-256 menghemat hampir seluruh biaya STT pada re-render.
- Blur background menaikkan biaya encode ±1.5–2× vs `center_crop`.

## B3. Estimasi STT & LLM

| Item | Basis | Catatan |
|---|---|---|
| STT cloud | per menit audio | 1 jam video = 60 menit audio; harga per menit bervariasi per provider |
| STT lokal | biaya compute saja | faster-whisper `tiny`/`base` cukup untuk segmentasi; `small`+ untuk kualitas subtitle |
| LLM ranking | ~50–150 token input per kandidat, 50–100 output | Transkrip 3 jam ≈ 30–40 ribu kata → **jangan** dikirim utuh; kirim per jendela + ringkasan |

**Kebijakan teknis:** LLM hanya menerima teks transkrip terpangkas (mis. 6.000–12.000 karakter per permintaan) + metadata; video tidak pernah dikirim ke model teks.

## B4. Kontrol Biaya yang Diimplementasikan / Direncanakan

| Kontrol | Status |
|---|---|
| Cache transkrip per `sha256(audio)` + versi konfigurasi | **LIVE** |
| Cache hasil analisis (kandidat) per hash transkrip + parameter | Rencana |
| Batas `max_tokens` per permintaan LLM | **LIVE** (parameter provider) |
| Batas kandidat per job | **LIVE** |
| Re-render tanpa analisis ulang | **LIVE** |
| Kuota job harian | Batch 1 |
| Estimasi biaya pra-job | Rencana |
| Peringatan bila estimasi > ambang | Rencana |
| `usage_events` append-only | Batch 1 (akuntansi lokal) |

## B5. Strategi Biaya Rendah untuk Deployment Kecil

1. **Default `center_crop`**, blur hanya bila diminta (blur ±1.5–2× lebih mahal).
2. **Transkripsi lokal** (`faster-whisper base`) untuk instance dengan CPU idle; cloud hanya bila butuh kecepatan.
3. **Klip `540p`/`720p` untuk review**, render final 1080p hanya pada klip yang dipilih.
4. **Auto Split**: render on-demand per segmen, bukan seluruh timeline sekaligus.
5. **Hapus sumber otomatis** setelah transkripsi + render selesai (klip tetap).
6. **Worker scale-to-zero** pada jam sepi (queue di Redis/SQS).
7. **Object storage lifecycle**: transisi ke kelas dingin setelah 7 hari.

## B6. Lisensi Dependensi

| Komponen | Lisensi | Catatan |
|---|---|---|
| React, Vite, Express, FastAPI, Pydantic | MIT / BSD / Apache-2.0 | Aman komersial |
| FFmpeg | LGPL-2.1+ (build default) / GPL bila `--enable-gpl` | **Wajib** memakai build LGPL bila produk didistribusikan tertutup; hindari filter GPL |
| faster-whisper | MIT | Model Whisper: MIT |
| Whisper model weights | MIT | |
| Font (Plus Jakarta Sans, dsb.) | OFL | Boleh dibundel dengan atribusi |
| libass | ISC | Aman |

**Kewajiban:** sertakan NOTICE/atribusi untuk FFmpeg dan font; verifikasi flag build FFmpeg di image Docker (`ffmpeg -version` menampilkan `--enable-gpl` atau tidak).
