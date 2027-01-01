/**
 * Editing the outline of a shape point by point: points are moved, added and taken away, each is a sharp corner
 * or smooth, its handles bend the sides beside it, and corners are rounded. It works on every shape: a rectangle
 * or an ellipse becomes a shape through points when it is first changed, a free outline stays one.
 *
 *     const runs = outlineOf(part)!;                                   // in the frame of the part, mm
 *     ws = withOutline(ws, illustrationId, part.id, moveOutlinePoint(runs, { run: 0, node: 2 }, [4, 1]));
 *
 * Every function here takes stretches of an outline and returns new ones; `withOutline` stores them.
 */
import type { IllustrationPart, PartPoint, PointHandles, ShapePart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import { boxLine, lineRun, lineThrough, outlineSides, ovalLine, partBox, partToPage, pathOfRuns, pieceAt, runsOfPath, splitPiece, type OutlineNode, type OutlineRun, type Piece, type Point } from './part-geometry.js';
import { partOf, withChangedPart } from './project.js';

/** Which point of an outline: the stretch it is on, and its number there. */
export interface OutlineRef {
  run: number;
  node: number;
}
/** More points than this are not offered one by one. */
export const MOST_OUTLINE_POINTS = 400;

const copy = (runs: readonly OutlineRun[]): OutlineRun[] => runs.map((r) => ({ closed: r.closed, nodes: r.nodes.map((n) => ({ ...n })) }));
const nodeAt = (runs: readonly OutlineRun[], ref: OutlineRef): OutlineNode | undefined => runs[ref.run]?.nodes[ref.node];
const length = (v: Readonly<Point>): number => Math.hypot(v[0], v[1]);
const neighbors = (run: OutlineRun, i: number): [OutlineNode | undefined, OutlineNode | undefined] => {
  const n = run.nodes.length;
  return run.closed ? [run.nodes[(i - 1 + n) % n], run.nodes[(i + 1) % n]] : [run.nodes[i - 1], run.nodes[i + 1]];
};
export const outlinePointCount = (runs: readonly OutlineRun[]): number => runs.reduce((sum, r) => sum + r.nodes.length, 0);

/** The outline of a shape by its points, in the frame of the part; null for any other part. */
export function outlineOf(part: IllustrationPart): OutlineRun[] | null {
  if (part.type !== 'shape') return null;
  const p = part.params;
  if (p.shape === 'path') return p.byHand ? runsOfPath(p.commands) : runsOfPath(p.commands).map(withFewerPoints);
  if (p.shape === 'line' || p.shape === 'curve') return [lineRun(p)];
  if (p.shape === 'rect') {
    const corners = boxLine(p.widthMm, p.heightMm).pieces.map((piece): OutlineNode => ({ at: piece[0], ...(p.cornerMm ? { roundMm: p.cornerMm } : {}) }));
    return [{ closed: true, nodes: corners }];
  }
  return [runOfPieces(ovalLine(p.widthMm, p.heightMm).pieces, true)];
}
function runOfPieces(pieces: readonly Piece[], closed: boolean): OutlineRun {
  const nodes: OutlineNode[] = pieces.map((p) => ({ at: [p[0][0], p[0][1]] }));
  if (!closed) nodes.push({ at: [pieces[pieces.length - 1]![3][0], pieces[pieces.length - 1]![3][1]] });
  pieces.forEach((p, i) => {
    nodes[i]!.out = [p[1][0] - p[0][0], p[1][1] - p[0][1]];
    nodes[(i + 1) % nodes.length]!.in = [p[2][0] - p[3][0], p[2][1] - p[3][1]];
  });
  return { nodes, closed };
}

/** Stores a changed outline. What was not moved stays where it is on the page; what rides on the shape follows it. */
export function withOutline(ws: SigCurveWorkspace, illustrationId: string, partId: string, runs: readonly OutlineRun[]): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  if (part.type !== 'shape' || !runs.length) return ws;
  const { params: was, ...rest } = part;
  const made = (from: readonly OutlineRun[]): ShapePart => {
    if (was.shape === 'path') return { ...rest, params: { ...was, commands: pathOfRuns(from), byHand: true } };
    const { nodes, closed } = from[0]!;
    const point = (p: Readonly<Point>): PartPoint => [round3(p[0]), round3(p[1])];
    const handles = nodes.map((n): PointHandles | null => (n.in || n.out ? { ...(n.in ? { in: point(n.in) } : {}), ...(n.out ? { out: point(n.out) } : {}) } : null));
    return {
      ...rest,
      params: {
        shape: 'line',
        points: nodes.map((n) => point(n.at)),
        ...(closed ? { closed: true } : {}),
        ...(handles.some(Boolean) ? { handles } : {}),
        ...(nodes.some((n) => (n.roundMm ?? 0) > 0) ? { roundMm: nodes.map((n) => round3(n.roundMm ?? 0)) } : {}),
      },
    };
  };
  // the place of a part is the middle of its box, which it turns about
  const b = partBox(made(runs));
  const [mx, my] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const next = made(runs.map((r) => ({ closed: r.closed, nodes: r.nodes.map((n) => ({ ...n, at: [n.at[0] - mx, n.at[1] - my] as PartPoint })) })));
  const middle = partToPage(part.place, [mx, my]);
  return withChangedPart(ws, illustrationId, { ...next, place: { ...part.place, xMm: round3(middle[0]), yMm: round3(middle[1]) } });
}

// ---- one point ---------------------------------------------------------------------------------------------

/** Whether the line runs smoothly through a point: both its handles lie on one line. */
export function isSmoothPoint(node: OutlineNode): boolean {
  if (!node.in || !node.out) return false;
  const [a, b] = [length(node.in), length(node.out)];
  return a > 1e-6 && b > 1e-6 && (node.in[0] * node.out[0] + node.in[1] * node.out[1]) / (a * b) < -0.9994;
}
export function moveOutlinePoint(runs: readonly OutlineRun[], ref: OutlineRef, to: Readonly<Point>): OutlineRun[] {
  const out = copy(runs);
  const node = nodeAt(out, ref);
  if (node) node.at = [to[0], to[1]];
  return out;
}
/** The handle laid straight across from the other one of a smooth point, at the length it has. */
const across = (from: Readonly<Point>, was: Readonly<Point>): PartPoint => {
  const k = length(was) / (length(from) || 1);
  return [-from[0] * k, -from[1] * k];
};
/** Moves the end of a handle. The other handle of a smooth point turns with it, unless the two are to be taken `apart`, which makes a corner of two curves. */
export function moveOutlineHandle(runs: readonly OutlineRun[], ref: OutlineRef, side: 'in' | 'out', to: Readonly<Point>, apart = false): OutlineRun[] {
  const out = copy(runs);
  const node = nodeAt(out, ref);
  if (!node) return out;
  const smooth = isSmoothPoint(node);
  const v: PartPoint = [to[0] - node.at[0], to[1] - node.at[1]];
  const other = side === 'in' ? 'out' : 'in';
  // pushed back into its point, a handle is gone
  if (length(v) < 0.05) {
    delete node[side];
    return out;
  }
  node[side] = v;
  if (smooth && !apart) node[other] = across(v, node[other]!);
  return out;
}
/** Bends the side that begins at a point so that it runs through a place (`t`: where along it, 0 to 1). Smooth points at its ends stay smooth. */
export function bendOutlineSide(runs: readonly OutlineRun[], ref: OutlineRef, to: Readonly<Point>, t = 0.5): OutlineRun[] {
  const out = copy(runs);
  const run = out[ref.run];
  const piece = run && outlineSides(run)[ref.node];
  if (!run || !piece) return out;
  const [a, b] = [run.nodes[ref.node]!, run.nodes[(ref.node + 1) % run.nodes.length]!];
  const [smoothA, smoothB] = [isSmoothPoint(a), isSmoothPoint(b)];
  const at = pieceAt(piece, t);
  const k = 1 / (3 * t * (1 - t));
  const by: Point = [(to[0] - at[0]) * k, (to[1] - at[1]) * k];
  a.out = [piece[1][0] - a.at[0] + by[0], piece[1][1] - a.at[1] + by[1]];
  b.in = [piece[2][0] - b.at[0] + by[0], piece[2][1] - b.at[1] + by[1]];
  if (smoothA && a.in) a.in = across(a.out, a.in);
  if (smoothB && b.out) b.out = across(b.in, b.out);
  return out;
}

/** The place of an outline nearest to a point: the side it is on (named by the point it begins at), where along it, and how far away. */
export function nearestOnOutline(runs: readonly OutlineRun[], point: Readonly<Point>): { ref: OutlineRef; t: number; distance: number } | null {
  let best: { ref: OutlineRef; t: number; distance: number } | null = null;
  runs.forEach((r, run) =>
    outlineSides(r).forEach((piece, node) => {
      for (let k = 0; k <= 64; k++) {
        const p = pieceAt(piece, k / 64);
        const distance = Math.hypot(p[0] - point[0], p[1] - point[1]);
        if (!best || distance < best.distance) best = { ref: { run, node }, t: k / 64, distance };
      }
    }),
  );
  return best;
}
/** A new point on the outline at the place nearest to a point. The outline keeps its course. */
export function addOutlinePoint(runs: readonly OutlineRun[], point: Readonly<Point>): { runs: OutlineRun[]; ref: OutlineRef } | null {
  const near = nearestOnOutline(runs, point);
  if (!near) return null;
  const out = copy(runs);
  const run = out[near.ref.run]!;
  const [a, b] = [run.nodes[near.ref.node]!, run.nodes[(near.ref.node + 1) % run.nodes.length]!];
  const piece = outlineSides(run)[near.ref.node]!;
  // never on a point that is there
  const [first, second] = splitPiece(piece, Math.max(0.03, Math.min(0.97, near.t)));
  const made: OutlineNode = { at: [second[0][0], second[0][1]] };
  if (a.out || b.in) {
    a.out = [first[1][0] - first[0][0], first[1][1] - first[0][1]];
    made.in = [first[2][0] - first[3][0], first[2][1] - first[3][1]];
    made.out = [second[1][0] - second[0][0], second[1][1] - second[0][1]];
    b.in = [second[2][0] - second[3][0], second[2][1] - second[3][1]];
  }
  const node = near.ref.node + 1;
  run.nodes.splice(node, 0, made);
  return { runs: out, ref: { run: near.ref.run, node } };
}
/** Takes a point away. A closed stretch keeps three points and an open one two; of an outline with holes, a stretch with no more than that goes as a whole. */
export function removeOutlinePoint(runs: readonly OutlineRun[], ref: OutlineRef): OutlineRun[] {
  const run = runs[ref.run];
  if (!run || !nodeAt(runs, ref)) return copy(runs);
  if (run.nodes.length <= (run.closed ? 3 : 2)) {
    if (runs.length > 1) return copy(runs.filter((r) => r !== run));
    throw new Error(run.closed ? 'A closed shape needs at least three points' : 'A line needs at least two points');
  }
  const out = copy(runs);
  out[ref.run]!.nodes.splice(ref.node, 1);
  return out;
}

const eachOf = (runs: OutlineRun[], ref: OutlineRef | null, change: (node: OutlineNode, run: OutlineRun, i: number) => void): OutlineRun[] => {
  if (ref) {
    const node = nodeAt(runs, ref);
    if (node) change(node, runs[ref.run]!, ref.node);
  } else for (const run of runs) run.nodes.forEach((node, i) => change(node, run, i));
  return runs;
};
/** Makes a point (or with null every point) a sharp corner without handles, or smooth: one curve runs through it. */
export function setOutlineKind(runs: readonly OutlineRun[], ref: OutlineRef | null, kind: 'corner' | 'smooth'): OutlineRun[] {
  return eachOf(copy(runs), ref, (node, run, i) => {
    if (kind === 'corner') {
      delete node.in;
      delete node.out;
      return;
    }
    const [before, after] = neighbors(run, i);
    // the ends of an open line have one side each: nothing runs through them
    if (!before || !after) return;
    const [out] = lineThrough([before.at, node.at, after.at], true).pieces.slice(1);
    const [into] = lineThrough([before.at, node.at, after.at], true).pieces;
    if (!out || !into) return;
    node.in = [into[2][0] - into[3][0], into[2][1] - into[3][1]];
    node.out = [out[1][0] - out[0][0], out[1][1] - out[0][1]];
    delete node.roundMm;
  });
}
/** Rounds a corner (or with null every corner) by a radius, mm; 0 makes it sharp again. A smooth point has no corner. */
export function setOutlineRound(runs: readonly OutlineRun[], ref: OutlineRef | null, mm: number): OutlineRun[] {
  return eachOf(copy(runs), ref, (node, run, i) => {
    const [before, after] = neighbors(run, i);
    if (mm > 0 && before && after && !isSmoothPoint(node)) node.roundMm = round3(mm);
    else delete node.roundMm;
  });
}
/** The radius all corners of an outline are rounded by; null where they differ, undefined where there is no corner. */
export function outlineRound(runs: readonly OutlineRun[]): number | null | undefined {
  const all = new Set<number>();
  for (const run of runs)
    run.nodes.forEach((node, i) => {
      const [before, after] = neighbors(run, i);
      if (before && after && !isSmoothPoint(node)) all.add(node.roundMm ?? 0);
    });
  return all.size === 0 ? undefined : all.size === 1 ? [...all][0]! : null;
}

/** The angle between the two sides of a corner, degrees from 0 to 180; null where one of them is bent, and at the end of a line. */
export function outlineAngle(runs: readonly OutlineRun[], ref: OutlineRef): number | null {
  const node = nodeAt(runs, ref);
  const [before, after] = node ? neighbors(runs[ref.run]!, ref.node) : [];
  if (!node || !before || !after || node.in || node.out || before.out || after.in) return null;
  const [u, v]: [Point, Point] = [[before.at[0] - node.at[0], before.at[1] - node.at[1]], [after.at[0] - node.at[0], after.at[1] - node.at[1]]];
  const k = length(u) * length(v);
  return k > 1e-9 ? (Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1]) / k))) * 180) / Math.PI : null;
}
/**
 * Gives a corner another angle: the corner moves straight toward or away from the middle between its two
 * neighbors, which stay where they are, as the rest of the shape does.
 */
export function setOutlineAngle(runs: readonly OutlineRun[], ref: OutlineRef, degrees: number): OutlineRun[] {
  const out = copy(runs);
  if (outlineAngle(out, ref) === null) return out;
  const node = nodeAt(out, ref)!;
  const [before, after] = neighbors(out[ref.run]!, ref.node) as [OutlineNode, OutlineNode];
  const middle: Point = [(before.at[0] + after.at[0]) / 2, (before.at[1] + after.at[1]) / 2];
  const half: Point = [(after.at[0] - before.at[0]) / 2, (after.at[1] - before.at[1]) / 2];
  const c = length(half);
  if (c < 1e-6) return out;
  let way: Point = [node.at[0] - middle[0], node.at[1] - middle[1]];
  let sine = length(way) > 1e-6 ? Math.abs(way[0] * half[1] - way[1] * half[0]) / (length(way) * c) : 0;
  // on the line between its neighbors: straight out to the side
  if (sine < 0.02) [way, sine] = [[half[1], -half[0]], 1];
  const angle = (Math.max(5, Math.min(175, degrees)) * Math.PI) / 180;
  const s = sine / Math.tan(angle);
  const far = (c * (s + Math.sqrt(s * s + 1))) / length(way);
  node.at = [middle[0] + way[0] * far, middle[1] + way[1] * far];
  return out;
}

// ---- fewer points ------------------------------------------------------------------------------------------

/** How far the curves that stand for many short steps may be from them, mm: less than can be seen in print. */
const NEAR_MM = 0.02;
/** A step this short belongs to a curve that was drawn as many short steps, mm. */
const SHORT_MM = 0.6;

const minus = (a: Readonly<Point>, b: Readonly<Point>): Point => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Readonly<Point>, b: Readonly<Point>): number => a[0] * b[0] + a[1] * b[1];
const unit = (v: Readonly<Point>): Point => {
  const l = length(v) || 1;
  return [v[0] / l, v[1] / l];
};
/** One curve through a row of points, as near to them as it gets, leaving along `u` and arriving from `v`; or several, where one is not near enough. */
function fitted(points: readonly Point[], u: Point, v: Point): Piece[] {
  const [first, last] = [points[0]!, points[points.length - 1]!];
  const chord = length(minus(last, first));
  if (points.length === 2) return [[first, [first[0] + (u[0] * chord) / 3, first[1] + (u[1] * chord) / 3], [last[0] + (v[0] * chord) / 3, last[1] + (v[1] * chord) / 3], last]];
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + length(minus(points[i]!, points[i - 1]!)));
  let share = along.map((d) => d / along[along.length - 1]!);
  let worst = { at: Math.floor(points.length / 2), off: Infinity };
  for (let round = 0; round < 5; round++) {
    let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
    share.forEach((t, i) => {
      const s = 1 - t;
      const [b0, b1, b2, b3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      const [a0, a1]: [Point, Point] = [[u[0] * b1, u[1] * b1], [v[0] * b2, v[1] * b2]];
      const rest: Point = [points[i]![0] - first[0] * (b0 + b1) - last[0] * (b2 + b3), points[i]![1] - first[1] * (b0 + b1) - last[1] * (b2 + b3)];
      c00 += dot(a0, a0);
      c01 += dot(a0, a1);
      c11 += dot(a1, a1);
      x0 += dot(rest, a0);
      x1 += dot(rest, a1);
    });
    const det = c00 * c11 - c01 * c01;
    let [p, q] = Math.abs(det) > 1e-12 ? [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det] : [chord / 3, chord / 3];
    if (!(p > chord * 1e-3) || !(q > chord * 1e-3)) [p, q] = [chord / 3, chord / 3];
    const piece: Piece = [first, [first[0] + u[0] * p, first[1] + u[1] * p], [last[0] + v[0] * q, last[1] + v[1] * q], last];
    worst = { at: 0, off: -1 };
    share.forEach((t, i) => {
      const off = length(minus(pieceAt(piece, t), points[i]!));
      if (off > worst.off) worst = { at: i, off };
    });
    if (worst.off <= NEAR_MM) return [piece];
    if (worst.off > NEAR_MM * 20) break;
    // each point looks for its own nearest place on the curve, and the curve is fitted again
    share = share.map((t, i) => {
      if (i === 0 || i === share.length - 1) return t;
      const s = 1 - t;
      const d = minus(pieceAt(piece, t), points[i]!);
      const d1: Point = [0, 1].map((k) => 3 * (s * s * (piece[1][k as 0 | 1] - piece[0][k as 0 | 1]) + 2 * s * t * (piece[2][k as 0 | 1] - piece[1][k as 0 | 1]) + t * t * (piece[3][k as 0 | 1] - piece[2][k as 0 | 1]))) as Point;
      const d2: Point = [0, 1].map((k) => 6 * (s * (piece[2][k as 0 | 1] - 2 * piece[1][k as 0 | 1] + piece[0][k as 0 | 1]) + t * (piece[3][k as 0 | 1] - 2 * piece[2][k as 0 | 1] + piece[1][k as 0 | 1]))) as Point;
      const under = dot(d1, d1) + dot(d, d2);
      return Math.abs(under) > 1e-12 ? Math.max(0, Math.min(1, t - dot(d, d1) / under)) : t;
    });
  }
  const cut = Math.max(1, Math.min(points.length - 2, worst.at));
  const through = unit(minus(points[cut + 1]!, points[cut - 1]!));
  return [...fitted(points.slice(0, cut + 1), u, [-through[0], -through[1]]), ...fitted(points.slice(cut), through, v)];
}

/** A straight side is at least this long where points on it are left out, mm: a wide curve stays a curve. */
const STRAIGHT_MM = 2;
/** The points of a row without those that lie on a straight side between two others. */
function withoutPointsOnSides(P: readonly Point[], closed: boolean): Point[] {
  const n = P.length;
  const at = (i: number): Point => P[i % n]!;
  /** How far the points between two lie off the straight way from one to the other. */
  const off = (i: number, j: number): number => {
    const [a, b] = [at(i), at(j)];
    const u = unit(minus(b, a));
    let most = 0;
    for (let k = i + 1; k < j; k++) {
      const d = minus(at(k), a);
      const along = dot(d, u);
      most = Math.max(most, along < 0 ? Infinity : Math.abs(d[0] * u[1] - d[1] * u[0]));
    }
    return most;
  };
  // a closed row is gone through from a corner, so that no side is cut by where it begins
  let from = 0;
  if (closed) {
    let sharpest = -1;
    for (let i = 0; i < n; i++) {
      const [a, b] = [unit(minus(at(i), at(i + n - 1))), unit(minus(at(i + 1), at(i)))];
      const turn = 1 - dot(a, b);
      if (turn > sharpest) [sharpest, from] = [turn, i];
    }
  }
  const end = closed ? from + n : n - 1;
  const gone = new Set<number>();
  for (let i = from; i < end; ) {
    let j = i + 1;
    while (j < end && off(i, j + 1) <= 0.002) j++;
    if (j > i + 1 && length(minus(at(j), at(i))) >= STRAIGHT_MM) for (let k = i + 1; k < j; k++) gone.add(k % n);
    else j = i + 1;
    i = j;
  }
  return P.filter((_, i) => !gone.has(i));
}

/**
 * A stretch that was drawn as many short straight steps, as combining shapes leaves it, by few points and
 * curves that lie on it: its corners and the ends of its long sides stay points. Any other stretch as it is.
 */
export function withFewerPoints(run: OutlineRun): OutlineRun {
  const { nodes, closed } = run;
  if (nodes.length < 16 || nodes.some((a) => a.in || a.out || a.roundMm)) return run;
  const P = withoutPointsOnSides(nodes.map((a): Point => [a.at[0], a.at[1]]), closed);
  const n = P.length;
  const few = n < nodes.length ? { closed, nodes: P.map((at): OutlineNode => ({ at })) } : run;
  const step = (i: number): Point => minus(P[(i + 1) % n]!, P[i % n]!);
  const long = (i: number): boolean => length(step(i)) > SHORT_MM;
  const sides = closed ? n : n - 1;
  if (Array.from({ length: sides }, (_, i) => i).filter((i) => !long(i)).length < 6) return few;
  const turn = (i: number): number => {
    const [a, b] = [unit(step((i - 1 + n) % n)), unit(step(i))];
    return Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  };
  const ends = P.map((_, i) => i).filter((i) => (!closed && (i === 0 || i === n - 1)) || turn(i) > 0.5 || long((i - 1 + n) % n) || long(i));
  // a round outline without a corner begins where it began
  const stops = ends.length ? ends : [0];
  const pieces: Piece[] = [];
  const straight: boolean[] = [];
  const last = closed ? stops.length : stops.length - 1;
  for (let k = 0; k < last; k++) {
    const from = stops[k]!;
    const to = k + 1 < stops.length ? stops[k + 1]! : stops[0]! + n;
    const row = Array.from({ length: to - from + 1 }, (_, i) => P[(from + i) % n]!);
    if (row.length === 2) {
      pieces.push([row[0]!, row[0]!, row[1]!, row[1]!]);
      straight.push(true);
      continue;
    }
    // beside a long side that runs on into the curve, the curve leaves the way that side comes
    const smoothEnd = (i: number): boolean => (closed || (i > 0 && i < n - 1)) && turn(i % n) < 0.35;
    const ahead = (i: number): Point => unit(step(i % n));
    const wayAt = (i: number, side: 'leave' | 'arrive'): Point => {
      const j = i % n;
      if (smoothEnd(j)) {
        const [a, b] = [(j - 1 + n) % n, j];
        if (long(a)) return ahead(a);
        if (long(b)) return ahead(b);
        return unit(minus(P[(j + 1) % n]!, P[(j - 1 + n) % n]!));
      }
      // at a corner: the way of the first steps, a little turned on, as a curve that bends at once leaves
      const [s, t] = side === 'leave' ? [ahead(j), ahead((j + 1) % n)] : [ahead((j - 1 + n) % n), ahead((j - 2 + n) % n)];
      return unit([1.5 * s[0] - 0.5 * t[0], 1.5 * s[1] - 0.5 * t[1]]);
    };
    const [u, v] = [wayAt(from, 'leave'), wayAt(to, 'arrive')];
    for (const piece of fitted(row, u, [-v[0], -v[1]])) {
      pieces.push(piece);
      straight.push(false);
    }
  }
  const out = runOfPieces(pieces, closed);
  const m = out.nodes.length;
  straight.forEach((s, i) => {
    if (!s) return;
    delete out.nodes[i]!.out;
    delete out.nodes[(i + 1) % m]!.in;
  });
  return m < n ? out : few;
}
