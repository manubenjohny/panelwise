import { describe, expect, it } from 'vitest';
import {
  clopperPearsonInterval,
  correctFamily,
  cramersV,
  differenceCI,
  koopmanRrCI,
  mulberry32,
  nntFromDifference,
  parallelAnalysisThresholds,
  prism5SurvivalChi2,
  runContingencyAnalysisExtended,
  runCorrelationAnalysis,
  runPcaAnalysisExtended,
  runSurvivalAnalysisExtended,
  selectComponents,
  wilsonBrownInterval,
  wilsonInterval,
} from '../src/index.js';

/* Reference values: Newcombe (1998) Table II; PropCIs::riskscoreci(36, 40, 16, 80) for Koopman;
 * scipy 1.18 (beta.ppf, chi2.ppf, fisher_exact, chi2_contingency, contingency.association) and
 * numpy for the rest. The scripts that produced them are summarized next to each test. */

describe('CI of a proportion', () => {
  it('Wilson/Brown hybrid uses the Poisson limit near 0 and 1 (Brown et al. 2001; Prism rules)', () => {
    // python: 0.5*chi2.ppf(0.05, 2k)/n near the ends, Wilson elsewhere
    const cases: Array<[number, number, number, number]> = [
      [1, 20, 0.0025646647193775267, 0.23613119344674205],
      [2, 40, 0.00888403776746655, 0.16503877369140962],
      [3, 60, 0.01362819078606589, 0.1370051647634852],
      [19, 20, 0.763868806553258, 0.9974353352806224],
      [57, 60, 0.8629948352365147, 0.9863718092139341],
      [10, 20, 0.2992980081982123, 0.7007019918017877],
      [0, 15, 0, 0.20388330103584862],
      [15, 15, 0.7961166989641515, 1],
    ];
    for (const [k, n, lo, hi] of cases) {
      const [l, u] = wilsonBrownInterval(k, n, 0.05);
      expect(l).toBeCloseTo(lo, 9);
      expect(u).toBeCloseTo(hi, 9);
    }
  });

  it('Clopper-Pearson matches beta quantiles', () => {
    const [l, u] = clopperPearsonInterval(1, 20);
    expect(l).toBeCloseTo(0.0012650894979498038, 9);
    expect(u).toBeCloseTo(0.24873276277202777, 9);
    const [l2, u2] = clopperPearsonInterval(10, 20);
    expect(l2).toBeCloseTo(0.27195784956079183, 9);
    expect(u2).toBeCloseTo(0.7280421504392081, 9);
  });

  it('Wilson (no correction)', () => {
    const [l, u] = wilsonInterval(1, 20);
    expect(l).toBeCloseTo(0.008881448800795402, 10);
    expect(u).toBeCloseTo(0.23613119344674205, 10);
  });
});

describe('Relative risk and difference between proportions', () => {
  it('Koopman score CI equals PropCIs::riskscoreci (36/40 vs 16/80: 2.940 to 7.152)', () => {
    const r = koopmanRrCI(36, 4, 16, 64);
    expect(r.estimate).toBeCloseTo(4.5, 12);
    expect(r.ciLower).toBeCloseTo(2.93956919215493, 7);
    expect(r.ciUpper).toBeCloseTo(7.15222343724526, 7);
  });

  it('Koopman agrees with a numerical constrained-MLE score inversion on other tables', () => {
    const cases: Array<[number, number, number, number, number, number]> = [
      [15, 5, 6, 19, 1.5827526312567088, 6.738096658087587],
      [7, 23, 2, 26, 0.8574424165007296, 13.180792293625196],
      [45, 55, 30, 70, 1.0429334390124603, 2.1811508783083946],
    ];
    for (const [a, b, c, d, lo, hi] of cases) {
      const r = koopmanRrCI(a, b, c, d);
      expect(r.ciLower).toBeCloseTo(lo, 6);
      expect(r.ciUpper).toBeCloseTo(hi, 6);
    }
  });

  it('Koopman handles zero cells without adding 0.5', () => {
    const r = koopmanRrCI(0, 10, 5, 5);
    expect(r.estimate).toBe(0);
    expect(r.ciLower).toBe(0);
    expect(r.ciUpper).toBeGreaterThan(0);
    const s = koopmanRrCI(5, 5, 0, 10);
    expect(s.ciUpper).toBe(Infinity);
    expect(s.ciLower).toBeGreaterThan(1);
  });

  it('Newcombe methods 10 and 11 reproduce Newcombe (1998) Table II', () => {
    // [a, n1, c, n2, method10 lo, hi, method11 lo, hi]
    const table: Array<[number, number, number, number, number, number, number, number]> = [
      [56, 70, 48, 80, 0.0524, 0.3339, 0.0428, 0.3422],
      [9, 10, 3, 10, 0.1705, 0.809, 0.1013, 0.8387],
      // (c) from an independent Python implementation of the same formulas
      [6, 7, 2, 7, 0.0582, 0.8062, -0.029, 0.8423],
      [5, 56, 0, 29, -0.0381, 0.1926, -0.0667, 0.2037],
    ];
    for (const [a, n1, c, n2, l10, u10, l11, u11] of table) {
      const m10 = differenceCI(a, n1 - a, c, n2 - c, 'newcombe_wilson');
      const m11 = differenceCI(a, n1 - a, c, n2 - c, 'newcombe_wilson_cc');
      expect(m10.ciLower).toBeCloseTo(l10, 4);
      expect(m10.ciUpper).toBeCloseTo(u10, 4);
      expect(m11.ciLower).toBeCloseTo(l11, 4);
      expect(m11.ciUpper).toBeCloseTo(u11, 4);
    }
  });

  it('asymptotic difference CI uses the pooled-proportion SE (Prism 6 and earlier)', () => {
    const r = differenceCI(56, 14, 48, 32, 'asymptotic');
    const p = 104 / 150;
    const se = Math.sqrt(p * (1 - p) * (1 / 70 + 1 / 80));
    expect(r.estimate).toBeCloseTo(0.2, 12);
    expect(r.ciLower).toBeCloseTo(0.2 - 1.959963984540054 * se, 10);
  });

  it('NNT is the reciprocal of the difference and its limits', () => {
    const d = differenceCI(56, 14, 48, 32, 'newcombe_wilson');
    const nnt = nntFromDifference(d);
    expect(nnt.estimate).toBeCloseTo(5, 10);
    expect(nnt.ciLower).toBeCloseTo(1 / d.ciUpper, 12);
    expect(nnt.ciUpper).toBeCloseTo(1 / d.ciLower, 12);
  });
});

describe('Contingency runner', () => {
  const t2 = [
    [12, 5],
    [7, 15],
  ];
  it("phi and Cramér's V match scipy's association()", () => {
    expect(cramersV(t2)).toBeCloseTo(0.3846275626468413, 12);
    expect(
      cramersV([
        [12, 5, 9],
        [7, 15, 4],
        [3, 8, 14],
      ]),
    ).toBeCloseTo(0.3295135787478243, 12);
  });

  it('one-sided Fisher P is the tail in the direction of the data; chi-square halves P', () => {
    const f = runContingencyAnalysisExtended(t2, { method: 'fisher_exact', tails: 'one' });
    expect(f.pValue).toBeCloseTo(0.018162714632221817, 12);
    expect(f.tails).toBe('one');
    const c = runContingencyAnalysisExtended(t2, { method: 'chi_square', tails: 'one' });
    expect(c.pValue).toBeCloseTo(0.00815289079232508, 12);
    expect(c.pValueTwoSided).toBeCloseTo(0.01630578158465016, 12);
  });

  it('chosen CI methods, predictive values and likelihood ratios', () => {
    const r = runContingencyAnalysisExtended(t2, {
      method: 'fisher_exact',
      rrCiMethod: 'koopman',
      diffCiMethod: 'newcombe_wilson_cc',
      propCiMethod: 'clopper_pearson',
      effects: { nnt: true, diagnostic: true, phi: true },
      alpha: 0.1,
    });
    const es = r.effectSizes!;
    expect(es.relativeRisk!.method).toBe('koopman');
    expect(es.relativeRisk!.ciLower).toBeCloseTo(koopmanRrCI(12, 5, 7, 15, 0.1).ciLower, 12);
    expect(es.attributableRisk!.method).toBe('newcombe_wilson_cc');
    expect(es.sensitivity!.estimate).toBeCloseTo(12 / 19, 12);
    expect(es.sensitivity!.ciLower).toBeCloseTo(clopperPearsonInterval(12, 19, 0.1)[0], 12);
    expect(es.positivePredictive!.estimate).toBeCloseTo(12 / 17, 12);
    expect(es.negativePredictive!.estimate).toBeCloseTo(15 / 22, 12);
    expect(es.likelihoodRatioPositive!.estimate).toBeCloseTo(12 / 19 / (5 / 20), 12);
    expect(es.likelihoodRatioNegative!.estimate).toBeCloseTo(7 / 19 / (15 / 20), 12);
    expect(es.nnt!.estimate).toBeCloseTo(1 / (12 / 17 - 7 / 22), 10);
    expect(r.phi).toBeCloseTo(0.3846275626468413, 12);
  });

  it('pairwise rows: uncorrected chi-square P per pair, then the family correction', () => {
    const t3 = [
      [12, 5, 9],
      [7, 15, 4],
      [3, 8, 14],
    ];
    const raw = [0.016253724468925007, 0.027842127086952564, 0.009706366736995396];
    const r = runContingencyAnalysisExtended(t3, { method: 'chi_square', pairwiseRows: { correction: 'bonferroni' } }, {
      rows: ['A', 'B', 'C'],
    });
    const cmp = r.pairwiseRows!.comparisons;
    expect(cmp.map((c) => [c.rowA, c.rowB])).toEqual([
      [0, 1],
      [0, 2],
      [1, 2],
    ]);
    cmp.forEach((c, i) => {
      expect(c.pValue).toBeCloseTo(raw[i]!, 12);
      expect(c.adjustedPValue).toBeCloseTo(Math.min(1, raw[i]! * 3), 12);
    });
    expect(cmp.map((c) => c.significant)).toEqual([true, false, true]);
    expect(r.rowLabels).toEqual(['A', 'B', 'C']);
  });
});

describe('Survival options', () => {
  const arms = [
    {
      id: 'A',
      name: 'A',
      times: [6, 6, 6, 7, 10, 13, 16, 22, 23, 6, 9, 10, 11, 17, 19, 20, 25, 32, 32, 34, 35],
      status: [1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    },
    {
      id: 'B',
      name: 'B',
      times: [1, 1, 2, 2, 3, 4, 4, 5, 5, 8, 8, 8, 8, 11, 11, 12, 12, 15, 17, 22, 23],
      status: new Array(21).fill(1),
    },
    { id: 'C', name: 'C', times: [2, 3, 5, 7, 9, 12, 14, 18, 21, 26, 30, 31], status: [1, 1, 0, 1, 1, 1, 0, 1, 1, 0, 1, 0] },
  ];

  it('Prism 5 method: Σ(O−E)²/E for log-rank and Peto approximation for trend', () => {
    const r = runSurvivalAnalysisExtended(arms, { comparisonTest: 'log_rank', multiGroupPMethod: 'prism5' });
    expect(r.comparison!.chi2).toBeCloseTo(17.180897131947482, 9);
    expect(r.comparison!.pValue).toBeCloseTo(0.00018587269278701795, 12);
    expect(r.multiGroupPMethod).toBe('prism5');
    const full = runSurvivalAnalysisExtended(arms, { comparisonTest: 'log_rank' });
    expect(full.comparison!.chi2).toBeCloseTo(18.71828118145439, 9);
    const tr = runSurvivalAnalysisExtended(arms, { comparisonTest: 'log_rank_trend', multiGroupPMethod: 'prism5' });
    expect(tr.comparison!.chi2).toBeCloseTo(2.5952666240186844, 9);
    const p5 = prism5SurvivalChi2([9, 21, 8], [18.57874784, 10.01959191, 9.40166025], 'log_rank');
    expect(p5.df).toBe(2);
  });

  it('report both tests and pairwise comparisons', () => {
    const r = runSurvivalAnalysisExtended(arms, {
      comparisonTest: 'log_rank',
      reportBothTests: true,
      pairwise: { correction: 'bonferroni' },
    });
    const byTest = Object.fromEntries(r.tests!.map((t) => [t.test, t]));
    expect(byTest.log_rank!.chi2).toBeCloseTo(18.71828118145439, 9);
    expect(byTest.gehan_breslow_wilcoxon!.chi2).toBeCloseTo(14.995577414204384, 9);
    expect(byTest.log_rank_trend!.chi2).toBeCloseTo(2.7155841475368363, 9);
    const raw = [4.168809109334543e-5, 0.22254477485777505, 0.01194954319373666];
    r.pairwise!.comparisons.forEach((c, i) => {
      expect(c.pValue).toBeCloseTo(raw[i]!, 12);
      expect(c.adjustedPValue).toBeCloseTo(Math.min(1, raw[i]! * 3), 12);
    });
    expect(r.observedExpected!.map((o) => o.observed)).toEqual([9, 21, 8]);
  });
});

describe('Correlation options', () => {
  const x = [1, 2, 3, 4, 5, 6, 7, 8];
  const y = [2.1, 3.9, 6.2, 7.8, 10.1, null, 14.2, 15.8];
  const z = [5, 3, null, 4, 2, 1, 2, 0];
  const vars = [
    { id: 'x', name: 'X', values: x },
    { id: 'y', name: 'Y', values: y },
    { id: 'z', name: 'Z', values: z },
  ];

  it('listwise deletion uses the same rows for every pair', () => {
    const r = runCorrelationAnalysis(vars, { method: 'pearson', missing: 'listwise', correction: 'none' });
    expect(r.nComplete).toBe(6);
    expect(r.pairs.every((p) => p.n === 6)).toBe(true);
    const pw = runCorrelationAnalysis(vars, { method: 'pearson', correction: 'none' });
    expect(pw.pairs.map((p) => p.n)).toEqual([7, 7, 6]);
  });

  it('one-tailed halves P; control mode keeps only pairs with the control; corrections', () => {
    const two = runCorrelationAnalysis(vars, { method: 'pearson', correction: 'none' });
    const one = runCorrelationAnalysis(vars, { method: 'pearson', correction: 'none', tails: 'one' });
    one.pairs.forEach((p, i) => expect(p.pValue).toBeCloseTo(two.pairs[i]!.pValue / 2, 14));
    const ctl = runCorrelationAnalysis(vars, { method: 'pearson', controlId: 'z', correction: 'holm_sidak' });
    expect(ctl.pairs.map((p) => [p.varAId, p.varBId])).toEqual([
      ['x', 'z'],
      ['y', 'z'],
    ]);
    expect(ctl.rMatrix[0]![1]).toBeNull();
    const raw = ctl.pairs.map((p) => p.pValue);
    const expected = correctFamily(raw, 'holm_sidak');
    ctl.pairs.forEach((p, i) => expect(p.adjustedPValue).toBeCloseTo(expected.adjusted[i]!, 14));
  });

  it('legacy specs keep the BH FDR q values', () => {
    const r = runCorrelationAnalysis(vars, { method: 'pearson' });
    expect(r.correction).toBe('bh_fdr');
    expect(r.qMatrix).toBeDefined();
    expect(r.pairs.every((p) => p.qValue !== undefined)).toBe(true);
  });
});

describe('PCA options', () => {
  const X = [
    [5.1, 3.5, 1.4, 0.2],
    [4.9, 3.0, 1.4, 0.2],
    [4.7, 3.2, 1.3, 0.2],
    [4.6, 3.1, 1.5, 0.2],
    [5.0, 3.6, 1.4, 0.2],
    [7.0, 3.2, 4.7, 1.4],
    [6.4, 3.2, 4.5, 1.5],
    [6.9, 3.1, 4.9, 1.5],
    [5.5, 2.3, 4.0, 1.3],
    [6.5, 2.8, 4.6, 1.5],
    [6.3, 3.3, 6.0, 2.5],
    [5.8, 2.7, 5.1, 1.9],
    [7.1, 3.0, 5.9, 2.1],
    [6.3, 2.9, 5.6, 1.8],
    [6.5, 3.0, 5.8, 2.2],
  ];
  const y = [1.2, 0.9, 1.1, 1.0, 1.3, 3.1, 2.9, 3.4, 2.2, 2.8, 4.4, 3.6, 4.9, 4.1, 4.3];
  const names = ['SL', 'SW', 'PL', 'PW'];
  const vars = names.map((n, j) => ({ id: n, name: n, values: X.map((r) => r[j]!) }));
  const response = { id: 'y', name: 'Y', values: y };

  it('PCR with all PCs equals ordinary least squares on the original variables (numpy)', () => {
    const r = runPcaAnalysisExtended(vars, { selection: { method: 'all' } }, { response });
    const pcr = r.pcr!;
    const b = [-1.66194488, -0.21225295, 0.77228477, 0.86388754, -0.037698];
    const se = [1.08706801, 0.32958254, 0.36020735, 0.50822686, 0.88906375];
    pcr.coefficients.forEach((c, i) => {
      expect(c.estimate).toBeCloseTo(b[i]!, 7);
      expect(c.se).toBeCloseTo(se[i]!, 7);
    });
    expect(pcr.rSquared).toBeCloseTo(0.964937819426947, 10);
    expect(pcr.dfResidual).toBe(10);
  });

  it('PCR on the first two PCs (numpy), eigenvalues and optional tables', () => {
    const r = runPcaAnalysisExtended(
      vars,
      {
        selection: { method: 'first_k', k: 2 },
        tables: { contributionVariables: true, correlationVariablesPcs: true, contributionCases: true, variableMatrix: true, data: true },
      },
      { response },
    );
    expect(r.eigenvalues.map((e) => Number(e.toFixed(8)))).toEqual([2.94149099, 0.89169953, 0.16236165, 0.00444783]);
    expect(r.selectedComponents).toBe(2);
    expect(r.scores[0]!.length).toBe(2);
    const b = [-2.80647059, 0.56333529, 0.1958208, 0.24417129, 0.54604412];
    const se = [1.25007268, 0.0530718, 0.32215854, 0.01848785, 0.04135548];
    r.pcr!.coefficients.forEach((c, i) => {
      expect(c.estimate).toBeCloseTo(b[i]!, 7);
      expect(c.se).toBeCloseTo(se[i]!, 7);
    });
    expect(r.pcr!.rSquared).toBeCloseTo(0.9356362217878378, 10);
    const t = r.tables!;
    for (let c = 0; c < 2; c++) {
      expect(t.contributionVariables!.reduce((s, row) => s + row[c]!, 0)).toBeCloseTo(1, 12);
      expect(t.contributionCases!.reduce((s, row) => s + row[c]!, 0)).toBeCloseTo(1, 12);
    }
    [0.90216401, -0.44876061, 0.99243509, 0.97019462].forEach((v, j) =>
      expect(t.correlationVariablesPcs![j]![0]).toBeCloseTo(v, 7),
    );
    expect(t.variableMatrix!.kind).toBe('correlation');
    expect(t.data!.length).toBe(15);
  });

  it('parallel analysis is reproducible and matches a numpy replica of the same random stream', () => {
    expect(mulberry32(42)()).toBeCloseTo(0.6011037519201636, 15);
    const sds = names.map((_, j) => {
      const col = X.map((r) => r[j]!);
      const m = col.reduce((a, b) => a + b, 0) / col.length;
      return Math.sqrt(col.reduce((a, b) => a + (b - m) ** 2, 0) / (col.length - 1));
    });
    const thr = parallelAnalysisThresholds(15, sds, true, { simulations: 200, percentile: 95, seed: 42 });
    [1.9817599401218777, 1.3445250495708685, 0.9695662399170981, 0.711319393260823].forEach((v, c) =>
      expect(thr[c]!).toBeCloseTo(v, 8),
    );
    const r = runPcaAnalysisExtended(vars, { selection: { method: 'parallel', simulations: 200, seed: 42 } });
    expect(r.selectedComponents).toBe(1);
    expect(r.selection!.simulatedThresholds![0]).toBeCloseTo(1.9817599401218777, 8);
  });

  it('selection rules', () => {
    const ev = [2.94149099, 0.89169953, 0.16236165, 0.00444783];
    expect(selectComponents(ev, { method: 'kaiser' })).toBe(1);
    expect(selectComponents(ev, { method: 'eigenvalue', cutoff: 0.1 })).toBe(3);
    expect(selectComponents(ev, { method: 'variance', percent: 90 })).toBe(2);
    expect(selectComponents(ev, { method: 'all' })).toBe(4);
  });

  it('graph variables are aligned with the rows analyzed', () => {
    const withGap = vars.map((v, j) => (j === 0 ? { ...v, values: [null, ...v.values.slice(1)] } : v));
    const r = runPcaAnalysisExtended(
      withGap,
      { selection: { method: 'all' } },
      { color: { name: 'Y', values: y }, line: { name: 'L', values: y.map((v) => (v > 3 ? 'hi' : 'lo')) } },
    );
    expect(r.nSamples).toBe(14);
    expect(r.graphVariables!.color!.values).toEqual(y.slice(1));
    expect(r.graphVariables!.line!.values.length).toBe(14);
  });
});
