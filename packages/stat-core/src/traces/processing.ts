/**
 * Non-destructive processing chain for trace sets.
 *
 * Every enabled step is applied to each sweep / ROI in list order. Averaging (if present) is
 * always applied last, after every per-sweep step, so the error band reflects the processed
 * sweeps. Decimation is display-only: it is skipped when computing measurements.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type {
  TraceAverageStep,
  TraceErrorKind,
  TraceProcessingStep,
  TraceSet,
  TraceTimeUnit,
} from '../schema/trace-types.js';
import { tQuantile } from '../math/distributions.js';
import {
  boxcarFilter,
  boxcarPointsForCutoff,
  designHighpassSos,
  designLowpassSos,
  designNotchSos,
  gaussianFilter,
  savitzkyGolayFilter,
  savitzkyGolayWindowForCutoff,
  sosFiltFilt,
  sosFilter,
  withNanGaps,
} from './filters.js';
import { decodeSamples, primaryTraceChannel, TRACE_TIME_UNIT_SECONDS } from './samples.js';
import { minOfAll } from '../math/spread-safe.js';

export interface ProcessedTraceSweep {
  id: string;
  label: string;
  value: number | null;
  y: Float64Array;
}

export interface ProcessedTraceAverage {
  error: TraceErrorKind;
  n: number;
  mean: Float64Array;
  sd: Float64Array;
  sem: Float64Array;
  /** Half-width of the 95% confidence interval of the mean (t-based). */
  ci95: Float64Array;
}

export interface ProcessedTraces {
  traceSetId: string;
  channelId: string;
  channelName: string;
  /** Unit after processing (ΔF/F₀ is dimensionless or `%`). */
  unit: string;
  timeUnit: TraceTimeUnit;
  /** Sampling interval after processing (display decimation multiplies it). */
  dt: number;
  /** Time of the first processed sample. */
  t0: number;
  /** Processed sweeps (every selected sweep, before averaging). */
  sweeps: ProcessedTraceSweep[];
  /** Present when the chain contains an enabled averaging step. */
  average: ProcessedTraceAverage | null;
  warnings: string[];
}

export interface ProcessTraceOptions {
  channelId?: string;
  /** Apply display-only steps (decimation). Default false. */
  forDisplay?: boolean;
  /** Ignore steps after this index (inclusive bound is exclusive), for previews. */
  stepLimit?: number;
}

export function isStepEnabled(step: TraceProcessingStep): boolean {
  return step.enabled !== false;
}

function meanOf(y: ArrayLike<number>, i0: number, i1: number): number {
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

/** Index range [i0, i1] of samples within [start, end] for a sweep starting at t0. */
export function timeWindowToIndices(
  start: number | null | undefined,
  end: number | null | undefined,
  t0: number,
  dt: number,
  length: number,
): [number, number] {
  const lo = start === null || start === undefined ? 0 : Math.ceil((start - t0) / dt - 1e-9);
  const hi = end === null || end === undefined ? length - 1 : Math.floor((end - t0) / dt + 1e-9);
  return [Math.max(0, lo), Math.min(length - 1, hi)];
}

function subtractLinearBaseline(y: Float64Array, i0: number, i1: number): void {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = i0; i <= i1; i++) {
    const v = y[i]!;
    if (!Number.isFinite(v)) continue;
    n++;
    sx += i;
    sy += v;
    sxx += i * i;
    sxy += i * v;
  }
  if (n === 0) return;
  const den = n * sxx - sx * sx;
  const slope = n > 1 && den !== 0 ? (n * sxy - sx * sy) / den : 0;
  const intercept = (sy - slope * sx) / n;
  for (let i = 0; i < y.length; i++) y[i] = y[i]! - (intercept + slope * i);
}

/** Running low percentile over a centred window (sorted sliding window). */
export function runningPercentile(y: ArrayLike<number>, windowSamples: number, percentile: number): Float64Array {
  const n = y.length;
  const out = new Float64Array(n);
  if (n === 0) return out;
  const w = Math.max(1, Math.min(n, Math.round(windowSamples)));
  const half = Math.floor(w / 2);
  const q = Math.min(1, Math.max(0, percentile / 100));
  const sorted = new Float64Array(w + 1);
  let count = 0;
  const insert = (v: number): void => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    sorted.copyWithin(lo + 1, lo, count);
    sorted[lo] = v;
    count++;
  };
  const remove = (v: number): void => {
    let lo = 0;
    let hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid]! < v) lo = mid + 1;
      else hi = mid;
    }
    if (lo < count && sorted[lo] === v) {
      sorted.copyWithin(lo, lo + 1, count);
      count--;
    }
  };
  const valid = (v: number) => Number.isFinite(v);
  let winLo = 0;
  let winHi = -1;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - half);
    const hi = Math.min(n - 1, lo + w - 1);
    while (winHi < hi) {
      winHi++;
      const v = y[winHi]!;
      if (valid(v)) insert(v);
    }
    while (winLo < lo) {
      const v = y[winLo]!;
      if (valid(v)) remove(v);
      winLo++;
    }
    if (count === 0) {
      out[i] = NaN;
      continue;
    }
    const pos = q * (count - 1);
    const a = Math.floor(pos);
    const b = Math.min(count - 1, a + 1);
    out[i] = sorted[a]! + (sorted[b]! - sorted[a]!) * (pos - a);
  }
  return out;
}

/** Display decimation of one array. */
function decimateArray(y: Float64Array, factor: number, method: 'minmax' | 'mean' | 'subsample'): Float64Array {
  if (factor <= 1) return y;
  const nb = Math.ceil(y.length / factor);
  if (method === 'subsample') {
    const out = new Float64Array(nb);
    for (let b = 0; b < nb; b++) out[b] = y[b * factor]!;
    return out;
  }
  if (method === 'mean') {
    const out = new Float64Array(nb);
    for (let b = 0; b < nb; b++) out[b] = meanOf(y, b * factor, Math.min(y.length, (b + 1) * factor) - 1);
    return out;
  }
  // min/max pairs: each bin of `factor` samples becomes two samples (first the earlier extreme)
  const out = new Float64Array(nb * 2);
  for (let b = 0; b < nb; b++) {
    let mn = Infinity;
    let mx = -Infinity;
    let imn = -1;
    let imx = -1;
    for (let i = b * factor; i < Math.min(y.length, (b + 1) * factor); i++) {
      const v = y[i]!;
      if (!Number.isFinite(v)) continue;
      if (v < mn) {
        mn = v;
        imn = i;
      }
      if (v > mx) {
        mx = v;
        imx = i;
      }
    }
    if (imn < 0) {
      out[2 * b] = NaN;
      out[2 * b + 1] = NaN;
    } else if (imn <= imx) {
      out[2 * b] = mn;
      out[2 * b + 1] = mx;
    } else {
      out[2 * b] = mx;
      out[2 * b + 1] = mn;
    }
  }
  return out;
}

/** Sample indices a display decimation keeps (min/max: each bin's extremes, earlier one first). */
function decimationIndices(y: ArrayLike<number>, factor: number, method: 'minmax' | 'subsample'): number[] {
  const nb = Math.ceil(y.length / factor);
  const out: number[] = [];
  for (let b = 0; b < nb; b++) {
    if (method === 'subsample') {
      out.push(b * factor);
      continue;
    }
    let mn = Infinity;
    let mx = -Infinity;
    let imn = -1;
    let imx = -1;
    for (let i = b * factor; i < Math.min(y.length, (b + 1) * factor); i++) {
      const v = y[i]!;
      if (!Number.isFinite(v)) continue;
      if (v < mn) {
        mn = v;
        imn = i;
      }
      if (v > mx) {
        mx = v;
        imx = i;
      }
    }
    if (imn < 0) out.push(-1, -1);
    else if (imn <= imx) out.push(imn, imx);
    else out.push(imx, imn);
  }
  return out;
}

/**
 * Display decimation of an averaged trace, after averaging: min/max keeps the mean's own extremes
 * and the SD / SEM / CI at those same samples, so the band stays mean ± error sample by sample.
 */
function decimateTraceAverage(
  avg: ProcessedTraceAverage,
  steps: ReadonlyArray<{ factor: number; method: 'minmax' | 'mean' | 'subsample' }>,
): ProcessedTraceAverage {
  let out = avg;
  for (const step of steps) {
    const factor = Math.max(1, Math.round(step.factor));
    if (factor <= 1) continue;
    if (step.method === 'mean') {
      out = {
        ...out,
        mean: decimateArray(out.mean, factor, 'mean'),
        sd: decimateArray(out.sd, factor, 'mean'),
        sem: decimateArray(out.sem, factor, 'mean'),
        ci95: decimateArray(out.ci95, factor, 'mean'),
      };
      continue;
    }
    const idx = decimationIndices(out.mean, factor, step.method);
    const pick = (a: Float64Array) => Float64Array.from(idx, (i) => (i < 0 ? NaN : a[i]!));
    out = { ...out, mean: pick(out.mean), sd: pick(out.sd), sem: pick(out.sem), ci95: pick(out.ci95) };
  }
  return out;
}

/** Mean and dispersion across sweeps (sample-wise; shortest common length). */
export function averageSweeps(sweeps: readonly ArrayLike<number>[], error: TraceErrorKind = 'sem'): ProcessedTraceAverage {
  const len = sweeps.length > 0 ? minOfAll(sweeps.map((s) => s.length)) : 0;
  const mean = new Float64Array(len);
  const sd = new Float64Array(len);
  const sem = new Float64Array(len);
  const ci95 = new Float64Array(len);
  const tCache = new Map<number, number>();
  for (let i = 0; i < len; i++) {
    let n = 0;
    let s = 0;
    for (const sw of sweeps) {
      const v = sw[i]!;
      if (Number.isFinite(v)) {
        n++;
        s += v;
      }
    }
    if (n === 0) {
      mean[i] = NaN;
      sd[i] = NaN;
      sem[i] = NaN;
      ci95[i] = NaN;
      continue;
    }
    const m = s / n;
    let ss = 0;
    for (const sw of sweeps) {
      const v = sw[i]!;
      if (Number.isFinite(v)) ss += (v - m) * (v - m);
    }
    const sdev = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
    mean[i] = m;
    sd[i] = sdev;
    sem[i] = n > 1 ? sdev / Math.sqrt(n) : 0;
    let t = tCache.get(n);
    if (t === undefined) {
      t = n > 1 ? tQuantile(0.975, n - 1) : 0;
      tCache.set(n, t);
    }
    ci95[i] = sem[i]! * t;
  }
  return { error, n: sweeps.length, mean, sd, sem, ci95 };
}

/** Error half-width array for a dispersion kind (null for none). */
export function averageErrorArray(avg: ProcessedTraceAverage, kind: TraceErrorKind): Float64Array | null {
  switch (kind) {
    case 'sd':
      return avg.sd;
    case 'sem':
      return avg.sem;
    case 'ci95':
      return avg.ci95;
    default:
      return null;
  }
}

function applyStep(
  step: TraceProcessingStep,
  y: Float64Array,
  ctx: { t0: number; dt: number; fs: number; neuropil: Float32Array | null; offset: number },
): Float64Array {
  switch (step.kind) {
    case 'baseline': {
      const [i0, i1] = timeWindowToIndices(step.start, step.end, ctx.t0, ctx.dt, y.length);
      if (i1 < i0) return y;
      if (step.method === 'linear') {
        subtractLinearBaseline(y, i0, i1);
      } else {
        const m = meanOf(y, i0, i1);
        if (Number.isFinite(m)) for (let i = 0; i < y.length; i++) y[i] = y[i]! - m;
      }
      return y;
    }
    case 'neuropil': {
      const np = ctx.neuropil;
      if (!np) return y;
      for (let i = 0; i < y.length; i++) {
        const v = np[ctx.offset + i];
        y[i] = v === undefined ? y[i]! : y[i]! - step.factor * v;
      }
      return y;
    }
    case 'lowpass': {
      const zeroPhase = step.zeroPhase !== false;
      switch (step.design) {
        case 'bessel':
        case 'butterworth': {
          const sos = designLowpassSos(step.design, step.poles ?? 4, step.cutoffHz, ctx.fs, zeroPhase);
          return withNanGaps(y, (f) => (zeroPhase ? sosFiltFilt(f, sos) : sosFilter(f, sos, f[0])));
        }
        case 'gaussian':
          return withNanGaps(y, (f) => gaussianFilter(f, step.cutoffHz, ctx.fs));
        case 'boxcar': {
          const pts = step.windowPoints ?? boxcarPointsForCutoff(step.cutoffHz, ctx.fs);
          return withNanGaps(y, (f) => boxcarFilter(f, pts));
        }
        case 'savitzky_golay': {
          const order = step.polyOrder ?? 2;
          const win = step.windowPoints ?? savitzkyGolayWindowForCutoff(step.cutoffHz, order, ctx.fs);
          return withNanGaps(y, (f) => savitzkyGolayFilter(f, win, order));
        }
      }
      return y;
    }
    case 'highpass': {
      const zeroPhase = step.zeroPhase !== false;
      const sos = designHighpassSos('butterworth', step.poles ?? 2, step.cutoffHz, ctx.fs, zeroPhase);
      return withNanGaps(y, (f) => (zeroPhase ? sosFiltFilt(f, sos) : sosFilter(f, sos, f[0])));
    }
    case 'notch': {
      const zeroPhase = step.zeroPhase !== false;
      const sos = designNotchSos(step.frequencyHz, ctx.fs, step.q ?? 30, step.harmonics ?? 0);
      return withNanGaps(y, (f) => (zeroPhase ? sosFiltFilt(f, sos) : sosFilter(f, sos, f[0])));
    }
    case 'dff': {
      let f0: Float64Array | number;
      if (step.f0 === 'percentile') {
        const winSamples = step.window !== undefined ? step.window / ctx.dt : Math.min(y.length, Math.round(30 * ctx.fs));
        f0 = runningPercentile(y, winSamples, step.percentile ?? 8);
      } else {
        const [i0, i1] = timeWindowToIndices(step.start ?? null, step.end ?? null, ctx.t0, ctx.dt, y.length);
        f0 = meanOf(y, i0, i1);
      }
      const scale = step.asPercent ? 100 : 1;
      for (let i = 0; i < y.length; i++) {
        const base = typeof f0 === 'number' ? f0 : f0[i]!;
        y[i] = base !== 0 && Number.isFinite(base) ? (scale * (y[i]! - base)) / base : NaN;
      }
      return y;
    }
    default:
      return y;
  }
}

// Content-keyed cache so plots, measurements and the trace view share one processing pass.
interface CacheEntry {
  key: string;
  data: readonly string[];
  neuropil: readonly string[] | null;
  result: ProcessedTraces;
}
const PROCESS_CACHE: CacheEntry[] = [];
const PROCESS_CACHE_MAX = 12;

function sameStrings(a: readonly string[] | null, b: readonly string[] | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Apply a trace set's processing chain to one channel.
 * The result is cached by content; callers must not mutate the returned arrays.
 */
export function processTraceSet(set: TraceSet, options: ProcessTraceOptions = {}): ProcessedTraces {
  const channel = primaryTraceChannel(set, options.channelId);
  const steps = (options.stepLimit !== undefined ? set.processing.slice(0, options.stepLimit) : set.processing)
    .filter(isStepEnabled)
    .filter((s) => options.forDisplay || s.kind !== 'decimate');
  const neuropilChannel = set.channels.find((c) => c.role === 'neuropil') ?? null;
  const key = JSON.stringify([
    set.id,
    channel?.id ?? '',
    set.samplingInterval,
    set.timeUnit,
    set.t0,
    set.sweeps.map((s) => [s.id, s.label, s.value ?? null]),
    steps,
    channel?.unit ?? '',
    channel?.name ?? '',
  ]);
  const data = channel?.data ?? [];
  const npData = neuropilChannel?.data ?? null;
  for (const entry of PROCESS_CACHE) {
    if (entry.key === key && sameStrings(entry.data, data) && sameStrings(entry.neuropil, npData)) {
      return entry.result;
    }
  }

  const warnings: string[] = [];
  let dt = set.samplingInterval;
  let t0 = set.t0;
  let unit = channel?.unit ?? '';
  let channelName = channel?.name ?? '';
  const timeScale = TRACE_TIME_UNIT_SECONDS[set.timeUnit];

  if (!channel) {
    const empty: ProcessedTraces = {
      traceSetId: set.id,
      channelId: '',
      channelName: '',
      unit: '',
      timeUnit: set.timeUnit,
      dt,
      t0,
      sweeps: [],
      average: null,
      warnings: ['This trace set has no channels.'],
    };
    return empty;
  }

  // Sweep selection applies before anything else (it is index-free).
  let selected = set.sweeps.map((sw, idx) => ({ sw, idx }));
  for (const step of steps) {
    if (step.kind === 'select_sweeps') {
      const keep = new Set(step.sweepIds);
      selected = selected.filter(({ sw }) => keep.has(sw.id));
    }
  }

  // Shared time bookkeeping (all sweeps share the same clock).
  const sweepsOut: ProcessedTraceSweep[] = [];
  let firstMeta: { t0: number; dt: number } | null = null;
  for (const { sw, idx } of selected) {
    const raw = decodeSamples(data[idx] ?? '');
    let y: Float64Array = Float64Array.from(raw);
    const neuropil = npData ? decodeSamples(npData[idx] ?? '') : null;
    let st0 = set.t0;
    let sdt = set.samplingInterval;
    let offset = 0;
    for (const step of steps) {
      if (step.kind === 'select_sweeps' || step.kind === 'average') continue;
      if (step.kind === 'crop') {
        const [i0, i1] = timeWindowToIndices(step.start, step.end, st0, sdt, y.length);
        y = i1 >= i0 ? y.slice(i0, i1 + 1) : new Float64Array(0);
        st0 = st0 + i0 * sdt;
        offset += i0;
        continue;
      }
      if (step.kind === 'decimate') {
        const factor = Math.max(1, Math.round(step.factor));
        y = decimateArray(y, factor, step.method);
        if (step.method === 'minmax') sdt = (sdt * factor) / 2;
        else sdt = sdt * factor;
        continue;
      }
      if (step.kind === 'neuropil' && !neuropil) {
        if (sweepsOut.length === 0 && !warnings.includes('No neuropil channel: neuropil subtraction skipped.')) {
          warnings.push('No neuropil channel: neuropil subtraction skipped.');
        }
        continue;
      }
      try {
        y = applyStep(step, y, { t0: st0, dt: sdt, fs: 1 / (sdt * timeScale), neuropil, offset });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!warnings.includes(msg)) warnings.push(msg);
      }
    }
    if (!firstMeta) firstMeta = { t0: st0, dt: sdt };
    sweepsOut.push({ id: sw.id, label: sw.label, value: sw.value ?? null, y });
  }
  if (firstMeta) {
    t0 = firstMeta.t0;
    dt = firstMeta.dt;
  } else {
    // No sweeps selected: still report the cropped clock.
    for (const step of steps) {
      if (step.kind === 'crop' && step.start !== null) t0 = Math.max(t0, step.start);
    }
  }

  for (const step of steps) {
    if (step.kind === 'dff') {
      unit = step.asPercent ? '%' : '';
      channelName = 'ΔF/F₀';
    }
  }

  const avgStep = [...steps].reverse().find((s): s is TraceAverageStep => s.kind === 'average');
  // Display decimation never feeds the average: the mean and its SD / SEM / CI are computed from
  // the full-resolution sweeps (exactly what measurements use), then decimated for drawing. Min/max
  // pairs averaged sweep by sweep would mix different samples (a jittered 9 pA event would draw a
  // 9 pA mean with zero SD).
  const decimateSteps = steps.filter((s): s is Extract<TraceProcessingStep, { kind: 'decimate' }> => s.kind === 'decimate');
  let average: ProcessedTraceAverage | null = null;
  if (avgStep && sweepsOut.length > 0) {
    if (options.forDisplay && decimateSteps.length > 0) {
      const full = processTraceSet(set, { ...options, forDisplay: false }).average;
      average = full ? decimateTraceAverage(full, decimateSteps) : null;
    } else {
      average = averageSweeps(sweepsOut.map((s) => s.y), avgStep.error);
    }
  }

  const result: ProcessedTraces = {
    traceSetId: set.id,
    channelId: channel.id,
    channelName,
    unit,
    timeUnit: set.timeUnit,
    dt,
    t0,
    sweeps: sweepsOut,
    average,
    warnings,
  };
  PROCESS_CACHE.unshift({ key, data, neuropil: npData, result });
  if (PROCESS_CACHE.length > PROCESS_CACHE_MAX) PROCESS_CACHE.length = PROCESS_CACHE_MAX;
  return result;
}

/**
 * Mean ± error of every selected sweep for drawing, when the chain itself has no averaging step:
 * averaged at full resolution (as measurements are), then put through the chain's display
 * decimation — never an average of per-sweep decimated samples.
 */
export function displayTraceAverage(
  set: TraceSet,
  options: Pick<ProcessTraceOptions, 'channelId' | 'stepLimit'>,
  error: TraceErrorKind,
): ProcessedTraceAverage | null {
  const full = processTraceSet(set, { ...options, forDisplay: false });
  if (full.sweeps.length === 0) return null;
  const avg = averageSweeps(full.sweeps.map((s) => s.y), error);
  const decimate = (options.stepLimit !== undefined ? set.processing.slice(0, options.stepLimit) : set.processing)
    .filter(isStepEnabled)
    .filter((s): s is Extract<TraceProcessingStep, { kind: 'decimate' }> => s.kind === 'decimate');
  return decimate.length > 0 ? decimateTraceAverage(avg, decimate) : avg;
}

/** Decode a raw (unprocessed) channel sweep as Float32. */
export function rawTraceSweep(set: TraceSet, channelId: string, sweepIndex: number): Float32Array {
  const ch = set.channels.find((c) => c.id === channelId);
  return decodeSamples(ch?.data[sweepIndex] ?? '');
}
