/** Copying a graph or a figure to the clipboard: as a picture (PNG) or as a drawing (SVG). */
import { describe, expect, it } from 'vitest';
import { createEmptySceneDocument, type SceneDocument } from '@sigcurve/stat-core';
import { COPY_MAX_PIXELS, cannotCopyMessage, copiedMessage, copyDpi, copyScene, copySceneWithNotice, type CopyDeps, type CopyForm } from '../src/store/copyPicture';
import { pictureSizePx } from '../src/store/pictureExport';

/** A small page with one filled rectangle and a word on it. */
function scene(widthMm = 40, heightMm = 30): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, { backgroundColor: '#ffffff' });
  doc.layers[0]!.nodes.push({ kind: 'rect', x: 5, y: 5, width: 20, height: 10, fill: '#3b6fb6' }, { kind: 'text', x: 6, y: 22, text: 'Control', fontSizePt: 8, fill: '#111114' });
  return doc;
}

/** A clipboard that keeps what it is given. `can`: what it says it can take. `refuses`: it fails with this. */
function clipboard(can: (form: CopyForm) => boolean = () => true, refuses?: string) {
  const taken: { type: string; blob: Blob }[] = [];
  const order: string[] = [];
  const deps: CopyDeps = {
    canCopy: can,
    write: async (type, data) => {
      order.push('asked');
      if (refuses) throw new Error(refuses);
      taken.push({ type, blob: await data });
    },
    later: (job) =>
      void Promise.resolve().then(() => {
        order.push('made');
        job();
      }),
  };
  return { deps, taken, order };
}

describe('copying a graph or a figure', () => {
  it('copies a picture: a PNG at 300 dpi, asked of the clipboard before the picture is made', async () => {
    const c = clipboard();
    const result = await copyScene(() => scene(), 'picture', c.deps);
    expect(result).toEqual({ form: 'picture', dpi: 300, ...pictureSizePx(40, 30, 300) });
    expect(result).toMatchObject({ width: 472, height: 354 });
    expect(c.order).toEqual(['asked', 'made']);
    expect(c.taken.map((t) => [t.type, t.blob.type])).toEqual([['image/png', 'image/png']]);
    const bytes = new Uint8Array(await c.taken[0]!.blob.arrayBuffer());
    expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // the size written in the PNG is the size said
    const view = new DataView(bytes.buffer);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([472, 354]);
  });

  it('copies a drawing: the SVG, with its text as text', async () => {
    const c = clipboard();
    expect(await copyScene(() => scene(), 'drawing', c.deps)).toEqual({ form: 'drawing' });
    expect(c.taken.map((t) => [t.type, t.blob.type])).toEqual([['image/svg+xml', 'image/svg+xml']]);
    const svg = await c.taken[0]!.blob.text();
    expect(svg).toContain('<svg');
    expect(svg).toContain('viewBox="0 0 40 30"');
    expect(svg).toMatch(/<text[^>]*>Control<\/text>/);
  });

  it('makes the picture of a very large page at a lower resolution, so that it can be made', () => {
    expect(copyDpi(174, 230)).toBe(300);
    const dpi = copyDpi(1000, 1000);
    expect(dpi).toBeLessThan(300);
    expect(dpi).toBeGreaterThanOrEqual(72);
    const { width, height } = pictureSizePx(1000, 1000, dpi);
    expect(width * height).toBeLessThanOrEqual(COPY_MAX_PIXELS);
  });

  it('says why when it cannot copy: no clipboard for it here, nothing to copy, the clipboard refuses', async () => {
    let asked = 0;
    const make = () => {
      asked++;
      return scene();
    };
    // a window that can copy pictures but not drawings
    const picturesOnly = clipboard((form) => form === 'picture');
    await expect(copyScene(make, 'drawing', picturesOnly.deps)).rejects.toThrow(cannotCopyMessage('drawing'));
    expect(asked).toBe(0);
    expect(picturesOnly.order).toEqual([]);
    await expect(copyScene(make, 'picture', clipboard(() => false).deps)).rejects.toThrow('This window cannot put a picture on the clipboard. Export it as a file instead.');
    // nothing to copy: the reason given is the one said
    await expect(copyScene(() => 'This graph has no data to copy', 'picture', clipboard().deps)).rejects.toThrow('This graph has no data to copy');
    await expect(copyScene(() => null, 'picture', clipboard().deps)).rejects.toThrow('There is nothing to copy.');
    await expect(copyScene(make, 'picture', clipboard(() => true, 'Document is not focused.').deps)).rejects.toThrow('The clipboard did not take it: Document is not focused.');
  });

  it('says how it went', async () => {
    const said: string[] = [];
    const notify = (m: string) => void said.push(m);
    expect(await copySceneWithNotice(notify, 'figure', 'Figure 1', () => scene(), 'picture', clipboard().deps)).toBe(true);
    expect(await copySceneWithNotice(notify, 'graph', 'Dose response', () => scene(), 'drawing', clipboard().deps)).toBe(true);
    expect(await copySceneWithNotice(notify, 'graph', 'Dose response', () => 'This graph has no data to copy', 'picture', clipboard().deps)).toBe(false);
    expect(said).toEqual([
      'Copied figure "Figure 1" as a picture (472 × 354 px, 300 dpi). Paste it into a slide, a document or a message.',
      'Copied graph "Dose response" as an SVG drawing. In PowerPoint, paste it and choose Convert to Shape to change its parts.',
      'Could not copy: This graph has no data to copy',
    ]);
    expect(copiedMessage('figure', 'Figure 1', { form: 'drawing' })).toContain('SVG drawing');
  });
});
