/** Spreading parts of a drawing evenly: equal gaps between them, the two at the ends stay. */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, createEmptyWorkspace, defaultPart, distributeParts, findIllustration, type SigCurveWorkspace } from '../src/index.js';

/** Rectangles with their middles at the given places, each of the given width and height. */
function page(places: [number, number][], sizes: [number, number][]): SigCurveWorkspace {
  let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'ill', name: 'Scheme', widthMm: 80, heightMm: 60 });
  places.forEach((at, i) => {
    ws = addDrawnPart(ws, 'ill', { ...defaultPart('rect', at), params: { shape: 'rect', widthMm: sizes[i]![0], heightMm: sizes[i]![1] } }).workspace;
  });
  return ws;
}
const places = (ws: SigCurveWorkspace): [number, number][] => findIllustration(ws, 'ill')!.parts.map((p) => [p.place.xMm, p.place.yMm]);
const IDS = ['part-1', 'part-2', 'part-3'];

describe('spreading parts evenly', () => {
  it('makes the gaps across equal and leaves the two at the ends where they are', () => {
    // boxes 8 to 12, 12 to 16 and 38 to 42: the one in the middle goes to 23 to 27, with 11 mm on each side
    const ws = distributeParts(page([[10, 20], [14, 30], [40, 10]], [[4, 4], [4, 4], [4, 4]]), 'ill', IDS, 'across');
    expect(places(ws)).toEqual([[10, 20], [25, 30], [40, 10]]);
  });

  it('counts the sizes of the parts, so that the gaps are equal and not the middles', () => {
    // a wide part at the left end: boxes 0 to 20, then two of 4 mm, the last one ending at 60
    const ws = distributeParts(page([[10, 20], [22, 20], [58, 20]], [[20, 4], [4, 4], [4, 4]]), 'ill', IDS, 'across');
    // 60 mm in all, 28 mm taken, so two gaps of 16 mm: the middle one is at 36 to 40
    expect(places(ws)[1]).toEqual([38, 20]);
  });

  it('does the same down the page, in the order the parts had, whichever way they were chosen', () => {
    const ws = distributeParts(page([[10, 50], [10, 12], [10, 10]], [[4, 4], [4, 4], [4, 4]]), 'ill', ['part-3', 'part-1', 'part-2'], 'down');
    expect(places(ws)).toEqual([[10, 50], [10, 30], [10, 10]]);
  });

  it('needs three parts, and changes nothing where the gaps are equal already', () => {
    const two = page([[10, 20], [40, 20]], [[4, 4], [4, 4]]);
    expect(distributeParts(two, 'ill', ['part-1', 'part-2'], 'across')).toBe(two);
    const even = page([[10, 20], [25, 20], [40, 20]], [[4, 4], [4, 4], [4, 4]]);
    expect(distributeParts(even, 'ill', IDS, 'across')).toBe(even);
  });
});
