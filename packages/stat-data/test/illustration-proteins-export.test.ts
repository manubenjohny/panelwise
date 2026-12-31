/**
 * A ready protein shape with modifications on it in every kind of export: outlines and text, with no filter
 * and no picture of pixels, so that it stays sharp at any size and can be edited in another program.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultPart,
  PROTEIN_DEFAULTS,
  PTM_DEFAULTS,
  sitInMembrane,
  withProteinKind,
  type ProteinPart,
  type PtmKind,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { exportSceneToEps, exportSceneToPdf, exportSceneToSvg, rasterizeScene } from '../src/index.js';

/** A figure whose one panel is a drawing of 60 x 40 mm: a receptor in a membrane, with the marks that are asked for. */
function project(marks: readonly PtmKind[] = [], site?: string): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 60, heightMm: 40 });
  layout.panels = [{ id: 'scheme', plotId: '', xMm: 0, yMm: 0, widthMm: 60, heightMm: 40, content: { kind: 'illustration', illustrationId: 'ill' } }];
  let ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 40 });
  const membrane = addDrawnPart(ws, 'ill', defaultPart('membrane', [5, 20], [55, 20]));
  const first = defaultPart('protein', [30, 20]) as ProteinPart;
  const receptor = addDrawnPart(membrane.workspace, 'ill', withProteinKind({ ...first, name: first.name ?? '' }, 'gpcr'));
  ws = sitInMembrane(receptor.workspace, 'ill', receptor.partId, membrane.partId);
  marks.forEach((kind, i) => {
    ws = addPtm(ws, 'ill', receptor.partId, kind, i === 0 && site ? { site } : {}).workspace;
  });
  return ws;
}
const scene = (marks: readonly PtmKind[] = [], site?: string) => {
  const ws = project(marks, site);
  return buildLayoutScene(ws.layouts[0]!, ws);
};
type Image = { width: number; height: number; rgba: Uint8Array };
/** How many points of the picture are nearly of one color. */
const ofColor = (image: Image, hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  let n = 0;
  for (let i = 0; i < image.rgba.length; i += 4) if (Math.abs(image.rgba[i]! - r!) < 12 && Math.abs(image.rgba[i + 1]! - g!) < 12 && Math.abs(image.rgba[i + 2]! - b!) < 12) n++;
  return n;
};

describe('a protein shape and its modifications in the exports', () => {
  const marks: PtmKind[] = ['phosphate', 'ubiquitin', 'palmitoyl', 'n-glycan'];

  it('are outlines and text in the SVG: no filter, no picture of pixels', () => {
    const plain = exportSceneToSvg(scene());
    const marked = exportSceneToSvg(scene(marks, 'S345'));
    for (const svg of [plain, marked]) {
      expect(svg).not.toContain('<filter');
      expect(svg).not.toContain('<image');
    }
    expect(plain.toLowerCase()).toContain(PROTEIN_DEFAULTS.gpcr.color);
    expect(marked.toLowerCase()).toContain(PTM_DEFAULTS.phosphate.color);
    expect(marked.toLowerCase()).toContain(PTM_DEFAULTS.ubiquitin.color);
    // the letters and the site are text, not outlines of letters
    expect(marked).toMatch(/<text[^>]*>P<\/text>/);
    expect(marked).toMatch(/<text[^>]*>Ub<\/text>/);
    expect(marked).toMatch(/<text[^>]*>S345<\/text>/);
    expect(plain).not.toMatch(/<text[^>]*>P<\/text>/);
    expect((marked.match(/<path/g) ?? []).length).toBeGreaterThan((plain.match(/<path/g) ?? []).length);
  });

  it('show in the picture in their own colors', () => {
    const plain = rasterizeScene(scene(), { dpi: 200 });
    const marked = rasterizeScene(scene(marks), { dpi: 200 });
    expect(ofColor(plain, PROTEIN_DEFAULTS.gpcr.color)).toBeGreaterThan(400);
    expect(ofColor(plain, PTM_DEFAULTS.phosphate.color)).toBe(0);
    expect(ofColor(marked, PTM_DEFAULTS.phosphate.color)).toBeGreaterThan(80);
    expect(ofColor(marked, PTM_DEFAULTS.ubiquitin.color)).toBeGreaterThan(80);
    // the receptor itself is as it was
    expect(Math.abs(ofColor(marked, PROTEIN_DEFAULTS.gpcr.color) - ofColor(plain, PROTEIN_DEFAULTS.gpcr.color))).toBeLessThan(0.1 * ofColor(plain, PROTEIN_DEFAULTS.gpcr.color));
  });

  it('are in the PDF and in the EPS as more drawing', () => {
    expect(exportSceneToPdf(scene(marks)).length).toBeGreaterThan(exportSceneToPdf(scene()).length);
    expect(exportSceneToEps(scene(marks)).length).toBeGreaterThan(exportSceneToEps(scene()).length);
    expect(exportSceneToEps(scene(marks, 'S345'))).toContain('S345');
  });
});
