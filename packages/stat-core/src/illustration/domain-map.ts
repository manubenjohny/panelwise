/**
 * A domain map: a protein as a bar from its N end to its C end, with its domains as colored boxes at their
 * residue numbers, and marks at single residues on stems above. It needs no structure. It can be begun from
 * nothing, read from a UniProt entry (`domainMapFromUniProt`), or taken from the groups of a molecule on the
 * page (`domainMapFromChain`), which then has the same names and colors.
 *
 * `layoutDomainMap` works out where everything is drawn, in mm from the middle of the bar (x to the right,
 * y down); `drawn-parts.ts` draws it. Text keeps its size when the bar is made longer or higher.
 */
import { estimateTextWidthMm } from '../scene/layout.js';
import type { DomainMapDomain, DomainMapMarker, DomainMapParams, MoleculeGroup, TopologySource } from '../schema/illustration-types.js';
import { placeDiagramText, textGrowth, textLookOf, turnedTextBox, withoutTextsOf, type DiagramText } from './diagram-text.js';
import { combinedLabel, spreadRow } from './mark-labels.js';
import type { StructureModel } from '../structure/model.js';
import type { UniProtEntry, UniProtFeature } from './uniprot.js';

type P = [number, number];
export interface DomainMapBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const TEXT_PT = 8;
/** Height of a row of text, mm. */
const ROW = round3(TEXT_PT * (25.4 / 72) * 1.2);
const widthOf = (s: string): number => estimateTextWidthMm(s, TEXT_PT, false);

export const DOMAIN_MAP_DEFAULTS = { widthMm: 70, heightMm: 4.5, color: '#c9ced6' };
/** Colors of new domains, in turn. */
export const DOMAIN_COLORS = ['#8fa7cf', '#9fc3a8', '#d9b58a', '#c3a0c9', '#d99a9a', '#9cc4cc', '#c8c08a', '#a9a9c9'];
/** Size of a mark and the length of its stem, mm. */
export const DOMAIN_MARK = { sizeMm: 1.7, stemMm: 2.4 };

/** A map to begin with: a chain of 600 residues with two domains. */
export function defaultDomainMap(): DomainMapParams {
  return {
    first: 1,
    last: 600,
    widthMm: DOMAIN_MAP_DEFAULTS.widthMm,
    heightMm: DOMAIN_MAP_DEFAULTS.heightMm,
    domains: [
      { id: 'd1', name: 'Domain 1', from: 60, to: 210, color: DOMAIN_COLORS[0]! },
      { id: 'd2', name: 'Domain 2', from: 300, to: 480, color: DOMAIN_COLORS[1]! },
    ],
  };
}

export interface DomainMapLayout {
  /** The thin bar of the chain. */
  chain: DomainMapBox;
  domains: { id: string; box: DomainMapBox; color: string; shape: 'box' | 'oval' }[];
  /** `on`: the domain a name is written on (it fits inside), for its color. */
  texts: DomainMapText[];
  markers: { id: string; at: P; mark: DomainMapMarker['mark']; color: string }[];
  /** The key of the classes of variants in use, under the map: the mark of each class (`id` is the class's); its name is among the texts. */
  key: { id: string; at: P; mark: DomainMapMarker['mark']; color: string }[];
  /** Thin lines through two or more points: the stem of a mark, and from a domain to a name that is written farther away. */
  leaders: P[][];
  box: DomainMapBox;
}

export interface DomainMapText extends DiagramText {
  role: 'domain' | 'number' | 'end' | 'marker' | 'key';
  on?: string;
}

/** The residues of a map, at least one. */
const span = (p: Pick<DomainMapParams, 'first' | 'last'>): number => Math.max(1, p.last - p.first + 1);
/** The domains that lie on the chain, cut to it, from the N end. */
function shownDomains(p: DomainMapParams): DomainMapDomain[] {
  return p.domains
    .map((d) => ({ ...d, from: Math.max(p.first, Math.min(d.from, d.to)), to: Math.min(p.last, Math.max(d.from, d.to)) }))
    .filter((d) => d.to >= d.from)
    .sort((a, b) => a.from - b.from || a.to - b.to);
}

/** The box of a text: a little more than the estimate, for a letter drawn wider than that must not be cut off at the edge of the box. */
function textBoxOf(t: DomainMapText): DomainMapBox {
  const grown = textGrowth(t.look ?? {});
  return turnedTextBox(t.at, t.anchor, widthOf(t.text) * 1.1 * grown.wide + 0.5, ROW * grown.high, t.turn ?? 0);
}
const spread = spreadRow;
/** A label had to move this far sideways to be written level: from here on the labels of the marks are written upright. */
const UPRIGHT_FROM_MM = 6;

/** Where everything of a domain map is drawn. */
export function layoutDomainMap(params: DomainMapParams): DomainMapLayout {
  const W = Math.max(1, params.widthMm);
  const H = Math.max(0.5, params.heightMm);
  const n = span(params);
  /** The left edge of a residue. */
  const x = (residue: number): number => round3(-W / 2 + ((residue - params.first) / n) * W);
  const thin = Math.min(1.2, H * 0.3);
  const layout: DomainMapLayout = { chain: { x0: -W / 2, y0: -thin / 2, x1: W / 2, y1: thin / 2 }, domains: [], texts: [], markers: [], key: [], leaders: [], box: { x0: -W / 2, y0: -H / 2, x1: W / 2, y1: H / 2 } };
  // each text is written as it is set for it, and stands where it was moved to
  const growth = (key: string): { wide: number; high: number } => textGrowth(textLookOf(params, key));
  const wide = (key: string, text: string): number => widthOf(text) * growth(key).wide;
  const row = (key: string): number => ROW * growth(key).high;
  /** The highest of the texts that a kind of text may have. */
  const highest = (keys: readonly string[]): number => Math.max(ROW * growth('').high, ...keys.map(row));
  const put = (t: Omit<DomainMapText, 'look' | 'moved'>): DomainMapText => {
    const look = textLookOf(params, t.key);
    const by = params.textAt?.[t.key];
    const made: DomainMapText = { ...t, ...(by ? { at: [round3(t.at[0] + by[0]), round3(t.at[1] + by[1])] as P, moved: true } : {}), ...(look.turnDeg !== undefined ? { turn: look.turnDeg } : {}), ...(Object.keys(look).length ? { look } : {}) };
    layout.texts.push(made);
    return made;
  };
  const boxOf = (t: DomainMapText): DomainMapBox => textBoxOf(t);
  const domains = shownDomains(params);
  for (const d of domains) layout.domains.push({ id: d.id, box: { x0: x(d.from), y0: round3(-H / 2), x1: x(d.to + 1), y1: round3(H / 2) }, color: d.color, shape: d.shape === 'oval' ? 'oval' : 'box' });

  const marks = (params.markers ?? []).filter((m) => m.residue >= params.first && m.residue <= params.last).sort((p, q) => p.residue - q.residue);
  const free = (row: readonly [number, number][], from: number, to: number, gap: number): boolean => row.every(([c, d]) => to + gap <= c || from - gap >= d);

  // ---- residue numbers under the bar: the two ends first, then the borders of the domains where there is room
  const numbers = params.names?.numbers ?? true;
  if (numbers !== false) {
    const taken: [number, number][] = [];
    const write = (key: string, residue: number, at: number, anchor: 'start' | 'middle' | 'end'): void => {
      const text = String(residue);
      const y = round3(H / 2 + 0.4 + row(key) / 2);
      const w = wide(key, text);
      const from = anchor === 'start' ? at : anchor === 'end' ? at - w : at - w / 2;
      if (!free(taken, from, from + w, 0.8)) return;
      taken.push([from, from + w]);
      put({ key, text, at: [round3(at), y], anchor, role: 'number' });
    };
    write('number:first', params.first, -W / 2, 'start');
    if (params.last > params.first) write('number:last', params.last, W / 2, 'end');
    if (numbers !== 'ends') {
      for (const d of domains) if (d.from > params.first) write(`from:${d.id}`, d.from, x(d.from), 'middle');
      for (const d of domains) if (d.to < params.last) write(`to:${d.id}`, d.to, x(d.to + 1), 'middle');
    }
  }
  if (params.names?.ends !== false) {
    put({ key: 'end:n', text: 'N', at: [round3(-W / 2 - 0.8), 0], anchor: 'end', role: 'end' });
    put({ key: 'end:c', text: 'C', at: [round3(W / 2 + 0.8), 0], anchor: 'start', role: 'end' });
  }

  // ---- names: on the domain where they fit. The others in one row above the bar; on a map with marks, which
  // stand above, under the numbers instead. Names that would run into each other are spread out, with a thin
  // line from each to its domain
  const under = H / 2 + (numbers !== false ? 0.4 + highest(layout.texts.filter((t) => t.role === 'number').map((t) => t.key)) : 0);
  const outside: { key: string; text: string; cx: number; w: number }[] = [];
  if (params.names?.domains !== false) {
    for (const d of domains) {
      const name = d.name?.trim();
      if (!name) continue;
      const box = layout.domains.find((k) => k.id === d.id)!.box;
      const key = `domain:${d.id}`;
      const [w, cx] = [wide(key, name), (box.x0 + box.x1) / 2];
      const room = (box.x1 - box.x0) * (d.shape === 'oval' ? 0.72 : 1) - 0.8;
      // a name that was moved takes no place in the row of the others
      if ((w <= room && H >= row(key) * 0.85) || params.textAt?.[key]) put({ key, text: name, at: [round3(cx), 0], anchor: 'middle', role: 'domain', on: d.id });
      else outside.push({ key, text: name, cx, w: w + 1 });
    }
  }
  const places = spread(outside);
  const leanOf = (at: readonly number[], of: readonly { cx: number }[]): number => Math.max(0, ...at.map((v, i) => Math.abs(v - of[i]!.cx)));
  const riseFor = (lean: number): number => (lean > 0.05 ? Math.min(5, 1.2 + lean * 0.6) : 0);
  const nameRise = riseFor(leanOf(places, outside));
  const nameRow = highest(outside.map((o) => o.key));
  outside.forEach((o, i) => {
    const at = places[i]!;
    const down = marks.length > 0;
    // from the bar outward: where the line begins, where it bends, where the name is
    const foot = down ? under + 0.2 : -H / 2;
    const side = down ? 1 : -1;
    const y = down ? under + 0.3 + nameRise + nameRow / 2 : -H / 2 - 0.5 - nameRise - nameRow / 2;
    put({ key: o.key, text: o.text, at: [round3(at), round3(y)], anchor: 'middle', role: 'domain' });
    if (nameRise > 0) {
      const end = y - side * (row(o.key) / 2 - 0.3);
      layout.leaders.push(Math.abs(at - o.cx) <= 0.05 ? [[round3(o.cx), round3(foot)], [round3(at), round3(end)]] : [[round3(o.cx), round3(foot)], [round3(o.cx), round3(foot + side * 0.5)], [round3(at), round3(end)]]);
    }
  });

  // ---- marks on stems above the bar. The marks of one residue stand on one stem, one above the other, with
  // one label. Stems that are too near each other for their labels are spread out, and lean; where a label
  // would have to move far for that, the labels are written upright instead, which takes little room
  const classes = new Map((params.variantClasses ?? []).map((c) => [c.id, c]));
  const stems: { residue: number; marks: DomainMapMarker[] }[] = [];
  for (const m of marks) {
    const last = stems[stems.length - 1];
    if (last && last.residue === m.residue) last.marks.push(m);
    else stems.push({ residue: m.residue, marks: [m] });
  }
  const STEP = DOMAIN_MARK.sizeMm + 0.25;
  const level = stems.map((s) => {
    // the labels of the marks can be left out as a whole
    const label = params.names?.marks === false ? '' : combinedLabel(s.marks.map((m) => m.label));
    const key = `marker:${(s.marks.find((m) => m.label?.trim()) ?? s.marks[0]!).id}`;
    const away = params.textAt?.[key];
    return { s, key, away, label, cx: x(s.residue) + W / n / 2, w: Math.max(DOMAIN_MARK.sizeMm, label && !away ? wide(key, label) : 0) + 0.8 };
  });
  const levelAt = spread(level);
  const upright = params.markLabels === 'upright' || (params.markLabels !== 'level' && level.some((h) => h.label) && leanOf(levelAt, level) > UPRIGHT_FROM_MM);
  const heads = upright ? level.map((h) => ({ ...h, w: Math.max(DOMAIN_MARK.sizeMm, h.label && !h.away ? row(h.key) : 0) + 0.4 })) : level;
  const headAt = upright ? spread(heads) : levelAt;
  const rise = DOMAIN_MARK.stemMm + riseFor(leanOf(headAt, heads));
  const counts = new Map<string, number>();
  heads.forEach((h, i) => {
    const at = headAt[i]!;
    const on = domains.some((d) => h.s.residue >= d.from && h.s.residue <= d.to);
    const foot = on ? -H / 2 : -thin / 2;
    const y = round3(-H / 2 - rise - DOMAIN_MARK.sizeMm / 2);
    const top = y + DOMAIN_MARK.sizeMm / 2 - 0.1;
    const straight = Math.abs(at - h.cx) <= 0.05;
    layout.leaders.push(straight ? [[round3(h.cx), round3(foot)], [round3(h.cx), round3(top)]] : [[round3(h.cx), round3(foot)], [round3(h.cx), round3(-H / 2 - 0.8)], [round3(at), round3(top + 0.9)], [round3(at), round3(top)]]);
    h.s.marks.forEach((m, k) => {
      // a variant is drawn with the mark and the color of its class
      const cls = m.variantClass ? classes.get(m.variantClass) : undefined;
      if (cls) counts.set(cls.id, (counts.get(cls.id) ?? 0) + 1);
      layout.markers.push({ id: m.id, at: [round3(at), round3(y - k * STEP)], mark: cls?.mark ?? m.mark, color: cls?.color ?? m.color });
    });
    if (!h.label) return;
    const above = y - (h.s.marks.length - 1) * STEP - DOMAIN_MARK.sizeMm / 2;
    const labelled = (h.s.marks.find((m) => m.label?.trim()) ?? h.s.marks[0]!).id;
    if (h.away) {
      // one that was moved is as far from the middle of its marks as it was put, with a thin line where it is far
      const mark: P = [at, y - ((h.s.marks.length - 1) * STEP) / 2];
      const made = put({ key: h.key, text: h.label, at: [round3(mark[0]), round3(mark[1])], anchor: 'middle', role: 'marker', on: labelled });
      const box = boxOf(made);
      const foot = h.s.marks.map((_, k): P => [at, y - k * STEP]).reduce((p, q) => (Math.hypot(q[0] - made.at[0], q[1] - made.at[1]) < Math.hypot(p[0] - made.at[0], p[1] - made.at[1]) ? q : p));
      const tip: P = [Math.max(box.x0, Math.min(box.x1, foot[0])), Math.max(box.y0, Math.min(box.y1, foot[1]))];
      const far = Math.hypot(tip[0] - foot[0], tip[1] - foot[1]);
      if (far > 2.2) layout.leaders.push([[round3(foot[0] + ((tip[0] - foot[0]) / far) * 1.1), round3(foot[1] + ((tip[1] - foot[1]) / far) * 1.1)], [round3(tip[0]), round3(tip[1])]]);
    } else if (upright) put({ key: h.key, text: h.label, at: [round3(at), round3(above - 0.4)], anchor: 'start', role: 'marker', turn: -90, on: labelled });
    else put({ key: h.key, text: h.label, at: [round3(at), round3(above - 0.3 - row(h.key) / 2)], anchor: 'middle', role: 'marker', on: labelled });
  });

  // ---- the box around all of it
  const b = layout.box;
  const grow = (x0: number, y0: number, x1: number, y1: number): void => {
    b.x0 = Math.min(b.x0, x0);
    b.y0 = Math.min(b.y0, y0);
    b.x1 = Math.max(b.x1, x1);
    b.y1 = Math.max(b.y1, y1);
  };
  const room = (t: DomainMapText): void => {
    const q = boxOf(t);
    grow(q.x0, q.y0, q.x1, q.y1);
  };
  for (const t of layout.texts) room(t);
  for (const m of layout.markers) grow(m.at[0] - DOMAIN_MARK.sizeMm / 2, m.at[1] - DOMAIN_MARK.sizeMm / 2, m.at[0] + DOMAIN_MARK.sizeMm / 2, m.at[1] + DOMAIN_MARK.sizeMm / 2);
  // the key: one line for each class that has a variant on the chain, under everything else, from the left
  const inUse = params.variantKey === false ? [] : (params.variantClasses ?? []).filter((c) => (counts.get(c.id) ?? 0) > 0);
  if (inUse.length) {
    const left = b.x0;
    let y = b.y1 + 1.2;
    for (const c of inUse) {
      const key = `key:${c.id}`;
      const tall = Math.max(ROW, row(key));
      y += tall / 2;
      const name = params.variantKey === 'counts' ? `${c.name} (${counts.get(c.id)})` : c.name;
      layout.key.push({ id: c.id, at: [round3(left + DOMAIN_MARK.sizeMm / 2), round3(y)], mark: c.mark, color: c.color });
      const text = put({ key, text: name, at: [round3(left + DOMAIN_MARK.sizeMm + 0.8), round3(y)], anchor: 'start', role: 'key', on: c.id });
      grow(left, y - tall / 2, left + DOMAIN_MARK.sizeMm, y + tall / 2);
      room(text);
      y += tall / 2 + 0.2;
    }
  }
  layout.box = { x0: round3(b.x0), y0: round3(b.y0), x1: round3(b.x1), y1: round3(b.y1) };
  return layout;
}

/** The boxes of the texts of a map in the frame of the part: what a page takes hold of to move one. */
export function domainMapTextBoxes(params: DomainMapParams): { key: string; role: DomainMapText['role']; on?: string; text: string; box: DomainMapBox; moved: boolean }[] {
  return layoutDomainMap(params).texts.map((t) => ({ key: t.key, role: t.role, ...(t.on !== undefined ? { on: t.on } : {}), text: t.text, box: textBoxOf(t), moved: t.moved === true }));
}
/** Moves a text by a way in the frame of the part, mm. It is kept as far from its usual place; the label of marks as far from them. */
export function moveDomainMapText(params: DomainMapParams, key: string, by: Readonly<P>): DomainMapParams {
  const t = domainMapTextBoxes(params).find((x) => x.key === key);
  if (!t) return params;
  const old = params.textAt?.[key];
  if (old) return placeDiagramText(params, key, [old[0] + by[0], old[1] + by[1]]);
  // where its middle is now, and where the place it is counted from will be once it is moved
  const home = placeDiagramText(params, key, [0, 0]);
  const from = layoutDomainMap(home).texts.find((x) => x.key === key)?.at;
  const middle: P = [(t.box.x0 + t.box.x1) / 2, (t.box.y0 + t.box.y1) / 2];
  const at = layoutDomainMap(params).texts.find((x) => x.key === key)!;
  if (!from) return params;
  const now: P = at.anchor === 'middle' && !at.turn ? at.at : t.role === 'marker' ? middle : at.at;
  return placeDiagramText(params, key, [now[0] - from[0] + by[0], now[1] - from[1] + by[1]]);
}
const forgetTexts = (params: DomainMapParams, of: RegExp): DomainMapParams => withoutTextsOf(params, (key) => of.test(key));

// ---- pointing at it ------------------------------------------------------------------------------------

/** The residue at a point of the bar (mm from its middle), or null beside the bar. */
export function domainMapResidueAt(params: DomainMapParams, point: Readonly<P>, reach = 0.8): number | null {
  const [W, H] = [Math.max(1, params.widthMm), Math.max(0.5, params.heightMm)];
  if (Math.abs(point[1]) > H / 2 + reach || point[0] < -W / 2 - reach || point[0] > W / 2 + reach) return null;
  const share = Math.max(0, Math.min(0.999999, (point[0] + W / 2) / W));
  return params.first + Math.floor(share * span(params));
}
/** The domain at a point of the bar, the shortest one where they overlap, or null. */
export function domainAt(params: DomainMapParams, point: Readonly<P>, reach = 0.8): string | null {
  const residue = domainMapResidueAt(params, point, reach);
  if (residue === null) return null;
  const hit = shownDomains(params).filter((d) => residue >= d.from && residue <= d.to).sort((a, b) => a.to - a.from - (b.to - b.from));
  return hit[0]?.id ?? null;
}

// ---- changing it ---------------------------------------------------------------------------------------

const nextId = (taken: readonly { id: string }[], letter: string): string => {
  let k = taken.length + 1;
  while (taken.some((t) => t.id === `${letter}${k}`)) k++;
  return `${letter}${k}`;
};
/** The source says that the map was changed by hand since it was read. */
const edited = (p: DomainMapParams): DomainMapParams => (p.source && !p.source.edited ? { ...p, source: { ...p.source, edited: true } } : p);

/** A new domain. Without residues it is put in the longest stretch that has none, and takes the next color. */
export function addDomain(params: DomainMapParams, domain: Partial<Omit<DomainMapDomain, 'id'>> = {}): { params: DomainMapParams; id: string } {
  const id = nextId(params.domains, 'd');
  let [from, to] = [domain.from, domain.to];
  if (from === undefined || to === undefined) {
    // the longest free stretch; a domain fills the middle three fifths of it
    const taken = shownDomains(params);
    let best: [number, number] = [params.first, params.first - 1];
    let at = params.first;
    for (const d of [...taken, { from: params.last + 1, to: params.last + 1 }]) {
      if (d.from - at > best[1] - best[0] + 1) best = [at, d.from - 1];
      at = Math.max(at, d.to + 1);
    }
    const free = best[1] - best[0] + 1;
    if (free < 1) best = [params.first, params.last];
    const len = best[1] - best[0] + 1;
    const pad = Math.floor(len * 0.2);
    [from, to] = [best[0] + pad, best[1] - pad];
  }
  const made: DomainMapDomain = { id, name: domain.name ?? `Domain ${params.domains.length + 1}`, from: Math.round(Math.min(from, to)), to: Math.round(Math.max(from, to)), color: domain.color ?? DOMAIN_COLORS[params.domains.length % DOMAIN_COLORS.length]!, ...(domain.shape ? { shape: domain.shape } : {}) };
  return { params: edited({ ...params, domains: [...params.domains, made] }), id };
}
/** Changes a domain. Its two ends are kept in order and on the chain. */
export function changeDomain(params: DomainMapParams, id: string, change: Partial<Omit<DomainMapDomain, 'id'>>): DomainMapParams {
  const fit = (v: number): number => Math.max(params.first, Math.min(params.last, Math.round(v)));
  return edited({
    ...params,
    domains: params.domains.map((d) => {
      if (d.id !== id) return d;
      const next: DomainMapDomain = { ...d, ...change };
      if ('shape' in change && !change.shape) delete next.shape;
      if ('name' in change && !change.name?.trim()) delete next.name;
      const [a, b] = [fit(next.from), fit(next.to)];
      return { ...next, from: Math.min(a, b), to: Math.max(a, b) };
    }),
  });
}
export function removeDomain(params: DomainMapParams, id: string): DomainMapParams {
  return forgetTexts(edited({ ...params, domains: params.domains.filter((d) => d.id !== id) }), new RegExp(`^(domain|from|to):${id}$`));
}
/** A mark at a residue. */
export function addDomainMarker(params: DomainMapParams, residue: number, marker: Partial<Omit<DomainMapMarker, 'id' | 'residue'>> = {}): { params: DomainMapParams; id: string } {
  const list = params.markers ?? [];
  const id = nextId(list, 'm');
  const made: DomainMapMarker = { id, residue: Math.max(params.first, Math.min(params.last, Math.round(residue))), mark: marker.mark ?? 'dot', color: marker.color ?? '#d1495b', ...(marker.label?.trim() ? { label: marker.label.trim() } : {}), ...(marker.variantClass ? { variantClass: marker.variantClass } : {}) };
  return { params: { ...params, markers: [...list, made] }, id };
}
export function changeDomainMarker(params: DomainMapParams, id: string, change: Partial<Omit<DomainMapMarker, 'id'>>): DomainMapParams {
  return {
    ...params,
    markers: (params.markers ?? []).map((m) => {
      if (m.id !== id) return m;
      const next: DomainMapMarker = { ...m, ...change };
      if ('label' in change && !change.label?.trim()) delete next.label;
      if ('variantClass' in change && !change.variantClass) delete next.variantClass;
      return { ...next, residue: Math.max(params.first, Math.min(params.last, Math.round(next.residue))) };
    }),
  };
}
export function removeDomainMarker(params: DomainMapParams, id: string): DomainMapParams {
  const markers = (params.markers ?? []).filter((m) => m.id !== id);
  const { markers: _old, ...rest } = params;
  return forgetTexts(markers.length ? { ...rest, markers } : rest, new RegExp(`^marker:${id}$`));
}
/** Sets the two ends of the chain. Domains and marks keep their residue numbers; what falls off the chain is not drawn. */
export function changeDomainMapEnds(params: DomainMapParams, first: number, last: number): DomainMapParams {
  const [a, b] = [Math.round(Math.min(first, last)), Math.round(Math.max(first, last))];
  return edited({ ...params, first: a, last: Math.max(a, b) });
}

// ---- from a UniProt entry ------------------------------------------------------------------------------

/** The features that are drawn as domains, with the name for one that has no note of its own. Both forms of the keys. */
const DOMAIN_KEYS: Record<string, string> = {
  SIGNAL: 'Signal',
  TRANSIT: 'Transit peptide',
  'TRANSIT PEPTIDE': 'Transit peptide',
  PROPEP: 'Propeptide',
  PROPEPTIDE: 'Propeptide',
  DOMAIN: '',
  REPEAT: '',
  ZN_FING: 'Zinc finger',
  'ZINC FINGER': 'Zinc finger',
  DNA_BIND: 'DNA binding',
  'DNA BINDING': 'DNA binding',
  COILED: 'Coiled coil',
  'COILED COIL': 'Coiled coil',
  TRANSMEM: 'TM',
  INTRAMEM: '',
};
const MEMBRANE_COLOR = '#b9a888';

export interface UniProtDomainMap {
  params: DomainMapParams;
  /** What was read and what was left out, in plain sentences for the screen. */
  notes: string[];
}
/**
 * A domain map from an entry: its length, and a domain for each signal or transit peptide, propeptide, domain,
 * repeat, zinc finger, DNA-binding stretch, coiled coil and membrane-crossing segment that the entry names.
 * Where two overlap, the one that begins first is kept. Domains of one name (LRR 1, LRR 2) share a color.
 * Throws when the entry gives no length.
 */
export function domainMapFromUniProt(entry: UniProtEntry, fileName: string): UniProtDomainMap {
  const called = entry.entryName || entry.accession || 'This entry';
  const found = entry.features.filter((f) => f.key in DOMAIN_KEYS).sort((a, b) => a.first - b.first || b.last - a.last);
  const length = entry.length || Math.max(0, ...entry.features.map((f) => f.last));
  if (!length) throw new Error(`${called} does not give the length of its sequence, so there is no bar to draw from it.`);
  const kept: UniProtFeature[] = [];
  const left: UniProtFeature[] = [];
  for (const f of found) (kept.length && f.first <= kept[kept.length - 1]!.last ? left : kept).push(f);
  const nameOf = (f: UniProtFeature): string => {
    const note = f.note.replace(/;.*$/, '').replace(/^Helical$/i, '').trim();
    if (f.key === 'TRANSMEM' || f.key === 'INTRAMEM') return '';
    return note || DOMAIN_KEYS[f.key] || '';
  };
  const colors = new Map<string, string>();
  const colorOf = (f: UniProtFeature): string => {
    if (f.key === 'TRANSMEM' || f.key === 'INTRAMEM') return MEMBRANE_COLOR;
    // LRR 1 and LRR 2 are one kind
    const kind = (nameOf(f) || f.key).replace(/\s*\d+$/, '').toLowerCase();
    if (!colors.has(kind)) colors.set(kind, DOMAIN_COLORS[colors.size % DOMAIN_COLORS.length]!);
    return colors.get(kind)!;
  };
  const domains = kept.map((f, i): DomainMapDomain => {
    const name = nameOf(f);
    return { id: `d${i + 1}`, ...(name ? { name } : {}), from: f.first, to: Math.min(length, f.last), color: colorOf(f) };
  });
  const source: TopologySource = {
    database: 'UniProt',
    accession: entry.accession,
    ...(entry.entryName ? { entryName: entry.entryName } : {}),
    ...(entry.protein ? { protein: entry.protein } : {}),
    ...(entry.gene ? { gene: entry.gene } : {}),
    ...(entry.organism ? { organism: entry.organism } : {}),
    length,
    fileName,
    ...(entry.license ? { license: entry.license } : {}),
  };
  const crossing = kept.filter((f) => f.key === 'TRANSMEM').length;
  const notes = [
    `${entry.protein || called}: ${length} residues, ${domains.length === 1 ? '1 domain' : `${domains.length} domains`} read from ${fileName}.`,
    ...(crossing ? [`${crossing} membrane-crossing ${crossing === 1 ? 'segment is' : 'segments are'} drawn in one color, without names.`] : []),
    ...(left.length ? [`${left.length} ${left.length === 1 ? 'feature that overlaps another was' : 'features that overlap others were'} left out: ${[...new Set(left.map((f) => nameOf(f) || f.key))].slice(0, 6).join(', ')}.`] : []),
    ...(domains.length ? [] : ['The entry names no domains. Add them by hand.']),
  ];
  return { params: { first: 1, last: length, widthMm: DOMAIN_MAP_DEFAULTS.widthMm, heightMm: DOMAIN_MAP_DEFAULTS.heightMm, domains, source }, notes };
}

// ---- from a molecule -----------------------------------------------------------------------------------

/**
 * The domain map of one chain of a structure, with the groups of its molecule as the domains: each stretch of
 * the chain that a group names by residue numbers, with the group's name and color. A group that is the whole
 * chain gives the bar its color. Null when the structure has no such chain.
 */
export function domainMapFromChain(model: StructureModel, chainId: string, groups: readonly Pick<MoleculeGroup, 'id' | 'name' | 'parts' | 'color'>[] = []): DomainMapParams | null {
  const numbers = model.chains.filter((c) => c.id === chainId).flatMap((c) => model.residues.slice(c.residueStart, c.residueEnd).map((r) => r.number));
  if (!numbers.length) return null;
  const [first, last] = [Math.min(...numbers), Math.max(...numbers)];
  const domains: DomainMapDomain[] = [];
  let color: string | undefined;
  for (const g of groups) {
    const mine = g.parts.filter((p) => p.chainId === chainId);
    if (mine.some((p) => !p.first && !p.last)) color ??= g.color;
    mine
      .filter((p) => p.first || p.last)
      .forEach((p, i, all) => {
        const [from, to] = [p.first?.number ?? first, p.last?.number ?? last];
        domains.push({ id: `d${domains.length + 1}`, name: (g.name?.trim() || g.id) + (all.length > 1 ? ` ${i + 1}` : ''), from: Math.max(first, Math.min(from, to)), to: Math.min(last, Math.max(from, to)), color: g.color });
      });
  }
  return { first, last, widthMm: DOMAIN_MAP_DEFAULTS.widthMm, heightMm: DOMAIN_MAP_DEFAULTS.heightMm, domains, ...(color ? { color } : {}) };
}

/** The settings as a change for `changeDrawnPart`, which keeps what a change does not name: what these settings do not have is taken away. */
export function domainMapPatch(params: DomainMapParams): Record<string, unknown> {
  return { markers: undefined, textAt: undefined, textLook: undefined, textLooks: undefined, variantClasses: undefined, variantKey: undefined, markLabels: undefined, color: undefined, names: undefined, source: undefined, ...params };
}
/** New residues and domains with the look of a map that is there: its size on the page, what is written, and its marks that still lie on the chain. */
export function domainMapWithLook(fresh: DomainMapParams, look: DomainMapParams): DomainMapParams {
  const markers = (look.markers ?? []).filter((m) => m.residue >= fresh.first && m.residue <= fresh.last);
  return { ...fresh, widthMm: look.widthMm, heightMm: look.heightMm, ...(look.names ? { names: look.names } : {}), ...(markers.length ? { markers } : {}), ...(fresh.color ? {} : look.color ? { color: look.color } : {}) };
}
