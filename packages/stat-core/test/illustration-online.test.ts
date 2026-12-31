/** A public file from the internet: which addresses may be fetched, and how the page of a BioArt entry is read. */
import { describe, expect, it } from 'vitest';
import {
  ARTWORK_LICENSES,
  BIOICONS_LICENSES,
  ONLINE_HOSTS,
  allowedOnlineUrl,
  bioArtEntryRequest,
  bioArtFileRequest,
  bioiconsCatalogRequest,
  bioiconsFileRequest,
  findBioicons,
  licenseWarning,
  pdbRequest,
  readBioiconsCatalog,
  sciDrawEntryRequest,
  sciDrawFileRequest,
  uniProtRequest,
} from '../src/index.js';

describe('what may be asked of UniProt, the PDB and BioArt', () => {
  it('makes the address of a UniProt entry from an accession or from the address of its page', () => {
    expect(uniProtRequest(' x0made7 ')).toEqual({ source: 'uniprot', url: 'https://rest.uniprot.org/uniprotkb/X0MADE7.txt', fileName: 'X0MADE7.txt' });
    expect(uniProtRequest('https://www.uniprot.org/uniprotkb/X0MADE7/entry').url).toBe('https://rest.uniprot.org/uniprotkb/X0MADE7.txt');
    // an isoform is the same entry
    expect(uniProtRequest('X0MADE7-2').fileName).toBe('X0MADE7.txt');
    for (const wrong of ['', 'X0', '../etc', 'X0MADE7/../../x', 'X0 MADE7', '1ABCDE']) expect(() => uniProtRequest(wrong)).toThrow(/UniProt accession/);
  });

  it('makes the address of a structure from a PDB ID in either form', () => {
    expect(pdbRequest('9zzz')).toEqual({ source: 'pdb', url: 'https://files.rcsb.org/download/9ZZZ.cif', fileName: '9ZZZ.cif' });
    expect(pdbRequest('pdb_00009zzz').url).toBe('https://files.rcsb.org/download/9ZZZ.cif');
    expect(pdbRequest('https://www.rcsb.org/structure/9ZZZ').fileName).toBe('9ZZZ.cif');
    for (const wrong of ['', 'ZZZZ', '9ZZ', '9ZZZZ', '9Z/Z', 'pdb_10009zzz']) expect(() => pdbRequest(wrong)).toThrow(/PDB ID/);
  });

  it('makes the address of a BioArt entry from its number, its code or its address', () => {
    expect(bioArtEntryRequest('7')).toMatchObject({ source: 'bioart', entry: 7, url: 'https://bioart.niaid.nih.gov/bioart/7' });
    expect(bioArtEntryRequest('bioart-000123').entry).toBe(123);
    expect(bioArtEntryRequest('https://bioart.niaid.nih.gov/bioart/123').entry).toBe(123);
    for (const wrong of ['', '0', 'abc', 'https://example.org/bioart/123', '12345678']) expect(() => bioArtEntryRequest(wrong)).toThrow(/BioArt/);
  });

  it('allows the addresses it makes and nothing else', () => {
    for (const ok of [uniProtRequest('X0MADE7').url, pdbRequest('9ZZZ').url, bioArtEntryRequest('123').url, 'https://bioart.niaid.nih.gov/api/bioarts/123/files/456789']) expect(allowedOnlineUrl(ok)).not.toBeNull();
    expect(allowedOnlineUrl(uniProtRequest('X0MADE7').url)).toBe('uniprot');
    for (const no of [
      'http://rest.uniprot.org/uniprotkb/X0MADE7.txt',
      'https://rest.uniprot.org/uniprotkb/X0MADE7.txt?fields=all',
      'https://rest.uniprot.org/uniprotkb/search',
      'https://rest.uniprot.org:8443/uniprotkb/X0MADE7.txt',
      'https://user@files.rcsb.org/download/9ZZZ.cif',
      'https://files.rcsb.org/download/9ZZZ.pdb',
      'https://files.rcsb.org.example.org/download/9ZZZ.cif',
      'https://bioart.niaid.nih.gov/discover',
      'https://bioart.niaid.nih.gov/bioart/123#x',
      'https://example.org/',
      'not an address',
    ]) expect(allowedOnlineUrl(no)).toBeNull();
    expect(Object.values(ONLINE_HOSTS)).toEqual(['rest.uniprot.org', 'files.rcsb.org', 'bioart.niaid.nih.gov', 'bioicons.com', 'scidraw.io']);
  });
});

describe('the page of a BioArt entry', () => {
  // made-up, in the shape of the site's page: the file numbers escaped inside a script, the rest as HTML
  const PAGE = `<html><body><script>self.x.push([1,"carouselItems\\",\\"filemapping\\":{\\"77\\":{\\"AI\\":9001,\\"EPS\\":9002,\\"PNG\\":9004,\\"SVG\\":9003}}}]"])</script>
<h6>Licensing: <a href="/faqs#usage-restrictions-bioart" target="_blank" rel="noopener noreferrer">Public Domain</a></h6>
<h6>Cite This Entry</h6><h6 class="a b">A Made-Up Art Group &amp; Friends<!-- -->. (<!-- -->1/2/2030<!-- -->). <!-- -->Made-up Organelle<!-- -->. NIAID NIH BIOART Source. bioart.niaid.nih.gov/bioart/<!-- -->123</h6></body></html>`;

  it('gives the SVG file of the entry with its name, maker, license and credit line', () => {
    const file = bioArtFileRequest(PAGE, 123);
    expect(file.request).toEqual({ source: 'bioart', url: 'https://bioart.niaid.nih.gov/api/bioarts/123/files/9003', fileName: 'BIOART-000123.svg' });
    expect(allowedOnlineUrl(file.request.url)).toBe('bioart');
    expect(file).toMatchObject({ title: 'Made-up Organelle', author: 'A Made-Up Art Group & Friends', license: 'Public domain' });
    expect(file.credit).toBe('A Made-Up Art Group & Friends. (1/2/2030). Made-up Organelle. NIAID NIH BIOART Source. bioart.niaid.nih.gov/bioart/123');
  });

  it('keeps a license it does not know as the page words it, and says so when no SVG file is named', () => {
    expect(bioArtFileRequest(PAGE.replace('Public Domain', 'CC BY 4.0'), 123).license).toBe('CC BY 4.0');
    const bare = bioArtFileRequest(PAGE.replace(/<h6>Cite[^]*$/, ''), 123);
    expect(bare).toMatchObject({ title: 'BIOART-000123', author: '', credit: '' });
    expect(() => bioArtFileRequest('<html><body>Nothing here</body></html>', 123)).toThrow(/does not say where its SVG file is/);
  });
});

describe('icons from Bioicons', () => {
  // made-up, in the shape of the site's list: name, category, license, author
  const LIST = JSON.stringify([
    { name: 'made-up-cell', category: 'Made_up_cells', license: 'cc-by-4.0', author: 'Some-Maker' },
    { name: 'made up cell (two)', category: 'Made_up_cells', license: 'cc-0', author: 'Ann Other' },
    { name: 'pipette_made_up', category: 'Made_up_tools', license: 'cc-by-sa-3.0', author: 'Some-Maker' },
    { name: 'Made-Up-Kit', category: 'Made_up_code', license: 'mit', author: 'Made-Up Works' },
    { name: 'Made-Up-Flow', category: 'Made_up_code', license: 'bsd', author: 'Made-Up Works' },
    { name: 'm\u00fcde-up', category: 'Made_up_cells', license: 'cc-by-3.0', author: 'J\u00fcrgen M.' },
    { name: 'tool', category: 'Made_up_tools', license: 'cc-by-4.0', author: 'Cell-Group' },
    // not in the shape of the list: left out
    { name: 'no-license', category: 'Made_up_cells', author: 'Some-Maker' },
    { name: 'other-license', category: 'Made_up_cells', license: 'cc-by-nc-4.0', author: 'Some-Maker' },
    { name: '../up', category: 'Made_up_cells', license: 'cc-0', author: 'Some-Maker' },
    { name: 'fine', category: '..', license: 'cc-0', author: 'Some-Maker' },
    { name: '', category: 'Made_up_cells', license: 'cc-0', author: 'Some-Maker' },
    { name: 'toString', category: 'Made_up_cells', license: 'constructor', author: 'Some-Maker' },
    null,
    'text',
  ]);

  it('asks for the one list of icons, and reads it leaving out what is not an icon of the list', () => {
    expect(bioiconsCatalogRequest()).toEqual({ source: 'bioicons', url: 'https://bioicons.com/icons/icons.json', fileName: 'bioicons-icons.json' });
    expect(allowedOnlineUrl(bioiconsCatalogRequest().url)).toBe('bioicons');
    const list = readBioiconsCatalog(LIST);
    expect(list.map((e) => e.name)).toEqual(['made-up-cell', 'made up cell (two)', 'pipette_made_up', 'Made-Up-Kit', 'Made-Up-Flow', 'm\u00fcde-up', 'tool']);
    expect(() => readBioiconsCatalog('<html>not the list</html>')).toThrow(/did not answer with its list of icons/);
    expect(() => readBioiconsCatalog('{"name":"x"}')).toThrow(/did not answer with its list of icons/);
    expect(() => readBioiconsCatalog('[{"name":"x"}]')).toThrow(/holds nothing Panelwise can read/);
  });

  it('finds icons by the words typed, the nearest names first', () => {
    const list = readBioiconsCatalog(LIST);
    // every word must be there, in the name, the category or the maker; a name that holds them all comes first
    expect(findBioicons(list, 'made up cell').found.map((e) => e.name)).toEqual(['made-up-cell', 'made up cell (two)', 'm\u00fcde-up', 'tool']);
    expect(findBioicons(list, 'made up cell two').found.map((e) => e.name)).toEqual(['made up cell (two)']);
    expect(findBioicons(list, 'Made-Up-Cell').found[0]!.name).toBe('made-up-cell');
    // a word of the category or the maker finds it too, after the names
    expect(findBioicons(list, 'cell').found.map((e) => e.name)).toEqual(['made-up-cell', 'made up cell (two)', 'm\u00fcde-up', 'tool']);
    expect(findBioicons(list, 'tool').found.map((e) => e.name)).toEqual(['tool', 'pipette_made_up']);
    expect(findBioicons(list, 'works kit').found.map((e) => e.name)).toEqual(['Made-Up-Kit']);
    expect(findBioicons(list, 'nothing like it')).toEqual({ found: [], more: 0 });
    expect(findBioicons(list, '   ')).toEqual({ found: [], more: 0 });
    // no more than asked for, and how many were left out
    expect(findBioicons(list, 'made', 2)).toMatchObject({ more: 5 });
    expect(findBioicons(list, 'made', 2).found.length).toBe(2);
  });

  it('gives the file of an icon with its maker, its license and a credit line', () => {
    const list = readBioiconsCatalog(LIST);
    const by = bioiconsFileRequest(list[0]!);
    expect(by.request).toEqual({ source: 'bioicons', url: 'https://bioicons.com/icons/cc-by-4.0/Made_up_cells/Some-Maker/made-up-cell.svg', fileName: 'made-up-cell.svg' });
    expect(by).toMatchObject({ title: 'made up cell', author: 'Some Maker', license: 'CC BY 4.0' });
    expect(by.credit).toBe('made up cell icon by Some Maker, from Bioicons (bioicons.com), is licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)');
    // a space, brackets and a letter outside ASCII are written the way an address needs them
    const spaced = bioiconsFileRequest(list[1]!);
    expect(spaced.request.url).toBe('https://bioicons.com/icons/cc-0/Made_up_cells/Ann%20Other/made%20up%20cell%20(two).svg');
    expect(spaced.credit).toBe('made up cell (two) icon by Ann Other, from Bioicons (bioicons.com), CC0 (https://creativecommons.org/publicdomain/zero/1.0/)');
    const umlaut = bioiconsFileRequest(list[5]!);
    expect(umlaut.request.url).toBe('https://bioicons.com/icons/cc-by-3.0/Made_up_cells/J%C3%BCrgen%20M./m%C3%BCde-up.svg');
    expect(umlaut.request.fileName).toBe('m_de-up.svg');
    expect(umlaut.license).toBe('CC BY 3.0');
    for (const e of list) expect(allowedOnlineUrl(bioiconsFileRequest(e).request.url)).toBe('bioicons');
    // the code licenses ask for their notice and text, not for a credit to a maker
    expect(bioiconsFileRequest(list[3]!)).toMatchObject({ license: 'MIT' });
    expect(bioiconsFileRequest(list[3]!).credit).toBe('Made Up Kit icon, copyright Made Up Works, from Bioicons (bioicons.com), under the MIT license (https://opensource.org/license/mit): its copyright notice and the license text go with it');
    expect(bioiconsFileRequest(list[4]!).license).toBe('BSD');
    expect(bioiconsFileRequest(list[2]!).license).toBe('CC BY-SA 3.0');
    // what is not an icon of the list is not asked for
    expect(() => bioiconsFileRequest({ name: 'a/b', category: 'c', author: 'd', license: 'cc-0' })).toThrow(/not an icon of the list/);
    expect(() => bioiconsFileRequest({ name: 'a', category: 'c', author: 'd', license: 'other' as 'cc-0' })).toThrow(/not an icon of the list/);
    expect(() => bioiconsFileRequest({ name: '\u00fc'.repeat(100), category: 'c', author: 'd', license: 'cc-0' })).toThrow(/longer than Panelwise fetches/);
  });

  it('knows every license of the site by a name the license list has, none of which limits a figure', () => {
    const known = ARTWORK_LICENSES.map((l) => l.license);
    for (const l of Object.values(BIOICONS_LICENSES)) {
      expect(known).toContain(l.name);
      expect(licenseWarning(l.name)).toBe('');
      expect(l.address).toMatch(/^https:\/\/(creativecommons|opensource)\.org\//);
    }
  });
});

describe('drawings from SciDraw', () => {
  // made-up, in the shape of the site's description of a drawing
  const DRAWING = {
    name: 'Made-up  pipette',
    slug: 'made-up-pipette-0a1b2c3d',
    image: 'http://scidraw.io/files/made_up_Ab12.svg',
    image_url: 'http://scidraw.io/files/made_up_Ab12.svg',
    image_type: 'svg',
    file_size: 12345,
    is_vector: true,
    license: 'cc-by',
    authors: [{ full_name: 'Ann Other' }, { first_name: 'Sam', last_name: 'Body' }],
    doi: '10.5281/zenodo.0000001',
    created_at: '2031-02-03T04:05:06Z',
  };
  const said = (change: Record<string, unknown> = {}): string => JSON.stringify({ ...DRAWING, ...change });

  it('makes the address of the description of a drawing from the address of its page', () => {
    expect(sciDrawEntryRequest(' https://scidraw.io/drawing/made-up-pipette-0a1b2c3d ')).toEqual({
      source: 'scidraw',
      slug: 'made-up-pipette-0a1b2c3d',
      url: 'https://scidraw.io/api/v1/drawings/made-up-pipette-0a1b2c3d/',
      fileName: 'scidraw-made-up-pipette-0a1b2c3d.json',
    });
    expect(sciDrawEntryRequest('scidraw.io/drawing/Made-Up-Pipette-0A1B2C3D/').slug).toBe('made-up-pipette-0a1b2c3d');
    expect(sciDrawEntryRequest('https://scidraw.io/drawing/made-up-pipette-0a1b2c3d?from=search').slug).toBe('made-up-pipette-0a1b2c3d');
    expect(sciDrawEntryRequest('made-up-pipette-0a1b2c3d').url).toBe('https://scidraw.io/api/v1/drawings/made-up-pipette-0a1b2c3d/');
    expect(allowedOnlineUrl(sciDrawEntryRequest('made-up-pipette-0a1b2c3d').url)).toBe('scidraw');
    for (const wrong of ['', 'made up', '../x', 'a/b', 'made--up', '-made', 'https://example.org/drawing/made-up', 'https://scidraw.io/drawing/', 'a?b=c']) {
      expect(() => sciDrawEntryRequest(wrong)).toThrow(/Paste the address of the drawing at SciDraw/);
    }
  });

  it('gives the SVG file of the drawing with its name, makers, license and a credit line with its DOI', () => {
    const file = sciDrawFileRequest(said(), 'made-up-pipette-0a1b2c3d');
    // the description names the file without the "s" of https; it is asked for over https
    expect(file.request).toEqual({ source: 'scidraw', url: 'https://scidraw.io/files/made_up_Ab12.svg', fileName: 'made_up_Ab12.svg' });
    expect(allowedOnlineUrl(file.request.url)).toBe('scidraw');
    expect(file).toMatchObject({ title: 'Made-up pipette', author: 'Ann Other, Sam Body', license: 'CC BY 4.0', doi: '10.5281/zenodo.0000001' });
    expect(file.credit).toBe('Ann Other, Sam Body. (2031). "Made-up pipette". SciDraw. https://doi.org/10.5281/zenodo.0000001');
    expect(sciDrawFileRequest(said({ license: 'CC0' }), 'x').license).toBe('CC0');
    expect(sciDrawFileRequest(said({ license: 'cc-by-4.0' }), 'x').license).toBe('CC BY 4.0');
    // a license it does not know stays as the site words it; no license stays empty for the user to fill in
    expect(sciDrawFileRequest(said({ license: 'Some other terms' }), 'x').license).toBe('Some other terms');
    expect(sciDrawFileRequest(said({ license: null }), 'x').license).toBe('');
    // without a DOI the credit ends with the address of the drawing
    const bare = sciDrawFileRequest(said({ doi: '', authors: [], created_at: null, name: '' }), 'made-up-pipette-0a1b2c3d');
    expect(bare).toMatchObject({ title: 'made-up-pipette-0a1b2c3d', author: '', doi: '' });
    expect(bare.credit).toBe('"made-up-pipette-0a1b2c3d". SciDraw. https://scidraw.io/drawing/made-up-pipette-0a1b2c3d');
    expect(sciDrawFileRequest(said({ doi: 'javascript:alert(1)' }), 'x').doi).toBe('');
  });

  it('says so in plain words when there is no SVG file it may fetch', () => {
    expect(() => sciDrawFileRequest(said({ image_type: 'png' }), 'x')).toThrow('This drawing at SciDraw is a PNG picture, not an SVG drawing. Download it from the site and place it as a picture');
    for (const elsewhere of ['https://example.org/files/made_up.svg', 'https://scidraw.io.example.org/files/made_up.svg', 'https://scidraw.io/files/made_up.png', 'https://scidraw.io/other/made_up.svg', 'not an address', '']) {
      expect(() => sciDrawFileRequest(said({ image_url: elsewhere, image: elsewhere }), 'x')).toThrow(/does not say where its SVG file is. Download the SVG from the site/);
    }
    for (const wrong of ['<html>a page</html>', '[]', '"text"', 'null', '']) expect(() => sciDrawFileRequest(wrong, 'x')).toThrow(/did not answer with the description of a drawing/);
  });
});

describe('what may be asked of Bioicons and SciDraw', () => {
  it('allows the list of icons, an icon in a license folder, the description of a drawing and its SVG file, and nothing else', () => {
    for (const ok of [
      'https://bioicons.com/icons/icons.json',
      'https://bioicons.com/icons/cc-by-4.0/Made_up_cells/Some-Maker/made-up-cell.svg',
      'https://bioicons.com/icons/bsd/a/b/c.svg',
    ]) expect(allowedOnlineUrl(ok)).toBe('bioicons');
    for (const ok of ['https://scidraw.io/api/v1/drawings/made-up-pipette-0a1b2c3d/', 'https://scidraw.io/api/v1/drawings/a/', 'https://scidraw.io/files/made_up_Ab12.svg']) expect(allowedOnlineUrl(ok)).toBe('scidraw');
    for (const no of [
      'http://bioicons.com/icons/icons.json',
      'https://www.bioicons.com/icons/icons.json',
      'https://bioicons.com/',
      'https://bioicons.com/icons/',
      'https://bioicons.com/icons/icons.json?x=1',
      'https://bioicons.com/icons/authors.json',
      'https://bioicons.com/icons/cc-by-nc-4.0/Made_up_cells/Some-Maker/made-up-cell.svg',
      'https://bioicons.com/icons/CC-0/Made_up_cells/Some-Maker/made-up-cell.svg',
      'https://bioicons.com/icons/cc-0/Made_up_cells/made-up-cell.svg',
      'https://bioicons.com/icons/cc-0/Made_up_cells/Some-Maker/more/made-up-cell.svg',
      'https://bioicons.com/icons/cc-0/Made_up_cells/Some-Maker/made-up-cell.png',
      'https://bioicons.com/icons/cc-0/Made_up_cells/Some-Maker/.svg',
      'https://bioicons.com/icons/cc-0/Made_up_cells/Some-Maker/made-up-cell.svg#x',
      'https://bioicons.com:8443/icons/icons.json',
      'https://scidraw.io/',
      'https://scidraw.io/drawing/made-up-pipette-0a1b2c3d',
      'https://scidraw.io/api/v1/drawings/',
      'https://scidraw.io/api/v1/drawings/made-up-pipette-0a1b2c3d',
      'https://scidraw.io/api/v1/drawings/Made-Up/',
      'https://scidraw.io/api/v1/drawings/made--up/',
      'https://scidraw.io/api/v1/drawings/made-up/extra/',
      'https://scidraw.io/api/v1/drawings/?ordering=-created_at',
      'https://scidraw.io/api/v1/stats/',
      'https://scidraw.io/files/made_up.png',
      'https://scidraw.io/files/sub/made_up.svg',
      'https://scidraw.io/files/made%20up.svg',
      'https://www.scidraw.io/files/made_up.svg',
      'http://scidraw.io/files/made_up.svg',
      'https://user@scidraw.io/files/made_up.svg',
      // the right path at the wrong site
      'https://bioicons.com/files/made_up.svg',
      'https://scidraw.io/icons/icons.json',
    ]) expect(allowedOnlineUrl(no)).toBeNull();
  });
});
