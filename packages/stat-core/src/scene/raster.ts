/**
 * Event raster (`PlotSpec.kind === 'raster'`): each column of a column (or multiple-variables)
 * table is one trial or cell and its values are event times (spikes, calcium events, licks).
 * One row of short vertical ticks per trial, in table order or sorted by first event / number
 * of events, an optional shaded stimulus window, and a time axis or scale bar (as on trace
 * graphs). Rows are named when the names fit, else numbered like the recording heatmap.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { AxisDisplayStyle, DataTable, PlotSpec, RasterPlotOptions } from '../schema/types.js';
import {
  axisMarginsMm,
  figureAxisSpec,
  figureMessage,
  figureTopMargin,
  figureTypography,
  renderFigureAnnotations,
  startFigureScene,
} from './figure-kit.js';
import { tableColumnsView } from './graph-types.js';
import {
  createAxisMapper,
  estimateTextWidthMm,
  renderAxesToScene,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type TypographySpec,
} from './layout.js';
import { eventOverlayHeightMm, renderEventMarks, renderShadedRegions, renderSimpleReferenceLines, type OverlayAxes } from './plot-overlays.js';
import { renderTraceScaleBars, traceScaleBarMargins } from './trace-scale-bars.js';
import { PT_TO_MM, getOrCreateLayer, type PathCommand, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface RasterRow {
  /** Column of the table (0-based, among its numeric columns). */
  column: number;
  id: string;
  name: string;
  /** Event times inside the time range, in order. */
  events: number[];
}

export interface RasterData {
  /** Rows top to bottom as drawn. */
  rows: RasterRow[];
  /** "Time (s)", from the table's quantity and unit. */
  timeTitle: string;
  timeUnit: string;
  /** What a row is ("Trial", "Cell"…). */
  rowWord: string;
  tMin: number;
  tMax: number;
}

/** Rows of an event raster (null when the table has no numeric columns). */
export function rasterData(table: DataTable, spec?: Partial<PlotSpec>): RasterData | null {
  const view = tableColumnsView(table);
  if (!view || view.numeric.length === 0) return null;
  const opts: RasterPlotOptions = spec?.raster ?? {};
  const all = view.numeric.map((c, k) => ({
    column: k,
    id: c.id,
    name: c.name,
    events: c.values.filter(Number.isFinite).sort((a, b) => a - b),
  }));
  const events = all.flatMap((r) => r.events);
  const stim = opts.stimulus && Number.isFinite(opts.stimulus.start) && Number.isFinite(opts.stimulus.end) ? opts.stimulus : null;
  const ends = [...events, ...(stim ? [stim.start, stim.end] : [])];
  // Running min / max: a spread of every event time overflows the call stack on long recordings.
  let tMin = spec?.xAxis?.min ?? (ends.length ? ends.reduce((m, v) => Math.min(m, v), Infinity) : 0);
  let tMax = spec?.xAxis?.max ?? (ends.length ? ends.reduce((m, v) => Math.max(m, v), -Infinity) : 1);
  if (!(tMax > tMin)) {
    const c = tMin;
    tMin = c - 0.5;
    tMax = c + 0.5;
  }
  const rows = all.map((r) => ({ ...r, events: r.events.filter((t) => t >= tMin && t <= tMax) }));
  const sort = opts.sort ?? 'none';
  if (sort === 'first_event') {
    rows.sort((a, b) => (a.events[0] ?? Infinity) - (b.events[0] ?? Infinity) || a.column - b.column);
  } else if (sort === 'count') {
    rows.sort((a, b) => b.events.length - a.events.length || a.column - b.column);
  }
  const quantity = 'yTitle' in table && table.yTitle ? table.yTitle : 'Time';
  const unit = ('yUnits' in table && table.yUnits) || view.numeric[0]?.units || '';
  const first = rows[0]?.name.match(/^(\p{L}+)\s*\d/u)?.[1] ?? '';
  const rowWord = first && rows.every((r) => r.name.startsWith(first)) ? first : 'Trial';
  return { rows, timeTitle: unit ? `${quantity} (${unit})` : quantity, timeUnit: unit, rowWord, tMin, tMax };
}

export interface RasterRenderInput {
  table: DataTable;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
}

/** How the time axis is drawn: the x axis's own style, else the graph-wide style of older files. */
export function rasterTimeStyle(spec?: Partial<PlotSpec>): AxisDisplayStyle {
  return spec?.xAxis?.style ?? (spec?.axisStyle === 'scale_bars' ? 'scale_bar' : spec?.axisStyle === 'none' ? 'hidden' : 'axis');
}

export function buildRasterScene(input: RasterRenderInput): SceneDocument {
  const spec = input.spec;
  const opts: RasterPlotOptions = spec?.raster ?? {};
  const typo = figureTypography(spec, input.typography);
  const doc = startFigureScene(spec, input.table.name, typo);
  const data = rasterData(input.table, spec);
  if (!data) return figureMessage(doc, 'Needs columns of event times', typo);

  const W = doc.widthMm;
  const H = doc.heightMm;
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const rows = data.rows;
  const style = rasterTimeStyle(spec);
  const stim = opts.stimulus && Number.isFinite(opts.stimulus.start) && Number.isFinite(opts.stimulus.end) ? opts.stimulus : null;
  const xSpec = figureAxisSpec(spec?.xAxis, data.timeTitle);

  const top = figureTopMargin(spec, W, typo) + eventOverlayHeightMm(spec, typo) + (stim?.label ? textH + 0.8 : 0);
  const bottom =
    style === 'axis' ? axisMarginsMm(typo, [], false, Boolean(xSpec.label)).bottom : style === 'scale_bar' ? traceScaleBarMargins('', typo).bottom : 1.5;
  const plotH = Math.max(6, H - top - bottom);
  const rowH = rows.length > 0 ? plotH / rows.length : plotH;

  // Row labels: names when they fit, else the first and last number.
  const mode = opts.rowLabels ?? 'auto';
  const shared = rows.length > 1 && rows.every((r) => r.name.startsWith(data.rowWord) && r.name.length > data.rowWord.length) ? data.rowWord.length : 0;
  const rowName = (name: string) => name.slice(shared).trim() || name;
  const names = mode === 'names' || (mode === 'auto' && rows.length > 0 && rows.length <= 16 && rowH >= textH * 0.9);
  const numbers = !names && mode !== 'none' && rows.length > 0;
  const rowPt = names ? Math.min(pt, Math.max(5, (rowH * 0.85) / PT_TO_MM)) : pt;
  const nameW = names ? Math.min(22, maxOfAll(rows.map((r) => estimateTextWidthMm(rowName(r.name), rowPt)))) : 0;
  const plural = `${data.rowWord}s`;
  const numberW = numbers ? estimateTextWidthMm(String(rows.length), pt) + 1.4 + textH * 1.3 : 0;
  const namesTitle = names && shared > 0 ? plural : '';
  const left = names ? nameW + 1.6 + (namesTitle ? textH * 1.4 : 0) + 0.6 : numbers ? numberW + 1.2 : 1.5;
  const right = style === 'scale_bar' ? traceScaleBarMargins('', typo).right * 0.5 + 1.5 : 3;
  const box: PlotBoxMm = { x: left, y: top, width: Math.max(10, W - left - right), height: plotH };

  // Time → mm: a nice axis range, or exactly the data range under a scale bar.
  const xAxis = style === 'axis' ? createAxisMapper(data.tMin, data.tMax, box.x, box.x + box.width, xSpec, 5) : null;
  const t0 = xAxis ? xAxis.domainMin : data.tMin;
  const t1 = xAxis ? xAxis.domainMax : data.tMax;
  const xToMm = xAxis ? xAxis.toMm : (t: number) => box.x + ((t - t0) / (t1 - t0 || 1)) * box.width;
  const yToMm = (v: number) => box.y + box.height - v * box.height;
  const axes: OverlayAxes = { xToMm, yToMm };
  doc.metadata = { ...doc.metadata, plotBoxMm: box, xDomain: { min: t0, max: t1, scale: 'linear' } };
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);

  // Stimulus window behind the ticks.
  if (stim) {
    const a = Math.max(box.x, Math.min(xToMm(stim.start), xToMm(stim.end)));
    const b = Math.min(box.x + box.width, Math.max(xToMm(stim.start), xToMm(stim.end)));
    if (b > a) {
      getOrCreateLayer(doc, 'background').nodes.push({
        kind: 'rect',
        x: a,
        y: box.y,
        width: b - a,
        height: box.height,
        fill: '#9A9AA3',
        fillOpacity: 0.18,
        stroke: 'none',
        dataAttr: { role: 'raster-stimulus' },
      });
      if (stim.label) {
        getOrCreateLayer(doc, 'annotations').nodes.push({
          kind: 'text',
          x: (a + b) / 2,
          y: box.y - 0.7,
          text: stim.label,
          fontFamily: typo.fontFamily,
          fontSizePt: pt,
          fill: typo.inkColor,
          textAnchor: 'middle',
          dataAttr: { role: 'raster-stimulus-label' },
        });
      }
    }
  }
  renderShadedRegions(doc, spec, box, axes, typo);

  // One path of ticks per row.
  if (rows.length === 0 || rows.every((r) => r.events.length === 0)) {
    figureMessage(doc, 'No event times in this range', typo);
  }
  const frac = Math.min(1, Math.max(0.05, opts.tickHeight ?? 0.8));
  const tickW = (opts.tickWidthPt ?? 0.75) * PT_TO_MM;
  const colour = opts.color ?? typo.inkColor;
  const layer = getOrCreateLayer(doc, 'data-points');
  rows.forEach((r, k) => {
    if (r.events.length === 0) return;
    const yc = box.y + (k + 0.5) * rowH;
    const half = (rowH * frac) / 2;
    const cmds: PathCommand[] = [];
    for (const t of r.events) {
      const x = xToMm(t);
      cmds.push({ op: 'M', x, y: yc - half }, { op: 'L', x, y: yc + half });
    }
    layer.nodes.push({
      kind: 'path',
      commands: cmds,
      fill: 'none',
      stroke: colour,
      strokeWidth: tickW,
      strokeLinecap: 'butt',
      dataAttr: { role: 'raster-row', column: String(r.column), events: String(r.events.length) },
    });
  });

  // Row names, or numbers with what the rows are.
  const axesLayer = getOrCreateLayer(doc, 'axes');
  const sorted = (opts.sort ?? 'none') !== 'none';
  if (names) {
    rows.forEach((r, k) => {
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - 1.2,
        y: box.y + (k + 0.5) * rowH,
        text: rowName(r.name),
        fontFamily: typo.fontFamily,
        fontSizePt: rowPt,
        fill: typo.inkColor,
        textAnchor: 'end',
        dominantBaseline: 'central',
        dataAttr: { role: 'raster-row-label' },
      });
    });
    if (namesTitle) {
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - nameW - 1.6 - textH * 0.7,
        y: box.y + box.height / 2,
        text: sorted ? `${namesTitle} (sorted)` : namesTitle,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: typo.inkColor,
        textAnchor: 'middle',
        dominantBaseline: 'central',
        rotateDeg: -90,
        dataAttr: { role: 'raster-row-title' },
      });
    }
  } else if (numbers) {
    for (const n of rows.length === 1 ? [1] : [1, rows.length]) {
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - 1.0,
        y: box.y + (n - 0.5) * rowH,
        text: String(n),
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: typo.inkColor,
        textAnchor: 'end',
        dominantBaseline: 'central',
        dataAttr: { role: 'raster-row-number' },
      });
    }
    axesLayer.nodes.push({
      kind: 'text',
      x: box.x - numberW + textH * 0.55,
      y: box.y + box.height / 2,
      text: sorted ? `${plural} (sorted)` : plural,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: -90,
      dataAttr: { role: 'raster-row-title' },
    });
  }

  // Time: an axis or a scale bar.
  if (xAxis) {
    const yAxis = createAxisMapper(0, 1, box.y + box.height, box.y, { style: 'hidden' }, 2);
    renderAxesToScene(doc, box, xAxis, yAxis, { ...xSpec, style: 'axis' }, { style: 'hidden' }, typo);
  } else if (style === 'scale_bar') {
    const bar = spec?.xAxis?.scaleBar;
    const legacy = spec?.scaleBars;
    renderTraceScaleBars(doc, {
      box,
      xToMm,
      yToMm,
      xSpan: t1 - t0,
      ySpan: 1,
      xUnit: bar?.unit ?? legacy?.xUnit ?? data.timeUnit,
      yUnit: '',
      spec: {
        xLength: bar?.length ?? legacy?.xLength,
        xUnit: bar?.unit ?? legacy?.xUnit,
        xLabel: bar?.label ?? legacy?.xLabel,
        position: bar?.position ?? legacy?.position,
        offsetMm: bar?.offsetMm ?? legacy?.offsetMm,
        showY: false,
      },
      typo,
      showY: false,
      idPrefix: 'raster',
    });
  }

  renderSimpleReferenceLines(doc, spec?.referenceLines?.filter((l) => l.axis === 'x'), box, axes, typo);
  renderEventMarks(doc, spec, box, axes, typo, box.y - (stim?.label ? textH + 0.8 : 0) - 0.4);
  renderFigureAnnotations(doc, spec?.annotations, typo, { x: xToMm, y: yToMm });
  return doc;
}
