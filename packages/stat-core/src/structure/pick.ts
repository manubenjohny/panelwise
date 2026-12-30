/**
 * Which residue is under a point of the drawing. Atoms count as balls of their usual radius, and the ball
 * surface nearest the viewer wins.
 *
 * A depth grid answers nearly every question at once: each cell keeps the atom nearest the viewer at its
 * middle. An atom seen only through a gap narrower than a cell would be missed, so a short list of the
 * atoms over each 4 Å tile, the front ones first, settles the answer exactly.
 */

import type { StructureModel, StructureResidue } from './model.js';
import { fromPage, type PageFrame, type ScreenAtoms } from './view.js';

const RADIUS: Readonly<Record<string, number>> = { C: 1.7, N: 1.55, O: 1.52, S: 1.8, P: 1.8 };
const ION_RADIUS = 1.9;
/** Radius in Å used for finding what is under a point. */
export function pickRadius(residue: StructureResidue, element: string): number {
  return residue.kind === 'ion' ? ION_RADIUS : (RADIUS[element] ?? 1.7);
}

export interface PickedAtom {
  /** Indices into `model.residues` and the atom table. */
  residue: number;
  atom: number;
  /** Å toward the viewer of the surface that was hit. */
  depth: number;
}

export interface ResiduePicker {
  /** What is at (u, v) in Å on the screen, or null. */
  at(u: number, v: number): PickedAtom | null;
  /** What is at a point of the page, in mm, or null. */
  atPage(frame: PageFrame, x: number, y: number): PickedAtom | null;
}

export interface PickerOptions {
  /** Residues that can be picked. Default: all, ligands and ions too. Leave out what is not drawn. */
  include?: (residue: StructureResidue) => boolean;
  /** Cell of the depth grid in Å. Default 0.5; made larger when the molecule is very large. */
  cell?: number;
}

const MAX_CELLS = 4_000_000;
const TILE = 4;

/** Prepares picking for one view. Build it once per view (about 0.1 s for 20,000 atoms); each pick then takes about a microsecond. */
export function createPicker(model: StructureModel, screen: ScreenAtoms, options: PickerOptions = {}): ResiduePicker {
  const { u, v, w } = screen;
  const atoms: number[] = [];
  const radius = new Float64Array(model.atoms.count);
  let [u0, v0, u1, v1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of model.residues) {
    if (options.include && !options.include(r)) continue;
    for (let a = r.atomStart; a < r.atomEnd; a++) {
      atoms.push(a);
      const q = (radius[a] = pickRadius(r, model.atoms.element[a]));
      u0 = Math.min(u0, u[a] - q);
      v0 = Math.min(v0, v[a] - q);
      u1 = Math.max(u1, u[a] + q);
      v1 = Math.max(v1, v[a] + q);
    }
  }
  if (!atoms.length) return { at: () => null, atPage: () => null };

  let cell = options.cell !== undefined && options.cell > 0 ? options.cell : 0.5;
  cell = Math.max(cell, Math.sqrt(((u1 - u0) * (v1 - v0)) / MAX_CELLS), (u1 - u0) / MAX_CELLS, (v1 - v0) / MAX_CELLS);
  const width = Math.ceil((u1 - u0) / cell) + 1;
  const height = Math.ceil((v1 - v0) / cell) + 1;
  const depth = new Float32Array(width * height).fill(-Infinity);
  const who = new Int32Array(width * height).fill(-1);
  for (const a of atoms) {
    const [cu, cv, r] = [(u[a] - u0) / cell, (v[a] - v0) / cell, radius[a] / cell];
    for (let j = Math.max(0, Math.ceil(cv - r)); j <= Math.min(height - 1, cv + r); j++)
      for (let i = Math.max(0, Math.ceil(cu - r)); i <= Math.min(width - 1, cu + r); i++) {
        const q = r * r - (i - cu) ** 2 - (j - cv) ** 2;
        if (q < 0) continue;
        const z = w[a] + Math.sqrt(q) * cell;
        const k = j * width + i;
        if (z > depth[k]) {
          depth[k] = z;
          who[k] = a;
        }
      }
  }

  const across = Math.ceil((u1 - u0) / TILE) + 1;
  const tiles = new Map<number, number[]>();
  for (const a of atoms)
    for (let j = Math.floor((v[a] - radius[a] - v0) / TILE); j <= (v[a] + radius[a] - v0) / TILE; j++)
      for (let i = Math.floor((u[a] - radius[a] - u0) / TILE); i <= (u[a] + radius[a] - u0) / TILE; i++) {
        const list = tiles.get(j * across + i);
        if (list) list.push(a);
        else tiles.set(j * across + i, [a]);
      }
  for (const list of tiles.values()) list.sort((a, b) => w[b] + radius[b] - w[a] - radius[a] || a - b);

  /** Height of the atom's surface over a point, -Infinity beside it. */
  const surface = (a: number, pu: number, pv: number): number => {
    const q = radius[a] * radius[a] - (u[a] - pu) ** 2 - (v[a] - pv) ** 2;
    return q < 0 ? -Infinity : w[a] + Math.sqrt(q);
  };
  const at = (pu: number, pv: number): PickedAtom | null => {
    if (!(pu >= u0 && pu <= u1 && pv >= v0 && pv <= v1)) return null;
    let best = -1;
    let z = -Infinity;
    const [ci, cj] = [Math.round((pu - u0) / cell), Math.round((pv - v0) / cell)];
    for (let j = Math.max(0, cj - 1); j <= Math.min(height - 1, cj + 1); j++)
      for (let i = Math.max(0, ci - 1); i <= Math.min(width - 1, ci + 1); i++) {
        const a = who[j * width + i];
        if (a < 0) continue;
        const q = surface(a, pu, pv);
        if (q > z) [best, z] = [a, q];
      }
    for (const a of tiles.get(Math.floor((pv - v0) / TILE) * across + Math.floor((pu - u0) / TILE)) ?? []) {
      if (w[a] + radius[a] <= z) break;
      const q = surface(a, pu, pv);
      if (q > z) [best, z] = [a, q];
    }
    return best < 0 ? null : { residue: model.atoms.residue[best], atom: best, depth: z };
  };
  return { at, atPage: (frame, x, y) => at(...fromPage(frame, x, y)) };
}
