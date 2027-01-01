/**
 * See-through marks of a drawing in an EPS file. PostScript has no see-through paint, so what a shadow, a glow,
 * a part at half strength or a fill that fades out lets show is worked out beforehand:
 *
 * - over plain paper (or any one color) the marks stay outlines, each in the color the layers add up to there;
 * - over other marks, that one place of the page becomes a picture (600 dots per inch) with everything that
 *   shows through, and what comes later is drawn over it as outlines again.
 *
 * Only the parts of a schematic are treated so. The translucent symbols of a graph stay as they were: outlines
 * in the color they have over white.
 */
import type { SceneClipRect, SceneNode, ScenePathNode, VectorItem } from '@sigcurve/stat-core';
import { hexToRgb } from '../catalogs/palettes.js';
import { bytesToBase64 } from '../image/base64.js';
import { encodeRgbaToPng, rasterizeScene } from './raster.js';

/** A mark that is on the page already, as it was given, with where its groups put it. */
export interface PaintedMark {
  node: SceneNode;
  ox: number;
  oy: number;
  opacity: number;
  clipId?: string;
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Dots per inch of a picture of what shows through, and the most dots one may have. */
const FLAT_DPI = 600;
const MOST_DOTS = 6e6;

const visible = (c: string | undefined): boolean => c !== undefined && c !== 'none' && c !== 'transparent';
const fades = (paint: unknown): boolean => {
  const stops = (paint as { stops?: { opacity?: number }[] } | null | undefined)?.stops;
  return Array.isArray(stops) && stops.some((s) => (s.opacity ?? 1) < 0.998);
};
function itemSeeThrough(item: VectorItem): boolean {
  const i = item as { opacity?: number; fillOpacity?: number; fill?: unknown; stroke?: { opacity?: number; paint?: unknown } | null; items?: VectorItem[] };
  return (i.opacity ?? 1) < 0.998 || (i.fillOpacity ?? 1) < 0.998 || (i.stroke?.opacity ?? 1) < 0.998 || fades(i.fill) || fades(i.stroke?.paint) || (i.items ?? []).some(itemSeeThrough);
}
/** Whether what lies behind a mark shows through it. */
export function seeThrough(node: SceneNode, opacity = 1): boolean {
  if (node.kind === 'text' || node.kind === 'image' || node.kind === 'group') return false;
  if ((node.opacity ?? 1) * opacity < 0.998) return true;
  if (node.kind === 'vector') return (node.drawing.items ?? []).some(itemSeeThrough);
  return (visible(node.fill) && (node.fillOpacity ?? 1) < 0.998) || (visible(node.stroke) && (node.strokeOpacity ?? 1) < 0.998);
}

/** The box a mark can paint in, mm. Text is given a generous one. */
function reach(node: SceneNode): Box | null {
  const b: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const at = (x: number, y: number): void => {
    if (x < b.x0) b.x0 = x;
    if (x > b.x1) b.x1 = x;
    if (y < b.y0) b.y0 = y;
    if (y > b.y1) b.y1 = y;
  };
  let line = 0;
  switch (node.kind) {
    case 'rect':
    case 'image':
    case 'vector':
      at(node.x, node.y);
      at(node.x + node.width, node.y + node.height);
      line = node.kind === 'rect' && visible(node.stroke) ? (node.strokeWidth ?? 0.25) : 0;
      break;
    case 'line':
      at(node.x1, node.y1);
      at(node.x2, node.y2);
      line = node.strokeWidth ?? 0.25;
      break;
    case 'circle':
      at(node.cx - node.r, node.cy - node.r);
      at(node.cx + node.r, node.cy + node.r);
      line = visible(node.stroke) ? (node.strokeWidth ?? 0.25) : 0;
      break;
    case 'polyline':
    case 'polygon':
      for (const [x, y] of node.points) at(x, y);
      line = visible(node.stroke) ? (node.strokeWidth ?? 0.25) : 0;
      break;
    case 'path':
      for (const c of node.commands) {
        if (c.op === 'Z') continue;
        if (c.op === 'C') at(c.x2, c.y2);
        if (c.op === 'C' || c.op === 'Q') at(c.x1, c.y1);
        at(c.x, c.y);
      }
      line = visible(node.stroke) ? (node.strokeWidth ?? 0.25) : 0;
      break;
    case 'text': {
      const size = (node.fontSizePt * 25.4) / 72;
      const wide = size * (node.text.length + 1);
      at(node.x - wide, node.y - wide);
      at(node.x + wide, node.y + wide);
      break;
    }
    default:
      return null;
  }
  if (!(b.x0 <= b.x1)) return null;
  const more = line * 0.75 + 0.05;
  return { x0: b.x0 - more, y0: b.y0 - more, x1: b.x1 + more, y1: b.y1 + more };
}
const moved = (b: Box, dx: number, dy: number): Box => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });
const meet = (a: Box, b: Box): boolean => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const hex = (rgb: readonly number[]): string => `#${rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const mixed = (over: string, under: string, a: number): string => {
  const [o, u] = [hexToRgb(over), hexToRgb(under)];
  return hex([0, 1, 2].map((i) => o[i] * a + u[i] * (1 - a)));
};

/** Whether two outlines are the same one. */
const sameOutline = (a: ScenePathNode['commands'], b: ScenePathNode['commands']): boolean => a === b || (a.length === b.length && a.every((c, i) => JSON.stringify(c) === JSON.stringify(b[i])));
/** Whether a mark is the next layer of the soft edge that ends with `before`: the same outline in the same color, with a narrower line. */
function nextLayer(before: SceneNode | undefined, node: SceneNode): boolean {
  return (
    before?.kind === 'path' &&
    node.kind === 'path' &&
    before.fill === node.fill &&
    before.stroke === node.stroke &&
    (!visible(node.fill) || !visible(node.stroke) || node.fill === node.stroke) &&
    (node.strokeWidth ?? 0) < (before.strokeWidth ?? 0) &&
    sameOutline(before.commands, node.commands)
  );
}
export interface SeeThroughRun {
  /** Whether what lies behind these marks shows through them. */
  clear: boolean;
  /** The layers of one soft edge: each lies within the one before. */
  soft: boolean;
  nodes: SceneNode[];
}
/** Neighbors that are all solid or all see-through, in the order they are painted, with the layers of each soft edge apart. */
export function seeThroughRuns(nodes: readonly SceneNode[], opacity: number): SeeThroughRun[] {
  const runs: SeeThroughRun[] = [];
  nodes.forEach((node, i) => {
    const clear = seeThrough(node, opacity);
    const last = runs[runs.length - 1];
    if (clear && last?.soft && nextLayer(last.nodes[last.nodes.length - 1], node)) last.nodes.push(node);
    else if (clear && nodes[i + 1] && nextLayer(node, nodes[i + 1])) runs.push({ clear, soft: true, nodes: [node] });
    else if (last && !last.soft && last.clear === clear) last.nodes.push(node);
    else runs.push({ clear, soft: false, nodes: [node] });
  });
  return runs;
}

export interface FlatPage {
  widthMm: number;
  heightMm: number;
  backgroundColor?: string;
  clips?: readonly SceneClipRect[];
}

/**
 * What a run of see-through marks looks like where it lies: the same marks in solid colors, or one picture of the
 * place. `opacity` is that of the groups around it.
 */
export function flattened(page: FlatPage, painted: readonly PaintedMark[], run: SeeThroughRun, ox: number, oy: number, opacity: number, clipId?: string): SceneNode[] {
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const boxes = run.nodes.map(reach);
  for (const own of boxes) {
    if (own) [box.x0, box.y0, box.x1, box.y1] = [Math.min(box.x0, own.x0), Math.min(box.y0, own.y0), Math.max(box.x1, own.x1), Math.max(box.y1, own.y1)];
  }
  const at: Box = { x0: Math.max(0, box.x0 + ox), y0: Math.max(0, box.y0 + oy), x1: Math.min(page.widthMm, box.x1 + ox), y1: Math.min(page.heightMm, box.y1 + oy) };
  if (!(at.x0 < at.x1 && at.y0 < at.y1)) return [];
  const [w, h] = [at.x1 - at.x0, at.y1 - at.y0];
  const wrap = (m: PaintedMark): SceneNode => ({ kind: 'group', translateX: m.ox - at.x0, translateY: m.oy - at.y0, opacity: m.opacity, ...(m.clipId ? { clipId: m.clipId } : {}), children: [m.node] });
  const below = painted.filter((m) => {
    const own = reach(m.node);
    return own !== null && meet(moved(own, m.ox, m.oy), at);
  });
  const picture = (marks: readonly PaintedMark[], dpi: number) =>
    rasterizeScene(
      { widthMm: w, heightMm: h, backgroundColor: page.backgroundColor ?? '#ffffff', clips: [...(page.clips ?? [])], layers: [{ id: 'data-points', nodes: marks.map(wrap) }] } as Parameters<typeof rasterizeScene>[0],
      { dpi, maxDimensionPx: Infinity },
    );

  let ground: string | null = null;
  if (below.length === 0) ground = page.backgroundColor && visible(page.backgroundColor) ? page.backgroundColor : '#ffffff';
  else {
    const seen = new Uint32Array(picture(below, Math.min(150, Math.sqrt(1e6 / ((w * h) / 645.16)))).rgba.slice().buffer);
    if (seen.every((v) => v === seen[0])) ground = hex([seen[0] & 255, (seen[0] >> 8) & 255, (seen[0] >> 16) & 255]);
  }
  if (ground !== null) {
    if (run.soft) {
      let color = ground;
      return (run.nodes as ScenePathNode[]).map((n): SceneNode => {
        const own = visible(n.fill) ? n.fill! : n.stroke!;
        color = mixed(own, color, (n.opacity ?? 1) * opacity);
        return { ...n, opacity: 1, ...(visible(n.fill) ? { fill: color } : {}), ...(visible(n.stroke) ? { stroke: color } : {}) };
      });
    }
    // marks that lie apart from each other over white: the writer mixes each with white by itself
    const apart = run.nodes.length <= 400 && run.nodes.every((n, i) => (n.kind !== 'vector' || (n.drawing.items ?? []).length === 1 || !(n.drawing.items ?? []).some(itemSeeThrough)) && boxes.slice(0, i).every((b) => !b || !boxes[i] || !meet(b, boxes[i])));
    if (apart && ground.toLowerCase() === '#ffffff') return run.nodes.map((n) => ({ ...n, opacity: ((n as ScenePathNode).opacity ?? 1) * opacity }) as SceneNode);
  }
  const dpi = Math.min(FLAT_DPI, Math.sqrt(MOST_DOTS / ((w * h) / 645.16)));
  const img = picture([...below, ...run.nodes.map((node): PaintedMark => ({ node, ox, oy, opacity, ...(clipId ? { clipId } : {}) }))], dpi);
  const png = encodeRgbaToPng(img.width, img.height, img.rgba, img.dpi);
  return [{ kind: 'image', mimeType: 'image/png', x: at.x0 - ox, y: at.y0 - oy, width: w, height: h, pixelWidth: img.width, pixelHeight: img.height, href: `data:image/png;base64,${bytesToBase64(png)}` }];
}
