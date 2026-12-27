import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  canReorderSeries,
  createDefaultPlotSpec,
  inSeriesOrder,
  moveSeries,
  parseWorkspace,
  createEmptyWorkspace,
  reverseSeries,
  tableInSeriesOrder,
  withSeriesLookForAll,
  type ColumnTable,
  type GroupedTable,
  type PlotSpec,
  type SceneNode,
  type SceneDocument,
  type XYTable,
} from '../src/index.js';

const column: ColumnTable = {
  id: 't1',
  name: 'Peak current',
  kind: 'column',
  exclusions: [{ id: 'x1', cellRef: { columnId: 'a', subcolumnIndex: 0, rowIndex: 3 }, active: true, source: 'manual', reason: 'Lost seal', timestamp: '2026-01-01T00:00:00Z' }],
  columns: [
    { id: 'a', name: 'WT', values: [1, 2, 3, 40] },
    { id: 'b', name: 'KO', values: [5, 6, 7] },
    { id: 'c', name: 'Rescue', values: [2, 3, 4] },
  ],
};

function nodes(doc: SceneDocument): { n: SceneNode; x: number }[] {
  const out: { n: SceneNode; x: number }[] = [];
  const walk = (n: SceneNode, dx: number) => {
    if (n.kind === 'group') n.children.forEach((c) => walk(c, dx + (n.translateX ?? 0)));
    else out.push({ n, x: ('x' in n && typeof n.x === 'number' ? n.x : 0) + dx });
  };
  for (const l of doc.layers) l.nodes.forEach((n) => walk(n, 0));
  return out;
}
/** Names under the axis, left to right. */
const namesAcross = (doc: SceneDocument, names: string[]) =>
  nodes(doc)
    .filter(({ n }) => n.kind === 'text' && names.includes(n.text))
    .sort((p, q) => p.x - q.x)
    .map(({ n }) => (n as { text: string }).text);
/** Every fill and stroke used for the marks, with how often: the same looks in any order. */
function looks(doc: SceneDocument): string {
  const count = new Map<string, number>();
  for (const { n } of nodes(doc)) {
    const k = [n.kind, 'fill' in n ? n.fill : '', 'stroke' in n ? n.stroke : ''].join('|');
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  return JSON.stringify([...count].sort());
}
const plotOf = (table: { id: string }, patch: Partial<PlotSpec>): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p1', name: 'Graph', kind: 'column', sourceId: table.id }),
  ...patch,
});

describe('order of the data sets on a graph', () => {
  const names = ['WT', 'KO', 'Rescue'];

  it('draws the groups left to right in the order given, each with its own looks', () => {
    const plot = plotOf(column, { kind: 'column' });
    const before = buildPlotScene(plot, column);
    const after = buildPlotScene({ ...plot, seriesOrder: ['c', 'a', 'b'] }, column);
    expect(namesAcross(before, names)).toEqual(['WT', 'KO', 'Rescue']);
    expect(namesAcross(after, names)).toEqual(['Rescue', 'WT', 'KO']);
    // Colours, symbols, and the one excluded value go with their group.
    expect(looks(after)).toBe(looks(before));
  });

  it('keeps a colour set by hand and the colour-blind preview the same', () => {
    for (const cvdSimulation of ['none', 'deuteranopia'] as const) {
      const plot = plotOf(column, { kind: 'column', cvdSimulation, seriesStyles: [{ seriesId: 'b', color: '#aa1122', symbol: 'square' }] });
      expect(looks(buildPlotScene({ ...plot, seriesOrder: ['c', 'b', 'a'] }, column))).toBe(looks(buildPlotScene(plot, column)));
    }
  });

  it('draws the same graph for the table order written out', () => {
    const plot = plotOf(column, { kind: 'column' });
    expect(buildPlotScene({ ...plot, seriesOrder: ['a', 'b', 'c'] }, column)).toEqual(buildPlotScene(plot, column));
  });

  it('keeps a bracket on the two groups it compares', () => {
    const bracket = { id: 'br', groupAId: 'a', groupBId: 'b', pValue: 0.01, labelMode: 'exact_p', visible: true } as PlotSpec['brackets'][number];
    const plot = plotOf(column, { kind: 'column', brackets: [bracket] });
    const span = (doc: SceneDocument) => {
      const ticks = Object.fromEntries(nodes(doc).filter(({ n }) => n.kind === 'text' && names.includes(n.text)).map(({ n, x }) => [(n as { text: string }).text, x]));
      const label = nodes(doc).find(({ n }) => n.kind === 'text' && /0\.01/.test(n.text))!;
      return { label: label.x, middle: (ticks.WT + ticks.KO) / 2 };
    };
    for (const seriesOrder of [undefined, ['a', 'c', 'b'], ['b', 'c', 'a']]) {
      const s = span(buildPlotScene({ ...plot, seriesOrder }, column));
      expect(s.label).toBeCloseTo(s.middle, 1);
    }
  });

  it('reorders the groups of a grouped graph and the data sets of an XY graph', () => {
    const grouped: GroupedTable = {
      id: 't2', name: 'G', kind: 'grouped', exclusions: [], rowLabels: ['Day 1', 'Day 2'], subcolumnFormat: 'replicates', subcolumnCount: 2,
      groups: [
        { id: 'a', name: 'WT', subcolumns: [[1, 2], [2, 3]] },
        { id: 'b', name: 'KO', subcolumns: [[4, 5], [5, 6]] },
      ],
    };
    const xy: XYTable = {
      id: 't3', name: 'X', kind: 'xy', exclusions: [], xFormat: 'numbers', xValues: [1, 2], subcolumnFormat: 'replicates', subcolumnCount: 1,
      series: [
        { id: 'a', name: 'WT', subcolumns: [[1, 2]] },
        { id: 'b', name: 'KO', subcolumns: [[4, 5]] },
      ],
    };
    for (const table of [grouped, xy]) {
      const base = plotOf(table, { kind: table.kind });
      const plot: PlotSpec = { ...base, legend: { ...base.legend, visible: true } };
      const legend = (p: PlotSpec) => nodes(buildPlotScene(p, table)).filter(({ n }) => n.kind === 'text' && ['WT', 'KO'].includes(n.text)).map(({ n }) => (n as { text: string }).text);
      expect(legend(plot)).toEqual(['WT', 'KO']);
      expect(legend({ ...plot, seriesOrder: ['b', 'a'] })).toEqual(['KO', 'WT']);
      expect(looks(buildPlotScene({ ...plot, seriesOrder: ['b', 'a'] }, table))).toBe(looks(buildPlotScene(plot, table)));
    }
  });

  it('puts columns added later at the end and forgets deleted ones', () => {
    expect(inSeriesOrder(column.columns, ['c', 'gone', 'a']).map((c) => c.id)).toEqual(['c', 'a', 'b']);
    expect(tableInSeriesOrder(column, undefined)).toBe(column);
    expect(tableInSeriesOrder(column, ['a', 'b', 'c'])).toBe(column);
  });

  it('moves, reverses, and drops the order once it is the table order again', () => {
    expect(moveSeries(column, undefined, 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveSeries(column, ['a', 'c', 'b'], 'c', 1)).toBeUndefined();
    expect(moveSeries(column, undefined, 'a', -1)).toBeUndefined();
    expect(moveSeries(column, undefined, 'a', 9)).toEqual(['b', 'c', 'a']);
    expect(reverseSeries(column, undefined)).toEqual(['c', 'b', 'a']);
    expect(reverseSeries(column, ['c', 'b', 'a'])).toBeUndefined();
  });

  it('is offered only where the graph has an order of its own', () => {
    expect(canReorderSeries({ kind: 'column' }, column)).toBe(true);
    expect(canReorderSeries({ kind: 'column' }, { ...column, columns: column.columns.slice(0, 1) })).toBe(false);
    expect(canReorderSeries({ kind: 'heatmap' }, column)).toBe(false);
    expect(canReorderSeries({ kind: 'column' }, undefined)).toBe(false);
  });

  it('gives one group\'s symbol to all, each keeping its colour, name and visibility', () => {
    const plot = plotOf(column, {
      kind: 'column',
      seriesStyles: [
        { seriesId: 'b', symbol: 'diamond', symbolSizePt: 6, symbolFill: 'open', symbolEdgeWidthPt: 1, color: '#aa1122' },
        { seriesId: 'c', label: 'Rescued', symbolEdgeColor: '#000000', color: '#0044cc' },
        { seriesId: 'gone', color: '#123456' },
      ],
    });
    const all = withSeriesLookForAll(plot, column, 'b', { color: false });
    const of = (p: PlotSpec, id: string) => p.seriesStyles.find((st) => st.seriesId === id)!;
    for (const id of ['a', 'b', 'c']) {
      expect(of(all, id)).toMatchObject({ symbol: 'diamond', symbolSizePt: 6, symbolFill: 'open', symbolEdgeWidthPt: 1 });
      expect(of(all, id).symbolEdgeColor).toBeUndefined();
    }
    expect([of(all, 'a').color, of(all, 'b').color, of(all, 'c').color]).toEqual([undefined, '#aa1122', '#0044cc']);
    expect(of(all, 'c').label).toBe('Rescued');
    expect(of(all, 'gone')).toEqual({ seriesId: 'gone', color: '#123456' });
    // With the colour, every group is drawn alike.
    const same = withSeriesLookForAll(plot, column, 'b', { color: true });
    expect(['a', 'b', 'c'].map((id) => of(same, id).color)).toEqual(['#aa1122', '#aa1122', '#aa1122']);
  });

  it('gives an automatic shape and colour as drawn, whatever the order on the graph', () => {
    const plot = plotOf(column, { kind: 'column', seriesOrder: ['c', 'b', 'a'] });
    const all = withSeriesLookForAll(plot, column, 'b', { color: true });
    const second = nodes(buildPlotScene(plotOf(column, { kind: 'column' }), { ...column, columns: [{ ...column.columns[0], values: [] }, column.columns[1]] }));
    const drawn = second.find(({ n }) => 'dataAttr' in n && n.dataAttr?.role === 'data-point')!.n as { fill?: string };
    expect(all.seriesStyles.map((st) => st.symbol)).toEqual(['square', 'square', 'square']);
    expect(new Set(all.seriesStyles.map((st) => st.color?.toLowerCase()))).toEqual(new Set([drawn.fill?.toLowerCase()]));
    expect(all.seriesOrder).toEqual(['c', 'b', 'a']);
    expect(withSeriesLookForAll(plot, column, 'gone', { color: true })).toBe(plot);
  });

  it('is kept in the project file', () => {
    const plot = plotOf(column, { kind: 'column', seriesOrder: ['c', 'a', 'b'] });
    const ws = parseWorkspace(JSON.parse(JSON.stringify({ ...createEmptyWorkspace(), tables: [column], plots: [plot] })));
    expect(ws.plots[0].seriesOrder).toEqual(['c', 'a', 'b']);
  });
});
