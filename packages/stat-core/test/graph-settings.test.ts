/**
 * Every setting the panel offers for a type of graph changes its drawing: the panel shows a control
 * only where `graphSettings` and `seriesStyleOptions` say so.
 */
import { describe, expect, it } from 'vitest';
import {
  bracketGroups,
  buildPlotScene,
  graphSeries,
  graphSettings,
  legendIsFramed,
  legendRowMetricsMm,
  seriesDrawsLine,
  type AxisSettings,
  type AxisSpec,
  type LegendSpec,
  type PlotSpec,
  type SceneNode,
  type SeriesStyleOverride,
} from '../src/index.js';
import { graphSamples, type GraphSample } from './support/graph-samples.js';

type Change = (g: GraphSample) => PlotSpec;
type AxisKey = 'xAxis' | 'yAxis';

const axis = (key: AxisKey, patch: Partial<AxisSpec>): Change => ({ plot }) => ({ ...plot, [key]: { ...plot[key], ...patch } });
/** The range an axis shows (0–1 for graphs that do not say). */
const shown = (g: GraphSample, key: AxisKey) => {
  const d = buildPlotScene(g.plot, g.table, g.results).metadata?.[key === 'xAxis' ? 'xDomain' : 'yDomain'];
  return { min: d?.min ?? 0, max: d?.max ?? 1 };
};
/** A change to the graph's first data set. */
const first = (patch: Partial<SeriesStyleOverride>): Change => ({ plot, table, results }) => {
  const seriesId = graphSeries(plot, table, results)[0]!.id;
  const own = plot.seriesStyles.find((st) => st.seriesId === seriesId);
  return { ...plot, seriesStyles: [...plot.seriesStyles.filter((st) => st !== own), { ...own, seriesId, ...patch }] };
};
const legend = (patch: Partial<LegendSpec>): Change => ({ plot }) => ({ ...plot, legend: { ...plot.legend, visible: true, ...patch } });

const AXIS_CHANGES: Record<keyof AxisSettings, (key: AxisKey) => Record<string, Change>> = {
  scale: (key) => ({ scale: axis(key, { scale: 'log10' }) }),
  range: (key) => ({
    minimum: (g) => { const d = shown(g, key); return axis(key, { min: d.min + (d.max - d.min) * 0.23 })(g); },
    maximum: (g) => { const d = shown(g, key); return axis(key, { max: d.max - (d.max - d.min) * 0.23 })(g); },
    gridlines: (g) => axis(key, { showGrid: !g.plot[key].showGrid })(g),
    'minor gridlines': (g) => axis(key, { showMinorGrid: !g.plot[key].showMinorGrid })(g),
  }),
  ticks: (key) => ({
    'minor ticks': (g) => axis(key, { showMinorTicks: !g.plot[key].showMinorTicks })(g),
    'number format': axis(key, { tickFormat: 'scientific' }),
    'tick step': (g) => {
      const linear = { ...g, plot: axis(key, { scale: 'linear' })(g) };
      const d = shown(linear, key);
      return axis(key, { tickStep: (d.max - d.min) / 7.3 })(linear);
    },
  }),
  direction: (key) => ({
    reverse: axis(key, { reverse: true }),
    break: (g) => {
      const linear = { ...g, plot: axis(key, { scale: 'linear' })(g) };
      const { min, max } = shown(linear, key);
      return axis(key, { axisBreak: { start: min + (max - min) * 0.3, end: min + (max - min) * 0.5, gapMm: 2.2 } })(linear);
    },
  }),
};

/** Everything the panel offers for this graph. */
function offered(g: GraphSample): Record<string, Change> {
  const { plot, table, results } = g;
  const s = graphSettings(plot, table, results);
  const out: Record<string, Change> = {
    title: ({ plot: p }) => ({ ...p, title: 'A title', showTitle: true }),
    'font size': ({ plot: p }) => ({ ...p, fontSizePt: 11 }),
    note: ({ plot: p }) => ({ ...p, annotations: [{ id: 'n', kind: 'text', text: 'A note', xMm: 40, yMm: 30, anchorSpace: 'mm' }] as PlotSpec['annotations'] }),
  };
  const add = (on: unknown, changes: Record<string, Change>, prefix = '') => {
    if (on) for (const [name, change] of Object.entries(changes)) out[prefix + name] = change;
  };
  for (const key of ['xAxis', 'yAxis'] as const) {
    const own = s[key];
    const prefix = key === 'xAxis' ? 'X ' : 'Y ';
    add(own, {
      title: axis(key, { title: 'Another title' }),
      side: axis(key, { side: key === 'xAxis' ? 'top' : 'right' }),
      hidden: axis(key, { style: 'hidden' }),
      offset: axis(key, { offsetMm: 3 }),
      numbers: axis(key, { numbersSide: 'opposite' }),
      'title place': axis(key, { titlePlacement: { align: 'end' } }),
    }, prefix);
    for (const part of ['scale', 'range', 'ticks', 'direction'] as const) add(own?.[part], AXIS_CHANGES[part](key), prefix);
  }
  for (const ax of s.referenceLines) {
    out[`reference line on ${ax}`] = (g2) => {
      const d = shown(g2, ax === 'x' ? 'xAxis' : 'yAxis');
      return { ...g2.plot, referenceLines: [{ id: 'l', axis: ax, value: (d.min + d.max) / 2 }] as PlotSpec['referenceLines'] };
    };
  }
  // One black ROC curve or one black column has no palette colour to change.
  add(s.palette, { palette: ({ plot: p }) => ({ ...p, palette: 'lancet' }) });
  add(s.legend, {
    'legend shown or hidden': ({ plot: p }) => ({ ...p, legend: { ...p.legend, visible: !p.legend.visible } }),
    'legend dragged': legend({ position: 'custom', offsetMm: { x: 30, y: 30 } }),
    'legend font': legend({ fontSizePt: 12 }),
    'legend frame': (g2) => legend({ frame: !legendIsFramed(g2.plot), frameOff: legendIsFramed(g2.plot) })(g2),
  });
  add(s.symbolSize, { 'symbol size': ({ plot: p }) => ({ ...p, symbolSizePt: 7 }) });
  add(s.barWidth, { 'bar width': ({ plot: p }) => ({ ...p, barWidthPct: 95 }) });
  add(s.errorBars, { 'error bar thickness': ({ plot: p }) => ({ ...p, errorBarWidthPt: 2 }) });
  add(s.errorBarCaps, { 'error bar caps': ({ plot: p }) => ({ ...p, errorCapWidthPt: 0 }) });
  add(s.errorBarUpOnly, { 'error bars up only': ({ plot: p }) => ({ ...p, errorBarDirection: 'up' }) });
  add(s.confidenceBand, { 'confidence band': ({ plot: p }) => ({ ...p, showConfidenceBands: !(p.showConfidenceBands ?? true) }) });
  add(s.brackets, {
    bracket: ({ plot: p, table: t }) => {
      const [a, b] = bracketGroups(p, t);
      return { ...p, brackets: [{ id: 'b', groupAId: a!.id, groupBId: b!.id, pValue: 0.01, labelMode: 'exact_p', visible: true }] };
    },
  });
  const sets = graphSeries(plot, table, results);
  if (sets.length === 0) return out;
  const { series } = s;
  add(true, { colour: first({ color: '#123456' }) }, 'data set ');
  add(s.legend || s.xAxis, { name: first({ label: 'Renamed' }) }, 'data set ');
  add(series.hide, { hidden: first({ visible: false }) }, 'data set ');
  add(series.reorder, { moved: ({ plot: p }) => ({ ...p, seriesOrder: [...sets].reverse().map((d) => d.id) }) }, 'data set ');
  add(series.symbol, { shape: first({ symbol: 'diamond' }) }, 'symbol ');
  add(series.symbol && (plot.kind !== 'survival' || plot.seriesStyles.some((st) => st.symbol)), {
    size: first({ symbolSizePt: 8 }),
    open: first({ symbolFill: 'open' }),
    fill: first({ symbolFillColor: '#abcdef' }),
    edge: first({ symbolEdgeColor: '#ff0000', symbolEdgeWidthPt: 1 }),
  }, 'symbol ');
  add(series.line, { style: first({ lineStyle: 'dotted' }) }, 'line ');
  const line = seriesDrawsLine(plot, table, sets[0]!.id, results);
  add(line, { width: first({ lineWidthPt: 3 }) }, 'line ');
  add(line && series.symbol && series.line === 'optional', { colour: first({ lineColor: '#654321' }) }, 'line ');
  add(series.fill, {
    hollow: first({ barFill: 'open' }),
    fill: first({ barFillColor: '#abcdef' }),
    strength: first({ barFillOpacity: 0.5 }),
    outline: first({ barEdgeColor: '#222222', barEdgeWidthPt: 2 }),
  }, `${series.fill} `);
  add(series.errorBar, { 'error bar colour': first({ errorBarColor: '#ff0000' }) });
  return out;
}

describe('settings offered for each type of graph', () => {
  const samples = graphSamples();

  it.each(Object.keys(samples))('%s: each one changes the drawing', (name) => {
    const g = samples[name]!;
    const draw = (plot: PlotSpec) => JSON.stringify(buildPlotScene(plot, g.table, g.results));
    const before = draw(g.plot);
    const without = Object.entries(offered(g)).filter(([, change]) => draw(change(g)) === before).map(([setting]) => setting);
    expect(without).toEqual([]);
  });

  it('puts the legend in each corner asked for, and in one of its own until then', () => {
    const corners = ['top_right', 'top_left', 'bottom_right', 'bottom_left', 'outside_right', 'outside_top'] as const;
    for (const [name, g] of Object.entries(samples)) {
      if (graphSettings(g.plot, g.table, g.results).legend !== 'corners') continue;
      const drawn = corners.map((position) => JSON.stringify(buildPlotScene(legend({ position, cornerChosen: true })(g), g.table, g.results)));
      expect(new Set(drawn).size, name).toBe(corners.length);
    }
  });

  it('keeps a legend above or beside the plot clear of it, on every graph', () => {
    const extent = (g: GraphSample, plot: PlotSpec) => {
      const doc = buildPlotScene(plot, g.table, g.results);
      // A graph laid out again for a moved axis is shifted as a whole.
      const frameOf = (n: SceneNode, dx = 0, dy = 0, inLegend = false): Extract<SceneNode, { kind: 'rect' }> | undefined => {
        if (n.kind === 'rect') return inLegend ? { ...n, x: n.x + dx, y: n.y + dy } : undefined;
        if (n.kind !== 'group') return undefined;
        return n.children.map((c) => frameOf(c, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0), inLegend || n.id === 'plot-legend')).find(Boolean);
      };
      const frame = doc.layers.find((l) => l.id === 'legend')?.nodes.map((n) => frameOf(n)).find(Boolean);
      if (frame?.kind !== 'rect') throw new Error(`no legend: ${plot.kind} ${plot.legend.position} ${plot.xAxis.side}`);
      return { doc, box: doc.metadata!.plotBoxMm!, legend: frame };
    };
    for (const [name, g] of Object.entries(samples)) {
      if (graphSettings(g.plot, g.table, g.results).legend !== 'corners') continue;
      for (const extra of [{}, { title: 'A title', showTitle: true }, { xAxis: { ...g.plot.xAxis, side: 'top' as const } }]) {
        const above = extent({ ...g }, { ...legend({ position: 'outside_top', frame: true })(g), ...extra });
        expect(above.legend.y + above.legend.height, `${name} above`).toBeLessThanOrEqual(above.box.y - (above.doc.metadata?.axisPlacement?.topBandMm ?? 0) + 0.01);
        expect(above.legend.y, name).toBeGreaterThanOrEqual(0);
        expect(above.legend.x + above.legend.width, name).toBeLessThanOrEqual(above.doc.widthMm);
        expect(above.box.height, name).toBeGreaterThan(14);
      }
      const beside = extent(g, legend({ position: 'outside_right', frame: true })(g));
      expect(beside.legend.x, `${name} beside`).toBeGreaterThanOrEqual(beside.box.x + beside.box.width - 0.01);
      expect(beside.legend.x + beside.legend.width, name).toBeLessThanOrEqual(beside.doc.widthMm);
    }
  });

  it('counts the entries a legend above the plot has no room for', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ label: `Data set ${i + 1}`, color: '#000000', swatch: 'circle' as const }));
    const rows = legendRowMetricsMm(many, 8, 80, 20);
    expect(rows.heightMm).toBeLessThanOrEqual(20);
    const last = rows.wrappedItems.at(-1)!.lines[0]!;
    expect(last).toBe(`+ ${60 - (rows.wrappedItems.length - 1)} more`);
  });

  it('offers brackets between the bars of a grouped graph, and draws those added', () => {
    const g = samples['grouped, bar_points_sd']!;
    const groups = bracketGroups(g.plot, g.table);
    expect(groups.map((x) => x.name)).toEqual(['D1: Ga', 'D1: Gb', 'D1: Gd', 'D2: Ga', 'D2: Gb', 'D2: Gd']);
    const bracket = { id: 'b', groupAId: groups[0]!.id, groupBId: groups[4]!.id, pValue: 0.01, labelMode: 'exact_p', visible: true } as PlotSpec['brackets'][number];
    const labels = (plot: PlotSpec) => JSON.stringify(buildPlotScene(plot, g.table).layers.find((l) => l.id === 'brackets'));
    expect(labels({ ...g.plot, brackets: [bracket] })).toContain('0.01');
    // A bracket to a hidden group goes with it, and comes back with it.
    expect(labels({ ...g.plot, brackets: [bracket], seriesStyles: [{ seriesId: 'b', visible: false }] })).not.toContain('0.01');
    expect(bracketGroups(samples.XY!.plot, samples.XY!.table)).toEqual([]);
  });
});
