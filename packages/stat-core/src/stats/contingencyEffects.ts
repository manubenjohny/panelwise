/**
 * Contingency-table options as in Prism's "Contingency" Parameters dialog:
 * - CIs of a proportion: Wilson, hybrid Wilson/Brown, Clopper-Pearson "exact"
 * - CI of the relative risk: Koopman (1984) asymptotic score (Katz lives in contingency.ts)
 * - CI of the difference between proportions: Newcombe (1998) methods 10 and 11 (Wilson score
 *   without / with continuity correction), and the pooled-SE asymptotic method of Prism 6 and earlier
 * - NNT, predictive values, likelihood ratios, phi and Cramér's V
 * - One-sided P values and pairwise comparisons of rows with a family correction.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { betaQuantile, chi2Quantile, normalQuantile } from '../math/index.js';
import { formatSignificanceStars } from '../schema/index.js';
import type {
  ContingencyAnalysisResult,
  ContingencyAnalysisSpec,
  IntervalEstimate,
} from '../schema/types.js';
import {
  fisherExact2x2,
  fisherExactRxC,
  pearsonChiSquare,
  relativeRiskCI,
  runContingencyAnalysis,
} from './contingency.js';
import { correctFamily } from './familyCorrection.js';

export type ProportionCiMethod = NonNullable<ContingencyAnalysisSpec['propCiMethod']>;
export type DifferenceCiMethod = NonNullable<ContingencyAnalysisSpec['diffCiMethod']>;

// ============================================================================
// CI of a single proportion
// ============================================================================

/** Wilson score interval (no continuity correction), as Prism's "Wilson" method. */
export function wilsonInterval(k: number, n: number, alpha = 0.05): [number, number] {
  if (n <= 0) return [NaN, NaN];
  const p = k / n;
  const z = normalQuantile(1 - alpha / 2);
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const half = (z / denom) * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return [k === 0 ? 0 : Math.max(0, center - half), k === n ? 1 : Math.min(1, center + half)];
}

/** Wilson score interval with continuity correction (Newcombe 1998, method 4). */
export function wilsonCcInterval(k: number, n: number, alpha = 0.05): [number, number] {
  if (n <= 0) return [NaN, NaN];
  const p = k / n;
  const q = 1 - p;
  const z = normalQuantile(1 - alpha / 2);
  const z2 = z * z;
  const den = 2 * (n + z2);
  const lo =
    k === 0
      ? 0
      : (2 * n * p + z2 - 1 - z * Math.sqrt(Math.max(0, z2 - 2 - 1 / n + 4 * p * (n * q + 1)))) / den;
  const hi =
    k === n
      ? 1
      : (2 * n * p + z2 + 1 + z * Math.sqrt(Math.max(0, z2 + 2 - 1 / n + 4 * p * (n * q - 1)))) / den;
  return [Math.max(0, lo), Math.min(1, hi)];
}

/** Clopper-Pearson "exact" interval from beta quantiles. */
export function clopperPearsonInterval(k: number, n: number, alpha = 0.05): [number, number] {
  if (n <= 0) return [NaN, NaN];
  const lo = k <= 0 ? 0 : betaQuantile(alpha / 2, k, n - k + 1);
  const hi = k >= n ? 1 : betaQuantile(1 - alpha / 2, k + 1, n - k);
  return [lo, hi];
}

/**
 * Hybrid Wilson/Brown interval (Brown, Cai & DasGupta 2001, "modified Wilson"), with Prism's rules:
 * Wilson, except that the lower limit uses the Poisson approximation 0.5·χ²(α; 2k)/n when k is 1 or 2
 * (or 3 with n > 50), and the upper limit the mirror image when k is n − 1 or n − 2 (or n − 3 with
 * n > 50). k = 0 gives a lower limit of 0 and k = n an upper limit of 1, the other limit by Wilson.
 */
export function wilsonBrownInterval(k: number, n: number, alpha = 0.05): [number, number] {
  if (n <= 0) return [NaN, NaN];
  let [lo, hi] = wilsonInterval(k, n, alpha);
  const poissonLow = (x: number) => (0.5 * chi2Quantile(alpha, 2 * x)) / n;
  if (k > 0 && k < n && (k === 1 || k === 2 || (k === 3 && n > 50))) lo = poissonLow(k);
  const m = n - k;
  if (k > 0 && k < n && (m === 1 || m === 2 || (m === 3 && n > 50))) hi = 1 - poissonLow(m);
  return [Math.max(0, lo), Math.min(1, hi)];
}

export function proportionCI(
  k: number,
  n: number,
  method: ProportionCiMethod = 'wilson',
  alpha = 0.05,
): IntervalEstimate {
  if (n <= 0) return { estimate: NaN, ciLower: NaN, ciUpper: NaN, method };
  const [lo, hi] =
    method === 'clopper_pearson'
      ? clopperPearsonInterval(k, n, alpha)
      : method === 'wilson_brown'
        ? wilsonBrownInterval(k, n, alpha)
        : wilsonInterval(k, n, alpha);
  return { estimate: k / n, ciLower: lo, ciUpper: hi, method };
}

// ============================================================================
// Relative risk: Koopman asymptotic score interval
// ============================================================================

/** Pearson chi-square of H0: p1 = θ·p2, with the restricted maximum-likelihood p1, p2. */
function koopmanChi2(theta: number, x1: number, n1: number, x2: number, n2: number): number {
  const N = n1 + n2;
  const A = N * theta;
  const B = -(theta * n1 + x1 + n2 + theta * x2);
  const C = x1 + x2;
  const disc = Math.max(0, B * B - 4 * A * C);
  // Smaller root, written to avoid cancellation.
  const p2 = B < 0 ? (2 * C) / (-B + Math.sqrt(disc)) : (-B - Math.sqrt(disc)) / (2 * A);
  const p1 = Math.min(1, theta * p2);
  const cell = (x: number, n: number, p: number): number => {
    const e1 = n * p;
    const e0 = n - e1;
    let s = 0;
    if (e1 > 1e-300) s += ((x - e1) * (x - e1)) / e1;
    else if (x > 0) return Infinity;
    if (e0 > 1e-300) s += ((n - x - e0) * (n - x - e0)) / e0;
    else if (n - x > 0) return Infinity;
    return s;
  };
  return cell(x1, n1, p1) + cell(x2, n2, p2);
}

/**
 * Koopman (1984) asymptotic score CI of the relative risk (a/(a+b)) / (c/(c+d)): every θ whose
 * Pearson chi-square, computed with the maximum-likelihood proportions under p1 = θ·p2, is below
 * the χ²(1) critical value. Prism's recommended method.
 */
export function koopmanRrCI(a: number, b: number, c: number, d: number, alpha = 0.05): IntervalEstimate {
  const n1 = a + b;
  const n2 = c + d;
  if (n1 <= 0 || n2 <= 0) return { estimate: NaN, ciLower: NaN, ciUpper: NaN, method: 'koopman' };
  const p1 = a / n1;
  const p2 = c / n2;
  const estimate = c === 0 ? (a === 0 ? NaN : Infinity) : p1 / p2;
  if (a === 0 && c === 0) return { estimate, ciLower: 0, ciUpper: Infinity, method: 'koopman' };
  const crit = chi2Quantile(1 - alpha, 1);
  const f = (lt: number) => koopmanChi2(Math.exp(lt), a, n1, c, n2) - crit;
  const start = Number.isFinite(estimate) && estimate > 0 ? Math.log(estimate) : a === 0 ? -30 : 30;

  const solve = (dir: -1 | 1): number => {
    let inner = start;
    let step = 0.5;
    let outer = inner + dir * step;
    while (f(outer) < 0) {
      inner = outer;
      step *= 2;
      outer = inner + dir * step;
      if (Math.abs(outer) > 700) return dir < 0 ? 0 : Infinity;
    }
    for (let i = 0; i < 200; i++) {
      const mid = 0.5 * (inner + outer);
      if (f(mid) < 0) inner = mid;
      else outer = mid;
      if (Math.abs(outer - inner) < 1e-13) break;
    }
    return Math.exp(0.5 * (inner + outer));
  };

  const ciLower = a === 0 ? 0 : solve(-1);
  const ciUpper = c === 0 ? Infinity : solve(1);
  return { estimate, ciLower, ciUpper, method: 'koopman' };
}

// ============================================================================
// Difference between proportions (attributable risk) and NNT
// ============================================================================

/**
 * CI of p1 − p2 = a/(a+b) − c/(c+d).
 * - 'newcombe_wilson': Newcombe (1998) method 10, Wilson score limits without continuity correction
 * - 'newcombe_wilson_cc': Newcombe method 11, with continuity correction (Prism's recommendation)
 * - 'asymptotic': difference ± z·SE with SE from the pooled proportion (Prism 6 and earlier)
 */
export function differenceCI(
  a: number,
  b: number,
  c: number,
  d: number,
  method: DifferenceCiMethod = 'newcombe_wilson',
  alpha = 0.05,
): IntervalEstimate {
  const n1 = a + b;
  const n2 = c + d;
  if (n1 <= 0 || n2 <= 0) return { estimate: NaN, ciLower: NaN, ciUpper: NaN, method };
  const p1 = a / n1;
  const p2 = c / n2;
  const diff = p1 - p2;
  if (method === 'asymptotic') {
    const p = (a + c) / (n1 + n2);
    const se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
    const z = normalQuantile(1 - alpha / 2);
    return { estimate: diff, ciLower: diff - z * se, ciUpper: diff + z * se, method };
  }
  const interval = method === 'newcombe_wilson_cc' ? wilsonCcInterval : wilsonInterval;
  const [l1, u1] = interval(a, n1, alpha);
  const [l2, u2] = interval(c, n2, alpha);
  const lower = diff - Math.sqrt((p1 - l1) ** 2 + (u2 - p2) ** 2);
  const upper = diff + Math.sqrt((u1 - p1) ** 2 + (p2 - l2) ** 2);
  return { estimate: diff, ciLower: Math.max(-1, lower), ciUpper: Math.min(1, upper), method };
}

/**
 * Number needed to treat = 1 / difference; its CI is the reciprocals of the difference's limits (as
 * Prism). When the difference's CI includes 0 the NNT interval runs through infinity: ciLower > ciUpper
 * then means "from ciLower up to +∞ and from −∞ up to ciUpper" (Altman 1998).
 */
export function nntFromDifference(diff: IntervalEstimate): IntervalEstimate {
  const inv = (x: number) => (x === 0 ? Infinity : 1 / x);
  return {
    estimate: inv(diff.estimate),
    ciLower: inv(diff.ciUpper),
    ciUpper: inv(diff.ciLower),
    method: 'reciprocal_of_difference_ci',
  };
}

// ============================================================================
// Association: phi, Cramér's V; one-sided P values
// ============================================================================

/** Cramér's V = √(χ² / (N (min(R, C) − 1))) from the uncorrected Pearson chi-square; phi for 2 × 2. */
export function cramersV(table: readonly (readonly number[])[]): number {
  const R = table.length;
  const C = R > 0 ? table[0]!.length : 0;
  let N = 0;
  for (const row of table) for (const v of row) N += v;
  const { chi2 } = pearsonChiSquare(table);
  const k = Math.min(R, C) - 1;
  if (!(N > 0) || k < 1 || !Number.isFinite(chi2)) return NaN;
  return Math.sqrt(chi2 / (N * k));
}

// ============================================================================
// Runner
// ============================================================================

const FAMILY_TEST = (spec: Omit<ContingencyAnalysisSpec, 'kind'>): 'fisher_exact' | 'chi_square' =>
  spec.method === 'fisher_exact' ? 'fisher_exact' : 'chi_square';

/**
 * Contingency analysis with every Prism option: the base tests of `runContingencyAnalysis`, plus
 * the chosen CI methods, one-sided P, NNT, predictive values, likelihood ratios, phi / Cramér's V and
 * pairwise comparisons of rows.
 */
export function runContingencyAnalysisExtended(
  table: readonly (readonly number[])[],
  spec: Omit<ContingencyAnalysisSpec, 'kind'>,
  labels: { rows?: readonly string[]; cols?: readonly string[] } = {},
): ContingencyAnalysisResult {
  const base = runContingencyAnalysis(table, spec);
  const alpha = base.alpha;
  const rows = base.rows;
  const cols = base.cols;
  const is2x2 = rows === 2 && cols === 2;
  const out: ContingencyAnalysisResult = {
    ...base,
    observed: table.map((r) => [...r]),
    rowLabels: Array.from({ length: rows }, (_, i) => labels.rows?.[i]?.trim() || `Row ${i + 1}`),
    colLabels: Array.from({ length: cols }, (_, j) => labels.cols?.[j]?.trim() || `Column ${j + 1}`),
  };
  const warnings: string[] = [];

  if (is2x2 && base.effectSizes) {
    const a = table[0]![0]!;
    const b = table[0]![1]!;
    const c = table[1]![0]!;
    const d = table[1]![1]!;
    const prop = spec.propCiMethod ?? 'wilson';
    const es = { ...base.effectSizes };
    if (spec.rrCiMethod === 'koopman') es.relativeRisk = koopmanRrCI(a, b, c, d, alpha);
    else if ((a === 0 || c === 0 || (b === 0 && d === 0)) && (spec.effects?.relativeRisk ?? true)) {
      warnings.push('A zero cell: the Katz relative risk and its CI add 0.5 to the cells. The Koopman method needs no adjustment.');
    }
    if (spec.diffCiMethod && spec.diffCiMethod !== 'newcombe_wilson') {
      es.attributableRisk = differenceCI(a, b, c, d, spec.diffCiMethod, alpha);
    }
    es.sensitivity = proportionCI(a, a + c, prop, alpha);
    es.specificity = proportionCI(d, b + d, prop, alpha);
    if (spec.effects?.nnt && es.attributableRisk) es.nnt = nntFromDifference(es.attributableRisk);
    if (spec.effects?.diagnostic) {
      es.positivePredictive = proportionCI(a, a + b, prop, alpha);
      es.negativePredictive = proportionCI(d, c + d, prop, alpha);
      // LR+ = sens / (1 − spec), LR− = (1 − sens) / spec; log-method CIs (Simel et al. 1991).
      es.likelihoodRatioPositive = { ...relativeRiskCI(a, c, b, d, alpha), method: 'log' };
      es.likelihoodRatioNegative = { ...relativeRiskCI(c, a, d, b, alpha), method: 'log' };
    }
    out.effectSizes = es;
  }

  if (spec.effects?.phi) {
    const v = cramersV(table);
    if (Number.isFinite(v)) {
      if (is2x2) out.phi = v;
      else out.cramersV = v;
    } else {
      warnings.push(`${is2x2 ? 'Phi' : "Cramér's V"} is undefined when a row or column has no counts.`);
    }
  }

  if (spec.tails === 'one' && is2x2) {
    const two = base.pValue;
    let one = NaN;
    if (spec.method === 'fisher_exact') {
      const f = fisherExact2x2(table[0]![0]!, table[0]![1]!, table[1]![0]!, table[1]![1]!);
      one = Math.min(f.pLess, f.pGreater);
    } else if (Number.isFinite(two)) {
      one = two / 2;
    }
    out.tails = 'one';
    out.pValueTwoSided = two;
    out.pValue = one;
    out.significant = Number.isFinite(one) && one < alpha;
    out.stars = formatSignificanceStars(one);
  } else {
    out.tails = 'two';
  }

  if (spec.pairwiseRows && rows >= 3 && cols >= 2) {
    const test = FAMILY_TEST(spec);
    const pairs: Array<{ rowA: number; rowB: number; pValue: number }> = [];
    for (let i = 0; i < rows; i++) {
      for (let j = i + 1; j < rows; j++) {
        // Columns with no counts in either row carry no information about this pair.
        const keep = Array.from({ length: cols }, (_, k) => k).filter((k) => table[i]![k]! + table[j]![k]! > 0);
        const sub = [keep.map((k) => table[i]![k]!), keep.map((k) => table[j]![k]!)];
        let p = NaN;
        if (keep.length >= 2) {
          p = test === 'fisher_exact' ? fisherExactRxC(sub).pValue : pearsonChiSquare(sub).pValue;
        }
        pairs.push({ rowA: i, rowB: j, pValue: p });
      }
    }
    const correction = spec.pairwiseRows.correction;
    const fdrQ = spec.pairwiseRows.fdrQ ?? alpha;
    const corr = correctFamily(
      pairs.map((x) => x.pValue),
      correction,
      alpha,
      fdrQ,
    );
    out.pairwiseRows = {
      test,
      correction,
      ...(correction === 'bh_fdr' || correction === 'by_fdr' || correction === 'bky_fdr' ? { fdrQ } : {}),
      comparisons: pairs.map((x, k) => ({
        ...x,
        adjustedPValue: corr.adjusted[k]!,
        significant: corr.significant[k]!,
      })),
    };
    if (pairs.some((x) => !Number.isFinite(x.pValue))) {
      warnings.push('Some pairs of rows have counts in fewer than two columns and cannot be compared.');
    }
  }

  if (warnings.length) out.warnings = warnings;
  return out;
}
