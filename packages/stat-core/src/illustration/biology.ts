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

// The mitochondrion, the ER and the Golgi are drawn the way textbooks and icon sets draw them: rounded, uneven
// shapes, a membrane with what it holds in a second tone, and never two folds or sacs quite alike.

/** Unevenness that is the same each time: a number from -1 to 1 for a place in a row. */
const UNEVEN = [0.15, -0.7, 0.55, -0.2, 0.9, -0.85, 0.35, -0.45, 0.7, -0.05, -0.6, 0.25, 0.8, -0.3];
const uneven = (i: number): number => UNEVEN[((i % UNEVEN.length) + UNEVEN.length) % UNEVEN.length];

/** The outline of a flat sac about a middle line: half(t) to each side at the share t of its length (and grow more), round at both ends. */
function sacOutline(middle: readonly Readonly<Point>[], half: (t: number) => number, grow = 0): Point[] {
  const n = middle.length;
  const along = (i: number): Point => {
    const [a, b] = [middle[Math.max(0, i - 1)], middle[Math.min(n - 1, i + 1)]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  };
  const side = (sign: number): Point[] =>
    middle.map((m, i): Point => {
      const [dx, dy] = along(i);
      const r = (half(i / (n - 1)) + grow) * sign;
      return [m[0] + dy * r, m[1] - dx * r];
    });
  // about an end, from one side to the other
  const cap = (i: number): Point[] => {
    const [dx, dy] = along(i);
    const out = i ? 1 : -1;
    const r = half(i ? 1 : 0) + grow;
    return [30, 60, 90, 120, 150].map((deg): Point => {
      const a = (deg * Math.PI) / 180;
      const [c, d] = [Math.cos(a) * out, Math.sin(a) * out];
      return [middle[i][0] + (dy * c + dx * d) * r, middle[i][1] + (-dx * c + dy * d) * r];
    });
  };
  return [...side(1), ...cap(n - 1), ...side(-1).reverse(), ...cap(0)];
}

/** Places along a closed outline, evenly apart by about a distance. */
function aroundOutline(outline: readonly Readonly<Point>[], space: number): Point[] {
  const n = outline.length;
  const lengths = outline.map((p, i) => Math.hypot(outline[(i + 1) % n][0] - p[0], outline[(i + 1) % n][1] - p[1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const count = Math.max(4, Math.round(total / space));
  const out: Point[] = [];
  let [i, gone] = [0, 0];
  for (let k = 0; k < count; k++) {
    const at = (k * total) / count;
    while (i < n - 1 && gone + lengths[i] < at) gone += lengths[i++];
    const t = lengths[i] ? (at - gone) / lengths[i] : 0;
    const [p, q] = [outline[i], outline[(i + 1) % n]];
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}

function drawMitochondrion(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  const out: BioPiece[] = [{ commands: linePath(boxLine(w, h, Math.min(w, h) / 2)), fill: fillOf(paint, lighter(color, 0.55)), stroke: rim, pt: RIM_PT }];
  // The matrix is one rounded shape within the inner membrane. The cristae are folds that reach into it from one
  // long side and from the other by turns, past the middle, each narrowing to a round tip and none quite like
  // the next. It is laid out lying down, and stood up when it is higher than wide.
  const tall = h > w;
  const [long, short] = tall ? [h, w] : [w, h];
  const hi = 0.415 * short;
  const xs = long / 2 - short / 2;
  if (!(hi > 0)) return out;
  // how far from the middle line the inner membrane runs where it is not folded in
  const edge = (x: number): number => (Math.abs(x) <= xs ? hi : Math.sqrt(Math.max(0, hi * hi - (Math.abs(x) - xs) ** 2)));
  const mouth = 0.075 * short;
  const tip = 0.045 * short;
  const apart = 0.27 * short;
  const count = Math.floor((2 * (xs + 0.3 * hi)) / apart) + 1;
  // a fold from the upper side, from left to right
  const fold = (j: number): Point[] => {
    const x0 = (j - (count - 1) / 2) * apart;
    const lean = 0.05 * short * uneven(j + 5);
    const end = hi * (0.22 + 0.13 * uneven(j));
    const top = (x: number): number => -edge(x);
    const half = (top(x0) + end) / 2;
    const [cx, cy] = [x0 + lean, end - tip];
    return [
      [x0 - 1.9 * mouth, top(x0 - 1.9 * mouth)],
      [x0 - mouth, top(x0 - mouth) + 0.6 * mouth],
      [x0 - 0.72 * mouth + lean / 2, half],
      [cx - tip, cy],
      [cx - 0.7 * tip, cy + 0.7 * tip],
      [cx, cy + tip],
      [cx + 0.7 * tip, cy + 0.7 * tip],
      [cx + tip, cy],
      [x0 + 0.72 * mouth + lean / 2, half],
      [x0 + mouth, top(x0 + mouth) + 0.6 * mouth],
      [x0 + 1.9 * mouth, top(x0 + 1.9 * mouth)],
    ];
  };
  const [upper, lower]: [Point[], Point[]] = [[], []];
  for (let j = 0; j < count; j++) {
    if (j % 2) lower.push(...fold(j).map(([x, y]): Point => [x, -y]));
    else upper.push(...fold(j));
  }
  // the round ends, where no fold is in the way
  const ends = (list: Point[]): [number, number] => (list.length ? [list[0][0], list[list.length - 1][0]] : [0, 0]);
  const [upperEnds, lowerEnds] = [ends(upper), ends(lower)];
  const round = (side: 1 | -1): Point[] =>
    [-80, -60, -40, -20, 0, 20, 40, 60, 80]
      .map((deg): Point => [side * (xs + hi * Math.cos((deg * Math.PI) / 180)), side * hi * Math.sin((deg * Math.PI) / 180)])
      .filter(([x, y]) => {
        const [first, last] = y < 0 ? upperEnds : lowerEnds;
        return side > 0 ? x > last + 0.3 * mouth : x < first - 0.3 * mouth;
      });
  const outline = [...upper, ...round(1), ...lower.reverse(), ...round(-1)];
  out.push({ commands: loop(tall ? outline.map(([x, y]): Point => [y, x]) : outline), fill: fillOf(paint, color), stroke: rim, pt: INNER_PT });
  return out;
}

/** The sacs of the ER: the row from the outer one, from where to where along the row (-1 to 1), and how swollen each end is. */
const ER_SACS: [row: number, from: number, to: number, startBulb: number, endBulb: number][] = [
  [0, -0.62, 1, 0.2, 1],
  [1, -1, 0.16, 0.9, 0.1],
  [1, 0.44, 0.88, 0.4, 0.6],
  [2, -0.82, -0.6, 0.6, 0.6],
  [2, -0.34, 0.96, 0.2, 0.9],
  [3, -0.9, 0.52, 0.8, 0.3],
];

function drawEr(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  // Rough ER: long flat sacs in rows that bend the same way, as about a nucleus, with ends that do not line up,
  // a little wavy and swollen here and there, and ribosomes all about each one. Laid out lying down, with the
  // hollow side below; stood up when it is higher than wide.
  const tall = h > w;
  const [long, short] = tall ? [h, w] : [w, h];
  // The rows are arcs about one middle, so that they keep their distance from each other. From the box follow
  // half the thickness of a sac (t), the distance from row to row, and how far out the outer row runs.
  const bend = Math.min(0.25, (0.6 * short) / long);
  const angle = 2 * Math.atan(bend);
  const t = (short - (long / 2) * bend) / (12.3 * Math.cos(angle) + 4.3 - 2.15 * bend);
  if (!(t > 0)) return [];
  const dot = 0.26 * t;
  const border = 2.15 * t;
  const pitch = 4.1 * t;
  const outer = (long / 2 - border) / Math.sin(angle);
  const middleY = -short / 2 + border + outer;
  const place = (p: Point): Point => (tall ? [p[1], p[0]] : p);
  const out: BioPiece[] = [];
  const dots: PathCommand[] = [];
  const bump = (v: number): number => Math.exp(-((v / 0.2) ** 2));
  ER_SACS.forEach(([row, start, end, startBulb, endBulb], k) => {
    const steps = Math.max(6, Math.round((end - start) * 22));
    const middle = Array.from({ length: steps + 1 }, (_, i): Point => {
      const u = start + ((end - start) * i) / steps;
      const r = outer - row * pitch + 0.3 * t * Math.sin(2.6 * Math.PI * u + 1.7 * row);
      return place([r * Math.sin(u * angle), middleY - r * Math.cos(u * angle)]);
    });
    const half = (v: number): number => t * Math.min(1.35, 0.82 + 0.5 * startBulb * bump(v) + 0.5 * endBulb * bump(1 - v) + 0.1 * Math.sin(7 * v + k));
    out.push({ commands: loop(sacOutline(middle, half)), fill: fillOf(paint, lighter(color, 0.55)), stroke: rim, pt: INNER_PT });
    if (paint.look !== 'line') out.push({ commands: loop(sacOutline(middle, (v) => half(v) - 0.4 * t)), fill: color });
    for (const [x, y] of aroundOutline(sacOutline(middle, half, 1.8 * dot), 4.2 * dot)) dots.push(...oval(x, y, dot, dot));
  });
  out.push({ commands: dots, fill: paint.look === 'line' ? paint.ink : darker(color, 0.5) });
  return out;
}

/** The sacs of a Golgi: the row from the hollow side, from where to where (-1 to 1), and how deep the row bows. */
const GOLGI_SACS: [row: number, from: number, to: number, bow: number][] = [
  [0, -0.48, 0.46, 0.28],
  [1, -0.7, 0.74, 0.25],
  [2, -0.92, 0.88, 0.2],
  [3, -1, 1, 0.14],
  [4, -0.8, -0.1, 0.05],
  [4, 0.04, 0.68, 0.05],
];

function drawGolgi(w: number, h: number, color: string, paint: BioPaint): BioPiece[] {
  const rim = rimOf(paint, color);
  // A stack of bowed sacs, each thin in its middle and swollen at its ends: short and deeply bowed at the
  // hollow face, longer and flatter toward the other, where the last one is in two pieces. Vesicles sit off
  // the ends and in the hollow. Laid out lying down with the hollow face up; stood up when higher than wide.
  const tall = h > w;
  const [long, short] = tall ? [h, w] : [w, h];
  const depth = short / 1.087;
  const pitch = 0.16 * depth;
  const thin = 0.19 * pitch;
  const bulb = 0.52 * pitch;
  const reach = long / 2 - 1.05 * bulb;
  const base = short / 2 - bulb;
  const place = (p: Point): Point => (tall ? [p[1], p[0]] : p);
  const membrane = fillOf(paint, lighter(color, 0.55));
  const out: BioPiece[] = [];
  const rowY = (row: number): number => base - (4 - row) * pitch;
  GOLGI_SACS.forEach(([row, start, end, bow], k) => {
    const widest = row === 4 ? 1 : Math.max(Math.abs(start), Math.abs(end));
    const steps = Math.max(8, Math.round((end - start) * 16));
    const middle = Array.from({ length: steps + 1 }, (_, i): Point => {
      const u = start + ((end - start) * i) / steps;
      return place([u * reach, rowY(row) - bow * depth * (u / widest) ** 2 + 0.012 * depth * u * uneven(row + 2)]);
    });
    const swollen = bulb * (row === 4 ? 0.62 : 0.86 + 0.14 * uneven(k));
    const half = (v: number): number => thin + (swollen - thin) * Math.abs(2 * v - 1) ** 3.2;
    out.push({ commands: loop(sacOutline(middle, half)), fill: membrane, stroke: rim, pt: INNER_PT });
    if (paint.look !== 'line') out.push({ commands: loop(sacOutline(middle, (v) => half(v) - 0.42 * thin)), fill: color });
  });
  const tipY = (row: number): number => rowY(row) - GOLGI_SACS[row][3] * depth;
  const vesicles: [number, number, number][] = [
    [-0.46 * reach - 2.3 * bulb, tipY(0) + 0.5 * bulb, 0.8],
    [0.46 * reach + 2.2 * bulb, tipY(0) - 0.1 * bulb, 0.65],
    [-0.06 * reach, rowY(0) - 0.2 * depth, 0.75],
    [0.72 * reach + 2.2 * bulb, tipY(1) + 0.2 * bulb, 0.6],
    [-0.8 * reach - 2 * bulb, rowY(4) - 0.5 * bulb, 0.7],
  ];
  for (const [x, y, size] of vesicles) {
    const [cx, cy] = place([x, y]);
    out.push({ commands: oval(cx, cy, bulb * size, bulb * size), fill: membrane, stroke: rim, pt: INNER_PT });
    if (paint.look !== 'line') out.push({ commands: oval(cx, cy, bulb * size - 0.42 * thin, bulb * size - 0.42 * thin), fill: color });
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
