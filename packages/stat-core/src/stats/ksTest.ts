/**
 * Two-sample Kolmogorov-Smirnov test, computed the way GraphPad Prism describes it:
 *
 *  - D is the largest vertical distance between the two empirical cumulative distributions.
 *  - Exact P value when C(nA + nB, nA) < 60,000: the fraction of all ways of splitting the pooled
 *    values into groups of nA and nB (group sizes fixed) whose D is >= the observed D. Ties are
 *    handled exactly, because D is only evaluated where the pooled sorted value changes.
 *  - Otherwise the Numerical Recipes approximation (Press et al.) to the Kolmogorov distribution:
 *    P = Q_KS([sqrt(Ne) + 0.12 + 0.11 / sqrt(Ne)] * D), Ne = nA nB / (nA + nB).
 *  - The P value is always two-sided ("many tails"); Prism offers no one-tailed KS test.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { formatSignificanceStars } from '../schema/index.js';
import type { TwoSampleTestResult } from '../schema/types.js';
import { cleanFinite, median } from './descriptive.js';

export interface KsTwoSampleResult {
  nA: number;
  nB: number;
  /** Largest |F_A(x) - F_B(x)|. */
  d: number;
  pValue: number;
  exact: boolean;
}

/** C(n, k) in floating point (exact for the sizes used here). */
function binomial(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  const kk = Math.min(k, n - k);
  let c = 1;
  for (let i = 1; i <= kk; i++) c = (c * (n - kk + i)) / i;
  return Math.round(c);
}

/** Q_KS(lambda) = 2 sum_{j>=1} (-1)^(j-1) exp(-2 j^2 lambda^2), Numerical Recipes `probks`. */
export function kolmogorovQ(lambda: number): number {
  if (!(lambda > 0)) return 1;
  const a2 = -2 * lambda * lambda;
  let fac = 2;
  let sum = 0;
  let termbf = 0;
  for (let j = 1; j <= 100; j++) {
    const term = fac * Math.exp(a2 * j * j);
    sum += term;
    if (Math.abs(term) <= 0.001 * termbf || Math.abs(term) <= 1e-8 * sum) {
      return Math.min(1, Math.max(0, sum));
    }
    fac = -fac;
    termbf = Math.abs(term);
  }
  return 1; // did not converge: lambda is tiny, P ~ 1
}

/**
 * Exact permutation P value: P(D_perm >= D_obs) over all C(N, nA) label assignments of the
 * pooled sorted values. `dScaled` is D * nA * nB (an integer), compared exactly.
 */
function exactPermutationP(sortedPooled: Float64Array, nA: number, nB: number, dScaled: number): number {
  const N = nA + nB;
  // checkpoint[k] (k = 1..N): after k values the cumulative distributions may be compared,
  // i.e. the k-th and (k+1)-th pooled values differ (or k = N).
  const checkpoint = new Uint8Array(N + 1);
  for (let k = 1; k <= N; k++) {
    checkpoint[k] = k === N || sortedPooled[k]! !== sortedPooled[k - 1]! ? 1 : 0;
  }
  // ways[i] = number of label sequences of the first k values with i from A, never reaching D.
  let ways = new Float64Array(nA + 1);
  ways[0] = 1;
  for (let k = 1; k <= N; k++) {
    const next = new Float64Array(nA + 1);
    const iLo = Math.max(0, k - nB);
    const iHi = Math.min(nA, k);
    for (let i = iLo; i <= iHi; i++) {
      let w = 0;
      if (i > 0) w += ways[i - 1]!; // k-th value from A
      if (k - 1 - i >= 0 && k - 1 - i <= nB && i <= nA) w += ways[i]!; // k-th value from B
      if (w !== 0 && checkpoint[k] === 1) {
        const j = k - i;
        if (Math.abs(i * nB - j * nA) >= dScaled) w = 0;
      }
      next[i] = w;
    }
    ways = next;
  }
  const below = ways[nA]!;
  const total = binomial(N, nA);
  return Math.min(1, Math.max(0, 1 - below / total));
}

export function ksTwoSample(
  a: ArrayLike<number | null | undefined>,
  b: ArrayLike<number | null | undefined>,
): KsTwoSampleResult {
  const A = Float64Array.from(cleanFinite(a)).sort();
  const B = Float64Array.from(cleanFinite(b)).sort();
  const nA = A.length;
  const nB = B.length;
  if (nA === 0 || nB === 0) return { nA, nB, d: NaN, pValue: NaN, exact: false };

  // D * nA * nB as an integer: max |i nB - j nA| at the end of each run of tied pooled values.
  let i = 0;
  let j = 0;
  let dScaled = 0;
  while (i < nA || j < nB) {
    const v = i < nA && (j >= nB || A[i]! <= B[j]!) ? A[i]! : B[j]!;
    while (i < nA && A[i]! === v) i++;
    while (j < nB && B[j]! === v) j++;
    dScaled = Math.max(dScaled, Math.abs(i * nB - j * nA));
  }
  const d = dScaled / (nA * nB);

  const exact = binomial(nA + nB, nA) < 60000;
  let pValue: number;
  if (dScaled === 0) {
    pValue = 1;
  } else if (exact) {
    const pooled = new Float64Array(nA + nB);
    pooled.set(A, 0);
    pooled.set(B, nA);
    pooled.sort();
    pValue = exactPermutationP(pooled, nA, nB, dScaled);
  } else {
    const ne = Math.sqrt((nA * nB) / (nA + nB));
    pValue = kolmogorovQ((ne + 0.12 + 0.11 / ne) * d);
  }
  return { nA, nB, d, pValue, exact };
}

/**
 * The KS test as a two-sample analysis result. KS compares whole distributions, so there is no
 * estimate of a difference and no confidence interval (ciLower / ciUpper are NaN); the medians are
 * stored as the group estimates. The P value is two-sided whatever tail was requested.
 */
export function kolmogorovSmirnovTest(
  a: ArrayLike<number | null | undefined>,
  b: ArrayLike<number | null | undefined>,
  options: { alpha?: number; groupAId?: string; groupAName?: string; groupBId?: string; groupBName?: string } = {},
): TwoSampleTestResult {
  const alpha = options.alpha ?? 0.05;
  const groupAId = options.groupAId ?? 'group-a';
  const groupBId = options.groupBId ?? 'group-b';
  const groupAName = options.groupAName ?? groupAId;
  const groupBName = options.groupBName ?? groupBId;
  const ks = ksTwoSample(a, b);
  const medA = ks.nA > 0 ? median(cleanFinite(a)) : NaN;
  const medB = ks.nB > 0 ? median(cleanFinite(b)) : NaN;
  return {
    kind: 'two_sample_test',
    method: 'kolmogorov_smirnov',
    alpha,
    tail: 'two_sided',
    groupAId,
    groupAName,
    groupBId,
    groupBName,
    nA: ks.nA,
    nB: ks.nB,
    estimateA: medA,
    estimateB: medB,
    // Unpaired convention of the other two-sample tests (A - B); Prism reports no difference for KS.
    difference: medA - medB,
    differenceLabel: `Median ${groupAName} - median ${groupBName}`,
    ciLower: NaN,
    ciUpper: NaN,
    statistic: ks.d,
    statisticName: 'D',
    pValue: ks.pValue,
    exact: ks.exact,
    significant: ks.pValue < alpha,
    stars: formatSignificanceStars(ks.pValue),
    effectSize: {},
  };
}
