# Klipin AI - Python FastAPI Video Processing Backend (Long-Form 1–3+ Hours & 10 GB Resumable Uploads)

Layanan pemrosesan video otomatis untuk Klipin AI yang mendukung berkas video besar (target terkonfigurasi hingga **10 GB**, divalidasi terhadap kapasitas disk bebas) dan durasi panjang (**1–3+ jam**):

1. **Resumable Offset-Based Chunked Ingestion**:
   - Menyediakan endpoint `POST /api/uploads/init`, `GET /api/uploads/{upload_id}`, `POST /api/uploads/{upload_id}/chunk`, `POST /api/uploads/{upload_id}/complete`, dan `DELETE /api/uploads/{upload_id}`.
   - Setiap chunk ditulis langsung pada *byte offset* (`chunk_index * chunk_size_bytes`) ke berkas `.part` di disk tanpa memuat seluruh video ke RAM.
   - Menghitung checksum SHA-256 secara *streaming* per `64 KB` dan memvalidasi kontainer media menggunakan `ffprobe`.
2. **Segmented Long-Form Transcription (`backend_python/transcription.py` & `ffmpeg_tools.py`)**:
   - Mengekstrak audio 16kHz mono secara bertahap per jendela `600 detik` (`extract_audio_segment` dengan fast input seeking `-ss` sebelum `-i`), mentranskripsi setiap jendela dengan `faster-whisper`, dan memetakan kembali seluruh timestamp kata & segmen ke timeline video asli (`shift_and_merge_segmented_transcripts`).
3. **Worker Concurrency & Crash Recovery (`backend_python/worker.py`)**:
   - Membatasi jumlah pekerjaan berat secara paralel dengan semaphore (`KLIPIN_MAX_CONCURRENT_JOBS`, default `2`).
   - Memulihkan status job yang terputus akibat restart worker (`recover_interrupted_jobs_on_startup`) dan membersihkan sesi unggahan `.part` yang kedaluwarsa (`cleanup_temp_files`).

---

## Endpoint API Utama (`backend_python/main.py`)

| Metode | Endpoint | Deskripsi |
| :--- | :--- | :--- |
| `GET` | `/health` | Memeriksa status FFmpeg, ffprobe, faster-whisper, dan `storage_config` (batas unggah & ruang disk bebas) |
| `GET` | `/api/storage/status` | Mengambil informasi kapasitas disk bebas, batas unggahan efektif, dan pemakaian penyimpanan |
| `POST` | `/api/uploads/init` | Menginisialisasi sesi unggahan *resumable* dan memeriksa kapasitas disk (`507 Insufficient Storage` jika penuh) |
| `GET` | `/api/uploads/{id}` | Mengambil daftar `completed_chunks` dan `missing_chunks` untuk melanjutkan unggahan yang terputus |
| `POST` | `/api/uploads/{id}/chunk` | Menulis chunk pada *byte offset* eksak secara idempoten |
| `POST` | `/api/uploads/{id}/complete` | Memvalidasi seluruh chunk, *magic bytes*, `ffprobe`, dan SHA-256 streaming |
| `DELETE` | `/api/uploads/{id}` | Membatalkan sesi unggahan dan menghapus berkas `.part` |
| `POST` | `/api/auto-split/plan` | Menghitung estimasi jumlah segmen dan manifest Auto Split (`SplitManifest`) |
| `POST` | `/api/jobs` | Menjalankan background job (`auto_split` atau `ai_highlight`) untuk video pendek maupun `1–3+ jam` |
| `POST` | `/api/jobs/{id}/segments/{segment_index}/retry` | Mengulang render satu segmen yang gagal secara individual (resumable) |
| `POST` | `/api/jobs/{id}/retry` | Mengulang job yang gagal/dibatalkan (melewati segmen yang sudah selesai) |

---

## Menjalankan Pengujian (Testing)

```bash
PYTHONPATH=/root/.local/lib/python3.10/site-packages:. /root/.local/bin/pytest backend_python/test_pipeline.py -v
```
