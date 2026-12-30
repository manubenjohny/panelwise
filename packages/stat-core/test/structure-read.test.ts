/** Reading PDB and mmCIF text into the structure model. All files here are made up. */
import { describe, expect, it } from 'vitest';
import { atomPosition, buildAssembly, chainResidues, heteroResidues, readMmcif, readPdb, readStructure, residueLabel, StructureReadError, structureFormat, type StructureModel } from '../src/structure/index.js';
import { barrel, cifText, complex, helixBundle, hairpin, idealHelix, pdbAtomLine, pdbText, type MadeFile } from './support/made-up-structures.js';

/**
 * The same small structure by hand in both formats. Chain AB: MET 9 and LYS 12 have no coordinates, SER 10A
 * has two places (0.35 and 0.65), MSE 13 is a HETATM inside the sequence. Chain B: two nucleotides. Then a
 * ligand, a zinc ion, a water, and a second model.
 */
const PDB = `HEADER    MADE UP MOLECULE                        01-JAN-00   XMPL
TITLE     A MADE-UP CHANNEL WITH A 5'-END AND A TITLE THAT GOES ON
TITLE    2 OVER TWO LINES
REMARK 350 BIOMOLECULE: 1
REMARK 350 AUTHOR DETERMINED BIOLOGICAL UNIT: DIMERIC
REMARK 350 APPLY THE FOLLOWING TO CHAINS: AB,
REMARK 350                    AND CHAINS: B
REMARK 350   BIOMT1   1  1.000000  0.000000  0.000000        0.00000
REMARK 350   BIOMT2   1  0.000000  1.000000  0.000000        0.00000
REMARK 350   BIOMT3   1  0.000000  0.000000  1.000000        0.00000
REMARK 350   BIOMT1   2 -1.000000  0.000000  0.000000        5.00000
REMARK 350   BIOMT2   2  0.000000 -1.000000  0.000000        0.00000
REMARK 350   BIOMT3   2  0.000000  0.000000  1.000000        0.00000
REMARK 465   M RES C SSSEQI
REMARK 465     MET AB    9
REMARK 465     LYS AB   12
SEQRES   1AB    6  MET ALA SER GLY LYS MSE
SEQRES   1 B    2   DA  DT
HELIX    1   1 ALAAB   10  SERAB   10A 1                                   2
SHEET    1   S 1 GLYAB  11  MSEAB  13  0
MODEL        1
ATOM      1  N   ALAAB  10      11.000   0.000  -1.200  1.00 10.00           N
ATOM      2  CA  ALAAB  10      11.450   0.500   0.000  1.00 11.00           C
ATOM      3  C   ALAAB  10      12.900   0.300   0.250  1.00 12.00           C
ATOM      4  O   ALAAB  10      13.400   0.900   1.200  1.00 13.00           O
ATOM      5  H   ALAAB  10      10.100   0.100  -1.500  1.00 10.00           H
ATOM      6  N  ASERAB  10A     13.600  -0.500  -0.500  0.35 20.00           N
ATOM      7  CA ASERAB  10A     15.000  -0.800  -0.200  0.35 20.00           C
ATOM      8  N  BSERAB  10A     13.700  -0.400  -0.400  0.65 21.00           N
ATOM      9  CA BSERAB  10A     15.100  -0.700  -0.100  0.65 21.00           C
ATOM     10  C   SERAB  10A     15.900   0.400   0.300  1.00 22.00           C
ATOM     11  N   GLYAB  11      17.100   0.100   0.800  1.00 30.00           N
ATOM     12  CA  GLYAB  11      18.100   1.100   1.200  1.00 31.00           C
HETATM   13  N   MSEAB  13      22.100   2.100   3.800  1.00 40.00           N
HETATM   14  CA  MSEAB  13      23.100   3.100   4.200  1.00 41.00           C
HETATM   15 SE   MSEAB  13      24.100   5.100   4.900  1.00 42.00          SE
TER      16      MSEAB  13
ATOM     17  P    DA B  -1       1.000   2.000   3.000  1.00 50.00           P
ATOM     18  C1'  DA B  -1       3.000   4.000   5.000  1.00 51.00           C
ATOM     19  O3'  DA B  -1       4.000   4.500   5.000  1.00 51.00           O
ATOM     20  C1'  DT B   1       7.000   8.000   9.000  1.00 52.00           C
ATOM     21  P    DT B   1       6.000   7.000   8.000  1.00 52.00           P
TER      22       DT B   1
HETATM   23  C1' XYZAB 201      -5.000   0.000   0.000  1.00 60.00           C
HETATM   24  O2  XYZAB 201      -6.000   0.000   0.000  1.00 60.00           O
HETATM   25 ZN    ZNAB 202      -8.000   1.000   0.000  1.00 61.00          ZN
HETATM   26  O   HOHAB 301      30.000   1.000   0.000  1.00 62.00           O
ENDMDL
MODEL        2
ATOM      1  N   ALAAB  10      11.000   0.000  98.800  1.00 10.00           N
ATOM      2  CA  ALAAB  10      11.450   0.500 100.000  1.00 11.00           C
ENDMDL
MASTER        0    0    0    0    0    0    0    6   26    0    0    0
END
`;

const CIF = `# a comment before the first block
data_XMPL
#
_entry.id   XMPL   # a comment after a value
_struct.entry_id   XMPL
_struct.title
;A MADE-UP CHANNEL WITH A 5'-END AND A TITLE THAT GOES ON
OVER TWO LINES
;
_struct.pdbx_descriptor "a value with 'single' quotes and 5'-end"
_struct.details
;loop_
_atom_site.id is only text here, and so is data_FAKE
 ; a semicolon that is not the first character does not end it
;
_struct.unknown ?
loop_
_entity.id
_entity.type
_entity.pdbx_description
1 polymer     'it's a peptide'
2 polymer     "made-up ""DNA"
3 non-polymer .
4 non-polymer 'ZINC ION'
5 water       water
LOOP_
_entity_poly_seq.entity_id
_entity_poly_seq.num
_entity_poly_seq.mon_id
1 1 MET 1 2 ALA 1 3 SER 1 3 CYS
1 4 GLY 1 5 LYS 1 6 MSE
2 1 DA 2 2 DT
loop_
_struct_asym.id
_struct_asym.entity_id
A 1
B 2
C 3
D 4
E 5
loop_
_pdbx_poly_seq_scheme.asym_id
_pdbx_poly_seq_scheme.seq_id
_pdbx_poly_seq_scheme.pdb_seq_num
_pdbx_poly_seq_scheme.pdb_strand_id
_pdbx_poly_seq_scheme.pdb_ins_code
A 1 9 AB .
A 2 10 AB .
A 3 10 AB A
A 4 11 AB .
A 5 12 AB .
A 6 13 AB .
_struct_conf.conf_type_id            HELX_P
_struct_conf.id                      H1
_struct_conf.beg_label_asym_id       A
_struct_conf.beg_auth_seq_id         10
_struct_conf.pdbx_beg_PDB_ins_code   ?
_struct_conf.end_label_asym_id       A
_struct_conf.end_auth_seq_id         10
_struct_conf.pdbx_end_PDB_ins_code   A
_struct_conf.pdbx_PDB_helix_class    1
_struct_sheet_range.sheet_id         S
_struct_sheet_range.id               1
_struct_sheet_range.beg_auth_asym_id AB
_struct_sheet_range.beg_auth_seq_id  11
_struct_sheet_range.end_auth_asym_id AB
_struct_sheet_range.end_auth_seq_id  13
_pdbx_struct_assembly.id 1
_pdbx_struct_assembly.details dimeric
_pdbx_struct_assembly_gen.assembly_id 1
_pdbx_struct_assembly_gen.oper_expression 1,2
_pdbx_struct_assembly_gen.asym_id_list A,B,C,D,E
loop_
_pdbx_struct_oper_list.id
_pdbx_struct_oper_list.matrix[1][1]
_pdbx_struct_oper_list.matrix[1][2]
_pdbx_struct_oper_list.matrix[1][3]
_pdbx_struct_oper_list.vector[1]
_pdbx_struct_oper_list.matrix[2][1]
_pdbx_struct_oper_list.matrix[2][2]
_pdbx_struct_oper_list.matrix[2][3]
_pdbx_struct_oper_list.vector[2]
_pdbx_struct_oper_list.matrix[3][1]
_pdbx_struct_oper_list.matrix[3][2]
_pdbx_struct_oper_list.matrix[3][3]
_pdbx_struct_oper_list.vector[3]
1  1.0 0.0 0.0 0.0 0.0  1.0 0.0 0.0 0.0 0.0 1.0 0.0
2 -1.0 0.0 0.0 5.0 0.0 -1.0 0.0 0.0 0.0 0.0 1.0 0.0
loop_
_atom_site.group_PDB
_atom_site.id
_atom_site.type_symbol
_atom_site.label_atom_id
_atom_site.label_alt_id
_atom_site.label_comp_id
_atom_site.label_asym_id
_atom_site.label_entity_id
_atom_site.label_seq_id
_atom_site.pdbx_PDB_ins_code
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.occupancy
_atom_site.B_iso_or_equiv
_atom_site.auth_seq_id
_atom_site.auth_asym_id
_atom_site.pdbx_PDB_model_num
ATOM 1 N N . ALA A 1 2 ? 11.000 0.000 -1.200 1.00 10.00 10 AB 1
ATOM 2 C CA . ALA A 1 2 ? 11.450 0.500 0.000 1.00 11.00 10 AB 1
ATOM 3 C C . ALA A 1 2 ? 12.900 0.300 0.250 1.00 12.00 10 AB 1
ATOM 4 O O . ALA A 1 2 ? 13.400 0.900 1.200 1.00 13.00 10 AB 1
ATOM 5 H H . ALA A 1 2 ? 10.100 0.100 -1.500 1.00 10.00 10 AB 1
ATOM 6 N N A SER A 1 3 A 13.600 -0.500 -0.500 0.35 20.00 10 AB 1
ATOM 7 C CA A SER A 1 3 A 15.000 -0.800 -0.200 0.35 20.00 10 AB 1
ATOM 8 N N B SER A 1 3 A 13.700 -0.400 -0.400 0.65 21.00 10 AB 1
ATOM 9 C CA B SER A 1 3 A 15.100 -0.700 -0.100 0.65 21.00 10 AB 1
ATOM 10 C C . SER A 1 3 A 15.900 0.400 0.300 1.00 22.00 10 AB 1
ATOM 11 N N . GLY A 1 4 ? 17.100 0.100 0.800 1.00 30.00 11 AB 1
ATOM 12 C CA . GLY A 1 4 ? 18.100 1.100 1.200 1.00 31.00 11 AB 1
HETATM 13 N N . MSE A 1 6 ? 22.100 2.100 3.800 1.00 40.00 13 AB 1
HETATM 14 C CA . MSE A 1 6 ? 23.100 3.100 4.200 1.00 41.00 13 AB 1
HETATM 15 SE SE . MSE A 1 6 ? 24.100 5.100 4.900 1.00 42.00 13 AB 1
ATOM 17 P P . DA B 2 1 ? 1.000 2.000 3.000 1.00 50.00 -1 B 1
ATOM 18 C "C1'" . DA B 2 1 ? 3.000 4.000 5.000 1.00 51.00 -1 B 1
ATOM 19 O "O3'" . DA B 2 1 ? 4.000 4.500 5.000 1.00 51.00 -1 B 1
ATOM 20 C C1' . DT B 2 2 ? 7.000 8.000 9.000 1.00 52.00 1 B 1
ATOM 21 P P . DT B 2 2 ? 6.000 7.000 8.000 1.00 52.00 1 B 1
HETATM 23 C 'C1'' . XYZ C 3 . ? -5.000 0.000 0.000 1.00 60.00 201 AB 1
HETATM 24 O O2 . XYZ C 3 . ? -6.000 0.000 0.000 1.00 60.00 201 AB 1
HETATM 25 ZN ZN . ZN D 4 . ? -8.000 1.000 0.000 1.00 61.00 202 AB 1
HETATM 26 O O . HOH E 5 . ? 30.000 1.000 0.000 1.00 62.00 301 AB 1
ATOM 1 N N . ALA A 1 2 ? 11.000 0.000 98.800 1.00 10.00 10 AB 2
ATOM 2 C CA . ALA A 1 2 ? 11.450 0.500 100.000 1.00 11.00 10 AB 2
#
data_OTHER
_entry.id OTHER
`;

/** All but what the two formats cannot share: the format itself, the label chain names, and how chains of an assembly are named. */
const shared = (m: StructureModel): unknown => ({
  ...m,
  format: '',
  residues: m.residues.map((r) => ({ ...r, labelId: '' })),
  chains: m.chains.map((c) => ({ ...c, labelId: '' })),
  sequences: m.sequences.map((s) => ({ ...s, labelId: '' })),
  assemblies: m.assemblies.map((a) => ({ ...a, parts: a.parts.map((p) => p.moves) })),
});

describe.each([['PDB', PDB], ['mmCIF', CIF]])('a small file by hand, %s', (format, text) => {
  const m = readStructure(text);

  it('reads chains, numbers and insertion codes', () => {
    expect(m.format).toBe(format.toLowerCase());
    expect([m.entryId, m.title]).toEqual(['XMPL', "A MADE-UP CHANNEL WITH A 5'-END AND A TITLE THAT GOES ON OVER TWO LINES"]);
    expect(m.chains.map((c) => [c.id, c.kind])).toEqual([['AB', 'protein'], ['B', 'nucleic']]);
    expect(m.chains.map((c) => chainResidues(m, c).map(residueLabel))).toEqual([
      ['ALA 10 in chain AB', 'SER 10A in chain AB', 'GLY 11 in chain AB', 'MSE 13 in chain AB'],
      ['DA -1 in chain B', 'DT 1 in chain B'],
    ]);
    expect(m.residues.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(m.warnings).toEqual([]);
  });

  it('keeps the place with the higher occupancy as a whole', () => {
    const ser = m.residues[1];
    expect(m.atoms.name.slice(ser.atomStart, ser.atomEnd)).toEqual(['N', 'CA', 'C']);
    expect(atomPosition(m, ser.ca)).toEqual([15.1, -0.7, -0.1]);
    expect(m.atoms.occupancy[ser.ca]).toBeCloseTo(0.65, 6);
  });

  it('keeps the HETATM residue in its chain and the nucleotides without a Cα', () => {
    expect(m.residues[3]).toMatchObject({ name: 'MSE', kind: 'protein', chain: 0, sequenceIndex: 6 });
    expect(m.atoms.element[m.residues[3].atomEnd - 1]).toBe('SE');
    expect(m.residues.slice(4, 6).map((r) => [r.kind, r.ca, m.atoms.name[r.anchor]])).toEqual([['nucleic', -1, "C1'"], ['nucleic', -1, "C1'"]]);
  });

  it('keeps ligands and ions apart, drops water and hydrogens, and counts them', () => {
    expect(heteroResidues(m).map((r) => [r.name, r.kind, r.chain, r.chainId, r.number])).toEqual([['XYZ', 'ligand', -1, 'AB', 201], ['ZN', 'ion', -1, 'AB', 202]]);
    expect(m.counts).toEqual({ atomRecords: 24, waterAtoms: 1, hydrogens: 1, alternateAtoms: 2, repeatedAtoms: 0, withoutCa: 0 });
    expect(m.atoms.bFactor[m.residues[0].ca]).toBe(11);
  });

  it('knows the sequence and what of it has no coordinates', () => {
    const s = m.sequences[m.chains[0].sequence];
    expect(s.names).toEqual(['MET', 'ALA', 'SER', 'GLY', 'LYS', 'MSE']);
    expect(s.missing).toEqual([
      { name: 'MET', number: 9, insertion: '', sequenceIndex: 1 },
      { name: 'LYS', number: 12, insertion: '', sequenceIndex: 5 },
    ]);
    expect(m.sequences.map((q) => q.matched)).toEqual([true, true]);
    expect(m.residues.map((r) => r.sequenceIndex)).toEqual([2, 3, 4, 6, 1, 2, null, null]);
  });

  it('reads helices and strands', () => {
    expect(m.residues.map((r) => r.fileFold).join('')).toBe('HHEELLLL');
    expect(m.helices).toEqual([{ chain: 0, first: 0, last: 1, helixClass: 1 }]);
    expect(m.strands).toEqual([{ chain: 0, first: 2, last: 3, helixClass: null }]);
  });

  it('reads another model when asked', () => {
    expect(m.modelNumbers).toEqual([1, 2]);
    const second = readStructure(text, { model: 2 });
    expect(second.modelNumber).toBe(2);
    expect(second.atoms.count).toBe(2);
    expect(atomPosition(second, 1)[2]).toBe(100);
    expect(() => readStructure(text, { model: 7 })).toThrow('Model 7 is not in this file (it has 1, 2)');
  });

  it('builds the assembly', () => {
    const a = buildAssembly(m);
    expect(a.chains.map((c) => [c.id, c.copyOf, c.copy])).toEqual([['AB', 'AB', 1], ['B', 'B', 1], ['AB-2', 'AB', 2], ['B-2', 'B', 2]]);
    expect(a.atoms.count).toBe(2 * m.atoms.count);
    const copy = a.residues[a.chains[2].residueStart + 1];
    const p = atomPosition(a, copy.ca);
    expect([p[0], p[1], p[2]].map((v) => Number(v.toFixed(9)))).toEqual([-10.1, 0.7, -0.1]);
    expect(copy).toMatchObject({ chainId: 'AB-2', chain: 2, number: 10, insertion: 'A', fileFold: 'H' });
    expect(heteroResidues(a).map((r) => r.chainId)).toEqual(['AB', 'AB', 'AB-2', 'AB-2']);
    expect(a.helices.map((h) => [h.chain, h.first, h.last])).toEqual([[0, 0, 1], [2, 6, 7]]);
    a.residues.forEach((r, i) => {
      expect(r.index).toBe(i);
      for (let k = r.atomStart; k < r.atomEnd; k++) expect(a.atoms.residue[k]).toBe(i);
    });
    expect(() => buildAssembly(a)).toThrow('already assembly 1');
    expect(() => buildAssembly(m, 4)).toThrow('Assembly 4 is not in this file');
  });

  it('reads Windows line ends and gives the same model twice', () => {
    expect(readStructure(text.replace(/\n/g, '\r\n'))).toEqual(m);
    expect(readStructure(text)).toEqual(m);
  });
});

describe('the two formats agree', () => {
  it('on the file by hand, also as an assembly', () => {
    const [p, c] = [readStructure(PDB), readStructure(CIF)];
    expect(shared(c)).toEqual(shared(p));
    expect(shared(buildAssembly(c))).toEqual(shared(buildAssembly(p)));
    expect(c.chains.map((x) => x.labelId)).toEqual(['A', 'B']);
  });

  const files: [string, MadeFile][] = [
    ['helix', { atoms: idealHelix(20), helices: [['A', 2, 19]] }],
    ['hairpin', { atoms: hairpin() }],
    ['bundle', { atoms: helixBundle() }],
    ['barrel', { atoms: barrel({ chain: 'Bq' }) }],
    ['complex', complex()],
  ];
  it.each(files)('on a %s', (_name, file) => {
    const [p, c] = [readPdb(pdbText(file)), readMmcif(cifText(file))];
    expect(p.atoms.count).toBe(file.atoms.length);
    // the PDB file has no header, so only the mmCIF file has a name and places in the sequence
    const plain = (m: StructureModel): unknown => shared({ ...m, entryId: '', residues: m.residues.map((r) => ({ ...r, sequenceIndex: null })) });
    expect(plain(c)).toEqual(plain(p));
  });
});

describe('PDB files as they come', () => {
  const ala = (number: number, extra: Partial<Parameters<typeof pdbAtomLine>[0]> = {}): string[] =>
    (['N', 'CA', 'C'] as const).map((name, k) => pdbAtomLine({ chain: 'A', number, residue: 'ALA', name, element: name[0], at: [number * 3.8 + k, k, 0], ...extra }, 1));

  it('a ligand after the end of its chain stays a ligand, although its name is in the sequence', () => {
    const text = ['SEQRES   1 A    2  ALA ALA', ...ala(1), ...ala(2), 'TER', ...ala(9, { hetero: true }), 'END'].join('\n');
    const m = readPdb(text);
    expect(m.residues.map((r) => r.kind)).toEqual(['protein', 'protein', 'ligand']);
    expect(m.sequences[0].matched).toBe(true);
  });

  it('works out what is missing from the numbers when the file lists nothing', () => {
    const m = readPdb(['SEQRES   1 A    5  GLY ALA SER ALA TRP', ...ala(12), ...ala(14), 'END'].join('\n'));
    expect(m.residues.map((r) => r.sequenceIndex)).toEqual([2, 4]);
    expect(m.sequences[0]).toMatchObject({ matched: true });
    expect(m.sequences[0].missing.map((x) => [x.name, x.number])).toEqual([['GLY', 11], ['SER', 13], ['TRP', 15]]);
  });

  it('says so when residues and sequence do not line up', () => {
    const m = readPdb(['SEQRES   1 A    3  GLY GLY GLY', ...ala(1), 'END'].join('\n'));
    expect(m.sequences[0].matched).toBe(false);
    expect(m.warnings.join()).toContain('chain A do not line up with the sequence');
  });

  it('four-letter residue names are not taken for two-letter chains', () => {
    const lines = [...ala(1), 'ATOM      9  OH2 TIP3W   1       9.000   9.000   9.000  1.00  0.00           O', 'HETATM   10  C1  POPCL   1       8.000   9.000   9.000  1.00  0.00           C'];
    const m = readPdb(lines.join('\n'));
    expect(m.counts.waterAtoms).toBe(1);
    expect(m.residues.at(-1)).toMatchObject({ name: 'POPC', chainId: 'L', kind: 'ligand' });
  });

  it('works out elements when the column is empty', () => {
    const m = readPdb([...ala(1), 'HETATM    9 CA    CA A 101       9.000   9.000   9.000  1.00  0.00', 'HETATM   10  CA  XYZ A 102       8.000   9.000   9.000'].map((l) => l.slice(0, 66)).join('\n'));
    expect(m.residues.map((r) => r.kind)).toEqual(['protein', 'ion', 'ligand']);
    expect(m.atoms.element).toEqual(['N', 'C', 'C', 'CA', 'C']);
  });

  it('keeps a predicted model’s confidence', () => {
    const m = readPdb(ala(1).map((l) => l.replace(' 20.00', ' 91.25')).join('\n'));
    expect([...m.atoms.bFactor]).toEqual([91.25, 91.25, 91.25]);
  });
});

describe('mmCIF files as they come', () => {
  const head = 'data_X\nloop_\n_atom_site.type_symbol\n_atom_site.label_atom_id\n_atom_site.label_comp_id\n_atom_site.label_asym_id\n_atom_site.label_seq_id\n_atom_site.Cartn_x\n_atom_site.Cartn_y\n_atom_site.Cartn_z\n';

  it('reads a bare table without the columns of the authors', () => {
    const m = readMmcif(`${head}N N ALA A 1 0 0 0\nC CA ALA A 1 1.5(2) 0 0\n`);
    expect(m.chains[0]).toMatchObject({ id: 'A', labelId: 'A', sequence: -1 });
    expect(m.residues[0]).toMatchObject({ number: 1, sequenceIndex: 1 });
    expect(atomPosition(m, 1)[0]).toBe(1.5);
  });

  it('takes the first block with coordinates, or the one asked for', () => {
    const text = `data_NOTES\n_a.b 1\n${head}C CA ALA A 1 1 2 3\n${head.replace('data_X', 'data_Y')}C CA GLY A 1 4 5 6\n`;
    const m = readStructure(text);
    expect([m.entryId, m.residues[0].name]).toEqual(['X', 'ALA']);
    expect(m.warnings.join()).toContain('holds 2 structures (X, Y)');
    expect(readStructure(text, { block: 'Y' }).residues[0].name).toBe('GLY');
    expect(() => readStructure(text, { block: 'Z' })).toThrow('Data block Z is not in this file (it has NOTES, X, Y)');
  });

  it('two chains that share the authors’ name stay two chains', () => {
    const m = readMmcif(`${head.replace('_atom_site.Cartn_x', '_atom_site.auth_asym_id\n_atom_site.Cartn_x')}C CA ALA A 1 K 1 2 3\nC CA ALA B 1 K 4 5 6\n`);
    expect(m.chains.map((c) => [c.id, c.labelId])).toEqual([['K', 'A'], ['K', 'B']]);
  });

  const withOperators = (expression: string): string =>
    CIF.replace('_gen.oper_expression 1,2', `_gen.oper_expression ${expression}`);
  it.each([
    ['1', 1], ['(1,2)', 2], ['(1-2)', 2], ['(1,2)(1,2)', 4], ["'(1), (2)(1-2)'", 3], ['2,(1-2)', 3],
  ])('operators %s make %i copies', (expression, copies) => {
    expect(buildAssembly(readStructure(withOperators(expression))).chains).toHaveLength(2 * copies);
  });
  it('a product applies the last operator first', () => {
    const text = CIF.replace('1  1.0 0.0 0.0 0.0', '1  1.0 0.0 0.0 7.0');
    const first = (e: string): number => atomPosition(buildAssembly(readStructure(text.replace('_gen.oper_expression 1,2', `_gen.oper_expression ${e}`))), 1)[0];
    expect(first('(1)(2)')).toBeCloseTo(-11.45 + 5 + 7, 9);
    expect(first('(2)(1)')).toBeCloseTo(-(11.45 + 7) + 5, 9);
  });
  it.each([['9'], ['1-1000000000'], ['(1-9000)(1-9000)'], ['(1']])('leaves out an assembly it cannot build: %s', (expression) => {
    const m = readStructure(withOperators(expression));
    expect(m.assemblies).toEqual([]);
    expect(m.warnings.join()).toContain('does not describe assembly 1 in full');
    expect(m.atoms.count).toBeGreaterThan(0);
    expect(() => buildAssembly(m)).toThrow('does not describe a biological assembly');
  });
});

describe('files that are not right', () => {
  it('tells the formats apart by content', () => {
    expect([structureFormat(PDB), structureFormat(CIF), structureFormat('REMARK 1 data_X\n'), structureFormat('name,value\n1,2\n')]).toEqual(['pdb', 'mmcif', 'pdb', null]);
  });

  it.each([
    ['', 'This file is empty'],
    ['  \n \n', 'This file is empty'],
    ['name,value\n1,2\n', 'neither a PDB file nor an mmCIF file'],
    ['\u001f\u008b\u0008 junk', 'unpack it first'],
    ['HEADER    NOTHING HERE\nEND\n', 'no atom coordinates'],
    ['data_X\n_a.b 1\n', 'no atom coordinates'],
    ["data_X\n_a.b 'open\n", 'mmCIF line 2: a quoted value is not closed'],
    ['data_X\n_a.b\n;never closed\n', 'never closed'],
    ['data_X\nloop_\n_a.b\n_a.c\n1 2 3\n', 'mmCIF line 6: the last row of _a has 1 of 2 values'],
    ['data_X\nloop_\n1 2\n', 'loop_ without names'],
    ['data_X\n_a.b\n', '_a.b has no value'],
    ['data_X\nloop_\n_atom_site.id\n1\n', 'no column _atom_site.cartn_x'],
  ])('refuses %j with a clear message', (text, message) => {
    expect(() => readStructure(text)).toThrow(StructureReadError);
    expect(() => readStructure(text)).toThrow(message);
  });

  it('a PDB file cut short gives what is there and says so', () => {
    const m = readStructure(PDB.slice(0, PDB.indexOf('ATOM     12') + 45));
    expect(m.residues).toHaveLength(3);
    expect(m.warnings.join(' ')).toContain('1 atom line could not be read and was skipped, the first at line 33');
    expect(m.warnings.join(' ')).toContain('may be cut short');
  });

  it('fewer atoms than the file says it has are reported', () => {
    const one = PDB.slice(0, PDB.indexOf('MODEL        2')).replace(/^ATOM     1[12].*\n/gm, '') + 'MASTER        0    0    0    0    0    0    0    6   24    0    0    0\nEND\n';
    expect(readStructure(one).warnings).toContain('The file says it has 24 atoms, but 22 atom lines were found.');
  });

  it('an mmCIF file cut inside a row is refused', () => {
    expect(() => readStructure(CIF.slice(0, CIF.indexOf('HETATM 14') + 40))).toThrow('may be cut short');
  });

  it('cut anywhere, a file is read in part or refused, but never breaks the reader', () => {
    for (const text of [PDB, CIF])
      for (let end = 0; end < text.length; end += 37) {
        try {
          expect(readStructure(text.slice(0, end)).atoms.count).toBeGreaterThan(0);
        } catch (e) {
          expect(e, `cut at ${end}`).toBeInstanceOf(StructureReadError);
        }
      }
  });

  it('wrong numbers: a PDB line is skipped, an mmCIF table is refused', () => {
    const m = readStructure(PDB.replace('  18.100   1.100', '  18.1x0   1.100').replace('  17.100', '99999999'));
    expect(m.residues.map((r) => r.name)).not.toContain('GLY');
    expect(m.warnings.join()).toContain('2 atom lines could not be read');
    expect(() => readStructure(CIF.replace('18.100 1.100', '18.1x0 1.100'))).toThrow('Atom 12 of this mmCIF file: "18.1x0" is not a coordinate (x)');
    expect(() => readStructure(CIF.replace('18.100 1.100', '1e300 1.100'))).toThrow('is not a coordinate');
    expect(() => readStructure(PDB.replace(/^(ATOM|HETATM)(.{24}).{8}/gm, '$1$2 ??? ???'))).toThrow('None of the');
  });

  it('a broken assembly is left out and the rest is read', () => {
    const m = readStructure(PDB.replace('BIOMT2   2  0.000000', 'BIOMT2   2  0.00x000'));
    expect(m.assemblies).toEqual([]);
    expect(m.warnings.join()).toContain('assembly 1 in full');
    expect(m.chains).toHaveLength(2);
  });

  it('huge declared sizes cost nothing, and too many atoms are refused', () => {
    const text = PDB.replace('SEQRES   1AB    6', 'SEQRES   1AB 9999').replace('MODEL        1', 'MODEL 999999999').replace('HEADER', 'NUMMDL    999999999\nHEADER');
    expect(readStructure(text).modelNumber).toBe(999999999);
    expect(() => readStructure(PDB, { maxAtoms: 10 })).toThrow('more than 10 atoms');
    expect(() => readStructure(CIF, { maxAtoms: 10 })).toThrow('more than 10 atoms');
    expect(readStructure(PDB, { maxAtoms: 24 }).atoms.count).toBeGreaterThan(0);
  });

  it('atoms given twice are used once, with a warning', () => {
    const line = pdbAtomLine({ chain: 'A', number: 1, residue: 'ALA', name: 'CA', element: 'C', at: [1, 2, 3] }, 1);
    const m = readStructure([line, line].join('\n'));
    expect(m.atoms.count).toBe(1);
    expect(m.warnings.join()).toContain('1 atom was given more than once');
  });

  it('only water is not a structure', () => {
    expect(() => readStructure(pdbAtomLine({ chain: 'A', number: 1, residue: 'HOH', name: 'O', element: 'O', at: [1, 2, 3], hetero: true }, 1))).toThrow('no atoms to show');
  });
});
