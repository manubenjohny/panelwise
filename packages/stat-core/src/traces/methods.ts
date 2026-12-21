/**
 * Methods prose for continuous recordings: one sentence per processing chain and per
 * measurement node, following the conventions of `guardrails/methods-prose.ts`.
 *
 * Example: "Traces were low-pass filtered at 2 kHz (4-pole Bessel, zero-phase) and averaged
 * over 10 sweeps (mean ± SEM)."
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type {
  TraceMeasurementNode,
  TraceProcessingStep,
  TraceSet,
  TraceTimeUnit,
} from '../schema/trace-types.js';
import {
  boxcarPointsForCutoff,
  savitzkyGolayCutoffHz,
  savitzkyGolayWindowForCutoff,
} from './filters.js';
import { TRACE_MEASURE_LABEL } from './measure.js';
import { isStepEnabled } from './processing.js';
import { primaryTraceChannel, traceSampleRateHz, TRACE_TIME_UNIT_LABEL } from './samples.js';

function fmt(v: number, digits = 3): string {
  if (!Number.isFinite(v)) return String(v);
  return String(Number(v.toPrecision(digits)));
}

/** "2 kHz", "500 Hz", "0.5 Hz". */
export function formatHz(hz: number): string {
  if (hz >= 1000) return `${fmt(hz / 1000)} kHz`;
  return `${fmt(hz)} Hz`;
}

function formatTime(v: number, unit: TraceTimeUnit): string {
  return `${fmt(v)} ${TRACE_TIME_UNIT_LABEL[unit]}`;
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

const ERROR_LABEL: Record<string, string> = {
  sd: 'mean ± SD',
  sem: 'mean ± SEM',
  ci95: 'mean with 95% confidence interval',
  none: 'mean',
};

/** One clause per processing step (no leading capital, no full stop). */
export function describeTraceStep(step: TraceProcessingStep, set: TraceSet, sweepCount: number): string | null {
  const fs = traceSampleRateHz(set);
  const unit = set.timeUnit;
  const what = set.modality === 'imaging' ? 'ROIs' : 'sweeps';
  switch (step.kind) {
    case 'crop':
      if (step.start === null && step.end === null) return null;
      if (step.start !== null && step.end !== null) {
        return `cropped to ${fmt(step.start)}–${formatTime(step.end, unit)}`;
      }
      return step.start !== null
        ? `cropped to start at ${formatTime(step.start, unit)}`
        : `cropped to end at ${formatTime(step.end!, unit)}`;
    case 'select_sweeps':
      return `restricted to ${step.sweepIds.length} of ${set.sweeps.length} ${what}`;
    case 'baseline':
      return step.method === 'linear'
        ? `baseline-corrected by subtracting a straight line fitted to ${fmt(step.start)}–${formatTime(step.end, unit)}`
        : `baseline-subtracted (mean of ${fmt(step.start)}–${formatTime(step.end, unit)})`;
    case 'neuropil':
      return `neuropil-corrected (F − ${fmt(step.factor, 2)} × F_neu)`;
    case 'lowpass': {
      const zp = step.zeroPhase !== false;
      switch (step.design) {
        case 'bessel':
          return `low-pass filtered at ${formatHz(step.cutoffHz)} (${step.poles ?? 4}-pole Bessel${zp ? ', zero-phase' : ''})`;
        case 'butterworth':
          return `low-pass filtered at ${formatHz(step.cutoffHz)} (${step.poles ?? 4}-pole Butterworth${zp ? ', zero-phase' : ''})`;
        case 'gaussian':
          return `low-pass filtered at ${formatHz(step.cutoffHz)} (Gaussian)`;
        case 'boxcar': {
          const pts = step.windowPoints ?? boxcarPointsForCutoff(step.cutoffHz, fs);
          return `smoothed with a ${pts}-point moving average`;
        }
        case 'savitzky_golay': {
          const order = step.polyOrder ?? 2;
          const win = step.windowPoints ?? savitzkyGolayWindowForCutoff(step.cutoffHz, order, fs);
          return `smoothed with a Savitzky–Golay filter (${win} points, order ${order}; approximately ${formatHz(
            savitzkyGolayCutoffHz(win, order, fs),
          )} cutoff)`;
        }
      }
      return null;
    }
    case 'highpass':
      return `high-pass filtered at ${formatHz(step.cutoffHz)} (${step.poles ?? 2}-pole Butterworth${
        step.zeroPhase !== false ? ', zero-phase' : ''
      })`;
    case 'notch': {
      const h = step.harmonics ?? 0;
      return `notch-filtered at ${formatHz(step.frequencyHz)}${
        h > 0 ? ` and ${h} harmonic${h === 1 ? '' : 's'}` : ''
      } (Q = ${fmt(step.q ?? 30)}${step.zeroPhase !== false ? ', zero-phase' : ''})`;
    }
    case 'dff':
      if (step.f0 === 'percentile') {
        const win = step.window !== undefined ? ` over a ${formatTime(step.window, unit)} running window` : '';
        return `expressed as ΔF/F₀ with F₀ the ${ordinal(Math.round(step.percentile ?? 8))} percentile${win}`;
      }
      return `expressed as ΔF/F₀ with F₀ the mean of ${fmt(step.start ?? set.t0)}–${
        step.end !== undefined ? formatTime(step.end, unit) : 'the end'
      }`;
    case 'average':
      return `averaged over ${sweepCount} ${sweepCount === 1 ? what.slice(0, -1) : what} (${ERROR_LABEL[step.error] ?? 'mean'})`;
    case 'decimate':
      return null;
  }
}

function joinClauses(clauses: readonly string[]): string {
  if (clauses.length <= 1) return clauses[0] ?? '';
  return `${clauses.slice(0, -1).join(', ')} and ${clauses[clauses.length - 1]}`;
}

/** Methods sentences for a trace set: acquisition plus the processing chain. */
export function describeTraceProcessing(set: TraceSet): string {
  const steps = set.processing.filter(isStepEnabled);
  const ch = primaryTraceChannel(set);
  const fs = traceSampleRateHz(set);
  const sentences: string[] = [];
  const kind = set.modality === 'imaging' ? 'Fluorescence traces' : 'Recordings';
  const signal = ch ? `${ch.name}${ch.unit ? `, ${ch.unit}` : ''}` : '';
  sentences.push(
    `${kind}${signal ? ` (${signal})` : ''} of "${set.name}" were sampled at ${formatHz(fs)}${
      set.sweeps.length > 1 ? ` (${set.sweeps.length} ${set.modality === 'imaging' ? 'ROIs' : 'sweeps'})` : ''
    }.`,
  );
  const select = steps.find((s) => s.kind === 'select_sweeps');
  const sweepCount =
    select && select.kind === 'select_sweeps'
      ? set.sweeps.filter((s) => select.sweepIds.includes(s.id)).length
      : set.sweeps.length;
  const perSweep = steps.filter((s) => s.kind !== 'average');
  const avg = steps.filter((s) => s.kind === 'average').pop();
  const clauses: string[] = [];
  for (const step of perSweep) {
    const c = describeTraceStep(step, set, sweepCount);
    if (c) clauses.push(c);
  }
  if (avg) {
    const c = describeTraceStep(avg, set, sweepCount);
    if (c) clauses.push(c);
  }
  if (clauses.length > 0) {
    sentences.push(`Traces were ${joinClauses(clauses)}.`);
  }
  return sentences.join(' ');
}

/** Methods sentence for a measurement node. */
export function describeTraceMeasurement(node: TraceMeasurementNode, sets: readonly TraceSet[]): string {
  const linked = sets.filter((s) => node.traceSetIds.includes(s.id));
  const first = linked[0];
  const m = first?.measure;
  const unit = first?.timeUnit ?? 'ms';
  const parts: string[] = [];
  if (m) {
    const pol = m.polarity === 'max' ? 'maximum' : m.polarity === 'min' ? 'minimum' : 'largest deflection';
    parts.push(
      `Peak (${pol}) was measured between ${fmt(m.start)} and ${formatTime(m.end, unit)} relative to the mean baseline from ${fmt(
        m.baselineStart,
      )} to ${formatTime(m.baselineEnd, unit)}`,
    );
  }
  const what = TRACE_MEASURE_LABEL[node.measure].toLowerCase();
  if (node.output === 'vs_sweep_value') {
    const xName = first?.sweepValueName ?? 'the per-sweep value';
    parts.push(`${what} was tabulated against ${xName.toLowerCase()} for each cell`);
  } else if (node.output === 'per_cell') {
    const how = node.combine === 'median' ? 'the median over sweeps' : node.combine === 'first' ? 'the first sweep' : 'the mean over sweeps';
    parts.push(`one ${what} value per cell (${how}) was pooled by group across ${linked.length} recording${linked.length === 1 ? '' : 's'}`);
  } else {
    parts.push('every measurement was tabulated per sweep');
  }
  if (m?.fitDecay !== false && (node.measure === 'decay_tau' || node.output === 'per_sweep')) {
    parts.push('decay τ was obtained from a single-exponential fit (Levenberg–Marquardt) from the peak to the end of the window');
  }
  const s = parts.join('; ');
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}.` : '';
}

/** All trace Methods paragraphs of a workspace (one per trace set, then one per measurement). */
export function describeWorkspaceTraces(
  traceSets: readonly TraceSet[] | undefined,
  measurements: readonly TraceMeasurementNode[] | undefined,
): string[] {
  const out: string[] = [];
  for (const set of traceSets ?? []) out.push(describeTraceProcessing(set));
  for (const node of measurements ?? []) {
    if (node.enabled === false) continue;
    const s = describeTraceMeasurement(node, traceSets ?? []);
    if (s) out.push(s);
  }
  return out;
}
