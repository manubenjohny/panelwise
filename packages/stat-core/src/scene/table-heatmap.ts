/**
 * Heatmap of a data table (`PlotSpec.kind === 'heatmap'`, `heatmap.values` 'table'): one cell per
 * value, rows and columns as in the table (replicates averaged), the value as colour, with a
 * colour bar. Rows or columns can be shown as z-scores to compare patterns, and reordered by
 * hierarchical clustering with their dendrograms. Cells are vector rectangles; very large tables
 * are drawn as one lossless image.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { isCellExcluded } from '../schema/index.js';
import type { CellValue, DataTable, PlotSpec, TableHeatmapOptions } from '../schema/types.js';
import type { HeatmapColourMap } from '../schema/trace-types.js';
import { colourBarWidthMm, heatmapColour, heatmapColourIsDark, heatmapImageNode, heatmapLimits, renderColourBar } from './heatmap-colour.js';
import {
  DEFAULT_TYPOGRAPHY,
  computeTitleLayout,
  estimateTextWidthMm,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type TypographySpec,
} from './layout.js';
import { PT_TO_MM, createEmptySceneDocument, getOrCreateLayer, type SceneDocument } from './types.js';
import { renderFigureAnnotations } from './figure-kit.js';
import { MAX_CLUSTER_ITEMS, clusterVectors, renderDendrogram, type ClusterTree } from './cluster.js';
import { maxOfAll } from '../math/spread-safe.js';

/** Rows and columns in the order drawn, with the clustering trees when clustered. */
export interface TableHeatmapClusters {
  rowOrder: number[];
  colOrder: number[];
  rowTree?: ClusterTree;
  colTree?: ClusterTree;
}

/**
 * Order of the heatmap's rows and columns: as in the table, or by average-linkage clustering of
 * `values` (as shown: transposed and scaled). Matrices over 2000 rows / columns are not clustered.
 */
export function clusterHeatmap(values: readonly (readonly number[])[], opts: Pick<TableHeatmapOptions, 'cluster' | 'distance'>): TableHeatmapClusters {
  const rows = values.length;
  const cols = maxOfAll(0, values.map((r) => r.length));
  const which = opts.cluster ?? 'none';
  const dist = opts.distance ?? 'euclidean';
  const out: TableHeatmapClusters = { rowOrder: Array.from({ length: rows }, (_, i) => i), colOrder: Array.from({ length: cols }, (_, i) => i) };
  if ((which === 'rows' || which === 'both') && rows > 1 && rows <= MAX_CLUSTER_ITEMS) {
    out.rowTree = clusterVectors(values, dist);
    out.rowOrder = out.rowTree.order;
  }
  if ((which === 'columns' || which === 'both') && cols > 1 && cols <= MAX_CLUSTER_ITEMS) {
    const byColumn = Array.from({ length: cols }, (_, c) => values.map((r) => r[c] ?? NaN));
    out.colTree = clusterVectors(byColumn, dist);
    out.colOrder = out.colTree.order;
  }
  return out;
}

/** Row and column names of a table heatmap in the order drawn (after swapping and clustering). */
export function tableHeatmapDrawnOrder(
  table: DataTable,
  opts: TableHeatmapOptions = {},
): { rowNames: string[]; colNames: string[]; rowsClustered: boolean; colsClustered: boolean } | null {
  const base = tableHeatmapMatrix(table);
  if (!base) return null;
  const t = opts.transpose;
  const rowNames = t ? base.colNames : base.rowNames;
  const colNames = t ? base.rowNames : base.colNames;
  const values = t ? base.colNames.map((_, c) => base.rowNames.map((__, r) => base.values[r]![c]!)) : base.values;
  const scale = opts.scale ?? 'none';
  const cl = clusterHeatmap(scale === 'none' ? values : zScoreMatrix(values, scale), opts);
  return {
    rowNames: cl.rowOrder.map((r) => rowNames[r]!),
    colNames: cl.colOrder.map((c) => colNames[c]!),
    rowsClustered: Boolean(cl.rowTree),
    colsClustered: Boolean(cl.colTree),
  };
}

export interface TableHeatmapMatrix {
  rowNames: string[];
  colNames: string[];
  /** values[row][col]; NaN where there is none. */
  values: number[][];
  /** What the rows and columns are (factor names), when the table says. */
  rowTitle?: string;
  colTitle?: string;
  /** The quantity, e.g. "Amplitude (pA)". */
  valueTitle?: string;
}

const num = (v: CellValue | string | undefined): number => (typeof v === 'number' && Number.isFinite(v) ? v : NaN);
const titled = (t?: string, u?: string) => (t ? (u ? `${t} (${u})` : t) : undefined);

function meanOf(vals: number[]): number {
  const f = vals.filter(Number.isFinite);
  return f.length ? f.reduce((a, b) => a + b, 0) / f.length : NaN;
}

function fmtX(v: CellValue | undefined, i: number): string {
  return typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6).replace('-', '−') : String(i + 1);
}

/** The table as a matrix of numbers (null when this kind of table has none to show). */
export function tableHeatmapMatrix(table: DataTable): TableHeatmapMatrix | null {
  const ok = (columnId: string, subcolumnIndex: number, rowIndex: number) => !isCellExcluded(table, { columnId, subcolumnIndex, rowIndex });
  switch (table.kind) {
    case 'multiple_variables': {
      const numeric = table.columns.filter((c) => c.kind === 'numeric');
      const label = table.columns.find((c) => c.kind === 'id') ?? table.columns.find((c) => c.kind === 'categorical');
      const n = maxOfAll(0, numeric.map((c) => c.values.length));
      if (!numeric.length || !n) return null;
      return {
        rowNames: Array.from({ length: n }, (_, i) => table.rowTitles?.[i] || (label ? String(label.values[i] ?? '') : '') || String(i + 1)),
        colNames: numeric.map((c) => (c.units ? `${c.name} (${c.units})` : c.name)),
        values: Array.from({ length: n }, (_, i) => numeric.map((c) => (ok(c.id, 0, i) ? num(c.values[i]) : NaN))),
        rowTitle: label?.name,
      };
    }
    case 'grouped': {
      const n = maxOfAll(table.rowLabels.length, table.groups.map((g) => maxOfAll(0, g.subcolumns.map((s) => s.length))));
      if (!table.groups.length || !n) return null;
      const reps = table.subcolumnFormat === 'replicates';
      return {
        rowNames: Array.from({ length: n }, (_, i) => table.rowLabels[i] || String(i + 1)),
        colNames: table.groups.map((g) => g.name),
        values: Array.from({ length: n }, (_, i) =>
          table.groups.map((g) =>
            reps ? meanOf(g.subcolumns.map((s, k) => (ok(g.id, k, i) ? num(s[i]) : NaN))) : ok(g.id, 0, i) ? num(g.subcolumns[0]?.[i]) : NaN,
          ),
        ),
        rowTitle: table.rowFactorName,
        colTitle: table.columnFactorName,
        valueTitle: titled(table.yTitle, table.yUnits),
      };
    }
    case 'column': {
      const n = maxOfAll(0, table.columns.map((c) => c.values.length));
      if (!table.columns.length || !n) return null;
      return {
        rowNames: Array.from({ length: n }, (_, i) => table.rowTitles?.[i] || String(i + 1)),
        colNames: table.columns.map((c) => c.name),
        values: Array.from({ length: n }, (_, i) => table.columns.map((c) => (ok(c.id, 0, i) ? num(c.values[i]) : NaN))),
        valueTitle: titled(table.yTitle, table.yUnits),
      };
    }
    case 'xy': {
      const n = table.xValues.length;
      if (!table.series.length || !n) return null;
      const reps = table.subcolumnFormat === 'replicates';
      return {
        rowNames: table.xValues.map((x, i) => table.rowTitles?.[i] || fmtX(x, i)),
        colNames: table.series.map((s) => s.name),
        values: Array.from({ length: n }, (_, i) =>
          table.series.map((s) =>
            reps ? meanOf(s.subcolumns.map((sc, k) => (ok(s.id, k, i) ? num(sc[i]) : NaN))) : ok(s.id, 0, i) ? num(s.subcolumns[0]?.[i]) : NaN,
          ),
        ),
        rowTitle: titled(table.xTitle, table.xUnits),
        valueTitle: titled(table.yTitle, table.yUnits),
      };
    }
    default:
      return null;
  }
}

/** Each row (or column) as z-scores: (value − its mean) / its SD. */
export function zScoreMatrix(values: number[][], by: 'rows' | 'columns'): number[][] {
  const rows = values.length;
  const cols = maxOfAll(0, values.map((r) => r.length));
  const out = values.map((r) => r.slice());
  const lines = by === 'rows' ? rows : cols;
  for (let k = 0; k < lines; k++) {
    const get = (j: number) => (by === 'rows' ? values[k]![j]! : values[j]?.[k] ?? NaN);
    const len = by === 'rows' ? values[k]!.length : rows;
    const f: number[] = [];
    for (let j = 0; j < len; j++) if (Number.isFinite(get(j))) f.push(get(j));
    const m = f.length ? f.reduce((a, b) => a + b, 0) / f.length : 0;
    const sd = f.length > 1 ? Math.sqrt(f.reduce((a, b) => a + (b - m) ** 2, 0) / (f.length - 1)) : 0;
    for (let j = 0; j < len; j++) {
      const v = get(j);
      const z = Number.isFinite(v) && sd > 0 ? (v - m) / sd : Number.isFinite(v) ? 0 : NaN;
      if (by === 'rows') out[k]![j] = z;
      else if (out[j]) out[j]![k] = z;
    }
  }
  return out;
}

function autoDecimals(lo: number, hi: number): number {
  const span = Math.max(Math.abs(lo), Math.abs(hi));
  return span >= 100 ? 0 : span >= 10 ? 1 : 2;
}

export interface TableHeatmapRenderInput {
  table: DataTable;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

export function buildTableHeatmapScene(input: TableHeatmapRenderInput): SceneDocument {
  const spec = input.spec;
  const opts: TableHeatmapOptions = spec?.heatmap ?? {};
  const typo: TypographySpec = {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: spec?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    tickLabelSizePt: spec?.tickLabelSizePt ?? spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt,
    axisTitleSizePt: spec?.axisTitleSizePt ?? spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt,
    annotationSizePt: spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt,
    titleSizePt: spec?.titleSizePt ?? (spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt) + 1,
    ...input.typography,
  };
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? input.table.name },
  });
  getOrCreateLayer(doc, 'background').nodes.push({ kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor });

  const base = tableHeatmapMatrix(input.table);
  if (!base) {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'text',
      x: widthMm / 2,
      y: heightMm / 2,
      text: 'This table has no values to show as a heatmap',
      fontFamily: typo.fontFamily,
      fontSizePt: typo.annotationSizePt,
      fill: typo.mutedColor,
      textAnchor: 'middle',
    });
    return doc;
  }
  let m = base;
  if (opts.transpose) {
    m = {
      rowNames: base.colNames,
      colNames: base.rowNames,
      values: base.colNames.map((_, c) => base.rowNames.map((__, r) => base.values[r]![c]!)),
      rowTitle: base.colTitle,
      colTitle: base.rowTitle,
      valueTitle: base.valueTitle,
    };
  }
  m = { ...m, rowTitle: opts.rowTitle ?? m.rowTitle, colTitle: opts.columnTitle ?? m.colTitle };
  const scale = opts.scale ?? 'none';
  const scaled = scale === 'none' ? m.values : zScoreMatrix(m.values, scale);
  // Clustering reorders rows / columns (of the values as shown).
  const clusters = clusterHeatmap(scaled, opts);
  const values = clusters.rowOrder.map((r) => clusters.colOrder.map((c) => scaled[r]?.[c] ?? NaN));
  const unordered = m;
  m = { ...m, rowNames: clusters.rowOrder.map((r) => unordered.rowNames[r]!), colNames: clusters.colOrder.map((c) => unordered.colNames[c]!) };
  const map: HeatmapColourMap = opts.colourMap ?? (scale === 'none' ? 'viridis' : 'blue_white_red');
  const lim = heatmapLimits(values.flat(), map, opts.min, opts.max);
  const label = opts.label ?? (scale === 'none' ? m.valueTitle ?? '' : 'z-score');

  // Layout: row names left, column names below (turned when long), colour bar right.
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const rows = m.rowNames.length;
  const cols = m.colNames.length;
  const titleLayout = computeTitleLayout(spec?.showTitle ? spec.title : undefined, widthMm, typo);
  // Dendrograms: left of the row names, above the cells.
  const rowDendroW = clusters.rowTree ? Math.min(12, Math.max(5, widthMm * 0.08)) : 0;
  const colDendroH = clusters.colTree ? Math.min(10, Math.max(4, heightMm * 0.1)) : 0;
  const marginTop = Math.max(1.5, spec?.showTitle ? titleLayout.marginTopMm : 1.5) + (colDendroH ? colDendroH + 0.8 : 0);
  const rowNameW = Math.min(28, maxOfAll(0, m.rowNames.map((n) => estimateTextWidthMm(n, pt))));
  const rowTitleW = m.rowTitle ? textH * 1.4 : 0;
  const rowDendroSpace = rowDendroW ? rowDendroW + 1.0 : 0;
  const marginLeft = rowNameW + 1.4 + rowDendroSpace + rowTitleW + 0.6;
  const marginRight = colourBarWidthMm(lim.min, lim.max, label, typo) + 2.2;
  const plotW = Math.max(10, widthMm - marginLeft - marginRight);
  const colW0 = cols ? plotW / cols : plotW;
  const colNameW = Math.min(28, maxOfAll(0, m.colNames.map((n) => estimateTextWidthMm(n, pt))));
  const turn = colNameW > colW0 * 0.95;
  const colNameH = turn ? Math.min(28, colNameW * Math.SQRT1_2 + textH * 0.8) : textH;
  const colTitleH = m.colTitle ? textH * 1.5 : 0;
  const marginBottom = colNameH + 1.6 + colTitleH + 0.6;
  const plotH = Math.max(6, heightMm - marginTop - marginBottom);
  const box: PlotBoxMm = { x: marginLeft, y: marginTop, width: plotW, height: plotH };
  doc.metadata = { ...doc.metadata, plotBoxMm: box };
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);

  const cw = cols ? box.width / cols : box.width;
  const ch = rows ? box.height / rows : box.height;
  const data = getOrCreateLayer(doc, 'data-points');
  const span = lim.max - lim.min || 1;
  const t = (v: number) => (v - lim.min) / span;
  if (rows * cols > 6000) {
    data.nodes.push(heatmapImageNode({ grid: values, columns: cols, box, map, min: lim.min, max: lim.max, id: `table-heatmap-${spec?.id ?? input.table.id}` }));
  } else {
    const gap = cw >= 3 && ch >= 3 ? 0.15 : 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const v = values[r]![c]!;
        data.nodes.push({
          kind: 'rect',
          x: box.x + c * cw,
          y: box.y + r * ch,
          width: cw,
          height: ch,
          fill: Number.isFinite(v) ? heatmapColour(map, t(v)) : '#E4E4E7',
          stroke: gap > 0 ? typo.backgroundColor : 'none',
          strokeWidth: gap > 0 ? gap : undefined,
          dataAttr: { role: 'heatmap-cell', row: String(r), col: String(c) },
        });
      }
    }
    const valuePt = Math.max(5, Math.min(pt, (ch * 0.62) / PT_TO_MM));
    const dp = opts.decimals ?? (scale === 'none' ? autoDecimals(lim.min, lim.max) : 1);
    const widest = values.flat().filter(Number.isFinite).reduce((m, v) => Math.max(m, estimateTextWidthMm(v.toFixed(dp), valuePt)), 0);
    const show = opts.showValues ?? (rows * cols <= 400 && ch >= textH * 1.15 && cw >= widest + 1);
    if (show) {
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const v = values[r]![c]!;
          if (!Number.isFinite(v)) continue;
          data.nodes.push({
            kind: 'text',
            x: box.x + (c + 0.5) * cw,
            y: box.y + (r + 0.5) * ch,
            text: v.toFixed(dp).replace('-', '−'),
            fontFamily: typo.fontFamily,
            fontSizePt: valuePt,
            fill: heatmapColourIsDark(map, t(v)) ? '#FFFFFF' : typo.inkColor,
            textAnchor: 'middle',
            dominantBaseline: 'central',
            dataAttr: { role: 'heatmap-value' },
          });
        }
      }
    }
  }

  // Row and column names, and what they are.
  const axes = getOrCreateLayer(doc, 'axes');
  const rowPt = Math.max(5, Math.min(pt, (ch * 0.9) / PT_TO_MM));
  const everyRow = Math.max(1, Math.ceil((rowPt * PT_TO_MM * 1.05) / ch));
  m.rowNames.forEach((name, r) => {
    if (r % everyRow !== 0) return;
    axes.nodes.push({
      kind: 'text',
      x: box.x - 1.0,
      y: box.y + (r + 0.5) * ch,
      text: name,
      fontFamily: typo.fontFamily,
      fontSizePt: rowPt,
      fill: typo.inkColor,
      textAnchor: 'end',
      dominantBaseline: 'central',
      dataAttr: { role: 'heatmap-row-label' },
    });
  });
  const everyCol = Math.max(1, Math.ceil((turn ? textH * 1.05 : 0) / cw));
  m.colNames.forEach((name, c) => {
    if (c % everyCol !== 0) return;
    const x = box.x + (c + 0.5) * cw;
    axes.nodes.push({
      kind: 'text',
      x: turn ? x + textH * 0.3 : x,
      y: box.y + box.height + 1.2,
      text: name,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: turn ? 'end' : 'middle',
      dominantBaseline: 'hanging',
      ...(turn ? { rotateDeg: -45 } : {}),
      dataAttr: { role: 'heatmap-col-label' },
    });
  });
  if (m.rowTitle) {
    axes.nodes.push({
      kind: 'text',
      x: box.x - rowNameW - 1.4 - rowDendroSpace - rowTitleW / 2,
      y: box.y + box.height / 2,
      text: m.rowTitle,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: -90,
      dataAttr: { role: 'heatmap-row-title' },
    });
  }
  if (m.colTitle) {
    axes.nodes.push({
      kind: 'text',
      x: box.x + box.width / 2,
      y: box.y + box.height + 1.6 + colNameH + textH * 0.9,
      text: m.colTitle,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dataAttr: { role: 'heatmap-col-title' },
    });
  }

  if (clusters.rowTree) {
    const leaf = box.x - rowNameW - 1.4 - 1.0;
    renderDendrogram(doc, clusters.rowTree, { orientation: 'left', start: box.y, step: ch, leaf, root: leaf - rowDendroW, stroke: typo.inkColor, role: 'heatmap-dendrogram' });
  }
  if (clusters.colTree) {
    const leaf = box.y - 0.8;
    renderDendrogram(doc, clusters.colTree, { orientation: 'top', start: box.x, step: cw, leaf, root: leaf - colDendroH, stroke: typo.inkColor, role: 'heatmap-dendrogram' });
  }

  renderColourBar(doc, { box, x: box.x + box.width + 2.2, map, min: lim.min, max: lim.max, label, typo, idPrefix: 'table-heatmap' });
  renderFigureAnnotations(doc, spec?.annotations, typo);
  return doc;
}
