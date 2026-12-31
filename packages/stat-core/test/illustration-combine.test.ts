// Combining two closed shapes: joined, one cut out of the other, or only their overlap.
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  attachPart,
  canCombine,
  combineOutlines,
  combineShapes,
  createEmptyWorkspace,
  defaultPart,
  loopsArea,
  parseWorkspace,
  partAt,
  partPageBox,
  shapeOutline,
  type NewDrawnPart,
  type ShapePart,
  type SigCurveWorkspace,
} from '../src/index.js';

type P = [number, number];
const box = (x0: number, y0: number, x1: number, y1: number): P[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const circle = (cx: number, cy: number, r: number, n = 120): P[] => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
/** Corners only: points where the outline turns. */
const corners = (loop: P[]): number =>
  loop.filter((p, i) => {
    const [a, b] = [loop[(i + loop.length - 1) % loop.length], loop[(i + 1) % loop.length]];
    return Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-3;
  }).length;

describe('two outlines combined', () => {
  const a = box(0, 0, 10, 10);
  const b = box(6, 4, 16, 14);

  it('joins, cuts and overlaps two rectangles that cross', () => {
    const joined = combineOutlines(a, b, 'join');
    expect(joined).toHaveLength(1);
    expect(joined[0]).toHaveLength(8);
    expect(loopsArea(joined)).toBeCloseTo(100 + 100 - 24, 6);
    const cut = combineOutlines(a, b, 'cut');
    expect(cut).toHaveLength(1);
    expect(cut[0]).toHaveLength(6);
    expect(loopsArea(cut)).toBeCloseTo(100 - 24, 6);
    const overlap = combineOutlines(a, b, 'overlap');
    expect(overlap).toHaveLength(1);
    expect(loopsArea(overlap)).toBeCloseTo(24, 6);
    expect(new Set(overlap[0].map((p) => p.join(',')))).toEqual(new Set(['6,4', '10,4', '10,10', '6,10']));
    // the other way round, the cut is what is left of the second
    expect(loopsArea(combineOutlines(b, a, 'cut'))).toBeCloseTo(100 - 24, 6);
  });

  it('gives a hole, both, one or nothing for outlines that do not cross', () => {
    const inner = box(3, 3, 7, 7);
    const away = box(20, 0, 30, 10);
    expect(combineOutlines(a, inner, 'join')).toEqual([a]);
    expect(combineOutlines(inner, a, 'join')).toEqual([a]);
    expect(combineOutlines(a, inner, 'overlap')).toEqual([inner]);
    const ring = combineOutlines(a, inner, 'cut');
    expect(ring).toHaveLength(2);
    expect(loopsArea(ring)).toBeCloseTo(100 - 16, 6);
    expect(combineOutlines(inner, a, 'cut')).toEqual([]);
    expect(combineOutlines(a, away, 'join')).toHaveLength(2);
    expect(combineOutlines(a, away, 'overlap')).toEqual([]);
    expect(combineOutlines(a, away, 'cut')).toEqual([a]);
  });

  it('works on round outlines: two circles as a lens, a crescent and a figure of both', () => {
    const [c1, c2] = [circle(0, 0, 5), circle(5, 0.3, 5)];
    const one = Math.PI * 25;
    const lens = loopsArea(combineOutlines(c1, c2, 'overlap'));
    // the lens of two circles of radius 5 whose middles are about 5 apart is 39 % of one of them
    expect(lens / one).toBeGreaterThan(0.36);
    expect(lens / one).toBeLessThan(0.42);
    expect(loopsArea(combineOutlines(c1, c2, 'join'))).toBeCloseTo(loopsArea([c1]) + loopsArea([c2]) - lens, 6);
    expect(loopsArea(combineOutlines(c1, c2, 'cut'))).toBeCloseTo(loopsArea([c1]) - lens, 6);
    // a ring: a circle with a smaller one cut out of its middle
    expect(combineOutlines(circle(0, 0, 5), circle(0, 0, 2), 'cut')).toHaveLength(2);
  });

  it('joins rectangles that only touch along a side into one outline, and cuts a notch that begins at a side', () => {
    const beside = box(10, 2, 18, 8);
    const joined = combineOutlines(a, beside, 'join');
    expect(joined).toHaveLength(1);
    expect(loopsArea(joined)).toBeCloseTo(100 + 48, 2);
    expect(corners(joined[0])).toBe(8);
    // same height: one rectangle
    const flush = combineOutlines(a, box(10, 0, 18, 10), 'join');
    expect(flush).toHaveLength(1);
    expect(loopsArea(flush)).toBeCloseTo(180, 2);
    // a notch from the right side
    const notch = combineOutlines(a, box(7, 3, 10, 7), 'cut');
    expect(notch).toHaveLength(1);
    expect(loopsArea(notch)).toBeCloseTo(100 - 12, 2);
    expect(corners(notch[0])).toBe(8);
    // a corner of one on a corner of the other
    expect(loopsArea(combineOutlines(a, box(10, 10, 15, 15), 'join'))).toBeCloseTo(125, 2);
    // the same shape twice
    expect(loopsArea(combineOutlines(a, box(0, 0, 10, 10), 'join'))).toBeCloseTo(100, 2);
    expect(loopsArea(combineOutlines(a, box(0, 0, 10, 10), 'overlap'))).toBeCloseTo(100, 2);
  });
});

describe('two shapes of a drawing combined', () => {
  const project = (...parts: NewDrawnPart[]): SigCurveWorkspace => {
    let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'ill', name: 'Scheme', widthMm: 100, heightMm: 60 });
    for (const part of parts) ws = addDrawnPart(ws, 'ill', part).workspace;
    return ws;
  };
  const rect = (x: number, y: number, w: number, h: number, more: Partial<NewDrawnPart> = {}): NewDrawnPart => ({ ...defaultPart('rect', [x, y]), params: { shape: 'rect', widthMm: w, heightMm: h }, ...more }) as NewDrawnPart;
  const oval = (x: number, y: number, w: number, h: number): NewDrawnPart => ({ ...defaultPart('ellipse', [x, y]), params: { shape: 'ellipse', widthMm: w, heightMm: h } }) as NewDrawnPart;
  const parts = (ws: SigCurveWorkspace) => ws.illustrations![0]!.parts;

  it('takes the outline of a shape as it lies on the page, turned too, and of nothing that is open', () => {
    const ws = project(rect(20, 20, 10, 6, { place: { xMm: 20, yMm: 20, turnDeg: 90 } }), oval(50, 30, 12, 8), defaultPart('line', [10, 50], [30, 50]), defaultPart('label', [5, 5]));
    const turned = shapeOutline(parts(ws)[0])!;
    expect(turned).toHaveLength(4);
    expect([Math.min(...turned.map((p) => p[0])), Math.max(...turned.map((p) => p[0])), Math.min(...turned.map((p) => p[1])), Math.max(...turned.map((p) => p[1]))].map((v) => Math.round(v * 1000) / 1000)).toEqual([17, 23, 15, 25]);
    expect(loopsArea([shapeOutline(parts(ws)[1])!])).toBeCloseTo(Math.PI * 6 * 4, 1);
    expect(parts(ws).map(canCombine)).toEqual([true, true, false, false]);
  });

  it('puts one free outline in the place of the first shape, with its look, and takes both shapes out', () => {
    let ws = project(defaultPart('label', [5, 5]), rect(30, 30, 20, 20, { style: { fill: '#aabbcc', strokeWidthPt: 1 } }), defaultPart('ion', [80, 50]), oval(40, 30, 14, 10));
    // a label that rides on the oval stays where it is
    ws = attachPart(ws, 'ill', 'part-1', { hostId: 'part-4', anchor: { kind: 'box', x: 0.5, y: 0.5 } } as never);
    const { workspace, partId } = combineShapes(ws, 'ill', 'part-2', 'part-4', 'cut');
    const now = parts(workspace);
    expect(now.map((p) => p.id)).toEqual(['part-1', partId, 'part-3']);
    const made = now[1] as ShapePart;
    expect(made).toMatchObject({ type: 'shape', name: 'Cut shape', style: { fill: '#aabbcc', strokeWidthPt: 1 }, params: { shape: 'path', evenOdd: true } });
    expect(now[0].attach).toBeUndefined();
    // the rectangle with a bite out of its right side: its box is the rectangle's
    const b = partPageBox(made);
    expect([b.x0, b.y0, b.x1, b.y1].map((v) => Math.round(v * 100) / 100)).toEqual([20, 20, 40, 40]);
    expect(partAt(workspace, workspace.illustrations![0]!, [25, 30])).toBe(partId);
    expect(partAt(workspace, workspace.illustrations![0]!, [37, 30])).toBeNull();
    expect(parseWorkspace(JSON.parse(JSON.stringify(workspace))).illustrations![0]!.parts[1]).toEqual(made);
    // joined and overlapped, by their names and sizes
    const joined = combineShapes(ws, 'ill', 'part-2', 'part-4', 'join');
    const jb = partPageBox(parts(joined.workspace).find((p) => p.id === joined.partId)!);
    expect([Math.round(jb.x0), Math.round(jb.x1)]).toEqual([20, 47]);
    expect(parts(joined.workspace).find((p) => p.id === joined.partId)!.name).toBe('Joined shape');
    const overlap = combineShapes(ws, 'ill', 'part-4', 'part-2', 'overlap');
    const ob = partPageBox(parts(overlap.workspace).find((p) => p.id === overlap.partId)!);
    expect([Math.round(ob.x0), Math.round(ob.x1)]).toEqual([33, 40]);
    // the result of one can be combined again
    const again = combineShapes(addDrawnPart(joined.workspace, 'ill', oval(22, 30, 8, 8)).workspace, 'ill', joined.partId, 'part-6', 'cut');
    expect(parts(again.workspace).find((p) => p.id === again.partId)!.name).toBe('Cut shape');
  });

  it('says in plain words what cannot be combined', () => {
    const ws = project(rect(30, 30, 20, 20), rect(80, 30, 10, 10), defaultPart('line', [10, 50], [30, 50]), rect(30, 30, 30, 30));
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-3', 'join')).toThrow('Only closed shapes can be combined');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-2', 'overlap')).toThrow('The two shapes do not overlap');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-4', 'cut')).toThrow('Nothing is left of the first shape');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-1', 'join')).toThrow('Two shapes are needed');
  });
});
