/**
 * Readers for molecular structure files: PDB and mmCIF text → the structure model (`model.ts`).
 *
 * Text in, model out: no file and no network access, so the same code runs in the browser. Compressed
 * files have to be unpacked before.
 *
 * What a reader does when a file is not right
 * - mmCIF: a file that breaks the format is refused with a line number (see `cif.ts`).
 * - PDB: every line stands alone, so a line that cannot be read is skipped and `warnings` says how many.
 * - Facts beside the coordinates (assemblies, helices, sequences) that cannot be read are left out with a
 *   warning; the coordinates are still used.
 */

import {
  attachSequences,
  buildModel,
  compareNumbers,
  FARTHEST,
  isModifiedAmino,
  isStandardResidue,
  isWater,
  type AtomRecord,
  type FoldRecord,
} from './build.js';
import { cifValue, parseCif, StructureReadError, type CifBlock, type CifCategory } from './cif.js';
import { combineMoves, type RigidMove, type Vec3 } from './geometry.js';
import { cifReferences, pdbReferences } from './references.js';
import type { AssemblyPart, ChainSequence, MissingResidue, StructureAssembly, StructureModel } from './model.js';

/**
 * Name and version of this reader. They are stored with every structure that was read. Raise the version with
 * every change after which the same file could give another model.
 */
export const STRUCTURE_READER = 'panelwise-structure-reader';
export const STRUCTURE_READER_VERSION = 1;

export interface ReadStructureOptions {
  /** Model number to read. Without it, the first model in the file. */
  model?: number;
  /** mmCIF only: the data block, by name. Without it, the first block that has coordinates. */
  block?: string;
  /** Refuse a file with more atoms than this in one model. Default 1,000,000. */
  maxAtoms?: number;
}

const MAX_ATOMS = 1_000_000;
const MAX_TEXT = 400_000_000;
/** No known assembly comes near this many copies; a file that asks for more is wrong. */
const MAX_COPIES = 10_000;

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?(?:\(\d+\))?$/;
/** A plain number, else null. Allows the mmCIF form with an uncertainty, `1.23(4)`. */
function toNumber(text: string | null): number | null {
  const t = text?.trim() ?? '';
  return NUMBER.test(t) ? Number.parseFloat(t) : null;
}
function toInteger(text: string | null): number | null {
  const t = text?.trim() ?? '';
  return /^[+-]?\d{1,9}$/.test(t) ? Number.parseInt(t, 10) : null;
}
const shorten = (list: (string | number)[]): string => (list.length > 10 ? `${list.slice(0, 10).join(', ')} …` : list.join(', '));
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

function tooManyAtoms(max: number): StructureReadError {
  return new StructureReadError(`This file has more than ${max.toLocaleString('en-US')} atoms in one model, which is more than can be read`);
}
function noSuchModel(model: number, there: number[]): StructureReadError {
  return new StructureReadError(`Model ${model} is not in this file (it has ${shorten(there)})`);
}

/** Tells the formats apart by their content, never by a file name. Null when it is neither. */
export function structureFormat(text: string): 'pdb' | 'mmcif' | null {
  const first = /^(?:\uFEFF)?(?:\s|#[^\n]*(?:\n|$))*(\S+)/.exec(text.slice(0, 100_000))?.[1] ?? '';
  if (/^data_/i.test(first)) return 'mmcif';
  if (/^(?:ATOM {2}|HETATM|HEADER|MODEL {2}|CRYST1|SEQRES|REMARK|TITLE )/m.test(text)) return 'pdb';
  if (/^_atom_site\./im.test(text)) return 'mmcif';
  return null;
}

/** Reads PDB or mmCIF text. Throws `StructureReadError` with a sentence for the user when it cannot. */
export function readStructure(text: string, options: ReadStructureOptions = {}): StructureModel {
  if (!text.trim()) throw new StructureReadError('This file is empty');
  if (text.length > MAX_TEXT) throw new StructureReadError('This file is too large to read');
  if (text.startsWith('\u001f') || text.slice(0, 1000).includes('\u0000'))
    throw new StructureReadError('This is not text. If the file is compressed, unpack it first');
  const format = structureFormat(text);
  if (format === 'mmcif') return readMmcif(text, options);
  if (format === 'pdb') return readPdb(text, options);
  throw new StructureReadError('This is neither a PDB file nor an mmCIF file');
}

// ---- mmCIF -----------------------------------------------------------------------------------------

/**
 * `1`, `1,3`, `1-60`, `(1-4)`, `(X0)(1-5)`, `(1,2),(5)` → lists of operator names. Within one list the
 * last name is applied first. Null when it cannot be read or asks for too many copies.
 */
export function parseOperators(expression: string): string[][] | null {
  const s = expression.replace(/\s+/g, '');
  const names = (text: string): string[] | null => {
    const out: string[] = [];
    for (const part of text.split(',')) {
      if (!part) continue;
      const m = /^(\d{1,9})-(\d{1,9})$/.exec(part);
      if (!m) {
        out.push(part);
        continue;
      }
      const [from, to] = [Number(m[1]), Number(m[2])];
      if (to < from || to - from >= MAX_COPIES) return null;
      for (let k = from; k <= to; k++) out.push(String(k));
    }
    return out.length && out.length <= MAX_COPIES ? out : null;
  };
  const out: string[][] = [];
  // commas outside brackets separate terms; brackets side by side are multiplied
  for (const term of s.split(/,(?![^(]*\))/)) {
    if (!term) continue;
    let lists: string[][] = [[]];
    const groups = term.includes('(') ? term.match(/^(?:\([^()]*\))+$/) && [...term.matchAll(/\(([^()]*)\)/g)].map((m) => m[1]) : [term];
    if (!groups) return null;
    for (const g of groups) {
      const list = names(g);
      if (!list || lists.length * list.length > MAX_COPIES) return null;
      lists = lists.flatMap((l) => list.map((x) => [...l, x]));
    }
    out.push(...lists);
    if (out.length > MAX_COPIES) return null;
  }
  return out.length ? out : null;
}

export function readMmcif(text: string, options: ReadStructureOptions = {}): StructureModel {
  const blocks = parseCif(text);
  if (!blocks.length) throw new StructureReadError('This mmCIF file has no data in it');
  const withAtoms = blocks.filter((b) => b.categories.has('_atom_site'));
  let block: CifBlock | undefined = withAtoms[0];
  if (options.block !== undefined) {
    block = blocks.find((b) => b.name === options.block);
    if (!block) throw new StructureReadError(`Data block ${options.block} is not in this file (it has ${shorten(blocks.map((b) => b.name))})`);
  }
  const site = block?.categories.get('_atom_site');
  if (!block || !site) throw new StructureReadError('This mmCIF file has no atom coordinates (_atom_site)');
  for (const f of ['cartn_x', 'cartn_y', 'cartn_z']) if (!site.columns.has(f)) throw new StructureReadError(`The atom table of this mmCIF file has no column _atom_site.${f}`);

  const warnings: string[] = [];
  if (options.block === undefined && withAtoms.length > 1)
    warnings.push(`This file holds ${withAtoms.length} structures (${shorten(withAtoms.map((b) => b.name))}). The first one was read.`);

  const empty: CifCategory = { columns: new Map(), width: 0, rows: 0, values: [] };
  const table = (name: string): CifCategory => block.categories.get(name) ?? empty;
  const each = (name: string, use: (get: (...fields: string[]) => string | null) => void): void => {
    const c = table(name);
    for (let r = 0; r < c.rows; r++) use((...fields) => cifValue(c, r, ...fields));
  };

  const entityType = new Map<string, string>();
  each('_entity', (get) => {
    const id = get('id');
    const type = get('type');
    if (id !== null && type !== null) entityType.set(id, type.toLowerCase());
  });
  const entitySequence = new Map<string, Map<number, string>>();
  each('_entity_poly_seq', (get) => {
    const id = get('entity_id') ?? '';
    const place = toInteger(get('num'));
    const name = get('mon_id');
    if (place === null || name === null) return;
    let names = entitySequence.get(id);
    if (!names) entitySequence.set(id, (names = new Map()));
    if (!names.has(place)) names.set(place, name);
  });

  // ---- atoms
  const maxAtoms = options.maxAtoms ?? MAX_ATOMS;
  const records: AtomRecord[] = [];
  const models = new Set<number>();
  let use = options.model;
  const entityOf = new Map<string, string>();
  const authorOf = new Map<string, string>();
  for (let r = 0; r < site.rows; r++) {
    const get = (...fields: string[]): string | null => cifValue(site, r, ...fields);
    const bad = (v: string | null, what: string): never => {
      throw new StructureReadError(`Atom ${r + 1} of this mmCIF file: "${v ?? 'nothing'}" is not a ${what}`);
    };
    const coordinate = (field: string): number => {
      const v = get(field);
      const x = toNumber(v);
      return x === null || Math.abs(x) > FARTHEST ? bad(v, `coordinate (${field.slice(-1)})`) : x;
    };
    const integer = (v: string | null, what: string): number => toInteger(v) ?? bad(v, what);
    const modelText = get('pdbx_pdb_model_num');
    const model = modelText === null ? 1 : integer(modelText, 'model number');
    models.add(model);
    use ??= model;
    if (model !== use) continue;
    if (records.length >= maxAtoms) throw tooManyAtoms(maxAtoms);

    const residueName = get('auth_comp_id', 'label_comp_id') ?? '';
    const labelSeq = get('label_seq_id');
    const labelId = get('label_asym_id', 'auth_asym_id') ?? '';
    const chainId = get('auth_asym_id', 'label_asym_id') ?? '';
    const entity = get('label_entity_id');
    if (entity !== null && !entityOf.has(labelId)) entityOf.set(labelId, entity);
    if (!authorOf.has(labelId)) authorOf.set(labelId, chainId);
    const type = entity === null ? undefined : entityType.get(entity);
    // the file's own list of entities decides; without one, a place in a listed sequence; else the residue itself
    let polymer: boolean | null = null;
    if (type !== undefined) polymer = type === 'polymer';
    else if (labelSeq !== null && entity !== null && entitySequence.has(entity)) polymer = true;
    else if (labelSeq === null && get('group_pdb') === 'HETATM') polymer = isModifiedAmino(residueName);
    const name = get('auth_atom_id', 'label_atom_id') ?? '';
    records.push({
      name,
      element: elementOf(get('type_symbol') ?? '', name, residueName),
      alt: get('label_alt_id') ?? '',
      residueName,
      chainId,
      labelId,
      number: integer(get('auth_seq_id', 'label_seq_id') ?? '0', 'residue number'),
      insertion: get('pdbx_pdb_ins_code') ?? '',
      sequenceIndex: labelSeq === null ? null : integer(labelSeq, 'place in the sequence'),
      x: coordinate('cartn_x'),
      y: coordinate('cartn_y'),
      z: coordinate('cartn_z'),
      occupancy: toNumber(get('occupancy')) ?? 1,
      bFactor: toNumber(get('b_iso_or_equiv')) ?? 0,
      polymer,
    });
  }
  const modelNumbers = [...models];
  if (!modelNumbers.length || use === undefined) throw new StructureReadError('This mmCIF file has no atom coordinates (_atom_site)');
  if (!records.length) throw noSuchModel(use, modelNumbers);

  // ---- helices and strands
  const helices: FoldRecord[] = [];
  const strands: FoldRecord[] = [];
  const fold = (get: (...fields: string[]) => string | null, helixClass: number | null): FoldRecord | null => {
    const label = get('beg_label_asym_id');
    const first = toInteger(get('beg_auth_seq_id', 'beg_label_seq_id'));
    const last = toInteger(get('end_auth_seq_id', 'end_label_seq_id'));
    const chain = label ?? get('beg_auth_asym_id');
    if (first === null || last === null || chain === null) return null;
    return {
      by: label !== null ? 'label' : 'author',
      chain,
      first,
      firstInsertion: get('pdbx_beg_pdb_ins_code') ?? '',
      last,
      lastInsertion: get('pdbx_end_pdb_ins_code') ?? '',
      helixClass,
    };
  };
  each('_struct_conf', (get) => {
    const type = (get('conf_type_id') ?? '').toUpperCase();
    // left-handed polyproline has no hydrogen bonds inside and is not drawn as a helix; turns and bends are loops
    if (type.startsWith('HELX') && !type.endsWith('PP_P')) {
      const helixClass = toInteger(get('pdbx_pdb_helix_class')) ?? (type.includes('3T') ? 5 : 1);
      const h = helixClass === 10 ? null : fold(get, helixClass);
      if (h) helices.push(h);
    } else if (type.startsWith('STRN')) {
      const e = fold(get, null);
      if (e) strands.push(e);
    }
  });
  each('_struct_sheet_range', (get) => {
    const e = fold(get, null);
    if (e) strands.push(e);
  });

  // ---- assemblies
  const operators = new Map<string, RigidMove>();
  each('_pdbx_struct_oper_list', (get) => {
    const row = (p: number): Vec3 => [1, 2, 3].map((q) => toNumber(get(`matrix[${p}][${q}]`)) ?? NaN) as Vec3;
    const move: RigidMove = { turn: [row(1), row(2), row(3)], shift: [1, 2, 3].map((p) => toNumber(get(`vector[${p}]`)) ?? NaN) as Vec3 };
    if (wholeMove(move)) operators.set(get('id') ?? '', move);
  });
  const assemblies = new Map<string, StructureAssembly>();
  const broken = new Set<string>();
  each('_pdbx_struct_assembly', (get) => {
    const id = get('id') ?? '';
    assemblies.set(id, { id, details: get('details') ?? '', parts: [] });
  });
  each('_pdbx_struct_assembly_gen', (get) => {
    const id = get('assembly_id') ?? '';
    let assembly = assemblies.get(id);
    if (!assembly) assemblies.set(id, (assembly = { id, details: '', parts: [] }));
    const lists = parseOperators(get('oper_expression') ?? '');
    const moves = lists?.map((list) => list.map((name) => operators.get(name)));
    if (!moves || moves.some((m) => m.includes(undefined))) {
      broken.add(id);
      return;
    }
    assembly.parts.push({
      by: 'label',
      chains: (get('asym_id_list') ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      moves: (moves as RigidMove[][]).map((m) => m.reduce(combineMoves)),
    });
  });

  const model = buildModel({
    format: 'mmcif',
    entryId: cifFirst(block, '_entry', 'id') ?? block.name,
    title: tidy(cifFirst(block, '_struct', 'title') ?? ''),
    modelNumber: use,
    modelNumbers,
    records,
    helices,
    strands,
    assemblies: usableAssemblies([...assemblies.values()], broken, warnings),
    warnings,
    references: cifReferences(block),
  });

  // ---- sequences, and what of them has no coordinates
  each('_struct_asym', (get) => {
    const id = get('id');
    const entity = get('entity_id');
    if (id !== null && entity !== null) entityOf.set(id, entity);
  });
  const labels: string[] = [];
  each('_struct_asym', (get) => labels.push(get('id') ?? ''));
  for (const id of entityOf.keys()) if (!labels.includes(id)) labels.push(id);
  const scheme = new Map<string, { chain: string | null; number: number | null; insertion: string }>();
  each('_pdbx_poly_seq_scheme', (get) => {
    const key = `${get('asym_id') ?? ''}|${get('seq_id') ?? ''}`;
    if (!scheme.has(key)) scheme.set(key, { chain: get('pdb_strand_id'), number: toInteger(get('pdb_seq_num')), insertion: get('pdb_ins_code') ?? '' });
  });
  const sequences: ChainSequence[] = [];
  for (const labelId of labels) {
    const names = entitySequence.get(entityOf.get(labelId) ?? '');
    if (!names) continue;
    const seen = new Set<number>();
    for (const r of model.residues) if (r.chain >= 0 && r.labelId === labelId && r.sequenceIndex !== null) seen.add(r.sequenceIndex);
    const missing: MissingResidue[] = [];
    for (const [place, name] of names) {
      if (seen.has(place)) continue;
      const at = scheme.get(`${labelId}|${place}`);
      missing.push({ name, number: at?.number ?? null, insertion: at?.insertion ?? '', sequenceIndex: place });
    }
    sequences.push({
      chainId: authorOf.get(labelId) ?? scheme.get(`${labelId}|1`)?.chain ?? labelId,
      labelId,
      names: [...names.values()],
      missing,
      matched: [...seen].every((k) => names.has(k)),
    });
  }
  attachSequences(model, sequences);
  return model;
}

const cifFirst = (block: CifBlock, category: string, field: string): string | null => {
  const c = block.categories.get(category);
  return c && c.rows > 0 ? cifValue(c, 0, field) : null;
};
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
const wholeMove = (m: RigidMove): boolean => m.turn.length === 3 && m.turn.every((r) => r?.length === 3 && r.every(Number.isFinite)) && m.shift.every(Number.isFinite);

function usableAssemblies(all: StructureAssembly[], broken: ReadonlySet<string>, warnings: string[]): StructureAssembly[] {
  const out = all.filter((a) => !broken.has(a.id) && a.parts.some((p) => p.moves.length && p.chains.length));
  if (out.length < all.length) {
    const left = all.filter((a) => !out.includes(a)).map((a) => a.id);
    warnings.push(`The file does not describe ${left.length === 1 ? 'assembly' : 'assemblies'} ${shorten(left)} in full, so ${left.length === 1 ? 'it' : 'they'} cannot be built.`);
  }
  return out;
}

/** The element column when it holds one, otherwise worked out from the atom name. */
function elementOf(column: string, name: string, residueName: string, paddedName = ''): string {
  const c = column.trim().toUpperCase();
  if (/^[A-Z]{1,2}$/.test(c)) return c;
  const letters = name.replace(/^\d+/, '').toUpperCase();
  // PDB files start a two-letter element one column earlier: "CA  " is calcium, " CA " is a Cα
  // (a name that fills all four columns says nothing, so its first letter is taken)
  const two = /^[A-Z]{2}.? /.test(paddedName) && !isStandardResidue(residueName) && !isModifiedAmino(residueName);
  if (two) return letters.slice(0, 2);
  if (!paddedName && letters === residueName.toUpperCase()) return letters.slice(0, 2);
  return letters.slice(0, 1);
}

// ---- PDB -------------------------------------------------------------------------------------------

/**
 * Two-letter chain names: the format has one column for the chain name, and large structures written by
 * common programs put the first letter in the empty column before it. Other programs use that same column
 * for a fourth letter of the residue name (TIP3, POPC). Which one a file does shows in its amino acids and
 * nucleotides: their names have at most three letters, so a letter after them belongs to the chain name.
 */
function hasTwoLetterChains(lines: string[]): boolean {
  return lines.some((l) => l.startsWith('ATOM  ') && l[20] !== undefined && l[20] !== ' ' && isStandardResidue(l.slice(17, 20).trim()));
}

export function readPdb(text: string, options: ReadStructureOptions = {}): StructureModel {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const maxAtoms = options.maxAtoms ?? MAX_ATOMS;
  const twoLetters = hasTwoLetterChains(lines);
  const warnings: string[] = [];
  const at = (line: string, from: number, to = from + 1): string => line.slice(from, to).trim();

  // the last atom line and the end marks (TER) of each chain, and the sequences: needed before the atoms
  const lastAtom = new Map<string, number>();
  const lastTer = new Map<string, number>();
  const sequenceNames = new Map<string, string[]>();
  const chainOf = (line: string): string => (twoLetters ? at(line, 20, 22) : at(line, 21));
  let previousChain = '';
  let modelOrdinal = 0;
  const perModel = (chain: string): string => `${modelOrdinal}|${chain}`;
  lines.forEach((line, i) => {
    if (line.startsWith('ATOM  ')) {
      previousChain = chainOf(line);
      lastAtom.set(perModel(previousChain), i);
    } else if (line.startsWith('HETATM')) previousChain = chainOf(line);
    else if (line.startsWith('TER')) lastTer.set(perModel(line.length > 21 ? chainOf(line) : previousChain), i);
    else if (line.startsWith('MODEL ')) modelOrdinal++;
    else if (line.startsWith('SEQRES')) {
      const c = at(line, 10, 12);
      const names = line.slice(19).trim().split(/\s+/).filter(Boolean);
      const list = sequenceNames.get(c);
      if (list) for (const n of names) list.push(n);
      else sequenceNames.set(c, names);
    }
  });
  modelOrdinal = 0;
  const inSequence = new Map([...sequenceNames].map(([c, names]) => [c, new Set(names)]));
  /** HETATM lines after a chain's end are ligands, even when their name also occurs in the sequence. */
  const heteroInChain = (chain: string, name: string, i: number): boolean | null => {
    const ter = lastTer.get(perModel(chain));
    const ended = ter !== undefined && ter > (lastAtom.get(perModel(chain)) ?? -1);
    if (ended && i > ter) return false;
    if (isModifiedAmino(name) || inSequence.get(chain)?.has(name)) return true;
    // a file without sequences cannot say; before the chain's end, a full backbone decides
    return ended && !inSequence.has(chain) ? null : false;
  };

  const records: AtomRecord[] = [];
  const models = new Set<number>();
  const helices: FoldRecord[] = [];
  const strands: FoldRecord[] = [];
  const missing = new Map<string, (MissingResidue & { model: number | null })[]>();
  const assemblies: { id: string; details: string; parts: (AssemblyPart & { rows: number })[] }[] = [];
  const brokenAssemblies = new Set<string>();
  let modelNumber = 1;
  let use = options.model;
  let skipped = 0;
  let firstSkipped = 0;
  let badFacts = 0;
  let ended = false;
  let entryId = '';
  let title = '';
  const journalLines: string[] = [];
  const relatedLines: string[] = [];
  let hasHeader = false;
  let declaredAtoms: number | null = null;
  let atomLines = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const kind = line.slice(0, 6);
    if (kind === 'ATOM  ' || kind === 'HETATM') {
      atomLines++;
      models.add(modelNumber);
      use ??= modelNumber;
      if (modelNumber !== use) continue;
      if (records.length >= maxAtoms) throw tooManyAtoms(maxAtoms);
      const residueName = twoLetters ? at(line, 17, 20) : at(line, 17, 21);
      const chainId = chainOf(line);
      const [x, y, z] = [toNumber(line.slice(30, 38)), toNumber(line.slice(38, 46)), toNumber(line.slice(46, 54))];
      // water is dropped later, and large files run out of numbers for it
      const number = toInteger(line.slice(22, 26)) ?? (isWater(residueName) ? 0 : null);
      if (line.length < 54 || number === null || x === null || y === null || z === null || Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > FARTHEST) {
        if (!skipped++) firstSkipped = i + 1;
        continue;
      }
      const name = at(line, 12, 16);
      const listed = inSequence.get(chainId)?.has(residueName) ?? false;
      records.push({
        name,
        element: elementOf(line.slice(76, 78), name, residueName, line.slice(12, 16)),
        alt: at(line, 16),
        residueName,
        chainId,
        labelId: chainId,
        number,
        insertion: at(line, 26),
        sequenceIndex: null,
        x,
        y,
        z,
        occupancy: toNumber(line.slice(54, 60)) ?? 1,
        bFactor: toNumber(line.slice(60, 66)) ?? 0,
        polymer: kind === 'ATOM  ' ? listed || null : heteroInChain(chainId, residueName, i),
      });
    } else if (kind === 'MODEL ') {
      modelOrdinal++;
      modelNumber = toInteger(line.slice(6, 20)) ?? modelNumber;
    }
    else if (kind === 'ENDMDL') modelNumber++;
    else if (kind === 'HEADER') {
      hasHeader = true;
      entryId = at(line, 62, 66);
    } else if (kind === 'TITLE ') title += ` ${line.slice(10, 80)}`;
    else if (kind === 'JRNL  ') journalLines.push(line);
    else if (kind === 'HELIX ') {
      const h = pdbFold(at(line, 18, 20), line.slice(21, 25), at(line, 25), line.slice(33, 37), at(line, 37), toInteger(line.slice(38, 40)) ?? 1);
      // class 10 is polyproline, which is not drawn as a helix
      if (!h) badFacts++;
      else if (h.helixClass !== 10) helices.push(h);
    } else if (kind === 'SHEET ') {
      const e = pdbFold(at(line, 20, 22), line.slice(22, 26), at(line, 26), line.slice(33, 37), at(line, 37), null);
      if (e) strands.push(e);
      else badFacts++;
    } else if (kind === 'REMARK') {
      const remark = line.slice(7, 10);
      const rest = line.slice(10);
      let m: RegExpExecArray | null;
      if (remark === '465' && (m = /^\s*(?:(\d+)\s+)?([A-Z0-9]{1,3})\s+(\S{1,2})\s+(-?\d+)([A-Z]?)\s*$/.exec(rest))) {
        const list = missing.get(m[3]) ?? [];
        list.push({ name: m[2], number: Number(m[4]), insertion: m[5], sequenceIndex: null, model: toInteger(m[1] ?? '') });
        missing.set(m[3], list);
      } else if (remark === '900') relatedLines.push(rest);
      else if (remark === '350') {
        const assembly = assemblies[assemblies.length - 1];
        const part = assembly?.parts[assembly.parts.length - 1];
        if ((m = /BIOMOLECULE:\s*(\S+)/.exec(rest))) assemblies.push({ id: m[1], details: '', parts: [] });
        else if (assembly && (m = /BIOLOGICAL UNIT:\s*(.*\S)/.exec(rest))) assembly.details ||= m[1].toLowerCase();
        else if (assembly && (m = /(APPLY THE FOLLOWING TO|AND) CHAINS:\s*(.*)/.exec(rest))) {
          const chains = m[2].split(',').map((x) => x.trim()).filter(Boolean);
          if (m[1] === 'AND' && part) part.chains.push(...chains);
          else assembly.parts.push({ by: 'author', chains, moves: [], rows: 0 });
        } else if (assembly && part && (m = /BIOMT([123])\s+\S+\s+(.*)/.exec(rest))) {
          const row = Number(m[1]) - 1;
          const v = m[2].trim().split(/\s+/).map((x) => toNumber(x) ?? NaN);
          if (row === 0) part.moves.push({ turn: [[NaN, NaN, NaN], [NaN, NaN, NaN], [NaN, NaN, NaN]], shift: [NaN, NaN, NaN] });
          const move = part.moves[part.moves.length - 1];
          if (move && v.length === 4) {
            move.turn[row] = [v[0], v[1], v[2]];
            move.shift[row] = v[3];
          } else brokenAssemblies.add(assembly.id);
        }
      }
    } else if (kind === 'MASTER') declaredAtoms = toInteger(line.slice(50, 55));
    else if (kind.trim() === 'END') ended = true;
  }

  const modelNumbers = [...models];
  if (!atomLines || use === undefined) throw new StructureReadError('This PDB file has no atom coordinates (no ATOM lines)');
  if (!models.has(use)) throw noSuchModel(use, modelNumbers);
  if (!records.length) throw new StructureReadError(`None of the ${atomLines} atom lines of this PDB file can be read. The first is line ${firstSkipped}`);
  if (skipped) warnings.push(`${count(skipped, 'atom line', 'atom lines')} could not be read and ${skipped === 1 ? 'was' : 'were'} skipped, the first at line ${firstSkipped}.`);
  if (badFacts) warnings.push(`${count(badFacts, 'helix or strand record', 'helix and strand records')} could not be read and ${badFacts === 1 ? 'was' : 'were'} skipped.`);
  if (hasHeader && !ended) warnings.push('The file does not end with an END line. It may be cut short.');
  // the file's own count may leave out alternate locations, so only too few atoms are a sign of trouble
  if (declaredAtoms !== null && modelNumbers.length === 1 && declaredAtoms > atomLines)
    warnings.push(`The file says it has ${declaredAtoms} atoms, but ${atomLines} atom lines were found.`);
  for (const a of assemblies) if (a.parts.some((p) => !p.moves.every(wholeMove))) brokenAssemblies.add(a.id);

  const model = buildModel({
    format: 'pdb',
    entryId,
    title: tidy(title),
    modelNumber: use,
    modelNumbers,
    records,
    helices,
    strands,
    assemblies: usableAssemblies(
      assemblies.map((a) => ({ id: a.id, details: a.details, parts: a.parts.map(({ by, chains, moves }) => ({ by, chains, moves })) })),
      brokenAssemblies,
      warnings,
    ),
    warnings,
    references: pdbReferences(journalLines, relatedLines),
  });

  const sequences: ChainSequence[] = [];
  const chainNames = [...sequenceNames.keys(), ...[...missing.keys()].filter((c) => !sequenceNames.has(c))];
  for (const c of chainNames) {
    const listed: MissingResidue[] = (missing.get(c) ?? [])
      .filter((m) => m.model === null || m.model === use)
      .map(({ name, number, insertion }) => ({ name, number, insertion, sequenceIndex: null }));
    sequences.push(matchSequence(model, c, sequenceNames.get(c) ?? [], listed));
  }
  attachSequences(model, sequences);
  const unmatched = sequences.filter((s) => !s.matched && s.names.length && model.chains.some((c) => c.id === s.chainId)).map((s) => s.chainId);
  if (unmatched.length)
    warnings.push(`The residues of chain ${shorten(unmatched)} do not line up with the sequence in the file, so residues without coordinates may not all be listed.`);
  return model;
}

function pdbFold(chain: string, first: string, firstInsertion: string, last: string, lastInsertion: string, helixClass: number | null): FoldRecord | null {
  const [a, b] = [toInteger(first), toInteger(last)];
  return a === null || b === null ? null : { by: 'author', chain, first: a, firstInsertion, last: b, lastInsertion, helixClass };
}

/**
 * Gives the residues of a PDB chain their place in its sequence. A PDB file never states it. Two ways,
 * each accepted only when every single name agrees:
 * 1. The residues with coordinates and those listed as missing (REMARK 465), in the order of their
 *    numbers, spell the sequence.
 * 2. Nothing is listed as missing, and the residue numbers count along the sequence from exactly one
 *    possible starting point. What the numbers skip is then missing.
 */
function matchSequence(model: StructureModel, chainId: string, names: string[], listed: MissingResidue[]): ChainSequence {
  const out: ChainSequence = { chainId, labelId: chainId, names, missing: listed, matched: false };
  const chain = model.chains.find((c) => c.id === chainId);
  const seen = chain ? model.residues.slice(chain.residueStart, chain.residueEnd) : [];
  if (!names.length) return out;
  const all = [
    ...seen.map((r) => ({ name: r.name, number: r.number, insertion: r.insertion, item: r as { sequenceIndex: number | null } })),
    ...listed.map((m) => ({ name: m.name, number: m.number ?? 0, insertion: m.insertion, item: m as { sequenceIndex: number | null } })),
  ].sort((a, b) => compareNumbers(a.number, a.insertion, b.number, b.insertion));
  if (all.length === names.length && all.every((r, i) => r.name === names[i])) {
    all.forEach((r, i) => (r.item.sequenceIndex = i + 1));
    out.missing = [...listed].sort((a, b) => (a.sequenceIndex ?? 0) - (b.sequenceIndex ?? 0));
    out.matched = true;
    return out;
  }
  if (listed.length || !seen.length || seen.some((r) => r.insertion)) return out;
  const [low, high] = [all[0].number, all[all.length - 1].number];
  let start: number | null = null;
  for (let s = 0; s + high - low < names.length; s++) {
    if (!all.every((r) => names[s + r.number - low] === r.name)) continue;
    if (start !== null) return out;
    start = s;
  }
  if (start === null) return out;
  const have = new Set<number>();
  for (const r of seen) {
    r.sequenceIndex = start + r.number - low + 1;
    have.add(r.sequenceIndex);
  }
  names.forEach((name, i) => {
    if (!have.has(i + 1)) out.missing.push({ name, number: i - (start as number) + low, insertion: '', sequenceIndex: i + 1 });
  });
  out.matched = true;
  return out;
}
