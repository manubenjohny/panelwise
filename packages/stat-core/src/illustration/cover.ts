/**
 * What a picture covers: the area of its filled shapes, on a fine grid. A membrane uses it to leave out the
 * lipids under a molecule that sits in it.
 */

import type { PathCommand } from '../scene/types.js';
import { multiplyMatrix2D, type Matrix2D, type VectorDrawing, type VectorItem } from '../scene/vector.js';

/** The side of one cell of the grid, mm. */
const CELL = 0.2;

export interface PictureMask {
  x: number;
  y: number;
  cols: number;
  rows: number;
  /** 1 where a filled shape of the picture is. */
  cells: Uint8Array;
}

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
type Loop = number[];

/** The corners of a path, curves in short straight pieces, each subpath a loop of x, y pairs. */
function loopsOf(commands: readonly PathCommand[], m: Matrix2D): Loop[] {
  const loops: Loop[] = [];
  let loop: Loop = [];
  let [x, y] = [0, 0];
  const add = (px: number, py: number): void => {
    loop.push(m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]);
    [x, y] = [px, py];
  };
  const end = (): void => {
    if (loop.length >= 6) loops.push(loop);
    loop = [];
  };
  for (const c of commands) {
    if (c.op === 'M') {
      end();
      add(c.x, c.y);
    } else if (c.op === 'L') add(c.x, c.y);
    else if (c.op === 'C') {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        add(u * u * u * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x, u * u * u * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y);
      }
    } else if (c.op === 'Q') {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= 6; i++) {
        const t = i / 6;
        const u = 1 - t;
        add(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y);
      }
    } else end();
  }
  end();
  return loops;
}

function fill(mask: PictureMask, loops: Loop[]): void {
  const crossings: number[] = [];
  for (let row = 0; row < mask.rows; row++) {
    const y = mask.y + (row + 0.5) * CELL;
    crossings.length = 0;
    for (const p of loops) {
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const [xa, ya, xb, yb] = [p[i], p[i + 1], p[j], p[j + 1]];
        if (ya > y !== yb > y) crossings.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
      }
    }
    if (crossings.length < 2) continue;
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.ceil((crossings[k] - mask.x) / CELL - 0.5));
      const to = Math.min(mask.cols - 1, Math.floor((crossings[k + 1] - mask.x) / CELL - 0.5));
      for (let col = from; col <= to; col++) mask.cells[row * mask.cols + col] = 1;
    }
  }
}

const masks = new WeakMap<VectorDrawing, PictureMask>();
/** The filled area of a picture, in the units of its own box. Made once for a picture and then kept. */
export function pictureMask(drawing: VectorDrawing): PictureMask {
  const known = masks.get(drawing);
  if (known) return known;
  const { x, y, width, height } = drawing.viewBox;
  const cols = Math.max(1, Math.min(4000, Math.ceil(width / CELL)));
  const rows = Math.max(1, Math.min(4000, Math.ceil(height / CELL)));
  const mask: PictureMask = { x, y, cols, rows, cells: new Uint8Array(cols * rows) };
  const walk = (items: readonly VectorItem[], m: Matrix2D): void => {
    for (const item of items) {
      const own = item.transform ? multiplyMatrix2D(m, item.transform) : m;
      if (item.type === 'group') walk(item.items, own);
      else if (item.type === 'path' && item.fill) fill(mask, loopsOf(item.commands, own));
    }
  };
  walk(drawing.items, IDENTITY);
  masks.set(drawing, mask);
  return mask;
}

/** Whether the picture covers a point, or comes within `reach` of it. */
export function maskCovers(mask: PictureMask, x: number, y: number, reach = 0): boolean {
  const at = (px: number, py: number): boolean => {
    const col = Math.floor((px - mask.x) / CELL);
    const row = Math.floor((py - mask.y) / CELL);
    return col >= 0 && row >= 0 && col < mask.cols && row < mask.rows && mask.cells[row * mask.cols + col] === 1;
  };
  if (at(x, y)) return true;
  if (!(reach > 0)) return false;
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    if (at(x + reach * Math.cos(a), y + reach * Math.sin(a))) return true;
  }
  return false;
}
