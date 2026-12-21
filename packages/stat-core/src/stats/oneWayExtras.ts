/**
 * Prism one-way ANOVA extras that sit beside the main test:
 *
 *  - Test for linear trend between column mean and column order (Altman 1991 pp. 212-213;
 *    Sheskin 2011 pp. 940-952). Columns are coded 1, 2, 3, ...; SS_linear is the regression SS of
 *    the values on that code (identical to the first line of R `anova(lm(y ~ x + factor(g)))`), the
 *    rest of the between-columns SS is the nonlinear (departure from linearity) component, and both
 *    are tested against the ANOVA's residual (or, for repeated measures, its RM error) mean square.
 *    The slope is the unweighted regression of the column means on column number.
 *  - Brown-Forsythe (median-centred Levene) and Bartlett tests for equal SDs.
 *  - The Welch and Brown-Forsythe unequal-variance ANOVAs reported together.
 *  - Residuals as Prism defines them for each one-way design.
 *  - Repeated-measures multiple comparisons without assuming sphericity: each comparison uses only
 *    the two columns compared (a paired t on their differences) with n - 1 df (Prism FAQ 1609).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { fSf } from '../math/index.js';
import { formatSignificanceStars } from '../schema/index.js';
import type {
  LinearTrendComponent,
  LinearTrendResult,
  OmnibusFTest,
  OneWayAnovaResult,
  PostHocResult,
  PostHocSpec,
} from '../schema/types.js';
import { brownForsytheOneWayAnova, welchOneWayAnova } from './anova.js';
import { bartlettTest, leveneTest } from './assumptions.js';
import { cleanFinite, median, type NamedNumericGroup } from './descriptive.js';
import { runPostHoc, type GroupStatsInput } from './posthoc.js';

export type EqualSdTestsResult = NonNullable<OneWayAnovaResult['equalSdTests']>;

function component(ss: number, df: number, msErr: number, dfErr: number, ssTotal: number, alpha: number): LinearTrendComponent {
  const ms = ss / df;
  const f = msErr > 0 ? ms / msErr : ms === 0 ? 0 : Infinity;
  const pValue = Number.isFinite(f) ? fSf(f, df, dfErr) : f === Infinity ? 0 : 1;
  return {
    ss,
    df,
    ms,
    f,
    dfDen: dfErr,
    pValue,
    rSquared: ssTotal > 0 ? ss / ssTotal : NaN,
    significant: pValue < alpha,
    stars: formatSignificanceStars(pValue),
  };
}

function trendFromMeans(
  means: readonly number[],
  ns: readonly number[],
  ssBetween: number,
  msErr: number,
  dfErr: number,
  ssErr: number,
  ssTotal: number,
  dfTotal: number,
  repeatedMeasures: boolean,
  alpha: number,
): LinearTrendResult {
  const k = means.length;
  const N = ns.reduce((a, b) => a + b, 0);
  const xs = means.map((_, j) => j + 1);
  const grand = means.reduce((a, m, j) => a + ns[j]! * m, 0) / N;
  const xBarW = xs.reduce((a, x, j) => a + ns[j]! * x, 0) / N;
  let sxy = 0;
  let sxx = 0;
  for (let j = 0; j < k; j++) {
    sxy += ns[j]! * (xs[j]! - xBarW) * (means[j]! - grand);
    sxx += ns[j]! * (xs[j]! - xBarW) * (xs[j]! - xBarW);
  }
  const ssLin = sxx > 0 ? (sxy * sxy) / sxx : 0;

  const xBar = (k + 1) / 2;
  const mBar = means.reduce((a, b) => a + b, 0) / k;
  let num = 0;
  let den = 0;
  for (let j = 0; j < k; j++) {
    num += (xs[j]! - xBar) * (means[j]! - mBar);
    den += (xs[j]! - xBar) * (xs[j]! - xBar);
  }
  const slope = den > 0 ? num / den : NaN;

  const linear = component(ssLin, 1, msErr, dfErr, ssTotal, alpha);
  const nonlinear =
    k >= 3 ? component(Math.max(0, ssBetween - ssLin), k - 2, msErr, dfErr, ssTotal, alpha) : undefined;
  return {
    repeatedMeasures,
    slope,
    rSquared: linear.rSquared,
    alertingRSquared: ssBetween > 0 ? ssLin / ssBetween : NaN,
    linear,
    nonlinear,
    residual: { ss: ssErr, df: dfErr, ms: msErr },
    total: { ss: ssTotal, df: dfTotal },
  };
}

/** Test for linear trend after ordinary one-way ANOVA. Empty columns are skipped (not coded). */
export function linearTrendTest(
  groups: ReadonlyArray<ArrayLike<number | null | undefined>>,
  alpha = 0.05,
): LinearTrendResult {
  const cols = groups.map((g) => Array.from(cleanFinite(g))).filter((g) => g.length > 0);
  const ns = cols.map((c) => c.length);
  const means = cols.map((c) => c.reduce((a, b) => a + b, 0) / c.length);
  const N = ns.reduce((a, b) => a + b, 0);
  const grand = cols.reduce((a, c) => a + c.reduce((s, v) => s + v, 0), 0) / N;
  let ssBetween = 0;
  let ssWithin = 0;
  cols.forEach((c, j) => {
    ssBetween += ns[j]! * (means[j]! - grand) ** 2;
    for (const v of c) ssWithin += (v - means[j]!) ** 2;
  });
  const dfW = N - cols.length;
  return trendFromMeans(
    means,
    ns,
    ssBetween,
    dfW > 0 ? ssWithin / dfW : NaN,
    dfW,
    ssWithin,
    ssBetween + ssWithin,
    N - 1,
    false,
    alpha,
  );
}

/** Rows with a value in every column (the rows repeated-measures ANOVA analyzes). */
export function completeRows(matrix: ReadonlyArray<ReadonlyArray<number | null | undefined>>): number[][] {
  const k = matrix.length > 0 ? matrix[0]!.length : 0;
  const rows: number[][] = [];
  for (const row of matrix) {
    if (row.length !== k) continue;
    if (row.every((v) => typeof v === 'number' && Number.isFinite(v))) rows.push(row as number[]);
  }
  return rows;
}

/** Test for linear trend after repeated-measures one-way ANOVA (error = RM residual). */
export function linearTrendTestRm(
  matrix: ReadonlyArray<ReadonlyArray<number | null | undefined>>,
  alpha = 0.05,
): LinearTrendResult {
  const rows = completeRows(matrix);
  const n = rows.length;
  const k = n > 0 ? rows[0]!.length : 0;
  const colMeans = Array.from({ length: k }, (_, j) => rows.reduce((a, r) => a + r[j]!, 0) / n);
  const rowMeans = rows.map((r) => r.reduce((a, b) => a + b, 0) / k);
  const grand = colMeans.reduce((a, b) => a + b, 0) / k;
  let ssCol = 0;
  for (const m of colMeans) ssCol += n * (m - grand) ** 2;
  let ssErr = 0;
  let ssTotal = 0;
  rows.forEach((r, i) => {
    r.forEach((v, j) => {
      ssErr += (v - rowMeans[i]! - colMeans[j]! + grand) ** 2;
      ssTotal += (v - grand) ** 2;
    });
  });
  const dfErr = (n - 1) * (k - 1);
  return trendFromMeans(
    colMeans,
    colMeans.map(() => n),
    ssCol,
    dfErr > 0 ? ssErr / dfErr : NaN,
    dfErr,
    ssErr,
    ssTotal,
    n * k - 1,
    true,
    alpha,
  );
}

/** "Are the SDs equal?": Brown-Forsythe (|value - group median|) and Bartlett's (corrected) tests. */
export function equalSdTests(
  groups: ReadonlyArray<ArrayLike<number | null | undefined>>,
  alpha = 0.05,
): EqualSdTestsResult {
  const clean = groups.map((g) => cleanFinite(g)).filter((g) => g.length > 0);
  const bf = leveneTest(clean, 'median', alpha);
  const ba = bartlettTest(clean, alpha);
  return {
    brownForsythe: {
      statistic: bf.f,
      df1: bf.df1,
      df2: bf.df2,
      pValue: bf.pValue,
      significant: bf.pValue < alpha,
      stars: formatSignificanceStars(bf.pValue),
    },
    bartlett: {
      statistic: ba.chi2,
      df: ba.df,
      pValue: ba.pValue,
      significant: ba.pValue < alpha,
      stars: formatSignificanceStars(ba.pValue),
    },
  };
}

/** Prism reports both tests when SDs are not assumed equal. */
export function welchAndBrownForsythe(
  groups: readonly NamedNumericGroup[],
  alpha = 0.05,
): { welch: OmnibusFTest; brownForsythe: OmnibusFTest } {
  const pick = (r: ReturnType<typeof welchOneWayAnova>): OmnibusFTest => ({
    statistic: r.omnibus.statistic,
    df1: r.omnibus.df1,
    df2: r.omnibus.df2 ?? NaN,
    pValue: r.omnibus.pValue,
    significant: r.omnibus.pValue < alpha,
    stars: formatSignificanceStars(r.omnibus.pValue),
  });
  return {
    welch: pick(welchOneWayAnova(groups, { alpha })),
    brownForsythe: pick(brownForsytheOneWayAnova(groups, { alpha })),
  };
}

/** Residual = value - group mean (ANOVA, Welch, Brown-Forsythe) or - group median (Kruskal-Wallis). */
export function groupResiduals(
  groups: ReadonlyArray<ArrayLike<number | null | undefined>>,
  centre: 'mean' | 'median',
): { y: number[]; r: number[] } {
  const y: number[] = [];
  const r: number[] = [];
  for (const g of groups) {
    const vals = Array.from(cleanFinite(g));
    if (vals.length === 0) continue;
    const c = centre === 'median' ? median(vals) : vals.reduce((a, b) => a + b, 0) / vals.length;
    for (const v of vals) {
      y.push(v);
      r.push(v - c);
    }
  }
  return { y, r };
}

/**
 * Repeated measures: predicted = column mean + row mean - grand mean (RM ANOVA), or the same with
 * medians (Friedman). Complete rows only, as the tests analyze.
 */
export function rmResiduals(
  matrix: ReadonlyArray<ReadonlyArray<number | null | undefined>>,
  centre: 'mean' | 'median',
): { y: number[]; r: number[] } {
  const rows = completeRows(matrix);
  const n = rows.length;
  const k = n > 0 ? rows[0]!.length : 0;
  const stat = (v: number[]): number =>
    centre === 'median' ? median(v) : v.reduce((a, b) => a + b, 0) / v.length;
  const colC = Array.from({ length: k }, (_, j) => stat(rows.map((r) => r[j]!)));
  const rowC = rows.map((r) => stat([...r]));
  const grand = stat(rows.flat());
  const y: number[] = [];
  const r: number[] = [];
  rows.forEach((row, i) => {
    row.forEach((v, j) => {
      y.push(v);
      r.push(v - (colC[j]! + rowC[i]! - grand));
    });
  });
  return { y, r };
}

/**
 * Conditional residuals of the one-way mixed-effects model y = mu_j + u_subject + e:
 * predicted = mu_j + BLUP(u_s), BLUP(u_s) = s_u² / (s_e² + m_s s_u²) * sum_j (y_sj - mu_j).
 */
export function mixedConditionalResiduals(
  obs: ReadonlyArray<{ y: number; subject: string; condition: string }>,
  conditionMeans: ReadonlyMap<string, number>,
  varSubject: number,
  varResidual: number,
): { y: number[]; r: number[] } {
  const bySubj = new Map<string, { sum: number; m: number }>();
  for (const o of obs) {
    const mu = conditionMeans.get(o.condition);
    if (mu === undefined) continue;
    const acc = bySubj.get(o.subject) ?? { sum: 0, m: 0 };
    acc.sum += o.y - mu;
    acc.m += 1;
    bySubj.set(o.subject, acc);
  }
  const y: number[] = [];
  const r: number[] = [];
  for (const o of obs) {
    const mu = conditionMeans.get(o.condition);
    if (mu === undefined) continue;
    const acc = bySubj.get(o.subject)!;
    const denom = varResidual + acc.m * varSubject;
    const u = denom > 0 ? (varSubject / denom) * acc.sum : 0;
    y.push(o.y);
    r.push(o.y - (mu + u));
  }
  return { y, r };
}

/**
 * Repeated-measures multiple comparisons when sphericity is not assumed: the SE of each
 * difference comes from the two columns compared only (SD of the paired differences / sqrt(n)) and
 * each comparison has n - 1 df; the chosen correction is then applied as usual.
 */
export function rmPostHocWithoutSphericity(
  matrix: ReadonlyArray<ReadonlyArray<number | null | undefined>>,
  conditionIds: readonly string[],
  conditionNames: readonly string[],
  spec: PostHocSpec,
  alpha = 0.05,
): PostHocResult {
  const rows = completeRows(matrix);
  const n = rows.length;
  const k = conditionIds.length;
  const means = Array.from({ length: k }, (_, j) => rows.reduce((a, r) => a + r[j]!, 0) / n);
  const cov: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (_, j) => {
      let s = 0;
      for (const r of rows) s += (r[i]! - means[i]!) * (r[j]! - means[j]!);
      return n > 1 ? s / (n - 1) / n : NaN;
    }),
  );
  const stats: GroupStatsInput[] = conditionIds.map((id, j) => ({
    id,
    name: conditionNames[j] ?? id,
    n,
    mean: means[j]!,
    variance: n > 1 ? cov[j]![j]! * n : NaN,
  }));
  return runPostHoc(
    stats,
    { ...spec, alpha: spec.alpha ?? alpha },
    {
      // Only the covariance matrix and per-pair df are used; MS here is a finite placeholder.
      msError: stats.reduce((a, s) => a + s.variance, 0) / Math.max(1, k),
      dfError: n - 1,
      covMatrix: cov,
      pairDf: () => n - 1,
    },
  );
}
