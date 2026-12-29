/**
 * Resizing an imported drawing without resizing what is written on it: text, line widths,
 * dashes, tick marks and data symbols keep their size while the plot gets larger or smaller,
 * the way a graph is redrawn at a new size.
 *
 * The drawing is read as bands along each axis. Where there are plots or shapes the band
 * stretches; the margins and gaps between them, which hold only labels, keep their size. So
 * tick labels and axis titles stay the same distance from their axis. Symbols are recognised
 * as small shapes that appear more than once in the same form; heat-map cells and histogram
 * bars are not symbols and scale with the plot. A drawing without axes (a cartoon) scales evenly,
 * so its shapes are never distorted; only its text, lines and symbols keep their size.
 *
 * The result is an ordinary `VectorDrawing` in millimetres, so every exporter draws the same.
 *
 * Pure TypeScript, no DOM.
 */
import type { PathCommand } from './types.js';
import {
  IDENTITY_MATRIX,
  applyMatrix2D,
  invertMatrix2D,
  multiplyMatrix2D,
  type Matrix2D,
  type VectorClip,
  type VectorDrawing,
  type VectorItem,
  type VectorPaint,
  type VectorPathItem,
  type VectorStroke,
  type VectorTextItem,
} from './vector.js';
import { estimateTextWidthMm } from './layout.js';

const PT_TO_MM = 25.4 / 72;
/** Largest recognised symbol, glyph and tick mark, in mm at the kept size. */
const SYMBOL_MAX_MM = 5;
/** The largest bubble of a bubble chart, as a multiple of the largest symbol. */
const BUBBLE_SHARE = 2.5;
const GLYPH_MAX_MM = 6;
const TICK_MAX_MM = 3;
/** A shape this share of the drawing's width (height) or more belongs to the part that scales. */
const LARGE_SHARE = 0.1;
/** The plot never gets smaller than this next to its labels; below it, everything shrinks. */
const MIN_PLOT_SCALE = 0.25;

export interface KeepDrawingSizes {
  /** Millimetres per drawing unit at which text, lines and symbols are drawn. */
  scale: number;
  /** Keep data symbols at their size too. On unless false. */
  symbols?: boolean;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Part of the drawing shown (after cropping), in drawing units. */
export interface DrawingWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Moves with this point and keeps its own size. */
interface Anchor {
  kind: 'point' | 'block';
  x: number;
  y: number;
  /** Blocks (text and what goes with it): their box and how they are lined up. */
  box?: Box;
  em?: number;
  legend?: boolean;
  /** The symbol this label is written beside: it stays at the same distance from it. */
  by?: { x: number; y: number };
}

interface Piece {
  /** Range of commands, end excluded. */
  from: number;
  to: number;
  box: Box;
  closed: boolean;
  ops: string;
  /** End points of a two-point line, in drawing units. */
  line: [number, number, number, number] | null;
  rect: boolean;
  /** Corner points of a shape with a few straight sides (a line, an axis pair, a frame). */
  corners: Array<[number, number]> | null;
  anchor: Anchor | null;
}

interface PathLeaf {
  kind: 'path';
  item: VectorPathItem;
  parent: number;
  box: Box;
  pieces: Piece[];
}

interface TextLeaf {
  kind: 'text';
  item: VectorTextItem;
  parent: number;
  box: Box;
  /** Unit vector along the text, extent along it, baseline across it, and height. */
  ux: number;
  uy: number;
  a0: number;
  a1: number;
  b: number;
  size: number;
  anchor: Anchor | null;
}

interface ImageLeaf {
  kind: 'image';
  parent: number;
  box: Box;
}

type Leaf = PathLeaf | TextLeaf | ImageLeaf;
type Band = [number, number];

interface Analysis {
  /** In the order the drawing is walked. */
  leaves: Leaf[];
  bandsX: Band[];
  bandsY: Band[];
}

const bw = (b: Box) => b.x1 - b.x0;
const bh = (b: Box) => b.y1 - b.y0;
const cx = (b: Box) => (b.x0 + b.x1) / 2;
const cy = (b: Box) => (b.y0 + b.y1) / 2;
const longSide = (b: Box) => Math.max(bw(b), bh(b));
const emptyBox = (): Box => ({ x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });

function grow(b: Box, x: number, y: number): void {
  if (x < b.x0) b.x0 = x;
  if (y < b.y0) b.y0 = y;
  if (x > b.x1) b.x1 = x;
  if (y > b.y1) b.y1 = y;
}

function join(a: Box, b: Box): Box {
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
}

function holds(outer: Box, inner: Box, tol = 0): boolean {
  return inner.x0 >= outer.x0 - tol && inner.x1 <= outer.x1 + tol && inner.y0 >= outer.y0 - tol && inner.y1 <= outer.y1 + tol;
}

function mapCommand(c: PathCommand, f: (x: number, y: number) => [number, number]): PathCommand {
  if (c.op === 'Z') return c;
  const [x, y] = f(c.x, c.y);
  if (c.op === 'C') {
    const [x1, y1] = f(c.x1, c.y1);
    const [x2, y2] = f(c.x2, c.y2);
    return { op: 'C', x1, y1, x2, y2, x, y };
  }
  if (c.op === 'Q') {
    const [x1, y1] = f(c.x1, c.y1);
    return { op: 'Q', x1, y1, x, y };
  }
  return { op: c.op, x, y };
}

const matrixScale = (m: Matrix2D) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

// ---------------------------------------------------------------------------
// Reading the drawing
// ---------------------------------------------------------------------------

function readPath(item: VectorPathItem, m: Matrix2D, parent: number): PathLeaf {
  const pieces: Piece[] = [];
  const box = emptyBox();
  const cmds = item.commands;
  let i = 0;
  while (i < cmds.length) {
    const from = i;
    const b = emptyBox();
    let ops = '';
    let closed = false;
    const pts: Array<[number, number]> = [];
    do {
      const c = cmds[i];
      if (ops.length < 80) ops += c.op;
      if (c.op === 'Z') closed = true;
      else {
        mapCommand(c, (x, y) => {
          const p = applyMatrix2D(m, x, y);
          grow(b, p[0], p[1]);
          return p;
        });
        if (pts.length < 7) pts.push(applyMatrix2D(m, c.x, c.y));
      }
      i++;
    } while (i < cmds.length && cmds[i].op !== 'M');
    if (!(b.x1 >= b.x0)) continue;
    const tol = 1e-3 * Math.max(longSide(b), 1e-9) + 1e-9;
    const back = pts.length >= 4 && Math.abs(pts[pts.length - 1][0] - pts[0][0]) <= tol && Math.abs(pts[pts.length - 1][1] - pts[0][1]) <= tol;
    const straight = /^ML+Z?$/.test(ops);
    const corners = back ? pts.slice(0, -1) : pts;
    const rect =
      straight &&
      corners.length === 4 &&
      (closed || back || Boolean(item.fill)) &&
      corners.every(([x, y]) => (Math.abs(x - b.x0) <= tol || Math.abs(x - b.x1) <= tol) && (Math.abs(y - b.y0) <= tol || Math.abs(y - b.y1) <= tol));
    const line: Piece['line'] = straight && pts.length === 2 ? [pts[0][0], pts[0][1], pts[1][0], pts[1][1]] : null;
    const piece: Piece = { from, to: i, box: b, closed: closed || back || Boolean(item.fill && !line), ops, line, rect, corners: straight && pts.length < 7 ? (closed ? [...pts, pts[0]] : pts) : null, anchor: null };
    // Holes and the outline around them stay one shape.
    const prev = pieces[pieces.length - 1];
    if (prev && item.fill && !line && (holds(prev.box, b) || holds(b, prev.box))) {
      prev.to = i;
      prev.box = join(prev.box, b);
      prev.ops = (prev.ops + ops).slice(0, 80);
      prev.rect = false;
      prev.corners = null;
    } else {
      pieces.push(piece);
    }
    grow(box, b.x0, b.y0);
    grow(box, b.x1, b.y1);
  }
  return { kind: 'path', item, parent, box, pieces };
}

function readText(item: VectorTextItem, m: Matrix2D, parent: number): TextLeaf {
  const [px, py] = applyMatrix2D(m, item.x, item.y);
  const lx = Math.hypot(m[0], m[1]) || 1;
  const ux = m[0] / lx;
  const uy = m[1] / lx;
  // Down the page for upright text (y points down).
  const flip = m[0] * m[3] - m[1] * m[2] < 0 ? -1 : 1;
  const vx = -uy * flip;
  const vy = ux * flip;
  const size = item.fontSize * (Math.hypot(m[2], m[3]) || lx);
  const width = (estimateTextWidthMm(item.text, 10, item.fontWeight === 'bold') / (10 * PT_TO_MM)) * item.fontSize * lx;
  const s0 = item.anchor === 'middle' ? -width / 2 : item.anchor === 'end' ? -width : 0;
  const box = emptyBox();
  for (const s of [s0, s0 + width]) for (const t of [-0.75 * size, 0.2 * size]) grow(box, px + ux * s + vx * t, py + uy * s + vy * t);
  const a = px * ux + py * uy;
  return { kind: 'text', item, parent, box, ux, uy, a0: a + s0, a1: a + s0 + width, b: px * vx + py * vy, size, anchor: null };
}

/** The text of a drawing alone, in the order it is drawn. */
function readTexts(drawing: VectorDrawing): TextLeaf[] {
  const texts: TextLeaf[] = [];
  let groups = 0;
  const walk = (items: readonly VectorItem[], m: Matrix2D, parent: number) => {
    for (const item of items) {
      if (item.type !== 'group' && item.type !== 'text') continue;
      const t = item.transform ? multiplyMatrix2D(m, item.transform) : m;
      if (item.type === 'group') walk(item.items, t, ++groups);
      else texts.push(readText(item, t, parent));
    }
  };
  walk(drawing.items, IDENTITY_MATRIX, 0);
  return texts;
}

function readLeaves(drawing: VectorDrawing): Leaf[] {
  const leaves: Leaf[] = [];
  let groups = 0;
  const walk = (items: readonly VectorItem[], m: Matrix2D, parent: number) => {
    for (const item of items) {
      const t = item.transform ? multiplyMatrix2D(m, item.transform) : m;
      if (item.type === 'group') walk(item.items, t, ++groups);
      else if (item.type === 'path') leaves.push(readPath(item, t, parent));
      else if (item.type === 'text') leaves.push(readText(item, t, parent));
      else {
        const box = emptyBox();
        for (const x of [item.x, item.x + item.width]) for (const y of [item.y, item.y + item.height]) grow(box, ...applyMatrix2D(t, x, y));
        leaves.push({ kind: 'image', parent, box });
      }
    }
  };
  walk(drawing.items, IDENTITY_MATRIX, 0);
  return leaves;
}

/** Text drawn in several runs (kerning, superscripts) read as one line. */
function textLines(texts: TextLeaf[]): TextLeaf[][] {
  const sorted = texts.filter((t) => t.item.text.trim()).sort((p, q) => Math.round((p.ux - q.ux) * 1000) || p.a0 - q.a0);
  const lines: TextLeaf[][] = [];
  const open: TextLeaf[][] = [];
  const siblings = new Map<number, number>();
  for (const t of sorted) siblings.set(t.parent, (siblings.get(t.parent) ?? 0) + 1);
  for (const t of sorted) {
    const line = open.find((l) => {
      const last = l[l.length - 1];
      const em = Math.max(...l.map((r) => r.size), t.size);
      const end = Math.max(...l.map((r) => r.a1));
      // Runs of one label (its own small group) may sit a word apart; tick labels do not join.
      const word = (last.parent === t.parent && siblings.get(t.parent)! <= 8) || /^\s*[([]/.test(t.item.text) || Math.abs(last.size - t.size) > 0.1 * em;
      const apart = word ? 1.2 : 0.45;
      return (
        last.ux * t.ux + last.uy * t.uy > 0.999 &&
        l.some((r) => Math.abs(r.b - t.b) < 0.65 * em) &&
        t.a0 - end < apart * em &&
        t.a0 - end > -0.6 * em
      );
    });
    if (line) line.push(t);
    else {
      const next = [t];
      lines.push(next);
      open.push(next);
      if (open.length > 400) open.shift();
    }
  }
  return lines;
}

/** Union of the extents of large shapes along one axis. */
function bandsAlong(spans: Band[], lo: number, hi: number): Band[] {
  const size = hi - lo;
  const sorted = spans.filter(([a, b]) => b - a >= LARGE_SHARE * size).sort((p, q) => p[0] - q[0]);
  const out: Band[] = [];
  for (const [a, b] of sorted) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.005 * size) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out.map(([a, b]): Band => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b > a);
}

const bandAt = (bands: readonly Band[], v: number, tol = 0) => bands.find(([a, b]) => v >= a - tol && v <= b + tol);

function insideBands(a: Pick<Analysis, 'bandsX' | 'bandsY'>, box: Box, tol: number): boolean {
  const x = bandAt(a.bandsX, cx(box));
  const y = bandAt(a.bandsY, cy(box));
  return Boolean(x && y && box.x0 >= x[0] - tol && box.x1 <= x[1] + tol && box.y0 >= y[0] - tol && box.y1 <= y[1] + tol);
}

/** One line of writing: text, or letters turned into outlines. */
interface Line {
  box: Box;
  em: number;
  upright: boolean;
  /** Where it stands on the page (upright lines). */
  baseline: number;
  number: boolean;
  parts: Array<{ anchor: Anchor | null }>;
}

const textLine = (l: TextLeaf[]): Line => ({
  box: l.reduce((b, t) => join(b, t.box), emptyBox()),
  em: Math.max(...l.map((t) => t.size)),
  upright: l[0].ux > 0.999,
  baseline: l[0].b,
  number: !/\p{L}/u.test(l.map((t) => t.item.text).join('')),
  parts: l,
});

/**
 * Letters turned into outlines: small filled shapes of different forms, one after another. A
 * group holding nothing else is one label, at any angle.
 */
function glyphLines(leaves: readonly Leaf[], max: number): Line[] {
  const out: Line[] = [];
  const used = new Set<Piece>();
  const isGlyph = (leaf: Leaf): leaf is PathLeaf =>
    leaf.kind === 'path' && Boolean(leaf.item.fill) && !leaf.item.stroke && leaf.pieces.length > 0 && leaf.pieces.every((p) => !p.line && longSide(p.box) <= max);
  const form = (p: Piece, em: number) => `${p.ops}|${(bw(p.box) / em).toFixed(1)}|${(bh(p.box) / em).toFixed(1)}`;
  const gap = (a: Box, b: Box) => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1);
  const add = (run: Piece[]) => {
    const box = run.reduce((b, p) => join(b, p.box), emptyBox());
    const em = 1.3 * Math.max(...run.map((p) => longSide(p.box)));
    out.push({ box, em, upright: bw(box) >= bh(box), baseline: box.y1, number: false, parts: run });
    for (const p of run) used.add(p);
  };
  // Data must stay where it is, so shapes used as symbols never count as letters by themselves:
  // squares, triangles, diamonds and circles.
  const isMarker = (p: Piece) =>
    p.rect || /^ML{2,6}Z?$/.test(p.ops) || (/^M(C{2,8}|Q{4,16})L?Z?$/.test(p.ops) && Math.abs(bw(p.box) - bh(p.box)) <= 0.08 * longSide(p.box));
  const isLetter = (p: Piece) => !isMarker(p) && (/M.+M/.test(p.ops) || (/L/.test(p.ops) && /[CQ]/.test(p.ops)));

  const groups = new Map<number, Leaf[]>();
  for (const l of leaves) {
    const g = groups.get(l.parent);
    if (g) g.push(l);
    else groups.set(l.parent, [l]);
  }
  for (const [parent, members] of groups) {
    if (parent === 0 || members.length > 80 || !members.every(isGlyph)) continue;
    const pieces = (members as PathLeaf[]).flatMap((l) => l.pieces);
    if (pieces.length < 2 || pieces.length > 120 || pieces.every(isMarker)) continue;
    const em = Math.max(...pieces.map((p) => longSide(p.box)));
    const near = pieces.slice(1).filter((p, i) => gap(pieces[i].box, p.box) < 0.9 * em).length;
    const forms = new Set(pieces.map((p) => form(p, em))).size;
    if (near >= 0.75 * (pieces.length - 1) && (forms >= 2 || (pieces.length <= 4 && !pieces.some(isMarker)))) add(pieces);
  }

  // Without groups: side by side with a letter's spacing, no thicker than a line of text.
  let run: Piece[] = [];
  let box = emptyBox();
  let em = 0;
  const flush = () => {
    if (run.length >= 2 && new Set(run.map((p) => form(p, em))).size >= 2 && run.some(isLetter)) add(run);
    run = [];
    box = emptyBox();
    em = 0;
  };
  for (const leaf of leaves) {
    if (leaf.kind !== 'path') continue;
    const small = leaf.item.fill && !leaf.item.stroke;
    for (const piece of leaf.pieces) {
      if (!small || piece.line || longSide(piece.box) > max || used.has(piece)) {
        flush();
        continue;
      }
      if (run.length > 0) {
        const e = Math.max(em, longSide(piece.box));
        const d = gap(run[run.length - 1].box, piece.box);
        const all = join(box, piece.box);
        if (!(d < 0.55 * e && d > -0.35 * e) || Math.min(bw(all), bh(all)) > Math.min(max, 1.7 * e) || run.length > 400) flush();
      }
      run.push(piece);
      box = join(box, piece.box);
      em = Math.max(em, longSide(piece.box));
    }
  }
  flush();
  return out;
}

/** Long straight lines and sides ticks can sit on: axes, frames. */
interface Edges {
  across: Array<{ at: number; from: number; to: number }>;
  down: Array<{ at: number; from: number; to: number }>;
}

function longEdges(leaves: readonly Leaf[], viewW: number, viewH: number, tol: number): Edges {
  const across: Edges['across'] = [];
  const down: Edges['down'] = [];
  for (const leaf of leaves) {
    if (leaf.kind !== 'path') continue;
    for (const { corners } of leaf.pieces) {
      if (!corners || across.length > 4000) continue;
      for (let i = 1; i < corners.length; i++) {
        const [xa, ya] = corners[i - 1];
        const [xb, yb] = corners[i];
        if (Math.abs(ya - yb) <= tol && Math.abs(xa - xb) >= LARGE_SHARE * viewW) across.push({ at: (ya + yb) / 2, from: Math.min(xa, xb), to: Math.max(xa, xb) });
        else if (Math.abs(xa - xb) <= tol && Math.abs(ya - yb) >= LARGE_SHARE * viewH) down.push({ at: (xa + xb) / 2, from: Math.min(ya, yb), to: Math.max(ya, yb) });
      }
    }
  }
  return { across, down };
}

/** The point where a short upright or level line stands on an axis, or null when it does not. */
function tickFoot(p: Piece, edges: Edges, tol: number): [number, number] | null {
  const x = cx(p.box);
  const y = cy(p.box);
  const on = (l: Edges['across'][number], at: number, along: number) =>
    Math.abs(l.at - at) <= 2 * tol && along >= l.from - 2 * tol && along <= l.to + 2 * tol;
  if (bw(p.box) <= tol) {
    const end = [p.box.y0, p.box.y1].find((v) => edges.across.some((l) => on(l, v, x)));
    return end === undefined ? null : [x, end];
  }
  if (bh(p.box) <= tol) {
    const end = [p.box.x0, p.box.x1].find((v) => edges.down.some((l) => on(l, v, y)));
    return end === undefined ? null : [end, y];
  }
  return null;
}

/** Is there a plot in it: ticks on an axis, or a row or column of numbers? */
function hasAxes(leaves: readonly Leaf[], lines: readonly Line[], scale: number, viewW: number, viewH: number): boolean {
  const tol = 0.05 / scale;
  const edges = longEdges(leaves, viewW, viewH, tol);
  let ticks = 0;
  for (const leaf of leaves) {
    if (leaf.kind !== 'path') continue;
    for (const p of leaf.pieces) if (p.line && longSide(p.box) > 0 && longSide(p.box) <= TICK_MAX_MM / scale && tickFoot(p, edges, tol) && ++ticks >= 3) return true;
  }
  const numbers = lines.filter((l) => l.upright && l.number);
  return numbers.some((l) => {
    const same = (f: (o: Line) => number) => numbers.filter((o) => Math.abs(f(o) - f(l)) <= 0.15 * l.em).length >= 3;
    return same((o) => o.baseline) || same((o) => o.box.x1) || same((o) => cx(o.box)) || same((o) => o.box.x0);
  });
}

function markSymbols(a: Analysis, scale: number, viewW: number, viewH: number): void {
  const max = Math.min(SYMBOL_MAX_MM / scale, 0.2 * Math.max(viewW, viewH));
  const tickMax = TICK_MAX_MM / scale;
  const tol = 0.05 / scale;
  interface Shape {
    w: number;
    h: number;
    pieces: Piece[];
  }
  const byForm = new Map<string, Shape[]>();
  const rects: Piece[] = [];
  const edgeLines = longEdges(a.leaves, viewW, viewH, tol);
  for (const leaf of a.leaves) {
    if (leaf.kind !== 'path') continue;
    for (const p of leaf.pieces) {
      if (p.anchor) continue;
      if (p.rect) rects.push(p);
      const w = bw(p.box);
      const h = bh(p.box);
      const round = p.closed && !p.rect && !p.line && /[CQ]/.test(p.ops) && Math.abs(w - h) <= 0.08 * longSide(p.box);
      if (longSide(p.box) > (round ? BUBBLE_SHARE * max : max) || longSide(p.box) <= 0 || p.ops.length > 64) continue;
      const form = p.line ? `line${w <= tol ? 'v' : h <= tol ? 'h' : ''}` : `${p.closed ? 'c' : 'o'}${p.ops}`;
      let shapes = byForm.get(form);
      if (!shapes) byForm.set(form, (shapes = []));
      const same = (s: Shape) => Math.abs(s.w - w) <= Math.max(2 * tol, 0.06 * s.w) && Math.abs(s.h - h) <= Math.max(2 * tol, 0.06 * s.h);
      const shape = shapes.find(same);
      if (shape) shape.pieces.push(p);
      else if (shapes.length < 300) shapes.push({ w, h, pieces: [p] });
    }
  }

  // Bars share a width (or height) with bars of other heights, and heat-map cells touch.
  const q = (v: number) => Math.round(v / (3 * tol));
  const heights = new Map<number, Set<number>>();
  const widths = new Map<number, Set<number>>();
  const edges = new Set<string>();
  for (const r of rects) {
    const w = q(bw(r.box));
    const h = q(bh(r.box));
    if (!heights.has(w)) heights.set(w, new Set());
    heights.get(w)!.add(h);
    if (!widths.has(h)) widths.set(h, new Set());
    widths.get(h)!.add(w);
    edges.add(`x${q(r.box.x0)},${q(r.box.y0)}`);
  }
  const isBarOrCell = (p: Piece) => {
    const { x0, y0, x1, y1 } = p.box;
    const w = x1 - x0;
    const h = y1 - y0;
    if (Math.max(w, h) > 1.25 * Math.min(w, h)) return true;
    if ((heights.get(q(w))?.size ?? 0) > 1 || (widths.get(q(h))?.size ?? 0) > 1) return true;
    return edges.has(`x${q(x1)},${q(y0)}`) || edges.has(`x${q(x0)},${q(y1)}`) || edges.has(`x${q(x0 - w)},${q(y0)}`) || edges.has(`x${q(x0)},${q(y0 - h)}`);
  };

  // Short lines by where they end and where their middle is.
  const lineEnds = new Map<string, Piece[]>();
  const lineMiddles = new Map<string, Piece[]>();
  const at = (x: number, y: number) => `${q(x)},${q(y)}`;
  const put = (m: Map<string, Piece[]>, k: string, p: Piece) => {
    const l = m.get(k);
    if (l) l.push(p);
    else m.set(k, [p]);
  };
  for (const leaf of a.leaves) {
    if (leaf.kind !== 'path') continue;
    for (const p of leaf.pieces) {
      if (!p.line) continue;
      put(lineEnds, at(p.line[0], p.line[1]), p);
      put(lineEnds, at(p.line[2], p.line[3]), p);
      put(lineMiddles, at(cx(p.box), cy(p.box)), p);
    }
  }
  const around = (m: Map<string, Piece[]>, x: number, y: number) => {
    const out: Piece[] = [];
    for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) out.push(...(m.get(`${q(x) + dx},${q(y) + dy}`) ?? []));
    return out;
  };
  const isCapOrCross = (p: Piece, form: string) => {
    const x = cx(p.box);
    const y = cy(p.box);
    const upright = (o: Piece) => bw(o.box) <= tol && bh(o.box) > tol;
    const flat = (o: Piece) => bh(o.box) <= tol && bw(o.box) > tol;
    if (form === 'lineh' && around(lineEnds, x, y).some(upright)) return true;
    if (form === 'linev' && around(lineEnds, x, y).some(flat)) return true;
    const len = Math.hypot(bw(p.box), bh(p.box));
    const cos = (o: Piece) => Math.abs((p.line![2] - p.line![0]) * (o.line![2] - o.line![0]) + (p.line![3] - p.line![1]) * (o.line![3] - o.line![1])) / (len * len);
    return around(lineMiddles, x, y).some((o) => o !== p && Math.abs(Math.hypot(bw(o.box), bh(o.box)) - len) <= 0.1 * len && cos(o) < 0.9);
  };

  // Circles of many sizes (a bubble chart) are all kept or none: their sizes are data. Each is
  // at most a third larger than the one before, so a cell drawn round among ions is not one.
  const bubbles = (shapes: readonly Shape[]): Set<Shape> => {
    const rounds = shapes.filter((s) => Math.abs(s.w - s.h) <= 0.08 * Math.max(s.w, s.h)).sort((s, t) => s.w - t.w);
    const chain: Shape[] = [];
    for (const s of rounds) {
      if (chain.length > 0 && s.w > 1.35 * chain[chain.length - 1].w) {
        if (chain.length >= 3) break;
        chain.length = 0;
      }
      chain.push(s);
    }
    const count = chain.reduce((n, s) => n + s.pieces.length, 0);
    return new Set(chain.length >= 3 && count >= 5 && chain[0].w <= max ? chain : []);
  };

  for (const [form, shapes] of byForm) {
    const isLine = form.startsWith('line');
    const sized = !isLine && form[0] === 'c' && /[CQ]/.test(form) ? bubbles(shapes) : new Set<Shape>();
    for (const s of shapes) {
      if (!sized.has(s) && (Math.max(s.w, s.h) > max || s.pieces.length < (isLine || form[0] === 'o' ? 3 : 2))) continue;
      const ends = new Map<string, number>();
      const key = (x: number, y: number) => `${q(x)},${q(y)}`;
      if (isLine) for (const p of s.pieces) for (const k of [key(p.line![0], p.line![1]), key(p.line![2], p.line![3])]) ends.set(k, (ends.get(k) ?? 0) + 1);
      for (const p of s.pieces) {
        if (p.rect && isBarOrCell(p)) continue;
        let x = cx(p.box);
        let y = cy(p.box);
        if (p.line) {
          // Pieces of one longer line meet end to end; those scale with it.
          const [xa, ya, xb, yb] = p.line;
          if (ends.get(key(xa, ya))! > 1 || ends.get(key(xb, yb))! > 1) continue;
          let kept = false;
          if (longSide(p.box) <= tickMax) {
            const foot = tickFoot(p, edgeLines, tol);
            if (foot) [x, y] = foot;
            kept = foot !== null;
          }
          // Otherwise only the cap of an error bar and the strokes of a + or × marker.
          if (!kept && !isCapOrCross(p, form)) continue;
        }
        p.anchor = { kind: 'point', x, y };
      }
    }
  }
}

function analyse(drawing: VectorDrawing, keep: KeepDrawingSizes): Analysis {
  const vb = drawing.viewBox;
  const view: Box = { x0: vb.x, y0: vb.y, x1: vb.x + vb.width, y1: vb.y + vb.height };
  const leaves = readLeaves(drawing);
  const paths = leaves.filter((l): l is PathLeaf => l.kind === 'path');
  const texts = leaves.filter((l): l is TextLeaf => l.kind === 'text');
  const glyph = Math.min(GLYPH_MAX_MM / keep.scale, 0.2 * Math.max(vb.width, vb.height));
  const lines = [...textLines(texts).map(textLine), ...glyphLines(leaves, glyph)];
  const written = new Set<unknown>(lines.flatMap((l) => l.parts));

  // What stretches: plots, shapes and pictures, but not a background behind everything.
  const isBackground = (b: Box) => bw(b) >= 0.97 * vb.width && bh(b) >= 0.97 * vb.height;
  const spansX: Band[] = [];
  const spansY: Band[] = [];
  const addSpan = (b: Box) => {
    if (isBackground(b)) return;
    spansX.push([b.x0, b.x1]);
    spansY.push([b.y0, b.y1]);
  };
  for (const l of leaves) {
    if (l.kind === 'image') addSpan(l.box);
    else if (l.kind === 'path' && (l.item.fill || l.item.stroke)) for (const p of l.pieces) if (!written.has(p)) addSpan(p.box);
  }
  const all = spansX.length ? [Math.min(...minMax(spansX)), Math.max(...minMax(spansX)), Math.min(...minMax(spansY)), Math.max(...minMax(spansY))] : null;
  const whole = (lo: number, hi: number, a: number | undefined, b: number | undefined): Band[] =>
    a !== undefined && b !== undefined && b - a > 0.05 * (hi - lo) ? [[Math.max(lo, a), Math.min(hi, b)]] : [[lo, hi]];
  const plot = hasAxes(leaves, lines, keep.scale, vb.width, vb.height);
  let bandsX: Band[] = plot ? bandsAlong(spansX, view.x0, view.x1) : [[view.x0, view.x1]];
  let bandsY: Band[] = plot ? bandsAlong(spansY, view.y0, view.y1) : [[view.y0, view.y1]];
  if (bandsX.length === 0) bandsX = whole(view.x0, view.x1, all?.[0], all?.[1]);
  if (bandsY.length === 0) bandsY = whole(view.y0, view.y1, all?.[2], all?.[3]);
  const a: Analysis = { leaves, bandsX, bandsY };

  // Lines of text; inside a plot, lines under one another (a legend, a note) stay together.
  interface Block {
    lines: Line[];
    box: Box;
    em: number;
    legend: boolean;
  }
  const blocks: Block[] = [];
  for (const l of [...lines].sort((p, r) => p.box.y0 - r.box.y0)) {
    const { box, em } = l;
    const above =
      l.upright && !l.number && insideBands(a, box, 0.5 * em)
        ? blocks.find((b) => {
            const last = b.lines[b.lines.length - 1];
            const step = l.baseline - last.baseline;
            const overlap = Math.min(last.box.x1, box.x1) - Math.max(last.box.x0, box.x0);
            return last.upright && !last.number && Math.abs(b.em - em) < 0.25 * em && step > 0.5 * em && step < 1.8 * em && overlap > 0.5 * Math.min(bw(last.box), bw(box)) && insideBands(a, b.box, 0.5 * em);
          })
        : undefined;
    if (above) {
      above.lines.push(l);
      above.box = join(above.box, box);
    } else blocks.push({ lines: [l], box, em, legend: false });
  }

  // The sample line or symbol beside a legend's words goes with them.
  const loose: Piece[] = [];
  for (const p of paths) for (const piece of p.pieces) if (!written.has(piece) && (piece.line || piece.closed) && longSide(piece.box) > 0) loose.push(piece);
  const maxEm = Math.max(0, ...blocks.map((b) => b.em));
  const samples = loose.filter((p) => bh(p.box) <= 2.4 * maxEm && bw(p.box) <= 7 * maxEm).sort((p, r) => p.box.x1 - r.box.x1);
  const taken = new Map<Piece, Block>();
  const order = new Map(loose.map((p, i) => [p, i] as const));
  for (const b of blocks) {
    if (!b.lines.every((l) => l.upright)) continue;
    const found: Array<{ own: Piece[]; reach: Box }> = [];
    for (const { box } of b.lines) {
      const near = samples.filter(
        (p) =>
          !taken.has(p) &&
          Math.abs(cy(p.box) - cy(box)) < (bh(p.box) > 1.4 * b.em ? 0.3 : 0.6) * b.em &&
          bh(p.box) <= (p.line ? 2.4 : 1.4) * b.em &&
          p.box.x1 <= box.x0 + 0.2 * b.em &&
          p.box.x1 >= box.x0 - 5.1 * b.em,
      );
      // Only what reaches the words, and what sits on it (a symbol on its line).
      const touching = near.filter((p) => p.box.x1 >= box.x0 - 1.6 * b.em);
      if (touching.length === 0 || near.length > 12) continue;
      const reach = touching.reduce((r, p) => join(r, p.box), emptyBox());
      found.push({ own: near.filter((p) => p.box.x0 >= reach.x0 - 0.2 * b.em), reach });
    }
    if (found.length > 0) {
      const all = found.reduce((r, s) => join(r, s.reach), b.box);
      // A legend has its own box, drawn before what is in it, or samples in a column. A data
      // point that happens to be beside a word is neither, and stays where it is.
      const frame = loose.find((p) => {
        if (!p.closed || p.ops.length > 16 || taken.has(p) || !holds(p.box, all)) return false;
        const pad = Math.max(all.x0 - p.box.x0, p.box.x1 - all.x1, all.y0 - p.box.y0, p.box.y1 - all.y1);
        return pad <= 3.5 * b.em && !bandsX.some(([u, v]) => bw(p.box) >= 0.9 * (v - u));
      });
      const from = frame ? order.get(frame)! : -1;
      const real = found.map((s) => ({ ...s, own: s.own.filter((p) => order.get(p)! > from) })).filter((s) => s.own.length > 0);
      const column = real.length >= 2 && real.length === b.lines.length && real.every((s) => Math.abs(s.reach.x0 - real[0].reach.x0) < 0.3 * b.em && Math.abs(s.reach.x1 - real[0].reach.x1) < 0.3 * b.em);
      if (real.length > 0 && (frame || column)) {
        for (const s of real) for (const p of s.own) taken.set(p, b);
        if (frame) taken.set(frame, b);
        b.box = join(all, frame?.box ?? all);
        b.legend = insideBands(a, b.box, 0.5 * b.em);
      }
    }
    if (b.lines.length > 1 && insideBands(a, b.box, 0.5 * b.em)) b.legend = true;
  }
  const anchors = new Map<Block, Anchor>();
  for (const b of blocks) {
    const anchor: Anchor = { kind: 'block', x: cx(b.box), y: cy(b.box), box: b.box, em: b.em, legend: b.legend };
    anchors.set(b, anchor);
    for (const l of b.lines) for (const t of l.parts) t.anchor = anchor;
  }
  for (const [p, b] of taken) p.anchor = anchors.get(b)!;
  for (const t of texts) if (!t.anchor) t.anchor = { kind: 'point', x: cx(t.box), y: cy(t.box) };

  if (keep.symbols !== false) {
    markSymbols(a, keep.scale, vb.width, vb.height);
    // A name written beside a symbol (a labelled point, an ion) stays beside it.
    const symbols = paths.flatMap((l) => l.pieces.filter((p) => p.anchor?.kind === 'point' && !p.line));
    if (symbols.length <= 20000)
      for (const [b, anchor] of anchors) {
        if (b.legend || b.lines.length > 1 || b.lines[0].number || !b.lines[0].upright) continue;
        let gap = 0.8 * b.em;
        for (const { box } of symbols) {
          const g = Math.max(box.x0 - b.box.x1, b.box.x0 - box.x1, box.y0 - b.box.y1, b.box.y0 - box.y1);
          if (g > -0.3 * b.em && g < gap) {
            gap = g;
            anchor.by = { x: cx(box), y: cy(box) };
          }
        }
      }
  }
  // Small shapes in the margins (a single outlined digit) belong to the labels there.
  for (const p of paths)
    for (const piece of p.pieces)
      if (!piece.anchor && piece.closed && !piece.rect && longSide(piece.box) <= glyph && !(bandAt(bandsX, cx(piece.box)) && bandAt(bandsY, cy(piece.box))))
        piece.anchor = { kind: 'point', x: cx(piece.box), y: cy(piece.box) };
  return a;
}

function minMax(spans: readonly Band[]): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  for (const [a, b] of spans) {
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return [lo, hi];
}

const analyses = new WeakMap<VectorDrawing, Map<string, Analysis>>();

function analysisOf(drawing: VectorDrawing, keep: KeepDrawingSizes): Analysis {
  const key = `${keep.scale}|${keep.symbols !== false}`;
  let byKey = analyses.get(drawing);
  if (!byKey) analyses.set(drawing, (byKey = new Map()));
  let a = byKey.get(key);
  if (!a) {
    if (byKey.size > 4) byKey.clear();
    byKey.set(key, (a = analyse(drawing, keep)));
  }
  return a;
}

// ---------------------------------------------------------------------------
// Sizes
// ---------------------------------------------------------------------------

/** How much of the window stretches and how much keeps its size, in drawing units. */
export interface DrawingStretch {
  flexW: number;
  flexH: number;
  fixedW: number;
  fixedH: number;
}

export function drawingStretch(drawing: VectorDrawing, keep: KeepDrawingSizes, win: DrawingWindow): DrawingStretch {
  const a = analysisOf(drawing, keep);
  const part = (bands: readonly Band[], lo: number, size: number) => {
    const f = bands.reduce((s, [u, v]) => s + Math.max(0, Math.min(v, lo + size) - Math.max(u, lo)), 0);
    return f > 0.02 * size ? f : size;
  };
  const flexW = part(a.bandsX, win.x, win.w);
  const flexH = part(a.bandsY, win.y, win.h);
  return { flexW, flexH, fixedW: win.w - flexW, fixedH: win.h - flexH };
}

/**
 * How a drawing that keeps its sizes fills a box: `text` is the size of its text, lines and
 * symbols (mm per unit), `plotX` and `plotY` that of its plot each way (the same unless
 * `stretch`). `minW` and `minH` are the smallest box in which its text is still at `text`.
 */
export interface KeptDrawingFit {
  text: number;
  plotX: number;
  plotY: number;
  widthMm: number;
  heightMm: number;
  fixedW: number;
  fixedH: number;
  minW: number;
  minH: number;
}

export function keptDrawingFit(drawing: VectorDrawing, keep: KeepDrawingSizes, win: DrawingWindow, boxW: number, boxH: number, stretch = false): KeptDrawingFit | null {
  if (!(win.w > 0 && win.h > 0 && boxW > 0 && boxH > 0 && keep.scale > 0)) return null;
  const s = drawingStretch(drawing, keep, win);
  const text = keptTextScale(drawing, keep, win, boxW, boxH);
  let plotX = (boxW - text * s.fixedW) / s.flexW;
  let plotY = (boxH - text * s.fixedH) / s.flexH;
  if (!stretch) plotX = plotY = Math.min(plotX, plotY);
  return {
    text,
    plotX,
    plotY,
    widthMm: text * s.fixedW + plotX * s.flexW,
    heightMm: text * s.fixedH + plotY * s.flexH,
    fixedW: text * s.fixedW,
    fixedH: text * s.fixedH,
    minW: text * (s.fixedW + MIN_PLOT_SCALE * s.flexW),
    minH: text * (s.fixedH + MIN_PLOT_SCALE * s.flexH),
  };
}

/** Millimetres per unit at which text is drawn in a box: the kept size, or less when it is too small. */
export function keptTextScale(drawing: VectorDrawing, keep: KeepDrawingSizes, win: DrawingWindow, boxW: number, boxH: number): number {
  const s = drawingStretch(drawing, keep, win);
  return Math.min(keep.scale, boxW / (s.fixedW + MIN_PLOT_SCALE * s.flexW), boxH / (s.fixedH + MIN_PLOT_SCALE * s.flexH));
}

// ---------------------------------------------------------------------------
// Text sizes
// ---------------------------------------------------------------------------

/** Sizes this close are one size (rounding in the file). */
const SAME_SIZE = 0.015;

const lineEm = (l: readonly TextLeaf[]) => l.reduce((m, t) => Math.max(m, t.size), 0);
const lineChars = (l: readonly TextLeaf[]) => l.reduce((n, t) => n + t.item.text.trim().length, 0);

interface TextSizes {
  texts: TextLeaf[];
  lines: TextLeaf[][];
  /** Sizes in drawing units and the characters written at each, most characters first. */
  sizes: Array<{ size: number; chars: number }>;
}

const textSizes = new WeakMap<VectorDrawing, TextSizes>();

/**
 * The sizes a drawing is written in. A line counts at the size of its main text: a subscript,
 * a superscript or an exponent is part of its line, however many of them there are.
 */
function textSizesOf(drawing: VectorDrawing): TextSizes {
  let out = textSizes.get(drawing);
  if (out) return out;
  const texts = readTexts(drawing);
  const lines = textLines(texts);
  const count = new Map<number, number>();
  for (const l of lines) {
    const size = lineEm(l);
    if (size > 0) count.set(size, (count.get(size) ?? 0) + lineChars(l));
  }
  const sizes: Array<{ size: number; chars: number; most: number }> = [];
  for (const [size, chars] of [...count].sort((p, q) => p[0] - q[0])) {
    const last = sizes[sizes.length - 1];
    if (last && size <= last.size * (1 + SAME_SIZE)) {
      // The size of the group is the one most of it is written in.
      if (chars > last.most) Object.assign(last, { size, most: chars });
      last.chars += chars;
    } else sizes.push({ size, chars, most: chars });
  }
  out = { texts, lines, sizes: sizes.map(({ size, chars }) => ({ size, chars })).sort((p, q) => q.chars - p.chars || q.size - p.size) };
  textSizes.set(drawing, out);
  return out;
}

/**
 * Size (pt) of the drawing's main text at `scale` mm per unit, or null when it has none: the
 * size most of it is written in, its subscripts and superscripts counted with their lines.
 */
export function drawingTextSizePt(drawing: VectorDrawing, scale: number): number | null {
  const main = textSizesOf(drawing).sizes[0];
  return main ? (main.size / PT_TO_MM) * scale : null;
}

/** Every size (pt) the drawing's lines are written in at `scale` mm per unit, the main one first. */
export function drawingTextSizesPt(drawing: VectorDrawing, scale: number): Array<{ pt: number; chars: number }> {
  return textSizesOf(drawing).sizes.map(({ size, chars }) => ({ pt: (size / PT_TO_MM) * scale, chars }));
}

const oneSize = new WeakMap<VectorDrawing, VectorDrawing>();

/**
 * The drawing with all its writing at one size, that of its main text. A line is resized as a
 * whole about its middle, so its subscripts and superscripts stay in proportion and stay where
 * they are in it; lines under one another (a note, a legend) are resized together and stay
 * lined up. Shapes and lines are not touched. The drawing itself when nothing has to change.
 */
export function drawingWithOneTextSize(drawing: VectorDrawing): VectorDrawing {
  let out = oneSize.get(drawing);
  if (!out) oneSize.set(drawing, (out = evenText(drawing)));
  return out;
}

function evenText(drawing: VectorDrawing): VectorDrawing {
  const { texts, lines, sizes } = textSizesOf(drawing);
  const main = sizes[0]?.size;
  if (!main || sizes.length < 2) return drawing;

  // Lines of one size under one another are one piece of writing.
  const stacks: Line[][] = [];
  for (const l of lines.map(textLine).sort((p, q) => p.box.y0 - q.box.y0)) {
    const above = l.upright
      ? stacks.find((s) => {
          const last = s[s.length - 1];
          const step = l.baseline - last.baseline;
          const overlap = Math.min(last.box.x1, l.box.x1) - Math.max(last.box.x0, l.box.x0);
          return last.upright && Math.abs(last.em - l.em) <= SAME_SIZE * l.em && step > 0.5 * l.em && step < 1.8 * l.em && overlap > 0.5 * Math.min(bw(last.box), bw(l.box));
        })
      : undefined;
    if (above) above.push(l);
    else stacks.push([l]);
  }
  const resize = new Map<unknown, Matrix2D>();
  for (const s of stacks) {
    const k = main / s[0].em;
    if (!(s[0].em > 0) || Math.abs(k - 1) <= SAME_SIZE) continue;
    const box = s.reduce((b, l) => join(b, l.box), emptyBox());
    const about: Matrix2D = [k, 0, 0, k, cx(box) * (1 - k), cy(box) * (1 - k)];
    for (const l of s) for (const t of l.parts) resize.set(t, about);
  }
  if (resize.size === 0) return drawing;

  let next = 0;
  const walk = (items: readonly VectorItem[], m: Matrix2D): VectorItem[] =>
    items.map((item) => {
      const t = item.transform ? multiplyMatrix2D(m, item.transform) : m;
      if (item.type === 'group') return { ...item, items: walk(item.items, t) };
      if (item.type !== 'text') return item;
      const about = resize.get(texts[next++]);
      const back = about ? invertMatrix2D(m) : null;
      // Resized on the page: what is around it (a turned or scaled group) stays as it is.
      return about && back ? { ...item, transform: multiplyMatrix2D(back, multiplyMatrix2D(about, t)) } : item;
    });
  return { ...drawing, items: walk(drawing.items, IDENTITY_MATRIX) };
}

const inFont = new WeakMap<VectorDrawing, Map<string, VectorDrawing>>();

/** The families of a font list, as written. */
const families = (list: string | undefined) => (list ?? '').split(',').map((f) => f.trim().replace(/^["']|["']$/g, '')).filter(Boolean);

/**
 * Fonts the drawing's text is written in that are none of `family`'s (a list such as
 * "Arial, Helvetica, sans-serif"), by name as in the file.
 */
export function drawingOtherFonts(drawing: VectorDrawing, family: string): string[] {
  const own = new Set(families(family).map((f) => f.toLowerCase()));
  const found = new Map<string, string>();
  const walk = (items: readonly VectorItem[]) => {
    for (const item of items) {
      if (item.type === 'group') walk(item.items);
      else if (item.type === 'text' && item.text.trim()) {
        const first = families(item.fontFamily)[0];
        if (first && !own.has(first.toLowerCase())) found.set(first.toLowerCase(), first);
      }
    }
  };
  walk(drawing.items);
  return [...found.values()];
}

/** The drawing with all its text in one font. Sizes, weights and places stay. */
export function drawingInFont(drawing: VectorDrawing, family: string): VectorDrawing {
  let byFamily = inFont.get(drawing);
  if (!byFamily) inFont.set(drawing, (byFamily = new Map()));
  let out = byFamily.get(family);
  if (!out) {
    let changed = false;
    const walk = (items: readonly VectorItem[]): VectorItem[] =>
      items.map((item) => {
        if (item.type === 'group') return { ...item, items: walk(item.items) };
        if (item.type !== 'text' || item.fontFamily === family) return item;
        changed = true;
        return { ...item, fontFamily: family };
      });
    const items = walk(drawing.items);
    out = changed ? { ...drawing, items } : drawing;
    if (byFamily.size > 3) byFamily.clear();
    byFamily.set(family, out);
  }
  return out;
}

/** Piecewise map of one axis: drawing units → mm from the window's start. */
function axisMap(bands: readonly Band[], lo: number, size: number, plot: number, fixed: number): (v: number) => number {
  const flexible = bands.reduce((s, [u, v]) => s + Math.max(0, Math.min(v, lo + size) - Math.max(u, lo)), 0) > 0.02 * size;
  if (!flexible) return (v) => (v - lo) * plot;
  const at: number[] = [];
  const out: number[] = [];
  const slope: number[] = [];
  let pos = 0;
  let prev = bands[0][0];
  for (const [u, v] of bands) {
    pos += (u - prev) * fixed;
    at.push(u, v);
    out.push(pos, pos + (v - u) * plot);
    slope.push(plot, fixed);
    pos += (v - u) * plot;
    prev = v;
  }
  const raw = (v: number) => {
    if (v <= at[0]) return out[0] + (v - at[0]) * fixed;
    let i = at.length - 1;
    while (i > 0 && at[i] > v) i--;
    return out[i] + (v - at[i]) * slope[i];
  };
  const zero = raw(lo);
  return (v) => raw(v) - zero;
}

/**
 * The drawing at a new size, its text, lines and symbols at `keep.scale`. Keeps the plot's
 * proportions unless `stretch`. In a box too small for its labels everything shrinks.
 * The result is in millimetres with the window's corner at 0, 0.
 */
export function resizeDrawingKeepingSizes(
  drawing: VectorDrawing,
  keep: KeepDrawingSizes,
  win: DrawingWindow,
  boxW: number,
  boxH: number,
  stretch = false,
): { drawing: VectorDrawing; widthMm: number; heightMm: number; plotScale: number; textScale: number } | null {
  const fit = keptDrawingFit(drawing, keep, win, boxW, boxH, stretch);
  if (!fit) return null;
  const a = analysisOf(drawing, keep);
  const { text: own, plotX: gx, plotY: gy, widthMm, heightMm } = fit;
  const fx = axisMap(a.bandsX, win.x, win.w, gx, own);
  const fy = axisMap(a.bandsY, win.y, win.h, gy, own);

  const placed = new Map<Anchor, [number, number]>();
  /** Where the centre of a block goes along one axis. */
  const along = (f: (v: number) => number, bands: readonly Band[], lo: number, hi: number, em: number, legend: boolean, inside: boolean, by: number | undefined): number => {
    const mid = (lo + hi) / 2;
    const half = ((hi - lo) / 2) * own;
    const band = bandAt(bands, mid);
    if (!band) return f(mid);
    const [b0, b1] = band;
    const o0 = f(b0);
    const o1 = f(b1);
    if (inside) {
      if (2 * half >= o1 - o0) return (o0 + o1) / 2;
      if (legend) {
        const free = b1 - b0 - (hi - lo);
        const t = free > 1e-9 ? Math.max(0, Math.min(1, (lo - b0) / free)) : 0.5;
        return o0 + t * (o1 - o0 - 2 * half) + half;
      }
      const room = Math.min(0.5 * em * own, (o1 - o0) / 2 - half);
      const padLo = Math.max(0, Math.min((lo - b0) * own, room));
      const padHi = Math.max(0, Math.min((b1 - hi) * own, room));
      const at = by === undefined ? f(mid) : f(by) + (mid - by) * own;
      return Math.max(o0 + padLo + half, Math.min(o1 - padHi - half, at));
    }
    // A heading lined up with the plot's edge stays lined up.
    if (hi - lo > 3 * em && Math.abs(mid - (b0 + b1) / 2) > em) {
      if (Math.abs(lo - b0) < 0.5 * em) return o0 + (lo - b0) * own + half;
      if (Math.abs(hi - b1) < 0.5 * em) return o1 + (hi - b1) * own - half;
    }
    return f(mid);
  };
  const place = (n: Anchor): [number, number] => {
    let p = placed.get(n);
    if (!p) {
      const em = n.em ?? 0;
      const inside = n.box ? insideBands(a, n.box, 0.5 * em) : false;
      p = n.box
        ? [
            along(fx, a.bandsX, n.box.x0, n.box.x1, em, n.legend === true, inside, n.by?.x),
            along(fy, a.bandsY, n.box.y0, n.box.y1, em, n.legend === true, inside, n.by?.y),
          ]
        : [fx(n.x), fy(n.y)];
      if (n.box && holds({ x0: win.x, y0: win.y, x1: win.x + win.w, y1: win.y + win.h }, n.box)) {
        // A label that was on the drawing stays on it (an axis title longer than its axis).
        const onto = (v: number, size: number, whole: number) => (size * own >= whole ? v : Math.max((size * own) / 2, Math.min(whole - (size * own) / 2, v)));
        p = [onto(p[0], bw(n.box), widthMm), onto(p[1], bh(n.box), heightMm)];
      }
      placed.set(n, p);
    }
    return p;
  };
  const free = (x: number, y: number): [number, number] => [fx(x), fy(y)];
  const rigid = (n: Anchor) => {
    const [ox, oy] = place(n);
    return (x: number, y: number): [number, number] => [ox + (x - n.x) * own, oy + (y - n.y) * own];
  };
  /** The map of a box as one matrix (gradients, pictures). */
  const boxMatrix = (b: Box, f: (x: number, y: number) => [number, number]): Matrix2D => {
    const [x0, y0] = f(b.x0, b.y0);
    const [x1, y1] = f(b.x1, b.y1);
    const sx = bw(b) > 1e-9 ? (x1 - x0) / bw(b) : own;
    const sy = bh(b) > 1e-9 ? (y1 - y0) / bh(b) : own;
    return [sx, 0, 0, sy, x0 - b.x0 * sx, y0 - b.y0 * sy];
  };
  const paint = (p: VectorPaint | null | undefined, m: Matrix2D): VectorPaint | null | undefined =>
    !p || p.type === 'solid' ? p : { ...p, transform: multiplyMatrix2D(m, p.transform ?? IDENTITY_MATRIX) };

  let next = 0;
  const walk = (items: readonly VectorItem[], m: Matrix2D): VectorItem[] => {
    const out: VectorItem[] = [];
    for (const item of items) {
      const t = item.transform ? multiplyMatrix2D(m, item.transform) : m;
      if (item.type === 'group') {
        const first = next;
        const { transform: _t, clip, items: inner, ...rest } = item;
        void _t;
        const children = walk(inner, t);
        out.push({ ...rest, items: children, ...(clip ? { clip: mapClip(clip, t, first, next) } : {}) });
        continue;
      }
      const leaf = a.leaves[next++];
      if (item.type === 'path' && leaf.kind === 'path') {
        const { transform: _t, commands, stroke, fill, ...rest } = item;
        void _t;
        const mapped: PathCommand[] = commands.slice();
        for (const p of leaf.pieces) {
          const f = p.anchor ? rigid(p.anchor) : free;
          for (let i = p.from; i < p.to; i++) {
            mapped[i] = mapCommand(commands[i], (x, y) => {
              const [ux, uy] = applyMatrix2D(t, x, y);
              return f(ux, uy);
            });
          }
        }
        const one = leaf.pieces.length > 0 && leaf.pieces.every((p) => p.anchor === leaf.pieces[0].anchor) ? leaf.pieces[0].anchor : null;
        const pm = () => multiplyMatrix2D(boxMatrix(leaf.box, one ? rigid(one) : free), t);
        const k = matrixScale(t) * own;
        const st: VectorStroke | null | undefined = stroke
          ? {
              ...stroke,
              width: stroke.width * k,
              paint: stroke.paint.type === 'solid' ? stroke.paint : paint(stroke.paint, pm())!,
              ...(stroke.dash ? { dash: stroke.dash.map((d) => d * k) } : {}),
              ...(stroke.dashOffset ? { dashOffset: stroke.dashOffset * k } : {}),
            }
          : stroke;
        out.push({ ...rest, commands: mapped, ...(fill !== undefined ? { fill: fill && fill.type !== 'solid' ? paint(fill, pm()) : fill } : {}), ...(st !== undefined ? { stroke: st } : {}) });
      } else if (item.type === 'text' && leaf.kind === 'text') {
        const [ux, uy] = applyMatrix2D(t, item.x, item.y);
        const [x, y] = rigid(leaf.anchor!)(ux, uy);
        const l: Matrix2D = [t[0] * own, t[1] * own, t[2] * own, t[3] * own, 0, 0];
        const [px, py] = applyMatrix2D(l, item.x, item.y);
        out.push({ ...item, transform: [l[0], l[1], l[2], l[3], x - px, y - py] });
      } else if (item.type === 'image') {
        out.push({ ...item, transform: multiplyMatrix2D(boxMatrix(leaf.box, free), t) });
      }
    }
    return out;
  };
  const mapClip = (clip: VectorClip, m: Matrix2D, from: number, to: number): VectorClip => {
    const t = clip.transform ? multiplyMatrix2D(m, clip.transform) : m;
    const was = emptyBox();
    const is = emptyBox();
    const commands = clip.commands.map((c) =>
      mapCommand(c, (x, y) => {
        const [ux, uy] = applyMatrix2D(t, x, y);
        grow(was, ux, uy);
        const p = free(ux, uy);
        grow(is, p[0], p[1]);
        return p;
      }),
    );
    const rest = clip.fillRule ? { fillRule: clip.fillRule } : {};
    // A box drawn around words must still hold them when the plot is smaller.
    const isRect = /^ML{3,4}Z?$/.test(clip.commands.map((c) => c.op).join(''));
    if (!isRect) return { commands, ...rest };
    let wider = false;
    const tol = 0.02 * Math.max(vbSize, 1e-9);
    for (let i = from; i < to; i++) {
      const leaf = a.leaves[i];
      const n = leaf.kind === 'text' ? leaf.anchor : leaf.kind === 'path' && leaf.pieces[0]?.anchor?.kind === 'block' ? leaf.pieces[0].anchor : null;
      if (!n || !holds(was, leaf.box, tol)) continue;
      const f = rigid(n);
      const [x0, y0] = f(leaf.box.x0, leaf.box.y0);
      const [x1, y1] = f(leaf.box.x1, leaf.box.y1);
      const pad = 0.3 * (n.em ?? 0) * own;
      if (x0 < is.x0 || y0 < is.y0 || x1 > is.x1 || y1 > is.y1) {
        wider = true;
        grow(is, x0 - pad, y0 - pad);
        grow(is, x1 + pad, y1 + pad);
      }
    }
    if (!wider) return { commands, ...rest };
    return {
      commands: [
        { op: 'M', x: is.x0, y: is.y0 },
        { op: 'L', x: is.x1, y: is.y0 },
        { op: 'L', x: is.x1, y: is.y1 },
        { op: 'L', x: is.x0, y: is.y1 },
        { op: 'Z' },
      ],
      ...rest,
    };
  };
  const vbSize = Math.max(drawing.viewBox.width, drawing.viewBox.height);
  const items = walk(drawing.items, IDENTITY_MATRIX);
  return {
    drawing: {
      viewBox: { x: 0, y: 0, width: widthMm, height: heightMm },
      items,
      warnings: drawing.warnings,
      ...(drawing.rasterizedElements ? { rasterizedElements: drawing.rasterizedElements } : {}),
      ...(drawing.sourceApp ? { sourceApp: drawing.sourceApp } : {}),
    },
    widthMm,
    heightMm,
    plotScale: Math.min(gx, gy),
    textScale: own,
  };
}
