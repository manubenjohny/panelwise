/**
 * Order of the data sets on a graph (`PlotSpec.seriesOrder`): left to right on column and grouped
 * graphs, and top to bottom in the legend. Only the graph changes: the data table and its analyses
 * keep their order, and each data set keeps the colour and symbol it had.
 */
import type { DataTable, PlotSpec } from '../schema/index.js';

interface SeriesLike {
  id: string;
  name: string;
  color?: string;
}

/** The data sets of a table whose graphs can be reordered; empty for every other kind of table. */
export function tableSeries(table: DataTable | undefined): readonly SeriesLike[] {
  switch (table?.kind) {
    case 'xy':
      return table.series;
    case 'column':
      return table.columns;
    case 'grouped':
    case 'nested':
      return table.groups;
    default:
      return [];
  }
}

/** True when the graph draws its data sets one by one in an order of its own. */
export function canReorderSeries(plot: Pick<PlotSpec, 'kind'>, table: DataTable | undefined): boolean {
  return (
    (plot.kind === 'xy' || plot.kind === 'column' || plot.kind === 'grouped' || plot.kind === 'superplot') &&
    tableSeries(table).length > 1
  );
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

/** The table as the graph shows it, data sets in its order (the same table when nothing moves). */
export function tableInSeriesOrder<T extends DataTable>(table: T, order: readonly string[] | undefined): T {
  const now = tableSeries(table);
  const next = inSeriesOrder(now, order);
  if (next.every((s, i) => s.id === now[i]!.id)) return table;
  switch (table.kind) {
    case 'xy':
      return { ...table, series: next };
    case 'column':
      return { ...table, columns: next };
    default:
      return { ...table, groups: next };
  }
}

/** The order after one data set moved by `delta` places; undefined when that is the table's own order. */
export function moveSeries(table: DataTable, order: readonly string[] | undefined, seriesId: string, delta: number): string[] | undefined {
  const ids = inSeriesOrder(tableSeries(table), order).map((s) => s.id);
  const from = ids.indexOf(seriesId);
  if (from < 0) return order ? [...order] : undefined;
  const to = Math.max(0, Math.min(ids.length - 1, from + delta));
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ownOrder(table, ids);
}

/** The order back to front; undefined when that is the table's own order. */
export function reverseSeries(table: DataTable, order: readonly string[] | undefined): string[] | undefined {
  return ownOrder(table, inSeriesOrder(tableSeries(table), order).map((s) => s.id).reverse());
}

function ownOrder(table: DataTable, ids: string[]): string[] | undefined {
  return tableSeries(table).every((s, i) => s.id === ids[i]) ? undefined : ids;
}
