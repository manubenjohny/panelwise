/** Fetching a public file: only allowed addresses, only while internet access is on, and nothing sent but the address. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bioArtEntryRequest, bioiconsCatalogRequest, pdbRequest, sciDrawEntryRequest, uniProtRequest } from '@sigcurve/stat-core';
import { fetchOnlineText } from '../src/store/onlineFetch';

const DAY = new Date(2031, 0, 9, 12, 0, 0);
const answer = (text: string, more: Partial<{ ok: boolean; status: number; url: string }> = {}) => ({ ok: true, status: 200, url: '', text: async () => text, ...more });

describe('fetching a public file', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks only for an allowed address, and only while internet access is on', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    await expect(fetchOnlineText({ source: 'uniprot', url: 'https://example.org/X0MADE7.txt', fileName: 'x.txt' }, true)).rejects.toThrow(/not an address Panelwise fetches from/);
    // an address of one site under the name of another is refused too
    await expect(fetchOnlineText({ ...pdbRequest('9ZZZ'), source: 'uniprot' }, true)).rejects.toThrow(/not an address/);
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), false)).rejects.toThrow(/Internet access is off. Turn it on to fetch from UniProt/);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('in a browser fetches the file itself, sending no cookies and no referrer, and notes the day', async () => {
    const fetched = vi.fn(async () => answer('ID   MADE_UP\n', { url: 'https://rest.uniprot.org/uniprotkb/X0MADE7.txt' }));
    vi.stubGlobal('fetch', fetched);
    const got = await fetchOnlineText(uniProtRequest('X0MADE7'), true, DAY);
    expect(got).toEqual({ request: uniProtRequest('X0MADE7'), text: 'ID   MADE_UP\n', fetchedOn: '2031-01-09' });
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fetched.mock.calls[0]).toEqual(['https://rest.uniprot.org/uniprotkb/X0MADE7.txt', { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }]);
  });

  it('says in plain words what went wrong', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => answer('', { ok: false, status: 404 })));
    await expect(fetchOnlineText(pdbRequest('9ZZZ'), true)).rejects.toThrow('The Protein Data Bank (RCSB) has nothing under this ID. Check it and try again');
    vi.stubGlobal('fetch', vi.fn(async () => answer('', { ok: false, status: 503 })));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow('UniProt answered with an error (503). Try again later');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/UniProt could not be reached. Check the internet connection/);
    vi.stubGlobal('fetch', vi.fn(async () => answer('data', { url: 'https://example.org/elsewhere' })));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/sent the request on to another site/);
    vi.stubGlobal('fetch', vi.fn(async () => answer('   ')));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/sent an empty file/);
  });

  it('takes only an answer over https from the site itself', async () => {
    for (const url of ['http://rest.uniprot.org/uniprotkb/X0MADE7.txt', 'https://rest.uniprot.org:8443/uniprotkb/X0MADE7.txt']) {
      vi.stubGlobal('fetch', vi.fn(async () => answer('data', { url })));
      await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/sent the request on to another site/);
    }
  });

  it('gives up a file that is too large before the whole of it is read', async () => {
    const large = { headers: { get: (name: string) => (name === 'content-length' ? String(65 * 1024 * 1024) : null) } };
    const read = vi.fn(async () => 'x');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ...answer(''), ...large, text: read })));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/larger than Panelwise takes/);
    expect(read).not.toHaveBeenCalled();
    // a site that does not say how large it is: reading stops at the limit
    const piece = new Uint8Array(8 * 1024 * 1024).fill(65);
    let given = 0;
    let canceled = false;
    const body = { getReader: () => ({ read: async () => ({ done: false, value: (given++, piece) }), cancel: async () => void (canceled = true) }) };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ...answer(''), body })));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/larger than Panelwise takes/);
    expect(given).toBe(9);
    expect(canceled).toBe(true);
  });

  it('puts together a text that comes in pieces, also where a letter is cut in two', async () => {
    const bytes = new TextEncoder().encode('ID   MADE_UP µ\n');
    const cut = bytes.length - 2;
    const pieces = [bytes.slice(0, cut), bytes.slice(cut)];
    const body = { getReader: () => ({ read: async () => (pieces.length ? { done: false, value: pieces.shift()! } : { done: true, value: undefined }), cancel: async () => undefined }) };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ...answer(''), body })));
    expect((await fetchOnlineText(uniProtRequest('X0MADE7'), true)).text).toBe('ID   MADE_UP µ\n');
    const broken = { getReader: () => ({ read: async () => { throw new TypeError('network error'); }, cancel: async () => undefined }) };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ...answer(''), body: broken })));
    await expect(fetchOnlineText(uniProtRequest('X0MADE7'), true)).rejects.toThrow(/UniProt stopped before the whole file was there/);
  });

  it('does not try BioArt from a browser, which the site does not permit', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    await expect(fetchOnlineText(bioArtEntryRequest('123'), true)).rejects.toThrow(/does not let a web page fetch its files/);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('fetches from Bioicons and SciDraw in a browser, and says what to do when the site refuses a web page', async () => {
    const fetched = vi.fn(async () => answer('[]', { url: 'https://bioicons.com/icons/icons.json' }));
    vi.stubGlobal('fetch', fetched);
    expect((await fetchOnlineText(bioiconsCatalogRequest(), true, DAY)).text).toBe('[]');
    expect(fetched.mock.calls[0]).toEqual(['https://bioicons.com/icons/icons.json', { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }]);
    const icon = { source: 'bioicons' as const, url: 'https://bioicons.com/icons/cc-0/Made_up_cells/Some-Maker/made-up-cell.svg', fileName: 'made-up-cell.svg' };
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(fetchOnlineText(icon, true)).rejects.toThrow('Bioicons could not be reached. Check the internet connection and try again');
    vi.stubGlobal('fetch', vi.fn(async () => answer('', { ok: false, status: 404 })));
    await expect(fetchOnlineText(icon, true)).rejects.toThrow('Bioicons has nothing under this name. Check it and try again');
    vi.stubGlobal('fetch', vi.fn(async () => answer('{}', { url: 'https://example.org/elsewhere' })));
    await expect(fetchOnlineText(icon, true)).rejects.toThrow(/Bioicons sent the request on to another site/);
    // SciDraw does not answer web pages (seen in a live trial): a browser never asks it, the desktop app does
    const drawing = sciDrawEntryRequest('made-up-pipette-0a1b2c3d');
    const never = vi.fn();
    vi.stubGlobal('fetch', never);
    await expect(fetchOnlineText(drawing, true)).rejects.toThrow('SciDraw does not let a web page fetch its files. Use the desktop app, or download the SVG from the site and use Art from an SVG file');
    // an address of the site that is not one of the few is never asked for
    await expect(fetchOnlineText({ source: 'scidraw', url: 'https://scidraw.io/api/v1/drawings/?search=x', fileName: 'x.json' }, true)).rejects.toThrow(/not an address Panelwise fetches from/);
    await expect(fetchOnlineText(drawing, false)).rejects.toThrow(/Internet access is off. Turn it on to fetch from SciDraw/);
    expect(never).not.toHaveBeenCalled();
    // in the desktop app
    const invoke = vi.fn(async (_command: string, _args: unknown) => ({ status: 200, ok: true, text: '{}' }));
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
    expect((await fetchOnlineText(drawing, true, DAY)).text).toBe('{}');
    expect(invoke.mock.calls).toEqual([['public_file_request', { req: { url: 'https://scidraw.io/api/v1/drawings/made-up-pipette-0a1b2c3d/' } }]]);
    invoke.mockResolvedValueOnce({ status: 404, ok: false, text: '' });
    await expect(fetchOnlineText(drawing, true)).rejects.toThrow('SciDraw has nothing under this address. Check it and try again');
    expect(never).not.toHaveBeenCalled();
  });

  it('in the desktop app asks the app to fetch, with the address and nothing else', async () => {
    const invoke = vi.fn(async (_command: string, _args: unknown) => ({ status: 200, ok: true, text: '<svg/>' }));
    const fetched = vi.fn();
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
    vi.stubGlobal('fetch', fetched);
    const request = { source: 'bioart' as const, url: 'https://bioart.niaid.nih.gov/api/bioarts/123/files/9003', fileName: 'BIOART-000123.svg' };
    expect((await fetchOnlineText(request, true, DAY)).text).toBe('<svg/>');
    expect(invoke.mock.calls).toEqual([['public_file_request', { req: { url: request.url } }]]);
    expect(fetched).not.toHaveBeenCalled();
    invoke.mockResolvedValueOnce({ status: 404, ok: false, text: '' });
    await expect(fetchOnlineText(bioArtEntryRequest('123'), true)).rejects.toThrow('NIH BioArt Source has nothing under this entry. Check it and try again');
    invoke.mockRejectedValueOnce(new Error('Strict Offline Mode is on'));
    await expect(fetchOnlineText(bioArtEntryRequest('123'), true)).rejects.toThrow('NIH BioArt Source could not be reached: Strict Offline Mode is on');
  });
});
