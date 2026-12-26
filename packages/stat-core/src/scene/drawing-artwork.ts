/**
 * Where the artwork sits on a drawing's page. Illustrator, Canvas X and PowerPoint save the whole
 * page around a small illustration; an imported drawing is cropped to the part that shows.
 */
import { estimateTextWidthMm } from './layout.js';
import { IDENTITY_MATRIX, applyMatrix2D, multiplyMatrix2D } from './vector.js';
import type { Matrix2D, VectorDrawing, VectorItem, VectorPaint } from './vector.js';
import type { PathCommand } from './types.js';
import type { PanelImageCrop } from '../schema/types.js';

const PT_TO_MM = 25.4 / 72;
/** White space left around the artwork (mm), so no line end or letter is cut. */
const MARGIN_MM = 0.5;
/** Artwork that fills this much of the page both ways is left as it is. */
const FILLS_PAGE = 0.97;
/** The most a crop can take off in one direction. */
const MAX_CROP = 0.95;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
const isBox = (b: Box) => b.x1 >= b.x0 && b.y1 >= b.y0;

function add(b: Box, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x < b.x0) b.x0 = x;
  if (y < b.y0) b.y0 = y;
  if (x > b.x1) b.x1 = x;
  if (y > b.y1) b.y1 = y;
}

const cut = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });

/** Where a cubic curve turns between its ends (one coordinate). */
function turns(a: number, b: number, c: number, d: number): number[] {
  const p = -a + 3 * b - 3 * c + d;
  const q = 2 * (a - 2 * b + c);
  const r = b - a;
  const at = (t: number) => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t * t * c + t ** 3 * d;
  const ts: number[] = [];
  if (Math.abs(p) < 1e-12) {
    if (Math.abs(q) > 1e-12) ts.push(-r / q);
  } else {
    const disc = q * q - 4 * p * r;
    if (disc >= 0) for (const s of [1, -1]) ts.push((-q + s * Math.sqrt(disc)) / (2 * p));
  }
  return ts.filter((t) => t > 0 && t < 1).map(at);
}

/** Box of an outline. Moves that draw nothing don't count. */
function outlineBox(commands: readonly PathCommand[], m: Matrix2D): Box {
  const b = emptyBox();
  let start: [number, number] = [0, 0];
  let at: [number, number] = [0, 0];
  for (const c of commands) {
    if (c.op === 'Z') {
      at = start;
      continue;
    }
    const to = applyMatrix2D(m, c.x, c.y);
    if (c.op === 'M') {
      start = at = to;
      continue;
    }
    add(b, at[0], at[1]);
    add(b, to[0], to[1]);
    if (c.op === 'C' || c.op === 'Q') {
      const q1 = applyMatrix2D(m, c.x1, c.y1);
      const c1: [number, number] = c.op === 'C' ? q1 : [at[0] + (2 / 3) * (q1[0] - at[0]), at[1] + (2 / 3) * (q1[1] - at[1])];
      const c2: [number, number] = c.op === 'C' ? applyMatrix2D(m, c.x2, c.y2) : [to[0] + (2 / 3) * (q1[0] - to[0]), to[1] + (2 / 3) * (q1[1] - to[1])];
      for (const x of turns(at[0], c1[0], c2[0], to[0])) add(b, x, at[1]);
      for (const y of turns(at[1], c1[1], c2[1], to[1])) add(b, at[0], y);
    }
    at = to;
  }
  return b;
}

/** White or see-through paint doesn't show on the page. */
function shows(paint: VectorPaint | null | undefined, opacity: number): boolean {
  if (!paint || opacity < 0.01) return false;
  if (paint.type !== 'solid') return true;
  const hex = /^#([0-9a-f]{6})$/i.exec(paint.color)?.[1];
  return !hex || [0, 2, 4].some((i) => parseInt(hex.slice(i, i + 2), 16) < 250);
}

/** Box of everything that shows, in the drawing's own units, or null when nothing does. */
export function drawingArtworkBox(drawing: VectorDrawing): { x: number; y: number; width: number; height: number } | null {
  const art = emptyBox();
  const walk = (items: readonly VectorItem[], parent: Matrix2D, within: Box, alpha: number) => {
    for (const item of items) {
      const m = item.transform ? multiplyMatrix2D(parent, item.transform) : parent;
      const o = alpha * (item.opacity ?? 1);
      if (o < 0.01) continue;
      if (item.type === 'group') {
        let clip = within;
        if (item.clip) {
          const c = outlineBox(item.clip.commands, item.clip.transform ? multiplyMatrix2D(m, item.clip.transform) : m);
          if (!isBox(c)) continue;
          clip = cut(within, c);
          if (!isBox(clip)) continue;
        }
        walk(item.items, m, clip, o);
        continue;
      }
      let b = emptyBox();
      if (item.type === 'path') {
        const stroked = item.stroke && item.stroke.width > 0 && shows(item.stroke.paint, o * (item.stroke.opacity ?? 1));
        if (!stroked && !shows(item.fill, o * (item.fillOpacity ?? 1))) continue;
        b = outlineBox(item.commands, m);
        if (stroked && isBox(b)) {
          const half = (item.stroke!.width / 2) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
          b = { x0: b.x0 - half, y0: b.y0 - half, x1: b.x1 + half, y1: b.y1 + half };
        }
      } else if (item.type === 'text') {
        if (!item.text.trim() || (item.fill !== undefined && !shows(item.fill, o * (item.fillOpacity ?? 1)))) continue;
        // The width is an estimate: leave room, so a wider font isn't cut.
        const em = item.fontSize;
        const w = (estimateTextWidthMm(item.text, 10, item.fontWeight === 'bold') / (10 * PT_TO_MM)) * em * 1.08;
        const from = item.anchor === 'middle' ? -w / 2 : item.anchor === 'end' ? -w : 0;
        for (const x of [item.x + from - 0.1 * em, item.x + from + w + 0.1 * em]) for (const y of [item.y - 0.9 * em, item.y + 0.28 * em]) add(b, ...applyMatrix2D(m, x, y));
      } else {
        for (const x of [item.x, item.x + item.width]) for (const y of [item.y, item.y + item.height]) add(b, ...applyMatrix2D(m, x, y));
      }
      b = cut(b, within);
      if (!isBox(b)) continue;
      add(art, b.x0, b.y0);
      add(art, b.x1, b.y1);
    }
  };
  const vb = drawing.viewBox;
  walk(drawing.items, IDENTITY_MATRIX, { x0: vb.x, y0: vb.y, x1: vb.x + vb.width, y1: vb.y + vb.height }, 1);
  return isBox(art) ? { x: art.x0, y: art.y0, width: art.x1 - art.x0, height: art.y1 - art.y0 } : null;
}

const cache = new WeakMap<VectorDrawing, PanelImageCrop | null>();

/** The crop that leaves only the artwork and a narrow margin; null when the page has no room to spare. */
export function drawingArtworkCrop(drawing: VectorDrawing): PanelImageCrop | null {
  const known = cache.get(drawing);
  if (known !== undefined) return known;
  const vb = drawing.viewBox;
  const art = vb.width > 0 && vb.height > 0 ? drawingArtworkBox(drawing) : null;
  let crop: PanelImageCrop | null = null;
  if (art) {
    const unit = drawing.intrinsicWidthMm && drawing.intrinsicWidthMm > 0 ? drawing.intrinsicWidthMm / vb.width : 25.4 / 96;
    const pad = MARGIN_MM / unit;
    const share = (v: number, size: number) => Math.max(0, Math.floor((v / size) * 1e4) / 1e4);
    let left = share(art.x - pad - vb.x, vb.width);
    let right = share(vb.x + vb.width - (art.x + art.width + pad), vb.width);
    let top = share(art.y - pad - vb.y, vb.height);
    let bottom = share(vb.y + vb.height - (art.y + art.height + pad), vb.height);
    if (left + right > MAX_CROP) [left, right] = [left, right].map((v) => share(v * MAX_CROP, left + right));
    if (top + bottom > MAX_CROP) [top, bottom] = [top, bottom].map((v) => share(v * MAX_CROP, top + bottom));
    if (1 - left - right < FILLS_PAGE || 1 - top - bottom < FILLS_PAGE) crop = { left, top, right, bottom };
  }
  cache.set(drawing, crop);
  return crop;
}

const sameCrop = (a: PanelImageCrop, b: PanelImageCrop, tol = 0.0006) =>
  (['left', 'top', 'right', 'bottom'] as const).every((k) => Math.abs((a[k] ?? 0) - (b[k] ?? 0)) <= tol);

/** What a panel shows of its drawing: just the artwork, the whole page, or a crop of the user's own. */
export function drawingAreaShown(drawing: VectorDrawing, crop: PanelImageCrop | undefined): 'artwork' | 'page' | 'custom' {
  if (!crop || sameCrop(crop, { left: 0, top: 0, right: 0, bottom: 0 })) return 'page';
  const art = drawingArtworkCrop(drawing);
  return art && sameCrop(crop, art) ? 'artwork' : 'custom';
}

/**
 * Crops for drawings added together. Those with the same page size get one crop that holds the
 * artwork of all of them, so plots made to match stay the same size with their axes in line.
 */
export function drawingArtworkCrops(drawings: readonly VectorDrawing[]): Array<PanelImageCrop | null> {
  const size = (d: VectorDrawing) => [d.intrinsicWidthMm ?? d.viewBox.width, d.intrinsicHeightMm ?? d.viewBox.height];
  const own = drawings.map(drawingArtworkCrop);
  return drawings.map((d) => {
    const [w, h] = size(d);
    const alike = drawings.flatMap((o, j) => {
      const [ow, oh] = size(o);
      return Math.abs(ow - w) <= 0.002 * w && Math.abs(oh - h) <= 0.002 * h ? [own[j]] : [];
    });
    if (alike.some((c) => c === null)) return null;
    const least = (k: keyof PanelImageCrop) => Math.min(...alike.map((c) => c![k]));
    return { left: least('left'), top: least('top'), right: least('right'), bottom: least('bottom') };
  });
}
