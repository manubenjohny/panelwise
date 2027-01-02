import { tQuantile, tSf } from '../math/index.js';
import type { MultipleTTestsResult, MultipleTTestsRow, MultipleTTestsSpec } from '../schema/types.js';
import { mannWhitneyU, wilcoxonSignedRank } from './nonparametric.js';
import {
  adjustBenjaminiHochberg,
  adjustBenjaminiKriegerYekutieli,
  adjustBenjaminiYekutieli,
  adjustBonferroni,
  adjustHolmSidak,
  adjustSidak,
} from './posthoc.js';
import { welchSatterthwaiteDf } from './scale-free.js';

/**
 * One comparison of data set A with data set B at each row (Prism's "Multiple t tests — one per
 * row"), with the P values corrected for the number of rows tested.
 *
 * Each row supplies either raw replicates (`a`, `b`; paired tests pair them by replicate position) or
 * summary data (mean, SD, n) for unpaired parametric tests.
 */
export interface MultipleTTestsRowInput {
  label: string;
  a: number[];
  b: number[];
  /** Summary data instead of replicates (unpaired parametric tests only). */
  summaryA?: { mean: number; sd: number; n: number };
  summaryB?: { mean: number; sd: number; n: number };
}

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const variance = (v: number[]) => {
  if (v.length < 2) return Number.NaN;
  const m = mean(v);
  return v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1);
};
const twoSidedP = (t: number, df: number) => {
  if (Number.isNaN(t) || !(df > 0)) return Number.NaN;
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, 2 * tSf(Math.abs(t), df));
};

export function runMultipleTTests(
  rows: MultipleTTestsRowInput[],
  spec: MultipleTTestsSpec,
  names: { a: string; b: string },
): MultipleTTestsResult {
  const alpha = spec.alpha ?? 0.05;
  const paired = spec.paired === true;
  const nonparametric = spec.nonparametric === true;
  const pooled = !nonparametric && spec.pooledSd === true;
  const welch = !nonparametric && !paired && !pooled && spec.welch === true;
  const correction = spec.correction ?? 'bky_fdr';
  const fdrQ = spec.fdrQ ?? 0.01;
  const warnings: string[] = [];

  // Per-row summaries (parametric) — from replicates, or as entered.
  type Stat = { label: string; nA: number; nB: number; mA: number; mB: number; vA: number; vB: number; nD: number; mD: number; vD: number };
  const stats: Stat[] = rows.map((r) => {
    if (r.summaryA && r.summaryB) {
      return {
        label: r.label,
        nA: r.summaryA.n,
        nB: r.summaryB.n,
        mA: r.summaryA.mean,
        mB: r.summaryB.mean,
        vA: r.summaryA.sd ** 2,
        vB: r.summaryB.sd ** 2,
        nD: 0,
        mD: Number.NaN,
        vD: Number.NaN,
      };
    }
    const d: number[] = [];
    if (paired) {
      const k = Math.min(r.a.length, r.b.length);
      for (let i = 0; i < k; i++) if (Number.isFinite(r.a[i]!) && Number.isFinite(r.b[i]!)) d.push(r.a[i]! - r.b[i]!);
    }
    const a = r.a.filter(Number.isFinite);
    const b = r.b.filter(Number.isFinite);
    return {
      label: r.label,
      nA: a.length,
      nB: b.length,
      mA: a.length ? mean(a) : Number.NaN,
      mB: b.length ? mean(b) : Number.NaN,
      vA: variance(a),
      vB: variance(b),
      nD: d.length,
      mD: d.length ? mean(d) : Number.NaN,
      vD: variance(d),
    };
  });

  // "Assume consistent scatter": one SD pooled over every row (more degrees of freedom).
  let pooledVar = Number.NaN;
  let pooledDf = 0;
  if (pooled) {
    let ss = 0;
    for (const st of stats) {
      if (paired) {
        if (st.nD >= 2) {
          ss += (st.nD - 1) * st.vD;
          pooledDf += st.nD - 1;
        }
      } else {
        if (st.nA >= 2) {
          ss += (st.nA - 1) * st.vA;
          pooledDf += st.nA - 1;
        }
        if (st.nB >= 2) {
          ss += (st.nB - 1) * st.vB;
          pooledDf += st.nB - 1;
        }
      }
    }
    pooledVar = pooledDf > 0 ? ss / pooledDf : Number.NaN;
  }

  const out: Array<Omit<MultipleTTestsRow, 'adjustedPValue' | 'significant'>> = rows.map((r, i) => {
    const st = stats[i]!;
    const base = { rowLabel: r.label, nA: st.nA, nB: st.nB, meanA: st.mA, meanB: st.mB, difference: paired ? st.mD : st.mA - st.mB };
    if (nonparametric) {
      const res = paired
        ? wilcoxonSignedRank(r.a, r.b, { alpha })
        : mannWhitneyU(r.a, r.b, { alpha });
      const enough = paired ? st.nD >= 1 : st.nA >= 1 && st.nB >= 1;
      return {
        ...base,
        // A − B, like every other variant. wilcoxonSignedRank(a, b) estimates the median of b − a, so
        // negate its Hodges–Lehmann estimate (the median of Walsh averages flips sign with the data).
        // `0 - x` keeps NaN and never yields −0.
        difference: paired ? 0 - res.difference : res.difference,
        se: Number.NaN,
        statistic: enough ? res.statistic : Number.NaN,
        // Wilcoxon / Mann-Whitney only ever report W or U here.
        statisticName: res.statisticName as 'W' | 'U',
        df: Number.NaN,
        pValue: enough ? res.pValue : Number.NaN,
      };
    }
    let se = Number.NaN;
    let df = Number.NaN;
    if (paired) {
      const v = pooled ? pooledVar : st.vD;
      se = st.nD >= 1 ? Math.sqrt(v / st.nD) : Number.NaN;
      df = pooled ? pooledDf : st.nD - 1;
    } else if (pooled) {
      se = Math.sqrt(pooledVar * (1 / st.nA + 1 / st.nB));
      df = pooledDf;
    } else if (welch) {
      const qa = st.vA / st.nA;
      const qb = st.vB / st.nB;
      se = Math.sqrt(qa + qb);
      // No scatter in either group makes Welch's df 0/0: use nA + nB − 2, as the Welch t test does,
      // so the row is tested (and counted in the correction) by the no-scatter rule below.
      df = qa + qb === 0 ? st.nA + st.nB - 2 : welchSatterthwaiteDf(qa, st.nA - 1, qb, st.nB - 1);
    } else {
      df = st.nA + st.nB - 2;
      const sp = ((st.nA - 1) * st.vA + (st.nB - 1) * st.vB) / df;
      se = Math.sqrt(sp * (1 / st.nA + 1 / st.nB));
    }
    // No scatter at all: an exact difference is infinitely significant, no difference is not.
    const t = se > 0 ? base.difference / se : base.difference === 0 ? 0 : Math.sign(base.difference) * Infinity;
    const ok = Number.isFinite(se) && se >= 0 && df > 0 && Number.isFinite(base.difference);
    return {
      ...base,
      se,
      statistic: ok ? t : Number.NaN,
      statisticName: 't' as const,
      df: ok ? df : Number.NaN,
      pValue: ok ? twoSidedP(t, df) : Number.NaN,
      ...(ok && Number.isFinite(df)
        ? { ciLower: base.difference - tQuantile(1 - alpha / 2, df) * se, ciUpper: base.difference + tQuantile(1 - alpha / 2, df) * se }
        : {}),
    };
  });

  const skipped = out.filter((r) => !Number.isFinite(r.pValue)).map((r) => r.rowLabel);
  if (skipped.length > 0) {
    warnings.push(`Not enough values to compare in row(s): ${skipped.join(', ')}. These rows are left out of the correction.`);
  }

  const raw = out.map((r) => r.pValue);
  let adjusted: number[];
  let discoveries: boolean[] | null = null;
  switch (correction) {
    case 'bky_fdr': {
      const bky = adjustBenjaminiKriegerYekutieli(raw, fdrQ);
      adjusted = bky.qValues;
      discoveries = bky.discoveries;
      break;
    }
    case 'bh_fdr':
      adjusted = adjustBenjaminiHochberg(raw);
      break;
    case 'by_fdr':
      adjusted = adjustBenjaminiYekutieli(raw);
      break;
    case 'holm_sidak':
      adjusted = adjustHolmSidak(raw);
      break;
    case 'sidak':
      adjusted = adjustSidak(raw);
      break;
    case 'bonferroni':
      adjusted = adjustBonferroni(raw);
      break;
    default:
      adjusted = [...raw];
  }
  const isFdr = correction === 'bky_fdr' || correction === 'bh_fdr' || correction === 'by_fdr';
  const threshold = isFdr ? fdrQ : alpha;

  return {
    kind: 'multiple_t_tests',
    groupAName: names.a,
    groupBName: names.b,
    paired,
    nonparametric,
    pooledSd: pooled,
    welch,
    correction,
    alpha,
    fdrQ,
    rows: out.map((r, i) => {
      const adj = adjusted[i]!;
      return {
        ...r,
        adjustedPValue: adj,
        significant: discoveries ? discoveries[i]! : Number.isFinite(adj) && adj < threshold,
      };
    }),
    ...(warnings.length ? { warnings } : {}),
  };
}
