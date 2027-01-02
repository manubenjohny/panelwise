/**
 * Headless Physical-Millimeter SceneGraph Types for Panelwise
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 * All coordinates are expressed in physical print millimeters (mm),
 * with origin (0, 0) at the top-left of the figure artboard,
 * and typography sizes in typographic points (pt, 1 pt = 25.4 / 72 mm).
 */

import type { VectorDrawing } from './vector.js';
import type { PictureLevels } from '../schema/types.js';

export const PT_TO_MM = 25.4 / 72;
export const MM_TO_PT = 72 / 25.4;

export type SemanticLayerId =
  | 'background'
  | 'grid'
  | 'axes'
  | 'confidence-bands'
  | 'fit-curves'
  | 'error-bars'
  | 'data-points'
  | 'brackets'
  | 'legend'
  | 'annotations';

export const SEMANTIC_LAYER_ORDER: readonly SemanticLayerId[] = [
  'background',
  'grid',
  'axes',
  'confidence-bands',
  'fit-curves',
  'error-bars',
  'data-points',
  'brackets',
  'legend',
  'annotations',
] as const;

export type StrokeLineCap = 'butt' | 'round' | 'square';
export type StrokeLineJoin = 'miter' | 'round' | 'bevel';
export type TextAnchor = 'start' | 'middle' | 'end';
export type DominantBaseline = 'auto' | 'middle' | 'hanging' | 'central';
export type FontWeight = 'normal' | 'bold' | 400 | 500 | 600 | 700;
export type FontStyle = 'normal' | 'italic';

export type MarkerShape =
  | 'circle'
  | 'square'
  | 'triangle'
  | 'triangle-down'
  | 'diamond'
  | 'cross'
  | 'plus';

export interface SceneStyle {
  fill?: string;
  fillOpacity?: number;
  stroke?: string;
  strokeWidth?: number; // in mm
  strokeOpacity?: number;
  strokeDasharray?: number[]; // in mm
  strokeLinecap?: StrokeLineCap;
  strokeLinejoin?: StrokeLineJoin;
  opacity?: number;
}

export interface SceneRectNode extends SceneStyle {
  kind: 'rect';
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rx?: number;
  ry?: number;
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export interface SceneLineNode extends SceneStyle {
  kind: 'line';
  id?: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export interface SceneCircleNode extends SceneStyle {
  kind: 'circle';
  id?: string;
  cx: number;
  cy: number;
  r: number;
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export interface ScenePolylineNode extends SceneStyle {
  kind: 'polyline';
  id?: string;
  points: ReadonlyArray<readonly [number, number]>;
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export interface ScenePolygonNode extends SceneStyle {
  kind: 'polygon';
  id?: string;
  points: ReadonlyArray<readonly [number, number]>;
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export type PathCommand =
  | { op: 'M'; x: number; y: number }
  | { op: 'L'; x: number; y: number }
  | { op: 'C'; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: 'Q'; x1: number; y1: number; x: number; y: number }
  | { op: 'Z' };

export interface ScenePathNode extends SceneStyle {
  kind: 'path';
  id?: string;
  commands: readonly PathCommand[];
  clipId?: string;
  dataAttr?: Record<string, string>;
}

export interface SceneTextNode {
  kind: 'text';
  id?: string;
  x: number;
  y: number;
  text: string;
  fontFamily?: string;
  fontSizePt: number;
  fontWeight?: FontWeight;
  fontStyle?: FontStyle;
  /** A line under the whole text. (Single underlined characters are written in `text` itself.) */
  underline?: boolean;
  fill?: string;
  opacity?: number;
  textAnchor?: TextAnchor;
  dominantBaseline?: DominantBaseline;
  rotateDeg?: number; // rotation around (x, y) in degrees
  dataAttr?: Record<string, string>;
}

export interface SceneGroupNode {
  kind: 'group';
  id?: string;
  className?: string;
  translateX?: number;
  translateY?: number;
  clipId?: string;
  opacity?: number;
  children: SceneNode[];
  dataAttr?: Record<string, string>;
}

/**
 * A raster picture (PNG or JPEG) drawn into a destination rectangle.
 * `sourceRect` (in image pixels) is stretched onto `x, y, width, height`; anything of the
 * source outside `sourceRect` is cropped away.
 */
export interface SceneImageNode {
  kind: 'image';
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…`. */
  href: string;
  mimeType: 'image/png' | 'image/jpeg';
  /** Natural size of the encoded image in pixels. */
  pixelWidth: number;
  pixelHeight: number;
  /** Part of the image shown, in pixels. Default: the whole image. */
  sourceRect?: { x: number; y: number; width: number; height: number };
  opacity?: number;
  clipId?: string;
  /** Workspace asset the bytes came from (lets interactive views use a cached object URL). */
  assetId?: string;
  /** Linear brightness / contrast applied to every pixel (see `PictureLevels`). */
  levels?: PictureLevels;
  dataAttr?: Record<string, string>;
}

/**
 * An imported vector diagram (see `./vector.ts`). `sourceRect` (drawing user units, default
 * the drawing's viewBox) is mapped onto `x, y, width, height`; content outside is clipped.
 */
export interface SceneVectorNode {
  kind: 'vector';
  id?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  drawing: VectorDrawing;
  sourceRect?: { x: number; y: number; width: number; height: number };
  opacity?: number;
  clipId?: string;
  assetId?: string;
  dataAttr?: Record<string, string>;
}

export type SceneNode =
  | SceneRectNode
  | SceneLineNode
  | SceneCircleNode
  | ScenePolylineNode
  | ScenePolygonNode
  | ScenePathNode
  | SceneTextNode
  | SceneImageNode
  | SceneVectorNode
  | SceneGroupNode;

export interface SceneClipRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SceneLayer {
  id: SemanticLayerId | string;
  label?: string;
  nodes: SceneNode[];
}

export interface SceneAxisDomainMeta {
  min: number;
  max: number;
  scale: 'linear' | 'log10' | 'log2' | 'ln';
  reverse?: boolean;
  /** The numbers written along it, for scripts that draw the same axis. */
  ticks?: ReadonlyArray<{ value: number; label: string }>;
}

export interface SceneMetadata {
  title?: string;
  description?: string;
  journalPreset?: string;
  paletteId?: string;
  generator?: string;
  dpiHint?: number;
  /** Physical plot frame bounds in mm for interactive UI hit-testing & snap guides */
  plotBoxMm?: { x: number; y: number; width: number; height: number };
  /**
   * Set when an axis was placed away from its usual edge (X along the top, Y on the right,
   * numbers or title moved): where its labels ended up ('none' = inside the plot only) and how
   * far the axes reach beyond the plot's top and right edges, in mm.
   */
  axisPlacement?: {
    x?: 'bottom' | 'top' | 'none';
    y?: 'left' | 'right' | 'none';
    topBandMm: number;
    rightBandMm: number;
  };
  /** Rendered axis domains for interactive UI hit-testing (e.g. ref-line drag) */
  xDomain?: SceneAxisDomainMeta;
  yDomain?: SceneAxisDomainMeta;
  /**
   * Where each data set stands on a graph with groups side by side, left to right (dragging a group
   * to a new place). `cluster` counts the groups of bars along the axis of a grouped graph.
   */
  seriesSlots?: Array<{ seriesId: string; cluster: number; xMm: number; widthMm: number }>;
  /** Rendered panel boxes for multi-panel layouts */
  panels?: Array<{
    panelId: string;
    label: string;
    xMm: number;
    yMm: number;
    widthMm: number;
    heightMm: number;
    /** Plot area of a graph panel, in figure mm (alignment guides, legend dragging). */
    plotBoxMm?: { x: number; y: number; width: number; height: number };
  }>;
  /**
   * Diagram panels: conversion notes (rasterised elements, simplified features). Graphs: data that
   * could not be drawn (e.g. "3 values ≤ 0 can't be shown on a log axis").
   */
  warnings?: string[];
}

export interface SceneDocument {
  widthMm: number;
  heightMm: number;
  backgroundColor?: string;
  defaultFontFamily?: string;
  clips?: SceneClipRect[];
  layers: SceneLayer[];
  metadata?: SceneMetadata;
}

/**
 * Helper to create a clean empty SceneDocument with all canonical semantic layers.
 */
export function createEmptySceneDocument(
  widthMm: number,
  heightMm: number,
  options: {
    backgroundColor?: string;
    defaultFontFamily?: string;
    metadata?: SceneMetadata;
  } = {},
): SceneDocument {
  return {
    widthMm,
    heightMm,
    backgroundColor: options.backgroundColor ?? '#ffffff',
    defaultFontFamily: options.defaultFontFamily ?? 'Arial, Helvetica, sans-serif',
    clips: [],
    layers: SEMANTIC_LAYER_ORDER.map((id) => ({ id, nodes: [] })),
    metadata: {
      generator: 'Panelwise',
      ...options.metadata,
    },
  };
}

/** Get or create a semantic layer on a SceneDocument. */
export function getOrCreateLayer(doc: SceneDocument, id: SemanticLayerId | string): SceneLayer {
  let layer = doc.layers.find((l) => l.id === id);
  if (!layer) {
    layer = { id, nodes: [] };
    doc.layers.push(layer);
  }
  return layer;
}

/** Convenience marker builder returning a SceneNode centered at (cx, cy) with radius r (mm). */
export function createMarkerNode(
  shape: MarkerShape,
  cx: number,
  cy: number,
  r: number,
  style: SceneStyle & { id?: string; clipId?: string; dataAttr?: Record<string, string> },
): SceneNode {
  switch (shape) {
    case 'circle':
      return { kind: 'circle', cx, cy, r, ...style };
    case 'square':
      return {
        kind: 'rect',
        x: cx - r * 0.88,
        y: cy - r * 0.88,
        width: r * 1.76,
        height: r * 1.76,
        ...style,
      };
    case 'triangle': {
      const h = r * 1.15;
      const w = r * 1.05;
      return {
        kind: 'polygon',
        points: [
          [cx, cy - h],
          [cx + w, cy + h * 0.72],
          [cx - w, cy + h * 0.72],
        ],
        ...style,
      };
    }
    case 'triangle-down': {
      const h = r * 1.15;
      const w = r * 1.05;
      return {
        kind: 'polygon',
        points: [
          [cx, cy + h],
          [cx + w, cy - h * 0.72],
          [cx - w, cy - h * 0.72],
        ],
        ...style,
      };
    }
    case 'diamond': {
      const d = r * 1.18;
      return {
        kind: 'polygon',
        points: [
          [cx, cy - d],
          [cx + d, cy],
          [cx, cy + d],
          [cx - d, cy],
        ],
        ...style,
      };
    }
    case 'cross': {
      const d = r * 0.85;
      const fillColor = style.fill && style.fill !== 'none' ? style.fill : undefined;
      const isWhiteStroke =
        typeof style.stroke === 'string' &&
        /^#(?:fff|ffffff)$/i.test(style.stroke.trim());
      const strokeColor =
        fillColor ??
        (!isWhiteStroke && style.stroke && style.stroke !== 'none'
          ? style.stroke
          : '#111114');
      const strokeW = fillColor
        ? Math.max(0.35, r * 0.45)
        : Math.max(style.strokeWidth ?? 0, Math.max(0.22, r * 0.36));
      return {
        kind: 'path',
        commands: [
          { op: 'M', x: cx - d, y: cy - d },
          { op: 'L', x: cx + d, y: cy + d },
          { op: 'M', x: cx + d, y: cy - d },
          { op: 'L', x: cx - d, y: cy + d },
        ],
        ...style,
        fill: 'none',
        fillOpacity: undefined,
        stroke: strokeColor,
        strokeWidth: strokeW,
        strokeOpacity: style.strokeOpacity ?? style.fillOpacity,
        strokeLinecap: style.strokeLinecap ?? 'round',
      };
    }
    case 'plus': {
      const d = r * 0.95;
      const fillColor = style.fill && style.fill !== 'none' ? style.fill : undefined;
      const isWhiteStroke =
        typeof style.stroke === 'string' &&
        /^#(?:fff|ffffff)$/i.test(style.stroke.trim());
      const strokeColor =
        fillColor ??
        (!isWhiteStroke && style.stroke && style.stroke !== 'none'
          ? style.stroke
          : '#111114');
      const strokeW = fillColor
        ? Math.max(0.35, r * 0.45)
        : Math.max(style.strokeWidth ?? 0, Math.max(0.22, r * 0.36));
      return {
        kind: 'path',
        commands: [
          { op: 'M', x: cx - d, y: cy },
          { op: 'L', x: cx + d, y: cy },
          { op: 'M', x: cx, y: cy - d },
          { op: 'L', x: cx, y: cy + d },
        ],
        ...style,
        fill: 'none',
        fillOpacity: undefined,
        stroke: strokeColor,
        strokeWidth: strokeW,
        strokeOpacity: style.strokeOpacity ?? style.fillOpacity,
        strokeLinecap: style.strokeLinecap ?? 'round',
      };
    }
  }
}
