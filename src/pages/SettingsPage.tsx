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
  Globe,
} from 'lucide-react';
import { AppSettings, AspectRatio, BackendHealth, SubtitlePresetId } from '../types';
import { SUBTITLE_PRESETS } from '../data/demoData';
import { useNavigationGuard } from '../hooks/useNavigationGuard';
import { api } from '../services/api';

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
  const [backendUrl, setBackendUrl] = useState<string>(api.getBaseUrl() || '');
  const [formState, setFormState] = useState<AppSettings>(settings);
  const [clearTranscriptCache, setClearTranscriptCache] = useState(false);
  const [cleanOrphanedFiles, setCleanOrphanedFiles] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isCleaning, setIsCleaning] = useState(false);
  const [statusIsError, setStatusIsError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [testLoading, setTestLoading] = useState<Record<string, boolean>>({});
  const [testResult, setTestResult] = useState<Record<string, { success: boolean; latencyMs: number; message: string; modelUsed: string } | null>>({});

  const handleTestProvider = async (provider: string) => {
    setTestLoading((prev) => ({ ...prev, [provider]: true }));
    setTestResult((prev) => ({ ...prev, [provider]: null }));
    try {
      const apiKey = (formState as any)[`${provider}ApiKey`];
      const res = await api.testAIConnection({
        provider,
        apiKey,
      });
      setTestResult((prev) => ({ ...prev, [provider]: res }));
    } catch (err: any) {
      setTestResult((prev) => ({
        ...prev,
        [provider]: {
          success: false,
          latencyMs: 0,
          message: err.message || 'Koneksi gagal atau timed out',
          modelUsed: 'unknown',
        },
      }));
    } finally {
      setTestLoading((prev) => ({ ...prev, [provider]: false }));
    }
  };
  const isDirty = JSON.stringify(formState) !== JSON.stringify(settings);
  useNavigationGuard(isDirty || isSaving, 'Pengaturan belum tersimpan. Tinggalkan halaman dan buang perubahan?');

  useEffect(() => {
    setFormState(settings);
  }, [settings]);

  const handleSaveBackendUrl = async (urlToSave?: string) => {
    const target = (urlToSave !== undefined ? urlToSave : backendUrl).trim();
    api.setBaseUrl(target);
    setBackendUrl(target);
    setIsRefreshing(true);
    setStatusMessage(null);
    setStatusIsError(false);
    try {
      await onRefreshHealth();
      setStatusIsError(false);
      setStatusMessage(
        target
          ? `Server backend berhasil dihubungkan ke: ${target}`
          : 'Kembali menggunakan backend lokal default.'
      );
    } catch (err: any) {
      setStatusIsError(true);
      setStatusMessage(err.message || 'Gagal menghubungi server backend.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isLoading) return;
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

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8 min-w-0">
      <div className="border-b border-neutral-800/80 pb-6 space-y-1.5">
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-100">
          Pengaturan &amp; Konfigurasi Engine
        </h1>
        <p className="text-sm text-neutral-400 leading-relaxed">
          Kelola preset subtitle default, format video output, koneksi layanan Python FastAPI, pembersihan berkas sementara, dan status kapabilitas sistem.
        </p>
      </div>

      {statusMessage && (
        <div role={statusIsError ? 'alert' : 'status'} className={`p-4 bg-neutral-900/60 border rounded-xl flex items-center gap-3 text-xs font-mono ${statusIsError ? 'border-red-800 text-red-200' : 'border-lime-400/50 text-lime-400'}`}>
          {!statusIsError && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{statusMessage}</span>
        </div>
      )}

      {/* 0. Backend Server Connection Card (Crucial for Vercel & Remote Deployments) */}
      <div className="bg-neutral-900/60 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 space-y-5 shadow-sm backdrop-blur-sm ring-1 ring-lime-400/20">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-lime-400 shrink-0" />
              <h2 className="text-base font-bold text-neutral-100 tracking-tight">
                Koneksi Server Backend Klipin AI (Node.js &amp; FFmpeg Engine)
              </h2>
            </div>
            <p className="text-xs text-neutral-400 leading-relaxed">
              Tentukan alamat server backend Node.js + FFmpeg (misal: Cloudflare Tunnel atau domain backend Anda). Jika Anda membuka web ini dari Vercel, hubungkan URL tunnel di bawah ini agar pemrosesan video berjalan penuh.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono rounded-lg border ${
                health?.connected
                  ? 'bg-lime-950/60 border-lime-500/40 text-lime-400'
                  : 'bg-neutral-950 border-neutral-800 text-neutral-400'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  health?.connected ? 'bg-lime-400 animate-pulse' : 'bg-neutral-600'
                }`}
              />
              <span>{health?.connected ? 'Server Terhubung' : 'Mode Demo / Offline'}</span>
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-neutral-300">
            URL Server Backend Permanen (Cloud Run / VPS / Custom Domain)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={backendUrl}
              onChange={(e) => setBackendUrl(e.target.value)}
              placeholder="https://api.domain-anda.com (kosongkan untuk origin saat ini)"
              className="flex-1 px-4 py-2.5 text-xs font-mono bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
            />
            <button
              type="button"
              onClick={() => handleSaveBackendUrl()}
              disabled={isRefreshing}
              className="px-4 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 rounded-xl transition-colors cursor-pointer shrink-0 shadow-sm"
            >
              {isRefreshing ? 'Menghubungkan...' : 'Simpan & Hubungkan'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs font-mono">
            <span className="text-neutral-500">Shortcut cepat:</span>
            <button
              type="button"
              onClick={() => handleSaveBackendUrl(typeof window !== 'undefined' ? window.location.origin : '')}
              className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 hover:border-lime-400/50 text-neutral-300 hover:text-lime-400 cursor-pointer transition-colors"
            >
              🌐 Pakai Host Origin Saat Ini
            </button>
            {backendUrl && (
              <button
                type="button"
                onClick={() => handleSaveBackendUrl('')}
                className="px-2.5 py-1 rounded-lg bg-neutral-950 border border-neutral-800 hover:border-neutral-700 text-neutral-400 hover:text-white cursor-pointer transition-colors"
              >
                Reset ke Default
              </button>
            )}
          </div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-8">
        <fieldset disabled={isSaving} className="min-w-0 space-y-8">
        {/* Default Subtitle & Clip Preferences */}
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 space-y-6 shadow-sm backdrop-blur-sm">
          <h2 className="text-base font-bold text-neutral-100 tracking-tight">
            1. Preferensi Subtitle &amp; Format Output Default
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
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
                className="w-full px-4 py-2.5 text-xs bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              >
                {Object.keys(SUBTITLE_PRESETS).map((k) => (
                  <option key={k} value={k}>
                    {k.replace('_', ' ').toUpperCase()}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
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
                className="w-full px-4 py-2.5 text-xs bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              >
                <option value="9:16">9:16 Vertikal (1080x1920)</option>
                <option value="1:1">1:1 Persegi (1080x1080)</option>
                <option value="16:9">16:9 Landscape (1920x1080)</option>
                <option value="original">Rasio asli video</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
                Font Subtitle Utama
              </label>
              <select
                aria-label="Font subtitle utama"
                value={formState.defaultFontFamily}
                onChange={(e) =>
                  setFormState({ ...formState, defaultFontFamily: e.target.value })
                }
                className="w-full px-4 py-2.5 text-xs bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              >
                <option value="Plus Jakarta Sans">Plus Jakarta Sans (Tegas &amp; Modern)</option>
                <option value="JetBrains Mono">JetBrains Mono (Teknis)</option>
                <option value="Arial">Arial (Kompatibilitas Tinggi ASS)</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
                Bahasa Transkripsi
              </label>
              <input
                aria-label="Bahasa transkripsi"
                type="text"
                disabled
                value="Bahasa Indonesia (id-ID)"
                className="w-full px-4 py-2.5 text-xs bg-neutral-950/60 border border-neutral-800/80 rounded-xl text-neutral-400"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
                Warna Teks Default
              </label>
              <input
                aria-label="Warna teks default"
                type="color"
                value={formState.defaultPrimaryColor}
                onChange={(e) =>
                  setFormState({ ...formState, defaultPrimaryColor: e.target.value })
                }
                className="w-full h-10 bg-neutral-950 border border-neutral-800/80 rounded-xl p-1.5 cursor-pointer"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">
                Warna Highlight Karaoke Default
              </label>
              <input
                aria-label="Warna highlight karaoke default"
                type="color"
                value={formState.defaultHighlightColor}
                onChange={(e) =>
                  setFormState({ ...formState, defaultHighlightColor: e.target.value })
                }
                className="w-full h-10 bg-neutral-950 border border-neutral-800/80 rounded-xl p-1.5 cursor-pointer"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">Resolusi Output</label>
              <select value={formState.outputResolution} onChange={(event) => setFormState({ ...formState, outputResolution: event.target.value as AppSettings['outputResolution'] })} className="w-full px-4 py-2.5 bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 text-xs focus:outline-none focus:border-lime-400">
                <option value="1080p">1080p</option><option value="720p">720p</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-neutral-300">Ukuran Bagian Unggahan</label>
              <select value={formState.chunkSizeMb || 8} onChange={(event) => setFormState({ ...formState, chunkSizeMb: Number(event.target.value) })} className="w-full px-4 py-2.5 bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 text-xs focus:outline-none focus:border-lime-400">
                {[1, 2, 4, 8, 16].map((size) => <option key={size} value={size}>{size} MB</option>)}
              </select>
            </div>
          </div>
        </div>

        {/* Python FastAPI Service Configuration */}
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 space-y-6 shadow-sm backdrop-blur-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-base font-bold text-neutral-100 tracking-tight">
              2. Konfigurasi Layanan Pemrosesan Video (Python FastAPI &amp; FFmpeg)
            </h2>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing || formState.pythonBackendUrl !== settings.pythonBackendUrl}
              className="flex items-center gap-2 px-3.5 py-2 text-xs font-mono text-neutral-300 bg-neutral-950 border border-neutral-800 rounded-xl hover:text-white cursor-pointer self-start sm:self-auto transition-colors shadow-sm"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isRefreshing ? 'Memeriksa...' : 'Tes Koneksi'}</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-neutral-300">
              URL Base Layanan Python FastAPI (Default port 8085)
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
              className="w-full px-4 py-2.5 text-xs font-mono bg-neutral-950 border border-neutral-800/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
            />
          </div>
          {formState.pythonBackendUrl !== settings.pythonBackendUrl && <p className="text-xs text-amber-300">Simpan URL baru sebelum menguji koneksi.</p>}
          {health && !health.pythonBackendUrl && <p role="status" className="text-xs text-amber-300">{health.message}</p>}

          {health && (
            <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 text-xs font-mono space-y-2 text-neutral-300 leading-relaxed">
              <div>
                FFmpeg &amp; ffprobe Lokal:{' '}
                <span className={health.localFfmpegAvailable ? 'text-lime-400 font-semibold' : 'text-red-400'}>
                  {health.localFfmpegAvailable ? 'Tersedia' : 'Tidak ditemukan'}
                </span>{' '}
                {health.ffmpegVersion ? `(${health.ffmpegVersion})` : ''}
              </div>
              <div>
                faster-whisper (Python):{' '}
                <span className={health.fasterWhisperAvailable ? 'text-lime-400 font-semibold' : 'text-amber-400'}>
                  {health.fasterWhisperAvailable
                    ? 'Terinstal & Siap (Mendukung Segmented Audio 1–3+ Jam)'
                    : 'Belum Terinstal (Membutuhkan pip install faster-whisper)'}
                </span>
              </div>
              <div>
                Server Python FastAPI Eksternal:{' '}
                <span
                  className={
                    health.pythonServiceReachable ? 'text-lime-400 font-semibold' : 'text-amber-400'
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
                <span className={health.geminiConfigured ? 'text-lime-400 font-semibold' : 'text-neutral-400'}>
                  {health.geminiConfigured
                    ? 'Aktif (GEMINI_API_KEY Terkonfigurasi)'
                    : 'Tidak Aktif (Menggunakan Rule-Based Deterministik)'}
                </span>
              </div>
              {health.storageConfig && (
                <>
                  <div className="pt-3 mt-2 border-t border-neutral-800/80 text-lime-400 font-bold font-sans">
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
          <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3 text-xs leading-relaxed">
            <h3 className="font-semibold text-neutral-200 text-sm">
              Matriks Kapabilitas Sistem (Siap Pakai vs Setup Eksternal)
            </h3>
            <div className="space-y-2 text-neutral-400">
              <div>
                <strong className="text-lime-400 font-mono">[SIAP PAKAI]</strong> Validasi Magic Bytes Unggahan, Proteksi SSRF URL, Ekstraksi Metadata <code className="text-neutral-300">ffprobe</code>, Ekstraksi Audio WAV 16kHz, Deteksi Kalimat Utuh Deterministik, Generator Subtitle <code className="text-neutral-300">.ASS</code> Karaoke &amp; <code className="text-neutral-300">.SRT</code>, serta Rendering/Reframing MP4 (<code className="text-neutral-300">9:16</code>, <code className="text-neutral-300">1:1</code>, <code className="text-neutral-300">16:9</code>) dengan <code className="text-neutral-300">FFmpeg</code>.
              </div>
              <div>
                <strong className="text-amber-400 font-mono">[SETUP EKSTERNAL]</strong> Transkripsi Speech-to-Text Otomatis membutuhkan instalasi <code className="text-neutral-300">pip install faster-whisper</code> (beserta unduhan bobot model Whisper) ATAU variabel lingkungan <code className="text-neutral-300">GEMINI_API_KEY</code> di sisi server. Tanpa keduanya, pekerjaan transkripsi video baru akan gagal secara transparan tanpa memalsukan transkrip.
              </div>
            </div>
          </div>

          <details className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-4 space-y-3 group cursor-pointer">
            <summary className="flex items-center gap-2 text-xs font-mono text-lime-400 select-none font-semibold">
              <Terminal className="w-4 h-4" />
              <span>Instruksi Menjalankan Worker Python Terpisah (Opsional) ▾</span>
            </summary>
            <pre className="text-xs font-mono text-neutral-400 overflow-x-auto leading-relaxed pt-3 border-t border-neutral-800/80 mt-3">
{`# 1. Instal dependensi Python
pip install -r backend_python/requirements.txt

# 2. Jalankan layanan FastAPI pada port 8085
python3 -m uvicorn backend_python.main:app --host 0.0.0.0 --port 8085`}
            </pre>
          </details>
        </div>

        {/* 3. AI Cloud Keys (BYOK - Bring Your Own Key) */}
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 space-y-6 shadow-sm backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Key className="w-5 h-5 text-lime-400" />
              <h2 className="text-base font-bold text-neutral-100 tracking-tight">
                3. Kunci API AI Cloud (BYOK - Bring Your Own Key)
              </h2>
            </div>
            <span className="text-xs font-mono px-2.5 py-1 rounded-md bg-lime-950/60 text-lime-400 border border-lime-800/40">
              Opsional · Zero Cost Tier
            </span>
          </div>

          <p className="text-xs text-neutral-400 leading-relaxed">
            Klipin AI dirancang mandiri tanpa ketergantungan wajib pada cloud. Namun untuk kecepatan transkripsi kilat (video 30 menit selesai dalam ~10 detik) dan kurasi AI otomatis terbaik, Anda dapat memasukkan kunci API Anda sendiri. Kunci disimpan aman di database lokal dan diteruskan ke worker via environment variable tanpa melalui server pihak ketiga.
          </p>

          <div className="space-y-4 pt-1">
            {/* Free-Only Mode Guard */}
            <div className="bg-neutral-950/80 border border-lime-500/30 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-lime-400"></span>
                    <label className="text-xs font-bold text-neutral-100 uppercase tracking-wide">
                      Mode FREE-ONLY (Hemat Biaya - Prioritas Model Gratis)
                    </label>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-lime-500/10 text-lime-400 border border-lime-500/30">
                      100% BEBAS BIAYA
                    </span>
                  </div>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    Saat mode ini aktif, Klipin AI secara ketat HANYA memanggil model AI gratis (seperti Groq Developer Tier, model OpenRouter berakhiran <code className="text-lime-300">:free</code>, atau Google AI Studio free quota). Sistem menolak penggunaan model berbayar secara sembunyi-sembunyi agar saldo Anda 100% aman.
                  </p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer flex-shrink-0 self-start sm:self-center">
                  <input
                    type="checkbox"
                    checked={formState.freeOnlyAiMode ?? true}
                    onChange={(e) => setFormState({ ...formState, freeOnlyAiMode: e.target.checked })}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-neutral-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-neutral-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-lime-500"></div>
                </label>
              </div>
            </div>

            {/* Preferred AI Provider */}
            <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3">
              <label className="text-xs font-semibold text-neutral-200 block">
                Provider AI Utama (AI Orchestrator &amp; Assistant)
              </label>
              <select
                value={formState.preferredAiProvider || 'groq'}
                onChange={(e) => setFormState({ ...formState, preferredAiProvider: e.target.value as any })}
                className="w-full px-4 py-2.5 text-xs bg-neutral-900 border border-neutral-700/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              >
                <option value="groq">Groq Cloud (Default - Super Cepat &amp; LLaMA 3.3 70B Versatile)</option>
                <option value="openrouter">OpenRouter API (Koleksi Model Gratis :free &amp; Variatif)</option>
                <option value="gemini">Google Gemini AI (Multimodal &amp; Gemini 2.5 Flash)</option>
                <option value="custom">Custom / Local LLM (Ollama / vLLM OpenAI-Compatible)</option>
              </select>
            </div>

            {/* Custom Local Endpoint */}
            {formState.preferredAiProvider === 'custom' && (
              <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-semibold text-neutral-200">
                    Endpoint LLM Lokal / Mandiri
                  </label>
                  <button
                    type="button"
                    onClick={() => handleTestProvider('custom')}
                    disabled={testLoading['custom']}
                    className="text-xs text-lime-400 hover:text-lime-300 font-medium flex items-center gap-1.5"
                  >
                    {testLoading['custom'] && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                    Uji Koneksi Local
                  </button>
                </div>
                <input
                  type="text"
                  value={formState.customAiEndpoint || ''}
                  onChange={(e) => setFormState({ ...formState, customAiEndpoint: e.target.value })}
                  placeholder="http://127.0.0.1:11434/v1/chat/completions"
                  className="w-full px-4 py-2.5 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
                />
                {testResult['custom'] && (
                  <div className={`p-2.5 rounded-lg text-xs font-mono flex items-center justify-between ${testResult['custom'].success ? 'bg-lime-950/40 border border-lime-800/40 text-lime-300' : 'bg-red-950/40 border border-red-800/40 text-red-300'}`}>
                    <span>{testResult['custom'].message}</span>
                    {testResult['custom'].success && <span>{testResult['custom'].latencyMs}ms</span>}
                  </div>
                )}
              </div>
            )}

            {/* Groq Cloud */}
            <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <label className="text-xs font-semibold text-neutral-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-lime-400 animate-pulse"></span>
                  Groq Cloud API Key (Whisper-large-v3 ~300x Real-time &amp; LLaMA 3.3 70B)
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTestProvider('groq')}
                    disabled={testLoading['groq']}
                    className="text-xs text-lime-400 hover:text-lime-300 font-medium flex items-center gap-1"
                  >
                    {testLoading['groq'] && <RefreshCw className="w-3 h-3 animate-spin" />}
                    Uji Koneksi
                  </button>
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-lime-400 hover:underline flex items-center gap-1 font-medium"
                  >
                    Dapatkan Kunci Gratis ↗
                  </a>
                </div>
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
                className="w-full px-4 py-2.5 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              />
              {testResult['groq'] && (
                <div className={`p-2.5 rounded-lg text-xs font-mono flex items-center justify-between ${testResult['groq'].success ? 'bg-lime-950/40 border border-lime-800/40 text-lime-300' : 'bg-red-950/40 border border-red-800/40 text-red-300'}`}>
                  <span>{testResult['groq'].message} ({testResult['groq'].modelUsed})</span>
                  {testResult['groq'].success && <span>{testResult['groq'].latencyMs}ms</span>}
                </div>
              )}
              <p className="text-xs text-neutral-400 leading-relaxed">
                ⭐ Rekomendasi Utama: Free tier Groq memberikan kuota transkripsi audio Whisper-large-v3 berkecepatan tinggi (~300x realtime) dan inferensi cepat LLaMA 3.3 70B.
              </p>
            </div>

            {/* OpenRouter API */}
            <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <label className="text-xs font-semibold text-neutral-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-cyan-400"></span>
                  OpenRouter API Key (Akses Model Gratis :free LLaMA, Gemini, DeepSeek, Qwen)
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTestProvider('openrouter')}
                    disabled={testLoading['openrouter']}
                    className="text-xs text-lime-400 hover:text-lime-300 font-medium flex items-center gap-1"
                  >
                    {testLoading['openrouter'] && <RefreshCw className="w-3 h-3 animate-spin" />}
                    Uji Koneksi
                  </button>
                  <a
                    href="https://openrouter.ai/keys"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-lime-400 hover:underline flex items-center gap-1 font-medium"
                  >
                    Dapatkan Kunci di openrouter.ai ↗
                  </a>
                </div>
              </div>
              <input
                aria-label="OpenRouter API Key"
                autoComplete="off"
                type="password"
                value={formState.openrouterApiKey || ''}
                onChange={(e) =>
                  setFormState({ ...formState, openrouterApiKey: e.target.value })
                }
                placeholder="sk-or-v1-..."
                className="w-full px-4 py-2.5 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              />
              {testResult['openrouter'] && (
                <div className={`p-2.5 rounded-lg text-xs font-mono flex items-center justify-between ${testResult['openrouter'].success ? 'bg-lime-950/40 border border-lime-800/40 text-lime-300' : 'bg-red-950/40 border border-red-800/40 text-red-300'}`}>
                  <span>{testResult['openrouter'].message} ({testResult['openrouter'].modelUsed})</span>
                  {testResult['openrouter'].success && <span>{testResult['openrouter'].latencyMs}ms</span>}
                </div>
              )}
              <p className="text-xs text-neutral-400 leading-relaxed">
                Membuka akses ke beragam variasi model AI open-source tier :free untuk orchestrator intent reasoning dan pembuatan caption tanpa dipungut biaya.
              </p>
            </div>

            {/* Google Gemini */}
            <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <label className="text-xs font-semibold text-neutral-200 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-400"></span>
                  Google Gemini API Key (Gemini 2.5 Flash / Multimodal Video)
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => handleTestProvider('gemini')}
                    disabled={testLoading['gemini']}
                    className="text-xs text-lime-400 hover:text-lime-300 font-medium flex items-center gap-1"
                  >
                    {testLoading['gemini'] && <RefreshCw className="w-3 h-3 animate-spin" />}
                    Uji Koneksi
                  </button>
                  <a
                    href="https://aistudio.google.com/app/apikey"
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-lime-400 hover:underline flex items-center gap-1 font-medium"
                  >
                    Dapatkan Kunci di aistudio.google.com ↗
                  </a>
                </div>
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
                className="w-full px-4 py-2.5 text-xs font-mono bg-neutral-900 border border-neutral-700/80 rounded-xl text-neutral-100 focus:outline-none focus:border-lime-400"
              />
              {testResult['gemini'] && (
                <div className={`p-2.5 rounded-lg text-xs font-mono flex items-center justify-between ${testResult['gemini'].success ? 'bg-lime-950/40 border border-lime-800/40 text-lime-300' : 'bg-red-950/40 border border-red-800/40 text-red-300'}`}>
                  <span>{testResult['gemini'].message} ({testResult['gemini'].modelUsed})</span>
                  {testResult['gemini'].success && <span>{testResult['gemini'].latencyMs}ms</span>}
                </div>
              )}
              <p className="text-xs text-neutral-400 leading-relaxed">
                Digunakan untuk fallback transkripsi multimodal langsung dan generator judul/caption media sosial otomatis di halaman Workspace.
              </p>
            </div>
          </div>
        </div>

        {/* 4. Storage & Cache Management */}
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-6 sm:p-7 space-y-6 shadow-sm backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <HardDrive className="w-5 h-5 text-lime-400" />
              <h2 className="text-base font-bold text-neutral-100 tracking-tight">
                4. Manajemen Penyimpanan &amp; Optimasi Ruang Disk
              </h2>
            </div>
            <span className="text-xs font-mono px-3 py-1 rounded-md bg-emerald-950/60 text-emerald-400 border border-emerald-800/40 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Enteng &amp; Otomatis</span>
            </span>
          </div>

          <p className="text-xs text-neutral-400 leading-relaxed">
            Klipin AI dirancang hemat ruang disk. Anda dapat memantau penggunaan ruang penyimpanan, membersihkan berkas video yatim piatu (berkas lama dari proyek yang sudah dihapus), dan mengosongkan cache transkrip audio sementara dengan sekali klik.
          </p>

          {/* Storage Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1">
            <div className="bg-neutral-950/80 border border-neutral-800/80 p-4 rounded-xl space-y-1">
              <span className="text-xs text-neutral-500 block uppercase font-mono tracking-wider font-semibold">Ruang Bebas</span>
              <span className="text-base font-bold text-lime-400 tabular-nums block">
                {health?.storageConfig?.freeDiskGb ?? 0} GB
              </span>
              <span className="text-xs text-neutral-400 block">Sisa di sistem host</span>
            </div>

            <div className="bg-neutral-950/80 border border-neutral-800/80 p-4 rounded-xl space-y-1">
              <span className="text-xs text-neutral-500 block uppercase font-mono tracking-wider font-semibold">Total Terpakai</span>
              <span className="text-base font-bold text-neutral-200 tabular-nums block">
                {(((health?.storageConfig?.usedStorageBytes ?? 0) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-xs text-neutral-400 block">Seluruh aset Klipin AI</span>
            </div>

            <div className="bg-neutral-950/80 border border-neutral-800/80 p-4 rounded-xl space-y-1">
              <span className="text-xs text-neutral-500 block uppercase font-mono tracking-wider font-semibold">Video &amp; Klip</span>
              <span className="text-base font-bold text-neutral-300 tabular-nums block">
                {((((health?.storageConfig?.uploadsBytes ?? 0) + (health?.storageConfig?.clipsBytes ?? 0)) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-xs text-neutral-400 block">MP4 + WebM aktif</span>
            </div>

            <div className="bg-neutral-950/80 border border-neutral-800/80 p-4 rounded-xl space-y-1">
              <span className="text-xs text-neutral-500 block uppercase font-mono tracking-wider font-semibold">Berkas Yatim</span>
              <span className={`text-base font-bold tabular-nums block ${(health?.storageConfig?.orphanedBytes || 0) > 0 ? 'text-amber-400' : 'text-neutral-400'}`}>
                {(((health?.storageConfig?.orphanedBytes ?? 0) / (1024 * 1024)).toFixed(1))} MB
              </span>
              <span className="text-xs text-neutral-400 block">
                {health?.storageConfig?.orphanedCount ?? 0} berkas siap dibersihkan
              </span>
            </div>
          </div>

          {/* Cleanup Actions */}
          <div className="bg-neutral-950/80 border border-neutral-800/80 rounded-xl p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-neutral-200">Optimasi &amp; Kosongkan Ruang Disk</h4>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Hapus berkas sementara, potongan upload (.part) terputus, dan berkas video sisa proyek yang telah dihapus.
                </p>
              </div>

              <button
                type="button"
                onClick={handleCleanup}
                disabled={isCleaning}
                className="px-5 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2 shrink-0 shadow-sm shadow-lime-400/20"
              >
                <Sparkles className="w-4 h-4" />
                <span>{isCleaning ? 'Mengosongkan...' : '⚡ Optimasi Sekarang'}</span>
              </button>
            </div>

            <div className="pt-3 border-t border-neutral-800/80 flex flex-wrap gap-5 text-xs text-neutral-400">
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={cleanOrphanedFiles}
                  onChange={(e) => setCleanOrphanedFiles(e.target.checked)}
                  className="accent-lime-400 w-4 h-4 rounded"
                />
                <span className="text-neutral-200 font-medium">Hapus berkas video yatim piatu (tidak terhubung proyek)</span>
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={clearTranscriptCache}
                  onChange={(e) => setClearTranscriptCache(e.target.checked)}
                  className="accent-lime-400 w-4 h-4 rounded"
                />
                <span className="text-neutral-300">Hapus juga cache transkrip audio SHA-256</span>
              </label>
            </div>
          </div>
        </div>

        {/* Save Footer */}
        <div className="bg-neutral-900/40 border border-neutral-800/80 rounded-2xl p-5 flex items-center justify-end shadow-sm">
          <button
            type="submit"
            disabled={isSaving || !isDirty}
            className="flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-semibold text-neutral-950 bg-lime-400 hover:bg-lime-300 disabled:opacity-50 rounded-xl transition-all cursor-pointer shadow-sm shadow-lime-400/20"
          >
            <Save className="w-4 h-4" />
            <span>{isSaving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
        </fieldset>
      </form>
    </div>
  );
};
