/**
 * Trace graph (`PlotSpec.kind === 'trace'`): representative recordings drawn as lines with
 * calibrated scale bars instead of axes (axes optional), mean ± error bands, stacked or
 * colour-ramped sweep families, shaded windows, event bars, tick marks, reference lines and
 * an optional protocol sub-plot.
 *
 * Long recordings are drawn with min/max decimation per horizontal bin (`binsPerMm`): the
 * default keeps print fidelity (≥ 4 samples per 0.1 mm); interactive views pass a lower
 * density. Peaks are never dropped.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { PlotSpec } from '../schema/types.js';
import type { TraceErrorKind, TracePlotOptions, TraceSet } from '../schema/trace-types.js';
import {
  averageErrorArray,
  displayTraceAverage,
  processTraceSet,
  timeWindowToIndices,
  type ProcessedTraceAverage,
  type ProcessedTraces,
} from '../traces/processing.js';
import { minMaxDecimate, TRACE_EXPORT_BINS_PER_MM } from '../traces/decimate.js';
import { primaryTraceChannel, decodeSamples, TRACE_TIME_UNIT_LABEL } from '../traces/samples.js';
import { traceProtocolWaveforms } from '../traces/stimulus.js';
import { drawnTraceSweeps } from '../traces/exemplar.js';
import { buildTraceHeatmapScene } from './trace-heatmap.js';
import {
  DEFAULT_TYPOGRAPHY,
  computeTitleLayout,
  createAxisMapper,
  estimateTextWidthMm,
  measuringIn,
  registerPlotClip,
  renderAxesToScene,
  renderPlotTitleToScene,
  type PlotBoxMm,
  type SceneAxisSpec,
  type TypographySpec,
} from './layout.js';
import {
  eventOverlayHeightMm,
  renderEventMarks,
  renderShadedRegions,
  renderSimpleReferenceLines,
  type OverlayAxes,
} from './plot-overlays.js';
import {
  niceTraceBarLength,
  formatTraceBarLabel,
  renderTraceScaleBars,
  renderTraceVerticalBar,
  traceScaleBarMargins,
} from './trace-scale-bars.js';
import {
  PT_TO_MM,
  createEmptySceneDocument,
  getOrCreateLayer,
  type PathCommand,
  type SceneDocument,
} from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

export interface TracePlotRenderInput {
  set: TraceSet;
  spec?: Partial<PlotSpec>;
  typography?: Partial<TypographySpec>;
  /** Min/max bins per mm of plot width. Default: print fidelity (20 bins = 40 points per mm). */
  binsPerMm?: number;
}

export const DEFAULT_TRACE_PLOT_OPTIONS: TracePlotOptions = {
  display: 'overlay',
  error: 'auto',
  errorOpacity: 0.25,
  lineWidthPt: 0.5,
};

/** White space above and below the protocol inside its own drawing, as a fraction of its range. */
const PROTOCOL_PAD_FRACTION = 0.08;

const RAMPS: Record<NonNullable<TracePlotOptions['colourRamp']>, readonly string[]> = {
  viridis: ['#440154', '#3B528B', '#21918C', '#5EC962', '#C8D932'],
  magma: ['#000004', '#51127C', '#B73779', '#FC8961', '#F3C86B'],
  greys: ['#111114', '#B4B4BA'],
  blues: ['#08306B', '#2171B5', '#6BAED6', '#BDD7EE'],
};

function hexToRgb(h: string): [number, number, number] {
  const s = h.replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** Colour at position t ∈ [0, 1] of a sequential ramp. */
export function traceRampColor(ramp: NonNullable<TracePlotOptions['colourRamp']>, t: number): string {
  const stops = RAMPS[ramp] ?? RAMPS.viridis;
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(stops[i]!);
  const b = hexToRgb(stops[i + 1]!);
  const c = a.map((v, k) => Math.round(v + (b[k]! - v) * f));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

interface DrawnLine {
  id: string;
  y: ArrayLike<number>;
  color: string;
  widthMm: number;
  offset: number;
  opacity?: number;
  role: string;
}

/** Effective error kind of a trace graph. */
export function resolveTraceError(opts: TracePlotOptions, processed: ProcessedTraces): TraceErrorKind {
  const e = opts.error ?? 'auto';
  if (e !== 'auto') return e;
  return processed.average?.error ?? 'none';
}

function pathFromSeries(
  idx: ArrayLike<number>,
  vals: ArrayLike<number>,
  xOf: (i: number) => number,
  yOf: (v: number) => number,
): PathCommand[] {
  const cmds: PathCommand[] = [];
  let pen = false;
  for (let k = 0; k < idx.length; k++) {
    const v = vals[k]!;
    if (!Number.isFinite(v)) {
      pen = false;
      continue;
    }
    const x = xOf(idx[k]!);
    const y = yOf(v);
    cmds.push({ op: pen ? 'L' : 'M', x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 });
    pen = true;
  }
  return cmds;
}

/** Visible sample range of a processed set for an x window. */
function visibleRange(p: ProcessedTraces, xMin: number, xMax: number, n: number): [number, number] {
  const [a, b] = timeWindowToIndices(xMin, xMax, p.t0, p.dt, n);
  return [Math.max(0, a - 1), Math.min(n - 1, b + 1)];
}

function finiteRange(arrs: ReadonlyArray<{ y: ArrayLike<number>; offset: number }>, i0: number, i1: number): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const { y, offset } of arrs) {
    const end = Math.min(i1, y.length - 1);
    for (let i = Math.max(0, i0); i <= end; i++) {
      const v = y[i]!;
      if (!Number.isFinite(v)) continue;
      const w = v + offset;
      if (w < lo) lo = w;
      if (w > hi) hi = w;
    }
  }
  return [lo, hi];
}

/** Command waveform per selected sweep: epochs (piecewise linear) or a command channel. */
function protocolSeries(
  set: TraceSet,
  opts: TracePlotOptions,
  processed: ProcessedTraces,
): { unit: string; name: string; sweeps: Array<{ id: string; t: number[]; v: number[] }> } | null {
  const source = opts.protocolSource ?? (set.protocol ? 'epochs' : set.channels.find((c) => c.role === 'command')?.id);
  if (!source) return null;
  const selectedIds = new Set(drawnTraceSweeps(processed.sweeps, opts.sweepIds).map((s) => s.id));
  if (source === 'epochs') {
    if (!set.protocol) return null;
    const waveforms = traceProtocolWaveforms(set);
    const out: Array<{ id: string; t: number[]; v: number[] }> = [];
    set.sweeps.forEach((sw, i) => {
      if (!selectedIds.has(sw.id)) return;
      const w = waveforms[i] ?? waveforms[0];
      if (!w) return;
      const t: number[] = [];
      const v: number[] = [];
      for (let k = 0; k + 1 < w.length; k += 2) {
        t.push(set.t0 + w[k]!);
        v.push(w[k + 1]!);
      }
      out.push({ id: sw.id, t, v });
    });
    return { unit: set.protocol.unit, name: set.protocol.name, sweeps: out };
  }
  const ch = set.channels.find((c) => c.id === source);
  if (!ch) return null;
  const out: Array<{ id: string; t: number[]; v: number[] }> = [];
  set.sweeps.forEach((sw, i) => {
    if (!selectedIds.has(sw.id)) return;
    const y = decodeSamples(ch.data[i] ?? '');
    // Decimate to ≤ 2000 points; command waveforms are mostly flat.
    const d = minMaxDecimate(y, 0, y.length - 1, 1000);
    out.push({
      id: sw.id,
      t: Array.from(d.index, (k) => set.t0 + k * set.samplingInterval),
      v: Array.from(d.values),
    });
  });
  return { unit: ch.unit, name: ch.name, sweeps: out };
}

interface ProtocolLevelMark {
  t: number;
  v: number;
  above: boolean;
}

/**
 * Where to write a protocol's levels: each held epoch at its middle and each ramp at its end.
 * In a family (same epochs in every sweep) an epoch whose level changes is labelled with its
 * highest value above and its lowest below. Epochs at the holding level are not labelled.
 */
export function protocolLevelMarks(
  sweeps: ReadonlyArray<{ t: number[]; v: number[] }>,
  holding: number,
  xMin: number,
  xMax: number,
): ProtocolLevelMark[] {
  interface Seg {
    t: number;
    v: number;
    up: boolean;
    visible: boolean;
  }
  const segsOf = (s: { t: number[]; v: number[] }): Seg[] => {
    const out: Seg[] = [];
    for (let k = 0; k + 1 < s.t.length; k++) {
      const t0 = s.t[k]!;
      const t1 = s.t[k + 1]!;
      const v0 = s.v[k]!;
      const v1 = s.v[k + 1]!;
      if (!(t1 > t0) || !Number.isFinite(v0) || !Number.isFinite(v1)) continue;
      if (Math.abs(v1 - v0) < 1e-9) {
        const a = Math.max(t0, xMin);
        const b = Math.min(t1, xMax);
        out.push({ t: (a + b) / 2, v: v0, up: v0 >= holding, visible: b > a });
      } else {
        out.push({ t: t1, v: v1, up: v1 > v0, visible: t1 >= xMin && t1 <= xMax });
      }
    }
    return out;
  };
  const all = sweeps.map(segsOf);
  if (all.length === 0) return [];
  const first = all[0]!;
  const groups = all.every((a) => a.length === first.length) ? first.map((_, j) => all.map((a) => a[j]!)) : first.map((seg) => [seg]);
  const marks: ProtocolLevelMark[] = [];
  const written = new Set<number>();
  for (const group of groups) {
    const g = group.filter((s) => s.visible);
    if (g.length === 0) continue;
    let lo = g[0]!;
    let hi = g[0]!;
    for (const s of g) {
      if (s.v < lo.v) lo = s;
      if (s.v > hi.v) hi = s;
    }
    if (hi.v - lo.v < 1e-9) {
      if (Math.abs(hi.v - holding) < 1e-9) continue;
      const key = Math.round(hi.v * 1e6);
      if (written.has(key)) continue;
      written.add(key);
      marks.push({ t: hi.t, v: hi.v, above: hi.up });
    } else {
      marks.push({ t: hi.t, v: hi.v, above: true });
      marks.push({ t: lo.t, v: lo.v, above: false });
    }
  }
  return marks;
}

/** Build a trace graph scene. */
export function buildTracePlotScene(input: TracePlotRenderInput): SceneDocument {
  // its text is measured in its own font
  return measuringIn(input.spec?.fontFamily, () => buildTracePlotSceneIn(input));
}

function buildTracePlotSceneIn(input: TracePlotRenderInput): SceneDocument {
  const { set } = input;
  const spec = input.spec;
  const opts: TracePlotOptions = { ...DEFAULT_TRACE_PLOT_OPTIONS, ...(spec?.trace ?? {}) };
  if (opts.display === 'heatmap') return buildTraceHeatmapScene(input);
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
  const binsPerMm = input.binsPerMm ?? TRACE_EXPORT_BINS_PER_MM;
  const lineWidthMm = (opts.lineWidthPt ?? 0.5) * PT_TO_MM;

  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: typo.backgroundColor,
    defaultFontFamily: typo.fontFamily,
    metadata: { title: spec?.title ?? set.name, journalPreset: spec?.journalPreset },
  });
  getOrCreateLayer(doc, 'background').nodes.push({
    kind: 'rect',
    x: 0,
    y: 0,
    width: widthMm,
    height: heightMm,
    fill: typo.backgroundColor,
  });

  const processed = processTraceSet(set, { channelId: opts.channelId, forDisplay: true });
  const channel = primaryTraceChannel(set, opts.channelId);
  const n = processed.sweeps.length > 0 ? maxOfAll(processed.sweeps.map((s) => s.y.length)) : 0;
  const tEnd = processed.t0 + Math.max(0, n - 1) * processed.dt;
  const xMin = spec?.xAxis?.min ?? processed.t0;
  const xMax = spec?.xAxis?.max ?? (tEnd > xMin ? tEnd : xMin + 1);
  const errKind = resolveTraceError(opts, processed);
  // A chosen subset ("Show only" an example sweep) is drawn on its own, with no mean or band
  // from the sweeps that are hidden.
  const subset = drawnTraceSweeps(processed.sweeps, opts.sweepIds).length < processed.sweeps.length;
  const display = subset && (opts.display === 'mean' || opts.display === 'mean_and_sweeps') ? 'overlay' : opts.display;

  // Mean / dispersion for mean-based modes.
  let average: ProcessedTraceAverage | null = processed.average;
  const needsMean = display === 'mean' || display === 'mean_and_sweeps';
  if (needsMean && !average && processed.sweeps.length > 0) {
    // Averaged at full resolution, then display-decimated (never the mean of decimated sweeps).
    average = displayTraceAverage(set, { channelId: opts.channelId }, errKind === 'none' ? 'sem' : errKind);
  }
  const band = needsMean && average ? averageErrorArray(average, errKind) : null;

  // Lines to draw.
  const ink = opts.color ?? typo.inkColor;
  const lines: DrawnLine[] = [];
  // A subset (e.g. one exemplar) is drawn one by one, in the line colour (overlay, above).
  const sweeps = drawnTraceSweeps(processed.sweeps, opts.sweepIds);
  // An averaged chain overlays its mean, unless example sweeps were chosen to be shown.
  const chainMean = processed.average && !(opts.sweepIds?.length && sweeps.length < processed.sweeps.length) ? processed.average : null;
  if (display === 'mean' && average) {
    lines.push({ id: 'mean', y: average.mean, color: ink, widthMm: lineWidthMm, offset: 0, role: 'trace-mean' });
  } else if (display === 'mean_and_sweeps' && average) {
    for (const sw of sweeps) {
      lines.push({
        id: sw.id,
        y: sw.y,
        color: opts.sweepColor ?? '#BDBDC2',
        widthMm: lineWidthMm,
        offset: 0,
        role: 'trace-sweep',
      });
    }
    lines.push({ id: 'mean', y: average.mean, color: ink, widthMm: lineWidthMm, offset: 0, role: 'trace-mean' });
  } else if (display === 'colour_by_sweep') {
    const order = sweeps
      .map((s, i) => ({ s, i, key: s.value ?? i }))
      .sort((a, b) => (a.key as number) - (b.key as number));
    order.forEach(({ s }, rank) => {
      lines.push({
        id: s.id,
        y: s.y,
        color: traceRampColor(opts.colourRamp ?? 'viridis', order.length > 1 ? rank / (order.length - 1) : 0),
        widthMm: lineWidthMm,
        offset: 0,
        role: 'trace-sweep',
      });
    });
  } else if (display === 'stacked') {
    let offset = opts.stackOffset ?? null;
    if (offset === null || !Number.isFinite(offset)) {
      let maxRange = 0;
      for (const s of sweeps) {
        const [lo, hi] = finiteRange([{ y: s.y, offset: 0 }], 0, s.y.length - 1);
        if (Number.isFinite(hi - lo)) maxRange = Math.max(maxRange, hi - lo);
      }
      offset = maxRange > 0 ? maxRange * 1.1 : 1;
    }
    sweeps.forEach((s, k) => {
      lines.push({ id: s.id, y: s.y, color: ink, widthMm: lineWidthMm, offset: -k * offset!, role: 'trace-sweep' });
    });
  } else {
    // overlay (an averaged chain draws its mean)
    if (chainMean && display === 'overlay') {
      lines.push({ id: 'mean', y: chainMean.mean, color: ink, widthMm: lineWidthMm, offset: 0, role: 'trace-mean' });
    } else {
      for (const s of sweeps) lines.push({ id: s.id, y: s.y, color: ink, widthMm: lineWidthMm, offset: 0, role: 'trace-sweep' });
    }
  }
  const overlayBand =
    display === 'overlay' && chainMean ? averageErrorArray(chainMean, errKind) : null;
  const bandArr = band ?? overlayBand;
  const bandMean = band ? average!.mean : overlayBand ? chainMean!.mean : null;

  // Y domain.
  const [i0, i1] = visibleRange(processed, xMin, xMax, n);
  let [yLo, yHi] = finiteRange(lines, i0, i1);
  if (bandArr && bandMean) {
    const up = Float64Array.from(bandMean, (m, i) => m + (bandArr[i] ?? 0));
    const dn = Float64Array.from(bandMean, (m, i) => m - (bandArr[i] ?? 0));
    const [a, b] = finiteRange([{ y: up, offset: 0 }, { y: dn, offset: 0 }], i0, i1);
    yLo = Math.min(yLo, a);
    yHi = Math.max(yHi, b);
  }
  if (!Number.isFinite(yLo) || !Number.isFinite(yHi)) {
    yLo = 0;
    yHi = 1;
  }
  if (yHi - yLo < 1e-12) {
    yLo -= 0.5;
    yHi += 0.5;
  }
  const pad = (yHi - yLo) * 0.05;
  const yMin = spec?.yAxis?.min ?? yLo - pad;
  const yMax = spec?.yAxis?.max ?? yHi + pad;

  // Protocol
  const proto = opts.showProtocol ? protocolSeries(set, opts, processed) : null;
  const protoPosition = opts.protocolPosition ?? 'below';
  const protoLabels = opts.protocolLabels ?? (protoPosition === 'inset' ? 'levels' : 'scale_bar');
  let pLo = Infinity;
  let pHi = -Infinity;
  for (const s of proto?.sweeps ?? []) {
    for (const v of s.v) {
      if (Number.isFinite(v)) {
        pLo = Math.min(pLo, v);
        pHi = Math.max(pHi, v);
      }
    }
  }
  if (!Number.isFinite(pLo)) {
    pLo = 0;
    pHi = 1;
  }
  if (pHi - pLo < 1e-9) {
    pLo -= 1;
    pHi += 1;
  }
  // A typed scale-bar length that is taller than the protocol's own drawing cannot be drawn to
  // scale (a shortened bar would not match its label): the automatic length and its label are used.
  const protoBarTyped = opts.protocolScaleBar && opts.protocolScaleBar > 0 ? opts.protocolScaleBar : null;
  const protoBarLen =
    protoBarTyped !== null && protoBarTyped <= (pHi - pLo) * (1 + 2 * PROTOCOL_PAD_FRACTION)
      ? protoBarTyped
      : niceTraceBarLength(pHi - pLo, 0.5);
  const protoBarLabel = proto ? formatTraceBarLabel(protoBarLen, proto.unit) : '';
  const protoHasBar = Boolean(proto) && axisStyle !== 'none' && (protoLabels === 'scale_bar' || protoLabels === 'both');
  const protoHasLevels = Boolean(proto) && (protoLabels === 'levels' || protoLabels === 'both');

  // Layout
  const unit = processed.unit;
  const timeUnitLabel = TRACE_TIME_UNIT_LABEL[processed.timeUnit];
  const titleLayout = computeTitleLayout(spec?.showTitle ? spec.title : undefined, widthMm, typo);
  const overlayTop = eventOverlayHeightMm(spec, typo);
  let marginLeft: number;
  let marginRight: number;
  let marginBottom: number;
  const marginTop = Math.max(titleLayout.marginTopMm * (spec?.showTitle ? 1 : 0) + overlayTop, axisStyle === 'axes' ? 4 : 1.5);
  if (axisStyle === 'axes') {
    const tickW = maxOfAll([yMin, yMax, (yMin + yMax) / 2].map((v) => estimateTextWidthMm(`${Math.round(v)}`.replace('-', '−'), typo.tickLabelSizePt)));
    marginLeft = Math.max(12, tickW + typo.axisTitleSizePt * PT_TO_MM + 4.5);
    marginRight = 4;
    marginBottom = 11;
  } else if (axisStyle === 'scale_bars') {
    const ySpanGuess = yMax - yMin;
    const yLabelGuess = spec?.scaleBars?.yLabel || formatTraceBarLabel(spec?.scaleBars?.yLength || niceTraceBarLength(ySpanGuess, 0.25), spec?.scaleBars?.yUnit ?? unit);
    const protoLabel = proto && protoPosition !== 'inset' ? protoBarLabel : '';
    const m = traceScaleBarMargins(yLabelGuess.length >= protoLabel.length ? yLabelGuess : protoLabel, typo, spec?.scaleBars?.position);
    marginLeft = m.left;
    marginRight = m.right;
    marginBottom = spec?.scaleBars?.showX === false ? 1.5 : m.bottom;
  } else {
    marginLeft = 1.5;
    marginRight = 1.5;
    marginBottom = 1.5;
  }
  const totalH = Math.max(10, heightMm - marginTop - marginBottom);
  const protoStacked = Boolean(proto) && protoPosition !== 'inset';
  const protoFrac = protoStacked ? Math.min(0.6, Math.max(0.05, opts.protocolHeightFraction ?? 0.22)) : 0;
  const protoGap = protoStacked ? 2.0 : 0;
  const mainH = Math.max(6, totalH * (1 - protoFrac) - protoGap);
  const protoH = Math.max(3, totalH - mainH - protoGap);
  const plotW = Math.max(10, widthMm - marginLeft - marginRight);
  let box: PlotBoxMm;
  let protoBox: PlotBoxMm | null = null;
  if (protoStacked && protoPosition === 'above') {
    // Protocol on top, then the event bars, then the traces.
    const top = marginTop - overlayTop;
    protoBox = { x: marginLeft, y: top, width: plotW, height: protoH };
    box = { x: marginLeft, y: top + protoH + protoGap + overlayTop, width: plotW, height: mainH };
  } else {
    box = { x: marginLeft, y: marginTop, width: plotW, height: mainH };
    if (protoStacked) protoBox = { x: box.x, y: box.y + box.height + protoGap, width: box.width, height: protoH };
  }
  if (proto && protoPosition === 'inset') {
    const corner = opts.protocolInsetCorner ?? 'top_right';
    const reserve = protoHasBar ? estimateTextWidthMm(protoBarLabel, typo.tickLabelSizePt) + 1.8 : 0;
    const w = Math.max(6, (box.width - reserve) * Math.min(1, Math.max(0.1, opts.protocolInsetWidthFraction ?? 0.35)));
    const h = Math.max(4, box.height * Math.min(0.6, Math.max(0.05, opts.protocolHeightFraction ?? 0.3)));
    const pad = 1;
    protoBox = {
      x: corner.endsWith('left') ? box.x + pad : box.x + box.width - w - pad - reserve,
      y: corner.startsWith('top') ? box.y + pad : box.y + box.height - h - pad,
      width: w,
      height: h,
    };
  }
  // Scale bars sit under the protocol when it is drawn below the traces.
  const barBox: PlotBoxMm = protoStacked && protoPosition === 'below' && protoBox ? protoBox : box;

  const xToMm = (t: number) => box.x + ((t - xMin) / (xMax - xMin)) * box.width;
  const xSpec: SceneAxisSpec = {
    label: spec?.xAxis?.title || `Time (${timeUnitLabel})`,
    min: xMin,
    max: xMax,
    showGrid: false,
    crossesAt: spec?.xAxis?.crossesAt ?? undefined,
    side: spec?.xAxis?.side,
    numbersSide: spec?.xAxis?.numbersSide,
    titlePlacement: spec?.xAxis?.titlePlacement,
    numbersText: spec?.xAxis?.numbersText,
    titleText: spec?.xAxis?.titleText,
  };
  const ySpec: SceneAxisSpec = {
    label: spec?.yAxis?.title || `${processed.channelName}${unit ? ` (${unit})` : ''}`,
    min: yMin,
    max: yMax,
    showGrid: spec?.yAxis?.showGrid,
    showMinorGrid: spec?.yAxis?.showMinorGrid,
    crossesAt: spec?.yAxis?.crossesAt ?? undefined,
    side: spec?.yAxis?.side,
    numbersSide: spec?.yAxis?.numbersSide,
    titlePlacement: spec?.yAxis?.titlePlacement,
    numbersText: spec?.yAxis?.numbersText,
    titleText: spec?.yAxis?.titleText,
  };
  let yToMm = (v: number) => box.y + box.height - ((v - yMin) / (yMax - yMin)) * box.height;
  if (axisStyle === 'axes') {
    const xAxis = createAxisMapper(xMin, xMax, box.x, box.x + box.width, xSpec, 5);
    const yAxis = createAxisMapper(yMin, yMax, box.y + box.height, box.y, ySpec, 5);
    yToMm = yAxis.toMm;
    renderAxesToScene(doc, box, xAxis, yAxis, xSpec, ySpec, typo);
  }
  const axes: OverlayAxes = { xToMm, yToMm };
  doc.metadata = {
    ...doc.metadata,
    plotBoxMm: box,
    xDomain: { min: xMin, max: xMax, scale: 'linear' },
    yDomain: { min: yMin, max: yMax, scale: 'linear' },
  };
  if (spec?.showTitle && spec.title) renderPlotTitleToScene(doc, spec.title, typo);

  renderShadedRegions(doc, spec, box, axes, typo);
  if (spec?.baseline?.visible) {
    renderSimpleReferenceLines(
      doc,
      [{ id: 'baseline', axis: 'y', value: spec.baseline.value ?? 0, dashArray: spec.baseline.dashed ? '1.2 1' : '' }],
      box,
      axes,
      typo,
    );
  }
  renderSimpleReferenceLines(doc, spec?.referenceLines, box, axes, typo);

  const clipId = registerPlotClip(doc, `trace-clip-${spec?.id ?? set.id}`, {
    x: box.x - lineWidthMm,
    y: box.y - lineWidthMm,
    width: box.width + 2 * lineWidthMm,
    height: box.height + 2 * lineWidthMm,
  });
  const bins = Math.max(16, Math.round(box.width * binsPerMm));
  const xOfIndex = (i: number) => xToMm(processed.t0 + i * processed.dt);

  const drawLine = (layer: ReturnType<typeof getOrCreateLayer>, line: DrawnLine): void => {
    const d = minMaxDecimate(line.y, i0, Math.min(i1, line.y.length - 1), bins);
    const commands = pathFromSeries(d.index, d.values, xOfIndex, (v) => yToMm(v + line.offset));
    if (commands.length < 2) return;
    layer.nodes.push({
      kind: 'path',
      id: `trace-${line.id}`,
      commands,
      fill: 'none',
      stroke: line.color,
      strokeWidth: line.widthMm,
      strokeLinejoin: 'round',
      strokeLinecap: 'round',
      ...(line.opacity !== undefined ? { strokeOpacity: line.opacity } : {}),
      clipId,
      dataAttr: { role: line.role, sweep: line.id },
    });
  };

  // "Mean over sweeps in grey": the grey sweeps go first, so the error band sits on top of
  // them and the mean on top of the band.
  const underlay = display === 'mean_and_sweeps' ? lines.filter((l) => l.role === 'trace-sweep') : [];
  if (underlay.length > 0) {
    const underLayer = getOrCreateLayer(doc, 'confidence-bands');
    for (const line of underlay) drawLine(underLayer, line);
  }

  // Error band (behind lines)
  if (bandArr && bandMean) {
    const bandLayer = getOrCreateLayer(doc, 'confidence-bands');
    const lo = Math.max(0, i0);
    const hi = Math.min(bandMean.length - 1, i1);
    const count = hi - lo + 1;
    if (count > 1) {
      const nb = Math.min(count, bins);
      const per = count / nb;
      const top: Array<[number, number]> = [];
      const bottom: Array<[number, number]> = [];
      for (let b = 0; b < nb; b++) {
        const s = lo + Math.floor(b * per);
        const e = Math.min(hi, lo + Math.floor((b + 1) * per) - 1);
        let up = -Infinity;
        let dn = Infinity;
        for (let i = s; i <= Math.max(s, e); i++) {
          const m = bandMean[i]!;
          const err = bandArr[i] ?? 0;
          if (!Number.isFinite(m) || !Number.isFinite(err)) continue;
          up = Math.max(up, m + err);
          dn = Math.min(dn, m - err);
        }
        if (!Number.isFinite(up)) continue;
        const xa = xOfIndex(s);
        const xb = xOfIndex(Math.max(s, e));
        top.push([xa, yToMm(up)], [xb, yToMm(up)]);
        bottom.push([xa, yToMm(dn)], [xb, yToMm(dn)]);
      }
      if (top.length > 1) {
        bandLayer.nodes.push({
          kind: 'polygon',
          id: 'trace-error-band',
          points: [...top, ...bottom.reverse()].map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as const),
          fill: ink,
          fillOpacity: opts.errorOpacity ?? 0.25,
          stroke: 'none',
          clipId,
          dataAttr: { role: 'trace-error-band', error: errKind },
        });
      }
    }
  }

  // Lines
  const dataLayer = getOrCreateLayer(doc, 'fit-curves');
  for (const line of lines) {
    if (underlay.includes(line)) continue;
    drawLine(dataLayer, line);
  }

  // Protocol (below, above or inset)
  if (proto && protoBox) {
    const inset = protoPosition === 'inset';
    const levelPt = Math.max(5, typo.tickLabelSizePt - 1);
    const levelH = levelPt * PT_TO_MM;
    const holding = protoHasLevels
      ? set.protocol?.design && (opts.protocolSource ?? 'epochs') === 'epochs'
        ? set.protocol.design.holding
        : proto.sweeps[0]?.v[0]
      : undefined;
    const marks = protoHasLevels ? protocolLevelMarks(proto.sweeps, holding ?? NaN, xMin, xMax) : [];
    const unitSuffix = proto.unit ? ` ${proto.unit}` : '';
    const fmtLevel = (v: number) => `${Number(v.toPrecision(4)).toString().replace('-', '−')}${unitSuffix}`;
    const holdingText = holding !== undefined && Number.isFinite(holding) ? fmtLevel(holding) : '';
    // An inset away from the left edge writes its holding level to its left, like a figure legend.
    const holdingOutside = Boolean(holdingText) && inset && protoBox.x - box.x >= estimateTextWidthMm(holdingText, levelPt) + 1.2;
    const firstAway = marks.find((m) => holding !== undefined && Math.abs(m.v - holding) > 1e-9);
    const holdingAbove = !(firstAway && holding !== undefined && firstAway.v > holding);
    const holdingInside = Boolean(holdingText) && !holdingOutside;
    const padTop = marks.some((m) => m.above) || (holdingInside && holdingAbove) ? levelH + 0.5 : 0;
    const padBottom = marks.some((m) => !m.above) || (holdingInside && !holdingAbove) ? levelH + 0.5 : 0;
    const inner = { y: protoBox.y + padTop, height: Math.max(1.5, protoBox.height - padTop - padBottom) };
    const pPad = (pHi - pLo) * PROTOCOL_PAD_FRACTION;
    const pToMm = (v: number) => inner.y + inner.height - ((v - (pLo - pPad)) / (pHi - pLo + 2 * pPad)) * inner.height;
    // An inset keeps the traces' time window but squeezes it into its own box.
    const pxToMm = inset ? (t: number) => protoBox!.x + ((t - xMin) / (xMax - xMin)) * protoBox!.width : xToMm;
    const protoClip = registerPlotClip(doc, `trace-protocol-clip-${spec?.id ?? set.id}`, {
      x: protoBox.x - lineWidthMm,
      y: protoBox.y - lineWidthMm,
      width: protoBox.width + 2 * lineWidthMm,
      height: protoBox.height + 2 * lineWidthMm,
    });
    const colourFor = new Map(lines.map((l) => [l.id, l.color]));
    for (const s of proto.sweeps) {
      const commands: PathCommand[] = [];
      for (let k = 0; k < s.t.length; k++) {
        const v = s.v[k]!;
        if (!Number.isFinite(v)) continue;
        commands.push({ op: commands.length === 0 ? 'M' : 'L', x: Math.round(pxToMm(s.t[k]!) * 1000) / 1000, y: Math.round(pToMm(v) * 1000) / 1000 });
      }
      if (commands.length < 2) continue;
      dataLayer.nodes.push({
        kind: 'path',
        id: `trace-protocol-${s.id}`,
        commands,
        fill: 'none',
        stroke: opts.protocolColor ?? (display === 'colour_by_sweep' ? colourFor.get(s.id) ?? ink : ink),
        strokeWidth: lineWidthMm,
        strokeLinejoin: 'round',
        strokeLinecap: 'round',
        clipId: protoClip,
        dataAttr: { role: 'trace-protocol', sweep: s.id, position: protoPosition },
      });
    }
    if (protoHasLevels) {
      const ann = getOrCreateLayer(doc, 'annotations');
      const xLo = Math.max(protoBox.x, xToMm(xMin) - 0.01);
      const xHi = protoBox.x + protoBox.width;
      const put = (t: number, v: number, above: boolean, anchor: 'start' | 'middle' = 'middle', id?: string) => {
        const text = fmtLevel(v);
        const w = estimateTextWidthMm(text, levelPt);
        let x = anchor === 'start' ? Math.max(xLo, pxToMm(t)) : pxToMm(t);
        if (anchor === 'middle') x = Math.min(xHi - w / 2, Math.max(xLo + w / 2, x));
        const yLine = pToMm(v);
        ann.nodes.push({
          kind: 'text',
          ...(id ? { id } : {}),
          x: Math.round(x * 1000) / 1000,
          y: Math.round((above ? yLine - 0.5 : yLine + levelH * 0.8 + 0.4) * 1000) / 1000,
          text,
          fontFamily: typo.fontFamily,
          fontSizePt: levelPt,
          fill: typo.inkColor,
          textAnchor: anchor,
          dataAttr: { role: 'trace-protocol-level' },
        });
      };
      if (holdingOutside && holding !== undefined) {
        ann.nodes.push({
          kind: 'text',
          id: 'trace-protocol-holding',
          x: Math.round((protoBox.x - 0.8) * 1000) / 1000,
          y: Math.round((pToMm(holding) + levelH * 0.35) * 1000) / 1000,
          text: holdingText,
          fontFamily: typo.fontFamily,
          fontSizePt: levelPt,
          fill: typo.inkColor,
          textAnchor: 'end',
          dataAttr: { role: 'trace-protocol-level' },
        });
      } else if (holdingInside && holding !== undefined) {
        put(Math.max(xMin, proto.sweeps[0]?.t[0] ?? xMin), holding, holdingAbove, 'start', 'trace-protocol-holding');
      }
      for (const m of marks) put(m.t, m.v, m.above);
    }
    if (protoHasBar) {
      const lenMm = Math.abs(pToMm(protoBarLen) - pToMm(0));
      renderTraceVerticalBar(doc, {
        x: protoBox.x + protoBox.width + (axisStyle === 'axes' || inset ? 1.2 : 0),
        yBottom: inner.y + inner.height,
        lengthMm: Math.min(lenMm, inner.height),
        label: protoBarLabel,
        typo,
        id: 'trace-protocol-scalebar',
      });
    }
  }

  // Scale bars
  if (axisStyle === 'scale_bars') {
    renderTraceScaleBars(doc, {
      box: barBox,
      xToMm,
      yToMm,
      xSpan: xMax - xMin,
      ySpan: yMax - yMin,
      xUnit: timeUnitLabel,
      yUnit: unit,
      spec: spec?.scaleBars,
      typo,
      showY: spec?.scaleBars?.showY,
      idPrefix: 'trace',
    });
    // When the protocol sits below, the y bar belongs next to the trace, not the protocol.
    if (protoBox && barBox === protoBox) {
      const bar = getOrCreateLayer(doc, 'axes').nodes.find((nd) => nd.id === 'trace-scalebar-y');
      if (bar && bar.kind === 'line') {
        const len = bar.y2 - bar.y1;
        const shift = box.y + box.height - bar.y2;
        bar.y1 += shift;
        bar.y2 += shift;
        const label = getOrCreateLayer(doc, 'axes').nodes.find((nd) => nd.id === 'trace-scalebar-y-label');
        if (label && label.kind === 'text') label.y = bar.y1 + len / 2 + typo.tickLabelSizePt * PT_TO_MM * 0.35;
      }
    }
  }

  // Event bars and ticks above the data
  renderEventMarks(doc, spec, box, axes, typo, box.y - 0.4);

  if (!channel) {
    getOrCreateLayer(doc, 'annotations').nodes.push({
      kind: 'text',
      x: widthMm / 2,
      y: heightMm / 2,
      text: 'No channels',
      fontFamily: typo.fontFamily,
      fontSizePt: typo.annotationSizePt,
      fill: typo.mutedColor,
      textAnchor: 'middle',
    });
  }
  return doc;
}
