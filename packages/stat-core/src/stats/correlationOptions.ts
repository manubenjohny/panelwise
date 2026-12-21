/**
 * Correlation options from Prism's Correlation dialog: one- or two-tailed P values, "each data set vs.
 * a control" (or "X vs. each Y"), pairwise or listwise handling of missing values, and the
 * multiple-comparison corrections (Bonferroni, Šídák, Holm–Šídák, BH / BY / two-stage BKY FDR).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { formatSignificanceStars } from '../schema/index.js';
import type { CorrelationAnalysisResult, CorrelationAnalysisSpec, FamilyCorrection } from '../schema/types.js';
import { correctFamily, isFdrCorrection } from './familyCorrection.js';
import { correlationMatrix, type NamedVariableColumn } from './multivariate.js';
import { maxOfAll } from '../math/spread-safe.js';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The correction a spec asks for; legacy specs without `correction` follow `fdrAdjust` (BH unless false). */
export function correlationCorrectionOf(spec: Omit<CorrelationAnalysisSpec, 'kind'>): FamilyCorrection {
  return spec.correction ?? (spec.fdrAdjust === false ? 'none' : 'bh_fdr');
}

export function runCorrelationAnalysis(
  variables: readonly NamedVariableColumn[],
  spec: Omit<CorrelationAnalysisSpec, 'kind'>,
): CorrelationAnalysisResult {
  const alpha = spec.alpha ?? 0.05;
  const missing = spec.missing ?? 'pairwise';
  let vars = variables;
  let nComplete: number | undefined;
  if (missing === 'listwise') {
    const nRows = maxOfAll(0, variables.map((v) => v.values.length));
    const keep: boolean[] = [];
    for (let r = 0; r < nRows; r++) keep.push(variables.every((v) => isNum(v.values[r])));
    nComplete = keep.filter(Boolean).length;
    vars = variables.map((v) => ({
      ...v,
      values: Array.from({ length: nRows }, (_, r) => (keep[r] ? (v.values[r] as number) : null)),
    }));
  }

  const base = correlationMatrix(vars, { method: spec.method, fdrAdjust: false, alpha });
  const ids = base.variableIds;
  const control = spec.controlId && ids.includes(spec.controlId) ? spec.controlId : undefined;
  const oneTailed = spec.tails === 'one';
  const correction = correlationCorrectionOf(spec);
  const fdrQ = spec.fdrQ ?? alpha;

  let pairs = base.pairs;
  const rMatrix = base.rMatrix.map((row) => [...row]);
  const pMatrix = base.pMatrix.map((row) => [...row]);
  if (control) {
    pairs = pairs.filter((p) => p.varAId === control || p.varBId === control);
    const c = ids.indexOf(control);
    for (let i = 0; i < ids.length; i++) {
      for (let j = 0; j < ids.length; j++) {
        if (i !== j && i !== c && j !== c) {
          rMatrix[i]![j] = null;
          pMatrix[i]![j] = null;
        }
      }
    }
  }
  if (oneTailed) {
    pairs = pairs.map((p) => ({ ...p, pValue: p.pValue / 2 }));
    for (let i = 0; i < ids.length; i++) {
      for (let j = 0; j < ids.length; j++) {
        const v = pMatrix[i]![j];
        if (i !== j && v !== null && v !== undefined) pMatrix[i]![j] = v / 2;
      }
    }
  }

  const corr = correctFamily(
    pairs.map((p) => p.pValue),
    correction,
    alpha,
    fdrQ,
  );
  const fdr = isFdrCorrection(correction);
  const outPairs = pairs.map((p, k) => {
    const adj = corr.adjusted[k]!;
    const effP = correction === 'none' ? p.pValue : adj;
    return {
      ...p,
      ...(correction !== 'none' && Number.isFinite(adj) ? { adjustedPValue: adj } : {}),
      qValue: fdr && Number.isFinite(adj) ? adj : undefined,
      significant: corr.significant[k]!,
      stars: formatSignificanceStars(effP),
    };
  });

  let qMatrix: (number | null)[][] | undefined;
  if (fdr) {
    qMatrix = ids.map((_, i) => ids.map((__, j) => (i === j ? pMatrix[i]![i]! : null)));
    for (const p of outPairs) {
      const i = ids.indexOf(p.varAId);
      const j = ids.indexOf(p.varBId);
      if (p.qValue !== undefined) {
        qMatrix[i]![j] = p.qValue;
        qMatrix[j]![i] = p.qValue;
      }
    }
  }

  return {
    ...base,
    rMatrix,
    pMatrix,
    qMatrix,
    pairs: outPairs,
    tails: oneTailed ? 'one' : 'two',
    correction,
    ...(fdr ? { fdrQ } : {}),
    missing,
    ...(nComplete !== undefined ? { nComplete } : {}),
    ...(control ? { controlId: control } : {}),
  };
}
