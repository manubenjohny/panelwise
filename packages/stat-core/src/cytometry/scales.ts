/**
 * Display scales of cytometry axes: linear, logarithmic and arcsinh (biexponential-style:
 * linear around zero so negative, compensated values stay visible, logarithmic further out),
 * their axis limits from the data, and tick marks.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { CytometryAxisOptions, CytometryScale } from '../schema/cytometry-types.js';
import { CYTOMETRY_DEFAULT_COFACTOR, defaultCytometryScale } from './events.js';

export interface CytometryAxisTransform {
  scale: CytometryScale;
  cofactor: number;
  /** Data units → display units. */
  fwd: (v: number) => number;
  /** Display units → data units. */
  inv: (t: number) => number;
}

/** Display value given to zero and negative values on a log axis (they pile at the axis). */
const LOG_FLOOR = -1e9;

export function cytometryAxisTransform(axis: Pick<CytometryAxisOptions, 'channel' | 'scale' | 'cofactor'> | undefined): CytometryAxisTransform {
  const scale: CytometryScale = axis?.scale ?? defaultCytometryScale(axis?.channel ?? '');
  const cofactor = axis?.cofactor && axis.cofactor > 0 ? axis.cofactor : CYTOMETRY_DEFAULT_COFACTOR;
  if (scale === 'log') {
    return { scale, cofactor, fwd: (v) => (v > 0 ? Math.log10(v) : LOG_FLOOR), inv: (t) => 10 ** t };
  }
  if (scale === 'arcsinh') {
    return { scale, cofactor, fwd: (v) => Math.asinh(v / cofactor), inv: (t) => cofactor * Math.sinh(t) };
  }
  return { scale: 'linear', cofactor, fwd: (v) => v, inv: (t) => t };
}

/** Sorted finite display values of (at most ~20,000 evenly spaced) events. */
function sampleDisplay(values: ArrayLike<number>, tr: CytometryAxisTransform, positiveOnly: boolean): number[] {
  const n = values.length;
  const step = Math.max(1, Math.floor(n / 20000));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) {
    const v = values[i]!;
    if (!Number.isFinite(v) || (positiveOnly && v <= 0)) continue;
    out.push(tr.fwd(v));
  }
  return out.sort((a, b) => a - b);
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;
}

export interface CytometryAxisRange {
  /** Limits in display units. */
  lo: number;
  hi: number;
  /** The same limits in data units. */
  min: number;
  max: number;
}

/**
 * Axis limits: the ones set on the axis (data units), else from the data (0.1–99.95th
 * percentile with a small margin; linear axes start at zero, log axes on a decade).
 */
export function cytometryAxisRange(
  values: ArrayLike<number> | undefined,
  axis: Pick<CytometryAxisOptions, 'channel' | 'scale' | 'cofactor' | 'min' | 'max'> | undefined,
  tr: CytometryAxisTransform = cytometryAxisTransform(axis),
): CytometryAxisRange {
  const s = values ? sampleDisplay(values, tr, tr.scale === 'log') : [];
  let lo: number;
  let hi: number;
  if (tr.scale === 'log') {
    const q0 = quantile(s, 0.001);
    const q1 = quantile(s, 0.9995);
    lo = Number.isFinite(q0) ? Math.floor(q0) : 0;
    hi = Number.isFinite(q1) ? q1 : 5;
    hi += Math.max(0.05, (hi - lo) * 0.04);
    lo = Math.max(lo, hi - 7);
  } else if (tr.scale === 'arcsinh') {
    const q0 = quantile(s, 0.002);
    const q1 = quantile(s, 0.9995);
    lo = Math.min(Number.isFinite(q0) ? q0 : 0, 0);
    hi = Number.isFinite(q1) ? q1 : tr.fwd(1e4);
    const span = hi - lo || 1;
    lo -= span * 0.03;
    hi += span * 0.04;
  } else {
    const q0 = quantile(s, 0.001);
    const q1 = quantile(s, 0.9995);
    lo = Math.min(Number.isFinite(q0) ? q0 : 0, 0);
    hi = Number.isFinite(q1) ? q1 : 1;
    const span = hi - lo || 1;
    if (lo < 0) lo -= span * 0.03;
    hi += span * 0.04;
  }
  const userMin = typeof axis?.min === 'number' && Number.isFinite(axis.min) ? axis.min : undefined;
  const userMax = typeof axis?.max === 'number' && Number.isFinite(axis.max) ? axis.max : undefined;
  if (userMin !== undefined && (tr.scale !== 'log' || userMin > 0)) lo = tr.fwd(userMin);
  if (userMax !== undefined && (tr.scale !== 'log' || userMax > 0)) hi = tr.fwd(userMax);
  if (!(hi > lo)) {
    const c = Number.isFinite(lo) ? lo : 0;
    lo = c - 0.5;
    hi = c + 0.5;
  }
  return { lo, hi, min: tr.inv(lo), max: tr.inv(hi) };
}

export interface CytometryTick {
  /** Data units. */
  value: number;
  /** Display units. */
  t: number;
  label: string;
  major: boolean;
}

const SUP: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '-': '⁻' };

function power10Label(k: number, sign = 1): string {
  const exp = String(k).split('').map((ch) => SUP[ch] ?? ch).join('');
  return `${sign < 0 ? '−' : ''}10${exp}`;
}

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target);
  const mag = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((st) => span / st <= target + 0.5) ?? mag * 10;
}

/** `0`, `500`, `50K`, `1.5M`: thousands shortened the way cytometry axes usually are. */
export function formatCytometryLinear(v: number, step: number): string {
  const a = Math.abs(v);
  let text: string;
  if (a >= 1e6 && step >= 1e5) text = `${Number((v / 1e6).toPrecision(3))}M`;
  else if (a >= 1e3 && step >= 1e3) text = `${Number((v / 1e3).toPrecision(4))}K`;
  else text = String(Number(v.toPrecision(6)));
  return text.replace('-', '−');
}

/** Major and minor ticks within `[lo, hi]` (display units). */
export function cytometryTicks(tr: CytometryAxisTransform, lo: number, hi: number): CytometryTick[] {
  const ticks: CytometryTick[] = [];
  const inRange = (t: number) => t >= lo - 1e-9 && t <= hi + 1e-9;
  if (tr.scale === 'linear') {
    const step = niceStep(hi - lo, 5);
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) {
      const clean = Math.abs(v) < step * 1e-9 ? 0 : Number(v.toPrecision(12));
      ticks.push({ value: clean, t: clean, label: formatCytometryLinear(clean, step), major: true });
    }
    return ticks;
  }
  if (tr.scale === 'log') {
    for (let k = Math.floor(lo); k <= Math.ceil(hi); k++) {
      if (inRange(k)) ticks.push({ value: 10 ** k, t: k, label: power10Label(k), major: true });
      for (let m = 2; m <= 9; m++) {
        const t = k + Math.log10(m);
        if (inRange(t)) ticks.push({ value: m * 10 ** k, t, label: '', major: false });
      }
    }
    return ticks;
  }
  // arcsinh: 0 and ±10^k, leaving out a power whose label would crowd the one before it.
  const span = hi - lo;
  const minGap = span * 0.09;
  const maxAbs = Math.max(Math.abs(tr.inv(lo)), Math.abs(tr.inv(hi)), 1);
  const kMax = Math.ceil(Math.log10(maxAbs));
  const majors: CytometryTick[] = [];
  if (inRange(0)) majors.push({ value: 0, t: 0, label: '0', major: true });
  for (const sign of [1, -1]) {
    let last = 0;
    for (let k = 1; k <= kMax; k++) {
      const v = sign * 10 ** k;
      const t = tr.fwd(v);
      if (!inRange(t)) {
        if (Math.abs(t) > Math.abs(last)) last = t;
        continue;
      }
      if (Math.abs(t - last) >= minGap) {
        majors.push({ value: v, t, label: power10Label(k, sign), major: true });
        last = t;
      } else {
        ticks.push({ value: v, t, label: '', major: false });
      }
      for (let m = 2; m <= 9; m++) {
        const vm = sign * m * 10 ** k;
        const tm = tr.fwd(vm);
        if (inRange(tm)) ticks.push({ value: vm, t: tm, label: '', major: false });
      }
    }
  }
  return [...majors, ...ticks].sort((a, b) => a.t - b.t);
}
