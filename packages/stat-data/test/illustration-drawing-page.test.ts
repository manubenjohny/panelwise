/**
 * The drawn parts of an illustration (shapes, labels, arrows, membranes) in the checks, the Source record and
 * the exports of a figure. The structure is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addMolecule,
  attachPart,
  buildLayoutScene,
  changeDrawnPart,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  findIllustration,
  readMoleculeFile,
  resizePart,
  scaleIllustration,
  snapAt,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { buildFigureSourceData, checkFigure, describePanelSource, exportSceneToPdf, exportSceneToSvg, panelSourceLines } from '../src/index.js';
import { pdbText, smallScene } from '../../stat-core/test/support/made-up-structures.js';
import { pdfPageContent } from './audit-fix-pdf-text.js';

/** A figure with one illustration panel: a molecule, a box, a line, a label on the box and a membrane. */
function project(): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 90 });
  layout.panels = [{ id: 'scheme', plotId: '', xMm: 10, yMm: 10, widthMm: 82, heightMm: 64, content: { kind: 'illustration', illustrationId: 'ill' } }];
  let ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: 'ill', name: 'Scheme', widthMm: 80, heightMm: 60 });
  const read = readMoleculeFile({ name: 'made-up.pdb', text: pdbText(smallScene()) });
  ws = addMolecule(ws, 'ill', read, defaultMoleculeParams(read, { widthMm: 30 })).workspace;
  ws = addDrawnPart(ws, 'ill', defaultPart('rect', [15, 15])).workspace;
  ws = addDrawnPart(ws, 'ill', defaultPart('line', [10, 50], [30, 50])).workspace;
  ws = addDrawnPart(ws, 'ill', { ...defaultPart('label', [40, 8]), params: { text: 'Binding site' } }).workspace;
  ws = addDrawnPart(ws, 'ill', { ...defaultPart('membrane', [40, 52]), params: { form: 'sheet', points: [[-30, 0], [0, 0], [30, 0]], thicknessMm: 4, draw: 'band' } }).workspace;
  return attachPart(ws, 'ill', 'part-4', snapAt(ws, findIllustration(ws, 'ill')!, [15, 15], { except: ['part-4'] }));
}
const issues = (ws: SigCurveWorkspace): string[] => checkFigure(ws, 'L').filter((i) => /text|line/.test(i.code)).map((i) => `${i.severity} ${i.code}: ${i.message}`);
/** The sizes of the text and the weights of the lines in the PDF of the figure, in points. */
function inPdf(ws: SigCurveWorkspace): { text: number[]; lines: number[] } {
  const content = pdfPageContent(exportSceneToPdf(buildLayoutScene(ws.layouts[0], ws))).text;
  const numbers = (re: RegExp): number[] => [...new Set([...content.matchAll(re)].map((m) => Math.round(Number(m[1]) * 1000) / 1000))].sort((a, b) => a - b);
  return { text: numbers(/\/\S+ ([\d.]+) Tf/g), lines: numbers(/(?:^|\s)([\d.]+) w(?=\s)/g) };
}

describe('Check Project looks inside a drawing', () => {
  it('has nothing to say about text at 8 pt and lines at 0.5 pt', () => expect(issues(project())).toEqual([]));

  it('flags a 4 pt label', () => {
    const ws = changeDrawnPart(project(), 'ill', 'part-4', { params: { sizePt: 4 } });
    expect(issues(ws)).toEqual(['error text_too_small: Panel a: text at 4 pt']);
    expect(checkFigure(ws, 'L').find((i) => i.code === 'text_too_small')!.detail).toContain('“Binding site”');
  });

  it('flags a 0.1 pt line', () => {
    const ws = changeDrawnPart(project(), 'ill', 'part-3', { style: { strokeWidthPt: 0.1 } });
    expect(issues(ws)).toEqual(['warning line_too_thin: Panel a: lines thinner than 0.25 pt']);
    expect(checkFigure(ws, 'L').find((i) => i.code === 'line_too_thin')!.detail).toContain('the thinnest 0.1 pt');
  });
});

describe('in the exported PDF', () => {
  it('text is 8 pt and the lines have their weights in points', () => {
    const found = inPdf(project());
    expect(found.text).toContain(8);
    expect(found.lines).toContain(0.5);
  });

  it('is the same after a part is resized, the drawing is scaled, or the panel is made larger', () => {
    const before = inPdf(project());
    let ws = resizePart(project(), 'ill', 'part-2', 2.5, 1.5);
    ws = resizePart(ws, 'ill', 'part-5', 1.4, 1);
    expect(inPdf(ws)).toEqual(before);
    const scaled = scaleIllustration(project(), 'ill', 0.75);
    expect(inPdf(scaled).text).toEqual(before.text);
    expect(inPdf(scaled).lines).toEqual(before.lines);
    const roomy = project();
    roomy.layouts[0].panels[0] = { ...roomy.layouts[0].panels[0], widthMm: 120, heightMm: 75 };
    expect(inPdf(roomy)).toEqual(before);
  });

  it('SVG has the label as text and the shapes as paths', () => {
    const svg = exportSceneToSvg(buildLayoutScene(project().layouts[0], project()));
    expect(svg).toContain('Binding site');
    expect(svg).not.toContain('<image');
  });
});

describe('where it came from', () => {
  it('names the molecule and says what was drawn by hand', () => {
    const ws = project();
    const lines = panelSourceLines(describePanelSource(ws, 'L', 'scheme')!).map((l) => `${l.label}: ${l.text}`);
    expect(lines.some((l) => l.includes('made-up.pdb'))).toBe(true);
    expect(lines.some((l) => l.includes('Drawn in Panelwise: 2 shapes, 1 membrane and 1 label.'))).toBe(true);
    expect(JSON.stringify(buildFigureSourceData(ws, 'L').workbook)).toContain('Drawn in Panelwise: 2 shapes, 1 membrane and 1 label.');
  });
});
