# USER_FLOWS.md

Alur di bawah ini adalah **alur yang benar-benar ada di kode saat ini** (`src/App.tsx`, `src/pages/*`, `server.ts`), bukan rencana. Setiap langkah menyebut route/endpoint nyata. Perbedaan dengan rencana target ditandai `→ target`.

---

## 0. Peta Navigasi

```
dashboard ──► new-project ──► processing ──► workspace ──► export ──► publishing
    │                              ▲             │
    └──────────── settings ◄───────┴── retry ────┘
```

Route didefinisikan di `PageRoute` (`src/types/index.ts`). Navigasi dijaga `useNavigationGuard` (mencegah keluar saat upload aktif).

---

## 1. Flow A — Unggah file lokal (happy path, LIVE)

| # | Aktor | Langkah | Bukti implementasi |
|---|---|---|---|
| A1 | User | Buka **Dashboard**, klik "Proyek Baru" | `DashboardPage` → `navigate('new-project')` |
| A2 | User | Pilih berkas video; mode `ai_highlight` atau `auto_split` | `NewProjectPage` |
| A3 | Client | Baca 64 byte pertama untuk validasi cepat, hitung `totalChunks` | `api.uploadVideoProject` |
| A4 | Client | `POST /api/uploads/init` → `uploadId`, `chunkSizeBytes`, `effectiveMaxUploadBytes` | `server.ts:2723` |
| A5 | Client | Loop `POST /api/projects/upload-chunk` per 8 MB, offset eksak, progress nyata | `server.ts:3001` |
| A6 | Client | `POST /api/projects/upload-complete` | `server.ts:3131` |
| A7 | Server | Validasi kelengkapan chunk → magic bytes → `ffprobe` → SHA-256 streaming → buat `Project` status `queued` → masuk antrean | `server.ts:3131` |
| A8 | Client | Navigasi ke **Processing**; polling `GET /api/projects` tiap 1.200 ms selama status aktif | `App.tsx:174` |
| A9 | Server | Worker: `transcribing` → `analyzing` → `rendering` → `completed`; `progress` dari backend | `server.ts` pipeline |
| A10 | User | **Workspace**: review klip, edit judul/boundary/subtitle/layout, render ulang per klip | `WorkspacePage`, `PATCH /api/projects/:id/clips/:clipId` |
| A11 | User | **Export**: unduh MP4 per klip atau ZIP + `manifest.json` + `.SRT` | `ExportPage`, `POST /api/projects/:id/export-zip` |
| A12 | User | (Opsional) **Publishing**: generate caption, jadwalkan/publikasikan | `PublishingPage`, `/api/social/*` |

**Kegagalan & pemulihan pada Flow A**

| Kondisi | Perilaku saat ini |
|---|---|
| Upload terputus | Client memanggil `GET /api/uploads/:id/status`, melanjutkan dari `missingChunks[0]` |
| Chunk terkirim ganda | Idempoten (ditulis pada offset yang sama) |
| Disk kurang | `507` sebelum chunk pertama |
| Browser kehilangan izin baca file | Pesan `NotReadableError` yang dapat ditindaklanjuti, minta pilih ulang berkas |
| Job gagal | Status `failed` + tombol retry; segmen yang sudah selesai tidak diulang |
| Server restart saat job berjalan | `recoverInterruptedProjectsOnStartup()` mengembalikan job ke antrean |

---

## 2. Flow B — Impor dari URL (LIVE, terbatas)

1. User menempel URL pada **New Project** → `POST /api/projects/source-url`.
2. Server memvalidasi skema (hanya HTTP/HTTPS), me-resolve DNS, menolak IP privat/reserved (SSRF), membatasi ukuran streaming.
3. Unduhan dialirkan ke disk (bukan ke memori), lalu masuk pipeline yang sama dengan Flow A langkah A7.

**Batasan yang harus dikomunikasikan di UI:** URL harus menunjuk ke berkas media yang dapat diunduh langsung. Tidak ada bypass autentikasi, DRM, atau pembatasan platform — jika target memerlukan login, permintaan ditolak.

**→ target:** tampilkan alasan penolakan spesifik (`private-ip`, `too-large`, `unsupported-scheme`, `not-media`) alih-alih pesan generik.

---

## 3. Flow C — Auto Split (LIVE)

1. User memilih mode **Auto Split** dan durasi target segmen (15d/30d/60d/90d/2m/5m/kustom).
2. Client memanggil `POST /api/auto-split/plan` untuk pratinjau jumlah segmen + manifest sebelum unggah selesai diproses.
3. Setelah upload, Segmen dibangkitkan **kontigu**: `seg[i].start == seg[i-1].end`, `seg[0].start == 0`, `seg[last].end == duration`.
4. Segmen akhir boleh lebih pendek (parsial) — tidak ada padding.
5. Render per segmen; segmen gagal dapat di-retry individual via `POST /api/projects/:id/segments/:clipId/retry`.
6. Export ZIP menyertakan `manifest.json` dengan status per segmen.

**Jaminan yang diuji:** full coverage, urutan kronologis, zero gap, zero overlap (`tests/integration.test.ts` grup 1b).
**→ target:** bila `alignToSentences` aktif, tampilkan delta durasi per segmen agar user melihat pergeseran batas.

---

## 4. Flow D — AI Highlight (LIVE)

1. Pilih mode **AI Highlight** + rentang durasi target (15–30/30–60/60–90 detik).
2. Pipeline: ekstrak audio per jendela 600 detik → transkripsi per jendela → offset-mapping ke timeline asli → cache SHA-256 transkrip.
3. Analyzer memecah transkrip menjadi kalimat, menilai kandidat (hook, kelengkapan, relevansi, standalone), lalu opsional meminta LLM me-rank & memberi metadata.
4. Kandidat ditampilkan dengan skor + alasan + `key_quote`; user dapat mengedit batas waktu.
5. Render tiap kandidat menjadi MP4 9:16 dengan subtitle terbakar.

**Batas biaya:** transkrip di-cache per SHA-256 audio; analisis LLM menerima **teks transkrip**, bukan video.
**Fallback:** tanpa API key, ranking deterministik tetap berjalan (ditandai `rankingSource: deterministic`).

---

## 5. Flow E — Review & Re-render (Workspace)

| Aksi | Endpoint | Efek |
|---|---|---|
| Ubah judul / boundary / layout / subtitle | `PATCH /api/projects/:id/clips/:clipId` | Menandai `isRendered=false`, menghapus artefak lama |
| Render ulang satu klip | `POST /api/projects/:id/clips/:clipId/render` | Tidak mengulang transkripsi/analisis |
| Render semua | `POST /api/projects/:id/render-all` | Antrean render; progres per klip |
| Hapus berkas sumber | `DELETE /api/projects/:id/source-video` | Membebaskan disk, klip tetap ada |
| Hapus klip | `DELETE /api/projects/:id/clips/:clipId/file` | |

---

## 6. Flow F — Publishing (LIVE, opsional)

1. User memilih klip → **Publishing**.
2. Generate metadata (`POST /api/social/ai/generate-content`): 3 judul, caption per platform, hashtag, CTA, teks cover.
3. Validasi per platform (`POST /api/social/validate-post`): rasio, durasi, panjang caption/judul, jumlah hashtag.
4. Enqueue (`POST /api/social/queue`) dengan `idempotencyKey` → publish sekarang atau terjadwal.
5. Worker mengambil antrean, memakai token OAuth terenkripsi, mengirim lewat endpoint resmi platform.
6. Status: `queued → scheduled → uploading → processing → published` / `failed` (dapat retry).

**Mode uji:** `KLIPIN_MOCK_PUBLISHING=true` menjalankan seluruh alur tanpa kredensial nyata.

---

## 7. Flow G — Pengaturan & BYOK

**Saat ini (masalah):**
```
GET /api/settings  →  { groqApiKey: "gsk_live_...", geminiApiKey: "AIza..." }
```
Key dikembalikan utuh ke browser dan tersimpan plaintext di `storage/klipin_db.json`.

**Target (batch 1, sedang diimplementasi):**
```
GET  /api/settings                 → { hasGroqKey: true, groqKeyMasked: "gsk_…4f2a", groqKeySource: "stored" }
PUT  /api/settings { groqApiKey }  → disimpan terenkripsi AES-256-GCM, tidak pernah dikembalikan
PUT  /api/settings { groqApiKey: "" } → hapus key
```
Aturan:
- Key **write-only** dari perspektif klien.
- Nilai efektif di-resolve di server: `stored(encrypted)` → `env` → `none`.
- Key mentah tidak pernah masuk log, response, atau pesan error.

---

## 8. Flow H — Penghapusan Data

1. User menghapus proyek → konfirmasi → `DELETE /api/projects/:id`.
2. Server menghapus entri DB, berkas sumber, seluruh klip hasil, dan artefak sementara proyek.
3. Respons memuat `freedBytes` agar user melihat dampaknya.

---

## 9. Flow Target yang Belum Ada

| Flow | Status | Rencana |
|---|---|---|
| Login & isolasi data per pengguna | Belum ada | Roadmap fase 8 — auth + `userId` pada setiap entitas |
| Realtime tanpa polling | Sebagian (batch 1 menambah SSE) | `GET /api/projects/:id/events` |
| Estimasi biaya sebelum job | Belum ada | Hitung token perkiraan × harga provider |
| Review sebelum render massal | Belum ada (`ready_for_review` tidak dipakai) | State machine diperluas |
| Notifikasi job selesai | Belum ada | SSE + toast |
