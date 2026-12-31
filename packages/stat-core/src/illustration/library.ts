/**
 * Library items: a drawing, or some parts of one, kept outside a project to be placed into others.
 *
 * An item holds its parts as a drawing holds them, on a page of their own size, and names the assets they
 * need (a molecule's picture and structure, an artwork's drawing). Placing an item copies the parts and the
 * assets into the project: a project never needs the library to open. `libraryRef` on a placed part says
 * where it came from, for the record only.
 *
 * Nothing here reads or writes a file; `@sigcurve/stat-data` packs an item into one file.
 */

import { IllustrationSchema } from '../schema/illustration-zod.js';
import type { Illustration, IllustrationLook, IllustrationPart, LibraryRef, PartAttachment } from '../schema/illustration-types.js';
import { ILLUSTRATION_SCHEMA_VERSION, type SigCurveWorkspace, type WorkspaceAsset } from '../schema/types.js';
import { withContentAssets } from './content-assets.js';
import { partInkBox } from './part-geometry.js';
import { freeGroupId } from './groups.js';
import { addIllustration, findIllustration, illustrationOf, withIllustration, withoutLoneGroups } from './project.js';
import { sha256Hex } from './sha256.js';
import { illustrationInState } from './states.js';
import { timelineAsCopy } from './timeline-recording.js';

export const LIBRARY_ITEM_FORMAT = 'panelwise-library-item' as const;
export const LIBRARY_ITEM_VERSION = 1 as const;
/** Room around the parts on the page of an item, mm. */
export const LIBRARY_ITEM_MARGIN_MM = 1;

export interface LibraryItem {
  format: typeof LIBRARY_ITEM_FORMAT;
  version: typeof LIBRARY_ITEM_VERSION;
  /** Stays the same when the item is saved again under the same name at the same time; two items never share one. */
  id: string;
  name: string;
  /** Words to find it by, besides its name. */
  keywords?: string[];
  note?: string;
  /** The page the parts lie on: their box and a little room. */
  widthMm: number;
  heightMm: number;
  look?: IllustrationLook;
  parts: IllustrationPart[];
  /** Where the item as a whole is from, its license and the line to credit it with, as the user states them. */
  source?: string;
  license?: string;
  credit?: string;
  /** The version of the saved-file format the parts are written in. */
  madeWith: string;
  /** ISO time. */
  savedAt: string;
}

export interface LibraryItemMeta {
  name: string;
  keywords?: readonly string[];
  note?: string;
  source?: string;
  license?: string;
  credit?: string;
  /** ISO time of saving. */
  now: string;
}

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const words = (text: string | undefined): string | undefined => {
  const t = text?.replace(/\s+/g, ' ').trim();
  return t ? t : undefined;
};

/** The assets of a project that these parts name. */
function assetsOf(ws: Pick<SigCurveWorkspace, 'assets'>, parts: readonly IllustrationPart[]): WorkspaceAsset[] {
  const text = JSON.stringify(parts);
  return (ws.assets ?? []).filter((a) => text.includes(`"${a.id}"`));
}

/**
 * A part as it goes into a library item or comes out of one. What names another part (where either end of an
 * arrow is held, what a label or a modification sits on, the molecule another was placed on) is renamed by
 * `ids`, and is taken away when that part does not come along: an id of the item may be the id of an unrelated
 * part where the item is placed. A timeline comes as a copy that follows no recording, for the same reason.
 */
function carried(part: IllustrationPart, ids: ReadonlyMap<string, string>): IllustrationPart {
  let next = part as IllustrationPart & { attachEnd?: PartAttachment };
  for (const end of ['attach', 'attachEnd'] as const) {
    const held = next[end];
    if (!held) continue;
    const to = ids.get(held.to);
    if (to === undefined) {
      const { [end]: _gone, ...rest } = next;
      next = rest as typeof next;
    } else if (to !== held.to) next = { ...next, [end]: { ...held, to } };
  }
  if (next.type === 'molecule' && next.params.placed) {
    const on = ids.get(next.params.placed.on);
    if (on === undefined) {
      const { placed: _gone, ...params } = next.params;
      next = { ...next, params };
    } else if (on !== next.params.placed.on) next = { ...next, params: { ...next.params, placed: { ...next.params.placed, on } } };
  }
  if (next.type === 'timeline') {
    const params = timelineAsCopy(next.params);
    if (params !== next.params) next = { ...next, params };
  }
  return next;
}

/**
 * An item from a drawing: all its parts, or the named ones, as the given state shows them. The parts keep
 * their places against each other; the page of the item is their box and a little room. States are not carried.
 */
export function libraryItemFromParts(
  ws: SigCurveWorkspace,
  illustrationId: string,
  partIds: readonly string[] | undefined,
  meta: LibraryItemMeta,
  stateId?: string,
): { item: LibraryItem; assets: WorkspaceAsset[] } {
  const name = words(meta.name);
  if (!name) throw new Error('Give the item a name');
  const stored = illustrationOf(ws, illustrationId);
  const d = illustrationInState(ws, stored, stateId);
  const wanted = partIds ? new Set(partIds) : null;
  const chosen = d.parts.filter((p) => !wanted || wanted.has(p.id));
  if (!chosen.length) throw new Error('There is nothing to save: select the parts first, or draw something');
  const ids = new Map(chosen.map((p) => [p.id, p.id]));
  const box = chosen.reduce(
    (b, p) => {
      // with what reaches past the part: the name of a site, the end of an arrow, a shadow
      const pb = partInkBox(p);
      return { x0: Math.min(b.x0, pb.x0), y0: Math.min(b.y0, pb.y0), x1: Math.max(b.x1, pb.x1), y1: Math.max(b.y1, pb.y1) };
    },
    { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity },
  );
  const [dx, dy] = [LIBRARY_ITEM_MARGIN_MM - box.x0, LIBRARY_ITEM_MARGIN_MM - box.y0];
  // a group of which one part is saved is no group in the item; nothing in an item is locked
  const parts = withoutLoneGroups(chosen).map((p): IllustrationPart => {
    // a part placed from an item that stated terms of use keeps them; a plain "placed from" record is not carried on
    const { libraryRef: from, locked: _locked, ...rest } = carried(p, ids);
    const terms = from && (from.source || from.license || from.credit) ? { libraryRef: from } : {};
    return { ...rest, ...terms, place: { ...p.place, xMm: round3(p.place.xMm + dx), yMm: round3(p.place.yMm + dy) } } as IllustrationPart;
  });
  const keywords = [...new Set((meta.keywords ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean))];
  const item: LibraryItem = {
    format: LIBRARY_ITEM_FORMAT,
    version: LIBRARY_ITEM_VERSION,
    id: `item-${sha256Hex(new TextEncoder().encode(`${name}\n${meta.now}\n${JSON.stringify(parts)}`)).slice(0, 24)}`,
    name,
    ...(keywords.length ? { keywords } : {}),
    ...(words(meta.note) ? { note: words(meta.note) } : {}),
    widthMm: round3(box.x1 - box.x0 + 2 * LIBRARY_ITEM_MARGIN_MM),
    heightMm: round3(box.y1 - box.y0 + 2 * LIBRARY_ITEM_MARGIN_MM),
    ...(d.look ? { look: d.look } : {}),
    parts,
    ...(words(meta.source) ? { source: words(meta.source) } : {}),
    ...(words(meta.license) ? { license: words(meta.license) } : {}),
    ...(words(meta.credit) ? { credit: words(meta.credit) } : {}),
    madeWith: ILLUSTRATION_SCHEMA_VERSION,
    savedAt: meta.now,
  };
  return { item, assets: assetsOf(ws, parts) };
}

/** Checks what was read as an item. Throws with a sentence a user can read. */
export function checkLibraryItem(value: unknown): LibraryItem {
  const v = value as Partial<LibraryItem> | null;
  if (!v || typeof v !== 'object' || v.format !== LIBRARY_ITEM_FORMAT) throw new Error('This file is not a Panelwise library item');
  if (v.version !== LIBRARY_ITEM_VERSION) throw new Error('This library item was saved by a newer Panelwise. Update Panelwise to place it');
  if (typeof v.id !== 'string' || !v.id || typeof v.name !== 'string' || !v.name.trim()) throw new Error('This library item has no name');
  const page = IllustrationSchema.safeParse({ id: 'item', name: v.name, widthMm: v.widthMm, heightMm: v.heightMm, nextPart: (Array.isArray(v.parts) ? v.parts.length : 0) + 1, parts: v.parts, ...(v.look ? { look: v.look } : {}) });
  if (!page.success || !page.data.parts.length) throw new Error('The parts of this library item cannot be read');
  const text = (t: unknown): string | undefined => (typeof t === 'string' ? words(t) : undefined);
  const keywords = Array.isArray(v.keywords) ? v.keywords.filter((k): k is string => typeof k === 'string' && k.trim() !== '') : [];
  return {
    format: LIBRARY_ITEM_FORMAT,
    version: LIBRARY_ITEM_VERSION,
    id: v.id,
    name: v.name.trim(),
    ...(keywords.length ? { keywords } : {}),
    ...(text(v.note) ? { note: text(v.note) } : {}),
    widthMm: page.data.widthMm,
    heightMm: page.data.heightMm,
    ...(page.data.look ? { look: page.data.look } : {}),
    parts: page.data.parts,
    ...(text(v.source) ? { source: text(v.source) } : {}),
    ...(text(v.license) ? { license: text(v.license) } : {}),
    ...(text(v.credit) ? { credit: text(v.credit) } : {}),
    madeWith: typeof v.madeWith === 'string' ? v.madeWith : ILLUSTRATION_SCHEMA_VERSION,
    savedAt: typeof v.savedAt === 'string' ? v.savedAt : '',
  };
}

/** The assets an item's parts name that are not among those given with it: none, when the item is whole. */
export function missingItemAssets(item: Pick<LibraryItem, 'parts'>, assets: readonly Pick<WorkspaceAsset, 'id' | 'data'>[]): string[] {
  const have = new Set(assets.filter((a) => a.data).map((a) => a.id));
  const named = new Set<string>();
  for (const p of item.parts) {
    if (p.type === 'molecule') named.add(p.drawing.assetId);
    else if (p.type === 'artwork') named.add(p.art.assetId);
  }
  return [...named].filter((id) => !have.has(id));
}

/**
 * Places an item on a drawing: its parts get new ids, keep their places against each other, and lie with the
 * middle of the item at `at` (the middle of the page when not given). The assets they need are copied into
 * the project. One step. A part that carries terms of use from an earlier item keeps them.
 */
export function placeLibraryItem(
  ws: SigCurveWorkspace,
  illustrationId: string,
  item: LibraryItem,
  assets: readonly WorkspaceAsset[],
  at?: readonly [number, number],
): { workspace: SigCurveWorkspace; partIds: string[] } {
  const lost = missingItemAssets(item, assets);
  if (lost.length) throw new Error('This library item is not whole: a picture it needs is not in its file');
  const d = illustrationOf(ws, illustrationId);
  const middle = at ?? [d.widthMm / 2, d.heightMm / 2];
  const [dx, dy] = [middle[0] - item.widthMm / 2, middle[1] - item.heightMm / 2];
  const ref: LibraryRef = { id: item.id, name: item.name, ...(item.source ? { source: item.source } : {}), ...(item.license ? { license: item.license } : {}), ...(item.credit ? { credit: item.credit } : {}) };
  let next = d.nextPart;
  const ids = new Map(item.parts.map((p) => [p.id, `part-${next++}`]));
  // the groups of the item are groups of their own in the drawing; nothing that is placed is locked
  const groups = new Map<string, string>();
  for (const p of item.parts) if (p.group && !groups.has(p.group)) groups.set(p.group, freeGroupId(d.parts, new Set(groups.values())));
  const parts = withoutLoneGroups(item.parts).map((from): IllustrationPart => {
    const { locked: _locked, group: itemGroup, ...p } = from;
    const made: IllustrationPart = { ...(p as IllustrationPart), ...(itemGroup ? { group: groups.get(itemGroup)! } : {}), id: ids.get(p.id)!, place: { ...p.place, xMm: round3(p.place.xMm + dx), yMm: round3(p.place.yMm + dy) }, libraryRef: p.libraryRef ?? ref };
    return carried(made, ids);
  });
  const stored = withContentAssets(ws, assets.filter((a) => JSON.stringify(item.parts).includes(`"${a.id}"`)));
  return { workspace: withIllustration(stored, { ...d, nextPart: next, parts: [...d.parts, ...parts] }), partIds: parts.map((p) => p.id) };
}

/** A new drawing from an item: its page, its look and its parts. */
export function illustrationFromLibraryItem(ws: SigCurveWorkspace, item: LibraryItem, assets: readonly WorkspaceAsset[], id: string): { workspace: SigCurveWorkspace; illustrationId: string; partIds: string[] } {
  if (findIllustration(ws, id)) throw new Error('There is already an illustration with this id');
  const empty = addIllustration(ws, { id, name: item.name, widthMm: item.widthMm, heightMm: item.heightMm });
  const placed = placeLibraryItem(empty, id, item, assets);
  const d: Illustration = illustrationOf(placed.workspace, id);
  return { workspace: item.look ? withIllustration(placed.workspace, { ...d, look: item.look }) : placed.workspace, illustrationId: id, partIds: placed.partIds };
}

/** What a list shows of an item, without its parts. */
export interface LibraryEntry {
  id: string;
  name: string;
  keywords: string[];
  note?: string;
  /** Such as "2 molecules, 1 membrane, 3 labels". */
  holds: string;
  widthMm: number;
  heightMm: number;
  license?: string;
  credit?: string;
  source?: string;
  savedAt: string;
}

const KIND_WORDS: Record<IllustrationPart['type'], [string, string]> = {
  molecule: ['molecule', 'molecules'],
  shape: ['shape', 'shapes'],
  label: ['label', 'labels'],
  arrow: ['arrow', 'arrows'],
  ion: ['ion', 'ions'],
  membrane: ['membrane', 'membranes'],
  marker: ['marker', 'markers'],
  topology: ['topology diagram', 'topology diagrams'],
  domains: ['domain map', 'domain maps'],
  timeline: ['timeline', 'timelines'],
  strand: ['strand', 'strands'],
  organelle: ['organelle', 'organelles'],
  protein: ['protein shape', 'protein shapes'],
  ptm: ['modification', 'modifications'],
  artwork: ['artwork', 'artworks'],
};

export function libraryEntry(item: LibraryItem): LibraryEntry {
  const counts = new Map<IllustrationPart['type'], number>();
  for (const p of item.parts) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  const holds = [...counts].map(([type, n]) => `${n} ${KIND_WORDS[type][n === 1 ? 0 : 1]}`).join(', ');
  return {
    id: item.id,
    name: item.name,
    keywords: item.keywords ?? [],
    ...(item.note ? { note: item.note } : {}),
    holds,
    widthMm: item.widthMm,
    heightMm: item.heightMm,
    ...(item.license ? { license: item.license } : {}),
    ...(item.credit ? { credit: item.credit } : {}),
    ...(item.source ? { source: item.source } : {}),
    savedAt: item.savedAt,
  };
}

/** The entries that have every word of the query in their name, keywords, note or what they hold; by name. */
export function findLibraryItems<T extends Pick<LibraryEntry, 'name' | 'keywords' | 'note' | 'holds'>>(list: readonly T[], query: string): T[] {
  const asked = query.toLowerCase().split(/\s+/).filter(Boolean);
  const text = (e: T): string => [e.name, ...e.keywords, e.note ?? '', e.holds].join(' ').toLowerCase();
  return list.filter((e) => asked.every((w) => text(e).includes(w))).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
}

/** A file name for an item: its name in plain letters, and the given extension. */
export function libraryItemFileName(name: string, extension: string): string {
  const plain = name.normalize('NFKD').replace(/[^\w .-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${plain || 'item'}${extension}`;
}
