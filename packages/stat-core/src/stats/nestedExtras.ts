/**
 * Prism's nested t test / nested one-way ANOVA options on top of the REML engine in nested.ts:
 *
 *  - Denominator df: Kenward-Roger (pbkrtest::vcovAdj + Lb_ddf / .KR_adjust, the reference used
 *    by lmerTest), Satterthwaite (the existing engine), or Legacy (the df of the matching ANOVA error
 *    term: number of subcolumns minus number of groups; N - groups once the nested term is removed).
 *  - A nested-factor variance estimated as zero: keep the term with variance 0, remove the term and
 *    fit the simpler model (Prism then uses Legacy df), or allow a negative variance estimate
 *    (unbounded REML, as SAS PROC MIXED NOBOUND).
 *  - Report the difference as A - B instead of B - A, REML goodness of fit, conditional residuals.
 *
 * The model is y_gbk = mu_g + u_b + e_gbk with u_b ~ N(0, s_u²) per subcolumn b and e ~ N(0, s_e²).
 * With X the group indicators every matrix the REML / KR algebra needs is diagonal in the groups,
 * so everything below is closed form:
 *   lambda_b = s_e² + m_b s_u²,  Phi_gg = 1 / sum_{b in g} m_b / lambda_b,
 *   D_1 = X'V⁻¹ZZ'V⁻¹X = diag sum m_b²/lambda_b²,  D_2 = X'V⁻²X = diag sum m_b/lambda_b²,
 *   Q_ij = diag sum m_b mu_i mu_j / lambda_b³ (mu_1 = m_b, mu_2 = 1),
 *   tr(V⁻¹G_iV⁻¹G_j): T_11 = sum m²/lambda², T_12 = sum m/lambda², T_22 = sum 1/lambda² + (m-1)/s_e⁴.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  brentMinimize,
  brentRoot,
  fSf,
  matZeros,
  symmetricEigen,
  tQuantile,
  tTwoSidedP,
} from '../math/index.js';
import { formatSignificanceStars } from '../schema/index.js';
import type {
  NestedModelResult,
  NestedModelSpec,
  NestedPrismExtras,
  PostHocResult,
  PostHocSpec,
  ResidualOptions,
} from '../schema/types.js';
import { residualDiagnostics } from './anova.js';
import { cleanFinite } from './descriptive.js';
import { fitNestedModel, type NestedGroupInput } from './nested.js';
import { runPostHoc, type GroupStatsInput } from './posthoc.js';
import { fitRemlRandomIntercept } from './reml.js';
import { maxOfAll } from '../math/spread-safe.js';

export type NestedDfMethod = NonNullable<NestedModelSpec['dfMethod']>;
export type NestedZeroVariance = NonNullable<NestedModelSpec['zeroVariance']>;

export interface NestedPrismOptions {
  alpha?: number;
  postHoc?: PostHocSpec;
  dfMethod?: NestedDfMethod;
  zeroVariance?: NestedZeroVariance;
  swapDirection?: boolean;
  goodnessOfFit?: boolean;
  residuals?: ResidualOptions;
}

interface Sub {
  g: number;
  m: number;
  mean: number;
  ssw: number;
  values: number[];
}

type Mat = number[][];

const zeros = (r: number, c: number): Mat => Array.from({ length: r }, () => new Array<number>(c).fill(0));
const mul = (A: Mat, B: Mat): Mat =>
  A.map((row) => B[0]!.map((_, j) => row.reduce((s, a, k) => s + a * B[k]![j]!, 0)));
const tr = (A: Mat): number => A.reduce((s, row, i) => s + row[i]!, 0);
const transpose = (A: Mat): Mat => A[0]!.map((_, j) => A.map((row) => row[j]!));
const diag = (v: readonly number[]): Mat => v.map((x, i) => v.map((_, j) => (i === j ? x : 0)));

function inv(A: Mat): Mat | null {
  const n = A.length;
  const M = A.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[p]![c]!)) p = r;
    if (!(Math.abs(M[p]![c]!) > 1e-300)) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    const piv = M[c]![c]!;
    for (let j = 0; j < 2 * n; j++) M[c]![j] = M[c]![j]! / piv;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r]![c]!;
      if (f === 0) continue;
      for (let j = 0; j < 2 * n; j++) M[r]![j] = M[r]![j]! - f * M[c]![j]!;
    }
  }
  return M.map((row) => row.slice(n));
}

/** Profiled REML deviance pieces for theta = s_u² / s_e² (the same criterion as lme4). */
function remlProfile(subs: readonly Sub[], K: number, theta: number) {
  const N = subs.reduce((a, s) => a + s.m, 0);
  const df = N - K;
  const sumW = new Array<number>(K).fill(0);
  const sumWy = new Array<number>(K).fill(0);
  let logDetV = 0;
  for (const s of subs) {
    const d = 1 + s.m * theta;
    const w = s.m / d;
    logDetV += Math.log(d);
    sumW[s.g] = sumW[s.g]! + w;
    sumWy[s.g] = sumWy[s.g]! + w * s.mean;
  }
  const beta = sumW.map((w, g) => sumWy[g]! / w);
  let quad = 0;
  for (const s of subs) {
    const d = 1 + s.m * theta;
    quad += s.ssw + (s.m / d) * (s.mean - beta[s.g]!) ** 2;
  }
  const logDetXtVX = sumW.reduce((a, w) => a + Math.log(w), 0);
  const sigma2E = Math.max(1e-300, quad / df);
  const nll = 0.5 * (df * Math.log(2 * Math.PI) + logDetV + logDetXtVX + df * Math.log(sigma2E) + df);
  const valid = subs.every((s) => 1 + s.m * theta > 0) && sumW.every((w) => w > 0);
  return { nll: valid && Number.isFinite(nll) ? nll : Infinity, beta, sigma2E };
}

/** d(-log L_R)/d theta of the profiled REML criterion (same algebra as reml.ts evalProfileGrad). */
function remlProfileGrad(subs: readonly Sub[], K: number, theta: number): number {
  const N = subs.reduce((a, s) => a + s.m, 0);
  const df = N - K;
  const sumW = new Array<number>(K).fill(0);
  const sumWy = new Array<number>(K).fill(0);
  for (const s of subs) {
    const w = s.m / (1 + s.m * theta);
    sumW[s.g] = sumW[s.g]! + w;
    sumWy[s.g] = sumWy[s.g]! + w * s.mean;
  }
  const beta = sumW.map((w, g) => sumWy[g]! / w);
  let tr1 = 0;
  let trCM = 0;
  let quad = 0;
  let quadG = 0;
  for (const s of subs) {
    const d = 1 + s.m * theta;
    const e = s.mean - beta[s.g]!;
    tr1 += s.m / d;
    trCM += (s.m * s.m) / (d * d) / sumW[s.g]!;
    quad += s.ssw + (s.m / d) * e * e;
    quadG += ((s.m * e) / d) ** 2;
  }
  return 0.5 * (tr1 - trCM - (df / quad) * quadG);
}

export interface NestedInference {
  beta: number[];
  /** Covariance of beta used for tests and CIs (KR-adjusted for Kenward-Roger). */
  cov: Mat;
  /** Unadjusted REML covariance Phi. */
  phi: Mat;
  /** df for a single contrast c'beta. */
  df1D: (c: readonly number[]) => number;
  /** Wald F test of L beta = 0 with the chosen df method. */
  testF: (L: Mat) => { f: number; dfNum: number; dfDen: number; pValue: number };
}

/**
 * Inference at given variance components with Kenward-Roger, (expected-information) Satterthwaite or
 * Legacy denominator df. `varU` may be negative (NOBOUND); `withTerm` false = random term removed.
 */
export function nestedInference(
  subs: readonly Sub[],
  K: number,
  varU: number,
  varE: number,
  dfMethod: NestedDfMethod,
  withTerm = true,
): NestedInference {
  const N = subs.reduce((a, s) => a + s.m, 0);
  const nSub = subs.length;
  const su = withTerm ? varU : 0;
  const lam = subs.map((s) => varE + s.m * su);
  const sumA = new Array<number>(K).fill(0);
  const sumAy = new Array<number>(K).fill(0);
  const D1 = new Array<number>(K).fill(0);
  const D2 = new Array<number>(K).fill(0);
  const Q11 = new Array<number>(K).fill(0);
  const Q12 = new Array<number>(K).fill(0);
  const Q22 = new Array<number>(K).fill(0);
  let T11 = 0;
  let T12 = 0;
  let T22 = 0;
  subs.forEach((s, b) => {
    const l = lam[b]!;
    sumA[s.g] = sumA[s.g]! + s.m / l;
    sumAy[s.g] = sumAy[s.g]! + (s.m / l) * s.mean;
    D1[s.g] = D1[s.g]! + (s.m * s.m) / (l * l);
    D2[s.g] = D2[s.g]! + s.m / (l * l);
    Q11[s.g] = Q11[s.g]! + (s.m * s.m * s.m) / (l * l * l);
    Q12[s.g] = Q12[s.g]! + (s.m * s.m) / (l * l * l);
    Q22[s.g] = Q22[s.g]! + s.m / (l * l * l);
    T11 += (s.m * s.m) / (l * l);
    T12 += s.m / (l * l);
    T22 += 1 / (l * l) + (s.m - 1) / (varE * varE);
  });
  const beta = sumAy.map((v, g) => v / sumA[g]!);
  const phiD = sumA.map((a) => 1 / a);
  const phi = diag(phiD);

  // Expected REML information for (s_u², s_e²) and W = its inverse (pbkrtest: 2 * solve(IE2)).
  let W: Mat | null = null;
  if (withTerm) {
    const D = [D1, D2];
    const Q = [
      [Q11, Q12],
      [Q12, Q22],
    ];
    const T = [
      [T11, T12],
      [T12, T22],
    ];
    const IE2 = zeros(2, 2);
    for (let i = 0; i < 2; i++) {
      for (let j = 0; j < 2; j++) {
        let v = T[i]![j]!;
        for (let g = 0; g < K; g++) {
          v += -2 * phiD[g]! * Q[i]![j]![g]! + phiD[g]! * phiD[g]! * D[i]![g]! * D[j]![g]!;
        }
        IE2[i]![j] = v;
      }
    }
    const IEinv = inv(IE2);
    W = IEinv ? IEinv.map((row) => row.map((v) => 2 * v)) : null;
  }

  // Kenward-Roger adjusted covariance Phi_A = Phi + 2 Phi U Phi, U = sum W_ij (Q_ij - D_i Phi D_j).
  let cov = phi;
  if (dfMethod === 'kenward_roger' && W) {
    const D = [D1, D2];
    const Q = [
      [Q11, Q12],
      [Q12, Q22],
    ];
    const adj = phiD.map((p, g) => {
      let u = 0;
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) u += W![i]![j]! * (Q[i]![j]![g]! - D[i]![g]! * p * D[j]![g]!);
      }
      return p + 2 * p * p * u;
    });
    cov = diag(adj);
  }

  const legacyDf = withTerm ? nSub - K : N - K;
  const quad = (A: Mat, c: readonly number[]) =>
    c.reduce((s, ci, i) => s + ci * A[i]!.reduce((t, a, j) => t + a * c[j]!, 0), 0);

  /** Satterthwaite / KR (identical for one contrast) df: 2 (c'Phi c)² / (g' W g), g_i = c' Phi D_i Phi c. */
  const satterthwaiteDf = (c: readonly number[]): number => {
    if (!W) return legacyDf;
    const v = quad(phi, c);
    const g1 = c.reduce((s, ci, i) => s + ci * ci * phiD[i]! * phiD[i]! * D1[i]!, 0);
    const g2 = c.reduce((s, ci, i) => s + ci * ci * phiD[i]! * phiD[i]! * D2[i]!, 0);
    const den = g1 * g1 * W[0]![0]! + 2 * g1 * g2 * W[0]![1]! + g2 * g2 * W[1]![1]!;
    if (!(den > 0) || !(v > 0)) return legacyDf;
    return (2 * v * v) / den;
  };

  const df1D = (c: readonly number[]): number => {
    if (dfMethod === 'legacy' || !withTerm) return legacyDf;
    const nu = satterthwaiteDf(c);
    // The existing Satterthwaite engine keeps df within [1, N - p]; do the same.
    return dfMethod === 'satterthwaite' ? Math.max(1, Math.min(N - K, nu)) : nu;
  };

  const testF = (L: Mat): { f: number; dfNum: number; dfDen: number; pValue: number } => {
    const q = L.length;
    const Lb = L.map((row) => row.reduce((s, l, j) => s + l * beta[j]!, 0));
    const LCL = mul(mul(L, cov), transpose(L));
    const LCLinv = inv(LCL);
    if (!LCLinv) return { f: NaN, dfNum: q, dfDen: NaN, pValue: NaN };
    const wald = Lb.reduce((s, a, i) => s + a * LCLinv[i]!.reduce((t, x, j) => t + x * Lb[j]!, 0), 0);
    let f = Math.max(0, wald / q);
    let dfDen: number;
    if (dfMethod === 'legacy' || !withTerm || !W) {
      dfDen = legacyDf;
    } else if (dfMethod === 'kenward_roger') {
      // pbkrtest .KR_adjust: Theta = L'(L Phi_A L')⁻¹L, u_i = Theta Phi P_i Phi (P_i = -D_i).
      const Theta = mul(mul(transpose(L), LCLinv), L);
      const P = [diag(D1.map((x) => -x)), diag(D2.map((x) => -x))];
      const U = P.map((Pi) => mul(mul(mul(Theta, phi), Pi), phi));
      let A1 = 0;
      let A2 = 0;
      for (let i = 0; i < 2; i++) {
        for (let j = 0; j < 2; j++) {
          A1 += W[i]![j]! * tr(U[i]!) * tr(U[j]!);
          A2 += W[i]![j]! * tr(mul(U[i]!, U[j]!));
        }
      }
      const B = (A1 + 6 * A2) / (2 * q);
      const g = ((q + 1) * A1 - (q + 4) * A2) / ((q + 2) * A2);
      const c1 = g / (3 * q + 2 * (1 - g));
      const c2 = (q - g) / (3 * q + 2 * (1 - g));
      const c3 = (q + 2 - g) / (3 * q + 2 * (1 - g));
      let V0 = 1 + c1 * B;
      const V1 = 1 - c2 * B;
      const V2 = 1 - c3 * B;
      if (Math.abs(V0) < 1e-10) V0 = 0;
      const ratio = Math.abs(1 - A2 / q) < 1e-14 && Math.abs(V1) < 1e-14 ? 1 : (1 - A2 / q) / V1;
      const rho = (1 / q) * ratio * ratio * (V0 / V2);
      dfDen = 4 + (q + 2) / (q * rho - 1);
      const scaling = Math.abs(dfDen - 4) < 1e-10 ? 1 : (dfDen * (1 - A2 / q)) / (dfDen - 2);
      f *= scaling;
    } else {
      // Satterthwaite for q df (Fai & Cornelius 1996), as in the existing engine.
      const M = matZeros(q, q);
      for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) M.data[i * q + j] = LCL[i]![j]!;
      const eig = symmetricEigen(M);
      let E = 0;
      let valid = 0;
      let nuSum = 0;
      for (let m = 0; m < q; m++) {
        const lm = beta.map((_, j) => L.reduce((s, row, i) => s + eig.eigenvectors.data[i * q + m]! * row[j]!, 0));
        const nu = df1D(lm);
        nuSum += nu;
        if (nu > 2) {
          E += nu / (nu - 2);
          valid++;
        }
      }
      dfDen = valid === q && E > q ? (2 * E) / (E - q) : nuSum / q;
      dfDen = Math.max(1, Math.min(N - K, dfDen));
    }
    const pValue = Number.isFinite(f) && dfDen > 0 ? fSf(f, q, dfDen) : NaN;
    return { f, dfNum: q, dfDen, pValue };
  };

  return { beta, cov, phi, df1D, testF };
}

export type NestedPrismResult = NestedModelResult & { prism: NestedPrismExtras; warnings?: string[] };

function collectSubs(groups: readonly NestedGroupInput[]): Sub[] {
  const subs: Sub[] = [];
  groups.forEach((grp, g) => {
    for (const rep of grp.replicates) {
      const vals = Array.from(cleanFinite(rep.values));
      if (vals.length === 0) continue;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      subs.push({ g, m: vals.length, mean, ssw: vals.reduce((a, v) => a + (v - mean) ** 2, 0), values: vals });
    }
  });
  return subs;
}

/**
 * Nested t test / nested one-way ANOVA with Prism's options. With Satterthwaite df and the
 * "restrict to zero, keep the term" choice the inferential numbers are exactly fitNestedModel's.
 */
export function fitNestedModelPrism(
  groups: readonly NestedGroupInput[],
  method: 'nested_t' | 'nested_one_way_anova',
  options: NestedPrismOptions = {},
): NestedPrismResult {
  const alpha = options.alpha ?? 0.05;
  const dfMethod: NestedDfMethod = options.dfMethod ?? 'satterthwaite';
  const zeroVariance: NestedZeroVariance = options.zeroVariance ?? 'restrict';
  const base = fitNestedModel(groups, method, { alpha, postHoc: options.postHoc });
  const K = groups.length;
  const subs = collectSubs(groups);
  const N = subs.reduce((a, s) => a + s.m, 0);
  const notes: string[] = [];
  const prism: NestedPrismExtras = {
    dfMethod,
    zeroVariance,
    randomTermRemoved: false,
    negativeVariance: false,
    notes,
  };
  if (!base.converged || K < 2 || N <= K) return { ...base, prism };

  // REML fit with the variance restricted to >= 0 (the existing engine).
  const y: number[] = [];
  const keys: string[] = [];
  subs.forEach((s, b) => s.values.forEach((v) => (y.push(v), keys.push(String(b)))));
  const X = matZeros(N, K);
  let row = 0;
  for (const s of subs) for (let t = 0; t < s.m; t++) X.data[row++ * K + s.g] = 1;
  const fit = fitRemlRandomIntercept(Float64Array.from(y), X, keys);

  let varU = fit.varU;
  let varE = fit.varE;
  let withTerm = true;
  if (fit.singularBoundary && zeroVariance === 'remove') {
    withTerm = false;
    varU = 0;
    prism.randomTermRemoved = true;
    notes.push(
      'The variance of the nested factor was estimated to be zero, so the term was removed and a simpler model fit (each value treated as independent). Legacy degrees of freedom are used.',
    );
  } else if (fit.singularBoundary && zeroVariance === 'negative') {
    // Search theta in (-1/m_max, 0] as u = ln(1 + m_max theta), which keeps full precision near the
    // edge where the largest subcolumn's covariance matrix becomes singular.
    const mMax = maxOfAll(subs.map((s) => s.m));
    const thetaMin = -1 / mMax;
    const uLo = -30;
    const thetaOf = (u: number) => Math.expm1(u) / mMax;
    const bestU = brentMinimize((u) => remlProfile(subs, K, thetaOf(u)).nll, uLo, 0, 1e-14, 300);
    const best = { x: thetaOf(bestU.x), fx: bestU.fx };
    // Polish to the exact score root (Brent minimisation alone is limited to ~sqrt(eps)).
    if (best.x < 0 && bestU.x - uLo >= 1e-3) {
      const g = (th: number) => remlProfileGrad(subs, K, th);
      const a = thetaOf(Math.max(uLo, bestU.x - 1e-3));
      const b = Math.min(0, thetaOf(bestU.x + 1e-3));
      if (g(a) * g(b) < 0) {
        const root = brentRoot(g, a, b, 1e-15, 200);
        const fr = remlProfile(subs, K, root).nll;
        if (fr <= best.fx + 1e-12) {
          best.x = root;
          best.fx = fr;
        }
      }
    }
    const at0 = remlProfile(subs, K, 0);
    const atEdge = bestU.x - uLo < 1e-3 || best.x - thetaMin < 1e-9 * Math.abs(thetaMin);
    if (atEdge && best.fx < at0.nll) {
      // No interior maximum: the REML likelihood keeps rising until a subcolumn's covariance
      // matrix becomes singular, so there is no unbounded estimate to report.
      notes.push(
        'An unbounded (negative) variance estimate does not exist for these data: the REML likelihood keeps increasing until the covariance matrix of a subcolumn becomes singular. The variance was restricted to zero instead.',
      );
    } else if (best.fx < at0.nll && best.x < 0) {
      const prof = remlProfile(subs, K, best.x);
      varE = prof.sigma2E;
      varU = best.x * varE;
      prism.negativeVariance = true;
      notes.push('The variance of the nested factor is negative (unbounded REML estimate, as SAS NOBOUND).');
    }
  }
  const effDf: NestedDfMethod = withTerm ? dfMethod : 'legacy';
  if (!withTerm && dfMethod !== 'legacy') {
    notes.push(`${dfMethod === 'kenward_roger' ? 'Kenward-Roger' : 'Satterthwaite'} df need every variance component, so Legacy df were used.`);
  }

  const useBase = withTerm && effDf === 'satterthwaite' && !prism.negativeVariance;
  const inf = nestedInference(subs, K, varU, varE, effDf, withTerm);
  const beta = useBase ? Array.from(fit.beta) : inf.beta;

  let fixedEffect = base.fixedEffect;
  let groupSummaries = base.groupSummaries;
  let postHoc: PostHocResult | undefined = base.postHoc;

  if (!useBase) {
    if (method === 'nested_t' && K === 2) {
      const c = [-1, 1];
      const diff = beta[1]! - beta[0]!;
      const se = Math.sqrt(Math.max(0, inf.cov[0]![0]! + inf.cov[1]![1]! - 2 * inf.cov[0]![1]!));
      const df = inf.df1D(c);
      const t = se > 0 ? diff / se : diff === 0 ? 0 : Math.sign(diff) * Infinity;
      const pValue = Number.isFinite(t) && df > 0 ? tTwoSidedP(t, df) : t === 0 ? 1 : NaN;
      const crit = df > 0 ? tQuantile(1 - alpha / 2, df) : NaN;
      fixedEffect = {
        statistic: t,
        statisticName: 't',
        dfNum: 1,
        dfDen: df,
        pValue,
        difference: diff,
        se,
        ciLower: diff - crit * se,
        ciUpper: diff + crit * se,
        significant: pValue < alpha,
        stars: formatSignificanceStars(pValue),
      };
    } else {
      const L: Mat = Array.from({ length: K - 1 }, (_, j) =>
        Array.from({ length: K }, (_, l) => (l === 0 ? -1 : l === j + 1 ? 1 : 0)),
      );
      const om = inf.testF(L);
      fixedEffect = {
        statistic: om.f,
        statisticName: 'F',
        dfNum: om.dfNum,
        dfDen: om.dfDen,
        pValue: om.pValue,
        significant: om.pValue < alpha,
        stars: formatSignificanceStars(om.pValue),
      };
    }
    groupSummaries = base.groupSummaries.map((gs, g) => {
      const e = Array.from({ length: K }, (_, j) => (j === g ? 1 : 0));
      const se = Math.sqrt(Math.max(0, inf.cov[g]![g]!));
      const df = inf.df1D(e);
      const crit = df > 0 ? tQuantile(1 - alpha / 2, df) : NaN;
      return { ...gs, grandMean: beta[g]!, se, ciLower: beta[g]! - crit * se, ciUpper: beta[g]! + crit * se };
    });
    if (options.postHoc) {
      const stats: GroupStatsInput[] = groupSummaries.map((gs) => ({
        id: gs.groupId,
        name: gs.groupName,
        n: Math.max(1, gs.nBioReplicates),
        mean: gs.grandMean,
        variance: Math.max(0, varU) + varE,
      }));
      postHoc = runPostHoc(
        stats,
        { ...options.postHoc, alpha: options.postHoc.alpha ?? alpha },
        {
          msError: Math.max(0, varU) + varE,
          dfError: fixedEffect.dfDen,
          covMatrix: inf.cov,
          pairDf: (i, j) => inf.df1D(Array.from({ length: K }, (_, l) => (l === i ? 1 : l === j ? -1 : 0))),
        },
      );
    }
  }

  if (method === 'nested_t' && K === 2) {
    const nameA = groups[0]!.name;
    const nameB = groups[1]!.name;
    prism.differenceLabel = options.swapDirection ? `${nameA} - ${nameB}` : `${nameB} - ${nameA}`;
    if (options.swapDirection && fixedEffect.difference !== undefined) {
      fixedEffect = {
        ...fixedEffect,
        statistic: -fixedEffect.statistic,
        difference: -fixedEffect.difference,
        ciLower: fixedEffect.ciUpper !== undefined ? -fixedEffect.ciUpper : undefined,
        ciUpper: fixedEffect.ciLower !== undefined ? -fixedEffect.ciLower : undefined,
      };
    }
  }

  if (options.goodnessOfFit) {
    const prof = remlProfile(subs, K, withTerm ? varU / varE : 0);
    const nParams = K + (withTerm ? 2 : 1);
    const ll = -prof.nll;
    prism.goodnessOfFit = {
      remlLogLik: ll,
      remlCriterion: -2 * ll,
      aic: -2 * ll + 2 * nParams,
      bic: -2 * ll + Math.log(Math.max(1, N - K)) * nParams,
      parameters: nParams,
    };
  }

  if (options.residuals && Object.values(options.residuals).some(Boolean)) {
    const yy: number[] = [];
    const rr: number[] = [];
    for (const s of subs) {
      const b = beta[s.g]!;
      const lam = varE + s.m * varU;
      const u = withTerm && lam > 0 ? ((s.m * varU) / lam) * (s.mean - b) : 0;
      for (const v of s.values) {
        yy.push(v);
        rr.push(v - (b + u));
      }
    }
    prism.residualDiagnostics = residualDiagnostics(yy, rr, options.residuals, alpha);
  }

  const total = Math.max(0, varU) + varE;
  return {
    ...base,
    ...(useBase
      ? {}
      : {
          betweenBioVariance: varU,
          withinTechVariance: varE,
          icc: total > 0 ? Math.max(0, varU) / total : 0,
        }),
    fixedEffect,
    groupSummaries,
    postHoc,
    prism,
  };
}

