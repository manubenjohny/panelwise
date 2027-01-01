/**
 * Ready shapes (polygons, block arrows, stars, callouts, flow-chart shapes, signs, shapes that come with a
 * gradient), shapes drawn out to a size, and lines drawn point by point or by hand. All made up here.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  canCombine,
  createEmptyWorkspace,
  defaultPart,
  drawPart,
  findIllustration,
  IllustrationSchema,
  partBox,
  READY_SHAPES,
  READY_SHAPE_GROUPS,
  readyShapeParams,
  readyShapePart,
  resizePart,
  shapeThrough,
  simplifyTrail,
  type DrawnPart,
  type DrawPartContext,
  type SceneNode,
  type ShapePart,
} from '../src/index.js';

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
type Vector = Extract<SceneNode, { kind: 'vector' }>;
const sizeOf = (part: unknown): [number, number] => {
  const b = partBox(part as never);
  return [Math.round((b.x1 - b.x0) * 1000) / 1000, Math.round((b.y1 - b.y0) * 1000) / 1000];
};
const asPart = (made: ReturnType<typeof readyShapePart>): DrawnPart => ({ ...made, id: 'p', name: made.name ?? 'p' }) as DrawnPart;

describe('the ready shapes', () => {
  it('are ninety, in seven groups, each with a name and a usual size', () => {
    expect(READY_SHAPE_GROUPS.map((g) => g.id)).toEqual(['basic', 'arrows', 'stars', 'callouts', 'flow', 'signs', 'gradients']);
    expect(READY_SHAPE_GROUPS.map((g) => READY_SHAPES.filter((s) => s.group === g.id).length)).toEqual([35, 14, 9, 4, 12, 9, 7]);
    expect(new Set(READY_SHAPES.map((s) => s.id)).size).toBe(READY_SHAPES.length);
    for (const s of READY_SHAPES) {
      expect(s.name.length, s.id).toBeGreaterThanOrEqual(2);
      expect(Math.min(s.widthMm, s.heightMm), s.id).toBeGreaterThan(1);
      expect(Math.max(s.widthMm, s.heightMm), s.id).toBeLessThanOrEqual(21);
    }
    // what a drawing program is expected to have
    for (const id of ['triangle', 'diamond', 'hexagon', 'star-5', 'arrow-right', 'arrow-both', 'chevron', 'callout-round', 'heart', 'cloud', 'cylinder', 'ring', 'sector', 'pie', 'half-circle', 'brace-left', 'flow-document']) expect(READY_SHAPES.map((s) => s.id)).toContain(id);
    expect(() => readyShapeParams('no-such-shape')).toThrow('This shape is not known');
  });

  it('are ordinary shapes of the size they are given, which are stored, drawn and resized like any other', () => {
    let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: 'ill', name: 'Scheme', widthMm: 200, heightMm: 200 });
    for (const s of READY_SHAPES) {
      const usual = readyShapePart(s.id, [50, 40]);
      expect(usual, s.id).toMatchObject({ type: 'shape', place: { xMm: 50, yMm: 40 } });
      // at its usual size, and at any other: the design fills the box it is given
      for (const [part, w, h] of [[usual, s.widthMm, s.heightMm], [{ ...usual, params: readyShapeParams(s.id, 30, 12) }, 30, 12]] as const) {
        const [bw, bh] = sizeOf(part);
        expect(Math.abs(bw - w), `${s.id} wide`).toBeLessThan(0.02 * w + 0.02);
        expect(Math.abs(bh - h), `${s.id} high`).toBeLessThan(0.02 * h + 0.02);
        const b = partBox(part as never);
        expect(Math.abs(b.x0 + b.x1), `${s.id} about its middle`).toBeLessThan(0.02 * w + 0.02);
        expect(Math.abs(b.y0 + b.y1), `${s.id} about its middle`).toBeLessThan(0.02 * h + 0.02);
      }
      // it draws something
      expect(drawPart(asPart(usual), usual.place, CTX).art.length, s.id).toBeGreaterThan(0);
      const added = addDrawnPart(ws, 'ill', usual);
      ws = added.workspace;
      // twice as wide by its handle
      const wide = resizePart(ws, 'ill', added.partId, 2, 1);
      const [ww] = sizeOf(findIllustration(wide, 'ill')!.parts.find((p) => p.id === added.partId));
      expect(Math.abs(ww - 2 * s.widthMm), `${s.id} resized`).toBeLessThan(0.05 * s.widthMm + 0.05);
    }
    const stored = IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(ws, 'ill'))));
    expect(stored.parts).toHaveLength(READY_SHAPES.length);
    expect(stored.parts).toEqual(findIllustration(ws, 'ill')!.parts);
  });

  it('are a closed line where their sides are straight, a rectangle or an ellipse where they are one, and a free outline otherwise', () => {
    expect(readyShapeParams('triangle', 12, 10)).toEqual({ shape: 'line', closed: true, points: [[0, -5], [6, 5], [-6, 5]] });
    expect(readyShapeParams('round-rect', 20, 10)).toEqual({ shape: 'rect', widthMm: 20, heightMm: 10, cornerMm: 2.2 });
    expect(readyShapeParams('capsule', 20, 8)).toEqual({ shape: 'rect', widthMm: 20, heightMm: 8, cornerMm: 4 });
    expect(readyShapeParams('glow-spot', 14, 14)).toEqual({ shape: 'ellipse', widthMm: 14, heightMm: 14 });
    expect(readyShapeParams('bracket-left', 3, 14)).toEqual({ shape: 'line', points: [[1.5, -7], [-1.5, -7], [-1.5, 7], [1.5, 7]] });
    const ring = readyShapeParams('ring') as Extract<ShapePart['params'], { shape: 'path' }>;
    expect(ring.shape).toBe('path');
    expect(ring.evenOdd).toBe(true);
    expect(ring.commands.filter((c) => c.op === 'Z')).toHaveLength(2);
    // a line without an inside is told as one; a free outline gets the ink of a figure as its line, since it has none otherwise
    expect(READY_SHAPES.filter((s) => s.open).map((s) => s.id)).toEqual(['arc', 'bracket-left', 'bracket-right', 'brace-left', 'brace-right']);
    expect(readyShapePart('heart', [0, 0]).style).toEqual({ stroke: '#111114' });
    expect(readyShapePart('triangle', [0, 0]).style).toBeUndefined();
    // shapes with one closed outline can be combined with others by the shape math
    for (const id of ['triangle', 'star-5', 'heart', 'cloud', 'round-rect', 'ring', 'arrow-right']) expect(canCombine(asPart(readyShapePart(id, [0, 0]))), id).toBe(true);
    for (const id of ['arc', 'brace-left', 'bracket-right']) expect(canCombine(asPart(readyShapePart(id, [0, 0]))), id).toBe(false);
  });

  it('fill the box that was dragged on the page, in any direction; with their proportions kept when asked', () => {
    const down = readyShapePart('triangle', [10, 10], [40, 20]);
    expect(down.place).toEqual({ xMm: 25, yMm: 15 });
    expect(sizeOf(down)).toEqual([30, 10]);
    const up = readyShapePart('triangle', [40, 20], [10, 10]);
    expect(up.place).toEqual({ xMm: 25, yMm: 15 });
    expect(up.params).toEqual(down.params);
    // a triangle is 13 by 11: a drag of 26 by 5 gives twice its size, from the corner where the drag began
    const kept = readyShapePart('triangle', [10, 10], [36, 15], true);
    expect(sizeOf(kept)).toEqual([26, 22]);
    expect(kept.place).toEqual({ xMm: 23, yMm: 21 });
    expect(readyShapePart('triangle', [36, 15], [10, 10], true).place).toEqual({ xMm: 23, yMm: 4 });
    // a rectangle and an ellipse are drawn out the same way; a click gives the usual size
    expect(defaultPart('rect', [10, 10], [40, 20])).toMatchObject({ place: { xMm: 25, yMm: 15 }, params: { shape: 'rect', widthMm: 30, heightMm: 10 } });
    expect(defaultPart('ellipse', [40, 20], [10, 10])).toMatchObject({ place: { xMm: 25, yMm: 15 }, params: { shape: 'ellipse', widthMm: 30, heightMm: 10 } });
    expect(defaultPart('rect', [10, 10])).toMatchObject({ place: { xMm: 10, yMm: 10 }, params: { shape: 'rect', widthMm: 16, heightMm: 10 } });
    expect(defaultPart('shape', [10, 10])).toEqual(readyShapePart('triangle', [10, 10]));
  });

  it('come with a gradient in the last group: a fan and a half circle that fade out, a wedge from dark to pale', () => {
    const fan = readyShapePart('fan', [30, 20]);
    expect(fan.name).toBe('Fan that fades out');
    expect(fan.style).toEqual({ fill: '#e07b39', stroke: 'none', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 });
    // drawn: a round fill about the point of the fan, which reaches its arc, and is gone there
    const nodes = drawPart(asPart(fan), fan.place, CTX).art;
    const fill = (nodes.find((n) => n.kind === 'vector') as Vector).drawing.items[0] as { fill: { type: string; transform: number[]; stops: { offset: number; color: string; opacity?: number }[] } };
    expect(fill.fill.type).toBe('radial');
    // a circle about the point of the fan, at the left of its box, as wide as the fan is long
    expect(fill.fill.transform).toEqual([14, 0, 0, 14, 23, 20]);
    expect(fill.fill.stops[0]).toEqual({ offset: 0, color: '#e07b39' });
    expect(fill.fill.stops[fill.fill.stops.length - 1]).toMatchObject({ offset: 1, color: '#e07b39', opacity: 0 });
    const wedge = readyShapePart('gradient-wedge', [30, 20]);
    expect(wedge).toMatchObject({ name: 'Gradient wedge', params: { shape: 'line', closed: true, points: [[-10, -2], [10, 2], [-10, 2]] }, style: { fill: '#475569', fillTo: '#e2e8f0', fillAngleDeg: 0 } });
    expect(readyShapePart('gradient-bar', [0, 0]).style).toEqual({ fill: '#3d7dbf', fillTo: '#d1495b', fillAngleDeg: 0 });
    expect(READY_SHAPES.filter((s) => s.group === 'gradients').every((s) => s.style?.fill !== undefined)).toBe(true);
  });
});

describe('a line drawn point by point, or by hand', () => {
  it('becomes a shape about the middle of its points: straight or smooth, open or closed', () => {
    const open = shapeThrough([[10, 10], [30, 10], [30, 20]]);
    expect(open).toEqual({ type: 'shape', name: 'Freeform line', place: { xMm: 20, yMm: 15 }, params: { shape: 'line', points: [[-10, -5], [10, -5], [10, 5]] } });
    expect(shapeThrough([[10, 10], [30, 10], [30, 20]], { closed: true })).toMatchObject({ name: 'Freeform shape', params: { shape: 'line', closed: true } });
    expect(shapeThrough([[10, 10], [30, 10], [30, 20]], { smooth: true })).toMatchObject({ name: 'Curve', params: { shape: 'curve', points: [[-10, -5], [10, -5], [10, 5]] } });
    expect(shapeThrough([[10, 10], [30, 10], [30, 20]], { smooth: true, closed: true })).toMatchObject({ name: 'Curved shape', params: { shape: 'curve', closed: true } });
    // two points cannot close; one is no line
    expect(shapeThrough([[0, 0], [4, 0]], { closed: true }).params).toEqual({ shape: 'line', points: [[-2, 0], [2, 0]] });
    expect(() => shapeThrough([[0, 0]])).toThrow('A line needs two points or more');
    // a closed one is filled like any closed shape and can be combined; the tools give one when nothing was drawn
    expect(canCombine(asPart(shapeThrough([[10, 10], [30, 10], [30, 20]], { closed: true })))).toBe(true);
    expect(defaultPart('freeform', [20, 20])).toMatchObject({ type: 'shape', name: 'Freeform shape', params: { shape: 'line', closed: true } });
    expect(defaultPart('scribble', [20, 20])).toMatchObject({ type: 'shape', name: 'Curve', params: { shape: 'curve' } });
  });

  it('keeps of a hand-drawn line only the points that matter for its course', () => {
    const straight = Array.from({ length: 50 }, (_, i): [number, number] => [i * 0.4, 5 + (i % 2 ? 0.05 : -0.05)]);
    expect(simplifyTrail(straight, 0.2)).toEqual([straight[0], straight[49]]);
    // a corner is kept
    const corner: [number, number][] = [...Array.from({ length: 30 }, (_, i): [number, number] => [i, 0]), ...Array.from({ length: 30 }, (_, i): [number, number] => [29, i + 1])];
    expect(simplifyTrail(corner, 0.2)).toEqual([[0, 0], [29, 0], [29, 30]]);
    // a circle keeps enough points to stay round, and far fewer than it had; none of what was drawn is far from what is kept
    const circle = Array.from({ length: 240 }, (_, i): [number, number] => [20 + 10 * Math.cos((i * Math.PI) / 120), 20 + 10 * Math.sin((i * Math.PI) / 120)]);
    const kept = simplifyTrail(circle, 0.15);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(40);
    const toKept = (p: [number, number]): number =>
      Math.min(
        ...kept.slice(1).map((b, i) => {
          const a = kept[i]!;
          const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
        }),
      );
    expect(Math.max(...circle.map(toKept))).toBeLessThanOrEqual(0.15 + 1e-9);
    expect(simplifyTrail([[1, 2]])).toEqual([[1, 2]]);
    expect(simplifyTrail([[1, 2], [3, 4]])).toEqual([[1, 2], [3, 4]]);
  });
});
