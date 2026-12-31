/** The check of a figure says so when a timeline follows a recording but counts in no unit of time. */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  createTraceSet,
  defaultPart,
  designedProtocol,
  timelineRowFollowing,
  timelineWithUnit,
  type SigCurveWorkspace,
  type TimelineParams,
  type TimelinePart,
  type TraceSet,
} from '@sigcurve/stat-core';
import { checkFigure, checkProject, describePanelSource } from '../src/index.js';

/** A made-up recording of 400 ms with a step from 50 to 250 ms. */
function recording(): TraceSet {
  const set = createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 3 }, () => new Float32Array(401)) }] });
  return { ...set, protocol: designedProtocol(set, { holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level: -60, levelDelta: 20, duration: 200 }] }, { name: 'Vcmd', unit: 'mV' }) };
}
/** A figure with one panel that shows a drawing with one timeline. */
function project(params: TimelineParams, sets: TraceSet[]): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
  layout.panels = [{ id: 'p', plotId: '', xMm: 5, yMm: 5, widthMm: 120, heightMm: 60, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout], traceSets: sets }, { id: 'ill', name: 'Scheme', widthMm: 120, heightMm: 60 });
  const part = defaultPart('timeline', [60, 30]);
  return addDrawnPart(ws, 'ill', { ...part, params } as typeof part).workspace;
}
const axis = (unit: string | undefined): TimelineParams => ({
  from: 0,
  to: 300,
  ...(unit ? { unit } : {}),
  widthMm: 70,
  rowMm: 4.5,
  rows: [
    { id: 'r1', name: 'Command', kind: 'protocol', base: 0, items: [{ id: 'i1', from: 10, to: 20, value: 5 }] },
    { id: 'r2', kind: 'periods', items: [{ id: 'i1', from: 100, to: 200, label: 'Drug' }] },
  ],
});

describe('the check of a figure with a timeline that follows a recording', () => {
  it('warns when the timeline counts in something that is no unit of time, and names the rows and the unit of the recording', () => {
    const set = recording();
    const ws = project(timelineRowFollowing(axis('sweeps'), 'r1', set), [set]);
    const name = (ws.illustrations![0]!.parts[0] as TimelinePart).name;
    const issue = checkFigure(ws, 'L').find((i) => i.code === 'timeline_time_unit')!;
    expect(issue).toMatchObject({
      severity: 'warning',
      panelId: 'p',
      message: `Panel a: the timeline “${name}” follows a recording but counts in “sweeps”, which is no unit of time`,
      detail: 'The steps of Command are placed by the numbers of the recording, which are in ms, and may not agree with what is written at the axis. Give the timeline a unit of time (ms, s, min, h, days, weeks) and they are converted to it.',
    });
    expect(describePanelSource(ws, 'L', 'p')!.timelineUnits).toEqual([{ name, unit: 'sweeps', rows: ['Command'], recordingUnits: ['ms'] }]);
    // File > Check Project lists it with the figure
    expect(checkProject(ws).figures.flatMap((f) => f.issues).some((i) => i.code === 'timeline_time_unit')).toBe(true);
    // without any unit
    const bare = project(timelineRowFollowing(axis(undefined), 'r1', set), [set]);
    expect(checkFigure(bare, 'L').find((i) => i.code === 'timeline_time_unit')!.message).toBe(`Panel a: the timeline “${name}” follows a recording but has no unit of time`);
  });

  it('has nothing to say once the timeline has a unit of time, or when no row follows a recording', () => {
    const set = recording();
    const following = timelineRowFollowing(axis('sweeps'), 'r1', set);
    const fixed = project(timelineWithUnit(following, 's', [set]), [set]);
    expect(checkFigure(fixed, 'L').some((i) => i.code === 'timeline_time_unit')).toBe(false);
    expect(describePanelSource(fixed, 'L', 'p')!.timelineUnits).toBeUndefined();
    expect(checkFigure(project(axis('sweeps'), [set]), 'L').some((i) => i.code === 'timeline_time_unit')).toBe(false);
  });
});
