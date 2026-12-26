import { describe, expect, it } from 'vitest';
import {
  VECTOR_DRAWING_MIME,
  addFigurePictures,
  applyLayoutTemplate,
  buildDiagramPanelScene,
  createDefaultLayoutSpec,
  figurePanelContentRect,
  gridLayoutTemplate,
  isAtOriginalSize,
  originalPanelSizeMm,
  panelDrawingScale,
  parseSvgDiagram,
  setPanelToOriginalSize,
  type LayoutPanel,
  type LayoutPanelContent,
  type LayoutSpec,
  type NewFigurePicture,
  type WorkspaceAsset,
} from '../src/index.js';

/** A made-up plot whose axes box is exactly 40 × 30 mm on a page of the given size. */
function plotSvg(wMm: number, hMm: number): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${wMm}mm" height="${hMm}mm" viewBox="0 0 ${wMm} ${hMm}"><rect x="8" y="4" width="40" height="30" fill="none" stroke="#000"/></svg>`;
}

function drawing(id: string, svg: string): WorkspaceAsset[] {
  const json = JSON.stringify(parseSvgDiagram(svg).drawing);
  return [
    { id, name: `${id}.svg`, mimeType: 'image/svg+xml', data: btoa(svg) },
    { id: `${id}-v`, name: `${id} (vector)`, mimeType: VECTOR_DRAWING_MIME, data: btoa(json) },
  ];
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const WS = {
  assets: [
    ...drawing('plot', plotSvg(60, 45)),
    ...drawing('wide', plotSvg(300, 60)),
    ...drawing('nosize', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100"/></svg>'),
    ...drawing('icon', plotSvg(6, 6)),
    { id: 'cell', name: 'cell.png', mimeType: 'image/png', widthPx: 400, heightPx: 400, data: PNG },
  ] as WorkspaceAsset[],
};

const dia = (id: string, asset = 'plot', aspect = 0.75): NewFigurePicture => ({
  id,
  aspect,
  content: { kind: 'diagram', assetId: asset, drawingAssetId: `${asset}-v`, fit: 'contain' } as LayoutPanelContent,
});
const img = (id: string): NewFigurePicture => ({ id, aspect: 1, content: { kind: 'image', assetId: 'cell', fit: 'contain' } });
const graph = (id: string, x: number, y: number, w: number, h: number): LayoutPanel => ({ id, plotId: `plot-${id}`, xMm: x, yMm: y, widthMm: w, heightMm: h });

function page(panels: LayoutPanel[] = [], patch: Partial<LayoutSpec> = {}): LayoutSpec {
  return { ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 120 }), panels, ...patch };
}
const byId = (l: LayoutSpec, id: string) => l.panels.find((p) => p.id === id)!;

/** Every pair of panels that overlaps. */
function overlaps(l: LayoutSpec): string[] {
  const out: string[] = [];
  const ps = l.panels.filter((p) => !p.unplaced);
  ps.forEach((a, i) =>
    ps.slice(i + 1).forEach((b) => {
      const w = Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
      const h = Math.min(a.yMm + a.heightMm, b.yMm + b.heightMm) - Math.max(a.yMm, b.yMm);
      if (w > 0.05 && h > 0.05) out.push(`${a.id}/${b.id}`);
    }),
  );
  return out;
}

function onPage(l: LayoutSpec): boolean {
  return l.panels.every((p) => p.xMm >= -0.01 && p.yMm >= -0.01 && p.xMm + p.widthMm <= l.widthMm + 0.05 && p.yMm + p.heightMm <= l.heightMm + 0.05);
}

/** Width of the drawn 40 × 30 mm axes box on the page. */
function drawnAxesMm(l: LayoutSpec, id: string, assetW: number): { w: number; h: number } {
  const p = byId(l, id);
  const r = figurePanelContentRect(l, p);
  const scene = buildDiagramPanelScene(WS, id, p.content as Extract<LayoutPanelContent, { kind: 'diagram' }>, r.w, r.h);
  const node = scene.layers.flatMap((x) => x.nodes).find((n) => n.kind === 'vector') as unknown as { width: number };
  const k = node.width / assetW;
  return { w: 40 * k, h: 30 * k };
}

describe('drawings at their original size', () => {
  it('draws a 60 × 45 mm plot so its 4 × 3 cm axes are 4 × 3 cm on the page', () => {
    const l = addFigurePictures(page(), [dia('a')], WS);
    const axes = drawnAxesMm(l, 'a', 60);
    expect(axes.w).toBeCloseTo(40, 2);
    expect(axes.h).toBeCloseTo(30, 2);
    expect(isAtOriginalSize(l, byId(l, 'a'), WS)).toBe(true);
    // The strip for the panel letter is on top of the drawing's own height.
    expect(byId(l, 'a').heightMm).toBeGreaterThan(45);
  });

  it('keeps the size when more panels are added, and moves nothing', () => {
    const one = addFigurePictures(page([graph('g', 4, 4, 80, 60)]), [dia('a')], WS);
    expect(byId(one, 'g')).toEqual(graph('g', 4, 4, 80, 60));
    const two = addFigurePictures(one, [img('b')], WS);
    expect(byId(two, 'a')).toEqual(byId(one, 'a'));
    expect(byId(two, 'g')).toEqual(byId(one, 'g'));
    expect(overlaps(two)).toEqual([]);
    expect(onPage(two)).toBe(true);
  });

  it('scales a drawing wider than the page to fit, and enlarges an icon or a drawing with no size', () => {
    for (const asset of ['wide', 'nosize', 'icon']) {
      const l = addFigurePictures(page([], { keepBoxy: false }), [dia('a', asset)], WS);
      expect(isAtOriginalSize(l, byId(l, 'a'), WS), asset).toBe(false);
      expect(byId(l, 'a').widthMm, asset).toBeGreaterThanOrEqual(30);
      expect(onPage(l), asset).toBe(true);
    }
  });

  it('still squares up a figure of pictures without a real size', () => {
    const l = addFigurePictures(page([graph('g', 4, 4, 60, 50)]), [img('p')], WS);
    const p = byId(l, 'p');
    const g = byId(l, 'g');
    expect(p.heightMm).toBeCloseTo(g.heightMm, 1);
    expect(Math.max(p.xMm + p.widthMm, g.xMm + g.widthMm)).toBeCloseTo(170, 1);
  });

  it('counts the crop: half a drawing is half as wide at its original size', () => {
    const l = page();
    const panel: LayoutPanel = { id: 'a', plotId: '', xMm: 4, yMm: 4, widthMm: 50, heightMm: 50, content: { ...dia('a').content, crop: { left: 0.5, top: 0, right: 0, bottom: 0 } } as LayoutPanelContent };
    expect(originalPanelSizeMm(l, panel, WS)!.widthMm).toBeCloseTo(30, 2);
  });
});

describe('setting a drawing back to its original size', () => {
  it('resizes in place when there is room', () => {
    const added = addFigurePictures(page(), [dia('a')], WS);
    const resized = { ...added, panels: added.panels.map((p) => ({ ...p, widthMm: 150, heightMm: 110 })) };
    expect(panelDrawingScale(resized, byId(resized, 'a'), WS)).toBeGreaterThan(2);
    const l = setPanelToOriginalSize(resized, 'a', WS)!;
    expect(isAtOriginalSize(l, byId(l, 'a'), WS)).toBe(true);
    expect([byId(l, 'a').xMm, byId(l, 'a').yMm]).toEqual([4, 4]);
  });

  it('moves to free space instead of covering a neighbour, and leaves the layout grid', () => {
    let l = page([graph('g1', 0, 0, 1, 1), graph('g2', 0, 0, 1, 1), graph('g3', 0, 0, 1, 1), graph('g4', 0, 0, 1, 1)]);
    l = { ...l, widthMm: 120, panels: [{ ...l.panels[0], id: 'a', plotId: '', content: dia('a').content }, ...l.panels.slice(1)] };
    l = applyLayoutTemplate(l, gridLayoutTemplate(2, 3), {});
    expect(byId(l, 'a').widthMm).toBeLessThan(40);
    const out = setPanelToOriginalSize(l, 'a', WS)!;
    expect(isAtOriginalSize(out, byId(out, 'a'), WS)).toBe(true);
    expect(overlaps(out)).toEqual([]);
    expect(onPage(out)).toBe(true);
    expect(out.template).toBeFalsy();
  });

  it('is not offered when the drawing is wider than the page or states no size', () => {
    for (const asset of ['wide', 'nosize']) {
      const l = addFigurePictures(page(), [dia('a', asset)], WS);
      expect(setPanelToOriginalSize(l, 'a', WS)).toBeNull();
    }
  });
});

describe('adding several pictures at once', () => {
  it('puts plots dropped together side by side at their original size, in order', () => {
    const l = addFigurePictures(page(), [dia('a'), dia('b'), dia('c')], WS, { atMm: { x: 60, y: 10 } });
    const [a, b, c] = ['a', 'b', 'c'].map((id) => byId(l, id));
    expect(overlaps(l)).toEqual([]);
    expect(onPage(l)).toBe(true);
    // Two 60 mm plots fit across 166 mm; the third starts the next row.
    expect(b.yMm).toBe(a.yMm);
    expect(b.xMm).toBeCloseTo(a.xMm + a.widthMm + 4, 1);
    expect(c.xMm).toBe(a.xMm);
    expect(c.yMm).toBeGreaterThanOrEqual(a.yMm + a.heightMm + 3.9);
    for (const p of [a, b, c]) expect(isAtOriginalSize(l, p, WS)).toBe(true);
  });

  it('never lands on a panel that is already there', () => {
    const l = addFigurePictures(page([graph('g', 4, 4, 166, 60)]), [dia('a'), dia('b')], WS, { atMm: { x: 20, y: 20 } });
    expect(overlaps(l)).toEqual([]);
    expect(onPage(l)).toBe(true);
    expect(byId(l, 'g')).toEqual(graph('g', 4, 4, 166, 60));
  });

  it('makes three micrographs one row across the page', () => {
    const l = addFigurePictures(page(), [img('a'), img('b'), img('c')], WS, { atMm: { x: 90, y: 60 } });
    const ps = ['a', 'b', 'c'].map((id) => byId(l, id));
    expect(new Set(ps.map((p) => p.yMm)).size).toBe(1);
    expect(ps[0].xMm).toBeCloseTo(4, 1);
    expect(ps[2].xMm + ps[2].widthMm).toBeCloseTo(170, 1);
    expect(overlaps(l)).toEqual([]);
  });

  it('fills the empty cells of a layout first, starting with the one dropped on', () => {
    const start = applyLayoutTemplate(page([graph('g', 4, 4, 60, 50)]), gridLayoutTemplate(2, 2), {});
    const l = addFigurePictures(start, [dia('a'), dia('b')], WS, { cellIndex: 2 });
    expect(l.template!.cells.map((c) => c.panelId)).toEqual(['g', null, 'a', 'b']);
    expect(l.panels.some((p) => p.unplaced)).toBe(false);
  });

  it('puts what the layout has no cell for beside the rest, with nothing set aside', () => {
    const start = applyLayoutTemplate(page([graph('g', 4, 4, 60, 50)]), gridLayoutTemplate(1, 2), {});
    const l = addFigurePictures(start, [dia('a'), dia('b'), dia('c')], WS, {});
    expect(l.panels).toHaveLength(4);
    expect(l.panels.some((p) => p.unplaced)).toBe(false);
    expect(overlaps(l)).toEqual([]);
    expect(onPage(l)).toBe(true);
  });

  it('holds for every count, kind and page width', () => {
    const kinds = [(id: string) => dia(id), (id: string) => img(id), (id: string) => dia(id, 'nosize', 0.5), (id: string) => dia(id, 'wide', 0.2)];
    for (const widthMm of [57, 85, 120, 174]) {
      for (let n = 1; n <= 10; n++) {
        for (const at of [undefined, { x: 30, y: 30 }]) {
          const items = Array.from({ length: n }, (_, i) => kinds[(i + n) % kinds.length](`p${i}`));
          const l = addFigurePictures(page([], { widthMm }), items, WS, { atMm: at });
          const label = `${n} on ${widthMm} mm${at ? ' dropped' : ''}`;
          expect(overlaps(l), label).toEqual([]);
          expect(onPage(l), label).toBe(true);
          expect(l.panels.map((p) => p.id), label).toEqual(items.map((p) => p.id));
        }
      }
    }
  });
});
