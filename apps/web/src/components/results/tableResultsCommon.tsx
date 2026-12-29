import type { FamilyCorrection } from '@sigcurve/stat-core';
import type { ResultFormat } from './resultFormat';

/* Small pieces shared by the Contingency, Survival, Correlation and PCA results sheets. */

export type Row = [string, string] | [string, string, 'head'];

/** "95%" for alpha 0.05 (as many decimals as needed). */
export function ciPercent(alpha: number | undefined): string {
  return `${Number(((1 - (alpha ?? 0.05)) * 100).toFixed(4))}%`;
}

/** Prism writes a confidence interval as "1.234 to 5.678". */
export function rangeText(lo: number | null | undefined, hi: number | null | undefined, fmt: ResultFormat): string {
  if (lo === null || lo === undefined || hi === null || hi === undefined) return '—';
  if (Number.isNaN(lo) || Number.isNaN(hi)) return '—';
  return `${fmt.num(lo)} to ${fmt.num(hi)}`;
}

export const CORRECTION_NAME: Record<FamilyCorrection, string> = {
  none: 'None (each P value stands alone)',
  bonferroni: 'Bonferroni',
  sidak: 'Šídák',
  holm_sidak: 'Holm–Šídák',
  bh_fdr: 'Original FDR method of Benjamini and Hochberg',
  by_fdr: 'Corrected method of Benjamini and Yekutieli',
  bky_fdr: 'Two-stage step-up method of Benjamini, Krieger and Yekutieli',
};

export const isFdrCorrection = (c: FamilyCorrection | undefined): boolean => c === 'bh_fdr' || c === 'by_fdr' || c === 'bky_fdr';

/** Column heading for the multiplicity-adjusted value. */
export function adjustedHeading(c: FamilyCorrection): string {
  return isFdrCorrection(c) ? 'q value' : 'Adjusted P value';
}

/** Column heading for the yes/no decision. */
export function decisionHeading(c: FamilyCorrection, alpha: number, q: number | undefined, fmt: ResultFormat): string {
  return isFdrCorrection(c) ? `Discovery? (q < ${fmt.num(q ?? alpha)})` : `Significant? (P < ${fmt.num(alpha)})`;
}

/** Rows describing how a family of comparisons was corrected. */
export function correctionRows(c: FamilyCorrection, alpha: number, q: number | undefined, count: number, fmt: ResultFormat): Row[] {
  const rows: Row[] = [
    ['Number of comparisons', String(count)],
    ['Correction for multiple comparisons', CORRECTION_NAME[c]],
  ];
  if (isFdrCorrection(c)) rows.push(['Desired false discovery rate (Q)', `${fmt.num((q ?? alpha) * 100)}%`]);
  else rows.push(['Alpha', fmt.num(alpha)]);
  return rows;
}

// ---- Colour ramps for the heat map and PCA graphs: one blue hue, or blue / brown where the sign matters.

const WHITE = [255, 255, 255] as const;
const BLUE = [33, 82, 135] as const;
const BROWN = [140, 81, 10] as const;

function mix(a: readonly number[], b: readonly number[], t: number): string {
  const u = Math.max(0, Math.min(1, t));
  const c = a.map((x, i) => Math.round(x + (b[i]! - x) * u));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

/** 0 → white, 1 → dark blue. */
export function sequentialColor(t: number): string {
  return mix(WHITE, BLUE, t);
}

/** −1 → brown, 0 → white, +1 → blue. */
export function divergingColor(v: number): string {
  return v >= 0 ? mix(WHITE, BLUE, v) : mix(WHITE, BROWN, -v);
}

/** Dark text on light cells, white on dark ones. */
export function textOn(t: number): string {
  return Math.abs(t) > 0.55 ? '#fff' : 'currentColor';
}

/** Nice axis ticks covering [lo, hi]. */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [];
  if (hi === lo) return [lo];
  const span = hi - lo;
  const raw = span / Math.max(1, count);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

export function tickText(v: number): string {
  return String(Number(v.toPrecision(6)));
}

/** Warnings from the engine, as plain notes. */
export function SheetWarnings({ warnings, testId }: { warnings?: string[]; testId?: string }) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div className="sc-ap-note" role="note" data-testid={testId}>
      {warnings.map((w, i) => (
        <div key={i}>{w}</div>
      ))}
    </div>
  );
}
