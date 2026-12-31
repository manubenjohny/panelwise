/**
 * Combining two closed shapes into one: joined, one cut out of the other, or only where they overlap.
 *
 * The outlines are taken as many short straight steps (a curve in steps of 0.2 mm, which no print shows), cut
 * where they cross, and the stretches that belong to the result are put together again. The result is a free
 * outline (`shape: 'path'`), which can have holes and several pieces.
 */

import type { IllustrationPart, PartPathCommand, ShapePart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import { addDrawnPart, orderPart } from './drawing-page.js';
import { insideLoop, partLine, partToPage, pathRuns, walkLine, type Point } from './part-geometry.js';
import { findIllustration, removePart } from './project.js';

export type CombineHow = 'join' | 'cut' | 'overlap';
export const COMBINE_NAMES: Record<CombineHow, { button: string; part: string; step: string }> = {
  join: { button: 'Join', part: 'Joined shape', step: 'Joined two shapes' },
  cut: { button: 'Cut out', part: 'Cut shape', step: 'Cut one shape out of another' },
  overlap: { button: 'Overlap', part: 'Overlap', step: 'Kept the overlap of two shapes' },
};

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

interface Chain {
  points: Point[];
  from: number;
  to: number;
  inside: boolean;
}
/** Thrown inside when two outlines touch without crossing; the caller moves one a hair and tries again. */
class Touching extends Error {}

/** One outline cut where it crosses the other: its stretches from crossing to crossing, each inside the other or outside. */
function chains(loop: readonly Point[], cuts: { t: number; id: number; at: Point }[][], other: readonly Point[]): Chain[] {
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
      current.inside = insideLoop(other as Point[], middle[0], middle[1]);
      out.push(current);
    }
    current = k < walk.length ? { points: [w.at], from: w.id, to: -1, inside: false } : null;
  }
  return out;
}

function combineOnce(a: readonly Point[], b: readonly Point[], how: CombineHow): Point[][] {
  const EPS = 1e-9;
  const cutsA: { t: number; id: number; at: Point }[][] = a.map(() => []);
  const cutsB: { t: number; id: number; at: Point }[][] = b.map(() => []);
  let ids = 0;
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
      cutsA[i].push({ t, id: ids, at });
      cutsB[j].push({ t: u, id: ids, at });
      ids++;
    }
  }
  if (!ids) {
    const aInB = insideLoop(b as Point[], a[0][0], a[0][1]);
    const bInA = insideLoop(a as Point[], b[0][0], b[0][1]);
    if (how === 'join') return aInB ? [[...b]] : bInA ? [[...a]] : [[...a], [...b]];
    if (how === 'overlap') return aInB ? [[...a]] : bInA ? [[...b]] : [];
    return aInB ? [] : bInA ? [[...a], [...b]] : [[...a]];
  }
  if (ids % 2) throw new Touching();
  const kept = [...chains(a, cutsA, b).filter((c) => c.inside === (how === 'overlap')), ...chains(b, cutsB, a).filter((c) => c.inside === (how !== 'join'))];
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
  return loops;
}

/**
 * Two outlines combined: `join` what either covers, `cut` the first without the second, `overlap` what both
 * cover. Each result is a loop of points; a loop inside another is a hole. Outlines that touch along a side or
 * at a corner are moved by a ten-thousandth of a mm, so that they join without a seam and cut without a rest.
 */
export function combineOutlines(first: readonly Point[], second: readonly Point[], how: CombineHow): Point[][] {
  const middle = (loop: readonly Point[]): Point => [loop.reduce((s, p) => s + p[0], 0) / loop.length, loop.reduce((s, p) => s + p[1], 0) / loop.length];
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
      const loops = combineOnce(first, attempt ? second.map(([x, y]): Point => [x + sx, y + sy]) : second, how);
      return loops.filter((loop) => loop.length >= 3 && Math.abs(area2(loop)) > 2e-6);
    } catch (problem) {
      if (!(problem instanceof Touching)) throw problem;
    }
  }
  throw new Error('These two shapes could not be combined');
}

/** Whether a part is a closed shape that can be combined with another. */
export const canCombine = (part: IllustrationPart): boolean => shapeOutline(part) !== null;

/**
 * Two closed shapes of a drawing combined into one free outline, which takes the place of the first in the
 * order of the parts and its look. The two shapes go; what was attached to them stays where it is.
 */
export function combineShapes(ws: SigCurveWorkspace, illustrationId: string, firstId: string, secondId: string, how: CombineHow): { workspace: SigCurveWorkspace; partId: string } {
  const d = findIllustration(ws, illustrationId);
  const [first, second] = [d?.parts.find((p) => p.id === firstId), d?.parts.find((p) => p.id === secondId)];
  if (!d || !first || !second || first === second) throw new Error('Two shapes are needed');
  const [a, b] = [shapeOutline(first), shapeOutline(second)];
  if (!a || !b) throw new Error('Only closed shapes can be combined: rectangles, ellipses, closed lines and curves');
  const loops = combineOutlines(a, b, how);
  if (!loops.length) throw new Error(how === 'overlap' ? 'The two shapes do not overlap' : 'Nothing is left of the first shape');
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
  if (!commands.length) throw new Error('Nothing is left of the first shape');
  const at = d.parts.indexOf(first) - (d.parts.indexOf(second) < d.parts.indexOf(first) ? 1 : 0);
  const shape = first as ShapePart;
  let next = removePart(removePart(ws, illustrationId, secondId), illustrationId, firstId);
  const added = addDrawnPart(next, illustrationId, {
    type: 'shape',
    name: COMBINE_NAMES[how].part,
    place: { xMm: mx, yMm: my },
    params: { shape: 'path', commands, evenOdd: true },
    ...(shape.style ? { style: shape.style } : {}),
  });
  next = added.workspace;
  // back to where the first shape was among the parts
  for (let k = findIllustration(next, illustrationId)!.parts.length - 1; k > at; k--) next = orderPart(next, illustrationId, added.partId, 'backward');
  return { workspace: next, partId: added.partId };
}
