import { describe, expect, it } from 'vitest';
import { createEmptySceneDocument } from '@sigcurve/stat-core';
import { decodeTiff } from '../src/image/index.js';
import { encodeRgbaToTiff, encodeTiffLzw, exportSceneToPng, exportSceneToTiff } from '../src/export/raster.js';

/** Tag values of the first IFD (little-endian files only). */
function tags(tif: Uint8Array): Map<number, number[]> {
  const v = new DataView(tif.buffer, tif.byteOffset, tif.byteLength);
  const ifd = v.getUint32(4, true);
  const out = new Map<number, number[]>();
  for (let i = 0; i < v.getUint16(ifd, true); i++) {
    const e = ifd + 2 + i * 12;
    const tag = v.getUint16(e, true);
    const type = v.getUint16(e + 2, true);
    const count = v.getUint32(e + 4, true);
    const size = type === 3 ? 2 : 4;
    const at = count * (type === 5 ? 8 : size) > 4 ? v.getUint32(e + 8, true) : e + 8;
    const vals: number[] = [];
    for (let k = 0; k < count; k++) {
      if (type === 5) vals.push(v.getUint32(at + k * 8, true) / v.getUint32(at + k * 8 + 4, true));
      else vals.push(size === 2 ? v.getUint16(at + k * 2, true) : v.getUint32(at + k * 4, true));
    }
    out.set(tag, vals);
  }
  return out;
}

function pattern(w: number, h: number, kind: 'noise' | 'flat' | 'ramp'): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  let s = 12345;
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const y = Math.floor(i / w);
    let px: [number, number, number];
    if (kind === 'noise') {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      px = [s >>> 24, (s >>> 16) & 255, (s >>> 8) & 255];
    } else if (kind === 'flat') px = x > w / 3 && y > h / 3 ? [0, 90, 200] : [255, 255, 255];
    else px = [x & 255, y & 255, (x * 3 + y) & 255];
    rgba.set([...px, 255], i * 4);
  }
  return rgba;
}

describe('TIFF export', () => {
  it('writes lossless LZW in strips that read back exactly', () => {
    for (const [w, h, kind] of [[640, 480, 'noise'], [1500, 900, 'flat'], [333, 777, 'ramp'], [1, 1, 'flat']] as const) {
      const rgba = pattern(w, h, kind);
      const tif = encodeRgbaToTiff(w, h, rgba, { dpi: 600 });
      const t = tags(tif);
      expect(t.get(259)).toEqual([5]); // LZW
      expect(t.get(277)).toEqual([3]); // RGB, no alpha channel
      expect(t.get(282)).toEqual([600]);
      expect(t.get(296)).toEqual([2]); // inch
      const strips = t.get(273)!.length;
      expect(strips).toBe(Math.ceil(h / t.get(278)![0]));
      if (w * h * 3 > 300_000) expect(strips).toBeGreaterThan(1);
      const back = decodeTiff(tif);
      expect([back.width, back.height]).toEqual([w, h]);
      expect(Buffer.from(back.rgba).equals(Buffer.from(rgba))).toBe(true);
    }
  });

  it('LZW resets its table on long inputs and handles empty input', () => {
    // Noise fills the 4094-entry table many times over within one strip.
    const noise = pattern(400, 200, 'noise');
    const raw = new Uint8Array(400 * 200 * 3);
    for (let i = 0; i < 400 * 200; i++) raw.set(noise.subarray(i * 4, i * 4 + 3), i * 3);
    expect(encodeTiffLzw(raw).length).toBeGreaterThan(raw.length); // incompressible, still valid
    expect(Array.from(encodeTiffLzw(new Uint8Array(0)))).toEqual([0x80, 0x40, 0x40]); // Clear, EOI
  });

  it('keeps exactly the dpi asked for on a full-size figure (no silent downscaling)', () => {
    const doc = createEmptySceneDocument(174, 186);
    const tif = exportSceneToTiff(doc, { dpi: 600, supersample: 1 });
    const t = tags(tif);
    expect(t.get(256)).toEqual([Math.round((174 / 25.4) * 600)]); // 4110 px, past the old 4096 cap
    expect(t.get(257)).toEqual([Math.round((186 / 25.4) * 600)]);
    expect(t.get(282)).toEqual([600]);
    const png = exportSceneToPng(createEmptySceneDocument(174, 60), { dpi: 600, supersample: 1 });
    expect(new DataView(png.buffer, png.byteOffset).getUint32(16)).toBe(Math.round((174 / 25.4) * 600));
  });

  it('refuses a render too large to make instead of lowering its resolution', () => {
    expect(() => exportSceneToTiff(createEmptySceneDocument(600, 800), { dpi: 1200, supersample: 1 })).toThrow(/too large to render at 1200 dpi/);
  });
});
