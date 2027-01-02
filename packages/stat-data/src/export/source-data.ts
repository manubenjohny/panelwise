/**
 * Figure Source Data (`.xlsx`) — the numbers behind every lettered panel of a figure.
 *
 * Journals such as Nature, Cell and eLife ask for one workbook per figure holding the data
 * behind each panel. `buildFigureSourceData` writes:
 *
 * - a `Figure` overview sheet listing every lettered panel (letter, content, graph / file, table);
 * - one sheet per lettered panel, named by its letter, in panel-letter order (`panelsInLetterOrder`,
 *   exactly as `layoutPanelLetters` assigns letters — not z-order).
 *
 * A graph sheet holds a short header block (figure, panel, graph, data table, transform chain,
 * error bars, n per group, how excluded values are reported), a blank row, the plotted values laid
 * out per table kind, then (where the graph draws them) summary statistics computed from the
 * non-excluded values, the list of excluded values, and best-fit parameters / P values of linked
 * analyses.
 *
 * Image and diagram panels get a short descriptive sheet (file, type, pixel size, calibration);
 * text and shape panels carry no letter by default and get no sheet.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import {
  channelColourName,
  columnErrorMode,
  describeTraceProcessing,
  drawingEditCounts,
  isStepEnabled,
  primaryTraceChannel,
  describeChannelDisplay,
  describePictureLevels,
  evaluateWorkspace,
  isSplicedPicture,
  pictureLevelsLinear,
  isLetteredPanel,
  layoutPanelLetters,
  panelsInLetterOrder,
  plotAnalysisIds,
  tQuantile,
  graphSeries,
  hiddenSeriesIds,
  tableOnGraph,
  type WorkspaceEvaluationResult,
  maxOfAll,
  plainTextDeep,
  pushAll,
} from '@sigcurve/stat-core';
import {
  getActiveExclusion,
  getEffectiveCellValue,
  type AnalysisResult,
  type CellExclusion,
  type CellValue,
  type ColumnRepresentation,
  type ColumnTable,
  type ContingencyTable,
  type DataTable,
  type ErrorBarStyle,
  type GroupedTable,
  type LayoutPanel,
  type LayoutSpec,
  type MoleculePanelContent,
  type PanelInset,
  type MultipleVariablesTable,
  type NestedTable,
  type PartsOfWholeTable,
  type PlotKind,
  type PlotSpec,
  type SigCurveWorkspace,
  type SubcolumnFormat,
  type SurvivalTable,
  type TraceSet,
  type TransformNode,
  type WorkspaceAsset,
  type XYTable,
} from '@sigcurve/stat-core/schema';
import { writeXlsxWorkbook, type XlsxCellValue, type XlsxSheet, type XlsxWorkbook } from '../codecs/xlsx.js';
import { cytometrySourceRows } from './source-data-cytometry.js';
import { figureGraphErrorBars, figureGraphPanelData, heatmapClusterOrderRows } from './source-data-figures.js';
import { artOrigins, drawnNumbers, describeDrawnParts, describeFrameStrip, describeIllustration, prismPercentile, stateLabel, xyXErrorBarKind } from '@sigcurve/stat-core';

// ============================================================================
// Public API
// ============================================================================

export interface FigureSourceDataOptions {
  /**
   * How excluded values appear in the data block. `'omit'` (default): the cell is left blank and
   * the value is listed underneath. `'mark'`: the value stays in place as text, e.g.
   * `12.3 (excluded)` (and is also listed underneath). Summaries always use non-excluded values.
   */
  exclusions?: 'omit' | 'mark';
  /** Legend written on the overview sheet. Default: the figure's saved legend (none if not written). */
  legendText?: string;
}

export interface FigureSourceDataResult {
  /** Suggested file name, e.g. `figure-1-source-data.xlsx` (from the figure name). */
  filename: string;
  /** The `.xlsx` file bytes. */
  bytes: Uint8Array;
  /** Sheet names in workbook order (`Figure` first, then one per lettered panel). */
  sheetNames: string[];
  /** The workbook that was written (sheet names already final). */
  workbook: XlsxWorkbook;
}

/**
 * Build the "Source data" workbook of one figure (`LayoutSpec`): an overview sheet plus one sheet
 * per lettered panel holding the values the panel plots.
 *
 * @throws Error when `layoutId` does not name a figure of the workspace.
 */
export function buildFigureSourceData(
  workspace: SigCurveWorkspace,
  layoutId: string,
  options: FigureSourceDataOptions = {},
): FigureSourceDataResult {
  // Reuse the normal lazy evaluation path when the UI is between two revisions.
  if (workspace.computedSnapshot?.pending) workspace = { ...workspace, computedSnapshot: undefined };
  const layout = workspace.layouts.find((l) => l.id === layoutId);
  if (!layout) {
    throw new Error(`Figure "${layoutId}" was not found in the project.`);
  }
  const mode: ExclusionMode = options.exclusions === 'mark' ? 'mark' : 'omit';
  const ctx = createContext(workspace, layout, mode);

  const letters = layoutPanelLetters(layout, { forNavigation: true });
  const usedNames = new Set<string>();
  const overviewName = uniqueSheetName('Figure', 'Figure', usedNames);

  const panelSheets: XlsxSheet[] = [];
  const overviewRows: Row[] = [];
  let panelIndex = 0;
  for (const panel of panelsInLetterOrder(layout)) {
    const letter = (letters.get(panel.id) ?? '').trim();
    if (!letter || !isLetteredPanel(panel)) continue;
    panelIndex += 1;
    const sheetName = uniqueSheetName(letter, `Panel ${panelIndex}`, usedNames);
    const built = buildPanelSheet(ctx, panel, letter);
    const rows = panel.insets?.length ? [...built.rows, ...insetRows(panel.insets)] : built.rows;
    panelSheets.push({ name: sheetName, rows });
    overviewRows.push([letter, built.content, built.itemName, built.tableName, sheetName]);
  }

  const overview: Row[] = [
    ['Source data', layout.name],
    ['Project', workspace.name],
    ...legendRows(options.legendText ?? layout.legend?.text),
    [
      'Excluded values',
      mode === 'mark'
        ? 'Kept in place and marked "(excluded)"; listed under each panel. Summaries use non-excluded values only.'
        : 'Omitted (blank cells) and listed under each panel. Summaries use non-excluded values only.',
    ],
    [],
    ['Panel', 'Content', 'Graph or file', 'Data table', 'Sheet'],
    ...overviewRows,
  ];
  if (overviewRows.length === 0) {
    overview.push(['No lettered panels in this figure.']);
  }

  const workbook: XlsxWorkbook = plainTextDeep({
    sheets: [{ name: overviewName, rows: overview }, ...panelSheets],
  });
  return {
    filename: `${slugify(layout.name) || 'figure'}-source-data.xlsx`,
    bytes: writeXlsxWorkbook(workbook),
    sheetNames: workbook.sheets.map((s) => s.name),
    workbook,
  };
}

// ============================================================================
// Context, cells & exclusions
// ============================================================================

type Row = XlsxCellValue[];
type ExclusionMode = 'omit' | 'mark';

export interface ExcludedEntry {
  column: string;
  /** 1-based row of the table (and of the data block). */
  row: number;
  value: number;
  reason: string;
}

interface CellSink {
  mode: ExclusionMode;
  excluded: ExcludedEntry[];
  /**
   * Plotted values written so far that are not excluded (X values are not counted, and neither are
   * the Y values of an XY row whose X is blank or excluded: the graph does not draw them).
   */
  included?: number;
}

interface SourceDataContext {
  workspace: SigCurveWorkspace;
  layout: LayoutSpec;
  mode: ExclusionMode;
  /** Lazily evaluated DAG (only when the project carries no computed snapshot). */
  evaluation: () => WorkspaceEvaluationResult | null;
}

function createContext(workspace: SigCurveWorkspace, layout: LayoutSpec, mode: ExclusionMode): SourceDataContext {
  let cached: WorkspaceEvaluationResult | null | undefined;
  return {
    workspace,
    layout,
    mode,
    evaluation: () => {
      if (cached === undefined) {
        try {
          cached = evaluateWorkspace(workspace, { generateMethods: false, now: workspace.updatedAt });
        } catch {
          cached = null;
        }
      }
      return cached;
    },
  };
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function formatNumber(v: number): string {
  return String(Number(v.toPrecision(15)));
}

function describeExclusion(ex: CellExclusion): string {
  const source =
    ex.source === 'rout' ? 'ROUT outlier' : ex.source === 'grubbs' ? 'Grubbs outlier' : 'Excluded manually';
  const why = ex.reason?.trim() || ex.ruleDetail?.trim() || '';
  return why ? `${source}: ${why}` : source;
}

/**
 * Write one numeric cell. Excluded values are recorded in `sink.excluded` and written blank
 * (`'omit'`) or as `"<value> (excluded)"` (`'mark'`); included values are pushed to `included`.
 */
function emit(
  sink: CellSink,
  raw: unknown,
  exclusion: CellExclusion | undefined,
  column: string,
  row: number,
  included?: number[],
): XlsxCellValue {
  const v = finiteOrNull(raw);
  if (v === null) return null;
  if (exclusion) {
    sink.excluded.push({ column, row, value: v, reason: describeExclusion(exclusion) });
    return sink.mode === 'mark' ? `${formatNumber(v)} (excluded)` : null;
  }
  if (included) {
    included.push(v);
    sink.included = (sink.included ?? 0) + 1;
  }
  return v;
}

function exclusionAt(table: DataTable, columnId: string, subcolumnIndex: number, rowIndex: number): CellExclusion | undefined {
  return getActiveExclusion(table, { columnId, subcolumnIndex, rowIndex });
}

// ============================================================================
// Summary statistics (same definitions the graphs use)
// ============================================================================

interface Stats {
  n: number;
  mean: number | null;
  sd: number | null;
  sem: number | null;
  ci95: number | null;
  median: number | null;
  q1: number | null;
  q3: number | null;
  min: number | null;
  max: number | null;
}

type StatKey = keyof Stats;

const STAT_LABEL: Record<StatKey, string> = {
  mean: 'Mean',
  sd: 'SD',
  sem: 'SEM',
  ci95: '95% CI half-width',
  median: 'Median',
  q1: '25th percentile',
  q3: '75th percentile',
  min: 'Minimum',
  max: 'Maximum',
  n: 'n',
};

/**
 * Percentile by Prism's method (Hyndman–Fan type 6, rank p·(n + 1)), the quartiles the graph
 * draws (box, whiskers' fences, median ± IQR) and the Descriptive Statistics analysis reports.
 */
function quantileSorted(sorted: readonly number[], p: number): number {
  return prismPercentile(sorted, p);
}

function computeStats(values: readonly number[]): Stats {
  const n = values.length;
  if (n === 0) {
    return { n: 0, mean: null, sd: null, sem: null, ci95: null, median: null, q1: null, q3: null, min: null, max: null };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / n;
  let sd: number | null = null;
  let sem: number | null = null;
  let ci95: number | null = null;
  if (n > 1) {
    let ss = 0;
    for (const v of values) ss += (v - mean) * (v - mean);
    sd = Math.sqrt(ss / (n - 1));
    sem = sd / Math.sqrt(n);
    const t = tQuantile(0.975, n - 1);
    ci95 = Number.isFinite(t) ? sem * t : null;
  }
  return {
    n,
    mean: clean15(mean),
    sd: clean15(sd),
    sem: clean15(sem),
    ci95: clean15(ci95),
    median: clean15(quantileSorted(sorted, 0.5)),
    q1: clean15(quantileSorted(sorted, 0.25)),
    q3: clean15(quantileSorted(sorted, 0.75)),
    min: sorted[0]!,
    max: sorted[n - 1]!,
  };
}

/** Round a computed value to 15 significant digits, dropping floating-point noise (1.2999999999999972 → 1.3). */
function clean15(v: number | null): number | null {
  return v === null || !Number.isFinite(v) ? null : Number(v.toPrecision(15));
}

const MEDIAN_REPRESENTATIONS: ReadonlySet<ColumnRepresentation> = new Set([
  'points_median_iqr',
  'box_points',
  'violin_points',
  'raincloud',
]);

/** Statistics listed in the summary block: mean, SD, SEM (+ what the graph's error bars need), n. */
function summaryStatKeys(plot: PlotSpec): StatKey[] {
  const keys: StatKey[] = ['mean', 'sd', 'sem'];
  if (plot.errorBar === 'ci95') keys.push('ci95');
  if (MEDIAN_REPRESENTATIONS.has(plot.representation) || plot.errorBar === 'iqr') keys.push('median', 'q1', 'q3');
  if (plot.errorBar === 'range') keys.push('min', 'max');
  keys.push('n');
  return keys;
}

function nRangeText(counts: readonly number[]): string {
  const nonZero = counts.filter((c) => c > 0);
  if (nonZero.length === 0) return '0';
  // Running min / max: one count per XY point can be far too many values to spread.
  const lo = nonZero.reduce((m, v) => Math.min(m, v), Infinity);
  const hi = nonZero.reduce((m, v) => Math.max(m, v), -Infinity);
  return lo === hi ? String(lo) : `${lo}–${hi}`;
}

// ============================================================================
// Graph descriptions
// ============================================================================

const PLOT_KIND_LABEL: Record<PlotKind, string> = {
  xy: 'XY graph',
  column: 'Column graph',
  grouped: 'Grouped graph',
  superplot: 'SuperPlot',
  survival: 'Survival curve',
  roc: 'ROC curve',
  contingency: 'Contingency graph',
  parts_of_whole: 'Parts-of-whole graph',
  heatmap: 'Heat map',
  pca_biplot: 'PCA biplot',
  qq: 'Q–Q plot',
  trace: 'Trace graph',
  volcano: 'Volcano plot',
  forest: 'Forest plot',
  spectrum: 'Mass spectrum',
  raster: 'Event raster',
  cytometry: 'Flow cytometry plot',
};

const REPRESENTATION_LABEL: Record<ColumnRepresentation, string> = {
  points_mean_sd: 'points with mean ± SD',
  points_mean_sem: 'points with mean ± SEM',
  points_median_iqr: 'points with median and IQR',
  bar_points_sd: 'bars (mean ± SD) with points',
  bar_points_sem: 'bars (mean ± SEM) with points',
  bar_only: 'bars',
  box_points: 'box and whiskers with points',
  violin_points: 'violin with points',
  raincloud: 'raincloud',
  superplot: 'SuperPlot',
  before_after: 'before–after',
};

/** Graph kinds drawn from analysis results rather than directly from the table values. */
const ANALYSIS_DRAWN_KINDS: ReadonlySet<PlotKind> = new Set(['roc', 'heatmap', 'pca_biplot', 'qq']);

/** Drawn from a linked analysis's results rather than the values themselves (a heatmap only when it shows correlations). */
function drawnFromAnalysis(plot: PlotSpec, table?: DataTable): boolean {
  if (plot.kind !== 'heatmap') return ANALYSIS_DRAWN_KINDS.has(plot.kind);
  const values =
    plot.heatmap?.values ??
    (table?.kind === 'multiple_variables' && (plot.analysisIds?.length ?? 0) > 0 ? 'correlation' : 'table');
  return values === 'correlation';
}

/** E.g. "Column graph (points with mean ± SD)". Shared with the figure legend. */
export function graphTypeLabel(plot: PlotSpec, table?: DataTable): string {
  const base = PLOT_KIND_LABEL[plot.kind] ?? plot.kind;
  const columnLike =
    (plot.kind === 'column' || plot.kind === 'grouped') && (!table || table.kind === 'column' || table.kind === 'grouped');
  if (columnLike && REPRESENTATION_LABEL[plot.representation]) {
    return `${base} (${REPRESENTATION_LABEL[plot.representation]})`;
  }
  return base;
}

function errorLabel(mode: ErrorBarStyle): string {
  switch (mode) {
    case 'sd':
      return 'SD';
    case 'sem':
      return 'SEM';
    case 'ci95':
      return '95% CI';
    case 'iqr':
      return 'IQR';
    case 'range':
      return 'range';
    case 'none':
      return 'none';
  }
}

function enteredErrorKind(format: SubcolumnFormat): 'sd' | 'sem' | 'ci95' {
  return format === 'mean_sem_n' ? 'sem' : format === 'mean_ci_n' ? 'ci95' : 'sd';
}

function summaryFormatNames(format: SubcolumnFormat): [string, string, string] {
  const kind = enteredErrorKind(format);
  return ['Mean', kind === 'sem' ? 'SEM' : kind === 'ci95' ? '95% CI half-width' : 'SD', 'N'];
}

/** Centre and error bar drawn from individual values (mirrors `errorBarExtent`). */
function describeRawErrorBars(eb: ErrorBarStyle): string {
  switch (eb) {
    case 'none':
      return 'Mean (no error bars)';
    case 'iqr':
      return 'Median with interquartile range (first to third quartile)';
    case 'range':
      return 'Mean with range (smallest to largest value)';
    default:
      return `Mean ± ${errorLabel(eb)}`;
  }
}

/** Error bars drawn from entered Mean / error / N rows (mirrors `summaryErrorHalfWidth`). */
function describeSummaryErrorBars(eb: ErrorBarStyle, format: SubcolumnFormat): string {
  if (eb === 'none') return 'Mean (no error bars)';
  const entered = enteredErrorKind(format);
  if (eb === entered) return `Mean ± ${errorLabel(eb)} (entered summary data)`;
  if (eb === 'iqr' || eb === 'range') {
    return `Mean (no error bars: the ${errorLabel(eb)} needs the individual values)`;
  }
  return `Mean ± ${errorLabel(eb)} (from the entered mean, ${errorLabel(entered)} and N; no error bar where N is missing)`;
}

/** What the graph's centre marks and error bars show (mirrors `buildPlotScene`). Shared with the figure legend. */
export function describeErrorBars(plot: PlotSpec, table: DataTable): string {
  const figureBars = figureGraphErrorBars(plot, table);
  if (figureBars) return figureBars;
  if (drawnFromAnalysis(plot, table)) return 'None (graph drawn from analysis results)';
  if (plot.kind === 'heatmap') return 'None (each cell is coloured by its table value)';
  if (table.kind === 'nested') {
    const eb = plot.errorBar === 'sem' || plot.errorBar === 'ci95' || plot.errorBar === 'none' ? plot.errorBar : 'sd';
    return eb === 'none'
      ? 'Mean of biological-replicate means (no error bars)'
      : `Mean ± ${errorLabel(eb)} of biological-replicate means`;
  }
  if (table.kind === 'survival' || plot.kind === 'survival') {
    const band = plot.survival?.showConfidenceBand ?? plot.showConfidenceBands ?? true;
    return band ? 'None (Kaplan–Meier curve with 95% confidence band)' : 'None (Kaplan–Meier curve)';
  }
  if (table.kind === 'contingency' || table.kind === 'parts_of_whole') return 'None';
  if (table.kind === 'xy') {
    // Horizontal error bars (X entered as mean ± error) are drawn whatever the Y error bars show.
    const xKind = xyXErrorBarKind(table);
    const withX = (text: string): string => {
      if (!xKind) return text;
      const none = /^None(?: \((.*)\))?$/.exec(text);
      const base = none ? (none[1] ? none[1].charAt(0).toUpperCase() + none[1].slice(1) : 'Each value plotted') : text;
      return `${base}; horizontal error bars, X mean ± ${xKind}`;
    };
    const eb = plot.errorBar;
    if (table.subcolumnFormat !== 'replicates') return withX(describeSummaryErrorBars(eb, table.subcolumnFormat));
    const points = plot.xy?.points ?? (eb === 'none' ? 'each' : 'mean');
    if (points === 'each') return withX('None (each replicate plotted)');
    // One value per X: the graph draws the values themselves, with no mean or error bar.
    // (Running max over the shown data sets: a spread of every row overflows the call stack.)
    let mostPerX = 0;
    for (const s of table.series) {
      if (plot.seriesStyles?.find((st) => st.seriesId === s.id)?.visible === false) continue;
      for (let r = 0; r < table.xValues.length; r++) {
        const k = s.subcolumns.filter((sub) => typeof sub[r] === 'number' && Number.isFinite(sub[r])).length;
        if (k > mostPerX) mostPerX = k;
      }
    }
    if (mostPerX <= 1) return withX('None (each value plotted)');
    const centre = describeRawErrorBars(eb);
    return withX(points === 'mean_and_each' ? `${centre}, with each replicate` : centre);
  }
  // Column / grouped / multiple-variables drawn as columns: the error bar actually drawn.
  const eb = columnErrorMode(plot.representation, plot.errorBar);
  if (table.kind === 'grouped' && table.subcolumnFormat !== 'replicates') {
    return describeSummaryErrorBars(eb, table.subcolumnFormat);
  }
  switch (plot.representation) {
    case 'points_mean_sd':
    case 'bar_points_sd':
    case 'points_mean_sem':
    case 'bar_points_sem':
    case 'points_median_iqr':
    case 'bar_only':
      return describeRawErrorBars(eb);
    case 'box_points':
      return 'Box: median and interquartile range; whiskers: most extreme values within 1.5 × IQR';
    case 'violin_points':
      return 'Median (violin shows the kernel density)';
    case 'raincloud':
      return 'Box: median and interquartile range (with density and individual values)';
    case 'before_after':
      return 'None (individual values connected by row)';
    case 'superplot':
      return 'None (individual values)';
  }
}

function seriesLabel(plot: PlotSpec, id: string, name: string): string {
  return plot.seriesStyles?.find((s) => s.seriesId === id)?.label?.trim() || name;
}

function subcolumnLabel(labels: readonly string[] | undefined, index: number): string {
  return labels?.[index]?.trim() || `Rep ${index + 1}`;
}

function axisTitle(title: string | undefined, units: string | undefined, fallback: string): string {
  const t = title?.trim() || fallback;
  return units?.trim() ? `${t} (${units.trim()})` : t;
}

function rowLabel(titles: readonly string[] | undefined, r: number): XlsxCellValue {
  return titles?.[r]?.trim() || r + 1;
}

// ============================================================================
// Per-table-kind data blocks
// ============================================================================

interface PanelData {
  /** Data block including its header row(s). */
  data: Row[];
  /** Summary block including its header row(s); omitted when the graph shows no summary. */
  summary?: Row[];
  nPerGroup?: string;
  notes: string[];
  /** Whether the graph draws excluded values (as muted markers). */
  drawsExcluded: boolean;
}

function columnData(table: ColumnTable, plot: PlotSpec, sink: CellSink, withSummary: boolean): PanelData {
  const labels = table.columns.map((c) => seriesLabel(plot, c.id, c.name));
  const nRows = maxOfAll(0, table.columns.map((c) => c.values.length));
  const included: number[][] = table.columns.map(() => []);
  const data: Row[] = [['Row', ...labels]];
  for (let r = 0; r < nRows; r++) {
    const row: Row = [rowLabel(table.rowTitles, r)];
    table.columns.forEach((col, ci) => {
      row.push(emit(sink, col.values[r], exclusionAt(table, col.id, 0, r), labels[ci]!, r + 1, included[ci]));
    });
    data.push(row);
  }
  const stats = included.map(computeStats);
  return {
    data,
    summary: withSummary ? columnStatBlock(summaryStatKeys(plot), labels, stats, 0) : undefined,
    nPerGroup: labels.map((l, i) => `${l}: n = ${stats[i]!.n}`).join('; '),
    notes: [],
    drawsExcluded: true,
  };
}

/** Summary laid out like the data block: one column per group, one row per statistic. */
function columnStatBlock(keys: readonly StatKey[], labels: readonly string[], stats: readonly Stats[], padColumns: number): Row[] {
  const pad: Row = new Array<XlsxCellValue>(padColumns).fill(null);
  const rows: Row[] = [['Statistic', ...pad, ...labels]];
  for (const k of keys) {
    rows.push([STAT_LABEL[k], ...pad, ...stats.map((s) => s[k])]);
  }
  return rows;
}

function groupedData(table: GroupedTable, plot: PlotSpec, sink: CellSink): PanelData {
  const rowHeader = table.rowFactorName?.trim() || 'Row';
  const labels = table.groups.map((g) => seriesLabel(plot, g.id, g.name));
  const nRows = table.rowLabels.length;
  const data: Row[] = [];

  if (table.subcolumnFormat !== 'replicates') {
    const names = summaryFormatNames(table.subcolumnFormat);
    const header: Row = [rowHeader];
    table.groups.forEach((_, gi) => names.forEach((nm) => header.push(`${labels[gi]}: ${nm}`)));
    data.push(header);
    for (let r = 0; r < nRows; r++) {
      const row: Row = [table.rowLabels[r] ?? r + 1];
      table.groups.forEach((g, gi) => {
        for (let sc = 0; sc < 3; sc++) {
          row.push(emit(sink, g.subcolumns[sc]?.[r], exclusionAt(table, g.id, sc, r), `${labels[gi]}: ${names[sc]}`, r + 1));
        }
      });
      data.push(row);
    }
    return { data, notes: ['Values are entered summary data (mean, error, N).'], drawsExcluded: false };
  }

  const header: Row = [rowHeader];
  table.groups.forEach((g, gi) => {
    for (let sc = 0; sc < g.subcolumns.length; sc++) {
      header.push(`${labels[gi]}: ${subcolumnLabel(g.subcolumnLabels, sc)}`);
    }
  });
  data.push(header);
  const included: number[][][] = [];
  for (let r = 0; r < nRows; r++) {
    included[r] = table.groups.map(() => []);
    const row: Row = [table.rowLabels[r] ?? r + 1];
    table.groups.forEach((g, gi) => {
      for (let sc = 0; sc < g.subcolumns.length; sc++) {
        const column = `${labels[gi]}: ${subcolumnLabel(g.subcolumnLabels, sc)}`;
        row.push(emit(sink, g.subcolumns[sc]?.[r], exclusionAt(table, g.id, sc, r), column, r + 1, included[r]![gi]));
      }
    });
    data.push(row);
  }

  const keys = summaryStatKeys(plot);
  const summaryHeader: Row = [rowHeader];
  labels.forEach((l) => keys.forEach((k) => summaryHeader.push(`${l}: ${STAT_LABEL[k]}`)));
  const summary: Row[] = [summaryHeader];
  const counts: number[][] = table.groups.map(() => []);
  for (let r = 0; r < nRows; r++) {
    const row: Row = [table.rowLabels[r] ?? r + 1];
    table.groups.forEach((_, gi) => {
      const s = computeStats(included[r]![gi]!);
      counts[gi]!.push(s.n);
      keys.forEach((k) => row.push(s[k]));
    });
    summary.push(row);
  }
  return {
    data,
    summary,
    nPerGroup: labels.map((l, gi) => `${l}: n = ${nRangeText(counts[gi]!)} per row`).join('; '),
    notes: [],
    drawsExcluded: true,
  };
}

function xyData(table: XYTable, plot: PlotSpec, sink: CellSink): PanelData {
  const notes: string[] = [];
  const xHeader = axisTitle(table.xTitle, table.xUnits, 'X');
  const visible = table.series.filter((s) => plot.seriesStyles?.find((st) => st.seriesId === s.id)?.visible !== false);
  const hidden = table.series.filter((s) => !visible.includes(s));
  if (hidden.length > 0) {
    notes.push(hiddenNote(hidden));
  }
  const labels = visible.map((s) => seriesLabel(plot, s.id, s.name));
  const replicates = table.subcolumnFormat === 'replicates';
  const names = replicates ? null : summaryFormatNames(table.subcolumnFormat);

  const xErrCols: Array<{ sub: number; header: string; values: readonly CellValue[] }> = [];
  if (table.xFormat !== 'numbers' && table.xError) {
    const h = table.xFormat === 'mean_sd' ? 'X SD' : table.xFormat === 'mean_sem' ? 'X SEM' : 'X 95% CI (lower)';
    xErrCols.push({ sub: 1, header: h, values: table.xError });
    if (table.xFormat === 'mean_ci' && table.xErrorUpper) {
      xErrCols.push({ sub: 2, header: 'X 95% CI (upper)', values: table.xErrorUpper });
    }
  }

  const columnNames: string[][] = visible.map((s, si) => {
    if (names) return names.map((nm) => `${labels[si]}: ${nm}`);
    if (s.subcolumns.length <= 1) return [labels[si]!];
    return s.subcolumns.map((_, sc) => `${labels[si]}: ${subcolumnLabel(s.subcolumnLabels, sc)}`);
  });
  // Row titles (e.g. a cell or animal ID per X row) lead each row when the table has any.
  const titled = (table.rowTitles ?? []).some((t) => t?.trim());
  const data: Row[] = [[...(titled ? ['Row'] : []), xHeader, ...xErrCols.map((c) => c.header), ...columnNames.flat()]];

  const nRows = table.xValues.length;
  const included: number[][][] = visible.map(() => []);
  const noX: RowWithoutX[] = [];
  for (let r = 0; r < nRows; r++) {
    const row: Row = [
      ...(titled ? [rowLabel(table.rowTitles, r)] : []),
      emit(sink, table.xValues[r], exclusionAt(table, '__x__', 0, r), xHeader, r + 1),
    ];
    for (const c of xErrCols) {
      row.push(emit(sink, c.values[r], exclusionAt(table, '__x__', c.sub, r), c.header, r + 1));
    }
    // A row without a usable X (blank or excluded) is neither drawn nor fitted: its Y values stay
    // in the table below but are not counted as shown.
    const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
    const xUsable = typeof xv === 'number' && Number.isFinite(xv);
    let leftOut = 0;
    visible.forEach((s, si) => {
      const inc: number[] = [];
      const subCount = names ? 3 : s.subcolumns.length;
      for (let sc = 0; sc < subCount; sc++) {
        const ex = exclusionAt(table, s.id, sc, r);
        row.push(emit(sink, s.subcolumns[sc]?.[r], ex, columnNames[si]![sc]!, r + 1, xUsable ? inc : undefined));
        // Of a Mean / error / N cell only the mean counts as a value.
        if (!xUsable && !ex && (replicates || sc === 0) && finiteOrNull(s.subcolumns[sc]?.[r]) !== null) leftOut += 1;
      }
      included[si]![r] = inc;
    });
    if (leftOut > 0) {
      const excludedX = finiteOrNull(table.xValues[r]) !== null && exclusionAt(table, '__x__', 0, r) !== undefined;
      noX.push({ row: r + 1, count: leftOut, excludedX });
    }
    data.push(row);
  }
  for (const excludedX of [false, true]) {
    const rows = noX.filter((n) => n.excludedX === excludedX);
    if (rows.length > 0) notes.push(noXNote(rows, replicates ? 'value' : 'mean', excludedX));
  }

  if (!replicates) {
    notes.push('Values are entered summary data (mean, error, N).');
    return { data, notes, drawsExcluded: false };
  }

  const keys = summaryStatKeys(plot);
  const counts: number[][] = visible.map(() => []);
  let summary: Row[] | undefined;
  const hasReplicates = visible.some((s) => s.subcolumns.length > 1);
  if (hasReplicates) {
    const header: Row = [...(titled ? ['Row'] : []), xHeader];
    labels.forEach((l) => keys.forEach((k) => header.push(`${l}: ${STAT_LABEL[k]}`)));
    summary = [header];
  }
  for (let r = 0; r < nRows; r++) {
    const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
    if (typeof xv !== 'number' || !Number.isFinite(xv)) continue; // the graph skips rows without X
    const row: Row = [...(titled ? [rowLabel(table.rowTitles, r)] : []), xv];
    visible.forEach((_, si) => {
      const s = computeStats(included[si]![r] ?? []);
      counts[si]!.push(s.n);
      keys.forEach((k) => row.push(s[k]));
    });
    summary?.push(row);
  }
  return {
    data,
    summary,
    nPerGroup: labels.map((l, si) => `${l}: n = ${nRangeText(counts[si]!)} per X value`).join('; '),
    notes,
    drawsExcluded: true,
  };
}

function nestedData(source: NestedTable, plot: PlotSpec, sink: CellSink): PanelData {
  const table = { ...source, groups: source.groups.map((g) => ({ ...g, name: seriesLabel(plot, g.id, g.name) })) };
  const groupRow: Row = [table.groupFactorName?.trim() || 'Group'];
  const repRow: Row = [table.bioReplicateLabel?.trim() || 'Replicate'];
  const columns: string[] = [];
  let nRows = 0;
  for (const g of table.groups) {
    for (const rep of g.replicates) {
      groupRow.push(g.name);
      repRow.push(rep.name);
      columns.push(`${g.name}: ${rep.name}`);
      nRows = Math.max(nRows, rep.values.length);
    }
  }
  const data: Row[] = [groupRow, repRow];
  const included: number[][] = columns.map(() => []);
  for (let r = 0; r < nRows; r++) {
    const row: Row = [r + 1];
    let ci = 0;
    for (const g of table.groups) {
      g.replicates.forEach((rep, rIdx) => {
        const ex = exclusionAt(table, g.id, rIdx, r) ?? exclusionAt(table, rep.id, 0, r);
        row.push(emit(sink, rep.values[r], ex, columns[ci]!, r + 1, included[ci]));
        ci += 1;
      });
    }
    data.push(row);
  }

  // SuperPlot summary: each biological replicate's mean, then mean ± error across those means.
  const summary: Row[] = [['Group', 'Replicate', 'n (values)', 'Replicate mean']];
  const groupLines: Row[] = [['Group', 'Mean of replicate means', 'SD', 'SEM', 'n (biological replicates)']];
  const nLine: string[] = [];
  let ci = 0;
  for (const g of table.groups) {
    const means: number[] = [];
    let nValues = 0;
    for (const rep of g.replicates) {
      const s = computeStats(included[ci]!);
      ci += 1;
      summary.push([g.name, rep.name, s.n, s.mean]);
      nValues += s.n;
      if (s.mean !== null) means.push(s.mean);
    }
    const gs = computeStats(means);
    groupLines.push([g.name, gs.mean, gs.sd, gs.sem, gs.n]);
    nLine.push(`${g.name}: ${gs.n} biological replicates (${nValues} values)`);
  }
  pushAll(summary, [[]], groupLines);
  return { data, summary, nPerGroup: nLine.join('; '), notes: [], drawsExcluded: true };
}

function survivalData(source: SurvivalTable, plot: PlotSpec, sink: CellSink): PanelData {
  const table = { ...source, arms: source.arms.map((a) => ({ ...a, name: seriesLabel(plot, a.id, a.name) })) };
  const timeTitle = axisTitle(table.timeTitle, table.timeUnits, 'Time');
  const header: Row = ['Row'];
  let nRows = 0;
  for (const arm of table.arms) {
    header.push(`${arm.name}: ${timeTitle}`, `${arm.name}: Event (1 = event, 0 = censored)`);
    nRows = Math.max(nRows, arm.times.length, arm.status.length);
  }
  const data: Row[] = [header];
  const counts = table.arms.map(() => ({ n: 0, events: 0, censored: 0 }));
  for (let r = 0; r < nRows; r++) {
    const row: Row = [r + 1];
    table.arms.forEach((arm, ai) => {
      const timeEx = exclusionAt(table, arm.id, 0, r);
      const statusEx = exclusionAt(table, arm.id, 1, r) ?? timeEx;
      const times: number[] = [];
      const status: number[] = [];
      row.push(emit(sink, arm.times[r], timeEx, `${arm.name}: ${timeTitle}`, r + 1, times));
      row.push(emit(sink, arm.status[r], statusEx, `${arm.name}: Event`, r + 1, status));
      if (times.length === 1 && status.length === 1) {
        counts[ai]!.n += 1;
        if (status[0] === 1) counts[ai]!.events += 1;
        else counts[ai]!.censored += 1;
      }
    });
    data.push(row);
  }
  return {
    data,
    nPerGroup: table.arms
      .map((arm, ai) => `${arm.name}: n = ${counts[ai]!.n} (${counts[ai]!.events} events, ${counts[ai]!.censored} censored)`)
      .join('; '),
    notes: [],
    drawsExcluded: false,
  };
}

function contingencyData(source: ContingencyTable, plot: PlotSpec, sink: CellSink): PanelData {
  const table = { ...source, columns: source.columns.map((c) => ({ ...c, name: seriesLabel(plot, c.id, c.name) })) };
  const data: Row[] = [[table.rowFactorName?.trim() || 'Row', ...table.columns.map((c) => c.name)]];
  const included: number[] = [];
  for (let r = 0; r < table.rowLabels.length; r++) {
    const row: Row = [table.rowLabels[r] ?? r + 1];
    for (const col of table.columns) {
      row.push(emit(sink, col.counts[r], exclusionAt(table, col.id, 0, r), col.name, r + 1, included));
    }
    data.push(row);
  }
  const total = included.reduce((a, b) => a + b, 0);
  return { data, nPerGroup: `Total count = ${total}`, notes: [], drawsExcluded: false };
}

function partsData(table: PartsOfWholeTable, sink: CellSink): PanelData {
  const valueHeader = axisTitle(table.valueTitle, table.valueUnits, 'Value');
  const values: Array<number | null> = [];
  const cells: XlsxCellValue[] = [];
  table.slices.forEach((sl, i) => {
    const ex = exclusionAt(table, sl.id, 0, 0) ?? exclusionAt(table, 'values', 0, i);
    const inc: number[] = [];
    cells.push(emit(sink, sl.value, ex, sl.label, i + 1, inc));
    values.push(inc.length === 1 ? inc[0]! : null);
  });
  const total = values.reduce<number>((a, v) => a + (v !== null && v > 0 ? v : 0), 0);
  const data: Row[] = [['Category', valueHeader, 'Percent of total']];
  table.slices.forEach((sl, i) => {
    const v = values[i];
    data.push([sl.label, cells[i]!, v !== null && v > 0 && total > 0 ? (v / total) * 100 : null]);
  });
  return { data, notes: [], drawsExcluded: false };
}

function multiVarData(table: MultipleVariablesTable, plot: PlotSpec, sink: CellSink, withSummary: boolean): PanelData {
  const idCols = table.columns.filter((c) => c.kind === 'id');
  const numCols = table.columns.filter((c) => c.kind === 'numeric');
  const numLabels = numCols.map((c) => axisTitle(c.name, c.units, c.name));
  const nRows = maxOfAll(0, [...idCols, ...numCols].map((c) => c.values.length));
  const data: Row[] = [['Row', ...idCols.map((c) => c.name), ...numLabels]];
  const included: number[][] = numCols.map(() => []);
  for (let r = 0; r < nRows; r++) {
    const row: Row = [r + 1];
    for (const c of idCols) {
      const v = c.values[r];
      row.push(v === undefined ? null : v);
    }
    numCols.forEach((c, ci) => {
      row.push(emit(sink, c.values[r], exclusionAt(table, c.id, 0, r), numLabels[ci]!, r + 1, included[ci]));
    });
    data.push(row);
  }
  const stats = included.map(computeStats);
  const notes: string[] = [];
  const otherCols = table.columns.filter((c) => c.kind !== 'id' && c.kind !== 'numeric');
  if (otherCols.length > 0) {
    notes.push(`Non-numeric variables not plotted: ${otherCols.map((c) => c.name).join(', ')}`);
  }
  return {
    data,
    summary: withSummary ? columnStatBlock(summaryStatKeys(plot), numLabels, stats, idCols.length) : undefined,
    nPerGroup: numLabels.map((l, i) => `${l}: n = ${stats[i]!.n}`).join('; '),
    notes,
    drawsExcluded: false,
  };
}

function panelData(source: DataTable, plot: PlotSpec, sink: CellSink): PanelData {
  const figure = figureGraphPanelData(source, plot, sink);
  if (figure) return figure;
  const drawnFromValues = !drawnFromAnalysis(plot, source);
  const panel = shownPanelData(tableOnGraph(plot, source), plot, sink, drawnFromValues);
  // An XY table keeps its hidden data sets, which its own panel data names.
  if (source.kind === 'xy') return panel;
  const all = graphSeries(plot, source);
  const hidden = hiddenSeriesIds(plot, all);
  return hidden.size === 0 ? panel : { ...panel, notes: [hiddenNote(all.filter((s) => hidden.has(s.id))), ...panel.notes] };
}

interface RowWithoutX {
  /** 1-based table row. */
  row: number;
  /** Values of that row that would otherwise be drawn. */
  count: number;
  /** True when the row's X is there but excluded; false when it is blank. */
  excludedX: boolean;
}

/** One sentence about the values an XY graph leaves out because their row has no usable X. */
function noXNote(rows: readonly RowWithoutX[], noun: string, excludedX: boolean): string {
  const count = rows.reduce((a, n) => a + n.count, 0);
  const numbers = rows.map((n) => String(n.row));
  const listed =
    numbers.length <= 5
      ? numbers.length === 1
        ? numbers[0]!
        : `${numbers.slice(0, -1).join(', ')} and ${numbers[numbers.length - 1]!}`
      : `${numbers.slice(0, 5).join(', ')} and ${numbers.length - 5} more`;
  const one = rows.length === 1;
  const why = excludedX
    ? one
      ? "the row's X value is excluded"
      : "the rows' X values are excluded"
    : one
      ? 'the row has no X value'
      : 'the rows have no X value';
  return `${count} ${count === 1 ? noun : `${noun}s`} in ${one ? 'row' : 'rows'} ${listed} ${count === 1 ? 'is' : 'are'} not drawn or fitted: ${why}.`;
}

function hiddenNote(hidden: ReadonlyArray<{ name: string }>): string {
  return `Hidden data sets (not plotted, not listed): ${hidden.map((s) => s.name).join(', ')}`;
}

function shownPanelData(table: DataTable, plot: PlotSpec, sink: CellSink, drawnFromValues: boolean): PanelData {
  switch (table.kind) {
    case 'column':
      return columnData(table, plot, sink, drawnFromValues);
    case 'grouped':
      return groupedData(table, plot, sink);
    case 'xy':
      return xyData(table, plot, sink);
    case 'nested':
      return nestedData(table, plot, sink);
    case 'survival':
      return survivalData(table, plot, sink);
    case 'contingency':
      return contingencyData(table, plot, sink);
    case 'parts_of_whole':
      return partsData(table, sink);
    case 'multiple_variables':
      return multiVarData(table, plot, sink, drawnFromValues);
  }
}

// ============================================================================
// Linked analyses (P values)
// ============================================================================

function statisticsRows(results: ReadonlyArray<{ name: string; result: AnalysisResult }>): Row[] {
  const rows: Row[] = [];
  for (const { name, result } of results) {
    switch (result.kind) {
      case 'two_sample_test':
        rows.push([
          name,
          `${result.groupAName} vs ${result.groupBName}`,
          humanize(result.method),
          result.statisticName,
          result.statistic,
          result.df ?? null,
          result.pValue,
          result.stars,
        ]);
        break;
      case 'one_way_anova':
        rows.push([
          name,
          'Overall',
          humanize(result.method),
          result.omnibus.statisticName,
          result.omnibus.statistic,
          result.omnibus.df2 !== undefined ? `${result.omnibus.df1}, ${result.omnibus.df2}` : result.omnibus.df1,
          result.omnibus.pValue,
          result.omnibus.stars,
        ]);
        break;
      case 'two_way_anova':
        for (const e of result.effects) {
          if (e.pValue === undefined || e.f === undefined) continue;
          rows.push([name, e.label, 'Two-way ANOVA', 'F', e.f, e.df, e.pValue, e.stars ?? null]);
        }
        break;
      case 'multiple_t_tests':
        for (const r of result.rows) {
          rows.push([
            name,
            `${r.rowLabel}: ${result.groupAName} vs ${result.groupBName}`,
            `Multiple t tests (${humanize(result.correction)})`,
            r.statisticName,
            r.statistic,
            r.df,
            r.adjustedPValue,
            r.significant ? 'Significant' : 'ns',
          ]);
        }
        break;
      case 'contingency':
        rows.push([
          name,
          'Overall',
          humanize(result.method),
          result.statistic !== undefined ? 'χ²' : null,
          result.statistic ?? null,
          result.df ?? null,
          result.pValue,
          result.stars,
        ]);
        break;
      case 'survival':
        if (result.comparison) {
          rows.push([
            name,
            'Curve comparison',
            humanize(result.comparison.test),
            'χ²',
            result.comparison.chi2,
            result.comparison.df,
            result.comparison.pValue,
            result.comparison.stars,
          ]);
        }
        break;
      default:
        break;
    }
    if ('postHoc' in result && result.postHoc) {
      for (const c of result.postHoc.comparisons) {
        rows.push([
          name,
          `${c.sliceLabel ? `${c.sliceLabel}: ` : ''}${c.groupAName} vs ${c.groupBName}`,
          `${humanize(result.postHoc.method)} (adjusted)`,
          c.statisticName,
          c.statistic,
          c.df ?? null,
          c.adjustedPValue,
          c.stars,
        ]);
      }
    }
  }
  if (rows.length === 0) return [];
  return [['Analysis', 'Comparison', 'Test', 'Statistic', 'Value', 'df', 'P value', 'Summary'], ...rows];
}

/** Best-fit parameters of linked curve fits (the curves drawn on XY graphs). */
function curveFitRows(results: ReadonlyArray<{ name: string; result: AnalysisResult }>): Row[] {
  const rows: Row[] = [];
  for (const { name, result } of results) {
    if (result.kind !== 'nonlinear_regression') continue;
    const level = `${formatNumber((1 - result.alpha) * 100)}%`;
    for (const fit of result.fits) {
      for (const p of fit.parameters) {
        rows.push([
          name,
          fit.seriesName,
          result.equationName,
          p.constraint === 'fixed'
            ? `${p.name} (fixed)`
            : p.ciStatus === 'shrunk_to_target'
              ? `${p.name} (shrunk to its target by LASSO; no SE or CI)`
              : p.name,
          p.value,
          p.se,
          p.ciLower,
          p.ciUpper,
          p.ciLower !== null || p.ciUpper !== null ? level : null,
        ]);
      }
      rows.push([name, fit.seriesName, result.equationName, 'R squared', fit.rSquared, null, null, null, null]);
      rows.push([name, fit.seriesName, result.equationName, 'n (points fitted)', fit.nPoints, null, null, null, null]);
      rows.push([name, fit.seriesName, result.equationName, 'n (points excluded)', fit.nExcluded, null, null, null, null]);
      rows.push([name, fit.seriesName, result.equationName, 'Weighting', describeWeighting(result.weighting), null, null, null, null]);
      rows.push([name, fit.seriesName, result.equationName, 'Fit', describeFitEnd(fit), null, null, null, null]);
    }
  }
  if (rows.length === 0) return [];
  return [
    ['Analysis', 'Data set', 'Equation', 'Parameter', 'Best-fit value', 'SE', 'CI lower', 'CI upper', 'CI level'],
    ...rows,
  ];
}

const WEIGHTING_TEXT: Record<string, string> = {
  none: 'None (every point has weight 1)',
  '1/Y': '1/Y',
  '1/Y2': '1/Y²',
  '1/X': '1/X',
  '1/X2': '1/X²',
  '1/SD2': '1/SD² (inverse variance)',
};

/** How a fit weighted its points, in words. */
export function describeWeighting(weighting: string): string {
  return WEIGHTING_TEXT[weighting] ?? weighting;
}

/** Whether a fit reached an answer, in words (the reason it stopped when it did not). */
export function describeFitEnd(fit: { converged: boolean; ambiguous: boolean; stopReason?: string }): string {
  if (!fit.converged) return `Did not converge${fit.stopReason ? ` (${fit.stopReason})` : ''}`;
  return fit.ambiguous ? 'Converged; ambiguous (a parameter is not pinned down by the data)' : 'Converged';
}

/** Most fitted points listed per fit (a fit of more says so and lists the first ones). */
export const FIT_POINTS_LISTED = 20000;

/**
 * The points each weighted fit used, with the weight each one got: weighted sum of squares
 * = sum of weight × residual². An unweighted fit lists nothing (every weight is 1, as its
 * "Weighting" line says).
 */
function fitPointRows(results: ReadonlyArray<{ name: string; result: AnalysisResult }>): Row[] {
  const rows: Row[] = [];
  for (const { name, result } of results) {
    if (result.kind !== 'nonlinear_regression' || result.weighting === 'none') continue;
    for (const fit of result.fits) {
      const listed = fit.residuals.slice(0, FIT_POINTS_LISTED);
      for (const p of listed) {
        rows.push([name, fit.seriesName, p.rowIndex + 1, p.x, p.yObserved, p.yPredicted, p.residual, p.weight]);
      }
      if (fit.residuals.length > listed.length) {
        rows.push([name, fit.seriesName, `The first ${listed.length} of ${fit.residuals.length} fitted points are listed.`, null, null, null, null, null]);
      }
    }
  }
  if (rows.length === 0) return [];
  return [['Analysis', 'Data set', 'Row', 'X', 'Y', 'Fitted Y', 'Residual', 'Weight'], ...rows];
}

function humanize(id: string): string {
  const s = id.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function linkedResults(ctx: SourceDataContext, plot: PlotSpec): Array<{ name: string; result: AnalysisResult }> {
  const out: Array<{ name: string; result: AnalysisResult }> = [];
  // The same analyses the graph draws (linked ones, else every analysis of its data).
  const ids = plotAnalysisIds(plot, ctx.workspace.analyses);
  if (ids.length === 0) return out;
  const snapshotResults = ctx.workspace.computedSnapshot
    ? ctx.workspace.computedSnapshot.results
    : ctx.evaluation()?.snapshot.results;
  for (const id of ids) {
    const result = snapshotResults?.[id];
    if (!result) continue;
    const node = ctx.workspace.analyses.find((a) => a.id === id);
    out.push({ name: node?.name ?? id, result });
  }
  return out;
}

// ============================================================================
// Data resolution (raw table or derived transform output)
// ============================================================================

interface ResolvedSource {
  table?: DataTable;
  rootTable?: DataTable;
  chain: TransformNode[];
  derived: boolean;
  note?: string;
}

function resolveSource(ctx: SourceDataContext, sourceId: string): ResolvedSource {
  const ws = ctx.workspace;
  const direct = ws.tables.find((t) => t.id === sourceId);
  if (direct) return { table: direct, rootTable: direct, chain: [], derived: false };

  const chain: TransformNode[] = [];
  const seen = new Set<string>();
  let cur = sourceId;
  while (!seen.has(cur)) {
    seen.add(cur);
    const t = ws.transforms.find((x) => x.id === cur);
    if (!t) break;
    chain.unshift(t);
    cur = t.sourceId;
  }
  const rootTable = ws.tables.find((t) => t.id === cur);
  if (chain.length === 0) return { chain, derived: false };

  let table: DataTable | undefined = ws.computedSnapshot?.derivedTables?.[sourceId];
  if (!table) {
    const ev = ctx.evaluation();
    table = ev?.snapshot.derivedTables[sourceId] ?? ev?.resolvedTables[sourceId];
  }
  if (table) return { table, rootTable, chain, derived: true };
  if (rootTable) {
    return {
      table: rootTable,
      rootTable,
      chain,
      derived: false,
      note: 'The transformed values could not be computed; the raw values of the source table are shown instead.',
    };
  }
  return { chain, derived: false };
}

function describeChain(chain: readonly TransformNode[]): string {
  return chain
    .map((t) => {
      const steps = t.steps.map((s) => s.kind.replace(/_/g, ' ')).join(', ');
      const label = steps ? `${t.name} (${steps})` : t.name;
      return t.enabled ? label : `${label} [disabled]`;
    })
    .join(' → ');
}

// ============================================================================
// Panel sheets
// ============================================================================

/** What a structure was drawn from and its standard identifiers. */
function moleculeRows(content: MoleculePanelContent): Row[] {
  const ids = content.identifiers ?? {};
  const rows: Row[] = [];
  if (content.caption?.trim()) rows.push(['Name', content.caption.trim()]);
  rows.push(['Drawn from', content.format === 'molfile' ? `MOL file${content.fileName ? ` ${content.fileName}` : ''}` : 'SMILES']);
  if (content.format === 'smiles') rows.push(['SMILES as given', content.input]);
  if (ids.smiles) rows.push(['Canonical SMILES', ids.smiles]);
  if (ids.formula) rows.push(['Formula', ids.formula]);
  if (ids.molecularWeight !== undefined) rows.push(['Molecular weight (g/mol)', ids.molecularWeight]);
  if (ids.exactMass !== undefined) rows.push(['Monoisotopic mass (Da)', ids.exactMass]);
  if (ids.inchi) rows.push(['InChI', ids.inchi]);
  if (ids.inchiKey) rows.push(['InChIKey', ids.inchiKey]);
  if (content.toolkit) rows.push(['Drawn with', content.toolkit]);
  if (content.format === 'molfile' && content.input.length < 32000) rows.push(['MOL file as given', content.input]);
  return rows;
}

/** Structures placed on a panel, listed under the panel's own data. */
function insetRows(insets: readonly PanelInset[]): Row[] {
  const rows: Row[] = [[], ['Chemical structures on this panel', insets.length]];
  insets.forEach((inset, i) => {
    rows.push([], [`Structure ${i + 1}`, inset.content.caption?.trim() || inset.content.identifiers?.formula || '']);
    pushAll(rows, moleculeRows(inset.content).filter((r) => r[0] !== 'Name'));
  });
  return rows;
}

interface BuiltPanel {
  rows: Row[];
  content: string;
  itemName: string;
  tableName: string;
}

function buildPanelSheet(ctx: SourceDataContext, panel: LayoutPanel, letter: string): BuiltPanel {
  const head: Row[] = [
    ['Figure', ctx.layout.name],
    ['Panel', letter],
  ];
  const content = panel.content;
  if (content?.kind === 'image') {
    const asset = findAsset(ctx.workspace, content.assetId);
    const rows: Row[] = [...head, ['Content', 'Image'], []];
    if (!asset) {
      rows.push(['Note', 'The image file was not found in the project.']);
      return { rows, content: 'Image', itemName: '', tableName: '' };
    }
    rows.push(['File name', asset.name]);
    rows.push(['Original file type', asset.sourceMimeType || asset.mimeType]);
    if (asset.sourceMimeType && asset.sourceMimeType !== asset.mimeType) {
      rows.push(['Stored as', asset.mimeType]);
    }
    if (asset.widthPx !== undefined && asset.heightPx !== undefined) {
      rows.push(['Image size (pixels)', `${asset.widthPx} × ${asset.heightPx}`]);
    }
    const bar = content.scaleBar;
    if (bar && finiteOrNull(bar.umPerPixel) !== null && bar.umPerPixel > 0) {
      rows.push(['Pixel size (µm per pixel)', bar.umPerPixel]);
      if (asset.widthPx !== undefined && asset.heightPx !== undefined) {
        rows.push([
          'Field of view (µm)',
          `${formatNumber(asset.widthPx * bar.umPerPixel)} × ${formatNumber(asset.heightPx * bar.umPerPixel)}`,
        ]);
      }
      rows.push(['Scale bar length (µm)', bar.lengthUm]);
      rows.push(['Scale bar shown', bar.visible ? 'Yes' : 'No']);
    }
    if (content.crop) {
      const c = content.crop;
      rows.push(['Crop (fraction trimmed: left, top, right, bottom)', [c.left, c.top, c.right, c.bottom].map(formatNumber).join(', ')]);
    }
    if (!isSplicedPicture(content) && pictureLevelsLinear(content.levels)) {
      rows.push(['Linear levels (whole picture)', describePictureLevels(content.levels)]);
    }
    if (isSplicedPicture(content)) {
      const pieces = content.pieces ?? [];
      rows.push(['Spliced', `${pieces.length} pictures side by side at one pixel scale; a line marks each cut`]);
      pieces.forEach((p, i) => {
        const a = findAsset(ctx.workspace, p.assetId);
        const c = p.crop;
        rows.push([
          `Piece ${i + 1}`,
          [
            a ? a.name : 'file not found',
            a?.widthPx !== undefined && a.heightPx !== undefined ? `${a.widthPx} × ${a.heightPx} px` : '',
            c ? `crop ${[c.left, c.top, c.right, c.bottom].map(formatNumber).join(', ')}` : 'not cropped',
            `levels ${describePictureLevels(p.levels)}`,
          ]
            .filter(Boolean)
            .join('; '),
        ]);
      });
    }
    if (content.channels?.length) {
      const view = content.channelView ?? {};
      rows.push(['Fluorescence channels', `${content.channels.length}, stored with their raw values`]);
      rows.push([
        'Shown as',
        view.mode === 'split'
          ? `Split: each channel (${view.single === 'colour' ? 'in its colour' : view.single === 'inverted' ? 'inverted grey' : 'grey'})${view.showMerge !== false ? ' and the merge' : ''}`
          : 'Merge (channels added in their colours)',
      ]);
      content.channels.forEach((ch, i) => {
        const a = findAsset(ctx.workspace, ch.assetId);
        rows.push([
          `Channel ${i + 1}`,
          [
            ch.name || 'unnamed',
            channelColourName(ch.color).toLowerCase(),
            `display ${formatNumber(ch.min)}–${formatNumber(ch.max)}`,
            ch.visible === false ? 'hidden' : '',
            a?.note?.match(/^(8|16)-bit/)?.[0] ?? '',
            a ? `raw values: ${a.name}` : 'raw file not found',
          ]
            .filter(Boolean)
            .join('; '),
        ]);
      });
      const how = describeChannelDisplay(content);
      if (how) rows.push(['Display (for Methods)', how]);
    }
    if (content.frameStrip?.frames.length) {
      const strip = content.frameStrip;
      rows.push(['Frame strip', `${strip.frames.length} frames${strip.source ? ` of ${strip.source}` : ''}, stored with their raw values`]);
      rows.push(['Display (for Methods)', describeFrameStrip(strip)]);
    }
    if (content.zooms?.length && !content.frameStrip?.frames.length) {
      content.zooms.forEach((z, i) => {
        rows.push([
          `Zoom inset ${i + 1}`,
          `region left ${formatNumber(z.x)}, top ${formatNumber(z.y)}, width ${formatNumber(z.w)}, height ${formatNumber(z.h)} (fractions of the picture); shown enlarged from the same pixels, proportions kept`,
        ]);
      });
    }
    if (asset.note?.trim()) rows.push(['File note', asset.note.trim()]);
    rows.push(['Note', 'Image data is not tabular; the image file is stored in the project.']);
    return { rows, content: 'Image', itemName: asset.name, tableName: '' };
  }
  if (content?.kind === 'diagram') {
    const asset = findAsset(ctx.workspace, content.assetId);
    const rows: Row[] = [...head, ['Content', 'Diagram'], []];
    if (!asset) {
      rows.push(['Note', 'The diagram file was not found in the project.']);
      return { rows, content: 'Diagram', itemName: '', tableName: '' };
    }
    rows.push(['File name', asset.name]);
    rows.push(['File type', asset.sourceMimeType || asset.mimeType]);
    const changed = describeDrawingChanges(ctx.workspace, panel);
    if (changed) rows.push(['Changed in Panelwise', changed]);
    rows.push(['Note', 'Diagram (vector drawing); it has no underlying numerical data.']);
    return { rows, content: 'Diagram', itemName: asset.name, tableName: '' };
  }
  if (content?.kind === 'molecule') {
    const rows: Row[] = [...head, ['Content', 'Chemical structure'], [], ...moleculeRows(content)];
    rows.push(['Note', 'Chemical structure; it has no underlying numerical data.']);
    return { rows, content: 'Chemical structure', itemName: content.caption?.trim() || content.identifiers?.formula || '', tableName: '' };
  }
  if (content?.kind === 'illustration') {
    const illustration = ctx.workspace.illustrations?.find((d) => d.id === content.illustrationId);
    const rows: Row[] = [...head, ['Content', 'Schematic'], []];
    if (!illustration) {
      rows.push(['Note', 'The illustration was not found in the project.']);
      return { rows, content: 'Schematic', itemName: '', tableName: '' };
    }
    const state = stateLabel(illustration, content.stateId);
    if (state) rows.push(['State shown', state], []);
    for (const o of describeIllustration(ctx.workspace, illustration, content.stateId)) {
      rows.push(['Part', o.partName], ['Structure file', o.fileName], ['Structure ID', o.entryId || 'None in the file'], ['Chains', o.chains], ['Drawn by', `${o.method}, version ${o.version}`]);
      for (const change of o.changes) rows.push(['Changed in Panelwise', change]);
      if (o.reference) rows.push(['Reference', o.reference]);
      if (o.entryDoi) rows.push(['Entry DOI', o.entryDoi]);
      if (o.emdbId) rows.push(['Map', `EMDB ${o.emdbId}`]);
      rows.push(['License', o.license], ['Credit', o.credit], []);
    }
    for (const a of artOrigins(illustration, content.stateId)) {
      rows.push([a.from === 'artwork' ? 'Art from a file' : 'Art from the library', a.name]);
      if (a.fileName) rows.push(['File', a.fileName]);
      if (a.source) rows.push(['Source', a.source]);
      if (a.author) rows.push(['Made by', a.author]);
      if (a.license || a.from === 'artwork') rows.push(['License', a.license ?? 'Not stated']);
      if (a.credit) rows.push(['Credit', a.credit]);
      if (a.warning) rows.push(['Check the license', a.warning]);
      rows.push([]);
    }
    const drawn = describeDrawnParts(illustration, content.stateId);
    if (drawn) rows.push(['Drawn by hand', drawn], []);
    const numbers = drawnNumbers(illustration, content.stateId, ctx.workspace);
    for (const n of numbers) {
      rows.push([n.holds, n.name]);
      for (const note of n.notes) rows.push(['', note]);
      pushAll(rows, [n.columns], n.rows, [[]]);
    }
    rows.push(['Note', numbers.length ? 'Schematic (vector drawing). The numbers it is drawn from are above; the rest of it has none.' : 'Schematic (vector drawing); it has no underlying numerical data.']);
    const followed = new Set(numbers.flatMap((n) => (n.sources ?? []).flatMap((s) => (s.from === 'recording' && s.recording?.inProject ? [s.recording.name] : []))));
    return { rows, content: 'Schematic', itemName: illustration.name, tableName: followed.size ? `${[...followed].join(', ')} (protocol)` : '' };
  }
  if (content?.kind === 'text' || content?.kind === 'shape') {
    const label = content.kind === 'text' ? 'Text' : 'Shape';
    return {
      rows: [...head, ['Content', label], [], ['Note', `${label} panel; it has no underlying data.`]],
      content: label,
      itemName: content.kind === 'text' ? content.text.slice(0, 80) : '',
      tableName: '',
    };
  }

  // Graph panel
  const plot = ctx.workspace.plots.find((p) => p.id === panel.plotId);
  if (!plot) {
    return {
      rows: [...head, [], ['Note', 'The graph shown in this panel was not found in the project.']],
      content: 'Graph (missing)',
      itemName: '',
      tableName: '',
    };
  }
  if (plot.kind === 'cytometry') {
    const cyto = cytometrySourceRows(ctx.workspace, plot);
    return { rows: [...head, ...cyto.rows], content: cyto.content, itemName: plot.name, tableName: cyto.tableName };
  }
  if (plot.kind === 'trace') {
    const rec = recordingSourceRows(ctx.workspace, plot);
    return { rows: [...head, ...rec.rows], content: PLOT_KIND_LABEL.trace, itemName: plot.name, tableName: rec.name };
  }
  const src = resolveSource(ctx, plot.sourceId);
  if (!src.table) {
    return {
      rows: [
        ...head,
        ['Graph', plot.name],
        [],
        ['Note', 'The data table of this graph was not found in the project.'],
      ],
      content: PLOT_KIND_LABEL[plot.kind] ?? plot.kind,
      itemName: plot.name,
      tableName: '',
    };
  }
  const table = src.table;
  const sink: CellSink = { mode: ctx.mode, excluded: [] };
  const pd = panelData(table, plot, sink);
  const tableName = src.rootTable?.name ?? table.name;

  const header: Row[] = [
    ...head,
    ['Graph', plot.name],
    ['Graph type', graphTypeLabel(plot, table)],
    ['Data table', tableName],
  ];
  if (src.chain.length > 0) header.push(['Transforms', describeChain(src.chain)]);
  header.push(['Error bars', describeErrorBars(plot, table)]);
  if (pd.nPerGroup) header.push(['n per group', pd.nPerGroup]);
  header.push([
    'Excluded values',
    sink.excluded.length === 0
      ? 'none'
      : ctx.mode === 'mark'
        ? 'marked "(excluded)" in place and listed below'
        : 'omitted and listed below',
  ]);
  if (drawnFromAnalysis(plot, src.table)) {
    header.push(['Note', 'The graph is computed by a linked analysis from the values below.']);
  }
  if (src.note) header.push(['Note', src.note]);
  for (const n of pd.notes) header.push(['Note', n]);

  const rows: Row[] = [...header, [], ...pd.data, ...heatmapClusterOrderRows(table, plot)];
  if (pd.summary && pd.summary.length > 1) {
    pushAll(rows, [[]], [['Summary (non-excluded values)']], pd.summary);
  }
  if (sink.excluded.length > 0) {
    const drawn = pd.drawsExcluded && plot.showExcludedPoints !== false && !drawnFromAnalysis(plot, src.table);
    pushAll(rows, [[]], [[drawn ? 'Excluded values (drawn as excluded points; not used in summaries)' : 'Excluded values (not plotted)']], [['Column', 'Row', 'Value', 'Reason']], sink.excluded.map((e): Row => [e.column, e.row, e.value, e.reason]));
  }
  const linked = linkedResults(ctx, plot);
  const fits = curveFitRows(linked);
  if (fits.length > 0) {
    pushAll(rows, [[]], [['Curve fits (linked analyses)']], fits);
  }
  const fitPoints = fitPointRows(linked);
  if (fitPoints.length > 0) {
    pushAll(rows, [[]], [['Weighted fits: the points fitted and the weight of each (weighted sum of squares = sum of weight × residual²)']], fitPoints);
  }
  const stats = statisticsRows(linked);
  if (stats.length > 0) {
    pushAll(rows, [[]], [['Statistics (linked analyses)']], stats);
  }

  return {
    rows,
    content: graphTypeLabel(plot, table),
    itemName: plot.name,
    tableName: src.chain.length > 0 ? `${tableName} (transformed: ${src.chain.map((t) => t.name).join(' → ')})` : tableName,
  };
}

// ============================================================================
// The facts behind one graph panel (the workbook's own, for the Source card)
// ============================================================================

/** What the workbook states about one graph panel, before it is laid out as rows. */
export interface GraphPanelFacts {
  graphType: string;
  /** The table the values were entered in (the first table when transforms stand between). */
  table?: DataTable;
  /** The transforms between that table and the graph, first to last. */
  transforms: TransformNode[];
  errorBars?: string;
  nPerGroup?: string;
  /** Plotted values that are not excluded. Absent where the table holds entered means, or the graph is not drawn value by value. */
  included?: number;
  excluded: ExcludedEntry[];
  notes: string[];
  /** The analyses the graph draws, in order. `result` is absent when one has none. */
  analyses: Array<{ id: string; name: string; enabled: boolean; result?: AnalysisResult; error?: string }>;
}

export interface GraphPanelFactsOptions {
  /**
   * Calculate what the project has no results for (default). `false`: use the results the
   * project carries and nothing else, for a screen that must not wait on a calculation.
   */
  evaluate?: boolean;
  /** Why an analysis has no result, by analysis id (the app keeps these beside the results). */
  errors?: Readonly<Record<string, string>>;
}

/** Whether a table's cells are single measurements (not entered means, SDs and Ns). */
function holdsSingleValues(table: DataTable): boolean {
  if (table.kind === 'column' || table.kind === 'nested') return true;
  return (table.kind === 'xy' || table.kind === 'grouped') && table.subcolumnFormat === 'replicates';
}

/**
 * The facts of a graph that draws a data table (not a recording or cytometry events): the same
 * ones {@link buildFigureSourceData} writes on the panel's sheet.
 */
export function graphPanelFacts(
  workspace: SigCurveWorkspace,
  layout: LayoutSpec,
  plot: PlotSpec,
  options: GraphPanelFactsOptions = {},
): GraphPanelFacts {
  const ctx: SourceDataContext =
    options.evaluate === false
      ? { workspace, layout, mode: 'omit', evaluation: () => null }
      : createContext(workspace, layout, 'omit');
  const src = resolveSource(ctx, plot.sourceId);
  const results = workspace.computedSnapshot ? workspace.computedSnapshot.results : ctx.evaluation()?.snapshot.results;
  const errors = options.errors ?? (workspace.computedSnapshot ? undefined : ctx.evaluation()?.errors);
  const analyses = plotAnalysisIds(plot, workspace.analyses).map((id) => {
    const node = workspace.analyses.find((a) => a.id === id);
    const result = results?.[id];
    const error = errors?.[id];
    return { id, name: node?.name ?? id, enabled: node?.enabled !== false, ...(result ? { result } : {}), ...(error ? { error } : {}) };
  });
  if (!src.table) {
    return { graphType: PLOT_KIND_LABEL[plot.kind] ?? plot.kind, transforms: src.chain, excluded: [], notes: [], analyses };
  }
  const sink: CellSink = { mode: 'omit', excluded: [] };
  const pd = panelData(src.table, plot, sink);
  const fromAnalysis = drawnFromAnalysis(plot, src.table);
  return {
    graphType: graphTypeLabel(plot, src.table),
    table: src.rootTable ?? src.table,
    transforms: src.chain,
    errorBars: describeErrorBars(plot, src.table),
    ...(pd.nPerGroup ? { nPerGroup: pd.nPerGroup } : {}),
    ...(sink.included !== undefined && !fromAnalysis && holdsSingleValues(src.table) ? { included: sink.included } : {}),
    excluded: sink.excluded,
    notes: [...(src.note ? [src.note] : []), ...pd.notes],
    analyses,
  };
}

/** What was changed in a pasted drawing on the figure page, in words (null when nothing was). */
export function describeDrawingChanges(ws: SigCurveWorkspace, panel: LayoutPanel): string | null {
  const c = panel.content;
  if (c?.kind !== 'diagram') return null;
  const parts: string[] = [];
  const { changed } = drawingEditCounts(panel, ws);
  if (changed > 0) parts.push(`${changed} ${changed === 1 ? 'piece' : 'pieces'} (text, lines or shapes) changed`);
  if (c.fit === 'stretch') parts.push('stretched one way, with text, lines and symbols at their own size');
  if (parts.length === 0) return null;
  return `${parts.join('; ')}. The drawing as pasted is kept in the project.`;
}

/** How many of a recording's sweeps (or ROIs) a graph shows, and of how many. */
export function recordingSweepsShown(set: TraceSet): { shown: number; total: number; noun: string } {
  const select = set.processing.filter(isStepEnabled).find((s) => s.kind === 'select_sweeps');
  const shown = select && select.kind === 'select_sweeps' ? set.sweeps.filter((s) => select.sweepIds.includes(s.id)).length : set.sweeps.length;
  return { shown, total: set.sweeps.length, noun: set.modality === 'imaging' ? 'ROIs' : 'sweeps' };
}

/** The sheet of a recording panel: which recording, which signal, how many sweeps, how it was processed. */
function recordingSourceRows(ws: SigCurveWorkspace, plot: PlotSpec): { rows: Row[]; name: string } {
  const set = ws.traceSets?.find((t) => t.id === plot.sourceId);
  const top: Row[] = [['Graph', plot.name], ['Graph type', PLOT_KIND_LABEL.trace]];
  if (!set) return { rows: [...top, [], ['Note', 'The recording of this graph was not found in the project.']], name: '' };
  const rows: Row[] = [...top, ['Recording', set.name]];
  if (set.sourceFile?.trim()) rows.push(['Source file', set.sourceFile.trim()]);
  const channel = primaryTraceChannel(set, plot.trace?.channelId);
  if (channel) rows.push(['Signal', `${channel.name}${channel.unit ? ` (${channel.unit})` : ''}`]);
  const n = recordingSweepsShown(set);
  rows.push([n.noun.charAt(0).toUpperCase() + n.noun.slice(1), n.shown === n.total ? String(n.total) : `${n.shown} of ${n.total} shown`]);
  rows.push(['Processing (for Methods)', describeTraceProcessing(set)]);
  rows.push(['Note', 'The samples are stored in the project; a data deposition package writes them as CSV under data/recordings/.']);
  return { rows, name: set.name };
}

function findAsset(ws: SigCurveWorkspace, id: string): WorkspaceAsset | undefined {
  return ws.assets?.find((a) => a.id === id);
}

/** The figure legend as one overview row (none when there is no legend). */
function legendRows(text: string | undefined): Row[] {
  const t = text?.trim();
  return t ? [['Legend', t]] : [];
}

// ============================================================================
// Names
// ============================================================================

/** A valid (≤ 31 chars, no `[]:*?/\`, not empty) sheet name, unique case-insensitively. */
function uniqueSheetName(raw: string, fallback: string, used: Set<string>): string {
  const clean = (s: string): string =>
    s
      .replace(/[\u0000-\u001f]/g, '')
      .replace(/[[\]:*?/\\]/g, '_')
      .trim()
      .replace(/^'+|'+$/g, '')
      .trim();
  let name = clean(raw) || clean(fallback) || 'Sheet';
  if (name.toLowerCase() === 'history') name = `${name}_`;
  name = name.slice(0, 31).replace(/'+$/, '').trim() || 'Sheet';
  let candidate = name;
  for (let k = 2; used.has(candidate.toLowerCase()); k++) {
    const suffix = ` (${k})`;
    candidate = `${name.slice(0, 31 - suffix.length).replace(/'+$/, '').trimEnd()}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}
