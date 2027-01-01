// Combining two closed shapes: joined, one cut out of the other, or only their overlap.
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  attachPart,
  canCombine,
  COMBINE_NAMES,
  combineOutlines,
  combineParts,
  combineShapes,
  divideShapes,
  outlineShapes,
  shapeRegion,
  createEmptyWorkspace,
  defaultPart,
  drawPart,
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

  it('keeps the line its first shape is drawn with, also when that is only the usual one', () => {
    const paint = (w: SigCurveWorkspace, id: string): { stroke: string | undefined; width: number } => {
      const made = parts(w).find((p) => p.id === id)!;
      const node = drawPart(made, made.place, { look: 'flat', ink: '#111114', paper: '#ffffff' }).art.at(-1)!;
      const stroke = node.kind === 'vector' ? node.drawing.items[0]!.stroke : null;
      const color = stroke?.paint.type === 'solid' ? stroke.paint.color : undefined;
      return node.kind === 'path' ? { stroke: node.stroke, width: node.strokeWidth ?? 0 } : { stroke: color, width: stroke?.width ?? 0 };
    };
    // nothing set: a rectangle has a thin dark line, and so has what is made of it
    const plain = project(rect(20, 20, 20, 20), oval(30, 20, 20, 20));
    const usual = paint(plain, 'part-1');
    expect(usual.stroke).toBe('#111114');
    for (const how of ['join', 'cut', 'overlap', 'exclude'] as const) {
      const made = combineShapes(plain, 'ill', 'part-1', 'part-2', how);
      expect(paint(made.workspace, made.partId)).toEqual(usual);
      // and again, when that is combined once more
      const more = addDrawnPart(made.workspace, 'ill', rect(24, 24, 20, 20));
      const again = combineShapes(more.workspace, 'ill', made.partId, more.partId, 'join');
      expect(paint(again.workspace, again.partId)).toEqual(usual);
    }
    // a line that was taken away stays away, and a line of its own stays as it is
    const bare = combineShapes(project(rect(20, 20, 20, 20, { style: { stroke: 'none' } }), oval(30, 20, 20, 20)), 'ill', 'part-1', 'part-2', 'join');
    expect(paint(bare.workspace, bare.partId).stroke).toBeUndefined();
    const own = combineShapes(project(rect(20, 20, 20, 20, { style: { stroke: '#224466', strokeWidthPt: 2 } }), oval(30, 20, 20, 20)), 'ill', 'part-1', 'part-2', 'join');
    expect(paint(own.workspace, own.partId).stroke).toBe('#224466');
  });

  it('combines more than two shapes, and shapes that have holes or are in pieces', () => {
    const ws = project(rect(20, 20, 20, 20, { style: { fill: '#aabbcc' } }), rect(30, 20, 20, 20), rect(40, 20, 20, 20), defaultPart('label', [5, 5]));
    const ill = (w: SigCurveWorkspace) => w.illustrations![0]!;
    const areaOf = (w: SigCurveWorkspace, id: string): number => loopsArea(shapeRegion(parts(w).find((p) => p.id === id)!)!);
    // three squares of 20 in a row, each 10 on from the last: 40 by 20 joined
    const joined = combineParts(ws, 'ill', ['part-1', 'part-2', 'part-3'], 'join');
    expect(parts(joined.workspace).map((p) => p.id)).toEqual([joined.partId, 'part-4']);
    expect(parts(joined.workspace)[0]).toMatchObject({ name: 'Joined shape', style: { fill: '#aabbcc' } });
    expect(areaOf(joined.workspace, joined.partId)).toBeCloseTo(800, 1);
    // the first without the two others: its left half
    const cut = combineParts(ws, 'ill', ['part-1', 'part-2', 'part-3'], 'cut');
    expect(areaOf(cut.workspace, cut.partId)).toBeCloseTo(200, 1);
    // what all three cover: nothing (the first and the third only touch), and of the first two a strip of 10 by 20
    expect(() => combineParts(ws, 'ill', ['part-1', 'part-2', 'part-3'], 'overlap')).toThrow('The shapes do not all overlap');
    expect(areaOf(combineParts(ws, 'ill', ['part-1', 'part-2'], 'overlap').workspace, 'part-5')).toBeCloseTo(200, 1);
    // a frame (a square with a hole) joined with a bar across it: the hole is cut in two, and a point in the bar is filled
    const frame = combineParts(project(rect(30, 30, 30, 30), rect(30, 30, 20, 20)), 'ill', ['part-1', 'part-2'], 'cut');
    expect(shapeRegion(parts(frame.workspace)[0])).toHaveLength(2);
    expect(areaOf(frame.workspace, frame.partId)).toBeCloseTo(900 - 400, 1);
    const barred = combineParts(addDrawnPart(frame.workspace, 'ill', rect(30, 30, 40, 4)).workspace, 'ill', [frame.partId, 'part-4'], 'join');
    expect(areaOf(barred.workspace, barred.partId)).toBeCloseTo(500 + 20 * 4 + 2 * 5 * 4, 1);
    expect(shapeRegion(parts(barred.workspace)[0])).toHaveLength(3);
    expect(partAt(barred.workspace, ill(barred.workspace), [30, 30])).toBe(barred.partId);
    expect(partAt(barred.workspace, ill(barred.workspace), [30, 36])).toBeNull();
    // and a disc cut out of the frame takes a bite of its ring and leaves the hole
    const bitten = combineParts(addDrawnPart(frame.workspace, 'ill', oval(45, 30, 10, 10)).workspace, 'ill', [frame.partId, 'part-4'], 'cut');
    expect(areaOf(bitten.workspace, bitten.partId)).toBeLessThan(500);
    expect(areaOf(bitten.workspace, bitten.partId)).toBeGreaterThan(500 - Math.PI * 25);
    expect(partAt(bitten.workspace, ill(bitten.workspace), [43, 30])).toBeNull();
  });

  it('combines shapes that share an edge, are of one height, or lie exactly on each other, and leaves no trace of it', () => {
    const area = (w: SigCurveWorkspace, id: string): number => loopsArea(shapeRegion(parts(w).find((p) => p.id === id)!)!);
    const points = (w: SigCurveWorkspace, id: string): number => shapeRegion(parts(w).find((p) => p.id === id)!)!.reduce((n, loop) => n + loop.length, 0);
    const done = (w: SigCurveWorkspace, how: 'join' | 'cut' | 'overlap' | 'exclude'): [number, number] => {
      const out = combineParts(w, 'ill', ['part-1', 'part-2'], how);
      return [shapeRegion(parts(out.workspace).find((p) => p.id === out.partId)!)!.length, Math.round(area(out.workspace, out.partId) * 1000) / 1000];
    };
    // two rectangles side by side, with one edge in common
    const beside = project(rect(20, 20, 20, 10), rect(40, 20, 20, 10));
    expect(done(beside, 'join')).toEqual([1, 400]);
    expect(done(beside, 'cut')).toEqual([1, 200]);
    expect(done(beside, 'exclude')).toEqual([2, 400]);
    expect(() => combineParts(beside, 'ill', ['part-1', 'part-2'], 'overlap')).toThrow('The two shapes do not overlap');
    // a T: one under the other, along a part of its edge
    expect(done(project(rect(30, 20, 40, 10), rect(30, 30, 10, 10)), 'join')).toEqual([1, 500]);
    // of one height, half over each other: every piece is a plain rectangle of four corners, with no line left sticking out
    const row = project(rect(20, 30, 16, 10), rect(32, 30, 16, 10), rect(44, 30, 16, 10));
    const cut = combineParts(row, 'ill', ['part-1', 'part-2'], 'cut');
    expect(shapeRegion(parts(cut.workspace)[0])).toEqual([[[24, 35], [12, 35], [12, 25], [24, 25]]]);
    const divided = divideShapes(row, 'ill', 'part-1', 'part-2');
    expect(divided.partIds.map((id) => [points(divided.workspace, id), area(divided.workspace, id)])).toEqual([[4, 120], [4, 40], [4, 120]]);
    // the pieces joined again are the two rectangles joined, and the outline around all of it is one line
    const again = combineParts(divided.workspace, 'ill', divided.partIds, 'join');
    expect(area(again.workspace, again.partId)).toBeCloseTo(280, 2);
    expect(shapeRegion(parts(again.workspace).find((p) => p.id === again.partId)!)).toHaveLength(1);
    const around = outlineShapes(divided.workspace, 'ill', [...divided.partIds, 'part-3']);
    expect(shapeRegion(parts(around.workspace).find((p) => p.id === around.partId)!)).toHaveLength(1);
    expect(area(around.workspace, around.partId)).toBeCloseTo(400, 2);
    // one in a corner of the other, with two edges in common
    const corner = project(rect(30, 20, 20, 10), rect(25, 17.5, 10, 5));
    expect([done(corner, 'join'), done(corner, 'cut'), done(corner, 'overlap')]).toEqual([[1, 200], [1, 150], [1, 50]]);
    // exactly on each other: together and in common they are the one shape, and nothing is left of one without the other
    const same = project(rect(30, 20, 20, 10), rect(30, 20, 20, 10));
    expect([done(same, 'join'), done(same, 'overlap')]).toEqual([[1, 200], [1, 200]]);
    expect(() => combineParts(same, 'ill', ['part-1', 'part-2'], 'cut')).toThrow('Nothing is left of the first shape');
    expect(() => combineParts(same, 'ill', ['part-1', 'part-2'], 'exclude')).toThrow('Nothing is left: the shapes cover the same');
    // two circles that touch in one point are joined as two rounds in one part
    const circles = project(oval(20, 20, 10, 10), oval(30, 20, 10, 10));
    const [loops, both] = done(circles, 'join');
    expect(loops).toBeLessThanOrEqual(2);
    expect(both).toBeCloseTo(2 * Math.PI * 25, 0);
  });

  it('leaves out the overlap of shapes: what an odd number of them cover', () => {
    const ws = project(rect(20, 20, 20, 20, { style: { fill: '#aabbcc' } }), rect(30, 20, 20, 20));
    const { workspace, partId } = combineParts(ws, 'ill', ['part-1', 'part-2'], 'exclude');
    const made = parts(workspace)[0] as ShapePart;
    expect(parts(workspace)).toHaveLength(1);
    expect(made).toMatchObject({ id: partId, name: 'Excluded shape', style: { fill: '#aabbcc' }, params: { shape: 'path', evenOdd: true } });
    expect(loopsArea(shapeRegion(made)!)).toBeCloseTo(400, 1);
    const ill = workspace.illustrations![0]!;
    expect(partAt(workspace, ill, [13, 20])).toBe(partId);
    expect(partAt(workspace, ill, [37, 20])).toBe(partId);
    expect(partAt(workspace, ill, [25, 20])).toBeNull();
    expect(COMBINE_NAMES.exclude.button).toBe('Exclude');
    expect([COMBINE_NAMES.join.button, COMBINE_NAMES.cut.button, COMBINE_NAMES.overlap.button]).toEqual(['Union', 'Subtract', 'Intersect']);
  });

  it('divides two shapes that overlap into their pieces, each a shape of its own', () => {
    const ws = project(defaultPart('label', [5, 5]), rect(20, 20, 20, 20, { name: 'Box', style: { fill: '#aabbcc' } }), oval(30, 20, 20, 20), defaultPart('ion', [80, 50]));
    const { workspace, partIds } = divideShapes(ws, 'ill', 'part-2', 'part-3');
    expect(partIds).toHaveLength(3);
    // in the place of the first among the parts, in their order
    expect(parts(workspace).map((p) => p.id)).toEqual(['part-1', ...partIds, 'part-4']);
    const [rest, both, other] = partIds.map((id) => parts(workspace).find((p) => p.id === id)! as ShapePart);
    expect([rest.name, both.name, other.name]).toEqual(['Box, piece', 'Overlap', 'Ellipse, piece']);
    // a rectangle and an oval are drawn with a line unless told otherwise; their pieces keep it
    expect([rest.style, both.style, other.style]).toEqual([{ fill: '#aabbcc', stroke: '#111114' }, { fill: '#aabbcc', stroke: '#111114' }, { stroke: '#111114' }]);
    const area = (p: ShapePart): number => loopsArea(shapeRegion(p)!);
    // together they are what the two covered, and no more
    expect(area(rest) + area(both)).toBeCloseTo(400, 1);
    expect(area(both) + area(other)).toBeCloseTo(Math.PI * 100, 0);
    expect(area(both)).toBeCloseTo((Math.PI * 100) / 2, 0);
    expect(() => divideShapes(project(rect(20, 20, 10, 10), rect(60, 20, 10, 10)), 'ill', 'part-1', 'part-2')).toThrow('The two shapes do not overlap');
  });

  it('draws the outline around shapes as a line of its own, on top, and leaves the shapes', () => {
    const ws = project(rect(20, 20, 20, 20, { style: { fill: '#aabbcc', stroke: '#224466', strokeWidthPt: 1 } }), rect(30, 30, 20, 20), defaultPart('ion', [80, 50]));
    const { workspace, partId } = outlineShapes(ws, 'ill', ['part-1', 'part-2']);
    expect(parts(workspace).map((p) => p.id)).toEqual(['part-1', 'part-2', 'part-3', partId]);
    const made = parts(workspace)[3] as ShapePart;
    expect(made).toMatchObject({ name: 'Outline', style: { fill: 'none', stroke: '#224466', strokeWidthPt: 1 }, params: { shape: 'path' } });
    // one line around both: the area inside it is the two squares less what they share
    expect(shapeRegion(made)).toHaveLength(1);
    expect(loopsArea(shapeRegion(made)!)).toBeCloseTo(800 - 100, 1);
    // of one shape: its own outline; of a shape with a hole: without the hole
    const one = outlineShapes(ws, 'ill', ['part-2']);
    expect(loopsArea(shapeRegion(parts(one.workspace)[3])!)).toBeCloseTo(400, 1);
    expect((parts(one.workspace)[3] as ShapePart).style).toEqual({ fill: 'none', stroke: '#111114' });
    const frame = combineParts(project(rect(30, 30, 30, 30), rect(30, 30, 20, 20)), 'ill', ['part-1', 'part-2'], 'cut');
    const around = outlineShapes(frame.workspace, 'ill', [frame.partId]);
    expect(loopsArea(shapeRegion(parts(around.workspace)[1])!)).toBeCloseTo(900, 1);
    expect(() => outlineShapes(ws, 'ill', ['part-3'])).toThrow('Only closed shapes can be combined');
    expect(() => outlineShapes(ws, 'ill', [])).toThrow('Select a closed shape');
  });

  it('says in plain words what cannot be combined', () => {
    const ws = project(rect(30, 30, 20, 20), rect(80, 30, 10, 10), defaultPart('line', [10, 50], [30, 50]), rect(30, 30, 30, 30));
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-3', 'join')).toThrow('Only closed shapes can be combined');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-2', 'overlap')).toThrow('The two shapes do not overlap');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-4', 'cut')).toThrow('Nothing is left of the first shape');
    expect(() => combineShapes(ws, 'ill', 'part-1', 'part-1', 'join')).toThrow('Two shapes are needed');
  });
});
