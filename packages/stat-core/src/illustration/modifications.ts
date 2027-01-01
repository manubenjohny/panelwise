/**
 * Modifications on a part of a drawing: a phosphate, ubiquitin, a lipid anchor, a glycan. A modification is a
 * part of its own that is attached to its host, so it goes where the host goes, is copied and deleted with it,
 * and can be shown in one state and hidden in another.
 *
 *     const { workspace, partId } = addPtm(ws, illustrationId, receptor.id, 'phosphate');
 *
 * On a host with an outline (a protein shape, a rectangle, an oval, an organelle) the mark stands on the
 * outline and points away from it; dragged, it slides along the outline. On any other host it stands on the
 * edge of the box around it.
 */

import type { Illustration, IllustrationPart, PartAttachment, PartPlace, PtmKind, PtmPart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import { settleAttachments } from './attach.js';
import { insideLoop, lineLoop, nearestOnLine, pageToPart, partBox, partLine, partToPage, pointOnLine, type Line, type Point } from './part-geometry.js';
import { illustrationOf, partOf, withIllustration } from './project.js';
import { proteinBand } from './proteins.js';
import { PTM_DEFAULTS, PTM_KINDS, ptmName } from './ptm.js';

export interface AddPtmOptions {
  /** A point of the page: the mark goes to the place of the edge that is nearest to it. Default: a free place on the edge. */
  near?: Readonly<Point>;
  /** How many in a chain of ubiquitin or SUMO, or how many methyl groups. */
  count?: number;
  /** The form of a glycan. */
  form?: PtmPart['params']['form'];
  /** The site, written beside the mark: `S845`. */
  site?: string;
  /** Letters of the user's own for the mark. */
  text?: string;
}

/** The modifications that stand on a part, in the order they were added. */
export function ptmsOn(illustration: Illustration, hostId: string): PtmPart[] {
  return illustration.parts.filter((p): p is PtmPart => p.type === 'ptm' && p.attach?.to === hostId);
}

/** Whether a modification can be put on a part: on anything that is drawn but text, a marker or another modification. */
export const canCarryPtm = (part: IllustrationPart): boolean => part.type !== 'ptm' && part.type !== 'label' && part.type !== 'marker' && part.type !== 'arrow';

const fine = (n: number): number => Math.round(n * 1e6) / 1e6 + 0;
/** How many places along an outline are looked at for a free one. */
const PLACES = 240;
/** From the middle of a membrane to the outer edge of its lipid heads, at the thickness a new membrane has. */
const HALF_MEMBRANE_MM = 2.2;

/**
 * Where on the outline a new mark goes when no place is asked for: a free stretch, on the side of the
 * membrane where that kind is found. A sugar is added outside the cell (the top of the shape), a phosphate,
 * ubiquitin and the like inside (the bottom).
 */
function freeShare(host: IllustrationPart, line: Line, kind: PtmKind, taken: readonly { at: Point; foot: Point; sizeMm: number }[]): number {
  const group = PTM_KINDS.find((k) => k.id === kind)!.group;
  const band = host.type === 'protein' ? proteinBand(host.params) : null;
  const outside = group === 'glycan' || kind === 'gpi';
  const loop = line.closed ? lineLoop(line) : null;
  const size = PTM_DEFAULTS[kind].sizeMm;
  const places = Array.from({ length: PLACES }, (_, i) => {
    const share = (i + 0.5) / PLACES;
    const on = pointOnLine(line, share);
    const point: Point = on?.point ?? [0, 0];
    // the way out of the shape there, and whether a mark has room: its middle is clear of the rest of the outline
    const m = on ? Math.hypot(on.along[0], on.along[1]) || 1 : 1;
    let out: Point = on ? [on.along[1] / m, -on.along[0] / m] : [0, -1];
    if (loop && insideLoop(loop, point[0] + out[0] * 0.2, point[1] + out[1] * 0.2)) out = [-out[0], -out[1]];
    const middle: Point = [point[0] + out[0] * 0.7 * size, point[1] + out[1] * 0.7 * size];
    const room = (nearestOnLine(line, middle)?.distance ?? Infinity) >= 0.55 * size && !(loop && insideLoop(loop, middle[0], middle[1]));
    return { share, point, out, room, middle };
  });
  const within = (list: typeof places): typeof places => {
    const roomy = list.filter((p) => p.room);
    return roomy.length ? roomy : list;
  };
  let from = within(places);
  let liking = (p: (typeof places)[number]): number => p.point[0];
  if (band !== null) {
    // beyond the membrane on the side where that kind is found, the whole mark clear of the heads of the lipids
    const clear = HALF_MEMBRANE_MM + 0.5 * size;
    const side = places.filter((p) => (outside ? p.middle[1] < band - clear : p.middle[1] > band + clear));
    // a lipid goes into the membrane: it stands just beyond it, where the way out of the shape leads to the membrane
    const beyond = places.filter((p) => (outside ? p.point[1] < band - HALF_MEMBRANE_MM - 0.6 : p.point[1] > band + HALF_MEMBRANE_MM + 0.6));
    const toMembrane = group === 'lipid' ? beyond.filter((p) => (outside ? p.out[1] > 0.55 : p.out[1] < -0.55) && p.room) : [];
    // a mark that stands straight is liked better than one that leans: worth a millimeter of the way
    const straight = (p: (typeof places)[number], up: boolean): number => 1.2 * ((up ? -p.out[1] : p.out[1]) - 1);
    if (toMembrane.length) {
      from = toMembrane;
      liking = (p) => (outside ? p.point[1] : -p.point[1]) + straight(p, !outside);
    } else if (side.length) {
      from = within(side);
      // the first mark: the far end of that side, which is the tip of a tail
      liking = (p) => (outside ? -p.point[1] : p.point[1]) + straight(p, outside);
    }
  }
  if (host.type === 'protein' && host.params.kind === 'igg' && kind === 'n-glycan') {
    // the sugar every antibody carries is on the upper domain of its stem, below the hinge: there on the outer
    // side, and a second one on the other side. An arm is where a reader expects the antigen, not this.
    const box = partBox(host);
    const [hw, hh] = [(box.x1 - box.x0) / 2, (box.y1 - box.y0) / 2];
    const [mx, my] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2];
    const reach = (p: (typeof places)[number], side: number): number => Math.hypot(p.point[0] - (mx + side * 0.27 * hw), p.point[1] - (my + 0.26 * hh));
    from = places;
    liking = (p) => -Math.min(reach(p, 1), reach(p, -1) + 0.05);
  }
  // how far a mark at a place is from the marks that are there, beyond the room the two need side by side:
  // their bodies, and their feet, so that two marks do not spring from one spot
  const air = (p: (typeof places)[number]): number =>
    taken.reduce((least, t) => Math.min(least, Math.hypot(p.middle[0] - t.at[0], p.middle[1] - t.at[1]) - 0.5 * (size + t.sizeMm) - 0.25, Math.hypot(p.point[0] - t.foot[0], p.point[1] - t.foot[1]) - 0.4 * (size + t.sizeMm)), Infinity);
  // among the places that are free, the one that kind likes best; when none is, the one with the most air
  const free = from.filter((p) => air(p) >= 0);
  if (free.length) return free.reduce((best, p) => (liking(p) > liking(best) + 1e-6 ? p : best)).share;
  return from.reduce((best, p) => (air(p) > air(best) + 1e-6 ? p : best)).share;
}

/**
 * Puts a modification on a part. It is added on top of the drawing, attached to its host. Throws a sentence
 * for the user when the host cannot carry one.
 */
export function addPtm(ws: SigCurveWorkspace, illustrationId: string, hostId: string, kind: PtmKind, options: AddPtmOptions = {}): { workspace: SigCurveWorkspace; partId: string } {
  const d = illustrationOf(ws, illustrationId);
  const host = partOf(ws, illustrationId, hostId);
  if (!canCarryPtm(host)) throw new Error('A modification goes on a protein, a shape or a molecule, not on text, a marker, an arrow or another modification');
  const count = options.count !== undefined && options.count > 1 ? Math.round(options.count) : undefined;
  const params: PtmPart['params'] = {
    kind,
    sizeMm: PTM_DEFAULTS[kind].sizeMm,
    ...(count ? { count } : {}),
    ...(options.form && options.form !== 'core' ? { form: options.form } : {}),
    ...(options.site?.trim() ? { site: options.site.trim() } : {}),
    ...(options.text?.trim() ? { text: options.text.trim() } : {}),
  };
  // where the bodies of the marks on it are: a little way up each from its foot
  const taken = ptmsOn(d, hostId).map((p) => ({ at: pageToPart(host.place, partToPage(p.place, [0, -0.7 * p.params.sizeMm])), foot: pageToPart(host.place, [p.place.xMm, p.place.yMm]), sizeMm: p.params.sizeMm }));
  const line = partLine(host);
  let attach: PartAttachment;
  let place: PartPlace;
  if (line && line.pieces.length) {
    const share = options.near ? (nearestOnLine(line, pageToPart(host.place, options.near))?.share ?? 0) : freeShare(host, line, kind, taken);
    const on = pointOnLine(line, share)!;
    // to the left of the way the line runs; on a closed outline that runs the other way round, that is inside
    const m = Math.hypot(on.along[0], on.along[1]) || 1;
    const left: Point = [on.point[0] + (on.along[1] / m) * 0.2, on.point[1] - (on.along[0] / m) * 0.2];
    const inside = line.closed && insideLoop(lineLoop(line), left[0], left[1]);
    attach = { to: hostId, anchor: { kind: 'path', at: fine(share) }, offsetMm: [0, 0], turnDeg: inside ? 180 : 0 };
    const at = partToPage(host.place, on.point);
    place = { xMm: round3(at[0]), yMm: round3(at[1]) };
  } else {
    // no outline (a molecule, a piece of art, a diagram): at the point itself when it lies on the part, and
    // otherwise on the edge of the box, at the place nearest to the point, or along the top
    const b = partBox(host);
    const [w, h] = [b.x1 - b.x0 || 1, b.y1 - b.y0 || 1];
    let [x, y] = [b.x0 + w * (0.25 + 0.5 * (((taken.length * 0.37) % 1 + 1) % 1)), b.y0];
    let turn = 0;
    const [px, py] = options.near ? pageToPart(host.place, options.near) : [0, 0];
    if (options.near && px > b.x0 && px < b.x1 && py > b.y0 && py < b.y1) {
      // it stands upright on the page there, whichever way the part is turned now
      [x, y] = [px, py];
      turn = (host.place.flipped ? 1 : -1) * (host.place.turnDeg ?? 0);
    } else if (options.near) {
      const [cx, cy] = [Math.min(b.x1, Math.max(b.x0, px)), Math.min(b.y1, Math.max(b.y0, py))];
      // the side of the box that the point is nearest to
      const sides: [number, Point, number][] = [
        [Math.abs(cy - b.y0), [cx, b.y0], 0],
        [Math.abs(cx - b.x1), [b.x1, cy], 90],
        [Math.abs(cy - b.y1), [cx, b.y1], 180],
        [Math.abs(cx - b.x0), [b.x0, cy], 270],
      ];
      const side = sides.reduce((a, s) => (s[0] < a[0] ? s : a));
      [x, y] = side[1];
      turn = side[2];
    }
    attach = { to: hostId, anchor: { kind: 'box', x: fine((x - b.x0) / w), y: fine((y - b.y0) / h) }, offsetMm: [0, 0], turnDeg: round3(((turn % 360) + 360) % 360) };
    // its turn on the page follows from that, as it does when the part is turned or mirrored later
    const at = partToPage(host.place, [x, y]);
    place = { xMm: round3(at[0]), yMm: round3(at[1]) };
  }
  const partId = `part-${d.nextPart}`;
  const made: PtmPart = { type: 'ptm', id: partId, name: ptmName(params), place, params, attach };
  const next = { ...d, nextPart: d.nextPart + 1, parts: [...d.parts, made] };
  return { workspace: withIllustration(ws, settleAttachments(ws, next)), partId };
}
