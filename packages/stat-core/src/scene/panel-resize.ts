/**
 * Resizing one panel of a figure, by hand or to an exact size. Pictures and drawings shown
 * whole keep their shape, so no white space appears beside them; graphs take any size. Other
 * panels stay where they are and the page grows when it has to.
 *
 * Pure TypeScript, no DOM.
 */
import { plotInFigure } from './fonts.js';
import type { DiagramPanelContent, DrawingPieceEdit, LayoutPanel, LayoutSpec, PanelTitle, PlotSpec, SigCurveWorkspace } from '../schema/types.js';
import { clearLayoutTemplate, isArrangeablePanel } from './figure-layouts.js';
import { diagramBeforeEdits, figurePanelContentRect, figureTypography, panelTopStripMm, resolveDiagramDrawing } from './figure-scene.js';
import { dashKind, findDrawingPiece, fittingDrawingEdits, pieceFingerprint, staleDrawingEdits } from './drawing-edits.js';
import { multiplyMatrix2D } from './vector.js';
import { panelPictureShape, resizePanelMovingOthers, type PanelShape } from './figure-squaring.js';
import { drawingOtherFonts, drawingTextSizePt, drawingTextSizesPt, keptDrawingFit, keptTextScale, type DrawingWindow } from './drawing-resize.js';
import { DEFAULT_TYPOGRAPHY } from './layout.js';

type Assets = Pick<SigCurveWorkspace, 'assets'>;

export type PanelResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export const PANEL_RESIZE_HANDLES: readonly PanelResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** The tallest page a panel can be dragged to make. */
export const MAX_FIGURE_HEIGHT_MM = 240;

/** Sizes and positions are kept to a thousandth of a millimetre. */
const round = (v: number) => Math.round(v * 1000) / 1000;

/** Smallest useful size of a panel (mm): a graph needs room for its axes and their text. */
export function minPanelSizeMm(panel: LayoutPanel): { widthMm: number; heightMm: number } {
  return panel.content ? { widthMm: 5, heightMm: 4 } : { widthMm: 30, heightMm: 25 };
}

interface PanelBox {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

/** The shape a panel must keep at a given width. */
export type ShapeAt = (widthMm: number) => PanelShape | null;

/** The shape a picture's or drawing's panel keeps while it is resized; null for a panel of any shape. */
export function panelShapeAt(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): ShapeAt | null {
  const fixed = panelPictureShape(layout, panel, ws);
  if (!fixed) return null;
  if (!panel.title) return () => fixed;
  return (widthMm) => panelPictureShape(layout, { ...panel, widthMm }, ws);
}

/**
 * The panel's box while a handle is dragged so its moving edges are at `edgeX` and `edgeY`. The
 * opposite edges stay put. With a `shape` (which may depend on the width, when a title wraps)
 * the height follows the width: corners follow the pointer both ways, unless `follow` says which
 * edge has snapped.
 */
export function resizedPanelBox(
  orig: PanelBox,
  handle: PanelResizeHandle,
  edgeX: number,
  edgeY: number,
  options: { shape?: ShapeAt | null; min: { widthMm: number; heightMm: number }; maxW: number; maxH: number; follow?: 'x' | 'y' | null },
): PanelBox {
  const { min, follow } = options;
  const west = handle.includes('w');
  const north = handle.includes('n');
  const movesX = west || handle.includes('e');
  const movesY = north || handle.includes('s');
  const right = orig.xMm + orig.widthMm;
  const bottom = orig.yMm + orig.heightMm;
  const maxW = west ? right : options.maxW - orig.xMm;
  const maxH = north ? bottom : options.maxH - orig.yMm;
  let w = movesX ? (west ? right - edgeX : edgeX - orig.xMm) : orig.widthMm;
  let h = movesY ? (north ? bottom - edgeY : edgeY - orig.yMm) : orig.heightMm;
  if (options.shape) {
    const wantedW = w;
    const wantedH = h;
    for (let i = 0; i < 3; i++) {
      const shape = options.shape(Math.max(min.widthMm, w));
      if (!shape) break;
      const fromH = (wantedH - shape.c) / shape.k;
      const free = movesX && movesY ? (follow === 'x' ? wantedW : follow === 'y' ? fromH : (wantedW + fromH) / 2) : movesY ? fromH : wantedW;
      const least = Math.max(min.widthMm, (min.heightMm - shape.c) / shape.k);
      const most = Math.max(least, Math.min(maxW, (maxH - shape.c) / shape.k));
      w = Math.max(least, Math.min(most, free));
      h = shape.k * w + shape.c;
    }
  } else {
    w = Math.max(min.widthMm, Math.min(Math.max(min.widthMm, maxW), w));
    h = Math.max(min.heightMm, Math.min(Math.max(min.heightMm, maxH), h));
  }
  return { xMm: west ? right - w : orig.xMm, yMm: north ? bottom - h : orig.yMm, widthMm: w, heightMm: h };
}

/** Put a panel in a box; the page grows when the box ends below it. The arrangement becomes free. */
export function setPanelBox(layout: LayoutSpec, panelId: string, box: PanelBox): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel) return layout;
  const next = { xMm: round(box.xMm), yMm: round(box.yMm), widthMm: round(box.widthMm), heightMm: round(box.heightMm) };
  const base = layout.template && isArrangeablePanel(panel) ? clearLayoutTemplate(layout) : layout;
  const over = next.yMm + next.heightMm > layout.heightMm - layout.marginMm.bottom + 0.05 && next.heightMm > panel.heightMm;
  return {
    ...base,
    heightMm: over ? Math.max(layout.heightMm, Math.ceil((next.yMm + next.heightMm + layout.marginMm.bottom) * 10 - 1e-6) / 10) : layout.heightMm,
    panels: base.panels.map((p) => (p.id === panelId ? { ...p, ...next } : p)),
  };
}

/** A panel at an exact width or height, its top-left corner kept (it moves left when the page ends). */
export function setPanelSize(layout: LayoutSpec, panelId: string, size: { widthMm?: number; heightMm?: number }, ws: Assets): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel) return layout;
  const box = resizedPanelBox(
    { ...panel, xMm: 0 },
    size.widthMm !== undefined ? 'e' : 's',
    size.widthMm ?? panel.widthMm,
    panel.yMm + (size.heightMm ?? panel.heightMm),
    { shape: panelShapeAt(layout, panel, ws), min: minPanelSizeMm(panel), maxW: layout.widthMm, maxH: Math.max(MAX_FIGURE_HEIGHT_MM, layout.heightMm) },
  );
  const xMm = Math.max(0, Math.min(panel.xMm, layout.widthMm - box.widthMm));
  return setPanelBox(layout, panelId, { ...box, xMm });
}

/**
 * Add, change or remove a panel's title. A picture or drawing keeps its size: its panel grows by
 * the title and what is below moves down. A graph keeps its panel and gives up a little height.
 */
export function setPanelTitle(layout: LayoutSpec, panelId: string, title: PanelTitle | undefined): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel) return layout;
  const { title: _old, ...bare } = panel;
  void _old;
  const next: LayoutPanel = title?.text.trim() ? { ...bare, title } : bare;
  const after = { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? next : p)) };
  const grow = panelTopStripMm(after, next) - panelTopStripMm(layout, panel);
  if (!panel.content || panel.unplaced || layout.template || Math.abs(grow) < 0.01) return after;
  return resizePanelMovingOthers(after, panelId, panel.widthMm, Math.max(4, panel.heightMm + grow));
}

// ---------------------------------------------------------------------------
// Drawings that keep the size of their text, lines and symbols
// ---------------------------------------------------------------------------

function shownWindow(content: DiagramPanelContent, vb: { x: number; y: number; width: number; height: number }): DrawingWindow {
  // Same clamping as fitPicture.
  const l = Math.max(0, Math.min(0.95, content.crop?.left ?? 0));
  const t = Math.max(0, Math.min(0.95, content.crop?.top ?? 0));
  const r = Math.max(0, Math.min(0.95 - l, content.crop?.right ?? 0));
  const b = Math.max(0, Math.min(0.95 - t, content.crop?.bottom ?? 0));
  return { x: vb.x + vb.width * l, y: vb.y + vb.height * t, w: vb.width * (1 - l - r), h: vb.height * (1 - t - b) };
}

/**
 * Size (mm per drawing unit) at which a drawing's text and lines start being kept: that of the
 * original file, or as they are now when the file does not state its size.
 */
export function drawingKeepScale(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): number | null {
  const c = panel.content;
  if (c?.kind !== 'diagram') return null;
  const d = resolveDiagramDrawing(ws, c);
  if (!d || !(d.viewBox.width > 0)) return null;
  if (d.intrinsicWidthMm && d.intrinsicWidthMm > 0) return d.intrinsicWidthMm / d.viewBox.width;
  const win = shownWindow(c, d.viewBox);
  const r = figurePanelContentRect(layout, panel);
  const s = Math.min(r.w / win.w, r.h / win.h);
  return s > 0 && Number.isFinite(s) ? s : null;
}

/** The size (pt) a panel's drawing has its main text drawn at now, or null when it has no text. */
export function panelDrawingTextPt(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): number | null {
  const c = panel.content;
  if (c?.kind !== 'diagram') return null;
  const d = resolveDiagramDrawing(ws, c);
  if (!d) return null;
  const r = figurePanelContentRect(layout, panel);
  const win = shownWindow(c, d.viewBox);
  if (!(win.w > 0 && win.h > 0 && r.w > 0 && r.h > 0)) return null;
  const scale =
    c.fit === 'cover' ? Math.max(r.w / win.w, r.h / win.h) : c.keepSizes ? keptTextScale(d, c.keepSizes, win, r.w, r.h) : Math.min(r.w / win.w, r.h / win.h);
  return drawingTextSizePt(d, scale);
}

/** What a figure's text is compared with: its drawings and pictures, and its graphs when given. */
type FigureText = Assets & { plots?: ReadonlyArray<Pick<PlotSpec, 'id' | 'fontSizePt'>> };

/**
 * The size (pt, to the half point) most of a figure's panels are written in: graphs and text
 * at their text size, drawings at the size their main text is drawn at now. `exceptPanelId`
 * is left out (the panel being matched to the others). 8 pt when there is nothing to go by.
 */
export function figureTextSizePt(layout: LayoutSpec, ws: FigureText, exceptPanelId?: string): number {
  // a panel with no size of its own is written in that of the figure
  const usual = layout.fontSizePt && layout.fontSizePt > 0 ? layout.fontSizePt : DEFAULT_TYPOGRAPHY.tickLabelSizePt;
  const votes = new Map<number, number>();
  const vote = (pt: number | null | undefined) => {
    if (!pt || !(pt > 0) || !Number.isFinite(pt)) return;
    const half = Math.round(pt * 2) / 2;
    votes.set(half, (votes.get(half) ?? 0) + 1);
  };
  for (const p of layout.panels) {
    if (p.id === exceptPanelId || p.unplaced) continue;
    const c = p.content;
    if (!c) {
      const plot = ws.plots?.find((x) => x.id === p.plotId);
      if (plot) vote(plotInFigure(layout, plot).fontSizePt ?? usual);
    } else if (c.kind === 'diagram') vote(panelDrawingTextPt(layout, p, ws));
    else if (c.kind === 'text') vote(c.fontSizePt ?? usual);
  }
  let best = usual;
  let most = 0;
  for (const [pt, n] of votes) {
    if (n > most || (n === most && Math.abs(pt - usual) < Math.abs(best - usual))) {
      best = pt;
      most = n;
    }
  }
  return best;
}

/** Does the drawing's text already look like the rest of the figure's: its size, one size, its font? */
export function drawingTextMatchesFigure(layout: LayoutSpec, panel: LayoutPanel, ws: FigureText): boolean {
  const c = panel.content;
  if (c?.kind !== 'diagram' || !c.keepSizes || c.fit === 'cover') return false;
  const base = resolveDiagramDrawing(ws, { ...c, oneTextSize: false });
  const shown = resolveDiagramDrawing(ws, c);
  if (!base || !shown) return false;
  const pt = drawingTextSizePt(shown, c.keepSizes.scale);
  if (pt === null || Math.abs(pt - figureTextSizePt(layout, ws, panel.id)) > 0.05) return false;
  if (!c.oneTextSize && drawingTextSizesPt(base, 1).length > 1) return false;
  return Boolean(c.figureFont) || drawingOtherFonts(base, figureTypography(layout).fontFamily).length === 0;
}

/**
 * Draw a drawing's text like the rest of the figure's: at the size most of the other panels
 * are written in, all of it at that one size (subscripts and superscripts in proportion), in
 * the figure's font, and kept at that size when the panel is resized. Null when the drawing
 * has no text or fills its panel.
 */
export function matchDrawingTextToFigure(layout: LayoutSpec, panelId: string, ws: FigureText): LayoutSpec | null {
  const panel = layout.panels.find((p) => p.id === panelId);
  const c = panel?.content;
  if (!panel || c?.kind !== 'diagram' || c.fit === 'cover') return null;
  const base = resolveDiagramDrawing(ws, { ...c, oneTextSize: false });
  const at1 = base ? drawingTextSizePt(base, 1) : null;
  if (!base || !at1) return null;
  const change: DrawingTextChange = { keepSizes: { ...c.keepSizes, scale: figureTextSizePt(layout, ws, panelId) / at1 } };
  if (drawingTextSizesPt(base, 1).length > 1) change.oneTextSize = true;
  if (drawingOtherFonts(base, figureTypography(layout).fontFamily).length > 0) change.figureFont = true;
  return setDrawingText(layout, panelId, change, ws);
}

/** Share of their kept size at which labels are drawn now: under 1 in a panel too small for them. */
export function panelKeptTextShare(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): number | null {
  const c = panel.content;
  if (c?.kind !== 'diagram' || !c.keepSizes || c.fit === 'cover') return null;
  const d = resolveDiagramDrawing(ws, c);
  if (!d) return null;
  const r = figurePanelContentRect(layout, panel);
  return keptTextScale(d, c.keepSizes, shownWindow(c, d.viewBox), r.w, r.h) / c.keepSizes.scale;
}

// ---------------------------------------------------------------------------
// Single pieces of a drawing (see drawing-edits.ts)
// ---------------------------------------------------------------------------

const PT_PER_MM = 72 / 25.4;

/**
 * How large the drawing's own units are on the page (mm per unit): `sizes` for a piece's text
 * size and line thickness, `x` and `y` for a move (one unit of an edit's `dx` / `dy`).
 */
export function drawingPieceScale(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): { sizes: number; x: number; y: number } | null {
  const c = panel.content;
  if (c?.kind !== 'diagram') return null;
  const d = resolveDiagramDrawing(ws, c);
  if (!d) return null;
  const r = figurePanelContentRect(layout, panel);
  const win = shownWindow(c, d.viewBox);
  if (!(win.w > 0 && win.h > 0 && r.w > 0 && r.h > 0)) return null;
  if (c.fit === 'cover') {
    const s = Math.max(r.w / win.w, r.h / win.h);
    return { sizes: s, x: s, y: s };
  }
  if (c.keepSizes) {
    const text = keptTextScale(d, c.keepSizes, win, r.w, r.h);
    return { sizes: text, x: text, y: text };
  }
  if (c.fit === 'stretch') {
    const x = r.w / win.w;
    const y = r.h / win.h;
    return { sizes: Math.sqrt(x * y), x, y };
  }
  const s = Math.min(r.w / win.w, r.h / win.h);
  return { sizes: s, x: s, y: s };
}

/** One piece of a panel's drawing as it is now, with its sizes in points on the page. */
export interface DrawingPieceInfo {
  piece: string;
  /** What the piece is in the file (goes into an edit, see `DrawingPieceEdit.was`). */
  was: string;
  type: 'path' | 'text' | 'image';
  /** Points on the page per unit of the piece's own sizes (its font size, its line thickness). */
  ptPerUnit: number;
  text?: string;
  fontSizePt?: number;
  fontFamily?: string;
  bold?: boolean;
  italic?: boolean;
  /** `#rrggbb`, `'none'`, or `'gradient'`. For a text: its color. */
  fill?: string;
  stroke?: string;
  strokeWidthPt?: number;
  dash?: 'solid' | 'dashed' | 'dotted' | 'other';
  /** Has the figure page changed this piece? */
  changed: boolean;
}

const paintName = (p: { type: string; color?: string } | null | undefined, none: string): string =>
  !p ? none : p.type === 'solid' && p.color ? p.color.toLowerCase() : 'gradient';

/** Pieces of a panel's drawing as they are now. Pieces that are not there (or were taken out) are left out. */
export function describeDrawingPieces(layout: LayoutSpec, panel: LayoutPanel, ws: Assets, pieces: readonly string[]): DrawingPieceInfo[] {
  const c = panel.content;
  if (c?.kind !== 'diagram') return [];
  const before = diagramBeforeEdits(ws, c);
  const now = resolveDiagramDrawing(ws, c);
  const scale = drawingPieceScale(layout, panel, ws);
  if (!before || !now || !scale) return [];
  const edited = new Set(fittingDrawingEdits(before, c.edits).map((e) => e.piece));
  const out: DrawingPieceInfo[] = [];
  for (const piece of pieces) {
    const orig = findDrawingPiece(before, piece);
    const found = findDrawingPiece(now, piece);
    if (!orig || !found || found.item.type === 'group') continue;
    const item = found.item;
    const m = item.transform ? multiplyMatrix2D(found.within, item.transform) : found.within;
    const ptPerUnit = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * scale.sizes * PT_PER_MM;
    const info: DrawingPieceInfo = { piece, was: pieceFingerprint(orig.item), type: item.type, ptPerUnit, changed: edited.has(piece) };
    if (item.type === 'text') {
      info.text = item.text;
      info.fontSizePt = item.fontSize * ptPerUnit;
      info.fontFamily = item.fontFamily;
      info.bold = item.fontWeight === 'bold';
      info.italic = item.fontStyle === 'italic';
      info.fill = item.fill === null ? 'none' : paintName(item.fill, '#000000');
    } else if (item.type === 'path') {
      info.fill = paintName(item.fill, 'none');
      info.stroke = item.stroke && item.stroke.width > 0 ? paintName(item.stroke.paint, 'none') : 'none';
      if (item.stroke && item.stroke.width > 0) {
        info.strokeWidthPt = item.stroke.width * ptPerUnit;
        info.dash = dashKind(item.stroke.dash, item.stroke.width);
      }
    }
    out.push(info);
  }
  return out;
}

/** How many pieces of a panel's drawing were changed, and how many changes no longer fit it. */
export function drawingEditCounts(panel: LayoutPanel, ws: Assets): { changed: number; stale: number } {
  const c = panel.content;
  if (c?.kind !== 'diagram' || !c.edits?.length) return { changed: 0, stale: 0 };
  const before = diagramBeforeEdits(ws, c);
  if (!before) return { changed: 0, stale: c.edits.length };
  const stale = staleDrawingEdits(before, c.edits);
  return { changed: c.edits.length - stale, stale };
}

/** A panel's drawing with other edits (the panel and everything else as they are). */
export function setDrawingEdits(layout: LayoutSpec, panelId: string, edits: readonly DrawingPieceEdit[] | undefined): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (panel?.content?.kind !== 'diagram') return layout;
  const { edits: _old, ...rest } = panel.content;
  void _old;
  const content: DiagramPanelContent = edits?.length ? { ...rest, edits: [...edits] } : rest;
  return { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, content } : p)) };
}

// ---------------------------------------------------------------------------
// Stretching a drawing one way
// ---------------------------------------------------------------------------

/**
 * What a side handle of a drawing's panel starts from: the panel's box drawn tight around the
 * drawing as it is shown now, the drawing set to fill its panel with its text, lines and
 * symbols kept at the size they are drawn at now, and the smallest box in which they still are.
 * Dragging the handle then stretches the plot one way and nothing else. Null for a panel that
 * is not a drawing, or a drawing that fills its panel cropped.
 */
export function drawingStretchStart(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Assets,
): { box: PanelBox; content: DiagramPanelContent; min: { widthMm: number; heightMm: number } } | null {
  const c = panel.content;
  if (c?.kind !== 'diagram' || c.fit === 'cover' || panel.unplaced) return null;
  const d = resolveDiagramDrawing(ws, c);
  if (!d) return null;
  const r = figurePanelContentRect(layout, panel);
  const win = shownWindow(c, d.viewBox);
  if (!(win.w > 0 && win.h > 0 && r.w > 0 && r.h > 0)) return null;
  const stretched = c.fit === 'stretch';
  // Not kept so far: the size the drawing is at now is the one to keep.
  const keep = c.keepSizes ?? { scale: Math.min(r.w / win.w, r.h / win.h) };
  const fit = keptDrawingFit(d, keep, win, r.w, r.h, stretched);
  if (!fit) return null;
  const strip = panel.heightMm - r.h;
  const w = stretched ? panel.widthMm : Math.min(panel.widthMm, fit.widthMm);
  const h = stretched ? panel.heightMm : Math.min(panel.heightMm, strip + fit.heightMm);
  const least = minPanelSizeMm(panel);
  return {
    box: { xMm: panel.xMm, yMm: panel.yMm, widthMm: round(w), heightMm: round(h) },
    content: { ...c, fit: 'stretch', keepSizes: keep },
    min: { widthMm: Math.min(w, Math.max(least.widthMm, fit.minW)), heightMm: Math.min(h, Math.max(least.heightMm, strip + fit.minH)) },
  };
}

/**
 * The shape a stretched drawing's panel keeps while a corner is dragged: its plot grows the same
 * share both ways from where it is now, so the stretch stays. Null for any other panel.
 */
export function stretchedDrawingShape(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): ShapeAt | null {
  const c = panel.content;
  if (c?.kind !== 'diagram' || c.fit !== 'stretch') return null;
  const r = figurePanelContentRect(layout, panel);
  if (!(r.w > 0 && r.h > 0)) return null;
  const strip = panel.heightMm - r.h;
  const d = c.keepSizes ? resolveDiagramDrawing(ws, c) : null;
  const fit = d && c.keepSizes ? keptDrawingFit(d, c.keepSizes, shownWindow(c, d.viewBox), r.w, r.h, true) : null;
  const plotW = fit ? r.w - fit.fixedW : 0;
  const plotH = fit ? r.h - fit.fixedH : 0;
  const shape: PanelShape =
    fit && plotW > 0.5 && plotH > 0.5
      ? { k: plotH / plotW, c: strip + fit.fixedH - (plotH / plotW) * fit.fixedW }
      : { k: r.h / r.w, c: strip };
  return () => shape;
}

/** Is this panel's drawing stretched one way (it fills a panel of another shape than its own)? */
export function isStretchedDrawing(layout: LayoutSpec, panel: LayoutPanel, ws: Assets): boolean {
  const c = panel.content;
  if (c?.kind !== 'diagram' || c.fit !== 'stretch') return false;
  const whole = panelPictureShape(layout, { ...panel, content: { ...c, fit: 'contain' } }, ws);
  return whole ? Math.abs(whole.k * panel.widthMm + whole.c - panel.heightMm) > 0.1 : false;
}

/**
 * Give a stretched drawing its own proportions back: it keeps its width, its panel takes the
 * height that fits it and what is below moves. Text, lines and symbols stay as they are.
 */
export function unstretchDrawing(layout: LayoutSpec, panelId: string, ws: Assets): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (panel?.content?.kind !== 'diagram' || panel.content.fit !== 'stretch') return layout;
  const next: LayoutPanel = { ...panel, content: { ...panel.content, fit: 'contain' } };
  const after = { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? next : p)) };
  const shape = panelPictureShape(after, next, ws);
  if (!shape || panel.unplaced || layout.template) return after;
  const h = shape.k * panel.widthMm + shape.c;
  if (!(h > 4) || Math.abs(h - panel.heightMm) < 0.05) return after;
  return resizePanelMovingOthers(after, panelId, panel.widthMm, h);
}

/** Turn keeping sizes on, off or to another size; the panel keeps its width and fits the drawing. */
export function setDrawingKeepSizes(layout: LayoutSpec, panelId: string, keepSizes: DiagramPanelContent['keepSizes'], ws: Assets): LayoutSpec {
  return setDrawingText(layout, panelId, { keepSizes: keepSizes ?? null }, ws);
}

/** What to change about how a drawing's text is drawn; what is left out stays. */
export interface DrawingTextChange {
  /** Null: scale everything together again. */
  keepSizes?: DiagramPanelContent['keepSizes'] | null;
  oneTextSize?: boolean;
  figureFont?: boolean;
}

/** Change how a drawing's text is drawn; the panel keeps its width and fits the drawing. */
export function setDrawingText(layout: LayoutSpec, panelId: string, change: DrawingTextChange, ws: Assets): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (panel?.content?.kind !== 'diagram') return layout;
  const content: DiagramPanelContent = { ...panel.content };
  if (change.keepSizes !== undefined) {
    if (change.keepSizes) content.keepSizes = change.keepSizes;
    else delete content.keepSizes;
  }
  for (const key of ['oneTextSize', 'figureFont'] as const) {
    if (change[key] === undefined) continue;
    if (change[key]) content[key] = true;
    else delete content[key];
  }
  const next: LayoutPanel = { ...panel, content };
  const after = { ...layout, panels: layout.panels.map((p) => (p.id === panelId ? next : p)) };
  const shape = panelPictureShape(after, next, ws);
  if (!shape || panel.unplaced || layout.template) return after;
  const h = shape.k * panel.widthMm + shape.c;
  if (!(h > 4) || Math.abs(h - panel.heightMm) < 0.05) return after;
  return resizePanelMovingOthers(after, panelId, panel.widthMm, h);
}
