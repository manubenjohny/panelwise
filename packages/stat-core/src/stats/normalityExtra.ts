/**
 * Prism "Normality and Lognormality Tests" extras:
 * - Kolmogorov-Smirnov normality test with the Lilliefors correction for an estimated mean and
 *   SD. The P value follows R nortest::lillie.test (Dallal & Wilkinson 1986 approximation when it
 *   is ≤ 0.1; Stephens' modified-statistic polynomials above). Prism reports only "P > 0.10" in
 *   that upper range, because the Dallal-Wilkinson approximation is accurate only for small P.
 * - Lognormality tests: the chosen normality tests run on the natural logarithms of the values
 *   (impossible when any value is zero or negative).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { normalCdf, welfordMeanM2 } from '../math/index.js';
import type {
  AssumptionTestKind,
  AssumptionsAnalysisResult,
  GroupAssumptionsResult,
  NormalityTestSet,
} from '../schema/types.js';
import { andersonDarling, dagostinoPearson, runAssumptionsAnalysis, shapiroWilk } from './assumptions.js';
import { cleanFinite, sortedCopy, type NamedNumericGroup } from './descriptive.js';

export interface LillieforsResult {
  /** Kolmogorov-Smirnov distance D (largest gap between the empirical and fitted Gaussian CDFs). */
  ks: number;
  /** P value as R nortest::lillie.test. */
  pValue: number;
  /** True when the Dallal-Wilkinson P exceeds 0.10: Prism then reports "P > 0.10". */
  pValueAbove10: boolean;
  passed: boolean;
}

/** Kolmogorov-Smirnov normality test with the Lilliefors P value (needs n ≥ 5). */
export function lillieforsTest(values: ArrayLike<number>, alpha = 0.05): LillieforsResult | undefined {
  const x = sortedCopy(cleanFinite(values));
  const n = x.length;
  if (n < 5) return undefined;
  const { mean, m2 } = welfordMeanM2(x);
  const sd = Math.sqrt(m2 / (n - 1));
  if (!(sd > 0)) return undefined;
  let dPlus = -Infinity;
  let dMinus = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = normalCdf((x[i]! - mean) / sd);
    dPlus = Math.max(dPlus, (i + 1) / n - p);
    dMinus = Math.max(dMinus, p - i / n);
  }
  const k = Math.max(dPlus, dMinus);
  const kd = n <= 100 ? k : k * Math.pow(n / 100, 0.49);
  const nd = Math.min(n, 100);
  const dw = Math.exp(
    -7.01256 * kd * kd * (nd + 2.78019) +
      2.99587 * kd * Math.sqrt(nd + 2.78019) -
      0.122119 +
      0.974598 / Math.sqrt(nd) +
      1.67997 / nd,
  );
  let pValue = dw;
  if (dw > 0.1) {
    const kk = (Math.sqrt(n) - 0.01 + 0.85 / Math.sqrt(n)) * k;
    if (kk <= 0.302) pValue = 1;
    else if (kk <= 0.5) pValue = 2.76773 - 19.828315 * kk + 80.709644 * kk ** 2 - 138.55152 * kk ** 3 + 81.218052 * kk ** 4;
    else if (kk <= 0.9) pValue = -4.901232 + 40.662806 * kk - 97.490286 * kk ** 2 + 94.029866 * kk ** 3 - 32.355711 * kk ** 4;
    else if (kk <= 1.31) pValue = 6.198765 - 19.558097 * kk + 23.186922 * kk ** 2 - 12.234627 * kk ** 3 + 2.423045 * kk ** 4;
    else pValue = 0;
  }
  pValue = Math.max(0, Math.min(1, pValue));
  return { ks: k, pValue, pValueAbove10: dw > 0.1, passed: pValue >= alpha };
}

const METHOD_KINDS: AssumptionTestKind[] = ['dagostino_pearson', 'anderson_darling', 'shapiro_wilk', 'kolmogorov_smirnov'];

/** The chosen normality tests on one sample (each skipped when n is too small for it). */
export function normalityTestSet(values: ArrayLike<number>, tests: ReadonlySet<AssumptionTestKind>, alpha: number): NormalityTestSet {
  const x = cleanFinite(values);
  const n = x.length;
  const out: NormalityTestSet = {};
  if (tests.has('dagostino_pearson') && n >= 8) {
    const dp = dagostinoPearson(x, alpha);
    out.dagostinoPearson = { k2: dp.k2, pValue: dp.pValue, passed: dp.passed };
  }
  if (tests.has('anderson_darling') && n >= 3) {
    const ad = andersonDarling(x, alpha);
    out.andersonDarling = { a2: ad.a2, pValue: ad.pValue, passed: ad.passed };
  }
  if (tests.has('shapiro_wilk') && n >= 3 && n <= 5000) out.shapiroWilk = shapiroWilk(x, alpha);
  if (tests.has('kolmogorov_smirnov')) {
    const ks = lillieforsTest(x, alpha);
    if (ks) out.kolmogorovSmirnov = ks;
  }
  return out;
}

export interface NormalityAnalysisOptions {
  alpha?: number;
  tests?: readonly AssumptionTestKind[];
  /** Which distributions to test; default normal only. */
  distributions?: ReadonlyArray<'normal' | 'lognormal'>;
  qqPlot?: boolean;
}

/**
 * Normality and lognormality tests per data set (plus the relative-likelihood comparison and
 * equal-variance tests when asked), as Prism's analysis.
 */
export function runNormalityAnalysis(
  groups: readonly NamedNumericGroup[],
  options: NormalityAnalysisOptions = {},
): AssumptionsAnalysisResult {
  const alpha = options.alpha ?? 0.05;
  const distributions = options.distributions && options.distributions.length > 0 ? options.distributions : ['normal' as const];
  const testNormal = distributions.includes('normal');
  const testLognormal = distributions.includes('lognormal');
  const requested = options.tests;
  // The base runner keeps its legacy default (all seven) when `tests` is omitted.
  const baseTests = requested
    ? requested.filter((k) => k !== 'kolmogorov_smirnov' && (testNormal || !METHOD_KINDS.includes(k)))
    : undefined;
  const base = runAssumptionsAnalysis(groups, { alpha, tests: baseTests });
  const wanted = new Set<AssumptionTestKind>(requested ?? []);
  const perGroup: GroupAssumptionsResult[] = base.perGroup.map((g, i) => {
    const values = cleanFinite(groups[i]!.values);
    const next: GroupAssumptionsResult = { ...g };
    if (testNormal && wanted.has('kolmogorov_smirnov')) {
      const ks = lillieforsTest(values, alpha);
      if (ks) next.kolmogorovSmirnov = ks;
    }
    if (testLognormal) {
      if (values.length === 0) next.lognormal = {};
      else if (values.some((v) => v <= 0)) {
        next.lognormal = { notTested: 'Lognormality cannot be tested: some values are zero or negative.' };
      } else {
        next.lognormal = normalityTestSet(
          values.map((v) => Math.log(v)),
          new Set<AssumptionTestKind>(requested ?? ['dagostino_pearson', 'anderson_darling', 'shapiro_wilk']),
          alpha,
        );
      }
    }
    return next;
  });
  return {
    ...base,
    perGroup,
    ...(requested ? { tests: [...requested] } : {}),
    distributions: [...distributions],
    ...(options.qqPlot ? { qqPlot: true } : {}),
  };
}
