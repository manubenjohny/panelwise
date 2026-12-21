/**
 * Survival-curve comparison options from Prism's Survival dialog:
 * - "Report both" the log-rank and Gehan-Breslow-Wilcoxon tests (plus the trend test with 3+ groups)
 * - P value for 3+ groups "as Prism 5 and earlier": the classic approximation Σ (O − E)² / E
 *   (and, for the trend test, Peto's approximation with variance Σ w²E − (Σ wE)² / Σ E), which gives
 *   a smaller chi-square than the full-covariance method of SAS, SPSS and R survdiff
 * - Pairwise comparisons of curves with a family correction.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { chi2Sf } from '../math/index.js';
import { formatSignificanceStars } from '../schema/index.js';
import type { SurvivalAnalysisResult, SurvivalAnalysisSpec } from '../schema/types.js';
import { correctFamily, isFdrCorrection } from './familyCorrection.js';
import { compareSurvivalCurves, runSurvivalAnalysis, type SurvivalArmInput } from './survival.js';

type Test = 'log_rank' | 'gehan_breslow_wilcoxon' | 'log_rank_trend';
type TestRow = NonNullable<SurvivalAnalysisResult['tests']>[number];

/**
 * Prism 5's ("conservative") chi-square from observed and expected events per group.
 * Log-rank: Σ (O − E)² / E over groups with E > 0, df = groups − 1.
 * Trend: (Σ w (O − E))² / (Σ w² E − (Σ w E)² / Σ E), df = 1.
 */
export function prism5SurvivalChi2(
  observed: readonly number[],
  expected: readonly number[],
  test: 'log_rank' | 'log_rank_trend',
  scores?: readonly number[],
): { chi2: number; df: number; pValue: number } {
  const K = observed.length;
  if (test === 'log_rank_trend') {
    const w = scores && scores.length === K ? scores : Array.from({ length: K }, (_, i) => i + 1);
    let num = 0;
    let sE = 0;
    let swE = 0;
    let sw2E = 0;
    for (let g = 0; g < K; g++) {
      const e = expected[g]!;
      num += w[g]! * (observed[g]! - e);
      sE += e;
      swE += w[g]! * e;
      sw2E += w[g]! * w[g]! * e;
    }
    const v = sE > 0 ? sw2E - (swE * swE) / sE : 0;
    const chi2 = v > 1e-12 * Math.max(1, sw2E) ? (num * num) / v : 0;
    return { chi2, df: 1, pValue: chi2Sf(chi2, 1) };
  }
  let chi2 = 0;
  let active = 0;
  for (let g = 0; g < K; g++) {
    const e = expected[g]!;
    if (e > 0) {
      active++;
      chi2 += ((observed[g]! - e) * (observed[g]! - e)) / e;
    }
  }
  const df = Math.max(0, active - 1);
  return { chi2, df, pValue: df > 0 ? chi2Sf(chi2, df) : 1 };
}

function testRow(
  arms: readonly SurvivalArmInput[],
  test: Test,
  alpha: number,
  prism5: boolean,
  scores?: readonly number[],
): TestRow {
  const cmp = compareSurvivalCurves(arms, { test, scores, alpha });
  let { chi2, df, pValue } = cmp;
  if (prism5 && arms.length >= 3 && test !== 'gehan_breslow_wilcoxon') {
    ({ chi2, df, pValue } = prism5SurvivalChi2(cmp.observed, cmp.expected, test, scores));
  }
  return {
    test,
    chi2,
    df,
    pValue,
    significant: Number.isFinite(pValue) && pValue < alpha,
    stars: formatSignificanceStars(pValue),
  };
}

/**
 * Survival analysis with every Prism option of the Survival dialog.
 */
export function runSurvivalAnalysisExtended(
  arms: readonly SurvivalArmInput[],
  spec: Omit<SurvivalAnalysisSpec, 'kind'>,
): SurvivalAnalysisResult {
  const base = runSurvivalAnalysis(arms, {
    comparisonTest: spec.comparisonTest,
    ciType: spec.ciType,
    alpha: spec.alpha,
    riskTableTimes: spec.riskTableTimes,
    trendScores: spec.trendScores,
  });
  const out: SurvivalAnalysisResult = { ...base };
  const K = arms.length;
  if (K < 2) return out;
  const alpha = base.alpha;
  const test = base.comparisonTest;
  const prism5 = spec.multiGroupPMethod === 'prism5';
  const scores = spec.trendScores;

  if (K >= 3) {
    out.multiGroupPMethod = prism5 ? 'prism5' : 'sas_spss';
    if (prism5 && base.comparison && test !== 'gehan_breslow_wilcoxon') {
      const row = testRow(arms, test, alpha, true, scores);
      out.comparison = { ...base.comparison, chi2: row.chi2, df: row.df, pValue: row.pValue, significant: row.significant, stars: row.stars };
    }
  }

  const lr = compareSurvivalCurves(arms, { test: 'log_rank', alpha });
  out.observedExpected = arms.map((a, g) => ({ armId: a.id, observed: lr.observed[g]!, expected: lr.expected[g]! }));

  if (spec.reportBothTests) {
    const tests: TestRow[] = [testRow(arms, 'log_rank', alpha, prism5), testRow(arms, 'gehan_breslow_wilcoxon', alpha, prism5)];
    if (K >= 3) tests.push(testRow(arms, 'log_rank_trend', alpha, prism5, scores));
    out.tests = tests;
  }

  if (spec.pairwise && K >= 3) {
    const pairTest = test === 'gehan_breslow_wilcoxon' ? 'gehan_breslow_wilcoxon' : 'log_rank';
    const pairs: Array<{ armAId: string; armBId: string; chi2: number; pValue: number }> = [];
    for (let i = 0; i < K; i++) {
      for (let j = i + 1; j < K; j++) {
        const cmp = compareSurvivalCurves([arms[i]!, arms[j]!], { test: pairTest, alpha });
        pairs.push({ armAId: arms[i]!.id, armBId: arms[j]!.id, chi2: cmp.chi2, pValue: cmp.df > 0 ? cmp.pValue : NaN });
      }
    }
    const correction = spec.pairwise.correction;
    const fdrQ = spec.pairwise.fdrQ ?? alpha;
    const corr = correctFamily(
      pairs.map((p) => p.pValue),
      correction,
      alpha,
      fdrQ,
    );
    out.pairwise = {
      test: pairTest,
      correction,
      ...(isFdrCorrection(correction) ? { fdrQ } : {}),
      comparisons: pairs.map((p, k) => ({ ...p, adjustedPValue: corr.adjusted[k]!, significant: corr.significant[k]! })),
    };
  }
  return out;
}
