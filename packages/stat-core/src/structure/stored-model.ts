/**
 * The structure model as a file inside a project: JSON text, compact, complete and exact. Reading it back
 * gives the same model to the last digit (only a zero loses its sign).
 *
 * Layout, version 1
 * - Columns of numbers are written in the shortest of three forms: `{ same }`, one value for all rows;
 *   `{ scale, steps }`, whole numbers where each is the step from the one before, to be added up and divided by
 *   `scale` (coordinates with three decimals have scale 1000); `{ values }`, the numbers as they are.
 * - Columns of words are a list of the different words and a column with the place of each row in it.
 * - `atomSets` lists the different make-ups of a residue: the names and elements of its atoms in order, and
 *   which of them are the Cα, the backbone O and the anchor (-1: none). Each residue names one, so names are
 *   not repeated for every atom and the first and last atom of a residue need not be written.
 * - `sequenceIndex` is 0 where the file does not tell. `fold` has one letter per residue.
 * - Chains, sequences, helices, strands, assemblies, counts and warnings are written as they are in the model.
 *
 * Only a structure as it was read is stored. Assemblies and moved pieces are worked out from it.
 */

import type { AtomTable, Fold, ResidueKind, StructureModel, StructureResidue } from './model.js';
import { STRUCTURE_READER, STRUCTURE_READER_VERSION } from './read.js';

export const STORED_STRUCTURE_VERSION = 1;
const FORMAT = 'panelwise-structure';

type NumberColumn = { same: number } | { scale: number; steps: number[] } | { values: number[] };
interface WordColumn {
  words: string[];
  at: NumberColumn;
}
interface AtomSet {
  names: string[];
  elements: string[];
  ca: number;
  o: number;
  anchor: number;
}
type AsInModel = Omit<StructureModel, 'atoms' | 'residues'>;
interface StoredStructure {
  format: typeof FORMAT;
  version: number;
  reader: { name: string; version: number };
  model: AsInModel;
  atomSets: AtomSet[];
  residues: {
    count: number;
    chainId: WordColumn;
    labelId: WordColumn;
    name: WordColumn;
    kind: WordColumn;
    insertion: WordColumn;
    number: NumberColumn;
    sequenceIndex: NumberColumn;
    atomSet: NumberColumn;
    fold: string;
  };
  atoms: { count: number; x: NumberColumn; y: NumberColumn; z: NumberColumn; occupancy: NumberColumn; bFactor: NumberColumn };
}

const SCALES = [1, 10, 100, 1000, 10_000, 100_000, 1_000_000];
const same = (v: number): number => v;

/** `as` is the precision of the column: `Math.fround` for 32-bit numbers. */
function packNumbers(values: ArrayLike<number>, as: (v: number) => number = same): NumberColumn {
  const n = values.length;
  let equal = true;
  for (let i = 1; i < n && equal; i++) equal = values[i] === values[0];
  if (equal) return { same: n ? values[0] : 0 };
  const scale = SCALES.find((s) => {
    for (let i = 0; i < n; i++) if (Math.abs(values[i]) > 1e9 || as(Math.round(values[i] * s) / s) !== values[i]) return false;
    return true;
  });
  if (scale === undefined) return { values: Array.from(values) };
  const steps = new Array<number>(n);
  for (let i = 0, last = 0; i < n; i++) {
    const v = Math.round(values[i] * scale);
    steps[i] = v - last;
    last = v;
  }
  return { scale, steps };
}
function packWords(values: readonly string[]): WordColumn {
  const words = [...new Set(values)];
  const place = new Map(words.map((w, i) => [w, i]));
  return { words, at: packNumbers(values.map((v) => place.get(v)!)) };
}

/** The bytes to store. The same model gives the same bytes. */
export function packStructure(model: StructureModel): Uint8Array {
  if (model.assembly !== null) throw new Error('Store the structure as it was read, not an assembly of it');
  const { atoms, residues, ...rest } = model;
  const sets = new Map<string, number>();
  const atomSets: AtomSet[] = [];
  const atomSet = residues.map((r) => {
    const from = (row: number): number => (row < 0 ? -1 : row - r.atomStart);
    const set: AtomSet = {
      names: atoms.name.slice(r.atomStart, r.atomEnd),
      elements: atoms.element.slice(r.atomStart, r.atomEnd),
      ca: from(r.ca),
      o: from(r.o),
      anchor: from(r.anchor),
    };
    const key = JSON.stringify(set);
    let k = sets.get(key);
    if (k === undefined) {
      k = atomSets.push(set) - 1;
      sets.set(key, k);
    }
    return k;
  });
  const stored: StoredStructure = {
    format: FORMAT,
    version: STORED_STRUCTURE_VERSION,
    reader: { name: STRUCTURE_READER, version: STRUCTURE_READER_VERSION },
    model: rest,
    atomSets,
    residues: {
      count: residues.length,
      chainId: packWords(residues.map((r) => r.chainId)),
      labelId: packWords(residues.map((r) => r.labelId)),
      name: packWords(residues.map((r) => r.name)),
      kind: packWords(residues.map((r) => r.kind)),
      insertion: packWords(residues.map((r) => r.insertion)),
      number: packNumbers(residues.map((r) => r.number)),
      sequenceIndex: packNumbers(residues.map((r) => r.sequenceIndex ?? 0)),
      atomSet: packNumbers(atomSet),
      fold: residues.map((r) => r.fileFold).join(''),
    },
    atoms: {
      count: atoms.count,
      x: packNumbers(atoms.x),
      y: packNumbers(atoms.y),
      z: packNumbers(atoms.z),
      occupancy: packNumbers(atoms.occupancy, Math.fround),
      bFactor: packNumbers(atoms.bFactor, Math.fround),
    },
  };
  return new TextEncoder().encode(JSON.stringify(stored));
}

export interface UnpackedStructure {
  model: StructureModel;
  /** The program that read the file, and its version. */
  reader: { name: string; version: number };
}

/** Reads stored bytes back. Throws an error with a sentence for the user when they are damaged or from a newer version. */
export function unpackStructure(bytes: Uint8Array): UnpackedStructure {
  const damaged = (): Error => new Error('The structure data in this project is damaged and cannot be read');
  let stored: StoredStructure;
  try {
    stored = JSON.parse(new TextDecoder().decode(bytes)) as StoredStructure;
  } catch {
    throw damaged();
  }
  if (stored?.format !== FORMAT) throw damaged();
  if (stored.version > STORED_STRUCTURE_VERSION) throw new Error('The structure data in this project was written by a newer version of Panelwise');
  try {
    return { model: unpack(stored), reader: { name: stored.reader.name, version: stored.reader.version } };
  } catch {
    throw damaged();
  }
}

/** Any error in here means that the data is damaged. */
function unpack(stored: StoredStructure): StructureModel {
  const need = (ok: boolean): void => {
    if (!ok) throw new Error('damaged');
  };
  const within = (v: number, from: number, to: number): boolean => Number.isInteger(v) && v >= from && v < to;
  const fill = (column: NumberColumn, out: Float64Array | Float32Array): void => {
    if ('same' in column) {
      need(Number.isFinite(column.same));
      out.fill(column.same);
      return;
    }
    const list = 'steps' in column ? column.steps : column.values;
    need(list.length === out.length && list.every(Number.isFinite));
    if ('values' in column) {
      out.set(list);
      return;
    }
    need(column.scale > 0);
    for (let i = 0, sum = 0; i < list.length; i++) out[i] = (sum += list[i]) / column.scale;
  };
  const numbers = (column: NumberColumn, count: number): Float64Array => {
    const out = new Float64Array(count);
    fill(column, out);
    return out;
  };

  const { model, atomSets } = stored;
  const n = stored.residues.count;
  const count = stored.atoms.count;
  // more than any reader lets in; keeps damaged data from filling the memory
  need(within(n, 0, 1e7) && within(count, 0, 1e7));
  const words = (column: WordColumn): string[] =>
    Array.from(numbers(column.at, n), (i) => {
      need(typeof column.words[i] === 'string');
      return column.words[i];
    });
  const [chainId, labelId, name, kind, insertion] = [words(stored.residues.chainId), words(stored.residues.labelId), words(stored.residues.name), words(stored.residues.kind), words(stored.residues.insertion)];
  const [number, sequenceIndex, atomSet] = [numbers(stored.residues.number, n), numbers(stored.residues.sequenceIndex, n), numbers(stored.residues.atomSet, n)];
  const { fold } = stored.residues;
  need(/^[HEL]*$/.test(fold) && fold.length === n);

  need(within(model.heteroStart, 0, n + 1));
  const chainOf = new Int32Array(n).fill(-1);
  model.chains.forEach((c, i) => {
    need(c.index === i && within(c.residueStart, 0, model.heteroStart + 1) && within(c.residueEnd, c.residueStart, model.heteroStart + 1) && within(c.sequence, -1, model.sequences.length));
    chainOf.fill(i, c.residueStart, c.residueEnd);
  });
  for (const f of [...model.helices, ...model.strands]) need(within(f.chain, 0, model.chains.length) && within(f.first, 0, n) && within(f.last, f.first, n));
  need(Array.isArray(model.assemblies) && Array.isArray(model.warnings) && Array.isArray(model.modelNumbers));

  const atoms: AtomTable = {
    count,
    x: numbers(stored.atoms.x, count),
    y: numbers(stored.atoms.y, count),
    z: numbers(stored.atoms.z, count),
    occupancy: new Float32Array(count),
    bFactor: new Float32Array(count),
    name: [],
    element: [],
    residue: new Int32Array(count),
  };
  fill(stored.atoms.occupancy, atoms.occupancy);
  fill(stored.atoms.bFactor, atoms.bFactor);
  const residues: StructureResidue[] = [];
  for (let i = 0, at = 0; i < n; i++) {
    const set = atomSets[atomSet[i]];
    const size = set.names.length;
    need(size > 0 && set.elements.length === size && at + size <= count && within(set.anchor, 0, size) && within(set.ca, -1, size) && within(set.o, -1, size));
    for (let k = 0; k < size; k++) {
      atoms.name.push(set.names[k]);
      atoms.element.push(set.elements[k]);
      atoms.residue[at + k] = i;
    }
    residues.push({
      index: i,
      chain: chainOf[i],
      chainId: chainId[i],
      labelId: labelId[i],
      name: name[i],
      kind: kind[i] as ResidueKind,
      number: number[i],
      insertion: insertion[i],
      sequenceIndex: sequenceIndex[i] || null,
      atomStart: at,
      atomEnd: at + size,
      ca: set.ca < 0 ? -1 : at + set.ca,
      o: set.o < 0 ? -1 : at + set.o,
      anchor: at + set.anchor,
      fileFold: fold[i] as Fold,
    });
    at += size;
  }
  need(atoms.name.length === count);
  return { ...model, atoms, residues };
}
