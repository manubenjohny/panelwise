/**
 * Biology shapes that are drawn from a few numbers: strands along a line (DNA, RNA, an actin filament, a
 * microtubule) and organelles (a nucleus, a mitochondrion, a stack of ER, a Golgi). They are schematics: what
 * a reader takes for the thing at a glance, not a model of it.
 *
 * Each layout gives pieces in the frame of its part, mm from its place, from back to front. `drawn-parts.ts`
 * puts them on the page. Only solid paint is used, so every export shows the same picture.
 */

import type { PathCommand } from '../scene/types.js';
import type { IllustrationLook, OrganelleKind, OrganellePart, StrandKind, StrandPart } from '../schema/illustration-types.js';
import { darker, lighter } from '../structure/draw-colors.js';
import { round3 } from '../structure/draw-paths.js';
import { boxLine, linePath, lineThrough, walkLine, type PartBox, type Point } from './part-geometry.js';

/** One piece of a biology shape. A line has either a width in mm, which grows with the part, or a weight in points. */
export interface BioPiece {
  commands: PathCommand[];
  fill?: string;
  stroke?: string;
  /** The width of the line as part of the shape, mm. */
  widthMm?: number;
  /** The weight of a thin outline, points. */
  pt?: number;
  /** A line of a width in mm with an outline along both sides: its color, and its weight in points. */
  rim?: string;
  rimPt?: number;
  /** Flat ends; absent: round. */
  butt?: boolean;
}
export interface BioPaint {
  look: IllustrationLook;
  ink: string;
  paper: string;
}

export const STRAND_KINDS: { id: StrandKind; name: string }[] = [
  { id: 'dna', name: 'DNA' },
  { id: 'rna', name: 'RNA' },
  { id: 'actin', name: 'Actin filament' },
  { id: 'microtubule', name: 'Microtubule' },
];
export const STRAND_DEFAULTS: Record<StrandKind, { widthMm: number; color: string }> = {
  dna: { widthMm: 3, color: '#6f93bd' },
  rna: { widthMm: 2.2, color: '#c98a5a' },
  actin: { widthMm: 2.4, color: '#d49a9a' },
  microtubule: { widthMm: 3.6, color: '#8fb98a' },
};
export const ORGANELLE_KINDS: { id: OrganelleKind; name: string }[] = [
  { id: 'nucleus', name: 'Nucleus' },
  { id: 'mitochondrion', name: 'Mitochondrion' },
  { id: 'er', name: 'Endoplasmic reticulum' },
  { id: 'golgi', name: 'Golgi' },
];
export const ORGANELLE_DEFAULTS: Record<OrganelleKind, { widthMm: number; heightMm: number; color: string }> = {
  nucleus: { widthMm: 22, heightMm: 19, color: '#c9b8dc' },
  mitochondrion: { widthMm: 20, heightMm: 9, color: '#e3b39e' },
  er: { widthMm: 22, heightMm: 13, color: '#b4cbe0' },
  golgi: { widthMm: 20, heightMm: 13, color: '#e2cd96' },
};
/** Outlines, points. */
const RIM_PT = 0.5;
const INNER_PT = 0.35;
/** The most subunits drawn in one filament; a longer one gets them farther apart. */
const MOST_BEADS = 900;

const fillOf = (paint: BioPaint, color: string): string => (paint.look === 'line' ? paint.paper : color);
const rimOf = (paint: BioPaint, color: string): string => (paint.look === 'line' ? paint.ink : darker(color, 0.45));

const K = 0.5523;
/** An oval about a point, turned by an angle. */
function oval(cx: number, cy: number, rx: number, ry: number, turn = 0): PathCommand[] {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const at = (x: number, y: number): [number, number] => [round3(cx + x * rx * c - y * ry * s), round3(cy + x * rx * s + y * ry * c)];
  const arc = (a: [number, number], b: [number, number], to: [number, number]): PathCommand => {
    const [p, q, e] = [at(...a), at(...b), at(...to)];
    return { op: 'C', x1: p[0], y1: p[1], x2: q[0], y2: q[1], x: e[0], y: e[1] };
  };
  const start = at(1, 0);
  return [{ op: 'M', x: start[0], y: start[1] }, arc([1, K], [K, 1], [0, 1]), arc([-K, 1], [-1, K], [-1, 0]), arc([-1, -K], [-K, -1], [0, -1]), arc([K, -1], [1, -K], [1, 0]), { op: 'Z' }];
}
const open = (points: readonly Readonly<Point>[]): PathCommand[] => points.map(([x, y], i) => ({ op: i ? ('L' as const) : ('M' as const), x: round3(x), y: round3(y) }));
/** A smooth closed outline through points. */
const loop = (points: readonly Readonly<Point>[]): PathCommand[] => linePath(lineThrough(points as Point[], true, true));

// ---- strands along a line ----------------------------------------------------------------------------------------

/** The length of one turn of DNA, one wave of RNA or one crossover of actin, mm. */
export function strandPitch(params: StrandPart['params']): number {
  if (params.pitchMm && params.pitchMm > 0) return Math.max(0.4, params.pitchMm);
  const w = params.widthMm;
  return round3(params.kind === 'dna' ? 2.6 * w : params.kind === 'rna' ? 2.4 * w : params.kind === 'actin' ? 3.9 * w : w / 3);
}

interface Along {
  /** Length of the line, mm. */
  length: number;
  /** The point at a distance from the start, moved `off` mm to the left of the way the line runs. */
  at: (s: number, off?: number) => Point;
  /** Points from one distance to another, each moved by `off(s)`. */
  run: (from: number, to: number, off: (s: number) => number) => Point[];
}
function along(points: StrandPart['params']['points'], step: number): Along {
  const walked = walkLine(lineThrough(points, true), step);
  const length = walked.length ? walked[walked.length - 1].at : 0;
  let i = 0;
  const at = (s: number, off = 0): Point => {
    const d = Math.min(length, Math.max(0, s));
    if (i >= walked.length - 1 || walked[i].at > d) i = 0;
    while (i < walked.length - 2 && walked[i + 1].at < d) i++;
    const [a, b] = [walked[i], walked[Math.min(walked.length - 1, i + 1)]];
    const t = b.at > a.at ? (d - a.at) / (b.at - a.at) : 0;
    const [ax, ay] = [a.along[0] + (b.along[0] - a.along[0]) * t, a.along[1] + (b.along[1] - a.along[1]) * t];
    const m = Math.hypot(ax, ay) || 1;
    return [a.point[0] + (b.point[0] - a.point[0]) * t + (ay / m) * off, a.point[1] + (b.point[1] - a.point[1]) * t - (ax / m) * off];
  };
  const run = (from: number, to: number, off: (s: number) => number): Point[] => {
    const [a, b] = [Math.max(0, from), Math.min(length, to)];
    if (b <= a) return [];
    const n = Math.max(1, Math.ceil((b - a) / step));
    return Array.from({ length: n + 1 }, (_, k) => {
      const s = a + ((b - a) * k) / n;
      return at(s, off(s));
    });
  };
  return { length, at, run };
}

function drawDna(p: StrandPart['params'], paint: BioPaint): BioPiece[] {
  const w = p.widthMm;
  const pitch = strandPitch(p);
  const cord = Math.max(0.25, 0.17 * w);
  const reach = Math.max(0, w / 2 - cord / 2);
  const line = along(p.points, Math.min(0.2, pitch / 48));
  // the two strands begin apart
  const wave = (s: number): number => reach * Math.cos((2 * Math.PI * s) / pitch);
  const first = p.color ?? STRAND_DEFAULTS.dna.color;
  const second = p.color2 ?? darker(first, 0.24);
  const out: BioPiece[] = [];
  // base pairs, under the strands: eight to a turn
  const rung = Math.max(0.12, 0.5 * cord);
  for (let j = 0; (j + 0.5) * (pitch / 8) < line.length; j++) {
    const s = (j + 0.5) * (pitch / 8);
    out.push({ commands: open([line.at(s, wave(s)), line.at(s, -wave(s))]), stroke: paint.look === 'line' ? paint.ink : lighter(first, 0.3), widthMm: rung, butt: true });
  }
  // from one widest place to the next the strands cross once: the one behind first, then the one in front
  const lap = Math.min(0.2, pitch / 48);
  for (let m = 0; m * (pitch / 2) < line.length - 1e-3; m++) {
    const [from, to] = [m * (pitch / 2) - (m ? lap : 0), (m + 1) * (pitch / 2)];
    const strands: [number, string][] = [
      [1, first],
      [-1, second],
    ];
    if (m % 2 === 0) strands.reverse();
    for (const [side, color] of strands) {
      const points = line.run(from, to, (s) => side * wave(s));
      if (points.length > 1) out.push({ commands: open(points), stroke: fillOf(paint, color), widthMm: cord, rim: rimOf(paint, color), rimPt: INNER_PT, butt: true });
    }
  }
  return out;
}

function drawRna(p: StrandPart['params'], paint: BioPaint): BioPiece[] {
  const w = p.widthMm;
  const pitch = strandPitch(p);
  const cord = Math.max(0.25, 0.2 * w);
  const swing = 0.14 * w;
  const color = p.color ?? STRAND_DEFAULTS.rna.color;
  const line = along(p.points, Math.min(0.2, pitch / 40));
  // the backbone runs along one side and waves a little; the bases stand on it and end at the other side
  const spine = (s: number): number => w / 2 - cord / 2 - swing + swing * Math.sin((2 * Math.PI * s) / pitch);
  const out: BioPiece[] = [];
  const tooth = Math.max(0.14, 0.6 * cord);
  for (let j = 0; (j + 0.5) * (pitch / 6) < line.length; j++) {
    const s = (j + 0.5) * (pitch / 6);
    out.push({ commands: open([line.at(s, spine(s)), line.at(s, -(w / 2 - tooth / 2))]), stroke: paint.look === 'line' ? paint.ink : lighter(color, 0.25), widthMm: tooth });
  }
  const points = line.run(0, line.length, spine);
  if (points.length > 1) out.push({ commands: open(points), stroke: fillOf(paint, color), widthMm: cord, rim: rimOf(paint, color), rimPt: INNER_PT });
  return out;
}

function drawActin(p: StrandPart['params'], paint: BioPaint): BioPiece[] {
  const w = p.widthMm;
  const d = 0.6 * w;
  const cross = strandPitch(p);
  const color = p.color ?? STRAND_DEFAULTS.actin.color;
  const line = along(p.points, 0.2);
  // two rows of subunits, each half a subunit ahead of the other, that wind about each other
  const step = Math.max(d / 2, line.length / MOST_BEADS);
  const beads: { at: Point; depth: number }[] = [];
  for (let i = 0; d / 2 + i * step <= line.length - d / 2 + 1e-6; i++) {
    const s = d / 2 + i * step;
    const row = i % 2 ? 1 : -1;
    const turn = (Math.PI * s) / cross;
    beads.push({ at: line.at(s, row * ((w - d) / 2) * Math.cos(turn)), depth: row * Math.sin(turn) });
  }
  return beads
    .map((b, i) => ({ ...b, i }))
    .sort((a, b) => a.depth - b.depth || a.i - b.i)
    .map((b) => ({ commands: oval(b.at[0], b.at[1], d / 2, d / 2), fill: fillOf(paint, b.depth < -0.35 ? darker(color, 0.1) : color), stroke: rimOf(paint, color), pt: INNER_PT }));
}

function drawMicrotubule(p: StrandPart['params'], paint: BioPaint): BioPiece[] {
  const w = p.widthMm;
  const d = w / 3;
  const first = p.color ?? STRAND_DEFAULTS.microtubule.color;
  const second = p.color2 ?? darker(first, 0.2);
  const line = along(p.points, 0.2);
  const out: BioPiece[] = [];
  // the tube behind the subunits, so that no paper shows between them
  const back = line.run(d * 0.3, line.length - d * 0.3, () => 0);
  if (back.length > 1 && paint.look !== 'line') out.push({ commands: open(back), stroke: rimOf(paint, first), widthMm: 2.6 * d, butt: true });
  // three rows of the tube are seen; along each the two kinds of subunit take turns, and each row is a little ahead of the one above
  const step = Math.max(d, (3 * line.length) / MOST_BEADS);
  for (const row of [-1, 1, 0]) {
    for (let i = 0; ; i++) {
      const s = d / 2 + (i + ((row + 1) * 0.3) % 1) * step;
      if (s > line.length - d / 2 + 1e-6) break;
      const at = line.at(s, row * d);
      out.push({ commands: oval(at[0], at[1], d / 2, d / 2), fill: fillOf(paint, i % 2 ? second : first), stroke: rimOf(paint, first), pt: INNER_PT });
    }
  }
  return out;
}

/** A strand as another kind: its width and its name follow, where they were the usual ones of its kind. */
export function withStrandKind<T extends { name: string; params: StrandPart['params'] }>(part: T, kind: StrandKind): T {
  const was = part.params.kind;
  if (was === kind) return part;
  const name = (k: StrandKind): string => STRAND_KINDS.find((s) => s.id === k)!.name;
  const usual = part.params.widthMm === STRAND_DEFAULTS[was].widthMm;
  const { pitchMm: _pitch, ...rest } = part.params;
  return { ...part, name: part.name === name(was) ? name(kind) : part.name, params: { ...rest, kind, widthMm: usual ? STRAND_DEFAULTS[kind].widthMm : part.params.widthMm } };
}
/** An organelle as another kind, as wide as before and as high as that kind usually is for its width. */
export function withOrganelleKind<T extends { name: string; params: OrganellePart['params'] }>(part: T, kind: OrganelleKind): T {
  const was = part.params.kind;
  if (was === kind) return part;
  const name = (k: OrganelleKind): string => ORGANELLE_KINDS.find((s) => s.id === k)!.name;
  const d = ORGANELLE_DEFAULTS[kind];
  return { ...part, name: part.name === name(was) ? name(kind) : part.name, params: { ...part.params, kind, heightMm: round3((part.params.widthMm * d.heightMm) / d.widthMm) } };
}

/** The pieces of a strand, from back to front, in the frame of its part. */
export function layoutStrand(params: StrandPart['params'], paint: BioPaint): BioPiece[] {
  if (params.points.length < 2 || !(params.widthMm > 0)) return [];
  if (params.kind === 'dna') return drawDna(params, paint);
  if (params.kind === 'rna') return drawRna(params, paint);
  if (params.kind === 'actin') return drawActin(params, paint);
  return drawMicrotubule(params, paint);
}
/** The box of a strand in its own frame: its line and half its width to each side. */
export function strandBox(params: StrandPart['params']): PartBox {
  const t = params.widthMm / 2;
  const points = walkLine(lineThrough(params.points, true), 0.5).map((w) => w.point);
  const [xs, ys] = [points.map((q) => q[0]), points.map((q) => q[1])];
  if (!points.length) return { x0: -t, y0: -t, x1: t, y1: t };
  return { x0: round3(Math.min(...xs) - t), y0: round3(Math.min(...ys) - t), x1: round3(Math.max(...xs) + t), y1: round3(Math.max(...ys) + t) };
}

// ---- organelles --------------------------------------------------------------------------------------------------

/** A closed band about a middle line, `half(t)` thick to each side at the share t of its length, with round ends. */
function band(middle: readonly Readonly<Point>[], half: (t: number) => number): PathCommand[] {
  const n = middle.length;
  const side = (sign: number): Point[] =>
    middle.map((m, i) => {
      const [a, b] = [middle[Math.max(0, i - 1)], middle[Math.min(n - 1, i + 1)]];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const h = half(i / (n - 1)) * sign;
      return [m[0] + ((b[1] - a[1]) / len) * h, m[1] - ((b[0] - a[0]) / len) * h];
    });
  const tip = (at: Readonly<Point>, from: Readonly<Point>, h: number): Point => {
    const len = Math.hypot(at[0] - from[0], at[1] - from[1]) || 1;
    return [at[0] + ((at[0] - from[0]) / len) * h, at[1] + ((at[1] - from[1]) / len) * h];
  };
  return loop([...side(1), tip(middle[n - 1], middle[n - 2], half(1)), ...side(-1).reverse(), tip(middle[0], middle[1], half(0))]);
}

function drawNucleus(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const t = Math.max(0.5, 0.055 * Math.min(w, h));
  const [rx, ry] = [w / 2, h / 2];
  const rim = rimOf(paint, color);
  // what is inside, out to the middle of the envelope, so that the pores open onto it
  const out: BioPiece[] = [{ commands: oval(0, 0, rx - t / 2, ry - t / 2), fill: fillOf(paint, color) }];
  // the envelope: two membranes, in stretches with a pore between each two
  const pores = Math.max(5, Math.min(12, Math.round((Math.PI * (rx + ry)) / 9)));
  const gap = Math.min(0.5, (0.9 * t) / Math.max(rx, ry)) / 2;
  for (let k = 0; k < pores; k++) {
    const [from, to] = [(2 * Math.PI * k) / pores + gap + 0.4, (2 * Math.PI * (k + 1)) / pores - gap + 0.4];
    const steps = 10;
    const arc = (r: number): Point[] => Array.from({ length: steps + 1 }, (_, i) => {
      const a = from + ((to - from) * i) / steps;
      return [(rx - r) * Math.cos(a), (ry - r) * Math.sin(a)];
    });
    out.push({ commands: [...open([...arc(0), ...arc(t).reverse()]), { op: 'Z' }], fill: fillOf(paint, lighter(color, 0.5)), stroke: rim, pt: INNER_PT });
  }
  const size = 0.15 * Math.min(w, h);
  out.push({ commands: oval(-0.14 * w, 0.1 * h, size * 1.1, size, -0.3), fill: fillOf(paint, darker(color, 0.22)), ...(paint.look === 'line' ? { stroke: paint.ink, pt: INNER_PT } : {}) });
  return out;
}

function drawMitochondrion(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  const out: BioPiece[] = [{ commands: linePath(boxLine(w, h, Math.min(w, h) / 2)), fill: fillOf(paint, lighter(color, 0.5)), stroke: rim, pt: RIM_PT }];
  // the inner membrane, with folds that reach in from one long side and from the other by turns. It is laid
  // out lying down, and stood up for a mitochondrion that is higher than wide.
  const tall = h > w;
  const [long, short] = tall ? [h, w] : [w, h];
  const hi = short / 2 - Math.max(0.4, 0.1 * short);
  const xs = long / 2 - short / 2;
  if (hi <= 0.2) return out;
  const fold = 0.085 * short;
  const depth = 1.25 * hi;
  const space = 0.52 * short;
  const count = Math.floor((2 * xs) / space);
  const points: Point[] = [[-xs, -hi]];
  const finger = (x: number, side: number, dir: number): void => {
    if (Math.abs(x) > xs - fold * 2) return;
    for (const [dx, dy] of [[-1.7, 0], [-1, 0.55], [0, 1], [1, 0.55], [1.7, 0]]) points.push([x + dir * dx * fold, side * (hi - dy * depth)]);
  };
  for (let k = 0; k < count; k++) finger(-xs + (k + 0.3) * space, -1, 1);
  points.push([xs, -hi]);
  for (const deg of [-60, -30, 0, 30, 60]) points.push([xs + hi * Math.cos((deg * Math.PI) / 180), hi * Math.sin((deg * Math.PI) / 180)]);
  points.push([xs, hi]);
  for (let k = count - 1; k >= 0; k--) finger(-xs + (k + 0.8) * space, 1, -1);
  points.push([-xs, hi]);
  for (const deg of [60, 30, 0, -30, -60]) points.push([-xs - hi * Math.cos((deg * Math.PI) / 180), hi * Math.sin((deg * Math.PI) / 180)]);
  out.push({ commands: loop(tall ? points.map(([x, y]): Point => [y, x]) : points), fill: fillOf(paint, color), stroke: rim, pt: INNER_PT });
  return out;
}

function drawEr(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  const out: BioPiece[] = [];
  const sacs = 4;
  const half = 0.085 * h;
  const dot = Math.max(0.16, 0.03 * h);
  const lengths = [1, 0.9, 0.78, 0.6];
  for (let k = 0; k < sacs; k++) {
    const y = -h / 2 + dot * 2 + half * 1.6 + (k * (h - dot * 2 - half * 3.2)) / (sacs - 1);
    const length = (w - 2 * half) * lengths[k];
    const x0 = -w / 2 + half;
    const middle: Point[] = Array.from({ length: 25 }, (_, i) => {
      const x = x0 + (length * i) / 24;
      return [x, y + 0.05 * h * Math.sin((2 * Math.PI * x) / (0.55 * w) + k * 1.3)];
    });
    out.push({ commands: band(middle, () => half), fill: fillOf(paint, lighter(color, 0.2)), stroke: rim, pt: INNER_PT });
    // ribosomes on the two upper sacs: the rough part
    if (k < 2) {
      for (let i = 1; i < 24; i += 2) out.push({ commands: oval(middle[i][0], middle[i][1] - half - dot * 0.9, dot, dot), fill: paint.look === 'line' ? paint.ink : darker(color, 0.5) });
    }
  }
  return out;
}

function drawGolgi(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  const out: BioPiece[] = [];
  const lengths = [0.9, 0.96, 0.9, 0.78, 0.6];
  lengths.forEach((share, k) => {
    const y = -0.34 * h + k * 0.145 * h;
    const length = w * share - 0.16 * h;
    const middle: Point[] = Array.from({ length: 21 }, (_, i) => {
      const u = (2 * i) / 20 - 1;
      return [(u * length) / 2, y - 0.09 * h * (u * u - 0.4)];
    });
    // each sac is swollen at its ends
    out.push({ commands: band(middle, (t) => 0.042 * h * (1 + 0.7 * Math.pow(2 * t - 1, 4))), fill: fillOf(paint, lighter(color, 0.15)), stroke: rim, pt: INNER_PT });
  });
  // vesicles that leave from the last sac
  const r = 0.05 * h;
  for (const [x, y, k] of [[-0.24, 0.4, 1], [0.04, 0.43, 0.85], [0.27, 0.39, 1.1], [0.41, 0.24, 0.8], [-0.42, 0.26, 0.9]] as const) {
    out.push({ commands: oval(x * w, y * h, r * k, r * k), fill: fillOf(paint, lighter(color, 0.15)), stroke: rim, pt: INNER_PT });
  }
  return out;
}

/** The pieces of an organelle, from back to front, in the frame of its part: its box is its width by its height. */
export function layoutOrganelle(params: OrganellePart['params'], paint: BioPaint): BioPiece[] {
  const { widthMm: w, heightMm: h } = params;
  if (!(w > 0) || !(h > 0)) return [];
  const color = params.color ?? ORGANELLE_DEFAULTS[params.kind].color;
  if (params.kind === 'nucleus') return drawNucleus(w, h, color, paint);
  if (params.kind === 'mitochondrion') return drawMitochondrion(w, h, color, paint);
  if (params.kind === 'er') return drawEr(w, h, color, paint);
  return drawGolgi(w, h, color, paint);
}
