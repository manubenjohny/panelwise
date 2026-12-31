/** A public file from the internet: which addresses may be fetched, and how the page of a BioArt entry is read. */
import { describe, expect, it } from 'vitest';
import { ONLINE_HOSTS, allowedOnlineUrl, bioArtEntryRequest, bioArtFileRequest, pdbRequest, uniProtRequest } from '../src/index.js';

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
    expect(Object.values(ONLINE_HOSTS)).toEqual(['rest.uniprot.org', 'files.rcsb.org', 'bioart.niaid.nih.gov']);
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
