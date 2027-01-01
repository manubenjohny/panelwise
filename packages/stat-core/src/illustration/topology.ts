/**
 * The topology diagram of a membrane protein: helices that cross a membrane, loops that join them on the two
 * sides, pore loops that dip in and come back, and the two tails. It needs no structure: it is set up with
 * numbers (`topologyFromNumbers`, `TOPOLOGY_STARTS`) or read from a UniProt entry (`uniprot.ts`), and every
 * helix and loop can then be changed on its own.
 *
 * This file is the geometry only (`layoutTopology`): where every piece lies in the frame of the part, x to the
 * right, y down, the middle of the membrane at y = 0. Drawing (`drawn-parts.ts`), the box of the part, hit
 * tests and markers all read the same layout.
 */
import type { LipidLook, TopologyDomain, TopologyElement, TopologyLink, TopologyMarker, TopologyParams } from '../schema/illustration-types.js';
import { placeDiagramText, textGrowth, textLookOf, turnedTextBox, withoutTextsOf, type DiagramText } from './diagram-text.js';
import { DOMAIN_COLORS } from './domain-map.js';
import { boxesTouch, combinedLabel, spreadRow, textBoxAt, type MarkBox } from './mark-labels.js';
import { cutCurve, domainNameFits, loopThrough, tailThrough, topologyDomainPlace, topologyDomainSize, type ChainPiece, type HungDomain } from './topology-domains.js';
import { estimateTextWidthMm } from '../scene/layout.js';

type P = [number, number];
/** A cubic curve: start, two control points, end. */
export type TopologyCurve = [P, P, P, P];
export interface TopologyBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const TOPOLOGY_DEFAULTS = {
  helixWidthMm: 3.8,
  helixHeightMm: 11,
  gapMm: 1.5,
  repeatGapMm: 7,
  membrane: { thicknessMm: 8.6, draw: 'lipids' as const },
  color: '#8fa7cf',
  loopColor: '#3d4656',
  tailMm: 7,
  loopMm: 2.4,
};
/** For a diagram of many helices. */
export const TOPOLOGY_TIGHT = { helixWidthMm: 3.4, gapMm: 1.1, repeatGapMm: 5 };
/** One color for each repeat, in turn, when a diagram has several and a helix has none of its own. */
export const TOPOLOGY_REPEAT_COLORS = ['#8fa7cf', '#9fc3a8', '#d9b58a', '#c3a0c9', '#d99a9a', '#9cc4cc'];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
/** Width of a letter of the 8 pt names, mm: for the room they take in the box. */
const LETTER_MM = 1.5;
const TEXT_MM = 2.9;
/** Marks nearer to each other than this are at one place of the chain: several variants of one residue. */
const MARK_STACK_REACH = 0.45;
/** From the middle of one mark of a stack to the next, and half a mark. */
const MARK_STEP = 1.8;
const MARK_HALF = 0.85;
/** The width of the label of a mark as it is written, mm: capitals and numbers are wider than the usual estimate for names. */
const labelWidth = (text: string): number => Math.max(...text.split('\n').map((t) => Math.max(t.length * LETTER_MM, estimateTextWidthMm(t, 8, false) * 1.06)));
/** How many lines a text has: a long name of a domain is written in two. */
const linesOf = (text: string): number => text.split('\n').length;
/** A long name in two lines of about the same length, broken at a space or after a hyphen. */
function inTwoLines(name: string): string {
  if (name.length < 16) return name;
  const breaks = [...name.matchAll(/[\s-]/g)].map((m) => m.index + (m[0] === '-' ? 1 : 0)).filter((i) => i > 2 && i < name.length - 2);
  if (!breaks.length) return name;
  const at = breaks.reduce((p, q) => (Math.abs(q - name.length / 2) < Math.abs(p - name.length / 2) ? q : p));
  return `${name.slice(0, at).trimEnd()}\n${name.slice(at).trimStart()}`;
}
const round3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

export interface TopologyNumbers {
  /** Repeats or subunits drawn side by side. */
  repeats: number;
  /** Helices in each. */
  helices: number;
  start?: 'inside' | 'outside';
  /** A pore loop after this helix of each repeat (5 for a channel of six helices). 0 or absent: none. */
  poreAfter?: number;
  /** The helix of each repeat that carries charges (4 for a voltage sensor). 0 or absent: none. */
  chargedHelix?: number;
  /** Written before the number of a helix: "S" gives S1, S2. */
  prefix?: string;
}

/** A diagram from a few numbers, with every size at its default. */
export function topologyFromNumbers(n: TopologyNumbers): TopologyParams {
  const repeats = Math.max(1, Math.min(12, Math.round(n.repeats)));
  const helices = Math.max(1, Math.min(24, Math.round(n.helices)));
  const elements: TopologyElement[] = [];
  let count = 0;
  for (let r = 1; r <= repeats; r++) {
    for (let k = 1; k <= helices; k++) {
      elements.push({ id: `h${++count}`, kind: 'helix', ...(repeats > 1 ? { repeat: r } : {}), ...(n.chargedHelix === k ? { marks: 'plus' as const } : {}) });
      if (n.poreAfter === k && k < helices) elements.push({ id: `p${r}`, kind: 'pore', ...(repeats > 1 ? { repeat: r } : {}) });
    }
  }
  const { helixHeightMm, membrane } = TOPOLOGY_DEFAULTS;
  // many helices are drawn closer, so that four repeats of six fit across a two-column figure
  const { helixWidthMm, gapMm, repeatGapMm } = count > 14 ? TOPOLOGY_TIGHT : TOPOLOGY_DEFAULTS;
  return {
    start: n.start ?? 'inside',
    elements,
    helixWidthMm,
    helixHeightMm,
    gapMm,
    repeatGapMm,
    membrane: { ...membrane },
    ...(n.prefix !== undefined && n.prefix !== 'S' ? { names: { prefix: n.prefix } } : {}),
  };
}

/** Ready starting points: the first click gives a clean diagram. */
export const TOPOLOGY_STARTS: ReadonlyArray<{ id: string; name: string; hint: string; numbers: TopologyNumbers }> = [
  { id: 'six', name: 'Six helices with a pore loop', hint: 'One subunit: S1 to S6, charges on S4, a pore loop between S5 and S6', numbers: { repeats: 1, helices: 6, poreAfter: 5, chargedHelix: 4 } },
  { id: 'four-by-six', name: 'Four repeats of six helices', hint: 'Repeats I to IV in one chain, each with charges on S4 and a pore loop', numbers: { repeats: 4, helices: 6, poreAfter: 5, chargedHelix: 4 } },
  { id: 'seven', name: 'Seven helices', hint: 'A receptor: the chain begins outside and ends inside', numbers: { repeats: 1, helices: 7, start: 'outside', prefix: '' } },
  { id: 'two-pore', name: 'Two helices with a pore loop', hint: 'The smallest channel subunit', numbers: { repeats: 1, helices: 2, poreAfter: 1, prefix: 'M' } },
  { id: 'twelve', name: 'Twelve helices', hint: 'A transporter: both ends inside', numbers: { repeats: 1, helices: 12, prefix: '' } },
  { id: 'single', name: 'A single pass', hint: 'One helix, the chain begins outside', numbers: { repeats: 1, helices: 1, start: 'outside', prefix: 'TM' } },
];

export interface TopologyLayout {
  helices: { id: string; box: TopologyBox; color: string; name: string; marks?: 'plus' | 'minus'; entry: P; exit: P }[];
  pores: { id: string; curve: TopologyCurve; color: string; name: string }[];
  /** The loop after an element (`id` is that element's), and the two tails (`id` 'n', and the last element's for the C tail). */
  links: TopologyChain[];
  /** Domains drawn as a shape, which the chain runs through. `name`: written on it. */
  domains: { id: string; box: TopologyBox; shape: 'oval' | 'box'; color: string; link: string }[];
  /** Domains drawn as a stretch of the chain. */
  stretches: { id: string; color: string; curves: TopologyCurve[]; elements: string[] }[];
  /** `on`: what the text belongs to (an element, a marker, a domain, a class of variants). */
  texts: TopologyText[];
  markers: { id: string; at: P; mark: TopologyMarker['mark']; color: string }[];
  /** The key of the classes of variants in use, under the diagram: the mark of each class (`id` is the class's); its name is among the texts. */
  key: { id: string; at: P; mark: TopologyMarker['mark']; color: string }[];
  /** Thin lines from a mark to its label, through two or three points. */
  leaders: P[][];
  membrane?: { x0: number; x1: number; thicknessMm: number; draw: 'lipids' | 'band' | 'line'; color?: string; between?: string; lipids?: LipidLook };
  box: TopologyBox;
}
export interface TopologyText extends DiagramText {
  role: 'helix' | 'repeat' | 'end' | 'side' | 'marker' | 'link' | 'key' | 'domain';
  on?: string;
}
/** A loop or a tail. */
export interface TopologyChain {
  id: string;
  kind: 'loop' | 'ntail' | 'ctail';
  curve: TopologyCurve;
  color: string;
  side: 'inside' | 'outside';
  apex: P;
  name?: string;
  /** How far it reaches from the membrane. */
  sizeMm: number;
  /** One that runs through domains: its pieces, instead of `curve`. */
  through?: ChainPiece[];
}
/** The curves a loop or a tail is drawn with. */
export const chainCurves = (l: Pick<TopologyChain, 'curve' | 'through'>): TopologyCurve[] => (l.through ? l.through.filter((p) => !p.domain).map((p) => p.curve) : [l.curve]);
/** The point at a share of a loop or a tail, and the domain it is on. */
export function chainAt(l: Pick<TopologyChain, 'curve' | 'through'>, share: number): { at: P; domain?: string } {
  if (!l.through) return { at: cubicAt(l.curve, share) };
  const p = l.through.find((x) => share <= x.t1 && x.t1 > x.t0) ?? l.through[l.through.length - 1]!;
  return { at: cubicAt(p.curve, p.t1 > p.t0 ? (share - p.t0) / (p.t1 - p.t0) : 0.5), ...(p.domain ? { domain: p.domain } : {}) };
}

export const cubicAt = (c: TopologyCurve, t: number): P => {
  const s = 1 - t;
  return [0, 1].map((k) => s * s * s * c[0][k] + 3 * s * s * t * c[1][k] + 3 * s * t * t * c[2][k] + t * t * t * c[3][k]) as P;
};
/** The size a loop is drawn with when only its length in residues is known: longer loops grow slowly. */
export const loopSizeFor = (residues: number): number => round3(Math.max(1.6, Math.min(14, 1.2 + 0.75 * Math.sqrt(Math.max(0, residues)))));

/** Where every piece of the diagram lies, in the frame of the part. */
export function layoutTopology(params: TopologyParams): TopologyLayout {
  const W = params.helixWidthMm;
  const H = params.helixHeightMm;
  const half = H / 2;
  // y of the outside
  const out = params.outsideDown ? 1 : -1;
  const dir = (side: 'inside' | 'outside'): number => (side === 'outside' ? out : -out);
  const names = params.names ?? {};
  const prefix = names.prefix ?? 'S';
  const several = new Set(params.elements.map((e) => e.repeat ?? 1)).size > 1;
  const colorOf = (e: TopologyElement): string => e.color ?? (several ? TOPOLOGY_REPEAT_COLORS[((e.repeat ?? 1) - 1) % TOPOLOGY_REPEAT_COLORS.length] : (params.color ?? TOPOLOGY_DEFAULTS.color));
  const loopColor = params.loopColor ?? TOPOLOGY_DEFAULTS.loopColor;
  const poreWidth = Math.max(W * 1.1, 3.6);

  // first pass: the elements side by side, in the order of the chain
  const placed: { e: TopologyElement; cx: number; width: number; side: 'inside' | 'outside'; entry: P; exit: P; after: 'inside' | 'outside' }[] = [];
  let x = 0;
  let side = params.start;
  params.elements.forEach((e, i) => {
    const width = e.kind === 'helix' ? W : poreWidth;
    const before = params.elements[i - 1];
    if (before) x += (before.repeat ?? 1) !== (e.repeat ?? 1) ? params.repeatGapMm : params.gapMm;
    const cx = x + width / 2;
    const y = dir(side) * half;
    const after: 'inside' | 'outside' = e.kind === 'helix' ? (side === 'inside' ? 'outside' : 'inside') : side;
    placed.push({ e, cx, width, side, entry: e.kind === 'helix' ? [cx, y] : [cx - width / 2, y], exit: e.kind === 'helix' ? [cx, -y] : [cx + width / 2, y], after });
    x += width;
    side = after;
  });
  // the middle of the row of elements is the middle of the part
  const shift = -x / 2;
  for (const p of placed) {
    p.cx += shift;
    p.entry = [round3(p.entry[0] + shift), round3(p.entry[1])];
    p.exit = [round3(p.exit[0] + shift), round3(p.exit[1])];
  }

  const layout: TopologyLayout = { helices: [], pores: [], links: [], domains: [], stretches: [], texts: [], markers: [], key: [], leaders: [], box: { x0: 0, y0: 0, x1: 0, y1: 0 } };
  // ---- texts: each is written as it is set for it, and stands where it was moved to
  const growth = (key: string): { wide: number; high: number } => textGrowth(textLookOf(params, key));
  const wide = (key: string, text: string): number => text.length * LETTER_MM * growth(key).wide;
  const labelWide = (key: string, text: string): number => labelWidth(text) * growth(key).wide;
  /** The name of a domain, as near as it can be told: it decides whether it fits on the shape. */
  const nameWide = (key: string, text: string): number => estimateTextWidthMm(text, 8, false) * 1.06 * growth(key).wide;
  const high = (key: string): number => TEXT_MM * growth(key).high;
  const put = (t: Omit<TopologyText, 'look' | 'moved'>): TopologyText => {
    const look = textLookOf(params, t.key);
    const by = t.role === 'marker' ? undefined : params.textAt?.[t.key];
    const made: TopologyText = { ...t, ...(by ? { at: [round3(t.at[0] + by[0]), round3(t.at[1] + by[1])] as P, moved: true } : {}), ...(look.turnDeg !== undefined ? { turn: look.turnDeg } : {}), ...(Object.keys(look).length ? { look } : {}) };
    layout.texts.push(made);
    return made;
  };
  const boxOf = (t: TopologyText): MarkBox => turnedTextBox(t.at, t.anchor, t.role === 'marker' || t.role === 'domain' ? labelWide(t.key, t.text) : wide(t.key, t.text), high(t.key) * linesOf(t.text), t.turn ?? 0);
  const count = new Map<number, number>();
  for (const p of placed) {
    const { e } = p;
    if (e.kind === 'helix') {
      const n = (count.get(e.repeat ?? 1) ?? 0) + 1;
      count.set(e.repeat ?? 1, n);
      const name = e.name ?? `${prefix}${n}`;
      layout.helices.push({ id: e.id, box: { x0: round3(p.cx - W / 2), y0: -half, x1: round3(p.cx + W / 2), y1: half }, color: colorOf(e), name, ...(e.marks ? { marks: e.marks } : {}), entry: p.entry, exit: p.exit });
      if (names.helices !== false && name) {
        const key = `helix:${e.id}`;
        // a name wider than its helix is written along it
        put({ key, text: name, at: [round3(p.cx), 0], anchor: 'middle', role: 'helix', on: e.id, ...(wide(key, name) > W - 0.3 ? { turn: -90 } : {}) });
      }
    } else {
      // it dips into the membrane from the side the chain is on, and comes back
      const depth = (H * 0.6) / 0.75;
      const d = -dir(p.side) * depth;
      layout.pores.push({ id: e.id, curve: [p.entry, [p.entry[0], p.entry[1] + d], [p.exit[0], p.exit[1] + d], p.exit], color: e.color ?? loopColor, name: e.name ?? '' });
    }
  }
  const link = (id: string, kind: 'loop' | 'ntail' | 'ctail', from: P, to: P, on: 'inside' | 'outside', size: number, given: TopologyLink | undefined, through?: ChainPiece[], outermost?: number): void => {
    const k = (dir(on) * size) / 0.75;
    const curve: TopologyCurve = kind === 'loop' ? [from, [from[0], round3(from[1] + k)], [to[0], round3(to[1] + k)], to] : [from, [from[0], round3(from[1] + (to[1] - from[1]) * 0.6)], [round3((from[0] + to[0]) / 2), to[1]], to];
    const apex: P = kind === 'loop' ? [round3((from[0] + to[0]) / 2), round3(from[1] + dir(on) * size)] : to;
    layout.links.push({ id, kind, curve, color: given?.color ?? loopColor, side: on, apex, sizeMm: size, ...(through ? { through } : {}), ...(given?.name ? { name: given.name } : {}) });
    const key = `link:${id}`;
    if (given?.name) put({ key, text: given.name, at: [apex[0], round3((outermost ?? apex[1]) + dir(on) * (high(key) / 2 + 0.6))], anchor: 'middle', role: 'link', on: id });
  };
  const sizeOf = (given: TopologyLink | undefined, usual: number): number => Math.max(0.5, given?.sizeMm ?? (given?.residues !== undefined ? loopSizeFor(given.residues) : usual));
  const first = placed[0];
  const last = placed[placed.length - 1];
  const loopUsual = (i: number): number => {
    const [p, next] = [placed[i]!, placed[i + 1]!];
    const between = (p.e.repeat ?? 1) !== (next.e.repeat ?? 1);
    return between ? Math.min(10, params.repeatGapMm * 0.55 + 3) : p.e.kind === 'pore' || next.e.kind === 'pore' ? 1.8 : TOPOLOGY_DEFAULTS.loopMm;
  };
  const hung = hangDomains(params, {
    dir,
    half,
    helixWidth: W,
    single: placed.length === 1,
    name: (d) => (d.name?.trim() ? { w: nameWide(`domain:${d.id}`, d.name.trim()), h: high(`domain:${d.id}`) } : null),
    links: [
      ...(first ? [{ id: 'n', kind: 'ntail' as const, from: first.entry, on: first.side, given: params.nTail, usual: sizeOf(params.nTail, TOPOLOGY_DEFAULTS.tailMm) }] : []),
      ...placed.slice(0, -1).map((p, i) => ({ id: p.e.id, kind: 'loop' as const, from: p.exit, to: placed[i + 1]!.entry, on: p.after, given: p.e.after, usual: sizeOf(p.e.after, loopUsual(i)) })),
      ...(last ? [{ id: last.e.id, kind: 'ctail' as const, from: last.exit, on: last.after, given: last.e.after, usual: sizeOf(last.e.after, TOPOLOGY_DEFAULTS.tailMm) }] : []),
    ],
  });
  if (first) {
    const h = hung.links.get('n');
    const size = h?.size ?? sizeOf(params.nTail, TOPOLOGY_DEFAULTS.tailMm);
    const end: P = h?.end ?? [round3(first.entry[0] - size * 0.4), round3(first.entry[1] + dir(first.side) * size)];
    link('n', 'ntail', first.entry, end, first.side, size, params.nTail, h?.through);
    if (names.ends !== false) put({ key: 'end:n', text: 'N', at: [round3(end[0] - 0.8), end[1]], anchor: 'end', role: 'end', on: 'n' });
  }
  placed.forEach((p, i) => {
    const next = placed[i + 1];
    if (!next) return;
    const h = hung.links.get(p.e.id);
    link(p.e.id, 'loop', p.exit, next.entry, p.after, h?.size ?? sizeOf(p.e.after, loopUsual(i)), p.e.after, h?.through, h?.outermost);
  });
  if (last) {
    const h = hung.links.get(last.e.id);
    const size = h?.size ?? sizeOf(last.e.after, TOPOLOGY_DEFAULTS.tailMm);
    const end: P = h?.end ?? [round3(last.exit[0] + size * 0.4), round3(last.exit[1] + dir(last.after) * size)];
    link(last.e.id, 'ctail', last.exit, end, last.after, size, last.e.after, h?.through);
    if (names.ends !== false) put({ key: 'end:c', text: 'C', at: [round3(end[0] + 0.8), end[1]], anchor: 'start', role: 'end', on: last.e.id });
  }
  // the domains that are shapes, each with its name on it or beside it
  for (const [id, h] of hung.links) {
    const l = layout.links.find((x) => x.id === id);
    for (const { d, at, w, h: tall } of h.domains) {
      const box = { x0: round3(at[0] - w / 2), y0: round3(at[1] - tall / 2), x1: round3(at[0] + w / 2), y1: round3(at[1] + tall / 2) };
      layout.domains.push({ id: d.id, box, shape: d.shape === 'box' ? 'box' : 'oval', color: d.color, link: id });
      const text = d.name?.trim();
      if (!text || !l) continue;
      const key = `domain:${d.id}`;
      const base = { key, text, role: 'domain' as const, on: d.id };
      if (domainNameFits(d, { w, h: tall }, { w: nameWide(key, text), h: high(key) })) put({ ...base, at, anchor: 'middle' });
      else if (l.kind === 'loop') put({ ...base, text: inTwoLines(text), at: [at[0], round3(at[1] + dir(l.side) * (tall / 2 + (high(key) * linesOf(inTwoLines(text))) / 2 + 0.5))], anchor: 'middle' });
      else put({ ...base, text: inTwoLines(text), at: [round3(l.kind === 'ntail' ? box.x0 - 0.9 : box.x1 + 0.9), at[1]], anchor: l.kind === 'ntail' ? 'end' : 'start' });
    }
  }
  // the others color a stretch of the chain, and the helices they cover
  const wideStretches: { d: TopologyDomain; x0: number; x1: number }[] = [];
  for (const { d, place } of hung.stretches) {
    const curves: TopologyCurve[] = [];
    for (const part of place.links) {
      const l = layout.links.find((x) => x.id === part.id);
      if (!l) continue;
      let [s0, s1] = [part.s0, part.s1];
      if (d.from === undefined || d.to === undefined) {
        // without residues: as long as it was made, about its middle
        const length = Math.max(0.1, chainLength(l));
        const mid = d.share ?? 0.5;
        const k = (d.widthMm ?? 4) / length / 2;
        [s0, s1] = [Math.max(0, mid - k), Math.min(1, mid + k)];
      }
      for (const p of l.through ?? [{ t0: 0, t1: 1, curve: l.curve }]) {
        if ('domain' in p && p.domain) continue;
        const [a, b] = [Math.max(s0, p.t0), Math.min(s1, p.t1)];
        if (b - a > 1e-4) curves.push(cutCurve(p.curve, (a - p.t0) / (p.t1 - p.t0), (b - p.t0) / (p.t1 - p.t0)));
      }
    }
    for (const id of place.elements) {
      const h = layout.helices.find((x) => x.id === id);
      // a color of its own stays
      if (h && !params.elements.find((x) => x.id === id)?.color) h.color = d.color;
      const p = layout.pores.find((x) => x.id === id);
      if (p) curves.push(p.curve);
    }
    layout.stretches.push({ id: d.id, color: d.color, curves, elements: place.elements });
    const text = d.name?.trim();
    if (!text) continue;
    const key = `domain:${d.id}`;
    const covered = placed.filter((p) => place.elements.includes(p.e.id));
    if (covered.length) {
      wideStretches.push({ d, x0: Math.min(...covered.map((p) => p.cx - p.width / 2)), x1: Math.max(...covered.map((p) => p.cx + p.width / 2)) });
      continue;
    }
    const c = curves[Math.floor((curves.length - 1) / 2)];
    const l = layout.links.find((x) => x.id === place.links[0]?.id);
    if (!c || !l) continue;
    const m = cubicAt(c, 0.5);
    const [a, b] = [cubicAt(c, 0.45), cubicAt(c, 0.55)];
    const flat = l.kind === 'loop' && Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]);
    if (flat) put({ key, text, role: 'domain', on: d.id, at: [round3(m[0]), round3(m[1] + dir(l.side) * (high(key) / 2 + 0.8))], anchor: 'middle' });
    else {
      // beside the chain, clear of it over the height of the name
      const outward = l.kind === 'ntail' ? -1 : 1;
      const beside = chainCurves(l).flatMap((q) => Array.from({ length: 17 }, (_, i) => cubicAt(q, i / 16))).filter((p) => Math.abs(p[1] - m[1]) <= high(key) / 2);
      const edge = Math.max(m[0] * outward, ...beside.map((p) => p[0] * outward)) * outward;
      const x = round3(edge + outward * 1.1);
      // not over the letter at the end of the tail or another name: then a little nearer the membrane, or farther
      const there = [...layout.texts.map(boxOf), ...layout.domains.map((q) => q.box)];
      const y = [0, -1, -2, -3, 1, 2, 3].map((k) => m[1] + k * dir(l.side)).find((v) => !there.some((b) => boxesTouch(b, textBoxAt([x, v], outward < 0 ? 'end' : 'start', labelWide(key, text), high(key)), 0.1))) ?? m[1];
      put({ key, text, role: 'domain', on: d.id, at: [x, round3(y)], anchor: outward < 0 ? 'end' : 'start' });
    }
  }

  // how far the loops reach on each side, for the names of the repeats and the box
  const reach = { top: -half, bottom: half };
  for (const l of layout.links)
    for (const c of chainCurves(l))
      for (let t = 0; t <= 1; t += 0.125) {
        const y = cubicAt(c, t)[1];
        reach.top = Math.min(reach.top, y);
        reach.bottom = Math.max(reach.bottom, y);
      }
  for (const d of layout.domains) {
    reach.top = Math.min(reach.top, d.box.y0);
    reach.bottom = Math.max(reach.bottom, d.box.y1);
  }
  const classes = new Map((params.variantClasses ?? []).map((c) => [c.id, c]));
  // every mark at its place of the chain. Marks at one place (several variants of one residue) are one stack:
  // side by side across a helix, one beyond the other away from a loop
  const stacks: { at: P; marks: TopologyMarker[]; inHelix: boolean; way: P; places: P[] }[] = [];
  for (const m of params.markers ?? []) {
    const at = topologyPoint(layout, m.at, m.link === true, m.share);
    if (!at) continue;
    const known = stacks.find((s) => Math.hypot(s.at[0] - at[0], s.at[1] - at[1]) < MARK_STACK_REACH);
    if (known) {
      known.marks.push(m);
      continue;
    }
    const onLink = m.link === true || m.at === 'n';
    const inHelix = !onLink && layout.helices.some((h) => h.id === m.at);
    let way: P = [1, 0];
    if (!inHelix) {
      const [a, b] = [topologyPoint(layout, m.at, m.link === true, Math.max(0, m.share - 0.03)), topologyPoint(layout, m.at, m.link === true, Math.min(1, m.share + 0.03))];
      const [tx, ty] = a && b ? [b[0] - a[0], b[1] - a[1]] : [1, 0];
      const length = Math.hypot(tx, ty);
      if (length > 1e-6) {
        way = [-ty / length, tx / length];
        // the side that leads away from the membrane; where the chain runs straight away from it, to the right
        const outward = at[1] < 0 ? -1 : 1;
        if (Math.abs(way[1]) > 0.2 ? way[1] * outward < 0 : way[0] < 0) way = [-way[0], -way[1]];
      }
      // on a domain: away from it
      const l = layout.links.find((x) => x.id === m.at);
      if (l && chainAt(l, m.share).domain) way = l.kind === 'loop' ? [0, dir(l.side)] : [l.kind === 'ntail' ? -1 : 1, 0];
    }
    stacks.push({ at, marks: [m], inHelix, way, places: [] });
  }
  const counts = new Map<string, number>();
  for (const s of stacks) {
    const n = s.marks.length;
    s.marks.forEach((m, i) => {
      const k = n === 1 ? 0 : s.inHelix ? i - (n - 1) / 2 : i;
      const at: P = k === 0 ? s.at : [round3(s.at[0] + s.way[0] * k * MARK_STEP), round3(s.at[1] + s.way[1] * k * MARK_STEP)];
      s.places.push(at);
      // a variant is drawn with the mark and the color of its class
      const cls = m.variantClass ? classes.get(m.variantClass) : undefined;
      if (cls) counts.set(cls.id, (counts.get(cls.id) ?? 0) + 1);
      layout.markers.push({ id: m.id, at, mark: cls?.mark ?? m.mark, color: cls?.color ?? m.color });
    });
  }
  // ---- the labels. A stack has one: V57E and V57G are written V57E/G
  const taken: MarkBox[] = stacks.flatMap((s) => s.places.map((p) => ({ x0: p[0] - MARK_HALF, y0: p[1] - MARK_HALF, x1: p[0] + MARK_HALF, y1: p[1] + MARK_HALF })));
  // a label that finds its own place is not written over a name (of a helix, N, C), nor into the membrane,
  // where the helices and the names of the two sides are
  const written0: MarkBox[] = [...layout.texts.map((t) => turnedTextBox(t.at, t.anchor, labelWide(t.key, t.text), high(t.key) * linesOf(t.text), t.turn ?? 0)), ...layout.domains.map((d) => d.box)];
  const strip = Math.max(half, (params.membrane?.thicknessMm ?? 0) / 2) - 0.5;
  if (strip > 0) written0.push({ x0: -1e6, y0: -strip, x1: 1e6, y1: strip });
  const labels = stacks.map((s) => {
    const text = combinedLabel(s.marks.map((m) => m.label));
    const first = s.marks.find((m) => m.label?.trim()) ?? s.marks[0]!;
    const asked = s.marks.find((m) => m.labelAt)?.labelAt;
    const key = `marker:${first.id}`;
    // on a helix the label goes out of the membrane, to the nearer side, with a thin line to its mark
    const onTail = layout.links.find((l) => l.kind === 'ntail' && l.id === first.at && l.through);
    const where = asked ?? (first.link || first.at === 'n' ? (onTail && chainAt(onTail, first.share).domain ? 'left' : 'right') : s.at[1] <= 0 ? 'above' : 'below');
    const [xs, ys] = [s.places.map((p) => p[0]), s.places.map((p) => p[1])];
    return { s, text, key, w: labelWide(key, text), h: high(key), by: params.textAt?.[key], on: first.id, asked, where, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const written = new Map<(typeof labels)[number], { text: Omit<TopologyText, 'look'>; leader?: P[] }>();
  // one that was moved stays as far from its mark as it was put, whatever comes and goes beside it. A thin line
  // leads to the mark where the two are apart
  for (const l of labels) {
    if (!l.text || !l.by) continue;
    const mark: P = [(l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2];
    const at: P = [round3(mark[0] + l.by[0]), round3(mark[1] + l.by[1])];
    const box = turnedTextBox(at, 'middle', l.w, l.h, textLookOf(params, l.key).turnDeg ?? 0);
    // from the nearest mark of the stack to the nearest place of the text
    const foot = l.s.places.reduce((p, q) => (Math.hypot(q[0] - at[0], q[1] - at[1]) < Math.hypot(p[0] - at[0], p[1] - at[1]) ? q : p));
    const tip: P = [Math.max(box.x0, Math.min(box.x1, foot[0])), Math.max(box.y0, Math.min(box.y1, foot[1]))];
    const far = Math.hypot(tip[0] - foot[0], tip[1] - foot[1]);
    const [ux, uy] = far > 1e-6 ? [(tip[0] - foot[0]) / far, (tip[1] - foot[1]) / far] : [0, 0];
    written.set(l, { text: { key: l.key, text: l.text, at, anchor: 'middle', role: 'marker', on: l.on, moved: true }, ...(far > 2 ? { leader: [[round3(foot[0] + ux * 1.1), round3(foot[1] + uy * 1.1)], [round3(tip[0] - ux * 0.2), round3(tip[1] - uy * 0.2)]] as P[] } : {}) });
    taken.push(box);
  }
  const rowOf = (l: (typeof labels)[number], up: number): number => up * (Math.max(half, Math.abs(up < 0 ? l.y0 : l.y1)) + TOPOLOGY_DEFAULTS.loopMm + l.h / 2 + 1.6);
  /** -1 above, 1 below, 0 beside its mark. Where a domain is in the way above, it goes below, and the other way round. */
  const sideOf = (l: (typeof labels)[number]): number => {
    const up = l.where === 'above' ? -1 : l.where === 'below' ? 1 : 0;
    if (!up || l.asked || !layout.domains.length) return up;
    const free = (side: number): boolean => !layout.domains.some((d) => boxesTouch(d.box, textBoxAt([(l.x0 + l.x1) / 2, rowOf(l, side)], 'middle', l.w, l.h), 0.3));
    return free(up) || !free(-up) ? up : -up;
  };
  // above and below the diagram: one row each, where labels that would run into each other are set side by side
  for (const up of [-1, 1]) {
    const row = labels
      .filter((l) => l.text && !l.by && sideOf(l) === up)
      .map((l) => ({ l, cx: (l.x0 + l.x1) / 2, w: l.w + 1, edge: up < 0 ? l.y0 : l.y1, y: rowOf(l, up) }))
      .sort((p, q) => p.cx - q.cx);
    const at = spreadRow(row);
    const lean = Math.max(0, ...at.map((v, i) => Math.abs(v - row[i]!.cx)));
    const rise = lean > 0.05 ? Math.min(4, 1 + lean * 0.5) : 0;
    row.forEach((r, i) => {
      const x = round3(at[i]!);
      const y = round3(r.y + up * rise);
      const straight = Math.abs(x - r.cx) <= 0.05;
      const foot: P = [round3(r.cx), round3(r.edge + up * 1.1)];
      const tall = r.l.h / 2;
      const leader: P[] = straight ? [foot, [round3(r.cx), round3(y - up * (tall + 0.2))]] : [foot, [round3(r.cx), round3(r.y - up * (tall + 0.2))], [x, round3(y - up * (tall + 0.2))]];
      written.set(r.l, { text: { key: r.l.key, text: r.l.text, at: [x, y], anchor: 'middle', role: 'marker', on: r.l.on }, leader });
      taken.push(textBoxAt([x, y], 'middle', r.l.w, r.l.h));
      // the names of the repeats go beyond it
      reach.top = Math.min(reach.top, y - tall);
      reach.bottom = Math.max(reach.bottom, y + tall);
    });
  }
  // beside a mark: on the side that was asked for, or the usual one; where another mark or label is in the way,
  // on the other side, or a row higher or lower with a thin line
  for (const l of labels) {
    if (!l.text || l.by || (l.where !== 'right' && l.where !== 'left')) continue;
    const w = l.w;
    const cy = (l.y0 + l.y1) / 2;
    const d = l.where === 'right' ? 1 : -1;
    const beside = (dir: number, rows = 0): { at: P; anchor: 'start' | 'end'; dir: number; rows: number } => ({ at: [round3((dir > 0 ? l.x1 : l.x0) + dir * 1.4), round3(cy + rows * (l.h + 0.3))], anchor: dir > 0 ? 'start' : 'end', dir, rows });
    // rows away from the membrane first
    const away = cy < 0 ? -1 : 1;
    // near first: beside the mark, then a row further on either side, and so on, as far as it takes on a crowded stretch
    const options = [beside(d), ...(l.asked ? [] : [beside(-d)]), ...[1, 2, 3, -1, 4, 5, -2, 6, 7, 8].flatMap((k) => [beside(d, k * away), ...(l.asked ? [] : [beside(-d, k * away)])])];
    const blocked = (box: MarkBox): boolean => taken.some((t) => boxesTouch(t, box, 0.15)) || (!l.asked && written0.some((t) => boxesTouch(t, box, 0.15)));
    const free = options.find((o) => !blocked(textBoxAt(o.at, o.anchor, w, l.h))) ?? options[0]!;
    const leader: P[] | undefined = free.rows ? [[round3((free.dir > 0 ? l.x1 : l.x0) + free.dir * 0.95), round3(cy)], [round3(free.at[0] - free.dir * 0.3), free.at[1]]] : undefined;
    written.set(l, { text: { key: l.key, text: l.text, at: free.at, anchor: free.anchor, role: 'marker', on: l.on }, ...(leader ? { leader } : {}) });
    taken.push(textBoxAt(free.at, free.anchor, w, l.h));
  }
  for (const l of labels) {
    const w = written.get(l);
    if (!w) continue;
    const made = put(w.text);
    if (w.text.moved) made.moved = true;
    if (w.leader) layout.leaders.push(w.leader);
  }

  // the name of a domain that reaches over helices: beyond the diagram, on the inner side
  if (wideStretches.length) {
    const row = wideStretches.map((s) => ({ s, key: `domain:${s.d.id}`, cx: (s.x0 + s.x1) / 2, w: labelWide(`domain:${s.d.id}`, s.d.name!.trim()) + 1.2 })).sort((p, q) => p.cx - q.cx);
    const tall = Math.max(...row.map((r) => high(r.key)));
    const y = -out < 0 ? reach.top - tall / 2 - 0.8 : reach.bottom + tall / 2 + 0.8;
    spreadRow(row).forEach((x, i) => put({ key: row[i]!.key, text: row[i]!.s.d.name!.trim(), at: [round3(x), round3(y)], anchor: 'middle', role: 'domain', on: row[i]!.s.d.id }));
    if (-out < 0) reach.top = y - tall / 2;
    else reach.bottom = y + tall / 2;
  }
  if (several && names.repeats !== false) {
    const groups = new Map<number, { x0: number; x1: number }>();
    for (const p of placed) {
      const g = groups.get(p.e.repeat ?? 1) ?? { x0: Infinity, x1: -Infinity };
      groups.set(p.e.repeat ?? 1, { x0: Math.min(g.x0, p.cx - p.width / 2), x1: Math.max(g.x1, p.cx + p.width / 2) });
    }
    const tall = Math.max(...[...groups.keys()].map((r) => high(`repeat:${r}`)));
    const y = out < 0 ? reach.top - tall / 2 - 0.8 : reach.bottom + tall / 2 + 0.8;
    for (const [r, g] of groups) put({ key: `repeat:${r}`, text: ROMAN[r - 1] ?? String(r), at: [round3((g.x0 + g.x1) / 2), round3(y)], anchor: 'middle', role: 'repeat' });
  }
  const span = { x0: (placed[0]?.cx ?? 0) - (placed[0]?.width ?? 0) / 2, x1: (last?.cx ?? 0) + (last?.width ?? 0) / 2 };
  if (params.membrane) {
    const air = params.membrane.reachMm ?? 4;
    // domains that were moved sideways do not make the membrane longer
    const ends = layout.links.filter((l) => l.kind !== 'loop' && !l.through).map((l) => l.curve[3][0]);
    const { reachMm: _reach, ...look } = params.membrane;
    layout.membrane = { x0: round3(Math.min(span.x0, ...ends) - air), x1: round3(Math.max(span.x1, ...ends) + air), ...look };
    if (names.sides !== false) {
      // beside the end of the membrane, clear of the chain
      const t = (key: string): number => params.membrane!.thicknessMm / 2 - high(key) / 2 + 0.4;
      const x = round3(layout.membrane.x0 - 1);
      put({ key: 'side:outside', text: names.outside ?? 'Outside', at: [x, round3(out * t('side:outside'))], anchor: 'end', role: 'side' });
      put({ key: 'side:inside', text: names.inside ?? 'Inside', at: [x, round3(-out * t('side:inside'))], anchor: 'end', role: 'side' });
    }
  }
  const b = { x0: layout.membrane?.x0 ?? span.x0, y0: reach.top, x1: layout.membrane?.x1 ?? span.x1, y1: reach.bottom };
  const take = (px: number, py: number): void => {
    [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, px), Math.min(b.y0, py), Math.max(b.x1, px), Math.max(b.y1, py)];
  };
  if (layout.membrane) {
    take(layout.membrane.x0, -layout.membrane.thicknessMm / 2);
    take(layout.membrane.x1, layout.membrane.thicknessMm / 2);
  }
  for (const l of layout.links) for (const c of chainCurves(l)) for (let t = 0; t <= 1; t += 0.125) take(...cubicAt(c, t));
  for (const d of layout.domains) {
    take(d.box.x0, d.box.y0);
    take(d.box.x1, d.box.y1);
  }
  for (const m of layout.markers) {
    take(m.at[0] - 1, m.at[1] - 1);
    take(m.at[0] + 1, m.at[1] + 1);
  }
  for (const t of layout.texts) {
    if (t.role === 'helix' && !t.moved && !t.look) continue;
    const box = boxOf(t);
    take(box.x0, box.y0);
    take(box.x1, box.y1);
  }
  // the key: one line for each class that has a variant on the chain, under everything else, from the left
  const inUse = params.variantKey === false ? [] : (params.variantClasses ?? []).filter((c) => (counts.get(c.id) ?? 0) > 0);
  if (inUse.length) {
    const left = b.x0;
    let y = b.y1 + 1.6;
    for (const c of inUse) {
      const key = `key:${c.id}`;
      const row = Math.max(TEXT_MM, high(key));
      y += row / 2;
      // with the number of its variants, where that is asked for
      const name = params.variantKey === 'counts' ? `${c.name} (${counts.get(c.id)})` : c.name;
      layout.key.push({ id: c.id, at: [round3(left + 0.85), round3(y)], mark: c.mark, color: c.color });
      const box = boxOf(put({ key, text: name, at: [round3(left + 2.5), round3(y)], anchor: 'start', role: 'key', on: c.id }));
      take(left, y - row / 2);
      take(box.x0, box.y0);
      take(box.x1, box.y1);
      y += row / 2 + 0.4;
    }
  }
  layout.box = { x0: round3(b.x0), y0: round3(b.y0), x1: round3(b.x1), y1: round3(b.y1) };
  return layout;
}

/** The length of a loop or a tail, mm, without the domains on it. */
function chainLength(l: Pick<TopologyChain, 'curve' | 'through'>): number {
  let sum = 0;
  for (const c of chainCurves(l)) {
    let before = c[0];
    for (let i = 1; i <= 16; i++) {
      const p = cubicAt(c, i / 16);
      sum += Math.hypot(p[0] - before[0], p[1] - before[1]);
      before = p;
    }
  }
  return sum;
}

interface HangOn {
  dir: (side: 'inside' | 'outside') => number;
  half: number;
  helixWidth: number;
  /** The diagram is one helix: nothing is beside it. */
  single: boolean;
  name: (d: TopologyDomain) => { w: number; h: number } | null;
  links: { id: string; kind: 'loop' | 'ntail' | 'ctail'; from: P; to?: P; on: 'inside' | 'outside'; given: TopologyLink | undefined; usual: number }[];
}
interface HungLink {
  size: number;
  domains: HungDomain[];
  through: ChainPiece[];
  end?: P;
  /** The y beyond which a name of the loop is written. */
  outermost: number;
}
/**
 * Puts the domains outside the membrane in their places: those of a tail one beyond the other, those of a loop
 * side by side, beyond the loops beside it, and the chain through them. A domain that was moved takes the chain
 * with it. The others, which only color the chain, are given back as they are.
 */
function hangDomains(params: TopologyParams, on: HangOn): { links: Map<string, HungLink>; stretches: { d: TopologyDomain; place: NonNullable<ReturnType<typeof topologyDomainPlace>> }[] } {
  const links = new Map<string, HungLink>();
  const stretches: { d: TopologyDomain; place: NonNullable<ReturnType<typeof topologyDomainPlace>> }[] = [];
  const byLink = new Map<string, HungDomain[]>();
  for (const d of params.domains ?? []) {
    const place = topologyDomainPlace(params, d);
    if (!place) continue;
    if (!place.on || d.shape === 'stretch') {
      stretches.push({ d, place });
      continue;
    }
    const list = byLink.get(place.on.id) ?? [];
    list.push({ d, s0: place.on.s0, s1: place.on.s1, ...topologyDomainSize(d, on.name(d)), at: [0, 0] });
    byLink.set(place.on.id, list);
  }
  if (!byLink.size) return { links, stretches };
  const GAP = 1.4;
  /** The group of domains on each loop or tail, before those of one side are set clear of each other. */
  const groups: { l: HangOn['links'][number]; list: HungDomain[]; cx: number; w: number }[] = [];
  for (const l of on.links) {
    const list = byLink.get(l.id);
    if (!list) continue;
    list.sort((a, b) => a.s0 - b.s0 || a.s1 - b.s1);
    // one that overlaps the one before it on the chain begins where that one ends
    let t = 0;
    for (const h of list) {
      h.s0 = Math.min(0.998, Math.max(h.s0, t + 0.001));
      h.s1 = Math.min(0.999, Math.max(h.s1, h.s0 + 0.001));
      t = h.s1;
    }
    if (l.kind === 'loop') {
      const w = list.reduce((sum, h) => sum + h.w + GAP, -GAP);
      groups.push({ l, list, cx: (l.from[0] + (l.to ?? l.from)[0]) / 2, w });
    } else {
      // beside the first or last helix, on its outer side, so that the loops next to it stay free
      const w = Math.max(...list.map((h) => h.w));
      const outward = l.kind === 'ntail' ? -1 : 1;
      const aside = w / 2 - on.helixWidth / 2 - 0.3;
      groups.push({ l, list, cx: l.from[0] + (on.single || aside < 1.2 ? 0 : outward * aside), w });
    }
  }
  for (const side of ['inside', 'outside'] as const) {
    const here = groups.filter((g) => g.l.on === side).sort((a, b) => a.cx - b.cx);
    const at = spreadRow(here.map((g) => ({ cx: g.cx, w: g.w + 1.2 })));
    const d = on.dir(side);
    here.forEach((g, i) => {
      const { l, list } = g;
      const cx = at[i]!;
      const tall = Math.max(...list.map((h) => h.h));
      if (l.kind === 'loop') {
        // beyond the loops and tails that pass under the row
        const beside = on.links.filter((o) => o.id !== l.id && o.on === side && !byLink.has(o.id) && Math.min(o.from[0], (o.to ?? o.from)[0]) < cx + g.w / 2 && Math.max(o.from[0], (o.to ?? o.from)[0]) > cx - g.w / 2).map((o) => o.usual);
        const size = l.given?.sizeMm !== undefined ? Math.max(l.given.sizeMm, tall / 2 + 0.6) : Math.max(l.usual, tall / 2 + 2, beside.length ? Math.max(...beside) + 0.8 + tall / 2 : 0);
        let x = cx - g.w / 2;
        for (const h of list) {
          h.at = moved(h.d, [x + h.w / 2, d * (on.half + size)]);
          x += h.w + GAP;
        }
        const through = loopThrough(l.from, l.to ?? l.from, list, d);
        links.set(l.id, { size: round3(size), domains: list, through, outermost: d * Math.max(...list.map((h) => d * h.at[1] + h.h / 2)) });
        return;
      }
      const solid = list.reduce((sum, h) => sum + h.h, 0);
      // the free chain before the first domain, between two, and after the last: longer where a stretch of it
      // is a domain too, for its name
      const own = stretches.flatMap((s) => s.place.links.filter((p) => p.id === l.id)).map((p) => (p.s0 + p.s1) / 2);
      const gaps = [0, ...list.map((h) => h.s1)].map((from, i) => (own.some((t) => t >= from && t < (list[i]?.s0 ?? 1.001)) ? 4.6 : i === 0 ? 2.2 : i === list.length ? 2.6 : GAP));
      const usual = gaps.reduce((sum, g) => sum + g, 0);
      const least = 0.6 * (list.length + 1);
      const free = l.given?.sizeMm !== undefined ? Math.max(least, l.given.sizeMm - solid) : usual;
      const k = free / usual;
      let y = 0;
      list.forEach((h, i) => {
        y += gaps[i]! * k;
        h.at = moved(h.d, [cx, d * (on.half + y + h.h / 2)]);
        y += h.h;
      });
      const lastOne = list[list.length - 1]!;
      const outward = l.kind === 'ntail' ? -1 : 1;
      const end: P = [round3(lastOne.at[0] + outward * 1.2), round3(lastOne.at[1] + d * (lastOne.h / 2 + gaps[gaps.length - 1]! * k))];
      links.set(l.id, { size: round3(solid + free), domains: list, through: tailThrough(l.from, list, end, d, outward), end, outermost: end[1] });
    });
  }
  return { links, stretches };
}
const moved = (d: TopologyDomain, at: P): P => [round3(at[0] + (d.offsetMm?.[0] ?? 0)), round3(at[1] + (d.offsetMm?.[1] ?? 0))];

/** A point of the chain: on an element (`link` false) or on the loop after it; `at` 'n' is the N tail. Null when it is not there. */
export function topologyPoint(layout: Pick<TopologyLayout, 'helices' | 'pores' | 'links'>, at: string, link: boolean, share: number): P | null {
  const t = Math.max(0, Math.min(1, share));
  if (link || at === 'n') {
    const l = layout.links.find((x) => x.id === at);
    return l ? (chainAt(l, t).at.map(round3) as P) : null;
  }
  const h = layout.helices.find((x) => x.id === at);
  if (h) return [round3(h.entry[0] + (h.exit[0] - h.entry[0]) * t), round3(h.entry[1] + (h.exit[1] - h.entry[1]) * t)];
  const p = layout.pores.find((x) => x.id === at);
  return p ? (cubicAt(p.curve, t).map(round3) as P) : null;
}

export interface TopologyHit {
  kind: 'helix' | 'pore' | 'link' | 'marker' | 'domain';
  /** The element, the element a loop follows ('n' for the N tail), the marker or the domain. */
  id: string;
  /** How far along the piece the point lies, 0 to 1: where a marker put here would sit. */
  share: number;
}
/** The piece of the diagram under a point of the part's frame: a marker first, then a domain, a helix, then the nearest loop within `reach` mm. */
export function topologyPieceAt(params: TopologyParams, point: Readonly<P>, reach = 1): TopologyHit | null {
  const layout = layoutTopology(params);
  const [x, y] = point;
  const marker = layout.markers.find((m) => Math.hypot(m.at[0] - x, m.at[1] - y) <= Math.max(reach, 1));
  if (marker) return { kind: 'marker', id: marker.id, share: 0 };
  for (const d of [...layout.domains].reverse()) {
    const [rx, ry] = [(d.box.x1 - d.box.x0) / 2, (d.box.y1 - d.box.y0) / 2];
    const [u, v] = [(x - d.box.x0) / rx - 1, (y - d.box.y0) / ry - 1];
    if (d.shape === 'oval' ? u * u + v * v <= 1 : Math.abs(u) <= 1 && Math.abs(v) <= 1) return { kind: 'domain', id: d.id, share: 0.5 };
  }
  for (const h of layout.helices) {
    if (x < h.box.x0 || x > h.box.x1 || y < h.box.y0 || y > h.box.y1) continue;
    return { kind: 'helix', id: h.id, share: Math.max(0, Math.min(1, (y - h.entry[1]) / (h.exit[1] - h.entry[1]))) };
  }
  let best: (TopologyHit & { far: number }) | null = null;
  const near = (kind: 'pore' | 'link' | 'domain', id: string, curve: TopologyCurve, t0 = 0, t1 = 1): void => {
    for (let i = 0; i <= 32; i++) {
      const [px, py] = cubicAt(curve, i / 32);
      const far = Math.hypot(px - x, py - y);
      if (far <= reach && (!best || far < best.far)) best = { kind, id, share: round3(t0 + ((t1 - t0) * i) / 32), far };
    }
  };
  // a stretch of the chain that is a domain before the chain under it
  for (const s of layout.stretches) if (!s.elements.length) for (const c of s.curves) near('domain', s.id, c);
  if (!best) {
    for (const p of layout.pores) near('pore', p.id, p.curve);
    for (const l of layout.links) for (const c of l.through?.filter((p) => !p.domain) ?? [{ t0: 0, t1: 1, curve: l.curve }]) near('link', l.id, c.curve, c.t0, c.t1);
  }
  if (!best) return null;
  const { far: _far, ...hit } = best as TopologyHit & { far: number };
  return hit;
}

/** The box of a piece of the diagram in the frame of the part, with a little room around it: what a page shows as chosen. Null when the piece is not there. */
export function topologyPieceBox(params: TopologyParams, piece: Pick<TopologyHit, 'kind' | 'id'>, pad = 0.6): TopologyBox | null {
  const layout = layoutTopology(params);
  const around = (points: readonly Readonly<P>[], by: number): TopologyBox => ({
    x0: round3(Math.min(...points.map((p) => p[0])) - by),
    y0: round3(Math.min(...points.map((p) => p[1])) - by),
    x1: round3(Math.max(...points.map((p) => p[0])) + by),
    y1: round3(Math.max(...points.map((p) => p[1])) + by),
  });
  if (piece.kind === 'helix') {
    const h = layout.helices.find((x) => x.id === piece.id);
    return h ? around([[h.box.x0, h.box.y0], [h.box.x1, h.box.y1]], pad) : null;
  }
  if (piece.kind === 'marker') {
    const m = layout.markers.find((x) => x.id === piece.id);
    return m ? around([m.at], pad + 1) : null;
  }
  if (piece.kind === 'domain') {
    const d = layout.domains.find((x) => x.id === piece.id);
    if (d) return around([[d.box.x0, d.box.y0], [d.box.x1, d.box.y1]], pad);
    const s = layout.stretches.find((x) => x.id === piece.id);
    if (!s) return null;
    const covered = layout.helices.filter((h) => s.elements.includes(h.id)).flatMap((h): P[] => [[h.box.x0, h.box.y0], [h.box.x1, h.box.y1]]);
    const points = [...covered, ...s.curves.flatMap((c) => Array.from({ length: 9 }, (_, i) => cubicAt(c, i / 8)))];
    return points.length ? around(points, pad) : null;
  }
  const l = layout.links.find((x) => x.id === piece.id);
  const pore = layout.pores.find((x) => x.id === piece.id);
  const curves = piece.kind === 'pore' ? (pore ? [pore.curve] : []) : l ? chainCurves(l) : [];
  return curves.length ? around(curves.flatMap((c) => Array.from({ length: 17 }, (_, i) => cubicAt(c, i / 16))), pad) : null;
}

/** The boxes of the texts of the diagram in the frame of the part: what a page takes hold of to move one. The one on top is the last. */
export function topologyTextBoxes(params: TopologyParams): { key: string; role: TopologyText['role']; on?: string; text: string; box: TopologyBox; moved: boolean }[] {
  return layoutTopology(params).texts.map((t) => {
    const grown = textGrowth(t.look ?? {});
    const box = turnedTextBox(t.at, t.anchor, labelWidth(t.text) * grown.wide, TEXT_MM * grown.high * linesOf(t.text), t.turn ?? 0);
    return { key: t.key, role: t.role, ...(t.on !== undefined ? { on: t.on } : {}), text: t.text.replace('\n', ' ').replace('- ', '-'), box: { x0: round3(box.x0), y0: round3(box.y0), x1: round3(box.x1), y1: round3(box.y1) }, moved: t.moved === true };
  });
}
/** Moves a text by a way in the frame of the part, mm. The label of a mark is kept as far from its mark; any other from its usual place. */
export function moveTopologyText(params: TopologyParams, key: string, by: Readonly<P>): TopologyParams {
  const t = topologyTextBoxes(params).find((x) => x.key === key);
  if (!t) return params;
  const old = params.textAt?.[key];
  if (old || t.role !== 'marker') return placeDiagramText(params, key, [(old?.[0] ?? 0) + by[0], (old?.[1] ?? 0) + by[1]]);
  // from the middle of its marks to where its own middle is now
  const label = (params.markers ?? []).find((m) => m.id === t.on);
  const layout = layoutTopology(params);
  const home = label ? topologyPoint(layout, label.at, label.link === true, label.share) : null;
  if (!label || !home) return params;
  const stack = (params.markers ?? []).filter((m) => {
    const p = topologyPoint(layout, m.at, m.link === true, m.share);
    return p !== null && Math.hypot(p[0] - home[0], p[1] - home[1]) < MARK_STACK_REACH;
  });
  const places = layout.markers.filter((m) => stack.some((s) => s.id === m.id)).map((m) => m.at);
  const middle = (k: 0 | 1): number => (Math.min(...places.map((p) => p[k])) + Math.max(...places.map((p) => p[k]))) / 2;
  return placeDiagramText(params, key, [(t.box.x0 + t.box.x1) / 2 - middle(0) + by[0], (t.box.y0 + t.box.y1) / 2 - middle(1) + by[1]]);
}

// ---- changes: each gives new settings, nothing is changed in place ------------------------------------------

/** An element with something changed; a field set to `undefined` is taken away. */
export function changeTopologyElement(params: TopologyParams, id: string, change: Partial<Omit<TopologyElement, 'id' | 'kind' | 'after'>>): TopologyParams {
  const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return { ...params, elements: params.elements.map((e) => (e.id === id ? clean({ ...e, ...change }) : e)) };
}
/** The loop after an element (the C tail after the last), or the N tail for `id` 'n', with something changed. */
export function changeTopologyLink(params: TopologyParams, id: string, change: Partial<TopologyLink>): TopologyParams {
  const next = (old: TopologyLink | undefined): TopologyLink | undefined => {
    const made = Object.fromEntries(Object.entries({ ...old, ...change }).filter(([, v]) => v !== undefined)) as TopologyLink;
    return Object.keys(made).length ? made : undefined;
  };
  if (id === 'n') {
    const { nTail: _old, ...rest } = params;
    const tail = next(params.nTail);
    return tail ? { ...rest, nTail: tail } : rest;
  }
  return {
    ...params,
    elements: params.elements.map((e) => {
      if (e.id !== id) return e;
      const { after: _old, ...rest } = e;
      const after = next(e.after);
      return after ? { ...rest, after } : rest;
    }),
  };
}
/** The size a loop or tail is drawn with now, mm: its own, or the usual one for its place. */
export function topologyLinkSize(params: TopologyParams, id: string): number {
  const l = layoutTopology(params).links.find((x) => x.id === id);
  if (!l) return 0;
  return round3(l.sizeMm);
}
/** Where a loop or a tail is taken hold of to make it longer or shorter, in the frame of the part: the top of a loop, the end of a tail. Null when it is not there. */
export function topologyLinkHandle(params: TopologyParams, id: string): P | null {
  const layout = layoutTopology(params);
  const l = layout.links.find((x) => x.id === id);
  if (!l) return null;
  const shapes = layout.domains.filter((d) => d.link === id).map((d) => d.box);
  // of a loop with domains: the middle of their row, at the far edge
  if (l.kind === 'loop' && shapes.length) {
    const down = l.apex[1] > 0;
    return [round3((Math.min(...shapes.map((b) => b.x0)) + Math.max(...shapes.map((b) => b.x1))) / 2), round3(down ? Math.max(...shapes.map((b) => b.y1)) : Math.min(...shapes.map((b) => b.y0)))];
  }
  const at = l.kind === 'loop' ? cubicAt(l.curve, 0.5) : l.curve[3];
  return [round3(at[0]), round3(at[1])];
}
/** The size a loop or a tail gets when its handle is dragged to a point of the part's frame. Only the height counts; between 0.8 and 60 mm. */
export function topologyLinkSizeAt(params: TopologyParams, id: string, point: Readonly<P>): number | null {
  const l = layoutTopology(params).links.find((x) => x.id === id);
  if (!l) return null;
  const handle = topologyLinkHandle(params, id);
  if (!handle || l.sizeMm <= 0) return null;
  const wanted = l.sizeMm + (point[1] - handle[1]) * Math.sign(l.apex[1] - l.curve[0][1]);
  return round3(Math.min(60, Math.max(0.8, wanted)));
}
/** The pieces no longer are what the entry says: the Source part then says so. */
const byHand = (params: TopologyParams): TopologyParams => (params.source && !params.source.edited ? { ...params, source: { ...params.source, edited: true } } : params);
const nextId = (prefix: string, ids: readonly string[]): string => `${prefix}${1 + Math.max(0, ...ids.map((id) => (id.startsWith(prefix) ? Number(id.slice(prefix.length)) || 0 : 0)))}`;
/** A new helix or pore loop after an element (or first, with `afterId` 'n'). It joins the repeat of its neighbor. */
export function addTopologyElement(params: TopologyParams, afterId: string, kind: 'helix' | 'pore'): { params: TopologyParams; id: string } {
  const at = afterId === 'n' ? -1 : params.elements.findIndex((e) => e.id === afterId);
  const neighbor = params.elements[Math.max(0, at)];
  const id = nextId(kind === 'helix' ? 'h' : 'p', params.elements.map((e) => e.id));
  const made: TopologyElement = { id, kind, ...(neighbor?.repeat !== undefined ? { repeat: neighbor.repeat } : {}) };
  return { params: byHand({ ...params, elements: [...params.elements.slice(0, at + 1), made, ...params.elements.slice(at + 1)] }), id };
}
/** Takes an element away, with the markers on it and on the loop after it. The last one stays. */
export function removeTopologyElement(params: TopologyParams, id: string): TopologyParams {
  if (params.elements.length < 2 || !params.elements.some((e) => e.id === id)) return params;
  const markers = params.markers?.filter((m) => m.at !== id);
  // a domain that is placed by its residues finds its place again
  const domains = params.domains?.filter((d) => d.at !== id || (d.from !== undefined && params.elements.some((e) => e.residues)));
  const { markers: _old, domains: _was, ...rest } = params;
  return forgetTexts(byHand({ ...rest, elements: params.elements.filter((e) => e.id !== id), ...(markers?.length ? { markers } : {}), ...(domains?.length ? { domains } : {}) }));
}
/** What was set for the texts of things that are gone goes with them: a new thing may get the same name. */
function forgetTexts(params: TopologyParams): TopologyParams {
  const there = new Set([
    ...params.elements.flatMap((e) => [`helix:${e.id}`, `link:${e.id}`, `repeat:${e.repeat ?? 1}`]),
    'link:n',
    ...(params.markers ?? []).map((m) => `marker:${m.id}`),
    ...(params.domains ?? []).map((d) => `domain:${d.id}`),
    ...(params.variantClasses ?? []).map((c) => `key:${c.id}`),
  ]);
  return withoutTextsOf(params, (key) => !there.has(key) && !/^(end|side):/.test(key));
}

// ---- domains outside the membrane ---------------------------------------------------------------------------

/**
 * A new domain. With residues it is put where they are; else on the piece that was chosen (`at`, `link`,
 * `share`), or on the C tail. It takes the next color that is not in use.
 */
export function addTopologyDomain(params: TopologyParams, domain: Partial<Omit<TopologyDomain, 'id'>> = {}): { params: TopologyParams; id: string } {
  const list = params.domains ?? [];
  const id = nextId('d', list.map((d) => d.id));
  const color = domain.color ?? DOMAIN_COLORS.filter((c) => c !== (params.color ?? TOPOLOGY_DEFAULTS.color)).find((c) => !list.some((d) => d.color === c)) ?? DOMAIN_COLORS[list.length % DOMAIN_COLORS.length]!;
  const made: TopologyDomain = { id, name: `Domain ${list.length + 1}`, ...defined(domain), color };
  if (domain.name !== undefined && !domain.name.trim()) delete made.name;
  if (made.from !== undefined && made.to !== undefined) [made.from, made.to] = [Math.round(Math.min(made.from, made.to)), Math.round(Math.max(made.from, made.to))];
  return { params: { ...params, domains: [...list, made] }, id };
}
const defined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
/** A domain with something changed; a field set to `undefined` is taken away. */
export function changeTopologyDomain(params: TopologyParams, id: string, change: Partial<Omit<TopologyDomain, 'id'>>): TopologyParams {
  return {
    ...params,
    domains: (params.domains ?? []).map((d) => {
      if (d.id !== id) return d;
      const next = defined({ ...d, ...change });
      if (!next.name?.trim()) delete next.name;
      if (next.from !== undefined && next.to !== undefined && next.from > next.to) [next.from, next.to] = [next.to, next.from];
      return next;
    }),
  };
}
export function removeTopologyDomain(params: TopologyParams, id: string): TopologyParams {
  const { domains, ...rest } = params;
  const left = (domains ?? []).filter((d) => d.id !== id);
  return forgetTexts({ ...rest, ...(left.length ? { domains: left } : {}) });
}
/** Moves the shape of a domain by a way in the frame of the part, mm; the chain and its marks go along. */
export function moveTopologyDomain(params: TopologyParams, id: string, by: Readonly<P>): TopologyParams {
  const old = params.domains?.find((d) => d.id === id)?.offsetMm ?? [0, 0];
  const next: P = [round3(old[0] + by[0]), round3(old[1] + by[1])];
  return changeTopologyDomain(params, id, { offsetMm: Math.hypot(...next) < 0.001 ? undefined : next });
}
/** The size of the shape of a domain when a corner of it is dragged to a point: it grows about its middle. Null when it is not drawn as a shape. */
export function topologyDomainSizeAt(params: TopologyParams, id: string, point: Readonly<P>): { widthMm: number; heightMm: number } | null {
  const box = layoutTopology(params).domains.find((d) => d.id === id)?.box;
  if (!box) return null;
  const size = (at: number, low: number, high: number): number => round3(Math.min(80, Math.max(1, 2 * Math.abs(at - (low + high) / 2))));
  return { widthMm: size(point[0], box.x0, box.x1), heightMm: size(point[1], box.y0, box.y1) };
}
/** A marker at a place of the chain (what `topologyPieceAt` found), for a mutation or a site. */
export function addTopologyMarker(params: TopologyParams, at: Pick<TopologyHit, 'kind' | 'id' | 'share'>, marker: Partial<Pick<TopologyMarker, 'mark' | 'color' | 'label' | 'residue' | 'variantClass'>> = {}): { params: TopologyParams; id: string } {
  const id = nextId('m', (params.markers ?? []).map((m) => m.id));
  const made: TopologyMarker = { id, at: at.id, ...(at.kind === 'link' && at.id !== 'n' ? { link: true } : {}), share: round3(at.share), mark: marker.mark ?? 'dot', color: marker.color ?? '#d1495b', ...(marker.label ? { label: marker.label } : {}), ...(marker.residue !== undefined ? { residue: marker.residue } : {}), ...(marker.variantClass ? { variantClass: marker.variantClass } : {}) };
  return { params: { ...params, markers: [...(params.markers ?? []), made] }, id };
}
export function changeTopologyMarker(params: TopologyParams, id: string, change: Partial<Omit<TopologyMarker, 'id'>>): TopologyParams {
  return { ...params, markers: (params.markers ?? []).map((m) => (m.id === id ? (Object.fromEntries(Object.entries({ ...m, ...change }).filter(([, v]) => v !== undefined)) as unknown as TopologyMarker) : m)) };
}
export function removeTopologyMarker(params: TopologyParams, id: string): TopologyParams {
  const markers = (params.markers ?? []).filter((m) => m.id !== id);
  const { markers: _old, ...rest } = params;
  return forgetTexts(markers.length ? { ...rest, markers } : rest);
}
/** The numbers a diagram was set up with, as far as they can be read back from it: for the fields of a screen. */
export function topologyNumbers(params: TopologyParams): Required<Pick<TopologyNumbers, 'repeats' | 'helices' | 'poreAfter' | 'chargedHelix'>> {
  const repeats = new Set(params.elements.map((e) => e.repeat ?? 1)).size;
  const first = params.elements.filter((e) => (e.repeat ?? 1) === (params.elements[0]?.repeat ?? 1));
  const helices = first.filter((e) => e.kind === 'helix');
  const pore = first.findIndex((e) => e.kind === 'pore');
  return {
    repeats,
    helices: Math.round(params.elements.filter((e) => e.kind === 'helix').length / Math.max(1, repeats)),
    poreAfter: pore < 0 ? 0 : first.slice(0, pore).filter((e) => e.kind === 'helix').length,
    chargedHelix: helices.findIndex((e) => e.marks !== undefined) + 1,
  };
}
/**
 * The same diagram with other numbers: more or fewer repeats or helices, the pore loop or the charges somewhere
 * else. Sizes, colors, names and the membrane stay; so does what was set on a piece that is still there, and the
 * markers on such pieces.
 */
export function topologyWithNumbers(params: TopologyParams, numbers: Partial<TopologyNumbers>): TopologyParams {
  const now = topologyNumbers(params);
  const fresh = topologyFromNumbers({ ...now, start: params.start, ...numbers });
  const old = new Map(params.elements.map((e) => [e.id, e]));
  const elements = fresh.elements.map((e): TopologyElement => {
    const was = old.get(e.id);
    if (!was || was.kind !== e.kind) return e;
    // what the numbers decide (repeat, charges) comes from them; the rest is kept
    const { marks: _marks, repeat: _repeat, residues: _residues, ...kept } = was;
    return { ...kept, ...(e.repeat !== undefined ? { repeat: e.repeat } : {}), ...(e.marks ? { marks: e.marks } : {}) };
  });
  const ids = new Set(elements.map((e) => e.id));
  const markers = params.markers?.filter((m) => m.at === 'n' || ids.has(m.at));
  // the pieces no longer know their residues: a domain that was placed by them keeps the piece it was on
  const domains = params.domains
    ?.map((d): TopologyDomain => {
      const place = d.from !== undefined ? topologyDomainPlace(params, d) : null;
      if (!place) return d;
      return place.on ? { ...d, at: place.on.id, link: true, share: round3((place.on.s0 + place.on.s1) / 2) } : { ...d, at: place.elements[0] ?? place.links[0]?.id, link: place.elements.length === 0 };
    })
    .filter((d) => d.at === undefined || d.at === 'n' || ids.has(d.at));
  const { markers: _old, domains: _was, ...rest } = params;
  const many = elements.filter((e) => e.kind === 'helix').length > 14;
  const wasMany = params.elements.filter((e) => e.kind === 'helix').length > 14;
  // the sizes follow only when the diagram crosses the line between few and many helices
  const sizes = many !== wasMany ? { helixWidthMm: fresh.helixWidthMm, gapMm: fresh.gapMm, repeatGapMm: fresh.repeatGapMm } : {};
  return forgetTexts(byHand({ ...rest, ...sizes, start: fresh.start, elements, ...(markers?.length ? { markers } : {}), ...(domains?.length ? { domains } : {}) }));
}
/** The settings as a change for `changeDrawnPart`, which keeps what a change does not name: what these settings do not have is taken away. */
export function topologyPatch(params: TopologyParams): Record<string, unknown> {
  return { nTail: undefined, outsideDown: undefined, membrane: undefined, color: undefined, loopColor: undefined, names: undefined, markers: undefined, domains: undefined, textAt: undefined, textLook: undefined, textLooks: undefined, variantClasses: undefined, variantKey: undefined, source: undefined, ...params };
}
