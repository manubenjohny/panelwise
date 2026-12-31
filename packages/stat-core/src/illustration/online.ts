/**
 * A public file from the internet, fetched only when the user asks for it: what may be asked for, and how to
 * read what comes back. Nothing in this file goes online. The screen does, through one gate, and internet
 * access is off until the user turns it on.
 *
 * Three sites, one kind of file from each: an entry from UniProt by its accession, a structure from the
 * Protein Data Bank by its ID, a piece of art from NIH BioArt Source by its entry. A request holds nothing
 * but that accession, ID or entry number: no name of the project, no data.
 */

export type OnlineSource = 'uniprot' | 'pdb' | 'bioart';

export const ONLINE_HOSTS: Readonly<Record<OnlineSource, string>> = {
  uniprot: 'rest.uniprot.org',
  pdb: 'files.rcsb.org',
  bioart: 'bioart.niaid.nih.gov',
};
/** The sites by the names a reader knows them by. */
export const ONLINE_SITES: Readonly<Record<OnlineSource, string>> = {
  uniprot: 'UniProt',
  pdb: 'the Protein Data Bank (RCSB)',
  bioart: 'NIH BioArt Source',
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
  for (const source of ['uniprot', 'pdb', 'bioart'] as const) {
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

const plainText = (html: string): string =>
  html
    .replace(/<!--[^]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Reads the page of a BioArt entry for where its SVG file is, and for what the page says of its name, its
 * maker and its license. The site documents no interface for this, so the page may change: when the SVG file
 * is not named, this says so and the user downloads the file from the site by hand.
 */
export function bioArtFileRequest(entryHtml: string, entry: number): BioArtFile {
  const page = entryHtml.replace(/\\"/g, '"');
  const files = page.match(/"filemapping":\{[^]*?"SVG":(\d{1,12})/);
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
