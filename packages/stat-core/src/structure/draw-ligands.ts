/**
 * The ligands of a structure drawing: the small molecules bound to the chains. They are drawn over the bodies,
 * as the ions are, because a picture that shows them is made to show them.
 *
 * - `sticks`: a line along every bond, with one dark outline around the whole ligand
 * - `shape`: one flat shape made of its atoms, for sizes at which sticks cannot be read
 *
 * Bonds are worked out from the distances between atoms: files do not list them for most ligands.
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorPathItem } from '../scene/vector.js';
import type { LineWeights } from './draw-body.js';
import { darker, hexColor } from './draw-colors.js';
import { circlePath, lineMm, lineTo, moveTo, round3 } from './draw-paths.js';
import { heteroResidues, type StructureModel, type StructureResidue } from './model.js';
import { toPage, type PageFrame, type ScreenAtoms } from './view.js';

export type LigandLook = 'sticks' | 'shape';

export interface LigandOptions {
  show: LigandLook;
  /** Residue names as in the file (`ATP`, `HEM`). Absent: every ligand. */
  names?: readonly string[];
  /** `#rrggbb`. Absent: `LIGAND_COLOR`. */
  color?: string;
}

export const LIGAND_COLOR = '#d9a514';

/** Å. Two atoms closer than this are bonded; sulfur, phosphorus, halogens and metals reach farther. */
const BOND = { light: 1.95, heavy: 2.45 };
const LIGHT = new Set(['C', 'N', 'O', 'F', 'B']);
/** Sizes in Å, with the smallest they may be on the page. */
const STICK = { width: 0.7, smallestPt: 0.6 };
const ATOM = { radius: 1.5, smallestMm: 0.25, lone: 0.9 };

/** The ligands a drawing shows, in the order of the file. */
export function shownLigands(model: StructureModel, options: LigandOptions | undefined): StructureResidue[] {
  if (!options) return [];
  const only = options.names ? new Set(options.names) : null;
  return heteroResidues(model).filter((r) => r.kind === 'ligand' && (!only || only.has(r.name)));
}

/** The names of the ligands of a structure with how many of each there are, the most frequent first. */
export function ligandNames(model: StructureModel): { name: string; count: number; atoms: number }[] {
  const found = new Map<string, { name: string; count: number; atoms: number }>();
  for (const r of heteroResidues(model)) {
    if (r.kind !== 'ligand') continue;
    const entry = found.get(r.name) ?? { name: r.name, count: 0, atoms: 0 };
    entry.count++;
    entry.atoms = Math.max(entry.atoms, r.atomEnd - r.atomStart);
    found.set(r.name, entry);
  }
  return [...found.values()].sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

/** The ligands as paths, the farthest first. Each ligand, with what is bonded to it, is one outline and one fill. */
export function drawLigands(model: StructureModel, ligands: readonly StructureResidue[], screen: ScreenAtoms, frame: PageFrame, lines: LineWeights, options: LigandOptions): VectorPathItem[] {
  const color = hexColor(options.color ?? LIGAND_COLOR);
  const ink = darker(color, 0.55);
  const atoms: number[] = [];
  for (const r of ligands) for (let a = r.atomStart; a < r.atomEnd; a++) if (model.atoms.element[a] !== 'H' && model.atoms.element[a] !== 'D') atoms.push(a);
  if (!atoms.length) return [];

  // ---- bonds, by distance: neighbors are looked up in a grid of cells as large as the longest bond
  const cell = BOND.heavy;
  const key = (i: number, j: number, k: number): string => `${i},${j},${k}`;
  const at = (a: number): [number, number, number] => [Math.floor(screen.u[a] / cell), Math.floor(screen.v[a] / cell), Math.floor(screen.w[a] / cell)];
  const cells = new Map<string, number[]>();
  atoms.forEach((a, n) => {
    const k = key(...at(a));
    const list = cells.get(k);
    if (list) list.push(n);
    else cells.set(k, [n]);
  });
  const group = atoms.map((_, n) => n);
  const top = (n: number): number => {
    while (group[n] !== n) n = group[n] = group[group[n]];
    return n;
  };
  const bonds: [number, number][] = [];
  atoms.forEach((a, n) => {
    const [i, j, k] = at(a);
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++)
          for (const m of cells.get(key(i + di, j + dj, k + dk)) ?? []) {
            if (m <= n) continue;
            const b = atoms[m];
            const limit = LIGHT.has(model.atoms.element[a]) && LIGHT.has(model.atoms.element[b]) ? BOND.light : BOND.heavy;
            const d = Math.hypot(screen.u[a] - screen.u[b], screen.v[a] - screen.v[b], screen.w[a] - screen.w[b]);
            if (d > limit || d < 0.4) continue;
            bonds.push([n, m]);
            group[top(n)] = top(m);
          }
  });

  // ---- one piece for each ligand with all that is bonded to it
  const pieces = new Map<number, { atoms: number[]; bonds: [number, number][]; bonded: Set<number> }>();
  const pieceOf = (n: number) => {
    const t = top(n);
    let p = pieces.get(t);
    if (!p) pieces.set(t, (p = { atoms: [], bonds: [], bonded: new Set() }));
    return p;
  };
  atoms.forEach((_, n) => pieceOf(n).atoms.push(n));
  for (const [n, m] of bonds) {
    const p = pieceOf(n);
    p.bonds.push([n, m]);
    p.bonded.add(n).add(m);
  }
  const page = (n: number): [number, number] => toPage(frame, screen.u[atoms[n]], screen.v[atoms[n]]);
  const depth = (list: readonly number[]): number => list.reduce((s, n) => s + screen.w[atoms[n]], 0) / list.length;
  const rim = lineMm(lines.inner);
  const stick = round3(Math.max(lineMm(STICK.smallestPt), STICK.width * frame.scale));
  const ball = (share: number): number => Math.max(ATOM.smallestMm, share * frame.scale);
  const filled = (commands: PathCommand[], tone: string): VectorPathItem => ({ type: 'path', commands, fill: { type: 'solid', color: tone } });
  const stroked = (commands: PathCommand[], tone: string, width: number): VectorPathItem => ({ type: 'path', commands, fill: null, stroke: { paint: { type: 'solid', color: tone }, width: round3(width), lineCap: 'round', lineJoin: 'round' } });
  const discs = (list: readonly number[], r: number): PathCommand[] => list.flatMap((n) => circlePath(...page(n), r));

  return [...pieces.values()]
    .sort((p, q) => depth(p.atoms) - depth(q.atoms))
    .flatMap((p): VectorPathItem[] => {
      if (options.show === 'shape') {
        const r = ball(ATOM.radius);
        return [filled(discs(p.atoms, r + rim), ink), filled(discs(p.atoms, r), color)];
      }
      const along: PathCommand[] = p.bonds.flatMap(([n, m]) => [moveTo(...page(n)), lineTo(...page(m))]);
      // an atom with no bond (a single atom that is not an ion, or one too far from the rest) is a small ball
      const lone = p.atoms.filter((n) => !p.bonded.has(n));
      const r = ball(ATOM.lone);
      return [
        ...(along.length ? [stroked(along, ink, stick + 2 * rim)] : []),
        ...(lone.length ? [filled(discs(lone, r + rim), ink)] : []),
        ...(along.length ? [stroked(along, color, stick)] : []),
        ...(lone.length ? [filled(discs(lone, r), color)] : []),
      ];
    });
}
