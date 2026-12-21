/**
 * Iterative Grubbs' outlier test (Prism's "Iterative Grubbs'"): Grubbs' two-sided test is
 * repeated, at the same alpha, after removing each value it identifies, until no further outlier
 * is found or fewer than three values remain.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { OutliersAnalysisResult, OutliersGroupResult } from '../schema/types.js';
import type { NamedNumericGroup } from './descriptive.js';
import { grubbsTest, runOutliersAnalysis } from './outliers.js';

export interface IterativeGrubbsStep {
  /** Index into the input array. */
  index: number;
  value: number;
  g: number;
  pValue: number;
  isOutlier: boolean;
}

/**
 * Every Grubbs' step: the outliers in the order removed, then the last candidate tested (not an
 * outlier) if any.
 */
export function iterativeGrubbs(values: ArrayLike<number | null | undefined>, alpha = 0.05): IterativeGrubbsStep[] {
  const remaining: Array<number | null> = Array.from(values, (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
  const steps: IterativeGrubbsStep[] = [];
  for (;;) {
    const finite = remaining.filter((v) => v !== null).length;
    if (finite < 3) break;
    const res = grubbsTest(remaining, alpha);
    if (res.outlierIndex < 0) break;
    steps.push({ index: res.outlierIndex, value: res.outlierValue, g: res.g, pValue: res.pValue, isOutlier: res.isOutlier });
    if (!res.isOutlier) break;
    remaining[res.outlierIndex] = null;
  }
  return steps;
}

/** runOutliersAnalysis, plus method 'iterative_grubbs'. */
export function runOutliersAnalysisExtended(
  groups: readonly NamedNumericGroup[],
  options: { method: 'rout' | 'grubbs' | 'iterative_grubbs'; qPercent?: number; alpha?: number },
): OutliersAnalysisResult {
  if (options.method !== 'iterative_grubbs') {
    return runOutliersAnalysis(groups, { ...options, method: options.method });
  }
  const alpha = options.alpha ?? 0.05;
  const perGroup: OutliersGroupResult[] = groups.map((g) => {
    // Indices refer to the group's finite values, as runOutliersAnalysis reports them.
    const rowMap: number[] = [];
    const vals: number[] = [];
    for (let r = 0; r < g.values.length; r++) {
      const v = g.values[r];
      if (typeof v === 'number' && Number.isFinite(v)) {
        rowMap.push(r);
        vals.push(v);
      }
    }
    return {
      groupId: g.id,
      groupName: g.name,
      n: vals.length,
      detected: iterativeGrubbs(vals, alpha).map((s) => ({
        rowIndex: rowMap[s.index]!,
        subcolumnIndex: 0,
        value: s.value,
        score: s.g,
        pValue: s.pValue,
        flagged: s.isOutlier,
      })),
    };
  });
  return { kind: 'outliers', method: 'iterative_grubbs', alpha, perGroup };
}
