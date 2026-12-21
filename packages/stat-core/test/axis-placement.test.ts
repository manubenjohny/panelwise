/**
 * Axis placement: the X axis along the top or bottom, the Y axis on the left or right, which
 * side of its line the numbers go, and where the axis title sits (side, alignment, dragged
 * offset). Automatic by default; the room for a moved axis moves with it.
 */
import { describe, expect, it } from 'vitest';
import {
  AxisSpecSchema,
  buildPlotScene,
  createDefaultPlotSpec,
  sceneContentBounds,
  withGraphType,
  type AxisSpec,
  type DataTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

type Line = Extract<SceneNode, { kind: 'line' }>;
type Text = Extract<SceneNode, { kind: 'text' }>;

function flat(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (nodes: readonly SceneNode[], dx: number, dy: number) => {
    for (const n of nodes) {
      if (n.kind === 'group') walk(n.children, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0));
      else if (n.kind === 'line') out.push({ ...n, x1: n.x1 + dx, x2: n.x2 + dx, y1: n.y1 + dy, y2: n.y2 + dy });
      else if (n.kind === 'text') out.push({ ...n, x: n.x + dx, y: n.y + dy });
      else out.push(n);
    }
  };
  walk(doc.layers.find((l) => l.id === layerId)?.nodes ?? [], 0, 0);
  return out;
}
const axes = (doc: SceneDocument) => flat(doc, 'axes');
function line(doc: SceneDocument, id: 'axis-x' | 'axis-y'): Line {
  const n = axes(doc).find((node) => node.kind === 'line' && node.id === id);
  if (!n) throw new Error(`no ${id}`);
  return n as Line;
}
const labels = (doc: SceneDocument) => axes(doc).filter((n): n is Text => n.kind === 'text' && !n.id);
const title = (doc: SceneDocument, id: 'axis-x-title' | 'axis-y-title') =>
  axes(doc).find((n): n is Text => n.kind === 'text' && n.id === id)!;
/** X tick labels: unrotated, centred under / over a tick. */
const xLabels = (doc: SceneDocument) => labels(doc).filter((t) => t.textAnchor === 'middle');
const yLabels = (doc: SceneDocument) => labels(doc).filter((t) => t.textAnchor !== 'middle');
const box = (doc: SceneDocument) => doc.metadata!.plotBoxMm!;

const xy: DataTable = {
  id: 'xy', name: 'Dose', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
  xValues: [0, 2.5, 5, 7.5, 10, 12.5],
  series: [
    { id: 'a', name: 'Group A', subcolumns: [[10, 30, 50, 70, 90, 110]] },
    { id: 'b', name: 'Group B', subcolumns: [[5, 20, 40, 60, 80, 100]] },
  ],
};
const plot = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'Dose', kind: 'xy', sourceId: 'xy' }),
  ...patch,
});
const withAxes = (p: PlotSpec, x: Partial<AxisSpec> = {}, y: Partial<AxisSpec> = {}): PlotSpec => ({
  ...p,
  xAxis: { ...p.xAxis, title: 'Time (s)', ...x },
  yAxis: { ...p.yAxis, title: 'Response', ...y },
});
/** Everything drawn stays on the artboard. */
function expectInside(doc: SceneDocument) {
  const b = sceneContentBounds(doc)!;
  expect(b.minX).toBeGreaterThanOrEqual(-0.05);
  expect(b.minY).toBeGreaterThanOrEqual(-0.05);
  expect(b.maxX).toBeLessThanOrEqual(doc.widthMm + 0.05);
  expect(b.maxY).toBeLessThanOrEqual(doc.heightMm + 0.05);
}

describe('default placement is unchanged', () => {
  const doc = buildPlotScene(withAxes(plot()), xy, []);
  it('X along the bottom with numbers and title below, Y on the left', () => {
    const b = box(doc);
    expect(line(doc, 'axis-x').y1).toBeCloseTo(b.y + b.height, 6);
    expect(line(doc, 'axis-y').x1).toBeCloseTo(b.x, 6);
    for (const t of xLabels(doc)) expect(t.y).toBeGreaterThan(b.y + b.height);
    for (const t of yLabels(doc)) expect(t.textAnchor).toBe('end');
    expect(title(doc, 'axis-x-title').y).toBeGreaterThan(Math.max(...xLabels(doc).map((t) => t.y)));
    expect(doc.metadata?.axisPlacement).toBeUndefined();
  });
});

describe('X axis along the top', () => {
  const base = buildPlotScene(withAxes(plot()), xy, []);
  const doc = buildPlotScene(withAxes(plot(), { side: 'top' }), xy, []);
  it('runs along the top edge with its numbers and title above it', () => {
    const b = box(doc);
    const xl = line(doc, 'axis-x');
    expect(xl.y1).toBeCloseTo(b.y, 6);
    expect(xLabels(doc).length).toBeGreaterThan(3);
    for (const t of xLabels(doc)) expect(t.y).toBeLessThan(xl.y1);
    const t = title(doc, 'axis-x-title');
    expect(t.y).toBeLessThan(Math.min(...xLabels(doc).map((l) => l.y)) - 1);
    expectInside(doc);
  });
  it('ticks point up, toward the numbers', () => {
    const xl = line(doc, 'axis-x');
    const ticks = axes(doc).filter(
      (n): n is Line => n.kind === 'line' && !n.id && n.x1 === n.x2 && Math.max(n.y1, n.y2) <= xl.y1 + 1e-6,
    );
    expect(ticks.length).toBeGreaterThan(3);
    for (const k of ticks) expect(Math.min(k.y1, k.y2)).toBeLessThan(xl.y1 - 0.5);
  });
  it('the room for it moves from the bottom to the top; the plot area does not shrink', () => {
    const b0 = box(base);
    const b1 = box(doc);
    expect(b1.y).toBeGreaterThan(b0.y + 3);
    expect(doc.heightMm - (b1.y + b1.height)).toBeLessThan(base.heightMm - (b0.y + b0.height) - 3);
    expect(b1.height).toBeGreaterThanOrEqual(b0.height - 0.5);
  });
  it('stays clear of the graph title above it', () => {
    const titled = buildPlotScene(withAxes(plot({ title: 'Dose response', showTitle: true }), { side: 'top' }), xy, []);
    const graphTitle = flat(titled, 'annotations').find((n): n is Text => n.kind === 'text' && n.dataAttr?.role === 'plot-title');
    if (!graphTitle) return; // this graph type draws no title
    const axisTop = Math.min(...axes(titled).filter((n): n is Text => n.kind === 'text').map((n) => n.y - n.fontSizePt * 0.3528 * 0.78));
    expect(graphTitle.y + graphTitle.fontSizePt * 0.3528 * 0.25).toBeLessThan(axisTop);
    expectInside(titled);
  });
});

describe('Y axis on the right', () => {
  const base = buildPlotScene(withAxes(plot()), xy, []);
  const doc = buildPlotScene(withAxes(plot(), {}, { side: 'right' }), xy, []);
  it('runs along the right edge with its numbers and title to the right', () => {
    const b = box(doc);
    const yl = line(doc, 'axis-y');
    expect(yl.x1).toBeCloseTo(b.x + b.width, 6);
    expect(yLabels(doc).length).toBeGreaterThan(3);
    for (const t of yLabels(doc)) {
      expect(t.textAnchor).toBe('start');
      expect(t.x).toBeGreaterThan(yl.x1);
    }
    expect(title(doc, 'axis-y-title').x).toBeGreaterThan(Math.max(...yLabels(doc).map((t) => t.x)));
    expectInside(doc);
  });
  it('the room moves from the left to the right', () => {
    expect(box(doc).x).toBeLessThan(box(base).x - 3);
    const rightRoom = (d: SceneDocument) => d.widthMm - (box(d).x + box(d).width);
    expect(rightRoom(doc)).toBeGreaterThan(rightRoom(base) + 3);
  });
  it('a legend beside the plot stands clear of the right-hand numbers and title', () => {
    const p = withAxes(plot(), {}, { side: 'right' });
    const withLegend = buildPlotScene({ ...p, legend: { ...p.legend, visible: true, position: 'outside_right' } }, xy, []);
    const legendTexts = flat(withLegend, 'legend').filter((n): n is Text => n.kind === 'text');
    if (legendTexts.length === 0) return;
    const yt = title(withLegend, 'axis-y-title');
    const halfLine = (yt.fontSizePt * 0.3528) / 2;
    for (const t of legendTexts) expect(t.x).toBeGreaterThan(yt.x + halfLine);
    expectInside(withLegend);
  });
});

describe('the X axis at the top crossing value (axis moved by "Crosses Y at")', () => {
  // A crossing value at or past the top of the Y range puts the X axis on the top edge: its
  // numbers and title go above it, outside the plot, instead of over the data and legend.
  const doc = buildPlotScene(withAxes(plot(), { crossesAt: 1e6 }), xy, []);
  it('numbers and title read above the axis, and everything stays on the artboard', () => {
    const xl = line(doc, 'axis-x');
    expect(xl.y1).toBeCloseTo(box(doc).y, 6);
    for (const t of xLabels(doc)) expect(t.y).toBeLessThan(xl.y1);
    expect(title(doc, 'axis-x-title').y).toBeLessThan(xl.y1);
    expectInside(doc);
  });
});

describe('numbers side', () => {
  it('X numbers above a bottom axis sit inside the plot, above the line', () => {
    const doc = buildPlotScene(withAxes(plot(), { numbersSide: 'above' }), xy, []);
    const xl = line(doc, 'axis-x');
    expect(xl.y1).toBeCloseTo(box(doc).y + box(doc).height, 6);
    for (const t of xLabels(doc)) expect(t.y).toBeLessThan(xl.y1);
    expectInside(doc);
  });
  it('Y numbers to the right of a left axis', () => {
    const doc = buildPlotScene(withAxes(plot(), {}, { numbersSide: 'right' }), xy, []);
    const yl = line(doc, 'axis-y');
    for (const t of yLabels(doc)) expect(t.x).toBeGreaterThan(yl.x1);
    expectInside(doc);
  });
  it('X axis on top with its numbers below the line', () => {
    const doc = buildPlotScene(withAxes(plot(), { side: 'top', numbersSide: 'below' }), xy, []);
    const xl = line(doc, 'axis-x');
    expect(xl.y1).toBeCloseTo(box(doc).y, 6);
    for (const t of xLabels(doc)) expect(t.y).toBeGreaterThan(xl.y1);
    expectInside(doc);
  });
});

describe('axis title placement', () => {
  const base = buildPlotScene(withAxes(plot()), xy, []);
  it('alignment along the axis: start, centre, end', () => {
    const start = buildPlotScene(withAxes(plot(), { titlePlacement: { align: 'start' } }), xy, []);
    const end = buildPlotScene(withAxes(plot(), { titlePlacement: { align: 'end' } }), xy, []);
    expect(title(start, 'axis-x-title').textAnchor).toBe('start');
    expect(title(start, 'axis-x-title').x).toBeCloseTo(box(start).x, 1);
    expect(title(end, 'axis-x-title').textAnchor).toBe('end');
    expect(title(end, 'axis-x-title').x).toBeCloseTo(box(end).x + box(end).width, 1);
    const yEnd = buildPlotScene(withAxes(plot(), {}, { titlePlacement: { align: 'end' } }), xy, []);
    expect(title(yEnd, 'axis-y-title').textAnchor).toBe('end');
    expect(title(yEnd, 'axis-y-title').y).toBeCloseTo(box(yEnd).y, 1);
  });
  it('the title on the other side of the line from the numbers', () => {
    const doc = buildPlotScene(withAxes(plot(), { titlePlacement: { side: 'above' } }), xy, []);
    const xl = line(doc, 'axis-x');
    expect(title(doc, 'axis-x-title').y).toBeLessThan(xl.y1);
    for (const t of xLabels(doc)) expect(t.y).toBeGreaterThan(xl.y1);
  });
  it('a dragged offset moves the title by that many mm', () => {
    const moved = buildPlotScene(withAxes(plot(), { titlePlacement: { offsetMm: { x: 6, y: -2 } } }), xy, []);
    const a = title(base, 'axis-x-title');
    const b = title(moved, 'axis-x-title');
    expect(b.x - a.x).toBeCloseTo(6, 1);
    expect(b.y - a.y).toBeCloseTo(-2, 1);
    const movedY = buildPlotScene(withAxes(plot(), {}, { titlePlacement: { offsetMm: { x: 1.5, y: 4 } } }), xy, []);
    expect(title(movedY, 'axis-y-title').x - title(base, 'axis-y-title').x).toBeCloseTo(1.5, 1);
    expect(title(movedY, 'axis-y-title').y - title(base, 'axis-y-title').y).toBeCloseTo(4, 1);
  });
  it('a title dragged off the artboard stays on it', () => {
    const doc = buildPlotScene(withAxes(plot(), { titlePlacement: { offsetMm: { x: 500, y: 500 } } }), xy, []);
    expectInside(doc);
  });
});

describe('other graph types and saving', () => {
  it('column graph: category names above an X axis along the top', () => {
    const column = {
      id: 'c', name: 'Change', kind: 'column', exclusions: [],
      columns: [
        { id: 'a', name: 'Control', values: [1.2, 0.8, 1.5, 1.1] },
        { id: 'b', name: 'Drug', values: [1.4, 0.9, 1.8, 1.2] },
      ],
    } as DataTable;
    const p = createDefaultPlotSpec({ id: 'pc', name: 'Change', kind: 'column', sourceId: 'c' });
    const doc = buildPlotScene({ ...p, xAxis: { ...p.xAxis, side: 'top' } }, column, []);
    const xl = line(doc, 'axis-x');
    const drug = labels(doc).find((t) => t.text === 'Drug')!;
    expect(drug.y).toBeLessThan(xl.y1);
    expectInside(doc);
  });
  it('volcano: Y axis on the right', () => {
    const N = 40;
    const mv = {
      id: 'mv', name: 'Proteins', kind: 'multiple_variables', exclusions: [],
      columns: [
        { id: 'gene', name: 'Gene', kind: 'id', values: Array.from({ length: N }, (_, i) => `g${i}`) },
        { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: Array.from({ length: N }, (_, i) => Math.sin(i) * 3) },
        { id: 'p', name: 'padj', kind: 'numeric', values: Array.from({ length: N }, (_, i) => (i + 1) / (N + 1)) },
      ],
    } as DataTable;
    const p = withGraphType(createDefaultPlotSpec({ id: 'pv', name: 'v', kind: 'xy', sourceId: 'mv' }), mv, 'volcano');
    const doc = buildPlotScene({ ...p, yAxis: { ...p.yAxis, side: 'right' } }, mv, []);
    const yl = line(doc, 'axis-y');
    expect(yl.x1).toBeCloseTo(box(doc).x + box(doc).width, 6);
    expectInside(doc);
  });
  it('the settings are saved with the project', () => {
    const p = plot();
    const parsed = AxisSpecSchema.parse({
      ...p.xAxis,
      side: 'top',
      numbersSide: 'above',
      titlePlacement: { side: 'auto', align: 'end', offsetMm: { x: 1.25, y: -3 } },
    });
    expect(parsed.side).toBe('top');
    expect(parsed.numbersSide).toBe('above');
    expect(parsed.titlePlacement).toEqual({ side: 'auto', align: 'end', offsetMm: { x: 1.25, y: -3 } });
    expect(() => AxisSpecSchema.parse({ ...p.xAxis, side: 'middle' })).toThrow();
  });
});
