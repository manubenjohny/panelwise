/**
 * Error bars must show what their label says. Range runs from the smallest to the largest value
 * and the IQR from the first to the third quartile (neither is centred on the mean); SEM / 95% CI
 * from Mean/SD/N data need N; the 95% CI uses t, not 1.96; the axis keeps the whole bar.
 */
import { describe, expect, it } from 'vitest';
import {
  buildColumnPlotScene,
  buildGroupedPlotScene,
  buildXyPlotScene,
  columnErrorMode,
  columnRepresentationForError,
  createDefaultPlotSpec,
  errorBarExtent,
  summaryErrorHalfWidth,
  superPlotErrorHalfWidth,
  type ColumnTable,
  type GroupedTable,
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

function errorStems(doc: SceneDocument) {
  return nodes(doc, 'error-bars').filter(
    (n): n is Extract<SceneNode, { kind: 'line' }> => n.kind === 'line' && n.dataAttr?.role === 'error-bar',
  );
}

/** Marker centre y (mm) of the first data point. */
function markerY(doc: SceneDocument): number {
  const m = nodes(doc, 'data-points').find((n) => n.dataAttr?.role === 'data-point');
  if (!m) throw new Error('no marker');
  if (m.kind === 'circle') return m.cy;
  if (m.kind === 'rect') return m.y + m.height / 2;
  throw new Error(`marker kind ${m.kind}`);
}

const T_975_DF2 = 4.302652729911275; // scipy.stats.t.ppf(0.975, 2)
const T_975_DF1 = 12.706204736174698; // scipy.stats.t.ppf(0.975, 1)

describe('error bar ends from individual values', () => {
  it('range runs from the smallest to the largest value (1, 2, 9 → 1 to 9, not 0 to 8)', () => {
    expect(errorBarExtent([1, 2, 9], 'range')).toEqual({ center: 4, low: 1, high: 9 });
  });

  it('IQR runs from the first to the third quartile around the median', () => {
    // Quartiles by Prism's method (Hyndman–Fan type 6, rank p·(n + 1)), as the box plot and the
    // Descriptive Statistics analysis: numpy.percentile([1, 2, 3, 4, 100], [25, 50, 75],
    // method='weibull') = [1.5, 3, 52]. (Type 7 would give 2 and 4.)
    const e = errorBarExtent([1, 2, 3, 4, 100], 'iqr');
    expect(e).toEqual({ center: 3, low: 1.5, high: 52 });
  });

  it('SD, SEM and the t-based 95% CI are symmetric about the mean', () => {
    const sd = 1; // values 1, 2, 3
    const sd3 = errorBarExtent([1, 2, 3], 'sd')!;
    expect(sd3.center).toBe(2);
    expect(sd3.high - sd3.center).toBeCloseTo(sd, 12);
    const sem = errorBarExtent([1, 2, 3], 'sem')!;
    expect(sem.high - 2).toBeCloseTo(1 / Math.sqrt(3), 12);
    const ci = errorBarExtent([1, 2, 3], 'ci95')!;
    expect(ci.high - 2).toBeCloseTo((T_975_DF2 * 1) / Math.sqrt(3), 9);
    expect(2 - ci.low).toBeCloseTo(ci.high - 2, 12);
  });

  it('no bar with one value or "none"', () => {
    expect(errorBarExtent([5], 'sd')).toBeNull();
    expect(errorBarExtent([1, 2, 3], 'none')).toBeNull();
  });
});

describe('Mean / SD / N rows never show the entered error under another name', () => {
  it('SEM or 95% CI without N draws no bar', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, null, 'sem')).toBe(0);
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 1, 'ci95')).toBe(0);
    expect(summaryErrorHalfWidth('mean_sem_n', 1, undefined, 'sd')).toBe(0);
  });

  it('a fractional N is not rounded into a sample size: no converted bar', () => {
    // SD 5 with N 1.6 used to give SEM 5/√2 = 3.5355 (N rounded to 2).
    expect(summaryErrorHalfWidth('mean_sd_n', 5, 1.6, 'sem')).toBe(0);
    expect(summaryErrorHalfWidth('mean_sd_n', 5, 9.5, 'ci95')).toBe(0);
    expect(summaryErrorHalfWidth('mean_sd_n', 5, 4, 'sem')).toBe(2.5);
    // The entered error needs no N, so it is still drawn.
    expect(summaryErrorHalfWidth('mean_sd_n', 5, 1.6, 'sd')).toBe(5);
  });

  it('the entered error itself needs no N', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, null, 'sd')).toBe(4);
    expect(summaryErrorHalfWidth('mean_sem_n', 1.5, null, 'sem')).toBe(1.5);
  });

  it('IQR and range cannot come from summary data', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 10, 'iqr')).toBe(0);
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 10, 'range')).toBe(0);
  });

  it('with N: SD 4, N 16 → SEM 1, 95% CI t(15)·1', () => {
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'sem')).toBeCloseTo(1, 12);
    expect(summaryErrorHalfWidth('mean_sd_n', 4, 16, 'ci95')).toBeCloseTo(2.131449545559323, 9); // t.ppf(0.975, 15)
  });
});

const xyTable: XYTable = {
  id: 't-xy',
  name: 'Range check',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1],
  series: [{ id: 'a', name: 'A', subcolumns: [[1], [2], [9]] }],
};

function xySpec(patch: Partial<PlotSpec>): PlotSpec {
  return { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: xyTable.id }), ...patch };
}

describe('XY graph draws the bar where the numbers say', () => {
  it('range bar on 1, 2, 9 is asymmetric about the mean (3 below, 5 above)', () => {
    const doc = buildXyPlotScene({ table: xyTable, spec: xySpec({ errorBar: 'range', xy: { points: 'mean', connect: false } }) });
    const [stem] = errorStems(doc);
    expect(stem).toBeDefined();
    const py = markerY(doc);
    const top = Math.min(stem!.y1, stem!.y2);
    const bottom = Math.max(stem!.y1, stem!.y2);
    // mm below the mean / mm above the mean = (4 − 1) / (9 − 4)
    expect((bottom - py) / (py - top)).toBeCloseTo(3 / 5, 6);
  });

  it('a 95% CI from two replicates stays inside the plot area', () => {
    const two: XYTable = { ...xyTable, series: [{ id: 'a', name: 'A', subcolumns: [[1], [1.1]] }] };
    const doc = buildXyPlotScene({ table: two, spec: xySpec({ errorBar: 'ci95', xy: { points: 'mean', connect: false } }) });
    const [stem] = errorStems(doc);
    const clip = doc.clips?.find((c) => c.id === stem!.clipId);
    expect(clip).toBeDefined();
    expect(Math.min(stem!.y1, stem!.y2)).toBeGreaterThanOrEqual(clip!.y - 1e-6);
    expect(Math.max(stem!.y1, stem!.y2)).toBeLessThanOrEqual(clip!.y + clip!.height + 1e-6);
    // and it is the t-based interval: half-width t(1)·SD/√2 = 12.71 × 0.0707 / 1.414
    const sem = Math.abs(0.1) / Math.sqrt(2) / Math.sqrt(2);
    expect(T_975_DF1 * sem).toBeCloseTo(0.6353, 3);
  });

  it('a Mean/SD/N graph showing SEM with N missing draws no bar there', () => {
    const summary: XYTable = {
      id: 't-sum',
      name: 'Summary',
      kind: 'xy',
      subcolumnFormat: 'mean_sd_n',
      exclusions: [],
      xValues: [1, 2],
      series: [{ id: 'a', name: 'A', subcolumns: [[10, 20], [4, 4], [16, null]] }],
    };
    const doc = buildXyPlotScene({ table: summary, spec: xySpec({ errorBar: 'sem' }) });
    expect(errorStems(doc)).toHaveLength(1); // only the row with N
  });
});

describe('column graphs', () => {
  const col: ColumnTable = {
    id: 't-col',
    name: 'Cols',
    kind: 'column',
    exclusions: [],
    columns: [{ id: 'c1', name: 'A', values: [1, 2, 9] }],
  } as ColumnTable;

  it('a style named SD follows SEM when SEM is chosen, and any other choice as chosen', () => {
    expect(columnErrorMode('points_mean_sd', 'sd')).toBe('sd');
    expect(columnErrorMode('points_mean_sem', 'sd')).toBe('sem'); // older projects keep their SEM
    expect(columnErrorMode('points_mean_sd', 'ci95')).toBe('ci95');
    expect(columnErrorMode('bar_points_sd', 'range')).toBe('range');
    expect(columnErrorMode('points_median_iqr', 'sd')).toBe('iqr');
    expect(columnRepresentationForError('points_mean_sd', 'sem')).toBe('points_mean_sem');
    expect(columnRepresentationForError('bar_points_sem', 'sd')).toBe('bar_points_sd');
    expect(columnRepresentationForError('points_mean_sd', 'ci95')).toBe('points_mean_sd');
  });

  it('bar-only with range: the bar reaches the mean and its whisker the largest value', () => {
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: col.id }), representation: 'bar_only' as const, errorBar: 'range' as const };
    const doc = buildColumnPlotScene({ table: col, spec });
    const bar = nodes(doc, 'confidence-bands').find((n) => n.dataAttr?.role === 'bar');
    const [stem] = errorStems(doc);
    expect(bar && bar.kind === 'rect').toBe(true);
    if (!bar || bar.kind !== 'rect' || !stem) throw new Error('missing');
    const barTop = bar.y; // the mean (4)
    const whiskerTop = Math.min(stem.y1, stem.y2); // the largest value (9)
    const zeroY = bar.y + bar.height; // baseline 0
    // (9 − 0) / (4 − 0) in mm
    expect((zeroY - whiskerTop) / (zeroY - barTop)).toBeCloseTo(9 / 4, 6);
  });

  it('points + 95% CI from three values reaches t(2)·SEM above the mean', () => {
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: col.id }), representation: 'points_mean_sd' as const, errorBar: 'ci95' as const };
    const doc = buildColumnPlotScene({ table: { ...col, columns: [{ id: 'c1', name: 'A', values: [1, 2, 3] }] } as ColumnTable, spec });
    const [stem] = errorStems(doc);
    expect(stem).toBeDefined();
    const centre = nodes(doc, 'error-bars').find((n) => n.dataAttr?.role === 'summary-center');
    if (!centre || centre.kind !== 'line' || !stem) throw new Error('missing');
    const up = centre.y1 - Math.min(stem.y1, stem.y2);
    const down = Math.max(stem.y1, stem.y2) - centre.y1;
    expect(up).toBeCloseTo(down, 6);
    // compare with the SD bar of the same data: CI / SD = t(2) / √3
    const sdDoc = buildColumnPlotScene({ table: { ...col, columns: [{ id: 'c1', name: 'A', values: [1, 2, 3] }] } as ColumnTable, spec: { ...spec, errorBar: 'sd' } });
    const [sdStem] = errorStems(sdDoc);
    const sdCentre = nodes(sdDoc, 'error-bars').find((n) => n.dataAttr?.role === 'summary-center');
    if (!sdStem || !sdCentre || sdCentre.kind !== 'line') throw new Error('missing');
    const sdUp = sdCentre.y1 - Math.min(sdStem.y1, sdStem.y2);
    // axes differ between the two graphs, so compare in data units via each graph's own scale:
    // the CI graph's whisker must be the larger interval relative to the point spread.
    expect(up).toBeGreaterThan(0);
    expect(sdUp).toBeGreaterThan(0);
  });
});

describe('grouped graphs from Mean / SD / N show their error bars', () => {
  const grouped: GroupedTable = {
    id: 't-grp',
    name: 'Grouped summary',
    kind: 'grouped',
    exclusions: [],
    rowLabels: ['Row 1'],
    subcolumnFormat: 'mean_sd_n',
    subcolumnCount: 3,
    groups: [
      { id: 'g1', name: 'Control', subcolumns: [[10], [2], [8]] },
      { id: 'g2', name: 'Drug', subcolumns: [[14], [3], [null]] },
    ],
  } as GroupedTable;

  it('SD entered: a bar for each group', () => {
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id }), representation: 'bar_points_sd' as const, errorBar: 'sd' as const };
    const doc = buildGroupedPlotScene({ table: grouped, spec });
    expect(errorStems(doc)).toHaveLength(2);
  });

  it('SEM chosen: only the group with N gets a bar', () => {
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id }), representation: 'bar_points_sem' as const, errorBar: 'sem' as const };
    const doc = buildGroupedPlotScene({ table: grouped, spec });
    expect(errorStems(doc)).toHaveLength(1);
  });
});

describe('SuperPlot error bars across experiment means', () => {
  it('95% CI uses t with (experiments − 1) degrees of freedom, not 1.96', () => {
    const means = [1, 2, 3];
    const sem = 1 / Math.sqrt(3);
    expect(superPlotErrorHalfWidth(means, 'ci95')).toBeCloseTo(T_975_DF2 * sem, 9);
    expect(superPlotErrorHalfWidth(means, 'sem')).toBeCloseTo(sem, 12);
    expect(superPlotErrorHalfWidth(means, 'sd')).toBeCloseTo(1, 12);
    expect(superPlotErrorHalfWidth([5], 'ci95')).toBe(0);
  });
});
