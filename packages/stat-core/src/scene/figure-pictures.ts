/**
 * Adding pictures and drawings to a figure page: how big each one starts and where it goes.
 *
 * A vector drawing that states its real size (an SVG, PDF or EPS plot made at 60 × 45 mm) is
 * placed at that size when it fits the page, so axes made 4 × 3 cm stay 4 × 3 cm. Pictures
 * without a real size (photographs, blots, micrographs) are sized to the page and the figure is
 * squared up. Several files added together sit side by side, never on top of a panel.
 *
 * Pure TypeScript, no DOM.
 */
import type { LayoutPanel, LayoutPanelContent, LayoutSpec, SigCurveWorkspace } from '../schema/types.js';
import { clearLayoutTemplate, findFreePanelRect, isArrangeablePanel, movePanelToCell } from './figure-layouts.js';
import { drawingOriginalSizeMm, panelPictureShape, respacePicturePanel } from './figure-squaring.js';
import { maxOfAll } from '../math/spread-safe.js';

type Assets = Pick<SigCurveWorkspace, 'assets'>;

/** The tallest page a figure grows to for a drawing at its original size (a full page). */
const MAX_PAGE_HEIGHT_MM = 240;
/** Smaller drawings (icons, single symbols) are enlarged to a usable panel instead. */
const MIN_ORIGINAL_WIDTH_MM = 10;
const MIN_ORIGINAL_HEIGHT_MM = 5;

/** Rounded up, so a panel is never a hair too small to show its drawing at full size. */
const ceil2 = (v: number) => Math.ceil(v * 100 - 1e-6) / 100;
const round2 = (v: number) => Math.round(v * 100) / 100;

const innerWidthMm = (l: LayoutSpec) => l.widthMm - l.marginMm.left - l.marginMm.right;

/**
 * Panel size (mm) that shows a drawing at its original size, with the strip for its letter.
 * Null when the file states no size or the drawing does not fit the page.
 */
export function originalPanelSizeMm(
  layout: LayoutSpec,
  panel: LayoutPanel,
  ws: Assets,
): { widthMm: number; heightMm: number } | null {
  const c = panel.content;
  if (c?.kind !== 'diagram') return null;
  const size = drawingOriginalSizeMm(c, ws);
  if (!size) return null;
  const whole: LayoutPanel = { ...panel, content: { ...c, fit: 'contain' } };
  const probe: LayoutSpec = {
    ...layout,
    panels: layout.panels.some((p) => p.id === panel.id)
      ? layout.panels.map((p) => (p.id === panel.id ? whole : p))
      : [...layout.panels, whole],
  };
  const shape = panelPictureShape(probe, whole, ws);
  if (!shape) return null;
  const widthMm = ceil2(size.widthMm);
  const heightMm = ceil2(shape.k * size.widthMm + shape.c);
  const maxH = Math.max(layout.heightMm, MAX_PAGE_HEIGHT_MM) - layout.marginMm.top - layout.marginMm.bottom;
  if (widthMm > innerWidthMm(layout) + 0.05 || heightMm > maxH + 0.05) return null;
  return { widthMm, heightMm };
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function covers(layout: LayoutSpec, r: Rect, skip?: string): boolean {
  const eps = 0.05;
  return layout.panels.some(
    (p) =>
      p.id !== skip &&
      !p.unplaced &&
      isArrangeablePanel(p) &&
      r.x + r.w > p.xMm + eps &&
      p.xMm + p.widthMm > r.x + eps &&
      r.y + r.h > p.yMm + eps &&
      p.yMm + p.heightMm > r.y + eps,
  );
}

const pageHeightFor = (layout: LayoutSpec, bottomMm: number) =>
  Math.max(layout.heightMm, Math.ceil((bottomMm + layout.marginMm.bottom) * 10 - 1e-6) / 10);

/**
 * Show one drawing at its original size. It keeps its top-left corner when there is room, else
 * it moves to free space; the arrangement becomes free (no layout grid). Null when it cannot.
 */
export function setPanelToOriginalSize(layout: LayoutSpec, panelId: string, ws: Assets): LayoutSpec | null {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel || panel.content?.kind !== 'diagram' || panel.unplaced) return null;
  const size = originalPanelSizeMm(layout, panel, ws);
  if (!size) return null;
  const base = layout.template ? clearLayoutTemplate(layout) : layout;
  const m = base.marginMm;
  let x = round2(Math.max(0, Math.min(panel.xMm, base.widthMm - m.right - size.widthMm)));
  let y = panel.yMm;
  let heightMm = pageHeightFor(base, y + size.heightMm);
  if (covers(base, { x, y, w: size.widthMm, h: size.heightMm }, panelId)) {
    const others = { ...base, panels: base.panels.filter((p) => p.id !== panelId) };
    const spot = findFreePanelRect(others, size.widthMm, size.heightMm);
    x = spot.xMm;
    y = spot.yMm;
    heightMm = pageHeightFor(base, y + size.heightMm);
  }
  const content = { ...panel.content, fit: 'contain' as const };
  return {
    ...base,
    heightMm,
    panels: base.panels.map((p) => (p.id === panelId ? { ...p, ...size, xMm: x, yMm: y, content } : p)),
  };
}

export interface NewFigurePicture {
  id: string;
  content: LayoutPanelContent;
  /** Natural height / width, for pictures without a real size. */
  aspect: number;
}

export interface AddFigurePicturesOptions {
  /** Layout cell to start with; more pictures take the next empty cells. */
  cellIndex?: number | null;
  /** Point on the page (mm) the files were dropped at. */
  atMm?: { x: number; y: number } | null;
}

/** Pictures per row when several are added together: 2 as a pair, 3 across, 4 as 2 × 2. */
function picturesPerRow(count: number, innerWidth: number): number {
  if (count <= 2 || innerWidth < 110) return 2;
  if (count === 4) return 2;
  return count <= 9 ? 3 : 4;
}

/**
 * Add pictures and drawings to a figure. They fill the empty cells of its layout grid first; the
 * rest go side by side, in rows, at the drop point or in the first free space (the page grows
 * downward). A single file dropped on a page without empty cells stays where it was dropped.
 */
export function addFigurePictures(
  layout: LayoutSpec,
  pictures: readonly NewFigurePicture[],
  ws: Assets,
  options: AddFigurePicturesOptions = {},
): LayoutSpec {
  if (pictures.length === 0) return layout;
  const gap = Math.max(0, layout.gapMm ?? 4);
  const m = layout.marginMm;
  const avail = Math.max(10, innerWidthMm(layout));
  const perRow = picturesPerRow(pictures.length, avail);
  const defaultW = Math.min(avail, 80, Math.max(30, (avail - (perRow - 1) * gap) / perRow));
  const drafts: LayoutPanel[] = pictures.map((p) => ({
    id: p.id,
    plotId: '',
    content: p.content,
    xMm: m.left,
    yMm: m.top,
    widthMm: round2(defaultW),
    heightMm: round2(Math.max(15, Math.min(120, defaultW * (p.aspect > 0 ? p.aspect : 0.75)))),
  }));

  let out = layout;
  let rest = drafts;

  // Empty cells of the layout grid, starting with the one asked for.
  const start = options.cellIndex ?? null;
  const empty = (out.template?.cells ?? []).flatMap((c, i) => (c.panelId ? [] : [i]));
  const cells = start === null ? empty : [start, ...empty.filter((i) => i > start), ...empty.filter((i) => i < start)];
  if (out.template && cells.length > 0) {
    const inCells = drafts.slice(0, cells.length);
    rest = drafts.slice(cells.length);
    inCells.forEach((p, i) => {
      out = movePanelToCell({ ...out, panels: [...out.panels, p] }, p.id, cells[i]);
    });
  }

  if (rest.length > 0) {
    // A full layout becomes a free arrangement (re-flowing it would set the new panels aside).
    const base = out.template ? clearLayoutTemplate(out) : out;
    const probe: LayoutSpec = { ...base, panels: [...base.panels, ...rest] };
    const sized = rest.map((p) => {
      const drawing = drawingOriginalSizeMm(p.content, ws);
      const usable = drawing && drawing.widthMm >= MIN_ORIGINAL_WIDTH_MM && drawing.heightMm >= MIN_ORIGINAL_HEIGHT_MM;
      const original = usable ? originalPanelSizeMm(probe, p, ws) : null;
      if (original) return { ...p, ...original };
      const shape = panelPictureShape(probe, p, ws);
      return shape ? { ...p, heightMm: round2(Math.max(8, shape.k * p.widthMm + shape.c)) } : p;
    });
    // Rows of pictures, side by side with the figure's gap, as one block.
    const placed: Array<{ panel: LayoutPanel; dx: number; dy: number }> = [];
    let x = 0;
    let y = 0;
    let rowH = 0;
    let blockW = 0;
    for (const p of sized) {
      if (x > 0 && x + p.widthMm > avail + 0.05) {
        x = 0;
        y += rowH + gap;
        rowH = 0;
      }
      placed.push({ panel: p, dx: x, dy: y });
      blockW = Math.max(blockW, x + p.widthMm);
      x += p.widthMm + gap;
      rowH = Math.max(rowH, p.heightMm);
    }
    const blockH = y + rowH;

    let ox: number;
    let oy: number;
    const at = options.atMm;
    if (at) {
      ox = round2(Math.max(rest.length > 1 ? m.left : 0, Math.min(at.x, base.widthMm - (rest.length > 1 ? m.right : 0) - blockW)));
      oy = round2(Math.max(0, Math.min(at.y, Math.max(m.top, base.heightMm - blockH))));
    } else {
      ox = Number.NaN;
      oy = Number.NaN;
    }
    if (!at || (rest.length > 1 && covers(base, { x: ox, y: oy, w: blockW, h: blockH }))) {
      const spot = findFreePanelRect(base, blockW, blockH);
      ox = spot.xMm;
      oy = spot.yMm;
    }
    const panels = placed.map(({ panel, dx, dy }) => ({ ...panel, xMm: round2(ox + dx), yMm: round2(oy + dy) }));
    out = {
      ...base,
      heightMm: pageHeightFor(base, maxOfAll(panels.map((p) => p.yMm + p.heightMm))),
      panels: [...base.panels, ...panels],
    };
  }

  // The figure stays boxy, unless something in it is shown at its original size.
  return respacePicturePanel(out, drafts[drafts.length - 1].id, ws);
}
