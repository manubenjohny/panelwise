/**
 * Which settings change something on a graph, so the settings panel offers those and no others.
 * `packages/stat-core/test/graph-settings.test.ts` draws every type of graph and checks each
 * setting named here against the drawing.
 */
import type { AnalysisResult, AxisSpec, DataTable, PlotSpec } from '../schema/index.js';
import { forestData } from './forest.js';
import { seriesStyleOptions, tableSeries, type GraphSeries, type SeriesStyleOptions } from './series-order.js';

/** Settings of one axis beyond its title, place and display, which every axis has. */
export interface AxisSettings {
  /** Linear or logarithmic. */
  scale: boolean;
  /** Minimum, maximum and gridlines. */
  range: boolean;
  /** Minor ticks, tick spacing and number format. */
  ticks: boolean;
  /** Reversed direction, and a break. */
  direction: boolean;
}

export interface GraphSettings {
  /** Null: the graph has no such axis. */
  xAxis: AxisSettings | null;
  yAxis: AxisSettings | null;
  /** What each data set can change. */
  series: SeriesStyleOptions;
  palette: boolean;
  /** One symbol size for the whole graph. */
  symbolSize: boolean;
  /** Width of the bars, boxes or violins. */
  barWidth: boolean;
  /** Thickness, caps and colour of error bars. */
  errorBars: boolean;
  /** Error bars can be drawn upwards only. */
  errorBarUpOnly: boolean;
  errorBarCaps: boolean;
  /** Excluded values can be shown crossed out. */
  excludedPoints: boolean;
  /** The confidence band of a fitted curve can be shown or hidden. */
  confidenceBand: boolean;
  /** `auto`: significant comparisons draw one by themselves; `added`: only brackets the user adds. */
  brackets: false | 'auto' | 'added';
  /** `moves`: it can be hidden, framed and dragged, but has no corner of the plot to sit in. */
  legend: false | 'corners' | 'moves';
  /** Axes a reference line can mark a value on. */
  referenceLines: ReadonlyArray<'x' | 'y'>;
}

const NUMERIC: AxisSettings = { scale: true, range: true, ticks: true, direction: true };
/** Volcano, forest, spectrum and raster graphs: always linear, in one direction. */
const PLAIN: AxisSettings = { scale: false, range: true, ticks: true, direction: false };
/** Quantiles and scores fall on both sides of zero, where a logarithm has no place. */
const SIGNED: AxisSettings = { scale: false, range: true, ticks: true, direction: true };
/** Names of groups. */
const CATEGORIES: AxisSettings = { scale: false, range: false, ticks: false, direction: false };

/**
 * Why an axis cannot be shown as a scale bar, or null when it can. A scale bar is a calibration
 * only on a linear axis without a break: one length stands for one amount all along it. On a log
 * axis or an axis with a break the ordinary axis is drawn instead. `settings` are the axis
 * settings the graph has (a graph that has no log scale or break for this axis ignores a leftover one).
 */
export function scaleBarBlockedBy(
  axis: Pick<AxisSpec, 'scale' | 'axisBreak'> | undefined,
  settings: AxisSettings | null = NUMERIC,
): 'log' | 'break' | null {
  if (!axis || !settings) return null;
  if (settings.scale && axis.scale !== undefined && axis.scale !== 'linear') return 'log';
  if (settings.direction && axis.axisBreak) return 'break';
  return null;
}

/**
 * The groups a significance bracket can join, as brackets name them; empty when the graph draws no
 * brackets. On a grouped graph each row has a bar of every group.
 */
export function bracketGroups(plot: Pick<PlotSpec, 'kind' | 'representation'>, table: DataTable | undefined): GraphSeries[] {
  if (!graphSettings(plot, table).brackets) return [];
  if (table?.kind !== 'grouped') return tableSeries(table).map((s) => ({ id: s.id, name: s.name }));
  return table.rowLabels.flatMap((row) => table.groups.map((g) => ({ id: `${row}::${g.id}`, name: `${row}: ${g.name}` })));
}

/**
 * True when the graph draws a line of this data set, whose style, width and colour then show: a
 * curve, a fit, or points joined by a line.
 */
export function seriesDrawsLine(
  plot: Pick<PlotSpec, 'kind' | 'representation' | 'xy' | 'seriesStyles'>,
  table: DataTable | undefined,
  seriesId: string,
  results: readonly AnalysisResult[] = [],
): boolean {
  const { line } = seriesStyleOptions(plot, table, results);
  if (line !== 'optional') return line === 'always';
  const own = plot.seriesStyles.find((st) => st.seriesId === seriesId)?.lineStyle;
  if (own) return own !== 'none';
  if (plot.kind !== 'xy') return true;
  return plot.xy?.connect === true || results.some((r) => r.kind === 'nonlinear_regression' && r.fits.some((f) => f.seriesId === seriesId));
}

export function graphSettings(
  plot: Pick<PlotSpec, 'kind' | 'representation' | 'forest'>,
  table: DataTable | undefined,
  results: readonly AnalysisResult[] = [],
): GraphSettings {
  const series = seriesStyleOptions(plot, table, results);
  const none: GraphSettings = {
    xAxis: null,
    yAxis: null,
    series,
    palette: false,
    symbolSize: false,
    barWidth: false,
    errorBars: false,
    errorBarUpOnly: false,
    errorBarCaps: false,
    excludedPoints: false,
    confidenceBand: false,
    brackets: false,
    legend: false,
    referenceLines: [],
  };
  const drawn: GraphSettings = { ...none, palette: true, symbolSize: series.symbol, legend: 'corners' };
  switch (plot.kind) {
    case 'xy':
      return {
        ...drawn,
        xAxis: NUMERIC,
        yAxis: NUMERIC,
        errorBars: true,
        errorBarUpOnly: true,
        errorBarCaps: true,
        excludedPoints: true,
        confidenceBand: results.some((r) => r.kind === 'nonlinear_regression'),
        referenceLines: ['x', 'y'],
      };
    case 'survival':
      return { ...drawn, xAxis: NUMERIC, yAxis: NUMERIC, symbolSize: false, referenceLines: ['x', 'y'] };
    case 'roc':
      return { ...drawn, xAxis: NUMERIC, yAxis: NUMERIC, referenceLines: ['x', 'y'] };
    case 'qq':
      return { ...drawn, xAxis: SIGNED, yAxis: NUMERIC, referenceLines: ['x', 'y'] };
    case 'pca_biplot':
      return { ...drawn, xAxis: SIGNED, yAxis: SIGNED, referenceLines: ['x', 'y'] };
    case 'contingency':
      return { ...drawn, xAxis: CATEGORIES, yAxis: NUMERIC, barWidth: true, referenceLines: ['y'] };
    case 'parts_of_whole':
      return { ...drawn, legend: 'moves' };
    case 'column':
    case 'grouped':
    case 'superplot': {
      const nested = table?.kind === 'nested';
      const rep = plot.representation;
      const boxed = rep === 'box_points' || rep === 'violin_points' || rep === 'raincloud';
      return {
        ...drawn,
        xAxis: CATEGORIES,
        yAxis: NUMERIC,
        // A nested graph has a size for the values and one for the experiment means instead.
        symbolSize: series.symbol && !nested,
        barWidth: !nested && series.fill !== null && rep !== 'raincloud',
        errorBars: series.errorBar,
        errorBarUpOnly: series.errorBar && !boxed && rep !== 'bar_only',
        errorBarCaps: series.errorBar && rep !== 'violin_points',
        excludedPoints: true,
        brackets: table?.kind === 'grouped' ? 'added' : 'auto',
        referenceLines: ['y'],
      };
    }
    case 'volcano':
    case 'spectrum':
      return { ...none, xAxis: PLAIN, yAxis: PLAIN, referenceLines: ['x', 'y'] };
    case 'forest': {
      // A log scale is chosen with the forest plot's own settings and marks its ticks itself.
      const log = table && forestData(table, plot.forest)?.logScale;
      return { ...none, xAxis: { ...PLAIN, ticks: !log }, referenceLines: ['x'] };
    }
    case 'raster':
      return { ...none, xAxis: PLAIN, referenceLines: ['x'] };
    default:
      return none;
  }
}
