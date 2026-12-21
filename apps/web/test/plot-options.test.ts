import { describe, expect, it } from 'vitest';
import { createDefaultPlotSpec, type DataTable, type PlotSpec } from '@sigcurve/stat-core';
import { plotOptionProfile, withXyShow } from '../src/store/plotOptions';

const plot = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }),
  ...patch,
});

const enabled = <T extends string>(choices: Array<{ id: T; enabled: boolean }>) =>
  choices.filter((c) => c.enabled).map((c) => c.id);

const xy = (subcolumnFormat: 'replicates' | 'mean_sd_n', subs: number): DataTable => ({
  id: 't',
  name: 'T',
  kind: 'xy',
  xFormat: 'numbers',
  subcolumnCount: subs,
  subcolumnFormat,
  exclusions: [],
  xValues: [1, 2],
  series: [{ id: 'a', name: 'A', subcolumns: Array.from({ length: subs }, () => [1, 2]) }],
});

describe('plot options offered for each kind of data', () => {
  it('XY with replicates: all three Show modes and SD/SEM/CI/Range/None, no column styles', () => {
    const p = plotOptionProfile(plot(), xy('replicates', 3));
    expect(p.family).toBe('xy');
    if (p.family !== 'xy') return;
    expect(enabled(p.showChoices)).toEqual(['mean', 'each', 'mean_and_each']);
    expect(enabled(p.errorChoices)).toEqual(['sd', 'sem', 'ci95', 'range', 'none']);
  });

  it('XY with a single Y column: points only, no error bars', () => {
    const p = plotOptionProfile(plot(), xy('replicates', 1));
    if (p.family !== 'xy') throw new Error('expected xy');
    expect(enabled(p.showChoices)).toEqual(['each']);
    expect(enabled(p.errorChoices)).toEqual([]);
    expect(p.errorChoices[0].reason).toMatch(/replicates/i);
  });

  it('XY Mean/SD/N: means only; SD, SEM and CI (from N) but no range', () => {
    const p = plotOptionProfile(plot(), xy('mean_sd_n', 3));
    if (p.family !== 'xy') throw new Error('expected xy');
    expect(enabled(p.showChoices)).toEqual(['mean']);
    expect(enabled(p.errorChoices)).toEqual(['sd', 'sem', 'ci95', 'none']);
  });

  it('plotting each replicate turns error-bar choices off', () => {
    const p = plotOptionProfile(plot({ xy: { points: 'each', connect: false } }), xy('replicates', 3));
    if (p.family !== 'xy') throw new Error('expected xy');
    expect(enabled(p.errorChoices)).toEqual([]);
  });

  it('switching back to "Mean ± error" restores an error bar', () => {
    const next = withXyShow(plot({ errorBar: 'none', xy: { points: 'each', connect: false } }), 'mean');
    expect(next.errorBar).toBe('sd');
    expect(next.xy).toEqual({ points: 'mean', connect: false });
  });

  it('column table: every column style except SuperPlot', () => {
    const table: DataTable = { id: 't', name: 'T', kind: 'column', exclusions: [], columns: [{ id: 'c', name: 'C', values: [1, 2] }] };
    const p = plotOptionProfile(plot({ kind: 'column' }), table);
    if (p.family !== 'column') throw new Error('expected column');
    expect(enabled(p.repChoices)).not.toContain('superplot');
    expect(enabled(p.repChoices)).toContain('violin_points');
  });

  it('nested table: SuperPlot only', () => {
    const table = {
      id: 't',
      name: 'T',
      kind: 'nested',
      exclusions: [],
      groups: [{ id: 'g', name: 'G', replicates: [{ id: 'r', name: 'R', values: [1, 2] }] }],
    } as unknown as DataTable;
    const p = plotOptionProfile(plot({ kind: 'superplot' }), table);
    if (p.family !== 'column') throw new Error('expected column');
    expect(enabled(p.repChoices)).toEqual(['superplot']);
  });
});

describe('Mean / SD / N data: warn when a chosen error bar needs N that is missing', () => {
  const summary = (n: Array<number | null>): DataTable => ({
    id: 't',
    name: 'T',
    kind: 'xy',
    xFormat: 'numbers',
    subcolumnCount: 3,
    subcolumnFormat: 'mean_sd_n',
    exclusions: [],
    xValues: [1, 2],
    series: [{ id: 'a', name: 'A', subcolumns: [[10, 20], [4, 4], n] }],
  });

  it('SEM with a fractional N: says N is not a whole number', () => {
    const p = plotOptionProfile(plot({ errorBar: 'sem' }), summary([16, 1.6]));
    expect(p.family === 'xy' && p.errorWarning).toBe(
      'SEM is calculated from SD and N. 1 point has an N that is not a whole number, so it is drawn without an error bar: check N, or show SD.',
    );
    const both = plotOptionProfile(plot({ errorBar: 'sem' }), summary([null, 1.6]));
    expect(both.family === 'xy' && both.errorWarning).toContain('2 points have no usable N (missing, below 2 or not a whole number)');
  });

  it('SEM with one N missing: says one point has no error bar', () => {
    const p = plotOptionProfile(plot({ errorBar: 'sem' }), summary([16, null]));
    expect(p.family === 'xy' && p.errorWarning).toMatch(/SEM is calculated from SD and N\. 1 point has no N/);
  });

  it('SD (as entered) or every N present: no warning', () => {
    const a = plotOptionProfile(plot({ errorBar: 'sd' }), summary([null, null]));
    const b = plotOptionProfile(plot({ errorBar: 'ci95' }), summary([16, 9]));
    expect(a.family === 'xy' && a.errorWarning).toBeFalsy();
    expect(b.family === 'xy' && b.errorWarning).toBeFalsy();
  });

  it('IQR is not offered for a SuperPlot (it would draw SD)', () => {
    const nested = {
      id: 't',
      name: 'N',
      kind: 'nested',
      exclusions: [],
      groups: [],
    } as unknown as DataTable;
    const p = plotOptionProfile(plot({ kind: 'superplot', representation: 'superplot' }), nested);
    expect(p.family).toBe('column');
    if (p.family !== 'column') return;
    expect(enabled(p.errorChoices)).not.toContain('iqr');
  });
});
