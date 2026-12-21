import { describe, expect, it } from 'vitest';
import { zlibSync } from 'fflate';
import {
  base64ToBytes,
  bytesToBase64,
  decodeImage,
  decodeJpeg,
  decodePng,
  decodeTiff,
  parseDataUri,
  readImageInfo,
  sniffImageType,
  toDataUri,
} from '../src/image/index.js';
import { encodeRgbaToPng, encodeRgbaToTiff } from '../src/export/raster.js';

// ===========================================================================
// Shared helpers
// ===========================================================================

/** Deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ascii(s: string): number[] {
  return Array.from(s, (c) => c.charCodeAt(0));
}

function concat(parts: ArrayLike<number>[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function meanAbsDiff(a: Uint8Array, b: Uint8Array, channels = [0, 1, 2]): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (const c of channels) {
      sum += Math.abs(a[i + c] - b[i + c]);
      n++;
    }
  }
  return sum / n;
}

function maxAbsDiff(a: Uint8Array, b: Uint8Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

/** Smooth RGB test pattern (gradients + a flat block) as RGBA. */
function smoothRgba(w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out[o] = Math.round((x / Math.max(1, w - 1)) * 220 + 20);
      out[o + 1] = Math.round((y / Math.max(1, h - 1)) * 200 + 30);
      out[o + 2] = Math.round(128 + 60 * Math.sin((x + y) / 9));
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Expect a function to throw an Error quickly (never hang). */
function expectThrowsFast(fn: () => unknown, pattern?: RegExp): void {
  const t0 = Date.now();
  let err: unknown = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  expect(err).toBeInstanceOf(Error);
  if (pattern) expect((err as Error).message).toMatch(pattern);
  expect(Date.now() - t0).toBeLessThan(3000);
}

// ===========================================================================
// Minimal PNG writer (test side)
// ===========================================================================

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32be(v: number): number[] {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

function pngChunk(type: string, data: ArrayLike<number>): Uint8Array {
  const body = concat([ascii(type), data]);
  return concat([u32be(data.length), body, u32be(crc32(body))]);
}

interface PngSpec {
  width: number;
  height: number;
  colorType: 0 | 2 | 3 | 4 | 6;
  bitDepth: 1 | 2 | 4 | 8 | 16;
  /** Native sample values, row-major, `channels` per pixel. */
  samples: ArrayLike<number>;
  interlace?: boolean;
  palette?: number[][];
  trns?: number[];
  /** Split the zlib stream into this many IDAT chunks. */
  idatChunks?: number;
}

const PNG_CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function buildPng(spec: PngSpec): Uint8Array {
  const { width, height, colorType, bitDepth } = spec;
  const ch = PNG_CHANNELS[colorType];
  const bitsPP = ch * bitDepth;
  const bpp = Math.max(1, bitsPP >> 3);
  const passes = spec.interlace ? ADAM7 : [[0, 0, 1, 1]];
  const rows: number[] = [];
  let rowCounter = 0;
  for (const [x0, y0, dx, dy] of passes) {
    const pw = width > x0 ? Math.ceil((width - x0) / dx) : 0;
    const ph = height > y0 ? Math.ceil((height - y0) / dy) : 0;
    if (pw === 0 || ph === 0) continue;
    const rowBytes = Math.ceil((pw * bitsPP) / 8);
    let prev = new Uint8Array(rowBytes);
    for (let py = 0; py < ph; py++) {
      const y = y0 + py * dy;
      const cur = new Uint8Array(rowBytes);
      let bit = 0;
      for (let px = 0; px < pw; px++) {
        const x = x0 + px * dx;
        for (let c = 0; c < ch; c++) {
          const v = spec.samples[(y * width + x) * ch + c];
          if (bitDepth === 16) {
            cur[bit >> 3] = v >> 8;
            cur[(bit >> 3) + 1] = v & 255;
          } else if (bitDepth === 8) {
            cur[bit >> 3] = v;
          } else {
            cur[bit >> 3] |= v << (8 - bitDepth - (bit & 7));
          }
          bit += bitDepth;
        }
      }
      const ft = rowCounter++ % 5; // exercise every filter type
      const f = new Uint8Array(rowBytes);
      for (let i = 0; i < rowBytes; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0;
        const b = prev[i];
        const c = i >= bpp ? prev[i - bpp] : 0;
        const pred = ft === 0 ? 0 : ft === 1 ? a : ft === 2 ? b : ft === 3 ? (a + b) >> 1 : paeth(a, b, c);
        f[i] = (cur[i] - pred) & 255;
      }
      rows.push(ft, ...f);
      prev = cur;
    }
  }
  const z = zlibSync(new Uint8Array(rows), { level: 6 });
  const ihdr = [...u32be(width), ...u32be(height), bitDepth, colorType, 0, 0, spec.interlace ? 1 : 0];
  const parts: Uint8Array[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr)];
  if (spec.palette) parts.push(pngChunk('PLTE', spec.palette.flat()));
  if (spec.trns) parts.push(pngChunk('tRNS', spec.trns));
  const n = spec.idatChunks ?? 1;
  const step = Math.ceil(z.length / n);
  for (let i = 0; i < z.length; i += step) parts.push(pngChunk('IDAT', z.subarray(i, i + step)));
  parts.push(pngChunk('IEND', []));
  return concat(parts);
}

// ===========================================================================
// Minimal TIFF writer + LZW / PackBits encoders (test side)
// ===========================================================================

interface TiffValue {
  tag: number;
  type: number;
  values: ArrayLike<number>;
}

interface TiffPage {
  entries: TiffValue[];
  chunks: Uint8Array[];
  tiles?: boolean;
}

const TIFF_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 7: 1, 11: 4, 12: 8, 16: 8 };

function buildTiff(pages: TiffPage[], opts: { le?: boolean; big?: boolean } = {}): Uint8Array {
  const le = opts.le ?? true;
  const big = opts.big ?? false;
  let cap = 4096;
  for (const p of pages) {
    for (const c of p.chunks) cap += c.length + 2;
    for (const e of p.entries) cap += e.values.length * 8 + 48;
    cap += p.chunks.length * 32 + 128;
  }
  const buf = new Uint8Array(cap);
  const dv = new DataView(buf.buffer);
  const w16 = (p: number, v: number) => dv.setUint16(p, v, le);
  const w32 = (p: number, v: number) => dv.setUint32(p, v, le);
  const w64 = (p: number, v: number) => {
    dv.setUint32(p + (le ? 0 : 4), v % 4294967296, le);
    dv.setUint32(p + (le ? 4 : 0), Math.floor(v / 4294967296), le);
  };
  const wOff = (p: number, v: number) => (big ? w64(p, v) : w32(p, v));
  buf[0] = buf[1] = le ? 0x49 : 0x4d;
  let nextPtr: number;
  let pos: number;
  if (big) {
    w16(2, 43);
    w16(4, 8);
    w16(6, 0);
    nextPtr = 8;
    pos = 16;
  } else {
    w16(2, 42);
    nextPtr = 4;
    pos = 8;
  }
  const writeValues = (vp: number, type: number, values: ArrayLike<number>) => {
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (type === 1 || type === 2 || type === 7) buf[vp + i] = v;
      else if (type === 3) w16(vp + 2 * i, v);
      else if (type === 4) w32(vp + 4 * i, v);
      else if (type === 16) w64(vp + 8 * i, v);
      else if (type === 11) dv.setFloat32(vp + 4 * i, v, le);
      else if (type === 12) dv.setFloat64(vp + 8 * i, v, le);
      else throw new Error(`test writer: unsupported type ${type}`);
    }
  };
  for (const page of pages) {
    const offs: number[] = [];
    const counts: number[] = [];
    for (const c of page.chunks) {
      if (pos & 1) pos++;
      offs.push(pos);
      counts.push(c.length);
      buf.set(c, pos);
      pos += c.length;
    }
    const offType = big ? 16 : 4;
    const all = [
      ...page.entries,
      { tag: page.tiles ? 324 : 273, type: offType, values: offs },
      { tag: page.tiles ? 325 : 279, type: offType, values: counts },
    ].sort((a, b) => a.tag - b.tag);
    if (pos & 1) pos++;
    const ifd = pos;
    wOff(nextPtr, ifd);
    const esz = big ? 20 : 12;
    const hdr = big ? 8 : 2;
    if (big) w64(ifd, all.length);
    else w16(ifd, all.length);
    nextPtr = ifd + hdr + all.length * esz;
    wOff(nextPtr, 0);
    pos = nextPtr + (big ? 8 : 4);
    all.forEach((e, i) => {
      const ep = ifd + hdr + i * esz;
      w16(ep, e.tag);
      w16(ep + 2, e.type);
      if (big) w64(ep + 4, e.values.length);
      else w32(ep + 4, e.values.length);
      const size = TIFF_SIZES[e.type] * e.values.length;
      let vp = ep + (big ? 12 : 8);
      if (size > (big ? 8 : 4)) {
        if (pos & 1) pos++;
        wOff(vp, pos);
        vp = pos;
        pos += size;
      }
      writeValues(vp, e.type, e.values);
    });
  }
  return buf.slice(0, pos);
}

interface TiffFields {
  width: number;
  height: number;
  bps: number;
  spp: number;
  photometric: number;
  compression?: number;
  planar?: number;
  predictor?: number;
  sampleFormat?: number;
  extraSamples?: number[];
  rowsPerStrip?: number;
  tile?: [number, number];
  colorMap?: number[];
  jpegTables?: Uint8Array;
  ycbcrSubsampling?: [number, number];
}

function tiffEntries(f: TiffFields): TiffValue[] {
  const e: TiffValue[] = [
    { tag: 256, type: 4, values: [f.width] },
    { tag: 257, type: 4, values: [f.height] },
    { tag: 258, type: 3, values: new Array(f.spp).fill(f.bps) },
    { tag: 259, type: 3, values: [f.compression ?? 1] },
    { tag: 262, type: 3, values: [f.photometric] },
    { tag: 277, type: 3, values: [f.spp] },
  ];
  if (f.tile) {
    e.push({ tag: 322, type: 3, values: [f.tile[0]] }, { tag: 323, type: 3, values: [f.tile[1]] });
  } else {
    e.push({ tag: 278, type: 4, values: [f.rowsPerStrip ?? f.height] });
  }
  if (f.planar) e.push({ tag: 284, type: 3, values: [f.planar] });
  if (f.predictor) e.push({ tag: 317, type: 3, values: [f.predictor] });
  if (f.colorMap) e.push({ tag: 320, type: 3, values: f.colorMap });
  if (f.extraSamples) e.push({ tag: 338, type: 3, values: f.extraSamples });
  if (f.sampleFormat) e.push({ tag: 339, type: 3, values: new Array(f.spp).fill(f.sampleFormat) });
  if (f.jpegTables) e.push({ tag: 347, type: 7, values: f.jpegTables });
  if (f.ycbcrSubsampling) e.push({ tag: 530, type: 3, values: f.ycbcrSubsampling });
  return e;
}

/** Pack integer / float samples into bytes with the given byte order. */
function packSamples(values: ArrayLike<number>, bps: 8 | 16 | 32 | 64, le: boolean, float = false): Uint8Array {
  const out = new Uint8Array(values.length * (bps / 8));
  const dv = new DataView(out.buffer);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (bps === 8) out[i] = v & 255;
    else if (bps === 16) dv.setUint16(i * 2, v & 0xffff, le);
    else if (bps === 32 && float) dv.setFloat32(i * 4, v, le);
    else if (bps === 32) dv.setUint32(i * 4, v >>> 0, le);
    else dv.setFloat64(i * 8, v, le);
  }
  return out;
}

/** Horizontal differencing (Predictor 2) of integer samples per row. */
function predict2(values: ArrayLike<number>, width: number, rows: number, spp: number, bps: number): number[] {
  const out = Array.from(values);
  const mask = bps === 32 ? 0xffffffff : (1 << bps) - 1;
  for (let y = 0; y < rows; y++) {
    const row = y * width * spp;
    for (let k = width * spp - 1; k >= spp; k--) out[row + k] = ((values[row + k] - values[row + k - spp]) & mask) >>> 0;
  }
  return out;
}

/** TIFF LZW encoder. New style: MSB-first with early change; old style: LSB-first, no early change. */
function lzwEncode(data: Uint8Array, oldStyle = false): Uint8Array {
  const out: number[] = [];
  let acc = 0;
  let accBits = 0;
  const emit = (code: number, width: number) => {
    if (oldStyle) {
      acc |= code << accBits;
      accBits += width;
      while (accBits >= 8) {
        out.push(acc & 255);
        acc >>>= 8;
        accBits -= 8;
      }
    } else {
      acc = (acc << width) | code;
      accBits += width;
      while (accBits >= 8) {
        out.push((acc >>> (accBits - 8)) & 255);
        accBits -= 8;
      }
      acc &= (1 << accBits) - 1;
    }
  };
  const bump = (next: number, width: number) => (next === (1 << width) + (oldStyle ? 1 : 0) && width < 12 ? width + 1 : width);
  const dict = new Map<number, number>();
  let next = 258;
  let width = 9;
  emit(256, width);
  if (data.length > 0) {
    let w = data[0];
    for (let i = 1; i < data.length; i++) {
      const k = data[i];
      const key = w * 256 + k;
      const found = dict.get(key);
      if (found !== undefined) {
        w = found;
        continue;
      }
      emit(w, width);
      dict.set(key, next++);
      if (next === 4094) {
        emit(256, width);
        dict.clear();
        next = 258;
        width = 9;
      } else {
        width = bump(next, width);
      }
      w = k;
    }
    emit(w, width);
    next++;
    width = bump(next, width);
  }
  emit(257, width);
  if (accBits > 0) out.push(oldStyle ? acc & 255 : (acc << (8 - accBits)) & 255);
  return new Uint8Array(out);
}

function packBits(data: Uint8Array): Uint8Array {
  const out: number[] = [0x80]; // leading no-op code (-128) must be ignored by decoders
  let i = 0;
  while (i < data.length) {
    let run = 1;
    while (i + run < data.length && run < 128 && data[i + run] === data[i]) run++;
    if (run >= 2) {
      out.push(257 - run, data[i]);
      i += run;
    } else {
      let j = i;
      while (j < data.length && j - i < 128 && !(j + 1 < data.length && data[j] === data[j + 1])) j++;
      if (j === i) j = i + 1;
      out.push(j - i - 1, ...data.subarray(i, j));
      i = j;
    }
  }
  return new Uint8Array(out);
}

// ===========================================================================
// Minimal baseline + progressive JPEG encoder (test side)
// ===========================================================================

const ZZ = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47,
  55, 62, 63,
];

const STD_LUMA_Q = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51,
  87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
const STD_CHROMA_Q = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99,
  99, 99, 99, ...new Array(32).fill(99),
];

interface HuffSpec {
  bits: number[];
  vals: number[];
}

const DC_LUMA: HuffSpec = { bits: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const DC_CHROMA: HuffSpec = { bits: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], vals: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] };
const AC_LUMA: HuffSpec = {
  bits: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d],
  vals: [
    0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14,
    0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09,
    0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a,
    0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65,
    0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88,
    0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9,
    0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca,
    0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea,
    0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};
const AC_CHROMA: HuffSpec = {
  bits: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77],
  vals: [
    0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32,
    0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16,
    0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39,
    0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64,
    0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86,
    0x87, 0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
    0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8,
    0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9,
    0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
  ],
};
/** Covers every symbol 0..255 (254 eight-bit codes + 2 nine-bit codes) — AC table for progressive scans (EOBRUN symbols). */
const UNIVERSAL: HuffSpec = { bits: [0, 0, 0, 0, 0, 0, 0, 254, 2, 0, 0, 0, 0, 0, 0, 0], vals: Array.from({ length: 256 }, (_, i) => i) };

function huffCodes(spec: HuffSpec): Map<number, [number, number]> {
  const m = new Map<number, [number, number]>();
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < spec.bits[len - 1]; i++) m.set(spec.vals[k++], [code++, len]);
    code <<= 1;
  }
  return m;
}

function bitLength(v: number): number {
  let n = 0;
  while (v) {
    n++;
    v >>= 1;
  }
  return n;
}

class BitWriter {
  private acc = 0;
  private n = 0;
  constructor(private readonly out: number[]) {}
  write(code: number, len: number): void {
    for (let i = len - 1; i >= 0; i--) {
      this.acc = (this.acc << 1) | ((code >>> i) & 1);
      if (++this.n === 8) {
        this.out.push(this.acc);
        if (this.acc === 0xff) this.out.push(0);
        this.acc = 0;
        this.n = 0;
      }
    }
  }
  flush(): void {
    while (this.n !== 0) this.write(1, 1);
  }
}

interface EncComponent {
  id: number;
  h: number;
  v: number;
  tq: number;
  /** Full-resolution samples (width × height). */
  plane: Uint8Array;
}

interface JpegEncodeOptions {
  quality?: number;
  progressive?: boolean;
  restartInterval?: number;
  jfif?: boolean;
  adobeTransform?: number;
  orientation?: number;
  /** Abbreviated image stream without DQT / DHT (tables supplied separately, e.g. TIFF JPEGTables). */
  omitTables?: boolean;
  /** Override the SOF marker (to produce unsupported variants). */
  sofMarker?: number;
  precision?: number;
}

interface ScanSpec {
  comps: number[];
  ss: number;
  se: number;
  ah: number;
  al: number;
}

function quantTables(quality: number): number[][] {
  const scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
  const q = (base: number[]) => base.map((b) => Math.min(255, Math.max(1, Math.floor((b * scale + 50) / 100))));
  return [q(STD_LUMA_Q), q(STD_CHROMA_Q)];
}

const COS = Array.from({ length: 8 }, (_, x) => Array.from({ length: 8 }, (_, u) => Math.cos(((2 * x + 1) * u * Math.PI) / 16)));

function fdctQuant(px: Float64Array, q: number[], out: Int16Array, off: number): void {
  const tmp = new Float64Array(64);
  for (let y = 0; y < 8; y++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let x = 0; x < 8; x++) s += px[y * 8 + x] * COS[x][u];
      tmp[y * 8 + u] = s;
    }
  }
  for (let v = 0; v < 8; v++) {
    for (let u = 0; u < 8; u++) {
      let s = 0;
      for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[y][v];
      const cu = u === 0 ? Math.SQRT1_2 : 1;
      const cv = v === 0 ? Math.SQRT1_2 : 1;
      out[off + v * 8 + u] = Math.round((0.25 * cu * cv * s) / q[v * 8 + u]);
    }
  }
}

function segment(out: number[], marker: number, payload: ArrayLike<number>): void {
  out.push(0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255);
  for (let i = 0; i < payload.length; i++) out.push(payload[i]);
}

function dhtPayload(tables: Array<[number, number, HuffSpec]>): number[] {
  const p: number[] = [];
  for (const [cls, id, spec] of tables) p.push((cls << 4) | id, ...spec.bits, ...spec.vals);
  return p;
}

function dqtPayload(q: number[][]): number[] {
  const p: number[] = [];
  q.forEach((t, id) => p.push(id, ...ZZ.map((n) => t[n])));
  return p;
}

/** SOI + DQT + DHT + EOI (TIFF JPEGTables). */
function jpegTablesStream(quality = 90): Uint8Array {
  const out: number[] = [0xff, 0xd8];
  segment(out, 0xdb, dqtPayload(quantTables(quality)));
  segment(out, 0xc4, dhtPayload([[0, 0, DC_LUMA], [1, 0, AC_LUMA], [0, 1, DC_CHROMA], [1, 1, AC_CHROMA]]));
  out.push(0xff, 0xd9);
  return new Uint8Array(out);
}

function encodeJpeg(width: number, height: number, comps: EncComponent[], opts: JpegEncodeOptions = {}): Uint8Array {
  const quality = opts.quality ?? 90;
  const q = quantTables(quality);
  const hmax = Math.max(...comps.map((c) => c.h));
  const vmax = Math.max(...comps.map((c) => c.v));
  const mcusX = Math.ceil(width / (8 * hmax));
  const mcusY = Math.ceil(height / (8 * vmax));

  // Forward DCT of every (MCU-padded) block.
  const data = comps.map((c) => {
    const compW = Math.ceil((width * c.h) / hmax);
    const compH = Math.ceil((height * c.v) / vmax);
    const fx = hmax / c.h;
    const fy = vmax / c.v;
    const sub = new Float64Array(compW * compH);
    for (let y = 0; y < compH; y++) {
      for (let x = 0; x < compW; x++) {
        let s = 0;
        let n = 0;
        for (let dy = 0; dy < fy; dy++) {
          for (let dx = 0; dx < fx; dx++) {
            const sx = Math.min(width - 1, x * fx + dx);
            const sy = Math.min(height - 1, y * fy + dy);
            s += c.plane[sy * width + sx];
            n++;
          }
        }
        sub[y * compW + x] = s / n;
      }
    }
    const bplM = mcusX * c.h;
    const bpcM = mcusY * c.v;
    const coeffs = new Int16Array(bplM * bpcM * 64);
    const px = new Float64Array(64);
    for (let by = 0; by < bpcM; by++) {
      for (let bx = 0; bx < bplM; bx++) {
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const sx = Math.min(compW - 1, bx * 8 + x);
            const sy = Math.min(compH - 1, by * 8 + y);
            px[y * 8 + x] = sub[sy * compW + sx] - 128;
          }
        }
        fdctQuant(px, q[c.tq], coeffs, (by * bplM + bx) * 64);
      }
    }
    return {
      c,
      coeffs,
      bplM,
      bpl: Math.ceil(compW / 8),
      bpc: Math.ceil(compH / 8),
      pred: 0,
    };
  });

  const out: number[] = [0xff, 0xd8];
  if (opts.jfif) segment(out, 0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  if (opts.orientation !== undefined) {
    segment(out, 0xe1, [...ascii('Exif'), 0, 0, 0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, opts.orientation, 0, 0, 0, 0, 0, 0, 0]);
  }
  if (opts.adobeTransform !== undefined) segment(out, 0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, opts.adobeTransform]);
  const progressive = !!opts.progressive;
  if (!opts.omitTables) segment(out, 0xdb, dqtPayload(q.slice(0, Math.max(...comps.map((c) => c.tq)) + 1)));
  const sof: number[] = [opts.precision ?? 8, height >> 8, height & 255, width >> 8, width & 255, comps.length];
  for (const c of comps) sof.push(c.id, (c.h << 4) | c.v, c.tq);
  segment(out, opts.sofMarker ?? (progressive ? 0xc2 : 0xc0), sof);
  if (!opts.omitTables) {
    segment(
      out,
      0xc4,
      progressive
        ? dhtPayload([[0, 0, DC_LUMA], [1, 0, UNIVERSAL]])
        : dhtPayload([[0, 0, DC_LUMA], [1, 0, AC_LUMA], [0, 1, DC_CHROMA], [1, 1, AC_CHROMA]]),
    );
  }
  if (opts.restartInterval) segment(out, 0xdd, [opts.restartInterval >> 8, opts.restartInterval & 255]);

  const tableIdx = (ci: number) => (progressive ? 0 : comps[ci].tq === 0 ? 0 : 1);
  const codes = {
    dc: [huffCodes(DC_LUMA), huffCodes(DC_CHROMA)],
    ac: [huffCodes(progressive ? UNIVERSAL : AC_LUMA), huffCodes(AC_CHROMA)],
  };

  const writeScan = (scan: ScanSpec) => {
    const sos: number[] = [scan.comps.length];
    for (const ci of scan.comps) sos.push(comps[ci].id, (tableIdx(ci) << 4) | tableIdx(ci));
    sos.push(scan.ss, scan.se, (scan.ah << 4) | scan.al);
    segment(out, 0xda, sos);
    const bw = new BitWriter(out);
    const { ss, se, ah, al } = scan;
    let eobrun = 0;
    const be: number[] = [];
    let acCodes = codes.ac[tableIdx(scan.comps[0])];
    const sym = (m: Map<number, [number, number]>, s: number) => {
      const c = m.get(s);
      if (!c) throw new Error(`test encoder: no Huffman code for symbol ${s}`);
      bw.write(c[0], c[1]);
    };
    const value = (v: number, s: number) => {
      if (s) bw.write(v < 0 ? v + (1 << s) - 1 : v, s);
    };
    const emitEobrun = () => {
      if (eobrun > 0) {
        const nb = bitLength(eobrun) - 1;
        sym(acCodes, nb << 4);
        if (nb) bw.write(eobrun & ((1 << nb) - 1), nb);
        eobrun = 0;
        for (const b of be) bw.write(b, 1);
        be.length = 0;
      }
    };
    const encodeBlock = (d: (typeof data)[number], ci: number, off: number) => {
      const blk = d.coeffs;
      const dcCodes = codes.dc[tableIdx(ci)];
      acCodes = codes.ac[tableIdx(ci)];
      if (!progressive) {
        const diff = blk[off] - d.pred;
        d.pred = blk[off];
        const s = bitLength(Math.abs(diff));
        sym(dcCodes, s);
        value(diff, s);
        let r = 0;
        for (let k = 1; k < 64; k++) {
          const v = blk[off + ZZ[k]];
          if (v === 0) {
            r++;
            continue;
          }
          while (r > 15) {
            sym(acCodes, 0xf0);
            r -= 16;
          }
          const s2 = bitLength(Math.abs(v));
          sym(acCodes, (r << 4) | s2);
          value(v, s2);
          r = 0;
        }
        if (r > 0) sym(acCodes, 0);
      } else if (ss === 0 && ah === 0) {
        const v = blk[off] >> al;
        const diff = v - d.pred;
        d.pred = v;
        const s = bitLength(Math.abs(diff));
        sym(dcCodes, s);
        value(diff, s);
      } else if (ss === 0) {
        bw.write((blk[off] >> al) & 1, 1);
      } else if (ah === 0) {
        let r = 0;
        for (let k = ss; k <= se; k++) {
          const c = blk[off + ZZ[k]];
          const t = Math.abs(c) >> al;
          if (t === 0) {
            r++;
            continue;
          }
          emitEobrun();
          while (r > 15) {
            sym(acCodes, 0xf0);
            r -= 16;
          }
          const s = bitLength(t);
          sym(acCodes, (r << 4) | s);
          value(c < 0 ? -t : t, s);
          r = 0;
        }
        if (r > 0) {
          eobrun++;
          if (eobrun === 0x7fff) emitEobrun();
        }
      } else {
        // AC successive-approximation refinement (libjpeg encode_mcu_AC_refine).
        const abs: number[] = [];
        let eob = 0;
        for (let k = ss; k <= se; k++) {
          abs[k] = Math.abs(blk[off + ZZ[k]]) >> al;
          if (abs[k] === 1) eob = k;
        }
        let r = 0;
        let br: number[] = [];
        for (let k = ss; k <= se; k++) {
          const t = abs[k];
          if (t === 0) {
            r++;
            continue;
          }
          while (r > 15 && k <= eob) {
            emitEobrun();
            sym(acCodes, 0xf0);
            r -= 16;
            for (const b of br) bw.write(b, 1);
            br = [];
          }
          if (t > 1) {
            br.push(t & 1);
            continue;
          }
          emitEobrun();
          sym(acCodes, (r << 4) | 1);
          bw.write(blk[off + ZZ[k]] < 0 ? 0 : 1, 1);
          for (const b of br) bw.write(b, 1);
          br = [];
          r = 0;
        }
        if (r > 0 || br.length > 0) {
          eobrun++;
          be.push(...br);
          if (eobrun === 0x7fff || be.length > 900) emitEobrun();
        }
      }
    };

    const single = scan.comps.length === 1;
    const d0 = data[scan.comps[0]];
    const perLine = single ? d0.bpl : mcusX;
    const total = single ? d0.bpl * d0.bpc : mcusX * mcusY;
    for (const d of data) d.pred = 0;
    let rst = 0;
    for (let m = 0; m < total; m++) {
      if (opts.restartInterval && m > 0 && m % opts.restartInterval === 0) {
        emitEobrun();
        bw.flush();
        out.push(0xff, 0xd0 + (rst++ & 7));
        for (const d of data) d.pred = 0;
      }
      const row = Math.floor(m / perLine);
      const col = m % perLine;
      if (single) {
        encodeBlock(d0, scan.comps[0], (row * d0.bplM + col) * 64);
      } else {
        for (const ci of scan.comps) {
          const d = data[ci];
          for (let y = 0; y < d.c.v; y++) {
            for (let x = 0; x < d.c.h; x++) encodeBlock(d, ci, ((row * d.c.v + y) * d.bplM + col * d.c.h + x) * 64);
          }
        }
      }
    }
    emitEobrun();
    bw.flush();
  };

  const all = comps.map((_, i) => i);
  if (!progressive) {
    writeScan({ comps: all, ss: 0, se: 63, ah: 0, al: 0 });
  } else {
    const [y, ...chroma] = all;
    const scans: ScanSpec[] = [
      { comps: all, ss: 0, se: 0, ah: 0, al: 1 },
      { comps: [y], ss: 1, se: 5, ah: 0, al: 2 },
      ...chroma.reverse().map((c) => ({ comps: [c], ss: 1, se: 63, ah: 0, al: 1 })),
      { comps: [y], ss: 6, se: 63, ah: 0, al: 2 },
      { comps: [y], ss: 1, se: 63, ah: 2, al: 1 },
      { comps: all, ss: 0, se: 0, ah: 1, al: 0 },
      ...chroma.map((c) => ({ comps: [c], ss: 1, se: 63, ah: 1, al: 0 })),
      { comps: [y], ss: 1, se: 63, ah: 1, al: 0 },
    ];
    for (const s of scans) writeScan(s);
  }
  out.push(0xff, 0xd9);
  return new Uint8Array(out);
}

/** RGBA → JFIF YCbCr planes. */
function rgbaToYcc(rgba: Uint8Array, w: number, h: number): [Uint8Array, Uint8Array, Uint8Array] {
  const Y = new Uint8Array(w * h);
  const Cb = new Uint8Array(w * h);
  const Cr = new Uint8Array(w * h);
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < w * h; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    Y[i] = clamp(0.299 * r + 0.587 * g + 0.114 * b);
    Cb[i] = clamp(-0.168736 * r - 0.331264 * g + 0.5 * b + 128);
    Cr[i] = clamp(0.5 * r - 0.418688 * g - 0.081312 * b + 128);
  }
  return [Y, Cb, Cr];
}

function encodeRgbJpeg(rgba: Uint8Array, w: number, h: number, sampling: '444' | '422' | '420' | '411', opts: JpegEncodeOptions = {}) {
  const [Y, Cb, Cr] = rgbaToYcc(rgba, w, h);
  const [hy, vy] = sampling === '444' ? [1, 1] : sampling === '422' ? [2, 1] : sampling === '420' ? [2, 2] : [4, 1];
  return encodeJpeg(
    w,
    h,
    [
      { id: 1, h: hy, v: vy, tq: 0, plane: Y },
      { id: 2, h: 1, v: 1, tq: 1, plane: Cb },
      { id: 3, h: 1, v: 1, tq: 1, plane: Cr },
    ],
    { jfif: true, ...opts },
  );
}

function greyPlane(w: number, h: number): Uint8Array {
  const p = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = Math.round(30 + (x / (w - 1)) * 150 + (y / (h - 1)) * 60);
  return p;
}

// ===========================================================================
// PNG
// ===========================================================================

describe('PNG decoder', () => {
  it('round-trips encodeRgbaToPng exactly', () => {
    const w = 23;
    const h = 17;
    const rgba = smoothRgba(w, h);
    for (let i = 3; i < rgba.length; i += 16) rgba[i] = (i * 7) & 255; // varied alpha
    const img = decodePng(encodeRgbaToPng(w, h, rgba, 300));
    expect(img.width).toBe(w);
    expect(img.height).toBe(h);
    expect(Array.from(img.rgba)).toEqual(Array.from(rgba));
  });

  it('decodes 1-bit greyscale with every filter type', () => {
    const w = 13;
    const h = 7;
    const samples = Array.from({ length: w * h }, (_, i) => ((i * 7) >> 2) & 1);
    const img = decodePng(buildPng({ width: w, height: h, colorType: 0, bitDepth: 1, samples }));
    for (let i = 0; i < w * h; i++) {
      expect(img.rgba[i * 4]).toBe(samples[i] ? 255 : 0);
      expect(img.rgba[i * 4 + 3]).toBe(255);
    }
  });

  it('decodes 2/4-bit greyscale scaling to 8 bits', () => {
    for (const bitDepth of [2, 4] as const) {
      const w = 9;
      const h = 5;
      const max = (1 << bitDepth) - 1;
      const samples = Array.from({ length: w * h }, (_, i) => (i * 3) % (max + 1));
      const img = decodePng(buildPng({ width: w, height: h, colorType: 0, bitDepth, samples }));
      for (let i = 0; i < w * h; i++) expect(img.rgba[i * 4 + 1]).toBe(Math.round((samples[i] * 255) / max));
    }
  });

  it('decodes 8-bit greyscale with a tRNS colour key and multiple IDAT chunks', () => {
    const w = 16;
    const h = 12;
    const samples = Array.from({ length: w * h }, (_, i) => (i * 11) & 255);
    const img = decodePng(buildPng({ width: w, height: h, colorType: 0, bitDepth: 8, samples, trns: [0, 33], idatChunks: 4 }));
    for (let i = 0; i < w * h; i++) {
      expect(img.rgba[i * 4]).toBe(samples[i]);
      expect(img.rgba[i * 4 + 3]).toBe(samples[i] === 33 ? 0 : 255);
    }
  });

  it('decodes 16-bit greyscale using the high byte (with 16-bit colour key)', () => {
    const w = 10;
    const h = 6;
    const samples = Array.from({ length: w * h }, (_, i) => (i * 1031) & 0xffff);
    const key = samples[17];
    const img = decodePng(buildPng({ width: w, height: h, colorType: 0, bitDepth: 16, samples, trns: [key >> 8, key & 255] }));
    for (let i = 0; i < w * h; i++) {
      expect(img.rgba[i * 4]).toBe(samples[i] >> 8);
      expect(img.rgba[i * 4 + 3]).toBe(i === 17 ? 0 : 255);
    }
  });

  it('decodes a 4-bit palette with a short tRNS chunk', () => {
    const palette = Array.from({ length: 12 }, (_, i) => [i * 20, 255 - i * 20, (i * 50) & 255]);
    const trns = [0, 128, 255, 64];
    const w = 11;
    const h = 5;
    const samples = Array.from({ length: w * h }, (_, i) => i % 12);
    const img = decodePng(buildPng({ width: w, height: h, colorType: 3, bitDepth: 4, samples, palette, trns }));
    for (let i = 0; i < w * h; i++) {
      const p = palette[samples[i]];
      expect([img.rgba[i * 4], img.rgba[i * 4 + 1], img.rgba[i * 4 + 2], img.rgba[i * 4 + 3]]).toEqual([
        p[0],
        p[1],
        p[2],
        samples[i] < trns.length ? trns[samples[i]] : 255,
      ]);
    }
  });

  it('decodes 8-bit grey+alpha and 16-bit grey+alpha', () => {
    const w = 7;
    const h = 6;
    const s8 = Array.from({ length: w * h * 2 }, (_, i) => (i * 37) & 255);
    const img8 = decodePng(buildPng({ width: w, height: h, colorType: 4, bitDepth: 8, samples: s8 }));
    const s16 = Array.from({ length: w * h * 2 }, (_, i) => (i * 2999) & 0xffff);
    const img16 = decodePng(buildPng({ width: w, height: h, colorType: 4, bitDepth: 16, samples: s16 }));
    for (let i = 0; i < w * h; i++) {
      expect(img8.rgba[i * 4 + 2]).toBe(s8[i * 2]);
      expect(img8.rgba[i * 4 + 3]).toBe(s8[i * 2 + 1]);
      expect(img16.rgba[i * 4]).toBe(s16[i * 2] >> 8);
      expect(img16.rgba[i * 4 + 3]).toBe(s16[i * 2 + 1] >> 8);
    }
  });

  it('decodes 16-bit RGB with an RGB colour key, and 16-bit RGBA', () => {
    const w = 9;
    const h = 7;
    const samples = Array.from({ length: w * h * 3 }, (_, i) => (i * 4099 + 7) & 0xffff);
    const k = [samples[30], samples[31], samples[32]];
    const img = decodePng(
      buildPng({ width: w, height: h, colorType: 2, bitDepth: 16, samples, trns: k.flatMap((v) => [v >> 8, v & 255]) }),
    );
    for (let i = 0; i < w * h; i++) {
      expect(img.rgba[i * 4 + 1]).toBe(samples[i * 3 + 1] >> 8);
      expect(img.rgba[i * 4 + 3]).toBe(i === 10 ? 0 : 255);
    }
    const s4 = Array.from({ length: w * h * 4 }, (_, i) => (i * 777) & 0xffff);
    const img4 = decodePng(buildPng({ width: w, height: h, colorType: 6, bitDepth: 16, samples: s4 }));
    for (let i = 0; i < w * h * 4; i++) expect(img4.rgba[i]).toBe(s4[i] >> 8);
  });

  it('decodes 8-bit RGB with a colour key', () => {
    const w = 8;
    const h = 8;
    const samples = Array.from({ length: w * h * 3 }, (_, i) => (i * 13) & 255);
    const img = decodePng(
      buildPng({ width: w, height: h, colorType: 2, bitDepth: 8, samples, trns: [0, samples[0], 0, samples[1], 0, samples[2]] }),
    );
    expect(img.rgba[3]).toBe(0);
    expect(img.rgba[7]).toBe(255);
    expect(img.rgba[4 * 5 + 2]).toBe(samples[17]);
  });

  it('decodes Adam7-interlaced images identically to non-interlaced ones', () => {
    for (const [w, h] of [
      [13, 11],
      [1, 1],
      [3, 9],
      [33, 2],
    ]) {
      const samples = Array.from({ length: w * h * 4 }, (_, i) => (i * 29 + (i >> 2)) & 255);
      const plain = decodePng(buildPng({ width: w, height: h, colorType: 6, bitDepth: 8, samples }));
      const inter = decodePng(buildPng({ width: w, height: h, colorType: 6, bitDepth: 8, samples, interlace: true }));
      expect(Array.from(inter.rgba)).toEqual(Array.from(plain.rgba));
      expect(Array.from(plain.rgba)).toEqual(samples);
    }
    // Sub-byte interlaced greyscale.
    const w = 19;
    const h = 13;
    const g = Array.from({ length: w * h }, (_, i) => (i * 5) & 3);
    const img = decodePng(buildPng({ width: w, height: h, colorType: 0, bitDepth: 2, samples: g, interlace: true }));
    for (let i = 0; i < w * h; i++) expect(img.rgba[i * 4]).toBe(g[i] * 85);
  });

  it('rejects corrupt, truncated and oversized PNGs quickly', () => {
    const good = buildPng({ width: 20, height: 20, colorType: 2, bitDepth: 8, samples: new Array(1200).fill(9) });
    expectThrowsFast(() => decodePng(good.subarray(0, good.length - 30)), /truncated|corrupt/i);
    expectThrowsFast(() => decodePng(good.subarray(0, 40)));
    expectThrowsFast(() => decodePng(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])), /IHDR/);
    expectThrowsFast(() => decodePng(new Uint8Array([1, 2, 3])), /signature/);
    // Bad filter type byte.
    const raw = new Uint8Array(1 + 3 * 2);
    raw[0] = 9;
    const bad = concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', [...u32be(2), ...u32be(1), 8, 2, 0, 0, 0]),
      pngChunk('IDAT', zlibSync(raw)),
      pngChunk('IEND', []),
    ]);
    expectThrowsFast(() => decodePng(bad), /filter/);
    // 20000 × 20000 = 400 MP exceeds the 200 MP cap.
    const huge = concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', [...u32be(20000), ...u32be(20000), 8, 6, 0, 0, 0]),
      pngChunk('IDAT', zlibSync(new Uint8Array(10))),
      pngChunk('IEND', []),
    ]);
    expectThrowsFast(() => decodePng(huge), /exceeds/);
    // Plausible size but far too little data → rejected before allocating.
    const short = concat([
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', [...u32be(12000), ...u32be(12000), 8, 6, 0, 0, 0]),
      pngChunk('IDAT', zlibSync(new Uint8Array(10))),
      pngChunk('IEND', []),
    ]);
    expectThrowsFast(() => decodePng(short), /truncated/);
  });
});

// ===========================================================================
// TIFF
// ===========================================================================

describe('TIFF decoder', () => {
  it('round-trips encodeRgbaToTiff (uncompressed and deflate)', () => {
    const w = 31;
    const h = 19;
    const rgba = smoothRgba(w, h);
    for (const compression of ['none', 'deflate'] as const) {
      const img = decodeTiff(encodeRgbaToTiff(w, h, rgba, { compression }));
      expect(img.width).toBe(w);
      expect(img.height).toBe(h);
      expect(Array.from(img.rgba)).toEqual(Array.from(rgba));
      expect(img.info).toMatchObject({ pages: 1, bitsPerSample: 8, samplesPerPixel: 3, photometric: 2, compression: compression === 'none' ? 1 : 8 });
      expect(img.info.rescaled).toBeUndefined();
    }
  });

  it('rescales 16-bit greyscale min..max to 0..255 (ImageJ-style) and reports the range', () => {
    const w = 21;
    const h = 3;
    const vals = Array.from({ length: w * h }, (_, i) => 1000 + i * 25); // 1000 .. 2550
    vals[5] = 3000;
    const tif = buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 16, spp: 1, photometric: 1 }), chunks: [packSamples(vals, 16, true)] }]);
    const img = decodeTiff(tif);
    expect(img.info.rescaled).toEqual({ min: 1000, max: 3000 });
    expect(img.info.bitsPerSample).toBe(16);
    for (let i = 0; i < w * h; i++) expect(img.rgba[i * 4]).toBe(Math.round(((vals[i] - 1000) * 255) / 2000));
    expect(img.rgba[0]).toBe(0);
    expect(img.rgba[5 * 4]).toBe(255);
  });

  it('decodes big-endian (MM) 16-bit data, and WhiteIsZero inverts', () => {
    const w = 8;
    const h = 4;
    const vals = Array.from({ length: w * h }, (_, i) => i * 1000);
    const tif = buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 16, spp: 1, photometric: 0 }), chunks: [packSamples(vals, 16, false)] }], {
      le: false,
    });
    const img = decodeTiff(tif);
    expect(img.info.rescaled).toEqual({ min: 0, max: 31000 });
    for (let i = 0; i < w * h; i++) expect(img.rgba[i * 4]).toBe(255 - Math.round((vals[i] * 255) / 31000));
  });

  it('decodes LZW + horizontal predictor (8-bit RGB and 16-bit grey, multiple strips)', () => {
    const w = 37;
    const h = 23;
    const rgba = smoothRgba(w, h);
    const rgb = Array.from({ length: w * h * 3 }, (_, i) => rgba[Math.floor(i / 3) * 4 + (i % 3)]);
    const rps = 8;
    const chunks: Uint8Array[] = [];
    for (let y = 0; y < h; y += rps) {
      const rows = Math.min(rps, h - y);
      const part = rgb.slice(y * w * 3, (y + rows) * w * 3);
      chunks.push(lzwEncode(new Uint8Array(predict2(part, w, rows, 3, 8))));
    }
    const img = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 3, photometric: 2, compression: 5, predictor: 2, rowsPerStrip: rps }), chunks }]),
    );
    expect(Array.from(img.rgba)).toEqual(Array.from(rgba));

    // 16-bit noisy data → long LZW stream (code widths 9..12 and table resets).
    const r = rng(7);
    const g16 = Array.from({ length: 64 * 64 }, () => Math.floor(r() * 4000) + 100);
    g16[0] = 100;
    g16[1] = 4099;
    const enc = lzwEncode(packSamples(predict2(g16, 64, 64, 1, 16), 16, true));
    const img16 = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: 64, height: 64, bps: 16, spp: 1, photometric: 1, compression: 5, predictor: 2 }), chunks: [enc] }]),
    );
    expect(img16.info.rescaled).toEqual({ min: 100, max: 4099 });
    for (let i = 0; i < g16.length; i++) expect(img16.rgba[i * 4]).toBe(Math.round(((g16[i] - 100) * 255) / 3999));
  });

  it('tolerates old-style (LSB-first) LZW streams', () => {
    const r = rng(3);
    const data = new Uint8Array(3000).map(() => Math.floor(r() * 40));
    const tif = buildTiff([{ entries: tiffEntries({ width: 50, height: 60, bps: 8, spp: 1, photometric: 1, compression: 5 }), chunks: [lzwEncode(data, true)] }]);
    const img = decodeTiff(tif);
    for (let i = 0; i < data.length; i++) expect(img.rgba[i * 4]).toBe(data[i]);
  });

  it('decodes PackBits and 1-bit bilevel images', () => {
    const w = 29;
    const h = 9;
    const g = new Uint8Array(w * h).map((_, i) => (i % 17 < 9 ? 200 : i & 255));
    const img = decodeTiff(buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 1, photometric: 1, compression: 32773 }), chunks: [packBits(g)] }]));
    for (let i = 0; i < w * h; i++) expect(img.rgba[i * 4]).toBe(g[i]);

    // 1-bit, rows padded to whole bytes, WhiteIsZero (0 = white).
    const bw = 11;
    const rowBytes = Math.ceil(bw / 8);
    const bits = new Uint8Array(rowBytes * h);
    const expected: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < bw; x++) {
        const v = (x + y) % 3 === 0 ? 1 : 0;
        if (v) bits[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
        expected.push(v ? 0 : 255);
      }
    }
    const one = decodeTiff(buildTiff([{ entries: tiffEntries({ width: bw, height: h, bps: 1, spp: 1, photometric: 0 }), chunks: [bits] }]));
    expect(Array.from({ length: bw * h }, (_, i) => one.rgba[i * 4])).toEqual(expected);
  });

  it('decodes palette images (8-bit and 4-bit ColorMap)', () => {
    for (const bps of [8, 4]) {
      const n = 1 << bps;
      const map = [
        ...Array.from({ length: n }, (_, i) => i * 257),
        ...Array.from({ length: n }, (_, i) => (n - 1 - i) * 257),
        ...Array.from({ length: n }, (_, i) => ((i * 5) % n) * 257),
      ];
      const w = 10;
      const h = 4;
      const idx = Array.from({ length: w * h }, (_, i) => (i * 3) % n);
      const rowBytes = Math.ceil((w * bps) / 8);
      const data = new Uint8Array(rowBytes * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const v = idx[y * w + x];
          if (bps === 8) data[y * rowBytes + x] = v;
          else data[y * rowBytes + (x >> 1)] |= x & 1 ? v : v << 4;
        }
      }
      const img = decodeTiff(buildTiff([{ entries: tiffEntries({ width: w, height: h, bps, spp: 1, photometric: 3, colorMap: map }), chunks: [data] }]));
      for (let i = 0; i < w * h; i++) {
        const v = idx[i];
        expect([img.rgba[i * 4], img.rgba[i * 4 + 1], img.rgba[i * 4 + 2]]).toEqual([v, n - 1 - v, (v * 5) % n]);
      }
    }
  });

  it('decodes tiled images with partial edge tiles (deflate)', () => {
    const w = 40;
    const h = 20;
    const tw = 16;
    const th = 16;
    const rgba = smoothRgba(w, h);
    const chunks: Uint8Array[] = [];
    for (let ty = 0; ty < Math.ceil(h / th); ty++) {
      for (let tx = 0; tx < Math.ceil(w / tw); tx++) {
        const tile = new Uint8Array(tw * th * 3).fill(0xee); // padding garbage outside the image
        for (let y = 0; y < th; y++) {
          for (let x = 0; x < tw; x++) {
            const gx = tx * tw + x;
            const gy = ty * th + y;
            if (gx >= w || gy >= h) continue;
            for (let c = 0; c < 3; c++) tile[(y * tw + x) * 3 + c] = rgba[(gy * w + gx) * 4 + c];
          }
        }
        chunks.push(zlibSync(tile));
      }
    }
    const img = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 3, photometric: 2, compression: 8, tile: [tw, th] }), chunks, tiles: true }]),
    );
    expect(Array.from(img.rgba)).toEqual(Array.from(rgba));
  });

  it('decodes planar (PlanarConfiguration=2) RGB with multiple strips per plane', () => {
    const w = 15;
    const h = 10;
    const rgba = smoothRgba(w, h);
    const chunks: Uint8Array[] = [];
    for (let c = 0; c < 3; c++) {
      for (let y = 0; y < h; y += 4) {
        const rows = Math.min(4, h - y);
        const plane = new Uint8Array(w * rows);
        for (let i = 0; i < w * rows; i++) plane[i] = rgba[((y * w) + i) * 4 + c];
        chunks.push(lzwEncode(plane));
      }
    }
    const img = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 3, photometric: 2, compression: 5, planar: 2, rowsPerStrip: 4 }), chunks }]),
    );
    expect(Array.from(img.rgba)).toEqual(Array.from(rgba));
  });

  it('decodes 32-bit float with NaN (plain and floating-point predictor) and maps min..max', () => {
    const w = 12;
    const h = 5;
    const vals = Array.from({ length: w * h }, (_, i) => -2.5 + i * 0.125);
    vals[7] = NaN;
    const max = vals[w * h - 1];
    const check = (img: ReturnType<typeof decodeTiff>) => {
      expect(img.info.rescaled).toEqual({ min: -2.5, max });
      expect(img.info.sampleFormat).toBe(3);
      for (let i = 0; i < w * h; i++) {
        expect(img.rgba[i * 4]).toBe(i === 7 ? 0 : Math.round(((vals[i] + 2.5) * 255) / (max + 2.5)));
      }
    };
    check(decodeTiff(buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 32, spp: 1, photometric: 1, sampleFormat: 3 }), chunks: [packSamples(vals, 32, true, true)] }])));

    // Floating-point predictor (3): MSB-first byte planes + byte differencing, per row; deflate; big-endian file.
    for (const le of [true, false]) {
      const rows: Uint8Array[] = [];
      for (let y = 0; y < h; y++) {
        const row = packSamples(vals.slice(y * w, (y + 1) * w), 32, le, true);
        const planes = new Uint8Array(w * 4);
        for (let c = 0; c < w; c++) for (let b = 0; b < 4; b++) planes[b * w + c] = row[c * 4 + (le ? 3 - b : b)];
        for (let i = planes.length - 1; i >= 1; i--) planes[i] = (planes[i] - planes[i - 1]) & 255;
        rows.push(planes);
      }
      const tif = buildTiff(
        [{ entries: tiffEntries({ width: w, height: h, bps: 32, spp: 1, photometric: 1, sampleFormat: 3, compression: 8, predictor: 3 }), chunks: [zlibSync(concat(rows))] }],
        { le },
      );
      check(decodeTiff(tif));
    }
  });

  it('walks multi-page files with the page option', () => {
    const page = (w: number, v: number): TiffPage => ({
      entries: tiffEntries({ width: w, height: 2, bps: 8, spp: 1, photometric: 1 }),
      chunks: [new Uint8Array(w * 2).fill(v)],
    });
    const tif = buildTiff([page(3, 10), page(5, 20), page(7, 30)]);
    expect(decodeTiff(tif).width).toBe(3);
    const p2 = decodeTiff(tif, { page: 2 });
    expect(p2.width).toBe(7);
    expect(p2.rgba[0]).toBe(30);
    expect(p2.info.pages).toBe(3);
    expect(decodeTiff(tif, { page: 1 }).rgba[4]).toBe(20);
    expectThrowsFast(() => decodeTiff(tif, { page: 3 }), /page 3/);
  });

  it('treats the first extra sample as alpha (associated → un-premultiplied)', () => {
    const w = 4;
    const h = 1;
    const px = [
      [100, 50, 0, 255],
      [50, 25, 0, 128],
      [0, 0, 0, 0],
      [10, 20, 30, 64],
    ];
    const assoc = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 4, photometric: 2, extraSamples: [1] }), chunks: [new Uint8Array(px.flat())] }]),
    );
    expect(Array.from(assoc.rgba.subarray(4, 8))).toEqual([100, 50, 0, 128]);
    expect(Array.from(assoc.rgba.subarray(12, 16))).toEqual([40, 80, 120, 64]);
    const unassoc = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: w, height: h, bps: 8, spp: 4, photometric: 2, extraSamples: [2] }), chunks: [new Uint8Array(px.flat())] }]),
    );
    expect(Array.from(unassoc.rgba)).toEqual(px.flat());
    // Grey + alpha + an unspecified extra channel.
    const ga = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: 2, height: 1, bps: 8, spp: 3, photometric: 1, extraSamples: [2, 0] }), chunks: [new Uint8Array([10, 200, 99, 20, 100, 99])] }]),
    );
    expect(Array.from(ga.rgba)).toEqual([10, 10, 10, 200, 20, 20, 20, 100]);
    // 5-channel microscopy stack without ExtraSamples → first sample as grey, opaque.
    const multi = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: 2, height: 1, bps: 8, spp: 5, photometric: 1 }), chunks: [new Uint8Array([7, 1, 2, 3, 4, 9, 1, 2, 3, 4])] }]),
    );
    expect(Array.from(multi.rgba)).toEqual([7, 7, 7, 255, 9, 9, 9, 255]);
  });

  it('decodes 8-bit CMYK and BigTIFF', () => {
    const cmyk = decodeTiff(
      buildTiff([{ entries: tiffEntries({ width: 2, height: 1, bps: 8, spp: 4, photometric: 5 }), chunks: [new Uint8Array([0, 0, 0, 0, 255, 0, 0, 51])] }]),
    );
    expect(Array.from(cmyk.rgba)).toEqual([255, 255, 255, 255, 0, 204, 204, 255]);

    const vals = Array.from({ length: 6 * 3 }, (_, i) => i * 10);
    const big = buildTiff([{ entries: tiffEntries({ width: 6, height: 3, bps: 8, spp: 1, photometric: 1, compression: 8 }), chunks: [zlibSync(new Uint8Array(vals))] }], {
      big: true,
    });
    expect(sniffImageType(big)).toBe('tiff');
    expect(readImageInfo(big)).toEqual({ type: 'tiff', width: 6, height: 3 });
    const img = decodeTiff(big);
    expect(Array.from({ length: 18 }, (_, i) => img.rgba[i * 4])).toEqual(vals);
  });

  it('decodes JPEG-compressed (7) TIFF strips using JPEGTables', () => {
    const w = 48;
    const h = 40;
    const rps = 16;
    const rgba = smoothRgba(w, h);
    const tables = jpegTablesStream(90);
    const chunks: Uint8Array[] = [];
    for (let y = 0; y < h; y += rps) {
      const rows = Math.min(rps, h - y);
      const strip = rgba.subarray(y * w * 4, (y + rows) * w * 4);
      const [Y, Cb, Cr] = rgbaToYcc(strip, w, rows);
      chunks.push(
        encodeJpeg(
          w,
          rows,
          [
            { id: 1, h: 2, v: 2, tq: 0, plane: Y },
            { id: 2, h: 1, v: 1, tq: 1, plane: Cb },
            { id: 3, h: 1, v: 1, tq: 1, plane: Cr },
          ],
          { omitTables: true },
        ),
      );
    }
    const tif = buildTiff([
      {
        entries: tiffEntries({ width: w, height: h, bps: 8, spp: 3, photometric: 6, compression: 7, rowsPerStrip: rps, jpegTables: tables, ycbcrSubsampling: [2, 2] }),
        chunks,
      },
    ]);
    const img = decodeTiff(tif);
    expect(img.info.compression).toBe(7);
    expect(meanAbsDiff(img.rgba, rgba)).toBeLessThan(4);
    // Abbreviated strips cannot be decoded on their own (no tables) …
    expect(() => decodeJpeg(chunks[0])).toThrow(/Huffman|quantisation/);
  });

  it('rejects corrupt / truncated / unsupported TIFFs quickly', () => {
    const good = encodeRgbaToTiff(20, 20, smoothRgba(20, 20), { compression: 'deflate' });
    expectThrowsFast(() => decodeTiff(good.subarray(0, good.length - 40)), /truncated|corrupt/i);
    const raw = encodeRgbaToTiff(20, 20, smoothRgba(20, 20), { compression: 'none' });
    expectThrowsFast(() => decodeTiff(raw.subarray(0, 600)), /truncated/i);
    expectThrowsFast(() => decodeTiff(raw.subarray(0, 12)));
    expectThrowsFast(() => decodeTiff(new Uint8Array([0x49, 0x49, 42, 0, 0xff, 0xff, 0xff, 0x7f])), /directory|truncated/i);
    const ccitt = buildTiff([{ entries: tiffEntries({ width: 8, height: 8, bps: 1, spp: 1, photometric: 0, compression: 4 }), chunks: [new Uint8Array(8)] }]);
    expectThrowsFast(() => decodeTiff(ccitt), /compression scheme 4.*uncompressed or LZW/);
    const huge = buildTiff([{ entries: tiffEntries({ width: 30000, height: 30000, bps: 8, spp: 1, photometric: 1 }), chunks: [new Uint8Array(8)] }]);
    expectThrowsFast(() => decodeTiff(huge), /exceeds/);
    // Self-referencing IFD chain must not loop forever.
    const loop = buildTiff([{ entries: tiffEntries({ width: 2, height: 2, bps: 8, spp: 1, photometric: 1 }), chunks: [new Uint8Array(4)] }]);
    const ifdOff = new DataView(loop.buffer).getUint32(4, true);
    const n = new DataView(loop.buffer).getUint16(ifdOff, true);
    new DataView(loop.buffer).setUint32(ifdOff + 2 + n * 12, ifdOff, true);
    expect(decodeTiff(loop).info.pages).toBe(1);
  });
});

// ===========================================================================
// JPEG
// ===========================================================================

describe('JPEG decoder', () => {
  it('decodes baseline greyscale (smooth gradient, flat block exact-ish)', () => {
    const w = 40;
    const h = 24;
    const plane = greyPlane(w, h);
    for (let y = 8; y < 16; y++) for (let x = 8; x < 16; x++) plane[y * w + x] = 77;
    const img = decodeJpeg(encodeJpeg(w, h, [{ id: 1, h: 1, v: 1, tq: 0, plane }], { jfif: true }));
    expect(img.width).toBe(w);
    expect(img.height).toBe(h);
    let sum = 0;
    for (let i = 0; i < w * h; i++) {
      sum += Math.abs(img.rgba[i * 4] - plane[i]);
      expect(img.rgba[i * 4 + 1]).toBe(img.rgba[i * 4]);
      expect(img.rgba[i * 4 + 3]).toBe(255);
    }
    expect(sum / (w * h)).toBeLessThan(2.5);
    expect(Math.abs(img.rgba[(12 * w + 12) * 4] - 77)).toBeLessThanOrEqual(1);
  });

  it('decodes baseline YCbCr at 4:4:4, 4:2:2, 4:2:0 and 4:1:1 with odd sizes', () => {
    for (const sampling of ['444', '422', '420', '411'] as const) {
      for (const [w, h] of [
        [64, 48],
        [37, 29],
        [5, 3],
      ]) {
        const rgba = smoothRgba(w, h);
        const img = decodeJpeg(encodeRgbJpeg(rgba, w, h, sampling));
        expect(img.width).toBe(w);
        expect(img.height).toBe(h);
        // A 5×3 image with a ~55-levels-per-pixel gradient loses real detail to chroma subsampling
        // (libjpeg shows the same error on these bytes); larger images must be close to the source.
        expect(meanAbsDiff(img.rgba, rgba)).toBeLessThan(w < 8 ? 20 : 6);
      }
    }
    // Flat colour is reproduced (almost) exactly.
    const flat = new Uint8Array(24 * 16 * 4);
    for (let i = 0; i < flat.length; i += 4) flat.set([200, 40, 90, 255], i);
    const img = decodeJpeg(encodeRgbJpeg(flat, 24, 16, '420'));
    expect(maxAbsDiff(img.rgba, flat)).toBeLessThanOrEqual(2);
  });

  it('honours restart intervals (identical pixels to the same image without restarts)', () => {
    const w = 53;
    const h = 37;
    const rgba = smoothRgba(w, h);
    const plain = decodeJpeg(encodeRgbJpeg(rgba, w, h, '420'));
    for (const ri of [1, 3, 7]) {
      const bytes = encodeRgbJpeg(rgba, w, h, '420', { restartInterval: ri });
      expect(bytes.some((b, i) => b === 0xff && bytes[i + 1] === 0xd0)).toBe(true);
      expect(Array.from(decodeJpeg(bytes).rgba)).toEqual(Array.from(plain.rgba));
    }
  });

  it('decodes progressive JPEGs (spectral selection + successive approximation) identically to baseline', () => {
    for (const sampling of ['420', '444'] as const) {
      const w = 45;
      const h = 33;
      const rgba = smoothRgba(w, h);
      const r = rng(11);
      for (let i = 0; i < rgba.length; i += 4) rgba[i] = Math.min(255, rgba[i] + Math.floor(r() * 40)); // texture → many AC coefs
      const base = decodeJpeg(encodeRgbJpeg(rgba, w, h, sampling));
      const progBytes = encodeRgbJpeg(rgba, w, h, sampling, { progressive: true });
      expect(progBytes[progBytes.indexOf(0xc2, 2) - 1]).toBe(0xff); // SOF2 present
      const prog = decodeJpeg(progBytes);
      expect(Array.from(prog.rgba)).toEqual(Array.from(base.rgba));
      expect(meanAbsDiff(prog.rgba, rgba)).toBeLessThan(8);
      // … also with restart intervals (EOB runs are flushed at each restart).
      const progRst = decodeJpeg(encodeRgbJpeg(rgba, w, h, sampling, { progressive: true, restartInterval: 2 }));
      expect(Array.from(progRst.rgba)).toEqual(Array.from(base.rgba));
    }
    // Progressive greyscale.
    const plane = greyPlane(30, 20);
    const g1 = decodeJpeg(encodeJpeg(30, 20, [{ id: 1, h: 1, v: 1, tq: 0, plane }]));
    const g2 = decodeJpeg(encodeJpeg(30, 20, [{ id: 1, h: 1, v: 1, tq: 0, plane }], { progressive: true }));
    expect(Array.from(g2.rgba)).toEqual(Array.from(g1.rgba));
  });

  it('reports the EXIF orientation without rotating', () => {
    const rgba = smoothRgba(16, 8);
    const img = decodeJpeg(encodeRgbJpeg(rgba, 16, 8, '444', { orientation: 6 }));
    expect(img.orientation).toBe(6);
    expect(img.width).toBe(16);
    expect(decodeJpeg(encodeRgbJpeg(rgba, 16, 8, '444')).orientation).toBeUndefined();
  });

  it('handles RGB (Adobe transform 0) and inverted Adobe CMYK', () => {
    const w = 16;
    const h = 16;
    const rgba = smoothRgba(w, h);
    const planes = [0, 1, 2].map((c) => Uint8Array.from({ length: w * h }, (_, i) => rgba[i * 4 + c]));
    const rgb = decodeJpeg(
      encodeJpeg(
        w,
        h,
        planes.map((plane, i) => ({ id: 0x52 + i, h: 1, v: 1, tq: 0, plane })),
        { adobeTransform: 0 },
      ),
    );
    expect(meanAbsDiff(rgb.rgba, rgba)).toBeLessThan(3);

    // Adobe CMYK stores 255 − ink. Pure cyan-ish ink with 20 % black.
    const cmykStored = [255 - 200, 255 - 0, 255 - 50, 255 - 51].map((v) => new Uint8Array(w * h).fill(v));
    const cmyk = decodeJpeg(
      encodeJpeg(
        w,
        h,
        cmykStored.map((plane, i) => ({ id: i + 1, h: 1, v: 1, tq: 0, plane })),
        { adobeTransform: 0 },
      ),
    );
    const expected = [55, 255, 205].map((c) => Math.round((c * 204) / 255));
    for (let c = 0; c < 3; c++) expect(Math.abs(cmyk.rgba[c] - expected[c])).toBeLessThanOrEqual(2);
  });

  it('rejects arithmetic-coded, 12-bit, truncated and corrupt JPEGs quickly', () => {
    const rgba = smoothRgba(32, 32);
    const good = encodeRgbJpeg(rgba, 32, 32, '420');
    expectThrowsFast(() => decodeJpeg(encodeRgbJpeg(rgba, 32, 32, '420', { sofMarker: 0xc9 })), /arithmetic/);
    expectThrowsFast(() => decodeJpeg(encodeRgbJpeg(rgba, 32, 32, '420', { precision: 12 })), /12-bit/);
    expectThrowsFast(() => decodeJpeg(good.subarray(0, Math.floor(good.length * 0.6))), /truncated|corrupt/);
    expectThrowsFast(() => decodeJpeg(good.subarray(0, 200)), /truncated|corrupt/);
    expectThrowsFast(() => decodeJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), /frame/);
    // A huge SOF with no data behind it is rejected before allocating.
    const hugeSof = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0x30, 0x00, 0x30, 0x00, 1, 1, 0x11, 0, 0xff, 0xd9]);
    expectThrowsFast(() => decodeJpeg(hugeSof), /truncated/);
    const progressive = encodeRgbJpeg(rgba, 32, 32, '420', { progressive: true });
    expectThrowsFast(() => decodeJpeg(progressive.subarray(0, Math.floor(progressive.length * 0.5))));
  });
});

// ===========================================================================
// Robustness: random corruption never hangs or throws non-Errors
// ===========================================================================

describe('decoder robustness (fuzz)', () => {
  const fixtures: Array<[string, Uint8Array]> = [
    ['png', buildPng({ width: 21, height: 13, colorType: 6, bitDepth: 8, samples: Array.from({ length: 21 * 13 * 4 }, (_, i) => (i * 7) & 255), interlace: true })],
    ['jpeg', encodeRgbJpeg(smoothRgba(40, 24), 40, 24, '420', { restartInterval: 2 })],
    ['jpeg-progressive', encodeRgbJpeg(smoothRgba(40, 24), 40, 24, '420', { progressive: true })],
    ['tiff', encodeRgbaToTiff(30, 20, smoothRgba(30, 20), { compression: 'deflate' })],
  ];
  for (const [name, bytes] of fixtures) {
    it(`survives corrupted ${name} input`, () => {
      const r = rng(name.length * 977);
      const t0 = Date.now();
      for (let iter = 0; iter < 150; iter++) {
        let b = bytes.slice();
        const mode = iter % 3;
        if (mode === 0) b = b.subarray(0, Math.floor(r() * b.length));
        else {
          const flips = 1 + Math.floor(r() * 4);
          for (let k = 0; k < flips; k++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
        }
        try {
          const img = decodeImage(b);
          expect(img.rgba.length).toBe(img.width * img.height * 4);
        } catch (e) {
          expect(e).toBeInstanceOf(Error);
        }
      }
      expect(Date.now() - t0).toBeLessThan(15000);
    });
  }
});

// ===========================================================================
// Sniffing, header probing, dispatch
// ===========================================================================

describe('sniffImageType / readImageInfo / decodeImage', () => {
  const png = encodeRgbaToPng(7, 5, smoothRgba(7, 5));
  const jpeg = encodeRgbJpeg(smoothRgba(33, 17), 33, 17, '420', { progressive: true });
  const tiff = encodeRgbaToTiff(9, 4, smoothRgba(9, 4));
  const text = (s: string) => new Uint8Array(ascii(s));

  it('identifies formats by magic number / leading markup', () => {
    expect(sniffImageType(png)).toBe('png');
    expect(sniffImageType(jpeg)).toBe('jpeg');
    expect(sniffImageType(tiff)).toBe('tiff');
    expect(sniffImageType(new Uint8Array([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]))).toBe('tiff');
    expect(sniffImageType(text('GIF89a\x01\x00\x01\x00'))).toBe('gif');
    expect(sniffImageType(text('RIFF\x00\x00\x00\x00WEBPVP8 '))).toBe('webp');
    const bmp = new Uint8Array(54);
    bmp.set([0x42, 0x4d]);
    bmp[14] = 40;
    expect(sniffImageType(bmp)).toBe('bmp');
    expect(sniffImageType(text('%PDF-1.7\n%âãÏÓ'))).toBe('pdf');
    expect(sniffImageType(text('%!PS-Adobe-3.0 EPSF-3.0\n'))).toBe('eps');
    expect(sniffImageType(new Uint8Array([0xc5, 0xd0, 0xd3, 0xc6, 0, 0, 0, 0]))).toBe('eps');
    expect(sniffImageType(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
    expect(
      sniffImageType(
        text(
          '\ufeff  <?xml version="1.0" encoding="UTF-8"?>\n<!-- Generator: Adobe Illustrator -->\n' +
            '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [\n<!ENTITY ns "x">\n]>\n<svg\n version="1.1">',
        ),
      ),
    ).toBe(null); // the U+FEFF here is a single (invalid) byte, not a UTF-8 BOM
    expect(
      sniffImageType(
        concat([
          [0xef, 0xbb, 0xbf],
          text(
            '<?xml version="1.0"?>\n<!-- Generator: Adobe Illustrator -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x" [\n<!ENTITY ns "x">\n]>\n<svg\n version="1.1">',
          ),
        ]),
      ),
    ).toBe('svg');
    expect(sniffImageType(text('<html><svg></svg></html>'))).toBe(null);
    expect(sniffImageType(text('<svgfoo>'))).toBe(null);
    expect(sniffImageType(text('hello world'))).toBe(null);
    expect(sniffImageType(new Uint8Array(0))).toBe(null);
  });

  it('reads dimensions from headers only', () => {
    expect(readImageInfo(png)).toEqual({ type: 'png', width: 7, height: 5 });
    expect(readImageInfo(jpeg)).toEqual({ type: 'jpeg', width: 33, height: 17 });
    expect(readImageInfo(tiff)).toEqual({ type: 'tiff', width: 9, height: 4 });
    expect(readImageInfo(text('GIF89a\x0a\x00\x14\x00'))).toEqual({ type: 'gif', width: 10, height: 20 });
    const webp = new Uint8Array(30);
    webp.set(ascii('RIFF'), 0);
    webp.set(ascii('WEBPVP8X'), 8);
    webp.set([99, 0, 0, 49, 0, 0], 24);
    expect(readImageInfo(webp)).toEqual({ type: 'webp', width: 100, height: 50 });
    expect(readImageInfo(text('<svg width="10" height="10"/>'))).toBeNull();
    expect(readImageInfo(text('nonsense'))).toBeNull();
    // Header-only: a JPEG cut right after its SOF still reports its size.
    const sof = jpeg.indexOf(0xc2, 2);
    expect(readImageInfo(jpeg.subarray(0, sof + 12))).toEqual({ type: 'jpeg', width: 33, height: 17 });
  });

  it('dispatches decodeImage by type and explains unsupported inputs', () => {
    expect(decodeImage(png).width).toBe(7);
    expect(decodeImage(jpeg).height).toBe(17);
    expect(decodeImage(tiff).width).toBe(9);
    expectThrowsFast(() => decodeImage(text('<svg xmlns="http://www.w3.org/2000/svg"/>')), /vector/);
    expectThrowsFast(() => decodeImage(text('%PDF-1.4')), /vector/);
    expectThrowsFast(() => decodeImage(text('GIF89a\x01\x00\x01\x00')), /GIF.*not supported/);
    expectThrowsFast(() => decodeImage(text('garbage!')), /Unrecognised/);
  });
});

// ===========================================================================
// base64 / data URIs
// ===========================================================================

describe('base64 and data URIs', () => {
  it('matches Buffer for every length and round-trips', () => {
    const r = rng(5);
    for (let n = 0; n < 70; n++) {
      const bytes = new Uint8Array(n).map(() => Math.floor(r() * 256));
      const b64 = bytesToBase64(bytes);
      expect(b64).toBe(Buffer.from(bytes).toString('base64'));
      expect(Array.from(base64ToBytes(b64))).toEqual(Array.from(bytes));
    }
  });

  it('ignores whitespace, accepts URL-safe and unpadded input, rejects junk', () => {
    expect(Array.from(base64ToBytes(' SGVs\nbG8g\r\n d29y bGQ= '))).toEqual(ascii('Hello world'));
    expect(Array.from(base64ToBytes('-_8'))).toEqual([0xfb, 0xff]);
    expect(Array.from(base64ToBytes('SGk'))).toEqual(ascii('Hi'));
    expect(() => base64ToBytes('SGk*')).toThrow(/invalid character/);
    expect(() => base64ToBytes('S')).toThrow(/truncated/);
  });

  it('is fast on large payloads', () => {
    const big = new Uint8Array(8 * 1024 * 1024).map((_, i) => (i * 31) & 255);
    const t0 = Date.now();
    const b64 = bytesToBase64(big);
    const back = base64ToBytes(b64);
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(back.length).toBe(big.length);
    expect(b64.slice(0, 1000)).toBe(Buffer.from(big.subarray(0, 750)).toString('base64'));
    expect(back[123457]).toBe(big[123457]);
  });

  it('parses base64 and percent-encoded data URIs', () => {
    const png = encodeRgbaToPng(2, 2, smoothRgba(2, 2));
    const uri = toDataUri('image/png', png);
    expect(uri.startsWith('data:image/png;base64,iVBOR')).toBe(true);
    const parsed = parseDataUri(uri)!;
    expect(parsed.mimeType).toBe('image/png');
    expect(Array.from(parsed.bytes)).toEqual(Array.from(png));
    expect(decodeImage(parsed.bytes).width).toBe(2);

    const svg = parseDataUri('data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E')!;
    expect(svg.mimeType).toBe('image/svg+xml');
    expect(String.fromCharCode(...svg.bytes)).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(sniffImageType(svg.bytes)).toBe('svg');

    expect(Array.from(parseDataUri('data:,caf%C3%A9 µ')!.bytes)).toEqual([...ascii('caf'), 0xc3, 0xa9, 0x20, 0xc2, 0xb5]);
    expect(parseDataUri('data:,x')!.mimeType).toBe('text/plain');
    expect(Array.from(parseDataUri('DATA:image/png;BASE64,AAEC%3D')!.bytes)).toEqual([0, 1, 2]);
    expect(parseDataUri('data:image/png;base64,***')).toBeNull();
    expect(parseDataUri('https://example.com/a.png')).toBeNull();
    expect(parseDataUri('data:image/png;base64')).toBeNull();
  });
});
