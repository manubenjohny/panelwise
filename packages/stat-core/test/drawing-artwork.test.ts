import { describe, expect, it } from 'vitest';
import { drawingAreaShown, drawingArtworkBox, drawingArtworkCrop, drawingArtworkCrops, parseSvgDiagram, type VectorDrawing } from '../src/index.js';

/** A letter-size page (216 × 279 mm), one unit per millimetre. */
const page = (art: string): VectorDrawing =>
  parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" width="216mm" height="279mm" viewBox="0 0 216 279">${art}</svg>`).drawing;
const left = (d: VectorDrawing) => {
  const c = drawingArtworkCrop(d)!;
  const w = d.viewBox.width;
  const h = d.viewBox.height;
  return { x0: c.left * w, y0: c.top * h, x1: w - c.right * w, y1: h - c.bottom * h };
};

describe('the artwork on a page', () => {
  it('is what shows, with a narrow margin, not the page around it', () => {
    const box = left(page('<rect width="216" height="279" fill="#ffffff"/><rect x="20" y="30" width="60" height="40" fill="none" stroke="#000" stroke-width="2"/>'));
    expect(box.x0).toBeCloseTo(18.5, 1);
    expect(box.y0).toBeCloseTo(28.5, 1);
    expect(box.x1).toBeCloseTo(81.5, 1);
    expect(box.y1).toBeCloseTo(71.5, 1);
  });

  it('leaves out white, see-through and clipped-away parts', () => {
    const d = page(
      '<defs><clipPath id="c"><rect x="50" y="50" width="20" height="20"/></clipPath></defs>' +
        '<circle cx="200" cy="260" r="5" fill="#fff"/><circle cx="10" cy="10" r="5" fill="#f00" opacity="0"/><path d="M1 1H200" fill="none"/>' +
        '<g clip-path="url(#c)"><rect x="0" y="0" width="216" height="279" fill="#0b7285"/></g>',
    );
    const a = drawingArtworkBox(d)!;
    expect([a.x, a.y, a.width, a.height].map((v) => Math.round(v * 100) / 100)).toEqual([50, 50, 20, 20]);
  });

  it('follows curves and moved groups, not their control points', () => {
    const a = drawingArtworkBox(page('<g transform="translate(100 100) scale(2)"><path d="M0 0C0 20 20 20 20 0Z" fill="#000"/></g>'))!;
    expect(a.x).toBeCloseTo(100, 5);
    expect(a.width).toBeCloseTo(40, 5);
    expect(a.height).toBeCloseTo(30, 5);
  });

  it('gives text room on every side, turned text too', () => {
    const box = left(page('<text x="50" y="100" font-size="10" font-family="Arial">Wild type</text>'));
    expect(box.x0).toBeLessThan(49.5);
    expect(box.x1).toBeGreaterThan(50 + 42);
    expect(box.y0).toBeLessThan(92);
    expect(box.y1).toBeGreaterThan(102.2);
    const turned = drawingArtworkBox(page('<text transform="translate(50 100) rotate(-90)" font-size="10">Current (pA)</text>'))!;
    expect(turned.height).toBeGreaterThan(2.5 * turned.width);
    expect(turned.y + turned.height).toBeCloseTo(101, 0);
  });

  it('is not cropped when it fills the page, is empty, or is all white', () => {
    expect(drawingArtworkCrop(page('<rect x="1" y="1" width="214" height="277" fill="#ddd"/>'))).toBeNull();
    expect(drawingArtworkCrop(page(''))).toBeNull();
    expect(drawingArtworkCrop(page('<rect x="50" y="50" width="20" height="20" fill="#fff"/>'))).toBeNull();
  });

  it('a dot on a page keeps a crop that can be drawn, with the dot in it', () => {
    const d = page('<circle cx="150" cy="200" r="1" fill="#000"/>');
    const c = drawingArtworkCrop(d)!;
    expect(c.left + c.right).toBeLessThanOrEqual(0.95);
    const box = left(d);
    expect(box.x0).toBeLessThan(149);
    expect(box.x1).toBeGreaterThan(151);
    expect(box.y0).toBeLessThan(199);
    expect(box.y1).toBeGreaterThan(201);
  });

  it('knows what a panel shows', () => {
    const d = page('<rect x="20" y="30" width="60" height="40" fill="#000"/>');
    const c = drawingArtworkCrop(d)!;
    expect(drawingAreaShown(d, undefined)).toBe('page');
    expect(drawingAreaShown(d, { left: 0, top: 0, right: 0, bottom: 0 })).toBe('page');
    expect(drawingAreaShown(d, c)).toBe('artwork');
    expect(drawingAreaShown(d, { ...c, left: c.left + 0.05 })).toBe('custom');
  });

  it('plots made on pages of the same size are cropped alike; others on their own', () => {
    const a = page('<rect x="20" y="30" width="60" height="40" fill="#000"/>');
    const b = page('<rect x="10" y="40" width="80" height="50" fill="#000"/>');
    const small = parseSvgDiagram('<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60"><rect x="30" y="20" width="20" height="20" fill="#000"/></svg>').drawing;
    const [ca, cs, cb] = drawingArtworkCrops([a, small, b]);
    expect(ca).toEqual(cb);
    expect(ca!.left).toBe(drawingArtworkCrop(b)!.left);
    expect(ca!.top).toBe(drawingArtworkCrop(a)!.top);
    expect(ca!.bottom).toBe(drawingArtworkCrop(b)!.bottom);
    expect(cs).toEqual(drawingArtworkCrop(small));
  });
});
