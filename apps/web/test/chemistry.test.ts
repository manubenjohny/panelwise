import { beforeAll, describe, expect, it } from 'vitest';
import init, { type MainModule } from '@rdkit/rdkit';
import { buildMoleculePanelScene, moleculeNaturalSizeMm } from '@sigcurve/stat-core';
import {
  arrangeFragments,
  detectStructureFormat,
  isStructureFileName,
  layoutClashScore,
  parseMolBlockV2000,
  readStructure,
  rereadStructure,
} from '../src/store/chemistry';

let rdkit: MainModule;
beforeAll(async () => {
  rdkit = await init();
  rdkit.prefer_coordgen(true);
}, 60_000);

/** Ethanol drawn by hand: O on the right, and its title line as the name. */
const ETHANOL_MOL = [
  'ethanol',
  '  hand-drawn',
  '',
  '  3  2  0  0  0  0  0  0  0  0999 V2000',
  '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '    0.8250    0.4763    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
  '    1.6500    0.0000    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0',
  '  1  2  1  0',
  '  2  3  1  0',
  'M  END',
].join('\n');

const bondLength = (s: { atoms: Array<{ x: number; y: number }> }, a: number, b: number) =>
  Math.hypot(s.atoms[a].x - s.atoms[b].x, s.atoms[a].y - s.atoms[b].y);

describe('reading chemical structures with RDKit', () => {
  it('reads aspirin from SMILES with its identifiers, a name after the SMILES, and one-unit bonds', () => {
    const r = readStructure(rdkit, 'CC(=O)Oc1ccccc1C(=O)O aspirin');
    expect(r.suggestedName).toBe('aspirin');
    const c = r.content;
    expect(c.format).toBe('smiles');
    expect(c.input).toBe('CC(=O)Oc1ccccc1C(=O)O');
    expect(c.identifiers?.formula).toBe('C9H8O4');
    expect(c.identifiers?.molecularWeight).toBeCloseTo(180.159, 2);
    expect(c.identifiers?.exactMass).toBeCloseTo(180.0423, 3);
    expect(c.identifiers?.inchiKey).toBe('BSYNRYMUTXBXSQ-UHFFFAOYSA-N');
    expect(c.toolkit).toMatch(/^RDKit 20\d\d\.\d\d/);
    expect(c.structure.atoms).toHaveLength(13);
    // Kekulé ring: three double bonds in the ring plus two C=O.
    expect(c.structure.bonds.filter((b) => b.order === 2)).toHaveLength(5);
    expect(c.structure.rings?.some((ring) => ring.length === 6)).toBe(true);
    for (const b of c.structure.bonds) expect(bondLength(c.structure, b.a, b.b)).toBeCloseTo(1, 1);
    const acidO = c.structure.atoms.filter((a) => a.el === 'O' && a.h === 1);
    expect(acidO).toHaveLength(1);
    // It draws.
    const size = moleculeNaturalSizeMm(c);
    const doc = buildMoleculePanelScene('p', c, size.widthMm, size.heightMm);
    expect(doc.layers.flatMap((l) => l.nodes).filter((n) => n.kind === 'line').length).toBeGreaterThan(12);
  });

  it('keeps stereochemistry as wedges and hashes, and charges', () => {
    const c = readStructure(rdkit, 'C[C@@H](C(=O)[O-])[NH3+]').content;
    expect(c.structure.bonds.filter((b) => b.stereo === 'wedge' || b.stereo === 'hash')).toHaveLength(1);
    const n = c.structure.atoms.find((a) => a.el === 'N')!;
    expect(n.charge).toBe(1);
    expect(n.h).toBe(3);
    expect(c.structure.atoms.find((a) => a.el === 'O' && a.charge === -1)).toBeTruthy();
    expect(c.identifiers?.formula).toBe('C3H7NO2');
    expect(c.identifiers?.inchiKey).toBe('QNAYBMKLOCPYGJ-REOHCLBHSA-N'); // L-alanine
  });

  it('keeps a MOL file’s own drawing and takes its title as the name', () => {
    expect(detectStructureFormat(ETHANOL_MOL)).toBe('molfile');
    const r = readStructure(rdkit, ETHANOL_MOL, { fileName: 'ethanol.mol' });
    expect(r.suggestedName).toBe('ethanol');
    const c = r.content;
    expect(c.format).toBe('molfile');
    expect(c.fileName).toBe('ethanol.mol');
    // Same zig-zag as drawn (scaled to one-unit bonds; y now points down).
    const [a, b, o] = c.structure.atoms;
    expect(o.el).toBe('O');
    expect(o.x).toBeGreaterThan(b.x);
    expect(b.y).toBeLessThan(a.y);
    expect(bondLength(c.structure, 0, 1)).toBeCloseTo(1, 3); // stored to 4 decimals
    expect(c.identifiers?.formula).toBe('C2H6O');
  });

  it('reads the first structure of an SDF and says how many there were', () => {
    const sdf = `${ETHANOL_MOL}\n$$$$\n${ETHANOL_MOL.replace('ethanol', 'second')}\n$$$$\n`;
    const r = readStructure(rdkit, sdf);
    expect(r.suggestedName).toBe('ethanol');
    expect(r.warnings.join(' ')).toMatch(/2 structures; the first was read/);
  });

  it('says plainly when it cannot read the input', () => {
    expect(() => readStructure(rdkit, 'C1CC(')).toThrow(/could not read "C1CC\(" as SMILES/);
    expect(() => readStructure(rdkit, '   ')).toThrow(/Type a SMILES/);
  });

  it('puts the parts of a salt side by side with a gap', () => {
    const c = readStructure(rdkit, 'CC(=O)[O-].[Na+]').content;
    const na = c.structure.atoms.findIndex((a) => a.el === 'Na');
    const others = c.structure.atoms.filter((_, i) => i !== na);
    const maxX = Math.max(...others.map((a) => a.x));
    expect(c.structure.atoms[na].x - maxX).toBeGreaterThan(1.2);
    expect(c.identifiers?.formula).toBe('C2H3NaO2');
  });

  it('keeps the name and display settings when the structure is changed', () => {
    const first = { ...readStructure(rdkit, 'NCCc1ccc(O)c(O)c1').content, caption: 'dopamine', atomColors: true, rotateDeg: 30, bondLengthMm: 5 };
    const same = rereadStructure(rdkit, first, 'NCCc1ccc(O)c(O)c1').content;
    expect(same.caption).toBe('dopamine');
    expect(same.atomColors).toBe(true);
    expect(same.rotateDeg).toBe(30);
    const other = rereadStructure(rdkit, first, 'NCCc1ccc(O)cc1').content;
    expect(other.caption).toBe('dopamine');
    expect(other.rotateDeg).toBeUndefined(); // a different structure starts upright
  });

  it('recognises structure files', () => {
    expect(isStructureFileName('caffeine.MOL')).toBe(true);
    expect(isStructureFileName('library.sdf')).toBe(true);
    expect(isStructureFileName('blot.tif')).toBe(false);
  });
});

describe('layout helpers', () => {
  it('scores crossing bonds and clashing atoms', () => {
    const square = parseMolBlockV2000(
      [
        '',
        '',
        '',
        '  4  2  0  0  0  0  0  0  0  0999 V2000',
        '    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
        '    1.0000    1.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
        '    0.0000    1.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
        '    1.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0',
        '  1  2  1  0',
        '  3  4  1  0',
        'M  END',
      ].join('\n'),
    );
    expect(layoutClashScore(square)).toBe(10);
  });

  it('leaves a single connected structure where it is', () => {
    const atoms = [
      { el: 'C', x: 0, y: 0 },
      { el: 'O', x: 1, y: 0 },
    ];
    expect(arrangeFragments(atoms, [{ a: 0, b: 1, order: 1 }])).toBe(atoms);
  });
});
