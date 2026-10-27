/**
 * Klipin AI - Server-Side Authentication, RBAC Authorization & Security Vault
 * Implements:
 * - HMAC-SHA256 Signed Session Tokens (JWT compatible)
 * - PBKDF2 Password Hashing with Salt
 * - Role-Based Access Control (Admin vs User)
 * - Cryptographically Signed Short-Lived Media Tokens (GCS/S3 Presigned style)
 * - OAuth 2.0 PKCE & State Transaction Verification (anti-CSRF & replay protection)
 * - Strict HTML Escaping for OAuth Callback PostMessage
 */

import crypto from 'node:crypto';
import path from 'node:path';
import { Request, Response, NextFunction } from 'express';
import { getMasterKey } from './socialProviders.ts';

export interface AuthUser {
  id: string;
  username: string;
  role: 'admin' | 'user';
}

export interface UserRecord extends AuthUser {
  passwordHash?: string;
  salt?: string;
  createdAt: string;
}

// Derive distinct signing keys from Master Key using HKDF/HMAC
const MASTER_KEY = getMasterKey();
const TOKEN_SIGNING_SECRET = crypto
  .createHmac('sha256', MASTER_KEY)
  .update('klipin_auth_token_signing_key_v1')
  .digest();
const MEDIA_SIGNING_SECRET = crypto
  .createHmac('sha256', MASTER_KEY)
  .update('klipin_media_signing_key_v1')
  .digest();

// ============================================================================
// 1. PASSWORD HASHING (PBKDF2)
// ============================================================================

export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
  return { hash, salt };
}

export function verifyPassword(password: string, hash: string, salt: string): boolean {
  if (!password || !hash || !salt) return false;
  try {
    const computed = crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
    return crypto.timingSafeEqual(Buffer.from(computed, 'hex'), Buffer.from(hash, 'hex'));
  } catch {
    return false;
  }
}

// ============================================================================
// 2. SESSION TOKENS (HMAC-SHA256 Signed)
// ============================================================================

export function generateSessionToken(user: AuthUser, expiresInSec = 86400 * 7): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      uid: user.id,
      u: user.username,
      role: user.role,
      exp: Math.floor(Date.now() / 1000) + expiresInSec,
    })
  ).toString('base64url');
  const signature = crypto
    .createHmac('sha256', TOKEN_SIGNING_SECRET)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${signature}`;
}

export function verifySessionToken(token: string): AuthUser | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, signature] = parts;
  try {
    const expectedSig = crypto
      .createHmac('sha256', TOKEN_SIGNING_SECRET)
      .update(`${header}.${payload}`)
      .digest('base64url');
    if (
      signature.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))
    ) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      id: decoded.uid,
      username: decoded.u,
      role: decoded.role || 'user',
    };
  } catch {
    return null;
  }
}

// ============================================================================
// 3. SIGNED MEDIA TOKENS (For secure video streaming & downloads)
// ============================================================================

export function generateSignedMediaToken(
  filename: string,
  userId: string,
  type: 'upload' | 'clip',
  expiresInSec = 86400 // 24 hours
): string {
  const clean = path.basename(filename);
  const payload = Buffer.from(
    JSON.stringify({
      f: clean,
      t: type,
      u: userId,
      exp: Math.floor(Date.now() / 1000) + expiresInSec,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', MEDIA_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySignedMediaToken(
  filename: string,
  token: string,
  expectedType: 'upload' | 'clip'
): { valid: boolean; userId?: string } {
  if (!token || typeof token !== 'string' || !token.includes('.')) return { valid: false };
  const [payload, sig] = token.split('.');
  try {
    const expectedSig = crypto
      .createHmac('sha256', MEDIA_SIGNING_SECRET)
      .update(payload)
      .digest('base64url');
    if (
      sig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
    ) {
      return { valid: false };
    }
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.exp && data.exp < Math.floor(Date.now() / 1000)) return { valid: false };
    if (data.t !== expectedType) return { valid: false };
    if (data.f !== path.basename(filename)) return { valid: false };
    return { valid: true, userId: data.u };
  } catch {
    return { valid: false };
  }
}

// ============================================================================
// 4. OAUTH PKCE & STATE TRANSACTION STORE (HMAC SIGNED & ONE-TIME USE)
// ============================================================================

export interface OAuthTransaction {
  userId: string;
  platform: string;
  codeVerifier: string;
  origin?: string;
  createdAt: number;
}

const oauthTxMap = new Map<string, OAuthTransaction>();

const OAUTH_SIGNING_SECRET = crypto
  .createHmac('sha256', MASTER_KEY)
  .update('klipin_oauth_state_signing_key_v1')
  .digest();

// Clean up stale transactions every 5 minutes (TTL: 10 minutes)
setInterval(() => {
  const now = Date.now();
  for (const [state, tx] of oauthTxMap.entries()) {
    if (now - tx.createdAt > 10 * 60 * 1000) {
      oauthTxMap.delete(state);
    }
  }
}, 5 * 60 * 1000).unref();

export function generateOAuthTransaction(
  userId: string,
  platform: string,
  origin?: string
): { state: string; codeVerifier: string; codeChallenge: string } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const timestamp = Date.now();
  const payload = Buffer.from(
    JSON.stringify({
      u: userId,
      p: platform,
      t: timestamp,
      n: nonce,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', OAUTH_SIGNING_SECRET)
    .update(payload)
    .digest('base64url');
  const state = `${payload}.${sig}`;

  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  oauthTxMap.set(state, {
    userId,
    platform,
    codeVerifier,
    origin,
    createdAt: timestamp,
  });

  return { state, codeVerifier, codeChallenge };
}

export function consumeOAuthTransaction(
  state: string,
  platform: string
): OAuthTransaction | null {
  if (!state || typeof state !== 'string' || !state.includes('.')) return null;
  const [payload, sig] = state.split('.');
  try {
    const expectedSig = crypto
      .createHmac('sha256', OAUTH_SIGNING_SECRET)
      .update(payload)
      .digest('base64url');
    if (
      sig.length !== expectedSig.length ||
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))
    ) {
      return null;
    }
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (data.p !== platform) return null;
    if (Date.now() - data.t > 10 * 60 * 1000) return null;

    const tx = oauthTxMap.get(state);
    if (!tx) return null; // Prevent replay attacks (one-time consume)
    oauthTxMap.delete(state);

    if (tx.platform !== platform) return null;
    if (tx.userId !== data.u) return null;
    return tx;
  } catch {
    return null;
  }
}

export function escapeHtml(str: any): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function safeJsonForScript(data: any): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
