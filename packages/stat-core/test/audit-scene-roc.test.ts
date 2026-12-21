/**
 * AUDIT (plotted geometry): ROC curves.
 *
 * Drawn polyline vertices are inverted through the axis mapping (doc.metadata.plotBoxMm +
 * xDomain / yDomain) and compared with a hand ROC, the AUC text with the Mann-Whitney AUC.
 *
 * Reference (SciPy 1.18 / NumPy 2.5, script
 * scene/survroc/ref.py, a one-off reference script, not kept in the repository):
 *   ctrl = [1,2,3,3,4,5]; case = [3,4,4,6,7]
 *   U = stats.mannwhitneyu(case, ctrl).statistic = 24.0  → AUC = U / (5·6) = 0.8
 *   DeLong: psi(x,y) = 1 / 0.5 / 0; v10 = mean_y psi(case, ctrl); v01 = mean_x psi(case, ctrl)
 *           var = v10.var(ddof=1)/m + v01.var(ddof=1)/n → SE = 0.1369306394
 *   alpha 0.05: CI 0.5316208784 – 1.0 (clipped);  alpha 0.01: CI 0.4472900465 – 1.0
 *   ROC vertices ("positive if score ≥ threshold", midpoint thresholds):
 *     thr  +inf → (fpr 0,   sens 0)
 *     thr  6.5  → (0,       0.2)
 *     thr  5.5  → (0,       0.4)
 *     thr  4.5  → (1/6,     0.4)
 *     thr  3.5  → (1/3,     0.8)   ← tie 4/4 between a case and a control: diagonal segment
 *     thr  2.5  → (2/3,     1.0)   ← tie 3/3: diagonal segment
 *     thr  1.5  → (5/6,     1.0)
 *     thr  -inf → (1,       1)
 *   Youden J max = 0.8 + 4/6 − 1 = 0.4667 at thr 3.5 → (1/3, 0.8).
 *   Trapezoid area under these vertices = 0.0667 + 0.1 + 0.3 + 0.1667 + 0.1667 = 0.8 (= AUC).
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  runRocAnalysis,
  type ColumnTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

const CTRL = [1, 2, 3, 3, 4, 5];
const CASE = [3, 4, 4, 6, 7];

const table: ColumnTable = {
  id: 't-roc',
  name: 'Marker',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'ctrl', name: 'Control', values: CTRL },
    { id: 'case', name: 'Case', values: CASE },
  ],
} as ColumnTable;

function result(alpha = 0.05) {
  return runRocAnalysis([{ id: 'r1', name: 'Case vs Control', controls: CTRL, cases: CASE }], {
    seMethod: 'delong',
    alpha,
  });
}

function spec(patch: Partial<PlotSpec> = {}): PlotSpec {
  return { ...createDefaultPlotSpec({ id: 'p-roc', name: 'ROC', kind: 'roc', sourceId: table.id }), ...patch };
}

function all(doc: SceneDocument, layerId?: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (!layerId || l.id === layerId) l.nodes.forEach(walk);
  return out;
}

function inverter(doc: SceneDocument) {
  const md = doc.metadata as unknown as {
    plotBoxMm: { x: number; y: number; width: number; height: number };
    xDomain: { min: number; max: number };
    yDomain: { min: number; max: number };
  };
  const b = md.plotBoxMm;
  return {
    x: (mm: number) => md.xDomain.min + ((mm - b.x) / b.width) * (md.xDomain.max - md.xDomain.min),
    y: (mm: number) => md.yDomain.min + ((b.y + b.height - mm) / b.height) * (md.yDomain.max - md.yDomain.min),
    md,
  };
}

const allText = (doc: SceneDocument) =>
  all(doc)
    .filter((n) => n.kind === 'text')
    .map((n) => (n.kind === 'text' ? n.text : ''))
    .join(' ')
    .replace(/\s+/g, ' ');

describe('ROC curve: drawn vertices and AUC text', () => {
  const doc = buildPlotScene(spec(), table, [result()]);
  const inv = inverter(doc);

  it('axes are 0–1 fractions labelled 1 − Specificity / Sensitivity (no % on either)', () => {
    expect(inv.md.xDomain).toMatchObject({ min: 0, max: 1 });
    expect(inv.md.yDomain).toMatchObject({ min: 0, max: 1 });
    const t = allText(doc);
    expect(t).toContain('1 − Specificity (FPR)');
    expect(t).toContain('Sensitivity (TPR)');
  });

  it('polyline vertices invert to the hand ROC (with tied case/control scores as diagonal steps)', () => {
    const pl = all(doc).find((n) => n.kind === 'polyline' && n.dataAttr?.role === 'roc-curve');
    if (!pl || pl.kind !== 'polyline') throw new Error('no ROC polyline');
    const got = pl.points.map(([x, y]) => [inv.x(x), inv.y(y)]);
    const expected = [
      [0, 0],
      [0, 0.2],
      [0, 0.4],
      [1 / 6, 0.4],
      [1 / 3, 0.8],
      [2 / 3, 1],
      [5 / 6, 1],
      [1, 1],
    ];
    expect(got.length).toBe(expected.length);
    got.forEach(([x, y], i) => {
      expect(x).toBeCloseTo(expected[i][0], 9);
      expect(y).toBeCloseTo(expected[i][1], 9);
    });
    // trapezoid area under the DRAWN curve equals the Mann-Whitney AUC (0.8)
    let area = 0;
    for (let i = 1; i < got.length; i++) area += (got[i][0] - got[i - 1][0]) * (got[i][1] + got[i - 1][1]) / 2;
    expect(area).toBeCloseTo(0.8, 9);
  });

  it('legend shows AUC = 0.800 and the DeLong 95% CI 0.53–1.00', () => {
    const t = allText(doc);
    expect(t).toContain('AUC = 0.800');
    expect(t).toMatch(/95% CI 0\.53–1\.00/);
  });

  it('Youden cutoff marker sits on the curve vertex (1/3, 0.8)', () => {
    const c = all(doc).find((n) => n.kind === 'circle' && n.dataAttr?.role === 'roc-youden-cutoff');
    if (!c || c.kind !== 'circle') throw new Error('no Youden marker');
    expect(inv.x(c.cx)).toBeCloseTo(1 / 3, 9);
    expect(inv.y(c.cy)).toBeCloseTo(0.8, 9);
  });

  it('chance diagonal runs from (0,0) to (1,1)', () => {
    const d = all(doc).find((n) => n.kind === 'line' && n.id === 'roc-chance-line');
    if (!d || d.kind !== 'line') throw new Error('no diagonal');
    expect(inv.x(d.x1)).toBeCloseTo(0, 9);
    expect(inv.y(d.y1)).toBeCloseTo(0, 9);
    expect(inv.x(d.x2)).toBeCloseTo(1, 9);
    expect(inv.y(d.y2)).toBeCloseTo(1, 9);
  });

  it('"lower is positive" direction mirrors the curve and keeps AUC = 0.8', () => {
    const flipped = runRocAnalysis(
      [{ id: 'r1', name: 'neg', controls: CTRL.map((v) => -v), cases: CASE.map((v) => -v) }],
      { seMethod: 'delong', direction: 'lower_is_positive' },
    );
    const d2 = buildPlotScene(spec(), table, [flipped]);
    const i2 = inverter(d2);
    const pl = all(d2).find((n) => n.kind === 'polyline' && n.dataAttr?.role === 'roc-curve');
    if (!pl || pl.kind !== 'polyline') throw new Error('no ROC polyline');
    const got = pl.points.map(([x, y]) => [i2.x(x), i2.y(y)]);
    expect(got[3][0]).toBeCloseTo(1 / 6, 9);
    expect(got[4][1]).toBeCloseTo(0.8, 9);
    expect(allText(d2)).toContain('AUC = 0.800');
  });
});

describe('ROC labels that do not match the drawn numbers', () => {
  it('with alpha = 0.01 the legend prints the 99% CI (0.45–1.00) under the label "95% CI"', () => {
    const doc = buildPlotScene(spec(), table, [result(0.01)]);
    const t = allText(doc);
    expect(t).toContain('0.45–1.00'); // hand 99% DeLong CI: 0.4472900465 – 1.0
    expect(t).toContain('99% CI');
  });

  it('Number Format "Percent (%)" on the 0–1 ROC axes labels the 0.2 tick "0.2%" (should be 20%)', () => {
    const doc = buildPlotScene(
      spec({ yAxis: { title: '', scale: 'linear', showGrid: false, tickFormat: 'percent' } }),
      table,
      [result()],
    );
    const inv = inverter(doc);
    const ticks = all(doc)
      .filter((n) => n.kind === 'text' && /%$/.test(n.text))
      .map((n) => (n.kind === 'text' ? n.text : ''));
    // the tick at data value 0.2 (20 % sensitivity) is labelled:
    expect(inv.md.yDomain.max).toBe(1);
    expect(ticks).toContain('20%');
    expect(ticks).not.toContain('0.2%');
  });
});
