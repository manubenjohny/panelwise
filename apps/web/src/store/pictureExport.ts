/**
 * Pictures of a graph or figure (PNG, TIFF, JPEG) at a resolution the user chooses: the format
 * names ("png300", "jpeg450"…), the size in pixels a resolution gives, and the resolution and
 * JPEG quality last used, which every export control shares and the app remembers.
 */
import { useSyncExternalStore } from 'react';
import { DEFAULT_JPEG_QUALITY, MAX_EXPORT_RENDER_PIXELS, MAX_JPEG_SIDE } from '@sigcurve/stat-data';

export type PictureType = 'png' | 'tiff' | 'jpeg';
/** A picture type and its resolution in dots per inch, e.g. "png300", "tiff1200", "jpeg450". */
export type PictureExportFormat = `${PictureType}${number}`;

export const PICTURE_TYPES: readonly PictureType[] = ['png', 'tiff', 'jpeg'];
export const PICTURE_TYPE_LABEL: Record<PictureType, string> = { png: 'PNG', tiff: 'TIFF', jpeg: 'JPEG' };
export const PICTURE_TYPE_HINT: Record<PictureType, string> = {
  png: 'Exact (lossless). Good for slides, posters and the web',
  tiff: 'Exact (lossless, LZW). What most journals ask for',
  jpeg: 'Slightly lossy: text and lines pick up faint ripples. Smaller than PNG for photographs; for graphs, lower the quality to get a small file',
};
export const PICTURE_FILE_EXT: Record<PictureType, string> = { png: 'png', tiff: 'tif', jpeg: 'jpg' };
export const PICTURE_MIME: Record<PictureType, string> = { png: 'image/png', tiff: 'image/tiff', jpeg: 'image/jpeg' };

/** Resolutions offered with one click; any whole number between the limits can be typed. */
export const PICTURE_DPI_CHOICES: readonly number[] = [150, 300, 600, 1200];
export const MIN_PICTURE_DPI = 36;
export const MAX_PICTURE_DPI = 1200;
export const DEFAULT_PICTURE_DPI = 300;

export function clampPictureDpi(dpi: number): number {
  if (!Number.isFinite(dpi)) return DEFAULT_PICTURE_DPI;
  return Math.max(MIN_PICTURE_DPI, Math.min(MAX_PICTURE_DPI, Math.round(dpi)));
}

export function clampJpegQuality(quality: number): number {
  if (!Number.isFinite(quality)) return DEFAULT_JPEG_QUALITY;
  return Math.max(1, Math.min(100, Math.round(quality)));
}

export function pictureFormat(type: PictureType, dpi: number): PictureExportFormat {
  return `${type}${clampPictureDpi(dpi)}`;
}

/** The picture type and resolution a format name stands for; null for SVG, PDF, EPS. */
export function pictureFormatParts(format: string): { type: PictureType; dpi: number } | null {
  const m = /^(png|tiff|jpeg)(\d{1,5})$/.exec(format);
  if (!m) return null;
  return { type: m[1] as PictureType, dpi: clampPictureDpi(Number(m[2])) };
}

/** "PNG (300 dpi)" */
export function pictureFormatLabel(type: PictureType, dpi: number): string {
  return `${PICTURE_TYPE_LABEL[type]} (${clampPictureDpi(dpi)} dpi)`;
}

/** Pixels a page of this size takes at a resolution (the export's own rounding). */
export function pictureSizePx(widthMm: number, heightMm: number, dpi: number): { width: number; height: number } {
  const d = clampPictureDpi(dpi);
  return {
    width: Math.max(16, Math.round((widthMm / 25.4) * d)),
    height: Math.max(16, Math.round((heightMm / 25.4) * d)),
  };
}

/** Why a picture of this size cannot be made at this resolution, or null when it can. */
export function pictureExportProblem(widthMm: number, heightMm: number, dpi: number, type?: PictureType): string | null {
  const { width, height } = pictureSizePx(widthMm, heightMm, dpi);
  if (width * height > MAX_EXPORT_RENDER_PIXELS) return 'Too large to make at this resolution: choose a lower one, or export a PDF';
  if (type === 'jpeg' && Math.max(width, height) > MAX_JPEG_SIDE) return 'Too large for a JPEG at this resolution: choose a lower one, or TIFF';
  return null;
}

/**
 * Drawn at twice the resolution and averaged down, so text and lines come out smooth, below
 * 600 dpi (where the pixels are already fine enough) and while the doubled picture fits in memory.
 */
export function pictureSupersample(widthMm: number, heightMm: number, dpi: number): 1 | 2 {
  const { width, height } = pictureSizePx(widthMm, heightMm, dpi);
  return clampPictureDpi(dpi) < 600 && width * height * 4 <= MAX_EXPORT_RENDER_PIXELS ? 2 : 1;
}

// ---------------------------------------------------------------------------
// The resolution and JPEG quality last used
// ---------------------------------------------------------------------------

export interface PictureExportPrefs {
  dpi: number;
  jpegQuality: number;
}

const STORAGE_KEY = 'panelwise:picture-export:v1';
const DEFAULT_PREFS: PictureExportPrefs = { dpi: DEFAULT_PICTURE_DPI, jpegQuality: DEFAULT_JPEG_QUALITY };

function readStored(): PictureExportPrefs {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const v = JSON.parse(raw) as Partial<PictureExportPrefs>;
    return {
      dpi: clampPictureDpi(typeof v.dpi === 'number' ? v.dpi : DEFAULT_PICTURE_DPI),
      jpegQuality: clampJpegQuality(typeof v.jpegQuality === 'number' ? v.jpegQuality : DEFAULT_JPEG_QUALITY),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

let prefs: PictureExportPrefs | null = null;
const listeners = new Set<() => void>();

export function pictureExportPrefs(): PictureExportPrefs {
  prefs ??= readStored();
  return prefs;
}

export function setPictureExportPrefs(change: Partial<PictureExportPrefs>): void {
  const now = pictureExportPrefs();
  const next: PictureExportPrefs = {
    dpi: clampPictureDpi(change.dpi ?? now.dpi),
    jpegQuality: clampJpegQuality(change.jpegQuality ?? now.jpegQuality),
  };
  if (next.dpi === now.dpi && next.jpegQuality === now.jpegQuality) return;
  prefs = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Not remembered, but still used until the app closes.
  }
  for (const l of listeners) l();
}

export function usePictureExportPrefs(): PictureExportPrefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    pictureExportPrefs,
    pictureExportPrefs,
  );
}

/** For tests: forget what was chosen. */
export function resetPictureExportPrefs(): void {
  prefs = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing stored
  }
  for (const l of listeners) l();
}
