/** A protocol row of a timeline that follows the protocol of a recording of the project. */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  createEmptyWorkspace,
  createTraceSet,
  defaultPart,
  describeDrawnParts,
  designedProtocol,
  findIllustration,
  followRecordings,
  IllustrationSchema,
  layoutTimeline,
  recordingProtocol,
  recordingsFollowed,
  recordingsWithProtocol,
  timelineItemsFromWaveforms,
  timelineOfRecording,
  timelineRowFollowing,
  timelineStart,
  timelineWithTimeOf,
  type SigCurveWorkspace,
  type StimulusDesign,
  type TimelineParams,
  type TimelinePart,
  type TraceSet,
} from '../src/index.js';

const ID = 'ill';
/** A recording of 400 ms with made-up samples, and the protocol of a design when one is given. */
function recording(design?: StimulusDesign, sweeps = 5, more: Partial<TraceSet> = {}): TraceSet {
  const set = { ...createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: sweeps }, () => new Float32Array(401)) }] }), ...more };
  return design ? { ...set, protocol: designedProtocol(set, design, { name: 'Vcmd', unit: 'mV' }) } : set;
}
const family = (level = -60): StimulusDesign => ({ holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level, levelDelta: 20, duration: 200 }] });
/** A project with a drawing that holds one timeline, and the recordings given. */
function project(params: TimelineParams, sets: TraceSet[]): SigCurveWorkspace {
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), traceSets: sets }, { id: ID, name: 'Scheme', widthMm: 120, heightMm: 60 });
  const part = defaultPart('timeline', [60, 30]);
  return addDrawnPart(ws, ID, { ...part, params } as typeof part).workspace;
}
const timeline = (ws: SigCurveWorkspace): TimelinePart => findIllustration(ws, ID)!.parts[0] as TimelinePart;

describe('the steps of a protocol, read from its waveforms', () => {
  it('reads a family of steps: the level that changes from sweep to sweep, over the level the protocol rests at', () => {
    const read = recordingProtocol(recording(family()))!;
    expect(read).toEqual({ name: 'Vcmd', unit: 'mV', timeUnit: 'ms', base: -80, to: 400, notes: [], items: [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }] });
  });

  it('reads a step, a ramp from the level before it and the pulses of a train, one after the other', () => {
    const design: StimulusDesign = {
      holding: -80,
      delay: 20,
      epochs: [
        { id: 'e1', type: 'step', level: -100, duration: 30 },
        { id: 'e2', type: 'ramp', level: 40, duration: 100 },
        { id: 'e3', type: 'train', level: 0, duration: 100, pulses: 2, pulseWidth: 10 },
      ],
    };
    const read = recordingProtocol(recording(design, 3))!;
    expect(read.notes).toEqual([]);
    expect(read.items).toEqual([
      { id: 'i1', from: 20, to: 50, value: -100 },
      { id: 'i2', from: 50, to: 150, value: -100, endValue: 40 },
      { id: 'i3', from: 150, to: 160, value: 0 },
      { id: 'i4', from: 160, to: 200, value: 40 },
      { id: 'i5', from: 200, to: 210, value: 0 },
      { id: 'i6', from: 210, to: 250, value: 40 },
    ]);
  });

  it('shows the first sweep, and says so, where the sweeps differ in their times or a ramp differs from sweep to sweep', () => {
    const longer = recordingProtocol(recording({ holding: 0, delay: 50, epochs: [{ id: 'e1', type: 'step', level: 10, duration: 100, durationDelta: 20 }] }, 3))!;
    expect(longer.items).toEqual([{ id: 'i1', from: 50, to: 150, value: 10 }]);
    expect(longer.notes).toEqual(['The sweeps differ in their times: the first sweep is shown.']);
    const ramps = recordingProtocol(recording({ holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'ramp', level: -40, levelDelta: 20, duration: 100 }] }, 3))!;
    expect(ramps.items).toEqual([{ id: 'i1', from: 50, to: 150, value: -80, endValue: -40 }]);
    expect(ramps.notes).toEqual(['A ramp differs from sweep to sweep: the first sweep is shown.']);
  });

  it('reads waveforms that were not designed here: breakpoints as a file of a recording gives them', () => {
    // two sweeps: a step that is the same in both joins the stretch before it; a later one differs
    const read = timelineItemsFromWaveforms([
      [0, -70, 10, -70, 10, -90, 30, -90, 60, -90, 60, -20, 90, -20, 90, -70, 120, -70],
      [0, -70, 10, -70, 10, -90, 30, -90, 60, -90, 60, 0, 90, 0, 90, -70, 120, -70],
    ]);
    expect(read).toEqual({ base: -70, to: 120, notes: [], items: [{ id: 'i1', from: 10, to: 60, value: -90 }, { id: 'i2', from: 60, to: 90, value: -20, levels: [0] }] });
    expect(timelineItemsFromWaveforms([])).toEqual({ base: 0, to: 0, items: [], notes: [] });
    // more sweeps than a step has levels
    const many = timelineItemsFromWaveforms(Array.from({ length: 50 }, (_, s) => [0, 0, 10, 0, 10, s + 1, 20, s + 1, 20, 0, 30, 0]));
    expect(many.items[0]!.levels).toHaveLength(40);
    expect(many.notes).toEqual(['The recording has 50 sweeps: the first 41 are shown.']);
  });

  it('knows which recordings of a project have a protocol', () => {
    const [bare, designed] = [recording(undefined, 2, { id: 'a', name: 'Cell 1' }), recording(family(), 2, { id: 'b', name: 'Cell 2' })];
    expect(recordingProtocol(bare)).toBeNull();
    expect(recordingsWithProtocol({ traceSets: [bare, designed] }).map((t) => t.name)).toEqual(['Cell 2']);
    expect(recordingsWithProtocol({})).toEqual([]);
    expect(timelineOfRecording(bare)).toBeNull();
  });
});

describe('a timeline that follows a recording', () => {
  it('is made from the protocol of a recording: one row that follows it, over the time of a sweep', () => {
    const set = recording(family());
    const made = timelineOfRecording(set)!;
    expect(made).toEqual({
      from: 0,
      to: 400,
      unit: 'ms',
      widthMm: 70,
      rowMm: 4.5,
      axis: 'bar',
      rows: [{ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3' }, items: [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }] }],
    });
    const drawn = layoutTimeline(made);
    expect(drawn.lines.filter((l) => l.role === 'protocol')).toHaveLength(1);
    expect(drawn.lines.filter((l) => l.role === 'family')).toHaveLength(4);
    expect(drawn.texts.filter((t) => t.role === 'level').map((t) => t.text)).toEqual(['−80 mV', '−60 to +20 mV']);
    // a row of a timeline that is there already follows; the timeline takes the time of the recording when asked
    const days = timelineStart('treatment');
    const following = timelineRowFollowing(days, 'r2', set);
    // the timeline counts in days and the recording in ms: the times are converted (50 ms is 5.8e-7 days)
    expect(following.rows[1]).toEqual({ id: 'r2', name: 'Doses', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3' }, items: [{ id: 'i1', from: 5.78703703704e-7, to: 2.89351851852e-6, value: -60, levels: [-40, -20, 0, 20] }] });
    expect(following.rows[0]).toBe(days.rows[0]);
    expect(following).toMatchObject({ from: -7, to: 28, unit: 'days' });
    expect(timelineWithTimeOf({ ...following, tickEvery: 7 }, set)).toMatchObject({ from: 0, to: 400, unit: 'ms' });
    expect(timelineWithTimeOf({ ...following, tickEvery: 7 }, set).tickEvery).toBeUndefined();
    expect(timelineWithTimeOf(following, set).rows[1]!.items).toEqual(made.rows[0]!.items);
    // a recording without a protocol changes nothing
    expect(timelineRowFollowing(days, 'r2', recording())).toEqual(days);
  });

  it('is brought in step when the protocol of the recording changes, and is left alone when it is in step', () => {
    const set = recording(family());
    const typed = { id: 'r2', kind: 'protocol' as const, base: 0, items: [{ id: 'i1', from: 0, to: 100, value: 5 }] };
    const ws = project({ ...timelineOfRecording(set)!, rows: [...timelineOfRecording(set)!.rows, typed] }, [set]);
    expect(followRecordings(ws)).toBe(ws);

    const changed = { ...ws, traceSets: [recording(family(-50), 3, { name: 'Cell 3, repeat' })] };
    const followed = followRecordings(changed);
    expect(followed).not.toBe(changed);
    expect(timeline(followed).params.rows[0]).toEqual({ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3, repeat' }, items: [{ id: 'i1', from: 50, to: 250, value: -50, levels: [-30, -10] }] });
    // a row whose steps are typed is not touched, nor anything else of the timeline
    expect(timeline(followed).params.rows[1]).toBe(timeline(ws).params.rows[1]);
    expect(timeline(followed).place).toEqual(timeline(ws).place);
    expect(followRecordings(followed)).toBe(followed);

    // a recording that is gone, or that has no protocol any more, leaves the steps as they were last
    const gone = { ...ws, traceSets: [] };
    expect(followRecordings(gone)).toBe(gone);
    const bare = { ...ws, traceSets: [recording()] };
    expect(followRecordings(bare)).toBe(bare);
    expect(timeline(bare).params.rows[0]!.items).toHaveLength(1);
  });

  it('follows in a state that holds settings of its own for the timeline, is kept by a saved project, and is named among the sources', () => {
    const set = recording(family());
    const ws = project(timelineOfRecording(set)!, [set]);
    const ill = findIllustration(ws, ID)!;
    const inState = { ...ill, states: [{ id: 's1', name: 'Before', overrides: [{ partId: ill.parts[0]!.id, params: { ...timeline(ws).params, rowMm: 6 } }] }] };
    const stated = { ...ws, illustrations: [inState], traceSets: [recording(family(-40), 2)] };
    const followed = findIllustration(followRecordings(stated), ID)!;
    const own = followed.states![0]!.overrides[0]!.params as TimelineParams;
    expect(own.rowMm).toBe(6);
    expect(own.rows[0]!.items).toEqual([{ id: 'i1', from: 50, to: 250, value: -40, levels: [-20] }]);
    expect((followed.parts[0] as TimelinePart).params.rows[0]!.items).toEqual(own.rows[0]!.items);

    expect(IllustrationSchema.parse(ill)).toEqual(ill);
    expect(recordingsFollowed(ill)).toEqual(['Cell 3']);
    expect(describeDrawnParts(ill)).toBe('Drawn in Panelwise: 1 timeline. Protocol of the recording Cell 3.');
  });
});
