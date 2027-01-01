/**
 * Editing the outline of a shape point by point: what its points are, moving, bending, adding and taking them
 * away, corners and smooth points, rounding, the angle of a corner, and how the change is kept in a project.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addOutlinePoint,
  anchorPlace,
  attachPart,
  bendOutlineSide,
  changeDrawnPart,
  combineParts,
  createEmptyWorkspace,
  defaultPart,
  findIllustration,
  IllustrationSchema,
  isSmoothPoint,
  lineLength,
  moveOutlineHandle,
  moveOutlinePoint,
  nodeLine,
  outlineAngle,
  outlineOf,
  outlinePointCount,
  outlineRound,
  partAt,
  partLine,
  partPageBox,
  pathRuns,
  READY_SHAPES,
  readyShapePart,
  removeOutlinePoint,
  scaledParams,
  setOutlineAngle,
  setOutlineKind,
  setOutlineRound,
  shapeRegion,
  shapeThrough,
  withOutline,
  type IllustrationPart,
  type OutlineRun,
  type ShapePart,
  type SigCurveWorkspace,
} from '../src/index.js';

type XY = readonly [number, number];
const start = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'w', name: 'Made up', now: '2026-01-01T00:00:00.000Z' } as never), { id: 'ill', name: 'Drawing', widthMm: 80, heightMm: 60 });
const shape = (params: ShapePart['params'], place = { xMm: 40, yMm: 30 }): ShapePart => ({ type: 'shape', id: 'part-1', name: 'Shape', place, params });
const put = (part: Parameters<typeof addDrawnPart>[2], ws = start()): { ws: SigCurveWorkspace; id: string } => {
  const made = addDrawnPart(ws, 'ill', part);
  return { ws: made.workspace, id: made.partId };
};
const drawing = (ws: SigCurveWorkspace) => findIllustration(ws, 'ill')!;
const get = (ws: SigCurveWorkspace, id: string): ShapePart => drawing(ws).parts.find((p) => p.id === id) as ShapePart;
const square = (): OutlineRun[] => outlineOf(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }))!;
const ats = (runs: readonly OutlineRun[]): number[][][] => runs.map((r) => r.nodes.map((n) => n.at.map((v) => Math.round(v * 1000) / 1000 + 0)));
/** Points all along the outline of a shape, in its own frame. */
const course = (part: IllustrationPart): XY[] => {
  const p = (part as ShapePart).params;
  if (p.shape === 'path') return pathRuns(p.commands, 24).flatMap((r) => r.points);
  return partLine(part)!.pieces.flatMap((q) => Array.from({ length: 25 }, (_, i): XY => {
    const [t, s] = [i / 24, 1 - i / 24];
    return [0, 1].map((k) => s * s * s * q[0][k]! + 3 * s * s * t * q[1][k]! + 3 * s * t * t * q[2][k]! + t * t * t * q[3][k]!) as unknown as XY;
  }));
};
/** The largest distance of a point of `a` from the course of `b`, mm. */
const apart = (a: readonly XY[], b: readonly XY[]): number =>
  Math.max(...a.map((p) => {
    let least = Infinity;
    for (let i = 1; i < b.length; i++) {
      const [q, r] = [b[i - 1]!, b[i]!];
      const [dx, dy] = [r[0] - q[0], r[1] - q[1]];
      const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / (dx * dx + dy * dy || 1)));
      least = Math.min(least, Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dy));
    }
    return least;
  }));

describe('the points of a shape', () => {
  it('are its corners for a rectangle, four smooth points for an ellipse, and its own points for a line or a curve', () => {
    expect(ats(square())).toEqual([[[-10, -5], [10, -5], [10, 5], [-10, 5]]]);
    expect(outlineOf(shape({ shape: 'rect', widthMm: 20, heightMm: 10, cornerMm: 2 }))![0]!.nodes.map((n) => n.roundMm)).toEqual([2, 2, 2, 2]);
    const oval = outlineOf(shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }))!;
    expect(ats(oval)).toEqual([[[10, 0], [0, 5], [-10, 0], [0, -5]]]);
    expect(oval[0]!.nodes.every(isSmoothPoint)).toBe(true);
    expect(ats(outlineOf(shape({ shape: 'line', points: [[-5, 0], [0, 4], [5, 0]] }))!)).toEqual([[[-5, 0], [0, 4], [5, 0]]]);
    const curve = outlineOf(shape({ shape: 'curve', points: [[-5, 0], [0, 4], [5, 0]] }))!;
    expect(ats(curve)).toEqual([[[-5, 0], [0, 4], [5, 0]]]);
    expect([curve[0]!.closed, isSmoothPoint(curve[0]!.nodes[1]!)]).toEqual([false, true]);
    expect(outlineOf({ ...defaultPart('ion', [0, 0]), id: 'i', name: 'i' } as IllustrationPart)).toBeNull();
  });

  it('give the same outline back, for every ready shape and every kind of shape', () => {
    const parts: Parameters<typeof addDrawnPart>[2][] = [
      ...READY_SHAPES.map((s) => readyShapePart(s.id, [40, 30])),
      shape({ shape: 'rect', widthMm: 20, heightMm: 10, cornerMm: 3 }),
      shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }),
      shape({ shape: 'curve', points: [[-9, 0], [0, 6], [9, 0], [2, -5]], closed: true }),
      shape({ shape: 'curve', points: [[-9, 0], [0, 6], [9, 0], [2, -5]] }),
    ];
    for (const part of parts) {
      const { ws, id } = put(part);
      const before = get(ws, id);
      const runs = outlineOf(before)!;
      const after = get(withOutline(ws, 'ill', id, runs), id);
      const shift: XY = [after.place.xMm - before.place.xMm, after.place.yMm - before.place.yMm];
      const now = course(after).map((p): XY => [p[0] + shift[0], p[1] + shift[1]]);
      expect(Math.max(apart(course(before), now), apart(now, course(before))), part.name).toBeLessThan(0.02);
    }
  });

  it('are few for a shape made by combining two, and lie on what was drawn', () => {
    for (const how of ['join', 'cut', 'overlap', 'exclude'] as const) {
      const first = put(shape({ shape: 'ellipse', widthMm: 20, heightMm: 14 }));
      const second = put(shape({ shape: 'rect', widthMm: 14, heightMm: 8, cornerMm: 2 }, { xMm: 48, yMm: 32 }), first.ws);
      const made = combineParts(second.ws, 'ill', [first.id, second.id], how).workspace;
      const part = drawing(made).parts.at(-1) as ShapePart;
      const steps = part.params.shape === 'path' ? part.params.commands.length : 0;
      const runs = outlineOf(part)!;
      expect(steps, how).toBeGreaterThan(60);
      expect(outlinePointCount(runs), how).toBeLessThan(how === 'exclude' ? 36 : 24);
      const now = runs.flatMap((r) => nodeLine(r).pieces.flatMap((q) => Array.from({ length: 25 }, (_, i): XY => {
        const [t, s] = [i / 24, 1 - i / 24];
        return [0, 1].map((k) => s * s * s * q[0][k]! + 3 * s * s * t * q[1][k]! + 3 * s * t * t * q[2][k]! + t * t * t * q[3][k]!) as unknown as XY;
      })));
      expect(apart(now, course(part)), how).toBeLessThan(0.05);
      expect(apart(course(part), now), how).toBeLessThan(0.05);
    }
  });
});

describe('changing one point', () => {
  it('moves it with its handles, and nothing else', () => {
    const oval = outlineOf(shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }))!;
    const moved = moveOutlinePoint(oval, { run: 0, node: 1 }, [2, 8]);
    expect(ats(moved)[0]).toEqual([[10, 0], [2, 8], [-10, 0], [0, -5]]);
    expect(moved[0]!.nodes[1]!.in).toEqual(oval[0]!.nodes[1]!.in);
    expect(ats(oval)[0]![1]).toEqual([0, 5]);
  });

  it('turns the other handle of a smooth point along, or with Alt leaves it, which makes a corner', () => {
    const oval = outlineOf(shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }))!;
    const ref = { run: 0, node: 1 };
    const was = oval[0]!.nodes[1]!;
    const turned = moveOutlineHandle(oval, ref, 'out', [-3, 9])[0]!.nodes[1]!;
    expect(turned.out).toEqual([-3, 4]);
    expect(isSmoothPoint(turned)).toBe(true);
    expect(Math.hypot(...turned.in!)).toBeCloseTo(Math.hypot(...was.in!), 6);
    const apartNow = moveOutlineHandle(oval, ref, 'out', [-3, 9], true)[0]!.nodes[1]!;
    expect([apartNow.in, isSmoothPoint(apartNow)]).toEqual([was.in, false]);
    // pushed back into its point the handle is gone
    expect(moveOutlineHandle(oval, ref, 'out', [0, 5.01])[0]!.nodes[1]!.out).toBeUndefined();
  });

  it('bends a side through the place it is dragged to', () => {
    const bent = bendOutlineSide(square(), { run: 0, node: 0 }, [0, -9]);
    const piece = nodeLine(bent[0]!).pieces[0]!;
    expect([0, 1].map((k) => (piece[0][k]! + 3 * piece[1][k]! + 3 * piece[2][k]! + piece[3][k]!) / 8)).toEqual([0, -9]);
    // the other three sides stay straight
    expect(bent[0]!.nodes.map((n) => [!!n.in, !!n.out])).toEqual([[false, true], [true, false], [false, false], [false, false]]);
  });

  it('adds a point on the outline, which keeps its course, and takes it away again', () => {
    const one = addOutlinePoint(square(), [3, -6])!;
    expect(one.ref).toEqual({ run: 0, node: 1 });
    expect(ats(one.runs)[0]![1]![1]).toBe(-5);
    expect(Math.abs(ats(one.runs)[0]![1]![0]! - 3)).toBeLessThan(0.2);
    expect(ats(removeOutlinePoint(one.runs, one.ref))).toEqual(ats(square()));
    const oval = outlineOf(shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }))!;
    const more = addOutlinePoint(oval, [7.2, 3.6])!;
    expect(more.runs[0]!.nodes).toHaveLength(5);
    expect(isSmoothPoint(more.runs[0]!.nodes[more.ref.node]!)).toBe(true);
    expect(lineLength(nodeLine(more.runs[0]!))).toBeCloseTo(lineLength(nodeLine(oval[0]!)), 2);
    // on a closed line the side from the last point to the first is one like the others
    expect(addOutlinePoint(square(), [-10, 0.3])!.ref).toEqual({ run: 0, node: 4 });
  });

  it('keeps three points of a closed shape and two of a line', () => {
    const three = removeOutlinePoint(square(), { run: 0, node: 0 });
    expect(three[0]!.nodes).toHaveLength(3);
    expect(() => removeOutlinePoint(three, { run: 0, node: 0 })).toThrow('A closed shape needs at least three points');
    const line = outlineOf(shape({ shape: 'line', points: [[-5, 0], [5, 0]] }))!;
    expect(() => removeOutlinePoint(line, { run: 0, node: 0 })).toThrow('A line needs at least two points');
    // a hole that is down to three points goes as a whole
    expect(removeOutlinePoint([...square(), ...three], { run: 1, node: 0 })).toHaveLength(1);
  });
});

describe('corners, smooth points and rounding', () => {
  it('makes every point smooth, one a corner, and all corners again', () => {
    const smooth = setOutlineKind(square(), null, 'smooth');
    expect(smooth[0]!.nodes.every(isSmoothPoint)).toBe(true);
    const one = setOutlineKind(smooth, { run: 0, node: 2 }, 'corner');
    expect(one[0]!.nodes.map(isSmoothPoint)).toEqual([true, true, false, true]);
    expect(setOutlineKind(smooth, null, 'corner')).toEqual(square());
    // the ends of an open line stay ends
    const line = setOutlineKind(outlineOf(shape({ shape: 'line', points: [[-5, 0], [0, 4], [5, 0]] }))!, null, 'smooth');
    expect(line[0]!.nodes.map(isSmoothPoint)).toEqual([false, true, false]);
  });

  it('rounds a rectangle as its corner setting does, one corner or all', () => {
    const rounded = setOutlineRound(square(), null, 2);
    const asSet = partLine(shape({ shape: 'rect', widthMm: 20, heightMm: 10, cornerMm: 2 }))!;
    expect(lineLength(nodeLine(rounded[0]!))).toBeCloseTo(lineLength(asSet), 2);
    expect([outlineRound(rounded), outlineRound(square())]).toEqual([2, 0]);
    const one = setOutlineRound(square(), { run: 0, node: 1 }, 3);
    expect(outlineRound(one)).toBeNull();
    expect(nodeLine(one[0]!).pieces).toHaveLength(5);
    // each side gives at most half of itself, so the corners never run into each other
    const most = nodeLine(setOutlineRound(square(), null, 100)[0]!);
    expect(Math.max(...most.pieces.flatMap((p) => p.map((q) => Math.abs(q[0]))))).toBeLessThanOrEqual(10.001);
    expect(lineLength(most)).toBeGreaterThan(40);
    expect(setOutlineRound(rounded, null, 0)).toEqual(square());
  });

  it('leaves smooth points and the ends of a line alone', () => {
    const oval = outlineOf(shape({ shape: 'ellipse', widthMm: 20, heightMm: 10 }))!;
    expect(setOutlineRound(oval, null, 2)).toEqual(oval);
    expect(outlineRound(oval)).toBeUndefined();
    const line = setOutlineRound(outlineOf(shape({ shape: 'line', points: [[-5, 0], [0, 4], [5, 0]] }))!, null, 1);
    expect(line[0]!.nodes.map((n) => n.roundMm)).toEqual([undefined, 1, undefined]);
    const ends = nodeLine(line[0]!).pieces;
    expect([ends[0]![0], ends.at(-1)![3]]).toEqual([[-5, 0], [5, 0]]);
  });

  it('gives a corner the angle that is asked for and leaves its neighbors where they are', () => {
    const ref = { run: 0, node: 1 };
    expect(outlineAngle(square(), ref)).toBeCloseTo(90, 9);
    for (const angle of [20, 45, 60, 89, 120, 170]) {
      const runs = setOutlineAngle(square(), ref, angle);
      expect(outlineAngle(runs, ref)).toBeCloseTo(angle, 6);
      expect([ats(runs)[0]![0], ats(runs)[0]![2], ats(runs)[0]![3]]).toEqual([[-10, -5], [10, 5], [-10, 5]]);
    }
    // a point on the straight line between its neighbors has a corner made of it
    const flat = addOutlinePoint(square(), [0, -5])!;
    expect(outlineAngle(flat.runs, flat.ref)).toBeCloseTo(180, 4);
    expect(outlineAngle(setOutlineAngle(flat.runs, flat.ref, 100), flat.ref)).toBeCloseTo(100, 6);
    // a bent side has no one angle
    expect(outlineAngle(bendOutlineSide(square(), { run: 0, node: 0 }, [0, -9]), ref)).toBeNull();
  });
});

describe('the changed shape in a project', () => {
  it('leaves what was not moved where it was on the page, turned and mirrored parts too', () => {
    for (const place of [{ xMm: 40, yMm: 30 }, { xMm: 40, yMm: 30, turnDeg: 35 }, { xMm: 40, yMm: 30, turnDeg: 35, flipped: true as const }]) {
      const { ws, id } = put(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }, place));
      const before = get(ws, id);
      const next = get(withOutline(ws, 'ill', id, moveOutlinePoint(outlineOf(before)!, { run: 0, node: 1 }, [14, -9])), id);
      expect(next.params.shape).toBe('line');
      const page = (part: ShapePart): XY[] => shapeRegion(part)![0]! as unknown as XY[];
      const [a, b] = [page(before), page(next)];
      [0, 2, 3].forEach((i) => expect(Math.hypot(a[i]![0] - b[i]![0], a[i]![1] - b[i]![1])).toBeLessThan(0.002));
      expect([next.place.turnDeg, next.place.flipped]).toEqual([place.turnDeg, (place as { flipped?: boolean }).flipped]);
    }
  });

  it('is saved and read, and an outline without rounding or handles is saved as before', () => {
    const { ws, id } = put(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }));
    const plain = withOutline(ws, 'ill', id, square());
    expect(get(plain, id).params).toEqual({ shape: 'line', points: [[-10, -5], [10, -5], [10, 5], [-10, 5]], closed: true });
    const runs = setOutlineRound(bendOutlineSide(square(), { run: 0, node: 0 }, [0, -9]), { run: 0, node: 2 }, 2);
    const changed = withOutline(ws, 'ill', id, runs);
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(drawing(changed))))).toEqual(drawing(changed));
    const star = put(readyShapePart(READY_SHAPES.find((s) => readyShapePart(s.id, [0, 0]).params.shape === 'path' && /L/.test(JSON.stringify(readyShapePart(s.id, [0, 0]).params)))!.id, [40, 30]));
    const softer = withOutline(star.ws, 'ill', star.id, setOutlineRound(outlineOf(get(star.ws, star.id))!, null, 0.5));
    expect(get(softer, star.id).params).toMatchObject({ shape: 'path' });
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(drawing(softer))))).toEqual(drawing(softer));
    expect(outlineRound(outlineOf(get(softer, star.id))!)).toBe(0.5);
  });

  it('is resized with its handles and its rounding', () => {
    const { ws, id } = put(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }));
    const runs = setOutlineRound(bendOutlineSide(square(), { run: 0, node: 0 }, [0, -9]), { run: 0, node: 2 }, 2);
    const part = get(withOutline(ws, 'ill', id, runs), id);
    const twice = scaledParams(part, 2, 3, 1) as Extract<ShapePart['params'], { shape: 'line' }>;
    const was = part.params as Extract<ShapePart['params'], { shape: 'line' }>;
    expect(twice.roundMm).toEqual([0, 0, 4, 0]);
    expect(twice.handles![0]!.out![0]).toBeCloseTo(was.handles![0]!.out![0] * 2, 2);
    expect(twice.handles![0]!.out![1]).toBeCloseTo(was.handles![0]!.out![1] * 3, 2);
  });

  it('keeps its handles when a point is dragged as on any line, and turned parts keep their bends', () => {
    const { ws, id } = put(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }, { xMm: 40, yMm: 30, turnDeg: 90 } as never));
    const made = withOutline(ws, 'ill', id, bendOutlineSide(square(), { run: 0, node: 0 }, [0, -9]));
    const part = get(made, id);
    const box = partPageBox(part);
    const page = (part.params as { points: XY[] }).points.map((p): [number, number] => [part.place.xMm - p[1], part.place.yMm + p[0]]);
    const next = get(changeDrawnPart(made, 'ill', id, { pagePoints: page.map((p): [number, number] => [p[0] + 1, p[1]]) }), id);
    const after = partPageBox(next);
    (['x0', 'x1'] as const).forEach((k) => expect(after[k] - box[k]).toBeCloseTo(1, 1));
    (['y0', 'y1'] as const).forEach((k) => expect(after[k] - box[k]).toBeCloseTo(0, 1));
  });

  it('is taken hold of, measured and combined as it is drawn: without the corners that were rounded off', () => {
    const star = put(shape({ shape: 'path', commands: [{ op: 'M', x: -10, y: -10 }, { op: 'L', x: 10, y: -10 }, { op: 'L', x: 10, y: 10 }, { op: 'L', x: -10, y: 10 }, { op: 'Z' }] }));
    const filled = changeDrawnPart(star.ws, 'ill', star.id, { style: { fill: '#88aacc' } });
    const round = withOutline(filled, 'ill', star.id, setOutlineRound(outlineOf(get(filled, star.id))!, null, 8));
    const corner: [number, number] = [30.6, 20.6];
    expect([partAt(filled, drawing(filled), corner, 0.3), partAt(round, drawing(round), corner, 0.3)]).toEqual([star.id, null]);
    const area = (ws: SigCurveWorkspace): number => Math.abs(shapeRegion(get(ws, star.id))![0]!.reduce((sum, p, i, all) => sum + p[0] * all[(i + 1) % all.length]![1] - all[(i + 1) % all.length]![0] * p[1], 0) / 2);
    expect(area(filled)).toBeCloseTo(400, 3);
    expect(area(round)).toBeCloseTo(400 - (4 - Math.PI) * 64, 0);
  });

  it('keeps what is attached to its outline on it', () => {
    const { ws, id } = put(shape({ shape: 'rect', widthMm: 20, heightMm: 10 }));
    const ion = put({ ...defaultPart('ion', [40, 25]) }, ws);
    const held = attachPart(ion.ws, 'ill', ion.id, { hostId: id, anchor: { kind: 'path', at: 1 / 6 }, point: [40, 25], what: 'the outline' }, { onto: true });
    const next = withOutline(held, 'ill', id, moveOutlinePoint(outlineOf(get(held, id))!, { run: 0, node: 1 }, [10, -9]));
    const host = get(next, id);
    const on = anchorPlace(next, host, { kind: 'path', at: 1 / 6 })!.point;
    const rider = drawing(next).parts.find((p) => p.id === ion.id)!;
    expect([rider.place.xMm, rider.place.yMm].map((v) => Math.round(v * 100))).toEqual(on.map((v) => Math.round(v * 100)));
  });

  it('draws a freehand line softer without moving its ends', () => {
    const drawn = put(shapeThrough([[20, 20], [30, 40], [45, 22], [60, 41]], { smooth: false, closed: false }));
    const part = get(drawn.ws, drawn.id);
    const soft = get(withOutline(drawn.ws, 'ill', drawn.id, setOutlineRound(outlineOf(part)!, null, 3)), drawn.id);
    const ends = (p: ShapePart): number[] => {
      const pieces = partLine(p)!.pieces;
      return [pieces[0]![0], pieces.at(-1)![3]].flatMap(([x, y]) => [x + p.place.xMm, y + p.place.yMm]).map((v) => Math.round(v * 100) / 100);
    };
    expect(ends(soft)).toEqual([20, 20, 60, 41]);
    expect(lineLength(partLine(soft)!)).toBeLessThan(lineLength(partLine(part)!) - 1);
  });
});
