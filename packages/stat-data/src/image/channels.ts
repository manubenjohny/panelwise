/**
 * Fluorescence channels: lossless 8/16-bit greyscale storage, pseudocolour merge (additive, as
 * ImageJ's composite view), single-channel renders, ImageJ-style automatic display range,
 * max-intensity projection and a colour-vision check.
 *
 * Display mapping is linear between a channel's min and max (no gamma), so the figure can say
 * exactly how each channel was shown.
 */
import { unzlibSync, zlibSync } from 'fflate';
import { makePngChunk } from '../export/raster.js';
import { assertImageDimensions, readU32BE } from './common.js';
import { unfilter } from './png.js';
import { decodePng } from './png.js';

export type ChannelSamples = Uint8Array | Uint16Array;

export interface GreyImage {
  width: number;
  height: number;
  data: ChannelSamples;
  bitDepth: 8 | 16;
}

export interface ChannelLayer {
  data: ChannelSamples;
  /** `#RRGGBB`: colour of values at or above `max`. */
  color: string;
  min: number;
  max: number;
}

export function channelTop(bitDepth: 8 | 16): number {
  return bitDepth === 16 ? 65535 : 255;
}

function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim()) ?? /^#?([0-9a-f]{3})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function u32(v: number): Uint8Array {
  return new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}

function pngFile(width: number, height: number, bitDepth: number, colourType: number, raw: Uint8Array, level: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  ihdr.set(u32(width), 0);
  ihdr.set(u32(height), 4);
  ihdr[8] = bitDepth;
  ihdr[9] = colourType;
  const chunks = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', zlibSync(raw, { level: level as 1 })),
    makePngChunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(chunks.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** Filter each row with Sub or Up, whichever looks smaller (good for smooth microscopy data). */
function filterRows(rows: Uint8Array, rowBytes: number, height: number, bpp: number): Uint8Array {
  const out = new Uint8Array((rowBytes + 1) * height);
  const sub = new Uint8Array(rowBytes);
  const up = new Uint8Array(rowBytes);
  for (let y = 0; y < height; y++) {
    const r = y * rowBytes;
    let sSub = 0;
    let sUp = 0;
    for (let i = 0; i < rowBytes; i++) {
      const v = rows[r + i];
      const a = i >= bpp ? rows[r + i - bpp] : 0;
      const b = y > 0 ? rows[r - rowBytes + i] : 0;
      sub[i] = (v - a) & 255;
      up[i] = (v - b) & 255;
      sSub += sub[i] < 128 ? sub[i] : 256 - sub[i];
      sUp += up[i] < 128 ? up[i] : 256 - up[i];
    }
    const o = y * (rowBytes + 1);
    if (sUp < sSub) {
      out[o] = 2;
      out.set(up, o + 1);
    } else {
      out[o] = 1;
      out.set(sub, o + 1);
    }
  }
  return out;
}

/** Lossless greyscale PNG at 8 or 16 bits per pixel. */
export function encodeGreyPng(img: GreyImage): Uint8Array {
  const { width, height, data, bitDepth } = img;
  const bpp = bitDepth === 16 ? 2 : 1;
  const rowBytes = width * bpp;
  let rows: Uint8Array;
  if (bitDepth === 16) {
    rows = new Uint8Array(width * height * 2);
    for (let i = 0, o = 0; i < width * height; i++, o += 2) {
      const v = data[i];
      rows[o] = v >>> 8;
      rows[o + 1] = v & 255;
    }
  } else {
    rows = data instanceof Uint8Array ? data : Uint8Array.from(data);
  }
  return pngFile(width, height, bitDepth, 0, filterRows(rows, rowBytes, height, bpp), 6);
}

/** 8-bit RGB PNG (no alpha) from RGBA pixels. Fast settings: used for pictures re-made on every change. */
export function encodeRgbPng(width: number, height: number, rgba: Uint8Array, level = 4): Uint8Array {
  const rows = new Uint8Array(width * height * 3);
  for (let i = 0, o = 0, p = 0; i < width * height; i++, o += 3, p += 4) {
    rows[o] = rgba[p];
    rows[o + 1] = rgba[p + 1];
    rows[o + 2] = rgba[p + 2];
  }
  return pngFile(width, height, 8, 2, filterRows(rows, width * 3, height, 3), level);
}

export interface PngSamples {
  width: number;
  height: number;
  channels: ChannelSamples[];
  bitDepth: 8 | 16;
  /** True when the channels are red, green and blue. */
  rgb: boolean;
}

/**
 * Decode a PNG to raw channels at full bit depth (greyscale or RGB, with or without alpha,
 * not interlaced). Other PNGs (palette, low bit depths, interlaced) are read as 8-bit RGB.
 */
export function decodePngSamples(bytes: Uint8Array): PngSamples {
  let pos = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let type = -1;
  let interlace = 0;
  const idat: Uint8Array[] = [];
  while (pos + 8 <= bytes.length) {
    const len = readU32BE(bytes, pos);
    const t = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (t === 'IHDR') {
      width = readU32BE(data, 0);
      height = readU32BE(data, 4);
      depth = data[8];
      type = data[9];
      interlace = data[12];
    } else if (t === 'IDAT') idat.push(data);
    else if (t === 'IEND') break;
    pos += 12 + len;
  }
  const direct = (depth === 8 || depth === 16) && (type === 0 || type === 2 || type === 4 || type === 6) && interlace === 0;
  if (!direct) {
    const d = decodePng(bytes);
    return splitRgba(d.width, d.height, d.rgba);
  }
  assertImageDimensions('PNG', width, height);
  const spp = type === 0 ? 1 : type === 4 ? 2 : type === 2 ? 3 : 4;
  const bps = depth / 8;
  const bpp = spp * bps;
  const rowBytes = width * bpp;
  const total = idat.reduce((s, c) => s + c.length, 0);
  const compressed = new Uint8Array(total);
  let o = 0;
  for (const c of idat) {
    compressed.set(c, o);
    o += c.length;
  }
  const raw = unzlibSync(compressed, { out: new Uint8Array((rowBytes + 1) * height) });
  unfilter(raw, 0, rowBytes, height, bpp);
  const nColour = type === 0 || type === 4 ? 1 : 3;
  const channels: ChannelSamples[] = [];
  for (let c = 0; c < nColour; c++) channels.push(depth === 16 ? new Uint16Array(width * height) : new Uint8Array(width * height));
  for (let y = 0; y < height; y++) {
    const r = y * (rowBytes + 1) + 1;
    for (let x = 0; x < width; x++) {
      const p = r + x * bpp;
      const i = y * width + x;
      for (let c = 0; c < nColour; c++) {
        channels[c][i] = depth === 16 ? (raw[p + c * 2] << 8) | raw[p + c * 2 + 1] : raw[p + c];
      }
    }
  }
  if (nColour === 3 && isGrey(channels)) return { width, height, channels: [channels[0]], bitDepth: depth as 8 | 16, rgb: false };
  return { width, height, channels, bitDepth: depth as 8 | 16, rgb: nColour === 3 };
}

function isGrey(ch: ChannelSamples[]): boolean {
  const [r, g, b] = ch;
  for (let i = 0; i < r.length; i++) if (r[i] !== g[i] || r[i] !== b[i]) return false;
  return true;
}

/** Split 8-bit RGBA pixels into channels (one channel when the picture is grey). */
export function splitRgba(width: number, height: number, rgba: Uint8Array): PngSamples {
  const n = width * height;
  const ch = [0, 1, 2].map((c) => {
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + c];
    return a;
  });
  if (isGrey(ch)) return { width, height, channels: [ch[0]], bitDepth: 8, rgb: false };
  return { width, height, channels: ch, bitDepth: 8, rgb: true };
}

export interface ChannelStats {
  /** Lowest and highest value in the data. */
  dataMin: number;
  dataMax: number;
  /** 256 bins from dataMin to dataMax (inclusive). */
  bins: Uint32Array;
}

export function channelStats(data: ChannelSamples): ChannelStats {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo === Infinity) {
    lo = 0;
    hi = 0;
  }
  const bins = new Uint32Array(256);
  const span = hi - lo + 1;
  for (let i = 0; i < data.length; i++) bins[Math.min(255, Math.floor(((data[i] - lo) * 256) / span))]++;
  return { dataMin: lo, dataMax: hi, bins };
}

/**
 * Automatic display range as ImageJ's "Auto" (Enhance Contrast): `saturatedPct` of the pixels,
 * split evenly between the dark and bright ends, are allowed to saturate. Default 0.35 %.
 */
export function autoChannelRange(data: ChannelSamples, saturatedPct = 0.35): { min: number; max: number } {
  const size = data instanceof Uint16Array ? 65536 : 256;
  const hist = new Uint32Array(size);
  for (let i = 0; i < data.length; i++) hist[data[i]]++;
  const threshold = (data.length * saturatedPct) / 200;
  let lo = 0;
  let count = 0;
  for (; lo < size - 1; lo++) {
    count += hist[lo];
    if (count > threshold) break;
  }
  let hi = size - 1;
  count = 0;
  for (; hi > 0; hi--) {
    count += hist[hi];
    if (count > threshold) break;
  }
  if (hi <= lo) {
    const s = channelStats(data);
    return { min: s.dataMin, max: Math.max(s.dataMax, s.dataMin + 1) };
  }
  return { min: lo, max: hi };
}

function rampLut(size: number, min: number, max: number, peak: number): Uint8Array {
  const lut = new Uint8Array(size);
  const span = max - min;
  for (let v = 0; v < size; v++) {
    const t = span > 0 ? (v - min) / span : v > min ? 1 : 0;
    lut[v] = t <= 0 ? 0 : t >= 1 ? peak : Math.round(t * peak);
  }
  return lut;
}

/**
 * Pseudocolour merge: each channel goes linearly from black at `min` to its colour at `max`,
 * and the channels are added (clipped at full brightness), as in ImageJ's composite view.
 */
export function mergeChannelsRgba(width: number, height: number, layers: ChannelLayer[]): Uint8Array {
  const n = width * height;
  const r = new Uint16Array(n);
  const g = new Uint16Array(n);
  const b = new Uint16Array(n);
  for (const layer of layers) {
    const [cr, cg, cb] = hexRgb(layer.color);
    const size = layer.data instanceof Uint16Array ? 65536 : 256;
    const lr = rampLut(size, layer.min, layer.max, cr);
    const lg = rampLut(size, layer.min, layer.max, cg);
    const lb = rampLut(size, layer.min, layer.max, cb);
    const d = layer.data;
    for (let i = 0; i < n; i++) {
      const v = d[i];
      r[i] += lr[v];
      g[i] += lg[v];
      b[i] += lb[v];
    }
  }
  const out = new Uint8Array(n * 4);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    out[o] = r[i] > 255 ? 255 : r[i];
    out[o + 1] = g[i] > 255 ? 255 : g[i];
    out[o + 2] = b[i] > 255 ? 255 : b[i];
    out[o + 3] = 255;
  }
  return out;
}

/** One channel on its own: grey, in its colour, or inverted (dark on white). */
export function singleChannelRgba(width: number, height: number, layer: ChannelLayer, mode: 'grey' | 'colour' | 'inverted'): Uint8Array {
  if (mode === 'colour') return mergeChannelsRgba(width, height, [layer]);
  const size = layer.data instanceof Uint16Array ? 65536 : 256;
  const lut = rampLut(size, layer.min, layer.max, 255);
  const out = new Uint8Array(width * height * 4);
  const d = layer.data;
  for (let i = 0, o = 0; i < width * height; i++, o += 4) {
    const v = mode === 'inverted' ? 255 - lut[d[i]] : lut[d[i]];
    out[o] = v;
    out[o + 1] = v;
    out[o + 2] = v;
    out[o + 3] = 255;
  }
  return out;
}

/** Brightest value at each pixel across planes (z-stack → one picture). */
export function maxProjection(planes: ChannelSamples[]): ChannelSamples {
  const out = planes[0] instanceof Uint16Array ? new Uint16Array(planes[0].length) : new Uint8Array(planes[0].length);
  for (const p of planes) for (let i = 0; i < out.length; i++) if (p[i] > out[i]) out[i] = p[i];
  return out;
}

export type ColourVision = 'deuteranopia' | 'protanopia' | 'tritanopia';

// Machado, Oliveira & Fernandes (2009), severity 1.0, applied in linear RGB.
const CVD: Record<ColourVision, number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};

/** How an RGBA picture looks with a colour-vision deficiency. */
export function simulateColourVision(rgba: Uint8Array, kind: ColourVision): Uint8Array {
  const toLin = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    toLin[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  const toSrgb = (l: number) => {
    const c = l <= 0 ? 0 : l >= 1 ? 1 : l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
    return Math.round(c * 255);
  };
  const m = CVD[kind];
  const out = new Uint8Array(rgba.length);
  const cache = new Map<number, number>();
  for (let o = 0; o < rgba.length; o += 4) {
    const key = (rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2];
    let v = cache.get(key);
    if (v === undefined) {
      const r = toLin[rgba[o]];
      const g = toLin[rgba[o + 1]];
      const b = toLin[rgba[o + 2]];
      v = (toSrgb(m[0] * r + m[1] * g + m[2] * b) << 16) | (toSrgb(m[3] * r + m[4] * g + m[5] * b) << 8) | toSrgb(m[6] * r + m[7] * g + m[8] * b);
      if (cache.size < 1 << 18) cache.set(key, v);
    }
    out[o] = v >>> 16;
    out[o + 1] = (v >>> 8) & 255;
    out[o + 2] = v & 255;
    out[o + 3] = rgba[o + 3];
  }
  return out;
}
