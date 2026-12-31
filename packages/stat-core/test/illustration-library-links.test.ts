/**
 * What a library item carries of the ties between its parts and to the data of its project: both ends of a
 * connector, renamed to the parts that come along and never to a part that happens to have the same id where the
 * item is placed; and a timeline as a copy that follows no recording.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  attachPart,
  changeDrawnPart,
  changeTimelineRow,
  createEmptyWorkspace,
  createTraceSet,
  defaultPart,
  describeDrawnParts,
  designedProtocol,
  findIllustration,
  followRecordings,
  IllustrationSchema,
  libraryItemFromParts,
  parseWorkspace,
  partToPage,
  placeLibraryItem,
  timelineOfRecording,
  timelineRowFollowing,
  type ArrowPart,
  type LibraryItem,
  type SigCurveWorkspace,
  type TimelinePart,
  type TraceSet,
} from '../src/index.js';

const NOW = '2026-12-31T08:00:00.000Z';
const empty = (id: string, w = 100, h = 60): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: `ws-${id}`, name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id, name: 'Scheme', widthMm: w, heightMm: h });
const boxAt = (ws: SigCurveWorkspace, id: string, x: number, y: number): SigCurveWorkspace => {
  const rect = defaultPart('rect', [x, y]);
  return addDrawnPart(ws, id, { ...rect, params: { ...rect.params, widthMm: 12, heightMm: 10 } } as typeof rect).workspace;
};
const parts = (ws: SigCurveWorkspace, id: string) => findIllustration(ws, id)!.parts;
const arrowOf = (ws: SigCurveWorkspace, id: string, partId: string): ArrowPart => parts(ws, id).find((p) => p.id === partId) as ArrowPart;
const ends = (a: ArrowPart): [number, number][] => [a.params.points[0]!, a.params.points[a.params.points.length - 1]!].map((p) => partToPage(a.place, p).map((v) => Math.round(v * 1000) / 1000) as [number, number]);
const save = (ws: SigCurveWorkspace, id: string, partIds?: string[]) => libraryItemFromParts(ws, id, partIds, { name: 'Two boxes and their link', now: NOW }).item;

/** Two boxes side by side and a connector held at both ends: part-1 to part-2, the connector part-3. */
function linked(): SigCurveWorkspace {
  let ws = boxAt(boxAt(empty('src'), 'src', 15, 30), 'src', 65, 30);
  ws = addDrawnPart(ws, 'src', defaultPart('connector', [21, 30], [59, 30])).workspace;
  ws = attachPart(ws, 'src', 'part-3', { hostId: 'part-1', anchor: { kind: 'box', x: 1, y: 0.5 } }, { onto: true });
  return attachPart(ws, 'src', 'part-3', { hostId: 'part-2', anchor: { kind: 'box', x: 0, y: 0.5 } }, { onto: true, end: true });
}
/** Another drawing that has two parts of its own already, with the ids part-1 and part-2. */
const destination = (): SigCurveWorkspace => boxAt(boxAt(empty('dst', 120, 80), 'dst', 10, 10), 'dst', 100, 10);

describe('a connector in a library item', () => {
  it('is held at both ends by the parts that came with it, under their new ids', () => {
    const src = linked();
    expect(arrowOf(src, 'src', 'part-3')).toMatchObject({ attach: { to: 'part-1' }, attachEnd: { to: 'part-2' } });
    const item = save(src, 'src');
    expect(item.parts[2]).toMatchObject({ attach: { to: 'part-1' }, attachEnd: { to: 'part-2' } });

    const placed = placeLibraryItem(destination(), 'dst', item, [], [60, 50]);
    expect(placed.partIds).toEqual(['part-3', 'part-4', 'part-5']);
    const arrow = arrowOf(placed.workspace, 'dst', 'part-5');
    // not part-2, which here is a part of the drawing that was there before
    expect(arrow.attach!.to).toBe('part-3');
    expect(arrow.attachEnd!.to).toBe('part-4');
    const before = ends(arrow);

    // a part that was in the drawing before moves: the connector stays between its own two boxes
    const other = changeDrawnPart(placed.workspace, 'dst', 'part-2', { place: { xMm: 60, yMm: 20 } });
    expect(ends(arrowOf(other, 'dst', 'part-5'))).toEqual(before);
    // one of its own boxes moves: that end goes with it, the other stays
    const [box] = [parts(placed.workspace, 'dst').find((p) => p.id === 'part-4')!];
    const own = changeDrawnPart(placed.workspace, 'dst', 'part-4', { place: { xMm: box.place.xMm, yMm: box.place.yMm + 15 } });
    const after = ends(arrowOf(own, 'dst', 'part-5'));
    expect(after[0]).toEqual(before[0]);
    expect(after[1]).toEqual([before[1]![0], before[1]![1] + 15]);

    // placed again in the drawing, now fuller: the second connector is held by the second pair
    const twice = placeLibraryItem(placed.workspace, 'dst', item, [], [60, 70]);
    expect(twice.partIds).toEqual(['part-6', 'part-7', 'part-8']);
    expect(arrowOf(twice.workspace, 'dst', 'part-8')).toMatchObject({ attach: { to: 'part-6' }, attachEnd: { to: 'part-7' } });
    expect(arrowOf(twice.workspace, 'dst', 'part-5')).toMatchObject({ attach: { to: 'part-3' }, attachEnd: { to: 'part-4' } });
    // saved and opened again, it is the same drawing
    const again = parseWorkspace(JSON.parse(JSON.stringify(twice.workspace)));
    expect(findIllustration(again, 'dst')).toEqual(findIllustration(twice.workspace, 'dst'));
  });

  it('lets go of an end whose part stays behind: the first, the second, or both', () => {
    const src = linked();
    const withFirst = save(src, 'src', ['part-1', 'part-3']);
    expect(withFirst.parts[1]!.attach).toMatchObject({ to: 'part-1' });
    expect((withFirst.parts[1] as ArrowPart).attachEnd).toBeUndefined();
    const withSecond = save(src, 'src', ['part-2', 'part-3']);
    expect(withSecond.parts[1]!.attach).toBeUndefined();
    expect((withSecond.parts[1] as ArrowPart).attachEnd).toMatchObject({ to: 'part-2' });
    const alone = save(src, 'src', ['part-3']);
    expect(alone.parts[0]!.attach).toBeUndefined();
    expect((alone.parts[0] as ArrowPart).attachEnd).toBeUndefined();

    // placed where part-1 and part-2 are other parts: each end that is held is held by the part that came along
    const first = placeLibraryItem(destination(), 'dst', withFirst, []);
    expect(arrowOf(first.workspace, 'dst', 'part-4').attach!.to).toBe('part-3');
    expect(arrowOf(first.workspace, 'dst', 'part-4').attachEnd).toBeUndefined();
    const second = placeLibraryItem(destination(), 'dst', withSecond, []);
    expect(arrowOf(second.workspace, 'dst', 'part-4').attach).toBeUndefined();
    expect(arrowOf(second.workspace, 'dst', 'part-4').attachEnd!.to).toBe('part-3');
    const none = placeLibraryItem(destination(), 'dst', alone, []);
    const free = arrowOf(none.workspace, 'dst', 'part-3');
    expect([free.attach, free.attachEnd]).toEqual([undefined, undefined]);
    // nothing of the drawing moves it
    const moved = changeDrawnPart(none.workspace, 'dst', 'part-2', { place: { xMm: 50, yMm: 40 } });
    expect(ends(arrowOf(moved, 'dst', 'part-3'))).toEqual(ends(free));
  });

  it('is not tied to a part of the drawing by an item file that still names a part it does not hold', () => {
    // as an earlier version wrote the item of a connector alone: its second end still named part-2
    const whole = save(linked(), 'src');
    const arrow = whole.parts[2] as ArrowPart;
    const old: LibraryItem = { ...whole, parts: [arrow] };
    expect(old.parts[0]).toMatchObject({ attach: { to: 'part-1' }, attachEnd: { to: 'part-2' } });
    const placed = placeLibraryItem(destination(), 'dst', old, []);
    const free = arrowOf(placed.workspace, 'dst', 'part-3');
    expect([free.attach, free.attachEnd]).toEqual([undefined, undefined]);
    const moved = changeDrawnPart(placed.workspace, 'dst', 'part-2', { place: { xMm: 50, yMm: 40 } });
    expect(ends(arrowOf(moved, 'dst', 'part-3'))).toEqual(ends(free));
  });
});

describe('a timeline in a library item', () => {
  /** A made-up recording of 400 ms with a family of steps; the same id in two projects is two recordings. */
  function recording(name: string, level: number): TraceSet {
    const set = createTraceSet({ id: 'rec', name, samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 5 }, () => new Float32Array(401)) }] });
    return { ...set, protocol: designedProtocol(set, { holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level, levelDelta: 20, duration: 200 }] }, { name: 'Vcmd', unit: 'mV' }) };
  }
  const withTimeline = (id: string, set: TraceSet): SigCurveWorkspace => {
    const part = defaultPart('timeline', [50, 30]);
    return addDrawnPart({ ...empty(id), traceSets: [set] }, id, { ...part, params: timelineOfRecording(set)! } as typeof part).workspace;
  };
  const row = (ws: SigCurveWorkspace, id: string, partId = 'part-1') => (parts(ws, id).find((p) => p.id === partId) as TimelinePart).params.rows[0]!;
  const A_STEPS = [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }];

  it('is a copy: it keeps its steps, says which recording they were copied from, and follows none', () => {
    const cellA = recording('Cell A', -60);
    const src = withTimeline('src', cellA);
    expect(row(src, 'src').recording).toEqual({ id: 'rec', name: 'Cell A' });
    const item = libraryItemFromParts(src, 'src', undefined, { name: 'Protocol of Cell A', now: NOW }).item;
    const kept = (item.parts[0] as TimelinePart).params.rows[0]!;
    expect(kept).toEqual({ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', copiedFrom: 'Cell A', items: A_STEPS });

    // another project has another recording under the same id
    const cellB = recording('Cell B', -30);
    const dst = { ...empty('dst'), traceSets: [cellB] };
    const placed = placeLibraryItem(dst, 'dst', item, []).workspace;
    expect(row(placed, 'dst')).toEqual(kept);
    // the recordings of that project are looked at again: the copy does not change
    expect(followRecordings(placed)).toBe(placed);
    const edited = followRecordings({ ...placed, traceSets: [recording('Cell B', -10)] });
    expect(row(edited, 'dst').items).toEqual(A_STEPS);
    expect(describeDrawnParts(findIllustration(placed, 'dst')!)).toBe('Drawn in Panelwise: 1 timeline. Protocol copied from the recording Cell A, which it does not follow.');
    // it is kept by a saved project
    const d = findIllustration(placed, 'dst')!;
    expect(IllustrationSchema.parse(d)).toEqual(d);

    // in its own project the timeline still follows its recording
    const changed = followRecordings({ ...src, traceSets: [recording('Cell A', -50)] });
    expect(row(changed, 'src').items[0]!.value).toBe(-50);
    expect(row(changed, 'src').recording).toEqual({ id: 'rec', name: 'Cell A' });
  });

  it('does not follow a recording either when the item file still names one', () => {
    // as an earlier version wrote the item: the row still named the recording it followed
    const src = withTimeline('src', recording('Cell A', -60));
    const item = libraryItemFromParts(src, 'src', undefined, { name: 'Protocol of Cell A', now: NOW }).item;
    const old: LibraryItem = { ...item, parts: [parts(src, 'src')[0]!] };
    expect((old.parts[0] as TimelinePart).params.rows[0]!.recording).toEqual({ id: 'rec', name: 'Cell A' });
    const dst = { ...empty('dst'), traceSets: [recording('Cell B', -30)] };
    const placed = placeLibraryItem(dst, 'dst', old, []).workspace;
    expect(row(placed, 'dst').recording).toBeUndefined();
    expect(row(placed, 'dst')).toMatchObject({ copiedFrom: 'Cell A', items: A_STEPS });
    expect(followRecordings(placed)).toBe(placed);
  });

  it('follows a recording of the project it is placed in once the user chooses one, and is no copy once its steps are typed', () => {
    const item = libraryItemFromParts(withTimeline('src', recording('Cell A', -60)), 'src', undefined, { name: 'Protocol of Cell A', now: NOW }).item;
    const cellB = recording('Cell B', -30);
    const placed = placeLibraryItem({ ...empty('dst'), traceSets: [cellB] }, 'dst', item, []).workspace;
    const params = (parts(placed, 'dst')[0] as TimelinePart).params;
    const linked = timelineRowFollowing(params, 'r1', cellB).rows[0]!;
    expect(linked.recording).toEqual({ id: 'rec', name: 'Cell B' });
    expect(linked.copiedFrom).toBeUndefined();
    expect(linked.items[0]!.value).toBe(-30);
    // a name does not make it another protocol; steps, a level or a unit typed by hand do
    expect(changeTimelineRow(params, 'r1', { name: 'Command' }).rows[0]!.copiedFrom).toBe('Cell A');
    expect(changeTimelineRow(params, 'r1', { items: [{ id: 'i1', from: 0, to: 100, value: 5 }] }).rows[0]!.copiedFrom).toBeUndefined();
    expect(changeTimelineRow(params, 'r1', { base: -70 }).rows[0]!.copiedFrom).toBeUndefined();
    expect(changeTimelineRow(params, 'r1', { unit: 'pA' }).rows[0]!.copiedFrom).toBeUndefined();
  });
});
