/**
 * Geometry of the parts of an illustration: where a point of a part is on the page, the box of a part, and
 * lines made of straight and curved pieces (their length, a point along them, a piece of them).
 *
 * A part has its own frame: mm to the right of and below its middle, before it is mirrored and turned.
 * `partToPage` goes from there to the page of the illustration, `pageToPart` back.
 */

import { strandBox } from './biology.js';
import { proteinOutline } from './proteins.js';
import { ptmBox, ptmReach } from './ptm.js';
import { layoutDomainMap } from './domain-map.js';
import { layoutTimeline } from './timeline.js';
import { layoutTopology } from './topology.js';
import type { ArrowPart, DrawnPart, IllustrationPart, IonPart, MembranePart, PartPathCommand, PartPlace, PartPoint, PtmPart, ShapePart } from '../schema/illustration-types.js';
import { estimateTextWidthMm } from '../scene/layout.js';
import { PT_TO_MM, type PathCommand } from '../scene/types.js';
import { QUARTER, round3 } from '../structure/draw-paths.js';

export type Point = [number, number];

/** A point of a part on the page: mirrored left to right first, then turned clockwise about the place. */
export function partToPage(place: PartPlace, [x, y]: Readonly<PartPoint>): Point {
  const a = ((place.turnDeg ?? 0) * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const fx = place.flipped ? -x : x;
  return [place.xMm + fx * c - y * s, place.yMm + fx * s + y * c];
}
/** A point of the page in the frame of a part. */
export function pageToPart(place: PartPlace, [x, y]: Readonly<Point>): PartPoint {
  const a = ((place.turnDeg ?? 0) * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  const [dx, dy] = [x - place.xMm, y - place.yMm];
  const fx = dx * c + dy * s;
  return [place.flipped ? -fx : fx, -dx * s + dy * c];
}

/** One piece of a line as a cubic curve: start, two control points, end. A straight piece has them on the line. */
export type Piece = [Point, Point, Point, Point];
export interface Line {
  pieces: Piece[];
  closed: boolean;
  /** All pieces are straight. */
  straight: boolean;
}

const mix = (a: Readonly<Point>, b: Readonly<Point>, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/**
 * The handle of a curve at b, toward c, with a before b: a third of the way the curve leaves b. The points
 * count by the square root of their distances (a centripetal curve), so that a short step beside a long one
 * neither bulges nor loops, which matters for points set by hand.
 */
function handle(a: Readonly<PartPoint>, b: Readonly<PartPoint>, c: Readonly<PartPoint>): Point {
  const [d1, d2] = [Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])), Math.sqrt(Math.hypot(c[0] - b[0], c[1] - b[1]))];
  if (d1 < 1e-9 || d2 < 1e-9) return [(c[0] - b[0]) / 3, (c[1] - b[1]) / 3];
  const along = (k: 0 | 1): number => ((b[k] - a[k]) / d1 - (c[k] - a[k]) / (d1 + d2) + (c[k] - b[k]) / d2) * (d2 / 3);
  return [along(0), along(1)];
}

/** A line through points: straight pieces, or one smooth curve that passes through every point. */
export function lineThrough(points: readonly Readonly<PartPoint>[], curved: boolean, closed = false): Line {
  const P = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const n = P.length;
  const pieces: Piece[] = [];
  if (n < 2) return { pieces, closed: false, straight: true };
  const smooth = curved && n > 2;
  const at = (i: number): Readonly<PartPoint> => (closed ? P[((i % n) + n) % n] : P[Math.max(0, Math.min(n - 1, i))]);
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    if (smooth) {
      const [out, back] = [handle(p0, p1, p2), handle(p3, p2, p1)];
      pieces.push([[p1[0], p1[1]], [p1[0] + out[0], p1[1] + out[1]], [p2[0] + back[0], p2[1] + back[1]], [p2[0], p2[1]]]);
    } else {
      pieces.push([[p1[0], p1[1]], mix(p1, p2, 1 / 3), mix(p1, p2, 2 / 3), [p2[0], p2[1]]]);
    }
  }
  return { pieces, closed, straight: !smooth };
}

/** A line of straight pieces through points with its corners rounded off, each by the radius or by as much as its two sides leave room for. */
export function roundedLine(points: readonly Readonly<PartPoint>[], radiusMm: number): Line {
  const P = points.filter((p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1]);
  const n = P.length;
  if (n < 3 || radiusMm <= 0) return lineThrough(P, false);
  const pieces: Piece[] = [];
  const straight = (a: Readonly<PartPoint>, b: Readonly<PartPoint>): void => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6) pieces.push([[a[0], a[1]], mix(a, b, 1 / 3), mix(a, b, 2 / 3), [b[0], b[1]]]);
  };
  let from: Readonly<PartPoint> = P[0];
  for (let i = 1; i < n - 1; i++) {
    const [a, b, c] = [P[i - 1], P[i], P[i + 1]];
    const [d1, d2] = [Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1])];
    const r = Math.min(radiusMm, d1 / 2, d2 / 2);
    const [before, after] = [mix(b, a, r / d1), mix(b, c, r / d2)];
    straight(from, before);
    // near enough a piece of a circle
    pieces.push([before, mix(before, b, 0.55), mix(after, b, 0.55), after]);
    from = after;
  }
  straight(from, P[n - 1]);
  return { pieces, closed: false, straight: false };
}

// ---- outlines whose points have handles and rounded corners --------------------------------------------------

/** A point of an outline: its handles, mm from the point, and the radius its corner is rounded by. Without a handle a side leaves it straight. */
export interface OutlineNode {
  at: PartPoint;
  in?: PartPoint;
  out?: PartPoint;
  roundMm?: number;
}
/** One stretch of an outline: a shape with a hole has two. */
export interface OutlineRun {
  nodes: OutlineNode[];
  closed: boolean;
}
const sideOf = (a: OutlineNode, b: OutlineNode): Piece =>
  a.out || b.in
    ? [[a.at[0], a.at[1]], [a.at[0] + (a.out?.[0] ?? 0), a.at[1] + (a.out?.[1] ?? 0)], [b.at[0] + (b.in?.[0] ?? 0), b.at[1] + (b.in?.[1] ?? 0)], [b.at[0], b.at[1]]]
    : [[a.at[0], a.at[1]], mix(a.at, b.at, 1 / 3), mix(a.at, b.at, 2 / 3), [b.at[0], b.at[1]]];
/** The sides of a stretch before its corners are rounded: side i begins at point i. */
export function outlineSides(run: OutlineRun): Piece[] {
  const n = run.nodes.length;
  return run.nodes.slice(0, run.closed ? n : n - 1).map((node, i) => sideOf(node, run.nodes[(i + 1) % n]!));
}
const unit = (x: number, y: number): Point | null => {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? [x / l, y / l] : null;
};
/** The way a side leaves one of its ends, into the side. */
export function sideDirection(p: Readonly<Piece>, end: 0 | 1): Point | null {
  const order = end === 0 ? [0, 1, 2, 3] : [3, 2, 1, 0];
  const from = p[order[0]!]!;
  for (const k of order.slice(1)) {
    const u = unit(p[k]![0] - from[0], p[k]![1] - from[1]);
    if (u) return u;
  }
  return null;
}
/** How far along a side (0 to 1) a length from its beginning reaches. */
function shareAfter(p: Readonly<Piece>, length: number): number {
  let [gone, from] = [0, p[0] as Readonly<Point>];
  for (let i = 1; i <= 48; i++) {
    const to = pieceAt(p, i / 48);
    const step = Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (gone + step >= length) return (i - 1 + (step > 0 ? (length - gone) / step : 0)) / 48;
    gone += step;
    from = to;
  }
  return 1;
}

/** The line of a stretch as it is drawn: with its curves, and its corners rounded, each by as much as half of its two sides leaves room for. */
export function nodeLine(run: OutlineRun): Line {
  const { nodes, closed } = run;
  const n = nodes.length;
  if (n < 2) return { pieces: [], closed: false, straight: true };
  const sides = outlineSides(run);
  const bent = nodes.map((a, i) => (closed || i < n - 1) && (a.out !== undefined || nodes[(i + 1) % n]!.in !== undefined));
  const lengths = sides.map(pieceLength);
  const arcs = new Map<number, Piece>();
  const cut = sides.map((): [number, number] => [0, 0]);
  nodes.forEach((node, i) => {
    const r = node.roundMm ?? 0;
    if (!(r > 0) || (!closed && (i === 0 || i === n - 1))) return;
    const before = (i - 1 + n) % n;
    const [u, v] = [sideDirection(sides[before]!, 1), sideDirection(sides[i]!, 0)];
    if (!u || !v) return;
    const half = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))) / 2;
    // straight on, or back the way it came: there is no corner to round
    if (half > 1.55 || half < 0.01) return;
    const d = Math.min(r / Math.tan(half), lengths[before]! / 2, lengths[i]! / 2);
    if (!(d > 1e-4)) return;
    const radius = d * Math.tan(half);
    const reach = (4 / 3) * Math.tan((Math.PI / 2 - half) / 2) * radius;
    const inShare = 1 - shareAfter([sides[before]![3], sides[before]![2], sides[before]![1], sides[before]![0]], d);
    const outShare = shareAfter(sides[i]!, d);
    const [b, a] = [splitPiece(sides[before]!, inShare)[0], splitPiece(sides[i]!, outShare)[1]];
    const [tb, ta] = [sideDirection(b, 1), sideDirection(a, 0)];
    if (!tb || !ta) return;
    cut[before]![1] = d;
    cut[i]![0] = d;
    arcs.set(i, [b[3], [b[3][0] - tb[0] * reach, b[3][1] - tb[1] * reach], [a[0][0] - ta[0] * reach, a[0][1] - ta[1] * reach], a[0]]);
  });
  const pieces: Piece[] = [];
  sides.forEach((side, i) => {
    let rest = side;
    const [fromStart, fromEnd] = cut[i]!;
    if (lengths[i]! - fromStart - fromEnd > 1e-6) {
      if (fromEnd > 0) rest = splitPiece(rest, 1 - shareAfter([rest[3], rest[2], rest[1], rest[0]], fromEnd))[0];
      if (fromStart > 0) rest = splitPiece(rest, shareAfter(rest, fromStart))[1];
      pieces.push(bent[i] ? rest : [rest[0], mix(rest[0], rest[3], 1 / 3), mix(rest[0], rest[3], 2 / 3), rest[3]]);
    }
    const arc = arcs.get((i + 1) % n);
    if (arc && (closed || i < n - 2)) pieces.push(arc);
  });
  return { pieces, closed, straight: !bent.some(Boolean) && arcs.size === 0 };
}

/** The stretch of a line or a curve through points. */
export function lineRun(p: Extract<ShapePart['params'], { shape: 'line' | 'curve' }>): OutlineRun {
  const closed = p.closed === true;
  if (p.shape === 'line') {
    return {
      closed,
      nodes: p.points.map((at, i) => {
        const [h, r] = [p.handles?.[i], p.roundMm?.[i]];
        return { at: [at[0], at[1]], ...(h?.in ? { in: h.in } : {}), ...(h?.out ? { out: h.out } : {}), ...(r ? { roundMm: r } : {}) };
      }),
    };
  }
  const line = lineThrough(p.points, true, closed);
  const nodes: OutlineNode[] = line.pieces.map((piece) => ({ at: [piece[0][0], piece[0][1]] }));
  if (!closed && line.pieces.length) nodes.push({ at: [line.pieces[line.pieces.length - 1]![3][0], line.pieces[line.pieces.length - 1]![3][1]] });
  if (!line.straight)
    line.pieces.forEach((piece, i) => {
      const next = nodes[(i + 1) % nodes.length]!;
      nodes[i]!.out = [piece[1][0] - piece[0][0], piece[1][1] - piece[0][1]];
      next.in = [piece[2][0] - piece[3][0], piece[2][1] - piece[3][1]];
    });
  return { nodes, closed };
}

/** The stretches of a free outline. */
export function runsOfPath(commands: readonly PartPathCommand[]): OutlineRun[] {
  const runs: OutlineRun[] = [];
  let run: OutlineRun | null = null;
  let last: PartPoint = [0, 0];
  const round = (r: number | undefined): { roundMm?: number } => (r ? { roundMm: r } : {});
  for (const c of commands) {
    if (c.op === 'Z') {
      if (!run) continue;
      run.closed = true;
      last = run.nodes[0]!.at;
      // the last step often goes back to the first point: that is one point, not two
      const [first, end] = [run.nodes[0]!, run.nodes[run.nodes.length - 1]!];
      if (run.nodes.length > 1 && Math.hypot(first.at[0] - end.at[0], first.at[1] - end.at[1]) < 2e-3) {
        run.nodes.pop();
        if (end.in) first.in = end.in;
        if (end.roundMm && !first.roundMm) first.roundMm = end.roundMm;
      }
      run = null;
      continue;
    }
    if (c.op === 'M' || !run) {
      run = { nodes: [{ at: c.op === 'M' ? [c.x, c.y] : last, ...(c.op === 'M' ? round(c.r) : {}) }], closed: false };
      runs.push(run);
    }
    if (c.op !== 'M') {
      const before = run.nodes[run.nodes.length - 1]!;
      const node: OutlineNode = { at: [c.x, c.y], ...round(c.r) };
      if (c.op !== 'L') {
        const [a, b] = [before.at, node.at];
        const [c1, c2]: [PartPoint, PartPoint] = c.op === 'C' ? [[c.x1, c.y1], [c.x2, c.y2]] : [mix(a, [c.x1, c.y1], 2 / 3), mix(b, [c.x1, c.y1], 2 / 3)];
        before.out = [c1[0] - a[0], c1[1] - a[1]];
        node.in = [c2[0] - b[0], c2[1] - b[1]];
      }
      run.nodes.push(node);
    }
    last = [c.x, c.y];
  }
  return runs.filter((r) => r.nodes.length > 1);
}
/** The commands of a free outline from its stretches. */
export function pathOfRuns(runs: readonly OutlineRun[]): PartPathCommand[] {
  const out: PartPathCommand[] = [];
  const r = (node: OutlineNode): { r?: number } => (node.roundMm ? { r: round3(node.roundMm) } : {});
  for (const { nodes, closed } of runs) {
    if (nodes.length < 2) continue;
    out.push({ op: 'M', x: round3(nodes[0]!.at[0]), y: round3(nodes[0]!.at[1]), ...r(nodes[0]!) });
    const n = nodes.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b] = [nodes[i]!, nodes[(i + 1) % n]!];
      const back = i === n - 1;
      if (a.out || b.in) {
        const s = sideOf(a, b);
        out.push({ op: 'C', x1: round3(s[1][0]), y1: round3(s[1][1]), x2: round3(s[2][0]), y2: round3(s[2][1]), x: round3(b.at[0]), y: round3(b.at[1]), ...(back ? {} : r(b)) });
      } else if (!back) out.push({ op: 'L', x: round3(b.at[0]), y: round3(b.at[1]), ...r(b) });
    }
    if (closed) out.push({ op: 'Z' });
  }
  return out;
}
/** The commands of a free outline as it is drawn: with its corners rounded. The same list when none is. */
export function drawnCommands(commands: readonly PartPathCommand[]): readonly PartPathCommand[] {
  if (!commands.some((c) => c.op !== 'Z' && (c.r ?? 0) > 0)) return commands;
  return runsOfPath(commands).flatMap((run) => linePath(nodeLine(run)) as PartPathCommand[]);
}

/** An oval of a width and a height about (0, 0), from its right end clockwise. */
export function ovalLine(widthMm: number, heightMm: number): Line {
  const [a, b] = [widthMm / 2, heightMm / 2];
  const [ka, kb] = [a * QUARTER, b * QUARTER];
  return {
    closed: true,
    straight: false,
    pieces: [
      [[a, 0], [a, kb], [ka, b], [0, b]],
      [[0, b], [-ka, b], [-a, kb], [-a, 0]],
      [[-a, 0], [-a, -kb], [-ka, -b], [0, -b]],
      [[0, -b], [ka, -b], [a, -kb], [a, 0]],
    ],
  };
}

/** A box of a width and a height about (0, 0), from its top left corner clockwise; `corner` rounds its corners. */
export function boxLine(widthMm: number, heightMm: number, corner = 0): Line {
  const [a, b] = [widthMm / 2, heightMm / 2];
  const r = Math.max(0, Math.min(corner, a, b));
  if (!(r > 0)) return lineThrough([[-a, -b], [a, -b], [a, b], [-a, b]], false, true);
  const k = r * (1 - QUARTER);
  const side = (p: Point, q: Point): Piece => [p, mix(p, q, 1 / 3), mix(p, q, 2 / 3), q];
  return {
    closed: true,
    straight: false,
    pieces: [
      side([-a + r, -b], [a - r, -b]),
      [[a - r, -b], [a - k, -b], [a, -b + k], [a, -b + r]],
      side([a, -b + r], [a, b - r]),
      [[a, b - r], [a, b - k], [a - k, b], [a - r, b]],
      side([a - r, b], [-a + r, b]),
      [[-a + r, b], [-a + k, b], [-a, b - k], [-a, b - r]],
      side([-a, b - r], [-a, -b + r]),
      [[-a, -b + r], [-a, -b + k], [-a + k, -b], [-a + r, -b]],
    ],
  };
}

export function pieceAt(p: Readonly<Piece>, t: number): Point {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [a * p[0][0] + b * p[1][0] + c * p[2][0] + d * p[3][0], a * p[0][1] + b * p[1][1] + c * p[2][1] + d * p[3][1]];
}
/** The two parts of a piece, before and after `t`. */
export function splitPiece(p: Readonly<Piece>, t: number): [Piece, Piece] {
  const [ab, bc, cd] = [mix(p[0], p[1], t), mix(p[1], p[2], t), mix(p[2], p[3], t)];
  const [abc, bcd] = [mix(ab, bc, t), mix(bc, cd, t)];
  const at = mix(abc, bcd, t);
  return [
    [[p[0][0], p[0][1]], ab, abc, at],
    [at, bcd, cd, [p[3][0], p[3][1]]],
  ];
}

/** Steps along one piece when it is measured or walked. */
const STEPS = 16;
function pieceLength(p: Readonly<Piece>): number {
  let [length, from] = [0, p[0] as Readonly<Point>];
  for (let i = 1; i <= STEPS; i++) {
    const to = pieceAt(p, i / STEPS);
    length += Math.hypot(to[0] - from[0], to[1] - from[1]);
    from = to;
  }
  return length;
}
export function lineLength(line: Line): number {
  return line.pieces.reduce((sum, p) => sum + pieceLength(p), 0);
}

export interface OnLine {
  point: Point;
  /** The way the line runs there, a unit vector. */
  along: Point;
}
/** Points along a line about every `step` mm, from its start to its end, each with the distance from the start. */
export function walkLine(line: Line, step: number): (OnLine & { at: number })[] {
  const out: (OnLine & { at: number })[] = [];
  let run = 0;
  for (const p of line.pieces) {
    const n = Math.max(2, Math.ceil(pieceLength(p) / step));
    let from = p[0] as Readonly<Point>;
    for (let i = out.length ? 1 : 0; i <= n; i++) {
      const to = pieceAt(p, i / n);
      run += Math.hypot(to[0] - from[0], to[1] - from[1]);
      const [a, b] = [pieceAt(p, Math.max(0, i / n - 0.5 / n)), pieceAt(p, Math.min(1, i / n + 0.5 / n))];
      const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      out.push({ point: to, along: [(b[0] - a[0]) / m, (b[1] - a[1]) / m], at: run });
      from = to;
    }
  }
  return out;
}

/**
 * The walk that `pointOnLine` and `nearestOnLine` look things up in, made once for each line: a mark that looks
 * for a free place on an outline asks several hundred times. A line is not changed after it is made.
 */
const walks = new WeakMap<Line, readonly (OnLine & { at: number })[]>();
function walkOf(line: Line): readonly (OnLine & { at: number })[] {
  let walked = walks.get(line);
  if (!walked) walks.set(line, (walked = walkLine(line, 0.25)));
  return walked;
}

/** The point at a share of the length of a line (0 its start, 1 its end; a closed line goes round), or null for an empty line. */
export function pointOnLine(line: Line, share: number): OnLine | null {
  const walked = walkOf(line);
  if (!walked.length) return null;
  const total = walked[walked.length - 1].at;
  const s = (line.closed ? share - Math.floor(share) : Math.max(0, Math.min(1, share))) * total;
  let i = 1;
  while (i < walked.length - 1 && walked[i].at < s) i++;
  const [a, b] = [walked[i - 1] ?? walked[0], walked[i] ?? walked[0]];
  const t = b.at > a.at ? (s - a.at) / (b.at - a.at) : 0;
  return { point: mix(a.point, b.point, t), along: [...b.along] };
}

/** The share of the length of a line that is nearest to a point, and how far the point is from it. */
export function nearestOnLine(line: Line, point: Readonly<Point>): { share: number; distance: number; on: OnLine } | null {
  const walked = walkOf(line);
  if (!walked.length) return null;
  const total = walked[walked.length - 1].at || 1;
  let best = walked[0];
  let d = Infinity;
  for (const w of walked) {
    const m = Math.hypot(w.point[0] - point[0], w.point[1] - point[1]);
    if (m < d) [best, d] = [w, m];
  }
  return { share: best.at / total, distance: d, on: { point: [...best.point], along: [...best.along] } };
}

/** The line without `fromStart` mm at its start and `fromEnd` mm at its end. Empty when nothing is left. */
export function trimLine(line: Line, fromStart: number, fromEnd: number): Line {
  let pieces = line.pieces.map((p) => p.map((q) => [q[0], q[1]]) as Piece);
  const cut = (list: Piece[], length: number, atStart: boolean): Piece[] => {
    let left = length;
    const rest = [...list];
    while (rest.length && left > 0) {
      const p = atStart ? rest[0] : rest[rest.length - 1];
      const own = pieceLength(p);
      if (own <= left + 1e-9) {
        left -= own;
        if (atStart) rest.shift();
        else rest.pop();
        continue;
      }
      // the share of the piece that has this length, by halving
      let [lo, hi] = [0, 1];
      for (let i = 0; i < 24; i++) {
        const t = (lo + hi) / 2;
        const part = atStart ? splitPiece(p, t)[0] : splitPiece(p, 1 - t)[1];
        if (pieceLength(part) < left) lo = t;
        else hi = t;
      }
      const t = (lo + hi) / 2;
      if (atStart) rest[0] = splitPiece(p, t)[1];
      else rest[rest.length - 1] = splitPiece(p, 1 - t)[0];
      left = 0;
    }
    return rest;
  };
  if (fromStart > 0) pieces = cut(pieces, fromStart, true);
  if (fromEnd > 0) pieces = cut(pieces, fromEnd, false);
  return { pieces, closed: false, straight: line.straight };
}

/** The size of the end of an arrow for a line weight, mm: its length along the line. `scale`: how many times the usual size. */
export const arrowEndMm = (weight: number, scale = 1): number => (4.5 + 3 * weight) * PT_TO_MM * scale;
/** How far apart the two lines of a pair of arrows are, mm: as set, or as far as their heads need. */
export function pairGapMm(params: ArrowPart['params'], weight: number): number {
  if (params.gapMm !== undefined) return params.gapMm;
  const [size, line] = [arrowEndMm(weight, params.endScale), weight * PT_TO_MM];
  // half arrows turn their barbs away from each other: only the two lines lie between them
  const reach = params.head === 'half-left' || params.head === 'none' ? 0 : params.head === 'bar' ? 0.6 * size : params.head === 'dot' ? 0.3 * size : 0.42 * size;
  return round3(reach + line + Math.max(0.5, 0.2 * size));
}
/** A line beside another, `mm` to the right of the way it runs (to the left below 0). Corners stay corners. */
export function lineBeside(of: Line, mm: number): Line {
  if (!of.pieces.length || !mm) return of;
  // curves in quarters: the shorter a piece, the nearer it stays to the distance asked for
  const line: Line = of.straight ? of : { ...of, pieces: of.pieces.flatMap((p) => splitPiece(p, 0.5)).flatMap((p) => splitPiece(p, 0.5)) };
  const n = line.pieces.length;
  const right = (u: Point | null): Point => (u ? [-u[1], u[0]] : [0, 0]);
  const leaves = line.pieces.map((p) => right(sideDirection(p, 0)));
  const arrives = line.pieces.map((p) => right(sideDirection(p, 1)).map((v) => -v) as Point);
  /** Where a corner goes: both sides of it stay as far from the line. */
  const off = (a: Point, b: Point): Point => {
    const k = 1 + a[0] * b[0] + a[1] * b[1];
    return k < 0.2 ? [a[0] * mm, a[1] * mm] : [((a[0] + b[0]) / k) * mm, ((a[1] + b[1]) / k) * mm];
  };
  const pieces = line.pieces.map((p, i): Piece => {
    const before = i > 0 ? arrives[i - 1]! : line.closed ? arrives[n - 1]! : leaves[i]!;
    const after = i < n - 1 ? leaves[i + 1]! : line.closed ? leaves[0]! : arrives[i]!;
    const [s, t] = [off(before, leaves[i]!), off(arrives[i]!, after)];
    const [a, b]: [Point, Point] = [[p[0][0] + s[0], p[0][1] + s[1]], [p[3][0] + t[0], p[3][1] + t[1]]];
    const chord = Math.hypot(p[3][0] - p[0][0], p[3][1] - p[0][1]);
    const k = chord > 1e-6 ? Math.hypot(b[0] - a[0], b[1] - a[1]) / chord : 1;
    if (line.straight) return [a, mix(a, b, 1 / 3), mix(a, b, 2 / 3), b];
    return [a, [a[0] + (p[1][0] - p[0][0]) * k, a[1] + (p[1][1] - p[0][1]) * k], [b[0] + (p[2][0] - p[3][0]) * k, b[1] + (p[2][1] - p[3][1]) * k], b];
  });
  return { ...line, pieces };
}
/** The same line from its end to its start. */
export const lineBack = (line: Line): Line => ({ ...line, pieces: [...line.pieces].reverse().map((p): Piece => [p[3], p[2], p[1], p[0]]) });

/** A line as a path, each point through `to` (from the frame of a part to the page, for one). */
export function linePath(line: Line, to: (p: Readonly<Point>) => Point = (p) => [p[0], p[1]]): PathCommand[] {
  if (!line.pieces.length) return [];
  const first = to(line.pieces[0][0]);
  const out: PathCommand[] = [{ op: 'M', x: round3(first[0]), y: round3(first[1]) }];
  line.pieces.forEach((p, i) => {
    const end = to(p[3]);
    // the last straight piece of a closed line is drawn by closing it
    if (line.straight && line.closed && i === line.pieces.length - 1) return;
    if (line.straight) out.push({ op: 'L', x: round3(end[0]), y: round3(end[1]) });
    else {
      const [a, b] = [to(p[1]), to(p[2])];
      out.push({ op: 'C', x1: round3(a[0]), y1: round3(a[1]), x2: round3(b[0]), y2: round3(b[1]), x: round3(end[0]), y: round3(end[1]) });
    }
  });
  if (line.closed) out.push({ op: 'Z' });
  return out;
}

/** The corners of a line as a closed loop of points, for telling whether a point is inside it. */
export function lineLoop(line: Line, to: (p: Readonly<Point>) => Point = (p) => [p[0], p[1]]): Point[] {
  return walkLine(line, 0.3).map((w) => to(w.point));
}
export function insideLoop(loop: readonly Readonly<Point>[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [a, b] = [loop[i], loop[j]];
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** For a cloud that thins out: how even it still is. 1 is even; near 0 nearly all ions lie at one side. */
const THIN_EVEN = 0.3;
/** The most ions in one cloud. */
export const MOST_IONS = 500;
const isCloud = (params: IonPart['params']): boolean => (params.count ?? 1) > 1;
const cloudArea = (params: IonPart['params']): [number, number] => params.spreadMm ?? [10, 10];
const cloudShares = new Map<string, Point[]>();
/**
 * Places for the ions of a cloud, as shares of an area `wide` by `high`: each next one is the best of a few
 * tries, the one farthest (in mm) from those before it. That spreads them evenly without rows, also in a
 * narrow strip; the same seed and area always give the same places, and one more ion leaves the earlier ones
 * where they are.
 */
function cloudSpread(count: number, seed: number, wide: number, high: number, thins?: IonPart['params']['thins']): Point[] {
  const key = `${count}|${seed}|${round3(wide)}|${round3(high)}|${thins ?? ''}`;
  const known = cloudShares.get(key);
  if (known) return known;
  let s = (seed >>> 0) || 1;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    let best: Point = [0.5, 0.5];
    let far = -1;
    for (let k = 0; k < 14; k++) {
      const c: Point = [next(), next()];
      // a cloud that thins out: the share along that way is bent, so that most ions lie near where it begins,
      // and an ion may be the nearer to its neighbors the denser the cloud is there
      let room = 1;
      if (thins) {
        const u = THIN_EVEN * c[0] + (1 - THIN_EVEN) * c[0] * c[0];
        room = Math.sqrt(THIN_EVEN + 2 * (1 - THIN_EVEN) * c[0]);
        if (thins === 'right') c[0] = u;
        else if (thins === 'left') c[0] = 1 - u;
        else [c[0], c[1]] = [c[1], thins === 'down' ? u : 1 - u];
      }
      let near = Infinity;
      for (const p of out) near = Math.min(near, Math.hypot((p[0] - c[0]) * wide, (p[1] - c[1]) * high));
      if (near / room > far) [best, far] = [c, near / room];
    }
    out.push(best);
  }
  if (cloudShares.size > 60) cloudShares.clear();
  cloudShares.set(key, out);
  return out;
}
/** Where the ions of an ion part are, mm from its place in its own frame. One ion: at its place. A cloud: inside its area. */
export function ionPlaces(params: IonPart['params']): Point[] {
  if (!isCloud(params)) return [[0, 0]];
  const count = Math.min(MOST_IONS, Math.floor(params.count!));
  const [w, h] = cloudArea(params);
  const [rx, ry] = [Math.max(0, w - 2 * params.radiusMm), Math.max(0, h - 2 * params.radiusMm)];
  return cloudSpread(count, Math.floor(params.seed ?? 1), rx, ry, params.thins).map(([u, v]) => [round3((u - 0.5) * rx), round3((v - 0.5) * ry)]);
}

/** The middle line of a membrane in its own frame. */
export function membraneLine(params: MembranePart['params']): Line {
  if (params.form === 'sheet') return lineThrough(params.points ?? [], true, params.closed === true && (params.points?.length ?? 0) > 2);
  return ovalLine(params.widthMm ?? 20, params.heightMm ?? 20);
}

/** The outline of a free shape as straight runs: one list of points for each stretch between two moves. */
export function pathRuns(commands: readonly PartPathCommand[], steps = 10): { points: Point[]; closed: boolean }[] {
  const runs: { points: Point[]; closed: boolean }[] = [];
  let run: { points: Point[]; closed: boolean } | null = null;
  let at: Point = [0, 0];
  const bez = (p: readonly Point[], t: number): Point => {
    let q = p.map((x) => [x[0], x[1]] as Point);
    while (q.length > 1) q = q.slice(1).map((x, i) => [q[i]![0] + (x[0] - q[i]![0]) * t, q[i]![1] + (x[1] - q[i]![1]) * t] as Point);
    return q[0]!;
  };
  for (const c of drawnCommands(commands)) {
    if (c.op === 'Z') {
      if (run) {
        run.closed = true;
        at = run.points[0]!;
      }
      continue;
    }
    if (c.op === 'M' || !run) {
      run = { points: [c.op === 'M' ? [c.x, c.y] : at], closed: false };
      runs.push(run);
      if (c.op === 'M') {
        at = [c.x, c.y];
        continue;
      }
    }
    if (c.op === 'L') run.points.push([c.x, c.y]);
    else {
      const control: Point[] = c.op === 'C' ? [at, [c.x1, c.y1], [c.x2, c.y2], [c.x, c.y]] : [at, [c.x1, c.y1], [c.x, c.y]];
      for (let i = 1; i <= steps; i += 1) run.points.push(bez(control, i / steps));
    }
    at = [c.x, c.y];
  }
  return runs.filter((r) => r.points.length > 1);
}
/** Whether a point is inside a free shape (counted by crossings), or within `reach` of its outline. */
export function pathCovers(commands: readonly PartPathCommand[], point: Readonly<Point>, reach: number, filled: boolean): boolean {
  const [x, y] = point;
  let inside = false;
  for (const { points, closed } of pathRuns(commands)) {
    const n = points.length;
    // a filled shape is closed by its paint, also where its outline is left open
    const last = closed || filled ? n : n - 1;
    for (let i = 0; i < last; i += 1) {
      const [a, b] = [points[i]!, points[(i + 1) % n]!];
      if (filled && a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])) inside = !inside;
      if (i >= (closed ? n : n - 1)) continue;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) <= reach) return true;
    }
  }
  return inside;
}

/** The line of a shape through points, with what its points ask for. */
const shapeLine = (p: Extract<ShapePart['params'], { shape: 'line' | 'curve' }>): Line =>
  p.shape === 'line' && (p.handles?.some(Boolean) || p.roundMm?.some((r) => r > 0)) ? nodeLine(lineRun(p)) : lineThrough(p.points, p.shape === 'curve', p.closed === true);

/**
 * The line of a part that other parts can sit on, in its own frame: the middle of a membrane, the outline of
 * a shape, the shaft of an arrow. Null for a part without one.
 */
export function partLine(part: IllustrationPart): Line | null {
  switch (part.type) {
    case 'membrane':
      return membraneLine(part.params);
    case 'arrow':
      return lineThrough(part.params.points, part.params.curved === true);
    case 'strand':
      return lineThrough(part.params.points, true);
    case 'protein':
      return proteinOutline(part.params);
    case 'organelle':
      return part.params.kind === 'mitochondrion' ? boxLine(part.params.widthMm, part.params.heightMm, Math.min(part.params.widthMm, part.params.heightMm) / 2) : part.params.kind === 'nucleus' ? ovalLine(part.params.widthMm, part.params.heightMm) : null;
    case 'shape': {
      const p = part.params;
      if (p.shape === 'rect') return boxLine(p.widthMm, p.heightMm, p.cornerMm);
      if (p.shape === 'ellipse') return ovalLine(p.widthMm, p.heightMm);
      // a free outline may have several stretches and holes: nothing sits on it
      if (p.shape === 'path') return null;
      return shapeLine(p);
    }
    case 'ion':
      return isCloud(part.params) ? boxLine(...cloudArea(part.params)) : ovalLine(2 * part.params.radiusMm, 2 * part.params.radiusMm);
    default:
      return null;
  }
}

/** The usual size of a label, points. */
export const LABEL_SIZE_PT = 8;
/** Width and height of the text of a label, mm. */
export function labelSize(params: { text: string; sizePt?: number; bold?: boolean }): { widthMm: number; heightMm: number } {
  const size = params.sizePt ?? LABEL_SIZE_PT;
  return { widthMm: Math.max(0.5, estimateTextWidthMm(params.text, size, params.bold === true)), heightMm: size * PT_TO_MM * 1.2 };
}

/** A box in the frame of a part: its left, top, right and bottom, mm from the place of the part. */
export interface PartBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const boxOf = (points: readonly Readonly<Point>[]): PartBox => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of points) {
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  }
  return Number.isFinite(b.x0) ? b : { x0: 0, y0: 0, x1: 0, y1: 0 };
};
const around = (w: number, h: number): PartBox => ({ x0: -w / 2, y0: -h / 2, x1: w / 2, y1: h / 2 });

/** The box of a part in its own frame, before it is turned. What is selected, and what a box anchor measures. */
export function partBox(part: IllustrationPart): PartBox {
  switch (part.type) {
    case 'molecule':
      return around(part.drawing.widthMm, part.drawing.heightMm);
    case 'label': {
      const { widthMm: w, heightMm: h } = labelSize(part.params);
      const x0 = part.params.align === 'left' ? 0 : part.params.align === 'right' ? -w : -w / 2;
      return { x0, y0: -h / 2, x1: x0 + w, y1: h / 2 };
    }
    case 'ion':
      return isCloud(part.params) ? around(...cloudArea(part.params)) : around(2 * part.params.radiusMm, 2 * part.params.radiusMm);
    case 'marker':
      return around(part.params.sizeMm, part.params.sizeMm);
    case 'topology':
      return layoutTopology(part.params).box;
    case 'domains':
      return layoutDomainMap(part.params).box;
    case 'timeline':
      return layoutTimeline(part.params).box;
    case 'strand':
      return strandBox(part.params);
    case 'organelle':
    case 'protein':
      return around(part.params.widthMm, part.params.heightMm);
    case 'ptm':
      return ptmBox(part.params);
    case 'artwork':
      return around(part.params.widthMm, part.params.widthMm * part.art.ratio);
    case 'membrane': {
      const line = membraneLine(part.params);
      const t = part.params.thicknessMm / 2;
      const b = boxOf(walkLine(line, 0.5).map((w) => w.point));
      return { x0: b.x0 - t, y0: b.y0 - t, x1: b.x1 + t, y1: b.y1 + t };
    }
    case 'arrow': {
      const b = boxOf(walkLine(lineThrough(part.params.points, part.params.curved === true), 0.5).map((w) => w.point));
      if (!part.params.pair) return b;
      // both lines of a pair
      const half = pairGapMm(part.params, part.style?.strokeWidthPt ?? 0.75) / 2;
      return { x0: b.x0 - half, y0: b.y0 - half, x1: b.x1 + half, y1: b.y1 + half };
    }
    case 'shape': {
      const p = part.params;
      if (p.shape === 'rect' || p.shape === 'ellipse') return around(p.widthMm, p.heightMm);
      if (p.shape === 'path') return boxOf(pathRuns(p.commands).flatMap((r) => r.points));
      return boxOf(walkLine(shapeLine(p), 0.5).map((w) => w.point));
    }
  }
}

/** The four corners of the box of a part on the page: top left, top right, bottom right, bottom left. */
export function partCorners(part: IllustrationPart, place: PartPlace = part.place): [Point, Point, Point, Point] {
  const b = partBox(part);
  return [partToPage(place, [b.x0, b.y0]), partToPage(place, [b.x1, b.y0]), partToPage(place, [b.x1, b.y1]), partToPage(place, [b.x0, b.y1])];
}
/** The upright box on the page that holds a part. */
export function partPageBox(part: IllustrationPart, place: PartPlace = part.place): PartBox {
  return boxOf(partCorners(part, place));
}

/** The name of the site of a modification as it is written: upright, beyond the far end of the mark. */
export interface SiteText {
  text: string;
  /** The middle of the text on the page. */
  at: Point;
  widthMm: number;
  heightMm: number;
}
/**
 * Where the name of the site of a modification is written on the page, or null without one. What draws the name
 * and what measures the drawing both ask here, so the two cannot differ. `reachMm`: how far the mark reaches
 * from its foot.
 */
export function ptmSiteText(part: PtmPart, place: PartPlace = part.place, reachMm: number = ptmReach(part.params)): SiteText | null {
  const text = part.params.site?.trim();
  if (!text) return null;
  const [foot, tip] = [partToPage(place, [0, 0]), partToPage(place, [0, -reachMm])];
  const length = Math.hypot(tip[0] - foot[0], tip[1] - foot[1]) || 1;
  const [ux, uy] = [(tip[0] - foot[0]) / length, (tip[1] - foot[1]) / length];
  const widthMm = estimateTextWidthMm(text, LABEL_SIZE_PT, false);
  // far enough for the text to clear the mark, whichever way the mark points
  const far = 0.45 + (Math.abs(ux) * widthMm) / 2 + (Math.abs(uy) * LABEL_SIZE_PT * PT_TO_MM) / 2;
  return { text, at: [tip[0] + ux * far, tip[1] + uy * far], widthMm, heightMm: LABEL_SIZE_PT * PT_TO_MM };
}

/**
 * The upright box on the page that holds everything a part draws: its own box and what reaches past it. The ends
 * of an arrow are wider than its line, the name of an ion stands beside it, the name of the site of a
 * modification beyond it, and a shadow or a glow lies around the part. For the size of a page or of a library
 * item; dragging and attaching go by `partPageBox`.
 */
export function partInkBox(part: IllustrationPart, place: PartPlace = part.place): PartBox {
  const b = { ...partPageBox(part, place) };
  const take = (x0: number, y0: number, x1: number, y1: number): void => {
    [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, x0), Math.min(b.y0, y0), Math.max(b.x1, x1), Math.max(b.y1, y1)];
  };
  if (part.type === 'arrow') {
    const pad = ((4.5 + 3 * (part.style?.strokeWidthPt ?? 0.75)) * PT_TO_MM) / 2;
    take(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad);
  }
  if (part.type === 'ion' && (part.params.count ?? 1) <= 1 && part.params.label?.trim()) {
    const text = labelSize({ text: part.params.label });
    take(place.xMm, place.yMm - text.heightMm / 2, place.xMm + part.params.radiusMm + 0.6 + text.widthMm, place.yMm + text.heightMm / 2);
  }
  if (part.type === 'ptm') {
    const site = ptmSiteText(part, place);
    if (site) take(site.at[0] - site.widthMm / 2, site.at[1] - site.heightMm / 2, site.at[0] + site.widthMm / 2, site.at[1] + site.heightMm / 2);
  }
  // around the part itself; a label has neither
  const style = part.type === 'label' ? undefined : part.style;
  const [own, glow, shadow] = [{ ...b }, style?.glow, style?.shadow];
  if (glow && glow.strength > 0 && glow.sizeMm > 0) take(own.x0 - glow.sizeMm, own.y0 - glow.sizeMm, own.x1 + glow.sizeMm, own.y1 + glow.sizeMm);
  if (shadow && shadow.strength > 0) take(own.x0 + shadow.dxMm - shadow.blurMm, own.y0 + shadow.dyMm - shadow.blurMm, own.x1 + shadow.dxMm + shadow.blurMm, own.y1 + shadow.dyMm + shadow.blurMm);
  return b;
}

/** The points of a part that can be moved one by one (a line, a curve, an arrow, a sheet of membrane), or null. */
export function partPoints(part: IllustrationPart): PartPoint[] | null {
  if (part.type === 'arrow' || part.type === 'strand') return part.params.points;
  if (part.type === 'membrane') return part.params.form === 'sheet' ? (part.params.points ?? []) : null;
  if (part.type === 'shape' && (part.params.shape === 'line' || part.params.shape === 'curve')) return part.params.points;
  return null;
}
/** The same part with other points. The place moves to the middle of the points, so that the part turns about its middle. */
export function withPartPoints<T extends DrawnPart>(part: T, points: readonly Readonly<PartPoint>[]): T {
  if (partPoints(part) === null) return part;
  const b = boxOf(points as Point[]);
  const [mx, my] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const middle = partToPage(part.place, [mx, my]);
  const moved = points.map(([x, y]): PartPoint => [round3(x - mx), round3(y - my)]);
  // handles and rounding belong to a point each: with another number of points they belong to none
  const other = part.type === 'shape' && part.params.shape === 'line' && part.params.points.length !== points.length && (part.params.handles || part.params.roundMm);
  return { ...part, place: { ...part.place, xMm: round3(middle[0]), yMm: round3(middle[1]) }, params: { ...part.params, points: moved, ...(other ? { handles: undefined, roundMm: undefined } : {}) } } as T;
}
