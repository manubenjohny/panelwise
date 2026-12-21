/**
 * Axis crossing: an axis drawn through a value of the other axis (`AxisSpec.crossesAt`) instead of
 * along the bottom / left edge, for every graph type that shares the axis renderer.
 */
import { describe, expect, it } from 'vitest';
import {
  AxisSpecSchema,
  buildPlotScene,
  createDefaultPlotSpec,
  withGraphType,
  type DataTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

type Line = Extract<SceneNode, { kind: 'line' }>;
type Text = Extract<SceneNode, { kind: 'text' }>;

/** The axes layer's nodes, with groups (offset axes are drawn in one) flattened. */
function axesNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (nodes: readonly SceneNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'group') walk(n.children);
      else out.push(n);
    }
  };
  walk(doc.layers.find((l) => l.id === 'axes')?.nodes ?? []);
  return out;
}
function axisLine(doc: SceneDocument, id: 'axis-x' | 'axis-y'): Line {
  const n = axesNodes(doc).find((node) => node.kind === 'line' && node.id === id);
  if (!n) throw new Error(`no ${id} line`);
  return n as Line;
}
function tickLabels(doc: SceneDocument): Text[] {
  return axesNodes(doc).filter((n): n is Text => n.kind === 'text' && !n.id);
}

/** An I–V-like table: voltage −80…40 mV, current −2…1, so both axes span 0. */
const iv: DataTable = {
  id: 'iv', name: 'I–V', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
  xValues: [-80, -60, -40, -20, 0, 20, 40],
  series: [{ id: 's', name: 'Current', subcolumns: [[-2, -1.5, -1, -0.5, 0, 0.5, 1]] }],
};
const xyPlot = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'I–V', kind: 'xy', sourceId: 'iv' }),
  ...patch,
});
const withCross = (p: PlotSpec, x?: number | null, y?: number | null): PlotSpec => ({
  ...p,
  xAxis: { ...p.xAxis, crossesAt: x },
  yAxis: { ...p.yAxis, crossesAt: y },
});

describe('X axis crossing Y at a value, Y axis crossing X at a value', () => {
  const plain = buildPlotScene(xyPlot(), iv, []);
  // Positions of the value 0 on each axis, read from the plain graph's tick labels.
  const yZero = tickLabels(plain).find((t) => t.text === '0' && t.textAnchor === 'end')!.y;
  const xZero = tickLabels(plain).find((t) => t.text === '0' && t.textAnchor === 'middle')!.x;

  it('by default the axes run along the bottom and left edges', () => {
    const x = axisLine(plain, 'axis-x');
    const y = axisLine(plain, 'axis-y');
    expect(x.y1).toBeCloseTo(y.y2, 6); // the X axis is at the bottom of the Y axis
    expect(y.x1).toBeCloseTo(x.x1, 6); // the Y axis is at the left end of the X axis
    expect(x.y1).toBeGreaterThan(yZero + 1);
    expect(y.x1).toBeLessThan(xZero - 1);
  });

  it('the X axis runs through y = 0, with its ticks and labels', () => {
    const doc = buildPlotScene(withCross(xyPlot(), 0), iv, []);
    const x = axisLine(doc, 'axis-x');
    expect(x.y1).toBeCloseTo(yZero, 6);
    expect(x.y2).toBeCloseTo(yZero, 6);
    // Its numeric tick labels sit just below the moved line, not at the bottom edge.
    const label = tickLabels(doc).find((t) => t.text === '\u221250' && t.textAnchor === 'middle')!;
    expect(label.y).toBeGreaterThan(yZero);
    expect(label.y).toBeLessThan(yZero + 6);
    // The Y axis stays at the left edge.
    expect(axisLine(doc, 'axis-y').x1).toBeCloseTo(axisLine(plain, 'axis-y').x1, 6);
  });

  it('the Y axis runs through x = 0, with its ticks and labels', () => {
    const doc = buildPlotScene(withCross(xyPlot(), null, 0), iv, []);
    const y = axisLine(doc, 'axis-y');
    expect(y.x1).toBeCloseTo(xZero, 6);
    const label = tickLabels(doc).find((t) => t.text === '\u22121' && t.textAnchor === 'end')!;
    expect(label.x).toBeLessThan(xZero);
    expect(label.x).toBeGreaterThan(xZero - 4);
    expect(axisLine(doc, 'axis-x').y1).toBeCloseTo(axisLine(plain, 'axis-x').y1, 6);
  });

  it('both through the origin: the two 0 labels that would sit on the other axis are left out', () => {
    const doc = buildPlotScene(withCross(xyPlot(), 0, 0), iv, []);
    expect(axisLine(doc, 'axis-x').y1).toBeCloseTo(yZero, 6);
    expect(axisLine(doc, 'axis-y').x1).toBeCloseTo(xZero, 6);
    expect(tickLabels(doc).filter((t) => t.text === '0')).toHaveLength(0);
    // Every other tick label is still there.
    expect(tickLabels(doc).length).toBe(tickLabels(plain).length - 2);
    // Axis titles stay outside the plot area, where they were.
    const title = (d: SceneDocument, id: string) => axesNodes(d).find((n) => n.id === id) as Text;
    expect(title(doc, 'axis-x-title').y).toBeCloseTo(title(plain, 'axis-x-title').y, 6);
    expect(title(doc, 'axis-y-title').x).toBeCloseTo(title(plain, 'axis-y-title').x, 6);
  });

  it('a value outside the axis range puts the axis at the nearest edge', () => {
    const top = buildPlotScene(withCross(xyPlot(), 1e6), iv, []);
    expect(axisLine(top, 'axis-x').y1).toBeCloseTo(axisLine(top, 'axis-y').y1, 6); // top of the plot
    const right = buildPlotScene(withCross(xyPlot(), null, 1e6), iv, []);
    expect(axisLine(right, 'axis-y').x1).toBeCloseTo(axisLine(right, 'axis-x').x2, 6); // right edge
  });

  it('a crossing value a log axis cannot show (≤ 0) is ignored', () => {
    const positive: DataTable = { ...iv, series: [{ id: 's', name: 'Current', subcolumns: [[1, 2, 5, 10, 20, 50, 100]] }] };
    const logPlot = xyPlot({ yAxis: { ...xyPlot().yAxis, scale: 'log10' } });
    const plainLog = buildPlotScene(logPlot, positive, []);
    const crossed = buildPlotScene(withCross(logPlot, -5), positive, []);
    expect(axisLine(crossed, 'axis-x').y1).toBeCloseTo(axisLine(plainLog, 'axis-x').y1, 6);
  });

  it('an axis that crosses inside the plot is not offset', () => {
    const offset = xyPlot({ xAxis: { ...xyPlot().xAxis, offsetMm: 3 } });
    const doc = buildPlotScene(withCross(offset, 0), iv, []);
    // y = 0 on this graph's own Y axis (its margins differ a little from the plain graph's).
    const zero = tickLabels(doc).find((t) => t.text === '0' && t.textAnchor === 'end')!.y;
    expect(axisLine(doc, 'axis-x').y1).toBeCloseTo(zero, 6);
    expect(axisLine(doc, 'axis-x').x1).toBeCloseTo(axisLine(doc, 'axis-y').x1, 6); // no corner gap
  });

  it('hidden and scale-bar axes are not moved (there is no axis line to move)', () => {
    const hidden = xyPlot({ xAxis: { ...xyPlot().xAxis, style: 'hidden', crossesAt: 0 } });
    const doc = buildPlotScene(hidden, iv, []);
    expect(axesNodes(doc).some((n) => n.kind === 'line' && n.id === 'axis-x')).toBe(false);
  });

  it('is saved with the project', () => {
    expect(AxisSpecSchema.parse({ title: 'Current', scale: 'linear', crossesAt: 0 }).crossesAt).toBe(0);
    expect(AxisSpecSchema.parse({ title: 'Current', scale: 'linear', crossesAt: null }).crossesAt).toBeNull();
    expect(AxisSpecSchema.parse({ title: 'Current', scale: 'linear' }).crossesAt).toBeUndefined();
    expect(() => AxisSpecSchema.parse({ title: 'Current', scale: 'linear', crossesAt: Number.NaN })).toThrow();
  });
});

describe('graphs with categories on X: the X axis can cross Y, the Y axis stays at the left', () => {
  const column: DataTable = {
    id: 'c', name: 'Change', kind: 'column', subcolumnFormat: 'replicates', exclusions: [],
    columns: [
      { id: 'a', name: 'Control', values: [1.2, 0.8, 1.5, 1.1] },
      { id: 'b', name: 'Drug', values: [-1.4, -0.9, -1.8, -1.2] },
    ],
  } as DataTable;

  it('column graph: X axis through y = 0, category names stay along the bottom', () => {
    const p = createDefaultPlotSpec({ id: 'pc', name: 'Change', kind: 'column', sourceId: 'c' });
    const plain = buildPlotScene(p, column, []);
    const doc = buildPlotScene(withCross(p, 0, 5), column, []);
    const zeroY = tickLabels(plain).find((t) => t.text === '0' && t.textAnchor === 'end')!.y;
    expect(axisLine(doc, 'axis-x').y1).toBeCloseTo(zeroY, 6);
    const name = (d: SceneDocument) => tickLabels(d).find((t) => t.text === 'Drug')!;
    expect(name(doc).y).toBeCloseTo(name(plain).y, 6);
    // A categorical X axis has no X value to cross at: the Y axis is not moved.
    expect(axisLine(doc, 'axis-y').x1).toBeCloseTo(axisLine(plain, 'axis-y').x1, 6);
  });

  it('grouped graph: X axis through y = 0', () => {
    const grouped: DataTable = {
      id: 'g', name: 'Rows', kind: 'grouped', subcolumnFormat: 'replicates', subcolumnCount: 2, exclusions: [],
      rowLabels: ['Day 1', 'Day 2'],
      groups: [
        { id: 'a', name: 'WT', subcolumns: [[1, 2], [1.5, 2.5]] },
        { id: 'b', name: 'KO', subcolumns: [[-1, -2], [-1.5, -0.5]] },
      ],
    } as DataTable;
    const p = createDefaultPlotSpec({ id: 'pg', name: 'Rows', kind: 'grouped', sourceId: 'g' });
    const plain = buildPlotScene(p, grouped, []);
    const doc = buildPlotScene(withCross(p, 0), grouped, []);
    expect(axisLine(doc, 'axis-x').y1).toBeLessThan(axisLine(plain, 'axis-x').y1 - 1);
  });
});

describe('other graph types that share the axis renderer', () => {
  const N = 60;
  const mv = {
    id: 'mv', name: 'Proteins', kind: 'multiple_variables', exclusions: [],
    columns: [
      { id: 'gene', name: 'Gene', kind: 'id', values: Array.from({ length: N }, (_, i) => `g${i}`) },
      { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: Array.from({ length: N }, (_, i) => Math.sin(i) * 3) },
      { id: 'p', name: 'padj', kind: 'numeric', values: Array.from({ length: N }, (_, i) => (i + 1) / (N + 1)) },
    ],
  } as DataTable;

  it('volcano: the Y axis can run through log2 fold change 0', () => {
    const p = withGraphType(createDefaultPlotSpec({ id: 'pv', name: 'v', kind: 'xy', sourceId: 'mv' }), mv, 'volcano');
    const plain = buildPlotScene(p, mv, []);
    const doc = buildPlotScene(withCross(p, null, 0), mv, []);
    expect(axisLine(doc, 'axis-y').x1).toBeGreaterThan(axisLine(plain, 'axis-y').x1 + 5);
  });

  it('mass spectrum: the X axis can be raised to a value', () => {
    const xs = Array.from({ length: 40 }, (_, i) => 100 + i * 5);
    const ms: DataTable = {
      id: 'ms', name: 'Spectrum', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
      xValues: xs, series: [{ id: 's', name: 'Intensity', subcolumns: [xs.map((_, i) => ((i * 37) % 100) * 10)] }],
    };
    const p = withGraphType(createDefaultPlotSpec({ id: 'ps', name: 's', kind: 'xy', sourceId: 'ms' }), ms, 'spectrum');
    const plain = buildPlotScene(p, ms, []);
    const doc = buildPlotScene(withCross(p, 500), ms, []);
    expect(axisLine(doc, 'axis-x').y1).toBeLessThan(axisLine(plain, 'axis-x').y1 - 5);
  });
});
