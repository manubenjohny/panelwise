/**
 * Paths of the structure drawing: M, L, C and Z only, in mm on the page, every number rounded to 3 decimals
 * as it is written. Point lists are flat: x, y, x, y …
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorPathItem } from '../scene/vector.js';
import { traceLoops } from './draw-grid.js';

export const MM_PER_POINT = 0.352778;
/** How far a fitted curve may lie from the points it stands for, mm. */
export const TOLERANCE = 0.02;

/** 3 decimals, and never -0. */
export const round3 = (n: number): number => Math.round(n * 1000) / 1000 + 0;
/** A line weight in points as a width in mm, rounded up so that it is never thinner than asked for. */
export const lineMm = (points: number): number => round3(Math.ceil(points * MM_PER_POINT * 1000 - 1e-6) / 1000);

export const moveTo = (x: number, y: number): PathCommand => ({ op: 'M', x: round3(x), y: round3(y) });
export const lineTo = (x: number, y: number): PathCommand => ({ op: 'L', x: round3(x), y: round3(y) });
export const curveTo = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathCommand => ({
  op: 'C',
  x1: round3(x1),
  y1: round3(y1),
  x2: round3(x2),
  y2: round3(y2),
  x: round3(x),
  y: round3(y),
});
export const CLOSE: PathCommand = { op: 'Z' };

/** How far the control points of a quarter circle lie from its ends, for radius 1. */
export const QUARTER = 0.5522847;
/** A circle as four curves. */
export function circlePath(x: number, y: number, r: number): PathCommand[] {
  const k = QUARTER * r;
  return [
    moveTo(x + r, y),
    curveTo(x + r, y + k, x + k, y + r, x, y + r),
    curveTo(x - k, y + r, x - r, y + k, x - r, y),
    curveTo(x - r, y - k, x - k, y - r, x, y - r),
    curveTo(x + k, y - r, x + r, y - k, x + r, y),
    CLOSE,
  ];
}

/** A filled shape without a line; holes stay open. Nothing for an empty path. */
export function filledPath(commands: PathCommand[], color: string): VectorPathItem[] {
  return commands.length ? [{ type: 'path', commands, fill: { type: 'solid', color }, fillRule: 'evenodd' }] : [];
}
/** A line with round ends and joints. Nothing for an empty path. */
export function strokedPath(commands: PathCommand[], color: string, points: number): VectorPathItem[] {
  if (!commands.length) return [];
  return [{ type: 'path', commands, fill: null, stroke: { paint: { type: 'solid', color }, width: lineMm(points), lineJoin: 'round', lineCap: 'round' } }];
}

// ---- fitting curves ------------------------------------------------------------------------------------
type Points = ArrayLike<number>;

/**
 * One or more cubic pieces through the points i0 to i1 with the given directions at both ends (Schneider's
 * method). Each piece adds 8 numbers to `out`: start, two control points, end.
 */
function fitSpan(Q: Points, i0: number, i1: number, t1x: number, t1y: number, t2x: number, t2y: number, tol2: number, out: number[]): void {
  const [x0, y0, x3, y3] = [Q[2 * i0], Q[2 * i0 + 1], Q[2 * i1], Q[2 * i1 + 1]];
  const n = i1 - i0 + 1;
  if (n <= 2) {
    const a = Math.hypot(x3 - x0, y3 - y0) / 3;
    out.push(x0, y0, x0 + t1x * a, y0 + t1y * a, x3 + t2x * a, y3 + t2y * a, x3, y3);
    return;
  }
  const u = new Float64Array(n);
  let L = 0;
  for (let i = 1; i < n; i++) {
    L += Math.hypot(Q[2 * (i0 + i)] - Q[2 * (i0 + i - 1)], Q[2 * (i0 + i) + 1] - Q[2 * (i0 + i - 1) + 1]);
    u[i] = L;
  }
  for (let i = 1; i < n; i++) u[i] /= L || 1;
  let worstAt = n >> 1;
  for (let pass = 0; pass < 2; pass++) {
    let [C00, C01, C11, X0, X1] = [0, 0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const t = u[i];
      const s = 1 - t;
      const b0 = s * s * s;
      const b1 = 3 * s * s * t;
      const b2 = 3 * s * t * t;
      const b3 = t * t * t;
      const a1x = t1x * b1;
      const a1y = t1y * b1;
      const a2x = t2x * b2;
      const a2y = t2y * b2;
      C00 += a1x * a1x + a1y * a1y;
      C01 += a1x * a2x + a1y * a2y;
      C11 += a2x * a2x + a2y * a2y;
      const tx = Q[2 * (i0 + i)] - (x0 * (b0 + b1) + x3 * (b2 + b3));
      const ty = Q[2 * (i0 + i) + 1] - (y0 * (b0 + b1) + y3 * (b2 + b3));
      X0 += a1x * tx + a1y * ty;
      X1 += a2x * tx + a2y * ty;
    }
    const det = C00 * C11 - C01 * C01;
    let al1 = det > 1e-12 ? (X0 * C11 - X1 * C01) / det : 0;
    let al2 = det > 1e-12 ? (C00 * X1 - C01 * X0) / det : 0;
    if (!(al1 > L * 1e-3) || !(al2 > L * 1e-3) || al1 > L || al2 > L) al1 = al2 = L / 3;
    const c1x = x0 + t1x * al1;
    const c1y = y0 + t1y * al1;
    const c2x = x3 + t2x * al2;
    const c2y = y3 + t2y * al2;
    let worst = 0;
    for (let i = 1; i < n - 1; i++) {
      const t = u[i];
      const s = 1 - t;
      const b0 = s * s * s;
      const b1 = 3 * s * s * t;
      const b2 = 3 * s * t * t;
      const b3 = t * t * t;
      const ex = b0 * x0 + b1 * c1x + b2 * c2x + b3 * x3 - Q[2 * (i0 + i)];
      const ey = b0 * y0 + b1 * c1y + b2 * c2y + b3 * y3 - Q[2 * (i0 + i) + 1];
      const e = ex * ex + ey * ey;
      if (e > worst) {
        worst = e;
        worstAt = i;
      }
    }
    if (worst <= tol2) {
      out.push(x0, y0, c1x, c1y, c2x, c2y, x3, y3);
      return;
    }
    if (pass > 0 || worst > 16 * tol2 || n <= 4) break;
    // one Newton step moves each parameter nearer to its point, then the fit is tried again
    for (let i = 1; i < n - 1; i++) {
      const t = u[i];
      const s = 1 - t;
      const bx = s * s * s * x0 + 3 * s * s * t * c1x + 3 * s * t * t * c2x + t * t * t * x3 - Q[2 * (i0 + i)];
      const by = s * s * s * y0 + 3 * s * s * t * c1y + 3 * s * t * t * c2y + t * t * t * y3 - Q[2 * (i0 + i) + 1];
      const dx = 3 * ((c1x - x0) * s * s + 2 * (c2x - c1x) * s * t + (x3 - c2x) * t * t);
      const dy = 3 * ((c1y - y0) * s * s + 2 * (c2y - c1y) * s * t + (y3 - c2y) * t * t);
      const ex = 6 * ((c2x - 2 * c1x + x0) * s + (x3 - 2 * c2x + c1x) * t);
      const ey = 6 * ((c2y - 2 * c1y + y0) * s + (y3 - 2 * c2y + c1y) * t);
      const den = dx * dx + dy * dy + bx * ex + by * ey;
      if (Math.abs(den) > 1e-12) u[i] = Math.max(0, Math.min(1, t - (bx * dx + by * dy) / den));
    }
  }
  const split = i0 + Math.max(1, Math.min(n - 2, worstAt));
  let tx = Q[2 * (split - 1)] - Q[2 * (split + 1)];
  let ty = Q[2 * (split - 1) + 1] - Q[2 * (split + 1) + 1];
  const m = Math.hypot(tx, ty) || 1;
  tx /= m;
  ty /= m;
  fitSpan(Q, i0, split, t1x, t1y, tx, ty, tol2, out);
  fitSpan(Q, split, i1, -tx, -ty, t2x, t2y, tol2, out);
}

/** Adds the fitted pieces `from` to `to` (in numbers, 8 per piece) as commands. Nearly straight pieces become L. */
export function addPieces(target: PathCommand[], pieces: readonly number[], from: number, to: number, tolerance: number): void {
  for (let q = from; q < to; q += 8) {
    const x0 = pieces[q];
    const y0 = pieces[q + 1];
    const x3 = pieces[q + 6];
    const y3 = pieces[q + 7];
    const dx = x3 - x0;
    const dy = y3 - y0;
    const m = Math.hypot(dx, dy) || 1;
    const e1 = Math.abs((pieces[q + 2] - x0) * dy - (pieces[q + 3] - y0) * dx) / m;
    const e2 = Math.abs((pieces[q + 4] - x0) * dy - (pieces[q + 5] - y0) * dx) / m;
    if (e1 < tolerance * 0.3 && e2 < tolerance * 0.3) target.push(lineTo(x3, y3));
    else target.push(curveTo(pieces[q + 2], pieces[q + 3], pieces[q + 4], pieces[q + 5], x3, y3));
  }
}

/** Cosine of the bend at point i, over two points to each side: 1 straight on, 0 a right angle. */
function bendAt(P: Points, n: number, i: number, closed: boolean): number {
  const a = closed ? (i - 2 + n) % n : Math.max(0, i - 2);
  const b = closed ? (i + 2) % n : Math.min(n - 1, i + 2);
  const ux = P[2 * i] - P[2 * a];
  const uy = P[2 * i + 1] - P[2 * a + 1];
  const vx = P[2 * b] - P[2 * i];
  const vy = P[2 * b + 1] - P[2 * i + 1];
  const m = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  return m > 0 ? (ux * vx + uy * vy) / m : 1;
}

const SAME_POINT = 1e-4;
/** Leaves out points that repeat the one before, with their kinds. */
function withoutRepeats(P: Points, kinds: readonly number[] | null): { points: number[]; kinds: number[] | null } {
  const points: number[] = [];
  const kept: number[] | null = kinds ? [] : null;
  for (let i = 0; i < P.length / 2; i++) {
    const m = points.length;
    if (m && Math.hypot(P[2 * i] - points[m - 2], P[2 * i + 1] - points[m - 1]) < SAME_POINT) continue;
    points.push(P[2 * i], P[2 * i + 1]);
    if (kept && kinds) kept.push(kinds[i]);
  }
  return { points, kinds: kept };
}

export interface FittedLoop {
  /** 8 numbers per piece. */
  pieces: number[];
  /** One per piece. */
  kinds: number[];
}
/**
 * A closed loop of points as cubic pieces. Corners stay corners. With `pointKinds`, one number per point, a
 * piece ends wherever the kind changes, so that the pieces of each kind can get their own line. Null when too small.
 */
export function fitLoop(points: Points, tolerance: number, pointKinds: readonly number[] | null = null): FittedLoop | null {
  const { points: P, kinds: kindOf } = withoutRepeats(points, pointKinds);
  let n = P.length / 2;
  if (n > 1 && Math.hypot(P[0] - P[2 * n - 2], P[1] - P[2 * n - 1]) < SAME_POINT) {
    P.length -= 2;
    if (kindOf) kindOf.length--;
    n--;
  }
  if (n < 3) return null;
  const bend = new Float64Array(n);
  const corner = new Uint8Array(n);
  const breaks: number[] = [];
  for (let i = 0; i < n; i++) bend[i] = bendAt(P, n, i, true);
  for (let i = 0; i < n; i++) {
    const c = bend[i];
    if (c < 0.6 && c <= bend[(i + 1) % n] && c <= bend[(i + n - 1) % n] && c <= bend[(i + 2) % n] && c <= bend[(i + n - 2) % n]) corner[i] = 1;
    if (corner[i] || (kindOf && kindOf[i] !== kindOf[(i + n - 1) % n])) breaks.push(i);
  }
  if (breaks.length === 0) breaks.push(0, n >> 1);
  else if (breaks.length === 1) breaks.push((breaks[0] + (n >> 1)) % n);

  const unit = (x: number, y: number): [number, number] => {
    const m = Math.hypot(x, y) || 1;
    return [x / m, y / m];
  };
  const along = (i: number): [number, number] => {
    const a = (i - 2 + n) % n;
    const b = (i + 2) % n;
    return unit(P[2 * b] - P[2 * a], P[2 * b + 1] - P[2 * a + 1]);
  };
  const pieces: number[] = [];
  const kinds: number[] = [];
  const Q = new Float64Array(2 * (n + 1));
  for (let q = 0; q < breaks.length; q++) {
    const a = breaks[q];
    const b = breaks[(q + 1) % breaks.length];
    const length = ((b - a + n) % n || n) + 1;
    for (let i = 0; i < length; i++) {
      Q[2 * i] = P[2 * ((a + i) % n)];
      Q[2 * i + 1] = P[2 * ((a + i) % n) + 1];
    }
    let start = along(a);
    if (corner[a]) {
      const k = Math.min(2, length - 1);
      start = unit(Q[2 * k] - Q[0], Q[2 * k + 1] - Q[1]);
    }
    let end = along(b);
    if (corner[b]) {
      const k = Math.max(0, length - 3);
      end = unit(Q[2 * k] - Q[2 * length - 2], Q[2 * k + 1] - Q[2 * length - 1]);
    } else end = [-end[0], -end[1]];
    const before = pieces.length;
    fitSpan(Q, 0, length - 1, start[0], start[1], end[0], end[1], tolerance * tolerance, pieces);
    const kind = kindOf ? kindOf[(a + (length >> 1)) % n] : 0;
    for (let s = before; s < pieces.length; s += 8) kinds.push(kind);
  }
  return { pieces, kinds };
}
/** Adds a fitted loop as one closed path. */
export function addLoop(target: PathCommand[], loop: FittedLoop | null, tolerance: number): void {
  if (!loop) return;
  target.push(moveTo(loop.pieces[0], loop.pieces[1]));
  addPieces(target, loop.pieces, 0, loop.pieces.length, tolerance);
  target.push(CLOSE);
}

/** An open line of points as a smooth path. It begins with M, or with L when it goes on from a path before it. */
export function smoothLine(points: Points, joined = false): PathCommand[] {
  const { points: P } = withoutRepeats(points, null);
  const n = P.length / 2;
  if (n < 2) return [];
  const breaks = [0];
  for (let i = 2; i < n - 2; i++) {
    const c = bendAt(P, n, i, false);
    if (c < 0.5 && c <= bendAt(P, n, i - 1, false) && c <= bendAt(P, n, i + 1, false)) breaks.push(i);
  }
  breaks.push(n - 1);
  const pieces: number[] = [];
  for (let q = 0; q + 1 < breaks.length; q++) {
    const a = breaks[q];
    const b = breaks[q + 1];
    const k1 = Math.min(b, a + 2);
    const k2 = Math.max(a, b - 2);
    const [x1, y1] = [P[2 * k1] - P[2 * a], P[2 * k1 + 1] - P[2 * a + 1]];
    const [x2, y2] = [P[2 * k2] - P[2 * b], P[2 * k2 + 1] - P[2 * b + 1]];
    const m1 = Math.hypot(x1, y1) || 1;
    const m2 = Math.hypot(x2, y2) || 1;
    fitSpan(P, a, b, x1 / m1, y1 / m1, x2 / m2, y2 / m2, TOLERANCE * TOLERANCE, pieces);
  }
  const out = [joined ? lineTo(P[0], P[1]) : moveTo(P[0], P[1])];
  addPieces(out, pieces, 0, pieces.length, TOLERANCE);
  return out;
}

// ---- cutting -------------------------------------------------------------------------------------------
/** The parts of a path as dense lists of points. */
function flatten(commands: readonly PathCommand[], open: boolean): number[][] {
  const parts: number[][] = [];
  let P: number[] = [];
  let [x, y] = [0, 0];
  for (const c of commands) {
    if (c.op === 'M') parts.push((P = [c.x, c.y]));
    else if (c.op === 'L') {
      const m = open ? Math.ceil(Math.hypot(c.x - x, c.y - y) / 0.08) || 1 : 1;
      for (let i = 1; i <= m; i++) P.push(x + ((c.x - x) * i) / m, y + ((c.y - y) * i) / m);
    } else if (c.op === 'C') {
      const length = Math.hypot(c.x1 - x, c.y1 - y) + Math.hypot(c.x2 - c.x1, c.y2 - c.y1) + Math.hypot(c.x - c.x2, c.y - c.y2);
      const m = Math.max(4, Math.min(40, Math.ceil(length / 0.08)));
      for (let i = 1; i <= m; i++) {
        const t = i / m;
        const s = 1 - t;
        P.push(
          s * s * s * x + 3 * s * s * t * c.x1 + 3 * s * t * t * c.x2 + t * t * t * c.x,
          s * s * s * y + 3 * s * s * t * c.y1 + 3 * s * t * t * c.y2 + t * t * t * c.y,
        );
      }
    }
    if (c.op !== 'Z') {
      x = P[P.length - 2];
      y = P[P.length - 1];
    }
  }
  return parts;
}

/** A place on the page, in mm: below 0 where something nearer covers it, about as many mm as it is inside. */
export type Cover = (x: number, y: number) => number;

/**
 * The same paths with the covered part cut away. Paths that do not reach it are returned as they are. A
 * filled shape is traced again on a fine grid of its own.
 */
export function cutPaths(items: readonly VectorPathItem[], cover: Cover): VectorPathItem[] {
  return items.flatMap((item) => {
    const open = !item.fill;
    const parts = flatten(item.commands, open);
    let [xa, ya, xb, yb] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of parts)
      for (let i = 0; i < p.length; i += 2) {
        xa = Math.min(xa, p[i]);
        xb = Math.max(xb, p[i]);
        ya = Math.min(ya, p[i + 1]);
        yb = Math.max(yb, p[i + 1]);
      }
    const cell = Math.max(0.06, Math.sqrt(((xb - xa) * (yb - ya)) / 40000));
    let hit = false;
    for (let y = ya; !hit && y <= yb + cell; y += 2 * cell)
      for (let x = xa; x <= xb + cell; x += 2 * cell)
        if (cover(x, y) < 0) {
          hit = true;
          break;
        }
    if (!hit) return [item];
    const commands = open ? cutLines(parts, cover) : cutShape(parts, cover, cell, xa, ya, xb, yb);
    return commands.length ? [{ ...item, commands }] : [];
  });
}
function cutLines(parts: readonly number[][], cover: Cover): PathCommand[] {
  const out: PathCommand[] = [];
  for (const p of parts) {
    let run: number[] = [];
    const end = (): void => {
      if (run.length >= 4) out.push(...smoothLine(run));
      run = [];
    };
    for (let i = 0; i < p.length; i += 2) {
      if (cover(p[i], p[i + 1]) >= 0) run.push(p[i], p[i + 1]);
      else end();
    }
    end();
  }
  return out;
}
function cutShape(parts: readonly number[][], cover: Cover, cell: number, xa: number, ya: number, xb: number, yb: number): PathCommand[] {
  const w = Math.ceil((xb - xa) / cell) + 5;
  const h = Math.ceil((yb - ya) / cell) + 5;
  // distance to the edge near it, and which cells are inside
  const D = new Float32Array(w * h).fill(2);
  const inside = new Uint8Array(w * h);
  for (const p of parts)
    for (let i = 0, n = p.length / 2; i < n; i++) {
      const k = (i + 1) % n;
      const ax = (p[2 * i] - xa) / cell + 2;
      const ay = (p[2 * i + 1] - ya) / cell + 2;
      const bx = (p[2 * k] - xa) / cell + 2;
      const by = (p[2 * k + 1] - ya) / cell + 2;
      const dx = bx - ax;
      const dy = by - ay;
      const m2 = dx * dx + dy * dy;
      if (m2 === 0) continue;
      for (let y = Math.max(0, Math.floor(Math.min(ay, by) - 2)); y <= Math.min(h - 1, Math.max(ay, by) + 2); y++)
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - 2)); x <= Math.min(w - 1, Math.max(ax, bx) + 2); x++) {
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / m2));
          const e = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          if (e < D[y * w + x]) D[y * w + x] = e;
        }
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by))); y < Math.min(h, Math.max(ay, by)); y++) {
        const x0 = ax + ((y - ay) / dy) * dx;
        for (let x = Math.max(0, Math.ceil(x0)); x < w; x++) inside[y * w + x] ^= 1;
      }
    }
  const T = new Float32Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const border = i < 1 || j < 1 || i > w - 2 || j > h - 2;
      T[k] = border ? -1 : Math.min(inside[k] ? D[k] : -D[k], cover(xa + (i - 2) * cell, ya + (j - 2) * cell) / cell);
      if (T[k] === 0) T[k] = -1e-3;
    }
  const out: PathCommand[] = [];
  for (const loop of traceLoops(T, w, h)) {
    const Q: number[] = [];
    for (let i = 0; i < loop.xs.length; i++) Q.push(xa + (loop.xs[i] - 2) * cell, ya + (loop.ys[i] - 2) * cell);
    addLoop(out, fitLoop(Q, TOLERANCE), TOLERANCE);
  }
  return out;
}
