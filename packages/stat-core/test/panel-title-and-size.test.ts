import { describe, expect, it } from 'vitest';
import {
  VECTOR_DRAWING_MIME,
  buildLayoutScene,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  drawingKeepScale,
  figurePanelContentRect,
  minPanelSizeMm,
  panelKeptTextShare,
  panelShapeAt,
  panelTitleBox,
  parseSvgDiagram,
  parseWorkspace,
  readableTextColor,
  resizedPanelBox,
  setDrawingKeepSizes,
  setPanelBox,
  setPanelSize,
  setPanelTitle,
  type LayoutPanel,
  type LayoutSpec,
  type SceneNode,
  type SigCurveWorkspace,
  type WorkspaceAsset,
} from '../src/index.js';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';
const plot = (size: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" ${size} viewBox="0 0 90 60"><path d="M15 5V48H85" fill="none" stroke="#0b7285" stroke-width="0.3"/>` +
  [20, 40, 60, 80].map((x) => `<path d="M${x} 48V49.5" stroke="#444" stroke-width="0.3"/><text x="${x}" y="53" font-size="3" text-anchor="middle">${x}</text>`).join('') +
  '</svg>';
const drawing = (id: string, svg: string): WorkspaceAsset[] => [
  { id, name: `${id}.svg`, mimeType: 'image/svg+xml', data: btoa(svg) },
  { id: `${id}-v`, name: id, mimeType: VECTOR_DRAWING_MIME, data: btoa(JSON.stringify(parseSvgDiagram(svg).drawing)) },
];
const WS = {
  ...createEmptyWorkspace('ws', 'Test'),
  assets: [
    { id: 'cell', name: 'cell.png', mimeType: 'image/png', widthPx: 400, heightPx: 300, data: PNG },
    ...drawing('plot', plot('width="90mm" height="60mm"')),
    ...drawing('nosize', plot('')),
  ] as WorkspaceAsset[],
} as SigCurveWorkspace;

const graph = (id: string, x: number, y: number, w: number, h: number): LayoutPanel => ({ id, plotId: `plot-${id}`, xMm: x, yMm: y, widthMm: w, heightMm: h });
const picture = (id: string, x: number, y: number, w: number, h: number): LayoutPanel => ({ id, plotId: '', xMm: x, yMm: y, widthMm: w, heightMm: h, content: { kind: 'image', assetId: 'cell', fit: 'contain' } });
const diagram = (id: string, x: number, y: number, w: number, h: number, asset = 'plot'): LayoutPanel => ({
  id,
  plotId: '',
  xMm: x,
  yMm: y,
  widthMm: w,
  heightMm: h,
  content: { kind: 'diagram', assetId: asset, drawingAssetId: `${asset}-v`, fit: 'contain' },
});
const figure = (panels: LayoutPanel[], patch: Partial<LayoutSpec> = {}): LayoutSpec => ({
  ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 120 }),
  panels,
  ...patch,
});
const byId = (l: LayoutSpec, id: string) => l.panels.find((p) => p.id === id)!;
const nodesOf = (l: LayoutSpec): SceneNode[] => {
  const out: SceneNode[] = [];
  const walk = (ns: readonly SceneNode[]) => ns.forEach((n) => (out.push(n), n.kind === 'group' && walk(n.children)));
  buildLayoutScene(l, WS, new Map()).layers.forEach((layer) => walk(layer.nodes));
  return out;
};
const titleNodes = (l: LayoutSpec) => nodesOf(l).filter((n) => n.dataAttr?.role === 'panel-title');

describe('panel titles', () => {
  it('draw a bar of the chosen colour beside the panel letter, with text that reads on it', () => {
    const l = setPanelTitle(figure([picture('p', 4, 4, 80, 64)]), 'p', { text: 'Wild type', fill: '#1B4F72' });
    const [bar, text] = titleNodes(l) as [Extract<SceneNode, { kind: 'rect' }>, Extract<SceneNode, { kind: 'text' }>];
    expect(bar).toMatchObject({ kind: 'rect', fill: '#1B4F72', y: 4 });
    expect(bar.x).toBeGreaterThan(4);
    expect(bar.x + bar.width).toBeCloseTo(84, 5);
    expect(text).toMatchObject({ kind: 'text', text: 'Wild type', fill: '#FFFFFF', fontSizePt: 8, fontWeight: 'bold', textAnchor: 'middle' });
    expect(text.x).toBeCloseTo(bar.x + bar.width / 2, 5);
    expect(text.y).toBeGreaterThan(bar.y);
    expect(text.y).toBeLessThan(bar.y + bar.height);
  });

  it('chooses black or white text for a colour', () => {
    expect(readableTextColor('#FFD43B')).toBe('#111114');
    expect(readableTextColor('#E3E3E6')).toBe('#111114');
    expect(readableTextColor('#7B1E3A')).toBe('#FFFFFF');
    expect(readableTextColor('not a colour')).toBe('#111114');
  });

  it('follow their own colour, size, alignment and no shading, and start at the edge without a letter', () => {
    const l = setPanelTitle(figure([picture('p', 4, 4, 80, 64)], { panelLabelStyle: 'none' }), 'p', { text: 'KO', color: '#C2185B', fontSizePt: 10, align: 'left', bold: false, italic: true });
    const nodes = titleNodes(l);
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ kind: 'text', x: 4, fill: '#C2185B', fontSizePt: 10, textAnchor: 'start', fontWeight: 'normal', fontStyle: 'italic' });
  });

  it('take their room from a graph, but a picture keeps its size and what is below moves down', () => {
    const before = figure([graph('g', 4, 4, 80, 60), picture('p', 88, 4, 80, 64), graph('below', 4, 74, 160, 40)]);
    const inner = (l: LayoutSpec, id: string) => figurePanelContentRect(l, byId(l, id));
    const g = setPanelTitle(before, 'g', { text: 'Dose', fill: '#E3E3E6' });
    expect(byId(g, 'g')).toMatchObject({ xMm: 4, yMm: 4, widthMm: 80, heightMm: 60 });
    expect(inner(g, 'g').h).toBeLessThan(inner(before, 'g').h);
    const p = setPanelTitle(before, 'p', { text: 'A long title that needs two lines in a panel of this width, surely it does', fill: '#E3E3E6' });
    expect(panelTitleBox(p, byId(p, 'p'))!.lines).toHaveLength(2);
    expect(inner(p, 'p').h).toBeCloseTo(inner(before, 'p').h, 1);
    expect(inner(p, 'p').w).toBeCloseTo(inner(before, 'p').w, 5);
    expect(byId(p, 'below').yMm).toBeGreaterThan(74);
    // Without it everything is back.
    const back = setPanelTitle(p, 'p', undefined);
    expect(byId(back, 'p').title).toBeUndefined();
    expect(byId(back, 'p').heightMm).toBeCloseTo(64, 1);
    expect(byId(back, 'below').yMm).toBeCloseTo(74, 1);
  });

  it('an empty title is no title', () => {
    expect(byId(setPanelTitle(figure([graph('g', 4, 4, 80, 60)]), 'g', { text: '  ', fill: '#000000' }), 'g').title).toBeUndefined();
  });

  it('are kept in a saved project, with drawings that keep their sizes; odd values are refused', () => {
    const l = setDrawingKeepSizes(setPanelTitle(figure([diagram('d', 4, 4, 80, 60)]), 'd', { text: 'KO', fill: '#1B4F72', align: 'right' }), 'd', { scale: 1.2, symbols: false }, WS);
    const again = parseWorkspace(JSON.parse(JSON.stringify({ ...WS, layouts: [l] }))).layouts[0];
    expect(byId(again, 'd').title).toEqual({ text: 'KO', fill: '#1B4F72', align: 'right' });
    expect(byId(again, 'd').content).toMatchObject({ keepSizes: { scale: 1.2, symbols: false } });
    const bad = { ...l, panels: [{ ...l.panels[0], title: { text: 'KO', align: 'middle' } }] };
    expect(() => parseWorkspace(JSON.parse(JSON.stringify({ ...WS, layouts: [bad] })))).toThrow();
  });
});

describe('space below panel letters and titles', () => {
  const top = (l: LayoutSpec, id: string) => {
    const p = l.panels.find((x) => x.id === id)!;
    const r = figurePanelContentRect(l, p);
    return Math.round((r.y - p.yMm) * 100) / 100;
  };
  const panels = () => [picture('pic', 4, 4, 60, 45), diagram('draw', 70, 4, 60, 45), graph('g', 4, 60, 60, 45), { ...graph('titled', 70, 60, 60, 45), title: { text: 'Affinity' } }];

  it('moves the content of a panel down by that much, wherever the panel keeps room for its letter or title', () => {
    const plain = figure(panels());
    const padded = figure(panels(), { labelPaddingMm: 2 });
    for (const id of ['pic', 'draw', 'titled']) expect(top(padded, id), id).toBeCloseTo(top(plain, id) + 2, 2);
    // A graph with its letter in its own margin keeps no room above it, so nothing changes there…
    expect(top(plain, 'g')).toBe(0);
    expect(top(padded, 'g')).toBe(0);
    // …until the figure keeps space above panels for letters.
    expect(top(figure(panels(), { labelPaddingMm: 2, reserveLabelSpace: true }), 'g')).toBeCloseTo(top(figure(panels(), { reserveLabelSpace: true }), 'g') + 2, 2);
  });

  it('leaves every panel where it is and as large as it was; the content gives up the space', () => {
    const plain = figure(panels());
    const padded = figure(panels(), { labelPaddingMm: 3 });
    for (const p of padded.panels) {
      const before = figurePanelContentRect(plain, plain.panels.find((x) => x.id === p.id)!);
      const after = figurePanelContentRect(padded, p);
      expect(after.y + after.h, p.id).toBeCloseTo(before.y + before.h, 6);
      expect([after.x, after.w]).toEqual([before.x, before.w]);
    }
    // The letter and the title bar stay at the top of the panel.
    const titled = padded.panels.find((p) => p.id === 'titled')!;
    expect(panelTitleBox(padded, titled)!.y).toBe(titled.yMm);
    expect(panelTitleBox(padded, titled)!.h).toBe(panelTitleBox(plain, titled)!.h);
  });

  it('is drawn: the picture starts lower on the page', () => {
    const yOf = (l: LayoutSpec) => {
      const found: number[] = [];
      const walk = (n: SceneNode, dy: number) => {
        if (n.kind === 'group') for (const c of n.children) walk(c, dy + (n.translateY ?? 0));
        else if (n.kind === 'image') found.push(dy + n.y);
      };
      for (const layer of buildLayoutScene(l, WS, new Map()).layers) for (const n of layer.nodes) walk(n, 0);
      return Math.min(...found);
    };
    const plain = figure([picture('pic', 4, 4, 60, 45)]);
    expect(yOf({ ...plain, labelPaddingMm: 2 })).toBeGreaterThan(yOf(plain) + 0.9);
  });

  it('is kept in a saved project; no value, zero and odd values mean none', () => {
    const save = (l: LayoutSpec) => parseWorkspace(JSON.parse(JSON.stringify({ ...WS, layouts: [l] }))).layouts[0]!;
    expect(save(figure(panels(), { labelPaddingMm: 1.5 })).labelPaddingMm).toBe(1.5);
    expect(save(figure(panels())).labelPaddingMm).toBeUndefined();
    const odd = figure(panels(), { labelPaddingMm: Number.NaN });
    expect(top(odd, 'pic')).toBe(top(figure(panels()), 'pic'));
    expect(() => save(figure(panels(), { labelPaddingMm: 50 }))).toThrow();
  });
});

describe('resizing a panel', () => {
  const free = { min: { widthMm: 30, heightMm: 25 }, maxW: 174, maxH: 240 };
  const box = { xMm: 50, yMm: 40, widthMm: 60, heightMm: 50 };

  it('moves the dragged edges and leaves the others', () => {
    expect(resizedPanelBox(box, 'w', 40, 0, free)).toEqual({ xMm: 40, yMm: 40, widthMm: 70, heightMm: 50 });
    expect(resizedPanelBox(box, 'n', 0, 60, free)).toEqual({ xMm: 50, yMm: 60, widthMm: 60, heightMm: 30 });
    expect(resizedPanelBox(box, 'se', 130, 100, free)).toEqual({ xMm: 50, yMm: 40, widthMm: 80, heightMm: 60 });
    expect(resizedPanelBox(box, 'nw', 200, 200, free)).toEqual({ xMm: 80, yMm: 65, widthMm: 30, heightMm: 25 });
    expect(resizedPanelBox(box, 'e', 500, 0, free).widthMm).toBe(124);
    expect(resizedPanelBox(box, 'w', -50, 0, free)).toMatchObject({ xMm: 0, widthMm: 110 });
  });

  it('keeps the shape of a picture from every side', () => {
    const l = figure([picture('p', 50, 40, 60, 48)]);
    const shape = panelShapeAt(l, byId(l, 'p'), WS)!;
    for (const [handle, x, y] of [['e', 130, 0], ['s', 0, 110], ['w', 30, 0], ['n', 0, 30], ['ne', 120, 30], ['sw', 40, 100]] as const) {
      const b = resizedPanelBox(byId(l, 'p'), handle, x, y, { ...free, min: minPanelSizeMm(byId(l, 'p')), shape });
      const rect = figurePanelContentRect(l, { ...byId(l, 'p'), ...b });
      expect(rect.w / rect.h, handle).toBeCloseTo(4 / 3, 3);
      if (handle.includes('w')) expect(b.xMm + b.widthMm).toBeCloseTo(110, 5);
      if (handle.includes('n')) expect(b.yMm + b.heightMm).toBeCloseTo(88, 5);
    }
  });

  it('lengthens the page when a panel is dragged past its bottom, and frees a layout grid', () => {
    const l = figure([graph('a', 4, 4, 80, 60), graph('b', 90, 4, 80, 60)], { template: { id: 'grid-1x2', cols: [1, 1], rows: [1], cells: [] } });
    const out = setPanelBox(l, 'a', { xMm: 4, yMm: 4, widthMm: 80, heightMm: 140 });
    expect(out.heightMm).toBeCloseTo(144 + l.marginMm.bottom, 1);
    expect(out.template).toBeUndefined();
    expect(byId(out, 'b')).toEqual(byId(l, 'b'));
    expect(setPanelBox(l, 'a', { xMm: 4, yMm: 4, widthMm: 60, heightMm: 50 }).heightMm).toBe(l.heightMm);
  });

  it('sets an exact size; the other side follows for a picture, and it stays on the page', () => {
    const l = figure([picture('p', 100, 4, 60, 48), graph('g', 4, 4, 80, 60)]);
    const wide = byId(setPanelSize(l, 'p', { widthMm: 90 }, WS), 'p');
    expect(wide.widthMm).toBe(90);
    expect(wide.xMm).toBe(84);
    expect(figurePanelContentRect(l, wide).w / figurePanelContentRect(l, wide).h).toBeCloseTo(4 / 3, 2);
    expect(byId(setPanelSize(l, 'p', { heightMm: 40 }, WS), 'p').heightMm).toBe(40);
    expect(byId(setPanelSize(l, 'g', { heightMm: 40 }, WS), 'g')).toMatchObject({ widthMm: 80, heightMm: 40 });
    expect(byId(setPanelSize(l, 'g', { widthMm: 2 }, WS), 'g').widthMm).toBe(30);
  });
});

describe('drawings that keep their sizes on a figure', () => {
  const sizes = (l: LayoutSpec) => {
    const n = nodesOf(l).find((x) => x.kind === 'vector') as Extract<SceneNode, { kind: 'vector' }>;
    let text = 0;
    const walk = (items: typeof n.drawing.items) => items.forEach((i) => (i.type === 'group' ? walk(i.items) : i.type === 'text' && (text = i.fontSize * Math.abs(i.transform?.[3] ?? 1))));
    walk(n.drawing.items);
    return { text: (text * n.width) / n.drawing.viewBox.width, w: n.width, h: n.height };
  };

  it('text stays at the size of the file while the panel changes, with no white space beside it', () => {
    const l0 = figure([diagram('d', 4, 4, 60, 45)]);
    const scale = drawingKeepScale(l0, byId(l0, 'd'), WS)!;
    expect(scale).toBeCloseTo(1, 5);
    let l = setDrawingKeepSizes(l0, 'd', { scale }, WS);
    expect(byId(l, 'd').widthMm).toBe(60);
    for (const w of [60, 75, 120]) {
      l = setPanelSize(l, 'd', { widthMm: w }, WS);
      const s = sizes(l);
      expect(s.text).toBeCloseTo(3, 2);
      const rect = figurePanelContentRect(l, byId(l, 'd'));
      expect(s.w).toBeCloseTo(rect.w, 1);
      expect(s.h).toBeCloseTo(rect.h, 1);
      expect(panelKeptTextShare(l, byId(l, 'd'), WS)).toBeCloseTo(1, 5);
    }
    // Too small for its labels: they shrink, and the card can say so.
    expect(panelKeptTextShare(l, { ...byId(l, 'd'), widthMm: 14, heightMm: 12 }, WS)!).toBeLessThan(0.8);
  });

  it('a file without a size keeps the size its text has now; turning it off scales everything again', () => {
    const l0 = figure([diagram('d', 4, 4, 60, 45, 'nosize')]);
    const now = sizes(l0).text;
    const on = setDrawingKeepSizes(l0, 'd', { scale: drawingKeepScale(l0, byId(l0, 'd'), WS)! }, WS);
    expect(sizes(on).text).toBeCloseTo(now, 3);
    const big = setPanelSize(on, 'd', { widthMm: 120 }, WS);
    expect(sizes(big).text).toBeCloseTo(now, 3);
    const off = setDrawingKeepSizes(big, 'd', undefined, WS);
    expect(byId(off, 'd').content).not.toHaveProperty('keepSizes');
    expect(sizes(off).text).toBeGreaterThan(1.8 * now);
  });
});
