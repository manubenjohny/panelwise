import { describe, expect, it } from 'vitest';
import {
  VECTOR_DRAWING_MIME,
  applyMatrix2D,
  buildDiagramPanelScene,
  createDefaultLayoutSpec,
  drawingInFont,
  drawingOtherFonts,
  drawingTextMatchesFigure,
  drawingTextSizePt,
  drawingTextSizesPt,
  drawingWithOneTextSize,
  estimateTextWidthMm,
  figureTextSizePt,
  matchDrawingTextToFigure,
  multiplyMatrix2D,
  panelDrawingTextPt,
  resolveDiagramDrawing,
  setDrawingText,
  setPanelToOriginalSize,
  type DiagramPanelContent,
  type LayoutPanel,
  type LayoutSpec,
  type Matrix2D,
  type VectorDrawing,
  type VectorItem,
  type VectorTextItem,
  type WorkspaceAsset,
} from '../src/index.js';

const MM = 25.4 / 72;
const pt = (v: number) => v * MM;

/** A word written one character at a time, each its own piece of text, as Canvas copies it. */
function letters(text: string, x: number, y: number, sizePt: number, font = 'Arial'): VectorTextItem[] {
  const out: VectorTextItem[] = [];
  let at = x;
  for (const ch of text) {
    if (ch !== ' ') out.push({ type: 'text', x: at, y, text: ch, fontFamily: font, fontSize: pt(sizePt) });
    at += estimateTextWidthMm(ch === ' ' ? 'n' : ch, sizePt, false);
  }
  return out;
}
const run = (text: string, x: number, y: number, sizePt: number, font = 'Arial'): VectorTextItem => ({ type: 'text', x, y, text, fontFamily: font, fontSize: pt(sizePt) });
const widthOf = (text: string, sizePt: number) => estimateTextWidthMm(text, sizePt, false);

/** A name with a long subscript: more is written small than at full size. */
function withSubscript(name: string, sub: string, x: number, y: number, sizePt = 7): VectorTextItem[] {
  return [...letters(name, x, y, sizePt), ...letters(sub, x + widthOf(name, sizePt) + 0.1, y + pt(sizePt) * 0.22, sizePt * 0.75)];
}

const box: VectorItem = {
  type: 'path',
  commands: [{ op: 'M', x: 5, y: 5 }, { op: 'L', x: 25, y: 5 }, { op: 'L', x: 25, y: 20 }, { op: 'L', x: 5, y: 20 }, { op: 'Z' }],
  stroke: { paint: { type: 'solid', color: '#000000' }, width: 0.25 },
  fill: null,
};

const page = (items: VectorItem[], w = 60, h = 40): VectorDrawing => ({ viewBox: { x: 0, y: 0, width: w, height: h }, intrinsicWidthMm: w, intrinsicHeightMm: h, items, warnings: [] });

/** A cartoon whose labels have long subscripts. */
const subscripted = page([box, ...withSubscript('Kd', 'app,max', 8, 28), ...withSubscript('Ca', 'free,rest', 30, 28), ...withSubscript('Po', 'max,ctrl', 8, 36)]);

const TURNED: Matrix2D = [0, -1, 1, 0, 4, 30];
/** Headings at 8 pt, a two-line note at 6 pt, and a turned axis title at 5 pt with an exponent. */
const mixed = page([
  box,
  run('Closed state', 30, 6, 8),
  run('Open channel', 30, 12, 8),
  run('Inactivated', 30, 18, 8),
  run('Deactivated', 30, 24, 8),
  run('A short note', 30, 30, 6),
  run('with a longer second line', 30, 30 + pt(6) * 1.2, 6),
  { type: 'group', transform: TURNED, items: [run('Rate (s', 0, 0, 5), run('-1', widthOf('Rate (s', 5) + 0.05, -pt(5) * 0.35, 3.5), run(')', widthOf('Rate (s', 5) + widthOf('-1', 3.5) + 0.1, 0, 5)] },
]);

interface Written {
  text: string;
  x: number;
  y: number;
  size: number;
  font?: string;
  along: [number, number];
}

/** Every piece of text with its place on the page, its size in points and its direction. */
function written(d: VectorDrawing): Written[] {
  const out: Written[] = [];
  const walk = (items: readonly VectorItem[], m: Matrix2D) => {
    for (const it of items) {
      const t = it.transform ? multiplyMatrix2D(m, it.transform) : m;
      if (it.type === 'group') walk(it.items, t);
      else if (it.type === 'text') {
        const [x, y] = applyMatrix2D(t, it.x, it.y);
        const k = Math.hypot(t[0], t[1]);
        out.push({ text: it.text, x, y, size: (it.fontSize * Math.hypot(t[2], t[3])) / MM, font: it.fontFamily, along: [t[0] / k, t[1] / k] });
      }
    }
  };
  walk(d.items, [1, 0, 0, 1, 0, 0]);
  return out;
}
const one = (d: VectorDrawing, text: string) => written(d).find((w) => w.text === text)!;

describe('the size a drawing is written in', () => {
  it('is that of its main text, however much of it is subscripts', () => {
    const small = written(subscripted).filter((w) => w.size < 6).length;
    expect(small).toBeGreaterThan(written(subscripted).length / 2);
    expect(drawingTextSizePt(subscripted, 1)).toBeCloseTo(7, 3);
    // Set to 8 pt, the names are 8 pt: not the subscripts, with the names larger still.
    const scale = 8 / drawingTextSizePt(subscripted, 1)!;
    expect(drawingTextSizePt(subscripted, scale)).toBeCloseTo(8, 3);
    expect(drawingTextSizesPt(subscripted, 1)).toHaveLength(1);
  });

  it('lists every size its lines are written in, the main one first', () => {
    const sizes = drawingTextSizesPt(mixed, 1);
    expect(sizes.map((s) => Math.round(s.pt * 10) / 10)).toEqual([8, 6, 5]);
    // The exponent is part of its line.
    expect(sizes[2].chars).toBe('Rate (s-1)'.length);
    expect(drawingTextSizePt(mixed, 0.5)).toBeCloseTo(4, 3);
    expect(drawingTextSizePt(page([box]), 1)).toBeNull();
  });

  it('takes sizes a rounding apart as one size', () => {
    const d = page([run('Seven point text here', 5, 10, 7), run('and a little more of it', 5, 20, 7.05), run('Title', 5, 30, 9)]);
    expect(drawingTextSizesPt(d, 1).map((s) => Math.round(s.pt * 10) / 10)).toEqual([7.1, 9]);
  });
});

describe('a drawing with all its text at one size', () => {
  const even = drawingWithOneTextSize(mixed);

  it('draws every line at the size of the main text', () => {
    expect(drawingTextSizesPt(even, 1).map((s) => Math.round(s.pt * 100) / 100)).toEqual([8]);
    for (const text of ['Closed state', 'A short note', 'with a longer second line', 'Rate (s', ')']) expect(one(even, text).size).toBeCloseTo(8, 3);
    // Text of the main size, and shapes, are not touched.
    expect(one(even, 'Open channel')).toEqual(one(mixed, 'Open channel'));
    expect(even.items[0]).toBe(mixed.items[0]);
    expect(even.viewBox).toEqual(mixed.viewBox);
  });

  it('keeps an exponent in proportion and in its place on the line', () => {
    const k = 8 / 5;
    const [base, up] = [one(even, 'Rate (s'), one(even, '-1')];
    expect(up.size / base.size).toBeCloseTo(0.7, 3);
    // Still written up the page, the exponent raised to the left of the baseline.
    expect(base.along[0]).toBeCloseTo(0, 5);
    expect(base.along[1]).toBeCloseTo(-1, 5);
    const was = [one(mixed, 'Rate (s'), one(mixed, '-1')];
    expect(up.x - base.x).toBeCloseTo((was[1].x - was[0].x) * k, 3);
    expect(up.y - base.y).toBeCloseTo((was[1].y - was[0].y) * k, 3);
    // The line grows about its middle.
    const middle = (d: VectorDrawing) => (one(d, 'Rate (s').y + one(d, ')').y) / 2;
    expect(Math.abs(middle(even) - middle(mixed))).toBeLessThan(0.8);
  });

  it('keeps lines under one another lined up', () => {
    const [first, second] = [one(even, 'A short note'), one(even, 'with a longer second line')];
    expect(first.x).toBeCloseTo(second.x, 5);
    expect(second.y - first.y).toBeCloseTo(pt(8) * 1.2, 3);
    // The note grows about its middle: it starts left of where it did, and higher.
    expect(first.x).toBeLessThan(one(mixed, 'A short note').x);
    expect(first.y).toBeLessThan(one(mixed, 'A short note').y);
  });

  it('is the drawing itself when there is nothing to change', () => {
    expect(drawingWithOneTextSize(subscripted)).toBe(subscripted);
    expect(drawingWithOneTextSize(even)).toBe(even);
    expect(drawingWithOneTextSize(mixed)).toBe(even);
  });
});

describe('a drawing in the figure’s font', () => {
  const d = page([run('Arial words', 5, 10, 8), run('Times words', 5, 20, 8, 'Times New Roman'), run('More of them', 5, 30, 8, '"Times New Roman", serif')]);

  it('names the other fonts it is written in', () => {
    expect(drawingOtherFonts(d, 'Arial, Helvetica, sans-serif')).toEqual(['Times New Roman']);
    expect(drawingOtherFonts(subscripted, 'arial')).toEqual([]);
    // Any font of the figure's list is the figure's.
    expect(drawingOtherFonts(page([run('Label', 5, 10, 8, 'Helvetica'), run('Label', 5, 20, 8, 'sans-serif')]), 'Arial, Helvetica, sans-serif')).toEqual([]);
  });

  it('changes the font and nothing else', () => {
    const arial = drawingInFont(d, 'Arial, Helvetica, sans-serif');
    expect(written(arial).map((w) => w.font)).toEqual(['Arial, Helvetica, sans-serif', 'Arial, Helvetica, sans-serif', 'Arial, Helvetica, sans-serif']);
    expect(written(arial).map(({ font: _f, ...rest }) => rest)).toEqual(written(d).map(({ font: _f, ...rest }) => rest));
    expect(drawingInFont(d, 'Arial, Helvetica, sans-serif')).toBe(arial);
  });
});

// --- in a figure ---------------------------------------------------------------------------------

function asset(id: string, d: VectorDrawing): WorkspaceAsset[] {
  return [
    { id, name: `${id}.svg`, mimeType: 'image/svg+xml', data: btoa('<svg xmlns="http://www.w3.org/2000/svg"/>') },
    { id: `${id}-v`, name: `${id} (vector)`, mimeType: VECTOR_DRAWING_MIME, data: btoa(JSON.stringify(d)) },
  ];
}
const sixPoint = page([box, run('Six point labels all over', 5, 30, 6)]);
const serif = page([box, run('A serif label', 5, 30, 9, 'Times New Roman')]);
const ASSETS = { assets: [...asset('subs', subscripted), ...asset('mixed', mixed), ...asset('six', sixPoint), ...asset('serif', serif)] as WorkspaceAsset[] };
const PLOTS = [{ id: 'plot-g1', fontSizePt: 7 }, { id: 'plot-g2', fontSizePt: 7 }, { id: 'plot-g3' }];

const diagram = (id: string, name: string, x: number, y: number): LayoutPanel => ({
  id,
  plotId: '',
  xMm: x,
  yMm: y,
  widthMm: 60,
  heightMm: 40,
  content: { kind: 'diagram', assetId: name, drawingAssetId: `${name}-v`, fit: 'contain' },
});
const graph = (id: string, x: number, y: number): LayoutPanel => ({ id, plotId: `plot-${id}`, xMm: x, yMm: y, widthMm: 50, heightMm: 40 });

function figure(...panels: LayoutPanel[]): LayoutSpec {
  let l: LayoutSpec = { ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 200 }), panels };
  for (const p of panels) if (p.content?.kind === 'diagram') l = setPanelToOriginalSize(l, p.id, ASSETS) ?? l;
  return l;
}
const panelOf = (l: LayoutSpec, id: string) => l.panels.find((p) => p.id === id)!;
const contentOf = (l: LayoutSpec, id: string) => panelOf(l, id).content as DiagramPanelContent;

describe('the size a figure is written in', () => {
  const l = figure(graph('g1', 5, 5), graph('g2', 60, 5), graph('g3', 115, 5), diagram('ref', 'six', 5, 60), diagram('d', 'mixed', 70, 60));

  it('is that of most of its panels: graphs at their text size, drawings as they are drawn', () => {
    expect(panelDrawingTextPt(l, panelOf(l, 'ref'), ASSETS)).toBeCloseTo(6, 1);
    expect(panelDrawingTextPt(l, panelOf(l, 'd'), ASSETS)).toBeCloseTo(8, 1);
    expect(figureTextSizePt(l, { ...ASSETS, plots: PLOTS }, 'd')).toBe(7);
    // Without the graphs there is one other drawing to go by; with nothing, 8 pt.
    expect(figureTextSizePt(l, ASSETS, 'd')).toBe(6);
    expect(figureTextSizePt(figure(diagram('d', 'mixed', 5, 5)), ASSETS, 'd')).toBe(8);
  });

  it('follows a drawing that is drawn smaller than it was made', () => {
    const half = { ...l, panels: l.panels.map((p) => (p.id === 'ref' ? { ...p, widthMm: p.widthMm / 2, heightMm: p.heightMm / 2 } : p)) };
    expect(panelDrawingTextPt(half, panelOf(half, 'ref'), ASSETS)).toBeLessThan(3.6);
  });
});

describe('matching a drawing’s text to the figure', () => {
  const ws = { ...ASSETS, plots: PLOTS };
  const base = figure(graph('g1', 5, 5), graph('g2', 60, 5), graph('g3', 115, 5), diagram('d', 'mixed', 5, 60), diagram('s', 'subs', 70, 60), diagram('t', 'serif', 5, 120));

  it('draws all of it at the figure’s size and keeps it there', () => {
    expect(drawingTextMatchesFigure(base, panelOf(base, 'd'), ws)).toBe(false);
    const l = matchDrawingTextToFigure(base, 'd', ws)!;
    const c = contentOf(l, 'd');
    expect(c.oneTextSize).toBe(true);
    expect(c.figureFont).toBeUndefined();
    const d = resolveDiagramDrawing(ASSETS, c)!;
    expect(drawingTextSizePt(d, c.keepSizes!.scale)).toBeCloseTo(7, 3);
    expect(drawingTextSizesPt(d, 1)).toHaveLength(1);
    expect(drawingTextMatchesFigure(l, panelOf(l, 'd'), ws)).toBe(true);
    // What is drawn: every label 7 pt, the exponent in proportion.
    const p = panelOf(l, 'd');
    const scene = buildDiagramPanelScene(ASSETS, 'd', c, p.widthMm, p.heightMm);
    const node = scene.layers.flatMap((layer) => layer.nodes).find((n) => n.kind === 'vector') as unknown as { drawing: VectorDrawing; transform?: Matrix2D };
    const sizes = written(node.drawing).map((w) => Math.round(w.size * 10) / 10);
    expect(new Set(sizes)).toEqual(new Set([7, 4.9]));
    // Other panels are left as they were.
    expect(contentOf(l, 's')).toEqual(contentOf(base, 's'));
  });

  it('sets the size of the names, not of their subscripts, and leaves one size alone', () => {
    const l = matchDrawingTextToFigure(base, 's', ws)!;
    const c = contentOf(l, 's');
    expect(c.oneTextSize).toBeUndefined();
    // The other panels: two graphs at 7 pt, a graph and a drawing at 8 pt, one drawing at 9 pt.
    // Between 7 and 8 the usual 8 pt wins, and the names (7 pt in the file) are drawn at 8 pt.
    expect(figureTextSizePt(base, ws, 's')).toBe(8);
    expect(c.keepSizes!.scale).toBeCloseTo(8 / 7, 3);
    expect(drawingTextSizePt(resolveDiagramDrawing(ASSETS, c)!, c.keepSizes!.scale)).toBeCloseTo(8, 3);
    expect(drawingTextMatchesFigure(l, panelOf(l, 's'), ws)).toBe(true);
  });

  it('puts text of another font in the figure’s', () => {
    const l = matchDrawingTextToFigure(base, 't', ws)!;
    const c = contentOf(l, 't');
    expect(c.figureFont).toBe(true);
    expect(c.keepSizes!.scale).toBeCloseTo(7 / 9, 3);
    const p = panelOf(l, 't');
    const scene = buildDiagramPanelScene(ASSETS, 't', c, p.widthMm, p.heightMm);
    const node = scene.layers.flatMap((layer) => layer.nodes).find((n) => n.kind === 'vector') as unknown as { drawing: VectorDrawing };
    expect(written(node.drawing).map((w) => w.font)).toEqual(['Arial, Helvetica, sans-serif']);
    // Unticked again, the file's own font is back; the size stays.
    const back = setDrawingText(l, 't', { figureFont: false }, ASSETS);
    expect(contentOf(back, 't').figureFont).toBeUndefined();
    expect(contentOf(back, 't').keepSizes).toEqual(c.keepSizes);
    expect(drawingTextMatchesFigure(back, panelOf(back, 't'), ws)).toBe(false);
  });

  it('gives nothing for a drawing without text, or one that fills its panel', () => {
    const plain = { assets: [...ASSETS.assets, ...asset('plain', page([box]))] };
    const l = { ...base, panels: [...base.panels, diagram('p', 'plain', 70, 120)] };
    expect(matchDrawingTextToFigure(l, 'p', plain)).toBeNull();
    const cover = { ...base, panels: base.panels.map((p) => (p.id === 'd' ? { ...p, content: { ...(p.content as DiagramPanelContent), fit: 'cover' as const } } : p)) };
    expect(matchDrawingTextToFigure(cover, 'd', ws)).toBeNull();
    expect(matchDrawingTextToFigure(base, 'g1', ws)).toBeNull();
  });
});
