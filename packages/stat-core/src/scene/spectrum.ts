/**
 * Mass spectrum (`PlotSpec.kind === 'spectrum'`) of an XY table: x = m/z, y = intensity. One
 * stick per m/z from the baseline (or a continuous profile), intensity as % of the tallest peak
 * shown (or as measured), the tallest peaks labelled with their m/z, leaving out labels that would
 * collide with another label or run into a taller peak. Extra labels can be asked for by m/z.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { isCellExcluded } from '../schema/index.js';
import type { DataTable, PlotSpec, SpectrumPlotOptions, XYTable } from '../schema/types.js';
import {
  axisMarginsMm,
  figureAxisSpec,
  figureMessage,
  figureTopMargin,
  figureTypography,
  fmtFigureNumber,
  renderFigureAnnotations,
  startFigureScene,
  type BoxMm,
} from './figure-kit.js';
import {
  createAxisMapper,
  estimateTextWidthMm,
  registerPlotClip,
  renderAxesToScene,
  renderPlotTitleToScene,
  type TypographySpec,
} from './layout.js';
import { renderSimpleReferenceLines } from './plot-overlays.js';
import { PT_TO_MM, getOrCreateLayer, type PathCommand, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface SpectrumPoint {
  /** Row of the table (0-based). */
  row: number;
  mz: number;
  intensity: number;
  /** % of the tallest point shown. */
  relative: number;
}

export interface SpectrumData {
  seriesId: string;
  seriesName: string;
  /** Points inside the m/z range, by m/z. */
  points: SpectrumPoint[];
  /** Tallest intensity shown (100%). */
  basePeak: number;
  xMin: number;
  xMax: number;
  relative: boolean;
}

function meanOf(vals: readonly number[]): number {
  const f = vals.filter(Number.isFinite);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : NaN;
}

/** The points of a spectrum (null when the table is not XY or has no data). */
export function spectrumData(table: DataTable, spec?: Partial<PlotSpec>): SpectrumData | null {
  if (table.kind !== 'xy' || table.series.length === 0) return null;
  const t: XYTable = table;
  const opts: SpectrumPlotOptions = spec?.spectrum ?? {};
  const series = t.series.find((s) => s.id === opts.seriesId) ?? t.series[0]!;
  const reps = t.subcolumnFormat === 'replicates';
  const all: SpectrumPoint[] = [];
  t.xValues.forEach((xv, i) => {
    if (typeof xv !== 'number' || !Number.isFinite(xv)) return;
    const vals = (reps ? series.subcolumns : series.subcolumns.slice(0, 1)).map((sc, k) =>
      typeof sc[i] === 'number' && !isCellExcluded(t, { columnId: series.id, subcolumnIndex: k, rowIndex: i }) ? (sc[i] as number) : NaN,
    );
    const y = meanOf(vals);
    if (Number.isFinite(y)) all.push({ row: i, mz: xv, intensity: y, relative: NaN });
  });
  all.sort((a, b) => a.mz - b.mz || a.row - b.row);
  if (all.length === 0) return null;
  const xMin = spec?.xAxis?.min ?? all[0]!.mz;
  const xMax = spec?.xAxis?.max ?? all[all.length - 1]!.mz;
  const points = all.filter((p) => p.mz >= Math.min(xMin, xMax) && p.mz <= Math.max(xMin, xMax));
  const basePeak = maxOfAll(0, points.map((p) => p.intensity));
  for (const p of points) p.relative = basePeak > 0 ? (p.intensity / basePeak) * 100 : 0;
  return { seriesId: series.id, seriesName: series.name, points, basePeak, xMin: Math.min(xMin, xMax), xMax: Math.max(xMin, xMax), relative: opts.intensity !== 'raw' };
}

/**
 * Candidate peaks, tallest first (ties: lower m/z first). Sticks (centroided data): every stick
 * above zero, since each row is one ion. A profile: the local maxima only.
 */
export function spectrumPeaks(points: readonly SpectrumPoint[], profile = false): number[] {
  const out: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const y = points[i]!.intensity;
    if (!(y > 0)) continue;
    if (!profile) {
      out.push(i);
      continue;
    }
    const prev = i > 0 ? points[i - 1]!.intensity : -Infinity;
    const next = i < points.length - 1 ? points[i + 1]!.intensity : -Infinity;
    if (y >= prev && y > next) out.push(i);
    else if (y > prev && y === next) out.push(i);
  }
  return out.sort((a, b) => points[b]!.intensity - points[a]!.intensity || points[a]!.mz - points[b]!.mz);
}

export interface SpectrumRenderInput {
  table: DataTable;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

export function buildSpectrumScene(input: SpectrumRenderInput): SceneDocument {
  const spec = input.spec;
  const opts: SpectrumPlotOptions = spec?.spectrum ?? {};
  const typo = figureTypography(spec, input.typography);
  const doc = startFigureScene(spec, input.table.name, typo);
  if (input.table.kind !== 'xy') return figureMessage(doc, 'A spectrum needs an XY table (x = m/z, y = intensity)', typo);
  const data = spectrumData(input.table, spec);
  if (!data || data.points.length === 0) return figureMessage(doc, 'No m/z values with an intensity to draw', typo);
  const table = input.table;

  const W = doc.widthMm;
  const H = doc.heightMm;
  const pt = typo.annotationSizePt;
  const textH = pt * PT_TO_MM;
  const value = (p: SpectrumPoint) => (data.relative ? p.relative : p.intensity);
  const titled = (t?: string, u?: string) => (t ? (u ? `${t} (${u})` : t) : '');
  const xLabel = titled(table.xTitle, table.xUnits) || 'm/z';
  const yLabel = data.relative ? 'Relative intensity (%)' : titled(table.yTitle, table.yUnits) || 'Intensity';
  const xSpec = figureAxisSpec(spec?.xAxis, xLabel);
  const ySpec = figureAxisSpec(spec?.yAxis, yLabel);
  const yMax = data.relative ? 100 : data.points.reduce((m, p) => Math.max(m, p.intensity), 0) || 1;
  const ySceneSpec = { ...ySpec, min: ySpec.min ?? 0, ...(data.relative && ySpec.max === undefined ? { max: 100 } : {}) };
  const yProbe = createAxisMapper(0, yMax, 100, 0, ySceneSpec, 5);
  const top = figureTopMargin(spec, W, typo) + textH + 1.4;
  const margins = axisMarginsMm(typo, yProbe.ticks.filter((t) => t.major).map((t) => t.label), Boolean(ySpec.label), Boolean(xSpec.label));
  const box = { x: margins.left, y: top, width: Math.max(12, W - margins.left - 3), height: Math.max(10, H - top - margins.bottom) };
  const span = data.xMax - data.xMin || Math.abs(data.xMax) || 1;
  const userX = spec?.xAxis?.min !== undefined && spec?.xAxis?.min !== null && spec?.xAxis?.max !== undefined && spec?.xAxis?.max !== null;
  const xAxis = createAxisMapper(data.xMin - (userX ? 0 : span * 0.02), data.xMax + (userX ? 0 : span * 0.02), box.x, box.x + box.width, xSpec, 6);
  const yAxis = createAxisMapper(0, yMax, box.y + box.height, box.y, ySceneSpec, 5);
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: 'linear' },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: 'linear' },
  };
  renderAxesToScene(doc, box, xAxis, yAxis, xSpec, ySceneSpec, typo);
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);
  const clipId = registerPlotClip(doc, `spectrum-${spec?.id ?? table.id}`, box);

  const colour = opts.color ?? typo.inkColor;
  const lineW = (opts.lineWidthPt ?? 0.75) * PT_TO_MM;
  const base = yAxis.toMm(Math.max(0, yAxis.domainMin));
  const xs = data.points.map((p) => xAxis.toMm(p.mz));
  const ys = data.points.map((p) => yAxis.toMm(value(p)));
  const layer = getOrCreateLayer(doc, 'data-points');
  if (opts.style === 'profile') {
    layer.nodes.push({
      kind: 'polyline',
      points: data.points.map((_, i) => [xs[i]!, ys[i]!] as [number, number]),
      fill: 'none',
      stroke: colour,
      strokeWidth: lineW,
      strokeLinejoin: 'round',
      clipId,
      dataAttr: { role: 'spectrum-profile', points: String(data.points.length) },
    });
  } else {
    // One path for every stick keeps large spectra light.
    const cmds: PathCommand[] = [];
    data.points.forEach((_, i) => {
      cmds.push({ op: 'M', x: xs[i]!, y: base }, { op: 'L', x: xs[i]!, y: ys[i]! });
    });
    layer.nodes.push({
      kind: 'path',
      commands: cmds,
      fill: 'none',
      stroke: colour,
      strokeWidth: lineW,
      strokeLinecap: 'butt',
      clipId,
      dataAttr: { role: 'spectrum-sticks', sticks: String(data.points.length) },
    });
  }

  // Peak labels: asked-for m/z first, then the tallest peaks, never two labels within the gap
  // and never over a taller peak.
  const decimals = opts.decimals ?? 2;
  const gap = opts.labelGapMm ?? 1;
  const placed: BoxMm[] = [];
  const labelled = new Set<number>();
  const ann = getOrCreateLayer(doc, 'annotations');
  const firstAtOrAfter = (x: number) => {
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const firstAfter = (x: number) => {
    let lo = 0;
    let hi = xs.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (xs[mid]! <= x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  // Topmost stick end (smallest y) over an index range, in O(log n): with hundreds of thousands
  // of sticks, scanning every stick under every candidate label took tens of seconds.
  const size = xs.length;
  const tree = new Float64Array(2 * size).fill(Infinity);
  for (let k = 0; k < size; k++) {
    const y = ys[k]!;
    if (!Number.isNaN(y)) tree[size + k] = y;
  }
  for (let k = size - 1; k >= 1; k--) tree[k] = Math.min(tree[2 * k]!, tree[2 * k + 1]!);
  const topmostY = (from: number, to: number) => {
    let m = Infinity;
    for (let l = from + size, r = to + size; l < r; l >>= 1, r >>= 1) {
      if (l & 1) m = Math.min(m, tree[l++]!);
      if (r & 1) m = Math.min(m, tree[--r]!);
    }
    return m;
  };
  const boxFor = (i: number, raise = 0): BoxMm => {
    const text = fmtFigureNumber(data.points[i]!.mz, decimals);
    const w = estimateTextWidthMm(text, pt);
    return { x: xs[i]! - w / 2, y: ys[i]! - 0.6 - textH - raise, w, h: textH };
  };
  const clear = (b: BoxMm, own: number) => {
    if (b.x < 0.3 || b.x + b.w > W - 0.3 || b.y < 0.2) return false;
    for (const p of placed) {
      if (b.x < p.x + p.w + gap && b.x + b.w + gap > p.x && b.y < p.y + p.h && b.y + b.h > p.y) return false;
    }
    // Sticks under the label (its own excepted) must end below it.
    const from = firstAtOrAfter(b.x - lineW);
    const to = firstAfter(b.x + b.w + lineW);
    const bottom = b.y + b.h;
    if (own >= from && own < to) return !(topmostY(from, own) < bottom) && !(topmostY(own + 1, to) < bottom);
    return !(topmostY(from, to) < bottom);
  };
  const put = (i: number, b: BoxMm, manual: boolean) => {
    placed.push(b);
    labelled.add(i);
    ann.nodes.push({
      kind: 'text',
      x: b.x + b.w / 2,
      y: b.y + b.h * 0.8,
      text: fmtFigureNumber(data.points[i]!.mz, decimals),
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dataAttr: { role: 'spectrum-label', row: String(data.points[i]!.row), mz: String(data.points[i]!.mz), ...(manual ? { manual: 'true' } : {}) },
    });
  };
  const inside = (i: number) => xs[i]! >= box.x - 0.01 && xs[i]! <= box.x + box.width + 0.01 && ys[i]! >= box.y - 0.01;
  for (const target of opts.labelMz ?? []) {
    if (!Number.isFinite(target) || data.points.length === 0) continue;
    let best = 0;
    data.points.forEach((p, i) => {
      if (Math.abs(p.mz - target) < Math.abs(data.points[best]!.mz - target)) best = i;
    });
    if (labelled.has(best) || !inside(best)) continue;
    // Asked-for labels are always drawn: raised step by step until clear of other labels.
    let b = boxFor(best);
    for (let step = 1; step <= 4 && !clear(b, best); step++) b = boxFor(best, step * (textH + 0.4));
    put(best, b, true);
  }
  const want = Math.max(0, Math.floor(opts.labelTop ?? 5));
  let auto = 0;
  for (const i of spectrumPeaks(data.points, opts.style === 'profile')) {
    if (auto >= want) break;
    // Noise (under 1% of the tallest peak) is never labelled on its own.
    if (data.basePeak > 0 && data.points[i]!.intensity < data.basePeak * 0.01) break;
    if (labelled.has(i) || !inside(i)) continue;
    const b = boxFor(i);
    if (!clear(b, i)) continue;
    put(i, b, false);
    auto++;
  }

  const axes = { xToMm: xAxis.toMm, yToMm: yAxis.toMm };
  renderSimpleReferenceLines(doc, spec?.referenceLines, box, axes, typo);
  renderFigureAnnotations(doc, spec?.annotations, typo, { x: xAxis.toMm, y: yAxis.toMm });
  return doc;
}
