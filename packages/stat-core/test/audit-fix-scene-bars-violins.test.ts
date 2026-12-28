/**
 * Bars and violins.
 *
 * - A one-sided error bar on a bar below the baseline pointed into the bar ("up" was always toward
 *   larger values). It now points away from the baseline, downward for a negative bar.
 * - A violin on a log axis was the density of the raw values on an evenly spaced grid, pushed
 *   through the log axis: lopsided, and its lower tail ran to 0 and below. It is now the density of
 *   the logarithms, which is the shape the data have along a log axis.
 *
 * All data here are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  buildColumnPlotScene,
  buildGroupedPlotScene,
  createDefaultPlotSpec,
  type ColumnTable,
  type GroupedTable,
  type PlotSpec,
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
type Line = Extract<SceneNode, { kind: 'line' }>;
const frame = (doc: SceneDocument) => doc.metadata!.plotBoxMm!;

/** Data value at a y position (mm) on a linear or log10 Y axis that is not reversed. */
function yValue(doc: SceneDocument, yMm: number): number {
  const d = doc.metadata!.yDomain!;
  const b = frame(doc);
  const t = (b.y + b.height - yMm) / b.height;
  if (d.scale === 'log10') return Math.pow(10, Math.log10(d.min) + t * (Math.log10(d.max) - Math.log10(d.min)));
  return d.min + t * (d.max - d.min);
}

/** The error bar of one group: the two ends of its stem in data units (smaller first), and where its caps are. */
function errorBar(doc: SceneDocument, groupId: string): { ends: [number, number]; caps: number[] } {
  const all = nodesIn(doc, 'error-bars').filter((n): n is Line => n.kind === 'line');
  const stem = all.find((n) => n.dataAttr?.role === 'error-bar' && n.dataAttr.groupId === groupId);
  if (!stem) throw new Error(`no error bar for ${groupId}`);
  const ends = [yValue(doc, stem.y1), yValue(doc, stem.y2)].sort((a, b) => a - b) as [number, number];
  const caps = all
    .filter((n) => !n.dataAttr?.role && Math.abs(n.y1 - n.y2) < 1e-9 && Math.abs((n.x1 + n.x2) / 2 - stem.x1) < 1e-6)
    .map((n) => yValue(doc, n.y1));
  return { ends, caps };
}

const bars: ColumnTable = {
  id: 't-bars',
  name: 'Change from baseline',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'down', name: 'Blocker', values: [-6, -5, -4] }, // mean −5, SD 1
    { id: 'up', name: 'Agonist', values: [4, 5, 6] }, // mean 5, SD 1
  ],
} as ColumnTable;
const barSpec = (patch: Partial<PlotSpec>): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: bars.id }),
  errorBar: 'sd',
  ...patch,
});

describe('one-sided error bar on a bar below the baseline', () => {
  it('bars only: mean −5, SD 1 spans −5 to −6 (not −5 to −4); a positive bar still points up', () => {
    const doc = buildColumnPlotScene({ table: bars, spec: barSpec({ representation: 'bar_only' }) });
    const down = errorBar(doc, 'down');
    expect(down.ends[0]).toBeCloseTo(-6, 6);
    expect(down.ends[1]).toBeCloseTo(-5, 6);
    expect(down.caps).toHaveLength(1);
    expect(down.caps[0]).toBeCloseTo(-6, 6);
    const up = errorBar(doc, 'up');
    expect(up.ends[0]).toBeCloseTo(5, 6);
    expect(up.ends[1]).toBeCloseTo(6, 6);
    expect(up.caps[0]).toBeCloseTo(6, 6);
    // The visible half lies outside the bar.
    const bar = nodesIn(doc, 'confidence-bands').find((n) => n.dataAttr?.role === 'bar' && n.dataAttr.groupId === 'down');
    if (!bar || bar.kind !== 'rect') throw new Error('no bar');
    expect(yValue(doc, bar.y)).toBeCloseTo(0, 6);
    expect(yValue(doc, bar.y + bar.height)).toBeCloseTo(-5, 6);
  });

  it('bars with points and "one side only": the same rule', () => {
    const doc = buildColumnPlotScene({ table: bars, spec: barSpec({ representation: 'bar_points_sd', errorBarDirection: 'up' }) });
    expect(errorBar(doc, 'down').ends.map((v) => Number(v.toFixed(6)))).toEqual([-6, -5]);
    expect(errorBar(doc, 'up').ends.map((v) => Number(v.toFixed(6)))).toEqual([5, 6]);
  });

  it('both sides, and styles without a bar, are drawn as before', () => {
    const both = buildColumnPlotScene({ table: bars, spec: barSpec({ representation: 'bar_points_sd' }) });
    expect(errorBar(both, 'down').ends.map((v) => Number(v.toFixed(6)))).toEqual([-6, -4]);
    expect(errorBar(both, 'down').caps).toHaveLength(2);
    // No bar: "one side only" stays the upper side.
    const points = buildColumnPlotScene({ table: bars, spec: barSpec({ representation: 'points_mean_sd', errorBarDirection: 'up' }) });
    expect(errorBar(points, 'down').ends.map((v) => Number(v.toFixed(6)))).toEqual([-5, -4]);
  });

  it('a bar that rises from the axis minimum (no zero on the axis) still points up', () => {
    const allBelow: ColumnTable = { ...bars, columns: [{ id: 'down', name: 'Blocker', values: [-6, -5, -4] }] } as ColumnTable;
    const spec = barSpec({ representation: 'bar_only', yAxis: { title: '', scale: 'linear', showGrid: false, min: -10, max: -2 } });
    const doc = buildColumnPlotScene({ table: allBelow, spec });
    // The bar stands on −10 and ends at −5: the half away from the baseline is the upper one.
    expect(errorBar(doc, 'down').ends.map((v) => Number(v.toFixed(6)))).toEqual([-5, -4]);
  });

  it('grouped graph from Mean / SD / N: mean −5, SD 1 spans −5 to −6', () => {
    const grouped: GroupedTable = {
      id: 't-grp',
      name: 'Grouped change',
      kind: 'grouped',
      exclusions: [],
      rowLabels: ['Week 1'],
      subcolumnFormat: 'mean_sd_n',
      subcolumnCount: 3,
      groups: [
        { id: 'g1', name: 'Blocker', subcolumns: [[-5], [1], [6]] },
        { id: 'g2', name: 'Agonist', subcolumns: [[5], [1], [6]] },
      ],
    } as GroupedTable;
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id }), representation: 'bar_only' as const, errorBar: 'sd' as const };
    const doc = buildGroupedPlotScene({ table: grouped, spec });
    expect(errorBar(doc, 'Week 1::g1').ends.map((v) => Number(v.toFixed(6)))).toEqual([-6, -5]);
    expect(errorBar(doc, 'Week 1::g2').ends.map((v) => Number(v.toFixed(6)))).toEqual([5, 6]);
  });
});

describe('violin on a log axis', () => {
  // Symmetric about 1 on a log axis: each value has its reciprocal.
  const exponents = [-1, -0.7, -0.45, -0.3, -0.15, -0.05, 0.05, 0.15, 0.3, 0.45, 0.7, 1];
  const ratios: ColumnTable = {
    id: 't-ratio',
    name: 'Fold change',
    kind: 'column',
    exclusions: [],
    columns: [{ id: 'fc', name: 'Fold change', values: exponents.map((e) => Math.pow(10, e)) }],
  } as ColumnTable;
  const violinSpec = (yAxis: Partial<PlotSpec['yAxis']>): PlotSpec => ({
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: ratios.id }),
    representation: 'violin_points',
    yAxis: { title: '', scale: 'linear', showGrid: false, ...yAxis },
  });
  const violin = (doc: SceneDocument) => {
    const v = nodesIn(doc, 'confidence-bands').find((n) => n.dataAttr?.role === 'violin');
    if (!v || v.kind !== 'polygon') throw new Error('no violin');
    return v.points;
  };

  it('every outline point is a positive, finite value inside the axis range', () => {
    const doc = buildColumnPlotScene({ table: ratios, spec: violinSpec({ scale: 'log10', min: 0.001, max: 1000 }) });
    const b = frame(doc);
    const pts = violin(doc);
    expect(pts.length).toBeGreaterThan(40);
    for (const [x, y] of pts) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      const v = yValue(doc, y);
      expect(v).toBeGreaterThan(0.001);
      expect(v).toBeLessThan(1000);
      // Strictly inside the frame: the outline is not cut flat at the bottom of the axis.
      expect(y).toBeLessThan(b.y + b.height - 0.5);
      expect(y).toBeGreaterThan(b.y + 0.5);
    }
    // The tails stay near the data (0.1 to 10): within one decade of them.
    const values = pts.map(([, y]) => yValue(doc, y));
    expect(Math.min(...values)).toBeGreaterThan(0.01);
    expect(Math.max(...values)).toBeLessThan(100);
  });

  it('data symmetric on the log axis give an outline symmetric on the log axis', () => {
    const doc = buildColumnPlotScene({ table: ratios, spec: violinSpec({ scale: 'log10', min: 0.001, max: 1000 }) });
    const pts = violin(doc);
    const half = pts.length / 2; // right side bottom to top, then left side top to bottom
    const right = pts.slice(0, half);
    const yOfOne = frame(doc).y + frame(doc).height / 2; // 1 is the middle of 0.001 … 1000
    const xMid = (right[0]![0] + pts[pts.length - 1]![0]) / 2;
    for (let i = 0; i < half; i++) {
      const lowSide = right[i]!;
      const highSide = right[half - 1 - i]!;
      // Mirror image about the value 1: same width, same distance from it.
      expect(lowSide[0] - xMid).toBeCloseTo(highSide[0] - xMid, 6);
      expect(lowSide[1] - yOfOne).toBeCloseTo(yOfOne - highSide[1], 6);
    }
    // Widest in the middle, at the value 1.
    const widest = right.reduce((a, p) => (p[0] > a[0] ? p : a));
    expect(Math.abs(widest[1] - yOfOne)).toBeLessThan(frame(doc).height * 0.05);
  });

  it('values of 0 or less take no part in a log-axis violin', () => {
    const withZero: ColumnTable = { ...ratios, columns: [{ id: 'fc', name: 'Fold change', values: [0, -3, ...exponents.map((e) => Math.pow(10, e))] }] } as ColumnTable;
    const a = buildColumnPlotScene({ table: ratios, spec: violinSpec({ scale: 'log10', min: 0.001, max: 1000 }) });
    const b = buildColumnPlotScene({ table: withZero, spec: violinSpec({ scale: 'log10', min: 0.001, max: 1000 }) });
    expect(violin(b)).toEqual(violin(a));
  });

  it('on a linear axis the density is still taken on an evenly spaced grid of values', () => {
    const doc = buildColumnPlotScene({ table: ratios, spec: violinSpec({ min: -20, max: 30 }) });
    const pts = violin(doc);
    const right = pts.slice(0, pts.length / 2).map(([, y]) => yValue(doc, y));
    const step = right[1]! - right[0]!;
    for (let i = 1; i < right.length; i++) expect(right[i]! - right[i - 1]!).toBeCloseTo(step, 6);
    // Silverman's bandwidth of the raw values: the outline runs 1.4 bandwidths past the data, below 0 here.
    expect(right[0]!).toBeLessThan(0);
  });
});
