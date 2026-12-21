/**
 * AUDIT (plotted geometry): box-and-whisker, median ± IQR and violin plots.
 *
 * Every number below is recovered from the DRAWN scene by inverting the y-axis mapping recorded
 * in `doc.metadata` (plotBoxMm + yDomain, linear axis), then compared with an outside reference.
 *
 * References (SciPy 1.18 / NumPy 2.5; script
 * scene/main/box_ref.py, a one-off reference script, not kept in the repository):
 *
 *   import numpy as np
 *   for x in ([1,2,4,7,11,16],[1,2,3,4,5,6,7,12],[2.1,3.4,3.9,4.4,5.0,5.2,6.8,9.9]):
 *       q7 = np.percentile(x,[25,50,75],method='linear')   # Hyndman-Fan type 7 (R/NumPy default)
 *       q6 = np.percentile(x,[25,50,75],method='weibull')  # type 6 = Prism's percentile method
 *   [1,2,4,7,11,16]            type7 Q1 2.5   Q3 10.0  | type6 Q1 1.75  Q3 12.25
 *   [1,2,3,4,5,6,7,12]         type7 Q1 2.75  Q3 6.25  (fence 11.5  -> 12 is an outlier, whisker 7)
 *                              type6 Q1 2.25  Q3 6.75  (fence 13.5  -> 12 inside,        whisker 12)
 *   [2.1,3.4,3.9,4.4,5.0,5.2,6.8,9.9]
 *                              type7 Q1 3.775 Q3 5.6   (fence 8.3375 -> 9.9 outlier, whisker 6.8)
 *                              type6 Q1 3.525 Q3 6.4   (fence 10.7125 -> whisker 9.9)
 *
 *   KDE (violin), dataset 3: sd = 2.3835372873106055, IQR(type 7) = 1.825,
 *   Silverman rule of thumb (R bw.nrd0) 0.9*min(sd, IQR/1.34)*n^-0.2 = 0.8086909490464471.
 *   scipy.stats.gaussian_kde(x, bw_method=bw/sd) on np.linspace(min-1.4bw, max+1.4bw, 44),
 *   normalised to max 1 -> first/last grid densities 0.104956 / 0.101604, mode at y = 4.478647.
 *   (scipy's own bw_method='silverman' is a different rule, (3n/4)^(-1/5)*sd = 1.66568.)
 */
import { describe, expect, it } from 'vitest';
import {
  buildColumnPlotScene,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  type ColumnRepresentation,
  type ColumnTable,
  type DescriptiveAnalysisResult,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

function nodesIn(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}

/** Invert a drawn y (mm) to a data value through the recorded linear y axis. */
function yInv(doc: SceneDocument, yMm: number): number {
  const box = doc.metadata?.plotBoxMm as { x: number; y: number; width: number; height: number };
  const dom = doc.metadata?.yDomain as { min: number; max: number; scale: string };
  expect(dom.scale).toBe('linear');
  return dom.min + ((box.y + box.height - yMm) / box.height) * (dom.max - dom.min);
}

function columnTable(values: number[]): ColumnTable {
  return {
    id: 't',
    name: 'T',
    kind: 'column',
    exclusions: [],
    columns: [{ id: 'a', name: 'A', values }],
  };
}

function scene(values: number[], representation: ColumnRepresentation): SceneDocument {
  const table = columnTable(values);
  return buildColumnPlotScene({
    table,
    spec: createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't', representation }),
  });
}

/** Read the drawn box: Q1/Q3 from the box rect, median from the widest horizontal line, whiskers from the caps. */
function readBox(doc: SceneDocument) {
  const err = nodesIn(doc, 'error-bars');
  const rect = err.find((n) => n.kind === 'rect');
  if (!rect || rect.kind !== 'rect') throw new Error('no box rect');
  const horiz = err.filter((n) => n.kind === 'line' && Math.abs(n.y1 - n.y2) < 1e-9) as Array<
    Extract<SceneNode, { kind: 'line' }>
  >;
  const widest = horiz.reduce((a, b) => (Math.abs(b.x2 - b.x1) > Math.abs(a.x2 - a.x1) ? b : a));
  const caps = horiz.filter((h) => h !== widest).map((h) => yInv(doc, h.y1));
  return {
    q3: yInv(doc, rect.y),
    q1: yInv(doc, rect.y + rect.height),
    median: yInv(doc, widest.y1),
    whiskerLow: Math.min(...caps),
    whiskerHigh: Math.max(...caps),
  };
}

function descriptiveQuartiles(values: number[]) {
  const ws = createEmptyWorkspace({ id: 'w', name: 'W' } as never);
  ws.tables = [columnTable(values)];
  ws.analyses = [{ id: 'd', name: 'Desc', sourceId: 't', enabled: true, spec: { kind: 'descriptive' } } as never];
  const ev = evaluateWorkspace(ws);
  const res = ev.snapshot.results['d'] as DescriptiveAnalysisResult;
  const g = res.groups[0]!;
  return { q1: g.q1, median: g.median, q3: g.q3 };
}

describe('Box-and-whisker geometry', () => {
  it('the Descriptive Statistics table reports Prism (type 6) quartiles for n = 6', () => {
    const q = descriptiveQuartiles([1, 2, 4, 7, 11, 16]);
    expect(q.q1).toBeCloseTo(1.75, 10); // np.percentile(..., method='weibull')
    expect(q.median).toBeCloseTo(5.5, 10);
    expect(q.q3).toBeCloseTo(12.25, 10);
  });

  it('the drawn box uses Prism (type 6) quartiles', () => {
    const b = readBox(scene([1, 2, 4, 7, 11, 16], 'box_points'));
    expect(b.median).toBeCloseTo(5.5, 6);
    expect(b.q1).toBeCloseTo(1.75, 6); // np.percentile(..., method='weibull'); type 7 gave 2.5
    expect(b.q3).toBeCloseTo(12.25, 6); // type 7 gave 10
  });

  it('the drawn box quartiles equal the quartiles in the Descriptive Statistics table (n = 6)', () => {
    const values = [1, 2, 4, 7, 11, 16];
    const b = readBox(scene(values, 'box_points'));
    const table = descriptiveQuartiles(values);
    // Drawn Q1 2.5 / Q3 10 vs table (and Prism) Q1 1.75 / Q3 12.25.
    expect(b.q1).toBeCloseTo(table.q1 as number, 6);
    expect(b.q3).toBeCloseTo(table.q3 as number, 6);
  });

  it('Tukey whiskers end at the most extreme value inside the type-6 fences', () => {
    const b = readBox(scene([1, 2, 3, 4, 5, 6, 7, 12], 'box_points'));
    expect(b.q1).toBeCloseTo(2.25, 6);
    expect(b.q3).toBeCloseTo(6.75, 6);
    expect(b.whiskerLow).toBeCloseTo(1, 6);
    expect(b.whiskerHigh).toBeCloseTo(12, 6); // type-6 fence 13.5 includes 12 (type-7 fence 11.5 excluded it)
  });

  it('Tukey whisker matches Prism (type 6 quartiles): 12 lies inside the fence 13.5, whisker should reach 12', () => {
    const b = readBox(scene([1, 2, 3, 4, 5, 6, 7, 12], 'box_points'));
    // Prism quartiles 2.25 / 6.75, IQR 4.5, upper fence 13.5 -> whisker at 12 (drawn: 7).
    expect(b.whiskerHigh).toBeCloseTo(12, 6);
  });

  it('points outside the whiskers are drawn as ordinary data points (no distinct outlier symbol)', () => {
    const doc = scene([1, 2, 3, 4, 5, 6, 7, 12], 'box_points');
    const pts = nodesIn(doc, 'data-points').filter((n) => n.dataAttr?.role === 'data-point');
    expect(pts.length).toBe(8);
    expect(nodesIn(doc, 'data-points').some((n) => n.dataAttr?.role === 'outlier')).toBe(false);
  });

  it('"median with interquartile range" bar shows the Descriptive Statistics quartiles', () => {
    const values = [2.1, 3.4, 3.9, 4.4, 5.0, 5.2, 6.8, 9.9];
    const doc = scene(values, 'points_median_iqr');
    const err = nodesIn(doc, 'error-bars').filter((n) => n.kind === 'line') as Array<Extract<SceneNode, { kind: 'line' }>>;
    const stem = err.find((l) => Math.abs(l.x1 - l.x2) < 1e-9)!;
    const lo = Math.min(yInv(doc, stem.y1), yInv(doc, stem.y2));
    const hi = Math.max(yInv(doc, stem.y1), yInv(doc, stem.y2));
    const centre = nodesIn(doc, 'error-bars').find((n) => n.dataAttr?.role === 'summary-center');
    expect(centre && centre.kind === 'line' ? yInv(doc, centre.y1) : NaN).toBeCloseTo(4.7, 6);
    // Drawn 3.775 – 5.6 (type 7); the analysis table (and Prism) say 3.525 – 6.4 (type 6).
    const table = descriptiveQuartiles(values);
    expect(lo).toBeCloseTo(table.q1 as number, 6);
    expect(hi).toBeCloseTo(table.q3 as number, 6);
  });
});

describe('Violin geometry (Gaussian KDE)', () => {
  const values = [2.1, 3.4, 3.9, 4.4, 5.0, 5.2, 6.8, 9.9];

  function violin(doc: SceneDocument) {
    const poly = nodesIn(doc, 'confidence-bands').find((n) => n.dataAttr?.role === 'violin');
    if (!poly || poly.kind !== 'polygon') throw new Error('no violin');
    const n = poly.points.length / 2;
    const right = poly.points.slice(0, n);
    const cx = (right[0]![0] + poly.points[poly.points.length - 1]![0]) / 2;
    const halfW = right.map((p) => p[0] - cx);
    const maxHalf = Math.max(...halfW);
    return { ys: right.map((p) => yInv(doc, p[1])), dens: halfW.map((w) => w / maxHalf) };
  }

  it('violin outline = Gaussian KDE with Silverman rule-of-thumb bandwidth (R bw.nrd0), 44-point grid', () => {
    const v = violin(scene(values, 'violin_points'));
    const bw = 0.8086909490464471;
    expect(v.ys.length).toBe(44);
    expect(v.ys[0]).toBeCloseTo(2.1 - 1.4 * bw, 6);
    expect(v.ys[43]).toBeCloseTo(9.9 + 1.4 * bw, 6);
    // scipy.stats.gaussian_kde(x, bw_method=bw/sd)(grid) / max
    expect(v.dens[0]).toBeCloseTo(0.104956, 4);
    expect(v.dens[15]).toBeCloseTo(1, 6);
    expect(v.ys[15]).toBeCloseTo(4.478647086682667, 6);
    expect(v.dens[31]).toBeCloseTo(0.089421, 4);
    expect(v.dens[38]).toBeCloseTo(0.270627, 4);
    expect(v.dens[43]).toBeCloseTo(0.101604, 4);
  });

  it('violin is cut flat 1.4 bandwidths past the data, where the density is still ~10 % of the peak', () => {
    const v = violin(scene(values, 'violin_points'));
    // A flat end ~10 % of the maximum width: neither trimmed at the data range (ggplot2 default)
    // nor run out to ~0 (seaborn cut = 2). Recorded here as a design note.
    expect(v.dens[0]).toBeGreaterThan(0.1);
    expect(v.ys[0]).toBeLessThan(2.1);
  });

  it('violin stays inside the drawn y axis: cut flat at the axis line', () => {
    // x = [0, 10 x 9]: sd 3.1623, IQR 0 -> bw = 0.9*sd*10^-0.2 = 1.79574 (violin_ref.py);
    // the KDE runs from 0 - 1.4*bw = -2.514 to 12.514. The auto axis starts at 0 (data min 0,
    // mean - SD = 5.84 > 0), so the part below 0 used to be drawn under the x axis line, outside
    // the plot box. It is now clipped: the outline stops at 0, flat, with its width there.
    const doc = scene([0, 10, 10, 10, 10, 10, 10, 10, 10, 10], 'violin_points');
    const v = violin(doc);
    const dom = doc.metadata?.yDomain as { min: number };
    expect(dom.min).toBe(0);
    expect(Math.min(...v.ys)).toBeGreaterThanOrEqual(dom.min - 1e-9);
    // The density at 0 is not zero, so the outline reaches the axis (cut, not shortened).
    expect(Math.min(...v.ys)).toBeCloseTo(0, 6);
  });
});
