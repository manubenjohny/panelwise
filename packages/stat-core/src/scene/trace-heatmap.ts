/**
 * Recording heatmap (`trace.display === 'heatmap'`): one row per sweep or ROI, time across, the
 * value as colour, e.g. ΔF/F₀ of every cell in a calcium-imaging field, sorted by when or how
 * strongly each responds. A colour bar gives the scale; time has a scale bar or an axis.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { HeatmapColourMap, TraceHeatmapOptions } from '../schema/trace-types.js';
import { processTraceSet, type ProcessedTraceSweep } from '../traces/processing.js';
import { TRACE_TIME_UNIT_LABEL } from '../traces/samples.js';
import { colourBarWidthMm, heatmapImageNode, heatmapLimits, renderColourBar } from './heatmap-colour.js';
import {
  DEFAULT_TYPOGRAPHY,
  computeTitleLayout,
  createAxisMapper,
  estimateTextWidthMm,
  renderAxesToScene,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type SceneAxisSpec,
  type TypographySpec,
} from './layout.js';
import { eventOverlayHeightMm, renderEventMarks, renderSimpleReferenceLines, type OverlayAxes } from './plot-overlays.js';
import { renderTraceScaleBars, traceScaleBarMargins } from './trace-scale-bars.js';
import type { TracePlotRenderInput } from './trace-plot.js';
import { PT_TO_MM, createEmptySceneDocument, getOrCreateLayer, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

/** Order of the rows: indices into `sweeps`. */
export function traceHeatmapOrder(
  sweeps: readonly ProcessedTraceSweep[],
  sort: TraceHeatmapOptions['sort'],
  i0: number,
  i1: number,
): number[] {
  const idx = sweeps.map((_, i) => i);
  if (!sort || sort === 'none') return idx;
  if (sort === 'value') return idx.sort((a, b) => (sweeps[a]!.value ?? a) - (sweeps[b]!.value ?? b) || a - b);
  const peak = sweeps.map((s) => {
    let best = -Infinity;
    let at = Infinity;
    for (let i = i0; i <= Math.min(i1, s.y.length - 1); i++) {
      const v = s.y[i]!;
      if (Number.isFinite(v) && v > best) {
        best = v;
        at = i;
      }
    }
    return { best, at };
  });
  return sort === 'peak'
    ? idx.sort((a, b) => peak[b]!.best - peak[a]!.best || a - b)
    : idx.sort((a, b) => peak[a]!.at - peak[b]!.at || a - b);
}

export function buildTraceHeatmapScene(input: TracePlotRenderInput): SceneDocument {
  const { set } = input;
  const spec = input.spec;
  const opts = spec?.trace ?? { display: 'heatmap' as const };
  const hm: TraceHeatmapOptions = opts.heatmap ?? {};
  const map: HeatmapColourMap = hm.colourMap ?? 'viridis';
  const widthMm = spec?.widthMm ?? 60;
  const heightMm = spec?.heightMm ?? 40;
  const fontSizePt = spec?.fontSizePt ?? DEFAULT_TYPOGRAPHY.tickLabelSizePt;
  const typo: TypographySpec = {
    ...DEFAULT_TYPOGRAPHY,
    fontFamily: spec?.fontFamily ?? DEFAULT_TYPOGRAPHY.fontFamily,
    tickLabelSizePt: spec?.tickLabelSizePt ?? fontSizePt,
    axisTitleSizePt: spec?.axisTitleSizePt ?? fontSizePt,
    legendSizePt: fontSizePt,
    annotationSizePt: fontSizePt,
    titleSizePt: spec?.titleSizePt ?? fontSizePt + 1,
    ...input.typography,
  };
  const axisStyle = spec?.axisStyle ?? 'scale_bars';
  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? set.name, journalPreset: spec?.journalPreset },
  });
  getOrCreateLayer(doc, 'background').nodes.push({ kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: typo.backgroundColor });

  const processed = processTraceSet(set, { channelId: opts.channelId, forDisplay: true });
  const sweeps = processed.sweeps;
  const n = sweeps.length > 0 ? maxOfAll(sweeps.map((s) => s.y.length)) : 0;
  const tEnd = processed.t0 + Math.max(0, n - 1) * processed.dt;
  const xMin = spec?.xAxis?.min ?? processed.t0;
  const xMax = spec?.xAxis?.max ?? (tEnd > xMin ? tEnd : xMin + 1);
  const dt = processed.dt || 1;
  const i0 = Math.max(0, Math.floor((xMin - processed.t0) / dt));
  const i1 = Math.min(n - 1, Math.ceil((xMax - processed.t0) / dt));
  const order = traceHeatmapOrder(sweeps, hm.sort, i0, i1);
  const rows = order.map((i) => sweeps[i]!);

  // Colour limits from what is shown.
  const shown: number[] = [];
  for (const s of rows) for (let i = i0; i <= Math.min(i1, s.y.length - 1); i++) shown.push(s.y[i]!);
  const lim = heatmapLimits(shown, map, hm.min, hm.max);
  const unit = processed.unit;
  const barLabel = hm.label ?? `${processed.channelName}${unit && !processed.channelName.includes(unit) ? ` (${unit})` : ''}`;

  // Layout
  const pt = typo.tickLabelSizePt;
  const textH = pt * PT_TO_MM;
  const rowWord = set.modality === 'imaging' ? 'Cell' : 'Sweep';
  const timeUnitLabel = TRACE_TIME_UNIT_LABEL[processed.timeUnit];
  const titleLayout = computeTitleLayout(spec?.showTitle ? spec.title : undefined, widthMm, typo);
  const overlayTop = eventOverlayHeightMm(spec, typo);
  const marginTop = Math.max(titleLayout.marginTopMm * (spec?.showTitle ? 1 : 0) + overlayTop, 1.5);
  const marginBottom = axisStyle === 'axes' ? 11 : axisStyle === 'scale_bars' && spec?.scaleBars?.showX !== false ? traceScaleBarMargins('', typo).bottom : 1.5;
  const plotH = Math.max(6, heightMm - marginTop - marginBottom);
  const rowH = rows.length > 0 ? plotH / rows.length : plotH;
  const mode = hm.rowLabels ?? 'auto';
  const names = mode === 'names' || (mode === 'auto' && rows.length > 0 && rows.length <= 16 && rowH >= textH * 0.9);
  const numbers = !names && mode !== 'none' && rows.length > 0;
  const rowPt = names ? Math.min(pt, Math.max(5, (rowH * 0.85) / PT_TO_MM)) : pt;
  // A family of steps is named by its values ("−80 mV"), anything else by its own name.
  const byValue = rows.length > 0 && rows.every((r) => typeof r.value === 'number' && Number.isFinite(r.value));
  // A word every name starts with ("Sweep −80 mV", "ROI 12") says nothing: leave it out.
  const firstWord = rows[0]?.label.match(/^\S+\s+/)?.[0] ?? '';
  const shared = firstWord && rows.length > 1 && rows.every((r) => r.label.startsWith(firstWord) && r.label.length > firstWord.length) ? firstWord.length : 0;
  const rowName = (r: ProcessedTraceSweep) =>
    byValue
      ? `${String(Math.round(r.value! * 1000) / 1000).replace('-', '−')}${set.sweepValueUnit ? ` ${set.sweepValueUnit}` : ''}`
      : r.label.slice(shared).replace(/^-(?=\d)/, '−');
  const nameW = names ? Math.min(22, maxOfAll(rows.map((r) => estimateTextWidthMm(rowName(r), rowPt)))) : 0;
  const numberW = numbers ? estimateTextWidthMm(String(rows.length), pt) + 1.4 + textH * 1.3 : 0;
  const namesTitle = names && shared > 0 && !byValue ? firstWord.trim() : '';
  const marginLeft = names ? nameW + 1.6 + (namesTitle ? textH * 1.4 : 0) : numbers ? numberW + 1.2 : 1.5;
  const marginRight = colourBarWidthMm(lim.min, lim.max, barLabel, typo) + 2;
  const box: PlotBoxMm = { x: marginLeft, y: marginTop, width: Math.max(10, widthMm - marginLeft - marginRight), height: plotH };
  const xToMm = (t: number) => box.x + ((t - xMin) / (xMax - xMin)) * box.width;
  const yToMm = (v: number) => box.y + box.height - v * box.height; // not used for data
  const axes: OverlayAxes = { xToMm, yToMm };
  doc.metadata = { ...doc.metadata, plotBoxMm: box, xDomain: { min: xMin, max: xMax, scale: 'linear' } };
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);

  // The grid: one column per ~0.085 mm (300 dpi), each the mean of its samples.
  if (rows.length > 0 && i1 >= i0) {
    const samples = i1 - i0 + 1;
    const cols = Math.max(1, Math.min(samples, Math.round(box.width * 12)));
    const grid = rows.map((s) => {
      const out = new Float64Array(cols);
      for (let c = 0; c < cols; c++) {
        const a = i0 + Math.floor((c * samples) / cols);
        const b = Math.max(a, i0 + Math.floor(((c + 1) * samples) / cols) - 1);
        let sum = 0;
        let k = 0;
        for (let i = a; i <= Math.min(b, s.y.length - 1); i++) {
          const v = s.y[i]!;
          if (Number.isFinite(v)) {
            sum += v;
            k++;
          }
        }
        out[c] = k > 0 ? sum / k : NaN;
      }
      return out;
    });
    // The image spans the samples' own time range within the plot.
    const tA = processed.t0 + i0 * dt;
    const tB = processed.t0 + (i1 + 1) * dt;
    const x0 = Math.max(box.x, xToMm(tA));
    const x1 = Math.min(box.x + box.width, xToMm(tB));
    const img = heatmapImageNode({
      grid,
      columns: cols,
      box: { x: x0, y: box.y, width: Math.max(0.1, x1 - x0), height: box.height },
      map,
      min: lim.min,
      max: lim.max,
      id: `trace-heatmap-${spec?.id ?? set.id}`,
    });
    getOrCreateLayer(doc, 'data-points').nodes.push(img);
  } else {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'text',
      x: widthMm / 2,
      y: heightMm / 2,
      text: 'No sweeps',
      fontFamily: typo.fontFamily,
      fontSizePt: typo.annotationSizePt,
      fill: typo.mutedColor,
      textAnchor: 'middle',
    });
  }

  // Rows: names, or numbers with what they are.
  const axesLayer = getOrCreateLayer(doc, 'axes');
  if (names) {
    rows.forEach((r, k) => {
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - 1.2,
        y: box.y + (k + 0.5) * rowH,
        text: rowName(r),
        fontFamily: typo.fontFamily,
        fontSizePt: rowPt,
        fill: typo.inkColor,
        textAnchor: 'end',
        dominantBaseline: 'central',
        dataAttr: { role: 'heatmap-row-label' },
      });
    });
    if (namesTitle) {
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - nameW - 1.6 - textH * 0.7,
        y: box.y + box.height / 2,
        text: namesTitle,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: typo.inkColor,
        textAnchor: 'middle',
        dominantBaseline: 'central',
        rotateDeg: -90,
        dataAttr: { role: 'heatmap-row-title' },
      });
    }
  } else if (numbers) {
    const ticks = rows.length === 1 ? [1] : [1, rows.length];
    for (const t of ticks) {
      const y = box.y + (t - 0.5) * rowH;
      axesLayer.nodes.push({
        kind: 'text',
        x: box.x - 1.0,
        y,
        text: String(t),
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: typo.inkColor,
        textAnchor: 'end',
        dominantBaseline: 'central',
        dataAttr: { role: 'heatmap-row-number' },
      });
    }
    axesLayer.nodes.push({
      kind: 'text',
      x: box.x - numberW + textH * 0.55,
      y: box.y + box.height / 2,
      text: hm.sort && hm.sort !== 'none' ? `${rowWord}s (sorted)` : `${rowWord}s`,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: -90,
      dataAttr: { role: 'heatmap-row-title' },
    });
  }

  // Time: an axis or a scale bar.
  if (axisStyle === 'axes') {
    const xSpec: SceneAxisSpec = { label: spec?.xAxis?.title || `Time (${timeUnitLabel})`, min: xMin, max: xMax, showGrid: false };
    const ySpec: SceneAxisSpec = { min: 0, max: 1, style: 'hidden' };
    const xAxis = createAxisMapper(xMin, xMax, box.x, box.x + box.width, xSpec, 5);
    const yAxis = createAxisMapper(0, 1, box.y + box.height, box.y, ySpec, 2);
    renderAxesToScene(doc, box, xAxis, yAxis, xSpec, ySpec, typo);
  } else if (axisStyle === 'scale_bars' && spec?.scaleBars?.showX !== false) {
    renderTraceScaleBars(doc, {
      box,
      xToMm,
      yToMm,
      xSpan: xMax - xMin,
      ySpan: 1,
      xUnit: timeUnitLabel,
      yUnit: '',
      spec: { ...spec?.scaleBars, showY: false },
      typo,
      showY: false,
      idPrefix: 'trace',
    });
  }

  renderSimpleReferenceLines(doc, spec?.referenceLines?.filter((l) => l.axis === 'x'), box, axes, typo);
  renderColourBar(doc, { box, x: box.x + box.width + 2, map, min: lim.min, max: lim.max, label: barLabel, typo, idPrefix: 'trace-heatmap' });
  renderEventMarks(doc, spec, box, axes, typo, box.y - 0.4);
  return doc;
}
