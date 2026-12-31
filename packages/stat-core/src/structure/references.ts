/**
 * What a structure file says about where it was published: the paper of its primary citation, the DOI of the
 * entry and the EMDB map it was built into. Everything is read from the file's own records (`JRNL` and
 * `REMARK 900` in a PDB file, `_citation`, `_citation_author` and `_database_2` in mmCIF). Nothing is looked up.
 *
 * A PDB file is written in capitals, so names and journals from one are put into ordinary case here. A paper's
 * title is kept as the file writes it: lower case would damage the names of proteins.
 */

import type { StructureCitation } from '../schema/illustration-types.js';
import { cifValue, type CifBlock } from './cif.js';
import type { StructureReferences } from './model.js';

const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
const isCapitals = (text: string): boolean => /[A-Z]/.test(text) && !/[a-z]/.test(text);

/** Words that keep their capitals in a journal's short name, and the few written in a case of their own. */
const JOURNAL_WORDS: Readonly<Record<string, string>> = {
  USA: 'USA', UK: 'UK', EMBO: 'EMBO', FEBS: 'FEBS', FASEB: 'FASEB', ACS: 'ACS', BMC: 'BMC', DNA: 'DNA', RNA: 'RNA',
  NMR: 'NMR', PNAS: 'PNAS', ELIFE: 'eLife', PLOS: 'PLoS', IUCRJ: 'IUCrJ',
};

function journalName(name: string): string {
  const text = tidy(name);
  if (!isCapitals(text)) return text;
  return text.replace(/[A-Z]+/g, (word) => JOURNAL_WORDS[word] ?? word[0] + word.slice(1).toLowerCase());
}

function surname(name: string): string {
  const text = tidy(name);
  if (!isCapitals(text)) return text;
  return text
    .toLowerCase()
    .replace(/(^|[\s\-'(])([a-z])/g, (_all, before: string, letter: string) => before + letter.toUpperCase())
    .replace(/\bMc([a-z])/g, (_all, letter: string) => `Mc${letter.toUpperCase()}`);
}

const initials = (text: string): string => text.replace(/[.\s]/g, '').toUpperCase();

/** `A.B.SMITH` (PDB) and `Smith, A.B.` (mmCIF) both become `Smith AB`. A name of another form is kept as it is. */
export function authorName(name: string): string {
  const text = tidy(name);
  const comma = text.indexOf(',');
  if (comma > 0) return tidy(`${surname(text.slice(0, comma))} ${initials(text.slice(comma + 1))}`);
  const m = /^((?:-?[A-Za-z]{1,3}\.\s?)+)(\S.*)$/.exec(text);
  return m ? `${surname(m[2])} ${initials(m[1])}` : surname(text);
}

const doiOf = (text: string | null | undefined): string | undefined => {
  const doi = tidy(text ?? '').replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i, '').toLowerCase();
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? doi : undefined;
};
const yearOf = (text: string | null | undefined): number | undefined => {
  const year = Number(tidy(text ?? ''));
  return Number.isInteger(year) && year > 1900 && year < 2200 ? year : undefined;
};
const emdbOf = (text: string | null | undefined): string | undefined => {
  const m = /^EMD-?(\d{3,6})$/i.exec(tidy(text ?? ''));
  return m ? `EMD-${m[1]}` : undefined;
};

type CitationText = 'title' | 'journal' | 'volume' | 'firstPage' | 'lastPage' | 'pubmedId';
type CitationAsRead = { authors: string[]; year: number | undefined; doi: string | undefined } & Partial<Record<CitationText, string | undefined>>;

function citationOf(c: CitationAsRead): StructureCitation | undefined {
  const text = (key: CitationText | 'doi'): string => tidy(c[key] ?? '');
  const journal = /^to be published$/i.test(text('journal')) ? '' : text('journal');
  const out: StructureCitation = {
    authors: c.authors,
    ...(text('title') ? { title: text('title') } : {}),
    ...(journal ? { journal } : {}),
    ...(journal && text('volume') ? { volume: text('volume') } : {}),
    ...(journal && text('firstPage') ? { firstPage: text('firstPage') } : {}),
    ...(journal && text('lastPage') ? { lastPage: text('lastPage') } : {}),
    ...(typeof c.year === 'number' ? { year: c.year } : {}),
    ...(/^\d+$/.test(text('pubmedId')) ? { pubmedId: text('pubmedId') } : {}),
    ...(text('doi') ? { doi: text('doi') } : {}),
  };
  // nothing worth keeping: not one author, no journal and no identifier
  return out.authors.length || out.journal || out.doi || out.pubmedId ? out : undefined;
}

/** From the `JRNL` lines and the text of the `REMARK 900` lines of a PDB file. */
export function pdbReferences(journalLines: readonly string[], relatedLines: readonly string[]): StructureReferences | undefined {
  const joined = new Map<string, string>();
  let ref: { journal: string; volume: string; page: string; year: string } | null = null;
  for (const line of journalLines) {
    const key = line.slice(12, 16).trim();
    const continued = line.slice(16, 18).trim() !== '';
    if (key === 'REF') {
      if (!continued || !ref) ref = { journal: line.slice(19, 47), volume: line.slice(51, 55), page: line.slice(56, 61), year: line.slice(62, 66) };
      else ref.journal += ` ${line.slice(19, 47)}`;
      continue;
    }
    const piece = line.slice(19, 79).trim();
    if (!key || !piece) continue;
    const before = joined.get(key);
    // a list of authors is cut after a comma, a title between two words
    joined.set(key, before === undefined ? piece : before.endsWith(',') || before.endsWith('-') ? before + piece : `${before} ${piece}`);
  }
  const authors = (joined.get('AUTH') ?? '').split(',').map(authorName).filter(Boolean);
  const citation = citationOf({
    authors,
    title: joined.get('TITL'),
    journal: ref ? journalName(ref.journal) : undefined,
    volume: ref?.volume,
    firstPage: ref?.page,
    year: yearOf(ref?.year),
    pubmedId: joined.get('PMID'),
    doi: doiOf(joined.get('DOI')),
  });
  let emdbId: string | undefined;
  for (const line of relatedLines) {
    const m = /RELATED ID:\s*(\S+)\s+RELATED DB:\s*EMDB\b/i.exec(line);
    if (m && (emdbId = emdbOf(m[1]))) break;
  }
  return citation || emdbId ? { ...(citation ? { citation } : {}), ...(emdbId ? { emdbId } : {}) } : undefined;
}

/** From the `_citation`, `_citation_author` and `_database_2` tables of an mmCIF block. */
export function cifReferences(block: CifBlock): StructureReferences | undefined {
  let citation: StructureCitation | undefined;
  const papers = block.categories.get('_citation');
  if (papers && papers.rows > 0) {
    let row = 0;
    for (let r = 0; r < papers.rows; r++) if ((cifValue(papers, r, 'id') ?? '').toLowerCase() === 'primary') row = r;
    const get = (...fields: string[]): string | undefined => cifValue(papers, row, ...fields) ?? undefined;
    const id = get('id');
    const authors: string[] = [];
    const names = block.categories.get('_citation_author');
    if (names) for (let r = 0; r < names.rows; r++) if (cifValue(names, r, 'citation_id') === (id ?? null)) authors.push(authorName(cifValue(names, r, 'name') ?? ''));
    citation = citationOf({
      authors: authors.filter(Boolean),
      title: get('title'),
      journal: journalName(get('journal_abbrev') ?? ''),
      volume: get('journal_volume'),
      firstPage: get('page_first'),
      lastPage: get('page_last'),
      year: yearOf(get('year')),
      pubmedId: get('pdbx_database_id_pubmed'),
      doi: doiOf(get('pdbx_database_id_doi')),
    });
  }
  let entryDoi: string | undefined;
  let emdbId: string | undefined;
  const databases = block.categories.get('_database_2');
  if (databases)
    for (let r = 0; r < databases.rows; r++) {
      const name = (cifValue(databases, r, 'database_id') ?? '').toUpperCase();
      if (name === 'PDB') entryDoi ??= doiOf(cifValue(databases, r, 'pdbx_doi'));
      else if (name === 'EMDB') emdbId ??= emdbOf(cifValue(databases, r, 'database_code'));
    }
  return citation || entryDoi || emdbId ? { ...(citation ? { citation } : {}), ...(entryDoi ? { entryDoi } : {}), ...(emdbId ? { emdbId } : {}) } : undefined;
}

/** The authors of a paper in a few words: `Smith`, `Smith and Jones`, `Smith et al.`. '' when the file names none. */
export function citationAuthors(citation: Pick<StructureCitation, 'authors'>): string {
  const last = citation.authors.map((a) => a.replace(/\s+[A-Z-]+$/, ''));
  return last.length > 2 ? `${last[0]} et al.` : last.join(' and ');
}

/**
 * One line for a paper: `Smith AB, Jones C, Li DE, et al. J.Made.Up 12, 100–110 (2020). doi:10.1234/madeup.1.
 * PMID 12345678`. More than six authors are cut to the first three. A paper that is not out yet is said to be so.
 */
export function citationText(citation: StructureCitation): string {
  const names = citation.authors.length > 6 ? [...citation.authors.slice(0, 3), 'et al.'] : citation.authors;
  const pages = citation.firstPage ? `${citation.firstPage}${citation.lastPage && citation.lastPage !== citation.firstPage ? `–${citation.lastPage}` : ''}` : '';
  const where = citation.journal
    ? `${[citation.journal, citation.volume].filter(Boolean).join(' ')}${pages ? `, ${pages}` : ''}${citation.year ? ` (${citation.year})` : ''}`
    : `To be published${citation.year ? ` (${citation.year})` : ''}`;
  const end = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`);
  return [names.length ? end(names.join(', ')) : '', end(where), citation.doi ? `doi:${citation.doi}.` : '', citation.pubmedId ? `PMID ${citation.pubmedId}` : '']
    .filter(Boolean)
    .join(' ')
    .replace(/\.$/, '');
}
