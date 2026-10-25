# API_CONTRACTS.md

Base URL: `/api`. Semua body JSON kecuali chunk upload (multipart). Semua timestamp ISO-8601 UTC.

**Konvensi error**

```json
{ "error": "pesan yang dapat ditampilkan ke pengguna", "code": "MACHINE_CODE", "details": {} }
```

| HTTP | Arti | Contoh |
|---|---|---|
| 400 | Input tidak valid | chunk hilang, boundary klip tidak sah, magic bytes salah |
| 401 | Belum terautentikasi | (target; saat ini tidak ada auth) |
| 403 | Tidak berhak / SSRF diblokir | URL menunjuk IP privat |
| 404 | Tidak ditemukan | project/upload/clip tidak ada |
| 409 | Konflik state | retry job yang sedang berjalan |
| 413 | Terlalu besar | melebihi `effectiveMaxUploadBytes` |
| 429 | Kuota/rate limit | (batch 1) |
| 507 | Disk tidak cukup | `free_disk < size + reserve` |
| 500 | Kesalahan internal | pesan disanitasi, tanpa stack trace |

---

## 1. Health & Kapasitas

### `GET /api/backend-health`
```json
{
  "connected": true,
  "localFfmpegAvailable": true,
  "ffmpegVersion": "7.0.2",
  "pythonBackendReachable": true,
  "fasterWhisperAvailable": false,
  "groqKeyConfigured": true,
  "geminiKeyConfigured": false,
  "storageWritable": true,
  "pythonBackendUrl": "http://127.0.0.1:8085",
  "storageConfig": { "...": "StorageConfigInfo" }
}
```

### `GET /api/storage/status` → `StorageConfigInfo`
```json
{
  "configuredMaxUploadBytes": 10737418240,
  "configuredMaxUploadGb": 10,
  "effectiveMaxUploadBytes": 5368709120,
  "freeDiskBytes": 6442450944,
  "totalDiskBytes": 21474836480,
  "usedStorageBytes": 123456789,
  "uploadsBytes": 100000000,
  "clipsBytes": 23456789,
  "tempBytes": 0,
  "activeUploadSessions": 1,
  "maxConcurrentJobs": 2,
  "activeJobsCount": 1,
  "queuedJobsCount": 0,
  "supportedDurationHours": 3
}
```
`effectiveMaxUploadBytes = min(configured, free − reserve)`. Nilai ini adalah **kebenaran**; klien wajib memakainya, bukan konstanta lokal.

---

## 2. Upload Resumable

### `POST /api/uploads/init`
```json
{
  "filename": "podcast.mp4",
  "totalBytes": 4294967296,
  "chunkSizeMb": 8,
  "mimeType": "video/mp4",
  "uploadId": "opsional-untuk-resume",
  "expectedSha256": "opsional"
}
```
Respons `200`:
```json
{
  "uploadId": "up-1699...",
  "filename": "podcast.mp4",
  "totalBytes": 4294967296,
  "chunkSizeBytes": 8388608,
  "totalChunks": 512,
  "receivedChunks": [0,1,2],
  "accumulatedBytes": 25165824,
  "effectiveMaxUploadBytes": 5368709120,
  "freeDiskBytes": 6442450944,
  "resumed": true
}
```
Error: `413` melebihi batas, `507` disk kurang.

### `GET /api/uploads/:uploadId/status`
```json
{
  "uploadId": "up-...",
  "totalBytes": 4294967296,
  "chunkSizeBytes": 8388608,
  "totalChunks": 512,
  "receivedChunks": [0,1,2,5],
  "missingChunks": [3,4,6,...],
  "accumulatedBytes": 33554432,
  "status": "uploading",
  "createdAt": "...",
  "updatedAt": "..."
}
```

### `POST /api/projects/upload-chunk` — `multipart/form-data`
| Field | Tipe | Wajib |
|---|---|---|
| `uploadId` | string | ya |
| `chunkIndex` | int | ya |
| `chunkSizeBytes` | int | ya |
| `totalBytes` | int | ya |
| `file` | blob | ya |
| `filename` | string | tidak |

Perilaku: ditulis pada offset `chunkIndex × chunkSizeBytes`. **Idempoten** — mengirim ulang chunk yang sama tidak merusak berkas.
Respons: `{ "uploadId", "chunkIndex", "receivedBytes", "totalReceivedBytes" }`.

### `POST /api/projects/upload-complete`
```json
{ "uploadId": "up-...", "filename": "podcast.mp4", "title": "Podcast Ep. 12", "expectedSha256": "..." }
```
Langkah server: cek kelengkapan → magic bytes → SHA-256 → `ffprobe` → buat project → enqueue.
Respons `201`: objek `Project` (lihat §5). Error: `400` chunk belum lengkap (menyertakan `missingChunks`), `400` checksum gagal, `507`.

### `DELETE /api/uploads/:uploadId`
Menghapus `.part` + metadata sesi. Respons: `{ "freedBytes": 25165824 }`.

---

## 3. Proyek

### `GET /api/projects` → `Project[]`
### `GET /api/projects/:id` → `Project`
### `DELETE /api/projects/:id` → `{ "freedBytes": 0, "projectId": "..." }`
### `DELETE /api/projects/:id/source-video` → `{ "freedBytes": n, "project": Project }`
### `GET /api/projects/:id/manifest` → `SplitManifest`
### `POST /api/projects/:id/cancel` → `Project`
### `POST /api/projects/:id/retry` → `Project`

### `PATCH /api/projects/:id/clips/:clipId`
```json
{
  "startTime": 61.2,
  "endTime": 118.9,
  "titleId": "Judul baru",
  "subtitleStyle": { "presetName": "electric_lime", "karaokeEnabled": true },
  "cropMode": "blur_background",
  "hookConfig": { "style": "3-baris", "positionY": 0.32, "primaryColorHex": "#EF4444" },
  "subtitleSegments": [ { "id": 1, "start": 0.0, "end": 2.4, "text": "Halo semua" } ]
}
```
Validasi: `0 ≤ start < end ≤ source.duration`; `end − start ≥ 1`.
Efek: menandai `isRendered=false`, menghapus berkas hasil lama. Respons `200`: `Project`.

### `POST /api/projects/:id/clips/:clipId/render`
Render ulang satu klip tanpa mengulang transkripsi/analisis. Respons `202`: `Project`.
### `POST /api/projects/:id/render-all` → `202` `Project`
### `POST /api/projects/:id/segments/:clipId/retry` → `202` `Project`

---

## 4. Realtime (batch 1)

### `GET /api/projects/:id/events` — `text/event-stream`
```
event: snapshot
data: {"status":"rendering","progress":62,"currentStage":"render","stageDetail":"Klip 3/5","active":true,"updatedAt":"..."}

event: heartbeat
data: {"t":1761...}

event: done
data: {"status":"completed","progress":100}
```
Aturan:
- Kirim `snapshot` segera setelah koneksi, lalu setiap ada perubahan status/progress, maksimum 4 event/detik.
- `heartbeat` setiap 15 detik untuk menjaga koneksi lewat proxy.
- Stream ditutup setelah status terminal (`completed|failed|cancelled|expired`).
- Header: `Cache-Control: no-cache`, `X-Accel-Buffering: no`, `Connection: keep-alive`.
- Klien **wajib** punya fallback polling bila `EventSource` gagal.

---

## 5. Skema `Project` (ringkas)

```ts
interface Project {
  id: string;
  title: string;
  splitMode?: 'auto_split' | 'ai_highlight';
  sourceType: 'upload' | 'url' | 'demo';
  sourceUrl?: string;
  sourceFilename: string;
  videoUrl: string;              // /storage/uploads/...
  sourceVideoDeleted?: boolean;
  metadata: VideoMetadata;       // duration, width, height, fps, codecs, sha256
  targetAspectRatio: '9:16' | '1:1' | '16:9' | 'original';
  targetDurationRange: '15-30' | '30-60' | '60-90';
  targetSegmentDuration?: number;
  alignToSentences?: boolean;
  preserveOriginalFormat?: boolean;
  burnSubtitles?: boolean;
  cropMode?: 'blur_background' | 'center_crop' | 'fit_bars' | 'none';
  hookConfig?: HookConfig;
  status: JobStage;              // lihat §6
  progress: number;              // 0..100, berasal dari backend
  currentStage: string;
  stageDetail?: string;
  estimatedRemainingSeconds?: number; // label: perkiraan
  transcriptCached?: boolean;
  rankingSource?: 'deterministic' | 'gemini';
  logs: string[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  transcript: TranscriptSegment[];
  clips: ClipCandidate[];
}
```

---

## 6. `JobStage`

```
'uploaded' | 'queued' | 'probing' | 'transcribing' | 'analyzing'
| 'ready_for_review' | 'rendering' | 'completed'
| 'failed' | 'cancelled' | 'expired'
```
`uploaded` = berkas diterima, belum masuk antrean. `probing` = ffprobe/validasi.
`ready_for_review` = analisis selesai, menunggu konfirmasi pengguna sebelum render massal.
`expired` = aset sudah dihapus oleh retention policy.

---

## 7. Auto Split

### `POST /api/auto-split/plan`
```json
{ "sourceDuration": 7200, "targetSegmentDuration": 60, "alignToSentences": false }
```
Respons: `SplitManifest`
```json
{
  "job_id": "preview",
  "split_mode": "auto_split",
  "source_duration": 7200,
  "target_segment_duration": 60,
  "align_to_sentences": false,
  "preserve_original_format": true,
  "estimated_segment_count": 120,
  "segments": [
    { "index": 1, "start_time": 0, "end_time": 60, "duration": 60, "status": "pending", "output_path": "" }
  ]
}
```
### `GET /api/auto-split/estimate?sourceDuration=&targetSegmentDuration=` → `{ "estimatedSegmentCount": 120 }`

**Jaminan kontrak:** `segments[0].start_time == 0`; `segments[i].start_time == segments[i-1].end_time`; `segments[last].end_time == source_duration` (toleransi 0).

---

## 8. Pengaturan & BYOK (batch 1)

### `GET /api/settings`
```json
{
  "pythonBackendUrl": "http://127.0.0.1:8085",
  "defaultAspectRatio": "9:16",
  "defaultSubtitlePreset": "electric_lime",
  "outputResolution": "1080p",
  "demoModeEnabled": false,
  "chunkSizeMb": 8,
  "hasGroqKey": true,
  "groqKeyMasked": "gsk_…a91f",
  "groqKeySource": "stored",
  "hasGeminiKey": false,
  "geminiKeyMasked": null,
  "geminiKeySource": "none"
}
```
**Tidak pernah** memuat nilai key mentah.

### `PUT /api/settings`
```json
{ "groqApiKey": "gsk_...", "clearGroqKey": false }
```
- `groqApiKey` diisi → disimpan terenkripsi AES-256-GCM; respons hanya mask.
- `clearGroqKey: true` → key dihapus.
- Field `hasGroqKey`/`groqKeyMasked` di body **diabaikan** (read-only).
- Respons `200`: bentuk yang sama dengan `GET`.

---

## 9. Kuota & Rate Limit (batch 1)

Header pada setiap respons API:
```
X-RateLimit-Limit: 60
X-RateLimit-Remaining: 57
X-RateLimit-Reset: 1761000000
```
Saat terlampaui: `429` + `Retry-After: <detik>`.
```json
{ "error": "Terlalu banyak permintaan. Coba lagi dalam 12 detik.", "code": "RATE_LIMITED" }
```
Kuota job:
```json
{ "error": "Kuota job harian tercapai (10/10).", "code": "QUOTA_EXCEEDED" }
```

### `GET /api/usage`
```json
{
  "windowStart": "...",
  "jobsStarted": 3,
  "jobsLimit": 10,
  "renderSeconds": 412,
  "aiTokens": 18234,
  "estimatedCostUsd": 0.021,
  "byProvider": [{ "provider": "groq", "tokens": 18234, "costUsd": 0.021 }]
}
```
`estimatedCostUsd` diberi label **estimasi** dan memakai tabel harga yang dapat dikonfigurasi; tidak diklaim sebagai tagihan resmi.

---

## 10. Ekspor & Unduhan

### `GET /api/projects/:id/export-zip` → `application/zip`
Isi: `manifest.json`, `*.mp4`, `*.srt`, `ringkasan.txt`.

### `GET /api/clips/download/:filename` → `video/mp4`
Nama berkas di-whitelist (`basename` + cek berada di dalam `CLIPS_DIR`). Path traversal ditolak `400`.

---

## 11. Sosial (ringkas)

| Endpoint | Fungsi |
|---|---|
| `GET /api/social/platforms/status` | kesiapan env + status akun per platform |
| `GET /api/social/oauth/:platform/url` | URL otorisasi resmi |
| `GET /api/auth/social/:platform/callback` | tukar kode → token terenkripsi |
| `POST /api/social/ai/generate-content` | metadata caption/judul/hashtag |
| `POST /api/social/validate-post` | validasi aturan platform |
| `POST /api/social/queue` | enqueue (butuh `idempotencyKey`) |
| `POST /api/social/queue/:id/publish-now` | publish segera |
| `PATCH/DELETE /api/social/queue/:id` | ubah/hapus jadwal |
| `GET /api/media/publish-delivery/:token` | URL bertanda tangan untuk pengiriman video |

Token OAuth **tidak pernah** muncul di response; `sanitizeAccountForClient` membuang field terenkripsi.

---

## 12. Jaminan Idempotensi

| Operasi | Kunci |
|---|---|
| Chunk upload | `uploadId + chunkIndex` (tulis pada offset tetap) |
| Job start | `idempotencyKey` per proyek; job aktif untuk proyek yang sama tidak diduplikasi |
| Render klip | Status `rendering` mencegah render paralel klip yang sama |
| Publish sosial | `idempotencyKey` unik per item antrean |
| Retry | `retryCount` monotonik + batas `maxRetries` |
