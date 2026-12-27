/**
 * Frame strips: chosen frames of a stack (time-lapse, calcium-imaging movie, z-stack) side by
 * side, all at one display range, with a time stamp on each frame, the scale bar on the last
 * frame only, and an optional colour bar for the range.
 *
 * The raw frames are stored losslessly (8- or 16-bit greyscale PNG assets); the app draws each
 * one in the strip's colours into an ordinary 8-bit RGB picture (`renderAssetId`), which is what
 * the figure places, so crop, marks and every export work as for any picture. This module only
 * decides what goes where, which frames were asked for, and how the times are written.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */
import type { ImageFrameStrip, ImagePanelContent, ImageStripFrame, SigCurveWorkspace } from '../schema/types.js';
import { bytesToBase64 } from '../traces/samples.js';
import { encodeIndexedPng, heatmapRgb } from './heatmap-colour.js';
import { drawImageAnnotations, imageAnnotationMargins, type ImagePanelLayout } from './image-annotations.js';
import { estimateTextWidthMm, type TypographySpec } from './layout.js';
import { splitViewAnnotations } from './picture-channels.js';
import type { PictureRect } from './picture-fit.js';
import { assetDataUri } from './picture-uri.js';
import { PT_TO_MM, getOrCreateLayer, type SceneDocument } from './types.js';
import { pushAll } from '../math/spread-safe.js';

export type FrameStripLut = NonNullable<ImageFrameStrip['lut']>;
export type FrameStripTimeUnit = NonNullable<ImageFrameStrip['timeUnit']>;

export const FRAME_STRIP_LUTS: ReadonlyArray<{ id: FrameStripLut; label: string }> = [
  { id: 'grey', label: 'Grey' },
  { id: 'green', label: 'Green' },
  { id: 'magenta', label: 'Magenta' },
  { id: 'fire', label: 'Fire (inferno)' },
];

/** Most frames in one strip. */
export const FRAME_STRIP_MAX_FRAMES = 64;
export const FRAME_STRIP_DEFAULT_GAP_MM = 1;
const BAR_GAP_MM = 1.5;
const BAR_WIDTH_MM = 2.2;
const TICK_MM = 0.8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Colour of a level t ∈ [0, 1] (0 = `min`, 1 = `max`) in a strip's colours, as r, g, b (0–255). */
export function frameStripLutRgb(lut: FrameStripLut | undefined, t: number): [number, number, number] {
  const x = clamp(Number.isFinite(t) ? t : 0, 0, 1);
  const v = Math.round(x * 255);
  switch (lut ?? 'grey') {
    case 'green':
      return [0, v, 0];
    case 'magenta':
      return [v, 0, v];
    case 'fire':
      return heatmapRgb('inferno', x);
    default:
      return [v, v, v];
  }
}

/** 256 colours (r, g, b) from `min` to `max`. */
export function frameStripPalette(lut: FrameStripLut | undefined): Uint8Array {
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) out.set(frameStripLutRgb(lut, i / 255), i * 3);
  return out;
}

// ---------------------------------------------------------------------------
// Choosing frames
// ---------------------------------------------------------------------------

/** Every `step`-th frame from `start` to `end` (frames counted from 1), at most `max`. */
export function everyNthFrame(total: number, step: number, start = 1, end = total, max = FRAME_STRIP_MAX_FRAMES): number[] {
  const n = Math.max(0, Math.floor(total));
  const s = Math.max(1, Math.floor(Number.isFinite(step) ? step : 1));
  const a = clamp(Math.floor(Number.isFinite(start) ? start : 1), 1, Math.max(1, n));
  const b = clamp(Math.floor(Number.isFinite(end) ? end : n), 1, n);
  const out: number[] = [];
  for (let f = a; f <= b && out.length < max; f += s) out.push(f);
  return out;
}

/**
 * Frames typed as a list: `1, 10, 20`, ranges `5-8`, and ranges with a step `1-100/10` (every
 * 10th). Frames are counted from 1; repeats are dropped and the typed order is kept.
 */
export function parseFrameList(text: string, total: number, max = FRAME_STRIP_MAX_FRAMES): { frames: number[]; error: string | null } {
  const frames: number[] = [];
  const seen = new Set<number>();
  const bad: string[] = [];
  const outside: number[] = [];
  const add = (f: number) => {
    if (f < 1 || f > total) {
      outside.push(f);
      return;
    }
    if (!seen.has(f)) {
      seen.add(f);
      frames.push(f);
    }
  };
  for (const raw of text.split(/[,;\s]+/)) {
    const t = raw.trim().replace(/[–—]/g, '-');
    if (!t) continue;
    const m = /^(\d+)(?:-(\d+)(?:\/(\d+))?)?$/.exec(t);
    if (!m) {
      bad.push(raw.trim());
      continue;
    }
    const a = Number(m[1]);
    if (m[2] === undefined) {
      add(a);
      continue;
    }
    const b = Number(m[2]);
    const step = Math.max(1, Number(m[3] ?? 1));
    const dir = b >= a ? 1 : -1;
    for (let f = a; dir > 0 ? f <= b : f >= b; f += dir * step) {
      add(f);
      if (frames.length > max) break;
    }
  }
  let error: string | null = null;
  if (bad.length) error = `Not a frame number: ${bad.slice(0, 3).join(', ')}`;
  else if (outside.length) error = `The stack has frames 1–${total}; ${outside.slice(0, 3).join(', ')} left out`;
  if (frames.length > max) {
    frames.length = max;
    error = error ?? `At most ${max} frames`;
  }
  return { frames, error };
}

/** Compact form of a frame list, e.g. "1, 10, 20" or "1–41 every 10". */
export function describeFrameList(frames: readonly number[]): string {
  if (frames.length === 0) return 'none';
  if (frames.length >= 3) {
    const step = frames[1]! - frames[0]!;
    if (step > 0 && frames.every((f, i) => i === 0 || f - frames[i - 1]! === step)) {
      return step === 1 ? `${frames[0]}–${frames[frames.length - 1]}` : `${frames[0]}–${frames[frames.length - 1]} every ${step}`;
    }
  }
  return frames.join(', ');
}

// ---------------------------------------------------------------------------
// Time stamps
// ---------------------------------------------------------------------------

export const FRAME_TIME_UNITS: ReadonlyArray<{ id: FrameStripTimeUnit; label: string }> = [
  { id: 'ms', label: 'ms' },
  { id: 's', label: 's' },
  { id: 'min', label: 'min' },
];

/** Decimals that show the steps of `interval` (0.5 → 1, 2 → 0, 0.033 → 3). */
function timeDecimals(interval: number): number {
  if (!(interval > 0)) return 0;
  for (let d = 0; d <= 3; d++) {
    if (Math.abs(Math.round(interval * 10 ** d) - interval * 10 ** d) < 1e-6 * 10 ** d) return d;
  }
  return 3;
}

/** Time of a frame (from `zeroFrame`), or null when the interval is not known. */
export function frameStripTime(strip: Pick<ImageFrameStrip, 'frameInterval' | 'zeroFrame'>, index: number): number | null {
  const dt = strip.frameInterval;
  if (!(dt !== undefined && dt > 0 && Number.isFinite(dt))) return null;
  return (index - (strip.zeroFrame ?? 1)) * dt;
}

/** "0 s", "1.5 s", "−2 s"; null when the interval is not known. */
export function frameTimeLabel(strip: Pick<ImageFrameStrip, 'frameInterval' | 'zeroFrame' | 'timeUnit'>, index: number): string | null {
  const t = frameStripTime(strip, index);
  if (t === null) return null;
  const d = timeDecimals(strip.frameInterval!);
  const v = Number(t.toFixed(d));
  const text = Object.is(v, -0) || v === 0 ? '0' : String(Math.abs(v));
  return `${v < 0 ? '−' : ''}${text} ${strip.timeUnit ?? 's'}`;
}

/** Whether time stamps are drawn. */
export function frameStripShowsTimes(strip: Pick<ImageFrameStrip, 'frameInterval' | 'timeStamps'>): boolean {
  return strip.timeStamps !== false && (strip.frameInterval ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function isFrameStrip(content: Pick<ImagePanelContent, 'frameStrip'>): boolean {
  return (content.frameStrip?.frames.length ?? 0) > 0;
}

/** Columns, rows and the gap between frames. */
export function frameStripGrid(strip: Pick<ImageFrameStrip, 'frames' | 'layout' | 'columns' | 'gapMm'>): { cols: number; rows: number; gapMm: number } {
  const n = Math.max(1, strip.frames.length);
  const layout = strip.layout ?? 'row';
  const cols =
    layout === 'row' ? n : layout === 'column' ? 1 : clamp(Math.round(strip.columns ?? Math.ceil(Math.sqrt(n))), 1, n);
  return { cols, rows: Math.ceil(n / cols), gapMm: Math.max(0, strip.gapMm ?? FRAME_STRIP_DEFAULT_GAP_MM) };
}

function rangeText(v: number): string {
  return Number.isInteger(v) ? String(v).replace('-', '−') : String(Number(v.toPrecision(4))).replace('-', '−');
}

/** Width the colour bar takes to the right of the frames (0 without one). */
export function frameStripColourBarWidthMm(strip: Pick<ImageFrameStrip, 'colorBar' | 'colorBarLabel' | 'min' | 'max'>, typo: Pick<TypographySpec, 'tickLabelSizePt'>): number {
  if (!strip.colorBar) return 0;
  const pt = typo.tickLabelSizePt;
  const labelW = Math.max(estimateTextWidthMm(rangeText(strip.min), pt), estimateTextWidthMm(rangeText(strip.max), pt));
  return BAR_GAP_MM + BAR_WIDTH_MM + TICK_MM + 0.5 + labelW + (strip.colorBarLabel?.trim() ? pt * PT_TO_MM * 1.5 : 0);
}

function cropFractions(content: Pick<ImagePanelContent, 'crop'>) {
  const c = content.crop;
  const cl = clamp(c?.left ?? 0, 0, 0.95);
  const ct = clamp(c?.top ?? 0, 0, 0.95);
  const cr = clamp(c?.right ?? 0, 0, 0.95 - cl);
  const cb = clamp(c?.bottom ?? 0, 0, 0.95 - ct);
  return { cl, ct, cr, cb };
}

/**
 * Panel height = k × width + c for a frame strip (all frames the same size, crop kept), before
 * the panel letter strip. Null when the picture is not a frame strip.
 */
export function frameStripShape(content: ImagePanelContent, imageW: number, imageH: number, typo: TypographySpec): { k: number; c: number } | null {
  const strip = content.frameStrip;
  if (!strip || strip.frames.length === 0 || !(imageW > 0 && imageH > 0)) return null;
  const g = frameStripGrid(strip);
  const { cl, ct, cr, cb } = cropFractions(content);
  const a = (imageH * (1 - ct - cb)) / (imageW * (1 - cl - cr));
  const bar = frameStripColourBarWidthMm(strip, typo);
  const k = (g.rows * a) / g.cols;
  return { k, c: -k * ((g.cols - 1) * g.gapMm + bar) + (g.rows - 1) * g.gapMm };
}

export interface FrameTileLayout {
  frame: ImageStripFrame;
  /** Geometry of this frame, in the same form as a single picture (for marks and the scale bar). */
  layout: ImagePanelLayout;
}

/** Where each frame goes inside `inner` (mm, panel-local), and the colour bar beside them. */
export function layoutFrameStrip(
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  inner: PictureRect,
  typo: TypographySpec,
): { tiles: FrameTileLayout[]; colourBar: PictureRect | null } {
  const strip = content.frameStrip;
  if (!strip || strip.frames.length === 0 || !(imageW > 0 && imageH > 0)) return { tiles: [], colourBar: null };
  const g = frameStripGrid(strip);
  const { cl, ct, cr, cb } = cropFractions(content);
  const source: PictureRect = { x: imageW * cl, y: imageH * ct, w: imageW * (1 - cl - cr), h: imageH * (1 - ct - cb) };
  const a = source.h / source.w;
  const bar = frameStripColourBarWidthMm(strip, typo);
  const twByW = (inner.w - (g.cols - 1) * g.gapMm - bar) / g.cols;
  const thByH = (inner.h - (g.rows - 1) * g.gapMm) / g.rows;
  const tw = Math.min(twByW, thByH / a);
  if (!(tw > 0)) return { tiles: [], colourBar: null };
  const th = tw * a;
  const gridW = g.cols * tw + (g.cols - 1) * g.gapMm;
  const gridH = g.rows * th + (g.rows - 1) * g.gapMm;
  const x0 = inner.x + Math.max(0, (inner.w - gridW - bar) / 2);
  const y0 = inner.y + Math.max(0, (inner.h - gridH) / 2);
  const tiles = strip.frames.map((frame, i) => {
    const col = i % g.cols;
    const row = Math.floor(i / g.cols);
    const dest: PictureRect = { x: x0 + col * (tw + g.gapMm), y: y0 + row * (th + g.gapMm), w: tw, h: th };
    return { frame, layout: { dest, source, margins: { top: 0, right: 0, bottom: 0, left: 0 }, imageW, imageH } };
  });
  const colourBar = bar > 0 ? { x: x0 + gridW + BAR_GAP_MM, y: y0, w: BAR_WIDTH_MM, h: g.rows === 1 ? th : gridH } : null;
  return { tiles, colourBar };
}

/** Size of one frame (mm) in a panel of this size: the picture page shows the first frame at it. */
export function frameStripTileSizeMm(
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  widthMm: number,
  heightMm: number,
  typo: TypographySpec,
): { w: number; h: number } | null {
  const m = imageAnnotationMargins(splitViewAnnotations(content), typo);
  const inner = { x: m.left, y: m.top, w: widthMm - m.left - m.right, h: heightMm - m.top - m.bottom };
  const t = layoutFrameStrip(content, imageW, imageH, inner, typo).tiles[0];
  return t ? { w: t.layout.dest.w, h: t.layout.dest.h } : null;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export interface FrameStripSceneHooks {
  /** Calibrated scale bar on one frame (the last). */
  drawScaleBar: (layout: ImagePanelLayout) => void;
  /** Grey box with a message where a frame cannot be drawn. */
  placeholder: (rect: PictureRect, message: string) => void;
}

/** A frame strip into `doc` (panel-local mm). */
export function drawFrameStrip(
  doc: SceneDocument,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  panelId: string,
  content: ImagePanelContent,
  imageW: number,
  imageH: number,
  box: PictureRect,
  typo: TypographySpec,
  hooks: FrameStripSceneHooks,
): void {
  const strip = content.frameStrip;
  if (!strip) return;
  const marks = splitViewAnnotations(content);
  const m = imageAnnotationMargins(marks, typo);
  const inner = { x: box.x + m.left, y: box.y + m.top, w: box.w - m.left - m.right, h: box.h - m.top - m.bottom };
  const { tiles, colourBar } = layoutFrameStrip(content, imageW, imageH, inner, typo);
  const layer = getOrCreateLayer(doc, 'data-points');
  const ann = getOrCreateLayer(doc, 'annotations');
  const times = frameStripShowsTimes(strip);
  const pt = typo.tickLabelSizePt;
  tiles.forEach(({ frame, layout }, i) => {
    const asset = frame.renderAssetId ? ws.assets?.find((a) => a.id === frame.renderAssetId) : undefined;
    const okMime = asset?.mimeType === 'image/png' || asset?.mimeType === 'image/jpeg';
    if (!asset || !asset.data || !okMime || !(asset.widthPx && asset.heightPx)) {
      hooks.placeholder(layout.dest, 'Not ready');
    } else {
      const sx = asset.widthPx / imageW;
      const sy = asset.heightPx / imageH;
      layer.nodes.push({
        kind: 'image',
        id: `${panelId}-frame-${i + 1}`,
        x: layout.dest.x,
        y: layout.dest.y,
        width: layout.dest.w,
        height: layout.dest.h,
        href: assetDataUri(asset),
        mimeType: asset.mimeType as 'image/png' | 'image/jpeg',
        pixelWidth: asset.widthPx,
        pixelHeight: asset.heightPx,
        sourceRect: { x: layout.source.x * sx, y: layout.source.y * sy, width: layout.source.w * sx, height: layout.source.h * sy },
        assetId: asset.id,
        dataAttr: { role: 'panel-image', frame: String(frame.index) },
      });
    }
    if (content.border) {
      ann.nodes.push({
        kind: 'rect',
        x: layout.dest.x,
        y: layout.dest.y,
        width: layout.dest.w,
        height: layout.dest.h,
        fill: 'none',
        stroke: typo.inkColor,
        strokeWidth: typo.axisLineWidthMm,
      });
    }
    const label = times ? frameTimeLabel(strip, frame.index) : null;
    if (label) {
      ann.nodes.push({
        kind: 'text',
        id: `${panelId}-frame-${i + 1}-time`,
        x: layout.dest.x + 0.8,
        y: layout.dest.y + 0.8 + pt * PT_TO_MM * 0.72,
        text: label,
        fontFamily: typo.fontFamily,
        fontSizePt: pt,
        fill: '#FFFFFF',
        textAnchor: 'start',
        dataAttr: { role: 'frame-time', frame: String(frame.index) },
      });
    }
    if (marks.length) pushAll(ann.nodes, drawImageAnnotations(`${panelId}-f${i + 1}`, { annotations: marks }, layout, typo));
  });
  // The scale bar goes on the last frame only.
  const last = tiles[tiles.length - 1];
  if (last) hooks.drawScaleBar(last.layout);
  if (colourBar) drawFrameStripColourBar(doc, panelId, strip, colourBar, typo);
}

/** Vertical colour bar: the strip's colours from `min` (bottom) to `max` (top), with both values. */
function drawFrameStripColourBar(doc: SceneDocument, panelId: string, strip: ImageFrameStrip, bar: PictureRect, typo: TypographySpec): void {
  const layer = getOrCreateLayer(doc, 'legend');
  const rows = Array.from({ length: 256 }, (_, i) => new Uint8Array([255 - i]));
  const png = encodeIndexedPng(1, rows, rows.map(() => 1), frameStripPalette(strip.lut));
  layer.nodes.push({
    kind: 'image',
    id: `${panelId}-colourbar`,
    x: bar.x,
    y: bar.y,
    width: bar.w,
    height: bar.h,
    href: `data:image/png;base64,${bytesToBase64(png)}`,
    mimeType: 'image/png',
    pixelWidth: 1,
    pixelHeight: 256,
    dataAttr: { role: 'frame-strip-colourbar' },
  });
  const sw = typo.axisLineWidthMm * 0.6;
  layer.nodes.push({ kind: 'rect', x: bar.x, y: bar.y, width: bar.w, height: bar.h, fill: 'none', stroke: typo.inkColor, strokeWidth: sw });
  const pt = typo.tickLabelSizePt;
  let maxW = 0;
  for (const [value, y] of [
    [strip.max, bar.y],
    [strip.min, bar.y + bar.h],
  ] as const) {
    layer.nodes.push({ kind: 'line', x1: bar.x + bar.w, y1: y, x2: bar.x + bar.w + TICK_MM, y2: y, stroke: typo.inkColor, strokeWidth: sw, strokeLinecap: 'butt' });
    const text = rangeText(value);
    maxW = Math.max(maxW, estimateTextWidthMm(text, pt));
    layer.nodes.push({
      kind: 'text',
      x: bar.x + bar.w + TICK_MM + 0.5,
      y,
      text,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'start',
      dominantBaseline: 'central',
      dataAttr: { role: 'frame-strip-colourbar-tick' },
    });
  }
  const label = strip.colorBarLabel?.trim();
  if (label) {
    layer.nodes.push({
      kind: 'text',
      id: `${panelId}-colourbar-label`,
      x: bar.x + bar.w + TICK_MM + 0.5 + maxW + 0.8 + pt * PT_TO_MM * 0.5,
      y: bar.y + bar.h / 2,
      text: label,
      fontFamily: typo.fontFamily,
      fontSizePt: pt,
      fill: typo.inkColor,
      textAnchor: 'middle',
      dominantBaseline: 'central',
      rotateDeg: -90,
      dataAttr: { role: 'frame-strip-colourbar-label' },
    });
  }
}

/**
 * How the frames were shown, for the legend or Methods, e.g. "Frames 1–41 every 10 of 120;
 * one linear display range (100–2400) for all frames, grey; 0.5 s between frames."
 */
export function describeFrameStrip(strip: ImageFrameStrip): string {
  const frames = describeFrameList(strip.frames.map((f) => f.index));
  const of = strip.stackFrames ? ` of ${strip.stackFrames}` : '';
  const ch = strip.channel ? ` (channel ${strip.channel})` : '';
  const lut = (FRAME_STRIP_LUTS.find((l) => l.id === (strip.lut ?? 'grey'))?.label ?? 'Grey').toLowerCase();
  const dt =
    strip.frameInterval && strip.frameInterval > 0 ? `; ${Number(strip.frameInterval.toPrecision(6))} ${strip.timeUnit ?? 's'} between frames` : '';
  return `Frames ${frames}${of}${ch}; one linear display range (${rangeText(strip.min)}–${rangeText(strip.max)}) for all frames, ${lut}${dt}.`;
}
