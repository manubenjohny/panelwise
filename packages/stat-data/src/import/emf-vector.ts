/**
 * Windows Enhanced Metafiles (EMF) as vector drawings.
 *
 * This is what Canvas X, PowerPoint and Excel charts, and most Windows plotting programs put on
 * the clipboard as "Picture (Enhanced Metafile)", and what they save as `.emf`. A metafile is a
 * list of Windows drawing calls; they are replayed here into paths, text and pictures, in
 * millimetres, at the size the metafile states.
 *
 * Covered: every line, curve, shape and path record; pens (geometric and cosmetic, dashes, caps,
 * joins), solid, hatched and pattern brushes; mapping modes and world transforms; clipping;
 * text; bitmaps (1–32 bit, embedded PNG/JPEG, transparency and mask pairs); gradients.
 * "EMF+ dual" files are read through their ordinary records. Files with EMF+ records only, or
 * whose text is stored as glyph numbers of an unknown font, are refused with a clear message, so
 * the caller can use another form of the picture instead of a wrong drawing.
 *
 * Two things are read more exactly than the file states them:
 * - The frame. Programs frame a copy by the outlines of its shapes and leave the pen out, so a
 *   line along the edge would be cut down its middle (Canvas does this on every copy). The
 *   drawing's frame is widened by what the pens of the shapes at its edge need.
 * - A shaded fill. Canvas draws one as a small picture cut out by a list of screen-pixel
 *   rectangles, right after tracing the shape itself without drawing it. The picture is cut out
 *   by that shape, not by the staircase.
 *
 * Reference: Microsoft [MS-EMF]. Pure TypeScript, no DOM.
 */
import {
  applyMatrix2D,
  IDENTITY_MATRIX,
  multiplyMatrix2D,
  type Matrix2D,
  type PathCommand,
  type VectorClip,
  type VectorDrawing,
  type VectorGroupItem,
  type VectorItem,
  type VectorPaint,
  type VectorPathItem,
  type VectorStroke,
} from '@sigcurve/stat-core';
import { encodeRgbaToPng } from '../export/raster.js';
import { bytesToBase64 } from '../image/base64.js';
import { MAX_IMAGE_PIXELS } from '../image/common.js';
import { symbolFontChar, VectorImportError, type ImportedVector } from './pdf-vector.js';

const MAX_RECORDS = 4_000_000;
/** Lines one screen pixel wide are drawn as hairlines, at most half a point. */
const MAX_COSMETIC_MM = 0.1764;

/** Does the file start as an enhanced metafile? */
export function isEmf(b: Uint8Array): boolean {
  return b.length >= 88 && b[0] === 1 && b[1] === 0 && b[2] === 0 && b[3] === 0 && b[40] === 0x20 && b[41] === 0x45 && b[42] === 0x4d && b[43] === 0x46;
}

// ---------------------------------------------------------------------------------------------
// Drawing state
// ---------------------------------------------------------------------------------------------

interface Pen {
  kind: 'pen';
  color: string;
  /** Logical units; 0 for a one-pixel (cosmetic) line. */
  width: number;
  cap: 'butt' | 'round' | 'square';
  join: 'miter' | 'round' | 'bevel';
  /** Multiples of the pen width (`w`), logical units (`l`) or device pixels (`p`). */
  dash?: { unit: 'w' | 'l' | 'p'; values: number[] };
  none?: boolean;
}

interface Brush {
  kind: 'brush';
  color: string;
  none?: boolean;
  /** Hatches and patterns are drawn as an even tint. */
  pattern?: boolean;
}

interface Font {
  kind: 'font';
  height: number;
  width: number;
  /** Degrees, counter-clockwise. */
  angle: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  symbol: boolean;
  family: string;
}

type GdiObject = Pen | Brush | Font;

interface Clip {
  key: string;
  clip: VectorClip;
}

interface State {
  mapMode: number;
  wo: [number, number];
  we: [number, number];
  vo: [number, number];
  ve: [number, number];
  world: Matrix2D;
  pen: Pen;
  brush: Brush;
  font: Font;
  textColor: string;
  bkColor: string;
  textAlign: number;
  polyFill: 'evenodd' | 'nonzero';
  rop2: number;
  miter: number;
  clockwise: boolean;
  cur: [number, number];
  clips: readonly Clip[];
  metaClips: readonly Clip[];
}

const BLACK_PEN: Pen = { kind: 'pen', color: '#000000', width: 0, cap: 'butt', join: 'round' };
const WHITE_BRUSH: Brush = { kind: 'brush', color: '#ffffff' };
const DEFAULT_FONT: Font = { kind: 'font', height: 16, width: 0, angle: 0, bold: false, italic: false, underline: false, symbol: false, family: 'Arial' };

function stockObject(i: number): GdiObject | null {
  const brush = (color: string): Brush => ({ kind: 'brush', color });
  switch (i) {
    case 0: return WHITE_BRUSH;
    case 1: return brush('#c0c0c0');
    case 2: return brush('#808080');
    case 3: return brush('#404040');
    case 4: return brush('#000000');
    case 5: return { kind: 'brush', color: '#ffffff', none: true };
    case 6: return { ...BLACK_PEN, color: '#ffffff' };
    case 7: return BLACK_PEN;
    case 8: return { ...BLACK_PEN, none: true };
    case 18: return WHITE_BRUSH;
    case 19: return BLACK_PEN;
    default: return i >= 10 && i <= 17 && i !== 15 ? DEFAULT_FONT : null;
  }
}

/** Ascent and descent (fractions of the em) that place text given by its top or bottom edge. */
const FONT_METRICS: Array<[RegExp, number, number]> = [
  [/^times/i, 0.891, 0.216],
  [/^courier/i, 0.833, 0.3],
  [/^calibri/i, 0.952, 0.269],
  [/^cambria/i, 0.95, 0.222],
  [/^verdana/i, 1.005, 0.21],
  [/^tahoma/i, 1.0, 0.207],
  [/^segoe ui/i, 1.079, 0.251],
  [/^georgia/i, 0.917, 0.219],
  [/^symbol/i, 1.005, 0.22],
];
const fontMetrics = (family: string): [number, number] => {
  const m = FONT_METRICS.find(([re]) => re.test(family));
  return m ? [m[1], m[2]] : [0.905, 0.212];
};

/** Core Windows fonts number their glyphs in character order: space is glyph 3, "A" is 36. */
const GLYPHS_IN_ORDER = /^(arial|times new roman|courier new|verdana|georgia|trebuchet ms|comic sans ms|tahoma|microsoft sans serif)( |$)/i;

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;
const hex2 = (v: number) => (v & 0xff).toString(16).padStart(2, '0');
const rgbHex = (r: number, g: number, b: number) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
const solid = (color: string): VectorPaint => ({ type: 'solid', color });

/** Mix with white: how an even hatch or pattern reads at a distance. */
function tint(color: string, amount: number): string {
  const v = parseInt(color.slice(1), 16);
  const mix = (c: number) => Math.round(255 + (c - 255) * amount);
  return rgbHex(mix((v >> 16) & 255), mix((v >> 8) & 255), mix(v & 255));
}

// ---------------------------------------------------------------------------------------------
// Bitmaps
// ---------------------------------------------------------------------------------------------

interface Bitmap {
  width: number;
  height: number;
  /** Straight-alpha RGBA, top row first. */
  rgba: Uint8Array;
  bottomUp: boolean;
  /** The file bytes, when the bitmap is an embedded PNG or JPEG. */
  encoded?: { mimeType: 'image/png' | 'image/jpeg'; bytes: Uint8Array };
}

/** Spread a bit field to 8 bits. */
function maskReader(mask: number): (v: number) => number {
  if (mask === 0) return () => 0;
  let shift = 0;
  while (((mask >>> shift) & 1) === 0) shift += 1;
  const max = mask >>> shift;
  return (v) => Math.round((((v & mask) >>> shift) / max) * 255);
}

function decodeDib(rec: DataView, offBmi: number, cbBmi: number, offBits: number, cbBits: number, alpha: 'none' | 'premultiplied'): Bitmap | null {
  if (cbBmi < 12 || offBmi + cbBmi > rec.byteLength || offBits + cbBits > rec.byteLength) return null;
  const size = rec.getUint32(offBmi, true);
  const core = size === 12;
  const width = core ? rec.getUint16(offBmi + 4, true) : rec.getInt32(offBmi + 4, true);
  const rawH = core ? rec.getUint16(offBmi + 6, true) : rec.getInt32(offBmi + 8, true);
  const height = Math.abs(rawH);
  const bpp = rec.getUint16(offBmi + (core ? 10 : 14), true);
  const comp = core ? 0 : rec.getUint32(offBmi + 16, true);
  if (!(width > 0 && height > 0) || width * height > MAX_IMAGE_PIXELS) return null;
  const bits = new Uint8Array(rec.buffer, rec.byteOffset + offBits, cbBits);
  if (comp === 4 || comp === 5) {
    return { width, height, rgba: new Uint8Array(0), bottomUp: false, encoded: { mimeType: comp === 4 ? 'image/jpeg' : 'image/png', bytes: bits.slice() } };
  }
  if (comp !== 0 && comp !== 3) return null; // Run-length encoded
  const stride = Math.floor((width * bpp + 31) / 32) * 4;
  if (stride * height > cbBits) return null;

  const rgba = new Uint8Array(width * height * 4);
  const bottomUp = rawH > 0;
  const rowAt = (y: number) => (bottomUp ? height - 1 - y : y) * stride;
  if (bpp <= 8) {
    const entry = core ? 3 : 4;
    const table = offBmi + size;
    const used = core ? 0 : rec.getUint32(offBmi + 32, true);
    const n = Math.min(1 << bpp, used || 1 << bpp, Math.floor((offBmi + cbBmi - table) / entry));
    const pal = new Uint8Array(256 * 3);
    for (let i = 0; i < n; i++) {
      pal[i * 3] = rec.getUint8(table + i * entry + 2);
      pal[i * 3 + 1] = rec.getUint8(table + i * entry + 1);
      pal[i * 3 + 2] = rec.getUint8(table + i * entry);
    }
    for (let y = 0, o = 0; y < height; y++) {
      const row = rowAt(y);
      for (let x = 0; x < width; x++, o += 4) {
        const bit = x * bpp;
        const i = ((bits[row + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1)) * 3;
        rgba[o] = pal[i];
        rgba[o + 1] = pal[i + 1];
        rgba[o + 2] = pal[i + 2];
        rgba[o + 3] = 255;
      }
    }
    return { width, height, rgba, bottomUp };
  }
  if (bpp === 24) {
    for (let y = 0, o = 0; y < height; y++) {
      let p = rowAt(y);
      for (let x = 0; x < width; x++, o += 4, p += 3) {
        rgba[o] = bits[p + 2];
        rgba[o + 1] = bits[p + 1];
        rgba[o + 2] = bits[p];
        rgba[o + 3] = 255;
      }
    }
    return { width, height, rgba, bottomUp };
  }
  if (bpp !== 16 && bpp !== 32) return null;
  let masks = bpp === 16 ? [0x7c00, 0x3e0, 0x1f] : [0xff0000, 0xff00, 0xff];
  if (comp === 3 && offBmi + 52 <= offBmi + cbBmi) masks = [40, 44, 48].map((o) => rec.getUint32(offBmi + o, true));
  const [r, g, b] = masks.map(maskReader);
  const pixels = new DataView(bits.buffer, bits.byteOffset, bits.byteLength);
  for (let y = 0, o = 0; y < height; y++) {
    const row = rowAt(y);
    for (let x = 0; x < width; x++, o += 4) {
      const v = bpp === 16 ? pixels.getUint16(row + x * 2, true) : pixels.getUint32(row + x * 4, true);
      const a = alpha === 'premultiplied' && bpp === 32 ? v >>> 24 : 255;
      const un = (c: number) => (a === 255 ? c : a === 0 ? 0 : Math.min(255, Math.round((c * 255) / a)));
      rgba[o] = un(r(v));
      rgba[o + 1] = un(g(v));
      rgba[o + 2] = un(b(v));
      rgba[o + 3] = a;
    }
  }
  return { width, height, rgba, bottomUp };
}

function cropRgba(bmp: Bitmap, x: number, y: number, w: number, h: number): Bitmap {
  const x0 = Math.max(0, Math.min(bmp.width - 1, x));
  const y0 = Math.max(0, Math.min(bmp.height - 1, y));
  const cw = Math.max(1, Math.min(bmp.width - x0, w));
  const ch = Math.max(1, Math.min(bmp.height - y0, h));
  if (bmp.encoded || (x0 === 0 && y0 === 0 && cw === bmp.width && ch === bmp.height)) return bmp;
  const rgba = new Uint8Array(cw * ch * 4);
  for (let row = 0; row < ch; row++) {
    const from = ((y0 + row) * bmp.width + x0) * 4;
    rgba.set(bmp.rgba.subarray(from, from + cw * 4), row * cw * 4);
  }
  return { ...bmp, width: cw, height: ch, rgba };
}

// ---------------------------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------------------------

const SRCCOPY = 0x00cc0020;
const NOTSRCCOPY = 0x00330008;
const SRCAND = 0x008800c6;
const SRCPAINT = 0x00ee0086;
const SRCINVERT = 0x00660046;
const PATCOPY = 0x00f00021;
const BLACKNESS = 0x00000042;
const WHITENESS = 0x00ff0062;
const NOP_ROP = 0x00aa0029;

class EmfPlayer {
  readonly items: VectorItem[] = [];
  readonly warnings: string[] = [];
  glyphText = 0;
  drawn = 0;

  private st: State;
  private readonly stack: State[] = [];
  private readonly objects = new Map<number, GdiObject>();
  private path: PathCommand[] | null = null;
  private pathOpen = false;
  private pathTexts: VectorItem[] = [];
  private groupKey = '';
  private groupItems: VectorItem[] = this.items;
  /** The last line drawn by LineTo, so a chain of segments stays one path. */
  private chain: { item: VectorPathItem; x: number; y: number; pen: Pen; key: string } | null = null;
  /** A mask waiting for the picture it cuts out (the two-step Windows transparency). */
  private mask: { at: string; bmp: Bitmap; place: Matrix2D } | null = null;
  /**
   * A shape that was traced and thrown away without being drawn. A program does that to work
   * out the screen pixels the shape covers, which it then clips by; the shape itself is the
   * better clip.
   */
  private traced: { commands: PathCommand[]; rule: 'nonzero' | 'evenodd' } | null = null;

  constructor(
    private readonly mmPerPx: [number, number],
    private readonly frame: { x: number; y: number; width: number; height: number },
  ) {
    this.st = {
      mapMode: 1,
      wo: [0, 0],
      we: [1, 1],
      vo: [0, 0],
      ve: [1, 1],
      world: IDENTITY_MATRIX,
      pen: BLACK_PEN,
      brush: WHITE_BRUSH,
      font: DEFAULT_FONT,
      textColor: '#000000',
      bkColor: '#ffffff',
      textAlign: 0,
      polyFill: 'evenodd',
      rop2: 13,
      miter: 10,
      clockwise: false,
      cur: [0, 0],
      clips: [],
      metaClips: [],
    };
  }

  warn(message: string): void {
    if (!this.warnings.includes(message) && this.warnings.length < 50) this.warnings.push(message);
  }

  // --- coordinates ---------------------------------------------------------------------------

  /** Page units → device pixels. */
  private page(): Matrix2D {
    const s = this.st;
    if (s.mapMode === 1) return [1, 0, 0, 1, s.vo[0] - s.wo[0], s.vo[1] - s.wo[1]];
    let [sx, sy] = [s.ve[0] / (s.we[0] || 1), s.ve[1] / (s.we[1] || 1)];
    if (s.mapMode >= 2 && s.mapMode <= 6) {
      const mm = [0.1, 0.01, 0.254, 0.0254, 25.4 / 1440][s.mapMode - 2];
      sx = mm / this.mmPerPx[0];
      sy = -mm / this.mmPerPx[1];
    } else if (s.mapMode === 7) {
      const k = Math.min(Math.abs(sx) * this.mmPerPx[0], Math.abs(sy) * this.mmPerPx[1]);
      sx = (Math.sign(sx) * k) / this.mmPerPx[0];
      sy = (Math.sign(sy) * k) / this.mmPerPx[1];
    }
    return [sx, 0, 0, sy, s.vo[0] - s.wo[0] * sx, s.vo[1] - s.wo[1] * sy];
  }

  /** Logical units → millimetres. */
  private toMm(): Matrix2D {
    return multiplyMatrix2D([this.mmPerPx[0], 0, 0, this.mmPerPx[1], 0, 0], multiplyMatrix2D(this.page(), this.st.world));
  }

  private commands(points: ArrayLike<number>, build: (p: Array<[number, number]>) => PathCommand[]): PathCommand[] {
    const m = this.toMm();
    const out: Array<[number, number]> = [];
    for (let i = 0; i + 1 < points.length; i += 2) {
      const [x, y] = applyMatrix2D(m, points[i], points[i + 1]);
      out.push([round4(x), round4(y)]);
    }
    return build(out);
  }

  // --- output --------------------------------------------------------------------------------

  private clipKey(): string {
    return [...this.st.metaClips, ...this.st.clips].map((c) => c.key).join('|');
  }

  private emit(item: VectorItem): void {
    const key = this.clipKey();
    if (key !== this.groupKey) {
      let into = this.items;
      for (const { clip } of [...this.st.metaClips, ...this.st.clips]) {
        const group: VectorGroupItem = { type: 'group', items: [], clip };
        into.push(group);
        into = group.items;
      }
      this.groupKey = key;
      this.groupItems = into;
    }
    this.groupItems.push(item);
    this.drawn += 1;
    this.traced = null;
  }

  private stroke(): VectorStroke | null {
    const { pen, miter } = this.st;
    if (pen.none) return null;
    const m = this.toMm();
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    const px = (this.mmPerPx[0] + this.mmPerPx[1]) / 2;
    const thin = Math.min(px, MAX_COSMETIC_MM);
    const width = pen.width > 0 ? Math.max(pen.width * k, 0.01) : thin;
    const stroke: VectorStroke = { paint: solid(this.inked(pen.color)), width: round4(width), lineCap: pen.cap, lineJoin: pen.join };
    if (pen.join === 'miter') stroke.miterLimit = miter;
    if (pen.dash && pen.dash.values.length > 0) {
      const unit = pen.dash.unit === 'w' ? width : pen.dash.unit === 'l' ? k : thin;
      // Round and square ends of ready-made dashes lie within the dash, not beyond it.
      const ends = pen.dash.unit === 'w' && pen.cap !== 'butt' ? 1 : 0;
      const dash = pen.dash.values.map((v, i) => round4(Math.max(0.001, (i % 2 === 0 ? v - ends : v + ends) * unit)));
      if (dash.some((d) => d > 0)) stroke.dash = dash;
    }
    return stroke;
  }

  private fill(brush: Brush = this.st.brush): VectorPaint | null {
    if (brush.none) return null;
    if (brush.pattern) this.warn('Hatched and patterned fills are drawn as an even tint');
    return solid(this.inked(brush.color));
  }

  /** The two raster operations that replace the colour. */
  private inked(color: string): string {
    return this.st.rop2 === 1 ? '#000000' : this.st.rop2 === 16 ? '#ffffff' : color;
  }

  private draw(commands: PathCommand[], fill: boolean, stroke: boolean): void {
    if (commands.length === 0 || this.st.rop2 === 11) return;
    if (this.path) {
      this.path.push(...commands);
      this.pathOpen = true;
      return;
    }
    const item: VectorPathItem = { type: 'path', commands };
    const f = fill ? this.fill() : null;
    const s = stroke ? this.stroke() : null;
    if (!f && !s) return;
    item.fill = f;
    if (f) item.fillRule = this.st.polyFill;
    if (s) item.stroke = s;
    this.emit(item);
  }

  // --- shapes --------------------------------------------------------------------------------

  polygon(points: ArrayLike<number>): void {
    this.draw(this.commands(points, polylineCommands(true)), true, true);
  }

  polyline(points: ArrayLike<number>): void {
    this.draw(this.commands(points, polylineCommands(false)), false, true);
  }

  polyPoly(parts: Array<ArrayLike<number>>, closed: boolean): void {
    const all: PathCommand[] = [];
    for (const p of parts) for (const c of this.commands(p, polylineCommands(closed))) all.push(c);
    this.draw(all, closed, true);
  }

  bezier(points: ArrayLike<number>): void {
    this.draw(this.commands(points, bezierCommands), false, true);
  }

  /** PolylineTo / PolyBezierTo: continue from the current position. */
  continueTo(points: number[], curve: boolean): void {
    if (points.length < 2) return;
    const all = [...this.st.cur, ...points];
    let commands = this.commands(all, curve ? bezierCommands : polylineCommands(false));
    if (this.path && this.pathOpen) commands = commands.slice(1);
    this.draw(commands, false, true);
    this.st.cur = [points[points.length - 2], points[points.length - 1]];
  }

  moveTo(x: number, y: number): void {
    this.st.cur = [x, y];
    this.pathOpen = false;
  }

  lineTo(x: number, y: number): void {
    if (this.path) {
      this.continueTo([x, y], false);
      return;
    }
    const m = this.toMm();
    const [x0, y0] = applyMatrix2D(m, this.st.cur[0], this.st.cur[1]).map(round4);
    const [x1, y1] = applyMatrix2D(m, x, y).map(round4);
    this.st.cur = [x, y];
    const c = this.chain;
    const key = this.clipKey();
    if (c && c.x === x0 && c.y === y0 && c.pen === this.st.pen && c.key === key && this.groupItems[this.groupItems.length - 1] === c.item) {
      c.item.commands.push({ op: 'L', x: x1, y: y1 });
      c.x = x1;
      c.y = y1;
      return;
    }
    const before = this.drawn;
    this.draw([{ op: 'M', x: x0, y: y0 }, { op: 'L', x: x1, y: y1 }], false, true);
    if (this.drawn > before) {
      this.chain = { item: this.groupItems[this.groupItems.length - 1] as VectorPathItem, x: x1, y: y1, pen: this.st.pen, key };
    }
  }

  polyDraw(points: number[], types: Uint8Array): void {
    const all: PathCommand[] = [];
    const m = this.toMm();
    const at = (i: number) => applyMatrix2D(m, points[i * 2], points[i * 2 + 1]).map(round4) as [number, number];
    let started = Boolean(this.path && this.pathOpen);
    for (let i = 0; i < types.length; i++) {
      const kind = types[i] & 6;
      if (kind === 6) {
        const [x, y] = at(i);
        all.push({ op: 'M', x, y });
        started = true;
        continue;
      }
      if (!started) {
        const [x, y] = applyMatrix2D(m, this.st.cur[0], this.st.cur[1]).map(round4);
        all.push({ op: 'M', x, y });
        started = true;
      }
      if (kind === 4 && i + 2 < types.length) {
        const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
        all.push({ op: 'C', x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: c[0], y: c[1] });
        i += 2;
      } else {
        const [x, y] = at(i);
        all.push({ op: 'L', x, y });
      }
      if (types[i] & 1) all.push({ op: 'Z' });
    }
    this.draw(all, false, true);
    if (types.length > 0) this.st.cur = [points[types.length * 2 - 2], points[types.length * 2 - 1]];
  }

  rectangle(b: number[]): void {
    this.polygon([b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]]);
  }

  ellipse(b: number[]): void {
    const pts = arcPoints((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2, 0, 2 * Math.PI);
    this.draw([...this.commands(pts, bezierCommands), { op: 'Z' }], true, true);
  }

  roundRect(b: number[], corner: [number, number]): void {
    const [x0, x1] = [Math.min(b[0], b[2]), Math.max(b[0], b[2])];
    const [y0, y1] = [Math.min(b[1], b[3]), Math.max(b[1], b[3])];
    const rx = Math.min(Math.abs(corner[0]) / 2, (x1 - x0) / 2);
    const ry = Math.min(Math.abs(corner[1]) / 2, (y1 - y0) / 2);
    const q = Math.PI / 2;
    const corners: Array<[number, number, number]> = [
      [x1 - rx, y0 + ry, -q],
      [x1 - rx, y1 - ry, 0],
      [x0 + rx, y1 - ry, q],
      [x0 + rx, y0 + ry, 2 * q],
    ];
    const all: PathCommand[] = [];
    for (const [cx, cy, from] of corners) {
      const part = this.commands(arcPoints(cx, cy, rx, ry, from, from + q), bezierCommands);
      const first = part[0] as { op: 'M'; x: number; y: number };
      all.push(all.length === 0 ? first : { op: 'L', x: first.x, y: first.y }, ...part.slice(1));
    }
    this.draw([...all, { op: 'Z' }], true, true);
  }

  arc(b: number[], start: [number, number], end: [number, number], kind: 'arc' | 'arcTo' | 'chord' | 'pie'): void {
    const [cx, cy, rx, ry] = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2];
    if (!rx || !ry) return;
    const a0 = Math.atan2((start[1] - cy) / ry, (start[0] - cx) / rx);
    let a1 = Math.atan2((end[1] - cy) / ry, (end[0] - cx) / rx);
    // The stored direction is the one in logical units, whichever way the page's y axis points.
    const increasing = this.st.clockwise !== rx * ry < 0;
    if (increasing) while (a1 <= a0 + 1e-9) a1 += 2 * Math.PI;
    else while (a1 >= a0 - 1e-9) a1 -= 2 * Math.PI;
    const pts = arcPoints(cx, cy, rx, ry, a0, a1);
    if (kind === 'arcTo') {
      this.lineToSilently(pts[0], pts[1], pts);
      this.st.cur = [pts[pts.length - 2], pts[pts.length - 1]];
      return;
    }
    const commands = this.commands(pts, bezierCommands);
    if (kind === 'pie') {
      const [c] = this.commands([cx, cy], (p) => [{ op: 'L', x: p[0][0], y: p[0][1] }]);
      commands.push(c);
    }
    if (kind !== 'arc') commands.push({ op: 'Z' });
    this.draw(commands, kind !== 'arc', true);
  }

  angleArc(cx: number, cy: number, r: number, startDeg: number, sweepDeg: number): void {
    const a0 = (-startDeg * Math.PI) / 180;
    const pts = arcPoints(cx, cy, r, r, a0, a0 - (sweepDeg * Math.PI) / 180);
    this.lineToSilently(pts[0], pts[1], pts);
    this.st.cur = [pts[pts.length - 2], pts[pts.length - 1]];
  }

  /** A line from the current position to a curve, and the curve, as one stroke. */
  private lineToSilently(x: number, y: number, curve: number[]): void {
    const line = this.commands([...this.st.cur, x, y], polylineCommands(false));
    const rest = this.commands(curve, bezierCommands).slice(1);
    this.draw([...(this.path && this.pathOpen ? line.slice(1) : line), ...rest], false, true);
  }

  pixel(x: number, y: number, color: string): void {
    const m = this.toMm();
    const [px, py] = applyMatrix2D(m, x, y);
    this.emit({ type: 'path', commands: rectCommands(px, py, this.mmPerPx[0], this.mmPerPx[1]), fill: solid(color) });
  }

  // --- paths and clipping --------------------------------------------------------------------

  beginPath(): void {
    this.path = [];
    this.pathTexts = [];
    this.pathOpen = false;
    this.traced = null;
  }

  private finished: PathCommand[] = [];

  endPath(): void {
    this.finished = this.path ?? [];
    this.path = null;
  }

  closeFigure(): void {
    if (this.path && this.path.length > 0) {
      this.path.push({ op: 'Z' });
      this.pathOpen = false;
    }
  }

  paintPath(fill: boolean, stroke: boolean): void {
    const commands = this.finished;
    const texts = this.pathTexts;
    this.finished = [];
    this.pathTexts = [];
    this.draw(commands, fill, stroke);
    for (const t of texts) {
      if (t.type === 'text') t.fill = fill ? this.fill() : solid(this.st.pen.color);
      if (t.type !== 'text' || t.fill) this.emit(t);
    }
  }

  discardPath(): void {
    this.traced = this.path === null && this.finished.length > 0 ? { commands: this.finished, rule: this.st.polyFill } : null;
    this.path = null;
    this.finished = [];
    this.pathTexts = [];
  }

  private addClip(commands: PathCommand[], rule: 'nonzero' | 'evenodd', mode: number): void {
    const s = this.st;
    const entry = (c: PathCommand[], r: 'nonzero' | 'evenodd'): Clip => ({
      key: `${r}:${c.map((p) => (p.op === 'Z' ? 'Z' : p.op === 'C' ? `C${p.x1},${p.y1},${p.x2},${p.y2},${p.x},${p.y}` : `${p.op}${'x' in p ? `${p.x},${p.y}` : ''}`)).join('')}`,
      clip: { commands: c, fillRule: r },
    });
    if (mode === 5) {
      s.clips = this.coversFrame(commands) ? [] : [entry(commands, rule)];
    } else if (mode === 1) {
      if (!this.coversFrame(commands)) s.clips = [...s.clips, entry(commands, rule)];
    } else if (mode === 4) {
      const f = this.frame;
      const around = rectCommands(f.x - f.width, f.y - f.height, f.width * 3, f.height * 3);
      s.clips = [...s.clips, entry([...around, ...commands], 'evenodd')];
    } else if (s.clips.length > 0) {
      // Union: exact for one plain region, which is how programs build a list of rectangles.
      const last = s.clips[s.clips.length - 1];
      if (s.clips.length > 1 || mode === 3) this.warn('A complex clipping area was simplified');
      s.clips = [entry([...last.clip.commands, ...commands], 'nonzero')];
    }
  }

  /** A rectangle around the whole drawing clips nothing. */
  private coversFrame(c: PathCommand[]): boolean {
    if (c.length !== 5 || c.slice(0, 4).some((p) => p.op !== 'M' && p.op !== 'L')) return false;
    const xs = c.slice(0, 4).map((p) => (p as { x: number }).x);
    const ys = c.slice(0, 4).map((p) => (p as { y: number }).y);
    if (new Set(xs).size > 2 || new Set(ys).size > 2) return false;
    const f = this.frame;
    const e = 0.02;
    return Math.min(...xs) <= f.x + e && Math.min(...ys) <= f.y + e && Math.max(...xs) >= f.x + f.width - e && Math.max(...ys) >= f.y + f.height - e;
  }

  clipToPath(mode: number): void {
    if (this.pathTexts.length > 0) this.warn('Clipping by letter shapes is not supported');
    if (this.finished.length > 0) this.addClip(this.finished, this.st.polyFill, mode);
    this.finished = [];
    this.pathTexts = [];
  }

  clipRect(b: number[], exclude: boolean): void {
    this.addClip(this.commands([b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]], polylineCommands(true)), 'nonzero', exclude ? 4 : 1);
  }

  /** Region rectangles in device pixels. */
  clipRegion(rects: number[][] | null, mode: number): void {
    if (!rects) {
      if (mode === 5) this.st.clips = [];
      return;
    }
    const [kx, ky] = this.mmPerPx;
    const traced = this.traced;
    this.traced = null;
    if (traced && rects.length > 1 && (mode === 1 || mode === 5)) {
      // The rectangles are the screen pixels of the shape traced just before: the same box, to
      // within a pixel or two. Then the shape is what is meant.
      const shape = boxOfCommands(traced.commands);
      const px = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const r of rects) {
        px.x0 = Math.min(px.x0, r[0] * kx);
        px.y0 = Math.min(px.y0, r[1] * ky);
        px.x1 = Math.max(px.x1, r[2] * kx);
        px.y1 = Math.max(px.y1, r[3] * ky);
      }
      const near = (a: number, b: number, k: number) => Math.abs(a - b) <= 2 * k;
      if (shape && near(shape.x0, px.x0, kx) && near(shape.x1, px.x1, kx) && near(shape.y0, px.y0, ky) && near(shape.y1, px.y1, ky)) {
        this.addClip(traced.commands, traced.rule, mode);
        return;
      }
    }
    const all = rects.flatMap((r) => rectCommands(r[0] * kx, r[1] * ky, (r[2] - r[0]) * kx, (r[3] - r[1]) * ky));
    this.addClip(all.length > 0 ? all : rectCommands(this.frame.x - 1, this.frame.y - 1, 0, 0), 'nonzero', mode);
  }

  metaRegion(): void {
    this.st.metaClips = [...this.st.metaClips, ...this.st.clips];
    this.st.clips = [];
  }

  fillRegion(rects: number[][], brush: Brush): void {
    const paint = this.fill(brush);
    if (!paint || rects.length === 0) return;
    const commands = rects.flatMap((r) => this.commands([r[0], r[1], r[2], r[1], r[2], r[3], r[0], r[3]], polylineCommands(true)));
    this.emit({ type: 'path', commands, fill: paint });
  }

  // --- text ----------------------------------------------------------------------------------

  text(o: {
    x: number;
    y: number;
    text: string;
    glyphs: boolean;
    advanced: boolean;
    /** Sum of the character steps, logical units. */
    advance: number;
    background: number[] | null;
  }): void {
    const s = this.st;
    if (o.background) {
      const b = o.background;
      this.emit({
        type: 'path',
        commands: this.commands([b[0], b[1], b[2], b[1], b[2], b[3], b[0], b[3]], polylineCommands(true)),
        fill: solid(s.bkColor),
      });
    }
    const f = s.font;
    const symbol = f.symbol || /^symbol$/i.test(f.family);
    let { text } = o;
    if (o.glyphs) {
      if (!GLYPHS_IN_ORDER.test(f.family)) {
        if (text.length > 0) this.glyphText += 1;
        return;
      }
      if ([...text].some((c) => c.charCodeAt(0) < 3 || c.charCodeAt(0) > 97)) {
        this.glyphText += 1;
        return;
      }
      text = [...text].map((c) => String.fromCharCode(c.charCodeAt(0) + 29)).join('');
    } else if (symbol && /^symbol/i.test(f.family)) {
      text = [...text].map((c) => symbolFontChar(c.charCodeAt(0) & 0xff) ?? c).join('');
    } else if (symbol && !/^(marlett)$/i.test(f.family)) {
      if (/[\uf000-\uf0ff]/.test(text) || /wingding|webding/i.test(f.family)) this.warn(`Characters of the font "${f.family}" may look different`);
    }
    // eslint-disable-next-line no-control-regex
    text = text.replace(/[\u0000-\u001f]+/g, ' ');

    const updateCp = (s.textAlign & 1) !== 0;
    const [lx, ly] = updateCp ? s.cur : [o.x, o.y];
    const m = this.toMm();
    const [ascent, descent] = fontMetrics(f.family);
    const em = f.height < 0 ? -f.height : f.height > 0 ? f.height / (ascent + descent) : 16;

    // Directions of the baseline (right) and of "down" for one em, in millimetres.
    const a = (f.angle * Math.PI) / 180;
    let right: [number, number];
    let down: [number, number];
    if (o.advanced) {
      // Letters go through the whole transform, mirrored when it mirrors.
      const lin: Matrix2D = [m[0], m[1], m[2], m[3], 0, 0];
      right = applyMatrix2D(lin, Math.cos(a), -Math.sin(a));
      down = applyMatrix2D(lin, Math.sin(a), Math.cos(a));
    } else {
      // Letters stay upright when the page's y axis points up; angled text then turns the other way.
      const up = this.page()[3] < 0 ? -1 : 1;
      const k = Math.hypot(m[2], m[3]);
      right = [k * Math.cos(a), -up * k * Math.sin(a)];
      down = [up * k * Math.sin(a), k * Math.cos(a)];
    }
    if (updateCp) s.cur = [lx + o.advance * Math.cos(a), ly - o.advance * Math.sin(a)];
    if (text.trim() === '') return;

    const unit = Math.hypot(down[0], down[1]) || 1e-6;
    const size = em * unit;
    let rx: [number, number] = [right[0] / unit, right[1] / unit];
    const dn: [number, number] = [down[0] / unit, down[1] / unit];
    if (f.width !== 0) {
      // An explicit character width (about 0.44 em is natural) narrows or widens the letters.
      const stretch = Math.abs(f.width) / (em * 0.44);
      if (stretch > 0.4 && stretch < 2.5 && Math.abs(stretch - 1) > 0.06) rx = [rx[0] * stretch, rx[1] * stretch];
    }
    const vertical = s.textAlign & 24;
    const shift = vertical === 24 ? 0 : vertical === 8 ? -descent * size : ascent * size;
    const [px, py] = applyMatrix2D(m, lx, ly);
    const x = px + dn[0] * shift;
    const y = py + dn[1] * shift;
    const align = s.textAlign & 6;
    const upright = Math.abs(rx[0] - 1) < 1e-3 && Math.abs(rx[1]) < 1e-3 && Math.abs(dn[0]) < 1e-3 && Math.abs(dn[1] - 1) < 1e-3;
    const family = symbol && /^symbol/i.test(f.family) ? 'Arial' : f.family;
    const item: VectorItem = {
      type: 'text',
      x: upright ? round4(x) : 0,
      y: upright ? round4(y) : 0,
      text,
      fontFamily: family,
      fontSize: round4(size),
      fill: solid(s.textColor),
      ...(f.bold ? { fontWeight: 'bold' as const } : {}),
      ...(f.italic ? { fontStyle: 'italic' as const } : {}),
      ...(align === 6 ? { anchor: 'middle' as const } : align === 2 ? { anchor: 'end' as const } : {}),
      ...(upright ? {} : { transform: [rx[0], rx[1], dn[0], dn[1], x, y].map((v) => Math.round(v * 1e6) / 1e6) as Matrix2D }),
    };
    if (f.underline) this.warn('Underlining was left out');
    if (this.path) this.pathTexts.push(item);
    else this.emit(item);
  }

  // --- pictures ------------------------------------------------------------------------------

  picture(bmp: Bitmap | null, dest: number[], src: number[], rop: number, options: { alpha?: number; devSize?: boolean; corners?: number[] } = {}): void {
    if (!bmp) {
      this.warn('A picture in an unsupported format was left out');
      return;
    }
    const m = this.toMm();
    const [ox, oy] = applyMatrix2D(m, dest[0], dest[1]);
    let place: Matrix2D;
    if (options.corners) {
      const c = options.corners;
      const [p0, p1, p2] = [applyMatrix2D(m, c[0], c[1]), applyMatrix2D(m, c[2], c[3]), applyMatrix2D(m, c[4], c[5])];
      place = [p1[0] - p0[0], p1[1] - p0[1], p2[0] - p0[0], p2[1] - p0[1], p0[0], p0[1]];
    } else if (options.devSize) {
      place = [dest[2] * this.mmPerPx[0], 0, 0, dest[3] * this.mmPerPx[1], ox, oy];
    } else {
      place = [m[0] * dest[2], m[1] * dest[2], m[2] * dest[3], m[3] * dest[3], ox, oy];
    }
    // A negative source size mirrors the picture.
    if (src[2] < 0) place = multiplyMatrix2D(place, [-1, 0, 0, 1, 1, 0]);
    if (src[3] < 0) place = multiplyMatrix2D(place, [1, 0, 0, -1, 0, 1]);
    let part = cropRgba(bmp, Math.min(src[0], src[0] + src[2]), Math.min(src[1], src[1] + src[3]), Math.abs(src[2]), Math.abs(src[3]));

    if (!part.encoded) {
      const at = place.map(round4).join(',');
      if (rop === SRCAND) {
        this.flushMask();
        this.mask = { at, bmp: part, place };
        return;
      }
      if (this.mask && this.mask.at === at && (rop === SRCPAINT || rop === SRCINVERT)) {
        part = cutOut(part, this.mask.bmp);
        this.mask = null;
      } else if (rop === SRCPAINT) {
        // Drawn over what is there: black adds nothing.
        part = blackToClear(part);
      } else if (rop === NOTSRCCOPY) {
        const rgba = part.rgba.slice();
        for (let i = 0; i < rgba.length; i += 4) for (let k = 0; k < 3; k++) rgba[i + k] = 255 - rgba[i + k];
        part = { ...part, rgba };
      } else if (rop !== SRCCOPY && rop !== SRCINVERT) {
        this.warn('A picture drawn with a special raster operation may look different');
      }
    }
    this.flushMask();
    this.place(part, place, options.alpha);
  }

  /** A mask on its own darkens what is under it: white is clear. */
  flushMask(): void {
    const m = this.mask;
    if (!m) return;
    this.mask = null;
    this.place(whiteToClear(m.bmp), m.place);
  }

  private place(bmp: Bitmap, m: Matrix2D, alpha?: number): void {
    if (!m.every(Number.isFinite) || Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-12) return;
    const mimeType = bmp.encoded?.mimeType ?? 'image/png';
    const bytes = bmp.encoded?.bytes ?? encodeRgbaToPng(bmp.width, bmp.height, bmp.rgba);
    const plain = m[0] > 0 && m[3] > 0 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
    this.emit({
      type: 'image',
      x: plain ? round4(m[4]) : 0,
      y: plain ? round4(m[5]) : 0,
      width: plain ? round4(m[0]) : 1,
      height: plain ? round4(m[3]) : 1,
      href: `data:${mimeType};base64,${bytesToBase64(bytes)}`,
      mimeType,
      pixelWidth: bmp.width,
      pixelHeight: bmp.height,
      ...(plain ? {} : { transform: m }),
      ...(alpha !== undefined && alpha < 1 ? { opacity: alpha } : {}),
    });
  }

  /** BitBlt without a picture: a filled rectangle. */
  patBlt(b: number[], rop: number): void {
    if (rop === NOP_ROP) return;
    const color = rop === BLACKNESS ? '#000000' : rop === WHITENESS ? '#ffffff' : null;
    const paint = color ? solid(color) : this.fill();
    if (!color && rop !== PATCOPY) {
      this.warn('A fill with a special raster operation was left out');
      return;
    }
    if (!paint) return;
    this.emit({
      type: 'path',
      commands: this.commands([b[0], b[1], b[0] + b[2], b[1], b[0] + b[2], b[1] + b[3], b[0], b[1] + b[3]], polylineCommands(true)),
      fill: paint,
    });
  }

  gradient(vertices: Array<{ x: number; y: number; color: string }>, shapes: number[][], mode: number): void {
    const m = this.toMm();
    for (const shape of shapes) {
      const v = shape.map((i) => vertices[i]);
      if (v.some((p) => !p)) continue;
      const pts = v.map((p) => applyMatrix2D(m, p.x, p.y));
      if (mode === 2) {
        const mean = [0, 1, 2].map((k) => Math.round(v.reduce((t, p) => t + parseInt(p.color.slice(1 + k * 2, 3 + k * 2), 16), 0) / 3));
        if (new Set(v.map((p) => p.color)).size > 1) this.warn('A three-way colour gradient is drawn in its average colour');
        this.emit({ type: 'path', commands: polylineCommands(true)(pts.map(([x, y]) => [round4(x), round4(y)])), fill: solid(rgbHex(mean[0], mean[1], mean[2])) });
        continue;
      }
      const [[x0, y0], [x1, y1]] = pts;
      this.emit({
        type: 'path',
        commands: rectCommands(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)),
        fill: {
          type: 'linear',
          x1: round4(x0),
          y1: round4(y0),
          x2: round4(mode === 0 ? x1 : x0),
          y2: round4(mode === 0 ? y0 : y1),
          stops: [{ offset: 0, color: v[0].color }, { offset: 1, color: v[1].color }],
        },
      });
    }
  }

  // --- state ---------------------------------------------------------------------------------

  get state(): State {
    return this.st;
  }

  save(): void {
    if (this.stack.length < 10_000) this.stack.push({ ...this.st });
  }

  restore(relative: number): void {
    const to = relative < 0 ? this.stack.length + relative : relative - 1;
    if (to < 0 || to >= this.stack.length) return;
    this.st = this.stack[to];
    this.stack.length = to;
  }

  create(index: number, object: GdiObject): void {
    this.objects.set(index, object);
  }

  remove(index: number): void {
    this.objects.delete(index);
  }

  brushAt(index: number): Brush | null {
    const o = this.lookUp(index);
    return o?.kind === 'brush' ? o : null;
  }

  private lookUp(index: number): GdiObject | null {
    return index >= 0x80000000 ? stockObject(index - 0x80000000) : (this.objects.get(index) ?? null);
  }

  select(index: number): void {
    const o = this.lookUp(index);
    if (o?.kind === 'pen') this.st.pen = o;
    else if (o?.kind === 'brush') this.st.brush = o;
    else if (o?.kind === 'font') this.st.font = o;
  }
}

function polylineCommands(closed: boolean): (p: Array<[number, number]>) => PathCommand[] {
  return (p) => {
    const out: PathCommand[] = p.map(([x, y], i) => ({ op: i === 0 ? 'M' : 'L', x, y }));
    if (closed && out.length > 0) out.push({ op: 'Z' });
    return out;
  };
}

function bezierCommands(p: Array<[number, number]>): PathCommand[] {
  if (p.length === 0) return [];
  const out: PathCommand[] = [{ op: 'M', x: p[0][0], y: p[0][1] }];
  for (let i = 1; i + 2 < p.length; i += 3) {
    out.push({ op: 'C', x1: p[i][0], y1: p[i][1], x2: p[i + 1][0], y2: p[i + 1][1], x: p[i + 2][0], y: p[i + 2][1] });
  }
  return out;
}

function rectCommands(x: number, y: number, w: number, h: number): PathCommand[] {
  return polylineCommands(true)(([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Array<[number, number]>).map(([a, b]) => [round4(a), round4(b)]));
}

/** Bézier points of an elliptical arc (start point, then three per quarter turn). */
function arcPoints(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): number[] {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2) - 1e-9));
  const step = (a1 - a0) / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const out = [cx + rx * Math.cos(a0), cy + ry * Math.sin(a0)];
  for (let i = 0; i < n; i++) {
    const [s, e] = [a0 + i * step, a0 + (i + 1) * step];
    out.push(
      cx + rx * (Math.cos(s) - k * Math.sin(s)), cy + ry * (Math.sin(s) + k * Math.cos(s)),
      cx + rx * (Math.cos(e) + k * Math.sin(e)), cy + ry * (Math.sin(e) - k * Math.cos(e)),
      cx + rx * Math.cos(e), cy + ry * Math.sin(e),
    );
  }
  return out;
}

const luma = (d: Uint8Array, i: number) => (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;

/** Picture with the white parts of its mask cut away. */
function cutOut(bmp: Bitmap, mask: Bitmap): Bitmap {
  const rgba = bmp.rgba.slice();
  for (let y = 0, o = 0; y < bmp.height; y++) {
    const my = Math.min(mask.height - 1, Math.floor((y * mask.height) / bmp.height));
    for (let x = 0; x < bmp.width; x++, o += 4) {
      const mx = Math.min(mask.width - 1, Math.floor((x * mask.width) / bmp.width));
      rgba[o + 3] = Math.round((rgba[o + 3] * (255 - luma(mask.rgba, (my * mask.width + mx) * 4))) / 255);
    }
  }
  return { ...bmp, rgba };
}

function whiteToClear(bmp: Bitmap): Bitmap {
  const rgba = bmp.rgba.slice();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = 255 - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    for (let k = 0; k < 3; k++) rgba[i + k] = a === 0 ? 0 : Math.round(((rgba[i + k] - (255 - a)) * 255) / a);
    rgba[i + 3] = a;
  }
  return { ...bmp, rgba };
}

function blackToClear(bmp: Bitmap): Bitmap {
  const rgba = bmp.rgba.slice();
  for (let i = 0; i < rgba.length; i += 4) {
    const a = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    for (let k = 0; k < 3; k++) rgba[i + k] = a === 0 ? 0 : Math.round((rgba[i + k] * 255) / a);
    rgba[i + 3] = a;
  }
  return { ...bmp, rgba };
}

/** One colour keyed out (TransparentBlt). */
function keyOut(bmp: Bitmap | null, color: string): Bitmap | null {
  if (!bmp || bmp.encoded) return bmp;
  const v = parseInt(color.slice(1), 16);
  const [r, g, b] = [(v >> 16) & 255, (v >> 8) & 255, v & 255];
  const rgba = bmp.rgba.slice();
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] === r && rgba[i + 1] === g && rgba[i + 2] === b) rgba[i + 3] = 0;
  return { ...bmp, rgba };
}

// ---------------------------------------------------------------------------------------------
// Records
// ---------------------------------------------------------------------------------------------

/** Pen dashes of the ready-made styles, in pen widths (wide pens) or pixels (hairlines). */
const WIDE_DASH: Record<number, number[]> = { 1: [3, 1], 2: [1, 1], 3: [3, 1, 1, 1], 4: [3, 1, 1, 1, 1, 1] };
const THIN_DASH: Record<number, number[]> = { 1: [18, 6], 2: [3, 3], 3: [9, 6, 3, 6], 4: [9, 3, 3, 3, 3, 3], 8: [1, 1] };

function playRecord(p: EmfPlayer, type: number, r: DataView): void {
  const i32 = (o: number) => r.getInt32(o, true);
  const u32 = (o: number) => r.getUint32(o, true);
  const u16 = (o: number) => r.getUint16(o, true);
  const f32 = (o: number) => r.getFloat32(o, true);
  const color = (o: number) => rgbHex(r.getUint8(o), r.getUint8(o + 1), r.getUint8(o + 2));
  const box = (o: number) => [i32(o), i32(o + 4), i32(o + 8), i32(o + 12)];
  const xform = (o: number): Matrix2D => [f32(o), f32(o + 4), f32(o + 8), f32(o + 12), f32(o + 16), f32(o + 20)];
  const points = (o: number, n: number, short: boolean): number[] => {
    const step = short ? 2 : 4;
    if (n > (r.byteLength - o) / (step * 2)) throw new RangeError('points');
    const out = new Array<number>(n * 2);
    for (let i = 0; i < n * 2; i++) out[i] = short ? r.getInt16(o + i * 2, true) : r.getInt32(o + i * 4, true);
    return out;
  };
  const wide = (o: number, n: number) => {
    let s = '';
    for (let i = 0; i < n && o + i * 2 + 2 <= r.byteLength; i++) s += String.fromCharCode(u16(o + i * 2));
    return s;
  };
  const narrow = (o: number, n: number) => new TextDecoder('windows-1252').decode(new Uint8Array(r.buffer, r.byteOffset + o, Math.max(0, Math.min(n, r.byteLength - o))));
  const region = (o: number, size: number): number[][] => {
    if (size < 32 || o + 32 > r.byteLength) return [];
    const n = Math.min(u32(o + 8), Math.floor((r.byteLength - o - 32) / 16));
    return Array.from({ length: n }, (_, i) => box(o + 32 + i * 16));
  };
  const s = p.state;

  // Pictures come in pairs (mask, then picture); anything else ends a waiting mask.
  if (![76, 77, 80, 81, 37, 21, 24, 25, 18, 13, 33, 34, 70, 40, 48].includes(type)) p.flushMask();

  switch (type) {
    // Lines, curves and shapes (32- and 16-bit coordinates)
    case 2: case 85: p.bezier(points(28, u32(24), type === 85)); break;
    case 3: case 86: p.polygon(points(28, u32(24), type === 86)); break;
    case 4: case 87: p.polyline(points(28, u32(24), type === 87)); break;
    case 5: case 88: p.continueTo(points(28, u32(24), type === 88), true); break;
    case 6: case 89: p.continueTo(points(28, u32(24), type === 89), false); break;
    case 7: case 8: case 90: case 91: {
      const n = u32(24);
      if (n > r.byteLength / 4) throw new RangeError('polygons');
      let o = 32 + n * 4;
      const parts: number[][] = [];
      for (let i = 0; i < n; i++) {
        const count = u32(32 + i * 4);
        parts.push(points(o, count, type >= 90));
        o += count * (type >= 90 ? 4 : 8);
      }
      p.polyPoly(parts, type === 8 || type === 91);
      break;
    }
    case 56: case 92: {
      const n = u32(24);
      const pts = points(28, n, type === 92);
      const o = 28 + n * (type === 92 ? 4 : 8);
      p.polyDraw(pts, new Uint8Array(r.buffer, r.byteOffset + o, Math.min(n, r.byteLength - o)));
      break;
    }
    case 15: p.pixel(i32(8), i32(12), color(16)); break;
    case 27: p.moveTo(i32(8), i32(12)); break;
    case 54: p.lineTo(i32(8), i32(12)); break;
    case 41: p.angleArc(i32(8), i32(12), u32(16), f32(20), f32(24)); break;
    case 42: p.ellipse(box(8)); break;
    case 43: p.rectangle(box(8)); break;
    case 44: p.roundRect(box(8), [i32(24), i32(28)]); break;
    case 45: case 46: case 47: case 55:
      p.arc(box(8), [i32(24), i32(28)], [i32(32), i32(36)], type === 45 ? 'arc' : type === 46 ? 'chord' : type === 47 ? 'pie' : 'arcTo');
      break;
    case 57: s.clockwise = u32(8) === 2; break;

    // Mapping
    case 9: s.we = [i32(8), i32(12)]; break;
    case 10: s.wo = [i32(8), i32(12)]; break;
    case 11: s.ve = [i32(8), i32(12)]; break;
    case 12: s.vo = [i32(8), i32(12)]; break;
    case 17: s.mapMode = u32(8); break;
    case 31: s.ve = [(s.ve[0] * i32(8)) / (i32(12) || 1), (s.ve[1] * i32(16)) / (i32(20) || 1)]; break;
    case 32: s.we = [(s.we[0] * i32(8)) / (i32(12) || 1), (s.we[1] * i32(16)) / (i32(20) || 1)]; break;
    case 35: s.world = xform(8); break;
    case 36: {
      const mode = u32(32);
      if (mode === 1) s.world = IDENTITY_MATRIX;
      else if (mode === 2) s.world = multiplyMatrix2D(s.world, xform(8));
      else if (mode === 3) s.world = multiplyMatrix2D(xform(8), s.world);
      else if (mode === 4) s.world = xform(8);
      break;
    }

    // State
    case 19: s.polyFill = u32(8) === 2 ? 'nonzero' : 'evenodd'; break;
    case 20: s.rop2 = u32(8); break;
    case 22: s.textAlign = u32(8); break;
    case 24: s.textColor = color(8); break;
    case 25: s.bkColor = color(8); break;
    case 33: p.save(); break;
    case 34: p.restore(i32(8)); break;
    case 58: {
      // Written as a whole number or as a floating-point one, depending on the program.
      const v = u32(8);
      s.miter = Math.max(1, Math.min(100, v < 10_000 ? v : f32(8) || 10));
      break;
    }

    // Objects
    case 37: p.select(u32(8)); break;
    case 40: p.remove(u32(8)); break;
    case 38: {
      const style = u32(12) & 0xf;
      const width = Math.abs(i32(16));
      const thin = width <= 1;
      p.create(u32(8), {
        kind: 'pen',
        color: color(24),
        width: thin ? 0 : width,
        cap: thin ? 'butt' : 'round',
        join: 'round',
        none: style === 5,
        dash: thin && THIN_DASH[style] ? { unit: 'p', values: THIN_DASH[style] } : undefined,
      });
      break;
    }
    case 95: {
      const full = u32(28);
      const style = full & 0xf;
      const wideLine = (full & 0x10000) !== 0;
      const brushStyle = u32(36);
      const n = Math.min(u32(48), 16, Math.floor((r.byteLength - 52) / 4));
      const user = style === 7 ? Array.from({ length: n }, (_, i) => u32(52 + i * 4)) : null;
      const ready = (wideLine ? WIDE_DASH : THIN_DASH)[style];
      p.create(u32(8), {
        kind: 'pen',
        color: brushStyle === 0 ? color(40) : tint(color(40), 0.6),
        width: wideLine ? Math.max(u32(32), 1e-3) : 0,
        cap: !wideLine ? 'butt' : (full & 0xf00) === 0x100 ? 'square' : (full & 0xf00) === 0x200 ? 'butt' : 'round',
        join: (full & 0xf000) === 0x1000 ? 'bevel' : (full & 0xf000) === 0x2000 ? 'miter' : 'round',
        none: style === 5 || brushStyle === 1,
        dash: user ? { unit: wideLine ? 'l' : 'p', values: user } : ready ? { unit: wideLine ? 'w' : 'p', values: ready } : undefined,
      });
      break;
    }
    case 39: {
      const style = u32(12);
      const c = color(16);
      p.create(u32(8), { kind: 'brush', color: style === 2 ? tint(c, 0.35) : c, none: style === 1, pattern: style === 2 });
      break;
    }
    case 93: case 94: {
      const bmp = decodeDib(r, u32(16), u32(20), u32(24), u32(28), 'none');
      let mean = '#c0c0c0';
      if (bmp && !bmp.encoded) {
        const t = [0, 0, 0];
        for (let i = 0; i < bmp.rgba.length; i += 4) for (let k = 0; k < 3; k++) t[k] += bmp.rgba[i + k];
        const n = bmp.rgba.length / 4;
        mean = rgbHex(Math.round(t[0] / n), Math.round(t[1] / n), Math.round(t[2] / n));
      }
      p.create(u32(8), { kind: 'brush', color: mean, pattern: true });
      break;
    }
    case 82: {
      const face = wide(40, 32).split('\0')[0].replace(/^@/, '');
      p.create(u32(8), {
        kind: 'font',
        height: i32(12),
        width: i32(16),
        angle: i32(20) / 10,
        bold: i32(28) >= 600,
        italic: r.getUint8(32) !== 0,
        underline: r.getUint8(33) !== 0,
        symbol: r.getUint8(35) === 2,
        family: face || 'Arial',
      });
      break;
    }

    // Paths and clipping
    case 59: p.beginPath(); break;
    case 60: p.endPath(); break;
    case 61: p.closeFigure(); break;
    case 62: p.paintPath(true, false); break;
    case 63: p.paintPath(true, true); break;
    case 64: p.paintPath(false, true); break;
    case 66: p.warn('A widened outline is drawn as its centre line'); break;
    case 67: p.clipToPath(u32(8)); break;
    case 68: p.discardPath(); break;
    case 26: p.warn('A moved clipping area may be slightly off'); break;
    case 28: p.metaRegion(); break;
    case 29: p.clipRect(box(8), true); break;
    case 30: p.clipRect(box(8), false); break;
    case 75: p.clipRegion(u32(8) >= 32 ? region(16, u32(8)) : null, u32(12)); break;
    case 71: {
      const b = p.brushAt(u32(28));
      if (b) p.fillRegion(region(32, u32(24)), b);
      break;
    }
    case 74: p.fillRegion(region(28, u32(24)), s.brush); break;

    // Text
    case 83: case 84: {
      const n = u32(44);
      const options = u32(52);
      const text = type === 84 ? wide(u32(48), n) : narrow(u32(48), n);
      const offDx = u32(72);
      const stride = options & 0x2000 ? 8 : 4;
      let advance = 0;
      if (offDx > 0) for (let i = 0; i < n && offDx + i * stride + 4 <= r.byteLength; i++) advance += i32(offDx + i * stride);
      p.text({ x: i32(36), y: i32(40), text, glyphs: (options & 0x10) !== 0, advanced: u32(24) === 2, advance, background: options & 2 ? box(56) : null });
      break;
    }
    case 108: {
      const options = u32(20);
      const o = options & 0x100 ? 36 : 52;
      const n = u32(16);
      const text = options & 0x200 ? narrow(o, n) : wide(o, n);
      p.text({ x: i32(8), y: i32(12), text, glyphs: (options & 0x10) !== 0, advanced: u32(24) === 2, advance: 0, background: options & 2 && !(options & 0x100) ? box(36) : null });
      break;
    }
    case 96: case 97: {
      const count = Math.min(u32(36), Math.floor((r.byteLength - 40) / 40));
      for (let i = 0; i < count; i++) {
        const o = 40 + i * 40;
        const text = type === 97 ? wide(u32(o + 12), u32(o + 8)) : narrow(u32(o + 12), u32(o + 8));
        p.text({ x: i32(o), y: i32(o + 4), text, glyphs: (u32(o + 16) & 0x10) !== 0, advanced: u32(24) === 2, advance: 0, background: null });
      }
      break;
    }

    // Pictures
    case 81: case 80: {
      const bmp = decodeDib(r, u32(48), u32(52), u32(56), u32(60), 'none');
      const [sx, sw, sh] = [i32(32), i32(40), i32(44)];
      // The source is measured from the bottom row of an ordinary (bottom-up) bitmap.
      const sy = bmp?.bottomUp ? bmp.height - i32(36) - sh : i32(36);
      if (type === 81) p.picture(bmp, [i32(24), i32(28), i32(72), i32(76)], [sx, sy, sw, sh], u32(68));
      else p.picture(bmp, [i32(24), i32(28), sw, sh], [sx, sy, sw, sh], SRCCOPY, { devSize: true });
      break;
    }
    case 76: case 77: case 78: case 114: case 116: {
      const dest = [i32(24), i32(28), i32(32), i32(36)];
      const rop = u32(40);
      if (u32(88) === 0) {
        if (type === 76 || type === 77 || type === 78) p.patBlt(dest, type === 78 ? rop & 0xffffff : rop);
        break;
      }
      const alphaFormat = type === 114 && ((rop >>> 24) & 1) === 1;
      let bmp = decodeDib(r, u32(84), u32(88), u32(92), u32(96), alphaFormat ? 'premultiplied' : 'none');
      const scaled = type !== 76 && type !== 78;
      const src = [i32(44), i32(48), scaled ? i32(100) : dest[2], scaled ? i32(104) : dest[3]];
      if (type === 116) bmp = keyOut(bmp, rgbHex(rop & 255, (rop >> 8) & 255, (rop >> 16) & 255));
      if (type === 78 && bmp && !bmp.encoded && u32(116) > 0) {
        const mask = decodeDib(r, u32(112), u32(116), u32(120), u32(124), 'none');
        // Here 1 (white) shows the picture.
        if (mask && !mask.encoded) {
          const inverse = mask.rgba.slice();
          for (let i = 0; i < inverse.length; i += 4) for (let k = 0; k < 3; k++) inverse[i + k] = 255 - inverse[i + k];
          bmp = cutOut(bmp, { ...mask, rgba: inverse });
        }
      }
      const plain = type === 114 || type === 116 || type === 78;
      p.picture(bmp, dest, src, plain ? SRCCOPY : rop, type === 114 ? { alpha: ((rop >>> 16) & 255) / 255 } : {});
      break;
    }
    case 79: {
      const bmp = decodeDib(r, u32(96), u32(100), u32(104), u32(108), 'none');
      p.picture(bmp, [0, 0, 1, 1], [i32(48), i32(52), i32(56), i32(60)], SRCCOPY, { corners: points(24, 3, false) });
      break;
    }
    case 118: {
      const nv = u32(24);
      const ns = u32(28);
      const mode = u32(32);
      const per = mode === 2 ? 3 : 2;
      const at = 36 + nv * 16;
      if (at + ns * per * 4 > r.byteLength) throw new RangeError('gradient');
      const vertices = Array.from({ length: nv }, (_, i) => {
        const o = 36 + i * 16;
        return { x: i32(o), y: i32(o + 4), color: rgbHex(u16(o + 8) >> 8, u16(o + 10) >> 8, u16(o + 12) >> 8) };
      });
      p.gradient(vertices, Array.from({ length: ns }, (_, i) => Array.from({ length: per }, (_, k) => u32(at + (i * per + k) * 4))), mode);
      break;
    }
    default:
      break; // Palettes, colour management, printer escapes: nothing to draw.
  }
}

/** The program named in the metafile's description ("Program\0Title\0"); the title is not kept. */
function programName(view: DataView): string | undefined {
  const n = view.getUint32(60, true);
  const o = view.getUint32(64, true);
  if (n === 0 || n > 1000 || o < 88 || o + n * 2 > view.byteLength) return undefined;
  let s = '';
  for (let i = 0; i < n; i++) {
    const c = view.getUint16(o + i * 2, true);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim() || undefined;
}

/** A screen pixel as programs count it: 96 to the inch. */
const SCREEN_PX_MM = 25.4 / 96;

/**
 * The size of a pixel in a copy that was laid out in screen pixels of 1/96 inch, or null when
 * the metafile's own figures are right.
 *
 * Canvas draws its copies that way whatever the monitor, and then states their size as that
 * many pixels of the monitor's real size. On a screen with small pixels (a laptop, a 4K
 * monitor) the drawing and its text come out too small: 8 pt text at about 5 pt.
 */
function screenPixelSize(app: string | undefined, device: readonly number[], mmPerPx: readonly [number, number]): [number, number] | null {
  if (!app || !/^canvas\b/i.test(app)) return null;
  // Recorded on a screen, not for a printer.
  const dpi = mmPerPx.map((v) => 25.4 / v);
  if (!(device[0] <= 16384 && device[1] <= 16384 && dpi.every((v) => v >= 40 && v <= 400))) return null;
  if (mmPerPx.every((v) => Math.abs(v / SCREEN_PX_MM - 1) < 0.02)) return null;
  return [SCREEN_PX_MM, SCREEN_PX_MM];
}

// ---------------------------------------------------------------------------------------------
// The frame
// ---------------------------------------------------------------------------------------------

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const noBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const isBox = (b: Box) => b.x1 >= b.x0 && b.y1 >= b.y0;

function addPoint(b: Box, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x < b.x0) b.x0 = x;
  if (y < b.y0) b.y0 = y;
  if (x > b.x1) b.x1 = x;
  if (y > b.y1) b.y1 = y;
}

/** The outlines of a path as runs of points, curves in short pieces. */
function outlinesOf(commands: readonly PathCommand[], m: Matrix2D): Array<{ pts: Array<[number, number]>; closed: boolean }> {
  const out: Array<{ pts: Array<[number, number]>; closed: boolean }> = [];
  let cur: Array<[number, number]> = [];
  let at: [number, number] = [0, 0];
  const end = (closed: boolean) => {
    if (cur.length > 1) out.push({ pts: cur, closed });
    cur = [];
  };
  const PIECES = 16;
  for (const c of commands) {
    if (c.op === 'Z') {
      const first = cur[0];
      end(true);
      if (first) at = first;
      continue;
    }
    const to = applyMatrix2D(m, c.x, c.y);
    if (c.op === 'M') {
      end(false);
      cur = [to];
    } else {
      if (cur.length === 0) cur = [at];
      if (c.op === 'L') {
        cur.push(to);
      } else {
        const q = applyMatrix2D(m, c.x1, c.y1);
        const c1: [number, number] = c.op === 'C' ? q : [at[0] + (2 / 3) * (q[0] - at[0]), at[1] + (2 / 3) * (q[1] - at[1])];
        const c2: [number, number] = c.op === 'C' ? applyMatrix2D(m, c.x2, c.y2) : [to[0] + (2 / 3) * (q[0] - to[0]), to[1] + (2 / 3) * (q[1] - to[1])];
        for (let i = 1; i <= PIECES; i++) {
          const t = i / PIECES;
          const u = 1 - t;
          cur.push([
            u * u * u * at[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * to[0],
            u * u * u * at[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * to[1],
          ]);
        }
      }
    }
    at = to;
  }
  end(false);
  return out;
}

/** The box of a path's outlines, without its pen. Null when it draws nothing. */
function boxOfCommands(commands: readonly PathCommand[], m: Matrix2D = IDENTITY_MATRIX): Box | null {
  const b = noBox();
  for (const o of outlinesOf(commands, m)) for (const [x, y] of o.pts) addPoint(b, x, y);
  return isBox(b) ? b : null;
}

/**
 * The box a pen covers when it draws these outlines: half its width to either side of every
 * piece, and beyond a line's end or around a corner only as far as its ends and corners go (a
 * flat end adds nothing, a round one half the width, a pointed corner its point).
 */
function boxOfPen(commands: readonly PathCommand[], m: Matrix2D, stroke: VectorStroke): Box {
  const b = noBox();
  const half = (stroke.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
  const cap = stroke.lineCap ?? 'butt';
  const join = stroke.lineJoin ?? 'miter';
  const limit = stroke.miterLimit ?? 10;
  const around = (p: readonly [number, number]) => {
    addPoint(b, p[0] - half, p[1] - half);
    addPoint(b, p[0] + half, p[1] + half);
  };
  for (const { pts: all, closed } of outlinesOf(commands, m)) {
    // Pieces of no length have no direction.
    const pts = all.filter((p, i) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 1e-9);
    if (closed && pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) <= 1e-9) pts.pop();
    if (pts.length < 2) {
      if (pts.length === 1 && cap !== 'butt') around(pts[0]);
      continue;
    }
    const n = pts.length;
    const pieces = closed ? n : n - 1;
    const dir = (i: number): [number, number] => {
      const p = pts[i % n];
      const q = pts[(i + 1) % n];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      return [(q[0] - p[0]) / len, (q[1] - p[1]) / len];
    };
    for (let i = 0; i < pieces; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % n];
      const [dx, dy] = dir(i);
      for (const e of [p, q]) {
        addPoint(b, e[0] - dy * half, e[1] + dx * half);
        addPoint(b, e[0] + dy * half, e[1] - dx * half);
      }
    }
    // Corners.
    for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
      const v = pts[i];
      if (join === 'round') {
        around(v);
      } else if (join === 'miter') {
        const a = dir((i - 1 + n) % n);
        const c = dir(i);
        const cos = -(a[0] * c[0] + a[1] * c[1]); // of the angle between the two pieces
        const sinHalf = Math.sqrt(Math.max(0, (1 - cos) / 2));
        if (sinHalf > 1e-6 && 1 / sinHalf <= limit) {
          // The point lies on the outer side, along the bisector, half / sin(angle / 2) away.
          let bx = a[0] - c[0];
          let by = a[1] - c[1];
          const len = Math.hypot(bx, by);
          if (len > 1e-9) {
            bx /= len;
            by /= len;
            addPoint(b, v[0] + (bx * half) / sinHalf, v[1] + (by * half) / sinHalf);
          }
        }
      }
    }
    // Ends.
    if (!closed && cap !== 'butt') {
      const first = dir(0);
      const last = dir(n - 2);
      const ends: Array<[readonly [number, number], [number, number]]> = [
        [pts[0], [-first[0], -first[1]]],
        [pts[n - 1], last],
      ];
      for (const [p, d] of ends) {
        if (cap === 'round') around(p);
        else {
          addPoint(b, p[0] + d[0] * half - d[1] * half, p[1] + d[1] * half + d[0] * half);
          addPoint(b, p[0] + d[0] * half + d[1] * half, p[1] + d[1] * half - d[0] * half);
        }
      }
    }
  }
  return b;
}

/**
 * The frame, widened by what the pens of the shapes inside it need. A shape counts when its own
 * outline lies within the frame, give or take the screen pixel (`slack`) frames are rounded to:
 * then the frame was drawn around it, and only its pen is missing. What reaches further out was
 * left out of the frame by the program and stays cut. Text is not measured: its width depends
 * on the font.
 */
function frameWithPens(
  frame: { x: number; y: number; width: number; height: number },
  items: readonly VectorItem[],
  slack: number,
): { x: number; y: number; width: number; height: number } {
  const f: Box = { x0: frame.x, y0: frame.y, x1: frame.x + frame.width, y1: frame.y + frame.height };
  const out: Box = { ...f };
  const inside = (b: Box) => b.x0 >= f.x0 - slack && b.y0 >= f.y0 - slack && b.x1 <= f.x1 + slack && b.y1 <= f.y1 + slack;
  const walk = (list: readonly VectorItem[], parent: Matrix2D, within: Box | null): void => {
    for (const item of list) {
      const m = item.transform ? multiplyMatrix2D(parent, item.transform) : parent;
      if (item.type === 'group') {
        let clip = within;
        if (item.clip) {
          const c = boxOfCommands(item.clip.commands, item.clip.transform ? multiplyMatrix2D(m, item.clip.transform) : m);
          if (!c) continue;
          clip = clip ? { x0: Math.max(clip.x0, c.x0), y0: Math.max(clip.y0, c.y0), x1: Math.min(clip.x1, c.x1), y1: Math.min(clip.y1, c.y1) } : c;
          if (!isBox(clip)) continue;
        }
        walk(item.items, m, clip);
        continue;
      }
      let shape: Box | null = null;
      let ink: Box | null = null;
      if (item.type === 'path') {
        shape = boxOfCommands(item.commands, m);
        ink = shape && item.stroke && item.stroke.width > 0 ? boxOfPen(item.commands, m, item.stroke) : shape;
      } else if (item.type === 'image') {
        shape = noBox();
        for (const x of [item.x, item.x + item.width]) for (const y of [item.y, item.y + item.height]) addPoint(shape, ...applyMatrix2D(m, x, y));
        ink = shape;
      }
      if (!shape || !ink || !isBox(ink) || !inside(shape)) continue;
      if (within) ink = { x0: Math.max(ink.x0, within.x0), y0: Math.max(ink.y0, within.y0), x1: Math.min(ink.x1, within.x1), y1: Math.min(ink.y1, within.y1) };
      if (!isBox(ink)) continue;
      out.x0 = Math.min(out.x0, ink.x0);
      out.y0 = Math.min(out.y0, ink.y0);
      out.x1 = Math.max(out.x1, ink.x1);
      out.y1 = Math.max(out.y1, ink.y1);
    }
  };
  walk(items, IDENTITY_MATRIX, null);
  if (out.x0 === f.x0 && out.y0 === f.y0 && out.x1 === f.x1 && out.y1 === f.y1) return frame;
  // Outwards to the stored precision, so rounding cuts nothing off again.
  const x = Math.floor(out.x0 * 1e4) / 1e4;
  const y = Math.floor(out.y0 * 1e4) / 1e4;
  return { x, y, width: Math.ceil((out.x1 - x) * 1e4) / 1e4, height: Math.ceil((out.y1 - y) * 1e4) / 1e4 };
}

/** Convert an enhanced metafile into a vector drawing, in millimetres. */
export function importEmfAsVectorDrawing(bytes: Uint8Array): ImportedVector {
  if (!isEmf(bytes)) throw new VectorImportError('not-emf', 'This file is not a Windows metafile (EMF).');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = view.getUint32(4, true);
  const i32 = (o: number) => view.getInt32(o, true);
  const device = [i32(72), i32(76)];
  let mm = [i32(80), i32(84)];
  if (headerSize >= 108 && bytes.length >= 108 && i32(100) > 0 && i32(104) > 0) mm = [i32(100) / 1000, i32(104) / 1000];
  if (!device.every((v) => v > 0) || !mm.every((v) => v > 0)) throw new VectorImportError('corrupt', 'The metafile is damaged: it states no page size.');
  let mmPerPx: [number, number] = [mm[0] / device[0], mm[1] / device[1]];

  let frame = { x: i32(24) / 100, y: i32(28) / 100, width: (i32(32) - i32(24)) / 100, height: (i32(36) - i32(28)) / 100 };
  if (!(frame.width > 0 && frame.height > 0)) {
    frame = { x: i32(8) * mmPerPx[0], y: i32(12) * mmPerPx[1], width: (i32(16) - i32(8) + 1) * mmPerPx[0], height: (i32(20) - i32(12) + 1) * mmPerPx[1] };
  }
  if (!(frame.width > 0 && frame.height > 0)) throw new VectorImportError('corrupt', 'The metafile is empty.');
  const app = programName(view);
  const real = screenPixelSize(app, device, mmPerPx);
  if (real) {
    frame = { x: (frame.x * real[0]) / mmPerPx[0], y: (frame.y * real[1]) / mmPerPx[1], width: (frame.width * real[0]) / mmPerPx[0], height: (frame.height * real[1]) / mmPerPx[1] };
    mmPerPx = real;
  }

  const player = new EmfPlayer(mmPerPx, frame);
  let plusOnly = false;
  let damaged = 0;
  for (let at = 0, n = 0; at + 8 <= bytes.length && n < MAX_RECORDS; n++) {
    const type = view.getUint32(at, true);
    const size = view.getUint32(at + 4, true);
    if (size < 8 || at + size > bytes.length) {
      damaged += 1;
      break;
    }
    if (type === 14) break;
    if (type === 70 && size >= 28 && view.getUint32(at + 12, true) === 0x2b464d45) {
      // EMF+ header: bit 0 says ordinary records draw the same picture.
      if (view.getUint16(at + 16, true) === 0x4001 && (view.getUint16(at + 18, true) & 1) === 0) plusOnly = true;
    } else if (type !== 1) {
      try {
        playRecord(player, type, new DataView(bytes.buffer, bytes.byteOffset + at, size));
      } catch (e) {
        if (!(e instanceof RangeError)) throw e;
        damaged += 1; // One bad record does not spoil the rest.
      }
    }
    at += size;
  }
  player.flushMask();

  if (plusOnly) {
    throw new VectorImportError('emf-unsupported', 'This metafile holds only "EMF+" drawing commands, which cannot be read. Copy or save the drawing as SVG or PDF instead.');
  }
  if (player.glyphText > 0) {
    throw new VectorImportError('emf-unsupported', 'The text in this metafile is stored without its letters. Copy or save the drawing as SVG or PDF instead.');
  }
  if (player.drawn === 0) {
    throw new VectorImportError('corrupt', damaged > 0 ? 'The metafile is damaged and could not be read.' : 'The metafile is empty.');
  }
  if (damaged > 0) player.warn('Part of the metafile is damaged and was left out');

  frame = frameWithPens(frame, player.items, Math.max(mmPerPx[0], mmPerPx[1]));
  const drawing: VectorDrawing = {
    viewBox: { x: round4(frame.x), y: round4(frame.y), width: round4(frame.width), height: round4(frame.height) },
    intrinsicWidthMm: round4(frame.width),
    intrinsicHeightMm: round4(frame.height),
    items: player.items,
    warnings: player.warnings,
  };
  if (app) drawing.sourceApp = app;
  return { drawing, pageCount: 1 };
}
