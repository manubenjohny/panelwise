/**
 * Flattens an imported vector diagram (`SceneVectorNode`) into the basic SceneNodes that the
 * pure-TS rasterizer (`raster.ts`) draws, in the node's own mm frame (the same frame as
 * `node.x` / `node.y`, so the result can replace the vector node in place).
 *
 * - Every transform (node placement × group transforms × item transform) is baked into the
 *   coordinates: paths become `path` nodes with absolute mm commands (affine maps keep Béziers
 *   exact; quadratics stay quadratics). Stroke width and dash lengths are scaled by
 *   sqrt(|det|) of the full transform.
 * - Clipping: the rasterizer only knows axis-aligned clip rectangles, so the effective clip of
 *   every node is the intersection of the node rectangle, `opts.outerClip` and the group clip
 *   paths' bounding boxes — exact for axis-aligned rectangular clips, the bounding box for any
 *   other clip shape. Clip rectangles are returned in `clips` and referenced by `clipId`.
 *   Content entirely outside its clip is dropped.
 * - Fills: solid colours as-is. Linear gradients whose colour varies along one mm axis only
 *   (the usual horizontal / vertical gradient, after all transforms) are drawn as up to 64
 *   colour bands, each the same path clipped to a strip; spread pad / reflect / repeat are
 *   honoured. Radial gradients and oblique linear gradients use the mean stop colour.
 * - A shape's outlines are filled together, so holes stay holes (the counter of an outlined
 *   "4" or "o", a ring): by winding, as SVG does, or even-odd where the drawing says so
 *   (`fillRule` on the flattened node).
 * - Gradient strokes use the mean stop colour; dash offset is not supported by the rasterizer.
 * - Group opacity is multiplied into the children.
 * - Text becomes `text` nodes (font size in pt from the transformed em height, `rotateDeg` from
 *   the transform's x axis), wrapped in a group carrying the clip.
 * - Pictures become `image` nodes. A picture that is mirrored, turned or slanted (Matplotlib
 *   stores every picture of an SVG upside down and mirrors it back) also carries `placement`,
 *   the map from the picture onto the page, which the rasterizer draws it through; its
 *   `x, y, width, height` are then the bounding box. Empty placeholders (`href: ''`) are dropped.
 *
 * Pure TypeScript, no DOM, no Node builtins.
 */

import {
  MM_TO_PT,
  applyMatrix2D,
  invertMatrix2D,
  multiplyMatrix2D,
  type Matrix2D,
  type PathCommand,
  type SceneClipRect,
  type SceneGroupNode,
  type SceneImageNode,
  type SceneNode,
  type ScenePathNode,
  type SceneTextNode,
  type VectorGroupItem,
  type VectorImageItem,
  type VectorItem,
  type VectorPathItem,
  type VectorTextItem,
  type SceneVectorNode,
} from '@sigcurve/stat-core';
import {
  activeStroke,
  labelWidth,
  clamp01,
  effectiveFill,
  flatPaintColor,
  isIdentityMatrix,
  isUsableMatrix,
  matrixDeterminant,
  normalizeDashArray,
  resolveVectorPaint,
  rgbUnitToHex,
  sampleGradientStops,
  vectorPlacementMatrix,
  type ResolvedVectorPaint,
} from './vector-pdf.js';

export interface FlattenVectorOptions {
  /** Prefix for generated clip ids (default: unique per call, derived from `node.id`). */
  idPrefix?: string;
  /**
   * Additional clip rectangle in the node's mm frame — e.g. the document clip the node's own
   * `clipId` refers to (the rasterizer does not intersect nested clips, so pass it here).
   */
  outerClip?: { x: number; y: number; width: number; height: number };
}

export interface FlattenedVectorNode {
  nodes: SceneNode[];
  clips: SceneClipRect[];
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

let flattenCounter = 0;

function intersectBox(a: Box, b: Box | null | undefined): Box | null {
  if (!b) return a;
  const r = { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) };
  return r.x1 > r.x0 && r.y1 > r.y0 ? r : null;
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

function boxOfPoints(pts: ReadonlyArray<readonly [number, number]>): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of pts) {
    if (x < box.x0) box.x0 = x;
    if (y < box.y0) box.y0 = y;
    if (x > box.x1) box.x1 = x;
    if (y > box.y1) box.y1 = y;
  }
  return box;
}

/**
 * Apply `m` to absolute path commands. Adds an explicit `M` for an implicit start and after a
 * `Z` that is followed by more drawing (the rasterizer needs every subpath to start with M).
 * Null when a coordinate is not finite.
 */
export function transformPathCommands(commands: readonly PathCommand[], m: Matrix2D): PathCommand[] | null {
  const out: PathCommand[] = [];
  const tp = (x: number, y: number) => applyMatrix2D(m, x, y);
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let open = false;
  const ensureStart = (): void => {
    if (!open) {
      const [x, y] = tp(cx, cy);
      out.push({ op: 'M', x, y });
      sx = cx;
      sy = cy;
      open = true;
    }
  };
  for (const c of commands) {
    switch (c.op) {
      case 'M': {
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        const [x, y] = tp(c.x, c.y);
        out.push({ op: 'M', x, y });
        cx = sx = c.x;
        cy = sy = c.y;
        open = true;
        break;
      }
      case 'L': {
        if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) return null;
        ensureStart();
        const [x, y] = tp(c.x, c.y);
        out.push({ op: 'L', x, y });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'C': {
        if (![c.x1, c.y1, c.x2, c.y2, c.x, c.y].every(Number.isFinite)) return null;
        ensureStart();
        const [x1, y1] = tp(c.x1, c.y1);
        const [x2, y2] = tp(c.x2, c.y2);
        const [x, y] = tp(c.x, c.y);
        out.push({ op: 'C', x1, y1, x2, y2, x, y });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Q': {
        if (![c.x1, c.y1, c.x, c.y].every(Number.isFinite)) return null;
        ensureStart();
        const [x1, y1] = tp(c.x1, c.y1);
        const [x, y] = tp(c.x, c.y);
        out.push({ op: 'Q', x1, y1, x, y });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Z':
        if (open) {
          out.push({ op: 'Z' });
          open = false;
          cx = sx;
          cy = sy;
        }
        break;
    }
  }
  return out;
}

/** Parameters t ∈ (0, 1) where a 1-D cubic Bézier has a derivative zero. */
function cubicExtrema(p0: number, p1: number, p2: number, p3: number): number[] {
  const a = p1 - p0;
  const b = p2 - p1;
  const c = p3 - p2;
  const A = a - 2 * b + c;
  const B = 2 * (b - a);
  const C = a;
  const ts: number[] = [];
  if (Math.abs(A) < 1e-12) {
    if (Math.abs(B) > 1e-12) ts.push(-C / B);
  } else {
    const disc = B * B - 4 * A * C;
    if (disc >= 0) {
      const sq = Math.sqrt(disc);
      ts.push((-B + sq) / (2 * A), (-B - sq) / (2 * A));
    }
  }
  return ts.filter((t) => t > 0 && t < 1);
}

function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

/** Exact bounding box of absolute path commands (curve extrema included). Null when empty. */
export function pathCommandsBounds(commands: readonly PathCommand[]): Box | null {
  const pts: Array<[number, number]> = [];
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  for (const c of commands) {
    if (c.op === 'M') {
      cx = sx = c.x;
      cy = sy = c.y;
      pts.push([cx, cy]);
    } else if (c.op === 'L') {
      cx = c.x;
      cy = c.y;
      pts.push([cx, cy]);
    } else if (c.op === 'C') {
      for (const t of cubicExtrema(cx, c.x1, c.x2, c.x)) pts.push([cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t)]);
      for (const t of cubicExtrema(cy, c.y1, c.y2, c.y)) pts.push([cubicAt(cx, c.x1, c.x2, c.x, t), cubicAt(cy, c.y1, c.y2, c.y, t)]);
      cx = c.x;
      cy = c.y;
      pts.push([cx, cy]);
    } else if (c.op === 'Q') {
      // Elevate to cubic for the extrema search.
      const c1x = cx + (2 / 3) * (c.x1 - cx);
      const c1y = cy + (2 / 3) * (c.y1 - cy);
      const c2x = c.x + (2 / 3) * (c.x1 - c.x);
      const c2y = c.y + (2 / 3) * (c.y1 - c.y);
      for (const t of cubicExtrema(cx, c1x, c2x, c.x)) pts.push([cubicAt(cx, c1x, c2x, c.x, t), cubicAt(cy, c1y, c2y, c.y, t)]);
      for (const t of cubicExtrema(cy, c1y, c2y, c.y)) pts.push([cubicAt(cx, c1x, c2x, c.x, t), cubicAt(cy, c1y, c2y, c.y, t)]);
      cx = c.x;
      cy = c.y;
      pts.push([cx, cy]);
    } else if (c.op === 'Z') {
      cx = sx;
      cy = sy;
    }
  }
  if (pts.length === 0) return null;
  return boxOfPoints(pts);
}

function hasDrawableSegment(commands: readonly PathCommand[]): boolean {
  return commands.some((c) => c.op === 'L' || c.op === 'C' || c.op === 'Q');
}

function applySpread(t: number, spread: 'pad' | 'reflect' | 'repeat' | undefined): number {
  if (!Number.isFinite(t)) return 0;
  if (spread === 'repeat') return t - Math.floor(t);
  if (spread === 'reflect') {
    const m = ((t % 2) + 2) % 2;
    return m > 1 ? 2 - m : m;
  }
  return clamp01(t);
}

interface FlatCtx {
  nodes: SceneNode[];
  clips: SceneClipRect[];
  clipIds: Map<string, string>;
  prefix: string;
}

function clipIdFor(ctx: FlatCtx, box: Box): string {
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  const key = `${r(box.x0)},${r(box.y0)},${r(box.x1)},${r(box.y1)}`;
  let id = ctx.clipIds.get(key);
  if (!id) {
    id = `${ctx.prefix}-clip${ctx.clipIds.size + 1}`;
    ctx.clipIds.set(key, id);
    ctx.clips.push({ id, x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 });
  }
  return id;
}

/**
 * Colour bands for a linear gradient that varies along one mm axis only. Returns false when
 * the gradient is oblique / radial (caller falls back to the mean colour).
 */
function emitLinearGradientBands(
  ctx: FlatCtx,
  commands: PathCommand[],
  bounds: Box,
  clip: Box,
  paint: Extract<ResolvedVectorPaint, { kind: 'gradient' }>,
  local: Matrix2D,
  fillAlpha: number,
  opacity: number,
  evenOdd = false,
): boolean {
  const g = paint.source;
  if (g.type !== 'linear') return false;
  const inv = invertMatrix2D(multiplyMatrix2D(local, paint.matrix));
  if (!inv) return false;
  const dx = g.x2 - g.x1;
  const dy = g.y2 - g.y1;
  const len2 = dx * dx + dy * dy;
  if (!(len2 > 0)) return false;
  // t(p) = gx·x + gy·y + t0 for a mm point p.
  const gx = (inv[0] * dx + inv[1] * dy) / len2;
  const gy = (inv[2] * dx + inv[3] * dy) / len2;
  const t0 = ((inv[4] - g.x1) * dx + (inv[5] - g.y1) * dy) / len2;
  const region = intersectBox(bounds, clip);
  if (!region) return true; // nothing visible
  const spanX = Math.abs(gx) * (region.x1 - region.x0);
  const spanY = Math.abs(gy) * (region.y1 - region.y0);
  let axis: 'x' | 'y' | 'none';
  if (spanX + spanY < 0.004) axis = 'none';
  else if (spanY <= 0.01) axis = 'x';
  else if (spanX <= 0.01) axis = 'y';
  else return false;

  const pushBand = (band: Box, t: number): void => {
    const c = sampleGradientStops(paint.stops, applySpread(t, g.spread));
    const a = fillAlpha * c.alpha;
    if (a <= 0) return;
    const node: FilledPathNode = {
      kind: 'path',
      commands,
      fill: rgbUnitToHex(c.rgb),
      fillOpacity: a,
      stroke: 'none',
      opacity,
      clipId: clipIdFor(ctx, band),
    };
    if (evenOdd) node.fillRule = 'evenodd';
    ctx.nodes.push(node);
  };
  const cxm = (region.x0 + region.x1) / 2;
  const cym = (region.y0 + region.y1) / 2;
  if (axis === 'none') {
    pushBand(region, gx * cxm + gy * cym + t0);
    return true;
  }
  const lo = axis === 'x' ? region.x0 : region.y0;
  const hi = axis === 'x' ? region.x1 : region.y1;
  const span = axis === 'x' ? spanX : spanY;
  let n = Math.max(2, Math.min(64, Math.ceil(span * 32)));
  n = Math.max(1, Math.min(n, Math.floor((hi - lo) / 0.05)));
  const w = (hi - lo) / n;
  for (let i = 0; i < n; i++) {
    const a = lo + i * w;
    const b = i === n - 1 ? hi : lo + (i + 1) * w;
    const mid = (a + b) / 2;
    const band: Box = axis === 'x' ? { x0: a, y0: region.y0, x1: b, y1: region.y1 } : { x0: region.x0, y0: a, x1: region.x1, y1: b };
    pushBand(band, axis === 'x' ? gx * mid + gy * cym + t0 : gx * cxm + gy * mid + t0);
  }
  return true;
}

function flattenPath(ctx: FlatCtx, item: VectorPathItem, m: Matrix2D, clip: Box, opacity: number): void {
  const commands = transformPathCommands(item.commands ?? [], m);
  if (!commands || !hasDrawableSegment(commands)) return;
  const bounds = pathCommandsBounds(commands);
  if (!bounds) return;
  const scale = Math.sqrt(Math.abs(matrixDeterminant(m)));
  const stroke = activeStroke(item.stroke);
  const strokeFlat = stroke ? flatPaintColor(stroke.paint) : null;
  const strokeAlpha = stroke && strokeFlat ? clamp01(stroke.opacity ?? 1) * strokeFlat.alpha : 0;
  const hasStroke = Boolean(stroke && strokeFlat && strokeAlpha > 0);
  const strokeWidth = hasStroke && stroke ? stroke.width * scale : 0;
  const pad = strokeWidth / 2 + (stroke?.lineJoin === 'miter' || !stroke?.lineJoin ? strokeWidth * 2 : 0);
  if (!boxesOverlap({ x0: bounds.x0 - pad, y0: bounds.y0 - pad, x1: bounds.x1 + pad, y1: bounds.y1 + pad }, clip)) return;

  const fill = resolveVectorPaint(effectiveFill(item.fill));
  const fillAlphaBase = clamp01(item.fillOpacity ?? 1);
  let fillHex = 'none';
  let fillOpacity = 0;
  if (fill.kind === 'solid') {
    fillHex = rgbUnitToHex(fill.rgb);
    fillOpacity = fillAlphaBase * fill.alpha;
  } else if (fill.kind === 'gradient' && fillAlphaBase > 0) {
    const banded = emitLinearGradientBands(ctx, commands, bounds, clip, fill, m, fillAlphaBase, opacity, item.fillRule === 'evenodd');
    if (!banded) {
      fillHex = rgbUnitToHex(fill.mean.rgb);
      fillOpacity = fillAlphaBase * fill.mean.alpha;
    }
  }
  const hasFill = fillHex !== 'none' && fillOpacity > 0;
  if (!hasFill && !hasStroke) return;

  const node: FilledPathNode = {
    kind: 'path',
    commands,
    fill: hasFill ? fillHex : 'none',
    opacity,
    clipId: clipIdFor(ctx, clip),
  };
  if (item.fillRule === 'evenodd') node.fillRule = 'evenodd';
  if (hasFill) node.fillOpacity = fillOpacity;
  if (hasStroke && stroke && strokeFlat) {
    node.stroke = rgbUnitToHex(strokeFlat.rgb);
    node.strokeWidth = strokeWidth;
    node.strokeOpacity = strokeAlpha;
    node.strokeLinecap = stroke.lineCap ?? 'butt';
    node.strokeLinejoin = stroke.lineJoin ?? 'miter';
    const dash = normalizeDashArray(stroke.dash);
    if (dash) node.strokeDasharray = dash.map((d) => d * scale);
  } else {
    node.stroke = 'none';
  }
  ctx.nodes.push(node);
}

function flattenText(ctx: FlatCtx, item: VectorTextItem, m: Matrix2D, clip: Box, opacity: number): void {
  const text = (item.text ?? '').replace(/[\r\n\t]+/g, ' ');
  if (!text.trim()) return;
  if (![item.x, item.y, item.fontSize].every(Number.isFinite) || item.fontSize <= 0) return;
  const color = flatPaintColor(effectiveFill(item.fill));
  if (!color) return;
  const alpha = opacity * clamp01(item.fillOpacity ?? 1) * color.alpha;
  if (alpha <= 0) return;
  const w = labelWidth(text, item.fontSize, item.fontWeight, item.fontStyle, item.fontFamily);
  const dx = item.anchor === 'middle' ? -w / 2 : item.anchor === 'end' ? -w : 0;
  const corners = [
    [item.x + dx, item.y - item.fontSize * 0.8],
    [item.x + dx + w, item.y - item.fontSize * 0.8],
    [item.x + dx, item.y + item.fontSize * 0.25],
    [item.x + dx + w, item.y + item.fontSize * 0.25],
  ].map(([x, y]) => applyMatrix2D(m, x, y));
  if (!boxesOverlap(boxOfPoints(corners), clip)) return;

  const [x, y] = applyMatrix2D(m, item.x, item.y);
  const emMm = item.fontSize * Math.hypot(m[2], m[3]);
  const rotateDeg = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  const node: SceneTextNode = {
    kind: 'text',
    x,
    y,
    text,
    fontSizePt: emMm * MM_TO_PT,
    fill: rgbUnitToHex(color.rgb),
    opacity: alpha,
    textAnchor: item.anchor ?? 'start',
  };
  if (item.fontFamily) node.fontFamily = item.fontFamily;
  if (item.fontWeight) node.fontWeight = item.fontWeight;
  if (item.fontStyle) node.fontStyle = item.fontStyle;
  if (Math.abs(rotateDeg) > 1e-9) node.rotateDeg = rotateDeg;
  const group: SceneGroupNode = { kind: 'group', clipId: clipIdFor(ctx, clip), children: [node] };
  ctx.nodes.push(group);
}

/** A shape as the rasterizer fills it: by winding unless the drawing asks for even-odd. */
export interface FilledPathNode extends ScenePathNode {
  fillRule?: 'evenodd';
}

/**
 * A picture as the rasterizer draws it. `placement`, when set, maps the picture's unit square
 * (u to the right, v down, both 0 to 1 across the picture) onto the page in mm: the picture is
 * mirrored, turned or slanted, and `x, y, width, height` are only its bounding box.
 */
export interface PlacedImageNode extends SceneImageNode {
  placement?: Matrix2D;
}

/** Does the map draw the picture upright in its box: no mirroring, no turn, no slant? */
function isUprightPlacement(p: Matrix2D): boolean {
  const size = Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2]), Math.abs(p[3]));
  return p[0] > 0 && p[3] > 0 && Math.abs(p[1]) <= size * 1e-9 && Math.abs(p[2]) <= size * 1e-9;
}

function flattenImage(ctx: FlatCtx, item: VectorImageItem, m: Matrix2D, clip: Box, opacity: number): void {
  if (!item.href) return;
  if (![item.x, item.y, item.width, item.height].every(Number.isFinite)) return;
  if (item.width <= 0 || item.height <= 0) return;
  const box = boxOfPoints([
    applyMatrix2D(m, item.x, item.y),
    applyMatrix2D(m, item.x + item.width, item.y),
    applyMatrix2D(m, item.x, item.y + item.height),
    applyMatrix2D(m, item.x + item.width, item.y + item.height),
  ]);
  if (!(box.x1 > box.x0) || !(box.y1 > box.y0) || !boxesOverlap(box, clip)) return;
  const node: PlacedImageNode = {
    kind: 'image',
    x: box.x0,
    y: box.y0,
    width: box.x1 - box.x0,
    height: box.y1 - box.y0,
    href: item.href,
    mimeType: item.mimeType,
    pixelWidth: item.pixelWidth,
    pixelHeight: item.pixelHeight,
    opacity,
    clipId: clipIdFor(ctx, clip),
  };
  const placement = multiplyMatrix2D(m, [item.width, 0, 0, item.height, item.x, item.y]);
  if (!isUprightPlacement(placement)) node.placement = placement;
  ctx.nodes.push(node);
}

function flattenGroup(ctx: FlatCtx, item: VectorGroupItem, m: Matrix2D, clip: Box, opacity: number): void {
  let inner: Box | null = clip;
  if (item.clip) {
    const ct = item.clip.transform;
    if (ct && !isUsableMatrix(ct)) return;
    const cm = ct && !isIdentityMatrix(ct) ? multiplyMatrix2D(m, ct) : m;
    const cmds = transformPathCommands(item.clip.commands ?? [], cm);
    if (!cmds || !hasDrawableSegment(cmds)) return; // empty clip path clips everything away
    const bounds = pathCommandsBounds(cmds);
    if (!bounds) return;
    inner = intersectBox(clip, bounds);
  }
  if (!inner) return;
  for (const child of item.items ?? []) flattenItem(ctx, child, m, inner, opacity);
}

function flattenItem(ctx: FlatCtx, item: VectorItem, parent: Matrix2D, clip: Box, parentOpacity: number): void {
  const opacity = parentOpacity * clamp01(item.opacity ?? 1);
  if (opacity <= 0) return;
  let m = parent;
  if (item.transform && !isIdentityMatrix(item.transform)) {
    if (!isUsableMatrix(item.transform)) return;
    m = multiplyMatrix2D(parent, item.transform);
  }
  switch (item.type) {
    case 'path':
      flattenPath(ctx, item, m, clip, opacity);
      break;
    case 'text':
      flattenText(ctx, item, m, clip, opacity);
      break;
    case 'image':
      flattenImage(ctx, item, m, clip, opacity);
      break;
    case 'group':
      flattenGroup(ctx, item, m, clip, opacity);
      break;
  }
}

/**
 * Convert a vector node into basic SceneNodes (paths, text, images, clip groups) in the node's
 * mm frame, plus the clip rectangles they reference. Register `clips` in the document's
 * `clips` before rasterizing.
 */
export function flattenVectorNode(node: SceneVectorNode, opts: FlattenVectorOptions = {}): FlattenedVectorNode {
  flattenCounter += 1;
  const safeId = (node.id ?? '').replace(/[^A-Za-z0-9_-]+/g, '_');
  const ctx: FlatCtx = {
    nodes: [],
    clips: [],
    clipIds: new Map(),
    prefix: opts.idPrefix ?? `vec${safeId ? `-${safeId}` : ''}-${flattenCounter}`,
  };
  const placement = vectorPlacementMatrix(node);
  if (!placement || !node.drawing) return { nodes: [], clips: [] };
  const opacity = clamp01(node.opacity ?? 1);
  if (opacity <= 0) return { nodes: [], clips: [] };
  let clip: Box | null = { x0: node.x, y0: node.y, x1: node.x + node.width, y1: node.y + node.height };
  if (opts.outerClip) {
    const o = opts.outerClip;
    clip = intersectBox(clip, { x0: o.x, y0: o.y, x1: o.x + o.width, y1: o.y + o.height });
  }
  if (!clip) return { nodes: [], clips: [] };
  for (const item of node.drawing.items ?? []) flattenItem(ctx, item, placement, clip, opacity);
  return { nodes: ctx.nodes, clips: ctx.clips };
}
