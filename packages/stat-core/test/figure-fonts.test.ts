/** The font and the text size of a figure, and a graph, a title, a text panel or a label with its own. */
import { describe, expect, it } from 'vitest';
import {
  FIGURE_FONTS,
  FIGURE_TEXT_SIZE_PT,
  PT_TO_MM,
  addDrawnPart,
  addIllustration,
  buildLayoutScene,
  buildPlotScene,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  defaultPart,
  estimateTextWidthMm,
  figureFontId,
  figureFontName,
  figureOfPlot,
  figureTextForAll,
  figureTextOwn,
  figureTextSizePt,
  figureTypography,
  fontKind,
  measuringIn,
  parseWorkspace,
  plotInFigure,
  plotInItsFigure,
  plotOwnFont,
  plotOwnFontSize,
  setPanelTitle,
  withPlotFont,
  withPlotFontSize,
  withPlotFontSizeOwn,
  type DataTable,
  type LabelPart,
  type LayoutPanel,
  type LayoutSpec,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type SigCurveWorkspace,
  type TextPanelContent,
} from '../src/index.js';

const [ARIAL, TIMES, COURIER] = FIGURE_FONTS.map((f) => f.id) as [string, string, string];

const table = {
  id: 'xy', name: 'Dose', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
  xValues: [0, 2500, 5000, 7500, 10000, 12500],
  series: [{ id: 'a', name: 'Group A', subcolumns: [[1000, 3000, 5000, 7000, 9000, 11000]] }],
} as unknown as DataTable;
const made = createDefaultPlotSpec({ id: 'plot-a', name: 'Dose', kind: 'xy', sourceId: 'xy' });
const PLOT: PlotSpec = { ...made, showTitle: true, title: 'Response', xAxis: { ...made.xAxis, title: 'Dose' }, yAxis: { ...made.yAxis, title: 'Peak' } };

const PANELS: LayoutPanel[] = [
  { id: 'a', plotId: 'plot-a', xMm: 5, yMm: 5, widthMm: 70, heightMm: 50 },
  { id: 't', plotId: '', xMm: 80, yMm: 5, widthMm: 50, heightMm: 20, content: { kind: 'text', text: 'Methods in brief' } },
  { id: 'd', plotId: '', xMm: 80, yMm: 30, widthMm: 50, heightMm: 30, content: { kind: 'illustration', illustrationId: 'ill' } },
];
const figure = (patch: Partial<LayoutSpec> = {}): LayoutSpec =>
  setPanelTitle({ ...createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', widthMm: 174, heightMm: 120 }), panels: PANELS, ...patch }, 'a', { text: 'Dose and response' });
const project = (plot: PlotSpec = PLOT, label: Partial<LabelPart['params']> = {}): SigCurveWorkspace => {
  let ws = { ...createEmptyWorkspace({ id: 'ws', name: 'Paper' }), tables: [table], plots: [plot] } as SigCurveWorkspace;
  ws = addIllustration(ws, { id: 'ill', name: 'Scheme', widthMm: 50, heightMm: 30 });
  const part = defaultPart('label', [25, 15]) as Omit<LabelPart, 'id' | 'name'>;
  return addDrawnPart(ws, 'ill', { ...part, params: { ...part.params, text: 'Pore', ...label } }).workspace;
};

type Text = Extract<SceneNode, { kind: 'text' }>;
function texts(doc: SceneDocument): Text[] {
  const out: Text[] = [];
  const walk = (nodes: readonly SceneNode[]) => {
    for (const n of nodes) {
      if (n.kind === 'group') walk(n.children);
      else if (n.kind === 'text') out.push(n);
    }
  };
  for (const layer of doc.layers) walk(layer.nodes);
  return out;
}
const role = (doc: SceneDocument, name: string): Text[] => texts(doc).filter((t) => t.dataAttr?.role === name);
const word = (doc: SceneDocument, text: string): Text => texts(doc).find((t) => t.text === text)!;
/** The fonts and the sizes of the text of a scene, as sets. */
const fonts = (list: readonly Text[]) => [...new Set(list.map((t) => t.fontFamily))];
const sizes = (list: readonly Text[]) => [...new Set(list.map((t) => t.fontSizePt))].sort((a, b) => a - b);
/** The text of the graph in a figure: its numbers, its axis titles, its title and its legend. */
const ofGraph = (doc: SceneDocument): Text[] => texts(doc).filter((t) => !['panel-title', 'panel-label', 'panel-text'].includes(String(t.dataAttr?.role ?? '')) && t.text !== 'Pore');

describe('the fonts of a figure', () => {
  it('are the three that every export writes as itself, and any font stands for one of them', () => {
    expect(FIGURE_FONTS.map((f) => f.name)).toEqual(['Arial', 'Times New Roman', 'Courier New']);
    expect(FIGURE_TEXT_SIZE_PT).toBe(8);
    expect([ARIAL, TIMES, COURIER].map(fontKind)).toEqual(['sans', 'serif', 'mono']);
    expect([undefined, '', 'Helvetica Neue', 'Source Sans Pro', 'A font nobody knows'].map(fontKind)).toEqual(['sans', 'sans', 'sans', 'sans', 'sans']);
    expect(['Georgia', 'Garamond, serif', "'Palatino Linotype'"].map(fontKind)).toEqual(['serif', 'serif', 'serif']);
    expect(['Consolas, monospace', 'DejaVu Sans Mono', 'Source Code Pro'].map(fontKind)).toEqual(['mono', 'mono', 'mono']);
    // the first name that is known decides
    expect(fontKind('A font nobody knows, Georgia, sans-serif')).toBe('serif');
    expect(figureFontId('Georgia')).toBe(TIMES);
    expect(figureFontName('Helvetica')).toBe('Arial');
    expect(figureFontName(undefined)).toBe('Arial');
    expect(figureFontName(COURIER)).toBe('Courier New');
  });

  it('leave a figure that has none set as it was: Arial, 8 pt, titles 1 pt larger', () => {
    const layout = figure();
    expect(layout.fontFamily).toBeUndefined();
    expect(layout.fontSizePt).toBeUndefined();
    expect(figureTypography(layout)).toMatchObject({ fontFamily: ARIAL, tickLabelSizePt: 8, axisTitleSizePt: 8, annotationSizePt: 8, titleSizePt: 9 });
    const ws = project();
    // the graph is handed on as it is: the same object
    expect(plotInFigure(layout, PLOT)).toBe(PLOT);
    const doc = buildLayoutScene(layout, ws);
    expect(fonts(texts(doc))).toEqual([ARIAL]);
    expect(sizes(ofGraph(doc))).toEqual([8, 9]);
    expect(role(doc, 'plot-title')[0]!.fontSizePt).toBe(9);
    expect(role(doc, 'panel-title')[0]!.fontSizePt).toBe(8);
    expect(role(doc, 'panel-text')[0]!.fontSizePt).toBe(8);
    expect(figureTextOwn(layout, ws)).toBe(0);
    // a graph made with another size before there was a setting for the figure keeps it as long as the figure sets none
    const older = project({ ...PLOT, fontSizePt: 7 });
    expect(sizes(ofGraph(buildLayoutScene(layout, older)))).toEqual([7, 8]);
    expect(figureTextOwn(layout, older)).toBe(1);
  });

  it('reach every text of the figure: graph, panel title, text panel, panel letters and the labels of a drawing', () => {
    const layout = figure({ fontFamily: TIMES, fontSizePt: 10 });
    expect(figureTypography(layout)).toMatchObject({ fontFamily: TIMES, tickLabelSizePt: 10, axisTitleSizePt: 10, legendSizePt: 10, annotationSizePt: 10, titleSizePt: 11 });
    const ws = project();
    const doc = buildLayoutScene(layout, ws);
    expect(fonts(texts(doc))).toEqual([TIMES]);
    expect(sizes(ofGraph(doc))).toEqual([10, 11]);
    expect(role(doc, 'axis-x-title')[0]).toMatchObject({ text: 'Dose', fontSizePt: 10 });
    expect(role(doc, 'axis-y-title')[0]).toMatchObject({ text: 'Peak', fontSizePt: 10 });
    expect(word(doc, '2500').fontSizePt).toBe(10);
    expect(role(doc, 'plot-title')[0]).toMatchObject({ text: 'Response', fontSizePt: 11 });
    expect(role(doc, 'panel-title')[0]).toMatchObject({ text: 'Dose and response', fontSizePt: 10 });
    expect(role(doc, 'panel-text')[0]).toMatchObject({ text: 'Methods in brief', fontSizePt: 10 });
    // panel letters keep their own size, and a label of a drawing its own
    expect(sizes(role(doc, 'panel-label'))).toEqual([layout.panelLabelFontSizePt]);
    expect(word(doc, 'Pore').fontSizePt).toBe(8);
    expect(figureTextOwn(layout, ws)).toBe(0);
    // the graph itself is not changed: on its own it is written as before
    expect(ws.plots[0]).toBe(PLOT);
    expect(fonts(texts(buildPlotScene(PLOT, table)))).toEqual([ARIAL]);
    // a graph made with another size takes the size of the figure once the figure has one
    expect(sizes(ofGraph(buildLayoutScene(layout, project({ ...PLOT, fontSizePt: 7 }))))).toEqual([10, 11]);
    // the size most text of the figure has
    expect(figureTextSizePt(layout, ws)).toBe(10);
    expect(figureTextSizePt(figure(), ws)).toBe(8);
  });
});

describe('a text with a font or a size of its own', () => {
  const layout = figure({ fontFamily: TIMES, fontSizePt: 10 });

  it('a graph: its font and its size are its own only when marked so', () => {
    expect(plotOwnFont(PLOT)).toBeUndefined();
    expect(plotOwnFontSize(PLOT)).toBeUndefined();
    const own = withPlotFontSize(withPlotFont(PLOT, COURIER), 6);
    expect(own).toMatchObject({ fontFamily: COURIER, fontOwn: true, fontSizePt: 6, fontSizeOwn: true });
    expect(plotOwnFont(own)).toBe(COURIER);
    expect(plotOwnFontSize(own)).toBe(6);
    expect(plotInFigure(layout, own)).toBe(own);
    const ws = project(own);
    const doc = buildLayoutScene(layout, ws);
    expect(fonts(ofGraph(doc))).toEqual([COURIER]);
    expect(sizes(ofGraph(doc))).toEqual([6, 7]);
    // everything else is as the figure
    expect(role(doc, 'panel-title')[0]).toMatchObject({ fontFamily: TIMES, fontSizePt: 10 });
    expect(role(doc, 'panel-label')[0]!.fontFamily).toBe(TIMES);
    expect(figureTextOwn(layout, ws)).toBe(1);
    // the size as the figure again: the graph keeps the size it has on its own
    const back = withPlotFontSizeOwn(own, false);
    expect(back.fontSizePt).toBe(6);
    expect(back.fontSizeOwn).toBeUndefined();
    const again = buildLayoutScene(layout, project(back));
    expect(sizes(ofGraph(again))).toEqual([10, 11]);
    expect(fonts(ofGraph(again))).toEqual([COURIER]);
    expect(withPlotFontSizeOwn(back, true)).toMatchObject({ fontSizePt: 6, fontSizeOwn: true });
    // the font as the figure again, and the size taken away altogether
    const plain = withPlotFontSize(withPlotFont(own, undefined), undefined);
    expect('fontFamily' in plain || 'fontOwn' in plain || 'fontSizePt' in plain || 'fontSizeOwn' in plain).toBe(false);
    expect(fonts(ofGraph(buildLayoutScene(layout, project(plain))))).toEqual([TIMES]);
    // Arial chosen for a graph in a figure of another font is the graph's own too
    expect(fonts(ofGraph(buildLayoutScene(layout, project(withPlotFont(PLOT, ARIAL)))))).toEqual([ARIAL]);
  });

  it('a graph on its own page is written as the figure that shows it writes it', () => {
    const other = { ...figure(), id: 'M', name: 'Figure 2', panels: [] };
    const ws = { ...project(), layouts: [other, layout] };
    // the figure of a graph: the first that has it on a panel; a text panel or a panel set aside does not count
    expect(figureOfPlot(ws.layouts, 'plot-a')?.id).toBe('L');
    expect(figureOfPlot(ws.layouts, 'plot-none')).toBeUndefined();
    expect(figureOfPlot(ws.layouts, '')).toBeUndefined();
    const aside = { ...layout, panels: layout.panels.map((p) => (p.id === 'a' ? { ...p, unplaced: true } : p)) };
    expect(figureOfPlot([aside], 'plot-a')).toBeUndefined();

    const shown = plotInItsFigure(ws, PLOT);
    expect(shown).toMatchObject({ fontFamily: TIMES, fontSizePt: 10 });
    // the same text as in the figure
    const alone = buildPlotScene(shown, table, []);
    expect(fonts(texts(alone))).toEqual([TIMES]);
    expect(sizes(texts(alone))).toEqual(sizes(ofGraph(buildLayoutScene(layout, ws))));
    // a graph with its own stays as it is, and so does a graph in no figure or in a figure with nothing set
    const own = withPlotFontSize(withPlotFont(PLOT, COURIER), 6);
    expect(plotInItsFigure(ws, own)).toBe(own);
    expect(plotInItsFigure({ layouts: [] }, PLOT)).toBe(PLOT);
    expect(plotInItsFigure({ layouts: [figure()] }, PLOT)).toBe(PLOT);
  });

  it('a graph: sizes of their own for the numbers, the axis titles and the title', () => {
    const plot: PlotSpec = { ...PLOT, tickLabelSizePt: 6, axisTitleSizePt: 9, titleSizePt: 12 };
    for (const doc of [buildPlotScene(plot, table), buildLayoutScene(layout, project(plot))]) {
      expect(word(doc, '2500').fontSizePt).toBe(6);
      expect(role(doc, 'axis-x-title')[0]!.fontSizePt).toBe(9);
      expect(role(doc, 'axis-y-title')[0]!.fontSizePt).toBe(9);
      expect(role(doc, 'plot-title')[0]!.fontSizePt).toBe(12);
    }
    // the rest of the graph is at its base size: the name of the data set in the legend
    expect(word(buildPlotScene(plot, table), 'Group A').fontSizePt).toBe(8);
    expect(word(buildLayoutScene(layout, project(plot)), 'Group A').fontSizePt).toBe(10);
    expect(figureTextOwn(layout, project(plot))).toBe(1);
  });

  it('a panel title and a text panel', () => {
    const own = setPanelTitle(
      { ...layout, panels: layout.panels.map((p) => (p.id === 't' ? { ...p, content: { ...(p.content as TextPanelContent), fontFamily: COURIER, fontSizePt: 12 } } : p)) },
      'a',
      { text: 'Dose and response', fontFamily: ARIAL, fontSizePt: 7 },
    );
    const ws = project();
    const doc = buildLayoutScene(own, ws);
    expect(role(doc, 'panel-title')[0]).toMatchObject({ fontFamily: ARIAL, fontSizePt: 7 });
    expect(role(doc, 'panel-text')[0]).toMatchObject({ fontFamily: COURIER, fontSizePt: 12 });
    expect(fonts(ofGraph(doc))).toEqual([TIMES]);
    expect(figureTextOwn(own, ws)).toBe(2);
  });

  it('a label of a drawing', () => {
    const ws = project(PLOT, { fontFamily: COURIER, sizePt: 11 });
    expect(word(buildLayoutScene(layout, ws), 'Pore')).toMatchObject({ fontFamily: COURIER, fontSizePt: 11 });
    expect(figureTextOwn(layout, ws)).toBe(1);
    expect(word(buildLayoutScene(layout, project()), 'Pore').fontFamily).toBe(TIMES);
    expect(word(buildLayoutScene(figure(), project()), 'Pore').fontFamily).toBe(ARIAL);
  });

  it('gives it up when the font and the size of the figure are used for all', () => {
    const own = setPanelTitle(
      { ...figure({ fontFamily: TIMES }), panels: figure().panels.map((p) => (p.id === 't' ? { ...p, content: { ...(p.content as TextPanelContent), fontFamily: COURIER, fontSizePt: 12 } } : p)) },
      'a',
      { text: 'Dose and response', fontSizePt: 7, bold: false },
    );
    const plot: PlotSpec = { ...withPlotFontSize(withPlotFont(PLOT, COURIER), 6), titleSizePt: 14 };
    const elsewhere: PlotSpec = { ...withPlotFont(PLOT, COURIER), id: 'plot-b' };
    const ws = { ...project(plot, { fontFamily: COURIER, sizePt: 11 }), layouts: [own] } as SigCurveWorkspace;
    ws.plots.push(elsewhere);
    expect(figureTextOwn(own, ws)).toBe(4);
    const all = figureTextForAll(ws, 'L');
    const next = all.layouts[0]!;
    // the figure has both set now: the font it had, and the size it was written in
    expect(next).toMatchObject({ fontFamily: TIMES, fontSizePt: 8 });
    expect(figureTextOwn(next, all)).toBe(0);
    const doc = buildLayoutScene(next, all);
    expect(fonts(texts(doc))).toEqual([TIMES]);
    expect(sizes(ofGraph(doc))).toEqual([8, 9]);
    // what is not a font or a size stays: the title is still not bold, the label keeps its size
    expect(next.panels[0]!.title).toEqual({ text: 'Dose and response', bold: false });
    expect(word(doc, 'Pore').fontSizePt).toBe(11);
    // the graph is written the same on its own; a graph that is not in this figure is left alone
    expect(all.plots[0]).toMatchObject({ fontFamily: TIMES, fontSizePt: 8 });
    expect(all.plots[0]!.fontOwn ?? all.plots[0]!.fontSizeOwn ?? all.plots[0]!.titleSizePt).toBeUndefined();
    expect(all.plots[1]).toBe(elsewhere);
    // a figure that is not there changes nothing
    expect(figureTextForAll(ws, 'none')).toBe(ws);
  });

  it('is stored with the project and read back; a project without any is read as it was', () => {
    const own = setPanelTitle(
      { ...figure({ fontFamily: TIMES, fontSizePt: 9.5 }), panels: figure().panels.map((p) => (p.id === 't' ? { ...p, content: { ...(p.content as TextPanelContent), fontFamily: COURIER } } : p)) },
      'a',
      { text: 'Dose and response', fontFamily: ARIAL },
    );
    const plot: PlotSpec = { ...withPlotFontSize(withPlotFont(PLOT, COURIER), 6), tickLabelSizePt: 5.5, axisTitleSizePt: 9, titleSizePt: 12 };
    const ws = { ...project(plot, { fontFamily: COURIER }), layouts: [own] };
    const read = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(read.layouts[0]).toMatchObject({ fontFamily: TIMES, fontSizePt: 9.5 });
    expect(read.layouts[0]!.panels[0]!.title).toEqual({ text: 'Dose and response', fontFamily: ARIAL });
    expect(read.layouts[0]!.panels[1]!.content).toMatchObject({ kind: 'text', fontFamily: COURIER });
    expect(read.plots[0]).toMatchObject({ fontFamily: COURIER, fontOwn: true, fontSizePt: 6, fontSizeOwn: true, tickLabelSizePt: 5.5, axisTitleSizePt: 9, titleSizePt: 12 });
    expect((read.illustrations![0]!.parts[0] as LabelPart).params).toMatchObject({ text: 'Pore', fontFamily: COURIER });
    expect(JSON.stringify(buildLayoutScene(read.layouts[0]!, read))).toBe(JSON.stringify(buildLayoutScene(own, ws as SigCurveWorkspace)));
    const old = parseWorkspace(JSON.parse(JSON.stringify({ ...project(), layouts: [figure()] })));
    expect('fontFamily' in old.layouts[0]! || 'fontSizePt' in old.layouts[0]!).toBe(false);
    expect('fontOwn' in old.plots[0]! || 'fontSizeOwn' in old.plots[0]! || 'tickLabelSizePt' in old.plots[0]!).toBe(false);
    // a size that is no size is not stored
    expect(() => parseWorkspace(JSON.parse(JSON.stringify({ ...project(), layouts: [{ ...figure(), fontSizePt: 0 }] })))).toThrow();
  });
});

describe('the width of text in a font', () => {
  const text = 'Response (pA)';
  it('is that of Arial unless told; Times is narrower, and every character of Courier is as wide as the next', () => {
    const arial = estimateTextWidthMm(text, 8);
    expect(measuringIn(ARIAL, () => estimateTextWidthMm(text, 8))).toBe(arial);
    expect(measuringIn(undefined, () => estimateTextWidthMm(text, 8))).toBe(arial);
    expect(measuringIn(TIMES, () => estimateTextWidthMm(text, 8))).toBeCloseTo(arial * 0.95, 9);
    const courier = measuringIn(COURIER, () => estimateTextWidthMm(text, 8));
    expect(courier).toBeCloseTo(text.length * 0.6 * 8 * PT_TO_MM, 9);
    expect(measuringIn(COURIER, () => estimateTextWidthMm('iiii', 8))).toBe(measuringIn(COURIER, () => estimateTextWidthMm('MMMM', 8)));
    expect(measuringIn(COURIER, () => estimateTextWidthMm(text, 8, true))).toBe(courier);
  });

  it('holds for what is built inside, and ends with it, also when that fails', () => {
    const arial = estimateTextWidthMm(text, 8);
    measuringIn(TIMES, () => {
      const times = estimateTextWidthMm(text, 8);
      expect(measuringIn(COURIER, () => estimateTextWidthMm(text, 8))).toBeGreaterThan(times);
      expect(estimateTextWidthMm(text, 8)).toBe(times);
      // a graph built inside is measured in its own font, and the figure's afterwards
      buildPlotScene(withPlotFont(PLOT, COURIER), table);
      expect(estimateTextWidthMm(text, 8)).toBe(times);
    });
    expect(estimateTextWidthMm(text, 8)).toBe(arial);
    expect(() =>
      measuringIn(COURIER, () => {
        throw new Error('stopped');
      }),
    ).toThrow('stopped');
    expect(estimateTextWidthMm(text, 8)).toBe(arial);
    // a whole figure in Courier leaves the measure as it was
    buildLayoutScene(figure({ fontFamily: COURIER }), project());
    expect(estimateTextWidthMm(text, 8)).toBe(arial);
  });

  it('wraps a text panel in its font: Courier takes more lines than Arial', () => {
    const long = 'Cells were kept at room temperature and recorded within four hours of plating in every experiment shown.';
    const lines = (family?: string) => {
      const layout = { ...figure(), panels: figure().panels.map((p) => (p.id === 't' ? { ...p, content: { kind: 'text' as const, text: long, ...(family ? { fontFamily: family } : {}) } } : p)) };
      return role(buildLayoutScene(layout, project()), 'panel-text').length;
    };
    expect(lines(COURIER)).toBeGreaterThan(lines());
    expect(lines(TIMES)).toBeLessThanOrEqual(lines());
  });
});
