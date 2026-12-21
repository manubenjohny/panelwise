/**
 * Heatmaps: colour maps, the colour bar, and the colour grid itself as a lossless image.
 *
 * A heatmap of recordings has thousands of cells, so it is drawn as one picture (an indexed
 * PNG, one pixel per time bin and a few per row, so rows stay sharp when scaled) inside the
 * otherwise vector figure, the way journals expect. The colour bar, labels and axes stay vector.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { HeatmapColourMap } from '../schema/trace-types.js';
import { bytesToBase64 } from '../traces/samples.js';
import { estimateTextWidthMm, type PlotBoxMm, type TypographySpec } from './layout.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument, type SceneImageNode } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

const STOPS: Record<HeatmapColourMap, readonly string[]> = {
  viridis: ['#440154', '#472D7B', '#3B528B', '#2C728E', '#21918C', '#28AE80', '#5EC962', '#ADDC30', '#FDE725'],
  magma: ['#000004', '#1C1044', '#4F127B', '#812581', '#B5367A', '#E55064', '#FB8761', '#FEC287', '#FCFDBF'],
  inferno: ['#000004', '#1B0C41', '#4A0C6B', '#781C6D', '#A52C60', '#CF4446', '#ED6925', '#FB9B06', '#F7D13D', '#FCFFA4'],
  cividis: ['#00224E', '#123570', '#3B496C', '#575D6D', '#707173', '#8A8779', '#A69D75', '#C4B56C', '#E4CF5B', '#FEE838'],
  greys: ['#FFFFFF', '#D9D9D9', '#969696', '#525252', '#000000'],
  blue_white_red: ['#2166AC', '#4393C3', '#92C5DE', '#D1E5F0', '#F7F7F7', '#FDDBC7', '#F4A582', '#D6604D', '#B2182B'],
};

export const HEATMAP_COLOUR_MAPS: ReadonlyArray<{ id: HeatmapColourMap; label: string }> = [
  { id: 'viridis', label: 'Viridis' },
  { id: 'magma', label: 'Magma' },
  { id: 'inferno', label: 'Inferno' },
  { id: 'cividis', label: 'Cividis (colour-blind safe)' },
  { id: 'greys', label: 'Greys' },
  { id: 'blue_white_red', label: 'Blue–white–red (around zero)' },
];

/** Maps whose middle means "no change", so their limits are set symmetrically around zero. */
export function isDivergingMap(map: HeatmapColourMap): boolean {
  return map === 'blue_white_red';
}

function hexRgb(h: string): [number, number, number] {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** Colour at t ∈ [0, 1] along a map (r, g, b), interpolated between its stops. */
export function heatmapRgb(map: HeatmapColourMap, t: number): [number, number, number] {
  const stops = (STOPS[map] ?? STOPS.viridis).map(hexRgb);
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(x));
  const f = x - k;
  return [0, 1, 2].map((c) => Math.round(stops[k]![c]! + (stops[k + 1]![c]! - stops[k]![c]!) * f)) as [number, number, number];
}

/** Colour of a position t ∈ [0, 1] along a map, as `#RRGGBB`. */
export function heatmapColour(map: HeatmapColourMap, t: number): string {
  return `#${heatmapRgb(map, t).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

/** Whether text on this colour should be white. */
export function heatmapColourIsDark(map: HeatmapColourMap, t: number): boolean {
  const [r, g, b] = heatmapRgb(map, t);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 120;
}

/**
 * Colour limits: the ones given, else the 1st–99th percentile of the values (so a few outliers
 * do not wash out the rest); around zero for a diverging map.
 */
export function heatmapLimits(
  values: Iterable<number>,
  map: HeatmapColourMap,
  min?: number | null,
  max?: number | null,
): { min: number; max: number } {
  const finite: number[] = [];
  for (const v of values) if (Number.isFinite(v)) finite.push(v);
  finite.sort((a, b) => a - b);
  const q = (p: number) => (finite.length ? finite[Math.min(finite.length - 1, Math.max(0, Math.round(p * (finite.length - 1))))]! : 0);
  let lo = typeof min === 'number' && Number.isFinite(min) ? min : q(0.01);
  let hi = typeof max === 'number' && Number.isFinite(max) ? max : q(0.99);
  if (isDivergingMap(map) && (min == null || max == null)) {
    const m = Math.max(Math.abs(lo), Math.abs(hi)) || 1;
    if (min == null) lo = -m;
    if (max == null) hi = m;
  }
  if (!(hi > lo)) {
    const c = Number.isFinite(lo) ? lo : 0;
    lo = c - 0.5;
    hi = c + 0.5;
  }
  return { min: lo, max: hi };
}

// ---------------------------------------------------------------------------
// The colour grid as an indexed PNG (lossless; no dependencies)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

class BitWriter {
  private buf: Uint8Array;
  private pos = 0;
  private cur = 0;
  private n = 0;
  constructor(size: number) {
    this.buf = new Uint8Array(Math.max(64, size));
  }
  private push(byte: number): void {
    if (this.pos >= this.buf.length) {
      const next = new Uint8Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    this.buf[this.pos++] = byte;
  }
  /** `count` bits of `value`, least significant first. */
  bits(value: number, count: number): void {
    for (let i = 0; i < count; i++) {
      this.cur |= ((value >>> i) & 1) << this.n;
      if (++this.n === 8) {
        this.push(this.cur);
        this.cur = 0;
        this.n = 0;
      }
    }
  }
  /** A Huffman code, most significant bit first. */
  code(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i--) this.bits((value >>> i) & 1, 1);
  }
  finish(): Uint8Array {
    if (this.n > 0) this.push(this.cur);
    this.cur = 0;
    this.n = 0;
    return this.buf.slice(0, this.pos);
  }
}

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];

function writeLiteral(w: BitWriter, v: number): void {
  if (v < 144) w.code(0x30 + v, 8);
  else if (v < 256) w.code(0x190 + v - 144, 9);
  else if (v < 280) w.code(v - 256, 7);
  else w.code(0xc0 + v - 280, 8);
}

/**
 * Deflate (one fixed-Huffman block) with runs of a repeated byte as back-references, which is
 * what a heatmap grid with repeated rows ("up" filter → zeros) and flat stretches needs.
 */
export function deflateRuns(data: Uint8Array): Uint8Array {
  const w = new BitWriter(data.length + 64);
  w.bits(1, 1); // final block
  w.bits(1, 2); // fixed Huffman
  let i = 0;
  while (i < data.length) {
    writeLiteral(w, data[i]!);
    i += 1;
    // The bytes after it that repeat it: copies of the previous byte (distance 1), 258 at a time.
    for (;;) {
      let run = 0;
      while (i + run < data.length && data[i + run] === data[i - 1] && run < 258) run++;
      if (run < 3) break;
      let k = LEN_BASE.length - 1;
      while (LEN_BASE[k]! > run) k--;
      writeLiteral(w, 257 + k);
      if (LEN_EXTRA[k]! > 0) w.bits(run - LEN_BASE[k]!, LEN_EXTRA[k]!);
      w.code(0, 5); // distance code 0 = 1 byte back
      i += run;
    }
  }
  writeLiteral(w, 256);
  return w.finish();
}

function adler32(data: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < data.length; i++) {
    a = (a + data[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function u32(v: number): number[] {
  return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
}

function chunk(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + body.length);
  out.set(u32(body.length), 0);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  out.set(u32(crc32(out, 4, 8 + body.length)), 8 + body.length);
  return out;
}

/**
 * An 8-bit indexed PNG. `rows` are colour indices, one array per distinct row; each is written
 * `repeat[r]` times (identical rows cost almost nothing).
 */
export function encodeIndexedPng(width: number, rows: readonly Uint8Array[], repeat: readonly number[], palette: Uint8Array): Uint8Array {
  const height = repeat.reduce((s, k) => s + k, 0);
  const stride = width + 1;
  const raw = new Uint8Array(stride * height);
  let y = 0;
  rows.forEach((row, r) => {
    for (let k = 0; k < (repeat[r] ?? 1); k++, y++) {
      if (k === 0) {
        raw[y * stride] = 0; // filter: none
        raw.set(row.subarray(0, width), y * stride + 1);
      } else {
        raw[y * stride] = 2; // filter: up (the same row again → zeros)
      }
    }
  });
  const deflated = deflateRuns(raw);
  const zlib = new Uint8Array(2 + deflated.length + 4);
  zlib[0] = 0x78;
  zlib[1] = 0x01;
  zlib.set(deflated, 2);
  zlib.set(u32(adler32(raw)), 2 + deflated.length);
  const ihdr = new Uint8Array([...u32(width), ...u32(height), 8, 3, 0, 0, 0]);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('PLTE', palette.subarray(0, Math.min(768, palette.length - (palette.length % 3)))),
    chunk('IDAT', zlib),
    chunk('IEND', new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * The colour grid as an image node. `grid[r][c]` are values (NaN: no data, drawn in `missing`);
 * rows are repeated so each is at least ~0.1 mm tall at 300 dpi and stays crisp when scaled.
 */
export function heatmapImageNode(input: {
  grid: ReadonlyArray<ArrayLike<number>>;
  columns: number;
  box: PlotBoxMm;
  map: HeatmapColourMap;
  min: number;
  max: number;
  /** Colour for missing values. Default light grey. */
  missing?: string;
  id?: string;
}): SceneImageNode {
  const { grid, columns, box, map, min, max } = input;
  // Index 255 is kept for missing values; the map uses 0–254 (127 is exactly its middle).
  const palette = new Uint8Array(256 * 3);
  for (let i = 0; i < 255; i++) palette.set(heatmapRgb(map, i / 254), i * 3);
  const miss = hexRgb(input.missing ?? '#E4E4E7');
  palette.set(miss, 255 * 3);
  const span = max - min || 1;
  const rows = grid.map((vals) => {
    const row = new Uint8Array(columns);
    for (let c = 0; c < columns; c++) {
      const v = vals[c];
      row[c] = typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, (v - min) / span)) * 254) : 255;
    }
    return row;
  });
  const n = Math.max(1, rows.length);
  // ~12 px per mm (300 dpi) in height, at least 1 px per row, at most ~3000 px in all.
  const per = Math.max(1, Math.min(Math.ceil((box.height * 12) / n), Math.floor(3000 / n) || 1));
  const repeat = rows.map(() => per);
  const png = encodeIndexedPng(columns, rows.length ? rows : [new Uint8Array(columns).fill(255)], rows.length ? repeat : [1], palette);
  return {
    kind: 'image',
    id: input.id,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    href: `data:image/png;base64,${bytesToBase64(png)}`,
    mimeType: 'image/png',
    pixelWidth: columns,
    pixelHeight: rows.length ? per * rows.length : 1,
    dataAttr: { role: 'heatmap-grid' },
  };
}

/** Width the colour bar takes to the right of the plot (bar, ticks, labels, title). */
export function colourBarWidthMm(min: number, max: number, label: string, typo: TypographySpec): number {
  const pt = typo.tickLabelSizePt;
  const ticks = colourBarTicks(min, max);
  const tickW = maxOfAll(ticks.map((t) => estimateTextWidthMm(formatColourBarValue(t, ticks), pt)), 2);
  return 2.2 + 2.4 + 0.8 + tickW + (label ? pt * PT_TO_MM * 1.3 : 0);
}

function colourBarTicks(min: number, max: number): number[] {
  const span = max - min;
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 5) ?? mag * 10;
  const out: number[] = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out.length >= 2 ? out : [min, max];
}

function formatColourBarValue(v: number, ticks: number[]): string {
  const step = ticks.length > 1 ? Math.abs(ticks[1]! - ticks[0]!) : Math.abs(v) || 1;
  const dp = Math.max(0, Math.min(4, -Math.floor(Math.log10(step) + 1e-9)));
  return v.toFixed(dp).replace('-', '−');
}

/**
 * A vertical colour bar to the right of `box`: a smooth gradient (one image), a frame, ticks with
 * values, and the quantity written along it.
 */
export function renderColourBar(
  doc: SceneDocument,
  input: { box: PlotBoxMm; x: number; map: HeatmapColourMap; min: number; max: number; label: string; typo: TypographySpec; idPrefix?: string },
): void {
  const { box, x, map, min, max, label, typo } = input;
  const layer = getOrCreateLayer(doc, 'legend');
  const prefix = input.idPrefix ?? 'heatmap';
  const w = 2.4;
  const h = Math.max(6, Math.min(box.height, 40));
  const y = box.y + (box.height - h) / 2;
  const steps = 128;
  const grid = Array.from({ length: steps }, (_, i) => [1 - i / (steps - 1)]);
  const img = heatmapImageNode({ grid, columns: 1, box: { x, y, width: w, height: h }, map, min: 0, max: 1, id: `${prefix}-colourbar` });
  img.dataAttr = { role: 'heatmap-colourbar' };
  layer.nodes.push(img);
  layer.nodes.push({
    kind: 'rect',
    id: `${prefix}-colourbar-frame`,
    x,
    y,
    width: w,
    height: h,
    fill: 'none',
    stroke: typo.inkColor,
    strokeWidth: typo.axisLineWidthMm * 0.6,
  });
  const ticks = colourBarTicks(min, max);
  const pt = typo.tickLabelSizePt;
  let maxW = 0;
  for (const t of ticks) {
    const ty = y + h - ((t - min) / (max - min)) * h;
    layer.nodes.push({
      kind: 'line',
      x1: x + w,
      y1: ty,
      x2: x + w + 0.8,
      y2: ty,
      stroke: typo.inkColor,
      strokeWidth: typo.axisLineWidthMm * 0.6,
      strokeLinecap: 'butt',
    });
    const text = formatColourBarValue(t, ticks);
    maxW = Math.max(maxW, estimateTextWidthMm(text, pt));
    layer.nodes.push({
      kind: 'text',
      x: x + w + 1.3,
      y: ty,
      text,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'start',
      dominantBaseline: 'central',
      dataAttr: { role: 'heatmap-colourbar-tick' },
    });
  }
  if (label) {
    layer.nodes.push({
      kind: 'text',
      id: `${prefix}-colourbar-label`,
      x: x + w + 1.3 + maxW + 0.9 + pt * PT_TO_MM * 0.5,
      y: y + h / 2,
      text: label,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: -90,
      dataAttr: { role: 'heatmap-colourbar-label' },
    });
  }
}
