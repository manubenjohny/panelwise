/**
 * The data sets of a graph: which ones it draws, in what order, and what can be changed about each.
 *
 * Order (`PlotSpec.seriesOrder`) and `visible` in `seriesStyles` change only the graph: left to right
 * on column and grouped graphs, top to bottom in the legend. The data table and its analyses stay as
 * they are, and each data set keeps the colour and symbol it had.
 */
import type { AnalysisResult, DataTable, PlotKind, PlotSpec } from '../schema/index.js';

/** A data set as a graph lists it: a group, curve, outcome, slice or sample group. */
export interface GraphSeries {
  id: string;
  name: string;
  /** Its own colour in the data table, if it has one. */
  color?: string;
}

type SeriesChoices = Pick<PlotSpec, 'seriesStyles' | 'seriesOrder'>;

/** The data sets of a table, in the table's order; empty for tables graphs do not draw one by one. */
export function tableSeries(table: DataTable | undefined): readonly GraphSeries[] {
  switch (table?.kind) {
    case 'xy':
      return table.series;
    case 'column':
      return table.columns;
    case 'grouped':
    case 'nested':
      return table.groups;
    case 'survival':
      return table.arms;
    case 'contingency':
      return table.columns.map((c) => ({ id: c.id, name: c.name }));
    case 'parts_of_whole':
      return table.slices.map((s) => ({ id: s.id, name: s.label, color: s.color }));
    case 'multiple_variables':
      return table.columns.filter((c) => c.kind === 'numeric').map((c) => ({ id: c.id, name: c.name }));
    default:
      return [];
  }
}

/** Sample group of a PCA score without one. */
export const PCA_UNGROUPED = 'Samples';

/** Graphs that draw data sets one by one, each with looks of its own. */
const SERIES_KINDS: ReadonlySet<PlotKind> = new Set<PlotKind>([
  'xy',
  'column',
  'grouped',
  'superplot',
  'survival',
  'contingency',
  'parts_of_whole',
  'roc',
  'qq',
  'pca_biplot',
]);

/**
 * The data sets a graph draws, in the order automatic colours and symbols go by. ROC, Q–Q and PCA
 * graphs draw an analysis, so theirs are its curves, groups and sample groups.
 */
export function graphSeries(
  plot: Pick<PlotSpec, 'kind'>,
  table: DataTable | undefined,
  results: readonly AnalysisResult[] = [],
): readonly GraphSeries[] {
  if (!SERIES_KINDS.has(plot.kind)) return [];
  for (const r of results) {
    if (plot.kind === 'roc' && r.kind === 'roc') return r.curves;
    if (plot.kind === 'qq' && r.kind === 'assumptions') return r.perGroup.map((g) => ({ id: g.groupId, name: g.groupName }));
    if (plot.kind === 'pca_biplot' && r.kind === 'pca') {
      const names = new Set(r.scores.map((_, i) => r.sampleGroups?.[i] ?? PCA_UNGROUPED));
      return [...names].map((name) => ({ id: name, name }));
    }
  }
  return plot.kind === 'roc' || plot.kind === 'qq' || plot.kind === 'pca_biplot' ? [] : tableSeries(table);
}

/** What the settings of one data set can change on this graph. */
export interface SeriesStyleOptions {
  /** Symbol shape, size, filled or open, fill and edge. */
  symbol: boolean;
  /** Line style and width; `none` when it can also be left out. */
  line: false | 'always' | 'optional';
  /** What its fill and outline settings draw. */
  fill: 'bar' | 'box' | 'violin' | 'slice' | null;
  errorBar: boolean;
  /** It can be left off the graph. */
  hide: boolean;
  /** The graph has several, which can be moved. */
  reorder: boolean;
}

export function seriesStyleOptions(
  plot: Pick<PlotSpec, 'kind' | 'representation'>,
  table: DataTable | undefined,
  results: readonly AnalysisResult[] = [],
): SeriesStyleOptions {
  const several = graphSeries(plot, table, results).length > 1;
  const base: SeriesStyleOptions = { symbol: false, line: false, fill: null, errorBar: false, hide: several, reorder: several };
  switch (plot.kind) {
    case 'xy':
      return { ...base, symbol: true, line: 'optional', errorBar: true };
    case 'survival':
      return { ...base, symbol: true, line: 'always' };
    case 'roc':
      return { ...base, line: 'always' };
    case 'qq':
      return { ...base, symbol: true, line: 'optional' };
    case 'pca_biplot':
      return { ...base, symbol: true };
    case 'contingency':
      return { ...base, fill: 'bar' };
    case 'parts_of_whole':
      // A slice left out would change every percentage: exclude it in the data table instead.
      return { ...base, fill: 'slice', hide: false };
    case 'column':
    case 'grouped':
    case 'superplot': {
      if (table?.kind === 'nested') return { ...base, symbol: true, errorBar: true };
      const rep = plot.representation;
      const fill = rep.startsWith('bar') ? 'bar' : rep === 'box_points' ? 'box' : rep === 'violin_points' || rep === 'raincloud' ? 'violin' : null;
      return { ...base, symbol: rep !== 'bar_only', fill, errorBar: rep !== 'before_after' && rep !== 'superplot' };
    }
    default:
      return { ...base, hide: false, reorder: false };
  }
}

/** True when the graph draws several data sets one by one, in an order of its own. */
export function canReorderSeries(
  plot: Pick<PlotSpec, 'kind'>,
  table: DataTable | undefined,
  results: readonly AnalysisResult[] = [],
): boolean {
  return graphSeries(plot, table, results).length > 1;
}

/**
 * Items in the graph's order. Data sets the order does not name (added to the table since) follow
 * at the end; names of deleted ones are ignored.
 */
export function inSeriesOrder<T extends { id: string }>(items: readonly T[], order: readonly string[] | undefined): T[] {
  if (!order?.length) return [...items];
  const byId = new Map(items.map((it) => [it.id, it]));
  const out: T[] = [];
  for (const id of order) {
    const item = byId.get(id);
    if (!item) continue;
    out.push(item);
    byId.delete(id);
  }
  return [...out, ...items.filter((it) => byId.has(it.id))];
}

/**
 * The data sets that are left off this graph. Empty when that would leave nothing to draw (every
 * other data set was deleted from the table since).
 */
export function hiddenSeriesIds(plot: Partial<SeriesChoices> | undefined, series: ReadonlyArray<{ id: string }>): ReadonlySet<string> {
  const off = new Set((plot?.seriesStyles ?? []).filter((st) => st.visible === false).map((st) => st.seriesId));
  const hidden = series.filter((s) => off.has(s.id)).map((s) => s.id);
  return new Set(hidden.length < series.length ? hidden : []);
}

/** Items as the graph shows them: in its order, without the hidden ones. */
export function seriesOnGraph<T extends { id: string }>(plot: Partial<SeriesChoices> | undefined, items: readonly T[]): T[] {
  const hidden = hiddenSeriesIds(plot, items);
  return inSeriesOrder(items, plot?.seriesOrder).filter((it) => !hidden.has(it.id));
}

/**
 * The table as the graph shows it (the same table when nothing moves or hides). XY tables keep their
 * hidden data sets, which the XY graph leaves out itself together with their fits; a pie keeps its
 * order and slices, whose exclusions go by their place in the table.
 */
export function tableOnGraph<T extends DataTable>(plot: Pick<PlotSpec, 'kind'> & SeriesChoices, table: T): T {
  if (!canReorderSeries(plot, table) || table.kind === 'parts_of_whole') return table;
  const now = tableSeries(table);
  const ids =
    table.kind === 'xy'
      ? inSeriesOrder(now, plot.seriesOrder).map((s) => s.id)
      : seriesOnGraph(plot, now).map((s) => s.id);
  if (ids.length === now.length && ids.every((id, i) => id === now[i]!.id)) return table;
  const pick = <I extends { id: string }>(items: readonly I[]): I[] => {
    const byId = new Map(items.map((it) => [it.id, it]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  };
  switch (table.kind) {
    case 'xy':
      return { ...table, series: pick(table.series) };
    case 'column':
    case 'contingency':
      return { ...table, columns: pick<{ id: string }>(table.columns) };
    case 'multiple_variables':
      return { ...table, columns: [...table.columns.filter((c) => c.kind !== 'numeric'), ...pick(table.columns)] };
    case 'survival':
      return { ...table, arms: pick(table.arms) };
    case 'grouped':
    case 'nested':
      return { ...table, groups: pick<{ id: string }>(table.groups) };
    default:
      return table;
  }
}

/**
 * The order after one data set is put at place `to` (0 is first); undefined when that is the data
 * sets' own order.
 */
export function placeSeries(
  series: ReadonlyArray<{ id: string }>,
  order: readonly string[] | undefined,
  seriesId: string,
  to: number,
): string[] | undefined {
  const ids = inSeriesOrder(series, order).map((s) => s.id);
  const from = ids.indexOf(seriesId);
  if (from < 0) return order ? [...order] : undefined;
  ids.splice(from, 1);
  ids.splice(Math.max(0, Math.min(ids.length, Math.round(to))), 0, seriesId);
  return ownOrder(series, ids);
}

/**
 * The order after one data set is dropped at place `to` among those the graph shows (0 is first).
 * Hidden data sets keep their place beside the ones around them.
 */
export function placeSeriesOnGraph(
  plot: SeriesChoices,
  series: ReadonlyArray<{ id: string }>,
  seriesId: string,
  to: number,
): string[] | undefined {
  const shown = seriesOnGraph(plot, series);
  const others = shown.filter((s) => s.id !== seriesId);
  if (others.length === 0 || shown[Math.round(to)]?.id === seriesId) return plot.seriesOrder;
  const rest = inSeriesOrder(series, plot.seriesOrder).filter((s) => s.id !== seriesId);
  const next = others[Math.max(0, Math.round(to))];
  const at = next ? rest.indexOf(next) : rest.indexOf(others[others.length - 1]!) + 1;
  return placeSeries(series, plot.seriesOrder, seriesId, at);
}

/** The order back to front; undefined when that is the data sets' own order. */
export function reverseSeries(series: ReadonlyArray<{ id: string }>, order: readonly string[] | undefined): string[] | undefined {
  return ownOrder(series, inSeriesOrder(series, order).map((s) => s.id).reverse());
}

function ownOrder(series: ReadonlyArray<{ id: string }>, ids: string[]): string[] | undefined {
  return series.every((s, i) => s.id === ids[i]) ? undefined : ids;
}
