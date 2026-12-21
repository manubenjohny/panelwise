/**
 * Designed stimuli: a recording's protocol written as epochs (step, ramp, pulse train) whose
 * level and duration may change from sweep to sweep, in the manner of an episodic
 * acquisition program's waveform table. The per-sweep command waveforms are computed from
 * the design, so a step family, a multi-step family or a ramp can be drawn with the traces
 * of any recording, including ones imported without a protocol.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { StimulusDesign, StimulusEpoch, TraceProtocol, TraceSet } from '../schema/trace-types.js';
import { newTraceId } from './factory.js';
import { primaryTraceChannel, traceSetDuration, TRACE_TIME_UNIT_LABEL } from './samples.js';

const r9 = (v: number): number => Math.round(v * 1e9) / 1e9;

/** Level of an epoch in sweep `s` (0-based). */
export function stimulusEpochLevel(ep: StimulusEpoch, s: number): number {
  return r9(ep.level + s * (ep.levelDelta ?? 0));
}

/** Duration of an epoch in sweep `s` (0-based), never negative. */
export function stimulusEpochDuration(ep: StimulusEpoch, s: number): number {
  return r9(Math.max(0, ep.duration + s * (ep.durationDelta ?? 0)));
}

/**
 * Command waveform of sweep `s` as flattened breakpoints `[t0, v0, t1, v1, …]`, times from
 * the start of the sweep. Holds the holding level until `totalDuration` (or the end of the
 * last epoch, whichever is later).
 */
export function stimulusWaveform(design: StimulusDesign, s: number, totalDuration: number): number[] {
  const pts: Array<[number, number]> = [];
  const push = (t: number, v: number): void => {
    const p: [number, number] = [r9(t), r9(v)];
    const last = pts[pts.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) return;
    pts.push(p);
  };
  let t = Math.max(0, design.delay);
  let prev = design.holding;
  push(0, prev);
  push(t, prev);
  for (const ep of design.epochs) {
    const dur = stimulusEpochDuration(ep, s);
    const level = stimulusEpochLevel(ep, s);
    if (ep.type === 'ramp') {
      push(t + dur, level);
      prev = level;
    } else if (ep.type === 'train') {
      const n = Math.max(1, Math.round(ep.pulses ?? 5));
      const period = dur / n;
      const w = Math.min(period, Math.max(0, ep.pulseWidth ?? period / 5));
      for (let i = 0; i < n; i++) {
        const ts = t + i * period;
        push(ts, prev);
        push(ts, level);
        push(ts + w, level);
        push(ts + w, prev);
      }
      push(t + dur, prev);
    } else {
      push(t, level);
      push(t + dur, level);
      prev = level;
    }
    t += dur;
  }
  push(t, design.holding);
  push(Math.max(t, totalDuration), design.holding);
  return pts.flat();
}

/** One waveform per sweep. */
export function stimulusWaveforms(design: StimulusDesign, sweepCount: number, totalDuration: number): number[][] {
  return Array.from({ length: Math.max(1, sweepCount) }, (_, s) => stimulusWaveform(design, s, totalDuration));
}

/** The protocol waveforms of a recording: computed from its design when it has one. */
export function traceProtocolWaveforms(set: TraceSet): number[][] {
  const p = set.protocol;
  if (!p) return [];
  if (p.design) return stimulusWaveforms(p.design, set.sweeps.length, traceSetDuration(set));
  return p.waveforms;
}

/** A protocol for `set` from a design (the waveforms are filled in). */
export function designedProtocol(
  set: TraceSet,
  design: StimulusDesign,
  meta: { name: string; unit: string },
): TraceProtocol {
  return {
    name: meta.name,
    unit: meta.unit,
    source: 'manual',
    design,
    waveforms: stimulusWaveforms(design, set.sweeps.length, traceSetDuration(set)),
  };
}

/** The per-sweep levels of the first epoch that changes from sweep to sweep (for I–V tables). */
export function stimulusSweepLevels(design: StimulusDesign, sweepCount: number): number[] | null {
  const ep = design.epochs.find((e) => (e.levelDelta ?? 0) !== 0);
  if (!ep) return null;
  return Array.from({ length: sweepCount }, (_, s) => stimulusEpochLevel(ep, s));
}

export type StimulusPresetKind = 'step' | 'family' | 'multistep' | 'ramp' | 'train';

export const STIMULUS_PRESETS: ReadonlyArray<{ kind: StimulusPresetKind; label: string }> = [
  { kind: 'step', label: 'Single step' },
  { kind: 'family', label: 'Step family' },
  { kind: 'multistep', label: 'Multi-step family (pre-pulse + test)' },
  { kind: 'ramp', label: 'Ramp' },
  { kind: 'train', label: 'Pulse train' },
];

/** 1, 2 or 5 × 10^k at or below x. */
function niceDown(x: number): number {
  if (!(x > 0)) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  return r9((m >= 5 ? 5 : m >= 2 ? 2 : 1) * p);
}

/** What the recording measures decides the command: voltage clamp, current clamp or imaging. */
export function stimulusKindFor(set: TraceSet): 'voltage' | 'current' | 'other' {
  const unit = primaryTraceChannel(set)?.unit ?? '';
  if (set.modality === 'imaging') return 'other';
  if (/^[pnµum]?A$/.test(unit)) return 'voltage';
  if (/^[µum]?V$/.test(unit)) return 'current';
  return 'other';
}

/** A ready-made design for a recording, timed to its sweep length. */
export function stimulusPreset(
  kind: StimulusPresetKind,
  set: TraceSet,
): { name: string; unit: string; design: StimulusDesign } {
  const total = traceSetDuration(set) || 1;
  const delay = niceDown(total * 0.1);
  const main = niceDown(total * 0.6);
  const mode = stimulusKindFor(set);
  const meta =
    mode === 'voltage'
      ? { name: 'Vcmd', unit: 'mV' }
      : mode === 'current'
        ? { name: 'Icmd', unit: 'pA' }
        : { name: 'Stimulus', unit: '' };
  const v = (voltage: number, current: number, other: number): number =>
    mode === 'voltage' ? voltage : mode === 'current' ? current : other;
  const holding = v(-70, 0, 0);
  const epoch = (e: Omit<StimulusEpoch, 'id'>): StimulusEpoch => ({ id: newTraceId('epoch'), ...e });
  switch (kind) {
    case 'family':
      return {
        ...meta,
        design: {
          holding: v(-80, 0, 0),
          delay,
          epochs: [epoch({ type: 'step', level: v(-100, -100, 0.2), levelDelta: v(10, 25, 0.2), duration: main })],
        },
      };
    case 'multistep':
      return {
        ...meta,
        design: {
          holding: v(-80, 0, 0),
          delay,
          epochs: [
            epoch({ type: 'step', level: v(-120, -100, 0.2), levelDelta: v(10, 25, 0.2), duration: niceDown(total * 0.45) }),
            epoch({ type: 'step', level: v(0, 200, 1), duration: niceDown(total * 0.2) }),
          ],
        },
      };
    case 'ramp':
      return {
        ...meta,
        design: {
          holding,
          delay,
          epochs: [
            epoch({ type: 'step', level: v(-100, -100, 0), duration: niceDown(total * 0.1) }),
            epoch({ type: 'ramp', level: v(40, 300, 1), duration: main }),
          ],
        },
      };
    case 'train': {
      const pulses = 5;
      const span = niceDown(total * 0.5);
      return {
        ...meta,
        design: {
          holding,
          delay,
          epochs: [epoch({ type: 'train', level: v(0, 500, 1), duration: span, pulses, pulseWidth: niceDown(span / pulses / 5) })],
        },
      };
    }
    default:
      return {
        ...meta,
        design: { holding, delay, epochs: [epoch({ type: 'step', level: v(-10, 100, 1), duration: main })] },
      };
  }
}

function fmt(v: number): string {
  return Number(v.toPrecision(6)).toString().replace('-', '−');
}

/** "Holding −80 mV; step to −100 mV (+10 mV per sweep) for 100 ms; …" */
export function describeStimulus(protocol: Pick<TraceProtocol, 'unit' | 'design'>, timeUnit: TraceSet['timeUnit']): string {
  const d = protocol.design;
  if (!d) return '';
  const u = protocol.unit ? ` ${protocol.unit}` : '';
  const tu = ` ${TRACE_TIME_UNIT_LABEL[timeUnit]}`;
  const per = (delta: number | undefined, unit: string): string =>
    delta ? ` (${delta > 0 ? '+' : '−'}${fmt(Math.abs(delta))}${unit} per sweep)` : '';
  const parts = [`Holding ${fmt(d.holding)}${u}`];
  for (const ep of d.epochs) {
    const dur = `${fmt(ep.duration)}${tu}${per(ep.durationDelta, tu)}`;
    if (ep.type === 'ramp') parts.push(`ramp to ${fmt(ep.level)}${u}${per(ep.levelDelta, u)} over ${dur}`);
    else if (ep.type === 'train')
      parts.push(
        `${ep.pulses ?? 5} pulses to ${fmt(ep.level)}${u}${per(ep.levelDelta, u)}` +
          `${ep.pulseWidth !== undefined ? `, ${fmt(ep.pulseWidth)}${tu} wide` : ''}, over ${dur}`,
      );
    else parts.push(`step to ${fmt(ep.level)}${u}${per(ep.levelDelta, u)} for ${dur}`);
  }
  return `${parts.join('; ')}.`;
}
