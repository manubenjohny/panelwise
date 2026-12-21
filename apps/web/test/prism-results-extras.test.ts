import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  evaluateAnalysisNode,
  type AnalysisResult,
  type AnalysisSpec,
  type DataTable,
  type NestedModelResult,
  type NestedModelSpec,
  type OneWayAnovaResult,
  type OneWayAnovaSpec,
  type RemlMixedResult,
  type RemlMixedSpec,
  type TwoSampleTestResult,
  type TwoSampleTestSpec,
} from '@sigcurve/stat-core';
import { TwoSampleResults } from '../src/components/results/TwoSampleResults';
import { OneWayAnovaExtras } from '../src/components/results/OneWayExtras';
import { NestedModelExtras, RemlMixedResiduals } from '../src/components/results/NestedResults';

/* The results-sheet sections for the newly live dialog options render the engine's numbers. */

const column = (cols: Array<[string, string, Array<number | null>]>): DataTable =>
  ({ id: 't', name: 'Data 1', kind: 'column', exclusions: [], columns: cols.map(([id, name, values]) => ({ id, name, values })) }) as DataTable;

const twoCols = column([
  ['a', 'Control', [5, 6, 7, 6, 5.5, 6.5]],
  ['b', 'Treated', [8, 9, 7.5, 9.5, 8.5, 9]],
]);

const fourCols = column([
  ['c1', 'G1', [4.1, 5.0, 4.6, 5.3]],
  ['c2', 'G2', [5.2, 5.9, 6.1]],
  ['c3', 'G3', [6.8, 6.0, 7.2, 6.5, 7.0]],
  ['c4', 'G4', [7.1, 8.3, 7.7]],
]);

function run<R extends AnalysisResult>(spec: AnalysisSpec, table: DataTable): R {
  return evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: table.id, spec, enabled: true }, table) as R;
}

describe('t test results sheet', () => {
  const graphs = { estimationPlot: true, differences: true, ranks: true, correlation: true };
  const residuals = { residualPlot: true, homoscedasticityPlot: true, qqPlot: true, normalityTests: true };
  const methods: TwoSampleTestSpec['method'][] = ['student_t', 'welch_t', 'paired_t', 'ratio_paired_t', 'mann_whitney', 'wilcoxon_signed_rank', 'kolmogorov_smirnov'];

  it('renders every test with its extras', () => {
    for (const method of methods) {
      const spec: TwoSampleTestSpec = {
        kind: 'two_sample_test',
        method,
        groupAId: 'a',
        groupBId: 'b',
        descriptives: true,
        compareAicc: method === 'student_t',
        graphs,
        residuals: method === 'kolmogorov_smirnov' ? undefined : residuals,
      };
      const result = run<TwoSampleTestResult>(spec, twoCols);
      const html = renderToStaticMarkup(createElement(TwoSampleResults, { result, spec, tableName: 'Data 1' }));
      expect(html).toContain('Descriptive statistics');
      if (method === 'kolmogorov_smirnov') {
        expect(html).toContain('Kolmogorov-Smirnov D');
        expect(html).not.toContain('Size of the difference');
        expect(html).not.toContain('<svg');
      } else {
        expect(html).toContain('Size of the difference');
        expect(html).toContain('Residual plot');
        expect(html).toContain('<svg');
      }
    }
  });

  it('unpaired t test: F test of variances, AICc, and the output style', () => {
    const spec: TwoSampleTestSpec = { kind: 'two_sample_test', method: 'student_t', groupAId: 'b', groupBId: 'a', compareAicc: true, report: { pValueStyle: 'apa', significantDigits: 3 } };
    const result = run<TwoSampleTestResult>(spec, twoCols);
    const html = renderToStaticMarkup(createElement(TwoSampleResults, { result, spec, tableName: 'Data 1' }));
    expect(html).toContain('F test to compare variances');
    expect(html).toContain('Compare models using AICc');
    expect(html).toContain('Treated vs. Control');
    // APA style: P without a leading zero.
    expect(html).toContain('&lt;.001');
  });
});

describe('one-way extras', () => {
  it('linear trend, equal-SD tests and the second unequal-SD ANOVA', () => {
    const spec: OneWayAnovaSpec = { kind: 'one_way_anova', method: 'ordinary', linearTrend: true, equalSdTests: true };
    const result = run<OneWayAnovaResult>(spec, fourCols);
    const html = renderToStaticMarkup(createElement(OneWayAnovaExtras, { result, spec }));
    expect(html).toContain('Test for linear trend');
    expect(html).toContain('0.9817'); // slope
    expect(html).toContain('Nonlinear variation');
    expect(html).toContain('Bartlett');
    const welchSpec: OneWayAnovaSpec = { kind: 'one_way_anova', method: 'welch' };
    const welch = run<OneWayAnovaResult>(welchSpec, fourCols);
    expect(renderToStaticMarkup(createElement(OneWayAnovaExtras, { result: welch, spec: welchSpec }))).toContain('Brown-Forsythe ANOVA test');
  });
});

describe('nested and mixed-model extras', () => {
  const nestedTable = {
    id: 'n',
    name: 'Nested 1',
    kind: 'nested',
    exclusions: [],
    groups: [
      { id: 'g1', name: 'A', replicates: [[10.1, 11.3, 9.8], [12.0, 12.5], [9.0, 9.7, 10.2, 8.8]].map((values, r) => ({ id: `g1r${r}`, name: `S${r}`, values })) },
      { id: 'g2', name: 'B', replicates: [[13.2, 14.1, 12.8], [11.9, 12.4, 13.0, 12.2], [15.0, 14.2]].map((values, r) => ({ id: `g2r${r}`, name: `S${r}`, values })) },
    ],
  } as unknown as DataTable;

  it('nested t test with Kenward-Roger df, goodness of fit, graph and residuals', () => {
    const spec: NestedModelSpec = {
      kind: 'nested_model',
      method: 'nested_t',
      dfMethod: 'kenward_roger',
      report: { reportGoodnessOfFit: true },
      graphCi: true,
      residuals: { qqPlot: true },
    };
    const result = run<NestedModelResult>(spec, nestedTable);
    const html = renderToStaticMarkup(createElement(NestedModelExtras, { result, spec }));
    expect(html).toContain('Kenward-Roger');
    expect(html).toContain('3.994'); // KR df (pbkrtest: 3.99439)
    expect(html).toContain('Goodness of fit');
    expect(html).toContain('<svg');
    expect(html).toContain('QQ plot');
  });

  it('mixed-effects one-way residuals', () => {
    const table = column([
      ['c1', 'A', [10, 8, 12, 9, 11]],
      ['c2', 'B', [12, 11, 13, null, 14]],
      ['c3', 'C', [15, 11, 17, 12, 14]],
    ]);
    const spec: RemlMixedSpec = { kind: 'reml_mixed', design: 'one_way_rm', residuals: { residualPlot: true } };
    const result = run<RemlMixedResult>(spec, table);
    expect(renderToStaticMarkup(createElement(RemlMixedResiduals, { result, spec }))).toContain('Residual plot');
  });
});
