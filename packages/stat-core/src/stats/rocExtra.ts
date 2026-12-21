/**
 * Clopper-Pearson ("exact") confidence intervals of a proportion, and their use for the
 * sensitivity and specificity at every cutoff of a ROC curve.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { betaQuantile } from '../math/index.js';
import type { RocAnalysisResult } from '../schema/types.js';

/** Clopper-Pearson CI of x successes out of n (matches R binom.test()$conf.int). */
export function clopperPearsonCI(x: number, n: number, alpha = 0.05): { proportion: number; ciLower: number; ciUpper: number } {
  if (!(n > 0)) return { proportion: NaN, ciLower: NaN, ciUpper: NaN };
  const k = Math.round(x);
  return {
    proportion: k / n,
    ciLower: k <= 0 ? 0 : betaQuantile(alpha / 2, k, n - k + 1),
    ciUpper: k >= n ? 1 : betaQuantile(1 - alpha / 2, k + 1, n - k),
  };
}

/**
 * Recompute the sensitivity and specificity CIs of every ROC point (and record the method) with
 * Clopper-Pearson intervals. Counts are recovered exactly from the proportions and group sizes.
 */
export function withClopperPearsonRocCis(result: RocAnalysisResult): RocAnalysisResult {
  const alpha = result.alpha;
  return {
    ...result,
    proportionCi: 'clopper_pearson',
    curves: result.curves.map((c) => ({
      ...c,
      points: c.points.map((pt) => {
        const sens = clopperPearsonCI(pt.sensitivity * c.nCase, c.nCase, alpha);
        const spec = clopperPearsonCI(pt.specificity * c.nControl, c.nControl, alpha);
        return {
          ...pt,
          sensCiLower: sens.ciLower,
          sensCiUpper: sens.ciUpper,
          specCiLower: spec.ciLower,
          specCiUpper: spec.ciUpper,
        };
      }),
    })),
  };
}
