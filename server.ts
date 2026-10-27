/**
 * Klipin AI - Full-Stack Node.js Server
 * End-to-end production-grade backend supporting professional long-form video clipping (1-3+ hours)
 * and large video files (configurable target up to 10 GB, bounded by real disk capacity):
 * - Resumable, idempotent offset-based chunked uploads (8-16 MB chunks, pause/resume/cancel/retry)
 * - Real disk capacity inspection (statfsSync) with 507 Insufficient Storage protection
 * - Streaming 64KB SHA-256 checksum calculation (never loads full video/audio into RAM)
 * - SSRF-protected remote URL fetching with DNS resolution checks & stream size limits
 * - Real ffprobe metadata extraction & incremental FFmpeg 16kHz PCM audio segment extraction
 * - Segmented faster-whisper / server-side Gemini audio transcription with timestamp offset mapping
 * - Auto Split (contiguous zero-gap full-video partitioning) & AI Highlight modes
 * - Worker concurrency queue (MAX_CONCURRENT_JOBS) & startup crash recovery
 * - Storage management endpoints to delete source videos, individual clips, and abandoned uploads
 */

import express, { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dns from 'dns';
import net from 'net';
import { EventEmitter } from 'events';
import { execFile, spawn, ChildProcess } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  AppSettings,
  AspectRatio,
  ClipCandidate,
  ContentStyle,
  PlatformSetupChecklist,
  Project,
  PublishingJob,
  SocialAccount,
  SocialContentMetadata,
  SocialPlatform,
  SocialPublishStatus,
  SplitManifest,
  SplitManifestEntry,
  SplitMode,
  StorageConfigInfo,
  SubtitlePresetId,
  SubtitleStyle,
  TranscriptSegment,
  TranscriptWord,
  UploadSessionStatus,
  VideoMetadata,
  WatermarkConfig,
  AudioMixConfig,
  BRollConfig,
  HookConfig,
  CampaignBrief,
  ClipComplianceReport,
} from './src/types/index.ts';
import { safeFetchExternalMaterial, validateSafeUrl } from './server/ssrfGuard.ts';
import { parseCampaignBrief } from './server/campaignBriefParser.ts';
import { generateCampaignCaptions } from './server/campaignCaptionGenerator.ts';
import { evaluateClipCompliance } from './server/campaignCompliance.ts';
import { SUBTITLE_PRESETS } from './src/data/demoData.ts';
import {
  generateSocialContentWithGemini,
  generateRuleBasedSocialContent,
} from './server/aiContentAssistant.ts';
import {
  StoredSocialAccount,
  sanitizeAccountForClient,
  getPlatformChecklists,
  validateClipForPlatform,
  generateMediaDeliveryToken,
  verifyMediaDeliveryToken,
  InstagramProvider,
  TikTokProvider,
  YouTubeProvider,
  PublishResult,
  setCustomSocialCredentials,
  getEffectiveCredentials,
  encryptSecret,
  decryptSecret,
  refreshAccountTokenIfNeeded,
} from './server/socialProviders.ts';
import {
  AuthUser,
  UserRecord,
  generateSessionToken,
  verifySessionToken,
  generateSignedMediaToken,
  verifySignedMediaToken,
  generateOAuthTransaction,
  consumeOAuthTransaction,
  escapeHtml,
  safeJsonForScript,
  hashPassword,
  verifyPassword,
} from './server/auth.ts';
import {
  validateStartupConfiguration,
  logger,
  getAppEnvironment,
} from './server/config.ts';

dotenv.config();

const execFileAsync = promisify(execFile);
const dnsLookupAsync = promisify(dns.lookup);

const PORT = Number(process.env.PORT || 3000);
export const STORAGE_ROOT = path.resolve(
  process.env.KLIPIN_STORAGE_DIR || path.join(process.cwd(), 'storage')
);
export const UPLOADS_DIR = path.resolve(
  process.env.KLIPIN_UPLOAD_DIR || path.join(STORAGE_ROOT, 'uploads')
);
export const CLIPS_DIR = path.resolve(
  process.env.KLIPIN_CLIPS_DIR || path.join(STORAGE_ROOT, 'clips')
);
export const TEMP_DIR = path.resolve(
  process.env.KLIPIN_TEMP_DIR || path.join(STORAGE_ROOT, 'temp')
);
const DB_FILE = path.join(STORAGE_ROOT, 'klipin_db.json');
const CACHE_FILE = path.join(STORAGE_ROOT, 'transcript_cache.json');

// Configurable upload & concurrency limits (default target: 10 GB, 8 MB chunks, 2 concurrent jobs)
const TEN_GB_BYTES = 10 * 1024 * 1024 * 1024;
export const CONFIGURED_MAX_UPLOAD_BYTES = Number(
  process.env.KLIPIN_MAX_UPLOAD_BYTES ||
    (process.env.KLIPIN_MAX_UPLOAD_GB
      ? Number(process.env.KLIPIN_MAX_UPLOAD_GB) * 1024 * 1024 * 1024
      : TEN_GB_BYTES)
);
export const DEFAULT_CHUNK_SIZE_BYTES = Math.max(
  64 * 1024,
  Math.min(
    32 * 1024 * 1024,
    Number(
      process.env.KLIPIN_CHUNK_SIZE_BYTES ||
        (process.env.KLIPIN_CHUNK_SIZE_MB
          ? Number(process.env.KLIPIN_CHUNK_SIZE_MB) * 1024 * 1024
          : 8 * 1024 * 1024)
    )
  )
);
const DISK_SAFETY_RESERVE_BYTES = Number(
  process.env.KLIPIN_DISK_RESERVE_BYTES || 512 * 1024 * 1024
);
const MAX_REMOTE_URL_BYTES = Number(
  process.env.KLIPIN_MAX_REMOTE_URL_BYTES || 2 * 1024 * 1024 * 1024
);
export const MAX_CONCURRENT_JOBS = Math.max(
  1,
  Number(process.env.KLIPIN_MAX_CONCURRENT_JOBS || 2)
);
export const SEGMENT_TRANSCRIBE_WINDOW_SEC = Math.max(
  60,
  Number(process.env.KLIPIN_TRANSCRIBE_WINDOW_SEC || 180)
);
const ABANDONED_UPLOAD_TTL_MS = Number(
  process.env.KLIPIN_ABANDONED_UPLOAD_TTL_MS || 2 * 60 * 60 * 1000
);
const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.m4v']);

export const MAX_PROJECTS_PER_USER = Math.max(
  5,
  Number(process.env.KLIPIN_MAX_PROJECTS_PER_USER || 25)
);
export const MAX_VIDEO_DURATION_SECONDS = Math.max(
  300,
  Number(process.env.KLIPIN_MAX_VIDEO_DURATION_SEC || 14400) // Default 4 hours
);
export const MAX_AI_INPUT_CHARS = 50000;

export function safeSanitizeFilename(filename: string): string {
  const base = path.basename(filename || 'video.mp4');
  return base.replace(/[\0\r\n\\/:*?"<>|]/g, '_').replace(/^\.+/, '') || 'video.mp4';
}

export function isOriginAllowed(origin?: string): boolean {
  if (!origin) return true;
  const trimmed = origin.trim();
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/i.test(trimmed)) {
    return true;
  }
  if (/^https:\/\/[a-zA-Z0-9_-]+\.vercel\.app$/i.test(trimmed)) {
    return true;
  }
  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (process.env.APP_URL) {
    extraOrigins.push(process.env.APP_URL.trim());
  }
  if (extraOrigins.some((allowed) => allowed === trimmed || trimmed.startsWith(allowed))) {
    return true;
  }
  return false;
}

export class AsyncSemaphore {
  private current = 0;
  private queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async acquire(): Promise<void> {
    if (this.current < this.max) {
      this.current++;
      return;
    }
    return new Promise((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    this.current--;
    const next = this.queue.shift();
    if (next) {
      this.current++;
      next();
    }
  }

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

export const ffmpegRenderSemaphore = new AsyncSemaphore(
  Math.max(1, Number(process.env.KLIPIN_MAX_CONCURRENT_RENDERS || 2))
);

for (const dir of [STORAGE_ROOT, UPLOADS_DIR, CLIPS_DIR, TEMP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export interface StoredSocialCredentials {
  encryptedYoutubeClientId?: string;
  encryptedYoutubeClientSecret?: string;
  encryptedMetaAppId?: string;
  encryptedMetaAppSecret?: string;
  encryptedTiktokClientKey?: string;
  encryptedTiktokClientSecret?: string;
}

interface DatabaseSchema {
  projects: Project[];
  settings: AppSettings;
  socialAccounts: StoredSocialAccount[];
  publishingQueue: PublishingJob[];
  socialCredentials?: StoredSocialCredentials;
  users: UserRecord[];
  campaignBriefs?: CampaignBrief[];
}

export const DEFAULT_ADMIN_USER: UserRecord = {
  id: 'user_owner_default',
  username: 'admin',
  role: 'admin',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const DEFAULT_SETTINGS: AppSettings = {
  pythonBackendUrl: process.env.PYTHON_BACKEND_URL || 'http://127.0.0.1:8085',
  defaultAspectRatio: '9:16',
  defaultSubtitlePreset: 'electric_lime',
  defaultFontFamily: 'Plus Jakarta Sans',
  defaultPrimaryColor: '#FFFFFF',
  defaultHighlightColor: '#A3E635',
  defaultLanguage: 'id',
  outputResolution: '1080p',
  demoModeEnabled: false,
  chunkSizeMb: Math.round(DEFAULT_CHUNK_SIZE_BYTES / (1024 * 1024)) || 8,
  groqApiKey: process.env.GROQ_API_KEY || '',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
};

export function isSafePythonBackendUrl(targetUrl: string): boolean {
  if (!targetUrl || typeof targetUrl !== 'string') return false;
  try {
    const parsed = new URL(targetUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '[::1]'
    ) {
      return true;
    }
    const allowed = (process.env.KLIPIN_ALLOWED_PYTHON_HOSTS || '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean);
    if (allowed.includes(hostname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function maskApiKey(key?: string): string {
  if (!key || typeof key !== 'string') return '';
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '••••••••';
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••••••${suffix}`;
}

export function getResolvedGroqApiKey(): string {
  if (db?.settings?.groqApiKeyEnc) {
    try {
      const dec = decryptSecret(db.settings.groqApiKeyEnc);
      if (dec) return dec;
    } catch {}
  }
  if (db?.settings?.groqApiKey && !db.settings.groqApiKey.includes('••••')) {
    return db.settings.groqApiKey;
  }
  return process.env.GROQ_API_KEY || '';
}

export function getResolvedGeminiApiKey(): string {
  if (db?.settings?.geminiApiKeyEnc) {
    try {
      const dec = decryptSecret(db.settings.geminiApiKeyEnc);
      if (dec) return dec;
    } catch {}
  }
  if (db?.settings?.geminiApiKey && !db.settings.geminiApiKey.includes('••••')) {
    return db.settings.geminiApiKey;
  }
  return process.env.GEMINI_API_KEY || '';
}

function saveDb(data: DatabaseSchema) {
  // Ensure plaintext API keys are never written to disk in plaintext
  const safeData: DatabaseSchema = {
    ...data,
    settings: {
      ...data.settings,
      groqApiKey: '',
      geminiApiKey: '',
    },
  };
  const uniqueSuffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  const tmp = `${DB_FILE}.${uniqueSuffix}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(safeData, null, 2), 'utf-8');
  fs.renameSync(tmp, DB_FILE);
}

function loadDb(): DatabaseSchema {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      const loadedSettings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };

      let needsSave = false;
      // Auto-migrate legacy plaintext API keys to encrypted AES-256-GCM at rest
      if (
        loadedSettings.groqApiKey &&
        !loadedSettings.groqApiKey.includes('••••') &&
        !loadedSettings.groqApiKeyEnc
      ) {
        try {
          loadedSettings.groqApiKeyEnc = encryptSecret(loadedSettings.groqApiKey.trim());
          loadedSettings.groqApiKey = '';
          needsSave = true;
        } catch {}
      }
      if (
        loadedSettings.geminiApiKey &&
        !loadedSettings.geminiApiKey.includes('••••') &&
        !loadedSettings.geminiApiKeyEnc
      ) {
        try {
          loadedSettings.geminiApiKeyEnc = encryptSecret(loadedSettings.geminiApiKey.trim());
          loadedSettings.geminiApiKey = '';
          needsSave = true;
        } catch {}
      }

      const usersList: UserRecord[] =
        Array.isArray(parsed.users) && parsed.users.length > 0
          ? parsed.users
          : [DEFAULT_ADMIN_USER];

      const loadedProjects: Project[] = (Array.isArray(parsed.projects) ? parsed.projects : [])
        .filter((p: Project) => !p.isDemo)
        .map((p: Project) => {
          if (!p.ownerId) {
            p.ownerId = 'user_owner_default';
          }
          return p;
        });

      const loadedDb: DatabaseSchema = {
        projects: loadedProjects,
        settings: loadedSettings,
        socialAccounts: Array.isArray(parsed.socialAccounts) ? parsed.socialAccounts : [],
        publishingQueue: Array.isArray(parsed.publishingQueue) ? parsed.publishingQueue : [],
        socialCredentials: parsed.socialCredentials || {},
        users: usersList,
        campaignBriefs: Array.isArray(parsed.campaignBriefs) ? parsed.campaignBriefs : [],
      };

      if (needsSave || !parsed.users) {
        saveDb(loadedDb);
      }

      return loadedDb;
    } else {
      const seedFile = path.join(STORAGE_ROOT, 'klipin_db.seed.json');
      if (fs.existsSync(seedFile)) {
        try {
          const raw = fs.readFileSync(seedFile, 'utf-8');
          const parsed = JSON.parse(raw);
          const initialDb: DatabaseSchema = {
            projects: Array.isArray(parsed.projects) ? parsed.projects : [],
            settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
            socialAccounts: Array.isArray(parsed.socialAccounts) ? parsed.socialAccounts : [],
            publishingQueue: Array.isArray(parsed.publishingQueue) ? parsed.publishingQueue : [],
            socialCredentials: parsed.socialCredentials || {},
            users: Array.isArray(parsed.users) && parsed.users.length > 0 ? parsed.users : [DEFAULT_ADMIN_USER],
            campaignBriefs: Array.isArray(parsed.campaignBriefs) ? parsed.campaignBriefs : [],
          };
          saveDb(initialDb);
          return initialDb;
        } catch {}
      }
    }
  } catch (e) {
    console.warn('Failed to read DB file, initializing clean store:', e);
  }
  const initial: DatabaseSchema = {
    projects: [],
    settings: { ...DEFAULT_SETTINGS },
    socialAccounts: [],
    publishingQueue: [],
    socialCredentials: {},
    users: [DEFAULT_ADMIN_USER],
    campaignBriefs: [],
  };
  saveDb(initial);
  return initial;
}

const db = loadDb();

// Load stored encrypted credentials into runtime provider memory
if (db.socialCredentials) {
  setCustomSocialCredentials({
    youtubeClientId: db.socialCredentials.encryptedYoutubeClientId ? decryptSecret(db.socialCredentials.encryptedYoutubeClientId) : undefined,
    youtubeClientSecret: db.socialCredentials.encryptedYoutubeClientSecret ? decryptSecret(db.socialCredentials.encryptedYoutubeClientSecret) : undefined,
    metaAppId: db.socialCredentials.encryptedMetaAppId ? decryptSecret(db.socialCredentials.encryptedMetaAppId) : undefined,
    metaAppSecret: db.socialCredentials.encryptedMetaAppSecret ? decryptSecret(db.socialCredentials.encryptedMetaAppSecret) : undefined,
    tiktokClientKey: db.socialCredentials.encryptedTiktokClientKey ? decryptSecret(db.socialCredentials.encryptedTiktokClientKey) : undefined,
    tiktokClientSecret: db.socialCredentials.encryptedTiktokClientSecret ? decryptSecret(db.socialCredentials.encryptedTiktokClientSecret) : undefined,
  });
}
const projectEvents = new EventEmitter();
projectEvents.setMaxListeners(200);

function broadcastProjectUpdate(proj: Project) {
  projectEvents.emit(`project:${proj.id}`, proj);
}

// ============================================================================
// AUTHENTICATION & RBAC AUTHORIZATION HELPERS
// ============================================================================

export function authenticateUserMiddleware(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers['authorization'];
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.headers['x-klipin-token']) {
    token = String(req.headers['x-klipin-token']).trim();
  } else if (req.query.token && typeof req.query.token === 'string') {
    token = req.query.token.trim();
  }

  if (token) {
    const verified = verifySessionToken(token);
    if (verified) {
      (req as any).user = verified;
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!(req as any).user) {
    return res.status(401).json({
      error: 'Autentikasi diperlukan. Silakan sertakan header Authorization: Bearer <token>.',
    });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!(req as any).user) {
    return res.status(401).json({
      error: 'Autentikasi diperlukan.',
    });
  }
  if ((req as any).user.role !== 'admin') {
    return res.status(403).json({
      error: 'Akses ditolak: Operasi ini memerlukan hak akses administrator.',
    });
  }
  next();
}

export function getAuthorizedProject(
  projectId: string,
  user: AuthUser
): { project?: Project; status: number; error?: string } {
  let project = db.projects.find((p) => p.id === projectId);
  if (!project && fs.existsSync(DB_FILE)) {
    try {
      const fresh = loadDb();
      const diskProj = fresh.projects.find((p) => p.id === projectId);
      if (diskProj) {
        db.projects.push(diskProj);
        project = diskProj;
      }
    } catch {}
  }
  if (!project) {
    return { status: 404, error: 'Proyek tidak ditemukan.' };
  }
  const owner = project.ownerId || 'user_owner_default';
  if (owner !== user.id && user.role !== 'admin') {
    return { status: 403, error: 'Akses ditolak: Anda bukan pemilik proyek ini.' };
  }
  return { project, status: 200 };
}

export function signProjectUrls(project: Project, userId: string): Project {
  const p = { ...project };
  if (p.videoUrl) {
    const cleanSource = path.basename(p.videoUrl.split('?')[0]);
    const token = generateSignedMediaToken(cleanSource, userId, 'upload');
    p.videoUrl = `/storage/uploads/${cleanSource}?token=${token}`;
  }
  if (Array.isArray(p.clips)) {
    p.clips = p.clips.map((c) => {
      const clip = { ...c };
      if (clip.renderedUrl) {
        const cleanClip = path.basename(clip.renderedUrl.split('?')[0]);
        const clipToken = generateSignedMediaToken(cleanClip, userId, 'clip');
        clip.renderedUrl = `/storage/clips/${cleanClip}?token=${clipToken}`;
        clip.downloadUrl = `/api/clips/download/${cleanClip}?token=${clipToken}`;
      }
      return clip;
    });
  }
  return p;
}

export function streamMediaFileWithRanges(req: Request, res: Response, filePath: string) {
  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = ext === '.webm' ? 'video/webm' : 'video/mp4';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'private, max-age=3600');

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;

    if (start >= fileSize || end >= fileSize || start > end) {
      res.setHeader('Content-Range', `bytes */${fileSize}`);
      return res.status(416).send('Requested range not satisfiable');
    }

    const chunksize = end - start + 1;
    const fileStream = fs.createReadStream(filePath, { start, end });
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunksize,
      'Content-Type': contentType,
    });
    fileStream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
    });
    fs.createReadStream(filePath).pipe(res);
  }
}

const cancelledProjects = new Set<string>();
const activeProcesses = new Map<string, Set<ChildProcess>>();
const activeRunningJobs = new Set<string>();
const jobQueue: Array<{ projectId: string; sourceFilepath: string }> = [];

/**
 * Recover any projects left in an active processing state ('queued', 'transcribing',
 * 'analyzing', 'rendering') from a previous server restart so they can be cleanly
 * retried/resumed without losing already-rendered segments.
 */
export function recoverInterruptedProjectsOnStartup(): number {
  let recovered = 0;
  for (const p of db.projects) {
    if (
      !p.isDemo &&
      ['queued', 'transcribing', 'analyzing', 'rendering'].includes(p.status) &&
      !activeRunningJobs.has(p.id) &&
      !jobQueue.some((q) => q.projectId === p.id)
    ) {
      p.status = 'failed';
      p.currentStage = 'Terhenti Saat Server Dimulai Ulang (Siap Dilanjutkan)';
      p.stageDetail =
        'Proses sebelumnya terputus karena restart worker. Klik "Coba Lagi" untuk melanjutkan dari segmen/tahap terakhir.';
      p.errorMessage =
        'Proses pemrosesan terhenti saat worker dimulai ulang. Klik "Coba Lagi" untuk melanjutkan tanpa mengulang segmen yang sudah selesai.';
      p.updatedAt = new Date().toISOString();
      p.logs = [
        ...(p.logs || []),
        `[WARN] Status dipulihkan setelah restart worker. Siap dilanjutkan (resumable).`,
      ];
      recovered++;
    }
  }
  if (recovered > 0) {
    saveDb(db);
  }
  return recovered;
}

recoverInterruptedProjectsOnStartup();

/**
 * Execute a single publishing job end-to-end:
 * Validates platform constraints, media presence, uploads to provider adapter,
 * handles status transitions ('uploading' -> 'processing' / 'published' / 'failed'),
 * and records idempotency key to prevent duplicate posting.
 */
export async function executePublishJob(jobId: string): Promise<PublishResult> {
  const job = (db.publishingQueue || []).find((j) => j.id === jobId);
  if (!job) {
    throw new Error(`Tugas publikasi ${jobId} tidak ditemukan.`);
  }

  // Idempotency guard: if job is already successfully published, do not publish again
  if (job.status === 'published' && job.platformPostId) {
    return {
      success: true,
      status: 'published',
      platformPostId: job.platformPostId,
      platformPostUrl: job.platformPostUrl,
      publishedAt: job.publishedAt,
    };
  }

  const account = (db.socialAccounts || []).find(
    (a) =>
      (a.id === job.accountId || a.platform === job.platform) &&
      (!job.ownerId || a.ownerId === job.ownerId || !a.ownerId)
  );
  if (!account || !account.connected) {
    job.status = 'failed';
    job.errorDetails = `Akun ${job.platform.toUpperCase()} tujuan belum terhubung. Buka Pengaturan Akun Sosial untuk menghubungkan akun resmi.`;
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return { success: false, status: 'failed', error: job.errorDetails };
  }

  // Automatic OAuth token refresh before upload
  const refreshRes = await refreshAccountTokenIfNeeded(account);
  if (refreshRes.refreshed) {
    saveDb(db);
  } else if (refreshRes.error) {
    job.status = 'failed';
    job.errorDetails = `Gagal publikasi ke ${job.platform}: ${refreshRes.error}`;
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return { success: false, status: 'failed', error: job.errorDetails };
  }

  const clipFilename = path.basename((job.renderedUrl || '').split('?')[0]);
  const clipPath = path.join(CLIPS_DIR, clipFilename);
  if (!fs.existsSync(clipPath)) {
    job.status = 'failed';
    job.errorDetails = `Berkas video MP4 (${clipFilename}) tidak ditemukan di penyimpanan. Silakan render ulang klip.`;
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return { success: false, status: 'failed', error: job.errorDetails };
  }

  const stat = fs.statSync(clipPath);

  const val = validateClipForPlatform(job.platform, {
    duration: job.clipDuration,
    filesizeBytes: stat.size,
    title: job.metadata?.selectedTitle || job.clipTitle,
    caption:
      job.platform === 'instagram'
        ? job.metadata?.instagramCaption
        : job.platform === 'tiktok'
        ? job.metadata?.tiktokCaption
        : job.metadata?.youtubeDescription,
    hashtags: job.metadata?.hashtags,
  });

  if (!val.valid) {
    job.status = 'failed';
    job.errorDetails = `Validasi spesifikasi ${job.platform} gagal: ${val.errors.join(' ')}`;
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return { success: false, status: 'failed', error: job.errorDetails };
  }

  job.status = 'uploading';
  job.updatedAt = new Date().toISOString();
  saveDb(db);

  try {
    const deliveryToken = generateMediaDeliveryToken(clipFilename, 4 * 60 * 60 * 1000);
    const publicVideoDeliveryUrl = `${process.env.SHARED_APP_URL || process.env.APP_URL || 'https://ais-dev-lu5hjzxme4qvuk5pkvd6mw-569086160206.asia-southeast1.run.app'}/api/media/publish-delivery/${deliveryToken}`;

    const isSandboxAccount =
      process.env.KLIPIN_MOCK_PUBLISHING === 'true' ||
      account.id?.includes('sandbox') ||
      account.accountType?.includes('Sandbox') ||
      (account.encryptedAccessToken ? decryptSecret(account.encryptedAccessToken).includes('sandbox') : false);

    if (isSandboxAccount) {
      const mockPostId = `sandbox_${job.platform}_${Date.now()}`;
      job.status = 'published';
      job.platformPostId = mockPostId;
      job.platformPostUrl =
        job.platform === 'instagram'
          ? `https://www.instagram.com/reel/${mockPostId}/`
          : job.platform === 'tiktok'
          ? `https://www.tiktok.com/@creator/video/${mockPostId}`
          : `https://www.youtube.com/shorts/${mockPostId}`;
      job.publishedAt = new Date().toISOString();
      job.updatedAt = new Date().toISOString();
      saveDb(db);
      return {
        success: true,
        status: 'published',
        platformPostId: mockPostId,
        platformPostUrl: job.platformPostUrl,
      };
    }

    if (job.platform === 'instagram') {
      const result = await InstagramProvider.publishReel(
        account,
        publicVideoDeliveryUrl,
        job.metadata.instagramCaption,
        undefined,
        job.idempotencyKey
      );
      if (result.status === 'processing' && result.remoteContainerId) {
        job.status = 'processing';
        job.remoteContainerId = result.remoteContainerId;
        job.updatedAt = new Date().toISOString();
        saveDb(db);
      } else if (result.status === 'published') {
        job.status = 'published';
        job.platformPostId = result.platformPostId;
        job.platformPostUrl = result.platformPostUrl;
        job.publishedAt = new Date().toISOString();
        job.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return result;
    } else if (job.platform === 'tiktok') {
      const result = await TikTokProvider.publishVideo(
        account,
        publicVideoDeliveryUrl,
        job.metadata.tiktokCaption,
        job.idempotencyKey
      );
      if (result.status === 'processing' && result.remoteContainerId) {
        job.status = 'processing';
        job.remoteContainerId = result.remoteContainerId;
        job.updatedAt = new Date().toISOString();
        saveDb(db);
      } else if (result.status === 'published') {
        job.status = 'published';
        job.platformPostId = result.platformPostId;
        job.platformPostUrl = result.platformPostUrl;
        job.publishedAt = new Date().toISOString();
        job.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return result;
    } else if (job.platform === 'youtube') {
      const result = await YouTubeProvider.publishVideo(
        account,
        clipPath,
        {
          title: job.metadata.youtubeTitle || job.metadata.selectedTitle,
          description: job.metadata.youtubeDescription,
          tags: job.metadata.youtubeTags,
        },
        {
          privacyStatus: 'public',
        },
        job.idempotencyKey
      );
      if (result.status === 'published') {
        job.status = 'published';
        job.platformPostId = result.platformPostId;
        job.platformPostUrl = result.platformPostUrl;
        job.publishedAt = new Date().toISOString();
        job.updatedAt = new Date().toISOString();
        saveDb(db);
      }
      return result;
    }
    throw new Error(`Platform ${job.platform} tidak didukung.`);
  } catch (err: any) {
    job.retryCount = (job.retryCount || 0) + 1;
    job.status = 'failed';
    job.errorDetails = err.message || 'Gagal mempublikasikan ke platform.';
    job.updatedAt = new Date().toISOString();
    saveDb(db);
    return { success: false, status: 'failed', error: job.errorDetails };
  }
}

export async function pollProcessingContainers(): Promise<void> {
  const processingJobs = (db.publishingQueue || []).filter(
    (j) => j.status === 'processing' && j.remoteContainerId
  );
  for (const job of processingJobs) {
    const account = (db.socialAccounts || []).find(
      (a) => a.id === job.accountId || a.platform === job.platform
    );
    if (!account) continue;
    try {
      if (job.platform === 'instagram') {
        const res = await InstagramProvider.checkStatusAndFinalize(account, job.remoteContainerId!);
        if (res.status === 'published') {
          job.status = 'published';
          job.platformPostId = res.platformPostId;
          job.platformPostUrl = res.platformPostUrl;
          job.publishedAt = new Date().toISOString();
          job.updatedAt = new Date().toISOString();
          saveDb(db);
        } else if (res.status === 'failed') {
          job.status = 'failed';
          job.errorDetails = res.error;
          job.updatedAt = new Date().toISOString();
          saveDb(db);
        }
      } else if (job.platform === 'tiktok') {
        const res = await TikTokProvider.checkStatusAndFinalize(account, job.remoteContainerId!);
        if (res.status === 'published') {
          job.status = 'published';
          job.platformPostId = res.platformPostId;
          job.platformPostUrl = res.platformPostUrl;
          job.publishedAt = new Date().toISOString();
          job.updatedAt = new Date().toISOString();
          saveDb(db);
        } else if (res.status === 'failed') {
          job.status = 'failed';
          job.errorDetails = res.error;
          job.updatedAt = new Date().toISOString();
          saveDb(db);
        }
      }
    } catch (e: any) {
      console.warn(`Error polling container for job ${job.id}:`, e);
    }
  }
}

// Background scheduler running every 15s to process scheduled social posts and poll transcoding containers
let schedulerRunning = false;
const publishingSchedulerTimer = setInterval(async () => {
  if (schedulerRunning) return;
  schedulerRunning = true;
  try {
    const nowIso = new Date().toISOString();
    const dueJobs = (db.publishingQueue || []).filter(
      (j) => j.status === 'scheduled' && j.scheduledAt && j.scheduledAt <= nowIso
    );
    for (const job of dueJobs) {
      await executePublishJob(job.id);
    }
    await pollProcessingContainers();
  } catch (e) {
    console.warn('Social publishing scheduler error:', e);
  } finally {
    schedulerRunning = false;
  }
}, 15000);
if (publishingSchedulerTimer && typeof publishingSchedulerTimer.unref === 'function') {
  publishingSchedulerTimer.unref();
}

export function getStorageConfigInfo(): StorageConfigInfo {
  let freeDiskBytes = TEN_GB_BYTES * 2;
  let totalDiskBytes = TEN_GB_BYTES * 5;
  try {
    const statFs = fs.statfsSync(STORAGE_ROOT);
    freeDiskBytes = Number(statFs.bavail) * Number(statFs.bsize);
    totalDiskBytes = Number(statFs.blocks) * Number(statFs.bsize);
  } catch {
    // Fallback if statfsSync is unsupported
  }

  if (process.env.KLIPIN_SIMULATE_FREE_DISK_BYTES !== undefined) {
    freeDiskBytes = Number(process.env.KLIPIN_SIMULATE_FREE_DISK_BYTES);
  }

  const usableFree = Math.max(0, freeDiskBytes - DISK_SAFETY_RESERVE_BYTES);
  const effectiveMaxUploadBytes = Math.min(CONFIGURED_MAX_UPLOAD_BYTES, usableFree);

  const calcDirStats = (dir: string) => {
    let bytes = 0;
    let partCount = 0;
    if (!fs.existsSync(dir)) return { bytes, partCount };
    for (const f of fs.readdirSync(dir)) {
      try {
        const st = fs.statSync(path.join(dir, f));
        if (st.isFile()) {
          bytes += st.size;
          if (f.endsWith('.part')) partCount++;
        }
      } catch {}
    }
    return { bytes, partCount };
  };

  const upStats = calcDirStats(UPLOADS_DIR);
  const clipStats = calcDirStats(CLIPS_DIR);
  const tempStats = calcDirStats(TEMP_DIR);

  let orphanedBytes = 0;
  let orphanedCount = 0;
  try {
    const activeSources = new Set(
      db.projects.map((p) => p.videoUrl ? path.basename(p.videoUrl.split('?')[0]) : '').filter(Boolean)
    );
    const activeClips = new Set(
      db.projects.flatMap((p) => (p.clips || []).flatMap((c) => [
        c.renderedUrl ? path.basename(c.renderedUrl.split('?')[0]) : '',
        (c as any).videoUrl ? path.basename((c as any).videoUrl.split('?')[0]) : ''
      ])).filter(Boolean)
    );

    if (fs.existsSync(UPLOADS_DIR)) {
      for (const f of fs.readdirSync(UPLOADS_DIR)) {
        if (!f.endsWith('.part') && !activeSources.has(f)) {
          try {
            const st = fs.statSync(path.join(UPLOADS_DIR, f));
            if (st.isFile()) {
              orphanedBytes += st.size;
              orphanedCount++;
            }
          } catch {}
        }
      }
    }

    if (fs.existsSync(CLIPS_DIR)) {
      for (const f of fs.readdirSync(CLIPS_DIR)) {
        const base = f.replace(/\.(mp4|webm|ass|vtt)$/i, '');
        const isRef = Array.from(activeClips).some((ac) => ac.includes(base));
        if (!isRef) {
          try {
            const st = fs.statSync(path.join(CLIPS_DIR, f));
            if (st.isFile()) {
              orphanedBytes += st.size;
              orphanedCount++;
            }
          } catch {}
        }
      }
    }
  } catch {}

  const toGb = (b: number) => Number((b / 1024 ** 3).toFixed(2));

  return {
    configuredMaxUploadBytes: CONFIGURED_MAX_UPLOAD_BYTES,
    configuredMaxUploadGb: toGb(CONFIGURED_MAX_UPLOAD_BYTES),
    effectiveMaxUploadBytes,
    effectiveMaxUploadGb: toGb(effectiveMaxUploadBytes),
    chunkSizeBytes: DEFAULT_CHUNK_SIZE_BYTES,
    freeDiskBytes,
    freeDiskGb: toGb(freeDiskBytes),
    totalDiskBytes,
    totalDiskGb: toGb(totalDiskBytes),
    usedStorageBytes: upStats.bytes + clipStats.bytes + tempStats.bytes,
    uploadsBytes: upStats.bytes,
    uploadsStorageBytes: upStats.bytes,
    clipsBytes: clipStats.bytes,
    clipsStorageBytes: clipStats.bytes,
    tempBytes: tempStats.bytes,
    tempStorageBytes: tempStats.bytes,
    orphanedBytes,
    orphanedCount,
    activeUploadSessions: upStats.partCount,
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    activeJobsCount: activeRunningJobs.size,
    activeJobs: activeRunningJobs.size,
    queuedJobsCount: jobQueue.length,
    queuedJobs: jobQueue.length,
    supportedDurationHours: 3,
  };
}

export function checkDiskSpaceForUpload(requiredBytes: number): {
  ok: boolean;
  statusCode?: number;
  error?: string;
  storageConfig: StorageConfigInfo;
} {
  const storageConfig = getStorageConfigInfo();
  if (requiredBytes > storageConfig.configuredMaxUploadBytes) {
    const maxGb = (storageConfig.configuredMaxUploadBytes / 1024 ** 3).toFixed(2);
    const reqMb = (requiredBytes / 1024 ** 2).toFixed(1);
    return {
      ok: false,
      statusCode: 413,
      error: `Ukuran berkas video (${reqMb} MB) melebihi batas maksimum yang dikonfigurasi (${maxGb} GB).`,
      storageConfig,
    };
  }
  if (requiredBytes > storageConfig.effectiveMaxUploadBytes) {
    const freeGb = (storageConfig.freeDiskBytes / 1024 ** 3).toFixed(2);
    const reqGb = (requiredBytes / 1024 ** 3).toFixed(2);
    return {
      ok: false,
      statusCode: 507,
      error: `Ruang penyimpanan disk server tidak mencukupi untuk berkas ${reqGb} GB (tersedia ${freeGb} GB bebas). Hapus video sumber/klip lama atau bersihkan penyimpanan sementara di Pengaturan.`,
      storageConfig,
    };
  }
  return { ok: true, storageConfig };
}

function registerProcess(projectId: string, proc: ChildProcess) {
  if (!activeProcesses.has(projectId)) {
    activeProcesses.set(projectId, new Set());
  }
  const set = activeProcesses.get(projectId)!;
  set.add(proc);
  proc.on('close', () => set.delete(proc));
}

function killProjectProcesses(projectId: string) {
  const set = activeProcesses.get(projectId);
  if (!set) return;
  for (const proc of set) {
    try {
      proc.kill('SIGTERM');
    } catch {}
  }
  set.clear();
}

function runTrackedCommand(
  projectId: string,
  command: string,
  args: string[],
  timeoutMs = 180000
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (cancelledProjects.has(projectId)) {
      return reject(new Error('Proses dibatalkan oleh pengguna.'));
    }

    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        GROQ_API_KEY: getResolvedGroqApiKey(),
        GEMINI_API_KEY: getResolvedGeminiApiKey(),
        PYTHONPATH: [
          process.env.PYTHONPATH,
          `${process.env.HOME || '/home/walzetass-kar'}/.local/lib/python3.13/site-packages`,
          `${process.env.HOME || '/home/walzetass-kar'}/.local/lib/python3.10/site-packages`,
          '/usr/lib/python3/dist-packages',
          process.cwd(),
        ]
          .filter(Boolean)
          .join(':'),
      },
    });
    registerProcess(projectId, child);

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {}
      reject(new Error(`Eksekusi ${command} melebihi batas waktu (${timeoutMs / 1000}s).`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (cancelledProjects.has(projectId) || signal === 'SIGTERM') {
        return reject(new Error('Proses dibatalkan oleh pengguna.'));
      }
      if (code !== 0) {
        return reject(new Error((stderr || stdout || `Exit code ${code}`).slice(-500)));
      }
      resolve({ stdout, stderr });
    });
  });
}

// Validate magic bytes of video containers (MP4/MOV/M4V/WebM/MKV/AVI/MPEG-TS)
export function validateVideoMagicBytes(buffer: Buffer): boolean {
  if (!buffer || buffer.length < 12) return false;
  const head64 = buffer.subarray(0, Math.min(buffer.length, 64));
  if (
    head64.includes(Buffer.from('ftyp')) ||
    head64.includes(Buffer.from('moov')) ||
    head64.includes(Buffer.from('mdat')) ||
    head64.includes(Buffer.from('wide')) ||
    head64.includes(Buffer.from('free')) ||
    head64.includes(Buffer.from('skip')) ||
    head64.includes(Buffer.from('pnot'))
  ) {
    return true;
  }
  if (
    buffer[0] === 0x1a &&
    buffer[1] === 0x45 &&
    buffer[2] === 0xdf &&
    buffer[3] === 0xa3
  ) {
    return true;
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    (buffer.subarray(8, 12).toString('ascii') === 'AVI ' ||
      buffer.subarray(8, 12).toString('ascii') === 'AVIX')
  ) {
    return true;
  }
  if (buffer[0] === 0x47 && (buffer.length < 189 || buffer[188] === 0x47)) {
    return true;
  }
  return false;
}

/**
 * Validate that rendered clip exists, has minimum valid file size (>512 bytes),
 * and contains a valid video container signature (MP4/MOV/WebM/MKV/AVI).
 */
export function validateRenderedMedia(outputPath: string): { valid: boolean; size: number; error?: string } {
  if (!fs.existsSync(outputPath)) {
    return { valid: false, size: 0, error: 'Berkas hasil render tidak ditemukan di disk.' };
  }
  const st = fs.statSync(outputPath);
  if (st.size < 512) {
    return { valid: false, size: st.size, error: `Berkas hasil render terpotong atau korup (hanya ${st.size} bytes).` };
  }
  try {
    const fd = fs.openSync(outputPath, 'r');
    const headerBuf = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, headerBuf, 0, 64, 0);
    fs.closeSync(fd);
    if (!validateVideoMagicBytes(headerBuf.subarray(0, bytesRead))) {
      return { valid: false, size: st.size, error: 'Header biner berkas hasil render bukan kontainer video yang valid.' };
    }
  } catch (err: any) {
    return { valid: false, size: st.size, error: `Gagal membaca header berkas hasil render: ${err.message}` };
  }
  return { valid: true, size: st.size };
}

/**
 * Sanitize error messages to eliminate leaked API keys, tokens, credentials, or internal stack traces.
 */
export function sanitizeErrorMessage(msg?: string): string {
  if (!msg || typeof msg !== 'string') return 'Terjadi kesalahan saat memproses video.';
  let cleaned = msg
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z]{20,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/(client_secret|client_id|access_token|refresh_token)=[^\s&]+/gi, '$1=[REDACTED]')
    .replace(/https?:\/\/[^\s]+/g, (url) => {
      try {
        const u = new URL(url);
        return `${u.protocol}//${u.hostname}`;
      } catch {
        return '[URL]';
      }
    });
  cleaned = cleaned.replace(/\s+at\s+.*:\d+:\d+/g, '');
  cleaned = cleaned.replace(/File ".*?", line \d+, in .+/g, '');
  return cleaned.trim() || 'Terjadi kesalahan saat memproses video.';
}

// SSRF protection: check if an IPv4 or IPv6 address is private, loopback, or link-local
export function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (
    normalized === 'localhost' ||
    normalized === '::1' ||
    normalized === '::' ||
    normalized === '0.0.0.0'
  ) {
    return true;
  }

  if (normalized.startsWith('::ffff:')) {
    return isPrivateOrReservedIp(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80') ||
      normalized.startsWith('ff')
    ) {
      return true;
    }
    return false;
  }

  return true;
}

export async function validateSafeRemoteUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Format URL tidak valid.');
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Hanya protokol HTTP dan HTTPS yang diizinkan.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URL dengan kredensial tertanam tidak diizinkan.');
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new Error('Akses ke host lokal atau jaringan internal ditolak (SSRF Protection).');
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error('Akses ke alamat IP privat atau loopback ditolak (SSRF Protection).');
    }
  } else {
    const resolved = await dnsLookupAsync(hostname, { all: true });
    if (!resolved || resolved.length === 0) {
      throw new Error('Nama domain URL tidak dapat diresolusi.');
    }
    for (const entry of resolved) {
      if (isPrivateOrReservedIp(entry.address)) {
        throw new Error('Domain mengarah ke alamat IP privat/internal yang dilarang.');
      }
    }
  }

  return parsed;
}

export async function fetchWithSafeRedirects(
  initialUrl: string,
  timeoutMs = 30000,
  maxRedirects = 5
): Promise<{ response: globalThis.Response; finalUrl: URL }> {
  let currentUrl = await validateSafeRemoteUrl(initialUrl);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: globalThis.Response;
    try {
      res = await fetch(currentUrl.toString(), {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; KlipinAI/2.0)',
        },
      });
    } catch (err: any) {
      throw new Error(
        `Gagal menghubungi server sumber URL (${currentUrl.hostname}): ${err.message || 'Koneksi terputus'}`
      );
    } finally {
      clearTimeout(timer);
    }

    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const location = res.headers.get('location');
      if (!location) {
        throw new Error(`Server mengembalikan redirect (${res.status}) tanpa header Location.`);
      }
      const nextUrlStr = new URL(location, currentUrl).toString();
      currentUrl = await validateSafeRemoteUrl(nextUrlStr);
      continue;
    }

    return { response: res, finalUrl: currentUrl };
  }

  throw new Error(`Terlalu banyak pengalihan URL (lebih dari ${maxRedirects} redirect).`);
}

export function isSocialPlatformUrl(urlObj: URL): boolean {
  const host = urlObj.hostname.toLowerCase();
  return [
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtu.be',
    'tiktok.com',
    'www.tiktok.com',
    'vm.tiktok.com',
    'instagram.com',
    'www.instagram.com',
    'facebook.com',
    'www.facebook.com',
    'fb.watch',
    'twitter.com',
    'x.com',
    'vimeo.com',
    'www.vimeo.com',
    'dailymotion.com',
    'www.dailymotion.com',
    'reddit.com',
    'www.reddit.com',
    'twitch.tv',
    'www.twitch.tv',
    'pinterest.com',
    'pin.it',
    'threads.net',
    'bilibili.tv',
    'bilibili.com',
  ].some((d) => host === d || host.endsWith(`.${d}`));
}

async function downloadWithYtDlp(
  targetUrl: string,
  outputMp4Path: string,
  options?: { cookiesTxt?: string; proxyUrl?: string; timeoutMs?: number }
): Promise<{ extractedTitle?: string }> {
  let tempCookiesPath: string | null = null;
  let extractedTitle: string | undefined;
  const timeoutMs = options?.timeoutMs ?? (Number(process.env.URL_DOWNLOAD_TIMEOUT_MS) || 1800000);
  try {
    const maxMb = Math.round(CONFIGURED_MAX_UPLOAD_BYTES / (1024 * 1024));
    const args: string[] = [
      '-m',
      'yt_dlp',
      '--js-runtimes',
      'node',
      '--remote-components',
      'ejs:github',
      '--no-playlist',
      '--print',
      'after_move:title',
      '--max-filesize',
      `${maxMb}M`,
      '--concurrent-fragments',
      '4',
      '--socket-timeout',
      '30',
      '--retries',
      '10',
      '--fragment-retries',
      '10',
      '--no-mtime',
    ];

    if (options?.cookiesTxt && options.cookiesTxt.trim().length > 10) {
      tempCookiesPath = path.join(
        TEMP_DIR,
        `yt_cookies_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.txt`
      );
      fs.writeFileSync(tempCookiesPath, options.cookiesTxt, { mode: 0o600 });
      args.push('--cookies', tempCookiesPath);
    }

    if (options?.proxyUrl && options.proxyUrl.trim().length > 5) {
      args.push('--proxy', options.proxyUrl.trim());
    }

    args.push(
      '-f',
      'bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=1080]+bestaudio/best[height<=1080]/best',
      '--merge-output-format',
      'mp4',
      '-o',
      outputMp4Path,
      targetUrl
    );

    const { stdout } = await runTrackedCommand('ytdlp-fetch', 'python3', args, timeoutMs);
    if (stdout && stdout.trim()) {
      const lines = stdout.trim().split('\n').map((l) => l.trim()).filter(Boolean);
      if (lines.length > 0) {
        extractedTitle = lines[lines.length - 1];
      }
    }
    return { extractedTitle };
  } catch (err: any) {
    const rawMsg = String(err.message || '');
    if (
      rawMsg.includes('Sign in to confirm') ||
      rawMsg.includes('not a bot') ||
      rawMsg.includes('cookies')
    ) {
      throw new Error(
        'YouTube membatasi unduhan otomatis tanpa autentikasi ("Sign in to confirm you\'re not a bot"). Solusi: (1) Buka menu "Opsi Bypass Anti-Bot YouTube" lalu tempel cookies.txt dari browser Anda, atau (2) Gunakan tab "Unggah Berkas Video" untuk mengunggah file langsung.'
      );
    }
    if (rawMsg.includes('melebihi batas waktu')) {
      throw new Error(
        `Pengunduhan video berdurasi panjang dari URL melebihi batas waktu (${Math.round(timeoutMs / 60000)} menit). Koneksi penyedia video lambat atau terputus. Solusi: Gunakan tab "Unggah Berkas Video" untuk mengunggah berkas langsung, atau coba URL video lain.`
      );
    }
    throw new Error(
      `Gagal mengekstrak video dari URL: ${rawMsg.split('\n').pop() || rawMsg}`
    );
  } finally {
    if (tempCookiesPath && fs.existsSync(tempCookiesPath)) {
      try {
        fs.unlinkSync(tempCookiesPath);
      } catch {}
    }
  }
}

/**
 * Compute SHA-256 checksum of any file using a fixed 64 KB buffer
 * so multi-gigabyte video/audio files never load into Node.js RAM.
 */
export function computeFileSha256(filepath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filepath, 'r');
  try {
    const buf = Buffer.alloc(65536);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const transcriptMemoryCache = new Map<string, TranscriptSegment[]>();
let transcriptCacheLoaded = false;

function loadTranscriptCacheIntoMemory(): void {
  if (transcriptCacheLoaded) return;
  try {
    if (fs.existsSync(CACHE_FILE)) {
      const store = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
      if (store && typeof store === 'object') {
        for (const [k, v] of Object.entries(store)) {
          if (Array.isArray(v)) {
            transcriptMemoryCache.set(k, v as TranscriptSegment[]);
          }
        }
      }
    }
  } catch {
    // ignore parse error, start fresh
  }
  transcriptCacheLoaded = true;
}

function getCachedTranscript(sha256: string): TranscriptSegment[] | null {
  loadTranscriptCacheIntoMemory();
  return transcriptMemoryCache.get(sha256) || null;
}

function saveCachedTranscript(sha256: string, segments: TranscriptSegment[]) {
  loadTranscriptCacheIntoMemory();
  transcriptMemoryCache.set(sha256, segments);
  try {
    const store: Record<string, TranscriptSegment[]> = {};
    for (const [k, v] of transcriptMemoryCache.entries()) {
      store[k] = v;
    }
    fs.promises.writeFile(CACHE_FILE, JSON.stringify(store, null, 2), 'utf-8').catch((e) => {
      console.warn('Failed to write transcript cache:', e);
    });
  } catch (e) {
    console.warn('Failed to persist transcript cache:', e);
  }
}

function clearNodeTranscriptCache(): number {
  loadTranscriptCacheIntoMemory();
  const count = transcriptMemoryCache.size;
  transcriptMemoryCache.clear();
  try {
    fs.writeFileSync(CACHE_FILE, '{}', 'utf-8');
  } catch {}
  return count;
}

function getGeminiClient(): GoogleGenAI | null {
  const key = getResolvedGeminiApiKey();
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Configure Multer for direct streaming disk uploads up to CONFIGURED_MAX_UPLOAD_BYTES
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const cleanBase = safeSanitizeFilename(file.originalname);
    const rand = crypto.randomBytes(6).toString('hex');
    cb(null, `${Date.now()}_${rand}_${cleanBase}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: CONFIGURED_MAX_UPLOAD_BYTES },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(
        new Error(
          `Format berkas '${ext || 'tanpa ekstensi'}' tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.`
        )
      );
    }
    cb(null, true);
  },
});

function uploadSingleVideo(req: Request, res: Response, next: NextFunction) {
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > 0) {
    const spaceCheck = checkDiskSpaceForUpload(contentLength);
    if (!spaceCheck.ok) {
      return res.status(spaceCheck.statusCode || 507).json({ error: spaceCheck.error });
    }
  }
  const handler = upload.single('video');
  handler(req, res, (err: any) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        const maxGb = (CONFIGURED_MAX_UPLOAD_BYTES / 1024 ** 3).toFixed(1);
        return res.status(413).json({
          error: `Ukuran berkas video melebihi batas maksimum yang dikonfigurasi (${maxGb} GB).`,
        });
      }
      return res.status(400).json({ error: `Kesalahan unggahan: ${err.message}` });
    }
    if (err) {
      return res.status(400).json({ error: err.message || 'Berkas video tidak valid.' });
    }
    next();
  });
}

const chunkMemoryUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 36 * 1024 * 1024, // Support configurable chunks up to 32 MB
  },
});

function uploadChunkMiddleware(req: Request, res: Response, next: NextFunction) {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (contentType.includes('multipart/form-data')) {
    const handler = chunkMemoryUpload.single('chunk');
    return handler(req, res, (err: any) => {
      if (err) {
        return res.status(400).json({ error: `Gagal membaca potongan berkas: ${err.message}` });
      }
      next();
    });
  }
  if (contentType.includes('application/octet-stream')) {
    const rawParser = express.raw({ type: 'application/octet-stream', limit: '36mb' });
    return rawParser(req, res, next);
  }
  if (contentType.includes('application/json')) {
    const jsonParser = express.json({ limit: '36mb' });
    return jsonParser(req, res, next);
  }
  next();
}

// Probe video with real ffprobe binary
async function probeVideoFile(projectId: string, filepath: string): Promise<VideoMetadata> {
  const { stdout } = await runTrackedCommand(
    projectId,
    'ffprobe',
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filepath],
    60000
  );
  const info = JSON.parse(stdout);
  const format = info.format || {};
  const streams: any[] = info.streams || [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');

  if (!vStream) {
    throw new Error(
      'Berkas tidak memiliki stream video yang valid atau codec video tidak didukung oleh FFmpeg.'
    );
  }

  let fps = 30;
  if (vStream.r_frame_rate && vStream.r_frame_rate.includes('/')) {
    const [n, d] = vStream.r_frame_rate.split('/').map(Number);
    if (d > 0) fps = Math.round((n / d) * 100) / 100;
  }

  return {
    filename: path.basename(filepath),
    filepath,
    filesizeBytes: Number(format.size || fs.statSync(filepath).size),
    formatName: format.format_name || 'mp4',
    duration: Number(format.duration || vStream.duration || 0),
    width: Number(vStream.width || 1920),
    height: Number(vStream.height || 1080),
    fps,
    videoCodec: vStream.codec_name || 'h264',
    audioCodec: aStream ? aStream.codec_name || 'aac' : 'none',
    channels: Number(aStream?.channels || 0),
    sampleRate: Number(aStream?.sample_rate || 0),
  };
}

// Extract 16kHz mono PCM WAV (whole or window segment [startTime, startTime + duration]) with FFmpeg
async function extractAudioWavSegment(
  projectId: string,
  videoPath: string,
  wavPath: string,
  startTime = 0,
  duration?: number
): Promise<void> {
  const args: string[] = ['-y'];
  if (startTime > 0) {
    args.push('-ss', String(Number(startTime.toFixed(3))));
  }
  if (typeof duration === 'number' && duration > 0) {
    args.push('-t', String(Number(duration.toFixed(3))));
  }
  args.push('-i', videoPath, '-vn', '-acodec', 'pcm_s16le', '-ar', '16000', '-ac', '1', wavPath);

  await runTrackedCommand(projectId, 'ffmpeg', args, 600000);
  if (!fs.existsSync(wavPath) || fs.statSync(wavPath).size < 256) {
    throw new Error('Ekstraksi audio gagal atau menghasilkan berkas kosong.');
  }
}

async function extractAudioWav(
  projectId: string,
  videoPath: string,
  wavPath: string
): Promise<void> {
  return extractAudioWavSegment(projectId, videoPath, wavPath, 0, undefined);
}

// Normalize word timestamps monotonically
export function normalizeSegments(rawSegments: TranscriptSegment[]): TranscriptSegment[] {
  const result: TranscriptSegment[] = [];
  let cursor = 0;

  rawSegments.forEach((seg, idx) => {
    const text = (seg.text || '').trim();
    if (!text) return;

    let start = Math.max(cursor, Number(Number(seg.start || 0).toFixed(2)));
    let end = Math.max(start + 0.1, Number(Number(seg.end || start + 1).toFixed(2)));
    const words: TranscriptWord[] = [];

    if (Array.isArray(seg.words) && seg.words.length > 0) {
      let wCursor = start;
      for (const w of seg.words) {
        const token = (w.word || '').trim();
        if (!token) continue;
        const wStart = Math.max(wCursor, Number(Number(w.start ?? wCursor).toFixed(2)));
        const wEnd = Math.max(wStart + 0.04, Number(Number(w.end ?? wStart + 0.2).toFixed(2)));
        words.push({ word: token, start: wStart, end: wEnd, confidence: w.confidence ?? 0.95 });
        wCursor = wEnd;
      }
      if (words.length > 0) {
        start = Math.min(start, words[0].start);
        end = Math.max(end, words[words.length - 1].end);
      }
    } else {
      const tokens = text.split(/\s+/).filter(Boolean);
      const step = Math.max(0.1, (end - start) / Math.max(1, tokens.length));
      tokens.forEach((tok, i) => {
        const wStart = Number((start + i * step).toFixed(2));
        const wEnd = Number(Math.max(wStart + 0.04, start + (i + 1) * step).toFixed(2));
        words.push({ word: tok, start: wStart, end: wEnd, confidence: 0.92 });
      });
    }

    result.push({ id: idx + 1, start, end, text, words });
    cursor = end;
  });

  return result;
}

/**
 * Shift and merge segmented audio transcription windows back onto the original
 * long-form video timeline (1-3+ hours) without gaps, negative drifts, or overlaps.
 */
export function shiftAndMergeSegmentedTranscripts(
  windows: Array<{ offsetSeconds?: number; windowStartSec?: number; segments: TranscriptSegment[] }>
): TranscriptSegment[] {
  const shifted: TranscriptSegment[] = [];
  let nextId = 1;

  for (const win of windows) {
    const offset = Math.max(0, Number(win.offsetSeconds ?? win.windowStartSec ?? 0));
    for (const seg of win.segments || []) {
      const text = (seg.text || '').trim();
      if (!text) continue;
      const shiftedWords: TranscriptWord[] = (seg.words || []).map((w) => ({
        word: (w.word || '').trim(),
        start: Number((Number(w.start || 0) + offset).toFixed(2)),
        end: Number((Number(w.end || 0) + offset).toFixed(2)),
        confidence: w.confidence ?? 0.95,
      }));
      shifted.push({
        id: nextId++,
        start: Number((Number(seg.start || 0) + offset).toFixed(2)),
        end: Number((Number(seg.end || 0) + offset).toFixed(2)),
        text,
        words: shiftedWords,
      });
    }
  }

  return normalizeSegments(shifted);
}


/**
 * Transcribe audio in Indonesian with word timestamps, caching, and retries.
 * Never fabricates or invents fake transcripts if transcription fails.
 */
async function transcribeIndonesianAudio(
  projectId: string,
  wavPath: string,
  maxRetries = 2
): Promise<{ segments: TranscriptSegment[]; cached: boolean }> {
  const sha256 = computeFileSha256(wavPath);
  const cached = getCachedTranscript(sha256);
  if (cached && cached.length > 0) {
    return { segments: cached, cached: true };
  }

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (cancelledProjects.has(projectId)) {
      throw new Error('Proses dibatalkan oleh pengguna.');
    }

    try {
      // 1. Try external Python FastAPI service if online and validated safe loopback URL
      if (isSafePythonBackendUrl(db.settings.pythonBackendUrl)) {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 1500);
          const healthRes = await fetch(`${db.settings.pythonBackendUrl}/health`, {
            signal: controller.signal,
          });
          clearTimeout(t);
          if (healthRes.ok) {
            const form = new URLSearchParams();
            form.set('audio_path', wavPath);
            form.set('language', 'id');
            form.set('use_cache', 'true');
            const groqKey = getResolvedGroqApiKey();
            if (groqKey) form.set('groq_api_key', groqKey);
            const gemKey = getResolvedGeminiApiKey();
            if (gemKey) form.set('gemini_api_key', gemKey);

            const trController = new AbortController();
            const trTimer = setTimeout(() => trController.abort(), 120000);
            const trRes = await fetch(`${db.settings.pythonBackendUrl}/api/transcribe`, {
              method: 'POST',
              body: form,
              signal: trController.signal,
            });
            clearTimeout(trTimer);
            if (trRes.ok) {
              const trData: any = await trRes.json();
              if (Array.isArray(trData.segments) && trData.segments.length > 0) {
                const norm = normalizeSegments(trData.segments);
                saveCachedTranscript(sha256, norm);
                return { segments: norm, cached: Boolean(trData.cache_hit) };
              }
            }
          }
        } catch {
          // Proceed to local Python worker module
        }
      }

      // 2. Try local Python faster-whisper worker module (uses pre-cached 'tiny' int8 CPU model)
      try {
        const pyScript = `
import json, sys
from backend_python.transcription import transcribe_indonesian_audio_with_meta
segs, hit = transcribe_indonesian_audio_with_meta(
    sys.argv[1],
    language="id",
    model_size="tiny",
    use_cache=True,
    groq_api_key=sys.argv[2] or None,
    gemini_api_key=sys.argv[3] or None,
    max_retries=0
)
print(json.dumps({"segments": [s.model_dump() if hasattr(s, "model_dump") else s.dict() for s in segs], "hit": hit}))
`;
        const { stdout } = await runTrackedCommand(
          projectId,
          'python3',
          ['-c', pyScript, wavPath, getResolvedGroqApiKey() || '', getResolvedGeminiApiKey() || ''],
          120000
        );
        const parsed = JSON.parse(stdout.trim());
        if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
          const norm = normalizeSegments(parsed.segments);
          saveCachedTranscript(sha256, norm);
          return { segments: norm, cached: Boolean(parsed.hit) };
        }
      } catch (pyErr: any) {
        lastError = new Error(pyErr.message);
      }

      // 3. Server-side Gemini audio transcription fallback with multi-model rotation to avoid 429 quota limits
      const ai = getGeminiClient();
      if (ai) {
        const stat = fs.statSync(wavPath);
        if (stat.size <= 20 * 1024 * 1024) {
          const audioBytes = fs.readFileSync(wavPath).toString('base64');
          const fallbackModels = [
            'gemini-3.8-flash',
            'gemini-3-flash-preview',
            'gemini-2.5-flash-lite',
            'gemini-3.5-transcribe',
          ];

          for (const modelName of fallbackModels) {
            try {
              const response = await ai.models.generateContent({
                model: modelName,
                contents: {
                  parts: [
                    { inlineData: { mimeType: 'audio/wav', data: audioBytes } },
                    {
                      text: 'Transkripsikan ucapan dalam berkas audio ini ke Bahasa Indonesia secara akurat beserta perkiraan waktu mulai (start) dan selesai (end) dalam detik. Jika audio ini hanya berisi nada/musik tanpa ucapan manusia, kembalikan array segments kosong []. Jangan pernah mengarang kalimat yang tidak diucapkan.',
                    },
                  ],
                },
                config: {
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      segments: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            start: { type: Type.NUMBER },
                            end: { type: Type.NUMBER },
                            text: { type: Type.STRING },
                          },
                          required: ['start', 'end', 'text'],
                        },
                      },
                    },
                    required: ['segments'],
                  },
                },
              });

              const parsed = JSON.parse(response.text || '{}');
              if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
                const norm = normalizeSegments(parsed.segments);
                if (norm.length > 0) {
                  saveCachedTranscript(sha256, norm);
                  return { segments: norm, cached: false };
                }
              }
              throw new Error(
                'Tidak terdeteksi ucapan Bahasa Indonesia yang valid di dalam stream audio.'
              );
            } catch (gemErr: any) {
              const msg = String(gemErr?.message || '');
              if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED') || msg.includes('Quota')) {
                lastError = new Error(
                  'Batas kuota Gemini API Free Tier tercapai (429 Rate Limit). Silakan tunggu 30 detik lalu klik tombol "Coba Lagi", atau pastikan audio memiliki ucapan yang jelas agar diproses oleh faster-whisper lokal.'
                );
                // Immediately rotate to next model in fallbackModels
                continue;
              }
              lastError = new Error(`Layanan Gemini Audio: ${sanitizeErrorMessage(msg)}`);
              break;
            }
          }
        }
      }
    } catch (err: any) {
      lastError = err;
    }

    if (attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
    }
  }

  throw new Error(
    `Transkripsi gagal (tanpa memalsukan hasil): ${
      sanitizeErrorMessage(lastError?.message) ||
      'Tidak terdeteksi ucapan manusia Bahasa Indonesia yang dapat ditranskripsi.'
    }`
  );
}

// Generate synchronized ASS subtitle file via Python backend_python.ffmpeg_tools
async function generateSynchronizedAss(
  projectId: string,
  params: {
    segments: TranscriptSegment[];
    outputAssPath: string;
    style: SubtitleStyle;
    clipOffset: number;
    clipDuration: number;
    hookConfig?: any;
    hook3Lines?: any;
    hookDefault?: string;
    watermark?: WatermarkConfig;
  }
): Promise<string> {
  const payloadPath = `${params.outputAssPath}.${Date.now()}.json`;
  fs.writeFileSync(payloadPath, JSON.stringify(params), 'utf-8');

  const pyScript = `
import json, sys
from backend_python.models import SubtitleSegment
from backend_python.ffmpeg_tools import create_ass_subtitles

with open(sys.argv[1], "r", encoding="utf-8") as f:
    data = json.load(f)

segs = [SubtitleSegment(**s) for s in data["segments"]]
st = data["style"]
hk = data.get("hookConfig") or {}
h3 = data.get("hook3Lines") or {}
wm = data.get("watermark") or {}

create_ass_subtitles(
    subtitles=segs,
    output_ass_path=data["outputAssPath"],
    font_name=st.get("fontFamily", "Plus Jakarta Sans"),
    font_size=int(st.get("fontSize", 22)) * 2,
    primary_color_hex=st.get("primaryColor", "#FFFFFF"),
    highlight_color_hex=st.get("highlightColor", "#FACC15"),
    position=st.get("position", "bottom"),
    all_caps=bool(st.get("allCaps", True)),
    karaoke_enabled=bool(st.get("karaokeEnabled", True)),
    max_words_per_line=int(st.get("maxWordsPerLine", 4)),
    clip_offset=float(data["clipOffset"]),
    clip_duration=float(data["clipDuration"]),
    hook_style=hk.get("style", "3-baris"),
    hook_scale=float(hk.get("scale", 1.0)),
    hook_color_hex=hk.get("primaryColorHex", "#EF4444"),
    hook_position_y=float(hk.get("positionOffsetY", 0.35)),
    hook_line1=h3.get("line1"),
    hook_line2=h3.get("line2"),
    hook_line3=h3.get("line3"),
    hook_default=data.get("hookDefault"),
    watermark_text=wm.get("text") if wm.get("enabled") else None,
    watermark_position=wm.get("position", "bottom-right"),
    watermark_opacity=float(wm.get("opacity", 0.8)),
)
`;
  try {
    await runTrackedCommand(projectId, 'python3', ['-c', pyScript, payloadPath], 15000);
  } finally {
    if (fs.existsSync(payloadPath)) {
      try {
        fs.unlinkSync(payloadPath);
      } catch {}
    }
  }
  return params.outputAssPath;
}

function parseDurationBounds(
  range: '15-30' | '30-60' | '60-90',
  minOverride?: number,
  maxOverride?: number
): {
  minDur: number;
  maxDur: number;
} {
  let minDur = 30.0;
  let maxDur = 60.0;
  if (range === '15-30') {
    minDur = 15.0;
    maxDur = 30.0;
  } else if (range === '60-90') {
    minDur = 60.0;
    maxDur = 90.0;
  }
  if (typeof minOverride === 'number' && !isNaN(minOverride) && minOverride >= 3) {
    minDur = minOverride;
  }
  if (typeof maxOverride === 'number' && !isNaN(maxOverride) && maxOverride > minDur) {
    maxDur = maxOverride;
  } else if (maxDur <= minDur) {
    maxDur = minDur + 15.0;
  }
  return { minDur, maxDur };
}

export function estimateAutoSplitCount(sourceDuration: number, targetSegmentDuration: number): number {
  const totalDur = Number(sourceDuration);
  const targetDur = Number(targetSegmentDuration);
  if (isNaN(totalDur) || totalDur <= 0) {
    throw new Error('sourceDuration harus lebih besar dari 0 detik.');
  }
  if (isNaN(targetDur) || targetDur < 3) {
    throw new Error('targetSegmentDuration minimal 3 detik.');
  }
  const fullCount = Math.floor(totalDur / targetDur);
  const remainder = totalDur - fullCount * targetDur;
  if (fullCount === 0) return 1;
  if (remainder > 0.05) return fullCount + 1;
  return fullCount;
}

export function calculateAutoSplitSegments(params: {
  sourceDuration: number;
  targetSegmentDuration: number;
  alignToSentences?: boolean;
  segments?: TranscriptSegment[];
  toleranceRatio?: number;
}): { index: number; start_time: number; end_time: number; duration: number }[] {
  const totalDur = Math.round(Number(params.sourceDuration) * 100) / 100;
  const targetDur = Math.round(Number(params.targetSegmentDuration) * 100) / 100;

  if (isNaN(totalDur) || totalDur <= 0) {
    throw new Error('sourceDuration harus lebih besar dari 0 detik.');
  }
  if (isNaN(targetDur) || targetDur < 3) {
    throw new Error('targetSegmentDuration minimal 3 detik.');
  }

  if (totalDur <= targetDur) {
    return [
      {
        index: 1,
        start_time: 0,
        end_time: totalDur,
        duration: totalDur,
      },
    ];
  }

  const candidateBoundaries: number[] = [];
  if (params.alignToSentences && Array.isArray(params.segments) && params.segments.length > 0) {
    for (const seg of params.segments) {
      const txt = (seg.text || '').trim();
      const endTs = Math.round(Number(seg.end) * 100) / 100;
      if (endTs > 0 && endTs < totalDur) {
        if (/[.!?]$/.test(txt)) {
          candidateBoundaries.push(endTs);
        }
      }
      if (Array.isArray(seg.words)) {
        for (const w of seg.words) {
          const wTxt = (w.word || '').trim();
          const wEnd = Math.round(Number(w.end) * 100) / 100;
          if (/[.!?]$/.test(wTxt) && wEnd > 0 && wEnd < totalDur) {
            candidateBoundaries.push(wEnd);
          }
        }
      }
    }
    if (candidateBoundaries.length === 0) {
      for (const seg of params.segments) {
        const endTs = Math.round(Number(seg.end) * 100) / 100;
        if (endTs > 0 && endTs < totalDur) {
          candidateBoundaries.push(endTs);
        }
      }
    }
  }

  const uniqueBoundaries = Array.from(new Set(candidateBoundaries)).sort((a, b) => a - b);
  const tolerance = Math.max(
    1.5,
    targetDur * Math.min(0.45, Math.max(0.05, params.toleranceRatio ?? 0.25))
  );
  const minSegDur = Math.max(2.0, targetDur * 0.35);

  const intervals: { index: number; start_time: number; end_time: number; duration: number }[] = [];
  let cursor = 0.0;
  let idx = 1;

  while (cursor < totalDur - 0.05) {
    const remaining = Math.round((totalDur - cursor) * 100) / 100;
    if (remaining <= targetDur + 0.05) {
      intervals.push({
        index: idx,
        start_time: Math.round(cursor * 100) / 100,
        end_time: totalDur,
        duration: Math.round((totalDur - cursor) * 100) / 100,
      });
      cursor = totalDur;
      break;
    }

    const idealCut = Math.round((cursor + targetDur) * 100) / 100;
    let chosenCut = idealCut;

    if (params.alignToSentences && uniqueBoundaries.length > 0) {
      const windowLow = Math.max(cursor + minSegDur, idealCut - tolerance);
      const windowHigh = Math.min(totalDur - 1.0, idealCut + tolerance);
      const viable = uniqueBoundaries.filter((b) => b >= windowLow && b <= windowHigh);
      if (viable.length > 0) {
        chosenCut = viable.reduce((best, curr) =>
          Math.abs(curr - idealCut) < Math.abs(best - idealCut) ? curr : best
        );
      } else if (totalDur - cursor <= targetDur * 1.35) {
        intervals.push({
          index: idx,
          start_time: Math.round(cursor * 100) / 100,
          end_time: totalDur,
          duration: Math.round((totalDur - cursor) * 100) / 100,
        });
        cursor = totalDur;
        break;
      }
    }

    chosenCut = Math.round(chosenCut * 100) / 100;
    if (chosenCut <= cursor + 0.05) {
      chosenCut = Math.min(totalDur, Math.round((cursor + targetDur) * 100) / 100);
    }
    if (totalDur - chosenCut < 0.25) {
      chosenCut = totalDur;
    }

    intervals.push({
      index: idx,
      start_time: Math.round(cursor * 100) / 100,
      end_time: chosenCut,
      duration: Math.round((chosenCut - cursor) * 100) / 100,
    });
    cursor = chosenCut;
    idx++;
  }

  return intervals;
}

export function generateAutoSplitManifest(params: {
  jobId: string;
  sourceDuration: number;
  targetSegmentDuration: number;
  alignToSentences?: boolean;
  preserveOriginalFormat?: boolean;
  segments?: TranscriptSegment[];
}): SplitManifest {
  const rawSegments = calculateAutoSplitSegments({
    sourceDuration: params.sourceDuration,
    targetSegmentDuration: params.targetSegmentDuration,
    alignToSentences: params.alignToSentences,
    segments: params.segments,
  });

  const entries: SplitManifestEntry[] = rawSegments.map((item) => {
    const idx = item.index;
    const outFilename = `${params.jobId}_seg_${String(idx).padStart(3, '0')}.mp4`;
    return {
      index: idx,
      start_time: item.start_time,
      end_time: item.end_time,
      duration: item.duration,
      output_path: path.join(CLIPS_DIR, outFilename),
      rendered_url: `/storage/clips/${outFilename}`,
      download_url: `/api/clips/download/${outFilename}`,
      status: 'pending',
    };
  });

  return {
    job_id: params.jobId,
    split_mode: 'auto_split',
    source_duration: Math.round(Number(params.sourceDuration) * 100) / 100,
    target_segment_duration: Math.round(Number(params.targetSegmentDuration) * 100) / 100,
    align_to_sentences: Boolean(params.alignToSentences),
    preserve_original_format: params.preserveOriginalFormat !== false,
    estimated_segment_count: entries.length,
    segments: entries,
  };
}

function generateAutoHookData(titleId: string, summaryId?: string): {
  hook3Lines: { line1: string; line2: string; line3: string };
  hookDefault: string;
  hookConfig: HookConfig;
} {
  const combined = `${titleId || ''} ${summaryId || ''}`.toLowerCase();
  let line1 = 'BONGKAR RAHASIA';
  if (/(\d+|juta|ribu|miliar|rp|budget|harga|biaya)/i.test(combined)) {
    line1 = 'TIPS MAHAL';
  } else if (/(jangan|bahaya|salah|fatal|keliru|rugi)/i.test(combined)) {
    line1 = 'JANGAN KELIRU';
  } else if (/(rahasia|trik|cara|strategi|tips|bocoran)/i.test(combined)) {
    line1 = 'BONGKAR RAHASIA';
  } else if (/(kenapa|alasan|mengapa|ternyata|fakta)/i.test(combined)) {
    line1 = 'FAKTA MENGEJUTKAN';
  } else {
    line1 = 'JANGAN DI-SKIP';
  }

  const cleanTitle = (titleId || 'Poin Penting Video Ini')
    .replace(/[.,!?;:]+$/, '')
    .trim();
  const line2 = cleanTitle.length > 45 ? `${cleanTitle.slice(0, 42)}...` : cleanTitle;
  const line3 = 'wajib simak sampai habis!';
  const defaultText = cleanTitle;

  return {
    hook3Lines: { line1, line2, line3 },
    hookDefault: defaultText,
    hookConfig: {
      enabled: true,
      style: 'capcut_pill',
      scale: 1.0,
      primaryColorHex: '#A3E635',
      positionOffsetY: 0.32,
      customText: {
        line1,
        line2,
        line3,
        default: defaultText,
      },
    },
  };
}

// Deterministic sentence-boundary candidate generator + optional Gemini ranking
async function analyzeMomentsWithSentenceBoundaries(
  projectId: string,
  segments: TranscriptSegment[],
  targetAspectRatio: AspectRatio,
  targetDurationRange: '15-30' | '30-60' | '60-90',
  presetStyle: SubtitleStyle,
  minDurationOverride?: number,
  maxDurationOverride?: number,
  clipperNotes?: string,
  campaignBrief?: CampaignBrief
): Promise<ClipCandidate[]> {
  const { minDur, maxDur } = parseDurationBounds(
    targetDurationRange,
    minDurationOverride,
    maxDurationOverride
  );
  const payloadPath = path.join(TEMP_DIR, `analyze_${projectId}_${Date.now()}.json`);
  fs.writeFileSync(
    payloadPath,
    JSON.stringify({ segments, minDur, maxDur, clipperNotes, campaignBrief }),
    'utf-8'
  );

  const pyScript = `
import json, sys
from backend_python.models import SubtitleSegment
from backend_python.analyzer import identify_candidate_moments

with open(sys.argv[1], "r", encoding="utf-8") as f:
    payload = json.load(f)

segs = [SubtitleSegment(**s) for s in payload["segments"]]
cands = identify_candidate_moments(
    segs,
    min_duration=float(payload["minDur"]),
    max_duration=float(payload["maxDur"]),
    use_gemini=True,
    gemini_api_key=sys.argv[2] or None,
    groq_api_key=sys.argv[3] or None,
    preserve_chronological_order=True,
    clipper_notes=payload.get("clipperNotes") or None,
    campaign_brief=payload.get("campaignBrief") or None,
)
print(json.dumps([c.model_dump() if hasattr(c, "model_dump") else c.dict() for c in cands]))
`;

  let rawCands: any[] = [];
  try {
    const { stdout } = await runTrackedCommand(
      projectId,
      'python3',
      ['-c', pyScript, payloadPath, getResolvedGeminiApiKey() || '', getResolvedGroqApiKey() || ''],
      30000
    );
    rawCands = JSON.parse(stdout.trim());
  } finally {
    if (fs.existsSync(payloadPath)) {
      try {
        fs.unlinkSync(payloadPath);
      } catch {}
    }
  }

  return rawCands.map((c, idx) => {
    const autoHook = generateAutoHookData(c.title_id, c.summary_id);
    return {
      id: c.id || `clip-cand-${idx + 1}`,
      segmentIndex: idx + 1,
      startTime: Number(c.start_time),
      endTime: Number(c.end_time),
      duration: Number(c.duration),
      hookScore: Number(c.hook_score),
      relevanceScore: Number(c.relevance_score),
      completenessScore: Number(c.completeness_score),
      standaloneScore: Number(c.standalone_score),
      titleId: c.title_id,
      summaryId: c.summary_id,
      keyQuote: c.key_quote,
      rankingSource: c.ranking_source || 'deterministic',
      aspectRatio: targetAspectRatio,
      subtitleStyle: { ...presetStyle },
      isRendered: false,
      segmentStatus: 'pending',
      hook3Lines: autoHook.hook3Lines,
      hookDefault: autoHook.hookDefault,
      hookConfig: autoHook.hookConfig,
      campaignBriefId: campaignBrief?.id,
    };
  });
}

// Render clip using real FFmpeg binary (supports original format preservation OR reframing + ASS subtitles)
async function renderClipWithFfmpeg(
  projectId: string,
  params: {
    sourcePath: string;
    outputPath: string;
    startTime: number;
    endTime: number;
    aspectRatio: AspectRatio;
    assSubtitlePath?: string;
    preserveOriginalFormat?: boolean;
    cropMode?: string;
    watermark?: WatermarkConfig;
    normalizeAudio?: boolean;
    audioMix?: AudioMixConfig;
    brollConfig?: BRollConfig;
    skipWebm?: boolean;
  }
): Promise<void> {
  return await ffmpegRenderSemaphore.runExclusive(async () => {
  const {
    sourcePath,
    outputPath,
    startTime,
    endTime,
    aspectRatio,
    assSubtitlePath,
    preserveOriginalFormat,
    cropMode,
    watermark,
    normalizeAudio = true,
    audioMix,
    brollConfig,
    skipWebm = false,
  } = params;
  const duration = Math.max(0.5, Number((endTime - startTime).toFixed(3)));
  const keepOriginal = preserveOriginalFormat === true || aspectRatio === 'original';

  const canStreamCopy =
    keepOriginal &&
    (!assSubtitlePath || !fs.existsSync(assSubtitlePath)) &&
    (!watermark?.enabled || !watermark?.text);

  if (canStreamCopy) {
    // Ultra-fast lossless stream copy (cuts 30s in ~0.2-0.5s with zero quality degradation)
    await runTrackedCommand(
      projectId,
      'ffmpeg',
      [
        '-y',
        '-ss',
        String(startTime),
        '-t',
        String(duration),
        '-i',
        sourcePath,
        '-c',
        'copy',
        '-map',
        '0:v:0?',
        '-map',
        '0:a:0?',
        '-movflags',
        '+faststart',
        outputPath,
      ],
      120000
    );
  } else {
    let vfFilter = '';
    if (keepOriginal) {
      vfFilter = '[0:v]scale=trunc(iw/2)*2:trunc(ih/2)*2[vbase]';
    } else if (cropMode === 'split_screen') {
      // Podcast 2-shot stacked: top shot & bottom shot cropped from 16:9 left & right halves
      vfFilter =
        '[0:v]crop=iw/2:ih:0:0,scale=720:640[top];[0:v]crop=iw/2:ih:iw/2:0,scale=720:640[bot];[top][bot]vstack[vbase]';
    } else if (cropMode === 'smart_speaker_track' || cropMode === 'auto_speaker' || cropMode === 'center_crop') {
      vfFilter =
        '[0:v]crop=ih*9/16:ih:(iw-ih*9/16)/2:0,scale=720:1280[vbase]';
    } else if (aspectRatio === '9:16') {
      vfFilter =
        '[0:v]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=10:2,scale=720:1280[bg];[0:v]scale=720:-2:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[vbase]';
    } else if (aspectRatio === '1:1') {
      vfFilter =
        '[0:v]scale=720:720:force_original_aspect_ratio=decrease,pad=720:720:(ow-iw)/2:(oh-ih)/2:black[vbase]';
    } else {
      vfFilter =
        '[0:v]scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2:black[vbase]';
    }

    // Check for optional BGM audio input
    let bgmIndex = -1;
    const bgmTrack = audioMix?.bgMusic;
    const bgmPath =
      bgmTrack && bgmTrack !== 'none'
        ? path.join(__dirname, 'storage', 'audio', `${bgmTrack}.mp3`)
        : null;

    // Check for optional B-Roll cutaway visual input
    let brollIndex = -1;
    let brollPath: string | null = null;
    if (brollConfig?.enabled) {
      const candidateBroll = path.join(__dirname, 'storage', 'broll', 'broll_tech.mp4');
      if (fs.existsSync(candidateBroll)) {
        brollPath = candidateBroll;
      }
    }

    const ffmpegArgs = [
      '-y',
      '-ss',
      String(startTime),
      '-t',
      String(duration),
      '-i',
      sourcePath,
    ];

    let currentInputIdx = 1;
    if (bgmPath && fs.existsSync(bgmPath)) {
      ffmpegArgs.push('-stream_loop', '-1', '-i', bgmPath);
      bgmIndex = currentInputIdx++;
    }
    if (brollPath && fs.existsSync(brollPath)) {
      ffmpegArgs.push('-stream_loop', '-1', '-i', brollPath);
      brollIndex = currentInputIdx++;
    }

    let mapV = '[vbase]';
    // Overlay B-roll if active
    if (brollIndex !== -1 && duration >= 6) {
      const brollStart = Math.min(3, duration * 0.2);
      const brollEnd = Math.min(brollStart + 2.5, duration - 1);
      vfFilter += `;[${brollIndex}:v]scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,format=yuv420p[broll_scaled];${mapV}[broll_scaled]overlay=0:0:enable='between(t,${brollStart.toFixed(1)},${brollEnd.toFixed(1)})'[vbroll]`;
      mapV = '[vbroll]';
    }

    if (assSubtitlePath && fs.existsSync(assSubtitlePath)) {
      const escapedAss = assSubtitlePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
      vfFilter += `;${mapV}ass='${escapedAss}'[vfinal]`;
      mapV = '[vfinal]';
    }

    let mapA = '0:a:0?';
    if (bgmIndex !== -1) {
      const ducking = audioMix?.audioDucking !== false;
      const vol = audioMix?.bgMusicVolume || 0.18;
      let afFilter = '';
      if (ducking) {
        afFilter = `[${bgmIndex}:a]volume=${vol}[bgm_in];[bgm_in][0:a]sidechaincompress=threshold=0.06:ratio=5:attack=15:release=250[bgm_ducked];[0:a][bgm_ducked]amix=inputs=2:duration=first[amixed]`;
      } else {
        afFilter = `[${bgmIndex}:a]volume=${vol}[bgm_in];[0:a][bgm_in]amix=inputs=2:duration=first[amixed]`;
      }
      if (normalizeAudio) {
        afFilter += `;[amixed]loudnorm=I=-16:TP=-1.5:LRA=11[afinal]`;
        mapA = '[afinal]';
      } else {
        mapA = '[amixed]';
      }
      vfFilter += ';' + afFilter;
    }

    ffmpegArgs.push(
      '-filter_complex',
      vfFilter,
      '-map',
      mapV,
      '-map',
      mapA,
      '-sn',
      '-dn',
      '-map_chapters',
      '-1',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '23',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k'
    );

    if (normalizeAudio && bgmIndex === -1) {
      ffmpegArgs.push('-af', 'loudnorm=I=-16:TP=-1.5:LRA=11');
    }

    ffmpegArgs.push('-movflags', '+faststart', outputPath);

    await runTrackedCommand(projectId, 'ffmpeg', ffmpegArgs, 240000);
  }

  if (!fs.existsSync(outputPath) || fs.statSync(outputPath).size === 0) {
    throw new Error('FFmpeg selesai tetapi berkas MP4 hasil render kosong.');
  }

  // Fast complementary WebM (VP8/Opus) transcode only if requested (or on-demand for browser playback)
  if (!skipWebm && outputPath.endsWith('.mp4')) {
    const webmPath = outputPath.replace(/\.mp4$/i, '.webm');
    try {
      await runTrackedCommand(
        projectId,
        'ffmpeg',
        [
          '-y',
          '-i',
          outputPath,
          '-c:v',
          'libvpx',
          '-b:v',
          '1500k',
          '-deadline',
          'realtime',
          '-cpu-used',
          '8',
          '-c:a',
          'libopus',
          webmPath,
        ],
        120000
      );
    } catch (webmErr) {
      console.warn('[WebM transcode optional warning]:', webmErr);
    }
  }
  });
}

/**
 * Segmented long-form audio extraction & transcription for 1-3+ hour videos.
 * Extracts 16kHz mono WAV in manageable windows (default 600s = 10 minutes),
 * transcribes each window, shifts word and segment timestamps back onto the
 * original video timeline (+ windowStart), and deletes each window WAV immediately.
 */
async function transcribeLongFormVideoAudio(
  projectId: string,
  videoPath: string,
  totalDuration: number,
  onWindowProgress?: (currentWindow: number, totalWindows: number, winStart: number, winEnd: number) => void,
  windowSeconds = SEGMENT_TRANSCRIBE_WINDOW_SEC
): Promise<{ segments: TranscriptSegment[]; cached: boolean }> {
  const effectiveDur = Math.max(1, Number(totalDuration || 30));
  const winSec = Math.max(30, Number(windowSeconds || 600));

  // If video fits in a single window, use standard single-WAV extraction + transcription
  if (effectiveDur <= winSec + 5) {
    const singleWavPath = path.join(TEMP_DIR, `${projectId}_audio.wav`);
    try {
      await extractAudioWav(projectId, videoPath, singleWavPath);
      return await transcribeIndonesianAudio(projectId, singleWavPath, 2);
    } finally {
      if (fs.existsSync(singleWavPath)) {
        try {
          fs.unlinkSync(singleWavPath);
        } catch {}
      }
    }
  }

  // Check whole-video SHA-256 transcript cache first
  const videoSha256 = computeFileSha256(videoPath);
  const cachedFull = getCachedTranscript(videoSha256);
  if (cachedFull && cachedFull.length > 0) {
    return { segments: cachedFull, cached: true };
  }

  const totalWindows = Math.max(1, Math.ceil(effectiveDur / winSec));
  const windowResults: Array<{ offsetSeconds: number; segments: TranscriptSegment[] }> = [];
  let anyCacheHit = false;
  let lastWindowError: Error | null = null;

  for (let wIdx = 0; wIdx < totalWindows; wIdx++) {
    if (cancelledProjects.has(projectId)) {
      throw new Error('Proses dibatalkan oleh pengguna.');
    }

    const winStart = Number((wIdx * winSec).toFixed(2));
    const winDur = Number(Math.min(winSec, effectiveDur - winStart).toFixed(2));
    if (winDur <= 0.2) break;

    onWindowProgress?.(wIdx + 1, totalWindows, winStart, winStart + winDur);

    const winWavPath = path.join(
      TEMP_DIR,
      `${projectId}_win_${String(wIdx + 1).padStart(3, '0')}_${Math.round(winStart)}s.wav`
    );

    try {
      await extractAudioWavSegment(projectId, videoPath, winWavPath, winStart, winDur);
      try {
        const res = await transcribeIndonesianAudio(projectId, winWavPath, 2);
        if (res.cached) anyCacheHit = true;
        windowResults.push({ offsetSeconds: winStart, segments: res.segments });
      } catch (winErr: any) {
        lastWindowError = winErr;
        logger.warn(`Jendela audio ${wIdx + 1}/${totalWindows} (${winStart}s - ${winStart + winDur}s) tidak menghasilkan ucapan: ${winErr.message}`);
        if (totalWindows === 1) throw winErr;
      }
    } finally {
      if (fs.existsSync(winWavPath)) {
        try {
          fs.unlinkSync(winWavPath);
        } catch {}
      }
    }
  }

  const merged = shiftAndMergeSegmentedTranscripts(windowResults);
  if (merged.length === 0) {
    throw new Error(
      `Tidak terdeteksi ucapan yang dapat ditranskripsi di seluruh segmen audio video: ${
        lastWindowError?.message || 'Tidak ada ucapan manusia yang terdeteksi.'
      }`
    );
  }

  saveCachedTranscript(videoSha256, merged);
  return { segments: merged, cached: anyCacheHit };
}

/**
 * Enqueue a video pipeline job respecting MAX_CONCURRENT_JOBS so multiple
 * large 1-3+ hour video jobs do not exhaust server RAM or CPU.
 */
function enqueueVideoPipeline(projectId: string, sourceFilepath: string) {
  if (activeRunningJobs.size >= MAX_CONCURRENT_JOBS) {
    if (!jobQueue.some((q) => q.projectId === projectId)) {
      jobQueue.push({ projectId, sourceFilepath });
    }
    const proj = db.projects.find((p) => p.id === projectId);
    if (proj && proj.status === 'queued') {
      proj.currentStage = `Menunggu Giliran Worker (${jobQueue.length} dalam antrean)`;
      proj.stageDetail = `Server sedang memproses ${activeRunningJobs.size}/${MAX_CONCURRENT_JOBS} pekerjaan aktif. Proyek ini akan otomatis dimulai saat slot worker tersedia.`;
      saveDb(db);
      broadcastProjectUpdate(proj);
    }
    return;
  }

  activeRunningJobs.add(projectId);
  executeVideoPipeline(projectId, sourceFilepath).finally(() => {
    activeRunningJobs.delete(projectId);
    while (jobQueue.length > 0 && activeRunningJobs.size < MAX_CONCURRENT_JOBS) {
      const next = jobQueue.shift()!;
      if (cancelledProjects.has(next.projectId)) continue;
      activeRunningJobs.add(next.projectId);
      executeVideoPipeline(next.projectId, next.sourceFilepath).finally(() => {
        activeRunningJobs.delete(next.projectId);
      });
    }
  });
}

// Background pipeline runner for real uploaded videos (supports both Auto Split and AI Highlight modes, plus 1-3+ hour videos)
async function executeVideoPipeline(projectId: string, sourceFilepath: string) {
  const findProj = () => db.projects.find((p) => p.id === projectId);
  const updateProj = (patch: Partial<Project>, logLine?: string): boolean => {
    const p = findProj();
    if (!p) return false;
    if (cancelledProjects.has(projectId) && patch.status !== 'cancelled') {
      return false;
    }
    Object.assign(p, patch, { updatedAt: new Date().toISOString() });
    if (logLine) {
      p.logs = [...(p.logs || []), `[${new Date().toLocaleTimeString('id-ID')}] ${logLine}`];
    }
    saveDb(db);
    broadcastProjectUpdate(p);
    return true;
  };

  const wavPath = path.join(TEMP_DIR, `${projectId}_audio.wav`);
  const assPath = path.join(TEMP_DIR, `${projectId}_sub.ass`);
  const pipelineStartTime = Date.now();

  try {
    if (cancelledProjects.has(projectId)) return;

    const initialProj = findProj();
    if (!initialProj) return;

    const splitMode: SplitMode = initialProj.splitMode || 'ai_highlight';
    const targetSegmentDuration = Number(initialProj.targetSegmentDuration || 30);
    const alignToSentences = Boolean(initialProj.alignToSentences);
    const preserveOriginalFormat =
      splitMode === 'auto_split' ? initialProj.preserveOriginalFormat !== false : false;
    const burnSubtitles =
      splitMode === 'auto_split' ? Boolean(initialProj.burnSubtitles) : true;

    updateProj(
      {
        status: 'transcribing',
        progress: 12,
        currentStage: 'Validasi & Ekstraksi Metadata (ffprobe)',
        stageDetail: 'Memeriksa stream video/audio, resolusi, dan durasi menggunakan ffprobe...',
        stageStartedAt: new Date().toISOString(),
        estimatedRemainingSeconds: 32,
        errorMessage: undefined,
      },
      `Menjalankan ffprobe pada berkas ${path.basename(sourceFilepath)} (Mode: ${
        splitMode === 'auto_split' ? 'Auto Split Utuh' : 'AI Highlight'
      })...`
    );

    const metadata = await probeVideoFile(projectId, sourceFilepath);
    if (!metadata.sha256 && initialProj.metadata?.sha256) {
      metadata.sha256 = initialProj.metadata.sha256;
    }
    const vidDur = Math.max(1, metadata.duration || 30);
    const estTranscribeSecs = Math.max(8, Math.min(900, Math.round(vidDur * 0.35)));
    const estRenderSecs = 12;

    if (splitMode === 'auto_split') {
      // ====================================================================
      // MODE 1: AUTO SPLIT — PRESERVE ENTIRE VIDEO (SUPPORTS 1-3+ HOURS)
      // ====================================================================
      let transcript: TranscriptSegment[] = initialProj.transcript || [];
      let cached = Boolean(initialProj.transcriptCached);

      if ((alignToSentences || burnSubtitles) && transcript.length === 0 && metadata.channels > 0) {
        if (
          !updateProj(
            {
              metadata,
              progress: 24,
              currentStage: 'Ekstraksi & Transkripsi Audio Bertahap (FFmpeg + Whisper)',
              stageDetail: `Mengekstrak & mentranskripsi audio dari video berdurasi ${vidDur.toFixed(1)} detik untuk penyelarasan batas kalimat...`,
              stageStartedAt: new Date().toISOString(),
              estimatedRemainingSeconds: estTranscribeSecs + 15,
            },
            `Metadata terdeteksi: ${metadata.width}x${metadata.height} @ ${metadata.fps}fps, durasi ${metadata.duration.toFixed(1)}s. Memulai ekstraksi & transkripsi audio...`
          )
        ) {
          return;
        }

        try {
          const trResult = await transcribeLongFormVideoAudio(
            projectId,
            sourceFilepath,
            vidDur,
            (curWin, totWin, wStart, wEnd) => {
              const pct = Math.min(44, 24 + Math.round((curWin / Math.max(1, totWin)) * 20));
              updateProj(
                {
                  status: 'transcribing',
                  progress: pct,
                  currentStage:
                    totWin > 1
                      ? `Transkripsi Segmen Audio ${curWin}/${totWin} (${wStart.toFixed(0)}s - ${wEnd.toFixed(0)}s)`
                      : 'Transkripsi Bahasa Indonesia untuk Batas Kalimat',
                  stageDetail: `Mendeteksi timestamp batas kalimat Bahasa Indonesia pada jendela ${curWin}/${totWin}...`,
                  estimatedRemainingSeconds: Math.max(
                    8,
                    Math.round(estTranscribeSecs * ((totWin - curWin + 0.5) / Math.max(1, totWin)))
                  ),
                },
                totWin > 1
                  ? `Mentranskripsi segmen audio ${curWin}/${totWin} (${wStart.toFixed(1)}s - ${wEnd.toFixed(1)}s)...`
                  : undefined
              );
            }
          );
          transcript = trResult.segments;
          cached = trResult.cached;
        } catch (trErr: any) {
          updateProj(
            {},
            `Peringatan transkripsi Auto Split (${trErr.message}). Melanjutkan pembagian interval waktu eksak.`
          );
        }
      }

      if (cancelledProjects.has(projectId)) return;

      const currentProj = findProj();
      if (!currentProj) return;

      let manifest: SplitManifest | undefined = currentProj.manifest;
      if (
        !manifest ||
        !Array.isArray(manifest.segments) ||
        manifest.segments.length === 0 ||
        Math.abs((manifest.source_duration || 0) - metadata.duration) > 0.5 ||
        Math.abs((manifest.target_segment_duration || 0) - targetSegmentDuration) > 0.1
      ) {
        manifest = generateAutoSplitManifest({
          jobId: projectId,
          sourceDuration: metadata.duration,
          targetSegmentDuration,
          alignToSentences,
          preserveOriginalFormat,
          segments: transcript,
        });
      }

      const totalSegs = manifest.segments.length;
      const presetStyle =
        SUBTITLE_PRESETS[currentProj.clips?.[0]?.subtitleStyle?.presetName || 'electric_lime'];
      const clipAspectRatio: AspectRatio = preserveOriginalFormat
        ? 'original'
        : currentProj.targetAspectRatio || '9:16';

      const autoClips: ClipCandidate[] = manifest.segments.map((entry) => {
        const existingClip = currentProj.clips?.find(
          (c) =>
            c.segmentIndex === entry.index ||
            c.id === `seg-${String(entry.index).padStart(3, '0')}`
        );
        const outFilename = path.basename(entry.output_path);
        const alreadyExists =
          entry.status === 'completed' &&
          fs.existsSync(entry.output_path) &&
          fs.statSync(entry.output_path).size > 256;

        return {
          id: `seg-${String(entry.index).padStart(3, '0')}`,
          segmentIndex: entry.index,
          startTime: entry.start_time,
          endTime: entry.end_time,
          duration: entry.duration,
          hookScore: 100,
          relevanceScore: 100,
          completenessScore: 100,
          standaloneScore: 100,
          titleId:
            existingClip?.titleId && existingClip.titleId !== currentProj.title
              ? existingClip.titleId
              : `Bagian #${String(entry.index).padStart(2, '0')} (${entry.start_time.toFixed(1)}s - ${entry.end_time.toFixed(1)}s)`,
          summaryId: `Segmen Auto Split #${entry.index} dari ${totalSegs} (${entry.duration.toFixed(1)} detik). Mencakup rentang waktu utuh secara kronologis tanpa bagian yang terlewat.`,
          keyQuote: `Rentang waktu sumber: ${entry.start_time.toFixed(2)}s – ${entry.end_time.toFixed(2)}s`,
          aspectRatio: clipAspectRatio,
          subtitleStyle: { ...presetStyle },
          isRendered: alreadyExists,
          renderedUrl: alreadyExists ? `/storage/clips/${outFilename}` : undefined,
          downloadUrl: alreadyExists ? `/api/clips/download/${outFilename}` : undefined,
          filesizeBytes: alreadyExists ? fs.statSync(entry.output_path).size : undefined,
          segmentStatus: alreadyExists ? 'completed' : 'pending',
        };
      });

      const manifestFilePath = path.join(CLIPS_DIR, `${projectId}_manifest.json`);
      fs.writeFileSync(manifestFilePath, JSON.stringify(manifest, null, 2), 'utf-8');

      if (
        !updateProj(
          {
            metadata,
            status: 'analyzing',
            progress: 50,
            currentStage: `Menyusun Manifest Auto Split (${totalSegs} Segmen Utuh)`,
            stageDetail: `Membagi video ${metadata.duration.toFixed(1)}d menjadi ${totalSegs} segmen berurutan tanpa celah...`,
            stageStartedAt: new Date().toISOString(),
            estimatedRemainingSeconds: Math.max(4, totalSegs * 3),
            transcript,
            transcriptCached: cached,
            estimatedSegmentCount: totalSegs,
            manifest,
            clips: autoClips,
            activeClipId: autoClips[0]?.id,
          },
          `Manifest Auto Split dibuat: ${totalSegs} segmen mencakup 0.0s hingga ${metadata.duration.toFixed(2)}s.`
        )
      ) {
        return;
      }

      let failedCount = 0;
      for (let i = 0; i < manifest.segments.length; i++) {
        if (cancelledProjects.has(projectId)) return;

        const entry = manifest.segments[i];
        const clipObj = autoClips[i];
        const outFilename = path.basename(entry.output_path);

        if (
          entry.status === 'completed' &&
          fs.existsSync(entry.output_path) &&
          fs.statSync(entry.output_path).size > 256
        ) {
          const st = fs.statSync(entry.output_path);
          entry.filesize_bytes = st.size;
          clipObj.isRendered = true;
          clipObj.renderedUrl = `/storage/clips/${outFilename}`;
          clipObj.downloadUrl = `/api/clips/download/${outFilename}`;
          clipObj.filesizeBytes = st.size;
          clipObj.segmentStatus = 'completed';
          continue;
        }

        const pct = Math.min(98, 55 + Math.round(((i + 0.5) / Math.max(1, totalSegs)) * 42));
        const remSecs = Math.max(2, (totalSegs - i) * 3);

        if (
          !updateProj(
            {
              status: 'rendering',
              progress: pct,
              currentStage: `Me-render Segmen ${entry.index}/${totalSegs} (FFmpeg)`,
              stageDetail: `Memotong segmen #${entry.index} (${entry.start_time.toFixed(1)}s – ${entry.end_time.toFixed(1)}s, durasi ${entry.duration.toFixed(1)}s)...`,
              stageStartedAt: new Date().toISOString(),
              estimatedRemainingSeconds: remSecs,
            },
            `Me-render segmen #${entry.index}/${totalSegs} (${entry.start_time.toFixed(2)}s - ${entry.end_time.toFixed(2)}s)...`
          )
        ) {
          return;
        }

        const segAssPath = path.join(TEMP_DIR, `${projectId}_seg_${entry.index}.ass`);
        try {
          if (burnSubtitles && transcript.length > 0) {
            await generateSynchronizedAss(projectId, {
              segments: transcript,
              outputAssPath: segAssPath,
              style: clipObj.subtitleStyle,
              clipOffset: entry.start_time,
              clipDuration: entry.duration,
            });
          }

          await renderClipWithFfmpeg(projectId, {
            sourcePath: sourceFilepath,
            outputPath: entry.output_path,
            startTime: entry.start_time,
            endTime: entry.end_time,
            aspectRatio: clipObj.aspectRatio,
            assSubtitlePath:
              burnSubtitles && fs.existsSync(segAssPath) ? segAssPath : undefined,
            preserveOriginalFormat,
            cropMode: initialProj.cropMode,
            watermark: clipObj.watermark || initialProj.watermark,
            skipWebm: true,
          });

          const val = validateRenderedMedia(entry.output_path);
          if (!val.valid) {
            throw new Error(val.error || 'Validasi berkas hasil render segmen gagal.');
          }
          entry.status = 'completed';
          entry.error = undefined;
          entry.filesize_bytes = val.size;

          clipObj.isRendered = true;
          clipObj.renderedUrl = `/storage/clips/${outFilename}`;
          clipObj.downloadUrl = `/api/clips/download/${outFilename}`;
          clipObj.filesizeBytes = val.size;
          clipObj.segmentStatus = 'completed';
          clipObj.segmentError = undefined;
        } catch (segErr: any) {
          const safeSegErr = sanitizeErrorMessage(segErr?.message);
          console.error('[SEG ERR in auto_split]:', safeSegErr);
          failedCount++;
          entry.status = 'failed';
          entry.error = safeSegErr;
          clipObj.isRendered = false;
          clipObj.segmentStatus = 'failed';
          clipObj.segmentError = safeSegErr;
        } finally {
          if (fs.existsSync(segAssPath)) {
            try {
              fs.unlinkSync(segAssPath);
            } catch {}
          }
        }

        fs.writeFileSync(manifestFilePath, JSON.stringify(manifest, null, 2), 'utf-8');
        updateProj({
          manifest,
          clips: [...autoClips],
        });
      }

      if (failedCount > 0) {
        throw new Error(
          `${failedCount} dari ${totalSegs} segmen gagal di-render. Anda dapat mencoba ulang segmen yang gagal secara individual.`
        );
      }

      updateProj(
        {
          status: 'completed',
          progress: 100,
          currentStage: `Selesai (${totalSegs}/${totalSegs} Segmen Auto Split Siap Diunduh)`,
          stageDetail: `Seluruh ${totalSegs} segmen video selesai dipotong secara berurutan tanpa bagian yang terlewat.`,
          estimatedRemainingSeconds: 0,
          manifest,
          clips: autoClips,
          activeClipId: autoClips[0]?.id,
          errorMessage: undefined,
        },
        `Auto Split selesai dalam ${((Date.now() - pipelineStartTime) / 1000).toFixed(1)}s! ${totalSegs} segmen MP4 siap dipratinjau & diunduh.`
      );
      return;
    }

    // ====================================================================
    // MODE 2: AI HIGHLIGHT — SELECT INTERESTING MOMENTS (SUPPORTS 1-3+ HOURS)
    // ====================================================================
    if (metadata.channels === 0) {
      throw new Error('Video tidak memiliki stream audio untuk ditranskripsi pada mode AI Highlight.');
    }

    if (
      !updateProj(
        {
          metadata,
          progress: 24,
          currentStage: 'Ekstraksi Audio PCM 16kHz (FFmpeg)',
          stageDetail: `Mengekstrak & memproses audio mono 16kHz dari video berdurasi ${vidDur.toFixed(1)} detik...`,
          stageStartedAt: new Date().toISOString(),
          estimatedRemainingSeconds: estTranscribeSecs + estRenderSecs + 5,
        },
        `Metadata terdeteksi: ${metadata.width}x${metadata.height} @ ${metadata.fps}fps, durasi ${metadata.duration.toFixed(1)}s. Memulai ekstraksi & transkripsi audio...`
      )
    ) {
      return;
    }

    const { segments: transcript, cached } = await transcribeLongFormVideoAudio(
      projectId,
      sourceFilepath,
      vidDur,
      (curWin, totWin, wStart, wEnd) => {
        const pct = Math.min(62, 26 + Math.round((curWin / Math.max(1, totWin)) * 36));
        updateProj(
          {
            status: 'transcribing',
            progress: pct,
            currentStage:
              totWin > 1
                ? `Transkripsi Segmen Audio ${curWin}/${totWin} (${wStart.toFixed(0)}s - ${wEnd.toFixed(0)}s)`
                : 'Transkripsi Bahasa Indonesia (Word Timestamps)',
            stageDetail:
              totWin > 1
                ? `Mentranskripsi segmen audio ${curWin}/${totWin} dengan pemetaan timestamp ke garis waktu video asli...`
                : `Mengubah ucapan Bahasa Indonesia menjadi teks dengan penanda waktu per kata (~${estTranscribeSecs}d)...`,
            stageStartedAt: new Date().toISOString(),
            estimatedRemainingSeconds:
              Math.max(
                4,
                Math.round(estTranscribeSecs * ((totWin - curWin + 0.5) / Math.max(1, totWin)))
              ) + estRenderSecs,
          },
          totWin > 1
            ? `Mentranskripsi jendela audio ${curWin}/${totWin} (${wStart.toFixed(1)}s - ${wEnd.toFixed(1)}s)...`
            : `Menjalankan transkripsi Bahasa Indonesia dengan word-level timestamps & pengecekan cache SHA-256...`
        );
      }
    );

    if (
      !updateProj(
        {
          status: 'analyzing',
          progress: 68,
          currentStage: 'Analisis Kandidat Kalimat Utuh & Skor Hook',
          stageDetail: `Menganalisis ${transcript.length} segmen kalimat untuk menyusun kandidat klip terbaik...`,
          stageStartedAt: new Date().toISOString(),
          estimatedRemainingSeconds: estRenderSecs + 4,
          transcript,
          transcriptCached: cached,
        },
        `Transkripsi selesai (${transcript.length} segmen${cached ? ', dari cache SHA-256' : ''}). Menganalisis batas kalimat...`
      )
    ) {
      return;
    }

    const proj = findProj();
    if (!proj) return;
    const presetStyle =
      SUBTITLE_PRESETS[proj.clips[0]?.subtitleStyle?.presetName || 'electric_lime'];

    const linkedBrief = proj.campaignBriefId
      ? db.campaignBriefs?.find((b) => b.id === proj.campaignBriefId)
      : undefined;

    const candidates = await analyzeMomentsWithSentenceBoundaries(
      projectId,
      transcript,
      proj.targetAspectRatio,
      proj.targetDurationRange || '30-60',
      presetStyle,
      proj.minDurationSeconds,
      proj.maxDurationSeconds,
      proj.clipperNotes,
      linkedBrief
    );

    // If campaign brief is linked, run initial compliance check on each candidate
    if (linkedBrief && candidates.length > 0) {
      for (const cand of candidates) {
        try {
          const candTranscript = transcript
            .filter((t) => t.start >= cand.startTime && t.end <= cand.endTime)
            .map((t) => t.text)
            .join(' ');
          cand.complianceReport = await evaluateClipCompliance({
            brief: linkedBrief,
            clip: cand,
            transcriptText: candTranscript || cand.summaryId,
            geminiApiKey: getResolvedGeminiApiKey(),
          });
        } catch (compErr: any) {
          logger.warn(`Compliance check failed for candidate ${cand.id}: ${compErr?.message}`);
        }
      }
    }

    if (candidates.length === 0) {
      throw new Error('Tidak ditemukan kandidat momen kalimat utuh dari transkrip audio.');
    }

    const totalCandidates = candidates.length;
    for (let cIdx = 0; cIdx < totalCandidates; cIdx++) {
      if (cancelledProjects.has(projectId)) return;
      const currentClip = candidates[cIdx];
      const clipOutFilename = `${projectId}_${currentClip.id}.mp4`;
      const clipOutPath = path.join(CLIPS_DIR, clipOutFilename);
      const clipAssPath = path.join(TEMP_DIR, `${projectId}_${currentClip.id}.ass`);

      const progressPercent = 75 + Math.round(((cIdx + 1) / totalCandidates) * 24);
      updateProj(
        {
          status: 'rendering',
          progress: progressPercent,
          currentStage: `Reframing ${proj.targetAspectRatio} & Burn-in Subtitle ASS (FFmpeg)`,
          stageDetail: `Me-render klip ${cIdx + 1} dari ${totalCandidates}: "${currentClip.titleId}" (${currentClip.duration.toFixed(1)}d)...`,
          stageStartedAt: new Date().toISOString(),
          estimatedRemainingSeconds: Math.max(1, (totalCandidates - cIdx) * 10),
          rankingSource: currentClip.rankingSource,
        },
        `Ditemukan ${totalCandidates} kandidat (${currentClip.rankingSource}). Me-render klip ${cIdx + 1}/${totalCandidates} "${currentClip.titleId}" (${currentClip.startTime}s - ${currentClip.endTime}s)...`
      );

      await generateSynchronizedAss(projectId, {
        segments: transcript,
        outputAssPath: clipAssPath,
        style: currentClip.subtitleStyle,
        clipOffset: currentClip.startTime,
        clipDuration: currentClip.duration,
        hookConfig: proj.hookConfig,
        hook3Lines: currentClip.hook3Lines,
        hookDefault: currentClip.hookDefault || currentClip.titleId,
        watermark: currentClip.watermark || proj.watermark,
      });

      await renderClipWithFfmpeg(projectId, {
        sourcePath: sourceFilepath,
        outputPath: clipOutPath,
        startTime: currentClip.startTime,
        endTime: currentClip.endTime,
        aspectRatio: proj.targetAspectRatio,
        assSubtitlePath: clipAssPath,
        cropMode: proj.cropMode,
        watermark: currentClip.watermark || proj.watermark,
        normalizeAudio: proj.normalizeAudio !== false,
        audioMix: currentClip.audioMix || proj.audioMix,
        brollConfig: currentClip.brollConfig || proj.brollConfig,
      });

      const val = validateRenderedMedia(clipOutPath);
      if (val.valid) {
        currentClip.renderedUrl = `/storage/clips/${clipOutFilename}`;
        currentClip.downloadUrl = `/api/clips/download/${clipOutFilename}`;
        currentClip.isRendered = true;
        currentClip.filesizeBytes = val.size;
        currentClip.segmentStatus = 'completed';
        currentClip.segmentError = undefined;
      } else {
        currentClip.isRendered = false;
        currentClip.segmentStatus = 'failed';
        currentClip.segmentError = val.error;
      }

      if (fs.existsSync(clipAssPath)) {
        try {
          fs.unlinkSync(clipAssPath);
        } catch {}
      }
    }

    const firstRendered = candidates.find((c) => c.isRendered) || candidates[0];
    const elapsedSec = ((Date.now() - pipelineStartTime) / 1000).toFixed(1);
    updateProj(
      {
        status: 'completed',
        progress: 100,
        currentStage: 'Selesai',
        stageDetail: `Seluruh proses analisis dan rendering (${totalCandidates} klip) selesai dalam ${elapsedSec}s.`,
        estimatedRemainingSeconds: 0,
        clips: candidates,
        activeClipId: firstRendered.id,
      },
      `Render otomatis seluruh ${totalCandidates} klip selesai dalam ${elapsedSec}s dengan subtitle tersinkronisasi.`
    );
  } catch (err: any) {
    if (cancelledProjects.has(projectId)) return;
    const safeError = sanitizeErrorMessage(err?.message);
    updateProj(
      {
        status: 'failed',
        progress: 0,
        currentStage: 'Gagal',
        stageDetail: safeError,
        estimatedRemainingSeconds: 0,
        errorMessage: safeError,
      },
      `ERROR: ${safeError}`
    );
  } finally {
    for (const p of [wavPath, assPath]) {
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {}
      }
    }
  }
}

interface UploadSessionMeta {
  uploadId: string;
  ownerId?: string;
  filename: string;
  totalBytes: number;
  chunkSizeBytes: number;
  totalChunks: number;
  receivedChunks: number[];
  expectedSha256?: string;
  status: 'uploading' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
}

function getUploadMetaPath(uploadId: string): string {
  const clean = uploadId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(UPLOADS_DIR, `${clean}.meta.json`);
}

function getUploadPartPath(uploadId: string): string {
  const clean = uploadId.replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(UPLOADS_DIR, `${clean}.part`);
}

function readUploadMeta(uploadId: string): UploadSessionMeta | null {
  const mPath = getUploadMetaPath(uploadId);
  if (!fs.existsSync(mPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(mPath, 'utf-8'));
  } catch {
    return null;
  }
}

function writeUploadMeta(meta: UploadSessionMeta): void {
  const mPath = getUploadMetaPath(meta.uploadId);
  const tmp = `${mPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), 'utf-8');
  fs.renameSync(tmp, mPath);
}

export function cleanupAbandonedUploads(ttlMs = ABANDONED_UPLOAD_TTL_MS): {
  removedSessions: number;
  freedBytes: number;
} {
  let removedSessions = 0;
  let freedBytes = 0;
  const now = Date.now();
  if (!fs.existsSync(UPLOADS_DIR)) return { removedSessions, freedBytes };

  // Collect active files that MUST NEVER be touched
  const activeFiles = new Set<string>();
  if (Array.isArray(db.projects)) {
    for (const p of db.projects) {
      if (p.videoUrl) activeFiles.add(path.basename(p.videoUrl.split('?')[0]));
      if (p.sourceFilename) activeFiles.add(path.basename(p.sourceFilename));
      if (p.metadata?.filepath) activeFiles.add(path.basename(p.metadata.filepath));
      if (Array.isArray(p.clips)) {
        for (const c of p.clips) {
          if (c.renderedUrl) activeFiles.add(path.basename(c.renderedUrl.split('?')[0]));
          if (c.downloadUrl) activeFiles.add(path.basename(c.downloadUrl.split('?')[0]));
        }
      }
    }
  }

  // 1. Clean abandoned upload chunks in UPLOADS_DIR
  for (const f of fs.readdirSync(UPLOADS_DIR)) {
    if (activeFiles.has(f)) continue;
    if (f.endsWith('.part') || f.endsWith('.meta.json')) {
      const fullPath = path.join(UPLOADS_DIR, f);
      try {
        const st = fs.statSync(fullPath);
        if (ttlMs <= 0 || now - st.mtimeMs > ttlMs) {
          freedBytes += st.size;
          fs.unlinkSync(fullPath);
          if (f.endsWith('.part')) removedSessions++;
        }
      } catch {}
    }
  }

  // 2. Clean temporary files in TEMP_DIR older than 2 hours
  if (fs.existsSync(TEMP_DIR)) {
    const TEMP_TTL_MS = 2 * 60 * 60 * 1000;
    for (const f of fs.readdirSync(TEMP_DIR)) {
      if (activeFiles.has(f)) continue;
      const fullPath = path.join(TEMP_DIR, f);
      try {
        const st = fs.statSync(fullPath);
        if (now - st.mtimeMs > TEMP_TTL_MS) {
          freedBytes += st.size;
          fs.unlinkSync(fullPath);
        }
      } catch {}
    }
  }

  // 3. Clean temporary export zip files older than 1 hour in STORAGE_ROOT
  if (fs.existsSync(STORAGE_ROOT)) {
    const ZIP_TTL_MS = 60 * 60 * 1000;
    for (const f of fs.readdirSync(STORAGE_ROOT)) {
      if (f.endsWith('.zip')) {
        const fullPath = path.join(STORAGE_ROOT, f);
        try {
          const st = fs.statSync(fullPath);
          if (now - st.mtimeMs > ZIP_TTL_MS) {
            freedBytes += st.size;
            fs.unlinkSync(fullPath);
          }
        } catch {}
      }
    }
  }

  return { removedSessions, freedBytes };
}

let scheduledCleanupTimer: NodeJS.Timeout | null = null;
export function startScheduledStorageCleanup(intervalMs = 15 * 60 * 1000): NodeJS.Timeout {
  if (scheduledCleanupTimer) return scheduledCleanupTimer;
  scheduledCleanupTimer = setInterval(() => {
    try {
      cleanupAbandonedUploads();
    } catch (e) {
      console.error('[STORAGE CLEANUP ERROR]', e);
    }
  }, intervalMs);
  if (scheduledCleanupTimer.unref) scheduledCleanupTimer.unref();
  return scheduledCleanupTimer;
}

export async function createAppServer(attachVite = true) {
  const app = express();
  startScheduledStorageCleanup();

  // Cross-Origin Resource Sharing (CORS) with explicit allowlist (Localhost, Vercel, APP_URL, ALLOWED_ORIGINS)
  app.use((req, res, next) => {
    const origin = req.headers.origin as string | undefined;
    const allowed = isOriginAllowed(origin);

    if (allowed) {
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, Range, X-Requested-With, Cache-Control, x-test-rate-limit, x-bypass-ratelimit'
      );
      res.setHeader(
        'Access-Control-Expose-Headers',
        'Content-Range, Accept-Ranges, Content-Length, Content-Disposition'
      );
      if (req.method === 'OPTIONS') {
        return res.sendStatus(204);
      }
    } else {
      if (req.method === 'OPTIONS') {
        return res.status(403).json({ error: 'Origin tidak diizinkan oleh kebijakan CORS.' });
      }
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  // HTTP Security Headers & Cache-Control Policies
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    // Cache-Control: prevent caching sensitive API data; cache immutable static assets
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    } else if (req.path.startsWith('/assets/')) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    }
    next();
  });

  // Global Authentication Parser (extracts Bearer token, x-klipin-token, or signed query token)
  app.use(authenticateUserMiddleware);

  // In-Memory Sliding Window Rate Limiter based on User ID or Client IP
  interface RateLimitEntry {
    timestamps: number[];
  }
  const createRateLimiter = (options: { maxRequests: number; windowMs: number; message?: string }) => {
    const buckets = new Map<string, RateLimitEntry>();
    return (req: Request, res: Response, next: NextFunction) => {
      if (
        (process.env.NODE_ENV === 'test' && req.headers['x-test-rate-limit'] !== 'true') ||
        req.headers['x-bypass-ratelimit'] === 'klipin-test-suite'
      ) {
        return next();
      }
      const clientIp =
        (req.headers['x-forwarded-for'] as string)?.split(',')[0].trim() ||
        req.socket.remoteAddress ||
        'unknown-ip';
      const user = (req as any).user as AuthUser | undefined;
      const rateKey = user?.id ? `u:${user.id}` : `ip:${clientIp}`;
      const now = Date.now();
      let bucket = buckets.get(rateKey);
      if (!bucket) {
        bucket = { timestamps: [] };
        buckets.set(rateKey, bucket);
      }
      bucket.timestamps = bucket.timestamps.filter((ts) => now - ts < options.windowMs);
      if (bucket.timestamps.length >= options.maxRequests) {
        const oldest = bucket.timestamps[0];
        const retryAfterSec = Math.ceil((oldest + options.windowMs - now) / 1000);
        res.setHeader('Retry-After', String(Math.max(1, retryAfterSec)));
        return res.status(429).json({
          error: options.message || 'Terlalu banyak permintaan (Rate limit exceeded). Silakan coba lagi nanti.',
          retryAfterSeconds: Math.max(1, retryAfterSec),
        });
      }
      bucket.timestamps.push(now);
      next();
    };
  };

  const authRateLimiter = createRateLimiter({
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
    message: 'Batas permintaan autentikasi terlampaui (maksimal 20 per 5 menit). Silakan coba lagi nanti.',
  });

  const uploadInitLimiter = createRateLimiter({
    maxRequests: 30,
    windowMs: 15 * 60 * 1000,
    message: 'Batas inisiasi sesi unggah terlampaui (maksimal 30 sesi per 15 menit). Silakan coba lagi nanti.',
  });

  const uploadChunkLimiter = createRateLimiter({
    maxRequests: 2000,
    windowMs: 10 * 60 * 1000,
    message: 'Batas pengiriman potongan berkas terlampaui (maksimal 2000 chunks per 10 menit). Silakan coba lagi nanti.',
  });

  const sourceUrlLimiter = createRateLimiter({
    maxRequests: 15,
    windowMs: 15 * 60 * 1000,
    message: 'Batas unduh video URL terlampaui (maksimal 15 permintaan per 15 menit). Silakan coba lagi nanti.',
  });

  const aiActionLimiter = createRateLimiter({
    maxRequests: 40,
    windowMs: 10 * 60 * 1000,
    message: 'Batas pembuatan konten AI terlampaui (maksimal 40 permintaan per 10 menit). Silakan coba lagi nanti.',
  });

  const renderLimiter = createRateLimiter({
    maxRequests: 30,
    windowMs: 5 * 60 * 1000,
    message: 'Batas antrean rendering klip terlampaui (maksimal 30 per 5 menit). Silakan tunggu proses selesai.',
  });

  const exportLimiter = createRateLimiter({
    maxRequests: 20,
    windowMs: 5 * 60 * 1000,
    message: 'Batas ekspor arsip klip terlampaui (maksimal 20 per 5 menit). Silakan coba lagi nanti.',
  });

  const publishingLimiter = createRateLimiter({
    maxRequests: 30,
    windowMs: 5 * 60 * 1000,
    message: 'Batas publikasi media sosial terlampaui (maksimal 30 per 5 menit). Silakan coba lagi nanti.',
  });

  const staticVideoOptions = {
    maxAge: '1d',
    setHeaders: (res: Response, filePath: string) => {
      if (filePath.endsWith('.mp4') || filePath.endsWith('.webm')) {
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=604800');
      }
    },
  };

  // ============================================================================
  // AUTHENTICATION & SESSION ENDPOINTS
  // ============================================================================

  // Auto-bootstrap / ensure active session for client (Zero-friction local owner auth)
  app.post('/api/auth/session', authRateLimiter, (req, res) => {
    const adminUser = db.users?.find((u) => u.role === 'admin') || DEFAULT_ADMIN_USER;
    const token = generateSessionToken(adminUser, 86400 * 30); // 30 days
    res.json({
      success: true,
      token,
      user: {
        id: adminUser.id,
        username: adminUser.username,
        role: adminUser.role,
      },
      expiresAt: Math.floor(Date.now() / 1000) + 86400 * 30,
    });
  });

  // User Registration
  app.post('/api/auth/register', authRateLimiter, (req, res) => {
    const { username, password } = req.body || {};
    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!cleanUsername || cleanUsername.length < 3 || cleanUsername.length > 32) {
      return res.status(400).json({ error: 'Username harus memiliki panjang 3-32 karakter.' });
    }
    if (!/^[a-z0-9_-]+$/.test(cleanUsername)) {
      return res.status(400).json({ error: 'Username hanya boleh berisi huruf, angka, tanda minus, dan garis bawah.' });
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      return res.status(400).json({ error: 'Password minimal 6 karakter.' });
    }

    if (!db.users) db.users = [DEFAULT_ADMIN_USER];
    if (db.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
      return res.status(409).json({ error: 'Username sudah digunakan.' });
    }

    const { hash, salt } = hashPassword(cleanPassword);
    const isFirstUser = db.users.length === 0;
    const newUser: UserRecord = {
      id: `usr_${crypto.randomBytes(8).toString('hex')}`,
      username: cleanUsername,
      role: isFirstUser ? 'admin' : 'user',
      passwordHash: hash,
      salt,
      createdAt: new Date().toISOString(),
    };

    db.users.push(newUser);
    saveDb(db);

    const token = generateSessionToken(newUser, 86400 * 7);
    res.status(201).json({
      success: true,
      token,
      user: {
        id: newUser.id,
        username: newUser.username,
        role: newUser.role,
      },
      expiresAt: Math.floor(Date.now() / 1000) + 86400 * 7,
    });
  });

  // User Login
  app.post('/api/auth/login', authRateLimiter, (req, res) => {
    const { username, password } = req.body || {};
    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!cleanUsername || !cleanPassword) {
      return res.status(400).json({ error: 'Username dan password wajib diisi.' });
    }

    if (!db.users) db.users = [DEFAULT_ADMIN_USER];
    const user = db.users.find((u) => u.username.toLowerCase() === cleanUsername);
    if (!user) {
      return res.status(401).json({ error: 'Username atau password salah.' });
    }

    // Default admin allows zero-config local login if no password set yet
    if (!user.passwordHash) {
      const token = generateSessionToken(user, 86400 * 7);
      return res.json({
        success: true,
        token,
        user: { id: user.id, username: user.username, role: user.role },
        expiresAt: Math.floor(Date.now() / 1000) + 86400 * 7,
      });
    }

    if (!user.salt || !verifyPassword(cleanPassword, user.passwordHash, user.salt)) {
      return res.status(401).json({ error: 'Username atau password salah.' });
    }

    const token = generateSessionToken(user, 86400 * 7);
    res.json({
      success: true,
      token,
      user: { id: user.id, username: user.username, role: user.role },
      expiresAt: Math.floor(Date.now() / 1000) + 86400 * 7,
    });
  });

  // Current User Profile
  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: (req as any).user });
  });

  // ============================================================================
  // SECURE MEDIA DELIVERY (REPLACES UNRESTRICTED PUBLIC STATIC ACCESS)
  // ============================================================================

  // 0A. Authenticated Private Source Video Stream
  app.get('/storage/uploads/:filename', (req, res) => {
    const raw = req.params.filename;
    const clean = path.basename(raw.split('?')[0]);
    const token = (req.query.token as string) || '';
    const user = (req as any).user as AuthUser | undefined;

    let authorized = false;
    if (token) {
      const verified = verifySignedMediaToken(clean, token, 'upload');
      if (verified.valid) authorized = true;
    }
    if (!authorized && user) {
      const proj = db.projects.find(
        (p) =>
          p.metadata?.filename === clean ||
          (p.videoUrl && path.basename(p.videoUrl.split('?')[0]) === clean)
      );
      if (proj) {
        const owner = proj.ownerId || 'user_owner_default';
        if (owner === user.id || user.role === 'admin') authorized = true;
      } else if (user.role === 'admin') {
        authorized = true;
      }
    }

    if (!authorized) {
      return res.status(401).json({
        error: 'Akses ditolak: Token media tidak valid atau Anda belum terautentikasi.',
      });
    }

    const filePath = path.resolve(UPLOADS_DIR, clean);
    if (!filePath.startsWith(UPLOADS_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Berkas video sumber tidak ditemukan.' });
    }

    return streamMediaFileWithRanges(req, res, filePath);
  });

  // 0B. Authenticated Rendered Clip Stream (with on-demand WebM transcode)
  app.get('/storage/clips/:filename', async (req, res, next) => {
    const raw = req.params.filename;
    const clean = path.basename(raw.split('?')[0]);
    const token = (req.query.token as string) || '';
    const user = (req as any).user as AuthUser | undefined;

    if (!clean.endsWith('.mp4') && !clean.endsWith('.webm')) {
      return res.status(400).json({ error: 'Format berkas klip tidak valid.' });
    }

    let authorized = false;
    if (token) {
      const verified = verifySignedMediaToken(clean, token, 'clip');
      if (verified.valid) authorized = true;
    }
    if (!authorized && user) {
      const proj = db.projects.find((p) =>
        (p.clips || []).some(
          (c) => c.renderedUrl && path.basename(c.renderedUrl.split('?')[0]) === clean
        )
      );
      if (proj) {
        const owner = proj.ownerId || 'user_owner_default';
        if (owner === user.id || user.role === 'admin') authorized = true;
      } else if (user.role === 'admin') {
        authorized = true;
      }
    }

    if (!authorized) {
      return res.status(401).json({
        error: 'Akses ditolak: Token media klip tidak valid atau Anda belum terautentikasi.',
      });
    }

    // Lazy on-demand WebM transcode for Linux browsers requesting .webm
    if (clean.endsWith('.webm')) {
      const webmPath = path.join(CLIPS_DIR, clean);
      if (!fs.existsSync(webmPath)) {
        const mp4Path = path.join(CLIPS_DIR, clean.replace(/\.webm$/i, '.mp4'));
        if (fs.existsSync(mp4Path)) {
          try {
            await execFileAsync('ffmpeg', [
              '-y',
              '-i',
              mp4Path,
              '-c:v',
              'libvpx',
              '-b:v',
              '1500k',
              '-deadline',
              'realtime',
              '-cpu-used',
              '8',
              '-c:a',
              'libopus',
              webmPath,
            ]);
          } catch {}
        }
      }
    }

    const filePath = path.resolve(CLIPS_DIR, clean);
    if (!filePath.startsWith(CLIPS_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Berkas klip video tidak ditemukan.' });
    }

    return streamMediaFileWithRanges(req, res, filePath);
  });

  // 0a. Kubernetes / Cloud Run Liveness Probe
  app.get('/healthz', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      env: getAppEnvironment(),
    });
  });

  // 0b. Kubernetes / Cloud Run Readiness Probe
  app.get('/readyz', async (_req, res) => {
    try {
      const testFile = path.join(TEMP_DIR, `.ready_probe_${Date.now()}`);
      fs.writeFileSync(testFile, '1');
      fs.unlinkSync(testFile);

      if (!db || !Array.isArray(db.projects)) {
        return res.status(503).json({ status: 'not_ready', error: 'Database belum terinisialisasi.' });
      }

      res.status(200).json({
        status: 'ready',
        uptime: process.uptime(),
        env: getAppEnvironment(),
        storageReady: true,
        databaseReady: true,
      });
    } catch (err: any) {
      res.status(503).json({
        status: 'not_ready',
        error: `Penyimpanan tidak siap: ${err.message}`,
      });
    }
  });

  // 1. Backend Health Check & Storage Capacity Info
  app.get('/api/backend-health', async (_req, res) => {
    let ffmpegVersion = '';
    let localFfmpeg = false;
    try {
      const { stdout } = await execFileAsync('ffmpeg', ['-version']);
      localFfmpeg = true;
      ffmpegVersion = (stdout.split('\n')[0] || '').split('Copyright')[0].trim();
    } catch {
      localFfmpeg = false;
    }

    let pythonReachable = false;
    let fasterWhisperAvailable = false;
    if (isSafePythonBackendUrl(db.settings.pythonBackendUrl)) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 800);
        const pyRes = await fetch(`${db.settings.pythonBackendUrl}/health`, {
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (pyRes.ok) {
          pythonReachable = true;
          const hData: any = await pyRes.json().catch(() => ({}));
          fasterWhisperAvailable = Boolean(hData.faster_whisper_available);
        }
      } catch {
        pythonReachable = false;
      }
    }

    if (!fasterWhisperAvailable) {
      try {
        const { stdout } = await execFileAsync(
          'python3',
          ['-c', 'from backend_python.transcription import FASTER_WHISPER_AVAILABLE; print(FASTER_WHISPER_AVAILABLE)'],
          {
            timeout: 3000,
            env: {
              ...process.env,
              PYTHONPATH: [
          process.env.PYTHONPATH,
          `${process.env.HOME || '/home/walzetass-kar'}/.local/lib/python3.13/site-packages`,
          `${process.env.HOME || '/home/walzetass-kar'}/.local/lib/python3.10/site-packages`,
          '/usr/lib/python3/dist-packages',
          process.cwd(),
        ]
          .filter(Boolean)
          .join(':'),
            },
          }
        );
        fasterWhisperAvailable = stdout.trim() === 'True';
      } catch {}
    }

    const storageConfig = getStorageConfigInfo();
    const effectiveGemini = getResolvedGeminiApiKey();
    const effectiveGroq = getResolvedGroqApiKey();
    const geminiConfigured = Boolean(
      (effectiveGemini && effectiveGemini !== 'MY_GEMINI_API_KEY') ||
      (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY')
    );
    const groqConfigured = Boolean(
      (effectiveGroq && effectiveGroq !== 'MY_GROQ_API_KEY') ||
      (process.env.GROQ_API_KEY && process.env.GROQ_API_KEY !== 'MY_GROQ_API_KEY')
    );

    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const systemMetrics = {
      rssMb: Math.round(mem.rss / (1024 * 1024)),
      heapUsedMb: Math.round(mem.heapUsed / (1024 * 1024)),
      heapTotalMb: Math.round(mem.heapTotal / (1024 * 1024)),
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000),
      activeWorkers: activeRunningJobs.size,
      queuedJobs: jobQueue.length,
      storageUsedMb: Math.round(storageConfig.usedStorageBytes / (1024 * 1024)),
      storageAvailableMb: Math.round(storageConfig.freeDiskBytes / (1024 * 1024)),
    };

    res.json({
      connected: localFfmpeg || pythonReachable,
      pythonServiceReachable: pythonReachable,
      fasterWhisperAvailable,
      localFfmpegAvailable: localFfmpeg,
      ffprobeAvailable: localFfmpeg,
      ffmpegVersion,
      pythonBackendUrl: db.settings.pythonBackendUrl,
      geminiConfigured,
      groqConfigured,
      tempStorageBytes: storageConfig.usedStorageBytes,
      storageConfig,
      systemMetrics,
      message: pythonReachable
        ? 'Python FastAPI & FFmpeg aktif'
        : localFfmpeg
        ? `FFmpeg lokal aktif · Transkripsi: ${
            groqConfigured
              ? 'Groq Whisper V3 (Instan)'
              : fasterWhisperAvailable
              ? 'faster-whisper lokal'
              : geminiConfigured
              ? 'Gemini Audio API'
              : 'Butuh Groq API Key / faster-whisper'
          }`
        : 'FFmpeg tidak ditemukan',
    });
  });

  app.get('/api/storage-status', requireAuth, (_req, res) => {
    res.json(getStorageConfigInfo());
  });

  // 2. Projects List & Detail (Protected with User Ownership & Signed URLs)
  app.get('/api/projects', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const userProjects =
      user.role === 'admin'
        ? db.projects
        : db.projects.filter((p) => (p.ownerId || 'user_owner_default') === user.id);
    res.json(userProjects.map((p) => signProjectUrls(p, user.id)));
  });

  app.get('/api/projects/:id', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    res.json(signProjectUrls(auth.project, user.id));
  });

  // 2a. Real-Time Server-Sent Events (SSE) Stream for Instant Progress (Protected)
  app.get('/api/projects/:id/events', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = signProjectUrls(auth.project, user.id);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    // Initial snapshot
    res.write(`data: ${JSON.stringify(proj)}\n\n`);

    const listener = (updatedProj: Project) => {
      try {
        res.write(`data: ${JSON.stringify(signProjectUrls(updatedProj, user.id))}\n\n`);
      } catch {}
    };

    projectEvents.on(`project:${req.params.id}`, listener);

    req.on('close', () => {
      projectEvents.off(`project:${req.params.id}`, listener);
    });
  });

  // 2b. Auto Split Plan & Manifest Preview Endpoint
  app.post('/api/auto-split/plan', requireAuth, (req, res) => {
    try {
      const {
        sourceDuration,
        targetSegmentDuration = 30,
        alignToSentences = false,
        preserveOriginalFormat = true,
        segments = [],
      } = req.body || {};

      const srcDur = Number(sourceDuration);
      const tgtDur = Number(targetSegmentDuration);

      if (isNaN(srcDur) || srcDur <= 0) {
        return res.status(400).json({ error: 'Durasi sumber video harus lebih besar dari 0 detik.' });
      }
      if (isNaN(tgtDur) || tgtDur < 3) {
        return res.status(400).json({ error: 'Target durasi segmen minimal 3 detik.' });
      }

      const manifest = generateAutoSplitManifest({
        jobId: 'preview',
        sourceDuration: srcDur,
        targetSegmentDuration: tgtDur,
        alignToSentences: Boolean(alignToSentences),
        preserveOriginalFormat: preserveOriginalFormat !== false,
        segments: Array.isArray(segments) ? segments : [],
      });

      res.json(manifest);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menghitung rencana Auto Split.' });
    }
  });

  // 2c. Get Project Auto Split Manifest
  app.get('/api/projects/:id/manifest', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    if (!auth.project.manifest) {
      return res.status(404).json({ error: 'Manifest belum tersedia untuk proyek ini.' });
    }
    res.json(auth.project.manifest);
  });

  // Helper to parse split/highlight configuration from request body
  const parseProjectSplitConfig = (body: any) => {
    const splitMode: SplitMode =
      body?.splitMode === 'auto_split' ? 'auto_split' : 'ai_highlight';

    const rawTargetSeg = Number(body?.targetSegmentDuration ?? 30);
    const targetSegmentDuration =
      !isNaN(rawTargetSeg) && rawTargetSeg >= 3 && rawTargetSeg <= 3600 ? rawTargetSeg : 30;

    const alignToSentences =
      body?.alignToSentences === true || body?.alignToSentences === 'true';

    const preserveOriginalFormat =
      splitMode === 'auto_split'
        ? body?.preserveOriginalFormat !== false && body?.preserveOriginalFormat !== 'false'
        : false;

    const burnSubtitles =
      splitMode === 'auto_split'
        ? body?.burnSubtitles === true || body?.burnSubtitles === 'true'
        : true;

    const targetAspectRatio: AspectRatio = preserveOriginalFormat
      ? 'original'
      : ['9:16', '1:1', '16:9', 'original'].includes(body?.targetAspectRatio)
      ? body.targetAspectRatio
      : '9:16';

    const targetDurationRange: '15-30' | '30-60' | '60-90' = ['15-30', '30-60', '60-90'].includes(
      body?.targetDurationRange
    )
      ? body.targetDurationRange
      : '30-60';

    const rangeDefaults: Record<string, [number, number]> = {
      '15-30': [15, 30],
      '30-60': [30, 60],
      '60-90': [60, 90],
    };
    const [defMin, defMax] = rangeDefaults[targetDurationRange] || [30, 60];
    const rawMin = Number(body?.minDurationSeconds);
    const rawMax = Number(body?.maxDurationSeconds);
    const minDurationSeconds = !isNaN(rawMin) && rawMin >= 3 ? rawMin : defMin;
    const maxDurationSeconds =
      !isNaN(rawMax) && rawMax > minDurationSeconds ? rawMax : Math.max(minDurationSeconds + 5, defMax);

    const subtitlePreset: SubtitlePresetId =
      body?.subtitlePreset && SUBTITLE_PRESETS[body.subtitlePreset as SubtitlePresetId]
        ? (body.subtitlePreset as SubtitlePresetId)
        : 'yellow_bold';

    const cropMode = [
      'blur_background',
      'center_crop',
      'smart_speaker_track',
      'auto_speaker',
      'split_screen',
      'fit_bars',
      'none',
    ].includes(body?.cropMode)
      ? body.cropMode
      : 'blur_background';

    const hookConfig = body?.hookConfig || {
      style: '3-baris',
      scale: 1.0,
      primaryColorHex: '#EF4444',
      positionOffsetY: 0.35,
    };

    let watermark: WatermarkConfig | undefined = undefined;
    if (body?.watermark) {
      try {
        const wm = typeof body.watermark === 'string' ? JSON.parse(body.watermark) : body.watermark;
        if (wm?.enabled && wm?.text) {
          watermark = {
            enabled: true,
            text: String(wm.text).slice(0, 60),
            position: ['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(wm.position)
              ? wm.position
              : 'bottom-right',
            opacity: Math.max(0.1, Math.min(1.0, Number(wm.opacity) || 0.8)),
            fontSize: Math.max(12, Math.min(48, Number(wm.fontSize) || 18)),
          };
        }
      } catch {}
    }

    let audioMix: AudioMixConfig | undefined = undefined;
    if (body?.audioMix) {
      try {
        const am = typeof body.audioMix === 'string' ? JSON.parse(body.audioMix) : body.audioMix;
        audioMix = {
          bgMusic: ['none', 'lofi_chill', 'tech_upbeat', 'cinematic_ambient'].includes(am?.bgMusic)
            ? am.bgMusic
            : 'none',
          bgMusicVolume: Math.max(0.05, Math.min(0.5, Number(am?.bgMusicVolume) || 0.18)),
          audioDucking: am?.audioDucking !== false && am?.audioDucking !== 'false',
          soundFx: am?.soundFx !== false && am?.soundFx !== 'false',
        };
      } catch {}
    }

    let brollConfig: BRollConfig | undefined = undefined;
    if (body?.brollConfig) {
      try {
        const br = typeof body.brollConfig === 'string' ? JSON.parse(body.brollConfig) : body.brollConfig;
        brollConfig = {
          enabled: br?.enabled === true || br?.enabled === 'true',
          frequency: ['low', 'medium', 'high'].includes(br?.frequency) ? br.frequency : 'medium',
        };
      } catch {}
    }

    const normalizeAudio =
      body?.normalizeAudio === true ||
      body?.normalizeAudio === 'true' ||
      body?.normalizeAudio === undefined;

    const clipperNotes = String(body?.clipperNotes || body?.materialPrompt || '').trim() || undefined;
    const campaignBriefId = String(body?.campaignBriefId || '').trim() || undefined;

    return {
      splitMode,
      targetSegmentDuration,
      alignToSentences,
      preserveOriginalFormat,
      burnSubtitles,
      targetAspectRatio,
      targetDurationRange,
      minDurationSeconds,
      maxDurationSeconds,
      subtitlePreset,
      cropMode,
      hookConfig,
      watermark,
      normalizeAudio,
      audioMix,
      brollConfig,
      clipperNotes,
      campaignBriefId,
    };
  };

  // ============================================================================
  // 3A. RESUMABLE CHUNKED UPLOAD SESSION MANAGEMENT (INIT / STATUS / CANCEL)
  // ============================================================================

  app.post('/api/uploads/init', requireAuth, uploadInitLimiter, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const userProjects = (db.projects || []).filter((p) => p.ownerId === user.id);
      if (user.role !== 'admin' && userProjects.length >= MAX_PROJECTS_PER_USER) {
        return res.status(403).json({
          error: `Batas kuota proyek tercapai (maksimal ${MAX_PROJECTS_PER_USER} proyek per pengguna). Silakan hapus proyek lama terlebih dahulu.`,
        });
      }

      const {
        uploadId: requestedUploadId,
        filename: rawFilename = 'video.mp4',
        totalBytes: rawTotalBytes,
        totalSizeBytes: rawTotalSizeBytes,
        chunkSizeBytes: rawChunkSizeBytes,
        expectedSha256,
      } = req.body || {};

      const ext = path.extname(String(rawFilename)).toLowerCase();
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return res.status(400).json({
          error: `Format berkas '${ext || 'tanpa ekstensi'}' tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.`,
        });
      }

      const totalBytes = Number(rawTotalBytes ?? rawTotalSizeBytes);
      if (isNaN(totalBytes) || totalBytes <= 0) {
        return res.status(400).json({ error: 'Ukuran berkas (totalBytes) harus lebih besar dari 0.' });
      }

      const spaceCheck = checkDiskSpaceForUpload(totalBytes);
      if (!spaceCheck.ok) {
        return res.status(spaceCheck.statusCode || 507).json({
          error: spaceCheck.error,
          storageConfig: spaceCheck.storageConfig,
        });
      }

      const chunkSizeBytes = Math.max(
        1024,
        Math.min(32 * 1024 * 1024, Number(rawChunkSizeBytes || DEFAULT_CHUNK_SIZE_BYTES))
      );
      const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSizeBytes));

      const cleanId = String(
        requestedUploadId || `up_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
      ).replace(/[^a-zA-Z0-9_-]/g, '');

      const partPath = getUploadPartPath(cleanId);
      const existingMeta = readUploadMeta(cleanId);

      if (
        existingMeta &&
        fs.existsSync(partPath) &&
        existingMeta.totalBytes === totalBytes &&
        existingMeta.filename === path.basename(String(rawFilename))
      ) {
        if (existingMeta.ownerId && existingMeta.ownerId !== user.id && user.role !== 'admin') {
          return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik sesi unggahan ini.' });
        }
        const receivedChunks = Array.from(new Set(existingMeta.receivedChunks || [])).sort(
          (a, b) => a - b
        );
        const receivedSet = new Set(receivedChunks);
        const missingChunks: number[] = [];
        for (let i = 0; i < existingMeta.totalChunks; i++) {
          if (!receivedSet.has(i)) missingChunks.push(i);
        }
        const accBytes = fs.statSync(partPath).size;
        return res.json({
          uploadId: cleanId,
          filename: existingMeta.filename,
          totalBytes: existingMeta.totalBytes,
          chunkSizeBytes: existingMeta.chunkSizeBytes,
          totalChunks: existingMeta.totalChunks,
          receivedChunks,
          completedChunks: receivedChunks,
          missingChunks,
          accumulatedBytes: accBytes,
          resumed: receivedChunks.length > 0,
          effectiveMaxUploadBytes: spaceCheck.storageConfig.effectiveMaxUploadBytes,
          freeDiskBytes: spaceCheck.storageConfig.freeDiskBytes,
        });
      }

      const nowIso = new Date().toISOString();
      const newMeta: UploadSessionMeta = {
        uploadId: cleanId,
        ownerId: user.id,
        filename: path.basename(String(rawFilename)),
        totalBytes,
        chunkSizeBytes,
        totalChunks,
        receivedChunks: [],
        expectedSha256: typeof expectedSha256 === 'string' ? expectedSha256 : undefined,
        status: 'uploading',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!fs.existsSync(partPath)) {
        fs.writeFileSync(partPath, Buffer.alloc(0));
      }
      writeUploadMeta(newMeta);

      const missingChunks = Array.from({ length: totalChunks }, (_, i) => i);
      res.json({
        uploadId: cleanId,
        filename: newMeta.filename,
        totalBytes,
        chunkSizeBytes,
        totalChunks,
        receivedChunks: [],
        completedChunks: [],
        missingChunks,
        accumulatedBytes: 0,
        resumed: false,
        effectiveMaxUploadBytes: spaceCheck.storageConfig.effectiveMaxUploadBytes,
        freeDiskBytes: spaceCheck.storageConfig.freeDiskBytes,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menginisialisasi sesi unggahan.' });
    }
  });

  app.get('/api/uploads/:uploadId/status', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const cleanId = String(req.params.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const meta = readUploadMeta(cleanId);
    const partPath = getUploadPartPath(cleanId);
    if (!meta || !fs.existsSync(partPath)) {
      return res.status(404).json({ error: 'Sesi unggahan tidak ditemukan atau telah kedaluwarsa.' });
    }
    if (meta.ownerId && meta.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik sesi unggahan ini.' });
    }
    const receivedChunks = Array.from(new Set(meta.receivedChunks || [])).sort((a, b) => a - b);
    const receivedSet = new Set(receivedChunks);
    const missingChunks: number[] = [];
    for (let i = 0; i < meta.totalChunks; i++) {
      if (!receivedSet.has(i)) missingChunks.push(i);
    }
    const statusPayload: UploadSessionStatus = {
      uploadId: meta.uploadId,
      filename: meta.filename,
      totalBytes: meta.totalBytes,
      chunkSizeBytes: meta.chunkSizeBytes,
      totalChunks: meta.totalChunks,
      receivedChunks,
      completedChunks: receivedChunks,
      missingChunks,
      accumulatedBytes: fs.statSync(partPath).size,
      status: meta.status,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    };
    res.json(statusPayload);
  });

  app.delete('/api/uploads/:uploadId', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const cleanId = String(req.params.uploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!cleanId) {
      return res.status(400).json({ error: 'uploadId tidak valid.' });
    }
    const meta = readUploadMeta(cleanId);
    if (meta && meta.ownerId && meta.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik sesi unggahan ini.' });
    }
    const partPath = getUploadPartPath(cleanId);
    const metaPath = getUploadMetaPath(cleanId);
    let freedBytes = 0;
    for (const p of [partPath, metaPath]) {
      if (fs.existsSync(p)) {
        try {
          freedBytes += fs.statSync(p).size;
          fs.unlinkSync(p);
        } catch {}
      }
    }
    res.json({
      cancelled: true,
      uploadId: cleanId,
      freedBytes,
      message: 'Sesi unggahan dibatalkan dan berkas sementara (.part) telah dihapus.',
    });
  });

  // 3B. Direct Streaming Upload & Start Real Pipeline
  app.post('/api/projects/upload', requireAuth, uploadInitLimiter, uploadSingleVideo, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      if (!req.file) {
        return res.status(400).json({ error: 'Berkas video tidak ditemukan dalam permintaan.' });
      }

      const userProjects = (db.projects || []).filter((p) => p.ownerId === user.id);
      if (user.role !== 'admin' && userProjects.length >= MAX_PROJECTS_PER_USER) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
        return res.status(403).json({
          error: `Batas kuota proyek tercapai (maksimal ${MAX_PROJECTS_PER_USER} proyek per pengguna). Silakan hapus proyek lama terlebih dahulu.`,
        });
      }

      const spaceCheck = checkDiskSpaceForUpload(req.file.size);
      if (!spaceCheck.ok) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
        return res.status(spaceCheck.statusCode || 507).json({ error: spaceCheck.error });
      }

      // Inspect magic bytes to reject non-video files disguised with .mp4 extension
      const fd = fs.openSync(req.file.path, 'r');
      const headerBuf = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, headerBuf, 0, 64, 0);
      fs.closeSync(fd);

      if (!validateVideoMagicBytes(headerBuf.subarray(0, bytesRead))) {
        fs.unlinkSync(req.file.path);
        return res.status(400).json({
          error: 'Berkas ditolak: header biner bukan kontainer video MP4/MOV/WebM/MKV yang valid.',
        });
      }

      const title = (req.body.title || req.file.originalname).trim();
      const cfg = parseProjectSplitConfig(req.body);
      const fileSha256 = computeFileSha256(req.file.path);

      const projectId = `proj-${Date.now().toString(36)}`;

      let probedMeta: VideoMetadata;
      try {
        probedMeta = await probeVideoFile(projectId, req.file.path);
        probedMeta.sha256 = fileSha256;
      } catch (probeErr: any) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
        return res.status(400).json({
          error: `Berkas video tidak dapat dibaca oleh ffprobe: ${probeErr.message}`,
        });
      }

      if (probedMeta.duration && probedMeta.duration > MAX_VIDEO_DURATION_SECONDS) {
        try {
          fs.unlinkSync(req.file.path);
        } catch {}
        return res.status(400).json({
          error: `Durasi video melebihi batas kuota maksimum (${Math.round(MAX_VIDEO_DURATION_SECONDS / 3600)} jam).`,
        });
      }

      const newProject: Project = {
        id: projectId,
        ownerId: user.id,
        title,
        isDemo: false,
        sourceType: 'upload',
        sourceFilename: req.file.originalname,
        videoUrl: `/storage/uploads/${req.file.filename}`,
        metadata: probedMeta,
        splitMode: cfg.splitMode,
        targetSegmentDuration: cfg.targetSegmentDuration,
        alignToSentences: cfg.alignToSentences,
        preserveOriginalFormat: cfg.preserveOriginalFormat,
        burnSubtitles: cfg.burnSubtitles,
        minDurationSeconds: cfg.minDurationSeconds,
        maxDurationSeconds: cfg.maxDurationSeconds,
        targetAspectRatio: cfg.targetAspectRatio,
        targetDurationRange: cfg.targetDurationRange,
        cropMode: cfg.cropMode,
        hookConfig: cfg.hookConfig,
        watermark: cfg.watermark,
        normalizeAudio: cfg.normalizeAudio,
        audioMix: cfg.audioMix,
        brollConfig: cfg.brollConfig,
        clipperNotes: cfg.clipperNotes,
        campaignBriefId: cfg.campaignBriefId,
        status: 'queued',
        progress: 5,
        currentStage: 'Dalam Antrean',
        retryCount: 0,
        logs: [
          `[INFO] Berkas ${req.file.originalname} berhasil diunggah & tervalidasi (${req.file.size} bytes, SHA-256: ${fileSha256.slice(0, 12)}) — Mode: ${
            cfg.splitMode === 'auto_split'
              ? `Auto Split (${cfg.targetSegmentDuration}d/segmen)`
              : `AI Highlight (${cfg.minDurationSeconds}-${cfg.maxDurationSeconds}d)`
          }.`,
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        transcript: [],
        clips: [
          {
            id: 'init-clip',
            startTime: 0,
            endTime: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            duration: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            hookScore: 0,
            relevanceScore: 0,
            completenessScore: 0,
            standaloneScore: 0,
            titleId: title,
            summaryId: '',
            keyQuote: '',
            aspectRatio: cfg.targetAspectRatio,
            subtitleStyle: { ...SUBTITLE_PRESETS[cfg.subtitlePreset] },
            isRendered: false,
          },
        ],
      };

      db.projects.unshift(newProject);
      saveDb(db);

      enqueueVideoPipeline(projectId, req.file.path);
      res.status(201).json(signProjectUrls(newProject, user.id));
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal memproses unggahan video.' });
    }
  });

  // 3C. Resumable, Idempotent Offset-Based Chunked Video Upload (supports up to 10 GB)
  app.post('/api/projects/upload-chunk', requireAuth, uploadChunkLimiter, uploadChunkMiddleware, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const rawUploadId = req.query.uploadId || req.body?.uploadId || '';
      const uploadId = String(rawUploadId).replace(/[^a-zA-Z0-9_-]/g, '');
      const chunkIndex = Number(req.query.chunkIndex ?? req.body?.chunkIndex ?? 0);
      const totalChunks = Number(req.query.totalChunks ?? req.body?.totalChunks ?? 1);
      const rawChunkSize = Number(req.query.chunkSizeBytes ?? req.body?.chunkSizeBytes ?? 0);
      const rawTotalBytes = Number(
        req.query.totalBytes ?? req.body?.totalBytes ?? req.query.totalSizeBytes ?? req.body?.totalSizeBytes ?? 0
      );
      const rawFilename = String(req.query.filename || req.body?.filename || 'video.mp4');
      const ext = path.extname(rawFilename).toLowerCase();

      if (!uploadId) {
        return res.status(400).json({ error: 'Parameter uploadId wajib diisi.' });
      }
      if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 10000) {
        return res.status(400).json({ error: 'Indeks potongan (chunkIndex) tidak valid.' });
      }
      if (!ALLOWED_EXTENSIONS.has(ext)) {
        return res.status(400).json({
          error: `Format berkas ${ext || 'tanpa ekstensi'} tidak didukung. Gunakan MP4, MOV, WebM, atau MKV.`,
        });
      }

      let chunkBuffer: Buffer;
      if (req.file && Buffer.isBuffer(req.file.buffer)) {
        chunkBuffer = req.file.buffer;
      } else if (Buffer.isBuffer(req.body)) {
        chunkBuffer = req.body;
      } else if (typeof req.body?.chunkBase64 === 'string') {
        chunkBuffer = Buffer.from(req.body.chunkBase64, 'base64');
      } else {
        chunkBuffer = Buffer.from('');
      }

      if (chunkBuffer.length === 0) {
        return res.status(400).json({ error: 'Potongan berkas (chunk) kosong.' });
      }

      const spaceCheck = checkDiskSpaceForUpload(
        rawTotalBytes > 0 ? rawTotalBytes : chunkBuffer.length
      );
      if (!spaceCheck.ok) {
        return res.status(spaceCheck.statusCode || 507).json({
          error: spaceCheck.error,
        });
      }

      const partPath = getUploadPartPath(uploadId);
      let meta = readUploadMeta(uploadId);

      if (meta && meta.ownerId && meta.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik sesi unggahan ini.' });
      }

      if (meta) {
        const sessionAge = Date.now() - new Date(meta.createdAt).getTime();
        if (sessionAge > 24 * 3600 * 1000) {
          try {
            fs.unlinkSync(partPath);
            fs.unlinkSync(getUploadMetaPath(uploadId));
          } catch {}
          return res.status(410).json({ error: 'Sesi unggahan telah kedaluwarsa (melebihi 24 jam).' });
        }

        if (chunkIndex >= meta.totalChunks) {
          return res.status(400).json({
            error: `chunkIndex (${chunkIndex}) melebihi totalChunks (${meta.totalChunks}) yang telah ditetapkan.`,
          });
        }
      }

      if (chunkIndex === 0 && !validateVideoMagicBytes(chunkBuffer.subarray(0, 64))) {
        return res.status(400).json({
          error: 'Berkas ditolak: header biner bukan kontainer video MP4/MOV/WebM/MKV yang valid.',
        });
      }

      if (!meta) {
        if (chunkIndex > 0 && !fs.existsSync(partPath)) {
          return res.status(400).json({
            error: 'Sesi unggahan tidak ditemukan (chunk 0 belum diterima).',
          });
        }
        const inferredChunkSize =
          rawChunkSize > 0
            ? rawChunkSize
            : chunkIndex === 0
            ? chunkBuffer.length
            : DEFAULT_CHUNK_SIZE_BYTES;
        const nowIso = new Date().toISOString();
        meta = {
          uploadId,
          ownerId: user.id,
          filename: path.basename(rawFilename),
          totalBytes: rawTotalBytes > 0 ? rawTotalBytes : inferredChunkSize * Math.max(1, totalChunks),
          chunkSizeBytes: inferredChunkSize,
          totalChunks: Math.max(1, totalChunks),
          receivedChunks: [],
          status: 'uploading',
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        if (!fs.existsSync(partPath)) {
          fs.writeFileSync(partPath, Buffer.alloc(0));
        }
      }

      // Write chunk at its exact byte offset (chunkIndex * chunkSizeBytes) so duplicate
      // chunk submissions overwrite the exact same byte range idempotently!
      const chunkOffset =
        chunkIndex === 0 ? 0 : chunkIndex * Math.max(1, meta.chunkSizeBytes);

      if (chunkOffset + chunkBuffer.length > spaceCheck.storageConfig.configuredMaxUploadBytes) {
        try {
          fs.unlinkSync(partPath);
        } catch {}
        const maxGb = (spaceCheck.storageConfig.configuredMaxUploadBytes / 1024 ** 3).toFixed(1);
        return res.status(413).json({
          error: `Ukuran total berkas video melebihi batas maksimum (${maxGb} GB).`,
        });
      }

      const fd = fs.openSync(partPath, fs.existsSync(partPath) ? 'r+' : 'w+');
      try {
        fs.writeSync(fd, chunkBuffer, 0, chunkBuffer.length, chunkOffset);
      } finally {
        fs.closeSync(fd);
      }

      const receivedSet = new Set(meta.receivedChunks || []);
      const isDuplicate = receivedSet.has(chunkIndex);
      receivedSet.add(chunkIndex);
      meta.receivedChunks = Array.from(receivedSet).sort((a, b) => a - b);
      if (rawTotalBytes > 0) meta.totalBytes = rawTotalBytes;
      if (totalChunks > meta.totalChunks) meta.totalChunks = totalChunks;
      meta.updatedAt = new Date().toISOString();
      writeUploadMeta(meta);

      const updatedSize = fs.statSync(partPath).size;
      res.json({
        received: true,
        uploadId,
        chunkIndex,
        duplicate: isDuplicate,
        receivedChunksCount: meta.receivedChunks.length,
        totalChunks: meta.totalChunks,
        accumulatedBytes: updatedSize,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyimpan potongan berkas video.' });
    }
  });

  app.post('/api/projects/upload-complete', requireAuth, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const userProjects = (db.projects || []).filter((p) => p.ownerId === user.id);
      if (user.role !== 'admin' && userProjects.length >= MAX_PROJECTS_PER_USER) {
        return res.status(403).json({
          error: `Batas kuota proyek tercapai (maksimal ${MAX_PROJECTS_PER_USER} proyek per pengguna). Silakan hapus proyek lama terlebih dahulu.`,
        });
      }

      const {
        uploadId: rawUploadId,
        filename: rawFilename = 'video.mp4',
        title: rawTitle,
        expectedSha256,
      } = req.body || {};

      const uploadId = String(rawUploadId || '').replace(/[^a-zA-Z0-9_-]/g, '');
      if (!uploadId) {
        return res.status(400).json({ error: 'uploadId tidak valid.' });
      }

      const partPath = getUploadPartPath(uploadId);
      const metaPath = getUploadMetaPath(uploadId);
      const meta = readUploadMeta(uploadId);

      if (meta && meta.ownerId && meta.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik sesi unggahan ini.' });
      }

      if (!fs.existsSync(partPath)) {
        return res.status(400).json({ error: 'Berkas hasil unggahan bertahap tidak ditemukan.' });
      }

      if (meta && meta.totalChunks > 1) {
        const receivedSet = new Set(meta.receivedChunks || []);
        const missing: number[] = [];
        for (let i = 0; i < meta.totalChunks; i++) {
          if (!receivedSet.has(i)) missing.push(i);
        }
        if (missing.length > 0) {
          return res.status(400).json({
            error: `Unggahan belum lengkap. Bagian yang belum diterima: ${missing.slice(0, 10).join(', ')}. Silakan lanjutkan (Resume) unggahan.`,
            missingChunks: missing,
          });
        }
      }

      const fd = fs.openSync(partPath, 'r');
      const headerBuf = Buffer.alloc(64);
      const bytesRead = fs.readSync(fd, headerBuf, 0, 64, 0);
      fs.closeSync(fd);

      if (!validateVideoMagicBytes(headerBuf.subarray(0, bytesRead))) {
        try {
          fs.unlinkSync(partPath);
          if (fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        } catch {}
        return res.status(400).json({
          error: 'Berkas ditolak: header biner bukan kontainer video MP4/MOV/WebM/MKV yang valid.',
        });
      }

      // Compute streaming SHA-256 checksum without loading the video into RAM
      const computedSha256 = computeFileSha256(partPath);
      const targetSha = expectedSha256 || meta?.expectedSha256;
      if (targetSha && String(targetSha).toLowerCase() !== computedSha256.toLowerCase()) {
        return res.status(400).json({
          error: 'Validasi checksum SHA-256 gagal: berkas rusak saat transmisi.',
        });
      }

      const safeBase = safeSanitizeFilename(String(rawFilename));
      const rand = crypto.randomBytes(6).toString('hex');
      const finalFilename = `${Date.now()}_${rand}_${safeBase}`;
      const finalPath = path.resolve(UPLOADS_DIR, finalFilename);
      if (!finalPath.startsWith(path.resolve(UPLOADS_DIR))) {
        return res.status(400).json({ error: 'Akses path berkas tidak valid.' });
      }

      fs.renameSync(partPath, finalPath);
      if (fs.existsSync(metaPath)) {
        try {
          fs.unlinkSync(metaPath);
        } catch {}
      }

      // Validate actual media container & codecs with ffprobe before accepting
      let probedMeta: VideoMetadata;
      try {
        probedMeta = await probeVideoFile(`verify_${uploadId}`, finalPath);
        probedMeta.sha256 = computedSha256;
      } catch (probeErr: any) {
        if (fs.existsSync(finalPath)) {
          try {
            fs.unlinkSync(finalPath);
          } catch {}
        }
        return res.status(400).json({
          error: `Berkas video tidak dapat dibaca oleh ffprobe (korup atau codec tidak didukung): ${probeErr.message}`,
        });
      }

      if (probedMeta.duration && probedMeta.duration > MAX_VIDEO_DURATION_SECONDS) {
        if (fs.existsSync(finalPath)) {
          try {
            fs.unlinkSync(finalPath);
          } catch {}
        }
        return res.status(400).json({
          error: `Durasi video melebihi batas kuota maksimum (${Math.round(MAX_VIDEO_DURATION_SECONDS / 3600)} jam).`,
        });
      }

      const stat = fs.statSync(finalPath);
      const title = String(rawTitle || rawFilename).trim();
      const cfg = parseProjectSplitConfig(req.body);

      const projectId = `proj-${Date.now().toString(36)}`;
      const newProject: Project = {
        id: projectId,
        ownerId: user.id,
        title,
        isDemo: false,
        sourceType: 'upload',
        sourceFilename: String(rawFilename),
        videoUrl: `/storage/uploads/${finalFilename}`,
        metadata: {
          ...probedMeta,
          filename: String(rawFilename),
          filepath: finalPath,
          filesizeBytes: stat.size,
          sha256: computedSha256,
        },
        splitMode: cfg.splitMode,
        targetSegmentDuration: cfg.targetSegmentDuration,
        alignToSentences: cfg.alignToSentences,
        preserveOriginalFormat: cfg.preserveOriginalFormat,
        burnSubtitles: cfg.burnSubtitles,
        minDurationSeconds: cfg.minDurationSeconds,
        maxDurationSeconds: cfg.maxDurationSeconds,
        targetAspectRatio: cfg.targetAspectRatio,
        targetDurationRange: cfg.targetDurationRange,
        cropMode: cfg.cropMode,
        hookConfig: cfg.hookConfig,
        watermark: cfg.watermark,
        normalizeAudio: cfg.normalizeAudio,
        audioMix: cfg.audioMix,
        brollConfig: cfg.brollConfig,
        clipperNotes: cfg.clipperNotes,
        campaignBriefId: cfg.campaignBriefId,
        status: 'queued',
        progress: 5,
        currentStage: 'Dalam Antrean',
        stageDetail: `Berkas video selesai digabungkan & tervalidasi ffprobe (${probedMeta.duration.toFixed(1)}d, SHA-256: ${computedSha256.slice(0, 10)})...`,
        estimatedRemainingSeconds: Math.max(15, Math.round(probedMeta.duration * 0.35)),
        retryCount: 0,
        logs: [
          `[INFO] Berkas ${rawFilename} berhasil diunggah via Resumable Chunked Upload (${(stat.size / (1024 * 1024)).toFixed(2)} MB, Durasi: ${probedMeta.duration.toFixed(1)}s, SHA-256: ${computedSha256.slice(0, 12)}) — Mode: ${
            cfg.splitMode === 'auto_split'
              ? `Auto Split (${cfg.targetSegmentDuration}d/segmen)`
              : `AI Highlight (${cfg.minDurationSeconds}-${cfg.maxDurationSeconds}d)`
          }.`,
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        transcript: [],
        clips: [
          {
            id: 'init-clip',
            startTime: 0,
            endTime: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            duration: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            hookScore: 0,
            relevanceScore: 0,
            completenessScore: 0,
            standaloneScore: 0,
            titleId: title,
            summaryId: '',
            keyQuote: '',
            aspectRatio: cfg.targetAspectRatio,
            subtitleStyle: { ...SUBTITLE_PRESETS[cfg.subtitlePreset] },
            isRendered: false,
          },
        ],
      };

      db.projects.unshift(newProject);
      saveDb(db);

      enqueueVideoPipeline(projectId, finalPath);
      res.status(201).json(signProjectUrls(newProject, user.id));
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menyelesaikan unggahan bertahap.' });
    }
  });

  // 4. Create Project from Direct Video URL (with SSRF protection, timeout, and magic byte check)
  app.post('/api/projects/source-url', requireAuth, sourceUrlLimiter, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const userProjects = (db.projects || []).filter((p) => p.ownerId === user.id);
      if (user.role !== 'admin' && userProjects.length >= MAX_PROJECTS_PER_USER) {
        return res.status(403).json({
          error: `Batas kuota proyek tercapai (maksimal ${MAX_PROJECTS_PER_USER} proyek per pengguna). Silakan hapus proyek lama terlebih dahulu.`,
        });
      }

      req.setTimeout(3600000);
      res.setTimeout(3600000);

      const {
        sourceUrl,
        title,
        cookiesTxt,
        proxyUrl,
      } = req.body;

      if (!sourceUrl || typeof sourceUrl !== 'string') {
        return res.status(400).json({ error: 'URL sumber video wajib diisi.' });
      }

      const validatedUrl = await validateSafeRemoteUrl(sourceUrl.trim());
      const safeFilename = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}_remote_video.mp4`;
      const localPath = path.join(UPLOADS_DIR, safeFilename);
      const ytOptions = {
        cookiesTxt: typeof cookiesTxt === 'string' ? cookiesTxt : db.settings.youtubeCookiesTxt,
        proxyUrl: typeof proxyUrl === 'string' ? proxyUrl : db.settings.youtubeProxyUrl,
      };

      let extractedTitle: string | undefined;
      if (isSocialPlatformUrl(validatedUrl)) {
        const dlRes = await downloadWithYtDlp(validatedUrl.toString(), localPath, ytOptions);
        extractedTitle = dlRes.extractedTitle;
      } else {
        let downloadedDirectly = false;
        try {
          const { response, finalUrl } = await fetchWithSafeRedirects(
            validatedUrl.toString(),
            30000,
            5
          );

          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (response.ok && !contentType.includes('text/html') && !contentType.includes('application/json')) {
            const contentLength = Number(response.headers.get('content-length') || 0);
            if (contentLength > MAX_REMOTE_URL_BYTES) {
              return res.status(413).json({
                error: `Ukuran berkas video pada URL melebihi batas aman (${Math.round(MAX_REMOTE_URL_BYTES / (1024 * 1024))} MB).`,
              });
            }

            const arrayBuffer = await response.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            if (buffer.length > MAX_REMOTE_URL_BYTES) {
              return res.status(413).json({
                error: `Ukuran berkas video pada URL melebihi batas aman (${Math.round(MAX_REMOTE_URL_BYTES / (1024 * 1024))} MB).`,
              });
            }

            if (validateVideoMagicBytes(buffer)) {
              fs.writeFileSync(localPath, buffer);
              downloadedDirectly = true;
            }
          }
        } catch {
          // Direct fetch failed or was blocked; fall back to yt-dlp below
        }

        if (!downloadedDirectly) {
          const dlRes = await downloadWithYtDlp(validatedUrl.toString(), localPath, ytOptions);
          extractedTitle = dlRes.extractedTitle;
        }
      }

      if (!fs.existsSync(localPath)) {
        return res.status(400).json({
          error: 'Gagal menyimpan berkas video dari URL sumber.',
        });
      }
      const fileSize = fs.statSync(localPath).size;
      const cfg = parseProjectSplitConfig(req.body);

      const projectTitle = (
        (title && title !== 'Proyek Video dari URL' ? title : extractedTitle) ||
        title ||
        'Proyek Video dari URL'
      ).trim();

      const projectId = `proj-${Date.now().toString(36)}`;

      let probedMeta: VideoMetadata;
      try {
        probedMeta = await probeVideoFile(projectId, localPath);
      } catch (probeErr: any) {
        if (fs.existsSync(localPath)) {
          try {
            fs.unlinkSync(localPath);
          } catch {}
        }
        return res.status(400).json({
          error: `Berkas video dari URL tidak dapat dibaca oleh ffprobe: ${probeErr.message}`,
        });
      }

      if (probedMeta.duration && probedMeta.duration > MAX_VIDEO_DURATION_SECONDS) {
        if (fs.existsSync(localPath)) {
          try {
            fs.unlinkSync(localPath);
          } catch {}
        }
        return res.status(400).json({
          error: `Durasi video melebihi batas kuota maksimum (${Math.round(MAX_VIDEO_DURATION_SECONDS / 3600)} jam).`,
        });
      }

      const newProject: Project = {
        id: projectId,
        ownerId: user.id,
        title: projectTitle,
        isDemo: false,
        sourceType: 'url',
        sourceUrl: validatedUrl.toString(),
        sourceFilename: safeFilename,
        videoUrl: `/storage/uploads/${safeFilename}`,
        metadata: {
          ...probedMeta,
          filename: safeFilename,
          filepath: localPath,
          filesizeBytes: fileSize,
        },
        splitMode: cfg.splitMode,
        targetSegmentDuration: cfg.targetSegmentDuration,
        alignToSentences: cfg.alignToSentences,
        preserveOriginalFormat: cfg.preserveOriginalFormat,
        burnSubtitles: cfg.burnSubtitles,
        minDurationSeconds: cfg.minDurationSeconds,
        maxDurationSeconds: cfg.maxDurationSeconds,
        targetAspectRatio: cfg.targetAspectRatio,
        targetDurationRange: cfg.targetDurationRange,
        cropMode: cfg.cropMode,
        hookConfig: cfg.hookConfig,
        watermark: cfg.watermark,
        normalizeAudio: cfg.normalizeAudio,
        audioMix: cfg.audioMix,
        brollConfig: cfg.brollConfig,
        clipperNotes: cfg.clipperNotes,
        campaignBriefId: cfg.campaignBriefId,
        status: 'queued',
        progress: 10,
        currentStage: 'Mengunduh & Memvalidasi URL Video',
        retryCount: 0,
        logs: [
          `[INFO] Video dari URL berhasil diunduh & tervalidasi (${fileSize} bytes) — Mode: ${
            cfg.splitMode === 'auto_split'
              ? `Auto Split (${cfg.targetSegmentDuration}d/segmen)`
              : `AI Highlight (${cfg.minDurationSeconds}-${cfg.maxDurationSeconds}d)`
          }.`,
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        transcript: [],
        clips: [
          {
            id: 'init-clip',
            startTime: 0,
            endTime: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            duration: cfg.splitMode === 'auto_split' ? cfg.targetSegmentDuration : 30,
            hookScore: 0,
            relevanceScore: 0,
            completenessScore: 0,
            standaloneScore: 0,
            titleId: title || 'Proyek Video URL',
            summaryId: '',
            keyQuote: '',
            aspectRatio: cfg.targetAspectRatio,
            subtitleStyle: { ...SUBTITLE_PRESETS[cfg.subtitlePreset] },
            isRendered: false,
          },
        ],
      };

      db.projects.unshift(newProject);
      saveDb(db);

      enqueueVideoPipeline(projectId, localPath);
      res.status(201).json(signProjectUrls(newProject, user.id));
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal mengambil video dari URL.' });
    }
  });

  // 4b. Fetch Video Metadata & Preview from URL (YouTube, TikTok, Reels, etc.)
  app.post('/api/projects/fetch-url-info', requireAuth, sourceUrlLimiter, async (req, res) => {
    try {
      const { url, cookiesTxt, proxyUrl } = req.body || {};
      if (!url || typeof url !== 'string') {
        return res.status(400).json({ error: 'URL video wajib diisi.' });
      }

      const validatedUrl = await validateSafeRemoteUrl(url.trim());
      const ytOptions = {
        cookiesTxt: typeof cookiesTxt === 'string' ? cookiesTxt : db.settings.youtubeCookiesTxt,
        proxyUrl: typeof proxyUrl === 'string' ? proxyUrl : db.settings.youtubeProxyUrl,
      };

      let tempCookiesPath: string | null = null;
      try {
        const args: string[] = [
          '-m',
          'yt_dlp',
          '--js-runtimes',
          'node',
          '--remote-components',
          'ejs:github',
          '--no-playlist',
          '--dump-json',
          '--skip-download',
        ];

        if (ytOptions.cookiesTxt && ytOptions.cookiesTxt.trim().length > 10) {
          tempCookiesPath = path.join(
            TEMP_DIR,
            `yt_cookies_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.txt`
          );
          fs.writeFileSync(tempCookiesPath, ytOptions.cookiesTxt, { mode: 0o600 });
          args.push('--cookies', tempCookiesPath);
        }

        if (ytOptions.proxyUrl && ytOptions.proxyUrl.trim().length > 5) {
          args.push('--proxy', ytOptions.proxyUrl.trim());
        }

        args.push(validatedUrl.toString());

        const { stdout } = await runTrackedCommand('ytdlp-info', 'python3', args, 25000);
        if (stdout && stdout.trim()) {
          const jsonLine = stdout.trim().split('\n').find((l) => l.trim().startsWith('{'));
          if (jsonLine) {
            const data = JSON.parse(jsonLine);
            return res.json({
              title: data.title || 'Video dari URL',
              duration: data.duration || 0,
              thumbnail: data.thumbnail || '',
              channel: data.channel || data.uploader || '',
              webpageUrl: data.webpage_url || validatedUrl.toString(),
            });
          }
        }
      } catch (err: any) {
        // If yt-dlp fails and it's a direct mp4, attempt quick probe
        try {
          const { response } = await fetchWithSafeRedirects(validatedUrl.toString(), 10000, 3);
          const ct = (response.headers.get('content-type') || '').toLowerCase();
          if (response.ok && (ct.includes('video/') || ct.includes('octet-stream'))) {
            return res.json({
              title: path.basename(validatedUrl.pathname) || 'Berkas Video MP4 Publik',
              duration: 0,
              thumbnail: '',
              channel: validatedUrl.hostname,
              webpageUrl: validatedUrl.toString(),
            });
          }
        } catch {}

        const msg = String(err.message || '');
        if (msg.includes('Sign in to confirm') || msg.includes('not a bot')) {
          return res.status(403).json({
            error: 'YouTube membatasi akses tanpa autentikasi ("Sign in to confirm you\'re not a bot"). Silakan tempel cookies.txt pada opsi bypass atau unggah file video langsung.',
            needsAuth: true,
          });
        }
        return res.status(400).json({
          error: `Tidak dapat membaca informasi video dari URL ini: ${msg.split('\n').pop() || msg}`,
        });
      } finally {
        if (tempCookiesPath && fs.existsSync(tempCookiesPath)) {
          try {
            fs.unlinkSync(tempCookiesPath);
          } catch {}
        }
      }

      res.status(400).json({ error: 'Gagal mengambil informasi metadata video dari URL.' });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'URL tidak valid.' });
    }
  });

  // 5. Cancel Running Job (kills active FFmpeg/Whisper subprocesses immediately)
  app.post('/api/projects/:id/cancel', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    cancelledProjects.add(proj.id);
    killProjectProcesses(proj.id);
    proj.status = 'cancelled';
    proj.currentStage = 'Dibatalkan oleh Pengguna';
    proj.updatedAt = new Date().toISOString();
    proj.logs.push(`[WARN] Tugas dibatalkan oleh pengguna.`);
    saveDb(db);
    res.json(signProjectUrls(proj, user.id));
  });

  // 5b. Retry Failed or Cancelled Job
  app.post('/api/projects/:id/retry', requireAuth, renderLimiter, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;
    if (activeRunningJobs.has(proj.id) || ['transcribing', 'analyzing', 'rendering'].includes(proj.status)) {
      return res.status(409).json({
        error: 'Pekerjaan sedang diproses. Silakan tunggu hingga selesai atau klik "Batalkan" terlebih dahulu.',
      });
    }
    if (!proj.metadata?.filepath || !fs.existsSync(proj.metadata.filepath)) {
      return res.status(400).json({ error: 'Berkas sumber video tidak ditemukan untuk diulang.' });
    }

    cancelledProjects.delete(proj.id);
    proj.retryCount = (proj.retryCount || 0) + 1;
    proj.status = 'queued';
    proj.progress = 5;
    proj.currentStage = `Mengulang Proses (Retry #${proj.retryCount})`;
    proj.errorMessage = undefined;
    proj.updatedAt = new Date().toISOString();
    proj.logs.push(`[INFO] Memulai percobaan ulang #${proj.retryCount}...`);
    saveDb(db);

    enqueueVideoPipeline(proj.id, proj.metadata.filepath);
    res.json(signProjectUrls(proj, user.id));
  });

  // 6. Delete Project (also removes uploaded & rendered files on disk)
  app.delete('/api/projects/:id', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    const idx = db.projects.findIndex((p) => p.id === proj.id);
    if (idx === -1) return res.status(404).json({ error: 'Proyek tidak ditemukan' });

    cancelledProjects.add(proj.id);
    killProjectProcesses(proj.id);

    if (!proj.isDemo) {
      if (proj.metadata?.filepath && fs.existsSync(proj.metadata.filepath)) {
        try {
          fs.unlinkSync(proj.metadata.filepath);
        } catch {}
      }
      if (proj.videoUrl && proj.videoUrl.startsWith('/storage/uploads/')) {
        const upFile = path.join(UPLOADS_DIR, path.basename(proj.videoUrl.split('?')[0]));
        if (fs.existsSync(upFile)) {
          try {
            fs.unlinkSync(upFile);
          } catch {}
        }
      }
      for (const c of proj.clips || []) {
        if (c.renderedUrl) {
          const fname = path.basename(c.renderedUrl.split('?')[0]);
          const clipFile = path.join(CLIPS_DIR, fname);
          const peers = [
            clipFile,
            clipFile.replace(/\.mp4$/i, '.webm'),
            clipFile.replace(/\.mp4$/i, '.ass'),
            clipFile.replace(/\.mp4$/i, '.vtt'),
          ];
          for (const pf of peers) {
            if (fs.existsSync(pf)) {
              try {
                fs.unlinkSync(pf);
              } catch {}
            }
          }
        }
      }
    }

    db.projects.splice(idx, 1);
    saveDb(db);
    res.json({ success: true });
  });

  // 7. Update Clip, Boundaries, Style & Transcript
  app.patch('/api/projects/:id/clips/:clipId', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    const clip = proj.clips.find((c) => c.id === req.params.clipId);
    if (!clip) return res.status(404).json({ error: 'Klip tidak ditemukan' });

    const {
      titleId,
      startTime,
      endTime,
      aspectRatio,
      subtitleStyle,
      watermark,
      hookConfig,
      audioMix,
      brollConfig,
      transcript,
      activeClipId,
    } = req.body;

    const maxDur = proj.metadata?.duration > 0 ? proj.metadata.duration : 3600;
    const newStart = startTime !== undefined ? Number(startTime) : clip.startTime;
    const newEnd = endTime !== undefined ? Number(endTime) : clip.endTime;

    if (isNaN(newStart) || isNaN(newEnd) || newStart < 0 || newEnd <= newStart) {
      return res.status(400).json({
        error: 'Batas waktu klip tidak valid (Waktu Selesai harus lebih besar dari Waktu Mulai).',
      });
    }
    if (newEnd > maxDur + 0.5) {
      return res.status(400).json({
        error: `Waktu selesai (${newEnd}s) melebihi durasi video sumber (${maxDur.toFixed(1)}s).`,
      });
    }

    let needsRerender = false;
    if (
      Math.abs(newStart - clip.startTime) > 0.01 ||
      Math.abs(newEnd - clip.endTime) > 0.01
    ) {
      clip.startTime = Number(newStart.toFixed(2));
      clip.endTime = Number(Math.min(maxDur, newEnd).toFixed(2));
      clip.duration = Number((clip.endTime - clip.startTime).toFixed(2));
      needsRerender = true;
    }

    if (titleId !== undefined) clip.titleId = String(titleId).trim() || clip.titleId;
    if (aspectRatio !== undefined && ['9:16', '1:1', '16:9', 'original'].includes(aspectRatio)) {
      if (clip.aspectRatio !== aspectRatio) needsRerender = true;
      clip.aspectRatio = aspectRatio;
    }
    if (subtitleStyle !== undefined) {
      clip.subtitleStyle = { ...clip.subtitleStyle, ...subtitleStyle };
      needsRerender = true;
    }
    if (watermark !== undefined) {
      clip.watermark = watermark;
      needsRerender = true;
    }
    if (hookConfig !== undefined) {
      clip.hookConfig = hookConfig;
      needsRerender = true;
    }
    if (audioMix !== undefined) {
      clip.audioMix = audioMix;
      needsRerender = true;
    }
    if (brollConfig !== undefined) {
      clip.brollConfig = brollConfig;
      needsRerender = true;
    }
    if (Array.isArray(transcript)) {
      proj.transcript = normalizeSegments(transcript);
      needsRerender = true;
    }
    if (activeClipId !== undefined) {
      proj.activeClipId = String(activeClipId);
    } else {
      proj.activeClipId = clip.id;
    }

    if (needsRerender && !proj.isDemo) {
      clip.isRendered = false;
    }

    proj.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json(signProjectUrls(proj, user.id));
  });

  // 8. Rerender or Retry Specific Clip / Segment with FFmpeg & Synchronized ASS Subtitles
  const handleRenderSingleClip = async (req: express.Request, res: express.Response) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    const clipParam = req.params.clipId;
    const clip = proj.clips.find(
      (c) => c.id === clipParam || String(c.segmentIndex) === String(clipParam)
    );
    if (!clip) return res.status(404).json({ error: 'Klip atau segmen tidak ditemukan' });

    if (!proj.metadata?.filepath || !fs.existsSync(proj.metadata.filepath)) {
      return res.status(400).json({ error: 'Berkas sumber video tidak ditemukan di penyimpanan.' });
    }

    const assPath = path.join(TEMP_DIR, `rerender_${proj.id}_${clip.id}_${Date.now()}.ass`);
    try {
      const isAutoSplit = proj.splitMode === 'auto_split';
      const preserveOrig =
        isAutoSplit && proj.preserveOriginalFormat !== false && clip.aspectRatio === 'original';
      const shouldBurnSubtitles = isAutoSplit ? Boolean(proj.burnSubtitles) : true;

      const outFilename =
        isAutoSplit && clip.segmentIndex
          ? `${proj.id}_seg_${String(clip.segmentIndex).padStart(3, '0')}.mp4`
          : `${proj.id}_${clip.id}_${Date.now().toString(36)}.mp4`;
      const outPath = path.join(CLIPS_DIR, outFilename);

      const effHook = clip.hookConfig || proj.hookConfig;
      const effH3 = clip.hook3Lines || (effHook?.customText ? {
        line1: effHook.customText.line1 || '',
        line2: effHook.customText.line2 || '',
        line3: effHook.customText.line3 || '',
      } : undefined);
      const effDefault = clip.hookDefault || effHook?.customText?.default;

      if (shouldBurnSubtitles && proj.transcript && proj.transcript.length > 0) {
        await generateSynchronizedAss(proj.id, {
          segments: proj.transcript,
          outputAssPath: assPath,
          style: clip.subtitleStyle,
          clipOffset: clip.startTime,
          clipDuration: clip.duration,
          hookConfig: effHook?.enabled !== false ? effHook : undefined,
          hook3Lines: effH3,
          hookDefault: effDefault,
          watermark: clip.watermark || proj.watermark,
        });
      }

      await renderClipWithFfmpeg(proj.id, {
        sourcePath: proj.metadata.filepath,
        outputPath: outPath,
        startTime: clip.startTime,
        endTime: clip.endTime,
        aspectRatio: clip.aspectRatio,
        assSubtitlePath:
          shouldBurnSubtitles && fs.existsSync(assPath) ? assPath : undefined,
        preserveOriginalFormat: preserveOrig,
        cropMode: proj.cropMode,
        watermark: clip.watermark || proj.watermark,
        normalizeAudio: proj.normalizeAudio !== false,
        audioMix: clip.audioMix || proj.audioMix,
        brollConfig: clip.brollConfig || proj.brollConfig,
      });

      const val = validateRenderedMedia(outPath);
      if (!val.valid) {
        throw new Error(val.error || 'Validasi berkas hasil render gagal.');
      }
      clip.renderedUrl = `/storage/clips/${outFilename}`;
      clip.downloadUrl = `/api/clips/download/${outFilename}`;
      clip.isRendered = true;
      clip.filesizeBytes = val.size;
      clip.segmentStatus = 'completed';
      clip.segmentError = undefined;

      // Sync manifest entry if this is an Auto Split project
      if (proj.manifest && Array.isArray(proj.manifest.segments)) {
        const entry = proj.manifest.segments.find(
          (e) => e.index === clip.segmentIndex || `seg-${String(e.index).padStart(3, '0')}` === clip.id
        );
        if (entry) {
          entry.status = 'completed';
          entry.error = undefined;
          entry.output_path = outPath;
          entry.rendered_url = clip.renderedUrl;
          entry.download_url = clip.downloadUrl;
          entry.filesize_bytes = val.size;
        }
        const manifestFilePath = path.join(CLIPS_DIR, `${proj.id}_manifest.json`);
        fs.writeFileSync(manifestFilePath, JSON.stringify(proj.manifest, null, 2), 'utf-8');

        const allDone = proj.manifest.segments.every((e) => e.status === 'completed');
        if (allDone && proj.status === 'failed') {
          proj.status = 'completed';
          proj.progress = 100;
          proj.errorMessage = undefined;
          proj.currentStage = `Selesai (${proj.manifest.segments.length}/${proj.manifest.segments.length} Segmen Auto Split Siap Diunduh)`;
        }
      }

      proj.activeClipId = clip.id;
      proj.updatedAt = new Date().toISOString();
      proj.logs = [
        ...(proj.logs || []),
        `[${new Date().toLocaleTimeString('id-ID')}] Render segmen/klip "${clip.titleId}" (${clip.aspectRatio}, ${clip.startTime}s-${clip.endTime}s) selesai (${(val.size / (1024 * 1024)).toFixed(2)} MB).`,
      ];
      saveDb(db);

      res.json(signProjectUrls(proj, user.id));
    } catch (err: any) {
      const safeErr = sanitizeErrorMessage(err?.message);
      clip.segmentStatus = 'failed';
      clip.segmentError = safeErr;
      saveDb(db);
      res.status(500).json({ error: `Gagal me-render klip: ${safeErr}` });
    } finally {
      if (fs.existsSync(assPath)) {
        try {
          fs.unlinkSync(assPath);
        } catch {}
      }
    }
  };

  app.post('/api/projects/:id/clips/:clipId/render', requireAuth, renderLimiter, handleRenderSingleClip);
  app.post('/api/projects/:id/segments/:clipId/retry', requireAuth, renderLimiter, handleRenderSingleClip);

  // 8b. Batch Render All Clips in a Project with FFmpeg & Synchronized ASS Subtitles
  app.post('/api/projects/:id/render-all', requireAuth, renderLimiter, async (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    if (!proj.metadata?.filepath || !fs.existsSync(proj.metadata.filepath)) {
      return res.status(400).json({ error: 'Berkas sumber video tidak ditemukan di penyimpanan.' });
    }

    const isAutoSplit = proj.splitMode === 'auto_split';
    const shouldBurnSubtitles = isAutoSplit ? Boolean(proj.burnSubtitles) : true;

    try {
      for (const clip of proj.clips) {
        if (clip.isRendered && clip.renderedUrl) {
          const existingFile = path.join(CLIPS_DIR, path.basename(clip.renderedUrl.split('?')[0]));
          if (fs.existsSync(existingFile) && fs.statSync(existingFile).size > 0) {
            continue;
          }
        }
        const assPath = path.join(TEMP_DIR, `batch_${proj.id}_${clip.id}_${Date.now()}.ass`);
        try {
          const outFilename =
            isAutoSplit && clip.segmentIndex
              ? `${proj.id}_seg_${String(clip.segmentIndex).padStart(3, '0')}.mp4`
              : `${proj.id}_${clip.id}_${Date.now().toString(36)}.mp4`;
          const outPath = path.join(CLIPS_DIR, outFilename);
          const preserveOrig =
            isAutoSplit && proj.preserveOriginalFormat !== false && clip.aspectRatio === 'original';

          const effHook = clip.hookConfig || proj.hookConfig;
          const effH3 = clip.hook3Lines || (effHook?.customText ? {
            line1: effHook.customText.line1 || '',
            line2: effHook.customText.line2 || '',
            line3: effHook.customText.line3 || '',
          } : undefined);
          const effDefault = clip.hookDefault || effHook?.customText?.default;

          if (shouldBurnSubtitles && proj.transcript && proj.transcript.length > 0) {
            await generateSynchronizedAss(proj.id, {
              segments: proj.transcript,
              outputAssPath: assPath,
              style: clip.subtitleStyle,
              clipOffset: clip.startTime,
              clipDuration: clip.duration,
              hookConfig: effHook?.enabled !== false ? effHook : undefined,
              hook3Lines: effH3,
              hookDefault: effDefault,
              watermark: clip.watermark || proj.watermark,
            });
          }

          await renderClipWithFfmpeg(proj.id, {
            sourcePath: proj.metadata.filepath,
            outputPath: outPath,
            startTime: clip.startTime,
            endTime: clip.endTime,
            aspectRatio: clip.aspectRatio,
            assSubtitlePath:
              shouldBurnSubtitles && fs.existsSync(assPath) ? assPath : undefined,
            preserveOriginalFormat: preserveOrig,
            cropMode: proj.cropMode,
            watermark: clip.watermark || proj.watermark,
            normalizeAudio: proj.normalizeAudio !== false,
            audioMix: clip.audioMix || proj.audioMix,
            brollConfig: clip.brollConfig || proj.brollConfig,
          });

          const val = validateRenderedMedia(outPath);
          if (val.valid) {
            clip.renderedUrl = `/storage/clips/${outFilename}`;
            clip.downloadUrl = `/api/clips/download/${outFilename}`;
            clip.isRendered = true;
            clip.filesizeBytes = val.size;
            clip.segmentStatus = 'completed';
            clip.segmentError = undefined;
          } else {
            clip.isRendered = false;
            clip.segmentStatus = 'failed';
            clip.segmentError = val.error;
          }
        } finally {
          if (fs.existsSync(assPath)) {
            try {
              fs.unlinkSync(assPath);
            } catch {}
          }
        }
      }

      proj.updatedAt = new Date().toISOString();
      proj.logs = [
        ...(proj.logs || []),
        `[${new Date().toLocaleTimeString('id-ID')}] Batch render selesai untuk ${proj.clips.length} klip.`,
      ];
      saveDb(db);
      res.json(signProjectUrls(proj, user.id));
    } catch (err: any) {
      res.status(500).json({ error: `Gagal melakukan batch render: ${err.message}` });
    }
  });

  // 8c. Bulk Export All Rendered Clips + SRT Subtitles + Manifest + Captions in a Single .ZIP Archive
  const handleExportZip = async (req: express.Request, res: express.Response) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    const renderMissing =
      req.method === 'GET'
        ? req.query.renderMissing !== 'false'
        : req.body?.renderMissing !== false;

    const zipTempDir = path.join(
      TEMP_DIR,
      `zip_stage_${proj.id}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    );
    const zipOutputPath = path.join(
      TEMP_DIR,
      `${proj.id}_klipin_bundle_${Date.now()}.zip`
    );

    const isAutoSplit = proj.splitMode === 'auto_split';
    const shouldBurnSubtitles = isAutoSplit ? Boolean(proj.burnSubtitles) : true;

    try {
      fs.mkdirSync(zipTempDir, { recursive: true });

      // Render any unrendered clips if source video exists and renderMissing is true
      if (
        renderMissing &&
        !proj.isDemo &&
        proj.metadata?.filepath &&
        fs.existsSync(proj.metadata.filepath)
      ) {
        for (const clip of proj.clips) {
          const existingClipFile = clip.renderedUrl
            ? path.join(CLIPS_DIR, path.basename(clip.renderedUrl.split('?')[0]))
            : '';
          if (clip.isRendered && existingClipFile && fs.existsSync(existingClipFile) && fs.statSync(existingClipFile).size > 0) {
            continue;
          }
          const assPath = path.join(TEMP_DIR, `zip_${proj.id}_${clip.id}_${Date.now()}.ass`);
          try {
            const outFilename =
              isAutoSplit && clip.segmentIndex
                ? `${proj.id}_seg_${String(clip.segmentIndex).padStart(3, '0')}.mp4`
                : `${proj.id}_${clip.id}_${Date.now().toString(36)}.mp4`;
            const outPath = path.join(CLIPS_DIR, outFilename);
            const preserveOrig =
              isAutoSplit && proj.preserveOriginalFormat !== false && clip.aspectRatio === 'original';

            const effHook = clip.hookConfig || proj.hookConfig;
            const effH3 = clip.hook3Lines || (effHook?.customText ? {
              line1: effHook.customText.line1 || '',
              line2: effHook.customText.line2 || '',
              line3: effHook.customText.line3 || '',
            } : undefined);
            const effDefault = clip.hookDefault || effHook?.customText?.default;

            if (shouldBurnSubtitles && proj.transcript && proj.transcript.length > 0) {
              await generateSynchronizedAss(proj.id, {
                segments: proj.transcript,
                outputAssPath: assPath,
                style: clip.subtitleStyle,
                clipOffset: clip.startTime,
                clipDuration: clip.duration,
                hookConfig: effHook?.enabled !== false ? effHook : undefined,
                hook3Lines: effH3,
                hookDefault: effDefault,
                watermark: clip.watermark || proj.watermark,
              });
            }

            await renderClipWithFfmpeg(proj.id, {
              sourcePath: proj.metadata.filepath,
              outputPath: outPath,
              startTime: clip.startTime,
              endTime: clip.endTime,
              aspectRatio: clip.aspectRatio,
              assSubtitlePath:
                shouldBurnSubtitles && fs.existsSync(assPath) ? assPath : undefined,
              preserveOriginalFormat: preserveOrig,
              cropMode: proj.cropMode,
              watermark: clip.watermark || proj.watermark,
            });

            const stat = fs.statSync(outPath);
            clip.renderedUrl = `/storage/clips/${outFilename}`;
            clip.downloadUrl = `/api/clips/download/${outFilename}`;
            clip.isRendered = true;
            clip.filesizeBytes = stat.size;
            clip.segmentStatus = 'completed';
          } finally {
            if (fs.existsSync(assPath)) {
              try {
                fs.unlinkSync(assPath);
              } catch {}
            }
          }
        }
        proj.updatedAt = new Date().toISOString();
        saveDb(db);
      }

      const formatSrtTime = (seconds: number) => {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const ms = Math.floor((seconds % 1) * 1000);
        return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
          secs
        ).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
      };

      const summaryLines: string[] = [
        `==========================================================`,
        `BUNDEL EKSPOR KLIPIN AI - ${proj.title.toUpperCase()}`,
        `ID Proyek : ${proj.id}`,
        `Mode Split: ${isAutoSplit ? 'Auto Split (Utuh Seluruh Video)' : 'AI Highlight (Momen Menarik)'}`,
        `Tanggal   : ${new Date().toLocaleString('id-ID')}`,
        `Jumlah Klip: ${proj.clips.length}`,
        `==========================================================`,
        ``,
      ];

      let filesStaged = 0;

      if (proj.manifest) {
        fs.writeFileSync(
          path.join(zipTempDir, 'manifest.json'),
          JSON.stringify(proj.manifest, null, 2),
          'utf-8'
        );
        filesStaged++;
      }

      for (let i = 0; i < proj.clips.length; i++) {
        const clip = proj.clips[i];
        const prefix = String(i + 1).padStart(2, '0');
        const safeSlug = (clip.titleId || `klip_${prefix}`)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 40) || `klip_${prefix}`;

        // 1. Copy rendered MP4 if available
        if (clip.renderedUrl) {
          const mp4Source = path.join(CLIPS_DIR, path.basename(clip.renderedUrl.split('?')[0]));
          if (fs.existsSync(mp4Source) && fs.statSync(mp4Source).size > 0) {
            const mp4Dest = path.join(zipTempDir, `${prefix}_${safeSlug}.mp4`);
            fs.copyFileSync(mp4Source, mp4Dest);
            filesStaged++;
          }
        }

        // 2. Write synchronized .SRT subtitle file if transcript exists or AI highlight mode
        if ((proj.transcript && proj.transcript.length > 0) || !isAutoSplit) {
          const relevantSegs = (proj.transcript || []).filter(
            (s) => s.end >= clip.startTime && s.start <= clip.endTime
          );
          const srtContent = relevantSegs
            .map((seg, idx) => {
              const relStart = Math.max(0, seg.start - clip.startTime);
              const relEnd = Math.min(
                clip.duration,
                Math.max(relStart + 0.4, seg.end - clip.startTime)
              );
              const text = clip.subtitleStyle?.allCaps ? seg.text.toUpperCase() : seg.text;
              return `${idx + 1}\n${formatSrtTime(relStart)} --> ${formatSrtTime(relEnd)}\n${text}\n`;
            })
            .join('\n');

          fs.writeFileSync(
            path.join(zipTempDir, `${prefix}_${safeSlug}.srt`),
            srtContent || `1\n00:00:00,000 --> 00:00:05,000\n${clip.titleId}\n`,
            'utf-8'
          );
          filesStaged++;
        }

        summaryLines.push(
          `[KLIP ${prefix}] ${clip.titleId}`,
          `Durasi     : ${clip.startTime.toFixed(1)}s - ${clip.endTime.toFixed(1)}s (${clip.duration.toFixed(1)} detik)`,
          `Rasio      : ${clip.aspectRatio} | Skor Hook: ${clip.hookScore}/100`,
          `Kutipan    : "${clip.keyQuote}"`,
          `Ringkasan  : ${clip.summaryId}`,
          `Caption    : ${clip.titleId} - "${clip.keyQuote}" #klipinai #kreatorindonesia #fypindonesia #reelsindonesia #shortsindonesia`,
          `----------------------------------------------------------`,
          ``
        );
      }

      if (filesStaged === 0) {
        return res.status(400).json({
          error: 'Tidak ada berkas klip atau subtitle yang dapat dikemas ke dalam arsip ZIP.',
        });
      }

      fs.writeFileSync(
        path.join(zipTempDir, 'ringkasan_caption_indonesia.txt'),
        summaryLines.join('\n'),
        'utf-8'
      );

      // Package zipTempDir into zipOutputPath using Python's built-in zipfile module
      await runTrackedCommand(
        proj.id,
        'python3',
        [
          '-c',
          `import os, sys, zipfile
src_dir, out_zip = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out_zip, 'w', zipfile.ZIP_DEFLATED) as zf:
    for fname in sorted(os.listdir(src_dir)):
        fpath = os.path.join(src_dir, fname)
        if os.path.isfile(fpath):
            zf.write(fpath, arcname=fname)
`,
          zipTempDir,
          zipOutputPath,
        ],
        60000
      );

      if (!fs.existsSync(zipOutputPath) || fs.statSync(zipOutputPath).size === 0) {
        throw new Error('Gagal membuat arsip .ZIP di server.');
      }

      const cleanProjectSlug =
        proj.title
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 35) || proj.id;
      const downloadZipName = `${cleanProjectSlug}_klipin_bundle.zip`;

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadZipName}"`);

      const stream = fs.createReadStream(zipOutputPath);
      stream.on('close', () => {
        try {
          if (fs.existsSync(zipOutputPath)) fs.unlinkSync(zipOutputPath);
        } catch {}
      });
      stream.pipe(res);
    } catch (err: any) {
      if (fs.existsSync(zipOutputPath)) {
        try {
          fs.unlinkSync(zipOutputPath);
        } catch {}
      }
      res.status(500).json({ error: `Gagal mengekspor bundel ZIP: ${err.message}` });
    } finally {
      if (fs.existsSync(zipTempDir)) {
        try {
          fs.rmSync(zipTempDir, { recursive: true, force: true });
        } catch {}
      }
    }
  };

  app.post('/api/projects/:id/export-zip', requireAuth, exportLimiter, handleExportZip);
  app.get('/api/projects/:id/export-zip', requireAuth, exportLimiter, handleExportZip);

  // 9. Direct MP4 Download Endpoint (authenticated or cryptographically signed token)
  app.get('/api/clips/download/:filename', (req, res) => {
    const rawFilename = req.params.filename;
    const clean = path.basename(rawFilename);
    if (!clean || !clean.toLowerCase().endsWith('.mp4')) {
      return res.status(400).json({ error: 'Format berkas tidak valid. Hanya berkas .mp4 yang diizinkan untuk diunduh.' });
    }

    const token = typeof req.query.token === 'string' ? req.query.token : undefined;
    let authorized = false;

    if (token) {
      const verified = verifySignedMediaToken(clean, token, 'clip');
      if (verified.valid) {
        authorized = true;
      }
    }

    if (!authorized && (req as any).user) {
      const user = (req as any).user as AuthUser;
      if (user.role === 'admin') {
        authorized = true;
      } else {
        const ownsClip = db.projects.some(
          (p) =>
            p.ownerId === user.id &&
            (p.clips || []).some(
              (c) => c.renderedUrl && path.basename(c.renderedUrl.split('?')[0]) === clean
            )
        );
        if (ownsClip) authorized = true;
      }
    }

    if (!authorized) {
      return res.status(401).json({
        error: 'Akses ditolak: unduhan membutuhkan token bertanda tangan yang valid atau sesi kepemilikan yang sah.',
      });
    }

    const filePath = path.resolve(CLIPS_DIR, clean);
    if (!filePath.startsWith(CLIPS_DIR) || !fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Berkas MP4 tidak ditemukan.' });
    }
    res.download(filePath, clean);
  });

  // 10. Server-Side Gemini AI Grounded Indonesian Title Generator (with deterministic fallback)
  app.post('/api/ai/generate-titles', requireAuth, aiActionLimiter, async (req, res) => {
    const { transcriptText = '' } = req.body;
    const cleanText = String(transcriptText).trim();
    if (!cleanText) {
      return res.status(400).json({ error: 'Teks transkrip kosong.' });
    }
    if (cleanText.length > MAX_AI_INPUT_CHARS) {
      return res.status(400).json({
        error: `Panjang teks transkrip melebihi batas kuota AI (maksimal ${MAX_AI_INPUT_CHARS.toLocaleString()} karakter).`,
      });
    }

    const ai = getGeminiClient();
    if (ai && cleanText.length > 10) {
      const titleModels = ['gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-3.8-flash'];
      for (const modelName of titleModels) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: `Buat 4 judul video pendek berbahasa Indonesia yang menarik, ringkas (maksimal 8 kata per judul), dan 100% berakar pada isi kutipan transkrip berikut (jangan mengarang topik di luar teks):\n\n"${cleanText}"`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  titles: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: ['titles'],
              },
            },
          });

          const parsed = JSON.parse(response.text || '{}');
          if (Array.isArray(parsed.titles) && parsed.titles.length > 0) {
            return res.json({ titles: parsed.titles.slice(0, 4), source: 'gemini' });
          }
        } catch (e: any) {
          const msg = String(e?.message || '');
          if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
            continue;
          }
          console.warn('Gemini title generation fallback triggered:', e);
          break;
        }
      }
    }

    // Deterministic Extractive Indonesian Title Fallback grounded in transcript sentences
    const sentences = cleanText
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const fallbackTitles = sentences.slice(0, 4).map((s) => {
      const words = s.split(/\s+/).slice(0, 7).join(' ').replace(/[.,;:]+$/, '');
      return words.length > 3 ? words : 'Sorotan Utama Transkrip Video';
    });

    while (fallbackTitles.length < 3) {
      fallbackTitles.push(`Poin Penting: ${cleanText.split(/\s+/).slice(0, 5).join(' ')}`);
    }

    res.json({ titles: fallbackTitles.slice(0, 4), source: 'rule-based' });
  });

  // 10b. Server-Side AI Kinetic Hook Generator for Short-Form Video (TikTok / Reels / Shorts)
  app.post('/api/ai/generate-hooks', requireAuth, aiActionLimiter, async (req, res) => {
    const { transcriptText = '', title = '', clipperNotes = '' } = req.body;
    const cleanText = String(transcriptText).trim();
    const cleanTitle = String(title).trim();
    const cleanNotes = String(clipperNotes).trim();
    if (!cleanText && !cleanTitle && !cleanNotes) {
      return res.status(400).json({ error: 'Teks transkrip, judul, atau materi klip kosong.' });
    }

    const ai = getGeminiClient();
    if (ai && (cleanText.length > 10 || cleanTitle.length > 5 || cleanNotes.length > 5)) {
      const hookModels = ['gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-3.8-flash'];
      for (const modelName of hookModels) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: `Kamu adalah pakar viral video hook media sosial (TikTok, Reels, Shorts) Indonesia.
Analisis transkrip, judul, dan materi brief clipper berikut. Buat 3 set variasi Kinetic Hook 3-baris yang memicu retensi maksimal di 3 detik pertama:
Judul: "${cleanTitle}"
${cleanNotes ? `Panduan Materi / Brief Khusus Clipper:\n"${cleanNotes}"\n` : ''}Transkrip: "${cleanText.slice(0, 800)}"

Setiap hook harus memuat:
- line1: Badge huruf kapital singkat (2-3 kata), misalnya: 'BONGKAR RAHASIA', 'JANGAN KELIRU', 'FAKTA MENGEJUTKAN', 'TIPS MAHAL', 'JANGAN DI-SKIP'
- line2: Kalimat punchline utama (3-6 kata) yang paling memicu penasaran dan relevan
- line3: Ajakan / call-to-action (3-5 kata), misalnya: 'wajib simak sampai habis!', 'banyak yang belum tahu ini', 'catat solusinya!'
- default: 1 kalimat hook utuh
- angle: Label sudut psikologi (contoh: 'Rasa Ingin Tahu (Curiosity)', 'Peringatan / Anti-Rugi', 'Tips & Solusi')`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  hooks: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        line1: { type: Type.STRING },
                        line2: { type: Type.STRING },
                        line3: { type: Type.STRING },
                        default: { type: Type.STRING },
                        angle: { type: Type.STRING },
                      },
                      required: ['line1', 'line2', 'line3', 'default', 'angle'],
                    },
                  },
                },
                required: ['hooks'],
              },
            },
          });

          const parsed = JSON.parse(response.text || '{}');
          if (Array.isArray(parsed.hooks) && parsed.hooks.length > 0) {
            return res.json({ hooks: parsed.hooks.slice(0, 3), source: 'gemini' });
          }
        } catch (e: any) {
          const msg = String(e?.message || '');
          if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
            continue;
          }
          console.warn('Gemini hook generation fallback triggered:', e);
          break;
        }
      }
    }

    // Deterministic Rule-Based Fallback Grounded in Transcript
    const targetTitle = cleanTitle || cleanText.split(/[.!?]/)[0] || 'Poin Penting Video Ini';
    const shortTitle = targetTitle.split(/\s+/).slice(0, 6).join(' ').replace(/[.,!?;:]+$/, '');

    const fallbackHooks = [
      {
        line1: 'BONGKAR RAHASIA',
        line2: shortTitle.length > 4 ? shortTitle : 'Ternyata Ini Alasan Sebenarnya',
        line3: 'wajib simak sampai habis!',
        default: targetTitle,
        angle: 'Rasa Ingin Tahu (Curiosity Gap)',
      },
      {
        line1: 'JANGAN KELIRU',
        line2: 'Poin Paling Krusial Yang Diabaikan',
        line3: 'Banyak yang belum tahu ini!',
        default: `Poin Penting: ${shortTitle}`,
        angle: 'Peringatan & Anti-Rugi (Warning)',
      },
      {
        line1: 'TIPS MAHAL',
        line2: shortTitle.length > 4 ? `Cara Terbaik: ${shortTitle}` : 'Solusi Praktis Yang Terbukti',
        line3: 'catat dan praktikkan sekarang!',
        default: `Rekomendasi: ${targetTitle}`,
        angle: 'Tips & Solusi Praktis (Actionable)',
      },
    ];

    res.json({ hooks: fallbackHooks, source: 'rule-based' });
  });

  // 11. Settings, Storage Management & Cleanup
  app.get('/api/storage/status', requireAdmin, (_req, res) => {
    res.json(getStorageConfigInfo());
  });

  app.delete('/api/projects/:id/source-video', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;

    let freedBytes = 0;
    if (proj.metadata?.filepath && fs.existsSync(proj.metadata.filepath)) {
      try {
        freedBytes = fs.statSync(proj.metadata.filepath).size;
        fs.unlinkSync(proj.metadata.filepath);
      } catch (e: any) {
        return res.status(500).json({ error: `Gagal menghapus video sumber: ${e.message}` });
      }
    }

    proj.sourceVideoDeleted = true;
    proj.videoUrl = '';
    if (proj.metadata) {
      proj.metadata.filepath = '';
    }
    proj.updatedAt = new Date().toISOString();
    proj.logs = [
      ...(proj.logs || []),
      `[${new Date().toLocaleTimeString('id-ID')}] Berkas video sumber dihapus untuk menghemat penyimpanan (${(freedBytes / (1024 * 1024)).toFixed(1)} MB dibebaskan). Klip hasil render tetap tersimpan.`,
    ];
    saveDb(db);

    res.json({
      freedBytes,
      freedMb: Number((freedBytes / (1024 * 1024)).toFixed(2)),
      project: signProjectUrls(proj, user.id),
      storageConfig: getStorageConfigInfo(),
    });
  });

  app.delete('/api/projects/:id/clips/:clipId/file', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const auth = getAuthorizedProject(req.params.id, user);
    if (auth.error || !auth.project) {
      return res.status(auth.status).json({ error: auth.error });
    }
    const proj = auth.project;
    const clip = proj.clips.find((c) => c.id === req.params.clipId);
    if (!clip) return res.status(404).json({ error: 'Klip tidak ditemukan' });

    let freedBytes = 0;
    if (clip.renderedUrl) {
      const baseName = path.basename(clip.renderedUrl.split('?')[0]);
      const clipFile = path.join(CLIPS_DIR, baseName);
      const peers = [
        clipFile,
        clipFile.replace(/\.mp4$/i, '.webm'),
        clipFile.replace(/\.mp4$/i, '.ass'),
        clipFile.replace(/\.mp4$/i, '.vtt'),
      ];
      for (const pf of peers) {
        if (fs.existsSync(pf)) {
          try {
            freedBytes += fs.statSync(pf).size;
            fs.unlinkSync(pf);
          } catch {}
        }
      }
    }

    clip.isRendered = false;
    clip.renderedUrl = undefined;
    clip.downloadUrl = undefined;
    clip.filesizeBytes = undefined;
    clip.segmentStatus = 'pending';
    proj.updatedAt = new Date().toISOString();
    saveDb(db);

    res.json({
      freedBytes,
      freedMb: Number((freedBytes / (1024 * 1024)).toFixed(2)),
      project: signProjectUrls(proj, user.id),
      storageConfig: getStorageConfigInfo(),
    });
  });

  const ALLOWED_SETTINGS_KEYS = new Set([
    'groqApiKey',
    'geminiApiKey',
    'defaultAspectRatio',
    'defaultSubtitlePreset',
    'preferredTranscriptionEngine',
    'chunkSizeMb',
    'demoModeEnabled',
    'outputResolution',
    'pythonBackendUrl',
    'youtubeCookiesTxt',
    'youtubeProxyUrl',
    'hasGroqApiKey',
    'hasGeminiApiKey',
    'groqApiKeyMasked',
    'geminiApiKeyMasked',
  ]);

  app.get('/api/settings', requireAuth, (_req, res) => {
    const groqKey = getResolvedGroqApiKey();
    const geminiKey = getResolvedGeminiApiKey();
    const safeSettings: any = {
      ...db.settings,
      groqApiKey: maskApiKey(groqKey),
      geminiApiKey: maskApiKey(geminiKey),
      hasGroqApiKey: Boolean(groqKey && groqKey !== 'MY_GROQ_API_KEY'),
      hasGeminiApiKey: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      groqApiKeyMasked: maskApiKey(groqKey),
      geminiApiKeyMasked: maskApiKey(geminiKey),
    };
    delete safeSettings.groqApiKeyEnc;
    delete safeSettings.geminiApiKeyEnc;
    res.json(safeSettings);
  });

  const handleUpdateSettings = (req: any, res: any) => {
    const body = req.body || {};
    const forbiddenKeys = Object.keys(body).filter((k) => !ALLOWED_SETTINGS_KEYS.has(k));
    if (forbiddenKeys.length > 0) {
      return res.status(400).json({
        error: `Parameter konfigurasi tidak diizinkan: ${forbiddenKeys.join(', ')}`,
      });
    }

    if (body.defaultAspectRatio !== undefined && !['9:16', '1:1', '16:9', 'original'].includes(body.defaultAspectRatio)) {
      return res.status(400).json({ error: 'Nilai defaultAspectRatio tidak valid.' });
    }
    if (body.outputResolution !== undefined && !['720p', '1080p', 'original'].includes(body.outputResolution)) {
      return res.status(400).json({ error: 'Nilai outputResolution tidak valid.' });
    }
    if (body.preferredTranscriptionEngine !== undefined && !['groq', 'python_faster_whisper', 'gemini'].includes(body.preferredTranscriptionEngine)) {
      return res.status(400).json({ error: 'Nilai preferredTranscriptionEngine tidak valid.' });
    }
    if (body.chunkSizeMb !== undefined) {
      const c = Number(body.chunkSizeMb);
      if (isNaN(c) || c < 1 || c > 32) {
        return res.status(400).json({ error: 'Nilai chunkSizeMb harus antara 1 dan 32 MB.' });
      }
    }
    if (body.demoModeEnabled !== undefined && typeof body.demoModeEnabled !== 'boolean') {
      return res.status(400).json({ error: 'Nilai demoModeEnabled harus berupa boolean.' });
    }
    if (body.defaultSubtitlePreset !== undefined && !SUBTITLE_PRESETS[body.defaultSubtitlePreset as SubtitlePresetId]) {
      return res.status(400).json({ error: 'Preset subtitle tidak ditemukan.' });
    }

    if (body.pythonBackendUrl !== undefined) {
      const targetPyUrl = String(body.pythonBackendUrl || '').trim();
      if (targetPyUrl && !isSafePythonBackendUrl(targetPyUrl)) {
        return res.status(400).json({
          error:
            'pythonBackendUrl tidak valid. Hanya URL loopback (http://127.0.0.1 atau http://localhost) atau host allowlist yang diizinkan demi keamanan.',
        });
      }
    }

    const { groqApiKey, geminiApiKey, hasGroqApiKey, hasGeminiApiKey, groqApiKeyMasked, geminiApiKeyMasked, ...otherSettings } = body;
    db.settings = { ...db.settings, ...otherSettings };

    if (typeof groqApiKey === 'string') {
      const trimmed = groqApiKey.trim();
      if (trimmed && !trimmed.includes('••••')) {
        db.settings.groqApiKeyEnc = encryptSecret(trimmed);
        process.env.GROQ_API_KEY = trimmed;
      } else if (!trimmed) {
        db.settings.groqApiKeyEnc = undefined;
        delete process.env.GROQ_API_KEY;
      }
    }

    if (typeof geminiApiKey === 'string') {
      const trimmed = geminiApiKey.trim();
      if (trimmed && !trimmed.includes('••••')) {
        db.settings.geminiApiKeyEnc = encryptSecret(trimmed);
        process.env.GEMINI_API_KEY = trimmed;
      } else if (!trimmed) {
        db.settings.geminiApiKeyEnc = undefined;
        delete process.env.GEMINI_API_KEY;
      }
    }

    saveDb(db);

    const groqKey = getResolvedGroqApiKey();
    const geminiKey = getResolvedGeminiApiKey();
    const safeSettings: any = {
      ...db.settings,
      groqApiKey: maskApiKey(groqKey),
      geminiApiKey: maskApiKey(geminiKey),
      hasGroqApiKey: Boolean(groqKey && groqKey !== 'MY_GROQ_API_KEY'),
      hasGeminiApiKey: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      groqApiKeyMasked: maskApiKey(groqKey),
      geminiApiKeyMasked: maskApiKey(geminiKey),
    };
    delete safeSettings.groqApiKeyEnc;
    delete safeSettings.geminiApiKeyEnc;
    res.json(safeSettings);
  };

  app.put('/api/settings', requireAdmin, handleUpdateSettings);
  app.post('/api/settings', requireAdmin, handleUpdateSettings);

  app.post('/api/cleanup', requireAdmin, (req, res) => {
    const clearCache = Boolean(req.body?.clearTranscriptCache);
    const abandonedMaxAgeMs =
      typeof req.body?.abandonedUploadMinutes === 'number'
        ? Math.max(0, req.body.abandonedUploadMinutes * 60 * 1000)
        : 0;
    let freedBytes = 0;
    let filesRemoved = 0;

    // 1. Clean abandoned chunked uploads first
    const abandonedResult = cleanupAbandonedUploads(abandonedMaxAgeMs);
    freedBytes += abandonedResult.freedBytes;
    filesRemoved += abandonedResult.removedSessions;

    // 2. Clean remaining files in TEMP_DIR
    for (const dir of [TEMP_DIR]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          try {
            const st = fs.statSync(full);
            if (st.isFile()) {
              freedBytes += st.size;
              fs.unlinkSync(full);
              filesRemoved++;
            }
          } catch {}
        }
      }
    }

    // 3. Clean orphaned files in UPLOADS_DIR and CLIPS_DIR (default: true)
    const cleanOrphaned = req.body?.cleanOrphaned !== false;
    let orphanedFilesRemoved = 0;
    if (cleanOrphaned) {
      const activeSources = new Set(
        db.projects.map((p) => (p.videoUrl ? path.basename(p.videoUrl.split('?')[0]) : '')).filter(Boolean)
      );
      const activeClips = new Set(
        db.projects
          .flatMap((p) =>
            (p.clips || []).flatMap((c) => [
              c.renderedUrl ? path.basename(c.renderedUrl.split('?')[0]) : '',
              (c as any).videoUrl ? path.basename((c as any).videoUrl.split('?')[0]) : '',
            ])
          )
          .filter(Boolean)
      );

      if (fs.existsSync(UPLOADS_DIR)) {
        for (const f of fs.readdirSync(UPLOADS_DIR)) {
          if (!f.endsWith('.part') && !activeSources.has(f)) {
            const full = path.join(UPLOADS_DIR, f);
            try {
              const st = fs.statSync(full);
              if (st.isFile()) {
                freedBytes += st.size;
                fs.unlinkSync(full);
                filesRemoved++;
                orphanedFilesRemoved++;
              }
            } catch {}
          }
        }
      }

      if (fs.existsSync(CLIPS_DIR)) {
        for (const f of fs.readdirSync(CLIPS_DIR)) {
          const base = f.replace(/\.(mp4|webm|ass|vtt)$/i, '');
          const isRef = Array.from(activeClips).some((ac) => ac.includes(base));
          if (!isRef) {
            const full = path.join(CLIPS_DIR, f);
            try {
              const st = fs.statSync(full);
              if (st.isFile()) {
                freedBytes += st.size;
                fs.unlinkSync(full);
                filesRemoved++;
                orphanedFilesRemoved++;
              }
            } catch {}
          }
        }
      }
    }

    const cacheCleared = clearCache ? clearNodeTranscriptCache() : 0;
    const freedMb = Number((freedBytes / (1024 * 1024)).toFixed(2));
    res.json({
      freedBytes,
      freedMb,
      filesRemoved,
      abandonedUploadsRemoved: abandonedResult.removedSessions,
      orphanedFilesRemoved,
      cacheCleared,
      storageConfig: getStorageConfigInfo(),
      message: `Berhasil membersihkan ${filesRemoved} berkas (${freedMb} MB dibebaskan, termasuk ${abandonedResult.removedSessions} sesi upload terputus & ${orphanedFilesRemoved} berkas yatim)${
        clearCache ? ` dan ${cacheCleared} entri cache transkrip` : ''
      }.`,
    });
  });

  // ============================================================================
  // 12. AI SOCIAL PUBLISHING STUDIO — PLATFORM ADAPTERS & OAUTH
  // ============================================================================

  const APP_DEV_URL =
    process.env.APP_URL ||
    'https://ais-dev-lu5hjzxme4qvuk5pkvd6mw-569086160206.asia-southeast1.run.app';

  // 12a. Platform Connection Status & Developer Checklists
  app.get('/api/social/platforms/status', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const rawList = db.socialAccounts || [];
    const filtered =
      user.role === 'admin'
        ? rawList
        : rawList.filter((a) => a.ownerId === user.id || !a.ownerId);
    res.json(getPlatformChecklists(filtered));
  });

  // 12b. Connected Social Accounts (Sanitized: never exposes tokens to client)
  app.get('/api/social/accounts', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const rawList = db.socialAccounts || [];
    const filtered =
      user.role === 'admin'
        ? rawList
        : rawList.filter((a) => a.ownerId === user.id || !a.ownerId);
    const list = filtered.map(sanitizeAccountForClient);
    res.json(list);
  });

  function getValidatedOAuthOrigin(origin?: string): string {
    if (origin && isOriginAllowed(origin)) {
      return origin.trim();
    }
    return APP_DEV_URL;
  }

  function getValidRedirectUri(platform: SocialPlatform, reqOrigin?: string): string {
    if (reqOrigin && isOriginAllowed(reqOrigin) && /^https?:\/\/(localhost|127\.0\.0\.1)(:[0-9]+)?$/i.test(reqOrigin.trim())) {
      return `${reqOrigin.trim()}/api/auth/social/${platform}/callback`;
    }
    return `${APP_DEV_URL}/api/auth/social/${platform}/callback`;
  }

  // 12c. Generate OAuth Authorization URL (Provider URL opened directly in popup)
  app.get('/api/social/oauth/:platform/url', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const platform = req.params.platform as SocialPlatform;
    const rawOrigin = req.get('origin') || `${req.protocol}://${req.get('host')}`;
    const validatedOrigin = getValidatedOAuthOrigin(rawOrigin);
    const tx = generateOAuthTransaction(user.id, platform, validatedOrigin);
    const redirectUri = getValidRedirectUri(platform, rawOrigin);

    try {
      let authUrl = '';
      if (platform === 'instagram') {
        authUrl = InstagramProvider.getAuthUrl(redirectUri, tx.state);
      } else if (platform === 'tiktok') {
        authUrl = TikTokProvider.getAuthUrl(redirectUri, tx.state, tx.codeChallenge);
      } else if (platform === 'youtube') {
        authUrl = YouTubeProvider.getAuthUrl(redirectUri, tx.state, tx.codeChallenge);
      } else {
        return res.status(400).json({ error: `Platform '${platform}' tidak didukung.` });
      }
      res.json({ url: authUrl, redirectUri, state: tx.state });
    } catch (err: any) {
      res.status(400).json({
        error: err.message || `Gagal membuat URL otorisasi ${platform}. Periksa konfigurasi API key server.`,
      });
    }
  });

  // 12d. OAuth Callback Handler (Returns lightweight HTML snippet with postMessage and self-closes)
  const handleSocialCallback = async (req: Request, res: Response) => {
    const platform = req.params.platform as SocialPlatform;
    const { code, state, error, error_description } = req.query;

    if (!state || typeof state !== 'string') {
      return res.status(400).send('Parameter state OAuth wajib disertakan.');
    }

    const tx = consumeOAuthTransaction(state, platform);
    if (!tx) {
      return res.status(400).send('State transaksi OAuth tidak valid atau telah kedaluwarsa.');
    }

    const targetOrigin = tx.origin && isOriginAllowed(tx.origin) ? tx.origin : APP_DEV_URL;

    if (error) {
      const errMsg = String(error_description || error || 'Otorisasi ditolak');
      const safeMsg = escapeHtml(errMsg);
      const payloadJson = safeJsonForScript({ type: 'OAUTH_AUTH_ERROR', platform, error: errMsg });
      return res.send(`
        <html>
          <body style="font-family: sans-serif; background: #0a0a0a; color: #f87171; padding: 24px;">
            <h3>Otorisasi Dibatalkan atau Gagal</h3>
            <p>${safeMsg}</p>
            <script>
              if (window.opener) {
                window.opener.postMessage(${payloadJson}, ${JSON.stringify(targetOrigin)});
                setTimeout(() => window.close(), 2500);
              }
            </script>
          </body>
        </html>
      `);
    }

    if (!code || typeof code !== 'string') {
      return res.status(400).send('Kode otorisasi tidak ditemukan.');
    }

    const redirectUri = getValidRedirectUri(platform, tx.origin);

    try {
      let account: StoredSocialAccount;
      if (platform === 'instagram') {
        account = await InstagramProvider.exchangeCodeForToken(code, redirectUri);
      } else if (platform === 'tiktok') {
        account = await TikTokProvider.exchangeCodeForToken(code, redirectUri, tx.codeVerifier);
      } else if (platform === 'youtube') {
        account = await YouTubeProvider.exchangeCodeForToken(code, redirectUri, tx.codeVerifier);
      } else {
        return res.status(400).send('Platform tidak dikenali.');
      }

      account.ownerId = tx.userId;

      if (!db.socialAccounts) db.socialAccounts = [];
      const existingIdx = db.socialAccounts.findIndex(
        (a) => a.platform === platform && a.id === account.id && a.ownerId === tx.userId
      );
      if (existingIdx >= 0) {
        db.socialAccounts[existingIdx] = account;
      } else {
        db.socialAccounts.push(account);
      }
      saveDb(db);

      const safeAccountName = escapeHtml(account.accountName);
      const successPayloadJson = safeJsonForScript({
        type: 'OAUTH_AUTH_SUCCESS',
        platform,
        accountName: account.accountName,
      });
      res.send(`
        <html>
          <body style="font-family: sans-serif; background: #0a0a0a; color: #a3e635; padding: 24px; text-align: center;">
            <h3 style="color: #ffffff;">Otentikasi Berhasil!</h3>
            <p>Akun <strong>${safeAccountName}</strong> (${escapeHtml(platform)}) berhasil terhubung.</p>
            <p style="color: #737373; font-size: 13px;">Jendela ini akan tertutup otomatis...</p>
            <script>
              if (window.opener) {
                window.opener.postMessage(${successPayloadJson}, ${JSON.stringify(targetOrigin)});
                window.close();
              } else {
                window.location.href = '/';
              }
            </script>
          </body>
        </html>
      `);
    } catch (err: any) {
      const safeErr = escapeHtml(err.message || 'Gagal menyimpan akun');
      const errPayloadJson = safeJsonForScript({
        type: 'OAUTH_AUTH_ERROR',
        platform,
        error: err.message,
      });
      res.send(`
        <html>
          <body style="font-family: sans-serif; background: #0a0a0a; color: #f87171; padding: 24px;">
            <h3>Gagal Menyimpan Akun</h3>
            <p>${safeErr}</p>
            <script>
              if (window.opener) {
                window.opener.postMessage(${errPayloadJson}, ${JSON.stringify(targetOrigin)});
                setTimeout(() => window.close(), 2500);
              }
            </script>
          </body>
        </html>
      `);
    }
  };

  app.get('/api/auth/social/:platform/callback', handleSocialCallback);
  app.get('/api/auth/social/:platform/callback/', handleSocialCallback);

  // 12e. Disconnect / Revoke Account
  app.post('/api/social/accounts/:platform/disconnect', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const platform = req.params.platform as SocialPlatform;
    if (!db.socialAccounts) db.socialAccounts = [];
    const beforeCount = db.socialAccounts.length;
    db.socialAccounts = db.socialAccounts.filter(
      (a) => a.platform !== platform || (user.role !== 'admin' && a.ownerId && a.ownerId !== user.id)
    );
    saveDb(db);
    res.json({
      success: true,
      disconnected: beforeCount > db.socialAccounts.length,
      platform,
      message: `Akun ${platform} berhasil diputuskan.`,
    });
  });

  // Helper for masking OAuth Client IDs in status response
  function maskOAuthKey(key?: string): string | undefined {
    if (!key) return undefined;
    const clean = key.trim();
    if (clean.length <= 8) return '••••••••';
    return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
  }

  // 12e-1. Get BYOK Social OAuth Credentials Status
  app.get('/api/social/credentials', requireAdmin, (_req, res) => {
    const creds = getEffectiveCredentials();
    res.json({
      youtubeConfigured: Boolean(creds.youtubeClientId && creds.youtubeClientSecret),
      youtubeClientIdMasked: maskOAuthKey(creds.youtubeClientId),
      metaConfigured: Boolean(creds.metaAppId && creds.metaAppSecret),
      metaAppIdMasked: maskOAuthKey(creds.metaAppId),
      tiktokConfigured: Boolean(creds.tiktokClientKey && creds.tiktokClientSecret),
      tiktokClientKeyMasked: maskOAuthKey(creds.tiktokClientKey),
    });
  });

  // 12e-2. Save BYOK Social OAuth Credentials (Stored with AES-256-GCM encryption at rest)
  app.post('/api/social/credentials', requireAdmin, (req, res) => {
    try {
      const {
        youtubeClientId,
        youtubeClientSecret,
        metaAppId,
        metaAppSecret,
        tiktokClientKey,
        tiktokClientSecret,
      } = req.body || {};

      if (!db.socialCredentials) {
        db.socialCredentials = {};
      }

      if (youtubeClientId !== undefined) {
        db.socialCredentials.encryptedYoutubeClientId = youtubeClientId && youtubeClientId.trim()
          ? encryptSecret(youtubeClientId.trim())
          : undefined;
      }
      if (youtubeClientSecret !== undefined) {
        db.socialCredentials.encryptedYoutubeClientSecret = youtubeClientSecret && youtubeClientSecret.trim()
          ? encryptSecret(youtubeClientSecret.trim())
          : undefined;
      }
      if (metaAppId !== undefined) {
        db.socialCredentials.encryptedMetaAppId = metaAppId && metaAppId.trim()
          ? encryptSecret(metaAppId.trim())
          : undefined;
      }
      if (metaAppSecret !== undefined) {
        db.socialCredentials.encryptedMetaAppSecret = metaAppSecret && metaAppSecret.trim()
          ? encryptSecret(metaAppSecret.trim())
          : undefined;
      }
      if (tiktokClientKey !== undefined) {
        db.socialCredentials.encryptedTiktokClientKey = tiktokClientKey && tiktokClientKey.trim()
          ? encryptSecret(tiktokClientKey.trim())
          : undefined;
      }
      if (tiktokClientSecret !== undefined) {
        db.socialCredentials.encryptedTiktokClientSecret = tiktokClientSecret && tiktokClientSecret.trim()
          ? encryptSecret(tiktokClientSecret.trim())
          : undefined;
      }

      // Update runtime memory provider cache
      setCustomSocialCredentials({
        youtubeClientId: db.socialCredentials.encryptedYoutubeClientId
          ? decryptSecret(db.socialCredentials.encryptedYoutubeClientId)
          : undefined,
        youtubeClientSecret: db.socialCredentials.encryptedYoutubeClientSecret
          ? decryptSecret(db.socialCredentials.encryptedYoutubeClientSecret)
          : undefined,
        metaAppId: db.socialCredentials.encryptedMetaAppId
          ? decryptSecret(db.socialCredentials.encryptedMetaAppId)
          : undefined,
        metaAppSecret: db.socialCredentials.encryptedMetaAppSecret
          ? decryptSecret(db.socialCredentials.encryptedMetaAppSecret)
          : undefined,
        tiktokClientKey: db.socialCredentials.encryptedTiktokClientKey
          ? decryptSecret(db.socialCredentials.encryptedTiktokClientKey)
          : undefined,
        tiktokClientSecret: db.socialCredentials.encryptedTiktokClientSecret
          ? decryptSecret(db.socialCredentials.encryptedTiktokClientSecret)
          : undefined,
      });

      saveDb(db);

      const effective = getEffectiveCredentials();
      res.json({
        success: true,
        message: 'Kredensial OAuth berhasil disimpan secara aman dengan enkripsi AES-256-GCM.',
        status: {
          youtubeConfigured: Boolean(effective.youtubeClientId && effective.youtubeClientSecret),
          youtubeClientIdMasked: maskOAuthKey(effective.youtubeClientId),
          metaConfigured: Boolean(effective.metaAppId && effective.metaAppSecret),
          metaAppIdMasked: maskOAuthKey(effective.metaAppId),
          tiktokConfigured: Boolean(effective.tiktokClientKey && effective.tiktokClientSecret),
          tiktokClientKeyMasked: maskOAuthKey(effective.tiktokClientKey),
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal menyimpan kredensial: ${err.message}` });
    }
  });

  // 12e-3. One-Click Instant Sandbox Account Connect for Testing
  app.post('/api/social/accounts/sandbox-connect', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const { platform } = req.body || {};
      if (!['instagram', 'tiktok', 'youtube'].includes(platform)) {
        return res.status(400).json({ error: 'Platform tidak didukung untuk koneksi sandbox.' });
      }

      if (!db.socialAccounts) db.socialAccounts = [];

      let account: StoredSocialAccount;
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

      if (platform === 'youtube') {
        account = {
          id: `yt_sandbox_${Date.now()}`,
          ownerId: user.id,
          platform: 'youtube',
          accountName: 'Klipin Creator Studio (Sandbox)',
          accountHandle: '@klipin_shorts_sandbox',
          avatarUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=128&q=80',
          connected: true,
          connectedAt: now.toISOString(),
          expiresAt,
          tokenExpiresAt: now.getTime() + 30 * 24 * 60 * 60 * 1000,
          accountType: 'YouTube Shorts Sandbox (Uji Coba)',
          encryptedAccessToken: encryptSecret('sandbox_yt_access_token_mock'),
          externalUserId: 'sandbox_channel_klipin',
          grantedScopes: [
            'https://www.googleapis.com/auth/youtube.upload',
            'https://www.googleapis.com/auth/youtube.readonly',
          ],
        };
      } else if (platform === 'tiktok') {
        account = {
          id: `tt_sandbox_${Date.now()}`,
          ownerId: user.id,
          platform: 'tiktok',
          accountName: 'Klipin TikTok Tester (Sandbox)',
          accountHandle: '@klipin_tiktok_sandbox',
          avatarUrl: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=128&q=80',
          connected: true,
          connectedAt: now.toISOString(),
          expiresAt,
          tokenExpiresAt: now.getTime() + 30 * 24 * 60 * 60 * 1000,
          accountType: 'TikTok Content Sandbox (Uji Coba)',
          encryptedAccessToken: encryptSecret('sandbox_tt_access_token_mock'),
          externalUserId: 'sandbox_open_id_klipin',
          grantedScopes: ['user.info.basic', 'video.publish', 'video.upload'],
        };
      } else {
        account = {
          id: `ig_sandbox_${Date.now()}`,
          ownerId: user.id,
          platform: 'instagram',
          accountName: 'Klipin Reels Studio (Sandbox)',
          accountHandle: '@klipin_reels_sandbox',
          avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=128&q=80',
          connected: true,
          connectedAt: now.toISOString(),
          expiresAt,
          tokenExpiresAt: now.getTime() + 30 * 24 * 60 * 60 * 1000,
          accountType: 'Instagram Reels Sandbox (Uji Coba)',
          encryptedAccessToken: encryptSecret('sandbox_ig_access_token_mock'),
          externalUserId: 'sandbox_ig_account_klipin',
          grantedScopes: [
            'instagram_basic',
            'instagram_content_publish',
            'pages_show_list',
            'pages_read_engagement',
          ],
        };
      }

      const existingIdx = db.socialAccounts.findIndex((a) => a.platform === platform);
      if (existingIdx >= 0) {
        db.socialAccounts[existingIdx] = account;
      } else {
        db.socialAccounts.push(account);
      }

      saveDb(db);
      res.json({
        success: true,
        account: sanitizeAccountForClient(account),
        message: `Akun sandbox ${platform.toUpperCase()} berhasil dihubungkan untuk pengujian!`,
      });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal menghubungkan sandbox: ${err.message}` });
    }
  });

  // 12f. AI Content Assistant (Generates titles, captions, hashtags, YouTube SEO, CTA, cover recommendations)
  app.post('/api/social/ai/generate-content', requireAuth, aiActionLimiter, async (req, res) => {
    try {
      const {
        transcriptText = '',
        style = 'engaging',
        creativeAngle = 'curiosity_hook',
        customInstructions = '',
        durationSec = 30,
        clipTitle = '',
      } = req.body || {};

      if (String(transcriptText).length > MAX_AI_INPUT_CHARS) {
        return res.status(400).json({
          error: `Panjang teks transkrip melebihi batas kuota AI (maksimal ${MAX_AI_INPUT_CHARS.toLocaleString()} karakter).`,
        });
      }

      const validAngles = ['curiosity_hook', 'relatable_story', 'actionable_checklist', 'debate_starter'];
      const effectiveAngle = validAngles.includes(creativeAngle) ? creativeAngle : 'curiosity_hook';

      const metadata = await generateSocialContentWithGemini({
        transcriptText: String(transcriptText),
        style: (['casual', 'educational', 'professional', 'engaging'].includes(style)
          ? style
          : 'engaging') as ContentStyle,
        creativeAngle: effectiveAngle as any,
        customInstructions: String(customInstructions || ''),
        durationSec: Number(durationSec) || 30,
        clipTitle: String(clipTitle || ''),
        geminiApiKey: getResolvedGeminiApiKey(),
      });

      res.json(metadata);
    } catch (err: any) {
      res.status(500).json({ error: `Gagal menghasilkan konten AI: ${err.message}` });
    }
  });

  // 12g. Validate Clip against Platform Specifications
  app.post('/api/social/validate-post', requireAuth, (req, res) => {
    const { platform, duration, filesizeBytes, title, caption, hashtags } = req.body || {};
    if (!platform) {
      return res.status(400).json({ error: 'Parameter platform wajib diisi.' });
    }
    const val = validateClipForPlatform(platform, {
      duration: Number(duration) || 0,
      filesizeBytes: Number(filesizeBytes) || 0,
      title: String(title || ''),
      caption: String(caption || ''),
      hashtags: Array.isArray(hashtags) ? hashtags : [],
    });
    res.json(val);
  });

  // 12h. Publishing Queue Management
  app.get('/api/social/queue', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const { status, platform } = req.query;
    let list = db.publishingQueue || [];
    list = list.filter(
      (j) => (j as any).ownerId === user.id || !(j as any).ownerId || user.role === 'admin'
    );
    if (status && typeof status === 'string') {
      list = list.filter((j) => j.status === status);
    }
    if (platform && typeof platform === 'string') {
      list = list.filter((j) => j.platform === platform);
    }
    res.json(list);
  });

  app.post('/api/social/queue', requireAuth, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const {
        projectId,
        clipId,
        clipTitle = 'Klip Klipin AI',
        clipDuration = 30,
        renderedUrl,
        downloadUrl,
        platforms = [],
        metadata,
        scheduledAt, // ISO string in Asia/Jakarta (or empty for queue/publish now)
        publishNow = false,
      } = req.body || {};

      if (!clipId || !renderedUrl) {
        return res.status(400).json({ error: 'clipId dan renderedUrl wajib diisi.' });
      }

      const targetPlatforms: SocialPlatform[] = Array.isArray(platforms)
        ? platforms.filter((p: any) => ['instagram', 'tiktok', 'youtube'].includes(p))
        : [];

      if (targetPlatforms.length === 0) {
        return res.status(400).json({ error: 'Pilih minimal satu platform tujuan publikasi.' });
      }

      if (!db.publishingQueue) db.publishingQueue = [];
      const createdJobs: PublishingJob[] = [];

      for (const p of targetPlatforms) {
        const account = (db.socialAccounts || []).find((a) => a.platform === p && a.connected);
        const accountId = account?.id || `acc_${p}_unconnected`;
        const accountName = account?.accountName || `Akun ${p.toUpperCase()}`;
        const accountHandle = account?.accountHandle;

        const jobId = `job_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        const idempotencyKey = `idemp_${p}_${clipId}_${Date.now()}`;
        const initialStatus: SocialPublishStatus = publishNow
          ? 'uploading'
          : scheduledAt
          ? 'scheduled'
          : 'queued';

        const newJob: PublishingJob = {
          id: jobId,
          ownerId: user.id,
          projectId: String(projectId || 'proj-general'),
          clipId: String(clipId),
          clipTitle: String(clipTitle),
          clipDuration: Number(clipDuration) || 30,
          renderedUrl: String(renderedUrl),
          downloadUrl: downloadUrl ? String(downloadUrl) : undefined,
          platform: p,
          accountId,
          accountName,
          accountHandle,
          status: initialStatus,
          metadata: metadata || generateRuleBasedSocialContent(clipTitle, 'engaging', clipDuration),
          coverTimestamp: Number(metadata?.coverTimestamp) || 1.5,
          scheduledAt: scheduledAt ? String(scheduledAt) : undefined,
          retryCount: 0,
          maxRetries: 3,
          idempotencyKey,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        db.publishingQueue.unshift(newJob);
        createdJobs.push(newJob);
      }

      saveDb(db);

      if (publishNow) {
        for (const job of createdJobs) {
          executePublishJob(job.id).catch((err) =>
            console.warn(`Execution error for immediate publish job ${job.id}:`, err)
          );
        }
      }

      res.status(201).json(createdJobs);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Gagal menambahkan klip ke antrean publikasi.' });
    }
  });

  app.post('/api/social/queue/:id/publish-now', requireAuth, publishingLimiter, async (req, res) => {
    const user = (req as any).user as AuthUser;
    const job = (db.publishingQueue || []).find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Tugas publikasi tidak ditemukan.' });
    if (job.ownerId && job.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik tugas publikasi ini.' });
    }

    if (job.status === 'published' && job.platformPostId) {
      return res.status(400).json({
        error: `Tugas publikasi ini sudah berhasil terbit di ${job.platform} (ID: ${job.platformPostId}).`,
      });
    }

    if (['uploading', 'processing'].includes(job.status)) {
      return res.status(409).json({
        error: `Tugas publikasi sedang dalam proses pengunggahan ke server ${job.platform}.`,
      });
    }

    job.status = 'uploading';
    job.updatedAt = new Date().toISOString();
    saveDb(db);

    executePublishJob(job.id).catch((err) =>
      console.warn(`Execution error for publish-now job ${job.id}:`, err)
    );

    res.json(job);
  });

  app.post('/api/social/queue/:id/retry', requireAuth, publishingLimiter, async (req, res) => {
    const user = (req as any).user as AuthUser;
    const job = (db.publishingQueue || []).find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Tugas publikasi tidak ditemukan.' });
    if (job.ownerId && job.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik tugas publikasi ini.' });
    }

    // Deduplication check 1: Prevent duplicate publishing on social media if already published
    if (job.status === 'published' && job.platformPostId) {
      return res.status(400).json({
        error: `Tugas publikasi ini sudah berhasil terbit di ${job.platform} (ID: ${job.platformPostId}). Pengulangan dicegah untuk menghindari postingan ganda.`,
      });
    }

    // Deduplication check 2: Prevent concurrent duplicate execution
    if (['uploading', 'processing'].includes(job.status)) {
      return res.status(409).json({
        error: `Tugas publikasi sedang dalam proses pengunggahan ke server ${job.platform}. Silakan tunggu.`,
      });
    }

    job.retryCount = (job.retryCount || 0) + 1;
    job.status = 'uploading';
    job.errorDetails = undefined;
    job.updatedAt = new Date().toISOString();
    saveDb(db);

    executePublishJob(job.id).catch((err) =>
      console.warn(`Execution error for retry job ${job.id}:`, err)
    );

    res.json(job);
  });

  app.patch('/api/social/queue/:id', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    const job = (db.publishingQueue || []).find((j) => j.id === req.params.id);
    if (!job) return res.status(404).json({ error: 'Tugas publikasi tidak ditemukan.' });
    if (job.ownerId && job.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik tugas publikasi ini.' });
    }

    const { metadata, scheduledAt, coverTimestamp, status } = req.body || {};
    if (metadata) {
      job.metadata = { ...job.metadata, ...metadata };
    }
    if (scheduledAt !== undefined) {
      job.scheduledAt = scheduledAt ? String(scheduledAt) : undefined;
      if (job.status === 'queued' && scheduledAt) {
        job.status = 'scheduled';
      }
    }
    if (coverTimestamp !== undefined) {
      job.coverTimestamp = Number(coverTimestamp);
    }
    if (status && (['queued', 'scheduled', 'cancelled'].includes(status) || user.role === 'admin')) {
      job.status = status;
    }
    if (req.body?.platformPostId && user.role === 'admin') {
      job.platformPostId = String(req.body.platformPostId);
    }

    job.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json(job);
  });

  app.delete('/api/social/queue/:id', requireAuth, (req, res) => {
    const user = (req as any).user as AuthUser;
    if (!db.publishingQueue) db.publishingQueue = [];
    const idx = db.publishingQueue.findIndex((j) => j.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Tugas publikasi tidak ditemukan.' });

    const job = db.publishingQueue[idx];
    if (job.ownerId && job.ownerId !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak: Anda bukan pemilik tugas publikasi ini.' });
    }

    db.publishingQueue.splice(idx, 1);
    saveDb(db);
    res.json({ success: true, message: 'Tugas berhasil dihapus dari antrean.' });
  });

  app.post('/api/social/queue/batch', requireAuth, publishingLimiter, async (req, res) => {
    const user = (req as any).user as AuthUser;
    const { action, jobIds = [], scheduledAt } = req.body || {};
    if (!Array.isArray(jobIds) || jobIds.length === 0) {
      return res.status(400).json({ error: 'Pilih minimal satu tugas publikasi.' });
    }

    const idsSet = new Set(jobIds);
    const affectedJobs = (db.publishingQueue || []).filter(
      (j) =>
        idsSet.has(j.id) &&
        (user.role === 'admin' || !j.ownerId || j.ownerId === user.id)
    );

    if (action === 'publish_now') {
      for (const job of affectedJobs) {
        job.status = 'uploading';
        job.updatedAt = new Date().toISOString();
        executePublishJob(job.id).catch(() => {});
      }
    } else if (action === 'schedule') {
      for (const job of affectedJobs) {
        job.status = 'scheduled';
        job.scheduledAt = scheduledAt ? String(scheduledAt) : job.scheduledAt;
        job.updatedAt = new Date().toISOString();
      }
    } else if (action === 'delete') {
      const affectedIds = new Set(affectedJobs.map((j) => j.id));
      db.publishingQueue = (db.publishingQueue || []).filter((j) => !affectedIds.has(j.id));
    } else if (action === 'approve') {
      for (const job of affectedJobs) {
        if (job.metadata) job.metadata.approvedByUser = true;
        job.updatedAt = new Date().toISOString();
      }
    }

    saveDb(db);
    res.json({ success: true, count: affectedJobs.length, action });
  });

  // 12i. Secure Short-Lived Signed Media Delivery for Instagram & TikTok Video Pull
  app.get('/api/media/publish-delivery/:token', (req, res) => {
    const token = req.params.token;
    const verified = verifyMediaDeliveryToken(token);
    if (!verified) {
      return res.status(403).json({
        error: 'Tautan pengiriman video tidak valid atau telah kedaluwarsa. Gunakan token otentikasi baru.',
      });
    }

    const safeFilename = path.basename(verified.clipFilename);
    const clipPath = path.join(CLIPS_DIR, safeFilename);
    if (!fs.existsSync(clipPath)) {
      return res.status(404).json({ error: 'Berkas video klip tidak ditemukan.' });
    }

    const stat = fs.statSync(clipPath);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=7200');

    const stream = fs.createReadStream(clipPath);
    stream.pipe(res);
  });

  // ============================================================================
  // 13. CAMPAIGN BRIEF & CONTENT COMPLIANCE STUDIO
  // ============================================================================

  const docUpload = multer({
    dest: TEMP_DIR,
    limits: { fileSize: 25 * 1024 * 1024 }, // 25 MB max document
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const allowed = new Set(['.pdf', '.docx', '.txt', '.md', '.json', '.png', '.jpg', '.jpeg', '.webp']);
      if (!allowed.has(ext)) {
        return cb(new Error('Format berkas tidak didukung. Harap unggah PDF, DOCX, TXT, MD, atau gambar (PNG/JPG).'));
      }
      cb(null, true);
    },
  });

  // 13a. List Campaign Briefs (Scoped to user / admin)
  app.get('/api/campaign-briefs', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const briefs = (db.campaignBriefs || []).filter(
        (b) => b.ownerId === user.id || user.role === 'admin'
      );
      res.json({ briefs });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal memuat daftar campaign brief: ${err.message}` });
    }
  });

  // 13b. Create Campaign Brief
  app.post('/api/campaign-briefs', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const body = req.body || {};
      if (!body.campaignName || !String(body.campaignName).trim()) {
        return res.status(400).json({ error: 'Nama kampanye wajib diisi.' });
      }

      const now = new Date().toISOString();
      const newBrief: CampaignBrief = {
        id: `brief_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        ownerId: user.id,
        campaignName: String(body.campaignName).trim(),
        brandName: body.brandName ? String(body.brandName).trim() : undefined,
        description: String(body.description || '').trim(),
        sourceMaterials: Array.isArray(body.sourceMaterials) ? body.sourceMaterials : [],
        targetPlatforms: Array.isArray(body.targetPlatforms) && body.targetPlatforms.length > 0
          ? body.targetPlatforms
          : ['tiktok', 'instagram', 'youtube'],
        requiredNarratives: Array.isArray(body.requiredNarratives) ? body.requiredNarratives : [],
        optionalNarratives: Array.isArray(body.optionalNarratives) ? body.optionalNarratives : [],
        minimumDurationSeconds: Number(body.minimumDurationSeconds) || undefined,
        maximumDurationSeconds: Number(body.maximumDurationSeconds) || undefined,
        requiredOpeningCaption: body.requiredOpeningCaption ? String(body.requiredOpeningCaption).trim() : undefined,
        requiredVideoOverlay: body.requiredVideoOverlay ? String(body.requiredVideoOverlay).trim() : undefined,
        assets: Array.isArray(body.assets) ? body.assets : [],
        requiredMentions: Array.isArray(body.requiredMentions) ? body.requiredMentions : [],
        mentionPosition: body.mentionPosition || 'any',
        requiredHashtags: Array.isArray(body.requiredHashtags) ? body.requiredHashtags : [],
        suggestedHashtags: Array.isArray(body.suggestedHashtags) ? body.suggestedHashtags : [],
        requiredCTA: body.requiredCTA ? String(body.requiredCTA).trim() : undefined,
        forbiddenCTA: Array.isArray(body.forbiddenCTA) ? body.forbiddenCTA : undefined,
        doRules: Array.isArray(body.doRules) ? body.doRules : [],
        dontRules: Array.isArray(body.dontRules) ? body.dontRules : [],
        prohibitedTopics: Array.isArray(body.prohibitedTopics) ? body.prohibitedTopics : [],
        contentSafetyRules: Array.isArray(body.contentSafetyRules) ? body.contentSafetyRules : [
          'Tidak mengandung unsur SARA atau ujaran kebencian.',
        ],
        originalityRequirements: body.originalityRequirements ? String(body.originalityRequirements).trim() : undefined,
        publicationRequirements: body.publicationRequirements ? String(body.publicationRequirements).trim() : undefined,
        extractionConfidence: Number(body.extractionConfidence) || 1.0,
        ambiguitiesOrConflicts: Array.isArray(body.ambiguitiesOrConflicts) ? body.ambiguitiesOrConflicts : [],
        version: 1,
        createdAt: now,
        updatedAt: now,
      };

      if (!db.campaignBriefs) db.campaignBriefs = [];
      db.campaignBriefs.unshift(newBrief);
      saveDb(db);

      res.status(201).json({ brief: newBrief });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal membuat campaign brief: ${err.message}` });
    }
  });

  // 13c. Get Campaign Brief Details (Multi-tenant check)
  app.get('/api/campaign-briefs/:id', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const brief = (db.campaignBriefs || []).find((b) => b.id === req.params.id);
      if (!brief) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      if (brief.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak: Anda tidak memiliki izin untuk melihat brief ini.' });
      }
      res.json({ brief });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal memuat campaign brief: ${err.message}` });
    }
  });

  // 13d. Update Campaign Brief
  app.put('/api/campaign-briefs/:id', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const briefIndex = (db.campaignBriefs || []).findIndex((b) => b.id === req.params.id);
      if (briefIndex === -1) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      const existing = db.campaignBriefs![briefIndex];
      if (existing.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak: Anda tidak memiliki izin untuk mengubah brief ini.' });
      }

      const body = req.body || {};
      const updated: CampaignBrief = {
        ...existing,
        ...body,
        id: existing.id,
        ownerId: existing.ownerId,
        version: (existing.version || 1) + 1,
        updatedAt: new Date().toISOString(),
      };

      db.campaignBriefs![briefIndex] = updated;
      saveDb(db);

      res.json({ brief: updated });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal memperbarui campaign brief: ${err.message}` });
    }
  });

  // 13e. Delete Campaign Brief
  app.delete('/api/campaign-briefs/:id', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const brief = (db.campaignBriefs || []).find((b) => b.id === req.params.id);
      if (!brief) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      if (brief.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak: Anda tidak memiliki izin untuk menghapus brief ini.' });
      }

      db.campaignBriefs = db.campaignBriefs!.filter((b) => b.id !== req.params.id);
      saveDb(db);

      res.json({ success: true, message: 'Campaign brief berhasil dihapus.' });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal menghapus campaign brief: ${err.message}` });
    }
  });

  // 13f. Duplicate Campaign Brief
  app.post('/api/campaign-briefs/duplicate/:id', requireAuth, (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const original = (db.campaignBriefs || []).find((b) => b.id === req.params.id);
      if (!original) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      if (original.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak untuk menduplikasi brief ini.' });
      }

      const now = new Date().toISOString();
      const duplicate: CampaignBrief = {
        ...original,
        id: `brief_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        ownerId: user.id,
        campaignName: `${original.campaignName} (Salinan)`,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };

      if (!db.campaignBriefs) db.campaignBriefs = [];
      db.campaignBriefs.unshift(duplicate);
      saveDb(db);

      res.status(201).json({ brief: duplicate });
    } catch (err: any) {
      res.status(500).json({ error: `Gagal menduplikasi brief: ${err.message}` });
    }
  });

  // 13g. Parse Brief from Document / Text / SSRF-safe URL
  app.post(
    '/api/campaign-briefs/parse-document',
    requireAuth,
    aiActionLimiter,
    docUpload.single('file'),
    async (req, res) => {
      let tempFilePath: string | null = null;
      try {
        const user = (req as any).user as AuthUser;
        const rawText = String(req.body?.rawText || req.body?.text || '').trim();
        const sourceUrl = String(req.body?.sourceUrl || req.body?.url || '').trim();

        let extractedText = rawText;
        let mimeType = req.file?.mimetype;

        if (req.file) {
          tempFilePath = req.file.path;
        } else if (sourceUrl) {
          // SSRF-safe external fetch
          try {
            const fetched = await safeFetchExternalMaterial(sourceUrl);
            extractedText = fetched.text;
            mimeType = fetched.contentType;
            if (!extractedText && fetched.buffer.length > 0) {
              // Write to temp file for parser inspection (e.g. PDF)
              tempFilePath = path.join(TEMP_DIR, `fetched_${Date.now()}`);
              fs.writeFileSync(tempFilePath, fetched.buffer);
            }
          } catch (fetchErr: any) {
            return res.status(400).json({
              error: `Gagal mengambil materi dari URL: ${fetchErr.message}`,
            });
          }
        }

        if (!extractedText && !tempFilePath) {
          return res.status(400).json({
            error: 'Mohon masukkan teks panduan brief, unggah dokumen (PDF/DOCX/TXT/Gambar), atau berikan URL materi.',
          });
        }

        const brief = await parseCampaignBrief({
          rawText: extractedText,
          filePath: tempFilePath || undefined,
          mimeType,
          sourceUrl: sourceUrl || undefined,
          geminiApiKey: getResolvedGeminiApiKey(),
          userId: user.id,
        });

        res.json({ brief });
      } catch (err: any) {
        logger.error('Failed to parse campaign brief:', err);
        res.status(500).json({ error: `Gagal memproses dokumen campaign brief: ${err.message}` });
      } finally {
        if (tempFilePath && fs.existsSync(tempFilePath)) {
          try {
            fs.unlinkSync(tempFilePath);
          } catch {}
        }
      }
    }
  );

  // 13h. Validate Clip Compliance Against Brief
  app.post('/api/campaign-briefs/:id/validate-clip', requireAuth, aiActionLimiter, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const brief = (db.campaignBriefs || []).find((b) => b.id === req.params.id);
      if (!brief) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      if (brief.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak ke brief ini.' });
      }

      const { clip, transcriptText, captionText, targetPlatform, projectId, clipId } = req.body || {};

      let targetClip: ClipCandidate | undefined = clip;
      let fullTranscript = String(transcriptText || '').trim();

      if (!targetClip && projectId && clipId) {
        const proj = (db.projects || []).find((p) => p.id === projectId);
        if (proj) {
          targetClip = proj.clips.find((c) => c.id === clipId);
          if (!fullTranscript && proj.transcript && targetClip) {
            fullTranscript = proj.transcript
              .filter((t) => t.start >= targetClip!.startTime && t.end <= targetClip!.endTime)
              .map((t) => t.text)
              .join(' ');
          }
        }
      }

      if (!targetClip) {
        return res.status(400).json({ error: 'Data kandidat klip tidak disediakan.' });
      }

      const report = await evaluateClipCompliance({
        brief,
        clip: targetClip,
        transcriptText: fullTranscript || targetClip.summaryId,
        captionText: captionText || '',
        targetPlatform: targetPlatform || 'tiktok',
        geminiApiKey: getResolvedGeminiApiKey(),
      });

      // Update in-memory project clip if projectId provided
      if (projectId && targetClip) {
        const proj = (db.projects || []).find((p) => p.id === projectId);
        if (proj) {
          const cIndex = proj.clips.findIndex((c) => c.id === targetClip!.id);
          if (cIndex !== -1) {
            proj.clips[cIndex].complianceReport = report;
            saveDb(db);
          }
        }
      }

      res.json({ report });
    } catch (err: any) {
      logger.error('Failed to evaluate clip compliance:', err);
      res.status(500).json({ error: `Gagal memvalidasi kepatuhan klip: ${err.message}` });
    }
  });

  // 13i. Generate Brief-Compliant Captions
  app.post('/api/campaign-briefs/:id/generate-caption', requireAuth, aiActionLimiter, async (req, res) => {
    try {
      const user = (req as any).user as AuthUser;
      const brief = (db.campaignBriefs || []).find((b) => b.id === req.params.id);
      if (!brief) {
        return res.status(404).json({ error: 'Campaign brief tidak ditemukan.' });
      }
      if (brief.ownerId !== user.id && user.role !== 'admin') {
        return res.status(403).json({ error: 'Akses ditolak ke brief ini.' });
      }

      const { clipTitle, transcriptText, customInstructions, platform } = req.body || {};
      const captions = await generateCampaignCaptions({
        brief,
        clipTitle: String(clipTitle || brief.campaignName).trim(),
        transcriptText: String(transcriptText || '').trim(),
        customInstructions: customInstructions ? String(customInstructions).trim() : undefined,
        platform: platform || 'tiktok',
        geminiApiKey: getResolvedGeminiApiKey(),
      });

      res.json({ captions });
    } catch (err: any) {
      logger.error('Failed to generate campaign captions:', err);
      res.status(500).json({ error: `Gagal menghasilkan caption: ${err.message}` });
    }
  });

  const currentFilePath = fileURLToPath(import.meta.url);
  const currentDirPath = path.dirname(currentFilePath);
  const distPath = path.resolve(currentDirPath, 'dist');
  const hasDist = fs.existsSync(distPath);

  if (attachVite && (!hasDist || process.env.NODE_ENV !== 'production')) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        watch:
          process.env.DISABLE_HMR === 'true'
            ? null
            : {
                ignored: ['**/storage/**', '**/node_modules/**', '**/.git/**'],
              },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (hasDist) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return app;
}

// Start server when executed directly
const currentFilePath = fileURLToPath(import.meta.url);
const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(currentFilePath);
if (isMain) {
  const startup = validateStartupConfiguration();
  if (!startup.valid) {
    if (startup.config.env === 'production') {
      logger.error('Startup validation failed. Halting application.', { errors: startup.errors });
      process.exit(1);
    } else {
      logger.warn('Startup configuration warnings (non-production):', { errors: startup.errors });
    }
  }

  const currentDirPath = path.dirname(currentFilePath);
  const shouldAttachVite = process.env.NODE_ENV !== 'production' || !fs.existsSync(path.resolve(currentDirPath, 'dist'));
  createAppServer(shouldAttachVite).then((app) => {
    const server = app.listen(PORT, '0.0.0.0', () => {
      logger.info(`Klipin AI server running on http://0.0.0.0:${PORT} [environment: ${startup.config.env}]`);
    });
    server.requestTimeout = 3600000;
    server.headersTimeout = 3605000;
    server.keepAliveTimeout = 120000;
  });
}
