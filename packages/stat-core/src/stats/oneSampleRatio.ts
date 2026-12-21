/**
 * One sample ratio t test (Prism): compares the geometric mean of a sample with a hypothetical
 * geometric mean, as a one sample t test on the logarithms. Reports the geometric mean, the
 * ratio of the geometric mean to the hypothetical value, and their confidence intervals.
 * The log base does not affect t, df, P or the back-transformed results.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { tCdf, tQuantile, tSf, tTwoSidedP, welfordMeanM2 } from '../math/index.js';
import { formatSignificanceStars } from '../schema/index.js';
import type { OneSampleGroupResult, OneSampleTestResult, TailDirection } from '../schema/types.js';
import { cleanFinite, type NamedNumericGroup } from './descriptive.js';

export function oneSampleRatioTTest(
  values: ArrayLike<number | null | undefined>,
  hypothetical: number,
  options: { alpha?: number; tail?: TailDirection; groupId?: string; groupName?: string } = {},
): OneSampleGroupResult {
  const alpha = options.alpha ?? 0.05;
  const tail = options.tail ?? 'two_sided';
  const groupId = options.groupId ?? 'group-1';
  const groupName = options.groupName ?? groupId;
  const x = cleanFinite(values);
  const n = x.length;
  const empty: OneSampleGroupResult = {
    groupId,
    groupName,
    n,
    hypotheticalMean: hypothetical,
    sampleEstimate: NaN,
    difference: NaN,
    ciLower: NaN,
    ciUpper: NaN,
    statistic: NaN,
    statisticName: 't',
    df: n - 1,
    pValue: NaN,
    effectSize: {},
    significant: false,
    stars: 'ns',
  };
  if (n < 2 || !(hypothetical > 0) || x.some((v) => v <= 0)) return empty;

  const logs = x.map((v) => Math.log(v));
  const { mean, m2 } = welfordMeanM2(logs);
  const df = n - 1;
  const sd = Math.sqrt(m2 / df);
  const se = sd / Math.sqrt(n);
  const diff = mean - Math.log(hypothetical);

  let t: number;
  let pValue: number;
  if (se === 0) {
    t = diff === 0 ? 0 : Math.sign(diff) * Infinity;
    pValue = diff === 0 ? 1 : tail === 'two_sided' ? 0 : (tail === 'greater') === diff > 0 ? 0 : 1;
  } else {
    t = diff / se;
    pValue = tail === 'two_sided' ? tTwoSidedP(t, df) : tail === 'greater' ? tSf(t, df) : tCdf(t, df);
  }

  let lo: number;
  let hi: number;
  if (tail === 'two_sided') {
    const crit = tQuantile(1 - alpha / 2, df);
    lo = mean - crit * se;
    hi = mean + crit * se;
  } else {
    const crit = tQuantile(1 - alpha, df);
    lo = tail === 'greater' ? mean - crit * se : -Infinity;
    hi = tail === 'greater' ? Infinity : mean + crit * se;
  }
  const geometricMean = Math.exp(mean);
  const d = sd > 0 ? diff / sd : diff === 0 ? 0 : Math.sign(diff) * Infinity;

  return {
    groupId,
    groupName,
    n,
    hypotheticalMean: hypothetical,
    sampleEstimate: geometricMean,
    difference: geometricMean - hypothetical,
    ciLower: Math.exp(lo),
    ciUpper: Math.exp(hi),
    statistic: t,
    statisticName: 't',
    df,
    pValue,
    effectSize: { cohensD: d },
    significant: pValue < alpha,
    stars: formatSignificanceStars(pValue),
    geometricSdFactor: Math.exp(sd),
    ratio: geometricMean / hypothetical,
    ratioCiLower: Math.exp(lo) / hypothetical,
    ratioCiUpper: Math.exp(hi) / hypothetical,
  };
}

export function runOneSampleRatioTTests(
  groups: readonly NamedNumericGroup[],
  hypothetical: number,
  options: { alpha?: number; tail?: TailDirection } = {},
): OneSampleTestResult {
  const alpha = options.alpha ?? 0.05;
  const tail = options.tail ?? 'two_sided';
  return {
    kind: 'one_sample_test',
    method: 'one_sample_ratio_t',
    alpha,
    tail,
    results: groups.map((g) => oneSampleRatioTTest(g.values, hypothetical, { alpha, tail, groupId: g.id, groupName: g.name })),
  };
}
