import { afterEach, describe, expect, it, vi } from 'vitest';
import { figurePasteFiles, freeAssetName, isSvgSource, lostItsStyles, readFigurePaste } from '../src/store/figurePaste';
import { plotEmf, plotPdf } from './drawings';

/** A paste event's data, as Chromium presents it. */
function clip(data: { files?: File[]; text?: Record<string, string>; types?: string[] }): DataTransfer {
  const text = data.text ?? {};
  const files = data.files ?? [];
  return {
    types: [...Object.keys(text), ...(data.types ?? []), ...(files.length ? ['Files'] : [])],
    files: files as unknown as FileList,
    getData: (t: string) => text[t] ?? '',
  } as unknown as DataTransfer;
}
const file = (name: string, type = '') => new File(['x'], name, { type });
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="60mm" height="45mm" viewBox="0 0 60 45"><rect width="5" height="5"/></svg>';

describe('what a paste offers a figure', () => {
  it('takes files copied in the file manager, with their names', async () => {
    const p = readFigurePaste(clip({ files: [file('plot.svg'), file('gel.tif')] }))!;
    expect((await figurePasteFiles(p)).files.map((f) => f.name)).toEqual(['plot.svg', 'gel.tif']);
  });

  it('takes a copied picture, under a plain name', async () => {
    const p = readFigurePaste(clip({ files: [file('image.png', 'image/png')], text: { 'text/html': '<img src="https://example.org/a.png">' } }))!;
    expect(p.cells).toBe(false);
    const out = await figurePasteFiles(p);
    expect(out.files.map((f) => f.name)).toEqual(['Pasted picture.png']);
    expect(out.note).toBeNull();
  });

  it('takes SVG source copied as text, as vector', async () => {
    const p = readFigurePaste(clip({ text: { 'text/plain': `<?xml version="1.0"?>\n<!-- made by hand -->\n${SVG}` } }))!;
    const out = await figurePasteFiles(p);
    expect(out.files[0].name).toBe('Pasted drawing.svg');
    expect(await out.files[0].text()).toContain('width="60mm"');
  });

  it('says so when a copied drawing can only be pasted as a picture', async () => {
    const p = readFigurePaste(clip({ files: [file('image.png', 'image/png')], types: ['image/svg+xml'] }))!;
    expect(p.svgListed).toBe(true);
    const out = await figurePasteFiles(p);
    expect(out.files.map((f) => f.name)).toEqual(['Pasted picture.png']);
    expect(out.note).toContain('not vector');
  });

  it('knows spreadsheet cells, which carry a picture of themselves', () => {
    const p = readFigurePaste(clip({ files: [file('image.png', 'image/png')], text: { 'text/plain': '1\t2\n3\t4', 'text/html': '<html><table><tr><td>1</td></tr></table></html>' } }))!;
    expect(p.cells).toBe(true);
  });

  it('leaves plain text and an empty clipboard alone', () => {
    expect(readFigurePaste(clip({ text: { 'text/plain': 'n = 6 cells' } }))).toBeNull();
    expect(readFigurePaste(clip({}))).toBeNull();
    expect(readFigurePaste(null)).toBeNull();
  });
});

describe('drawings copied in other programs (desktop app)', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** The desktop app with these drawings on the clipboard, best first. */
  function desktop(drawings: Record<string, Uint8Array>): void {
    const invoke = async (command: string, args?: { format: string }) =>
      command === 'clipboard_drawing_formats' ? Object.keys(drawings) : drawings[args!.format].slice().buffer;
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } });
  }
  const text = (s: string) => new TextEncoder().encode(s);
  const png = [file('image.png', 'image/png')];
  const paste = async (data: Parameters<typeof clip>[0], taken?: Set<string>) => figurePasteFiles(readFigurePaste(clip(data))!, taken);
  const names = (r: { files: File[] }) => r.files.map((f) => f.name);

  it('takes the PDF from Illustrator, even with the SVG code as text beside it', async () => {
    desktop({ pdf: plotPdf('#0b7285'), svg: text(SVG) });
    const out = await paste({ files: png, text: { 'text/plain': SVG } });
    expect(names(out)).toEqual(['Pasted drawing.pdf']);
    expect(out.imported?.kind).toBe('diagram');
    expect(out.note).toBeNull();
  });

  it('takes the metafile from Canvas X, though the browser sees nothing at all', async () => {
    desktop({ emf: plotEmf('#0b7285') });
    const out = await paste({}, new Set(['Pasted drawing.emf']));
    expect(names(out)).toEqual(['Pasted drawing 2.emf']);
    // Its 40 × 30 mm axes, half a line and 0.5 mm of margin: not the page they were on.
    expect(out.imported?.content).toMatchObject({ crop: { left: expect.any(Number), bottom: expect.any(Number) } });
    expect(out.imported?.aspect).toBeCloseTo(31.2 / 41.2, 2);
  });

  it('goes on to the next form when one cannot be read', async () => {
    desktop({ pdf: text('%PDF-broken'), svg: text(SVG) });
    expect(names(await paste({ files: png }))).toEqual(['Pasted drawing.svg']);
  });

  it('falls back to the picture, and says it is not vector', async () => {
    desktop({ pdf: text('%PDF-broken') });
    const out = await paste({ files: png });
    expect(names(out)).toEqual(['Pasted picture.png']);
    expect(out.note).toContain('not vector');
  });

  it('prefers a plain picture to a metafile that only wraps one', async () => {
    desktop({ emf: plotEmf('#0b7285', true) });
    const out = await paste({ files: png });
    expect(names(out)).toEqual(['Pasted picture.png']);
    expect(out.note).toBeNull();
  });

  it('does not turn copied words into a drawing', async () => {
    desktop({ emf: plotEmf('#0b7285') });
    const out = await paste({ text: { 'text/plain': 'Methods', 'text/html': '<p>Methods</p>' } });
    expect(out).toEqual({ files: [], note: null });
  });
});

describe('recognising SVG', () => {
  it('accepts a document with a header, comment and doctype, not a web page with an icon in it', () => {
    expect(isSvgSource(SVG)).toBe(true);
    expect(isSvgSource('<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg></svg>')).toBe(true);
    expect(isSvgSource('<!DOCTYPE svg [<!ENTITY ns "http://www.w3.org/2000/svg">]><svg></svg>')).toBe(true);
    expect(isSvgSource('<html><body><svg></svg></body></html>')).toBe(false);
    expect(isSvgSource('a < b <svg>')).toBe(false);
    expect(isSvgSource('')).toBe(false);
  });

  it('notices when the browser took the style sheet out', () => {
    expect(lostItsStyles(SVG)).toBe(false);
    expect(lostItsStyles('<svg><style>.a{fill:red}</style><rect class="a"/></svg>')).toBe(false);
    expect(lostItsStyles('<svg><rect class="a" width="5"/></svg>')).toBe(true);
    expect(lostItsStyles('<svg width="60mm" style="color: rgb(0, 0, 0); orphans: 2; widows: 2;"><path d="M0 0L1 1"/></svg>')).toBe(true);
  });
});

describe('names of pasted pictures', () => {
  it('numbers them', () => {
    expect(freeAssetName('Pasted picture.png', new Set())).toBe('Pasted picture.png');
    expect(freeAssetName('Pasted picture.png', new Set(['Pasted picture.png', 'Pasted picture 2.png']))).toBe('Pasted picture 3.png');
  });
});
