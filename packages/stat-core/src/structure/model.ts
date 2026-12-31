/**
 * The compact structure model: what Panelwise keeps of a molecular structure file.
 *
 * Every reader writes this model and everything else (view, matching, pieces, drawing) reads only this
 * model, never the file. (The small-molecule chemistry panel is something else: `scene/molecule.ts`.)
 *
 * How it is laid out
 * - `atoms` is a table with one column per property. An atom is a row number, 0 to `atoms.count` - 1.
 * - `residues` is one list. An entry's `index` is its place in the list, and its atoms are the rows
 *   `atomStart` up to, not including, `atomEnd`.
 * - Polymer residues (protein, nucleic acid, other) come first, chain after chain, in chain order. A chain's
 *   residues are `residueStart` up to, not including, `residueEnd`.
 * - From `heteroStart` on come the ligands and ions, which belong to no chain's run (`chain` is -1) but
 *   still carry the chain name the file gave them.
 *
 *     for (const chain of model.chains)
 *       for (const residue of chainResidues(model, chain))
 *         for (let a = residue.atomStart; a < residue.atomEnd; a++) model.atoms.x[a] …
 *     for (const residue of heteroResidues(model)) …
 *
 * What is left out, and counted in `counts`: water, hydrogens, alternate locations that were not chosen,
 * and models that were not chosen.
 *
 * Treat a model as read-only. Functions that change something return a new model, which may share the
 * unchanged parts with the old one.
 */

import type { StructureCitation } from '../schema/illustration-types.js';
import { movePoint, type RigidMove, type Vec3 } from './geometry.js';

/** H helix (α, 3-10 and π alike), E strand, L everything else (loop). */
export type Fold = 'H' | 'E' | 'L';

/** `other`: part of a chain, but neither amino acid nor nucleotide (an end cap, for example). */
export type ResidueKind = 'protein' | 'nucleic' | 'other' | 'ligand' | 'ion';

export interface AtomTable {
  count: number;
  /** Coordinates in Å, in the frame of the file. */
  x: Float64Array;
  y: Float64Array;
  z: Float64Array;
  /** 0 to 1. 1 when the file gives none. */
  occupancy: Float32Array;
  /** The temperature factor column. Predicted models store their confidence here (usually 0 to 100). 0 when not given. */
  bFactor: Float32Array;
  /** Atom name as in the file, without spaces: `CA`, `O`, `C1'`. */
  name: string[];
  /** Element in capitals: `C`, `ZN`. */
  element: string[];
  /** Index of the residue each atom belongs to. */
  residue: Int32Array;
}

export interface StructureResidue {
  /** Place in `StructureModel.residues`. */
  index: number;
  /** Index of its chain in `StructureModel.chains`; -1 for ligands and ions. */
  chain: number;
  /** The chain name the authors use (the one in papers). In an assembly, copies are `A-2`, `A-3` … */
  chainId: string;
  /** The mmCIF label chain name. In PDB files there is only one name, so it equals the author's. */
  labelId: string;
  /** Residue name as in the file: `LEU`, `DA`, `ATP`. */
  name: string;
  kind: ResidueKind;
  /** The residue number the authors use. May be negative, may jump, may repeat with an insertion code. */
  number: number;
  /** Insertion code (`A` in 52A), '' when there is none. */
  insertion: string;
  /** Place in the full sequence of the chain, counted from 1; null when the file does not tell. */
  sequenceIndex: number | null;
  /** First atom row. */
  atomStart: number;
  /** One past the last atom row. Always above `atomStart`. */
  atomEnd: number;
  /** Atom row of the Cα; -1 when there is none (nucleic acids, ligands, incomplete residues). */
  ca: number;
  /** Atom row of the backbone O; -1 when there is none. Gives a ribbon its direction. */
  o: number;
  /** Atom row that stands for the whole residue: Cα, or C1' (else P) of a nucleotide, or else the first atom. Never -1. */
  anchor: number;
  /** What the file's own records say. All L when the file has no such records: use `secondaryStructure`, not this. */
  fileFold: Fold;
}

export interface StructureChain {
  /** Place in `StructureModel.chains`. */
  index: number;
  /** The author's chain name, one or more letters; '' when the file leaves it blank. Two chains can share it (rare). */
  id: string;
  /** The mmCIF label chain name; equals `id` for PDB files. */
  labelId: string;
  /** What most of its residues are. */
  kind: 'protein' | 'nucleic' | 'other';
  residueStart: number;
  /** One past the last residue. */
  residueEnd: number;
  /** Index in `StructureModel.sequences`, or -1 when the file gives no sequence. */
  sequence: number;
  /** In an assembly: the chain name in the file. Otherwise equal to `id`. */
  copyOf: string;
  /** In an assembly: 1 for the first copy, 2 for the next. Otherwise 1. */
  copy: number;
}

/** A residue that is in the sequence but has no coordinates. */
export interface MissingResidue {
  name: string;
  /** The author's number, null when not known. */
  number: number | null;
  insertion: string;
  /** Place in the full sequence, from 1; null when it could not be worked out. */
  sequenceIndex: number | null;
}

export interface ChainSequence {
  chainId: string;
  labelId: string;
  /** Residue names of the full sequence. Empty when a PDB file lists missing residues but no sequence. */
  names: string[];
  /** In the sequence, not in the coordinates, in chain order. */
  missing: MissingResidue[];
  /**
   * True when the coordinates and the missing residues together spell the sequence. When false, `missing`
   * holds only what the file itself listed and may be incomplete.
   */
  matched: boolean;
}

/** A helix or strand as recorded in the file; `first` and `last` are residue indices, both included. */
export interface FileFoldRange {
  chain: number;
  first: number;
  last: number;
  /** For helices, the PDB helix class: 1 α, 3 π, 5 3-10 … Null for strands. */
  helixClass: number | null;
}

export interface AssemblyPart {
  /** Which chain name `chains` uses. */
  by: 'author' | 'label';
  chains: string[];
  /** Each move makes one copy of these chains. */
  moves: RigidMove[];
}
export interface StructureAssembly {
  id: string;
  /** The file's own words, '' when it has none. */
  details: string;
  parts: AssemblyPart[];
}

/** What was read and what was left out, to show beside the file's own numbers. */
export interface ReadCounts {
  /** Atom lines of the chosen model, before anything was left out. */
  atomRecords: number;
  waterAtoms: number;
  hydrogens: number;
  /** Atoms of alternate locations that were not chosen. */
  alternateAtoms: number;
  /** Atoms given twice with nothing to tell them apart; the first was kept. */
  repeatedAtoms: number;
  /** Protein residues without a Cα. */
  withoutCa: number;
}

export interface StructureModel {
  format: 'pdb' | 'mmcif';
  /** The entry's ID as the file gives it, '' when it gives none. */
  entryId: string;
  /** '' when the file gives none. */
  title: string;
  /** The model that was read, and all model numbers in the file. */
  modelNumber: number;
  modelNumbers: number[];
  atoms: AtomTable;
  residues: StructureResidue[];
  chains: StructureChain[];
  /** Index of the first ligand or ion in `residues` (equal to `residues.length` when there are none). */
  heteroStart: number;
  helices: FileFoldRange[];
  strands: FileFoldRange[];
  sequences: ChainSequence[];
  /** Biological assemblies the file describes. `buildAssembly` makes one. */
  assemblies: StructureAssembly[];
  /** Id of the assembly this model was built as; null for the coordinates as they are in the file. */
  assembly: string | null;
  counts: ReadCounts;
  /** Plain sentences for the user about anything that was skipped or looks wrong. */
  warnings: string[];
  /** Where the file says it was published. Absent: it says nothing. Only on a model as it was just read. */
  references?: StructureReferences;
}

/** What a structure file says about where it was published (see `references.ts`). */
export interface StructureReferences {
  /** The paper of its primary citation. */
  citation?: StructureCitation;
  /** The DOI of the entry itself. */
  entryDoi?: string;
  /** The EMDB map the structure was built into: `EMD-1234`. */
  emdbId?: string;
}

export function chainResidues(model: StructureModel, chain: StructureChain): StructureResidue[] {
  return model.residues.slice(chain.residueStart, chain.residueEnd);
}
/** Ligands and ions. */
export function heteroResidues(model: StructureModel): StructureResidue[] {
  return model.residues.slice(model.heteroStart);
}

export function atomPosition(model: StructureModel, atom: number): Vec3 {
  return [model.atoms.x[atom], model.atoms.y[atom], model.atoms.z[atom]];
}
/** Row of the atom with this name, or -1. */
export function findAtom(model: StructureModel, residue: StructureResidue, name: string): number {
  for (let a = residue.atomStart; a < residue.atomEnd; a++) if (model.atoms.name[a] === name) return a;
  return -1;
}
/** The mean position of a residue's atoms. */
export function residueCenter(model: StructureModel, residue: StructureResidue): Vec3 {
  const { x, y, z } = model.atoms;
  const n = residue.atomEnd - residue.atomStart;
  let [sx, sy, sz] = [0, 0, 0];
  for (let a = residue.atomStart; a < residue.atomEnd; a++) {
    sx += x[a];
    sy += y[a];
    sz += z[a];
  }
  return [sx / n, sy / n, sz / n];
}

/** "ASP 118 in chain A", for messages. */
export function residueLabel(residue: StructureResidue): string {
  const where = residue.chainId ? ` in chain ${residue.chainId}` : '';
  return `${residue.name} ${residue.number}${residue.insertion}${where}`;
}

/** The same structure with other coordinates; everything else is shared. */
export function withCoordinates(model: StructureModel, x: Float64Array, y: Float64Array, z: Float64Array): StructureModel {
  const n = model.atoms.count;
  if (x.length !== n || y.length !== n || z.length !== n) throw new Error('The new coordinates do not fit this structure');
  return { ...model, atoms: { ...model.atoms, x, y, z } };
}

/** A copy of the whole structure, turned and shifted. */
export function moveStructure(model: StructureModel, move: RigidMove): StructureModel {
  const n = model.atoms.count;
  const [x, y, z] = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  for (let a = 0; a < n; a++) [x[a], y[a], z[a]] = movePoint(move, atomPosition(model, a));
  return withCoordinates(model, x, y, z);
}
