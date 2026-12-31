/**
 * The fold layer of a structure drawing: helices, strands and cords drawn inside a pale body. (Which residues
 * are helix or strand is worked out in `fold.ts`.)
 *
 * - `ribbons`: helices as spiral bands, strands as arrows, the rest as thin cords
 * - `cylinders`: helices as flat-ended cylinders in three flat tones
 * - `auto`: one thing changes at a time. Ribbons; from 4 Å helices are cylinders; the cords get thinner and are
 *   gone at 8 Å; then helices and strands go, the shortest first. Each sinks into the color of the body before
 *   it goes, and the body gets its full color back as they go
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorPathItem, VectorStroke } from '../scene/vector.js';
import type { Bodies, DrawingPlace, LineWeights } from './draw-body.js';
import { darker, lighter, mixColors } from './draw-colors.js';
import { CLOSE, curveTo, cutPaths, lineMm, lineTo, MM_PER_POINT, moveTo, QUARTER, smoothLine } from './draw-paths.js';
import { cross3, distance3, dot3, subtract3, type Vec3 } from './geometry.js';
import { atomPosition, type Fold, type StructureModel, type StructureResidue } from './model.js';
import { depthShare, toPage, type ScreenAtoms } from './view.js';

export type FoldLayer = 'none' | 'ribbons' | 'cylinders' | 'auto';

export interface FoldPlan {
  mode: 'none' | 'ribbons' | 'cylinders';
  /** Weight of the cords in points, 0 for none. */
  cords: number;
  /** Helices and strands shorter than this are left out, Å. */
  shortest: number;
}
const FULL_CORD = 0.75;
/** What is drawn at this Detail (Å). */
export function foldPlan(layer: FoldLayer, detail: number): FoldPlan {
  if (layer === 'none') return { mode: 'none', cords: 0, shortest: 0 };
  if (layer !== 'auto') return { mode: layer, cords: FULL_CORD, shortest: 0 };
  if (detail < 4) return { mode: 'ribbons', cords: FULL_CORD, shortest: 0 };
  return {
    mode: 'cylinders',
    cords: detail < 8 ? Math.min(FULL_CORD, 0.25 + (0.5 * (8 - detail)) / 3) : 0,
    shortest: detail <= 8 ? 0 : 7 * (detail / 8) ** 1.4,
  };
}

// ---- runs of the same fold along a chain ---------------------------------------------------------------
interface FoldRun {
  fold: Fold;
  residues: StructureResidue[];
  /**
   * What parts it from the run before: nothing; residues missing from the file; or anything else (it is
   * drawn elsewhere, or a cord between moved pieces is drawn there).
   */
  before: 'joined' | 'missing' | 'apart';
  /** Cα of the next residue of the chain when that belongs to another group: cords meet half way. */
  comesFrom?: StructureResidue;
  goesTo?: StructureResidue;
}
const SHORTEST_HELIX = 5;
const SHORTEST_STRAND = 3;
/** Neighbors in a chain are 3.8 Å apart, Cα to Cα. */
const NEIGHBORS = 3.8;
const JUMP = 4.4;

export interface FoldSource {
  model: StructureModel;
  /** One letter per residue of the model. */
  fold: readonly Fold[];
  /** Residues (index) that a cord between moved pieces leads to from the residue before. */
  cordTo: ReadonlySet<number>;
}

/** The runs of each chain a group has a part in. `residues`: indices into the model, ascending. */
export function foldRuns(source: FoldSource, residues: readonly number[]): FoldRun[][] {
  const { model, fold, cordTo } = source;
  const mine = new Set(residues);
  const gap = (a: StructureResidue, b: StructureResidue): number => distance3(atomPosition(model, a.ca), atomPosition(model, b.ca));
  const chains = [...new Set(residues.map((i) => model.residues[i].chain))].filter((c) => c >= 0);
  return chains.map((c) => {
    const chain = model.chains[c];
    const all = model.residues.slice(chain.residueStart, chain.residueEnd).filter((r) => r.ca >= 0);
    // a piece drawn larger has its neighbors farther apart
    const steps: number[] = [];
    for (let i = 1; i < all.length; i++) if (mine.has(all[i].index) && mine.has(all[i - 1].index)) steps.push(gap(all[i - 1], all[i]));
    steps.sort((a, b) => a - b);
    const larger = (steps[steps.length >> 1] ?? NEIGHBORS) / NEIGHBORS;
    const jump = larger > 1.1 ? JUMP * larger : JUMP;

    const runs: FoldRun[] = [];
    all.forEach((r, i) => {
      if (!mine.has(r.index)) return;
      const previous = i ? all[i - 1] : undefined;
      const next = all[i + 1] as StructureResidue | undefined;
      const last = runs[runs.length - 1] as FoldRun | undefined;
      const letter = fold[r.index];
      let before: FoldRun['before'] = 'joined';
      if (previous && cordTo.has(r.index)) before = 'apart';
      else if (previous && gap(previous, r) > jump) before = mine.has(previous.index) ? 'missing' : 'apart';
      else if (previous && !mine.has(previous.index)) before = 'apart';
      if (!last || before !== 'joined' || last.fold !== letter) runs.push({ fold: letter, residues: [r], before });
      else last.residues.push(r);
      const run = runs[runs.length - 1];
      if (previous && !mine.has(previous.index) && !cordTo.has(r.index) && gap(previous, r) <= jump) run.comesFrom = previous;
      if (next && !mine.has(next.index) && !cordTo.has(next.index) && gap(r, next) <= jump) run.goesTo = next;
    });
    for (const run of runs) if ((run.fold === 'H' && run.residues.length < SHORTEST_HELIX) || (run.fold === 'E' && run.residues.length < SHORTEST_STRAND)) run.fold = 'L';
    for (let i = runs.length - 1; i > 0; i--)
      if (runs[i].fold === 'L' && runs[i - 1].fold === 'L' && runs[i].before === 'joined') {
        runs[i - 1].residues.push(...runs[i].residues);
        runs[i - 1].goesTo = runs[i].goesTo;
        runs.splice(i, 1);
      }
    return runs;
  });
}
/** Length in Å: 1.5 per residue in a helix, 3.3 in a strand. */
const lengthOf = (run: FoldRun): number => run.residues.length * (run.fold === 'H' ? 1.5 : 3.3);
/** Rounding can leave the sine of an angle a hair over 1. */
const clampSine = (t: number): number => Math.max(-1, Math.min(1, t));
const share = (t: number): number => Math.max(0, Math.min(1, t));

/** How pale the body is: 1 with the whole fold layer, 0 without, and between them by how much of it is left. */
export function palenessFor(runs: readonly (readonly FoldRun[])[], plan: FoldPlan): number {
  if (plan.mode === 'none') return 0;
  if (!plan.shortest) return 1;
  let all = 0;
  let left = 0;
  for (const run of runs.flat()) {
    if (run.fold === 'L') continue;
    const length = lengthOf(run);
    all += length;
    left += length * share((length - plan.shortest) / (0.5 * length));
  }
  return all ? Math.min(1, 1.25 * (left / all) ** 0.7) : 1;
}

// ---- points in space: [u, v, w] in Å -------------------------------------------------------------------
const step3 = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mix3 = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const flip3 = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]];
/** Length 1; a vector of length 0 stays as it is. */
function direction(a: Vec3): Vec3 {
  const m = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / m, a[1] / m, a[2] / m];
}
function mean3(list: readonly Vec3[]): Vec3 {
  const s: Vec3 = [0, 0, 0];
  for (const p of list) for (let k = 0; k < 3; k++) s[k] += p[k];
  return [s[0] / list.length, s[1] / list.length, s[2] / list.length];
}
/** Each point moved toward its neighbors; the ends stay. */
function relax(points: readonly Vec3[], passes: number): Vec3[] {
  let P = points.slice();
  for (let k = 0; k < passes; k++) {
    const Q = P;
    P = Q.map((q, i) => (i === 0 || i === Q.length - 1 ? q : ([0, 1, 2].map((c) => (Q[i - 1][c] + 2 * q[c] + Q[i + 1][c]) / 4) as Vec3)));
  }
  return P;
}
/** The smooth curve (Catmull-Rom) through the points, at t from point i to the next. */
function onCurve(points: readonly Vec3[], i: number, t: number): Vec3 {
  const at = (k: number): Vec3 => points[Math.max(0, Math.min(points.length - 1, k))];
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  const t2 = t * t;
  const t3 = t2 * t;
  return [0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t2 + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t3)) as Vec3;
}

// ---- the layer -----------------------------------------------------------------------------------------
/** One thing that is drawn whole or not at all. */
interface FoldPiece {
  /** Height that decides the order. */
  depth: number;
  /** How far it has sunk into the body, 0 to 1. */
  sink: number;
  /** Points on it (u, v, w), to find out whether it can be seen. None: it always is. */
  stamps: number[];
  color: string;
  /** Color of its line, '' when it has none of its own. */
  ink: string;
  draw(color: string, ink: string): VectorPathItem[];
}
/** A place along a band: middle, direction across it, half its width, the side that is seen. */
interface BandSample {
  p: Vec3;
  across: Vec3;
  half: number;
  normal: Vec3;
  /** Above 0 when the outer face is seen. */
  face: number;
  /** An arrow head begins here. */
  head?: boolean;
}

export interface FoldGroup {
  /** Index in the bodies. */
  group: number;
  runs: readonly (readonly FoldRun[])[];
  plan: FoldPlan;
  color: string;
  /** The color of the body behind it. */
  bodyFill: string;
  /** Stretches of nucleotides to draw as a ladder (`nucleicRuns`). Absent: none. */
  nucleic?: readonly (readonly StructureResidue[])[];
}

// ---- nucleic acids -------------------------------------------------------------------------------------
/** Å. Phosphates that follow each other are 6 to 7 apart. */
const NUCLEOTIDE_STEP = 6.4;
const NUCLEOTIDE_JUMP = 9;
/** The ladder: widths in Å, with the thinnest they may be in points. */
const LADDER = { spine: 2.4, spinePt: 0.9, rung: 1.2, rungPt: 0.5, shortestRung: 3, inward: 0.5 };

function atomNamed(model: StructureModel, r: StructureResidue, names: readonly string[]): number {
  for (const name of names) for (let a = r.atomStart; a < r.atomEnd; a++) if (model.atoms.name[a] === name) return a;
  return -1;
}
/** The atom the backbone is drawn through: the phosphorus, or the sugar where a first nucleotide has none. */
function spineAtom(model: StructureModel, r: StructureResidue): number {
  const a = atomNamed(model, r, ['P', "C4'", 'C4*']);
  return a >= 0 ? a : r.anchor;
}

/** The stretches of nucleotides that follow each other in a chain. `residues`: indices into the model, ascending. */
export function nucleicRuns(model: StructureModel, residues: readonly number[]): StructureResidue[][] {
  const mine = residues.map((i) => model.residues[i]).filter((r) => r.kind === 'nucleic' && r.chain >= 0);
  const gap = (a: StructureResidue, b: StructureResidue): number => distance3(atomPosition(model, spineAtom(model, a)), atomPosition(model, spineAtom(model, b)));
  const follows = (a: StructureResidue, b: StructureResidue): boolean => a.chain === b.chain && b.index === a.index + 1;
  // a piece drawn larger has its neighbors farther apart
  const steps: number[] = [];
  for (let i = 1; i < mine.length; i++) if (follows(mine[i - 1], mine[i])) steps.push(gap(mine[i - 1], mine[i]));
  steps.sort((a, b) => a - b);
  const larger = (steps[steps.length >> 1] ?? NUCLEOTIDE_STEP) / NUCLEOTIDE_STEP;
  const jump = larger > 1.1 ? NUCLEOTIDE_JUMP * larger : NUCLEOTIDE_JUMP;
  const runs: StructureResidue[][] = [];
  mine.forEach((r, i) => {
    if (i && follows(mine[i - 1], r) && gap(mine[i - 1], r) <= jump) runs[runs.length - 1].push(r);
    else runs.push([r]);
  });
  return runs.filter((run) => run.length >= 2);
}

/** Width of a ribbon in Å, to warn when it gets too small on the page. */
export const RIBBON_WIDTH = 3.4;
const HELIX_HALF = 1.7;
const STRAND_HALF = 1.3;
const HEAD_HALF = 2.4;
const CYLINDER_RADIUS = 2.5;

/** The fold layer of one group, the farthest piece first. */
export function drawFoldLayer(source: FoldSource, screen: ScreenAtoms, place: DrawingPlace, bodies: Bodies, group: FoldGroup, weights: LineWeights): VectorPathItem[] {
  const { model } = source;
  const { frame, bounds } = place;
  const { runs: chains, plan, color, bodyFill } = group;
  const pieces: FoldPiece[] = [];
  /** 0 for a molecule 40 Å deep, 1 from 120 Å: the deeper, the more its back fades. */
  const crowd = share((bounds.w1 - bounds.w0 - 40) / 80);
  const fade = 0.2 + 0.22 * crowd;
  const edgeInk = darker(color, 0.55);

  const at = (row: number): Vec3 => [screen.u[row], screen.v[row], screen.w[row]];
  const alphas = (run: FoldRun): Vec3[] => run.residues.map((r) => at(r.ca));
  const onPage = (points: readonly Vec3[]): number[] => points.flatMap((p) => toPage(frame, p[0], p[1]));
  const line = (points: readonly Vec3[], joined: boolean): PathCommand[] => {
    const P = onPage(points);
    const path = smoothLine(P, joined);
    return path.length ? path : [joined ? lineTo(P[0], P[1]) : moveTo(P[0], P[1])];
  };
  const edge = (ink: string, points: number): VectorStroke => ({ paint: { type: 'solid', color: ink }, width: lineMm(points), lineJoin: 'round' });
  const solid = (commands: PathCommand[], fill: string, stroke?: VectorStroke): VectorPathItem => ({ type: 'path', commands, fill: { type: 'solid', color: fill }, ...(stroke && { stroke }) });

  /** One stretch of a band that shows one face, as a closed shape with smooth edges. */
  const addBand = (list: readonly BandSample[], front: boolean, helix: boolean, sink: number): void => {
    // the two long edges, each in smooth parts: an arrow head starts a new part
    const parts: BandSample[][] = [[]];
    for (const q of list) {
      if (q.head) parts.push([]);
      parts[parts.length - 1].push(q);
    }
    const side = (part: readonly BandSample[], sign: number): Vec3[] => part.map((q) => step3(q.p, q.across, sign * q.half));
    const commands: PathCommand[] = [];
    parts.forEach((part, i) => commands.push(...line(side(part, -1), i > 0)));
    for (const part of parts.slice().reverse()) commands.push(...line(side(part, 1).reverse(), true));
    commands.push(CLOSE);

    const normal = mean3(list.map((q) => (q.normal[2] < 0 ? flip3(q.normal) : q.normal)));
    const lit = -0.5 * normal[0] - 0.62 * normal[1] + 0.6 * normal[2];
    let tone: string;
    if (helix) tone = front ? (lit > 0.7 ? lighter(color, 0.2) : color) : darker(color, 0.24);
    else tone = front ? lighter(color, 0.1) : darker(color, 0.12);
    const stamps: number[] = [];
    list.forEach((q, k) => {
      const next = list[Math.min(list.length - 1, k + 1)];
      for (const t of [0, 0.5]) {
        const c = mix3(q.p, next.p, t);
        const half = q.half + (next.half - q.half) * t;
        for (let j = -3; j <= 3; j++) stamps.push(...step3(c, q.across, (half * j) / 3));
      }
    });
    pieces.push({
      depth: list.reduce((s, q) => s + q.p[2], 0) / list.length,
      sink,
      stamps,
      color: tone,
      ink: edgeInk,
      draw: (fill, ink) => [solid(commands, fill, edge(ink, weights.inner))],
    });
  };

  /** A band through the Cα atoms, lying in the plane of the peptide bonds. */
  const addRibbon = (run: FoldRun, sink: number): [Vec3, Vec3] => {
    const n = run.residues.length;
    const helix = run.fold === 'H';
    const ca = alphas(run);
    const P = helix ? ca : relax(ca, 2);
    let across: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      const a = i < n - 1 ? subtract3(ca[i + 1], ca[i]) : subtract3(ca[i], ca[i - 1]);
      const { o } = run.residues[i];
      let d: Vec3 = o >= 0 ? direction(cross3(cross3(a, subtract3(at(o), ca[i])), a)) : i ? across[i - 1] : [0, 0, 1];
      if (i && dot3(d, across[i - 1]) < 0) d = flip3(d);
      across.push(d);
    }
    if (helix) {
      // the band stands along the helix axis: every turn then has the same clean shape
      const axis = P.map((_, i) => {
        const a = Math.max(0, Math.min(i - 2, n - 5));
        return subtract3(mean3(P.slice(Math.max(0, Math.min(a + 1, n - 4)), a + 5)), mean3(P.slice(a, a + 4)));
      });
      across = axis.map((_, i) => direction(mean3(axis.slice(Math.max(0, i - 2), i + 3))));
    } else {
      const raw = across;
      across = raw.map((d, i) => direction(mean3([raw[Math.max(0, i - 1)], d, raw[Math.min(n - 1, i + 1)]])));
    }
    // a helix narrows to a cord at both ends; a strand starts narrow and ends in an arrow head
    const neck = n - 2.3;
    const halfAt = (t: number): number => {
      if (helix) {
        const e = share(Math.min(t / 1.3, (n - 1 - t) / 1.3));
        return 0.4 + (HELIX_HALF - 0.4) * e * e * (3 - 2 * e);
      }
      if (t >= neck) return 0.12 + (HEAD_HALF - 0.12) * ((n - 1 - t) / (n - 1 - neck));
      return 0.5 + (STRAND_HALF - 0.5) * Math.min(1, t / 0.8);
    };
    const samples: BandSample[] = [];
    const sample = (i: number, t: number, half: number, head?: boolean): void => {
      samples.push({ p: onCurve(P, i, t), across: direction(mix3(across[i], across[Math.min(n - 1, i + 1)], t)), half, normal: [0, 0, 1], face: 0, ...(head && { head }) });
    };
    const per = helix ? 6 : 4;
    for (let i = 0; i < n - 1; i++)
      for (let k = 0; k < per; k++) {
        const t = i + k / per;
        sample(i, k / per, halfAt(t));
        if (!helix && t < neck && i + (k + 1) / per >= neck) {
          sample(i, neck - i, STRAND_HALF);
          sample(i, neck - i, HEAD_HALF, true);
        }
      }
    samples.push({ p: P[n - 1], across: across[n - 1], half: halfAt(n - 1), normal: [0, 0, 1], face: 0 });

    // which way is out of the helix
    let out = 1;
    if (helix) {
      let s = 0;
      for (let i = 1; i < n - 1; i++) {
        const middle = mean3(n < 7 ? P : P.slice(Math.max(0, i - 2), i + 3));
        s += dot3(cross3(subtract3(P[i + 1], P[i - 1]), across[i]), subtract3(P[i], middle));
      }
      out = s < 0 ? -1 : 1;
    }
    // which face is seen at each place; one shape is a stretch that shows one face
    const m = samples.length;
    samples.forEach((q, k) => {
      q.normal = direction(cross3(subtract3(samples[Math.min(m - 1, k + 1)].p, samples[Math.max(0, k - 1)].p), q.across));
      q.face = q.normal[2] * out;
    });
    const sign = samples.map((q) => (q.face >= 0 ? 1 : -1));
    for (let k = 1, start = 0; k <= m; k++)
      if (k === m || sign[k] !== sign[start]) {
        // a flicker of under three samples keeps the face before it
        if (k - start < 3 && start > 0) for (let q = start; q < k; q++) sign[q] = sign[start - 1];
        start = k;
      }
    /** The place between samples k and k + 1 where the band is seen edge on. */
    const turnAt = (k: number): BandSample => {
      const [a, b] = [samples[k], samples[k + 1]];
      const t = a.face * b.face < 0 ? a.face / (a.face - b.face) : 0.5;
      return { p: mix3(a.p, b.p, t), across: direction(mix3(a.across, b.across, t)), half: a.half + (b.half - a.half) * t, normal: a.normal, face: 0 };
    };
    const longest = helix ? 15 : Infinity;
    for (let a = 0; a < m - 1; ) {
      let b = a;
      while (b + 1 < m && sign[b + 1] === sign[a] && b + 1 - a < longest) b++;
      const list = samples.slice(a, b + 1);
      if (a > 0) list.unshift(turnAt(a - 1));
      if (b + 1 < m) list.push(turnAt(b));
      if (list.length >= 2) addBand(list, sign[a] > 0, helix, sink);
      a = b + 1;
    }
    return [P[0], P[n - 1]];
  };

  /** One straight, flat-ended cylinder along the points, or two where they bend. Three flat tones. */
  const addCylinder = (points: readonly Vec3[], sink: number): void => {
    const [first, last] = [points[0], points[points.length - 1]];
    const d = direction(subtract3(last, first));
    if (points.length >= 9) {
      let worst = 0;
      let bend = -1;
      points.forEach((p, i) => {
        const q = subtract3(p, first);
        const k = dot3(q, d);
        const off = distance3(q, [d[0] * k, d[1] * k, d[2] * k]);
        if (off > worst) {
          worst = off;
          bend = i;
        }
      });
      if (worst > 3.3 && bend > 3 && bend < points.length - 4) {
        addCylinder(points.slice(0, bend + 1), sink);
        addCylinder(points.slice(bend), sink);
        return;
      }
    }
    const A = step3(first, d, -1.8);
    const B = step3(last, d, 1.8);
    const [far, near] = A[2] <= B[2] ? [A, B] : [B, A];
    const [fx, fy] = toPage(frame, far[0], far[1]);
    const [nx, ny] = toPage(frame, near[0], near[1]);
    const r = CYLINDER_RADIUS * frame.scale;
    // the round ends are ellipses, open toward the viewer by how much the cylinder points there
    const rx = r * Math.max(0.22, Math.min(0.95, Math.abs(d[2])));
    const length = Math.hypot(nx - fx, ny - fy);
    const [ex, ey] = length > 1e-6 ? [(nx - fx) / length, (ny - fy) / length] : [1, 0];
    // x along the cylinder from its far end, y across it, in mm
    const X = (x: number, y: number): number => fx + x * ex - y * ey;
    const Y = (x: number, y: number): number => fy + x * ey + y * ex;
    const M = (x: number, y: number): PathCommand => moveTo(X(x, y), Y(x, y));
    const L = (x: number, y: number): PathCommand => lineTo(X(x, y), Y(x, y));
    const C = (x1: number, y1: number, x2: number, y2: number, x: number, y: number): PathCommand => curveTo(X(x1, y1), Y(x1, y1), X(x2, y2), Y(x2, y2), X(x, y), Y(x, y));
    const k = QUARTER;
    const body = [
      M(0, -r),
      L(length, -r),
      C(length + k * rx, -r, length + rx, -k * r, length + rx, 0),
      C(length + rx, k * r, length + k * rx, r, length, r),
      L(0, r),
      C(-k * rx, r, -rx, k * r, -rx, 0),
      C(-rx, -k * r, -k * rx, -r, 0, -r),
      CLOSE,
    ];
    const cap = [
      M(length + rx, 0),
      C(length + rx, k * r, length + k * rx, r, length, r),
      C(length - k * rx, r, length - rx, k * r, length - rx, 0),
      C(length - rx, -k * r, length - k * rx, -r, length, -r),
      C(length + k * rx, -r, length + rx, -k * r, length + rx, 0),
      CLOSE,
    ];
    /** A strip along the cylinder between two heights on the lit side; its far end follows the round end. */
    const lit = ey * 0.63 + ex * -0.78 > 0 ? 1 : -1;
    const inset = weights.between * MM_PER_POINT * 0.6;
    const strip = (from: number, to: number): PathCommand[] => {
      const [y1, y2] = [lit * from, lit * to];
      const [t1, t2] = [Math.asin(clampSine(y1 / r)), Math.asin(clampSine(y2 / r))];
      const q = (4 / 3) * Math.tan((t1 - t2) / 4);
      const [x1, x2] = [-rx * Math.cos(t1) + inset, -rx * Math.cos(t2) + inset];
      return [
        M(x1, y1),
        L(length, y1),
        L(length, y2),
        L(x2, y2),
        C(x2 + q * rx * Math.sin(t2), y2 + q * r * Math.cos(t2), x1 - q * rx * Math.sin(t1), y1 - q * r * Math.cos(t1), x1, y1),
        CLOSE,
      ];
    };
    const stamps: number[] = [];
    const n = Math.max(2, Math.ceil(distance3(far, near) / 0.7));
    const [pu, pv] = [-(near[1] - far[1]), near[0] - far[0]];
    const pm = Math.hypot(pu, pv) || 1;
    for (let i = 0; i <= n; i++) {
      const c = mix3(far, near, i / n);
      for (let j = -3; j <= 3; j++) {
        const y = (CYLINDER_RADIUS * j) / 3;
        stamps.push(c[0] + (pu / pm) * y, c[1] + (pv / pm) * y, c[2] + 0.9 * Math.sqrt(Math.max(0, CYLINDER_RADIUS * CYLINDER_RADIUS - y * y)));
      }
    }
    pieces.push({
      depth: (A[2] + B[2]) / 2,
      sink,
      stamps,
      color,
      ink: edgeInk,
      draw(fill, ink) {
        const stroke = edge(ink, weights.between);
        const out = [solid(body, fill, stroke)];
        // seen nearly end on there is no side to shade
        if (length >= 1.2 * rx) {
          out.push(solid(strip(0.22 * r, 0.68 * r), mixColors(lighter(fill, 0.34), bodyFill, sink)));
          out.push(solid(strip(-r + inset, -0.4 * r), mixColors(fill, darker(color, 0.35), 0.3 * (1 - sink))));
        }
        out.push(solid(cap, mixColors(lighter(fill, 0.5), bodyFill, sink), stroke));
        return out;
      },
    });
  };

  /** A smooth cord through the points, in short parts so that each can lie in front of or behind other pieces. */
  const addCord = (points: readonly Vec3[]): void => {
    if (points.length < 2) return;
    const P = relax(points, crowd > 0.5 ? 3 : 2);
    const dense: Vec3[] = [];
    for (let i = 0; i < P.length - 1; i++) for (let k = 0; k < 5; k++) dense.push(onCurve(P, i, k / 5));
    dense.push(P[P.length - 1]);
    for (let a = 0; a < dense.length - 1; a += 10) {
      const part = dense.slice(a, a + 11);
      const commands = line(part, false);
      pieces.push({
        depth: mean3(part)[2] - 0.4,
        sink: 0,
        stamps: part.flat(),
        color: darker(color, 0.3),
        ink: '',
        draw: (tone) => [{ type: 'path', commands, fill: null, stroke: { ...edge(tone, plan.cords), lineCap: 'round' } }],
      });
    }
  };
  /** A nucleic acid: its backbone as a thick cord through the phosphates, and a rung along each base. */
  const addLadder = (run: readonly StructureResidue[]): void => {
    // a little inside the phosphates, toward the sugars, so that the cord stays within the body
    const spine = relax(
      run.map((r) => {
        const sugar = atomNamed(model, r, ["C4'", 'C4*']);
        const p = at(spineAtom(model, r));
        return sugar >= 0 ? mix3(p, at(sugar), LADDER.inward) : p;
      }),
      1,
    );
    const wide = Math.max(LADDER.spinePt, (LADDER.spine * frame.scale) / MM_PER_POINT);
    const thin = Math.max(LADDER.rungPt, (LADDER.rung * frame.scale) / MM_PER_POINT);
    const cord = (points: readonly Vec3[], smooth: boolean, tone: string, weight: number, lift: number): void => {
      const commands = smooth ? line(points, false) : [moveTo(...toPage(frame, points[0][0], points[0][1])), lineTo(...toPage(frame, points[points.length - 1][0], points[points.length - 1][1]))];
      pieces.push({
        depth: mean3(points)[2] + lift,
        sink: 0,
        stamps: points.flat(),
        color: tone,
        ink: '',
        draw: (shade) => [{ type: 'path', commands, fill: null, stroke: { ...edge(shade, weight), lineCap: 'round' } }],
      });
    };
    for (let i = 0; i + 1 < run.length; i++) cord([0, 0.25, 0.5, 0.75, 1].map((t) => onCurve(spine, i, t)), true, darker(color, 0.3), wide, 0);
    run.forEach((r, i) => {
      // the far end of the base, where it meets its partner: N1 of a purine, N3 of a pyrimidine
      let tip = atomNamed(model, r, atomNamed(model, r, ['N9']) >= 0 ? ['N1'] : ['N3']);
      if (tip < 0) {
        // a base with other atom names: the atom farthest from the backbone
        let far = 0;
        for (let a = r.atomStart; a < r.atomEnd; a++) {
          const d = distance3(spine[i], at(a));
          if (d > far) [far, tip] = [d, a];
        }
      }
      if (tip < 0 || distance3(spine[i], at(tip)) < LADDER.shortestRung) return;
      cord([0, 1 / 3, 2 / 3, 1].map((t) => mix3(spine[i], at(tip), t)), false, darker(color, 0.12), thin, -0.2);
    });
  };
  for (const run of group.nucleic ?? []) addLadder(run);

  /** Short dashes stand for a stretch missing from the file. */
  const addMissing = (from: Vec3, to: Vec3): void => {
    const [ax, ay] = toPage(frame, from[0], from[1]);
    const [bx, by] = toPage(frame, to[0], to[1]);
    const length = Math.hypot(bx - ax, by - ay);
    if (distance3(from, to) >= 30 || length <= 0.5) return;
    const commands: PathCommand[] = [];
    for (let s = 0; s < length; s += 1.3) {
      const e = Math.min(length, s + 0.7);
      commands.push(moveTo(ax + ((bx - ax) * s) / length, ay + ((by - ay) * s) / length), lineTo(ax + ((bx - ax) * e) / length, ay + ((by - ay) * e) / length));
    }
    pieces.push({
      depth: bounds.w0 - 1,
      sink: 0,
      stamps: [],
      color: darker(color, 0.2),
      ink: '',
      draw: (tone) => [{ type: 'path', commands, fill: null, stroke: { paint: { type: 'solid', color: tone }, width: lineMm(0.5) } }],
    });
  };

  for (const runs of chains) {
    /** Where the cords meet each run. */
    const ends = runs.map((run): [Vec3, Vec3] => {
      const ca = alphas(run);
      const own: [Vec3, Vec3] = [ca[0], ca[ca.length - 1]];
      if (run.fold === 'L') return own;
      const sink = plan.shortest ? 1 - share((lengthOf(run) - plan.shortest) / (0.1 * lengthOf(run))) : 0;
      if (sink >= 1) return own; // gone, and by then the cords are too
      if (run.fold === 'E' || plan.mode === 'ribbons') return addRibbon(run, sink);
      const axis: Vec3[] = [];
      for (let i = 0; i + 3 < ca.length; i++) axis.push(mean3(ca.slice(i, i + 4)));
      addCylinder(axis, sink);
      // the cords start on the flat ends
      const n = axis.length;
      return [
        step3(axis[0], direction(subtract3(axis[0], axis[Math.min(n - 1, 3)])), 1.9),
        step3(axis[n - 1], direction(subtract3(axis[n - 1], axis[Math.max(0, n - 4)])), 1.9),
      ];
    });
    if (!plan.cords) continue;
    runs.forEach((run, i) => {
      const after = runs[i + 1] as FoldRun | undefined;
      if (run.fold === 'L') {
        const points = alphas(run);
        if (i > 0 && run.before === 'joined') points.unshift(ends[i - 1][1]);
        else if (run.comesFrom) points.unshift(mix3(points[0], at(run.comesFrom.ca), 0.5));
        if (after?.before === 'joined') points.push(ends[i + 1][0]);
        else if (run.goesTo) points.push(mix3(points[points.length - 1], at(run.goesTo.ca), 0.5));
        addCord(points);
      }
      if (run.before === 'missing' && i > 0) addMissing(ends[i - 1][1], ends[i][0]);
    });
  }

  // ---- leave out what cannot be seen: behind the body of another group, or behind nearer pieces of the fold
  const CELL = 0.5;
  const w = Math.ceil((bounds.u1 - bounds.u0 + 12) / CELL);
  const h = Math.ceil((bounds.v1 - bounds.v0 + 12) / CELL);
  const nearest = new Float32Array(w * h).fill(-1e9);
  const cellAt = (u: number, v: number): number => {
    const i = Math.round((u - bounds.u0 + 6) / CELL);
    const j = Math.round((v - bounds.v0 + 6) / CELL);
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  for (const { stamps } of pieces)
    for (let q = 0; q < stamps.length; q += 3) {
      const k = cellAt(stamps[q], stamps[q + 1]);
      if (k >= 0 && stamps[q + 2] > nearest[k]) nearest[k] = stamps[q + 2];
    }
  const seen = pieces.filter(({ stamps }) => {
    if (!stamps.length) return true;
    let visible = 0;
    for (let q = 0; q < stamps.length; q += 3) {
      const k = cellAt(stamps[q], stamps[q + 1]);
      if (k >= 0 && nearest[k] - stamps[q + 2] < 1.2 && !bodies.hidden(group.group, stamps[q], stamps[q + 1], stamps[q + 2] + 1.5)) visible++;
    }
    return visible / (stamps.length / 3) >= 0.03;
  });

  /** Paler toward the back, in four steps, and into the body as the piece sinks. */
  const toned = (p: FoldPiece, c: string): string => mixColors(mixColors(c, '#ffffff', fade * (1 - Math.round(depthShare(bounds, p.depth) * 4) / 4)), bodyFill, p.sink);
  const sunk = (p: FoldPiece): number => (p.sink > 0.4 ? 1 : 0);
  const items = seen
    .sort((p, q) => sunk(q) - sunk(p) || p.depth - q.depth)
    .flatMap((p) => p.draw(toned(p, p.color), p.ink ? toned(p, p.ink) : ''));
  // a group that was drawn earlier can be in front in places: the layer is cut there along the same line
  const cover = bodies.cover(group.group);
  return cover ? cutPaths(items, cover) : items;
}
