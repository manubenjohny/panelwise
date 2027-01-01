/**
 * The fonts a figure can be written in, and the text size of a figure.
 *
 * Only the three families that every kind of export writes as itself are offered: an SVG and a picture name
 * the font, a PDF and an EPS use the standard fonts Helvetica, Times and Courier, which every program that
 * opens them has. A figure has one font and one text size. A graph, a panel title, a text panel and a label
 * of a drawing can each have their own; where they have none, they are written in those of the figure.
 *
 * A graph is made with a font and a size already set on it (Arial, 8 pt), so those alone do not say that they
 * were chosen: a graph's font or size is its own only when it is marked so (`fontOwn`, `fontSizeOwn`). A figure
 * without a font or a size of its own leaves every graph as it is.
 */
import type { LayoutSpec, PlotSpec, SigCurveWorkspace } from '../schema/types.js';

export const FIGURE_FONTS = [
  { id: 'Arial, Helvetica, sans-serif', name: 'Arial' },
  { id: '"Times New Roman", Times, serif', name: 'Times New Roman' },
  { id: '"Courier New", Courier, monospace', name: 'Courier New' },
] as const;

/** The text size of a figure that has none set, in points. */
export const FIGURE_TEXT_SIZE_PT = 8;

/** What a font is for measuring and for the standard fonts of a PDF: without serifs, with serifs, or of one width. */
export type FontKind = 'sans' | 'serif' | 'mono';

/** The kind of a font family as CSS writes it (a list, the first name that is known decides). Unknown or absent: without serifs. */
export function fontKind(family: string | undefined): FontKind {
  for (const raw of (family ?? '').split(',')) {
    const f = raw.trim().replace(/^["']|["']$/g, '').toLowerCase();
    if (!f) continue;
    if (/courier|mono|consol|menlo|monaco|typewriter|code/.test(f)) return 'mono';
    if (/sans|helvetica|arial|verdana|tahoma|calibri|segoe|roboto|inter|lato|futura|gill|univers|frutiger|myriad|avenir|nunito|montserrat|system-ui/.test(f)) return 'sans';
    if (/times|serif|georgia|garamond|cambria|palatino|book|minion|baskerville|charter|roman|caslon|didot|bodoni/.test(f)) return 'serif';
  }
  return 'sans';
}

/** The offered font a family stands for: its id, for a list of choices. */
export function figureFontId(family: string | undefined): (typeof FIGURE_FONTS)[number]['id'] {
  const kind = fontKind(family);
  return FIGURE_FONTS[kind === 'serif' ? 1 : kind === 'mono' ? 2 : 0].id;
}

/** The name of the font a family stands for, as the choices show it. */
export function figureFontName(family: string | undefined): string {
  const id = figureFontId(family);
  return FIGURE_FONTS.find((f) => f.id === id)!.name;
}

type PlotText = Pick<PlotSpec, 'fontFamily' | 'fontSizePt' | 'fontOwn' | 'fontSizeOwn'>;
type FigureText = Pick<LayoutSpec, 'fontFamily' | 'fontSizePt'>;

/** The font that is this graph's own, if it has one. */
export function plotOwnFont(plot: PlotText): string | undefined {
  return plot.fontOwn && plot.fontFamily ? plot.fontFamily : undefined;
}

/** The text size that is this graph's own, if it has one. */
export function plotOwnFontSize(plot: PlotText): number | undefined {
  return plot.fontSizeOwn && plot.fontSizePt && plot.fontSizePt > 0 ? plot.fontSizePt : undefined;
}

/**
 * A graph as it is drawn in a figure: in the font and the text size of the figure, unless it has its own.
 * A figure without a font or a size of its own leaves the graph as it is.
 */
export function plotInFigure<T extends PlotText>(layout: FigureText, plot: T): T {
  const fontFamily = plotOwnFont(plot) ?? layout.fontFamily ?? plot.fontFamily;
  const fontSizePt = plotOwnFontSize(plot) ?? layout.fontSizePt ?? plot.fontSizePt;
  if (fontFamily === plot.fontFamily && fontSizePt === plot.fontSizePt) return plot;
  return { ...plot, ...(fontFamily !== undefined ? { fontFamily } : {}), ...(fontSizePt !== undefined ? { fontSizePt } : {}) };
}

/** The figure that shows a graph: the first of the project that has the graph on one of its panels. */
export function figureOfPlot<L extends Pick<LayoutSpec, 'panels'>>(layouts: readonly L[], plotId: string): L | undefined {
  return layouts.find((l) => l.panels.some((p) => !p.content && !p.unplaced && p.plotId === plotId));
}

/** A graph as the figure that shows it writes it (see `plotInFigure`); a graph in no figure is as it is. */
export function plotInItsFigure<T extends PlotText & { id: string }>(ws: Pick<SigCurveWorkspace, 'layouts'>, plot: T): T {
  const figure = figureOfPlot(ws.layouts, plot.id);
  return figure ? plotInFigure(figure, plot) : plot;
}

/** A graph with a font of its own. `undefined`: as the figure it is in (on its own: Arial). */
export function withPlotFont<T extends PlotText>(plot: T, family: string | undefined): T {
  const { fontFamily: _was, fontOwn: _own, ...rest } = plot;
  return (family ? { ...rest, fontFamily: family, fontOwn: true } : rest) as T;
}

/** A graph with a text size of its own. `undefined`: as the figure it is in (on its own: the usual size). */
export function withPlotFontSize<T extends PlotText>(plot: T, sizePt: number | undefined): T {
  const { fontSizePt: _was, fontSizeOwn: _own, ...rest } = plot;
  return (sizePt !== undefined && Number.isFinite(sizePt) && sizePt > 0 ? { ...rest, fontSizePt: sizePt, fontSizeOwn: true } : rest) as T;
}

/**
 * Whether the text size of a graph is its own (`true`), or that of the figure it is in (`false`). The size
 * the graph has on its own stays as it is.
 */
export function withPlotFontSizeOwn<T extends PlotText>(plot: T, own: boolean): T {
  const { fontSizeOwn: _own, ...rest } = plot;
  return (own ? { ...rest, fontSizePt: plot.fontSizePt ?? FIGURE_TEXT_SIZE_PT, fontSizeOwn: true } : rest) as T;
}

/** The font and the text size a figure is written in: its own, else Arial and 8 pt. */
function figureText(layout: FigureText): { kind: FontKind; sizePt: number } {
  return { kind: fontKind(layout.fontFamily), sizePt: layout.fontSizePt && layout.fontSizePt > 0 ? layout.fontSizePt : FIGURE_TEXT_SIZE_PT };
}

/**
 * How many graphs, panel titles, text panels and drawings of a figure are written otherwise than the figure:
 * in another font, at another size, or (a graph) with a size of its own for its numbers, axis titles or title.
 * A drawing counts when one of its labels has a font of its own.
 */
export function figureTextOwn(layout: LayoutSpec, ws: Pick<SigCurveWorkspace, 'plots' | 'illustrations'>): number {
  const figure = figureText(layout);
  const other = (family: string | undefined, sizePt: number | undefined) =>
    (family !== undefined && fontKind(family) !== figure.kind) || (sizePt !== undefined && Math.abs(sizePt - figure.sizePt) > 1e-6);
  let n = 0;
  for (const panel of layout.panels) {
    if (panel.unplaced) continue;
    if (panel.title && other(panel.title.fontFamily, panel.title.fontSizePt)) n++;
    const c = panel.content;
    if (!c) {
      const own = ws.plots?.find((p) => p.id === panel.plotId);
      if (!own) continue;
      const plot = plotInFigure(layout, own);
      if (other(plot.fontFamily, plot.fontSizePt) || plot.tickLabelSizePt !== undefined || plot.axisTitleSizePt !== undefined || plot.titleSizePt !== undefined) n++;
    } else if (c.kind === 'text') {
      if (other(c.fontFamily, c.fontSizePt)) n++;
    } else if (c.kind === 'illustration') {
      const drawing = ws.illustrations?.find((d) => d.id === c.illustrationId);
      if (drawing?.parts.some((p) => p.type === 'label' && other(p.params.fontFamily, undefined))) n++;
    }
  }
  return n;
}

/**
 * The font and the text size of a figure for all of it: every graph, panel title and text panel of the figure
 * gives up its own font and size, and every label of its drawings its own font. The figure then has its font
 * and its size set, so that nothing is left as it was made, and its graphs are written the same on their own. Sizes of labels in drawings, of legends and of
 * notes on a graph stay as they are.
 */
export function figureTextForAll<W extends Pick<SigCurveWorkspace, 'plots' | 'illustrations' | 'layouts'>>(ws: W, layoutId: string): W {
  const layout = ws.layouts.find((l) => l.id === layoutId);
  if (!layout) return ws;
  const plotIds = new Set<string>();
  const drawingIds = new Set<string>();
  const panels = layout.panels.map((panel) => {
    let next = panel;
    if (panel.title && (panel.title.fontFamily !== undefined || panel.title.fontSizePt !== undefined)) {
      const { fontFamily: _f, fontSizePt: _s, ...title } = panel.title;
      next = { ...next, title };
    }
    const c = panel.content;
    if (!c) plotIds.add(panel.plotId);
    else if (c.kind === 'illustration') drawingIds.add(c.illustrationId);
    else if (c.kind === 'text' && (c.fontFamily !== undefined || c.fontSizePt !== undefined)) {
      const { fontFamily: _f, fontSizePt: _s, ...content } = c;
      next = { ...next, content };
    }
    return next;
  });
  const figure = figureText(layout);
  const set = { ...layout, fontFamily: layout.fontFamily ?? FIGURE_FONTS[0].id, fontSizePt: figure.sizePt, panels };
  return {
    ...ws,
    layouts: ws.layouts.map((l) => (l.id === layoutId ? set : l)),
    plots: ws.plots.map((p) => {
      if (!plotIds.has(p.id)) return p;
      const { fontOwn: _a, fontSizeOwn: _b, tickLabelSizePt: _c, axisTitleSizePt: _d, titleSizePt: _e, ...rest } = p;
      // on its own the graph is then written as in the figure
      return { ...rest, fontFamily: set.fontFamily, fontSizePt: set.fontSizePt } as typeof p;
    }),
    ...(ws.illustrations
      ? {
          illustrations: ws.illustrations.map((d) =>
            drawingIds.has(d.id) && d.parts.some((p) => p.type === 'label' && p.params.fontFamily !== undefined)
              ? {
                  ...d,
                  parts: d.parts.map((p) => {
                    if (p.type !== 'label' || p.params.fontFamily === undefined) return p;
                    const { fontFamily: _f, ...params } = p.params;
                    return { ...p, params };
                  }),
                }
              : d,
          ),
        }
      : {}),
  };
}
