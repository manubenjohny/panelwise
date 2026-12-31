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
import type { TopologyElement, TopologyLink, TopologyMarker, TopologyParams } from '../schema/illustration-types.js';
import { boxesTouch, combinedLabel, spreadRow, textBoxAt, type MarkBox } from './mark-labels.js';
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
const labelWidth = (text: string): number => Math.max(text.length * LETTER_MM, estimateTextWidthMm(text, 8, false) * 1.06);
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
  links: { id: string; kind: 'loop' | 'ntail' | 'ctail'; curve: TopologyCurve; color: string; side: 'inside' | 'outside'; apex: P; name?: string }[];
  texts: { text: string; at: P; anchor: 'start' | 'middle' | 'end'; role: 'helix' | 'repeat' | 'end' | 'side' | 'marker' | 'link' | 'key'; on?: string }[];
  markers: { id: string; at: P; mark: TopologyMarker['mark']; color: string }[];
  /** The key of the classes of variants in use, under the diagram: the mark of each class (`id` is the class's); its name is among the texts. */
  key: { id: string; at: P; mark: TopologyMarker['mark']; color: string }[];
  /** Thin lines from a mark to its label, through two or three points. */
  leaders: P[][];
  membrane?: { x0: number; x1: number; thicknessMm: number; draw: 'lipids' | 'band' | 'line'; color?: string };
  box: TopologyBox;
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

  const layout: TopologyLayout = { helices: [], pores: [], links: [], texts: [], markers: [], key: [], leaders: [], box: { x0: 0, y0: 0, x1: 0, y1: 0 } };
  const count = new Map<number, number>();
  for (const p of placed) {
    const { e } = p;
    if (e.kind === 'helix') {
      const n = (count.get(e.repeat ?? 1) ?? 0) + 1;
      count.set(e.repeat ?? 1, n);
      const name = e.name ?? `${prefix}${n}`;
      layout.helices.push({ id: e.id, box: { x0: round3(p.cx - W / 2), y0: -half, x1: round3(p.cx + W / 2), y1: half }, color: colorOf(e), name, ...(e.marks ? { marks: e.marks } : {}), entry: p.entry, exit: p.exit });
      if (names.helices !== false && name) layout.texts.push({ text: name, at: [round3(p.cx), 0], anchor: 'middle', role: 'helix', on: e.id });
    } else {
      // it dips into the membrane from the side the chain is on, and comes back
      const depth = (H * 0.6) / 0.75;
      const d = -dir(p.side) * depth;
      layout.pores.push({ id: e.id, curve: [p.entry, [p.entry[0], p.entry[1] + d], [p.exit[0], p.exit[1] + d], p.exit], color: e.color ?? loopColor, name: e.name ?? '' });
    }
  }
  const link = (id: string, kind: 'loop' | 'ntail' | 'ctail', from: P, to: P, on: 'inside' | 'outside', size: number, given: TopologyLink | undefined): void => {
    const k = (dir(on) * size) / 0.75;
    const curve: TopologyCurve = kind === 'loop' ? [from, [from[0], round3(from[1] + k)], [to[0], round3(to[1] + k)], to] : [from, [from[0], round3(from[1] + (to[1] - from[1]) * 0.6)], [round3((from[0] + to[0]) / 2), to[1]], to];
    const apex: P = kind === 'loop' ? [round3((from[0] + to[0]) / 2), round3(from[1] + dir(on) * size)] : to;
    layout.links.push({ id, kind, curve, color: given?.color ?? loopColor, side: on, apex, ...(given?.name ? { name: given.name } : {}) });
    if (given?.name) layout.texts.push({ text: given.name, at: [apex[0], round3(apex[1] + dir(on) * (TEXT_MM / 2 + 0.6))], anchor: 'middle', role: 'link', on: id });
  };
  const sizeOf = (given: TopologyLink | undefined, usual: number): number => Math.max(0.5, given?.sizeMm ?? (given?.residues !== undefined ? loopSizeFor(given.residues) : usual));
  const first = placed[0];
  const last = placed[placed.length - 1];
  if (first) {
    const size = sizeOf(params.nTail, TOPOLOGY_DEFAULTS.tailMm);
    const end: P = [round3(first.entry[0] - size * 0.4), round3(first.entry[1] + dir(first.side) * size)];
    link('n', 'ntail', first.entry, end, first.side, size, params.nTail);
    if (names.ends !== false) layout.texts.push({ text: 'N', at: [round3(end[0] - 0.8), end[1]], anchor: 'end', role: 'end', on: 'n' });
  }
  placed.forEach((p, i) => {
    const next = placed[i + 1];
    if (!next) return;
    const between = (p.e.repeat ?? 1) !== (next.e.repeat ?? 1);
    const usual = between ? Math.min(10, params.repeatGapMm * 0.55 + 3) : p.e.kind === 'pore' || next.e.kind === 'pore' ? 1.8 : TOPOLOGY_DEFAULTS.loopMm;
    link(p.e.id, 'loop', p.exit, next.entry, p.after, sizeOf(p.e.after, usual), p.e.after);
  });
  if (last) {
    const size = sizeOf(last.e.after, TOPOLOGY_DEFAULTS.tailMm);
    const end: P = [round3(last.exit[0] + size * 0.4), round3(last.exit[1] + dir(last.after) * size)];
    link(last.e.id, 'ctail', last.exit, end, last.after, size, last.e.after);
    if (names.ends !== false) layout.texts.push({ text: 'C', at: [round3(end[0] + 0.8), end[1]], anchor: 'start', role: 'end', on: last.e.id });
  }

  // how far the loops reach on each side, for the names of the repeats and the box
  const reach = { top: -half, bottom: half };
  for (const l of layout.links)
    for (let t = 0; t <= 1; t += 0.125) {
      const y = cubicAt(l.curve, t)[1];
      reach.top = Math.min(reach.top, y);
      reach.bottom = Math.max(reach.bottom, y);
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
  const written0: MarkBox[] = layout.texts.map((t) => textBoxAt(t.at, t.anchor, labelWidth(t.text), TEXT_MM));
  const strip = Math.max(half, (params.membrane?.thicknessMm ?? 0) / 2) - 0.5;
  if (strip > 0) written0.push({ x0: -1e6, y0: -strip, x1: 1e6, y1: strip });
  const labels = stacks.map((s) => {
    const text = combinedLabel(s.marks.map((m) => m.label));
    const first = s.marks.find((m) => m.label?.trim()) ?? s.marks[0]!;
    const asked = s.marks.find((m) => m.labelAt)?.labelAt;
    // on a helix the label goes out of the membrane, to the nearer side, with a thin line to its mark
    const where = asked ?? (first.link || first.at === 'n' ? 'right' : s.at[1] <= 0 ? 'above' : 'below');
    const [xs, ys] = [s.places.map((p) => p[0]), s.places.map((p) => p[1])];
    return { s, text, on: first.id, asked, where, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  });
  const written = new Map<(typeof labels)[number], { text: TopologyLayout['texts'][number]; leader?: P[] }>();
  // above and below the diagram: one row each, where labels that would run into each other are set side by side
  for (const up of [-1, 1]) {
    const row = labels
      .filter((l) => l.text && l.where === (up < 0 ? 'above' : 'below'))
      .map((l) => {
        const edge = up < 0 ? l.y0 : l.y1;
        return { l, cx: (l.x0 + l.x1) / 2, w: labelWidth(l.text) + 1, edge, y: up * (Math.max(half, Math.abs(edge)) + TOPOLOGY_DEFAULTS.loopMm + TEXT_MM / 2 + 1.6) };
      })
      .sort((p, q) => p.cx - q.cx);
    const at = spreadRow(row);
    const lean = Math.max(0, ...at.map((v, i) => Math.abs(v - row[i]!.cx)));
    const rise = lean > 0.05 ? Math.min(4, 1 + lean * 0.5) : 0;
    row.forEach((r, i) => {
      const x = round3(at[i]!);
      const y = round3(r.y + up * rise);
      const straight = Math.abs(x - r.cx) <= 0.05;
      const foot: P = [round3(r.cx), round3(r.edge + up * 1.1)];
      const leader: P[] = straight ? [foot, [round3(r.cx), round3(y - up * (TEXT_MM / 2 + 0.2))]] : [foot, [round3(r.cx), round3(r.y - up * (TEXT_MM / 2 + 0.2))], [x, round3(y - up * (TEXT_MM / 2 + 0.2))]];
      written.set(r.l, { text: { text: r.l.text, at: [x, y], anchor: 'middle', role: 'marker', on: r.l.on }, leader });
      taken.push(textBoxAt([x, y], 'middle', labelWidth(r.l.text), TEXT_MM));
      // the names of the repeats go beyond it
      reach.top = Math.min(reach.top, y - TEXT_MM / 2);
      reach.bottom = Math.max(reach.bottom, y + TEXT_MM / 2);
    });
  }
  // beside a mark: on the side that was asked for, or the usual one; where another mark or label is in the way,
  // on the other side, or a row higher or lower with a thin line
  for (const l of labels) {
    if (!l.text || (l.where !== 'right' && l.where !== 'left')) continue;
    const w = labelWidth(l.text);
    const cy = (l.y0 + l.y1) / 2;
    const d = l.where === 'right' ? 1 : -1;
    const beside = (dir: number, rows = 0): { at: P; anchor: 'start' | 'end'; dir: number; rows: number } => ({ at: [round3((dir > 0 ? l.x1 : l.x0) + dir * 1.4), round3(cy + rows * (TEXT_MM + 0.3))], anchor: dir > 0 ? 'start' : 'end', dir, rows });
    // rows away from the membrane first
    const away = cy < 0 ? -1 : 1;
    // near first: beside the mark, then a row further on either side, and so on, as far as it takes on a crowded stretch
    const options = [beside(d), ...(l.asked ? [] : [beside(-d)]), ...[1, 2, 3, -1, 4, 5, -2, 6, 7, 8].flatMap((k) => [beside(d, k * away), ...(l.asked ? [] : [beside(-d, k * away)])])];
    const blocked = (box: MarkBox): boolean => taken.some((t) => boxesTouch(t, box, 0.15)) || (!l.asked && written0.some((t) => boxesTouch(t, box, 0.15)));
    const free = options.find((o) => !blocked(textBoxAt(o.at, o.anchor, w, TEXT_MM))) ?? options[0]!;
    const leader: P[] | undefined = free.rows ? [[round3((free.dir > 0 ? l.x1 : l.x0) + free.dir * 0.95), round3(cy)], [round3(free.at[0] - free.dir * 0.3), free.at[1]]] : undefined;
    written.set(l, { text: { text: l.text, at: free.at, anchor: free.anchor, role: 'marker', on: l.on }, ...(leader ? { leader } : {}) });
    taken.push(textBoxAt(free.at, free.anchor, w, TEXT_MM));
  }
  for (const l of labels) {
    const w = written.get(l);
    if (!w) continue;
    layout.texts.push(w.text);
    if (w.leader) layout.leaders.push(w.leader);
  }

  if (several && names.repeats !== false) {
    const groups = new Map<number, { x0: number; x1: number }>();
    for (const p of placed) {
      const g = groups.get(p.e.repeat ?? 1) ?? { x0: Infinity, x1: -Infinity };
      groups.set(p.e.repeat ?? 1, { x0: Math.min(g.x0, p.cx - p.width / 2), x1: Math.max(g.x1, p.cx + p.width / 2) });
    }
    const y = out < 0 ? reach.top - TEXT_MM / 2 - 0.8 : reach.bottom + TEXT_MM / 2 + 0.8;
    for (const [r, g] of groups) layout.texts.push({ text: ROMAN[r - 1] ?? String(r), at: [round3((g.x0 + g.x1) / 2), round3(y)], anchor: 'middle', role: 'repeat' });
  }
  const span = { x0: (placed[0]?.cx ?? 0) - (placed[0]?.width ?? 0) / 2, x1: (last?.cx ?? 0) + (last?.width ?? 0) / 2 };
  if (params.membrane) {
    const air = 4;
    const ends = layout.links.filter((l) => l.kind !== 'loop').map((l) => l.curve[3][0]);
    layout.membrane = { x0: round3(Math.min(span.x0, ...ends) - air), x1: round3(Math.max(span.x1, ...ends) + air), ...params.membrane };
    if (names.sides !== false) {
      // beside the end of the membrane, clear of the chain
      const t = params.membrane.thicknessMm / 2 - TEXT_MM / 2 + 0.4;
      const x = round3(layout.membrane.x0 - 1);
      layout.texts.push({ text: names.outside ?? 'Outside', at: [x, round3(out * t)], anchor: 'end', role: 'side' }, { text: names.inside ?? 'Inside', at: [x, round3(-out * t)], anchor: 'end', role: 'side' });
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
  for (const l of layout.links) for (let t = 0; t <= 1; t += 0.125) take(...cubicAt(l.curve, t));
  for (const m of layout.markers) {
    take(m.at[0] - 1, m.at[1] - 1);
    take(m.at[0] + 1, m.at[1] + 1);
  }
  for (const t of layout.texts) {
    if (t.role === 'helix') continue;
    const w = t.role === 'marker' ? labelWidth(t.text) : t.text.length * LETTER_MM;
    const left = t.anchor === 'start' ? t.at[0] : t.anchor === 'end' ? t.at[0] - w : t.at[0] - w / 2;
    take(left, t.at[1] - TEXT_MM / 2);
    take(left + w, t.at[1] + TEXT_MM / 2);
  }
  // the key: one line for each class that has a variant on the chain, under everything else, from the left
  const inUse = params.variantKey === false ? [] : (params.variantClasses ?? []).filter((c) => (counts.get(c.id) ?? 0) > 0);
  if (inUse.length) {
    const left = b.x0;
    let y = b.y1 + 1.6 + TEXT_MM / 2;
    for (const c of inUse) {
      // with the number of its variants, where that is asked for
      const name = params.variantKey === 'counts' ? `${c.name} (${counts.get(c.id)})` : c.name;
      layout.key.push({ id: c.id, at: [round3(left + 0.85), round3(y)], mark: c.mark, color: c.color });
      layout.texts.push({ text: name, at: [round3(left + 2.5), round3(y)], anchor: 'start', role: 'key', on: c.id });
      take(left, y - TEXT_MM / 2);
      take(left + 2.5 + name.length * LETTER_MM, y + TEXT_MM / 2);
      y += TEXT_MM + 0.4;
    }
  }
  layout.box = { x0: round3(b.x0), y0: round3(b.y0), x1: round3(b.x1), y1: round3(b.y1) };
  return layout;
}

/** A point of the chain: on an element (`link` false) or on the loop after it; `at` 'n' is the N tail. Null when it is not there. */
export function topologyPoint(layout: Pick<TopologyLayout, 'helices' | 'pores' | 'links'>, at: string, link: boolean, share: number): P | null {
  const t = Math.max(0, Math.min(1, share));
  if (link || at === 'n') {
    const l = layout.links.find((x) => x.id === at);
    return l ? (cubicAt(l.curve, t).map(round3) as P) : null;
  }
  const h = layout.helices.find((x) => x.id === at);
  if (h) return [round3(h.entry[0] + (h.exit[0] - h.entry[0]) * t), round3(h.entry[1] + (h.exit[1] - h.entry[1]) * t)];
  const p = layout.pores.find((x) => x.id === at);
  return p ? (cubicAt(p.curve, t).map(round3) as P) : null;
}

export interface TopologyHit {
  kind: 'helix' | 'pore' | 'link' | 'marker';
  /** The element, the element a loop follows ('n' for the N tail), or the marker. */
  id: string;
  /** How far along the piece the point lies, 0 to 1: where a marker put here would sit. */
  share: number;
}
/** The piece of the diagram under a point of the part's frame: a marker first, then a helix, then the nearest loop within `reach` mm. */
export function topologyPieceAt(params: TopologyParams, point: Readonly<P>, reach = 1): TopologyHit | null {
  const layout = layoutTopology(params);
  const [x, y] = point;
  const marker = layout.markers.find((m) => Math.hypot(m.at[0] - x, m.at[1] - y) <= Math.max(reach, 1));
  if (marker) return { kind: 'marker', id: marker.id, share: 0 };
  for (const h of layout.helices) {
    if (x < h.box.x0 || x > h.box.x1 || y < h.box.y0 || y > h.box.y1) continue;
    return { kind: 'helix', id: h.id, share: Math.max(0, Math.min(1, (y - h.entry[1]) / (h.exit[1] - h.entry[1]))) };
  }
  let best: (TopologyHit & { far: number }) | null = null;
  const near = (kind: 'pore' | 'link', id: string, curve: TopologyCurve): void => {
    for (let i = 0; i <= 32; i++) {
      const [px, py] = cubicAt(curve, i / 32);
      const far = Math.hypot(px - x, py - y);
      if (far <= reach && (!best || far < best.far)) best = { kind, id, share: i / 32, far };
    }
  };
  for (const p of layout.pores) near('pore', p.id, p.curve);
  for (const l of layout.links) near('link', l.id, l.curve);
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
  const curve = piece.kind === 'pore' ? layout.pores.find((x) => x.id === piece.id)?.curve : layout.links.find((x) => x.id === piece.id)?.curve;
  if (!curve) return null;
  return around(Array.from({ length: 17 }, (_, i) => cubicAt(curve, i / 16)), pad);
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
  return round3(l.kind === 'loop' ? Math.abs(l.apex[1] - l.curve[0][1]) : Math.abs(l.curve[3][1] - l.curve[0][1]));
}
/** Where a loop or a tail is taken hold of to make it longer or shorter, in the frame of the part: the top of a loop, the end of a tail. Null when it is not there. */
export function topologyLinkHandle(params: TopologyParams, id: string): P | null {
  const l = layoutTopology(params).links.find((x) => x.id === id);
  if (!l) return null;
  const at = l.kind === 'loop' ? cubicAt(l.curve, 0.5) : l.curve[3];
  return [round3(at[0]), round3(at[1])];
}
/** The size a loop or a tail gets when its handle is dragged to a point of the part's frame. Only the height counts; between 0.8 and 60 mm. */
export function topologyLinkSizeAt(params: TopologyParams, id: string, point: Readonly<P>): number | null {
  const l = layoutTopology(params).links.find((x) => x.id === id);
  if (!l) return null;
  const from = l.curve[0][1];
  const sizeNow = l.kind === 'loop' ? Math.abs(l.apex[1] - from) : Math.abs(l.curve[3][1] - from);
  const handle = (l.kind === 'loop' ? cubicAt(l.curve, 0.5)[1] : l.curve[3][1]) - from;
  if (Math.abs(handle) < 1e-6 || sizeNow <= 0) return null;
  const wanted = (point[1] - from) * Math.sign(handle) * (sizeNow / Math.abs(handle));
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
  const { markers: _old, ...rest } = params;
  return byHand({ ...rest, elements: params.elements.filter((e) => e.id !== id), ...(markers?.length ? { markers } : {}) });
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
  return markers.length ? { ...rest, markers } : rest;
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
  const { markers: _old, ...rest } = params;
  const many = elements.filter((e) => e.kind === 'helix').length > 14;
  const wasMany = params.elements.filter((e) => e.kind === 'helix').length > 14;
  // the sizes follow only when the diagram crosses the line between few and many helices
  const sizes = many !== wasMany ? { helixWidthMm: fresh.helixWidthMm, gapMm: fresh.gapMm, repeatGapMm: fresh.repeatGapMm } : {};
  return byHand({ ...rest, ...sizes, start: fresh.start, elements, ...(markers?.length ? { markers } : {}) });
}
/** The settings as a change for `changeDrawnPart`, which keeps what a change does not name: what these settings do not have is taken away. */
export function topologyPatch(params: TopologyParams): Record<string, unknown> {
  return { nTail: undefined, outsideDown: undefined, membrane: undefined, color: undefined, loopColor: undefined, names: undefined, markers: undefined, variantClasses: undefined, variantKey: undefined, source: undefined, ...params };
}
