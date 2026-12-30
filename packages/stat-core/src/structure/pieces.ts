/**
 * Movable pieces of a structure. A piece is a chain or a stretch of one with its own place: a turn, a shift
 * and a scale relative to the structure. It moves as one rigid body and is never bent.
 *
 * The structure itself is never changed: `applyPieces` makes a moved copy, what was changed is read from
 * the pieces (`whatChanged`), and `backToStructure` takes the places away again.
 */

import { isTurn, movePoint, NO_TURN, turnDegrees, turnPoint, type RigidMove, type Turn, type Vec3 } from './geometry.js';
import { atomPosition, withCoordinates, type StructureModel } from './model.js';
import { inRange, rangeText, type ResidueRange } from './ranges.js';

export interface StructurePiece {
  /** Stays the same for the life of the piece. */
  id: string;
  /** Shown to the user and used in `whatChanged`: "Domain II". */
  name: string;
  part: ResidueRange;
  /** Turn about the middle of the piece, in the file's frame. */
  turn?: Turn;
  /** Å, in the file's frame. */
  shift?: Vec3;
  /** 1 is its real size. Drawn larger or smaller about its middle. */
  scale?: number;
}

/** A stretch drawn between two pieces of one chain that were moved apart. It is not in the structure. */
export interface PieceCord {
  /** Index of the chain. */
  chain: number;
  /** Indices of the two residues it joins. */
  from: number;
  to: number;
  /** Always true: cords share the look of everything that does not come from coordinates. */
  notInStructure: true;
  /** A smooth line in the file's frame, from the one residue to the other. */
  points: Vec3[];
}

export interface MovedPieces {
  structure: StructureModel;
  cords: PieceCord[];
}

/** Whether a piece is anywhere but in its place at its real size. */
export function isMoved(piece: StructurePiece): boolean {
  const { turn, shift, scale } = piece;
  return (scale !== undefined && scale !== 1) || !!shift?.some((v) => v !== 0) || !!turn?.some((r, i) => r.some((v, k) => v !== NO_TURN[i][k]));
}

/** The piece with this id, or without an id all of them, back in the place the structure gives. */
export function backToStructure(pieces: readonly StructurePiece[], id?: string): StructurePiece[] {
  return pieces.map((p) => {
    if (id !== undefined && p.id !== id) return p;
    const { turn: _turn, shift: _shift, scale: _scale, ...rest } = p;
    return rest;
  });
}

/** The middle of a piece in the structure, which its turn and scale are about: the mean of its Cα atoms. */
export function pieceMiddle(model: StructureModel, piece: StructurePiece): Vec3 {
  let n = 0;
  const sum: Vec3 = [0, 0, 0];
  for (let i = 0; i < model.heteroStart; i++) {
    const r = model.residues[i];
    if (!inRange(piece.part, r)) continue;
    const p = atomPosition(model, r.anchor);
    n++;
    for (let k = 0; k < 3; k++) sum[k] += p[k];
  }
  if (!n) throw new Error(`${piece.name} (${rangeText(piece.part)}) has no residues in this structure`);
  return [sum[0] / n, sum[1] / n, sum[2] / n];
}

/**
 * Moves the pieces. A residue that two pieces claim goes with the first. Ligands and ions go with the
 * residue nearest to them. Residues in no piece, and pieces that were not moved, keep their coordinates to
 * the last digit.
 */
export function applyPieces(model: StructureModel, pieces: readonly StructurePiece[]): MovedPieces {
  // a scaled turn is not rigid, but moves points in the same way
  const moves = pieces.map((p): RigidMove | null => {
    const { turn = NO_TURN, shift = [0, 0, 0], scale = 1 } = p;
    if (!isTurn(turn)) throw new Error(`The turn of ${p.name} is not a rotation`);
    if (!shift.every(Number.isFinite)) throw new Error(`The shift of ${p.name} is not a number`);
    if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`The size of ${p.name} has to be above zero`);
    const middle = pieceMiddle(model, p);
    if (!isMoved(p)) return null;
    const m = turn.map((r) => r.map((v) => v * scale)) as Turn;
    const c = turnPoint(m, middle);
    return { turn: m, shift: [0, 1, 2].map((k) => middle[k] + shift[k] - c[k]) as Vec3 };
  });
  if (moves.every((m) => m === null)) return { structure: model, cords: [] };

  const owner = new Int32Array(model.residues.length).fill(-1);
  for (let i = 0; i < model.heteroStart; i++) owner[i] = pieces.findIndex((p) => inRange(p.part, model.residues[i]));
  const nearest = nearestResidues(model);
  for (let i = model.heteroStart; i < owner.length; i++) if (nearest[i - model.heteroStart] >= 0) owner[i] = owner[nearest[i - model.heteroStart]];

  const [x, y, z] = [model.atoms.x.slice(), model.atoms.y.slice(), model.atoms.z.slice()];
  model.residues.forEach((r, i) => {
    const move = owner[i] < 0 ? null : moves[owner[i]];
    if (move) for (let a = r.atomStart; a < r.atomEnd; a++) [x[a], y[a], z[a]] = movePoint(move, atomPosition(model, a));
  });
  const structure = withCoordinates(model, x, y, z);

  const cords: PieceCord[] = [];
  const gap = (m: StructureModel, i: number): number => {
    const [a, b] = [atomPosition(m, m.residues[i - 1].anchor), atomPosition(m, m.residues[i].anchor)];
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  };
  for (const chain of model.chains)
    for (let i = chain.residueStart + 1; i < chain.residueEnd; i++) {
      if (owner[i - 1] === owner[i] || Math.abs(gap(structure, i) - gap(model, i)) < 0.5) continue;
      cords.push({ chain: chain.index, from: i - 1, to: i, notInStructure: true, points: cordPoints(structure, owner, i) });
    }
  return { structure, cords };
}

const CORD_STEPS = 40;

/** A smooth line from residue i - 1 to residue i that leaves each end along the chain. */
function cordPoints(model: StructureModel, owner: Int32Array, i: number): Vec3[] {
  const at = (k: number): Vec3 => atomPosition(model, model.residues[k].anchor);
  // the direction over up to four residues of the piece, about one turn of a helix: that of the helix, not of one bond
  const back = (k: number, step: number): number => {
    let q = k;
    for (let s = 0; s < 4; s++) {
      if (model.residues[q + step]?.chain !== model.residues[k].chain || owner[q + step] !== owner[k]) break;
      q += step;
    }
    return q;
  };
  const [a, b] = [at(i - 1), at(i)];
  const direction = (from: Vec3, to: Vec3): Vec3 => {
    const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const m = Math.hypot(...d);
    return m > 0 ? [d[0] / m, d[1] / m, d[2] / m] : [0, 0, 0];
  };
  const [behind, ahead] = [back(i - 1, -1), back(i, 1)];
  // a piece of one residue has no direction of its own; the cord then heads straight for the other end
  const leave = behind === i - 1 ? direction(a, b) : direction(at(behind), a);
  const arrive = ahead === i ? direction(a, b) : direction(b, at(ahead));
  const reach = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) * 0.4;
  const points: Vec3[] = [];
  for (let q = 0; q <= CORD_STEPS; q++) {
    const t = q / CORD_STEPS;
    const s = 1 - t;
    points.push(
      [0, 1, 2].map((k) => s * s * s * a[k] + 3 * s * s * t * (a[k] + leave[k] * reach) + 3 * s * t * t * (b[k] - arrive[k] * reach) + t * t * t * b[k]) as Vec3,
    );
  }
  return points;
}

/** For every ligand and ion, the chain residue with the atom nearest to any of its atoms (-1 when there are no chains). */
function nearestResidues(model: StructureModel): number[] {
  const out: number[] = [];
  if (model.heteroStart === model.residues.length) return out;
  const { x, y, z, residue } = model.atoms;
  const end = model.heteroStart ? model.residues[model.heteroStart - 1].atomEnd : 0;
  // atoms sorted into boxes of 6 Å; a neighbor within 6 Å is always in the same box or one beside it
  const BOX = 6;
  const boxes = new Map<number, number[]>();
  const key = (i: number, j: number, k: number): number => (i + 65_536) * 17_179_869_184 + (j + 65_536) * 131_072 + (k + 65_536);
  for (let a = 0; a < end; a++) {
    const q = key(Math.floor(x[a] / BOX), Math.floor(y[a] / BOX), Math.floor(z[a] / BOX));
    const list = boxes.get(q);
    if (list) list.push(a);
    else boxes.set(q, [a]);
  }
  for (const r of model.residues.slice(model.heteroStart)) {
    let best = -1;
    let far = Infinity;
    const look = (h: number, a: number): void => {
      const d = (x[a] - x[h]) ** 2 + (y[a] - y[h]) ** 2 + (z[a] - z[h]) ** 2;
      if (d < far || (d === far && a < best)) [best, far] = [a, d];
    };
    for (let h = r.atomStart; h < r.atomEnd; h++) {
      const [i, j, k] = [Math.floor(x[h] / BOX), Math.floor(y[h] / BOX), Math.floor(z[h] / BOX)];
      for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) for (let s = -1; s <= 1; s++) for (const a of boxes.get(key(i + p, j + q, k + s)) ?? []) look(h, a);
    }
    if (far > BOX * BOX) for (let h = r.atomStart; h < r.atomEnd; h++) for (let a = 0; a < end; a++) look(h, a);
    out.push(best < 0 ? -1 : residue[best]);
  }
  return out;
}

/**
 * What was changed, for the Source part and the legend: "Domain II moved 14.0 Å and turned 20° from its
 * place in <source>". '' when every piece is in its place. Changes too small to see (under 0.05 Å, half a
 * degree, half a percent) are not mentioned.
 */
export function whatChanged(pieces: readonly StructurePiece[], source: string): string {
  const sentences: string[] = [];
  for (const p of pieces) {
    const far = p.shift ? Math.hypot(...p.shift) : 0;
    const degrees = p.turn ? turnDegrees(p.turn) : 0;
    const scale = p.scale ?? 1;
    const done: string[] = [];
    if (far >= 0.05) done.push(`moved ${far.toFixed(1)} Å`);
    if (degrees >= 0.5) done.push(`turned ${Math.round(degrees)}°`);
    const parts: string[] = [];
    if (done.length) parts.push(`${done.join(' and ')} from its place in ${source}`);
    if (Math.abs(scale - 1) >= 0.005) parts.push(`drawn at ${Math.round(scale * 100)}% of its size`);
    if (parts.length) sentences.push(`${p.name} ${parts.join(', ')}`);
  }
  return sentences.join('; ');
}
