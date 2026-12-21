/**
 * Principal component analysis with the options of Prism's PCA dialog:
 * - selection of PCs by parallel analysis (Monte Carlo, seeded), Kaiser's rule, an eigenvalue cutoff,
 *   a target percent of variance, the first k, or all
 * - the optional result tables (standardized/centered data, eigenvectors, contribution of variables
 *   and of cases, correlation of variables with PCs, correlation/covariance matrix)
 * - principal component regression (OLS on the selected PC scores, coefficients transformed back to
 *   the original variables)
 * - variables for graphing (continuous symbol color and size, connecting lines) aligned with the scores.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  fSf,
  invertMatrix,
  matFrom2D,
  symmetricEigen,
  tQuantile,
  tTwoSidedP,
} from '../math/index.js';
import type { PcaAnalysisResult, PcaAnalysisSpec, PcaSelectionSpec } from '../schema/types.js';
import { pca, type NamedVariableColumn } from './multivariate.js';
import { maxOfAll } from '../math/spread-safe.js';

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// ============================================================================
// Seeded random numbers (reproducible parallel analysis)
// ============================================================================

/** mulberry32: a small, fast 32-bit PRNG giving uniform numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = Math.trunc(seed) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal deviates by the Box–Muller transform. */
export function gaussianSource(uniform: () => number): () => number {
  let spare: number | null = null;
  return () => {
    if (spare !== null) {
      const s = spare;
      spare = null;
      return s;
    }
    let u = 0;
    while (u <= 0) u = uniform();
    const v = uniform();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };
}

/** R's default (type 7) sample quantile. */
function quantile7(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const h = (n - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo]! + (h - lo) * (sorted[hi]! - sorted[lo]!);
}

/** Eigenvalues (descending, min(n, p) of them) of the correlation or covariance matrix of `rows`. */
function eigenvaluesOf(rows: readonly (readonly number[])[], standardize: boolean): number[] {
  const n = rows.length;
  const p = n > 0 ? rows[0]!.length : 0;
  if (n < 2 || p < 1) return [];
  const mean = new Float64Array(p);
  for (const r of rows) for (let j = 0; j < p; j++) mean[j] = mean[j]! + r[j]!;
  for (let j = 0; j < p; j++) mean[j] = mean[j]! / n;
  const cov: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  for (const r of rows) {
    for (let i = 0; i < p; i++) {
      const di = r[i]! - mean[i]!;
      for (let j = i; j < p; j++) cov[i]![j] = cov[i]![j]! + di * (r[j]! - mean[j]!);
    }
  }
  for (let i = 0; i < p; i++) {
    for (let j = i; j < p; j++) {
      cov[i]![j] = cov[i]![j]! / (n - 1);
      cov[j]![i] = cov[i]![j]!;
    }
  }
  if (standardize) {
    const sd = cov.map((row, i) => Math.sqrt(row[i]!));
    for (let i = 0; i < p; i++) {
      for (let j = 0; j < p; j++) {
        cov[i]![j] = sd[i]! > 0 && sd[j]! > 0 ? cov[i]![j]! / (sd[i]! * sd[j]!) : 0;
      }
    }
  }
  const eig = symmetricEigen(matFrom2D(cov));
  return Array.from(eig.eigenvalues)
    .sort((a, b) => b - a)
    .slice(0, Math.min(n, p))
    .map((v) => Math.max(0, v));
}

/**
 * Horn's parallel analysis as Prism describes it: data sets of the same size drawn from a normal
 * distribution with mean 0 and each variable's SD, analyzed the same way; returns, for each PC, the
 * chosen percentile of the simulated eigenvalues.
 */
export function parallelAnalysisThresholds(
  nRows: number,
  sds: readonly number[],
  standardize: boolean,
  options: { simulations?: number; percentile?: number; seed?: number } = {},
): number[] {
  const sims = Math.max(1, Math.round(options.simulations ?? 1000));
  const pct = (options.percentile ?? 95) / 100;
  const gauss = gaussianSource(mulberry32(options.seed ?? 1));
  const p = sds.length;
  const k = Math.min(nRows, p);
  const draws: number[][] = Array.from({ length: k }, () => []);
  for (let s = 0; s < sims; s++) {
    const rows = Array.from({ length: nRows }, () => sds.map((sd) => gauss() * (sd > 0 ? sd : 1)));
    const ev = eigenvaluesOf(rows, standardize);
    for (let c = 0; c < k; c++) draws[c]!.push(ev[c] ?? 0);
  }
  return draws.map((d) => quantile7([...d].sort((a, b) => a - b), pct));
}

/** How many PCs a selection keeps, given all eigenvalues (descending). */
export function selectComponents(
  eigenvalues: readonly number[],
  selection: PcaSelectionSpec,
  thresholds?: readonly number[],
): number {
  const m = eigenvalues.length;
  const total = eigenvalues.reduce((a, b) => a + b, 0);
  switch (selection.method) {
    case 'all':
      return m;
    case 'first_k':
      return Math.max(0, Math.min(m, Math.round(selection.k ?? 2)));
    case 'kaiser':
      return eigenvalues.filter((e) => e > 1).length;
    case 'eigenvalue': {
      const cut = selection.cutoff ?? 1;
      return eigenvalues.filter((e) => e > cut).length;
    }
    case 'variance': {
      const target = (selection.percent ?? 75) / 100;
      let cum = 0;
      for (let c = 0; c < m; c++) {
        cum += total > 0 ? eigenvalues[c]! / total : 0;
        if (cum >= target - 1e-12) return c + 1;
      }
      return m;
    }
    case 'parallel': {
      let k = 0;
      while (k < m && thresholds && eigenvalues[k]! > thresholds[k]!) k++;
      return k;
    }
  }
}

// ============================================================================
// Principal component regression
// ============================================================================

function pcrFit(
  scores: readonly (readonly number[])[],
  y: readonly (number | null)[],
  k: number,
  loadings: readonly (readonly number[])[],
  means: readonly number[],
  scales: readonly number[],
  variableNames: readonly string[],
  alpha = 0.05,
): Omit<NonNullable<PcaAnalysisResult['pcr']>, 'responseId' | 'responseName' | 'nSkipped'> | null {
  const rows: number[] = [];
  for (let i = 0; i < scores.length; i++) if (isNum(y[i])) rows.push(i);
  const m = rows.length;
  const q = k + 1;
  if (k < 1 || m <= q) return null;
  // Normal equations on [1, PC1..PCk].
  const xtx: number[][] = Array.from({ length: q }, () => new Array<number>(q).fill(0));
  const xty = new Array<number>(q).fill(0);
  let yMean = 0;
  for (const i of rows) yMean += y[i] as number;
  yMean /= m;
  for (const i of rows) {
    const x = [1, ...scores[i]!.slice(0, k)];
    for (let a = 0; a < q; a++) {
      xty[a] = xty[a]! + x[a]! * (y[i] as number);
      for (let b = 0; b < q; b++) xtx[a]![b] = xtx[a]![b]! + x[a]! * x[b]!;
    }
  }
  let inv: number[][];
  try {
    const im = invertMatrix(matFrom2D(xtx));
    inv = Array.from({ length: q }, (_, a) => Array.from({ length: q }, (__, b) => im.data[a * q + b]!));
  } catch {
    return null;
  }
  const gamma = inv.map((row) => row.reduce((s, v, b) => s + v * xty[b]!, 0));
  let ssRes = 0;
  let ssTot = 0;
  for (const i of rows) {
    const x = [1, ...scores[i]!.slice(0, k)];
    const fit = x.reduce((s, v, a) => s + v * gamma[a]!, 0);
    const yi = y[i] as number;
    ssRes += (yi - fit) ** 2;
    ssTot += (yi - yMean) ** 2;
  }
  const dfRes = m - q;
  const msRes = ssRes / dfRes;
  const ssReg = Math.max(0, ssTot - ssRes);
  const fStatistic = msRes > 0 ? ssReg / k / msRes : Infinity;
  const tCrit = tQuantile(1 - alpha / 2, dfRes);
  const covG = inv.map((row) => row.map((v) => v * msRes));

  const pcCoefficients = gamma.map((g, a) => {
    const se = Math.sqrt(Math.max(0, covG[a]![a]!));
    const t = se > 0 ? g / se : NaN;
    return { name: a === 0 ? 'Intercept' : `PC${a}`, estimate: g, se, t, pValue: tTwoSidedP(t, dfRes) };
  });

  // Back to the original variables: score_c = Σ_j (x_j − mean_j)/scale_j · V_jc.
  const p = means.length;
  const T: number[][] = Array.from({ length: p + 1 }, () => new Array<number>(q).fill(0));
  T[0]![0] = 1;
  for (let c = 0; c < k; c++) {
    let shift = 0;
    for (let j = 0; j < p; j++) {
      const w = scales[j]! > 0 ? loadings[j]![c]! / scales[j]! : 0;
      T[j + 1]![c + 1] = w;
      shift += means[j]! * w;
    }
    T[0]![c + 1] = -shift;
  }
  const beta = T.map((row) => row.reduce((s, v, a) => s + v * gamma[a]!, 0));
  const covB = T.map((ri) => T.map((rj) => ri.reduce((s, v, a) => s + v * rj.reduce((s2, w, b) => s2 + covG[a]![b]! * w, 0), 0)));
  const coefficients = beta.map((bv, j) => {
    const se = Math.sqrt(Math.max(0, covB[j]![j]!));
    const t = se > 0 ? bv / se : NaN;
    return {
      name: j === 0 ? 'Intercept' : variableNames[j - 1]!,
      estimate: bv,
      se,
      ciLower: bv - tCrit * se,
      ciUpper: bv + tCrit * se,
      t,
      pValue: tTwoSidedP(t, dfRes),
    };
  });

  return {
    nRows: m,
    components: k,
    rSquared: ssTot > 0 ? ssReg / ssTot : NaN,
    adjustedRSquared: ssTot > 0 ? 1 - (ssRes / dfRes) / (ssTot / (m - 1)) : NaN,
    ssRegression: ssReg,
    ssResidual: ssRes,
    dfRegression: k,
    dfResidual: dfRes,
    fStatistic,
    pValue: fSf(fStatistic, k, dfRes),
    coefficients,
    pcCoefficients,
  };
}

// ============================================================================
// Runner
// ============================================================================

export interface PcaAuxiliary {
  sampleLabels?: readonly string[];
  sampleGroups?: readonly (string | null)[];
  color?: { name: string; values: readonly (number | null)[] };
  size?: { name: string; values: readonly (number | null)[] };
  line?: { name: string; values: readonly (string | null)[] };
  response?: { id: string; name: string; values: readonly (number | null)[] };
}

export function runPcaAnalysisExtended(
  variables: readonly NamedVariableColumn[],
  spec: Omit<PcaAnalysisSpec, 'kind'>,
  aux: PcaAuxiliary = {},
): PcaAnalysisResult {
  const standardize = spec.standardize ?? true;
  const nVars = variables.length;
  const nRows = nVars > 0 ? maxOfAll(variables.map((v) => v.values.length)) : 0;
  const rows: (number | null | undefined)[][] = Array.from({ length: nRows }, (_, r) =>
    variables.map((v) => v.values[r]),
  );
  const keep = rows.map((row) => row.every(isNum));
  const complete = rows.filter((_, r) => keep[r]) as number[][];
  const align = <T>(vals: readonly (T | null)[]): (T | null)[] => {
    const out: (T | null)[] = [];
    for (let r = 0; r < nRows; r++) if (keep[r]) out.push(vals[r] ?? null);
    return out;
  };

  const legacyK = spec.selection === undefined ? spec.maxComponents : undefined;
  const res = pca(rows, {
    standardize,
    ...(legacyK !== undefined ? { maxComponents: legacyK } : {}),
    variableIds: variables.map((v) => v.id),
    variableNames: variables.map((v) => v.name),
    ...(aux.sampleLabels ? { sampleLabels: aux.sampleLabels } : {}),
    ...(aux.sampleGroups ? { sampleGroups: aux.sampleGroups } : {}),
  });
  const out: PcaAnalysisResult = { ...res };
  const warnings: string[] = [];
  const n = res.nSamples;
  if (res.eigenvalues.length === 0) return out;

  // Means and SDs of the rows analyzed.
  const means = Array.from({ length: nVars }, (_, j) => complete.reduce((s, r) => s + r[j]!, 0) / n);
  const sds = means.map((m, j) => Math.sqrt(complete.reduce((s, r) => s + (r[j]! - m) ** 2, 0) / (n - 1)));
  out.means = means;
  out.sds = sds;
  if (standardize && sds.some((s) => !(s > 0))) {
    warnings.push('A variable has the same value in every row; it cannot be standardized and contributes nothing.');
  }

  // Selection.
  let k = res.eigenvalues.length;
  if (spec.selection) {
    const sel = spec.selection;
    let thresholds: number[] | undefined;
    if (sel.method === 'parallel') {
      thresholds = parallelAnalysisThresholds(n, sds, standardize, {
        simulations: sel.simulations,
        percentile: sel.percentile,
        seed: sel.seed,
      });
    }
    k = selectComponents(res.eigenvalues, sel, thresholds);
    if (k === 0) {
      warnings.push(
        sel.method === 'parallel'
          ? `No PC has an eigenvalue above the ${sel.percentile ?? 95}th percentile of the simulated eigenvalues. PC1 is reported so there is something to graph; treat it with caution.`
          : 'No PC meets the selection rule. PC1 is reported so there is something to graph; treat it with caution.',
      );
      k = 1;
    }
    out.selection = {
      method: sel.method,
      ...(sel.method === 'parallel'
        ? { simulations: sel.simulations ?? 1000, percentile: sel.percentile ?? 95, seed: sel.seed ?? 1, simulatedThresholds: thresholds }
        : {}),
      ...(sel.method === 'eigenvalue' ? { cutoff: sel.cutoff ?? 1 } : {}),
      ...(sel.method === 'variance' ? { percent: sel.percent ?? 75 } : {}),
    };
    out.scores = res.scores.map((row) => row.slice(0, k));
    out.loadings = res.loadings.map((row) => row.slice(0, k));
  }
  out.selectedComponents = k;

  const eig = res.eigenvalues;
  const scale = sds.map((s) => (standardize ? s : 1));
  const tables: NonNullable<PcaAnalysisResult['tables']> = {};
  const want = spec.tables ?? {};
  if (want.data) {
    tables.data = complete.map((r) => r.map((v, j) => (scale[j]! > 0 ? (v - means[j]!) / scale[j]! : 0)));
  }
  if (want.eigenvectors) tables.eigenvectors = out.loadings.map((row) => [...row]);
  if (want.contributionVariables) tables.contributionVariables = out.loadings.map((row) => row.map((v) => v * v));
  if (want.correlationVariablesPcs) {
    tables.correlationVariablesPcs = out.loadings.map((row, j) =>
      row.map((v, c) => {
        const sd = standardize ? 1 : sds[j]!;
        return sd > 0 ? (v * Math.sqrt(eig[c]!)) / sd : NaN;
      }),
    );
  }
  if (want.contributionCases) {
    const ss = Array.from({ length: k }, (_, c) => out.scores.reduce((s, row) => s + row[c]! * row[c]!, 0));
    tables.contributionCases = out.scores.map((row) => row.map((v, c) => (ss[c]! > 0 ? (v * v) / ss[c]! : 0)));
  }
  if (want.variableMatrix) {
    const cov = Array.from({ length: nVars }, (_, i) =>
      Array.from({ length: nVars }, (__, j) => complete.reduce((s, r) => s + (r[i]! - means[i]!) * (r[j]! - means[j]!), 0) / (n - 1)),
    );
    tables.variableMatrix = standardize
      ? {
          kind: 'correlation',
          values: cov.map((row, i) => row.map((v, j) => (sds[i]! > 0 && sds[j]! > 0 ? v / (sds[i]! * sds[j]!) : NaN))),
        }
      : { kind: 'covariance', values: cov };
  }
  if (Object.keys(tables).length > 0) out.tables = tables;

  const gv: NonNullable<PcaAnalysisResult['graphVariables']> = {};
  if (aux.color) gv.color = { name: aux.color.name, values: align(aux.color.values) };
  if (aux.size) gv.size = { name: aux.size.name, values: align(aux.size.values) };
  if (aux.line) gv.line = { name: aux.line.name, values: align(aux.line.values) };
  if (Object.keys(gv).length > 0) out.graphVariables = gv;

  if (aux.response) {
    const y = align(aux.response.values).map((v) => (isNum(v) ? v : null));
    const fit = pcrFit(out.scores, y, k, out.loadings, means, scale, res.variableNames);
    if (fit) {
      out.pcr = {
        responseId: aux.response.id,
        responseName: aux.response.name,
        nSkipped: n - fit.nRows,
        ...fit,
      };
    } else {
      warnings.push(
        `Principal component regression of ${aux.response.name} needs more rows with a value of ${aux.response.name} than selected PCs + 1.`,
      );
    }
  }

  if (warnings.length) out.warnings = warnings;
  return out;
}
