/**
 * The paper, the entry's DOI and the EMDB map a structure file names for itself, read from the file and kept in
 * a molecule's source record. Every name, journal and number here is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addIllustration,
  addMolecule,
  authorName,
  citationAuthors,
  citationText,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  describePart,
  illustrationCredit,
  parseWorkspace,
  readMoleculeFile,
  readStructure,
  structureEntryDoi,
} from '../src/index.js';
import { cifText, pdbText, smallScene } from './support/made-up-structures.js';

/** One `JRNL` line of a PDB file, in its columns. */
const jrnl = (key: string, text: string, continued = ''): string => `${'JRNL'.padEnd(12)}${key.padEnd(4)}${continued.padStart(2)} ${text}`.padEnd(80);
/** The `REF` line: journal in columns 20 to 47, then volume, first page and year. */
const ref = (journal: string, volume: string, page: string, year: string): string => jrnl('REF', `${journal.padEnd(28)}  V.${volume.padStart(4)} ${page.padStart(5)} ${year}`);
const header = (id: string): string => `${'HEADER    MADE-UP PROTEIN'.padEnd(50)}01-JAN-20   ${id}`.padEnd(80);

const PAPER = [
  jrnl('AUTH', "A.B.SMITH,C.VAN DER BERG,D.E.O'NEIL,F.MCARTHUR,G.H.LI,"),
  jrnl('AUTH', 'J.-P.DUPONT,K.JONES', '2'),
  jrnl('TITL', 'A MADE-UP STRUCTURE OF THE XYZ1.2 CHANNEL AT 3.0 ANGSTROM'),
  jrnl('TITL', 'RESOLUTION', '2'),
  ref('PROC.MADE.UP SCI.USA', '12', '1234', '2020'),
  jrnl('REFN', '                ISSN 0000-0000'),
  jrnl('PMID', '12345678'),
  jrnl('DOI', '10.1234/MADEUP.2020.001'),
];
const MAP = 'REMARK 900 RELATED ID: EMD-1234   RELATED DB: EMDB'.padEnd(80);
const ATOMS = pdbText(smallScene());
const pdb = (...lines: string[]): string => [...lines, ATOMS].join('\n');

const CIF_PAPER = [
  'loop_',
  '_citation.id',
  '_citation.title',
  '_citation.journal_abbrev',
  '_citation.journal_volume',
  '_citation.page_first',
  '_citation.page_last',
  '_citation.year',
  '_citation.pdbx_database_id_PubMed',
  '_citation.pdbx_database_id_DOI',
  "1 'An earlier made-up paper' 'Other J.' 3 1 ? 2001 ? ?",
  "primary 'A made-up structure of the Xyz1.2 channel' 'Made Up J.' 12 100 110 2020 12345678 10.1234/MadeUp.2020.001",
  '#',
  'loop_',
  '_citation_author.citation_id',
  '_citation_author.name',
  '_citation_author.ordinal',
  "1 'Other, Z.' 1",
  "primary 'Smith, A.B.' 2",
  "primary 'van der Berg, C.' 3",
  'primary "O\'Neil, D.E." 4',
  '#',
  'loop_',
  '_database_2.database_id',
  '_database_2.database_code',
  '_database_2.pdbx_DOI',
  'PDB 9XYZ 10.2210/pdb9xyz/pdb',
  'EMDB EMD-1234 ?',
  '#',
];
const cif = (lines: string[]): string => cifText(smallScene()).replace('data_MADE\n#\n', `data_MADE\n#\n${lines.join('\n')}\n`);

describe('what a structure file says about where it was published', () => {
  it('reads the paper of a PDB file from its JRNL lines, in ordinary case', () => {
    const { references } = readStructure(pdb(header('9XYZ'), ...PAPER, MAP));
    expect(references).toEqual({
      citation: {
        authors: ['Smith AB', 'Van Der Berg C', "O'Neil DE", 'McArthur F', 'Li GH', 'Dupont J-P', 'Jones K'],
        title: 'A MADE-UP STRUCTURE OF THE XYZ1.2 CHANNEL AT 3.0 ANGSTROM RESOLUTION',
        journal: 'Proc.Made.Up Sci.USA',
        volume: '12',
        firstPage: '1234',
        year: 2020,
        pubmedId: '12345678',
        doi: '10.1234/madeup.2020.001',
      },
      emdbId: 'EMD-1234',
    });
  });

  it('reads the primary paper, the entry DOI and the map of an mmCIF file', () => {
    const { references } = readStructure(cif(CIF_PAPER));
    expect(references).toEqual({
      citation: {
        authors: ['Smith AB', 'van der Berg C', "O'Neil DE"],
        title: 'A made-up structure of the Xyz1.2 channel',
        journal: 'Made Up J.',
        volume: '12',
        firstPage: '100',
        lastPage: '110',
        year: 2020,
        pubmedId: '12345678',
        doi: '10.1234/madeup.2020.001',
      },
      entryDoi: '10.2210/pdb9xyz/pdb',
      emdbId: 'EMD-1234',
    });
  });

  it('says nothing for a file that names no paper', () => {
    expect(readStructure(ATOMS).references).toBeUndefined();
    expect(readStructure(cifText(smallScene())).references).toBeUndefined();
    expect(readStructure(pdb(header('9XYZ'))).references).toBeUndefined();
  });

  it('keeps the authors of a paper that is not out yet, without a journal', () => {
    const { references } = readStructure(pdb(header('9XYZ'), jrnl('AUTH', 'A.B.SMITH,K.JONES'), jrnl('REF', 'TO BE PUBLISHED')));
    expect(references).toEqual({ citation: { authors: ['Smith AB', 'Jones K'] } });
    expect(citationText(references!.citation!)).toBe('Smith AB, Jones K. To be published');
  });

  it('writes names the same way from both kinds of file', () => {
    expect(authorName('A.B.SMITH')).toBe('Smith AB');
    expect(authorName('Smith, A.B.')).toBe('Smith AB');
    expect(authorName('MADE-UP STRUCTURE GROUP')).toBe('Made-Up Structure Group');
    expect(authorName('Made-up Structure Group')).toBe('Made-up Structure Group');
  });

  it('puts a paper into one line', () => {
    const paper = readStructure(pdb(header('9XYZ'), ...PAPER)).references!.citation!;
    expect(citationText(paper)).toBe("Smith AB, Van Der Berg C, O'Neil DE, et al. Proc.Made.Up Sci.USA 12, 1234 (2020). doi:10.1234/madeup.2020.001. PMID 12345678");
    expect(citationAuthors(paper)).toBe('Smith et al.');
    expect(citationText(readStructure(cif(CIF_PAPER)).references!.citation!)).toBe("Smith AB, van der Berg C, O'Neil DE. Made Up J. 12, 100–110 (2020). doi:10.1234/madeup.2020.001. PMID 12345678");
    expect(citationAuthors({ authors: ['Smith AB', 'Jones K'] })).toBe('Smith and Jones');
  });
});

describe("a molecule's source record", () => {
  const project = (text: string, name: string) => {
    const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 80 });
    layout.panels = [{ id: 'mol', plotId: '', xMm: 10, yMm: 10, widthMm: 60, heightMm: 60, content: { kind: 'illustration', illustrationId: 'ill' } }];
    const empty = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 50 });
    const file = readMoleculeFile({ name, text });
    const { workspace } = addMolecule(empty, 'ill', file, defaultMoleculeParams(file, { widthMm: 30 }));
    return workspace;
  };

  it('holds the ID, the paper, the entry DOI and the map, and gives them in plain lines', () => {
    const ws = project(pdb(header('9XYZ'), ...PAPER, MAP), 'made-up.pdb');
    const part = ws.illustrations![0].parts[0];
    expect(part.source).toMatchObject({ entryId: '9XYZ', emdbId: 'EMD-1234', citation: { journal: 'Proc.Made.Up Sci.USA', year: 2020, doi: '10.1234/madeup.2020.001' } });
    const origin = describePart(ws, part);
    expect(origin).toMatchObject({
      entryId: '9XYZ',
      reference: "Smith AB, Van Der Berg C, O'Neil DE, et al. Proc.Made.Up Sci.USA 12, 1234 (2020). doi:10.1234/madeup.2020.001. PMID 12345678",
      // a PDB file does not give the entry's DOI: it has the form every entry with an ID of four characters has
      entryDoi: '10.2210/pdb9xyz/pdb',
      emdbId: 'EMD-1234',
      credit: 'Drawn from PDB ID 9XYZ (Smith et al., 2020; chains A and B)',
    });
    expect(illustrationCredit([origin])).toBe('Drawn from PDB ID 9XYZ (Smith et al., 2020; chains A and B).');
  });

  it('is saved and read back with the paper in it', () => {
    const ws = project(cif(CIF_PAPER), 'made-up.cif');
    const back = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(back.illustrations![0].parts[0].source).toEqual(ws.illustrations![0].parts[0].source);
    expect(back.illustrations![0].parts[0].source.citation?.authors).toEqual(['Smith AB', 'van der Berg C', "O'Neil DE"]);
    expect(back.illustrations![0].parts[0].source.entryDoi).toBe('10.2210/pdb9xyz/pdb');
  });

  it('claims no paper and no DOI for a file without them', () => {
    const ws = project(ATOMS, 'made-up.pdb');
    expect(describePart(ws, ws.illustrations![0].parts[0])).toMatchObject({ reference: '', entryDoi: '', emdbId: '', credit: 'Drawn from structure file made-up.pdb (chains A and B)' });
    expect(structureEntryDoi({ entryId: 'AF-MADEUP-F1' })).toBe('');
    expect(structureEntryDoi({ entryId: 'pdb_00009xyz' })).toBe('');
  });
});
