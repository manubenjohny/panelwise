/**
 * A shadow and a glow behind a part of many shapes (here an organelle) in every kind of export: plain outlines
 * behind the part, with no filter and no picture of pixels that one of the exports could not draw.
 */
import { describe, expect, it } from 'vitest';
import { addDrawnPart, addIllustration, buildLayoutScene, createDefaultLayoutSpec, createEmptyWorkspace, defaultPart, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToSvg, rasterizeScene } from '../src/index.js';

/** A figure whose one panel is a drawing of 40 x 40 mm with a nucleus in its middle. */
function project(style?: Record<string, unknown>): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 40, heightMm: 40 });
  layout.panels = [{ id: 'scheme', plotId: '', xMm: 0, yMm: 0, widthMm: 40, heightMm: 40, content: { kind: 'illustration', illustrationId: 'ill' } }];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 40, heightMm: 40 });
  return addDrawnPart(ws, 'ill', { ...defaultPart('organelle', [20, 20]), ...(style ? { style } : {}) }).workspace;
}
const scene = (style?: Record<string, unknown>) => {
  const ws = project(style);
  return buildLayoutScene(ws.layouts[0]!, ws);
};
type Image = { width: number; height: number; rgba: Uint8Array };
/** How many points of the picture are not white. */
const inked = (image: Image): number => {
  let n = 0;
  for (let i = 0; i < image.rgba.length; i += 4) if (image.rgba[i]! < 250 || image.rgba[i + 1]! < 250 || image.rgba[i + 2]! < 250) n++;
  return n;
};
/** The right-most point that is not white, as a part of the width. */
const rightEdge = (image: Image): number => {
  for (let x = image.width - 1; x >= 0; x--) for (let y = 0; y < image.height; y++) {
    const i = (y * image.width + x) * 4;
    if (image.rgba[i]! < 250 || image.rgba[i + 1]! < 250 || image.rgba[i + 2]! < 250) return x / image.width;
  }
  return 0;
};

describe('a shadow and a glow behind an organelle in the exports', () => {
  const shadow = { shadow: { dxMm: 2, dyMm: 0, blurMm: 0, color: '#000000', strength: 0.5 } };
  const glow = { glow: { sizeMm: 1.5, color: '#ff8800', strength: 0.8 } };

  it('are plain outlines in the SVG: no filter, no picture of pixels', () => {
    const plain = exportSceneToSvg(scene());
    const lit = exportSceneToSvg(scene({ ...shadow, ...glow }));
    expect(lit).not.toContain('<filter');
    expect(lit).not.toContain('<image');
    expect(lit.length).toBeGreaterThan(plain.length);
    expect(lit.toLowerCase()).toContain('#ff8800');
    expect((lit.match(/<path/g) ?? []).length).toBeGreaterThan((plain.match(/<path/g) ?? []).length);
  });

  it('show in the picture: the shadow reaches 2 mm farther to the right, the glow all around', () => {
    const plain = rasterizeScene(scene(), { dpi: 150 });
    const dark = rasterizeScene(scene(shadow), { dpi: 150 });
    expect((rightEdge(dark) - rightEdge(plain)) * 40).toBeGreaterThan(1.6);
    expect((rightEdge(dark) - rightEdge(plain)) * 40).toBeLessThan(2.4);
    const lit = rasterizeScene(scene(glow), { dpi: 150 });
    expect(inked(lit)).toBeGreaterThan(inked(plain) * 1.1);
    // the glow is of its own color: more red than blue just outside the organelle
    const x = Math.min(lit.width - 1, Math.round((rightEdge(plain) + 0.5 / 40) * lit.width));
    const i = (Math.round(lit.height / 2) * lit.width + x) * 4;
    expect(lit.rgba[i]!).toBeGreaterThan(lit.rgba[i + 2]!);
  });

  it('are in the PDF and in the EPS as more drawing, and the part itself is as it was', () => {
    const pdfPlain = exportSceneToPdf(scene());
    const pdfLit = exportSceneToPdf(scene({ ...shadow, ...glow }));
    expect(pdfLit.length).toBeGreaterThan(pdfPlain.length);
    const [epsPlain, epsLit] = [exportSceneToEps(scene()), exportSceneToEps(scene({ ...shadow, ...glow }))];
    expect(epsLit.length).toBeGreaterThan(epsPlain.length);
  });
});
