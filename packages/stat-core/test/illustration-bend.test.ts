/**
 * A line through points bent to an arc of a circle (a membrane that curves), and several parts scaled as one.
 */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, arcThrough, changeDrawnPart, attachPart, bendOf, bendOfSag, createEmptyWorkspace, defaultPart, findIllustration, MOST_BEND_DEG, partPageBox, sagOfBend, scaleParts, unsavableDrawing, type IllustrationPart, type SigCurveWorkspace } from '../src/index.js';

describe('bending a line to an arc', () => {
  it('lays points on a circle between the two ends, which stay; no bend is a straight line of three points', () => {
    expect(arcThrough([0, 0], [40, 0], 0)).toEqual([[0, 0], [20, 0], [40, 0]]);
    const half = arcThrough([0, 0], [40, 0], 180);
    expect(half[0]).toEqual([0, 0]);
    expect(half[half.length - 1]).toEqual([40, 0]);
    // a half circle over a line drawn from left to right: its top is 20 above the middle
    const top = half[(half.length - 1) / 2]!;
    expect(top[0]).toBeCloseTo(20, 2);
    expect(top[1]).toBeCloseTo(-20, 2);
    // every point is on the circle about the middle of the straight way
    for (const p of half) expect(Math.hypot(p[0] - 20, p[1])).toBeCloseTo(20, 2);
    // below zero it bends the other way
    expect(arcThrough([0, 0], [40, 0], -180)[(half.length - 1) / 2]![1]).toBeCloseTo(20, 2);
    // more points the further it bends
    expect([arcThrough([0, 0], [40, 0], 60).length, arcThrough([0, 0], [40, 0], 200).length, arcThrough([0, 0], [40, 0], 300).length]).toEqual([5, 7, 9]);
    // never further than the widest bend
    expect(bendOf(arcThrough([0, 0], [40, 0], 900))).toBeCloseTo(MOST_BEND_DEG, 0);
  });

  it('reads the bend back from the points, for any direction of the line, and says when a line is of another shape', () => {
    for (const bend of [30, 90, 180, 270, -45, -200]) {
      expect(bendOf(arcThrough([0, 0], [40, 0], bend)), String(bend)).toBeCloseTo(bend, 0);
      expect(bendOf(arcThrough([10, 5], [-8, 31], bend)), String(bend)).toBeCloseTo(bend, 0);
    }
    expect(bendOf([[0, 0], [20, 0], [40, 0]])).toBe(0);
    expect(bendOf([[0, 0], [40, 0]])).toBe(0);
    expect(bendOf([[0, 0], [10, -8], [20, 4], [30, -4], [40, 0]])).toBeNull();
    expect(bendOf([[0, 0]])).toBeNull();
    expect(bendOfSag(sagOfBend(120, 30), 30)).toBeCloseTo(120, 6);
  });
});

const ID = 'ill';
const project = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 200, heightMm: 150 });
const part = (ws: SigCurveWorkspace, id: string): IllustrationPart => findIllustration(ws, ID)!.parts.find((p) => p.id === id)!;

describe('several parts scaled as one', () => {
  it('scales places and sizes about a point, takes along what rides on a part, and leaves the others', () => {
    let ws = addDrawnPart(project(), ID, defaultPart('rect', [40, 40])).workspace;
    ws = addDrawnPart(ws, ID, defaultPart('membrane', [100, 60])).workspace;
    ws = addDrawnPart(ws, ID, defaultPart('ellipse', [150, 100])).workspace;
    ws = addDrawnPart(ws, ID, defaultPart('ion', [46, 40])).workspace;
    ws = attachPart(ws, ID, 'part-4', { hostId: 'part-1', anchor: { kind: 'box', x: 1, y: 0.5 } });
    const before = ['part-1', 'part-2', 'part-3', 'part-4'].map((id) => part(ws, id));
    const done = scaleParts(ws, ID, ['part-1', 'part-2'], 2, [20, 20]);
    const after = ['part-1', 'part-2', 'part-3', 'part-4'].map((id) => part(done, id));
    expect([after[0]!.place.xMm, after[0]!.place.yMm]).toEqual([60, 60]);
    expect([after[1]!.place.xMm, after[1]!.place.yMm]).toEqual([180, 100]);
    const size = (p: IllustrationPart): number => partPageBox(p).x1 - partPageBox(p).x0;
    expect(size(after[0]!)).toBeCloseTo(2 * size(before[0]!), 2);
    // a membrane gets thicker with the rest, as when the whole drawing is scaled
    expect((after[1] as Extract<IllustrationPart, { type: 'membrane' }>).params.thicknessMm).toBeCloseTo(2 * (before[1] as Extract<IllustrationPart, { type: 'membrane' }>).params.thicknessMm, 3);
    // the oval was not asked for and stays
    expect(after[2]).toEqual(before[2]);
    // the ion rides on the rectangle: it went along, at twice the distance, and is twice the size
    expect(after[3]!.attach?.to).toBe('part-1');
    expect(after[3]!.place.xMm - after[0]!.place.xMm).toBeCloseTo(2 * (before[3]!.place.xMm - before[0]!.place.xMm), 2);
    expect((after[3] as Extract<IllustrationPart, { type: 'ion' }>).params.radiusMm).toBeCloseTo(2 * (before[3] as Extract<IllustrationPart, { type: 'ion' }>).params.radiusMm, 3);
    expect(unsavableDrawing(findIllustration(done, ID)!)).toBeNull();
    // the same project for a factor of one, and for parts that are not there
    expect(scaleParts(ws, ID, ['part-1'], 1, [0, 0])).toBe(ws);
    expect(scaleParts(ws, ID, ['nope'], 2, [0, 0])).toBe(ws);
  });

  it('keeps a part attached to something that is not scaled, and refuses a size that could not be kept', () => {
    let ws = addDrawnPart(project(), ID, defaultPart('rect', [40, 40])).workspace;
    ws = addDrawnPart(ws, ID, defaultPart('marker', [46, 40])).workspace;
    ws = attachPart(ws, ID, 'part-2', { hostId: 'part-1', anchor: { kind: 'box', x: 1, y: 0.5 } });
    const done = scaleParts(ws, ID, ['part-2'], 3, [46, 40]);
    expect(part(done, 'part-2').attach?.to).toBe('part-1');
    expect(part(done, 'part-1')).toEqual(part(ws, 'part-1'));
    // sizes are kept to a thousandth of a millimeter: a marker of 0.04 mm at a hundredth would have none
    const tiny = changeDrawnPart(ws, ID, 'part-2', { params: { sizeMm: 0.04 } });
    expect(() => scaleParts(tiny, ID, ['part-2'], 0.011, [46, 40])).toThrow('Marker would be too small to keep at this size.');
    expect(() => scaleParts(ws, ID, ['part-1'], 0, [0, 0])).toThrow('The scale has to be between 0.01 and 100');
  });
});
