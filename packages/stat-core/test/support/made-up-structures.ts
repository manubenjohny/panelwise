/**
 * Made-up molecular structures, written by formula. None of them is a real protein.
 *
 * Each builder returns a plain list of atoms; `pdbText` and `cifText` write the same list in the two file
 * formats, so tests read them the way a user's file is read.
 */
import { readStructure, secondaryStructure, type StructureModel } from '../../src/structure/index.js';

type P = [number, number, number];

export interface MadeAtom {
  chain: string;
  number: number;
  insertion?: string;
  residue: string;
  name: string;
  element: string;
  at: P;
  hetero?: boolean;
  /** Not part of any chain's sequence. */
  ligand?: boolean;
}
export interface MadeFile {
  atoms: MadeAtom[];
  helices?: [chain: string, first: number, last: number][];
  strands?: [chain: string, first: number, last: number][];
}

const add = (a: P, b: P, k = 1): P => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P, b: P): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: P): P => {
  const m = Math.hypot(...a);
  return [a[0] / m, a[1] / m, a[2] / m];
};
const rad = Math.PI / 180;

/** The next atom of a chain a-b-c-?, from its bond length, bond angle and dihedral angle. */
function grow(a: P, b: P, c: P, length: number, angle: number, dihedral: number): P {
  const bc = unit(add(c, b, -1));
  const n = unit(cross(add(b, a, -1), bc));
  const m = cross(n, bc);
  const [t, f] = [angle * rad, dihedral * rad];
  const d: P = [-length * Math.cos(t), length * Math.sin(t) * Math.cos(f), length * Math.sin(t) * Math.sin(f)];
  return [c[0] + bc[0] * d[0] + m[0] * d[1] + n[0] * d[2], c[1] + bc[1] * d[0] + m[1] * d[1] + n[1] * d[2], c[2] + bc[2] * d[0] + m[2] * d[1] + n[2] * d[2]];
}

export interface Placed {
  chain?: string;
  first?: number;
  /** Residue names, repeated as needed. */
  names?: string[];
}
const atomsOf = (list: { [name: string]: P }[], { chain = 'A', first = 1, names = ['ALA', 'LEU', 'SER', 'VAL'] }: Placed): MadeAtom[] =>
  list.flatMap((r, i) =>
    Object.entries(r).map(([name, at]) => ({ chain, number: first + i, residue: names[i % names.length], name, element: name[0], at })),
  );

/** An ideal α helix (φ -57°, ψ -47°) along z, its middle at `at`. `down`: runs toward -z. */
export function idealHelix(n: number, options: Placed & { at?: P; down?: boolean } = {}): MadeAtom[] {
  const N: P[] = [[0, 0, 0]];
  const CA: P[] = [[1.458, 0, 0]];
  const C: P[] = [grow([0, 1, 0], N[0], CA[0], 1.525, 111, -57)];
  const O: P[] = [];
  for (let i = 0; i < n; i++) {
    const next = grow(N[i], CA[i], C[i], 1.329, 116.6, -47);
    O.push(grow(N[i], CA[i], C[i], 1.231, 120.4, 133));
    if (i === n - 1) break;
    N.push(next);
    CA.push(grow(CA[i], C[i], next, 1.458, 121.7, 180));
    C.push(grow(C[i], next, CA[i + 1], 1.525, 111, -57));
  }
  // the axis is at right angles to the direction in which the chain bends at every residue
  const bend = (i: number): P => add(add(CA[i], CA[i + 1], -2), CA[i + 2]);
  let z = unit(cross(bend(2), bend(3)));
  if (dot(z, add(CA[n - 1], CA[0], -1)) < 0 !== !!options.down) z = [-z[0], -z[1], -z[2]];
  const x = unit(cross(z, Math.abs(z[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0]));
  const y = cross(z, x);
  const middle = CA.reduce((s, p) => add(s, p, 1 / n), [0, 0, 0] as P);
  const place = (p: P): P => {
    const d = add(p, middle, -1);
    return add([dot(d, x), dot(d, y), dot(d, z)], options.at ?? [0, 0, 0]);
  };
  return atomsOf(N.map((p, i) => ({ N: place(p), CA: place(CA[i]), C: place(C[i]), O: place(O[i]) })), options);
}

const STEP = 3.35;
const APART = 4.8;
/**
 * One residue of an ideal antiparallel sheet, laid out flat: strand k, level g along the strand. Neighbors
 * at the same level form pairs of hydrogen bonds. `put` places (along, across, out) in space.
 */
function sheetResidue(k: number, g: number, put: (along: number, across: number, out: number) => P): { [name: string]: P } {
  const way = k % 2 ? -1 : 1;
  const side = (k + g) % 2 === 0 ? 1 : -1;
  const face = g % 2 === 0 ? 1 : -1;
  const at = (along: number, across: number, out: number): P => put(g * STEP + along * way, k * APART + across * side, out * face);
  return { N: at(-1.1, 0.3, 0.2), CA: at(0, 0, 0.5), C: at(1.2, 0.4, 0.2), O: at(1.2, 1.6, 0.2), CB: at(0, 0, 2) };
}

/** Two strands of `n` residues joined by a turn of two: residues 1 to n, n+1 and n+2, n+3 to 2n+2. */
export function hairpin(n = 8, options: Placed = {}): MadeAtom[] {
  const flat = (along: number, across: number, out: number): P => [across, along, out];
  const top = (n - 1) * STEP;
  const turn: { [name: string]: P }[] = [
    { N: [0, top + 2.3, 0], CA: [0.3, top + 3.4, 0.4], C: [1.5, top + 3.9, 0], O: [1.5, top + 4.4, 1.1] },
    { N: [2.8, top + 3.9, 0], CA: [4.5, top + 3.4, -0.4], C: [4.8, top + 2.3, 0], O: [5.2, top + 2.5, -1.1] },
  ];
  const strand = (k: number): { [name: string]: P }[] => Array.from({ length: n }, (_, i) => sheetResidue(k, k ? n - 1 - i : i, flat));
  return atomsOf([...strand(0), ...turn, ...strand(1)], options);
}

/** Four helices side by side, up and down, in one chain: residues 1-n, 101-…, 201-…, 301-…. */
export function helixBundle(n = 18, options: Placed = {}): MadeAtom[] {
  return ([[5, 5], [-5, 5], [-5, -5], [5, -5]] as const).flatMap(([x, y], k) => idealHelix(n, { ...options, first: k * 100 + 1, at: [x, y, 0], down: k % 2 === 1 }));
}

export const BARREL = { strands: 12, length: 17, band: 13 };
/**
 * A β-barrel along z: tilted strands that each slide by one residue against the last, which closes the
 * circle with every hydrogen bond in place. Oily outside in the middle band of ±13 Å, polar inside,
 * charged at the rims. Strand k holds residues 20k+1 to 20k+17.
 */
export function barrel(options: { chain?: string } = {}): MadeAtom[] {
  const { strands, length, band } = BARREL;
  const tilt = Math.atan(STEP / APART);
  const [c, s] = [Math.cos(tilt), Math.sin(tilt)];
  const radius = (strands * APART) / c / (2 * Math.PI);
  const put = (along: number, across: number, out: number): P => {
    const angle = (across * c - along * s) / radius;
    return [(radius + out) * Math.cos(angle), (radius + out) * Math.sin(angle), along * c + across * s];
  };
  const [oily, polar, rim] = [['LEU', 'VAL', 'PHE', 'ILE', 'ALA'], ['SER', 'THR', 'ASN', 'GLN', 'GLY'], ['LYS', 'ASP', 'ARG', 'GLU']];
  return Array.from({ length: strands }, (_, k) => k).flatMap((k) => {
    const list: { [name: string]: P }[] = [];
    const names: string[] = [];
    for (let i = 0; i < length; i++) {
      const q = (i - (length - 1) / 2) * (k % 2 ? -1 : 1);
      const g = q - k;
      list.push(sheetResidue(k, g, put));
      names.push(Math.abs(q * STEP * c) > band ? rim[(k + i) % 4] : g % 2 === 0 ? oily[(k * 3 + i) % 5] : polar[(k * 2 + i) % 5]);
    }
    return atomsOf(list, { ...options, first: k * 20 + 1, names });
  });
}

/** Chain A, a helix of 20, and chain B, a hairpin beside it, with one ion near each. */
export function complex(): MadeFile {
  const b = hairpin(8, { chain: 'B' }).map((a) => ({ ...a, at: add(a.at, [9, -12, 0]) }));
  const ion = (chain: string, number: number, at: P): MadeAtom => ({ chain, number, residue: 'ZN', name: 'ZN', element: 'ZN', at, hetero: true, ligand: true });
  return {
    atoms: [...idealHelix(20), ...b, ion('A', 101, [-4.5, 0, -8]), ion('B', 102, [16, 0, 1])],
    helices: [['A', 2, 19]],
    strands: [['B', 2, 7], ['B', 12, 17]],
  };
}

// ---- the two file formats --------------------------------------------------------------------------

const right = (v: string | number, n: number): string => String(v).padStart(n);
export function pdbAtomLine(a: MadeAtom, serial: number): string {
  const name = a.name.length < 4 && a.element.length < 2 ? ` ${a.name}` : a.name;
  const [x, y, z] = a.at.map((v) => right(v.toFixed(3), 8));
  return `${a.hetero ? 'HETATM' : 'ATOM  '}${right(serial, 5)} ${name.padEnd(4)} ${right(a.residue, 3)}${right(a.chain, 2)}${right(a.number, 4)}${(a.insertion ?? '').padEnd(4)}${x}${y}${z}  1.00 20.00          ${right(a.element, 2)}`;
}
export function pdbText(file: MadeFile): string {
  return [
    ...(file.helices ?? []).map(([c, a, b], i) => `HELIX  ${right(i + 1, 3)} ${right(i + 1, 3)} ALA${right(c, 2)} ${right(a, 4)}  ALA${right(c, 2)} ${right(b, 4)}  1`),
    ...(file.strands ?? []).map(([c, a, b], i) => `SHEET  ${right(i + 1, 3)} ${right('S', 3)} 2 ALA${right(c, 2)}${right(a, 4)}  ALA${right(c, 2)}${right(b, 4)}  0`),
    ...file.atoms.map((a, i) => pdbAtomLine(a, i + 1)),
    'END',
    '',
  ].join('\n');
}
export function cifText(file: MadeFile): string {
  // ligands get label chains of their own, as in real files
  let free = 0;
  const label = (a: MadeAtom): string => (a.ligand ? `L${++free}` : a.chain);
  const rows = file.atoms.map(
    (a, i) => `${a.hetero ? 'HETATM' : 'ATOM'} ${i + 1} ${a.element} ${/['"]/.test(a.name) ? `"${a.name}"` : a.name} . ${a.residue} ${label(a)} ${a.ligand ? '.' : a.number} ${a.insertion ?? '?'} ${a.at.map((v) => v.toFixed(3)).join(' ')} 1.00 20.00 ${a.number} ${a.chain} 1`,
  );
  const range = ([c, a, b]: [string, number, number]): string => `${c} ${a} ${c} ${b}`;
  const loop = (category: string, fields: string[], lines: string[]): string[] => (lines.length ? ['loop_', ...fields.map((f) => `${category}.${f}`), ...lines, '#'] : []);
  const ends = ['beg_auth_asym_id', 'beg_auth_seq_id', 'end_auth_asym_id', 'end_auth_seq_id'];
  return [
    'data_MADE',
    '#',
    ...loop('_struct_conf', ['conf_type_id', 'id', ...ends], (file.helices ?? []).map((h, i) => `HELX_P H${i + 1} ${range(h)}`)),
    ...loop('_struct_sheet_range', ['sheet_id', 'id', ...ends], (file.strands ?? []).map((h, i) => `S ${i + 1} ${range(h)}`)),
    ...loop(
      '_atom_site',
      ['group_PDB', 'id', 'type_symbol', 'label_atom_id', 'label_alt_id', 'label_comp_id', 'label_asym_id', 'label_seq_id', 'pdbx_PDB_ins_code', 'Cartn_x', 'Cartn_y', 'Cartn_z', 'occupancy', 'B_iso_or_equiv', 'auth_seq_id', 'auth_asym_id', 'pdbx_PDB_model_num'],
      rows,
    ),
    '',
  ].join('\n');
}

export const modelOf = (file: MadeFile | MadeAtom[]): StructureModel => readStructure(pdbText(Array.isArray(file) ? { atoms: file } : file));

/** A repeatable source of numbers from 0 to 1. */
export function seeded(seed: number): () => number {
  let q = seed;
  return () => (q = (q * 16807) % 2147483647) / 2147483647;
}

// ---- for drawings ----------------------------------------------------------------------------------

/** Residues at the points, one Cα each. For loops, where only the course of the chain matters. */
function coil(points: P[], options: Placed): MadeAtom[] {
  return atomsOf(
    points.map((p, i) => {
      const along = unit(add(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)], -1));
      const side = unit(cross(along, Math.abs(along[2]) < 0.8 ? [0, 0, 1] : [1, 0, 0]));
      const C = add(add(p, along, 1.3), side, 0.6);
      return { N: add(add(p, along, -1.3), side, 0.5), CA: p, C, O: add(C, side, 1.2) };
    }),
    options,
  );
}
/** Helices of the given lengths side by side on a grid `across` wide, up and down, joined by loops. Residues count from 1. */
export function helixChain(lengths: number[], options: Placed & { at?: P; across?: number } = {}): MadeAtom[] {
  const { at = [0, 0, 0], across = 3, ...placed } = options;
  const out: MadeAtom[] = [];
  let next = placed.first ?? 1;
  let end: P | null = null;
  lengths.forEach((n, k) => {
    const row = Math.floor(k / across);
    const column = row % 2 ? across - 1 - (k % across) : k % across;
    const helix = idealHelix(n, { ...placed, at: add(at, [column * 10, row * 10, 0]), down: k % 2 === 1 });
    const start = helix.find((a) => a.name === 'CA')!.at;
    if (end) {
      // an arc that bulges along the helices, with a residue every 3.8 Å or so
      const from = end;
      const bulge: P = [0, 0, k % 2 ? 7 : -7];
      const [b, c] = [add(from, bulge), add(start, bulge)];
      const on = (t: number): P => [0, 1, 2].map((i) => (1 - t) ** 3 * from[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * start[i]) as P;
      const STEPS = 400;
      const length = [0];
      for (let i = 1; i <= STEPS; i++) length.push(length[i - 1] + Math.hypot(...add(on(i / STEPS), on((i - 1) / STEPS), -1)));
      const count = Math.max(2, Math.round(length[STEPS] / 3.8) - 1);
      const evenly = (i: number): P => on(length.findIndex((l) => l >= (length[STEPS] * i) / (count + 1)) / STEPS);
      out.push(...coil(Array.from({ length: count }, (_, i) => evenly(i + 1)), { ...placed, first: next }));
      next += count;
    }
    out.push(...helix.map((a) => ({ ...a, number: a.number - (placed.first ?? 1) + next })));
    next += n;
    end = helix.filter((a) => a.name === 'CA').at(-1)!.at;
  });
  return out;
}
/** Four more atoms on every residue, away from the backbone, so that a residue has the size of a real one. */
export function withSideChains(atoms: MadeAtom[]): MadeAtom[] {
  const out: MadeAtom[] = [];
  for (let i = 0; i < atoms.length; ) {
    let e = i;
    while (e < atoms.length && atoms[e].number === atoms[i].number && atoms[e].chain === atoms[i].chain) e++;
    const residue = atoms.slice(i, e);
    const at = (name: string): P => residue.find((a) => a.name === name)!.at;
    const [n, ca, c] = [at('N'), at('CA'), at('C')];
    const back = unit(add(add(ca, n, -0.5), c, -0.5));
    const side = unit(cross(add(n, ca, -1), add(c, ca, -1)));
    const turn = residue[0].number % 3;
    const names = ['CB', 'CG', 'CD', turn === 0 ? 'NE' : turn === 1 ? 'OE' : 'CE'];
    out.push(...residue.filter((a) => a.name !== 'CB'));
    names.forEach((name, k) => out.push({ ...residue[0], name, element: name[0], at: add(add(ca, back, 1.3 * (k + 1)), side, k % 2 ? 1 : 0.4) }));
    i = e;
  }
  return out;
}
/**
 * A small scene for drawings: chain A, helices of 8, 14 and 24 residues with loops between them; chain B, a
 * hairpin that lies partly behind the last helix; a stretch missing from chain A; and one ion.
 */
export function smallScene(): MadeFile {
  const a = helixChain([24, 8, 14], { chain: 'A' });
  const last = a[a.length - 1].number;
  const b = hairpin(7, { chain: 'B' }).map((x) => ({ ...x, at: add([x.at[0], x.at[2], x.at[1]], [16, 22, -4]) }));
  return {
    atoms: [
      ...withSideChains(a).filter((x) => x.number !== 28 && x.number !== 29),
      ...withSideChains(b),
      { chain: 'A', number: last + 10, residue: 'ZN', name: 'ZN', element: 'ZN', at: [5, 16, 6], hetero: true, ligand: true },
    ],
    helices: [['A', 2, 23], ['A', last - 13, last - 1]],
    strands: [['B', 1, 7], ['B', 10, 16]],
  };
}
/** Six chains of 450 residues, 2,700 in all, packed as two rows of three. */
export function largeComplex(): MadeFile {
  const atoms: MadeAtom[] = [];
  const helices: NonNullable<MadeFile['helices']> = [];
  'ABCDEF'.split('').forEach((chain, k) => {
    const lengths = Array.from({ length: 20 }, (_, i) => 14 + ((i * 7 + k * 5) % 17));
    const made = helixChain(lengths, { chain, across: 4, at: [(k % 3) * 38, Math.floor(k / 3) * 44, (k % 2) * 12] }).filter((a) => a.number <= 450);
    atoms.push(...withSideChains(made));
    // the records of the file, worked out here so that reading it is all that a test has to do
    const letters = secondaryStructure(modelOf(made), 'geometry').fold;
    for (let i = 0, start = -1; i <= letters.length; i++) {
      if (letters[i] === 'H' && start < 0) start = i;
      else if (letters[i] !== 'H' && start >= 0) {
        helices.push([chain, start + 1, i]);
        start = -1;
      }
    }
  });
  return { atoms, helices };
}

// ---- nucleic acids and ligands ---------------------------------------------------------------------

/**
 * A made-up double helix of `n` base pairs along z, with the shape of B-DNA (10 pairs a turn, 3.38 Å a pair):
 * chain D runs up, chain E down. Each nucleotide has its phosphorus, two sugar atoms and the two ends of its
 * base, which is all a drawing reads.
 */
export function duplex(n = 12, options: { chains?: [string, string]; at?: P } = {}): MadeAtom[] {
  const [up, down] = options.chains ?? ['D', 'E'];
  const origin = options.at ?? [0, 0, 0];
  const bases = ['DA', 'DC', 'DG', 'DT'];
  const partner: Record<string, string> = { DA: 'DT', DT: 'DA', DG: 'DC', DC: 'DG' };
  const atoms: MadeAtom[] = [];
  const put = (chain: string, number: number, residue: string, name: string, radius: number, degrees: number, z: number): void => {
    const a = (degrees * Math.PI) / 180;
    atoms.push({ chain, number, residue, name, element: name[0], at: add(origin, [radius * Math.cos(a), radius * Math.sin(a), z]) });
  };
  const nucleotide = (chain: string, number: number, residue: string, turn: number, z: number, side: 1 | -1): void => {
    const purine = residue === 'DA' || residue === 'DG';
    put(chain, number, residue, 'P', 8.9, turn, z);
    put(chain, number, residue, "C4'", 7.8, turn + side * 14, z + side * 0.6);
    put(chain, number, residue, "C1'", 5.8, turn + side * 28, z + side * 0.3);
    put(chain, number, residue, purine ? 'N9' : 'N1', 4.5, turn + side * 32, z + side * 0.2);
    put(chain, number, residue, purine ? 'N1' : 'N3', 1.4, turn + side * 60, z);
  };
  for (let i = 0; i < n; i++) nucleotide(up, i + 1, bases[i % 4], 36 * i, 3.38 * i, 1);
  // the partner strand is read from the top down
  for (let j = 0; j < n; j++) {
    const i = n - 1 - j;
    nucleotide(down, j + 1, partner[bases[i % 4]], 36 * i + 155, 3.38 * i, -1);
  }
  return atoms;
}

/** A made-up ligand: a ring of six carbons with a tail of two atoms, named LIG. With `hydrogens`, one on each ring atom. */
export function ringLigand(at: P, options: { chain?: string; number?: number; residue?: string; hydrogens?: boolean } = {}): MadeAtom[] {
  const { chain = 'A', number = 201, residue = 'LIG' } = options;
  const atom = (name: string, element: string, p: P): MadeAtom => ({ chain, number, residue, name, element, at: add(at, p), hetero: true, ligand: true });
  const ring = Array.from({ length: 6 }, (_, k): P => [1.4 * Math.cos((k * Math.PI) / 3), 1.4 * Math.sin((k * Math.PI) / 3), 0]);
  return [
    ...ring.map((p, k) => atom(`C${k + 1}`, 'C', p)),
    atom('C7', 'C', [2.9, 0, 0.2]),
    atom('O1', 'O', [3.6, 1.1, 0.4]),
    ...(options.hydrogens ? ring.slice(1).map((p, k) => atom(`H${k + 2}`, 'H', [p[0] * 1.75, p[1] * 1.75, 0])) : []),
  ];
}
