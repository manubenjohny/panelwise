import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_EXPORT_RENDER_PIXELS } from '@sigcurve/stat-data';
import { sceneExportLabel } from '../src/store/importers';
import {
  clampJpegQuality,
  clampPictureDpi,
  pictureExportPrefs,
  pictureExportProblem,
  pictureFormat,
  pictureFormatLabel,
  pictureFormatParts,
  pictureSizePx,
  pictureSupersample,
  resetPictureExportPrefs,
  setPictureExportPrefs,
} from '../src/store/pictureExport';

describe('pictures at a chosen resolution', () => {
  const stored = new Map<string, string>();
  beforeEach(() => {
    stored.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => void stored.set(k, v),
      removeItem: (k: string) => void stored.delete(k),
    });
    resetPictureExportPrefs();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('names a picture by its type and resolution, and reads the name back', () => {
    expect(pictureFormat('png', 300)).toBe('png300');
    expect(pictureFormat('jpeg', 449.6)).toBe('jpeg450');
    expect(pictureFormat('tiff', 99999)).toBe('tiff1200');
    expect(pictureFormatParts('png300')).toEqual({ type: 'png', dpi: 300 });
    expect(pictureFormatParts('tiff1200')).toEqual({ type: 'tiff', dpi: 1200 });
    expect(pictureFormatParts('jpeg72')).toEqual({ type: 'jpeg', dpi: 72 });
    expect(pictureFormatParts('jpeg5')).toEqual({ type: 'jpeg', dpi: 36 });
    for (const other of ['svg', 'pdf', 'eps', 'png', 'gif300', 'png-300', 'png300dpi']) expect(pictureFormatParts(other)).toBeNull();
  });

  it('labels every format', () => {
    expect(pictureFormatLabel('jpeg', 450)).toBe('JPEG (450 dpi)');
    expect(sceneExportLabel('svg')).toBe('SVG');
    expect(sceneExportLabel('pdf')).toBe('PDF');
    expect(sceneExportLabel('eps')).toBe('EPS');
    expect(sceneExportLabel('png300')).toBe('PNG (300 dpi)');
    expect(sceneExportLabel('tiff1200')).toBe('TIFF (1200 dpi)');
    expect(sceneExportLabel('jpeg150')).toBe('JPEG (150 dpi)');
  });

  it('keeps a resolution and a quality within what can be made', () => {
    expect(clampPictureDpi(10)).toBe(36);
    expect(clampPictureDpi(300.4)).toBe(300);
    expect(clampPictureDpi(5000)).toBe(1200);
    expect(clampPictureDpi(Number.NaN)).toBe(300);
    expect(clampJpegQuality(0)).toBe(1);
    expect(clampJpegQuality(101)).toBe(100);
    expect(clampJpegQuality(Number.NaN)).toBe(95);
  });

  it('gives the size in pixels the export itself makes', () => {
    expect(pictureSizePx(174, 223.3, 300)).toEqual({ width: 2055, height: 2637 });
    expect(pictureSizePx(89, 65, 450)).toEqual({ width: 1577, height: 1152 });
    expect(pictureSizePx(25.4, 25.4, 72)).toEqual({ width: 72, height: 72 });
  });

  it('draws at twice the size below 600 dpi, while that fits', () => {
    expect(pictureSupersample(174, 223.3, 150)).toBe(2);
    expect(pictureSupersample(174, 223.3, 300)).toBe(2);
    expect(pictureSupersample(174, 223.3, 450)).toBe(2);
    expect(pictureSupersample(174, 223.3, 600)).toBe(1);
    expect(pictureSupersample(174, 223.3, 1200)).toBe(1);
    // A poster: 300 dpi fits only once.
    const poster = pictureSizePx(700, 900, 300);
    expect(poster.width * poster.height * 4).toBeGreaterThan(MAX_EXPORT_RENDER_PIXELS);
    expect(pictureSupersample(700, 900, 300)).toBe(1);
  });

  it('says when a picture is too large to make', () => {
    expect(pictureExportProblem(174, 223.3, 1200)).toBeNull();
    expect(pictureExportProblem(700, 900, 300)).toBeNull();
    expect(pictureExportProblem(700, 900, 600)).toMatch(/lower/);
    // Long and thin: fits in memory, but too long for a JPEG.
    expect(pictureExportProblem(1500, 20, 1200, 'tiff')).toBeNull();
    expect(pictureExportProblem(1500, 20, 1200, 'jpeg')).toMatch(/JPEG/);
  });

  it('remembers the resolution and quality last chosen', () => {
    expect(pictureExportPrefs()).toEqual({ dpi: 300, jpegQuality: 95 });
    setPictureExportPrefs({ dpi: 450 });
    setPictureExportPrefs({ jpegQuality: 80 });
    expect(pictureExportPrefs()).toEqual({ dpi: 450, jpegQuality: 80 });
    expect(JSON.parse(stored.get('panelwise:picture-export:v1')!)).toEqual({ dpi: 450, jpegQuality: 80 });
    // A new session starts from what was stored.
    resetPictureExportPrefs();
    stored.set('panelwise:picture-export:v1', JSON.stringify({ dpi: 600, jpegQuality: 70 }));
    expect(pictureExportPrefs()).toEqual({ dpi: 600, jpegQuality: 70 });
    setPictureExportPrefs({ dpi: 99999, jpegQuality: -3 });
    expect(pictureExportPrefs()).toEqual({ dpi: 1200, jpegQuality: 1 });
  });
});
