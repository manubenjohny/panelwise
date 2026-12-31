/**
 * A slanted fill and a round fill in every kind of export. The picture (PNG, TIFF, JPEG) used to show such a
 * fill as one mean color; it now takes the color point by point.
 */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, buildLayoutScene, createDefaultLayoutSpec, createEmptyWorkspace, defaultPart, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToSvg, rasterizeScene } from '../src/index.js';

/** A figure whose one panel is a drawing of 40 x 40 mm with a square of 20 x 20 mm in its middle. */
function project(style: Record<string, unknown>, shape: 'rect' | 'ellipse' = 'rect'): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 40, heightMm: 40 });
  layout.panels = [{ id: 'scheme', plotId: '', xMm: 0, yMm: 0, widthMm: 40, heightMm: 40, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 40, heightMm: 40 });
  return addDrawnPart(ws, 'ill', { ...defaultPart(shape, [20, 20]), params: { shape, widthMm: 20, heightMm: 20 }, style: { stroke: 'none', ...style } }).workspace;
}
const scene = (style: Record<string, unknown>, shape: 'rect' | 'ellipse' = 'rect') => {
  const ws = project(style, shape);
  return buildLayoutScene(ws.layouts[0]!, ws);
};
interface Picture {
  width: number;
  height: number;
  rgba: Uint8Array;
}
const colorAt = (image: Picture, xMm: number, yMm: number): number[] => {
  const [x, y] = [Math.round((xMm / 40) * image.width), Math.round((yMm / 40) * image.height)];
  const i = (y * image.width + x) * 4;
  return [image.rgba[i]!, image.rgba[i + 1]!, image.rgba[i + 2]!];
};
/** Where the drawn shape begins and ends down the middle of the picture, mm: the panel puts the drawing a little lower than its own top. */
function span(image: Picture): [number, number] {
  const x = Math.round(image.width / 2);
  let [top, bottom] = [-1, -1];
  for (let y = 0; y < image.height; y++) {
    const i = (y * image.width + x) * 4;
    if (image.rgba[i]! < 250 || image.rgba[i + 1]! < 250 || image.rgba[i + 2]! < 250) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  return [(top / image.height) * 40, ((bottom + 1) / image.height) * 40];
}
const two = { fill: '#ff0000', fillTo: '#0000ff' };

describe('a slanted fill in the exports', () => {
  const slanted = { ...two, fillAngleDeg: 45 };

  it('runs from one corner of the shape to the opposite one in the picture', () => {
    const image = rasterizeScene(scene(slanted), { dpi: 150 });
    const [t, b] = span(image);
    expect(b - t).toBeCloseTo(20, 0);
    const [first, last] = [colorAt(image, 11.5, t + 1.5), colorAt(image, 28.5, b - 1.5)];
    // the corner the fill starts from is the first color, the one it runs to the second
    expect(first[0]).toBeGreaterThan(215);
    expect(first[2]).toBeLessThan(40);
    expect(last[2]).toBeGreaterThan(215);
    expect(last[0]).toBeLessThan(40);
    // the two other corners lie halfway: as much of one color as of the other
    for (const corner of [colorAt(image, 28.5, t + 1.5), colorAt(image, 11.5, b - 1.5)]) {
      expect(Math.abs(corner[0]! - corner[2]!)).toBeLessThan(12);
      expect(corner[0]).toBeGreaterThan(100);
      expect(corner[0]).toBeLessThan(155);
    }
    // along a line across the direction the color stays the same
    expect(colorAt(image, 17, (t + b) / 2 + 3)).toEqual(colorAt(image, 23, (t + b) / 2 - 3));
  });

  it('is a gradient in the SVG, the PDF and the EPS', () => {
    const svg = exportSceneToSvg(scene(slanted));
    expect(svg).toContain('<linearGradient');
    expect(new TextDecoder('latin1').decode(exportSceneToPdf(scene(slanted)))).toMatch(/\/ShadingType\s*2/);
    expect(exportSceneToEps(scene(slanted))).not.toEqual(exportSceneToEps(scene({ ...two, fillAngleDeg: 90 })));
  });
});

describe('a round fill in the exports', () => {
  const round = { ...two, fillKind: 'radial' };

  it('is the first color in the middle of the shape and the second at its edge in the picture', () => {
    const image = rasterizeScene(scene(round, 'ellipse'), { dpi: 150 });
    const [t, b] = span(image);
    const mid = (t + b) / 2;
    const middle = colorAt(image, 20, mid);
    expect(middle[0]).toBeGreaterThan(235);
    expect(middle[2]).toBeLessThan(20);
    for (const edge of [colorAt(image, 20, t + 0.6), colorAt(image, 20, b - 0.6), colorAt(image, 10.6, mid), colorAt(image, 29.4, mid)]) {
      expect(edge[2]).toBeGreaterThan(215);
      expect(edge[0]).toBeLessThan(40);
    }
    // the same distance from the middle, whichever way: the same color
    const [right, down] = [colorAt(image, 25, mid), colorAt(image, 20, mid + 5)];
    expect(Math.abs(right[0]! - down[0]!)).toBeLessThan(6);
    expect(Math.abs(right[0]! - 128)).toBeLessThan(14);
  });

  it('is a round gradient in the SVG and the PDF, and in the EPS too', () => {
    expect(exportSceneToSvg(scene(round))).toContain('<radialGradient');
    expect(new TextDecoder('latin1').decode(exportSceneToPdf(scene(round)))).toMatch(/\/ShadingType\s*3/);
    expect(exportSceneToEps(scene(round))).not.toEqual(exportSceneToEps(scene(two)));
  });

  it('shows a third color between the two', () => {
    const image = rasterizeScene(scene({ ...round, fillVia: '#00ff00' }, 'ellipse'), { dpi: 150 });
    const [t, b] = span(image);
    const half = colorAt(image, 25, (t + b) / 2);
    expect(half[1]).toBeGreaterThan(215);
    expect(half[0]).toBeLessThan(45);
    expect(half[2]).toBeLessThan(45);
  });
});
