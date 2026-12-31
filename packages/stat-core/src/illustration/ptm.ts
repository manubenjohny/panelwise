/**
 * Modifications of a protein, as the marks that textbooks use: a lettered disc for a phosphate, ubiquitin
 * (one or a chain), SUMO, an acetyl or a methyl group; a zigzag tail for a lipid anchor; a small tree of
 * sugars, in the usual symbols and colors, for a glycan.
 *
 * A mark is laid out in its own frame: its foot, where it stands on the protein, is at (0, 0) and it grows
 * upward (toward negative y). Letters are given apart from the pieces, since they stay upright when the mark
 * is turned.
 */

import { estimateTextWidthMm } from '../scene/layout.js';
import { PT_TO_MM, type PathCommand } from '../scene/types.js';
import type { PtmKind, PtmPart } from '../schema/illustration-types.js';
import { darker } from '../structure/draw-colors.js';
import { round3 } from '../structure/draw-paths.js';
import type { BioPaint, BioPiece } from './biology.js';
import type { PartBox, Point } from './part-geometry.js';

type Params = PtmPart['params'];

export const PTM_KINDS: { id: PtmKind; name: string; short: string; group: 'mark' | 'lipid' | 'glycan' }[] = [
  { id: 'phosphate', name: 'Phosphate', short: 'P', group: 'mark' },
  { id: 'ubiquitin', name: 'Ubiquitin', short: 'Ub', group: 'mark' },
  { id: 'sumo', name: 'SUMO', short: 'SUMO', group: 'mark' },
  { id: 'acetyl', name: 'Acetyl', short: 'Ac', group: 'mark' },
  { id: 'methyl', name: 'Methyl', short: 'Me', group: 'mark' },
  { id: 'other', name: 'Other mark', short: 'Other', group: 'mark' },
  { id: 'palmitoyl', name: 'Palmitoyl', short: 'Palmitoyl', group: 'lipid' },
  { id: 'myristoyl', name: 'Myristoyl', short: 'Myristoyl', group: 'lipid' },
  { id: 'prenyl', name: 'Prenyl', short: 'Prenyl', group: 'lipid' },
  { id: 'gpi', name: 'GPI anchor', short: 'GPI', group: 'lipid' },
  { id: 'n-glycan', name: 'N-glycan', short: 'N-glycan', group: 'glycan' },
  { id: 'o-glycan', name: 'O-glycan', short: 'O-glycan', group: 'glycan' },
];
/**
 * The usual size and color of each kind. The size is the width of a lettered disc, the length of a lipid
 * tail, or the reach of three sugars of a glycan.
 */
export const PTM_DEFAULTS: Record<PtmKind, { sizeMm: number; color: string; letters?: string }> = {
  phosphate: { sizeMm: 2.6, color: '#f2c230', letters: 'P' },
  ubiquitin: { sizeMm: 3, color: '#b9a7dc', letters: 'Ub' },
  sumo: { sizeMm: 3, color: '#8fcbb5', letters: 'Su' },
  acetyl: { sizeMm: 2.8, color: '#f0a58a', letters: 'Ac' },
  methyl: { sizeMm: 2.8, color: '#9cc3ea', letters: 'Me' },
  other: { sizeMm: 2.8, color: '#d9d9e0', letters: '' },
  palmitoyl: { sizeMm: 2.3, color: '#4a4a55' },
  myristoyl: { sizeMm: 2, color: '#4a4a55' },
  prenyl: { sizeMm: 2.2, color: '#4a4a55' },
  gpi: { sizeMm: 2.3, color: '#4a4a55' },
  'n-glycan': { sizeMm: 3, color: '#4a4a55' },
  'o-glycan': { sizeMm: 3, color: '#4a4a55' },
};
/** The usual colors of sugars in a drawing of a glycan. */
export const SUGAR_COLORS = { glcnac: '#0090bc', mannose: '#00a651', galactose: '#ffd400', sialic: '#a54399', plain: '#ffffff' };
/** The most marks in one chain. */
export const MOST_IN_CHAIN = 12;
/** The names of a chain of ubiquitin or SUMO by its length, and of methyl groups by their number. */
export function ptmName(params: Params): string {
  const kind = PTM_KINDS.find((k) => k.id === params.kind)!;
  const n = countOf(params);
  if ((params.kind === 'ubiquitin' || params.kind === 'sumo') && n > 1) return `Poly-${kind.name === 'SUMO' ? 'SUMO' : kind.name.toLowerCase()}`;
  if (params.kind === 'methyl' && n > 1) return n === 2 ? 'Dimethyl' : 'Trimethyl';
  return kind.name;
}

const RIM_PT = 0.5;
const LINE_PT = 0.75;
const BOND_PT = 0.5;
const K = 0.5523;
const INK = '#1f1f24';

const countOf = (params: Params): number => Math.max(1, Math.min(MOST_IN_CHAIN, Math.round(params.count ?? 1)));

function circle(cx: number, cy: number, r: number): PathCommand[] {
  const k = K * r;
  return [
    { op: 'M', x: round3(cx + r), y: round3(cy) },
    { op: 'C', x1: round3(cx + r), y1: round3(cy + k), x2: round3(cx + k), y2: round3(cy + r), x: round3(cx), y: round3(cy + r) },
    { op: 'C', x1: round3(cx - k), y1: round3(cy + r), x2: round3(cx - r), y2: round3(cy + k), x: round3(cx - r), y: round3(cy) },
    { op: 'C', x1: round3(cx - r), y1: round3(cy - k), x2: round3(cx - k), y2: round3(cy - r), x: round3(cx), y: round3(cy - r) },
    { op: 'C', x1: round3(cx + k), y1: round3(cy - r), x2: round3(cx + r), y2: round3(cy - k), x: round3(cx + r), y: round3(cy) },
    { op: 'Z' },
  ];
}
const closed = (points: readonly Readonly<Point>[]): PathCommand[] => [...points.map(([x, y], i): PathCommand => ({ op: i ? 'L' : 'M', x: round3(x), y: round3(y) })), { op: 'Z' }];
const open = (points: readonly Readonly<Point>[]): PathCommand[] => points.map(([x, y], i) => ({ op: i ? ('L' as const) : ('M' as const), x: round3(x), y: round3(y) }));

export interface PtmLetters {
  /** The piece they are written on: they are drawn right after it, so that what lies on that piece lies on them too. */
  on: number;
  /** The middle of the letters, in the frame of the mark. */
  at: Point;
  text: string;
  sizePt: number;
  color: string;
}
export interface PtmLayout {
  /** From back to front. */
  pieces: BioPiece[];
  letters: PtmLetters[];
  /** How far the mark reaches from its foot, mm: where the name of its site is written. */
  reachMm: number;
}

/** The largest size of letters, up to 8 points, that fits a disc of a width. */
function lettersFor(text: string, widthMm: number): number {
  for (let size = 8; size > 4; size -= 0.5) {
    if (estimateTextWidthMm(text, size, true) <= 0.8 * widthMm && size * PT_TO_MM * 0.74 <= 0.74 * widthMm) return size;
  }
  return 4;
}

/** A lettered disc, or a chain of them that winds away from the protein. */
function layoutDiscs(params: Params, paint: BioPaint): PtmLayout {
  const usual = PTM_DEFAULTS[params.kind];
  const d = params.sizeMm;
  const color = params.color ?? usual.color;
  const line = paint.look === 'line';
  const [fill, rim, ink] = [line ? paint.paper : color, line ? paint.ink : darker(color, 0.45), line ? paint.ink : INK];
  // methyl groups are counted in the letters; ubiquitin and SUMO make a chain
  const chain = params.kind === 'ubiquitin' || params.kind === 'sumo' ? countOf(params) : 1;
  const own = params.text?.trim();
  const text = own || (params.kind === 'methyl' && countOf(params) > 1 ? `Me${Math.min(3, countOf(params))}` : (usual.letters ?? ''));
  const stem = 0.18 * d;
  // a chain winds: each disc a little to one side of the one before, and just touching it
  const rise = 0.86 * d;
  const centers: Point[] = Array.from({ length: chain }, (_, i): Point => [chain === 1 ? 0 : (i % 2 ? 0.22 : -0.22) * d, -(stem + d / 2 + i * rise)]);
  const pieces: BioPiece[] = [{ commands: open([[0, 0], [centers[0]![0], centers[0]![1]]]), stroke: rim, pt: LINE_PT }];
  const size = text ? lettersFor(text, d) : 0;
  const letters: PtmLetters[] = [];
  // the far end of a chain first, so that each disc lies on the one beyond it
  for (let i = chain - 1; i >= 0; i--) {
    pieces.push({ commands: circle(centers[i]![0], centers[i]![1], d / 2), fill, stroke: rim, pt: RIM_PT });
    if (text) letters.push({ on: pieces.length - 1, at: centers[i]!, text, sizePt: size, color: ink });
  }
  return { pieces, letters, reachMm: round3(stem + d + (chain - 1) * rise) };
}

/** A zigzag of a length away from a point, as the tail of a lipid; with `branches`, a short side line at every other bend. */
function tail(from: Readonly<Point>, length: number, bends: number, branches = false): PathCommand[][] {
  const reach = 0.11 * length;
  const points: Point[] = [[from[0], from[1]]];
  for (let k = 1; k <= bends; k++) points.push([from[0] + (k % 2 ? reach : -reach), from[1] - (k * length) / bends]);
  const out = [open(points)];
  if (branches) for (let k = 1; k < bends; k += 2) out.push(open([points[k]!, [points[k]![0] + 1.5 * reach, points[k]![1] - 0.35 * (length / bends)]]));
  return out;
}

function layoutLipid(params: Params, paint: BioPaint): PtmLayout {
  const color = paint.look === 'line' ? paint.ink : (params.color ?? PTM_DEFAULTS[params.kind].color);
  const length = params.sizeMm;
  const line = (commands: PathCommand[]): BioPiece => ({ commands, stroke: color, pt: LINE_PT });
  if (params.kind !== 'gpi') {
    const bends = params.kind === 'palmitoyl' ? 8 : params.kind === 'myristoyl' ? 7 : 6;
    return { pieces: tail([0, 0], length, bends, params.kind === 'prenyl').map(line), letters: [], reachMm: round3(length) };
  }
  // a GPI anchor: from the protein a short chain of sugars, then the lipid with its two tails
  const u = 0.36 * length;
  const step = 1.25 * u;
  const sugars = sugarPieces(
    [
      { at: [0, -0.9 * u], sugar: 'mannose' },
      { at: [0, -0.9 * u - step], sugar: 'mannose' },
      { at: [0, -0.9 * u - 2 * step], sugar: 'mannose' },
      { at: [0, -0.9 * u - 3 * step], sugar: 'plain' },
    ],
    [[-1, 0], [0, 1], [1, 2], [2, 3]],
    u,
    paint,
  );
  const top = -0.9 * u - 3 * step - u / 2;
  const fork: Point = [0, top - 0.35 * u];
  const tails = [...tail([-0.45 * u, fork[1]], length, 8), ...tail([0.45 * u, fork[1]], length, 8)];
  return {
    pieces: [line(open([[0, top], fork])), line(open([[-0.45 * u, fork[1]], [0.45 * u, fork[1]]])), ...tails.map(line), ...sugars],
    letters: [],
    reachMm: round3(-fork[1] + length),
  };
}

type Sugar = keyof typeof SUGAR_COLORS;
interface Placed {
  at: Point;
  sugar: Sugar;
}
/** Sugars of a size at their places, with the bonds between them: `[from, to]` by index, -1 for the foot of the mark. */
function sugarPieces(placed: readonly Placed[], bonds: readonly [number, number][], u: number, paint: BioPaint): BioPiece[] {
  const line = paint.look === 'line';
  const ink = line ? paint.ink : INK;
  const at = (i: number): Point => (i < 0 ? [0, 0] : placed[i]!.at);
  const out: BioPiece[] = bonds.map(([a, b]) => ({ commands: open([at(a), at(b)]), stroke: ink, pt: BOND_PT }));
  for (const { at: [x, y], sugar } of placed) {
    const h = u / 2;
    // N-acetylglucosamine is a square, sialic acid a diamond, the others circles
    const commands =
      sugar === 'glcnac' ? closed([[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]) : sugar === 'sialic' ? closed([[x, y - 1.15 * h], [x + 1.15 * h, y], [x, y + 1.15 * h], [x - 1.15 * h, y]]) : circle(x, y, h);
    out.push({ commands, fill: line ? paint.paper : SUGAR_COLORS[sugar], stroke: ink, pt: 0.35 });
  }
  return out;
}

function layoutGlycan(params: Params, paint: BioPaint): PtmLayout {
  const u = 0.36 * params.sizeMm;
  const step = 1.3 * u;
  const first = -0.95 * u;
  if (params.kind === 'o-glycan') {
    const placed: Placed[] = [
      { at: [0, first], sugar: 'galactose' },
      { at: [0, first - step], sugar: 'galactose' },
      { at: [0, first - 2 * step], sugar: 'sialic' },
    ];
    // the first sugar of an O-glycan is N-acetylgalactosamine: a yellow square
    const pieces = sugarPieces(placed, [[-1, 0], [0, 1], [1, 2]], u, paint);
    const h = u / 2;
    pieces[3] = { ...pieces[3]!, commands: closed([[-h, first - h], [h, first - h], [h, first + h], [-h, first + h]]) };
    return { pieces, letters: [], reachMm: round3(-(first - 2 * step) + 0.6 * u) };
  }
  // the core of an N-glycan: two N-acetylglucosamines, a mannose, and two mannoses that branch from it
  const side = 0.95 * u;
  const branch = first - 2 * step - 0.95 * step;
  const placed: Placed[] = [
    { at: [0, first], sugar: 'glcnac' },
    { at: [0, first - step], sugar: 'glcnac' },
    { at: [0, first - 2 * step], sugar: 'mannose' },
    { at: [-side, branch], sugar: 'mannose' },
    { at: [side, branch], sugar: 'mannose' },
  ];
  const bonds: [number, number][] = [[-1, 0], [0, 1], [1, 2], [2, 3], [2, 4]];
  const form = params.form ?? 'core';
  const more: Sugar[] = form === 'high-mannose' ? ['mannose', 'mannose'] : form === 'complex' ? ['glcnac', 'galactose', 'sialic'] : [];
  for (const [arm, x] of [[3, -side], [4, side]] as const) {
    let last: number = arm;
    more.forEach((sugar, i) => {
      placed.push({ at: [x, branch - (i + 1) * step], sugar });
      bonds.push([last, placed.length - 1]);
      last = placed.length - 1;
    });
  }
  return { pieces: sugarPieces(placed, bonds, u, paint), letters: [], reachMm: round3(-(branch - more.length * step) + 0.6 * u) };
}

/** A mark in its own frame: its pieces from back to front, its letters, and how far it reaches from its foot. */
export function layoutPtm(params: Params, paint: BioPaint): PtmLayout {
  const group = PTM_KINDS.find((k) => k.id === params.kind)!.group;
  return group === 'lipid' ? layoutLipid(params, paint) : group === 'glycan' ? layoutGlycan(params, paint) : layoutDiscs(params, paint);
}

/** How far a mark reaches from its foot, mm: the same whatever the look of the drawing. */
export function ptmReach(params: Params): number {
  return layoutPtm(params, { look: 'flat', ink: INK, paper: '#ffffff' }).reachMm;
}

/** The box around a mark in its own frame, without the name of its site. */
export function ptmBox(params: Params): PartBox {
  const b = { x0: -0.2, y0: 0, x1: 0.2, y1: 0 };
  for (const piece of layoutPtm(params, { look: 'flat', ink: INK, paper: '#ffffff' }).pieces) {
    for (const c of piece.commands) {
      if (c.op === 'Z') continue;
      [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, c.x), Math.min(b.y0, c.y), Math.max(b.x1, c.x), Math.max(b.y1, c.y)];
    }
  }
  return { x0: round3(b.x0), y0: round3(b.y0), x1: round3(b.x1), y1: round3(b.y1) };
}

/** A mark as another kind, at the usual size of that kind. Its name follows when it was the name of its kind. */
export function withPtmKind<T extends { name: string; params: Params }>(part: T, kind: PtmKind): T {
  if (part.params.kind === kind) return part;
  const { count: _count, form: _form, text: _text, color: _color, ...rest } = part.params;
  const params: Params = { ...rest, kind, sizeMm: PTM_DEFAULTS[kind].sizeMm };
  return { ...part, name: part.name === ptmName(part.params) ? ptmName(params) : part.name, params };
}
