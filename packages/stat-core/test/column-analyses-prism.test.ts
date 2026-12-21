/**
 * Prism column analyses: descriptive extras, Subcolumns choice, KS / lognormality tests, iterative
 * Grubbs', cleaned-data transform, one sample ratio t test, Clopper-Pearson ROC CIs.
 *
 * Reference values: Python 3.12 + SciPy 1.18.1 / NumPy (percentile method="weibull" = Prism's
 * percentiles; scipy.stats.binomtest(...).proportion_ci("exact") = Clopper-Pearson;
 * scipy.stats.ttest_1samp on logs = ratio t; scipy.stats.kstest(x, norm(mean, sd).cdf) = KS D),
 * and R nortest::lillie.test's published P value formulas transcribed in Python.
 */

import { describe, expect, it } from 'vitest';
import {
  AnalysisResultSchema,
  AnalysisSpecSchema,
  applyTransformNode,
  clopperPearsonCI,
  evaluateAnalysisNode,
  extractColumnSamples,
  geometricMeanCi,
  harmonicMeanCi,
  iterativeGrubbs,
  lillieforsTest,
  medianCi,
  oneSampleRatioTTest,
  prismPercentile,
  quadraticMeanCi,
  type AnalysisResult,
  type AnalysisSpec,
  type ColumnTable,
  type DataTable,
  type GroupedTable,
} from '../src/index.js';

const X11 = [3.1, 4.7, 2.2, 5.9, 4.0, 3.3, 6.8, 2.9, 4.4, 5.1, 3.7];
const sorted = (v: number[]) => [...v].sort((a, b) => a - b);

function run<K extends AnalysisResult['kind']>(spec: AnalysisSpec, table: DataTable, id = 'a1') {
  const parsed = AnalysisSpecSchema.parse(spec) as AnalysisSpec;
  const res = evaluateAnalysisNode({ id, name: 'x', sourceId: table.id, spec: parsed, enabled: true }, table);
  // Everything the engine returns must survive the result schema (zod strips unknown keys).
  expect(AnalysisResultSchema.parse(res)).toEqual(res);
  return res as Extract<AnalysisResult, { kind: K }>;
}

const column = (cols: Array<[string, Array<number | null>]>, exclusions: DataTable['exclusions'] = []): ColumnTable => ({
  id: 't',
  name: 'T',
  kind: 'column',
  exclusions,
  columns: cols.map(([name, values], i) => ({ id: `c${i}`, name, values })),
});

const grouped = (subcolumns: Array<Array<number | null>>, exclusions: DataTable['exclusions'] = []): GroupedTable => ({
  id: 'g',
  name: 'G',
  kind: 'grouped',
  subcolumnFormat: 'replicates',
  subcolumnCount: subcolumns.length,
  exclusions,
  rowLabels: subcolumns[0]!.map((_, r) => `R${r + 1}`),
  groups: [{ id: 'A', name: 'Data A', subcolumns }],
});

describe('Descriptive statistics extras (Prism)', () => {
  it('percentiles use Prism\'s method (type 6, numpy weibull) with clamping', () => {
    const s = sorted(X11);
    expect(prismPercentile(s, 0.1)).toBeCloseTo(2.34, 12);
    expect(prismPercentile(s, 0.25)).toBeCloseTo(3.1, 12);
    expect(prismPercentile(s, 0.5)).toBeCloseTo(4.0, 12);
    expect(prismPercentile(s, 0.75)).toBeCloseTo(5.1, 12);
    expect(prismPercentile(s, 0.9)).toBeCloseTo(6.62, 12);
    // n = 5: 10th / 90th clamp to the min / max; quartiles interpolate at ranks 1.5 and 4.5
    expect([0.1, 0.25, 0.75, 0.9].map((p) => prismPercentile([1, 2, 3, 4, 5], p))).toEqual([1, 1.5, 4.5, 5]);
  });

  it('geometric, harmonic and quadratic means with back-transformed t CIs', () => {
    const g = geometricMeanCi(X11);
    expect(g.value).toBeCloseTo(3.9906162743005034, 12);
    expect(g.ciLower).toBeCloseTo(3.1949850848402046, 12);
    expect(g.ciUpper).toBeCloseTo(4.984379527865155, 12);
    const h = harmonicMeanCi(X11);
    expect(h.value).toBeCloseTo(3.795823713220217, 12);
    expect(h.ciLower).toBeCloseTo(3.093648324473352, 12);
    expect(h.ciUpper).toBeCloseTo(4.910339354031888, 12);
    const q = quadraticMeanCi(X11);
    expect(q.value).toBeCloseTo(4.389553715149391, 12);
    expect(q.ciLower).toBeCloseTo(3.3006051467447453, 12);
    expect(q.ciUpper).toBeCloseTo(5.257601097615312, 12);
    expect(geometricMeanCi([1, 2, -3]).value).toBeNull();
    expect(harmonicMeanCi([1, 0, 3]).value).toBeNull();
  });

  it('CI of the median: binomial ranks (Zar) with the actual confidence level', () => {
    const m = medianCi(X11);
    expect(m.ciLower).toBe(2.9);
    expect(m.ciUpper).toBe(5.9);
    expect(m.actualLevel).toBeCloseTo(0.98828125, 12);
    // Prism's table of achieved levels for small n (min..max when no narrower interval reaches 95%)
    const levels = [2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => medianCi(Array.from({ length: n }, (_, i) => i + 1)).actualLevel);
    expect(levels.map((l) => Number(l!.toFixed(7)))).toEqual([0.5, 0.75, 0.875, 0.9375, 0.96875, 0.984375, 0.9921875, 0.9609375, 0.9785156]);
    const twenty = medianCi(Array.from({ length: 20 }, (_, i) => i + 1));
    expect([twenty.ciLower, twenty.ciUpper]).toEqual([6, 15]);
    expect(twenty.actualLevel).toBeCloseTo(0.9586105346679688, 12);
  });

  it('the analysis reports them, with quartiles by Prism\'s method', () => {
    const res = run<'descriptive'>({ kind: 'descriptive' }, column([['A', X11]]));
    const g = res.groups[0]!;
    expect(g.q1).toBeCloseTo(3.1, 12);
    expect(g.q3).toBeCloseTo(5.1, 12);
    expect(g.p10).toBeCloseTo(2.34, 12);
    expect(g.p90).toBeCloseTo(6.62, 12);
    expect(g.medianCiLevel).toBeCloseTo(0.98828125, 12);
    expect(g.harmonicMean).toBeCloseTo(3.795823713220217, 12);
    expect(g.geometricCiLower).toBeCloseTo(3.1949850848402046, 12);
    expect(g.quadraticCiUpper).toBeCloseTo(5.257601097615312, 12);
    expect(res.methodSignature?.rEquivalent).toContain('type = 6');
  });
});

describe('Subcolumns: pool, each, average', () => {
  const subs = [
    [1, 2, 3, null],
    [4, 5, null, 7],
    [10, 11, 12, 13],
  ];
  const excl = [{ id: 'e', cellRef: { columnId: 'A', subcolumnIndex: 2, rowIndex: 3 }, active: true, source: 'manual' as const, reason: 'x', timestamp: 't' }];

  it('pool reads every value in subcolumn order, skipping exclusions (same as the other analyses)', () => {
    const t = grouped(subs, excl);
    const [g] = extractColumnSamples(t);
    expect(g!.values).toEqual([1, 2, 3, 4, 5, 7, 10, 11, 12]);
    expect(g!.excluded).toBe(1);
    const res = run<'descriptive'>({ kind: 'descriptive' }, t);
    expect(res.groups[0]!.n).toBe(9);
    expect(res.groups[0]!.excluded).toBe(1);
  });

  it('each analyzes every subcolumn separately', () => {
    const res = run<'descriptive'>({ kind: 'descriptive', subcolumns: 'each' }, grouped(subs, excl));
    expect(res.groups.map((g) => [g.groupName, g.n, g.mean])).toEqual([
      ['Data A: Y1', 3, 2],
      ['Data A: Y2', 3, 16 / 3],
      ['Data A: Y3', 3, 11],
    ]);
  });

  it('average uses the mean of each row\'s available replicates', () => {
    const t = grouped(subs, excl);
    const [g] = extractColumnSamples(t, undefined, 'average');
    expect(g!.values).toEqual([5, 6, 7.5, 7]);
    expect(g!.cells[3]).toEqual([{ columnId: 'A', subcolumnIndex: 1, rowIndex: 3 }]);
    const res = run<'one_sample_test'>({ kind: 'one_sample_test', method: 'one_sample_t', hypotheticalMean: 0, subcolumns: 'average' }, t);
    expect(res.results[0]!.n).toBe(4);
    expect(res.results[0]!.sampleEstimate).toBeCloseTo(6.375, 12);
  });

  it('is ignored for a column table', () => {
    const t = column([['A', [1, 2, 3]]]);
    expect(extractColumnSamples(t, undefined, 'each')).toEqual(extractColumnSamples(t));
  });
});

describe('Normality and lognormality tests', () => {
  it('Kolmogorov-Smirnov D matches scipy; P matches nortest::lillie.test', () => {
    const a = lillieforsTest(X11)!;
    expect(a.ks).toBeCloseTo(0.10599813281212211, 12);
    expect(a.pValue).toBeCloseTo(0.9799106518569427, 10);
    expect(a.pValueAbove10).toBe(true);
    const b = lillieforsTest([1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 9.0, 10.0, 11.0, 12.0, 13.0])!;
    expect(b.ks).toBeCloseTo(0.3523044904066356, 12);
    expect(b.pValue).toBeCloseTo(0.0002019340294511446, 14);
    expect(b.pValueAbove10).toBe(false);
    expect(b.passed).toBe(false);
    // Stephens' polynomial region (0.5 < KK ≤ 0.9)
    const c = lillieforsTest([2.0, 2.2, 2.3, 2.5, 2.6, 2.8, 3.0, 3.3, 3.9, 4.6, 5.2, 6.0])!;
    expect(c.ks).toBeCloseTo(0.1953337342516539, 12);
    expect(c.pValue).toBeCloseTo(0.23356629116374883, 10);
    // n > 100 (scaled statistic)
    const n = 150;
    const exp150 = Array.from({ length: n }, (_, i) => -2 * Math.log(1 - (i + 0.5) / n));
    const d = lillieforsTest(exp150)!;
    expect(d.ks).toBeCloseTo(0.15731978905839294, 12);
    expect(d.pValue / 1.0024634228301883e-9).toBeCloseTo(1, 8);
    expect(lillieforsTest([1, 2, 3, 4])).toBeUndefined();
  });

  it('runs the chosen tests on ln(values) for lognormality, and not on non-positive data', () => {
    const t = column([['A', X11], ['B', [1, 2, 0, 4, 5]]]);
    const res = run<'assumptions'>(
      { kind: 'assumptions', tests: ['shapiro_wilk', 'kolmogorov_smirnov'], distributions: ['normal', 'lognormal'], qqPlot: true },
      t,
    );
    const a = res.perGroup[0]!;
    expect(a.shapiroWilk).toBeDefined();
    expect(a.kolmogorovSmirnov?.ks).toBeCloseTo(0.10599813281212211, 12);
    expect(a.lognormal?.shapiroWilk?.w).toBeCloseTo(0.9923791484523145, 6);
    expect(a.lognormal?.shapiroWilk?.pValue).toBeCloseTo(0.9992132154054313, 4);
    expect(a.lognormal?.kolmogorovSmirnov).toBeDefined();
    expect(res.perGroup[1]!.lognormal?.notTested).toMatch(/zero or negative/);
    expect(res.distributions).toEqual(['normal', 'lognormal']);
    expect(res.qqPlot).toBe(true);
    expect(res.tests).toEqual(['shapiro_wilk', 'kolmogorov_smirnov']);
  });

  it('lognormal only skips the normal tests', () => {
    const res = run<'assumptions'>({ kind: 'assumptions', tests: ['shapiro_wilk'], distributions: ['lognormal'] }, column([['A', X11]]));
    expect(res.perGroup[0]!.shapiroWilk).toBeUndefined();
    expect(res.perGroup[0]!.lognormal?.shapiroWilk).toBeDefined();
  });
});

describe('Outliers', () => {
  const D = [2.1, 2.3, 2.2, 2.4, 2.25, 2.35, 2.15, 2.3, 4.0, 6.5];

  it('iterative Grubbs\' removes one outlier at a time (scipy-checked G and P)', () => {
    const steps = iterativeGrubbs(D);
    expect(steps.map((s) => [s.value, s.isOutlier])).toEqual([[6.5, true], [4.0, true], [2.1, false]]);
    expect(steps[0]!.g).toBeCloseTo(2.6111873964504353, 10);
    expect(steps[0]!.pValue).toBeCloseTo(0.0018348203465395414, 10);
    expect(steps[1]!.g).toBeCloseTo(2.6317534318636557, 10);
    expect(steps[1]!.pValue).toBeCloseTo(7.512997622682939e-6, 12);
    expect(steps[2]!.pValue).toBeCloseTo(0.7987762800743622, 8);
    const res = run<'outliers'>({ kind: 'outliers', method: 'iterative_grubbs', alpha: 0.05 }, column([['A', D]]));
    expect(res.method).toBe('iterative_grubbs');
    expect(res.perGroup[0]!.detected.filter((d) => d.flagged).map((d) => [d.value, d.rowIndex])).toEqual([[6.5, 9], [4.0, 8]]);
    // Plain Grubbs' finds only the first
    const single = run<'outliers'>({ kind: 'outliers', method: 'grubbs', alpha: 0.05 }, column([['A', D]]));
    expect(single.perGroup[0]!.detected.filter((d) => d.flagged)).toHaveLength(1);
  });

  it('reports the source cell of every value, through blanks and exclusions', () => {
    const t = column([['A', [null, ...D]]], [
      { id: 'e', cellRef: { columnId: 'c0', subcolumnIndex: 0, rowIndex: 1 }, active: true, source: 'manual', reason: 'x', timestamp: 't' },
    ]);
    const res = run<'outliers'>({ kind: 'outliers', method: 'iterative_grubbs' }, t);
    const flagged = res.perGroup[0]!.detected.filter((d) => d.flagged);
    expect(flagged.map((d) => d.cells)).toEqual([
      [{ columnId: 'c0', subcolumnIndex: 0, rowIndex: 10 }],
      [{ columnId: 'c0', subcolumnIndex: 0, rowIndex: 9 }],
    ]);
  });

  it('keeps testing values it excluded itself, but not values others excluded', () => {
    const own = { id: 'e1', cellRef: { columnId: 'c0', subcolumnIndex: 0, rowIndex: 9 }, active: true, source: 'grubbs' as const, reason: 'x', timestamp: 't', analysisId: 'a1' };
    const res = run<'outliers'>({ kind: 'outliers', method: 'iterative_grubbs' }, column([['A', D]], [own]), 'a1');
    expect(res.perGroup[0]!.n).toBe(10);
    const other = run<'outliers'>({ kind: 'outliers', method: 'iterative_grubbs' }, column([['A', D]], [own]), 'a2');
    expect(other.perGroup[0]!.n).toBe(9);
    // Every other analysis leaves the value out
    expect(run<'descriptive'>({ kind: 'descriptive' }, column([['A', D]], [own])).groups[0]!.n).toBe(9);
  });

  it('cleaned-data transform blanks the outliers it finds', () => {
    const t = column([['A', D], ['B', [1, 2, 3, 2, 1]]]);
    const out = applyTransformNode(t, {
      id: 'tr',
      name: 'Cleaned',
      sourceId: t.id,
      enabled: true,
      steps: [{ id: 's', kind: 'remove_outliers', method: 'iterative_grubbs', alpha: 0.05 }],
    }) as ColumnTable;
    expect(out.columns[0]!.values).toEqual([2.1, 2.3, 2.2, 2.4, 2.25, 2.35, 2.15, 2.3, null, null]);
    expect(out.columns[1]!.values).toEqual([1, 2, 3, 2, 1]);
    expect(t.columns[0]!.values[9]).toBe(6.5);
    // Averaged replicates: the whole row is blanked
    const g = grouped([[1, 1.1, 0.9, 1.05, 9], [1.02, 0.98, 1.01, 0.97, 9.2]]);
    const gOut = applyTransformNode(g, {
      id: 'tr2', name: 'C', sourceId: g.id, enabled: true,
      steps: [{ id: 's', kind: 'remove_outliers', method: 'grubbs', alpha: 0.05, subcolumns: 'average' }],
    }) as GroupedTable;
    expect(gOut.groups[0]!.subcolumns.map((sc) => sc[4])).toEqual([null, null]);
  });
});

describe('One sample ratio t test', () => {
  const W = [1.2, 1.9, 0.8, 2.6, 1.5, 3.1, 1.1];
  it('is a t test on the logs (scipy ttest_1samp on np.log)', () => {
    const r = oneSampleRatioTTest(W, 1);
    expect(r.statistic).toBeCloseTo(2.487061800788944, 10);
    expect(r.pValue).toBeCloseTo(0.04735023343347926, 10);
    expect(r.df).toBe(6);
    expect(r.sampleEstimate).toBeCloseTo(1.577011395041452, 12);
    expect(r.ciLower).toBeCloseTo(1.0073809918930994, 10);
    expect(r.ciUpper).toBeCloseTo(2.4687431667903623, 10);
    expect(r.geometricSdFactor).toBeCloseTo(1.6235209018060974, 10);
    const r2 = oneSampleRatioTTest(W, 2);
    expect(r2.statistic).toBeCloseTo(-1.2973082097655482, 10);
    expect(r2.pValue).toBeCloseTo(0.24217103058389752, 10);
    expect(r2.ratio).toBeCloseTo(0.788505697520726, 12);
    expect(r2.ratioCiLower).toBeCloseTo(0.5036904959465497, 10);
    expect(r2.ratioCiUpper).toBeCloseTo(1.2343715833951812, 10);
    const g = oneSampleRatioTTest(W, 1, { tail: 'greater' });
    expect(g.pValue).toBeCloseTo(0.02367511671673963, 10);
    expect(g.ciLower).toBeCloseTo(1.1047484061411943, 10);
    expect(g.ciUpper).toBe(Infinity);
    expect(Number.isNaN(oneSampleRatioTTest([1, -2, 3], 1).pValue)).toBe(true);
  });

  it('runs from the analysis spec', () => {
    const res = run<'one_sample_test'>({ kind: 'one_sample_test', method: 'one_sample_ratio_t', hypotheticalMean: 2 }, column([['A', W]]));
    expect(res.method).toBe('one_sample_ratio_t');
    expect(res.results[0]!.ratio).toBeCloseTo(0.788505697520726, 12);
    expect(res.methodSignature?.displayName).toBe('One Sample Ratio t Test');
  });
});

describe('ROC Clopper-Pearson CIs', () => {
  it('matches scipy binomtest(...).proportion_ci("exact")', () => {
    const cases: Array<[number, number, number, number]> = [
      [0, 10, 0, 0.3084971078187607],
      [3, 10, 0.06673951117773448, 0.6524528500599972],
      [10, 10, 0.6915028921812393, 1],
      [17, 25, 0.4649992825026277, 0.8505045773864304],
    ];
    for (const [k, n, lo, hi] of cases) {
      const ci = clopperPearsonCI(k, n);
      expect(ci.ciLower).toBeCloseTo(lo, 10);
      expect(ci.ciUpper).toBeCloseTo(hi, 10);
    }
  });

  it('replaces the Wilson CIs at every cutoff when asked', () => {
    const t = column([['Control', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]], ['Patient', [4, 6, 8, 9, 11, 12, 13, 14, 15, 16]]]);
    const wilson = run<'roc'>({ kind: 'roc', controlColumnId: 'c0', caseColumnId: 'c1' }, t);
    const cp = run<'roc'>({ kind: 'roc', controlColumnId: 'c0', caseColumnId: 'c1', proportionCi: 'clopper_pearson' }, t);
    expect(cp.proportionCi).toBe('clopper_pearson');
    expect(cp.curves[0]!.auc).toBe(wilson.curves[0]!.auc);
    for (const pt of cp.curves[0]!.points) {
      const s = clopperPearsonCI(Math.round(pt.sensitivity * 10), 10);
      expect(pt.sensCiLower).toBeCloseTo(s.ciLower, 12);
      expect(pt.sensCiUpper).toBeCloseTo(s.ciUpper, 12);
    }
  });
});
