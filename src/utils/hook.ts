/**
 * Shared hook-overlay resolution used by BOTH the live preview and the FFmpeg render path,
 * so the hook a user selects is exactly the hook that ends up in the MP4.
 *
 * Source of truth: clip.hookConfig (falls back to project.hookConfig). The auto-generated
 * clip.hook3Lines / clip.hookDefault are only used to fill lines the user never set.
 */

import type { AiHookOption, ClipCandidate, Hook3Lines, HookConfig, HookStyleType } from '../types';

export const HOOK_STYLES: readonly HookStyleType[] = ['capcut_pill', 'capcut_box', '3-baris', 'default'];
export const HOOK_TEXT_MAX_CHARS = 120;

export interface ResolvedHookOverlay {
  enabled: boolean;
  style: HookStyleType;
  line1: string;
  line2: string;
  line3: string;
  defaultText: string;
  scale: number;
  primaryColorHex: string;
  positionOffsetY: number;
  selectedHookId?: string;
  selectedHook?: AiHookOption;
}

export function resolveHookOverlay(
  hookConfig: HookConfig | undefined,
  fallback: {
    hook3Lines?: Hook3Lines;
    hookDefault?: string;
    title?: string;
    hookCandidates?: AiHookOption[];
  }
): ResolvedHookOverlay {
  const cfg = hookConfig;
  const ct = cfg?.customText || {};
  const title = (fallback.title || '').trim();

  // Find candidate by selectedHookId if available
  const matchedCandidate =
    cfg?.selectedHookId && Array.isArray(fallback.hookCandidates)
      ? fallback.hookCandidates.find((h) => h.id === cfg.selectedHookId)
      : undefined;

  const pick = (
    custom: string | undefined,
    candidateVal: string | undefined,
    auto: string | undefined,
    last = ''
  ): string => {
    if (typeof custom === 'string' && custom.trim()) return custom.trim();
    if (typeof candidateVal === 'string' && candidateVal.trim()) return candidateVal.trim();
    if (typeof auto === 'string' && auto.trim()) return auto.trim();
    return last;
  };

  const line1 = pick(ct.line1, matchedCandidate?.line1, fallback.hook3Lines?.line1);
  const line2 = pick(ct.line2, matchedCandidate?.line2, fallback.hook3Lines?.line2, title) || title;
  const line3 = pick(ct.line3, matchedCandidate?.line3, fallback.hook3Lines?.line3);
  const defaultText = pick(ct.default, matchedCandidate?.default, fallback.hookDefault, title) || title;

  return {
    enabled: Boolean(cfg) && cfg!.enabled !== false,
    style: cfg && HOOK_STYLES.includes(cfg.style) ? cfg.style : 'capcut_pill',
    line1,
    line2,
    line3,
    defaultText,
    scale: Math.max(0.5, Math.min(2.5, Number(cfg?.scale) || 1)),
    primaryColorHex: /^#[0-9a-fA-F]{6}$/.test(cfg?.primaryColorHex || '') ? cfg!.primaryColorHex : '#A3E635',
    positionOffsetY: Math.max(0, Math.min(1, Number.isFinite(Number(cfg?.positionOffsetY)) ? Number(cfg!.positionOffsetY) : 0.32)),
    selectedHookId: cfg?.selectedHookId,
    selectedHook: matchedCandidate,
  };
}

export function resolveClipHookOverlay(
  clip: Pick<ClipCandidate, 'hookConfig' | 'hook3Lines' | 'hookDefault' | 'titleId' | 'hookCandidates'>,
  projectHookConfig?: HookConfig
): ResolvedHookOverlay {
  return resolveHookOverlay(clip.hookConfig || projectHookConfig, {
    hook3Lines: clip.hook3Lines,
    hookDefault: clip.hookDefault,
    title: clip.titleId,
    hookCandidates: clip.hookCandidates,
  });
}

/**
 * Validates an untrusted hookConfig payload. Returns a normalized config or an error;
 * never silently replaces the user's text with defaults.
 */
export function validateHookConfigInput(
  input: unknown
): { ok: true; value: HookConfig } | { ok: false; error: string } {
  let raw: any = input;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'hookConfig bukan JSON yang valid.' };
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'hookConfig harus berupa objek.' };
  }
  const style = raw.style ?? 'capcut_pill';
  if (!HOOK_STYLES.includes(style)) {
    return { ok: false, error: `Gaya hook "${String(style)}" tidak didukung.` };
  }
  const scale = raw.scale === undefined ? 1 : Number(raw.scale);
  if (!Number.isFinite(scale) || scale < 0.5 || scale > 2.5) {
    return { ok: false, error: 'Skala hook harus di antara 0.5 dan 2.5.' };
  }
  const posY = raw.positionOffsetY === undefined ? 0.32 : Number(raw.positionOffsetY);
  if (!Number.isFinite(posY) || posY < 0 || posY > 1) {
    return { ok: false, error: 'Posisi vertikal hook harus di antara 0 dan 1.' };
  }
  const color = raw.primaryColorHex ?? '#A3E635';
  if (typeof color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(color)) {
    return { ok: false, error: 'Warna hook harus berformat #RRGGBB.' };
  }
  let customText: HookConfig['customText'];
  if (raw.customText !== undefined && raw.customText !== null) {
    if (typeof raw.customText !== 'object') {
      return { ok: false, error: 'customText hook harus berupa objek.' };
    }
    customText = {};
    for (const key of ['line1', 'line2', 'line3', 'default'] as const) {
      const v = raw.customText[key];
      if (v === undefined || v === null) continue;
      if (typeof v !== 'string') return { ok: false, error: `Teks hook ${key} harus berupa teks.` };
      if (v.length > HOOK_TEXT_MAX_CHARS) {
        return { ok: false, error: `Teks hook ${key} melebihi ${HOOK_TEXT_MAX_CHARS} karakter.` };
      }
      customText[key] = v;
    }
  }
  const selectedHookId =
    typeof raw.selectedHookId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.selectedHookId)
      ? raw.selectedHookId
      : undefined;
  return {
    ok: true,
    value: {
      enabled: raw.enabled !== false && raw.enabled !== 'false',
      style,
      scale,
      primaryColorHex: color,
      positionOffsetY: posY,
      ...(customText ? { customText } : {}),
      ...(selectedHookId ? { selectedHookId } : {}),
    },
  };
}
