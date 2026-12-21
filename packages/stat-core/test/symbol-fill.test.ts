/**
 * Open / filled symbols with their own fill colour, edge colour and edge width (per data set):
 * the shared rule (`resolveSeriesMarkerStyle`), the XY / column / grouped / SuperPlot renderers,
 * legend parity, the schema round trip, and unchanged drawing when nothing is set.
 */
import { describe, expect, it } from 'vitest';
import {
  FILLED_SYMBOL_EDGE_PT,
  OPEN_SYMBOL_EDGE_PT,
  PT_TO_MM,
  PlotSpecSchema,
  buildPlotScene,
  createDefaultPlotSpec,
  renderSceneToSvg,
  resolveSeriesMarkerStyle,
  type ColumnTable,
  type GroupedTable,
  type NestedTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type SeriesStyleOverride,
  type XYTable,
} from '../src/index.js';

const BLUE = '#0072B2';
const ORANGE = '#D55E00';

function walk(nodes: readonly SceneNode[], out: SceneNode[] = []): SceneNode[] {
  for (const n of nodes) {
    out.push(n);
    if (n.kind === 'group') walk(n.children, out);
  }
  return out;
}

function layerNodes(doc: SceneDocument, id: string): SceneNode[] {
  return walk(doc.layers.find((l) => l.id === id)?.nodes ?? []);
}

/** Data-layer symbols of one role (and data set, when given). */
function points(doc: SceneDocument, role: string, key?: [string, string]): SceneNode[] {
  return layerNodes(doc, 'data-points').filter(
    (n) => n.dataAttr?.role === role && (!key || n.dataAttr?.[key[0]] === key[1]),
  );
}

/** Circle swatches of the legend, in item order. */
function legendCircles(doc: SceneDocument): SceneNode[] {
  return layerNodes(doc, 'legend').filter((n) => n.kind === 'circle');
}

const style = (n: SceneNode) => {
  const s = n as SceneNode & {
    fill?: string;
    fillOpacity?: number;
    stroke?: string;
    strokeWidth?: number;
    strokeOpacity?: number;
  };
  return { fill: s.fill, fillOpacity: s.fillOpacity, stroke: s.stroke, strokeWidth: s.strokeWidth, strokeOpacity: s.strokeOpacity };
};

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const xyTable: XYTable = {
  id: 'xy',
  name: 'Dose response',
  kind: 'xy',
  xFormat: 'numbers',
  subcolumnFormat: 'replicates',
  subcolumnCount: 1,
  exclusions: [],
  xValues: [1, 2, 3, 4, 5],
  series: [
    { id: 'ctl', name: 'Control', subcolumns: [[2, 4, 6, 8, 10]] },
    { id: 'drug', name: 'Drug', subcolumns: [[1, 2, 3, 4, 5]] },
  ],
};

const xyReplicates: XYTable = {
  ...xyTable,
  id: 'xy3',
  subcolumnCount: 3,
  series: [
    { id: 'ctl', name: 'Control', subcolumns: [[2, 4, 6, 8, 10], [2.5, 4.4, 6.3, 8.2, 10.4], [1.7, 3.8, 5.6, 7.7, 9.6]] },
    { id: 'drug', name: 'Drug', subcolumns: [[1, 2, 3, 4, 5], [1.2, 2.3, 3.1, 4.4, 5.2], [0.8, 1.9, 2.8, 3.7, 4.9]] },
  ],
};

const columnTable: ColumnTable = {
  id: 'col',
  name: 'Amplitudes',
  kind: 'column',
  columns: [
    { id: 'a', name: 'Control', values: [10.1, 10.4, 9.8, 10.2, 9.9] },
    { id: 'b', name: 'Drug', values: [14.1, 14.4, 13.8, 14.2, 13.9] },
  ],
  exclusions: [],
};

const groupedTable: GroupedTable = {
  id: 'grp',
  name: 'Two-way',
  kind: 'grouped',
  rowLabels: ['WT', 'KO'],
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions: [],
  groups: [
    { id: 'g1', name: 'Vehicle', subcolumns: [[5, 6], [5.5, 6.2], [4.8, 5.9]] },
    { id: 'g2', name: 'Drug', subcolumns: [[7, 8], [7.4, 8.3], [6.9, 7.8]] },
  ],
};

const nestedTable: NestedTable = {
  id: 'nt',
  name: 'Nested',
  kind: 'nested',
  exclusions: [],
  groups: [
    {
      id: 'c1',
      name: 'Control',
      replicates: [
        { id: 'c1r1', name: 'Exp 1', batchId: 'E1', values: [4.1, 5.0, 4.6] },
        { id: 'c1r2', name: 'Exp 2', batchId: 'E2', values: [5.2, 5.9, 6.1] },
      ],
    },
    {
      id: 'c2',
      name: 'Drug',
      replicates: [
        { id: 'c2r1', name: 'Exp 1', batchId: 'E1', values: [6.8, 6.0, 7.2] },
        { id: 'c2r2', name: 'Exp 2', batchId: 'E2', values: [7.1, 8.3, 7.7] },
      ],
    },
  ],
};

function xySpec(styles: SeriesStyleOverride[], extra: Partial<PlotSpec> = {}): PlotSpec {
  return {
    ...createDefaultPlotSpec({ id: 'p', name: 'XY', sourceId: 'xy', kind: 'xy' }),
    seriesStyles: styles,
    ...extra,
  };
}

const twoColors = (extra: Partial<SeriesStyleOverride> = {}): SeriesStyleOverride[] => [
  { seriesId: 'ctl', color: BLUE, symbol: 'circle', ...extra },
  { seriesId: 'drug', color: ORANGE, symbol: 'circle' },
];

// ---------------------------------------------------------------------------------------------
// The shared rule
// ---------------------------------------------------------------------------------------------

describe('resolveSeriesMarkerStyle', () => {
  const defaults = { fillOpacity: 0.9, stroke: '#FFFFFF', strokeWidth: 0.18 };

  it("returns the renderer's own style, keys and all, when nothing is set", () => {
    expect(resolveSeriesMarkerStyle(undefined, BLUE, defaults)).toStrictEqual({ fill: BLUE, ...defaults });
    expect(resolveSeriesMarkerStyle({}, BLUE, defaults)).toStrictEqual({ fill: BLUE, ...defaults });
    expect(resolveSeriesMarkerStyle({ symbolFill: 'filled' }, BLUE, defaults)).toStrictEqual({ fill: BLUE, ...defaults });
    const behind = { fillOpacity: 0.35, stroke: undefined, strokeWidth: 0 };
    expect(resolveSeriesMarkerStyle(undefined, BLUE, behind)).toStrictEqual({ fill: BLUE, ...behind });
  });

  it('draws an open symbol hollow, edged in the data set colour at 0.75 pt', () => {
    expect(resolveSeriesMarkerStyle({ symbolFill: 'open' }, BLUE, defaults)).toStrictEqual({
      fill: 'none',
      stroke: BLUE,
      strokeWidth: OPEN_SYMBOL_EDGE_PT * PT_TO_MM,
    });
    expect(OPEN_SYMBOL_EDGE_PT).toBe(0.75);
  });

  it('uses the edge colour and width of an open symbol when set, and fades it on request', () => {
    expect(
      resolveSeriesMarkerStyle({ symbolFill: 'open', symbolEdgeColor: '#000000', symbolEdgeWidthPt: 1.5, symbolFillColor: '#FF0000' }, BLUE, defaults, {
        edgeOpacity: 0.5,
      }),
    ).toStrictEqual({ fill: 'none', stroke: '#000000', strokeWidth: 1.5 * PT_TO_MM, strokeOpacity: 0.5 });
  });

  it('fills with the fill colour and keeps the default white edge', () => {
    expect(resolveSeriesMarkerStyle({ symbolFillColor: '#CCCCCC' }, BLUE, defaults)).toStrictEqual({
      fill: '#CCCCCC',
      fillOpacity: 0.9,
      stroke: '#FFFFFF',
      strokeWidth: 0.18,
    });
  });

  it('gives a filled symbol with an edge colour a 0.5 pt edge (or its own width)', () => {
    const thin = { fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.14 };
    expect(resolveSeriesMarkerStyle({ symbolEdgeColor: '#000000' }, BLUE, thin)).toStrictEqual({
      fill: BLUE,
      fillOpacity: 0.85,
      stroke: '#000000',
      strokeWidth: FILLED_SYMBOL_EDGE_PT * PT_TO_MM,
    });
    expect(FILLED_SYMBOL_EDGE_PT).toBe(0.5);
    expect(resolveSeriesMarkerStyle({ symbolEdgeColor: '#000000', symbolEdgeWidthPt: 2 }, BLUE, defaults).strokeWidth).toBeCloseTo(
      2 * PT_TO_MM,
      12,
    );
    // A thicker default edge (SuperPlot means) is kept when only the colour changes.
    expect(
      resolveSeriesMarkerStyle({ symbolEdgeColor: '#000000' }, BLUE, { stroke: '#FFFFFF', strokeWidth: 0.75 * PT_TO_MM }).strokeWidth,
    ).toBeCloseTo(0.75 * PT_TO_MM, 12);
  });

  it('widens the default white edge when only a width is set, and draws none at 0 pt', () => {
    expect(resolveSeriesMarkerStyle({ symbolEdgeWidthPt: 1 }, BLUE, defaults)).toMatchObject({ stroke: '#FFFFFF', strokeWidth: PT_TO_MM });
    expect(resolveSeriesMarkerStyle({ symbolEdgeWidthPt: 1 }, BLUE, { fillOpacity: 0.35, strokeWidth: 0 })).toMatchObject({
      stroke: '#FFFFFF',
      strokeWidth: PT_TO_MM,
    });
    expect(resolveSeriesMarkerStyle({ symbolEdgeWidthPt: 0, symbolEdgeColor: '#000000' }, BLUE, defaults)).toMatchObject({
      fill: BLUE,
      stroke: 'none',
    });
  });
});

// ---------------------------------------------------------------------------------------------
// XY graphs
// ---------------------------------------------------------------------------------------------

describe('XY graph symbols', () => {
  it('draws an open data set hollow and leaves the other data set filled', () => {
    const doc = buildPlotScene(xySpec(twoColors({ symbolFill: 'open' })), xyTable, []);
    const open = points(doc, 'data-point', ['seriesId', 'ctl']);
    const filled = points(doc, 'data-point', ['seriesId', 'drug']);
    expect(open).toHaveLength(5);
    expect(filled).toHaveLength(5);
    for (const n of open) {
      expect(style(n)).toMatchObject({ fill: 'none', stroke: BLUE });
      expect(style(n).strokeWidth).toBeCloseTo(0.75 * PT_TO_MM, 12);
      expect(style(n).fillOpacity).toBeUndefined();
    }
    for (const n of filled) expect(style(n)).toMatchObject({ fill: ORANGE, fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.16 });
  });

  it('uses custom fill and edge colours and the edge width', () => {
    const doc = buildPlotScene(
      xySpec(twoColors({ symbolFillColor: '#FFFFFF', symbolEdgeColor: '#000000', symbolEdgeWidthPt: 1.25 })),
      xyTable,
      [],
    );
    for (const n of points(doc, 'data-point', ['seriesId', 'ctl'])) {
      expect(style(n)).toMatchObject({ fill: '#FFFFFF', fillOpacity: 0.85, stroke: '#000000' });
      expect(style(n).strokeWidth).toBeCloseTo(1.25 * PT_TO_MM, 12);
    }
  });

  it('styles mean symbols and the lighter replicates behind them', () => {
    const doc = buildPlotScene(
      xySpec(twoColors({ symbolFill: 'open' }), { xy: { points: 'mean_and_each', connect: false } }),
      xyReplicates,
      [],
    );
    const means = points(doc, 'data-point', ['seriesId', 'ctl']);
    const reps = points(doc, 'replicate-point', ['seriesId', 'ctl']);
    expect(means).toHaveLength(5);
    expect(reps).toHaveLength(15);
    for (const n of means) expect(style(n)).toMatchObject({ fill: 'none', stroke: BLUE, strokeOpacity: undefined });
    for (const n of reps) expect(style(n)).toMatchObject({ fill: 'none', stroke: BLUE, strokeOpacity: 0.5 });
    // The filled data set keeps today's look: faded replicates without an edge.
    for (const n of points(doc, 'replicate-point', ['seriesId', 'drug'])) {
      expect(style(n)).toMatchObject({ fill: ORANGE, fillOpacity: 0.35, stroke: undefined, strokeWidth: 0 });
    }
  });

  it('styles summary-data (mean / SD / N) symbols', () => {
    const summary: XYTable = {
      ...xyTable,
      id: 'xys',
      subcolumnFormat: 'mean_sd_n',
      subcolumnCount: 3,
      series: [
        { id: 'ctl', name: 'Control', subcolumns: [[2, 4, 6], [0.5, 0.5, 0.5], [3, 3, 3]] },
        { id: 'drug', name: 'Drug', subcolumns: [[1, 2, 3], [0.4, 0.4, 0.4], [3, 3, 3]] },
      ],
      xValues: [1, 2, 3],
    };
    const doc = buildPlotScene(xySpec(twoColors({ symbolEdgeColor: '#222222' })), summary, []);
    for (const n of points(doc, 'data-point', ['seriesId', 'ctl'])) {
      expect(style(n)).toMatchObject({ fill: BLUE, fillOpacity: 0.9, stroke: '#222222' });
      // 0.5 pt, or the default edge's 0.18 mm (0.51 pt) where that is wider.
      expect(style(n).strokeWidth).toBeCloseTo(Math.max(0.5 * PT_TO_MM, 0.18), 12);
    }
  });

  it('draws the legend swatch like the data points', () => {
    const doc = buildPlotScene(
      xySpec(twoColors({ symbolFill: 'open', symbolEdgeColor: '#111111', symbolEdgeWidthPt: 1 })),
      xyTable,
      [],
    );
    const [ctl, drug] = legendCircles(doc);
    expect(ctl).toBeDefined();
    const dataStyle = style(points(doc, 'data-point', ['seriesId', 'ctl'])[0]!);
    expect(style(ctl!)).toMatchObject({ fill: 'none', stroke: '#111111' });
    expect(style(ctl!).strokeWidth).toBeCloseTo(dataStyle.strokeWidth!, 12);
    expect(style(drug!)).toMatchObject({ fill: ORANGE, stroke: '#FFFFFF', strokeWidth: 0.15 });
  });

  it('shows custom symbol colours through the colour-blind preview', () => {
    const doc = buildPlotScene(
      xySpec(twoColors({ symbolFillColor: '#FF0000', symbolEdgeColor: '#00FF00' }), { cvdSimulation: 'achromatopsia' }),
      xyTable,
      [],
    );
    const n = style(points(doc, 'data-point', ['seriesId', 'ctl'])[0]!);
    for (const c of [n.fill!, n.stroke!]) {
      expect(c).toMatch(/^#([0-9A-F]{2})\1\1$/i); // grey
    }
    expect(n.fill).not.toBe('#FF0000');
  });

  it('renders byte-identical SVG when nothing (or only "filled") is set', () => {
    const plain = renderSceneToSvg(buildPlotScene(xySpec(twoColors()), xyReplicates, []));
    const filled = renderSceneToSvg(
      buildPlotScene(
        xySpec([
          { seriesId: 'ctl', color: BLUE, symbol: 'circle', symbolFill: 'filled' },
          { seriesId: 'drug', color: ORANGE, symbol: 'circle', symbolFill: 'filled' },
        ]),
        xyReplicates,
        [],
      ),
    );
    expect(filled).toBe(plain);
    // And today's literal styles are what a default graph draws.
    const doc = buildPlotScene(xySpec([]), xyTable, []);
    const first = style(points(doc, 'data-point')[0]!);
    expect(first).toMatchObject({ fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.16 });
    expect(Object.keys(legendCircles(doc)[0]!).sort()).toEqual(['cx', 'cy', 'fill', 'kind', 'r', 'stroke', 'strokeWidth']);
  });
});

// ---------------------------------------------------------------------------------------------
// Column, grouped and SuperPlot graphs
// ---------------------------------------------------------------------------------------------

describe('column and grouped graph symbols', () => {
  const colSpec = (styles: SeriesStyleOverride[]): PlotSpec => ({
    ...createDefaultPlotSpec({ id: 'c', name: 'Col', sourceId: 'col', kind: 'column', representation: 'points_mean_sd' }),
    legend: { visible: true, position: 'top_right', frame: false },
    seriesStyles: styles,
  });

  it('draws open and custom-coloured column points, the legend matching', () => {
    const doc = buildPlotScene(
      colSpec([
        { seriesId: 'a', color: BLUE, symbol: 'circle', symbolFill: 'open', symbolEdgeWidthPt: 1 },
        { seriesId: 'b', color: ORANGE, symbol: 'circle', symbolFillColor: '#EEEEEE', symbolEdgeColor: '#000000' },
      ]),
      columnTable,
      [],
    );
    const a = points(doc, 'data-point', ['groupId', 'a']);
    const b = points(doc, 'data-point', ['groupId', 'b']);
    expect(a).toHaveLength(5);
    expect(b).toHaveLength(5);
    for (const n of a) {
      expect(style(n)).toMatchObject({ fill: 'none', stroke: BLUE });
      expect(style(n).strokeWidth).toBeCloseTo(PT_TO_MM, 12);
    }
    for (const n of b) {
      expect(style(n)).toMatchObject({ fill: '#EEEEEE', fillOpacity: 0.85, stroke: '#000000' });
      expect(style(n).strokeWidth).toBeCloseTo(0.5 * PT_TO_MM, 12);
    }
    const [la, lb] = legendCircles(doc);
    expect(style(la!)).toMatchObject({ fill: 'none', stroke: BLUE });
    expect(style(la!).strokeWidth).toBeCloseTo(PT_TO_MM, 12);
    expect(style(lb!)).toMatchObject({ fill: '#EEEEEE', stroke: '#000000' });
  });

  it('leaves column graphs byte-identical when nothing is set', () => {
    const base = colSpec([{ seriesId: 'a', color: BLUE, symbol: 'circle' }]);
    const plain = renderSceneToSvg(buildPlotScene(base, columnTable, []));
    const filled = renderSceneToSvg(
      buildPlotScene({ ...base, seriesStyles: [{ seriesId: 'a', color: BLUE, symbol: 'circle', symbolFill: 'filled' }] }, columnTable, []),
    );
    expect(filled).toBe(plain);
    const n = style(points(buildPlotScene(base, columnTable, []), 'data-point', ['groupId', 'a'])[0]!);
    expect(n).toMatchObject({ fill: BLUE, fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.14 });
  });

  it('draws open grouped points for one data set in every row, the legend matching', () => {
    const spec: PlotSpec = {
      ...createDefaultPlotSpec({ id: 'g', name: 'Grouped', sourceId: 'grp', kind: 'grouped', representation: 'points_mean_sd' }),
      seriesStyles: [
        { seriesId: 'g1', color: BLUE, symbol: 'circle', symbolFill: 'open' },
        { seriesId: 'g2', color: ORANGE, symbol: 'circle' },
      ],
    };
    const doc = buildPlotScene(spec, groupedTable, []);
    const g1 = layerNodes(doc, 'data-points').filter((n) => n.dataAttr?.role === 'data-point' && n.dataAttr.groupId?.endsWith('::g1'));
    const g2 = layerNodes(doc, 'data-points').filter((n) => n.dataAttr?.role === 'data-point' && n.dataAttr.groupId?.endsWith('::g2'));
    expect(g1).toHaveLength(6);
    for (const n of g1) expect(style(n)).toMatchObject({ fill: 'none', stroke: BLUE });
    for (const n of g2) expect(style(n)).toMatchObject({ fill: ORANGE, stroke: '#FFFFFF' });
    const [l1, l2] = legendCircles(doc);
    expect(style(l1!)).toMatchObject({ fill: 'none', stroke: BLUE });
    expect(style(l2!)).toMatchObject({ fill: ORANGE, stroke: '#FFFFFF', strokeWidth: 0.15 });
  });
});

describe('SuperPlot experiment means', () => {
  const spSpec = (styles: SeriesStyleOverride[]): PlotSpec => ({
    ...createDefaultPlotSpec({ id: 's', name: 'Super', sourceId: 'nt', kind: 'superplot' }),
    seriesStyles: styles,
  });

  it("draws a condition's experiment means open in each experiment's colour", () => {
    const plain = buildPlotScene(spSpec([]), nestedTable, []);
    const doc = buildPlotScene(spSpec([{ seriesId: 'c2', symbolFill: 'open' }]), nestedTable, []);
    const means = (d: SceneDocument, cond: string) => points(d, 'bio-replicate-mean', ['condition', cond]);
    expect(means(doc, 'Drug')).toHaveLength(2);
    means(doc, 'Drug').forEach((n, i) => {
      const before = style(means(plain, 'Drug')[i]!);
      expect(style(n)).toMatchObject({ fill: 'none', stroke: before.fill });
      expect(style(n).strokeWidth).toBeCloseTo(0.75 * PT_TO_MM, 12);
    });
    // The other condition is untouched.
    expect(means(doc, 'Control').map(style)).toEqual(means(plain, 'Control').map(style));
    // Conditions differ, so the experiment legend keeps its usual swatch.
    expect(legendCircles(doc).map(style)).toEqual(legendCircles(plain).map(style));
  });

  it('turns the experiment legend open when every condition is open', () => {
    const doc = buildPlotScene(
      spSpec([
        { seriesId: 'c1', symbolFill: 'open' },
        { seriesId: 'c2', symbolFill: 'open' },
      ]),
      nestedTable,
      [],
    );
    const swatches = legendCircles(doc);
    expect(swatches.length).toBeGreaterThan(0);
    for (const n of swatches) expect(style(n)).toMatchObject({ fill: 'none' });
  });

  it('leaves SuperPlots byte-identical when nothing is set', () => {
    const plain = renderSceneToSvg(buildPlotScene(spSpec([]), nestedTable, []));
    const filled = renderSceneToSvg(buildPlotScene(spSpec([{ seriesId: 'c1', symbolFill: 'filled' }]), nestedTable, []));
    expect(filled).toBe(plain);
  });
});

// ---------------------------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------------------------

describe('series symbol settings in the schema', () => {
  const withStyles = (styles: unknown[]) => ({ ...xySpec([]), seriesStyles: styles });

  it('keeps the fill / edge settings through zod', () => {
    const style: SeriesStyleOverride = {
      seriesId: 'ctl',
      symbolFill: 'open',
      symbolFillColor: '#EEEEEE',
      symbolEdgeColor: '#000000',
      symbolEdgeWidthPt: 1.25,
    };
    const parsed = PlotSpecSchema.parse(withStyles([style]));
    expect(parsed.seriesStyles[0]).toEqual(style);
    // A spec without them parses without adding any.
    const bare = PlotSpecSchema.parse(withStyles([{ seriesId: 'ctl', color: BLUE }]));
    expect(Object.keys(bare.seriesStyles[0]!).sort()).toEqual(['color', 'seriesId']);
  });

  it('rejects an unknown fill mode or a negative edge width', () => {
    expect(() => PlotSpecSchema.parse(withStyles([{ seriesId: 'ctl', symbolFill: 'hollow' }]))).toThrow();
    expect(() => PlotSpecSchema.parse(withStyles([{ seriesId: 'ctl', symbolEdgeWidthPt: -1 }]))).toThrow();
    expect(() => PlotSpecSchema.parse(withStyles([{ seriesId: 'ctl', symbolEdgeWidthPt: 0 }]))).not.toThrow();
  });
});
