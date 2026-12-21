/**
 * Pure-TypeScript Biostatistics Inference Engine Barrel Export
 * (Zero DOM, Zero Node Builtins).
 */

export * from './descriptive.js';
export * from './assumptions.js';
export * from './outliers.js';
export * from './multipleTTests.js';
export * from './ttest.js';
export * from './nonparametric.js';
export * from './posthoc.js';
export * from './anova.js';
export * from './reml.js';
export * from './nested.js';
export * from './nestedExtras.js';
export * from './oneWayExtras.js';
export * from './ksTest.js';
export * from './tTestExtras.js';
export * from './contingency.js';
export * from './roc.js';
export * from './columnStatsExtra.js';
export * from './normalityExtra.js';
export * from './outliersExtra.js';
export * from './oneSampleRatio.js';
export * from './rocExtra.js';
export * from './survival.js';
export * from './multivariate.js';
export * from './familyCorrection.js';
export * from './contingencyEffects.js';
export * from './survivalCompare.js';
export * from './correlationOptions.js';
export * from './pcaExtended.js';

import type {
  OneSampleTestResult,
  OneSampleTestSpec,
  TwoSampleTestResult,
  TwoSampleTestSpec,
} from '../schema/types.js';
import type { NamedNumericGroup } from './descriptive.js';
import {
  mannWhitneyU,
  runOneSampleWilcoxon,
  wilcoxonSignedRank,
} from './nonparametric.js';
import { runOneSampleRatioTTests } from './oneSampleRatio.js';
import { kolmogorovSmirnovTest } from './ksTest.js';
import {
  pairedTTest,
  ratioPairedTTest,
  runOneSampleTTests,
  studentTTest,
  welchTTest,
} from './ttest.js';

/**
 * Convenience dispatcher for all 1-sample test specs (`one_sample_t`, `wilcoxon_signed_rank`).
 */
export function runOneSampleTest(
  groups: readonly NamedNumericGroup[],
  spec: Omit<OneSampleTestSpec, 'kind'>,
): OneSampleTestResult {
  if (spec.method === 'wilcoxon_signed_rank') {
    return runOneSampleWilcoxon(groups, spec.hypotheticalMean, {
      alpha: spec.alpha,
      tail: spec.tail,
      continuityCorrection: spec.continuityCorrection,
      zeroHandling: spec.zeroHandling,
    });
  }
  if (spec.method === 'one_sample_ratio_t') {
    return runOneSampleRatioTTests(groups, spec.hypotheticalMean, { alpha: spec.alpha, tail: spec.tail });
  }
  return runOneSampleTTests(groups, spec.hypotheticalMean, {
    alpha: spec.alpha,
    tail: spec.tail,
  });
}

/**
 * Convenience dispatcher for all 6 two-sample test specs
 * (`student_t`, `welch_t`, `paired_t`, `ratio_paired_t`, `mann_whitney`, `wilcoxon_signed_rank`).
 */
export function runTwoSampleTest(
  groupA: NamedNumericGroup,
  groupB: NamedNumericGroup,
  spec: Omit<TwoSampleTestSpec, 'kind'>,
): TwoSampleTestResult {
  const shared = {
    alpha: spec.alpha,
    tail: spec.tail,
    groupAId: groupA.id,
    groupAName: groupA.name,
    groupBId: groupB.id,
    groupBName: groupB.name,
  };

  switch (spec.method) {
    case 'student_t':
      return studentTTest(groupA.values, groupB.values, shared);
    case 'welch_t':
      return welchTTest(groupA.values, groupB.values, shared);
    case 'paired_t':
      return pairedTTest(groupA.values, groupB.values, shared);
    case 'ratio_paired_t':
      return ratioPairedTTest(groupA.values, groupB.values, shared);
    case 'mann_whitney':
      return mannWhitneyU(groupA.values, groupB.values, {
        ...shared,
        continuityCorrection: spec.continuityCorrection,
      });
    case 'wilcoxon_signed_rank':
      return wilcoxonSignedRank(groupA.values, groupB.values, {
        ...shared,
        continuityCorrection: spec.continuityCorrection,
        zeroHandling: spec.zeroHandling,
      });
    case 'kolmogorov_smirnov':
      return kolmogorovSmirnovTest(groupA.values, groupB.values, shared);
  }
}
