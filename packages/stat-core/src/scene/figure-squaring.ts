/**
 * Squaring up a figure: panels laid out in rows and columns are resized so every row spans
 * the full width, panels side by side share one height, gaps are even, and pictures keep
 * their shape (no white space beside them). Graphs absorb the slack and keep roughly their
 * proportions.
 *
 * The arrangement is read as a slicing tree: the panels are cut into rows where no panel
 * crosses a horizontal line, each row into columns where none crosses a vertical one, and so
 * on. A picture (or diagram) shown whole has a fixed shape: its panel height is an affine
 * function of its width (picture height plus the room kept for its letter and labels).
 *
 * Pure TypeScript, no DOM.
 */
import type { ImagePanelContent, LayoutPanel, LayoutSpec, MoleculePanelContent, SigCurveWorkspace } from '../schema/types.js';
import { figurePanelContentRect, figureTypography, panelLabelStripMm, resolveDiagramDrawing } from './figure-scene.js';
import { pictureComposite, workspaceAssetSize } from './picture-pieces.js';
import { clearLayoutTemplate, isArrangeablePanel } from './figure-layouts.js';
import { imageAnnotationMargins, layoutImagePanel } from './image-annotations.js';
import { channelGridGeometry, isSplitChannelView, layoutSplitView, splitViewAnnotations, splitViewShape } from './picture-channels.js';
import { layoutPanelLetters } from './multi-panel.js';
import { moleculeNaturalSizeMm, moleculeStyle } from './molecule.js';
import { frameStripShape, isFrameStrip } from './frame-strip.js';
import { maxOfAll, minOfAll } from '../math/spread-safe.js';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Panel height as a function of width: `h = k * w + c`. */
export interface PanelShape {
  k: number;
  c: number;
}

type Node =
  | { kind: 'leaf'; id: string; box: Box; shape: PanelShape | null }
  | { kind: 'rows' | 'cols'; box: Box; children: Node[] }
  | { kind: 'frozen'; box: Box; members: Array<{ id: string; box: Box }> };

type Item = { id: string; box: Box };

/**
 * Fixed shape of a picture or diagram panel shown whole ("Fit"), or null when the panel can
 * take any size (graphs, filled or stretched pictures, pictures not loaded).
 */
export function panelPictureShape(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): PanelShape | null {
  const c = panel.content;
  if (!c || (c.kind !== 'image' && c.kind !== 'diagram')) return null;
  // Pictures are never stretched (an old 'stretch' is drawn whole, like 'contain').
  const fit = c.fit ?? 'contain';
  if (fit === 'cover' || (c.kind === 'diagram' && fit !== 'contain')) return null;
  let sw = 0;
  let sh = 0;
  if (c.kind === 'image') {
    const whole = pictureComposite(c, workspaceAssetSize(ws));
    sw = whole?.widthPx ?? 0;
    sh = whole?.heightPx ?? 0;
  } else {
    const d = resolveDiagramDrawing(ws, c);
    sw = d?.viewBox.width ?? 0;
    sh = d?.viewBox.height ?? 0;
  }
  if (!(sw > 0 && sh > 0)) return null;
  // Same clamping as fitPicture.
  const cl = Math.max(0, Math.min(0.95, c.crop?.left ?? 0));
  const ct = Math.max(0, Math.min(0.95, c.crop?.top ?? 0));
  const cr = Math.max(0, Math.min(0.95 - cl, c.crop?.right ?? 0));
  const cb = Math.max(0, Math.min(0.95 - ct, c.crop?.bottom ?? 0));
  const split =
    c.kind === 'image' && isFrameStrip(c)
      ? frameStripShape(c, sw, sh, figureTypography(layout))
      : c.kind === 'image' && isSplitChannelView(c)
        ? splitViewShape(c, sw, sh, figureTypography(layout))
        : null;
  const k = split ? split.k : (sh * (1 - ct - cb)) / (sw * (1 - cl - cr));
  if (!(k > 0 && Number.isFinite(k))) return null;
  const m =
    c.kind === 'image'
      ? imageAnnotationMargins(split ? splitViewAnnotations(c) : (c.annotations ?? []), figureTypography(layout))
      : { top: 0, bottom: 0, left: 0, right: 0 };
  const lettered = Boolean(letters.get(panel.id));
  const strip = lettered
    ? Math.max(
        panelLabelStripMm(layout),
        panelLabelStripMm({ panelLabelFontSizePt: layout.panelLabelFontSizePt, reserveLabelSpace: true }),
      )
    : 0;
  return { k, c: strip + (split?.c ?? 0) + m.top + m.bottom - (m.left + m.right) * k };
}

/** The real size (mm) of a drawing as cropped, or null when its file does not state one. */
export function drawingOriginalSizeMm(
  content: LayoutPanel['content'],
  ws: Pick<SigCurveWorkspace, 'assets'>,
): { widthMm: number; heightMm: number } | null {
  if (content?.kind !== 'diagram') return null;
  const d = resolveDiagramDrawing(ws, content);
  const w = d?.intrinsicWidthMm ?? 0;
  const h = d?.intrinsicHeightMm ?? 0;
  if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h))) return null;
  // Same clamping as fitPicture.
  const cl = Math.max(0, Math.min(0.95, content.crop?.left ?? 0));
  const ct = Math.max(0, Math.min(0.95, content.crop?.top ?? 0));
  const cr = Math.max(0, Math.min(0.95 - cl, content.crop?.right ?? 0));
  const cb = Math.max(0, Math.min(0.95 - ct, content.crop?.bottom ?? 0));
  return { widthMm: w * (1 - cl - cr), heightMm: h * (1 - ct - cb) };
}

/**
 * How large a drawing shown whole is drawn compared with its original size (1 = the same), or
 * null when its file states no size, or it is stretched or filled.
 */
export function panelDrawingScale(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  letters: ReadonlyMap<string, string> = layoutPanelLetters(layout),
): number | null {
  if (panel.content?.kind !== 'diagram' || (panel.content.fit ?? 'contain') !== 'contain') return null;
  const size = drawingOriginalSizeMm(panel.content, ws);
  if (!size) return null;
  const r = figurePanelContentRect(layout, panel, letters);
  return Math.min(r.w / size.widthMm, r.h / size.heightMm);
}

/** Is the panel a drawing shown at its original size (within half a percent)? */
export function isAtOriginalSize(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  letters?: ReadonlyMap<string, string>,
): boolean {
  const scale = panelDrawingScale(layout, panel, ws, letters);
  return scale !== null && Math.abs(scale - 1) < 0.005;
}

/** Did the picture's shape change (so the figure needs re-spacing)? */
export function pictureShapeChanged(a: PanelShape | null, b: PanelShape | null): boolean {
  if (!a || !b) return Boolean(a) !== Boolean(b);
  return Math.abs(a.k - b.k) > 1e-4 || Math.abs(a.c - b.c) > 0.05;
}

/**
 * The layout with one picture panel's height set so the picture fills its width exactly
 * (top edge and width kept). Unchanged when the panel has no fixed shape.
 */
export function fitPanelHeightToPicture(
  layout: LayoutSpec,
  panelId: string,
  ws: Pick<SigCurveWorkspace, 'assets'>,
): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel) return layout;
  const shape = panelPictureShape(layout, panel, ws);
  if (!shape) return layout;
  const h = round(Math.max(8, shape.k * panel.widthMm + shape.c));
  if (Math.abs(h - panel.heightMm) < 0.05) return layout;
  const bottom = panel.yMm + h;
  return {
    ...layout,
    heightMm: Math.max(layout.heightMm, Math.ceil(bottom + layout.marginMm.bottom)),
    panels: layout.panels.map((p) => (p.id === panelId ? { ...p, heightMm: h } : p)),
  };
}

const round = (v: number) => Math.round(v * 100) / 100;

function bbox(items: readonly Item[]): Box {
  const x0 = minOfAll(items.map((i) => i.box.x));
  const y0 = minOfAll(items.map((i) => i.box.y));
  const x1 = maxOfAll(items.map((i) => i.box.x + i.box.w));
  const y1 = maxOfAll(items.map((i) => i.box.y + i.box.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Cut items into bands along an axis where no item crosses (a little overlap tolerated). */
function cut(items: readonly Item[], axis: 'x' | 'y'): Item[][] {
  const start = (b: Box) => (axis === 'y' ? b.y : b.x);
  const size = (b: Box) => (axis === 'y' ? b.h : b.w);
  const sorted = [...items].sort((a, b) => start(a.box) - start(b.box));
  const groups: Item[][] = [];
  let cur: Item[] = [];
  let end = -Infinity;
  for (const it of sorted) {
    const s = start(it.box);
    const tol = Math.min(2, size(it.box) * 0.25);
    if (cur.length > 0 && s >= end - tol) {
      groups.push(cur);
      cur = [];
      end = -Infinity;
    }
    cur.push(it);
    end = Math.max(end, s + size(it.box));
  }
  if (cur.length > 0) groups.push(cur);
  return groups;
}

function build(items: readonly Item[], shapes: ReadonlyMap<string, PanelShape | null>): Node {
  if (items.length === 1) return { kind: 'leaf', id: items[0].id, box: items[0].box, shape: shapes.get(items[0].id) ?? null };
  const box = bbox(items);
  const rows = cut(items, 'y');
  if (rows.length > 1) return { kind: 'rows', box, children: rows.map((g) => build(g, shapes)) };
  const cols = cut(items, 'x');
  if (cols.length > 1) return { kind: 'cols', box, children: cols.map((g) => build(g, shapes)) };
  return { kind: 'frozen', box, members: items.map((i) => ({ id: i.id, box: i.box })) };
}

function hasFrozen(n: Node): boolean {
  if (n.kind === 'frozen') return true;
  return n.kind !== 'leaf' && n.children.some(hasFrozen);
}

function hasShape(n: Node): boolean {
  if (n.kind === 'leaf') return Boolean(n.shape);
  return n.kind !== 'frozen' && n.children.some(hasShape);
}

/** Exact height-for-width of a subtree made only of fixed-shape pictures, else null. */
function rigid(n: Node, gap: number): PanelShape | null {
  if (n.kind === 'leaf') return n.shape;
  if (n.kind === 'frozen') return null;
  const parts = n.children.map((c) => rigid(c, gap));
  if (parts.some((p) => !p)) return null;
  const ps = parts as PanelShape[];
  const gaps = gap * (ps.length - 1);
  if (n.kind === 'rows') return { k: ps.reduce((s, p) => s + p.k, 0), c: ps.reduce((s, p) => s + p.c, 0) + gaps };
  // Side by side: one height H with Σ (H − c)/k = W − gaps.
  const invK = ps.reduce((s, p) => s + 1 / p.k, 0);
  const cOverK = ps.reduce((s, p) => s + p.c / p.k, 0);
  const k = 1 / invK;
  return { k, c: (cOverK - gaps) * k };
}

/** Most a panel or row is enlarged to span the page width; beyond that it keeps its size. */
const MAX_STRETCH = 1.5;

/**
 * Size of a row in a stack at page width `w`: the full width, unless that would blow it up
 * (a lone photo or graph in its own row), in which case it keeps its height (pictures) or
 * width (graphs) and sits at the left.
 */
function stacked(c: Node, w: number, gap: number): { w: number; h: number } {
  const r = rigid(c, gap);
  if (r) {
    const h = r.k * w + r.c;
    if (h > 1 && h <= c.box.h * MAX_STRETCH) return { w, h };
    const keepW = (c.box.h - r.c) / r.k;
    return keepW > 1 && keepW < w ? { w: keepW, h: c.box.h } : { w, h: h > 1 ? h : c.box.h };
  }
  if (w > c.box.w * MAX_STRETCH) return { w: c.box.w, h: natural(c, c.box.w, gap) };
  return { w, h: natural(c, w, gap) };
}

/** Height a subtree takes at width `w` when nothing above dictates it. */
function natural(n: Node, w: number, gap: number): number {
  // A stack of rows is as tall as its rows are placed (a lone picture may keep its height).
  if (n.kind === 'rows') return n.children.reduce((s, c) => s + stacked(c, w, gap).h, 0) + gap * (n.children.length - 1);
  const r = rigid(n, gap);
  if (r) {
    const h = r.k * w + r.c;
    return h > 1 ? h : n.box.h;
  }
  if (n.kind === 'leaf' || n.kind === 'frozen') return n.box.h;
  // A row of graphs keeps its height.
  if (!hasShape(n)) return n.box.h;
  // Pictures fix their widths from the shared height; the rest keep their proportions.
  let a = 0;
  let b = w - gap * (n.children.length - 1);
  for (const c of n.children) {
    const cr = rigid(c, gap);
    if (cr) {
      a += 1 / cr.k;
      b += cr.c / cr.k;
    } else {
      a += c.box.w / Math.max(1, c.box.h);
    }
  }
  const h = b / a;
  return h > 5 ? h : n.box.h;
}

function place(n: Node, box: Box, gap: number, out: Map<string, Box>): void {
  if (n.kind === 'leaf') {
    out.set(n.id, box);
    return;
  }
  if (n.kind === 'frozen') {
    const sx = box.w / Math.max(1e-6, n.box.w);
    const sy = box.h / Math.max(1e-6, n.box.h);
    for (const m of n.members) {
      out.set(m.id, { x: box.x + (m.box.x - n.box.x) * sx, y: box.y + (m.box.y - n.box.y) * sy, w: m.box.w * sx, h: m.box.h * sy });
    }
    return;
  }
  const count = n.children.length;
  const fixed = n.children.map((c) => rigid(c, gap));
  if (n.kind === 'rows') {
    const dims = n.children.map((c) => stacked(c, box.w, gap));
    const sizes = dims.map((d) => d.h);
    const fixedSum = sizes.reduce((s, v, i) => s + (fixed[i] ? v : 0), 0);
    const flexSum = sizes.reduce((s, v, i) => s + (fixed[i] ? 0 : v), 0);
    const room = box.h - gap * (count - 1) - fixedSum;
    if (flexSum > 0 && room > 0) for (let i = 0; i < count; i++) if (!fixed[i]) sizes[i] = (room * sizes[i]) / flexSum;
    let y = box.y;
    n.children.forEach((c, i) => {
      place(c, { x: box.x, y, w: dims[i].w, h: sizes[i] }, gap, out);
      y += sizes[i] + gap;
    });
    return;
  }
  const anyShape = fixed.some(Boolean);
  const sizes = n.children.map((c, i) =>
    fixed[i] ? (box.h - fixed[i]!.c) / fixed[i]!.k : anyShape ? (box.h * c.box.w) / Math.max(1, c.box.h) : c.box.w,
  );
  const fixedSum = sizes.reduce((s, v, i) => s + (fixed[i] ? v : 0), 0);
  const flexSum = sizes.reduce((s, v, i) => s + (fixed[i] ? 0 : v), 0);
  const room = box.w - gap * (count - 1) - fixedSum;
  if (flexSum > 0 && room > 0) for (let i = 0; i < count; i++) if (!fixed[i]) sizes[i] = (room * sizes[i]) / flexSum;
  let x = box.x;
  n.children.forEach((c, i) => {
    place(c, { x, y: box.y, w: sizes[i], h: box.h }, gap, out);
    x += sizes[i] + gap;
  });
}

export interface SquareUpOptions {
  /** Give up (return null) when part of the figure is not in clean rows and columns. */
  requireGrid?: boolean;
}

/**
 * The figure squared up: rows span the page width inside the margins, side-by-side panels
 * share one height, gaps are the figure's gap, pictures shown whole lose the white space
 * beside them, and the figure height follows. Text and shapes move with the panel they sit
 * on. Clears the layout grid (the arrangement is now free). Null when there is nothing to
 * arrange, or (with `requireGrid`) when panels overlap in a way that is not rows and columns.
 */
export function squareUpLayout(
  layout: LayoutSpec,
  ws: Pick<SigCurveWorkspace, 'assets'>,
  options: SquareUpOptions = {},
): LayoutSpec | null {
  const arranged = layout.panels.filter((p) => !p.unplaced && isArrangeablePanel(p) && p.widthMm > 0 && p.heightMm > 0);
  if (arranged.length === 0) return null;
  const letters = layoutPanelLetters(layout);
  const shapes = new Map(arranged.map((p) => [p.id, panelPictureShape(layout, p, ws, letters)] as const));
  const built = build(
    arranged.map((p) => ({ id: p.id, box: { x: p.xMm, y: p.yMm, w: p.widthMm, h: p.heightMm } })),
    shapes,
  );
  // The figure is a stack of rows, even when it has only one.
  const tree: Node = built.kind === 'rows' ? built : { kind: 'rows', box: built.box, children: [built] };
  if (options.requireGrid && hasFrozen(tree)) return null;
  const gap = Math.max(0, layout.gapMm ?? 4);
  const m = layout.marginMm;
  const width = Math.max(10, layout.widthMm - m.left - m.right);
  const height = natural(tree, width, gap);
  const boxes = new Map<string, Box>();
  place(tree, { x: m.left, y: m.top, w: width, h: height }, gap, boxes);

  const before = new Map(arranged.map((p) => [p.id, p] as const));
  // Text and shapes ride along with the panel they sit on (or the nearest one).
  const anchorOf = (p: LayoutPanel): LayoutPanel | undefined => {
    const cx = p.xMm + p.widthMm / 2;
    const cy = p.yMm + p.heightMm / 2;
    const inside = arranged.find((a) => cx >= a.xMm && cx <= a.xMm + a.widthMm && cy >= a.yMm && cy <= a.yMm + a.heightMm);
    if (inside) return inside;
    let best: LayoutPanel | undefined;
    let bestD = Infinity;
    for (const a of arranged) {
      const d = Math.hypot(cx - (a.xMm + a.widthMm / 2), cy - (a.yMm + a.heightMm / 2));
      if (d < bestD) {
        bestD = d;
        best = a;
      }
    }
    return best;
  };

  let changed = false;
  let bottom = m.top + height;
  const panels = layout.panels.map((p) => {
    const b = boxes.get(p.id);
    if (b) {
      const next = { ...p, xMm: round(b.x), yMm: round(b.y), widthMm: round(Math.max(4, b.w)), heightMm: round(Math.max(4, b.h)) };
      if (
        Math.abs(next.xMm - p.xMm) > 0.05 ||
        Math.abs(next.yMm - p.yMm) > 0.05 ||
        Math.abs(next.widthMm - p.widthMm) > 0.05 ||
        Math.abs(next.heightMm - p.heightMm) > 0.05
      ) {
        changed = true;
      }
      return next;
    }
    if (p.unplaced || before.has(p.id)) return p;
    const a = anchorOf(p);
    const ab = a ? boxes.get(a.id) : undefined;
    if (!a || !ab) return p;
    const sx = ab.w / Math.max(1e-6, a.widthMm);
    const sy = ab.h / Math.max(1e-6, a.heightMm);
    const inside = p.xMm >= a.xMm - 0.5 && p.yMm >= a.yMm - 0.5 && p.xMm + p.widthMm <= a.xMm + a.widthMm + 0.5 && p.yMm + p.heightMm <= a.yMm + a.heightMm + 0.5;
    const xMm = round(inside ? ab.x + (p.xMm - a.xMm) * sx : p.xMm + (ab.x - a.xMm));
    const yMm = round(inside ? ab.y + (p.yMm - a.yMm) * sy : p.yMm + (ab.y - a.yMm));
    bottom = Math.max(bottom, yMm + p.heightMm);
    if (Math.abs(xMm - p.xMm) > 0.05 || Math.abs(yMm - p.yMm) > 0.05) changed = true;
    return { ...p, xMm, yMm };
  });
  const heightMm = Math.max(20, Math.round((bottom + m.bottom) * 10) / 10);
  if (!changed && Math.abs(heightMm - layout.heightMm) < 0.05) return layout;
  return { ...clearLayoutTemplate(layout), heightMm, panels };
}

/**
 * After a picture panel's content changed: when its shape changed (crop, fit, labels around
 * it), size the panel to the picture and, unless the figure opted out (`keepBoxy: false`),
 * square the figure up again so it stays boxy.
 */
export function respaceAfterPictureChange(
  before: LayoutSpec,
  after: LayoutSpec,
  panelId: string,
  ws: Pick<SigCurveWorkspace, 'assets'>,
): LayoutSpec {
  const p0 = before.panels.find((p) => p.id === panelId);
  const p1 = after.panels.find((p) => p.id === panelId);
  if (!p0 || !p1 || p1.unplaced) return after;
  const s0 = panelPictureShape(before, p0, ws);
  const s1 = panelPictureShape(after, p1, ws);
  if (!s1 || !pictureShapeChanged(s0, s1)) return after;
  return respacePicturePanel(after, panelId, ws);
}

/**
 * Fit a picture panel to its picture and keep the figure boxy (a newly added picture, or one
 * whose shape changed). A layout grid with empty cells is left alone: those cells are still
 * waiting for panels, and squaring up would remove them. So is a figure with a drawing at its
 * original size, which squaring up would rescale.
 */
export function respacePicturePanel(layout: LayoutSpec, panelId: string, ws: Pick<SigCurveWorkspace, 'assets'>): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel || panel.unplaced || !panelPictureShape(layout, panel, ws)) return layout;
  if (layout.template?.cells.some((c) => !c.panelId)) return layout;
  const letters = layoutPanelLetters(layout);
  const keepsSizes = layout.panels.some((p) => !p.unplaced && isAtOriginalSize(layout, p, ws, letters));
  if (layout.keepBoxy !== false && !keepsSizes) {
    const squared = squareUpLayout(layout, ws, { requireGrid: true });
    if (squared) return squared;
  }
  return fitPanelHeightToPicture(layout, panelId, ws);
}

/**
 * After a fluorescence picture's view changes (merge or split, tile arrangement, names above
 * the tiles), size its panel so each picture keeps its size on the page: a picture alone in its
 * row grows or shrinks (no wider than the page) and the panels below move with it. Then the
 * figure is squared up as after any picture change.
 */
export function respaceChannelViewChange(
  layout: LayoutSpec,
  panelId: string,
  before: ImagePanelContent,
  ws: Pick<SigCurveWorkspace, 'assets'>,
): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  const after = panel?.content;
  if (!panel || panel.unplaced || after?.kind !== 'image') return layout;
  const fallback = () => respaceAfterPictureChange({ ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, content: before } : p)) }, layout, panelId, ws);
  const size = workspaceAssetSize(ws)(after.assetId);
  if (!size) return fallback();
  const lone = !layout.panels.some(
    (p) =>
      p.id !== panelId &&
      !p.unplaced &&
      isArrangeablePanel(p) &&
      Math.min(p.yMm + p.heightMm, panel.yMm + panel.heightMm) - Math.max(p.yMm, panel.yMm) > 0.5,
  );
  if (!lone) return fallback();
  const typo = figureTypography(layout);
  const rect = figurePanelContentRect(layout, { ...panel, content: before });
  const box = { x: 0, y: 0, w: rect.w, h: rect.h };
  const tw = isSplitChannelView(before)
    ? layoutSplitView(before, size.widthPx, size.heightPx, box, typo)[0]?.layout.dest.w
    : layoutImagePanel(before, size.widthPx, size.heightPx, rect.w, rect.h, typo)?.dest.w;
  if (!(tw && tw > 0)) return fallback();
  const g = isSplitChannelView(after) ? channelGridGeometry(after, typo) : null;
  const m = imageAnnotationMargins(g ? splitViewAnnotations(after) : (after.annotations ?? []), typo);
  const pageW = Math.max(10, layout.widthMm - layout.marginMm.left - layout.marginMm.right);
  const w = Math.min(pageW, (g ? g.cols * tw + (g.cols - 1) * g.gapMm : tw) + m.left + m.right);
  const shape = panelPictureShape(layout, panel, ws);
  if (!shape) return fallback();
  const h = Math.max(4, shape.k * w + shape.c);
  const dy = h - panel.heightMm;
  const bottom = panel.yMm + panel.heightMm - 0.1;
  const moved: LayoutSpec = {
    ...layout,
    heightMm: round(Math.max(10, layout.heightMm + dy)),
    panels: layout.panels.map((p) =>
      p.id === panelId
        ? { ...p, widthMm: round(w), heightMm: round(h) }
        : !p.unplaced && p.yMm >= bottom
          ? { ...p, yMm: round(p.yMm + dy) }
          : p,
    ),
  };
  return respacePicturePanel(moved, panelId, ws);
}

/**
 * Panel size (mm) that just holds a structure at its bond length, with the strip for its
 * panel letter when it has one.
 */
export function moleculePanelSizeMm(layout: LayoutSpec, content: MoleculePanelContent, lettered = true): { widthMm: number; heightMm: number } {
  const nat = moleculeNaturalSizeMm(content, figureTypography(layout));
  const probe: LayoutPanel = { id: '__probe__', plotId: '', xMm: 0, yMm: 0, widthMm: nat.widthMm, heightMm: 1000, content };
  const strip = lettered ? 1000 - figurePanelContentRect(layout, probe, new Map([['__probe__', 'a']])).h : 0;
  // The strip is at most 40% of a panel's height.
  const tall = strip <= 0.4 * (nat.heightMm + strip) ? nat.heightMm + strip : nat.heightMm / 0.6;
  return { widthMm: nat.widthMm, heightMm: Math.ceil(tall * 10 - 1e-6) / 10 };
}

/**
 * Draw structures with bonds `bondLengthMm` long and size their panels to just hold them (each
 * keeps its top-left corner). One scale for all structures is what chemistry journals ask for.
 */
export function sizeMoleculePanelsToBondLength(layout: LayoutSpec, panelIds: readonly string[], bondLengthMm: number): LayoutSpec {
  const typo = figureTypography(layout);
  const letters = layoutPanelLetters(layout);
  const ids = new Set(panelIds);
  let changed = false;
  const panels = layout.panels.map((p) => {
    if (!ids.has(p.id) || p.content?.kind !== 'molecule') return p;
    const standard = Math.abs(bondLengthMm - moleculeStyle(typo).bondLength) < 0.005;
    const { bondLengthMm: _old, ...rest } = p.content;
    void _old;
    const content: MoleculePanelContent = standard ? rest : { ...rest, bondLengthMm: Math.round(bondLengthMm * 100) / 100 };
    const { widthMm, heightMm } = moleculePanelSizeMm(layout, content, Boolean(letters.get(p.id)));
    if (Math.abs(widthMm - p.widthMm) < 0.05 && Math.abs(heightMm - p.heightMm) < 0.05 && content.bondLengthMm === p.content.bondLengthMm) return p;
    changed = true;
    return { ...p, content, widthMm, heightMm };
  });
  if (!changed) return layout;
  const m = layout.marginMm;
  const bottom = maxOfAll(panels.filter((p) => !p.unplaced).map((p) => p.yMm + p.heightMm), 0);
  const heightMm = Math.max(layout.heightMm, Math.round((bottom + m.bottom) * 10) / 10);
  return { ...clearLayoutTemplate(layout), heightMm, panels };
}
