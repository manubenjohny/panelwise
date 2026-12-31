/**
 * Pieces drawn by hand at a residue: a tail or a loop the structure does not have, a phosphate, a lipid anchor,
 * a peptide motif. They are not in the structure. A tail and a loop stand for a stretch of chain and are drawn
 * dashed like the cords between moved pieces; the three marks are small solid signs.
 *
 * Two steps, as in the rest of the drawing: `addedShapes` lays them out on the screen in Å (so that the page
 * can be made large enough for them), `drawAdded` turns them into paths in mm.
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorPathItem } from '../scene/vector.js';
import { darker } from './draw-colors.js';
import { circlePath, CLOSE, curveTo, lineMm, lineTo, moveTo } from './draw-paths.js';
import type { StructureModel, StructureResidue } from './model.js';
import { residueOnScreen, toPage, type PageFrame, type ScreenAtoms, type ScreenBounds } from './view.js';

export type AddedPieceType = 'loop' | 'tail' | 'motif' | 'phosphate' | 'lipid';
export interface AddedResidue {
  chainId: string;
  number: number;
  insertion?: string;
}
export interface AddedPiece {
  id: string;
  /** For the notes: "C-terminal tail". */
  name: string;
  type: AddedPieceType;
  /** The residue it is drawn at. */
  from: AddedResidue;
  /** The other end of a loop. */
  to?: AddedResidue;
  /** Its length in residues: how long a tail is, how far a loop bulges. */
  residues?: number;
  /** `#rrggbb`. */
  color?: string;
  /** Which way it leaves its residue in the picture, degrees clockwise from "to the right". Absent: away from the middle of the molecule. */
  directionDeg?: number;
}

type Point = [number, number];
/** One added piece on the screen, Å: u to the right, v down. */
export interface AddedShape {
  id: string;
  type: AddedPieceType;
  color: string;
  /** A line through these points: dashed for a tail and a loop, solid for a lipid and the stalk of a mark. */
  line: Point[];
  /** A phosphate: its middle and radius. */
  ball?: { at: Point; radius: number };
  /** A motif: the four corners of its box. */
  box?: Point[];
}

/** The color each kind is drawn in when it has none of its own. */
export const ADDED_PIECE_COLORS: Readonly<Record<AddedPieceType, string>> = { tail: '#2a3140', loop: '#2a3140', lipid: '#5b6068', phosphate: '#f2c14e', motif: '#d9dfeb' };
/** Å along the chain for one residue of a tail or a loop that is drawn loosely, not stretched out. */
const PER_RESIDUE = 3.3;
const WAVE = { length: 34, height: 5.5 };
const LIPID = { steps: 7, step: 4.2, degrees: 32 };
const PHOSPHATE = { stalk: 3.5, radius: 3.6 };
const MOTIF = { stalk: 3, long: 15, wide: 7.5 };
/** The smallest sizes on the page, mm: below them a mark would not read. */
const SMALLEST = { ball: 0.85, line: 0.5 };

const sameResidue = (r: StructureResidue, a: AddedResidue): boolean => r.chainId === a.chainId && r.number === a.number && (r.insertion || '') === (a.insertion ?? '');
const residueWords = (a: AddedResidue): string => `residue ${a.number}${a.insertion ?? ''}${a.chainId ? ` of chain ${a.chainId}` : ''}`;

/**
 * Lays the added pieces out on the screen. A piece whose residue is not in the structure is left out, with a
 * sentence in `notes`.
 */
export function addedShapes(model: StructureModel, screen: ScreenAtoms, bounds: ScreenBounds, added: readonly AddedPiece[]): { shapes: AddedShape[]; notes: string[] } {
  const shapes: AddedShape[] = [];
  const notes: string[] = [];
  const middle: Point = [(bounds.u0 + bounds.u1) / 2, (bounds.v0 + bounds.v1) / 2];
  const find = (a: AddedResidue): Point | null => {
    const r = model.residues.find((x) => sameResidue(x, a));
    if (!r) return null;
    const [u, v] = residueOnScreen(screen, r);
    return [u, v];
  };
  const outward = (at: Point): Point => {
    const [du, dv] = [at[0] - middle[0], at[1] - middle[1]];
    const m = Math.hypot(du, dv);
    return m > 1e-6 ? [du / m, dv / m] : [0, 1];
  };
  for (const piece of added) {
    const at = find(piece.from);
    if (!at) {
      notes.push(`${piece.name} is not drawn: ${residueWords(piece.from)} is not in this structure`);
      continue;
    }
    const color = piece.color ?? ADDED_PIECE_COLORS[piece.type];
    const angle = piece.directionDeg;
    const d: Point = angle !== undefined && Number.isFinite(angle) ? [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)] : outward(at);
    const across: Point = [-d[1], d[0]];
    const out = (along: number, side = 0): Point => [at[0] + d[0] * along + across[0] * side, at[1] + d[1] * along + across[1] * side];
    const count = Math.max(1, Math.round(piece.residues ?? 0));
    if (piece.type === 'tail') {
      // a loose wave: about 1.6 times as long as it reaches
      const reach = ((piece.residues ? count : 20) * PER_RESIDUE) / 1.6;
      const steps = Math.max(8, Math.ceil(reach / 1.5));
      const line: Point[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = (i / steps) * reach;
        // it leaves the residue straight and swings out over the first few Å
        const swing = Math.min(1, t / 6) * WAVE.height * Math.sin((2 * Math.PI * t) / WAVE.length);
        line.push(out(t, swing));
      }
      shapes.push({ id: piece.id, type: 'tail', color, line });
    } else if (piece.type === 'loop') {
      const end = piece.to ? find(piece.to) : null;
      if (!end) {
        notes.push(`${piece.name} is not drawn: ${piece.to ? `${residueWords(piece.to)} is not in this structure` : 'a loop needs a residue at each end'}`);
        continue;
      }
      const chord = Math.hypot(end[0] - at[0], end[1] - at[1]);
      const long = (piece.residues ? count : Math.max(4, Math.abs((piece.to?.number ?? 0) - piece.from.number))) * PER_RESIDUE;
      const bulge = Math.max(6, Math.min(80, (long - chord) / 1.4));
      // both ends leave the molecule the same way, so that the loop does not cross it
      const way: Point = angle !== undefined && Number.isFinite(angle) ? d : outward([(at[0] + end[0]) / 2, (at[1] + end[1]) / 2]);
      const [c1, c2]: Point[] = [[at[0] + way[0] * bulge, at[1] + way[1] * bulge], [end[0] + way[0] * bulge, end[1] + way[1] * bulge]];
      const line: Point[] = [];
      for (let i = 0; i <= 32; i++) {
        const t = i / 32;
        const s = 1 - t;
        line.push([0, 1].map((k) => s * s * s * at[k] + 3 * s * s * t * c1[k] + 3 * s * t * t * c2[k] + t * t * t * end[k]) as Point);
      }
      shapes.push({ id: piece.id, type: 'loop', color, line });
    } else if (piece.type === 'lipid') {
      const [c, s] = [Math.cos((LIPID.degrees * Math.PI) / 180), Math.sin((LIPID.degrees * Math.PI) / 180)];
      const line: Point[] = [at];
      let [along, side] = [0, 0];
      for (let i = 0; i < LIPID.steps; i++) {
        along += LIPID.step * c;
        side = i % 2 === 0 ? LIPID.step * s : 0;
        line.push(out(along, side));
      }
      shapes.push({ id: piece.id, type: 'lipid', color, line });
    } else if (piece.type === 'phosphate') {
      shapes.push({ id: piece.id, type: 'phosphate', color, line: [at, out(PHOSPHATE.stalk)], ball: { at: out(PHOSPHATE.stalk + PHOSPHATE.radius), radius: PHOSPHATE.radius } });
    } else {
      const [a, b, half] = [MOTIF.stalk, MOTIF.stalk + MOTIF.long, MOTIF.wide / 2];
      shapes.push({ id: piece.id, type: 'motif', color, line: [at, out(a)], box: [out(a, -half), out(b, -half), out(b, half), out(a, half)] });
    }
  }
  return { shapes, notes };
}

/** Every point of the shapes, for the box of the drawing. A ball counts with its radius. */
export function addedExtent(shapes: readonly AddedShape[]): Point[] {
  return shapes.flatMap((s): Point[] => [
    ...s.line,
    ...(s.box ?? []),
    ...(s.ball ? ([[s.ball.at[0] - s.ball.radius, s.ball.at[1] - s.ball.radius], [s.ball.at[0] + s.ball.radius, s.ball.at[1] + s.ball.radius]] as Point[]) : []),
  ]);
}

const DASH = { on: 1.5, gap: 1 };
/** A line through points on the page, cut into dashes that start and end on a dash. */
function dashes(points: readonly Point[]): PathCommand[] {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = along[along.length - 1];
  if (!(length > 0)) return [];
  const period = DASH.on + DASH.gap;
  const count = Math.max(1, Math.round((length + DASH.gap) / period));
  const unit = length / (count - DASH.gap / period);
  const on = (DASH.on / period) * unit;
  const commands: PathCommand[] = [];
  const at = (s: number): Point => {
    let k = 1;
    while (k < points.length - 1 && along[k] < s) k++;
    const t = (s - along[k - 1]) / (along[k] - along[k - 1] || 1);
    return [points[k - 1][0] + (points[k][0] - points[k - 1][0]) * t, points[k - 1][1] + (points[k][1] - points[k - 1][1]) * t];
  };
  for (let i = 0; i < count; i++) {
    const [from, to] = [i * unit, Math.min(length, i * unit + on)];
    commands.push(moveTo(...at(from)));
    // the points of the line that lie inside the dash keep its bends
    for (let j = 1; j < points.length - 1; j++) if (along[j] > from + 1e-9 && along[j] < to - 1e-9) commands.push(lineTo(points[j][0], points[j][1]));
    commands.push(lineTo(...at(to)));
  }
  return commands;
}

/** The added pieces as paths on the page, mm. `points` is the weight of their lines. */
export function drawAdded(shapes: readonly AddedShape[], frame: PageFrame, points: { dashed: number; solid: number }): VectorPathItem[] {
  const items: VectorPathItem[] = [];
  const page = (p: Point): Point => toPage(frame, p[0], p[1]);
  const ink = '#2a3140';
  const stroke = (color: string, weight: number): VectorPathItem['stroke'] => ({ paint: { type: 'solid', color }, width: lineMm(weight) });
  const solidLine = (line: readonly Point[], color: string): void => {
    const commands = line.map((p, i) => (i ? lineTo(...page(p)) : moveTo(...page(p))));
    items.push({ type: 'path', commands, fill: null, stroke: stroke(color, points.solid) });
  };
  for (const s of shapes) {
    if (s.type === 'tail' || s.type === 'loop') {
      const commands = dashes(s.line.map(page));
      if (commands.length) items.push({ type: 'path', commands, fill: null, stroke: stroke(s.color, points.dashed) });
    } else if (s.type === 'lipid') {
      solidLine(s.line, s.color);
    } else if (s.type === 'phosphate' && s.ball) {
      const r = Math.max(SMALLEST.ball, s.ball.radius * frame.scale);
      // the stalk ends where the ball begins, also when the ball is drawn larger than its real size
      const [a, b] = [page(s.line[0]), page(s.ball.at)];
      const far = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const [dx, dy] = [(b[0] - a[0]) / far, (b[1] - a[1]) / far];
      const [cx, cy] = [a[0] + dx * Math.max(far, r + SMALLEST.line), a[1] + dy * Math.max(far, r + SMALLEST.line)];
      items.push({ type: 'path', commands: [moveTo(a[0], a[1]), lineTo(cx - dx * r, cy - dy * r)], fill: null, stroke: stroke(ink, points.solid) });
      items.push({ type: 'path', commands: circlePath(cx, cy, r), fill: { type: 'solid', color: s.color }, stroke: stroke(darker(s.color, 0.55), points.solid) });
      // the letter P, drawn as a line so that it needs no font
      const h = r * 0.5;
      const x = cx - r * 0.2;
      items.push({
        type: 'path',
        commands: [moveTo(x, cy + h), lineTo(x, cy - h), lineTo(x + r * 0.15, cy - h), curveTo(x + r * 0.62, cy - h, x + r * 0.62, cy, x + r * 0.15, cy), lineTo(x, cy)],
        fill: null,
        stroke: stroke(ink, points.solid),
      });
    } else if (s.type === 'motif' && s.box) {
      solidLine(s.line, ink);
      const corners = s.box.map(page);
      items.push({
        type: 'path',
        commands: [...corners.map((p, i) => (i ? lineTo(p[0], p[1]) : moveTo(p[0], p[1]))), CLOSE],
        fill: { type: 'solid', color: s.color },
        stroke: stroke(darker(s.color, 0.55), points.solid),
      });
    }
  }
  return items;
}
