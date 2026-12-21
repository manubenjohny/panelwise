/**
 * Open / filled symbols with their own fill and edge colours, one rule for every graph.
 *
 * A data set (`SeriesStyleOverride`) may draw open (hollow) symbols, and may set the fill colour,
 * the edge colour and the edge width of its symbols. `resolveSeriesMarkerStyle` turns those
 * settings plus the data set's colour into the style handed to `createMarkerNode`, so the data
 * points and the legend swatch follow the same rule.
 *
 * With none of these settings the renderer's own style comes back unchanged (same keys, same
 * values), so graphs that set nothing draw exactly as before.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { SeriesStyleOverride } from '../schema/types.js';
import { PT_TO_MM, type SceneStyle } from './types.js';

/** The symbol settings of a data set: filled or open, fill colour, edge colour and edge width. */
export type SeriesSymbolStyle = Pick<
  SeriesStyleOverride,
  'symbolFill' | 'symbolFillColor' | 'symbolEdgeColor' | 'symbolEdgeWidthPt'
>;

/** Edge width (pt) of an open symbol when the data set sets none. */
export const OPEN_SYMBOL_EDGE_PT = 0.75;
/** Least edge width (pt) of a filled symbol given its own edge colour but no width. */
export const FILLED_SYMBOL_EDGE_PT = 0.5;

/** How a renderer draws a filled symbol when the data set sets nothing (the fill is the data set's colour). */
export interface FilledMarkerDefaults {
  fillOpacity?: number;
  /** The default edge (a thin white rim); undefined draws none. */
  stroke?: string;
  /** Width of the default edge, in mm. */
  strokeWidth?: number;
}

/** True when the data set sets any symbol fill / edge setting. */
export function hasSeriesSymbolStyle(style: SeriesSymbolStyle | undefined): boolean {
  return Boolean(
    style &&
      (style.symbolFill === 'open' ||
        style.symbolFillColor ||
        style.symbolEdgeColor ||
        style.symbolEdgeWidthPt !== undefined),
  );
}

/** True when two data sets' symbol settings draw the same (absent and default count as equal). */
export function sameSeriesSymbolStyle(a: SeriesSymbolStyle | undefined, b: SeriesSymbolStyle | undefined): boolean {
  return (
    (a?.symbolFill === 'open') === (b?.symbolFill === 'open') &&
    (a?.symbolFillColor || undefined) === (b?.symbolFillColor || undefined) &&
    (a?.symbolEdgeColor || undefined) === (b?.symbolEdgeColor || undefined) &&
    a?.symbolEdgeWidthPt === b?.symbolEdgeWidthPt
  );
}

/**
 * The marker style for one data set's symbols.
 *
 * - Nothing set: `{ fill: seriesColor, ...defaults }`, exactly as the renderer drew before.
 * - Open: no fill; the edge in `symbolEdgeColor` or the data set's colour, `symbolEdgeWidthPt`
 *   or 0.75 pt wide.
 * - Filled: the fill in `symbolFillColor` or the data set's colour, at the renderer's fill
 *   opacity; the edge in `symbolEdgeColor` (at least 0.5 pt unless a width is set) or the
 *   renderer's default edge (white when only a width is set). A width of 0 draws no edge.
 *
 * `edgeOpacity` lightens a coloured edge (replicates drawn behind a mean marker).
 */
export function resolveSeriesMarkerStyle(
  style: SeriesSymbolStyle | undefined,
  seriesColor: string,
  defaults: FilledMarkerDefaults,
  options: { edgeOpacity?: number } = {},
): SceneStyle {
  if (!style || !hasSeriesSymbolStyle(style)) return { fill: seriesColor, ...defaults };
  const widthPt = style.symbolEdgeWidthPt;
  const edgeOpacity = options.edgeOpacity !== undefined && options.edgeOpacity < 1 ? { strokeOpacity: options.edgeOpacity } : {};

  if (style.symbolFill === 'open') {
    const w = widthPt ?? OPEN_SYMBOL_EDGE_PT;
    if (w <= 0) return { fill: 'none', stroke: 'none', strokeWidth: 0 };
    return {
      fill: 'none',
      stroke: style.symbolEdgeColor || seriesColor,
      strokeWidth: w * PT_TO_MM,
      ...edgeOpacity,
    };
  }

  const out: SceneStyle = { fill: style.symbolFillColor || seriesColor };
  if (defaults.fillOpacity !== undefined) out.fillOpacity = defaults.fillOpacity;
  if (widthPt !== undefined && widthPt <= 0) {
    out.stroke = 'none';
    out.strokeWidth = 0;
    return out;
  }
  if (style.symbolEdgeColor) {
    out.stroke = style.symbolEdgeColor;
    out.strokeWidth =
      widthPt !== undefined ? widthPt * PT_TO_MM : Math.max(FILLED_SYMBOL_EDGE_PT * PT_TO_MM, defaults.strokeWidth ?? 0);
    Object.assign(out, edgeOpacity);
    return out;
  }
  if (widthPt !== undefined) {
    out.stroke = defaults.stroke && defaults.stroke !== 'none' ? defaults.stroke : '#FFFFFF';
    out.strokeWidth = widthPt * PT_TO_MM;
    return out;
  }
  out.stroke = defaults.stroke;
  out.strokeWidth = defaults.strokeWidth;
  return out;
}

/** Legend swatch default: filled in the item's colour with a thin white edge. */
export const LEGEND_MARKER_DEFAULTS: FilledMarkerDefaults = { stroke: '#FFFFFF', strokeWidth: 0.15 };

/**
 * The legend swatch style for a data set's symbols, matching its data points; undefined when the
 * data set sets no fill / edge setting (the legend then draws its usual swatch).
 */
export function seriesLegendMarkerStyle(
  style: SeriesSymbolStyle | undefined,
  seriesColor: string,
): SceneStyle | undefined {
  return hasSeriesSymbolStyle(style) ? resolveSeriesMarkerStyle(style, seriesColor, LEGEND_MARKER_DEFAULTS) : undefined;
}
