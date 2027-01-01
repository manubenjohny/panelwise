/**
 * The outline of everything a part draws: the edge of all it fills and all it strokes, as closed loops. A part
 * of one shape has its outline already; a molecule, an organelle or a piece of art is made of many shapes, and
 * a shadow or a glow needs the edge of the whole. It is found on a fine grid (a twelfth of a millimetre for a
 * part of the usual size), walked along the edge of the covered cells and then straightened, so it follows the
 * picture to about a tenth of a millimetre. Holes are kept: their loops run the other way round, so a fill by
 * winding leaves them open.
 */

import type { PathCommand, SceneNode, SceneStyle } from '../scene/types.js';
import { multiplyMatrix2D, type Matrix2D, type VectorDrawing, type VectorItem } from '../scene/vector.js';

const IDENTITY: Matrix2D = [1, 0, 0, 1, 0, 0];
/** The finest cell, mm, and the most cells along the longer side of a part. */
const FINEST = 0.08;
const MOST_CELLS = 1100;
/** The same for a picture that is shown for a moment only, while a part is dragged. */
const DRAFT_CELLS = 180;

/** One outline as it is drawn: its corners (x, y pairs), whether it closes, whether it is filled, and half the width of its line. */
interface Run {
  /** The shape it belongs to: the outlines of one shape are filled together, so that its holes stay holes. */
  shape: number;
  points: number[];
  closed: boolean;
  fill: boolean;
  evenOdd: boolean;
  half: number;
}

const scaleOf = (m: Matrix2D): number => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** The corners of a path, curves in short straight pieces. */
function runsOf(commands: readonly PathCommand[], m: Matrix2D, fill: boolean, evenOdd: boolean, half: number, out: Run[]): void {
  const shape = out.length ? out[out.length - 1].shape + 1 : 0;
  let run: number[] = [];
  let [x, y] = [0, 0];
  let closed = false;
  const add = (px: number, py: number): void => {
    run.push(m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]);
    [x, y] = [px, py];
  };
  const end = (): void => {
    if (run.length >= 4) out.push({ shape, points: run, closed, fill, evenOdd, half });
    run = [];
    closed = false;
  };
  for (const c of commands) {
    if (c.op === 'M') {
      end();
      add(c.x, c.y);
    } else if (c.op === 'L') add(c.x, c.y);
    else if (c.op === 'C') {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= 10; i++) {
        const t = i / 10;
        const u = 1 - t;
        add(u * u * u * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t * t * t * c.x, u * u * u * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t * t * t * c.y);
      }
    } else if (c.op === 'Q') {
      const [x0, y0] = [x, y];
      for (let i = 1; i <= 8; i++) {
        const t = i / 8;
        const u = 1 - t;
        add(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y);
      }
    } else {
      closed = true;
      end();
    }
  }
  end();
}

const painted = (color: string | undefined): boolean => color !== undefined && color !== 'none' && color !== 'transparent';
const circleRun = (cx: number, cy: number, r: number): number[] => {
  const points: number[] = [];
  for (let i = 0; i < 40; i++) points.push(cx + r * Math.cos((Math.PI * i) / 20), cy + r * Math.sin((Math.PI * i) / 20));
  return points;
};

/** What the items of a stored drawing cover. Text is left out: its letters have no outline here. */
function drawingRuns(items: readonly VectorItem[], m: Matrix2D, out: Run[]): void {
  for (const item of items) {
    const own = item.transform ? multiplyMatrix2D(m, item.transform) : m;
    if (item.type === 'group') drawingRuns(item.items, own, out);
    else if (item.type === 'path') {
      const stroke = item.stroke && item.stroke.width > 0 ? (item.stroke.width * scaleOf(own)) / 2 : 0;
      if (item.fill || stroke > 0) runsOf(item.commands, own, Boolean(item.fill), item.fillRule === 'evenodd', stroke, out);
    } else if (item.type === 'image') {
      const corners: [number, number][] = [[item.x, item.y], [item.x + item.width, item.y], [item.x + item.width, item.y + item.height], [item.x, item.y + item.height]];
      out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: corners.flatMap(([px, py]) => [own[0] * px + own[2] * py + own[4], own[1] * px + own[3] * py + own[5]]), closed: true, fill: true, evenOdd: false, half: 0 });
    }
  }
}

/** What scene nodes cover. */
function nodeRuns(nodes: readonly SceneNode[], dx: number, dy: number, out: Run[]): void {
  const move: Matrix2D = [1, 0, 0, 1, dx, dy];
  const look = (style: SceneStyle): { fill: boolean; half: number } => ({ fill: painted(style.fill), half: painted(style.stroke) && (style.strokeWidth ?? 0) > 0 ? style.strokeWidth! / 2 : 0 });
  for (const node of nodes) {
    switch (node.kind) {
      case 'group':
        nodeRuns(node.children, dx + (node.translateX ?? 0), dy + (node.translateY ?? 0), out);
        break;
      case 'path': {
        const { fill, half } = look(node);
        if (fill || half > 0) runsOf(node.commands, move, fill, (node as { fillRule?: string }).fillRule === 'evenodd', half, out);
        break;
      }
      case 'circle': {
        const { fill, half } = look(node);
        if (fill || half > 0) out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: circleRun(node.cx + dx, node.cy + dy, node.r), closed: true, fill, evenOdd: false, half });
        break;
      }
      case 'rect': {
        const { fill, half } = look(node);
        if (fill || half > 0) out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: [node.x + dx, node.y + dy, node.x + node.width + dx, node.y + dy, node.x + node.width + dx, node.y + node.height + dy, node.x + dx, node.y + node.height + dy], closed: true, fill, evenOdd: false, half });
        break;
      }
      case 'line': {
        const { half } = look(node);
        if (half > 0) out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: [node.x1 + dx, node.y1 + dy, node.x2 + dx, node.y2 + dy], closed: false, fill: false, evenOdd: false, half });
        break;
      }
      case 'polyline':
      case 'polygon': {
        const { fill, half } = look(node);
        const closed = node.kind === 'polygon';
        if ((closed && fill) || half > 0) out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: node.points.flatMap(([px, py]) => [px + dx, py + dy]), closed, fill: closed && fill, evenOdd: true, half });
        break;
      }
      case 'image':
        out.push({ shape: out.length ? out[out.length - 1].shape + 1 : 0, points: [node.x + dx, node.y + dy, node.x + node.width + dx, node.y + dy, node.x + node.width + dx, node.y + node.height + dy, node.x + dx, node.y + node.height + dy], closed: true, fill: true, evenOdd: false, half: 0 });
        break;
      case 'vector': {
        const box = node.drawing.viewBox;
        if (!(box.width > 0) || !(box.height > 0)) break;
        const [sx, sy] = [node.width / box.width, node.height / box.height];
        drawingRuns(node.drawing.items, [sx, 0, 0, sy, node.x + dx - box.x * sx, node.y + dy - box.y * sy], out);
        break;
      }
      default:
        break;
    }
  }
}

interface Grid {
  x: number;
  y: number;
  cell: number;
  cols: number;
  rows: number;
  cells: Uint8Array;
}

/** The inside of a set of loops, row by row: by winding, or one inside another cutting a hole. */
function fillRuns(grid: Grid, runs: readonly Run[], evenOdd: boolean): void {
  const hits: { x: number; turn: number }[] = [];
  let [top, bottom] = [Infinity, -Infinity];
  for (const r of runs) for (let i = 1; i < r.points.length; i += 2) [top, bottom] = [Math.min(top, r.points[i]), Math.max(bottom, r.points[i])];
  const from = Math.max(0, Math.floor((top - grid.y) / grid.cell));
  const to = Math.min(grid.rows - 1, Math.ceil((bottom - grid.y) / grid.cell));
  for (let row = from; row <= to; row++) {
    const y = grid.y + (row + 0.5) * grid.cell;
    hits.length = 0;
    for (const { points: p } of runs) {
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const [xa, ya, xb, yb] = [p[j], p[j + 1], p[i], p[i + 1]];
        if (ya > y !== yb > y) hits.push({ x: xa + ((y - ya) * (xb - xa)) / (yb - ya), turn: yb > ya ? 1 : -1 });
      }
    }
    if (hits.length < 2) continue;
    hits.sort((a, b) => a.x - b.x);
    let winding = 0;
    for (let k = 0; k + 1 < hits.length; k++) {
      winding += hits[k].turn;
      if (evenOdd ? (k & 1) !== 0 : winding === 0) continue;
      const first = Math.max(0, Math.ceil((hits[k].x - grid.x) / grid.cell - 0.5));
      const last = Math.min(grid.cols - 1, Math.floor((hits[k + 1].x - grid.x) / grid.cell - 0.5));
      for (let col = first; col <= last; col++) grid.cells[row * grid.cols + col] = 1;
    }
  }
}

/** A line of a width: every cell whose middle lies within half the width of it. */
function strokeRun(grid: Grid, run: Run): void {
  const half = Math.max(run.half, grid.cell * 0.55);
  const p = run.points;
  const count = p.length / 2;
  for (let i = run.closed ? 0 : 1; i < count; i++) {
    const j = (i + count - 1) % count;
    const [ax, ay, bx, by] = [p[2 * j], p[2 * j + 1], p[2 * i], p[2 * i + 1]];
    const [dx, dy] = [bx - ax, by - ay];
    const length2 = dx * dx + dy * dy;
    const r0 = Math.max(0, Math.floor((Math.min(ay, by) - half - grid.y) / grid.cell));
    const r1 = Math.min(grid.rows - 1, Math.ceil((Math.max(ay, by) + half - grid.y) / grid.cell));
    for (let row = r0; row <= r1; row++) {
      const y = grid.y + (row + 0.5) * grid.cell;
      // the stretch of this row that can lie within reach of the piece
      let [x0, x1] = [Math.min(ax, bx) - half, Math.max(ax, bx) + half];
      if (Math.abs(dy) > 1e-9) {
        const at = ax + ((y - ay) * dx) / dy;
        const reach = (half * Math.sqrt(length2)) / Math.abs(dy) + grid.cell;
        [x0, x1] = [Math.max(x0, at - reach), Math.min(x1, at + reach)];
      }
      const c0 = Math.max(0, Math.floor((x0 - grid.x) / grid.cell));
      const c1 = Math.min(grid.cols - 1, Math.ceil((x1 - grid.x) / grid.cell));
      for (let col = c0; col <= c1; col++) {
        const x = grid.x + (col + 0.5) * grid.cell;
        const t = length2 > 1e-18 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
        const [ex, ey] = [x - ax - t * dx, y - ay - t * dy];
        if (ex * ex + ey * ey <= half * half) grid.cells[row * grid.cols + col] = 1;
      }
    }
  }
}

/** The loops along the edge of the covered cells, in grid corners: around what is covered clockwise on the page, around a hole the other way. */
function edgeLoops(grid: Grid): number[][] {
  const { cols, rows, cells } = grid;
  const on = (c: number, r: number): boolean => c >= 0 && r >= 0 && c < cols && r < rows && cells[r * cols + c] === 1;
  const wide = cols + 1;
  // from each corner, the steps of the edge that leave it: 0 right, 1 down, 2 left, 3 up
  const leaving = new Map<number, number[]>();
  const add = (x: number, y: number, way: number): void => {
    const key = y * wide + x;
    const known = leaving.get(key);
    if (known) known.push(way);
    else leaving.set(key, [way]);
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (cells[r * cols + c] !== 1) continue;
      if (!on(c, r - 1)) add(c, r, 0);
      if (!on(c + 1, r)) add(c + 1, r, 1);
      if (!on(c, r + 1)) add(c + 1, r + 1, 2);
      if (!on(c - 1, r)) add(c, r + 1, 3);
    }
  }
  const STEP = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  const loops: number[][] = [];
  const most = 4 * (cols + 1) * (rows + 1);
  for (const [start, ways] of leaving) {
    while (ways.length > 0) {
      const loop: number[] = [];
      let [x, y] = [start % wide, Math.floor(start / wide)];
      const first = ways.pop()!;
      let way = first;
      let last = -1;
      for (let guard = 0; guard < most; guard++) {
        // a corner is kept only where the edge turns
        if (way !== last) loop.push(x, y);
        last = way;
        x += STEP[way][0];
        y += STEP[way][1];
        const key = y * wide + x;
        // where two covered cells meet at a corner only, the edge turns right and so keeps to its own cell
        const right = (way + 1) % 4;
        if (key === start && right === first) break;
        const next = leaving.get(key);
        if (!next || next.length === 0) break;
        let pick = next.indexOf(right);
        if (pick < 0) pick = next.indexOf(way);
        if (pick < 0) pick = next.indexOf((way + 3) % 4);
        if (pick < 0) break;
        way = next.splice(pick, 1)[0];
      }
      if (loop.length >= 8) loops.push(loop);
    }
  }
  return loops;
}

/** A loop with the corners left out that lie within `reach` of the line between their neighbors that stay. */
function straightened(loop: readonly number[], reach: number): number[] {
  const n = loop.length / 2;
  if (n < 5) return [...loop];
  // the two corners farthest apart: first the one farthest from the start, then the one farthest from that
  const far = (from: number): number => {
    let [best, at] = [-1, from];
    for (let i = 0; i < n; i++) {
      const d = (loop[2 * i] - loop[2 * from]) ** 2 + (loop[2 * i + 1] - loop[2 * from + 1]) ** 2;
      if (d > best) [best, at] = [d, i];
    }
    return at;
  };
  const a = far(0);
  const b = far(a);
  const keep = new Uint8Array(n);
  keep[a] = keep[b] = 1;
  const between = (from: number, to: number): void => {
    // the corners after `from` up to before `to`, going round
    const stack: [number, number][] = [[from, to]];
    while (stack.length) {
      const [i, j] = stack.pop()!;
      const steps = (j - i + n) % n;
      if (steps < 2) continue;
      const [ax, ay, bx, by] = [loop[2 * i], loop[2 * i + 1], loop[2 * j], loop[2 * j + 1]];
      const [dx, dy] = [bx - ax, by - ay];
      const length = Math.hypot(dx, dy);
      let [worst, at] = [-1, -1];
      for (let s = 1; s < steps; s++) {
        const k = (i + s) % n;
        const [px, py] = [loop[2 * k] - ax, loop[2 * k + 1] - ay];
        const d = length > 1e-12 ? Math.abs(px * dy - py * dx) / length : Math.hypot(px, py);
        if (d > worst) [worst, at] = [d, k];
      }
      if (worst > reach) {
        keep[at] = 1;
        stack.push([i, at], [at, j]);
      }
    }
  };
  between(a, b);
  between(b, a);
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(loop[2 * i], loop[2 * i + 1]);
  return out;
}

const area = (loop: readonly number[]): number => {
  let sum = 0;
  for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) sum += loop[j] * loop[i + 1] - loop[i] * loop[j + 1];
  return sum / 2;
};
const round3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The edge of what a list of outlines covers, as a path of closed loops. Empty when they cover nothing. */
function silhouetteOfRuns(runs: readonly Run[], mostCells = MOST_CELLS): PathCommand[] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of runs) {
    for (let i = 0; i < r.points.length; i += 2) {
      const [x, y] = [r.points[i], r.points[i + 1]];
      if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
      [x0, y0, x1, y1] = [Math.min(x0, x - r.half), Math.min(y0, y - r.half), Math.max(x1, x + r.half), Math.max(y1, y + r.half)];
    }
  }
  if (!(x1 > x0) || !(y1 > y0)) return [];
  const cell = Math.max(FINEST, Math.max(x1 - x0, y1 - y0) / mostCells);
  const grid: Grid = { x: x0 - 2 * cell, y: y0 - 2 * cell, cell, cols: Math.ceil((x1 - x0) / cell) + 4, rows: Math.ceil((y1 - y0) / cell) + 4, cells: new Uint8Array(0) };
  grid.cells = new Uint8Array(grid.cols * grid.rows);
  // the outlines of one shape are filled together, so that its holes stay holes
  for (let i = 0; i < runs.length; ) {
    let j = i + 1;
    while (j < runs.length && runs[j].shape === runs[i].shape) j++;
    if (runs[i].fill) fillRuns(grid, runs.slice(i, j), runs[i].evenOdd);
    i = j;
  }
  for (const run of runs) if (run.half > 0 || !run.fill) strokeRun(grid, run);
  const commands: PathCommand[] = [];
  for (const corners of edgeLoops(grid)) {
    const loop = straightened(corners, 0.75);
    if (loop.length < 6 || Math.abs(area(loop)) < 6) continue;
    for (let i = 0; i < loop.length; i += 2) commands.push({ op: i ? 'L' : 'M', x: round3(grid.x + loop[i] * cell), y: round3(grid.y + loop[i + 1] * cell) });
    commands.push({ op: 'Z' });
  }
  return commands;
}

/**
 * The edge of everything a list of scene nodes draws, as a path of closed loops in the same millimetres.
 * Text is left out. Empty when nothing is drawn. `draft`: on a coarser grid, for a step of a drag.
 */
export function silhouetteOfNodes(nodes: readonly SceneNode[], draft = false): PathCommand[] {
  const runs: Run[] = [];
  nodeRuns(nodes, 0, 0, runs);
  return silhouetteOfRuns(runs, draft ? DRAFT_CELLS : MOST_CELLS);
}

const known = new WeakMap<VectorDrawing, PathCommand[]>();
/** The edge of a stored drawing (the picture of a molecule, a piece of art), in the units of its own box, from the corner of that box. Kept for as long as the drawing lives. */
export function silhouetteOfDrawing(drawing: VectorDrawing): PathCommand[] {
  let made = known.get(drawing);
  if (!made) {
    const runs: Run[] = [];
    drawingRuns(drawing.items, [1, 0, 0, 1, -drawing.viewBox.x, -drawing.viewBox.y], runs);
    made = silhouetteOfRuns(runs);
    known.set(drawing, made);
  }
  return made;
}

/** A path moved by a distance. */
export function movedCommands(commands: readonly PathCommand[], dx: number, dy: number): PathCommand[] {
  return commands.map((c): PathCommand => {
    if (c.op === 'Z') return c;
    const at = { x: round3(c.x + dx), y: round3(c.y + dy) };
    if (c.op === 'C') return { op: 'C', x1: round3(c.x1 + dx), y1: round3(c.y1 + dy), x2: round3(c.x2 + dx), y2: round3(c.y2 + dy), ...at };
    if (c.op === 'Q') return { op: 'Q', x1: round3(c.x1 + dx), y1: round3(c.y1 + dy), ...at };
    return { op: c.op, ...at };
  });
}
