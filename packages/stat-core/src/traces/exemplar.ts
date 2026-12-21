/**
 * Choosing an exemplar trace: which sweep (or cell) looks most like the mean of those shown.
 *
 * For every sweep the recording's processing chain keeps, over the time window shown, the
 * root-mean-square difference from the mean of all those sweeps,
 *
 *   RMS = √( Σᵢ (yᵢ − ȳᵢ)² / n ),
 *
 * over the samples where both the sweep and the mean have a value. The smallest is the most
 * typical sweep. This only helps pick which trace to show; it is not an analysis, and nothing
 * here changes the data, the mean or any measurement.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */
import type { TraceSet } from '../schema/trace-types.js';
import { processTraceSet, timeWindowToIndices, type ProcessedTraces } from './processing.js';
import { maxOfAll } from '../math/spread-safe.js';

/** One line of the plain-language note shown with the ranking. */
export const EXEMPLAR_NOTE =
  'Ranked by root-mean-square difference from the mean of these traces over the time shown. A guide for choosing an example to show, not an analysis.';

export interface ExemplarRank {
  id: string;
  label: string;
  /** Position among the processed sweeps. */
  index: number;
  /** RMS difference from the mean, in the trace's unit (NaN when nothing could be compared). */
  rms: number;
  /** Samples compared. */
  n: number;
}

export interface ExemplarRanking {
  /** Closest to the mean first; sweeps that could not be compared last. */
  ranked: ExemplarRank[];
  /** Unit of the RMS values (the processed trace's unit). */
  unit: string;
  /** Time window compared, in the recording's time unit. */
  start: number;
  end: number;
  /** Sweeps compared (the mean is theirs). */
  sweepCount: number;
}

/**
 * Rank processed sweeps by their RMS difference from their mean over [start, end] (null or
 * absent: from the first / to the last sample).
 */
export function rankExemplarSweeps(
  processed: Pick<ProcessedTraces, 'sweeps' | 't0' | 'dt' | 'unit'>,
  window: { start?: number | null; end?: number | null } = {},
): ExemplarRanking {
  const sweeps = processed.sweeps;
  const len = sweeps.length > 0 ? maxOfAll(sweeps.map((s) => s.y.length)) : 0;
  const dt = processed.dt > 0 ? processed.dt : 1;
  const [i0, i1] = timeWindowToIndices(window.start, window.end, processed.t0, dt, len);
  // Mean of the sweeps at each sample (over the sweeps that have a value there).
  const width = Math.max(0, i1 - i0 + 1);
  const mean = new Float64Array(width);
  const count = new Uint32Array(width);
  for (const s of sweeps) {
    const end = Math.min(i1, s.y.length - 1);
    for (let i = i0; i <= end; i++) {
      const v = s.y[i]!;
      if (Number.isFinite(v)) {
        mean[i - i0] += v;
        count[i - i0]++;
      }
    }
  }
  for (let k = 0; k < width; k++) mean[k] = count[k] > 0 ? mean[k]! / count[k]! : NaN;
  const ranked: ExemplarRank[] = sweeps.map((s, index) => {
    let ss = 0;
    let n = 0;
    const end = Math.min(i1, s.y.length - 1);
    for (let i = i0; i <= end; i++) {
      const v = s.y[i]!;
      const m = mean[i - i0]!;
      if (!Number.isFinite(v) || !Number.isFinite(m)) continue;
      ss += (v - m) * (v - m);
      n++;
    }
    return { id: s.id, label: s.label, index, rms: n > 0 ? Math.sqrt(ss / n) : NaN, n };
  });
  ranked.sort((a, b) => {
    const fa = Number.isFinite(a.rms);
    const fb = Number.isFinite(b.rms);
    if (fa !== fb) return fa ? -1 : 1;
    return fa && a.rms !== b.rms ? a.rms - b.rms : a.index - b.index;
  });
  const tEnd = processed.t0 + Math.max(0, len - 1) * dt;
  return {
    ranked,
    unit: processed.unit,
    start: len > 0 ? processed.t0 + i0 * dt : (window.start ?? processed.t0),
    end: len > 0 ? processed.t0 + i1 * dt : (window.end ?? tEnd),
    sweepCount: sweeps.length,
  };
}

/**
 * The ranking for a recording as a trace graph shows it: after its processing chain (without
 * display-only decimation), on one channel, over the graph's time window.
 */
export function traceExemplarRanking(
  set: TraceSet,
  options: { channelId?: string; start?: number | null; end?: number | null } = {},
): ExemplarRanking {
  const processed = processTraceSet(set, { channelId: options.channelId });
  return rankExemplarSweeps(processed, { start: options.start, end: options.end });
}

/**
 * Sweeps a trace graph draws one by one: those in `sweepIds` (in recorded order), or all of them
 * when the list is absent or names none of them.
 */
export function drawnTraceSweeps<T extends { id: string }>(sweeps: readonly T[], sweepIds: readonly string[] | undefined): readonly T[] {
  if (!sweepIds?.length) return sweeps;
  const keep = new Set(sweepIds);
  const out = sweeps.filter((s) => keep.has(s.id));
  return out.length ? out : sweeps;
}
