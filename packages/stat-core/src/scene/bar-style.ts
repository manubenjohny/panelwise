/**
 * Bars, boxes and violins with their own fill and outline, and error bars with their own colour,
 * line width and cap width: one rule for every graph.
 *
 * A data set (`SeriesStyleOverride`) sets how its bar is filled and outlined and the colour of its
 * error bar; the graph (`PlotSpec`) sets how wide bars are and how error bars are drawn. With none
 * of these set, everything draws exactly as before.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */
import type { PlotSpec, SeriesStyleOverride } from '../schema/types.js';
import { PT_TO_MM, type SceneStyle } from './types.js';

/** The bar settings of a data set: filled or open, fill colour and strength, outline colour and width. */
export type SeriesBarStyle = Pick<
  SeriesStyleOverride,
  'barFill' | 'barFillColor' | 'barFillOpacity' | 'barEdgeColor' | 'barEdgeWidthPt'
>;

/** The graph's own bar and error bar measures. */
export type GraphBarMeasures = Pick<PlotSpec, 'barWidthPct' | 'errorBarWidthPt' | 'errorCapWidthPt' | 'errorBarDirection'>;

/** Outline width (pt) of a bar or box when the data set sets none. */
export const BAR_EDGE_PT = 0.75;
/** Line width (pt) of an error bar when the graph sets none. */
export const ERROR_BAR_PT = 0.75;

/** True when the data set sets anything about its bar (fill, strength or outline). */
export function hasSeriesBarStyle(style: SeriesBarStyle | undefined): boolean {
  return Boolean(
    style &&
      (style.barFill === 'open' ||
        style.barFillColor ||
        style.barFillOpacity !== undefined ||
        style.barEdgeColor ||
        style.barEdgeWidthPt !== undefined),
  );
}

/**
 * Fill and outline of one data set's bar, box or violin. `defaults` is what the graph draws when
 * the data set sets nothing: its colour at some strength, with an outline.
 */
export function resolveSeriesBarStyle(
  style: SeriesBarStyle | undefined,
  seriesColor: string,
  defaults: { fillOpacity: number; stroke: string; strokeWidth: number },
): SceneStyle {
  if (!style || !hasSeriesBarStyle(style)) return { fill: seriesColor, ...defaults };
  const width = style.barEdgeWidthPt === undefined ? defaults.strokeWidth : style.barEdgeWidthPt * PT_TO_MM;
  const edge: SceneStyle =
    width > 0 ? { stroke: style.barEdgeColor || defaults.stroke, strokeWidth: width } : { stroke: 'none', strokeWidth: 0 };
  if (style.barFill === 'open') return { fill: 'none', ...edge };
  return {
    fill: style.barFillColor || seriesColor,
    fillOpacity: style.barFillOpacity ?? defaults.fillOpacity,
    ...edge,
  };
}

/** Width in mm of a bar, box or violin: the graph's share of the room one group has, or `auto`. */
export function barWidthMm(measures: GraphBarMeasures | undefined, slotMm: number, auto: number): number {
  const pct = measures?.barWidthPct;
  return pct === undefined ? auto : slotMm * (Math.min(100, Math.max(1, pct)) / 100);
}

/** Line width in mm of an error bar: the graph's own, or `auto`. */
export function errorBarWidthMm(measures: GraphBarMeasures | undefined, auto: number = ERROR_BAR_PT * PT_TO_MM): number {
  return measures?.errorBarWidthPt === undefined ? auto : measures.errorBarWidthPt * PT_TO_MM;
}

/** Line width in mm of the mean line, which stays a third heavier than its error bar. */
export function meanLineWidthMm(measures: GraphBarMeasures | undefined): number {
  return ((measures?.errorBarWidthPt ?? ERROR_BAR_PT) / ERROR_BAR_PT) * PT_TO_MM;
}

/** Half the width in mm of an error bar's cap: the graph's own (0 draws no caps), or `auto`. */
export function errorCapHalfMm(measures: GraphBarMeasures | undefined, auto: number): number {
  return measures?.errorCapWidthPt === undefined ? auto : (measures.errorCapWidthPt * PT_TO_MM) / 2;
}
