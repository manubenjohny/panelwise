/**
 * Plot-area insets: measure where a graph's plot area sits inside its scene and re-render a
 * graph so the plot area lands at chosen insets (used to line up axes across figure panels
 * and to reclaim the margin of hidden / scale-bar axes).
 *
 * Works for every graph kind without touching the individual builders: plot margins are
 * (almost) fixed in mm, so rendering at a smaller size and translating the result moves the
 * plot area by exactly the difference. A short correction loop absorbs size-dependent margins.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { AxisSpec, PlotSpec } from '../schema/types.js';
import { estimateTextWidthMm, subscriptDropMm, type PlotBoxMm } from './layout.js';
import {
  PT_TO_MM,
  createEmptySceneDocument,
  type SceneDocument,
  type SceneLayer,
  type SceneNode,
} from './types.js';
import { maxOfAll, minOfAll } from '../math/spread-safe.js';

export interface PlotInsetsMm {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ContentBoundsMm {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Insets of a plot box inside a scene of the given size. */
export function insetsOfBox(box: PlotBoxMm, widthMm: number, heightMm: number): PlotInsetsMm {
  return {
    left: box.x,
    top: box.y,
    right: widthMm - box.x - box.width,
    bottom: heightMm - box.y - box.height,
  };
}

function textBounds(n: Extract<SceneNode, { kind: 'text' }>, tx: number, ty: number): ContentBoundsMm {
  const bold = n.fontWeight === 'bold' || (typeof n.fontWeight === 'number' && n.fontWeight >= 600);
  const w = estimateTextWidthMm(n.text, n.fontSizePt, bold);
  const h = n.fontSizePt * PT_TO_MM;
  // Along the text direction.
  const a0 = n.textAnchor === 'middle' ? -w / 2 : n.textAnchor === 'end' ? -w : 0;
  const a1 = a0 + w;
  // Across: baseline-relative.
  const base = n.dominantBaseline ?? 'auto';
  const b0 = base === 'hanging' ? 0 : base === 'middle' || base === 'central' ? -h / 2 : -0.78 * h;
  const b1 = base === 'hanging' ? h : base === 'middle' || base === 'central' ? h / 2 : 0.22 * h;
  const rot = (((n.rotateDeg ?? 0) % 360) + 360) % 360;
  const x = n.x + tx;
  const y = n.y + ty;
  if (Math.abs(rot - 270) < 1 || Math.abs(rot - 90) < 1) {
    // Rotated a quarter turn: the text runs vertically.
    const sign = Math.abs(rot - 270) < 1 ? -1 : 1;
    const ys = [y + sign * a0, y + sign * a1];
    const xs = [x - sign * b1, x - sign * b0];
    return { minX: minOfAll(xs), maxX: maxOfAll(xs), minY: minOfAll(ys), maxY: maxOfAll(ys) };
  }
  if (rot > 1 && rot < 359 && base === 'central') {
    // Axis text turned by the user (the only text drawn about its middle line at such an angle): its own box.
    const rad = (rot * Math.PI) / 180;
    const [c, s] = [Math.cos(rad), Math.sin(rad)];
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [u, v] of [[a0, b0], [a1, b0], [a0, b1], [a1, b1]] as const) {
      xs.push(x + u * c - v * s);
      ys.push(y + u * s + v * c);
    }
    return { minX: minOfAll(xs), maxX: maxOfAll(xs), minY: minOfAll(ys), maxY: maxOfAll(ys) };
  }
  if (rot > 1 && rot < 359) {
    const r = Math.max(w, h);
    return { minX: x - r, maxX: x + r, minY: y - r, maxY: y + r };
  }
  return { minX: x + a0, maxX: x + a1, minY: y + b0, maxY: y + b1 };
}

function nodeBounds(
  n: SceneNode,
  tx: number,
  ty: number,
  out: ContentBoundsMm,
  skip?: (n: SceneNode) => boolean,
): void {
  if (skip?.(n)) return;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < out.minX) out.minX = x;
    if (x > out.maxX) out.maxX = x;
    if (y < out.minY) out.minY = y;
    if (y > out.maxY) out.maxY = y;
  };
  switch (n.kind) {
    case 'rect':
    case 'image':
    case 'vector':
      add(n.x + tx, n.y + ty);
      add(n.x + n.width + tx, n.y + n.height + ty);
      return;
    case 'line': {
      const hw = (n.strokeWidth ?? 0) / 2;
      add(Math.min(n.x1, n.x2) + tx - hw, Math.min(n.y1, n.y2) + ty - hw);
      add(Math.max(n.x1, n.x2) + tx + hw, Math.max(n.y1, n.y2) + ty + hw);
      return;
    }
    case 'circle':
      add(n.cx - n.r + tx, n.cy - n.r + ty);
      add(n.cx + n.r + tx, n.cy + n.r + ty);
      return;
    case 'polyline':
    case 'polygon':
      for (const [x, y] of n.points) add(x + tx, y + ty);
      return;
    case 'path':
      for (const c of n.commands) {
        if (c.op === 'Z') continue;
        add(c.x + tx, c.y + ty);
        if (c.op === 'C') {
          add(c.x1 + tx, c.y1 + ty);
          add(c.x2 + tx, c.y2 + ty);
        } else if (c.op === 'Q') {
          add(c.x1 + tx, c.y1 + ty);
        }
      }
      return;
    case 'text': {
      const b = textBounds(n, tx, ty);
      add(b.minX, b.minY);
      add(b.maxX, b.maxY);
      return;
    }
    case 'group':
      for (const c of n.children) nodeBounds(c, tx + (n.translateX ?? 0), ty + (n.translateY ?? 0), out, skip);
      return;
  }
}

/** Approximate bounding box of one drawn node (a group: all of it), offset by (tx, ty). */
export function sceneNodeBounds(n: SceneNode, tx = 0, ty = 0): ContentBoundsMm | null {
  const out: ContentBoundsMm = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  nodeBounds(n, tx, ty, out);
  return Number.isFinite(out.minX) ? out : null;
}

/** Approximate bounding box of everything drawn (background layer excluded). */
export function sceneContentBounds(doc: SceneDocument, skip?: (n: SceneNode) => boolean): ContentBoundsMm | null {
  const out: ContentBoundsMm = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const layer of doc.layers) {
    if (layer.id === 'background') continue;
    for (const n of layer.nodes) nodeBounds(n, 0, 0, out, skip);
  }
  return Number.isFinite(out.minX) ? out : null;
}

function findText(doc: SceneDocument, role: string): Extract<SceneNode, { kind: 'text' }> | undefined {
  let found: Extract<SceneNode, { kind: 'text' }> | undefined;
  const walk = (n: SceneNode) => {
    if (found) return;
    if (n.kind === 'text' && n.dataAttr?.role === role) found = n;
    else if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) l.nodes.forEach(walk);
  return found;
}

/**
 * Insets the plot area needs so nothing is drawn outside the scene: the natural insets,
 * grown by any overflow (e.g. long tick labels past the left edge).
 */
export function neededPlotInsets(doc: SceneDocument, padMm = 0.4): PlotInsetsMm | null {
  const box = doc.metadata?.plotBoxMm;
  if (!box) return null;
  const nat = insetsOfBox(box, doc.widthMm, doc.heightMm);
  const b = sceneContentBounds(doc);
  if (!b) return nat;
  const need: PlotInsetsMm = {
    left: nat.left + Math.max(0, padMm - b.minX),
    top: nat.top + Math.max(0, padMm - b.minY),
    right: nat.right + Math.max(0, b.maxX - (doc.widthMm - padMm)),
    bottom: nat.bottom + Math.max(0, b.maxY - (doc.heightMm - padMm)),
  };
  // Axis titles are squeezed against the edge when space runs out (overlapping the tick
  // labels instead of overflowing): measure what they need from the tick labels outward.
  const yTitle = findText(doc, 'axis-y-title');
  const xTitle = findText(doc, 'axis-x-title');
  if (yTitle || xTitle) {
    const isTitle = (n: SceneNode) =>
      n.kind === 'text' && (n.dataAttr?.role === 'axis-y-title' || n.dataAttr?.role === 'axis-x-title');
    const inner = sceneContentBounds(doc, isTitle);
    if (inner) {
      // (Only for titles on the usual left / bottom sides.)
      if (yTitle && yTitle.x < box.x) {
        const h = yTitle.fontSizePt * PT_TO_MM;
        need.left = Math.max(need.left, box.x - (inner.minX - 1.9 - 0.55 * h) + padMm + subscriptDropMm(yTitle.text, yTitle.fontSizePt));
      }
      if (xTitle && xTitle.y > box.y + box.height) {
        const h = xTitle.fontSizePt * PT_TO_MM;
        const tickBaseline = inner.maxY - 0.22 * h;
        const bottomOfTitle = tickBaseline + 4.2 + 0.25 * h;
        need.bottom = Math.max(need.bottom, bottomOfTitle + padMm - (box.y + box.height));
      }
    }
  }
  return need;
}

/** Wrap a rendered scene so it is drawn translated by (dx, dy) inside a W×H scene. */
export function translateSceneInto(
  sub: SceneDocument,
  widthMm: number,
  heightMm: number,
  dx: number,
  dy: number,
): SceneDocument {
  const doc = createEmptySceneDocument(widthMm, heightMm, {
    backgroundColor: sub.backgroundColor,
    defaultFontFamily: sub.defaultFontFamily,
    metadata: { ...sub.metadata },
  });
  doc.clips = [...(sub.clips ?? [])];
  doc.layers = sub.layers.map((layer): SceneLayer => {
    const nodes: SceneNode[] = [];
    if (layer.id === 'background' && sub.backgroundColor && sub.backgroundColor !== 'none') {
      nodes.push({ kind: 'rect', x: 0, y: 0, width: widthMm, height: heightMm, fill: sub.backgroundColor });
    }
    const children =
      layer.id === 'background'
        ? layer.nodes.filter((n) => !(n.kind === 'rect' && n.x === 0 && n.y === 0 && n.fill === sub.backgroundColor))
        : layer.nodes;
    if (children.length > 0) {
      nodes.push({ kind: 'group', translateX: dx, translateY: dy, children });
    }
    return { id: layer.id, label: layer.label, nodes };
  });
  const box = sub.metadata?.plotBoxMm;
  if (box && doc.metadata) {
    doc.metadata.plotBoxMm = { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height };
  }
  if (doc.metadata?.seriesSlots) {
    doc.metadata.seriesSlots = doc.metadata.seriesSlots.map((s) => ({ ...s, xMm: s.xMm + dx }));
  }
  return doc;
}

/**
 * Render a graph so its plot area sits at the target insets inside a W×H scene. Sides
 * without a target keep their natural inset. Returns the natural render when nothing changes
 * or the graph reports no plot area.
 */
export function renderAtPlotInsets(
  render: (widthMm: number, heightMm: number) => SceneDocument | null,
  widthMm: number,
  heightMm: number,
  target: Partial<PlotInsetsMm>,
  natural?: SceneDocument | null,
): SceneDocument | null {
  const base = natural ?? render(widthMm, heightMm);
  if (!base) return null;
  const box = base.metadata?.plotBoxMm;
  if (!box) return base;
  const nat = insetsOfBox(box, widthMm, heightMm);
  let dl = (target.left ?? nat.left) - nat.left;
  let dt = (target.top ?? nat.top) - nat.top;
  let dr = (target.right ?? nat.right) - nat.right;
  let db = (target.bottom ?? nat.bottom) - nat.bottom;
  if (Math.max(Math.abs(dl), Math.abs(dt), Math.abs(dr), Math.abs(db)) < 0.05) return base;

  let best: SceneDocument | null = null;
  for (let iter = 0; iter < 3; iter++) {
    const w = widthMm - dl - dr;
    const h = heightMm - dt - db;
    if (!(w >= 12 && h >= 12)) return best ?? base;
    const sub = render(w, h);
    const sb = sub?.metadata?.plotBoxMm;
    if (!sub || !sb) return best ?? base;
    best = translateSceneInto(sub, widthMm, heightMm, dl, dt);
    const got = insetsOfBox({ x: sb.x + dl, y: sb.y + dt, width: sb.width, height: sb.height }, widthMm, heightMm);
    const eL = target.left !== undefined ? target.left - got.left : 0;
    const eT = target.top !== undefined ? target.top - got.top : 0;
    const eR = target.right !== undefined ? target.right - got.right : 0;
    const eB = target.bottom !== undefined ? target.bottom - got.bottom : 0;
    if (Math.max(Math.abs(eL), Math.abs(eT), Math.abs(eR), Math.abs(eB)) < 0.02) break;
    dl += eL;
    dt += eT;
    dr += eR;
    db += eB;
  }
  return best ?? base;
}

// ---------------------------------------------------------------------------
// Per-axis styles (axis / scale bar / hidden) and offset axes
// ---------------------------------------------------------------------------

type LegacyAxisStyle = NonNullable<PlotSpec['axisStyle']>;

function legacyToAxisStyle(s: LegacyAxisStyle | undefined): AxisSpec['style'] | undefined {
  if (s === 'scale_bars') return 'scale_bar';
  if (s === 'none') return 'hidden';
  if (s === 'axes') return 'axis';
  return undefined;
}

/**
 * Resolve per-axis display settings: an axis's own `style` wins; otherwise the graph-wide
 * `axisStyle` of older files applies. Graph-wide `scaleBars` settings fill in per-axis bar
 * settings that are not set. Returns the spec unchanged when there is nothing to resolve.
 */
export function normalizePlotAxisStyles<T extends Pick<PlotSpec, 'xAxis' | 'yAxis' | 'axisStyle' | 'scaleBars'>>(spec: T): T {
  const legacy = legacyToAxisStyle(spec.axisStyle);
  const bars = spec.scaleBars;
  if (!legacy && !bars) return spec;
  const xStyle = spec.xAxis?.style ?? (legacy === 'scale_bar' && bars?.showX === false ? 'hidden' : legacy);
  const yStyle = spec.yAxis?.style ?? (legacy === 'scale_bar' && bars?.showY === false ? 'hidden' : legacy);
  const xBar = spec.xAxis?.scaleBar ?? (bars
    ? { length: bars.xLength, unit: bars.xUnit, label: bars.xLabel, position: bars.position, offsetMm: bars.offsetMm }
    : undefined);
  const yBar = spec.yAxis?.scaleBar ?? (bars
    ? { length: bars.yLength, unit: bars.yUnit, label: bars.yLabel, position: bars.position, offsetMm: bars.offsetMm }
    : undefined);
  return {
    ...spec,
    xAxis: spec.xAxis ? { ...spec.xAxis, style: xStyle, scaleBar: xBar } : spec.xAxis,
    yAxis: spec.yAxis ? { ...spec.yAxis, style: yStyle, scaleBar: yBar } : spec.yAxis,
  };
}

/** True when the graph uses a non-default axis style or an offset axis. */
export function hasCustomAxisLayout(spec: Pick<PlotSpec, 'xAxis' | 'yAxis'>): boolean {
  const x = spec.xAxis;
  const y = spec.yAxis;
  return (
    (x?.style !== undefined && x.style !== 'axis') ||
    (y?.style !== undefined && y.style !== 'axis') ||
    (x?.offsetMm ?? 0) > 0 ||
    (y?.offsetMm ?? 0) > 0
  );
}

/**
 * Plot-area insets for a graph with hidden / scale-bar / offset axes: sides whose axis is not
 * drawn shrink to the content (keeping `padMm` of white space); every side grows to remove
 * overflow (offset axes push their labels outward).
 */
export function axisStyleInsets(
  spec: Pick<PlotSpec, 'xAxis' | 'yAxis'>,
  natural: SceneDocument,
  padMm = 1.0,
): Partial<PlotInsetsMm> {
  const box = natural.metadata?.plotBoxMm;
  if (!box) return {};
  const W = natural.widthMm;
  const H = natural.heightMm;
  const nat = insetsOfBox(box, W, H);
  const b = sceneContentBounds(natural);
  if (!b) return {};
  const xDrawn = (spec.xAxis?.style ?? 'axis') === 'axis';
  const yDrawn = (spec.yAxis?.style ?? 'axis') === 'axis';
  // An X axis moved to the top (or a Y axis to the right) leaves its usual edge to the content.
  const placement = natural.metadata?.axisPlacement;
  const xAtBottom = xDrawn && (placement?.x ?? 'bottom') === 'bottom';
  const yAtLeft = yDrawn && (placement?.y ?? 'left') === 'left';
  const target: Partial<PlotInsetsMm> = {};
  const left = nat.left - (b.minX - padMm);
  const bottom = nat.bottom - (H - padMm - b.maxY);
  const right = nat.right + Math.max(0, b.maxX - (W - padMm));
  let top = nat.top + Math.max(0, padMm * 0.5 - b.minY);
  if (placement?.x === 'top') {
    // Keep an X axis along the top clear of the graph title above it.
    let titleBottom = -Infinity;
    const walk = (n: SceneNode) => {
      if (n.kind === 'text' && n.dataAttr?.role === 'plot-title') {
        titleBottom = Math.max(titleBottom, n.y + 0.25 * n.fontSizePt * PT_TO_MM);
      } else if (n.kind === 'group') n.children.forEach(walk);
    };
    for (const l of natural.layers) l.nodes.forEach(walk);
    if (Number.isFinite(titleBottom)) {
      const rest = sceneContentBounds(natural, (n) => n.kind === 'text' && n.dataAttr?.role === 'plot-title');
      if (rest) top = Math.max(top, nat.top + (titleBottom + 1.2 - rest.minY));
    }
  }
  target.left = yAtLeft ? Math.max(nat.left, left) : Math.max(padMm, left);
  target.bottom = xAtBottom ? Math.max(nat.bottom, bottom) : Math.max(padMm, bottom);
  if (right > nat.right + 0.05) target.right = right;
  if (top > nat.top + 0.05) target.top = top;
  return target;
}
