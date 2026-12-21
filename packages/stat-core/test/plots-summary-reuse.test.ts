/**
 * Per-group summaries are computed once per draw and handed to the drawing code (scene/plots.ts).
 * These tests pin down what that reuse must never change:
 *
 *  - every drawn summary (mean, median, SD, SEM, t-based 95% CI, range, IQR, box, whiskers, violin)
 *    equals an independent computation from the values that are NOT excluded;
 *  - an excluded value never enters a summary, whether or not excluded points are shown;
 *  - nothing is remembered between draws or between tables: editing data or exclusions in place
 *    redraws from the new numbers, and a long-used engine draws exactly what a fresh one draws;
 *  - the 95% CI's t quantile (cached by replicate count) is the right one for every count;
 *  - drawing never reorders or changes the table it is given;
 *  - each group's values are sorted once per draw.
 *
 * Summaries are read back from the scene in data units through the graph's own scale: the data
 * points of a group are drawn in table order at known values, which calibrates millimetres to data.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  buildColumnPlotScene,
  buildGroupedPlotScene,
  buildPlotScene,
  buildXyPlotScene,
  createDefaultPlotSpec,
  errorBarExtent,
  summaryErrorHalfWidth,
  tCdf,
  tQuantile,
  type CellExclusion,
  type ColumnRepresentation,
  type ColumnTable,
  type DataTable,
  type ErrorBarStyle,
  type GroupedTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

// ---------------------------------------------------------------------------
// Scene readers
// ---------------------------------------------------------------------------

type Line = Extract<SceneNode, { kind: 'line' }>;
type Circle = Extract<SceneNode, { kind: 'circle' }>;
type Rect = Extract<SceneNode, { kind: 'rect' }>;
type Polygon = Extract<SceneNode, { kind: 'polygon' }>;

function layerNodes(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}

function withRole(doc: SceneDocument, layerId: string, role: string, groupId?: string): SceneNode[] {
  return layerNodes(doc, layerId).filter(
    (n) => n.dataAttr?.role === role && (groupId === undefined || n.dataAttr?.groupId === groupId),
  );
}

function circles(nodes: SceneNode[]): Circle[] {
  for (const n of nodes) if (n.kind !== 'circle') throw new Error(`expected a circle marker, got ${n.kind}`);
  return nodes as Circle[];
}

/** mm → data, from markers drawn at known values (works for any monotone-linear axis). */
function scaleFromMarkers(markers: Circle[], values: readonly number[]): (yMm: number) => number {
  expect(markers).toHaveLength(values.length);
  let lo = 0;
  let hi = 0;
  values.forEach((v, i) => {
    if (v < values[lo]!) lo = i;
    if (v > values[hi]!) hi = i;
  });
  if (values[hi] === values[lo]) throw new Error('calibration group has no spread');
  const perMm = (values[hi]! - values[lo]!) / (markers[hi]!.cy - markers[lo]!.cy);
  const toData = (yMm: number) => values[lo]! + (yMm - markers[lo]!.cy) * perMm;
  // Every marker sits at its own value: points are drawn in table order, on one linear scale.
  values.forEach((v, i) => expect(toData(markers[i]!.cy)).toBeCloseTo(v, 9));
  return toData;
}

// ---------------------------------------------------------------------------
// Independent statistics (written out here; nothing shared with the engine)
// ---------------------------------------------------------------------------

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);
const meanOf = (xs: readonly number[]) => sum(xs) / xs.length;
const sdOf = (xs: readonly number[]) => {
  const m = meanOf(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
};
const ascending = (xs: readonly number[]) => [...xs].sort((a, b) => a - b);

/** Hyndman–Fan type 6 (Prism, numpy method="weibull"): rank p·(n + 1). */
function percentile6(xs: readonly number[], p: number): number {
  const s = ascending(xs);
  const n = s.length;
  const rank = p * (n + 1);
  if (rank <= 1) return s[0]!;
  if (rank >= n) return s[n - 1]!;
  const k = Math.floor(rank);
  return s[k - 1]! + (rank - k) * (s[k]! - s[k - 1]!);
}

/** Hyndman–Fan type 7 (R default), used only by the violin's bandwidth (R bw.nrd0). */
function percentile7(xs: readonly number[], p: number): number {
  const s = ascending(xs);
  const h = (s.length - 1) * p;
  const k = Math.floor(h);
  return k + 1 < s.length ? s[k]! + (h - k) * (s[k + 1]! - s[k]!) : s[k]!;
}

/** t_{0.975, df} to six decimals, from a printed t table (scipy.stats.t.ppf(0.975, df)). */
const T975: Record<number, number> = {
  1: 12.706205, 2: 4.302653, 3: 3.182446, 4: 2.776445, 5: 2.570582, 6: 2.446912, 7: 2.364624,
  8: 2.306004, 9: 2.262157, 10: 2.228139, 15: 2.13145, 29: 2.04523, 99: 1.984217,
};

interface Extent { center: number; low: number; high: number }

/** The bar a graph must draw for `values` under `mode` (null: no bar). Needs df in the T975 table for 95% CI. */
function expectedExtent(values: readonly number[], mode: ErrorBarStyle): Extent | null {
  const n = values.length;
  if (mode === 'none' || n < 2) return null;
  const m = meanOf(values);
  if (mode === 'iqr') return { center: percentile6(values, 0.5), low: percentile6(values, 0.25), high: percentile6(values, 0.75) };
  if (mode === 'range') return { center: m, low: Math.min(...values), high: Math.max(...values) };
  const sd = sdOf(values);
  let half = sd;
  if (mode === 'sem') half = sd / Math.sqrt(n);
  if (mode === 'ci95') {
    const t = T975[n - 1];
    if (t === undefined) throw new Error(`no reference t for df ${n - 1}`);
    half = (t * sd) / Math.sqrt(n);
  }
  return half > 0 ? { center: m, low: m - half, high: m + half } : null;
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const REPRESENTATIONS: ColumnRepresentation[] = [
  'points_mean_sd', 'points_mean_sem', 'points_median_iqr', 'bar_points_sd', 'bar_points_sem', 'bar_only',
  'box_points', 'violin_points', 'raincloud', 'superplot', 'before_after',
];
const ERROR_MODES: ErrorBarStyle[] = ['sd', 'sem', 'ci95', 'iqr', 'range', 'none'];

const A = [4.1, 7.3, 5.5, 9.2, 6.0, 3.8, 8.4]; // n = 7
const B = [2, 2, 5, 5, 5, 9]; // ties, n = 6
const C = [10.5, 12.25]; // n = 2

function exclusion(columnId: string, subcolumnIndex: number, rowIndex: number, active = true): CellExclusion {
  return {
    id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
    cellRef: { columnId, subcolumnIndex, rowIndex },
    active,
    source: 'manual',
    reason: 'test',
    timestamp: '2026-01-01T00:00:00.000Z',
  };
}

function columnTable(groups: Record<string, Array<number | null>>, exclusions: CellExclusion[] = []): ColumnTable {
  return {
    id: 't-col',
    name: 'Columns',
    kind: 'column',
    exclusions,
    columns: Object.entries(groups).map(([id, values]) => ({ id, name: id.toUpperCase(), values })),
  };
}

function columnSpec(table: ColumnTable, representation: ColumnRepresentation, errorBar: ErrorBarStyle, patch: Partial<PlotSpec> = {}): PlotSpec {
  return {
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: table.id, representation, errorBar }),
    // Circles for every group, so marker centres can be read directly.
    seriesStyles: table.columns.map((c) => ({ seriesId: c.id, symbol: 'circle' })) as PlotSpec['seriesStyles'],
    ...patch,
  };
}

/** The same table with every actively excluded cell emptied and no exclusions left. */
function withExcludedCellsEmptied<T extends ColumnTable | GroupedTable | XYTable>(table: T): T {
  const copy = structuredClone(table);
  for (const ex of table.exclusions) {
    if (!ex.active) continue;
    const { columnId, subcolumnIndex, rowIndex } = ex.cellRef;
    if (copy.kind === 'column') {
      const col = copy.columns.find((c) => c.id === columnId);
      if (col) col.values[rowIndex] = null;
    } else if (copy.kind === 'grouped') {
      const grp = copy.groups.find((g) => g.id === columnId);
      if (grp?.subcolumns[subcolumnIndex]) grp.subcolumns[subcolumnIndex]![rowIndex] = null;
    } else {
      const series = copy.series.find((s) => s.id === columnId);
      if (series?.subcolumns[subcolumnIndex]) series.subcolumns[subcolumnIndex]![rowIndex] = null;
    }
  }
  copy.exclusions = [];
  return copy;
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

/** Error-bar stem of one group, in data units. */
function stemOf(doc: SceneDocument, groupId: string, toData: (mm: number) => number): { low: number; high: number } | null {
  const stems = withRole(doc, 'error-bars', 'error-bar', groupId) as Line[];
  if (stems.length === 0) return null;
  expect(stems).toHaveLength(1);
  const a = toData(stems[0]!.y1);
  const b = toData(stems[0]!.y2);
  return { low: Math.min(a, b), high: Math.max(a, b) };
}

function centerOf(doc: SceneDocument, groupId: string, toData: (mm: number) => number): number | null {
  const lines = withRole(doc, 'error-bars', 'summary-center', groupId) as Line[];
  if (lines.length === 0) return null;
  expect(lines).toHaveLength(1);
  expect(lines[0]!.y1).toBe(lines[0]!.y2);
  return toData(lines[0]!.y1);
}

// ---------------------------------------------------------------------------
// 1. Drawn summaries equal an independent computation
// ---------------------------------------------------------------------------

describe('column graphs draw each group at its own independently computed summary', () => {
  const table = columnTable({ a: A, b: B, c: C });
  const groups: Record<string, number[]> = { a: A, b: B, c: C };

  // [style, chosen error bar, the bar that style then draws]
  const cases: Array<[ColumnRepresentation, ErrorBarStyle, ErrorBarStyle]> = [
    ['points_mean_sd', 'sd', 'sd'],
    ['points_mean_sem', 'sem', 'sem'],
    ['points_mean_sd', 'ci95', 'ci95'],
    ['points_mean_sd', 'range', 'range'],
    ['points_mean_sd', 'iqr', 'iqr'],
    ['points_mean_sem', 'ci95', 'ci95'],
    ['bar_points_sd', 'sd', 'sd'],
    ['bar_points_sem', 'sem', 'sem'],
    ['bar_points_sd', 'ci95', 'ci95'],
    ['bar_points_sem', 'range', 'range'],
    ['bar_points_sd', 'iqr', 'iqr'],
  ];

  it.each(cases)('%s with %s error bars', (representation, errorBar, drawn) => {
    const doc = buildColumnPlotScene({ table, spec: columnSpec(table, representation, errorBar) });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), A);
    for (const [id, values] of Object.entries(groups)) {
      const want = expectedExtent(values, drawn)!;
      const stem = stemOf(doc, id, toData);
      expect(stem, `${id}: an error bar is drawn`).not.toBeNull();
      expect(stem!.low).toBeCloseTo(want.low, 5);
      expect(stem!.high).toBeCloseTo(want.high, 5);
      // The centre mark (points styles) or the bar's top (bar styles) sits at the mean, or at the
      // median when the interquartile range is shown.
      if (representation.startsWith('bar')) {
        const bars = withRole(doc, 'confidence-bands', 'bar', id) as Rect[];
        expect(bars).toHaveLength(1);
        expect(toData(bars[0]!.y)).toBeCloseTo(want.center, 9);
        expect(toData(bars[0]!.y + bars[0]!.height)).toBeCloseTo(0, 9); // baseline 0
      } else {
        expect(centerOf(doc, id, toData)).toBeCloseTo(want.center, 9);
      }
      // SD, SEM, range and IQR involve no t table: they must agree to full precision.
      if (drawn !== 'ci95') {
        expect(stem!.low).toBeCloseTo(want.low, 9);
        expect(stem!.high).toBeCloseTo(want.high, 9);
      }
    }
  });

  it('"none" draws the centre mark and no error bar; one value draws no bar either', () => {
    const one = columnTable({ a: A, solo: [6.5] });
    for (const [representation, errorBar] of [['points_mean_sd', 'none'], ['points_mean_sd', 'sd'], ['points_mean_sd', 'ci95']] as const) {
      const doc = buildColumnPlotScene({ table: one, spec: columnSpec(one, representation, errorBar) });
      const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), A);
      expect(centerOf(doc, 'a', toData)).toBeCloseTo(meanOf(A), 9);
      expect(centerOf(doc, 'solo', toData)).toBeCloseTo(6.5, 9);
      expect(stemOf(doc, 'solo', toData)).toBeNull();
      expect(stemOf(doc, 'a', toData) === null).toBe(errorBar === 'none');
    }
  });

  it('median with interquartile range uses Prism quartiles: 1, 2, 3, 4, 100 → 1.5, 3, 52', () => {
    // numpy.percentile([1, 2, 3, 4, 100], [25, 50, 75], method='weibull') = [1.5, 3, 52]
    const values = [1, 2, 3, 4, 100];
    expect([percentile6(values, 0.25), percentile6(values, 0.5), percentile6(values, 0.75)]).toEqual([1.5, 3, 52]);
    const t = columnTable({ a: values });
    const doc = buildColumnPlotScene({ table: t, spec: columnSpec(t, 'points_median_iqr', 'sd') });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), values);
    expect(centerOf(doc, 'a', toData)).toBeCloseTo(3, 9);
    // This style's quartile bar carries no role: it is the one vertical line of the error layer.
    const vertical = (layerNodes(doc, 'error-bars').filter((n) => n.kind === 'line') as Line[]).filter((l) => l.x1 === l.x2);
    expect(vertical).toHaveLength(1);
    expect(ascending([toData(vertical[0]!.y1), toData(vertical[0]!.y2)])[0]).toBeCloseTo(1.5, 9);
    expect(ascending([toData(vertical[0]!.y1), toData(vertical[0]!.y2)])[1]).toBeCloseTo(52, 9);
  });

  it.each([
    // values, Q1, median, Q3, whisker low, whisker high (Tukey fences at 1.5 × IQR)
    [[1, 2, 3, 4, 100], 1.5, 3, 52, 1, 100],
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 60], 2.75, 5.5, 8.25, 1, 9],
    [[-40, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19], 11, 14, 17, 10, 19],
  ])('box and whiskers of %j', (values, q1, median, q3, whiskerLow, whiskerHigh) => {
    const t = columnTable({ a: values });
    const doc = buildColumnPlotScene({ table: t, spec: columnSpec(t, 'box_points', 'sd') });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), values);
    const errorNodes = layerNodes(doc, 'error-bars');
    const boxes = errorNodes.filter((n) => n.kind === 'rect') as Rect[];
    expect(boxes).toHaveLength(1);
    expect(toData(boxes[0]!.y)).toBeCloseTo(q3, 9);
    expect(toData(boxes[0]!.y + boxes[0]!.height)).toBeCloseTo(q1, 9);
    const lines = errorNodes.filter((n) => n.kind === 'line') as Line[];
    const whiskerEnds = lines.filter((l) => l.x1 === l.x2).flatMap((l) => [toData(l.y1), toData(l.y2)]);
    expect(Math.min(...whiskerEnds)).toBeCloseTo(whiskerLow, 9);
    expect(Math.max(...whiskerEnds)).toBeCloseTo(whiskerHigh, 9);
    const horizontal = lines.filter((l) => l.y1 === l.y2).sort((p, q) => Math.abs(q.x2 - q.x1) - Math.abs(p.x2 - p.x1));
    expect(toData(horizontal[0]!.y1)).toBeCloseTo(median, 9); // the widest horizontal line is the median
    // Independent quartiles agree with the hand-worked numbers above.
    expect([percentile6(values, 0.25), percentile6(values, 0.5), percentile6(values, 0.75)]).toEqual([q1, median, q3]);
  });
});

// ---------------------------------------------------------------------------
// 2. Violin: bandwidth from the type-7 IQR, density from the included values only
// ---------------------------------------------------------------------------

/** Gaussian KDE on 44 points from min − 1.4·bw to max + 1.4·bw, Silverman bandwidth as R bw.nrd0, peak scaled to 1. */
function referenceKde(values: readonly number[], nGrid = 44): { bw: number; y: number[]; density: number[] } {
  const n = values.length;
  const sd = sdOf(values);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const sigma = sd > 1e-12 ? sd : Math.max(1e-6, (hi - lo) * 0.25);
  const iqr7 = percentile7(values, 0.75) - percentile7(values, 0.25);
  const bw = Math.max(1e-6, 0.9 * Math.min(sigma, iqr7 > 1e-12 ? iqr7 / 1.34 : sigma) * Math.pow(n, -0.2));
  const y: number[] = [];
  const density: number[] = [];
  for (let i = 0; i < nGrid; i++) {
    const at = lo - 1.4 * bw + (i / (nGrid - 1)) * (hi - lo + 2.8 * bw);
    y.push(at);
    density.push(sum(values.map((v) => Math.exp(-((at - v) ** 2) / (2 * bw * bw)))));
  }
  const peak = Math.max(...density);
  return { bw, y, density: density.map((d) => d / peak) };
}

/** Right-hand outline of a violin polygon as (data y, density relative to the peak). */
function readViolin(doc: SceneDocument, groupId: string, toData: (mm: number) => number): { y: number[]; density: number[] } {
  const polys = withRole(doc, 'confidence-bands', 'violin', groupId) as Polygon[];
  expect(polys).toHaveLength(1);
  const pts = polys[0]!.points;
  expect(pts).toHaveLength(88); // 44 up the right side, 44 back down the left: nothing clipped
  const half = pts.length / 2;
  const centre = (pts[0]![0] + pts[pts.length - 1]![0]) / 2;
  const widths = pts.slice(0, half).map((p) => p[0] - centre);
  // The outline is symmetric about the group's centre.
  for (let i = 0; i < half; i++) expect(centre - pts[pts.length - 1 - i]![0]).toBeCloseTo(widths[i]!, 9);
  const peak = Math.max(...widths);
  return { y: pts.slice(0, half).map((p) => toData(p[1])), density: widths.map((w) => w / peak) };
}

describe('violin outline', () => {
  const skewed = [1, 2, 3, 4, 100];
  // A violin reaching past the axis is cut flat there; a fixed range with room keeps the whole outline.
  const ROOMY_AXIS = { min: -5, max: 45 };

  it('uses the type-7 IQR for its bandwidth (R bw.nrd0), not the Prism quartiles drawn elsewhere', () => {
    // Type-7 quartiles of 1, 2, 3, 4, 100 are 2 and 4 (IQR 2); Prism's are 1.5 and 52 (IQR 50.5).
    expect(percentile7(skewed, 0.25)).toBe(2);
    expect(percentile7(skewed, 0.75)).toBe(4);
    const ref = referenceKde(skewed);
    expect(ref.bw).toBeCloseTo(0.9 * (2 / 1.34) * Math.pow(5, -0.2), 12); // 0.9736
    expect(ref.bw).toBeCloseTo(0.9736, 4);

    const t = columnTable({ a: skewed });
    const doc = buildColumnPlotScene({ table: t, spec: columnSpec(t, 'violin_points', 'sd') });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), skewed);
    const drawn = readViolin(doc, 'a', toData);
    // With the Prism IQR the outline would start near 1 − 1.4 × 24.6 = −33 instead of −0.36.
    expect(drawn.y[0]).toBeCloseTo(1 - 1.4 * ref.bw, 9);
    expect(drawn.y[43]).toBeCloseTo(100 + 1.4 * ref.bw, 9);
    for (let i = 0; i < 44; i++) {
      expect(drawn.y[i]).toBeCloseTo(ref.y[i]!, 8);
      expect(drawn.density[i]).toBeCloseTo(ref.density[i]!, 9);
    }
    // The centre mark of a violin is the median.
    expect(centerOf(doc, 'a', toData)).toBeCloseTo(3, 9);
  });

  it('is estimated from the included values only (an excluded value changes neither bandwidth nor shape)', () => {
    const values = [3.1, 4.7, 5.2, 5.9, 6.4, 7.7, 8.0, 9.6];
    const withOutlier = [...values.slice(0, 3), 40, ...values.slice(3)]; // row 3 is excluded
    const t = columnTable({ a: withOutlier }, [exclusion('a', 0, 3)]);
    const ref = referenceKde(values);
    for (const showExcludedPoints of [true, false]) {
      const spec = columnSpec(t, 'violin_points', 'sd', { showExcludedPoints });
      spec.yAxis = { ...spec.yAxis, ...ROOMY_AXIS };
      const doc = buildColumnPlotScene({ table: t, spec });
      const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), values);
      const drawn = readViolin(doc, 'a', toData);
      for (let i = 0; i < 44; i++) {
        expect(drawn.y[i]).toBeCloseTo(ref.y[i]!, 8);
        expect(drawn.density[i]).toBeCloseTo(ref.density[i]!, 9);
      }
      expect(centerOf(doc, 'a', toData)).toBeCloseTo(percentile6(values, 0.5), 9);
      expect(withRole(doc, 'data-points', 'excluded-point', 'a')).toHaveLength(showExcludedPoints ? 1 : 0);
    }
  });

  it('raincloud: half violin from the same estimate, box from Prism quartiles', () => {
    const values = [3.1, 4.7, 5.2, 5.9, 6.4, 7.7, 8.0, 9.6];
    const t = columnTable({ a: values });
    const spec = columnSpec(t, 'raincloud', 'sd');
    spec.yAxis = { ...spec.yAxis, ...ROOMY_AXIS };
    const doc = buildColumnPlotScene({ table: t, spec });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), values);
    const polys = withRole(doc, 'confidence-bands', 'raincloud-kde', 'a') as Polygon[];
    expect(polys).toHaveLength(1);
    const pts = polys[0]!.points;
    expect(pts).toHaveLength(88);
    const ref = referenceKde(values);
    const flatX = pts[87]![0]; // the straight inner edge
    const widths = pts.slice(0, 44).map((p) => flatX - p[0]);
    const peak = Math.max(...widths);
    for (let i = 0; i < 44; i++) {
      expect(toData(pts[i]![1])).toBeCloseTo(ref.y[i]!, 8);
      expect(widths[i]! / peak).toBeCloseTo(ref.density[i]!, 9);
    }
    const boxes = layerNodes(doc, 'error-bars').filter((n) => n.kind === 'rect') as Rect[];
    expect(toData(boxes[0]!.y)).toBeCloseTo(percentile6(values, 0.75), 9);
    expect(toData(boxes[0]!.y + boxes[0]!.height)).toBeCloseTo(percentile6(values, 0.25), 9);
  });
});

// ---------------------------------------------------------------------------
// 3. Excluded values never enter a summary
// ---------------------------------------------------------------------------

describe('excluded values never enter a summary', () => {
  // Rows 7 and 8 of "a" and row 5 of "b" are excluded; the excluded numbers are far from the rest.
  const aAll = [...A, 55, 0.2];
  const bAll = [2, 2, 5, 5, 5, 90];
  const bKept = [2, 2, 5, 5, 5];
  const exclusions = [exclusion('a', 0, 7), exclusion('a', 0, 8), exclusion('b', 0, 5)];
  const table = columnTable({ a: aAll, b: bAll, c: C }, exclusions);

  it.each([
    ['points_mean_sd', 'sd'], ['points_mean_sem', 'sem'], ['points_mean_sd', 'ci95'],
    ['points_mean_sd', 'range'], ['points_mean_sd', 'iqr'], ['bar_points_sd', 'sd'],
  ] as Array<[ColumnRepresentation, ErrorBarStyle]>)('%s / %s: shown as crosses, absent from the mean and the bar', (representation, errorBar) => {
    const doc = buildColumnPlotScene({ table, spec: columnSpec(table, representation, errorBar, { showExcludedPoints: true }) });
    // Only the included values are drawn as data points, in table order.
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), A);
    scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'b')), bKept);
    expect(withRole(doc, 'data-points', 'excluded-point', 'a')).toHaveLength(2);
    expect(withRole(doc, 'data-points', 'excluded-point', 'b')).toHaveLength(1);
    expect(withRole(doc, 'data-points', 'excluded-point', 'c')).toHaveLength(0);
    for (const [id, kept, all] of [['a', A, aAll], ['b', bKept, bAll]] as const) {
      const want = expectedExtent(kept, errorBar)!;
      const wrong = expectedExtent(all, errorBar)!;
      const stem = stemOf(doc, id, toData)!;
      expect(stem.low).toBeCloseTo(want.low, 5);
      expect(stem.high).toBeCloseTo(want.high, 5);
      expect(Math.abs(stem.high - wrong.high)).toBeGreaterThan(0.1); // the excluded value would have moved it
      if (!representation.startsWith('bar')) expect(centerOf(doc, id, toData)).toBeCloseTo(want.center, 9);
    }
  });

  it('every style and error bar: with excluded points hidden the graph equals the one drawn after emptying those cells', () => {
    const emptied = withExcludedCellsEmptied(table);
    for (const representation of REPRESENTATIONS) {
      for (const errorBar of ERROR_MODES) {
        const patch = { showExcludedPoints: false };
        const a = buildPlotScene(columnSpec(table, representation, errorBar, patch), table);
        const b = buildPlotScene(columnSpec(emptied, representation, errorBar, patch), emptied);
        expect(a, `${representation} / ${errorBar}`).toEqual(b);
      }
    }
  });

  it('a group with every value excluded draws no summary at all, and leaves its neighbours alone', () => {
    const allOut = columnTable({ a: A, gone: [5, 6, 7, 8] }, [0, 1, 2, 3].map((r) => exclusion('gone', 0, r)));
    for (const representation of REPRESENTATIONS) {
      const doc = buildColumnPlotScene({ table: allOut, spec: columnSpec(allOut, representation, 'sd', { showExcludedPoints: true }) });
      expect(withRole(doc, 'data-points', 'data-point', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'error-bars', 'summary-center', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'error-bars', 'error-bar', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'confidence-bands', 'bar', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'confidence-bands', 'violin', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'confidence-bands', 'raincloud-kde', 'gone')).toHaveLength(0);
      expect(withRole(doc, 'data-points', 'excluded-point', 'gone')).toHaveLength(4);
    }
    const doc = buildColumnPlotScene({ table: allOut, spec: columnSpec(allOut, 'points_mean_sd', 'sd') });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), A);
    expect(centerOf(doc, 'a', toData)).toBeCloseTo(meanOf(A), 9);
    expect(stemOf(doc, 'a', toData)!.high).toBeCloseTo(meanOf(A) + sdOf(A), 9);
  });

  it('an exclusion switched off counts the value again (same graph as with no exclusion)', () => {
    const off = columnTable({ a: aAll, b: bAll, c: C }, exclusions.map((e) => ({ ...e, active: false })));
    const none = columnTable({ a: aAll, b: bAll, c: C });
    for (const representation of REPRESENTATIONS) {
      expect(buildPlotScene(columnSpec(off, representation, 'ci95'), off)).toEqual(buildPlotScene(columnSpec(none, representation, 'ci95'), none));
    }
    const doc = buildColumnPlotScene({ table: off, spec: columnSpec(off, 'points_mean_sd', 'sd') });
    const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), aAll);
    expect(centerOf(doc, 'a', toData)).toBeCloseTo(meanOf(aAll), 9);
  });

  it('grouped tables: each row × group cell is summarised from its own included replicates', () => {
    const grouped: GroupedTable = {
      id: 't-grp',
      name: 'Grouped',
      kind: 'grouped',
      rowLabels: ['Row 1', 'Row 2'],
      subcolumnFormat: 'replicates',
      subcolumnCount: 4,
      // subcolumns[replicate][row]
      groups: [
        { id: 'g1', name: 'Control', subcolumns: [[4, 20], [6, 22], [9, 27], [300, 21]] },
        { id: 'g2', name: 'Drug', subcolumns: [[11, 40], [15, 44], [12, 41], [13, null]] },
        // Row 1 keeps a single value (two are excluded, one is empty); Row 2 keeps none.
        { id: 'g3', name: 'Washout', subcolumns: [[33, 70], [80, null], [35, null], [null, null]] },
      ],
      exclusions: [exclusion('g1', 3, 0), exclusion('g2', 0, 1), exclusion('g3', 1, 0), exclusion('g3', 2, 0), exclusion('g3', 0, 1)],
    };
    const spec = (representation: ColumnRepresentation, errorBar: ErrorBarStyle, patch: Partial<PlotSpec> = {}): PlotSpec => ({
      ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id, representation, errorBar }),
      seriesStyles: grouped.groups.map((g) => ({ seriesId: g.id, symbol: 'circle' })) as PlotSpec['seriesStyles'],
      ...patch,
    });
    const cells: Array<[string, number[]]> = [
      ['Row 1::g1', [4, 6, 9]], // 300 excluded
      ['Row 2::g1', [20, 22, 27, 21]],
      ['Row 1::g2', [11, 15, 12, 13]],
      ['Row 2::g2', [44, 41]], // 40 excluded, one empty cell
    ];
    for (const errorBar of ['sd', 'ci95', 'range', 'iqr'] as const) {
      const doc = buildGroupedPlotScene({ table: grouped, spec: spec('points_mean_sd', errorBar) });
      const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'Row 2::g1')), [20, 22, 27, 21]);
      for (const [cellId, kept] of cells) {
        scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', cellId)), kept);
        const want = expectedExtent(kept, errorBar)!;
        const stem = stemOf(doc, cellId, toData)!;
        expect(stem.low).toBeCloseTo(want.low, 5);
        expect(stem.high).toBeCloseTo(want.high, 5);
        expect(centerOf(doc, cellId, toData)).toBeCloseTo(want.center, 9);
      }
      // One included value: drawn at that value with no bar. None: nothing but the excluded cross.
      const solo = circles(withRole(doc, 'data-points', 'data-point', 'Row 1::g3'));
      expect(solo).toHaveLength(1);
      expect(toData(solo[0]!.cy)).toBeCloseTo(33, 9);
      expect(centerOf(doc, 'Row 1::g3', toData)).toBeCloseTo(33, 9);
      expect(stemOf(doc, 'Row 1::g3', toData)).toBeNull();
      expect(withRole(doc, 'data-points', 'excluded-point', 'Row 1::g3')).toHaveLength(2);
      expect(withRole(doc, 'data-points', 'data-point', 'Row 2::g3')).toHaveLength(0);
      expect(centerOf(doc, 'Row 2::g3', toData)).toBeNull();
      expect(stemOf(doc, 'Row 2::g3', toData)).toBeNull();
      expect(withRole(doc, 'data-points', 'excluded-point', 'Row 2::g3')).toHaveLength(1);
    }
    const emptied = withExcludedCellsEmptied(grouped);
    for (const representation of REPRESENTATIONS) {
      for (const errorBar of ERROR_MODES) {
        const patch = { showExcludedPoints: false };
        expect(buildPlotScene(spec(representation, errorBar, patch), grouped), `${representation} / ${errorBar}`).toEqual(
          buildPlotScene(spec(representation, errorBar, patch), emptied),
        );
      }
    }
  });

  it('XY tables: the mean and its bar at each X come from the included replicates of that row', () => {
    const xy: XYTable = {
      id: 't-xy',
      name: 'XY',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: [1, 2, 3],
      subcolumnFormat: 'replicates',
      subcolumnCount: 4,
      // subcolumns[replicate][row]
      series: [{ id: 's', name: 'S', subcolumns: [[2, 5, 7], [4, 5.5, null], [9, 6.5, 11], [null, 30, null]] }],
      exclusions: [exclusion('s', 3, 1)],
    };
    const rows = [[2, 4, 9], [5, 5.5, 6.5], [7, 11]]; // 30 excluded
    const spec = (errorBar: ErrorBarStyle, patch: Partial<PlotSpec> = {}): PlotSpec => ({
      ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: xy.id, errorBar }),
      xy: { points: 'mean_and_each', connect: false },
      ...patch,
    });
    for (const errorBar of ['sd', 'sem', 'ci95', 'range', 'iqr'] as const) {
      const doc = buildXyPlotScene({ table: xy, spec: spec(errorBar) });
      const toData = scaleFromMarkers(circles(withRole(doc, 'data-points', 'replicate-point')), rows.flat());
      const centres = circles(withRole(doc, 'data-points', 'data-point'));
      const stems = (layerNodes(doc, 'error-bars').filter((n) => n.dataAttr?.role === 'error-bar') as Line[]);
      expect(centres).toHaveLength(3);
      expect(stems).toHaveLength(3);
      rows.forEach((kept, r) => {
        const want = expectedExtent(kept, errorBar)!;
        expect(toData(centres[r]!.cy)).toBeCloseTo(want.center, 9);
        const ends = ascending([toData(stems[r]!.y1), toData(stems[r]!.y2)]);
        expect(ends[0]).toBeCloseTo(want.low, 5);
        expect(ends[1]).toBeCloseTo(want.high, 5);
      });
    }
    const emptied = withExcludedCellsEmptied(xy);
    for (const errorBar of ERROR_MODES) {
      for (const points of ['mean', 'each', 'mean_and_each'] as const) {
        const patch = { showExcludedPoints: false, xy: { points, connect: true } };
        expect(buildPlotScene(spec(errorBar, patch), xy), `${errorBar} / ${points}`).toEqual(buildPlotScene(spec(errorBar, patch), emptied));
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 4. Nothing is remembered between draws or between tables
// ---------------------------------------------------------------------------

describe('a redraw after an edit shows the new summary', () => {
  it('editing a value in place (same table object, same arrays) moves the mean and the bar', () => {
    const values = [...A];
    const table = columnTable({ a: values, b: [...B] });
    const spec = columnSpec(table, 'points_mean_sd', 'sd');
    const before = buildColumnPlotScene({ table, spec });
    const s0 = scaleFromMarkers(circles(withRole(before, 'data-points', 'data-point', 'a')), A);
    expect(centerOf(before, 'a', s0)).toBeCloseTo(meanOf(A), 9);

    values[2] = 25; // same array object the first draw summarised
    const after = buildColumnPlotScene({ table, spec });
    const s1 = scaleFromMarkers(circles(withRole(after, 'data-points', 'data-point', 'a')), values);
    expect(centerOf(after, 'a', s1)).toBeCloseTo(meanOf(values), 9);
    expect(stemOf(after, 'a', s1)!.high).toBeCloseTo(meanOf(values) + sdOf(values), 9);
    expect(meanOf(values)).not.toBeCloseTo(meanOf(A), 3);
    // …and it is exactly the graph of a table that never held the old number.
    expect(after).toEqual(buildColumnPlotScene({ table: structuredClone(table), spec }));
  });

  it('excluding and re-including a value in place is followed by every style', () => {
    const table = columnTable({ a: [...A, 55], b: [...B] });
    const kept = A;
    const all = [...A, 55];
    for (const representation of REPRESENTATIONS) {
      for (const errorBar of ['sd', 'ci95', 'iqr'] as const) {
        const spec = columnSpec(table, representation, errorBar);
        table.exclusions = [];
        const first = buildPlotScene(spec, table);
        table.exclusions.push(exclusion('a', 0, 7));
        const excluded = buildPlotScene(spec, table);
        table.exclusions[0]!.active = false;
        const back = buildPlotScene(spec, table);
        expect(excluded, `${representation} / ${errorBar}`).not.toEqual(first);
        expect(excluded).toEqual(buildPlotScene(spec, columnTable({ a: [...A, 55], b: [...B] }, [exclusion('a', 0, 7)])));
        expect(back).toEqual(buildPlotScene(spec, columnTable({ a: [...A, 55], b: [...B] }, [exclusion('a', 0, 7, false)])));
        if (representation === 'points_mean_sd' && errorBar === 'sd') {
          const sx = scaleFromMarkers(circles(withRole(excluded, 'data-points', 'data-point', 'a')), kept);
          expect(centerOf(excluded, 'a', sx)).toBeCloseTo(meanOf(kept), 9);
          const sb = scaleFromMarkers(circles(withRole(back, 'data-points', 'data-point', 'a')), all);
          expect(centerOf(back, 'a', sb)).toBeCloseTo(meanOf(all), 9);
        }
      }
    }
  });

  it('two tables with the same ids and group sizes drawn alternately never borrow each other\'s summaries', () => {
    const t1 = columnTable({ a: A, b: B, c: C });
    const t2 = columnTable({ a: A.map((v) => v * 3 + 1), b: B.map((v) => 20 - v), c: [1, 100] });
    for (const representation of REPRESENTATIONS) {
      for (const errorBar of ['sd', 'ci95', 'iqr', 'range'] as const) {
        const spec = columnSpec(t1, representation, errorBar);
        const first1 = buildPlotScene(spec, t1);
        const first2 = buildPlotScene(spec, t2);
        expect(buildPlotScene(spec, t1), `${representation} / ${errorBar}`).toEqual(first1);
        expect(buildPlotScene(spec, t2), `${representation} / ${errorBar}`).toEqual(first2);
        expect(first1).not.toEqual(first2);
      }
    }
  });

  it('a long-used engine draws exactly what a freshly loaded one draws (95% CI at every group size)', async () => {
    // Warm the engine: 95% CIs for many replicate counts, then other tables.
    const sizes = [2, 3, 4, 5, 7, 12, 30, 100, 511, 512, 513, 600];
    const tables: DataTable[] = sizes.map((n, i) =>
      columnTable({ a: Array.from({ length: n }, (_, k) => 10 + Math.sin(k * 1.7 + i) * 3), b: Array.from({ length: n + 1 }, (_, k) => 5 + Math.cos(k * 0.9 + i)) }),
    );
    const xy: XYTable = {
      id: 't-xy', name: 'XY', kind: 'xy', xFormat: 'numbers', exclusions: [],
      xValues: [1, 2, 3, 4], subcolumnFormat: 'replicates', subcolumnCount: 5,
      series: [{ id: 's', name: 'S', subcolumns: [[1, 2, 3, 4], [2, 2.5, 3.5, null], [3, 2.75, null, null], [2.5, null, 4.1, null], [2.2, 2.6, 3.9, 4.4]] }],
    };
    const summaryRows: GroupedTable = {
      id: 't-sum', name: 'Summary', kind: 'grouped', exclusions: [], rowLabels: ['R1', 'R2', 'R3'],
      subcolumnFormat: 'mean_sd_n', subcolumnCount: 3,
      groups: [{ id: 'g1', name: 'G1', subcolumns: [[10, 12, 14], [2, 3, 4], [3, 30, 600]] }],
    };
    tables.push(xy, summaryRows);
    const specFor = (t: DataTable): PlotSpec =>
      createDefaultPlotSpec({ id: 'p', name: 'P', kind: t.kind === 'xy' ? 'xy' : t.kind === 'grouped' ? 'grouped' : 'column', sourceId: t.id, errorBar: 'ci95' });
    const warm = [...tables, ...tables.slice().reverse()].map((t) => buildPlotScene(specFor(t), t));

    vi.resetModules();
    const fresh = await import('../src/scene/plots.js');
    expect(fresh.buildPlotScene).not.toBe(buildPlotScene); // a separate instance with nothing remembered
    // Fresh engine, opposite order.
    const cold = [...tables.slice().reverse(), ...tables].map((t) => fresh.buildPlotScene(specFor(t), t));
    const n = tables.length;
    for (let i = 0; i < n; i++) {
      expect(cold[n - 1 - i]).toEqual(warm[i]); // first visit, both engines
      expect(cold[n + i]).toEqual(warm[i]); // second visit on the fresh engine
      expect(warm[2 * n - 1 - i]).toEqual(warm[i]); // second visit on the used engine
    }
  });
});

// ---------------------------------------------------------------------------
// 5. The t quantile behind every 95% CI
// ---------------------------------------------------------------------------

describe('95% CI multiplier t(0.975, n − 1) for every replicate count', () => {
  /** With SEM = 1 entered, the 95% CI half-width is the multiplier itself. */
  const tFor = (n: number | null) => summaryErrorHalfWidth('mean_sem_n', 1, n, 'ci95');

  it('matches the printed t table', () => {
    for (const [df, t] of Object.entries(T975)) {
      expect(tFor(Number(df) + 1)).toBeCloseTo(t, 5);
      expect(tFor(Number(df) + 1)).toBeCloseTo(t, 5); // asked again
    }
  });

  it('is the exact quantile for n = 2 … 700, in any order and however often it is asked', () => {
    const counts = Array.from({ length: 699 }, (_, i) => i + 2);
    // Deterministic shuffle so neighbouring counts are not asked in sequence.
    const shuffled = counts.map((n) => [(n * 7919) % 1009, n] as const).sort((p, q) => p[0] - q[0] || p[1] - q[1]).map((p) => p[1]);
    for (const order of [shuffled, counts, counts.slice().reverse(), shuffled]) {
      for (const n of order) {
        const t = tFor(n);
        if (t !== tQuantile(0.975, n - 1)) throw new Error(`n = ${n}: got ${t}, want ${tQuantile(0.975, n - 1)}`);
      }
    }
    // Independent of the quantile routine: the value puts 97.5% of t(n − 1) below it, it falls as n
    // grows, and it stays above the normal 1.959964.
    let previous = Infinity;
    for (const n of counts) {
      const t = tFor(n);
      if (Math.abs(tCdf(t, n - 1) - 0.975) > 1e-9) throw new Error(`n = ${n}: tCdf(${t}) = ${tCdf(t, n - 1)}`);
      if (!(t < previous) || !(t > 1.959963)) throw new Error(`n = ${n}: ${t} after ${previous}`);
      previous = t;
    }
  });

  it('no sample size, no multiplier: missing, zero, one, negative, fractional or non-finite N draw no converted bar', () => {
    const bad = [null, undefined, 0, -0, 1, -1, -5, 0.5, 1.5, 2.5, 3.000001, 511.5, Number.NaN, Infinity, -Infinity];
    for (let pass = 0; pass < 2; pass++) {
      for (const n of bad) {
        expect(summaryErrorHalfWidth('mean_sem_n', 1, n, 'ci95'), `N = ${n}`).toBe(0);
        expect(summaryErrorHalfWidth('mean_sd_n', 4, n, 'sem'), `N = ${n}`).toBe(0);
        expect(summaryErrorHalfWidth('mean_ci_n', 4, n, 'sd'), `N = ${n}`).toBe(0);
        // The entered error itself needs no N.
        expect(summaryErrorHalfWidth('mean_sem_n', 1, n, 'sem')).toBe(1);
      }
      // Asking for those in between changes nothing for real sample sizes.
      expect(tFor(2)).toBeCloseTo(T975[1]!, 5);
      expect(tFor(3)).toBeCloseTo(T975[2]!, 5);
      expect(tFor(513)).toBe(tQuantile(0.975, 512));
    }
  });

  it('SD ↔ SEM ↔ 95% CI conversions of entered summaries use the multiplier for that N', () => {
    for (const n of [2, 3, 10, 16, 100, 512, 513, 514, 5000]) {
      const t = tQuantile(0.975, n - 1);
      expect(summaryErrorHalfWidth('mean_sd_n', 4, n, 'sem')).toBeCloseTo(4 / Math.sqrt(n), 12);
      expect(summaryErrorHalfWidth('mean_sd_n', 4, n, 'ci95')).toBeCloseTo((t * 4) / Math.sqrt(n), 12);
      expect(summaryErrorHalfWidth('mean_ci_n', 4, n, 'sem')).toBeCloseTo(4 / t, 12);
      expect(summaryErrorHalfWidth('mean_ci_n', 4, n, 'sd')).toBeCloseTo((4 / t) * Math.sqrt(n), 12);
      expect(summaryErrorHalfWidth('mean_ci_n', 4, n, 'ci95')).toBe(4);
    }
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'ci95')).toBeCloseTo(2.13145 * 1, 5); // t(15) × 4 / √16
  });

  it('95% CI of raw values: half-width t(n − 1) · SD / √n for n = 2 … 600, including sizes past 512', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 30, 100, 511, 512, 513, 514, 600]) {
      const values = Array.from({ length: n }, (_, k) => 50 + 9 * Math.sin(k * 2.3 + n));
      const m = meanOf(values);
      const half = (tQuantile(0.975, n - 1) * sdOf(values)) / Math.sqrt(n);
      for (let pass = 0; pass < 2; pass++) {
        const e = errorBarExtent(values, 'ci95')!;
        expect(e.center).toBeCloseTo(m, 10);
        expect(e.high - e.center).toBeCloseTo(half, 10);
        expect(e.center - e.low).toBeCloseTo(half, 10);
      }
      const reference = T975[n - 1];
      if (reference !== undefined) expect((errorBarExtent(values, 'ci95')!.high - m) / (sdOf(values) / Math.sqrt(n))).toBeCloseTo(reference, 5);
    }
  });
});

// ---------------------------------------------------------------------------
// 6. Drawing leaves its input alone
// ---------------------------------------------------------------------------

describe('summarising never reorders or changes the data it is given', () => {
  it('errorBarExtent works on a frozen array and leaves the order as it was', () => {
    const values = Object.freeze([9, 1, 5, 3, 7, 2]) as readonly number[];
    for (const mode of ERROR_MODES) expect(() => errorBarExtent(values, mode)).not.toThrow();
    expect(values).toEqual([9, 1, 5, 3, 7, 2]);
    expect(errorBarExtent(values, 'range')).toEqual({ center: 4.5, low: 1, high: 9 });
    expect(errorBarExtent(values, 'iqr')).toEqual({ center: 4, low: 1.75, high: 7.5 });
  });

  it('deep-frozen column, grouped and XY tables draw in every style', () => {
    const col = deepFreeze(columnTable({ a: [9, 1, 5, 3, 7, 2, null, 4], b: [3, 3, 8, 1] }, [exclusion('a', 0, 4)]));
    const grp = deepFreeze<GroupedTable>({
      id: 't-grp', name: 'G', kind: 'grouped', exclusions: [exclusion('g1', 1, 0)], rowLabels: ['R1', 'R2'],
      subcolumnFormat: 'replicates', subcolumnCount: 3,
      groups: [{ id: 'g1', name: 'G1', subcolumns: [[9, 4], [1, 8], [5, 6]] }, { id: 'g2', name: 'G2', subcolumns: [[3, 2], [7, 2], [2, 9]] }],
    });
    const xy = deepFreeze<XYTable>({
      id: 't-xy', name: 'XY', kind: 'xy', xFormat: 'numbers', exclusions: [], xValues: [1, 2], subcolumnFormat: 'replicates', subcolumnCount: 3,
      series: [{ id: 's', name: 'S', subcolumns: [[9, 4], [1, 8], [5, 6]] }],
    });
    for (const representation of REPRESENTATIONS) {
      for (const errorBar of ERROR_MODES) {
        expect(() => buildPlotScene(columnSpec(col, representation, errorBar), col)).not.toThrow();
        expect(() => buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grp.id, representation, errorBar }), grp)).not.toThrow();
      }
    }
    for (const errorBar of ERROR_MODES) {
      expect(() => buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: xy.id, errorBar }), xy)).not.toThrow();
    }
  });

  it('points keep the table\'s row order after their group has been summarised (unsorted input)', () => {
    const values = [9, 1, 5, 3, 7, 2, 8];
    const t = columnTable({ a: values });
    for (const representation of REPRESENTATIONS.filter((r) => r !== 'bar_only')) {
      const doc = buildColumnPlotScene({ table: t, spec: columnSpec(t, representation, 'iqr') });
      // scaleFromMarkers checks marker i sits at values[i].
      scaleFromMarkers(circles(withRole(doc, 'data-points', 'data-point', 'a')), values);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. One summary per group per draw
// ---------------------------------------------------------------------------

describe('each group is summarised once per draw', () => {
  /** Number of sorts of arrays at least `minLength` long while `draw` runs. */
  function countLargeSorts(minLength: number, draw: () => void): number {
    const original = Array.prototype.sort;
    let count = 0;
    // eslint-disable-next-line no-extend-native
    Array.prototype.sort = function patchedSort(this: unknown[], ...args: Parameters<typeof original>) {
      if (this.length >= minLength) count += 1;
      return original.apply(this, args);
    } as typeof original;
    try {
      draw();
    } finally {
      Array.prototype.sort = original;
    }
    return count;
  }

  it('column graphs: one sort of each group\'s values (the axis pass and the drawing pass share it)', () => {
    // Above the exact-beeswarm size, so the summary is the only thing that sorts a whole group.
    const n = 2600;
    const table = columnTable({
      a: Array.from({ length: n }, (_, k) => 100 + 30 * Math.sin(k * 1.3)),
      b: Array.from({ length: n + 1 }, (_, k) => 80 + 25 * Math.cos(k * 0.7)),
      c: Array.from({ length: n + 2 }, (_, k) => 60 + 20 * Math.sin(k * 2.1 + 1)),
    });
    for (const representation of ['points_mean_sd', 'points_median_iqr', 'bar_points_sem', 'bar_only', 'box_points', 'violin_points', 'raincloud'] as const) {
      for (const errorBar of ['sd', 'ci95', 'iqr', 'none'] as const) {
        const spec = columnSpec(table, representation, errorBar);
        const sorts = countLargeSorts(n, () => buildColumnPlotScene({ table, spec }));
        expect(sorts, `${representation} / ${errorBar}`).toBeLessThanOrEqual(table.columns.length);
      }
    }
  });

  it('grouped graphs: one sort per row × group cell', () => {
    const n = 2600;
    const grouped: GroupedTable = {
      id: 't-grp', name: 'G', kind: 'grouped', exclusions: [], rowLabels: ['R1', 'R2'], subcolumnFormat: 'replicates', subcolumnCount: n,
      groups: [0, 1].map((g) => ({
        id: `g${g}`, name: `G${g}`,
        subcolumns: Array.from({ length: n }, (_, k) => [10 + g + Math.sin(k * 1.1), 20 + g + Math.cos(k * 0.3)]),
      })),
    };
    for (const representation of ['points_mean_sd', 'box_points', 'violin_points'] as const) {
      const spec = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id, representation, errorBar: 'ci95' });
      const sorts = countLargeSorts(n, () => buildGroupedPlotScene({ table: grouped, spec }));
      expect(sorts, representation).toBeLessThanOrEqual(4);
    }
  });
});
