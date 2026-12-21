/**
 * Annotations attached to an image panel: lane labels, size markers, arrows, text, boxes and lines.
 *
 * Positions are fractions of the full, uncropped picture (`u` across, `v` down), so they stay
 * on the same bands when the panel is moved, resized or cropped. Lane labels, size markers and
 * side labels get room kept for them inside the panel, so they never spill onto a neighbour.
 *
 * One geometry (`layoutImagePanel`) serves drawing, export and the on-screen drag handles.
 */
import type {
  ImageAnnotation,
  ImageArrowAnnotation,
  ImageBoxAnnotation,
  ImageLaneLabels,
  ImageLaneRow,
  ImageLineAnnotation,
  ImagePanelContent,
  ImageSizeMarkers,
  ImageTextAnnotation,
} from '../schema/types.js';
import { estimateTextWidthMm, type TypographySpec } from './layout.js';
import { fitPicture, type PictureRect } from './picture-fit.js';
import { PT_TO_MM, type SceneNode } from './types.js';
import { maxOfAll, minOfAll } from '../math/spread-safe.js';

/** Between the picture and the nearest row of lane labels. */
const LANE_GAP_MM = 0.8;
const ROW_GAP_MM = 0.4;
/** Between a merged label and the line under it. */
const MERGE_GAP_MM = 0.5;
const TICK_MM = 1.2;
const TICK_LABEL_GAP_MM = 0.5;
const SIDE_GAP_MM = 1;
const ARROW_STROKE_MM = 0.25;

export interface ImagePanelLayout {
  /** Rectangle the picture is drawn into (mm, panel-local). */
  dest: PictureRect;
  /** Part of the picture shown, in pixels. */
  source: PictureRect;
  /** Room kept around the picture for labels (mm). */
  margins: { top: number; right: number; bottom: number; left: number };
  imageW: number;
  imageH: number;
}

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------

export function imageUvToMm(l: ImagePanelLayout, u: number, v: number): { x: number; y: number } {
  return {
    x: l.dest.x + ((u * l.imageW - l.source.x) * l.dest.w) / l.source.w,
    y: l.dest.y + ((v * l.imageH - l.source.y) * l.dest.h) / l.source.h,
  };
}

export function imageMmToUv(l: ImagePanelLayout, x: number, y: number): { u: number; v: number } {
  return {
    u: (l.source.x + ((x - l.dest.x) * l.source.w) / l.dest.w) / l.imageW,
    v: (l.source.y + ((y - l.dest.y) * l.source.h) / l.dest.h) / l.imageH,
  };
}

/** Visible range of the picture, in u and v. */
export function imageVisibleUv(l: ImagePanelLayout): { u0: number; u1: number; v0: number; v1: number } {
  return {
    u0: l.source.x / l.imageW,
    u1: (l.source.x + l.source.w) / l.imageW,
    v0: l.source.y / l.imageH,
    v1: (l.source.y + l.source.h) / l.imageH,
  };
}

const TOL_MM = 0.05;
const insideX = (l: ImagePanelLayout, x: number) => x >= l.dest.x - TOL_MM && x <= l.dest.x + l.dest.w + TOL_MM;
const insideY = (l: ImagePanelLayout, y: number) => y >= l.dest.y - TOL_MM && y <= l.dest.y + l.dest.h + TOL_MM;

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

const fontPt = (a: { fontSizePt?: number }, typo: TypographySpec) => a.fontSizePt ?? typo.tickLabelSizePt;
const capMm = (pt: number) => pt * PT_TO_MM;

/** A lone "-" is drawn as a typographic minus, so +/− rows line up. */
export function laneLabelText(s: string | undefined): string {
  const t = (s ?? '').trim();
  return t === '-' ? '\u2212' : t;
}

/** Lane centres (u), first to last. */
export function laneCentersU(a: Pick<ImageLaneLabels, 'laneCount' | 'firstU' | 'lastU'>): number[] {
  const n = Math.max(1, Math.round(a.laneCount));
  if (n === 1) return [a.firstU];
  const step = (a.lastU - a.firstU) / (n - 1);
  return Array.from({ length: n }, (_, i) => a.firstU + i * step);
}

interface LaneGroup {
  text: string;
  i0: number;
  i1: number;
}

function laneGroups(row: ImageLaneRow, n: number): LaneGroup[] {
  const texts = Array.from({ length: n }, (_, i) => laneLabelText(row.labels[i]));
  const out: LaneGroup[] = [];
  for (let i = 0; i < n; i++) {
    const t = texts[i];
    if (!t) continue;
    const last = out[out.length - 1];
    if (row.merge && last && last.text === t && last.i1 === i - 1) last.i1 = i;
    else out.push({ text: t, i0: i, i1: i });
  }
  return out;
}

function laneRowHeightMm(row: ImageLaneRow, pt: number): number {
  const textH = capMm(pt);
  const a = (Math.abs(row.angleDeg ?? 0) * Math.PI) / 180;
  let h: number;
  if (a < 1e-6) {
    h = textH * 1.15;
  } else {
    const maxW = maxOfAll(0, row.labels.map((s) => estimateTextWidthMm(laneLabelText(s), pt)));
    h = maxW * Math.sin(a) + textH * Math.cos(a) + 0.2;
  }
  if (row.merge) h += MERGE_GAP_MM + 0.3;
  return h;
}

function laneBlockHeightMm(a: ImageLaneLabels, typo: TypographySpec): number {
  if (a.rows.length === 0) return 0;
  const pt = fontPt(a, typo);
  return LANE_GAP_MM + a.rows.reduce((s, r) => s + laneRowHeightMm(r, pt), 0) + ROW_GAP_MM * (a.rows.length - 1);
}

function laneTitleWidthMm(a: ImageLaneLabels, typo: TypographySpec): number {
  const pt = fontPt(a, typo);
  const w = maxOfAll(0, a.rows.map((r) => (r.title?.trim() ? estimateTextWidthMm(r.title.trim(), pt) : 0)));
  return w > 0 ? w + SIDE_GAP_MM : 0;
}

function markerColumnWidthMm(a: ImageSizeMarkers, typo: TypographySpec): number {
  const pt = fontPt(a, typo);
  const w = maxOfAll(0, a.marks.map((m) => estimateTextWidthMm(m.label, pt)), a.unit?.trim() ? estimateTextWidthMm(a.unit.trim(), pt) : 0);
  return TICK_MM + TICK_LABEL_GAP_MM + w;
}

function textWidthMm(a: ImageTextAnnotation, typo: TypographySpec): number {
  return estimateTextWidthMm(a.text, fontPt(a, typo), a.bold === true);
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

/** Room the annotations need around the picture (mm). */
export function imageAnnotationMargins(
  annotations: readonly ImageAnnotation[],
  typo: TypographySpec,
): ImagePanelLayout['margins'] {
  const m = { top: 0, right: 0, bottom: 0, left: 0 };
  // Lane row names sit in their own column, left of any size-marker column.
  const markerLeft = leftMarkerColumnMm(annotations, typo);
  let unitTop = 0;
  for (const a of annotations) {
    if (a.kind === 'lanes') {
      const h = laneBlockHeightMm(a, typo);
      if ((a.position ?? 'top') === 'top') m.top += h;
      else m.bottom += h;
      const tw = laneTitleWidthMm(a, typo);
      if (tw > 0) m.left = Math.max(m.left, markerLeft + tw);
    } else if (a.kind === 'markers') {
      // The unit heading goes one line above the top mark; keep that line inside the panel.
      if (a.unit?.trim()) unitTop = Math.max(unitTop, capMm(fontPt(a, typo)) * 1.6);
      const w = markerColumnWidthMm(a, typo);
      if (a.side === 'left') m.left = Math.max(m.left, w);
      else m.right = Math.max(m.right, w);
    } else if (a.kind === 'text' && a.outside) {
      const w = SIDE_GAP_MM + textWidthMm(a, typo);
      if (a.outside === 'left') m.left = Math.max(m.left, w);
      else m.right = Math.max(m.right, w);
    }
  }
  m.top = Math.max(m.top, unitTop);
  return m;
}

/** Width of the size-marker column on the left of the picture (0 when there is none). */
function leftMarkerColumnMm(annotations: readonly ImageAnnotation[], typo: TypographySpec): number {
  let w = 0;
  for (const a of annotations) if (a.kind === 'markers' && a.side === 'left') w = Math.max(w, markerColumnWidthMm(a, typo));
  return w;
}

/** Where the picture goes in a `widthMm × heightMm` panel, after keeping room for its labels. */
export function layoutImagePanel(
  content: Pick<ImagePanelContent, 'fit' | 'crop' | 'annotations'>,
  imageW: number,
  imageH: number,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec,
): ImagePanelLayout | null {
  const m = imageAnnotationMargins(content.annotations ?? [], typo);
  // The picture keeps at least half of the panel each way.
  const sx = m.left + m.right > widthMm * 0.5 ? (widthMm * 0.5) / (m.left + m.right) : 1;
  const sy = m.top + m.bottom > heightMm * 0.5 ? (heightMm * 0.5) / (m.top + m.bottom) : 1;
  const margins = { top: m.top * sy, bottom: m.bottom * sy, left: m.left * sx, right: m.right * sx };
  const inner: PictureRect = {
    x: margins.left,
    y: margins.top,
    w: widthMm - margins.left - margins.right,
    h: heightMm - margins.top - margins.bottom,
  };
  // Pictures keep their proportions: an old 'stretch' is drawn as 'contain'.
  const fit = content.fit === 'cover' ? 'cover' : 'contain';
  const fitted = fitPicture(imageW, imageH, inner, fit, content.crop);
  if (!fitted) return null;
  return { dest: fitted.dest, source: fitted.source, margins, imageW, imageH };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function drawLanes(
  id: string,
  a: ImageLaneLabels,
  l: ImagePanelLayout,
  typo: TypographySpec,
  offset: { top: number; bottom: number },
  titleX: number,
  out: SceneNode[],
): void {
  const pt = fontPt(a, typo);
  const textH = capMm(pt);
  const color = a.color ?? typo.inkColor;
  const n = Math.max(1, Math.round(a.laneCount));
  const xs = laneCentersU(a).map((u) => imageUvToMm(l, u, 0).x);
  const spacing = n > 1 ? Math.abs(xs[1] - xs[0]) : 4;
  const top = (a.position ?? 'top') === 'top';
  const heights = a.rows.map((r) => laneRowHeightMm(r, pt));
  const text = (
    x: number,
    y: number,
    s: string,
    anchor: 'start' | 'middle' | 'end',
    rotateDeg?: number,
    role = 'image-lane-label',
  ): SceneNode => ({
    kind: 'text',
    x,
    y,
    text: s,
    fontFamily: typo.fontFamily,
    fontSizePt: pt,
    fill: color,
    textAnchor: anchor,
    ...(rotateDeg ? { rotateDeg } : {}),
    dataAttr: { role, annotation: id },
  });

  const drawRow = (row: ImageLaneRow, y0: number, y1: number) => {
    const angle = row.angleDeg ?? 0;
    // Baseline of upright text, and the anchor of angled text, next to the picture side.
    let baseline = top ? y1 - textH * 0.22 : y0 + textH * 0.85;
    let lineY: number | null = null;
    if (row.merge) {
      lineY = top ? y1 - 0.25 : y0 + 0.25;
      baseline = top ? lineY - MERGE_GAP_MM : lineY + MERGE_GAP_MM + textH * 0.8;
    }
    for (const g of laneGroups(row, n)) {
      const xa = xs[g.i0];
      const xb = xs[g.i1];
      if (!insideX(l, xa) || !insideX(l, xb)) continue;
      const xc = (xa + xb) / 2;
      if (lineY !== null && g.i1 > g.i0) {
        out.push({
          kind: 'line',
          x1: xa - spacing * 0.4,
          y1: lineY,
          x2: xb + spacing * 0.4,
          y2: lineY,
          stroke: color,
          strokeWidth: typo.axisLineWidthMm,
          dataAttr: { role: 'image-lane-group-line', annotation: id },
        });
      }
      if (Math.abs(angle) < 1e-6) out.push(text(xc, baseline, g.text, 'middle'));
      else if (top) out.push(text(xc, (lineY ?? y1) - 0.2, g.text, 'start', -angle));
      else out.push(text(xc, (lineY ?? y0) + 0.2 + textH * 0.7, g.text, 'end', -angle));
    }
    const title = row.title?.trim();
    if (title) {
      const y = Math.abs(angle) < 1e-6 ? baseline : top ? y1 - textH * 0.22 : y0 + textH * 0.85;
      out.push(text(titleX, y, title, 'end', undefined, 'image-lane-row-title'));
    }
  };

  if (top) {
    let bottom = l.dest.y - LANE_GAP_MM - offset.top;
    for (let r = a.rows.length - 1; r >= 0; r--) {
      drawRow(a.rows[r], bottom - heights[r], bottom);
      bottom -= heights[r] + ROW_GAP_MM;
    }
    offset.top += laneBlockHeightMm(a, typo);
  } else {
    let y = l.dest.y + l.dest.h + LANE_GAP_MM + offset.bottom;
    for (let r = 0; r < a.rows.length; r++) {
      drawRow(a.rows[r], y, y + heights[r]);
      y += heights[r] + ROW_GAP_MM;
    }
    offset.bottom += laneBlockHeightMm(a, typo);
  }
}

function drawMarkers(id: string, a: ImageSizeMarkers, l: ImagePanelLayout, typo: TypographySpec, out: SceneNode[]): void {
  const pt = fontPt(a, typo);
  const color = a.color ?? typo.inkColor;
  const left = a.side === 'left';
  const edge = left ? l.dest.x : l.dest.x + l.dest.w;
  const dir = left ? -1 : 1;
  const labelX = edge + dir * (TICK_MM + TICK_LABEL_GAP_MM);
  const anchor = left ? 'end' : 'start';
  const ys: number[] = [];
  a.marks.forEach((m, i) => {
    const y = imageUvToMm(l, 0, m.v).y;
    if (!insideY(l, y)) return;
    ys.push(y);
    out.push({
      kind: 'line',
      x1: edge,
      y1: y,
      x2: edge + dir * TICK_MM,
      y2: y,
      stroke: color,
      strokeWidth: typo.axisLineWidthMm,
      dataAttr: { role: 'image-size-mark', annotation: id, mark: String(i) },
    });
    if (m.label.trim()) {
      out.push({
        kind: 'text',
        x: labelX,
        y,
        text: m.label.trim(),
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: color,
        textAnchor: anchor,
        dominantBaseline: 'middle',
        dataAttr: { role: 'image-size-mark-label', annotation: id, mark: String(i) },
      });
    }
  });
  const unit = a.unit?.trim();
  if (unit) {
    const lineH = capMm(pt) * 1.25;
    const y = Math.max(capMm(pt) * 0.6, ys.length ? minOfAll(ys) - lineH : l.dest.y + capMm(pt) * 0.6);
    out.push({
      kind: 'text',
      x: labelX,
      y,
      text: unit,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: color,
      textAnchor: anchor,
      dominantBaseline: 'middle',
      dataAttr: { role: 'image-size-mark-unit', annotation: id },
    });
  }
}

/** Arrowhead and shaft geometry (mm, panel-local). */
export function imageArrowGeometry(
  a: ImageArrowAnnotation,
  l: ImagePanelLayout,
): { tip: { x: number; y: number }; tail: { x: number; y: number }; head: Array<[number, number]>; shaftEnd: { x: number; y: number }; dir: { x: number; y: number } } {
  const tip = imageUvToMm(l, a.u, a.v);
  const th = (a.angleDeg * Math.PI) / 180;
  const d = { x: Math.cos(th), y: Math.sin(th) };
  const nrm = { x: -d.y, y: d.x };
  const hl = a.headOnly ? 1.8 : 1.1;
  const hw = a.headOnly ? 1 : 0.6;
  const base = { x: tip.x - d.x * hl, y: tip.y - d.y * hl };
  const head: Array<[number, number]> = [
    [tip.x, tip.y],
    [base.x + nrm.x * hw, base.y + nrm.y * hw],
    [base.x - nrm.x * hw, base.y - nrm.y * hw],
  ];
  const len = a.headOnly ? hl : Math.max(hl, a.lengthMm ?? 3);
  const tail = { x: tip.x - d.x * len, y: tip.y - d.y * len };
  const shaftEnd = { x: tip.x - d.x * hl * 0.7, y: tip.y - d.y * hl * 0.7 };
  return { tip, tail, head, shaftEnd, dir: d };
}

function drawArrow(id: string, a: ImageArrowAnnotation, l: ImagePanelLayout, typo: TypographySpec, out: SceneNode[]): void {
  const g = imageArrowGeometry(a, l);
  if (!insideX(l, g.tip.x) || !insideY(l, g.tip.y)) return;
  const color = a.color ?? typo.inkColor;
  if (!a.headOnly) {
    out.push({
      kind: 'line',
      x1: g.tail.x,
      y1: g.tail.y,
      x2: g.shaftEnd.x,
      y2: g.shaftEnd.y,
      stroke: color,
      strokeWidth: ARROW_STROKE_MM,
      dataAttr: { role: 'image-arrow', annotation: id },
    });
  }
  out.push({ kind: 'polygon', points: g.head, fill: color, dataAttr: { role: 'image-arrow-head', annotation: id } });
  const label = a.label?.trim();
  if (label) {
    const pt = fontPt(a, typo);
    const anchor = g.dir.x > 0.35 ? 'end' : g.dir.x < -0.35 ? 'start' : 'middle';
    out.push({
      kind: 'text',
      x: g.tail.x - g.dir.x * 0.6,
      y: g.tail.y - g.dir.y * (0.6 + capMm(pt) * 0.5),
      text: label,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: color,
      textAnchor: anchor,
      dominantBaseline: 'middle',
      dataAttr: { role: 'image-arrow-label', annotation: id },
    });
  }
}

/** Anchor of a text annotation (mm), or null when it is cropped away. */
function textAnchorPoint(a: ImageTextAnnotation, l: ImagePanelLayout): { x: number; y: number } | null {
  if (a.outside) {
    const y = imageUvToMm(l, 0, a.v).y;
    if (!insideY(l, y)) return null;
    return { x: a.outside === 'left' ? l.dest.x - SIDE_GAP_MM : l.dest.x + l.dest.w + SIDE_GAP_MM, y };
  }
  const p = imageUvToMm(l, a.u, a.v);
  return insideX(l, p.x) && insideY(l, p.y) ? p : null;
}

function textAnchorOf(a: ImageTextAnnotation): 'start' | 'middle' | 'end' {
  if (a.outside) return a.outside === 'left' ? 'end' : 'start';
  return a.align === 'left' ? 'start' : a.align === 'right' ? 'end' : 'middle';
}

function drawText(id: string, a: ImageTextAnnotation, l: ImagePanelLayout, typo: TypographySpec, out: SceneNode[]): void {
  const p = textAnchorPoint(a, l);
  const s = a.text.trim();
  if (!p || !s) return;
  out.push({
    kind: 'text',
    x: p.x,
    y: p.y,
    text: s,
    fontFamily: typo.fontFamily,
    fontSizePt: fontPt(a, typo),
    ...(a.bold ? { fontWeight: 'bold' as const } : {}),
    ...(a.italic ? { fontStyle: 'italic' as const } : {}),
    fill: a.color ?? typo.inkColor,
    textAnchor: textAnchorOf(a),
    dominantBaseline: 'middle',
    ...(!a.outside && a.angleDeg ? { rotateDeg: -a.angleDeg } : {}),
    dataAttr: { role: 'image-text', annotation: id },
  });
}

function boxRect(a: ImageBoxAnnotation, l: ImagePanelLayout): PictureRect | null {
  const p0 = imageUvToMm(l, a.u0, a.v0);
  const p1 = imageUvToMm(l, a.u1, a.v1);
  const x0 = Math.max(l.dest.x, Math.min(p0.x, p1.x));
  const x1 = Math.min(l.dest.x + l.dest.w, Math.max(p0.x, p1.x));
  const y0 = Math.max(l.dest.y, Math.min(p0.y, p1.y));
  const y1 = Math.min(l.dest.y + l.dest.h, Math.max(p0.y, p1.y));
  return x1 - x0 > 0.2 && y1 - y0 > 0.2 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

function drawBox(id: string, a: ImageBoxAnnotation, l: ImagePanelLayout, typo: TypographySpec, out: SceneNode[]): void {
  const r = boxRect(a, l);
  if (!r) return;
  out.push({
    kind: 'rect',
    x: r.x,
    y: r.y,
    width: r.w,
    height: r.h,
    fill: 'none',
    stroke: a.color ?? typo.inkColor,
    strokeWidth: (a.strokeWidthPt ?? 0.75) * PT_TO_MM,
    ...(a.dashed ? { strokeDasharray: [1.2, 0.8] } : {}),
    dataAttr: { role: 'image-box', annotation: id },
  });
}

/** The part of a line on the visible picture (Liang–Barsky clip), or null when none is. */
export function imageLineSegment(
  a: Pick<ImageLineAnnotation, 'u0' | 'v0' | 'u1' | 'v1'>,
  l: ImagePanelLayout,
): { x0: number; y0: number; x1: number; y1: number } | null {
  const p0 = imageUvToMm(l, a.u0, a.v0);
  const p1 = imageUvToMm(l, a.u1, a.v1);
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dx, p0.x - l.dest.x],
    [dx, l.dest.x + l.dest.w - p0.x],
    [-dy, p0.y - l.dest.y],
    [dy, l.dest.y + l.dest.h - p0.y],
  ];
  for (const [p, q] of edges) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  const seg = { x0: p0.x + dx * t0, y0: p0.y + dy * t0, x1: p0.x + dx * t1, y1: p0.y + dy * t1 };
  return Math.hypot(seg.x1 - seg.x0, seg.y1 - seg.y0) > 0.1 ? seg : null;
}

function drawLine(id: string, a: ImageLineAnnotation, l: ImagePanelLayout, typo: TypographySpec, out: SceneNode[]): void {
  const s = imageLineSegment(a, l);
  if (!s) return;
  out.push({
    kind: 'line',
    x1: s.x0,
    y1: s.y0,
    x2: s.x1,
    y2: s.y1,
    stroke: a.color ?? typo.inkColor,
    strokeWidth: (a.strokeWidthPt ?? 0.75) * PT_TO_MM,
    ...(a.dashed ? { strokeDasharray: [1.2, 0.8] } : {}),
    dataAttr: { role: 'image-line', annotation: id },
  });
}

/** Scene nodes for every annotation of an image panel (panel-local mm). */
export function drawImageAnnotations(
  panelId: string,
  content: Pick<ImagePanelContent, 'annotations'>,
  l: ImagePanelLayout,
  typo: TypographySpec,
): SceneNode[] {
  const out: SceneNode[] = [];
  const offset = { top: 0, bottom: 0 };
  const markerLeft = leftMarkerColumnMm(content.annotations ?? [], typo);
  const titleX = l.dest.x - (markerLeft > 0 ? markerLeft + SIDE_GAP_MM : SIDE_GAP_MM);
  for (const a of content.annotations ?? []) {
    const id = `${panelId}-${a.id}`;
    if (a.kind === 'lanes') drawLanes(id, a, l, typo, offset, titleX, out);
    else if (a.kind === 'markers') drawMarkers(id, a, l, typo, out);
    else if (a.kind === 'arrow') drawArrow(id, a, l, typo, out);
    else if (a.kind === 'text') drawText(id, a, l, typo, out);
    else if (a.kind === 'box') drawBox(id, a, l, typo, out);
    else drawLine(id, a, l, typo, out);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Handles and dragging (used by the figure editor)
// ---------------------------------------------------------------------------

/**
 * What a handle drags: `move` moves the whole annotation, `move-v` only up and down, `corner`
 * resizes a box, `lane-first` / `lane-last` slide a lane end, `mark-<i>` slides one tick.
 */
export interface ImageAnnotationHandle {
  annotationId: string;
  part: string;
  /** Hit rectangle (mm, panel-local). */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Boxes: grab the outline only, so the picture under it stays clickable. */
  outlineOnly?: boolean;
  /** Lines: grab along this segment (mm, panel-local) rather than the rectangle. */
  segment?: { x0: number; y0: number; x1: number; y1: number };
}

export function imageAnnotationHandles(
  content: Pick<ImagePanelContent, 'annotations'>,
  l: ImagePanelLayout,
  typo: TypographySpec,
): ImageAnnotationHandle[] {
  const out: ImageAnnotationHandle[] = [];
  const sq = (annotationId: string, part: string, x: number, y: number, size = 2.4): ImageAnnotationHandle => ({
    annotationId,
    part,
    x: x - size / 2,
    y: y - size / 2,
    w: size,
    h: size,
  });
  for (const a of content.annotations ?? []) {
    if (a.kind === 'lanes') {
      const top = (a.position ?? 'top') === 'top';
      // On the picture's edge, so the knobs do not hide the labels.
      const y = top ? l.dest.y : l.dest.y + l.dest.h;
      const us = laneCentersU(a);
      const first = imageUvToMm(l, us[0], 0).x;
      const last = imageUvToMm(l, us[us.length - 1], 0).x;
      if (insideX(l, first)) out.push(sq(a.id, 'lane-first', first, y, 1.8));
      if (us.length > 1 && insideX(l, last)) out.push(sq(a.id, 'lane-last', last, y, 1.8));
    } else if (a.kind === 'markers') {
      const w = markerColumnWidthMm(a, typo);
      const h = capMm(fontPt(a, typo)) * 1.4;
      const left = a.side === 'left';
      a.marks.forEach((m, i) => {
        const y = imageUvToMm(l, 0, m.v).y;
        if (!insideY(l, y)) return;
        out.push({ annotationId: a.id, part: `mark-${i}`, x: left ? l.dest.x - w : l.dest.x + l.dest.w, y: y - h / 2, w, h });
      });
    } else if (a.kind === 'arrow') {
      const g = imageArrowGeometry(a, l);
      if (insideX(l, g.tip.x) && insideY(l, g.tip.y)) {
        const x0 = Math.min(g.tip.x, g.tail.x) - 0.8;
        const y0 = Math.min(g.tip.y, g.tail.y) - 0.8;
        out.push({ annotationId: a.id, part: 'move', x: x0, y: y0, w: Math.abs(g.tip.x - g.tail.x) + 1.6, h: Math.abs(g.tip.y - g.tail.y) + 1.6 });
        // Swing the tail to change where the arrow comes from and how long it is.
        if (!a.headOnly) out.push(sq(a.id, 'tail', g.tail.x, g.tail.y, 1.6));
      }
    } else if (a.kind === 'text') {
      const p = textAnchorPoint(a, l);
      if (!p) continue;
      const w = Math.max(1.5, textWidthMm(a, typo));
      const h = capMm(fontPt(a, typo)) * 1.3;
      const anchor = textAnchorOf(a);
      const x0 = anchor === 'start' ? p.x : anchor === 'end' ? p.x - w : p.x - w / 2;
      if (!a.outside && a.angleDeg) {
        const s = Math.max(w, h);
        out.push(sq(a.id, 'move', p.x, p.y, s));
      } else {
        out.push({ annotationId: a.id, part: a.outside ? 'move-v' : 'move', x: x0 - 0.3, y: p.y - h / 2, w: w + 0.6, h });
      }
    } else if (a.kind === 'box') {
      const r = boxRect(a, l);
      if (!r) continue;
      out.push({ annotationId: a.id, part: 'move', x: r.x, y: r.y, w: r.w, h: r.h, outlineOnly: true });
      out.push(sq(a.id, 'corner', r.x + r.w, r.y + r.h, 2.2));
    } else {
      const s = imageLineSegment(a, l);
      if (!s) continue;
      out.push({
        annotationId: a.id,
        part: 'move',
        x: Math.min(s.x0, s.x1),
        y: Math.min(s.y0, s.y1),
        w: Math.abs(s.x1 - s.x0),
        h: Math.abs(s.y1 - s.y0),
        segment: s,
      });
      const p0 = imageUvToMm(l, a.u0, a.v0);
      const p1 = imageUvToMm(l, a.u1, a.v1);
      if (insideX(l, p0.x) && insideY(l, p0.y)) out.push(sq(a.id, 'end0', p0.x, p0.y, 1.8));
      if (insideX(l, p1.x) && insideY(l, p1.y)) out.push(sq(a.id, 'end1', p1.x, p1.y, 1.8));
    }
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The annotation after dragging handle `part` by (dxMm, dyMm) from where it was (`orig`).
 * Everything stays on the visible part of the picture.
 */
export function dragImageAnnotation(
  orig: ImageAnnotation,
  part: string,
  l: ImagePanelLayout,
  dxMm: number,
  dyMm: number,
): ImageAnnotation {
  const vis = imageVisibleUv(l);
  const du = (dxMm * l.source.w) / l.dest.w / l.imageW;
  const dv = (dyMm * l.source.h) / l.dest.h / l.imageH;
  const cu = (u: number) => clamp(u, vis.u0, vis.u1);
  const cv = (v: number) => clamp(v, vis.v0, vis.v1);
  switch (orig.kind) {
    case 'lanes':
      if (part === 'lane-first') return { ...orig, firstU: cu(orig.firstU + du) };
      if (part === 'lane-last') return { ...orig, lastU: cu(orig.lastU + du) };
      return orig;
    case 'markers': {
      const m = /^mark-(\d+)$/.exec(part);
      if (!m) return orig;
      const i = Number(m[1]);
      return { ...orig, marks: orig.marks.map((mk, k) => (k === i ? { ...mk, v: cv(mk.v + dv) } : mk)) };
    }
    case 'arrow': {
      if (part === 'tail') {
        const g = imageArrowGeometry(orig, l);
        const vx = g.tip.x - (g.tail.x + dxMm);
        const vy = g.tip.y - (g.tail.y + dyMm);
        const len = Math.hypot(vx, vy);
        if (len < 0.5) return orig;
        let angle = (Math.atan2(vy, vx) * 180) / Math.PI;
        // Snap to 45° steps when close, so arrows come out straight.
        const snap = Math.round(angle / 45) * 45;
        if (Math.abs(angle - snap) < 4) angle = snap;
        angle = Math.round(((angle % 360) + 360) % 360 * 10) / 10;
        return { ...orig, angleDeg: angle, lengthMm: Math.round(Math.min(100, Math.max(1.2, len)) * 10) / 10 };
      }
      return { ...orig, u: cu(orig.u + du), v: cv(orig.v + dv) };
    }
    case 'text':
      if (orig.outside || part === 'move-v') return { ...orig, v: cv(orig.v + dv) };
      return { ...orig, u: cu(orig.u + du), v: cv(orig.v + dv) };
    case 'box': {
      if (part === 'corner') return { ...orig, u1: cu(orig.u1 + du), v1: cv(orig.v1 + dv) };
      // Move the whole box, keeping its size, without leaving the picture.
      const lo = { u: Math.min(orig.u0, orig.u1), v: Math.min(orig.v0, orig.v1) };
      const hi = { u: Math.max(orig.u0, orig.u1), v: Math.max(orig.v0, orig.v1) };
      const su = clamp(du, vis.u0 - lo.u, vis.u1 - hi.u);
      const sv = clamp(dv, vis.v0 - lo.v, vis.v1 - hi.v);
      return { ...orig, u0: orig.u0 + su, u1: orig.u1 + su, v0: orig.v0 + sv, v1: orig.v1 + sv };
    }
    case 'line': {
      if (part === 'end0') return { ...orig, u0: cu(orig.u0 + du), v0: cv(orig.v0 + dv) };
      if (part === 'end1') return { ...orig, u1: cu(orig.u1 + du), v1: cv(orig.v1 + dv) };
      const lo = { u: Math.min(orig.u0, orig.u1), v: Math.min(orig.v0, orig.v1) };
      const hi = { u: Math.max(orig.u0, orig.u1), v: Math.max(orig.v0, orig.v1) };
      const su = clamp(du, vis.u0 - lo.u, vis.u1 - hi.u);
      const sv = clamp(dv, vis.v0 - lo.v, vis.v1 - hi.v);
      return { ...orig, u0: orig.u0 + su, u1: orig.u1 + su, v0: orig.v0 + sv, v1: orig.v1 + sv };
    }
  }
}
