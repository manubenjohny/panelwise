/**
 * Domains on the chain of a topology diagram that lie outside the membrane: on a loop or a tail, as a shape the
 * chain runs through, or as a stretch of the chain in a color of its own. This file says which piece of the
 * chain a domain is on and how large it is, and leads the chain of a loop or a tail through its domains.
 * `topology.ts` puts it together with the rest.
 */
import type { TopologyDomain, TopologyParams } from '../schema/illustration-types.js';

type P = [number, number];
type Curve = [P, P, P, P];
const round3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;
const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

/** A piece of a loop or a tail that runs through domains, from share `t0` to `t1` of it. */
export interface ChainPiece {
  t0: number;
  t1: number;
  /** Of the chain; for a domain, its outer edge, where marks of its residues are put. */
  curve: Curve;
  domain?: string;
}
/** A domain drawn as a shape on a loop or a tail. */
export interface HungDomain {
  d: TopologyDomain;
  /** From which share of the loop or tail to which. */
  s0: number;
  s1: number;
  w: number;
  h: number;
  /** The middle of the shape. */
  at: P;
}

/** A stretch of the chain with the residues it holds: an element, the loop after it, or a tail. */
interface Span {
  link: boolean;
  id: string;
  from: number;
  to: number;
}
/** The pieces of the chain by their residues, from the N end. Empty when the diagram does not know them. */
export function chainSpans(params: TopologyParams): Span[] {
  const known = params.elements.filter((e) => e.residues);
  if (!known.length) return [];
  const out: Span[] = [{ link: true, id: 'n', from: 1, to: known[0]!.residues![0] - 1 }];
  known.forEach((e, i) => {
    const [a, b] = e.residues!;
    out.push({ link: false, id: e.id, from: a, to: b });
    const next = known[i + 1];
    out.push({ link: true, id: e.id, from: b + 1, to: next ? next.residues![0] - 1 : Math.max(b + 1, params.source?.length ?? b + (e.after?.residues ?? 0)) });
  });
  return out.filter((s) => s.to >= s.from);
}
/** The share of a loop or a tail at which a residue lies. The N tail is drawn from the membrane out to its end. */
const shareOn = (s: Span, residue: number): number => {
  const t = s.to > s.from ? clamp((residue - s.from) / (s.to - s.from), 0, 1) : 0.5;
  return s.id === 'n' ? 1 - t : t;
};

export interface DomainPlace {
  /** On this loop or tail, over these shares of it; null: it reaches over helices. */
  on: { id: string; s0: number; s1: number } | null;
  /** The helices and pore loops it covers for the most part, and the loops with the shares it covers. */
  elements: string[];
  links: { id: string; s0: number; s1: number }[];
}
/** Where a domain lies on the chain. Null when the piece it is on is not there. */
export function topologyDomainPlace(params: TopologyParams, d: TopologyDomain): DomainPlace | null {
  const spans = d.from !== undefined && d.to !== undefined ? chainSpans(params) : [];
  if (spans.length) {
    const [a, b] = [Math.min(d.from!, d.to!), Math.max(d.from!, d.to!)];
    const parts = spans.map((s) => ({ s, n: Math.min(b, s.to) - Math.max(a, s.from) + 1 })).filter((p) => p.n > 0);
    if (!parts.length) return null;
    const shares = (s: Span): { id: string; s0: number; s1: number } => {
      const ends = [shareOn(s, Math.max(a, s.from)), shareOn(s, Math.min(b, s.to))].sort((p, q) => p - q);
      return { id: s.id, s0: round3(ends[0]!), s1: round3(ends[1]!) };
    };
    const links = parts.filter((p) => p.s.link).map((p) => shares(p.s));
    const elements = parts.filter((p) => !p.s.link && p.n >= (p.s.to - p.s.from + 1) / 2).map((p) => p.s.id);
    // one that ends a few residues inside a helix is still on its loop or tail
    const most = parts.reduce((p, q) => (q.n > p.n ? q : p));
    const on = most.s.link && !elements.length && most.n >= 0.7 * (b - a + 1) ? shares(most.s) : null;
    return { on, elements, links: on ? [on] : links };
  }
  const id = d.at ?? params.elements[params.elements.length - 1]?.id;
  if (!id || (id !== 'n' && !params.elements.some((e) => e.id === id))) return null;
  if (d.link === false && id !== 'n') return { on: null, elements: [id], links: [] };
  const share = d.share ?? 0.5;
  const on = { id, s0: round3(clamp(share - 0.06, 0, 1)), s1: round3(clamp(share + 0.06, 0, 1)) };
  return { on, elements: [], links: [on] };
}

/** The size of the shape of a domain: its own, or one by its residues (larger ones grow slowly) with room for its name. */
export function topologyDomainSize(d: TopologyDomain, name: { w: number; h: number } | null): { w: number; h: number } {
  const n = d.from !== undefined && d.to !== undefined ? Math.abs(d.to - d.from) + 1 : 100;
  const h = d.heightMm ?? round3(Math.max(clamp(3.4 + 0.22 * Math.sqrt(n), 3.4, 7.5), name ? name.h + 1.2 : 0));
  const needs = name ? nameNeeds(d, name.w) : 0;
  // a long name is written beside the shape instead
  const w = d.widthMm ?? round3(Math.max(h * 1.25, needs <= 21 ? needs : 0));
  return { w, h };
}
const nameNeeds = (d: TopologyDomain, w: number): number => (d.shape === 'box' ? w + 1.2 : w / 0.88 + 0.6);
/** Whether the name of a domain is written on it. */
export const domainNameFits = (d: TopologyDomain, size: { w: number; h: number }, name: { w: number; h: number }): boolean => nameNeeds(d, name.w) - 0.6 <= size.w + 0.01 && name.h * 0.95 <= size.h;

/** How far the edge of a shape is from its middle line, at `off` from its middle along that line. */
const edgeAt = (oval: boolean, half: number, along: number, off: number): number => (oval ? half * Math.sqrt(Math.max(0, 1 - Math.min(1, Math.abs(off) / along) ** 2)) : half);
/** The part of the outer edge of a shape on which marks are put: along it from `-0.7` to `0.7` of its half. */
function outerEdge(hung: HungDomain, way: Readonly<P>, along: Readonly<P>): Curve {
  const [rx, ry] = [hung.w / 2, hung.h / 2];
  const oval = hung.d.shape !== 'box';
  // `u` along the edge, `v` outward, both -1 to 1 of the half sizes
  const to = (u: number, v: number): P => [round3(hung.at[0] + (along[0] * u + way[0] * v) * rx), round3(hung.at[1] + (along[1] * u + way[1] * v) * ry)];
  if (!oval) return [to(-0.7, 1), to(-0.7 / 3, 1), to(0.7 / 3, 1), to(0.7, 1)];
  const a = Math.asin(0.7);
  const k = (4 / 3) * Math.tan(a / 2);
  const [s, c] = [0.7, Math.cos(a)];
  return [to(-s, c), to(-s + k * c, c + k * s), to(s - k * c, c + k * s), to(s, c)];
}

/**
 * The chain from the membrane through the domains of a tail, one beyond the other. `dir`: the way out of the
 * membrane, -1 up; `outward`: the side on which marks are put.
 */
export function tailThrough(from: Readonly<P>, hung: readonly HungDomain[], end: Readonly<P>, dir: number, outward: number): ChainPiece[] {
  const out: ChainPiece[] = [];
  let at: P = [from[0], from[1]];
  let t = 0;
  for (const h of hung) {
    const near: P = [h.at[0], round3(h.at[1] - (dir * h.h) / 2)];
    const far: P = [h.at[0], round3(h.at[1] + (dir * h.h) / 2)];
    const k = dir * Math.max(0.4, Math.abs(near[1] - at[1]) * 0.5);
    out.push({ t0: t, t1: h.s0, curve: [at, [at[0], round3(at[1] + k)], [near[0], round3(near[1] - k)], near] });
    out.push({ t0: h.s0, t1: h.s1, curve: outerEdge(h, [outward, 0], [0, dir]), domain: h.d.id });
    at = far;
    t = h.s1;
  }
  out.push({ t0: t, t1: 1, curve: [at, [at[0], round3(at[1] + (end[1] - at[1]) * 0.6)], [round3((at[0] + end[0]) / 2), end[1]], [end[0], end[1]]] });
  return out;
}
/** The chain from one helix to the next through the domains of a loop, side by side from left to right. */
export function loopThrough(from: Readonly<P>, to: Readonly<P>, hung: readonly HungDomain[], dir: number): ChainPiece[] {
  const out: ChainPiece[] = [];
  let at: P = [from[0], from[1]];
  let t = 0;
  let sideways = false;
  const across = Math.abs(to[0] - from[0]) / 2;
  hung.forEach((h, i) => {
    const last = i === hung.length - 1;
    const oval = h.d.shape !== 'box';
    // the edge that looks at the membrane, where the chain of the helix beside it comes in
    const top = (x: number): P => [round3(h.at[0] + x), round3(h.at[1] - dir * edgeAt(oval, h.h / 2, h.w / 2, x))];
    const reach = hung.length === 1 ? Math.min(h.w * 0.3, across) : h.w * 0.2;
    const near: P = sideways ? [round3(h.at[0] - h.w / 2), h.at[1]] : top(hung.length === 1 ? -reach : clamp(from[0] - h.at[0], -h.w * 0.3, h.w * 0.3));
    out.push({ t0: t, t1: h.s0, curve: sideways ? level(at, near) : upright(at, near, dir) });
    out.push({ t0: h.s0, t1: h.s1, curve: outerEdge(h, [0, dir], [1, 0]), domain: h.d.id });
    at = last ? top(hung.length === 1 ? reach : clamp(to[0] - h.at[0], -h.w * 0.3, h.w * 0.3)) : [round3(h.at[0] + h.w / 2), h.at[1]];
    t = h.s1;
    sideways = true;
  });
  out.push({ t0: t, t1: 1, curve: upright(at, to, -dir) });
  return out;
}
/** A curve that leaves and arrives straight up or down, as `way` says. */
function upright(a: Readonly<P>, b: Readonly<P>, way: number): Curve {
  const k = way * Math.max(0.4, Math.abs(b[1] - a[1]) * 0.5);
  return [[a[0], a[1]], [a[0], round3(a[1] + k)], [b[0], round3(b[1] - k)], [b[0], b[1]]];
}
function level(a: Readonly<P>, b: Readonly<P>): Curve {
  const k = Math.max(0.4, Math.abs(b[0] - a[0]) * 0.5);
  return [[a[0], a[1]], [round3(a[0] + k), a[1]], [round3(b[0] - k), b[1]], [b[0], b[1]]];
}

/** The part of a curve from one share of it to another. */
export function cutCurve(c: Curve, from: number, to: number): Curve {
  const mix = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const first = (q: Curve, t: number): Curve => {
    const [ab, bc, cd] = [mix(q[0], q[1], t), mix(q[1], q[2], t), mix(q[2], q[3], t)];
    const [abc, bcd] = [mix(ab, bc, t), mix(bc, cd, t)];
    return [q[0], ab, abc, mix(abc, bcd, t)];
  };
  const back = (q: Curve): Curve => [q[3], q[2], q[1], q[0]];
  const head = first(c, to);
  const cut = to > 0 ? back(first(back(head), 1 - from / to)) : head;
  return cut.map((p) => p.map(round3)) as Curve;
}
