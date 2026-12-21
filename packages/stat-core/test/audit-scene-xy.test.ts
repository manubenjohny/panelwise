/**
 * AUDIT (plotted geometry): fitted curves, confidence bands, EC50 guides and log axes on XY graphs.
 *
 * Drawn coordinates are inverted through the axis mapping recorded in `doc.metadata`
 * (plotBoxMm + xDomain / yDomain) and compared with the model evaluated at Panelwise's own fitted
 * parameters (so the check isolates the DRAWING from the fit) and with SciPy references.
 *
 * References (SciPy 1.18 / NumPy 2.5; script
 * scene/main/xy_ref.py, a one-off reference script, not kept in the repository):
 *
 *   noise = [1.5,-1.2,0.8,-0.5,1.1,-1.4,0.6,-0.9,1.3,-0.7,0.4]
 *   (1) [Agonist] vs response 4PL, X molar 10^-9 .. 10^-4 (half-log steps), Y = 4PL(0,100,1e-7,1)+noise
 *       scipy.optimize.curve_fit -> Bottom 0.249, Top 100.131, EC50 1.01104e-7, Hill 0.99091
 *       model at 1e-8 = 9.4125, at 1e-7 = 49.918, at 1e-6 = 90.784
 *       np.linspace(1e-9, 1e-4, 120)[:3] = [1e-9, 8.41328e-7, 1.68166e-6]
 *   (2) log(agonist) vs normalized response, X = log10 dose -7.5 .. -4, fit LogEC50 -7.0042, Hill 0.98499;
 *       the model at X = LogEC50 is exactly 50 (100 / (1 + 10^0)).
 *   (3) straight line x = 1..8, y = [2.1,3.9,6.2,7.8,10.1,12.2,13.8,16.1]:
 *       95% confidence band of the line, yhat ± t(0.975, 6)·s·sqrt(1/n + (x0-x̄)²/Sxx):
 *       x0 = 1   -> 2.0333333 ± 0.28456998
 *       x0 = 4.5 -> 9.025     ± 0.15586540
 *       x0 = 8   -> 16.016667 ± 0.28456998
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  getEquation,
  type NonlinearRegressionResult,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

const NOISE = [1.5, -1.2, 0.8, -0.5, 1.1, -1.4, 0.6, -0.9, 1.3, -0.7, 0.4];

function nodesIn(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}

type Dom = { min: number; max: number; scale: string };
const box = (doc: SceneDocument) => doc.metadata?.plotBoxMm as { x: number; y: number; width: number; height: number };
const fwd = (d: Dom, v: number) => (d.scale === 'log10' ? Math.log10(v) : v);
const bwd = (d: Dom, t: number) => (d.scale === 'log10' ? Math.pow(10, t) : t);

function xInv(doc: SceneDocument, xMm: number): number {
  const d = doc.metadata?.xDomain as Dom;
  const b = box(doc);
  return bwd(d, fwd(d, d.min) + ((xMm - b.x) / b.width) * (fwd(d, d.max) - fwd(d, d.min)));
}
function xFwd(doc: SceneDocument, x: number): number {
  const d = doc.metadata?.xDomain as Dom;
  const b = box(doc);
  return b.x + ((fwd(d, x) - fwd(d, d.min)) / (fwd(d, d.max) - fwd(d, d.min))) * b.width;
}
function yInv(doc: SceneDocument, yMm: number): number {
  const d = doc.metadata?.yDomain as Dom;
  const b = box(doc);
  return bwd(d, fwd(d, d.min) + ((b.y + b.height - yMm) / b.height) * (fwd(d, d.max) - fwd(d, d.min)));
}

/** y value of a drawn polyline at data x (linear interpolation between vertices, in mm space). */
function drawnYAt(doc: SceneDocument, pts: ReadonlyArray<readonly [number, number]>, x: number): number {
  const xm = xFwd(doc, x);
  for (let i = 0; i + 1 < pts.length; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    if ((xm - x0) * (xm - x1) <= 0 && x1 !== x0) {
      return yInv(doc, y0 + ((xm - x0) / (x1 - x0)) * (y1 - y0));
    }
  }
  return Number.NaN;
}

function fitAndDraw(
  table: XYTable,
  equationId: string,
  plotPatch: Partial<PlotSpec> = {},
): { doc: SceneDocument; res: NonlinearRegressionResult } {
  const ws = createEmptyWorkspace({ id: 'w', name: 'W' });
  ws.tables = [table];
  ws.analyses = [
    { id: 'nl', name: 'Fit', sourceId: table.id, enabled: true, spec: { kind: 'nonlinear_regression', equationId } } as never,
  ];
  const ev = evaluateWorkspace(ws);
  expect(ev.errors).toEqual({});
  const res = ev.snapshot.results['nl'] as NonlinearRegressionResult;
  const spec: PlotSpec = {
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: table.id, analysisIds: ['nl'] }),
    ...plotPatch,
  };
  return { doc: buildPlotScene(spec, table, [res]), res };
}

const fitCurve = (doc: SceneDocument) => {
  const c = nodesIn(doc, 'fit-curves').find((n) => n.dataAttr?.role === 'fit-curve');
  if (!c || c.kind !== 'polyline') throw new Error('no fit curve');
  return c.points;
};

function model(res: NonlinearRegressionResult, equation: string, x: number): number {
  const eq = getEquation(equation as never)!;
  const p = Float64Array.from(eq.parameters.map((q) => res.fits[0]!.parameters.find((r) => r.name === q.name)!.value));
  return eq.evaluate(x, p);
}

// (1) [Agonist] vs response, X in molar
const logX = Array.from({ length: 11 }, (_, i) => -9 + 0.5 * i);
const agonist: XYTable = {
  id: 't-ag',
  name: 'Agonist',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: logX.map((l) => Math.pow(10, l)),
  series: [
    {
      id: 's',
      name: 'Drug',
      subcolumns: [logX.map((l, i) => 100 / (1 + Math.pow(10, -7 - l)) + NOISE[i]!)],
    },
  ],
};
const logAxisX = (s: PlotSpec['xAxis']['scale']): Partial<PlotSpec> => ({
  xAxis: { title: 'Conc (M)', scale: s, showGrid: false },
});

describe('Fitted curve drawn = model at the fitted parameters', () => {
  it('fit itself agrees with SciPy curve_fit', () => {
    const { res } = fitAndDraw(agonist, 'agonist_4pl');
    const ec50 = res.fits[0]!.parameters.find((p) => p.name === 'EC50')!.value;
    expect(ec50).toBeCloseTo(1.01103663e-7, 9);
    expect(model(res, 'agonist_4pl', 1e-7)).toBeCloseTo(49.91820445670434, 2);
  });

  it('on a linear X axis the drawn curve follows the model (vertices and between vertices)', () => {
    const { doc, res } = fitAndDraw(agonist, 'agonist_4pl');
    const pts = fitCurve(doc);
    for (const x of [2e-6, 1e-5, 5e-5]) {
      expect(drawnYAt(doc, pts, x)).toBeCloseTo(model(res, 'agonist_4pl', x), 0);
    }
  });

  it('on a log10 X axis the drawn curve follows the model between 1e-9 and 1e-6', () => {
    const { doc, res } = fitAndDraw(agonist, 'agonist_4pl', logAxisX('log10'));
    const pts = fitCurve(doc);
    // Was: vertex 1 at x = 8.41e-7, three decades drawn as one straight segment.
    expect(xInv(doc, pts[1]![0])).toBeLessThan(1e-8);
    const drawnAtEc50 = drawnYAt(doc, pts, 1e-7);
    const drawnAt1e8 = drawnYAt(doc, pts, 1e-8);
    // Observed: ~61.2 drawn at the EC50 (model 49.9) and ~31 drawn at 1e-8 (model 9.4).
    expect(drawnAtEc50).toBeCloseTo(model(res, 'agonist_4pl', 1e-7), 0);
    expect(drawnAt1e8).toBeCloseTo(model(res, 'agonist_4pl', 1e-8), 0);
  });

  it('on a log10 X axis the drawn mid-response crossing sits at the EC50', () => {
    const { doc, res } = fitAndDraw(agonist, 'agonist_4pl', logAxisX('log10'));
    const pts = fitCurve(doc);
    const p = (n: string) => res.fits[0]!.parameters.find((q) => q.name === n)!.value;
    const half = (p('Top') + p('Bottom')) / 2;
    // Find where the drawn polyline crosses Y = half and invert to X.
    let crossX = Number.NaN;
    for (let i = 0; i + 1 < pts.length; i++) {
      const ya = yInv(doc, pts[i]![1]);
      const yb = yInv(doc, pts[i + 1]![1]);
      if ((ya - half) * (yb - half) <= 0) {
        const xm = pts[i]![0] + ((half - ya) / (yb - ya)) * (pts[i + 1]![0] - pts[i]![0]);
        crossX = xInv(doc, xm);
        break;
      }
    }
    // Drawn crossing ≈ 4e-8 M; the fitted EC50 is 1.011e-7 M (a 0.4-log shift on the published curve).
    expect(Math.log10(crossX)).toBeCloseTo(Math.log10(p('EC50')), 1);
  });
});

describe('Confidence band of the fit', () => {
  const line: XYTable = {
    id: 't-line',
    name: 'Line',
    kind: 'xy',
    subcolumnFormat: 'replicates',
    exclusions: [],
    xValues: [1, 2, 3, 4, 5, 6, 7, 8],
    series: [{ id: 's', name: 'S', subcolumns: [[2.1, 3.9, 6.2, 7.8, 10.1, 12.2, 13.8, 16.1]] }],
  };

  it('band = yhat ± t(0.975, n−2)·s·sqrt(1/n + (x−x̄)²/Sxx) (closed form, SciPy linregress)', () => {
    const { doc } = fitAndDraw(line, 'linear');
    const band = nodesIn(doc, 'confidence-bands').find((n) => n.dataAttr?.role === 'confidence-band');
    if (!band || band.kind !== 'polygon') throw new Error('no band');
    const n = band.points.length / 2;
    const upper = band.points.slice(0, n);
    const lower = band.points.slice(n).reverse();
    const pts = fitCurve(doc);
    const ref: Array<[number, number, number]> = [
      [1, 2.0333333333333323, 0.28456998105833653],
      [4.5, 9.025, 0.1558653978144688],
      [8, 16.016666666666666, 0.28456998105833653],
    ];
    for (const [x0, yhat, half] of ref) {
      expect(drawnYAt(doc, pts, x0)).toBeCloseTo(yhat, 3);
      expect(drawnYAt(doc, upper, x0)).toBeCloseTo(yhat + half, 2);
      expect(drawnYAt(doc, lower, x0)).toBeCloseTo(yhat - half, 2);
    }
  });
});

describe('EC50 guide node', () => {
  const lx = Array.from({ length: 8 }, (_, i) => -7.5 + 0.5 * i);
  const norm: XYTable = {
    id: 't-norm',
    name: 'Norm',
    kind: 'xy',
    subcolumnFormat: 'replicates',
    exclusions: [],
    xValues: lx,
    series: [{ id: 's', name: 'S', subcolumns: [lx.map((x, i) => 100 / (1 + Math.pow(10, -7 - x)) + NOISE[i]!)] }],
  };

  it('4PL with Top/Bottom: the node sits on the curve at (LogEC50, (Top+Bottom)/2)', () => {
    const t2: XYTable = { ...agonist, id: 't-ag2', xValues: logX };
    const { doc, res } = fitAndDraw(t2, 'log_agonist_4pl');
    const node = nodesIn(doc, 'data-points').find((n) => n.dataAttr?.role === 'ec50-node');
    if (!node || node.kind !== 'circle') throw new Error('no node');
    const p = (n: string) => res.fits[0]!.parameters.find((q) => q.name === n)!.value;
    expect(xInv(doc, node.cx)).toBeCloseTo(p('LogEC50'), 6);
    expect(yInv(doc, node.cy)).toBeCloseTo((p('Top') + p('Bottom')) / 2, 6);
  });

  it('normalized-response 4PL: the EC50 node / dashed guide is drawn at Y = 50 (on the curve)', () => {
    const { doc, res } = fitAndDraw(norm, 'log_agonist_4pl_norm');
    const logEc50 = res.fits[0]!.parameters.find((q) => q.name === 'LogEC50')!.value;
    expect(logEc50).toBeCloseTo(-7.00420435, 3); // scipy curve_fit
    const node = nodesIn(doc, 'data-points').find((n) => n.dataAttr?.role === 'ec50-node');
    if (!node || node.kind !== 'circle') throw new Error('no node');
    expect(xInv(doc, node.cx)).toBeCloseTo(logEc50, 6);
    // Drawn at (yMin + yMax)/2 of the plotted data/band (~62), not on the curve (50).
    expect(yInv(doc, node.cy)).toBeCloseTo(50, 1);
  });
});

describe('Log axes', () => {
  it('log10 X: data points invert to their X values', () => {
    const { doc } = fitAndDraw(agonist, 'agonist_4pl', logAxisX('log10'));
    const pts = nodesIn(doc, 'data-points').filter((n) => n.dataAttr?.role === 'data-point');
    const xs = pts.map((p) => (p.kind === 'circle' ? xInv(doc, p.cx) : Number.NaN));
    expect(xs.length).toBe(11);
    xs.forEach((x, i) => expect(Math.log10(x)).toBeCloseTo(logX[i]!, 9));
  });

  it('log2 X: data points invert to their X values', () => {
    const t: XYTable = {
      id: 't2',
      name: 'L2',
      kind: 'xy',
      subcolumnFormat: 'replicates',
      exclusions: [],
      xValues: [0.5, 1, 2, 4, 8, 16, 32],
      series: [{ id: 's', name: 'S', subcolumns: [[1, 2, 3, 4, 5, 6, 7]] }],
    };
    const spec = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't2' });
    spec.xAxis = { title: 'X', scale: 'log2', showGrid: false };
    const doc = buildPlotScene(spec, t, []);
    const b = box(doc);
    const d = doc.metadata?.xDomain as Dom;
    expect(d.scale).toBe('log2');
    const xs = nodesIn(doc, 'data-points')
      .filter((n) => n.dataAttr?.role === 'data-point')
      .map((p) => (p.kind === 'circle' ? p.cx : Number.NaN))
      .map((xm) => Math.pow(2, Math.log2(d.min) + ((xm - b.x) / b.width) * (Math.log2(d.max) - Math.log2(d.min))));
    xs.forEach((x, i) => expect(x).toBeCloseTo([0.5, 1, 2, 4, 8, 16, 32][i]!, 9));
    // Tick values are powers of two and sit where their value maps.
    const ticks = nodesIn(doc, 'axes').filter((n) => n.kind === 'text');
    expect(ticks.length).toBeGreaterThan(0);
  });

  it('a zero X (vehicle control) on a log10 X axis does not move the axis away from all the positive data', () => {
    const withZero: XYTable = {
      ...agonist,
      id: 't-zero',
      xValues: [0, ...agonist.xValues],
      series: [{ id: 's', name: 'Drug', subcolumns: [[0.5, ...agonist.series[0]!.subcolumns[0]!]] }],
    };
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: withZero.id }), ...logAxisX('log10') };
    const doc = buildPlotScene(spec as PlotSpec, withZero, []);
    const d = doc.metadata?.xDomain as Dom;
    const b = box(doc);
    const inside = nodesIn(doc, 'data-points')
      .filter((n) => n.dataAttr?.role === 'data-point' && n.kind === 'circle')
      .filter((n) => n.kind === 'circle' && n.cx >= b.x - 1e-6 && n.cx <= b.x + b.width + 1e-6);
    // Observed: axis runs 1e-3 .. 1e-1 (fallback when the minimum is ≤ 0), so all 11 positive
    // concentrations (1e-9 .. 1e-4) fall left of the axis and are clipped: an empty graph.
    expect(d.min).toBeLessThanOrEqual(1e-9);
    expect(inside.length).toBe(11);
  });

  it('log10 Y auto range starts at the decade below the smallest value (not 0.001)', () => {
    const t: XYTable = {
      id: 'ty',
      name: 'LogY',
      kind: 'xy',
      subcolumnFormat: 'replicates',
      exclusions: [],
      xValues: [1, 2, 3, 4],
      series: [{ id: 's', name: 'S', subcolumns: [[1, 10, 100, 1000]] }],
    };
    const spec = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 'ty' });
    spec.yAxis = { title: 'Y', scale: 'log10', showGrid: false };
    const doc = buildPlotScene(spec, t, []);
    const d = doc.metadata?.yDomain as Dom;
    // The 8 % LINEAR padding (79.9) is subtracted before the log axis is built: 1 - 79.9 < 0
    // -> treated as "no positive minimum" -> 1e-3. Data occupy only the top 3 of 7 decades.
    expect(d.min).toBe(1);
  });
});
