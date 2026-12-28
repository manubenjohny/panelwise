/**
 * Calibrated scale bars for any graph (e.g. "50 ms" and "200 pA" under an electrophysiology
 * trace), drawn instead of — or next to — conventional axes.
 *
 * Generic: callers pass the plot area, data→mm mappings for the axes that get a bar, the
 * per-axis bar settings and the typography. `renderAxesToScene` calls this for every graph
 * kind whose axes use `style: 'scale_bar'`.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { AxisScaleBarSpec } from '../schema/types.js';
import type { PlotBoxMm, TypographySpec } from './layout.js';
import { visibleTextLength } from './rich-text.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';

/** 1, 2 or 5 × 10ⁿ: the largest such value not above `span × fraction`. */
export function niceScaleBarLength(span: number, fraction = 0.2): number {
  const target = Math.abs(span) * fraction;
  if (!(target > 0) || !Number.isFinite(target)) return 1;
  const exp = Math.floor(Math.log10(target));
  const base = Math.pow(10, exp);
  const m = target / base;
  const nice = m >= 5 ? 5 : m >= 2 ? 2 : 1;
  // Guard floating error such as 0.30000000000000004.
  return Number((nice * base).toPrecision(6));
}

const UNIT_LADDERS: ReadonlyArray<readonly string[]> = [
  ['µs', 'ms', 's'],
  ['us', 'ms', 's'],
  ['fA', 'pA', 'nA', 'µA'],
  ['µV', 'mV', 'V'],
  ['uV', 'mV', 'V'],
  ['fC', 'pC', 'nC'],
  ['nm', 'µm', 'mm'],
];

function trimNumber(v: number): string {
  return Number(v.toPrecision(6)).toString().replace('-', '−');
}

/** "50 ms", "1 s" for 1000 ms, "2 nA" for 2000 pA, "10%", or the bare number without a unit. */
export function formatScaleBarLabel(length: number, unit: string | undefined): string {
  let v = length;
  let u = (unit ?? '').trim();
  for (const ladder of UNIT_LADDERS) {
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

/**
 * An axis that gets a bar. It must be linear and without a break: the bar is measured from the
 * axis minimum, and only there does one length stand for one amount all along the axis.
 * (`renderAxesToScene` draws the ordinary axis for a log or broken axis instead.)
 */
export interface ScaleBarAxisInput {
  /** Data → mm along this axis. */
  toMm: (value: number) => number;
  domainMin: number;
  domainMax: number;
  settings?: AxisScaleBarSpec;
  /** Unit used when the settings name none (e.g. from the data table). */
  defaultUnit?: string;
}

export interface ScaleBarRenderInput {
  /** Plot area (data region) in mm. */
  box: PlotBoxMm;
  typo: TypographySpec;
  /** Horizontal bar, or null / undefined for none. */
  x?: ScaleBarAxisInput | null;
  /** Vertical bar, or null / undefined for none. */
  y?: ScaleBarAxisInput | null;
  /** The x axis is drawn as a normal axis (a lone y bar then stands right of the plot area). */
  xAxisDrawn?: boolean;
  /** The y axis is drawn as a normal axis. */
  yAxisDrawn?: boolean;
  /** `'separate'` leaves a small gap where the bars would meet. Default joined (L-shape). */
  joined?: boolean;
  idPrefix?: string;
}

export interface ScaleBarRenderResult {
  xLength: number | null;
  yLength: number | null;
  xLabel: string | null;
  yLabel: string | null;
  /** Bar lengths in mm. */
  xLengthMm: number | null;
  yLengthMm: number | null;
}

function resolveBar(axis: ScaleBarAxisInput, fraction: number): { length: number; label: string; mm: number } | null {
  const span = axis.domainMax - axis.domainMin;
  if (!Number.isFinite(span) || span === 0) return null;
  const set = axis.settings;
  const length = set?.length && set.length > 0 ? set.length : niceScaleBarLength(span, fraction);
  const label = set?.label?.trim() ? set.label.trim() : formatScaleBarLabel(length, set?.unit ?? axis.defaultUnit);
  const mm = Math.abs(axis.toMm(axis.domainMin + length) - axis.toMm(axis.domainMin));
  if (!Number.isFinite(mm) || mm <= 0) return null;
  return { length, label, mm };
}

/** Space (mm) a scale-bar label needs beside the plot area, for margin planning. */
export function estimateScaleBarLabelWidthMm(label: string, typo: TypographySpec): number {
  // Average sans-serif advance ≈ 0.52 em; matches `estimateTextWidthMm` closely enough here.
  return visibleTextLength(label) * typo.tickLabelSizePt * PT_TO_MM * 0.52 + 1.2;
}

/**
 * Draw scale bars into the `axes` layer. Both bars share the corner given by the x bar's
 * position (or the y bar's when there is no x bar); joined bars form an L.
 */
export function renderScaleBars(doc: SceneDocument, input: ScaleBarRenderInput): ScaleBarRenderResult {
  const { box, typo } = input;
  const layer = getOrCreateLayer(doc, 'axes');
  const xBar = input.x ? resolveBar(input.x, 0.2) : null;
  const yBar = input.y ? resolveBar(input.y, 0.25) : null;
  const result: ScaleBarRenderResult = {
    xLength: xBar?.length ?? null,
    yLength: yBar?.length ?? null,
    xLabel: xBar?.label ?? null,
    yLabel: yBar?.label ?? null,
    xLengthMm: xBar?.mm ?? null,
    yLengthMm: yBar?.mm ?? null,
  };
  if (!xBar && !yBar) return result;

  const lead = (xBar ? input.x?.settings : input.y?.settings) ?? input.y?.settings ?? input.x?.settings;
  const position = lead?.position ?? 'bottom_right';
  const left = position === 'bottom_left';
  const prefix = input.idPrefix ?? 'plot';
  const fontPt = typo.tickLabelSizePt;
  const textH = fontPt * PT_TO_MM;
  const gap = input.joined === false ? 0.8 : 0;
  const lw = typo.axisLineWidthMm;
  const style = { stroke: typo.inkColor, strokeWidth: lw, strokeLinecap: 'round' as const };

  // Corner where the bars meet.
  let cornerX = left ? box.x : box.x + box.width;
  let cornerY = box.y + box.height + 1.0;
  if (!xBar && input.xAxisDrawn) {
    // Lone vertical bar next to a drawn x axis: stand beside the plot area, above the axis.
    cornerX = left ? box.x - 1.6 : box.x + box.width + 1.6;
    cornerY = box.y + box.height;
  } else if (!xBar) {
    cornerY = box.y + box.height;
  }
  if (xBar && !yBar && input.yAxisDrawn && left) {
    // Lone horizontal bar on the left would collide with the y axis: start just inside it.
    cornerX = box.x + 1.0;
  }

  const xOff = (xBar ? input.x?.settings?.offsetMm : undefined) ?? { x: 0, y: 0 };
  const yOff = (yBar ? input.y?.settings?.offsetMm : undefined) ?? xOff;

  if (xBar) {
    const cx = cornerX + xOff.x;
    const cy = cornerY + xOff.y;
    const x1 = left ? cx + gap : cx - gap - xBar.mm;
    const x2 = left ? cx + gap + xBar.mm : cx - gap;
    layer.nodes.push({
      kind: 'line',
      id: `${prefix}-scalebar-x`,
      x1,
      y1: cy,
      x2,
      y2: cy,
      ...style,
      dataAttr: { role: 'scale-bar', axis: 'x' },
    });
    layer.nodes.push({
      kind: 'text',
      id: `${prefix}-scalebar-x-label`,
      x: (x1 + x2) / 2,
      y: cy + 0.9 + textH * 0.8,
      text: xBar.label,
      fontFamily: typo.fontFamily,
      fontSizePt: fontPt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dataAttr: { role: 'scale-bar-label', axis: 'x' },
    });
  }
  if (yBar) {
    const cx = cornerX + (xBar ? xOff.x : yOff.x);
    const cy = cornerY + (xBar ? xOff.y : yOff.y);
    const y1 = cy - gap - yBar.mm;
    const y2 = cy - gap;
    layer.nodes.push({
      kind: 'line',
      id: `${prefix}-scalebar-y`,
      x1: cx,
      y1,
      x2: cx,
      y2,
      ...style,
      dataAttr: { role: 'scale-bar', axis: 'y' },
    });
    layer.nodes.push({
      kind: 'text',
      id: `${prefix}-scalebar-y-label`,
      x: left ? cx - 1.0 : cx + 1.0,
      y: (y1 + y2) / 2 + textH * 0.35,
      text: yBar.label,
      fontFamily: typo.fontFamily,
      fontSizePt: fontPt,
      fill: typo.inkColor,
      textAnchor: left ? 'end' : 'start',
      dataAttr: { role: 'scale-bar-label', axis: 'y' },
    });
  }
  return result;
}
