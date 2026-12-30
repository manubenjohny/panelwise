/**
 * Made-up molecular structures, written by formula. None of them is a real protein.
 *
 * Each builder returns a plain list of atoms; `pdbText` and `cifText` write the same list in the two file
 * formats, so tests read them the way a user's file is read.
 */
import { readStructure, type StructureModel } from '../../src/structure/index.js';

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
