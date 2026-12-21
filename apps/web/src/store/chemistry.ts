/**
 * Chemical structures: read a SMILES string or a MOL / SDF file with RDKit and keep a 2-D
 * drawing of it (atoms, bonds, wedges, rings) plus standard identifiers. The figure draws the
 * stored drawing itself (stat-core `buildMoleculePanelScene`), so exports and the command-line
 * tools never need RDKit.
 *
 * Everything here runs locally; nothing is looked up online.
 */
import type { MainModule, Mol } from '@rdkit/rdkit';
import {
  moleculeFormula,
  type MoleculeAtom,
  type MoleculeBond,
  type MoleculePanelContent,
  type MoleculeStructure,
} from '@sigcurve/stat-core';

/** MOL, SDF and SMILES files. */
export function isStructureFileName(name: string): boolean {
  return /\.(mol|sdf|sd|mdl|smi|smiles)$/i.test(name);
}

/** Largest structure drawn (atoms, hydrogens drawn as atoms included). */
export const MAX_STRUCTURE_ATOMS = 500;

export interface ReadStructureResult {
  content: MoleculePanelContent;
  /** A name found with the input (after the SMILES, or a MOL file's title line). */
  suggestedName?: string;
  warnings: string[];
}

/** SMILES or MOL? A MOL file has several lines and an "M  END" (or a V2000 / V3000 counts line). */
export function detectStructureFormat(text: string): 'smiles' | 'molfile' {
  const t = text.replace(/\r\n?/g, '\n');
  if (/^M {2}END\s*$/m.test(t) || /V[23]000/.test(t)) return 'molfile';
  return 'smiles';
}

function firstSdfRecord(text: string): { record: string; more: number } {
  const parts = text.replace(/\r\n?/g, '\n').split(/^\$\$\$\$\s*$/m);
  const records = parts.filter((p) => /M {2}END/.test(p));
  return { record: (records[0] ?? parts[0]).replace(/^\n/, ''), more: Math.max(0, records.length - 1) };
}

interface ParsedMolBlock {
  atoms: Array<{ el: string; x: number; y: number }>;
  bonds: MoleculeBond[];
}

/** Coordinates and bonds from a V2000 MOL block (as RDKit writes it). */
export function parseMolBlockV2000(block: string): ParsedMolBlock {
  const lines = block.replace(/\r\n?/g, '\n').split('\n');
  const counts = lines[3] ?? '';
  if (!/V2000/.test(counts)) throw new Error('Expected a V2000 MOL block.');
  const nAtoms = parseInt(counts.slice(0, 3), 10);
  const nBonds = parseInt(counts.slice(3, 6), 10);
  if (!Number.isFinite(nAtoms) || !Number.isFinite(nBonds)) throw new Error('The MOL block has no atom and bond counts.');
  const atoms: ParsedMolBlock['atoms'] = [];
  for (let i = 0; i < nAtoms; i++) {
    const l = lines[4 + i] ?? '';
    const sym = l.slice(31, 34).trim();
    atoms.push({
      el: /^(R#?|R\d*|A|Q|\*|L)$/.test(sym) || sym === '' ? '*' : sym === 'D' || sym === 'T' ? 'H' : sym,
      x: parseFloat(l.slice(0, 10)),
      // MOL y points up; the figure's points down.
      y: -parseFloat(l.slice(10, 20)),
    });
  }
  const bonds: MoleculeBond[] = [];
  for (let i = 0; i < nBonds; i++) {
    const l = lines[4 + nAtoms + i] ?? '';
    const a = parseInt(l.slice(0, 3), 10) - 1;
    const b = parseInt(l.slice(3, 6), 10) - 1;
    const type = parseInt(l.slice(6, 9), 10);
    const stereo = parseInt(l.slice(9, 12), 10) || 0;
    if (!(a >= 0 && b >= 0 && a < nAtoms && b < nAtoms)) continue;
    const order: 1 | 2 | 3 = type === 2 ? 2 : type === 3 ? 3 : 1;
    const bond: MoleculeBond = { a, b, order };
    if (order === 1 && stereo === 1) bond.stereo = 'wedge';
    else if (order === 1 && stereo === 6) bond.stereo = 'hash';
    else if (order === 1 && stereo === 4) bond.stereo = 'wavy';
    bonds.push(bond);
  }
  return { atoms, bonds };
}

/** Scale so the typical bond is one unit long, centred on the origin. */
function normaliseCoordinates(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeAtom[] {
  const lens = bonds
    .map((b) => Math.hypot(atoms[b.a].x - atoms[b.b].x, atoms[b.a].y - atoms[b.b].y))
    .filter((l) => l > 1e-6)
    .sort((p, q) => p - q);
  const median = lens.length ? lens[Math.floor(lens.length / 2)] : 1;
  let cx = 0;
  let cy = 0;
  for (const a of atoms) {
    cx += a.x;
    cy += a.y;
  }
  cx /= atoms.length || 1;
  cy /= atoms.length || 1;
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  return atoms.map((a) => ({ ...a, x: r((a.x - cx) / median), y: r((a.y - cy) / median) }));
}

/**
 * Separate parts (a salt's ions, a mixture) side by side in a row, left to right as they were,
 * with a clear gap: layout tools often put them almost touching.
 */
export function arrangeFragments(atoms: MoleculeAtom[], bonds: MoleculeBond[]): MoleculeAtom[] {
  const parent = atoms.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const b of bonds) parent[find(b.a)] = find(b.b);
  const groups = new Map<number, number[]>();
  atoms.forEach((_, i) => {
    const r = find(i);
    groups.set(r, [...(groups.get(r) ?? []), i]);
  });
  if (groups.size < 2) return atoms;
  // Written atoms take about half a bond length either side.
  const reach = (a: MoleculeAtom) => (a.el === 'C' && !a.charge && !a.isotope ? 0.1 : 0.45 + 0.25 * (a.h ? 1 : 0) + (a.charge ? 0.2 : 0));
  const parts = [...groups.values()].map((idx) => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    let cx = 0;
    for (const i of idx) {
      const a = atoms[i];
      x0 = Math.min(x0, a.x - reach(a));
      x1 = Math.max(x1, a.x + reach(a));
      y0 = Math.min(y0, a.y);
      y1 = Math.max(y1, a.y);
      cx += a.x;
    }
    return { idx, x0, x1, cy: (y0 + y1) / 2, cx: cx / idx.length };
  });
  parts.sort((p, q) => p.cx - q.cx);
  const out = atoms.map((a) => ({ ...a }));
  let x = 0;
  for (const p of parts) {
    const dx = x - p.x0;
    for (const i of p.idx) {
      out[i].x = atoms[i].x + dx;
      out[i].y = atoms[i].y - p.cy;
    }
    x += p.x1 - p.x0 + 0.9;
  }
  return out;
}

/**
 * How untidy a 2-D layout is: bonds that cross (10 each) and atoms not bonded to each other
 * that sit closer than half a bond (5 each).
 */
export function layoutClashScore(m: ParsedMolBlock): number {
  const { atoms, bonds } = m;
  const lens = bonds.map((b) => Math.hypot(atoms[b.a].x - atoms[b.b].x, atoms[b.a].y - atoms[b.b].y)).sort((p, q) => p - q);
  const L = lens.length ? lens[Math.floor(lens.length / 2)] || 1 : 1;
  let score = 0;
  const cross = (p: number, q: number, r: number, t: number) => {
    const A = atoms[p];
    const B = atoms[q];
    const C = atoms[r];
    const D = atoms[t];
    const d = (B.x - A.x) * (D.y - C.y) - (B.y - A.y) * (D.x - C.x);
    if (Math.abs(d) < 1e-12) return false;
    const u = ((C.x - A.x) * (D.y - C.y) - (C.y - A.y) * (D.x - C.x)) / d;
    const v = ((C.x - A.x) * (B.y - A.y) - (C.y - A.y) * (B.x - A.x)) / d;
    return u > 0.02 && u < 0.98 && v > 0.02 && v < 0.98;
  };
  for (let i = 0; i < bonds.length; i++) {
    for (let j = i + 1; j < bonds.length; j++) {
      const p = bonds[i];
      const q = bonds[j];
      if (p.a === q.a || p.a === q.b || p.b === q.a || p.b === q.b) continue;
      if (cross(p.a, p.b, q.a, q.b)) score += 10;
    }
  }
  const bonded = new Set(bonds.map((b) => `${Math.min(b.a, b.b)}-${Math.max(b.a, b.b)}`));
  for (let i = 0; i < atoms.length; i++) {
    for (let j = i + 1; j < atoms.length; j++) {
      if (bonded.has(`${i}-${j}`)) continue;
      if (Math.hypot(atoms[i].x - atoms[j].x, atoms[i].y - atoms[j].y) < 0.5 * L) score += 5;
    }
  }
  return score;
}

interface RdkitJsonAtom {
  z?: number;
  impHs?: number;
  chg?: number;
  nRad?: number;
  isotope?: number;
}

function withMol<T>(rdkit: MainModule, input: string, details: object, use: (mol: Mol) => T): T | null {
  let mol: Mol | null = null;
  try {
    mol = rdkit.get_mol(input, JSON.stringify(details));
  } catch {
    mol = null;
  }
  if (!mol) return null;
  try {
    if (!mol.is_valid()) return null;
    return use(mol);
  } finally {
    mol.delete();
  }
}

/**
 * Read a structure. Throws with a message for the user when RDKit cannot read it.
 * SMILES get fresh 2-D coordinates (CoordGen); a MOL file keeps the coordinates it was drawn with.
 */
export function readStructure(rdkit: MainModule, text: string, options: { fileName?: string } = {}): ReadStructureResult {
  const warnings: string[] = [];
  const raw = text.trim();
  if (!raw) throw new Error('Type a SMILES string or open a MOL file.');
  const format = detectStructureFormat(raw);
  let input = raw;
  let suggestedName: string | undefined;
  let molText = raw;
  if (format === 'smiles') {
    // A SMILES line may carry a name after it ("CCO ethanol").
    const m = raw.split('\n')[0].trim().match(/^(\S+)(?:\s+(.+))?$/);
    molText = m?.[1] ?? raw;
    input = molText;
    suggestedName = m?.[2]?.trim() || undefined;
    if (raw.split('\n').filter((l) => l.trim()).length > 1) warnings.push('Only the first line was read.');
  } else {
    const { record, more } = firstSdfRecord(raw);
    molText = record;
    input = record;
    if (more > 0) warnings.push(`The file holds ${more + 1} structures; the first was read.`);
    const title = record.split('\n')[0]?.trim();
    if (title && !/^(RDKit|ChemDraw|Mrv|Marvin|-?OEChem|CDK|Ketcher|ACD|ISIS|JME|Open Babel)/i.test(title)) suggestedName = title;
  }

  const read = withMol(rdkit, molText, format === 'molfile' ? { removeHs: false } : {}, (mol) => {
    const keepDrawing = format === 'molfile' && mol.has_coords() === 2;
    let block = '';
    if (keepDrawing) {
      block = mol.get_molblock(JSON.stringify({ useMolBlockWedging: true }));
    } else {
      if (format === 'molfile' && mol.has_coords() === 3) warnings.push('3-D coordinates: laid out flat again.');
      // Both of RDKit's layouts; the one with fewer crossings and clashes wins (CoordGen on a tie).
      let best = Infinity;
      for (const coordgen of [true, false]) {
        mol.set_new_coords(coordgen);
        mol.normalize_depiction(1);
        mol.straighten_depiction(false);
        const candidate = mol.get_molblock();
        let score = Infinity;
        try {
          score = layoutClashScore(parseMolBlockV2000(candidate));
        } catch {
          /* too large for V2000: keep the first */
        }
        if (score < best || !block) {
          best = score;
          block = candidate;
        }
      }
    }
    const json = JSON.parse(mol.get_json()) as {
      defaults?: { atom?: RdkitJsonAtom };
      molecules?: Array<{ atoms?: RdkitJsonAtom[]; extensions?: Array<{ atomRings?: number[][] }> }>;
    };
    let smiles = '';
    let inchi = '';
    let inchiKey = '';
    try {
      smiles = mol.get_smiles();
    } catch {
      /* keep going */
    }
    try {
      inchi = mol.get_inchi();
      inchiKey = inchi ? rdkit.get_inchikey_for_inchi(inchi) : '';
    } catch {
      /* not every structure has an InChI */
    }
    let desc: { amw?: number; exactmw?: number } = {};
    try {
      desc = JSON.parse(mol.get_descriptors()) as typeof desc;
    } catch {
      /* keep going */
    }
    return { block, json, smiles, inchi, inchiKey, desc };
  });
  if (!read) {
    const shown = molText.length > 40 ? `${molText.slice(0, 40)}…` : molText;
    throw new Error(
      format === 'smiles' ? `RDKit could not read "${shown}" as SMILES.` : 'RDKit could not read this MOL file.',
    );
  }

  if (/V3000/.test(read.block.split('\n')[3] ?? '')) throw new Error('This structure is too large to draw.');
  const parsed = parseMolBlockV2000(read.block);
  if (parsed.atoms.length === 0) throw new Error('The structure has no atoms.');
  if (parsed.atoms.length > MAX_STRUCTURE_ATOMS)
    throw new Error(`This structure has ${parsed.atoms.length} atoms; structure panels draw up to ${MAX_STRUCTURE_ATOMS}.`);
  const def = read.json.defaults?.atom ?? {};
  const jAtoms = read.json.molecules?.[0]?.atoms ?? [];
  const atoms: MoleculeAtom[] = parsed.atoms.map((a, i) => {
    const j = { ...def, ...(jAtoms[i] ?? {}) };
    const atom: MoleculeAtom = { el: a.el, x: a.x, y: a.y };
    if (j.impHs) atom.h = j.impHs;
    if (j.chg) atom.charge = j.chg;
    if (j.isotope) atom.isotope = j.isotope;
    if (j.nRad) atom.radicals = j.nRad;
    return atom;
  });
  const rings = read.json.molecules?.[0]?.extensions?.find((e) => Array.isArray(e.atomRings))?.atomRings;
  const structure: MoleculeStructure = {
    atoms: arrangeFragments(normaliseCoordinates(atoms, parsed.bonds), parsed.bonds),
    bonds: parsed.bonds,
    ...(rings?.length ? { rings } : {}),
  };
  const round = (v: number | undefined, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : undefined);
  const content: MoleculePanelContent = {
    kind: 'molecule',
    input,
    format,
    ...(options.fileName ? { fileName: options.fileName } : {}),
    structure,
    identifiers: {
      ...(read.smiles ? { smiles: read.smiles } : {}),
      ...(read.inchi ? { inchi: read.inchi } : {}),
      ...(read.inchiKey ? { inchiKey: read.inchiKey } : {}),
      formula: moleculeFormula(structure),
      ...(round(read.desc.amw, 3) !== undefined ? { molecularWeight: round(read.desc.amw, 3) } : {}),
      ...(round(read.desc.exactmw, 4) !== undefined ? { exactMass: round(read.desc.exactmw, 4) } : {}),
    },
    toolkit: `RDKit ${rdkit.version()}`,
  };
  return { content, suggestedName, warnings };
}

/** Read again (new input), keeping how the panel shows it. */
export function rereadStructure(
  rdkit: MainModule,
  previous: MoleculePanelContent,
  text: string,
  options: { fileName?: string } = {},
): ReadStructureResult {
  const r = readStructure(rdkit, text, options);
  const { caption, captionBold, carbonLabels, atomColors } = previous;
  const sameInput = r.content.input === previous.input;
  return {
    ...r,
    content: {
      ...r.content,
      ...(caption !== undefined ? { caption } : {}),
      ...(captionBold !== undefined ? { captionBold } : {}),
      ...(carbonLabels !== undefined ? { carbonLabels } : {}),
      ...(atomColors !== undefined ? { atomColors } : {}),
      // A new structure starts upright; the same one keeps its turn.
      ...(sameInput && previous.rotateDeg !== undefined ? { rotateDeg: previous.rotateDeg } : {}),
      ...(sameInput && previous.flipped !== undefined ? { flipped: previous.flipped } : {}),
      ...(!sameInput || !options.fileName ? (previous.fileName && sameInput ? { fileName: previous.fileName } : {}) : {}),
    },
  };
}
