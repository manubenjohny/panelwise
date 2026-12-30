/**
 * Looking at a structure: the view, the picture plane, and millimeters on the page.
 *
 * Three steps, each plain data:
 * 1. A `StructureView` is a rigid move from the file's frame into the eye's frame: x to the right, y up,
 *    z toward the viewer, in Å. `orientView` makes one, `turnView` turns it.
 * 2. `projectStructure` gives every atom its place on the screen: u to the right, v DOWN, w toward the
 *    viewer, in Å. There is no perspective, so sizes stay true.
 * 3. A `PageFrame` places the screen on the page in mm. y also points down there.
 *
 * A view does not depend on the structure it was made for. Use the same view for a second conformation or
 * after moving pieces, and nothing else in the picture moves.
 */

import { combineMoves, combineTurns, cross3, dot3, isTurn, NO_TURN, subtract3, eigenPairs, turnPoint, unit3, type RigidMove, type Turn, type Vec3 } from './geometry.js';
import { atomPosition, type Fold, type StructureModel, type StructureResidue } from './model.js';

export type StructureView = RigidMove;

/** Å per axis for every atom, in the order of the atom table. */
export interface ScreenAtoms {
  /** To the right. */
  u: Float64Array;
  /** Down. */
  v: Float64Array;
  /** Toward the viewer. */
  w: Float64Array;
}

export interface PrincipalAxes {
  /** Mean of the points. */
  center: Vec3;
  /** Longest, middle and shortest direction of the molecule: unit vectors at right angles, right-handed. */
  axes: [Vec3, Vec3, Vec3];
  /** Mean squared extent along each, Å². */
  spread: Vec3;
}

/** One point per residue of the chains (Cα, or C1' of nucleotides). For a structure with no chains, all atoms. */
function framePoints(model: StructureModel): Vec3[] {
  if (model.heteroStart === 0) return Array.from({ length: model.atoms.count }, (_, a) => atomPosition(model, a));
  return model.residues.slice(0, model.heteroStart).map((r) => atomPosition(model, r.anchor));
}

export function principalAxes(model: StructureModel): PrincipalAxes {
  const points = framePoints(model);
  const n = points.length;
  const center: Vec3 = [0, 0, 0];
  for (const p of points) for (let k = 0; k < 3; k++) center[k] += p[k];
  for (let k = 0; k < 3; k++) center[k] /= n;
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) {
    const d = subtract3(p, center);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m[i][j] += d[i] * d[j];
  }
  const e = eigenPairs(m);
  const [e1, e2] = [e[0].vector as Vec3, e[1].vector as Vec3];
  return { center, axes: [e1, e2, cross3(e1, e2)], spread: [e[0].value / n, e[1].value / n, e[2].value / n] };
}

export interface OrientOptions {
  /** Stand the longest direction upright instead of across. Default: true when `up` is given. */
  upright?: boolean;
  /** A direction in the file's frame to use in place of the longest one, such as the membrane normal. */
  up?: Vec3;
  /** Turns in degrees, applied in this order: about the vertical, about the horizontal, in the plane of the page. */
  spin?: number;
  tilt?: number;
  roll?: number;
  /** Half a turn in the plane of the page. */
  flip?: boolean;
  /** A last turn made by hand, in the eye's frame. */
  turn?: Turn;
}

const RADIAN = Math.PI / 180;

/** The view that shows a structure along its own directions, its middle at (0, 0, 0). Never a mirror image. */
export function orientView(model: StructureModel, options: OrientOptions = {}): StructureView {
  const { up, spin = 0, tilt = 0, roll = 0, flip = false, turn = NO_TURN } = options;
  const upright = options.upright ?? up !== undefined;
  if (!isTurn(turn)) throw new Error('The turn of this view is not a rotation');
  const { center, axes } = principalAxes(model);
  let [e1, e2] = axes;
  if (up) {
    e1 = unit3(up);
    // the wider of the two other directions that is not along `up`
    const beside = Math.abs(dot3(e2, e1)) < 0.99 ? e2 : axes[0];
    const d = dot3(beside, e1);
    e2 = unit3([beside[0] - d * e1[0], beside[1] - d * e1[1], beside[2] - d * e1[2]]);
  }
  const e3 = cross3(e1, e2);
  let t: Turn = upright ? [e2, e1, [-e3[0], -e3[1], -e3[2]]] : [e1, e2, e3];
  const [cs, ss, ct, st, cr, sr] = [Math.cos(spin * RADIAN), Math.sin(spin * RADIAN), Math.cos(tilt * RADIAN), Math.sin(tilt * RADIAN), Math.cos(roll * RADIAN), Math.sin(roll * RADIAN)];
  t = combineTurns([[cs, 0, ss], [0, 1, 0], [-ss, 0, cs]], t);
  t = combineTurns([[1, 0, 0], [0, ct, -st], [0, st, ct]], t);
  t = combineTurns([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]], t);
  if (flip) t = combineTurns([[-1, 0, 0], [0, -1, 0], [0, 0, 1]], t);
  t = combineTurns(turn, t);
  const c = turnPoint(t, center);
  return { turn: t, shift: [-c[0], -c[1], -c[2]] };
}

/** Turns a view about the middle of the molecule (the eye's origin): x to the right, y up, z toward the viewer. */
export function turnView(view: StructureView, turn: Turn): StructureView {
  return combineMoves({ turn, shift: [0, 0, 0] }, view);
}

/**
 * The common direction of the long helices (18 residues or more) that run roughly along the molecule, or
 * null when there are too few of them. For helical membrane proteins this is a second opinion beside
 * `findMembrane`; it cannot work for barrels.
 */
export function longHelixDirection(model: StructureModel, fold: readonly Fold[], chainIds?: readonly string[]): Vec3 | null {
  const long = principalAxes(model).axes[0];
  const sum: Vec3 = [0, 0, 0];
  for (const chain of model.chains) {
    if (chainIds && !chainIds.includes(chain.id)) continue;
    let run: StructureResidue[] = [];
    const close = (): void => {
      if (run.length >= 18) {
        const mean = (part: StructureResidue[]): Vec3 => {
          const p = part.map((r) => atomPosition(model, r.ca));
          return [0, 1, 2].map((k) => p.reduce((s, q) => s + q[k], 0) / p.length) as Vec3;
        };
        const axis = unit3(subtract3(mean(run.slice(-4)), mean(run.slice(0, 4))));
        const along = dot3(axis, long);
        if (Math.abs(along) > 0.75) for (let k = 0; k < 3; k++) sum[k] += Math.sign(along) * axis[k];
      }
      run = [];
    };
    for (let i = chain.residueStart; i < chain.residueEnd; i++) {
      const r = model.residues[i];
      const helix = fold[i] === 'H' && r.ca >= 0;
      if (!helix || (run.length && r.number !== run[run.length - 1].number + 1)) close();
      if (helix) run.push(r);
    }
    close();
  }
  return Math.hypot(...sum) > 2 ? unit3(sum) : null;
}

/** Where every atom is on the screen. */
export function projectStructure(model: StructureModel, view: StructureView): ScreenAtoms {
  const { count, x, y, z } = model.atoms;
  const out: ScreenAtoms = { u: new Float64Array(count), v: new Float64Array(count), w: new Float64Array(count) };
  const [a, b, c] = view.turn;
  const s = view.shift;
  for (let i = 0; i < count; i++) {
    out.u[i] = a[0] * x[i] + a[1] * y[i] + a[2] * z[i] + s[0];
    out.v[i] = -(b[0] * x[i] + b[1] * y[i] + b[2] * z[i] + s[1]);
    out.w[i] = c[0] * x[i] + c[1] * y[i] + c[2] * z[i] + s[2];
  }
  return out;
}
/** One point of the file's frame, such as a point of a cord, on the screen: [u, v, w]. */
export function projectPoint(view: StructureView, p: Vec3): Vec3 {
  const q = turnPoint(view.turn, p);
  return [q[0] + view.shift[0], -(q[1] + view.shift[1]), q[2] + view.shift[2]];
}
/** The mean screen position of a residue's atoms: [u, v, w]. */
export function residueOnScreen(screen: ScreenAtoms, residue: StructureResidue): Vec3 {
  const n = residue.atomEnd - residue.atomStart;
  const out: Vec3 = [0, 0, 0];
  for (let a = residue.atomStart; a < residue.atomEnd; a++) {
    out[0] += screen.u[a] / n;
    out[1] += screen.v[a] / n;
    out[2] += screen.w[a] / n;
  }
  return out;
}

export interface ScreenBounds {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  w0: number;
  w1: number;
}
/**
 * The box around the atom centers (radii are not added). Without `include`, the residues of the chains
 * count and ligands do not, unless there is nothing else. Null when nothing is included.
 */
export function screenBounds(model: StructureModel, screen: ScreenAtoms, include?: (residue: StructureResidue) => boolean): ScreenBounds | null {
  const wanted = include ?? ((r: StructureResidue): boolean => r.chain >= 0 || model.heteroStart === 0);
  const b: ScreenBounds = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, w0: Infinity, w1: -Infinity };
  for (const r of model.residues) {
    if (!wanted(r)) continue;
    for (let a = r.atomStart; a < r.atomEnd; a++) {
      b.u0 = Math.min(b.u0, screen.u[a]);
      b.u1 = Math.max(b.u1, screen.u[a]);
      b.v0 = Math.min(b.v0, screen.v[a]);
      b.v1 = Math.max(b.v1, screen.v[a]);
      b.w0 = Math.min(b.w0, screen.w[a]);
      b.w1 = Math.max(b.w1, screen.w[a]);
    }
  }
  return b.u0 <= b.u1 ? b : null;
}

/** Screen Å → page mm: x = left + u · scale, y = top + v · scale. */
export interface PageFrame {
  /** Millimeters on the page for one Å. */
  scale: number;
  /** Where u = 0 and v = 0 fall on the page, mm. */
  left: number;
  top: number;
}
/** Puts the middle of `bounds`, or the screen point `at`, on the page point (x, y) in mm. */
export function pageFrame(scale: number, x: number, y: number, bounds: ScreenBounds, at?: [number, number]): PageFrame {
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error('The scale of a drawing has to be above zero');
  const [u, v] = at ?? [(bounds.u0 + bounds.u1) / 2, (bounds.v0 + bounds.v1) / 2];
  return { scale, left: x - u * scale, top: y - v * scale };
}
export function toPage(frame: PageFrame, u: number, v: number): [number, number] {
  return [frame.left + u * frame.scale, frame.top + v * frame.scale];
}
export function fromPage(frame: PageFrame, x: number, y: number): [number, number] {
  return [(x - frame.left) / frame.scale, (y - frame.top) / frame.scale];
}
/** 0 at the back of the molecule, 1 at the front. */
export function depthShare(bounds: ScreenBounds, w: number): number {
  return (w - bounds.w0) / (bounds.w1 - bounds.w0 || 1);
}
