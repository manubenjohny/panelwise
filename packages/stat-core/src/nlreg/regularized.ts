/**
 * Regularized (penalized) nonlinear least squares.
 *
 * Objective, for the parameters the user chose to penalize (index j):
 *   ridge (L2):  SS_w(θ) + λ·σ²·Σ ((θ_j − t_j) / s_j)²
 *   LASSO (L1):  SS_w(θ) + 2·λ·σ²·Σ |θ_j − t_j| / s_j
 *
 *   t_j  target the parameter is pulled toward
 *   s_j  scale: how far from the target is still plausible (in the parameter's units)
 *   σ²   residual variance of the ordinary (unpenalized) fit, so λ is unit-free:
 *        λ = 1 is the MAP estimate under a Gaussian (ridge) or Laplace (LASSO)
 *        prior centred on t_j with scale s_j; λ = 0 is the ordinary fit.
 *
 * Ridge is solved exactly by appending one pseudo-observation per penalized parameter
 * to the Levenberg–Marquardt problem. LASSO uses the local quadratic approximation
 * (Fan & Li 2001): a sequence of ridge solves whose weights are 1/|θ_j − t_j|; a
 * parameter that collapses onto its target is reported as shrunk to the target.
 *
 * Inference: covariance is the sandwich σ̂² A⁻¹ (JᵀWJ) A⁻¹ with A = JᵀWJ + penalty
 * Hessian, degrees of freedom are n − effective parameters (trace of the hat matrix),
 * and intervals are Wald intervals. They are approximate: penalized estimates are
 * biased toward their targets by design.
 */

import type { EquationDefinition } from './equations.js';
import {
  computeInformationCriteria,
  computeObservationWeights,
  fitNonlinear,
  resolveEquation,
  runsTest,
  studentTQuantile,
  studentTTwoSidedP,
  type CollinearPair,
  type NonlinearFitOptions,
  type NonlinearFitResult,
  type ParameterEstimate,
} from './optimizer.js';
import { maxOfAll } from '../math/spread-safe.js';

export type PenaltyKind = 'ridge' | 'lasso';

export interface PenaltyTerm {
  readonly target: number;
  readonly scale: number;
}

export interface RegularizationOptions {
  readonly kind: PenaltyKind;
  /** Penalty strength λ ≥ 0, or 'auto' to choose it by k-fold cross-validation. */
  readonly lambda: number | 'auto';
  /** Parameters to penalize, by name. Fixed parameters are ignored. */
  readonly terms: Readonly<Record<string, PenaltyTerm>>;
  readonly cvFolds?: number;
  readonly lambdaGrid?: readonly number[];
}

export interface RegularizationTermSummary {
  readonly name: string;
  readonly target: number;
  readonly scale: number;
  readonly estimate: number;
  readonly unpenalizedEstimate: number | null;
  readonly shrunkToTarget: boolean;
}

export interface RegularizationSummary {
  readonly kind: PenaltyKind;
  readonly lambda: number;
  readonly lambdaChosenBy: 'user' | 'cross_validation';
  readonly cv?: {
    readonly folds: number;
    readonly grid: ReadonlyArray<{ readonly lambda: number; readonly cvError: number }>;
  };
  /** Residual SD of the unpenalized fit, used to make λ unit-free. */
  readonly sigmaRef: number;
  readonly effectiveParameters: number;
  readonly penalty: number;
  readonly terms: readonly RegularizationTermSummary[];
}

export interface RegularizedFitResult extends NonlinearFitResult {
  readonly regularization: RegularizationSummary;
}

export const DEFAULT_LAMBDA_GRID: readonly number[] = [0, 0.01, 0.03, 0.1, 0.3, 1, 3, 10, 30, 100];

interface PreparedData {
  readonly xs: number[];
  readonly ys: number[];
  readonly w: Float64Array;
}

function prepare(
  xInput: ArrayLike<number>,
  yInput: ArrayLike<number>,
  options: NonlinearFitOptions,
): PreparedData {
  const xs: number[] = [];
  const ys: number[] = [];
  const sds: number[] = [];
  const reps: number[] = [];
  for (let i = 0; i < xInput.length; i++) {
    const xi = xInput[i]!;
    const yi = yInput[i]!;
    if (Number.isFinite(xi) && Number.isFinite(yi)) {
      xs.push(xi);
      ys.push(yi);
      if (options.sd) sds.push(options.sd[i]!);
      if (options.nReplicates) reps.push(options.nReplicates[i]!);
    }
  }
  const w = computeObservationWeights(
    xs,
    ys,
    options.weighting ?? 'none',
    options.sd ? sds : undefined,
    options.nReplicates ? reps : undefined,
  );
  return { xs, ys, w };
}

/** Indices (into eq.parameters) that are fixed by a constraint or by the equation's own default. */
function fixedIndexSet(eq: EquationDefinition, options: NonlinearFitOptions): Set<number> {
  const out = new Set<number>();
  const constraints = options.constraints ?? {};
  eq.parameters.forEach((p, j) => {
    const c = Object.hasOwn(constraints, p.name) ? constraints[p.name] : undefined;
    if (c?.fixed !== undefined && Number.isFinite(c.fixed)) out.add(j);
    else if (c === undefined && p.isConstantByDefault && p.defaultFixedValue !== undefined) out.add(j);
  });
  return out;
}

interface PenaltyRow {
  readonly paramIndex: number;
  readonly coef: number; // multiplies (θ_j − t_j) in the pseudo-residual
  readonly target: number;
}

/**
 * One penalized least-squares solve: SS_w + Σ coef_j² (θ_j − t_j)². Implemented by wrapping
 * the equation so the existing Levenberg–Marquardt engine sees n weighted data rows plus one
 * pseudo-observation per penalty row.
 */
function solvePenalized(
  data: PreparedData,
  eq: EquationDefinition,
  rows: readonly PenaltyRow[],
  options: NonlinearFitOptions,
  extraConstraints: Readonly<Record<string, { fixed: number }>> = {},
): NonlinearFitResult {
  const { xs, ys, w } = data;
  const n = xs.length;
  const sqrtW = Array.from(w, (v) => Math.sqrt(Math.max(v, 0)));
  const nAug = n + rows.length;
  const xIdx = Array.from({ length: nAug }, (_, i) => i);
  const yAug = new Array<number>(nAug);
  for (let i = 0; i < n; i++) yAug[i] = sqrtW[i]! * ys[i]!;
  rows.forEach((r, k) => {
    yAug[n + k] = r.coef * r.target;
  });

  const pAll = eq.parameters.length;
  const wrapped: EquationDefinition = {
    ...eq,
    evaluate: (xi, params) => {
      const i = Math.round(xi);
      if (i < n) return sqrtW[i]! * eq.evaluate(xs[i]!, params);
      const r = rows[i - n]!;
      return r.coef * params[r.paramIndex]!;
    },
    jacobian: eq.jacobian
      ? (xi, params, out) => {
          const i = Math.round(xi);
          if (i < n) {
            eq.jacobian!(xs[i]!, params, out);
            for (let j = 0; j < pAll; j++) out[j] = out[j]! * sqrtW[i]!;
            return;
          }
          for (let j = 0; j < pAll; j++) out[j] = 0;
          const r = rows[i - n]!;
          out[r.paramIndex] = r.coef;
        }
      : undefined,
    initialGuess: (_x, _y, overrides) => eq.initialGuess(xs, ys, overrides),
    multiStartSeeds: eq.multiStartSeeds
      ? (_x, _y, base) => eq.multiStartSeeds!(xs, ys, base)
      : undefined,
  };

  return fitNonlinear(xIdx, yAug, wrapped, {
    constraints: { ...(options.constraints ?? {}), ...extraConstraints },
    ...(options.initialValues ? { initialValues: options.initialValues } : {}),
    weighting: 'none',
    robustLoss: 'none',
    ...(options.multiStart !== undefined ? { multiStart: options.multiStart } : {}),
    ...(options.maxIterations !== undefined ? { maxIterations: options.maxIterations } : {}),
    ...(options.tolerance !== undefined ? { tolerance: options.tolerance } : {}),
    ...(options.useDefaultBounds !== undefined ? { useDefaultBounds: options.useDefaultBounds } : {}),
  });
}

interface PenalizedEstimate {
  readonly fit: NonlinearFitResult;
  readonly rows: readonly PenaltyRow[];
  readonly snapped: ReadonlySet<number>;
}

function estimate(
  data: PreparedData,
  eq: EquationDefinition,
  kind: PenaltyKind,
  lambda: number,
  sigmaRef: number,
  penalized: ReadonlyArray<{ index: number; target: number; scale: number }>,
  options: NonlinearFitOptions,
  maxLqaIterations = 40,
): PenalizedEstimate {
  const s2 = sigmaRef * sigmaRef;
  if (lambda <= 0 || penalized.length === 0) {
    return { fit: solvePenalized(data, eq, [], options), rows: [], snapped: new Set() };
  }
  if (kind === 'ridge') {
    const rows = penalized.map((p) => ({
      paramIndex: p.index,
      coef: Math.sqrt(lambda * s2) / p.scale,
      target: p.target,
    }));
    return { fit: solvePenalized(data, eq, rows, options), rows, snapped: new Set() };
  }

  // LASSO by local quadratic approximation: start from the ridge solution at the same λ.
  let rows: PenaltyRow[] = penalized.map((p) => ({
    paramIndex: p.index,
    coef: Math.sqrt(lambda * s2) / p.scale,
    target: p.target,
  }));
  let fit = solvePenalized(data, eq, rows, options);
  const snapped = new Set<number>();
  for (let it = 0; it < maxLqaIterations; it++) {
    const theta = eq.parameters.map((p) => fit.parameters[p.name]!);
    rows = [];
    for (const p of penalized) {
      if (snapped.has(p.index)) continue;
      const d = Math.abs(theta[p.index]! - p.target);
      if (d < 1e-6 * p.scale) {
        snapped.add(p.index);
        continue;
      }
      rows.push({ paramIndex: p.index, coef: Math.sqrt((lambda * s2) / (p.scale * d)), target: p.target });
    }
    const fixedSnaps: Record<string, { fixed: number }> = {};
    for (const p of penalized) {
      if (snapped.has(p.index)) fixedSnaps[eq.parameters[p.index]!.name] = { fixed: p.target };
    }
    const initialValues: Record<string, number> = {};
    eq.parameters.forEach((p, j) => {
      if (Number.isFinite(theta[j]!)) initialValues[p.name] = theta[j]!;
    });
    const next = solvePenalized(
      data,
      eq,
      rows,
      { ...options, initialValues, multiStart: false },
      fixedSnaps,
    );
    let maxRel = 0;
    eq.parameters.forEach((p, j) => {
      const a = next.parameters[p.name]!;
      const b = theta[j]!;
      const scale = Math.max(Math.abs(b), 1e-12);
      maxRel = Math.max(maxRel, Math.abs(a - b) / scale);
    });
    fit = next;
    if (maxRel < 1e-9) break;
  }
  // Final snap: parameters within 0.1% of a scale unit of their target are at the target.
  const theta = eq.parameters.map((p) => fit.parameters[p.name]!);
  let changed = false;
  for (const p of penalized) {
    if (!snapped.has(p.index) && Math.abs(theta[p.index]! - p.target) < 1e-3 * p.scale) {
      snapped.add(p.index);
      changed = true;
    }
  }
  if (changed) {
    const fixedSnaps: Record<string, { fixed: number }> = {};
    for (const p of penalized) {
      if (snapped.has(p.index)) fixedSnaps[eq.parameters[p.index]!.name] = { fixed: p.target };
    }
    rows = rows.filter((r) => !snapped.has(r.paramIndex));
    const initialValues: Record<string, number> = {};
    eq.parameters.forEach((p, j) => {
      if (Number.isFinite(theta[j]!)) initialValues[p.name] = theta[j]!;
    });
    fit = solvePenalized(data, eq, rows, { ...options, initialValues, multiStart: false }, fixedSnaps);
  }
  return { fit, rows, snapped };
}

/**
 * Gauss–Jordan inverse of a small symmetric matrix. A column whose pivot vanishes (a parameter
 * the data and penalty cannot pin down) gets an infinite variance instead of failing.
 *
 * The matrix is first scaled to a unit diagonal (D⁻¹AD⁻¹ with D = √diag(A)) and the inverse scaled
 * back, so pivots are judged per parameter. Without this, parameters of very different size (an
 * EC50 near 1e-9 beside a Top near 100) put entries 20 or more orders of magnitude apart on the
 * diagonal and the well-determined small ones looked singular. A parameter whose own diagonal
 * entry is zero or not finite stays singular. `condition` is that of the scaled matrix.
 */
function invertSymmetric(a: number[][]): { inv: number[][]; rank: number; condition: number } {
  const p = a.length;
  const d = a.map((row, i) => (Number.isFinite(row[i]!) && row[i]! > 0 ? Math.sqrt(row[i]!) : 0));
  const m = a.map((row, i) => [
    ...row.map((v, j) => (d[i]! > 0 && d[j]! > 0 ? v / (d[i]! * d[j]!) : 0)),
    ...Array.from({ length: p }, (_, j) => (i === j ? 1 : 0)),
  ]);
  const scale = maxOfAll(1e-300, m.map((r, i) => Math.abs(r[i]!)));
  const singular = new Set<number>();
  let rank = 0;
  let maxPivot = 0;
  let minPivot = Infinity;
  for (let c = 0; c < p; c++) {
    let piv = -1;
    for (let r = c; r < p; r++) {
      if (piv < 0 || Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    }
    const pv = piv >= 0 ? m[piv]![c]! : 0;
    if (!(Math.abs(pv) > 1e-13 * scale)) {
      singular.add(c);
      continue;
    }
    rank++;
    maxPivot = Math.max(maxPivot, Math.abs(pv));
    minPivot = Math.min(minPivot, Math.abs(pv));
    [m[c], m[piv]] = [m[piv]!, m[c]!];
    const rowC = m[c]!;
    for (let k = 0; k < 2 * p; k++) rowC[k] = rowC[k]! / pv;
    for (let r = 0; r < p; r++) {
      if (r === c) continue;
      const f = m[r]![c]!;
      if (f === 0) continue;
      for (let k = 0; k < 2 * p; k++) m[r]![k] = m[r]![k]! - f * rowC[k]!;
    }
  }
  const inv = m.map((row, i) => row.slice(p).map((v, j) => (d[i]! > 0 && d[j]! > 0 ? v / (d[i]! * d[j]!) : v)));
  for (const c of singular) {
    for (let k = 0; k < p; k++) {
      inv[c]![k] = k === c ? Infinity : Number.NaN;
      inv[k]![c] = k === c ? Infinity : Number.NaN;
    }
  }
  const condition = rank === p && minPivot > 0 ? maxPivot / minPivot : Infinity;
  return { inv, rank, condition };
}

function boundsFor(
  eq: EquationDefinition,
  options: NonlinearFitOptions,
  j: number,
): { lb: number; ub: number } {
  const spec = eq.parameters[j]!;
  const c = options.constraints?.[spec.name];
  const useDefault = options.useDefaultBounds ?? true;
  const lb = c?.min ?? (useDefault && spec.defaultMin !== undefined ? spec.defaultMin : -Infinity);
  const ub = c?.max ?? (useDefault && spec.defaultMax !== undefined ? spec.defaultMax : Infinity);
  return { lb, ub };
}

/** Builds a full NonlinearFitResult on the original data from penalized estimates. */
function summarize(
  data: PreparedData,
  eq: EquationDefinition,
  est: PenalizedEstimate,
  options: NonlinearFitOptions,
  extraFixed: ReadonlySet<number>,
): Omit<RegularizedFitResult, 'regularization'> & { effectiveParameters: number } {
  const { xs, ys, w } = data;
  const n = xs.length;
  const confidenceLevel = options.confidenceLevel ?? 0.95;
  const pAll = eq.parameters.length;
  const theta = Float64Array.from(eq.parameters.map((p) => est.fit.parameters[p.name]!));
  const fixed = new Set<number>([...fixedIndexSet(eq, options), ...extraFixed, ...est.snapped]);
  const freeIdx = eq.parameters.map((_, j) => j).filter((j) => !fixed.has(j));
  const nFree = freeIdx.length;

  const fittedY = xs.map((x) => eq.evaluate(x, theta));
  const residuals = ys.map((y, i) => y - fittedY[i]!);
  let ssW = 0;
  let ssU = 0;
  let sumW = 0;
  let sumWY = 0;
  for (let i = 0; i < n; i++) {
    ssW += w[i]! * residuals[i]! ** 2;
    ssU += residuals[i]! ** 2;
    sumW += w[i]!;
    sumWY += w[i]! * ys[i]!;
  }
  const yBar = sumW > 0 ? sumWY / sumW : 0;
  let ssTotal = 0;
  for (let i = 0; i < n; i++) ssTotal += w[i]! * (ys[i]! - yBar) ** 2;

  // Finite-difference steps, for an equation without an analytic Jacobian. As in the main fitter,
  // a step is in proportion to its parameter (an EC50 of 1e-12 needs a step near 1e-17, not 1e-12;
  // only an exactly zero parameter falls back to an absolute step) and stays inside the bounds: one
  // side is dropped (a one-sided difference) when it would leave them.
  const fdSteps = freeIdx.map((j) => {
    const tj = theta[j]!;
    const h = 6.055454452393343e-6 * (Math.abs(tj) > 1e-300 ? Math.abs(tj) : 1e-6);
    const { lb, ub } = boundsFor(eq, options, j);
    return { plus: tj + h <= ub ? h : 0, minus: tj - h >= lb ? h : 0 };
  });

  // Weighted Jacobian of the model (n × nFree)
  const J: number[][] = Array.from({ length: n }, () => new Array<number>(nFree).fill(0));
  const row = new Float64Array(pAll);
  for (let i = 0; i < n; i++) {
    const sw = Math.sqrt(Math.max(w[i]!, 0));
    if (eq.jacobian) {
      eq.jacobian(xs[i]!, theta, row);
      freeIdx.forEach((j, k) => {
        J[i]![k] = sw * row[j]!;
      });
    } else {
      freeIdx.forEach((j, k) => {
        const { plus, minus } = fdSteps[k]!;
        if (plus + minus === 0) return;
        const tp = Float64Array.from(theta);
        const tm = Float64Array.from(theta);
        tp[j] = theta[j]! + plus;
        tm[j] = theta[j]! - minus;
        J[i]![k] = (sw * (eq.evaluate(xs[i]!, tp) - eq.evaluate(xs[i]!, tm))) / (plus + minus);
      });
    }
  }
  const JtJ: number[][] = Array.from({ length: nFree }, () => new Array<number>(nFree).fill(0));
  for (let a = 0; a < nFree; a++) {
    for (let b = a; b < nFree; b++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += J[i]![a]! * J[i]![b]!;
      JtJ[a]![b] = s;
      JtJ[b]![a] = s;
    }
  }
  const A = JtJ.map((r) => [...r]);
  for (const r of est.rows) {
    const k = freeIdx.indexOf(r.paramIndex);
    if (k < 0) continue;
    A[k]![k] = A[k]![k]! + r.coef * r.coef;
  }
  const { inv: Ainv, rank, condition } = invertSymmetric(A);
  // Effective parameters = trace(A⁻¹ JᵀJ)
  let edf = 0;
  for (let a = 0; a < nFree; a++) for (let b = 0; b < nFree; b++) edf += Ainv[a]![b]! * JtJ[b]![a]!;
  if (!Number.isFinite(edf)) edf = nFree;
  const df = Math.max(n - edf, 0);
  const s2 = df > 0 ? ssW / df : Infinity;
  // Sandwich covariance σ̂² A⁻¹ JᵀJ A⁻¹
  const mid = Ainv.map((r) => JtJ[0] ? JtJ[0].map((_, b) => r.reduce((s, v, k) => s + v * JtJ[k]![b]!, 0)) : []);
  const cov: number[][] = Array.from({ length: nFree }, (_, a) =>
    Array.from({ length: nFree }, (_, b) => s2 * mid[a]!.reduce((s, v, k) => s + v * Ainv[k]![b]!, 0)),
  );
  const se = cov.map((r, k) => (Number.isFinite(r[k]!) && r[k]! >= 0 ? Math.sqrt(r[k]!) : Infinity));
  const corr: number[][] = cov.map((r, a) =>
    r.map((v, b) => (a === b ? 1 : se[a]! > 0 && se[b]! > 0 && Number.isFinite(se[a]! * se[b]!) ? Math.max(-1, Math.min(1, v / (se[a]! * se[b]!))) : Number.NaN)),
  );
  let maxCorrelation = 0;
  const collinearPairs: CollinearPair[] = [];
  for (let a = 0; a < nFree; a++) {
    for (let b = a + 1; b < nFree; b++) {
      const r = corr[a]![b]!;
      if (!Number.isFinite(r)) continue;
      maxCorrelation = Math.max(maxCorrelation, Math.abs(r));
      if (Math.abs(r) > 0.99) {
        collinearPairs.push({ paramA: eq.parameters[freeIdx[a]!]!.name, paramB: eq.parameters[freeIdx[b]!]!.name, r });
      }
    }
  }

  const tCrit = df > 0 ? studentTQuantile(0.5 + 0.5 * confidenceLevel, df) : Infinity;
  const parameterList: ParameterEstimate[] = eq.parameters.map((spec, j) => {
    const value = theta[j]!;
    const k = freeIdx.indexOf(j);
    if (k < 0) {
      if (est.snapped.has(j)) {
        // Set exactly to its target by the LASSO penalty. It was not held constant by the user, and
        // the penalized fit gives it no sampling distribution: no SE or interval is reported.
        return {
          name: spec.name,
          estimate: value,
          se: Number.NaN,
          waldLower: Number.NaN,
          waldUpper: Number.NaN,
          tStat: Number.NaN,
          pValue: Number.NaN,
          fixed: true,
          shrunkToTarget: true,
          atBound: 'none',
        };
      }
      return { name: spec.name, estimate: value, se: 0, waldLower: value, waldUpper: value, tStat: Number.NaN, pValue: Number.NaN, fixed: true, atBound: 'none' };
    }
    const s = se[k]!;
    const half = Number.isFinite(s) && Number.isFinite(tCrit) ? tCrit * s : Infinity;
    const tStat = Number.isFinite(s) && s > 0 ? value / s : Number.NaN;
    const { lb, ub } = boundsFor(eq, options, j);
    const atBound: 'none' | 'min' | 'max' =
      Number.isFinite(lb) && value <= lb + 1e-11 * Math.max(Math.abs(lb), 1e-30)
        ? 'min'
        : Number.isFinite(ub) && value >= ub - 1e-11 * Math.max(Math.abs(ub), 1e-30)
          ? 'max'
          : 'none';
    return {
      name: spec.name,
      estimate: value,
      se: s,
      waldLower: value - half,
      waldUpper: value + half,
      tStat,
      pValue: df > 0 && Number.isFinite(tStat) ? studentTTwoSidedP(tStat, df) : Number.NaN,
      fixed: false,
      atBound,
    };
  });

  const parameters: Record<string, number> = {};
  eq.parameters.forEach((p, j) => {
    parameters[p.name] = theta[j]!;
  });
  const rSquared = ssTotal > 0 ? 1 - ssW / ssTotal : ssW === 0 ? 1 : 0;
  const adjustedRSquared = df > 0 && n > 1 ? 1 - ((1 - rSquared) * (n - 1)) / df : Number.NaN;
  const { aic, aicc, bic } = computeInformationCriteria(ssW, n, edf);

  return {
    equationId: eq.id,
    equationName: eq.name,
    formula: eq.formula,
    converged: est.fit.converged,
    iterations: est.fit.iterations,
    stopReason: est.fit.stopReason,
    parameters,
    parameterList,
    derivedParameters: eq.derivedParameters ? eq.derivedParameters(parameters) : {},
    freeParameterNames: freeIdx.map((j) => eq.parameters[j]!.name),
    covarianceMatrix: cov,
    correlationMatrix: corr,
    maxParameterCorrelation: maxCorrelation,
    collinearPairs,
    conditionNumber: condition,
    rank,
    ambiguous: rank < nFree || se.some((v) => !Number.isFinite(v)),
    n,
    nFreeParams: nFree,
    df,
    ssWeighted: ssW,
    ssUnweighted: ssU,
    ssTotal,
    rSquared,
    adjustedRSquared,
    syx: df > 0 ? Math.sqrt(ssW / df) : Number.NaN,
    aic,
    aicc,
    bic,
    weighting: options.weighting ?? 'none',
    robustLoss: 'none',
    confidenceLevel,
    fittedY,
    residuals,
    weightedResiduals: residuals.map((r, i) => r * Math.sqrt(Math.max(w[i]!, 0))),
    weights: Array.from(w),
    runsTest: runsTest(xs, residuals),
    effectiveParameters: edf,
  };
}

/**
 * Fits `eq` by penalized least squares. See the module comment for the objective.
 * Robust loss and ROUT are not combined with a penalty and are ignored here.
 */
export function fitRegularizedNonlinear(
  xInput: ArrayLike<number>,
  yInput: ArrayLike<number>,
  equationOrId: EquationDefinition | string,
  options: NonlinearFitOptions,
  reg: RegularizationOptions,
): RegularizedFitResult {
  const eq = resolveEquation(equationOrId);
  const data = prepare(xInput, yInput, options);
  const n = data.xs.length;
  if (n < 2) throw new Error(`Regularized regression requires at least 2 finite data points (got ${n})`);
  const baseOptions: NonlinearFitOptions = { ...options, robustLoss: 'none', weighting: 'none' };

  // 1. Ordinary fit: reference residual SD (makes λ unit-free) and starting values.
  let unpenalized: NonlinearFitResult | null = null;
  try {
    unpenalized = solvePenalized(data, eq, [], baseOptions);
  } catch {
    unpenalized = null;
  }
  let sigmaRef = unpenalized && Number.isFinite(unpenalized.syx) && unpenalized.syx > 0 ? unpenalized.syx : NaN;
  if (!Number.isFinite(sigmaRef)) {
    const mean = data.ys.reduce((a, b) => a + b, 0) / n;
    sigmaRef = Math.sqrt(data.ys.reduce((a, y) => a + (y - mean) ** 2, 0) / Math.max(n - 1, 1)) || 1;
  }

  const fixed = fixedIndexSet(eq, options);
  const penalized: Array<{ index: number; target: number; scale: number }> = [];
  eq.parameters.forEach((p, j) => {
    const t = reg.terms[p.name];
    if (!t || fixed.has(j)) return;
    if (!Number.isFinite(t.target) || !(t.scale > 0)) {
      throw new Error(`Penalty on "${p.name}" needs a finite target and a scale > 0`);
    }
    penalized.push({ index: j, target: t.target, scale: t.scale });
  });

  const startValues: Record<string, number> = { ...(options.initialValues ?? {}) };
  if (unpenalized) {
    for (const p of eq.parameters) {
      const v = unpenalized.parameters[p.name];
      if (v !== undefined && Number.isFinite(v) && startValues[p.name] === undefined) startValues[p.name] = v;
    }
  }

  // 2. Strength: given, or chosen by k-fold cross-validation over a grid.
  let lambda: number;
  let cv: RegularizationSummary['cv'];
  if (reg.lambda === 'auto') {
    const grid = (reg.lambdaGrid ?? DEFAULT_LAMBDA_GRID).filter((v) => v >= 0 && Number.isFinite(v));
    const folds = Math.max(2, Math.min(reg.cvFolds ?? 5, n));
    // Deterministic folds stratified along X: sort by X, deal round-robin.
    const order = data.xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x).map((o) => o.i);
    const foldOf = new Array<number>(n);
    order.forEach((i, rank) => {
      foldOf[i] = rank % folds;
    });
    const cvGrid: Array<{ lambda: number; cvError: number }> = [];
    for (const lam of grid) {
      let err = 0;
      let ok = true;
      for (let f = 0; f < folds && ok; f++) {
        const train: PreparedData = {
          xs: data.xs.filter((_, i) => foldOf[i] !== f),
          ys: data.ys.filter((_, i) => foldOf[i] !== f),
          w: Float64Array.from(Array.from(data.w).filter((_, i) => foldOf[i] !== f)),
        };
        try {
          const e = estimate(train, eq, reg.kind, lam, sigmaRef, penalized, {
            ...baseOptions,
            initialValues: startValues,
            multiStart: false,
          }, 10);
          const theta = eq.parameters.map((p) => e.fit.parameters[p.name]!);
          for (let i = 0; i < n; i++) {
            if (foldOf[i] !== f) continue;
            const pred = eq.evaluate(data.xs[i]!, theta);
            if (!Number.isFinite(pred)) {
              ok = false;
              break;
            }
            err += data.w[i]! * (data.ys[i]! - pred) ** 2;
          }
        } catch {
          ok = false;
        }
      }
      cvGrid.push({ lambda: lam, cvError: ok ? err / n : Infinity });
    }
    let best = cvGrid[0];
    for (const g of cvGrid) if (best === undefined || g.cvError < best.cvError) best = g;
    lambda = best && Number.isFinite(best.cvError) ? best.lambda : 0;
    cv = { folds, grid: cvGrid };
  } else {
    if (!(reg.lambda >= 0) || !Number.isFinite(reg.lambda)) throw new Error('Penalty strength λ must be ≥ 0');
    lambda = reg.lambda;
  }

  // 3. Final penalized fit on all the data.
  const est = estimate(data, eq, reg.kind, lambda, sigmaRef, penalized, {
    ...baseOptions,
    initialValues: startValues,
  });
  const summary = summarize(data, eq, est, { ...options, robustLoss: 'none' }, new Set());
  const { effectiveParameters, ...fit } = summary;
  let penalty = 0;
  for (const p of penalized) {
    const d = (fit.parameters[eq.parameters[p.index]!.name]! - p.target) / p.scale;
    penalty += reg.kind === 'ridge' ? lambda * sigmaRef ** 2 * d * d : 2 * lambda * sigmaRef ** 2 * Math.abs(d);
  }

  return {
    ...fit,
    regularization: {
      kind: reg.kind,
      lambda,
      lambdaChosenBy: reg.lambda === 'auto' ? 'cross_validation' : 'user',
      ...(cv ? { cv } : {}),
      sigmaRef,
      effectiveParameters,
      penalty,
      terms: penalized.map((p) => {
        const name = eq.parameters[p.index]!.name;
        const u = unpenalized?.parameters[name];
        return {
          name,
          target: p.target,
          scale: p.scale,
          estimate: fit.parameters[name]!,
          unpenalizedEstimate: u !== undefined && Number.isFinite(u) ? u : null,
          shrunkToTarget: est.snapped.has(p.index),
        };
      }),
    },
  };
}
