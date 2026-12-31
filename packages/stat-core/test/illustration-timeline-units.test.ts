/** A timeline row that follows a recording has its times in the unit of the timeline, whatever unit the recording counts in. */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  createEmptyWorkspace,
  createTraceSet,
  defaultPart,
  designedProtocol,
  findIllustration,
  followRecordings,
  isTimeUnit,
  layoutTimeline,
  recordingTimeOn,
  rowsWithoutTimeUnit,
  timelineFollowing,
  timelineOfRecording,
  timelineRowFollowing,
  timeUnitFactor,
  timelineUnitProblems,
  timelineWithTimeOf,
  timelineWithUnit,
  type SigCurveWorkspace,
  type TimelineParams,
  type TimelinePart,
  type TimelineRow,
  type TraceSet,
} from '../src/index.js';

const ID = 'ill';
/**
 * A made-up recording of 0.4 s with a family of steps from 0.05 to 0.25 s, counted in the unit given: 400 ms
 * with a step from 50 to 250 in `ms`, 400000 with a step from 50000 to 250000 in `us`.
 */
function recording(timeUnit: 's' | 'ms' | 'us' = 'ms', more: Partial<TraceSet> = {}, level = -60): TraceSet {
  const per = { s: 0.001, ms: 1, us: 1000 }[timeUnit];
  const set = { ...createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: per, timeUnit, channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 5 }, () => new Float32Array(401)) }] }), ...more };
  return { ...set, protocol: designedProtocol(set, { holding: -80, delay: 50 * per, epochs: [{ id: 'e1', type: 'step', level, levelDelta: 20, duration: 200 * per }] }, { name: 'Vcmd', unit: 'mV' }) };
}
const typed = (id: string, items: TimelineRow['items'] = [{ id: 'i1', from: 10, to: 20, value: 5 }]): TimelineRow => ({ id, kind: 'protocol', base: 0, items });
const axis = (from: number, to: number, unit: string | undefined, rows: TimelineRow[]): TimelineParams => ({ from, to, ...(unit ? { unit } : {}), widthMm: 70, rowMm: 4.5, rows });
const steps = (p: TimelineParams, row = 0): [number, number | undefined][] => p.rows[row]!.items.map((i) => [i.from, i.to]);
function project(params: TimelineParams, sets: TraceSet[]): SigCurveWorkspace {
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), traceSets: sets }, { id: ID, name: 'Scheme', widthMm: 120, heightMm: 60 });
  const part = defaultPart('timeline', [60, 30]);
  return addDrawnPart(ws, ID, { ...part, params } as typeof part).workspace;
}
const timeline = (ws: SigCurveWorkspace): TimelinePart => findIllustration(ws, ID)!.parts[0] as TimelinePart;
/** Where the line of a protocol row runs, to the thousandth of a millimeter. */
const drawn = (p: TimelineParams): number[][] => layoutTimeline(p).lines.filter((l) => l.role === 'protocol' || l.role === 'family').map((l) => l.points.flat().map((v) => Math.round(v * 1000) / 1000));

describe('units of time', () => {
  it('knows the units of time as people write them, and what one is in another', () => {
    for (const unit of ['ms', 's', 'min', 'h', 'days', 'weeks', 'd', 'wk', 'sec', 'Sec.', ' MIN ', 'hours', 'µs', 'μs', 'us', 'ns', 'Milliseconds']) expect(isTimeUnit(unit)).toBe(true);
    // one capital letter is another thing (S is siemens), and so is anything that is not a unit of time
    for (const unit of ['', undefined, 'S', 'H', 'D', 'm', 'M', 'mV', 'sweeps', 'a.u.', 'trial', 'toString', 'constructor']) expect(isTimeUnit(unit)).toBe(false);
    expect(timeUnitFactor('ms', 's')).toBe(0.001);
    expect(timeUnitFactor('s', 'ms')).toBe(1000);
    expect(timeUnitFactor('µs', 'ms')).toBe(0.001);
    expect(timeUnitFactor('μs', 'ms')).toBe(0.001);
    expect(timeUnitFactor('ms', 'ms')).toBe(1);
    expect(timeUnitFactor('min', 's')).toBe(60);
    expect(timeUnitFactor('days', 'h')).toBe(24);
    expect(timeUnitFactor('weeks', 'days')).toBe(7);
    expect(timeUnitFactor('ms', 'sweeps')).toBeNull();
    expect(timeUnitFactor('ms', undefined)).toBeNull();
    expect(timeUnitFactor('mV', 's')).toBeNull();
  });
});

describe('a row that follows a recording, on a timeline in another unit of time', () => {
  it('has the times of the recording converted to the unit of the timeline, and leaves the axis as it is', () => {
    // a recording in ms, and a timeline from 0 to 400 s that is there already
    const set = recording('ms');
    const seconds = axis(0, 400, 's', [typed('r1')]);
    const following = timelineRowFollowing(seconds, 'r1', set);
    expect(following.rows[0]).toEqual({ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3' }, items: [{ id: 'i1', from: 0.05, to: 0.25, value: -60, levels: [-40, -20, 0, 20] }] });
    expect(following).toMatchObject({ from: 0, to: 400, unit: 's' });
    // the step is drawn where 0.05 to 0.25 s is on this axis: where it is drawn on the same axis counted in ms
    const inMs = timelineRowFollowing(axis(0, 400000, 'ms', [typed('r1')]), 'r1', set);
    expect(steps(inMs)).toEqual([[50, 250]]);
    expect(drawn(following)).toEqual(drawn(inMs));
    // and not where 50 to 250 s would be
    expect(drawn(following)).not.toEqual(drawn({ ...following, rows: [{ ...following.rows[0]!, items: [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }] }] }));
    expect(recordingTimeOn(following, set)).toEqual({ recordingUnit: 'ms', factor: 0.001, to: 0.4 });
    expect(recordingTimeOn(inMs, set)).toEqual({ recordingUnit: 'ms', factor: 1, to: 400 });
  });

  it('converts from and to every unit: a recording in s, ms or µs on a timeline in ms, s or min', () => {
    for (const unit of ['s', 'ms', 'us'] as const) {
      const set = recording(unit);
      expect(steps(timelineRowFollowing(axis(0, 400, 'ms', [typed('r1')]), 'r1', set))).toEqual([[50, 250]]);
      expect(steps(timelineRowFollowing(axis(0, 0.4, 's', [typed('r1')]), 'r1', set))).toEqual([[0.05, 0.25]]);
      expect(steps(timelineRowFollowing(axis(0, 1, 'min', [typed('r1')]), 'r1', set))).toEqual([[0.000833333333333, 0.00416666666667]]);
      // a timeline made from the recording counts in the unit of the recording
      expect(timelineOfRecording(set)!.unit).toBe({ s: 's', ms: 'ms', us: 'µs' }[unit]);
    }
    expect(steps(timelineOfRecording(recording('s'))!)).toEqual([[0.05, 0.25]]);
    expect(steps(timelineOfRecording(recording('us'))!)).toEqual([[50000, 250000]]);
  });

  it('keeps each row in the unit of the timeline where rows follow recordings in different units, and leaves typed rows alone', () => {
    const [a, b] = [recording('ms', { id: 'a', name: 'Cell 1' }), recording('s', { id: 'b', name: 'Cell 2' }, -50)];
    const start = axis(0, 0.4, 's', [typed('r1'), typed('r2'), typed('r3')]);
    const both = timelineRowFollowing(timelineRowFollowing(start, 'r1', a), 'r2', b);
    expect(steps(both, 0)).toEqual([[0.05, 0.25]]);
    expect(steps(both, 1)).toEqual([[0.05, 0.25]]);
    expect(both.rows[1]!.items[0]!.value).toBe(-50);
    expect(both.rows[2]).toBe(start.rows[2]);
    // in step already: nothing changes
    expect(timelineFollowing(both, [a, b])).toBe(both);
    // the unit of the timeline changes: both rows are converted from their recordings, the typed row keeps its numbers
    const inMs = timelineWithUnit(both, 'ms', [a, b]);
    expect(inMs.unit).toBe('ms');
    expect([steps(inMs, 0), steps(inMs, 1), steps(inMs, 2)]).toEqual([[[50, 250]], [[50, 250]], [[10, 20]]]);
    expect(steps(timelineWithUnit(inMs, ' min ', [a, b]), 1)).toEqual([[0.000833333333333, 0.00416666666667]]);
    expect(timelineWithUnit(inMs, 's', [a, b])).toEqual(both);
  });

  it('keeps an axis that was cut to a part of the sweep, when the row is made to follow and when the recording changes', () => {
    const set = recording('ms');
    const cut = { ...axis(0.02, 0.3, 's', [typed('r1')]), tickEvery: 0.05 };
    const following = timelineRowFollowing(cut, 'r1', set);
    expect(following).toMatchObject({ from: 0.02, to: 0.3, unit: 's', tickEvery: 0.05 });
    expect(steps(following)).toEqual([[0.05, 0.25]]);
    const ws = project(following, [set]);
    expect(followRecordings(ws)).toBe(ws);
    const changed = followRecordings({ ...ws, traceSets: [recording('ms', {}, -40)] });
    expect(timeline(changed).params).toMatchObject({ from: 0.02, to: 0.3, unit: 's', tickEvery: 0.05 });
    expect(timeline(changed).params.rows[0]!.items).toEqual([{ id: 'i1', from: 0.05, to: 0.25, value: -40, levels: [-20, 0, 20, 40] }]);
  });

  it('takes the time of the recording when asked, and puts every row that follows a recording in the new unit', () => {
    const [a, b] = [recording('ms', { id: 'a', name: 'Cell 1' }), recording('s', { id: 'b', name: 'Cell 2' })];
    const both = timelineRowFollowing(timelineRowFollowing({ ...axis(0, 400, 's', [typed('r1'), typed('r2')]), tickEvery: 100 }, 'r1', a), 'r2', b);
    const taken = timelineWithTimeOf(both, a, [a, b]);
    expect(taken).toMatchObject({ from: 0, to: 400, unit: 'ms' });
    expect(taken.tickEvery).toBeUndefined();
    expect([steps(taken, 0), steps(taken, 1)]).toEqual([[[50, 250]], [[50, 250]]]);
    expect(recordingTimeOn(taken, a)).toEqual({ recordingUnit: 'ms', factor: 1, to: 400 });
    expect(recordingTimeOn(taken, b)).toEqual({ recordingUnit: 's', factor: 1000, to: 400 });
  });

  it('puts a row right that an earlier version left with the numbers of the recording under another unit', () => {
    // as it was saved: a timeline in s whose row holds 50 to 250, the ms of the recording
    const set = recording('ms');
    const stale = axis(0, 400, 's', [{ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3' }, items: [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }] }]);
    const ws = project(stale, [set]);
    const opened = followRecordings(ws);
    expect(opened).not.toBe(ws);
    expect(steps(timeline(opened).params)).toEqual([[0.05, 0.25]]);
    expect(timeline(opened).params).toMatchObject({ from: 0, to: 400, unit: 's' });
    expect(followRecordings(opened)).toBe(opened);
  });

  it('converts in a state that holds settings of its own for the timeline, by the unit those settings have', () => {
    const set = recording('ms');
    const ws = project(timelineOfRecording(set)!, [set]);
    const ill = findIllustration(ws, ID)!;
    const own = { ...timeline(ws).params, to: 0.4, unit: 's' };
    const stated = { ...ws, illustrations: [{ ...ill, states: [{ id: 's1', name: 'In seconds', overrides: [{ partId: ill.parts[0]!.id, params: own }] }] }] };
    const followed = findIllustration(followRecordings(stated), ID)!;
    expect(steps(followed.states![0]!.overrides[0]!.params as TimelineParams)).toEqual([[0.05, 0.25]]);
    expect(steps((followed.parts[0] as TimelinePart).params)).toEqual([[50, 250]]);
  });
});

describe('a timeline that counts in no unit of time', () => {
  it('takes the time of the recording when it has nothing else on it', () => {
    const set = recording('ms');
    for (const unit of [undefined, 'sweeps']) {
      const bare = { ...axis(0, 10, unit, [typed('r1'), { id: 'r2', kind: 'periods' as const, items: [] }]), tickEvery: 2 };
      const following = timelineRowFollowing(bare, 'r1', set);
      expect(following).toMatchObject({ from: 0, to: 400, unit: 'ms' });
      expect(following.tickEvery).toBeUndefined();
      expect(steps(following)).toEqual([[50, 250]]);
      expect(rowsWithoutTimeUnit(following)).toEqual([]);
    }
    // a unit of time is kept, whatever is on the timeline
    expect(timelineRowFollowing(axis(0, 10, 'min', [typed('r1')]), 'r1', set)).toMatchObject({ from: 0, to: 10, unit: 'min' });
  });

  it('otherwise keeps its axis, places the steps by the numbers of the recording, and says so', () => {
    const set = recording('ms');
    const sweeps = axis(0, 300, 'sweeps', [{ ...typed('r1'), name: 'Command' }, typed('r2')]);
    const following = timelineRowFollowing(sweeps, 'r1', set);
    expect(following).toMatchObject({ from: 0, to: 300, unit: 'sweeps' });
    expect(steps(following)).toEqual([[50, 250]]);
    expect(recordingTimeOn(following, set)).toEqual({ recordingUnit: 'ms', factor: null, to: 400 });
    expect(rowsWithoutTimeUnit(following)).toEqual(['Command']);
    const ws = project(following, [set]);
    expect(timelineUnitProblems(findIllustration(ws, ID)!, undefined, ws)).toEqual([{ name: timeline(ws).name, unit: 'sweeps', rows: ['Command'], recordingUnits: ['ms'] }]);
    // without a unit at all, and a row without a name
    const none = timelineRowFollowing(axis(0, 300, undefined, [typed('r1'), typed('r2')]), 'r2', set);
    expect(rowsWithoutTimeUnit(none)).toEqual(['row 2']);
    // given a unit of time, the steps are converted to it and nothing is left to say
    const fixed = timelineWithUnit(following, 's', [set]);
    expect(steps(fixed)).toEqual([[0.05, 0.25]]);
    expect(rowsWithoutTimeUnit(fixed)).toEqual([]);
    const right = project(fixed, [set]);
    expect(timelineUnitProblems(findIllustration(right, ID)!, undefined, right)).toEqual([]);
    // a hidden timeline is not reported, nor one whose rows are all typed
    const hidden = { ...findIllustration(ws, ID)!, parts: [{ ...timeline(ws), hidden: true }] };
    expect(timelineUnitProblems(hidden, undefined, ws)).toEqual([]);
    expect(rowsWithoutTimeUnit(sweeps)).toEqual([]);
    // back to no unit of time: the numbers of the recording again
    expect(steps(timelineWithUnit(fixed, '', [set]))).toEqual([[50, 250]]);
    expect(timelineWithUnit(fixed, '', [set]).unit).toBeUndefined();
  });

  it('converts the steps of a row whose recording is gone from the old unit to the new one', () => {
    const set = recording('ms');
    const following = timelineRowFollowing(axis(0, 0.4, 's', [typed('r1'), typed('r2')]), 'r1', set);
    // the recording is no longer in the project: the row cannot be read again
    const inMs = timelineWithUnit(following, 'ms', []);
    expect(steps(inMs, 0)).toEqual([[50, 250]]);
    expect(inMs.rows[0]!.recording).toEqual({ id: 'rec', name: 'Cell 3' });
    // a typed row keeps its numbers: they are the user's
    expect(steps(inMs, 1)).toEqual([[10, 20]]);
    // to a unit that is no unit of time, the steps stay as they were last
    expect(steps(timelineWithUnit(following, 'sweeps', []), 0)).toEqual([[0.05, 0.25]]);
  });
});
