/**
 * Ready protein shapes, drawn from a few numbers to the convention of textbooks: receptors, channels, a
 * transporter, a pump, a G protein, kinases, a phosphatase, enzymes of the ubiquitin system, a proteasome, an
 * antibody, a Fab, a nanobody, the barrel of a fluorescent protein and more. They are schematics: what a
 * reader takes for the thing at a glance, not a model of it. None is drawn from a structure.
 *
 * Several have a hole: the pore of a channel, the cavity of a transporter, the pocket where a ligand or a
 * nucleotide binds. It is empty (the color of the paper) unless it is given a color of its own.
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

export type ProteinGroup = 'membrane' | 'signaling' | 'ubiquitin' | 'tools';
/** The groups in which the kinds are offered, in their order. */
export const PROTEIN_GROUPS: { id: ProteinGroup; name: string }[] = [
  { id: 'membrane', name: 'In a membrane' },
  { id: 'signaling', name: 'Signaling and enzymes' },
  { id: 'ubiquitin', name: 'Ubiquitin and breakdown' },
  { id: 'tools', name: 'Antibodies and tags' },
];
/** What the hole of a kind is: the word for it on the screen. */
export type ProteinHole = 'pore' | 'cavity' | 'pocket';
const CLOSED_OPEN: { id: ProteinForm; name: string }[] = [{ id: 'closed', name: 'Closed' }, { id: 'open', name: 'Open' }];
export const PROTEIN_KINDS: { id: ProteinKind; name: string; group: ProteinGroup; forms?: { id: ProteinForm; name: string }[]; hole?: ProteinHole }[] = [
  { id: 'gpcr', name: 'Seven-helix receptor', group: 'membrane', hole: 'pocket' },
  { id: 'g-protein', name: 'G protein', group: 'signaling' },
  { id: 'receptor', name: 'Single-pass receptor', group: 'membrane', hole: 'pocket' },
  { id: 'ligand-channel', name: 'Ligand-gated channel', group: 'membrane', forms: CLOSED_OPEN, hole: 'pore' },
  { id: 'transporter', name: 'Transporter', group: 'membrane', forms: [{ id: 'outward', name: 'Open to the outside' }, { id: 'inward', name: 'Open to the inside' }], hole: 'cavity' },
  { id: 'pump', name: 'Pump', group: 'membrane' },
  { id: 'igg', name: 'Antibody (IgG)', group: 'tools' },
  { id: 'fab', name: 'Fab', group: 'tools' },
  { id: 'nanobody', name: 'Nanobody', group: 'tools' },
  { id: 'barrel', name: 'Fluorescent protein', group: 'tools' },
  { id: 'ion-channel', name: 'Ion channel', group: 'membrane', forms: CLOSED_OPEN, hole: 'pore' },
  { id: 'voltage-channel', name: 'Voltage-gated channel', group: 'membrane', forms: CLOSED_OPEN, hole: 'pore' },
  { id: 'rtk', name: 'Receptor tyrosine kinase', group: 'membrane', hole: 'pocket' },
  { id: 'kinase', name: 'Kinase', group: 'signaling', hole: 'pocket' },
  { id: 'kinase-complex', name: 'Kinase with a regulatory subunit', group: 'signaling', hole: 'pocket' },
  { id: 'phosphatase', name: 'Phosphatase', group: 'signaling', hole: 'pocket' },
  { id: 'enzyme', name: 'Enzyme', group: 'signaling', hole: 'pocket' },
  { id: 'gtpase', name: 'Small GTPase', group: 'signaling', hole: 'pocket' },
  { id: 'transcription-factor', name: 'Transcription factor', group: 'signaling' },
  { id: 'scaffold', name: 'Scaffold protein', group: 'signaling' },
  { id: 'e2', name: 'E2 enzyme', group: 'ubiquitin' },
  { id: 'e3-ring', name: 'RING E3 ligase', group: 'ubiquitin' },
  { id: 'e3-hect', name: 'HECT E3 ligase', group: 'ubiquitin' },
  { id: 'crl', name: 'Cullin-RING ligase', group: 'ubiquitin' },
  { id: 'proteasome', name: 'Proteasome', group: 'ubiquitin' },
  { id: 'protease', name: 'Protease', group: 'ubiquitin' },
];
/** What the hole of a protein shape is, or null for a kind without one, and for a receptor whose pocket is not drawn. */
export function proteinHole(params: Pick<Params, 'kind' | 'pocket'>): ProteinHole | null {
  const hole = PROTEIN_KINDS.find((k) => k.id === params.kind)?.hole ?? null;
  return hole && POCKET_BY_CHOICE.includes(params.kind) && params.pocket !== true ? null : hole;
}
/** The kinds whose pocket is drawn only when it is asked for: they were drawn without one before. */
export const POCKET_BY_CHOICE: readonly ProteinKind[] = ['gpcr', 'receptor'];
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
  'ion-channel': { widthMm: 10, heightMm: 11.6, color: '#8e9fd6', band: 0 },
  'voltage-channel': { widthMm: 15.4, heightMm: 11.6, color: '#7fb0b8', band: 0 },
  rtk: { widthMm: 11.6, heightMm: 21, color: '#c99a6e', band: 2.5 },
  kinase: { widthMm: 7.2, heightMm: 8.6, color: '#d98f8f' },
  'kinase-complex': { widthMm: 10.6, heightMm: 8.6, color: '#d98f8f' },
  phosphatase: { widthMm: 6.8, heightMm: 6.6, color: '#8fb5d9' },
  enzyme: { widthMm: 8.4, heightMm: 7, color: '#a7c48a' },
  gtpase: { widthMm: 5.8, heightMm: 5.2, color: '#e0b95e' },
  'transcription-factor': { widthMm: 8.6, heightMm: 6, color: '#b49ad6' },
  scaffold: { widthMm: 13, heightMm: 4.4, color: '#9fb0c2' },
  e2: { widthMm: 4.6, heightMm: 5.6, color: '#e3a86b' },
  'e3-ring': { widthMm: 9.8, heightMm: 8, color: '#79b39d' },
  'e3-hect': { widthMm: 9.6, heightMm: 8, color: '#79b39d' },
  crl: { widthMm: 13.6, heightMm: 9.4, color: '#79b39d' },
  proteasome: { widthMm: 7.2, heightMm: 17.6, color: '#a9a3c9' },
  protease: { widthMm: 6.6, heightMm: 6.6, color: '#d9a18f' },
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
  /**
   * The hole between or behind what is drawn: the pore, the cavity, the pocket. An area without an outline,
   * of the color of the paper unless the hole has a color of its own, where nothing of what lies behind is to show.
   */
  empty: (commands: PathCommand[]) => BioPiece;
  /** A hole in a shape, drawn on it with a thin outline: a pocket for a nucleotide. */
  well: (commands: PathCommand[]) => BioPiece;
}
function tonesOf(color: string, paint: BioPaint, holeColor?: string): Tones {
  const fill = (lighten = 0): string => fillOf(paint, lighten > 0 ? lighter(color, lighten) : lighten < 0 ? darker(color, -lighten) : color);
  const rim = rimOf(paint, color);
  return {
    fill,
    rim,
    solid: (commands, lighten) => ({ commands, fill: fill(lighten), stroke: rim, pt: RIM_PT }),
    chain: (commands, lighten = 0.18) => ({ commands, stroke: fill(lighten), widthMm: CHAIN_MM, rim, rimPt: INNER_PT }),
    inner: (commands) => ({ commands, stroke: rim, pt: INNER_PT }),
    empty: (commands) => ({ commands, fill: holeColor ? fillOf(paint, holeColor) : paint.paper }),
    well: (commands) => ({ commands, fill: holeColor ? fillOf(paint, holeColor) : paint.paper, stroke: rim, pt: INNER_PT }),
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
function drawGpcr(t: Tones, pocket: boolean): BioPiece[] {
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
  // the pocket where the ligand binds: a bowl among the upper ends of the middle helices
  if (pocket) out.push(t.well(oval(x(3), top - 0.12, 1.55, 0.62)));
  // outside: out of the upper ends
  out.push(t.chain(arch(1, 2, top, -1.5)), t.chain(arch(3, 4, top, -2)), t.chain(arch(5, 6, top, -1.4)));
  out.push(t.chain(smooth([[x(0), top], [x(0) - 0.5, top - 1.1], [x(0) + 0.35, top - 1.9], [x(0) - 0.6, top - 2.65]])));
  return out;
}

/** One helix through the membrane, with two lobes that bind the ligand outside and a kinase of two lobes inside. */
function drawReceptor(t: Tones, pocket: boolean): BioPiece[] {
  // with a pocket the upper lobe is a cup, open to the top, and the pocket lies in it
  const cup: Point[] = [[-2.6, -8.1], [-2.45, -9.6], [-1.55, -10.4], [-0.85, -9.75], [0, -9.2], [0.85, -9.75], [1.55, -10.4], [2.45, -9.6], [2.6, -8.1], [1.9, -6.35], [0, -5.8], [-1.9, -6.35]];
  if (pocket)
    return [
      t.chain(open([[0, -2.1], [0, 0]])),
      t.chain(open([[0, 5], [0, 6.2]])),
      t.solid(oval(0, -3.95, 2.25, 2.1), 0.16),
      t.empty(oval(0, -9.75, 1.1, 0.75)),
      t.solid(smooth(cup, true)),
      ...cylinder(t, 0, 0, 5, 0.85, 0.3),
      t.solid(oval(0, 7, 1.75, 1.15), 0.16),
      t.solid(oval(0, 8.95, 2.5, 1.5)),
    ];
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

/** The two subunits of a channel cut open, with the pore between them: a narrow filter outside, a wider middle, and a gate inside that is shut or open. */
function poreHalves(t: Tones, form: ProteinForm | undefined, dx = 0): BioPiece[] {
  const g = form === 'open' ? 0.85 : 0.1;
  const left: Point[] = [
    [-4.2, -5.0],
    [-2.7, -5.6],
    [-1.35, -5.2],
    [-0.5, -3.7],
    [-0.42, -1.9],
    [-1.35, -0.3],
    [-1.35, 1.2],
    [-g, 2.8],
    [-g, 4.0],
    [-g - 0.7, 5.3],
    [-2.2, 5.8],
    [-3.9, 5.5],
    [-4.7, 3.5],
    [-4.9, 0],
    [-4.8, -3.2],
  ];
  const pore: Point[] = [[-1.7, -5.0], [1.7, -5.0], [1.7, 5.4], [-1.7, 5.4]];
  const at = (p: Point): Point => [p[0] + dx, p[1]];
  return [t.empty([...open(pore.map(at)), { op: 'Z' }]), t.solid(smooth(left.map(at), true)), t.solid(smooth(left.map(([x, y]): Point => at([-x, y])).reverse(), true), 0.14)];
}

/** An ion channel, cut open: two subunits and the pore between them. */
function drawIonChannel(t: Tones, form: ProteinForm | undefined): BioPiece[] {
  return poreHalves(t, form);
}

/**
 * A channel opened by voltage, cut open: the pore between two subunits, and on each side a helix that senses
 * the voltage, marked with its charges and joined to the pore by a linker along the inner face of the membrane.
 */
function drawVoltageChannel(t: Tones, form: ProteinForm | undefined): BioPiece[] {
  const [sx, top, bottom, rx, ry] = [6.55, -2.7, 2.7, 0.85, 0.3];
  const out: BioPiece[] = [];
  for (const side of [-1, 1]) {
    const x = side * sx;
    // the linker from the lower end of the sensor to the pore, and the loop over the top
    out.push(t.chain(smooth([[x, bottom], [x - side * 0.5, bottom + 1.25], [x - side * 1.6, bottom + 1.5], [side * 4.3, bottom + 1.1]])));
    out.push(t.chain(smooth([[x, top], [x - side * 0.4, top - 1.5], [x - side * 1.5, top - 1.9], [side * 4.3, top - 1.2]])));
  }
  out.push(...poreHalves(t, form));
  for (const side of [-1, 1]) {
    const x = side * sx;
    out.push(...cylinder(t, x, top, bottom, rx, ry));
    // the charges of the sensor
    for (const y of [-1.35, 0.15, 1.65]) out.push(t.inner(open([[x - 0.36, y], [x + 0.36, y]])), t.inner(open([[x, y - 0.36], [x, y + 0.36]])));
  }
  return out;
}

/**
 * Two receptors of one helix each, side by side: their outer parts hold the ligand between them, and each
 * has a kinase of two lobes inside the cell.
 */
function drawRtk(t: Tones): BioPiece[] {
  const out: BioPiece[] = [t.empty(oval(0, -8.1, 1.75, 1.7))];
  for (const side of [-1, 1]) {
    const tone = side < 0 ? 0 : 0.12;
    out.push(t.chain(open([[side * 1.15, -2.2], [side * 1.15, 0]])), t.chain(smooth([[side * 1.15, 5], [side * 1.3, 5.7], [side * 1.9, 6.3]])));
    out.push(t.solid(oval(side * 1.75, -3.9, 1.7, 2.0), tone + 0.16));
    out.push(t.solid(oval(side * 3.25, -8.0, 2.25, 2.3, side * 0.2), tone));
    out.push(...cylinder(t, side * 1.15, 0, 5, 0.8, 0.28));
    out.push(t.solid(oval(side * 2.1, 7.05, 1.65, 1.1), tone + 0.16), t.solid(oval(side * 2.55, 8.95, 2.3, 1.5), tone));
  }
  return out;
}

// ---- in solution ---------------------------------------------------------------------------------------------------

/** Points along a circle about a point, from one angle to another (degrees, clockwise on the page from "to the right"). */
const around = (cx: number, cy: number, r: number, from: number, to: number, step = 5): Point[] => {
  const n = Math.max(1, Math.round(Math.abs(to - from) / step));
  return Array.from({ length: n + 1 }, (_, i): Point => {
    const a = ((from + ((to - from) * i) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  });
};

/** A kinase: a small lobe over a large one, joined at one side, with the cleft where ATP binds between them and the loop that is phosphorylated to switch it on. */
function drawKinase(t: Tones, dx = 0): BioPiece[] {
  return [
    t.solid(oval(dx + 0.15, 1.45, 3.35, 2.8)),
    t.solid(oval(dx - 0.45, -2.45, 2.65, 1.85, -0.16), 0.2),
    t.well(oval(dx + 1.35, -0.95, 1.3, 0.62, -0.12)),
    t.inner(smooth([[dx - 0.2, 1.1], [dx + 0.9, 1.9], [dx + 2.0, 1.35]])),
  ];
}

/** A kinase held by a regulatory subunit at its side. */
function drawKinaseComplex(t: Tones): BioPiece[] {
  return [t.solid(oval(3.25, 0.35, 2.0, 3.2, 0.12), -0.14), ...drawKinase(t, -1.7)];
}

/** A phosphatase: one round domain with its active site as a pocket at the top. */
function drawPhosphatase(t: Tones): BioPiece[] {
  const body: Point[] = [[-3.3, 0.2], [-2.95, -2.0], [-1.7, -3.15], [-0.85, -2.45], [0, -1.85], [0.85, -2.45], [1.7, -3.15], [2.95, -2.0], [3.3, 0.2], [2.4, 2.5], [0, 3.2], [-2.4, 2.5]];
  return [t.empty(oval(0, -2.5, 1.1, 0.8)), t.solid(smooth(body, true))];
}

/** An enzyme: a round body with its active site as a pocket at its side, where the substrate fits. */
function drawEnzyme(t: Tones): BioPiece[] {
  const body: Point[] = [[4.0, -1.95], [2.75, -1.0], [2.15, 0], [2.75, 1.0], [4.0, 1.95], [2.9, 3.0], [0, 3.4], [-2.9, 2.6], [-4.1, 0], [-2.9, -2.6], [0, -3.4], [2.9, -3.0]];
  return [t.empty(oval(3.1, 0, 1.1, 1.1)), t.solid(smooth(body, true))];
}

/** A small GTPase: a round domain with the pocket of its nucleotide and the two loops that move when the nucleotide changes. */
function drawGtpase(t: Tones): BioPiece[] {
  return [t.solid(oval(0, 0, 2.8, 2.5)), t.inner(smooth([[-1.95, -0.5], [-1.2, -1.45], [-0.2, -1.25]])), t.inner(smooth([[-1.8, 0.75], [-1.0, 1.5], [0, 1.35]])), t.well(oval(0.95, 0.05, 0.95, 0.95))];
}

/** A transcription factor: two subunits side by side, as it sits on DNA. */
function drawTranscriptionFactor(t: Tones): BioPiece[] {
  return [t.solid(oval(1.75, 0, 2.3, 2.85, -0.2), 0.16), t.solid(oval(-1.75, 0, 2.3, 2.85, 0.2))];
}

/** A scaffold: three domains on one chain, each of which holds another protein. */
function drawScaffold(t: Tones): BioPiece[] {
  return [t.chain(smooth([[-5.9, 0.45], [-3.0, -0.5], [0, 0.4], [3.0, -0.4], [5.9, 0.35]])), t.solid(oval(-4.5, 0, 1.7, 1.55)), t.solid(block(0, 0, 3.2, 2.9, 0.75), 0.18), t.solid(oval(4.5, 0, 1.7, 1.95), -0.1)];
}

// ---- ubiquitin and breakdown -----------------------------------------------------------------------------------

/** An E2: a small bean, with the place where it carries ubiquitin as a dot. */
function drawE2(t: Tones): BioPiece[] {
  return [t.solid(oval(0, 0.15, 2.15, 2.6, 0.1)), t.solid(oval(0.85, -1.45, 0.5, 0.5), -0.3)];
}

/** A RING E3: a clamp. One jaw holds the E2, the other the substrate, and they face each other across the gap. */
function drawE3Ring(t: Tones): BioPiece[] {
  const clamp: Point[] = [[2.2, -3.7], [-0.3, -3.8], [-2.9, -2.9], [-4.6, -0.5], [-4.3, 2.0], [-2.5, 3.5], [0, 3.8], [2.3, 3.6], [2.9, 2.6], [1.0, 2.0], [-1.1, 1.4], [-2.2, 0.0], [-1.4, -1.4], [0.7, -2.1], [2.8, -2.6]];
  return [t.solid(smooth(clamp, true)), t.solid(oval(3.25, -3.0, 1.45, 1.05, -0.15), 0.3), t.solid(oval(3.3, 2.95, 1.45, 1.05, 0.15), -0.16)];
}

/** A HECT E3: a large lobe that holds the substrate and a small one on a hinge, which takes ubiquitin from the E2 and passes it on. */
function drawE3Hect(t: Tones): BioPiece[] {
  return [t.chain(smooth([[0.4, -1.3], [1.2, -2.2], [1.9, -2.3]])), t.solid(oval(-1.35, 0.85, 3.3, 3.0)), t.solid(oval(2.75, -2.45, 1.95, 1.45, -0.2), 0.26), t.solid(oval(3.35, -2.2, 0.45, 0.45), -0.3)];
}

/** A cullin-RING ligase: a long bent scaffold with the RING protein at one end and, at the other, an adaptor and the receptor that holds the substrate. */
function drawCrl(t: Tones): BioPiece[] {
  const cullin: Point[] = [[-6.0, 1.9], [-4.9, -1.2], [-2.3, -3.3], [1.0, -4.0], [4.1, -3.1], [5.9, -1.0], [5.2, 0.5], [3.4, -1.2], [0.8, -2.0], [-1.7, -1.5], [-3.4, 0.2], [-4.1, 2.6]];
  return [t.solid(smooth(cullin, true)), t.solid(oval(5.35, 1.0, 1.3, 1.15), 0.32), t.solid(oval(-5.1, 3.3, 1.55, 1.25), 0.16), t.solid(oval(-2.25, 3.2, 1.95, 1.45, -0.1), -0.14)];
}

/** A proteasome: the core of four rings, and a cap of a base and a lid at each end. */
function drawProteasome(t: Tones): BioPiece[] {
  const ring = (y: number, tone: number): BioPiece => t.solid(block(0, y, 6.0, 2.1, 0.75), tone);
  const out: BioPiece[] = [];
  for (const side of [-1, 1]) out.push(t.solid(oval(side * 0.35, side * 7.25, 2.75, 1.45, side * 0.12), -0.12), t.solid(block(0, side * 5.4, 5.4, 1.7, 0.7), 0.3));
  return [...out, ring(-3.3, 0.18), ring(-1.1, 0), ring(1.1, 0), ring(3.3, 0.18)];
}

/** A protease: a round body with an open mouth, where it cuts. */
function drawProtease(t: Tones): BioPiece[] {
  const r = 3.2;
  return [t.solid([...open([[-0.35, 0], ...around(0, 0, r, 32, 328)]), { op: 'Z' }])];
}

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

function design(kind: ProteinKind, form: ProteinForm | undefined, t: Tones, pocket: boolean): BioPiece[] {
  switch (kind) {
    case 'gpcr':
      return drawGpcr(t, pocket);
    case 'g-protein':
      return drawGProtein(t);
    case 'receptor':
      return drawReceptor(t, pocket);
    case 'ion-channel':
      return drawIonChannel(t, form);
    case 'voltage-channel':
      return drawVoltageChannel(t, form);
    case 'rtk':
      return drawRtk(t);
    case 'kinase':
      return drawKinase(t);
    case 'kinase-complex':
      return drawKinaseComplex(t);
    case 'phosphatase':
      return drawPhosphatase(t);
    case 'enzyme':
      return drawEnzyme(t);
    case 'gtpase':
      return drawGtpase(t);
    case 'transcription-factor':
      return drawTranscriptionFactor(t);
    case 'scaffold':
      return drawScaffold(t);
    case 'e2':
      return drawE2(t);
    case 'e3-ring':
      return drawE3Ring(t);
    case 'e3-hect':
      return drawE3Hect(t);
    case 'crl':
      return drawCrl(t);
    case 'proteasome':
      return drawProteasome(t);
    case 'protease':
      return drawProtease(t);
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
  const pieces = design(params.kind, params.form, tonesOf(params.color ?? usual.color, paint, params.holeColor), params.pocket === true);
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
  const { form: _form, color: _color, holeColor: _hole, pocket: _pocket, ...rest } = part.params;
  // a receptor that is new has the pocket where its ligand binds
  return { ...part, name: part.name === name(was) ? name(kind) : part.name, params: { ...rest, kind, widthMm: usual.widthMm, heightMm: usual.heightMm, ...(POCKET_BY_CHOICE.includes(kind) ? { pocket: true } : {}) } };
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
  const key = JSON.stringify([params.kind, params.widthMm, params.heightMm, params.form ?? '', params.pocket === true]);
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
