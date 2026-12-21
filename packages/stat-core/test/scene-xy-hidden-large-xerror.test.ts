/**
 * XY graphs: hidden data sets, very large tables and horizontal (X) error bars.
 *
 * - A hidden data set is left out everywhere: points, fitted curve, bands, legend and the auto axis range.
 * - 150 000 points build (no `Math.min(...values)` spread overflowing the call stack).
 * - X entered as mean ± SD / SEM / CI draws horizontal error bars of the entered half-widths.
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  generateMethodsParagraph,
  type AnalysisNode,
  type NonlinearRegressionResult,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

function nodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) l.nodes.forEach(walk);
  return out;
}

type Dom = { min: number; max: number };
function xInv(doc: SceneDocument, xMm: number): number {
  const d = doc.metadata?.xDomain as Dom;
  const b = doc.metadata?.plotBoxMm as { x: number; width: number };
  return d.min + ((xMm - b.x) / b.width) * (d.max - d.min);
}

describe('a hidden XY data set', () => {
  const table: XYTable = {
    id: 't',
    name: 'Two sets',
    kind: 'xy',
    subcolumnFormat: 'replicates',
    xFormat: 'numbers',
    subcolumnCount: 1,
    exclusions: [],
    xValues: [1, 2, 3, 4, 5],
    series: [
      { id: 's', name: 'Shown', subcolumns: [[1, 2, 3, 4, 5]] },
      { id: 'h', name: 'Hidden', subcolumns: [[200, 400, 600, 800, 1000]] },
    ],
  };

  function draw(hidden: boolean, withFit: boolean): SceneDocument {
    const ws = createEmptyWorkspace({ id: 'w', name: 'W' });
    ws.tables = [table];
    ws.analyses = [
      { id: 'nl', name: 'Line', sourceId: 't', enabled: true, spec: { kind: 'nonlinear_regression', equationId: 'linear' } } as never,
    ];
    const res = evaluateWorkspace(ws).snapshot.results['nl'] as NonlinearRegressionResult;
    expect(res.fits.map((f) => f.seriesId).sort()).toEqual(['h', 's']);
    const base = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't', analysisIds: ['nl'] });
    const spec: PlotSpec = {
      ...base,
      legend: { ...base.legend, visible: true },
      seriesStyles: hidden ? [{ seriesId: 'h', visible: false }] : [],
    };
    return buildPlotScene(spec, table, withFit ? [res] : []);
  }

  it('draws no point, curve or band of the hidden set and ranges the Y axis on the shown data only', () => {
    for (const withFit of [false, true]) {
      const doc = draw(true, withFit);
      const all = nodes(doc);
      expect(all.some((n) => n.dataAttr?.seriesId === 'h')).toBe(false);
      if (withFit) {
        expect(all.filter((n) => n.dataAttr?.role === 'fit-curve').map((n) => n.dataAttr?.seriesId)).toEqual(['s']);
      }
      const y = doc.metadata?.yDomain as Dom;
      expect(y.max).toBeGreaterThanOrEqual(5);
      expect(y.max).toBeLessThan(10);
      // Legend: only the shown set.
      const texts = all.filter((n) => n.kind === 'text').map((n) => (n.kind === 'text' ? n.text : ''));
      expect(texts).toContain('Shown');
      expect(texts).not.toContain('Hidden');
    }
  });

  it('shown again, it is drawn and stretches the axis as before', () => {
    const doc = draw(false, true);
    expect(nodes(doc).filter((n) => n.dataAttr?.role === 'fit-curve').length).toBe(2);
    expect((doc.metadata?.yDomain as Dom).max).toBeGreaterThanOrEqual(1000);
  });
});

describe('a very large XY table', () => {
  it('150 000 points build, and the X axis covers 0 – 149 999', () => {
    const n = 150_000;
    const xs = Array.from({ length: n }, (_, i) => i);
    const table: XYTable = {
      id: 't',
      name: 'Big',
      kind: 'xy',
      subcolumnFormat: 'replicates',
      xFormat: 'numbers',
      subcolumnCount: 1,
      exclusions: [],
      xValues: xs,
      series: [{ id: 's', name: 'S', subcolumns: [xs.slice()] }],
    };
    const doc = buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }), table, []);
    const x = doc.metadata?.xDomain as Dom;
    expect(x.min).toBeLessThanOrEqual(0);
    expect(x.max).toBeGreaterThanOrEqual(149_999);
  });

  it('a column graph with 150 000 values per group builds too', () => {
    const vals = Array.from({ length: 150_000 }, (_, i) => i % 1000);
    const doc = buildPlotScene(
      createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 'c' }),
      { id: 'c', name: 'C', kind: 'column', exclusions: [], columns: [{ id: 'a', name: 'A', values: vals }] },
      [],
    );
    expect((doc.metadata?.yDomain as Dom).max).toBeGreaterThanOrEqual(999);
  });
});

describe('horizontal (X) error bars', () => {
  const table: XYTable = {
    id: 't',
    name: 'X with SD',
    kind: 'xy',
    subcolumnFormat: 'replicates',
    xFormat: 'mean_sd',
    subcolumnCount: 1,
    exclusions: [],
    xValues: [2, 5],
    xError: [0.9, 0.8],
    series: [{ id: 's', name: 'S', subcolumns: [[10, 20]] }],
  };

  it('X as mean ± SD draws one horizontal bar per point, of the entered half-widths', () => {
    const doc = buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }), table, []);
    const bars = nodes(doc).filter((n) => n.dataAttr?.role === 'x-error-bar') as Array<Extract<SceneNode, { kind: 'line' }>>;
    expect(bars.length).toBe(2);
    const spans = bars
      .map((b) => [xInv(doc, Math.min(b.x1, b.x2)), xInv(doc, Math.max(b.x1, b.x2))] as const)
      .sort((a, b) => a[0] - b[0]);
    expect(spans[0]![0]).toBeCloseTo(2 - 0.9, 9);
    expect(spans[0]![1]).toBeCloseTo(2 + 0.9, 9);
    expect(spans[1]![0]).toBeCloseTo(5 - 0.8, 9);
    expect(spans[1]![1]).toBeCloseTo(5 + 0.8, 9);
    for (const b of bars) expect(b.y1).toBeCloseTo(b.y2, 9);
    // The bar ends are inside the automatic X range.
    const x = doc.metadata?.xDomain as Dom;
    expect(x.min).toBeLessThanOrEqual(1.1);
    expect(x.max).toBeGreaterThanOrEqual(5.8);
  });

  it('X entered as plain numbers draws no horizontal bar', () => {
    const doc = buildPlotScene(
      createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }),
      { ...table, xFormat: 'numbers' },
      [],
    );
    expect(nodes(doc).some((n) => n.dataAttr?.role === 'x-error-bar')).toBe(false);
  });

  it('on a log X axis a bar reaching ≤ 0 is cut at the axis (no cap there) and stays inside the plot', () => {
    const t: XYTable = { ...table, xValues: [1, 10], xError: [2, 1] };
    const spec = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' });
    const doc = buildPlotScene({ ...spec, xAxis: { ...spec.xAxis, scale: 'log10' } }, t, []);
    const box = doc.metadata?.plotBoxMm as { x: number; width: number };
    const bars = nodes(doc).filter((n) => n.dataAttr?.role === 'x-error-bar') as Array<Extract<SceneNode, { kind: 'line' }>>;
    expect(bars.length).toBe(2);
    for (const b of bars) {
      expect(Math.min(b.x1, b.x2)).toBeGreaterThanOrEqual(box.x - 1e-9);
      expect(Math.max(b.x1, b.x2)).toBeLessThanOrEqual(box.x + box.width + 1e-9);
    }
  });

  it('the methods text says what the horizontal bars show', () => {
    const node = { id: 'a', name: 'Fit', sourceId: 't', enabled: true, spec: { kind: 'nonlinear_regression', equationId: 'linear' } } as unknown as AnalysisNode;
    const ws = createEmptyWorkspace({ id: 'w', name: 'W' });
    ws.tables = [table];
    ws.analyses = [node];
    const res = evaluateWorkspace(ws).snapshot.results['a']!;
    const plot = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't', analysisIds: ['a'] });
    const text = generateMethodsParagraph(node, res, { table, linkedPlots: [plot] });
    expect(text).toContain('Horizontal error bars show the X mean ± SD');
  });
});
