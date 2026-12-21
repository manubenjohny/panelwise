/**
 * Prism "Descriptive statistics" extras:
 * - Percentiles by Prism's method (Hyndman & Fan definition 6: rank = p(n + 1), linear
 *   interpolation, ranks below 1 / above n clamp to the minimum / maximum)
 * - Harmonic and quadratic means with confidence intervals (Prism: t CI of the mean of the
 *   reciprocals / squares, back-transformed)
 * - Confidence interval of the geometric mean (t CI of the mean of the logs, back-transformed)
 * - Confidence interval of the median (Zar's binomial method; the interval runs between two data
 *   values, and the actual confidence level achieved is reported)
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { binomialCdf, tQuantile, welfordMeanM2 } from '../math/index.js';
import type { DescriptiveAnalysisResult, DescriptiveSummary } from '../schema/types.js';
import { cleanFinite, runDescriptiveAnalysis, sortedCopy, type NamedNumericGroup } from './descriptive.js';

/**
 * Percentile as Prism computes it (Hyndman & Fan type 6; numpy method="weibull"; Excel
 * PERCENTILE.EXC inside its domain). `sorted` must be ascending; `p` in [0, 1].
 */
export function prismPercentile(sorted: ArrayLike<number>, p: number): number {
  const n = sorted.length;
  if (n === 0 || !(p >= 0 && p <= 1)) return NaN;
  const rank = p * (n + 1);
  if (rank <= 1) return sorted[0]!;
  if (rank >= n) return sorted[n - 1]!;
  const lo = Math.floor(rank);
  const frac = rank - lo;
  return sorted[lo - 1]! + frac * (sorted[lo]! - sorted[lo - 1]!);
}

/** Two-sided t confidence interval of a mean (null bounds when n < 2). */
function tMeanCi(values: ArrayLike<number>, level: number): { mean: number; lower: number | null; upper: number | null } {
  const { n, mean, m2 } = welfordMeanM2(values);
  if (n < 2) return { mean: n === 1 ? mean : NaN, lower: null, upper: null };
  const se = Math.sqrt(m2 / (n - 1) / n);
  const half = tQuantile(1 - (1 - level) / 2, n - 1) * se;
  return { mean, lower: mean - half, upper: mean + half };
}

export interface MeanWithCi {
  value: number | null;
  ciLower: number | null;
  ciUpper: number | null;
}

/** Geometric mean with its CI (all values must be positive). */
export function geometricMeanCi(values: ArrayLike<number>, level = 0.95): MeanWithCi {
  const x = cleanFinite(values);
  if (x.length === 0 || x.some((v) => v <= 0)) return { value: null, ciLower: null, ciUpper: null };
  const logs = x.map((v) => Math.log(v));
  const ci = tMeanCi(logs, level);
  return {
    value: Math.exp(ci.mean),
    ciLower: ci.lower === null ? null : Math.exp(ci.lower),
    ciUpper: ci.upper === null ? null : Math.exp(ci.upper),
  };
}

/**
 * Harmonic mean = 1 / mean(1/x), with the CI back-transformed from the t CI of the mean of the
 * reciprocals (all values must be positive). When that CI reaches zero or below, the upper limit is
 * unbounded and reported as null.
 */
export function harmonicMeanCi(values: ArrayLike<number>, level = 0.95): MeanWithCi {
  const x = cleanFinite(values);
  if (x.length === 0 || x.some((v) => v <= 0)) return { value: null, ciLower: null, ciUpper: null };
  const ci = tMeanCi(x.map((v) => 1 / v), level);
  return {
    value: 1 / ci.mean,
    ciLower: ci.upper === null ? null : 1 / ci.upper,
    ciUpper: ci.lower === null || ci.lower <= 0 ? null : 1 / ci.lower,
  };
}

/**
 * Quadratic mean (root mean square) = sqrt(mean(x²)), with the CI back-transformed from the t CI of
 * the mean of the squares. A negative lower limit of that CI has no square root: reported as null.
 */
export function quadraticMeanCi(values: ArrayLike<number>, level = 0.95): MeanWithCi {
  const x = cleanFinite(values);
  if (x.length === 0) return { value: null, ciLower: null, ciUpper: null };
  const ci = tMeanCi(x.map((v) => v * v), level);
  return {
    value: Math.sqrt(ci.mean),
    ciLower: ci.lower === null || ci.lower < 0 ? null : Math.sqrt(ci.lower),
    ciUpper: ci.upper === null ? null : Math.sqrt(ci.upper),
  };
}

export interface MedianCi {
  ciLower: number | null;
  ciUpper: number | null;
  /** The confidence level actually achieved (a rank-based interval rarely hits the requested level). */
  actualLevel: number | null;
}

/**
 * CI of the median by Zar's binomial method (Biostatistical Analysis, pp. 548–549), as Prism:
 * the limits are the i-th smallest and i-th largest values, with i the largest rank whose
 * coverage 1 − 2·P(B ≤ i − 1), B ~ Binomial(n, ½), is at least the requested level. When even
 * i = 1 falls short (small n), Prism uses the minimum and maximum and reports the lower level.
 */
export function medianCi(values: ArrayLike<number>, level = 0.95): MedianCi {
  const sorted = sortedCopy(cleanFinite(values));
  const n = sorted.length;
  if (n < 2) return { ciLower: null, ciUpper: null, actualLevel: null };
  const coverage = (i: number) => 1 - 2 * binomialCdf(i - 1, n, 0.5);
  let rank = 1;
  for (let i = 2; i <= Math.floor((n + 1) / 2); i++) {
    if (coverage(i) >= level - 1e-12) rank = i;
    else break;
  }
  return { ciLower: sorted[rank - 1]!, ciUpper: sorted[n - rank]!, actualLevel: coverage(rank) };
}

/** The extra DescriptiveSummary fields for one sample. */
export function prismDescriptiveExtras(values: ArrayLike<number | null | undefined>, ciLevel = 0.95): Partial<DescriptiveSummary> {
  const x = cleanFinite(values);
  const sorted = sortedCopy(x);
  const n = sorted.length;
  const q1 = prismPercentile(sorted, 0.25);
  const q3 = prismPercentile(sorted, 0.75);
  const geo = geometricMeanCi(x, ciLevel);
  const harm = harmonicMeanCi(x, ciLevel);
  const quad = quadraticMeanCi(x, ciLevel);
  const med = medianCi(x, ciLevel);
  return {
    q1,
    q3,
    iqr: q3 - q1,
    p10: n > 0 ? prismPercentile(sorted, 0.1) : null,
    p90: n > 0 ? prismPercentile(sorted, 0.9) : null,
    geometricCiLower: geo.ciLower,
    geometricCiUpper: geo.ciUpper,
    harmonicMean: harm.value,
    harmonicCiLower: harm.ciLower,
    harmonicCiUpper: harm.ciUpper,
    quadraticMean: quad.value,
    quadraticCiLower: quad.ciLower,
    quadraticCiUpper: quad.ciUpper,
    medianCiLower: med.ciLower,
    medianCiUpper: med.ciUpper,
    medianCiLevel: med.actualLevel,
  };
}

/**
 * The Descriptive Statistics analysis as Prism reports it: the standard summary plus the extras
 * above, with quartiles (and IQR) by Prism's percentile method.
 */
export function runPrismDescriptiveAnalysis(
  groups: readonly NamedNumericGroup[],
  options: { alpha?: number; ciLevel?: number } = {},
): DescriptiveAnalysisResult {
  const base = runDescriptiveAnalysis(groups, options);
  return {
    ...base,
    groups: base.groups.map((s, i) => (s.n > 0 ? { ...s, ...prismDescriptiveExtras(groups[i]!.values, base.ciLevel) } : s)),
  };
}
