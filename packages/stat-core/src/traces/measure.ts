/**
 * Measurements on processed traces: baseline, peak, amplitude, time to peak, 10–90% rise time,
 * half-width, decay τ (single-exponential fit with the nlreg engine), area / charge and mean.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type {
  TraceMeasureId,
  TraceMeasureSettings,
  TracePeakPolarity,
  TraceTimeUnit,
} from '../schema/trace-types.js';
import { fitNonlinear } from '../nlreg/optimizer.js';
import { TRACE_TIME_UNIT_LABEL } from './samples.js';
import { timeWindowToIndices } from './processing.js';

export interface TraceMeasurementValues {
  baseline: number;
  peak: number;
  amplitude: number;
  /** Absolute time of the peak (set clock). */
  peakTime: number;
  /** Peak time minus window start. */
  time_to_peak: number;
  rise_10_90: number;
  half_width: number;
  decay_tau: number;
  /** Integral of (y − baseline) over the window, in unit × time unit. */
  area: number;
  mean: number;
  /** R² of the decay fit (NaN when not fitted). */
  decayRSquared: number;
}

export const TRACE_MEASURE_IDS: readonly TraceMeasureId[] = [
  'baseline',
  'peak',
  'amplitude',
  'time_to_peak',
  'rise_10_90',
  'half_width',
  'decay_tau',
  'area',
  'mean',
];

export const TRACE_MEASURE_LABEL: Readonly<Record<TraceMeasureId, string>> = {
  baseline: 'Baseline',
  peak: 'Peak',
  amplitude: 'Amplitude',
  time_to_peak: 'Time to peak',
  rise_10_90: '10–90% rise time',
  half_width: 'Half-width',
  decay_tau: 'Decay τ',
  area: 'Area',
  mean: 'Mean',
};

const CHARGE_UNITS: Record<string, Partial<Record<TraceTimeUnit, string>>> = {
  pA: { s: 'pC', ms: 'fC', us: 'aC' },
  nA: { s: 'nC', ms: 'pC', us: 'fC' },
  µA: { s: 'µC', ms: 'nC', us: 'pC' },
  uA: { s: 'µC', ms: 'nC', us: 'pC' },
};

/** Unit of a measurement given the signal unit and time unit. */
export function traceMeasureUnit(measure: TraceMeasureId, unit: string, timeUnit: TraceTimeUnit): string {
  const t = TRACE_TIME_UNIT_LABEL[timeUnit];
  switch (measure) {
    case 'time_to_peak':
    case 'rise_10_90':
    case 'half_width':
    case 'decay_tau':
      return t;
    case 'area': {
      const charge = CHARGE_UNITS[unit]?.[timeUnit];
      if (charge) return charge;
      return unit ? `${unit}·${t}` : t;
    }
    default:
      return unit;
  }
}

function meanRange(y: ArrayLike<number>, i0: number, i1: number): number {
  let s = 0;
  let n = 0;
  for (let i = Math.max(0, i0); i <= Math.min(y.length - 1, i1); i++) {
    const v = y[i]!;
    if (Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return n > 0 ? s / n : NaN;
}

/** Index of the peak in [i0, i1] for a polarity (relative to `baseline` for `abs`). */
export function findPeakIndex(
  y: ArrayLike<number>,
  i0: number,
  i1: number,
  polarity: TracePeakPolarity,
  baseline = 0,
): number {
  let best = -1;
  let bestScore = -Infinity;
  for (let i = i0; i <= i1; i++) {
    const v = y[i]!;
    if (!Number.isFinite(v)) continue;
    const score = polarity === 'max' ? v : polarity === 'min' ? -v : Math.abs(v - baseline);
    if (score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * Fractional index where the signal first crosses `level`, searching from `from` towards `to`
 * (inclusive, linear interpolation between samples). Returns NaN when no crossing is found.
 */
function findCrossing(y: ArrayLike<number>, from: number, to: number, level: number): number {
  const step = to >= from ? 1 : -1;
  for (let i = from; step > 0 ? i < to : i > to; i += step) {
    const a = y[i]!;
    const b = y[i + step]!;
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if ((a - level) * (b - level) <= 0 && a !== b) {
      const f = (level - a) / (b - a);
      return i + step * f;
    }
    if (a === level) return i;
  }
  return NaN;
}

export interface MeasureTraceInput {
  y: ArrayLike<number>;
  t0: number;
  dt: number;
  settings: TraceMeasureSettings;
}

/** Fit Y = (Y0 − Plateau)·exp(−X/τ) + Plateau to the decay phase. Returns τ in time units. */
export function fitDecayTau(
  y: ArrayLike<number>,
  iPeak: number,
  iEnd: number,
  dt: number,
): { tau: number; rSquared: number } {
  const count = iEnd - iPeak + 1;
  if (count < 5) return { tau: NaN, rSquared: NaN };
  const maxPoints = 1500;
  const stride = Math.max(1, Math.floor(count / maxPoints));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = iPeak; i <= iEnd; i += stride) {
    const v = y[i]!;
    if (!Number.isFinite(v)) continue;
    xs.push((i - iPeak) * dt);
    ys.push(v);
  }
  if (xs.length < 5) return { tau: NaN, rSquared: NaN };
  try {
    const fit = fitNonlinear(xs, ys, 'one_phase_decay', { multiStart: true });
    const k = fit.parameters.K;
    const tau = k !== undefined && k > 0 ? 1 / k : NaN;
    // A τ far beyond the fitted span is not identifiable from this window.
    const span = xs[xs.length - 1]!;
    if (!Number.isFinite(tau) || tau > 20 * span) return { tau: NaN, rSquared: fit.rSquared };
    return { tau, rSquared: fit.rSquared };
  } catch {
    return { tau: NaN, rSquared: NaN };
  }
}

/** All measurements of one trace. */
export function measureTrace(input: MeasureTraceInput): TraceMeasurementValues {
  const { y, t0, dt, settings } = input;
  const n = y.length;
  const nan: TraceMeasurementValues = {
    baseline: NaN,
    peak: NaN,
    amplitude: NaN,
    peakTime: NaN,
    time_to_peak: NaN,
    rise_10_90: NaN,
    half_width: NaN,
    decay_tau: NaN,
    area: NaN,
    mean: NaN,
    decayRSquared: NaN,
  };
  if (n === 0) return nan;
  const [b0, b1] = timeWindowToIndices(settings.baselineStart, settings.baselineEnd, t0, dt, n);
  const baseline = b1 >= b0 ? meanRange(y, b0, b1) : NaN;
  const [w0, w1] = timeWindowToIndices(settings.start, settings.end, t0, dt, n);
  if (w1 < w0) return { ...nan, baseline };
  const base = Number.isFinite(baseline) ? baseline : 0;
  const iPeak = findPeakIndex(y, w0, w1, settings.polarity, base);
  const mean = meanRange(y, w0, w1);
  let area = 0;
  for (let i = w0; i < w1; i++) {
    const a = y[i]!;
    const b = y[i + 1]!;
    if (Number.isFinite(a) && Number.isFinite(b)) area += 0.5 * (a + b - 2 * base) * dt;
  }
  if (iPeak < 0) return { ...nan, baseline, mean, area };
  const peak = y[iPeak]!;
  const amplitude = peak - base;
  const peakTime = t0 + iPeak * dt;
  const timeToPeak = peakTime - settings.start;

  // 10–90% rise: last crossings before the peak (searching backwards from the peak).
  let rise = NaN;
  let halfWidth = NaN;
  if (amplitude !== 0 && Number.isFinite(amplitude)) {
    const l10 = base + 0.1 * amplitude;
    const l90 = base + 0.9 * amplitude;
    const l50 = base + 0.5 * amplitude;
    const c90 = findCrossing(y, iPeak, w0, l90);
    const c10 = Number.isFinite(c90) ? findCrossing(y, Math.floor(c90), w0, l10) : NaN;
    if (Number.isFinite(c10) && Number.isFinite(c90)) rise = (c90 - c10) * dt;
    const cUp = findCrossing(y, iPeak, w0, l50);
    const cDown = findCrossing(y, iPeak, w1, l50);
    if (Number.isFinite(cUp) && Number.isFinite(cDown)) halfWidth = (cDown - cUp) * dt;
  }

  let tau = NaN;
  let r2 = NaN;
  if (settings.fitDecay !== false) {
    const fit = fitDecayTau(y, iPeak, w1, dt);
    tau = fit.tau;
    r2 = fit.rSquared;
  }

  return {
    baseline,
    peak,
    amplitude,
    peakTime,
    time_to_peak: timeToPeak,
    rise_10_90: rise,
    half_width: halfWidth,
    decay_tau: tau,
    area,
    mean,
    decayRSquared: r2,
  };
}

/** Default cursors for a trace set duration: baseline = first 10%, window = the rest. */
export function defaultMeasureSettings(t0: number, duration: number, polarity: TracePeakPolarity = 'abs'): TraceMeasureSettings {
  const span = duration > 0 ? duration : 1;
  return {
    baselineStart: t0,
    baselineEnd: t0 + 0.1 * span,
    start: t0 + 0.1 * span,
    end: t0 + span,
    polarity,
    fitDecay: true,
  };
}
