/**
 * Small 3-D geometry for molecular structures: points, turns and rigid moves.
 *
 * All lengths are in ångström and all angles in degrees. A `Turn` is a proper rotation written row by
 * row; a `RigidMove` is `new = turn · old + shift`. Pure functions: nothing given is ever changed.
 */

import { matFrom2D, symmetricEigen } from '../math/linalg.js';

export type Vec3 = [number, number, number];
export type Turn = [Vec3, Vec3, Vec3];

/** new = turn · old + shift (Å). */
export interface RigidMove {
  turn: Turn;
  shift: Vec3;
}

export const NO_TURN: Turn = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const NO_MOVE: RigidMove = { turn: NO_TURN, shift: [0, 0, 0] };

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
export function subtract3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
export function distance3(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}
/** The direction of `v` with length 1. A vector of length 0 has no direction and is an error. */
export function unit3(v: Vec3): Vec3 {
  const m = Math.hypot(v[0], v[1], v[2]);
  if (!(m > 0) || !Number.isFinite(m)) throw new Error('A direction needs a length above zero');
  return [v[0] / m, v[1] / m, v[2] / m];
}

export function turnPoint(turn: Turn, p: Vec3): Vec3 {
  return [dot3(turn[0], p), dot3(turn[1], p), dot3(turn[2], p)];
}
export function movePoint(move: RigidMove, p: Vec3): Vec3 {
  const q = turnPoint(move.turn, p);
  return [q[0] + move.shift[0], q[1] + move.shift[1], q[2] + move.shift[2]];
}

/** The turn "`first`, then `then`". */
export function combineTurns(then: Turn, first: Turn): Turn {
  const row = (r: Vec3): Vec3 => [
    r[0] * first[0][0] + r[1] * first[1][0] + r[2] * first[2][0],
    r[0] * first[0][1] + r[1] * first[1][1] + r[2] * first[2][1],
    r[0] * first[0][2] + r[1] * first[1][2] + r[2] * first[2][2],
  ];
  return [row(then[0]), row(then[1]), row(then[2])];
}
/** The move "`first`, then `then`". */
export function combineMoves(then: RigidMove, first: RigidMove): RigidMove {
  return { turn: combineTurns(then.turn, first.turn), shift: movePoint(then, first.shift) };
}
/** The move that undoes `move`. */
export function undoMove(move: RigidMove): RigidMove {
  const t = move.turn;
  const back: Turn = [[t[0][0], t[1][0], t[2][0]], [t[0][1], t[1][1], t[2][1]], [t[0][2], t[1][2], t[2][2]]];
  const s = turnPoint(back, move.shift);
  return { turn: back, shift: [-s[0], -s[1], -s[2]] };
}

/** A right-handed turn by `degrees` around the direction `axis`, about the point `center`. */
export function turnAbout(axis: Vec3, degrees: number, center: Vec3 = [0, 0, 0]): RigidMove {
  const [x, y, z] = unit3(axis);
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const k = 1 - c;
  const turn: Turn = [
    [c + x * x * k, x * y * k - z * s, x * z * k + y * s],
    [y * x * k + z * s, c + y * y * k, y * z * k - x * s],
    [z * x * k - y * s, z * y * k + x * s, c + z * z * k],
  ];
  return { turn, shift: subtract3(center, turnPoint(turn, center)) };
}

/** How far a turn turns, 0 to 180 degrees. */
export function turnDegrees(t: Turn): number {
  const sine = Math.hypot(t[2][1] - t[1][2], t[0][2] - t[2][0], t[1][0] - t[0][1]);
  return (Math.atan2(sine, t[0][0] + t[1][1] + t[2][2] - 1) * 180) / Math.PI;
}

/** True for a proper rotation: rows of length 1, at right angles, and not a mirror image. */
export function isTurn(t: Turn, tolerance = 1e-6): boolean {
  if (!t.every((r) => r.every(Number.isFinite))) return false;
  const near = (a: number, b: number): boolean => Math.abs(a - b) <= tolerance;
  return (
    t.every((r) => near(dot3(r, r), 1)) &&
    near(dot3(t[0], t[1]), 0) &&
    near(dot3(t[0], t[2]), 0) &&
    near(dot3(t[1], t[2]), 0) &&
    dot3(cross3(t[0], t[1]), t[2]) > 0
  );
}

export interface EigenPair {
  value: number;
  vector: number[];
}

/** Eigenvalues and unit eigenvectors of a small symmetric matrix, the largest value first. */
export function eigenPairs(matrix: readonly (readonly number[])[]): EigenPair[] {
  const { eigenvalues, eigenvectors } = symmetricEigen(matFrom2D(matrix));
  const n = matrix.length;
  return Array.from(eigenvalues, (value, c) => ({ value, vector: matrix.map((_, r) => eigenvectors.data[r * n + c]) }));
}
