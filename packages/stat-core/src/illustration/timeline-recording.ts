/**
 * A protocol row of a timeline that follows the protocol of a recording of the project.
 *
 * The recording owns the protocol: it is designed there (or read from the file of the recording) and drawn with
 * its traces. A row that follows it keeps a copy of the steps, so the drawing can be drawn from its own settings
 * alone, and the copy is brought in step with the recording whenever the recordings of the project change.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { Illustration, TimelineItem, TimelineParams, TimelineRow } from '../schema/illustration-types.js';
import type { TraceSet } from '../schema/trace-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { TRACE_TIME_UNIT_LABEL } from '../traces/samples.js';
import { traceProtocolWaveforms } from '../traces/stimulus.js';
import { settleAttachments } from './attach.js';
import { TIMELINE_DEFAULTS, TIMELINE_LIMITS } from './timeline.js';

const r6 = (v: number): number => Math.round(v * 1e6) / 1e6;

/** The steps of a protocol, read from its waveforms. */
export interface ProtocolSteps {
  /** The level the protocol rests at: the level at the start of the first sweep. */
  base: number;
  /** The time the first sweep ends at. */
  to: number;
  items: TimelineItem[];
  /** What could not be shown as it is, in plain words. */
  notes: string[];
}

/**
 * The steps of a protocol row from the waveforms of a protocol: one waveform per sweep, as flattened breakpoints
 * `[t0, v0, t1, v1, …]`. A stretch whose level changes from sweep to sweep becomes a family of steps. Sweeps that
 * differ in their times, and ramps that differ from sweep to sweep, are shown as the first sweep has them.
 */
export function timelineItemsFromWaveforms(waveforms: readonly ArrayLike<number>[]): ProtocolSteps {
  const sweeps = waveforms.filter((w) => w.length >= 4).map((w) => Array.from({ length: Math.floor(w.length / 2) }, (_, k): [number, number] => [w[2 * k]!, w[2 * k + 1]!]));
  const notes: string[] = [];
  const first = sweeps[0];
  if (!first) return { base: 0, to: 0, items: [], notes };
  const end = first[first.length - 1]![0];
  const tol = Math.max(1e-12, Math.abs(end) * 1e-9);
  const alike = (s: [number, number][]): boolean => s.length === first.length && s.every((p, k) => Math.abs(p[0] - first[k]![0]) <= tol);
  let used = sweeps;
  if (!sweeps.every(alike)) {
    used = [first];
    notes.push('The sweeps differ in their times: the first sweep is shown.');
  } else if (sweeps.length > TIMELINE_LIMITS.levels + 1) {
    used = sweeps.slice(0, TIMELINE_LIMITS.levels + 1);
    notes.push(`The recording has ${sweeps.length} sweeps: the first ${used.length} are shown.`);
  }
  const base = r6(first[0]![1]);
  const items: TimelineItem[] = [];
  let rampsDiffer = false;
  for (let k = 0; k + 1 < first.length; k++) {
    const [a, b] = [first[k]![0], first[k + 1]![0]];
    // a jump from one level to another takes no time
    if (b - a <= tol) continue;
    const starts = used.map((s) => r6(s[k]![1]));
    const ends = used.map((s) => r6(s[k + 1]![1]));
    if (starts.every((v, s) => v === ends[s])) {
      if (starts.every((v) => v === base)) continue;
      const value = starts[0]!;
      const further = [...new Set(starts.slice(1))].filter((v) => v !== value);
      const before = items[items.length - 1];
      const goesOn = before !== undefined && before.endValue === undefined && before.value === value && Math.abs(before.to! - a) <= tol && (before.levels ?? []).join() === further.join();
      if (goesOn) before.to = r6(b);
      else items.push({ id: '', from: r6(a), to: r6(b), value, ...(further.length ? { levels: further } : {}) });
    } else {
      if (starts.some((v) => v !== starts[0]) || ends.some((v) => v !== ends[0])) rampsDiffer = true;
      items.push({ id: '', from: r6(a), to: r6(b), value: starts[0]!, ...(ends[0] !== starts[0] ? { endValue: ends[0]! } : {}) });
    }
  }
  if (rampsDiffer) notes.push('A ramp differs from sweep to sweep: the first sweep is shown.');
  if (items.length > TIMELINE_LIMITS.items) {
    notes.push(`The protocol has ${items.length} steps: the first ${TIMELINE_LIMITS.items} are shown.`);
    items.length = TIMELINE_LIMITS.items;
  }
  return { base, to: r6(end), items: items.map((i, k) => ({ ...i, id: `i${k + 1}` })), notes };
}

/** The protocol of a recording as a timeline can show it. */
export interface RecordingProtocol extends ProtocolSteps {
  /** The name of the protocol (`Vcmd`) and the unit of its levels. */
  name: string;
  unit: string;
  /** The unit of time of the recording, as it is written: `ms`. */
  timeUnit: string;
}

/** The protocol of a recording, or null when it has none. */
export function recordingProtocol(set: TraceSet): RecordingProtocol | null {
  if (!set.protocol) return null;
  const waveforms = traceProtocolWaveforms(set);
  if (!waveforms.some((w) => w.length >= 4)) return null;
  return { ...timelineItemsFromWaveforms(waveforms), name: set.protocol.name, unit: set.protocol.unit, timeUnit: TRACE_TIME_UNIT_LABEL[set.timeUnit] };
}

/** The recordings of a project that have a protocol a timeline can follow. */
export function recordingsWithProtocol(ws: Pick<SigCurveWorkspace, 'traceSets'>): TraceSet[] {
  return (ws.traceSets ?? []).filter((t) => recordingProtocol(t) !== null);
}

/** A row as a protocol row that follows a recording. A recording without a protocol leaves the row as it is. */
export function rowFollowingRecording(row: TimelineRow, set: TraceSet): TimelineRow {
  const read = recordingProtocol(set);
  if (!read) return row;
  const { mark: _mark, color: _color, base: _base, unit: _unit, ...rest } = row;
  return { ...rest, kind: 'protocol', items: read.items, ...(read.base !== 0 ? { base: read.base } : {}), ...(read.unit.trim() ? { unit: read.unit.trim() } : {}), recording: { id: set.id, name: set.name } };
}

/** A timeline with one of its rows made to follow a recording. */
export function timelineRowFollowing(params: TimelineParams, rowId: string, set: TraceSet): TimelineParams {
  return { ...params, rows: params.rows.map((r) => (r.id === rowId ? rowFollowingRecording(r, set) : r)) };
}

/** A timeline with the span and the unit of time of a recording: from the start of a sweep to its end. */
export function timelineWithTimeOf(params: TimelineParams, set: TraceSet): TimelineParams {
  const read = recordingProtocol(set);
  if (!read || !(read.to > 0)) return params;
  const { tickEvery: _tickEvery, ...rest } = params;
  return { ...rest, from: 0, to: read.to, unit: read.timeUnit };
}

/** A timeline of the protocol of a recording alone: one row that follows it, over a scale bar. Null without a protocol. */
export function timelineOfRecording(set: TraceSet): TimelineParams | null {
  const read = recordingProtocol(set);
  if (!read) return null;
  return {
    from: 0,
    to: read.to > 0 ? read.to : 1,
    unit: read.timeUnit,
    widthMm: TIMELINE_DEFAULTS.widthMm,
    rowMm: TIMELINE_DEFAULTS.rowMm,
    axis: 'bar',
    rows: [rowFollowingRecording({ id: 'r1', kind: 'protocol', items: [] }, set)],
  };
}

const sameSteps = (a: TimelineRow, b: TimelineRow): boolean =>
  a.base === b.base && a.unit === b.unit && a.recording?.name === b.recording?.name && a.items.length === b.items.length && JSON.stringify(a.items) === JSON.stringify(b.items);

/** A timeline with the rows that follow a recording in step with it; the same object when they already are. */
function timelineInStep(params: TimelineParams, sets: ReadonlyMap<string, TraceSet>): TimelineParams {
  let changed = false;
  const rows = params.rows.map((row) => {
    // a recording that is gone, or that lost its protocol, leaves the steps as they were last
    const set = row.recording && row.kind === 'protocol' ? sets.get(row.recording.id) : undefined;
    if (!set) return row;
    const next = rowFollowingRecording(row, set);
    if (next === row || sameSteps(next, row)) return row;
    changed = true;
    return next;
  });
  return changed ? { ...params, rows } : params;
}

/** A drawing with its timelines in step with the recordings they follow; the same object when they already are. */
export function illustrationFollowingRecordings(ws: Pick<SigCurveWorkspace, 'assets' | 'traceSets'>, illustration: Illustration): Illustration {
  const sets = new Map((ws.traceSets ?? []).map((t) => [t.id, t]));
  const timelines = new Set(illustration.parts.filter((p) => p.type === 'timeline').map((p) => p.id));
  if (!timelines.size || !sets.size) return illustration;
  let changed = false;
  const parts = illustration.parts.map((p) => {
    if (p.type !== 'timeline') return p;
    const params = timelineInStep(p.params, sets);
    if (params === p.params) return p;
    changed = true;
    return { ...p, params };
  });
  // a state may hold a timeline's settings of its own
  const states = illustration.states?.map((state) => {
    let touched = false;
    const overrides = state.overrides.map((o) => {
      if (!o.params || !timelines.has(o.partId)) return o;
      const params = timelineInStep(o.params as TimelineParams, sets);
      if (params === o.params) return o;
      touched = true;
      return { ...o, params };
    });
    if (!touched) return state;
    changed = true;
    return { ...state, overrides };
  });
  if (!changed) return illustration;
  // what holds on to a timeline, or goes around it, finds its place again
  return settleAttachments(ws as Parameters<typeof settleAttachments>[0], { ...illustration, parts, ...(states ? { states } : {}) });
}

/**
 * The project with every timeline row that follows a recording in step with the protocol of that recording.
 * The same object when nothing had to change, so it can be called after any change of the recordings.
 */
export function followRecordings<W extends Pick<SigCurveWorkspace, 'assets' | 'traceSets' | 'illustrations'>>(ws: W): W {
  if (!ws.illustrations?.length || !ws.traceSets?.length) return ws;
  let changed = false;
  const illustrations = ws.illustrations.map((ill) => {
    const next = illustrationFollowingRecordings(ws, ill);
    if (next !== ill) changed = true;
    return next;
  });
  return changed ? { ...ws, illustrations } : ws;
}

/** The names of the recordings the timelines of a drawing follow, each once. */
export function recordingsFollowed(illustration: Pick<Illustration, 'parts'>): string[] {
  return [...new Set(illustration.parts.flatMap((p) => (p.type === 'timeline' ? p.params.rows.flatMap((r) => (r.recording ? [r.recording.name] : [])) : [])))];
}
