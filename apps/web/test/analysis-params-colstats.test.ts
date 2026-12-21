import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AnalysisSpecSchema,
  evaluateAnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type ColumnTable,
  type DataTable,
  type DescriptiveSummary,
  type GroupedTable,
} from '@sigcurve/stat-core';
import { dataSetsOf } from '../src/components/modals/analysis/dataSets';
import type { ParamsContext, ParamsFormDef } from '../src/components/modals/analysis/types';
import {
  DESCRIPTIVE_SHOW_KEYS,
  chosenColumnIds,
  descriptiveForm,
  descriptiveRows,
} from '../src/components/modals/analysis/params/descriptive';
import { normalityForm } from '../src/components/modals/analysis/params/normality';
import { outliersForm } from '../src/components/modals/analysis/params/outliers';
import { oneSampleForm } from '../src/components/modals/analysis/params/oneSample';
import { rocForm } from '../src/components/modals/analysis/params/roc';

/* Parameters dialogs for the column analyses: Descriptive Statistics, Normality and Lognormality
 * Tests, Identify Outliers, One Sample t and Wilcoxon Test, ROC Curve. */

const columnTable: ColumnTable = {
  id: 't1',
  name: 'Data 1',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'a', name: 'Control', values: [3.1, 2.9, 3.4, 3.0, 2.8, 3.3, 3.2, 3.05, 2.95, 3.15] },
    { id: 'b', name: 'Drug', values: [4.2, 4.8, 3.9, 5.1, 4.4, 4.6, 4.0, 4.9, 4.3, 12.0] },
    { id: 'c', name: 'Other', values: [1, 2, 3, 4, 5, 6, 7, 8, null] },
  ],
};

const groupedTable: GroupedTable = {
  id: 't2',
  name: 'Grouped 1',
  kind: 'grouped',
  exclusions: [],
  rowLabels: ['R1', 'R2', 'R3', 'R4'],
  subcolumnFormat: 'replicates',
  subcolumnCount: 2,
  groups: [
    { id: 'g1', name: 'Low', subcolumns: [[1, 2, 3, 4], [1.5, 2.5, 3.5, 4.5]] },
    { id: 'g2', name: 'High', subcolumns: [[5, 6, 7, 8], [5.5, 6.5, 7.5, 9]] },
  ],
};

const summaryTable: GroupedTable = {
  ...groupedTable,
  id: 't3',
  subcolumnFormat: 'mean_sd_n',
  subcolumnCount: 3,
  groups: [
    { id: 'g1', name: 'Low', subcolumns: [[1, 2, 3], [0.1, 0.2, 0.3], [3, 3, 3]] },
    { id: 'g2', name: 'High', subcolumns: [[5, 6, 7], [0.1, 0.2, 0.3], [3, 3, 3]] },
  ],
};

const contingencyTable = {
  id: 't4',
  name: 'Counts',
  kind: 'contingency',
  exclusions: [],
  rowLabels: ['x', 'y'],
  columns: [{ id: 'k', name: 'K', counts: [1, 2] }],
} as unknown as DataTable;

function ctxOf(table: DataTable, chosenIds?: string[]): ParamsContext {
  const dataSets = dataSetsOf(table);
  const chosen = chosenIds ? dataSets.filter((d) => chosenIds.includes(d.id)) : dataSets;
  return { table, dataSets, chosen };
}

function run(spec: AnalysisSpec, table: DataTable): AnalysisResult {
  AnalysisSpecSchema.parse(spec);
  return evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: table.id, spec, enabled: true }, table);
}

/** New analysis: defaults (+ catalog preset), as the Analyze Data dialog does. */
function draftOf<S extends AnalysisSpec>(form: ParamsFormDef<S>, ctx: ParamsContext, preset?: Record<string, unknown>): S {
  return { ...form.defaults(ctx), ...(preset ?? {}) } as S;
}

function finalized<S extends AnalysisSpec>(form: ParamsFormDef<S>, draft: S, ctx: ParamsContext): AnalysisSpec {
  return form.finalize ? form.finalize(draft, ctx) : draft;
}

/** Stored spec → edit → OK gives the same stored spec. */
function expectRoundTrip<S extends AnalysisSpec>(form: ParamsFormDef<S>, stored: AnalysisSpec, ctx: ParamsContext) {
  const draft = form.fromSpec!(stored, ctx);
  expect(form.validate?.(draft, ctx) ?? null).toBeNull();
  expect(finalized(form, draft, ctx)).toEqual(stored);
}

/** Every tab renders without throwing. */
function renderAll<S extends AnalysisSpec>(form: ParamsFormDef<S>, spec: S, ctx: ParamsContext): string {
  const tabs = typeof form.tabs === 'function' ? form.tabs(spec, ctx) : form.tabs;
  return tabs
    .map((t) => renderToStaticMarkup(createElement(form.Body, { tab: t.id, spec, set: () => undefined, ctx })))
    .join('\n');
}

describe('shared column-analysis helpers', () => {
  it('stores the chosen data sets, or keeps an edited analysis’s subset when all are offered', () => {
    expect(chosenColumnIds(ctxOf(columnTable))).toBeUndefined();
    expect(chosenColumnIds(ctxOf(columnTable, ['a', 'c']))).toEqual(['a', 'c']);
    expect(chosenColumnIds(ctxOf(columnTable), ['b'])).toEqual(['b']);
    expect(chosenColumnIds(ctxOf(columnTable), ['a', 'b', 'c'])).toBeUndefined();
    expect(chosenColumnIds(ctxOf(columnTable), ['gone'])).toBeUndefined();
  });
});

describe('Descriptive Statistics', () => {
  const ctx = ctxOf(columnTable);

  it("defaults to Prism's initial choices and evaluates", () => {
    const d = draftOf(descriptiveForm, ctx);
    expect(d.show).toEqual(['n', 'min_max', 'quartiles', 'range', 'mean_sd_sem', 'ci_mean']);
    expect(descriptiveForm.validate!(d, ctx)).toBeNull();
    const spec = finalized(descriptiveForm, d, ctx);
    expect(spec).toEqual({ kind: 'descriptive', ciLevel: 0.95, show: d.show });
    const res = run(spec, columnTable);
    if (res.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(res.groups).toHaveLength(3);
    expect(res.ciLevel).toBe(0.95);
  });

  it('accepts a preset and writes a subset of data sets into columnIds', () => {
    const sub = ctxOf(columnTable, ['b']);
    const d = draftOf(descriptiveForm, sub, { ciLevel: 0.99, show: ['cv', 'geometric'] });
    const spec = finalized(descriptiveForm, d, sub);
    expect(spec).toEqual({ kind: 'descriptive', ciLevel: 0.99, show: ['n', 'cv', 'geometric'], columnIds: ['b'] });
    const res = run(spec, columnTable);
    if (res.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(res.groups.map((g) => g.groupId)).toEqual(['b']);
    expect(res.groups[0]!.geometricMean).toBeGreaterThan(0);
    expect(descriptiveForm.summary(d, sub).join('\n')).toMatch(/Drug[\s\S]*coefficient of variation[\s\S]*geometric mean/);
  });

  it('round-trips stored specs, and an older spec without show keeps the rows it always listed', () => {
    expectRoundTrip(descriptiveForm, { kind: 'descriptive', ciLevel: 0.9, show: ['n', 'mean_sd_sem', 'skew_kurt'], columnIds: ['a', 'c'] }, ctx);
    const old = descriptiveForm.fromSpec!({ kind: 'descriptive', alpha: 0.01 }, ctx);
    expect(old.ciLevel).toBe(0.99);
    expect(old.show).toEqual(['n', 'min_max', 'quartiles', 'range', 'mean_sd_sem', 'cv', 'geometric', 'skew_kurt', 'ci_mean']);
    expect(finalized(descriptiveForm, old, ctx)).toEqual({ kind: 'descriptive', ciLevel: 0.99, show: old.show });
  });

  it('summary states exactly what is listed', () => {
    const d = draftOf(descriptiveForm, ctx, { show: ['mean_sd_sem', 'ci_mean'], ciLevel: 0.9 });
    const lines = descriptiveForm.summary(d, ctx);
    expect(lines[0]).toBe('Descriptive statistics of each of 3 data sets (Control, Drug, Other)');
    expect(lines).toContain('Number of values; mean, SD and SEM');
    expect(lines).toContain('90% confidence intervals (t distribution) of the mean');
    expect(lines.join('\n')).not.toMatch(/Advanced|percentile/i);
  });

  it('validates', () => {
    expect(descriptiveForm.validate!(draftOf(descriptiveForm, ctx, { show: ['n'] }), ctx)).toMatch(/at least one statistic/);
    expect(descriptiveForm.validate!(draftOf(descriptiveForm, ctx, { ciLevel: 1 }), ctx)).toMatch(/confidence level/);
    expect(descriptiveForm.validate!(draftOf(descriptiveForm, ctxOf(contingencyTable)), ctxOf(contingencyTable))).toMatch(/Column, XY/);
    expect(descriptiveForm.validate!(draftOf(descriptiveForm, ctxOf(columnTable, [])), ctxOf(columnTable, []))).toMatch(/at least one data set/);
  });

  it('DESCRIPTIVE_SHOW_KEYS names real DescriptiveSummary fields, and the rows follow Prism’s order', () => {
    const res = run({ kind: 'descriptive' }, columnTable);
    if (res.kind !== 'descriptive') throw new Error('expected descriptive');
    const s: DescriptiveSummary = res.groups[0]!;
    for (const k of DESCRIPTIVE_SHOW_KEYS) {
      for (const f of k.fields) expect(s).toHaveProperty(f);
      for (const r of k.derived ?? []) expect(Number.isFinite(r.value(s))).toBe(true);
    }
    expect(DESCRIPTIVE_SHOW_KEYS.find((k) => k.key === 'range')!.derived![0]!.value(s)).toBeCloseTo(s.max - s.min);
    const rows = descriptiveRows(['n', 'min_max', 'quartiles', 'ci_mean'], 0.95);
    expect(rows.map((r) => r.label)).toEqual([
      'Number of values',
      'Minimum',
      '25% Percentile',
      'Median',
      '75% Percentile',
      'Maximum',
      'Lower 95% CI of mean',
      'Upper 95% CI of mean',
    ]);
    expect(rows[3]!.value(s)).toBe(s.median);
    expect(descriptiveRows(undefined).length).toBe(17);
    expect(descriptiveRows(DESCRIPTIVE_SHOW_KEYS.map((k) => k.key)).length).toBe(30);
  });

  it('the extra statistics and CIs are listed and computed', () => {
    const d = draftOf(descriptiveForm, ctx, {
      show: ['percentiles_10_90', 'harmonic', 'quadratic', 'ci_geomean', 'ci_harmonic', 'ci_quadratic', 'ci_median'],
    });
    const spec = finalized(descriptiveForm, d, ctx);
    expect(spec).toEqual({
      kind: 'descriptive',
      ciLevel: 0.95,
      show: ['n', 'percentiles_10_90', 'harmonic', 'quadratic', 'ci_geomean', 'ci_harmonic', 'ci_quadratic', 'ci_median'],
    });
    const res = run(spec, columnTable);
    if (res.kind !== 'descriptive') throw new Error('expected descriptive');
    const s = res.groups[0]!;
    const rows = descriptiveRows((spec as { show: string[] }).show, 0.95);
    expect(rows.map((r) => r.label)).toEqual([
      'Number of values',
      '10% Percentile',
      '90% Percentile',
      'Lower confidence limit of median',
      'Upper confidence limit of median',
      'Actual confidence level of median CI',
      'Lower 95% CI of geo. mean',
      'Upper 95% CI of geo. mean',
      'Harmonic mean',
      'Lower 95% CI of harm. mean',
      'Upper 95% CI of harm. mean',
      'Quadratic mean',
      'Lower 95% CI of quad. mean',
      'Upper 95% CI of quad. mean',
    ]);
    for (const r of rows) expect(Number.isFinite(r.value(s) as number)).toBe(true);
    // n = 10: the median CI runs from the 2nd to the 9th value, at 97.85% (Prism's table)
    expect(rows.find((r) => r.id === 'medianCiLevel')!.value(s)).toBeCloseTo(97.8515625, 6);
    const lines = descriptiveForm.summary(d, ctx).join('\n');
    expect(lines).toMatch(/10th and 90th percentiles/);
    expect(lines).toMatch(/rank p\(n \+ 1\)/);
    expect(lines).toMatch(/95% confidence intervals \(t distribution\) of the geometric mean \(from the logarithms\), the harmonic mean \(from the reciprocals\) and the quadratic mean \(from the squares\)/);
    expect(lines).toMatch(/median: the two values whose ranks give at least 95%/);
  });

  it('Subcolumns: each subcolumn, or row averages, on replicate data', () => {
    const g = ctxOf(groupedTable);
    const each = finalized(descriptiveForm, draftOf(descriptiveForm, g, { subcolumns: 'each' }), g);
    expect(each).toMatchObject({ subcolumns: 'each' });
    const resEach = run(each, groupedTable);
    if (resEach.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(resEach.groups.map((x) => [x.groupName, x.n])).toEqual([
      ['Low: Y1', 4],
      ['Low: Y2', 4],
      ['High: Y1', 4],
      ['High: Y2', 4],
    ]);
    const avg = finalized(descriptiveForm, draftOf(descriptiveForm, g, { subcolumns: 'average' }), g);
    const resAvg = run(avg, groupedTable);
    if (resAvg.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(resAvg.groups[0]!.n).toBe(4);
    expect(resAvg.groups[0]!.mean).toBeCloseTo(2.75, 12);
    expect(descriptiveForm.summary(draftOf(descriptiveForm, g, { subcolumns: 'average' }), g).join('\n')).toMatch(/averaged/);
    // Not stored for a table without replicates
    expect(finalized(descriptiveForm, draftOf(descriptiveForm, ctx, { subcolumns: 'each' }), ctx)).not.toHaveProperty('subcolumns');
  });

  it('grouped replicates are pooled, mean/SD data use the means; the dialog says so', () => {
    const g = ctxOf(groupedTable);
    expect(descriptiveForm.summary(draftOf(descriptiveForm, g), g).join('\n')).toMatch(/pooled/);
    const res = run(finalized(descriptiveForm, draftOf(descriptiveForm, g), g), groupedTable);
    if (res.kind !== 'descriptive') throw new Error('expected descriptive');
    expect(res.groups[0]!.n).toBe(8);
    const sm = ctxOf(summaryTable);
    expect(descriptiveForm.summary(draftOf(descriptiveForm, sm), sm).join('\n')).toMatch(/means only/);
    const html = renderAll(descriptiveForm, draftOf(descriptiveForm, g), g);
    expect(html).toContain('Quartiles (median, 25th and 75th percentiles)');
    expect(html).not.toContain('Not available');
    expect(html).toContain('ap-subcols-each');
    expect(renderAll(descriptiveForm, draftOf(descriptiveForm, sm), sm)).toContain('ignores the SD, SEM or CI values');
  });
});

describe('Normality and Lognormality Tests', () => {
  const ctx = ctxOf(columnTable);

  it('defaults to the three available normality tests and evaluates', () => {
    const d = draftOf(normalityForm, ctx);
    expect(normalityForm.validate!(d, ctx)).toBeNull();
    const spec = finalized(normalityForm, d, ctx);
    expect(spec).toEqual({ kind: 'assumptions', alpha: 0.05, tests: ['dagostino_pearson', 'anderson_darling', 'shapiro_wilk'] });
    const res = run(spec, columnTable);
    if (res.kind !== 'assumptions') throw new Error('expected assumptions');
    const ctrl = res.perGroup[0]!;
    expect(ctrl.shapiroWilk).toBeDefined();
    expect(ctrl.dagostinoPearson).toBeDefined();
    expect(ctrl.andersonDarling).toBeDefined();
    expect(ctrl.lognormality).toBeUndefined();
    expect(res.homoscedasticity).toEqual({});
  });

  it('relative likelihood alone (normal unticked) runs only the AICc comparison', () => {
    const sub = ctxOf(columnTable, ['a', 'b']);
    const d = { ...draftOf(normalityForm, sub, { alpha: 0.01 }), distributions: [], tests: [...draftOf(normalityForm, sub).tests!, 'lognormality' as const] };
    expect(normalityForm.validate!(d, sub)).toBeNull();
    const spec = finalized(normalityForm, d, sub);
    expect(spec).toEqual({ kind: 'assumptions', alpha: 0.01, tests: ['lognormality'], columnIds: ['a', 'b'] });
    const res = run(spec, columnTable);
    if (res.kind !== 'assumptions') throw new Error('expected assumptions');
    expect(res.perGroup.map((g) => g.groupId)).toEqual(['a', 'b']);
    expect(res.perGroup[0]!.lognormality?.relativeLikelihood).toBeGreaterThan(0);
    expect(res.perGroup[0]!.shapiroWilk).toBeUndefined();
    const lines = normalityForm.summary(d, sub);
    expect(lines.join('\n')).toMatch(/relative likelihood/);
    expect(lines.join('\n')).not.toMatch(/Shapiro/);
  });

  it('a preset of tests, and an older spec without tests (all seven) round-trip', () => {
    const preset = draftOf(normalityForm, ctx, { tests: ['shapiro_wilk', 'brown_forsythe'] });
    const spec = finalized(normalityForm, preset, ctx);
    expect(spec).toEqual({ kind: 'assumptions', alpha: 0.05, tests: ['shapiro_wilk', 'brown_forsythe'] });
    const res = run(spec, columnTable);
    if (res.kind !== 'assumptions') throw new Error('expected assumptions');
    expect(res.homoscedasticity?.brownForsythe).toBeDefined();
    expectRoundTrip(normalityForm, spec, ctx);
    const old = normalityForm.fromSpec!({ kind: 'assumptions' }, ctx);
    expect(finalized(normalityForm, old, ctx)).toEqual({
      kind: 'assumptions',
      alpha: 0.05,
      tests: ['dagostino_pearson', 'anderson_darling', 'shapiro_wilk', 'lognormality', 'brown_forsythe', 'levene', 'bartlett'],
    });
  });

  it('validates', () => {
    expect(normalityForm.validate!(draftOf(normalityForm, ctx, { tests: [] }), ctx)).toMatch(/at least one method to test for a normal/);
    expect(normalityForm.validate!(draftOf(normalityForm, ctx, { distributions: ['lognormal'], tests: [] }), ctx)).toMatch(/for a lognormal/);
    expect(normalityForm.validate!(draftOf(normalityForm, ctx, { distributions: [], tests: [] }), ctx)).toMatch(/Choose a distribution/);
    expect(normalityForm.validate!({ ...draftOf(normalityForm, ctx), distributions: [] }, ctx)).toMatch(/Choose a distribution/);
    const one = ctxOf(columnTable, ['a']);
    expect(normalityForm.validate!(draftOf(normalityForm, one, { distributions: [], tests: ['levene'] }), one)).toMatch(/two or more data sets/);
    expect(normalityForm.validate!(draftOf(normalityForm, ctx, { alpha: 0 }), ctx)).toMatch(/Alpha/);
  });

  it('renders every Prism option, all enabled', () => {
    const html = renderAll(normalityForm, draftOf(normalityForm, ctx), ctx);
    expect(html).toContain("D&#x27;Agostino-Pearson omnibus normality test (recommended)");
    expect(html).toContain('Dallal-Wilkinson-Lilliefors');
    expect(html).toContain('Create a QQ plot');
    expect(html).not.toContain('Not available');
  });

  it('lognormal, Kolmogorov-Smirnov and the QQ plot reach the engine', () => {
    const d = draftOf(normalityForm, ctx, {
      distributions: ['normal', 'lognormal'],
      tests: ['shapiro_wilk', 'kolmogorov_smirnov'],
      qqPlot: true,
    });
    expect(normalityForm.validate!(d, ctx)).toBeNull();
    const spec = finalized(normalityForm, d, ctx);
    expect(spec).toEqual({
      kind: 'assumptions',
      alpha: 0.05,
      tests: ['shapiro_wilk', 'kolmogorov_smirnov'],
      distributions: ['normal', 'lognormal'],
      qqPlot: true,
    });
    expectRoundTrip(normalityForm, spec, ctx);
    const res = run(spec, columnTable);
    if (res.kind !== 'assumptions') throw new Error('expected assumptions');
    expect(res.perGroup[0]!.kolmogorovSmirnov).toBeDefined();
    expect(res.perGroup[0]!.lognormal?.shapiroWilk).toBeDefined();
    expect(res.qqPlot).toBe(true);
    const lines = normalityForm.summary(d, ctx).join('\n');
    expect(lines).toMatch(/a normal \(Gaussian\) and a lognormal distribution: Shapiro-Wilk W[\s\S]*Kolmogorov-Smirnov/);
    expect(lines).toMatch(/natural logarithms/);
    expect(lines).toMatch(/QQ plot/);
  });
});

describe('Identify Outliers', () => {
  const ctx = ctxOf(columnTable);

  it('ROUT by default; flags the outlying Drug value', () => {
    const d = draftOf(outliersForm, ctx);
    const spec = finalized(outliersForm, d, ctx);
    expect(spec).toEqual({ kind: 'outliers', method: 'rout', qPercent: 1 });
    const res = run(spec, columnTable);
    if (res.kind !== 'outliers') throw new Error('expected outliers');
    const drug = res.perGroup.find((g) => g.groupId === 'b')!;
    expect(drug.detected.filter((x) => x.flagged).map((x) => x.value)).toEqual([12]);
    expect(outliersForm.summary(d, ctx)[0]).toBe(
      'ROUT method with Q = 1% (maximum false discovery rate) on each of 3 data sets (Control, Drug, Other)',
    );
  });

  it("Grubbs' with a preset alpha stores only alpha, on the chosen data sets", () => {
    const sub = ctxOf(columnTable, ['b']);
    const d = draftOf(outliersForm, sub, { method: 'grubbs', alpha: 0.01 });
    const spec = finalized(outliersForm, d, sub);
    expect(spec).toEqual({ kind: 'outliers', method: 'grubbs', alpha: 0.01, columnIds: ['b'] });
    const res = run(spec, columnTable);
    if (res.kind !== 'outliers') throw new Error('expected outliers');
    expect(res.perGroup[0]!.detected[0]!.flagged).toBe(true);
    expect(outliersForm.summary(d, sub).join('\n')).toMatch(/Grubbs' test \(two-sided, alpha = 0.01\) on Drug/);
    expectRoundTrip(outliersForm, spec, ctx);
  });

  it('keeps the Output options (auto-exclude only on a data table) and validates Q', () => {
    const stored = { kind: 'outliers' as const, method: 'rout' as const, qPercent: 5, autoExclude: true, cleanedTable: true };
    expectRoundTrip(outliersForm, stored, ctx);
    const edited = outliersForm.fromSpec!(stored, ctx);
    const summary = outliersForm.summary(edited, ctx);
    expect(summary).toContain('Exclude the outliers from Data 1 now (every other analysis of it then leaves them out)');
    expect(summary).toContain('Create a table "Cleaned data of …": Data 1 with the outliers left blank');
    const onTransform = { ...ctx, sourceIsDataTable: false };
    expect(finalized(outliersForm, edited, onTransform)).toEqual({ kind: 'outliers', method: 'rout', qPercent: 5, cleanedTable: true });
    expect(outliersForm.validate!({ ...edited, qPercent: 60 }, ctx)).toMatch(/Q must be/);
    const html = renderAll(outliersForm, edited, ctx);
    expect(html).toContain('Iterative Grubbs');
    expect(html).not.toContain('Not available');
    expect(html).toContain('Create a new table of cleaned data');
  });

  it("iterative Grubbs' stores alpha and reaches the engine", () => {
    const d = draftOf(outliersForm, ctx, { method: 'iterative_grubbs', alpha: 0.05 });
    const spec = finalized(outliersForm, d, ctx);
    expect(spec).toEqual({ kind: 'outliers', method: 'iterative_grubbs', alpha: 0.05 });
    const res = run(spec, columnTable);
    if (res.kind !== 'outliers') throw new Error('expected outliers');
    expect(res.method).toBe('iterative_grubbs');
    expect(res.perGroup.find((g) => g.groupId === 'b')!.detected.filter((x) => x.flagged).map((x) => x.cells)).toEqual([
      [{ columnId: 'b', subcolumnIndex: 0, rowIndex: 9 }],
    ]);
    expect(outliersForm.summary(d, ctx)[0]).toMatch(/^Iterative Grubbs' test \(two-sided, alpha = 0.05\)/);
  });
});

describe('One Sample t and Wilcoxon Test', () => {
  const ctx = ctxOf(columnTable);

  it('one sample t test vs 0 by default; evaluates', () => {
    const d = draftOf(oneSampleForm, ctx);
    const spec = finalized(oneSampleForm, d, ctx);
    expect(spec).toEqual({ kind: 'one_sample_test', method: 'one_sample_t', hypotheticalMean: 0, alpha: 0.05, tail: 'two_sided' });
    const res = run(spec, columnTable);
    if (res.kind !== 'one_sample_test') throw new Error('expected one sample');
    expect(res.results).toHaveLength(3);
    expect(res.results[0]!.pValue).toBeLessThan(0.001);
    expect(oneSampleForm.name(d, ctx)).toBe('One sample t test of Data 1');
  });

  it('Wilcoxon with Pratt, one-tailed, 99% confidence, on a subset', () => {
    const sub = ctxOf(columnTable, ['a']);
    const d = draftOf(oneSampleForm, sub, {
      method: 'wilcoxon_signed_rank',
      hypotheticalMean: 3,
      zeroHandling: 'pratt',
      tail: 'greater',
      alpha: 0.01,
    });
    expect(oneSampleForm.validate!(d, sub)).toBeNull();
    const spec = finalized(oneSampleForm, d, sub);
    expect(spec).toEqual({
      kind: 'one_sample_test',
      method: 'wilcoxon_signed_rank',
      hypotheticalMean: 3,
      alpha: 0.01,
      tail: 'greater',
      zeroHandling: 'pratt',
      continuityCorrection: true,
      columnIds: ['a'],
    });
    const res = run(spec, columnTable);
    if (res.kind !== 'one_sample_test') throw new Error('expected one sample');
    expect(res.results.map((r) => r.groupId)).toEqual(['a']);
    expect(res.results[0]!.exact).toBe(false);
    const lines = oneSampleForm.summary(d, sub);
    expect(lines[0]).toBe('Wilcoxon signed rank test of Control: is the median greater than 3?');
    expect(lines).toContain("Values equal to 3 are included when ranking (Pratt's method)");
    expect(lines.join('\n')).toMatch(/99% confidence interval \(one-sided\)/);
    expectRoundTrip(oneSampleForm, spec, ctx);
  });

  it('Wilcoxon exact P with few values; continuity correction can be turned off', () => {
    const d = draftOf(oneSampleForm, ctx, { method: 'wilcoxon_signed_rank', hypotheticalMean: 2, continuityCorrection: false });
    const spec = finalized(oneSampleForm, d, ctx);
    const res = run(spec, columnTable);
    if (res.kind !== 'one_sample_test') throw new Error('expected one sample');
    expect(res.results[0]!.exact).toBe(true);
    expect(oneSampleForm.summary(d, ctx).join('\n')).toMatch(/otherwise the normal approximation$/m);
  });

  it('validates and renders both tabs', () => {
    expect(oneSampleForm.validate!(draftOf(oneSampleForm, ctx, { hypotheticalMean: Number.NaN }), ctx)).toMatch(/hypothetical/);
    expect(oneSampleForm.validate!(draftOf(oneSampleForm, ctx, { alpha: 1.5 }), ctx)).toMatch(/Alpha/);
    const html = renderAll(oneSampleForm, draftOf(oneSampleForm, ctx), ctx);
    expect(html).toContain('Two-tailed (recommended)');
    expect(html).toContain('One sample ratio t test');
    expect(html).not.toContain('Not available');
    expect(html).toContain('Pratt');
    expect(html).toContain('P value style:');
  });

  it('ratio t test and the Output options', () => {
    const d = draftOf(oneSampleForm, ctx, {
      method: 'one_sample_ratio_t',
      hypotheticalMean: 2,
      report: { significantDigits: 3, pValueStyle: 'apa', reportEffectSizes: true },
    });
    expect(oneSampleForm.validate!(d, ctx)).toBeNull();
    expect(oneSampleForm.validate!({ ...d, hypotheticalMean: 0 }, ctx)).toMatch(/greater than 0/);
    const spec = finalized(oneSampleForm, d, ctx);
    expect(spec).toEqual({
      kind: 'one_sample_test',
      method: 'one_sample_ratio_t',
      hypotheticalMean: 2,
      alpha: 0.05,
      tail: 'two_sided',
      report: { significantDigits: 3, pValueStyle: 'apa', reportEffectSizes: true },
    });
    expectRoundTrip(oneSampleForm, spec, ctx);
    const res = run(spec, columnTable);
    if (res.kind !== 'one_sample_test') throw new Error('expected one sample');
    expect(res.method).toBe('one_sample_ratio_t');
    expect(res.results[0]!.ratio).toBeCloseTo(res.results[0]!.sampleEstimate / 2, 12);
    const lines = oneSampleForm.summary(d, ctx);
    expect(lines[0]).toBe('One sample ratio t test of each of 3 data sets (Control, Drug, Other): is the geometric mean different from 2?');
    expect(lines.join('\n')).toMatch(/natural logarithms[\s\S]*3 significant digits; P values in APA style/);
    expect(oneSampleForm.name(d, ctx)).toBe('One sample ratio t test of Data 1');
  });
});

describe('ROC Curve', () => {
  const ctx = ctxOf(columnTable, ['a', 'b']);

  it('first chosen data set = controls, second = patients; evaluates', () => {
    const d = draftOf(rocForm, ctx);
    expect(rocForm.validate!(d, ctx)).toBeNull();
    const spec = finalized(rocForm, d, ctx);
    expect(spec).toEqual({ kind: 'roc', controlColumnId: 'a', caseColumnId: 'b', seMethod: 'delong', direction: 'auto', alpha: 0.05 });
    const res = run(spec, columnTable);
    if (res.kind !== 'roc') throw new Error('expected roc');
    expect(res.curves).toHaveLength(1);
    expect(res.curves[0]!.auc).toBe(1);
    expect(rocForm.summary(d, ctx)[0]).toBe('ROC curve: Drug (patients) vs. Control (controls)');
  });

  it('direction, Hanley-McNeil and confidence level reach the engine', () => {
    const d = draftOf(rocForm, ctx, { direction: 'lower_is_positive', seMethod: 'hanley_mcneil', alpha: 0.1 });
    const spec = finalized(rocForm, d, ctx);
    const res = run(spec, columnTable);
    if (res.kind !== 'roc') throw new Error('expected roc');
    expect(res.seMethod).toBe('hanley_mcneil');
    expect(res.alpha).toBe(0.1);
    expect(res.curves[0]!.auc).toBe(0);
    expect(rocForm.summary(d, ctx).join('\n')).toMatch(/Hanley-McNeil standard error and 90% confidence interval/);
    expectRoundTrip(rocForm, spec, ctxOf(columnTable));
  });

  it('edits a stored multi-curve or id-less spec as one control/patient pair', () => {
    const all = ctxOf(columnTable);
    const fromCurves = rocForm.fromSpec!({ kind: 'roc', curves: [{ id: 'x', name: 'x', controlColumnId: 'c', caseColumnId: 'b' }] }, all);
    expect([fromCurves.controlColumnId, fromCurves.caseColumnId]).toEqual(['c', 'b']);
    expect(fromCurves.curves).toBeUndefined();
    const bare = rocForm.fromSpec!({ kind: 'roc' }, all);
    expect([bare.controlColumnId, bare.caseColumnId]).toEqual(['a', 'b']);
  });

  it('validates the pair', () => {
    expect(rocForm.validate!(draftOf(rocForm, ctx, { caseColumnId: 'a' }), ctx)).toMatch(/different/);
    const one = ctxOf({ ...columnTable, columns: [columnTable.columns[0]!] });
    expect(rocForm.validate!(draftOf(rocForm, one), one)).toMatch(/two data sets/);
    const html = renderAll(rocForm, draftOf(rocForm, ctxOf(columnTable)), ctxOf(columnTable));
    expect(html).toContain('Control (healthy) values are in:');
    expect(html).toContain('Clopper-Pearson (exact) method.');
    expect(html).not.toContain('Not available');
  });

  it('Clopper-Pearson intervals reach the engine', () => {
    const d = draftOf(rocForm, ctx, { proportionCi: 'clopper_pearson' });
    const spec = finalized(rocForm, d, ctx);
    expect(spec).toMatchObject({ proportionCi: 'clopper_pearson' });
    expectRoundTrip(rocForm, spec, ctxOf(columnTable));
    const res = run(spec, columnTable);
    if (res.kind !== 'roc') throw new Error('expected roc');
    expect(res.proportionCi).toBe('clopper_pearson');
    expect(rocForm.summary(d, ctx).join('\n')).toMatch(/Clopper-Pearson \(exact\) confidence intervals/);
  });
});
