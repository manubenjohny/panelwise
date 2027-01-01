/**
 * Physical-Millimeter Axis Layout, Tick Generation, Axis Breaks &
 * Automatic Collision-Free Significance Bracket Stacking.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { AxisDisplayStyle, AxisScaleBarSpec, AxisTextStyle } from '../schema/types.js';
import { fontKind, type FontKind } from './fonts.js';
import { renderScaleBars } from './scale-bars.js';
import { SCRIPT_RISE_EM, SCRIPT_SCALE, isFormattedText, sliceText, textRuns, visibleTextLength } from './rich-text.js';
import {
  PT_TO_MM,
  createMarkerNode,
  type MarkerShape,
  type SceneClipRect,
  type SceneDocument,
  type SceneLayer,
  type SceneNode,
  type SceneStyle,
  getOrCreateLayer,
} from './types.js';
import { maxOfAll, minOfAll, pushAll } from '../math/spread-safe.js';

export type AxisScaleType = 'linear' | 'log10' | 'log2' | 'ln';

export interface SceneAxisBreakSpec {
  /** Start of omitted gap in data coordinates */
  start: number;
  /** End of omitted gap in data coordinates */
  end: number;
  /** Width of visual gap in mm (default 2.2) */
  gapMm?: number;
  /** Fraction of axis length allocated to the lower segment (default 0.32) */
  lowerFraction?: number;
}

export interface SceneAxisSpec {
  label?: string;
  scale?: AxisScaleType;
  min?: number;
  max?: number;
  autoMin?: boolean;
  autoMax?: boolean;
  includeZero?: boolean;
  showGrid?: boolean;
  /** Thinner gridlines where the minor ticks are, or would be. */
  showMinorGrid?: boolean;
  showMinorTicks?: boolean;
  tickLengthMm?: number;
  axisBreak?: SceneAxisBreakSpec;
  /** Custom categorical labels (for column/grouped plots) */
  categories?: string[];
  /** Custom explicit major tick values */
  explicitTicks?: number[];
  /** Distance between major ticks on a linear axis (at its multiples). A step too small for the range is ignored. */
  tickStep?: number;
  /** Optional unit suffix */
  unit?: string;
  /** Optional tick number format */
  tickFormat?: 'auto' | 'scientific' | 'power10' | 'integer' | 'percent';
  /**
   * For `tickFormat: 'percent'`: the axis value that reads 100% (default 1, so fractions 0–1 read
   * 0–100%). Axes already in percent units (Kaplan–Meier in percent) pass 100.
   */
  percentOf?: number;
  /** Reverse axis direction */
  reverse?: boolean;
  /** 'axis' (default), 'scale_bar' (calibrated bar instead of the axis) or 'hidden'. */
  style?: AxisDisplayStyle;
  /** Bar settings when `style` is 'scale_bar'. */
  scaleBar?: AxisScaleBarSpec;
  /** Offset ("exploded") axis: gap in mm between the plot area and the axis line. */
  offsetMm?: number;
  /** Draw the axis line only from the first to the last tick. */
  trimToTicks?: boolean;
  /**
   * Where this axis crosses the other one, in the other axis' data units (X axis: a Y value;
   * Y axis: an X value). Absent: the plot edge. Ignored for a categorical other axis.
   */
  crossesAt?: number;
  /** Plot edge the axis runs along: X 'bottom' (default) | 'top'; Y 'left' (default) | 'right'. */
  side?: 'bottom' | 'top' | 'left' | 'right';
  /** Side of the axis line for ticks and numbers; 'auto' (default) = outside the plot. */
  numbersSide?: 'auto' | 'below' | 'above' | 'left' | 'right';
  /** Axis title side, alignment along the axis, and a dragged offset in mm. */
  titlePlacement?: {
    side?: 'auto' | 'below' | 'above' | 'left' | 'right';
    align?: 'start' | 'center' | 'end';
    offsetMm?: { x: number; y: number };
  };
  /** How the numbers are written: direction, bold, italic, underlined. Unset: as usual. */
  numbersText?: AxisTextStyle;
  /** How the title is written. Unset: as usual. */
  titleText?: AxisTextStyle;
}

export interface ComputedTick {
  value: number;
  positionMm: number;
  label: string;
  major: boolean;
}

export interface AxisMapper {
  scale: AxisScaleType;
  domainMin: number;
  domainMax: number;
  rangeStartMm: number;
  rangeEndMm: number;
  axisBreak?: SceneAxisBreakSpec;
  toMm: (value: number) => number;
  ticks: ComputedTick[];
  /** Visual slash position along the axis in mm if axisBreak is active */
  breakSlashMm?: [number, number];
}

export interface PlotBoxMm {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlotMarginsMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface TypographySpec {
  fontFamily: string;
  titleSizePt: number;
  axisTitleSizePt: number;
  tickLabelSizePt: number;
  legendSizePt: number;
  annotationSizePt: number;
  panelLabelSizePt: number;
  axisLineWidthMm: number;
  dataLineWidthMm: number;
  markerRadiusMm: number;
  inkColor: string;
  mutedColor: string;
  gridColor: string;
  backgroundColor: string;
}

export const DEFAULT_TYPOGRAPHY: TypographySpec = {
  fontFamily: 'Arial, Helvetica, sans-serif',
  titleSizePt: 9,
  axisTitleSizePt: 8,
  tickLabelSizePt: 8,
  legendSizePt: 8,
  annotationSizePt: 8,
  panelLabelSizePt: 10,
  axisLineWidthMm: 0.5 * PT_TO_MM, // 0.5 pt (~0.176 mm), drawn with round caps
  dataLineWidthMm: 1.5 * PT_TO_MM,   // 1.5 pt (~0.529 mm) per VISUAL_DESIGN_SPEC §3
  markerRadiusMm: 2 * PT_TO_MM,      // 4 pt diameter (~0.706 mm radius): stays visible on fitted curves at 8 pt text
  inkColor: '#111114',
  mutedColor: '#62626B',
  gridColor: '#D9D9DC',
  backgroundColor: '#FFFFFF',
};

/** The kind of font text is measured in at present: see `measuringIn`. */
let measuring: FontKind = 'sans';

/**
 * Runs `fn` with text measured as in this font. Text is measured as Arial unless told: in Times it is a
 * little narrower, in Courier every character is as wide as the next. A scene is built in one go, so the font
 * holds for all of it; what is built inside in another font (a graph in a figure) says so the same way.
 */
export function measuringIn<T>(family: string | undefined, fn: () => T): T {
  const before = measuring;
  measuring = fontKind(family);
  try {
    return fn();
  } finally {
    measuring = before;
  }
}

/** Estimate physical text width in mm at fontSizePt (small characters included): in Arial/Helvetica, or in the font of `measuringIn`. */
export function estimateTextWidthMm(text: string, fontSizePt: number, bold = false): number {
  if (isFormattedText(text)) {
    return textRuns(text).reduce((w, r) => w + estimateTextWidthMm(r.text, fontSizePt * (r.script ? SCRIPT_SCALE : 1), bold || r.bold === true), 0);
  }
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('ilIjtfr1|.,:;!\' '.includes(ch)) {
      units += 0.34;
    } else if ('mwMW@%'.includes(ch)) {
      units += 0.82;
    } else if (ch >= 'A' && ch <= 'Z') {
      units += 0.68;
    } else if ('0123456789'.includes(ch)) {
      units += 0.56;
    } else {
      units += 0.55;
    }
  }
  // every character of Courier is six tenths of its size wide, bold or not
  if (measuring === 'mono') return [...text].length * 0.6 * fontSizePt * PT_TO_MM;
  const boldFactor = bold ? 1.06 : 1.0;
  // Times runs about a tenth narrower than Arial; a little less is taken off, so that nothing is cut short
  return units * (measuring === 'serif' ? 0.95 : 1) * fontSizePt * PT_TO_MM * boldFactor;
}

/** Width of an axis number. `estimateTextWidthMm` takes a 1 for a narrow letter; in numbers it is as wide as the other digits. */
function axisNumberWidthMm(label: string, fontSizePt: number): number {
  const ones = textRuns(label).reduce((n, r) => n + (r.text.split('1').length - 1) * (r.script ? SCRIPT_SCALE : 1), 0);
  return estimateTextWidthMm(label, fontSizePt) + ones * 0.22 * fontSizePt * PT_TO_MM;
}

/** How much further a label with subscripts reaches below its line than the same label without. */
export function subscriptDropMm(label: string, fontSizePt: number): number {
  return textRuns(label).some((r) => r.script === 'sub') ? -SCRIPT_RISE_EM.sub * fontSizePt * PT_TO_MM : 0;
}

/**
 * Word-wrap a text string to fit within `maxWidthMm` (preserving explicit `\n` breaks).
 */
export function wrapTextToWidthMm(
  text: string,
  fontSizePt: number,
  maxWidthMm: number,
  options: { bold?: boolean; maxLines?: number; ellipsis?: boolean } = {},
): string[] {
  const bold = options.bold ?? false;
  const maxLines = options.maxLines ?? 3;
  const ellipsis = options.ellipsis ?? true;
  const safeMaxW = Math.max(6, maxWidthMm);

  const fitSingleLine = (line: string): string => {
    if (!ellipsis || estimateTextWidthMm(line, fontSizePt, bold) <= safeMaxW) return line;
    let len = visibleTextLength(line);
    while (len > 1) {
      const cand = `${sliceText(line, len).trimEnd()}…`;
      if (estimateTextWidthMm(cand, fontSizePt, bold) <= safeMaxW) return cand;
      len--;
    }
    return `${sliceText(line, 1)}…`;
  };

  const out: string[] = [];
  // A small phrase with spaces in it (`_{half max}`) is never split over two lines.
  const paragraphs = text.replace(/[_^]\{[^{}\n]*\}/g, (m) => m.replaceAll(' ', '\uE000')).split('\n');
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (estimateTextWidthMm(trimmed, fontSizePt, bold) <= safeMaxW) {
      out.push(trimmed);
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (!current || estimateTextWidthMm(next, fontSizePt, bold) <= safeMaxW) {
        current = next;
      } else {
        out.push(current);
        current = word;
      }
    }
    if (current) out.push(current);
  }

  if (out.length === 0) return [''];
  const lines = out.map((l) => l.replaceAll('\uE000', ' '));
  if (lines.length <= maxLines) {
    return lines.map((l) => fitSingleLine(l));
  }
  const head = lines.slice(0, maxLines - 1).map((l) => fitSingleLine(l));
  const rest = lines.slice(maxLines - 1).join(' ');
  head.push(fitSingleLine(rest));
  return head;
}

/**
 * Compute title font size, wrapped lines, and required top margin so titles never
 * overflow the artboard width (even on compact 57 mm Science 1-column panels).
 */
export function computeTitleLayout(
  title: string | undefined,
  widthMm: number,
  typo: TypographySpec,
): { lines: string[]; fontSizePt: number; marginTopMm: number } {
  if (!title || !title.trim()) {
    return { lines: [], fontSizePt: typo.titleSizePt, marginTopMm: 5.0 };
  }
  const clean = title.trim();
  const availW = Math.max(16, widthMm - 3.0);
  const fullW = estimateTextWidthMm(clean, typo.titleSizePt, true);
  if (fullW <= availW) {
    return { lines: [clean], fontSizePt: typo.titleSizePt, marginTopMm: 8.5 };
  }
  const minSinglePt = 6.5;
  const shrunkPt = Math.max(minSinglePt, typo.titleSizePt * (availW / fullW));
  if (estimateTextWidthMm(clean, shrunkPt, true) <= availW + 0.1) {
    return { lines: [clean], fontSizePt: shrunkPt, marginTopMm: 8.2 };
  }
  // Wrap onto 2 balanced lines at 6.5 pt (or 6.0 pt on very narrow panels)
  const wrapPt = widthMm < 65 ? 6.0 : 6.5;
  const lines = wrapTextToWidthMm(clean, wrapPt, availW, { bold: true, maxLines: 2, ellipsis: true });
  const marginTopMm = lines.length > 1 ? 11.0 : 8.2;
  return { lines, fontSizePt: wrapPt, marginTopMm };
}

/**
 * Render a plot title centered on the artboard (`doc.widthMm / 2`) with auto-shrink / 2-line wrap.
 */
export function renderPlotTitleToScene(
  doc: SceneDocument,
  title: string | undefined,
  typo: TypographySpec,
): void {
  const layout = computeTitleLayout(title, doc.widthMm, typo);
  if (layout.lines.length === 0) return;
  const annLayer = getOrCreateLayer(doc, 'annotations');
  const lineStep = layout.fontSizePt * PT_TO_MM * 1.25;
  const firstY = layout.lines.length > 1 ? 3.5 : 4.4;
  for (let i = 0; i < layout.lines.length; i++) {
    annLayer.nodes.push({
      kind: 'text',
      id: i === 0 ? 'plot-title' : `plot-title-line-${i + 1}`,
      x: doc.widthMm / 2,
      y: firstY + i * lineStep,
      text: layout.lines[i],
      fontFamily: typo.fontFamily,
      fontSizePt: layout.fontSizePt,
      fontWeight: 'bold',
      fill: typo.inkColor,
      textAnchor: 'middle',
      dataAttr: { role: 'plot-title' },
    });
  }
}

/**
 * Compute categorical X-axis label rotation & margin expansion whenever any
 * category label exceeds 90% of its horizontal slot width (`slotW * 0.90`).
 */
export function computeCategoryXLabelLayout(
  labels: readonly string[],
  approxPlotWidthMm: number,
  fontSizePt: number,
  maxHeightMm?: number,
): { rotateDeg: number; extraBottomMm: number; extraLeftMm: number; tickFontSizePt: number } {
  const n = Math.max(1, labels.length);
  const slotW = Math.max(4, approxPlotWidthMm / n);
  const maxLabelW = maxOfAll(0, labels.map((l) => estimateTextWidthMm(l, fontSizePt)));
  if (maxLabelW <= slotW * 0.9) {
    return { rotateDeg: 0, extraBottomMm: 0, extraLeftMm: 0, tickFontSizePt: fontSizePt };
  }
  const rotateDeg = -35;
  const rad = (35 * Math.PI) / 180;
  const sinA = Math.sin(rad);
  const cosA = Math.cos(rad);
  let tickFontSizePt = fontSizePt;
  let scaledMaxW = maxLabelW;
  let textH = tickFontSizePt * PT_TO_MM;
  let rotH = scaledMaxW * sinA + textH * cosA;
  if (maxHeightMm !== undefined && rotH > maxHeightMm * 0.32 && tickFontSizePt > 6.0) {
    const targetPt = Math.max(6.0, tickFontSizePt * ((maxHeightMm * 0.32) / Math.max(1, rotH)));
    tickFontSizePt = targetPt;
    scaledMaxW = maxOfAll(0, labels.map((l) => estimateTextWidthMm(l, tickFontSizePt)));
    textH = tickFontSizePt * PT_TO_MM;
    rotH = scaledMaxW * sinA + textH * cosA;
  }
  const extraBottomMm = Math.min(18, Math.max(4.5, rotH - textH + 1.5));
  const firstW = labels.length > 0 ? estimateTextWidthMm(labels[0], tickFontSizePt) : 0;
  const firstLeftTail = firstW * cosA - slotW * 0.5;
  const extraLeftMm = firstLeftTail > 0 ? Math.min(12, firstLeftTail + 1.2) : 0;
  return { rotateDeg, extraBottomMm, extraLeftMm, tickFontSizePt };
}

/**
 * Estimate number of vertical bracket tiers needed for a set of horizontal spans.
 */
export function estimateBracketTierCount(
  spans: ReadonlyArray<{ left: number; right: number }>,
  minHorizontalGapMm = 1.2,
): number {
  if (spans.length === 0) return 0;
  const sorted = [...spans]
    .map((s) => ({
      left: Math.min(s.left, s.right),
      right: Math.max(s.left, s.right),
      span: Math.abs(s.right - s.left),
    }))
    .sort((a, b) => a.span - b.span || a.left - b.left);
  const tierSpans: Array<Array<{ left: number; right: number }>> = [];
  for (const s of sorted) {
    let placedTier = -1;
    for (let t = 0; t < tierSpans.length; t++) {
      const collides = tierSpans[t].some(
        (prev) => s.left < prev.right + minHorizontalGapMm && s.right > prev.left - minHorizontalGapMm,
      );
      if (!collides) {
        placedTier = t;
        break;
      }
    }
    if (placedTier < 0) {
      tierSpans.push([{ left: s.left, right: s.right }]);
    } else {
      tierSpans[placedTier].push({ left: s.left, right: s.right });
    }
  }
  return tierSpans.length;
}

/**
 * Smallest value, like `Math.min(...values)` (NaN if any is NaN, Infinity when empty) but with a
 * running loop: spreading a data-sized array (≈ 120 000+ values) overflows the call stack.
 */
export function arrayMin(values: ArrayLike<number>): number {
  let m = Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isNaN(v)) return NaN;
    if (v < m) m = v;
  }
  return m;
}

/** Largest value, like `Math.max(...values)` (NaN if any is NaN, −Infinity when empty), without a spread. */
export function arrayMax(values: ArrayLike<number>): number {
  let m = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isNaN(v)) return NaN;
    if (v > m) m = v;
  }
  return m;
}

/** Decimal exponent of a positive number (exact at powers of ten, unlike floor(log10)). */
function decimalExponent(abs: number): number {
  let exp = Math.floor(Math.log10(abs));
  if (Math.pow(10, exp + 1) <= abs) exp += 1;
  else if (Math.pow(10, exp) > abs) exp -= 1;
  return exp;
}

/** Fewest significant digits (at most `maxDigits`) that name `v` up to floating-point noise. */
function exactSignificantDigits(v: number, maxDigits = 12): number {
  if (v === 0 || !Number.isFinite(v)) return 1;
  for (let p = 1; p < maxDigits; p++) {
    if (Math.abs(Number(v.toPrecision(p)) - v) <= Math.abs(v) * 1e-12) return p;
  }
  return maxDigits;
}

/**
 * `m×10ⁿ` with a typeset exponent and as many mantissa digits as the value needs (102500 →
 * "1.025×10⁵", never "1×10⁵"). A mantissa of exactly 1 is dropped ("10⁵") unless `keepUnitMantissa`.
 */
function formatScientificNumber(val: number, keepUnitMantissa: boolean): string {
  if (!Number.isFinite(val)) return '';
  if (val === 0) return '0';
  let exp = decimalExponent(Math.abs(val));
  let mant = Number((val / Math.pow(10, exp)).toPrecision(12));
  if (Math.abs(mant) >= 10) {
    exp += 1;
    mant = Number((mant / 10).toPrecision(12));
  }
  const mStr = String(Number(mant.toPrecision(exactSignificantDigits(mant)))).replace('-', '−');
  const sup = toSuperscript(String(exp));
  if (!keepUnitMantissa && Math.abs(mant) === 1) return `${mant < 0 ? '−' : ''}10${sup}`;
  return `${mStr}×10${sup}`;
}

/** Format a numeric tick label crisply without floating point noise (exponents typeset: 10⁵, 2.5×10⁻⁴). */
export function formatTickNumber(val: number): string {
  if (!Number.isFinite(val)) return '';
  if (Math.abs(val) < 1e-12) return '0';
  const abs = Math.abs(val);
  if (abs >= 1e5 || (abs > 0 && abs < 1e-3)) return formatScientificNumber(val, false);
  const rounded = Number(val.toPrecision(12));
  return String(rounded).replace('-', '−');
}

/**
 * Labels for a set of major ticks drawn together, so each label names its own tick and adjacent
 * labels never collide. `auto` writes large values in plain digits when a power-of-ten mantissa
 * would need more than three digits (1,002,500 → "1002500", not "1.0025×10⁶"). `integer` labels
 * whole numbers without decimals and any other tick with its real value. `percent` writes the
 * value as a percentage of `percentOf` (default 1: 0.2 → "20%").
 */
export function formatAxisTickLabels(
  values: readonly number[],
  tickFormat: SceneAxisSpec['tickFormat'] = 'auto',
  percentOf = 1,
): string[] {
  switch (tickFormat) {
    case 'integer':
      return values.map((v) =>
        Math.abs(v - Math.round(v)) <= 1e-9 * Math.max(1, Math.abs(v))
          ? String(Math.round(v)).replace('-', '−')
          : formatTickNumber(v),
      );
    case 'percent':
      return values.map((v) => {
        const pct = Number(((v / (percentOf || 1)) * 100).toPrecision(12));
        return `${formatTickNumber(pct)}%`;
      });
    case 'scientific':
      return values.map((v) => (Math.abs(v) < 1e-15 ? '0' : formatScientificNumber(v, true)));
    case 'power10':
      return values.map((v) => (v > 0 ? formatLog10Label(v) : formatTickNumber(v)));
    default: {
      const plainDigits =
        values.some((v) => Math.abs(v) >= 1e5 && exactSignificantDigits(v) > 3) &&
        values.every((v) => Number.isInteger(v) && Math.abs(v) < 1e15);
      return values.map((v) => (plainDigits ? String(v).replace('-', '−') : formatTickNumber(v)));
    }
  }
}

/** Format a log10 exponent nicely (`10⁻⁹`, `10⁰`, etc. or numeric for small decades). */
export function formatLog10Label(val: number): string {
  if (val <= 0 || !Number.isFinite(val)) return '';
  const exp = Math.round(Math.log10(val));
  if (Math.abs(val - Math.pow(10, exp)) / val < 1e-4) {
    if (exp >= -2 && exp <= 3) {
      return String(Number(Math.pow(10, exp).toPrecision(4)));
    }
    return `10${toSuperscript(String(exp))}`;
  }
  return formatTickNumber(val);
}

const SUPERSCRIPT_MAP: Record<string, string> = {
  '-': '⁻',
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
};

export function toSuperscript(s: string): string {
  let out = '';
  for (const ch of s) {
    out += SUPERSCRIPT_MAP[ch] ?? ch;
  }
  return out;
}

/** Wilkinson / Heckbert nice number rounding (1, 2, 2.5, 5 × 10^k) per VISUAL_DESIGN_SPEC §3. */
export function niceNumber(range: number, round: boolean): number {
  if (!Number.isFinite(range) || range <= 0) return 1;
  const exp = Math.floor(Math.log10(range));
  const pow10 = Math.pow(10, exp);
  const frac = Number.isFinite(pow10) && pow10 > 0 ? range / pow10 : 1;
  let niceFrac: number;
  if (round) {
    if (frac < 1.5) niceFrac = 1;
    else if (frac < 2.25) niceFrac = 2;
    else if (frac < 3.5) niceFrac = 2.5;
    else if (frac < 7.5) niceFrac = 5;
    else niceFrac = 10;
  } else {
    if (frac <= 1) niceFrac = 1;
    else if (frac <= 2) niceFrac = 2;
    else if (frac <= 2.5) niceFrac = 2.5;
    else if (frac <= 5) niceFrac = 5;
    else niceFrac = 10;
  }
  const out = niceFrac * pow10;
  if (!Number.isFinite(out) || out <= 0) {
    return Math.min(Number.MAX_VALUE / 4, 5 * pow10);
  }
  return out;
}

/** Compute clean axis bounds and major tick values for a linear domain. */
export function computeNiceLinearTicks(
  rawMin: number,
  rawMax: number,
  targetTicks = 5,
  includeZero = false,
): { min: number; max: number; step: number; ticks: number[] } {
  let dMin = Number.isFinite(rawMin) ? rawMin : 0;
  let dMax = Number.isFinite(rawMax) ? rawMax : 1;
  if (dMin > dMax) {
    const tmp = dMin;
    dMin = dMax;
    dMax = tmp;
  }
  if (includeZero) {
    if (dMin > 0) dMin = 0;
    if (dMax < 0) dMax = 0;
  }

  const fallbackInterpolated = (lo: number, hi: number): { min: number; max: number; step: number; ticks: number[] } => {
    const n = Math.max(2, Math.min(targetTicks, 5));
    const ticks: number[] = [];
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const v = lo * (1 - t) + hi * t;
      const clean = Math.abs(v) < 1e-300 ? 0 : v;
      if (ticks.length === 0 || ticks[ticks.length - 1] !== clean) {
        ticks.push(clean);
      }
    }
    const halfStep = (hi / 2 - lo / 2) / Math.max(1, n - 1);
    const step = Number.isFinite(halfStep * 2) ? halfStep * 2 : halfStep;
    return { min: lo, max: hi, step: Math.max(1e-300, step), ticks };
  };

  const halfSpan = dMax / 2 - dMin / 2;
  if (halfSpan <= 0 || Math.abs(halfSpan) < 1e-12 * Math.max(1, Math.abs(dMin / 2), Math.abs(dMax / 2))) {
    const pad = Math.abs(dMin) > 0 ? Math.min(Number.MAX_VALUE / 8, Math.abs(dMin) * 0.2) : 1;
    const newMin = dMin >= 0 ? Math.max(0, dMin - pad) : dMin - pad;
    const newMax = dMax + pad;
    if (!Number.isFinite(newMin) || !Number.isFinite(newMax) || newMin === newMax) {
      return fallbackInterpolated(dMin, dMax === dMin ? dMax + 1 : dMax);
    }
    dMin = newMin;
    dMax = newMax;
  }

  const rawSpan = dMax - dMin;
  if (!Number.isFinite(rawSpan) || rawSpan > 1e305) {
    return fallbackInterpolated(dMin, dMax);
  }

  const step = niceNumber(rawSpan / Math.max(2, targetTicks - 1), true);
  if (!Number.isFinite(step) || step <= 0 || dMin + step === dMin || dMax - step === dMax) {
    return fallbackInterpolated(dMin, dMax);
  }

  let niceMin = Math.floor(dMin / step + 1e-9) * step;
  let niceMax = Math.ceil(dMax / step - 1e-9) * step;
  if (dMin >= 0 && niceMin < 0) niceMin = 0;

  if (
    !Number.isFinite(niceMin) ||
    !Number.isFinite(niceMax) ||
    !Number.isFinite(niceMax - niceMin) ||
    niceMax <= niceMin ||
    niceMin + step === niceMin
  ) {
    return fallbackInterpolated(dMin, dMax);
  }

  const ticks: number[] = [];
  const rawCount = Math.round((niceMax - niceMin) / step) + 1;
  const count = Math.min(25, Math.max(2, rawCount));
  for (let i = 0; i < count; i++) {
    const v = niceMin + i * step;
    if (!Number.isFinite(v)) continue;
    if (v <= niceMax + step * 1e-6) {
      const clean = Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(10));
      if (ticks.length === 0 || ticks[ticks.length - 1] !== clean) {
        ticks.push(clean);
      }
    }
  }
  if (ticks.length < 2) {
    return fallbackInterpolated(dMin, dMax);
  }
  return { min: niceMin, max: niceMax, step, ticks };
}

/** Most ticks an axis is given: a step that needs more is too small for its range. */
const MAX_STEPPED_TICKS = 101;

/** The multiples of `step` from `lo` to `hi`, or null when there would be too many. */
function multiplesBetween(step: number, lo: number, hi: number): number[] | null {
  const first = Math.ceil(lo / step - 1e-9);
  const last = Math.floor(hi / step + 1e-9);
  if (!Number.isFinite(first) || !Number.isFinite(last) || last - first + 1 > MAX_STEPPED_TICKS) return null;
  const out: number[] = [];
  for (let i = first; i <= last; i++) out.push(i === 0 ? 0 : Number((i * step).toPrecision(12)));
  return out;
}

/** A linear axis with major ticks every `spec.tickStep`; null without a usable step. */
function steppedTicks(
  dataMin: number,
  dataMax: number,
  spec: SceneAxisSpec,
): { min: number; max: number; step: number; ticks: number[] } | null {
  const step = spec.tickStep;
  if (!step || !Number.isFinite(step) || step <= 0) return null;
  let lo = spec.min ?? (spec.includeZero ? Math.min(0, dataMin) : dataMin);
  let hi = spec.max ?? (spec.includeZero ? Math.max(0, dataMax) : dataMax);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) return null;
  if (spec.min === undefined) lo = Math.floor(lo / step + 1e-9) * step;
  if (spec.max === undefined) hi = Math.ceil(hi / step - 1e-9) * step;
  if (hi <= lo) hi = lo + step;
  const ticks = multiplesBetween(step, lo, hi);
  if (!ticks || ticks.length === 0) return null;
  return { min: spec.min ?? Number(lo.toPrecision(12)), max: spec.max ?? Number(hi.toPrecision(12)), step, ticks };
}

/**
 * A typed limit a log axis can use: a positive, finite number. Zero or a negative number has no
 * place on a log axis, so a limit typed that way counts as "automatic".
 */
function typedLogLimit(v: number | undefined): number | undefined {
  return v !== undefined && Number.isFinite(v) && v > 0 ? v : undefined;
}

/**
 * A typed maximum of a log axis is used when it lies above the axis minimum, else it is automatic.
 * (Above by more than rounding: a minimum typed as 5 comes back from its logarithm as 4.999…)
 */
function typedLogMax(v: number | undefined, domMin: number): number | undefined {
  const typed = typedLogLimit(v);
  return typed !== undefined && typed > domMin * (1 + 1e-9) ? typed : undefined;
}

/**
 * Numbered ticks for a log axis that holds fewer than two whole powers of its base (a typed range
 * such as 2 to 8, or 0.5 to 5), so that at least two ticks carry a number: on a log 10 axis the
 * 1-2-5 steps inside the range, else every whole step 1 to 9; on any log axis round values spaced
 * evenly, else the two ends.
 */
function shortLogAxisTicks(domMin: number, domMax: number, decadeSteps: boolean): number[] {
  const inRange = (v: number) => v >= domMin * (1 - 1e-9) && v <= domMax * (1 + 1e-9);
  if (decadeSteps) {
    const eLow = Math.floor(Math.log10(domMin) + 1e-9);
    const eHigh = Math.floor(Math.log10(domMax) + 1e-9);
    for (const steps of [[1, 2, 5], [1, 2, 3, 4, 5, 6, 7, 8, 9]]) {
      const out: number[] = [];
      for (let e = eLow; e <= eHigh; e++) {
        for (const m of steps) {
          const v = Number((m * Math.pow(10, e)).toPrecision(12));
          if (inRange(v)) out.push(v);
        }
      }
      if (out.length >= 2) return out;
    }
  }
  const even = computeNiceLinearTicks(domMin, domMax, 5, false).ticks.filter(inRange);
  return even.length >= 2 ? even : [domMin, domMax];
}

/**
 * Create a physical-mm AxisMapper supporting linear, log10, log2, and split axis breaks.
 * Note: For Y-axis in SVG coordinates (origin top-left), pass rangeStartMm = bottomY and rangeEndMm = topY.
 */
export function createAxisMapper(
  dataMin: number,
  dataMax: number,
  rangeStartMm: number,
  rangeEndMm: number,
  spec: SceneAxisSpec = {},
  targetTicks = 5,
): AxisMapper {
  const scale: AxisScaleType = spec.scale ?? 'linear';
  const effStartMm = spec.reverse ? rangeEndMm : rangeStartMm;
  const effEndMm = spec.reverse ? rangeStartMm : rangeEndMm;
  const spanMm = effEndMm - effStartMm;
  const dir = spanMm >= 0 ? 1 : -1;
  const absSpan = Math.abs(spanMm);

  // Labels are made for all major ticks together (each names its own tick; neighbours never collide).
  const formatTicks = (values: readonly number[]): string[] =>
    formatAxisTickLabels(values, spec.tickFormat, spec.percentOf ?? 1);
  const formatCustomTick = (v: number): string => formatTicks([v])[0]!;

  if (scale === 'log10') {
    // A log axis is ranged from the positive values only: a zero (vehicle) or negative value has no
    // place on it, so it must not drag the axis away from the data (callers pass the positive minimum).
    // A minimum typed as 0 or less, and a maximum typed at or below the minimum, are automatic.
    const typedMin = typedLogLimit(spec.min);
    const posMin = Math.max(1e-30, typedMin ?? (dataMin > 0 ? dataMin : dataMax > 0 ? dataMax / 100 : 1e-3));
    const expMin = typedMin !== undefined ? Math.log10(posMin) : Math.floor(Math.log10(posMin));
    const domMin = Math.pow(10, expMin);
    // A typed maximum is kept as typed, also when it is less than a decade above the minimum.
    const typedMax = typedLogMax(spec.max, domMin);
    const posMax = typedMax ?? Math.max(posMin * 10, dataMax > posMin ? dataMax : posMin * 100);
    const expMax = typedMax !== undefined ? Math.log10(posMax) : Math.ceil(Math.log10(posMax));
    const domMax = Math.pow(10, expMax);
    const logSpan = Math.max(1e-9, expMax - expMin);

    const toMm = (val: number): number => {
      const clamped = Math.max(domMin * 1e-6, val);
      const t = (Math.log10(clamped) - expMin) / logSpan;
      return effStartMm + t * spanMm;
    };

    const ticks: ComputedTick[] = [];
    const eStart = Math.ceil(expMin - 1e-9);
    const eEnd = Math.floor(expMax + 1e-9);
    if (eEnd - eStart < 1) {
      // Fewer than two whole decades to number: number the steps inside the range instead.
      const majors = shortLogAxisTicks(domMin, domMax, true);
      for (const val of majors) ticks.push({ value: val, positionMm: toMm(val), label: formatLog10Label(val), major: true });
      if (spec.showMinorTicks !== false) {
        for (let e = Math.floor(expMin + 1e-9); e <= eEnd; e++) {
          for (let m = 1; m <= 9; m++) {
            const mv = Number((m * Math.pow(10, e)).toPrecision(12));
            if (mv < domMin * (1 - 1e-9) || mv > domMax * (1 + 1e-9)) continue;
            if (majors.some((v) => Math.abs(v - mv) <= 1e-9 * mv)) continue;
            ticks.push({ value: mv, positionMm: toMm(mv), label: '', major: false });
          }
        }
      }
      return {
        scale,
        domainMin: domMin,
        domainMax: domMax,
        rangeStartMm: effStartMm,
        rangeEndMm: effEndMm,
        toMm,
        ticks,
      };
    }
    const decadeStep = Math.max(1, Math.ceil((eEnd - eStart) / Math.max(3, targetTicks)));
    for (let e = eStart; e <= eEnd; e++) {
      const val = Math.pow(10, e);
      const isMajor = (e - eStart) % decadeStep === 0;
      ticks.push({
        value: val,
        positionMm: toMm(val),
        label: isMajor ? formatLog10Label(val) : '',
        major: isMajor,
      });
      if (spec.showMinorTicks !== false && e < eEnd && eEnd - eStart <= 6) {
        for (let m = 2; m <= 9; m++) {
          const mv = m * val;
          if (mv <= domMax * 1.0001) {
            ticks.push({
              value: mv,
              positionMm: toMm(mv),
              label: '',
              major: false,
            });
          }
        }
      }
    }
    return {
      scale,
      domainMin: domMin,
      domainMax: domMax,
      rangeStartMm: effStartMm,
      rangeEndMm: effEndMm,
      toMm,
      ticks,
    };
  }

  if (scale === 'log2') {
    const typedMin = typedLogLimit(spec.min);
    const posMin = Math.max(1e-12, typedMin ?? (dataMin > 0 ? dataMin : dataMax > 0 ? dataMax / 16 : 1));
    const expMin = typedMin !== undefined ? Math.log2(posMin) : Math.floor(Math.log2(posMin));
    const domMin = Math.pow(2, expMin);
    const typedMax = typedLogMax(spec.max, domMin);
    const posMax = typedMax ?? Math.max(posMin * 2, dataMax > posMin ? dataMax : posMin * 16);
    const expMax = typedMax !== undefined ? Math.log2(posMax) : Math.ceil(Math.log2(posMax));
    const domMax = Math.pow(2, expMax);
    const logSpan = Math.max(1e-9, expMax - expMin);
    const toMm = (val: number): number => {
      const t = (Math.log2(Math.max(domMin * 1e-6, val)) - expMin) / logSpan;
      return effStartMm + t * spanMm;
    };
    const ticks: ComputedTick[] = [];
    const eStart = Math.ceil(expMin);
    const eEnd = Math.floor(expMax);
    const step = Math.max(1, Math.ceil((eEnd - eStart) / Math.max(3, targetTicks)));
    if (eEnd - eStart < 1) {
      // Fewer than two whole powers of 2 to number: number round values inside the range instead.
      for (const val of shortLogAxisTicks(domMin, domMax, false)) {
        ticks.push({ value: val, positionMm: toMm(val), label: formatCustomTick(val), major: true });
      }
    } else {
      for (let e = eStart; e <= eEnd; e += step) {
        const val = Math.pow(2, e);
        ticks.push({
          value: val,
          positionMm: toMm(val),
          label: formatCustomTick(val),
          major: true,
        });
      }
    }
    return { scale, domainMin: domMin, domainMax: domMax, rangeStartMm: effStartMm, rangeEndMm: effEndMm, toMm, ticks };
  }

  if (scale === 'ln') {
    const typedMin = typedLogLimit(spec.min);
    const posMin = Math.max(1e-12, typedMin ?? (dataMin > 0 ? dataMin : 1));
    const lnMin = typedMin !== undefined ? Math.log(posMin) : Math.floor(Math.log(posMin));
    const domMin = Math.exp(lnMin);
    const typedMax = typedLogMax(spec.max, domMin);
    const posMax = typedMax ?? Math.max(posMin * Math.E, dataMax > posMin ? dataMax : posMin * Math.exp(4));
    const lnMax = typedMax !== undefined ? Math.log(posMax) : Math.ceil(Math.log(posMax));
    const domMax = Math.exp(lnMax);
    const logSpan = Math.max(1e-9, lnMax - lnMin);
    const toMm = (val: number): number => {
      const t = (Math.log(Math.max(domMin * 1e-6, val)) - lnMin) / logSpan;
      return effStartMm + t * spanMm;
    };
    const ticks: ComputedTick[] = [];
    const eStart = Math.ceil(lnMin);
    const eEnd = Math.floor(lnMax);
    const step = Math.max(1, Math.ceil((eEnd - eStart) / Math.max(3, targetTicks)));
    if (eEnd - eStart < 1) {
      // Fewer than two whole powers of e to number: number round values inside the range instead.
      for (const val of shortLogAxisTicks(domMin, domMax, false)) {
        ticks.push({ value: val, positionMm: toMm(val), label: formatCustomTick(val), major: true });
      }
    } else {
      for (let e = eStart; e <= eEnd; e += step) {
        const val = Math.exp(e);
        ticks.push({
          value: val,
          positionMm: toMm(val),
          label: `e${toSuperscript(String(e))}`,
          major: true,
        });
      }
    }
    return { scale, domainMin: domMin, domainMax: domMax, rangeStartMm: effStartMm, rangeEndMm: effEndMm, toMm, ticks };
  }

  // Linear scale (with optional split axis break!)
  const stepped = steppedTicks(dataMin, dataMax, spec);
  let nice =
    stepped ??
    computeNiceLinearTicks(spec.min ?? dataMin, spec.max ?? dataMax, targetTicks, spec.includeZero ?? false);
  // "Integer" numbers: ticks fall on whole numbers (a 0.5 step would need decimals to be named).
  if (spec.tickFormat === 'integer' && (stepped || !spec.explicitTicks) && nice.step < 1) {
    const lo = Math.floor(nice.min + 1e-9);
    const hi = Math.max(lo + 1, Math.ceil(nice.max - 1e-9));
    const ticks: number[] = [];
    for (let v = lo; v <= hi; v++) ticks.push(v);
    nice = { min: lo, max: hi, step: 1, ticks };
  }
  const domMin = spec.min ?? nice.min;
  const domMax = spec.max ?? nice.max;

  const brk = spec.axisBreak;
  if (brk && brk.start > domMin && brk.end < domMax && brk.end > brk.start) {
    const gapMm = Math.min(absSpan * 0.12, brk.gapMm ?? 2.2);
    const lowerFrac = Math.max(0.15, Math.min(0.85, brk.lowerFraction ?? 0.34));
    const usableSpan = Math.max(1, absSpan - gapMm);
    const lowerSpan = usableSpan * lowerFrac;
    const upperSpan = usableSpan - lowerSpan;
    const lowerEndMm = effStartMm + dir * lowerSpan;
    const upperStartMm = lowerEndMm + dir * gapMm;

    const toMm = (val: number): number => {
      if (val <= brk.start) {
        const t = (val - domMin) / Math.max(1e-12, brk.start - domMin);
        return effStartMm + dir * t * lowerSpan;
      }
      if (val >= brk.end) {
        const t = (val - brk.end) / Math.max(1e-12, domMax - brk.end);
        return upperStartMm + dir * t * upperSpan;
      }
      // Inside gap: snap to midpoint
      return lowerEndMm + dir * (gapMm / 2);
    };

    const lowTicks = (stepped && multiplesBetween(stepped.step, domMin, brk.start)) ?? computeNiceLinearTicks(domMin, brk.start, 3, false).ticks;
    const highTicks = (stepped && multiplesBetween(stepped.step, brk.end, domMax)) ?? computeNiceLinearTicks(brk.end, domMax, 4, false).ticks;
    const ticks: ComputedTick[] = [];
    for (const v of lowTicks) {
      if (v >= domMin - 1e-9 && v <= brk.start + 1e-9) {
        ticks.push({ value: v, positionMm: toMm(v), label: '', major: true });
      }
    }
    for (const v of highTicks) {
      if (v >= brk.end - 1e-9 && v <= domMax + 1e-9) {
        ticks.push({ value: v, positionMm: toMm(v), label: '', major: true });
      }
    }
    const brkLabels = formatTicks(ticks.map((t) => t.value));
    ticks.forEach((t, i) => (t.label = brkLabels[i]!));
    return {
      scale: 'linear',
      domainMin: domMin,
      domainMax: domMax,
      rangeStartMm: effStartMm,
      rangeEndMm: effEndMm,
      axisBreak: brk,
      toMm,
      ticks,
      breakSlashMm: [lowerEndMm, upperStartMm],
    };
  }

  const rawDomSpan = domMax - domMin;
  const useHalfScale = !Number.isFinite(rawDomSpan);
  const halfDomSpan = Math.max(1e-300, domMax / 2 - domMin / 2);
  const domSpan = useHalfScale ? halfDomSpan : Math.max(1e-300, rawDomSpan);
  const toMm = (val: number): number => {
    if (!Number.isFinite(val)) return effStartMm;
    const t = useHalfScale
      ? (val / 2 - domMin / 2) / halfDomSpan
      : (val - domMin) / domSpan;
    const clampedT = Number.isFinite(t) ? Math.max(-10, Math.min(10, t)) : 0;
    return effStartMm + clampedT * spanMm;
  };

  const tol = useHalfScale ? 0 : Math.max(1e-9, Math.abs(domSpan) * 1e-9);
  const majorValues =
    (stepped ? undefined : spec.explicitTicks) ?? nice.ticks.filter((v) => v >= domMin - tol && v <= domMax + tol);
  const ticks: ComputedTick[] = [];
  let lastMajorPosMm: number | null = null;
  for (const v of majorValues) {
    const posMm = toMm(v);
    if (!Number.isFinite(posMm)) continue;
    if (lastMajorPosMm !== null && Math.abs(posMm - lastMajorPosMm) < 0.15) continue;
    lastMajorPosMm = posMm;
    ticks.push({
      value: v,
      positionMm: posMm,
      label: '',
      major: true,
    });
  }
  const majorLabels = formatTicks(ticks.map((t) => t.value));
  ticks.forEach((t, i) => (t.label = majorLabels[i]!));

  if (spec.showMinorTicks && majorValues.length >= 2) {
    for (let i = 0; i < majorValues.length - 1; i++) {
      const mid = majorValues[i] * 0.5 + majorValues[i + 1] * 0.5;
      const posMm = toMm(mid);
      if (!Number.isFinite(posMm)) continue;
      ticks.push({
        value: mid,
        positionMm: posMm,
        label: '',
        major: false,
      });
    }
  }

  return {
    scale: 'linear',
    domainMin: domMin,
    domainMax: domMax,
    rangeStartMm: effStartMm,
    rangeEndMm: effEndMm,
    toMm,
    ticks,
  };
}

/** Thickness of gridlines (mm): at major ticks, and the thinner ones between them. */
const GRID_WIDTH_MM = 0.18;
const MINOR_GRID_WIDTH_MM = 0.09;

/**
 * Where an axis has its minor gridlines (mm along the axis): where its minor ticks are, or would
 * be were they shown. Linear: halfway between neighbouring major ticks (not across a break).
 * Log 10: 2 to 9 of each decade while the decades are few enough to tell them apart, and the
 * decades that carry no number. Log 2 and natural log: the whole powers that carry no number.
 * None stands on a major line or on the ends of the axis.
 */
export function minorGridPositionsMm(axis: AxisMapper): number[] {
  const majors = axis.ticks.filter((t) => t.major && Number.isFinite(t.positionMm));
  const values: number[] = [];
  if (axis.scale === 'linear') {
    const brk = axis.axisBreak;
    for (let i = 0; i + 1 < majors.length; i++) {
      const a = majors[i]!.value;
      const b = majors[i + 1]!.value;
      if (brk && Math.min(a, b) <= brk.start && Math.max(a, b) >= brk.end) continue;
      values.push(a / 2 + b / 2);
    }
  } else {
    const [log, pow] =
      axis.scale === 'log10'
        ? [Math.log10, (e: number) => Math.pow(10, e)]
        : axis.scale === 'log2'
          ? [Math.log2, (e: number) => Math.pow(2, e)]
          : [Math.log, (e: number) => Math.exp(e)];
    if (!(axis.domainMin > 0) || !(axis.domainMax > axis.domainMin)) return [];
    // From the decade the axis starts in (it may start part-way, as a ratio axis from 0.5 does).
    const eLow = Math.floor(log(axis.domainMin) + 1e-9);
    const eEnd = Math.floor(log(axis.domainMax) + 1e-9);
    if (eEnd - eLow > 400) return [];
    const between = axis.scale === 'log10' && eEnd - Math.ceil(log(axis.domainMin) - 1e-9) <= 6;
    for (let e = eLow; e <= eEnd; e++) {
      values.push(pow(e));
      if (between) for (let m = 2; m <= 9; m++) values.push(m * pow(e));
    }
  }
  const lo = Math.min(axis.rangeStartMm, axis.rangeEndMm);
  const hi = Math.max(axis.rangeStartMm, axis.rangeEndMm);
  const out: number[] = [];
  for (const v of values) {
    if (v < axis.domainMin || v > axis.domainMax) continue;
    const at = axis.toMm(v);
    if (!Number.isFinite(at) || at <= lo + 0.05 || at >= hi - 0.05) continue;
    // A major line already stands here.
    if (majors.some((t) => Math.abs(t.positionMm - at) < 0.05)) continue;
    out.push(at);
  }
  return out;
}

/**
 * True when a point (mm) lies inside the plot frame or on its edge. A data-point marker is drawn
 * whole when its centre is inside and left out when it is not. Markers are never clipped: a
 * clipped marker at the axis minimum would lose half of itself against the axis line.
 */
export function isInsidePlotBox(box: PlotBoxMm, xMm: number, yMm: number, toleranceMm = 1e-6): boolean {
  return (
    xMm >= box.x - toleranceMm &&
    xMm <= box.x + box.width + toleranceMm &&
    yMm >= box.y - toleranceMm &&
    yMm <= box.y + box.height + toleranceMm
  );
}

/**
 * How an axis is drawn. A scale bar is a calibration only on a linear axis without a break (one
 * length stands for one amount everywhere along it), so a log or broken axis set to "scale bar" is
 * drawn as an ordinary axis.
 */
function drawnAxisStyle(style: AxisDisplayStyle | undefined, axis: AxisMapper | null): AxisDisplayStyle {
  if (style === 'scale_bar' && axis && (axis.scale !== 'linear' || axis.axisBreak)) return 'axis';
  return style ?? 'axis';
}

/**
 * Render clean publication L-axes (X bottom, Y left) with round caps, so line ends and the
 * bottom-left origin corner are rounded (and never notch in Adobe Illustrator / Figma).
 */
/** The turn a style asks for, as a scene counts it (degrees clockwise); null: the usual direction. */
export function axisTextTurnDeg(style: AxisTextStyle | undefined): number | null {
  switch (style?.direction) {
    case 'horizontal':
      return 0;
    case 'up':
      return -90;
    case 'down':
      return 90;
    case 'angle': {
      const a = style.angleDeg;
      return typeof a === 'number' && Number.isFinite(a) ? 0 - Math.max(-90, Math.min(90, a)) : null;
    }
    default:
      return null;
  }
}

type AxisTextLook = Pick<Extract<SceneNode, { kind: 'text' }>, 'fontWeight' | 'fontStyle' | 'underline'>;

/** What a style sets: its turn, whether it is bold (wider), and what it adds to the drawn text. Nothing set: nothing added. */
function axisTextOf(style: AxisTextStyle | undefined): { turnDeg: number | null; bold: boolean; look: AxisTextLook } {
  return {
    turnDeg: axisTextTurnDeg(style),
    bold: style?.bold === true,
    look: {
      ...(style?.bold ? { fontWeight: 'bold' as const } : {}),
      ...(style?.italic ? { fontStyle: 'italic' as const } : {}),
      ...(style?.underline ? { underline: true } : {}),
    },
  };
}

/** Half of what a text of this width and height covers once turned: along x and along y. */
function turnedHalfExtent(widthMm: number, heightMm: number, turnDeg: number): { x: number; y: number } {
  const rad = (turnDeg * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(rad)), Math.abs(Math.sin(rad))];
  return { x: (widthMm / 2) * c + (heightMm / 2) * s, y: (widthMm / 2) * s + (heightMm / 2) * c };
}

/**
 * Where a turned axis number is drawn (about its middle line). `(px, py)`: the point beside its tick where
 * the numbers begin; `out`: the unit direction away from the axis line. A number that runs along its axis
 * is centered on its tick; any other has its near end there. The text is moved out so that no corner of it
 * comes nearer the line than that point. `reachMm`: how far it reaches from the point.
 */
function turnedAxisText(
  px: number,
  py: number,
  out: readonly [number, number],
  turnDeg: number,
  widthMm: number,
  heightMm: number,
): { x: number; y: number; textAnchor: 'start' | 'middle' | 'end'; reachMm: number } {
  const rad = (turnDeg * Math.PI) / 180;
  const along = Math.cos(rad) * out[0] + Math.sin(rad) * out[1];
  const across = Math.sqrt(Math.max(0, 1 - along * along));
  const level = Math.abs(along) < 0.2;
  const shift = (heightMm / 2) * across + (level ? (widthMm / 2) * Math.abs(along) : 0);
  return {
    x: px + out[0] * shift,
    y: py + out[1] * shift,
    textAnchor: level ? 'middle' : along > 0 ? 'start' : 'end',
    reachMm: heightMm * across + widthMm * Math.abs(along),
  };
}

export function renderAxesToScene(
  doc: SceneDocument,
  plotBox: PlotBoxMm,
  xAxis: AxisMapper | null,
  yAxis: AxisMapper,
  xSpec: SceneAxisSpec,
  ySpec: SceneAxisSpec,
  typo: TypographySpec,
  options: {
    xCategories?: Array<{ label: string; xMm: number }>;
    rotateXLabelsDeg?: number;
    xTickFontSizePt?: number;
    hideBottomAxisLine?: boolean;
  } = {},
): void {
  const gridLayer = getOrCreateLayer(doc, 'grid');
  const axesLayer = getOrCreateLayer(doc, 'axes');
  const xStyle = drawnAxisStyle(xSpec.style, xAxis);
  const yStyle = drawnAxisStyle(ySpec.style, yAxis);
  // Axis crossing: the X axis may run through a Y value and the Y axis through an X value
  // (e.g. both through 0 for an I–V curve) instead of along the bottom and left edges. Values
  // outside the range sit at the edge; a categorical X axis has no X value to cross at.
  const categoricalX = Boolean(options.xCategories && options.xCategories.length > 0);
  const crossMm = (value: number | undefined, axis: AxisMapper | null, lo: number, hi: number): number | null => {
    if (value === undefined || value === null || !Number.isFinite(value) || !axis) return null;
    const mm = axis.toMm(value);
    return Number.isFinite(mm) ? Math.max(lo, Math.min(hi, mm)) : null;
  };
  const xLineCrossY = xStyle === 'axis' ? crossMm(xSpec.crossesAt, yAxis, plotBox.y, plotBox.y + plotBox.height) : null;
  const yLineCrossX = yStyle === 'axis' && !categoricalX
    ? crossMm(ySpec.crossesAt, xAxis, plotBox.x, plotBox.x + plotBox.width)
    : null;
  // The edge each axis runs along when it does not cross at a value: X at the bottom (default)
  // or top, Y on the left (default) or right.
  const xTopSide = xSpec.side === 'top';
  const yRightSide = ySpec.side === 'right';
  // Offset ("exploded") axes: the axis lines (with their ticks and labels) stand away from the
  // plot area on their side; the data region itself is unchanged. An axis that crosses inside the
  // plot has none.
  const yOffsetMm = yStyle === 'axis' && yLineCrossX === null ? Math.max(0, Math.min(20, ySpec.offsetMm ?? 0)) : 0;
  const xOffsetMm = xStyle === 'axis' && xLineCrossY === null ? Math.max(0, Math.min(20, xSpec.offsetMm ?? 0)) : 0;
  const box: PlotBoxMm = {
    x: yRightSide ? plotBox.x : plotBox.x - yOffsetMm,
    y: xTopSide ? plotBox.y - xOffsetMm : plotBox.y,
    width: plotBox.width + yOffsetMm,
    height: plotBox.height + xOffsetMm,
  };
  const axesStartIdx = axesLayer.nodes.length;
  const tickLen = ySpec.tickLengthMm ?? 3 * PT_TO_MM; // 3 pt outward per VISUAL_DESIGN_SPEC §3
  const minorTickLen = tickLen * 0.5;                // 1.5 pt outward
  const minorTickWidth = 0.5 * PT_TO_MM;
  const bottomY = box.y + box.height;
  const rightX = box.x + box.width;
  /** Where the axis lines run: the edges, or the crossing values. */
  const yLineX = yLineCrossX ?? (yRightSide ? rightX : box.x);
  const xLineY = xLineCrossY ?? (xTopSide ? box.y : bottomY);
  // Which side of its line each axis puts its ticks and numbers: +1 below / right, -1 above /
  // left. Automatic: outside the plot, so an axis on (or crossing at) the top edge reads above
  // it and one on the right edge reads to the right; inside the plot, below and left.
  const xDir =
    xSpec.numbersSide === 'above' ? -1 : xSpec.numbersSide === 'below' ? 1 : xLineY <= box.y + 0.5 ? -1 : 1;
  const yDir =
    ySpec.numbersSide === 'right' ? 1 : ySpec.numbersSide === 'left' ? -1 : yLineX >= rightX - 0.5 ? 1 : -1;
  // When both axes cross inside the plot, the tick labels where they meet would sit on the other
  // axis line, so they are left out (the origin of an I–V plot reads without them).
  const xLineInside = xLineCrossY !== null && (xDir > 0 ? xLineY < bottomY - 0.5 : xLineY > box.y + 0.5);
  const yLineInside = yLineCrossX !== null && (yDir < 0 ? yLineX > box.x + 0.5 : yLineX < rightX - 0.5);
  const crossInside = xLineInside && yLineInside;

  // Optional grid lines (subtle, behind everything): the thin ones between the ticks first.
  if (ySpec.showMinorGrid) {
    for (const at of minorGridPositionsMm(yAxis)) {
      if (at < box.y - 0.1 || at > bottomY + 0.1) continue;
      gridLayer.nodes.push({
        kind: 'line',
        x1: box.x,
        y1: at,
        x2: box.x + box.width,
        y2: at,
        stroke: typo.gridColor,
        strokeWidth: MINOR_GRID_WIDTH_MM,
        dataAttr: { role: 'grid-minor' },
      });
    }
  }
  if (xSpec.showMinorGrid && xAxis) {
    for (const at of minorGridPositionsMm(xAxis)) {
      if (at < box.x - 0.1 || at > box.x + box.width + 0.1) continue;
      gridLayer.nodes.push({
        kind: 'line',
        x1: at,
        y1: box.y,
        x2: at,
        y2: bottomY,
        stroke: typo.gridColor,
        strokeWidth: MINOR_GRID_WIDTH_MM,
        dataAttr: { role: 'grid-minor' },
      });
    }
  }
  if (ySpec.showGrid) {
    for (const t of yAxis.ticks) {
      if (!t.major) continue;
      if (t.positionMm < box.y - 0.1 || t.positionMm > bottomY + 0.1) continue;
      gridLayer.nodes.push({
        kind: 'line',
        x1: box.x,
        y1: t.positionMm,
        x2: box.x + box.width,
        y2: t.positionMm,
        stroke: typo.gridColor,
        strokeWidth: GRID_WIDTH_MM,
      });
    }
  }
  if (xSpec.showGrid && xAxis) {
    for (const t of xAxis.ticks) {
      if (!t.major) continue;
      if (t.positionMm < box.x - 0.1 || t.positionMm > box.x + box.width + 0.1) continue;
      gridLayer.nodes.push({
        kind: 'line',
        x1: t.positionMm,
        y1: box.y,
        x2: t.positionMm,
        y2: bottomY,
        stroke: typo.gridColor,
        strokeWidth: GRID_WIDTH_MM,
      });
    }
  }

  // Y-axis spine (supports axis break gap + diagonal slash marks!)
  if (yAxis.breakSlashMm) {
    const [lowY, highY] = yAxis.breakSlashMm; // note lowY > highY in SVG coords (the other way on a reversed axis)
    // Each segment runs from its own end of the axis to the gap: a reversed axis has its lower
    // values at the top, so its lower segment starts there.
    const yReversed = yAxis.rangeStartMm < yAxis.rangeEndMm;
    const yLowEnd = yReversed ? box.y : bottomY;
    const yHighEnd = yReversed ? bottomY : box.y;
    axesLayer.nodes.push(
      {
        kind: 'line',
        id: 'axis-y-lower',
        x1: yLineX,
        y1: yLowEnd,
        x2: yLineX,
        y2: lowY,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
        strokeLinecap: 'round',
      },
      {
        kind: 'line',
        id: 'axis-y-upper',
        x1: yLineX,
        y1: highY,
        x2: yLineX,
        y2: yHighEnd,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
        strokeLinecap: 'round',
      },
      // Double break slashes
      {
        kind: 'line',
        x1: yLineX - 1.2,
        y1: lowY + 0.7,
        x2: yLineX + 1.2,
        y2: lowY - 0.7,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
      },
      {
        kind: 'line',
        x1: yLineX - 1.2,
        y1: highY + 0.7,
        x2: yLineX + 1.2,
        y2: highY - 0.7,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
      },
    );
  } else {
    axesLayer.nodes.push({
      kind: 'line',
      id: 'axis-y',
      x1: yLineX,
      y1: box.y,
      x2: yLineX,
      y2: bottomY,
      stroke: typo.inkColor,
      strokeWidth: typo.axisLineWidthMm,
      strokeLinecap: 'round',
    });
  }

  const ySpineEnd = axesLayer.nodes.length;

  // X-axis spine
  if (!options.hideBottomAxisLine) {
    if (xAxis?.breakSlashMm) {
      const [lowX, highX] = xAxis.breakSlashMm;
      // As for Y: on a reversed axis the lower segment starts at the right.
      const xReversed = xAxis.rangeStartMm > xAxis.rangeEndMm;
      const xLowEnd = xReversed ? box.x + box.width : box.x;
      const xHighEnd = xReversed ? box.x : box.x + box.width;
      axesLayer.nodes.push(
        {
          kind: 'line',
          id: 'axis-x-lower',
          x1: xLowEnd,
          y1: xLineY,
          x2: lowX,
          y2: xLineY,
          stroke: typo.inkColor,
          strokeWidth: typo.axisLineWidthMm,
          strokeLinecap: 'round',
        },
        {
          kind: 'line',
          id: 'axis-x-upper',
          x1: highX,
          y1: xLineY,
          x2: xHighEnd,
          y2: xLineY,
          stroke: typo.inkColor,
          strokeWidth: typo.axisLineWidthMm,
          strokeLinecap: 'round',
        },
        {
          kind: 'line',
          x1: lowX - 0.7,
          y1: xLineY + 1.2,
          x2: lowX + 0.7,
          y2: xLineY - 1.2,
          stroke: typo.inkColor,
          strokeWidth: typo.axisLineWidthMm,
        },
        {
          kind: 'line',
          x1: highX - 0.7,
          y1: xLineY + 1.2,
          x2: highX + 0.7,
          y2: xLineY - 1.2,
          stroke: typo.inkColor,
          strokeWidth: typo.axisLineWidthMm,
        },
      );
    } else {
      axesLayer.nodes.push({
        kind: 'line',
        id: 'axis-x',
        x1: box.x,
        y1: xLineY,
        x2: box.x + box.width,
        y2: xLineY,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
        strokeLinecap: 'round',
      });
    }
  }

  const xSpineEnd = axesLayer.nodes.length;

  // How the numbers and titles are written, where the user set it (see AxisTextStyle).
  const yNum = axisTextOf(ySpec.numbersText);
  const yTitle = axisTextOf(ySpec.titleText);
  const xNum = axisTextOf(xSpec.numbersText);
  const xTitle = axisTextOf(xSpec.titleText);
  const yNumTurned = yNum.turnDeg !== null && yNum.turnDeg !== 0;
  const yTitleTurned = yTitle.turnDeg !== null && yTitle.turnDeg !== -90;
  const xTitleTurned = xTitle.turnDeg !== null && xTitle.turnDeg !== 0;
  // Names of groups lean by themselves when they are long; a direction that was set replaces that.
  const xUsualTurn = options.xCategories && options.xCategories.length > 0 ? (options.rotateXLabelsDeg ?? 0) : 0;
  const xNumTurned = xNum.turnDeg !== null && xNum.turnDeg !== 0;
  // Turned or bold text needs room of its own: the graph is then laid out again with it (see axisStyleInsets).
  const yStyled = yNumTurned || yNum.bold || yTitleTurned || yTitle.bold;
  const xStyled = (xNum.turnDeg !== null && xNum.turnDeg !== xUsualTurn) || xNum.bold || xTitleTurned || xTitle.bold;

  // Y ticks & labels
  let maxYTickWidthMm = 0;
  for (const t of yAxis.ticks) {
    if (t.positionMm < box.y - 0.25 || t.positionMm > bottomY + 0.25) continue;
    const len = t.major ? tickLen : minorTickLen;
    axesLayer.nodes.push({
      kind: 'line',
      x1: yLineX + yDir * len,
      y1: t.positionMm,
      x2: yLineX,
      y2: t.positionMm,
      stroke: typo.inkColor,
      strokeWidth: t.major ? typo.axisLineWidthMm : minorTickWidth,
      strokeLinecap: 'round',
    });
    if (t.major && t.label && !(crossInside && Math.abs(t.positionMm - xLineY) < 0.3)) {
      const numberW = yNum.bold
        ? Math.max(axisNumberWidthMm(t.label, typo.tickLabelSizePt), estimateTextWidthMm(t.label, typo.tickLabelSizePt, true))
        : axisNumberWidthMm(t.label, typo.tickLabelSizePt);
      if (yNumTurned) {
        const at = turnedAxisText(yLineX + yDir * (tickLen + 1.1), t.positionMm, [yDir, 0], yNum.turnDeg!, numberW, typo.tickLabelSizePt * PT_TO_MM);
        // (A little more than their reach: level numbers are measured with the same allowance.)
        maxYTickWidthMm = Math.max(maxYTickWidthMm, at.reachMm + 0.6);
        axesLayer.nodes.push({
          kind: 'text',
          x: at.x,
          y: at.y,
          text: t.label,
          fontFamily: typo.fontFamily,
          fontSizePt: typo.tickLabelSizePt,
          ...yNum.look,
          fill: typo.inkColor,
          textAnchor: at.textAnchor,
          dominantBaseline: 'central',
          rotateDeg: yNum.turnDeg!,
        });
        continue;
      }
      maxYTickWidthMm = Math.max(maxYTickWidthMm, numberW);
      axesLayer.nodes.push({
        kind: 'text',
        x: yLineX + yDir * (tickLen + 1.1),
        y: t.positionMm,
        text: t.label,
        fontFamily: typo.fontFamily,
        fontSizePt: typo.tickLabelSizePt,
        ...yNum.look,
        fill: typo.inkColor,
        textAnchor: yDir < 0 ? 'end' : 'start',
        dominantBaseline: 'central',
      });
    }
  }

  // Y-axis title (rotated -90 deg), auto-shrunk / wrapped so it never pokes above y=0 or hits the plot title
  if (ySpec.label && yTitleTurned) {
    // Turned by the user: one line at its full size, turned about its middle, beyond the numbers.
    const labelText = ySpec.unit ? `${ySpec.label} (${ySpec.unit})` : ySpec.label;
    const pt = typo.axisTitleSizePt;
    const half = turnedHalfExtent(estimateTextWidthMm(labelText, pt, true), pt * PT_TO_MM, yTitle.turnDeg!);
    const tp = ySpec.titlePlacement;
    const tSide = tp?.side === 'left' ? -1 : tp?.side === 'right' ? 1 : yDir;
    const align = tp?.align ?? 'center';
    const followLine = yLineCrossX !== null && ((tp?.side !== undefined && tp.side !== 'auto') || align !== 'center');
    let cx: number;
    if (tSide === yDir) {
      const ref = followLine || yLineCrossX === null ? yLineX : tSide < 0 ? box.x : rightX;
      cx = ref + tSide * (tickLen + maxYTickWidthMm + 1.6 + half.x);
    } else {
      cx = yLineX + tSide * (1.2 + half.x);
    }
    let cy = align === 'start' ? plotBox.y + plotBox.height - half.y : align === 'end' ? plotBox.y + half.y : box.y + box.height / 2;
    const off = tp?.offsetMm;
    if (off) {
      cx += Number.isFinite(off.x) ? off.x : 0;
      cy += Number.isFinite(off.y) ? off.y : 0;
    }
    axesLayer.nodes.push({
      kind: 'text',
      id: 'axis-y-title',
      x: cx,
      y: cy,
      text: labelText,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fontWeight: 'normal',
      ...yTitle.look,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      ...(yTitle.turnDeg !== 0 ? { rotateDeg: yTitle.turnDeg! } : {}),
      dataAttr: { role: 'axis-y-title' },
    });
  } else if (ySpec.label) {
    const labelText = ySpec.unit ? `${ySpec.label} (${ySpec.unit})` : ySpec.label;
    const topBound = Math.max(1.5, box.y - 0.5);
    const botBound = Math.min(doc.heightMm - 1.5, box.y + box.height + 1.5);
    const availH = Math.max(10, botBound - topBound);
    const yTitleY = (topBound + botBound) / 2;

    let yTitlePt = typo.axisTitleSizePt;
    let yLines = [labelText];
    const fullW = estimateTextWidthMm(labelText, yTitlePt, true);
    if (fullW > availH) {
      const shrunkPt = Math.max(6.0, yTitlePt * (availH / fullW));
      if (estimateTextWidthMm(labelText, shrunkPt, true) <= availH + 0.2) {
        yTitlePt = shrunkPt;
      } else {
        yTitlePt = 6.0;
        yLines = wrapTextToWidthMm(labelText, yTitlePt, availH, { bold: true, maxLines: 2, ellipsis: true });
      }
    }

    const lineStepMm = yTitlePt * PT_TO_MM * 1.15;
    const halfSpanX = ((yLines.length - 1) * lineStepMm) / 2;
    const tp = ySpec.titlePlacement;
    const tSide = tp?.side === 'left' ? -1 : tp?.side === 'right' ? 1 : yDir;
    const align = tp?.align ?? 'center';
    // A crossing axis keeps its title at the plot edge unless the title is placed.
    const followLine = yLineCrossX !== null && ((tp?.side !== undefined && tp.side !== 'auto') || align !== 'center');
    const edgePad = yTitlePt * PT_TO_MM * 0.7 + halfSpanX + 0.5;
    let baseTitleX: number;
    if (tSide === yDir) {
      // Beyond the numbers.
      const ref = followLine || yLineCrossX === null ? yLineX : tSide < 0 ? box.x : rightX;
      // (On the right it may run past the edge: the graph is then laid out again with room for it.)
      baseTitleX = tSide < 0
        ? Math.max(yStyled ? -Infinity : edgePad, ref - tickLen - maxYTickWidthMm - 3.0 - subscriptDropMm(yLines[yLines.length - 1], yTitlePt))
        : ref + tickLen + maxYTickWidthMm + 3.0;
    } else {
      // On the other side of the line from the numbers, next to the line.
      baseTitleX = yLineX + tSide * (yTitlePt * PT_TO_MM * 0.6 + halfSpanX + 1.2);
    }
    // Along the axis: rotated text reads upward, so 'start' sits at the bottom end.
    let titleY = yTitleY;
    let titleAnchor: 'start' | 'middle' | 'end' = 'middle';
    if (align === 'start') {
      titleY = plotBox.y + plotBox.height;
      titleAnchor = 'start';
    } else if (align === 'end') {
      titleY = plotBox.y;
      titleAnchor = 'end';
    }
    const off = tp?.offsetMm;
    if (off && (off.x !== 0 || off.y !== 0)) {
      // Dragged: move by the offset, kept inside the artboard.
      const len = maxOfAll(yLines.map((l) => estimateTextWidthMm(l, yTitlePt, true)));
      const minX = yTitlePt * PT_TO_MM * 0.5 + halfSpanX + 0.3;
      baseTitleX = Math.max(minX, Math.min(doc.widthMm - minX, baseTitleX + (Number.isFinite(off.x) ? off.x : 0)));
      const lo = titleAnchor === 'start' ? len + 0.8 : titleAnchor === 'middle' ? len / 2 + 0.8 : 0.8;
      const hi = titleAnchor === 'start' ? doc.heightMm - 0.8 : titleAnchor === 'middle' ? doc.heightMm - len / 2 - 0.8 : doc.heightMm - len - 0.8;
      titleY = Math.max(lo, Math.min(Math.max(lo, hi), titleY + (Number.isFinite(off.y) ? off.y : 0)));
    }

    for (let li = 0; li < yLines.length; li++) {
      const lineX = baseTitleX - halfSpanX + li * lineStepMm;
      axesLayer.nodes.push({
        kind: 'text',
        id: li === 0 ? 'axis-y-title' : `axis-y-title-line-${li + 1}`,
        x: lineX,
        y: titleY,
        text: yLines[li],
        fontFamily: typo.fontFamily,
        fontSizePt: yTitlePt,
        fontWeight: 'normal',
        ...yTitle.look,
        fill: typo.inkColor,
        textAnchor: titleAnchor,
        dominantBaseline: 'central',
        rotateDeg: -90,
        dataAttr: { role: 'axis-y-title' },
      });
    }
  }

  const yPartEnd = axesLayer.nodes.length;

  // X ticks & labels (numeric or categorical)
  const xTickFontPt = options.xTickFontSizePt ?? typo.tickLabelSizePt;
  const xFontMm = xTickFontPt * PT_TO_MM;
  /** Baseline of unrotated tick labels on the numbers' side of a line at y = ref. */
  const xBaselineFrom = (ref: number) =>
    xDir > 0 ? ref + tickLen + xFontMm * 1.15 + 0.5 : ref - tickLen - xFontMm * 0.43 - 0.5;
  // Numeric tick labels follow a crossing X axis; category labels stay along the plot edge.
  const xCatRefY = xLineCrossY !== null ? (xDir > 0 ? bottomY : box.y) : xLineY;
  /** How far the tick labels reach from their line (to the baseline below, to the top above). */
  let xLabelReach = tickLen + xFontMm * 1.15 + 0.5;
  if (options.xCategories && options.xCategories.length > 0) {
    const rot = xNum.turnDeg === null ? (options.rotateXLabelsDeg ?? 0) : 0;
    const rad = (Math.abs(rot) * Math.PI) / 180;
    let maxCatW = 0;
    let maxReach = 0;
    for (const cat of options.xCategories) {
      const catW = estimateTextWidthMm(cat.label, xTickFontPt, xNum.bold);
      maxCatW = Math.max(maxCatW, catW);
      axesLayer.nodes.push({
        kind: 'line',
        x1: cat.xMm,
        y1: xLineY,
        x2: cat.xMm,
        y2: xLineY + xDir * tickLen,
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
      });
      if (xNumTurned) {
        const at = turnedAxisText(cat.xMm, xCatRefY + xDir * (tickLen + 0.9), [0, xDir], xNum.turnDeg!, catW, xFontMm);
        maxReach = Math.max(maxReach, at.reachMm);
        axesLayer.nodes.push({
          kind: 'text',
          x: at.x,
          y: at.y,
          text: cat.label,
          fontFamily: typo.fontFamily,
          fontSizePt: xTickFontPt,
          ...xNum.look,
          fill: typo.inkColor,
          textAnchor: at.textAnchor,
          dominantBaseline: 'central',
          rotateDeg: xNum.turnDeg!,
        });
        continue;
      }
      axesLayer.nodes.push({
        kind: 'text',
        x: cat.xMm,
        y: rot ? xCatRefY + xDir * (tickLen + 1.4) : xBaselineFrom(xCatRefY),
        text: cat.label,
        fontFamily: typo.fontFamily,
        fontSizePt: xTickFontPt,
        ...xNum.look,
        fill: typo.inkColor,
        textAnchor: rot === 0 ? 'middle' : (rot < 0) === (xDir > 0) ? 'end' : 'start',
        dominantBaseline: rot && xDir > 0 ? 'hanging' : 'auto',
        rotateDeg: rot || undefined,
      });
    }
    if (xNumTurned) {
      xLabelReach = tickLen + 0.9 + maxReach;
    } else if (rot !== 0) {
      xLabelReach = tickLen + 1.4 + maxCatW * Math.sin(rad) + xFontMm * Math.cos(rad);
    }
  } else if (xAxis) {
    let maxReach = 0;
    for (const t of xAxis.ticks) {
      if (t.positionMm < box.x - 0.25 || t.positionMm > box.x + box.width + 0.25) continue;
      const len = t.major ? tickLen : minorTickLen;
      axesLayer.nodes.push({
        kind: 'line',
        x1: t.positionMm,
        y1: xLineY,
        x2: t.positionMm,
        y2: xLineY + xDir * len,
        stroke: typo.inkColor,
        strokeWidth: t.major ? typo.axisLineWidthMm : minorTickWidth,
      });
      if (t.major && t.label && !(crossInside && Math.abs(t.positionMm - yLineX) < 0.3)) {
        if (xNumTurned) {
          const numberW = estimateTextWidthMm(t.label, typo.tickLabelSizePt, xNum.bold);
          const at = turnedAxisText(t.positionMm, xLineY + xDir * (tickLen + 0.9), [0, xDir], xNum.turnDeg!, numberW, typo.tickLabelSizePt * PT_TO_MM);
          maxReach = Math.max(maxReach, at.reachMm);
          axesLayer.nodes.push({
            kind: 'text',
            x: at.x,
            y: at.y,
            text: t.label,
            fontFamily: typo.fontFamily,
            fontSizePt: typo.tickLabelSizePt,
            ...xNum.look,
            fill: typo.inkColor,
            textAnchor: at.textAnchor,
            dominantBaseline: 'central',
            rotateDeg: xNum.turnDeg!,
          });
          continue;
        }
        axesLayer.nodes.push({
          kind: 'text',
          x: t.positionMm,
          y: xBaselineFrom(xLineY),
          text: t.label,
          fontFamily: typo.fontFamily,
          fontSizePt: typo.tickLabelSizePt,
          ...xNum.look,
          fill: typo.inkColor,
          textAnchor: 'middle',
        });
      }
    }
    if (xNumTurned) xLabelReach = tickLen + 0.9 + maxReach;
  }

  // X-axis title (auto-shrunk and centered within artboard bounds so it never overflows)
  let xTitleNodeY: number | null = null;
  if (xSpec.label && xTitleTurned) {
    // Turned by the user: one line at its full size, turned about its middle, beyond the numbers.
    const labelText = xSpec.unit ? `${xSpec.label} (${xSpec.unit})` : xSpec.label;
    const pt = typo.axisTitleSizePt;
    const half = turnedHalfExtent(estimateTextWidthMm(labelText, pt, true), pt * PT_TO_MM, xTitle.turnDeg!);
    const tp = xSpec.titlePlacement;
    const tSide = tp?.side === 'above' ? -1 : tp?.side === 'below' ? 1 : xDir;
    const align = tp?.align ?? 'center';
    const followLine = xLineCrossY !== null && ((tp?.side !== undefined && tp.side !== 'auto') || align !== 'center');
    let cy: number;
    if (tSide === xDir) {
      const ref = followLine || xLineCrossY === null ? xLineY : tSide > 0 ? bottomY : box.y;
      cy = ref + tSide * (xLabelReach + 1.4 + half.y);
    } else {
      cy = xLineY + tSide * (1.2 + half.y);
    }
    let cx = align === 'start' ? plotBox.x + half.x : align === 'end' ? plotBox.x + plotBox.width - half.x : box.x + box.width / 2;
    const off = tp?.offsetMm;
    if (off) {
      cx += Number.isFinite(off.x) ? off.x : 0;
      cy += Number.isFinite(off.y) ? off.y : 0;
    }
    xTitleNodeY = cy;
    axesLayer.nodes.push({
      kind: 'text',
      id: 'axis-x-title',
      x: cx,
      y: cy,
      text: labelText,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fontWeight: 'normal',
      ...xTitle.look,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: xTitle.turnDeg!,
      dataAttr: { role: 'axis-x-title' },
    });
  } else if (xSpec.label) {
    const labelText = xSpec.unit ? `${xSpec.label} (${xSpec.unit})` : xSpec.label;
    const maxTitleW = Math.max(16, doc.widthMm - 3.0);
    let xTitlePt = typo.axisTitleSizePt;
    const rawW = estimateTextWidthMm(labelText, xTitlePt, true);
    if (rawW > maxTitleW) {
      xTitlePt = Math.max(6.0, xTitlePt * (maxTitleW / rawW));
    }
    const titleMm = xTitlePt * PT_TO_MM;
    const tp = xSpec.titlePlacement;
    const tSide = tp?.side === 'above' ? -1 : tp?.side === 'below' ? 1 : xDir;
    const align = tp?.align ?? 'center';
    // A crossing axis keeps its title at the plot edge unless the title is placed.
    const followLine = xLineCrossY !== null && ((tp?.side !== undefined && tp.side !== 'auto') || align !== 'center');
    let xTitleY: number;
    if (tSide === xDir) {
      // Beyond the tick labels.
      const ref = followLine || xLineCrossY === null ? xLineY : tSide > 0 ? bottomY : box.y;
      if (tSide > 0) {
        const extraOffset = xNumTurned ? 3.0 : xNum.turnDeg === null && options.rotateXLabelsDeg ? 2.4 : 4.2;
        // (Past the edge where the text was styled: the graph is then laid out again with room for it.)
        xTitleY = Math.min(xStyled ? Infinity : doc.heightMm - 1.5, ref + xLabelReach + extraOffset);
      } else {
        xTitleY = ref - xLabelReach - 1.4 - 0.2 * titleMm;
      }
    } else {
      // On the other side of the line from the numbers, next to the line.
      xTitleY = tSide > 0 ? xLineY + 1.2 + 0.72 * titleMm : xLineY - 1.2 - 0.2 * titleMm;
    }
    const finalW = estimateTextWidthMm(labelText, xTitlePt, true);
    const titleAnchor: 'start' | 'middle' | 'end' = align === 'start' ? 'start' : align === 'end' ? 'end' : 'middle';
    const idealX = align === 'start' ? plotBox.x : align === 'end' ? plotBox.x + plotBox.width : box.x + box.width / 2;
    const off = tp?.offsetMm;
    const dx = off && Number.isFinite(off.x) ? off.x : 0;
    const dy = off && Number.isFinite(off.y) ? off.y : 0;
    const lo = titleAnchor === 'start' ? 1.2 : titleAnchor === 'middle' ? finalW / 2 + 1.2 : finalW + 1.2;
    const hi = doc.widthMm - (titleAnchor === 'start' ? finalW + 1.2 : titleAnchor === 'middle' ? finalW / 2 + 1.2 : 1.2);
    const clampedX = Math.max(lo, Math.min(hi, idealX + dx));
    if (dy !== 0) {
      // Dragged: keep it inside the artboard.
      xTitleY = Math.max(0.8 + 0.75 * titleMm, Math.min(doc.heightMm - 0.8 - 0.22 * titleMm, xTitleY + dy));
    }
    xTitleNodeY = xTitleY;
    axesLayer.nodes.push({
      kind: 'text',
      id: 'axis-x-title',
      x: clampedX,
      y: xTitleY,
      text: labelText,
      fontFamily: typo.fontFamily,
      fontSizePt: xTitlePt,
      fontWeight: 'normal',
      ...xTitle.look,
      fill: typo.inkColor,
      textAnchor: titleAnchor,
      dataAttr: { role: 'axis-x-title' },
    });
  }

  // Record where the axes ended up when they left their usual bottom / left edges, so the graph
  // can be laid out again with the room moved to the top / right (see axisStyleInsets), and so
  // a legend beside or above the plot stands clear of them.
  const xCustom =
    xSpec.side !== undefined || (xSpec.numbersSide ?? 'auto') !== 'auto' || xSpec.titlePlacement !== undefined || xDir < 0 || xStyled;
  const yCustom =
    ySpec.side !== undefined || (ySpec.numbersSide ?? 'auto') !== 'auto' || ySpec.titlePlacement !== undefined || yDir > 0 || yStyled;
  if ((xStyle === 'axis' && xCustom) || (yStyle === 'axis' && yCustom)) {
    const yTitleNode = axesLayer.nodes
      .slice(axesStartIdx)
      .find((n): n is Extract<SceneNode, { kind: 'text' }> => n.kind === 'text' && n.id === 'axis-y-title');
    const xAbove = (xDir < 0 && xLineY <= box.y + 0.5) || (xTitleNodeY !== null && xTitleNodeY < box.y);
    const xBelow = (xDir > 0 && xLineY >= bottomY - 0.5) || (xTitleNodeY !== null && xTitleNodeY > bottomY);
    const yRight = (yDir > 0 && yLineX >= rightX - 0.5) || (yTitleNode !== undefined && yTitleNode.x > rightX);
    const yLeft = (yDir < 0 && yLineX <= box.x + 0.5) || (yTitleNode !== undefined && yTitleNode.x < box.x);
    const placement = {
      x: xStyle !== 'axis' ? undefined : xAbove ? ('top' as const) : xBelow ? ('bottom' as const) : ('none' as const),
      y: yStyle !== 'axis' ? undefined : yRight ? ('right' as const) : yLeft ? ('left' as const) : ('none' as const),
    };
    // Room the axes take beyond the plot's top and right edges.
    let topMm = 0;
    let rightMm = 0;
    for (let i = axesStartIdx; i < axesLayer.nodes.length; i++) {
      const b = sceneNodeExtent(axesLayer.nodes[i]);
      if (!b) continue;
      if (placement.x === 'top') topMm = Math.max(topMm, plotBox.y - b.minY);
      if (placement.y === 'right') rightMm = Math.max(rightMm, b.maxX - (plotBox.x + plotBox.width));
    }
    doc.metadata = {
      ...doc.metadata,
      axisPlacement: { ...placement, topBandMm: Math.max(0, topMm), rightBandMm: Math.max(0, rightMm) },
    };
  }

  finishAxisStyles(doc, axesLayer, {
    plotBox,
    xAxis,
    yAxis,
    xSpec,
    ySpec,
    typo,
    xStyle,
    yStyle,
    xOffsetMm,
    yOffsetMm,
    xCategories: options.xCategories,
    ranges: { start: axesStartIdx, ySpineEnd, xSpineEnd, yPartEnd },
  });
}

/** Rough extent of an axis line or label (text measured as the exporters estimate it). */
function sceneNodeExtent(n: SceneNode): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (n.kind === 'line') {
    return { minX: Math.min(n.x1, n.x2), maxX: Math.max(n.x1, n.x2), minY: Math.min(n.y1, n.y2), maxY: Math.max(n.y1, n.y2) };
  }
  if (n.kind !== 'text') return null;
  const w = estimateTextWidthMm(n.text, n.fontSizePt, n.fontWeight === 'bold');
  const h = n.fontSizePt * PT_TO_MM;
  const a0 = n.textAnchor === 'middle' ? -w / 2 : n.textAnchor === 'end' ? -w : 0;
  const base = n.dominantBaseline ?? 'auto';
  const b0 = base === 'hanging' ? 0 : base === 'middle' || base === 'central' ? -h / 2 : -0.78 * h;
  const rad = ((n.rotateDeg ?? 0) * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const [u, v] of [[a0, b0], [a0 + w, b0], [a0, b0 + h], [a0 + w, b0 + h]] as const) {
    xs.push(n.x + u * c - v * s);
    ys.push(n.y + u * s + v * c);
  }
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/**
 * Per-axis display styles after the conventional axes were drawn: trim / shorten offset axis
 * lines, drop the parts of hidden or scale-bar axes, then draw the scale bars.
 */
function finishAxisStyles(
  doc: SceneDocument,
  axesLayer: SceneLayer,
  a: {
    plotBox: PlotBoxMm;
    xAxis: AxisMapper | null;
    yAxis: AxisMapper;
    xSpec: SceneAxisSpec;
    ySpec: SceneAxisSpec;
    typo: TypographySpec;
    xStyle: AxisDisplayStyle;
    yStyle: AxisDisplayStyle;
    xOffsetMm: number;
    yOffsetMm: number;
    xCategories?: Array<{ label: string; xMm: number }>;
    ranges: { start: number; ySpineEnd: number; xSpineEnd: number; yPartEnd: number };
  },
): void {
  const { plotBox, ranges } = a;
  const plotBottom = plotBox.y + plotBox.height;
  const plotRight = plotBox.x + plotBox.width;
  const trimX = a.xSpec.trimToTicks === true;
  const trimY = a.ySpec.trimToTicks === true;

  // Spine extents: offset axes stop at the plot area (gap at the corner); trimmed axes span
  // their first to last major tick.
  for (let i = ranges.start; i < ranges.xSpineEnd; i++) {
    const n = axesLayer.nodes[i];
    if (n.kind !== 'line') continue;
    if (n.id === 'axis-y') {
      let y1 = plotBox.y;
      let y2 = plotBottom;
      if (trimY) {
        const pos = a.yAxis.ticks
          .filter((t) => t.major && t.positionMm >= plotBox.y - 0.25 && t.positionMm <= plotBottom + 0.25)
          .map((t) => t.positionMm);
        if (pos.length >= 2) {
          y1 = minOfAll(pos);
          y2 = maxOfAll(pos);
        }
      }
      if (a.xOffsetMm > 0 || trimY) {
        n.y1 = y1;
        n.y2 = y2;
      }
    } else if (n.id === 'axis-x') {
      let x1 = plotBox.x;
      let x2 = plotRight;
      if (trimX) {
        const pos = a.xCategories && a.xCategories.length > 0
          ? a.xCategories.map((c) => c.xMm)
          : (a.xAxis?.ticks ?? [])
              .filter((t) => t.major && t.positionMm >= plotBox.x - 0.25 && t.positionMm <= plotRight + 0.25)
              .map((t) => t.positionMm);
        if (pos.length >= 2) {
          x1 = minOfAll(pos);
          x2 = maxOfAll(pos);
        }
      }
      if (a.yOffsetMm > 0 || trimX) {
        n.x1 = x1;
        n.x2 = x2;
      }
    }
  }

  const dropY = a.yStyle !== 'axis';
  const dropX = a.xStyle !== 'axis';
  if (dropX || dropY) {
    axesLayer.nodes = axesLayer.nodes.filter((_n, i) => {
      if (i < ranges.start) return true;
      const isY = i < ranges.ySpineEnd || (i >= ranges.xSpineEnd && i < ranges.yPartEnd);
      return isY ? !dropY : !dropX;
    });
  }

  const xBar = a.xStyle === 'scale_bar' && a.xAxis && !(a.xCategories && a.xCategories.length > 0);
  const yBar = a.yStyle === 'scale_bar';
  if (xBar || yBar) {
    renderScaleBars(doc, {
      box: plotBox,
      typo: a.typo,
      x: xBar && a.xAxis
        ? {
            toMm: a.xAxis.toMm,
            domainMin: a.xAxis.domainMin,
            domainMax: a.xAxis.domainMax,
            settings: a.xSpec.scaleBar,
            defaultUnit: a.xSpec.unit,
          }
        : null,
      y: yBar
        ? {
            toMm: a.yAxis.toMm,
            domainMin: a.yAxis.domainMin,
            domainMax: a.yAxis.domainMax,
            settings: a.ySpec.scaleBar,
            defaultUnit: a.ySpec.unit,
          }
        : null,
      xAxisDrawn: a.xStyle === 'axis',
      yAxisDrawn: a.yStyle === 'axis',
    });
  }
}

/** Significance thresholds of the GraphPad summary (ns P > 0.05 · * P ≤ 0.05 · … · **** P ≤ 0.0001). */
const STAR_THRESHOLDS = [0.05, 0.01, 0.001, 0.0001] as const;

/**
 * Format a numeric p-value with 3 significant digits and scientific notation for tiny values (never
 * zero). A P next to a significance threshold keeps the digits that show which side it is on
 * (0.04996 → "0.04996" and 0.050004 → "0.050004", never "0.05", which would be significant under
 * P ≤ 0.05). `symbol` 'q' labels a false-discovery-rate q value.
 */
export function formatExactPValue(pValue: number, symbol: 'p' | 'q' = 'p'): string {
  if (!Number.isFinite(pValue)) return `${symbol} = NA`;
  if (pValue <= 0) return `${symbol} < 1e−300`;
  if (pValue < 1e-4) {
    let exp = decimalExponent(pValue);
    let mant = (pValue / Math.pow(10, exp)).toFixed(2);
    if (Number(mant) >= 10) {
      // 9.9996e-5 rounds to 10.00×10⁻⁵: carry into the exponent (1.00×10⁻⁴).
      exp += 1;
      mant = (pValue / Math.pow(10, exp)).toFixed(2);
    }
    return `${symbol} = ${mant}×10${toSuperscript(String(exp))}`;
  }
  // The printed P is on the same side of every star threshold as the true P (or on it only when P
  // is exactly the threshold): 0.04996 is not rounded up to 0.05, nor 0.050004 down to it.
  const misleads = (shown: number) =>
    STAR_THRESHOLDS.some((t) => Math.sign(shown - t) !== Math.sign(pValue - t));
  let digits = 3;
  let shown = Number(pValue.toPrecision(digits));
  while (digits < 8 && misleads(shown)) {
    digits += 1;
    shown = Number(pValue.toPrecision(digits));
  }
  return `${symbol} = ${shown}`;
}

/**
 * Format a p-value according to publication significance style. Stars follow the GraphPad summary
 * convention: ns P > 0.05, * P ≤ 0.05, ** P ≤ 0.01, *** P ≤ 0.001, **** P ≤ 0.0001.
 */
export function formatPValueLabel(
  pValue: number,
  style: 'stars' | 'exact' | 'exact_p' | 'both' = 'exact',
  symbol: 'p' | 'q' = 'p',
): string {
  if (!Number.isFinite(pValue)) return 'ns';
  let stars = 'ns';
  if (pValue <= 0.0001) stars = '****';
  else if (pValue <= 0.001) stars = '***';
  else if (pValue <= 0.01) stars = '**';
  else if (pValue <= 0.05) stars = '*';

  if (style === 'stars') return stars;
  const exact = formatExactPValue(pValue, symbol);
  if (style === 'exact' || style === 'exact_p') return exact;
  return stars === 'ns' ? `ns (${exact})` : `${stars} (${exact})`;
}

export interface SignificanceBracketInput {
  id: string;
  /** Left endpoint x in mm */
  x1Mm: number;
  /** Right endpoint x in mm */
  x2Mm: number;
  /** Top of underlying data between x1 and x2 (smaller yMm = higher on canvas) */
  dataTopYMm: number;
  pValue?: number;
  /** The number is a false-discovery-rate q value (printed "q = …"). */
  isQValue?: boolean;
  label?: string;
  labelStyle?: 'stars' | 'exact' | 'exact_p' | 'both';
  /** Direct-manipulation user override in mm (from InteractiveCanvas dragging) */
  overrideYMm?: number;
  /** Optional direct-manipulation horizontal offset for label in mm */
  overrideLabelOffsetXMm?: number;
  /** Optional override for left/right foot lengths in mm */
  tipLengthMm?: number;
}

export interface PlacedSignificanceBracket {
  id: string;
  x1Mm: number;
  x2Mm: number;
  yMm: number;
  tipLengthMm: number;
  label: string;
  labelXMm: number;
  labelYMm: number;
  tier: number;
}

/**
 * Automatic Collision-Free Significance Bracket Stacking Algorithm.
 *
 * Sorts brackets shortest-span-first (standard Prism / ggsignif visual hierarchy),
 * greedily places each bracket at the lowest non-overlapping tier above the
 * underlying data envelope, and honors any user direct-manipulation `overrideYMm`.
 */
export function layoutSignificanceBrackets(
  inputs: readonly SignificanceBracketInput[],
  options: {
    baseClearanceMm?: number;
    tierStepMm?: number;
    tipLengthMm?: number;
    minHorizontalGapMm?: number;
    minTopYMm?: number;
  } = {},
): PlacedSignificanceBracket[] {
  const baseClearance = options.baseClearanceMm ?? 2.6;
  const tierStep = options.tierStepMm ?? 4.6;
  const defaultTip = options.tipLengthMm ?? 1.4;
  const hGap = options.minHorizontalGapMm ?? 1.2;
  const minTopY = options.minTopYMm ?? 4.0;

  // Normalize x1 <= x2 and sort shortest span first, then left-to-right
  const sorted = inputs
    .map((b) => ({
      ...b,
      left: Math.min(b.x1Mm, b.x2Mm),
      right: Math.max(b.x1Mm, b.x2Mm),
      span: Math.abs(b.x2Mm - b.x1Mm),
    }))
    .sort((a, b) => a.span - b.span || a.left - b.left);

  const runStackPass = (clearance: number, step: number): PlacedSignificanceBracket[] => {
    const placed: PlacedSignificanceBracket[] = [];
    for (const item of sorted) {
      const label =
        item.label ??
        (item.pValue !== undefined
          ? formatPValueLabel(item.pValue, item.labelStyle ?? 'stars', item.isQValue ? 'q' : 'p')
          : '*');
      const tip = item.tipLengthMm ?? defaultTip;

      let yMm: number;
      let tier = 0;

      if (item.overrideYMm !== undefined && Number.isFinite(item.overrideYMm)) {
        yMm = Math.max(minTopY, item.overrideYMm);
      } else {
        yMm = item.dataTopYMm - clearance;
        let collides = true;
        let guard = 0;
        while (collides && guard < 24) {
          collides = false;
          for (const prev of placed) {
            const horizOverlap =
              item.left < prev.x2Mm + hGap && item.right > prev.x1Mm - hGap;
            if (!horizOverlap) continue;
            const vertOverlap = Math.abs(yMm - prev.yMm) < step - 0.1;
            if (vertOverlap || (yMm >= prev.yMm - step + 0.1 && yMm <= prev.yMm + step - 0.1)) {
              yMm = prev.yMm - step;
              tier = Math.max(tier + 1, prev.tier + 1);
              collides = true;
              break;
            }
          }
          guard++;
        }
      }

      const labelXMm = (item.left + item.right) / 2 + (item.overrideLabelOffsetXMm ?? 0);
      const labelYMm = yMm - 1.0;

      placed.push({
        id: item.id,
        x1Mm: item.left,
        x2Mm: item.right,
        yMm,
        tipLengthMm: tip,
        label,
        labelXMm,
        labelYMm,
        tier,
      });
    }
    return placed;
  };

  let placed = runStackPass(baseClearance, tierStep);

  // If stacked brackets rose above minTopY, dynamically tighten tierStep & baseClearance
  // rather than clamping upper tiers onto identical minTopY (which causes overlapping text).
  const autoPlaced = placed.filter((_, idx) => sorted[idx].overrideYMm === undefined);
  if (autoPlaced.length > 0) {
    const minUnclampedY = minOfAll(autoPlaced.map((b) => b.yMm));
    if (minUnclampedY < minTopY) {
      const maxTier = maxOfAll(0, autoPlaced.map((b) => b.tier));
      if (maxTier === 0) {
        for (let i = 0; i < placed.length; i++) {
          if (sorted[i].overrideYMm === undefined && placed[i].yMm < minTopY) {
            placed[i].yMm = minTopY;
            placed[i].labelYMm = minTopY - 1.0;
          }
        }
      } else {
        const tier0AnchorY = minOfAll(autoPlaced.filter((b) => b.tier === 0).map((b) => b.yMm));
        const relaxedClearance = Math.min(baseClearance, 1.8);
        const anchorBoost = baseClearance - relaxedClearance;
        const availSpan = Math.max(0, tier0AnchorY + anchorBoost - minTopY);
        const minSafeStep = 3.2;
        const tightenedStep = Math.max(minSafeStep, Math.min(tierStep, availSpan / maxTier));
        placed = runStackPass(relaxedClearance, tightenedStep);
        // Never collapse distinct overlapping tiers onto the exact same Y coordinate:
        // if even tightenedStep slightly exceeds minTopY, shift the entire auto stack down
        // slightly (up to 1.2 mm) while preserving strict >= minSafeStep separation.
        const newMinY = minOfAll(placed.filter((_, idx) => sorted[idx].overrideYMm === undefined).map((b) => b.yMm));
        if (newMinY < minTopY) {
          const shiftDown = Math.min(1.2, minTopY - newMinY);
          for (let i = 0; i < placed.length; i++) {
            if (sorted[i].overrideYMm === undefined) {
              placed[i].yMm += shiftDown;
              placed[i].labelYMm = placed[i].yMm - 1.0;
            }
          }
        }
      }
    }
  }

  return placed;
}

function shiftSceneNodeY(node: SceneNode, dy: number): void {
  switch (node.kind) {
    case 'rect':
      node.y += dy;
      break;
    case 'line':
      node.y1 += dy;
      node.y2 += dy;
      break;
    case 'circle':
      node.cy += dy;
      break;
    case 'polyline':
    case 'polygon':
      node.points = node.points.map(([x, y]) => [x, y + dy] as const);
      break;
    case 'path':
      node.commands = node.commands.map((cmd) => {
        switch (cmd.op) {
          case 'M':
          case 'L':
            return { ...cmd, y: cmd.y + dy };
          case 'Q':
            return { ...cmd, y1: cmd.y1 + dy, y: cmd.y + dy };
          case 'C':
            return { ...cmd, y1: cmd.y1 + dy, y2: cmd.y2 + dy, y: cmd.y + dy };
          case 'Z':
            return cmd;
        }
      });
      break;
    case 'text':
      if (node.dataAttr?.role === 'plot-title') return;
      node.y += dy;
      break;
    case 'group':
      if (node.dataAttr?.yMm !== undefined) {
        const prevY = Number(node.dataAttr.yMm);
        if (Number.isFinite(prevY)) {
          node.dataAttr.yMm = String(Math.round((prevY + dy) * 100) / 100);
        }
      }
      if (node.translateY !== undefined) {
        node.translateY += dy;
      } else {
        for (const child of node.children) {
          shiftSceneNodeY(child, dy);
        }
      }
      break;
  }
}

/** Render placed significance brackets onto the semantic `brackets` layer. */
export function renderSignificanceBracketsToScene(
  doc: SceneDocument,
  brackets: readonly PlacedSignificanceBracket[],
  typo: TypographySpec,
): void {
  if (brackets.length === 0) return;

  // Dynamically expand SVG top headroom whenever stacked brackets or p-value labels
  // extend above the plot title or top viewBox margin, keeping all labels strictly y >= 0.
  let minBracketTopY = Infinity;
  for (const b of brackets) {
    const isStarOnly = /^\*+$/.test(b.label);
    const fontSizePt = isStarOnly ? typo.annotationSizePt + 1.5 : typo.annotationSizePt;
    const fontHeightMm = fontSizePt * PT_TO_MM;
    const labelTopY = b.labelYMm - fontHeightMm * 0.95;
    minBracketTopY = Math.min(minBracketTopY, b.yMm, labelTopY);
  }

  let safeTopY = 1.5;
  const annLayer = doc.layers.find((l) => l.id === 'annotations');
  if (annLayer) {
    for (const n of annLayer.nodes) {
      if (n.kind === 'text' && n.dataAttr?.role === 'plot-title') {
        const titleBottomY = n.y + n.fontSizePt * PT_TO_MM * 0.25;
        safeTopY = Math.max(safeTopY, titleBottomY + 1.4);
      }
    }
  }

  let extraTopMm = 0;
  if (Number.isFinite(minBracketTopY) && minBracketTopY < safeTopY) {
    extraTopMm = Math.ceil((safeTopY - minBracketTopY) * 100) / 100;
    doc.heightMm = Math.round((doc.heightMm + extraTopMm) * 1000) / 1000;
    if (doc.clips) {
      for (const clip of doc.clips) {
        clip.y += extraTopMm;
      }
    }
    if (doc.metadata?.plotBoxMm) {
      doc.metadata.plotBoxMm.y += extraTopMm;
    }
    for (const docLayer of doc.layers) {
      if (docLayer.id === 'background') {
        for (const node of docLayer.nodes) {
          if (node.kind === 'rect' && node.x === 0 && node.y === 0) {
            node.height = doc.heightMm;
          } else {
            shiftSceneNodeY(node, extraTopMm);
          }
        }
      } else {
        for (const node of docLayer.nodes) {
          shiftSceneNodeY(node, extraTopMm);
        }
      }
    }
  }

  const layer = getOrCreateLayer(doc, 'brackets');
  for (const b of brackets) {
    const isStarOnly = /^\*+$/.test(b.label);
    const fontSizePt = isStarOnly ? typo.annotationSizePt + 1.5 : typo.annotationSizePt;
    const yMm = b.yMm + extraTopMm;
    const labelYMm = b.labelYMm + extraTopMm;
    const labelW = estimateTextWidthMm(b.label, fontSizePt, isStarOnly);
    const labelXMm =
      doc.widthMm > labelW + 2.0
        ? Math.max(labelW / 2 + 1.0, Math.min(doc.widthMm - labelW / 2 - 1.0, b.labelXMm))
        : b.labelXMm;

    const group: SceneNode = {
      kind: 'group',
      id: `bracket-${b.id}`,
      className: 'sig-bracket',
      dataAttr: {
        role: 'significance-bracket',
        bracketId: b.id,
        yMm: String(Math.round(yMm * 100) / 100),
      },
      children: [
        {
          kind: 'polyline',
          points: [
            [b.x1Mm, yMm + b.tipLengthMm],
            [b.x1Mm, yMm],
            [b.x2Mm, yMm],
            [b.x2Mm, yMm + b.tipLengthMm],
          ],
          fill: 'none',
          stroke: typo.inkColor,
          strokeWidth: Math.max(0.2, typo.axisLineWidthMm * 0.9),
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        {
          kind: 'text',
          x: labelXMm,
          y: labelYMm,
          text: b.label,
          fontFamily: typo.fontFamily,
          fontSizePt,
          fontWeight: isStarOnly ? 'bold' : 'normal',
          fill: typo.inkColor,
          textAnchor: 'middle',
        },
      ],
    };
    layer.nodes.push(group);
  }
}

export interface LegendItem {
  label: string;
  color: string;
  swatch: 'line' | 'circle' | 'square' | 'line-circle' | 'dashed' | 'none';
  markerShape?: MarkerShape;
  dashArray?: number[];
  /**
   * Fill and edge of the symbol swatch ('circle' / 'line-circle') when the data set draws open
   * symbols or sets its own fill / edge colours (`seriesLegendMarkerStyle`). Absent: filled in
   * `color` with a thin white edge.
   */
  markerStyle?: SceneStyle;
  /** Colour and width of the swatch's line, when the data set's line has its own. */
  lineColor?: string;
  lineWidthMm?: number;
  /** Fill and outline of a 'square' swatch, when the data set's bar has its own. */
  swatchStyle?: SceneStyle;
}

export interface ComputedLegendMetrics {
  widthMm: number;
  heightMm: number;
  fontSizePt: number;
  lineHeightMm: number;
  itemGapMm: number;
  padX: number;
  padY: number;
  swatchW: number;
  wrappedItems: Array<{ item: LegendItem; lines: string[] }>;
}

/** Measure legend box width & height (supporting explicit `\n`, maxWidthMm wrapping, and maxHeightMm `+ N more` capping). */
export function estimateLegendMetricsMm(
  items: readonly LegendItem[],
  fontSizePt: number,
  options: { maxWidthMm?: number; maxHeightMm?: number } = {},
): ComputedLegendMetrics {
  const padX = 2.0;
  const padY = 1.4;
  const swatchW = 4.2;
  const swatchGap = 1.8;
  const chromeW = padX * 2 + swatchW + swatchGap;

  let legFontPt = fontSizePt;
  const computeWrapped = (pt: number) => {
    const availTextW =
      options.maxWidthMm !== undefined ? Math.max(8, options.maxWidthMm - chromeW) : Infinity;
    return items.map((item) => {
      const rawLines = item.label.split('\n').map((s) => s.trim()).filter((s) => s.length > 0);
      const lines: string[] = [];
      for (const rl of rawLines.length > 0 ? rawLines : [item.label]) {
        if (Number.isFinite(availTextW) && estimateTextWidthMm(rl, pt) > availTextW) {
          pushAll(lines, wrapTextToWidthMm(rl, pt, availTextW, { maxLines: 2, ellipsis: true }));
        } else {
          lines.push(rl);
        }
      }
      return { item, lines };
    });
  };

  let wrappedItems = computeWrapped(legFontPt);
  let maxTextW = maxOfAll(6, wrappedItems.flatMap((w) => w.lines.map((l) => estimateTextWidthMm(l, legFontPt))));
  if (
    options.maxWidthMm !== undefined &&
    chromeW + maxTextW > options.maxWidthMm &&
    legFontPt > 6.0
  ) {
    const availTextW = Math.max(8, options.maxWidthMm - chromeW);
    legFontPt = Math.max(6.0, legFontPt * (availTextW / Math.max(1, maxTextW)));
    wrappedItems = computeWrapped(legFontPt);
    maxTextW = maxOfAll(6, wrappedItems.flatMap((w) => w.lines.map((l) => estimateTextWidthMm(l, legFontPt))));
  }

  const lineHeightMm = Math.max(3.1, legFontPt * PT_TO_MM * 1.45);
  const itemGapMm = 0.5;
  const calcHeight = (list: ReadonlyArray<{ lines: string[] }>) =>
    padY * 2 +
    list.reduce((acc, w) => acc + w.lines.length, 0) * lineHeightMm +
    Math.max(0, list.length - 1) * itemGapMm;

  let heightMm = calcHeight(wrappedItems);

  // Cap vertical legend height cleanly (e.g., 24-96 series 384-well plates) with a `+ N more` summary row
  if (
    options.maxHeightMm !== undefined &&
    Number.isFinite(options.maxHeightMm) &&
    heightMm > options.maxHeightMm &&
    wrappedItems.length > 1
  ) {
    const budgetH = Math.max(padY * 2 + lineHeightMm, options.maxHeightMm);
    const kept: Array<{ item: LegendItem; lines: string[] }> = [];
    let usedH = padY * 2;
    for (let i = 0; i < wrappedItems.length; i++) {
      const entry = wrappedItems[i];
      const entryH = entry.lines.length * lineHeightMm + (kept.length > 0 ? itemGapMm : 0);
      const reserveMoreH = itemGapMm + lineHeightMm;
      if (usedH + entryH + reserveMoreH <= budgetH) {
        kept.push(entry);
        usedH += entryH;
      } else {
        break;
      }
    }
    const hiddenCount = wrappedItems.length - kept.length;
    if (hiddenCount > 0) {
      const moreLabel = `+ ${hiddenCount} more`;
      kept.push({
        item: { label: moreLabel, color: '#62626B', swatch: 'none' },
        lines: [moreLabel],
      });
      wrappedItems = kept;
      maxTextW = maxOfAll(6, wrappedItems.flatMap((w) => w.lines.map((l) => estimateTextWidthMm(l, legFontPt))));
      heightMm = calcHeight(wrappedItems);
    }
  }

  const widthMm = chromeW + maxTextW;

  return {
    widthMm,
    heightMm,
    fontSizePt: legFontPt,
    lineHeightMm,
    itemGapMm,
    padX,
    padY,
    swatchW,
    wrappedItems,
  };
}

/**
 * A legend above the plot: its entries side by side, on as many rows as the width needs, with where
 * each one starts (mm from the legend's own corner).
 */
export function legendRowMetricsMm(
  items: readonly LegendItem[],
  fontSizePt: number,
  maxWidthMm: number,
  maxHeightMm = Infinity,
): ComputedLegendMetrics & { at: Array<{ xMm: number; yMm: number }> } {
  const m = estimateLegendMetricsMm(items, fontSizePt, { maxWidthMm });
  const chromeW = m.swatchW + 1.8;
  const gapMm = 3.0;
  const rowGapMm = 0.5;
  const entryW = (lines: readonly string[]) => chromeW + maxOfAll(0, lines.map((l) => estimateTextWidthMm(l, m.fontSizePt)));
  const lay = (list: ReadonlyArray<{ lines: string[] }>) => {
    const at: Array<{ xMm: number; yMm: number }> = [];
    let x = m.padX;
    let y = m.padY;
    let rowH = 0;
    let right = 0;
    for (const { lines } of list) {
      const w = entryW(lines);
      if (x > m.padX && x + w + m.padX > maxWidthMm) {
        x = m.padX;
        y += rowH + rowGapMm;
        rowH = 0;
      }
      at.push({ xMm: x, yMm: y });
      right = Math.max(right, x + w);
      rowH = Math.max(rowH, lines.length * m.lineHeightMm);
      x += w + gapMm;
    }
    return { at, widthMm: right + m.padX, heightMm: y + rowH + m.padY };
  };
  let wrappedItems = m.wrappedItems;
  let laid = lay(wrappedItems);
  // More entries than there is room for: the last ones are counted instead.
  for (let kept = items.length - 1; laid.heightMm > maxHeightMm && kept >= 1; kept--) {
    const label = `+ ${items.length - kept} more`;
    wrappedItems = [...m.wrappedItems.slice(0, kept), { item: { label, color: '#62626B', swatch: 'none' }, lines: [label] }];
    laid = lay(wrappedItems);
  }
  return { ...m, wrappedItems, ...laid };
}

/** The most room a legend above the plot takes, so the graph below stays readable. */
const legendRowsLimitMm = (heightMm: number) => Math.max(8, heightMm * 0.35);

/** Top margin of a graph: its title's, and the legend's when it stands above the plot. */
export function topMarginWithLegendMm(
  titleLayout: { lines: readonly string[]; marginTopMm: number },
  legendAbove: readonly LegendItem[] | null,
  typo: Pick<TypographySpec, 'legendSizePt'>,
  widthMm: number,
  heightMm: number,
): number {
  if (!legendAbove || legendAbove.length === 0) return titleLayout.marginTopMm;
  const legH = legendRowMetricsMm(legendAbove, typo.legendSizePt, widthMm - 2.0, legendRowsLimitMm(heightMm)).heightMm;
  return titleLayout.lines.length > 0 ? titleLayout.marginTopMm + legH : Math.max(titleLayout.marginTopMm, legH + 2.4);
}

/** Render a clean legend box on the `legend` layer, supporting direct-manipulation overrides & viewBox clamping. */
export function renderLegendToScene(
  doc: SceneDocument,
  items: readonly LegendItem[],
  box: PlotBoxMm,
  typo: TypographySpec,
  options: {
    position?: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'right' | 'top';
    overrideXMm?: number;
    overrideYMm?: number;
    frame?: boolean;
    maxWidthMm?: number;
    maxHeightMm?: number;
  } = {},
): void {
  if (items.length === 0) return;
  const layer = getOrCreateLayer(doc, 'legend');
  const pos = options.position ?? 'top-right';
  const isInsideBox =
    pos === 'top-right' || pos === 'top-left' || pos === 'bottom-right' || pos === 'bottom-left';
  const defaultMaxW =
    options.maxWidthMm ??
    (isInsideBox ? Math.max(18, Math.min(doc.widthMm - 2.0, box.width - 2.0)) : Math.max(16, doc.widthMm - 2.0));
  const defaultMaxH =
    options.maxHeightMm ??
    (isInsideBox
      ? Math.max(10, Math.min(doc.heightMm - 2.0, box.height - 2.0))
      : Math.max(10, doc.heightMm - 2.0));

  const rows = pos === 'top' ? legendRowMetricsMm(items, typo.legendSizePt, doc.widthMm - 2.0, legendRowsLimitMm(doc.heightMm)) : null;
  const metrics =
    rows ?? estimateLegendMetricsMm(items, typo.legendSizePt, { maxWidthMm: defaultMaxW, maxHeightMm: defaultMaxH });
  const { widthMm: legW, heightMm: legH, fontSizePt: legFontPt, lineHeightMm, itemGapMm, padX, padY, swatchW, wrappedItems } =
    metrics;

  const topBandMm = doc.metadata?.axisPlacement?.topBandMm ?? 0;
  let lx = box.x + box.width - legW - 1.5;
  let ly = box.y + 1.5;
  if (pos === 'top-left') {
    lx = box.x + 2.0;
    ly = box.y + 1.5;
  } else if (pos === 'bottom-right') {
    lx = box.x + box.width - legW - 1.5;
    ly = box.y + box.height - legH - 1.5;
  } else if (pos === 'bottom-left') {
    lx = box.x + 2.0;
    ly = box.y + box.height - legH - 1.5;
  } else if (pos === 'right') {
    // Beyond a Y axis drawn on the right.
    lx = box.x + box.width + 2.0 + (doc.metadata?.axisPlacement?.rightBandMm ?? 0);
    ly = box.y;
  } else if (pos === 'top') {
    // Above an X axis drawn along the top.
    lx = box.x;
    ly = box.y - topBandMm - legH - 1.2;
  }

  const hasOverrideX = options.overrideXMm !== undefined && Number.isFinite(options.overrideXMm);
  const hasOverrideY = options.overrideYMm !== undefined && Number.isFinite(options.overrideYMm);
  if (hasOverrideX) {
    lx = options.overrideXMm!;
  }
  if (hasOverrideY) {
    ly = options.overrideYMm!;
  }

  // Clamp inside plot box (for auto-placed inside legends) and strictly inside the document viewBox
  const maxViewX = Math.max(1.0, doc.widthMm - legW - 1.0);
  const maxViewY = Math.max(1.0, doc.heightMm - legH - 1.0);
  if (isInsideBox && !hasOverrideX) {
    const minBoxX = Math.min(box.x + 1.0, maxViewX);
    lx = Math.max(minBoxX, Math.min(maxViewX, lx));
  } else {
    lx = Math.max(1.0, Math.min(maxViewX, lx));
  }
  if (isInsideBox && !hasOverrideY) {
    const minBoxY = Math.min(box.y + 1.0, maxViewY);
    ly = Math.max(minBoxY, Math.min(maxViewY, ly));
  } else if (pos !== 'top' || topBandMm === 0 || hasOverrideY) {
    // (Above an X axis along the top it may reach past the edge: the graph is then laid out again
    // with room for both, see axisStyleInsets.)
    ly = Math.max(1.0, Math.min(maxViewY, ly));
  }

  const children: SceneNode[] = [];
  if (options.frame !== false) {
    children.push({
      kind: 'rect',
      x: lx,
      y: ly,
      width: legW,
      height: legH,
      rx: 0.8,
      fill: typo.backgroundColor,
      fillOpacity: 0.92,
      stroke: typo.gridColor,
      strokeWidth: 0.2,
    });
  }

  let cursorY = ly + padY;
  for (let i = 0; i < wrappedItems.length; i++) {
    const { item: it, lines } = wrappedItems[i];
    if (rows) cursorY = ly + rows.at[i]!.yMm;
    const cy = cursorY + lineHeightMm * 0.5;
    const sx = lx + (rows ? rows.at[i]!.xMm : padX);
    if (it.swatch === 'line' || it.swatch === 'dashed' || it.swatch === 'line-circle') {
      children.push({
        kind: 'line',
        x1: sx,
        y1: cy,
        x2: sx + swatchW,
        y2: cy,
        stroke: it.lineColor ?? it.color,
        strokeWidth: it.lineWidthMm ?? Math.max(0.45, typo.dataLineWidthMm),
        strokeDasharray: it.swatch === 'dashed' ? (it.dashArray ?? [1.2, 0.8]) : it.dashArray,
      });
    }
    if (it.swatch === 'circle' || it.swatch === 'line-circle') {
      children.push(
        createMarkerNode(
          it.markerShape ?? 'circle',
          sx + swatchW / 2,
          cy,
          Math.max(0.75, typo.markerRadiusMm * 0.9),
          it.markerStyle ?? {
            fill: it.color,
            stroke: '#FFFFFF',
            strokeWidth: 0.15,
          },
        ),
      );
    } else if (it.swatch === 'square') {
      const sz = 2.0;
      children.push({
        kind: 'rect',
        x: sx + (swatchW - sz) / 2,
        y: cy - sz / 2,
        width: sz,
        height: sz,
        ...(it.swatchStyle ?? { fill: it.color, stroke: typo.inkColor, strokeWidth: 0.15 }),
      });
    }

    for (let li = 0; li < lines.length; li++) {
      children.push({
        kind: 'text',
        x: sx + swatchW + 1.8,
        y: cursorY + (li + 0.5) * lineHeightMm,
        text: lines[li],
        fontFamily: typo.fontFamily,
        fontSizePt: legFontPt,
        fontStyle: it.swatch === 'none' ? 'italic' : undefined,
        fill: it.swatch === 'none' ? typo.mutedColor : typo.inkColor,
        textAnchor: 'start',
        dominantBaseline: 'central',
      });
    }
    cursorY += lines.length * lineHeightMm + itemGapMm;
  }

  layer.nodes.push({
    kind: 'group',
    id: 'plot-legend',
    dataAttr: { role: 'legend', xMm: String(Math.round(lx * 100) / 100), yMm: String(Math.round(ly * 100) / 100) },
    children,
  });
}

/** Register a rectangular plot-area clip path on the document (only for data geometry, never text). */
export function registerPlotClip(doc: SceneDocument, id: string, box: PlotBoxMm): string {
  if (!doc.clips) doc.clips = [];
  const existing = doc.clips.find((c) => c.id === id);
  if (!existing) {
    const clip: SceneClipRect = {
      id,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    };
    doc.clips.push(clip);
  }
  return id;
}

/** Deterministic seeded PRNG (Mulberry32) for reproducible beeswarm/jitter placement. */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BEESWARM_FAST_JITTER_THRESHOLD = 2500;
const GOLDEN_RATIO_CONJUGATE = 0.6180339887498949;

/**
 * Deterministic beeswarm horizontal offset solver (in mm) so individual data points
 * never obscure each other while staying within `[-halfWidthMm, +halfWidthMm]`.
 *
 * Uses an O(N log N) sorted sliding-window spatial index for N <= 2500 and a
 * deterministic density-stratified fast spread in O(N) when group N > 2500.
 */
export function computeBeeswarmOffsetsMm(
  yMmValues: readonly number[],
  pointRadiusMm: number,
  halfWidthMm: number,
): number[] {
  const n = yMmValues.length;
  const offsets = new Array<number>(n).fill(0);
  if (n <= 1 || halfWidthMm <= 0) return offsets;

  // Large-N O(N) deterministic density-stratified spread (avoids saturating beeswarm bands)
  if (n > BEESWARM_FAST_JITTER_THRESHOLD) {
    let yMin = Infinity;
    let yMax = -Infinity;
    for (let i = 0; i < n; i++) {
      const y = yMmValues[i];
      if (Number.isFinite(y)) {
        if (y < yMin) yMin = y;
        if (y > yMax) yMax = y;
      }
    }
    const maxSpread = halfWidthMm * 0.92;
    if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
      for (let i = 0; i < n; i++) {
        const sign = (i & 1) === 0 ? 1 : -1;
        const frac = (i * GOLDEN_RATIO_CONJUGATE) % 1;
        offsets[i] = sign * frac * maxSpread;
      }
      return offsets;
    }

    const binHeight = Math.max(0.25, pointRadiusMm * 2.0);
    const numBins = Math.max(16, Math.min(256, Math.ceil((yMax - yMin) / binHeight)));
    const invSpan = (numBins - 1) / (yMax - yMin);
    const binCounts = new Int32Array(numBins);
    const pointBins = new Int32Array(n);
    let maxBinCount = 1;

    for (let i = 0; i < n; i++) {
      const y = yMmValues[i];
      const b = Number.isFinite(y)
        ? Math.max(0, Math.min(numBins - 1, Math.floor((y - yMin) * invSpan)))
        : 0;
      pointBins[i] = b;
      const c = ++binCounts[b];
      if (c > maxBinCount) maxBinCount = c;
    }

    const binSeen = new Int32Array(numBins);
    const minNonSingletonHalfW = Math.min(maxSpread, Math.max(pointRadiusMm * 2.2, maxSpread * 0.12));
    for (let i = 0; i < n; i++) {
      const b = pointBins[i];
      const count = binCounts[b];
      if (count <= 1) {
        offsets[i] = 0;
        continue;
      }
      const k = binSeen[b]++;
      if (k === 0) {
        offsets[i] = 0;
        continue;
      }
      const densityScale = Math.sqrt(count / maxBinCount);
      const localHalfW = Math.max(minNonSingletonHalfW, maxSpread * densityScale);
      const sign = (k & 1) === 1 ? 1 : -1;
      const frac = (k * GOLDEN_RATIO_CONJUGATE) % 1;
      offsets[i] = sign * frac * localHalfW;
    }
    return offsets;
  }

  // Exact collision-free beeswarm using O(N log N) y-sorted sliding window
  const minDist = Math.max(1e-4, pointRadiusMm * 2.15);
  const minDistSq = minDist * minDist;
  const order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  order.sort((a, b) => {
    const ya = yMmValues[a];
    const yb = yMmValues[b];
    if (ya < yb) return -1;
    if (ya > yb) return 1;
    return a - b;
  });

  const placedX = new Float64Array(n);
  const placedY = new Float64Array(n);
  let placedCount = 0;
  let winStart = 0;
  let totalProcessed = 0;

  const step = Math.max(0.25, pointRadiusMm * 0.75);
  const maxSteps = Math.max(1, Math.ceil(halfWidthMm / step));

  for (let oi = 0; oi < n; oi++) {
    const idx = order[oi];
    const y = yMmValues[idx];
    if (!Number.isFinite(y)) {
      offsets[idx] = 0;
      continue;
    }

    // Advance sliding window past points that are >= minDist below current y
    while (winStart < placedCount && y - placedY[winStart] >= minDist) {
      winStart++;
    }

    let bestX = 0;
    let found = false;

    for (let s = 0; s <= maxSteps; s++) {
      const candidateCount = s === 0 ? 1 : 2;
      for (let c = 0; c < candidateCount; c++) {
        const cx = s === 0 ? 0 : c === 0 ? s * step : -s * step;
        if (Math.abs(cx) > halfWidthMm) continue;
        let ok = true;
        for (let j = placedCount - 1; j >= winStart; j--) {
          const dy = y - placedY[j];
          const dx = cx - placedX[j];
          if (dx * dx + dy * dy < minDistSq) {
            ok = false;
            break;
          }
        }
        if (ok) {
          bestX = cx;
          found = true;
          break;
        }
      }
      if (found) break;
    }

    if (found) {
      offsets[idx] = bestX;
      placedX[placedCount] = bestX;
      placedY[placedCount] = y;
      placedCount++;
    } else {
      // Band is saturated with non-overlapping points: deterministic alternating spread
      // without polluting the active collision window (guarantees O(N log N) even on all-tied Y).
      const sign = totalProcessed % 2 === 0 ? 1 : -1;
      const frac = (totalProcessed * GOLDEN_RATIO_CONJUGATE) % 1;
      offsets[idx] = sign * frac * halfWidthMm * 0.92;
    }
    totalProcessed++;
  }
  return offsets;
}
