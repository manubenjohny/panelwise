/**
 * PDF content-stream writer for imported vector diagrams (`SceneVectorNode`).
 *
 * The drawing's display list (`VectorDrawing`, see `@sigcurve/stat-core` scene/vector.ts) is
 * written back out as real PDF vector graphics: every transform becomes a `cm`, paths keep
 * their Bézier curves (`m l c h`, quadratics elevated to cubics), clip paths become `W n` /
 * `W* n`, gradients become axial / radial shadings painted with `sh` inside the path clip,
 * text stays live (`BT … Tf … Tj ET`) and embedded pictures are image XObjects (`Do`).
 *
 * Resources (images, alpha states, shadings, fonts) are requested from a `PdfResourceSink`
 * supplied by the PDF document writer, which owns object numbering.
 *
 * Coordinate chain, applied with `cm` from the outside in:
 *   page flip (mm → pt, y up)  ×  node placement (drawing user units → mm)  ×  item transforms.
 * Inside that chain the drawing's own y-down user space is preserved, so text is drawn with a
 * text matrix `[1 0 0 -1 x y]` that undoes the flip and keeps glyphs upright.
 *
 * Semantics: a path or text item whose `fill` is `undefined` is filled black (SVG default);
 * `fill: null` means no fill. `stroke` undefined or null means no stroke; a stroke with
 * width ≤ 0 is not drawn.
 *
 * Approximations (documented, intentional):
 * - Group opacity is multiplied down into the children (no transparency groups), so
 *   overlapping children of a translucent group show through each other.
 * - Gradient `spread` reflect/repeat is painted as pad.
 * - Gradient stop opacity uses `sink.softMaskForShading` when the sink provides it; otherwise
 *   the mean stop opacity becomes a constant fill alpha.
 * - Gradient strokes (and gradient text fills) use the mean stop colour.
 * - Text anchoring (middle / end) uses an approximate standard-14 advance width.
 * - The node's own `clipId` (a document clip rectangle) is the caller's job; this writer
 *   only clips to the node rectangle.
 *
 * Pure TypeScript, no DOM, no Node builtins.
 */

import {
  MM_TO_PT,
  applyMatrix2D,
  multiplyMatrix2D,
  type Matrix2D,
  type PathCommand,
  type SceneVectorNode,
  type VectorGradientStop,
  type VectorGroupItem,
  type VectorImageItem,
  type VectorItem,
  type VectorLinearGradient,
  type VectorPaint,
  type VectorPathItem,
  type VectorRadialGradient,
  type VectorStroke,
  type VectorTextItem,
  pushAll,
} from '@sigcurve/stat-core';
import { standardTextWidth } from './standard-font-widths.js';
import { fontRuns, fontRunsWidth, pdfTextObject, type TextWidth } from './text-runs.js';

// ---------------------------------------------------------------------------
// Public sink interface
// ---------------------------------------------------------------------------

export interface PdfImageRequest {
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…`. */
  href: string;
  mimeType: 'image/png' | 'image/jpeg';
  pixelWidth: number;
  pixelHeight: number;
}

export interface PdfShading {
  type: 'axial' | 'radial';
  /**
   * In the shading's own space. Axial: `[x0, y0, x1, y1]`. Radial: `[x0, y0, r0, x1, y1, r1]`
   * (start circle = SVG focal point with radius 0, end circle = the gradient circle).
   */
  coords: number[];
  /** Sorted, offsets 0…1, always starting at 0 and ending at 1. Colour components 0…1. */
  stops: Array<{ offset: number; color: [number, number, number] }>;
  extend: [boolean, boolean];
}

export interface PdfResourceSink {
  /** XObject name (e.g. 'Im1') drawing the picture into the unit square (PDF image convention). */
  image(req: PdfImageRequest): string;
  /** ExtGState name for fill/stroke alpha, or null when both are 1. */
  alpha(fillAlpha: number, strokeAlpha: number): string | null;
  /** Shading name (e.g. 'Sh1') for `sh` / pattern use. */
  shading(def: PdfShading): string;
  /**
   * Soft-mask ExtGState for gradient stop opacity — OPTIONAL: return null if unsupported.
   * The `gs` is invoked after the gradient's `cm`, i.e. the mask group is painted in the
   * shading's own space (use a generous `/BBox`). `pdfAlphaShadingDictionary` builds the
   * DeviceGray luminosity shading for the mask.
   */
  softMaskForShading?(def: PdfShading, alphaStops: Array<{ offset: number; alpha: number }>): string | null;
  /** Font resource name for a standard 14 font: weight/style/family mapped to Helvetica, Times or Courier families. */
  font(weight: 'normal' | 'bold', style: 'normal' | 'italic', family?: string): string;
  /** Font resource name for the standard Symbol font (Greek letters, mathematical signs). */
  symbolFont(): string;
  /** Encode text to a PDF string literal body (WinAnsi), without parentheses. */
  encodeText(text: string): string;
}

// ---------------------------------------------------------------------------
// Shared helpers (also used by vector-ps.ts and vector-raster.ts)
// ---------------------------------------------------------------------------

/**
 * Format a number for PDF / PostScript: ~7 significant digits, never exponent notation,
 * non-finite values become 0.
 */
export function fmtVecNum(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const v = Math.max(-1e9, Math.min(1e9, n));
  const abs = Math.abs(v);
  if (abs < 1e-9) return '0';
  const digits = Math.max(0, Math.min(9, 6 - Math.floor(Math.log10(abs))));
  let s = v.toFixed(digits);
  if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0' || s === '') s = '0';
  return s;
}

export function fmtVecMatrix(m: Matrix2D): string {
  return m.map(fmtVecNum).join(' ');
}

/** `#rgb` / `#rrggbb` → components 0…1 (unparseable → black). */
export function parseVectorColor(color: string | undefined): [number, number, number] {
  if (!color) return [0, 0, 0];
  const clean = color.trim().replace(/^#/, '');
  let hex = clean;
  if (/^[0-9a-fA-F]{3}$/.test(clean)) hex = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
  if (!/^[0-9a-fA-F]{6}/.test(hex)) return [0, 0, 0];
  return [
    Number.parseInt(hex.slice(0, 2), 16) / 255,
    Number.parseInt(hex.slice(2, 4), 16) / 255,
    Number.parseInt(hex.slice(4, 6), 16) / 255,
  ];
}

export function rgbUnitToHex(rgb: readonly [number, number, number]): string {
  return (
    '#' +
    rgb
      .map((c) =>
        Math.max(0, Math.min(255, Math.round((Number.isFinite(c) ? c : 0) * 255)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export function matrixDeterminant(m: Matrix2D): number {
  return m[0] * m[3] - m[1] * m[2];
}

/** True when the matrix is finite and invertible (a usable transform). */
export function isUsableMatrix(m: Matrix2D): boolean {
  if (!m.every((v) => Number.isFinite(v))) return false;
  return Math.abs(matrixDeterminant(m)) > 1e-12;
}

export function isIdentityMatrix(m: Matrix2D): boolean {
  return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
}

/**
 * Drawing user units → mm for a vector node: `node.sourceRect ?? drawing.viewBox` is stretched
 * onto the node rectangle (offset by the parent translation). Null when degenerate.
 */
export function vectorPlacementMatrix(
  node: SceneVectorNode,
  offsetXMm = 0,
  offsetYMm = 0,
): Matrix2D | null {
  const src = node.sourceRect ?? node.drawing.viewBox;
  if (!src || !(src.width > 0) || !(src.height > 0)) return null;
  if (!(node.width > 0) || !(node.height > 0)) return null;
  const sx = node.width / src.width;
  const sy = node.height / src.height;
  const m: Matrix2D = [sx, 0, 0, sy, node.x + offsetXMm - src.x * sx, node.y + offsetYMm - src.y * sy];
  return isUsableMatrix(m) ? m : null;
}

export interface ResolvedGradientStop {
  offset: number;
  rgb: [number, number, number];
  alpha: number;
}

/**
 * SVG stop resolution: offsets clamped to 0…1 and made non-decreasing; padded with copies of
 * the first / last stop so the list always spans exactly 0 → 1. Empty input → empty output.
 */
export function resolveGradientStops(stops: readonly VectorGradientStop[] | undefined): ResolvedGradientStop[] {
  const out: ResolvedGradientStop[] = [];
  let prev = 0;
  for (const s of stops ?? []) {
    const offset = Math.max(prev, clamp01(s.offset));
    prev = offset;
    out.push({ offset, rgb: parseVectorColor(s.color), alpha: clamp01(s.opacity ?? 1) });
  }
  if (out.length === 0) return out;
  if (out[0].offset > 0) out.unshift({ ...out[0], offset: 0 });
  if (out[out.length - 1].offset < 1) out.push({ ...out[out.length - 1], offset: 1 });
  return out;
}

/** Colour and alpha of resolved stops at gradient parameter `t` (clamped, pad). */
export function sampleGradientStops(
  stops: readonly ResolvedGradientStop[],
  t: number,
): { rgb: [number, number, number]; alpha: number } {
  if (stops.length === 0) return { rgb: [0, 0, 0], alpha: 0 };
  const tt = clamp01(t);
  if (tt <= stops[0].offset) return { rgb: [...stops[0].rgb], alpha: stops[0].alpha };
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (tt <= b.offset) {
      const span = b.offset - a.offset;
      const f = span > 1e-12 ? (tt - a.offset) / span : 1;
      return {
        rgb: [a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f, a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f, a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f],
        alpha: a.alpha + (b.alpha - a.alpha) * f,
      };
    }
  }
  const last = stops[stops.length - 1];
  return { rgb: [...last.rgb], alpha: last.alpha };
}

/** Mean colour / alpha of a paint (integral of the piecewise-linear gradient over 0…1). */
export function meanPaintColor(paint: VectorPaint): { rgb: [number, number, number]; alpha: number } {
  if (paint.type === 'solid') return { rgb: parseVectorColor(paint.color), alpha: 1 };
  const stops = resolveGradientStops(paint.stops);
  if (stops.length === 0) return { rgb: [0, 0, 0], alpha: 0 };
  if (stops.length === 1) return { rgb: [...stops[0].rgb], alpha: stops[0].alpha };
  const acc = [0, 0, 0, 0];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    const w = b.offset - a.offset;
    acc[0] += (w * (a.rgb[0] + b.rgb[0])) / 2;
    acc[1] += (w * (a.rgb[1] + b.rgb[1])) / 2;
    acc[2] += (w * (a.rgb[2] + b.rgb[2])) / 2;
    acc[3] += (w * (a.alpha + b.alpha)) / 2;
  }
  return { rgb: [acc[0], acc[1], acc[2]], alpha: acc[3] };
}

export type ResolvedVectorPaint =
  | { kind: 'none' }
  | { kind: 'solid'; rgb: [number, number, number]; alpha: number }
  | {
      kind: 'gradient';
      shading: PdfShading;
      /** Gradient space → item local space. */
      matrix: Matrix2D;
      stops: ResolvedGradientStop[];
      mean: { rgb: [number, number, number]; alpha: number };
      source: VectorLinearGradient | VectorRadialGradient;
    };

/**
 * Resolve a fill paint: degenerate gradients collapse to a solid colour as SVG specifies
 * (one stop → that stop, zero-length vector / zero radius → last stop, no stops → none).
 */
export function resolveVectorPaint(paint: VectorPaint | null | undefined): ResolvedVectorPaint {
  if (!paint) return { kind: 'none' };
  if (paint.type === 'solid') return { kind: 'solid', rgb: parseVectorColor(paint.color), alpha: 1 };
  const stops = resolveGradientStops(paint.stops);
  if (stops.length === 0) return { kind: 'none' };
  const last = stops[stops.length - 1];
  const solidOf = (s: ResolvedGradientStop): ResolvedVectorPaint => ({ kind: 'solid', rgb: [...s.rgb], alpha: s.alpha });
  if ((paint.stops ?? []).length === 1) return solidOf(stops[0]);
  const matrix: Matrix2D = paint.transform ?? [1, 0, 0, 1, 0, 0];
  if (!isUsableMatrix(matrix)) return { kind: 'none' };
  let coords: number[];
  if (paint.type === 'linear') {
    const vals = [paint.x1, paint.y1, paint.x2, paint.y2];
    if (!vals.every(Number.isFinite)) return { kind: 'none' };
    if (Math.hypot(paint.x2 - paint.x1, paint.y2 - paint.y1) < 1e-12) return solidOf(last);
    coords = vals;
  } else {
    if (![paint.cx, paint.cy, paint.r].every(Number.isFinite)) return { kind: 'none' };
    if (!(paint.r > 1e-12)) return solidOf(last);
    let fx = Number.isFinite(paint.fx) ? (paint.fx as number) : paint.cx;
    let fy = Number.isFinite(paint.fy) ? (paint.fy as number) : paint.cy;
    // SVG 1.1: a focal point outside the end circle is moved onto (just inside) it.
    const d = Math.hypot(fx - paint.cx, fy - paint.cy);
    const maxD = paint.r * 0.999;
    if (d > maxD) {
      fx = paint.cx + ((fx - paint.cx) * maxD) / d;
      fy = paint.cy + ((fy - paint.cy) * maxD) / d;
    }
    coords = [fx, fy, 0, paint.cx, paint.cy, paint.r];
  }
  const shading: PdfShading = {
    type: paint.type === 'linear' ? 'axial' : 'radial',
    coords,
    stops: stops.map((s) => ({ offset: s.offset, color: [...s.rgb] as [number, number, number] })),
    extend: [true, true],
  };
  return { kind: 'gradient', shading, matrix, stops, mean: meanPaintColor(paint), source: paint };
}

/** Solid colour + alpha for paints that cannot be gradients (strokes, text): gradients → mean colour. */
export function flatPaintColor(paint: VectorPaint | null | undefined): { rgb: [number, number, number]; alpha: number } | null {
  if (!paint) return null;
  const r = resolveVectorPaint(paint);
  if (r.kind === 'none') return null;
  if (r.kind === 'solid') return { rgb: r.rgb, alpha: r.alpha };
  return r.mean;
}

/**
 * Function dictionary (Type 2 for two stops, Type 3 stitching otherwise) — identical syntax
 * in PDF and PostScript, so it can be used inline in both.
 */
function shadingFunctionDict(stops: ReadonlyArray<{ offset: number; components: number[] }>): string {
  const segs: Array<{ a: number[]; b: number[]; t0: number; t1: number }> = [];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1];
    const b = stops[i];
    if (b.offset - a.offset > 1e-9) segs.push({ a: a.components, b: b.components, t0: a.offset, t1: b.offset });
  }
  if (segs.length === 0) {
    const c = stops.length > 0 ? stops[stops.length - 1].components : [0];
    segs.push({ a: c, b: c, t0: 0, t1: 1 });
  }
  const fn = (a: number[], b: number[]) =>
    `<< /FunctionType 2 /Domain [0 1] /C0 [${a.map(fmtVecNum).join(' ')}] /C1 [${b.map(fmtVecNum).join(' ')}] /N 1 >>`;
  if (segs.length === 1) return fn(segs[0].a, segs[0].b);
  const bounds = segs.slice(1).map((s) => fmtVecNum(s.t0));
  return `<< /FunctionType 3 /Domain [0 1] /Functions [${segs.map((s) => fn(s.a, s.b)).join(' ')}] /Bounds [${bounds.join(' ')}] /Encode [${segs.map(() => '0 1').join(' ')}] >>`;
}

/**
 * Inline shading dictionary (ShadingType 2 axial / 3 radial) with arbitrary colour components
 * per stop — identical syntax in PDF and PostScript Level 3.
 */
export function shadingDictionaryWithStops(
  def: PdfShading,
  colorSpace: string,
  stops: ReadonlyArray<{ offset: number; components: number[] }>,
): string {
  return `<< /ShadingType ${def.type === 'axial' ? 2 : 3} /ColorSpace ${colorSpace} /Coords [${def.coords.map(fmtVecNum).join(' ')}] /Extend [${def.extend[0]} ${def.extend[1]}] /Function ${shadingFunctionDict(stops)} >>`;
}

/** Inline DeviceRGB shading dictionary (valid PDF and PostScript Level 3 syntax). */
export function pdfShadingDictionary(def: PdfShading): string {
  return shadingDictionaryWithStops(
    def,
    '/DeviceRGB',
    def.stops.map((s) => ({ offset: s.offset, components: [...s.color] })),
  );
}

/** DeviceGray shading of stop opacities, for a luminosity soft mask matching `def`. */
export function pdfAlphaShadingDictionary(def: PdfShading, alphaStops: ReadonlyArray<{ offset: number; alpha: number }>): string {
  return shadingDictionaryWithStops(
    def,
    '/DeviceGray',
    alphaStops.map((s) => ({ offset: s.offset, components: [clamp01(s.alpha)] })),
  );
}

export type StandardFontFamily = 'Helvetica' | 'Times' | 'Courier';

/** Map a CSS font-family list onto one of the standard-14 families. */
export function standardFontFamily(family?: string): StandardFontFamily {
  if (!family) return 'Helvetica';
  for (const raw of family.split(',')) {
    const f = raw.trim().replace(/^["']|["']$/g, '').toLowerCase();
    if (!f) continue;
    if (/courier|mono|consol|menlo|monaco|typewriter|code/.test(f)) return 'Courier';
    if (/sans|helvetica|arial|verdana|tahoma|calibri|segoe|roboto|inter|lato|futura|gill|univers|frutiger|myriad|avenir|nunito|montserrat|system-ui/.test(f)) {
      return 'Helvetica';
    }
    if (/times|serif|georgia|garamond|cambria|palatino|book|minion|baskerville|charter|roman|caslon|didot|bodoni/.test(f)) {
      return 'Times';
    }
  }
  return 'Helvetica';
}

/** Standard-14 PostScript font name, e.g. `Helvetica-BoldOblique`, `Times-Italic`. */
export function standardFontName(
  weight: 'normal' | 'bold' | undefined,
  style: 'normal' | 'italic' | undefined,
  family?: string,
): string {
  const fam = standardFontFamily(family);
  const bold = weight === 'bold';
  const italic = style === 'italic';
  if (fam === 'Times') {
    if (bold && italic) return 'Times-BoldItalic';
    if (bold) return 'Times-Bold';
    if (italic) return 'Times-Italic';
    return 'Times-Roman';
  }
  const slant = 'Oblique';
  if (bold && italic) return `${fam}-Bold${slant}`;
  if (bold) return `${fam}-Bold`;
  if (italic) return `${fam}-${slant}`;
  return fam;
}

const textWidthIn = (weight?: 'normal' | 'bold', style?: 'normal' | 'italic', family?: string): TextWidth =>
  (text, size, italic, bold) => standardTextWidth(text, size, standardFontName(bold ? 'bold' : weight, italic ? 'italic' : style, family));

/** Width of a label (same units as `fontSize`) in a standard-14 font, with its small and Greek letters. */
export function labelWidth(
  text: string,
  fontSize: number,
  weight: 'normal' | 'bold' | undefined,
  style: 'normal' | 'italic' | undefined,
  family?: string,
): number {
  return fontRunsWidth(fontRuns(text, '−'), fontSize, textWidthIn(weight, style, family));
}

/** Normalised SVG dash array (null when solid): odd lists doubled, invalid / all-zero → solid. */
export function normalizeDashArray(dash: readonly number[] | undefined): number[] | null {
  if (!dash || dash.length === 0) return null;
  if (dash.some((d) => !Number.isFinite(d) || d < 0)) return null;
  const sum = dash.reduce((s, d) => s + d, 0);
  if (!(sum > 0)) return null;
  return dash.length % 2 === 1 ? [...dash, ...dash] : [...dash];
}

export interface PathOpNames {
  move: string;
  line: string;
  curve: string;
  close: string;
}

/**
 * Serialise path commands to `x y move`, `x y line`, `x1 y1 x2 y2 x y curve`, `close`
 * (quadratics elevated to cubics, implicit start at 0,0, a `move` re-issued after a close when
 * drawing continues). Points are optionally pre-transformed by `m`. Returns null when the path
 * has no drawable segment.
 */
export function pathCommandsToOps(
  commands: readonly PathCommand[],
  names: PathOpNames,
  m?: Matrix2D,
): string[] | null {
  const out: string[] = [];
  const pt = (x: number, y: number): string => {
    const [px, py] = m ? applyMatrix2D(m, x, y) : [x, y];
    return `${fmtVecNum(px)} ${fmtVecNum(py)}`;
  };
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let open = false; // a subpath is started
  let segments = 0;
  const ensureStart = (): void => {
    if (!open) {
      out.push(`${pt(cx, cy)} ${names.move}`);
      sx = cx;
      sy = cy;
      open = true;
    }
  };
  for (const c of commands) {
    switch (c.op) {
      case 'M':
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        cx = c.x;
        cy = c.y;
        sx = cx;
        sy = cy;
        out.push(`${pt(cx, cy)} ${names.move}`);
        open = true;
        break;
      case 'L':
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        ensureStart();
        out.push(`${pt(c.x, c.y)} ${names.line}`);
        cx = c.x;
        cy = c.y;
        segments++;
        break;
      case 'C':
        if (![c.x1, c.y1, c.x2, c.y2, c.x, c.y].every(Number.isFinite)) return null;
        ensureStart();
        out.push(`${pt(c.x1, c.y1)} ${pt(c.x2, c.y2)} ${pt(c.x, c.y)} ${names.curve}`);
        cx = c.x;
        cy = c.y;
        segments++;
        break;
      case 'Q': {
        if (![c.x1, c.y1, c.x, c.y].every(Number.isFinite)) return null;
        ensureStart();
        const c1x = cx + (2 / 3) * (c.x1 - cx);
        const c1y = cy + (2 / 3) * (c.y1 - cy);
        const c2x = c.x + (2 / 3) * (c.x1 - c.x);
        const c2y = c.y + (2 / 3) * (c.y1 - c.y);
        out.push(`${pt(c1x, c1y)} ${pt(c2x, c2y)} ${pt(c.x, c.y)} ${names.curve}`);
        cx = c.x;
        cy = c.y;
        segments++;
        break;
      }
      case 'Z':
        if (open) {
          out.push(names.close);
          open = false;
          cx = sx;
          cy = sy;
        }
        break;
    }
  }
  return segments > 0 ? out : null;
}

const PDF_PATH_OPS: PathOpNames = { move: 'm', line: 'l', curve: 'c', close: 'h' };

const LINE_CAP: Record<string, number> = { butt: 0, round: 1, square: 2 };
const LINE_JOIN: Record<string, number> = { miter: 0, round: 1, bevel: 2 };

/** Stroke geometry parameters in a writer-neutral form. */
export function strokeGeometry(stroke: VectorStroke): {
  width: number;
  cap: number;
  join: number;
  miterLimit: number;
  dash: number[] | null;
  dashOffset: number;
} {
  const ml = stroke.miterLimit;
  return {
    width: stroke.width,
    cap: LINE_CAP[stroke.lineCap ?? 'butt'] ?? 0,
    join: LINE_JOIN[stroke.lineJoin ?? 'miter'] ?? 0,
    miterLimit: Number.isFinite(ml) && (ml as number) >= 1 ? (ml as number) : 4,
    dash: normalizeDashArray(stroke.dash),
    dashOffset: Number.isFinite(stroke.dashOffset) ? (stroke.dashOffset as number) : 0,
  };
}

/** Usable stroke (non-null, positive finite width, visible paint) or null. */
export function activeStroke(stroke: VectorStroke | null | undefined): VectorStroke | null {
  if (!stroke || !stroke.paint) return null;
  if (!Number.isFinite(stroke.width) || stroke.width <= 0) return null;
  return stroke;
}

const BLACK: VectorPaint = { type: 'solid', color: '#000000' };

/** SVG default: an absent fill is black, `null` is none. */
export function effectiveFill(fill: VectorPaint | null | undefined): VectorPaint | null {
  return fill === undefined ? BLACK : fill;
}

// ---------------------------------------------------------------------------
// PDF writer
// ---------------------------------------------------------------------------

function rgbOp(rgb: readonly [number, number, number], op: 'rg' | 'RG'): string {
  return `${rgb.map((c) => fmtVecNum(clamp01(c))).join(' ')} ${op}`;
}

function pdfStrokeState(stroke: VectorStroke): string[] {
  const g = strokeGeometry(stroke);
  const out = [`${fmtVecNum(g.width)} w`, `${g.cap} J`, `${g.join} j`, `${fmtVecNum(g.miterLimit)} M`];
  if (g.dash) out.push(`[${g.dash.map(fmtVecNum).join(' ')}] ${fmtVecNum(g.dashOffset)} d`);
  return out;
}

interface PdfEmitContext {
  sink: PdfResourceSink;
  out: string[];
}

function emitPdfTransform(ctx: PdfEmitContext, m: Matrix2D | undefined): boolean {
  if (!m || isIdentityMatrix(m)) return true;
  if (!isUsableMatrix(m)) return false;
  ctx.out.push(`${fmtVecMatrix(m)} cm`);
  return true;
}

function emitPdfPath(ctx: PdfEmitContext, item: VectorPathItem, opacity: number): void {
  const segs = pathCommandsToOps(item.commands ?? [], PDF_PATH_OPS);
  if (!segs) return;
  const evenOdd = item.fillRule === 'evenodd';
  const fill = resolveVectorPaint(effectiveFill(item.fill));
  const fillAlphaBase = opacity * clamp01(item.fillOpacity ?? 1);
  const stroke = activeStroke(item.stroke);
  const strokeFlat = stroke ? flatPaintColor(stroke.paint) : null;
  const strokeAlpha = stroke && strokeFlat ? opacity * clamp01(stroke.opacity ?? 1) * strokeFlat.alpha : 0;
  const hasStroke = Boolean(stroke && strokeFlat && strokeAlpha > 0);
  const { out, sink } = ctx;
  const path = segs.join(' ');

  if (fill.kind === 'gradient' && fillAlphaBase > 0) {
    const alphaStops = fill.stops.map((s) => ({ offset: s.offset, alpha: s.alpha }));
    const translucentStops = alphaStops.some((s) => s.alpha < 0.999);
    out.push('q');
    out.push(`${path} ${evenOdd ? 'W*' : 'W'} n`);
    // Gradient space → item space; the shading (and any soft mask) live in gradient space.
    emitPdfTransform(ctx, fill.matrix);
    const softMask =
      translucentStops && sink.softMaskForShading ? sink.softMaskForShading(fill.shading, alphaStops) : null;
    // Without a soft mask the mean stop opacity becomes a constant alpha.
    const gs = sink.alpha(softMask || !translucentStops ? fillAlphaBase : fillAlphaBase * fill.mean.alpha, 1);
    if (gs) out.push(`/${gs} gs`);
    if (softMask) out.push(`/${softMask} gs`);
    out.push(`/${sink.shading(fill.shading)} sh`);
    out.push('Q');
  }

  const solidFill = fill.kind === 'solid' && fillAlphaBase * fill.alpha > 0 ? fill : null;
  if (!solidFill && !hasStroke) return;
  const fillAlpha = solidFill ? fillAlphaBase * solidFill.alpha : 1;
  out.push('q');
  const gs = sink.alpha(solidFill ? fillAlpha : 1, hasStroke ? strokeAlpha : 1);
  if (gs) out.push(`/${gs} gs`);
  if (solidFill) out.push(rgbOp(solidFill.rgb, 'rg'));
  if (hasStroke && stroke && strokeFlat) {
    out.push(rgbOp(strokeFlat.rgb, 'RG'));
    pushAll(out, pdfStrokeState(stroke));
  }
  out.push(path);
  if (solidFill && hasStroke) out.push(evenOdd ? 'B*' : 'B');
  else if (solidFill) out.push(evenOdd ? 'f*' : 'f');
  else out.push('S');
  out.push('Q');
}

function emitPdfText(ctx: PdfEmitContext, item: VectorTextItem, opacity: number): void {
  const text = (item.text ?? '').replace(/[\r\n\t]+/g, ' ');
  if (!text.trim()) return;
  const size = item.fontSize;
  if (!Number.isFinite(size) || size <= 0) return;
  if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) return;
  const color = flatPaintColor(effectiveFill(item.fill));
  if (!color) return;
  const alpha = opacity * clamp01(item.fillOpacity ?? 1) * color.alpha;
  if (alpha <= 0) return;
  const weight = item.fontWeight === 'bold' ? 'bold' : 'normal';
  const style = item.fontStyle === 'italic' ? 'italic' : 'normal';
  const { out, sink } = ctx;
  const font = sink.font(weight, style, item.fontFamily);
  const width = labelWidth(text, size, weight, style, item.fontFamily);
  const dx = item.anchor === 'middle' ? -width / 2 : item.anchor === 'end' ? -width : 0;
  out.push('q');
  const gs = sink.alpha(alpha, alpha);
  if (gs) out.push(`/${gs} gs`);
  out.push(rgbOp(color.rgb, 'rg'));
  // Text matrix [1 0 0 -1 x y] undoes the page flip so glyphs stay upright in y-down space.
  out.push(
    pdfTextObject(fontRuns(text, '−'), {
      size,
      matrix: [1, 0, 0, -1, item.x + dx, item.y],
      font,
      italicFont: () => sink.font(weight, 'italic', item.fontFamily),
      boldFont: () => sink.font('bold', style, item.fontFamily),
      boldItalicFont: () => sink.font('bold', 'italic', item.fontFamily),
      textWidth: textWidthIn(weight, style, item.fontFamily),
      symbolFont: () => sink.symbolFont(),
      encode: (t) => sink.encodeText(t),
      fmt: fmtVecNum,
      boldRgb: weight === 'bold' ? rgbOp(color.rgb, 'RG').slice(0, -3) : undefined,
      rgb: rgbOp(color.rgb, 'RG').slice(0, -3),
    }),
  );
  out.push('Q');
}

function emitPdfImage(ctx: PdfEmitContext, item: VectorImageItem, opacity: number): void {
  if (!item.href) return;
  if (![item.x, item.y, item.width, item.height].every(Number.isFinite)) return;
  if (item.width <= 0 || item.height <= 0) return;
  const { out, sink } = ctx;
  const name = sink.image({
    href: item.href,
    mimeType: item.mimeType,
    pixelWidth: item.pixelWidth,
    pixelHeight: item.pixelHeight,
  });
  out.push('q');
  const gs = sink.alpha(opacity, opacity);
  if (gs) out.push(`/${gs} gs`);
  // Unit square → item rect; PDF images put the first (top) row at v = 1, so flip v.
  out.push(`${fmtVecMatrix([item.width, 0, 0, -item.height, item.x, item.y + item.height])} cm`);
  out.push(`/${name} Do`);
  out.push('Q');
}

function emitPdfGroup(ctx: PdfEmitContext, item: VectorGroupItem, opacity: number): void {
  const { out } = ctx;
  let clipOps: string[] | null = null;
  if (item.clip) {
    const cm = item.clip.transform;
    if (cm && !isUsableMatrix(cm)) return;
    clipOps = pathCommandsToOps(item.clip.commands ?? [], PDF_PATH_OPS, cm && !isIdentityMatrix(cm) ? cm : undefined);
    if (!clipOps) return; // empty clip path clips everything away
  }
  out.push('q');
  if (clipOps) out.push(`${clipOps.join(' ')} ${item.clip?.fillRule === 'evenodd' ? 'W*' : 'W'} n`);
  for (const child of item.items ?? []) emitPdfItem(ctx, child, opacity);
  out.push('Q');
}

function emitPdfItem(ctx: PdfEmitContext, item: VectorItem, parentOpacity: number): void {
  const opacity = parentOpacity * clamp01(item.opacity ?? 1);
  if (opacity <= 0) return;
  if (item.transform && !isIdentityMatrix(item.transform)) {
    if (!isUsableMatrix(item.transform)) return;
    ctx.out.push('q');
    emitPdfTransform(ctx, item.transform);
    emitPdfItemBody(ctx, item, opacity);
    ctx.out.push('Q');
  } else {
    emitPdfItemBody(ctx, item, opacity);
  }
}

function emitPdfItemBody(ctx: PdfEmitContext, item: VectorItem, opacity: number): void {
  switch (item.type) {
    case 'path':
      emitPdfPath(ctx, item, opacity);
      break;
    case 'text':
      emitPdfText(ctx, item, opacity);
      break;
    case 'image':
      emitPdfImage(ctx, item, opacity);
      break;
    case 'group':
      emitPdfGroup(ctx, item, opacity);
      break;
  }
}

/**
 * PDF content-stream operators drawing `node` on a page of height `pageHeightPt` (mm → pt,
 * y flipped). Wraps everything in `q … Q`, clips to the node rect. `parentOpacity` multiplies
 * all alpha. `offsetXMm` / `offsetYMm` are the accumulated parent group translation.
 * Returns '' when nothing can be drawn.
 */
export function vectorNodeToPdfOps(
  node: SceneVectorNode,
  sink: PdfResourceSink,
  pageHeightPt: number,
  offsetXMm: number,
  offsetYMm: number,
  parentOpacity: number,
): string {
  const placement = vectorPlacementMatrix(node, offsetXMm, offsetYMm);
  if (!placement || !node.drawing || !Number.isFinite(pageHeightPt)) return '';
  const opacity = clamp01(parentOpacity) * clamp01(node.opacity ?? 1);
  if (opacity <= 0) return '';
  const k = MM_TO_PT;
  const flip: Matrix2D = [k, 0, 0, -k, 0, pageHeightPt];
  const ctm = multiplyMatrix2D(flip, placement);
  const ctx: PdfEmitContext = { sink, out: [] };
  const xPt = (node.x + offsetXMm) * k;
  const yPt = pageHeightPt - (node.y + offsetYMm + node.height) * k;
  ctx.out.push('q');
  ctx.out.push(`${fmtVecNum(xPt)} ${fmtVecNum(yPt)} ${fmtVecNum(node.width * k)} ${fmtVecNum(node.height * k)} re W n`);
  ctx.out.push(`${fmtVecMatrix(ctm)} cm`);
  for (const item of node.drawing.items ?? []) emitPdfItem(ctx, item, opacity);
  ctx.out.push('Q');
  return ctx.out.join('\n');
}
