/**
 * The points of a part as the drawing page shows and changes them in "Edit points": everything here is in
 * millimeters on the page. A shape has an outline (points with handles, corners that can be rounded); an arrow,
 * a strand and a sheet of membrane drawn through points have their points only.
 */
import {
  addOutlinePoint,
  bendOutlineSide,
  findIllustration,
  isSmoothPoint,
  lineThrough,
  MOST_OUTLINE_POINTS,
  moveOutlineHandle,
  moveOutlinePoint,
  nearestOnOutline,
  outlineOf,
  outlinePointCount,
  outlineSides,
  pageToPart,
  partPoints,
  partToPage,
  pieceAt,
  removeOutlinePoint,
  withOutline,
  type IllustrationPart,
  type OutlineRef,
  type OutlineRun,
  type Piece,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { findsItsWay, withPointAdded, withPointMoved, withPointRemoved, type Point2 } from './illustrationPage';

export interface ShownPoint {
  ref: OutlineRef;
  at: Point2;
  /** The ends of its handles; a side without one leaves the point straight. */
  in?: Point2;
  out?: Point2;
  /** The line runs smoothly through it. */
  smooth: boolean;
}
export interface ShownSide {
  /** The point it begins at. */
  ref: OutlineRef;
  /** The middle of it. */
  middle: Point2;
  lengthMm: number;
  /** Where a corner at one of its ends is rounded: the side as it would run to the corner itself. */
  sharp?: [Point2, Point2, Point2, Point2];
}
export interface ShownOutline {
  points: ShownPoint[];
  sides: ShownSide[];
  /** A shape: its points have handles and can be corners or smooth. Otherwise there are only points. */
  shape: boolean;
}

/** The numbers of the points a line runs between: it leaves out one that repeats the one before it. */
const keptPoints = (points: readonly Readonly<Point2>[]): number[] => points.map((_, i) => i).filter((i) => i === 0 || points[i]![0] !== points[i - 1]![0] || points[i]![1] !== points[i - 1]![1]);
/** The points of an arrow, a strand or a membrane as a stretch without handles. */
function plainRun(part: IllustrationPart): { run: OutlineRun; sides: Piece[] } | null {
  const points = part.type === 'shape' || findsItsWay(part) ? null : partPoints(part);
  if (!points || points.length < 2) return null;
  const closed = part.type === 'membrane' && part.params.closed === true && points.length > 2;
  const curved = part.type === 'arrow' ? part.params.curved === true : true;
  return { run: { closed, nodes: keptPoints(points).map((i) => ({ at: points[i]! })) }, sides: lineThrough(points, curved, closed).pieces };
}

/** Whether a part has points to edit. One with very many is told why not. */
export function pointsEditable(part: IllustrationPart | undefined): { ok: boolean; why?: string } {
  if (!part) return { ok: false, why: 'Select one shape first' };
  if (part.locked) return { ok: false, why: `${part.name} is locked` };
  const runs = outlineOf(part);
  if (!runs) {
    if (plainRun(part)) return { ok: true };
    return { ok: false, why: findsItsWay(part) ? 'This connector finds its own way: drag its two ends' : `${part.name} has no points: points belong to shapes, lines, arrows, strands and membranes drawn through points` };
  }
  const count = outlinePointCount(runs);
  return count > MOST_OUTLINE_POINTS ? { ok: false, why: `The outline of ${part.name} has ${count} points, more than can be edited one by one` } : { ok: count > 1 };
}

/** The points and sides of a part on the page; null for a part that has none. */
export function shownOutline(part: IllustrationPart): ShownOutline | null {
  const plain = plainRun(part);
  const runs = plain ? [plain.run] : outlineOf(part);
  if (!runs) return null;
  const to = (p: readonly [number, number]): Point2 => partToPage(part.place, p);
  const points: ShownPoint[] = [];
  const sides: ShownSide[] = [];
  runs.forEach((r, run) => {
    r.nodes.forEach((n, node) =>
      points.push({
        ref: { run, node },
        at: to(n.at),
        ...(n.in ? { in: to([n.at[0] + n.in[0], n.at[1] + n.in[1]]) } : {}),
        ...(n.out ? { out: to([n.at[0] + n.out[0], n.at[1] + n.out[1]]) } : {}),
        smooth: isSmoothPoint(n),
      }),
    );
    (plain?.sides ?? outlineSides(r)).forEach((piece, node) => {
      let lengthMm = 0;
      for (let k = 1; k <= 8; k++) lengthMm += Math.hypot(pieceAt(piece, k / 8)[0] - pieceAt(piece, (k - 1) / 8)[0], pieceAt(piece, k / 8)[1] - pieceAt(piece, (k - 1) / 8)[1]);
      sides.push({ ref: { run, node }, middle: to(pieceAt(piece, 0.5)), lengthMm, ...(r.nodes[node]?.roundMm || r.nodes[(node + 1) % r.nodes.length]?.roundMm ? { sharp: [to(piece[0]), to(piece[1]), to(piece[2]), to(piece[3])] as [Point2, Point2, Point2, Point2] } : {}) });
    });
  });
  return { points, sides, shape: !plain };
}
export const samePoint = (a: OutlineRef | null | undefined, b: OutlineRef | null | undefined): boolean => !!a && !!b && a.run === b.run && a.node === b.node;
export const shownPoint = (outline: ShownOutline | null, ref: OutlineRef | null | undefined): ShownPoint | undefined => outline?.points.find((p) => samePoint(p.ref, ref));

const partOf = (ws: SigCurveWorkspace, illustrationId: string, partId: string): IllustrationPart | undefined => findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
/** Changes the outline of a shape. */
export function withShape(ws: SigCurveWorkspace, illustrationId: string, partId: string, change: (runs: OutlineRun[], local: (p: Readonly<Point2>) => Point2) => OutlineRun[]): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  const runs = part && outlineOf(part);
  return part && runs ? withOutline(ws, illustrationId, partId, change(runs, (p) => pageToPart(part.place, p))) : ws;
}
/** A curve is smooth by itself as long as no handle of it was touched: its points are then moved, added and taken away as points only. So are those of an arrow, a strand and a membrane. */
const pointsOnly = (part: IllustrationPart): Point2[] | null => (part.type !== 'shape' || part.params.shape === 'curve' ? (partPoints(part) as Point2[] | null) : null);

export function withOutlinePointMoved(ws: SigCurveWorkspace, illustrationId: string, partId: string, ref: OutlineRef, to: Readonly<Point2>): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  const own = part && pointsOnly(part);
  if (own) return withPointMoved(ws, illustrationId, partId, keptPoints(own)[ref.node] ?? -1, to);
  return withShape(ws, illustrationId, partId, (runs, local) => moveOutlinePoint(runs, ref, local(to)));
}
export const withOutlineHandleMoved = (ws: SigCurveWorkspace, illustrationId: string, partId: string, ref: OutlineRef, side: 'in' | 'out', to: Readonly<Point2>, apart: boolean): SigCurveWorkspace =>
  withShape(ws, illustrationId, partId, (runs, local) => moveOutlineHandle(runs, ref, side, local(to), apart));
export const withSideBent = (ws: SigCurveWorkspace, illustrationId: string, partId: string, ref: OutlineRef, to: Readonly<Point2>, t: number): SigCurveWorkspace =>
  withShape(ws, illustrationId, partId, (runs, local) => bendOutlineSide(runs, ref, local(to), t));

/** A new point on the line of a part at the place nearest to a point of the page. */
export function withOutlinePointAdded(ws: SigCurveWorkspace, illustrationId: string, partId: string, at: Readonly<Point2>): { workspace: SigCurveWorkspace; ref: OutlineRef } | null {
  const part = partOf(ws, illustrationId, partId);
  if (!part) return null;
  const own = pointsOnly(part);
  if (own) {
    const made = withPointAdded(ws, illustrationId, partId, at);
    const now = made && partOf(made.workspace, illustrationId, partId);
    const points = now && partPoints(now);
    return made && points ? { workspace: made.workspace, ref: { run: 0, node: Math.max(0, keptPoints(points as Point2[]).indexOf(made.index)) } } : null;
  }
  const runs = outlineOf(part);
  const made = runs && addOutlinePoint(runs, pageToPart(part.place, at));
  return made ? { workspace: withOutline(ws, illustrationId, partId, made.runs), ref: made.ref } : null;
}
/** Where "Add point" puts one: in the middle of the side after the chosen point, or of the longest side. */
export function placeForPoint(outline: ShownOutline, chosen: OutlineRef | null): Point2 | null {
  const after = chosen && (outline.sides.find((s) => samePoint(s.ref, chosen)) ?? outline.sides.find((s) => samePoint(s.ref, { run: chosen.run, node: chosen.node - 1 })));
  return (after ?? outline.sides.reduce<ShownSide | null>((best, s) => (!best || s.lengthMm > best.lengthMm + 1e-6 ? s : best), null))?.middle ?? null;
}
/** Takes a point away; a closed line keeps three and an open one two, which is told. */
export function withOutlinePointRemoved(ws: SigCurveWorkspace, illustrationId: string, partId: string, ref: OutlineRef): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  const own = part && pointsOnly(part);
  if (!own) return withShape(ws, illustrationId, partId, (runs) => removeOutlinePoint(runs, ref));
  const kept = keptPoints(own);
  const closed = part.type === 'membrane' ? part.params.closed === true : part.type === 'shape' && part.params.shape === 'curve' && part.params.closed === true;
  if (kept.length <= (closed ? 3 : 2)) throw new Error(closed ? 'A closed line needs at least three points' : 'A line needs at least two points');
  return withPointRemoved(ws, illustrationId, partId, kept[ref.node] ?? -1);
}

/** The place of the line of a part nearest to a point of the page, and how far it is. */
export function nearestSide(part: IllustrationPart, at: Readonly<Point2>): { ref: OutlineRef; t: number; distance: number } | null {
  const runs = outlineOf(part);
  return runs ? nearestOnOutline(runs, pageToPart(part.place, at)) : null;
}
/** A place on a side of a shape, on the page. */
export function sidePlace(part: IllustrationPart, ref: OutlineRef, t: number): Point2 | null {
  const run = outlineOf(part)?.[ref.run];
  const piece = run && outlineSides(run)[ref.node];
  return piece ? partToPage(part.place, pieceAt(piece, t)) : null;
}
/** A place seen from another, held to level, upright or (for a handle) every 15 degrees: what Shift does. */
export function heldStraight(from: Readonly<Point2>, to: Readonly<Point2>, stepDeg = 90): Point2 {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
  const step = (stepDeg * Math.PI) / 180;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const along = dx * Math.cos(angle) + dy * Math.sin(angle);
  return [from[0] + along * Math.cos(angle), from[1] + along * Math.sin(angle)];
}
