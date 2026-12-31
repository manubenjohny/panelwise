/**
 * A timeline: where its rows, bars, marks and protocol lines are drawn, the text its rows are typed as, and the
 * part on a drawing.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addTimelineRow,
  buildIllustrationPanelScene,
  changeDrawnPart,
  changeTimelineRow,
  changeTimelineRowKind,
  changeTimelineSpan,
  createEmptyWorkspace,
  defaultPart,
  describeDrawnParts,
  findIllustration,
  layoutTimeline,
  moveTimelineRow,
  partBox,
  removeTimelineRow,
  renderSceneToSvg,
  resizePart,
  TIMELINE_LIMITS,
  TIMELINE_STARTS,
  timelineItemsFromText,
  timelineItemsText,
  timelineNumber,
  timelinePatch,
  timelineStart,
  timelineStep,
  unsavableDrawing,
  type SigCurveWorkspace,
  type TimelineParams,
  type TimelinePart,
} from '../src/index.js';

const plain = (rows: TimelineParams['rows'], more: Partial<TimelineParams> = {}): TimelineParams => ({ from: 0, to: 100, widthMm: 100, rowMm: 4, rows, ...more });

describe('numbers and steps of a timeline', () => {
  it('writes a true minus, a plus where asked, and no needless decimals', () => {
    expect([timelineNumber(-80), timelineNumber(10, true), timelineNumber(0, true), timelineNumber(2.5), timelineNumber(0.1 + 0.2)]).toEqual(['−80', '+10', '0', '2.5', '0.3']);
  });
  it('finds a round step for a span', () => {
    expect([timelineStep(100, 10), timelineStep(35, 8), timelineStep(30, 4), timelineStep(1, 4), timelineStep(0, 5)]).toEqual([10, 5, 10, 0.5, 1]);
  });
});

describe('where a timeline is drawn', () => {
  it('lays periods as bars at their times, with a label on the bar where it fits and beside it where it does not', () => {
    const layout = layoutTimeline(plain([{ id: 'r1', name: 'Solution', kind: 'periods', items: [{ id: 'a', from: 0, to: 40, label: 'Control' }, { id: 'b', from: 40, to: 43, label: 'Drug' }, { id: 'c', from: 150, to: 160, label: 'Off the axis' }] }]));
    expect(layout.bars.map((b) => [b.id, b.box.x0, b.box.x1])).toEqual([['a', -50, -10], ['b', -10, -7]]);
    expect(layout.bars[0]!.box.y1 - layout.bars[0]!.box.y0).toBe(4);
    const texts = Object.fromEntries(layout.texts.map((t) => [t.text, t]));
    expect(texts.Control).toMatchObject({ at: [-30, 0], anchor: 'middle', on: 'a', role: 'item' });
    // too narrow for its label: beside the bar, on the side with room
    expect(texts.Drug).toMatchObject({ anchor: 'start', role: 'item' });
    expect(texts.Drug!.at[0]).toBeCloseTo(-6.2, 3);
    expect(texts.Drug!.on).toBeUndefined();
    expect(texts.Solution).toMatchObject({ anchor: 'end', role: 'row', at: [-51.6, 0] });
    expect(texts['Off the axis']).toBeUndefined();
    // no room on the bar nor beside it: over the bar, and the row is higher for it
    const tight = layoutTimeline(plain([{ id: 'r1', name: 'Phase', kind: 'periods', items: [{ id: 'a', from: 0, to: 5, label: 'Acclimation' }, { id: 'b', from: 5, to: 100, label: 'Treatment' }] }]));
    const overBar = tight.texts.find((t) => t.text === 'Acclimation')!;
    expect(overBar).toMatchObject({ anchor: 'middle', role: 'item' });
    expect(overBar.at[0]).toBe(-47.5);
    expect(overBar.at[1]).toBeLessThan(tight.bars[0]!.box.y0);
    expect(tight.rows[0]!.y1 - tight.rows[0]!.y0).toBeGreaterThan(4);
    expect(tight.rows[0]!.y0).toBeLessThan(overBar.at[1]);
    // to the left of its bar where the axis has room there
    const left = layoutTimeline(plain([{ id: 'r1', kind: 'periods', items: [{ id: 'a', from: 40, to: 43, label: 'Drug' }, { id: 'b', from: 43, to: 100 }] }]));
    expect(left.texts.find((t) => t.text === 'Drug')).toMatchObject({ anchor: 'end', at: [-10.8, 0] });
  });

  it('draws an axis with round numbers under the rows, the unit under them, or a scale bar, or nothing', () => {
    const rows: TimelineParams['rows'] = [{ id: 'r1', kind: 'periods', items: [{ id: 'a', from: 0, to: 30 }] }];
    const layout = layoutTimeline(plain(rows, { from: -10, to: 30, unit: 'min' }));
    const numbers = layout.texts.filter((t) => t.role === 'number');
    expect(numbers.map((t) => t.text)).toEqual(['−10', '−5', '0', '5', '10', '15', '20', '25', '30']);
    expect(numbers.slice(0, 3).map((t) => t.at[0])).toEqual([-50, -37.5, -25]);
    expect(numbers[8]!.at[0]).toBe(50);
    expect(layout.texts.find((t) => t.role === 'unit')).toMatchObject({ text: 'Time (min)', anchor: 'middle' });
    // the line of the axis and a tick at each number
    expect(layout.lines.filter((l) => l.role === 'axis')).toHaveLength(10);
    // a shorter axis has fewer numbers
    expect(layoutTimeline(plain(rows, { from: -10, to: 30, widthMm: 40 })).texts.filter((t) => t.role === 'number').map((t) => t.text)).toEqual(['−10', '0', '10', '20', '30']);
    // every so many units, as asked
    expect(layoutTimeline(plain(rows, { from: 0, to: 28, tickEvery: 7 })).texts.filter((t) => t.role === 'number').map((t) => t.text)).toEqual(['0', '7', '14', '21', '28']);
    // numbers that would run into each other are left out
    const tight = layoutTimeline(plain(rows, { from: 0, to: 1000, widthMm: 30, tickEvery: 100 })).texts.filter((t) => t.role === 'number');
    expect(tight.length).toBeLessThan(11);
    expect(tight[0]!.text).toBe('0');
    // without the unit
    expect(layoutTimeline(plain(rows, { unit: 'min', names: { unit: false } })).texts.some((t) => t.role === 'unit')).toBe(false);
    // a scale bar: a fifth of the span, rounded, at the right
    const bar = layoutTimeline(plain(rows, { from: 0, to: 500, unit: 'ms', axis: 'bar' }));
    expect(bar.lines.filter((l) => l.role === 'axis')).toHaveLength(0);
    expect(bar.lines.find((l) => l.role === 'scale')!.points.map((p) => p[0])).toEqual([30, 50]);
    expect(bar.texts.find((t) => t.role === 'number')).toMatchObject({ text: '100 ms', at: [40, expect.any(Number)] });
    const none = layoutTimeline(plain(rows, { axis: 'none' }));
    expect(none.lines).toHaveLength(0);
    expect(none.texts).toHaveLength(0);
    expect(none.box).toEqual({ x0: -50, y0: -2, x1: 50, y1: 2 });
  });

  it('marks events at their times, with labels that make room for each other', () => {
    const row = { id: 'r1', name: 'Doses', kind: 'events' as const, items: [{ id: 'a', from: 10, label: 'First dose' }, { id: 'b', from: 12, label: 'Second dose' }, { id: 'c', from: 80 }] };
    const layout = layoutTimeline(plain([row], { axis: 'none' }));
    expect(layout.arrows.map((a) => [a.id, a.from[0], a.to[0]])).toEqual([['a', -40, -40], ['b', -38, -38], ['c', 30, 30]]);
    // an arrow points down, at its time
    expect(layout.arrows[0]!.to[1]).toBeGreaterThan(layout.arrows[0]!.from[1]);
    const labels = layout.texts.filter((t) => t.role === 'item');
    expect(labels.map((t) => t.text)).toEqual(['First dose', 'Second dose']);
    // side by side over their marks, not on top of each other, each with a thin line to its mark
    expect(labels[1]!.at[0] - labels[0]!.at[0]).toBeGreaterThan(10);
    expect(labels[0]!.at[0]).toBeLessThan(-39);
    expect(labels[1]!.at[0]).toBeGreaterThan(-39);
    expect(layout.lines.filter((l) => l.role === 'leader')).toHaveLength(2);
    // other marks
    const stars = layoutTimeline(plain([{ ...row, mark: 'star' }]));
    expect(stars.arrows).toHaveLength(0);
    expect(stars.marks.map((m) => [m.id, m.mark, m.at[0]])).toEqual([['a', 'star', -40], ['b', 'star', -38], ['c', 'star', 30]]);
    const lines = layoutTimeline(plain([{ ...row, mark: 'line' }]));
    expect(lines.lines.filter((l) => l.role === 'event')).toHaveLength(3);
    // without the labels the row is lower
    const bare = layoutTimeline(plain([row], { axis: 'none', names: { items: false } }));
    expect(bare.texts.filter((t) => t.role === 'item')).toHaveLength(0);
    expect(bare.rows[0]!.y1 - bare.rows[0]!.y0).toBeLessThan(layout.rows[0]!.y1 - layout.rows[0]!.y0);
  });

  it('draws a protocol as a line of steps from its level between them, with the levels written', () => {
    const row = { id: 'r1', kind: 'protocol' as const, base: -80, unit: 'mV', items: [{ id: 'a', from: 20, to: 60, value: 10 }] };
    const layout = layoutTimeline(plain([row], { axis: 'none' }));
    const line = layout.lines.find((l) => l.role === 'protocol')!;
    const [low, high] = [Math.max(...line.points.map((p) => p[1])), Math.min(...line.points.map((p) => p[1]))];
    // from the left end at the holding level, up at 20, along, down at 60, to the right end
    expect(line.points).toEqual([[-50, low], [-30, low], [-30, high], [10, high], [10, low], [50, low]]);
    expect(low - high).toBe(8);
    const levels = layout.texts.filter((t) => t.role === 'level');
    expect(levels.map((t) => t.text)).toEqual(['−80 mV', '+10 mV']);
    // the level between the steps before the line, at its height; the step over its level
    expect(levels[0]).toMatchObject({ anchor: 'end', at: [-50.8, low] });
    expect(levels[1]!.at[0]).toBe(-10);
    expect(levels[1]!.at[1]).toBeLessThan(high);
    // with a name before the line, the level is written over the line where it has room
    const named = layoutTimeline(plain([{ ...row, name: 'Voltage' }], { axis: 'none' })).texts;
    expect(named.find((t) => t.role === 'row')).toMatchObject({ text: 'Voltage', anchor: 'end' });
    expect(named.find((t) => t.text === '−80 mV')).toMatchObject({ anchor: 'start', at: [-49.6, expect.any(Number)] });
    expect(named.find((t) => t.text === '−80 mV')!.at[1]).toBeLessThan(low);
    // a ramp, and a step that goes on from the one before it without coming back
    const ramp = layoutTimeline(plain([{ ...row, items: [{ id: 'a', from: 10, to: 20, value: -100 }, { id: 'b', from: 20, to: 60, value: -100, endValue: 60 }] }], { axis: 'none' }));
    const pts = ramp.lines.find((l) => l.role === 'protocol')!.points;
    expect(pts.map((p) => p[0])).toEqual([-50, -40, -40, -30, -30, 10, 10, 50]);
    expect(pts[3]![1]).toBe(pts[4]![1]);
    expect(pts[5]![1]).toBeLessThan(pts[4]![1]);
    // the step down is named under it, the ramp over its highest point
    const said = Object.fromEntries(ramp.texts.filter((t) => t.role === 'level').map((t) => [t.text, t.at[1]]));
    expect(said['−100 mV']).toBeGreaterThan(pts[3]![1]);
    expect(said['−100 to +60 mV']).toBeLessThan(pts[5]![1]);
    expect(ramp.texts.filter((t) => t.role === 'level').map((t) => t.text)).toEqual(['−80 mV', '−100 mV', '−100 to +60 mV']);
    // a family of steps: the first level on the line, the others over it
    const family = layoutTimeline(plain([{ ...row, items: [{ id: 'a', from: 20, to: 60, value: -60, levels: [-40, -20, 0, 20, 40] }] }], { axis: 'none' }));
    expect(family.lines.filter((l) => l.role === 'family')).toHaveLength(5);
    expect(family.texts.filter((t) => t.role === 'level').map((t) => t.text)).toEqual(['−80 mV', '−60 to +40 mV']);
    // pulses that say the same are named once; levels can be left out
    const pulses = { ...row, base: 0, unit: '', items: [{ id: 'a', from: 10, to: 15, value: 1 }, { id: 'b', from: 30, to: 35, value: 1 }, { id: 'c', from: 50, to: 55, value: 1 }] };
    expect(layoutTimeline(plain([pulses])).texts.filter((t) => t.role === 'level').map((t) => t.text)).toEqual(['1']);
    expect(layoutTimeline(plain([pulses], { names: { levels: false } })).texts.filter((t) => t.role === 'level')).toHaveLength(0);
  });

  it('stacks its rows from the top, around its middle, and has a box around all that is drawn', () => {
    const p = timelineStart('treatment');
    const layout = layoutTimeline(p);
    expect(layout.rows.map((r) => r.id)).toEqual(['r1', 'r2', 'r3']);
    for (let i = 1; i < layout.rows.length; i++) expect(layout.rows[i]!.y0).toBeGreaterThan(layout.rows[i - 1]!.y1);
    expect(layout.rows[0]!.y0).toBeCloseTo(-layout.rows[2]!.y1, 3);
    expect(layout.box.x0).toBeLessThan(-p.widthMm / 2);
    expect(layout.box.x1).toBeGreaterThanOrEqual(p.widthMm / 2);
    expect(layout.box.y1).toBeGreaterThan(layout.rows[2]!.y1);
    // nothing on it yet: a bare axis
    const bare = layoutTimeline(plain([]));
    expect(bare.rows).toHaveLength(0);
    expect(bare.lines.some((l) => l.role === 'axis')).toBe(true);
    expect(bare.box.y1 - bare.box.y0).toBeGreaterThan(1);
  });
});

describe('the things of a row, typed one to a line', () => {
  it('reads periods, events and steps, and writes them back the same', () => {
    const periods = timelineItemsFromText('periods', '0-14 Vehicle\n14 to 28 Drug #d1495b\n\n−7–0 Before\n-10..-7');
    expect(periods.problems).toEqual([]);
    expect(periods.items).toEqual([
      { id: 'i1', from: 0, to: 14, label: 'Vehicle' },
      { id: 'i2', from: 14, to: 28, label: 'Drug', color: '#d1495b' },
      { id: 'i3', from: -7, to: 0, label: 'Before' },
      { id: 'i4', from: -10, to: -7 },
    ]);
    expect(timelineItemsText({ kind: 'periods', items: periods.items })).toBe('0-14 Vehicle\n14-28 Drug #d1495b\n-7-0 Before\n-10--7');
    expect(timelineItemsFromText('periods', timelineItemsText({ kind: 'periods', items: periods.items })).items).toEqual(periods.items);

    const events = timelineItemsFromText('events', '7 Injection\n14\n2.5 5 mM KCl');
    expect(events.items).toEqual([{ id: 'i1', from: 7, label: 'Injection' }, { id: 'i2', from: 14 }, { id: 'i3', from: 2.5, label: '5 mM KCl' }]);
    expect(timelineItemsText({ kind: 'events', items: events.items })).toBe('7 Injection\n14\n2.5 5 mM KCl');

    const steps = timelineItemsFromText('protocol', '100-400 10\n400-450 -100 to 60 Ramp\n500-800 -60..40/20\n900-950 1,3,2');
    expect(steps.problems).toEqual([]);
    expect(steps.items).toEqual([
      { id: 'i1', from: 100, to: 400, value: 10 },
      { id: 'i2', from: 400, to: 450, value: -100, endValue: 60, label: 'Ramp' },
      { id: 'i3', from: 500, to: 800, value: -60, levels: [-40, -20, 0, 20, 40] },
      { id: 'i4', from: 900, to: 950, value: 1, levels: [3, 2] },
    ]);
    const written = timelineItemsText({ kind: 'protocol', items: steps.items });
    expect(written).toBe('100-400 10\n400-450 -100 to 60 Ramp\n500-800 -60..40/20\n900-950 1,3,2');
    expect(timelineItemsFromText('protocol', written).items).toEqual(steps.items);
  });

  it('says in plain words which line it could not read, and keeps the others', () => {
    const periods = timelineItemsFromText('periods', 'Vehicle\n0-14 Drug\n5-5 Nothing');
    expect(periods.items).toEqual([{ id: 'i1', from: 0, to: 14, label: 'Drug' }]);
    expect(periods.problems).toEqual(['Line 1: "Vehicle" does not begin with two times. Write the start and the end, then what it is: 0-14 Vehicle.', 'Line 3: it begins and ends at 5. Give it an end after its start.']);
    expect(timelineItemsFromText('events', 'soon').problems).toEqual(['Line 1: "soon" does not begin with a time. Write the time first, then what happens: 7 Injection.']);
    expect(timelineItemsFromText('protocol', '0-10 up').problems).toEqual(['Line 1: after the two times comes the level of the step, a number: 100-400 10.']);
    expect(timelineItemsFromText('protocol', '0-10 0..100/1').problems).toEqual([`Line 1: that is 101 levels. A step has at most ${TIMELINE_LIMITS.levels + 1}.`]);
    // a later time first is put in order
    expect(timelineItemsFromText('periods', '14-0 Back').items).toEqual([{ id: 'i1', from: 0, to: 14, label: 'Back' }]);
    const many = timelineItemsFromText('events', Array.from({ length: TIMELINE_LIMITS.items + 5 }, (_, i) => String(i)).join('\n'));
    expect(many.items).toHaveLength(TIMELINE_LIMITS.items);
    expect(many.problems).toEqual([`Only the first ${TIMELINE_LIMITS.items} lines are kept.`]);
  });
});

describe('changing a timeline', () => {
  it('adds, changes, moves and removes rows', () => {
    let p = plain([]);
    const made = addTimelineRow(p, 'periods');
    p = made.params;
    expect(made.id).toBe('r1');
    expect(p.rows[0]).toMatchObject({ id: 'r1', kind: 'periods', items: [{ from: 25, to: 75 }] });
    p = addTimelineRow(p, 'events').params;
    p = addTimelineRow(p, 'protocol').params;
    expect(p.rows.map((r) => [r.id, r.kind])).toEqual([['r1', 'periods'], ['r2', 'events'], ['r3', 'protocol']]);
    expect(p.rows[2]).toMatchObject({ base: 0, items: [{ from: 30, to: 70, value: 1 }] });
    p = changeTimelineRow(p, 'r2', { name: 'Doses', mark: 'star', color: '#112233' });
    expect(p.rows[1]).toMatchObject({ name: 'Doses', mark: 'star', color: '#112233' });
    // set to nothing: taken away
    p = changeTimelineRow(p, 'r2', { name: '', mark: undefined, color: undefined });
    expect(Object.keys(p.rows[1]!).sort()).toEqual(['id', 'items', 'kind']);
    p = moveTimelineRow(p, 'r3', -1);
    expect(p.rows.map((r) => r.id)).toEqual(['r1', 'r3', 'r2']);
    expect(moveTimelineRow(p, 'r1', -1)).toBe(p);
    p = removeTimelineRow(p, 'r3');
    expect(p.rows.map((r) => r.id)).toEqual(['r1', 'r2']);
    // a new row takes a name that is free
    expect(addTimelineRow(p, 'periods').id).toBe('r3');
    const full = plain(Array.from({ length: TIMELINE_LIMITS.rows }, (_, i) => ({ id: `r${i + 1}`, kind: 'periods' as const, items: [] })));
    expect(() => addTimelineRow(full, 'events')).toThrow(`A timeline has at most ${TIMELINE_LIMITS.rows} rows.`);
  });

  it('makes a row another kind and keeps what it holds', () => {
    const p = plain([{ id: 'r1', name: 'Drug', kind: 'periods', color: '#112233', items: [{ id: 'a', from: 10, to: 40, label: 'On', color: '#445566' }] }]);
    const events = changeTimelineRowKind(p, 'r1', 'events');
    expect(events.rows[0]).toEqual({ id: 'r1', name: 'Drug', kind: 'events', color: '#112233', items: [{ id: 'a', from: 10, label: 'On', color: '#445566' }] });
    const back = changeTimelineRowKind(events, 'r1', 'periods');
    expect(back.rows[0]!.items).toEqual([{ id: 'a', from: 10, to: 20, label: 'On', color: '#445566' }]);
    const steps = changeTimelineRowKind(p, 'r1', 'protocol');
    expect(steps.rows[0]).toMatchObject({ kind: 'protocol', base: 0, items: [{ id: 'a', from: 10, to: 40, value: 1 }] });
    expect(changeTimelineRowKind(p, 'r1', 'periods')).toEqual(p);
  });

  it('keeps the two ends of the axis apart and in order, and what lies outside them', () => {
    const p = plain([{ id: 'r1', kind: 'events', items: [{ id: 'a', from: 90 }] }]);
    expect(changeTimelineSpan(p, 50, 10)).toMatchObject({ from: 10, to: 50 });
    expect(changeTimelineSpan(p, 5, 5)).toMatchObject({ from: 5, to: 6 });
    expect(changeTimelineSpan(p, Number.NaN, 5)).toBe(p);
    const short = changeTimelineSpan(p, 0, 50);
    expect(short.rows[0]!.items).toHaveLength(1);
    expect(layoutTimeline(short).arrows).toHaveLength(0);
    expect(layoutTimeline(changeTimelineSpan(short, 0, 100)).arrows).toHaveLength(1);
  });

  it('has ready timelines that are all in order', () => {
    expect(TIMELINE_STARTS.map((s) => s.id)).toEqual(['treatment', 'application', 'steps', 'ramp', 'pulses']);
    for (const s of TIMELINE_STARTS) {
      const p = timelineStart(s.id);
      expect(p.rows.length, s.id).toBeGreaterThan(0);
      expect(p.rows.every((r) => r.items.length > 0), s.id).toBe(true);
      const layout = layoutTimeline(p);
      expect(Number.isFinite(layout.box.x0 + layout.box.y0 + layout.box.x1 + layout.box.y1), s.id).toBe(true);
      expect(layout.box.x1 - layout.box.x0, s.id).toBeLessThan(110);
    }
    expect(timelineStart('no such thing')).toEqual(timelineStart('treatment'));
  });
});

describe('a timeline on a drawing', () => {
  const ID = 'ill';
  function scene(): SigCurveWorkspace {
    const ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 120, heightMm: 60 });
    return addDrawnPart(ws, ID, defaultPart('timeline', [60, 30])).workspace;
  }
  const part = (ws: SigCurveWorkspace): TimelinePart => findIllustration(ws, ID)!.parts[0] as TimelinePart;
  const svgOf = (ws: SigCurveWorkspace): string => renderSceneToSvg(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: ID }, 120, 60) as never, { xmlDeclaration: false, pretty: false } as never);

  it('is a part of its own tool that can be saved, drawn and counted', () => {
    const ws = scene();
    expect(part(ws)).toMatchObject({ type: 'timeline', name: 'Timeline', place: { xMm: 60, yMm: 30 }, params: { from: -7, to: 28, unit: 'days' } });
    expect(unsavableDrawing(findIllustration(ws, ID)!)).toBeNull();
    const svg = svgOf(ws);
    for (const word of ['Acclimation', 'Treatment', 'Washout', 'Phase', 'Doses', 'Tests', 'Baseline', 'Time (days)', '−7', '28']) expect(svg, word).toContain(`>${word}<`);
    expect(describeDrawnParts(findIllustration(ws, ID)!)).toBe('Drawn in Panelwise: 1 timeline.');
    const box = partBox(part(ws));
    expect(box).toEqual(layoutTimeline(part(ws).params).box);
  });

  it('gets longer and its rows higher when it is resized, and its text keeps its size', () => {
    const ws = scene();
    const before = part(ws);
    const after = part(resizePart(ws, ID, 'part-1', 1.5, 2));
    expect(after.params.widthMm).toBe(before.params.widthMm * 1.5);
    expect(after.params.rowMm).toBe(before.params.rowMm * 2);
    expect(after.params.rows).toEqual(before.params.rows);
  });

  it('takes new settings whole: what the new ones do not have is taken away', () => {
    const ws = scene();
    const { unit: _unit, tickEvery: _tick, ...rest } = part(ws).params;
    const next = changeDrawnPart(ws, ID, 'part-1', { params: timelinePatch({ ...rest, axis: 'bar' }) });
    expect(part(next).params.unit).toBeUndefined();
    expect(part(next).params.tickEvery).toBeUndefined();
    expect(part(next).params.axis).toBe('bar');
    expect(unsavableDrawing(findIllustration(next, ID)!)).toBeNull();
    // a look as lines only: the bars are not filled with their colors
    const flat = svgOf(ws);
    expect(flat).toContain('#8fa7cf');
  });
});
