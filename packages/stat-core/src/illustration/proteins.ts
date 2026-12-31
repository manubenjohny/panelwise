/**
 * Ready protein shapes, drawn from a few numbers to the convention of textbooks: a receptor of seven helices,
 * a G protein of three subunits, a receptor with one helix, a channel opened by a ligand, a transporter, a
 * pump, an antibody, a Fab, a nanobody and the barrel of a fluorescent protein. They are schematics: what a
 * reader takes for the thing at a glance, not a model of it.
 *
 * Every kind is designed at its usual size, in mm about the middle of its box, with the outside of the cell
 * at the top; another size stretches the design. Each layout gives pieces from back to front. Only solid
 * paint is used, so every export shows the same picture.
 */

import type { PathCommand, SceneNode } from '../scene/types.js';
import { PT_TO_MM } from '../scene/types.js';
import type { ProteinKind, ProteinPart } from '../schema/illustration-types.js';
import { darker, lighter } from '../structure/draw-colors.js';
import { round3 } from '../structure/draw-paths.js';
import type { BioPaint, BioPiece } from './biology.js';
import { boxLine, linePath, lineThrough, type Line, type Point } from './part-geometry.js';
import { silhouetteOfNodes } from './silhouette.js';

type Params = ProteinPart['params'];
export type ProteinForm = NonNullable<Params['form']>;

export const PROTEIN_KINDS: { id: ProteinKind; name: string; forms?: { id: ProteinForm; name: string }[] }[] = [
  { id: 'gpcr', name: 'Seven-helix receptor' },
  { id: 'g-protein', name: 'G protein' },
  { id: 'receptor', name: 'Single-pass receptor' },
  { id: 'ligand-channel', name: 'Ligand-gated channel', forms: [{ id: 'closed', name: 'Closed' }, { id: 'open', name: 'Open' }] },
  { id: 'transporter', name: 'Transporter', forms: [{ id: 'outward', name: 'Open to the outside' }, { id: 'inward', name: 'Open to the inside' }] },
  { id: 'pump', name: 'Pump' },
  { id: 'igg', name: 'Antibody (IgG)' },
  { id: 'fab', name: 'Fab' },
  { id: 'nanobody', name: 'Nanobody' },
  { id: 'barrel', name: 'Fluorescent protein' },
];
/**
 * The usual size and color of each kind. `band`: for a kind that sits in a membrane, where the membrane
 * crosses it at this size: mm from the middle of the box down to the middle of the membrane.
 */
export const PROTEIN_DEFAULTS: Record<ProteinKind, { widthMm: number; heightMm: number; color: string; band?: number }> = {
  gpcr: { widthMm: 16.4, heightMm: 11, color: '#7fa6c9', band: 0 },
  'g-protein': { widthMm: 11, heightMm: 6.6, color: '#e2a45c' },
  receptor: { widthMm: 5.6, heightMm: 21, color: '#8fb98a', band: 2.5 },
  'ligand-channel': { widthMm: 12, heightMm: 13, color: '#b79ad0', band: 2.3 },
  transporter: { widthMm: 11, heightMm: 10, color: '#e3b07a', band: 0 },
  pump: { widthMm: 11, heightMm: 15, color: '#d99a9a', band: -4.4 },
  igg: { widthMm: 14, heightMm: 13.6, color: '#7f9fc9' },
  fab: { widthMm: 3.8, heightMm: 6.8, color: '#7f9fc9' },
  nanobody: { widthMm: 2.4, heightMm: 4.2, color: '#6fb0a8' },
  barrel: { widthMm: 4.4, heightMm: 6.2, color: '#7cc36e' },
};
/** The colors of fluorescent proteins that are offered beside the usual green. */
export const BARREL_COLORS: { name: string; color: string }[] = [
  { name: 'Green', color: '#7cc36e' },
  { name: 'Cyan', color: '#6ec3d8' },
  { name: 'Yellow', color: '#e8d45a' },
  { name: 'Red', color: '#e0736f' },
  { name: 'Blue', color: '#7d93e0' },
];

/** Outlines, points. */
const RIM_PT = 0.5;
const INNER_PT = 0.35;
/** The width of a stretch of chain between domains: a loop, a tail, a hinge, mm. */
const CHAIN_MM = 0.42;
const K = 0.5523;

const fillOf = (paint: BioPaint, color: string): string => (paint.look === 'line' ? paint.paper : color);
const rimOf = (paint: BioPaint, color: string): string => (paint.look === 'line' ? paint.ink : darker(color, 0.45));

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
/** A smooth line through points. */
const smooth = (points: readonly Readonly<Point>[], closed = false): PathCommand[] => linePath(lineThrough(points as Point[], true, closed));
/** A box with round corners about a point, turned by an angle: one domain of a chain. */
function block(cx: number, cy: number, w: number, h: number, corner: number, turn = 0): PathCommand[] {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return linePath(boxLine(w, h, corner), ([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

interface Tones {
  fill: (lighten?: number) => string;
  rim: string;
  /** A filled shape with its outline. */
  solid: (commands: PathCommand[], lighten?: number) => BioPiece;
  /** A stretch of chain: a line of a width, with an outline along both sides. */
  chain: (commands: PathCommand[], lighten?: number) => BioPiece;
  /** A thin line inside a shape. */
  inner: (commands: PathCommand[]) => BioPiece;
  /** An area of the color of the paper, without an outline: the pore or the cavity between two halves, where nothing of what lies behind is to show. */
  empty: (commands: PathCommand[]) => BioPiece;
}
function tonesOf(color: string, paint: BioPaint): Tones {
  const fill = (lighten = 0): string => fillOf(paint, lighten > 0 ? lighter(color, lighten) : lighten < 0 ? darker(color, -lighten) : color);
  const rim = rimOf(paint, color);
  return {
    fill,
    rim,
    solid: (commands, lighten) => ({ commands, fill: fill(lighten), stroke: rim, pt: RIM_PT }),
    chain: (commands, lighten = 0.18) => ({ commands, stroke: fill(lighten), widthMm: CHAIN_MM, rim, rimPt: INNER_PT }),
    inner: (commands) => ({ commands, stroke: rim, pt: INNER_PT }),
    empty: (commands) => ({ commands, fill: paint.paper }),
  };
}

/**
 * A helix as a cylinder that stands upright, seen a little from above: its side with the front of its lower
 * end, and its upper end as a flat oval of a lighter tone.
 */
function cylinder(t: Tones, cx: number, top: number, bottom: number, rx: number, ry: number): BioPiece[] {
  const side: PathCommand[] = [
    { op: 'M', x: round3(cx - rx), y: round3(top) },
    { op: 'L', x: round3(cx - rx), y: round3(bottom) },
    { op: 'C', x1: round3(cx - rx), y1: round3(bottom + K * ry), x2: round3(cx - K * rx), y2: round3(bottom + ry), x: round3(cx), y: round3(bottom + ry) },
    { op: 'C', x1: round3(cx + K * rx), y1: round3(bottom + ry), x2: round3(cx + rx), y2: round3(bottom + K * ry), x: round3(cx + rx), y: round3(bottom) },
    { op: 'L', x: round3(cx + rx), y: round3(top) },
    { op: 'C', x1: round3(cx + rx), y1: round3(top - K * ry), x2: round3(cx + K * rx), y2: round3(top - ry), x: round3(cx), y: round3(top - ry) },
    { op: 'C', x1: round3(cx - K * rx), y1: round3(top - ry), x2: round3(cx - rx), y2: round3(top - K * ry), x: round3(cx - rx), y: round3(top) },
    { op: 'Z' },
  ];
  return [t.solid(side), t.solid(oval(cx, top, rx, ry), 0.42)];
}

// ---- in a membrane -------------------------------------------------------------------------------------------------

/**
 * Seven helices side by side through the membrane, joined by loops in turn inside and outside, with the start
 * of the chain outside and its end inside. After the last helix the chain runs a short way along the inner
 * face of the membrane, where a lipid anchor stands, and then down into the cell.
 */
function drawGpcr(t: Tones): BioPiece[] {
  const [pitch, rx, ry, top, bottom] = [1.95, 0.72, 0.27, -2.6, 2.6];
  const x = (i: number): number => (i - 3) * pitch - 1.15;
  // a loop from one helix to the next, `reach` mm beyond the ends of the helices
  const arch = (a: number, b: number, y: number, reach: number): PathCommand[] => [
    { op: 'M', x: round3(x(a)), y },
    { op: 'C', x1: round3(x(a)), y1: round3(y + reach / 0.75), x2: round3(x(b)), y2: round3(y + reach / 0.75), x: round3(x(b)), y },
  ];
  const out: BioPiece[] = [];
  // inside the cell: behind the helices, as they leave the lower ends
  out.push(t.chain(arch(0, 1, bottom, 1.4)), t.chain(arch(2, 3, bottom, 1.5)), t.chain(arch(4, 5, bottom, 2.3)));
  const end = x(6);
  out.push(t.chain(smooth([[end, bottom], [end + 0.55, bottom + 0.75], [end + 1.5, bottom + 0.9], [end + 2.5, bottom + 0.95], [end + 3.05, bottom + 1.55], [end + 2.35, bottom + 2.05], [end + 3.1, bottom + 2.6]])));
  for (let i = 0; i < 7; i++) out.push(...cylinder(t, x(i), top, bottom, rx, ry));
  // outside: out of the upper ends
  out.push(t.chain(arch(1, 2, top, -1.5)), t.chain(arch(3, 4, top, -2)), t.chain(arch(5, 6, top, -1.4)));
  out.push(t.chain(smooth([[x(0), top], [x(0) - 0.5, top - 1.1], [x(0) + 0.35, top - 1.9], [x(0) - 0.6, top - 2.65]])));
  return out;
}

/** One helix through the membrane, with two lobes that bind the ligand outside and a kinase of two lobes inside. */
function drawReceptor(t: Tones): BioPiece[] {
  return [
    t.chain(open([[0, -2.1], [0, 0]])),
    t.chain(open([[0, 5], [0, 6.2]])),
    t.solid(oval(0, -3.95, 2.25, 2.1), 0.16),
    t.solid(oval(0, -8.1, 2.6, 2.3)),
    ...cylinder(t, 0, 0, 5, 0.85, 0.3),
    t.solid(oval(0, 7, 1.75, 1.15), 0.16),
    t.solid(oval(0, 8.95, 2.5, 1.5)),
  ];
}

/**
 * A channel opened by a ligand, cut open: two subunits with the pore between them, a wide mouth outside
 * where the ligand binds, and a gate at the height of the membrane that is shut or open.
 */
function drawLigandChannel(t: Tones, form: ProteinForm | undefined): BioPiece[] {
  const g = form === 'open' ? 0.85 : 0.1;
  const left: Point[] = [
    [-3.5, -6.45],
    [-2.0, -6.2],
    [-1.55, -4.2],
    [-1.35, -1.6],
    [-g, 0.7],
    [-g, 3.7],
    [-g - 0.75, 5.6],
    [-1.7, 6.45],
    [-3.6, 6.45],
    [-4.35, 5],
    [-4.25, 0.2],
    [-5.55, -2.1],
    [-5.85, -4.5],
    [-4.95, -6.1],
  ];
  const pore: Point[] = [[-2.3, -5.6], [2.3, -5.6], [2.3, 6], [-2.3, 6]];
  return [t.empty([...open(pore), { op: 'Z' }]), t.solid(smooth(left, true)), t.solid(smooth(left.map(([x, y]): Point => [-x, y]).reverse(), true), 0.14)];
}

/**
 * A transporter of two halves that rock: open to one side of the membrane and shut to the other, with the
 * place where the substrate binds between them.
 */
function drawTransporter(t: Tones, form: ProteinForm | undefined): BioPiece[] {
  const inward = form === 'inward';
  const [bw, bh] = [3.6, 9];
  const lean = ((inward ? 1 : -1) * 12 * Math.PI) / 180;
  const [c, s] = [Math.cos(lean), Math.sin(lean)];
  // the left half as it stands upright: its inner face is hollow in the middle
  const half: Point[] = [[-1.8, -3.6], [-0.9, -4.5], [0.9, -4.5], [1.8, -3.5], [1.2, -1.3], [0.95, 0], [1.2, 1.3], [1.8, 3.5], [0.9, 4.5], [-0.9, 4.5], [-1.8, 3.6], [-1.95, 0]];
  const cx = 0.1 + (bw / 2) * c + (bh / 2 - 1) * Math.abs(s);
  const left = half.map(([x, y]): Point => [-cx + x * c - y * s, x * s + y * c]);
  const mouth = inward ? 1 : -1;
  const cavity: Point[] = [[-2.6, 4 * mouth], [2.6, 4 * mouth], [1, -4 * mouth], [-1, -4 * mouth]];
  return [t.empty([...open(cavity), { op: 'Z' }]), t.solid(smooth(left, true)), t.solid(smooth(left.map(([x, y]): Point => [-x, y]).reverse(), true), 0.14)];
}

/** A pump: a body of helices in the membrane, and a head of three lobes in the cell, where ATP is split. */
function drawPump(t: Tones): BioPiece[] {
  const lines = [-1.7, 0, 1.7].map((x) => t.inner(open([[x, -6.5], [x, -2.3]])));
  return [t.solid(oval(-2.2, 4.3, 3.1, 3), 0.22), t.solid(oval(2.7, 1.6, 2.5, 2.1), 0.1), t.solid(oval(0, 0.1, 2.3, 1.9), -0.08), t.solid(block(0, -4.4, 6.8, 5.6, 1)), ...lines];
}

// ---- in solution ---------------------------------------------------------------------------------------------------

/** Three subunits: a large one, and a pair of a middle and a small one that stay together. */
function drawGProtein(t: Tones): BioPiece[] {
  return [t.solid(oval(2.3, -0.75, 2.3, 2.3), 0.26), t.solid(oval(3.35, 1.9, 1.9, 1.15, -0.35), -0.12), t.solid(oval(-2.1, 0, 3.3, 3.05))];
}

/** The size of one domain of an antibody, mm: across the chain, along it, the round of its corners; and the space between two. */
const DOMAIN = { across: 1.75, along: 3.2, corner: 0.55, space: 0.2 };

/**
 * An antibody as a Y of domains: two heavy chains of four domains each, side by side in the stem and apart in
 * the arms, and a light chain of two domains along the outside of each arm. The domains at the tips, which
 * bind the antigen, are a tone deeper.
 */
function drawIgg(t: Tones): BioPiece[] {
  const { across, along, corner, space } = DOMAIN;
  const spread = (35 * Math.PI) / 180;
  const half = across / 2 + space / 2;
  // where the arms leave the stem
  const fork = -0.92;
  const out: BioPiece[] = [];
  const blocks: BioPiece[] = [];
  for (const side of [-1, 1]) {
    // the stem: two domains, the lower one at the foot
    const stemTop = fork + 1;
    blocks.push(t.solid(block(side * half, stemTop + along / 2, across, along, corner)), t.solid(block(side * half, stemTop + 1.5 * along + space, across, along, corner)));
    // the arm, away from the middle and up
    const [dx, dy] = [side * Math.sin(spread), -Math.cos(spread)];
    const [nx, ny] = [side * Math.cos(spread), Math.sin(spread)];
    const on = (d: number, off = 0): Point => [side * half + dx * d + nx * off, fork + dy * d + ny * off];
    const turn = side * spread;
    const beside = across + space;
    // the hinge, and the bridge from the heavy chain to the light one
    out.push(t.chain(open([[side * half, stemTop + 0.3], [side * half, fork], on(0.5)]), 0));
    out.push(t.inner(open([on(0.55), on(0.55, beside)])));
    const [first, second] = [0.2 + along / 2, 0.2 + 1.5 * along + space];
    blocks.push(t.solid(block(...on(first), across, along, corner, turn)), t.solid(block(...on(second), across, along, corner, turn), -0.16));
    blocks.push(t.solid(block(...on(first, beside), across, along, corner, turn), 0.45), t.solid(block(...on(second, beside), across, along, corner, turn), 0.24));
  }
  // the bridges between the two heavy chains at the hinge
  out.push(t.inner(open([[-half, fork + 0.35], [half, fork + 0.35]])), t.inner(open([[-half, fork + 0.75], [half, fork + 0.75]])));
  return [...out, ...blocks];
}

/** One arm of an antibody: the two upper domains of a heavy chain beside a light chain. */
function drawFab(t: Tones): BioPiece[] {
  const { across, along, corner, space } = DOMAIN;
  const x = across / 2 + space / 2;
  const y = along / 2 + space / 2;
  return [
    t.inner(open([[-x, y + along / 2 - 0.5], [x, y + along / 2 - 0.5]])),
    t.solid(block(-x, y, across, along, corner)),
    t.solid(block(-x, -y, across, along, corner), -0.16),
    t.solid(block(x, y, across, along, corner), 0.45),
    t.solid(block(x, -y, across, along, corner), 0.24),
  ];
}

/** One domain alone, with the three loops that bind at its tip. */
function drawNanobody(t: Tones): BioPiece[] {
  return [t.solid(oval(-0.62, -1.42, 0.45, 0.5), -0.16), t.solid(oval(0.62, -1.42, 0.45, 0.5), -0.16), t.solid(oval(0, -1.58, 0.45, 0.5), -0.16), t.solid(block(0, 0.3, 2.2, 3.6, 0.75))];
}

/** The barrel of a fluorescent protein: a can of strands that run aslant, seen a little from above. */
function drawBarrel(t: Tones): BioPiece[] {
  const [rx, ry, top, bottom] = [2.1, 0.62, -2.4, 2.4];
  const front = (x: number): number => ry * Math.sqrt(Math.max(0, 1 - (x / rx) ** 2));
  const strands = [-1.8, -1.0, -0.2, 0.6, 1.3].map((x) => t.inner(open([[x, top + front(x)], [x + 0.75, bottom + front(x + 0.75)]])));
  const [body, lid] = cylinder(t, 0, top, bottom, rx, ry);
  return [body!, ...strands, lid!];
}

function design(kind: ProteinKind, form: ProteinForm | undefined, t: Tones): BioPiece[] {
  switch (kind) {
    case 'gpcr':
      return drawGpcr(t);
    case 'g-protein':
      return drawGProtein(t);
    case 'receptor':
      return drawReceptor(t);
    case 'ligand-channel':
      return drawLigandChannel(t, form);
    case 'transporter':
      return drawTransporter(t, form);
    case 'pump':
      return drawPump(t);
    case 'igg':
      return drawIgg(t);
    case 'fab':
      return drawFab(t);
    case 'nanobody':
      return drawNanobody(t);
    case 'barrel':
      return drawBarrel(t);
  }
}

/** The pieces of a protein shape, from back to front, in the frame of its part. */
export function layoutProtein(params: Params, paint: BioPaint): BioPiece[] {
  const usual = PROTEIN_DEFAULTS[params.kind];
  const pieces = design(params.kind, params.form, tonesOf(params.color ?? usual.color, paint));
  const [sx, sy] = [params.widthMm / usual.widthMm, params.heightMm / usual.heightMm];
  if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) return pieces;
  const both = Math.sqrt(Math.abs(sx * sy));
  return pieces.map((piece) => ({
    ...piece,
    commands: piece.commands.map((c): PathCommand => {
      if (c.op === 'Z') return c;
      if (c.op === 'C') return { op: 'C', x1: round3(c.x1 * sx), y1: round3(c.y1 * sy), x2: round3(c.x2 * sx), y2: round3(c.y2 * sy), x: round3(c.x * sx), y: round3(c.y * sy) };
      if (c.op === 'Q') return { op: 'Q', x1: round3(c.x1 * sx), y1: round3(c.y1 * sy), x: round3(c.x * sx), y: round3(c.y * sy) };
      return { op: c.op, x: round3(c.x * sx), y: round3(c.y * sy) };
    }),
    ...(piece.widthMm !== undefined ? { widthMm: round3(piece.widthMm * both) } : {}),
  }));
}

/**
 * For a kind that sits in a membrane: where the membrane crosses it, mm from the middle of its box down to the
 * middle of the membrane. Null for a protein in solution.
 */
export function proteinBand(params: Params): number | null {
  const usual = PROTEIN_DEFAULTS[params.kind];
  return usual.band === undefined ? null : round3((usual.band * params.heightMm) / usual.heightMm);
}

/** A protein shape as another kind, at the usual size of that kind. Its name follows when it was the name of its kind. */
export function withProteinKind<T extends { name: string; params: Params }>(part: T, kind: ProteinKind): T {
  const was = part.params.kind;
  if (was === kind) return part;
  const name = (k: ProteinKind): string => PROTEIN_KINDS.find((s) => s.id === k)!.name;
  const usual = PROTEIN_DEFAULTS[kind];
  const { form: _form, color: _color, ...rest } = part.params;
  return { ...part, name: part.name === name(was) ? name(kind) : part.name, params: { ...rest, kind, widthMm: usual.widthMm, heightMm: usual.heightMm } };
}

/**
 * A closed loop walked at even steps and evened out. The outline of a shape is read from a fine grid, so it
 * runs in small steps; a mark that stands on it has to know which way the edge really runs there.
 */
function evened(loop: readonly Point[], stepMm = 0.3): Point[] {
  const n = loop.length;
  const lengths = loop.map((p, i) => Math.hypot(loop[(i + 1) % n]![0] - p[0], loop[(i + 1) % n]![1] - p[1]));
  const total = lengths.reduce((a, b) => a + b, 0);
  const count = Math.max(16, Math.round(total / stepMm));
  let points: Point[] = [];
  let [at, walked] = [0, 0];
  for (let k = 0; k < count; k++) {
    const want = (k * total) / count;
    while (at < n - 1 && walked + lengths[at]! < want) walked += lengths[at++]!;
    const t = lengths[at]! > 0 ? Math.min(1, (want - walked) / lengths[at]!) : 0;
    const [a, b] = [loop[at]!, loop[(at + 1) % n]!];
    points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  for (let round = 0; round < 2; round++) {
    points = points.map((p, i): Point => {
      const [before, after] = [points[(i + count - 1) % count]!, points[(i + 1) % count]!];
      return [round3((before[0] + 2 * p[0] + after[0]) / 4), round3((before[1] + 2 * p[1] + after[1]) / 4)];
    });
  }
  return points;
}

const outlines = new Map<string, Line>();
/**
 * The outline of a protein shape in the frame of its part, clockwise: the edge of all it draws, with its loops
 * and tails. A modification sits on it. The largest outline is taken when the shape has several.
 */
export function proteinOutline(params: Params): Line {
  const key = JSON.stringify([params.kind, params.widthMm, params.heightMm, params.form ?? '']);
  const known = outlines.get(key);
  if (known) return known;
  const nodes: SceneNode[] = layoutProtein(params, { look: 'flat', ink: '#000000', paper: '#ffffff' }).map((piece) =>
    piece.widthMm !== undefined
      ? { kind: 'path', commands: piece.commands, fill: 'none', stroke: '#000000', strokeWidth: piece.widthMm + 2 * (piece.rimPt ?? 0) * PT_TO_MM, strokeLinecap: 'round', strokeLinejoin: 'round' }
      : { kind: 'path', commands: piece.commands, fill: piece.fill ? '#000000' : 'none', stroke: '#000000', strokeWidth: (piece.pt ?? RIM_PT) * PT_TO_MM, strokeLinejoin: 'round' },
  );
  // the loops of the edge; the one that holds the most is the outline
  const loops: Point[][] = [];
  for (const c of silhouetteOfNodes(nodes)) {
    if (c.op === 'M') loops.push([[c.x, c.y]]);
    else if (c.op !== 'Z') loops[loops.length - 1]?.push([c.x, c.y]);
  }
  const area = (loop: Point[]): number => loop.reduce((sum, p, i) => sum + (p[0] * loop[(i + 1) % loop.length]![1] - loop[(i + 1) % loop.length]![0] * p[1]) / 2, 0);
  let best: Point[] = [];
  for (const loop of loops) if (Math.abs(area(loop)) > Math.abs(area(best))) best = loop;
  // clockwise on the page (down is positive), so that the outside is to the left of the way the line runs
  if (area(best) < 0) best = [...best].reverse();
  const line = best.length >= 3 ? lineThrough(evened(best), false, true) : boxLine(params.widthMm, params.heightMm);
  if (outlines.size >= 60) outlines.clear();
  outlines.set(key, line);
  return line;
}
