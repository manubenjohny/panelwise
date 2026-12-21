import { describe, expect, it } from 'vitest';
import {
  buildXyPlotScene,
  createDefaultPlotSpec,
  PlotSpecSchema,
  summaryErrorHalfWidth,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

function nodes(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}

const role = (doc: SceneDocument, r: string) =>
  nodes(doc, 'data-points').filter((n) => n.dataAttr?.role === r).length;
const errorLines = (doc: SceneDocument) => nodes(doc, 'error-bars').filter((n) => n.kind === 'line').length;
const traces = (doc: SceneDocument) =>
  nodes(doc, 'fit-curves').filter((n) => n.kind === 'polyline' && n.dataAttr?.role === 'xy-trace').length;

// 3 X values × 3 replicates, one data set
const replicates: XYTable = {
  id: 't-rep',
  name: 'Dose response',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1, 10, 100],
  series: [{ id: 'a', name: 'Control', subcolumns: [[10, 20, 30], [12, 22, 32], [14, 24, 34]] }],
};

function spec(patch: Partial<PlotSpec>): PlotSpec {
  return { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: replicates.id }), ...patch };
}

describe('XY plot options (Show / error bars / connect)', () => {
  it('mean ± SD by default: one marker and one error bar (3 lines) per X', () => {
    const doc = buildXyPlotScene({ table: replicates, spec: spec({ errorBar: 'sd' }) });
    expect(role(doc, 'data-point')).toBe(3);
    expect(role(doc, 'replicate-point')).toBe(0);
    expect(errorLines(doc)).toBe(9);
  });

  it('"each replicate" plots all 9 values and no error bars', () => {
    const doc = buildXyPlotScene({
      table: replicates,
      spec: spec({ errorBar: 'sd', xy: { points: 'each', connect: false } }),
    });
    expect(role(doc, 'data-point')).toBe(9);
    expect(errorLines(doc)).toBe(0);
  });

  it('"mean + replicates" draws faint replicates behind mean ± error', () => {
    const doc = buildXyPlotScene({
      table: replicates,
      spec: spec({ errorBar: 'sem', xy: { points: 'mean_and_each', connect: false } }),
    });
    expect(role(doc, 'replicate-point')).toBe(9);
    expect(role(doc, 'data-point')).toBe(3);
    expect(errorLines(doc)).toBe(9);
  });

  it('error bars "None" with Show = mean draws means only', () => {
    const doc = buildXyPlotScene({
      table: replicates,
      spec: spec({ errorBar: 'none', xy: { points: 'mean', connect: false } }),
    });
    expect(role(doc, 'data-point')).toBe(3);
    expect(errorLines(doc)).toBe(0);
  });

  it('older figures (no xy options) keep "None = every replicate"', () => {
    const doc = buildXyPlotScene({ table: replicates, spec: spec({ errorBar: 'none' }) });
    expect(role(doc, 'data-point')).toBe(9);
  });

  it('connect draws one line per data set through the means', () => {
    const off = buildXyPlotScene({ table: replicates, spec: spec({ xy: { points: 'mean', connect: false } }) });
    const on = buildXyPlotScene({ table: replicates, spec: spec({ xy: { points: 'mean', connect: true } }) });
    expect(traces(off)).toBe(0);
    expect(traces(on)).toBe(1);
  });

  it('SD, SEM and 95% CI give different bar lengths on replicate data', () => {
    const barLen = (errorBar: PlotSpec['errorBar']) => {
      const doc = buildXyPlotScene({ table: replicates, spec: spec({ errorBar }) });
      const line = nodes(doc, 'error-bars').find((n) => n.kind === 'line');
      return line && line.kind === 'line' ? Math.abs(line.y2 - line.y1) : 0;
    };
    const sd = barLen('sd');
    const sem = barLen('sem');
    const ci = barLen('ci95');
    expect(sem).toBeLessThan(sd);
    expect(ci).toBeGreaterThan(sd); // t(2 df) · SEM > SD when n = 3
  });

  it('schema accepts the xy options', () => {
    const parsed = PlotSpecSchema.safeParse(spec({ xy: { points: 'mean_and_each', connect: true } }));
    expect(parsed.success).toBe(true);
  });
});

describe('Mean / SD / N tables: error bars converted to the requested interval', () => {
  it('converts SD ↔ SEM ↔ 95% CI with N', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'sd')).toBe(4);
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'sem')).toBeCloseTo(1, 10);
    expect(summaryErrorHalfWidth('mean_sem_n', 1, 16, 'sd')).toBeCloseTo(4, 10);
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'ci95')).toBeCloseTo(2.1314, 3); // t(0.975, 15) · SEM
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'none')).toBe(0);
  });

  it('draws no bar (never the entered SD labelled SEM) when N is missing', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, null, 'sem')).toBe(0);
  });

  it('a Mean/SD/N graph switched to SEM draws shorter bars than SD', () => {
    const summary: XYTable = {
      id: 't-sum',
      name: 'Summary',
      kind: 'xy',
      subcolumnFormat: 'mean_sd_n',
      exclusions: [],
      xValues: [1, 2],
      series: [{ id: 'a', name: 'A', subcolumns: [[10, 20], [4, 4], [16, 16]] }],
    };
    const len = (errorBar: PlotSpec['errorBar']) => {
      const doc = buildXyPlotScene({ table: summary, spec: spec({ errorBar }) });
      const line = nodes(doc, 'error-bars').find((n) => n.kind === 'line');
      return line && line.kind === 'line' ? Math.abs(line.y2 - line.y1) : 0;
    };
    expect(len('sem')).toBeLessThan(len('sd') / 2);
  });
});
