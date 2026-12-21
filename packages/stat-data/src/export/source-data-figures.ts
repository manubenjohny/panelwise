/**
 * Source data of the graph types drawn by their own builders (volcano, forest, mass spectrum,
 * event raster), and the drawn order of a clustered table heatmap: the values each graph draws,
 * in the order drawn, with what was left out.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  buildSpectrumScene,
  forestData,
  forestValueText,
  isTableFigureKind,
  rasterData,
  spectrumData,
  tableColumnsView,
  tableHeatmapDrawnOrder,
  tableRowNames,
  volcanoData,
  type SceneNode,
  type TableNumericColumn,
  pushAll,
} from '@sigcurve/stat-core';
import { getActiveExclusion, type CellExclusion, type DataTable, type PlotSpec } from '@sigcurve/stat-core/schema';
import type { XlsxCellValue } from '../codecs/xlsx.js';

type Row = XlsxCellValue[];

/** Same shape as the source-data sheet's exclusion sink. */
export interface FigureCellSink {
  mode: 'omit' | 'mark';
  excluded: Array<{ column: string; row: number; value: number; reason: string }>;
}

/** Same shape as the source-data sheet's data block. */
export interface FigurePanelData {
  data: Row[];
  notes: string[];
  drawsExcluded: boolean;
}

function exclusionText(ex: CellExclusion): string {
  const source = ex.source === 'rout' ? 'ROUT outlier' : ex.source === 'grubbs' ? 'Grubbs outlier' : 'Excluded manually';
  const why = ex.reason?.trim() || ex.ruleDetail?.trim() || '';
  return why ? `${source}: ${why}` : source;
}

function num(v: number): string {
  return String(Number(v.toPrecision(15)));
}

/** One numeric cell of a column view: excluded values are recorded and written blank or marked. */
function cell(table: DataTable, sink: FigureCellSink, col: TableNumericColumn, row: number): XlsxCellValue {
  const raw = col.raw[row];
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return null;
  if (col.excluded[row]) {
    const ex = getActiveExclusion(table, { columnId: col.id, subcolumnIndex: 0, rowIndex: row });
    sink.excluded.push({ column: col.name, row: row + 1, value: raw, reason: ex ? exclusionText(ex) : 'Excluded' });
    return sink.mode === 'mark' ? `${num(raw)} (excluded)` : null;
  }
  return raw;
}

function round(v: number, digits = 6): number {
  return Number(v.toPrecision(digits));
}

// ---------------------------------------------------------------------------
// Volcano
// ---------------------------------------------------------------------------

function volcanoBlock(table: DataTable, plot: PlotSpec, sink: FigureCellSink): FigurePanelData {
  const d = volcanoData(table, plot.volcano);
  const view = tableColumnsView(table);
  if (!d || !view) return { data: [['Note', 'The table has no fold-change and P columns to plot.']], notes: [], drawsExcluded: false };
  const byRow = new Map(d.points.map((p, i) => [p.row, { p, i }]));
  const names = tableRowNames(view, plot.volcano?.labelColumnId).names;
  const labelled = new Set(d.labelled);
  const status = { up: 'Up', down: 'Down', ns: 'Not significant' } as const;
  const data: Row[] = [
    ['Row', d.labelColumnName ?? 'Name', d.foldChangeColumn.name, d.pColumn.name, d.pIsNegLog10 ? 'Drawn at −log10 P' : '−log10 P (drawn)', 'Status', 'Labelled'],
  ];
  for (let r = 0; r < view.rowCount; r++) {
    const fc = cell(table, sink, d.foldChangeColumn, r);
    const p = cell(table, sink, d.pColumn, r);
    const hit = byRow.get(r);
    const name = hit?.p.name ?? names[r] ?? String(r + 1);
    if (!hit) {
      if (fc === null && p === null) continue;
      const why = d.foldChangeColumn.excluded[r] || d.pColumn.excluded[r] ? 'Not drawn (excluded)' : 'Not drawn (missing or invalid value)';
      data.push([r + 1, name, fc, p, null, why, null]);
      continue;
    }
    data.push([r + 1, name, fc, p, round(hit.p.negLog10P), status[hit.p.status], labelled.has(hit.i) ? 'yes' : null]);
  }
  const ns = d.points.length - d.up - d.down;
  const notes = [
    `Hits: ${d.pIsNegLog10 ? `−log10 P > ${num(round(d.negLog10Threshold))}` : `P < ${num(d.pThreshold)}`} and |fold change| ≥ ${num(d.foldChangeThreshold)}; ${d.up} up, ${d.down} down, ${ns} not significant.`,
  ];
  const capped = d.points.filter((p) => p.capped).length;
  if (capped > 0) notes.push(`${capped} P value${capped === 1 ? '' : 's'} of 0 drawn at the highest finite −log10 P.`);
  return { data, notes, drawsExcluded: false };
}

// ---------------------------------------------------------------------------
// Forest
// ---------------------------------------------------------------------------

function forestBlock(table: DataTable, plot: PlotSpec, sink: FigureCellSink): FigurePanelData {
  const d = forestData(table, plot.forest);
  const view = tableColumnsView(table);
  if (!d || !view) return { data: [['Note', 'The table has no estimate column to plot.']], notes: [], drawsExcluded: false };
  const decimals = plot.forest?.decimals ?? 2;
  const cols = [d.estimateColumn, d.lowerColumn, d.upperColumn, d.weightColumn].filter((c): c is TableNumericColumn => Boolean(c));
  const data: Row[] = [['Row (top to bottom)', d.labelColumnName ?? 'Label', ...cols.map((c) => c.name), 'Shown as']];
  const drawn = new Map(d.rows.map((r) => [r.row, r]));
  for (let r = 0; r < view.rowCount; r++) {
    const values = cols.map((c) => cell(table, sink, c, r));
    const fr = drawn.get(r);
    if (!fr) {
      if (values.every((v) => v === null)) continue;
      data.push([r + 1, view.ownRowTitles[r] || null, ...values, 'Not drawn (excluded or missing estimate)']);
      continue;
    }
    data.push([r + 1, fr.label, ...values, fr.heading ? 'Heading' : forestValueText(fr, decimals)]);
  }
  const notes: string[] = [];
  notes.push(d.reference === null ? 'No reference line.' : `Reference line at ${d.reference}.`);
  if (d.logScale) notes.push('Estimates on a logarithmic axis.');
  if (d.weightColumn) notes.push(`Marker area in proportion to ${d.weightColumn.name}.`);
  return { data, notes, drawsExcluded: false };
}

// ---------------------------------------------------------------------------
// Spectrum
// ---------------------------------------------------------------------------

function labelledRows(nodes: readonly SceneNode[], role: string): Set<number> {
  const out = new Set<number>();
  const visit = (n: SceneNode) => {
    if (n.kind === 'group') n.children.forEach(visit);
    else if (n.dataAttr?.role === role && n.dataAttr.row !== undefined) out.add(Number(n.dataAttr.row));
  };
  nodes.forEach(visit);
  return out;
}

function spectrumBlock(table: DataTable, plot: PlotSpec, sink: FigureCellSink): FigurePanelData {
  if (table.kind !== 'xy') return { data: [['Note', 'A spectrum needs an XY table.']], notes: [], drawsExcluded: false };
  const d = spectrumData(table, plot);
  const series = table.series.find((s) => s.id === plot.spectrum?.seriesId) ?? table.series[0];
  if (!d || !series) return { data: [['Note', 'The table has no values to plot.']], notes: [], drawsExcluded: false };
  // Excluded intensities.
  const reps = table.subcolumnFormat === 'replicates' ? series.subcolumns.length : 1;
  const allExcluded = new Set<number>();
  table.xValues.forEach((_, i) => {
    let excluded = 0;
    let present = 0;
    for (let k = 0; k < reps; k++) {
      const v = series.subcolumns[k]?.[i];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      present++;
      const ex = getActiveExclusion(table, { columnId: series.id, subcolumnIndex: k, rowIndex: i });
      if (!ex) continue;
      excluded++;
      sink.excluded.push({ column: reps > 1 ? `${series.name} (replicate ${k + 1})` : series.name, row: i + 1, value: v, reason: exclusionText(ex) });
    }
    if (present > 0 && excluded === present) allExcluded.add(i);
  });
  const doc = buildSpectrumScene({ table, spec: plot });
  const labelled = labelledRows(doc.layers.flatMap((l) => l.nodes), 'spectrum-label');
  const xName = table.xTitle || 'm/z';
  const data: Row[] = [['Row', xName, `${series.name}${reps > 1 ? ' (mean of replicates)' : ''}`, 'Relative intensity (%)', 'Labelled']];
  // Only a range set on the axis leaves points out (the default range spans every drawn point).
  const lo = typeof plot.xAxis?.min === 'number' ? plot.xAxis.min : null;
  const hi = typeof plot.xAxis?.max === 'number' ? plot.xAxis.max : null;
  const inRange = (x: number) => (lo === null || x >= Math.min(lo, hi ?? lo)) && (hi === null || x <= Math.max(hi, lo ?? hi));
  const rows: Array<{ mz: number; row: Row }> = d.points.map((p) => ({
    mz: p.mz,
    row: [p.row + 1, p.mz, p.intensity, round(p.relative), labelled.has(p.row) ? 'yes' : null],
  }));
  if (sink.mode === 'mark') {
    for (const i of allExcluded) {
      const x = table.xValues[i];
      if (typeof x !== 'number' || !inRange(x)) continue;
      const v = series.subcolumns.find((sc) => typeof sc[i] === 'number')?.[i];
      rows.push({ mz: x, row: [i + 1, x, typeof v === 'number' ? `${num(v)} (excluded)` : null, null, null] });
    }
  }
  rows.sort((a, b) => a.mz - b.mz || Number(a.row[0]) - Number(b.row[0]));
  pushAll(data, rows.map((r) => r.row));
  const base = d.points.reduce((best, p) => (p.intensity > best.intensity ? p : best), d.points[0]!);
  const notes = [`Base peak (100%): ${xName} ${num(base.mz)}, ${series.name} ${num(base.intensity)}.`];
  const outside = table.xValues.filter((x) => typeof x === 'number' && Number.isFinite(x) && !inRange(x)).length;
  if (outside > 0) notes.push(`${outside} point${outside === 1 ? '' : 's'} outside the ${xName} range ${num(d.xMin)}–${num(d.xMax)} not drawn.`);
  if (!d.relative) notes.push('Intensity drawn as entered.');
  return { data, notes, drawsExcluded: false };
}

// ---------------------------------------------------------------------------
// Raster
// ---------------------------------------------------------------------------

function rasterBlock(table: DataTable, plot: PlotSpec, sink: FigureCellSink): FigurePanelData {
  const d = rasterData(table, plot);
  const view = tableColumnsView(table);
  if (!d || !view) return { data: [['Note', 'The table has no event times to plot.']], notes: [], drawsExcluded: false };
  const timeHead = d.timeUnit ? `Event times (${d.timeUnit})` : 'Event times';
  const data: Row[] = [['Row (top to bottom)', 'Column', 'Events drawn', timeHead]];
  let outside = 0;
  d.rows.forEach((r, k) => {
    const col = view.numeric.find((c) => c.id === r.id);
    const marked: Row = [];
    if (col) {
      col.raw.forEach((_, i) => {
        const v = cell(table, sink, col, i);
        if (typeof v === 'string') marked.push(v);
      });
      outside += col.values.filter((v) => Number.isFinite(v) && (v < d.tMin || v > d.tMax)).length;
    }
    data.push([k + 1, r.name, r.events.length, ...r.events, ...marked]);
  });
  const sort = plot.raster?.sort ?? 'none';
  const notes: string[] = [];
  if (sort === 'first_event') notes.push('Rows sorted by first event.');
  else if (sort === 'count') notes.push('Rows sorted by number of events.');
  const stim = plot.raster?.stimulus;
  if (stim && Number.isFinite(stim.start) && Number.isFinite(stim.end)) {
    notes.push(`Shaded window: ${num(stim.start)}–${num(stim.end)}${d.timeUnit ? ` ${d.timeUnit}` : ''}${stim.label ? ` (${stim.label})` : ''}.`);
  }
  if (outside > 0) notes.push(`${outside} event${outside === 1 ? '' : 's'} outside ${num(d.tMin)}–${num(d.tMax)} not drawn.`);
  return { data, notes, drawsExcluded: false };
}

// ---------------------------------------------------------------------------
// Entry points (used by source-data.ts)
// ---------------------------------------------------------------------------

/** The data block of a volcano, forest, spectrum or raster graph (null for other graphs). */
export function figureGraphPanelData(table: DataTable, plot: PlotSpec, sink: FigureCellSink): FigurePanelData | null {
  switch (plot.kind) {
    case 'volcano':
      return volcanoBlock(table, plot, sink);
    case 'forest':
      return forestBlock(table, plot, sink);
    case 'spectrum':
      return spectrumBlock(table, plot, sink);
    case 'raster':
      return rasterBlock(table, plot, sink);
    default:
      return null;
  }
}

/** The "Error bars" line of these graphs (null for other graphs). */
export function figureGraphErrorBars(plot: PlotSpec, table?: DataTable): string | null {
  if (!isTableFigureKind(plot.kind)) return null;
  switch (plot.kind) {
    case 'volcano':
      return 'None (one point per row)';
    case 'forest': {
      const d = table ? forestData(table, plot.forest) : null;
      if (d && d.lowerColumn && d.upperColumn) return `Estimate with interval from ${d.lowerColumn.name} to ${d.upperColumn.name}`;
      return d ? 'Estimate (no interval)' : 'Estimate with interval';
    }
    case 'spectrum':
      return 'None (one stick per m/z)';
    default:
      return 'None (one tick per event)';
  }
}

/** Rows giving the drawn order of a clustered table heatmap (empty when not clustered). */
export function heatmapClusterOrderRows(table: DataTable, plot: PlotSpec): Row[] {
  if (plot.kind !== 'heatmap') return [];
  const h = plot.heatmap ?? {};
  const tableValues = h.values === 'table' || (h.values === undefined && table.kind !== 'multiple_variables');
  if (!tableValues || !h.cluster || h.cluster === 'none') return [];
  const order = tableHeatmapDrawnOrder(table, h);
  if (!order || (!order.rowsClustered && !order.colsClustered)) return [];
  const dist = h.distance === 'correlation' ? 'correlation distance (1 − r)' : 'Euclidean distance';
  const which = order.rowsClustered && order.colsClustered ? 'rows and columns' : order.rowsClustered ? 'rows' : 'columns';
  const scale = h.scale === 'rows' ? ', on row z-scores' : h.scale === 'columns' ? ', on column z-scores' : '';
  const n = Math.max(order.rowNames.length, order.colNames.length);
  const rows: Row[] = [[], [`Drawn order: ${which} clustered by average linkage, ${dist}${scale}`], ['Position', 'Row (top to bottom)', 'Column (left to right)']];
  for (let i = 0; i < n; i++) rows.push([i + 1, order.rowNames[i] ?? null, order.colNames[i] ?? null]);
  return rows;
}
