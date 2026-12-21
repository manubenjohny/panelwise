/**
 * Optional extras for the two-sample (t test family) analysis, as offered on Prism's t test
 * Options and Residuals tabs: descriptive statistics of the values analyzed, the AICc comparison of
 * the "one mean" and "two means" models (unpaired t test), residuals defined the way Prism defines
 * them for each test, the data behind the estimation / differences / ranks / correlation graphs, and
 * "How effective was the pairing?".
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { formatSignificanceStars } from '../schema/index.js';
import type {
  DescriptiveSummary,
  PairingEffectiveness,
  ResidualDiagnosticsResult,
  ResidualOptions,
  TwoSampleAicc,
  TwoSampleGraphData,
  TwoSampleTestSpec,
} from '../schema/types.js';
import { residualDiagnostics } from './anova.js';
import { cleanFinite, computeDescriptive, computeRanks, median } from './descriptive.js';
import { pearsonCorrelation, spearmanCorrelation } from './multivariate.js';
import { extractFinitePairs } from './ttest.js';

export interface TwoSampleExtras {
  descriptives?: DescriptiveSummary[];
  aicc?: TwoSampleAicc;
  residualDiagnostics?: ResidualDiagnosticsResult;
  graphData?: TwoSampleGraphData;
  pairingEffectiveness?: PairingEffectiveness;
}

export interface TwoSampleExtrasOptions {
  method: TwoSampleTestSpec['method'];
  alpha?: number;
  zeroHandling?: 'wilcoxon' | 'pratt';
  descriptives?: boolean;
  compareAicc?: boolean;
  residuals?: ResidualOptions;
  graphs?: boolean;
  groupAId: string;
  groupAName: string;
  groupBId: string;
  groupBName: string;
}

const isPairedMethod = (m: TwoSampleTestSpec['method']): boolean =>
  m === 'paired_t' || m === 'ratio_paired_t' || m === 'wilcoxon_signed_rank';

const sum = (v: readonly number[]): number => v.reduce((a, b) => a + b, 0);
const meanOf = (v: readonly number[]): number => (v.length ? sum(v) / v.length : NaN);
const ss = (v: readonly number[], c: number): number => v.reduce((a, x) => a + (x - c) * (x - c), 0);

/** AICc = N ln(SS/N) + 2K + 2K(K+1)/(N-K-1). */
function aiccOf(n: number, ssVal: number, k: number): number {
  if (!(n - k - 1 > 0) || !(ssVal > 0)) return NaN;
  return n * Math.log(ssVal / n) + 2 * k + (2 * k * (k + 1)) / (n - k - 1);
}

export function twoSampleAicc(a: readonly number[], b: readonly number[]): TwoSampleAicc {
  const all = [...a, ...b];
  const n = all.length;
  const ssNull = ss(all, meanOf(all));
  const ssAlt = ss(a, meanOf(a)) + ss(b, meanOf(b));
  const aiccNull = aiccOf(n, ssNull, 2);
  const aiccAlt = aiccOf(n, ssAlt, 3);
  const difference = aiccNull - aiccAlt;
  // Probability the alternative is correct: e^{-Δ/2} / (1 + e^{-Δ/2}) with Δ = AICc(alt) - AICc(null).
  const probabilityAlt = Number.isFinite(difference) ? 1 / (1 + Math.exp(-difference / 2)) : NaN;
  return {
    n,
    sumOfSquaresNull: ssNull,
    sumOfSquaresAlt: ssAlt,
    parametersNull: 2,
    parametersAlt: 3,
    aiccNull,
    aiccAlt,
    difference,
    probabilityNull: 1 - probabilityAlt,
    probabilityAlt,
    preferred: difference > 0 ? 'alternative' : 'null',
  };
}

function oneTailedPositive(r: number, twoSidedP: number): number {
  if (!Number.isFinite(r) || !Number.isFinite(twoSidedP)) return NaN;
  return r > 0 ? twoSidedP / 2 : 1 - twoSidedP / 2;
}

/**
 * Computes the requested extras from the raw A / B values (row-aligned for paired tests).
 */
export function twoSampleExtras(
  a: ArrayLike<number | null | undefined>,
  b: ArrayLike<number | null | undefined>,
  options: TwoSampleExtrasOptions,
): TwoSampleExtras {
  const alpha = options.alpha ?? 0.05;
  const method = options.method;
  const paired = isPairedMethod(method);
  let valsA: number[];
  let valsB: number[];
  if (paired) {
    const { aClean, bClean } = extractFinitePairs(a, b);
    valsA = Array.from(aClean);
    valsB = Array.from(bClean);
    if (method === 'ratio_paired_t') {
      const keep = valsA.map((v, i) => v > 0 && valsB[i]! > 0);
      valsA = valsA.filter((_, i) => keep[i]);
      valsB = valsB.filter((_, i) => keep[i]);
    }
  } else {
    valsA = Array.from(cleanFinite(a));
    valsB = Array.from(cleanFinite(b));
  }
  const diffs = paired
    ? valsA.map((va, i) =>
        method === 'ratio_paired_t' ? Math.log10(valsB[i]! / va) : valsB[i]! - va,
      )
    : [];

  const out: TwoSampleExtras = {};

  if (options.descriptives) {
    out.descriptives = [
      computeDescriptive(valsA, { groupId: options.groupAId, groupName: options.groupAName, alpha }),
      computeDescriptive(valsB, { groupId: options.groupBId, groupName: options.groupBName, alpha }),
    ];
  }

  if (options.compareAicc && method === 'student_t') {
    out.aicc = twoSampleAicc(valsA, valsB);
  }

  const res = options.residuals;
  if (res && Object.values(res).some(Boolean) && method !== 'kolmogorov_smirnov') {
    const y: number[] = [];
    const r: number[] = [];
    if (paired) {
      const centre = method === 'wilcoxon_signed_rank' ? median(diffs) : meanOf(diffs);
      for (const d of diffs) {
        y.push(d);
        r.push(d - centre);
      }
    } else {
      for (const vals of [valsA, valsB]) {
        const centre = method === 'mann_whitney' ? median(vals) : meanOf(vals);
        for (const v of vals) {
          y.push(v);
          r.push(v - centre);
        }
      }
    }
    if (y.length > 0) out.residualDiagnostics = residualDiagnostics(y, r, res, alpha);
  }

  if (options.graphs && method !== 'kolmogorov_smirnov') {
    const g: TwoSampleGraphData = { paired, valuesA: valsA, valuesB: valsB };
    if (paired) {
      g.differences = diffs;
      g.differencesLabel =
        method === 'ratio_paired_t'
          ? `log10(${options.groupBName} / ${options.groupAName})`
          : `${options.groupBName} - ${options.groupAName}`;
    }
    if (method === 'mann_whitney') {
      const ranks = computeRanks([...valsA, ...valsB]).ranks;
      g.ranksA = Array.from(ranks.subarray(0, valsA.length));
      g.ranksB = Array.from(ranks.subarray(valsA.length));
    }
    if (method === 'wilcoxon_signed_rank') {
      const pratt = options.zeroHandling === 'pratt';
      const used = pratt ? diffs : diffs.filter((d) => d !== 0);
      const ranks = computeRanks(used.map(Math.abs)).ranks;
      g.signedRanks = used.map((d, i) => Math.sign(d) * ranks[i]!);
    }
    out.graphData = g;
  }

  if ((method === 'paired_t' || method === 'wilcoxon_signed_rank') && valsA.length >= 3) {
    const spearman = method === 'wilcoxon_signed_rank';
    const c = spearman ? spearmanCorrelation(valsA, valsB, alpha) : pearsonCorrelation(valsA, valsB, alpha);
    const p = oneTailedPositive(c.r, c.pValue);
    out.pairingEffectiveness = {
      method: spearman ? 'spearman' : 'pearson',
      n: c.n,
      r: c.r,
      pValue: p,
      significant: Number.isFinite(p) && p < alpha,
      stars: formatSignificanceStars(p),
    };
  }

  return out;
}
