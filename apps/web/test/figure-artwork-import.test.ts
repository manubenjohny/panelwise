/** Imported drawings come in as their artwork, not the page they were saved on. */
import { describe, expect, it } from 'vitest';
import { cropAlike, importFigureFile } from '../src/store/figureAssets';
import { plotPdf } from './drawings';

const svg = (art: string, w = 216, h = 279) =>
  new File([`<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">${art}</svg>`], 'art.svg', { type: 'image/svg+xml' });
const box = (x: number, y: number, w: number, h: number) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#0b7285"/>`;
const cropOf = (r: Awaited<ReturnType<typeof importFigureFile>>) => (r.content.kind === 'diagram' ? r.content.crop : undefined);

describe('importing a drawing saved on a page', () => {
  it('crops an SVG to its artwork and gives the panel that shape', async () => {
    const r = await importFigureFile(svg(box(20, 30, 60, 30)));
    const c = cropOf(r)!;
    expect(c.left * 216).toBeCloseTo(19.5, 1);
    expect(c.top * 279).toBeCloseTo(29.5, 1);
    expect(r.aspect).toBeCloseTo(31 / 61, 2);
  });

  it('crops a PDF too, and leaves artwork that fills its page alone', async () => {
    expect(cropOf(await importFigureFile(new File([plotPdf('#0b7285') as BlobPart], 'plot.pdf')))).toBeDefined();
    const full = await importFigureFile(svg(box(0, 0, 80, 60), 80, 60));
    expect(cropOf(full)).toBeUndefined();
    expect(full.aspect).toBeCloseTo(0.75, 5);
  });

  it('crops plots with the same page size alike when they are added together', async () => {
    const read = await Promise.all([svg(box(10, 10, 60, 40), 90, 60), svg(box(14, 6, 60, 40), 90, 60), svg(box(20, 30, 60, 30))].map(importFigureFile));
    const [a, b, other] = cropAlike(read);
    expect(cropOf(a)).toEqual(cropOf(b));
    expect(a.aspect).toBe(b.aspect);
    expect(cropOf(a)!.left).toBe(cropOf(read[0])!.left);
    expect(cropOf(a)!.top).toBe(cropOf(read[1])!.top);
    expect(cropOf(other)).toEqual(cropOf(read[2]));
  });
});
