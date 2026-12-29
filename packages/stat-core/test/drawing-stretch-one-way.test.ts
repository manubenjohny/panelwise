import { describe, expect, it } from 'vitest';
import {
  buildDiagramPanelScene,
  drawingStretchStart,
  isStretchedDrawing,
  resizedPanelBox,
  setPanelBox,
  stretchedDrawingShape,
  unstretchDrawing,
  type LayoutPanel,
  type LayoutSpec,
  type SceneNode,
  type VectorDrawing,
  type VectorItem,
  type WorkspaceAsset,
} from '../src/index.js';

/** A small plot as a plotting program writes it: axes, a curve, round symbols and labels. */
const dot = (cx: number, cy: number, r = 1): VectorItem => ({
  type: 'path',
  fill: { type: 'solid', color: '#0b7285' },
  commands: [
    { op: 'M', x: cx - r, y: cy },
    { op: 'C', x1: cx - r, y1: cy - 0.55 * r, x2: cx - 0.55 * r, y2: cy - r, x: cx, y: cy - r },
    { op: 'C', x1: cx + 0.55 * r, y1: cy - r, x2: cx + r, y2: cy - 0.55 * r, x: cx + r, y: cy },
    { op: 'C', x1: cx + r, y1: cy + 0.55 * r, x2: cx + 0.55 * r, y2: cy + r, x: cx, y: cy + r },
    { op: 'C', x1: cx - 0.55 * r, y1: cy + r, x2: cx - r, y2: cy + 0.55 * r, x: cx - r, y: cy },
    { op: 'Z' },
  ],
});
const line = (x1: number, y1: number, x2: number, y2: number): VectorItem => ({
  type: 'path',
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 0.3 },
  commands: [
    { op: 'M', x: x1, y: y1 },
    { op: 'L', x: x2, y: y2 },
  ],
});
const label = (x: number, y: number, text: string, anchor: 'start' | 'middle' | 'end' = 'middle'): VectorItem => ({
  type: 'text',
  x,
  y,
  text,
  fontSize: 3,
  anchor,
  fill: { type: 'solid', color: '#000000' },
});
const drawing: VectorDrawing = {
  viewBox: { x: 0, y: 0, width: 80, height: 60 },
  intrinsicWidthMm: 80,
  intrinsicHeightMm: 60,
  items: [
    line(15, 5, 15, 45),
    line(15, 45, 75, 45),
    ...[20, 30, 40, 50, 60, 70].map((x) => line(x, 45, x, 46.5)),
    ...[10, 20, 30, 40].map((y) => line(13.5, y, 15, y)),
    ...[20, 30, 40, 50, 60, 70].map((x, i) => label(x, 51, String(i))),
    ...[10, 20, 30, 40].map((y, i) => label(12.5, y + 1, String(40 - 10 * i), 'end')),
    label(45, 58, 'Time (s)'),
    {
      type: 'path',
      stroke: { paint: { type: 'solid', color: '#c2255c' }, width: 0.4 },
      commands: [
        { op: 'M', x: 20, y: 40 },
        { op: 'L', x: 30, y: 30 },
        { op: 'L', x: 40, y: 24 },
        { op: 'L', x: 50, y: 18 },
        { op: 'L', x: 60, y: 14 },
        { op: 'L', x: 70, y: 12 },
      ],
    },
    ...[
      [20, 40],
      [30, 30],
      [40, 24],
      [50, 18],
      [60, 14],
      [70, 12],
    ].map(([x, y]) => dot(x, y)),
  ],
};

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const assets: WorkspaceAsset[] = [
  { id: 'src', name: 'plot.svg', mimeType: 'image/svg+xml', data: b64('<svg/>') } as WorkspaceAsset,
  { id: 'vec', name: 'plot.svg', mimeType: 'application/vnd.sigcurve.vector+json', data: b64(JSON.stringify(drawing)) } as WorkspaceAsset,
];
const ws = { assets };

const panelOf = (over: Partial<LayoutPanel> = {}): LayoutPanel =>
  ({
    id: 'p1',
    plotId: '',
    xMm: 10,
    yMm: 10,
    widthMm: 80,
    heightMm: 60,
    showLabel: false,
    content: { kind: 'diagram', assetId: 'src', drawingAssetId: 'vec', fit: 'contain' },
    ...over,
  }) as LayoutPanel;
const layoutOf = (panel: LayoutPanel): LayoutSpec =>
  ({
    id: 'fig',
    name: 'Figure 1',
    widthMm: 180,
    heightMm: 120,
    marginMm: { top: 5, right: 5, bottom: 5, left: 5 },
    gapMm: 4,
    panels: [panel],
  }) as LayoutSpec;

interface Drawn {
  kind: 'path' | 'text';
  color: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  size?: number;
  width?: number;
}

/** What the panel draws, in panel millimetres: every path's box and every text's size. */
function drawnIn(panel: LayoutPanel): Drawn[] {
  if (panel.content?.kind !== 'diagram') return [];
  const scene = buildDiagramPanelScene(ws, panel.id, panel.content, panel.widthMm, panel.heightMm);
  const node = scene.layers.flatMap((l) => l.nodes).find((n: SceneNode) => n.kind === 'vector');
  if (!node || node.kind !== 'vector') return [];
  const src = node.sourceRect ?? { x: 0, y: 0, width: node.drawing.viewBox.width, height: node.drawing.viewBox.height };
  const sx = node.width / src.width;
  const sy = node.height / src.height;
  const out: Drawn[] = [];
  const walk = (items: VectorItem[], m: [number, number, number, number, number, number]) => {
    for (const it of items) {
      const t = it.transform ?? [1, 0, 0, 1, 0, 0];
      const n: [number, number, number, number, number, number] = [
        m[0] * t[0] + m[2] * t[1],
        m[1] * t[0] + m[3] * t[1],
        m[0] * t[2] + m[2] * t[3],
        m[1] * t[2] + m[3] * t[3],
        m[0] * t[4] + m[2] * t[5] + m[4],
        m[1] * t[4] + m[3] * t[5] + m[5],
      ];
      const at = (x: number, y: number): [number, number] => [n[0] * x + n[2] * y + n[4], n[1] * x + n[3] * y + n[5]];
      if (it.type === 'group') walk(it.items, n);
      else if (it.type === 'path') {
        const xs: number[] = [];
        const ys: number[] = [];
        for (const c of it.commands) {
          if (c.op === 'Z') continue;
          const [x, y] = at(c.x, c.y);
          xs.push(x);
          ys.push(y);
        }
        const color = it.fill?.type === 'solid' ? it.fill.color : it.stroke?.paint.type === 'solid' ? it.stroke.paint.color : '';
        out.push({
          kind: 'path',
          color,
          x0: (Math.min(...xs) - src.x) * sx,
          y0: (Math.min(...ys) - src.y) * sy,
          x1: (Math.max(...xs) - src.x) * sx,
          y1: (Math.max(...ys) - src.y) * sy,
          width: it.stroke ? it.stroke.width * Math.hypot(n[0], n[1]) * sx : undefined,
        });
      } else if (it.type === 'text') {
        const [x, y] = at(it.x, it.y);
        out.push({ kind: 'text', color: '', x0: (x - src.x) * sx, y0: (y - src.y) * sy, x1: 0, y1: 0, size: it.fontSize * Math.hypot(n[2], n[3]) * sy });
      }
    }
  };
  walk(node.drawing.items, [1, 0, 0, 1, 0, 0]);
  return out;
}

const dots = (d: Drawn[]) => d.filter((o) => o.kind === 'path' && o.color === '#0b7285');
const texts = (d: Drawn[]) => d.filter((o) => o.kind === 'text');
const curve = (d: Drawn[]) => d.find((o) => o.color === '#c2255c')!;

describe('stretching a drawing one way from a side of its panel', () => {
  it('starts from the drawing as it is: same picture, now filling its panel with its sizes kept', () => {
    const panel = panelOf();
    const start = drawingStretchStart(layoutOf(panel), panel, ws)!;
    expect(start.box).toEqual({ xMm: 10, yMm: 10, widthMm: 80, heightMm: 60 });
    expect(start.content.fit).toBe('stretch');
    expect(start.content.keepSizes?.scale).toBeCloseTo(1, 6);
    const was = drawnIn(panel);
    const now = drawnIn({ ...panel, content: start.content });
    expect(now.length).toBe(was.length);
    now.forEach((o, i) => {
      expect(o.x0).toBeCloseTo(was[i].x0, 3);
      expect(o.y0).toBeCloseTo(was[i].y0, 3);
      if (o.kind === 'path') {
        expect(o.x1).toBeCloseTo(was[i].x1, 3);
        expect(o.y1).toBeCloseTo(was[i].y1, 3);
      } else expect(o.size).toBeCloseTo(was[i].size!, 3);
    });
  });

  it('a wider panel spreads the plot sideways; symbols stay round, text and lines the same size, heights untouched', () => {
    const panel = panelOf();
    const layout = layoutOf(panel);
    const start = drawingStretchStart(layout, panel, ws)!;
    const box = resizedPanelBox(start.box, 'e', start.box.xMm + 130, 0, { shape: null, min: start.min, maxW: layout.widthMm, maxH: 240 });
    expect(box.widthMm).toBeCloseTo(130, 6);
    expect(box.heightMm).toBeCloseTo(60, 6);
    const was = drawnIn(panel);
    const now = drawnIn({ ...panel, ...box, content: start.content });
    dots(now).forEach((o, i) => {
      expect(o.x1 - o.x0).toBeCloseTo(2, 2);
      expect(o.y1 - o.y0).toBeCloseTo(2, 2);
      expect((o.y0 + o.y1) / 2).toBeCloseTo((dots(was)[i].y0 + dots(was)[i].y1) / 2, 2);
    });
    texts(now).forEach((o) => expect(o.size).toBeCloseTo(3, 3));
    expect(curve(now).width).toBeCloseTo(0.4, 3);
    expect(curve(now).x1 - curve(now).x0).toBeGreaterThan(1.7 * (curve(was).x1 - curve(was).x0));
    expect(curve(now).y1 - curve(now).y0).toBeCloseTo(curve(was).y1 - curve(was).y0, 2);
    // The first and last symbols still sit on the ends of the curve.
    const c = curve(now);
    expect((dots(now)[0].x0 + dots(now)[0].x1) / 2).toBeCloseTo(c.x0, 1);
    expect((dots(now)[5].x0 + dots(now)[5].x1) / 2).toBeCloseTo(c.x1, 1);
  });

  it('a taller panel spreads it upwards only', () => {
    const panel = panelOf();
    const layout = layoutOf(panel);
    const start = drawingStretchStart(layout, panel, ws)!;
    const box = resizedPanelBox(start.box, 's', 0, start.box.yMm + 95, { shape: null, min: start.min, maxW: layout.widthMm, maxH: 240 });
    expect([box.widthMm, box.heightMm]).toEqual([80, 95]);
    const was = drawnIn(panel);
    const now = drawnIn({ ...panel, ...box, content: start.content });
    dots(now).forEach((o) => expect(o.x1 - o.x0).toBeCloseTo(o.y1 - o.y0, 2));
    expect(curve(now).x1 - curve(now).x0).toBeCloseTo(curve(was).x1 - curve(was).x0, 2);
    expect(curve(now).y1 - curve(now).y0).toBeGreaterThan(1.7 * (curve(was).y1 - curve(was).y0));
  });

  it('cannot be squeezed until its labels shrink', () => {
    const panel = panelOf();
    const layout = layoutOf(panel);
    const start = drawingStretchStart(layout, panel, ws)!;
    const box = resizedPanelBox(start.box, 'e', start.box.xMm + 2, 0, { shape: null, min: start.min, maxW: layout.widthMm, maxH: 240 });
    expect(box.widthMm).toBeGreaterThan(20);
    expect(box.widthMm).toBeLessThan(80);
    texts(drawnIn({ ...panel, ...box, content: start.content })).forEach((o) => expect(o.size).toBeCloseTo(3, 3));
  });

  it('a drawing with white space beside it starts from its own edges', () => {
    const panel = panelOf({ widthMm: 120, heightMm: 60 });
    const start = drawingStretchStart(layoutOf(panel), panel, ws)!;
    expect(start.box.widthMm).toBeCloseTo(80, 2);
    expect(start.box.heightMm).toBeCloseTo(60, 2);
  });

  it('keeps the size its text has now when the drawing was scaled as a whole', () => {
    const panel = panelOf({ widthMm: 40, heightMm: 30 });
    const start = drawingStretchStart(layoutOf(panel), panel, ws)!;
    expect(start.content.keepSizes?.scale).toBeCloseTo(0.5, 6);
    const now = drawnIn({ ...panel, widthMm: 70, content: start.content });
    texts(now).forEach((o) => expect(o.size).toBeCloseTo(1.5, 3));
    dots(now).forEach((o) => expect(o.x1 - o.x0).toBeCloseTo(1, 2));
  });

  it('is not offered for a drawing that fills its panel cropped, or for a panel without a drawing', () => {
    const cover = panelOf({ content: { kind: 'diagram', assetId: 'src', drawingAssetId: 'vec', fit: 'cover' } });
    expect(drawingStretchStart(layoutOf(cover), cover, ws)).toBeNull();
    const graph = panelOf({ content: undefined, plotId: 'plot-1' });
    expect(drawingStretchStart(layoutOf(graph), graph, ws)).toBeNull();
  });
});

describe('a stretched drawing afterwards', () => {
  const stretched = () => {
    const panel = panelOf();
    const start = drawingStretchStart(layoutOf(panel), panel, ws)!;
    const layout = setPanelBox(
      layoutOf({ ...panel, content: start.content }),
      'p1',
      { xMm: 10, yMm: 10, widthMm: 130, heightMm: 60 },
    );
    return { layout, panel: layout.panels[0] };
  };

  it('is known as stretched, and a drawing that only fills its own shape is not', () => {
    const { layout, panel } = stretched();
    expect(isStretchedDrawing(layout, panel, ws)).toBe(true);
    const plain = panelOf();
    const same = { ...plain, content: drawingStretchStart(layoutOf(plain), plain, ws)!.content };
    expect(isStretchedDrawing(layoutOf(same), same, ws)).toBe(false);
    expect(isStretchedDrawing(layoutOf(plain), plain, ws)).toBe(false);
  });

  it('a corner makes it larger in the shape it has: the plot grows the same share both ways', () => {
    const { layout, panel } = stretched();
    const shape = stretchedDrawingShape(layout, panel, ws)!;
    const was = drawnIn(panel);
    const box = resizedPanelBox(panel, 'se', panel.xMm + 160, panel.yMm + 400, { shape, min: { widthMm: 5, heightMm: 4 }, maxW: 180, maxH: 240, follow: 'x' });
    expect(box.widthMm).toBeCloseTo(160, 4);
    const now = drawnIn({ ...panel, ...box });
    const grewX = (curve(now).x1 - curve(now).x0) / (curve(was).x1 - curve(was).x0);
    const grewY = (curve(now).y1 - curve(now).y0) / (curve(was).y1 - curve(was).y0);
    expect(grewX).toBeGreaterThan(1.2);
    expect(grewY).toBeCloseTo(grewX, 1);
    texts(now).forEach((o) => expect(o.size).toBeCloseTo(3, 3));
    expect(stretchedDrawingShape(layoutOf(panelOf()), panelOf(), ws)).toBeNull();
  });

  it('gets its own proportions back at the same width, text and symbols as they were', () => {
    const { layout } = stretched();
    const back = unstretchDrawing(layout, 'p1', ws);
    const p = back.panels[0];
    expect(p.content?.kind === 'diagram' && p.content.fit).toBe('contain');
    expect(p.widthMm).toBeCloseTo(130, 4);
    expect(isStretchedDrawing(back, p, ws)).toBe(false);
    const now = drawnIn(p);
    const c = curve(now);
    // The plot is in proportion again: as much wider as it is taller, against the original.
    const orig = curve(drawnIn(panelOf()));
    expect((c.x1 - c.x0) / (orig.x1 - orig.x0)).toBeCloseTo((c.y1 - c.y0) / (orig.y1 - orig.y0), 1);
    texts(now).forEach((o) => expect(o.size).toBeCloseTo(3, 3));
    dots(now).forEach((o) => expect(o.x1 - o.x0).toBeCloseTo(2, 2));
    expect(unstretchDrawing(layoutOf(panelOf()), 'p1', ws)).toEqual(layoutOf(panelOf()));
  });
});
