/**
 * A public file from the internet, fetched only when the user asks for it: what may be asked for, and how to
 * read what comes back. Nothing in this file goes online. The screen does, through one gate, and internet
 * access is off until the user turns it on.
 *
 * Five sites, one kind of thing from each: an entry from UniProt by its accession, a structure from the
 * Protein Data Bank by its ID, a piece of art from NIH BioArt Source by its entry, an icon from Bioicons by
 * its name (found in the site's own list of icons), a drawing from SciDraw by its address. A request holds
 * nothing but that accession, ID, entry number, icon or drawing: no name of the project, no data.
 */

export type OnlineSource = 'uniprot' | 'pdb' | 'bioart' | 'bioicons' | 'scidraw';

export const ONLINE_HOSTS: Readonly<Record<OnlineSource, string>> = {
  uniprot: 'rest.uniprot.org',
  pdb: 'files.rcsb.org',
  bioart: 'bioart.niaid.nih.gov',
  bioicons: 'bioicons.com',
  scidraw: 'scidraw.io',
};
/** The sites by the names a reader knows them by. */
export const ONLINE_SITES: Readonly<Record<OnlineSource, string>> = {
  uniprot: 'UniProt',
  pdb: 'the Protein Data Bank (RCSB)',
  bioart: 'NIH BioArt Source',
  bioicons: 'Bioicons',
  scidraw: 'SciDraw',
};

export interface OnlineRequest {
  source: OnlineSource;
  url: string;
  /** The name the fetched file goes by in the project. */
  fileName: string;
}

const PATHS: Readonly<Record<OnlineSource, RegExp>> = {
  uniprot: /^\/uniprotkb\/[A-Z][A-Z0-9]{5,9}\.txt$/,
  pdb: /^\/download\/[0-9][A-Z0-9]{3}\.cif$/,
  bioart: /^\/(?:bioart\/[0-9]{1,7}|api\/bioarts\/[0-9]{1,7}\/files\/[0-9]{1,12})$/,
  // the list of icons, or one icon: /icons/<license>/<category>/<maker>/<name>.svg
  bioicons: /^\/icons\/(?:icons\.json|(?:bsd|cc-0|cc-by-3\.0|cc-by-4\.0|cc-by-sa-3\.0|cc-by-sa-4\.0|mit)\/[^/\\]{1,200}\/[^/\\]{1,200}\/[^/\\]{1,200}\.svg)$/,
  // the description of one drawing, or its SVG file
  scidraw: /^\/(?:api\/v1\/drawings\/[a-z0-9]+(?:-[a-z0-9]+){0,40}\/|files\/[A-Za-z0-9._-]{1,200}\.svg)$/,
};

/** The site a URL belongs to when it is one of the few that may be fetched; null for every other URL. */
export function allowedOnlineUrl(url: string): OnlineSource | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || u.search || u.hash) return null;
  for (const source of ['uniprot', 'pdb', 'bioart', 'bioicons', 'scidraw'] as const) {
    if (u.hostname === ONLINE_HOSTS[source]) return PATHS[source].test(u.pathname) ? source : null;
  }
  return null;
}

/** An accession as typed, or the address of its page at UniProt. */
export function uniProtRequest(typed: string): OnlineRequest {
  const words = typed.trim();
  const fromAddress = words.match(/uniprot\.org\/uniprot(?:kb)?\/([A-Za-z0-9]+)/);
  const accession = (fromAddress ? fromAddress[1]! : words.replace(/-\d+$/, '')).toUpperCase();
  if (!/^[A-Z][A-Z0-9]{5,9}$/.test(accession)) throw new Error('Type a UniProt accession: a letter followed by five to nine letters or digits, such as the one on the entry page');
  return { source: 'uniprot', url: `https://${ONLINE_HOSTS.uniprot}/uniprotkb/${accession}.txt`, fileName: `${accession}.txt` };
}

/** A PDB ID as typed (four characters, or the long form that ends in them), or the address of its page. */
export function pdbRequest(typed: string): OnlineRequest {
  const words = typed.trim();
  const fromAddress = words.match(/rcsb\.org\/structure\/([A-Za-z0-9_]+)/);
  const raw = (fromAddress ? fromAddress[1]! : words).toUpperCase().replace(/^PDB_0000/, '');
  if (!/^[0-9][A-Z0-9]{3}$/.test(raw)) throw new Error('Type a PDB ID: a digit followed by three letters or digits');
  return { source: 'pdb', url: `https://${ONLINE_HOSTS.pdb}/download/${raw}.cif`, fileName: `${raw}.cif` };
}

/** The page of an entry of NIH BioArt Source, from its number, its code (BIOART-000123) or its address. */
export function bioArtEntryRequest(typed: string): OnlineRequest & { entry: number } {
  const words = typed.trim();
  const found = words.match(/bioart\.niaid\.nih\.gov\/bioart\/(\d{1,7})(?:[/?#]|$)/) ?? words.match(/^(?:BIOART-)?0*(\d{1,7})$/i);
  const entry = found ? Number(found[1]) : NaN;
  if (!Number.isInteger(entry) || entry < 1) throw new Error('Paste the address of the entry at NIH BioArt Source, or type its number');
  return { source: 'bioart', entry, url: `https://${ONLINE_HOSTS.bioart}/bioart/${entry}`, fileName: `BIOART-${String(entry).padStart(6, '0')}.html` };
}

export interface BioArtFile {
  /** The SVG file of the entry. */
  request: OnlineRequest;
  title: string;
  /** The collection or maker the entry names. */
  author: string;
  license: string;
  /** The line the site asks to be cited, where the page gives one. */
  credit: string;
}

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#x27;': "'", '&#39;': "'" };
const plainText = (html: string): string =>
  html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
    // in one pass: a written-out "&amp;lt;" is the text "&lt;", not "<"
    .replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (m) => ENTITIES[m]!)
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Reads the page of a BioArt entry for where its SVG file is, and for what the page says of its name, its
 * maker and its license. The site documents no interface for this, so the page may change: when the SVG file
 * is not named, this says so and the user downloads the file from the site by hand.
 */
export function bioArtFileRequest(entryHtml: string, entry: number): BioArtFile {
  const page = entryHtml.replace(/\\"/g, '"');
  // the list of files of this entry only: one group of files for each drawing of the entry
  const mapping = page.match(/"filemapping":(\{(?:[^{}]|\{[^{}]*\})*\})/)?.[1] ?? '';
  const files = mapping.match(/"SVG":(\d{1,12})/);
  if (!files) throw new Error('The page of this entry does not say where its SVG file is. Download the SVG from the site, then use Art from an SVG file');
  const cite = plainText(page.match(/Cite This Entry<\/h6><h6[^>]*>([^]*?)<\/h6>/)?.[1] ?? '');
  const parts = cite.match(/^(.*?)\. \(([^)]*)\)\. (.*?)\. NIAID NIH BIOART Source/);
  const stated = plainText(page.match(/usage-restrictions-bioart"[^>]*>([^<]*)<\/a>/)?.[1] ?? '');
  const code = `BIOART-${String(entry).padStart(6, '0')}`;
  return {
    request: { source: 'bioart', url: `https://${ONLINE_HOSTS.bioart}/api/bioarts/${entry}/files/${files[1]}`, fileName: `${code}.svg` },
    title: parts?.[3] || code,
    author: parts?.[1] ?? '',
    license: /^public domain$/i.test(stated) ? 'Public domain' : stated,
    credit: cite,
  };
}

// ---------------------------------------------------------------------------------------------------
// Bioicons (bioicons.com): open icons, each under its own license
// ---------------------------------------------------------------------------------------------------

/** The licenses Bioicons files its icons under, as the site spells them, with the name each goes by. */
export const BIOICONS_LICENSES = {
  'cc-0': { name: 'CC0', address: 'https://creativecommons.org/publicdomain/zero/1.0/' },
  'cc-by-3.0': { name: 'CC BY 3.0', address: 'https://creativecommons.org/licenses/by/3.0/' },
  'cc-by-4.0': { name: 'CC BY 4.0', address: 'https://creativecommons.org/licenses/by/4.0/' },
  'cc-by-sa-3.0': { name: 'CC BY-SA 3.0', address: 'https://creativecommons.org/licenses/by-sa/3.0/' },
  'cc-by-sa-4.0': { name: 'CC BY-SA 4.0', address: 'https://creativecommons.org/licenses/by-sa/4.0/' },
  mit: { name: 'MIT', address: 'https://opensource.org/license/mit' },
  bsd: { name: 'BSD', address: 'https://opensource.org/license/bsd-3-clause' },
} as const;
export type BioiconsLicense = keyof typeof BIOICONS_LICENSES;

/** One icon as the site's list names it. */
export interface BioiconsEntry {
  name: string;
  category: string;
  author: string;
  license: BioiconsLicense;
}

/** The site's list of all its icons: one file, the same for everyone. */
export function bioiconsCatalogRequest(): OnlineRequest {
  return { source: 'bioicons', url: `https://${ONLINE_HOSTS.bioicons}/icons/icons.json`, fileName: 'bioicons-icons.json' };
}

const BIOICONS_MOST = 50000;
const pathPart = (text: unknown): text is string => typeof text === 'string' && text.length > 0 && text.length <= 120 && !/[\/\\\u0000-\u001f]/.test(text) && text !== '.' && text !== '..';

/** Reads the list of icons. Entries that are not in the shape the site uses are left out. */
export function readBioiconsCatalog(text: string): BioiconsEntry[] {
  let listed: unknown;
  try {
    listed = JSON.parse(text);
  } catch {
    listed = null;
  }
  if (!Array.isArray(listed)) throw new Error('Bioicons did not answer with its list of icons. Download the icon from the site, then use Art from an SVG file');
  const out: BioiconsEntry[] = [];
  for (const e of listed.slice(0, BIOICONS_MOST) as Array<Record<string, unknown> | null>) {
    if (!e || !pathPart(e.name) || !pathPart(e.category) || !pathPart(e.author)) continue;
    if (typeof e.license !== 'string' || !Object.hasOwn(BIOICONS_LICENSES, e.license)) continue;
    out.push({ name: e.name, category: e.category, author: e.author, license: e.license as BioiconsLicense });
  }
  if (!out.length) throw new Error('The list of icons from Bioicons holds nothing Panelwise can read. Download the icon from the site, then use Art from an SVG file');
  return out;
}

/** A name of the list as it reads: its underscores and hyphens are spaces. */
export const bioiconsWords = (text: string): string => text.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The icons whose name, category or maker holds every word typed, the ones whose name begins with what was
 * typed first. `more`: how many others matched and are not given.
 */
export function findBioicons(catalog: readonly BioiconsEntry[], typed: string, most = 40): { found: BioiconsEntry[]; more: number } {
  const wanted = bioiconsWords(typed).toLowerCase();
  const words = wanted.split(' ').filter(Boolean);
  if (!words.length) return { found: [], more: 0 };
  const scored: Array<{ e: BioiconsEntry; rank: number; i: number }> = [];
  catalog.forEach((e, i) => {
    const name = bioiconsWords(e.name).toLowerCase();
    const all = `${name} ${bioiconsWords(e.category).toLowerCase()} ${bioiconsWords(e.author).toLowerCase()}`;
    if (!words.every((w) => all.includes(w))) return;
    const rank = name === wanted ? 0 : name.startsWith(wanted) ? 1 : words.every((w) => name.includes(w)) ? 2 : 3;
    scored.push({ e, rank, i });
  });
  scored.sort((a, b) => a.rank - b.rank || a.i - b.i);
  return { found: scored.slice(0, most).map((s) => s.e), more: Math.max(0, scored.length - most) };
}

/** Art from one of the sites, ready to be asked for: its file, and the terms that come with it. */
export type OnlineArtFile = BioArtFile;

/** The SVG file of an icon, with its maker, its license and a line to credit it with. */
export function bioiconsFileRequest(entry: BioiconsEntry): OnlineArtFile {
  const license = BIOICONS_LICENSES[entry.license];
  if (!license || !pathPart(entry.name) || !pathPart(entry.category) || !pathPart(entry.author)) throw new Error('This is not an icon of the list of Bioicons');
  const path = [entry.license, entry.category, entry.author, `${entry.name}.svg`].map(encodeURIComponent).join('/');
  const title = bioiconsWords(entry.name);
  const author = bioiconsWords(entry.author);
  const credit =
    entry.license === 'mit' || entry.license === 'bsd'
      ? `${title} icon, copyright ${author}, from Bioicons (bioicons.com), under the ${license.name} license (${license.address}): its copyright notice and the license text go with it`
      : entry.license === 'cc-0'
        ? `${title} icon by ${author}, from Bioicons (bioicons.com), CC0 (${license.address})`
        : `${title} icon by ${author}, from Bioicons (bioicons.com), is licensed under ${license.name} (${license.address})`;
  const url = `https://${ONLINE_HOSTS.bioicons}/icons/${path}`;
  if (allowedOnlineUrl(url) !== 'bioicons') throw new Error('The name of this icon is longer than Panelwise fetches. Download the icon from the site, then use Art from an SVG file');
  return {
    request: { source: 'bioicons', url, fileName: `${entry.name.replace(/[^A-Za-z0-9._ ()-]+/g, '_')}.svg` },
    title,
    author,
    license: license.name,
    credit,
  };
}

// ---------------------------------------------------------------------------------------------------
// SciDraw (scidraw.io): drawings by scientists, CC BY 4.0 or CC0, each with a DOI
// ---------------------------------------------------------------------------------------------------

/** The description of a drawing at SciDraw, from the address of its page or the last part of it. */
export function sciDrawEntryRequest(typed: string): OnlineRequest & { slug: string } {
  const words = typed.trim();
  const fromAddress = words.match(/scidraw\.io\/drawing\/([A-Za-z0-9-]+)\/?(?:[?#]|$)/);
  const slug = (fromAddress ? fromAddress[1]! : words).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+){0,40}$/.test(slug) || slug.length > 160) throw new Error('Paste the address of the drawing at SciDraw (scidraw.io/drawing/…)');
  return { source: 'scidraw', slug, url: `https://${ONLINE_HOSTS.scidraw}/api/v1/drawings/${slug}/`, fileName: `scidraw-${slug}.json` };
}

const said = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

/**
 * Reads the description of a drawing for where its SVG file is, and for its name, its makers, its license and
 * its DOI. The site documents no interface for this, so the description may change: when it does not name an
 * SVG file on the site itself, this says so and the user downloads the file by hand.
 */
export function sciDrawFileRequest(entryJson: string, slug: string): OnlineArtFile & { doi: string } {
  const byHand = 'Download the SVG from the site, then use Art from an SVG file';
  let d: Record<string, unknown> | null;
  try {
    const read: unknown = JSON.parse(entryJson);
    d = read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : null;
  } catch {
    d = null;
  }
  if (!d) throw new Error(`SciDraw did not answer with the description of a drawing. ${byHand}`);
  const kind = said(d.image_type).toLowerCase();
  if (kind && kind !== 'svg') throw new Error(`This drawing at SciDraw is a ${kind.toUpperCase()} picture, not an SVG drawing. Download it from the site and place it as a picture`);
  let file: URL | null;
  try {
    file = new URL(said(d.image_url) || said(d.image));
  } catch {
    file = null;
  }
  // (The description gives the address without the "s" of https; the file is asked for over https.)
  const url = file && file.hostname === ONLINE_HOSTS.scidraw ? `https://${ONLINE_HOSTS.scidraw}${file.pathname}` : '';
  if (!url || allowedOnlineUrl(url) !== 'scidraw' || !url.endsWith('.svg')) throw new Error(`The description of this drawing does not say where its SVG file is. ${byHand}`);
  const title = said(d.name) || slug;
  const authors = (Array.isArray(d.authors) ? d.authors : [])
    .map((a) => (a && typeof a === 'object' ? said((a as Record<string, unknown>).full_name) || [said((a as Record<string, unknown>).first_name), said((a as Record<string, unknown>).last_name)].filter(Boolean).join(' ') : ''))
    .filter(Boolean);
  const stated = said(d.license).toLowerCase();
  const license = /^cc-?by(-4(\.0)?)?$/.test(stated) ? 'CC BY 4.0' : /^cc-?0|^public domain/.test(stated) ? 'CC0' : said(d.license);
  const doi = /^10\.\d{4,9}\/[^\s"<>]+$/.test(said(d.doi)) ? said(d.doi) : '';
  const year = said(d.created_at).match(/^(\d{4})-/)?.[1];
  // the form the site's own terms give: Author Name(s). (Year). "Illustration Title". SciDraw. https://doi.org/…
  const credit = [authors.join(', '), year ? `(${year})` : '', `"${title}"`, 'SciDraw', doi ? `https://doi.org/${doi}` : `https://${ONLINE_HOSTS.scidraw}/drawing/${slug}`]
    .filter(Boolean)
    .join('. ')
    .replace(/\.\. /g, '. ');
  return {
    request: { source: 'scidraw', url, fileName: url.slice(url.lastIndexOf('/') + 1) },
    title,
    author: authors.join(', '),
    license,
    credit,
    doi,
  };
}
