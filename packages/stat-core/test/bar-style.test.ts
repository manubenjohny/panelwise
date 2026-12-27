/** Bars, boxes, error bars, tick spacing and legend frames as the user sets them. */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  barWidthMm,
  errorCapHalfMm,
  legendCornerIsAutomatic,
  legendIsFramed,
  resolveSeriesBarStyle,
  withSeriesLookForAll,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';
import { graphSamples, type GraphSample } from './support/graph-samples.js';

const PT = 25.4 / 72;
const samples = graphSamples();

function flat(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => (n.kind === 'group' ? n.children.forEach(walk) : out.push(n));
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}
const draw = (g: GraphSample, patch: Partial<PlotSpec> = {}) => buildPlotScene({ ...g.plot, ...patch }, g.table, g.results);
const withRole = (doc: SceneDocument, role: string) => flat(doc).filter((n) => 'dataAttr' in n && n.dataAttr?.role === role) as Array<SceneNode & { fill?: string; fillOpacity?: number; stroke?: string; strokeWidth?: number; width?: number; dataAttr: Record<string, string> }>;
const ticks = (doc: SceneDocument) => flat(doc.layers.filter((l) => l.id === 'axes').reduce((d, l) => ({ ...d, layers: [l] }), doc)).flatMap((n) => (n.kind === 'text' && /^−?[\d.]+$/.test(n.text) ? [n.text] : []));

describe('bars', () => {
  const bars = samples['column, bar_points_sd']!;

  it('take a fill, a strength and an outline of their own, one data set at a time', () => {
    const doc = draw(bars, { seriesStyles: [{ seriesId: 'b', barFillColor: '#eeeeee', barFillOpacity: 1, barEdgeColor: '#111111', barEdgeWidthPt: 1.5 }] });
    const before = withRole(draw(bars), 'bar');
    const after = withRole(doc, 'bar');
    expect(after).toHaveLength(3);
    expect(after[1]).toMatchObject({ fill: '#eeeeee', fillOpacity: 1, stroke: '#111111' });
    expect(after[1]!.strokeWidth).toBeCloseTo(1.5 * PT, 6);
    expect([after[0], after[2]]).toEqual([before[0], before[2]]);
  });

  it('can be hollow, with an outline or without one', () => {
    const [hollow] = withRole(draw(bars, { seriesStyles: [{ seriesId: 'a', barFill: 'open', barFillColor: '#eeeeee' }] }), 'bar');
    expect(hollow).toMatchObject({ fill: 'none' });
    expect(hollow!.stroke).not.toBe('none');
    const [plain] = withRole(draw(bars, { seriesStyles: [{ seriesId: 'a', barEdgeWidthPt: 0 }] }), 'bar');
    expect(plain).toMatchObject({ stroke: 'none' });
    expect(resolveSeriesBarStyle(undefined, '#123456', { fillOpacity: 0.3, stroke: '#123456', strokeWidth: 0.2 })).toEqual({ fill: '#123456', fillOpacity: 0.3, stroke: '#123456', strokeWidth: 0.2 });
  });

  it('are as wide as asked, touching at 100%', () => {
    const [bar] = withRole(draw(bars, { barWidthPct: 100 }), 'bar');
    const [slot] = draw(bars, { barWidthPct: 100 }).metadata!.seriesSlots!;
    expect(bar!.width).toBeCloseTo(slot!.widthMm, 6);
    expect(barWidthMm({ barWidthPct: 50 }, 10, 7)).toBe(5);
    expect(barWidthMm({}, 10, 7)).toBe(7);
  });

  it('give their looks to every group, each keeping its colour', () => {
    const plot = withSeriesLookForAll({ ...bars.plot, seriesStyles: [{ seriesId: 'a', barFill: 'open', barEdgeWidthPt: 2, errorBarColor: '#000000' }] }, bars.table, 'a', { color: false });
    const doc = draw({ ...bars, plot });
    const drawn = withRole(doc, 'bar');
    expect(drawn.every((b) => b.fill === 'none' && Math.abs(b.strokeWidth! - 2 * PT) < 1e-6)).toBe(true);
    expect(new Set(drawn.map((b) => b.stroke)).size).toBe(3);
  });
});

describe('error bars', () => {
  const bars = samples['column, bar_points_sd']!;

  it('take a thickness for the graph and a colour for each data set', () => {
    const nodes = withRole(draw(bars, { errorBarWidthPt: 2, seriesStyles: [{ seriesId: 'b', errorBarColor: '#ff0000' }] }), 'error-bar');
    expect(nodes.length).toBeGreaterThan(0);
    expect(nodes.every((n) => Math.abs(n.strokeWidth! - 2 * PT) < 1e-6)).toBe(true);
    expect(new Set(nodes.filter((n) => n.stroke === '#ff0000').map((n) => n.dataAttr.groupId))).toEqual(new Set(['b']));
  });

  it('have caps as wide as asked, or none', () => {
    expect(errorCapHalfMm({ errorCapWidthPt: 0 }, 3)).toBe(0);
    expect(errorCapHalfMm({ errorCapWidthPt: 10 }, 3)).toBeCloseTo(5 * PT, 6);
    expect(errorCapHalfMm({}, 3)).toBe(3);
  });

  it('drawn upwards only never reach below the mean', () => {
    const lowest = (d: SceneDocument) => {
      const ys: number[] = [];
      for (const n of withRole(d, 'error-bar') as unknown as Array<{ y1?: number; y2?: number; dataAttr: Record<string, string> }>) if (n.dataAttr.groupId === 'b' && n.y1 !== undefined) ys.push(n.y1, n.y2!);
      return Math.max(...ys);
    };
    const both = lowest(draw(bars));
    const up = lowest(draw(bars, { errorBarDirection: 'up' }));
    expect(up).toBeLessThan(both);
  });
});

describe('axis and legend settings', () => {
  it('puts ticks at multiples of the step, and ignores steps that make no sense', () => {
    const g = samples['column, points_mean_sd']!;
    const step = (tickStep: number) => ticks(draw(g, { yAxis: { ...g.plot.yAxis, min: 0, max: 14, tickStep } }));
    expect(step(3.5)).toEqual(['0', '3.5', '7', '10.5', '14']);
    expect(step(4)).toEqual(['0', '4', '8', '12']);
    for (const bad of [0, -2, 0.0001]) expect(step(bad)).toEqual(ticks(draw(g, { yAxis: { ...g.plot.yAxis, min: 0, max: 14 } })));
  });

  it('frames survival and nested legends until the frame is turned off', () => {
    const s = samples.survival!.plot;
    expect(legendIsFramed(s)).toBe(true);
    expect(legendIsFramed({ ...s, legend: { ...s.legend, frameOff: true } })).toBe(false);
    expect(legendIsFramed(samples.XY!.plot)).toBe(false);
    expect(legendCornerIsAutomatic(samples['Q–Q']!.plot.legend)).toBe(true);
    expect(legendCornerIsAutomatic({ ...samples['Q–Q']!.plot.legend, cornerChosen: true })).toBe(false);
  });
});
