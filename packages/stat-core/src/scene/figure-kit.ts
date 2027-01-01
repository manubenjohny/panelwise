/**
 * Small helpers shared by the volcano, forest, spectrum and raster scenes: typography from the
 * graph's settings, the empty-figure message, axis margins, free annotations, and a simple
 * label placer that keeps labels off each other and off the points.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { AxisSpec, PlotAnnotation, PlotSpec } from '../schema/types.js';
import {
  DEFAULT_TYPOGRAPHY,
  computeTitleLayout,
  estimateTextWidthMm,
  type SceneAxisSpec,
  type TypographySpec,
} from './layout.js';
import { PT_TO_MM, createEmptySceneDocument, getOrCreateLayer, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';
import { sliceText, visibleTextLength } from './rich-text.js';

/** The graph's text sizes and font: one size for ticks, titles and labels; the title 1 pt larger. */
export function figureTypography(spec?: Partial<PlotSpec>, override?: Partial<TypographySpec>): TypographySpec {
  const pt = spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt;
  return {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: spec?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    tickLabelSizePt: spec?.tickLabelSizePt ?? pt,
    axisTitleSizePt: spec?.axisTitleSizePt ?? pt,
    legendSizePt: spec?.legend?.fontSizePt ?? pt,
    annotationSizePt: pt,
    titleSizePt: spec?.titleSizePt ?? pt + 1,
    ...override,
  };
}

/** An empty scene with a white background, sized from the graph. */
export function startFigureScene(spec: Partial<PlotSpec> | undefined, title: string, typo: TypographySpec): SceneDocument {
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? title },
  });
  getOrCreateLayer(doc, 'background').nodes.push({ kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor });
  return doc;
}

/** A muted one-line message in the middle of the figure (no data to draw). */
export function figureMessage(doc: SceneDocument, text: string, typo: TypographySpec): SceneDocument {
  getOrCreateLayer(doc, 'annotations').nodes.push({
    kind: 'text',
    x: doc.widthMm / 2,
    y: doc.heightMm / 2,
    text,
    fontFamily: typo.fontFamily,
    fontSizePt: typo.annotationSizePt,
    fill: typo.mutedColor,
    textAnchor: 'middle',
    dataAttr: { role: 'figure-message' },
  });
  return doc;
}

/** Space above the plot area: the title when shown, else a small margin. */
export function figureTopMargin(spec: Partial<PlotSpec> | undefined, widthMm: number, typo: TypographySpec): number {
  return spec?.showTitle && spec.title ? computeTitleLayout(spec.title, widthMm, typo).marginTopMm : 1.5;
}

/** The parts of a schema axis these graphs honour (title, range, grid, number format, display style). */
export function figureAxisSpec(axis: AxisSpec | undefined, fallbackLabel: string): SceneAxisSpec {
  return {
    label: axis?.title || fallbackLabel,
    min: axis?.min ?? undefined,
    max: axis?.max ?? undefined,
    showGrid: axis?.showGrid,
    showMinorGrid: axis?.showMinorGrid,
    showMinorTicks: axis?.showMinorTicks,
    tickFormat: axis?.tickFormat,
    tickStep: axis?.tickStep ?? undefined,
    style: axis?.style,
    scaleBar: axis?.scaleBar,
    offsetMm: axis?.offsetMm,
    trimToTicks: axis?.trimToTicks ?? ((axis?.offsetMm ?? 0) > 0 ? true : undefined),
    crossesAt: axis?.crossesAt ?? undefined,
    side: axis?.side,
    numbersSide: axis?.numbersSide,
    titlePlacement: axis?.titlePlacement,
  };
}

/** Left margin for a y axis with these tick labels and a title; bottom margin for an x axis with a title. */
export function axisMarginsMm(typo: TypographySpec, yTickLabels: readonly string[], yTitle: boolean, xTitle: boolean): { left: number; bottom: number } {
  const tickLen = 3 * PT_TO_MM;
  const textH = typo.tickLabelSizePt * PT_TO_MM;
  const widest = maxOfAll(0, yTickLabels.map((l) => estimateTextWidthMm(l, typo.tickLabelSizePt)));
  const left = tickLen + 1.1 + widest + (yTitle ? 3.0 + typo.axisTitleSizePt * PT_TO_MM * 0.7 + 0.6 : 1.0);
  const bottom = tickLen + textH * 1.15 + 0.5 + (xTitle ? 4.2 + textH * 0.3 + 0.6 : 0.8);
  return { left, bottom };
}

/** Free text notes the user placed on the graph (mm, or data units through `toMm`). */
export function renderFigureAnnotations(
  doc: SceneDocument,
  annotations: readonly PlotAnnotation[] | undefined,
  typo: TypographySpec,
  toMm?: { x: (v: number) => number; y: (v: number) => number },
): void {
  if (!annotations || annotations.length === 0) return;
  const layer = getOrCreateLayer(doc, 'annotations');
  for (const ann of annotations) {
    const x = ann.anchorSpace === 'data' && ann.xData !== undefined && toMm ? toMm.x(ann.xData) : ann.xMm;
    const y = ann.anchorSpace === 'data' && ann.yData !== undefined && toMm ? toMm.y(ann.yData) : ann.yMm;
    const pt = ann.fontSizePt ?? typo.annotationSizePt;
    const fill = ann.color ?? typo.inkColor;
    if ((ann.kind === 'callout' || ann.kind === 'arrow') && ann.targetXMm !== undefined && ann.targetYMm !== undefined) {
      layer.nodes.push({ kind: 'line', x1: x, y1: y, x2: ann.targetXMm, y2: ann.targetYMm, stroke: fill, strokeWidth: 0.22, dataAttr: { role: 'annotation-leader', annotationId: ann.id } });
    }
    const lines = ann.text.split('\n');
    const lineH = pt * PT_TO_MM * 1.3;
    if (ann.boxFill || ann.boxStroke) {
      const w = maxOfAll(8, lines.map((l) => estimateTextWidthMm(l, pt, ann.bold)));
      layer.nodes.push({
        kind: 'rect',
        x: x - 1.4,
        y: y - pt * PT_TO_MM - 0.8,
        width: w + 2.8,
        height: lines.length * lineH + 2,
        rx: 0.7,
        fill: ann.boxFill ?? '#FFFFFF',
        fillOpacity: 0.92,
        stroke: ann.boxStroke ?? typo.gridColor,
        strokeWidth: 0.2,
      });
    }
    lines.forEach((line, i) => {
      layer.nodes.push({
        kind: 'text',
        id: i === 0 ? `ann-${ann.id}` : undefined,
        x,
        y: y + i * lineH,
        text: line,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fontWeight: ann.bold ? 'bold' : 'normal',
        fill,
        textAnchor: 'start',
        dataAttr: { role: 'annotation', annotationId: ann.id },
      });
    });
  }
}

/** The text, shortened with "…" to fit `maxW` mm. */
export function fitTextMm(text: string, pt: number, maxW: number, bold = false): string {
  if (estimateTextWidthMm(text, pt, bold) <= maxW) return text;
  for (let len = visibleTextLength(text) - 1; len > 1; len--) {
    const t = `${sliceText(text, len).trimEnd()}…`;
    if (estimateTextWidthMm(t, pt, bold) <= maxW) return t;
  }
  return `${sliceText(text, 1)}…`;
}

/** Numbers as printed in figures: a true minus sign. */
export function fmtFigureNumber(v: number, decimals: number): string {
  const s = v.toFixed(Math.max(0, Math.min(10, decimals)));
  return (/^-0\.?0*$/.test(s) ? s.slice(1) : s).replace('-', '−');
}

// ---------------------------------------------------------------------------
// Label placement
// ---------------------------------------------------------------------------

export interface BoxMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabelRequest {
  /** The point labelled (mm) and its radius. */
  x: number;
  y: number;
  r: number;
  w: number;
  h: number;
}

export interface PlacedLabel extends BoxMm {
  /** Far enough from its point to need a leader line. */
  leader: boolean;
  /** Overlap that could not be avoided (mm²); 0 when the label sits clear. */
  overlap: number;
}

function overlapArea(a: BoxMm, b: BoxMm): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Place labels next to their points, in order: each takes the nearest spot (right, left, above,
 * below, the diagonals, then further out) that overlaps no label already placed, no point and
 * stays inside `bounds`. When there is none, the spot with the least overlap is used.
 * Deterministic: same input, same layout.
 */
export function placeLabelsMm(
  requests: readonly LabelRequest[],
  points: ReadonlyArray<{ x: number; y: number; r: number }>,
  bounds: BoxMm,
  fixed: readonly BoxMm[] = [],
): PlacedLabel[] {
  // Points in a grid of 3 mm cells for fast overlap checks.
  const cell = 3;
  const grid = new Map<string, number[]>();
  points.forEach((p, i) => {
    const x0 = Math.floor((p.x - p.r) / cell);
    const x1 = Math.floor((p.x + p.r) / cell);
    const y0 = Math.floor((p.y - p.r) / cell);
    const y1 = Math.floor((p.y + p.r) / cell);
    for (let gx = x0; gx <= x1; gx++) {
      for (let gy = y0; gy <= y1; gy++) {
        const k = `${gx},${gy}`;
        const list = grid.get(k);
        if (list) list.push(i);
        else grid.set(k, [i]);
      }
    }
  });
  const pointOverlap = (b: BoxMm, own: LabelRequest): number => {
    let sum = 0;
    const seen = new Set<number>();
    for (let gx = Math.floor(b.x / cell); gx <= Math.floor((b.x + b.w) / cell); gx++) {
      for (let gy = Math.floor(b.y / cell); gy <= Math.floor((b.y + b.h) / cell); gy++) {
        for (const i of grid.get(`${gx},${gy}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          const p = points[i]!;
          if (p.x === own.x && p.y === own.y) continue;
          sum += overlapArea(b, { x: p.x - p.r, y: p.y - p.r, w: 2 * p.r, h: 2 * p.r });
        }
      }
    }
    return sum;
  };
  const outside = (b: BoxMm) =>
    Math.max(0, bounds.x - b.x) * b.h +
    Math.max(0, b.x + b.w - (bounds.x + bounds.w)) * b.h +
    Math.max(0, bounds.y - b.y) * b.w +
    Math.max(0, b.y + b.h - (bounds.y + bounds.h)) * b.w;

  const placed: BoxMm[] = [...fixed];
  const out: PlacedLabel[] = [];
  const gaps = [0.35, 1.2, 2.4, 4, 6, 9];
  const D = Math.SQRT1_2;
  for (const q of requests) {
    let best: { box: BoxMm; score: number; gap: number } | null = null;
    search: for (const g of gaps) {
      const o = q.r + g;
      const cands: BoxMm[] = [
        { x: q.x + o, y: q.y - q.h / 2, w: q.w, h: q.h },
        { x: q.x - o - q.w, y: q.y - q.h / 2, w: q.w, h: q.h },
        { x: q.x + o * D, y: q.y - o * D - q.h, w: q.w, h: q.h },
        { x: q.x - o * D - q.w, y: q.y - o * D - q.h, w: q.w, h: q.h },
        { x: q.x + o * D, y: q.y + o * D, w: q.w, h: q.h },
        { x: q.x - o * D - q.w, y: q.y + o * D, w: q.w, h: q.h },
        { x: q.x - q.w / 2, y: q.y - o - q.h, w: q.w, h: q.h },
        { x: q.x - q.w / 2, y: q.y + o, w: q.w, h: q.h },
      ];
      for (const b of cands) {
        const labels = placed.reduce((s, p) => s + overlapArea(b, p), 0);
        const score = labels * 20 + pointOverlap(b, q) + outside(b) * 50 + g * 0.01;
        if (!best || score < best.score) best = { box: b, score, gap: g };
        if (score - g * 0.01 <= 1e-9) break search;
      }
    }
    const b = best!.box;
    placed.push(b);
    out.push({ ...b, leader: best!.gap > 1.0, overlap: Math.max(0, best!.score - best!.gap * 0.01) });
  }
  return out;
}

/** Nearest point of a box to (x, y). */
export function nearestOnBox(b: BoxMm, x: number, y: number): { x: number; y: number } {
  return { x: Math.min(b.x + b.w, Math.max(b.x, x)), y: Math.min(b.y + b.h, Math.max(b.y, y)) };
}
