/**
 * Klipin AI - Central aspect ratio & layout configuration for the FFmpeg renderer.
 *
 * Single source of truth that maps (aspect ratio, layout, output resolution, source size)
 * to concrete output dimensions and the FFmpeg filter that produces them. The renderer,
 * the post-render validator, and the tests all derive dimensions from here so a selected
 * ratio can never silently turn into a different output size.
 */

import type { AspectRatio, CropMode } from '../src/types';

export type RenderAspectRatio = Exclude<AspectRatio, 'original'>;
export type OutputResolution = '720p' | '1080p';
export type RenderLayout =
  | 'blur_background'
  | 'center_crop'
  | 'fit_bars'
  | 'smart_speaker_track'
  | 'split_screen'
  | 'original';

export const SUPPORTED_ASPECT_RATIOS: readonly AspectRatio[] = ['9:16', '1:1', '16:9', '4:5', 'original'];
export const SUPPORTED_CROP_MODES: readonly CropMode[] = [
  'blur_background',
  'center_crop',
  'fit_bars',
  'auto_speaker',
  'smart_speaker_track',
  'split_screen',
  'none',
];

const RATIO_UNITS: Record<RenderAspectRatio, [number, number]> = {
  '9:16': [9, 16],
  '1:1': [1, 1],
  '16:9': [16, 9],
  '4:5': [4, 5],
};

export function isSupportedAspectRatio(value: unknown): value is AspectRatio {
  return typeof value === 'string' && (SUPPORTED_ASPECT_RATIOS as readonly string[]).includes(value);
}

export function isSupportedCropMode(value: unknown): value is CropMode {
  return typeof value === 'string' && (SUPPORTED_CROP_MODES as readonly string[]).includes(value);
}

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}

export function getOutputDimensions(
  ratio: RenderAspectRatio,
  resolution: OutputResolution = '720p'
): { width: number; height: number } {
  const shortSide = resolution === '1080p' ? 1080 : 720;
  const [w, h] = RATIO_UNITS[ratio];
  if (w <= h) return { width: shortSide, height: even((shortSide * h) / w) };
  return { width: even((shortSide * w) / h), height: shortSide };
}

/** Maps legacy/alias crop modes onto the layouts the renderer actually implements. */
export function normalizeLayout(cropMode?: string): Exclude<RenderLayout, 'original'> {
  switch (cropMode) {
    case 'center_crop':
      return 'center_crop';
    case 'fit_bars':
    case 'none':
      return 'fit_bars';
    case 'auto_speaker':
    case 'smart_speaker_track':
      return 'smart_speaker_track';
    case 'split_screen':
      return 'split_screen';
    default:
      return 'blur_background';
  }
}

export interface ResolveLayoutParams {
  aspectRatio: AspectRatio;
  cropMode?: string;
  preserveOriginalFormat?: boolean;
  sourceWidth: number;
  sourceHeight: number;
  resolution?: OutputResolution;
  /** Normalized (0..1) horizontal center of the main subject, used by crop-based layouts. */
  subjectCenterX?: number;
}

export type ResolvedLayout =
  | {
      ok: true;
      aspectRatio: AspectRatio;
      layout: RenderLayout;
      width: number;
      height: number;
      /** filter_complex fragment that consumes [0:v] and produces [vbase]. */
      videoFilter: string;
    }
  | { ok: false; error: string };

/**
 * Resolves the exact output size and FFmpeg video filter for a ratio + layout combination.
 * Unsupported combinations return an explicit error instead of falling back to another layout.
 */
export function resolveRenderLayout(params: ResolveLayoutParams): ResolvedLayout {
  const { aspectRatio, cropMode, preserveOriginalFormat, resolution = '720p' } = params;
  const srcW = Number(params.sourceWidth) || 0;
  const srcH = Number(params.sourceHeight) || 0;

  if (!isSupportedAspectRatio(aspectRatio)) {
    return { ok: false, error: `Rasio aspek "${String(aspectRatio)}" tidak didukung.` };
  }
  if (cropMode !== undefined && cropMode !== null && cropMode !== '' && !isSupportedCropMode(cropMode)) {
    return { ok: false, error: `Layout "${String(cropMode)}" tidak didukung.` };
  }

  if (preserveOriginalFormat === true || aspectRatio === 'original') {
    if (srcW <= 0 || srcH <= 0) {
      return { ok: false, error: 'Dimensi video sumber tidak diketahui sehingga format asli tidak dapat dipertahankan.' };
    }
    const width = Math.max(2, Math.floor(srcW / 2) * 2);
    const height = Math.max(2, Math.floor(srcH / 2) * 2);
    return {
      ok: true,
      aspectRatio: 'original',
      layout: 'original',
      width,
      height,
      videoFilter: `[0:v]scale=${width}:${height},setsar=1[vbase]`,
    };
  }

  const { width: W, height: H } = getOutputDimensions(aspectRatio, resolution);
  const layout = normalizeLayout(cropMode);
  const cx = Math.max(0, Math.min(1, Number.isFinite(params.subjectCenterX) ? Number(params.subjectCenterX) : 0.5));

  let videoFilter: string;
  switch (layout) {
    case 'fit_bars':
      videoFilter =
        `[0:v]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,` +
        `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,setsar=1[vbase]`;
      break;
    case 'center_crop':
    case 'smart_speaker_track': {
      // Scale to cover the frame, then crop around the subject; clamped so the window never leaves the frame.
      const crop = `crop=${W}:${H}:'max(0,min(iw-${W},iw*${cx.toFixed(4)}-${W / 2}))':'(ih-${H})/2'`;
      videoFilter = `[0:v]scale=${W}:${H}:force_original_aspect_ratio=increase,${crop},setsar=1[vbase]`;
      break;
    }
    case 'split_screen': {
      if (H <= W) {
        return {
          ok: false,
          error: `Layout Split Screen hanya didukung untuk rasio vertikal (9:16 atau 4:5), bukan ${aspectRatio}.`,
        };
      }
      if (srcW > 0 && srcH > 0 && srcW <= srcH) {
        return {
          ok: false,
          error: 'Layout Split Screen membutuhkan video sumber horizontal (dua pembicara kiri-kanan).',
        };
      }
      const topH = even(H / 2);
      const botH = H - topH;
      videoFilter =
        `[0:v]split=2[ssl][ssr];` +
        `[ssl]crop=iw/2:ih:0:0,scale=${W}:${topH}:force_original_aspect_ratio=increase,crop=${W}:${topH}[sstop];` +
        `[ssr]crop=iw/2:ih:iw/2:0,scale=${W}:${botH}:force_original_aspect_ratio=increase,crop=${W}:${botH}[ssbot];` +
        `[sstop][ssbot]vstack=inputs=2,setsar=1[vbase]`;
      break;
    }
    case 'blur_background':
    default: {
      const bw = even(W / 4);
      const bh = even(H / 4);
      videoFilter =
        `[0:v]split=2[bgsrc][fgsrc];` +
        `[bgsrc]scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},boxblur=10:2,scale=${W}:${H},setsar=1[bgblur];` +
        `[fgsrc]scale=${W}:${H}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[fgfit];` +
        `[bgblur][fgfit]overlay=(W-w)/2:(H-h)/2[vbase]`;
      break;
    }
  }

  return { ok: true, aspectRatio, layout, width: W, height: H, videoFilter };
}
