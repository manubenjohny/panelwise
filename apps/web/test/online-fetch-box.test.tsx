/** The box that fetches a public file, as it is first drawn: off until the user turns internet access on. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BioiconsFind } from '../src/components/figure/illustration/BioiconsFind';
import { OnlineFetch } from '../src/components/figure/illustration/OnlineFetch';
import { setBrowserOnline } from '../src/store/onlineFetch';

const box = (source: 'uniprot' | 'pdb' | 'bioart' | 'scidraw', label: string, action: string): string =>
  renderToStaticMarkup(createElement(OnlineFetch, { source, label, placeholder: label, action, testId: 'box', run: async () => undefined }));

describe('the box that fetches a public file', () => {
  afterEach(() => {
    setBrowserOnline(false);
    vi.unstubAllGlobals();
  });

  it('is off at first: it says so, says what would be sent and where, and offers to turn internet access on', () => {
    const html = box('pdb', 'PDB ID', 'Get from the PDB');
    expect(html).toContain('data-testid="box-off"');
    expect(html).toContain('Internet access is off.');
    expect(html).toContain('sends nothing but the PDB ID you type, to files.rcsb.org.');
    expect(html).toContain('data-testid="box-turn-on"');
    expect(html).not.toContain('data-testid="box-typed"');
  });

  it('once it is on, has a place to type and its button, and says again what is sent', () => {
    setBrowserOnline(true);
    const html = box('pdb', 'PDB ID', 'Get from the PDB');
    expect(html).toContain('data-testid="box-typed"');
    expect(html).toContain('Get from the PDB');
    expect(html).toContain('Sends only the PDB ID to files.rcsb.org (the Protein Data Bank (RCSB)).');
    // nothing typed yet: nothing to fetch
    expect(html).toMatch(/data-testid="box-get"[^>]*disabled|disabled[^>]*data-testid="box-get"/);
  });

  it('says in a browser that BioArt can only be fetched by the desktop app', () => {
    setBrowserOnline(true);
    const html = box('bioart', 'entry address or number', 'Get from BioArt');
    expect(html).toContain('data-testid="box-desktop-only"');
    expect(html).toContain('NIH BioArt Source does not let a web page fetch its files');
    expect(html).not.toContain('data-testid="box-typed"');
  });

  it('says in a browser that SciDraw can only be fetched by the desktop app, and there asks for the address of the drawing', () => {
    setBrowserOnline(true);
    const web = box('scidraw', 'address of the drawing', 'Get from SciDraw');
    expect(web).toContain('data-testid="box-desktop-only"');
    expect(web).toContain('SciDraw does not let a web page fetch its files');
    expect(web).not.toContain('data-testid="box-typed"');
    // the desktop app, with internet access off as it is at every start
    vi.stubGlobal('window', { __TAURI__: { core: { invoke: vi.fn() } } });
    const desktop = box('scidraw', 'address of the drawing', 'Get from SciDraw');
    expect(desktop).not.toContain('data-testid="box-desktop-only"');
    expect(desktop).toContain('sends nothing but the address of the drawing you type, to scidraw.io.');
  });

  it('for Bioicons says that the search is done on this computer and only the pick is sent', () => {
    const find = (): string => renderToStaticMarkup(createElement(BioiconsFind, { onArt: () => undefined }));
    const off = find();
    expect(off).toContain('data-testid="library-bioicons-online-off"');
    expect(off).toContain('such as “Find at Bioicons”');
    expect(off).toContain('sends nothing but which icon you pick (the search is done on this computer, in the site&#x27;s list of icons), to bioicons.com.');
    setBrowserOnline(true);
    const on = find();
    expect(on).toContain('data-testid="library-bioicons-online-typed"');
    expect(on).toContain('Find at Bioicons');
    expect(on).toContain('to bioicons.com (Bioicons).');
    // nothing is searched, and nothing listed, before the button is pressed
    expect(on).not.toContain('library-bioicons-found');
  });

  it('in the desktop app stays off until the app itself is switched online', () => {
    vi.stubGlobal('window', { __TAURI__: { core: { invoke: async () => undefined } } });
    // the browser's own switch does not count there
    setBrowserOnline(true);
    const html = box('bioart', 'entry address or number', 'Get from BioArt');
    expect(html).toContain('data-testid="box-off"');
    expect(html).toContain('to bioart.niaid.nih.gov.');
  });
});
