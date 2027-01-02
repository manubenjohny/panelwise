/**
 * Unified Headless Scientific Plot SceneGraph Builders for Panelwise.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 * Powers Desktop, Web Studio, Headless CLI, and AI MCP from one deterministic engine.
 *
 * Plot coverage:
 * - XY Scatter / Mean±Error + Nonlinear Fit Curves + 95% Confidence Bands + EC50 Callouts
 * - Column & Grouped Plots (DEFAULT = `points_mean_sd`: individual points overlaid on Mean ± SD,
 *   plus `points_mean_sem`, `points_median_iqr`, `bar_points_sd`, `bar_points_sem`, `bar_only`,
 *   `box_points`, `violin_points`, `raincloud`, `before_after`, and `superplot`)
 * - Kaplan-Meier Survival + Aligned Number-at-Risk Table
 * - ROC Diagnostic Curves (w/ Youden J cutoff & DeLong callout)
 * - Correlation Heatmap (diverging color scale + colorbar + r/stars labels)
 * - PCA Scree Plot & PC1/PC2 Score+Loading Biplot
 * - Contingency Grouped Bars, Parts-of-Whole Donut/Bar, and Normal Q–Q Plots
 * - Schema-driven `buildPlotScene(PlotSpec, DataTable, AnalysisResult[])` & `buildLayoutScene(LayoutSpec, Workspace)`
 */

import {
  DEFAULT_COLUMN_REPRESENTATION,
  getEffectiveCellValue,
  getEffectiveNumericValues,
  isCellExcluded,
  type AnalysisResult,
  type AssumptionsAnalysisResult,
  type GroupAssumptionsResult,
  type AxisSpec as SchemaAxisSpec,
  type ColumnRepresentation,
  type ColumnTable,
  type ContingencyTable,
  type CorrelationAnalysisResult,
  type CvdSimulationMode,
  type DataTable,
  type ErrorBarStyle,
  type GroupedTable,
  type LayoutPanel,
  type LayoutSpec,
  type LegendSpec,
  type NestedTable,
  type NonlinearRegressionResult,
  type PaletteId,
  type PartsOfWholeTable,
  type PcaAnalysisResult,
  type PlotAnnotation,
  type PlotSpec,
  type PostHocComparison,
  type ReferenceLineSpec,
  type RocAnalysisResult,
  type SigCurveWorkspace,
  type SignificanceBracketOverride,
  type SubcolumnFormat,
  type SurvivalAnalysisResult,
  type SurvivalTable,
  type TwoSampleTestResult,
  type XYTable,
  type SeriesStyleOverride,
} from '../schema/index.js';
import {
  DEFAULT_TYPOGRAPHY,
  arrayMax,
  arrayMin,
  computeBeeswarmOffsetsMm,
  computeCategoryXLabelLayout,
  computeTitleLayout,
  createAxisMapper,
  estimateBracketTierCount,
  estimateLegendMetricsMm,
  estimateTextWidthMm,
  measuringIn,
  formatExactPValue,
  formatPValueLabel,
  isInsidePlotBox,
  layoutSignificanceBrackets,
  registerPlotClip,
  renderAxesToScene,
  renderLegendToScene,
  topMarginWithLegendMm,
  renderPlotTitleToScene,
  renderSignificanceBracketsToScene,
  type AxisMapper,
  type LegendItem,
  type PlotBoxMm,
  type SceneAxisSpec,
  type SignificanceBracketInput,
  type TypographySpec,
} from './layout.js';
import {
  BUILTIN_JOURNAL_ARTBOARDS,
  composeMultiPanelFigure,
  type MultiPanelPlacement,
} from './multi-panel.js';
import {
  buildSuperPlotScene,
  type SuperPlotCondition,
} from './superplot.js';
import {
  buildSurvivalPlotScene,
  type SurvivalArmRenderData,
  type SurvivalCurveStep,
} from './survival-plot.js';
import {
  PT_TO_MM,
  createEmptySceneDocument,
  createMarkerNode,
  getOrCreateLayer,
  type MarkerShape,
  type PathCommand,
  type SceneDocument,
  type SceneNode,
  type SceneStyle,
} from './types.js';
import { plotResults } from './plot-results.js';
import { tQuantile } from '../math/distributions.js';
import { prismPercentile } from '../stats/columnStatsExtra.js';
import { getEquation } from '../nlreg/equations.js';
import type { TraceSet } from '../schema/trace-types.js';
import { buildTracePlotScene } from './trace-plot.js';
import { heatmapColour } from './heatmap-colour.js';
import { buildTableHeatmapScene } from './table-heatmap.js';
import { buildFigureGraphScene, drawsAsFigureGraph } from './figure-graphs.js';
import { buildCytometryPlotScene } from './cytometry-plot.js';
import type { CytometrySet } from '../schema/cytometry-types.js';
import { referenceLineDash, renderPlotOverlays } from './plot-overlays.js';
import {
  resolveSeriesMarkerStyle,
  seriesLegendMarkerStyle,
  type FilledMarkerDefaults,
  type SeriesSymbolStyle,
} from './marker-style.js';
import {
  BAR_EDGE_PT,
  barWidthMm,
  errorBarWidthMm,
  errorCapHalfMm,
  hasSeriesBarStyle,
  meanLineWidthMm,
  resolveSeriesBarStyle,
  type GraphBarMeasures,
  type SeriesBarStyle,
} from './bar-style.js';
import { buildFigureScene } from './figure-scene.js';
import { drawPlotBaseline } from './plot-baseline.js';
import { seriesLook } from './series-looks.js';
import { PCA_UNGROUPED, graphSeries, hiddenSeriesIds, inSeriesOrder, seriesOnGraph, tableOnGraph, tableSeries } from './series-order.js';
import {
  axisStyleInsets,
  hasCustomAxisLayout,
  normalizePlotAxisStyles,
  renderAtPlotInsets,
} from './plot-insets.js';
import { graphSettings, scaleBarBlockedBy } from './graph-settings.js';
import { maxOfAll, pushAll } from '../math/spread-safe.js';

// ---------------------------------------------------------------------------
// Palette & Color Helpers (Strictly synced to docs/VISUAL_DESIGN_SPEC.md §4)
// ---------------------------------------------------------------------------

const SCENE_PALETTES: Readonly<Record<Exclude<PaletteId, 'custom'>, readonly string[]>> = {
  okabe_ito: ['#000000', '#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7'],
  viridis: ['#440154', '#472D7B', '#3B528B', '#2C728E', '#21918C', '#28AE80', '#5EC962', '#ADDC30', '#FDE725'],
  nature_npg: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000', '#7E6148', '#B09C85'],
  science_aaas: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056', '#808180', '#1B1919'],
  lancet: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6', '#1B1919'],
  prism_classic: [
    '#0000FF', '#FF0000', '#00C000', '#AD07E3', '#FF8000', '#000000', '#94641F', '#000080',
    '#610051', '#A00000', '#056943', '#F2B77C', '#00FF00', '#90BFF9', '#C0C0FF', '#606060',
    '#FFFF00', '#C06000', '#D4D4D4', '#C0C000',
  ],
  tol_bright: ['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB'],
  grayscale: ['#111114', '#52525B', '#8A8A93', '#27272A', '#A1A1AA', '#3F3F46'],
};

const MARKER_SHAPES: readonly MarkerShape[] = [
  'circle',
  'square',
  'triangle',
  'diamond',
  'triangle-down',
  'plus',
  'cross',
];

function parseHexRgb(hex: string): [number, number, number] {
  const c = hex.trim().replace(/^#/, '');
  if (c.length === 3) {
    return [
      Number.parseInt(c[0] + c[0], 16),
      Number.parseInt(c[1] + c[1], 16),
      Number.parseInt(c[2] + c[2], 16),
    ];
  }
  if (c.length >= 6) {
    const r = Number.parseInt(c.slice(0, 2), 16);
    const g = Number.parseInt(c.slice(2, 4), 16);
    const b = Number.parseInt(c.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) return [r, g, b];
  }
  return [17, 17, 20];
}

function toHexRgb(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function applyCvdHex(hex: string, mode?: CvdSimulationMode): string {
  if (!mode || mode === 'none') return hex;
  const [r8, g8, b8] = parseHexRgb(hex);
  const s2l = (c: number) => {
    const x = c / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  const l2s = (x: number) => {
    const cl = Math.max(0, Math.min(1, x));
    return (cl <= 0.0031308 ? 12.92 * cl : 1.055 * Math.pow(cl, 1 / 2.4) - 0.055) * 255;
  };
  const r = s2l(r8);
  const g = s2l(g8);
  const b = s2l(b8);
  let nr = r;
  let ng = g;
  let nb = b;
  if (mode === 'protanopia') {
    nr = 0.152286 * r + 1.052583 * g - 0.204868 * b;
    ng = 0.114503 * r + 0.786281 * g + 0.099216 * b;
    nb = -0.003882 * r - 0.048116 * g + 1.051998 * b;
  } else if (mode === 'deuteranopia') {
    nr = 0.367322 * r + 0.860646 * g - 0.227968 * b;
    ng = 0.280085 * r + 0.672501 * g + 0.047413 * b;
    nb = -0.01182 * r + 0.04294 * g + 0.968881 * b;
  } else if (mode === 'tritanopia') {
    nr = 1.255528 * r - 0.076749 * g - 0.178779 * b;
    ng = -0.078411 * r + 0.930809 * g + 0.147602 * b;
    nb = 0.004733 * r + 0.691367 * g + 0.3039 * b;
  } else if (mode === 'achromatopsia') {
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    nr = lum;
    ng = lum;
    nb = lum;
  }
  return toHexRgb(l2s(nr), l2s(ng), l2s(nb));
}

/** A data set's symbol fill / edge settings, its own colours shown through the colour-blind preview. */
function cvdSymbolStyle(
  style: SeriesSymbolStyle | undefined,
  mode: CvdSimulationMode | undefined,
): SeriesSymbolStyle | undefined {
  if (!style || !mode || mode === 'none' || (!style.symbolFillColor && !style.symbolEdgeColor)) return style;
  return {
    ...style,
    symbolFillColor: style.symbolFillColor ? applyCvdHex(style.symbolFillColor, mode) : undefined,
    symbolEdgeColor: style.symbolEdgeColor ? applyCvdHex(style.symbolEdgeColor, mode) : undefined,
  };
}

/** Dashes of a data set's line (undefined: solid). */
function lineDashOf(style: Pick<SeriesStyleOverride, 'lineStyle'> | undefined): number[] | undefined {
  return style?.lineStyle === 'dashed' ? [1.5, 1.0] : style?.lineStyle === 'dotted' ? [0.4, 0.7] : undefined;
}

/** The style a graph sets for one data set. */
function seriesStyleOf(spec: Partial<PlotSpec> | undefined, seriesId: string): SeriesStyleOverride | undefined {
  return spec?.seriesStyles?.find((st) => st.seriesId === seriesId);
}

/** Its line settings as a legend sample shows them. */
function legendLineStyle(style: SeriesStyleOverride | undefined, mode: CvdSimulationMode | undefined): Pick<LegendItem, 'lineColor' | 'lineWidthMm'> {
  return {
    ...(style?.lineColor ? { lineColor: applyCvdHex(style.lineColor, mode) } : {}),
    ...(style?.lineWidthPt ? { lineWidthMm: style.lineWidthPt * PT_TO_MM } : {}),
  };
}

/** A data set's bar settings and error bar colour, with the same colour-vision preview as its colour. */
function cvdBarStyle(
  style: SeriesStyleOverride | undefined,
  mode: CvdSimulationMode | undefined,
): (SeriesBarStyle & Pick<SeriesStyleOverride, 'errorBarColor'>) | undefined {
  if (!style || !mode || mode === 'none' || (!style.barFillColor && !style.barEdgeColor && !style.errorBarColor)) return style;
  return {
    ...style,
    barFillColor: style.barFillColor ? applyCvdHex(style.barFillColor, mode) : undefined,
    barEdgeColor: style.barEdgeColor ? applyCvdHex(style.barEdgeColor, mode) : undefined,
    errorBarColor: style.errorBarColor ? applyCvdHex(style.errorBarColor, mode) : undefined,
  };
}

/** The legend's square for a graph of bars, filled and outlined like the bar itself. */
function legendBarStyle(style: SeriesBarStyle | undefined, color: string): { swatchStyle: SceneStyle } | undefined {
  if (!hasSeriesBarStyle(style)) return undefined;
  return { swatchStyle: resolveSeriesBarStyle(style, color, { fillOpacity: 1, stroke: color, strokeWidth: BAR_EDGE_PT * PT_TO_MM }) };
}

function resolvePaletteColors(
  paletteId: PaletteId | undefined,
  customColors: readonly string[] | undefined,
  cvd: CvdSimulationMode | undefined,
): string[] {
  const base =
    paletteId === 'custom' && customColors && customColors.length > 0
      ? customColors
      : (SCENE_PALETTES[(paletteId && paletteId !== 'custom' ? paletteId : 'okabe_ito')] ??
          SCENE_PALETTES.okabe_ito);
  return base.map((c) => applyCvdHex(c, cvd));
}

function sampleDivergingHex(v: number): string {
  const t = Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));
  if (t >= 0) {
    return toHexRgb(255 + t * (185 - 255), 255 + t * (28 - 255), 255 + t * (28 - 255));
  }
  const u = -t;
  return toHexRgb(255 + u * (29 - 255), 255 + u * (78 - 255), 255 + u * (216 - 255));
}

function isDarkHex(hex: string): boolean {
  const [r, g, b] = parseHexRgb(hex);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.54;
}

// ---------------------------------------------------------------------------
// Basic Pure Statistical Summary Helpers for Plotting
// ---------------------------------------------------------------------------

interface GroupDistSummary {
  n: number;
  mean: number;
  sd: number;
  sem: number;
  ci95: number;
  median: number;
  q1: number;
  q3: number;
  iqr: number;
  kdeIqr: number;
  whiskerLow: number;
  whiskerHigh: number;
  min: number;
  max: number;
}

/**
 * Linear-interpolation quantile (Hyndman–Fan type 7, R `quantile` default). Used only for the
 * violin's KDE bandwidth, which follows R `bw.nrd0` (IQR by type 7); every quartile that is drawn
 * (box, whiskers, median/IQR bar, IQR error bar) uses Prism's percentiles (`prismPercentile`).
 */
function quantileSortedType7(sorted: readonly number[], p: number): number {
  const n = sorted.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return sorted[0];
  const idx = p * (n - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

/** Two-sided 95% t critical value t_{0.975, n-1} for an n-point sample (0 when n < 2). */
// Replicate counts recur across many thousands of XY rows. Bound storage
// independently of dataset size and retain the exact quantile calculation.
const t975ByCount = new Float64Array(513);
function approxT975(n: number): number {
  if (n < 2) return 0;
  const cacheable = Number.isInteger(n) && n < t975ByCount.length;
  if (cacheable && t975ByCount[n]) return t975ByCount[n];
  const t = tQuantile(0.975, n - 1);
  if (cacheable && Number.isFinite(t)) t975ByCount[n] = t;
  return Number.isFinite(t) ? t : 1.96;
}

/** A summary row's N as a sample size: a whole number, or 0 when missing or fractional. */
export function summaryCount(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Error-bar half-width for a pre-summarized (Mean / error / N) row, converted to the requested
 * interval: SD ↔ SEM via √N, 95% CI = t·SEM. Returns 0 (no bar) when the requested interval
 * cannot be derived: N missing, not a whole number or below 2 for a conversion, or IQR / range,
 * which need the individual values. Never draws the entered error under another name, and never
 * rounds a fractional N (1.6 is a typing or unit error, not a sample size).
 */
export function summaryErrorHalfWidth(
  format: SubcolumnFormat,
  entered: number | null | undefined,
  n: number | null | undefined,
  mode: ErrorBarStyle,
): number {
  if (mode === 'none') return 0;
  if (typeof entered !== 'number' || !Number.isFinite(entered) || entered <= 0) return 0;
  const enteredKind: 'sd' | 'sem' | 'ci95' =
    format === 'mean_sem_n' ? 'sem' : format === 'mean_ci_n' ? 'ci95' : 'sd';
  if (mode === enteredKind) return entered;
  if (mode !== 'sd' && mode !== 'sem' && mode !== 'ci95') return 0;
  const nn = summaryCount(n);
  if (nn < 2) return 0;
  const t = approxT975(nn);
  const sem =
    enteredKind === 'sd' ? entered / Math.sqrt(nn) : enteredKind === 'sem' ? entered : entered / t;
  if (mode === 'sem') return sem;
  if (mode === 'sd') return sem * Math.sqrt(nn);
  return sem * t;
}

function summarizeValues(values: readonly number[]): GroupDistSummary {
  const finite = values.filter(Number.isFinite);
  const n = finite.length;
  if (n === 0) {
    return {
      n: 0,
      mean: Number.NaN,
      sd: 0,
      sem: 0,
      ci95: 0,
      median: Number.NaN,
      q1: Number.NaN,
      q3: Number.NaN,
      iqr: 0,
      kdeIqr: 0,
      whiskerLow: Number.NaN,
      whiskerHigh: Number.NaN,
      min: Number.NaN,
      max: Number.NaN,
    };
  }
  const mean = finite.reduce((a, b) => a + b, 0) / n;
  let ss = 0;
  for (const v of finite) ss += (v - mean) * (v - mean);
  const sd = n > 1 ? Math.sqrt(ss / (n - 1)) : 0;
  const sem = n > 1 ? sd / Math.sqrt(n) : 0;
  const ci95 = sem * approxT975(n);
  const sorted = finite.sort((a, b) => a - b);
  // Quartiles as Prism computes them (type 6), so the graph agrees with Descriptive Statistics.
  const median = prismPercentile(sorted, 0.5);
  const q1 = prismPercentile(sorted, 0.25);
  const q3 = prismPercentile(sorted, 0.75);
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;
  const whiskerLow = sorted.find((v) => v >= lowFence) ?? sorted[0];
  let whiskerHigh = sorted[n - 1];
  for (let i = n - 1; i >= 0; i--) {
    if (sorted[i] <= highFence) {
      whiskerHigh = sorted[i];
      break;
    }
  }
  return {
    n,
    mean,
    sd,
    sem,
    ci95,
    median,
    q1,
    q3,
    iqr,
    kdeIqr: quantileSortedType7(sorted, 0.75) - quantileSortedType7(sorted, 0.25),
    whiskerLow,
    whiskerHigh,
    min: sorted[0],
    max: sorted[n - 1],
  };
}

/** Where an error bar is centred and where its two ends are, in data units. */
export interface ErrorBarExtent {
  center: number;
  low: number;
  high: number;
}

function extentFromSummary(s: GroupDistSummary, mode: ErrorBarStyle): ErrorBarExtent | null {
  if (mode === 'none' || s.n < 2) return null;
  if (mode === 'iqr') return { center: s.median, low: s.q1, high: s.q3 };
  if (mode === 'range') return { center: s.mean, low: s.min, high: s.max };
  const half = mode === 'sem' ? s.sem : mode === 'ci95' ? s.ci95 : s.sd;
  if (!(half > 0)) return null;
  return { center: s.mean, low: s.mean - half, high: s.mean + half };
}

/**
 * Error bar for individual values. SD, SEM and 95% CI (t-based) are symmetric about the mean;
 * the interquartile range runs from the first to the third quartile around the median, and the
 * range from the smallest to the largest value around the mean — neither is centred.
 * Null when there is no bar to draw (no error bars, or fewer than two values).
 */
export function errorBarExtent(values: readonly number[], mode: ErrorBarStyle): ErrorBarExtent | null {
  return extentFromSummary(summarizeValues(values), mode);
}

/**
 * The error bar a column-style graph actually draws. The points/bar styles carry SD or SEM in
 * their id (`points_mean_sd`, `bar_points_sem`…); that names the bar when SD or SEM is chosen,
 * and any other choice (95% CI, IQR, range, none) is drawn as chosen.
 */
export function columnErrorMode(representation: ColumnRepresentation, errorMode: ErrorBarStyle): ErrorBarStyle {
  if (representation === 'points_median_iqr') return 'iqr';
  const named =
    representation === 'points_mean_sem' || representation === 'bar_points_sem'
      ? 'sem'
      : representation === 'points_mean_sd' || representation === 'bar_points_sd'
        ? 'sd'
        : null;
  if (named && (errorMode === 'sd' || errorMode === 'sem')) return named;
  return errorMode;
}

/** The style id that matches a chosen error bar (Points + mean with SEM → `points_mean_sem`). */
export function columnRepresentationForError(
  representation: ColumnRepresentation,
  errorMode: ErrorBarStyle,
): ColumnRepresentation {
  if (errorMode !== 'sd' && errorMode !== 'sem') return representation;
  if (representation === 'points_mean_sd' || representation === 'points_mean_sem') return `points_mean_${errorMode}`;
  if (representation === 'bar_points_sd' || representation === 'bar_points_sem') return `bar_points_${errorMode}`;
  return representation;
}

/** Ends of the error bars a column-style graph draws, so the automatic axis range keeps them whole. */
function columnErrorEnds(
  summary: GroupDistSummary | undefined,
  representation: ColumnRepresentation,
  errorMode: ErrorBarStyle,
  summaryRow?: { mean: number; err: number | null; n: number | null; format: SubcolumnFormat },
): number[] {
  const mode = columnErrorMode(representation, errorMode);
  if (summaryRow) {
    const half = summaryErrorHalfWidth(summaryRow.format, summaryRow.err, summaryRow.n, mode);
    return half > 0 ? [summaryRow.mean - half, summaryRow.mean + half] : [];
  }
  const ext = summary && extentFromSummary(summary, mode);
  return ext ? [ext.low, ext.high] : [];
}

/**
 * Gaussian KDE for smooth violin / raincloud contours (Silverman bandwidth). For a log value axis
 * (`logAxis`) the density is that of the logarithms of the positive values (bandwidth and grid in
 * log units, mapped back to values), which is the shape the data have along such an axis: its tails
 * never reach 0 or below, and data symmetric on the log axis give a symmetric outline.
 */
function computeGaussianKde(
  values: readonly number[],
  s: GroupDistSummary,
  nGrid = 48,
  logAxis = false,
): Array<{ y: number; density: number }> {
  if (logAxis) {
    const logs = values.filter((v) => Number.isFinite(v) && v > 0).map((v) => Math.log(v));
    if (logs.length < 2) return [];
    return computeGaussianKde(logs, summarizeValues(logs), nGrid).map((pt) => ({ y: Math.exp(pt.y), density: pt.density }));
  }
  if (s.n < 2) return [];
  const finite = s.n === values.length ? values : values.filter(Number.isFinite);
  const sigma = s.sd > 1e-12 ? s.sd : Math.max(1e-6, (s.max - s.min) * 0.25);
  // Silverman's rule of thumb as R bw.nrd0, whose IQR is the type-7 IQR.
  const iqr7 = s.kdeIqr;
  const iqrScale = iqr7 > 1e-12 ? iqr7 / 1.34 : sigma;
  const bw = Math.max(1e-6, 0.9 * Math.min(sigma, iqrScale) * Math.pow(finite.length, -0.2));
  const yMin = s.min - bw * 1.4;
  const yMax = s.max + bw * 1.4;
  const inv2BwSq = 1 / (2 * bw * bw);
  const out: Array<{ y: number; density: number }> = [];
  let maxD = 0;
  for (let i = 0; i < nGrid; i++) {
    const y = yMin + (i / (nGrid - 1)) * (yMax - yMin);
    let sum = 0;
    for (const v of finite) {
      const d = y - v;
      sum += Math.exp(-d * d * inv2BwSq);
    }
    const dens = sum / (finite.length * bw * Math.sqrt(2 * Math.PI));
    if (dens > maxD) maxD = dens;
    out.push({ y, density: dens });
  }
  if (maxD > 0) {
    for (const pt of out) pt.density /= maxD;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Schema -> Scene Translation Helpers
// ---------------------------------------------------------------------------

function toSceneAxisSpec(axis?: SchemaAxisSpec, fallbackLabel?: string): SceneAxisSpec {
  if (!axis) return { label: fallbackLabel };
  return {
    label: axis.title || fallbackLabel,
    scale: axis.scale,
    min: axis.min ?? undefined,
    max: axis.max ?? undefined,
    showGrid: axis.showGrid,
    showMinorGrid: axis.showMinorGrid,
    showMinorTicks: axis.showMinorTicks,
    tickFormat: axis.tickFormat,
    tickStep: axis.tickStep ?? undefined,
    reverse: axis.reverse,
    axisBreak: axis.axisBreak
      ? { start: axis.axisBreak.start, end: axis.axisBreak.end, gapMm: axis.axisBreak.gapMm }
      : undefined,
    style: axis.style,
    scaleBar: axis.scaleBar,
    offsetMm: axis.offsetMm,
    // Offset axes are trimmed to their tick range unless the user turned trimming off.
    trimToTicks: axis.trimToTicks ?? ((axis.offsetMm ?? 0) > 0 ? true : undefined),
    crossesAt: axis.crossesAt ?? undefined,
    side: axis.side,
    numbersSide: axis.numbersSide,
    titlePlacement: axis.titlePlacement,
    numbersText: axis.numbersText,
    titleText: axis.titleText,
  };
}

/**
 * Whether the legend has a frame. Survival and nested graphs have always drawn one whatever the
 * setting, so theirs goes only when it was turned off on that graph.
 */
export function legendIsFramed(spec: Pick<PlotSpec, 'kind' | 'representation' | 'legend'>): boolean {
  if (spec.legend.frame) return true;
  const framedByItself = spec.kind === 'survival' || spec.kind === 'superplot' || spec.representation === 'superplot';
  return framedByItself && !spec.legend.frameOff;
}

/** True when ROC, Q–Q and PCA graphs find the legend's corner themselves: the user has not chosen one. */
export function legendCornerIsAutomatic(legend: LegendSpec | undefined): boolean {
  return !legend || (legend.position === 'top_right' && !legend.cornerChosen);
}

function mapLegendPosition(
  pos: LegendSpec['position'] | undefined,
): 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left' | 'right' | 'top' {
  switch (pos) {
    case 'top_left':
      return 'top-left';
    case 'bottom_right':
      return 'bottom-right';
    case 'bottom_left':
      return 'bottom-left';
    case 'outside_right':
      return 'right';
    case 'outside_top':
      return 'top';
    default:
      return 'top-right';
  }
}

/** Graph titles are off unless the user turns them on: published panels rarely carry one. */
function visibleTitle(spec?: Partial<PlotSpec>): string | undefined {
  return spec?.showTitle ? spec.title : undefined;
}

function typographyFromPlotSpec(spec?: Partial<PlotSpec>): TypographySpec {
  const fontSizePt = spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt;
  return {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: spec?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    tickLabelSizePt: spec?.tickLabelSizePt ?? fontSizePt,
    legendSizePt: spec?.legend?.fontSizePt ?? fontSizePt,
    annotationSizePt: fontSizePt,
    // One standard text size: axis titles match the tick labels; the graph title is 1 pt larger. Each can have its own.
    axisTitleSizePt: spec?.axisTitleSizePt ?? fontSizePt,
    titleSizePt: spec?.titleSizePt ?? fontSizePt + 1,
    // Graph-wide symbol size (diameter in pt), used by every graph type that draws symbols.
    markerRadiusMm:
      spec?.symbolSizePt && spec.symbolSizePt > 0
        ? spec.symbolSizePt * 0.5 * PT_TO_MM
        : DEFAULT_TYPOGRAPHY.markerRadiusMm,
  };
}

/** `typo` with one data set's own symbol size (diameter in pt), when it has one. */
function withSymbolSize(typo: TypographySpec, symbolSizePt: number | undefined): TypographySpec {
  return symbolSizePt && symbolSizePt > 0 ? { ...typo, markerRadiusMm: symbolSizePt * 0.5 * PT_TO_MM } : typo;
}

function renderTitle(doc: SceneDocument, title: string | undefined, _box: PlotBoxMm, typo: TypographySpec): void {
  renderPlotTitleToScene(doc, title, typo);
}

function renderReferenceLines(
  doc: SceneDocument,
  refLines: readonly ReferenceLineSpec[] | undefined,
  box: PlotBoxMm,
  xAxis: AxisMapper | null,
  yAxis: AxisMapper,
  typo: TypographySpec,
): void {
  if (!refLines || refLines.length === 0) return;
  const layer = getOrCreateLayer(doc, 'grid');
  const annLayer = getOrCreateLayer(doc, 'annotations');
  const refFontPt = Math.max(6.0, typo.annotationSizePt - 0.5);

  const xRefEntries: Array<{
    rl: ReferenceLineSpec;
    x: number;
    stroke: string;
    strokeWidth: number;
    dash: number[] | undefined;
    roundCaps: boolean;
  }> = [];

  for (const rl of refLines) {
    const stroke = rl.color ?? typo.mutedColor;
    const strokeWidth = (rl.strokeWidthPt ?? 0.6) * PT_TO_MM;
    const { dash, roundCaps } = referenceLineDash(rl, strokeWidth);

    if (rl.axis === 'y') {
      const y = yAxis.toMm(rl.value);
      if (y >= box.y - 0.5 && y <= box.y + box.height + 0.5) {
        layer.nodes.push({
          kind: 'line',
          id: `refline-${rl.id}`,
          x1: box.x,
          y1: y,
          x2: box.x + box.width,
          y2: y,
          stroke,
          strokeWidth,
          strokeDasharray: dash,
          ...(roundCaps ? { strokeLinecap: 'round' as const } : {}),
          dataAttr: { role: 'reference-line', axis: 'y' },
        });
        if (rl.label) {
          annLayer.nodes.push({
            kind: 'text',
            x: box.x + box.width - 1.0,
            y: Math.max(box.y + 2.2, y - 1.0),
            text: rl.label,
            fontFamily: typo.fontFamily,
            fontSizePt: refFontPt,
            fill: stroke,
            textAnchor: 'end',
          });
        }
      }
    } else if (rl.axis === 'x' && xAxis) {
      const x = xAxis.toMm(rl.value);
      if (x >= box.x - 0.5 && x <= box.x + box.width + 0.5) {
        xRefEntries.push({ rl, x, stroke, strokeWidth, dash, roundCaps });
      }
    }
  }

  // Render vertical X-reference lines left-to-right and stagger colliding labels onto lower rows
  xRefEntries.sort((a, b) => a.x - b.x);
  const rowRightEdges: number[] = [];
  const rowStepMm = refFontPt * PT_TO_MM * 1.45;
  for (const entry of xRefEntries) {
    const { rl, x, stroke, strokeWidth, dash, roundCaps } = entry;
    layer.nodes.push({
      kind: 'line',
      id: `refline-${rl.id}`,
      x1: x,
      y1: box.y,
      x2: x,
      y2: box.y + box.height,
      stroke,
      strokeWidth,
      strokeDasharray: dash,
      ...(roundCaps ? { strokeLinecap: 'round' as const } : {}),
      dataAttr: { role: 'reference-line', axis: 'x' },
    });
    if (rl.label) {
      const lblW = estimateTextWidthMm(rl.label, refFontPt);
      let textAnchor: 'start' | 'end' = 'start';
      let lx = x + 1.0;
      let leftEdge = lx;
      let rightEdge = lx + lblW;

      if (rightEdge > box.x + box.width - 0.5 && x - 1.0 - lblW >= box.x + 0.5) {
        textAnchor = 'end';
        lx = x - 1.0;
        leftEdge = lx - lblW;
        rightEdge = lx;
      } else if (rightEdge > box.x + box.width - 0.5) {
        textAnchor = 'end';
        lx = box.x + box.width - 0.5;
        leftEdge = lx - lblW;
        rightEdge = lx;
      }

      let rowIdx = 0;
      while (rowRightEdges[rowIdx] !== undefined && leftEdge < rowRightEdges[rowIdx] + 1.2) {
        rowIdx++;
      }
      rowRightEdges[rowIdx] = Math.max(rowRightEdges[rowIdx] ?? -Infinity, rightEdge);
      const ly = Math.min(box.y + box.height - 1.8, box.y + 3.0 + rowIdx * rowStepMm);

      annLayer.nodes.push({
        kind: 'text',
        x: lx,
        y: ly,
        text: rl.label,
        fontFamily: typo.fontFamily,
        fontSizePt: refFontPt,
        fill: stroke,
        textAnchor,
        dataAttr: { role: 'reference-line-label', axis: 'x' },
      });
    }
  }
}

function renderPlotAnnotations(
  doc: SceneDocument,
  annotations: readonly PlotAnnotation[] | undefined,
  xAxis: AxisMapper | null,
  yAxis: AxisMapper | null,
  typo: TypographySpec,
): void {
  if (!annotations || annotations.length === 0) return;
  const annLayer = getOrCreateLayer(doc, 'annotations');
  for (const ann of annotations) {
    const xMm =
      ann.anchorSpace === 'data' && ann.xData !== undefined && xAxis
        ? xAxis.toMm(ann.xData)
        : ann.xMm;
    const yMm =
      ann.anchorSpace === 'data' && ann.yData !== undefined && yAxis
        ? yAxis.toMm(ann.yData)
        : ann.yMm;
    const fontSizePt = ann.fontSizePt ?? typo.annotationSizePt;
    const fill = ann.color ?? typo.inkColor;

    if ((ann.kind === 'callout' || ann.kind === 'arrow') && ann.targetXMm !== undefined && ann.targetYMm !== undefined) {
      annLayer.nodes.push({
        kind: 'line',
        id: `ann-leader-${ann.id}`,
        x1: xMm,
        y1: yMm,
        x2: ann.targetXMm,
        y2: ann.targetYMm,
        stroke: fill,
        strokeWidth: 0.22,
        dataAttr: { role: 'annotation-leader', annotationId: ann.id },
      });
    }

    if (ann.boxFill || ann.boxStroke) {
      const lines = ann.text.split('\n');
      const maxW = maxOfAll(8, lines.map((l) => estimateTextWidthMm(l, fontSizePt, ann.bold)));
      const lineH = fontSizePt * PT_TO_MM * 1.3;
      const boxH = lines.length * lineH + 2.0;
      annLayer.nodes.push({
        kind: 'rect',
        id: `ann-box-${ann.id}`,
        x: xMm - 1.4,
        y: yMm - fontSizePt * PT_TO_MM - 0.8,
        width: maxW + 2.8,
        height: boxH,
        rx: 0.7,
        fill: ann.boxFill ?? '#FFFFFF',
        fillOpacity: 0.92,
        stroke: ann.boxStroke ?? typo.gridColor,
        strokeWidth: 0.2,
      });
    }

    const lines = ann.text.split('\n');
    const lineH = fontSizePt * PT_TO_MM * 1.3;
    for (let i = 0; i < lines.length; i++) {
      annLayer.nodes.push({
        kind: 'text',
        id: i === 0 ? `ann-${ann.id}` : undefined,
        x: xMm,
        y: yMm + i * lineH,
        text: lines[i],
        fontFamily: typo.fontFamily,
        fontSizePt,
        fontWeight: ann.bold ? 'bold' : 'normal',
        fill,
        textAnchor: 'start',
        dataAttr: { role: 'annotation', annotationId: ann.id },
      });
    }
  }
}

/** A comparison of a linked analysis that a significance bracket can show, with its current P. */
export interface AnalysisBracketComparison {
  groupAId: string;
  groupBId: string;
  /** P shown on the bracket: the multiplicity-adjusted P of a post-test (q for FDR), or the test's P. */
  pValue: number;
  isQValue: boolean;
  significant: boolean;
}

/**
 * Comparisons the linked analyses offer to brackets, by id (`two-A-B` for a two-sample test, the
 * post-test comparison id otherwise). A bracket added "from analysis" keeps only this id and always
 * reads its P from here, so it follows the data; it is not drawn once its comparison is gone.
 */
export function analysisBracketComparisons(
  analyses: readonly AnalysisResult[] | undefined,
): Map<string, AnalysisBracketComparison> {
  const out = new Map<string, AnalysisBracketComparison>();
  for (const res of analyses ?? []) {
    if (res.kind === 'two_sample_test') {
      const two = res as TwoSampleTestResult;
      out.set(`two-${two.groupAId}-${two.groupBId}`, {
        groupAId: two.groupAId,
        groupBId: two.groupBId,
        pValue: two.pValue,
        isQValue: false,
        significant: two.significant,
      });
    } else if (
      res.kind === 'one_way_anova' ||
      res.kind === 'two_way_anova' ||
      res.kind === 'reml_mixed' ||
      res.kind === 'nested_model'
    ) {
      for (const cmp of res.postHoc?.comparisons ?? []) {
        out.set(cmp.id, {
          groupAId: cmp.groupAId,
          groupBId: cmp.groupBId,
          pValue: cmp.adjustedPValue,
          isQValue: cmp.isQValue === true,
          significant: cmp.significant,
        });
      }
    }
  }
  return out;
}

/**
 * What the horizontal error bars of an XY graph show ('SD', 'SEM', '95% CI'), or null when none
 * are drawn: X entered as mean ± error with at least one finite, non-zero error next to an X value.
 * Shared by the graph, the methods text, the figure legend and the source data.
 */
export function xyXErrorBarKind(table: XYTable): 'SD' | 'SEM' | '95% CI' | null {
  if (table.xFormat === 'numbers' || !table.xError) return null;
  for (let r = 0; r < table.xValues.length; r++) {
    const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
    if (typeof xv !== 'number' || !Number.isFinite(xv)) continue;
    const lo = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 1, rowIndex: r });
    const up = table.xFormat === 'mean_ci' ? getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 2, rowIndex: r }) : null;
    const finiteNonZero = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v !== 0;
    if (typeof lo === 'number' && Number.isFinite(lo) && (lo !== 0 || finiteNonZero(up))) {
      return table.xFormat === 'mean_sd' ? 'SD' : table.xFormat === 'mean_sem' ? 'SEM' : '95% CI';
    }
  }
  return null;
}

/** Confidence level in percent for an analysis alpha (0.01 → 99, 0.05 → 95, 0.1 → 90). */
function confidenceLevelPct(alpha: number | undefined): number {
  return typeof alpha === 'number' && alpha > 0 && alpha < 1 ? Number(((1 - alpha) * 100).toPrecision(6)) : 95;
}

function isLogAxisScale(scale: string | undefined): boolean {
  return scale === 'log10' || scale === 'log2' || scale === 'ln';
}

/** "3 values ≤ 0 can't be shown on a log axis" (scene warning; nothing is drawn for them). */
function logAxisWarning(count: number, axis: 'X' | 'Y'): string {
  const what = axis === 'X' ? `with X ≤ 0` : `≤ 0`;
  return `${count} value${count === 1 ? '' : 's'} ${what} can't be shown on a log axis`;
}

function addSceneWarnings(doc: SceneDocument, warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  doc.metadata = { ...doc.metadata, warnings: [...(doc.metadata?.warnings ?? []), ...warnings] };
}

/** Room in data units above the tallest value for brackets over these spans; undefined without any. */
function bracketHeadroom(
  spans: ReadonlyArray<{ left: number; right: number }>,
  span: number,
  box: PlotBoxMm,
  typo: TypographySpec,
): number | undefined {
  const tiers = estimateBracketTierCount(spans);
  if (tiers === 0) return undefined;
  const neededMm = 2.4 + (tiers - 1) * 4.2 + typo.annotationSizePt * PT_TO_MM + 1.4;
  const frac = Math.min(0.56, Math.max(0.22, neededMm / Math.max(14, box.height)));
  return span * (frac / Math.max(0.35, 1 - frac));
}

/** Collision-free significance brackets between groups placed at `xMm`, above the tallest group they span. */
function drawGroupBrackets(
  doc: SceneDocument,
  brackets: ReturnType<typeof collectAutoBracketsFromAnalyses>,
  xMm: ReadonlyMap<string, number>,
  topMm: ReadonlyMap<string, number>,
  box: PlotBoxMm,
  typo: TypographySpec,
): void {
  const inputs: SignificanceBracketInput[] = [];
  for (const b of brackets) {
    const x1 = xMm.get(b.groupAId);
    const x2 = xMm.get(b.groupBId);
    if (x1 === undefined || x2 === undefined) continue;
    const loX = Math.min(x1, x2);
    const hiX = Math.max(x1, x2);
    let topY = box.y + box.height;
    for (const [gid, gx] of xMm) {
      if (gx >= loX - 0.5 && gx <= hiX + 0.5) topY = Math.min(topY, topMm.get(gid) ?? topY);
    }
    inputs.push({
      id: b.id,
      x1Mm: x1,
      x2Mm: x2,
      dataTopYMm: topY,
      pValue: b.pValue,
      isQValue: b.isQValue,
      label: b.label,
      labelStyle: b.labelStyle,
      overrideYMm: b.overrideYMm,
      overrideLabelOffsetXMm: b.overrideLabelOffsetXMm,
      tipLengthMm: b.tipLengthMm,
    });
  }
  if (inputs.length === 0) return;
  renderSignificanceBracketsToScene(doc, layoutSignificanceBrackets(inputs, { minTopYMm: box.y + 1.2 }), typo);
}

function collectAutoBracketsFromAnalyses(
  analyses: readonly AnalysisResult[] | undefined,
  overrides: readonly SignificanceBracketOverride[] | undefined,
  autoBrackets: boolean,
  defaultBracketLabelMode: 'stars' | 'exact_p' | 'both' = 'exact_p',
): Array<{
  id: string;
  groupAId: string;
  groupBId: string;
  pValue?: number;
  isQValue?: boolean;
  label?: string;
  labelStyle: 'stars' | 'exact' | 'exact_p' | 'both';
  overrideYMm?: number;
  overrideLabelOffsetXMm?: number;
  tipLengthMm?: number;
}> {
  const out: Array<{
    id: string;
    groupAId: string;
    groupBId: string;
    pValue?: number;
    isQValue?: boolean;
    label?: string;
    labelStyle: 'stars' | 'exact' | 'exact_p' | 'both';
    overrideYMm?: number;
    overrideLabelOffsetXMm?: number;
    tipLengthMm?: number;
  }> = [];
  const live = analysisBracketComparisons(analyses);

  const overrideMap = new Map<string, SignificanceBracketOverride>();
  for (const ov of overrides ?? []) {
    overrideMap.set(ov.comparisonId ?? ov.id, ov);
  }

  const seenIds = new Set<string>();

  if (autoBrackets && analyses) {
    const pushPostHoc = (comparisons: readonly PostHocComparison[] | undefined) => {
      for (const cmp of comparisons ?? []) {
        const ov = overrideMap.get(cmp.id);
        if (ov && !ov.visible) continue;
        if (!ov && !cmp.significant) continue;
        seenIds.add(cmp.id);
        const mode = ov?.labelMode ?? defaultBracketLabelMode;
        out.push({
          id: ov?.id ?? cmp.id,
          groupAId: cmp.groupAId,
          groupBId: cmp.groupBId,
          // Always the analysis's current P (a P stored with the bracket would go stale).
          pValue: cmp.adjustedPValue,
          isQValue: cmp.isQValue === true,
          label: mode === 'custom' ? ov?.customLabel : undefined,
          labelStyle: mode === 'custom' ? 'exact' : mode,
          overrideYMm: ov?.yMmOffset,
          overrideLabelOffsetXMm: ov?.xShiftMm,
          tipLengthMm: ov?.tipHeightMm,
        });
      }
    };

    for (const res of analyses) {
      if (res.kind === 'two_sample_test') {
        const two = res as TwoSampleTestResult;
        const id = `two-${two.groupAId}-${two.groupBId}`;
        const ov = overrideMap.get(id);
        if (ov && !ov.visible) continue;
        seenIds.add(id);
        const mode = ov?.labelMode ?? defaultBracketLabelMode;
        out.push({
          id: ov?.id ?? id,
          groupAId: two.groupAId,
          groupBId: two.groupBId,
          pValue: two.pValue,
          label: mode === 'custom' ? ov?.customLabel : undefined,
          labelStyle: mode === 'custom' ? 'exact' : mode,
          overrideYMm: ov?.yMmOffset,
          overrideLabelOffsetXMm: ov?.xShiftMm,
          tipLengthMm: ov?.tipHeightMm,
        });
      } else if (
        res.kind === 'one_way_anova' ||
        res.kind === 'two_way_anova' ||
        res.kind === 'reml_mixed' ||
        res.kind === 'nested_model'
      ) {
        pushPostHoc(res.postHoc?.comparisons);
      }
    }
  }

  // Add explicit user-authored brackets not already matched to an analysis comparison
  for (const ov of overrides ?? []) {
    if (!ov.visible) continue;
    const key = ov.comparisonId ?? ov.id;
    if (seenIds.has(key)) continue;
    const mode = ov.labelMode;
    // A bracket added from an analysis shows that analysis's current P, and is not drawn once the
    // comparison no longer exists (analysis deleted or changed): never a stale number. Only a
    // bracket without a comparison keeps the P typed for it.
    const linked = ov.comparisonId ? live.get(ov.comparisonId) : undefined;
    if (ov.comparisonId && !linked) continue;
    out.push({
      id: ov.id,
      groupAId: ov.groupAId,
      groupBId: ov.groupBId,
      pValue: linked ? linked.pValue : ov.pValue,
      isQValue: linked?.isQValue,
      label: mode === 'custom' ? ov.customLabel : undefined,
      labelStyle: mode === 'custom' ? 'exact' : mode,
      overrideYMm: ov.yMmOffset,
      overrideLabelOffsetXMm: ov.xShiftMm,
      tipLengthMm: ov.tipHeightMm,
    });
  }

  return out;
}

// ---------------------------------------------------------------------------
// 1. XY Plot + Nonlinear Fit Curves + Confidence Bands + EC50 Callouts
// ---------------------------------------------------------------------------

export interface XyPlotRenderInput {
  table: XYTable;
  spec?: Partial<PlotSpec>;
  fits?: readonly NonlinearRegressionResult[];
  showEc50Callout?: boolean;
  typography?: Partial<TypographySpec>;
}

export function buildXyPlotScene(input: XyPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const table = input.table;
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);
  const errorMode: ErrorBarStyle = spec?.errorBar ?? 'sd';
  const showBands = spec?.showConfidenceBands !== false;
  const showExcluded = spec?.showExcludedPoints !== false;
  // Older figures without `xy` options: error bars 'none' meant "plot every replicate".
  const xyPoints = spec?.xy?.points ?? (errorMode === 'none' ? 'each' : 'mean');
  const connectAll = spec?.xy?.connect === true;

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: {
      title: spec?.title ?? table.name,
      journalPreset: spec?.journalPreset,
      paletteId: spec?.palette ?? 'okabe_ito',
    },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  // A hidden data set is left out everywhere: points, error bars, fitted curve, bands, EC50 guide,
  // legend entry and the automatic axis range.
  const hiddenSeries = new Set(
    table.series
      .filter((s) => spec?.seriesStyles?.find((st) => st.seriesId === s.id)?.visible === false)
      .map((s) => s.id),
  );
  const fits = (input.fits ?? []).map((nl) => ({ ...nl, fits: nl.fits.filter((f) => !hiddenSeries.has(f.seriesId)) }));

  // Horizontal error bars entered with X (X as mean ± SD / SEM / CI): lower and upper half-widths.
  const xErrorAt = (r: number): { lo: number; hi: number } | null => {
    if (table.xFormat === 'numbers' || !table.xError) return null;
    const lo = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 1, rowIndex: r });
    if (typeof lo !== 'number' || !Number.isFinite(lo)) return null;
    const up = table.xFormat === 'mean_ci' ? getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 2, rowIndex: r }) : null;
    const hi = typeof up === 'number' && Number.isFinite(up) ? Math.abs(up) : Math.abs(lo);
    return Math.abs(lo) > 0 || hi > 0 ? { lo: Math.abs(lo), hi } : null;
  };

  // Collect domain bounds across data points and fitted curves
  const xVals: number[] = [];
  const yVals: number[] = [];
  const allRowX: number[] = [];

  for (let r = 0; r < table.xValues.length; r++) {
    const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
    if (typeof xv === 'number' && Number.isFinite(xv)) {
      allRowX.push(xv);
      const yCountBefore = yVals.length;
      for (const s of table.series) {
        if (hiddenSeries.has(s.id)) continue;
        if (table.subcolumnFormat === 'replicates') {
          const rowY: number[] = [];
          for (let sc = 0; sc < s.subcolumns.length; sc++) {
            const yv = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: sc, rowIndex: r });
            if (typeof yv === 'number' && Number.isFinite(yv)) {
              yVals.push(yv);
              rowY.push(yv);
            }
          }
          // Keep the whole error bar inside the axis (a 95% CI with few replicates reaches far beyond them).
          if (xyPoints !== 'each') {
            const ext = errorBarExtent(rowY, errorMode);
            if (ext) yVals.push(ext.low, ext.high);
          }
        } else {
          const mean = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 0, rowIndex: r });
          const err = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 1, rowIndex: r });
          const nObs = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 2, rowIndex: r });
          if (typeof mean === 'number' && Number.isFinite(mean)) {
            yVals.push(mean);
            const half = summaryErrorHalfWidth(
              table.subcolumnFormat,
              typeof err === 'number' ? err : null,
              typeof nObs === 'number' ? nObs : null,
              errorMode,
            );
            if (half > 0) yVals.push(mean - half, mean + half);
          }
        }
      }
      // X range: rows with a visible point (and their horizontal error bars).
      if (yVals.length > yCountBefore) {
        xVals.push(xv);
        const xe = xErrorAt(r);
        if (xe) xVals.push(xv - xe.lo, xv + xe.hi);
      }
    }
  }
  // No visible Y yet (e.g. only X typed): range the X axis on the X column.
  if (xVals.length === 0) for (const xv of allRowX) xVals.push(xv);

  for (const nl of fits) {
    for (const fit of nl.fits) {
      for (const pt of fit.curvePoints) {
        if (Number.isFinite(pt.x)) xVals.push(pt.x);
        if (Number.isFinite(pt.y)) yVals.push(pt.y);
        if (pt.ciLower !== undefined && Number.isFinite(pt.ciLower)) yVals.push(pt.ciLower);
        if (pt.ciUpper !== undefined && Number.isFinite(pt.ciUpper)) yVals.push(pt.ciUpper);
      }
    }
  }

  // A log axis is ranged from the positive values only (a zero vehicle control or a negative value
  // has no position on it) and gets no linear padding (which would push its minimum to ≤ 0).
  const xLog = isLogAxisScale(spec?.xAxis?.scale);
  const yLog = isLogAxisScale(spec?.yAxis?.scale);
  const xRangeVals = xLog ? xVals.filter((v) => v > 0) : xVals;
  const yRangeVals = yLog ? yVals.filter((v) => v > 0) : yVals;
  // Running min / max (a spread of 150 000 values overflows the call stack).
  const xMin = xRangeVals.length > 0 ? arrayMin(xRangeVals) : xLog ? 1 : 0;
  const xMax = xRangeVals.length > 0 ? arrayMax(xRangeVals) : 10;
  const yMin = yRangeVals.length > 0 ? arrayMin(yRangeVals) : yLog ? 1 : 0;
  const yMax = yRangeVals.length > 0 ? arrayMax(yRangeVals) : 100;
  const ySpan = Number.isFinite(yMax - yMin) ? yMax - yMin : 0;
  const xSpan = Number.isFinite(xMax - xMin) ? xMax - xMin : 0;
  const yPad = yLog ? 0 : Math.max(1e-6, ySpan * 0.08);
  const xPad = xLog ? 0 : Math.max(1e-6, xSpan * 0.05);
  const xMinPadded = xLog ? xMin : xMin >= 0 ? Math.max(0, xMin - xPad) : xMin - xPad;
  const yMinPadded = yLog ? yMin : yMin >= 0 ? Math.max(0, yMin - yPad) : yMin - yPad;
  // Values that cannot be placed on a log axis are not drawn; the graph says how many.
  let hiddenXNonPositive = 0;
  let hiddenYNonPositive = 0;
  const drawableX = (v: number) => !(xLog && v <= 0);
  const drawableY = (v: number) => !(yLog && v <= 0);

  // Pre-build legend metadata so outside_right margins expand dynamically to prevent right clipping
  const legendItems: LegendItem[] = [];
  for (let si = 0; si < table.series.length; si++) {
    const s = table.series[si];
    const override = spec?.seriesStyles?.find((st) => st.seriesId === s.id);
    if (override?.visible === false) continue;
    const color = applyCvdHex(override?.color ?? s.color ?? palette[si % palette.length], spec?.cvdSimulation);
    const shape = override?.symbol ?? MARKER_SHAPES[si % MARKER_SHAPES.length];
    const hasFit = fits.some((nl) => nl.fits.some((f) => f.seriesId === s.id && f.curvePoints.length > 1));
    // A per-series line style keeps its old rule (no line under a fitted curve); the graph-wide
    // "Connect points" option is explicit, so it draws even when a curve is fitted.
    const hasConnectLine = override?.lineStyle ? !hasFit && override.lineStyle !== 'none' : connectAll;
    const dash = lineDashOf(override);
    const markerStyle = seriesLegendMarkerStyle(cvdSymbolStyle(override, spec?.cvdSimulation), color);
    legendItems.push({
      label: override?.label ?? s.name,
      color,
      swatch: (hasFit && override?.lineStyle !== 'none') || hasConnectLine ? 'line-circle' : 'circle',
      markerShape: shape,
      dashArray: dash,
      ...legendLineStyle(override, spec?.cvdSimulation),
      ...(markerStyle ? { markerStyle } : {}),
    });
  }

  const legendOutsideRight =
    spec?.legend?.visible !== false &&
    spec?.legend?.position === 'outside_right' &&
    legendItems.length > 0;
  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const marginLeft = (spec?.yAxis?.title || table.yTitle) ? 16.0 : 12.0;
  const estLegW = legendOutsideRight
    ? estimateLegendMetricsMm(legendItems, typo.legendSizePt).widthMm
    : 0;
  const minPlotW = Math.min(22, widthMm * 0.4);
  const maxMarginRight = Math.max(14, widthMm - marginLeft - minPlotW);
  const marginRight = legendOutsideRight
    ? Math.min(maxMarginRight, Math.max(18, estLegW + 4.0))
    : 5.0;
  const marginTop = topMarginWithLegendMm(titleLayout, spec?.legend?.visible !== false && spec?.legend?.position === 'outside_top' ? legendItems : null, typo, widthMm, heightMm);
  const marginBottom = (spec?.xAxis?.title || table.xTitle) ? 14.0 : 10.0;

  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(20, widthMm - marginLeft - marginRight),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };

  const xAxisSpec = toSceneAxisSpec(spec?.xAxis, table.xTitle ? (table.xUnits ? `${table.xTitle} (${table.xUnits})` : table.xTitle) : 'X');
  const yAxisSpec = toSceneAxisSpec(spec?.yAxis, table.yTitle ? (table.yUnits ? `${table.yTitle} (${table.yUnits})` : table.yTitle) : 'Y');

  const xAxis = createAxisMapper(xMinPadded, xMax + xPad, box.x, box.x + box.width, xAxisSpec, 5);
  const yAxis = createAxisMapper(yMinPadded, yMax + yPad, box.y + box.height, box.y, yAxisSpec, 5);
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: xAxis.scale, ticks: xAxis.ticks, reverse: xAxisSpec.reverse },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks, reverse: yAxisSpec.reverse },
  };

  renderAxesToScene(doc, box, xAxis, yAxis, xAxisSpec, yAxisSpec, typo);
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, xAxis, yAxis, typo);
  renderPlotOverlays(doc, spec, box, { xToMm: xAxis.toMm, yToMm: yAxis.toMm }, typo);

  // Lines, curves, bands and error bars are clipped to the plot area. Data points are not: a point
  // is drawn whole when its centre is inside the frame (a point at the axis minimum keeps its left
  // half) and left out, with its error bars, when it is outside.
  const clipId = registerPlotClip(doc, 'xy-plot-clip', {
    x: box.x,
    y: box.y - 0.5,
    width: box.width + 0.5,
    height: box.height + 1.0,
  });
  const inFrame = (xMm: number, yMm: number) => isInsidePlotBox(box, xMm, yMm);
  // Error bars belong to points inside the frame, so they are cut only where they run past its top
  // or bottom: the cap of a point on the left or right edge of the frame stays whole. (A horizontal
  // error bar is shortened to the frame where it is built.)
  const errorClipId = registerPlotClip(doc, 'xy-error-clip', {
    x: box.x - 20,
    y: box.y - 0.5,
    width: box.width + 40,
    height: box.height + 1.0,
  });

  const bandLayer = getOrCreateLayer(doc, 'confidence-bands');
  const curveLayer = getOrCreateLayer(doc, 'fit-curves');
  const errorLayer = getOrCreateLayer(doc, 'error-bars');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');
  const annLayer = getOrCreateLayer(doc, 'annotations');

  const seriesColorMap = new Map<string, string>();
  const seriesShapeMap = new Map<string, MarkerShape>();

  // Horizontal (X) error bar through a drawn point, stem and caps styled like the vertical bars.
  // An end past the plot area (or ≤ 0 on a log X axis) is cut at the axis and loses its cap.
  const errorW = errorBarWidthMm(spec);
  const up = spec?.errorBarDirection === 'up';
  const xLowEdgeMm = xAxis.toMm(xAxis.domainMin);
  const xHighEdgeMm = xAxis.toMm(xAxis.domainMax);
  const pushXErrorBar = (xv: number, pyMm: number, err: { lo: number; hi: number }, color: string, seriesId: string, capHalfH: number) => {
    const left = xv - err.lo;
    const right = xv + err.hi;
    const rawL = drawableX(left) ? xAxis.toMm(left) : xLowEdgeMm + (xLowEdgeMm - xHighEdgeMm);
    const rawR = xAxis.toMm(right);
    const lo = box.x;
    const hi = box.x + box.width;
    const inside = (v: number) => v >= lo - 1e-6 && v <= hi + 1e-6;
    const l = Math.min(hi, Math.max(lo, rawL));
    const r = Math.min(hi, Math.max(lo, rawR));
    const sw = errorW;
    if (Math.abs(r - l) > 1e-9) {
      errorLayer.nodes.push({ kind: 'line', x1: l, y1: pyMm, x2: r, y2: pyMm, stroke: color, strokeWidth: sw, clipId: errorClipId, dataAttr: { role: 'x-error-bar', seriesId } });
    }
    if (inside(rawL) && err.lo > 0 && capHalfH > 0) {
      errorLayer.nodes.push({ kind: 'line', x1: rawL, y1: pyMm - capHalfH, x2: rawL, y2: pyMm + capHalfH, stroke: color, strokeWidth: sw, clipId: errorClipId });
    }
    if (inside(rawR) && err.hi > 0 && capHalfH > 0) {
      errorLayer.nodes.push({ kind: 'line', x1: rawR, y1: pyMm - capHalfH, x2: rawR, y2: pyMm + capHalfH, stroke: color, strokeWidth: sw, clipId: errorClipId });
    }
  };

  for (let si = 0; si < table.series.length; si++) {
    const s = table.series[si];
    const override = spec?.seriesStyles?.find((st) => st.seriesId === s.id);
    if (override?.visible === false) continue;

    const color = applyCvdHex(override?.color ?? s.color ?? palette[si % palette.length], spec?.cvdSimulation);
    const shape = override?.symbol ?? MARKER_SHAPES[si % MARKER_SHAPES.length];
    const radiusMm = override?.symbolSizePt ? override.symbolSizePt * 0.5 * PT_TO_MM : typo.markerRadiusMm;
    seriesColorMap.set(s.id, color);
    seriesShapeMap.set(s.id, shape);
    // Open / filled symbols and their fill & edge colours (unchanged styles when the data set sets none).
    const symbolStyle = cvdSymbolStyle(override, spec?.cvdSimulation);
    const errorColor = cvdBarStyle(override, spec?.cvdSimulation)?.errorBarColor || color;
    const markerStyle = (defaults: FilledMarkerDefaults, edgeOpacity?: number) =>
      resolveSeriesMarkerStyle(symbolStyle, color, defaults, { edgeOpacity });

    const hasFit = fits.some((nl) => nl.fits.some((f) => f.seriesId === s.id && f.curvePoints.length > 1));
    // A per-series line style keeps its old rule (no line under a fitted curve); the graph-wide
    // "Connect points" option is explicit, so it draws even when a curve is fitted.
    const hasConnectLine = override?.lineStyle ? !hasFit && override.lineStyle !== 'none' : connectAll;
    const tracePts: Array<{ x: number; y: number }> = [];

    for (let r = 0; r < table.xValues.length; r++) {
      const xv = getEffectiveCellValue(table, { columnId: '__x__', subcolumnIndex: 0, rowIndex: r });
      if (typeof xv !== 'number' || !Number.isFinite(xv)) continue;
      const px = xAxis.toMm(xv);
      const xErr = xErrorAt(r);
      const xCapHalfH = errorCapHalfMm(spec, Math.max(0.8, radiusMm * 1.15));

      if (table.subcolumnFormat === 'replicates') {
        const includedY: number[] = [];
        const excludedY: number[] = [];
        for (let sc = 0; sc < s.subcolumns.length; sc++) {
          const raw = s.subcolumns[sc]?.[r];
          if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
          if (isCellExcluded(table, { columnId: s.id, subcolumnIndex: sc, rowIndex: r })) {
            excludedY.push(raw);
          } else {
            includedY.push(raw);
          }
        }

        // A row whose X has no place on a log X axis is not drawn at all.
        if (!drawableX(xv)) {
          hiddenXNonPositive += includedY.length;
          continue;
        }

        // Draw excluded points as muted hollow crosses
        if (showExcluded) {
          for (const ey of excludedY) {
            if (!drawableY(ey)) continue;
            const eyMm = yAxis.toMm(ey);
            if (!inFrame(px, eyMm)) continue;
            pointsLayer.nodes.push(
              createMarkerNode('cross', px, eyMm, radiusMm * 0.95, {
                stroke: typo.mutedColor,
                strokeWidth: 0.22,
                strokeOpacity: 0.7,
                dataAttr: { role: 'excluded-point', seriesId: s.id },
              }),
            );
          }
        }

        if (includedY.length === 0) continue;

        const showMean = includedY.length > 1 && xyPoints !== 'each';
        const showEach = !showMean || xyPoints === 'mean_and_each';
        if (showEach) {
          // With a mean marker on top, replicates are drawn smaller and lighter (Prism-style).
          const behindMean = showMean;
          if (hasConnectLine && !showMean) {
            const sumVal = includedY.reduce((a, b) => a + b, 0) / includedY.length;
            tracePts.push({ x: xv, y: sumVal });
          }
          for (const iy of includedY) {
            if (!drawableY(iy)) {
              hiddenYNonPositive += 1;
              continue;
            }
            const iyMm = yAxis.toMm(iy);
            // Outside a typed axis range: neither the point nor its error bar is drawn.
            if (!inFrame(px, iyMm)) continue;
            if (xErr && !showMean) pushXErrorBar(xv, iyMm, xErr, errorColor, s.id, xCapHalfH);
            pointsLayer.nodes.push(
              createMarkerNode(shape, px, iyMm, behindMean ? radiusMm * 0.7 : radiusMm, {
                ...markerStyle(
                  {
                    fillOpacity: behindMean ? 0.35 : (override?.fillOpacity ?? 0.85),
                    stroke: behindMean ? undefined : '#FFFFFF',
                    strokeWidth: behindMean ? 0 : 0.16,
                  },
                  behindMean ? 0.5 : undefined,
                ),
                dataAttr: { role: behindMean ? 'replicate-point' : 'data-point', seriesId: s.id },
              }),
            );
          }
        }
        if (showMean) {
          const sum = summarizeValues(includedY);
          const ext = extentFromSummary(sum, errorMode);
          const centerY = errorMode === 'iqr' ? sum.median : sum.mean;
          if (hasConnectLine) tracePts.push({ x: xv, y: centerY });
          const py = yAxis.toMm(centerY);
          const capW = errorCapHalfMm(spec, Math.max(0.8, radiusMm * 1.15));
          // A mean ≤ 0 has no place on a log Y axis: neither it nor its error bar is drawn. The
          // same goes for a mean outside a typed axis range.
          const centerOnAxis = drawableY(centerY);
          if (!centerOnAxis && !showEach) hiddenYNonPositive += 1;
          const centerDrawable = centerOnAxis && inFrame(px, py);

          if (xErr && centerDrawable) pushXErrorBar(xv, py, xErr, errorColor, s.id, xCapHalfH);
          if (ext && centerDrawable) {
            const topY = yAxis.toMm(ext.high);
            const botY = up ? py : yAxis.toMm(ext.low);
            errorLayer.nodes.push({ kind: 'line', x1: px, y1: topY, x2: px, y2: botY, stroke: errorColor, strokeWidth: errorW, clipId: errorClipId, dataAttr: { role: 'error-bar', seriesId: s.id } });
            if (capW > 0) {
              for (const y of up ? [topY] : [topY, botY]) {
                errorLayer.nodes.push({ kind: 'line', x1: px - capW, y1: y, x2: px + capW, y2: y, stroke: errorColor, strokeWidth: errorW, clipId: errorClipId });
              }
            }
          }

          if (centerDrawable) pointsLayer.nodes.push(
            createMarkerNode(shape, px, py, radiusMm, {
              ...markerStyle({ fillOpacity: override?.fillOpacity ?? 0.9, stroke: '#FFFFFF', strokeWidth: 0.18 }),
              dataAttr: { role: 'data-point', seriesId: s.id },
            }),
          );
        }
      } else {
        // Pre-summarized Mean / Error / N subcolumns (error converted to the requested interval)
        const mean = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 0, rowIndex: r });
        const err = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 1, rowIndex: r });
        const nObs = getEffectiveCellValue(table, { columnId: s.id, subcolumnIndex: 2, rowIndex: r });
        if (typeof mean !== 'number' || !Number.isFinite(mean)) continue;
        if (!drawableX(xv)) {
          hiddenXNonPositive += 1;
          continue;
        }
        if (!drawableY(mean)) {
          hiddenYNonPositive += 1;
          continue;
        }
        if (hasConnectLine) tracePts.push({ x: xv, y: mean });
        const py = yAxis.toMm(mean);
        // Outside a typed axis range: neither the point nor its error bars are drawn.
        if (!inFrame(px, py)) continue;
        if (xErr) pushXErrorBar(xv, py, xErr, errorColor, s.id, xCapHalfH);
        const half = summaryErrorHalfWidth(
          table.subcolumnFormat,
          typeof err === 'number' ? err : null,
          typeof nObs === 'number' ? nObs : null,
          errorMode,
        );
        if (half > 0) {
          const topY = yAxis.toMm(mean + half);
          const botY = up ? py : yAxis.toMm(mean - half);
          const capW = errorCapHalfMm(spec, Math.max(0.8, radiusMm * 1.15));
          errorLayer.nodes.push({ kind: 'line', x1: px, y1: topY, x2: px, y2: botY, stroke: errorColor, strokeWidth: errorW, clipId: errorClipId, dataAttr: { role: 'error-bar', seriesId: s.id } });
          if (capW > 0) {
            for (const y of up ? [topY] : [topY, botY]) {
              errorLayer.nodes.push({ kind: 'line', x1: px - capW, y1: y, x2: px + capW, y2: y, stroke: errorColor, strokeWidth: errorW, clipId: errorClipId });
            }
          }
        }
        pointsLayer.nodes.push(
          createMarkerNode(shape, px, py, radiusMm, {
            ...markerStyle({ fillOpacity: override?.fillOpacity ?? 0.9, stroke: '#FFFFFF', strokeWidth: 0.18 }),
            dataAttr: { role: 'data-point', seriesId: s.id },
          }),
        );
      }
    }

    // Emit sorted (x, meanY) connecting trace polyline for unfitted XY series (e.g. TapeStation / Seahorse OCR)
    const drawnTracePts = tracePts.filter((pt) => drawableX(pt.x) && drawableY(pt.y));
    if (hasConnectLine && drawnTracePts.length >= 2) {
      drawnTracePts.sort((a, b) => a.x - b.x);
      const lineW = override?.lineWidthPt ? override.lineWidthPt * PT_TO_MM : typo.dataLineWidthMm;
      const dash = lineDashOf(override);
      curveLayer.nodes.push({
        kind: 'polyline',
        id: `xy-trace-${s.id}`,
        points: drawnTracePts.map((pt) => [xAxis.toMm(pt.x), yAxis.toMm(pt.y)] as const),
        fill: 'none',
        stroke: override?.lineColor ? applyCvdHex(override.lineColor, spec?.cvdSimulation) : color,
        strokeWidth: lineW,
        strokeLinejoin: 'round',
        strokeLinecap: 'round',
        strokeDasharray: dash,
        clipId,
        dataAttr: { role: 'xy-trace', seriesId: s.id },
      });
    }
  }

  // Render nonlinear regression curves, 95% confidence bands & EC50/IC50 callout nodes
  for (const nl of fits) {
    for (let fi = 0; fi < nl.fits.length; fi++) {
      const fit = nl.fits[fi];
      if (fit.curvePoints.length < 2) continue;
      const override = seriesStyleOf(spec, fit.seriesId);
      if (override?.lineStyle === 'none') continue;
      const color = override?.lineColor
        ? applyCvdHex(override.lineColor, spec?.cvdSimulation)
        : (seriesColorMap.get(fit.seriesId) ?? palette[fi % palette.length]);
      const lineW = override?.lineWidthPt ? override.lineWidthPt * PT_TO_MM : typo.dataLineWidthMm;
      const dash = lineDashOf(override);

      // Translucent 95% confidence band (14% opacity per VISUAL_DESIGN_SPEC §3)
      if (showBands && fit.curvePoints.some((p) => p.ciLower !== undefined && p.ciUpper !== undefined)) {
        const upper: Array<[number, number]> = [];
        const lower: Array<[number, number]> = [];
        for (const p of fit.curvePoints) {
          if (!Number.isFinite(p.x) || !drawableX(p.x)) continue;
          const hi = p.ciUpper ?? p.y;
          const lo = p.ciLower ?? p.y;
          if (!Number.isFinite(hi) || !Number.isFinite(lo)) continue;
          upper.push([xAxis.toMm(p.x), yAxis.toMm(hi)]);
          lower.push([xAxis.toMm(p.x), yAxis.toMm(lo)]);
        }
        if (upper.length >= 2) {
          bandLayer.nodes.push({
            kind: 'polygon',
            points: [...upper, ...lower.reverse()],
            fill: color,
            fillOpacity: 0.14,
            stroke: 'none',
            clipId,
            dataAttr: { role: 'confidence-band', seriesId: fit.seriesId },
          });
        }
      }

      // Smooth curve polyline (round joins per VISUAL_DESIGN_SPEC §3)
      const curvePts: Array<[number, number]> = [];
      for (const p of fit.curvePoints) {
        if (Number.isFinite(p.x) && Number.isFinite(p.y) && drawableX(p.x) && drawableY(p.y)) {
          curvePts.push([xAxis.toMm(p.x), yAxis.toMm(p.y)]);
        }
      }
      if (curvePts.length >= 2) {
        curveLayer.nodes.push({
          kind: 'polyline',
          id: `fit-curve-${fit.seriesId}`,
          points: curvePts,
          fill: 'none',
          stroke: color,
          strokeWidth: lineW,
          strokeLinejoin: 'round',
          strokeLinecap: 'round',
          strokeDasharray: dash,
          clipId,
          dataAttr: { role: 'fit-curve', seriesId: fit.seriesId, equation: nl.equationId },
        });
      }

      // Finite EC50 / IC50 dashed 2/2 pt guide + 4.5 pt open node (only for symmetric log/linear dose-response)
      if (
        input.showEc50Callout !== false &&
        (nl.equationId.includes('4pl') || nl.equationId.includes('3pl'))
      ) {
        const ecParam = fit.parameters.find((p) =>
          /^(log)?(ec50|ic50)$/i.test(p.name),
        );
        const topParam = fit.parameters.find((p) => p.name.toLowerCase() === 'top');
        const botParam = fit.parameters.find((p) => p.name.toLowerCase() === 'bottom');
        if (ecParam && Number.isFinite(ecParam.value) && ecParam.ciStatus !== 'unbounded') {
          const ecX = ecParam.value;
          // The node sits ON the fitted curve at the EC50: the model evaluated there (50 for the
          // normalized-response models, (Top + Bottom)/2 for 4PL/3PL with Top and Bottom).
          const eq = getEquation(nl.equationId);
          const eqParams = eq?.parameters.map((q) => fit.parameters.find((r) => r.name === q.name)?.value);
          const onCurve =
            eq && eqParams && eqParams.every((v) => typeof v === 'number' && Number.isFinite(v))
              ? eq.evaluate(ecX, Float64Array.from(eqParams as number[]))
              : Number.NaN;
          const midYVal = Number.isFinite(onCurve)
            ? onCurve
            : topParam && botParam
              ? (topParam.value + botParam.value) / 2
              : Number.NaN;
          const exMm = xAxis.toMm(ecX);
          const eyMm = yAxis.toMm(midYVal);
          const ecDrawable =
            Number.isFinite(midYVal) && !(xLog && ecX <= 0) && !(yLog && midYVal <= 0);
          if (ecDrawable && exMm >= box.x && exMm <= box.x + box.width && eyMm >= box.y && eyMm <= box.y + box.height) {
            const guideDash = [2 * PT_TO_MM, 2 * PT_TO_MM];
            // Guides run to the axes: the X axis may be along the top, the Y axis on the right.
            const guideXAxisY = spec?.xAxis?.side === 'top' ? box.y : box.y + box.height;
            const guideYAxisX = spec?.yAxis?.side === 'right' ? box.x + box.width : box.x;
            curveLayer.nodes.push(
              {
                kind: 'line',
                x1: exMm,
                y1: eyMm,
                x2: exMm,
                y2: guideXAxisY,
                stroke: color,
                strokeWidth: 0.5 * PT_TO_MM,
                strokeDasharray: guideDash,
                strokeOpacity: 0.65,
                clipId,
              },
              {
                kind: 'line',
                x1: guideYAxisX,
                y1: eyMm,
                x2: exMm,
                y2: eyMm,
                stroke: color,
                strokeWidth: 0.5 * PT_TO_MM,
                strokeDasharray: guideDash,
                strokeOpacity: 0.65,
                clipId,
              },
            );
            pointsLayer.nodes.push({
              kind: 'circle',
              cx: exMm,
              cy: eyMm,
              r: 2.25 * PT_TO_MM, // 4.5 pt diameter open node
              fill: '#FFFFFF',
              stroke: color,
              strokeWidth: 0.9 * PT_TO_MM,
              dataAttr: { role: 'ec50-node', seriesId: fit.seriesId },
            });
          }
        }
      }
    }
  }

  // Legend
  if (spec?.legend?.visible !== false && legendItems.length > 0) {
    renderLegendToScene(doc, legendItems, box, typo, {
      position: mapLegendPosition(spec?.legend?.position),
      overrideXMm: spec?.legend?.offsetMm?.x,
      overrideYMm: spec?.legend?.offsetMm?.y,
      frame: spec?.legend?.frame ?? false,
      maxWidthMm: legendOutsideRight ? Math.max(12, marginRight - 3.0) : undefined,
    });
  }

  renderPlotAnnotations(doc, spec?.annotations, xAxis, yAxis, typo);
  addSceneWarnings(doc, [
    ...(hiddenXNonPositive > 0 ? [logAxisWarning(hiddenXNonPositive, 'X')] : []),
    ...(hiddenYNonPositive > 0 ? [logAxisWarning(hiddenYNonPositive, 'Y')] : []),
  ]);
  return doc;
}

// ---------------------------------------------------------------------------
// 2. Column Plot (DEFAULT = `points_mean_sd` — Individual Points + Mean ± SD)
// ---------------------------------------------------------------------------

export interface ColumnPlotRenderInput {
  table: ColumnTable;
  spec?: Partial<PlotSpec>;
  analyses?: readonly AnalysisResult[];
  typography?: Partial<TypographySpec>;
}

/**
 * Clip a polygon to the horizontal band yTop ≤ y ≤ yBottom (mm), Sutherland–Hodgman: a violin
 * reaching past the axis is cut flat at the axis, with the width it has there.
 */
function clipPolygonToBandY(points: ReadonlyArray<readonly [number, number]>, yTop: number, yBottom: number): Array<[number, number]> {
  const clipEdge = (pts: Array<[number, number]>, inside: (y: number) => boolean, yEdge: number) => {
    const out: Array<[number, number]> = [];
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!;
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const curIn = inside(cur[1]);
      const prevIn = inside(prev[1]);
      if (curIn !== prevIn) {
        const t = (yEdge - prev[1]) / (cur[1] - prev[1]);
        out.push([prev[0] + t * (cur[0] - prev[0]), yEdge]);
      }
      if (curIn) out.push(cur);
    }
    return out;
  };
  let pts: Array<[number, number]> = points.map((p) => [p[0], p[1]]);
  pts = clipEdge(pts, (y) => y >= yTop, yTop);
  if (pts.length > 0) pts = clipEdge(pts, (y) => y <= yBottom, yBottom);
  return pts;
}

/**
 * Cut a line to the horizontal band yTop ≤ y ≤ yBottom (mm): the parts inside, each ending on
 * the band's edge where the line leaves it. A line wholly inside comes back as it is.
 */
function clipPolylineToBandY(points: ReadonlyArray<readonly [number, number]>, yTop: number, yBottom: number): Array<Array<[number, number]>> {
  const tol = 1e-6;
  const inside = (y: number) => y >= yTop - tol && y <= yBottom + tol;
  if (points.every((p) => inside(p[1]))) return [points.map((p) => [p[0], p[1]])];
  const runs: Array<Array<[number, number]>> = [];
  let run: Array<[number, number]> = [];
  const close = () => {
    if (run.length >= 2) runs.push(run);
    run = [];
  };
  for (let i = 0; i + 1 < points.length; i++) {
    const [x0, y0] = points[i]!;
    const [x1, y1] = points[i + 1]!;
    // The part of this segment inside the band, as t from 0 (its start) to 1 (its end).
    let t0 = 0;
    let t1 = 1;
    if (y1 !== y0) {
      const ta = (yTop - y0) / (y1 - y0);
      const tb = (yBottom - y0) / (y1 - y0);
      t0 = Math.max(0, Math.min(ta, tb));
      t1 = Math.min(1, Math.max(ta, tb));
    } else if (!inside(y0)) {
      t1 = -1;
    }
    if (t1 - t0 <= 1e-12) {
      close();
      continue;
    }
    const at = (t: number): [number, number] => [x0 + t * (x1 - x0), y0 + t * (y1 - y0)];
    if (t0 > 0) close();
    if (run.length === 0) run.push(t0 > 0 ? at(t0) : [x0, y0]);
    run.push(t1 < 1 ? at(t1) : [x1, y1]);
    if (t1 < 1) close();
  }
  close();
  return runs;
}

/** Draw one vertical distribution group at `centerX` according to `representation`. */
function renderDistributionGroup(
  doc: SceneDocument,
  centerX: number,
  slotW: number,
  values: readonly number[],
  excludedValues: readonly number[],
  color: string,
  shape: MarkerShape,
  representation: ColumnRepresentation,
  errorMode: ErrorBarStyle,
  yAxis: AxisMapper,
  box: PlotBoxMm,
  typo: TypographySpec,
  meta: {
    groupId: string;
    groupLabel: string;
    showExcluded: boolean;
    summary?: GroupDistSummary;
    /** Entered summary data for this group (Mean / error / N tables); `values` then holds just the mean. */
    summaryRow?: { mean: number; err: number | null; n: number | null; format: SubcolumnFormat };
    /** The data set's open / filled symbol, fill and edge settings (colours already CVD-mapped). */
    symbolStyle?: SeriesSymbolStyle;
    /** Its bar, box or violin and error bar colour (colours already CVD-mapped). */
    barStyle?: SeriesBarStyle & Pick<SeriesStyleOverride, 'errorBarColor'>;
    /** The graph's bar width and error bar measures. */
    measures?: GraphBarMeasures;
  },
): { topYMm: number; hiddenNonPositive: number } {
  const bandLayer = getOrCreateLayer(doc, 'confidence-bands');
  const errorLayer = getOrCreateLayer(doc, 'error-bars');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');

  const s = meta.summary ?? summarizeValues(values);
  let topYMm = box.y + box.height;

  // Everything stays inside the plot area (column graphs have no clip path): an error bar or
  // whisker reaching past the axis is cut at the axis and loses its cap, the violin is cut flat,
  // a point outside the axis range is not drawn, and on a log axis values ≤ 0 (which have no
  // position on it) are not drawn.
  const yLog = yAxis.scale !== 'linear';
  const plotTop = box.y;
  const plotBottom = box.y + box.height;
  const insideY = (yMm: number) => yMm >= plotTop - 1e-6 && yMm <= plotBottom + 1e-6;
  const clampY = (yMm: number) => Math.min(plotBottom, Math.max(plotTop, yMm));
  const drawableVal = (v: number) => Number.isFinite(v) && !(yLog && v <= 0);
  let hiddenNonPositive = 0;
  const errorColor = meta.barStyle?.errorBarColor || typo.inkColor;
  const pushErrorBar = (
    x: number,
    yEndA: number,
    yEndB: number,
    autoCapHalfW: number,
    autoStrokeWidth: number,
    opts: { capA?: boolean; capB?: boolean; dataAttr?: Record<string, string> } = {},
  ) => {
    const capHalfW = errorCapHalfMm(meta.measures, autoCapHalfW);
    const strokeWidth = errorBarWidthMm(meta.measures, autoStrokeWidth);
    const a = clampY(yEndA);
    const b = clampY(yEndB);
    if (Math.abs(a - b) > 1e-9) {
      errorLayer.nodes.push({ kind: 'line', x1: x, y1: a, x2: x, y2: b, stroke: errorColor, strokeWidth, ...(opts.dataAttr ? { dataAttr: opts.dataAttr } : {}) });
    }
    if (opts.capA !== false && capHalfW > 0 && insideY(yEndA)) {
      errorLayer.nodes.push({ kind: 'line', x1: x - capHalfW, y1: yEndA, x2: x + capHalfW, y2: yEndA, stroke: errorColor, strokeWidth });
    }
    if (opts.capB !== false && capHalfW > 0 && insideY(yEndB)) {
      errorLayer.nodes.push({ kind: 'line', x1: x - capHalfW, y1: yEndB, x2: x + capHalfW, y2: yEndB, stroke: errorColor, strokeWidth });
    }
  };

  const baselineVal = yAxis.domainMin <= 0 && yAxis.domainMax >= 0 ? 0 : yAxis.domainMin;
  const baselineY = yAxis.toMm(baselineVal);
  const pointR = typo.markerRadiusMm;
  const swarmHalfW = Math.min(slotW * 0.18, 5.5);

  // Error bar ends. Entered summary data (Mean / error / N) uses the entered error, converted with N.
  const extentFor = (mode: ErrorBarStyle): ErrorBarExtent | null => {
    const row = meta.summaryRow;
    if (row) {
      const half = summaryErrorHalfWidth(row.format, row.err, row.n, mode);
      return half > 0 ? { center: row.mean, low: row.mean - half, high: row.mean + half } : null;
    }
    return extentFromSummary(s, mode);
  };

  // Effective error mode based on representation shorthand
  const effError: ErrorBarStyle = columnErrorMode(representation, errorMode);

  // 1. Bars (`bar_points_sd`, `bar_points_sem`, `bar_only`)
  if (
    (representation === 'bar_points_sd' ||
      representation === 'bar_points_sem' ||
      representation === 'bar_only') &&
    s.n > 0
  ) {
    const barW = barWidthMm(meta.measures, slotW, Math.min(slotW * 0.56, 12.0));
    // A bar shown with the interquartile range is drawn to the median, like its error bar's centre.
    const barVal = effError === 'iqr' && !meta.summaryRow ? s.median : s.mean;
    if (drawableVal(barVal)) {
      const meanY = clampY(yAxis.toMm(barVal));
      const rectTop = Math.min(meanY, baselineY);
      const rectH = Math.abs(baselineY - meanY);
      if (rectTop < topYMm) topYMm = rectTop;

      bandLayer.nodes.push({
        kind: 'rect',
        x: centerX - barW / 2,
        y: rectTop,
        width: barW,
        height: rectH,
        ...resolveSeriesBarStyle(meta.barStyle, color, {
          fillOpacity: representation === 'bar_only' ? 0.85 : 0.25,
          stroke: color,
          strokeWidth: BAR_EDGE_PT * PT_TO_MM,
        }),
        dataAttr: { role: 'bar', groupId: meta.groupId },
      });

      const ext = extentFor(effError);
      if (ext) {
        const eTop = yAxis.toMm(ext.high);
        const eBot = yAxis.toMm(ext.low);
        const capW = Math.min(barW * 0.3, 2.2);
        // Without data points only one half shows, unless the graph says otherwise: the half that
        // points away from the baseline, so it is never hidden inside the bar. A bar that hangs
        // below a baseline inside the plot (a negative mean under 0) shows the lower half.
        const up = (meta.measures?.errorBarDirection ?? (representation === 'bar_only' ? 'up' : 'both')) === 'up';
        const hangsBelow = barVal < baselineVal && baselineVal > yAxis.domainMin;
        const outerEnd = up && hangsBelow ? eBot : eTop;
        const topEnd = up ? Math.min(clampY(outerEnd), meanY) : clampY(eTop);
        if (topEnd < topYMm) topYMm = topEnd;
        pushErrorBar(centerX, outerEnd, up ? meanY : eBot, capW, 0.75 * PT_TO_MM, {
          capB: !up,
          dataAttr: { role: 'error-bar', groupId: meta.groupId },
        });
      }
    }
  }

  // 2. Violin / Raincloud KDE density polygon
  if ((representation === 'violin_points' || representation === 'raincloud') && s.n >= 2) {
    const kde = computeGaussianKde(values, s, 44, yLog);
    if (kde.length >= 2) {
      const autoHalfW = Math.min(slotW * 0.36, 6.8);
      const maxHalfW = representation === 'raincloud' ? autoHalfW : barWidthMm(meta.measures, slotW, autoHalfW * 2) / 2;
      const pts: Array<[number, number]> = [];
      if (representation === 'raincloud') {
        // Half-violin on left side of centerX
        for (const pt of kde) {
          pts.push([centerX - 0.6 - pt.density * maxHalfW, yAxis.toMm(pt.y)]);
        }
        for (let i = kde.length - 1; i >= 0; i--) {
          pts.push([centerX - 0.6, yAxis.toMm(kde[i].y)]);
        }
      } else {
        for (const pt of kde) {
          pts.push([centerX + pt.density * maxHalfW, yAxis.toMm(pt.y)]);
        }
        for (let i = kde.length - 1; i >= 0; i--) {
          pts.push([centerX - kde[i].density * maxHalfW, yAxis.toMm(kde[i].y)]);
        }
      }
      const clipped = clipPolygonToBandY(pts, plotTop, plotBottom);
      for (const [, py] of clipped) if (py < topYMm) topYMm = py;
      if (clipped.length >= 3) {
        bandLayer.nodes.push({
          kind: 'polygon',
          points: clipped,
          ...resolveSeriesBarStyle(meta.barStyle, color, { fillOpacity: 0.24, stroke: color, strokeWidth: 0.65 * PT_TO_MM }),
          dataAttr: { role: representation === 'raincloud' ? 'raincloud-kde' : 'violin', groupId: meta.groupId },
        });
      }
    }
  }

  // 3. Box & Whisker (`box_points` or compact center box for `raincloud`)
  if ((representation === 'box_points' || representation === 'raincloud') && s.n > 0) {
    const boxW =
      representation === 'raincloud'
        ? Math.min(slotW * 0.14, 2.2)
        : barWidthMm(meta.measures, slotW, Math.min(slotW * 0.44, 8.5));
    const yQ1 = yAxis.toMm(s.q1);
    const yQ3 = yAxis.toMm(s.q3);
    const yMed = yAxis.toMm(s.median);
    const yWhiskHi = yAxis.toMm(s.whiskerHigh);
    const yWhiskLo = yAxis.toMm(s.whiskerLow);
    const capW = boxW * 0.45;
    if (clampY(yWhiskHi) < topYMm) topYMm = clampY(yWhiskHi);

    const boxTop = clampY(Math.min(yQ3, yQ1));
    const boxBottom = clampY(Math.max(yQ3, yQ1));
    pushErrorBar(centerX, yWhiskHi, yQ3, capW, 0.7 * PT_TO_MM, { capB: false });
    pushErrorBar(centerX, yQ1, yWhiskLo, capW, 0.7 * PT_TO_MM, { capA: false });
    if (insideY(Math.min(yQ3, yQ1)) || insideY(Math.max(yQ3, yQ1)) || boxBottom > boxTop) {
      errorLayer.nodes.push({
        kind: 'rect',
        x: centerX - boxW / 2,
        y: boxTop,
        width: boxW,
        height: Math.max(0.3, boxBottom - boxTop),
        ...resolveSeriesBarStyle(meta.barStyle, color, { fillOpacity: 0.22, stroke: typo.inkColor, strokeWidth: BAR_EDGE_PT * PT_TO_MM }),
      });
    }
    if (insideY(yMed) && drawableVal(s.median)) {
      errorLayer.nodes.push({
        kind: 'line',
        x1: centerX - boxW / 2,
        y1: yMed,
        x2: centerX + boxW / 2,
        y2: yMed,
        stroke: meta.barStyle?.barEdgeColor || typo.inkColor,
        strokeWidth: 1.15 * PT_TO_MM,
      });
    }
  }

  // 4. Default Mean ± SD / SEM / Median ± IQR crossbar + error stem behind points
  if (
    (representation === 'points_mean_sd' ||
      representation === 'points_mean_sem' ||
      representation === 'points_median_iqr' ||
      representation === 'violin_points') &&
    s.n > 0
  ) {
    const centerVal =
      representation === 'points_median_iqr' || representation === 'violin_points' || (effError === 'iqr' && !meta.summaryRow)
        ? s.median
        : s.mean;
    const meanY = yAxis.toMm(centerVal);
    const onlyUp = meta.measures?.errorBarDirection === 'up';
    const meanHalfW = Math.min(slotW * 0.25, 5.0 * PT_TO_MM * 2); // 10 pt rule per VISUAL_DESIGN_SPEC §3
    const capHalfW = Math.min(meanHalfW * 0.6, 3.0 * PT_TO_MM); // 6 pt cap per VISUAL_DESIGN_SPEC §3
    // A centre ≤ 0 on a log axis (or beyond a manual axis range) is not drawn, nor is its bar.
    const centerShown = drawableVal(centerVal) && insideY(meanY);
    if (centerShown && meanY < topYMm) topYMm = meanY;

    if (centerShown) {
      errorLayer.nodes.push({
        kind: 'line',
        x1: centerX - meanHalfW,
        y1: meanY,
        x2: centerX + meanHalfW,
        y2: meanY,
        stroke: errorColor,
        strokeWidth: meanLineWidthMm(meta.measures),
        strokeLinecap: 'butt',
        dataAttr: { role: 'summary-center', groupId: meta.groupId },
      });
    }

    if (representation === 'points_median_iqr' && s.n > 1) {
      const yQ3 = yAxis.toMm(s.q3);
      const yQ1 = yAxis.toMm(s.q1);
      if (clampY(yQ3) < topYMm) topYMm = clampY(yQ3);
      pushErrorBar(centerX, yQ3, onlyUp ? meanY : yQ1, capHalfW, 0.75 * PT_TO_MM, { capB: !onlyUp });
    } else if (representation !== 'violin_points' && drawableVal(centerVal)) {
      const ext = extentFor(effError);
      if (ext) {
        const yTop = yAxis.toMm(ext.high);
        const yBot = yAxis.toMm(ext.low);
        if (clampY(yTop) < topYMm) topYMm = clampY(yTop);
        pushErrorBar(centerX, yTop, onlyUp ? meanY : yBot, capHalfW, 0.75 * PT_TO_MM, { capB: !onlyUp, dataAttr: { role: 'error-bar', groupId: meta.groupId } });
      }
    }
  }

  // 5. Individual Data Points (rendered for ALL styles except `bar_only`!)
  if (representation !== 'bar_only') {
    const finite = values.filter(Number.isFinite);
    const onAxis = finite.filter(drawableVal);
    hiddenNonPositive += finite.length - onAxis.length;
    // A point outside a typed axis range is not drawn (it would stand over the title or the group names).
    const yMms = onAxis.map((v) => yAxis.toMm(v)).filter(insideY);
    const offsets =
      representation === 'before_after'
        ? yMms.map(() => 0)
        : computeBeeswarmOffsetsMm(yMms, pointR, representation === 'raincloud' ? swarmHalfW * 0.65 : swarmHalfW);
    const xBase = representation === 'raincloud' ? centerX + Math.min(slotW * 0.16, 2.4) : centerX;

    for (let i = 0; i < yMms.length; i++) {
      const px = xBase + offsets[i];
      const py = yMms[i];
      if (py < topYMm) topYMm = py;
      pointsLayer.nodes.push(
        createMarkerNode(shape, px, py, pointR, {
          ...resolveSeriesMarkerStyle(meta.symbolStyle, color, { fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.14 }),
          dataAttr: { role: 'data-point', groupId: meta.groupId },
        }),
      );
    }
  }

  // 6. Non-destructively excluded observations rendered as muted crosses
  if (meta.showExcluded && excludedValues.length > 0) {
    for (const ev of excludedValues) {
      if (!drawableVal(ev)) continue;
      const py = yAxis.toMm(ev);
      if (!insideY(py)) continue;
      if (py < topYMm) topYMm = py;
      pointsLayer.nodes.push(
        createMarkerNode('cross', centerX, py, pointR * 0.9, {
          stroke: typo.mutedColor,
          strokeWidth: 0.22,
          strokeOpacity: 0.68,
          dataAttr: { role: 'excluded-point', groupId: meta.groupId },
        }),
      );
    }
  }

  return { topYMm, hiddenNonPositive };
}

export function buildColumnPlotScene(input: ColumnPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const table = input.table;
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);
  // DEFAULT MUST BE `points_mean_sd` (individual points overlaid on Mean ± SD)
  const representation: ColumnRepresentation = spec?.representation ?? DEFAULT_COLUMN_REPRESENTATION;
  const errorMode: ErrorBarStyle = spec?.errorBar ?? 'sd';
  const showExcluded = spec?.showExcludedPoints !== false;

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: {
      title: spec?.title ?? table.name,
      journalPreset: spec?.journalPreset,
      paletteId: spec?.palette ?? 'okabe_ito',
    },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  // Extract active & excluded values per column
  const groupData = table.columns.map((col, idx) => {
    const active: number[] = [];
    const excluded: number[] = [];
    for (let r = 0; r < col.values.length; r++) {
      const raw = col.values[r];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      if (isCellExcluded(table, { columnId: col.id, subcolumnIndex: 0, rowIndex: r })) {
        excluded.push(raw);
      } else {
        active.push(raw);
      }
    }
    const ov = spec?.seriesStyles?.find((s) => s.seriesId === col.id);
    return {
      id: col.id,
      label: ov?.label ?? col.name,
      values: active,
      summary: summarizeValues(active),
      excluded,
      color: applyCvdHex(ov?.color ?? col.color ?? palette[idx % palette.length], spec?.cvdSimulation),
      shape: ov?.symbol ?? MARKER_SHAPES[idx % MARKER_SHAPES.length],
      symbolSizePt: ov?.symbolSizePt,
      symbolStyle: cvdSymbolStyle(ov, spec?.cvdSimulation),
      barStyle: cvdBarStyle(ov, spec?.cvdSimulation),
    };
  });

  const allVals: number[] = [];
  for (const g of groupData) {
    for (const v of g.values) allVals.push(v);
    if (showExcluded) for (const v of g.excluded) allVals.push(v);
    if (g.values.length > 1) {
      const s = g.summary;
      allVals.push(s.mean + s.sd, s.mean - s.sd);
      pushAll(allVals, columnErrorEnds(s, representation, errorMode));
    }
  }
  // A log axis is ranged from the positive values only (values ≤ 0 are not drawn on it).
  const yLog = isLogAxisScale(spec?.yAxis?.scale);
  const rangeVals = yLog ? allVals.filter((v) => v > 0) : allVals;
  const rawMin = rangeVals.length > 0 ? arrayMin(rangeVals) : yLog ? 1 : 0;
  const rawMax = rangeVals.length > 0 ? arrayMax(rangeVals) : 10;
  const span = Number.isFinite(rawMax - rawMin) ? Math.max(1e-6, rawMax - rawMin) : 1;

  const autoBracketList = collectAutoBracketsFromAnalyses(
    input.analyses,
    spec?.brackets,
    spec?.autoBrackets !== false,
    spec?.defaultBracketLabelMode ?? 'exact_p',
  );

  const yAxisSpec = toSceneAxisSpec(spec?.yAxis, table.yTitle ? (table.yUnits ? `${table.yTitle} (${table.yUnits})` : table.yTitle) : 'Value');
  const includeZero =
    !yLog &&
    (representation === 'bar_points_sd' ||
      representation === 'bar_points_sem' ||
      representation === 'bar_only');

  const colLegendItems: LegendItem[] = groupData.map((g): LegendItem => {
    const markerStyle = seriesLegendMarkerStyle(g.symbolStyle, g.color);
    return {
      label: g.label,
      color: g.color,
      swatch: representation.startsWith('bar') ? 'square' : 'circle',
      markerShape: g.shape,
      ...(markerStyle ? { markerStyle } : {}),
      ...(representation.startsWith('bar') ? legendBarStyle(g.barStyle, g.color) : undefined),
    };
  });
  const legendOutsideRight =
    Boolean(spec?.legend?.visible) &&
    spec?.legend?.position === 'outside_right' &&
    groupData.length > 1;
  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const baseMarginLeft = yAxisSpec.label ? 15.5 : 11.5;
  const estLegW = legendOutsideRight
    ? estimateLegendMetricsMm(colLegendItems, typo.legendSizePt).widthMm
    : 0;
  const minPlotW = Math.min(22, widthMm * 0.4);
  const maxMarginRight = Math.max(14, widthMm - baseMarginLeft - minPlotW);
  const marginRight = legendOutsideRight
    ? Math.min(maxMarginRight, Math.max(18, estLegW + 4.0))
    : 4.5;

  const approxPlotW = Math.max(20, widthMm - baseMarginLeft - marginRight);
  const catLayout = computeCategoryXLabelLayout(
    groupData.map((g) => g.label),
    approxPlotW,
    typo.tickLabelSizePt,
    heightMm,
  );
  const marginLeft = Math.min(widthMm * 0.36, baseMarginLeft + catLayout.extraLeftMm);
  const marginTop = topMarginWithLegendMm(titleLayout, spec?.legend?.visible && spec?.legend?.position === 'outside_top' && groupData.length > 1 ? colLegendItems : null, typo, widthMm, heightMm);
  const marginBottom = (spec?.xAxis?.title ? 14.0 : 10.0) + catLayout.extraBottomMm;

  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(20, widthMm - marginLeft - marginRight),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };

  const nGroups = Math.max(1, groupData.length);
  const slotW = box.width / nGroups;
  const xCats = groupData.map((g, idx) => ({
    id: g.id,
    label: g.label,
    xMm: box.x + (idx + 0.5) * slotW,
  }));

  // Compute physical-mm headroom required for stacked significance brackets so upper tiers never collapse
  const catXById = new Map(xCats.map((c) => [c.id, c.xMm]));
  const bracketSpans = autoBracketList
    .filter((b) => catXById.has(b.groupAId) && catXById.has(b.groupBId))
    .map((b) => ({ left: catXById.get(b.groupAId)!, right: catXById.get(b.groupBId)! }));
  const extraAboveMax = bracketHeadroom(bracketSpans, span, box, typo) ?? span * 0.08;
  const yMinPadded = yLog
    ? rawMin
    : rawMin >= 0
      ? Math.max(0, rawMin - (includeZero ? 0 : span * 0.05))
      : rawMin - (includeZero ? 0 : span * 0.05);

  const yAxis = createAxisMapper(
    yMinPadded,
    rawMax + extraAboveMax,
    box.y + box.height,
    box.y,
    { includeZero, ...yAxisSpec },
    5,
  );
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks, reverse: yAxisSpec.reverse },
  };

  renderAxesToScene(
    doc,
    box,
    null,
    yAxis,
    toSceneAxisSpec(spec?.xAxis),
    yAxisSpec,
    typo,
    {
      xCategories: xCats,
      rotateXLabelsDeg: catLayout.rotateDeg,
      xTickFontSizePt: catLayout.tickFontSizePt,
    },
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, null, yAxis, typo);

  const groupTopMap = new Map<string, number>();
  const groupXMap = new Map<string, number>();
  let hiddenNonPositive = 0;
  doc.metadata.seriesSlots = groupData.map((g, i) => ({
    seriesId: g.id,
    cluster: 0,
    xMm: xCats[i]!.xMm - slotW / 2,
    widthMm: slotW,
  }));

  for (let i = 0; i < groupData.length; i++) {
    const g = groupData[i];
    const cx = xCats[i].xMm;
    groupXMap.set(g.id, cx);
    const { topYMm, hiddenNonPositive: hiddenHere } = renderDistributionGroup(
      doc,
      cx,
      slotW,
      g.values,
      g.excluded,
      g.color,
      g.shape,
      representation,
      errorMode,
      yAxis,
      box,
      withSymbolSize(typo, g.symbolSizePt),
      { groupId: g.id, groupLabel: g.label, showExcluded, summary: g.summary, symbolStyle: g.symbolStyle, barStyle: g.barStyle, measures: spec },
    );
    groupTopMap.set(g.id, topYMm);
    hiddenNonPositive += hiddenHere;
  }
  if (hiddenNonPositive > 0) addSceneWarnings(doc, [logAxisWarning(hiddenNonPositive, 'Y')]);

  // Paired before-after connecting lines (0.5 pt gray lines per VISUAL_DESIGN_SPEC §3)
  if ((representation === 'before_after' || table.matchedRows) && groupData.length >= 2) {
    const fitLayer = getOrCreateLayer(doc, 'fit-curves');
    const maxRows = maxOfAll(table.columns.map((c) => c.values.length));
    for (let r = 0; r < maxRows; r++) {
      const pts: Array<[number, number]> = [];
      for (let c = 0; c < table.columns.length; c++) {
        const v = getEffectiveCellValue(table, {
          columnId: table.columns[c].id,
          subcolumnIndex: 0,
          rowIndex: r,
        });
        if (typeof v === 'number' && Number.isFinite(v) && !(yLog && v <= 0)) {
          pts.push([xCats[c].xMm, yAxis.toMm(v)]);
        }
      }
      // A line to a value outside a typed axis range is cut at the frame, like its point is left out.
      for (const run of pts.length >= 2 ? clipPolylineToBandY(pts, box.y, box.y + box.height) : []) {
        fitLayer.nodes.push({
          kind: 'polyline',
          points: run,
          fill: 'none',
          stroke: typo.mutedColor,
          strokeWidth: 0.5 * PT_TO_MM,
          strokeOpacity: 0.55,
          dataAttr: { role: 'paired-line', rowIndex: String(r) },
        });
      }
    }
  }

  drawGroupBrackets(doc, autoBracketList, groupXMap, groupTopMap, box, typo);

  if (spec?.legend?.visible && groupData.length > 1) {
    renderLegendToScene(doc, colLegendItems, box, typo, {
      position: mapLegendPosition(spec.legend.position),
      overrideXMm: spec.legend.offsetMm?.x,
      overrideYMm: spec.legend.offsetMm?.y,
      frame: spec.legend.frame ?? false,
      maxWidthMm: legendOutsideRight ? Math.max(12, marginRight - 3.0) : undefined,
    });
  }

  renderPlotAnnotations(doc, spec?.annotations, null, yAxis, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 3. Grouped 2-Way Plot (DEFAULT = `points_mean_sd`)
// ---------------------------------------------------------------------------

export interface GroupedPlotRenderInput {
  table: GroupedTable;
  spec?: Partial<PlotSpec>;
  analyses?: readonly AnalysisResult[];
  typography?: Partial<TypographySpec>;
}

export function buildGroupedPlotScene(input: GroupedPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const table = input.table;
  const widthMm = spec?.widthMm ?? 96;
  const heightMm = spec?.heightMm ?? 68;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);
  const representation: ColumnRepresentation = spec?.representation ?? DEFAULT_COLUMN_REPRESENTATION;
  const errorMode: ErrorBarStyle = spec?.errorBar ?? 'sd';
  const showExcluded = spec?.showExcludedPoints !== false;

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: {
      title: spec?.title ?? table.name,
      journalPreset: spec?.journalPreset,
      paletteId: spec?.palette ?? 'okabe_ito',
    },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const nRows = table.rowLabels.length;
  const nCols = Math.max(1, table.groups.length);

  // Extract values for each (rowIdx, groupIdx) cell
  const cellValues: number[][][] = [];
  const cellExcluded: number[][][] = [];
  // Entered Mean / error / N per cell (summary-format tables only).
  const cellStats: GroupDistSummary[][] = [];
  const cellSummary: Array<Array<{ mean: number; err: number | null; n: number | null; format: SubcolumnFormat } | undefined>> = [];
  const allVals: number[] = [];

  for (let r = 0; r < nRows; r++) {
    cellValues[r] = [];
    cellExcluded[r] = [];
    cellSummary[r] = [];
    cellStats[r] = [];
    for (let g = 0; g < table.groups.length; g++) {
      const grp = table.groups[g];
      const vals: number[] = [];
      const ex: number[] = [];
      if (table.subcolumnFormat === 'replicates') {
        for (let sc = 0; sc < grp.subcolumns.length; sc++) {
          const raw = grp.subcolumns[sc]?.[r];
          if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
          if (isCellExcluded(table, { columnId: grp.id, subcolumnIndex: sc, rowIndex: r })) {
            ex.push(raw);
          } else {
            vals.push(raw);
          }
        }
      } else {
        const mean = getEffectiveCellValue(table, { columnId: grp.id, subcolumnIndex: 0, rowIndex: r });
        const err = getEffectiveCellValue(table, { columnId: grp.id, subcolumnIndex: 1, rowIndex: r });
        const nObs = getEffectiveCellValue(table, { columnId: grp.id, subcolumnIndex: 2, rowIndex: r });
        if (typeof mean === 'number' && Number.isFinite(mean)) {
          vals.push(mean);
          const row = {
            mean,
            err: typeof err === 'number' && Number.isFinite(err) ? err : null,
            n: typeof nObs === 'number' && Number.isFinite(nObs) ? nObs : null,
            format: table.subcolumnFormat,
          };
          cellSummary[r][g] = row;
          pushAll(allVals, columnErrorEnds(undefined, representation, errorMode, row));
        }
      }
      cellValues[r][g] = vals;
      cellExcluded[r][g] = ex;
      for (const v of vals) allVals.push(v);
      if (showExcluded) for (const v of ex) allVals.push(v);
      if (vals.length > 1) {
        const s = summarizeValues(vals);
        cellStats[r][g] = s;
        allVals.push(s.mean + s.sd, s.mean - s.sd);
        pushAll(allVals, columnErrorEnds(s, representation, errorMode));
      }
    }
  }

  // A log axis is ranged from the positive values only (values ≤ 0 are not drawn on it).
  const yLog = isLogAxisScale(spec?.yAxis?.scale);
  const rangeVals = yLog ? allVals.filter((v) => v > 0) : allVals;
  const rawMin = rangeVals.length > 0 ? arrayMin(rangeVals) : yLog ? 1 : 0;
  const rawMax = rangeVals.length > 0 ? arrayMax(rangeVals) : 10;
  const span = Number.isFinite(rawMax - rawMin) ? Math.max(1e-6, rawMax - rawMin) : 1;

  const groupColors = table.groups.map((grp, gi) => {
    const ov = spec?.seriesStyles?.find((s) => s.seriesId === grp.id);
    return applyCvdHex(ov?.color ?? grp.color ?? palette[gi % palette.length], spec?.cvdSimulation);
  });
  const groupShapes = table.groups.map((grp, gi) => {
    const ov = spec?.seriesStyles?.find((s) => s.seriesId === grp.id);
    return ov?.symbol ?? MARKER_SHAPES[gi % MARKER_SHAPES.length];
  });
  const groupTypo = table.groups.map((grp) =>
    withSymbolSize(typo, spec?.seriesStyles?.find((s) => s.seriesId === grp.id)?.symbolSizePt),
  );
  const groupSymbolStyles = table.groups.map((grp) =>
    cvdSymbolStyle(spec?.seriesStyles?.find((s) => s.seriesId === grp.id), spec?.cvdSimulation),
  );
  const groupBarStyles = table.groups.map((grp) =>
    cvdBarStyle(spec?.seriesStyles?.find((s) => s.seriesId === grp.id), spec?.cvdSimulation),
  );
  const groupedLegendItems: LegendItem[] = table.groups.map((g, gi): LegendItem => {
    const markerStyle = seriesLegendMarkerStyle(groupSymbolStyles[gi], groupColors[gi]);
    return {
      label: spec?.seriesStyles?.find((s) => s.seriesId === g.id)?.label ?? g.name,
      color: groupColors[gi],
      swatch: representation.startsWith('bar') ? 'square' : 'circle',
      markerShape: groupShapes[gi],
      ...(markerStyle ? { markerStyle } : {}),
      ...(representation.startsWith('bar') ? legendBarStyle(groupBarStyles[gi], groupColors[gi]!) : undefined),
    };
  });

  const legendOutsideRight =
    spec?.legend?.visible !== false &&
    spec?.legend?.position === 'outside_right' &&
    groupedLegendItems.length > 0;
  const yAxisSpec = toSceneAxisSpec(spec?.yAxis, table.yTitle ? (table.yUnits ? `${table.yTitle} (${table.yUnits})` : table.yTitle) : 'Value');
  const includeZero =
    !yLog &&
    (representation === 'bar_points_sd' ||
      representation === 'bar_points_sem' ||
      representation === 'bar_only');

  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const baseMarginLeft = yAxisSpec.label ? 15.5 : 11.5;
  const estLegW = legendOutsideRight
    ? estimateLegendMetricsMm(groupedLegendItems, typo.legendSizePt).widthMm
    : 0;
  const minPlotW = Math.min(24, widthMm * 0.4);
  const maxMarginRight = Math.max(14, widthMm - baseMarginLeft - minPlotW);
  const marginRight = legendOutsideRight
    ? Math.min(maxMarginRight, Math.max(18, estLegW + 4.0))
    : 5.0;

  const approxPlotW = Math.max(20, widthMm - baseMarginLeft - marginRight);
  const catLayout = computeCategoryXLabelLayout(
    table.rowLabels,
    approxPlotW,
    typo.tickLabelSizePt,
    heightMm,
  );
  const marginLeft = Math.min(widthMm * 0.36, baseMarginLeft + catLayout.extraLeftMm);
  const marginTop = topMarginWithLegendMm(titleLayout, spec?.legend?.visible !== false && spec?.legend?.position === 'outside_top' ? groupedLegendItems : null, typo, widthMm, heightMm);
  const marginBottom = ((spec?.xAxis?.title || table.rowFactorName) ? 14.5 : 10.5) + catLayout.extraBottomMm;

  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(20, widthMm - marginLeft - marginRight),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };

  const yMinPadded = yLog
    ? rawMin
    : rawMin >= 0
      ? Math.max(0, rawMin - (includeZero ? 0 : span * 0.05))
      : rawMin - (includeZero ? 0 : span * 0.05);

  const rowSlotW = box.width / Math.max(1, nRows);
  const subSlotW = (rowSlotW * 0.78) / nCols;
  // Brackets the user added; a two-way ANOVA has too many comparisons to draw them unasked. Its
  // comparisons name a group by its name, brackets added by hand by its id.
  const barXMm = new Map<string, number>();
  const barTopMm = new Map<string, number>();
  const barIds = (r: number, g: number): string[] => [`${table.rowLabels[r]}::${table.groups[g]!.id}`, `${table.rowLabels[r]}::${table.groups[g]!.name}`];
  for (let r = 0; r < nRows; r++) {
    for (let g = 0; g < table.groups.length; g++) {
      for (const id of barIds(r, g)) barXMm.set(id, box.x + (r + 0.5) * rowSlotW + (g + 0.5 - nCols / 2) * subSlotW);
    }
  }
  const brackets = collectAutoBracketsFromAnalyses(input.analyses, spec?.brackets, false, spec?.defaultBracketLabelMode ?? 'exact_p').filter(
    (b) => barXMm.has(b.groupAId) && barXMm.has(b.groupBId),
  );
  const headroom = bracketHeadroom(
    brackets.map((b) => ({ left: barXMm.get(b.groupAId)!, right: barXMm.get(b.groupBId)! })),
    span,
    box,
    typo,
  );

  const yAxis = createAxisMapper(
    yMinPadded,
    rawMax + (headroom ?? span * 0.16),
    box.y + box.height,
    box.y,
    { includeZero, ...yAxisSpec },
    5,
  );
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks, reverse: yAxisSpec.reverse },
  };

  const xCats = table.rowLabels.map((label, r) => ({
    label,
    xMm: box.x + (r + 0.5) * rowSlotW,
  }));

  renderAxesToScene(
    doc,
    box,
    null,
    yAxis,
    toSceneAxisSpec(spec?.xAxis, table.rowFactorName),
    yAxisSpec,
    typo,
    {
      xCategories: xCats,
      rotateXLabelsDeg: catLayout.rotateDeg,
      xTickFontSizePt: catLayout.tickFontSizePt,
    },
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, null, yAxis, typo);

  let hiddenNonPositive = 0;
  doc.metadata.seriesSlots = xCats.flatMap((cat, r) =>
    table.groups.map((grp, g) => ({
      seriesId: grp.id,
      cluster: r,
      xMm: cat.xMm - (subSlotW * nCols) / 2 + g * subSlotW,
      widthMm: subSlotW,
    })),
  );
  for (let r = 0; r < nRows; r++) {
    const clusterLeft = xCats[r].xMm - (subSlotW * nCols) / 2;
    for (let g = 0; g < table.groups.length; g++) {
      const grp = table.groups[g];
      const cx = clusterLeft + (g + 0.5) * subSlotW;
      const drawn = renderDistributionGroup(
        doc,
        cx,
        subSlotW,
        cellValues[r][g],
        cellExcluded[r][g],
        groupColors[g],
        groupShapes[g],
        representation,
        errorMode,
        yAxis,
        box,
        groupTypo[g] ?? typo,
        { groupId: `${table.rowLabels[r]}::${grp.id}`, groupLabel: grp.name, showExcluded, summary: cellStats[r][g], summaryRow: cellSummary[r]?.[g], symbolStyle: groupSymbolStyles[g], barStyle: groupBarStyles[g], measures: spec },
      );
      hiddenNonPositive += drawn.hiddenNonPositive;
      for (const id of barIds(r, g)) barTopMm.set(id, drawn.topYMm);
    }
  }
  drawGroupBrackets(doc, brackets, barXMm, barTopMm, box, typo);
  if (hiddenNonPositive > 0) addSceneWarnings(doc, [logAxisWarning(hiddenNonPositive, 'Y')]);

  if (spec?.legend?.visible !== false && groupedLegendItems.length > 0) {
    renderLegendToScene(doc, groupedLegendItems, box, typo, {
      position: mapLegendPosition(spec?.legend?.position),
      overrideXMm: spec?.legend?.offsetMm?.x,
      overrideYMm: spec?.legend?.offsetMm?.y,
      frame: spec?.legend?.frame ?? false,
      maxWidthMm: legendOutsideRight ? Math.max(12, marginRight - 3.0) : undefined,
    });
  }

  renderPlotAnnotations(doc, spec?.annotations, null, yAxis, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 4. ROC Diagnostic Curve Plot
// ---------------------------------------------------------------------------

export interface RocPlotRenderInput {
  result: RocAnalysisResult;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

export function buildRocPlotScene(input: RocPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const widthMm = spec?.widthMm ?? 85;
  const heightMm = spec?.heightMm ?? 75;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? 'ROC Diagnostic Curve' },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const hiddenCurves = hiddenSeriesIds(spec, input.result.curves);
  const shownCurves = seriesOnGraph(spec, input.result.curves);
  const curveColor = (curve: (typeof shownCurves)[number]): string => {
    const own = seriesStyleOf(spec, curve.id)?.color;
    return own ? applyCvdHex(own, spec?.cvdSimulation) : palette[input.result.curves.indexOf(curve) % palette.length]!;
  };
  // Wrap long AUC / CI onto 2 crisp lines so ROC legends never overflow narrow panels. The CI is
  // the analysis's own level (alpha 0.01 → 99% CI); a narrow panel drops "95%" only.
  const legendAbove = spec?.legend?.position === 'outside_top';
  const legendItemsFor = (narrow: boolean): LegendItem[] =>
    shownCurves.map((curve) => {
      const own = seriesStyleOf(spec, curve.id);
      const dash = lineDashOf(own);
      const ciLevel = confidenceLevelPct(input.result.alpha);
      const ciLabel = narrow && ciLevel === 95 ? 'CI' : `${ciLevel}% CI`;
      const aucLine = `AUC = ${curve.auc.toFixed(3)} (${ciLabel} ${curve.ciLower.toFixed(2)}–${curve.ciUpper.toFixed(2)})`;
      return {
        label: spec?.roc?.showAuc === false ? (own?.label ?? curve.name) : `${own?.label ?? curve.name}${legendAbove ? ': ' : '\n'}${aucLine}`,
        color: curveColor(curve),
        swatch: 'line',
        ...(dash ? { dashArray: dash } : {}),
        ...legendLineStyle(own, spec?.cvdSimulation),
      };
    });
  const legendVisible = spec?.legend?.visible !== false && shownCurves.length > 0;
  const legendOutsideRight = legendVisible && spec?.legend?.position === 'outside_right';
  const marginLeft = 15.5;
  const marginRight = legendOutsideRight
    ? Math.min(
        Math.max(14, widthMm - marginLeft - Math.min(30, widthMm * 0.42)),
        Math.max(18, estimateLegendMetricsMm(legendItemsFor(true), typo.legendSizePt).widthMm + 4.0),
      )
    : 5.0;
  const marginTop = topMarginWithLegendMm(titleLayout, legendVisible && legendAbove ? legendItemsFor(false) : null, typo, widthMm, heightMm);
  const marginBottom = 14.0;
  const plotSide = Math.max(24, Math.min(widthMm - marginLeft - marginRight, heightMm - marginTop - marginBottom));
  const box: PlotBoxMm = {
    x: marginLeft + Math.max(0, (widthMm - marginLeft - marginRight - plotSide) / 2),
    y: marginTop,
    width: plotSide,
    height: plotSide,
  };

  const xAxis = createAxisMapper(0, 1, box.x, box.x + box.width, {
    min: 0,
    max: 1,
    explicitTicks: [0, 0.2, 0.4, 0.6, 0.8, 1.0],
    ...toSceneAxisSpec(spec?.xAxis, '1 − Specificity (FPR)'),
  });
  const yAxis = createAxisMapper(0, 1, box.y + box.height, box.y, {
    min: 0,
    max: 1,
    explicitTicks: [0, 0.2, 0.4, 0.6, 0.8, 1.0],
    ...toSceneAxisSpec(spec?.yAxis, 'Sensitivity (TPR)'),
  });
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: xAxis.scale, ticks: xAxis.ticks },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks },
  };

  renderAxesToScene(
    doc,
    box,
    xAxis,
    yAxis,
    toSceneAxisSpec(spec?.xAxis, '1 − Specificity (FPR)'),
    toSceneAxisSpec(spec?.yAxis, 'Sensitivity (TPR)'),
    typo,
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, xAxis, yAxis, typo);

  const gridLayer = getOrCreateLayer(doc, 'grid');
  const curveLayer = getOrCreateLayer(doc, 'fit-curves');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');
  const annLayer = getOrCreateLayer(doc, 'annotations');

  // Diagonal identity / chance reference line
  if (spec?.roc?.showChanceLine !== false) gridLayer.nodes.push({
    kind: 'line',
    id: 'roc-chance-line',
    x1: box.x,
    y1: box.y + box.height,
    x2: box.x + box.width,
    y2: box.y,
    stroke: typo.mutedColor,
    strokeWidth: 0.22,
    strokeDasharray: [1.2, 1.0],
  });

  // The curves are clipped to the plot area: a log axis or a typed range can put part of a curve
  // outside it. Half a millimetre of slack keeps a line along the frame at its full width.
  const clipId = registerPlotClip(doc, 'roc-plot-clip', {
    x: box.x - 0.5,
    y: box.y - 0.5,
    width: box.width + 1.0,
    height: box.height + 1.0,
  });

  const legendItems = legendItemsFor(legendOutsideRight || (!legendAbove && box.width < 42));
  for (const curve of shownCurves) {
    const own = seriesStyleOf(spec, curve.id);
    const color = curveColor(curve);
    const dash = lineDashOf(own);
    const sortedPts = [...curve.points].sort((a, b) => a.fpr - b.fpr || a.sensitivity - b.sensitivity);
    const polyPts: Array<[number, number]> = sortedPts.map((p) => [xAxis.toMm(p.fpr), yAxis.toMm(p.sensitivity)]);
    if (polyPts.length >= 2) {
      curveLayer.nodes.push({
        kind: 'polyline',
        id: `roc-curve-${curve.id}`,
        points: polyPts,
        fill: 'none',
        stroke: color,
        strokeWidth: own?.lineWidthPt ? own.lineWidthPt * PT_TO_MM : typo.dataLineWidthMm,
        strokeLinejoin: 'round',
        ...(dash ? { strokeDasharray: dash } : {}),
        clipId,
        dataAttr: { role: 'roc-curve', curveId: curve.id, seriesId: curve.id },
      });
    }

    // Optimal Youden J cutoff point (left out when it lies outside the plot area)
    const opt = curve.optimalCutoff;
    const ox = opt ? xAxis.toMm(1 - opt.specificity) : Number.NaN;
    const oy = opt ? yAxis.toMm(opt.sensitivity) : Number.NaN;
    if (
      spec?.roc?.showCutoff !== false &&
      opt &&
      Number.isFinite(opt.sensitivity) &&
      Number.isFinite(opt.specificity) &&
      isInsidePlotBox(box, ox, oy)
    ) {
      pointsLayer.nodes.push({
        kind: 'circle',
        cx: ox,
        cy: oy,
        r: 2.2 * PT_TO_MM,
        fill: '#FFFFFF',
        stroke: color,
        strokeWidth: 0.85 * PT_TO_MM,
        dataAttr: { role: 'roc-youden-cutoff', curveId: curve.id },
      });
    }
  }

  // Default ROC legend to bottom_right (even if a legacy PlotSpec carried generic top_right)
  const rocLegPos = legendCornerIsAutomatic(spec?.legend) ? 'bottom-right' : mapLegendPosition(spec?.legend?.position);

  const rocLegendMaxW = legendOutsideRight ? Math.max(12, marginRight - 3.0) : Math.max(18, box.width - 2.0);
  let delongBottomOffsetMm = 0;
  // A comparison with a hidden curve is left out, like a bracket to a hidden group.
  if (
    input.result.comparison &&
    !hiddenCurves.has(input.result.comparison.curveAId) &&
    !hiddenCurves.has(input.result.comparison.curveBId)
  ) {
    const delongFontPt = Math.max(6.0, typo.annotationSizePt - 0.5);
    delongBottomOffsetMm = delongFontPt * PT_TO_MM * 1.6 + 2.2;
    annLayer.nodes.push({
      kind: 'text',
      x: box.x + box.width - 1.5,
      y: box.y + box.height - 1.8,
      text: `DeLong ΔAUC = ${input.result.comparison.aucDiff.toFixed(3)}, ${formatExactPValue(input.result.comparison.pValue)}`,
      fontFamily: typo.fontFamily,
      fontSizePt: delongFontPt,
      fill: typo.inkColor,
      textAnchor: 'end',
      dataAttr: { role: 'roc-delong-callout' },
    });
  }

  if (legendVisible) {
    const estMetrics = estimateLegendMetricsMm(legendItems, typo.legendSizePt, {
      maxWidthMm: rocLegendMaxW,
    });
    const autoOverrideY =
      spec?.legend?.offsetMm?.y !== undefined
        ? spec.legend.offsetMm.y
        : rocLegPos === 'bottom-right' && delongBottomOffsetMm > 0
          ? Math.max(box.y + 1.2, box.y + box.height - estMetrics.heightMm - delongBottomOffsetMm - 1.0)
          : undefined;
    renderLegendToScene(doc, legendItems, box, typo, {
      position: rocLegPos,
      overrideXMm: spec?.legend?.offsetMm?.x,
      overrideYMm: autoOverrideY,
      frame: spec?.legend?.frame ?? true,
      maxWidthMm: rocLegendMaxW,
    });
  }

  renderPlotAnnotations(doc, spec?.annotations, xAxis, yAxis, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 5. Correlation Heatmap Plot
// ---------------------------------------------------------------------------

export interface HeatmapPlotRenderInput {
  result: CorrelationAnalysisResult;
  spec?: Partial<PlotSpec>;
  showValues?: boolean;
  typography?: Partial<TypographySpec>;
}

/**
 * The P that decides a correlation cell's stars: the multiplicity-corrected P of the pair whenever
 * the analysis corrects (Bonferroni, Šídák, Holm–Šídák, or the FDR q value), else the raw P.
 */
function heatmapCellP(res: CorrelationAnalysisResult, r: number, c: number): number | null | undefined {
  const a = res.variableIds[r];
  const b = res.variableIds[c];
  const pair = res.pairs.find((p) => (p.varAId === a && p.varBId === b) || (p.varAId === b && p.varBId === a));
  if (pair) {
    const corrected = pair.adjustedPValue ?? pair.qValue;
    if (typeof corrected === 'number' && Number.isFinite(corrected)) return corrected;
    if (res.correction && res.correction !== 'none') return null; // corrected P not available: no stars
    if (!res.correction && res.qMatrix) return res.qMatrix[r]?.[c];
    return pair.pValue;
  }
  return res.qMatrix?.[r]?.[c] ?? res.pMatrix?.[r]?.[c];
}

export function buildHeatmapPlotScene(input: HeatmapPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const res = input.result;
  const n = res.variableNames.length;
  const widthMm = spec?.widthMm ?? Math.max(89, 34 + n * 10);
  const heightMm = spec?.heightMm ?? Math.max(72, 26 + n * 10);
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? 'Correlation Matrix' },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const maxNameW = Math.min(24, maxOfAll(12, res.variableNames.map((nm) => estimateTextWidthMm(nm, typo.tickLabelSizePt))));
  const marginLeft = maxNameW + 3.5;
  const marginRight = 16.0; // colorbar space
  const marginTop = visibleTitle(spec) ? 9.0 : 5.0;
  const marginBottom = Math.min(22, maxNameW * 0.72 + 5.0);

  const gridSide = Math.max(18, Math.min(widthMm - marginLeft - marginRight, heightMm - marginTop - marginBottom));
  const box: PlotBoxMm = { x: marginLeft, y: marginTop, width: gridSide, height: gridSide };
  doc.metadata = { ...doc.metadata, plotBoxMm: box };
  renderTitle(doc, visibleTitle(spec), box, typo);

  const dataLayer = getOrCreateLayer(doc, 'data-points');
  const axesLayer = getOrCreateLayer(doc, 'axes');
  const legendLayer = getOrCreateLayer(doc, 'legend');

  const cellSize = n > 0 ? gridSide / n : gridSide;
  const showVals = (input.showValues ?? spec?.heatmap?.showValues) !== false && cellSize >= (spec?.heatmap?.showValues ? 3 : 5.5);
  const colourOf = (r: number): string =>
    spec?.heatmap?.colourMap ? heatmapColour(spec.heatmap.colourMap, (r + 1) / 2) : sampleDivergingHex(r);

  for (let r = 0; r < n; r++) {
    // Row label
    axesLayer.nodes.push({
      kind: 'text',
      x: box.x - 1.4,
      y: box.y + (r + 0.5) * cellSize,
      text: res.variableNames[r],
      fontFamily: typo.fontFamily,
      fontSizePt: Math.min(typo.tickLabelSizePt, Math.max(5, cellSize * 0.65 / PT_TO_MM)),
      fill: typo.inkColor,
      textAnchor: 'end',
      dominantBaseline: 'central',
    });

    // Col label
    axesLayer.nodes.push({
      kind: 'text',
      x: box.x + (r + 0.5) * cellSize,
      y: box.y + box.height + 1.6,
      text: res.variableNames[r],
      fontFamily: typo.fontFamily,
      fontSizePt: Math.min(typo.tickLabelSizePt, Math.max(5, cellSize * 0.65 / PT_TO_MM)),
      fill: typo.inkColor,
      textAnchor: 'end',
      dominantBaseline: 'hanging',
      rotateDeg: -40,
    });

    for (let c = 0; c < n; c++) {
      const val = res.rMatrix[r]?.[c];
      const fill = typeof val === 'number' && Number.isFinite(val) ? colourOf(val) : '#F4F4F5';
      const cx = box.x + c * cellSize;
      const cy = box.y + r * cellSize;

      dataLayer.nodes.push({
        kind: 'rect',
        x: cx,
        y: cy,
        width: cellSize,
        height: cellSize,
        fill,
        stroke: '#FFFFFF',
        strokeWidth: 0.2,
        dataAttr: { role: 'heatmap-cell', row: String(r), col: String(c) },
      });

      if (showVals && typeof val === 'number' && Number.isFinite(val)) {
        const pVal = heatmapCellP(res, r, c);
        // GraphPad summary thresholds (P ≤ 0.05 …), capped at three stars in the small cells.
        const star =
          r !== c && typeof pVal === 'number' && pVal <= 0.001
            ? '***'
            : r !== c && typeof pVal === 'number' && pVal <= 0.01
              ? '**'
              : r !== c && typeof pVal === 'number' && pVal <= 0.05
                ? '*'
                : '';
        dataLayer.nodes.push({
          kind: 'text',
          x: cx + cellSize / 2,
          y: cy + cellSize / 2,
          text: `${val.toFixed(spec?.heatmap?.decimals ?? 2).replace('-', '−')}${star}`,
          fontFamily: typo.fontFamily,
          fontSizePt: Math.max(4.5, Math.min(6.5, (cellSize * 0.34) / PT_TO_MM)),
          fill: isDarkHex(fill) ? '#FFFFFF' : typo.inkColor,
          textAnchor: 'middle',
          dominantBaseline: 'central',
        });
      }
    }
  }

  // Outer heatmap frame
  axesLayer.nodes.push({
    kind: 'rect',
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fill: 'none',
    stroke: typo.inkColor,
    strokeWidth: typo.axisLineWidthMm,
    strokeLinecap: 'square',
  });

  // Continuous diverging colorbar legend (-1 to +1)
  const cbX = box.x + box.width + 3.0;
  const cbW = 3.2;
  const cbSteps = 24;
  const stepH = box.height / cbSteps;
  for (let i = 0; i < cbSteps; i++) {
    const v = 1 - (2 * i) / (cbSteps - 1);
    legendLayer.nodes.push({
      kind: 'rect',
      x: cbX,
      y: box.y + i * stepH,
      width: cbW,
      height: stepH + 0.05,
      fill: colourOf(v),
      stroke: 'none',
    });
  }
  legendLayer.nodes.push(
    {
      kind: 'rect',
      x: cbX,
      y: box.y,
      width: cbW,
      height: box.height,
      fill: 'none',
      stroke: typo.inkColor,
      strokeWidth: 0.18,
    },
    { kind: 'text', x: cbX + cbW + 1.2, y: box.y, text: '+1', fontFamily: typo.fontFamily, fontSizePt: typo.tickLabelSizePt - 0.5, fill: typo.inkColor, dominantBaseline: 'hanging' },
    { kind: 'text', x: cbX + cbW + 1.2, y: box.y + box.height / 2, text: '0', fontFamily: typo.fontFamily, fontSizePt: typo.tickLabelSizePt - 0.5, fill: typo.inkColor, dominantBaseline: 'central' },
    { kind: 'text', x: cbX + cbW + 1.2, y: box.y + box.height, text: '−1', fontFamily: typo.fontFamily, fontSizePt: typo.tickLabelSizePt - 0.5, fill: typo.inkColor, dominantBaseline: 'auto' },
  );

  renderPlotAnnotations(doc, spec?.annotations, null, null, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 6. PCA Biplot & Scree Plot
// ---------------------------------------------------------------------------

export interface PcaPlotRenderInput {
  result: PcaAnalysisResult;
  spec?: Partial<PlotSpec>;
  mode?: 'biplot' | 'scree';
  pcX?: number; // 0-based, default 0 (PC1)
  pcY?: number; // 0-based, default 1 (PC2)
  typography?: Partial<TypographySpec>;
}

export function buildPcaScreeScene(input: PcaPlotRenderInput): SceneDocument {
  const spec = input.spec;
  const res = input.result;
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? 'PCA Scree Plot' },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const k = Math.min(10, res.varianceExplained.length);
  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const catLabels = Array.from({ length: k }, (_, i) => `PC${i + 1}`);
  const catLayout = computeCategoryXLabelLayout(catLabels, Math.max(20, widthMm - 21.0), typo.tickLabelSizePt, heightMm);
  const marginLeft = Math.min(widthMm * 0.34, 15.5 + catLayout.extraLeftMm);
  const marginTop = titleLayout.marginTopMm;
  const marginBottom = 14.0 + catLayout.extraBottomMm;
  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(22, widthMm - marginLeft - 5.5),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };
  doc.metadata = { ...doc.metadata, plotBoxMm: box };

  const yAxis = createAxisMapper(0, 100, box.y + box.height, box.y, {
    min: 0,
    max: 100,
    explicitTicks: [0, 20, 40, 60, 80, 100],
  });

  const slotW = box.width / Math.max(1, k);
  const cats = catLabels.map((label, i) => ({
    label,
    xMm: box.x + (i + 0.5) * slotW,
  }));

  renderAxesToScene(
    doc,
    box,
    null,
    yAxis,
    { label: spec?.xAxis?.title || 'Principal Component' },
    { label: spec?.yAxis?.title || 'Variance Explained (%)' },
    typo,
    { xCategories: cats, rotateXLabelsDeg: catLayout.rotateDeg, xTickFontSizePt: catLayout.tickFontSizePt },
  );
  renderTitle(doc, visibleTitle(spec), box, typo);

  const bandLayer = getOrCreateLayer(doc, 'confidence-bands');
  const curveLayer = getOrCreateLayer(doc, 'fit-curves');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');

  const barColor = palette[5] ?? palette[0];
  const lineColor = palette[6] ?? palette[1] ?? '#D55E00';
  const cumPts: Array<[number, number]> = [];
  const barW = Math.min(slotW * 0.58, 9.0);

  for (let i = 0; i < k; i++) {
    const pct = (res.varianceExplained[i] ?? 0) * (res.varianceExplained[i] <= 1.0001 ? 100 : 1);
    const cum = (res.cumulativeVariance[i] ?? pct) * (res.cumulativeVariance[i] <= 1.0001 ? 100 : 1);
    const yBar = yAxis.toMm(pct);
    const yZero = yAxis.toMm(0);
    bandLayer.nodes.push({
      kind: 'rect',
      x: cats[i].xMm - barW / 2,
      y: yBar,
      width: barW,
      height: Math.max(0, yZero - yBar),
      fill: barColor,
      fillOpacity: 0.72,
      stroke: typo.inkColor,
      strokeWidth: 0.18,
    });
    const yCum = yAxis.toMm(cum);
    cumPts.push([cats[i].xMm, yCum]);
    pointsLayer.nodes.push({
      kind: 'circle',
      cx: cats[i].xMm,
      cy: yCum,
      r: typo.markerRadiusMm,
      fill: lineColor,
      stroke: '#FFFFFF',
      strokeWidth: 0.16,
    });
  }

  if (cumPts.length >= 2) {
    curveLayer.nodes.push({
      kind: 'polyline',
      points: cumPts,
      fill: 'none',
      stroke: lineColor,
      strokeWidth: typo.dataLineWidthMm * 0.85,
    });
  }

  return doc;
}

export function buildPcaBiplotScene(input: PcaPlotRenderInput): SceneDocument {
  if (input.mode === 'scree') return buildPcaScreeScene(input);

  const spec = input.spec;
  const res = input.result;
  const pcX = input.pcX ?? 0;
  const pcY = input.pcY ?? 1;
  const widthMm = spec?.widthMm ?? 92;
  const heightMm = spec?.heightMm ?? 70;
  const typo: TypographySpec = { ...typographyFromPlotSpec(spec), ...input.typography };
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? 'PCA Biplot' },
  });

  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const sxVals = res.scores.map((row) => row[pcX] ?? 0).filter(Number.isFinite);
  const syVals = res.scores.map((row) => row[pcY] ?? 0).filter(Number.isFinite);
  const maxAbsX = maxOfAll(1e-6, sxVals.map(Math.abs)) * 1.15;
  const maxAbsY = maxOfAll(1e-6, syVals.map(Math.abs)) * 1.15;

  // Sample groups up front so the outside_right legend margin can be sized dynamically
  const allGroups = graphSeries({ kind: 'pca_biplot' }, undefined, [res]);
  const groupLooks = new Map(
    allGroups.map((g, gi) => {
      const own = seriesStyleOf(spec, g.id);
      return [
        g.id,
        {
          label: own?.label ?? g.name,
          color: own?.color ? applyCvdHex(own.color, spec?.cvdSimulation) : palette[gi % palette.length]!,
          shape: own?.symbol ?? MARKER_SHAPES[gi % MARKER_SHAPES.length]!,
          symbolStyle: cvdSymbolStyle(own, spec?.cvdSimulation),
          radiusMm: own?.symbolSizePt ? own.symbolSizePt * 0.5 * PT_TO_MM : typo.markerRadiusMm * 1.1,
        },
      ];
    }),
  );
  const shownGroups = seriesOnGraph(spec, allGroups);
  const pcaLegendItems: LegendItem[] = shownGroups.map((g): LegendItem => {
    const look = groupLooks.get(g.id)!;
    const markerStyle = seriesLegendMarkerStyle(look.symbolStyle, look.color);
    return {
      label: look.label,
      color: look.color,
      swatch: 'circle',
      markerShape: look.shape,
      ...(markerStyle ? { markerStyle } : {}),
    };
  });

  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const legendVisible = spec?.legend?.visible !== false && allGroups.length > 1;
  const legendOutsideRight = legendVisible && spec?.legend?.position === 'outside_right';
  const marginLeft = 15.5;
  const estLegW = legendOutsideRight
    ? estimateLegendMetricsMm(pcaLegendItems, typo.legendSizePt).widthMm
    : 0;
  const minPlotW = Math.min(22, widthMm * 0.42);
  const maxMarginRight = Math.max(14, widthMm - marginLeft - minPlotW);
  const marginRight = legendOutsideRight
    ? Math.min(maxMarginRight, Math.max(18, estLegW + 4.0))
    : 5.5;
  const marginTop = topMarginWithLegendMm(titleLayout, legendVisible && spec?.legend?.position === 'outside_top' ? pcaLegendItems : null, typo, widthMm, heightMm);
  const marginBottom = 14.0;

  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(20, widthMm - marginLeft - marginRight),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };

  const varX = (res.varianceExplained[pcX] ?? 0) * ((res.varianceExplained[pcX] ?? 0) <= 1.0001 ? 100 : 1);
  const varY = (res.varianceExplained[pcY] ?? 0) * ((res.varianceExplained[pcY] ?? 0) <= 1.0001 ? 100 : 1);

  const xAxis = createAxisMapper(-maxAbsX, maxAbsX, box.x, box.x + box.width, toSceneAxisSpec(spec?.xAxis), 5);
  const yAxis = createAxisMapper(-maxAbsY, maxAbsY, box.y + box.height, box.y, toSceneAxisSpec(spec?.yAxis), 5);
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: xAxis.scale, ticks: xAxis.ticks },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks },
  };

  renderAxesToScene(
    doc,
    box,
    xAxis,
    yAxis,
    toSceneAxisSpec(spec?.xAxis, `PC${pcX + 1} (${varX.toFixed(1)}%)`),
    toSceneAxisSpec(spec?.yAxis, `PC${pcY + 1} (${varY.toFixed(1)}%)`),
    typo,
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, xAxis, yAxis, typo);

  const gridLayer = getOrCreateLayer(doc, 'grid');
  const curveLayer = getOrCreateLayer(doc, 'fit-curves');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');
  const annLayer = getOrCreateLayer(doc, 'annotations');

  // Zero crosshair lines
  const ox = xAxis.toMm(0);
  const oy = yAxis.toMm(0);
  gridLayer.nodes.push(
    { kind: 'line', x1: ox, y1: box.y, x2: ox, y2: box.y + box.height, stroke: typo.gridColor, strokeWidth: 0.2, strokeDasharray: [1.0, 1.0] },
    { kind: 'line', x1: box.x, y1: oy, x2: box.x + box.width, y2: oy, stroke: typo.gridColor, strokeWidth: 0.2, strokeDasharray: [1.0, 1.0] },
  );

  // Sample score points grouped by sampleGroups
  const scorePts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < res.scores.length; i++) {
    const grp = res.sampleGroups?.[i] ?? PCA_UNGROUPED;
    if (!shownGroups.some((g) => g.id === grp)) continue;
    const look = groupLooks.get(grp)!;
    const px = xAxis.toMm(res.scores[i][pcX] ?? 0);
    const py = yAxis.toMm(res.scores[i][pcY] ?? 0);
    // A sample outside a typed axis range is not drawn.
    if (!isInsidePlotBox(box, px, py)) continue;
    scorePts.push({ x: px, y: py });
    pointsLayer.nodes.push(
      createMarkerNode(look.shape, px, py, look.radiusMm, {
        ...resolveSeriesMarkerStyle(look.symbolStyle, look.color, { fillOpacity: 0.85, stroke: '#FFFFFF', strokeWidth: 0.16 }),
        dataAttr: { role: 'pca-score', sample: res.sampleLabels[i] ?? String(i), group: grp, seriesId: grp },
      }),
    );
  }

  // Variable loading vectors scaled nicely inside score box
  const maxLoadX = maxOfAll(1e-6, res.loadings.map((l) => Math.abs(l[pcX] ?? 0)));
  const maxLoadY = maxOfAll(1e-6, res.loadings.map((l) => Math.abs(l[pcY] ?? 0)));
  const scaleX = (maxAbsX * 0.72) / maxLoadX;
  const scaleY = (maxAbsY * 0.72) / maxLoadY;

  const loadingTips: Array<{ tx: number; ty: number; name: string }> = [];
  for (let v = 0; v < res.loadings.length; v++) {
    const lx = (res.loadings[v][pcX] ?? 0) * scaleX;
    const ly = (res.loadings[v][pcY] ?? 0) * scaleY;
    const tx = xAxis.toMm(lx);
    const ty = yAxis.toMm(ly);
    loadingTips.push({ tx, ty, name: res.variableNames[v] ?? `V${v + 1}` });
    curveLayer.nodes.push({
      kind: 'line',
      x1: ox,
      y1: oy,
      x2: tx,
      y2: ty,
      stroke: '#B91C1C',
      strokeWidth: 0.28,
      strokeOpacity: 0.8,
      dataAttr: { role: 'pca-loading', variable: res.variableNames[v] ?? String(v) },
    });
  }

  // Auto-select the least-crowded legend corner, unless the user chose a place
  const cornerIsAutomatic = legendCornerIsAutomatic(spec?.legend);
  let chosenLegPos: ReturnType<typeof mapLegendPosition> = mapLegendPosition(spec?.legend?.position);
  let legendObstacle: { x1: number; y1: number; x2: number; y2: number } | null = null;
  if (legendVisible) {
    const legMaxW = legendOutsideRight
      ? Math.max(12, marginRight - 3.0)
      : Math.max(16, Math.min(doc.widthMm - 2.0, box.width - 2.0));
    const lm = estimateLegendMetricsMm(pcaLegendItems, typo.legendSizePt, { maxWidthMm: legMaxW });
    const hasExplicitOffset =
      spec?.legend?.offsetMm?.x !== undefined || spec?.legend?.offsetMm?.y !== undefined;

    if (
      !legendOutsideRight &&
      cornerIsAutomatic &&
      chosenLegPos === 'top-right' &&
      !hasExplicitOffset
    ) {
      const cornerRect = (
        pos: 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left',
      ): { x1: number; y1: number; x2: number; y2: number } => {
        const rx =
          pos === 'top-left' || pos === 'bottom-left'
            ? box.x + 1.5
            : Math.max(box.x + 1.0, box.x + box.width - lm.widthMm - 1.5);
        const ry =
          pos === 'top-left' || pos === 'top-right'
            ? box.y + 1.5
            : Math.max(box.y + 1.0, box.y + box.height - lm.heightMm - 1.5);
        return { x1: rx, y1: ry, x2: rx + lm.widthMm, y2: ry + lm.heightMm };
      };
      const scoreCorner = (rect: { x1: number; y1: number; x2: number; y2: number }): number => {
        const pad = 1.6;
        let hits = 0;
        for (const p of scorePts) {
          if (p.x >= rect.x1 - pad && p.x <= rect.x2 + pad && p.y >= rect.y1 - pad && p.y <= rect.y2 + pad) {
            hits += 2;
          }
        }
        for (const lt of loadingTips) {
          if (lt.tx >= rect.x1 - pad && lt.tx <= rect.x2 + pad && lt.ty >= rect.y1 - pad && lt.ty <= rect.y2 + pad) {
            hits += 3;
          }
        }
        return hits;
      };
      const candidates: Array<'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'> = [
        chosenLegPos,
        ...(['top-right', 'top-left', 'bottom-right', 'bottom-left'] as const).filter(
          (c) => c !== chosenLegPos,
        ),
      ];
      let bestPos: ReturnType<typeof mapLegendPosition> = chosenLegPos;
      let bestScore = Infinity;
      let bestRect = cornerRect(chosenLegPos);
      for (const cand of candidates) {
        const r = cornerRect(cand);
        const sc = scoreCorner(r);
        if (sc < bestScore) {
          bestScore = sc;
          bestPos = cand;
          bestRect = r;
        }
      }
      chosenLegPos = bestPos;
      legendObstacle = bestRect;
    }

    renderLegendToScene(doc, pcaLegendItems, box, typo, {
      position: chosenLegPos,
      overrideXMm: spec?.legend?.offsetMm?.x,
      overrideYMm: spec?.legend?.offsetMm?.y,
      frame: spec?.legend?.frame ?? false,
      maxWidthMm: legMaxW,
    });
  }

  // Greedy label-repulsion pass for PCA loading labels so they never overlap each other or the legend
  const loadFontPt = Math.max(6.0, typo.annotationSizePt - 0.8);
  const loadTextH = loadFontPt * PT_TO_MM * 1.15;
  interface RectBox {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }
  const overlapArea = (a: RectBox, b: RectBox, pad = 0.6): number => {
    const ox2 = Math.min(a.x2 + pad, b.x2 + pad) - Math.max(a.x1 - pad, b.x1 - pad);
    const oy2 = Math.min(a.y2 + pad, b.y2 + pad) - Math.max(a.y1 - pad, b.y1 - pad);
    return ox2 > 0 && oy2 > 0 ? ox2 * oy2 : 0;
  };

  const placedLabels: Array<{
    rect: RectBox;
    text: string;
    tx: number;
    ty: number;
  }> = [];

  for (const lt of loadingTips) {
    const lblW = estimateTextWidthMm(lt.name, loadFontPt);
    const dx = lt.tx - ox;
    const dy = lt.ty - oy;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;

    // Candidate center positions around vector tip
    const baseOffsets: Array<[number, number]> = [
      [ux * (lblW * 0.5 + 1.2), uy * (loadTextH * 0.6 + 1.0)],
      [dx >= 0 ? lblW * 0.5 + 1.2 : -(lblW * 0.5 + 1.2), dy >= 0 ? 1.2 : -1.2],
      [0, -(loadTextH + 1.4)],
      [0, loadTextH + 1.4],
      [dx >= 0 ? lblW * 0.5 + 1.2 : -(lblW * 0.5 + 1.2), -(loadTextH + 2.2)],
      [dx >= 0 ? lblW * 0.5 + 1.2 : -(lblW * 0.5 + 1.2), loadTextH + 2.2],
      [-(dx >= 0 ? lblW * 0.5 + 1.4 : -(lblW * 0.5 + 1.4)), 0],
      [0, -(loadTextH * 2.2 + 1.8)],
      [0, loadTextH * 2.2 + 1.8],
      [ux * (lblW * 0.5 + 3.5), uy * (loadTextH + 3.0)],
      [-(ux * (lblW * 0.5 + 1.5)), -(uy * (loadTextH + 1.5))],
    ];

    let bestRect: RectBox | null = null;
    let bestCost = Infinity;
    for (const [oxOff, oyOff] of baseOffsets) {
      const cx = Math.max(
        box.x + lblW * 0.5 + 0.8,
        Math.min(box.x + box.width - lblW * 0.5 - 0.8, lt.tx + oxOff),
      );
      const cy = Math.max(
        box.y + loadTextH * 0.5 + 0.8,
        Math.min(box.y + box.height - loadTextH * 0.5 - 0.8, lt.ty + oyOff),
      );
      const cand: RectBox = {
        x1: cx - lblW * 0.5,
        y1: cy - loadTextH * 0.5,
        x2: cx + lblW * 0.5,
        y2: cy + loadTextH * 0.5,
      };
      let cost = Math.hypot(cx - lt.tx, cy - lt.ty) * 0.08;
      if (legendObstacle) {
        cost += overlapArea(cand, legendObstacle, 1.0) * 60;
      }
      for (const pl of placedLabels) {
        cost += overlapArea(cand, pl.rect, 0.8) * 100;
      }
      for (const sp of scorePts) {
        const ptBox: RectBox = {
          x1: sp.x - 1.2,
          y1: sp.y - 1.2,
          x2: sp.x + 1.2,
          y2: sp.y + 1.2,
        };
        cost += overlapArea(cand, ptBox, 0.2) * 8;
      }
      if (cost < bestCost) {
        bestCost = cost;
        bestRect = cand;
      }
    }
    if (bestRect) {
      placedLabels.push({ rect: bestRect, text: lt.name, tx: lt.tx, ty: lt.ty });
    }
  }

  // Iterative pairwise vertical/horizontal separation pass to clear any residual overlap
  for (let iter = 0; iter < 12; iter++) {
    let moved = false;
    for (let i = 0; i < placedLabels.length; i++) {
      for (let j = i + 1; j < placedLabels.length; j++) {
        const a = placedLabels[i].rect;
        const b = placedLabels[j].rect;
        const pad = 0.6;
        const ox2 = Math.min(a.x2 + pad, b.x2 + pad) - Math.max(a.x1 - pad, b.x1 - pad);
        const oy2 = Math.min(a.y2 + pad, b.y2 + pad) - Math.max(a.y1 - pad, b.y1 - pad);
        if (ox2 > 0 && oy2 > 0) {
          moved = true;
          const acy = (a.y1 + a.y2) / 2;
          const bcy = (b.y1 + b.y2) / 2;
          const dir = acy <= bcy ? -1 : 1;
          const shift = oy2 * 0.55 + 0.2;
          a.y1 += dir * shift;
          a.y2 += dir * shift;
          b.y1 -= dir * shift;
          b.y2 -= dir * shift;
        }
      }
      // Clamp inside plot box
      const r = placedLabels[i].rect;
      const h = r.y2 - r.y1;
      const w = r.x2 - r.x1;
      if (r.y1 < box.y + 0.6) {
        r.y1 = box.y + 0.6;
        r.y2 = r.y1 + h;
      }
      if (r.y2 > box.y + box.height - 0.6) {
        r.y2 = box.y + box.height - 0.6;
        r.y1 = r.y2 - h;
      }
      if (r.x1 < box.x + 0.6) {
        r.x1 = box.x + 0.6;
        r.x2 = r.x1 + w;
      }
      if (r.x2 > box.x + box.width - 0.6) {
        r.x2 = box.x + box.width - 0.6;
        r.x1 = r.x2 - w;
      }
    }
    if (!moved) break;
  }

  for (const pl of placedLabels) {
    annLayer.nodes.push({
      kind: 'text',
      x: (pl.rect.x1 + pl.rect.x2) / 2,
      y: (pl.rect.y1 + pl.rect.y2) / 2,
      text: pl.text,
      fontFamily: typo.fontFamily,
      fontSizePt: loadFontPt,
      fill: '#991B1B',
      textAnchor: 'middle',
      dominantBaseline: 'central',
      dataAttr: { role: 'pca-loading-label', variable: pl.text },
    });
  }

  renderPlotAnnotations(doc, spec?.annotations, xAxis, yAxis, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 7. Contingency, Parts-of-Whole & Q–Q Plot Builders
// ---------------------------------------------------------------------------

export function buildContingencyPlotScene(
  table: ContingencyTable,
  spec?: Partial<PlotSpec>,
): SceneDocument {
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo = typographyFromPlotSpec(spec);
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? table.name },
  });
  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor,
  });

  const maxCount = maxOfAll(1, table.columns.flatMap((c) => c.counts.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))));
  const outcomes = table.columns.map((c, i) => {
    const own = seriesStyleOf(spec, c.id);
    return {
      label: own?.label ?? c.name,
      color: own?.color ? applyCvdHex(own.color, spec?.cvdSimulation) : palette[i % palette.length]!,
      barStyle: cvdBarStyle(own, spec?.cvdSimulation),
    };
  });
  const contLegendItems: LegendItem[] = outcomes.map((o) => ({
    label: o.label,
    color: o.color,
    swatch: 'square',
    ...legendBarStyle(o.barStyle, o.color),
  }));
  const legendOutsideRight =
    spec?.legend?.visible !== false &&
    spec?.legend?.position === 'outside_right' &&
    contLegendItems.length > 0;
  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const baseMarginLeft = 15.0;
  const estLegW = legendOutsideRight
    ? estimateLegendMetricsMm(contLegendItems, typo.legendSizePt).widthMm
    : 0;
  const minPlotW = Math.min(22, widthMm * 0.42);
  const maxMarginRight = Math.max(14, widthMm - baseMarginLeft - minPlotW);
  const marginRight = legendOutsideRight
    ? Math.min(maxMarginRight, Math.max(18, estLegW + 4.0))
    : 5.0;
  const catLayout = computeCategoryXLabelLayout(
    table.rowLabels,
    Math.max(20, widthMm - baseMarginLeft - marginRight),
    typo.tickLabelSizePt,
    heightMm,
  );
  const marginLeft = Math.min(widthMm * 0.36, baseMarginLeft + catLayout.extraLeftMm);
  const marginTop = topMarginWithLegendMm(titleLayout, spec?.legend?.visible !== false && spec?.legend?.position === 'outside_top' ? contLegendItems : null, typo, widthMm, heightMm);
  const marginBottom = 14.0 + catLayout.extraBottomMm;

  const box: PlotBoxMm = {
    x: marginLeft,
    y: marginTop,
    width: Math.max(20, widthMm - marginLeft - marginRight),
    height: Math.max(18, heightMm - marginTop - marginBottom),
  };
  doc.metadata = { ...doc.metadata, plotBoxMm: box };

  const xAxisSpec = toSceneAxisSpec(spec?.xAxis, table.rowFactorName);
  const yAxisSpec = toSceneAxisSpec(spec?.yAxis, 'Count');
  const yLog = isLogAxisScale(spec?.yAxis?.scale);
  const yAxis = createAxisMapper(
    yLog ? 0.8 : 0,
    maxCount * 1.15,
    box.y + box.height,
    box.y,
    { includeZero: !yLog, ...yAxisSpec, ...(yLog ? {} : { min: spec?.yAxis?.min ?? 0 }) },
    5,
  );
  doc.metadata.yDomain = { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, reverse: yAxisSpec.reverse };
  const rowSlotW = box.width / Math.max(1, table.rowLabels.length);
  const cats = table.rowLabels.map((label, r) => ({ label, xMm: box.x + (r + 0.5) * rowSlotW }));

  renderAxesToScene(
    doc,
    box,
    null,
    yAxis,
    xAxisSpec,
    yAxisSpec,
    typo,
    { xCategories: cats, rotateXLabelsDeg: catLayout.rotateDeg, xTickFontSizePt: catLayout.tickFontSizePt },
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, null, yAxis, typo);

  const dataLayer = getOrCreateLayer(doc, 'data-points');
  const nCols = Math.max(1, table.columns.length);
  const barW = barWidthMm(spec, (rowSlotW * 0.9) / nCols, Math.min((rowSlotW * 0.72) / nCols, 10.0));
  const inBox = (y: number) => Math.max(box.y, Math.min(box.y + box.height, y));
  const baseY = yLog ? (yAxisSpec.reverse ? box.y : box.y + box.height) : inBox(yAxis.toMm(0));

  for (let r = 0; r < table.rowLabels.length; r++) {
    const startX = cats[r].xMm - (barW * nCols) / 2;
    for (let c = 0; c < table.columns.length; c++) {
      const val = table.columns[c].counts[r] ?? 0;
      if (yLog && val <= 0) continue;
      const topY = inBox(yAxis.toMm(val));
      dataLayer.nodes.push({
        kind: 'rect',
        x: startX + c * barW + 0.2,
        y: Math.min(topY, baseY),
        width: Math.max(0.8, barW - 0.4),
        height: Math.abs(baseY - topY),
        ...resolveSeriesBarStyle(outcomes[c]!.barStyle, outcomes[c]!.color, {
          fillOpacity: 0.85,
          stroke: typo.inkColor,
          strokeWidth: 0.16,
        }),
        dataAttr: { role: 'bar', seriesId: table.columns[c]!.id },
      });
    }
  }
  doc.metadata.seriesSlots = table.rowLabels.flatMap((_, r) =>
    table.columns.map((c, ci) => ({
      seriesId: c.id,
      cluster: r,
      xMm: cats[r]!.xMm - (barW * nCols) / 2 + ci * barW,
      widthMm: barW,
    })),
  );

  if (spec?.legend?.visible !== false && contLegendItems.length > 0) {
    renderLegendToScene(
      doc,
      contLegendItems,
      box,
      typo,
      {
        position: mapLegendPosition(spec?.legend?.position),
        overrideXMm: spec?.legend?.offsetMm?.x,
        overrideYMm: spec?.legend?.offsetMm?.y,
        frame: spec?.legend?.frame ?? false,
        maxWidthMm: legendOutsideRight ? Math.max(12, marginRight - 3.0) : undefined,
      },
    );
  }
  renderPlotAnnotations(doc, spec?.annotations, null, yAxis, typo);
  return doc;
}

export function buildPartsOfWholeScene(
  table: PartsOfWholeTable,
  spec?: Partial<PlotSpec>,
): SceneDocument {
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo = typographyFromPlotSpec(spec);
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? table.name },
  });
  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor,
  });

  // An excluded slice is never drawn or counted in the percentages (as analyses leave it out);
  // with "show excluded values" on, the legend lists it as excluded.
  // Excluded on the data sheet (keyed by the 'values' column, or by the slice id as the source-data
  // workbook also reads it): never drawn and never part of the total.
  const isExcludedSlice = (i: number): boolean =>
    getEffectiveCellValue(table, { columnId: 'values', subcolumnIndex: 0, rowIndex: i }) === null ||
    isCellExcluded(table, { columnId: table.slices[i]!.id, subcolumnIndex: 0, rowIndex: 0 });
  const excludedSlices = table.slices.filter(
    (sl, i) => typeof sl.value === 'number' && Number.isFinite(sl.value) && isExcludedSlice(i),
  );
  const allSlices = table.slices
    .map((sl, i) => ({
      id: sl.id,
      label: seriesStyleOf(spec, sl.id)?.label ?? sl.label,
      barStyle: cvdBarStyle(seriesStyleOf(spec, sl.id), spec?.cvdSimulation),
      value:
        typeof sl.value === 'number' && Number.isFinite(sl.value) && sl.value > 0 && !isExcludedSlice(i) ? sl.value : 0,
      color: applyCvdHex(seriesStyleOf(spec, sl.id)?.color ?? sl.color ?? palette[i % palette.length], spec?.cvdSimulation),
    }))
    .filter((s) => s.value > 0);
  const activeSlices = inSeriesOrder(allSlices, spec?.seriesOrder);
  const total = activeSlices.reduce((a, b) => a + b.value, 0) || 1;

  const sliceLegendItems: LegendItem[] = activeSlices.map((s) => ({
    label: `${s.label} (${((s.value / total) * 100).toFixed(1)}%)`,
    color: s.color,
    swatch: 'square',
    ...legendBarStyle(s.barStyle, s.color),
  }));
  if (spec?.showExcludedPoints !== false) {
    for (const sl of excludedSlices) {
      sliceLegendItems.push({ label: `${sl.label} (excluded)`, color: typo.mutedColor, swatch: 'circle', markerShape: 'cross' });
    }
  }
  const titleText = visibleTitle(spec);
  const titleLayout = computeTitleLayout(titleText, widthMm, typo);
  const titleTopH = titleLayout.marginTopMm;
  const rawLegW =
    sliceLegendItems.length > 0
      ? estimateLegendMetricsMm(sliceLegendItems, typo.legendSizePt).widthMm
      : 0;
  // Reserve right legend column and shrink donut outerR dynamically so legend never clips right
  const showLegend = spec?.legend?.visible !== false;
  const maxLegendColW = showLegend ? Math.min(widthMm * 0.54, Math.max(16, rawLegW + 2.0)) : 0;
  const gapMm = showLegend ? 3.0 : 0;
  const leftPadMm = 3.0;
  const rightPadMm = 1.5;
  const availDonutW = Math.max(14, widthMm - leftPadMm - gapMm - maxLegendColW - rightPadMm);
  const availDonutH = Math.max(14, heightMm - titleTopH - 3.0);
  const outerR = Math.max(6.5, Math.min(availDonutW * 0.48, availDonutH * 0.46));
  const innerR = outerR * ((spec?.pieHolePct ?? 48) / 100);
  const cx = leftPadMm + outerR + Math.max(0, (availDonutW - outerR * 2) * (showLegend ? 0.35 : 0.5));
  const cy = titleTopH + availDonutH / 2;
  const dataLayer = getOrCreateLayer(doc, 'data-points');

  let angle = -Math.PI / 2;
  for (const sl of activeSlices) {
    const sweep = (sl.value / total) * Math.PI * 2;
    const steps = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 64));
    const cmds: PathCommand[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = angle + (i / steps) * sweep;
      const x = cx + Math.cos(a) * outerR;
      const y = cy + Math.sin(a) * outerR;
      cmds.push(i === 0 ? { op: 'M', x, y } : { op: 'L', x, y });
    }
    for (let i = steps; i >= 0; i--) {
      const a = angle + (i / steps) * sweep;
      cmds.push({ op: 'L', x: cx + Math.cos(a) * innerR, y: cy + Math.sin(a) * innerR });
    }
    cmds.push({ op: 'Z' });
    dataLayer.nodes.push({
      kind: 'path',
      commands: cmds,
      ...(hasSeriesBarStyle(sl.barStyle)
        ? resolveSeriesBarStyle(sl.barStyle, sl.color, { fillOpacity: 1, stroke: sl.barStyle?.barFill === 'open' ? sl.color : '#FFFFFF', strokeWidth: 0.35 })
        : { fill: sl.color, stroke: '#FFFFFF', strokeWidth: 0.35 }),
      dataAttr: { role: 'donut-slice', sliceId: sl.id, seriesId: sl.id },
    });
    angle += sweep;
  }

  renderTitle(doc, titleText, { x: 4, y: 4, width: widthMm - 8, height: heightMm - 8 }, typo);
  const legStartX = cx + outerR + gapMm;
  const availLegW = Math.max(14, widthMm - legStartX - 1.2);
  const legMetrics = estimateLegendMetricsMm(sliceLegendItems, typo.legendSizePt, {
    maxWidthMm: availLegW,
  });
  const legY = Math.max(titleTopH, Math.min(heightMm - legMetrics.heightMm - 1.2, cy - legMetrics.heightMm / 2));
  if (showLegend) {
    renderLegendToScene(
      doc,
      sliceLegendItems,
      { x: legStartX, y: titleTopH, width: availLegW, height: availDonutH },
      typo,
      {
        overrideXMm: spec?.legend?.offsetMm?.x ?? legStartX,
        overrideYMm: spec?.legend?.offsetMm?.y ?? legY,
        frame: spec?.legend?.frame ?? false,
        maxWidthMm: availLegW,
      },
    );
  }
  renderPlotAnnotations(doc, spec?.annotations, null, null, typo);
  return doc;
}

export function buildQqPlotScene(
  result: AssumptionsAnalysisResult,
  spec?: Partial<PlotSpec>,
): SceneDocument {
  const widthMm = spec?.widthMm ?? 89;
  const heightMm = spec?.heightMm ?? 65;
  const typo = typographyFromPlotSpec(spec);
  const palette = resolvePaletteColors(spec?.palette, spec?.customColors, spec?.cvdSimulation);

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? 'Normal Q–Q Plot' },
  });
  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor,
  });

  const titleLayout = computeTitleLayout(visibleTitle(spec), widthMm, typo);
  const groupColor = (g: GroupAssumptionsResult): string => {
    const own = seriesStyleOf(spec, g.groupId)?.color;
    return own ? applyCvdHex(own, spec?.cvdSimulation) : palette[result.perGroup.indexOf(g) % palette.length]!;
  };
  const shownIds = seriesOnGraph(spec, result.perGroup.map((g) => ({ id: g.groupId }))).map((g) => g.id);
  const shownGroups = shownIds.flatMap((id) => result.perGroup.find((g) => g.groupId === id) ?? []);
  const xAxisSpec = toSceneAxisSpec(spec?.xAxis, 'Theoretical Normal Quantiles');
  const yAxisSpec = toSceneAxisSpec(spec?.yAxis, 'Observed Quantiles');
  const allX = shownGroups.flatMap((g) => g.qqPoints.map((p) => p.theoretical));
  const allY = shownGroups.flatMap((g) => g.qqPoints.map((p) => p.observed));
  const legendItems = shownGroups.map((g): LegendItem => {
    const own = seriesStyleOf(spec, g.groupId);
    const markerStyle = seriesLegendMarkerStyle(cvdSymbolStyle(own, spec?.cvdSimulation), groupColor(g));
    return {
      label: own?.label ?? g.groupName,
      color: groupColor(g),
      swatch: 'circle',
      markerShape: own?.symbol ?? 'circle',
      ...(markerStyle ? { markerStyle } : {}),
    };
  });
  const legendVisible = spec?.legend?.visible !== false && shownGroups.length > 1;
  const legendOutsideRight = legendVisible && spec?.legend?.position === 'outside_right';
  const marginRight = legendOutsideRight
    ? Math.min(
        Math.max(14, widthMm - 15.5 - Math.min(24, widthMm * 0.42)),
        Math.max(18, estimateLegendMetricsMm(legendItems, typo.legendSizePt).widthMm + 4.0),
      )
    : 5.5;
  const marginTop = topMarginWithLegendMm(titleLayout, legendVisible && spec?.legend?.position === 'outside_top' ? legendItems : null, typo, widthMm, heightMm);
  const box: PlotBoxMm = {
    x: 15.5,
    y: marginTop,
    width: Math.max(24, widthMm - 15.5 - marginRight),
    height: Math.max(18, heightMm - marginTop - 13.5),
  };

  const xAxis = createAxisMapper(
    allX.length ? arrayMin(allX) : -3,
    allX.length ? arrayMax(allX) : 3,
    box.x,
    box.x + box.width,
    xAxisSpec,
  );
  const yAxis = createAxisMapper(
    allY.length ? arrayMin(allY) : -3,
    allY.length ? arrayMax(allY) : 3,
    box.y + box.height,
    box.y,
    yAxisSpec,
  );
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: xAxis.scale, ticks: xAxis.ticks },
    yDomain: { min: yAxis.domainMin, max: yAxis.domainMax, scale: yAxis.scale, ticks: yAxis.ticks },
  };

  renderAxesToScene(
    doc,
    box,
    xAxis,
    yAxis,
    xAxisSpec,
    yAxisSpec,
    typo,
  );
  renderTitle(doc, visibleTitle(spec), box, typo);
  renderReferenceLines(doc, spec?.referenceLines, box, xAxis, yAxis, typo);

  const curveLayer = getOrCreateLayer(doc, 'fit-curves');
  const pointsLayer = getOrCreateLayer(doc, 'data-points');
  // The reference lines are clipped to the plot area (half a millimetre of slack, as on ROC graphs);
  // a point is drawn whole when its centre is inside the frame and left out when it is not.
  const clipId = registerPlotClip(doc, 'qq-plot-clip', {
    x: box.x - 0.5,
    y: box.y - 0.5,
    width: box.width + 1.0,
    height: box.height + 1.0,
  });

  for (const g of shownGroups) {
    const own = seriesStyleOf(spec, g.groupId);
    const color = groupColor(g);
    const symbolStyle = cvdSymbolStyle(own, spec?.cvdSimulation);
    const symbolTypo = withSymbolSize(typo, own?.symbolSizePt);
    const obs = g.qqPoints.map((p) => p.observed);
    const s = summarizeValues(obs);
    if (s.n >= 2 && own?.lineStyle !== 'none') {
      curveLayer.nodes.push({
        kind: 'line',
        x1: xAxis.toMm(xAxis.domainMin),
        y1: yAxis.toMm(s.mean + s.sd * xAxis.domainMin),
        x2: xAxis.toMm(xAxis.domainMax),
        y2: yAxis.toMm(s.mean + s.sd * xAxis.domainMax),
        stroke: own?.lineColor ? applyCvdHex(own.lineColor, spec?.cvdSimulation) : color,
        strokeWidth: own?.lineWidthPt ? own.lineWidthPt * PT_TO_MM : 0.28,
        strokeDasharray: own?.lineStyle ? lineDashOf(own) : [1.2, 0.8],
        clipId,
      });
    }
    for (const pt of g.qqPoints) {
      const px = xAxis.toMm(pt.theoretical);
      const py = yAxis.toMm(pt.observed);
      if (!isInsidePlotBox(box, px, py)) continue;
      pointsLayer.nodes.push(
        createMarkerNode(own?.symbol ?? 'circle', px, py, symbolTypo.markerRadiusMm, {
          ...resolveSeriesMarkerStyle(symbolStyle, color, { fillOpacity: 0.82, stroke: '#FFFFFF', strokeWidth: 0.14 }),
          dataAttr: { role: 'data-point', seriesId: g.groupId },
        }),
      );
    }
  }

  if (legendVisible) {
    // The points run from bottom left to top right, so the usual top right corner is taken.
    renderLegendToScene(doc, legendItems, box, typo, {
      position: legendCornerIsAutomatic(spec?.legend) ? 'top-left' : mapLegendPosition(spec?.legend?.position),
      overrideXMm: spec?.legend?.offsetMm?.x,
      overrideYMm: spec?.legend?.offsetMm?.y,
      frame: spec?.legend?.frame ?? false,
      maxWidthMm: legendOutsideRight ? Math.max(12, marginRight - 3.0) : undefined,
    });
  }
  renderPlotAnnotations(doc, spec?.annotations, xAxis, yAxis, typo);
  return doc;
}

// ---------------------------------------------------------------------------
// 8. Inline Kaplan-Meier Fallback Helper (when rendering raw SurvivalTable)
// ---------------------------------------------------------------------------

function computeFallbackSurvivalArms(
  table: SurvivalTable,
  palette: readonly string[],
): SurvivalArmRenderData[] {
  return table.arms.map((arm, idx) => {
    const obs: Array<{ time: number; event: 0 | 1 }> = [];
    const n = Math.min(arm.times.length, arm.status.length);
    for (let r = 0; r < n; r++) {
      const t = getEffectiveCellValue(table, { columnId: arm.id, subcolumnIndex: 0, rowIndex: r });
      const st = getEffectiveCellValue(table, { columnId: arm.id, subcolumnIndex: 1, rowIndex: r });
      if (typeof t === 'number' && Number.isFinite(t) && (st === 0 || st === 1)) {
        obs.push({ time: t, event: st });
      }
    }
    obs.sort((a, b) => a.time - b.time);
    let atRisk = obs.length;
    let surv = 1;
    const steps: SurvivalCurveStep[] = [{ time: 0, survival: 1, atRisk }];
    let i = 0;
    while (i < obs.length) {
      const t = obs[i].time;
      let events = 0;
      let censored = 0;
      while (i < obs.length && obs[i].time === t) {
        if (obs[i].event === 1) events++;
        else censored++;
        i++;
      }
      if (atRisk > 0 && events > 0) {
        surv *= 1 - events / atRisk;
      }
      steps.push({ time: t, survival: surv, atRisk, events, censored });
      atRisk -= events + censored;
    }
    return {
      id: arm.id,
      label: arm.name,
      color: arm.color ?? palette[idx % palette.length],
      steps,
    };
  });
}

// ---------------------------------------------------------------------------
// 9. Master Schema-Driven Dispatchers (`buildPlotScene` & `buildLayoutScene`)
// ---------------------------------------------------------------------------

export interface BuildPlotSceneOptions {
  typography?: Partial<TypographySpec>;
  /** Trace graphs (`kind: 'trace'`): the trace set named by `spec.sourceId`. */
  traceSet?: TraceSet;
  /** Trace graphs: min/max bins per mm (lower for interactive views; default print fidelity). */
  traceBinsPerMm?: number;
  /** Flow cytometry graphs (`kind: 'cytometry'`): the event set named by `spec.sourceId`. */
  cytometrySet?: CytometrySet;
}

/**
 * Compile any schema `PlotSpec` + `DataTable` + linked `AnalysisResult[]`
 * into a deterministic physical-mm `SceneDocument`.
 */
export function buildPlotScene(
  plot: PlotSpec,
  sourceTable: DataTable,
  analyses: readonly AnalysisResult[] = [],
  options: BuildPlotSceneOptions = {},
): SceneDocument {
  // its text is measured in its own font
  return measuringIn(plot.fontFamily, () => buildPlotSceneIn(plot, sourceTable, analyses, options));
}

function buildPlotSceneIn(plot: PlotSpec, sourceTable: DataTable, analyses: readonly AnalysisResult[], options: BuildPlotSceneOptions): SceneDocument {
  const { spec, table } = withShownSeries(plot, sourceTable);
  // An axis moved to the top / right edge (or its numbers or title moved): lay the graph out
  // again with the room for it on that side.
  const withMovedAxes = (natural: SceneDocument, render: (w: number, h: number) => SceneDocument, offsetAxes = false): SceneDocument =>
    natural.metadata?.axisPlacement || offsetAxes
      ? pinGraphTitle(renderAtPlotInsets(render, spec.widthMm, spec.heightMm, axisStyleInsets(spec, natural), natural) ?? natural, natural)
      : natural;
  // Trace graphs draw their own scale bars from the graph-wide settings.
  if (spec.kind === 'trace') {
    return withMovedAxes(buildPlotSceneCore(spec, table, analyses, options), (w, h) =>
      buildPlotSceneCore({ ...spec, widthMm: w, heightMm: h }, table, analyses, options),
    );
  }
  // Cytometry graphs draw their own framed axes.
  if (spec.kind === 'cytometry') return buildPlotSceneCore(spec, table, analyses, options);
  // Volcano, forest, spectrum and raster graphs lay out their own axes.
  if (drawsAsFigureGraph(spec)) {
    return withMovedAxes(
      buildFigureGraphScene(spec, table, options.typography),
      (w, h) => buildFigureGraphScene({ ...spec, widthMm: w, heightMm: h }, table, options.typography),
      (spec.xAxis.offsetMm ?? 0) > 0 || (spec.yAxis.offsetMm ?? 0) > 0,
    );
  }
  const resolved = withDrawableScaleBars(normalizePlotAxisStyles(spec), table);
  // Hidden / scale-bar / offset axes: reclaim or add margin so the plot area uses the space well.
  const render = (w: number, h: number) =>
    drawPlotBaseline(buildPlotSceneCore({ ...resolved, widthMm: w, heightMm: h }, table, analyses, options), resolved);
  if (!hasCustomAxisLayout(resolved)) {
    return withMovedAxes(drawPlotBaseline(buildPlotSceneCore(resolved, table, analyses, options), resolved), render);
  }
  const natural = render(resolved.widthMm, resolved.heightMm);
  const target = axisStyleInsets(resolved, natural);
  const out = renderAtPlotInsets(render, resolved.widthMm, resolved.heightMm, target, natural) ?? natural;
  return natural.metadata?.axisPlacement ? pinGraphTitle(out, natural) : out;
}

/**
 * The graph with an ordinary axis in place of a scale bar wherever a scale bar would not be to
 * scale: on a log axis and on an axis with a break (see `scaleBarBlockedBy`).
 */
function withDrawableScaleBars(spec: PlotSpec, table: DataTable): PlotSpec {
  if (spec.xAxis?.style !== 'scale_bar' && spec.yAxis?.style !== 'scale_bar') return spec;
  const settings = graphSettings(spec, table);
  const xBlocked = spec.xAxis?.style === 'scale_bar' && scaleBarBlockedBy(spec.xAxis, settings.xAxis) !== null;
  const yBlocked = spec.yAxis?.style === 'scale_bar' && scaleBarBlockedBy(spec.yAxis, settings.yAxis) !== null;
  if (!xBlocked && !yBlocked) return spec;
  return {
    ...spec,
    xAxis: xBlocked ? { ...spec.xAxis, style: 'axis' } : spec.xAxis,
    yAxis: yBlocked ? { ...spec.yAxis, style: 'axis' } : spec.yAxis,
  };
}

/** True when the graph gives each data set a symbol shape of its own; survival, Q–Q and nested graphs do not. */
function hasAutoShapes(plot: Pick<PlotSpec, 'kind'>, table: DataTable | undefined): boolean {
  return plot.kind !== 'survival' && plot.kind !== 'qq' && table?.kind !== 'nested';
}

/**
 * The graph with one data set's looks given to all of its data sets: symbol shape and size, open or
 * filled, fill, edge, bar, error bar and line style; with `color`, its colour too. What the data set shows
 * automatically (its shape, its palette colour) is given to the others as drawn. Names, visibility
 * and order stay each data set's own.
 */
export function withSeriesLookForAll(
  plot: PlotSpec,
  table: DataTable | undefined,
  fromId: string,
  options: { color: boolean; results?: readonly AnalysisResult[] },
): PlotSpec {
  const all = graphSeries(plot, table, options.results);
  const index = all.findIndex((s) => s.id === fromId);
  if (index < 0) return plot;
  const from = plot.seriesStyles.find((st) => st.seriesId === fromId);
  const palette = resolvePaletteColors(plot.palette, plot.customColors, undefined);
  const look: Partial<SeriesStyleOverride> = {
    ...seriesLook(from),
    symbol: from?.symbol ?? (hasAutoShapes(plot, table) ? MARKER_SHAPES[index % MARKER_SHAPES.length] : undefined),
    ...(options.color ? { color: from?.color ?? all[index]!.color ?? palette[index % palette.length] } : {}),
  };
  const ids = new Set(all.map((s) => s.id));
  return {
    ...plot,
    seriesStyles: [
      ...plot.seriesStyles.filter((st) => !ids.has(st.seriesId)),
      ...all.map((s) => ({ ...plot.seriesStyles.find((st) => st.seriesId === s.id), seriesId: s.id, ...look })),
    ],
  };
}

/**
 * The graph and its table with the data sets it shows, in its own order. Automatic colours and
 * symbols go by a data set's place in the table, so they are pinned first: a data set keeps its
 * looks when it moves or when one before it is hidden.
 */
function withShownSeries(spec: PlotSpec, table: DataTable): { spec: PlotSpec; table: DataTable } {
  const shown = tableOnGraph(spec, table);
  if (shown === table) return { spec, table };
  const palette = resolvePaletteColors(spec.palette, spec.customColors, spec.cvdSimulation);
  const seriesStyles = graphSeries(spec, table).map((s, i) => {
    const own = spec.seriesStyles.find((st) => st.seriesId === s.id);
    return {
      ...own,
      seriesId: s.id,
      color: own?.color ?? s.color ?? palette[i % palette.length],
      symbol: own?.symbol ?? (hasAutoShapes(spec, table) ? MARKER_SHAPES[i % MARKER_SHAPES.length] : undefined),
    };
  });
  return { spec: { ...spec, seriesStyles }, table: shown };
}

/**
 * After a graph was laid out again for an axis moved to the top / right, keep its title where the
 * natural layout put it (at the top, centred on the graph) instead of shifted with the plot.
 */
function pinGraphTitle(out: SceneDocument, natural: SceneDocument): SceneDocument {
  if (out === natural) return out;
  const want = new Map<string, { x: number; y: number }>();
  const collect = (n: SceneNode, dx: number, dy: number) => {
    if (n.kind === 'group') n.children.forEach((c) => collect(c, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0)));
    else if (n.kind === 'text' && n.dataAttr?.role === 'plot-title' && n.id) want.set(n.id, { x: n.x + dx, y: n.y + dy });
  };
  for (const l of natural.layers) l.nodes.forEach((n) => collect(n, 0, 0));
  if (want.size === 0) return out;
  const pin = (n: SceneNode, dx: number, dy: number) => {
    if (n.kind === 'group') n.children.forEach((c) => pin(c, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0)));
    else if (n.kind === 'text' && n.dataAttr?.role === 'plot-title' && n.id && want.has(n.id)) {
      const w = want.get(n.id)!;
      n.x = w.x - dx;
      n.y = w.y - dy;
    }
  };
  for (const l of out.layers) l.nodes.forEach((n) => pin(n, 0, 0));
  return out;
}

function buildPlotSceneCore(
  spec: PlotSpec,
  table: DataTable,
  analyses: readonly AnalysisResult[] = [],
  options: BuildPlotSceneOptions = {},
): SceneDocument {
  if (spec.kind === 'trace') {
    if (options.traceSet) {
      return buildTracePlotScene({
        set: options.traceSet,
        spec,
        typography: options.typography,
        binsPerMm: options.traceBinsPerMm,
      });
    }
    return createEmptySceneDocument(spec.widthMm, spec.heightMm, { metadata: { title: spec.title ?? spec.name } });
  }

  if (spec.kind === 'cytometry') {
    if (options.cytometrySet) return buildCytometryPlotScene({ set: options.cytometrySet, spec, typography: options.typography });
    return createEmptySceneDocument(spec.widthMm, spec.heightMm, { metadata: { title: spec.title ?? spec.name } });
  }

  // Heatmap of the table's own values (a linked correlation matrix is drawn further down).
  if (spec.kind === 'heatmap') {
    const corr = analyses.some((a) => a.kind === 'correlation');
    const values = spec.heatmap?.values ?? (corr && table.kind === 'multiple_variables' ? 'correlation' : 'table');
    if (values === 'table') return buildTableHeatmapScene({ table, spec, typography: options.typography });
  }

  const palette = resolvePaletteColors(spec.palette, spec.customColors, spec.cvdSimulation);
  const typo = { ...typographyFromPlotSpec(spec), ...options.typography };

  // SuperPlot (from NestedTable or explicit superplot kind/representation)
  if ((spec.kind === 'superplot' || spec.representation === 'superplot') && table.kind === 'nested') {
    const nested = table as NestedTable;
    const conditions: SuperPlotCondition[] = nested.groups.map((grp, gi) => ({
      id: grp.id,
      label: seriesStyleOf(spec, grp.id)?.label ?? grp.name,
      symbolStyle: cvdSymbolStyle(spec.seriesStyles?.find((st) => st.seriesId === grp.id), spec.cvdSimulation),
      color: applyCvdHex(seriesStyleOf(spec, grp.id)?.color ?? grp.color ?? palette[gi % palette.length]!, spec.cvdSimulation),
      symbol: seriesStyleOf(spec, grp.id)?.symbol,
      symbolSizePt: seriesStyleOf(spec, grp.id)?.symbolSizePt,
      errorBarColor: cvdBarStyle(spec.seriesStyles?.find((st) => st.seriesId === grp.id), spec.cvdSimulation)?.errorBarColor,
      replicates: grp.replicates.map((rep, rIdx) => {
        const active: number[] = [];
        const excluded: number[] = [];
        for (let row = 0; row < rep.values.length; row++) {
          const v = rep.values[row];
          if (typeof v !== 'number' || !Number.isFinite(v)) continue;
          if (
            isCellExcluded(nested, { columnId: grp.id, subcolumnIndex: rIdx, rowIndex: row }) ||
            isCellExcluded(nested, { columnId: rep.id, subcolumnIndex: 0, rowIndex: row })
          ) {
            excluded.push(v);
          } else {
            active.push(v);
          }
        }
        return {
          id: rep.id,
          label: rep.batchId ?? rep.name,
          values: active,
          excludedValues: spec.showExcludedPoints !== false ? excluded : undefined,
        };
      }),
    }));

    const autoBrackets = collectAutoBracketsFromAnalyses(
      analyses,
      spec.brackets,
      spec.autoBrackets !== false,
      spec.defaultBracketLabelMode ?? 'exact_p',
    );
    const groupIdx = new Map(nested.groups.map((g, idx) => [g.id, idx]));

    return buildSuperPlotScene({
      title: visibleTitle(spec),
      conditions,
      widthMm: spec.widthMm,
      heightMm: spec.heightMm,
      yAxis: toSceneAxisSpec(spec.yAxis, nested.yTitle ? (nested.yUnits ? `${nested.yTitle} (${nested.yUnits})` : nested.yTitle) : undefined),
      xLabel: spec.xAxis.title || nested.groupFactorName,
      xAxis: toSceneAxisSpec(spec.xAxis),
      colorByCondition: spec.superplot?.colorBy === 'group',
      showTechDots: spec.superplot?.showTechDots,
      replicateColors: palette,
      techDotOpacity: spec.superplot?.techDotOpacity ?? 0.3,
      techDotSizePt: spec.superplot?.techDotSizePt ?? 2.5,
      bioMeanSizePt: spec.superplot?.bioMeanSizePt ?? 6.0,
      errorBar: spec.errorBar === 'sem' || spec.errorBar === 'ci95' || spec.errorBar === 'none' ? spec.errorBar : 'sd',
      measures: spec,
      connectPairedReplicates: spec.superplot?.showConnectingLines,
      showLegend: spec.legend.visible,
      legendPosition:
        spec.legend.position === 'outside_right'
          ? 'right'
          : spec.legend.position === 'outside_top'
            ? 'top'
            : spec.legend.position === 'top_left'
              ? 'top-left'
              : spec.legend.position === 'bottom_left'
                ? 'bottom-left'
                : spec.legend.position === 'bottom_right'
                  ? 'bottom-right'
                  : 'top-right',
      legendOverrideMm: spec.legend.offsetMm,
      legendFrame: legendIsFramed(spec),
      decorate: (doc, box, yAxis) => {
        renderReferenceLines(doc, spec.referenceLines, box, null, yAxis, typo);
        renderPlotAnnotations(doc, spec.annotations, null, yAxis, typo);
      },
      brackets: autoBrackets
        .filter((b) => groupIdx.has(b.groupAId) && groupIdx.has(b.groupBId))
        .map((b) => ({
          id: b.id,
          groupAIndex: groupIdx.get(b.groupAId)!,
          groupBIndex: groupIdx.get(b.groupBId)!,
          pValue: b.pValue,
          isQValue: b.isQValue,
          label: b.label,
          labelStyle: b.labelStyle,
          overrideYMm: b.overrideYMm,
        })),
      typography: typo,
    });
  }

  if (spec.kind === 'survival' || table.kind === 'survival') {
    const survRes = analyses.find((a): a is SurvivalAnalysisResult => a.kind === 'survival');
    const drawnArms: SurvivalArmRenderData[] = survRes
      ? survRes.curves.map((c, idx) => ({
          id: c.armId,
          label: c.armName,
          color: (table.kind === 'survival' ? table.arms.find((a) => a.id === c.armId)?.color : undefined) ?? palette[idx % palette.length],
          medianSurvival: c.medianSurvival,
          steps: c.points.map((p) => ({
            time: p.time,
            survival: p.survival,
            ciLow: p.ciLower,
            ciHigh: p.ciUpper,
            atRisk: p.atRisk,
            events: p.events,
            censored: p.censored,
          })),
        }))
      : table.kind === 'survival'
        ? computeFallbackSurvivalArms(table, palette)
        : [];

    const arms = seriesOnGraph(spec, drawnArms).map((arm): SurvivalArmRenderData => {
      const own = seriesStyleOf(spec, arm.id);
      const color = applyCvdHex(own?.color ?? arm.color ?? palette[0]!, spec.cvdSimulation);
      const dash = lineDashOf(own);
      return {
        ...arm,
        label: own?.label ?? arm.label,
        color,
        ...(dash ? { dashArray: dash } : {}),
        ...(own?.lineWidthPt ? { lineWidthMm: own.lineWidthPt * PT_TO_MM } : {}),
        // Censored subjects are ticks until the arm is given a symbol.
        ...(own?.symbol
          ? {
              censorMarker: {
                shape: own.symbol,
                radiusMm: withSymbolSize(typo, own.symbolSizePt).markerRadiusMm,
                style: resolveSeriesMarkerStyle(cvdSymbolStyle(own, spec.cvdSimulation), color, {}),
              },
            }
          : {}),
      };
    });
    // Statistics of all arms do not describe a graph that leaves some of them out.
    const allArmsShown = arms.length === drawnArms.length;

    const survOpts = spec.survival;
    return buildSurvivalPlotScene({
      title: visibleTitle(spec),
      arms,
      widthMm: spec.widthMm,
      heightMm: spec.heightMm,
      xAxis: toSceneAxisSpec(spec.xAxis, table.kind === 'survival' ? (table.timeTitle ?? 'Time') : 'Time'),
      yAxis: toSceneAxisSpec(spec.yAxis, 'Survival (%)'),
      showConfidenceBands: survOpts?.showConfidenceBand ?? spec.showConfidenceBands ?? true,
      showCensoringTicks: survOpts?.showCensorTicks ?? true,
      showMedianLine: survOpts?.showMedianLines ?? false,
      showRiskTable: survOpts?.showRiskTable ?? true,
      statCallout: survRes && allArmsShown
        ? {
            logRankP: survOpts?.showLogRankP !== false ? survRes.comparison?.pValue : undefined,
            test: survRes.comparison?.test ?? survRes.comparisonTest,
            ciLevelPct: confidenceLevelPct(survRes.alpha),
            hazardRatio: survOpts?.showHazardRatio !== false ? survRes.hazardRatio?.mantelHaenszel.hr : undefined,
            hrCiLow: survOpts?.showHazardRatio !== false ? survRes.hazardRatio?.mantelHaenszel.ciLower : undefined,
            hrCiHigh: survOpts?.showHazardRatio !== false ? survRes.hazardRatio?.mantelHaenszel.ciUpper : undefined,
          }
        : undefined,
      palette,
      legendPosition:
        spec.legend.position === 'bottom_left'
          ? 'bottom-left'
          : spec.legend.position === 'top_left'
            ? 'top-left'
            : spec.legend.position === 'bottom_right'
              ? 'bottom-right'
              : spec.legend.position === 'outside_right'
                ? 'right'
                : spec.legend.position === 'outside_top'
                  ? 'top'
                  : 'top-right',
      showLegend: spec.legend.visible,
      legendFrame: legendIsFramed(spec),
      legendOverrideMm: spec.legend.offsetMm,
      decorate: (doc, box, xAxis, yAxis) => {
        renderReferenceLines(doc, spec.referenceLines, box, xAxis, yAxis, typo);
        renderPlotAnnotations(doc, spec.annotations, xAxis, yAxis, typo);
      },
      typography: typo,
    });
  }

  if (spec.kind === 'roc') {
    const rocRes = analyses.find((a): a is RocAnalysisResult => a.kind === 'roc');
    if (rocRes) {
      return buildRocPlotScene({ result: rocRes, spec, typography: typo });
    }
  }

  if (spec.kind === 'heatmap') {
    const corrRes = analyses.find((a): a is CorrelationAnalysisResult => a.kind === 'correlation');
    if (corrRes) {
      return buildHeatmapPlotScene({ result: corrRes, spec, typography: typo });
    }
  }

  if (spec.kind === 'pca_biplot') {
    const pcaRes = analyses.find((a): a is PcaAnalysisResult => a.kind === 'pca');
    if (pcaRes) {
      return buildPcaBiplotScene({ result: pcaRes, spec, typography: typo });
    }
  }

  if (spec.kind === 'qq') {
    const assumpRes = analyses.find((a): a is AssumptionsAnalysisResult => a.kind === 'assumptions');
    if (assumpRes) {
      return buildQqPlotScene(assumpRes, spec);
    }
  }

  if (spec.kind === 'contingency' && table.kind === 'contingency') {
    return buildContingencyPlotScene(table, spec);
  }

  if (spec.kind === 'parts_of_whole' && table.kind === 'parts_of_whole') {
    return buildPartsOfWholeScene(table, spec);
  }

  if (spec.kind === 'xy' && table.kind === 'xy') {
    const nlFits = analyses.filter((a): a is NonlinearRegressionResult => a.kind === 'nonlinear_regression');
    return buildXyPlotScene({ table, spec, fits: nlFits, typography: typo });
  }

  if (table.kind === 'grouped') {
    return buildGroupedPlotScene({ table, spec, analyses, typography: typo });
  }

  if (table.kind === 'column') {
    return buildColumnPlotScene({ table, spec, analyses, typography: typo });
  }

  // Fallback: coerce multiple_variables or nested numeric columns into a ColumnTable view
  if (table.kind === 'multiple_variables') {
    const numCols = table.columns.filter((c) => c.kind === 'numeric');
    const coerced: ColumnTable = {
      id: table.id,
      name: table.name,
      kind: 'column',
      exclusions: [],
      columns: numCols.map((c) => ({
        id: c.id,
        name: c.name,
        values: getEffectiveNumericValues(table, c.id),
      })),
    };
    return buildColumnPlotScene({ table: coerced, spec, analyses, typography: typo });
  }

  if (table.kind === 'xy') {
    const nlFits = analyses.filter((a): a is NonlinearRegressionResult => a.kind === 'nonlinear_regression');
    return buildXyPlotScene({ table, spec, fits: nlFits, typography: typo });
  }

  // Empty placeholder figure if mismatched table/kind
  const emptyDoc = createEmptySceneDocument(spec.widthMm, spec.heightMm, {
    metadata: { title: spec.title ?? spec.name },
  });
  getOrCreateLayer(emptyDoc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: spec.widthMm,
    height: spec.heightMm,
    fill: '#FFFFFF',
  });
  return emptyDoc;
}

/**
 * Compile a schema `LayoutSpec` from a `SigCurveWorkspace` into one unified
 * exact-mm multi-panel journal figure `SceneDocument`.
 */
export interface BuildLayoutSceneOptions {
  /**
   * Draw a graph panel at a given size (e.g. with a colour-vision preview). Defaults to
   * `buildPlotScene` with the workspace's tables and cached results.
   */
  renderGraph?: (plot: PlotSpec, panel: LayoutPanel, widthMm: number, heightMm: number) => SceneDocument | null;
  /** Override the figure's `alignAxes` setting. */
  alignAxes?: boolean;
}

/** Default graph renderer for figure panels: workspace tables, derived tables and cached results. */
export function renderWorkspaceGraph(
  workspace: SigCurveWorkspace,
  plotSpec: PlotSpec,
  widthMm: number,
  heightMm: number,
): SceneDocument | null {
  if (plotSpec.kind === 'trace') {
    const traceSet = workspace.traceSets?.find((t) => t.id === plotSpec.sourceId);
    if (!traceSet) return null;
    return buildTracePlotScene({ set: traceSet, spec: { ...plotSpec, widthMm, heightMm } });
  }
  if (plotSpec.kind === 'cytometry') {
    const set = workspace.cytometrySets?.find((c) => c.id === plotSpec.sourceId);
    if (!set) return null;
    return buildCytometryPlotScene({ set, spec: { ...plotSpec, widthMm, heightMm } });
  }
  const derived = workspace.computedSnapshot?.derivedTables?.[plotSpec.sourceId];
  const rawTable = derived ?? workspace.tables.find((t) => t.id === plotSpec.sourceId);
  if (!rawTable) return null;
  const linkedResults = plotResults(plotSpec, workspace.analyses, workspace.computedSnapshot?.results);
  return buildPlotScene({ ...plotSpec, widthMm, heightMm }, rawTable, linkedResults);
}

/**
 * Compile a figure into one SceneDocument: graph, image, text, diagram and shape panels,
 * panel letters in reading order, and (when `layout.alignAxes`) axes lined up across panels.
 */
export function buildLayoutScene(
  layout: LayoutSpec,
  workspace: SigCurveWorkspace,
  preRenderedPanels?: ReadonlyMap<string, SceneDocument>,
  options: BuildLayoutSceneOptions = {},
): SceneDocument {
  return buildFigureScene(layout, workspace, {
    preRendered: preRenderedPanels,
    alignAxes: options.alignAxes,
    renderGraph:
      options.renderGraph ?? ((plot, _panel, w, h) => renderWorkspaceGraph(workspace, plot, w, h)),
  });
}

/** Former single-pass figure builder, kept for reference by older callers. */
export function buildLayoutSceneLegacy(
  layout: LayoutSpec,
  workspace: SigCurveWorkspace,
  preRenderedPanels?: ReadonlyMap<string, SceneDocument>,
): SceneDocument {
  const placements: MultiPanelPlacement[] = [];
  const sortedPanels = [...layout.panels].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));

  for (const panel of sortedPanels) {
    let scene = preRenderedPanels?.get(panel.id) ?? preRenderedPanels?.get(panel.plotId);
    if (!scene) {
      const plotSpec = workspace.plots.find((p) => p.id === panel.plotId);
      if (!plotSpec) continue;
      if (plotSpec.kind === 'trace') {
        const traceSet = workspace.traceSets?.find((t) => t.id === plotSpec.sourceId);
        if (!traceSet) continue;
        scene = buildTracePlotScene({
          set: traceSet,
          spec: { ...plotSpec, widthMm: panel.widthMm, heightMm: panel.heightMm },
        });
        placements.push({ id: panel.id, label: panel.label, xMm: panel.xMm, yMm: panel.yMm, scene });
        continue;
      }
      const derived = workspace.computedSnapshot?.derivedTables?.[plotSpec.sourceId];
      const rawTable = derived ?? workspace.tables.find((t) => t.id === plotSpec.sourceId);
      if (!rawTable) continue;
      const linkedResults = plotResults(plotSpec, workspace.analyses, workspace.computedSnapshot?.results);
      scene = buildPlotScene(
        { ...plotSpec, widthMm: panel.widthMm, heightMm: panel.heightMm },
        rawTable,
        linkedResults,
      );
    }
    placements.push({
      id: panel.id,
      label: panel.label,
      xMm: panel.xMm,
      yMm: panel.yMm,
      scene,
    });
  }

  const preset = BUILTIN_JOURNAL_ARTBOARDS[layout.journalPreset];
  return composeMultiPanelFigure({
    title: layout.name,
    journalPreset: layout.journalPreset,
    widthMm: layout.widthMm ?? preset?.widthMm ?? 183,
    heightMm: layout.heightMm ?? preset?.heightMm ?? 120,
    panelLabelStyle: layout.panelLabelStyle,
    panelLabelSizePt: layout.panelLabelFontSizePt,
    backgroundColor: layout.backgroundColor,
    panels: placements,
  });
}

// ---------------------------------------------------------------------------
// 10. How a graph is drawn, in plain values (exported R and Python scripts draw it again from these)
// ---------------------------------------------------------------------------

/** The looks a graph gives one of its data sets, worked out: nothing is left to a default. */
export interface DrawnSeries {
  id: string;
  /** Its name on the graph. */
  label: string;
  color: string;
  symbol: MarkerShape;
  /** Diameter of its symbol in pt. */
  symbolSizePt: number;
  /** Fill of its symbol: a color, or 'none' for an open one. */
  symbolFill: string;
  symbolEdge: string;
  symbolEdgePt: number;
  symbolOpacity: number;
  /** The symbol was chosen; nested and survival graphs show their own marks until then. */
  symbolChosen: boolean;
  /** A line runs from point to point (XY graphs). */
  connected: boolean;
  /** Its fitted curve is drawn (XY graphs). */
  curve: boolean;
  lineColor: string;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  lineWidthPt: number;
  errorColor: string;
  /** Its bar, box, violin or slice. */
  fill: string;
  fillOpacity: number;
  edge: string;
  edgePt: number;
}

/** A graph as it is drawn: the data sets it shows in its own order, each with its looks. */
export interface DrawnGraph {
  spec: PlotSpec;
  /** The graph's table with only the data sets it shows, in its order (see {@link tableOnGraph}). */
  table: DataTable;
  series: DrawnSeries[];
  /** The colors data sets, experiments and categories take in turn. */
  palette: string[];
  textPt: { numbers: number; axisTitles: number; title: number; legend: number };
  /** Line width and full cap width of error bars in pt; no cap width: each style has its own. */
  errorBarPt: { line: number; cap?: number };
}

const NO_MARK = (v: string | undefined) => (v && v !== 'none' ? v : 'none');

export function drawnGraph(plot: PlotSpec, sourceTable: DataTable, results: readonly AnalysisResult[] = []): DrawnGraph {
  const { spec, table } = withShownSeries(plot, sourceTable);
  const palette = resolvePaletteColors(spec.palette, spec.customColors, spec.cvdSimulation);
  const typo = typographyFromPlotSpec(spec);
  const fitted = new Set(
    results.flatMap((r) => (r.kind === 'nonlinear_regression' ? r.fits.filter((f) => f.curvePoints.length > 1).map((f) => f.seriesId) : [])),
  );
  const ink = typo.inkColor;
  const rep = spec.representation;
  const barDefaults =
    table.kind === 'contingency'
      ? { fillOpacity: 0.85, stroke: ink, strokeWidth: 0.16 }
      : table.kind === 'parts_of_whole'
        ? { fillOpacity: 1, stroke: '#FFFFFF', strokeWidth: 0.35 }
        : rep === 'box_points'
          ? { fillOpacity: 0.22, stroke: ink, strokeWidth: BAR_EDGE_PT * PT_TO_MM }
          : rep === 'violin_points' || rep === 'raincloud'
            ? { fillOpacity: 0.24, stroke: '', strokeWidth: 0.65 * PT_TO_MM }
            : { fillOpacity: rep === 'bar_only' ? 0.85 : 0.25, stroke: '', strokeWidth: BAR_EDGE_PT * PT_TO_MM };

  const items = tableSeries(table);
  const shown =
    table.kind === 'xy'
      ? items.filter((s) => seriesStyleOf(spec, s.id)?.visible !== false)
      : table.kind === 'parts_of_whole'
        ? inSeriesOrder(items, spec.seriesOrder)
        : items;
  const series = shown.map((s): DrawnSeries => {
    const index = items.findIndex((it) => it.id === s.id);
    const own = seriesStyleOf(spec, s.id);
    const color = applyCvdHex(own?.color ?? s.color ?? palette[index % palette.length]!, spec.cvdSimulation);
    const sizeMm = own?.symbolSizePt && own.symbolSizePt > 0 ? own.symbolSizePt * 0.5 * PT_TO_MM : typo.markerRadiusMm;
    const mark = resolveSeriesMarkerStyle(cvdSymbolStyle(own, spec.cvdSimulation), color, { fillOpacity: 1, stroke: '#FFFFFF', strokeWidth: 0.16 });
    const bar = resolveSeriesBarStyle(cvdBarStyle(own, spec.cvdSimulation), color, { ...barDefaults, stroke: barDefaults.stroke || color });
    const hasFit = fitted.has(s.id);
    const lineOff = own?.lineStyle === 'none';
    return {
      id: s.id,
      label: own?.label ?? s.name,
      color,
      symbol: own?.symbol ?? MARKER_SHAPES[index % MARKER_SHAPES.length]!,
      symbolSizePt: (sizeMm * 2) / PT_TO_MM,
      symbolFill: NO_MARK(mark.fill),
      symbolEdge: NO_MARK(mark.stroke),
      symbolEdgePt: (mark.strokeWidth ?? 0) / PT_TO_MM,
      symbolOpacity: own?.fillOpacity ?? (table.kind === 'xy' ? 0.9 : 0.85),
      symbolChosen: own?.symbol !== undefined,
      connected: table.kind === 'xy' && (own?.lineStyle ? !hasFit && !lineOff : spec.xy?.connect === true),
      curve: hasFit && !lineOff,
      lineColor: own?.lineColor ? applyCvdHex(own.lineColor, spec.cvdSimulation) : color,
      lineStyle: own?.lineStyle === 'dashed' || own?.lineStyle === 'dotted' ? own.lineStyle : 'solid',
      lineWidthPt: own?.lineWidthPt ?? typo.dataLineWidthMm / PT_TO_MM,
      errorColor: cvdBarStyle(own, spec.cvdSimulation)?.errorBarColor || (table.kind === 'xy' ? color : ink),
      fill: NO_MARK(bar.fill),
      fillOpacity: bar.fillOpacity ?? 1,
      edge: NO_MARK(bar.stroke),
      edgePt: (bar.strokeWidth ?? 0) / PT_TO_MM,
    };
  });

  return {
    spec,
    table,
    series,
    palette,
    textPt: { numbers: typo.tickLabelSizePt, axisTitles: typo.axisTitleSizePt, title: typo.titleSizePt, legend: typo.legendSizePt },
    errorBarPt: {
      line: errorBarWidthMm(spec) / PT_TO_MM,
      ...(spec.errorCapWidthPt !== undefined ? { cap: spec.errorCapWidthPt } : {}),
    },
  };
}
