import { describe, expect, it } from 'vitest';
import type { SceneDocument } from '@sigcurve/stat-core';
import { DEFAULT_JPEG_QUALITY, encodeRgbaToJpeg, MAX_JPEG_SIDE } from '../src/export/jpeg-encode.js';
import { exportSceneToJpeg, exportSceneToPng } from '../src/export/raster.js';
import { decodeImage, readImageInfo, sniffImageType } from '../src/image/index.js';

/** A made-up picture with flat areas, a smooth ramp, thin dark lines and saturated colours. */
function picture(width: number, height: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      let r = 255;
      let g = 255;
      let b = 255;
      if (y < height / 3) {
        r = Math.round((255 * x) / Math.max(1, width - 1)); // a ramp
        g = 128;
        b = 255 - r;
      } else if (y < (2 * height) / 3) {
        const band = Math.floor((x * 4) / width); // four flat colours
        [r, g, b] = [
          [230, 60, 40],
          [40, 160, 70],
          [50, 90, 220],
          [250, 220, 60],
        ][band];
      } else if (x % 7 === 0 || y % 9 === 0) {
        r = g = b = 20; // thin lines on white
      }
      rgba[p] = r;
      rgba[p + 1] = g;
      rgba[p + 2] = b;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

/** Root-mean-square difference per channel, 0–255. */
function rms(a: Uint8Array, b: Uint8Array, pixels: number): number {
  let sum = 0;
  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < 3; c++) {
      const d = a[i * 4 + c] - b[i * 4 + c];
      sum += d * d;
    }
  }
  return Math.sqrt(sum / (pixels * 3));
}

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];

describe('JPEG export', () => {
  it('writes a file that reads back as the same picture', () => {
    const [w, h] = [64, 48];
    const src = picture(w, h);
    const jpeg = encodeRgbaToJpeg(w, h, src);
    expect(sniffImageType(jpeg)).toBe('jpeg');
    expect(readImageInfo(jpeg)).toMatchObject({ type: 'jpeg', width: w, height: h });
    const back = decodeImage(jpeg);
    expect([back.width, back.height]).toEqual([w, h]);
    expect(rms(src, back.rgba, w * h)).toBeLessThan(4); // quality 95: close, not exact
    for (let i = 3; i < back.rgba.length; i += 4) expect(back.rgba[i]).toBe(255);
  });

  it('handles sizes that are not whole blocks of eight, down to one pixel', () => {
    for (const [w, h] of [
      [1, 1],
      [7, 3],
      [9, 17],
      [33, 8],
      [100, 61],
    ]) {
      const src = picture(w, h);
      const back = decodeImage(encodeRgbaToJpeg(w, h, src, { quality: 100 }));
      expect([back.width, back.height]).toEqual([w, h]);
      expect(rms(src, back.rgba, w * h)).toBeLessThan(3);
    }
  });

  it('keeps flat colours and pure black and white at their values', () => {
    const colours = [
      [0, 0, 0],
      [255, 255, 255],
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [37, 99, 235],
    ];
    for (const [r, g, b] of colours) {
      const src = new Uint8Array(24 * 24 * 4);
      for (let i = 0; i < 24 * 24; i++) src.set([r, g, b, 255], i * 4);
      const back = decodeImage(encodeRgbaToJpeg(24, 24, src));
      const mid = (12 * 24 + 12) * 4;
      expect(Math.abs(back.rgba[mid] - r)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.rgba[mid + 1] - g)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.rgba[mid + 2] - b)).toBeLessThanOrEqual(2);
    }
  });

  it('survives the harshest picture: every pixel the opposite of its neighbours', () => {
    const [w, h] = [40, 40];
    const src = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = (x + y) % 2 === 0 ? 255 : 0;
        src.set([v, 255 - v, v, 255], (y * w + x) * 4);
      }
    }
    const back = decodeImage(encodeRgbaToJpeg(w, h, src, { quality: 100 }));
    expect(rms(src, back.rgba, w * h)).toBeLessThan(6);
  });

  it('a higher quality gives a closer picture and a larger file', () => {
    const [w, h] = [96, 72];
    const src = picture(w, h);
    const sizes: number[] = [];
    const errors: number[] = [];
    for (const quality of [30, 75, 95, 100]) {
      const jpeg = encodeRgbaToJpeg(w, h, src, { quality });
      sizes.push(jpeg.length);
      errors.push(rms(src, decodeImage(jpeg).rgba, w * h));
    }
    expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
    expect(errors).toEqual([...errors].sort((a, b) => b - a));
    expect(DEFAULT_JPEG_QUALITY).toBe(95);
  });

  it('writes the resolution in the header, in dots per inch', () => {
    const jpeg = encodeRgbaToJpeg(8, 8, picture(8, 8), { dpi: 450 });
    expect(u16(jpeg, 0)).toBe(0xffd8);
    expect(u16(jpeg, 2)).toBe(0xffe0);
    expect(String.fromCharCode(...jpeg.subarray(6, 10))).toBe('JFIF');
    expect(jpeg[13]).toBe(1); // dots per inch
    expect(u16(jpeg, 14)).toBe(450);
    expect(u16(jpeg, 16)).toBe(450);
    expect(u16(jpeg, jpeg.length - 2)).toBe(0xffd9);
  });

  it('refuses a picture a JPEG cannot hold, and says what to do', () => {
    expect(() => encodeRgbaToJpeg(MAX_JPEG_SIDE + 1, 1, new Uint8Array(4))).toThrow(/lower resolution/);
    expect(() => encodeRgbaToJpeg(0, 4, new Uint8Array(0))).toThrow();
    expect(() => encodeRgbaToJpeg(4, 4, new Uint8Array(8))).toThrow();
  });

  it('exports a figure at the resolution asked for, matching the PNG of the same figure', () => {
    const doc: SceneDocument = {
      widthMm: 50.8, // 2 inches
      heightMm: 25.4,
      backgroundColor: '#ffffff',
      layers: [
        {
          id: 'data',
          nodes: [
            { kind: 'rect', x: 5, y: 5, width: 20, height: 15, style: { fill: '#2563eb', stroke: '#111111', strokeWidth: 0.5 } },
            { kind: 'line', x1: 0, y1: 0, x2: 50.8, y2: 25.4, style: { stroke: '#dc2626', strokeWidth: 0.4 } },
          ],
        },
      ],
    };
    for (const dpi of [72, 150, 450]) {
      const jpeg = exportSceneToJpeg(doc, { dpi, supersample: 1 });
      const back = decodeImage(jpeg);
      expect([back.width, back.height]).toEqual([2 * dpi, dpi]);
      expect(u16(jpeg, 14)).toBe(dpi);
      const png = decodeImage(exportSceneToPng(doc, { dpi, supersample: 1 }));
      expect([png.width, png.height]).toEqual([back.width, back.height]);
      expect(rms(png.rgba, back.rgba, back.width * back.height)).toBeLessThan(3);
    }
    const small = exportSceneToJpeg(doc, { dpi: 150, quality: 40 });
    const fine = exportSceneToJpeg(doc, { dpi: 150, quality: 95 });
    expect(small.length).toBeLessThan(fine.length);
  });
});
