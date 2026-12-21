/**
 * Generic plot overlays usable by any graph kind (trace and XY graphs use them):
 * shaded x/y ranges (e.g. a drug application window), labelled event bars above the data
 * (e.g. "10 µM TTX", "light") and short event tick marks (e.g. stimulus times).
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { PlotSpec, ReferenceLineSpec } from '../schema/types.js';
import { estimateTextWidthMm, type PlotBoxMm, type TypographySpec } from './layout.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';
import { maxOfAll } from '../math/spread-safe.js';

const ROW_STEP_MM = 3.6;

export interface OverlayAxes {
  xToMm: (v: number) => number;
  yToMm: (v: number) => number;
}

/** Height (mm) of the tick-mark zone directly above the data. */
function eventTickZoneMm(spec: Partial<PlotSpec> | undefined, typo: TypographySpec): number {
  const ticks = spec?.eventTicks ?? [];
  if (ticks.length === 0) return 0;
  const textH = Math.max(6, typo.annotationSizePt - 1) * PT_TO_MM;
  return 0.4 + maxOfAll(ticks.map((t) => t.lengthMm ?? 1.5)) + (ticks.some((t) => t.label) ? textH + 0.5 : 0);
}

/** Height (mm) needed above the plot box for event bars (stacked rows) and tick marks. */
export function eventOverlayHeightMm(spec: Partial<PlotSpec> | undefined, typo: TypographySpec): number {
  const bars = spec?.eventBars ?? [];
  const rows = bars.length > 0 ? maxOfAll(bars.map((b) => b.row ?? 0)) + 1 : 0;
  const tickZone = eventTickZoneMm(spec, typo);
  if (rows === 0 && tickZone === 0) return 0;
  return tickZone + (rows > 0 ? rows * ROW_STEP_MM + 1.2 : 0) + 0.4;
}

/** Shaded ranges drawn behind the data, clipped to the plot box. */
export function renderShadedRegions(
  doc: SceneDocument,
  spec: Partial<PlotSpec> | undefined,
  box: PlotBoxMm,
  axes: OverlayAxes,
  typo: TypographySpec,
): void {
  const regions = spec?.shadedRegions ?? [];
  if (regions.length === 0) return;
  const layer = getOrCreateLayer(doc, 'background');
  const ann = getOrCreateLayer(doc, 'annotations');
  const fontPt = Math.max(6, typo.annotationSizePt - 1);
  for (const r of regions) {
    const isY = r.axis === 'y';
    const a = isY ? axes.yToMm(r.start) : axes.xToMm(r.start);
    const b = isY ? axes.yToMm(r.end) : axes.xToMm(r.end);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const color = r.color ?? '#9A9AA3';
    if (isY) {
      const y0 = Math.max(box.y, lo);
      const y1 = Math.min(box.y + box.height, hi);
      if (y1 <= y0) continue;
      layer.nodes.push({
        kind: 'rect',
        id: `region-${r.id}`,
        x: box.x,
        y: y0,
        width: box.width,
        height: y1 - y0,
        fill: color,
        fillOpacity: r.opacity ?? 0.15,
        stroke: 'none',
        dataAttr: { role: 'shaded-region', axis: 'y' },
      });
      if (r.label) {
        ann.nodes.push({
          kind: 'text',
          x: box.x + box.width - 0.6,
          y: y0 + fontPt * PT_TO_MM + 0.3,
          text: r.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: typo.mutedColor,
          textAnchor: 'end',
          dataAttr: { role: 'shaded-region-label' },
        });
      }
    } else {
      const x0 = Math.max(box.x, lo);
      const x1 = Math.min(box.x + box.width, hi);
      if (x1 <= x0) continue;
      layer.nodes.push({
        kind: 'rect',
        id: `region-${r.id}`,
        x: x0,
        y: box.y,
        width: x1 - x0,
        height: box.height,
        fill: color,
        fillOpacity: r.opacity ?? 0.15,
        stroke: 'none',
        dataAttr: { role: 'shaded-region', axis: 'x' },
      });
      if (r.label) {
        ann.nodes.push({
          kind: 'text',
          x: (x0 + x1) / 2,
          y: box.y + fontPt * PT_TO_MM + 0.3,
          text: r.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: typo.mutedColor,
          textAnchor: 'middle',
          dataAttr: { role: 'shaded-region-label' },
        });
      }
    }
  }
}

/**
 * Event bars and tick marks above the data. `bottomY` (mm) is the bottom of the zone: tick marks
 * stand on it and bar rows stack upwards above the ticks.
 */
export function renderEventMarks(
  doc: SceneDocument,
  spec: Partial<PlotSpec> | undefined,
  box: PlotBoxMm,
  axes: OverlayAxes,
  typo: TypographySpec,
  bottomY = box.y - 0.4,
): void {
  const bars = spec?.eventBars ?? [];
  const ticks = spec?.eventTicks ?? [];
  if (bars.length === 0 && ticks.length === 0) return;
  const layer = getOrCreateLayer(doc, 'annotations');
  const fontPt = typo.annotationSizePt;
  const textH = fontPt * PT_TO_MM;
  const baselineY = bottomY - eventTickZoneMm(spec, typo) - 0.6;
  const clampX = (v: number) => Math.min(box.x + box.width, Math.max(box.x, v));
  for (const bar of bars) {
    const a = axes.xToMm(bar.start);
    const b = axes.xToMm(bar.end);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    const x0 = clampX(Math.min(a, b));
    const x1 = clampX(Math.max(a, b));
    if (x1 - x0 < 0.05) continue;
    const thick = (bar.thicknessPt ?? 2) * PT_TO_MM;
    const y = baselineY - (bar.row ?? 0) * ROW_STEP_MM - thick / 2;
    const color = bar.color ?? typo.inkColor;
    layer.nodes.push({
      kind: 'rect',
      id: `event-bar-${bar.id}`,
      x: x0,
      y: y - thick / 2,
      width: x1 - x0,
      height: thick,
      fill: color,
      stroke: 'none',
      dataAttr: { role: 'event-bar' },
    });
    if (bar.label) {
      const w = estimateTextWidthMm(bar.label, fontPt);
      // Label centred above the bar; beside it (left) when the bar is too narrow.
      if (w <= (x1 - x0) * 1.6 || x0 - box.x < w + 1) {
        layer.nodes.push({
          kind: 'text',
          x: (x0 + x1) / 2,
          y: y - thick / 2 - 0.5,
          text: bar.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: color,
          textAnchor: 'middle',
          dataAttr: { role: 'event-bar-label' },
        });
      } else {
        layer.nodes.push({
          kind: 'text',
          x: x0 - 0.8,
          y: y + textH * 0.35,
          text: bar.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: color,
          textAnchor: 'end',
          dataAttr: { role: 'event-bar-label' },
        });
      }
    }
  }
  for (const t of ticks) {
    const x = axes.xToMm(t.value);
    if (!Number.isFinite(x) || x < box.x - 0.01 || x > box.x + box.width + 0.01) continue;
    const len = t.lengthMm ?? 1.5;
    const color = t.color ?? typo.inkColor;
    const y2 = bottomY;
    layer.nodes.push({
      kind: 'line',
      id: `event-tick-${t.id}`,
      x1: x,
      y1: y2 - len,
      x2: x,
      y2,
      stroke: color,
      strokeWidth: typo.axisLineWidthMm,
      strokeLinecap: 'round',
      dataAttr: { role: 'event-tick' },
    });
    if (t.label) {
      layer.nodes.push({
        kind: 'text',
        x,
        y: y2 - len - 0.5,
        text: t.label,
        fontFamily: typo.fontFamily,
        fontSizePt: Math.max(6, fontPt - 1),
        fill: color,
        textAnchor: 'middle',
        dataAttr: { role: 'event-tick-label' },
      });
    }
  }
}

/**
 * Dash pattern of a reference line, in mm. `lineStyle` wins; without it a non-empty
 * `dashArray` is used, an empty one is solid, and with neither the line is dashed.
 * Dotted lines are near-zero dashes drawn with round caps.
 */
export function referenceLineDash(
  rl: Pick<ReferenceLineSpec, 'lineStyle' | 'dashArray'>,
  widthMm: number,
): { dash: number[] | undefined; roundCaps: boolean } {
  const custom = rl.dashArray
    ? rl.dashArray
        .split(/[\s,]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const style = rl.lineStyle ?? (rl.dashArray === undefined ? 'dashed' : custom.length === 0 ? 'solid' : 'custom');
  if (style === 'solid') return { dash: undefined, roundCaps: false };
  if (style === 'dotted') return { dash: [0.01, Math.max(0.5, widthMm * 3)], roundCaps: true };
  if (style === 'custom') return { dash: custom, roundCaps: false };
  return { dash: [1.2, 1.0], roundCaps: false };
}

/** Horizontal / vertical reference lines (PlotSpec.referenceLines) for graphs without axes. */
export function renderSimpleReferenceLines(
  doc: SceneDocument,
  lines: readonly ReferenceLineSpec[] | undefined,
  box: PlotBoxMm,
  axes: OverlayAxes,
  typo: TypographySpec,
): void {
  if (!lines || lines.length === 0) return;
  const layer = getOrCreateLayer(doc, 'grid');
  const ann = getOrCreateLayer(doc, 'annotations');
  const fontPt = Math.max(6, typo.annotationSizePt - 1);
  for (const rl of lines) {
    const stroke = rl.color ?? typo.mutedColor;
    const strokeWidth = (rl.strokeWidthPt ?? 0.5) * PT_TO_MM;
    const dash = referenceLineDash(rl, strokeWidth).dash ?? [];
    if (rl.axis === 'y') {
      const y = axes.yToMm(rl.value);
      if (!(y >= box.y - 0.01 && y <= box.y + box.height + 0.01)) continue;
      layer.nodes.push({
        kind: 'line',
        id: `refline-${rl.id}`,
        x1: box.x,
        y1: y,
        x2: box.x + box.width,
        y2: y,
        stroke,
        strokeWidth,
        strokeDasharray: dash.length ? dash : undefined,
        strokeLinecap: 'round',
        dataAttr: { role: 'reference-line', axis: 'y' },
      });
      if (rl.label) {
        ann.nodes.push({
          kind: 'text',
          x: box.x + box.width,
          y: y - 0.6,
          text: rl.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: stroke,
          textAnchor: 'end',
        });
      }
    } else {
      const x = axes.xToMm(rl.value);
      if (!(x >= box.x - 0.01 && x <= box.x + box.width + 0.01)) continue;
      layer.nodes.push({
        kind: 'line',
        id: `refline-${rl.id}`,
        x1: x,
        y1: box.y,
        x2: x,
        y2: box.y + box.height,
        stroke,
        strokeWidth,
        strokeDasharray: dash.length ? dash : undefined,
        strokeLinecap: 'round',
        dataAttr: { role: 'reference-line', axis: 'x' },
      });
      if (rl.label) {
        ann.nodes.push({
          kind: 'text',
          x: x + 0.8,
          y: box.y + fontPt * PT_TO_MM,
          text: rl.label,
          fontFamily: typo.fontFamily,
          fontSizePt: fontPt,
          fill: stroke,
          textAnchor: 'start',
        });
      }
    }
  }
}

/** Shaded regions + event marks for a graph with ordinary axes (e.g. XY), drawn inside the box. */
export function renderPlotOverlays(
  doc: SceneDocument,
  spec: Partial<PlotSpec> | undefined,
  box: PlotBoxMm,
  axes: OverlayAxes,
  typo: TypographySpec,
): void {
  renderShadedRegions(doc, spec, box, axes, typo);
  const h = eventOverlayHeightMm(spec, typo);
  if (h > 0) {
    // Inside the top of the plot area: the axes graph has no margin reserved for them.
    renderEventMarks(doc, spec, box, axes, typo, box.y + h - 0.4);
  }
}
