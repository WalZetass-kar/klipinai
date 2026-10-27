/**
 * Klipin AI - Typed API Client with Resumable Chunked Large File Upload (up to 10 GB)
 */

import {
  AppSettings,
  AspectRatio,
  BackendHealth,
  ClipCandidate,
  ContentStyle,
  CreativeAngle,
  PlatformSetupChecklist,
  Project,
  PublishingJob,
  SocialAccount,
  SocialContentMetadata,
  SocialOAuthCredentials,
  SocialOAuthCredentialsStatus,
  SocialPlatform,
  SplitManifest,
  SplitMode,
  StorageConfigInfo,
  SubtitlePresetId,
  TranscriptSegment,
  UploadSessionStatus,
  WatermarkConfig,
  CropMode,
  AudioMixConfig,
  BRollConfig,
  AiHookOption,
  CampaignBrief,
  ClipComplianceReport,
  ComplianceCheckResult,
} from '../types';

export interface ProjectCreationOptions {
  splitMode?: SplitMode;
  targetSegmentDuration?: number;
  alignToSentences?: boolean;
  preserveOriginalFormat?: boolean;
  burnSubtitles?: boolean;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
  cropMode?: CropMode;
  hookConfig?: any;
  watermark?: WatermarkConfig;
  normalizeAudio?: boolean;
  autoRenderAllClips?: boolean;
  audioEnhance?: boolean;
  audioMix?: AudioMixConfig;
  brollConfig?: BRollConfig;
  clipperNotes?: string;
  campaignBriefId?: string;
}

export interface UploadProgressInfo {
  phase?: 'uploading' | 'finalizing';
  percent: number;
  uploadedBytes: number;
  totalBytes: number;
  currentChunk: number;
  totalChunks: number;
  chunkSizeMb: number;
  speedBps: number;
  etaSeconds: number | null;
  resumedFromChunk: number;
  isPaused: boolean;
  retryAttempt: number;
  uploadId: string;
}

export interface UploadControlHandle {
  pause: () => void;
  resume: () => void;
  cancel: () => Promise<void>;
  isPaused: () => boolean;
  isCancelled: () => boolean;
  getUploadId: () => string;
}

function formatFileReadError(err: any, filename: string): Error {
  const name = String(err?.name || '');
  const msg = String(err?.message || '');
  if (
    name === 'NotReadableError' ||
    msg.toLowerCase().includes('could not be read') ||
    msg.toLowerCase().includes('permission problems')
  ) {
    return new Error(
      `Izin baca berkas "${filename}" telah kedaluwarsa di browser (NotReadableError). Hal ini biasanya terjadi jika berkas dipilih dari penyimpanan Cloud atau aplikasi berpindah tab terlalu lama. Silakan klik "Ganti berkas video" lalu pilih kembali berkas dari penyimpanan lokal perangkat Anda.`
    );
  }
  return err instanceof Error ? err : new Error(msg || 'Gagal membaca berkas video.');
}

function getFileSessionKey(file: File, chunkSizeBytes: number): string {
  return `klipin_upload_v2_${file.name}_${file.size}_${file.lastModified}_${chunkSizeBytes}`;
}

async function parseJsonResponse<T>(
  res: Response,
  defaultErrorMessage = 'Permintaan gagal'
): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    if (
      contentType.includes('text/html') ||
      res.status === 404 ||
      res.status === 502 ||
      res.status === 503
    ) {
      throw new Error(
        `Backend server belum terhubung atau sedang offline (menerima respons HTML / status ${res.status}). Pastikan backend server aktif.`
      );
    }
    throw new Error(`Respons server bukan format JSON yang valid (${contentType || 'tipe kosong'})`);
  }

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error(errBody.error || `${defaultErrorMessage} (${res.status})`);
  }

  try {
    return await res.json();
  } catch {
    throw new Error('Gagal memproses data JSON dari server.');
  }
}

function sanitizeBaseUrl(url?: string | null): string {
  if (!url) return '';
  return String(url)
    .trim()
    .replace(/%20/gi, '')
    .replace(/[\s\r\n\t]+$/, '')
    .replace(/\/+$/, '');
}

export class ApiClient {
  private baseUrl: string;
  private authToken: string = '';

  constructor(baseUrl = '') {
    const envUrl = typeof import.meta !== 'undefined' ? (import.meta as any).env?.VITE_API_URL : '';
    const storedUrl = typeof window !== 'undefined' ? localStorage.getItem('klipin_backend_url') : '';
    this.baseUrl = sanitizeBaseUrl(baseUrl || storedUrl || envUrl || '');
    this.authToken = typeof window !== 'undefined' ? localStorage.getItem('klipin_auth_token') || '' : '';
    if (typeof window !== 'undefined' && storedUrl && storedUrl !== this.baseUrl) {
      if (this.baseUrl) {
        localStorage.setItem('klipin_backend_url', this.baseUrl);
      } else {
        localStorage.removeItem('klipin_backend_url');
      }
    }
  }

  setAuthToken(token: string) {
    this.authToken = token;
    if (typeof window !== 'undefined') {
      if (token) {
        localStorage.setItem('klipin_auth_token', token);
      } else {
        localStorage.removeItem('klipin_auth_token');
      }
    }
  }

  getAuthToken(): string {
    if (!this.authToken && typeof window !== 'undefined') {
      this.authToken = localStorage.getItem('klipin_auth_token') || '';
    }
    return this.authToken;
  }

  async ensureSession(forceRefresh = false): Promise<string> {
    if (this.authToken && !forceRefresh) return this.authToken;
    try {
      const res = await fetch(`${this.baseUrl}/api/auth/session`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.token) {
          this.setAuthToken(data.token);
          return data.token;
        }
      }
    } catch {}
    return this.authToken;
  }

  async authFetch(url: string, init: RequestInit = {}): Promise<Response> {
    let token = this.getAuthToken();
    if (!token && !url.includes('/api/auth/')) {
      await this.ensureSession();
      token = this.getAuthToken();
    }
    const headers = new Headers(init.headers || {});
    if (token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    let res = await fetch(url, { ...init, headers });
    if (res.status === 401 && !url.includes('/api/auth/')) {
      const refreshedToken = await this.ensureSession(true);
      if (refreshedToken) {
        headers.set('Authorization', `Bearer ${refreshedToken}`);
        res = await fetch(url, { ...init, headers });
      }
    }
    return res;
  }

  setBaseUrl(url: string) {
    this.baseUrl = sanitizeBaseUrl(url);
    if (typeof window !== 'undefined') {
      if (this.baseUrl) {
        localStorage.setItem('klipin_backend_url', this.baseUrl);
      } else {
        localStorage.removeItem('klipin_backend_url');
      }
    }
  }

  getBaseUrl(): string {
    return this.baseUrl;
  }

  async checkBackendHealth(): Promise<BackendHealth> {
    const res = await fetch(`${this.baseUrl}/api/backend-health`);
    return parseJsonResponse<BackendHealth>(res, 'Gagal memeriksa status backend');
  }

  async getStorageStatus(): Promise<StorageConfigInfo> {
    const res = await this.authFetch(`${this.baseUrl}/api/storage/status`);
    return parseJsonResponse<StorageConfigInfo>(res, 'Gagal memuat status penyimpanan');
  }

  async listProjects(): Promise<Project[]> {
    const res = await this.authFetch(`${this.baseUrl}/api/projects`);
    return parseJsonResponse<Project[]>(res, 'Gagal memuat daftar proyek');
  }

  async getProject(projectId: string): Promise<Project> {
    const res = await this.authFetch(`${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}`);
    return parseJsonResponse<Project>(res, 'Gagal memuat proyek');
  }

  async planAutoSplit(params: {
    sourceDuration: number;
    targetSegmentDuration: number;
    alignToSentences?: boolean;
    preserveOriginalFormat?: boolean;
    segments?: TranscriptSegment[];
  }): Promise<SplitManifest> {
    const res = await this.authFetch(`${this.baseUrl}/api/auto-split/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menghitung estimasi segmen Auto Split');
    }
    return data;
  }

  async getProjectManifest(projectId: string): Promise<SplitManifest> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/manifest`
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Manifest belum tersedia');
    }
    return data;
  }

  async initUploadSession(params: {
    uploadId?: string;
    filename: string;
    totalSizeBytes: number;
    chunkSizeBytes: number;
    mimeType?: string;
  }, signal?: AbortSignal): Promise<UploadSessionStatus> {
    const res = await this.authFetch(`${this.baseUrl}/api/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Gagal menginisialisasi sesi unggahan (${res.status})`);
    }
    return data;
  }

  async getUploadSessionStatus(uploadId: string): Promise<UploadSessionStatus> {
    const res = await this.authFetch(`${this.baseUrl}/api/uploads/${encodeURIComponent(uploadId)}/status`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Sesi unggahan tidak ditemukan (${res.status})`);
    }
    return data;
  }

  async cancelUploadSession(uploadId: string): Promise<{ freedBytes: number }> {
    const res = await this.authFetch(`${this.baseUrl}/api/uploads/${encodeURIComponent(uploadId)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({ freedBytes: 0 }));
    if (!res.ok) throw new Error(data.error || 'Gagal membersihkan sesi unggahan.');
    return data;
  }

  async uploadVideoProject(
    params: {
      file: File;
      title: string;
      targetAspectRatio: AspectRatio;
      targetDurationRange: '15-30' | '30-60' | '60-90';
      subtitlePreset: SubtitlePresetId;
      chunkSizeMb?: number;
      signal?: AbortSignal;
      onControlReady?: (handle: UploadControlHandle) => void;
      onProgress?: (info: UploadProgressInfo) => void;
    } & ProjectCreationOptions
  ): Promise<Project> {
    const configuredChunkMb = Math.min(16, Math.max(1, Math.round(params.chunkSizeMb || 8)));
    const CHUNK_SIZE = configuredChunkMb * 1024 * 1024; // Default 8 MB per chunk (configurable 8-16 MB)
    const totalBytes = params.file.size;

    if (totalBytes <= 0) {
      throw new Error('Berkas video kosong (0 byte).');
    }

    // Eagerly verify that the browser holds read permission on the first 64 bytes only (never loads full file in memory)
    try {
      await params.file.slice(0, Math.min(64, totalBytes)).arrayBuffer();
    } catch (readErr: any) {
      throw formatFileReadError(readErr, params.file.name);
    }

    const sessionKey = getFileSessionKey(params.file, CHUNK_SIZE);
    let savedUploadId: string | undefined;
    try {
      savedUploadId = sessionStorage.getItem(sessionKey) || undefined;
    } catch {}

    // Initialize or resume upload session on the backend (also validates disk space & max upload limit)
    params.signal?.throwIfAborted();
    const session = await this.initUploadSession({
      uploadId: savedUploadId,
      filename: params.file.name,
      totalSizeBytes: totalBytes,
      chunkSizeBytes: CHUNK_SIZE,
      mimeType: params.file.type || 'video/mp4',
    }, params.signal);

    const uploadId = session.uploadId;
    const totalChunks = Math.max(1, session.totalChunks || Math.ceil(totalBytes / CHUNK_SIZE));
    const completedSet = new Set<number>((session.completedChunks ?? session.receivedChunks ?? [])
      .filter((index) => Number.isInteger(index) && index >= 0 && index < totalChunks));
    const resumedFromChunk = completedSet.size;

    try {
      sessionStorage.setItem(sessionKey, uploadId);
    } catch {}

    let paused = false;
    let cancelled = false;
    let finalizing = false;
    let settled = false;
    let activeAbortController: AbortController | null = null;
    let resumeResolvers: Array<() => void> = [];

    const notifyWaiters = () => {
      const resolvers = resumeResolvers;
      resumeResolvers = [];
      resolvers.forEach((r) => r());
    };

    const waitIfPaused = async () => {
      while (paused && !cancelled && !params.signal?.aborted) {
        await new Promise<void>((resolve) => {
          resumeResolvers.push(resolve);
        });
      }
      params.signal?.throwIfAborted();
      if (cancelled) {
        throw new Error('Unggahan dibatalkan oleh pengguna.');
      }
    };

    let currentUploadedBytes = 0;
    for (const doneIdx of completedSet) {
      const s = doneIdx * CHUNK_SIZE;
      const e = Math.min(totalBytes, s + CHUNK_SIZE);
      currentUploadedBytes += Math.max(0, e - s);
    }

    let currentChunkIndex = resumedFromChunk;
    let lastSpeedBps = 0;
    let sessionBytesSent = 0;
    let sessionActiveMs = 0;

    const emitProgress = (retryAttempt = 0) => {
      const pct = Math.min(99, Math.round((currentUploadedBytes / totalBytes) * 100));
      const remainingBytes = Math.max(0, totalBytes - currentUploadedBytes);
      const etaSeconds =
        lastSpeedBps > 0 ? Math.max(1, Math.round(remainingBytes / lastSpeedBps)) : null;

      params.onProgress?.({
        percent: pct,
        uploadedBytes: currentUploadedBytes,
        totalBytes,
        currentChunk: currentChunkIndex,
        totalChunks,
        chunkSizeMb: configuredChunkMb,
        speedBps: lastSpeedBps,
        etaSeconds,
        resumedFromChunk,
        isPaused: paused,
        retryAttempt,
        uploadId,
        phase: finalizing ? 'finalizing' : 'uploading',
      });
    };

    const controlHandle: UploadControlHandle = {
      pause: () => {
        if (!paused && !cancelled && !finalizing && !settled) {
          paused = true;
          if (activeAbortController) {
            activeAbortController.abort('PAUSED');
          }
          emitProgress(0);
        }
      },
      resume: () => {
        if (paused && !cancelled && !settled) {
          paused = false;
          notifyWaiters();
          emitProgress(0);
        }
      },
      cancel: async () => {
        if (finalizing || settled) throw new Error('Penggabungan sudah dimulai atau unggahan sudah berakhir. Tunggu hasil server.');
        if (!cancelled) {
          cancelled = true;
          paused = false;
          if (activeAbortController) {
            activeAbortController.abort('CANCELLED');
          }
          notifyWaiters();
          await this.cancelUploadSession(uploadId);
          try {
            sessionStorage.removeItem(sessionKey);
          } catch {}
        }
      },
      isPaused: () => paused,
      isCancelled: () => cancelled,
      getUploadId: () => uploadId,
    };

    params.onControlReady?.(controlHandle);
    emitProgress(0);
    const abortActive = () => {
      activeAbortController?.abort();
      notifyWaiters();
    };
    params.signal?.addEventListener('abort', abortActive, { once: true });

    try {
    const arrayBufferToBase64 = (buf: ArrayBuffer): string => {
      const bytes = new Uint8Array(buf);
      let binary = '';
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode(...bytes.subarray(i, i + step));
      }
      return btoa(binary);
    };

    for (let idx = 0; idx < totalChunks; idx++) {
      if (completedSet.has(idx)) {
        continue;
      }

      await waitIfPaused();

      const start = idx * CHUNK_SIZE;
      const end = Math.min(totalBytes, start + CHUNK_SIZE);
      const chunkByteLen = end - start;

      // Read ONLY the active chunk slice into memory right before sending (keeps memory footprint <= 8-16 MB)
      let chunkArrayBuffer: ArrayBuffer;
      try {
        chunkArrayBuffer = await params.file.slice(start, end).arrayBuffer();
      } catch (sliceErr: any) {
        throw formatFileReadError(sliceErr, params.file.name);
      }

      const memoryChunkBlob = new Blob([chunkArrayBuffer], {
        type: params.file.type || 'video/mp4',
      });

      const query = new URLSearchParams({
        uploadId,
        chunkIndex: String(idx),
        totalChunks: String(totalChunks),
        chunkSizeBytes: String(CHUNK_SIZE),
        totalSizeBytes: String(totalBytes),
        filename: params.file.name,
      });

      let chunkSuccess = false;
      let lastChunkError: Error | null = null;

      for (let attempt = 0; attempt < 4; attempt++) {
        await waitIfPaused();

        if (attempt > 0) {
          emitProgress(attempt);
        }

        const chunkStartWall = performance.now();
        activeAbortController = new AbortController();

        try {
          let chunkRes: Response;
          if (attempt < 3) {
            const chunkForm = new FormData();
            chunkForm.append('uploadId', uploadId);
            chunkForm.append('chunkIndex', String(idx));
            chunkForm.append('totalChunks', String(totalChunks));
            chunkForm.append('chunkSizeBytes', String(CHUNK_SIZE));
            chunkForm.append('totalSizeBytes', String(totalBytes));
            chunkForm.append('filename', params.file.name);
            chunkForm.append('chunk', memoryChunkBlob, params.file.name);

            chunkRes = await this.authFetch(
              `${this.baseUrl}/api/projects/upload-chunk?${query.toString()}`,
              {
                method: 'POST',
                body: chunkForm,
                signal: activeAbortController.signal,
              }
            );
          } else {
            // Fallback attempt 4: base64 JSON payload if reverse-proxy resets binary multipart streams
            const chunkBase64 = arrayBufferToBase64(chunkArrayBuffer);
            chunkRes = await this.authFetch(
              `${this.baseUrl}/api/projects/upload-chunk?${query.toString()}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  uploadId,
                  chunkIndex: idx,
                  totalChunks,
                  chunkSizeBytes: CHUNK_SIZE,
                  totalSizeBytes: totalBytes,
                  filename: params.file.name,
                  chunkBase64,
                }),
                signal: activeAbortController.signal,
              }
            );
          }

          const chunkData = await chunkRes.json().catch(() => ({}));
          if (!chunkRes.ok) {
            throw new Error(
              chunkData.error ||
                `Gagal mengunggah bagian ${idx + 1}/${totalChunks} (Status ${chunkRes.status})`
            );
          }

          const elapsedMs = Math.max(10, performance.now() - chunkStartWall);
          sessionBytesSent += chunkByteLen;
          sessionActiveMs += elapsedMs;
          lastSpeedBps = Math.round((sessionBytesSent / sessionActiveMs) * 1000);

          chunkSuccess = true;
          break;
        } catch (err: any) {
          params.signal?.throwIfAborted();
          if (cancelled) {
            throw new Error('Unggahan dibatalkan oleh pengguna.');
          }
          if (paused || activeAbortController?.signal.aborted) {
            // User paused mid-chunk; wait until resumed and retry the same chunk without counting as failure
            await waitIfPaused();
            attempt--;
            continue;
          }
          lastChunkError = err instanceof Error ? err : new Error(String(err));
          if (attempt < 3) {
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        } finally {
          activeAbortController = null;
        }
      }

      if (!chunkSuccess) {
        throw new Error(
          lastChunkError?.message ||
            `Gagal mengunggah bagian ${idx + 1}/${totalChunks}. Anda dapat menekan tombol Unggah lagi untuk melanjutkan dari bagian terakhir.`
        );
      }

      completedSet.add(idx);
      currentUploadedBytes = Math.min(totalBytes, currentUploadedBytes + chunkByteLen);
      currentChunkIndex = completedSet.size;
      emitProgress(0);
    }

    await waitIfPaused();
    finalizing = true;
    emitProgress(0);

    const completeRes = await this.authFetch(`${this.baseUrl}/api/projects/upload-complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        uploadId,
        filename: params.file.name,
        title: params.title,
        targetAspectRatio: params.targetAspectRatio,
        targetDurationRange: params.targetDurationRange,
        subtitlePreset: params.subtitlePreset,
        splitMode: params.splitMode ?? 'ai_highlight',
        targetSegmentDuration: params.targetSegmentDuration ?? 30,
        alignToSentences: params.alignToSentences ?? false,
        preserveOriginalFormat: params.preserveOriginalFormat ?? true,
        burnSubtitles: params.burnSubtitles ?? false,
        minDurationSeconds: params.minDurationSeconds,
        maxDurationSeconds: params.maxDurationSeconds,
        cropMode: params.cropMode ?? 'blur_background',
        hookConfig: params.hookConfig,
        clipperNotes: params.clipperNotes,
        campaignBriefId: params.campaignBriefId,
        watermark: params.watermark,
        audioMix: params.audioMix,
        brollConfig: params.brollConfig,
        autoRenderAllClips: params.autoRenderAllClips,
      }),
    });

    const completeData = await completeRes.json().catch(() => ({}));
    if (!completeRes.ok) {
      throw new Error(
        completeData.error || `Gagal menyelesaikan penggabungan berkas video (${completeRes.status})`
      );
    }

    try {
      sessionStorage.removeItem(sessionKey);
    } catch {}

    params.onProgress?.({
      percent: 100,
      uploadedBytes: totalBytes,
      totalBytes,
      currentChunk: totalChunks,
      totalChunks,
      chunkSizeMb: configuredChunkMb,
      speedBps: lastSpeedBps,
      etaSeconds: 0,
      resumedFromChunk,
      isPaused: false,
      retryAttempt: 0,
      uploadId,
    });

    return completeData;
    } finally {
      settled = true;
      params.signal?.removeEventListener('abort', abortActive);
    }
  }

  async createUrlProject(
    params: {
      sourceUrl: string;
      title: string;
      targetAspectRatio: AspectRatio;
      targetDurationRange: '15-30' | '30-60' | '60-90';
      subtitlePreset: SubtitlePresetId;
      cookiesTxt?: string;
      proxyUrl?: string;
      signal?: AbortSignal;
    } & ProjectCreationOptions
  ): Promise<Project> {
    const { signal, ...body } = params;
    const res = await this.authFetch(`${this.baseUrl}/api/projects/source-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal memvalidasi URL sumber video');
    }
    return data;
  }

  async fetchUrlInfo(params: {
    url: string;
    cookiesTxt?: string;
    proxyUrl?: string;
    signal?: AbortSignal;
  }): Promise<{
    title: string;
    duration: number;
    thumbnail: string;
    channel: string;
    webpageUrl: string;
  }> {
    const { signal, ...body } = params;
    const res = await this.authFetch(`${this.baseUrl}/api/projects/fetch-url-info`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal mengambil informasi tautan video');
    }
    return data;
  }

  async cancelProjectJob(projectId: string): Promise<Project> {
    const res = await this.authFetch(`${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/cancel`, {
      method: 'POST',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal membatalkan proses');
    }
    return data;
  }

  async retryProjectJob(projectId: string, mode: 'resume' | 'full' = 'resume'): Promise<Project> {
    const res = await this.authFetch(`${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal mengulang proses');
    }
    return data;
  }

  async retryProjectSegment(projectId: string, clipIdOrIndex: string | number): Promise<Project> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/segments/${encodeURIComponent(
        String(clipIdOrIndex)
      )}/retry`,
      {
        method: 'POST',
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal mengulang render segmen');
    }
    return data;
  }

  async deleteProject(projectId: string): Promise<void> {
    const res = await this.authFetch(`${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error('Gagal menghapus proyek');
    }
  }

  async deleteProjectSourceVideo(projectId: string): Promise<{
    freedBytes: number;
    freedMb: number;
    project: Project;
    storageConfig: StorageConfigInfo;
  }> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/source-video`,
      {
        method: 'DELETE',
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menghapus berkas video sumber');
    }
    return data;
  }

  async deleteRenderedClipFile(
    projectId: string,
    clipId: string
  ): Promise<{
    freedBytes: number;
    freedMb: number;
    project: Project;
    storageConfig: StorageConfigInfo;
  }> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(
        clipId
      )}/file`,
      {
        method: 'DELETE',
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menghapus berkas MP4 klip');
    }
    return data;
  }

  async updateClip(
    projectId: string,
    clipId: string,
    updates: Partial<ClipCandidate> & { transcript?: TranscriptSegment[] }
  ): Promise<Project> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menyimpan perubahan klip');
    }
    return data;
  }

  async rerenderClip(projectId: string, clipId: string): Promise<Project> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}/render`,
      {
        method: 'POST',
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal me-render ulang klip');
    }
    return data;
  }

  async renderAllClips(projectId: string): Promise<Project> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/render-all`,
      {
        method: 'POST',
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal melakukan batch render semua klip');
    }
    return data;
  }

  async downloadProjectZip(
    projectId: string,
    options?: { renderMissing?: boolean }
  ): Promise<{ blob: Blob; filename: string }> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/export-zip`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ renderMissing: options?.renderMissing ?? true }),
      }
    );
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `Gagal membuat arsip ZIP (${res.status})`);
    }
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `${projectId}_klipin_bundle.zip`;
    const blob = await res.blob();
    return { blob, filename };
  }

  async generateIndonesianTitles(transcriptText: string): Promise<{
    titles: string[];
    source: 'gemini' | 'rule-based';
  }> {
    const res = await this.authFetch(`${this.baseUrl}/api/ai/generate-titles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcriptText }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menghasilkan rekomendasi judul');
    }
    return data;
  }

  async generateAiHooks(
    transcriptText: string,
    title?: string,
    clipperNotes?: string,
    scope?: { projectId: string; clipId: string }
  ): Promise<{
    hooks: AiHookOption[];
    source: 'gemini' | 'rule-based';
  }> {
    const res = await this.authFetch(`${this.baseUrl}/api/ai/generate-hooks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcriptText, title, clipperNotes, ...scope }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Gagal menghasilkan rekomendasi Hook AI');
    }
    return data;
  }

  async getSettings(): Promise<AppSettings> {
    const res = await this.authFetch(`${this.baseUrl}/api/settings`);
    return parseJsonResponse<AppSettings>(res, 'Gagal memuat pengaturan');
  }

  async updateSettings(settings: Partial<AppSettings>): Promise<AppSettings> {
    const res = await this.authFetch(`${this.baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    return parseJsonResponse<AppSettings>(res, 'Gagal menyimpan pengaturan');
  }

  async cleanupTempFiles(
    olderThanHours = 0,
    clearTranscriptCache = false,
    cleanOrphaned = true
  ): Promise<{
    freedBytes: number;
    freedMb: number;
    filesRemoved: number;
    abandonedUploadsRemoved?: number;
    orphanedFilesRemoved?: number;
    cacheCleared?: number;
    storageConfig?: StorageConfigInfo;
    message: string;
  }> {
    const res = await this.authFetch(`${this.baseUrl}/api/cleanup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ olderThanHours, clearTranscriptCache, cleanOrphaned }),
    });
    if (!res.ok) {
      throw new Error('Gagal membersihkan berkas sementara');
    }
    return res.json();
  }

  // ============================================================================
  // SOCIAL PUBLISHING STUDIO METHODS
  // ============================================================================

  async getSocialPlatformStatus(): Promise<PlatformSetupChecklist[]> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/platforms/status`);
    if (!res.ok) throw new Error('Gagal memeriksa status platform sosial.');
    return res.json();
  }

  async getSocialAccounts(): Promise<SocialAccount[]> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/accounts`);
    if (!res.ok) throw new Error('Gagal memuat akun sosial terhubung.');
    return res.json();
  }

  async getSocialOAuthUrl(
    platform: SocialPlatform
  ): Promise<{ url: string; redirectUri: string; state: string }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/oauth/${platform}/url`);
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Gagal mengambil URL otorisasi ${platform}.`);
    }
    return res.json();
  }

  async disconnectSocialAccount(
    platform: SocialPlatform
  ): Promise<{ success: boolean; message: string }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/accounts/${platform}/disconnect`, {
      method: 'POST',
    });
    if (!res.ok) throw new Error(`Gagal memutuskan akun ${platform}.`);
    return res.json();
  }

  async getSocialCredentials(): Promise<SocialOAuthCredentialsStatus> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/credentials`);
    if (!res.ok) throw new Error('Gagal memeriksa status kredensial OAuth.');
    return res.json();
  }

  async saveSocialCredentials(
    creds: SocialOAuthCredentials
  ): Promise<{ success: boolean; message: string; status: SocialOAuthCredentialsStatus }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(creds),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal menyimpan kredensial OAuth.');
    }
    return res.json();
  }

  async connectSandboxSocialAccount(
    platform: SocialPlatform
  ): Promise<{ success: boolean; account: SocialAccount; message: string }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/accounts/sandbox-connect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || `Gagal menghubungkan sandbox ${platform}.`);
    }
    return res.json();
  }

  async generateSocialContent(params: {
    transcriptText: string;
    style?: ContentStyle;
    creativeAngle?: CreativeAngle;
    customInstructions?: string;
    durationSec?: number;
    clipTitle?: string;
  }): Promise<SocialContentMetadata> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/ai/generate-content`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal menghasilkan konten AI untuk media sosial.');
    }
    return res.json();
  }

  async validateSocialPost(params: {
    platform: SocialPlatform;
    duration: number;
    filesizeBytes?: number;
    title: string;
    caption?: string;
    hashtags?: string[];
  }): Promise<{ valid: boolean; errors: string[]; warnings: string[] }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/validate-post`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) throw new Error('Gagal memvalidasi spesifikasi post.');
    return res.json();
  }

  async getSocialQueue(filters?: {
    status?: string;
    platform?: string;
  }): Promise<PublishingJob[]> {
    const params = new URLSearchParams();
    if (filters?.status) params.set('status', filters.status);
    if (filters?.platform) params.set('platform', filters.platform);
    const qs = params.toString() ? `?${params.toString()}` : '';

    const res = await this.authFetch(`${this.baseUrl}/api/social/queue${qs}`);
    if (!res.ok) throw new Error('Gagal memuat antrean publikasi sosial.');
    return res.json();
  }

  async enqueueSocialPublish(data: {
    projectId?: string;
    clipId: string;
    clipTitle: string;
    clipDuration: number;
    renderedUrl: string;
    downloadUrl?: string;
    platforms: SocialPlatform[];
    metadata: SocialContentMetadata;
    scheduledAt?: string;
    publishNow?: boolean;
  }): Promise<PublishingJob[]> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal menambahkan klip ke antrean publikasi.');
    }
    return res.json();
  }

  async publishSocialJobNow(jobId: string): Promise<PublishingJob> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue/${jobId}/publish-now`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal mempublikasikan klip sekarang.');
    }
    return res.json();
  }

  async retrySocialJob(jobId: string): Promise<PublishingJob> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue/${jobId}/retry`, {
      method: 'POST',
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || 'Gagal mengulang publikasi klip.');
    }
    return res.json();
  }

  async updateSocialJob(
    jobId: string,
    updates: Partial<PublishingJob>
  ): Promise<PublishingJob> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    if (!res.ok) throw new Error('Gagal memperbarui tugas publikasi.');
    return res.json();
  }

  async deleteSocialJob(jobId: string): Promise<{ success: boolean }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue/${jobId}`, {
      method: 'DELETE',
    });
    if (!res.ok) throw new Error('Gagal menghapus tugas dari antrean.');
    return res.json();
  }

  async batchSocialQueueAction(
    action: 'publish_now' | 'schedule' | 'delete' | 'approve',
    jobIds: string[],
    scheduledAt?: string
  ): Promise<{ success: boolean; count: number }> {
    const res = await this.authFetch(`${this.baseUrl}/api/social/queue/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, jobIds, scheduledAt }),
    });
    if (!res.ok) throw new Error('Gagal menjalankan aksi massal pada antrean.');
    return res.json();
  }

  // ============================================================================
  // CAMPAIGN BRIEFS & COMPLIANCE
  // ============================================================================

  async getCampaignBriefs(): Promise<CampaignBrief[]> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memuat campaign briefs');
    return data.briefs || [];
  }

  async createCampaignBrief(briefData: Partial<CampaignBrief>): Promise<CampaignBrief> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(briefData),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan campaign brief');
    return data.brief;
  }

  async getCampaignBrief(id: string): Promise<CampaignBrief> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(id)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Campaign brief tidak ditemukan');
    return data.brief;
  }

  async updateCampaignBrief(id: string, briefData: Partial<CampaignBrief>): Promise<CampaignBrief> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(briefData),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memperbarui campaign brief');
    return data.brief;
  }

  async deleteCampaignBrief(id: string): Promise<void> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menghapus campaign brief');
  }

  async duplicateCampaignBrief(id: string): Promise<CampaignBrief> {
    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs/duplicate/${encodeURIComponent(id)}`, {
      method: 'POST',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menduplikasi campaign brief');
    return data.brief;
  }

  async parseCampaignBriefDocument(payload: {
    file?: File;
    text?: string;
    url?: string;
  }): Promise<CampaignBrief> {
    let body: any;
    const headers: Record<string, string> = {};

    if (payload.file) {
      const formData = new FormData();
      formData.append('file', payload.file);
      if (payload.text) formData.append('rawText', payload.text);
      if (payload.url) formData.append('sourceUrl', payload.url);
      body = formData;
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify({
        rawText: payload.text,
        sourceUrl: payload.url,
      });
    }

    const res = await this.authFetch(`${this.baseUrl}/api/campaign-briefs/parse-document`, {
      method: 'POST',
      headers,
      body,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal mengekstrak brief dari dokumen');
    return data.brief;
  }

  async validateClipCompliance(
    briefId: string,
    payload: {
      clip: ClipCandidate;
      projectId?: string;
      clipId?: string;
      transcriptText?: string;
      captionText?: string;
      targetPlatform?: string;
    }
  ): Promise<ClipComplianceReport> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(briefId)}/validate-clip`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memvalidasi kepatuhan klip');
    return data.report;
  }

  async generateCampaignCaption(
    briefId: string,
    payload: {
      clipTitle: string;
      transcriptText: string;
      customInstructions?: string;
      platform?: string;
      projectId?: string;
      clipId?: string;
    }
  ): Promise<{
    captions: any;
    compliance: Record<CampaignCaptionPlatform, CaptionComplianceResult>;
    campaignBriefId: string;
    campaignBriefVersion: number;
  }> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(briefId)}/generate-caption`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menghasilkan caption kampanye');
    return data;
  }

  async checkCampaignCaption(
    briefId: string,
    payload: {
      caption: string;
      platform: CampaignCaptionPlatform;
      projectId?: string;
      clipId?: string;
      startTime?: number;
      endTime?: number;
    },
    signal?: AbortSignal
  ): Promise<CaptionComplianceResult> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/campaign-briefs/${encodeURIComponent(briefId)}/check-caption`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal,
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memeriksa kepatuhan caption');
    return data;
  }

  async saveCampaignCaption(
    projectId: string,
    clipId: string,
    payload: { campaignBriefId: string; platform: CampaignCaptionPlatform; text: string }
  ): Promise<{ project: Project; compliance: CaptionComplianceResult }> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/clips/${encodeURIComponent(clipId)}/campaign-caption`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menyimpan caption');
    return data;
  }

  async linkCampaignBrief(projectId: string, campaignBriefId: string | null): Promise<Project> {
    const res = await this.authFetch(
      `${this.baseUrl}/api/projects/${encodeURIComponent(projectId)}/campaign-brief`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaignBriefId }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menautkan campaign brief');
    return data;
  }

  // --- AI Multi-Provider & Orchestrator API Methods ---

  async getAIModels(freeOnly = false): Promise<{ models: import('../types').AIModelInfo[]; freeOnly: boolean }> {
    const res = await this.authFetch(`${this.baseUrl}/api/ai/models?freeOnly=${freeOnly}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memuat katalog model AI');
    return data;
  }

  async testAIConnection(payload: {
    provider: string;
    apiKey?: string;
    baseUrl?: string;
    model?: string;
  }): Promise<{ success: boolean; latencyMs: number; message: string; modelUsed: string }> {
    const res = await this.authFetch(`${this.baseUrl}/api/ai/test-connection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menguji koneksi AI provider');
    return data;
  }

  async createOrchestratorPlan(payload: {
    projectId: string;
    clipId?: string;
    prompt: string;
    freeOnly?: boolean;
    preferredProvider?: string;
  }): Promise<import('../types').OrchestratorPlan> {
    const res = await this.authFetch(`${this.baseUrl}/api/orchestrator/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal menyusun rencana AI Orchestrator');
    return data.plan;
  }

  async executeOrchestratorPlan(payload: {
    projectId: string;
    plan: import('../types').OrchestratorPlan;
    approvedActionIds?: string[];
  }): Promise<{ project: Project; executionLogs: any[]; appliedActions?: any[] }> {
    const res = await this.authFetch(`${this.baseUrl}/api/orchestrator/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal mengeksekusi rencana AI Orchestrator');
    return data;
  }
}

export type CampaignCaptionPlatform = 'tiktok' | 'instagram' | 'youtube' | 'threads';

export interface CaptionComplianceResult {
  overallStatus: 'PASS' | 'NEEDS_REVIEW' | 'FAIL';
  overallScore: number;
  passedCount: number;
  reviewCount: number;
  failedCount: number;
  checks: ComplianceCheckResult[];
  campaignBriefId: string;
  campaignBriefVersion: number;
  platform: string;
}

export const api = new ApiClient();

export function resolveMediaUrl(url?: string): string {
  if (!url) return '';
  if (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('blob:') ||
    url.startsWith('data:')
  ) {
    return url;
  }
  const base = api.getBaseUrl();
  if (base) {
    return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  }
  return url;
}
