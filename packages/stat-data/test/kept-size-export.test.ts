/** A drawing that keeps its text and line sizes, and a shaded panel title, in the exported files. */
import { describe, expect, it } from 'vitest';
import {
  VECTOR_DRAWING_MIME,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  parseSvgDiagram,
  type LayoutSpec,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { exportSceneToEps } from '../src/export/eps.js';
import { exportSceneToPdf } from '../src/export/pdf.js';
import { exportSceneToSvg } from '../src/export/svg.js';
import { importPdfAsVectorDrawing } from '../src/index.js';

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="90mm" height="60mm" viewBox="0 0 90 60"><path d="M15 5V48H85" fill="none" stroke="#0b7285" stroke-width="0.6"/>' +
  [20, 40, 60, 80].map((x) => `<path d="M${x} 48V49.5" stroke="#444444" stroke-width="0.3"/><text x="${x}" y="53" font-size="3" font-family="Arial" text-anchor="middle">${x}</text>`).join('') +
  '</svg>';

function figure(width: number): { layout: LayoutSpec; ws: SigCurveWorkspace } {
  const ws = {
    ...createEmptyWorkspace('ws', 'Test'),
    assets: [{ id: 'd-v', name: 'plot', mimeType: VECTOR_DRAWING_MIME, data: btoa(JSON.stringify(parseSvgDiagram(svg).drawing)) }],
  } as SigCurveWorkspace;
  const layout: LayoutSpec = {
    ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 120 }),
    panels: [
      {
        id: 'p',
        plotId: '',
        xMm: 4,
        yMm: 4,
        widthMm: width,
        heightMm: width,
        title: { text: 'Knock-out', fill: '#1B4F72' },
        content: { kind: 'diagram', assetId: 'd', drawingAssetId: 'd-v', fit: 'contain', keepSizes: { scale: 1 } },
      },
    ],
  };
  return { layout, ws };
}

const scene = (width: number) => {
  const { layout, ws } = figure(width);
  return buildLayoutScene(layout, ws, new Map());
};

describe('exporting a drawing that keeps its sizes', () => {
  it('writes the same text and line sizes to PDF for a small and a large panel', async () => {
    const read = async (width: number) => {
      const { drawing } = await importPdfAsVectorDrawing(exportSceneToPdf(scene(width)));
      const unit = drawing.intrinsicWidthMm! / drawing.viewBox.width;
      const found = { text: 0, line: 0, title: false, bar: false };
      const walk = (items: typeof drawing.items, k: number) => {
        for (const i of items) {
          const s = k * Math.sqrt(Math.abs((i.transform?.[0] ?? 1) * (i.transform?.[3] ?? 1) - (i.transform?.[1] ?? 0) * (i.transform?.[2] ?? 0)));
          if (i.type === 'group') walk(i.items, s);
          else if (i.type === 'text' && i.text.trim() === '40') found.text = i.fontSize * s * unit;
          else if (i.type === 'text' && i.text.includes('Knock')) found.title = true;
          else if (i.type === 'path') {
            const c = i.stroke?.paint.type === 'solid' ? i.stroke.paint.color.toLowerCase() : '';
            if (c === '#0b7285') found.line = i.stroke!.width * s * unit;
            if (i.fill?.type === 'solid' && i.fill.color.toLowerCase() === '#1b4f72') found.bar = true;
          }
        }
      };
      walk(drawing.items, 1);
      return found;
    };
    for (const width of [60, 130]) {
      const f = await read(width);
      expect(f.text).toBeCloseTo(3, 1);
      expect(f.line).toBeCloseTo(0.6, 1);
      expect([f.title, f.bar]).toEqual([true, true]);
    }
  });

  it('writes the title and its shading to SVG and EPS', () => {
    const out = exportSceneToSvg(scene(90));
    expect(out).toContain('Knock-out');
    expect(out.toUpperCase()).toContain('#1B4F72');
    const eps = exportSceneToEps(scene(90));
    expect(eps).toContain('Knock-out');
    expect(eps).toMatch(/0\.10[56]\d* 0\.3(09|1)\d* 0\.447\d*/);
  });
});
