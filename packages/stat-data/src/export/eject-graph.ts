/**
 * What an exported R or Python script draws: the graph as it is in the project.
 *
 * `planGraph` reads it off the graph itself, once for both languages: which data sets it shows, in
 * what order and with which looks, which averages and error bars, and where its axes start and end.
 * The scripts (`eject-graph-python.ts`, `eject-graph-r.ts`) work the numbers out again from the data
 * by the same rules. A kind of graph they cannot draw is named, never replaced by another.
 */

import {
  PT_TO_MM,
  buildPlotScene,
  columnErrorMode,
  computeCategoryXLabelLayout,
  drawnGraph,
  inSeriesOrder,
  type DrawnSeries,
  type MarkerShape,
  type SceneDocument,
  type SceneNode,
} from '@sigcurve/stat-core';
import {
  getEffectiveCellValue,
  isCellExcluded,
  type AnalysisNode,
  type AnalysisResult,
  type ColumnRepresentation,
  type DataTable,
  type ErrorBarStyle,
  type PlotKind,
  type PlotSpec,
} from '@sigcurve/stat-core/schema';

export type ScriptGraphKind = 'xy' | 'column' | 'grouped' | 'nested' | 'survival' | 'counts' | 'pie' | 'result' | 'none';

/** Grid lines as the graph draws them. */
export const GRID_COLOR = '#D9D9DC';
export const GRID_PT = 0.51;
export const MINOR_GRID_PT = 0.26;

export interface PlannedAxis {
  title: string;
  scale: 'linear' | 'log10' | 'log2' | 'ln';
  low: number;
  high: number;
  reverse: boolean;
  /** Where its grid lines are, the thin ones between the numbers apart. */
  grid: number[];
  minorGrid: number[];
  hidden: boolean;
  /** The numbers written along it. */
  ticks: Array<{ value: number; label: string }>;
}

/** A data set as the script draws it; `key` is its name in the script's data. */
export interface PlannedSeries extends DrawnSeries {
  key: string;
}

export interface PlannedMark {
  key: string;
  label: string;
  color: string;
  symbol: MarkerShape;
}

export interface PlannedLine {
  axis: 'x' | 'y';
  value: number;
  label?: string;
  color: string;
  style: 'solid' | 'dashed' | 'dotted';
  widthPt: number;
}

export type LegendPlace =
  | { at: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'right' | 'top' }
  /** Dragged: its top left corner, as a fraction of the plot area from its bottom left corner. */
  | { at: 'moved'; x: number; y: number };

export interface GraphPlan {
  kind: ScriptGraphKind;
  /** Kind `none`: why the script draws nothing. */
  why?: string;
  /** Kind `result`: the analysis that is the graph. */
  result?: 'correlation' | 'pca' | 'roc';
  widthMm: number;
  heightMm: number;
  title?: string;
  textPt: { numbers: number; axisTitles: number; title: number; legend: number };
  palette: string[];
  series: PlannedSeries[];
  /** Groups along the X axis of a grouped or contingency graph. */
  rows: Array<{ key: string; label: string }>;
  /** Experiments of a nested graph. */
  experiments: PlannedMark[];
  /** Turn of the names under the X axis, in degrees. */
  nameTurnDeg: number;
  x: PlannedAxis | null;
  y: PlannedAxis | null;
  /** Plot area in mm. */
  frame: { width: number; height: number };
  legend: LegendPlace | null;
  legendFrame: boolean;
  style: ColumnRepresentation;
  errorBar: ErrorBarStyle;
  errorUpOnly: boolean;
  errorLinePt: number;
  errorCapPt: number;
  /** What was entered with the means of a summary table. */
  entered: 'sd' | 'sem' | 'ci95' | null;
  /** XY: a symbol for every value, for the mean of a row, or both. */
  points: 'each' | 'mean' | 'mean_and_each';
  showExcluded: boolean;
  /** XY: bands of the fitted curves. Survival: the interval of the curves. */
  bands: boolean;
  /** XY: horizontal error bars, by table row. */
  xErrors: Array<{ row: number; low: number; high: number }>;
  /** XY: rows whose X value is excluded. */
  excludedRows: number[];
  /** Widths along the X axis as a fraction of a group's place. */
  widths: { bar: number; meanLine: number; spread: number; step: number; violin: number; box: number; side: number };
  pairedLines: boolean;
  nested: { showValues: boolean; valueOpacity: number; valueSizePt: number; meanSizePt: number; byCondition: boolean; connect: boolean };
  survival: { percent: boolean; censorTicks: boolean; medianLines: boolean; alpha: number; logLog: boolean };
  pieHole: number;
  lines: PlannedLine[];
  /** What the graph shows and the script's drawing does not. */
  omitted: string[];
}

const EXPERIMENT_SHAPES: readonly MarkerShape[] = ['circle', 'triangle', 'square', 'diamond', 'triangle-down'];

const KIND_FOR_TABLE: Readonly<Record<string, PlotKind>> = {
  xy: 'xy',
  column: 'column',
  grouped: 'grouped',
  nested: 'superplot',
  survival: 'survival',
  contingency: 'contingency',
  parts_of_whole: 'parts_of_whole',
  multiple_variables: 'column',
};

/** The graph a script draws for data that has none: each value, with mean and SD. */
export function plainGraph(table: DataTable, analysis: AnalysisNode | undefined): PlotSpec {
  const asResult: Partial<Record<string, PlotKind>> = { correlation: 'heatmap', pca: 'pca_biplot', roc: 'roc' };
  return {
    id: '',
    name: table.name,
    kind: (analysis && asResult[analysis.spec.kind]) ?? KIND_FOR_TABLE[table.kind] ?? 'column',
    sourceId: table.id,
    analysisIds: [],
    representation: 'points_mean_sd',
    errorBar: 'sd',
    palette: 'okabe_ito',
    widthMm: 89,
    heightMm: 65,
    xAxis: { title: '', scale: 'linear' },
    yAxis: { title: '', scale: 'linear' },
    seriesStyles: [],
    brackets: [],
    legend: { visible: true, position: 'top_right' },
    annotations: [],
    referenceLines: [],
    insets: [],
  };
}

const NOT_DRAWN: Partial<Record<PlotKind, string>> = {
  trace: 'recordings',
  cytometry: 'flow cytometry graphs',
  volcano: 'volcano plots',
  forest: 'forest plots',
  spectrum: 'mass spectra',
  raster: 'raster plots',
  qq: 'Q–Q plots',
};

function textOf(doc: SceneDocument, role: string): string {
  const found: string[] = [];
  const look = (n: SceneNode): void => {
    if (n.kind === 'group') n.children.forEach(look);
    else if (n.kind === 'text' && n.dataAttr?.role === role && n.text.trim()) found.push(n.text.trim());
  };
  for (const l of doc.layers) l.nodes.forEach(look);
  return found.join(' ');
}

/** The values of an axis that have a grid line, read off the drawing. */
function gridOf(doc: SceneDocument, which: 'x' | 'y', box: { x: number; y: number; width: number; height: number }, axis: Omit<PlannedAxis, 'grid' | 'minorGrid'>): Pick<PlannedAxis, 'grid' | 'minorGrid'> {
  const to = axis.scale === 'linear' ? (v: number) => v : Math.log;
  const back = axis.scale === 'linear' ? (v: number) => v : Math.exp;
  const grid: number[] = [];
  const minorGrid: number[] = [];
  for (const n of doc.layers.find((l) => l.id === 'grid')?.nodes ?? []) {
    if (n.kind !== 'line' || (which === 'y' ? n.y1 !== n.y2 : n.x1 !== n.x2)) continue;
    const share = which === 'y' ? (box.y + box.height - n.y1) / box.height : (n.x1 - box.x) / box.width;
    const at = axis.reverse ? 1 - share : share;
    const value = Number(back(to(axis.low) + at * (to(axis.high) - to(axis.low))).toPrecision(6));
    (n.dataAttr?.role === 'grid-minor' ? minorGrid : grid).push(value);
  }
  return { grid, minorGrid: minorGrid.filter((v) => !grid.includes(v)) };
}

/** Names as the script keys them, by the id of the data set. */
function keysOf(table: DataTable): Map<string, string> {
  const pairs: Array<readonly [string, string]> =
    table.kind === 'xy'
      ? table.series.map((s) => [s.id, s.name] as const)
      : table.kind === 'column' || table.kind === 'contingency' || table.kind === 'multiple_variables'
        ? table.columns.map((c) => [c.id, c.name] as const)
        : table.kind === 'grouped' || table.kind === 'nested'
          ? table.groups.map((g) => [g.id, g.name] as const)
          : table.kind === 'survival'
            ? table.arms.map((a) => [a.id, a.name] as const)
            : table.kind === 'parts_of_whole'
              ? table.slices.map((s) => [s.id, s.label] as const)
              : [];
  return new Map(pairs);
}

/** How a graph is drawn from its table, or that it cannot be. */
function graphKind(spec: PlotSpec, table: DataTable, runs: readonly AnalysisNode[]): Pick<GraphPlan, 'kind' | 'why' | 'result'> {
  const notDrawn = NOT_DRAWN[spec.kind];
  if (notDrawn) return { kind: 'none', why: `Scripts do not draw ${notDrawn}.` };
  const has = (kind: string) => runs.some((a) => a.spec.kind === kind);
  if (spec.kind === 'heatmap') {
    const ofResult = (spec.heatmap?.values ?? (has('correlation') && table.kind === 'multiple_variables' ? 'correlation' : 'table')) === 'correlation';
    return ofResult && has('correlation') ? { kind: 'result', result: 'correlation' } : { kind: 'none', why: 'Scripts do not draw heat maps of a table.' };
  }
  if (spec.kind === 'pca_biplot' || spec.kind === 'roc') {
    const result = spec.kind === 'roc' ? 'roc' : 'pca';
    return has(result)
      ? { kind: 'result', result }
      : { kind: 'none', why: `The graph draws ${result === 'roc' ? 'a ROC curve' : 'a principal component analysis'}, and this script does not run one.` };
  }
  switch (table.kind) {
    case 'xy':
      return { kind: 'xy' };
    case 'column':
    case 'multiple_variables':
      return { kind: 'column' };
    case 'grouped':
      return { kind: 'grouped' };
    case 'nested':
      if (spec.kind === 'superplot' || spec.representation === 'superplot') return { kind: 'nested' };
      break;
    case 'survival':
      return { kind: 'survival' };
    case 'contingency':
      if (spec.kind === 'contingency') return { kind: 'counts' };
      break;
    case 'parts_of_whole':
      if (spec.kind === 'parts_of_whole') return { kind: 'pie' };
      break;
  }
  return { kind: 'none', why: 'The graph shows nothing of its table.' };
}

/** What is on the graph besides its data, in words. */
function leftOut(spec: PlotSpec, kind: ScriptGraphKind, results: readonly AnalysisResult[], doc: SceneDocument): string[] {
  const out: string[] = [];
  const roles = new Set<string>();
  let stars = false;
  const look = (n: SceneNode): void => {
    if (n.dataAttr?.role) roles.add(n.dataAttr.role);
    if (n.kind === 'text' && /\d\*+$/.test(n.text)) stars = true;
    if (n.kind === 'group') n.children.forEach(look);
  };
  for (const l of doc.layers) l.nodes.forEach(look);
  if (roles.has('significance-bracket')) out.push('significance brackets');
  if (spec.annotations.length > 0) out.push('text, arrows and fitted values written on the graph');
  if (roles.has('shaded-region') || roles.has('event-bar-label') || (spec.eventBars?.length ?? 0) > 0 || (spec.eventTicks?.length ?? 0) > 0) {
    out.push('shaded regions and event marks');
  }
  if (spec.insets.length > 0) out.push('insets');
  if (spec.xAxis.axisBreak || spec.yAxis.axisBreak) out.push('axis breaks');
  if (roles.has('scale-bar')) out.push('scale bars');
  if (spec.baseline) out.push('the baseline');
  if (kind === 'survival') {
    if (roles.has('risk-table-cell')) out.push('the table of numbers at risk');
    if (roles.has('survival-stat-callout')) out.push('the P value and hazard ratio written on the graph');
  }
  if (kind === 'result') out.push('its exact colors, marks and axis ranges (the script draws the same results in its own style)');
  if (kind === 'result' && stars) out.push('the stars for small P values');
  if (roles.has('roc-youden-cutoff')) out.push('the mark at the best cut-off');
  if (kind === 'xy' && roles.has('ec50-node')) out.push('the mark at the EC50 or IC50');
  if (
    kind === 'xy' &&
    spec.showConfidenceBands !== false &&
    results.some((r) => r.kind === 'nonlinear_regression' && r.equationId !== 'linear' && r.fits.some((f) => f.curvePoints.some((p) => p.ciLower !== undefined)))
  ) {
    out.push('confidence bands of curved fits');
  }
  return out;
}

/**
 * The plan of a graph.
 *
 * @param table the data as the project has them
 * @param keyed the same data with every data set under a name of its own (`withUniqueSeriesNames`)
 * @param runs the analyses the script runs
 * @param results computed results of what the graph shows
 */
export function planGraph(
  plot: PlotSpec,
  table: DataTable,
  keyed: DataTable,
  runs: readonly AnalysisNode[],
  results: readonly AnalysisResult[],
): GraphPlan {
  const drawn = drawnGraph(plot, table, results);
  const { spec } = drawn;
  const kind = graphKind(spec, table, runs);
  const doc = buildPlotScene(plot, table, results);
  const box = doc.metadata?.plotBoxMm ?? { x: 0, y: 0, width: spec.widthMm, height: spec.heightMm };
  const axis = (which: 'x' | 'y'): PlannedAxis | null => {
    const d = which === 'x' ? doc.metadata?.xDomain : doc.metadata?.yDomain;
    const own = which === 'x' ? spec.xAxis : spec.yAxis;
    const style = own.style ?? (spec.axisStyle === 'none' ? 'hidden' : 'axis');
    const title = style === 'axis' ? textOf(doc, which === 'x' ? 'axis-x-title' : 'axis-y-title') : '';
    if (!d) return which === 'x' ? { title, scale: 'linear', low: 0, high: 1, reverse: false, hidden: style !== 'axis', ticks: [], grid: [], minorGrid: [] } : null;
    const range: Omit<PlannedAxis, 'grid' | 'minorGrid'> = {
      title,
      scale: d.scale === 'log10' || d.scale === 'log2' || d.scale === 'ln' ? d.scale : 'linear',
      low: Math.min(d.min, d.max),
      high: Math.max(d.min, d.max),
      reverse: Boolean(d.reverse),
      hidden: style !== 'axis',
      ticks: (d.ticks ?? []).filter((t) => t.label.trim() !== '').map((t) => ({ value: t.value, label: t.label })),
    };
    return { ...range, ...gridOf(doc, which, box, range) };
  };

  const keys = keysOf(keyed);
  const series = drawn.series.map((s): PlannedSeries => {
    const key = keys.get(s.id) ?? s.label;
    const strokes = s.symbol === 'plus' || s.symbol === 'cross';
    return {
      ...s,
      key,
      ...(strokes ? { symbolEdge: s.symbolFill === 'none' ? s.symbolEdge : s.symbolFill, symbolEdgePt: Math.max(1, s.symbolSizePt * 0.225) } : {}),
    };
  });

  const errorBar = kind.kind === 'column' || kind.kind === 'grouped' ? columnErrorMode(spec.representation, spec.errorBar) : spec.errorBar;
  const style: ColumnRepresentation = spec.representation ?? 'points_mean_sd';
  const bars = style.startsWith('bar');
  const nSeries = Math.max(1, series.length);
  const rowLabels = table.kind === 'grouped' || table.kind === 'contingency' ? table.rowLabels : [];
  const rowKeys = keyed.kind === 'grouped' || keyed.kind === 'contingency' ? keyed.rowLabels : [];
  // Width in mm of the place of one group on the X axis.
  const slotMm =
    kind.kind === 'grouped'
      ? ((box.width / Math.max(1, rowLabels.length)) * 0.78) / nSeries
      : kind.kind === 'counts'
        ? box.width / Math.max(1, rowLabels.length)
        : box.width / nSeries;
  const share = (mm: number) => Number(Math.min(1, mm / Math.max(1e-6, slotMm)).toFixed(4));
  const ownBar = spec.barWidthPct === undefined ? undefined : Math.min(100, Math.max(1, spec.barWidthPct)) / 100;
  const symbolPt = series[0]?.symbolSizePt ?? 4;
  const symbolMm = symbolPt * PT_TO_MM;
  const meanLineMm = Math.min(slotMm * 0.5, 20 * PT_TO_MM);
  const barMm = ownBar !== undefined ? ownBar * slotMm : Math.min(slotMm * 0.56, 12);
  const autoCapMm =
    kind.kind === 'xy'
      ? 2 * Math.max(0.8, (symbolMm / 2) * 1.15)
      : kind.kind === 'nested'
        ? 2 * Math.min(Math.min(slotMm * 0.22, 4.6) * 0.55, 2.2)
        : bars
          ? 2 * Math.min(barMm * 0.3, 2.2)
          : style === 'box_points'
            ? 0.9 * (ownBar !== undefined ? ownBar * slotMm : Math.min(slotMm * 0.44, 8.5))
            : style === 'raincloud'
              ? 0.9 * Math.min(slotMm * 0.14, 2.2)
              : 2 * Math.min(meanLineMm * 0.3, 3 * PT_TO_MM);

  const legendItems = kind.kind === 'nested' ? 2 : series.length;
  const needsSeveral = kind.kind === 'column';
  const shownLegend = spec.legend.visible !== false && kind.kind !== 'none' && kind.kind !== 'result' && (needsSeveral ? legendItems > 1 : legendItems > 0);
  const place = spec.legend.position;
  const moved = spec.legend.offsetMm;
  const legend: LegendPlace | null = !shownLegend
    ? null
    : moved && kind.kind !== 'pie'
      ? { at: 'moved', x: Number(((moved.x - box.x) / box.width).toFixed(3)), y: Number((1 - (moved.y - box.y) / box.height).toFixed(3)) }
      : {
          at:
            kind.kind === 'pie' || place === 'outside_right'
              ? 'right'
              : place === 'outside_top'
                ? 'top'
                : place === 'top_left'
                  ? 'top-left'
                  : place === 'bottom_left'
                    ? 'bottom-left'
                    : place === 'bottom_right'
                      ? 'bottom-right'
                      : 'top-right',
        };

  const experiments: PlannedMark[] = [];
  if (drawn.table.kind === 'nested') {
    const looks: string[] = [];
    for (const g of drawn.table.groups) {
      const keyedGroup = keyed.kind === 'nested' ? keyed.groups.find((k) => k.id === g.id) : undefined;
      g.replicates.forEach((rep, i) => {
        const label = rep.batchId ?? rep.name;
        const key = keyedGroup?.replicates[i]?.name ?? label;
        // Experiments of the same name look the same in every group.
        if (!looks.includes(label)) looks.push(label);
        if (experiments.some((e) => e.key === key)) return;
        const look = looks.indexOf(label);
        experiments.push({
          key,
          label,
          color: drawn.palette[look % drawn.palette.length]!,
          symbol: EXPERIMENT_SHAPES[look % EXPERIMENT_SHAPES.length]!,
        });
      });
    }
  }

  const xErrors: GraphPlan['xErrors'] = [];
  const excludedRows: number[] = [];
  if (table.kind === 'xy') {
    const number = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.abs(v) : null);
    for (let r = 0; r < table.xValues.length; r++) {
      if (isCellExcluded(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r })) excludedRows.push(r + 1);
      if (table.xFormat === 'numbers' || !table.xError) continue;
      const low = number(getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 1, rowIndex: r }));
      if (low === null) continue;
      const high = (table.xFormat === 'mean_ci' ? number(getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 2, rowIndex: r })) : null) ?? low;
      if (low > 0 || high > 0) xErrors.push({ row: r + 1, low, high });
    }
  }

  const survivalRun = runs.find((a) => a.spec.kind === 'survival');
  const survivalSpec = survivalRun?.spec.kind === 'survival' ? survivalRun.spec : undefined;
  const format = 'subcolumnFormat' in table ? table.subcolumnFormat : undefined;
  const y = axis('y');

  return {
    ...kind,
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    ...(spec.showTitle && spec.title?.trim() ? { title: spec.title.trim() } : {}),
    textPt: drawn.textPt,
    palette: drawn.palette,
    series: kind.kind === 'pie' ? inSeriesOrder(series, spec.seriesOrder) : series,
    rows: rowLabels.map((label, i) => ({ key: rowKeys[i] ?? label, label })),
    experiments,
    nameTurnDeg:
      kind.kind === 'xy' || kind.kind === 'survival' || kind.kind === 'pie'
        ? 0
        : Math.abs(
            computeCategoryXLabelLayout(rowLabels.length > 0 ? rowLabels : series.map((s) => s.label), box.width, drawn.textPt.numbers, spec.heightMm).rotateDeg,
          ),
    x: axis('x'),
    y,
    frame: { width: box.width, height: box.height },
    legend,
    legendFrame: Boolean(spec.legend.frame) || ((kind.kind === 'survival' || kind.kind === 'nested') && !spec.legend.frameOff),
    style,
    errorBar: kind.kind === 'nested' && errorBar !== 'sem' && errorBar !== 'ci95' && errorBar !== 'none' ? 'sd' : errorBar,
    errorUpOnly: (spec.errorBarDirection ?? (style === 'bar_only' && (kind.kind === 'column' || kind.kind === 'grouped') ? 'up' : 'both')) === 'up',
    errorLinePt: drawn.errorBarPt.line,
    errorCapPt: drawn.errorBarPt.cap ?? Number((autoCapMm / PT_TO_MM).toFixed(2)),
    entered: !format || format === 'replicates' ? null : format === 'mean_sem_n' ? 'sem' : format === 'mean_ci_n' ? 'ci95' : 'sd',
    points: spec.xy?.points ?? (spec.errorBar === 'none' ? 'each' : 'mean'),
    showExcluded: spec.showExcludedPoints !== false,
    bands: kind.kind === 'survival' ? survivalSpec !== undefined && (spec.survival?.showConfidenceBand ?? spec.showConfidenceBands ?? true) : spec.showConfidenceBands !== false,
    xErrors,
    excludedRows,
    widths: {
      bar: share(kind.kind === 'counts' ? (ownBar !== undefined ? (ownBar * slotMm * 0.9) / nSeries : Math.min((slotMm * 0.72) / nSeries, 10)) : barMm),
      meanLine: share(kind.kind === 'nested' ? 2 * Math.min(slotMm * 0.22, 4.6) : meanLineMm),
      spread: share(2 * (kind.kind === 'nested' ? Math.min(slotMm * 0.34, 7.5) : Math.min(slotMm * 0.18, 5.5) * (style === 'raincloud' ? 0.65 : 1))),
      step: share(symbolMm * 1.02),
      violin: share(style === 'raincloud' || ownBar === undefined ? 2 * Math.min(slotMm * 0.36, 6.8) : ownBar * slotMm),
      box: share(style === 'raincloud' ? Math.min(slotMm * 0.14, 2.2) : ownBar !== undefined ? ownBar * slotMm : Math.min(slotMm * 0.44, 8.5)),
      side: share(Math.min(slotMm * 0.16, 2.4)),
    },
    pairedLines: table.kind === 'column' && series.length >= 2 && (style === 'before_after' || Boolean(table.matchedRows)),
    nested: {
      showValues: spec.superplot?.showTechDots !== false,
      valueOpacity: spec.superplot?.techDotOpacity ?? 0.3,
      valueSizePt: spec.superplot?.techDotSizePt ?? 2.5,
      meanSizePt: spec.superplot?.bioMeanSizePt ?? 6,
      byCondition: spec.superplot?.colorBy === 'group',
      connect: spec.superplot?.showConnectingLines === true,
    },
    survival: {
      percent: (y?.high ?? 100) > 1.5,
      censorTicks: spec.survival?.showCensorTicks ?? true,
      medianLines: spec.survival?.showMedianLines ?? false,
      alpha: survivalSpec?.alpha ?? 0.05,
      logLog: survivalSpec?.ciType !== 'asymptotic',
    },
    pieHole: (spec.pieHolePct ?? 48) / 100,
    lines:
      kind.kind === 'none' || kind.kind === 'result' || kind.kind === 'pie'
        ? []
        : spec.referenceLines
            .filter((l) => l.axis === 'y' || kind.kind === 'xy' || kind.kind === 'survival')
            .map((l) => ({
              axis: l.axis,
              value: l.value,
              ...(l.label?.trim() ? { label: l.label.trim() } : {}),
              color: l.color ?? '#62626B',
              style: l.lineStyle ?? (l.dashArray !== undefined && !l.dashArray.trim() ? 'solid' : 'dashed'),
              widthPt: l.strokeWidthPt ?? 0.6,
            })),
    omitted: kind.kind === 'none' ? [] : leftOut(spec, kind.kind, results, doc),
  };
}
