import { describe, expect, it } from 'vitest';
import {
  buildDiagramPanelScene,
  changeDrawingPieces,
  describeDrawingPieces,
  drawingEditCounts,
  drawingPieceScale,
  drawingWithEdits,
  findDrawingPiece,
  fittingDrawingEdits,
  moveDrawingPieces,
  pieceFingerprint,
  renderSceneToSvg,
  resetDrawingPieces,
  resolveDiagramDrawing,
  setDrawingEdits,
  LayoutSpecSchema,
  type DiagramPanelContent,
  type DrawingPieceEdit,
  type LayoutPanel,
  type LayoutSpec,
  type VectorDrawing,
  type VectorItem,
  type WorkspaceAsset,
} from '../src/index.js';

const line = (x1: number, y1: number, x2: number, y2: number, color = '#000000'): VectorItem => ({
  type: 'path',
  stroke: { paint: { type: 'solid', color }, width: 0.3 },
  commands: [
    { op: 'M', x: x1, y: y1 },
    { op: 'L', x: x2, y: y2 },
  ],
});
const box = (x: number, y: number, w: number, h: number, color: string): VectorItem => ({
  type: 'path',
  fill: { type: 'solid', color },
  commands: [
    { op: 'M', x, y },
    { op: 'L', x: x + w, y },
    { op: 'L', x: x + w, y: y + h },
    { op: 'L', x, y: y + h },
    { op: 'Z' },
  ],
});
const label = (x: number, y: number, text: string): VectorItem => ({ type: 'text', x, y, text, fontSize: 3, anchor: 'middle', fill: { type: 'solid', color: '#000000' } });

/** A plot (axes, ticks, labels, a curve) with a legend inside a group that is drawn at double size. */
const drawingOf = (title = 'Open probability'): VectorDrawing => ({
  viewBox: { x: 0, y: 0, width: 80, height: 60 },
  intrinsicWidthMm: 80,
  intrinsicHeightMm: 60,
  items: [
    line(15, 5, 15, 45), // 0
    line(15, 45, 75, 45), // 1
    {
      type: 'group', // 2
      items: [20, 30, 40, 50, 60, 70].flatMap((x, i) => [line(x, 45, x, 46.5), label(x, 51, String(i))]),
    },
    label(45, 58, 'Time (s)'), // 3
    label(45, 4, title), // 4
    line(20, 40, 70, 12, '#c2255c'), // 5
    {
      type: 'group', // 6
      transform: [2, 0, 0, 2, 40, 10],
      items: [box(0, 0, 2, 2, '#0b7285'), { type: 'text', x: 3, y: 1.6, text: 'wild type', fontSize: 1.5, fill: { type: 'solid', color: '#000000' } }],
    },
  ],
});

const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64');
const assetsOf = (d: VectorDrawing, id = 'vec'): WorkspaceAsset[] => [
  { id: 'src', name: 'plot.svg', mimeType: 'image/svg+xml', data: b64('<svg/>') } as WorkspaceAsset,
  { id, name: 'plot.svg', mimeType: 'application/vnd.sigcurve.vector+json', data: b64(JSON.stringify(d)) } as WorkspaceAsset,
];
const ws = { assets: assetsOf(drawingOf()) };

const contentOf = (over: Partial<DiagramPanelContent> = {}): DiagramPanelContent => ({ kind: 'diagram', assetId: 'src', drawingAssetId: 'vec', fit: 'contain', ...over });
const panelOf = (content: DiagramPanelContent, over: Partial<LayoutPanel> = {}): LayoutPanel =>
  ({ id: 'p1', plotId: '', xMm: 10, yMm: 10, widthMm: 80, heightMm: 60, showLabel: false, content, ...over }) as LayoutPanel;
const layoutOf = (panel: LayoutPanel): LayoutSpec =>
  ({ id: 'fig', name: 'Figure 1', widthMm: 180, heightMm: 120, marginMm: { top: 5, right: 5, bottom: 5, left: 5 }, gapMm: 4, panels: [panel] }) as LayoutSpec;

const TITLE = { piece: '4', was: 't:Open probability' };
const CURVE = { piece: '5', was: 'p:2' };
const SWATCH = { piece: '6.0', was: 'p:5' };
const LEGEND = { piece: '6.1', was: 't:wild type' };

/** Where each piece is drawn on the page (panel mm) and how: boxes of paths, anchors and sizes of texts. */
function drawnIn(content: DiagramPanelContent, w = 80, h = 60, assets = ws) {
  const scene = buildDiagramPanelScene(assets, 'p1', content, w, h);
  const node = scene.layers.flatMap((l) => l.nodes).find((n) => n.kind === 'vector');
  if (!node || node.kind !== 'vector') throw new Error('no drawing');
  const src = node.sourceRect ?? { x: 0, y: 0, width: node.drawing.viewBox.width, height: node.drawing.viewBox.height };
  const sx = node.width / src.width;
  const sy = node.height / src.height;
  const out = new Map<string, { x: number; y: number; x1?: number; y1?: number; size?: number; item: VectorItem }>();
  const walk = (items: VectorItem[], m: number[]) => {
    for (const it of items) {
      const t = it.transform ?? [1, 0, 0, 1, 0, 0];
      const n = [m[0] * t[0] + m[2] * t[1], m[1] * t[0] + m[3] * t[1], m[0] * t[2] + m[2] * t[3], m[1] * t[2] + m[3] * t[3], m[0] * t[4] + m[2] * t[5] + m[4], m[1] * t[4] + m[3] * t[5] + m[5]];
      const at = (x: number, y: number) => [(n[0] * x + n[2] * y + n[4] - src.x) * sx + node.x, (n[1] * x + n[3] * y + n[5] - src.y) * sy + node.y];
      if (it.type === 'group') walk(it.items, n);
      else if (it.type === 'path') {
        const pts = it.commands.filter((c) => c.op !== 'Z').map((c) => at((c as { x: number }).x, (c as { y: number }).y));
        out.set(it.piece!, { x: Math.min(...pts.map((p) => p[0])), y: Math.min(...pts.map((p) => p[1])), x1: Math.max(...pts.map((p) => p[0])), y1: Math.max(...pts.map((p) => p[1])), item: it });
      } else if (it.type === 'text') {
        const [x, y] = at(it.x, it.y);
        out.set(it.piece!, { x, y, size: it.fontSize * Math.hypot(n[2], n[3]) * sy, item: it });
      }
    }
  };
  walk(node.drawing.items, [1, 0, 0, 1, 0, 0]);
  return out;
}

describe('pieces of a drawing', () => {
  it('each has a name that says where it is, and a short note of what it is', () => {
    const d = resolveDiagramDrawing(ws, contentOf())!;
    expect(d.items.map((i) => i.piece)).toEqual(['0', '1', '2', '3', '4', '5', '6']);
    expect(findDrawingPiece(d, '6.1')!.item).toMatchObject({ type: 'text', text: 'wild type' });
    expect(findDrawingPiece(d, '2.3')!.item).toMatchObject({ type: 'text', text: '1' });
    expect(findDrawingPiece(d, '9')).toBeNull();
    expect(findDrawingPiece(d, '6.7')).toBeNull();
    expect(pieceFingerprint(findDrawingPiece(d, '4')!.item)).toBe('t:Open probability');
    expect(pieceFingerprint(findDrawingPiece(d, '5')!.item)).toBe('p:2');
  });
});

describe('changing one piece', () => {
  it('a text gets other words, another size, font, weight and color; the file is not touched', () => {
    const edits = changeDrawingPieces(undefined, [TITLE], { text: 'Po', fontSize: 4, fontFamily: 'Georgia', bold: true, italic: true, fill: '#C2255C' });
    const d = resolveDiagramDrawing(ws, contentOf({ edits }))!;
    expect(findDrawingPiece(d, '4')!.item).toMatchObject({ text: 'Po', fontSize: 4, fontFamily: 'Georgia', fontWeight: 'bold', fontStyle: 'italic', fill: { type: 'solid', color: '#c2255c' } });
    const file = resolveDiagramDrawing(ws, contentOf())!;
    expect(findDrawingPiece(file, '4')!.item).toMatchObject({ text: 'Open probability', fontSize: 3 });
    // Everything else is the very same object: nothing is copied that did not change.
    expect(d.items[5]).toBe(file.items[5]);
    expect(d.items[6]).toBe(file.items[6]);
  });

  it('a line gets another color, thickness and dashes; a shape another fill or none', () => {
    let edits = changeDrawingPieces(undefined, [CURVE], { stroke: '#1c7ed6', strokeWidth: 0.6, dash: 'dashed' });
    edits = changeDrawingPieces(edits, [SWATCH], { fill: '#f08c00' });
    const d = resolveDiagramDrawing(ws, contentOf({ edits }))!;
    const curve = findDrawingPiece(d, '5')!.item;
    expect(curve).toMatchObject({ stroke: { paint: { type: 'solid', color: '#1c7ed6' }, width: 0.6 } });
    expect(curve.type === 'path' && curve.stroke?.dash).toEqual([expect.closeTo(2.4, 6), expect.closeTo(1.5, 6)]);
    expect(findDrawingPiece(d, '6.0')!.item).toMatchObject({ fill: { type: 'solid', color: '#f08c00' } });
    // Solid again: the dashes go, the rest stays.
    const solid = resolveDiagramDrawing(ws, contentOf({ edits: changeDrawingPieces(edits, [CURVE], { dash: 'solid' }) }))!;
    const again = findDrawingPiece(solid, '5')!.item;
    expect(again.type === 'path' && again.stroke?.dash).toBeUndefined();
    expect(again).toMatchObject({ stroke: { width: 0.6 } });
    // An outline for a shape that had none, when the edit says how thick.
    const outlined = resolveDiagramDrawing(ws, contentOf({ edits: changeDrawingPieces(undefined, [SWATCH], { stroke: '#000000', strokeWidth: 0.2 }) }))!;
    expect(findDrawingPiece(outlined, '6.0')!.item).toMatchObject({ stroke: { paint: { color: '#000000' }, width: 0.2 }, fill: { color: '#0b7285' } });
    // No fill and no line: nothing is left of it.
    const gone = resolveDiagramDrawing(ws, contentOf({ edits: changeDrawingPieces(undefined, [SWATCH], { fill: 'none' }) }))!;
    expect(findDrawingPiece(gone, '6.0')).toBeNull();
  });

  it('a piece taken out is gone, and the pieces after it keep their names', () => {
    const edits = changeDrawingPieces(undefined, [TITLE], { hidden: true });
    const d = resolveDiagramDrawing(ws, contentOf({ edits }))!;
    expect(findDrawingPiece(d, '4')).toBeNull();
    expect(findDrawingPiece(d, '5')!.item).toMatchObject({ type: 'path' });
    expect(findDrawingPiece(d, '6.1')!.item).toMatchObject({ text: 'wild type' });
    // A text with no words left is taken out as well.
    const empty = resolveDiagramDrawing(ws, contentOf({ edits: changeDrawingPieces(undefined, [LEGEND], { text: '  ' }) }))!;
    expect(findDrawingPiece(empty, '6.1')).toBeNull();
  });

  it('the same edits give the same drawing back, and a move alone changes nothing before it is drawn', () => {
    const edits = changeDrawingPieces(undefined, [TITLE], { text: 'Po' });
    const base = resolveDiagramDrawing(ws, contentOf())!;
    const a = drawingWithEdits(base, edits);
    const b = drawingWithEdits(base, moveDrawingPieces(edits, [TITLE], 3, 1));
    expect(b).toBe(a);
    expect(drawingWithEdits(base, moveDrawingPieces(undefined, [CURVE], 2, 2))).toBe(base);
  });
});

describe('moving a piece', () => {
  it('goes where it is put on the page, at any size of the panel, and nothing else moves', () => {
    const edits = moveDrawingPieces(undefined, [TITLE], 6, -2);
    for (const [w, h] of [
      [80, 60],
      [40, 30],
    ]) {
      const was = drawnIn(contentOf(), w, h);
      const now = drawnIn(contentOf({ edits }), w, h);
      const s = w / 80;
      expect(now.get('4')!.x - was.get('4')!.x).toBeCloseTo(6 * s, 4);
      expect(now.get('4')!.y - was.get('4')!.y).toBeCloseTo(-2 * s, 4);
      for (const id of ['0', '3', '5', '6.0', '6.1', '2.1']) {
        expect(now.get(id)!.x).toBeCloseTo(was.get(id)!.x, 6);
        expect(now.get(id)!.y).toBeCloseTo(was.get(id)!.y, 6);
      }
    }
  });

  it('a piece inside a group drawn at another size moves by the same distance on the page', () => {
    const edits = moveDrawingPieces(undefined, [LEGEND, SWATCH], 5, 3);
    const was = drawnIn(contentOf());
    const now = drawnIn(contentOf({ edits }));
    for (const id of ['6.0', '6.1']) {
      expect(now.get(id)!.x - was.get(id)!.x).toBeCloseTo(5, 4);
      expect(now.get(id)!.y - was.get(id)!.y).toBeCloseTo(3, 4);
    }
    // Its size is what it was.
    expect(now.get('6.1')!.size).toBeCloseTo(was.get('6.1')!.size!, 6);
    expect(now.get('6.0')!.x1! - now.get('6.0')!.x).toBeCloseTo(4, 4);
  });

  it('in a drawing that keeps its sizes, a move is that far at the size of its text, however the plot is stretched', () => {
    const edits = moveDrawingPieces(undefined, [TITLE, CURVE], 4, 2);
    for (const content of [contentOf({ keepSizes: { scale: 1 } }), contentOf({ keepSizes: { scale: 0.5 } }), contentOf({ keepSizes: { scale: 1 }, fit: 'stretch' })]) {
      const size: [number, number] = content.fit === 'stretch' ? [130, 60] : [80, 60];
      const was = drawnIn(content, ...size);
      const now = drawnIn({ ...content, edits }, ...size);
      const unit = content.keepSizes!.scale;
      for (const id of ['4', '5']) {
        expect(now.get(id)!.x - was.get(id)!.x).toBeCloseTo(4 * unit, 4);
        expect(now.get(id)!.y - was.get(id)!.y).toBeCloseTo(2 * unit, 4);
      }
      // The curve keeps its length and the axes stay where they were.
      expect(now.get('5')!.x1! - now.get('5')!.x).toBeCloseTo(was.get('5')!.x1! - was.get('5')!.x, 4);
      for (const id of ['0', '1', '3', '2.0']) expect(now.get(id)!.x).toBeCloseTo(was.get(id)!.x, 6);
      expect(drawingPieceScale(layoutOf(panelOf(content, { widthMm: size[0], heightMm: size[1] })), panelOf(content, { widthMm: size[0], heightMm: size[1] }), ws)).toMatchObject({ x: unit, y: unit });
    }
  });

  it('moves add up, and a move back to where it was leaves no edit', () => {
    let edits = moveDrawingPieces(undefined, [TITLE], 3, 1);
    edits = moveDrawingPieces(edits, [TITLE], 2, -4);
    expect(edits).toEqual([{ ...TITLE, dx: 5, dy: -3 }]);
    expect(moveDrawingPieces(edits, [TITLE], -5, 3)).toEqual([]);
  });

  it('a piece whose font was set keeps it when the panel writes its text in the figure font', () => {
    const edits = changeDrawingPieces(undefined, [TITLE], { fontFamily: 'Georgia' });
    const now = drawnIn(contentOf({ edits, figureFont: true }));
    expect(now.get('4')!.item).toMatchObject({ fontFamily: 'Georgia' });
    expect(now.get('3')!.item.type === 'text' && now.get('3')!.item.fontFamily).not.toBe('Georgia');
  });
});

describe('the list of edits', () => {
  it('a later change to the same piece joins its edit; taking a value away again shortens it; reset drops it', () => {
    let edits = changeDrawingPieces(undefined, [TITLE, LEGEND], { fill: '#c2255c' });
    edits = changeDrawingPieces(edits, [TITLE], { bold: true });
    expect(edits).toEqual([
      { ...TITLE, bold: true, fill: '#c2255c' },
      { ...LEGEND, fill: '#c2255c' },
    ]);
    edits = changeDrawingPieces(edits, [TITLE], { fill: undefined });
    expect(edits[0]).toEqual({ ...TITLE, bold: true });
    expect(changeDrawingPieces(edits, [TITLE], { bold: undefined })).toEqual([{ ...LEGEND, fill: '#c2255c' }]);
    expect(resetDrawingPieces(edits, [LEGEND])).toEqual([{ ...TITLE, bold: true }]);
    expect(resetDrawingPieces(edits, [TITLE, LEGEND])).toEqual([]);
  });

  it('is kept with the panel and read back by the file format', () => {
    const panel = panelOf(contentOf());
    const edits: DrawingPieceEdit[] = [{ ...TITLE, text: 'Po', dx: 2, dy: -1, fontSize: 4, bold: true, fill: '#c2255c' }, { ...CURVE, stroke: 'none' }, { piece: '6.0', hidden: true }];
    const layout = setDrawingEdits({ ...layoutOf(panel), journalPreset: 'single', panelLabelStyle: 'uppercase-bold', panelLabelFontSizePt: 8 } as LayoutSpec, 'p1', edits);
    expect(layout.panels[0].content).toMatchObject({ kind: 'diagram', edits });
    const read = LayoutSpecSchema.parse(JSON.parse(JSON.stringify(layout)));
    expect(read.panels[0].content).toMatchObject({ edits });
    const cleared = setDrawingEdits(layout, 'p1', []);
    expect(cleared.panels[0].content).not.toHaveProperty('edits');
    expect(() => LayoutSpecSchema.parse({ ...layout, panels: [{ ...layout.panels[0], content: { ...contentOf(), edits: [{ piece: 'x.1', hidden: true }] } }] })).toThrow();
  });
});

describe('a drawing that was sent again', () => {
  it('keeps the edits that still fit and leaves the others out, without losing them', () => {
    const edits = [...changeDrawingPieces(undefined, [TITLE], { text: 'Po' }), ...changeDrawingPieces(undefined, [CURVE], { stroke: '#1c7ed6' }), ...changeDrawingPieces(undefined, [{ piece: '6.4', was: 'p:5' }], { hidden: true })];
    const sent = drawingOf('Charge (pC)');
    (sent.items[5] as { commands: unknown[] }).commands.push({ op: 'L', x: 72, y: 11 });
    const later = { assets: assetsOf(sent, 'vec2') };
    const content = contentOf({ drawingAssetId: 'vec2', edits });
    const d = resolveDiagramDrawing(later, content)!;
    // The title has other words now and the curve another build: neither is touched.
    expect(findDrawingPiece(d, '4')!.item).toMatchObject({ text: 'Charge (pC)' });
    expect(findDrawingPiece(d, '5')!.item).toMatchObject({ stroke: { paint: { color: '#c2255c' } } });
    expect(drawingEditCounts(panelOf(content), later)).toEqual({ changed: 0, stale: 3 });
    expect(drawingEditCounts(panelOf(contentOf({ edits })), ws)).toEqual({ changed: 2, stale: 1 });
    expect(fittingDrawingEdits(resolveDiagramDrawing(ws, contentOf())!, edits).map((e) => e.piece)).toEqual(['4', '5']);
  });
});

describe('what the figure page is told about a piece', () => {
  it('its sizes in points on the page, at the size the panel has, and what it was in the file', () => {
    for (const [content, w, pt] of [
      [contentOf(), 80, 1],
      [contentOf(), 40, 0.5],
      [contentOf({ keepSizes: { scale: 1 } }), 40, 0.5 /* too small for its labels: they shrink */],
      [contentOf({ keepSizes: { scale: 0.75 } }), 120, 0.75],
    ] as Array<[DiagramPanelContent, number, number]>) {
      const panel = panelOf(content, { widthMm: w, heightMm: (w * 3) / 4 });
      const [title, legend, curve] = describeDrawingPieces(layoutOf(panel), panel, ws, ['4', '6.1', '5', '77']);
      const scale = drawingPieceScale(layoutOf(panel), panel, ws)!.sizes;
      if (pt !== 0.5 || !content.keepSizes) expect(scale).toBeCloseTo(pt, 6);
      expect(title).toMatchObject({ piece: '4', was: 't:Open probability', type: 'text', text: 'Open probability', bold: false, fill: '#000000', changed: false });
      expect(title.fontSizePt).toBeCloseTo((3 * scale * 72) / 25.4, 6);
      // The legend's group is drawn at double size.
      expect(legend.fontSizePt).toBeCloseTo((1.5 * 2 * scale * 72) / 25.4, 6);
      expect(curve).toMatchObject({ type: 'path', stroke: '#c2255c', fill: 'none', dash: 'solid' });
      expect(curve.strokeWidthPt).toBeCloseTo((0.3 * scale * 72) / 25.4, 6);
    }
  });

  it('a changed piece says so, shows what it is now, and still knows what it was', () => {
    const edits = changeDrawingPieces(undefined, [TITLE], { text: 'Po', bold: true, fontSize: 4 });
    const panel = panelOf(contentOf({ edits: changeDrawingPieces(edits, [CURVE], { dash: 'dotted' }) }));
    const [title, curve] = describeDrawingPieces(layoutOf(panel), panel, ws, ['4', '5']);
    expect(title).toMatchObject({ was: 't:Open probability', text: 'Po', bold: true, changed: true });
    expect(title.fontSizePt).toBeCloseTo((4 * 72) / 25.4, 6);
    expect(curve).toMatchObject({ dash: 'dotted', changed: true });
  });
});

describe('on screen and in an exported file', () => {
  const edits = [...changeDrawingPieces(undefined, [TITLE], { text: 'Po <open>' }), ...changeDrawingPieces(undefined, [CURVE], { stroke: '#1c7ed6' })];
  const scene = buildDiagramPanelScene(ws, 'p1', contentOf({ edits }), 80, 60);

  it('the page can tell the pieces of the drawing it asks about apart', () => {
    const svg = renderSceneToSvg(scene, { pieceIds: (d) => d.id === 'p1-diagram' });
    expect(svg).toMatch(/<text[^>]* data-piece="4"[^>]*>Po &lt;open&gt;<\/text>/);
    expect(svg).toMatch(/<path[^>]* stroke="#1c7ed6"[^>]* data-piece="5"/);
    expect(svg).toContain('data-piece="6.1"');
    expect(renderSceneToSvg(scene, { pieceIds: (d) => d.id === 'another' })).not.toContain('data-piece');
  });

  it('an exported file has the changes and none of the names', () => {
    const svg = renderSceneToSvg(scene);
    expect(svg).toContain('Po &lt;open&gt;');
    expect(svg).toContain('stroke="#1c7ed6"');
    expect(svg).not.toContain('Open probability');
    expect(svg).not.toContain('data-piece');
  });
});
