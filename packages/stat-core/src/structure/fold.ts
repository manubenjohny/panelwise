/**
 * Helices and strands: which ones the file records, and which ones the backbone geometry shows.
 *
 * The geometry method follows DSSP (Kabsch and Sander, Biopolymers 22, 2577, 1983): hydrogen bonds from
 * an electrostatic energy, then turns, helices, bridges and ladders. Checked in phase 0 against the
 * records of three real entries: 92.6% of residues agree, nearly all differences being the one residue at
 * each helix end that such records include and DSSP does not.
 */

import { atomPosition, findAtom, type Fold, type StructureModel } from './model.js';
import { distance3, type Vec3 } from './geometry.js';

/** H α helix, G 3-10 helix, I π helix, E strand, B lone bridge, - none of these. */
export type DsspLetter = 'H' | 'G' | 'I' | 'E' | 'B' | '-';

interface Backbone {
  index: number;
  n: Vec3 | null;
  ca: Vec3;
  c: Vec3 | null;
  o: Vec3 | null;
  h: Vec3 | null;
  /** Number of the unbroken stretch of chain it is in. */
  stretch: number;
  /** Positions in the list of the C=O groups its NH is bonded to, the strongest first, at most two. */
  bonds: number[];
}

/** Å between two Cα beyond which no hydrogen bond is looked for. */
const REACH = 9;
/** kcal/mol; a hydrogen bond is below this. */
const BOND_ENERGY = -0.5;
/** Å; a longer C–N distance is a break in the chain. */
const PEPTIDE_BOND = 2.5;

/** The DSSP letter of every residue, in the order of `model.residues`. */
export function dsspLetters(model: StructureModel): DsspLetter[] {
  const letters = new Array<DsspLetter>(model.residues.length).fill('-');
  const list: Backbone[] = [];
  let stretch = 0;
  let previous: Backbone | null = null;
  let previousChain = -1;
  for (let i = 0; i < model.heteroStart; i++) {
    const r = model.residues[i];
    if (r.ca < 0) {
      previous = null;
      continue;
    }
    const get = (name: string): Vec3 | null => {
      const a = findAtom(model, r, name);
      return a < 0 ? null : atomPosition(model, a);
    };
    const x: Backbone = { index: i, n: get('N'), ca: atomPosition(model, r.ca), c: get('C'), o: get('O') ?? get('OXT'), h: null, stretch: 0, bonds: [] };
    const joined: boolean = previous !== null && previousChain === r.chain && previous.c !== null && x.n !== null && distance3(previous.c, x.n) <= PEPTIDE_BOND;
    if (!joined) stretch++;
    x.stretch = stretch;
    // the hydrogen lies 1 Å from N, opposite to the C=O of the residue before; proline has none
    if (joined && previous?.c && previous.o && x.n && r.name !== 'PRO') {
      const [c, o] = [previous.c, previous.o];
      const length = distance3(c, o);
      if (length > 0) x.h = [x.n[0] + (c[0] - o[0]) / length, x.n[1] + (c[1] - o[1]) / length, x.n[2] + (c[2] - o[2]) / length];
    }
    list.push(x);
    previous = x;
    previousChain = r.chain;
  }
  const n = list.length;
  findBonds(list);

  const bond = (nh: number, co: number): boolean => nh >= 0 && nh < n && list[nh].bonds.includes(co);
  const whole = (a: number, b: number): boolean => a >= 0 && b < n && list[a].stretch === list[b].stretch;
  const out = new Array<DsspLetter>(n).fill('-');

  // strands: bridges between two residues, joined into ladders
  interface Ladder {
    parallel: boolean;
    i0: number;
    i1: number;
    j0: number;
    j1: number;
    size: number;
  }
  const ladders: Ladder[] = [];
  const growing = new Map<string, Ladder>();
  for (let i = 1; i < n - 4; i++) {
    if (!whole(i - 1, i + 1)) continue;
    // every kind of bridge needs a bond from i or i + 1, so only these partners can be one
    const partners = new Set([...list[i + 1].bonds, ...list[i].bonds].flatMap((j) => [j, j + 1]));
    for (const j of [...partners].sort((a, b) => a - b)) {
      if (j < i + 3 || j >= n - 1) continue;
      const parallel = (bond(i + 1, j) && bond(j, i - 1)) || (bond(j + 1, i) && bond(i, j - 1));
      const opposite = (bond(i + 1, j - 1) && bond(j + 1, i - 1)) || (bond(j, i) && bond(i, j));
      if ((!parallel && !opposite) || !whole(j - 1, j + 1)) continue;
      const before = `${parallel}|${i - 1}|${parallel ? j - 1 : j + 1}`;
      let ladder = growing.get(before);
      if (ladder) {
        growing.delete(before);
        ladder.i1 = i;
        ladder.size++;
        if (parallel) ladder.j1 = j;
        else ladder.j0 = j;
      } else ladders.push((ladder = { parallel, i0: i, i1: i, j0: j, j1: j, size: 1 }));
      growing.set(`${parallel}|${i}|${j}`, ladder);
    }
  }
  // two ladders with a bulge between them are one
  for (let p = 0; p < ladders.length; p++)
    for (let q = p + 1; q < ladders.length; q++) {
      const [a, b] = [ladders[p], ladders[q]];
      const di = b.i0 - a.i1;
      if (di >= 6) break;
      const dj = a.parallel ? b.j0 - a.j1 : a.j0 - b.j1;
      if (a.parallel !== b.parallel || di <= 0 || dj <= 0 || !((dj < 6 && di < 3) || dj < 3)) continue;
      if (!whole(a.i0, b.i1) || !whole(Math.min(a.j0, b.j0), Math.max(a.j1, b.j1))) continue;
      a.i1 = b.i1;
      a.j0 = Math.min(a.j0, b.j0);
      a.j1 = Math.max(a.j1, b.j1);
      a.size += b.size;
      ladders.splice(q--, 1);
    }
  for (const l of ladders)
    for (const [from, to] of [[l.i0, l.i1], [l.j0, l.j1]])
      for (let k = from; k <= to; k++) if (out[k] !== 'E') out[k] = l.size > 1 ? 'E' : 'B';

  // helices: two turns of the same kind in a row. α goes over everything, the others only over free residues
  const turn = (i: number, k: number): boolean => i >= 0 && i + k < n && whole(i, i + k) && bond(i + k, i);
  for (let i = 1; i < n; i++) if (turn(i, 4) && turn(i - 1, 4)) out.fill('H', i, i + 4);
  for (const [k, letter] of [[3, 'G'], [5, 'I']] as const)
    for (let i = 1; i < n; i++) {
      if (!turn(i, k) || !turn(i - 1, k)) continue;
      if (out.slice(i, i + k).every((c) => c === '-' || c === 'B' || c === letter)) out.fill(letter, i, i + k);
    }
  list.forEach((x, i) => (letters[x.index] = out[i]));
  return letters;
}

/** Each NH keeps its two strongest bonds. Residues are swept in the order of x, so large structures stay quick. */
function findBonds(list: Backbone[]): void {
  const order = list.map((_, i) => i).sort((a, b) => list[a].ca[0] - list[b].ca[0] || a - b);
  let from = 0;
  for (const i of order) {
    const a = list[i];
    while (list[order[from]].ca[0] < a.ca[0] - REACH) from++;
    if (!a.h || !a.n) continue;
    const found: [number, number][] = [];
    for (let k = from; k < order.length; k++) {
      const j = order[k];
      const b = list[j];
      if (b.ca[0] > a.ca[0] + REACH) break;
      if (j === i || j === i - 1 || !b.c || !b.o || distance3(a.ca, b.ca) > REACH) continue;
      const energy = 27.888 * (1 / distance3(a.n, b.o) + 1 / distance3(a.h, b.c) - 1 / distance3(a.h, b.o) - 1 / distance3(a.n, b.c));
      if (energy < BOND_ENERGY) found.push([energy, j]);
    }
    found.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    a.bonds = found.slice(0, 2).map((p) => p[1]);
  }
}

export interface FoldFromGeometryOptions {
  /** Count 3-10 helices as helix, as the records in files do. Default true. */
  threeTenAsHelix?: boolean;
  /** Also count the residue at each end of a helix, which holds only its first or last bond. Default false. */
  helixEnds?: boolean;
}

/** Helix, strand or loop for every residue, from the backbone alone. A lone bridge is a loop. */
export function foldFromGeometry(model: StructureModel, options: FoldFromGeometryOptions = {}): Fold[] {
  const { threeTenAsHelix = true, helixEnds = false } = options;
  const out = dsspLetters(model).map((c): Fold => (c === 'H' || c === 'I' || (c === 'G' && threeTenAsHelix) ? 'H' : c === 'E' ? 'E' : 'L'));
  if (!helixEnds) return out;
  const helix = (i: number, chain: number): boolean => out[i] === 'H' && model.residues[i].chain === chain;
  return out.map((c, i) => {
    const r = model.residues[i];
    return c === 'L' && r.ca >= 0 && (helix(i - 1, r.chain) || helix(i + 1, r.chain)) ? 'H' : c;
  });
}

export interface SecondaryStructure {
  /** Where the letters come from. */
  source: 'file' | 'geometry';
  /** One letter for every residue, in the order of `model.residues`. Ligands and ions are L. */
  fold: Fold[];
}

/**
 * The helices and strands to draw. This is the one place that decides which source is used:
 *
 * - `auto` (default): the file's own records when at least one helix or strand of them lies on residues of
 *   this structure; otherwise the geometry. The two are never mixed, so a file that records only its
 *   helices is shown without strands.
 * - `file`: always the records, all L when there are none.
 * - `geometry`: always worked out again.
 */
export function secondaryStructure(model: StructureModel, use: 'auto' | 'file' | 'geometry' = 'auto', options: FoldFromGeometryOptions = {}): SecondaryStructure {
  const recorded = model.helices.length + model.strands.length > 0;
  if (use === 'file' || (use === 'auto' && recorded)) return { source: 'file', fold: model.residues.map((r) => r.fileFold) };
  return { source: 'geometry', fold: foldFromGeometry(model, options) };
}
