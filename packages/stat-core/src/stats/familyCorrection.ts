/**
 * One correction for a family of P values (pairs of rows, survival curves or variables), with the
 * same choices and conventions as Prism's "multiple t tests": FWER-adjusted P values (Bonferroni,
 * Šídák, Holm–Šídák) judged against alpha, or FDR q values (BH, BY, two-stage BKY) judged against Q.
 */

import type { FamilyCorrection } from '../schema/types.js';
import {
  adjustBenjaminiHochberg,
  adjustBenjaminiKriegerYekutieli,
  adjustBenjaminiYekutieli,
  adjustBonferroni,
  adjustHolmSidak,
  adjustSidak,
} from './posthoc.js';

export interface FamilyCorrectionResult {
  /** Adjusted P (q value for FDR corrections); NaN where the raw P is not finite. */
  adjusted: number[];
  /** Significant (FWER and none) or discovery (FDR). */
  significant: boolean[];
}

export function isFdrCorrection(c: FamilyCorrection): boolean {
  return c === 'bh_fdr' || c === 'by_fdr' || c === 'bky_fdr';
}

/**
 * Corrects `pValues` as a family. Non-finite P values are left out of the family (and stay NaN).
 * `alpha` is the threshold for FWER corrections and 'none'; `fdrQ` for the FDR corrections.
 */
export function correctFamily(
  pValues: readonly number[],
  correction: FamilyCorrection,
  alpha = 0.05,
  fdrQ = alpha,
): FamilyCorrectionResult {
  const idx: number[] = [];
  const raw: number[] = [];
  pValues.forEach((p, i) => {
    if (Number.isFinite(p)) {
      idx.push(i);
      raw.push(p);
    }
  });
  let adj: number[];
  let discoveries: boolean[] | null = null;
  switch (correction) {
    case 'bonferroni':
      adj = adjustBonferroni(raw);
      break;
    case 'sidak':
      adj = adjustSidak(raw);
      break;
    case 'holm_sidak':
      adj = adjustHolmSidak(raw);
      break;
    case 'bh_fdr':
      adj = adjustBenjaminiHochberg(raw);
      break;
    case 'by_fdr':
      adj = adjustBenjaminiYekutieli(raw);
      break;
    case 'bky_fdr': {
      const r = adjustBenjaminiKriegerYekutieli(raw, fdrQ);
      adj = r.qValues;
      discoveries = r.discoveries;
      break;
    }
    default:
      adj = [...raw];
  }
  const threshold = isFdrCorrection(correction) ? fdrQ : alpha;
  const adjusted = new Array<number>(pValues.length).fill(NaN);
  const significant = new Array<boolean>(pValues.length).fill(false);
  idx.forEach((i, k) => {
    const a = adj[k]!;
    adjusted[i] = a;
    significant[i] = discoveries ? Boolean(discoveries[k]) : Number.isFinite(a) && a < threshold;
  });
  return { adjusted, significant };
}
