/**
 * Shape math: closed shapes combined into one. Union (what any of them covers), Subtract (the first without
 * the others), Intersect (what all cover), Exclude (what an odd number of them cover), Divide (two shapes
 * into their pieces), and the outline around shapes as a line of its own.
 *
 * The outlines are taken as many short straight steps (a curve in steps of 0.2 mm, which no print shows), cut
 * where they cross, and the stretches that belong to the result are put together again. The result is a free
 * outline (`shape: 'path'`), which can have holes and several pieces, and can be combined again.
 *
 * A shape is taken as its loops: one for a rectangle, several for a shape with holes or in pieces. A point is
 * inside when an odd number of loops go around it, which is also how such a shape is filled.
 */

import type { IllustrationPart, PartPathCommand, ShapePart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import { addDrawnPart, orderPart } from './drawing-page.js';
import { insideLoop, partLine, partToPage, pathRuns, walkLine, type Point } from './part-geometry.js';
import { findIllustration, removePart } from './project.js';

export type CombineHow = 'join' | 'cut' | 'overlap' | 'exclude';
export const COMBINE_NAMES: Record<CombineHow, { button: string; title: string; part: string; step: string }> = {
  join: { button: 'Union', title: 'Union: the selected shapes become one shape that covers what any of them covers', part: 'Joined shape', step: 'Joined shapes' },
  cut: { button: 'Subtract', title: 'Subtract: the other selected shapes are cut out of the one that was selected first. Selected together by a box: out of the one that lies farthest back', part: 'Cut shape', step: 'Cut shapes out of another' },
  overlap: { button: 'Intersect', title: 'Intersect: only what all the selected shapes cover is kept', part: 'Overlap', step: 'Kept the overlap of shapes' },
  exclude: { button: 'Exclude', title: 'Exclude: the selected shapes become one shape without the places where two of them overlap', part: 'Excluded shape', step: 'Left out the overlap of shapes' },
};
/** A shape as its loops on the page. */
type Region = readonly (readonly Point[])[];
const inRegion = (region: Region, x: number, y: number): boolean => region.filter((loop) => insideLoop(loop as Point[], x, y)).length % 2 === 1;

const same = (a: Readonly<Point>, b: Readonly<Point>): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
/** Twice the area of a loop, with the sign of the way it runs. */
const area2 = (loop: readonly Readonly<Point>[]): number => loop.reduce((sum, p, i) => sum + p[0] * loop[(i + 1) % loop.length][1] - loop[(i + 1) % loop.length][0] * p[1], 0);
/** The area a list of loops covers when one inside another is a hole. */
export function loopsArea(loops: readonly (readonly Readonly<Point>[])[]): number {
  return loops.reduce((sum, loop, i) => {
    const holes = loops.filter((other, k) => k !== i && insideLoop(other as Point[], loop[0][0], loop[0][1])).length;
    return sum + (holes % 2 ? -1 : 1) * Math.abs(area2(loop)) * 0.5;
  }, 0);
}

/** The outline of a closed shape on the page as a loop of points, or null for a part that has none. */
export function shapeOutline(part: IllustrationPart): Point[] | null {
  if (part.type !== 'shape') return null;
  const p = part.params;
  let local: Point[];
  if (p.shape === 'path') {
    const runs = pathRuns(p.commands, 16);
    if (runs.length !== 1 || !runs[0].closed) return null;
    local = runs[0].points;
  } else {
    const line = partLine(part);
    if (!line || !line.closed || !line.pieces.length) return null;
    local = line.straight ? line.pieces.map((piece) => piece[0]) : walkLine(line, 0.2).map((w) => w.point);
  }
  const loop: Point[] = [];
  for (const q of local) if (!loop.length || !same(loop[loop.length - 1], q)) loop.push(partToPage(part.place, q));
  if (loop.length > 1 && same(loop[0], loop[loop.length - 1])) loop.pop();
  return loop.length >= 3 ? loop : null;
}

/**
 * A closed shape as its loops on the page: one for a rectangle, an ellipse, a closed line or curve; every
 * closed stretch of a free outline. Null for a part that has none. Open stretches of a free outline (a line
 * drawn inside it) are left out.
 */
export function shapeRegion(part: IllustrationPart): Point[][] | null {
  if (part.type !== 'shape') return null;
  const p = part.params;
  let locals: Point[][];
  if (p.shape === 'path') locals = pathRuns(p.commands, 16).filter((r) => r.closed).map((r) => r.points);
  else {
    const line = partLine(part);
    if (!line || !line.closed || !line.pieces.length) return null;
    locals = [line.straight ? line.pieces.map((piece) => piece[0]) : walkLine(line, 0.2).map((w) => w.point)];
  }
  const loops: Point[][] = [];
  for (const local of locals) {
    const loop: Point[] = [];
    for (const q of local) if (!loop.length || !same(loop[loop.length - 1], q)) loop.push(partToPage(part.place, q));
    if (loop.length > 1 && same(loop[0], loop[loop.length - 1])) loop.pop();
    if (loop.length >= 3) loops.push(loop);
  }
  return loops.length ? loops : null;
}

interface Chain {
  points: Point[];
  from: number;
  to: number;
  inside: boolean;
}
/** Thrown inside when two outlines touch without crossing; the caller moves one a hair and tries again. */
class Touching extends Error {}

/** One outline cut where it crosses the other: its stretches from crossing to crossing, each inside the other or outside. */
function chains(loop: readonly Point[], cuts: { t: number; id: number; at: Point }[][], other: Region): Chain[] {
  const walk: { at: Point; id: number }[] = [];
  loop.forEach((p, i) => {
    walk.push({ at: p, id: -1 });
    for (const c of [...cuts[i]].sort((a, b) => a.t - b.t)) walk.push({ at: c.at, id: c.id });
  });
  const first = walk.findIndex((w) => w.id >= 0);
  const out: Chain[] = [];
  let current: Chain | null = null;
  for (let k = 0; k <= walk.length; k++) {
    const w = walk[(first + k) % walk.length];
    if (current) current.points.push(w.at);
    if (w.id < 0) continue;
    if (current) {
      current.to = w.id;
      const middle = current.points.length > 2 ? current.points[Math.floor(current.points.length / 2)] : ([(current.points[0][0] + current.points[1][0]) / 2, (current.points[0][1] + current.points[1][1]) / 2] as Point);
      current.inside = inRegion(other, middle[0], middle[1]);
      out.push(current);
    }
    current = k < walk.length ? { points: [w.at], from: w.id, to: -1, inside: false } : null;
  }
  return out;
}

function combineOnce(A: Region, B: Region, how: 'join' | 'cut' | 'overlap'): Point[][] {
  const EPS = 1e-9;
  type Cut = { t: number; id: number; at: Point };
  const cutsA: Cut[][][] = A.map((a) => a.map(() => []));
  const cutsB: Cut[][][] = B.map((b) => b.map(() => []));
  let ids = 0;
  A.forEach((a, ia) =>
    B.forEach((b, ib) => {
      for (let i = 0; i < a.length; i++) {
        const [a0, a1] = [a[i], a[(i + 1) % a.length]];
        const [ax, ay] = [a1[0] - a0[0], a1[1] - a0[1]];
        const [lowX, highX, lowY, highY] = [Math.min(a0[0], a1[0]) - EPS, Math.max(a0[0], a1[0]) + EPS, Math.min(a0[1], a1[1]) - EPS, Math.max(a0[1], a1[1]) + EPS];
        for (let j = 0; j < b.length; j++) {
          const [b0, b1] = [b[j], b[(j + 1) % b.length]];
          if (Math.max(b0[0], b1[0]) < lowX || Math.min(b0[0], b1[0]) > highX || Math.max(b0[1], b1[1]) < lowY || Math.min(b0[1], b1[1]) > highY) continue;
          const [bx, by] = [b1[0] - b0[0], b1[1] - b0[1]];
          const d = ax * by - ay * bx;
          const [wx, wy] = [b0[0] - a0[0], b0[1] - a0[1]];
          if (Math.abs(d) < 1e-12 * (Math.hypot(ax, ay) * Math.hypot(bx, by) + 1e-12)) {
            // side by side: they touch if they lie on one line and share a stretch (their boxes do, as tested above)
            if (Math.abs(wx * ay - wy * ax) < 1e-9 * (Math.hypot(ax, ay) + 1e-12)) throw new Touching();
            continue;
          }
          const t = (wx * by - wy * bx) / d;
          const u = (wx * ay - wy * ax) / d;
          if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) continue;
          // a corner of one exactly on the other
          if (t < EPS || t > 1 - EPS || u < EPS || u > 1 - EPS) throw new Touching();
          const at: Point = [a0[0] + ax * t, a0[1] + ay * t];
          cutsA[ia][i].push({ t, id: ids, at });
          cutsB[ib][j].push({ t: u, id: ids, at });
          ids++;
        }
      }
    }),
  );
  if (ids % 2) throw new Touching();
  // a loop that crosses nothing is kept whole or not at all; one that crosses is kept in stretches
  const whole: Point[][] = [];
  const kept: Chain[] = [];
  A.forEach((a, ia) => {
    if (cutsA[ia].some((c) => c.length)) kept.push(...chains(a, cutsA[ia], B).filter((c) => c.inside === (how === 'overlap')));
    else if (inRegion(B, a[0][0], a[0][1]) === (how === 'overlap')) whole.push([...a]);
  });
  B.forEach((b, ib) => {
    if (cutsB[ib].some((c) => c.length)) kept.push(...chains(b, cutsB[ib], A).filter((c) => c.inside === (how !== 'join')));
    else if (inRegion(A, b[0][0], b[0][1]) === (how !== 'join')) whole.push([...b]);
  });
  if (!ids) return whole;
  const loops: Point[][] = [];
  const used = new Set<Chain>();
  for (const start of kept) {
    if (used.has(start)) continue;
    used.add(start);
    const loop = [...start.points];
    let at = start.to;
    while (at !== start.from) {
      const next = kept.find((c) => !used.has(c) && (c.from === at || c.to === at));
      // an end that nothing goes on from: the outlines touch somewhere
      if (!next) throw new Touching();
      used.add(next);
      const forward = next.from === at;
      loop.push(...(forward ? next.points : [...next.points].reverse()).slice(1));
      at = forward ? next.to : next.from;
    }
    loop.pop();
    loops.push(loop);
  }
  return [...whole, ...loops];
}

/**
 * Two outlines combined: `join` what either covers, `cut` the first without the second, `overlap` what both
 * cover. Each result is a loop of points; a loop inside another is a hole. Outlines that touch along a side or
 * at a corner are moved by a ten-thousandth of a mm, so that they join without a seam and cut without a rest.
 */
export function combineOutlines(first: readonly Point[], second: readonly Point[], how: 'join' | 'cut' | 'overlap'): Point[][] {
  return combineRegions([first], [second], how);
}

/**
 * A loop on a grid of a thousandth of a mm, without the traces that moving a shape aside by a hair leaves (see
 * `combineRegions`): points that fall together, and spikes that go out and come back along the same line.
 * Empty when nothing is left of it.
 */
function tidied(loop: readonly Readonly<Point>[]): Point[] {
  const near = (a: Readonly<Point>, b: Readonly<Point>): boolean => Math.hypot(a[0] - b[0], a[1] - b[1]) <= 1.5e-3;
  const pts: Point[] = [];
  for (const [x, y] of loop) {
    const q: Point = [round3(x), round3(y)];
    if (!pts.length || !near(pts[pts.length - 1], q)) pts.push(q);
  }
  while (pts.length > 1 && near(pts[0], pts[pts.length - 1])) pts.pop();
  for (let i = 0; pts.length >= 3 && i < pts.length; ) {
    const n = pts.length;
    const [a, b, c] = [pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]];
    const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]];
    // out and back: the way turns round, and the shorter of the two legs ends within a few thousandths of a mm of the other
    const spike = near(a, c) || (ux * vx + uy * vy < 0 && Math.abs(ux * vy - uy * vx) <= 2.5e-3 * Math.max(Math.hypot(ux, uy), Math.hypot(vx, vy)));
    if (!spike) {
      i++;
      continue;
    }
    pts.splice(i, 1);
    // what was before and after it may now fall together, or make a spike of their own
    if (pts.length > 1 && near(pts[(i + pts.length - 1) % pts.length], pts[i % pts.length])) pts.splice(i % pts.length, 1);
    i = Math.max(0, i - 2);
  }
  return pts.length >= 3 ? pts : [];
}

/**
 * As `combineOutlines`, for shapes of several loops: shapes with holes, and shapes in pieces. Outlines that
 * touch along a line (two rectangles side by side, or of one height) cannot be told apart there, so the second
 * is moved aside by less than a thousandth of a mm and tried again; what that leaves is tidied away.
 */
export function combineRegions(first: Region, second: Region, how: 'join' | 'cut' | 'overlap'): Point[][] {
  const middle = (region: Region): Point => {
    const all = region.flat();
    return [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length];
  };
  const [ca, cb] = [middle(first), middle(second)];
  let [dx, dy] = [ca[0] - cb[0], ca[1] - cb[1]];
  const far = Math.hypot(dx, dy);
  [dx, dy] = far > 1e-9 ? [dx / far, dy / far] : [0.8, 0.6];
  // toward the first to join or to overlap, away from it to cut out of it
  const way = how === 'cut' ? -1 : 1;
  for (let attempt = 0; attempt < 6; attempt++) {
    const by = attempt * 1e-4 * way;
    // each further try also a little to the side, for outlines that touch in more than one way
    const [sx, sy] = [dx * by - dy * by * 0.37 * (attempt > 1 ? attempt - 1 : 0), dy * by + dx * by * 0.37 * (attempt > 1 ? attempt - 1 : 0)];
    try {
      const loops = combineOnce(first, attempt ? second.map((loop) => loop.map(([x, y]): Point => [x + sx, y + sy])) : second, how);
      // outlines that did not touch are given as they are; moved aside, what the move left is tidied away
      return attempt ? loops.map(tidied).filter((loop) => loop.length >= 3 && Math.abs(area2(loop)) > 2e-4) : loops.filter((loop) => loop.length >= 3 && Math.abs(area2(loop)) > 2e-6);
    } catch (problem) {
      if (!(problem instanceof Touching)) throw problem;
    }
  }
  throw new Error('These two shapes could not be combined');
}

/** Whether a part is a closed shape that can be combined with another. */
export const canCombine = (part: IllustrationPart): boolean => shapeRegion(part) !== null;

/** Loops on the page as the settings of a free outline about the middle of their box. */
function outlineOf(loops: readonly (readonly Point[])[]): { place: { xMm: number; yMm: number }; commands: PartPathCommand[] } {
  const all = loops.flat();
  const [x0, x1, y0, y1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const [mx, my] = [round3((x0 + x1) / 2), round3((y0 + y1) / 2)];
  const commands: PartPathCommand[] = [];
  for (const loop of loops) {
    const points: Point[] = [];
    for (const [x, y] of loop) {
      const q: Point = [round3(x - mx), round3(y - my)];
      if (!points.length || !same(points[points.length - 1], q)) points.push(q);
    }
    if (points.length > 1 && same(points[0], points[points.length - 1])) points.pop();
    if (points.length < 3) continue;
    points.forEach((q, i) => commands.push({ op: i ? 'L' : 'M', x: q[0], y: q[1] }));
    commands.push({ op: 'Z' });
  }
  return { place: { xMm: mx, yMm: my }, commands };
}

const CLOSED_ONLY = 'Only closed shapes can be combined: rectangles, ellipses, ready shapes, closed lines and curves';
/** The shapes of a drawing by their ids, each with its loops. */
function regionsOf(ws: SigCurveWorkspace, illustrationId: string, ids: readonly string[]): { d: NonNullable<ReturnType<typeof findIllustration>>; parts: IllustrationPart[]; regions: Point[][][] } {
  const d = findIllustration(ws, illustrationId);
  const parts = ids.map((id) => d?.parts.find((p) => p.id === id));
  if (!d || parts.some((p) => !p) || new Set(ids).size !== ids.length) throw new Error('Two shapes are needed');
  const regions = (parts as IllustrationPart[]).map(shapeRegion);
  if (regions.some((r) => !r)) throw new Error(CLOSED_ONLY);
  return { d, parts: parts as IllustrationPart[], regions: regions as Point[][][] };
}
/** A free outline put where a part was among the parts of a drawing, in place of parts that go. */
function replaced(ws: SigCurveWorkspace, illustrationId: string, gone: readonly IllustrationPart[], made: Parameters<typeof addDrawnPart>[2][]): { workspace: SigCurveWorkspace; partIds: string[] } {
  const d = findIllustration(ws, illustrationId)!;
  const first = gone[0];
  const at = d.parts.indexOf(first) - gone.slice(1).filter((p) => d.parts.indexOf(p) < d.parts.indexOf(first)).length;
  let next = ws;
  for (const p of [...gone].reverse()) next = removePart(next, illustrationId, p.id);
  const partIds: string[] = [];
  made.forEach((part, n) => {
    const added = addDrawnPart(next, illustrationId, part);
    next = added.workspace;
    partIds.push(added.partId);
    // back to where the first shape was among the parts
    for (let k = findIllustration(next, illustrationId)!.parts.length - 1; k > at + n; k--) next = orderPart(next, illustrationId, added.partId, 'backward');
  });
  return { workspace: next, partIds };
}

/**
 * Closed shapes of a drawing combined into one free outline, which takes the place of the first in the order
 * of the parts and its look. The shapes go; what was attached to them stays where it is. `join`: what any of
 * them covers. `cut`: the first without the others. `overlap`: what all cover. `exclude`: what an odd number
 * of them cover (of two: either, but not both).
 */
export function combineParts(ws: SigCurveWorkspace, illustrationId: string, ids: readonly string[], how: CombineHow): { workspace: SigCurveWorkspace; partId: string } {
  if (ids.length < 2) throw new Error('Two shapes are needed');
  const { parts, regions } = regionsOf(ws, illustrationId, ids);
  let loops: Point[][];
  if (how === 'exclude') {
    // what one has and the other has not, from both sides: outlines that do not cross, so the result can be combined again
    loops = regions[0];
    for (let k = 1; k < regions.length; k++) loops = loops.length ? [...combineRegions(loops, regions[k], 'cut'), ...combineRegions(regions[k], loops, 'cut')] : regions[k];
  } else {
    loops = regions[0];
    for (let k = 1; k < regions.length && loops.length; k++) loops = combineRegions(loops, regions[k], how);
  }
  const nothing = how === 'overlap' ? (ids.length === 2 ? 'The two shapes do not overlap' : 'The shapes do not all overlap') : how === 'exclude' ? 'Nothing is left: the shapes cover the same' : 'Nothing is left of the first shape';
  if (!loops.length) throw new Error(nothing);
  const { place, commands } = outlineOf(loops);
  if (!commands.length) throw new Error(nothing);
  const style = lookOf(parts[0] as ShapePart);
  const out = replaced(ws, illustrationId, parts, [{ type: 'shape', name: COMBINE_NAMES[how].part, place, params: { shape: 'path', commands, evenOdd: true }, ...(style ? { style } : {}) }]);
  return { workspace: out.workspace, partId: out.partIds[0] };
}

/** The line of a shape that has none set, in the color of the text of a figure. */
const USUAL_LINE = '#111114';
/**
 * The look of a shape for the outline made from it. A rectangle or an oval is drawn with a line unless told
 * otherwise, a free outline without one: what the first shows by itself is written down for the second.
 */
function lookOf(shape: ShapePart): ShapePart['style'] {
  return shape.params.shape === 'path' || shape.style?.stroke !== undefined ? shape.style : { ...shape.style, stroke: USUAL_LINE };
}

/** Two closed shapes combined: see `combineParts`. */
export function combineShapes(ws: SigCurveWorkspace, illustrationId: string, firstId: string, secondId: string, how: CombineHow): { workspace: SigCurveWorkspace; partId: string } {
  return combineParts(ws, illustrationId, [firstId, secondId], how);
}

/**
 * Two closed shapes that overlap, divided into their pieces: the first without the second, what both cover,
 * and the second without the first. Each piece is a shape of its own; the pieces of the first shape and the
 * overlap have the look of the first, the piece of the second has its own.
 */
export function divideShapes(ws: SigCurveWorkspace, illustrationId: string, firstId: string, secondId: string): { workspace: SigCurveWorkspace; partIds: string[] } {
  const { parts, regions } = regionsOf(ws, illustrationId, [firstId, secondId]);
  const [a, b] = regions;
  const overlap = combineRegions(a, b, 'overlap');
  if (!overlap.length) throw new Error('The two shapes do not overlap');
  const [first, second] = parts as ShapePart[];
  const pieces: { loops: Point[][]; name: string; style: ShapePart['style'] }[] = [
    { loops: combineRegions(a, b, 'cut'), name: `${first.name}, piece`, style: lookOf(first) },
    { loops: overlap, name: 'Overlap', style: lookOf(first) },
    { loops: combineRegions(b, a, 'cut'), name: `${second.name}, piece`, style: lookOf(second) },
  ];
  const made = pieces
    .map((piece) => ({ ...piece, ...outlineOf(piece.loops) }))
    .filter((piece) => piece.commands.length)
    .map((piece): Parameters<typeof addDrawnPart>[2] => ({ type: 'shape', name: piece.name, place: piece.place, params: { shape: 'path', commands: piece.commands, evenOdd: true }, ...(piece.style ? { style: piece.style } : {}) }));
  return replaced(ws, illustrationId, parts, made);
}

/**
 * The outline around closed shapes as a line of its own, on top of the drawing: one line around shapes that
 * overlap, without what lies inside. The shapes stay as they are. It has a line and no fill.
 */
export function outlineShapes(ws: SigCurveWorkspace, illustrationId: string, ids: readonly string[]): { workspace: SigCurveWorkspace; partId: string } {
  if (!ids.length) throw new Error('Select a closed shape');
  const { parts, regions } = regionsOf(ws, illustrationId, ids);
  let loops: Point[][] = regions[0];
  for (let k = 1; k < regions.length; k++) loops = combineRegions(loops, regions[k], 'join');
  // only what is outermost: a hole is a loop inside another
  const outer = loops.filter((loop, i) => !loops.some((other, k) => k !== i && insideLoop(other as Point[], loop[0][0], loop[0][1])));
  const { place, commands } = outlineOf(outer);
  if (!commands.length) throw new Error('These shapes have no outline');
  const like = (parts[0] as ShapePart).style;
  const stroke = like?.stroke && like.stroke !== 'none' ? like.stroke : USUAL_LINE;
  const added = addDrawnPart(ws, illustrationId, { type: 'shape', name: 'Outline', place, params: { shape: 'path', commands, evenOdd: true }, style: { fill: 'none', stroke, ...(like?.strokeWidthPt ? { strokeWidthPt: like.strokeWidthPt } : {}) } });
  return { workspace: added.workspace, partId: added.partId };
}
