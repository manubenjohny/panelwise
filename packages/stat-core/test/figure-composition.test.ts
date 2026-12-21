import { describe, expect, it } from 'vitest';
import {
  buildLayoutScene,
  buildPlotScene,
  computeAlignedInsets,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  findPanelLegend,
  fitPicture,
  legendOffsetAfterDrag,
  formatScaleBarLabel,
  layoutPanelLetters,
  niceScaleBarLength,
  parseWorkspace,
  renderSceneToSvg,
  sceneContentBounds,
  type ColumnTable,
  type LayoutPanel,
  type LayoutSpec,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type SigCurveWorkspace,
  type XYTable,
} from '../src/index.js';

function allNodes(doc: SceneDocument, layerId?: string): Array<{ n: SceneNode; tx: number; ty: number }> {
  const out: Array<{ n: SceneNode; tx: number; ty: number }> = [];
  const walk = (n: SceneNode, tx: number, ty: number) => {
    out.push({ n, tx, ty });
    if (n.kind === 'group') n.children.forEach((c) => walk(c, tx + (n.translateX ?? 0), ty + (n.translateY ?? 0)));
  };
  for (const l of doc.layers) if (!layerId || l.id === layerId) l.nodes.forEach((n) => walk(n, 0, 0));
  return out;
}

function byId(doc: SceneDocument, idSuffix: string) {
  return allNodes(doc).filter((e) => e.n.id === idSuffix || (e.n.id ?? '').endsWith(`-${idSuffix}`));
}

const small: ColumnTable = {
  id: 't-small',
  name: 'Small',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'a', name: 'Ctrl', values: [0.1, 0.2, 0.3] },
    { id: 'b', name: 'Drug', values: [0.4, 0.5, 0.45] },
  ],
};
const huge: ColumnTable = {
  id: 't-huge',
  name: 'Huge',
  kind: 'column',
  exclusions: [],
  // Luminescence-sized counts: tick labels need all eight digits ("10150000"), so they are wide.
  // (120000–270000 used to give wide "1.5×10^5" labels; typeset "1.5×10⁵" now fits the default margin.)
  columns: [
    { id: 'a', name: 'Ctrl', values: [10120000, 10150000, 10180000] },
    { id: 'b', name: 'Drug', values: [10250000, 10260000, 10270000] },
  ],
  yTitle: 'Fluorescence intensity',
};
const xyTable: XYTable = {
  id: 't-xy',
  name: 'Dose',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  xFormat: 'numbers',
  subcolumnCount: 3,
  exclusions: [],
  xValues: [0, 10, 20, 30, 40],
  series: [{ id: 's', name: 'Cell', subcolumns: [[0, 1, 2], [5, 6, 7], [-3, -2, -1], [8, 9, 10], [2, 3, 4]] }],
  xTitle: 'Time',
  xUnits: 'ms',
  yTitle: 'Current',
  yUnits: 'pA',
};

function plot(id: string, sourceId: string, kind: PlotSpec['kind'], patch: Partial<PlotSpec> = {}): PlotSpec {
  return { ...createDefaultPlotSpec({ id, name: id, kind, sourceId }), ...patch };
}

function workspace(layout: LayoutSpec, plots: PlotSpec[], extra: Partial<SigCurveWorkspace> = {}): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'WS' });
  return { ...ws, tables: [small, huge, xyTable], plots, layouts: [layout], ...extra };
}

function figure(panels: LayoutPanel[], patch: Partial<LayoutSpec> = {}): LayoutSpec {
  return { ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 183, heightMm: 140 }), panels, ...patch };
}

function panelContentMinX(doc: SceneDocument, panelId: string): number {
  const sub: SceneDocument = {
    ...doc,
    layers: doc.layers.map((l) => ({
      ...l,
      nodes: l.nodes.filter((n) => n.kind === 'group' && n.dataAttr?.panelId === panelId),
    })),
  };
  return sceneContentBounds(sub)!.minX;
}

function panelBoxes(doc: SceneDocument) {
  const m = new Map<string, { x: number; y: number; width: number; height: number }>();
  for (const p of doc.metadata?.panels ?? []) if (p.plotBoxMm) m.set(p.panelId, p.plotBoxMm);
  return m;
}

describe('axis alignment across figure panels', () => {
  const plots = [plot('p-small', 't-small', 'column'), plot('p-huge', 't-huge', 'column'), plot('p-xy', 't-xy', 'xy')];
  const panels: LayoutPanel[] = [
    { id: 'A', plotId: 'p-small', xMm: 4, yMm: 4, widthMm: 80, heightMm: 60 },
    { id: 'B', plotId: 'p-huge', xMm: 4, yMm: 70, widthMm: 80, heightMm: 60 },
    { id: 'C', plotId: 'p-xy', xMm: 90, yMm: 70, widthMm: 70, heightMm: 60 },
  ];

  it('without alignment, a column graph and an XY graph stacked in a column have different y-axis positions', () => {
    const stacked: LayoutPanel[] = [
      { id: 'A', plotId: 'p-small', xMm: 4, yMm: 4, widthMm: 80, heightMm: 60 },
      { id: 'X', plotId: 'p-xy', xMm: 4, yMm: 70, widthMm: 80, heightMm: 60 },
    ];
    const off = panelBoxes(buildLayoutScene(figure(stacked, { alignAxes: false }), workspace(figure(stacked), plots)));
    expect(Math.abs(off.get('A')!.x - off.get('X')!.x)).toBeGreaterThan(0.3);
    const on = panelBoxes(buildLayoutScene(figure(stacked, { alignAxes: true }), workspace(figure(stacked), plots)));
    expect(on.get('A')!.x).toBeCloseTo(on.get('X')!.x, 1);
    expect(on.get('A')!.x + on.get('A')!.width).toBeCloseTo(on.get('X')!.x + on.get('X')!.width, 1);
  });

  it('with alignment, column-mates share the y-axis x and row-mates share the x-axis y', () => {
    const layout = figure(panels, { alignAxes: true });
    const doc = buildLayoutScene(layout, workspace(layout, plots));
    const boxes = panelBoxes(doc);
    const a = boxes.get('A')!;
    const b = boxes.get('B')!;
    const c = boxes.get('C')!;
    expect(a.x).toBeCloseTo(b.x, 1);
    // Same column and width → same plot width.
    expect(a.width).toBeCloseTo(b.width, 1);
    // B and C share a bottom edge → shared x-axis line.
    expect(b.y + b.height).toBeCloseTo(c.y + c.height, 1);
    // And their top edge → same plot height.
    expect(b.y).toBeCloseTo(c.y, 1);
    // The huge tick labels of B no longer stick out past the panel's left edge.
    expect(panelContentMinX(doc, 'B')).toBeGreaterThanOrEqual(4 - 0.05);
    // A moved its axis right to line up with B.
    expect(a.x).toBeGreaterThan(panelBoxes(buildLayoutScene(figure(panels, { alignAxes: false }), workspace(layout, plots))).get('A')!.x + 1);
  });

  it('plot-size groups make plot areas identical', () => {
    const layout = figure(
      [
        { id: 'A', plotId: 'p-small', xMm: 4, yMm: 4, widthMm: 80, heightMm: 60, plotSizeGroup: 'g' },
        { id: 'C', plotId: 'p-xy', xMm: 100, yMm: 20, widthMm: 60, heightMm: 50, plotSizeGroup: 'g' },
      ],
      { alignAxes: true },
    );
    const boxes = panelBoxes(buildLayoutScene(layout, workspace(layout, plots)));
    expect(boxes.get('A')!.width).toBeCloseTo(boxes.get('C')!.width, 1);
    expect(boxes.get('A')!.height).toBeCloseTo(boxes.get('C')!.height, 1);
  });

  it('computeAlignedInsets takes the largest inset in a column', () => {
    const forced = computeAlignedInsets([
      { id: 'a', rect: { x: 0, y: 0, w: 50, h: 40 }, needed: { left: 10, top: 2, right: 3, bottom: 9 } },
      { id: 'b', rect: { x: 0.5, y: 45, w: 50, h: 40 }, needed: { left: 14, top: 2, right: 3, bottom: 9 } },
    ]);
    expect(forced.get('a')!.left).toBeCloseTo(14.5, 6);
    expect(forced.get('b')!.left).toBeCloseTo(14, 6);
  });
});

describe('panel letters', () => {
  it('follow reading order, not z-order, and agree between helper and rendered figure', () => {
    const plots = [plot('p1', 't-small', 'column'), plot('p2', 't-huge', 'column')];
    const layout = figure(
      [
        { id: 'first', plotId: 'p1', xMm: 4, yMm: 4, widthMm: 60, heightMm: 50, zIndex: 5 },
        { id: 'note', plotId: '', xMm: 70, yMm: 4, widthMm: 40, heightMm: 10, content: { kind: 'text', text: 'Key' } },
        { id: 'second', plotId: 'p2', xMm: 4, yMm: 60, widthMm: 60, heightMm: 50, zIndex: 1 },
      ],
      { panelLabelStyle: 'lowercase-bold' },
    );
    const letters = layoutPanelLetters(layout);
    expect(letters.get('first')).toBe('a');
    expect(letters.get('note')).toBe('');
    expect(letters.get('second')).toBe('b');
    const doc = buildLayoutScene(layout, workspace(layout, plots));
    const labels = allNodes(doc, 'annotations').filter((e) => e.n.dataAttr?.role === 'panel-label');
    const byPanel = new Map(labels.map((e) => [e.n.dataAttr!.panelId, (e.n as { text: string }).text]));
    expect(byPanel.get('first')).toBe('a');
    expect(byPanel.get('second')).toBe('b');
    expect(byPanel.has('note')).toBe(false);
  });
});

describe('per-axis styles, scale bars and offset axes', () => {
  const base = plot('p', 't-xy', 'xy', { widthMm: 80, heightMm: 60 });
  const styles = ['axis', 'scale_bar', 'hidden'] as const;

  for (const xs of styles) {
    for (const ys of styles) {
      it(`x ${xs} / y ${ys}`, () => {
        const spec = { ...base, xAxis: { ...base.xAxis, style: xs }, yAxis: { ...base.yAxis, style: ys } };
        const doc = buildPlotScene(spec, xyTable);
        const axes = allNodes(doc, 'axes');
        const has = (id: string) => axes.some((e) => e.n.id === id);
        const bar = (axis: 'x' | 'y') => axes.some((e) => e.n.dataAttr?.role === 'scale-bar' && e.n.dataAttr.axis === axis);
        expect(has('axis-x')).toBe(xs === 'axis');
        expect(has('axis-y')).toBe(ys === 'axis');
        expect(has('axis-x-title')).toBe(xs === 'axis');
        expect(has('axis-y-title')).toBe(ys === 'axis');
        expect(bar('x')).toBe(xs === 'scale_bar');
        expect(bar('y')).toBe(ys === 'scale_bar');
        // Data is still drawn.
        expect(allNodes(doc, 'data-points').length).toBeGreaterThan(0);
      });
    }
  }

  it('scale bars have the set length in data units converted to mm', () => {
    const spec = {
      ...base,
      xAxis: { ...base.xAxis, style: 'scale_bar' as const, scaleBar: { length: 10, unit: 'ms' } },
      yAxis: { ...base.yAxis, style: 'scale_bar' as const, scaleBar: { length: 5, unit: 'pA' } },
    };
    const doc = buildPlotScene(spec, xyTable);
    const box = doc.metadata!.plotBoxMm!;
    const xd = doc.metadata!.xDomain!;
    const yd = doc.metadata!.yDomain!;
    const xBar = allNodes(doc, 'axes').find((e) => e.n.id?.endsWith('scalebar-x'))!.n as { x1: number; x2: number };
    const yBar = allNodes(doc, 'axes').find((e) => e.n.id?.endsWith('scalebar-y'))!.n as { y1: number; y2: number };
    expect(Math.abs(xBar.x2 - xBar.x1)).toBeCloseTo((10 / (xd.max - xd.min)) * box.width, 3);
    expect(Math.abs(yBar.y2 - yBar.y1)).toBeCloseTo((5 / (yd.max - yd.min)) * box.height, 3);
    const labels = allNodes(doc, 'axes').filter((e) => e.n.dataAttr?.role === 'scale-bar-label').map((e) => (e.n as { text: string }).text);
    expect(labels).toEqual(expect.arrayContaining(['10 ms', '5 pA']));
  });

  it('auto bar lengths are 1, 2 or 5 × 10ⁿ', () => {
    expect(niceScaleBarLength(470)).toBe(50);
    expect(niceScaleBarLength(1000, 0.25)).toBe(200);
    expect(niceScaleBarLength(0.37)).toBe(0.05);
    expect(niceScaleBarLength(12)).toBe(2);
    expect(formatScaleBarLabel(2000, 'pA')).toBe('2 nA');
    expect(formatScaleBarLabel(50, 'ms')).toBe('50 ms');
  });

  it('legacy graph-wide axisStyle still produces scale bars and no axes', () => {
    const doc = buildPlotScene({ ...base, axisStyle: 'scale_bars' }, xyTable);
    const axes = allNodes(doc, 'axes');
    expect(axes.some((e) => e.n.id === 'axis-x' || e.n.id === 'axis-y')).toBe(false);
    expect(axes.filter((e) => e.n.dataAttr?.role === 'scale-bar').length).toBe(2);
    expect(parseWorkspace(workspace(figure([]), [{ ...base, axisStyle: 'scale_bars' }])).plots[0].axisStyle).toBe('scale_bars');
  });

  it('offset axes move the axis lines out by the set distance and leave a gap at the origin', () => {
    const spec = {
      ...base,
      xAxis: { ...base.xAxis, offsetMm: 2, trimToTicks: false },
      yAxis: { ...base.yAxis, offsetMm: 2, trimToTicks: false },
    };
    const doc = buildPlotScene(spec, xyTable);
    const box = doc.metadata!.plotBoxMm!;
    const yLine = allNodes(doc, 'axes').find((e) => e.n.id === 'axis-y')!;
    const xLine = allNodes(doc, 'axes').find((e) => e.n.id === 'axis-x')!;
    const y = yLine.n as { x1: number; y1: number; y2: number };
    const x = xLine.n as { y1: number; x1: number; x2: number };
    expect(y.x1 + yLine.tx).toBeCloseTo(box.x - 2, 3);
    expect(x.y1 + xLine.ty).toBeCloseTo(box.y + box.height + 2, 3);
    // Gap: the y axis stops at the plot bottom, the x axis starts at the plot left.
    expect(Math.max(y.y1, y.y2) + yLine.ty).toBeCloseTo(box.y + box.height, 3);
    expect(Math.min(x.x1, x.x2) + xLine.tx).toBeCloseTo(box.x, 3);
  });

  it('trimmed axes span first to last tick', () => {
    const spec = { ...base, xAxis: { ...base.xAxis, offsetMm: 1.5 }, yAxis: { ...base.yAxis, offsetMm: 1.5 } };
    const doc = buildPlotScene(spec, xyTable);
    const axes = allNodes(doc, 'axes');
    const yLine = axes.find((e) => e.n.id === 'axis-y')!.n as { y1: number; y2: number; x1: number };
    const tickYs = axes
      .filter((e) => e.n.kind === 'line' && e.n.id === undefined && (e.n as { x2: number }).x2 === yLine.x1 && (e.n as { y1: number; y2: number }).y1 === (e.n as { y2: number }).y2)
      .map((e) => (e.n as { y1: number }).y1);
    expect(tickYs.length).toBeGreaterThan(1);
    expect(Math.min(yLine.y1, yLine.y2)).toBeCloseTo(Math.min(...tickYs), 3);
    expect(Math.max(yLine.y1, yLine.y2)).toBeCloseTo(Math.max(...tickYs), 3);
  });
});

describe('image, text, diagram and shape panels', () => {
  // 2×1 PNG (red, blue)
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGP4z8DwnwEIAA/2Af9Ii+gzAAAAAElFTkSuQmCC';

  it('fitPicture keeps the aspect ratio for contain and crops for cover', () => {
    const c = fitPicture(200, 100, { x: 0, y: 0, w: 50, h: 50 }, 'contain')!;
    expect(c.dest.w).toBeCloseTo(50);
    expect(c.dest.h).toBeCloseTo(25);
    const v = fitPicture(200, 100, { x: 0, y: 0, w: 50, h: 50 }, 'cover')!;
    expect(v.dest.h).toBeCloseTo(50);
    expect(v.source.w).toBeCloseTo(100);
    expect(v.source.x).toBeCloseTo(50);
  });

  it('draws an image panel with a calibrated scale bar and exports it in SVG', () => {
    const layout = figure([
      {
        id: 'img',
        plotId: '',
        xMm: 10,
        yMm: 10,
        widthMm: 40,
        heightMm: 20,
        content: { kind: 'image', assetId: 'a1', scaleBar: { visible: true, umPerPixel: 0.5, lengthUm: 0.5 } },
      },
    ]);
    const ws = workspace(layout, [], {
      assets: [{ id: 'a1', name: 'cells.png', mimeType: 'image/png', widthPx: 2, heightPx: 1, data: png }],
    });
    expect(parseWorkspace(ws).assets?.[0].name).toBe('cells.png');
    const doc = buildLayoutScene(layout, ws);
    const img = allNodes(doc).find((e) => e.n.kind === 'image')!;
    // A lettered picture keeps a strip above it for its letter (8 pt + 1.2 mm), so the 2:1
    // image fits the 40 × (20 − strip) mm area by height.
    const strip = 8 * (25.4 / 72) + 1.2;
    const h = 20 - strip;
    expect(img.n.kind === 'image' && img.n.height).toBeCloseTo(h, 3);
    expect(img.n.kind === 'image' && img.n.width).toBeCloseTo(2 * h, 3);
    const label = allNodes(doc).find((e) => e.n.dataAttr?.role === 'panel-label' || ('text' in e.n && e.n.text === 'a'));
    expect(label).toBeDefined();
    const bar = allNodes(doc).find((e) => e.n.dataAttr?.role === 'image-scale-bar')!.n as { width: number };
    // 0.5 µm at 0.5 µm/px = 1 px = half the drawn image width.
    expect(bar.width).toBeCloseTo(h, 3);
    const svg = renderSceneToSvg(doc);
    expect(svg).toContain('xlink:href="data:image/png;base64,');
    expect(svg).toContain('xmlns:xlink');
  });

  it('text and shape panels render without letters; diagram panels stay vector', () => {
    const svgSrc =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><rect x="5" y="5" width="40" height="20" fill="#336699"/><path d="M50 10 C60 0 80 0 90 10" stroke="#000" fill="none"/></svg>';
    const b64 = Buffer.from(svgSrc, 'utf8').toString('base64');
    const layout = figure([
      { id: 'd', plotId: '', xMm: 4, yMm: 4, widthMm: 60, heightMm: 30, content: { kind: 'diagram', assetId: 'svg1' } },
      { id: 't', plotId: '', xMm: 70, yMm: 4, widthMm: 40, heightMm: 12, content: { kind: 'text', text: 'Control\nDrug', bold: true } },
      { id: 's', plotId: '', xMm: 70, yMm: 20, widthMm: 30, heightMm: 6, content: { kind: 'shape', shape: 'arrow', label: 'stim' } },
    ]);
    const ws = workspace(layout, [], {
      assets: [{ id: 'svg1', name: 'schematic.svg', mimeType: 'image/svg+xml', data: b64 }],
    });
    const doc = buildLayoutScene(layout, ws);
    expect(allNodes(doc).some((e) => e.n.kind === 'vector')).toBe(true);
    const texts = allNodes(doc).filter((e) => e.n.dataAttr?.role === 'panel-text').map((e) => (e.n as { text: string }).text);
    expect(texts).toEqual(['Control', 'Drug']);
    const labels = allNodes(doc, 'annotations').filter((e) => e.n.dataAttr?.role === 'panel-label');
    expect(labels.map((e) => e.n.dataAttr!.panelId)).toEqual(['d']);
    const svg = renderSceneToSvg(doc);
    expect(svg).toContain('<path');
    expect(svg).not.toContain('<image');
  });
});

describe('baseline line', () => {
  it('draws a dashed zero line across the plot area of an XY graph', () => {
    const spec = { ...plot('p', 't-xy', 'xy'), baseline: { visible: true, dashed: true } };
    const doc = buildPlotScene(spec, xyTable);
    const line = allNodes(doc, 'grid').find((e) => e.n.id === 'baseline')!.n as { x1: number; x2: number; y1: number; strokeDasharray?: number[] };
    const box = doc.metadata!.plotBoxMm!;
    const yd = doc.metadata!.yDomain!;
    expect(line.x1).toBeCloseTo(box.x);
    expect(line.x2).toBeCloseTo(box.x + box.width);
    expect(line.y1).toBeCloseTo(box.y + box.height * (1 - (0 - yd.min) / (yd.max - yd.min)), 3);
    expect(line.strokeDasharray).toEqual([1.2, 1]);
  });
});

describe('dragging a legend in a figure', () => {
  it('finds the legend of a graph panel and converts a page drag into legend.offsetMm', () => {
    const xy2: XYTable = { ...xyTable, series: [...xyTable.series, { ...xyTable.series[0], id: 's2', name: 'Drug' }] };
    const p = plot('p-leg', 't-xy', 'xy', { legend: { ...plot('x', 't-xy', 'xy').legend, show: true } });
    const layout = figure([{ id: 'G', plotId: 'p-leg', xMm: 10, yMm: 10, widthMm: 80, heightMm: 60 }], { alignAxes: true });
    const ws = { ...workspace(layout, [p]), tables: [small, huge, xy2] };
    const doc = buildLayoutScene(layout, ws);
    const hit = findPanelLegend(doc, 'G');
    expect(hit).not.toBeNull();
    // The legend box sits inside the panel on the page.
    expect(hit!.bounds.x).toBeGreaterThanOrEqual(10);
    expect(hit!.bounds.y).toBeGreaterThanOrEqual(10);
    const panel = layout.panels[0];
    // Drawn at the graph's own size: page mm = graph mm.
    const moved = legendOffsetAfterDrag(hit!, -5, 3, panel);
    expect(moved.x).toBeCloseTo(hit!.offsetMm.x - 5, 2);
    expect(moved.y).toBeCloseTo(hit!.offsetMm.y + 3, 2);
    // A panel drawn at half the graph's size: the same page drag moves the legend twice as far in graph mm.
    const scaled = legendOffsetAfterDrag(hit!, -5, 3, panel, 0.5);
    expect(scaled.x).toBeCloseTo(hit!.offsetMm.x - 10, 2);
    expect(scaled.y).toBeCloseTo(hit!.offsetMm.y + 6, 2);
    // It cannot leave the panel.
    const far = legendOffsetAfterDrag(hit!, -500, 0, panel);
    expect(far.x).toBeCloseTo(hit!.offsetMm.x - (hit!.bounds.x - 10), 2);
    // Writing the offset and re-rendering puts the legend there.
    const p2 = { ...p, legend: { ...p.legend, position: 'custom' as const, offsetMm: moved } };
    const doc2 = buildLayoutScene(layout, { ...ws, plots: [p2] });
    const hit2 = findPanelLegend(doc2, 'G')!;
    expect(hit2.offsetMm.x).toBeCloseTo(moved.x, 1);
    expect(hit2.offsetMm.y).toBeCloseTo(moved.y, 1);
  });
});
