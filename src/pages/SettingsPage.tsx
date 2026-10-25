import React, { useEffect, useState } from 'react';
import {
  Save,
  Trash2,
  Terminal,
  CheckCircle2,
  RefreshCw,
  Key,
  Cpu,
} from 'lucide-react';
import { AppSettings, AspectRatio, BackendHealth, SubtitlePresetId } from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';

interface SettingsPageProps {
  settings: AppSettings;
  health: BackendHealth | null;
  onSaveSettings: (updated: Partial<AppSettings>) => Promise<void>;
  onCleanupTemp: (clearTranscriptCache: boolean) => Promise<{ message: string }>;
  onRefreshHealth: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  health,
  onSaveSettings,
  onCleanupTemp,
  onRefreshHealth,
}) => {
  const [formState, setFormState] = useState<AppSettings>(settings);
  const [clearTranscriptCache, setClearTranscriptCache] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);

  useEffect(() => {
    setFormState(settings);
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMessage(null);
    try {
      await onSaveSettings(formState);
      setStatusMessage('Pengaturan berhasil disimpan.');
    } catch (err: any) {
      setStatusMessage(err.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCleanup = async () => {
    setIsCleaning(true);
    setStatusMessage(null);
    try {
      const res = await onCleanupTemp(clearTranscriptCache);
      setStatusMessage(res.message);
      await onRefreshHealth();
    } catch (err: any) {
      setStatusMessage(err.message || 'Gagal membersihkan cache.');
    } finally {
      setIsCleaning(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-neutral-800 pb-4">
        <h1 className="text-2xl font-bold text-neutral-100">Pengaturan & Konfigurasi Engine</h1>
        <p className="text-xs text-neutral-400 mt-1">
          Kelola preset subtitle default, format video output, koneksi layanan Python FastAPI, pembersihan berkas sementara, dan status kapabilitas sistem.
        </p>
      </div>

      {statusMessage && (
        <div className="p-3.5 bg-neutral-900 border border-lime-400/50 rounded-md flex items-center gap-2 text-xs text-lime-400 font-mono">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {/* Default Subtitle & Clip Preferences */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-4">
          <h2 className="text-sm font-semibold text-neutral-100">
            1. Preferensi Subtitle & Format Output Default
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Preset Subtitle Default
              </label>
              <select
                value={formState.defaultSubtitlePreset}
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    defaultSubtitlePreset: e.target.value as SubtitlePresetId,
                  })
                }
                className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100"
              >
                {Object.keys(SUBTITLE_PRESETS).map((k) => (
                  <option key={k} value={k}>
                    {k.replace('_', ' ').toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Rasio Video Default
              </label>
              <select
                value={formState.defaultAspectRatio}
                onChange={(e) =>
                  setFormState({
                    ...formState,
                    defaultAspectRatio: e.target.value as AspectRatio,
                  })
                }
                className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100"
              >
                <option value="9:16">9:16 Vertikal (1080x1920)</option>
                <option value="1:1">1:1 Persegi (1080x1080)</option>
                <option value="16:9">16:9 Landscape (1920x1080)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Font Subtitle Utama
              </label>
              <select
                value={formState.defaultFontFamily}
                onChange={(e) =>
                  setFormState({ ...formState, defaultFontFamily: e.target.value })
                }
                className="w-full px-3 py-2 text-xs bg-neutral-950 border border-neutral-800 rounded text-neutral-100"
              >
                <option value="Plus Jakarta Sans">Plus Jakarta Sans (Tegas & Modern)</option>
                <option value="JetBrains Mono">JetBrains Mono (Teknis)</option>
                <option value="Arial">Arial (Kompatibilitas Tinggi ASS)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Bahasa Transkripsi
              </label>
              <input
                type="text"
                disabled
                value="Bahasa Indonesia (id-ID)"
                className="w-full px-3 py-2 text-xs bg-neutral-950/60 border border-neutral-800 rounded text-neutral-400"
              />
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Warna Teks Default
              </label>
              <input
                type="color"
                value={formState.defaultPrimaryColor}
                onChange={(e) =>
                  setFormState({ ...formState, defaultPrimaryColor: e.target.value })
                }
                className="w-full h-9 bg-neutral-950 border border-neutral-800 rounded p-1 cursor-pointer"
              />
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Warna Highlight Karaoke Default
              </label>
              <input
                type="color"
                value={formState.defaultHighlightColor}
                onChange={(e) =>
                  setFormState({ ...formState, defaultHighlightColor: e.target.value })
                }
                className="w-full h-9 bg-neutral-950 border border-neutral-800 rounded p-1 cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Python FastAPI Service Configuration */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-100">
              2. Konfigurasi Layanan Pemrosesan Video (Python FastAPI & FFmpeg)
            </h2>
            <button
              type="button"
              onClick={onRefreshHealth}
              className="flex items-center gap-1.5 px-3 py-1 text-xs font-mono text-neutral-300 bg-neutral-950 border border-neutral-800 rounded hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Tes Koneksi</span>
            </button>
          </div>

          <div>
            <label className="block text-xs text-neutral-400 mb-1.5">
              URL Base Layanan Python FastAPI (Jangan gunakan port 8000 di lingkungan sandbox)
            </label>
            <input
              type="url"
              value={formState.pythonBackendUrl}
              onChange={(e) =>
                setFormState({ ...formState, pythonBackendUrl: e.target.value })
              }
              placeholder="http://127.0.0.1:8085"
              className="w-full px-3.5 py-2 text-xs font-mono bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
            />
          </div>

          {health && (
            <div className="bg-neutral-950 border border-neutral-800 rounded p-4 text-xs font-mono space-y-1.5 text-neutral-300">
              <div>
                FFmpeg &amp; ffprobe Lokal:{' '}
                <span className={health.localFfmpegAvailable ? 'text-lime-400' : 'text-red-400'}>
                  {health.localFfmpegAvailable ? 'Tersedia' : 'Tidak ditemukan'}
                </span>{' '}
                {health.ffmpegVersion ? `(${health.ffmpegVersion})` : ''}
              </div>
              <div>
                faster-whisper (Python):{' '}
                <span className={health.fasterWhisperAvailable ? 'text-lime-400' : 'text-amber-400'}>
                  {health.fasterWhisperAvailable
                    ? 'Terinstal & Siap (Mendukung Segmented Audio 1–3+ Jam)'
                    : 'Belum Terinstal (Membutuhkan pip install faster-whisper)'}
                </span>
              </div>
              <div>
                Server Python FastAPI Eksternal:{' '}
                <span
                  className={
                    health.pythonServiceReachable ? 'text-lime-400' : 'text-amber-400'
                  }
                >
                  {health.pythonServiceReachable
                    ? 'Online & Terhubung'
                    : 'Offline (Menggunakan eksekusi modul Python/FFmpeg langsung dari Node.js)'}
                </span>
              </div>
              <div>
                Groq Cloud Whisper (Super Fast):{' '}
                <span className={health.groqConfigured ? 'text-lime-400 font-bold' : 'text-neutral-400'}>
                  {health.groqConfigured
                    ? 'Aktif (GROQ_API_KEY Terkonfigurasi · ~300x Real-Time)'
                    : 'Belum Dikonfigurasi (Dapat diisi di bawah)'}
                </span>
              </div>
              <div>
                Gemini AI Server-Side:{' '}
                <span className={health.geminiConfigured ? 'text-lime-400' : 'text-neutral-400'}>
                  {health.geminiConfigured
                    ? 'Aktif (GEMINI_API_KEY Terkonfigurasi)'
                    : 'Tidak Aktif (Menggunakan Rule-Based Deterministik)'}
                </span>
              </div>
              {health.storageConfig && (
                <>
                  <div className="pt-2 mt-2 border-t border-neutral-800 text-lime-400 font-bold">
                    Kapasitas Penyimpanan &amp; Infrastruktur Unggahan Besar:
                  </div>
                  <div>
                    Batas Maksimum Unggahan Aktif:{' '}
                    <span className="text-lime-400 font-semibold">
                      {health.storageConfig.effectiveMaxUploadGb} GB / Video
                    </span>{' '}
                    (Target Konfigurasi: {health.storageConfig.configuredMaxUploadGb} GB)
                  </div>
                  <div>
                    Ruang Disk Bebas Server:{' '}
                    <span className="text-neutral-100 font-semibold">
                      {health.storageConfig.freeDiskGb} GB bebas
                    </span>{' '}
                    dari {health.storageConfig.totalDiskGb} GB total
                  </div>
                  <div>
                    Rincian Penyimpanan Terpakai:{' '}
                    <span className="text-neutral-200 tabular-nums">
                      Total {((health.storageConfig.usedStorageBytes || 0) / (1024 * 1024)).toFixed(2)} MB
                    </span>{' '}
                    (Video Sumber:{' '}
                    {((health.storageConfig.uploadsStorageBytes || 0) / (1024 * 1024)).toFixed(2)} MB · Klip MP4:{' '}
                    {((health.storageConfig.clipsStorageBytes || 0) / (1024 * 1024)).toFixed(2)} MB · Temp/Chunk:{' '}
                    {((health.storageConfig.tempStorageBytes || 0) / (1024 * 1024)).toFixed(2)} MB)
                  </div>
                  <div>
                    Konkurensi Worker &amp; Sesi Aktif:{' '}
                    <span className="text-neutral-200">
                      Maks {health.storageConfig.maxConcurrentJobs} Job Paralel ·{' '}
                      {health.storageConfig.activeJobs || 0} Sedang Berjalan ·{' '}
                      {health.storageConfig.queuedJobs || 0} Antrean ·{' '}
                      {health.storageConfig.activeUploadSessions || 0} Sesi Unggahan Aktif
                    </span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Capability Matrix */}
          <div className="bg-neutral-950 border border-neutral-800 rounded p-4 space-y-2.5 text-xs">
            <h3 className="font-semibold text-neutral-200">
              Matriks Kapabilitas Sistem (Siap Pakai vs Setup Eksternal)
            </h3>
            <div className="space-y-1.5 text-neutral-400">
              <div>
                <strong className="text-lime-400 font-mono">[SIAP PAKAI]</strong> Validasi Magic Bytes Unggahan, Proteksi SSRF URL, Ekstraksi Metadata <code className="text-neutral-300">ffprobe</code>, Ekstraksi Audio WAV 16kHz, Deteksi Kalimat Utuh Deterministik, Generator Subtitle <code className="text-neutral-300">.ASS</code> Karaoke & <code className="text-neutral-300">.SRT</code>, serta Rendering/Reframing MP4 (<code className="text-neutral-300">9:16</code>, <code className="text-neutral-300">1:1</code>, <code className="text-neutral-300">16:9</code>) dengan <code className="text-neutral-300">FFmpeg</code>.
              </div>
              <div>
                <strong className="text-amber-400 font-mono">[SETUP EKSTERNAL]</strong> Transkripsi Speech-to-Text Otomatis membutuhkan instalasi <code className="text-neutral-300">pip install faster-whisper</code> (beserta unduhan bobot model Whisper) ATAU variabel lingkungan <code className="text-neutral-300">GEMINI_API_KEY</code> di sisi server. Tanpa keduanya, pekerjaan transkripsi video baru akan gagal secara transparan tanpa memalsukan transkrip.
              </div>
            </div>
          </div>

          <div className="bg-neutral-950 border border-neutral-800 rounded p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-mono text-lime-400">
              <Terminal className="w-3.5 h-3.5" />
              <span>Instruksi Menjalankan Worker Python FastAPI Secara Terpisah:</span>
            </div>
            <pre className="text-[11px] font-mono text-neutral-400 overflow-x-auto leading-relaxed">
{`# 1. Instal dependensi Python (termasuk faster-whisper)
pip install -r backend_python/requirements.txt

# 2. Jalankan layanan FastAPI pada port 8085
python3 -m uvicorn backend_python.main:app --host 0.0.0.0 --port 8085

# 3. Jalankan pengujian terintegrasi
python3 -m pytest backend_python/test_pipeline.py -v`}
            </pre>
          </div>
        </div>

        {/* 3. AI Cloud Keys (BYOK - Bring Your Own Key) */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Key className="w-4 h-4 text-lime-400" />
              <h2 className="text-sm font-semibold text-neutral-100">
                3. Kunci API AI Cloud (BYOK - Bring Your Own Key)
              </h2>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-lime-950/60 text-lime-400 border border-lime-800/40">
              Opsional · Zero Cost Tier
            </span>
          </div>

          <p className="text-xs text-neutral-400 leading-relaxed">
            Klipin AI dirancang mandiri tanpa ketergantungan wajib pada cloud. Namun untuk kecepatan transkripsi kilat (video 30 menit selesai dalam ~10 detik) dan kurasi AI otomatis terbaik, Anda dapat memasukkan kunci API Anda sendiri. Kunci disimpan aman di database lokal dan diteruskan ke worker via environment variable tanpa melalui server pihak ketiga.
          </p>

          <div className="space-y-4 pt-2">
            <div className="bg-neutral-950 border border-neutral-800/80 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-lime-400 animate-pulse"></span>
                  Groq Cloud API Key (Whisper-large-v3 ~300x Real-time &amp; LLaMA 3.3 70B)
                </label>
                <a
                  href="https://console.groq.com/keys"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-lime-400 hover:underline flex items-center gap-1"
                >
                  Dapatkan Kunci Gratis di console.groq.com ↗
                </a>
              </div>
              <input
                type="password"
                value={formState.groqApiKey || ''}
                onChange={(e) =>
                  setFormState({ ...formState, groqApiKey: e.target.value })
                }
                placeholder="gsk_..."
                className="w-full px-3.5 py-2 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
              />
              <p className="text-[11px] text-neutral-500">
                ⭐ Rekomendasi Utama: Free tier Groq memberikan kuota transkripsi audio Whisper-large-v3 berkecepatan tinggi (~300x realtime) dengan timestamp kata presisi.
              </p>
            </div>

            <div className="bg-neutral-950 border border-neutral-800/80 rounded-lg p-4 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-neutral-200">
                  Google Gemini API Key (Gemini 2.5 Flash / Pro)
                </label>
                <a
                  href="https://aistudio.google.com/app/apikey"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[11px] text-lime-400 hover:underline flex items-center gap-1"
                >
                  Dapatkan Kunci di aistudio.google.com ↗
                </a>
              </div>
              <input
                type="password"
                value={formState.geminiApiKey || ''}
                onChange={(e) =>
                  setFormState({ ...formState, geminiApiKey: e.target.value })
                }
                placeholder="AIzaSy..."
                className="w-full px-3.5 py-2 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
              />
              <p className="text-[11px] text-neutral-500">
                Digunakan untuk fallback transkripsi multimodal langsung dan generator judul/caption media sosial otomatis di halaman Workspace.
              </p>
            </div>
          </div>
        </div>

        {/* Cleanup & Save Footer */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <button
              type="button"
              onClick={handleCleanup}
              disabled={isCleaning}
              className="flex items-center gap-2 px-4 py-2 text-xs font-medium text-red-300 bg-neutral-950 border border-neutral-800 rounded hover:border-red-500/40 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isCleaning ? 'Membersihkan...' : 'Bersihkan Berkas Sementara'}</span>
            </button>
            <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer">
              <input
                type="checkbox"
                checked={clearTranscriptCache}
                onChange={(e) => setClearTranscriptCache(e.target.checked)}
                className="accent-lime-400"
              />
              <span>Hapus juga Cache Transkrip SHA-256</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={isSaving}
            className="flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 rounded hover:bg-lime-300 transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
