/**
 * The looks of a graph's data sets as another graph can take them (Style Copy): data set by data
 * set in the order of their tables, since the names and ids of two tables differ.
 */
import type { AnalysisResult, DataTable, PlotSpec, SeriesStyleOverride } from '../schema/index.js';
import { graphSeries } from './series-order.js';

/** What a data set looks like, its colour apart; its name, place and visibility belong to its own graph. */
export const SERIES_LOOK_FIELDS = [
  'symbol',
  'symbolSizePt',
  'symbolFill',
  'symbolFillColor',
  'symbolEdgeColor',
  'symbolEdgeWidthPt',
  'fillOpacity',
  'barFill',
  'barFillColor',
  'barFillOpacity',
  'barEdgeColor',
  'barEdgeWidthPt',
  'errorBarColor',
  'lineColor',
  'lineStyle',
  'lineWidthPt',
] as const satisfies ReadonlyArray<keyof SeriesStyleOverride>;

export type SeriesLook = Pick<SeriesStyleOverride, (typeof SERIES_LOOK_FIELDS)[number]>;

/** Looks that hold a colour of their own. */
const COLOUR_FIELDS: ReadonlySet<string> = new Set(['symbolFillColor', 'symbolEdgeColor', 'barFillColor', 'barEdgeColor', 'errorBarColor', 'lineColor']);

/** Settings of the whole graph that belong to its looks, beyond its axes, legend and size. */
export const GRAPH_LOOK_FIELDS = [
  'symbolSizePt',
  'barWidthPct',
  'errorBarWidthPt',
  'errorCapWidthPt',
  'errorBarDirection',
  'pieHolePct',
] as const satisfies ReadonlyArray<keyof PlotSpec>;

/** All look fields of a style, those it does not set as undefined. */
export function seriesLook(style: Partial<SeriesStyleOverride> | undefined): SeriesLook {
  return Object.fromEntries(SERIES_LOOK_FIELDS.map((f) => [f, style?.[f]])) as SeriesLook;
}

/** True when the data set was given a colour or looks of its own. */
export function hasOwnLook(style: Partial<SeriesStyleOverride> | undefined): boolean {
  return style?.color !== undefined || SERIES_LOOK_FIELDS.some((f) => style?.[f] !== undefined);
}

/** The styles of a graph's data sets in the order of its table, one for each data set. */
export function seriesStylesByPlace(plot: PlotSpec, table: DataTable | undefined, results: readonly AnalysisResult[] = []): SeriesStyleOverride[] {
  return graphSeries(plot, table, results).map((s) => ({ ...plot.seriesStyles.find((st) => st.seriesId === s.id), seriesId: s.id }));
}

/**
 * The graph with its first data set looking like the first of `styles`, the second like the second,
 * and so on. Data sets whose counterpart has no looks of its own stay as they are.
 */
export function withSeriesStylesByPlace(
  plot: PlotSpec,
  table: DataTable | undefined,
  styles: ReadonlyArray<Partial<SeriesStyleOverride>>,
  options: { color: boolean; results?: readonly AnalysisResult[] },
): PlotSpec {
  const next = [...plot.seriesStyles];
  graphSeries(plot, table, options.results).forEach((s, i) => {
    const from = styles[i];
    if (!from || !hasOwnLook(from)) return;
    const at = next.findIndex((st) => st.seriesId === s.id);
    const own = next[at];
    const look = seriesLook(from);
    if (!options.color) for (const f of SERIES_LOOK_FIELDS) if (COLOUR_FIELDS.has(f)) Object.assign(look, { [f]: own?.[f] });
    const styled = { ...own, seriesId: s.id, ...look, ...(options.color && from.color ? { color: from.color } : {}) };
    if (at >= 0) next[at] = styled;
    else next.push(styled);
  });
  return { ...plot, seriesStyles: next };
}
