/** Fetching a public file: only allowed addresses, only while internet access is on, and nothing sent but the address. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bioArtEntryRequest, pdbRequest, uniProtRequest } from '@sigcurve/stat-core';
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

  it('does not try BioArt from a browser, which the site does not permit', async () => {
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);
    await expect(fetchOnlineText(bioArtEntryRequest('123'), true)).rejects.toThrow(/does not let a web page fetch its files/);
    expect(fetched).not.toHaveBeenCalled();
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
