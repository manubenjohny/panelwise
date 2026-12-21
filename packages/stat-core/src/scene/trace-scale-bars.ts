/**
 * Calibrated scale bars for TRACE graphs (e.g. "50 ms" and "200 pA").
 *
 * Trace-only, minimal helper written while no shared scale-bar helper existed in the scene
 * module. It reads the generic `PlotSpec.scaleBars` settings (`ScaleBarSpec`) so it can be
 * replaced by a shared helper later without changing saved files.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { ScaleBarSpec } from '../schema/types.js';
import { estimateTextWidthMm, type PlotBoxMm, type TypographySpec } from './layout.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';

/** 1, 2 or 5 × 10ⁿ, the largest such value not above `span × fraction`. */
export function niceTraceBarLength(span: number, fraction = 0.2): number {
  const target = Math.abs(span) * fraction;
  if (!(target > 0) || !Number.isFinite(target)) return 1;
  const exp = Math.floor(Math.log10(target));
  const base = Math.pow(10, exp);
  const m = target / base;
  const nice = m >= 5 ? 5 : m >= 2 ? 2 : 1;
  return nice * base;
}

const UNIT_LADDER: ReadonlyArray<readonly string[]> = [
  ['µs', 'ms', 's'],
  ['us', 'ms', 's'],
  ['fA', 'pA', 'nA', 'µA'],
  ['µV', 'mV', 'V'],
  ['uV', 'mV', 'V'],
  ['fC', 'pC', 'nC'],
];

function trimNumber(v: number): string {
  const s = Number(v.toPrecision(6)).toString();
  return s.replace('-', '−');
}

/** "50 ms", "1 s" (1000 ms), "2 nA" (2000 pA), "10%" or "0.5 ΔF/F₀" when the unit is empty. */
export function formatTraceBarLabel(length: number, unit: string): string {
  let v = length;
  let u = unit;
  for (const ladder of UNIT_LADDER) {
    let idx = ladder.indexOf(u);
    if (idx < 0) continue;
    while (Math.abs(v) >= 1000 && idx < ladder.length - 1) {
      v /= 1000;
      idx++;
    }
    u = ladder[idx]!;
    break;
  }
  if (!u) return trimNumber(v);
  if (u === '%') return `${trimNumber(v)}%`;
  return `${trimNumber(v)} ${u}`;
}

export interface TraceScaleBarInput {
  box: PlotBoxMm;
  /** Data → mm for the horizontal axis. */
  xToMm: (v: number) => number;
  /** Data → mm for the vertical axis. */
  yToMm: (v: number) => number;
  xSpan: number;
  ySpan: number;
  xUnit: string;
  yUnit: string;
  spec?: ScaleBarSpec;
  typo: TypographySpec;
  /** Draw the horizontal bar (overrides spec). */
  showX?: boolean;
  /** Draw the vertical bar (overrides spec). */
  showY?: boolean;
  idPrefix?: string;
}

export interface TraceScaleBarResult {
  xLength: number | null;
  yLength: number | null;
  xLabel: string | null;
  yLabel: string | null;
}

/** Space (mm) the bars need right of and below the plot box. */
export function traceScaleBarMargins(
  yLabel: string,
  typo: TypographySpec,
  position: ScaleBarSpec['position'] = 'bottom_right',
): { right: number; left: number; bottom: number } {
  const labelW = estimateTextWidthMm(yLabel, typo.tickLabelSizePt) + 1.6;
  const textH = typo.tickLabelSizePt * PT_TO_MM;
  return {
    right: position === 'bottom_left' ? 1.5 : Math.max(3, labelW + 1.2),
    left: position === 'bottom_left' ? Math.max(3, labelW + 1.2) : 1.5,
    bottom: 1.2 + textH + 1.6,
  };
}

/** Draw L-shaped (or separate) scale bars at the bottom corner of the plot box. */
export function renderTraceScaleBars(doc: SceneDocument, input: TraceScaleBarInput): TraceScaleBarResult {
  const { box, typo, spec } = input;
  const layer = getOrCreateLayer(doc, 'axes');
  const lw = typo.axisLineWidthMm;
  const showX = input.showX ?? spec?.showX ?? true;
  const showY = input.showY ?? spec?.showY ?? true;
  const position = spec?.position ?? 'bottom_right';
  const xLen = spec?.xLength && spec.xLength > 0 ? spec.xLength : niceTraceBarLength(input.xSpan, 0.2);
  const yLen = spec?.yLength && spec.yLength > 0 ? spec.yLength : niceTraceBarLength(input.ySpan, 0.25);
  const xLabel = spec?.xLabel || formatTraceBarLabel(xLen, spec?.xUnit ?? input.xUnit);
  const yLabel = spec?.yLabel || formatTraceBarLabel(yLen, spec?.yUnit ?? input.yUnit);
  const xMm = Math.abs(input.xToMm(xLen) - input.xToMm(0));
  const yMm = Math.abs(input.yToMm(yLen) - input.yToMm(0));
  const off = spec?.offsetMm ?? { x: 0, y: 0 };
  const left = position === 'bottom_left';
  const cornerX = (left ? box.x : box.x + box.width) + off.x;
  const cornerY = box.y + box.height + 1.0 + off.y;
  const gap = spec?.style === 'separate' ? 0.8 : 0;
  const fontPt = typo.tickLabelSizePt;
  const textH = fontPt * PT_TO_MM;
  const prefix = input.idPrefix ?? 'trace';
  const style = {
    stroke: typo.inkColor,
    strokeWidth: lw,
    strokeLinecap: 'round' as const,
  };

  if (showX) {
    const x1 = left ? cornerX + gap : cornerX - gap - xMm;
    const x2 = left ? cornerX + gap + xMm : cornerX - gap;
    layer.nodes.push({
      kind: 'line',
      id: `${prefix}-scalebar-x`,
      x1,
      y1: cornerY,
      x2,
      y2: cornerY,
      ...style,
      dataAttr: { role: 'scale-bar', axis: 'x' },
    });
    layer.nodes.push({
      kind: 'text',
      id: `${prefix}-scalebar-x-label`,
      x: (x1 + x2) / 2,
      y: cornerY + 0.9 + textH * 0.8,
      text: xLabel,
      fontFamily: typo.fontFamily,
      fontSizePt: fontPt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dataAttr: { role: 'scale-bar-label', axis: 'x' },
    });
  }
  if (showY) {
    const y1 = cornerY - gap - yMm;
    const y2 = cornerY - gap;
    layer.nodes.push({
      kind: 'line',
      id: `${prefix}-scalebar-y`,
      x1: cornerX,
      y1,
      x2: cornerX,
      y2,
      ...style,
      dataAttr: { role: 'scale-bar', axis: 'y' },
    });
    layer.nodes.push({
      kind: 'text',
      id: `${prefix}-scalebar-y-label`,
      x: left ? cornerX - 1.0 : cornerX + 1.0,
      y: (y1 + y2) / 2 + textH * 0.35,
      text: yLabel,
      fontFamily: typo.fontFamily,
      fontSizePt: fontPt,
      fill: typo.inkColor,
      textAnchor: left ? 'end' : 'start',
      dataAttr: { role: 'scale-bar-label', axis: 'y' },
    });
  }
  return {
    xLength: showX ? xLen : null,
    yLength: showY ? yLen : null,
    xLabel: showX ? xLabel : null,
    yLabel: showY ? yLabel : null,
  };
}

/** A single vertical scale bar (used by the protocol sub-plot). */
export function renderTraceVerticalBar(
  doc: SceneDocument,
  opts: {
    x: number;
    yBottom: number;
    lengthMm: number;
    label: string;
    typo: TypographySpec;
    id: string;
  },
): void {
  const layer = getOrCreateLayer(doc, 'axes');
  const textH = opts.typo.tickLabelSizePt * PT_TO_MM;
  layer.nodes.push({
    kind: 'line',
    id: opts.id,
    x1: opts.x,
    y1: opts.yBottom - opts.lengthMm,
    x2: opts.x,
    y2: opts.yBottom,
    stroke: opts.typo.inkColor,
    strokeWidth: opts.typo.axisLineWidthMm,
    strokeLinecap: 'round',
    dataAttr: { role: 'scale-bar', axis: 'y' },
  });
  layer.nodes.push({
    kind: 'text',
    x: opts.x + 1.0,
    y: opts.yBottom - opts.lengthMm / 2 + textH * 0.35,
    text: opts.label,
    fontFamily: opts.typo.fontFamily,
    fontSizePt: opts.typo.tickLabelSizePt,
    fill: opts.typo.inkColor,
    textAnchor: 'start',
    dataAttr: { role: 'scale-bar-label', axis: 'y' },
  });
}
