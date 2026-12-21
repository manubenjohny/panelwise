/**
 * Prism dialog options made live: test for linear trend, Welch + Brown-Forsythe together, equal-SD
 * tests, residuals for every one-way design, RM comparisons without sphericity, the two-sample KS
 * test, t test extras, and the nested df / zero-variance / direction / fit options.
 *
 * Reference values: SciPy 1.18 (ks_2samp exact, levene(center='median'), bartlett, ttest_rel,
 * ttest_ind, pearsonr), numpy least squares for R's anova(lm(y ~ x + factor(g))), brute-force
 * permutation for KS with ties, and a dense literal re-implementation of pbkrtest::vcovAdj /
 * Lb_ddf / .KR_adjust (the Kenward-Roger code lmerTest calls) on a numerically fitted dense REML.
 */
import { describe, expect, it } from 'vitest';
import {
  AnalysisResultSchema,
  evaluateAnalysisNode,
  fitNestedModel,
  fitNestedModelPrism,
  kolmogorovSmirnovTest,
  ksTwoSample,
  linearTrendTest,
  linearTrendTestRm,
  rmPostHocWithoutSphericity,
  twoSampleAicc,
  type AnalysisSpec,
  type ColumnTable,
  type DataTable,
  type NestedGroupInput,
  type NestedTable,
} from '../src/index.js';

const run = (table: DataTable, spec: AnalysisSpec) =>
  evaluateAnalysisNode({ id: 'n', name: 'n', sourceId: table.id, spec, enabled: true } as never, table);

const col = (cols: Array<[string, Array<number | null>]>): ColumnTable => ({
  id: 't',
  name: 'T',
  kind: 'column',
  columns: cols.map(([name, values], i) => ({ id: `c${i + 1}`, name, values })),
  exclusions: [],
});

const nestedGroups = (data: number[][][]): NestedGroupInput[] =>
  data.map((subs, g) => ({
    id: `g${g + 1}`,
    name: `G${g + 1}`,
    replicates: subs.map((values, r) => ({ id: `g${g + 1}r${r + 1}`, name: `S${r + 1}`, values })),
  }));

const nestedTable = (data: number[][][]): NestedTable => ({
  id: 'nt',
  name: 'Nested',
  kind: 'nested',
  groups: nestedGroups(data).map((g) => ({ ...g, replicates: g.replicates.map((r) => ({ ...r, values: [...r.values] as number[] })) })),
  exclusions: [],
});

const G_TREND = [
  [4.1, 5.0, 4.6, 5.3],
  [5.2, 5.9, 6.1],
  [6.8, 6.0, 7.2, 6.5, 7.0],
  [7.1, 8.3, 7.7],
];
const RM = [
  [10, 12, 15, 15],
  [8, 11, 11, 14],
  [12, 13, 17, 16],
  [9, 9, 12, 15],
  [11, 14, 14, 18],
];

describe('one-way ANOVA: test for linear trend', () => {
  it('ordinary: matches anova(lm(y ~ x + factor(g))) and the unweighted slope of the means', () => {
    const t = linearTrendTest(G_TREND);
    expect(t.linear.ss).toBeCloseTo(17.059852130325815, 9);
    expect(t.linear.f).toBeCloseTo(65.69137926496518, 8);
    expect(t.linear.pValue).toBeCloseTo(5.7691290711215235e-6, 12);
    expect(t.linear.dfDen).toBe(11);
    expect(t.rSquared).toBeCloseTo(0.8565329426793654, 10);
    expect(t.alertingRSquared).toBeCloseTo(0.9999522564764458, 10);
    expect(t.slope).toBeCloseTo(0.9816666666666666, 10);
    expect(t.nonlinear!.f).toBeCloseTo(0.0015682438301097346, 10);
    expect(t.nonlinear!.pValue).toBeCloseTo(0.998433208409715, 9);
  });

  it('repeated measures: tested against the RM residual', () => {
    const t = linearTrendTestRm(RM);
    expect(t.linear.ss).toBeCloseTo(88.36, 9);
    expect(t.linear.f).toBeCloseTo(75.2, 8);
    expect(t.linear.pValue).toBeCloseTo(1.6316042233407058e-6, 12);
    expect(t.linear.dfDen).toBe(12);
    expect(t.rSquared).toBeCloseTo(0.6085399449035814, 10);
    expect(t.alertingRSquared).toBeCloseTo(0.9995475113122176, 10);
    expect(t.nonlinear!.f).toBeCloseTo(0.017021276595729204, 9);
    expect(t.slope).toBeCloseTo(1.88, 10);
  });

  it('is attached by the evaluator only when requested', () => {
    const table = col(G_TREND.map((v, i) => [`G${i + 1}`, v]));
    const on = run(table, { kind: 'one_way_anova', method: 'ordinary', linearTrend: true });
    const off = run(table, { kind: 'one_way_anova', method: 'ordinary' });
    expect(on.kind === 'one_way_anova' && on.linearTrend?.linear.f).toBeCloseTo(65.69137926496518, 8);
    expect(off.kind === 'one_way_anova' && off.linearTrend).toBeUndefined();
    // The zod result schema keeps the new field.
    const parsed = AnalysisResultSchema.parse(JSON.parse(JSON.stringify(on)));
    expect(parsed.kind === 'one_way_anova' && parsed.linearTrend?.slope).toBeCloseTo(0.9816666666666666, 10);
  });
});

describe('one-way ANOVA: SD tests, unequal-SD tests, residuals', () => {
  const table = col(G_TREND.map((v, i) => [`G${i + 1}`, v]));

  it('Brown-Forsythe and Bartlett equal-SD tests match scipy', () => {
    const r = run(table, { kind: 'one_way_anova', method: 'ordinary', equalSdTests: true });
    if (r.kind !== 'one_way_anova') throw new Error('kind');
    expect(r.equalSdTests!.brownForsythe.statistic).toBeCloseTo(0.08527131782945799, 10);
    expect(r.equalSdTests!.brownForsythe.pValue).toBeCloseTo(0.966661046760056, 9);
    expect(r.equalSdTests!.bartlett.statistic).toBeCloseTo(0.1675680249996044, 10);
    expect(r.equalSdTests!.bartlett.pValue).toBeCloseTo(0.9826468567040104, 9);
  });

  it('Welch ANOVA reports the Brown-Forsythe ANOVA too (and vice versa)', () => {
    const w = run(table, { kind: 'one_way_anova', method: 'welch' });
    const b = run(table, { kind: 'one_way_anova', method: 'brown_forsythe' });
    if (w.kind !== 'one_way_anova' || b.kind !== 'one_way_anova') throw new Error('kind');
    expect(w.unequalVarianceTests!.welch.statistic).toBeCloseTo(w.omnibus.statistic, 12);
    expect(w.unequalVarianceTests!.brownForsythe.statistic).toBeCloseTo(b.omnibus.statistic, 12);
    expect(b.unequalVarianceTests!.welch.pValue).toBeCloseTo(w.omnibus.pValue, 12);
  });

  it('residuals follow Prism: group median (Kruskal-Wallis), RM and Friedman predicted values', () => {
    const kw = run(table, { kind: 'one_way_anova', method: 'kruskal_wallis', residuals: { qqPlot: true } });
    if (kw.kind !== 'one_way_anova') throw new Error('kind');
    expect(kw.residualDiagnostics!.residuals.slice(0, 4)).toEqual([4.1 - 4.8, 5.0 - 4.8, 4.6 - 4.8, 5.3 - 4.8].map((v) => expect.closeTo(v, 12)));

    const rmTable = col([0, 1, 2, 3].map((j) => [`T${j}`, RM.map((r) => r[j]!)]));
    const rm = run(rmTable, { kind: 'one_way_anova', method: 'rm_one_way', residuals: { qqPlot: true } });
    if (rm.kind !== 'one_way_anova') throw new Error('kind');
    // Row 1, column 1: 10 - (colMean 10 + rowMean 13 - grand mean 12.8) = -0.2
    expect(rm.residualDiagnostics!.residuals[0]).toBeCloseTo(-0.2, 12);
    const fr = run(rmTable, { kind: 'one_way_anova', method: 'friedman', residuals: { qqPlot: true } });
    if (fr.kind !== 'one_way_anova') throw new Error('kind');
    // 10 - (col median 10 + row median 13.5 - grand median 12.5) = -1
    expect(fr.residualDiagnostics!.residuals[0]).toBeCloseTo(-1, 12);
  });
});

describe('RM one-way comparisons without sphericity (Prism FAQ 1609)', () => {
  const ids = ['a', 'b', 'c', 'd'];
  it('uncorrected comparisons equal paired t tests on the two columns (df n - 1)', () => {
    const r = rmPostHocWithoutSphericity(RM, ids, ids, { method: 'fisher_lsd', family: 'all_pairs' });
    const find = (x: string, y: string) => r.comparisons.find((c) => c.groupAId === x && c.groupBId === y)!;
    expect(find('a', 'b').statistic).toBeCloseTo(-3.0869745325651587, 10);
    expect(find('a', 'b').adjustedPValue).toBeCloseTo(0.03668198940044108, 10);
    expect(find('a', 'c').adjustedPValue).toBeCloseTo(0.0014886324638936402, 11);
    expect(find('b', 'd').adjustedPValue).toBeCloseTo(0.0028622148659136902, 11);
    expect(find('a', 'b').df).toBe(4);
  });

  it('Geisser-Greenhouse RM ANOVA uses it; sphericity assumed keeps the pooled error', () => {
    const rmTable = col(ids.map((id, j) => [id, RM.map((r) => r[j]!)]));
    const gg = run(rmTable, {
      kind: 'one_way_anova',
      method: 'rm_one_way',
      sphericityCorrection: 'geisser_greenhouse',
      postHoc: { method: 'fisher_lsd', family: 'all_pairs' },
    });
    const none = run(rmTable, {
      kind: 'one_way_anova',
      method: 'rm_one_way',
      sphericityCorrection: 'none',
      postHoc: { method: 'fisher_lsd', family: 'all_pairs' },
    });
    if (gg.kind !== 'one_way_anova' || none.kind !== 'one_way_anova') throw new Error('kind');
    expect(gg.postHoc!.comparisons[0]!.df).toBe(4);
    expect(gg.postHoc!.comparisons[0]!.adjustedPValue).toBeCloseTo(0.03668198940044108, 10);
    expect(none.postHoc!.comparisons[0]!.df).toBe(12);
  });
});

describe('Kolmogorov-Smirnov two-sample test (Prism method)', () => {
  it('exact P without ties equals scipy ks_2samp(method="exact")', () => {
    const r = ksTwoSample([1.2, 3.4, 2.2, 5.1, 4.4], [2.9, 6.0, 5.5, 7.1, 3.9, 6.6]);
    expect(r.d).toBeCloseTo(0.6666666666666667, 12);
    expect(r.pValue).toBeCloseTo(0.10822510822510821, 12);
    expect(r.exact).toBe(true);
    const r2 = ksTwoSample([5, 6, 7, 6, 5.5, 6.5], [8, 9, 7.5, 9.5, 8.5, 9]);
    expect(r2.d).toBe(1);
    expect(r2.pValue).toBeCloseTo(0.0021645021645021645, 12);
  });

  it('exact P with ties equals brute-force enumeration of all splits', () => {
    const r = ksTwoSample([1.1, 2.3, 2.3, 3.0, 4.2, 5.0, 5.0], [2.3, 3.0, 3.9, 5.0, 6.1, 6.1, 7.2, 8.0]);
    expect(r.d).toBeCloseTo(0.5, 12);
    expect(r.pValue).toBeCloseTo(0.18135198135198136, 12);
  });

  it('large samples use the Press et al. approximation', () => {
    const a = [0.61, 0.29, 0.06, 0.59, -1.73, -0.74, 0.51, -0.56, 0.39, 1.64, 0.05, -0.06, 0.64, -0.82, 0.37, 1.77, 1.09, -1.28, 2.36, 1.31, 1.05, -0.32, -0.4, 1.06, -2.47];
    const b = [2.2, 1.66, 1.38, 0.2, 0.36, 0, 0.96, 1.56, 0.44, 1.5, -0.3, 0.66, 2.31, 3.29, -0.27, -0.37, 0.38, 0.7, 0.52, -0.71];
    const r = ksTwoSample(a, b);
    expect(r.exact).toBe(false);
    expect(r.d).toBeCloseTo(0.23, 12);
    expect(r.pValue).toBeCloseTo(0.5411245537216745, 10);
  });

  it('runs as a two_sample_test method (two-sided, no CI)', () => {
    const table = col([
      ['A', [1.2, 3.4, 2.2, 5.1, 4.4]],
      ['B', [2.9, 6.0, 5.5, 7.1, 3.9, 6.6]],
    ]);
    const r = run(table, { kind: 'two_sample_test', method: 'kolmogorov_smirnov', tail: 'greater' });
    if (r.kind !== 'two_sample_test') throw new Error('kind');
    expect(r.statisticName).toBe('D');
    expect(r.tail).toBe('two_sided');
    expect(r.pValue).toBeCloseTo(0.10822510822510821, 12);
    expect(r.methodSignature?.algorithmId).toBe('kolmogorov_smirnov_two_sample');
    expect(kolmogorovSmirnovTest([1], [2]).pValue).toBe(1);
  });
});

describe('t test extras', () => {
  const a = [5, 6, 7, 6, 5.5, 6.5];
  const b = [8, 9, 7.5, 9.5, 8.5, 9];

  it('AICc: one shared mean vs two means', () => {
    const r = twoSampleAicc(a, b);
    expect(r.aiccNull).toBeCloseTo(14.250462327619745, 10);
    expect(r.aiccAlt).toBeCloseTo(-1.0157609140037351, 10);
    expect(r.difference).toBeCloseTo(15.26622324162348, 10);
    expect(r.probabilityAlt).toBeCloseTo(0.9995160822751431, 12);
    expect(r.preferred).toBe('alternative');
  });

  it('descriptives, residuals (value - group mean) and graph data from the evaluator', () => {
    const table = col([
      ['A', a],
      ['B', b],
    ]);
    const r = run(table, {
      kind: 'two_sample_test',
      method: 'student_t',
      descriptives: true,
      compareAicc: true,
      residuals: { qqPlot: true, normalityTests: true },
      graphs: { estimationPlot: true },
    });
    if (r.kind !== 'two_sample_test') throw new Error('kind');
    expect(r.descriptives!.map((d) => d.mean)).toEqual([6, 8.583333333333334].map((v) => expect.closeTo(v, 12)));
    expect(r.residualDiagnostics!.residuals[0]).toBeCloseTo(-1, 12);
    expect(r.residualDiagnostics!.normality).toHaveLength(3);
    expect(r.graphData!.valuesB).toEqual(b);
    expect(r.aicc!.preferred).toBe('alternative');
    const parsed = AnalysisResultSchema.parse(JSON.parse(JSON.stringify(r)));
    expect(parsed.kind === 'two_sample_test' && parsed.aicc?.aiccAlt).toBeCloseTo(-1.0157609140037351, 10);
  });

  it('paired t: pairing effectiveness (Pearson r, one-tailed P) and differences', () => {
    const pa = [4.2, 5.1, 6.3, 5.8, 7.0, 6.1];
    const pb = [5.0, 5.9, 7.4, 6.1, 8.2, 7.0];
    const table = col([
      ['Before', pa],
      ['After', pb],
    ]);
    const r = run(table, { kind: 'two_sample_test', method: 'paired_t', graphs: { differences: true } });
    if (r.kind !== 'two_sample_test') throw new Error('kind');
    expect(r.pairingEffectiveness!.r).toBeCloseTo(0.9694760487204868, 12);
    expect(r.pairingEffectiveness!.pValue).toBeCloseTo(0.0006916738214012538, 12);
    expect(r.graphData!.differences![0]).toBeCloseTo(0.8, 12);
  });
});

const G3 = [
  [
    [10.1, 11.3, 9.8],
    [12.0, 12.5],
    [9.0, 9.7, 10.2, 8.8],
  ],
  [
    [13.2, 14.1, 12.8],
    [11.9, 12.4, 13.0, 12.2],
    [15.0, 14.2],
  ],
  [
    [9.5, 10.0],
    [11.1, 10.4, 10.9],
    [8.7, 9.9, 9.1],
    [10.8, 11.5],
  ],
];

describe('nested t test / nested one-way ANOVA options', () => {
  it('Kenward-Roger F matches pbkrtest .KR_adjust on unbalanced data', () => {
    const r = fitNestedModelPrism(nestedGroups(G3), 'nested_one_way_anova', { dfMethod: 'kenward_roger' });
    expect(r.betweenBioVariance).toBeCloseTo(1.1525566308741957, 5);
    expect(r.fixedEffect.statistic).toBeCloseTo(7.586527473697783, 4);
    expect(r.fixedEffect.dfDen).toBeCloseTo(6.971515315741545, 4);
    expect(r.fixedEffect.pValue).toBeCloseTo(0.017797481646966085, 5);
    expect(r.groupSummaries[0]!.se).toBeCloseTo(Math.sqrt(0.423375780987693), 5);
  });

  it('Kenward-Roger nested t matches pbkrtest vcovAdj + Lb_ddf', () => {
    const r = fitNestedModelPrism(nestedGroups(G3.slice(0, 2)), 'nested_t', { dfMethod: 'kenward_roger' });
    expect(r.fixedEffect.difference).toBeCloseTo(2.761898335416941, 5);
    expect(r.fixedEffect.se).toBeCloseTo(1.041601602453132, 5);
    expect(r.fixedEffect.statistic).toBeCloseTo(2.651588024550121, 4);
    expect(r.fixedEffect.dfDen).toBeCloseTo(3.9943925940145126, 4);
    expect(r.fixedEffect.pValue).toBeCloseTo(0.05696998194456468, 4);
  });

  it('Legacy df = subcolumns - groups', () => {
    const r = fitNestedModelPrism(nestedGroups(G3), 'nested_one_way_anova', { dfMethod: 'legacy' });
    expect(r.fixedEffect.dfDen).toBe(7);
    expect(r.fixedEffect.statistic).toBeCloseTo(7.5903806745089, 4);
    expect(r.fixedEffect.pValue).toBeCloseTo(0.017657351730087163, 5);
    const t = fitNestedModelPrism(nestedGroups(G3.slice(0, 2)), 'nested_t', { dfMethod: 'legacy' });
    expect(t.fixedEffect.dfDen).toBe(4);
    expect(t.fixedEffect.statistic).toBeCloseTo(2.652574582659623, 4);
  });

  it('Satterthwaite + keep term reproduces the existing engine exactly', () => {
    const groups = nestedGroups(G3);
    const old = fitNestedModel(groups, 'nested_one_way_anova');
    const now = fitNestedModelPrism(groups, 'nested_one_way_anova', { dfMethod: 'satterthwaite', zeroVariance: 'restrict' });
    expect(now.fixedEffect).toEqual(old.fixedEffect);
    expect(now.betweenBioVariance).toBe(old.betweenBioVariance);
  });

  it('closed-form Satterthwaite equals the existing engine at an interior fit (via negative option)', () => {
    const groups = nestedGroups(G3);
    const old = fitNestedModel(groups, 'nested_one_way_anova');
    // Variance > 0, so "allow negative" changes nothing but runs the closed-form path.
    const now = fitNestedModelPrism(groups, 'nested_one_way_anova', { dfMethod: 'satterthwaite', zeroVariance: 'negative' });
    expect(now.fixedEffect.statistic).toBeCloseTo(old.fixedEffect.statistic, 8);
    expect(now.fixedEffect.dfDen).toBeCloseTo(old.fixedEffect.dfDen, 6);
  });

  const BAL_NEG = [
    [
      [5, 9, 7],
      [6, 8, 7.5],
      [9, 5, 6.5],
    ],
    [
      [8, 11, 6],
      [7, 10, 9],
      [11, 7, 8.5],
    ],
  ];

  it('negative variance (NOBOUND): balanced data give the ANOVA estimator and F = MS_group / MS_subcolumns', () => {
    const r = fitNestedModelPrism(nestedGroups(BAL_NEG), 'nested_t', { dfMethod: 'kenward_roger', zeroVariance: 'negative' });
    expect(r.prism.negativeVariance).toBe(true);
    expect(r.betweenBioVariance).toBeCloseTo(-1.171296296296296, 6);
    expect(r.withinTechVariance).toBeCloseTo(3.6527777777777772, 6);
    expect(r.fixedEffect.statistic ** 2).toBeCloseTo(84.1, 6);
    expect(r.fixedEffect.dfDen).toBeCloseTo(4, 6);
    expect(r.fixedEffect.pValue).toBeCloseTo(0.0007850430018328997, 8);
  });

  it('negative variance with no interior REML maximum falls back to zero and says so', () => {
    const r = fitNestedModelPrism(
      nestedGroups([
        [
          [5, 9, 7],
          [6, 8],
          [9, 5, 6.5, 7.1],
        ],
        [
          [8, 11, 6],
          [7, 10, 9, 8.2],
          [11, 7],
        ],
      ]),
      'nested_t',
      { zeroVariance: 'negative', dfMethod: 'legacy' },
    );
    expect(r.prism.negativeVariance).toBe(false);
    expect(r.prism.notes.join(' ')).toMatch(/does not exist/);
    expect(r.betweenBioVariance).toBe(0);
  });

  it('remove the term: ordinary t test on all values with Legacy df (N - groups)', () => {
    const r = fitNestedModelPrism(nestedGroups(BAL_NEG), 'nested_t', { dfMethod: 'kenward_roger', zeroVariance: 'remove' });
    expect(r.prism.randomTermRemoved).toBe(true);
    expect(r.fixedEffect.statistic).toBeCloseTo(2.051892499263952, 9);
    expect(r.fixedEffect.dfDen).toBe(16);
    expect(r.fixedEffect.pValue).toBeCloseTo(0.05691845201270335, 9);
  });

  it('keep the term at zero: Kenward-Roger gives the containment df (pbkrtest at the boundary)', () => {
    const r = fitNestedModelPrism(nestedGroups(BAL_NEG), 'nested_t', { dfMethod: 'kenward_roger', zeroVariance: 'restrict' });
    expect(r.betweenBioVariance).toBe(0);
    expect(r.fixedEffect.statistic).toBeCloseTo(2.0518925104078782, 6);
    expect(r.fixedEffect.dfDen).toBeCloseTo(4, 6);
  });

  it('balanced positive variance: KR equals the t test on subcolumn means', () => {
    const r = fitNestedModelPrism(
      nestedGroups([
        [
          [5, 6, 5.5],
          [9, 8.5, 9.4],
          [7, 7.2, 6.6],
        ],
        [
          [10, 11, 10.4],
          [8, 8.8, 8.1],
          [12, 11.5, 12.6],
        ],
      ]),
      'nested_t',
      { dfMethod: 'kenward_roger' },
    );
    expect(r.fixedEffect.statistic).toBeCloseTo(2.120720405669435, 5);
    expect(r.fixedEffect.dfDen).toBeCloseTo(4, 5);
  });

  it('A - B direction, goodness of fit, residuals, and data-set subsets through the evaluator', () => {
    const table = nestedTable(G3);
    const base = run(table, { kind: 'nested_model', method: 'nested_t', columnIds: ['g1', 'g2'] });
    const r = run(table, {
      kind: 'nested_model',
      method: 'nested_t',
      columnIds: ['g1', 'g2'],
      dfMethod: 'satterthwaite',
      swapDirection: true,
      report: { reportGoodnessOfFit: true },
      residuals: { qqPlot: true },
    });
    if (r.kind !== 'nested_model' || base.kind !== 'nested_model') throw new Error('kind');
    expect(base.groupSummaries).toHaveLength(2);
    expect(r.fixedEffect.difference).toBeCloseTo(-base.fixedEffect.difference!, 12);
    expect(r.fixedEffect.ciLower).toBeCloseTo(-base.fixedEffect.ciUpper!, 12);
    expect(r.prism!.differenceLabel).toBe('G1 - G2');
    // REML criterion of the dense fit: -2 log L_R = 44.12954175649237
    expect(r.prism!.goodnessOfFit!.remlCriterion).toBeCloseTo(44.12954175649237, 5);
    expect(r.prism!.residualDiagnostics!.n).toBe(18);
    const parsed = AnalysisResultSchema.parse(JSON.parse(JSON.stringify(r)));
    expect(parsed.kind === 'nested_model' && parsed.prism?.differenceLabel).toBe('G1 - G2');
  });
});

describe('mixed-effects one-way: subsets and residuals', () => {
  it('analyzes only the chosen columns and returns conditional residuals', () => {
    const table = col([
      ['A', [10, 8, 12, 9, 11]],
      ['B', [12, 11, 13, null, 14]],
      ['C', [15, 11, 17, 12, 14]],
      ['D', [15, 14, 16, 15, 18]],
    ]);
    const all = run(table, { kind: 'reml_mixed', design: 'one_way_rm' });
    const sub = run(table, { kind: 'reml_mixed', design: 'one_way_rm', columnIds: ['c1', 'c3'], residuals: { qqPlot: true } });
    if (all.kind !== 'reml_mixed' || sub.kind !== 'reml_mixed') throw new Error('kind');
    expect(all.marginalMeans).toHaveLength(4);
    expect(sub.marginalMeans.map((m) => m.id)).toEqual(['c1', 'c3']);
    expect(sub.residualDiagnostics!.n).toBe(10);
    // Complete pairs only in two columns: the fixed-effect test equals the paired t test.
    expect(sub.fixedEffects[0]!.f).toBeCloseTo(3.8 ** 2 / (1.2 / 5), 6);
  });
});
