/**
 * The bodies of a structure drawing: filled shapes with an outline, inner lines and one flat shade.
 *
 * Every atom is stamped as a ball into a fine grid that keeps the nearest height and its owner. One number,
 * Detail in Å, is the size of the smallest feature that is kept:
 * - outline: a ball rolled around the atoms' shadow, a blur, and the level that keeps the area
 * - overlaps: each group has a smoothed height, and the nearest group owns a cell
 * - lines: the outline; between groups; where the height, after a ball has rolled over it, steps down; and at
 *   the fine end the rims of the atoms, thinned out by how deep the step is
 * - shade: one flat tone, light from the upper left: a rim along the lower right of the outline, under a
 *   nearer group, and along the far side of the inner lines
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorPathItem } from '../scene/vector.js';
import { darker, lighter, mixColors } from './draw-colors.js';
import { blurField, dropSpecks, insideCount, levelForArea, loopArea, NOTHING, NOTHING_BELOW, smoothHeight, squaredDistances, traceLoops } from './draw-grid.js';
import { addLoop, addPieces, curveTo, filledPath, fitLoop, moveTo, smoothLine, strokedPath, TOLERANCE, type Cover } from './draw-paths.js';
import type { StructureModel } from './model.js';
import { toPage, type PageFrame, type ScreenAtoms, type ScreenBounds } from './view.js';

/** Line weights in points. They are what they are on the page at every size of the drawing. */
export interface LineWeights {
  /** Around the whole molecule. */
  outline: number;
  /** Between two groups. */
  between: number;
  /** Inside a group. */
  inner: number;
}

/** Where the drawing sits: Å to mm, and the box around the atom centers of all chains. */
export interface DrawingPlace {
  frame: PageFrame;
  bounds: ScreenBounds;
}
export interface BodyGroup {
  /** Indices into `model.residues`, ascending. At least one. */
  residues: readonly number[];
  color: string;
  /** Å. */
  detail: number;
  /** 0 the full color, 1 a pale body for a fold layer drawn inside. */
  pale: number;
  /** Per atom of the model: 1 for an atom of these residues that is not part of this body (a cut-away). */
  skip?: Uint8Array;
}
export interface BodyLayer {
  /** Index of the group. */
  group: number;
  items: VectorPathItem[];
  /** The color the body was filled with. */
  fill: string;
}
export interface Bodies {
  /** The farthest group first. */
  layers: BodyLayer[];
  /** Whether a screen point (Å) at height w lies behind the body of another group. */
  hidden(group: number, u: number, v: number, w: number): boolean;
  /**
   * For what is drawn inside a group: where a group drawn earlier is in front of it. Groups drawn later cover
   * it by themselves. Null when nothing is in the way.
   */
  cover(group: number): Cover | null;
  /** Å². */
  silhouetteArea: number;
}

const RADIUS: { readonly [element: string]: number } = { C: 1.85, N: 1.65, O: 1.5, S: 1.9, SE: 1.9 };
const OTHER_RADIUS = 1.8;
/** Widths of the shade in mm on the page, and the direction away from the light. */
const SHADE = { rim: 1, inner: 0.8, x: 0.63, y: 0.777 };
/** Marks smaller than this on the page are left out, mm. */
const SMALLEST_MARK = 0.3;
const MOST_CELLS = 230_000;

/** What one value of Detail means. All sizes in Å. */
interface DetailSizes {
  detail: number;
  /** Outline: radius of the ball rolled around it, and the blur. */
  probe: number;
  blur: number;
  /** Height: radius of the ball rolled over it. */
  ball: number;
  /** A step in height larger than this gets a line. */
  step: number;
  /** Shorter lines are left out. */
  shortest: number;
  /** The fine end: rims inside a residue, and between residues, need at least this step in height. */
  atomStep: number;
  residueStep: number;
  /** Strength of the second tone for atoms other than carbon, 0 to 1. */
  tint: number;
  /** Holes and islands under this area are left out, Å². */
  smallest: number;
}
function sizesFor(detail: number): DetailSizes {
  const s = Math.max(0, detail - 1);
  return {
    detail,
    probe: 12 * (1 - Math.exp(-s / 24)),
    blur: 0.2 * s,
    ball: 0.5 * s,
    step: Math.max(0.9 + 0.3 * Math.min(s, 5), 0.12 * s),
    shortest: Math.max(2.4, 1.1 * detail),
    atomStep: detail <= 1.5 ? 0 : detail < 2.4 ? 6 * (detail - 1.5) : Infinity,
    residueStep: detail <= 2 ? 0 : 2.4 * (detail - 2),
    tint: Math.max(0, Math.min(1, (2.2 - detail) / 0.8)),
    smallest: Math.max(10, 0.35 * detail * detail),
  };
}

/** The grid of the whole drawing. Node (i, j) lies at (u0 + i · cell, v0 + j · cell) on the screen. */
interface Grid {
  /** Å per cell. */
  cell: number;
  u0: number;
  v0: number;
  w: number;
  h: number;
  /** The group that is seen, -1 for none. */
  owner: Int16Array;
  height: Float32Array;
  /** Node (0, 0) on the page, and mm per cell and per Å. */
  left: number;
  top: number;
  mmPerCell: number;
  scale: number;
}

/** Atoms as rows of 6 numbers: u, v, w, radius, 1 for anything but carbon, residue. A row is named by its first place. */
const ROW = 6;
const [U, V, W, R, TINTED, RESIDUE] = [0, 1, 2, 3, 4, 5];

/** One group on its own part of the grid. */
interface GroupGrid {
  sizes: DetailSizes;
  atoms: Float64Array;
  /** Where its part starts, and its size. */
  ox: number;
  oy: number;
  w: number;
  h: number;
  /** The atom (row) whose center is nearest the viewer: every atom is a whole flat disc over the ones behind. */
  disc: Int32Array;
  /** Roughly Å from its outline, positive inside. */
  edge: Float32Array;
  height: Float32Array;
}

function groupGrid(model: StructureModel, screen: ScreenAtoms, group: BodyGroup, grid: Grid, sizes: DetailSizes): GroupGrid {
  const dropped = group.skip;
  const { cell } = grid;
  const { element } = model.atoms;
  let count = 0;
  for (const r of group.residues) {
    const { atomStart, atomEnd } = model.residues[r];
    if (!dropped) count += atomEnd - atomStart;
    else for (let a = atomStart; a < atomEnd; a++) if (!dropped[a]) count++;
  }
  const atoms = new Float64Array(count * ROW);
  let q = 0;
  let sum = 0;
  let lowest = Infinity;
  let [ua, va, ub, vb] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of group.residues) {
    const { atomStart, atomEnd } = model.residues[r];
    for (let a = atomStart; a < atomEnd; a++) {
      if (dropped?.[a]) continue;
      const [u, v, w] = [screen.u[a], screen.v[a], screen.w[a]];
      atoms[q + U] = u;
      atoms[q + V] = v;
      atoms[q + W] = w;
      atoms[q + R] = RADIUS[element[a]] ?? OTHER_RADIUS;
      atoms[q + TINTED] = element[a] === 'C' ? 0 : 1;
      atoms[q + RESIDUE] = r;
      sum += w;
      lowest = Math.min(lowest, w);
      ua = Math.min(ua, u);
      ub = Math.max(ub, u);
      va = Math.min(va, v);
      vb = Math.max(vb, v);
      q += ROW;
    }
  }
  const pad = Math.max(sizes.probe, 1.8 * sizes.blur) + 3;
  const ox = Math.max(0, Math.floor((ua - pad - grid.u0) / cell));
  const oy = Math.max(0, Math.floor((va - pad - grid.v0) / cell));
  const w = Math.min(grid.w - 1, Math.ceil((ub + pad - grid.u0) / cell)) - ox + 1;
  const h = Math.min(grid.h - 1, Math.ceil((vb + pad - grid.v0) / cell)) - oy + 1;
  const n = w * h;

  // ---- the atoms' shadow with a soft edge, their height, and the discs
  const cover = new Float32Array(n);
  const Z = new Float32Array(n).fill(NOTHING);
  const disc = new Int32Array(n).fill(-1);
  for (let a = 0; a < atoms.length; a += ROW) {
    const cx = (atoms[a + U] - grid.u0) / cell - ox;
    const cy = (atoms[a + V] - grid.v0) / cell - oy;
    const rr = atoms[a + R] / cell;
    const r2 = rr * rr;
    const zc = atoms[a + W];
    const solid = (rr - 0.5) * (rr - 0.5);
    const j1 = Math.min(h - 1, Math.floor(cy + rr + 0.5));
    const i1 = Math.min(w - 1, Math.floor(cx + rr + 0.5));
    for (let j = Math.max(0, Math.ceil(cy - rr - 0.5)); j <= j1; j++)
      for (let i = Math.max(0, Math.ceil(cx - rr - 0.5)); i <= i1; i++) {
        const q2 = (i - cx) * (i - cx) + (j - cy) * (j - cy);
        const k = j * w + i;
        if (q2 <= solid) cover[k] = 1;
        else {
          const c = rr - Math.sqrt(q2) + 0.5;
          if (c <= 0) continue;
          if (c > cover[k]) cover[k] = c;
        }
        if (q2 < r2) {
          const z = zc + cell * Math.sqrt(r2 - q2);
          if (z > Z[k]) Z[k] = z;
          if (disc[k] < 0 || zc > atoms[disc[k] + W]) disc[k] = a;
        }
      }
  }

  // ---- the outline: the rolled ball, the blur, and the level that keeps the area
  let area = 0;
  for (let k = 0; k < n; k++) area += cover[k];
  const base = Float32Array.from(cover);
  const probe = sizes.probe / cell;
  if (probe >= 0.75) {
    const mask = new Uint8Array(n);
    for (let k = 0; k < n; k++) mask[k] = cover[k] >= 0.5 ? 1 : 0;
    const out = squaredDistances(mask, w, h);
    const r2 = probe * probe;
    for (let k = 0; k < n; k++) mask[k] = out[k] <= r2 ? 0 : 1; // now: outside the swollen shape
    const back = squaredDistances(mask, w, h);
    for (let j = 1; j < h - 1; j++)
      for (let i = 1; i < w - 1; i++) {
        const k = j * w + i;
        if (!(back[k] > r2)) continue;
        // well inside the closed shape: solid. On its rim the atoms' own soft edge stays
        if ((back[k - 1] > r2 && back[k + 1] > r2 && back[k - w] > r2 && back[k + w] > r2) || cover[k] === 0) base[k] = 1;
      }
  }
  const sigma = Math.hypot(sizes.blur / cell, 0.6);
  const B = blurField(base, w, h, sigma);
  const level = Math.max(0.2, Math.min(0.8, levelForArea(B, area)));
  dropSpecks(B, w, h, level, sizes.smallest / (cell * cell));
  const edge = new Float32Array(n);
  const toLength = 2.5 * sigma * cell;
  for (let k = 0; k < n; k++) edge[k] = (B[k] - level) * toLength;
  const shut = (k: number): void => {
    edge[k] = Math.min(edge[k], -1e-3);
  };
  for (let i = 0; i < w; i++) {
    shut(i);
    shut(n - w + i);
  }
  for (let j = 0; j < h; j++) {
    shut(j * w);
    shut(j * w + w - 1);
  }
  return { sizes, atoms, ox, oy, w, h, disc, edge, height: smoothHeight(Z, w, h, sigma, sum / count, lowest - 4) };
}

// ---- lines where the height steps down -----------------------------------------------------------------
interface EdgeChain {
  /** Corners of the lattice between the cells. */
  corners: number[];
  /** 1 or -1 when the far side is always on the same side of the line, else 0. */
  side: number;
}
/**
 * Joins lattice edges into lines. `down` and `across` hold 1 (the nearer cell is left of, or above, the edge)
 * or 2 (right, below) and are used up.
 */
function chainEdges(down: Uint8Array, across: Uint8Array, columns: number, rows: number): EdgeChain[] {
  const edgesAt = (c: number): number => (down[c] ? 1 : 0) + (c >= columns && down[c - columns] ? 1 : 0) + (across[c] ? 1 : 0) + (c % columns && across[c - 1] ? 1 : 0);
  const out: EdgeChain[] = [];
  const walk = (start: number): void => {
    const corners = [start];
    let c = start;
    let vote = 0; // which side the far cell is on, step by step
    for (;;) {
      if (down[c]) {
        vote += down[c] === 1 ? -1 : 1;
        down[c] = 0;
        c += columns;
      } else if (c >= columns && down[c - columns]) {
        vote += down[c - columns] === 1 ? 1 : -1;
        down[c - columns] = 0;
        c -= columns;
      } else if (across[c]) {
        vote += across[c] === 1 ? 1 : -1;
        across[c] = 0;
        c += 1;
      } else if (c % columns && across[c - 1]) {
        vote += across[c - 1] === 1 ? -1 : 1;
        across[c - 1] = 0;
        c -= 1;
      } else break;
      corners.push(c);
      if (edgesAt(c) !== 1) break; // an end, or a meeting of lines
    }
    if (corners.length > 1) out.push({ corners, side: Math.abs(vote) > 0.5 * (corners.length - 1) ? Math.sign(vote) : 0 });
  };
  const total = columns * rows;
  // from the ends and the meetings first, then what they left, then closed rings
  for (let c = 0; c < total; c++) {
    const edges = edgesAt(c);
    if (edges === 1 || edges > 2) for (let q = 0; q < edges; q++) walk(c);
  }
  for (let pass = 0; pass < 2; pass++) for (let c = 0; c < total; c++) if (edgesAt(c) === 1) walk(c);
  for (let c = 0; c < total; c++) while (edgesAt(c) > 0) walk(c);
  return out;
}

/** A line in cells of the whole grid. */
interface StepLine {
  points: number[];
  side: number;
  closed: boolean;
}
/** Lattice corners (`m` grid cells apart) as a smooth line. */
function easeStairs(corners: readonly number[], columns: number, m: number, ox: number, oy: number, passes: number): { points: number[]; length: number; closed: boolean } {
  const n0 = corners.length;
  const closed = corners[0] === corners[n0 - 1] && n0 > 4;
  const x = (c: number): number => ((c % columns) - 0.5) * m + ox;
  const y = (c: number): number => (((c / columns) | 0) - 0.5) * m + oy;
  let P: number[] = [];
  if (!closed) P.push(x(corners[0]), y(corners[0]));
  for (let i = 0; i + 1 < n0; i++) P.push((x(corners[i]) + x(corners[i + 1])) / 2, (y(corners[i]) + y(corners[i + 1])) / 2);
  if (!closed) P.push(x(corners[n0 - 1]), y(corners[n0 - 1]));
  const n = P.length / 2;
  for (let p = 0; p < passes; p++) {
    const Q = P.slice();
    for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
      const a = (i - 1 + n) % n;
      const b = (i + 1) % n;
      Q[2 * i] = (P[2 * a] + 2 * P[2 * i] + P[2 * b]) / 4;
      Q[2 * i + 1] = (P[2 * a + 1] + 2 * P[2 * i + 1] + P[2 * b + 1]) / 4;
    }
    P = Q;
  }
  if (closed) P.push(P[0], P[1]);
  let length = 0;
  for (let i = 2; i < P.length; i += 2) length += Math.hypot(P[i] - P[i - 2], P[i + 1] - P[i - 1]);
  return { points: P, length, closed };
}

/** Lines where the height steps down, after a ball has rolled over the atoms. `smallestMark` in Å. */
function stepLines(grid: Grid, part: GroupGrid, group: number, smallestMark: number): StepLine[] {
  const { cell, owner } = grid;
  const { sizes, atoms, ox, oy } = part;
  // a coarser grid, `m` cells to one, is enough for a large ball
  const m = Math.max(sizes.ball > 0.9 ? 2 : 1, Math.ceil(sizes.ball / (6 * cell)));
  const wide = cell * m;
  const w = Math.floor((part.w - 1) / m) + 1;
  const h = Math.floor((part.h - 1) / m) + 1;
  const n = w * h;
  const swollen = new Float32Array(n).fill(NOTHING);
  for (let a = 0; a < atoms.length; a += ROW) {
    const cx = ((atoms[a + U] - grid.u0) / cell - ox) / m;
    const cy = ((atoms[a + V] - grid.v0) / cell - oy) / m;
    const rr = (atoms[a + R] + sizes.ball) / wide;
    const r2 = rr * rr;
    const zc = atoms[a + W];
    const j1 = Math.min(h - 1, Math.floor(cy + rr));
    const i1 = Math.min(w - 1, Math.floor(cx + rr));
    for (let j = Math.max(0, Math.ceil(cy - rr)); j <= j1; j++)
      for (let i = Math.max(0, Math.ceil(cx - rr)); i <= i1; i++) {
        const q2 = (i - cx) * (i - cx) + (j - cy) * (j - cy);
        if (q2 >= r2) continue;
        const z = zc + wide * Math.sqrt(r2 - q2);
        const k = j * w + i;
        if (z > swollen[k]) swollen[k] = z;
      }
  }
  let Z = swollen;
  const rr = sizes.ball / wide;
  if (rr > 0.5) {
    const reach = Math.floor(rr);
    const shift: number[] = [];
    const drop: number[] = [];
    for (let dj = -reach; dj <= reach; dj++)
      for (let di = -reach; di <= reach; di++) {
        const q2 = di * di + dj * dj;
        if (q2 > rr * rr) continue;
        shift.push(di + dj * w);
        drop.push(wide * Math.sqrt(rr * rr - q2));
      }
    Z = new Float32Array(n).fill(NOTHING);
    for (let j = reach; j < h - reach; j++)
      for (let i = reach; i < w - reach; i++) {
        const k = j * w + i;
        if (swollen[k] < NOTHING_BELOW) continue;
        let low = Infinity;
        for (let q = 0; q < drop.length; q++) {
          const z = swollen[k + shift[q]] - drop[q];
          if (z < low) {
            low = z;
            if (low < NOTHING_BELOW) break;
          }
        }
        Z[k] = low < NOTHING_BELOW ? NOTHING : low;
      }
  }
  // the cells of this group that are seen in the finished picture
  const mine = new Uint8Array(n);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) mine[j * w + i] = Z[j * w + i] > NOTHING_BELOW && owner[(j * m + oy) * grid.w + i * m + ox] === group ? 1 : 0;

  // steps between neighboring cells, as edges of the lattice between the cells. Of a slope over several
  // cells only the steepest step counts
  const columns = w + 1;
  const down = new Uint8Array(columns * (h + 1));
  const across = new Uint8Array(columns * (h + 1));
  const limit = Math.max(sizes.step, 3 * wide);
  let any = false;
  const stepAt = (k: number, next: number, hasBefore: boolean, hasAfter: boolean): number => {
    const dz = Z[k] - Z[k + next];
    const size = Math.abs(dz);
    if (!(size > limit)) return 0;
    const before = hasBefore && mine[k - next] ? Z[k - next] - Z[k] : 0;
    const after = hasAfter && mine[k + 2 * next] ? Z[k + next] - Z[k + 2 * next] : 0;
    if ((before * dz > 0 && Math.abs(before) > size) || (after * dz > 0 && Math.abs(after) >= size)) return 0;
    any = true;
    return dz > 0 ? 1 : 2;
  };
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      if (!mine[k]) continue;
      if (i + 1 < w && mine[k + 1]) down[j * columns + i + 1] = stepAt(k, 1, i > 0, i + 2 < w);
      if (j + 1 < h && mine[k + w]) across[(j + 1) * columns + i] = stepAt(k, w, j > 0, j + 2 < h);
    }
  if (!any) return [];

  // smooth the stairs, drop short lines, and run the ends on to the edge of the body when it is near
  const ease = Math.max(1.2, (0.25 * sizes.detail) / wide);
  const passes = Math.min(40, Math.ceil(2 * ease * ease));
  const shortest = Math.max(sizes.shortest, 3 * smallestMark);
  const reach = (1.5 * sizes.blur + 2.5 * wide + 1) / cell;
  const runOn = (ex: number, ey: number, bx: number, by: number): [number, number] | null => {
    const length = Math.hypot(ex - bx, ey - by) || 1;
    const dx = (ex - bx) / length;
    const dy = (ey - by) / length;
    for (let s = 0.5; s <= reach; s += 0.5) {
      const x = Math.round(ex + dx * s);
      const y = Math.round(ey + dy * s);
      if (x < 0 || y < 0 || x >= grid.w || y >= grid.h || owner[y * grid.w + x] !== group) return [ex + dx * s, ey + dy * s];
    }
    return null;
  };
  const out: StepLine[] = [];
  for (const chain of chainEdges(down, across, columns, h + 1)) {
    const { points: P, length, closed } = easeStairs(chain.corners, columns, m, ox, oy, passes);
    if (length * cell < shortest) continue;
    const last = P.length / 2 - 1;
    let touches = closed;
    if (!closed && last > 2) {
      const k = Math.min(last, 3);
      const start = runOn(P[0], P[1], P[2 * k], P[2 * k + 1]);
      const end = runOn(P[2 * last], P[2 * last + 1], P[2 * (last - k)], P[2 * (last - k) + 1]);
      if (start) P.unshift(start[0], start[1]);
      if (end) P.push(end[0], end[1]);
      touches = !!(start || end);
    }
    // a short line that meets nothing reads as a scratch
    if (!touches && length * cell < 2 * shortest) continue;
    out.push({ points: P, side: chain.side, closed });
  }
  return out;
}

/** Shade along the far side of the step lines, in cells: positive inside. Widest in the middle, nothing at the ends. */
function shadeBands(lines: readonly StepLine[], part: GroupGrid, wide: number): Float32Array {
  const { w, h, ox, oy } = part;
  const T = new Float32Array(w * h).fill(-1);
  const D = new Float32Array(w * h);
  const value = new Float32Array(w * h);
  const mark = new Int32Array(w * h);
  const reach = Math.ceil(wide + 2);
  let id = 0;
  for (const { points: P, side, closed } of lines) {
    if (!side) continue;
    id++;
    const n = P.length / 2;
    const along = [0];
    const touched: number[] = [];
    for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(P[2 * i] - P[2 * i - 2], P[2 * i + 1] - P[2 * i - 1]));
    const length = along[n - 1];
    const ramp = Math.min(length / 2, 4 * wide);
    const top = Math.min(wide, length / 6);
    // the direction of the line over a few points tells how far each place faces away from the light
    const away = Array.from({ length: n }, (_, i) => {
      const a = Math.max(0, i - 4);
      const b = Math.min(n - 1, i + 4);
      const dx = P[2 * b] - P[2 * a];
      const dy = P[2 * b + 1] - P[2 * a + 1];
      const m = Math.hypot(dx, dy) || 1;
      return Math.max(0, Math.min(1, 0.55 + 0.6 * ((side * (-dy * SHADE.x + dx * SHADE.y)) / m)));
    });
    for (let i = 0; i + 1 < n; i++) {
      const ax = P[2 * i] - ox;
      const ay = P[2 * i + 1] - oy;
      const dx = P[2 * i + 2] - ox - ax;
      const dy = P[2 * i + 3] - oy - ay;
      const m2 = dx * dx + dy * dy || 1;
      const y1 = Math.min(h - 2, Math.ceil(Math.max(ay, ay + dy) + reach));
      const x1 = Math.min(w - 2, Math.ceil(Math.max(ax, ax + dx) + reach));
      for (let y = Math.max(1, Math.floor(Math.min(ay, ay + dy) - reach)); y <= y1; y++)
        for (let x = Math.max(1, Math.floor(Math.min(ax, ax + dx) - reach)); x <= x1; x++) {
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / m2));
          const ex = x - ax - t * dx;
          const ey = y - ay - t * dy;
          const d = Math.hypot(ex, ey);
          const k = y * w + x;
          if (mark[k] === id) {
            if (D[k] <= d) continue;
          } else {
            mark[k] = id;
            touched.push(k);
          }
          const s = along[i] + t * Math.sqrt(m2);
          const e = closed ? 1 : Math.min(1, s / ramp, (length - s) / ramp);
          const width = top * Math.sin((Math.PI / 2) * Math.max(0, e)) * (away[i] * (1 - t) + away[i + 1] * t);
          D[k] = d;
          value[k] = Math.min(width - d, d * Math.sign(ex * -dy + ey * dx) * side);
        }
    }
    for (const k of touched) if (value[k] > T[k]) T[k] = value[k];
  }
  return T;
}

// ---- the fine end: atoms as flat discs -----------------------------------------------------------------
/** Visible patches of a disc smaller than `minCells` go to the neighbor they touch most: too small to print. */
function dropSlivers(discs: Int32Array, w: number, h: number, minCells: number): void {
  const n = w * h;
  const seen = new Uint8Array(n);
  const list = new Int32Array(n);
  for (let first = 0; first < n; first++) {
    if (seen[first] || discs[first] < 0) continue;
    const a = discs[first];
    const near = new Map<number, number>();
    let head = 0;
    let tail = 0;
    list[tail++] = first;
    seen[first] = 1;
    const look = (q: number): void => {
      const b = discs[q];
      if (b !== a) {
        if (tail < minCells && b >= 0) near.set(b, (near.get(b) ?? 0) + 1);
      } else if (!seen[q]) {
        seen[q] = 1;
        list[tail++] = q;
      }
    };
    while (head < tail) {
      const k = list[head++];
      const i = k % w;
      if (i > 0) look(k - 1);
      if (i < w - 1) look(k + 1);
      if (k >= w) look(k - w);
      if (k + w < n) look(k + w);
    }
    if (tail >= minCells || !near.size) continue;
    let best = -1;
    let most = 0;
    for (const [b, c] of near)
      if (c > most) {
        most = c;
        best = b;
      }
    for (let q = 0; q < tail; q++) discs[list[q]] = best;
  }
}

/**
 * Rims of the discs where they lie over a deeper disc. Going coarser, the rims inside a residue go first,
 * those with the smallest step in height before the others, then the rims between residues in the same way.
 * Cells marked in `skip` get no rim.
 */
function atomRims(model: StructureModel, grid: Grid, part: GroupGrid, group: number, skip: Uint8Array | null): { arcs: PathCommand[]; discs: Int32Array } {
  const { cell, scale } = grid;
  const { sizes, atoms, ox, oy, w, h } = part;
  const discs = Int32Array.from(part.disc);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (grid.owner[(j + oy) * grid.w + i + ox] !== group) discs[j * w + i] = -1;
  // no patch of a disc under 0.9 Å², a twelfth of an atom
  const shortest = Math.max(SMALLEST_MARK, (0.6 + 0.9 * Math.max(0, sizes.detail - 2.4)) * scale);
  dropSlivers(discs, w, h, Math.ceil(Math.max((SMALLEST_MARK / scale) ** 2, 0.9) / (cell * cell)));

  /** Every edge between two discs; `below` when b is under a on the page, else to its right. */
  const eachEdge = (use: (a: number, b: number, i: number, j: number, below: boolean) => void): void => {
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const k = j * w + i;
        const a = discs[k];
        if (a < 0) continue;
        if (i + 1 < w && discs[k + 1] >= 0 && discs[k + 1] !== a) use(a, discs[k + 1], i, j, false);
        if (j + 1 < h && discs[k + w] >= 0 && discs[k + w] !== a) use(a, discs[k + w], i, j, true);
      }
  };
  const stepOf = (a: number, b: number): number => Math.abs(atoms[a + W] - atoms[b + W]);
  const pairKey = (a: number, b: number): number => {
    const [p, q] = [atoms[a + RESIDUE], atoms[b + RESIDUE]];
    return Math.min(p, q) * model.residues.length + Math.max(p, q);
  };
  // two residues are parted, or not, along their whole border: by the mean step
  const pairs = new Map<number, { sum: number; count: number }>();
  if (sizes.residueStep > 0)
    eachEdge((a, b) => {
      if (atoms[a + RESIDUE] === atoms[b + RESIDUE]) return;
      const key = pairKey(a, b);
      let p = pairs.get(key);
      if (!p) pairs.set(key, (p = { sum: 0, count: 0 }));
      p.sum += stepOf(a, b);
      p.count++;
    });
  const keep = (a: number, b: number): boolean => {
    if (atoms[a + RESIDUE] === atoms[b + RESIDUE]) return stepOf(a, b) >= sizes.atomStep;
    const p = pairs.get(pairKey(a, b));
    return !p || p.sum / p.count >= sizes.residueStep;
  };

  // exact arcs: every edge lies on the rim of the nearer disc, at an angle
  const rims = new Map<number, number[]>();
  eachEdge((a, b, i, j, below) => {
    if (!keep(a, b) || (skip && skip[j * w + i])) return;
    const near = atoms[a + W] >= atoms[b + W] ? a : b;
    const dx = i + (below ? 0 : 0.5) - ((atoms[near + U] - grid.u0) / cell - ox);
    const dy = j + (below ? 0.5 : 0) - ((atoms[near + V] - grid.v0) / cell - oy);
    if (Math.abs(Math.hypot(dx, dy) - atoms[near + R] / cell) > 1.6) return;
    const angle = Math.atan2(dy, dx);
    const list = rims.get(near);
    if (list) list.push(angle);
    else rims.set(near, [angle]);
  });
  const TURN = 2 * Math.PI;
  const arcs: PathCommand[] = [];
  for (const [a, angles] of rims) {
    angles.sort((p, q) => p - q);
    const m = angles.length;
    const r = atoms[a + R];
    const radius = r * scale;
    const x = grid.left + ((atoms[a + U] - grid.u0) / cell) * grid.mmPerCell;
    const y = grid.top + ((atoms[a + V] - grid.v0) / cell) * grid.mmPerCell;
    const gap = (2.1 * cell) / r;
    let first = 0;
    for (let i = 0; i < m; i++)
      if ((i ? angles[i] - angles[i - 1] : angles[0] + TURN - angles[m - 1]) > gap) {
        first = i;
        break;
      }
    for (let c = 0; c < m; ) {
      let e = c;
      let sweep = 0;
      while (e + 1 < m) {
        const d = (angles[(first + e + 1) % m] - angles[(first + e) % m] + TURN) % TURN;
        if (d > gap) break;
        sweep += d;
        e++;
      }
      const more = (0.4 * cell) / r;
      const start = angles[(first + c) % m] - more;
      sweep = Math.min(TURN, sweep + 2 * more);
      if (sweep * radius >= shortest) {
        const count = Math.max(1, Math.ceil(sweep / 1.9));
        const step = sweep / count;
        const k = (4 / 3) * Math.tan(step / 4) * radius;
        arcs.push(moveTo(x + radius * Math.cos(start), y + radius * Math.sin(start)));
        for (let p = 0; p < count; p++) {
          const from = start + p * step;
          const to = from + step;
          const [xa, ya] = [x + radius * Math.cos(from), y + radius * Math.sin(from)];
          const [xb, yb] = [x + radius * Math.cos(to), y + radius * Math.sin(to)];
          arcs.push(curveTo(xa - k * Math.sin(from), ya + k * Math.cos(from), xb + k * Math.sin(to), yb - k * Math.cos(to), xb, yb));
        }
      }
      c = e + 1;
    }
  }
  return { arcs, discs };
}

type FieldValue = (k: number, i: number, j: number) => number;
/** Positive inside the discs of atoms other than carbon; crosses zero exactly on the rim of the nearer disc. */
function tintField(discs: Int32Array, part: GroupGrid, grid: Grid): FieldValue {
  const { atoms, ox, oy, w } = part;
  const { cell } = grid;
  return (k, i, j) => {
    const a = discs[k];
    if (a < 0) return -1;
    const tinted = atoms[a + TINTED];
    let value = 1;
    for (const p of [k - 1, k + 1, k - w, k + w]) {
      const b = discs[p];
      if (b < 0 || atoms[b + TINTED] === tinted) continue;
      const near = atoms[a + W] >= atoms[b + W] ? a : b;
      const d = Math.hypot((atoms[near + U] - grid.u0) / cell - ox - i, (atoms[near + V] - grid.v0) / cell - oy - j) - atoms[near + R] / cell;
      value = Math.min(value, Math.max(0.03, Math.abs(d)));
    }
    return tinted ? value : -value;
  };
}

// ---- the drawing ---------------------------------------------------------------------------------------
/** A field of a group between its nodes; x and y in cells of the whole grid. -1 outside. */
function valueAt(field: Float32Array, part: GroupGrid, x: number, y: number): number {
  const { w, h } = part;
  x -= part.ox;
  y -= part.oy;
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) return -1;
  const i = x | 0;
  const j = y | 0;
  const fx = x - i;
  const fy = y - j;
  const k = j * w + i;
  return (field[k] * (1 - fx) + field[k + 1] * fx) * (1 - fy) + (field[k + w] * (1 - fx) + field[k + w + 1] * fx) * fy;
}

export function drawBodies(model: StructureModel, screen: ScreenAtoms, place: DrawingPlace, groups: readonly BodyGroup[], weights: LineWeights): Bodies {
  const { frame, bounds } = place;
  const { scale } = frame;
  const sizes = groups.map((g) => sizesFor(g.detail));
  const pad = Math.max(...sizes.map((s) => Math.max(s.probe, 1.8 * s.blur))) + 3.5;
  const wide = bounds.u1 - bounds.u0 + 2 * pad;
  const high = bounds.v1 - bounds.v0 + 2 * pad;
  // 0.1 mm on the page, within 0.2 to 0.8 Å, and coarser when that would be too many cells
  let cell = Math.min(0.8, Math.max(0.2, 0.1 / scale));
  if ((wide * high) / (cell * cell) > MOST_CELLS) cell = Math.sqrt((wide * high) / MOST_CELLS);
  const [u0, v0] = [bounds.u0 - pad, bounds.v0 - pad];
  const [w, h] = [Math.ceil(wide / cell) + 2, Math.ceil(high / cell) + 2];
  const [left, top] = toPage(frame, u0, v0);
  const mmPerCell = cell * scale;
  const grid: Grid = { cell, u0, v0, w, h, owner: new Int16Array(w * h).fill(-1), height: new Float32Array(w * h).fill(NOTHING), left, top, mmPerCell, scale };
  const parts = groups.map((g, gi) => groupGrid(model, screen, g, grid, sizes[gi]));

  // ---- who is in front, cell by cell
  parts.forEach((p, gi) => {
    for (let j = 0; j < p.h; j++)
      for (let i = 0; i < p.w; i++) {
        const k = j * p.w + i;
        const K = (j + p.oy) * w + i + p.ox;
        if (p.edge[k] > 0 && p.height[k] > grid.height[K]) {
          grid.height[K] = p.height[k];
          grid.owner[K] = gi;
        }
      }
  });
  // the group whose seen part lies farthest back is drawn first
  let cells = 0;
  const order = parts
    .map((p, gi) => {
      let sum = 0;
      let count = 0;
      for (let j = 0; j < p.h; j++)
        for (let i = 0; i < p.w; i++)
          if (grid.owner[(j + p.oy) * w + i + p.ox] === gi) {
            sum += p.height[j * p.w + i];
            count++;
          }
      cells += count;
      return { gi, depth: count ? sum / count : NOTHING };
    })
    .sort((p, q) => p.depth - q.depth)
    .map((o) => o.gi);
  const rank: number[] = [];
  order.forEach((gi, r) => (rank[gi] = r));

  /** Lowers a field of group gi where another group (one that `use` accepts) is in front. */
  const cutBehind = (field: Float32Array, gi: number, use: (other: number) => boolean): void => {
    const p = parts[gi];
    parts.forEach((o, gj) => {
      if (gj === gi || !use(gj)) return;
      const [i0, i1] = [Math.max(p.ox, o.ox), Math.min(p.ox + p.w, o.ox + o.w)];
      const [j0, j1] = [Math.max(p.oy, o.oy), Math.min(p.oy + p.h, o.oy + o.h)];
      for (let J = j0; J < j1; J++)
        for (let I = i0; I < i1; I++) {
          const k = (J - p.oy) * p.w + I - p.ox;
          const ko = (J - o.oy) * o.w + I - o.ox;
          const t = Math.max(-o.edge[ko], p.height[k] - o.height[ko]);
          if (t < field[k]) field[k] = t;
        }
    });
  };
  // the part of each group that is seen: inside its own outline and in front of the others there
  const seen = parts.map((p, gi) => {
    const F = Float32Array.from(p.edge);
    cutBehind(F, gi, () => true);
    return F;
  });

  const toMm = (xs: readonly number[], ys: readonly number[], p: GroupGrid): Float64Array => {
    const P = new Float64Array(2 * xs.length);
    for (let i = 0; i < xs.length; i++) {
      P[2 * i] = left + (xs[i] + p.ox) * mmPerCell;
      P[2 * i + 1] = top + (ys[i] + p.oy) * mmPerCell;
    }
    return P;
  };

  /** Everything of one group but its line against other groups. */
  const drawGroup = (gi: number): { layer: BodyLayer; ink: string; between: Map<number, PathCommand[]> } => {
    const p = parts[gi];
    const { color, pale } = groups[gi];
    const F = seen[gi];
    const n = p.w * p.h;

    // ---- the shape, and its edge sorted by what lies on the other side (-1: nothing)
    const shape: PathCommand[] = [];
    const outline: PathCommand[] = [];
    const between = new Map<number, PathCommand[]>();
    const edgeTo = (kind: number): PathCommand[] => {
      if (kind < 0) return outline;
      const list = between.get(kind) ?? [];
      between.set(kind, list);
      return list;
    };
    for (const loop of traceLoops(F, p.w, p.h)) {
      const kinds = loop.outside.map((k) => grid.owner[(((k / p.w) | 0) + p.oy) * w + (k % p.w) + p.ox]);
      // single points of another kind are noise
      for (let i = 0, m = kinds.length; i < m; i++) if (kinds[i] !== kinds[(i + 1) % m] && kinds[(i + 1) % m] !== kinds[(i + 2) % m]) kinds[(i + 1) % m] = kinds[i];
      const fit = fitLoop(toMm(loop.xs, loop.ys, p), TOLERANCE, kinds);
      if (!fit) continue;
      addLoop(shape, fit, TOLERANCE);
      const kind = fit.kinds;
      const m = kind.length;
      if (kind.every((k) => k === kind[0])) {
        addLoop(edgeTo(kind[0]), fit, TOLERANCE);
        continue;
      }
      let first = 0;
      while (kind[first] === kind[(first + m - 1) % m]) first++;
      for (let c = 0; c < m; ) {
        const target = edgeTo(kind[(first + c) % m]);
        const start = 8 * ((first + c) % m);
        target.push(moveTo(fit.pieces[start], fit.pieces[start + 1]));
        let e = c;
        for (; e < m && kind[(first + e) % m] === kind[(first + c) % m]; e++) {
          const o = 8 * ((first + e) % m);
          addPieces(target, fit.pieces, o, o + 8, TOLERANCE);
        }
        c = e;
      }
    }
    const fill = lighter(color, 0.2 + 0.52 * pale);
    const deep = darker(color, 0.3);
    const ink = darker(color, 0.62 - 0.12 * pale);
    const items = filledPath(shape, fill);

    /** Flat shapes where `value` is positive, a hair inside the body. */
    const inset = 0.03 / scale;
    const patches = (value: FieldValue, tone: string, smallestMm2: number, tolerance: number): VectorPathItem[] => {
      const T = new Float32Array(n).fill(-1);
      for (let j = 1; j < p.h - 1; j++)
        for (let i = 1; i < p.w - 1; i++) {
          const k = j * p.w + i;
          if (F[k] > inset) T[k] = Math.min(F[k] - inset, value(k, i, j));
        }
      const out: PathCommand[] = [];
      for (const loop of traceLoops(T, p.w, p.h)) if (loopArea(loop) * mmPerCell * mmPerCell >= smallestMm2) addLoop(out, fitLoop(toMm(loop.xs, loop.ys, p), tolerance), tolerance);
      return filledPath(out, tone);
    };

    // inner lines fade as the body gets pale
    const full = pale < 0.5 ? 1 - 2 * pale : 0;
    const steps = full > 0 && p.sizes.detail >= 3 ? stepLines(grid, p, gi, SMALLEST_MARK / scale) : [];

    // ---- the shade, narrower on a small shape
    const size = Math.min(1, (Math.sqrt(insideCount(F)) * mmPerCell) / 14);
    const rx = (SHADE.rim * size * SHADE.x) / mmPerCell;
    const ry = (SHADE.rim * size * SHADE.y) / mmPerCell;
    const bands = steps.length ? shadeBands(steps, p, (SHADE.inner * size * full) / mmPerCell) : null;
    const shade: FieldValue = (k, i, j) => {
      const I = i + p.ox;
      const J = j + p.oy;
      // a rim along the lower right of the group's own outline
      let value = -valueAt(p.edge, p, I + rx, J + ry);
      // under a nearer group, on the side away from the light
      for (let gj = 0; gj < parts.length; gj++) {
        if (gj === gi) continue;
        const o = parts[gj];
        const t = valueAt(seen[gj], o, I - rx, J - ry);
        if (t > value) value = Math.max(value, Math.min(t, (valueAt(o.height, o, I - rx, J - ry) - p.height[k] - 1.5) * 0.3));
      }
      // along the far side of the inner lines
      if (bands && bands[k] * cell > value) value = bands[k] * cell;
      return value;
    };
    items.push(...patches(shade, mixColors(fill, deep, 0.3 - 0.12 * pale), 0.25, TOLERANCE));

    // ---- inner lines
    const lines: PathCommand[] = [];
    if (full > 0) {
      if (p.sizes.detail < 5.5) {
        let skip: Uint8Array | null = null;
        if (steps.length) {
          // no rim of an atom beside a line that is already there
          skip = new Uint8Array(n);
          const reach = Math.ceil(1.6 / cell);
          for (const { points: P } of steps)
            for (let i = 0; i < P.length; i += 2) {
              const ci = Math.round(P[i] - p.ox);
              const cj = Math.round(P[i + 1] - p.oy);
              for (let y = Math.max(0, cj - reach); y <= Math.min(p.h - 1, cj + reach); y++)
                for (let x = Math.max(0, ci - reach); x <= Math.min(p.w - 1, ci + reach); x++) skip[y * p.w + x] = 1;
            }
        }
        const { arcs, discs } = atomRims(model, grid, p, gi, skip);
        for (const c of arcs) lines.push(c);
        if (p.sizes.tint > 0) items.push(...patches(tintField(discs, p, grid), mixColors(fill, deep, 0.17 * p.sizes.tint), 0.12, 0.035));
      }
      for (const { points: P } of steps) for (const c of smoothLine(P.map((x, i) => (i % 2 ? top : left) + x * mmPerCell))) lines.push(c);
    }
    items.push(...strokedPath(lines, mixColors(fill, darker(color, 0.45), full), weights.inner));
    items.push(...strokedPath(outline, ink, weights.outline));
    return { layer: { group: gi, items, fill }, ink, between };
  };

  const layers = order.map((gi) => {
    const { layer, ink, between } = drawGroup(gi);
    // a line between two groups is drawn with the one that is drawn later, so nothing covers it
    for (const [gj, line] of between) if (rank[gj] < rank[gi]) layer.items.push(...strokedPath(line, ink, weights.between));
    return layer;
  });

  return {
    layers,
    silhouetteArea: cells * cell * cell,
    hidden(group, u, v, wz) {
      const i = Math.round((u - u0) / cell);
      const j = Math.round((v - v0) / cell);
      if (i < 0 || j < 0 || i >= w || j >= h) return false;
      const k = j * w + i;
      return grid.owner[k] >= 0 && grid.owner[k] !== group && grid.height[k] > wz;
    },
    cover(group) {
      const p = parts[group];
      const FREE = 9;
      const C = new Float32Array(p.w * p.h).fill(FREE);
      cutBehind(C, group, (other) => rank[other] < rank[group]);
      if (!C.some((x) => x < 0)) return null;
      return (x, y) => {
        const X = (x - left) / mmPerCell;
        const Y = (y - top) / mmPerCell;
        const out = X < p.ox || Y < p.oy || X >= p.ox + p.w - 1 || Y >= p.oy + p.h - 1;
        return out ? FREE : valueAt(C, p, X, Y) * scale;
      };
    },
  };
}
