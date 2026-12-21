import { describe, expect, it } from 'vitest';
import { createElement, type FC } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  evaluateAnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type DataTable,
  type NestedModelResult,
  type OneWayAnovaResult,
  type RemlMixedResult,
  type TwoSampleTestResult,
} from '@sigcurve/stat-core';
import { dataSetsOf } from '../src/components/modals/analysis/dataSets';
import type { ParamsContext, ParamsFormDef, ParamsFormProps, ParamsTab } from '../src/components/modals/analysis/types';
import { oneWayAnovaForm, type OneWayDraft } from '../src/components/modals/analysis/params/oneWayAnova';
import { tTestsForm, type TTestDraft } from '../src/components/modals/analysis/params/tTests';
import { nestedForm } from '../src/components/modals/analysis/params/nested';

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

const column = (cols: Array<[string, string, Array<number | null>]>, extra: Record<string, unknown> = {}): DataTable =>
  ({
    id: 't',
    name: 'Data 1',
    kind: 'column',
    exclusions: [],
    columns: cols.map(([id, name, values]) => ({ id, name, values })),
    ...extra,
  }) as DataTable;

const threeCols = column([
  ['c1', 'Control', [10, 12, 11, 13, 12, 11]],
  ['c2', 'Drug A', [14, 15, 13, 16, 15, 17]],
  ['c3', 'Drug B', [20, 22, 19, 25, 30, 18]],
]);

const withGap = column([
  ['c1', 'Before', [10, 12, 11, 13, 12]],
  ['c2', 'During', [14, 15, null, 16, 15]],
  ['c3', 'After', [11, 13, 12, 14, 13]],
]);

const twoCols = column([
  ['a', 'Control', [5, 6, 7, 6, 5.5, 6.5]],
  ['b', 'Treated', [8, 9, 7.5, 9.5, 8.5, 9]],
]);

const nested = (nGroups: number): DataTable =>
  ({
    id: 'n',
    name: 'Nested 1',
    kind: 'nested',
    exclusions: [],
    groups: Array.from({ length: nGroups }, (_, g) => ({
      id: `g${g + 1}`,
      name: ['Control', 'Treated', 'Other'][g],
      replicates: Array.from({ length: 3 }, (__, r) => ({
        id: `g${g + 1}r${r + 1}`,
        name: `Subject ${r + 1}`,
        values: [10 + g * 3 + r, 11 + g * 3 + r * 0.5, 10.5 + g * 3 - r * 0.3],
      })),
    })),
  }) as unknown as DataTable;

function ctxOf(table: DataTable, chosenIds?: string[]): ParamsContext {
  const dataSets = dataSetsOf(table);
  const keep = chosenIds ? new Set(chosenIds) : null;
  return { table, dataSets, chosen: keep ? dataSets.filter((d) => keep.has(d.id)) : dataSets };
}

/** What the Analyze Data dialog does: defaults merged with the catalog preset. */
function draftOf<S extends AnalysisSpec>(form: ParamsFormDef<S>, ctx: ParamsContext, preset: Record<string, unknown> = {}): S {
  return { ...form.defaults(ctx), ...preset } as S;
}

function run<R extends AnalysisResult>(spec: AnalysisSpec, table: DataTable): R {
  return evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: table.id, spec, enabled: true }, table) as R;
}

function tabsOf<S extends AnalysisSpec>(form: ParamsFormDef<S>, spec: S, ctx: ParamsContext): ParamsTab[] {
  return typeof form.tabs === 'function' ? form.tabs(spec, ctx) : form.tabs;
}

/** Every tab renders without throwing (static markup, no DOM). */
function renderAllTabs<S extends AnalysisSpec>(form: ParamsFormDef<S>, spec: S, ctx: ParamsContext): string {
  const Body = form.Body as unknown as FC<ParamsFormProps<S>>;
  return tabsOf(form, spec, ctx)
    .map((t) => renderToStaticMarkup(createElement(Body, { tab: t.id, spec, set: () => undefined, ctx })))
    .join('\n');
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

// ---------------------------------------------------------------------------------------------
// One-way ANOVA
// ---------------------------------------------------------------------------------------------

describe('One-way ANOVA parameters', () => {
  const ctx = ctxOf(threeCols);

  it('defaults to ordinary one-way ANOVA with its tabs and evaluates', () => {
    const d = draftOf(oneWayAnovaForm, ctx);
    expect(d.method).toBe('ordinary');
    expect(tabsOf(oneWayAnovaForm, d, ctx).map((t) => t.label)).toEqual([
      'Design',
      'Repeated measures',
      'Comparisons',
      'Options',
      'Model checks',
    ]);
    expect(oneWayAnovaForm.validate!(d, ctx)).toBeNull();
    expect(oneWayAnovaForm.summary(d, ctx)[0]).toMatch(/^Ordinary one-way ANOVA/);
    expect(oneWayAnovaForm.name(d, ctx)).toBe('One-way ANOVA of Data 1');
    const spec = oneWayAnovaForm.finalize!(d, ctx);
    expect(spec).toEqual({ kind: 'one_way_anova', method: 'ordinary', alpha: 0.05 });
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.kind).toBe('one_way_anova');
    expect(res.omnibus.pValue).toBeLessThan(0.05);
    expect(renderAllTabs(oneWayAnovaForm, d, ctx)).toContain('Test for linear trend');
  });

  it('starts matched when the table says rows are matched', () => {
    const matched = column([['c1', 'A', [1, 2, 3]], ['c2', 'B', [2, 3, 5]]], { matchedRows: true });
    expect(draftOf(oneWayAnovaForm, ctxOf(matched)).method).toBe('rm_one_way');
  });

  it('writes the chosen columns into columnIds and evaluates only those', () => {
    const sub = ctxOf(threeCols, ['c1', 'c3']);
    const spec = oneWayAnovaForm.finalize!(draftOf(oneWayAnovaForm, sub), sub);
    expect(spec).toMatchObject({ columnIds: ['c1', 'c3'] });
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.groupSummaries.map((g) => g.groupId)).toEqual(['c1', 'c3']);
  });

  it('ordinary ANOVA: Tukey, residual diagnostics and the summary say what runs', () => {
    const d: OneWayDraft = {
      ...draftOf(oneWayAnovaForm, ctx),
      postHoc: { method: 'tukey', alpha: 0.05, family: 'all_pairs' },
      residuals: { normalityTests: true, qqPlot: true },
    };
    const lines = oneWayAnovaForm.summary(d, ctx);
    expect(lines).toContain(
      'Compare the mean of each column with the mean of every other column: Tukey test (family-wise α = 0.05)',
    );
    expect(lines.some((l) => /Normality tests of the residuals/.test(l))).toBe(true);
    const spec = oneWayAnovaForm.finalize!(d, ctx);
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.postHoc?.method).toBe('tukey');
    expect(res.postHoc?.comparisons).toHaveLength(3);
    expect(res.residualDiagnostics?.normality?.length).toBeGreaterThan(0);
  });

  it('unequal SDs: Welch and Brown-Forsythe reported together, with a valid follow-up test and residuals', () => {
    const base: OneWayDraft = {
      ...draftOf(oneWayAnovaForm, ctx),
      equalSDs: false,
      method: 'welch',
      postHoc: { method: 'dunnett_t3', alpha: 0.05, family: 'all_pairs' },
      residuals: { qqPlot: true },
      equalSdTests: true,
    };
    const spec = oneWayAnovaForm.finalize!(base, ctx);
    expect(spec).toMatchObject({ residuals: { qqPlot: true }, equalSdTests: true });
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.method).toBe('welch');
    expect(res.omnibus.statisticName).toBe('W');
    expect(res.postHoc?.method).toBe('dunnett_t3');
    expect(res.unequalVarianceTests?.brownForsythe.df1).toBe(2);
    expect(res.equalSdTests?.bartlett.df).toBe(2);
    expect(res.residualDiagnostics?.residuals).toHaveLength(18);
    expect(oneWayAnovaForm.summary(base, ctx)[0]).toBe("Welch's ANOVA test (W) and Brown-Forsythe ANOVA test (F*); neither assumes equal SDs");
    expect(oneWayAnovaForm.summary(base, ctx)).toContain("Brown-Forsythe and Bartlett's tests of equal SDs");
    expect(oneWayAnovaForm.summary(base, ctx)).toContain('Residuals: value − column mean');
    expect(renderAllTabs(oneWayAnovaForm, base, ctx)).not.toContain('ap-1w-unequal-test');
    expect(oneWayAnovaForm.name(base, ctx)).toBe("Welch's ANOVA of Data 1");

    // A Tukey choice carried over from ordinary ANOVA is coerced to a Welch-valid test.
    const coerced = oneWayAnovaForm.finalize!({ ...base, method: 'brown_forsythe', postHoc: { method: 'tukey', family: 'all_pairs' } }, ctx);
    expect(coerced).toMatchObject({ method: 'brown_forsythe', postHoc: { method: 'dunnett_t3' } });
    expect(run<OneWayAnovaResult>(coerced, threeCols).method).toBe('brown_forsythe');
  });

  it('Kruskal-Wallis with Dunn vs. a control (control defaults to the first column)', () => {
    const d: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), method: 'kruskal_wallis', postHoc: { method: 'tukey', family: 'vs_control' } };
    const spec = oneWayAnovaForm.finalize!(d, ctx);
    expect(spec).toMatchObject({ method: 'kruskal_wallis', postHoc: { method: 'dunn', family: 'vs_control', controlGroupId: 'c1' } });
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.omnibus.statisticName).toBe('H');
    expect(res.postHoc?.comparisons).toHaveLength(2);
    expect(oneWayAnovaForm.summary(d, ctx).join('\n')).toMatch(/mean rank of each column with the control column \(Control\): Dunn's test/);
    expect(oneWayAnovaForm.name(d, ctx)).toBe('Kruskal-Wallis of Data 1');
  });

  it('repeated measures ANOVA (GLM) with Geisser-Greenhouse, and Friedman', () => {
    const d: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), method: 'rm_one_way', rmMethod: 'glm' };
    const spec = oneWayAnovaForm.finalize!(d, ctx);
    expect(spec).toEqual({ kind: 'one_way_anova', method: 'rm_one_way', alpha: 0.05, sphericityCorrection: 'geisser_greenhouse' });
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.sphericity?.appliedCorrection).toBe('geisser_greenhouse');

    const none = oneWayAnovaForm.finalize!({ ...d, sphericityCorrection: 'none' }, ctx);
    expect(run<OneWayAnovaResult>(none, threeCols).sphericity?.appliedCorrection).toBe('none');

    const fr = oneWayAnovaForm.finalize!({ ...d, method: 'friedman', postHoc: { method: 'dunn', family: 'all_pairs' } }, ctx);
    const fres = run<OneWayAnovaResult>(fr, threeCols);
    expect(fres.method).toBe('friedman');
    expect(fres.postHoc?.comparisons).toHaveLength(3);
  });

  it('test for linear trend replaces multiple comparisons (ordinary and repeated measures)', () => {
    const d: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), linearTrend: true, postHoc: { method: 'tukey', family: 'all_pairs' } };
    const html = renderAllTabs(oneWayAnovaForm, d, ctx);
    expect(html).toMatch(/<input(?=[^>]*data-testid="ap-mc-trend")(?=[^>]*checked="")[^>]*>/);
    expect(html).not.toMatch(/<input(?=[^>]*data-testid="ap-mc-trend")(?=[^>]*disabled="")[^>]*>/);
    const spec = oneWayAnovaForm.finalize!(d, ctx);
    expect(spec).toEqual({ kind: 'one_way_anova', method: 'ordinary', alpha: 0.05, linearTrend: true });
    expect(oneWayAnovaForm.summary(d, ctx)).toContain(
      'Test for linear trend between column mean and column order (1, 2, 3, …) and test for nonlinear variation',
    );
    const res = run<OneWayAnovaResult>(spec, threeCols);
    expect(res.postHoc).toBeUndefined();
    expect(res.linearTrend?.linear.dfDen).toBe(15);
    expect(res.linearTrend?.nonlinear?.df).toBe(1);

    const rm = oneWayAnovaForm.finalize!({ ...d, method: 'rm_one_way', rmMethod: 'glm' }, ctx);
    expect(run<OneWayAnovaResult>(rm, threeCols).linearTrend?.repeatedMeasures).toBe(true);

    // Welch ANOVA and two columns: shown, but disabled with the reason, and not sent to the engine.
    const welch: OneWayDraft = { ...d, method: 'welch', equalSDs: false };
    expect(renderAllTabs(oneWayAnovaForm, welch, ctx)).toMatch(/<input(?=[^>]*data-testid="ap-mc-trend")(?=[^>]*disabled="")[^>]*>/);
    expect(oneWayAnovaForm.finalize!(welch, ctx)).not.toHaveProperty('linearTrend');
    const two = ctxOf(threeCols, ['c1', 'c2']);
    expect(oneWayAnovaForm.finalize!({ ...draftOf(oneWayAnovaForm, two), linearTrend: true }, two)).not.toHaveProperty('linearTrend');
  });

  it('residuals for every design, with the definition in the summary', () => {
    const res = { qqPlot: true, normalityTests: true };
    const kw = oneWayAnovaForm.finalize!({ ...draftOf(oneWayAnovaForm, ctx), method: 'kruskal_wallis', residuals: res }, ctx);
    expect(run<OneWayAnovaResult>(kw, threeCols).residualDiagnostics?.residuals).toHaveLength(18);
    const rm: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), method: 'rm_one_way', rmMethod: 'glm', residuals: res };
    expect(oneWayAnovaForm.summary(rm, ctx)).toContain('Residuals: value − (column mean + row mean − grand mean), complete rows only');
    expect(run<OneWayAnovaResult>(oneWayAnovaForm.finalize!(rm, ctx), threeCols).residualDiagnostics?.residuals).toHaveLength(18);
    const c = ctxOf(withGap);
    const mixed = oneWayAnovaForm.finalize!({ ...draftOf(oneWayAnovaForm, c), method: 'rm_one_way', rmMethod: 'mixed', residuals: res }, c);
    expect(mixed).toMatchObject({ kind: 'reml_mixed', residuals: res });
    expect(run<RemlMixedResult>(mixed, withGap).residualDiagnostics?.residuals).toHaveLength(14);
    expect(renderAllTabs(oneWayAnovaForm, { ...draftOf(oneWayAnovaForm, ctx), method: 'friedman' }, ctx)).not.toContain('not available');
  });

  it('mixed-effects model: chosen explicitly, or by "It depends" when a value is missing', () => {
    const c = ctxOf(withGap);
    const auto: OneWayDraft = { ...draftOf(oneWayAnovaForm, c), method: 'rm_one_way', rmMethod: 'auto' };
    const spec = oneWayAnovaForm.finalize!(auto, c);
    expect(spec).toEqual({ kind: 'reml_mixed', design: 'one_way_rm', dfMethod: 'geisser_greenhouse', alpha: 0.05 });
    expect(oneWayAnovaForm.summary(auto, c)[0]).toMatch(/Mixed-effects model \(REML\).*some values are missing/);
    expect(oneWayAnovaForm.name(auto, c)).toBe('Mixed-effects analysis of Data 1');
    const res = run<RemlMixedResult>(spec, withGap);
    expect(res.kind).toBe('reml_mixed');
    expect(res.design).toBe('one_way_rm');

    // GLM explicitly: rows with a gap are omitted, and the summary says so.
    const glm = { ...auto, rmMethod: 'glm' as const };
    expect(oneWayAnovaForm.finalize!(glm, c)).toMatchObject({ kind: 'one_way_anova', method: 'rm_one_way' });
    expect(oneWayAnovaForm.summary(glm, c)).toContain('1 row(s) with a missing value are omitted');

    // A subset of columns: the mixed model analyzes only those.
    const sub = ctxOf(withGap, ['c1', 'c2']);
    expect(oneWayAnovaForm.validate!({ ...auto }, sub)).toBeNull();
    const subSpec = oneWayAnovaForm.finalize!({ ...auto }, sub);
    expect(subSpec).toMatchObject({ kind: 'reml_mixed', columnIds: ['c1', 'c2'] });
    expect(run<RemlMixedResult>(subSpec, withGap).marginalMeans.map((m) => m.id)).toEqual(['c1', 'c2']);
    expect(oneWayAnovaForm.validate!({ ...auto, rmMethod: 'glm' }, ctxOf(threeCols, ['c1', 'c2']))).toBeNull();
  });

  it('round-trips stored specs through fromSpec', () => {
    const drafts: OneWayDraft[] = [
      draftOf(oneWayAnovaForm, ctx),
      { ...draftOf(oneWayAnovaForm, ctx), method: 'welch', equalSDs: false },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'brown_forsythe', equalSDs: false, unequalTest: 'brown_forsythe' },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'rm_one_way', sphericityCorrection: 'none', postHoc: { method: 'holm_sidak', family: 'selected_pairs', selectedPairs: [['c1', 'c3']], alpha: 0.05 } },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'rm_one_way', rmMethod: 'mixed', postHoc: { method: 'dunnett', family: 'vs_control', controlGroupId: 'c2', alpha: 0.01 } },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'kruskal_wallis', postHoc: { method: 'dunn', family: 'all_pairs', alpha: 0.05 } },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'friedman', report: { narrative: true, pValueStyle: 'apa' } },
      { ...draftOf(oneWayAnovaForm, ctx), postHoc: { method: 'bky_fdr', family: 'all_pairs', fdrQ: 0.1 } },
      { ...draftOf(oneWayAnovaForm, ctx), linearTrend: true, equalSdTests: true, residuals: { residualPlot: true } },
      { ...draftOf(oneWayAnovaForm, ctx), method: 'rm_one_way', rmMethod: 'mixed', residuals: { qqPlot: true } },
    ];
    for (const d of drafts) {
      const spec = oneWayAnovaForm.finalize!(d, ctx);
      const back = oneWayAnovaForm.fromSpec!(spec, ctx);
      expect(oneWayAnovaForm.finalize!(back, ctx)).toEqual(spec);
      expect(back.method).toBe(d.method);
      // Every stored spec evaluates.
      expect(run(spec, threeCols).kind).toBe(spec.kind);
      // Every tab renders for every design.
      expect(() => renderAllTabs(oneWayAnovaForm, back, ctx)).not.toThrow();
    }
    expect(oneWayAnovaForm.fromSpec!({ kind: 'reml_mixed', design: 'one_way_rm', dfMethod: 'satterthwaite' }, ctx)).toMatchObject({
      method: 'rm_one_way',
      rmMethod: 'mixed',
      sphericityCorrection: 'none',
    });
  });

  it('FDR: the desired Q reaches the engine for every FDR method', () => {
    for (const method of ['bky_fdr', 'bh_fdr', 'by_fdr'] as const) {
      const d: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), postHoc: { method, family: 'all_pairs', alpha: 0.05, fdrQ: 0.1 } };
      expect(oneWayAnovaForm.summary(d, ctx).at(-1)).toMatch(/false discovery rate at Q = 10%/);
      const res = run<OneWayAnovaResult>(oneWayAnovaForm.finalize!(d, ctx), threeCols);
      expect(res.postHoc?.method).toBe(method);
      expect(res.postHoc?.alpha).toBe(0.1);
    }
  });

  it('validates the data and the comparisons', () => {
    expect(oneWayAnovaForm.validate!(draftOf(oneWayAnovaForm, ctxOf(threeCols, ['c1'])), ctxOf(threeCols, ['c1']))).toMatch(/at least two/);
    const pairs: OneWayDraft = { ...draftOf(oneWayAnovaForm, ctx), postHoc: { method: 'sidak', family: 'selected_pairs', selectedPairs: [] } };
    expect(oneWayAnovaForm.validate!(pairs, ctx)).toMatch(/Tick at least one pair/);
    const ok = { ...pairs, postHoc: { ...pairs.postHoc!, selectedPairs: [['c2', 'c3']] as Array<[string, string]> } };
    expect(oneWayAnovaForm.validate!(ok, ctx)).toBeNull();
    const res = run<OneWayAnovaResult>(oneWayAnovaForm.finalize!(ok, ctx), threeCols);
    expect(res.postHoc?.comparisons).toHaveLength(1);
    expect(oneWayAnovaForm.validate!(draftOf(oneWayAnovaForm, ctx), ctxOf(nested(2)))).toMatch(/Column data table/);
  });
});

// ---------------------------------------------------------------------------------------------
// t tests
// ---------------------------------------------------------------------------------------------

describe('t test parameters', () => {
  const ctx = ctxOf(twoCols);
  const A = [5, 6, 7, 6, 5.5, 6.5];
  const B = [8, 9, 7.5, 9.5, 8.5, 9];

  it('defaults: unpaired t test of the two chosen data sets, B − A', () => {
    const d = draftOf(tTestsForm, ctx);
    expect(d).toMatchObject({ method: 'student_t', dataSetA: 'a', dataSetB: 'b', diff: 'b_minus_a', tail: 'two_sided' });
    expect(tabsOf(tTestsForm, d, ctx).map((t) => t.label)).toEqual(['Design', 'Model checks', 'Options']);
    expect(tTestsForm.validate!(d, ctx)).toBeNull();
    expect(tTestsForm.name(d, ctx)).toBe('Unpaired t test of Data 1');
    const spec = tTestsForm.finalize!(d, ctx);
    expect(spec).toEqual({ kind: 'two_sample_test', method: 'student_t', alpha: 0.05, tail: 'two_sided', groupAId: 'b', groupBId: 'a' });
    const res = run<TwoSampleTestResult>(spec, twoCols);
    expect(res.difference).toBeCloseTo(mean(B) - mean(A), 10);
    expect(tTestsForm.summary(d, ctx)).toContain('Differences reported as Treated − Control, with the 95% confidence interval');
    const html = renderAllTabs(tTestsForm, d, ctx);
    expect(html).toContain('Unpaired t test with Welch&#x27;s correction');
    expect(html).toContain('F test to compare variances');
    const mwHtml = renderAllTabs(tTestsForm, { ...d, method: 'mann_whitney' }, ctx);
    expect(mwHtml).toContain('Kolmogorov-Smirnov test');
    expect(mwHtml).not.toMatch(/disabled=""[^>]*\/?>\s*<span>Kolmogorov-Smirnov test/);
    expect(html).not.toContain('not available');
  });

  it('Kolmogorov-Smirnov: two-tailed only, D and an exact P value', () => {
    const d: TTestDraft = { ...draftOf(tTestsForm, ctx), method: 'kolmogorov_smirnov', tail: 'greater', residuals: { qqPlot: true } };
    const spec = tTestsForm.finalize!(d, ctx);
    expect(spec).toEqual({ kind: 'two_sample_test', method: 'kolmogorov_smirnov', alpha: 0.05, tail: 'two_sided', groupAId: 'b', groupBId: 'a' });
    const res = run<TwoSampleTestResult>(spec, twoCols);
    expect(res.statisticName).toBe('D');
    expect(res.statistic).toBe(1);
    expect(res.pValue).toBeCloseTo(0.0021645021645021645, 12); // scipy ks_2samp(method="exact")
    expect(tTestsForm.name(d, ctx)).toBe('Kolmogorov-Smirnov test of Data 1');
    expect(tTestsForm.summary(d, ctx)).toContain('Two-tailed P value; significant when P < 0.05');
    const html = renderAllTabs(tTestsForm, d, ctx);
    expect(html).toMatch(/<input(?=[^>]*data-testid="ap-t-one-tailed")(?=[^>]*disabled="")[^>]*>/);
    expect(html).toContain('fits no model, so it has no residuals');
  });

  it('options: graphs, descriptive statistics, AICc, residuals and output reach the engine', () => {
    const d: TTestDraft = {
      ...draftOf(tTestsForm, ctx),
      descriptives: true,
      compareAicc: true,
      graphs: { estimationPlot: true, ranks: true },
      residuals: { residualPlot: true, normalityTests: true },
      report: { significantDigits: 3, pValueStyle: 'apa' },
    };
    const spec = tTestsForm.finalize!(d, ctx);
    // Graphs that do not apply to the unpaired t test (ranks) are dropped.
    expect(spec).toMatchObject({
      descriptives: true,
      compareAicc: true,
      graphs: { estimationPlot: true },
      residuals: { residualPlot: true, normalityTests: true },
      report: { significantDigits: 3, pValueStyle: 'apa' },
    });
    expect((spec as { graphs?: object }).graphs).not.toHaveProperty('ranks');
    const res = run<TwoSampleTestResult>(spec, twoCols);
    expect(res.descriptives).toHaveLength(2);
    expect(res.aicc?.probabilityAlt).toBeCloseTo(0.9995160822751431, 12);
    expect(res.graphData?.valuesA).toHaveLength(6);
    expect(res.residualDiagnostics?.residuals).toHaveLength(12);
    expect(res.fTestVariance?.df1).toBe(5);
    const lines = tTestsForm.summary(d, ctx);
    expect(lines).toContain('Residuals: value − mean of its data set');
    expect(lines).toContain('3 significant digits; P values in APA style');
    expect(tTestsForm.finalize!(tTestsForm.fromSpec!(spec, ctx), ctx)).toEqual(spec);

    // Welch: no AICc (the models share one SD); paired: pairing effectiveness and differences.
    expect(tTestsForm.finalize!({ ...d, method: 'welch_t' }, ctx)).not.toHaveProperty('compareAicc');
    const paired = tTestsForm.finalize!({ ...d, method: 'paired_t', graphs: { differences: true, correlation: true } }, ctx);
    const pres = run<TwoSampleTestResult>(paired, twoCols);
    expect(pres.pairingEffectiveness?.method).toBe('pearson');
    expect(pres.graphData?.differences).toHaveLength(6);
  });

  it('report differences as A − B flips the engine order for unpaired tests', () => {
    const d: TTestDraft = { ...draftOf(tTestsForm, ctx), diff: 'a_minus_b', method: 'welch_t' };
    const res = run<TwoSampleTestResult>(tTestsForm.finalize!(d, ctx), twoCols);
    expect(res.method).toBe('welch_t');
    expect(res.difference).toBeCloseTo(mean(A) - mean(B), 10);
  });

  it('paired tests: B − A is the engine default order; ratio reports B / A', () => {
    const d: TTestDraft = { ...draftOf(tTestsForm, ctx), method: 'paired_t' };
    const spec = tTestsForm.finalize!(d, ctx);
    expect(spec).toMatchObject({ groupAId: 'a', groupBId: 'b' });
    const res = run<TwoSampleTestResult>(spec, twoCols);
    expect(res.difference).toBeCloseTo(mean(B.map((b, i) => b - A[i]!)), 10);

    const flipped = run<TwoSampleTestResult>(tTestsForm.finalize!({ ...d, diff: 'a_minus_b' }, ctx), twoCols);
    expect(flipped.difference).toBeCloseTo(mean(A.map((a, i) => a - B[i]!)), 10);

    const ratio = run<TwoSampleTestResult>(tTestsForm.finalize!({ ...d, method: 'ratio_paired_t' }, ctx), twoCols);
    expect(ratio.effectSize.geometricMeanRatio).toBeGreaterThan(1);
    expect(tTestsForm.summary({ ...d, method: 'ratio_paired_t' }, ctx)[1]).toMatch(/Ratios reported as Treated \/ Control/);
  });

  it('nonparametric tests carry their options to the engine', () => {
    const mw: TTestDraft = { ...draftOf(tTestsForm, ctx), method: 'mann_whitney', continuityCorrection: false };
    const mwSpec = tTestsForm.finalize!(mw, ctx);
    expect(mwSpec).toMatchObject({ method: 'mann_whitney', continuityCorrection: false });
    expect(mwSpec).not.toHaveProperty('zeroHandling');
    expect(run<TwoSampleTestResult>(mwSpec, twoCols).statisticName).toBe('U');

    const wil: TTestDraft = { ...draftOf(tTestsForm, ctx), method: 'wilcoxon_signed_rank', zeroHandling: 'pratt' };
    const wilSpec = tTestsForm.finalize!(wil, ctx);
    expect(wilSpec).toMatchObject({ method: 'wilcoxon_signed_rank', zeroHandling: 'pratt', continuityCorrection: true });
    const wres = run<TwoSampleTestResult>(wilSpec, twoCols);
    expect(wres.difference).toBeGreaterThan(0); // Treated − Control
    expect(tTestsForm.summary(wil, ctx).join('\n')).toMatch(/Pratt/);
    expect(tTestsForm.name(wil, ctx)).toBe('Wilcoxon test of Data 1');
  });

  it('one-tailed P values follow the predicted direction of the reported difference', () => {
    const right: TTestDraft = { ...draftOf(tTestsForm, ctx), tail: 'greater' };
    const wrong: TTestDraft = { ...draftOf(tTestsForm, ctx), tail: 'less' };
    expect(run<TwoSampleTestResult>(tTestsForm.finalize!(right, ctx), twoCols).pValue).toBeLessThan(0.01);
    expect(run<TwoSampleTestResult>(tTestsForm.finalize!(wrong, ctx), twoCols).pValue).toBeGreaterThan(0.99);
    expect(tTestsForm.summary(right, ctx)).toContain('One-tailed P value, predicting Treated larger than Control; significant when P < 0.05');
  });

  it('needs exactly two data sets; editing keeps the stored pair', () => {
    const three = ctxOf(threeCols);
    const d = draftOf(tTestsForm, three);
    expect(d.dataSetA).toBeUndefined();
    expect(tTestsForm.validate!(d, three)).toMatch(/exactly two data sets; you chose 3/);

    // Editing a stored test: every data set is "chosen", but the stored pair is used.
    const stored: AnalysisSpec = { kind: 'two_sample_test', method: 'paired_t', groupAId: 'c1', groupBId: 'c3', alpha: 0.01, tail: 'less' };
    const back = tTestsForm.fromSpec!(stored, three);
    expect(back).toMatchObject({ dataSetA: 'c1', dataSetB: 'c3', diff: 'b_minus_a', tail: 'less', alpha: 0.01 });
    expect(tTestsForm.validate!(back, three)).toBeNull();
    expect(tTestsForm.finalize!(back, three)).toEqual(stored);
  });

  it('round-trips every test and direction through fromSpec', () => {
    const methods: TTestDraft['method'][] = ['student_t', 'welch_t', 'paired_t', 'ratio_paired_t', 'mann_whitney', 'wilcoxon_signed_rank', 'kolmogorov_smirnov'];
    for (const method of methods) {
      for (const diff of ['b_minus_a', 'a_minus_b'] as const) {
        const d: TTestDraft = { ...draftOf(tTestsForm, ctx), method, diff, tail: 'greater', alpha: 0.1 };
        const spec = tTestsForm.finalize!(d, ctx);
        const back = tTestsForm.fromSpec!(spec, ctx);
        expect(back).toMatchObject({ method, diff, dataSetA: 'a', dataSetB: 'b', tail: method === 'kolmogorov_smirnov' ? 'two_sided' : 'greater', alpha: 0.1 });
        expect(tTestsForm.finalize!(back, ctx)).toEqual(spec);
        expect(run(spec, twoCols).kind).toBe('two_sample_test');
        expect(() => renderAllTabs(tTestsForm, back, ctx)).not.toThrow();
      }
    }
  });

  it('checks that each test has enough data', () => {
    const sparse = column([['a', 'A', [1, null, 3]], ['b', 'B', [null, 2, 4]]]);
    const c = ctxOf(sparse);
    expect(tTestsForm.validate!({ ...draftOf(tTestsForm, c), method: 'paired_t' }, c)).toMatch(/at least two rows/);
    expect(tTestsForm.validate!(draftOf(tTestsForm, c), c)).toBeNull();
    const neg = column([['a', 'A', [1, -2, 3]], ['b', 'B', [2, 2, -4]]]);
    const n = ctxOf(neg);
    expect(tTestsForm.validate!({ ...draftOf(tTestsForm, n), method: 'ratio_paired_t' }, n)).toMatch(/positive/);
  });
});

// ---------------------------------------------------------------------------------------------
// Nested t test / nested one-way ANOVA
// ---------------------------------------------------------------------------------------------

describe('Nested parameters', () => {
  it('nested t test (preset) on two groups', () => {
    const table = nested(2);
    const ctx = ctxOf(table);
    const d = draftOf(nestedForm, ctx, { method: 'nested_t' });
    expect(d.method).toBe('nested_t');
    expect(tabsOf(nestedForm, d, ctx).map((t) => t.id)).toEqual(['design', 'options', 'residuals']);
    expect(nestedForm.validate!(d, ctx)).toBeNull();
    expect(nestedForm.name(d, ctx)).toBe('Nested t test of Nested 1');
    expect(nestedForm.summary(d, ctx)[1]).toBe('Difference between means reported as Treated − Control, with its 95% confidence interval');
    const spec = nestedForm.finalize!({ ...d, alpha: 0.01, postHoc: { method: 'tukey' } }, ctx);
    // Kenward-Roger df by default, as in Prism.
    expect(spec).toEqual({ kind: 'nested_model', method: 'nested_t', alpha: 0.01, dfMethod: 'kenward_roger' });
    expect(nestedForm.summary(d, ctx)[2]).toBe('t test with Kenward-Roger degrees of freedom; two-tailed P value, significant when P < 0.05');
    const res = run<NestedModelResult>(spec, table);
    expect(res.fixedEffect.statisticName).toBe('t');
    expect(res.fixedEffect.difference).toBeGreaterThan(0);
    expect(res.prism?.dfMethod).toBe('kenward_roger');
    expect(nestedForm.finalize!(nestedForm.fromSpec!(spec, ctx), ctx)).toEqual(spec);
    const html = renderAllTabs(nestedForm, d, ctx);
    expect(html).toContain('Kenward-Roger');
    expect(html).not.toContain('not available');

    // A stored analysis without a df choice ran with Satterthwaite df and keeps it.
    const old = { kind: 'nested_model', method: 'nested_t', alpha: 0.05 } as const;
    expect(nestedForm.fromSpec!(old, ctx)).toMatchObject({ dfMethod: 'satterthwaite' });
    expect(nestedForm.finalize!(nestedForm.fromSpec!(old, ctx), ctx)).toEqual(old);
  });

  it('nested options: A − B, zero variance, Legacy df, goodness of fit, graph and residuals', () => {
    const table = nested(2);
    const ctx = ctxOf(table);
    const d = {
      ...draftOf(nestedForm, ctx, { method: 'nested_t' }),
      swapDirection: true,
      zeroVariance: 'remove' as const,
      dfMethod: 'legacy' as const,
      report: { reportGoodnessOfFit: true },
      graphCi: true,
      residuals: { qqPlot: true },
    };
    const spec = nestedForm.finalize!(d, ctx);
    expect(spec).toEqual({
      kind: 'nested_model',
      method: 'nested_t',
      alpha: 0.05,
      dfMethod: 'legacy',
      zeroVariance: 'remove',
      swapDirection: true,
      report: { reportGoodnessOfFit: true },
      residuals: { qqPlot: true },
      graphCi: true,
    });
    const lines = nestedForm.summary(d, ctx);
    expect(lines[1]).toBe('Difference between means reported as Control − Treated, with its 95% confidence interval');
    expect(lines).toContain('Goodness of fit: REML log-likelihood, AIC and BIC');
    const res = run<NestedModelResult>(spec, table);
    expect(res.fixedEffect.difference).toBeLessThan(0);
    expect(res.prism?.goodnessOfFit?.parameters).toBeGreaterThan(0);
    expect(res.prism?.residualDiagnostics?.residuals).toHaveLength(18);
    expect(nestedForm.finalize!(nestedForm.fromSpec!(spec, ctx), ctx)).toEqual(spec);
  });

  it('nested one-way ANOVA (preset) with Dunnett vs. control', () => {
    const table = nested(3);
    const ctx = ctxOf(table);
    const d = { ...draftOf(nestedForm, ctx, { method: 'nested_one_way_anova' }), postHoc: { method: 'dunnett' as const, family: 'vs_control' as const, alpha: 0.05 } };
    expect(tabsOf(nestedForm, d, ctx).map((t) => t.id)).toEqual(['design', 'mc', 'options', 'residuals']);
    expect(nestedForm.validate!(d, ctx)).toBeNull();
    const spec = nestedForm.finalize!(d, ctx);
    expect(spec).toMatchObject({ method: 'nested_one_way_anova', postHoc: { method: 'dunnett', family: 'vs_control', controlGroupId: 'g1' } });
    const res = run<NestedModelResult>(spec, table);
    expect(res.fixedEffect.statisticName).toBe('F');
    expect(res.postHoc?.comparisons).toHaveLength(2);
    expect(nestedForm.summary(d, ctx).at(-1)).toMatch(/control column \(Control\): Dunnett test/);
    expect(nestedForm.finalize!(nestedForm.fromSpec!(spec, ctx), ctx)).toEqual(spec);
    expect(() => renderAllTabs(nestedForm, d, ctx)).not.toThrow();
  });

  it('defaults pick the test from the number of groups; validation guards counts and subsets', () => {
    expect(draftOf(nestedForm, ctxOf(nested(2))).method).toBe('nested_t');
    expect(draftOf(nestedForm, ctxOf(nested(3))).method).toBe('nested_one_way_anova');
    const three = ctxOf(nested(3));
    expect(nestedForm.validate!(draftOf(nestedForm, three, { method: 'nested_t' }), three)).toMatch(/exactly two groups/);
    // A subset of groups is analyzed on its own (two chosen groups default to the nested t test).
    const sub = ctxOf(nested(3), ['g1', 'g3']);
    const subDraft = draftOf(nestedForm, sub);
    expect(subDraft.method).toBe('nested_t');
    expect(nestedForm.validate!(subDraft, sub)).toBeNull();
    const subSpec = nestedForm.finalize!(subDraft, sub);
    expect(subSpec).toMatchObject({ columnIds: ['g1', 'g3'] });
    expect(run<NestedModelResult>(subSpec, nested(3)).groupSummaries.map((g) => g.groupId)).toEqual(['g1', 'g3']);
    expect(nestedForm.validate!(draftOf(nestedForm, ctxOf(twoCols)), ctxOf(twoCols))).toMatch(/Nested data table/);
  });
});
