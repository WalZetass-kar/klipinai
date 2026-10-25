import React, { useEffect, useState } from 'react';
import {
  Save,
  Trash2,
  Terminal,
  CheckCircle2,
  RefreshCw,
  Key,
  Cpu,
  HardDrive,
  Sparkles,
  ShieldCheck,
} from 'lucide-react';
import { AppSettings, AspectRatio, BackendHealth, SubtitlePresetId } from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';
import { useNavigationGuard } from '../hooks/useNavigationGuard';

interface SettingsPageProps {
  settings: AppSettings;
  health: BackendHealth | null;
  isLoading?: boolean;
  loadError?: string | null;
  onRetryLoad?: () => Promise<void>;
  onSaveSettings: (updated: Partial<AppSettings>) => Promise<void>;
  onCleanupTemp: (clearTranscriptCache: boolean, cleanOrphaned?: boolean) => Promise<{ message: string }>;
  onRefreshHealth: () => Promise<void>;
}

export const SettingsPage: React.FC<SettingsPageProps> = ({
  settings,
  health,
  isLoading = false,
  loadError,
  onRetryLoad,
  onSaveSettings,
  onCleanupTemp,
  onRefreshHealth,
}) => {
  const [formState, setFormState] = useState<AppSettings>(settings);
  const [clearTranscriptCache, setClearTranscriptCache] = useState(false);
  const [cleanOrphanedFiles, setCleanOrphanedFiles] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [statusIsError, setStatusIsError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isDirty = JSON.stringify(formState) !== JSON.stringify(settings);
  useNavigationGuard(isDirty || isSaving, 'Pengaturan belum tersimpan. Tinggalkan halaman dan buang perubahan?');

  useEffect(() => {
    setFormState(settings);
  }, [settings]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isLoading || loadError) return;
    setIsSaving(true);
    setStatusMessage(null);
    setStatusIsError(false);
    try {
      const updates: Partial<AppSettings> = {};
      for (const key of Object.keys(formState) as (keyof AppSettings)[]) {
        if (formState[key] !== settings[key]) Object.assign(updates, { [key]: formState[key] });
      }
      await onSaveSettings(updates);
      setStatusMessage('Pengaturan berhasil disimpan.');
    } catch (err: any) {
      setStatusIsError(true);
      setStatusMessage(err.message || 'Gagal menyimpan pengaturan.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleCleanup = async () => {
    setIsCleaning(true);
    setStatusMessage(null);
    setStatusIsError(false);
    try {
      const res = await onCleanupTemp(clearTranscriptCache, cleanOrphanedFiles);
      setStatusMessage(res.message);
      await onRefreshHealth();
    } catch (err: any) {
      setStatusIsError(true);
      setStatusMessage(err.message || 'Gagal membersihkan cache.');
    } finally {
      setIsCleaning(false);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try { await onRefreshHealth(); }
    catch (error) {
      setStatusIsError(true);
      setStatusMessage(error instanceof Error ? error.message : 'Gagal memeriksa koneksi.');
    } finally { setIsRefreshing(false); }
  };

  if (isLoading || loadError) return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-4">
      <h1 className="text-2xl font-bold">Pengaturan</h1>
      <p role={loadError ? 'alert' : 'status'}>{loadError || 'Memuat pengaturan...'}</p>
      {loadError && onRetryLoad && <button type="button" onClick={onRetryLoad} className="px-4 py-2 bg-lime-400 text-neutral-950 rounded">Coba lagi</button>}
    </div>
  );

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-8">
      <div className="border-b border-neutral-800 pb-4">
        <h1 className="text-2xl font-bold text-neutral-100">Pengaturan & Konfigurasi Engine</h1>
        <p className="text-xs text-neutral-400 mt-1">
          Kelola preset subtitle default, format video output, koneksi layanan Python FastAPI, pembersihan berkas sementara, dan status kapabilitas sistem.
        </p>
      </div>

      {statusMessage && (
        <div role={statusIsError ? 'alert' : 'status'} className={`p-3.5 bg-neutral-900 border rounded-md flex items-center gap-2 text-xs font-mono ${statusIsError ? 'border-red-800 text-red-200' : 'border-lime-400/50 text-lime-400'}`}>
          {!statusIsError && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{statusMessage}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        <fieldset disabled={isSaving} className="min-w-0 space-y-6">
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
                aria-label="Preset subtitle default"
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
                aria-label="Rasio video default"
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
                <option value="original">Rasio asli video</option>
              </select>
            </div>

            <div>
              <label className="block text-xs text-neutral-400 mb-1.5">
                Font Subtitle Utama
              </label>
              <select
                aria-label="Font subtitle utama"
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
                aria-label="Bahasa transkripsi"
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
                aria-label="Warna teks default"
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
                aria-label="Warna highlight karaoke default"
                type="color"
                value={formState.defaultHighlightColor}
                onChange={(e) =>
                  setFormState({ ...formState, defaultHighlightColor: e.target.value })
                }
                className="w-full h-9 bg-neutral-950 border border-neutral-800 rounded p-1 cursor-pointer"
              />
            </div>
            <label className="block text-xs text-neutral-400">Resolusi output
              <select value={formState.outputResolution} onChange={(event) => setFormState({ ...formState, outputResolution: event.target.value as AppSettings['outputResolution'] })} className="w-full mt-1.5 px-3 py-2 bg-neutral-950 border border-neutral-800 rounded text-neutral-100">
                <option value="1080p">1080p</option><option value="720p">720p</option>
              </select>
            </label>
            <label className="block text-xs text-neutral-400">Ukuran bagian unggahan
              <select value={formState.chunkSizeMb || 8} onChange={(event) => setFormState({ ...formState, chunkSizeMb: Number(event.target.value) })} className="w-full mt-1.5 px-3 py-2 bg-neutral-950 border border-neutral-800 rounded text-neutral-100">
                {[1, 2, 4, 8, 16].map((size) => <option key={size} value={size}>{size} MB</option>)}
              </select>
            </label>
          </div>
        </div>

        {/* Python FastAPI Service Configuration */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-4">
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-100">
              2. Konfigurasi Layanan Pemrosesan Video (Python FastAPI & FFmpeg)
            </h2>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing || formState.pythonBackendUrl !== settings.pythonBackendUrl}
              className="flex items-center gap-1.5 px-3 py-1 text-xs font-mono text-neutral-300 bg-neutral-950 border border-neutral-800 rounded hover:text-white cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>{isRefreshing ? 'Memeriksa...' : 'Tes Koneksi Tersimpan'}</span>
            </button>
          </div>

          <div>
            <label className="block text-xs text-neutral-400 mb-1.5">
              URL Base Layanan Python FastAPI (Jangan gunakan port 8000 di lingkungan sandbox)
            </label>
            <input
              aria-label="URL layanan Python FastAPI"
              required
              type="url"
              value={formState.pythonBackendUrl}
              onChange={(e) =>
                setFormState({ ...formState, pythonBackendUrl: e.target.value })
              }
              placeholder="http://127.0.0.1:8085"
              className="w-full px-3.5 py-2 text-xs font-mono bg-neutral-950 border border-neutral-800 rounded text-neutral-100 focus:outline-none focus:border-lime-400"
            />
          </div>
          {formState.pythonBackendUrl !== settings.pythonBackendUrl && <p className="text-xs text-amber-300">Simpan URL baru sebelum menguji koneksi.</p>}
          {health && !health.pythonBackendUrl && <p role="status" className="text-xs text-amber-300">{health.message}</p>}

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

          <details className="bg-neutral-950 border border-neutral-800 rounded-lg p-3 space-y-2 group cursor-pointer">
            <summary className="flex items-center gap-2 text-xs font-mono text-lime-400 select-none">
              <Terminal className="w-3.5 h-3.5" />
              <span>Instruksi Menjalankan Worker Python Terpisah (Opsional) ▾</span>
            </summary>
            <pre className="text-[11px] font-mono text-neutral-400 overflow-x-auto leading-relaxed pt-2 border-t border-neutral-800 mt-2">
{`# 1. Instal dependensi Python
pip install -r backend_python/requirements.txt

# 2. Jalankan layanan FastAPI pada port 8085
python3 -m uvicorn backend_python.main:app --host 0.0.0.0 --port 8085`}
            </pre>
          </details>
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
                aria-label="Groq Cloud API Key"
                autoComplete="off"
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
                aria-label="Google Gemini API Key"
                autoComplete="off"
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

        {/* 4. Storage & Cache Management (Comfort & Lightweight Storage) */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-lime-400" />
              <h2 className="text-sm font-semibold text-neutral-100">
                4. Manajemen Penyimpanan & Optimasi Ruang Disk
              </h2>
            </div>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              <span>Enteng & Otomatis</span>
            </span>
          </div>

          <p className="text-xs text-neutral-400 leading-relaxed">
            Klipin AI dirancang hemat ruang disk. Anda dapat memantau penggunaan ruang penyimpanan, membersihkan berkas video yatim piatu (berkas lama dari proyek yang sudah dihapus), dan mengosongkan cache transkrip audio sementara dengan sekali klik.
          </p>

          {/* Storage Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
            <div className="bg-neutral-950 border border-neutral-800 p-3 rounded-lg">
              <span className="text-[10px] text-neutral-500 block uppercase font-mono tracking-wider">Ruang Bebas</span>
              <span className="text-sm font-bold text-lime-400 tabular-nums">
                {health?.storageConfig?.freeDiskGb ?? 0} GB
              </span>
              <span className="text-[10px] text-neutral-500 block mt-0.5">Sisa di sistem host</span>
            </div>

            <div className="bg-neutral-950 border border-neutral-800 p-3 rounded-lg">
              <span className="text-[10px] text-neutral-500 block uppercase font-mono tracking-wider">Total Terpakai</span>
              <span className="text-sm font-bold text-neutral-200 tabular-nums">
                {(((health?.storageConfig?.usedStorageBytes ?? 0) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-[10px] text-neutral-500 block mt-0.5">Seluruh aset Klipin AI</span>
            </div>

            <div className="bg-neutral-950 border border-neutral-800 p-3 rounded-lg">
              <span className="text-[10px] text-neutral-500 block uppercase font-mono tracking-wider">Video &amp; Klip</span>
              <span className="text-sm font-bold text-neutral-300 tabular-nums">
                {((((health?.storageConfig?.uploadsBytes ?? 0) + (health?.storageConfig?.clipsBytes ?? 0)) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-[10px] text-neutral-500 block mt-0.5">MP4 + WebM aktif</span>
            </div>

            <div className="bg-neutral-950 border border-neutral-800 p-3 rounded-lg">
              <span className="text-[10px] text-neutral-500 block uppercase font-mono tracking-wider">Berkas Yatim</span>
              <span className={`text-sm font-bold tabular-nums ${(health?.storageConfig?.orphanedBytes || 0) > 0 ? 'text-amber-400' : 'text-neutral-400'}`}>
                {(((health?.storageConfig?.orphanedBytes ?? 0) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-[10px] text-neutral-500 block mt-0.5">
                {health?.storageConfig?.orphanedCount ?? 0} berkas siap dibersihkan
              </span>
            </div>
          </div>

          {/* Cleanup Actions */}
          <div className="bg-neutral-950 border border-neutral-800/80 rounded-lg p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <h4 className="text-xs font-semibold text-neutral-200">Optimasi &amp; Kosongkan Ruang Disk</h4>
                <p className="text-[11px] text-neutral-400 leading-relaxed">
                  Hapus berkas sementara, potongan upload (.part) terputus, dan berkas video sisa proyek yang telah dihapus.
                </p>
              </div>

              <button
                type="button"
                onClick={handleCleanup}
                disabled={isCleaning}
                className="px-4 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5 shrink-0 shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isCleaning ? 'Mengosongkan...' : '⚡ Optimasi Sekarang'}</span>
              </button>
            </div>

            <div className="pt-2 border-t border-neutral-800/80 flex flex-wrap gap-4 text-xs text-neutral-400">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cleanOrphanedFiles}
                  onChange={(e) => setCleanOrphanedFiles(e.target.checked)}
                  className="accent-lime-400"
                />
                <span className="text-neutral-300 font-medium">Hapus berkas video yatim piatu (tidak terhubung proyek)</span>
              </label>

              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={clearTranscriptCache}
                  onChange={(e) => setClearTranscriptCache(e.target.checked)}
                  className="accent-lime-400"
                />
                <span>Hapus juga cache transkrip audio SHA-256</span>
              </label>
            </div>
          </div>
        </div>

        {/* Save Footer */}
        <div className="bg-neutral-900 border border-neutral-800 rounded-md p-4 flex items-center justify-end">
          <button
            type="submit"
            disabled={isSaving || !isDirty}
            className="flex items-center justify-center gap-2 px-5 py-2 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded transition-colors cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
        </fieldset>
      </form>
    </div>
  );
};
