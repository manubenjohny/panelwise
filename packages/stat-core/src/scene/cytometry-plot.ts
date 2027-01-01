/**
 * Flow cytometry graph (`PlotSpec.kind === 'cytometry'`): a density plot (2-D histogram of
 * events, colour = log count), a dot plot, or a histogram of one channel, with linear, log or
 * arcsinh axes and the person's gates drawn over it with the percentage of events inside.
 *
 * Density and dot plots of many events are one lossless picture (an indexed PNG at ~300 dpi)
 * inside the otherwise vector graph; axes, gates and labels stay vector. A few thousand
 * events or fewer are drawn as vector dots.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { CytometryAxisOptions, CytometryGate, CytometryPlotOptions, CytometrySet } from '../schema/cytometry-types.js';
import type { HeatmapColourMap } from '../schema/trace-types.js';
import type { PlotSpec } from '../schema/types.js';
import { cytometryChannelTitle, cytometryChannelValues, cytometryEventsLoaded } from '../cytometry/events.js';
import { cytometryGateApplies, cytometryGateStats, formatGatePercent, quadrantNames, type CytometryGateStat } from '../cytometry/gates.js';
import {
  cytometryAxisRange,
  cytometryAxisTransform,
  cytometryTicks,
  formatCytometryLinear,
  type CytometryAxisRange,
  type CytometryAxisTransform,
  type CytometryTick,
} from '../cytometry/scales.js';
import { bytesToBase64 } from '../traces/samples.js';
import { encodeIndexedPng, heatmapRgb } from './heatmap-colour.js';
import {
  DEFAULT_TYPOGRAPHY,
  computeTitleLayout,
  estimateTextWidthMm,
  measuringIn,
  registerPlotClip,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type TypographySpec,
} from './layout.js';
import { PT_TO_MM, createEmptySceneDocument, getOrCreateLayer, type SceneDocument, type SceneNode } from './types.js';
import { maxOfAll, minOfAll } from '../math/spread-safe.js';

export interface CytometryPlotRenderInput {
  set: CytometrySet;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

/** Pixels per mm of the embedded picture (300 dpi). */
const PX_PER_MM = 300 / 25.4;
/** Largest side of the embedded picture, in pixels. */
const MAX_PX = 1400;
/** Up to this many events, dot plots are vector circles. */
const VECTOR_DOT_LIMIT = 3000;

export interface CytometryAxisGeometry {
  axis: CytometryAxisOptions | undefined;
  tr: CytometryAxisTransform;
  range: CytometryAxisRange;
  ticks: CytometryTick[];
  title: string;
}

/** Where things are drawn: the plot box (mm) and each axis' scale, limits and ticks. */
export interface CytometryPlotGeometry {
  mode: NonNullable<CytometryPlotOptions['mode']>;
  box: PlotBoxMm;
  x: CytometryAxisGeometry;
  /** Absent for histograms. */
  y?: CytometryAxisGeometry;
  /** Histograms: bin counts (or % of max) and the y limit. */
  histogram?: { bins: number[]; yMax: number; ticks: CytometryTick[]; title: string };
  xs?: Float32Array;
  ys?: Float32Array;
  typo: TypographySpec;
}

function typographyOf(spec: Partial<PlotSpec> | undefined, extra?: Partial<TypographySpec>): TypographySpec {
  const pt = spec?.fontSizePt ?? 7;
  return {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: spec?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    tickLabelSizePt: spec?.tickLabelSizePt ?? pt,
    axisTitleSizePt: spec?.axisTitleSizePt ?? pt,
    annotationSizePt: pt,
    legendSizePt: pt,
    titleSizePt: spec?.titleSizePt ?? pt + 1,
    ...extra,
  };
}

function axisGeometry(set: CytometrySet, axis: CytometryAxisOptions | undefined, values: Float32Array | undefined, fallbackTitle: string): CytometryAxisGeometry {
  const tr = cytometryAxisTransform(axis);
  const range = cytometryAxisRange(values, axis, tr);
  const channel = set.channels.find((c) => c.name === axis?.channel);
  return {
    axis,
    tr,
    range,
    ticks: cytometryTicks(tr, range.lo, range.hi),
    title: axis?.title?.trim() || fallbackTitle || cytometryChannelTitle(channel, axis?.channel ?? ''),
  };
}

function histogramCounts(values: Float32Array, g: CytometryAxisGeometry, nb: number): number[] {
  const counts = new Array<number>(nb).fill(0);
  const { lo, hi } = g.range;
  const span = hi - lo;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (!Number.isFinite(v)) continue;
    const t = g.tr.fwd(v) - lo;
    if (t < 0 || t > span) continue;
    // Multiply before dividing, so a value on a bin edge lands in the bin to its right (as numpy).
    counts[Math.min(nb - 1, Math.floor((t * nb) / span))]! += 1;
  }
  return counts;
}

function niceLinearTicks(max: number, percent: boolean): CytometryTick[] {
  const raw = max / 4;
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => max / s <= 4.5) ?? mag * 10;
  const ticks: CytometryTick[] = [];
  for (let v = 0; v <= max + step * 1e-6; v += step) {
    const clean = Number(v.toPrecision(12));
    ticks.push({ value: clean, t: clean, label: percent ? String(clean) : formatCytometryLinear(clean, step), major: true });
  }
  return ticks;
}

/** Plot box, scales and ticks of a cytometry graph (shared by the drawing and the canvas). */
export function cytometryPlotGeometry(input: CytometryPlotRenderInput): CytometryPlotGeometry {
  const { set } = input;
  const spec = input.spec;
  const opts: CytometryPlotOptions = spec?.cytometry ?? {};
  const mode = opts.mode ?? 'density';
  const typo = typographyOf(spec, input.typography);
  const widthMm = spec?.widthMm ?? 55;
  const heightMm = spec?.heightMm ?? 50;
  const xs = cytometryChannelValues(set, opts.x?.channel);
  const ys = mode === 'histogram' ? undefined : cytometryChannelValues(set, opts.y?.channel);
  const x = axisGeometry(set, opts.x, xs, spec?.xAxis?.title?.trim() ?? '');
  const y = mode === 'histogram' ? undefined : axisGeometry(set, opts.y, ys, spec?.yAxis?.title?.trim() ?? '');

  let histogram: CytometryPlotGeometry['histogram'];
  if (mode === 'histogram') {
    const nb = Math.max(8, Math.min(1024, opts.bins ?? 128));
    let bins = xs ? histogramCounts(xs, x, nb) : new Array<number>(nb).fill(0);
    const peak = maxOfAll(0, bins);
    const percent = opts.histogramY === 'percent_max';
    if (percent && peak > 0) bins = bins.map((c) => (100 * c) / peak);
    const top = percent ? 100 : Math.max(1, peak);
    const ticks = niceLinearTicks(top, percent);
    const yMax = Math.max(top * 1.06, ticks[ticks.length - 1]?.value ?? top);
    histogram = { bins, yMax, ticks, title: spec?.yAxis?.title?.trim() || (percent ? '% of max' : 'Count') };
  }

  // Margins from the tick labels and titles.
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const tickLen = 1.0;
  const yTicks = histogram ? histogram.ticks : (y?.ticks ?? []);
  const yLabelW = maxOfAll(2, yTicks.filter((t) => t.major && t.label).map((t) => estimateTextWidthMm(t.label, pt)));
  const titleLayout = computeTitleLayout(spec?.showTitle ? spec.title : undefined, widthMm, typo);
  const marginTop = spec?.showTitle && spec.title ? titleLayout.marginTopMm : 1.8;
  const marginLeft = tickLen + 0.8 + yLabelW + 1.0 + textH * 1.15 + 0.4;
  const marginBottom = tickLen + 0.8 + textH * 1.1 + 1.0 + textH * 1.15 + 0.3;
  const marginRight = 2.4;
  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(8, widthMm - marginLeft - marginRight),
    height: Math.max(8, heightMm - marginTop - marginBottom),
  };
  return { mode, box, x, y, histogram, xs, ys, typo };
}

/** Display → mm along an axis. */
function toMm(g: CytometryAxisGeometry, t: number, start: number, length: number, flip: boolean): number {
  const f = (t - g.range.lo) / (g.range.hi - g.range.lo);
  return flip ? start + length - f * length : start + f * length;
}

/** Palette for the embedded picture: 0–254 along the colour map, 255 the background. */
function mapPalette(map: HeatmapColourMap, background: string): Uint8Array {
  const pal = new Uint8Array(256 * 3);
  for (let i = 0; i < 255; i++) pal.set(heatmapRgb(map, i / 254), i * 3);
  pal.set(hexRgb(background), 255 * 3);
  return pal;
}

function hexRgb(h: string): [number, number, number] {
  const s = h.replace('#', '').padEnd(6, '0');
  const v = [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  return v.map((c) => (Number.isFinite(c) ? c : 0)) as [number, number, number];
}

function pictureSize(box: PlotBoxMm): { w: number; h: number } {
  let w = Math.max(16, Math.round(box.width * PX_PER_MM));
  let h = Math.max(16, Math.round(box.height * PX_PER_MM));
  const k = Math.min(1, MAX_PX / Math.max(w, h));
  w = Math.max(16, Math.round(w * k));
  h = Math.max(16, Math.round(h * k));
  return { w, h };
}

function pngNode(id: string, box: PlotBoxMm, w: number, h: number, pixels: Uint8Array, palette: Uint8Array, role: string): SceneNode {
  const rows: Uint8Array[] = [];
  for (let r = 0; r < h; r++) rows.push(pixels.subarray(r * w, (r + 1) * w));
  const png = encodeIndexedPng(w, rows, rows.map(() => 1), palette);
  return {
    kind: 'image',
    id,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    href: `data:image/png;base64,${bytesToBase64(png)}`,
    mimeType: 'image/png',
    pixelWidth: w,
    pixelHeight: h,
    dataAttr: { role },
  };
}

/** Density: 2-D histogram in display units, colour = log(1 + count), empty bins left blank. */
function densityNode(g: CytometryPlotGeometry, opts: CytometryPlotOptions, id: string): SceneNode | null {
  const { xs, ys, x, y, box } = g;
  if (!xs || !ys || !y) return null;
  const nb = Math.max(8, Math.min(1024, opts.bins ?? 256));
  const counts = new Uint32Array(nb * nb);
  const sx = x.range.hi - x.range.lo;
  const sy = y.range.hi - y.range.lo;
  let peak = 0;
  for (let i = 0; i < xs.length; i++) {
    const xv = xs[i]!;
    const yv = ys[i]!;
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    // Off-scale events pile on the edges, as on the instrument.
    const tx = Math.min(1 - 1e-9, Math.max(0, (x.tr.fwd(xv) - x.range.lo) / sx));
    const ty = Math.min(1 - 1e-9, Math.max(0, (y.tr.fwd(yv) - y.range.lo) / sy));
    const k = Math.floor(ty * nb) * nb + Math.floor(tx * nb);
    const c = ++counts[k]!;
    if (c > peak) peak = c;
  }
  const { w, h } = pictureSize(box);
  const pixels = new Uint8Array(w * h).fill(255);
  const logPeak = Math.log1p(peak) || 1;
  const binIndex = new Uint8Array(nb * nb).fill(255);
  for (let k = 0; k < counts.length; k++) {
    const c = counts[k]!;
    if (c > 0) binIndex[k] = Math.round((Math.log1p(c) / logPeak) * 254);
  }
  const colBin = new Uint32Array(w);
  for (let px = 0; px < w; px++) colBin[px] = Math.min(nb - 1, Math.floor(((px + 0.5) / w) * nb));
  for (let py = 0; py < h; py++) {
    const rowBin = Math.min(nb - 1, Math.floor(((h - 1 - py + 0.5) / h) * nb));
    const base = rowBin * nb;
    const off = py * w;
    for (let px = 0; px < w; px++) pixels[off + px] = binIndex[base + colBin[px]!]!;
  }
  return pngNode(id, box, w, h, pixels, mapPalette(opts.colourMap ?? 'viridis', g.typo.backgroundColor), 'cytometry-density');
}

/** Dots: one small disc per event, as a picture (or vector circles for few events). */
function dotNodes(g: CytometryPlotGeometry, opts: CytometryPlotOptions, id: string): SceneNode[] {
  const { xs, ys, x, y, box } = g;
  if (!xs || !ys || !y) return [];
  const colour = opts.colour ?? '#1F1F24';
  const dMm = Math.max(0.05, (opts.dotSizePt ?? 1) * PT_TO_MM);
  const sx = x.range.hi - x.range.lo;
  const sy = y.range.hi - y.range.lo;
  let finite = 0;
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]!) && Number.isFinite(ys[i]!)) finite++;
  if (finite <= VECTOR_DOT_LIMIT) {
    const out: SceneNode[] = [];
    for (let i = 0; i < xs.length; i++) {
      const xv = xs[i]!;
      const yv = ys[i]!;
      if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
      const tx = Math.min(1, Math.max(0, (x.tr.fwd(xv) - x.range.lo) / sx));
      const ty = Math.min(1, Math.max(0, (y.tr.fwd(yv) - y.range.lo) / sy));
      out.push({ kind: 'circle', cx: box.x + tx * box.width, cy: box.y + box.height - ty * box.height, r: dMm / 2, fill: colour, dataAttr: { role: 'cytometry-dot' } });
    }
    return out;
  }
  const { w, h } = pictureSize(box);
  const pixels = new Uint8Array(w * h).fill(255);
  const rPx = Math.max(0.5, ((dMm / 2) * w) / box.width);
  const reach = Math.ceil(rPx);
  const stamp: Array<[number, number]> = [];
  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) if (dx * dx + dy * dy <= rPx * rPx + 0.25) stamp.push([dx, dy]);
  }
  if (stamp.length === 0) stamp.push([0, 0]);
  for (let i = 0; i < xs.length; i++) {
    const xv = xs[i]!;
    const yv = ys[i]!;
    if (!Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    const tx = Math.min(1, Math.max(0, (x.tr.fwd(xv) - x.range.lo) / sx));
    const ty = Math.min(1, Math.max(0, (y.tr.fwd(yv) - y.range.lo) / sy));
    const cx = Math.min(w - 1, Math.floor(tx * w));
    const cy = Math.min(h - 1, Math.floor((1 - ty) * h));
    for (const [dx, dy] of stamp) {
      const px = cx + dx;
      const py = cy + dy;
      if (px >= 0 && px < w && py >= 0 && py < h) pixels[py * w + px] = 0;
    }
  }
  const pal = new Uint8Array(256 * 3);
  pal.set(hexRgb(colour), 0);
  pal.set(hexRgb(g.typo.backgroundColor), 255 * 3);
  return [pngNode(id, box, w, h, pixels, pal, 'cytometry-dots')];
}

function histogramNode(g: CytometryPlotGeometry, opts: CytometryPlotOptions): SceneNode | null {
  const hist = g.histogram;
  if (!hist || !g.xs) return null;
  const { box } = g;
  const n = hist.bins.length;
  // The outline goes through each bin's own count (no smoothing), so it reads true on the y axis.
  const base = box.y + box.height;
  const pts: Array<[number, number]> = [[box.x, base]];
  hist.bins.forEach((v, i) => {
    pts.push([box.x + ((i + 0.5) / n) * box.width, base - (Math.min(v, hist.yMax) / hist.yMax) * box.height]);
  });
  pts.push([box.x + box.width, base]);
  const colour = opts.colour ?? '#8E8E96';
  return {
    kind: 'polygon',
    points: pts,
    fill: colour,
    fillOpacity: 0.55,
    stroke: g.typo.inkColor,
    strokeWidth: 0.5 * PT_TO_MM,
    strokeLinejoin: 'round',
    dataAttr: { role: 'cytometry-histogram' },
  };
}

function gateLabel(name: string, stat: CytometryGateStat | undefined, showPct: boolean): string {
  const pct = showPct && stat ? formatGatePercent(stat.percent) : '';
  return [name.trim(), pct].filter(Boolean).join(' ');
}

/** Gates: 0.75 pt outlines with "name percent" beside them. */
function renderGates(doc: SceneDocument, g: CytometryPlotGeometry, opts: CytometryPlotOptions, stats: CytometryGateStat[], clipId: string): void {
  const layer = getOrCreateLayer(doc, 'annotations');
  const { box, x, y, typo } = g;
  const lw = 0.75 * PT_TO_MM;
  const ink = typo.inkColor;
  const pt = typo.annotationSizePt;
  const textH = pt * PT_TO_MM;
  const showPct = opts.showGatePercent !== false;
  const X = (v: number) => toMm(x, x.tr.fwd(v), box.x, box.width, false);
  const Y = (v: number) => (y ? toMm(y, y.tr.fwd(v), box.y, box.height, true) : box.y);
  const clampX = (v: number) => Math.min(box.x + box.width, Math.max(box.x, v));
  const clampY = (v: number) => Math.min(box.y + box.height, Math.max(box.y, v));
  const text = (tx: number, ty: number, s: string, anchor: 'start' | 'middle' | 'end', gateId: string, baseline: 'auto' | 'hanging' = 'auto') => {
    if (!s) return;
    layer.nodes.push({
      kind: 'text',
      x: tx,
      y: ty,
      text: s,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: ink,
      textAnchor: anchor,
      dominantBaseline: baseline,
      dataAttr: { role: 'cytometry-gate-label', gate: gateId },
    });
  };
  let intervalRow = 0;
  const drawInterval = (gt: CytometryGate, a: number, b: number) => {
    const xa = clampX(X(a));
    const xb = clampX(X(b));
    const yLine = box.y + textH * 1.6 + 1.2 + intervalRow * (textH * 1.5 + 1.6);
    intervalRow++;
    const tick = 1.1;
    const attr = { role: 'cytometry-gate', gate: gt.id, kind: gt.kind };
    layer.nodes.push({ kind: 'line', x1: xa, y1: yLine, x2: xb, y2: yLine, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt', dataAttr: attr });
    layer.nodes.push({ kind: 'line', x1: xa, y1: yLine - tick / 2, x2: xa, y2: yLine + tick / 2, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt' });
    layer.nodes.push({ kind: 'line', x1: xb, y1: yLine - tick / 2, x2: xb, y2: yLine + tick / 2, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt' });
    if (gt.showLabel !== false) text((xa + xb) / 2, yLine - tick / 2 - 0.5, gateLabel(gt.name, stats.find((s) => s.gateId === gt.id), showPct), 'middle', gt.id);
  };
  for (const gate of opts.gates ?? []) {
    if (!cytometryGateApplies(gate, g.mode)) continue;
    const own = stats.filter((s) => s.gateId === gate.id);
    const label = gate.showLabel !== false;
    const p = gate.points;
    const attr = { role: 'cytometry-gate', gate: gate.id, kind: gate.kind };
    if (gate.kind === 'rectangle' && p.length >= 2 && (y || g.mode === 'histogram')) {
      if (g.mode === 'histogram') {
        drawInterval(gate, Math.min(p[0]![0], p[1]![0]), Math.max(p[0]![0], p[1]![0]));
        continue;
      }
      const x0 = X(Math.min(p[0]![0], p[1]![0]));
      const x1 = X(Math.max(p[0]![0], p[1]![0]));
      const y0 = Y(Math.max(p[0]![1], p[1]![1]));
      const y1 = Y(Math.min(p[0]![1], p[1]![1]));
      layer.nodes.push({ kind: 'rect', x: x0, y: y0, width: Math.max(0, x1 - x0), height: Math.max(0, y1 - y0), fill: 'none', stroke: ink, strokeWidth: lw, clipId, dataAttr: attr });
      if (label) {
        const above = clampY(y0) - 0.6;
        const fitsAbove = above - textH >= box.y;
        text(Math.max(box.x + 0.4, clampX(x0)), fitsAbove ? above : clampY(y0) + 0.6, gateLabel(gate.name, own[0], showPct), 'start', gate.id, fitsAbove ? 'auto' : 'hanging');
      }
    } else if (gate.kind === 'polygon' && p.length >= 3 && y) {
      const pts = p.map(([px, py]) => [X(px), Y(py)] as [number, number]);
      layer.nodes.push({ kind: 'polygon', points: pts, fill: 'none', stroke: ink, strokeWidth: lw, strokeLinejoin: 'round', clipId, dataAttr: attr });
      if (label) {
        const top = minOfAll(pts.map((q) => q[1]));
        const xsMm = pts.map((q) => q[0]);
        const cx = (minOfAll(xsMm) + maxOfAll(xsMm)) / 2;
        const fitsAbove = clampY(top) - 0.6 - textH >= box.y;
        text(clampX(cx), fitsAbove ? clampY(top) - 0.6 : clampY(top) + 0.6, gateLabel(gate.name, own[0], showPct), 'middle', gate.id, fitsAbove ? 'auto' : 'hanging');
      }
    } else if (gate.kind === 'quadrant' && p.length >= 1 && y) {
      const qx = clampX(X(p[0]![0]));
      const qy = clampY(Y(p[0]![1]));
      layer.nodes.push({ kind: 'line', x1: qx, y1: box.y, x2: qx, y2: box.y + box.height, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt', dataAttr: attr });
      layer.nodes.push({ kind: 'line', x1: box.x, y1: qy, x2: box.x + box.width, y2: qy, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt', dataAttr: attr });
      if (label) {
        const names = quadrantNames(gate);
        const custom = (i: number) => Boolean(gate.quadrantNames?.[i]?.trim());
        const lab = (i: number) => [custom(i) ? names[i]! : '', showPct ? formatGatePercent(own[i]?.percent ?? Number.NaN) : ''].filter(Boolean).join(' ');
        const pad = 0.7;
        text(box.x + pad, box.y + pad, lab(0), 'start', gate.id, 'hanging');
        text(box.x + box.width - pad, box.y + pad, lab(1), 'end', gate.id, 'hanging');
        text(box.x + box.width - pad, box.y + box.height - pad, lab(2), 'end', gate.id);
        text(box.x + pad, box.y + box.height - pad, lab(3), 'start', gate.id);
      }
    } else if (gate.kind === 'interval' && p.length >= 1) {
      drawInterval(gate, Math.min(p[0]![0], p[0]![1]), Math.max(p[0]![0], p[0]![1]));
    }
  }
}

function renderAxes(doc: SceneDocument, g: CytometryPlotGeometry): void {
  const layer = getOrCreateLayer(doc, 'axes');
  const { box, typo, x } = g;
  const lw = typo.axisLineWidthMm;
  const ink = typo.inkColor;
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const major = 1.0;
  const minor = 0.55;
  layer.nodes.push({ kind: 'rect', x: box.x, y: box.y, width: box.width, height: box.height, fill: 'none', stroke: ink, strokeWidth: lw, strokeLinejoin: 'miter', dataAttr: { role: 'cytometry-frame' } });

  // x ticks and labels (labels that would overlap the previous one are left out).
  let lastRight = -Infinity;
  for (const t of x.ticks) {
    const xm = toMm(x, t.t, box.x, box.width, false);
    if (xm < box.x - 1e-6 || xm > box.x + box.width + 1e-6) continue;
    const len = t.major ? major : minor;
    layer.nodes.push({ kind: 'line', x1: xm, y1: box.y + box.height, x2: xm, y2: box.y + box.height + len, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt' });
    if (t.major && t.label) {
      const w = estimateTextWidthMm(t.label, pt);
      if (xm - w / 2 < lastRight + 0.8) continue;
      lastRight = xm + w / 2;
      layer.nodes.push({ kind: 'text', x: xm, y: box.y + box.height + major + 0.7, text: t.label, fontFamily: typo.fontFamily, fontSizePt: pt, fill: ink, textAnchor: 'middle', dominantBaseline: 'hanging', dataAttr: { role: 'cytometry-x-tick' } });
    }
  }
  layer.nodes.push({
    kind: 'text',
    x: box.x + box.width / 2,
    y: box.y + box.height + major + 0.7 + textH * 1.1 + 1.0 + textH * 0.8,
    text: x.title,
    fontFamily: typo.fontFamily,
    fontSizePt: typo.axisTitleSizePt,
    fill: ink,
    textAnchor: 'middle',
    dataAttr: { role: 'cytometry-x-title' },
  });

  // y ticks and labels
  const yTicks = g.histogram ? g.histogram.ticks : (g.y?.ticks ?? []);
  const yPos = (t: CytometryTick) =>
    g.histogram ? box.y + box.height - (t.t / g.histogram.yMax) * box.height : toMm(g.y!, t.t, box.y, box.height, true);
  let lastTop = Infinity;
  let labelW = 0;
  for (const t of yTicks) {
    const ym = yPos(t);
    if (ym < box.y - 1e-6 || ym > box.y + box.height + 1e-6) continue;
    const len = t.major ? major : minor;
    layer.nodes.push({ kind: 'line', x1: box.x - len, y1: ym, x2: box.x, y2: ym, stroke: ink, strokeWidth: lw, strokeLinecap: 'butt' });
    if (t.major && t.label) {
      if (ym + textH / 2 > lastTop - 0.3) continue;
      lastTop = ym - textH / 2;
      labelW = Math.max(labelW, estimateTextWidthMm(t.label, pt));
      layer.nodes.push({ kind: 'text', x: box.x - major - 0.7, y: ym, text: t.label, fontFamily: typo.fontFamily, fontSizePt: pt, fill: ink, textAnchor: 'end', dominantBaseline: 'central', dataAttr: { role: 'cytometry-y-tick' } });
    }
  }
  const yTitle = g.histogram ? g.histogram.title : (g.y?.title ?? '');
  layer.nodes.push({
    kind: 'text',
    x: Math.max(textH * 0.6, box.x - major - 0.7 - labelW - 1.0 - textH * 0.5),
    y: box.y + box.height / 2,
    text: yTitle,
    fontFamily: typo.fontFamily,
    fontSizePt: typo.axisTitleSizePt,
    fill: ink,
    textAnchor: 'middle',
    dominantBaseline: 'central',
    rotateDeg: -90,
    dataAttr: { role: 'cytometry-y-title' },
  });
}

export function buildCytometryPlotScene(input: CytometryPlotRenderInput): SceneDocument {
  // its text is measured in its own font
  return measuringIn(input.spec?.fontFamily, () => buildCytometryPlotSceneIn(input));
}

function buildCytometryPlotSceneIn(input: CytometryPlotRenderInput): SceneDocument {
  const { set } = input;
  const spec = input.spec;
  const opts: CytometryPlotOptions = spec?.cytometry ?? {};
  const g = cytometryPlotGeometry(input);
  const widthMm = spec?.widthMm ?? 55;
  const heightMm = spec?.heightMm ?? 50;
  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: g.typo.backgroundColor,
    defaultFontFamily: g.typo.fontFamily,
    metadata: { title: spec?.title ?? spec?.name ?? set.name, plotBoxMm: { ...g.box } },
  });
  getOrCreateLayer(doc, 'background').nodes.push({ kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: g.typo.backgroundColor });
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, g.typo);
  const idBase = `cytometry-${spec?.id ?? set.id}`;
  const clipId = registerPlotClip(doc, `${idBase}-clip`, g.box);
  const data = getOrCreateLayer(doc, 'data-points');

  const notLoaded = !cytometryEventsLoaded(set);
  const missing = notLoaded || !g.xs || (g.mode !== 'histogram' && !g.ys);
  if (missing) {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'text',
      x: g.box.x + g.box.width / 2,
      y: g.box.y + g.box.height / 2,
      text: notLoaded ? 'Events not loaded' : 'Choose channels in the inspector',
      fontFamily: g.typo.fontFamily,
      fontSizePt: g.typo.annotationSizePt,
      fill: g.typo.mutedColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
    });
  } else if (g.mode === 'histogram') {
    const node = histogramNode(g, opts);
    if (node) data.nodes.push({ ...node, clipId } as SceneNode);
  } else if (g.mode === 'dot') {
    for (const node of dotNodes(g, opts, `${idBase}-dots`)) data.nodes.push(node.kind === 'circle' ? { ...node, clipId } : node);
  } else {
    const node = densityNode(g, opts, `${idBase}-density`);
    if (node) data.nodes.push(node);
  }

  renderAxes(doc, g);
  if (!missing) renderGates(doc, g, opts, cytometryGateStats(set, opts), clipId);
  return doc;
}
