/**
 * Parts that ride on other parts of a drawing: a label or a marker on a residue of a molecule, an ion at a
 * named site, a molecule in a membrane, an arrow between two parts.
 *
 * The place of every part is stored as it is, so a drawing is shown without working anything out. When a host
 * is moved, turned, resized or drawn again, `settleAttachments` puts its guests where their anchors are now.
 * When a guest is moved by hand, `heldAttachments` keeps its anchors and changes the distance to them.
 *
 *     const target = snapAt(ws, illustration, [x, y], { except: [label.id] });   // what is under a point
 *     if (target) next = attachPart(ws, illustrationId, label.id, target);       // refuses a circle
 */

import type { ArrowPart, Illustration, IllustrationPart, MoleculePart, MoleculeRange, PartAttachment, PartPlace } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { storedDrawing, turnedDrawing } from '../scene/stored-drawing.js';
import { round3 } from '../structure/draw-paths.js';
import type { StructureModel, StructureResidue } from '../structure/model.js';
import { createPicker, type ResiduePicker } from '../structure/pick.js';
import { membraneLevel } from '../structure/membrane.js';
import { inRange } from '../structure/ranges.js';
import { depthShare, projectStructure, residueOnScreen, screenBounds, toPage, type ScreenAtoms, type ScreenBounds } from '../structure/view.js';
import { maskCovers, pictureMask } from './cover.js';
import { insideLoop, ionPlaces, lineLoop, nearestOnLine, pageToPart, pairGapMm, partBox, partLine, pathCovers, partToPage, pointOnLine, withPartPoints, type Point } from './part-geometry.js';
import { withRoutes } from './route.js';
import { shownMolecule } from './molecule.js';
import { conformationModels, moleculeStructure } from './structure-of.js';

type Assets = Pick<SigCurveWorkspace, 'assets'>;
/** Distances to an anchor are kept finer than places, so that a part that was attached where it lies does not creep. */
const fine = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;
export type PartAnchor = PartAttachment['anchor'];

/** A molecule as its picture shows it: the structure after its assembly and its moved pieces, and every atom on the screen. */
interface Seen {
  model: StructureModel;
  screen: ScreenAtoms;
  bounds: ScreenBounds | null;
  picker?: ResiduePicker;
}
const seen = new Map<string, Seen>();
/** Null when the structure is not in the project (the picture only was kept), or it cannot be laid out. */
function moleculeAsDrawn(ws: Assets, part: MoleculePart): Seen | null {
  const key = `${part.params.structureAssetId} ${part.drawing.inputsHash}`;
  const known = seen.get(key);
  if (known) return known;
  try {
    const { structure } = shownMolecule(moleculeStructure(ws, part), part.params, conformationModels(ws, part.params));
    const screen = projectStructure(structure, part.params.view);
    const made: Seen = { model: structure, screen, bounds: screenBounds(structure, screen) };
    if (seen.size >= 6) seen.clear();
    seen.set(key, made);
    return made;
  } catch {
    return null;
  }
}

const sameResidue = (r: StructureResidue, a: { chainId: string; number: number; insertion?: string }): boolean =>
  r.chainId === a.chainId && r.number === a.number && (r.insertion || '') === (a.insertion ?? '');

/** Where residues of a molecule are on the page (their middle), and whether they are in the far half of the molecule. */
function residuesOnPage(part: MoleculePart, place: PartPlace, as: Seen, residues: readonly StructureResidue[]): { point: Point; far: boolean } | null {
  const frame = part.drawing.frame;
  if (!frame || !residues.length) return null;
  let [x, y, w] = [0, 0, 0];
  for (const r of residues) {
    const [u, v, depth] = residueOnScreen(as.screen, r);
    const [px, py] = toPage(frame, u, v);
    x += px / residues.length;
    y += py / residues.length;
    w += depth / residues.length;
  }
  const point = partToPage(place, [x - part.drawing.widthMm / 2, y - part.drawing.heightMm / 2]);
  return { point, far: as.bounds ? depthShare(as.bounds, w) < 0.5 : false };
}

export interface ResidueAtPoint {
  chainId: string;
  number: number;
  insertion?: string;
  /** "Lys 12 of chain A". */
  text: string;
  /** The piece of the molecule that holds it, if any: the first that names it. */
  pieceId?: string;
}
/** The residue of a molecule under a point of the page, as the molecule is drawn now; null beside it or without its structure. */
export function residueAt(ws: Assets, part: MoleculePart, point: Readonly<Point>): ResidueAtPoint | null {
  const as = moleculeAsDrawn(ws, part);
  const frame = part.drawing.frame;
  if (!as || !frame) return null;
  const local = pageToPart(part.place, point);
  as.picker ??= createPicker(as.model, as.screen);
  const hit = as.picker.atPage(frame, local[0] + part.drawing.widthMm / 2, local[1] + part.drawing.heightMm / 2);
  const r = hit ? as.model.residues[hit.residue] : undefined;
  if (!r) return null;
  const piece = part.params.pieces?.find((p) => !p.hidden && inRange(p.part, r));
  return { chainId: r.chainId, number: r.number, ...(r.insertion ? { insertion: r.insertion } : {}), text: residueText(r), ...(piece ? { pieceId: piece.id } : {}) };
}

/**
 * The box around a piece of a molecule as it is drawn now, in the frame of the part: mm to the right of and
 * below its middle, before it is turned. Null when the piece has no residues there, or without the structure.
 */
export function pieceBox(ws: Assets, part: MoleculePart, pieceId: string | MoleculeRange): { x0: number; y0: number; x1: number; y1: number } | null {
  const as = moleculeAsDrawn(ws, part);
  const frame = part.drawing.frame;
  // also for a chain or a stretch that is not written down as a piece yet
  const piece = typeof pieceId === 'string' ? part.params.pieces?.find((p) => p.id === pieceId) : { part: pieceId };
  if (!as || !frame || !piece) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const r of as.model.residues) {
    if (!inRange(piece.part, r)) continue;
    for (let a = r.atomStart; a < r.atomEnd; a++) {
      const [x, y] = toPage(frame, as.screen.u[a], as.screen.v[a]);
      [b.x0, b.y0, b.x1, b.y1] = [Math.min(b.x0, x), Math.min(b.y0, y), Math.max(b.x1, x), Math.max(b.y1, y)];
    }
  }
  if (!(b.x0 <= b.x1)) return null;
  const [w, h] = [part.drawing.widthMm / 2, part.drawing.heightMm / 2];
  return { x0: round3(b.x0 - w), y0: round3(b.y0 - h), x1: round3(b.x1 - w), y1: round3(b.y1 - h) };
}

/** How thick a membrane is from head to head, Å. */
export const MEMBRANE_ANGSTROM = 38;
/**
 * Where a membrane would cross a molecule as it is drawn, for one that stands upright: the band with the most
 * oily and the fewest charged residues. `belowMiddleMm` is the middle of the band, mm below the middle of the
 * picture; `thicknessMm` is a membrane at the scale of the picture. Only a suggestion; null without the
 * structure, or for a molecule without residues.
 */
export function suggestedMembraneBand(ws: Assets, part: MoleculePart): { belowMiddleMm: number; thicknessMm: number } | null {
  const as = moleculeAsDrawn(ws, part);
  const frame = part.drawing.frame;
  if (!as || !frame) return null;
  try {
    const level = membraneLevel(as.model, as.screen, undefined, 32);
    return { belowMiddleMm: round3(frame.top + level * frame.scale - part.drawing.heightMm / 2), thicknessMm: round3(MEMBRANE_ANGSTROM * frame.scale) };
  } catch {
    return null;
  }
}

export interface AnchorPlace {
  /** Where the anchor is on the page, mm. */
  point: Point;
  /** On a path: the way the path runs there on the page, a unit vector. */
  along?: Point;
  /** A residue or site in the far half of its molecule. */
  far?: boolean;
}
/** Where an anchor is on its host, or null when it cannot be found: no such residue, no outline, no structure in the project. */
export function anchorPlace(ws: Assets, host: IllustrationPart, anchor: PartAnchor, place: PartPlace = host.place): AnchorPlace | null {
  if (anchor.kind === 'box') {
    const b = partBox(host);
    return { point: partToPage(place, [b.x0 + anchor.x * (b.x1 - b.x0), b.y0 + anchor.y * (b.y1 - b.y0)]) };
  }
  if (anchor.kind === 'path') {
    const line = partLine(host);
    const on = line && pointOnLine(line, anchor.at);
    if (!on) return null;
    const point = partToPage(place, on.point);
    const ahead = partToPage(place, [on.point[0] + on.along[0], on.point[1] + on.along[1]]);
    return { point, along: [ahead[0] - point[0], ahead[1] - point[1]] };
  }
  if (host.type !== 'molecule') return null;
  const as = moleculeAsDrawn(ws, host);
  if (!as) return null;
  const named = anchor.kind === 'residue' ? [anchor] : (host.params.sites?.find((s) => s.id === anchor.siteId)?.residues ?? []);
  const residues = named.flatMap((a) => as.model.residues.find((r) => sameResidue(r, a)) ?? []);
  return residuesOnPage(host, place, as, residues);
}

const degrees = (v: Readonly<Point>): number => (Math.atan2(v[1], v[0]) * 180) / Math.PI;
/** The kinds that turn with the path they sit on. Text, ions and markers stay upright. */
const turnsWithPath = (part: IllustrationPart): boolean => part.type === 'molecule' || part.type === 'shape' || part.type === 'membrane' || part.type === 'protein' || part.type === 'ptm';
/**
 * A modification stands on the outline of its host and points away from it. On a host that is mirrored the
 * outline runs the other way round, so the mark is turned over to stay outside.
 */
const mirroredTurn = (part: IllustrationPart, host: IllustrationPart | undefined): number => (part.type === 'ptm' && host?.place.flipped ? 180 : 0);

const whole360 = (deg: number): number => round3(((deg % 360) + 360) % 360) % 360;
/**
 * A modification on a part without an outline (a molecule, a piece of art, a diagram): the way it points, seen
 * from its host. It turns with the host and is mirrored with it. `turnDeg`: its turn on the page.
 */
const turnOnHost = (host: PartPlace, turnDeg: number): number => whole360(host.flipped ? (host.turnDeg ?? 0) - turnDeg : turnDeg - (host.turnDeg ?? 0));
/** The other way: the turn on the page of a modification that points this way seen from its host. */
const turnOnPage = (host: PartPlace, turnDeg: number): number => whole360((host.turnDeg ?? 0) + (host.flipped ? -turnDeg : turnDeg));
const standsOnBox = (part: IllustrationPart): boolean => part.type === 'ptm' && part.attach !== undefined && part.attach.anchor.kind !== 'path';
/**
 * The marks on a part, each with the way it points seen from the part as it is now. A drawing that was made
 * before marks turned with their host does not say it; asked for before the host is turned or mirrored.
 */
export function withMarkTurns(illustration: Illustration, host: IllustrationPart): Illustration {
  const lacks = (p: IllustrationPart): boolean => p.attach?.to === host.id && standsOnBox(p) && p.attach.turnDeg === undefined;
  if (!illustration.parts.some(lacks)) return illustration;
  return { ...illustration, parts: illustration.parts.map((p) => (lacks(p) ? ({ ...p, attach: { ...p.attach!, turnDeg: turnOnHost(host.place, p.place.turnDeg ?? 0) } } as IllustrationPart) : p)) };
}

/** A part that sits on the path it is attached to: its distance is measured along and across the path. A label points at its place from where it is on the page. */
const sitsOnPath = (part: IllustrationPart): boolean => part.type !== 'label';

/** The page point that an attachment asks for. */
function askedPoint(found: AnchorPlace, attach: PartAttachment, onPath: boolean): Point {
  const [ox, oy] = attach.offsetMm ?? [0, 0];
  if (onPath && attach.anchor.kind === 'path' && found.along) {
    const [ax, ay] = found.along;
    return [found.point[0] + ax * ox - ay * oy, found.point[1] + ay * ox + ax * oy];
  }
  return [found.point[0] + ox, found.point[1] + oy];
}
/**
 * The attachment that keeps a point of a part where it is now: the same anchor, at another distance. With
 * `slide`, an anchor on a path goes to the place of the path that is nearest (a part that sits on the path;
 * a label points at its place and does not slide).
 */
function heldAt(ws: Assets, host: IllustrationPart, attach: PartAttachment, point: Readonly<Point>, turnDeg: number | undefined, slide: boolean): PartAttachment {
  let anchor = attach.anchor;
  if (anchor.kind === 'path' && slide) {
    const line = partLine(host);
    const near = line && nearestOnLine(line, pageToPart(host.place, point));
    if (near) anchor = { kind: 'path', at: fine(near.share) };
  }
  const found = anchorPlace(ws, host, anchor);
  if (!found) return attach;
  const [dx, dy] = [point[0] - found.point[0], point[1] - found.point[1]];
  const { offsetMm: _offset, turnDeg: _turn, far: _far, ...rest } = attach;
  if (slide && anchor.kind === 'path' && found.along) {
    const [ax, ay] = found.along;
    return {
      ...rest,
      anchor,
      offsetMm: [fine(dx * ax + dy * ay), fine(-dx * ay + dy * ax)],
      ...(turnDeg !== undefined ? { turnDeg: round3((((turnDeg - degrees(found.along)) % 360) + 360) % 360) } : {}),
    };
  }
  return { ...rest, anchor, offsetMm: [fine(dx), fine(dy)], ...(found.far ? { far: true } : {}) };
}

const firstPoint = (part: ArrowPart): Point => partToPage(part.place, part.params.points[0]);
const lastPoint = (part: ArrowPart): Point => partToPage(part.place, part.params.points[part.params.points.length - 1]);

/**
 * The attachment of a part that sits on a path, when another point of the part has to stay where it is: the
 * point `from` mm below the middle of the part was the one that stayed, now the one `to` mm below it is. A
 * protein shape in a membrane is held where the membrane crosses it, and that depends on its height.
 */
export function attachmentForBand(attach: PartAttachment, from: number, to: number): PartAttachment {
  if (attach.anchor.kind !== 'path' || from === to) return attach;
  const turn = ((attach.turnDeg ?? 0) * Math.PI) / 180;
  const [ox, oy] = attach.offsetMm ?? [0, 0];
  return { ...attach, offsetMm: [fine(ox - (from - to) * Math.sin(turn)), fine(oy + (from - to) * Math.cos(turn))] };
}

/**
 * The same part with its attachments made to fit where it is now, for a part that was moved or changed by
 * hand: it stays attached to the same host, at its new distance.
 */
export function heldAttachments<T extends IllustrationPart>(ws: Assets, illustration: Illustration, part: T): T {
  const hostOf = (a: PartAttachment | undefined): IllustrationPart | undefined => (a ? illustration.parts.find((p) => p.id === a.to) : undefined);
  let next = part;
  const host = hostOf(part.attach);
  if (part.type === 'ptm' && part.attach && host && part.attach.anchor.kind === 'path') {
    const line = partLine(host);
    const found = anchorPlace(ws, host, part.attach.anchor);
    const here: Point = [part.place.xMm, part.place.yMm];
    const moved = !found || Math.hypot(here[0] - found.point[0], here[1] - found.point[1]) > 2e-3;
    if (moved) {
      const near = line && nearestOnLine(line, pageToPart(host.place, here));
      return near ? { ...part, attach: { ...part.attach, anchor: { kind: 'path', at: fine(near.share) }, offsetMm: [0, 0] } } : part;
    }
    const turn = (part.place.turnDeg ?? 0) - (found.along ? degrees(found.along) : 0) - mirroredTurn(part, host);
    return { ...part, attach: { ...part.attach, offsetMm: [0, 0], turnDeg: round3(((turn % 360) + 360) % 360) } };
  }
  if (part.type === 'ptm' && part.attach?.anchor.kind === 'box' && host) {
    // it stands on a place of its host: that place is where its foot is now, in the box or beside it
    const turnDeg = turnOnHost(host.place, part.place.turnDeg ?? 0);
    const found = anchorPlace(ws, host, part.attach.anchor)!;
    const [ox, oy] = part.attach.offsetMm ?? [0, 0];
    if (Math.hypot(part.place.xMm - found.point[0] - ox, part.place.yMm - found.point[1] - oy) < 2e-3) return { ...part, attach: { ...part.attach, turnDeg } };
    const b = partBox(host);
    const [x, y] = pageToPart(host.place, [part.place.xMm, part.place.yMm]);
    return { ...part, attach: { ...part.attach, anchor: { kind: 'box', x: fine((x - b.x0) / (b.x1 - b.x0 || 1)), y: fine((y - b.y0) / (b.y1 - b.y0 || 1)) }, offsetMm: [0, 0], turnDeg } };
  }
  if (part.attach && host) {
    const at: Point = part.type === 'arrow' ? firstPoint(part) : [part.place.xMm, part.place.yMm];
    next = { ...next, attach: heldAt(ws, host, part.attach, at, turnsWithPath(part) ? (part.place.turnDeg ?? 0) : undefined, sitsOnPath(part)) };
  }
  if (next.type === 'arrow' && next.attachEnd) {
    const endHost = hostOf(next.attachEnd);
    if (endHost) next = { ...next, attachEnd: heldAt(ws, endHost, next.attachEnd, lastPoint(next), undefined, true) };
  }
  return next;
}

/** An arrow with its first and last point moved; the points between follow as if the arrow were stretched and turned. */
function arrowBetween(part: ArrowPart, first: Readonly<Point>, last: Readonly<Point>): ArrowPart {
  const page = part.params.points.map((p) => partToPage(part.place, p));
  const [a, b] = [page[0], page[page.length - 1]];
  const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
  const [vx, vy] = [last[0] - first[0], last[1] - first[1]];
  const m = ux * ux + uy * uy;
  // the stretch and turn that takes the old ends to the new ones (a division of two complex numbers)
  const [sr, si] = m > 1e-12 ? [(vx * ux + vy * uy) / m, (vy * ux - vx * uy) / m] : [1, 0];
  const moved = page.map(([x, y], i): Point => {
    if (i === 0) return [first[0], first[1]];
    if (i === page.length - 1) return [last[0], last[1]];
    const [dx, dy] = [x - a[0], y - a[1]];
    return [first[0] + dx * sr - dy * si, first[1] + dx * si + dy * sr];
  });
  const { turnDeg: _turn, flipped: _flip, ...flat } = part.place;
  return withPartPoints({ ...part, place: { ...flat, xMm: 0, yMm: 0 } }, moved);
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 5e-4;

/** One part put where its attachments ask, given the parts as they are now. The same object when it is there already. */
function settled(ws: Assets, parts: ReadonlyMap<string, IllustrationPart>, part: IllustrationPart): IllustrationPart {
  const find = (a: PartAttachment | undefined): { found: AnchorPlace; attach: PartAttachment } | null => {
    const host = a && parts.get(a.to);
    const found = host && a ? anchorPlace(ws, host, a.anchor) : null;
    return found && a ? { found, attach: a } : null;
  };
  if (part.type === 'arrow') {
    const [start, end] = [find(part.attach), find(part.attachEnd)];
    if (!start && !end) return part;
    const first = start ? askedPoint(start.found, start.attach, true) : firstPoint(part);
    const last = end ? askedPoint(end.found, end.attach, true) : lastPoint(part);
    const [a, b] = [firstPoint(part), lastPoint(part)];
    if (near(a[0], first[0]) && near(a[1], first[1]) && near(b[0], last[0]) && near(b[1], last[1])) return part;
    // one that finds its own way only needs its two ends: the way between them is worked out after. Its points
    // are kept to a thousandth of a millimeter about its middle, so its ends may be that far from their anchors
    if (part.params.route) {
      const kept = (u: number, v: number): boolean => Math.abs(u - v) < 2.5e-3;
      if (kept(a[0], first[0]) && kept(a[1], first[1]) && kept(b[0], last[0]) && kept(b[1], last[1])) return part;
      const { turnDeg: _turn, flipped: _flip, ...flat } = part.place;
      return withPartPoints({ ...part, place: { ...flat, xMm: 0, yMm: 0 } }, [first, last]);
    }
    return arrowBetween(part, first, last);
  }
  const at = find(part.attach);
  if (!at) return part;
  const [x, y] = askedPoint(at.found, at.attach, sitsOnPath(part));
  const turn =
    at.attach.anchor.kind === 'path' && at.found.along && at.attach.turnDeg !== undefined && turnsWithPath(part)
      ? round3((((degrees(at.found.along) + at.attach.turnDeg + mirroredTurn(part, parts.get(at.attach.to))) % 360) + 360) % 360)
      : standsOnBox(part) && at.attach.turnDeg !== undefined
        ? turnOnPage(parts.get(at.attach.to)!.place, at.attach.turnDeg)
        : part.place.turnDeg;
  const far = at.found.far === true;
  const sameTurn = near(turn ?? 0, part.place.turnDeg ?? 0);
  if (near(x, part.place.xMm) && near(y, part.place.yMm) && sameTurn && far === (part.attach!.far === true)) return part;
  const { far: _far, ...attach } = part.attach!;
  const { turnDeg: _turn, ...place } = part.place;
  return {
    ...part,
    place: { ...place, xMm: round3(x), yMm: round3(y), ...(turn ? { turnDeg: turn } : {}) },
    attach: { ...attach, ...(far ? { far: true } : {}) },
  } as IllustrationPart;
}

/**
 * Puts every attached part where its anchor is now, hosts before their guests. The same object when nothing
 * moved. A part whose host or anchor is not found stays where it is.
 */
export function settleAttachments(ws: Assets, illustration: Illustration): Illustration {
  const held = heldInPlace(ws, illustration);
  if (!held.parts.some((p) => p.type === 'arrow' && p.params.route)) return held;
  // arrows that find their own way go around the parts where they are now; what rides on such an arrow follows it
  const routed = withRoutes(held, (p) => partHidden(held, p));
  return routed === held ? held : heldInPlace(ws, routed);
}
function heldInPlace(ws: Assets, illustration: Illustration): Illustration {
  const parts = new Map(illustration.parts.map((p) => [p.id, p]));
  const hostsOf = (p: IllustrationPart): string[] => [p.attach?.to, p.type === 'arrow' ? p.attachEnd?.to : undefined].filter((id): id is string => id !== undefined && parts.has(id));
  const done = new Set<string>();
  let changed = false;
  // as many rounds as the longest chain of hosts; parts in a circle are left alone
  for (let round = 0; round <= illustration.parts.length && done.size < parts.size; round++) {
    let progress = false;
    for (const p of illustration.parts) {
      if (done.has(p.id) || !hostsOf(p).every((id) => done.has(id))) continue;
      const next = settled(ws, parts, parts.get(p.id)!);
      if (next !== parts.get(p.id)) {
        parts.set(p.id, next);
        changed = true;
      }
      done.add(p.id);
      progress = true;
    }
    if (!progress) break;
  }
  return changed ? { ...illustration, parts: illustration.parts.map((p) => parts.get(p.id)!) } : illustration;
}

/** Whether attaching `guestId` to `hostId` would make a circle: the host rides, directly or not, on the guest. */
export function wouldCircle(illustration: Illustration, guestId: string, hostId: string): boolean {
  const byId = new Map(illustration.parts.map((p) => [p.id, p]));
  const walk = (id: string, depth: number): boolean => {
    if (id === guestId) return true;
    if (depth > illustration.parts.length) return true;
    const p = byId.get(id);
    if (!p) return false;
    return [p.attach?.to, p.type === 'arrow' ? p.attachEnd?.to : undefined].some((next) => next !== undefined && walk(next, depth + 1));
  };
  return walk(hostId, 0);
}

export interface SnapTarget {
  hostId: string;
  anchor: PartAnchor;
  /** Where the anchor is on the page, mm. */
  point: Point;
  /** For the user: "Lys 12 of chain A in Channel", "the outline of Cell", "the membrane". */
  what: string;
}
export interface SnapOptions {
  /** Parts that cannot be the host: the part that is moved, and what rides on it. */
  except?: readonly string[];
  /** How near a point has to be to an outline, mm. Default 1.5. */
  reachMm?: number;
  /** Take the outline or the box of a molecule and not its residues. */
  outlineOnly?: boolean;
}

const RESIDUE_NAMES: Record<string, string> = {
  ALA: 'Ala', ARG: 'Arg', ASN: 'Asn', ASP: 'Asp', CYS: 'Cys', GLN: 'Gln', GLU: 'Glu', GLY: 'Gly', HIS: 'His', ILE: 'Ile',
  LEU: 'Leu', LYS: 'Lys', MET: 'Met', PHE: 'Phe', PRO: 'Pro', SER: 'Ser', THR: 'Thr', TRP: 'Trp', TYR: 'Tyr', VAL: 'Val',
};
/** "Lys 12 of chain A". */
export function residueText(r: Pick<StructureResidue, 'name' | 'number' | 'insertion' | 'chainId'>): string {
  const name = RESIDUE_NAMES[r.name] ?? r.name;
  return `${name} ${r.number}${r.insertion || ''}${r.chainId ? ` of chain ${r.chainId}` : ''}`;
}

/**
 * What a part dropped at a point of the page would attach to: the nearest part from the front that has
 * something there. A residue of a molecule, the line of a membrane, the outline or the inside of a shape.
 */
export function snapAt(ws: Assets, illustration: Illustration, point: Readonly<Point>, options: SnapOptions = {}): SnapTarget | null {
  const reach = options.reachMm ?? 1.5;
  for (let i = illustration.parts.length - 1; i >= 0; i--) {
    const host = illustration.parts[i];
    if (host.hidden || options.except?.includes(host.id) || host.type === 'label' || host.type === 'marker' || host.type === 'ptm') continue;
    const local = pageToPart(host.place, point);
    if (host.type === 'molecule') {
      const b = partBox(host);
      if (local[0] < b.x0 || local[0] > b.x1 || local[1] < b.y0 || local[1] > b.y1) continue;
      const [px, py] = [local[0] - b.x0, local[1] - b.y0];
      const as = options.outlineOnly ? null : moleculeAsDrawn(ws, host);
      const frame = host.drawing.frame;
      if (as && frame) {
        as.picker ??= createPicker(as.model, as.screen);
        const hit = as.picker.atPage(frame, px, py);
        const residue = hit ? as.model.residues[hit.residue] : undefined;
        if (residue) {
          const anchor: PartAnchor = { kind: 'residue', chainId: residue.chainId, number: residue.number, ...(residue.insertion ? { insertion: residue.insertion } : {}) };
          const found = anchorPlace(ws, host, anchor);
          if (found) return { hostId: host.id, anchor, point: found.point, what: `${residueText(residue)} in ${host.name}` };
        }
      }
      // without its structure: a point of its picture
      const picture = storedDrawing(ws.assets?.find((a) => a.id === host.drawing.assetId));
      if (picture && !maskCovers(pictureMask(picture), px, py, 0.3)) continue;
      const anchor: PartAnchor = { kind: 'box', x: round3((local[0] - b.x0) / (b.x1 - b.x0 || 1)), y: round3((local[1] - b.y0) / (b.y1 - b.y0 || 1)) };
      return { hostId: host.id, anchor, point: [point[0], point[1]], what: `a place on ${host.name}` };
    }
    const line = partLine(host);
    if (!line) continue;
    const on = nearestOnLine(line, local);
    const width = host.type === 'membrane' ? host.params.thicknessMm / 2 : 0;
    if (on && on.distance <= reach + width) {
      const anchor: PartAnchor = { kind: 'path', at: fine(on.share) };
      return { hostId: host.id, anchor, point: partToPage(host.place, on.on.point), what: host.type === 'membrane' ? `the membrane ${host.name}` : `the outline of ${host.name}` };
    }
    if (line.closed && host.type !== 'membrane' && insideLoop(lineLoop(line), local[0], local[1])) {
      const b = partBox(host);
      const anchor: PartAnchor = { kind: 'box', x: round3((local[0] - b.x0) / (b.x1 - b.x0 || 1)), y: round3((local[1] - b.y0) / (b.y1 - b.y0 || 1)) };
      return { hostId: host.id, anchor, point: [point[0], point[1]], what: `a place in ${host.name}` };
    }
  }
  return null;
}

/** The picture of a molecule as it lies on the page, for telling what a point hits. */
function coversPoint(ws: Assets, part: MoleculePart, place: PartPlace, point: Readonly<Point>): boolean {
  const picture = storedDrawing(ws.assets?.find((a) => a.id === part.drawing.assetId));
  if (!picture) {
    const b = partBox(part);
    const [x, y] = pageToPart(place, point);
    return x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
  }
  const drawing = turnedDrawing(picture, place.turnDeg, place.flipped);
  return maskCovers(pictureMask(drawing), point[0] - (place.xMm - drawing.viewBox.width / 2), point[1] - (place.yMm - drawing.viewBox.height / 2), 0.4);
}

/**
 * Whether a part is not drawn: it is hidden itself, or it is a modification of a part that is hidden. A
 * modification goes with its part: out of sight with it, and back with it as it was.
 */
export function partHidden(illustration: Pick<Illustration, 'parts'>, part: IllustrationPart): boolean {
  if (part.hidden) return true;
  const host = part.type === 'ptm' ? part.attach?.to : undefined;
  return host !== undefined && illustration.parts.some((p) => p.id === host && p.hidden === true);
}

/** The frontmost part at a point of the page, for a click: its id, or null. `reachMm` is how near a line has to be. */
export function partAt(ws: Assets, illustration: Illustration, point: Readonly<Point>, reachMm = 1, withLocked = true): string | null {
  // text is drawn on top of everything, so it is looked at first
  const order = [...illustration.parts.filter((p) => p.type !== 'label'), ...illustration.parts.filter((p) => p.type === 'label')];
  for (let i = order.length - 1; i >= 0; i--) {
    const part = order[i];
    if (partHidden(illustration, part)) continue;
    // a click goes through a locked part to what lies behind it
    if (!withLocked && part.locked) continue;
    const local = pageToPart(part.place, point);
    if (part.type === 'molecule') {
      if (coversPoint(ws, part, part.place, point)) return part.id;
      continue;
    }
    const b = partBox(part);
    const inBox = (pad: number): boolean => local[0] >= b.x0 - pad && local[0] <= b.x1 + pad && local[1] >= b.y0 - pad && local[1] <= b.y1 + pad;
    if (part.type === 'ion' && (part.params.count ?? 1) > 1) {
      // a cloud is picked by one of its ions, so that what lies between them can still be reached
      const near = part.params.radiusMm + reachMm * 0.6;
      if (inBox(reachMm) && ionPlaces(part.params).some((p) => Math.hypot(p[0] - local[0], p[1] - local[1]) <= near)) return part.id;
      continue;
    }
    if (part.type === 'label' || part.type === 'marker' || part.type === 'ion' || part.type === 'ptm') {
      if (inBox(part.type === 'label' ? 0.4 : reachMm * 0.6)) return part.id;
      continue;
    }
    if (part.type === 'artwork') {
      if (inBox(0.3)) return part.id;
      continue;
    }
    if (part.type === 'shape' && part.params.shape === 'path') {
      // by its paint: what lies under a hole or beside it can still be reached
      const weight = part.style?.stroke === 'none' ? 0 : ((part.style?.strokeWidthPt ?? 0.5) * 25.4) / 72;
      if (inBox(reachMm) && pathCovers(part.params.commands, local, reachMm * 0.6 + weight / 2, (part.style?.fill ?? '') !== 'none')) return part.id;
      continue;
    }
    if (part.type === 'topology' || part.type === 'domains' || part.type === 'timeline' || part.type === 'organelle' || part.type === 'protein') {
      // the whole diagram is one thing to take hold of
      if (inBox(0.3)) return part.id;
      continue;
    }
    if (!inBox(reachMm)) continue;
    const line = partLine(part);
    if (!line) continue;
    const on = nearestOnLine(line, local);
    const width = part.type === 'membrane' && part.params.draw !== 'line' ? part.params.thicknessMm / 2 : part.type === 'strand' ? part.params.widthMm / 2 : part.type === 'arrow' && part.params.pair ? pairGapMm(part.params, part.style?.strokeWidthPt ?? 0.75) / 2 : 0;
    if (on && on.distance <= reachMm + width) return part.id;
    const filled = part.type === 'shape' && line.closed && (part.style?.fill ?? '') !== 'none';
    if (filled && insideLoop(lineLoop(line), local[0], local[1])) return part.id;
  }
  return null;
}
