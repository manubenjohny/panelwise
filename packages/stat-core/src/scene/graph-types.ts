/**
 * Graph types a data table can be drawn as ("Draw as" in the graph inspector), and a plain view
 * of a table's columns that the volcano, forest and raster graphs read.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { isCellExcluded } from '../schema/index.js';
import type { DataTable, PlotKind, PlotSpec } from '../schema/types.js';
import { maxOfAll } from '../math/spread-safe.js';

/** `graph`: the table's own kind of graph (column, grouped, XY…). */
export type TableGraphType = 'graph' | 'heatmap' | 'volcano' | 'forest' | 'spectrum' | 'raster';

/** Graph kinds drawn from a table by their own scene builders (not the column / XY engine). */
export const TABLE_FIGURE_KINDS = ['volcano', 'forest', 'spectrum', 'raster'] as const;
export type TableFigureKind = (typeof TABLE_FIGURE_KINDS)[number];

export function isTableFigureKind(kind: PlotKind | string | undefined): kind is TableFigureKind {
  return kind === 'volcano' || kind === 'forest' || kind === 'spectrum' || kind === 'raster';
}

export const GRAPH_TYPE_LABEL: Readonly<Record<TableGraphType, string>> = {
  graph: 'Graph',
  heatmap: 'Heatmap',
  volcano: 'Volcano',
  forest: 'Forest',
  spectrum: 'Spectrum',
  raster: 'Raster',
};

export const GRAPH_TYPE_TITLE: Readonly<Record<TableGraphType, string>> = {
  graph: 'Points, bars or lines of the table',
  heatmap: 'One coloured cell per value',
  volcano: 'Fold change against −log10 P, one point per row, hits labelled',
  forest: 'An estimate with its confidence interval per row',
  spectrum: 'Mass spectrum: a stick per m/z, the tallest peaks labelled',
  raster: 'Event times as ticks, one row per trial or cell',
};

/** What a graph is drawn as. */
export function graphTypeOfPlot(plot: Pick<PlotSpec, 'kind'>): TableGraphType {
  if (plot.kind === 'heatmap') return 'heatmap';
  if (isTableFigureKind(plot.kind)) return plot.kind;
  return 'graph';
}

/** The table's own graph kind (what "Graph" draws). */
export function defaultGraphKindForTable(table: DataTable | undefined): PlotKind {
  if (!table) return 'column';
  if (table.kind === 'xy') return 'xy';
  if (table.kind === 'grouped') return 'grouped';
  return 'column';
}

// ---------------------------------------------------------------------------
// Columns of a table
// ---------------------------------------------------------------------------

export interface TableNumericColumn {
  id: string;
  name: string;
  units?: string;
  /** As entered (null where empty or not a number). */
  raw: (number | null)[];
  /** NaN where empty, not a number or excluded. */
  values: number[];
  excluded: boolean[];
}

export interface TableTextColumn {
  id: string;
  name: string;
  /** `id`, `categorical` or `ordinal` (multiple-variables tables). */
  kind: string;
  values: string[];
}

export interface TableColumnsView {
  rowCount: number;
  /** The table's row titles, or row numbers. */
  rowTitles: string[];
  numeric: TableNumericColumn[];
  text: TableTextColumn[];
  /** The table has row titles of its own. */
  hasRowTitles: boolean;
  /** The table's own row titles ('' where a row has none). */
  ownRowTitles: string[];
}

function toNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.trim().replace('−', '-'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Numeric and name columns of a column or multiple-variables table (null for other kinds). */
export function tableColumnsView(table: DataTable | undefined): TableColumnsView | null {
  if (!table) return null;
  const numericOf = (id: string, name: string, cells: readonly unknown[], n: number, units?: string): TableNumericColumn => {
    const raw: (number | null)[] = [];
    const values: number[] = [];
    const excluded: boolean[] = [];
    for (let i = 0; i < n; i++) {
      const v = toNumber(cells[i]);
      const ex = v !== null && isCellExcluded(table, { columnId: id, subcolumnIndex: 0, rowIndex: i });
      raw.push(v);
      excluded.push(ex);
      values.push(v === null || ex ? NaN : v);
    }
    return { id, name, units: units || undefined, raw, values, excluded };
  };
  const titles = (n: number) => Array.from({ length: n }, (_, i) => table.rowTitles?.[i]?.trim() || String(i + 1));
  const own = (n: number) => Array.from({ length: n }, (_, i) => table.rowTitles?.[i]?.trim() || '');
  const hasRowTitles = Boolean(table.rowTitles?.some((t) => t && t.trim()));
  if (table.kind === 'multiple_variables') {
    const n = maxOfAll(0, table.columns.map((c) => c.values.length));
    return {
      rowCount: n,
      rowTitles: titles(n),
      hasRowTitles,
      ownRowTitles: own(n),
      numeric: table.columns.filter((c) => c.kind === 'numeric').map((c) => numericOf(c.id, c.name, c.values, n, c.units)),
      text: table.columns
        .filter((c) => c.kind !== 'numeric')
        .map((c) => ({
          id: c.id,
          name: c.name,
          kind: c.kind,
          values: Array.from({ length: n }, (_, i) => (c.values[i] === null || c.values[i] === undefined ? '' : String(c.values[i]).trim())),
        })),
    };
  }
  if (table.kind === 'column') {
    const n = maxOfAll(0, table.columns.map((c) => c.values.length));
    return {
      rowCount: n,
      rowTitles: titles(n),
      hasRowTitles,
      ownRowTitles: own(n),
      numeric: table.columns.map((c) => numericOf(c.id, c.name, c.values, n, table.yUnits)),
      text: [],
    };
  }
  return null;
}

/** `labelColumnId` value that names rows by the table's row titles. */
export const ROW_TITLES_LABEL_ID = '__rows';

/** Names of the rows: the chosen name column, else the first id / categorical column, else the row titles. */
export function tableRowNames(
  view: TableColumnsView,
  labelColumnId?: string,
): { names: string[]; /** The row has a name of its own (not just its number). */ named: boolean[]; columnName?: string } {
  const col =
    view.text.find((c) => c.id === labelColumnId) ??
    (labelColumnId === ROW_TITLES_LABEL_ID
      ? undefined
      : view.text.find((c) => c.kind === 'id') ?? view.text.find((c) => c.kind === 'categorical') ?? view.text[0]);
  const names: string[] = [];
  const named: boolean[] = [];
  for (let i = 0; i < view.rowCount; i++) {
    const own = (col?.values[i] ?? '') || view.ownRowTitles[i] || '';
    names.push(own || view.rowTitles[i]!);
    named.push(Boolean(own));
  }
  return { names, named, columnName: col?.name };
}

function firstMatch(cols: readonly TableNumericColumn[], patterns: readonly RegExp[], skip: ReadonlySet<string>): TableNumericColumn | undefined {
  for (const re of patterns) {
    const hit = cols.find((c) => !skip.has(c.id) && re.test(c.name));
    if (hit) return hit;
  }
  return undefined;
}

/** A P-value column name that already holds −log10 P ("−log10 P", "neglog10_padj"…). */
export function looksNegLog10(name: string): boolean {
  return /(^|[^a-z])(-|−|neg|minus|m)?\s*log\s*_?\s*10/i.test(name) || /^-?log\s*p/i.test(name) || /^lod$/i.test(name);
}

const P_NAME = /p\.?\s*adj|padj|adj\.?\s*p|fdr|q\.?\s*val|qvalue|p\.?\s*val|pvalue|^p$|^p[_ .]/i;

/** Fold-change and P columns of a volcano plot, from the column names. */
export function guessVolcanoColumns(view: TableColumnsView): { foldChangeId?: string; pValueId?: string; pIsNegLog10: boolean } {
  const cols = view.numeric;
  const pLike = new Set(cols.filter((c) => looksNegLog10(c.name) || P_NAME.test(c.name)).map((c) => c.id));
  const fc =
    firstMatch(cols, [/log\s*_?2/i, /\blfc\b|logfc|log_fc/i, /fold|\bfc\b|ratio/i, /diff|change|effect|estimate/i], pLike) ??
    cols.find((c) => !pLike.has(c.id)) ??
    cols[0];
  const skip = new Set(fc ? [fc.id] : []);
  const p =
    firstMatch(cols, [/p\.?\s*adj|padj|adj\.?\s*p|fdr|q\.?\s*val|qvalue|\bq\b|bh/i, /p\.?\s*val|pvalue|\bp\b|^p[_ .]|signif/i], skip) ??
    cols.find((c) => !skip.has(c.id));
  if (!p) return { foldChangeId: fc?.id, pIsNegLog10: false };
  return { foldChangeId: fc?.id, pValueId: p.id, pIsNegLog10: pColumnIsNegLog10(p) };
}

/** A P column holds −log10 P: its name says so, or a value is above 1. */
export function pColumnIsNegLog10(col: Pick<TableNumericColumn, 'name' | 'values'>): boolean {
  if (looksNegLog10(col.name)) return true;
  for (const v of col.values) if (Number.isFinite(v) && v > 1) return true;
  return false;
}

/** The P column holds adjusted P (FDR, q). */
export function looksAdjustedP(name: string): boolean {
  return /adj|fdr|q\.?\s*val|qvalue|\bq\b|bh|bonf|holm/i.test(name);
}

/** Estimate, lower / upper limit and weight columns of a forest plot, from the column names. */
export function guessForestColumns(view: TableColumnsView): { estimateId?: string; lowerId?: string; upperId?: string; weightId?: string } {
  const cols = view.numeric;
  const used = new Set<string>();
  const take = (c: TableNumericColumn | undefined) => {
    if (c) used.add(c.id);
    return c?.id;
  };
  const lowerId = take(firstMatch(cols, [/lower|\blow\b|\blcl\b|\bll\b|ci[ _.-]?l|2\.5|^l(ower)?\s*ci/i, /^min/i], used));
  const upperId = take(firstMatch(cols, [/upper|\bhigh\b|\bucl\b|\bul\b|ci[ _.-]?u|97\.5|^u(pper)?\s*ci/i, /^max/i], used));
  const estimateId = take(
    firstMatch(cols, [/estimate|effect|\bhr\b|\bor\b|\brr\b|ratio|\bmean\b|\bmd\b|smd|diff|beta|coef|fold|^d$|^g$/i], used) ??
      cols.find((c) => !used.has(c.id)),
  );
  const restLower = lowerId ?? take(cols.find((c) => !used.has(c.id)));
  const restUpper = upperId ?? take(cols.find((c) => !used.has(c.id)));
  const weightId = firstMatch(cols, [/weight|^w$|^n$|\bn\b|sample size|count|events/i], used)?.id;
  return { estimateId, lowerId: restLower, upperId: restUpper, weightId };
}

/** Graph types that make sense for a table (the first is always its own graph). */
export function graphTypesForTable(table: DataTable | undefined): TableGraphType[] {
  if (!table) return ['graph'];
  const out: TableGraphType[] = ['graph'];
  if (table.kind === 'grouped' || table.kind === 'multiple_variables' || table.kind === 'column' || table.kind === 'xy') out.push('heatmap');
  const view = tableColumnsView(table);
  if (view) {
    // Rows that are genes / conditions need names: a name column, or row titles.
    const named = view.text.length > 0 || view.hasRowTitles;
    if (named && view.numeric.length >= 2) out.push('volcano');
    if (named && view.numeric.length >= 3) out.push('forest');
    if (view.numeric.length >= 1) out.push('raster');
  }
  if (table.kind === 'xy' && table.series.length > 0) out.push('spectrum');
  return out;
}

/**
 * The graph drawn as another type. Settings of every type are kept, so switching back restores
 * them. Axis titles taken over from the table are cleared, so each type names its own axes.
 */
export function withGraphType(plot: PlotSpec, table: DataTable | undefined, type: TableGraphType): PlotSpec {
  if (type === 'graph') return { ...plot, kind: defaultGraphKindForTable(table) };
  if (type === 'heatmap') return { ...plot, kind: 'heatmap', heatmap: { ...(plot.heatmap ?? {}), values: 'table' } };
  const titled = (t?: string, u?: string) => (t ? (u ? `${t} (${u})` : t) : '');
  const tx = table && 'xTitle' in table ? titled(table.xTitle, table.xUnits) : '';
  const ty = table && 'yTitle' in table ? titled(table.yTitle, table.yUnits) : '';
  return {
    ...plot,
    kind: type,
    xAxis: plot.xAxis.title && plot.xAxis.title === tx ? { ...plot.xAxis, title: '' } : plot.xAxis,
    yAxis: plot.yAxis.title && plot.yAxis.title === ty ? { ...plot.yAxis, title: '' } : plot.yAxis,
  };
}
