/**
 * A shape with a fill of two colors, a shadow and a glow, in every kind of export: the page, the PDF, the EPS
 * and the picture all show them, with no filter that one of them could not draw.
 */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, buildLayoutScene, createDefaultLayoutSpec, createEmptyWorkspace, defaultPart, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToSvg, rasterizeScene } from '../src/index.js';

/** A figure whose one panel is a drawing of 40 x 40 mm with a rectangle of 20 x 20 mm in its middle. */
function project(style: Record<string, unknown>): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 40, heightMm: 40 });
  layout.panels = [{ id: 'scheme', plotId: '', xMm: 0, yMm: 0, widthMm: 40, heightMm: 40, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 40, heightMm: 40 });
  return addDrawnPart(ws, 'ill', { ...defaultPart('rect', [20, 20]), params: { shape: 'rect', widthMm: 20, heightMm: 20 }, style: { stroke: 'none', ...style } }).workspace;
}
const scene = (style: Record<string, unknown>) => {
  const ws = project(style);
  return buildLayoutScene(ws.layouts[0]!, ws);
};
/** The color of the picture at a place of the figure, mm. */
function colorAt(image: { width: number; height: number; rgba: Uint8Array }, xMm: number, yMm: number): number[] {
  const [x, y] = [Math.round((xMm / 40) * image.width), Math.round((yMm / 40) * image.height)];
  const i = (y * image.width + x) * 4;
  return [image.rgba[i]!, image.rgba[i + 1]!, image.rgba[i + 2]!];
}

/** Where the drawn shape begins and ends down the middle of the picture, mm. The panel puts the drawing a little lower than its own top. */
function span(image: { width: number; height: number; rgba: Uint8Array }): [number, number] {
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

describe('a fill of two colors in the exports', () => {
  const two = { fill: '#ff0000', fillTo: '#0000ff' };

  it('is a gradient of the two colors in the SVG and in the PDF', () => {
    const svg = exportSceneToSvg(scene(two));
    expect(svg).toContain('<linearGradient');
    expect(svg.toLowerCase()).toContain('#ff0000');
    expect(svg.toLowerCase()).toContain('#0000ff');
    const pdf = new TextDecoder('latin1').decode(exportSceneToPdf(scene(two)));
    expect(pdf).toMatch(/\/ShadingType\s*2/);
  });

  it('runs from the first color at the top to the second at the bottom in the picture, and across when told to', () => {
    const down = rasterizeScene(scene(two), { dpi: 150 });
    const [t, b] = span(down);
    expect(b - t).toBeCloseTo(20, 0);
    const [top, bottom] = [colorAt(down, 20, t + 1.5), colorAt(down, 20, b - 1.5)];
    expect(top[0]).toBeGreaterThan(200);
    expect(top[2]).toBeLessThan(60);
    expect(bottom[2]).toBeGreaterThan(200);
    expect(bottom[0]).toBeLessThan(60);
    // the same height, left and right: the same color
    expect(colorAt(down, 12, (t + b) / 2)).toEqual(colorAt(down, 28, (t + b) / 2));
    const right = rasterizeScene(scene({ ...two, fillRun: 'right' }), { dpi: 150 });
    expect(colorAt(right, 11.5, (t + b) / 2)[0]).toBeGreaterThan(200);
    expect(colorAt(right, 28.5, (t + b) / 2)[2]).toBeGreaterThan(200);
  });

  it('is in the EPS too', () => {
    const one = exportSceneToEps(scene({ fill: '#ff0000' }));
    const eps = exportSceneToEps(scene(two));
    expect(eps).not.toEqual(one);
    expect(eps.length).toBeGreaterThan(one.length);
  });
});

describe('a shadow and a glow in the exports', () => {
  // where a shape of one dark color lies in the picture
  const [t, b] = span(rasterizeScene(scene({ fill: '#000000' }), { dpi: 150 }));

  it('darkens the paper beside the shape in the picture, more near the shape than far from it', () => {
    const plain = rasterizeScene(scene({ fill: '#ffffff' }), { dpi: 150 });
    const shadowed = rasterizeScene(scene({ fill: '#ffffff', shadow: { dxMm: 2, dyMm: 2, blurMm: 2, color: '#000000', strength: 0.6 } }), { dpi: 150 });
    // below the shape, where the shadow falls
    expect(colorAt(plain, 20, b + 1)).toEqual([255, 255, 255]);
    const near = colorAt(shadowed, 20, b + 1)[0]!;
    const far = colorAt(shadowed, 20, b + 3.5)[0]!;
    expect(near).toBeLessThan(200);
    expect(far).toBeGreaterThan(near);
    expect(far).toBeLessThan(255);
    // above the shape there is none
    expect(colorAt(shadowed, 20, t - 2)).toEqual([255, 255, 255]);
    // the shape itself is as it was
    expect(colorAt(shadowed, 20, (t + b) / 2)).toEqual([255, 255, 255]);
  });

  it('tints the paper around the shape with the color of the glow', () => {
    const glowing = rasterizeScene(scene({ fill: '#ffffff', glow: { sizeMm: 2, color: '#ff0000', strength: 0.8 } }), { dpi: 150 });
    const [r, g, bl] = colorAt(glowing, 20, t - 0.5);
    expect(r).toBeGreaterThan(g! + 40);
    expect(g).toBe(bl);
    expect(colorAt(glowing, 20, t - 4)).toEqual([255, 255, 255]);
  });

  it('is plain outlines in the SVG and the PDF: no filter, nothing turned into a picture', () => {
    const style = { fill: '#ffffff', shadow: { dxMm: 1, dyMm: 1, blurMm: 1, color: '#000000', strength: 0.4 }, glow: { sizeMm: 1, color: '#ffcc33', strength: 0.6 } };
    const svg = exportSceneToSvg(scene(style));
    expect(svg).not.toContain('<filter');
    expect(svg).not.toContain('<image');
    expect(svg.toLowerCase()).toContain('#ffcc33');
    const pdf = new TextDecoder('latin1').decode(exportSceneToPdf(scene(style)));
    expect(pdf).not.toContain('/Subtype /Image');
  });
});
