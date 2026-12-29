/**
 * Pieces of a drawing changed on the figure page (other words, another line, a piece moved or
 * taken out) are in every exported file as they are on the page. The drawing is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  VECTOR_DRAWING_MIME,
  buildLayoutScene,
  changeDrawingPieces,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  describeDrawingPieces,
  drawingPieceScale,
  moveDrawingPieces,
  parseSvgDiagram,
  resolveDiagramDrawing,
  type DiagramPanelContent,
  type DrawingPieceEdit,
  type LayoutSpec,
  type SigCurveWorkspace,
  type VectorItem,
} from '@sigcurve/stat-core';
import { exportSceneToEps } from '../src/export/eps.js';
import { exportSceneToPdf } from '../src/export/pdf.js';
import { rasterizeScene } from '../src/export/raster.js';
import { exportSceneToSvg } from '../src/export/svg.js';
import { importPdfAsVectorDrawing } from '../src/index.js';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60"><path d="M15 5V48H85" fill="none" stroke="#0b7285" stroke-width="0.6"/>' +
  '<path d="M20 40L80 12" fill="none" stroke="#c2185b" stroke-width="0.4"/>' +
  '<path d="M30 20h8v8h-8z" fill="#f08c00"/>' +
  '<text x="50" y="56" font-size="3" font-family="Arial" text-anchor="middle">Time (s)</text>' +
  '<text x="60" y="10" font-size="3" font-family="Arial">Draft only</text>' +
  '</svg>';

const base: DiagramPanelContent = { kind: 'diagram', assetId: 'd', drawingAssetId: 'd-v', fit: 'contain' };

function figure(edits?: DrawingPieceEdit[]): { layout: LayoutSpec; ws: SigCurveWorkspace } {
  const ws = {
    ...createEmptyWorkspace('ws', 'Test'),
    assets: [{ id: 'd-v', name: 'plot', mimeType: VECTOR_DRAWING_MIME, data: btoa(JSON.stringify(parseSvgDiagram(svg).drawing)) }],
  } as SigCurveWorkspace;
  const layout: LayoutSpec = {
    ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 120, heightMm: 80 }),
    panels: [{ id: 'p', plotId: '', xMm: 10, yMm: 8, widthMm: 90, heightMm: 60, content: { ...base, ...(edits ? { edits } : {}) } }],
  };
  return { layout, ws };
}

/** The pieces of the drawing by what they are, to make edits for them. */
function pieces() {
  const { layout, ws } = figure();
  const all: { piece: string; item: VectorItem }[] = [];
  const walk = (items: readonly VectorItem[]) => {
    for (const i of items) {
      if (i.type === 'group') walk(i.items);
      else if (i.piece) all.push({ piece: i.piece, item: i });
    }
  };
  walk(resolveDiagramDrawing(ws, base)!.items);
  const ref = (pick: (i: VectorItem) => boolean) => describeDrawingPieces(layout, layout.panels[0], ws, [all.find((p) => pick(p.item))!.piece]).map((i) => ({ piece: i.piece, was: i.was }));
  const stroked = (color: string) => (i: VectorItem) => i.type === 'path' && i.stroke?.paint.type === 'solid' && i.stroke.paint.color.toLowerCase() === color;
  return {
    layout,
    ws,
    label: ref((i) => i.type === 'text' && i.text === 'Time (s)'),
    note: ref((i) => i.type === 'text' && i.text === 'Draft only'),
    curve: ref(stroked('#c2185b')),
    square: ref((i) => i.type === 'path' && i.fill?.type === 'solid' && i.fill.color.toLowerCase() === '#f08c00'),
  };
}

/** The figure with: the label reworded and bold, the curve green, thick and dashed, the square 20 mm right and 6 mm down, the note taken out. */
function edited() {
  const p = pieces();
  const per = drawingPieceScale(p.layout, p.layout.panels[0], p.ws);
  let edits = changeDrawingPieces(undefined, p.label, { text: 'Time after the pulse (ms)', bold: true });
  edits = changeDrawingPieces(edits, p.curve, { stroke: '#2b8a3e', strokeWidth: 0.9 / per.x, dash: 'dashed' });
  edits = moveDrawingPieces(edits, p.square, 20 / per.x, 6 / per.y);
  edits = changeDrawingPieces(edits, p.note, { hidden: true });
  const { layout, ws } = figure(edits);
  return { scene: buildLayoutScene(layout, ws, new Map()), plain: buildLayoutScene(p.layout, p.ws, new Map()) };
}

/** What a PDF has in it: its words, and where the orange square and the curve are (mm). */
async function readPdf(bytes: Uint8Array) {
  const { drawing } = await importPdfAsVectorDrawing(bytes);
  const unit = drawing.intrinsicWidthMm! / drawing.viewBox.width;
  const found = { words: [] as string[], bold: false, square: null as { x: number; y: number } | null, curve: null as { color: string; width: number; dashed: boolean } | null };
  type M = [number, number, number, number, number, number];
  const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  const walk = (items: typeof drawing.items, at: M) => {
    for (const i of items) {
      const m = i.transform ? mul(at, i.transform as M) : at;
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      if (i.type === 'group') walk(i.items, m);
      else if (i.type === 'text') {
        found.words.push(i.text.trim());
        if (i.text.includes('pulse') && (i.fontWeight === 'bold' || /bold/i.test(i.fontFamily ?? ''))) found.bold = true;
      } else if (i.type === 'path') {
        const first = i.commands.find((c) => c.op === 'M') as { x: number; y: number } | undefined;
        if (i.fill?.type === 'solid' && i.fill.color.toLowerCase() === '#f08c00' && first) {
          const xs = i.commands.flatMap((c) => ('x' in c ? [m[0] * c.x + m[2] * c.y + m[4]] : []));
          const ys = i.commands.flatMap((c) => ('x' in c ? [m[1] * c.x + m[3] * c.y + m[5]] : []));
          found.square = { x: Math.min(...xs) * unit, y: Math.min(...ys) * unit };
        }
        const c = i.stroke?.paint.type === 'solid' ? i.stroke.paint.color.toLowerCase() : '';
        if (c === '#2b8a3e' || c === '#c2185b') found.curve = { color: c, width: i.stroke!.width * k * unit, dashed: (i.stroke!.dash ?? []).some((d) => d > 0) };
      }
    }
  };
  walk(drawing.items, [1, 0, 0, 1, 0, 0]);
  return found;
}

describe('exporting a drawing whose pieces were changed', () => {
  it('writes the changes to PDF: words, weight, line, dashes, the moved piece where it was put, and not the piece taken out', async () => {
    const { scene, plain } = edited();
    const before = await readPdf(exportSceneToPdf(plain));
    const after = await readPdf(exportSceneToPdf(scene));
    expect(before.words.join(' ')).toContain('Time (s)');
    expect(before.words.join(' ')).toContain('Draft only');
    expect(before.curve).toMatchObject({ color: '#c2185b', dashed: false });
    expect(after.words.join(' ')).toContain('Time after the pulse (ms)');
    expect(after.words.join(' ')).not.toContain('Time (s)');
    expect(after.words.join(' ')).not.toContain('Draft only');
    expect(after.bold).toBe(true);
    expect(after.curve).toMatchObject({ color: '#2b8a3e', dashed: true });
    expect(after.curve!.width).toBeCloseTo(0.9, 1);
    expect(after.square!.x - before.square!.x).toBeCloseTo(20, 1);
    expect(after.square!.y - before.square!.y).toBeCloseTo(6, 1);
  });

  it('writes them to SVG and EPS', () => {
    const { scene } = edited();
    const out = exportSceneToSvg(scene);
    expect(out).toContain('Time after the pulse (ms)');
    expect(out).not.toContain('Draft only');
    expect(out.toLowerCase()).toContain('stroke="#2b8a3e"');
    expect(out).toContain('stroke-dasharray');
    expect(out).not.toContain('data-piece');
    const eps = exportSceneToEps(scene);
    expect(eps).toContain('Time after the pulse \\(ms\\)');
    expect(eps).not.toContain('Draft only');
    // The curve's green, and a dash pattern that is not the empty one.
    expect(eps).toMatch(/0\.16[89]\d* 0\.54[01]\d* 0\.24[23]\d*/);
    expect(eps).toMatch(/\[\d[\d. ]*\] [\d.]+ setdash/);
  });

  it('draws them in a picture: the square is where it was put, the note is gone, the curve is green', () => {
    const { scene, plain } = edited();
    const dpi = 254; // 10 pixels a millimetre
    const a = rasterizeScene(plain, { dpi, supersample: 1 });
    const b = rasterizeScene(scene, { dpi, supersample: 1 });
    const px = (img: typeof a, xMm: number, yMm: number) => {
      const o = (Math.round(yMm * 10) * img.width + Math.round(xMm * 10)) * 4;
      return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
    };
    const orange = (c: number[]) => c[0] > 200 && c[1] > 100 && c[1] < 180 && c[2] < 60;
    const count = (img: typeof a, is: (r: number, g: number, bl: number) => boolean) => {
      let n = 0;
      for (let o = 0; o < img.rgba.length; o += 4) if (is(img.rgba[o], img.rgba[o + 1], img.rgba[o + 2])) n++;
      return n;
    };
    // The square, 8 × 8 mm at (30, 20) of the drawing, with the panel at (10, 8) on the page.
    expect(orange(px(a, 10 + 34, 8 + 24))).toBe(true);
    expect(orange(px(b, 10 + 34, 8 + 24))).toBe(false);
    expect(orange(px(b, 10 + 34 + 20, 8 + 24 + 6))).toBe(true);
    const pink = (r: number, g: number, bl: number) => r > 170 && g < 80 && bl > 60 && bl < 130;
    const green = (r: number, g: number, bl: number) => r < 80 && g > 110 && g < 170 && bl < 90;
    expect(count(a, pink)).toBeGreaterThan(100);
    expect(count(a, green)).toBe(0);
    expect(count(b, pink)).toBe(0);
    expect(count(b, green)).toBeGreaterThan(100);
  });
});
