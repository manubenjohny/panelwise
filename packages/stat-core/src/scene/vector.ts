/**
 * Vector drawing model for imported diagrams (SVG from Inkscape / Illustrator / BioRender /
 * Canvas X, PDF and Illustrator `.ai` files saved with PDF compatibility).
 *
 * An imported file is converted once into a `VectorDrawing`: a resolution-independent
 * display list of paths, text and embedded pictures with affine transforms, solid and
 * gradient paints and path clipping. Every exporter (SVG, PDF, EPS) writes it back out as
 * vector; the raster exporter flattens it. Pure data, JSON-serialisable.
 *
 * Coordinates are in the drawing's own user space (`viewBox`). Matrices follow the SVG / PDF
 * convention `[a, b, c, d, e, f]`: x' = a·x + c·y + e, y' = b·x + d·y + f, with y pointing down
 * (SVG orientation; PDF importers flip into this space).
 */

import type { PathCommand } from './types.js';

export type Matrix2D = [number, number, number, number, number, number];

export const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

/** Product `m1 × m2` (apply `m2` first, then `m1`). */
export function multiplyMatrix2D(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  const [a1, b1, c1, d1, e1, f1] = m1;
  const [a2, b2, c2, d2, e2, f2] = m2;
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1,
  ];
}

export function applyMatrix2D(m: Matrix2D, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

export function invertMatrix2D(m: Matrix2D): Matrix2D | null {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export interface VectorGradientStop {
  /** 0–1 along the gradient. */
  offset: number;
  /** `#rrggbb`. */
  color: string;
  /** 0–1. Default 1. */
  opacity?: number;
}

export interface VectorLinearGradient {
  type: 'linear';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stops: VectorGradientStop[];
  /** Gradient space → the painted item's local space (after `gradientUnits` resolution). */
  transform?: Matrix2D;
  spread?: 'pad' | 'reflect' | 'repeat';
}

export interface VectorRadialGradient {
  type: 'radial';
  cx: number;
  cy: number;
  r: number;
  /** Focal point (defaults to the centre). */
  fx?: number;
  fy?: number;
  stops: VectorGradientStop[];
  transform?: Matrix2D;
  spread?: 'pad' | 'reflect' | 'repeat';
}

export interface VectorSolidPaint {
  type: 'solid';
  /** `#rrggbb`. */
  color: string;
}

export type VectorPaint = VectorSolidPaint | VectorLinearGradient | VectorRadialGradient;

export interface VectorStroke {
  paint: VectorPaint;
  /** In the item's local user units (scaled by its transform when drawn). */
  width: number;
  opacity?: number;
  lineCap?: 'butt' | 'round' | 'square';
  lineJoin?: 'miter' | 'round' | 'bevel';
  miterLimit?: number;
  dash?: number[];
  dashOffset?: number;
}

export interface VectorClip {
  /** Clip outline in the coordinate space of the group it belongs to (inside the group's transform). */
  commands: PathCommand[];
  fillRule?: 'nonzero' | 'evenodd';
  /** Extra transform applied to the outline. */
  transform?: Matrix2D;
}

interface VectorItemBase {
  /** Local → parent transform. */
  transform?: Matrix2D;
  /** 0–1 multiplier applied to the whole item. */
  opacity?: number;
  /** Original element id, kept for debugging. */
  sourceId?: string;
  /**
   * The piece's place in its drawing ("4.0.12"), written on it when the drawing is read (see
   * `drawing-edits.ts`). Not part of a stored drawing.
   */
  piece?: string;
}

export interface VectorPathItem extends VectorItemBase {
  type: 'path';
  /** Absolute commands in local user units. */
  commands: PathCommand[];
  fill?: VectorPaint | null;
  fillOpacity?: number;
  fillRule?: 'nonzero' | 'evenodd';
  stroke?: VectorStroke | null;
}

export interface VectorTextItem extends VectorItemBase {
  type: 'text';
  x: number;
  y: number;
  text: string;
  fontFamily?: string;
  /** Font size in local user units. */
  fontSize: number;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  anchor?: 'start' | 'middle' | 'end';
  fill?: VectorPaint | null;
  fillOpacity?: number;
}

export interface VectorImageItem extends VectorItemBase {
  type: 'image';
  /** Rectangle the picture fills, in local user units. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…`. */
  href: string;
  mimeType: 'image/png' | 'image/jpeg';
  pixelWidth: number;
  pixelHeight: number;
  /** Set when this picture stands in for an element that could not be kept as vector. */
  rasterizedFrom?: string;
}

export interface VectorGroupItem extends VectorItemBase {
  type: 'group';
  items: VectorItem[];
  clip?: VectorClip;
}

export type VectorItem = VectorPathItem | VectorTextItem | VectorImageItem | VectorGroupItem;

export interface VectorDrawing {
  /** User-space box of the drawing; this is what gets fitted into a panel. */
  viewBox: { x: number; y: number; width: number; height: number };
  /** Physical size declared by the file, when it used absolute units. */
  intrinsicWidthMm?: number;
  intrinsicHeightMm?: number;
  items: VectorItem[];
  /** Human-readable notes about anything simplified or dropped during conversion. */
  warnings: string[];
  /** Elements that were drawn as a picture instead of vector (filters, masks…). */
  rasterizedElements?: string[];
  /** Program that produced the source file, when recognisable (Inkscape, Illustrator…). */
  sourceApp?: string;
}
