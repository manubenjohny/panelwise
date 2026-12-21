/**
 * Forest plot (`PlotSpec.kind === 'forest'`): one row per condition or experiment, top to bottom
 * in table order, each an estimate (square marker, optionally sized by a weight) with its
 * confidence interval, a line of no effect (0, or 1 for ratios), an x axis (log for ratios), and
 * the values written out as "1.23 [0.91, 1.66]". A row with a name but no estimate is drawn as a
 * heading.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { DataTable, ForestPlotOptions, PlotSpec } from '../schema/types.js';
import {
  axisMarginsMm,
  figureAxisSpec,
  figureMessage,
  figureTopMargin,
  figureTypography,
  fitTextMm,
  fmtFigureNumber,
  renderFigureAnnotations,
  startFigureScene,
} from './figure-kit.js';
import { guessForestColumns, tableColumnsView, tableRowNames, type TableNumericColumn } from './graph-types.js';
import {
  createAxisMapper,
  estimateTextWidthMm,
  formatTickNumber,
  registerPlotClip,
  renderAxesToScene,
  renderPlotTitleToScene,
  type AxisMapper,
  type PlotBoxMm,
  type TypographySpec,
} from './layout.js';
import { renderSimpleReferenceLines } from './plot-overlays.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface ForestRow {
  /** Row of the table (0-based). */
  row: number;
  label: string;
  /** NaN for a heading row. */
  estimate: number;
  lower: number;
  upper: number;
  /** NaN when there is no weight column. */
  weight: number;
  /** A name without an estimate: drawn as a heading. */
  heading: boolean;
}

export interface ForestData {
  rows: ForestRow[];
  estimateColumn: TableNumericColumn;
  lowerColumn?: TableNumericColumn;
  upperColumn?: TableNumericColumn;
  weightColumn?: TableNumericColumn;
  labelColumnName?: string;
  /** The estimates look like ratios (all positive, named or centred near 1). */
  ratio: boolean;
  /** Where the line of no effect is drawn (null: none). */
  reference: number | null;
  logScale: boolean;
}

const RATIO_NAME = /ratio|hazard|odds|risk|\bhr\b|\bor\b|\brr\b|\birr\b|fold/i;

/** Rows of a forest plot (null when the table has no estimate column). */
export function forestData(table: DataTable, opts: ForestPlotOptions = {}): ForestData | null {
  const view = tableColumnsView(table);
  if (!view || view.numeric.length === 0) return null;
  const guess = guessForestColumns(view);
  const find = (id?: string) => (id ? view.numeric.find((c) => c.id === id) : undefined);
  const est = find(opts.estimateColumnId) ?? find(guess.estimateId);
  if (!est) return null;
  const lo = find(opts.lowerColumnId) ?? (opts.lowerColumnId ? undefined : find(guess.lowerId));
  const hi = find(opts.upperColumnId) ?? (opts.upperColumnId ? undefined : find(guess.upperId));
  const w = find(opts.weightColumnId);
  const { names, named, columnName } = tableRowNames(view, opts.labelColumnId);
  const rows: ForestRow[] = [];
  for (let i = 0; i < view.rowCount; i++) {
    const e = est.values[i]!;
    const label = names[i] ?? '';
    // A name without an estimate is a heading; an excluded estimate leaves the row out.
    if (!Number.isFinite(e) && (!named[i] || est.excluded[i])) continue;
    let l = lo ? lo.values[i]! : NaN;
    let u = hi ? hi.values[i]! : NaN;
    if (Number.isFinite(l) && Number.isFinite(u) && l > u) [l, u] = [u, l];
    rows.push({ row: i, label, estimate: e, lower: l, upper: u, weight: w ? w.values[i]! : NaN, heading: !Number.isFinite(e) });
  }
  const data = rows.filter((r) => !r.heading);
  const allPositive =
    data.length > 0 && data.every((r) => r.estimate > 0 && !(r.lower <= 0) && !(r.upper <= 0));
  const logMean = data.length ? data.reduce((s, r) => s + Math.log(Math.max(r.estimate, 1e-300)), 0) / data.length : 0;
  const ratio =
    allPositive &&
    (RATIO_NAME.test(est.name) || (Math.abs(logMean) <= Math.LN2 && data.every((r) => r.estimate >= 0.1 && r.estimate <= 10)));
  const refChoice = opts.reference ?? 'auto';
  const reference = refChoice === 'none' ? null : refChoice === 'one' ? 1 : refChoice === 'zero' ? 0 : ratio ? 1 : 0;
  const logScale = (opts.logScale ?? ratio) && allPositive;
  return {
    rows,
    estimateColumn: est,
    lowerColumn: lo,
    upperColumn: hi,
    weightColumn: w,
    labelColumnName: columnName,
    ratio,
    reference,
    logScale,
  };
}

/** Tick values for a log axis between lo and hi: powers of 2, 1-2-5 or decades as the range needs. */
export function forestLogTicks(lo: number, hi: number): { ticks: number[]; min: number; max: number } {
  const span = hi / lo;
  const family: number[] = [];
  const e0 = Math.floor(Math.log10(lo)) - 1;
  const e1 = Math.ceil(Math.log10(hi)) + 1;
  if (span < 24) {
    for (let k = Math.floor(Math.log2(lo)) - 1; k <= Math.ceil(Math.log2(hi)) + 1; k++) family.push(Math.pow(2, k));
  } else if (span < 2000) {
    for (let e = e0; e <= e1; e++) for (const m of [1, 2, 5]) family.push(m * Math.pow(10, e));
  } else {
    for (let e = e0; e <= e1; e++) family.push(Math.pow(10, e));
  }
  const clean = family.map((v) => Number(v.toPrecision(6))).sort((a, b) => a - b);
  const min = [...clean].reverse().find((v) => v <= lo * (1 + 1e-9)) ?? clean[0]!;
  const max = clean.find((v) => v >= hi * (1 - 1e-9)) ?? clean[clean.length - 1]!;
  return { ticks: clean.filter((v) => v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)), min, max };
}

function logMapper(min: number, max: number, start: number, end: number, ticks: readonly number[]): AxisMapper {
  const a = Math.log10(min);
  const b = Math.log10(max);
  const toMm = (v: number) => start + ((Math.log10(Math.max(v, 1e-300)) - a) / (b - a || 1)) * (end - start);
  return {
    scale: 'log10',
    domainMin: min,
    domainMax: max,
    rangeStartMm: start,
    rangeEndMm: end,
    toMm,
    ticks: ticks.map((v) => ({ value: v, positionMm: toMm(v), label: formatTickNumber(v), major: true })),
  };
}

export interface ForestRenderInput {
  table: DataTable;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

/** "1.23 [0.91, 1.66]" (estimate only when the interval is missing). */
export function forestValueText(r: Pick<ForestRow, 'estimate' | 'lower' | 'upper'>, decimals: number): string {
  const e = fmtFigureNumber(r.estimate, decimals);
  return Number.isFinite(r.lower) && Number.isFinite(r.upper)
    ? `${e} [${fmtFigureNumber(r.lower, decimals)}, ${fmtFigureNumber(r.upper, decimals)}]`
    : e;
}

export function buildForestScene(input: ForestRenderInput): SceneDocument {
  const spec = input.spec;
  const opts: ForestPlotOptions = spec?.forest ?? {};
  const typo = figureTypography(spec, input.typography);
  const doc = startFigureScene(spec, input.table.name, typo);
  const data = forestData(input.table, opts);
  if (!data) return figureMessage(doc, 'Needs an estimate column and its lower and upper limits', typo);
  if (data.rows.length === 0) return figureMessage(doc, 'No rows to draw', typo);

  const W = doc.widthMm;
  const H = doc.heightMm;
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const decimals = opts.decimals ?? 2;
  const showValues = opts.showValues !== false;
  const colour = opts.color ?? typo.inkColor;
  const n = data.rows.length;

  const xLabel = data.estimateColumn.name;
  const xSpec = figureAxisSpec(spec?.xAxis, xLabel);
  const top = figureTopMargin(spec, W, typo) + (showValues ? textH * 1.4 : 0.5);
  const bottom = axisMarginsMm(typo, [], false, Boolean(xSpec.label)).bottom;
  const plotH = Math.max(6, H - top - bottom);
  const rowH = plotH / n;
  const rowPt = Math.max(5, Math.min(pt, (rowH * 0.92) / PT_TO_MM));
  const labelW = Math.min(W * 0.32, maxOfAll(0, data.rows.map((r) => estimateTextWidthMm(r.label, rowPt, r.heading))));
  const values = data.rows.map((r) => (r.heading ? '' : forestValueText(r, decimals)));
  const header = `${data.estimateColumn.name} [CI]`;
  const valuesW = showValues ? Math.min(W * 0.34, maxOfAll(0, values.map((v) => estimateTextWidthMm(v, rowPt)))) + 2.0 : 0;
  const left = 1.0 + labelW + 2.0;
  const box: PlotBoxMm = { x: left, y: top, width: Math.max(10, W - left - valuesW - 1.0), height: plotH };
  const targetTicks = Math.max(2, Math.min(6, Math.round(box.width / 12)));

  // X range: every limit and the reference, with a little room.
  const xs: number[] = [];
  for (const r of data.rows) for (const v of [r.estimate, r.lower, r.upper]) if (Number.isFinite(v)) xs.push(v);
  if (data.reference !== null) xs.push(data.reference);
  let xAxis: AxisMapper;
  if (data.logScale) {
    const pos = xs.filter((v) => v > 0);
    const lo = pos.reduce((m, v) => Math.min(m, v), Infinity);
    const hi = pos.reduce((m, v) => Math.max(m, v), -Infinity);
    const userMin = spec?.xAxis?.min && spec.xAxis.min > 0 ? spec.xAxis.min : null;
    const userMax = spec?.xAxis?.max && spec.xAxis.max > 0 ? spec.xAxis.max : null;
    const t = forestLogTicks(userMin ?? lo, userMax ?? (hi > lo ? hi : lo * 2));
    const min = userMin ?? t.min;
    const max = userMax ?? t.max;
    xAxis = logMapper(min, max, box.x, box.x + box.width, t.ticks.filter((v) => v >= min * (1 - 1e-9) && v <= max * (1 + 1e-9)));
  } else {
    const lo = xs.reduce((m, v) => Math.min(m, v), Infinity);
    const hi = xs.reduce((m, v) => Math.max(m, v), -Infinity);
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.05;
    xAxis = createAxisMapper(lo - pad, hi + pad, box.x, box.x + box.width, xSpec, targetTicks);
  }
  const yAxis = createAxisMapper(0, 1, box.y + box.height, box.y, { style: 'hidden' }, 2);
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xAxis.domainMin, max: xAxis.domainMax, scale: data.logScale ? 'log10' : 'linear' },
  };
  renderAxesToScene(doc, box, xAxis, yAxis, xSpec, { style: 'hidden' }, typo);
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);
  const clipId = registerPlotClip(doc, `forest-${spec?.id ?? input.table.id}`, box);

  const xMin = Math.min(xAxis.rangeStartMm, xAxis.rangeEndMm);
  const xMax = Math.max(xAxis.rangeStartMm, xAxis.rangeEndMm);
  const clampX = (v: number) => Math.min(xMax, Math.max(xMin, v));

  // Line of no effect.
  if (data.reference !== null) {
    const x = xAxis.toMm(data.reference);
    if (x >= xMin - 0.01 && x <= xMax + 0.01) {
      getOrCreateLayer(doc, 'grid').nodes.push({
        kind: 'line',
        x1: x,
        y1: box.y,
        x2: x,
        y2: box.y + box.height,
        stroke: typo.mutedColor,
        strokeWidth: 0.5 * PT_TO_MM,
        strokeDasharray: [1.2, 1.0],
        dataAttr: { role: 'forest-reference', value: String(data.reference) },
      });
    }
  }

  // Rows.
  const bars = getOrCreateLayer(doc, 'error-bars');
  const marks = getOrCreateLayer(doc, 'data-points');
  const labels = getOrCreateLayer(doc, 'axes');
  const ann = getOrCreateLayer(doc, 'annotations');
  const lineW = 0.75 * PT_TO_MM;
  const size = (opts.markerSizePt ?? 5) * PT_TO_MM;
  const wMax = maxOfAll(0, data.rows.map((r) => (Number.isFinite(r.weight) && r.weight > 0 ? r.weight : 0)));
  data.rows.forEach((r, k) => {
    const y = box.y + (k + 0.5) * rowH;
    labels.nodes.push({
      kind: 'text',
      x: 1.0,
      y,
      text: fitTextMm(r.label, rowPt, labelW + 0.5, r.heading),
      fontFamily: typo.fontFamily,
      fontSizePt: rowPt,
      fontWeight: r.heading ? 'bold' : 'normal',
      fill: typo.inkColor,
      textAnchor: 'start',
      dominantBaseline: 'central',
      dataAttr: { role: r.heading ? 'forest-heading' : 'forest-label', row: String(r.row) },
    });
    if (r.heading) return;
    if (Number.isFinite(r.lower) && Number.isFinite(r.upper)) {
      const a = xAxis.toMm(r.lower);
      const b = xAxis.toMm(r.upper);
      const x1 = clampX(Math.min(a, b));
      const x2 = clampX(Math.max(a, b));
      if (x2 > x1) {
        bars.nodes.push({ kind: 'line', x1, y1: y, x2, y2: y, stroke: colour, strokeWidth: lineW, dataAttr: { role: 'forest-ci', row: String(r.row) } });
      }
      // Arrow heads where the interval runs off the axis.
      const head = 1.1;
      const half = 0.55;
      if (Math.min(a, b) < xMin - 0.01) {
        bars.nodes.push({ kind: 'polygon', points: [[xMin, y], [xMin + head, y - half], [xMin + head, y + half]], fill: colour, stroke: 'none', dataAttr: { role: 'forest-ci-arrow' } });
      }
      if (Math.max(a, b) > xMax + 0.01) {
        bars.nodes.push({ kind: 'polygon', points: [[xMax, y], [xMax - head, y - half], [xMax - head, y + half]], fill: colour, stroke: 'none', dataAttr: { role: 'forest-ci-arrow' } });
      }
    }
    const x = xAxis.toMm(r.estimate);
    const scale = wMax > 0 && Number.isFinite(r.weight) && r.weight > 0 ? Math.max(0.35, Math.sqrt(r.weight / wMax)) : wMax > 0 ? 0.35 : 1;
    const s = size * scale;
    marks.nodes.push({
      kind: 'rect',
      x: x - s / 2,
      y: y - s / 2,
      width: s,
      height: s,
      fill: colour,
      stroke: 'none',
      clipId,
      dataAttr: { role: 'forest-marker', row: String(r.row) },
    });
    if (showValues) {
      ann.nodes.push({
        kind: 'text',
        x: box.x + box.width + 2.0,
        y,
        text: values[k]!,
        fontFamily: typo.fontFamily,
        fontSizePt: rowPt,
        fill: typo.inkColor,
        textAnchor: 'start',
        dominantBaseline: 'central',
        dataAttr: { role: 'forest-value', row: String(r.row) },
      });
    }
  });
  if (showValues) {
    // The header may run past the values; it shrinks to fit the figure.
    const room = W - (box.x + box.width + 2.0) - 0.5;
    const headerW = estimateTextWidthMm(header, pt);
    ann.nodes.push({
      kind: 'text',
      x: box.x + box.width + 2.0,
      y: box.y - textH * 0.45,
      text: header,
      fontFamily: typo.fontFamily,
      fontSizePt: headerW > room && room > 0 ? Math.max(5, (pt * room) / headerW) : pt,
      fill: typo.inkColor,
      textAnchor: 'start',
      dataAttr: { role: 'forest-values-header' },
    });
  }

  const axes = { xToMm: xAxis.toMm, yToMm: (v: number) => box.y + box.height - v * box.height };
  renderSimpleReferenceLines(doc, spec?.referenceLines?.filter((l) => l.axis === 'x'), box, axes, typo);
  renderFigureAnnotations(doc, spec?.annotations, typo, { x: xAxis.toMm, y: axes.yToMm });
  return doc;
}
