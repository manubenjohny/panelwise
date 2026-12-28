/**
 * Figure layout templates: grids with spanning cells that arrange a figure's panels.
 *
 * A template is a set of relative column widths and row heights plus cells (with spans) in
 * reading order. Applying one places panels in letter order, leaves spare cells empty (shown
 * as placeholders in the composer), sets surplus panels aside (`unplaced`) instead of
 * deleting them, and stores the arrangement on the figure so it can be re-flowed when the
 * margins, gap or page size change.
 *
 * Pure TypeScript, no DOM.
 */

import type { LayoutPanel, LayoutSpec, LayoutTemplateCell, LayoutTemplateState } from '../schema/types.js';
import { maxOfAll } from '../math/spread-safe.js';
import { panelsInLetterOrder, panelsInReadingOrder } from './multi-panel.js';

export interface FigureLayoutTemplateCell {
  col: number;
  row: number;
  colSpan?: number;
  rowSpan?: number;
}

export interface FigureLayoutTemplate {
  id: string;
  name: string;
  /** Relative column widths. */
  cols: number[];
  /** Relative row heights. */
  rows: number[];
  /** Cells in reading order (panel A, B, …). */
  cells: FigureLayoutTemplateCell[];
  /** Default figure height ÷ width. */
  aspect: number;
}

export interface CellRect {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

const ones = (n: number) => Array.from({ length: n }, () => 1);

/** A plain rows × columns grid template. */
export function gridLayoutTemplate(rows: number, cols: number, aspect = (rows / Math.max(1, cols)) * 0.75): FigureLayoutTemplate {
  const cells: FigureLayoutTemplateCell[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ col: c, row: r });
  return {
    id: `grid-${rows}x${cols}`,
    name: rows === 1 && cols === 1 ? 'Single' : `${rows} × ${cols}`,
    cols: ones(cols),
    rows: ones(rows),
    cells,
    aspect,
  };
}

/** Built-in layouts, roughly from fewest to most panels. */
export const FIGURE_LAYOUT_TEMPLATES: readonly FigureLayoutTemplate[] = [
  gridLayoutTemplate(1, 1, 0.75),
  gridLayoutTemplate(1, 2, 0.42),
  gridLayoutTemplate(2, 1, 1.3),
  gridLayoutTemplate(1, 3, 0.3),
  gridLayoutTemplate(3, 1, 1.8),
  {
    id: 'narrow-wide',
    name: 'Narrow + wide',
    cols: [1, 2],
    rows: [1],
    cells: [{ col: 0, row: 0 }, { col: 1, row: 0 }],
    aspect: 0.4,
  },
  {
    id: 'big-top-2',
    name: 'Large top, 2 below',
    cols: [1, 1],
    rows: [1.2, 1],
    cells: [{ col: 0, row: 0, colSpan: 2 }, { col: 0, row: 1 }, { col: 1, row: 1 }],
    aspect: 0.8,
  },
  {
    id: 'big-left-2',
    name: 'Large left, 2 stacked',
    cols: [1.6, 1],
    rows: [1, 1],
    cells: [{ col: 0, row: 0, rowSpan: 2 }, { col: 1, row: 0 }, { col: 1, row: 1 }],
    aspect: 0.6,
  },
  {
    id: 'big-right-2',
    name: '2 stacked, large right',
    cols: [1, 1.6],
    rows: [1, 1],
    cells: [{ col: 0, row: 0 }, { col: 1, row: 0, rowSpan: 2 }, { col: 0, row: 1 }],
    aspect: 0.6,
  },
  gridLayoutTemplate(2, 2, 0.78),
  {
    id: 'big-top-3',
    name: 'Large top, 3 below',
    cols: [1, 1, 1],
    rows: [1.2, 1],
    cells: [{ col: 0, row: 0, colSpan: 3 }, { col: 0, row: 1 }, { col: 1, row: 1 }, { col: 2, row: 1 }],
    aspect: 0.65,
  },
  {
    id: 'narrow-wide-2rows',
    name: 'Narrow + wide, 2 rows',
    cols: [1, 2],
    rows: [1, 1],
    cells: [{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 0, row: 1 }, { col: 1, row: 1 }],
    aspect: 0.72,
  },
  gridLayoutTemplate(1, 4, 0.24),
  {
    id: 'span-top-2x2',
    name: 'Wide top, 2 × 2 below',
    cols: [1, 1],
    rows: [1, 1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 2 },
      { col: 0, row: 1 },
      { col: 1, row: 1 },
      { col: 0, row: 2 },
      { col: 1, row: 2 },
    ],
    aspect: 1.1,
  },
  {
    id: 'top2-bottom3',
    name: '2 over 3',
    cols: ones(6),
    rows: [1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 3 },
      { col: 3, row: 0, colSpan: 3 },
      { col: 0, row: 1, colSpan: 2 },
      { col: 2, row: 1, colSpan: 2 },
      { col: 4, row: 1, colSpan: 2 },
    ],
    aspect: 0.62,
  },
  {
    id: 'top3-bottom2',
    name: '3 over 2',
    cols: ones(6),
    rows: [1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 2 },
      { col: 2, row: 0, colSpan: 2 },
      { col: 4, row: 0, colSpan: 2 },
      { col: 0, row: 1, colSpan: 3 },
      { col: 3, row: 1, colSpan: 3 },
    ],
    aspect: 0.62,
  },
  {
    id: 'big-left-4',
    name: 'Large left, 2 × 2 right',
    cols: [1.5, 1, 1],
    rows: [1, 1],
    cells: [
      { col: 0, row: 0, rowSpan: 2 },
      { col: 1, row: 0 },
      { col: 2, row: 0 },
      { col: 1, row: 1 },
      { col: 2, row: 1 },
    ],
    aspect: 0.55,
  },
  {
    id: 'band-2x2',
    name: 'Top band, 2 × 2 below',
    cols: [1, 1],
    rows: [0.55, 1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 2 },
      { col: 0, row: 1 },
      { col: 1, row: 1 },
      { col: 0, row: 2 },
      { col: 1, row: 2 },
    ],
    aspect: 0.95,
  },
  gridLayoutTemplate(2, 3, 0.55),
  gridLayoutTemplate(3, 2, 1.15),
  {
    id: 'l-shape',
    name: 'L-shape',
    cols: [1, 1, 1],
    rows: [1, 1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 2, rowSpan: 2 },
      { col: 2, row: 0 },
      { col: 2, row: 1 },
      { col: 0, row: 2 },
      { col: 1, row: 2 },
      { col: 2, row: 2 },
    ],
    aspect: 0.85,
  },
  {
    id: 'top2-bottom4',
    name: '2 over 4',
    cols: ones(4),
    rows: [1.2, 1],
    cells: [
      { col: 0, row: 0, colSpan: 2 },
      { col: 2, row: 0, colSpan: 2 },
      { col: 0, row: 1 },
      { col: 1, row: 1 },
      { col: 2, row: 1 },
      { col: 3, row: 1 },
    ],
    aspect: 0.55,
  },
  {
    id: 'band-2x3',
    name: 'Top band, 2 × 3 below',
    cols: [1, 1, 1],
    rows: [0.55, 1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 3 },
      { col: 0, row: 1 },
      { col: 1, row: 1 },
      { col: 2, row: 1 },
      { col: 0, row: 2 },
      { col: 1, row: 2 },
      { col: 2, row: 2 },
    ],
    aspect: 0.75,
  },
  {
    id: 'top3-bottom4',
    name: '3 over 4',
    cols: ones(12),
    rows: [1, 1],
    cells: [
      { col: 0, row: 0, colSpan: 4 },
      { col: 4, row: 0, colSpan: 4 },
      { col: 8, row: 0, colSpan: 4 },
      { col: 0, row: 1, colSpan: 3 },
      { col: 3, row: 1, colSpan: 3 },
      { col: 6, row: 1, colSpan: 3 },
      { col: 9, row: 1, colSpan: 3 },
    ],
    aspect: 0.5,
  },
  gridLayoutTemplate(4, 2, 1.45),
  gridLayoutTemplate(2, 4, 0.42),
  gridLayoutTemplate(3, 3, 0.85),
];

export function findLayoutTemplate(id: string): FigureLayoutTemplate | undefined {
  return FIGURE_LAYOUT_TEMPLATES.find((t) => t.id === id);
}

/**
 * Templates ordered for a figure with `count` panels: exact fits first, then templates with
 * spare cells (fewest first), then smaller ones (which would set panels aside).
 */
export function layoutTemplatesForCount(count: number): FigureLayoutTemplate[] {
  const n = Math.max(1, count);
  const rank = (t: FigureLayoutTemplate) => {
    const k = t.cells.length;
    if (k === n) return 0;
    if (k > n) return 1000 + (k - n);
    return 100000 + (n - k);
  };
  return FIGURE_LAYOUT_TEMPLATES.map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map((e) => e.t);
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface LayoutGeometryOptions {
  widthMm: number;
  heightMm: number;
  marginMm: LayoutSpec['marginMm'];
  gapMm: number;
}

function trackSizes(weights: number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  return weights.map((w) => (w / sum) * total);
}

/** Rectangles of cells (any object with col/row/spans) inside the page margins with gaps. */
export function computeTemplateCellRects(
  cols: number[],
  rows: number[],
  cells: ReadonlyArray<{ col: number; row: number; colSpan?: number; rowSpan?: number }>,
  geo: LayoutGeometryOptions,
): CellRect[] {
  const gap = Math.max(0, geo.gapMm);
  const m = geo.marginMm;
  const usableW = Math.max(1, geo.widthMm - m.left - m.right - (cols.length - 1) * gap);
  const usableH = Math.max(1, geo.heightMm - m.top - m.bottom - (rows.length - 1) * gap);
  const cw = trackSizes(cols, usableW);
  const rh = trackSizes(rows, usableH);
  const colX: number[] = [];
  const rowY: number[] = [];
  let x = m.left;
  for (let i = 0; i < cw.length; i++) {
    colX.push(x);
    x += cw[i] + gap;
  }
  let y = m.top;
  for (let i = 0; i < rh.length; i++) {
    rowY.push(y);
    y += rh[i] + gap;
  }
  const round = (v: number) => Math.round(v * 100) / 100;
  return cells.map((c) => {
    const cs = Math.max(1, Math.min(c.colSpan ?? 1, cols.length - c.col));
    const rs = Math.max(1, Math.min(c.rowSpan ?? 1, rows.length - c.row));
    let w = (cs - 1) * gap;
    for (let i = c.col; i < c.col + cs; i++) w += cw[i] ?? 0;
    let h = (rs - 1) * gap;
    for (let i = c.row; i < c.row + rs; i++) h += rh[i] ?? 0;
    return { xMm: round(colX[c.col] ?? m.left), yMm: round(rowY[c.row] ?? m.top), widthMm: round(w), heightMm: round(h) };
  });
}

function geometryOf(layout: LayoutSpec, heightMm = layout.heightMm): LayoutGeometryOptions {
  return { widthMm: layout.widthMm, heightMm, marginMm: layout.marginMm, gapMm: layout.gapMm ?? 4 };
}

/** Cells of the figure's current template with their rectangles (for placeholders and drop targets). */
export function layoutTemplateCells(layout: LayoutSpec): Array<LayoutTemplateCell & { rect: CellRect; index: number }> {
  const t = layout.template;
  if (!t) return [];
  const rects = computeTemplateCellRects(t.cols, t.rows, t.cells, geometryOf(layout));
  return t.cells.map((c, i) => ({ ...c, rect: rects[i], index: i }));
}

// ---------------------------------------------------------------------------
// Applying and editing
// ---------------------------------------------------------------------------

/** Panels a layout arranges: graphs, images and diagrams. Text and shapes stay where they are. */
export function isArrangeablePanel(panel: LayoutPanel): boolean {
  const k = panel.content?.kind;
  return k !== 'text' && k !== 'shape';
}

export interface ApplyLayoutTemplateOptions {
  /** Set the figure height from the template's aspect ratio (default true). */
  fitHeight?: boolean;
  /** Largest figure height allowed when fitting (default 240 mm, a full page). */
  maxHeightMm?: number;
}

function reflow(layout: LayoutSpec, state: LayoutTemplateState): LayoutSpec {
  const rects = computeTemplateCellRects(state.cols, state.rows, state.cells, geometryOf(layout));
  const pos = new Map<string, CellRect>();
  state.cells.forEach((c, i) => {
    if (c.panelId) pos.set(c.panelId, rects[i]);
  });
  // Array order follows the cells so panel letters follow the arrangement.
  const cellOrder = state.cells.map((c) => c.panelId).filter((id): id is string => Boolean(id));
  const byId = new Map(layout.panels.map((p) => [p.id, p] as const));
  const placed: LayoutPanel[] = [];
  for (const id of cellOrder) {
    const p = byId.get(id);
    if (!p) continue;
    const { unplaced: _u, ...rest } = p;
    placed.push({ ...rest, ...pos.get(id)! });
  }
  const placedIds = new Set(cellOrder);
  const others = layout.panels
    .filter((p) => !placedIds.has(p.id))
    .map((p) => (isArrangeablePanel(p) ? { ...p, unplaced: true } : p));
  // A grid letters its cells in order: an order set by hand before is now the order of the cells.
  const { letterOrder: _order, ...base } = layout;
  return { ...base, template: state, panels: [...placed, ...others] };
}

/**
 * Arrange a figure with a template: panels in letter order fill the cells, spare cells stay
 * empty, and panels beyond the cell count are set aside (not deleted).
 */
export function applyLayoutTemplate(
  layout: LayoutSpec,
  template: FigureLayoutTemplate,
  options: ApplyLayoutTemplateOptions = {},
): LayoutSpec {
  // In letter order, so a figure reordered by hand keeps its letters when it takes a grid.
  const inOrder = panelsInLetterOrder(layout).filter(isArrangeablePanel);
  const candidates = [...inOrder.filter((p) => !p.unplaced), ...inOrder.filter((p) => p.unplaced)];
  const cells: LayoutTemplateCell[] = template.cells.map((c, i) => ({
    col: c.col,
    row: c.row,
    colSpan: c.colSpan ?? 1,
    rowSpan: c.rowSpan ?? 1,
    panelId: candidates[i]?.id ?? null,
  }));
  let heightMm = layout.heightMm;
  if (options.fitHeight !== false) {
    const maxH = options.maxHeightMm ?? 240;
    heightMm = Math.round(Math.min(maxH, Math.max(30, layout.widthMm * template.aspect)));
  }
  const recent = [template.id, ...(layout.recentTemplates ?? []).filter((id) => id !== template.id)].slice(0, 6);
  return reflow(
    { ...layout, heightMm, recentTemplates: recent },
    { id: template.id, cols: [...template.cols], rows: [...template.rows], cells },
  );
}

/** Re-flow panels into the stored template after a margin, gap or page-size change. */
export function reflowLayoutTemplate(layout: LayoutSpec): LayoutSpec {
  if (!layout.template) return layout;
  const ids = new Set(layout.panels.map((p) => p.id));
  const state: LayoutTemplateState = {
    ...layout.template,
    cells: layout.template.cells.map((c) => (c.panelId && !ids.has(c.panelId) ? { ...c, panelId: null } : c)),
  };
  return reflow(layout, state);
}

/** The same ids in the same order. */
function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** A hand-arranged figure with its panels lettered in the order `ids`. */
function withLetterOrder(layout: LayoutSpec, ids: string[]): LayoutSpec {
  const { letterOrder: _order, ...rest } = layout;
  // The order panels were added needs no note of its own.
  return sameOrder(ids, layout.panels.map((p) => p.id)) ? rest : { ...rest, letterOrder: ids };
}

/**
 * Give a panel another place in the order of the letters (the list beside the figure). `to`
 * counts among the other panels. In a figure arranged by hand only the order changes: nothing
 * moves on the page and what lies on top stays on top. A layout grid letters its cells in
 * order, so there the panels move through the cells instead.
 */
export function placePanelInOrder(layout: LayoutSpec, panelId: string, to: number): LayoutSpec {
  const order = panelsInLetterOrder(layout).map((p) => p.id);
  if (!order.includes(panelId)) return layout;
  const ids = order.filter((id) => id !== panelId);
  ids.splice(Math.max(0, Math.min(ids.length, Math.round(to))), 0, panelId);
  if (sameOrder(ids, order)) return layout;
  const t = layout.template;
  if (!t) return withLetterOrder(layout, ids);
  const held = new Set(t.cells.map((c) => c.panelId).filter((id): id is string => Boolean(id)));
  if (!held.has(panelId)) return layout; // set aside: it has no cell to move from
  const next = ids.filter((id) => held.has(id));
  let k = 0;
  return reflow(layout, { ...t, cells: t.cells.map((c) => (c.panelId ? { ...c, panelId: next[k++]! } : c)) });
}

/**
 * Letter the panels of a hand-arranged figure by where they sit: rows from the top, left to
 * right in a row (`panelsInReadingOrder`); panels set aside come last. Done when the user asks
 * for it, never by itself.
 */
export function orderPanelsByPlace(layout: LayoutSpec): LayoutSpec {
  if (layout.template) return layout;
  const ids = [...panelsInReadingOrder(layout.panels.filter((p) => !p.unplaced)), ...layout.panels.filter((p) => p.unplaced)].map((p) => p.id);
  return sameOrder(ids, panelsInLetterOrder(layout).map((p) => p.id)) ? layout : withLetterOrder(layout, ids);
}

/** Swap two panels: their cells when the figure has a template, otherwise their rectangles. */
export function swapLayoutPanels(layout: LayoutSpec, a: string, b: string): LayoutSpec {
  if (a === b) return layout;
  const pa = layout.panels.find((p) => p.id === a);
  const pb = layout.panels.find((p) => p.id === b);
  if (!pa || !pb) return layout;
  const t = layout.template;
  if (t && t.cells.some((c) => c.panelId === a) && t.cells.some((c) => c.panelId === b)) {
    const cells = t.cells.map((c) => (c.panelId === a ? { ...c, panelId: b } : c.panelId === b ? { ...c, panelId: a } : c));
    return reflow(layout, { ...t, cells });
  }
  const ra = { xMm: pa.xMm, yMm: pa.yMm, widthMm: pa.widthMm, heightMm: pa.heightMm };
  const rb = { xMm: pb.xMm, yMm: pb.yMm, widthMm: pb.widthMm, heightMm: pb.heightMm };
  const ia = layout.panels.indexOf(pa);
  const ib = layout.panels.indexOf(pb);
  const panels = layout.panels.slice();
  panels[ia] = { ...pb, ...ra };
  panels[ib] = { ...pa, ...rb };
  return { ...layout, panels };
}

/** Put a panel into a template cell (empty, or swap with its occupant). Unplaced panels come back. */
export function movePanelToCell(layout: LayoutSpec, panelId: string, cellIndex: number): LayoutSpec {
  const t = layout.template;
  if (!t || cellIndex < 0 || cellIndex >= t.cells.length) return layout;
  const target = t.cells[cellIndex];
  if (target.panelId === panelId) return layout;
  const from = t.cells.findIndex((c) => c.panelId === panelId);
  const cells = t.cells.map((c, i) => {
    if (i === cellIndex) return { ...c, panelId };
    if (i === from) return { ...c, panelId: target.panelId };
    return c;
  });
  return reflow(layout, { ...t, cells });
}

function occupiedBy(cells: LayoutTemplateCell[], col: number, row: number, skip: number): number {
  return cells.findIndex(
    (c, i) => i !== skip && col >= c.col && col < c.col + c.colSpan && row >= c.row && row < c.row + c.rowSpan,
  );
}

/**
 * Change how many columns/rows a cell spans. Empty cells it grows over are absorbed; returns
 * null when it would cover another panel or leave the grid.
 */
export function setLayoutCellSpan(layout: LayoutSpec, cellIndex: number, colSpan: number, rowSpan: number): LayoutSpec | null {
  const t = layout.template;
  if (!t || cellIndex < 0 || cellIndex >= t.cells.length) return null;
  const cell = t.cells[cellIndex];
  const cs = Math.round(colSpan);
  const rs = Math.round(rowSpan);
  if (cs < 1 || rs < 1 || cell.col + cs > t.cols.length || cell.row + rs > t.rows.length) return null;
  const absorb = new Set<number>();
  for (let c = cell.col; c < cell.col + cs; c++) {
    for (let r = cell.row; r < cell.row + rs; r++) {
      const j = occupiedBy(t.cells, c, r, cellIndex);
      if (j < 0) continue;
      const other = t.cells[j];
      // Only whole empty cells that fit inside the new span can be absorbed.
      const inside =
        other.col >= cell.col &&
        other.row >= cell.row &&
        other.col + other.colSpan <= cell.col + cs &&
        other.row + other.rowSpan <= cell.row + rs;
      if (other.panelId || !inside) return null;
      absorb.add(j);
    }
  }
  const cells: LayoutTemplateCell[] = [];
  t.cells.forEach((c, i) => {
    if (absorb.has(i)) return;
    if (i === cellIndex) cells.push({ ...c, colSpan: cs, rowSpan: rs });
    else cells.push(c);
  });
  // Uncovered positions (from shrinking) become empty cells.
  for (let r = 0; r < t.rows.length; r++) {
    for (let c = 0; c < t.cols.length; c++) {
      if (occupiedBy(cells, c, r, -1) < 0) cells.push({ col: c, row: r, colSpan: 1, rowSpan: 1, panelId: null });
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  return reflow(layout, { ...t, id: `${t.id.replace(/\*$/, '')}*`, cells });
}

/**
 * Place a newly added panel into the first empty cell of the figure's layout. Returns null
 * when there is no template or no empty cell (the composer can then offer a bigger layout).
 */
export function placePanelInNextEmptyCell(layout: LayoutSpec, panelId: string): LayoutSpec | null {
  const t = layout.template;
  if (!t) return null;
  const idx = t.cells.findIndex((c) => !c.panelId);
  if (idx < 0) return null;
  return movePanelToCell(layout, panelId, idx);
}

/**
 * Where a new panel of the given size goes without covering another graph, picture or diagram:
 * the first gap (top to bottom, left to right) inside the margins; otherwise a new row below
 * the lowest panel, with the artboard grown to fit. Text, shapes and set-aside panels are ignored.
 */
export function findFreePanelRect(
  layout: Pick<LayoutSpec, 'widthMm' | 'heightMm' | 'panels' | 'marginMm' | 'gapMm'>,
  widthMm: number,
  heightMm: number,
  gapOverride?: number,
): { xMm: number; yMm: number; widthMm: number; heightMm: number; artboardHeightMm: number } {
  const m = layout.marginMm ?? { top: 4, right: 4, bottom: 4, left: 4 };
  const gap = gapOverride ?? layout.gapMm ?? 4;
  const w = Math.max(1, Math.min(widthMm, layout.widthMm - m.left - m.right));
  const h = Math.max(1, heightMm);
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const blocks = layout.panels.filter((p) => isArrangeablePanel(p) && !p.unplaced);
  const eps = 0.05;
  const fits = (x: number, y: number) =>
    x + w <= layout.widthMm - m.right + eps &&
    y + h <= layout.heightMm - m.bottom + eps &&
    blocks.every(
      (b) =>
        x + w + gap <= b.xMm + eps ||
        b.xMm + b.widthMm + gap <= x + eps ||
        y + h + gap <= b.yMm + eps ||
        b.yMm + b.heightMm + gap <= y + eps,
    );
  const xs = [m.left, ...blocks.map((b) => b.xMm + b.widthMm + gap)].sort((a, b) => a - b);
  const ys = [m.top, ...blocks.map((b) => b.yMm + b.heightMm + gap)].sort((a, b) => a - b);
  for (const y of ys) {
    for (const x of xs) {
      if (fits(x, y)) return { xMm: r1(x), yMm: r1(y), widthMm: r1(w), heightMm: r1(h), artboardHeightMm: layout.heightMm };
    }
  }
  const bottom = blocks.length ? maxOfAll(blocks.map((b) => b.yMm + b.heightMm)) + gap : m.top;
  return {
    xMm: r1(m.left),
    yMm: r1(bottom),
    widthMm: r1(w),
    heightMm: r1(h),
    artboardHeightMm: r1(Math.max(layout.heightMm, bottom + h + m.bottom)),
  };
}

/**
 * Add a graph, picture or diagram panel to a figure: into the next empty layout cell when the
 * figure has a layout with room; otherwise into free space (growing the page downward), and a
 * full layout becomes a free arrangement. Never on top of another panel.
 */
export function addPanelToLayout(
  layout: LayoutSpec,
  panel: LayoutPanel,
): { layout: LayoutSpec; placed: 'cell' | 'free'; layoutWasFull: boolean } {
  const added: LayoutSpec = { ...layout, panels: [...layout.panels, panel] };
  if (layout.template) {
    const inCell = placePanelInNextEmptyCell(added, panel.id);
    if (inCell) return { layout: inCell, placed: 'cell', layoutWasFull: false };
  }
  const base = layout.template ? clearLayoutTemplate(layout) : layout;
  const spot = findFreePanelRect(base, panel.widthMm, panel.heightMm);
  const { artboardHeightMm, ...rect } = spot;
  return {
    layout: { ...base, heightMm: artboardHeightMm, panels: [...base.panels, { ...panel, ...rect }] },
    placed: 'free',
    layoutWasFull: Boolean(layout.template),
  };
}

/**
 * Change the page width and keep the panels on the page: a figure with a layout is re-flowed
 * into the new width; a free arrangement is scaled horizontally inside the margins (heights
 * and vertical positions stay, so graphs keep their height).
 */
export function resizeLayoutWidth(layout: LayoutSpec, widthMm: number): LayoutSpec {
  if (!(widthMm > 0) || Math.abs(widthMm - layout.widthMm) < 1e-9) return { ...layout, widthMm: widthMm > 0 ? widthMm : layout.widthMm };
  const next: LayoutSpec = { ...layout, widthMm };
  if (layout.template) return reflowLayoutTemplate(next);
  const m = layout.marginMm ?? { top: 4, right: 4, bottom: 4, left: 4 };
  // Scale by what the panels actually span, so panels already past the edge come back inside.
  const rightEdge = maxOfAll(0, layout.panels.filter((p) => !p.unplaced).map((p) => p.xMm + p.widthMm));
  const oldInner = Math.max(1, layout.widthMm - m.left - m.right, rightEdge - m.left);
  const newInner = Math.max(1, widthMm - m.left - m.right);
  const k = newInner / oldInner;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return {
    ...next,
    panels: layout.panels.map((p) => ({
      ...p,
      xMm: r1(m.left + (p.xMm - m.left) * k),
      widthMm: r1(Math.max(1, p.widthMm * k)),
    })),
  };
}

/** Panels set aside by a layout. */
export function unplacedPanels(layout: LayoutSpec): LayoutPanel[] {
  return layout.panels.filter((p) => p.unplaced);
}

/** Drop the stored arrangement (free layout); panels keep their positions, set-aside panels stay set aside. */
export function clearLayoutTemplate(layout: LayoutSpec): LayoutSpec {
  const { template: _t, ...rest } = layout;
  return rest;
}
