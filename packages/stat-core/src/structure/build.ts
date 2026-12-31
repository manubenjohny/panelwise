/**
 * Atom records → the structure model. The one place where atoms become residues and chains, so PDB and
 * mmCIF files follow the same rules. Used by `read.ts`; the rest of the program needs only the model.
 */

import { StructureReadError } from './cif.js';
import type {
  AtomTable,
  ChainSequence,
  FileFoldRange,
  ReadCounts,
  ResidueKind,
  StructureAssembly,
  StructureChain,
  StructureModel,
  StructureReferences,
  StructureResidue,
} from './model.js';

const names = (text: string): ReadonlySet<string> => new Set(text.split(' '));

const AMINO = names(
  'ALA ARG ASN ASP CYS GLN GLU GLY HIS ILE LEU LYS MET PHE PRO SER THR TRP TYR VAL ASX GLX UNK SEC PYL MSE SEP TPO PTR CSO HYP',
);
/** Modified amino acids that files write as HETATM although they are part of the chain. */
const MODIFIED_AMINO = names('MSE SEP TPO PTR CSO HYP SEC PYL');
const NUCLEOTIDE = names('A C G U I N T DA DC DG DT DU DI DN');
const CHAIN_CAP = names('ACE NH2 NME FOR');
const WATER = names('HOH DOD WAT H2O TIP TIP3 TIP4 TP3 SOL');
/** Elements that are ions when they stand alone. */
const ION_ELEMENT = names(
  'LI NA K RB CS MG CA SR BA MN FE CO NI CU ZN CD HG AG AU PT PD AL GA TL PB CR MO W V Y LA CE PR SM EU GD TB DY HO ER YB LU F CL BR I',
);

export const isWater = (name: string): boolean => WATER.has(name);
export const isStandardResidue = (name: string): boolean => (AMINO.has(name) && !MODIFIED_AMINO.has(name)) || NUCLEOTIDE.has(name);
export const isModifiedAmino = (name: string): boolean => MODIFIED_AMINO.has(name);

/** Coordinates beyond this many Å cannot be a molecule; they mean the columns are not what they seem. */
export const FARTHEST = 1e5;

export interface AtomRecord {
  name: string;
  element: string;
  alt: string;
  residueName: string;
  chainId: string;
  labelId: string;
  number: number;
  insertion: string;
  sequenceIndex: number | null;
  x: number;
  y: number;
  z: number;
  occupancy: number;
  bFactor: number;
  /** Part of a chain? Null: the file does not say, so the residue's name and backbone decide. */
  polymer: boolean | null;
}

/** A helix or strand by residue numbers, as files write it. */
export interface FoldRecord {
  by: 'author' | 'label';
  chain: string;
  first: number;
  firstInsertion: string;
  last: number;
  lastInsertion: string;
  helixClass: number | null;
}

export interface BuildInput {
  format: 'pdb' | 'mmcif';
  entryId: string;
  title: string;
  modelNumber: number;
  modelNumbers: number[];
  records: AtomRecord[];
  helices: FoldRecord[];
  strands: FoldRecord[];
  assemblies: StructureAssembly[];
  warnings: string[];
  references?: StructureReferences | undefined;
}

/** Order along a chain: by number, then by insertion code (none before A). */
export function compareNumbers(a: number, aInsertion: string, b: number, bInsertion: string): number {
  return a - b || (aInsertion < bInsertion ? -1 : aInsertion > bInsertion ? 1 : 0);
}

interface RawResidue {
  polymer: boolean;
  chainId: string;
  labelId: string;
  number: number;
  insertion: string;
  sequenceIndex: number | null;
  atoms: AtomRecord[];
}

/** Residues whose place in a chain the file leaves open: part of the chain if they look like it. */
function settlePolymer(records: AtomRecord[]): boolean[] {
  const key = (r: AtomRecord): string => `${r.chainId}|${r.labelId}|${r.number}|${r.insertion}|${r.residueName}`;
  const backbone = new Map<string, number>();
  for (const r of records)
    if (r.polymer === null) {
      const bit = r.name === 'N' ? 1 : r.name === 'CA' && r.element === 'C' ? 2 : r.name === 'C' ? 4 : 0;
      backbone.set(key(r), (backbone.get(key(r)) ?? 0) | bit);
    }
  return records.map((r) => {
    if (r.polymer !== null) return r.polymer;
    const n = r.residueName;
    return AMINO.has(n) || NUCLEOTIDE.has(n) || CHAIN_CAP.has(n) || backbone.get(key(r)) === 7;
  });
}

/**
 * One atom per name. Alternate locations: the letter with the highest mean occupancy over the whole
 * residue is used (a tie keeps the first), so a side chain is never put together from two places.
 */
function chooseAtoms(atoms: AtomRecord[], counts: ReadCounts): { name: string; atoms: AtomRecord[] } {
  const occupancy = new Map<string, [number, number]>();
  for (const a of atoms)
    if (a.alt) {
      const o = occupancy.get(a.alt) ?? [0, 0];
      occupancy.set(a.alt, [o[0] + a.occupancy, o[1] + 1]);
    }
  let alt = '';
  let best = -Infinity;
  for (const [letter, [sum, n]] of occupancy) if (sum / n > best + 1e-9) [alt, best] = [letter, sum / n];
  const name = (atoms.find((a) => a.alt === alt) ?? atoms[0]).residueName;
  const rank = (a: AtomRecord): number => (a.alt === alt ? 3 : a.alt === '' ? 2 : a.occupancy);
  const kept = new Map<string, AtomRecord>();
  for (const a of atoms) {
    const other = kept.get(a.name);
    if (a.residueName !== name || (other && rank(a) <= rank(other))) {
      if (a.alt) counts.alternateAtoms++;
      else counts.repeatedAtoms++;
      continue;
    }
    if (other) counts.alternateAtoms++;
    kept.set(a.name, a);
  }
  return { name, atoms: [...kept.values()] };
}

function kindOf(raw: RawResidue, name: string, atoms: AtomRecord[]): ResidueKind {
  if (!raw.polymer) return atoms.length === 1 && ION_ELEMENT.has(atoms[0].element) ? 'ion' : 'ligand';
  const has = (...n: string[]): boolean => atoms.some((a) => n.includes(a.name));
  if (AMINO.has(name)) return 'protein';
  if (NUCLEOTIDE.has(name)) return 'nucleic';
  if (CHAIN_CAP.has(name)) return 'other';
  if (atoms.some((a) => a.name === 'CA' && a.element === 'C') && has('N', 'C')) return 'protein';
  if (has("C1'", 'C1*') && has('P', "O3'", 'O3*', "O5'", 'O5*')) return 'nucleic';
  return 'other';
}

/** Builds the model without its sequences, which each reader fills in with `sequences`. */
export function buildModel(input: BuildInput): StructureModel {
  const { records, warnings } = input;
  const counts: ReadCounts = { atomRecords: records.length, waterAtoms: 0, hydrogens: 0, alternateAtoms: 0, repeatedAtoms: 0, withoutCa: 0 };

  const polymer = settlePolymer(records);
  const chainRuns = new Map<string, RawResidue[]>();
  const hetero: RawResidue[] = [];
  const byKey = new Map<string, RawResidue>();
  records.forEach((r, i) => {
    if (isWater(r.residueName)) {
      counts.waterAtoms++;
      return;
    }
    if (r.element === 'H' || r.element === 'D') {
      counts.hydrogens++;
      return;
    }
    // in a chain, two residue names under one number are alternates of one residue
    const chainKey = `${r.chainId}|${r.labelId}`;
    const key = `${polymer[i] ? '' : r.residueName}|${chainKey}|${r.number}|${r.insertion}`;
    let raw = byKey.get(key);
    if (!raw) {
      raw = { polymer: polymer[i], chainId: r.chainId, labelId: r.labelId, number: r.number, insertion: r.insertion, sequenceIndex: r.sequenceIndex, atoms: [] };
      byKey.set(key, raw);
      if (raw.polymer) {
        const run = chainRuns.get(chainKey);
        if (run) run.push(raw);
        else chainRuns.set(chainKey, [raw]);
      } else hetero.push(raw);
    }
    raw.atoms.push(r);
  });

  const residues: StructureResidue[] = [];
  const chains: StructureChain[] = [];
  const kept: AtomRecord[] = [];
  const owner: number[] = [];
  const add = (raw: RawResidue, chain: number): StructureResidue => {
    const { name, atoms } = chooseAtoms(raw.atoms, counts);
    const kind = kindOf(raw, name, atoms);
    const atomStart = kept.length;
    const index = residues.length;
    let [ca, o, c1, p] = [-1, -1, -1, -1];
    for (const a of atoms) {
      const row = kept.length;
      if (a.name === 'CA' && a.element === 'C') ca = row;
      else if (a.name === 'O') o = row;
      else if (a.name === "C1'" || a.name === 'C1*') c1 = row;
      else if (a.name === 'P') p = row;
      kept.push(a);
      owner.push(index);
    }
    if (chain < 0 || kind === 'nucleic') ca = o = -1;
    if (kind === 'protein' && ca < 0) counts.withoutCa++;
    const nucleic = kind === 'nucleic' ? (c1 >= 0 ? c1 : p) : -1;
    const residue: StructureResidue = {
      index,
      chain,
      chainId: raw.chainId,
      labelId: raw.labelId,
      name,
      kind,
      number: raw.number,
      insertion: raw.insertion,
      sequenceIndex: raw.sequenceIndex,
      atomStart,
      atomEnd: kept.length,
      ca,
      o,
      anchor: ca >= 0 ? ca : nucleic >= 0 ? nucleic : atomStart,
      fileFold: 'L',
    };
    residues.push(residue);
    return residue;
  };

  for (const run of chainRuns.values()) {
    const index = chains.length;
    const residueStart = residues.length;
    const tally = { protein: 0, nucleic: 0, other: 0 };
    for (const raw of run) {
      const k = add(raw, index).kind;
      if (k === 'protein' || k === 'nucleic' || k === 'other') tally[k]++;
    }
    const kind = tally.protein >= tally.nucleic && tally.protein > 0 ? 'protein' : tally.nucleic > 0 ? 'nucleic' : 'other';
    chains.push({
      index,
      id: run[0].chainId,
      labelId: run[0].labelId,
      kind,
      residueStart,
      residueEnd: residues.length,
      sequence: -1,
      copyOf: run[0].chainId,
      copy: 1,
    });
  }
  const heteroStart = residues.length;
  for (const raw of hetero) add(raw, -1);
  if (!residues.length) throw new StructureReadError('This file has no atoms to show: only water, hydrogens or nothing at all');
  if (counts.repeatedAtoms)
    warnings.push(
      `${counts.repeatedAtoms} ${counts.repeatedAtoms === 1 ? 'atom was' : 'atoms were'} given more than once under the same chain, number and name. Only the first of each was used.`,
    );

  const n = kept.length;
  const atoms: AtomTable = {
    count: n,
    x: Float64Array.from(kept, (a) => a.x),
    y: Float64Array.from(kept, (a) => a.y),
    z: Float64Array.from(kept, (a) => a.z),
    occupancy: Float32Array.from(kept, (a) => a.occupancy),
    bFactor: Float32Array.from(kept, (a) => a.bFactor),
    name: kept.map((a) => a.name),
    element: kept.map((a) => a.element),
    residue: Int32Array.from(owner),
  };

  let unplaced = 0;
  const place = (list: FoldRecord[], fold: 'H' | 'E'): FileFoldRange[] => {
    const out: FileFoldRange[] = [];
    for (const r of list) {
      let found = false;
      for (const chain of chains) {
        if ((r.by === 'label' ? chain.labelId : chain.id) !== r.chain) continue;
        const range = locate(residues, chain, r);
        if (!range) continue;
        found = true;
        out.push({ chain: chain.index, first: range[0], last: range[1], helixClass: fold === 'H' ? (r.helixClass ?? 1) : null });
        // where a helix and a strand overlap, the helix stays
        for (let i = range[0]; i <= range[1]; i++) if (fold === 'H' || residues[i].fileFold === 'L') residues[i].fileFold = fold;
      }
      if (!found) unplaced++;
    }
    return out;
  };
  const helices = place(input.helices, 'H');
  const strands = place(input.strands, 'E');
  if (unplaced) warnings.push(`${unplaced} of the file's helices and strands name residues that have no coordinates here, and were left out.`);

  return {
    format: input.format,
    entryId: input.entryId,
    title: input.title,
    modelNumber: input.modelNumber,
    modelNumbers: input.modelNumbers,
    atoms,
    residues,
    chains,
    heteroStart,
    helices,
    strands,
    sequences: [],
    assemblies: input.assemblies,
    assembly: null,
    counts,
    warnings,
    ...(input.references ? { references: input.references } : {}),
  };
}

/** First and last residue index of a recorded range. An end that has no coordinates gives way to the nearest one inside. */
function locate(residues: StructureResidue[], chain: StructureChain, r: FoldRecord): [number, number] | null {
  let first = -1;
  let last = -1;
  let firstExact = false;
  let lastExact = false;
  for (let i = chain.residueStart; i < chain.residueEnd; i++) {
    const { number, insertion } = residues[i];
    const from = compareNumbers(number, insertion, r.first, r.firstInsertion);
    const to = compareNumbers(number, insertion, r.last, r.lastInsertion);
    if (from === 0) [first, firstExact] = [i, true];
    else if (!firstExact && first < 0 && from > 0 && to <= 0) first = i;
    if (to === 0) [last, lastExact] = [i, true];
    else if (!lastExact && to < 0 && from >= 0) last = i;
  }
  return first >= 0 && last >= first ? [first, last] : null;
}

/** Connects chains to their sequences once these are known. */
export function attachSequences(model: StructureModel, sequences: ChainSequence[]): void {
  model.sequences = sequences;
  for (const chain of model.chains) chain.sequence = sequences.findIndex((s) => s.labelId === chain.labelId && s.chainId === chain.id);
}
