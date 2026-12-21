import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  differenceCI,
  evaluateAnalysisNode,
  koopmanRrCI,
  type AnalysisResult,
  type AnalysisSpec,
  type ContingencyAnalysisResult,
  type CorrelationAnalysisResult,
  type CorrelationAnalysisSpec,
  type DataTable,
  type PcaAnalysisResult,
  type PcaAnalysisSpec,
  type SurvivalAnalysisResult,
  type SurvivalAnalysisSpec,
} from '@sigcurve/stat-core';
import { dataSetsOf } from '../src/components/modals/analysis/dataSets';
import type { ParamsContext, ParamsFormDef } from '../src/components/modals/analysis/types';
import { contingencyForm } from '../src/components/modals/analysis/params/contingency';
import { survivalForm } from '../src/components/modals/analysis/params/survival';
import { correlationForm } from '../src/components/modals/analysis/params/correlation';
import { pcaForm } from '../src/components/modals/analysis/params/pca';
import { ContingencyResults } from '../src/components/results/ContingencyResults';
import { SurvivalResults } from '../src/components/results/SurvivalResults';
import { CorrelationResults } from '../src/components/results/CorrelationResults';
import { PcaResults } from '../src/components/results/PcaResults';

/* Parameters dialogs for Contingency, Survival, Correlation (matrix) and PCA: defaults (with and
 * without a catalog preset), editing round-trips, finalize, validation, summaries, every tab
 * renders, every finalized spec evaluates in the engine, and the results sheets render. */

type AnyForm = ParamsFormDef<any>;

function ctxFor(table: DataTable, chosenIds?: string[]): ParamsContext {
  const dataSets = dataSetsOf(table);
  const keep = chosenIds ? new Set(chosenIds) : null;
  return { table, dataSets, chosen: dataSets.filter((d) => !keep || keep.has(d.id)) };
}

function draft(form: AnyForm, ctx: ParamsContext, preset?: Record<string, unknown>): any {
  return { ...form.defaults(ctx), ...(preset ?? {}) };
}

function finalize(form: AnyForm, d: any, ctx: ParamsContext): AnalysisSpec {
  return form.finalize ? form.finalize(d, ctx) : d;
}

function run(spec: AnalysisSpec, table: DataTable): AnalysisResult {
  return evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: table.id, spec, enabled: true }, table);
}

/** Renders every tab; returns the markup of all tabs joined. */
function renderAll(form: AnyForm, d: any, ctx: ParamsContext): string {
  const tabs = typeof form.tabs === 'function' ? form.tabs(d, ctx) : form.tabs;
  return tabs
    .map((t) => renderToStaticMarkup(createElement(form.Body, { tab: t.id, spec: d, set: () => undefined, ctx })))
    .join('\n');
}

// ---------------------------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------------------------

const contingency = (rowLabels: string[], cols: Array<[string, Array<number | null>]>): DataTable => ({
  id: 'ct',
  name: 'Trial',
  kind: 'contingency',
  exclusions: [],
  rowLabels,
  columns: cols.map(([name, counts], i) => ({ id: `o${i}`, name, counts })),
});

const ct2x2 = contingency(['Treated', 'Placebo'], [
  ['Died', [5, 15]],
  ['Survived', [45, 35]],
]);
const ct3x2 = contingency(['Low', 'Mid', 'High'], [
  ['Response', [4, 9, 16]],
  ['No response', [26, 21, 14]],
]);
const ct3x3 = contingency(['A', 'B', 'C'], [
  ['X', [10, 12, 8]],
  ['Y', [7, 9, 15]],
  ['Z', [11, 4, 6]],
]);

const survival: DataTable = {
  id: 'sv',
  name: 'Cohort',
  kind: 'survival',
  exclusions: [],
  timeUnits: 'months',
  arms: [
    { id: 'low', name: 'Low dose', times: [3, 5, 8, 12, 15, 20, 24, 30], status: [1, 1, 0, 1, 1, 0, 1, 0] },
    { id: 'mid', name: 'Mid dose', times: [4, 9, 12, 18, 22, 26, 33, 36], status: [1, 0, 1, 1, 0, 1, 0, 0] },
    { id: 'high', name: 'High dose', times: [10, 14, 21, 28, 32, 36, 40, 44], status: [1, 0, 0, 1, 0, 0, 1, 0] },
  ],
};
const survival2: DataTable = { ...survival, id: 'sv2', arms: survival.kind === 'survival' ? survival.arms.slice(0, 2) : [] };

const columns: DataTable = {
  id: 'col',
  name: 'Biomarkers',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'A', name: 'Alpha', values: [1.2, 2.3, 3.1, 4.8, 5.2, 6.9, 7.1] },
    { id: 'B', name: 'Beta', values: [2.0, 2.9, 3.8, 5.5, 5.1, 7.7, 8.4] },
    { id: 'C', name: 'Gamma', values: [9.1, 7.2, 8.8, 5.4, 6.1, 3.3, 2.8] },
  ],
};

const xy: DataTable = {
  id: 'xy',
  name: 'Dose response',
  kind: 'xy',
  xTitle: 'Dose',
  xFormat: 'numbers',
  subcolumnCount: 1,
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1, 2, 3, 4, 5, 6],
  series: [
    { id: 'y1', name: 'Response', subcolumns: [[2.1, 3.9, 6.2, 7.8, 10.1, 12.2]] },
    { id: 'y2', name: 'Toxicity', subcolumns: [[0.5, 0.4, 0.9, 1.3, 1.1, 2.0]] },
  ],
};

const mv: DataTable = {
  id: 'mv',
  name: 'Cytokines',
  kind: 'multiple_variables',
  exclusions: [],
  columns: [
    { id: 'sid', name: 'Subject', kind: 'id', values: ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'] },
    { id: 'grp', name: 'Cohort', kind: 'categorical', values: ['H', 'H', 'H', 'H', 'I', 'I', 'I', 'I'] },
    { id: 'il6', name: 'IL-6', kind: 'numeric', values: [1.1, 1.4, 0.9, 1.2, 4.5, 5.1, 3.9, 4.8] },
    { id: 'tnf', name: 'TNF', kind: 'numeric', values: [2.0, 2.4, 1.8, 2.2, 6.1, 5.7, 6.6, 5.9] },
    { id: 'il10', name: 'IL-10', kind: 'numeric', values: [5.5, 5.1, 6.0, 5.8, 2.1, 2.6, 1.9, null] },
    { id: 'crp', name: 'CRP', kind: 'numeric', values: [3.3, 2.9, 3.7, 3.1, 8.8, 9.4, 7.9, 9.0] },
  ],
};

// ---------------------------------------------------------------------------------------------
// Contingency
// ---------------------------------------------------------------------------------------------

const ctResults = (res: ContingencyAnalysisResult, spec: AnalysisSpec) =>
  renderToStaticMarkup(
    createElement(ContingencyResults, { result: res, spec: spec.kind === 'contingency' ? spec : undefined, tableName: 'Trial' }),
  );

describe("Parameters: Contingency Table (Chi-square and Fisher's exact test)", () => {
  it("2 × 2: Fisher's exact test and Prism's recommended CI methods by default", () => {
    const ctx = ctxFor(ct2x2);
    const d = draft(contingencyForm, ctx);
    expect(d).toMatchObject({
      method: 'fisher_exact',
      rrCiMethod: 'koopman',
      diffCiMethod: 'newcombe_wilson_cc',
      propCiMethod: 'wilson_brown',
      ciMethod: 'baptista_pike',
    });
    expect(contingencyForm.validate?.(d, ctx)).toBeNull();
    const text = contingencyForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/Fisher's exact test, two-sided/);
    expect(text).toMatch(/relative risk \(Koopman asymptotic score CI\).*Newcombe\/Wilson with continuity correction.*odds ratio \(Baptista-Pike CI\)/);

    const spec = finalize(contingencyForm, d, ctx);
    expect(spec).toEqual({
      kind: 'contingency',
      method: 'fisher_exact',
      ciMethod: 'baptista_pike',
      alpha: 0.05,
      rrCiMethod: 'koopman',
      diffCiMethod: 'newcombe_wilson_cc',
      propCiMethod: 'wilson_brown',
      effects: { relativeRisk: true, difference: true, oddsRatio: true },
    });
    const res = run(spec, ct2x2) as ContingencyAnalysisResult;
    expect(res.exact).toBe(true);
    const k = koopmanRrCI(5, 45, 15, 35, 0.05);
    expect(res.effectSizes?.relativeRisk?.ciLower).toBeCloseTo(k.ciLower, 12);
    expect(res.effectSizes?.relativeRisk?.ciUpper).toBeCloseTo(k.ciUpper, 12);
    const diff = differenceCI(5, 45, 15, 35, 'newcombe_wilson_cc', 0.05);
    expect(res.effectSizes?.attributableRisk?.ciLower).toBeCloseTo(diff.ciLower, 12);

    const html = ctResults(res, spec);
    expect(html).toContain('Fisher&#x27;s exact test');
    expect(html).toContain('Reciprocal of relative risk');
    expect(html).toContain('Koopman asymptotic score');
    expect(html).toContain('Newcombe/Wilson with continuity correction');
    expect(html).toContain('95% CI');
    expect(html).not.toContain('Sensitivity'); // not ticked
  });

  it('one-sided P, NNT, diagnostic values and phi, at a 99% confidence level', () => {
    const ctx = ctxFor(ct2x2);
    const d = {
      ...draft(contingencyForm, ctx),
      tails: 'one',
      alpha: 0.01,
      propCiMethod: 'clopper_pearson',
      effects: { relativeRisk: true, difference: true, nnt: true, oddsRatio: true, diagnostic: true, phi: true },
    };
    expect(contingencyForm.summary(d, ctx).join('\n')).toMatch(/one-sided P value[\s\S]*number needed to treat[\s\S]*Clopper-Pearson[\s\S]*phi[\s\S]*99% confidence/);
    const spec = finalize(contingencyForm, d, ctx);
    expect(spec).toMatchObject({ tails: 'one', propCiMethod: 'clopper_pearson', alpha: 0.01 });
    const res = run(spec, ct2x2) as ContingencyAnalysisResult;
    expect(res.tails).toBe('one');
    expect(res.pValue).toBeLessThan(res.pValueTwoSided!);
    expect(res.effectSizes?.nnt).toBeDefined();
    expect(res.effectSizes?.positivePredictive?.estimate).toBeCloseTo(5 / 50, 12);
    expect(res.effectSizes?.likelihoodRatioPositive).toBeDefined();
    expect(res.phi).toBeGreaterThan(0);
    const html = ctResults(res, spec);
    expect(html).toContain('One-sided');
    expect(html).toContain('Two-sided P value');
    expect(html).toMatch(/Number needed to (treat|harm)/);
    expect(html).toContain('Positive predictive value (PPV)');
    expect(html).toContain('Clopper-Pearson');
    expect(html).toContain('Phi (φ)');
    expect(html).toContain('99% CI');
  });

  it("chi-square with Yates' correction (from a preset) on a 2 × 2 table", () => {
    const ctx = ctxFor(ct2x2);
    const d = draft(contingencyForm, ctx, { method: 'chi_square', yatesCorrection: true });
    expect(contingencyForm.summary(d, ctx).join('\n')).toMatch(/Chi-square test with Yates' continuity correction, df = 1/);
    const spec = finalize(contingencyForm, d, ctx);
    expect(spec).toMatchObject({ method: 'chi_square', yatesCorrection: true });
    const withYates = run(spec, ct2x2) as ContingencyAnalysisResult;
    const without = run(finalize(contingencyForm, { ...d, yatesCorrection: false }, ctx), ct2x2) as ContingencyAnalysisResult;
    expect(withYates.statistic!).toBeLessThan(without.statistic!);
    expect(withYates.pValue).toBeGreaterThan(without.pValue);
  });

  it('larger tables: chi-square by default, trend only for 2 columns × 3+ ordered rows, Yates and one-sided dropped', () => {
    const ctx = ctxFor(ct3x2);
    const d = draft(contingencyForm, ctx);
    expect(d.method).toBe('chi_square');
    const trend = { ...d, method: 'chi_square_trend', yatesCorrection: true, tails: 'one' };
    expect(contingencyForm.validate?.(trend, ctx)).toBeNull();
    expect(contingencyForm.summary(trend, ctx).join('\n')).toMatch(/proportion in the left column across the 3 rows/);
    const spec = finalize(contingencyForm, trend, ctx);
    expect(spec).not.toHaveProperty('yatesCorrection');
    expect(spec).not.toHaveProperty('tails');
    const res = run(spec, ct3x2) as ContingencyAnalysisResult;
    expect(res.method).toBe('chi_square_trend');
    expect(res.df).toBe(1);
    expect(res.effectSizes).toBeUndefined();

    const fisher = run(finalize(contingencyForm, { ...d, method: 'fisher_exact' }, ctx), ct3x2) as ContingencyAnalysisResult;
    expect(fisher.method).toBe('fisher_exact');
    expect(Number.isFinite(fisher.pValue)).toBe(true);

    const ctx3 = ctxFor(ct3x3);
    expect(contingencyForm.validate?.({ ...d, method: 'chi_square_trend' }, ctx3)).toMatch(/two columns/);
    expect(contingencyForm.validate?.({ ...d, method: 'chi_square_trend' }, ctxFor(ct2x2))).toMatch(/two columns/);
    const chi = run(finalize(contingencyForm, draft(contingencyForm, ctx3), ctx3), ct3x3) as ContingencyAnalysisResult;
    expect(chi.df).toBe(4);
  });

  it("larger tables: Cramér's V and pairwise comparisons of rows with a correction", () => {
    const ctx = ctxFor(ct3x3);
    const d = { ...draft(contingencyForm, ctx), effects: { phi: true }, pairwiseRows: { correction: 'bonferroni' } };
    const text = contingencyForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/Cramér's V/);
    expect(text).toMatch(/Bonferroni correction across the 3 pairs of rows/);
    const spec = finalize(contingencyForm, d, ctx);
    expect(spec).toMatchObject({ pairwiseRows: { correction: 'bonferroni' }, effects: { phi: true } });
    const res = run(spec, ct3x3) as ContingencyAnalysisResult;
    expect(res.cramersV).toBeGreaterThan(0);
    const cmp = res.pairwiseRows!.comparisons;
    expect(cmp).toHaveLength(3);
    for (const c of cmp) expect(c.adjustedPValue).toBeCloseTo(Math.min(1, 3 * c.pValue), 12);
    const html = ctResults(res, spec);
    expect(html).toContain('Comparisons of each pair of rows');
    expect(html).toContain('Adjusted P value');
    expect(html).toContain('Cramér&#x27;s V');
    expect(html).toContain('Percentage of row total');

    // A 2 × 2 table drops the pairwise choice.
    expect(finalize(contingencyForm, { ...draft(contingencyForm, ctxFor(ct2x2)), pairwiseRows: { correction: 'none' } }, ctxFor(ct2x2))).not.toHaveProperty('pairwiseRows');
  });

  it('round-trips a stored spec (keeping its CI methods) and validates the table', () => {
    const ctx = ctxFor(ct2x2);
    const stored: AnalysisSpec = { kind: 'contingency', method: 'chi_square', yatesCorrection: true, ciMethod: 'woolf', alpha: 0.01 };
    const d = contingencyForm.fromSpec!(stored, ctx);
    expect(d).toMatchObject({ rrCiMethod: 'katz', diffCiMethod: 'newcombe_wilson', propCiMethod: 'wilson' });
    expect(finalize(contingencyForm, d, ctx)).toEqual({
      ...stored,
      effects: { relativeRisk: true, difference: true, oddsRatio: true, diagnostic: true },
    });
    expect(contingencyForm.fromSpec!({ kind: 'pca' }, ctx).kind).toBe('contingency');
    expect(contingencyForm.validate?.(d, ctxFor(columns))).toMatch(/Contingency table/);
    expect(contingencyForm.validate?.(d, ctxFor(contingency(['Only'], [['A', [3]], ['B', [4]]])))).toMatch(/two rows/);
  });

  it('renders both tabs with every option enabled', () => {
    const ctx = ctxFor(ct2x2);
    const html = renderAll(contingencyForm, draft(contingencyForm, ctx), ctx);
    expect(html).toContain('Calculations for tables with two rows and two columns');
    expect(html).toContain('Koopman asymptotic score (recommended)');
    expect(html).toContain('One-sided');
    expect(html).toContain('Number needed to treat');
    expect(html).toContain('Show this many significant digits');
    expect(html).not.toContain('Not available in Panelwise yet');
    expect(renderAll(contingencyForm, draft(contingencyForm, ctxFor(ct3x3)), ctxFor(ct3x3))).toContain('Needs exactly two columns');
  });
});

// ---------------------------------------------------------------------------------------------
// Survival
// ---------------------------------------------------------------------------------------------

describe('Parameters: Survival Curve', () => {
  it('log-rank with asymmetrical CIs by default; evaluates every group', () => {
    const ctx = ctxFor(survival);
    const d = draft(survivalForm, ctx);
    expect(d).toMatchObject({ comparisonTest: 'log_rank', ciType: 'log_log', alpha: 0.05, multiGroupPMethod: 'sas_spss' });
    expect(survivalForm.validate?.(d, ctx)).toBeNull();
    const text = survivalForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/Kaplan–Meier survival curves for 3 groups: Low dose, Mid dose, High dose/);
    expect(text).toMatch(/comparing all 3 curves \(P value as SPSS and SAS compute it\)/);
    expect(text).toMatch(/asymmetrical/);
    const spec = finalize(survivalForm, d, ctx);
    expect(spec).toEqual({ kind: 'survival', comparisonTest: 'log_rank', ciType: 'log_log', alpha: 0.05 });
    const res = run(spec, survival) as SurvivalAnalysisResult;
    expect(res.curves).toHaveLength(3);
    expect(res.comparison?.test).toBe('log_rank');
    expect(res.comparison?.df).toBe(2);
    expect(res.observedExpected).toHaveLength(3);
  });

  it('log-rank test for trend with custom scores, symmetrical CIs and chosen number-at-risk times', () => {
    const ctx = ctxFor(survival);
    const d = { ...draft(survivalForm, ctx), comparisonTest: 'log_rank_trend', trendScores: [0, 10, 40], ciType: 'asymptotic', alpha: 0.1, riskTableTimes: [0, 12, 24, 36] };
    expect(survivalForm.validate?.(d, ctx)).toBeNull();
    const text = survivalForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/trend across the 3 groups in table order \(scores 0, 10, 40/);
    expect(text).toMatch(/Number at risk at times 0, 12, 24, 36/);
    expect(text).toMatch(/90% confidence intervals of survival: symmetrical/);
    const spec = finalize(survivalForm, d, ctx) as SurvivalAnalysisSpec;
    expect(spec.trendScores).toEqual([0, 10, 40]);
    const res = run(spec, survival) as SurvivalAnalysisResult;
    expect(res.comparison?.test).toBe('log_rank_trend');
    expect(res.comparison?.df).toBe(1);
    expect(Number.isFinite(res.comparison!.pValue)).toBe(true);
    expect(res.riskTable.times).toEqual([0, 12, 24, 36]);
    expect(res.alpha).toBe(0.1);

    // Scores are dropped for the other tests; equal scores and empty times are rejected.
    expect(finalize(survivalForm, { ...d, comparisonTest: 'gehan_breslow_wilcoxon' }, ctx)).not.toHaveProperty('trendScores');
    expect(survivalForm.validate?.({ ...d, trendScores: [2, 2, 2] }, ctx)).toMatch(/not all be equal/);
    expect(survivalForm.validate?.({ ...d, trendScores: [1, 2] }, ctx)).toMatch(/every group/);
    expect(survivalForm.validate?.({ ...d, riskTableTimes: [] }, ctx)).toMatch(/at least one time/);
  });

  it('Prism 5 P values, both tests, pairwise comparisons and the results-table display', () => {
    const ctx = ctxFor(survival);
    const d = {
      ...draft(survivalForm, ctx),
      multiGroupPMethod: 'prism5',
      reportBothTests: true,
      pairwise: { correction: 'holm_sidak' },
      display: { percent: true, showDeaths: true },
    };
    const text = survivalForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/older conservative method/);
    expect(text).toMatch(/Also reported: the log-rank and Gehan-Breslow-Wilcoxon tests and the log-rank test for trend/);
    expect(text).toMatch(/Holm–Šídák correction across the 3 pairs of curves/);
    expect(text).toMatch(/deaths \(1 − survival\) as percents/);
    const spec = finalize(survivalForm, d, ctx);
    expect(spec).toEqual({
      kind: 'survival',
      comparisonTest: 'log_rank',
      ciType: 'log_log',
      alpha: 0.05,
      reportBothTests: true,
      multiGroupPMethod: 'prism5',
      pairwise: { correction: 'holm_sidak' },
      display: { showDeaths: true, percent: true },
    });
    const res = run(spec, survival) as SurvivalAnalysisResult;
    const full = run(finalize(survivalForm, draft(survivalForm, ctx), ctx), survival) as SurvivalAnalysisResult;
    expect(res.multiGroupPMethod).toBe('prism5');
    expect(res.comparison!.chi2).toBeLessThanOrEqual(full.comparison!.chi2); // conservative
    expect(res.tests?.map((t) => t.test)).toEqual(['log_rank', 'gehan_breslow_wilcoxon', 'log_rank_trend']);
    expect(res.pairwise?.comparisons).toHaveLength(3);

    const html = renderToStaticMarkup(createElement(SurvivalResults, { result: res, spec: spec as SurvivalAnalysisSpec, tableName: 'Cohort', timeUnits: 'months' }));
    expect(html).toContain('Gehan-Breslow-Wilcoxon test');
    expect(html).toContain('Older conservative method');
    expect(html).toContain('Comparisons of each pair of curves');
    expect(html).toContain('Deaths (%)');
    expect(html).toContain('Number at risk');
    expect(html).toContain('Observed and expected deaths');
  });

  it('two groups: no trend test; Gehan-Breslow-Wilcoxon and hazard ratio with its reciprocal', () => {
    const ctx = ctxFor(survival2);
    const d = draft(survivalForm, ctx, { comparisonTest: 'gehan_breslow_wilcoxon', alpha: 0.1, multiGroupPMethod: 'prism5', pairwise: { correction: 'none' } });
    expect(survivalForm.validate?.({ ...d, comparisonTest: 'log_rank_trend' }, ctx)).toMatch(/three or more groups/);
    expect(survivalForm.summary(d, ctx).join('\n')).toMatch(/Gehan-Breslow-Wilcoxon test comparing the two curves[\s\S]*Hazard ratio/);
    const spec = finalize(survivalForm, d, ctx);
    expect(spec).not.toHaveProperty('multiGroupPMethod');
    expect(spec).not.toHaveProperty('pairwise');
    const res = run(spec, survival2) as SurvivalAnalysisResult;
    expect(res.comparison?.test).toBe('gehan_breslow_wilcoxon');
    expect(res.hazardRatio).toBeDefined();
    const html = renderToStaticMarkup(createElement(SurvivalResults, { result: res, spec: spec as SurvivalAnalysisSpec, tableName: 'Cohort' }));
    expect(html).toContain('Low dose/Mid dose');
    expect(html).toContain('Mid dose/Low dose');
    expect(html).toContain('90% CI of ratio');
  });

  it('round-trips a stored spec, rejects other tables and renders', () => {
    const ctx = ctxFor(survival);
    const stored: AnalysisSpec = { kind: 'survival', comparisonTest: 'log_rank_trend', ciType: 'asymptotic', alpha: 0.01, trendScores: [1, 2, 4], riskTableTimes: [0, 10] };
    expect(finalize(survivalForm, survivalForm.fromSpec!(stored, ctx), ctx)).toEqual(stored);
    expect(survivalForm.validate?.(draft(survivalForm, ctx), ctxFor(columns))).toMatch(/Survival table/);
    const html = renderAll(survivalForm, survivalForm.fromSpec!(stored, ctx), ctx);
    expect(html).toContain('Code for death or event');
    expect(html).toContain('Match SPSS and SAS');
    expect(html).toContain('Older conservative method.');
    expect(html).toContain('Report both the log-rank and the Gehan-Breslow-Wilcoxon tests');
    expect(html).toContain('Other codes are not available in Panelwise');
  });
});

// ---------------------------------------------------------------------------------------------
// Correlation
// ---------------------------------------------------------------------------------------------

const corrResults = (res: CorrelationAnalysisResult, spec: AnalysisSpec) =>
  renderToStaticMarkup(
    createElement(CorrelationResults, { result: res, spec: spec.kind === 'correlation' ? spec : undefined, tableName: 'T' }),
  );

describe('Parameters: Correlation and Correlation matrix', () => {
  it('XY: X with each Y by default, every pair, no correction unless asked (always explicit)', () => {
    const ctx = ctxFor(xy);
    const d = draft(correlationForm, ctx);
    expect(d.columnIds).toEqual(['__x__', 'y1', 'y2']);
    expect(correlationForm.validate?.(d, ctx)).toBeNull();
    const spec = finalize(correlationForm, d, ctx) as CorrelationAnalysisSpec;
    expect(spec).toEqual({ kind: 'correlation', method: 'pearson', fdrAdjust: false, correction: 'none', alpha: 0.05 });
    const res = run(spec, xy) as CorrelationAnalysisResult;
    expect(res.pairs).toHaveLength(3);
    expect(res.qMatrix).toBeUndefined();
    expect(correlationForm.summary(d, ctx).join('\n')).toMatch(/each of the 3 pairs of 3 data sets: Dose, Response, Toxicity[\s\S]*No correction/);

    // Only one Y data set ticked in Analyze Data: X vs. that data set.
    const one = ctxFor(xy, ['y1']);
    const d1 = draft(correlationForm, one);
    const s1 = finalize(correlationForm, d1, one) as CorrelationAnalysisSpec;
    expect(s1.columnIds).toEqual(['__x__', 'y1']);
    const r1 = run(s1, xy) as CorrelationAnalysisResult;
    expect(r1.pairs).toHaveLength(1);
    expect(correlationForm.summary(d1, one)[0]).toMatch(/between Dose and Response/);
    const html = corrResults(r1, s1);
    expect(html).toContain('Dose vs. Response');
    expect(html).toContain('95% confidence interval');
    expect(html).toContain('P (two-tailed)');
    expect(html).toContain('Number of XY pairs');
  });

  it('Column table: Spearman between two specific columns (preset), and Kendall', () => {
    const ctx = ctxFor(columns);
    const d = draft(correlationForm, ctx, { pairing: 'two', method: 'spearman' });
    expect(correlationForm.validate?.(d, ctx)).toBeNull();
    const spec = finalize(correlationForm, d, ctx) as CorrelationAnalysisSpec;
    expect(spec).toEqual({ kind: 'correlation', method: 'spearman', fdrAdjust: false, correction: 'none', alpha: 0.05, columnIds: ['A', 'B'] });
    const res = run(spec, columns) as CorrelationAnalysisResult;
    expect(res.method).toBe('spearman');
    expect(res.pairs).toHaveLength(1);
    expect(correlationForm.validate?.({ ...d, pairA: 'C', pairB: 'C' }, ctx)).toMatch(/two different/);

    const back = correlationForm.fromSpec!(spec, ctx);
    expect(back).toMatchObject({ pairing: 'two', pairA: 'A', pairB: 'B', correction: 'none' });
    expect(finalize(correlationForm, back, ctx)).toEqual(spec);

    const kendall = run(finalize(correlationForm, { ...draft(correlationForm, ctx), method: 'kendall' }, ctx), columns) as CorrelationAnalysisResult;
    expect(kendall.method).toBe('kendall');
    expect(kendall.pairs).toHaveLength(3);
  });

  it('Multiple Variables matrix: numeric variables only, BH FDR with its own Q, subsets stored as columnIds', () => {
    const ctx = ctxFor(mv);
    const d = draft(correlationForm, ctx, { pairing: 'matrix' });
    expect(d.columnIds).toEqual(['il6', 'tnf', 'il10', 'crp']);
    const fdr = { ...d, correction: 'bh_fdr', fdrQ: 0.1 };
    expect(correlationForm.summary(fdr, ctx).join('\n')).toMatch(/False Discovery Rate across the 6 pairs: Original FDR method of Benjamini and Hochberg, q value for each, discovery if q < 0.1/);
    expect(correlationForm.name(fdr, ctx)).toBe('Correlation matrix of Cytokines');
    const spec = finalize(correlationForm, fdr, ctx) as CorrelationAnalysisSpec;
    expect(spec).toEqual({ kind: 'correlation', method: 'pearson', fdrAdjust: true, correction: 'bh_fdr', fdrQ: 0.1, alpha: 0.05 });
    const res = run(spec, mv) as CorrelationAnalysisResult;
    expect(res.variableIds).toEqual(['il6', 'tnf', 'il10', 'crp']);
    expect(res.pairs.every((p) => p.qValue !== undefined)).toBe(true);
    expect(res.nMatrix[0]![2]).toBe(7); // IL-10 has one missing value: pairwise deletion
    const html = corrResults(res, spec);
    expect(html).toContain('q value');
    expect(html).toContain('Discovery? (q &lt; 0.1)');
    expect(html).toContain('Desired false discovery rate (Q)');

    const subset = finalize(correlationForm, { ...d, columnIds: ['tnf', 'crp', 'il6'] }, ctx) as CorrelationAnalysisSpec;
    expect(subset.columnIds).toEqual(['il6', 'tnf', 'crp']);
    expect((run(subset, mv) as CorrelationAnalysisResult).pairs).toHaveLength(3);
    expect(correlationForm.validate?.({ ...d, columnIds: ['tnf'] }, ctx)).toMatch(/at least two variables/);
  });

  it('Holm–Šídák, one-tailed, listwise deletion, a control variable and the r² heat map', () => {
    const ctx = ctxFor(mv);
    const d = { ...draft(correlationForm, ctx), correction: 'holm_sidak', tails: 'one', missing: 'listwise', heatMap: 'r2' };
    const spec = finalize(correlationForm, d, ctx) as CorrelationAnalysisSpec;
    expect(spec).toMatchObject({ correction: 'holm_sidak', fdrAdjust: true, tails: 'one', missing: 'listwise', heatMap: 'r2' });
    expect(spec).not.toHaveProperty('fdrQ');
    const res = run(spec, mv) as CorrelationAnalysisResult;
    expect(res.tails).toBe('one');
    expect(res.nComplete).toBe(7);
    expect(res.pairs.every((p) => p.n === 7 && p.adjustedPValue! >= p.pValue)).toBe(true);
    const html = corrResults(res, spec);
    expect(html).toContain('Adjusted P value');
    expect(html).toContain('P (one-tailed)');
    expect(html).toContain('Rows with any missing value excluded (7 rows used)');
    expect(html).toContain('Heat map of r²');
    expect(html).toContain('<svg');

    const ctrl = { ...draft(correlationForm, ctx), pairing: 'control', controlId: 'crp' };
    const cs = finalize(correlationForm, ctrl, ctx) as CorrelationAnalysisSpec;
    expect(cs).toMatchObject({ controlId: 'crp', columnIds: ['crp', 'il6', 'tnf', 'il10'] });
    expect(correlationForm.summary(ctrl, ctx)[0]).toMatch(/between CRP and each of IL-6, TNF, IL-10/);
    const cr = run(cs, mv) as CorrelationAnalysisResult;
    expect(cr.pairs).toHaveLength(3);
    expect(cr.pairs.every((p) => p.varAId === 'crp' || p.varBId === 'crp')).toBe(true);
    expect(correlationForm.fromSpec!(cs, ctx)).toMatchObject({ pairing: 'control', controlId: 'crp' });
  });

  it('a stored spec without fdrAdjust reopens with the FDR correction the engine applied', () => {
    const ctx = ctxFor(mv);
    const back = correlationForm.fromSpec!({ kind: 'correlation', method: 'pearson', alpha: 0.05 }, ctx);
    expect(back.correction).toBe('bh_fdr');
    expect(back.columnIds).toEqual(['il6', 'tnf', 'il10', 'crp']);
    expect(correlationForm.fromSpec!({ kind: 'correlation', method: 'pearson', fdrAdjust: false }, ctx).correction).toBe('none');
    expect(correlationForm.validate?.(draft(correlationForm, ctxFor(ct2x2)), ctxFor(ct2x2))).toMatch(/XY, Column or Multiple Variables/);
  });

  it('renders both tabs with every option enabled', () => {
    const ctx = ctxFor(mv);
    const html = renderAll(correlationForm, draft(correlationForm, ctx), ctx);
    expect(html).toContain('Pearson r (values from Gaussian populations)');
    expect(html).toContain('Exclude the entire row if any value is missing');
    expect(html).toContain('One-tailed');
    expect(html).toContain('Correct for multiple comparisons by controlling the False Discovery Rate');
    expect(html).toContain('Create a heat map of the correlation matrix');
    expect(html).toContain('Not numeric, so not correlated: Subject, Cohort');
    expect(html).not.toContain('Not available in Panelwise yet');
  });
});

// ---------------------------------------------------------------------------------------------
// PCA
// ---------------------------------------------------------------------------------------------

describe('Parameters: Principal Component Analysis', () => {
  it('standardized, parallel analysis with a stored seed, every continuous variable by default', () => {
    const ctx = ctxFor(mv);
    const d = draft(pcaForm, ctx);
    expect(d).toEqual({
      kind: 'pca',
      columnIds: ['il6', 'tnf', 'il10', 'crp'],
      standardize: true,
      selection: { method: 'parallel', simulations: 1000, percentile: 95 },
      graphs: { scree: true, scores: true },
    });
    expect(pcaForm.validate?.(d, ctx)).toBeNull();
    const text = pcaForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/4 variables \(IL-6, TNF, IL-10, CRP\), using the 7 rows with no missing value/);
    expect(text).toMatch(/parallel analysis: 1000 simulated normal data sets[\s\S]*95th percentile/);
    const spec = finalize(pcaForm, d, ctx) as PcaAnalysisSpec;
    expect(spec).toMatchObject({ kind: 'pca', standardize: true, selection: { method: 'parallel', simulations: 1000, percentile: 95 }, graphs: { scree: true, scores: true } });
    expect(Number.isInteger(spec.selection?.seed)).toBe(true);
    expect(spec).not.toHaveProperty('columnIds');
    const res = run(spec, mv) as PcaAnalysisResult;
    expect(res.nSamples).toBe(7);
    expect(res.eigenvalues).toHaveLength(4);
    expect(res.selection?.simulatedThresholds).toHaveLength(4);
    expect(res.selectedComponents).toBeGreaterThanOrEqual(1);
    expect(res.scores[0]).toHaveLength(res.selectedComponents!);
    // The same seed gives the same thresholds.
    const again = run(spec, mv) as PcaAnalysisResult;
    expect(again.selection?.simulatedThresholds).toEqual(res.selection?.simulatedThresholds);
  });

  it('centered data, first k PCs, a subset of variables and coloring by a categorical variable', () => {
    const ctx = ctxFor(mv);
    const d = { ...draft(pcaForm, ctx), standardize: false, selection: { method: 'first_k', k: 2 }, columnIds: ['il6', 'tnf', 'crp'], groupColumnId: 'grp', graphs: {} };
    expect(pcaForm.summary(d, ctx).join('\n')).toMatch(/Centered data[\s\S]*first 2 principal components[\s\S]*groups of Cohort/);
    const spec = finalize(pcaForm, d, ctx) as PcaAnalysisSpec;
    expect(spec).toEqual({ kind: 'pca', standardize: false, columnIds: ['il6', 'tnf', 'crp'], selection: { method: 'first_k', k: 2 }, groupColumnId: 'grp' });
    const res = run(spec, mv) as PcaAnalysisResult;
    expect(res.standardize).toBe(false);
    expect(res.eigenvalues).toHaveLength(3);
    expect(res.selectedComponents).toBe(2);
    expect(res.nSamples).toBe(8);
    expect(res.sampleGroups).toEqual(['H', 'H', 'H', 'H', 'I', 'I', 'I', 'I']);
    expect(res.sampleLabels[0]).toBe('s1');

    expect(pcaForm.fromSpec!(spec, ctx)).toMatchObject({ columnIds: ['il6', 'tnf', 'crp'], selection: { method: 'first_k', k: 2 }, groupColumnId: 'grp' });
    expect(finalize(pcaForm, pcaForm.fromSpec!(spec, ctx), ctx)).toEqual(spec);
  });

  it('PCR, every optional table and the graphing variables; results render with SVG graphs', () => {
    const ctx = ctxFor(mv);
    const d = {
      ...draft(pcaForm, ctx),
      selection: { method: 'all' },
      pcrResponseId: 'crp',
      tables: { data: true, eigenvectors: true, contributionVariables: true, correlationVariablesPcs: true, contributionCases: true, variableMatrix: true },
      colorColumnId: 'il10',
      sizeColumnId: 'tnf',
      lineColumnId: 'grp',
      graphs: { scree: true, variance: true, scores: true, loadings: true, biplot: true },
    };
    expect(pcaForm.validate?.(d, ctx)).toBeNull();
    const text = pcaForm.summary(d, ctx).join('\n');
    expect(text).toMatch(/3 variables \(IL-6, TNF, IL-10\)/);
    expect(text).toMatch(/Principal component regression of CRP/);
    const spec = finalize(pcaForm, d, ctx) as PcaAnalysisSpec;
    expect(spec).toMatchObject({ columnIds: ['il6', 'tnf', 'il10'], pcrResponseId: 'crp', colorColumnId: 'il10', sizeColumnId: 'tnf', lineColumnId: 'grp' });
    const res = run(spec, mv) as PcaAnalysisResult;
    expect(res.variableIds).toEqual(['il6', 'tnf', 'il10']);
    expect(res.pcr?.responseName).toBe('CRP');
    expect(res.pcr?.nRows).toBe(7);
    expect(res.pcr?.nSkipped).toBe(0);
    expect(res.pcr?.coefficients).toHaveLength(4);
    expect(res.tables?.variableMatrix?.kind).toBe('correlation');
    expect(res.graphVariables?.line?.values).toHaveLength(7);

    const html = renderToStaticMarkup(createElement(PcaResults, { result: res, spec, tableName: 'Cytokines' }));
    for (const s of ['PC summary', 'Loadings', 'PC scores', 'Standardized data', 'Eigenvectors', 'Contribution of variables', 'Correlation of variables and PCs', 'Contribution of cases', 'Correlation matrix', 'Principal component regression', 'Parameter estimates (original variables)', 'Scree plot', 'Proportion of variance', 'Biplot']) {
      expect(html).toContain(s);
    }
    expect((html.match(/<svg/g) ?? []).length).toBeGreaterThanOrEqual(5);
  });

  it('respects the data sets chosen in Analyze Data and validates', () => {
    const ctx = ctxFor(mv, ['il6', 'crp', 'grp']);
    const d = draft(pcaForm, ctx);
    expect(d.columnIds).toEqual(['il6', 'crp']);
    expect((finalize(pcaForm, d, ctx) as PcaAnalysisSpec).columnIds).toEqual(['il6', 'crp']);
    expect(pcaForm.validate?.({ ...d, columnIds: ['il6'] }, ctx)).toMatch(/at least two continuous variables/);
    expect(pcaForm.validate?.({ ...d, selection: { method: 'first_k', k: 1.5 } }, ctx)).toMatch(/whole number/);
    expect(pcaForm.validate?.(d, ctxFor(survival))).toMatch(/Multiple Variables table/);
    // A stored spec from before the dialog (no columnIds, maxComponents) reopens as "first k".
    const back = pcaForm.fromSpec!({ kind: 'pca', maxComponents: 4 }, ctxFor(mv));
    expect(back).toMatchObject({ columnIds: ['il6', 'tnf', 'il10', 'crp'], standardize: true, selection: { method: 'first_k', k: 4 } });
    expect(back).not.toHaveProperty('maxComponents');
  });

  it('renders the Data, Options and Output tabs with every option enabled', () => {
    const ctx = ctxFor(mv);
    const html = renderAll(pcaForm, draft(pcaForm, ctx), ctx);
    expect(html).toContain('Variables for analysis');
    expect(html).toContain('Parallel analysis');
    expect(html).toContain('Kaiser rule');
    expect(html).toContain('Perform Principal Component Regression (PCR)');
    expect(html).toContain('Contribution matrix of cases');
    expect(html).toContain('Symbol fill color');
    expect(html).toContain('Subject (the table&#x27;s ID variable)');
    expect(html).not.toContain('Not available in Panelwise yet');
  });
});
