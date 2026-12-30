/**
 * Matching one structure onto another: the turn and shift that lay the Cα atoms of a chosen part of one
 * onto the same residues of the other with the least squared distance (Horn's quaternion method, J. Opt.
 * Soc. Am. A 4, 629, 1987). It can never give a mirror image.
 */

import { movePoint, eigenPairs, turnDegrees, turnPoint, type RigidMove, type Turn, type Vec3 } from './geometry.js';
import { atomPosition, moveStructure, type StructureModel } from './model.js';
import { inRange, rangeText, type ResidueRange } from './ranges.js';

export interface PointFit {
  /** Lays the first points on the second. */
  move: RigidMove;
  /** Å, over all pairs, after the move. */
  rmsd: number;
  /** How far the move turns, 0 to 180 degrees. */
  degrees: number;
  /** False when the points lie on one line (or in one spot), so that more than one turn fits equally well. */
  determined: boolean;
}

export function fitPoints(from: readonly Vec3[], to: readonly Vec3[]): PointFit {
  const n = from.length;
  if (to.length !== n) throw new Error('Matching needs the same number of points on both sides');
  if (n < 3) throw new Error(`Matching needs at least three pairs of atoms (there ${n === 1 ? 'is' : 'are'} ${n})`);
  const mean = (p: readonly Vec3[]): Vec3 => [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / n) as Vec3;
  const [a, b] = [mean(from), mean(to)];
  const s = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < n; i++) for (let p = 0; p < 3; p++) for (let q = 0; q < 3; q++) s[p][q] += (from[i][p] - a[p]) * (to[i][q] - b[q]);
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = s;
  const eigen = eigenPairs([
    [xx + yy + zz, yz - zy, zx - xz, xy - yx],
    [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, yy - xx - zz, yz + zy],
    [xy - yx, zx + xz, yz + zy, zz - xx - yy],
  ]);
  const [w, x, y, z] = eigen[0].vector;
  const turn: Turn = [
    [w * w + x * x - y * y - z * z, 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), w * w - x * x + y * y - z * z, 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), w * w - x * x - y * y + z * z],
  ];
  const c = turnPoint(turn, a);
  const move: RigidMove = { turn, shift: [b[0] - c[0], b[1] - c[1], b[2] - c[2]] };
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const p = movePoint(move, from[i]);
    sum += (p[0] - to[i][0]) ** 2 + (p[1] - to[i][1]) ** 2 + (p[2] - to[i][2]) ** 2;
  }
  return {
    move,
    rmsd: Math.sqrt(sum / n),
    degrees: turnDegrees(turn),
    determined: eigen[0].value - eigen[1].value > 1e-9 * Math.max(Math.abs(eigen[0].value), Math.abs(eigen[3].value)),
  };
}

export interface MatchOptions {
  /** The part to match on, by the moving structure's own chain names and numbers. Default: everything both have. */
  on?: ResidueRange;
  /** Which chain goes on which, moving → fixed, such as { A: 'B' }. Default: chains of the same name. Chains not named are left out. */
  chains?: Readonly<Record<string, string>>;
  /** Added to the moving structure's residue numbers to get the fixed one's, for files that count differently. */
  numberShift?: number;
}
export interface ResiduePair {
  /** Indices into the residues of the moving and of the fixed structure. */
  moving: number;
  fixed: number;
}

/** Residues with a Cα that have the same chain, number and insertion code in both structures. */
export function pairResidues(moving: StructureModel, fixed: StructureModel, options: MatchOptions = {}): ResiduePair[] {
  const { on, chains, numberShift = 0 } = options;
  const at = new Map<string, number>();
  for (const r of fixed.residues) {
    const key = `${r.chainId}|${r.number}|${r.insertion}`;
    if (r.ca >= 0 && !at.has(key)) at.set(key, r.index);
  }
  const out: ResiduePair[] = [];
  for (const r of moving.residues) {
    if (r.ca < 0 || (on && !inRange(on, r))) continue;
    const chain = chains ? (Object.hasOwn(chains, r.chainId) ? chains[r.chainId] : undefined) : r.chainId;
    const partner = chain === undefined ? undefined : at.get(`${chain}|${r.number + numberShift}|${r.insertion}`);
    if (partner !== undefined) out.push({ moving: r.index, fixed: partner });
  }
  return out;
}

export interface ResidueMovement extends ResiduePair {
  /** Å between the two Cα atoms. */
  distance: number;
}
/** How far apart the Cα atoms of the two structures are, as they stand. Match first. */
export function residueMovement(moving: StructureModel, fixed: StructureModel, options: MatchOptions = {}): ResidueMovement[] {
  return pairResidues(moving, fixed, options).map((p) => {
    const [a, b] = [atomPosition(moving, moving.residues[p.moving].ca), atomPosition(fixed, fixed.residues[p.fixed].ca)];
    return { ...p, distance: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) };
  });
}

export interface StructureMatch extends PointFit {
  /** The whole moving structure, moved. */
  structure: StructureModel;
  /** The pairs that were matched. */
  pairs: ResiduePair[];
  /** Matched pairs whose residue names differ. Many of them mean the numbers do not fit: see `numberShift`. */
  differentNames: number;
  /** Movement of every residue both structures have, also outside the matched part, after matching. */
  movement: ResidueMovement[];
}

/** Lays `moving` onto `fixed` by the Cα atoms of a chosen part. Neither structure given is changed. */
export function matchStructures(moving: StructureModel, fixed: StructureModel, options: MatchOptions = {}): StructureMatch {
  const pairs = pairResidues(moving, fixed, options);
  if (pairs.length < 3) {
    const what = options.on ? rangeText(options.on) : 'the two structures';
    throw new Error(`Matching needs at least three residues that both structures have. There ${pairs.length === 1 ? 'is' : 'are'} ${pairs.length} in ${what}`);
  }
  const fit = fitPoints(
    pairs.map((p) => atomPosition(moving, moving.residues[p.moving].ca)),
    pairs.map((p) => atomPosition(fixed, fixed.residues[p.fixed].ca)),
  );
  const structure = moveStructure(moving, fit.move);
  return {
    ...fit,
    structure,
    pairs,
    differentNames: pairs.filter((p) => moving.residues[p.moving].name !== fixed.residues[p.fixed].name).length,
    movement: residueMovement(structure, fixed, { ...options, on: undefined }),
  };
}
