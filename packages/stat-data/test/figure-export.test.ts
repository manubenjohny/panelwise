import { describe, expect, it } from 'vitest';
import { inflateSync } from 'fflate';
import {
  buildLayoutScene,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { encodeRgbaToPng, exportSceneToEps, exportSceneToPdf, exportSceneToPng, exportSceneToSvg, decodePng } from '../src/index.js';

// 4×2 picture: left half pure red, right half pure blue.
function picture(): string {
  const rgba = new Uint8Array(4 * 2 * 4);
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 4; x++) {
      const o = (y * 4 + x) * 4;
      rgba.set(x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], o);
    }
  }
  return Buffer.from(encodeRgbaToPng(4, 2, rgba)).toString('base64');
}

const SVG = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><path d="M10 40 C30 0 70 0 90 40 Z" fill="#2a6f97"/></svg>',
).toString('base64');

function workspace(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Paper' });
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 183, heightMm: 80 });
  layout.alignAxes = true;
  layout.panels = [
    { id: 'g', plotId: 'p', xMm: 4, yMm: 4, widthMm: 80, heightMm: 60 },
    { id: 'img', plotId: '', xMm: 90, yMm: 4, widthMm: 40, heightMm: 20, content: { kind: 'image', assetId: 'pic', fit: 'stretch' } },
    { id: 'dia', plotId: '', xMm: 90, yMm: 30, widthMm: 60, heightMm: 30, content: { kind: 'diagram', assetId: 'svg' } },
  ];
  return {
    ...ws,
    tables: [
      { id: 't', name: 'T', kind: 'column', exclusions: [], columns: [{ id: 'a', name: 'Ctrl', values: [1, 2, 3] }, { id: 'b', name: 'Drug', values: [4, 5, 6] }] },
    ],
    plots: [createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't' })],
    layouts: [layout],
    assets: [
      { id: 'pic', name: 'cells.png', mimeType: 'image/png', widthPx: 4, heightPx: 2, data: picture() },
      { id: 'svg', name: 'schematic.svg', mimeType: 'image/svg+xml', data: SVG },
    ],
  };
}

function pdfContent(pdf: Uint8Array): string {
  const text = Buffer.from(pdf).toString('latin1');
  let out = '';
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const start = m.index + m[0].length;
    const end = text.indexOf('endstream', start);
    const raw = Buffer.from(text.slice(start, end), 'latin1');
    try {
      out += Buffer.from(inflateSync(new Uint8Array(raw))).toString('latin1');
    } catch {
      out += raw.toString('latin1');
    }
  }
  return out;
}

describe('a figure with a graph, a picture and a vector diagram exports everywhere', () => {
  const doc = buildLayoutScene(workspace().layouts[0], workspace());

  it('SVG embeds the picture and inlines the diagram as paths', () => {
    const svg = exportSceneToSvg(doc);
    expect(svg).toContain('data:image/png;base64,');
    expect((svg.match(/<path/g) ?? []).length).toBeGreaterThan(0);
  });

  it('PDF has an image XObject and the diagram as vector path operators', () => {
    const pdf = exportSceneToPdf(doc);
    const text = Buffer.from(pdf).toString('latin1');
    expect(text).toContain('/Subtype /Image');
    const content = pdfContent(pdf);
    expect(content).toMatch(/ c\s/); // Bézier curve from the diagram
    expect(content).toMatch(/\/Im\w*\s+Do|\/I\w*\s+Do/);
  });

  it('EPS draws the picture with the image operator and the diagram with curveto', () => {
    const eps = exportSceneToEps(doc);
    expect(eps).toContain('image');
    expect(eps).toMatch(/curveto|\bc\b/);
  });

  it('PNG shows the picture at its place on the page', () => {
    const png = exportSceneToPng(doc, { dpi: 300 });
    const img = decodePng(png);
    const pxPerMm = img.width / 183;
    const at = (xMm: number, yMm: number) => {
      const o = (Math.round(yMm * pxPerMm) * img.width + Math.round(xMm * pxPerMm)) * 4;
      return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
    };
    // The old 'stretch' fit draws the picture whole at its own proportions (2:1 under the
    // panel letter), so it ends before the panel's right edge.
    const red = at(90 + 5, 4 + 10);
    const blue = at(90 + 25, 4 + 10);
    expect(at(90 + 38, 4 + 10)).toEqual([255, 255, 255]);
    expect(red[0]).toBeGreaterThan(200);
    expect(red[2]).toBeLessThan(60);
    expect(blue[2]).toBeGreaterThan(200);
    expect(blue[0]).toBeLessThan(60);
  });
});
