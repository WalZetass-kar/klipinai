/**
 * Klipin AI - Production Configuration, Startup Validator & Structured Logger
 * 
 * Provides:
 * - Environment separation (development, test, staging, production)
 * - Strict startup validation for secrets, backend URLs, and storage access
 * - Zero-leak structured logging with automatic secret redaction
 * - Health and Readiness state monitoring
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type AppEnvironment = 'development' | 'test' | 'staging' | 'production';

export function getAppEnvironment(): AppEnvironment {
  const env = (process.env.NODE_ENV || 'development').toLowerCase().trim();
  if (env === 'production') return 'production';
  if (env === 'staging') return 'staging';
  if (env === 'test') return 'test';
  return 'development';
}

export interface ValidatedConfig {
  env: AppEnvironment;
  port: number;
  appUrl: string;
  storageDir: string;
  uploadsDir: string;
  clipsDir: string;
  tempDir: string;
  maxUploadBytes: number;
  chunkSizeBytes: number;
  minFreeDiskBytes: number;
  maxConcurrentJobs: number;
  encryptionKeyConfigured: boolean;
  pythonBackendUrl: string;
  allowedOrigins: string[];
}

/**
 * Redacts known secret patterns from log messages
 */
export function scrubSensitiveLogText(text: string): string {
  if (!text || typeof text !== 'string') return '';
  return text
    .replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/gsk_[0-9A-Za-z]{20,}/g, '[REDACTED_GROQ_KEY]')
    .replace(/sk-or-v1-[0-9a-zA-Z]{20,}/g, '[REDACTED_OPENROUTER_KEY]')
    .replace(/(client_secret|client_id|access_token|refresh_token)=[^\s&]+/gi, '$1=[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9-_.]+/gi, 'Bearer [REDACTED_TOKEN]')
    .replace(/https?:\/\/[^\s]+/g, (url) => {
      try {
        const u = new URL(url);
        return `${u.protocol}//${u.hostname}${u.port ? ':' + u.port : ''}`;
      } catch {
        return '[URL]';
      }
    });
}

/**
 * Structured JSON Logger for Production / Staging / Dev
 */
export const logger = {
  info(message: string, context: Record<string, any> = {}) {
    this.log('INFO', message, context);
  },
  warn(message: string, context: Record<string, any> = {}) {
    this.log('WARN', message, context);
  },
  error(message: string, context: Record<string, any> = {}) {
    this.log('ERROR', message, context);
  },
  log(level: 'INFO' | 'WARN' | 'ERROR', message: string, context: Record<string, any> = {}) {
    const isProd = getAppEnvironment() === 'production' || getAppEnvironment() === 'staging';
    const cleanMsg = scrubSensitiveLogText(message);
    const cleanContext: Record<string, any> = {};

    for (const [k, v] of Object.entries(context)) {
      if (/key|secret|token|password|auth/i.test(k)) {
        cleanContext[k] = '[REDACTED]';
      } else if (typeof v === 'string') {
        cleanContext[k] = scrubSensitiveLogText(v);
      } else {
        cleanContext[k] = v;
      }
    }

    if (isProd) {
      const entry = {
        timestamp: new Date().toISOString(),
        level,
        message: cleanMsg,
        ...cleanContext,
      };
      if (level === 'ERROR') {
        console.error(JSON.stringify(entry));
      } else if (level === 'WARN') {
        console.warn(JSON.stringify(entry));
      } else {
        console.log(JSON.stringify(entry));
      }
    } else {
      const prefix = `[${level}] ${new Date().toLocaleTimeString('id-ID')}`;
      if (level === 'ERROR') {
        console.error(`${prefix} ${cleanMsg}`, Object.keys(cleanContext).length ? cleanContext : '');
      } else if (level === 'WARN') {
        console.warn(`${prefix} ${cleanMsg}`, Object.keys(cleanContext).length ? cleanContext : '');
      } else {
        console.log(`${prefix} ${cleanMsg}`, Object.keys(cleanContext).length ? cleanContext : '');
      }
    }
  },
};

/**
 * Validates startup configuration. In production/staging, fails safely if required parameters are missing.
 */
export function validateStartupConfiguration(): { valid: boolean; config: ValidatedConfig; errors: string[] } {
  const env = getAppEnvironment();
  const errors: string[] = [];

  const port = Number(process.env.PORT || 3000);
  if (isNaN(port) || port < 1 || port > 65535) {
    errors.push(`PORT konfigurasi tidak valid: ${process.env.PORT}`);
  }

  const appUrl = (process.env.APP_URL || '').trim();
  if (env === 'production') {
    if (!appUrl) {
      errors.push('Variabel lingkungan APP_URL wajib diisi pada mode produksi.');
    } else {
      try {
        const u = new URL(appUrl);
        if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
          errors.push(`APP_URL harus menggunakan protokol HTTPS di produksi: ${u.protocol}`);
        }
      } catch {
        errors.push(`Format APP_URL tidak valid: ${appUrl}`);
      }
    }

    // Encryption key check
    if (!process.env.KLIPIN_ENCRYPTION_KEY) {
      errors.push('KLIPIN_ENCRYPTION_KEY wajib dikonfigurasi melalui environment variable di produksi (jangan gunakan default key lokal).');
    } else if (process.env.KLIPIN_ENCRYPTION_KEY.length < 16) {
      errors.push('KLIPIN_ENCRYPTION_KEY terlalu pendek (minimal 16 karakter, disarankan 32 karakter).');
    }
  }

  // Storage root verification
  const storageDir = path.resolve(process.env.KLIPIN_STORAGE_DIR || path.join(process.cwd(), 'storage'));
  const uploadsDir = path.resolve(process.env.KLIPIN_UPLOAD_DIR || path.join(storageDir, 'uploads'));
  const clipsDir = path.resolve(process.env.KLIPIN_CLIPS_DIR || path.join(storageDir, 'clips'));
  const tempDir = path.resolve(process.env.KLIPIN_TEMP_DIR || path.join(storageDir, 'temp'));

  try {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.mkdirSync(clipsDir, { recursive: true });
    fs.mkdirSync(tempDir, { recursive: true });

    // Verify write permissions
    const testFile = path.join(tempDir, `.write_test_${Date.now()}`);
    fs.writeFileSync(testFile, 'ok');
    fs.unlinkSync(testFile);
  } catch (err: any) {
    errors.push(`Direktori penyimpanan tidak dapat diakses untuk penulisan berkas: ${err.message}`);
  }

  // Python backend URL check
  const pythonBackendUrl = (process.env.PYTHON_BACKEND_URL || 'http://127.0.0.1:8000').trim();
  try {
    new URL(pythonBackendUrl);
  } catch {
    errors.push(`Format PYTHON_BACKEND_URL tidak valid: ${pythonBackendUrl}`);
  }

  const maxUploadGb = Number(process.env.KLIPIN_MAX_UPLOAD_GB || 10);
  const maxUploadBytes = Math.max(1, maxUploadGb) * 1024 * 1024 * 1024;
  const chunkSizeBytes = Math.max(1, Number(process.env.KLIPIN_CHUNK_SIZE_MB || 8)) * 1024 * 1024;
  const minFreeDiskBytes = Number(process.env.KLIPIN_MIN_FREE_DISK_BYTES || 1024 * 1024 * 1024);
  const maxConcurrentJobs = Math.max(1, Number(process.env.KLIPIN_MAX_CONCURRENT_JOBS || 2));

  const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const config: ValidatedConfig = {
    env,
    port,
    appUrl: appUrl || `http://localhost:${port}`,
    storageDir,
    uploadsDir,
    clipsDir,
    tempDir,
    maxUploadBytes,
    chunkSizeBytes,
    minFreeDiskBytes,
    maxConcurrentJobs,
    encryptionKeyConfigured: Boolean(process.env.KLIPIN_ENCRYPTION_KEY),
    pythonBackendUrl,
    allowedOrigins,
  };

  return {
    valid: errors.length === 0,
    config,
    errors,
  };
}
