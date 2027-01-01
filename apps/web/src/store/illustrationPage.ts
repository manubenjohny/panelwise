/**
 * The drawing page of an illustration, without the screen: where the handles of a part are, what a drag of a
 * handle means, moving several parts at once, what a dragged part snaps to, fitting the page to its parts, and
 * the layers the page is drawn in.
 *
 * Nothing here touches the screen. Every change takes a project and returns a new one, so that the page can
 * show it while the mouse is still down and store it once when the mouse is let go.
 */
import {
  addPanelToLayout,
  anchorPlace,
  arcThrough,
  attachPart,
  bendOf,
  bendOfSag,
  MOST_BEND_DEG,
  sagOfBend,
  changeDrawnPart,
  alignParts,
  distributeParts,
  groupUnits,
  type AlignHow,
  type DistributeHow,
  changeIllustration,
  combineTurns,
  copyState,
  editInState,
  figurePanelContentRect,
  findFreePanelRect,
  findIllustration,
  isArrangeablePanel,
  lineLength,
  lineThrough,
  ORGANELLE_KINDS,
  STRAND_KINDS,
  PROTEIN_KINDS,
  proteinBand,
  ptmName,
  movePiece,
  pageToPart,
  partBox,
  partHidden,
  partInkBox,
  partLine,
  partPageBox,
  partPoints,
  partToPage,
  partAt,
  nearestOnLine,
  pointOnLine,
  pieceAt,
  pieceBox,
  piecePlace,
  pieceWith,
  rangeText,
  resizePart,
  scaledParams,
  scaleIllustration,
  scaleParts,
  sitInMembrane,
  snapAt,
  stateDifferences,
  statesOf,
  suggestedMembraneBand,
  type Illustration,
  type IllustrationPart,
  type LayoutPanel,
  type LayoutSpec,
  type MoleculeAddedPiece,
  type MoleculeConformation,
  type MoleculePart,
  type MoleculePiece,
  type MoleculePlaced,
  type PartAttachment,
  type PartPlace,
  type PieceMove,
  type PlaceSuggestion,
  type SceneDocument,
  type SceneNode,
  type SceneVectorNode,
  type SigCurveWorkspace,
  type SnapTarget,
  type Turn,
} from '@sigcurve/stat-core';
import { illustrationPanelSize, pageHoldingPanel } from './moleculePanel';

export type Point2 = [number, number];

/** Screen pixels for one millimeter at 100%. */
export const MM_TO_PX = 96 / 25.4;
export const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const near = (a: number, b: number): boolean => Math.abs(a - b) < 5e-4;

// ---- zoom ----------------------------------------------------------------------------------------------

export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8] as const;
/** The next step of the zoom, larger or smaller. */
export function zoomStep(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > zoom + 1e-6) ?? ZOOM_STEPS[ZOOM_STEPS.length - 1];
  return [...ZOOM_STEPS].reverse().find((z) => z < zoom - 1e-6) ?? ZOOM_STEPS[0];
}
/** The zoom at which the whole page is seen in a room of this many pixels, with some air around it. */
export function fitZoom(page: { widthMm: number; heightMm: number }, room: { width: number; height: number }, air = 40): number {
  const z = Math.min((room.width - 2 * air) / (page.widthMm * MM_TO_PX), (room.height - 2 * air) / (page.heightMm * MM_TO_PX));
  return Number.isFinite(z) && z > 0 ? Math.max(0.1, Math.min(8, Math.round(z * 100) / 100)) : 1;
}

// ---- kinds ---------------------------------------------------------------------------------------------

/** An ion part with more than one ion: a cloud spread over an area. */
export const isCloud = (part: IllustrationPart): boolean => part.type === 'ion' && (part.params.count ?? 1) > 1;
/** The area of a cloud of ions when none was set, mm. */
export const CLOUD_AREA: [number, number] = [14, 10];
/** The most ions one cloud holds. */
export const MOST_IONS = 500;

/** The kind of a part in a word, for the list of parts. */
export function kindName(part: IllustrationPart): string {
  switch (part.type) {
    case 'molecule':
      return 'Molecule';
    case 'shape':
      // a closed line or curve has a fill: a triangle, a freeform shape
      if ('closed' in part.params && part.params.closed) return 'Shape';
      return { rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', curve: 'Curve', path: 'Shape' }[part.params.shape];
    case 'label':
      return 'Label';
    case 'arrow':
      return part.params.route ? 'Connector' : part.params.head === 'bar' ? 'Blocking line' : part.params.pair ? 'Reaction arrow' : 'Arrow';
    case 'ion':
      return isCloud(part) ? 'Ions' : 'Ion';
    case 'marker':
      return 'Marker';
    case 'topology':
      return 'Topology';
    case 'domains':
      return 'Domain map';
    case 'timeline':
      return 'Timeline';
    case 'strand':
      return STRAND_KINDS.find((k) => k.id === part.params.kind)?.name ?? 'Strand';
    case 'organelle':
      return ORGANELLE_KINDS.find((k) => k.id === part.params.kind)?.name ?? 'Organelle';
    case 'protein':
      return PROTEIN_KINDS.find((k) => k.id === part.params.kind)?.name ?? 'Protein shape';
    case 'ptm':
      return ptmName(part.params);
    case 'artwork':
      return 'Art';
    case 'membrane':
      return { sheet: 'Membrane', cell: 'Cell', vesicle: 'Vesicle' }[part.params.form];
  }
}

/** Quick choices for an ion: its name and its color. */
export const ION_CHOICES: ReadonlyArray<{ id: string; label: string; color: string }> = [
  { id: 'Ca', label: 'Ca²⁺', color: '#4f9d74' },
  { id: 'Na', label: 'Na⁺', color: '#8a78b4' },
  { id: 'K', label: 'K⁺', color: '#d3a45c' },
  { id: 'Cl', label: 'Cl⁻', color: '#6aa7c8' },
  { id: 'Mg', label: 'Mg²⁺', color: '#7fa895' },
  { id: 'Zn', label: 'Zn²⁺', color: '#8c8c8c' },
];

// ---- handles -------------------------------------------------------------------------------------------

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
/** Which side of the box a handle is on: -1 left or top, 1 right or bottom, 0 the middle of that side. */
export const HANDLE_SIDES: Record<HandleId, readonly [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};
const ALL_HANDLES: HandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const CORNER_HANDLES: HandleId[] = ['nw', 'ne', 'se', 'sw'];

/** A part that keeps its shape when it is resized: a molecule, one ion, a marker, art from a file. */
export const keepsShape = (part: IllustrationPart): boolean => part.type === 'molecule' || part.type === 'marker' || part.type === 'artwork' || (part.type === 'ion' && !isCloud(part));

/** A part whose box is its size around its place: a handle resizes it by arithmetic. Every other part is measured. */
const plainBox = (part: IllustrationPart): boolean =>
  keepsShape(part) || isCloud(part) || (part.type === 'shape' && (part.params.shape === 'rect' || part.params.shape === 'ellipse')) || (part.type === 'membrane' && part.params.form !== 'sheet');

/**
 * The resize handles of a part: eight for most, four corners for a part that keeps its shape. Text has none (its
 * size is in points), nor a modification, nor a line of two points, whose ends are its handles. A line that
 * lies flat has handles at its two ends only.
 */
/** An arrow that finds its own way around the parts between its ends. */
export const findsItsWay = (part: IllustrationPart | undefined): boolean => part?.type === 'arrow' && part.params.route !== undefined;

/**
 * For a connector drawn from one point to another: the part that lies under each end, and where on it the end
 * holds on. On a shape with an outline that is its edge, on the side that looks at the other end and across from
 * where the pointer was. On a diagram, a molecule or a picture it is the place that was pointed at. Null for an
 * end over nothing, and for the second end when it is over the same part as the first. Lines, arrows, text and
 * marks do not hold a connector.
 */
export function connectorEnds(ws: SigCurveWorkspace, illustration: Illustration, from: Readonly<Point2>, to: Readonly<Point2>, reachMm = 1): [SnapTarget | null, SnapTarget | null] {
  const holds = (p: IllustrationPart | undefined): p is IllustrationPart => p !== undefined && p.type !== 'arrow' && p.type !== 'label' && p.type !== 'ptm' && p.type !== 'marker' && partPoints(p) === null;
  const under = (at: Readonly<Point2>): IllustrationPart | null => {
    const hit = illustration.parts.find((p) => p.id === partAt(ws, illustration, at, reachMm));
    return holds(hit) ? hit : null;
  };
  const [a, b] = [under(from), under(to)];
  const within = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
  const target = (host: IllustrationPart | null, at: Readonly<Point2>, other: Readonly<Point2>): SnapTarget | null => {
    if (!host) return null;
    // everything is worked out in the frame of the part itself, so that a turned part is right too
    const box = partBox(host);
    const [w, h] = [Math.max(box.x1 - box.x0, 1e-6), Math.max(box.y1 - box.y0, 1e-6)];
    const local = pageToPart(host.place, at);
    const line = host.type === 'molecule' ? null : partLine(host);
    if (line?.closed) {
      const far = pageToPart(host.place, other);
      const [dx, dy] = [(far[0] - (box.x0 + box.x1) / 2) / w, (far[1] - (box.y0 + box.y1) / 2) / h];
      const onSide: Point2 = Math.abs(dx) >= Math.abs(dy) ? [dx >= 0 ? box.x1 : box.x0, within(local[1], box.y0, box.y1)] : [within(local[0], box.x0, box.x1), dy >= 0 ? box.y1 : box.y0];
      const on = nearestOnLine(line, onSide);
      if (on) {
        const point = partToPage(host.place, on.on.point);
        return { hostId: host.id, anchor: { kind: 'path', at: Math.round(on.share * 1e5) / 1e5 }, point: [round3(point[0]), round3(point[1])], what: `the outline of ${host.name}` };
      }
    }
    const anchor = { kind: 'box' as const, x: round3(within((local[0] - box.x0) / w, 0, 1)), y: round3(within((local[1] - box.y0) / h, 0, 1)) };
    return { hostId: host.id, anchor, point: [round3(at[0]), round3(at[1])], what: `a place on ${host.name}` };
  };
  const first = target(a, from, to);
  const second = b && b.id !== a?.id ? target(b, to, from) : null;
  return [first, second];
}

export function resizeHandles(part: IllustrationPart): HandleId[] {
  if (part.type === 'label' || part.type === 'ptm') return [];
  // an arrow that finds its own way is changed by its two ends only
  if (findsItsWay(part)) return [];
  if (keepsShape(part)) return CORNER_HANDLES;
  const points = partPoints(part);
  if (points) {
    if (points.length < 3) return [];
    const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
    const [w, h] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    if (w < 0.5 && h < 0.5) return [];
    if (h < 0.5) return ['e', 'w'];
    if (w < 0.5) return ['n', 's'];
  }
  return ALL_HANDLES;
}
/** Whether the handles of a part stand a little outside its box: a part through points has its points on the box. */
export const handlesStandOut = (part: IllustrationPart): boolean => partPoints(part) !== null;
/** Whether a part has a turn handle. An ion and a marker look the same from every side. */
export const canTurn = (part: IllustrationPart): boolean => part.type !== 'ion' && part.type !== 'marker' && !(part.type === 'arrow' && part.params.route !== undefined);
/** Whether a part can be mirrored. */
export const canFlip = (part: IllustrationPart): boolean => part.type === 'molecule' || part.type === 'shape';

/** Where a resize handle is on the page; with `outMm`, that far outside the box. */
export function handlePoint(part: IllustrationPart, handle: HandleId, place: PartPlace = part.place, outMm = 0): Point2 {
  const b = partBox(part);
  const [hx, hy] = HANDLE_SIDES[handle];
  return partToPage(place, [(hx < 0 ? b.x0 : hx > 0 ? b.x1 : (b.x0 + b.x1) / 2) + hx * outMm, (hy < 0 ? b.y0 : hy > 0 ? b.y1 : (b.y0 + b.y1) / 2) + hy * outMm]);
}
/** Where the turn handle is: above the middle of the top side, `stemMm` away. Also the foot of its stem. */
export function turnHandle(part: IllustrationPart, stemMm: number, place: PartPlace = part.place): { foot: Point2; knob: Point2 } {
  const b = partBox(part);
  const x = (b.x0 + b.x1) / 2;
  return { foot: partToPage(place, [x, b.y0]), knob: partToPage(place, [x, b.y0 - stemMm]) };
}

/** The part of a box that grows with the part, and the rest (half the thickness of a membrane on each side). */
function boxParts(part: IllustrationPart): { coreW: number; coreH: number; padX: number; padY: number } {
  const b = partBox(part);
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  if (part.type === 'membrane' && part.params.form !== 'sheet') {
    const [coreW, coreH] = [part.params.widthMm ?? 20, part.params.heightMm ?? 20];
    return { coreW, coreH, padX: Math.max(0, (w - coreW) / 2), padY: Math.max(0, (h - coreH) / 2) };
  }
  return { coreW: w, coreH: h, padX: 0, padY: 0 };
}
/** The smallest a part is made by its handles, mm. */
function smallest(part: IllustrationPart): number {
  return part.type === 'molecule' ? 5 : isCloud(part) ? 1 : part.type === 'ion' || part.type === 'marker' ? 0.4 : 0.5;
}

export interface Resize {
  /** How much wider and higher the part gets. */
  sx: number;
  sy: number;
  /** Where the part is afterward, so that the side across from the handle stays. */
  place: PartPlace;
  /** The corners of its box afterward, on the page. */
  corners: [Point2, Point2, Point2, Point2];
}
/**
 * What a resize handle dragged to a point of the page asks for. The side or corner across from the handle
 * stays where it is. A part is not turned inside out: it stops at a smallest size.
 */
export function resizeFromHandle(part: IllustrationPart, handle: HandleId, to: Readonly<Point2>, keep = false): Resize {
  if (part.type !== 'molecule' && !plainBox(part)) return measuredResize(part, handle, to, keep);
  const b = partBox(part);
  const { coreW, coreH, padX, padY } = boxParts(part);
  const [hx, hy] = HANDLE_SIDES[handle];
  const p = pageToPart(part.place, to);
  const least = smallest(part);
  // the side that stays, and the factor that brings the dragged side to the pointer
  const stayX = hx > 0 ? b.x0 : b.x1;
  const stayY = hy > 0 ? b.y0 : b.y1;
  let sx = hx ? Math.max(least, hx * (p[0] - stayX) - 2 * padX) / (coreW || 1) : 1;
  let sy = hy ? Math.max(least, hy * (p[1] - stayY) - 2 * padY) / (coreH || 1) : 1;
  if (keepsShape(part)) {
    const s = Math.max(hx ? sx : 0, hy ? sy : 0, least / Math.max(coreW, 1e-6));
    sx = s;
    sy = s;
  } else if (keep && hx && hy) {
    // with Shift a corner keeps the proportions
    sx = sy = Math.max(sx, sy);
  }
  const [w, h] = [coreW * sx + 2 * padX, coreH * sy + 2 * padY];
  const x0 = hx > 0 ? stayX : hx < 0 ? stayX - w : (b.x0 + b.x1) / 2 - w / 2;
  const y0 = hy > 0 ? stayY : hy < 0 ? stayY - h : (b.y0 + b.y1) / 2 - h / 2;
  const middle = partToPage(part.place, [x0 + w / 2, y0 + h / 2]);
  const corner = (x: number, y: number): Point2 => partToPage(part.place, [x, y]);
  return {
    sx,
    sy,
    place: { ...part.place, xMm: round3(middle[0]), yMm: round3(middle[1]) },
    corners: [corner(x0, y0), corner(x0 + w, y0), corner(x0 + w, y0 + h), corner(x0, y0 + h)],
  };
}

/** The smallest a part that is measured is made by its handles, mm. */
const LEAST_MEASURED_MM = 1.5;
/**
 * By how much a part has to be made wider (`axis` 0) or higher (1) for its box to be `want` mm, from `was`.
 * Names and line ends do not grow with the part, so the factor is found by trying: the box is measured at a
 * first guess, and the guess is set right from that.
 */
function factorForSize(part: Exclude<IllustrationPart, MoleculePart>, want: number, was: number, axis: 0 | 1): number {
  if (was < 1e-6 || Math.abs(want - was) < 1e-6) return 1;
  const size = (s: number): number => {
    const c = partBox({ ...part, params: scaledParams(part, axis === 0 ? s : 1, axis === 0 ? 1 : s, 1) } as IllustrationPart);
    return axis === 0 ? c.x1 - c.x0 : c.y1 - c.y0;
  };
  let s = want / was;
  for (let i = 0; i < 4; i++) {
    const got = size(s);
    if (Math.abs(got - want) < 0.02) break;
    const slope = (got - was) / (s - 1);
    if (!(slope > 1e-6)) break;
    s = Math.max(0.05, 1 + (want - was) / slope);
  }
  return s;
}
/**
 * A resize for a part whose box is not simply its size: a diagram with names around it, a line through points,
 * a free outline. Names and line ends do not grow with the part, so the factor is found by trying: the box is
 * measured at a first guess, and the guess is set right from that.
 */
function measuredResize(part: Exclude<IllustrationPart, MoleculePart>, handle: HandleId, to: Readonly<Point2>, keep: boolean): Resize {
  const b = partBox(part);
  const [hx, hy] = HANDLE_SIDES[handle];
  const p = pageToPart(part.place, to);
  const [stayX, stayY] = [hx > 0 ? b.x0 : b.x1, hy > 0 ? b.y0 : b.y1];
  const [w0, h0] = [b.x1 - b.x0, b.y1 - b.y0];
  const sized = (sx: number, sy: number): IllustrationPart => ({ ...part, params: scaledParams(part, sx, sy, 1) }) as IllustrationPart;
  let sx = hx ? factorForSize(part, Math.max(LEAST_MEASURED_MM, hx * (p[0] - stayX)), w0, 0) : 1;
  let sy = hy ? factorForSize(part, Math.max(LEAST_MEASURED_MM, hy * (p[1] - stayY)), h0, 1) : 1;
  // with Shift a corner keeps the proportions
  if (keep && hx && hy) sx = sy = Math.max(sx, sy);
  const nb = partBox(sized(sx, sy));
  // the side or corner across from the handle stays where it is on the page
  const across = (box: { x0: number; y0: number; x1: number; y1: number }): Point2 => [hx > 0 ? box.x0 : hx < 0 ? box.x1 : (box.x0 + box.x1) / 2, hy > 0 ? box.y0 : hy < 0 ? box.y1 : (box.y0 + box.y1) / 2];
  const [was, now] = [partToPage(part.place, across(b)), partToPage(part.place, across(nb))];
  const place: PartPlace = { ...part.place, xMm: round3(part.place.xMm + was[0] - now[0]), yMm: round3(part.place.yMm + was[1] - now[1]) };
  const corner = (x: number, y: number): Point2 => partToPage(place, [x, y]);
  return { sx, sy, place, corners: [corner(nb.x0, nb.y0), corner(nb.x1, nb.y0), corner(nb.x1, nb.y1), corner(nb.x0, nb.y1)] };
}

/**
 * The project with a part resized by a handle. A molecule is drawn again at its new size (up to a second); its
 * picture may come out a little wider or narrower than asked, so it is placed by the corner that stays. With
 * `keep`, a corner keeps the proportions of the part.
 */
export function withResize(ws: SigCurveWorkspace, illustrationId: string, partId: string, handle: HandleId, to: Readonly<Point2>, keep = false): SigCurveWorkspace {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  if (!part) return ws;
  const asked = resizeFromHandle(part, handle, to, keep);
  if (Math.abs(asked.sx - 1) < 1e-6 && Math.abs(asked.sy - 1) < 1e-6) return ws;
  if (part.type !== 'molecule') return resizePart(ws, illustrationId, partId, asked.sx, asked.sy, asked.place);
  const b = partBox(part);
  const [hx, hy] = HANDLE_SIDES[handle];
  const stay: Point2 = [hx > 0 ? b.x0 : b.x1, hy > 0 ? b.y0 : b.y1];
  const sized = resizePart(ws, illustrationId, partId, asked.sx, asked.sy);
  const now = findIllustration(sized, illustrationId)!.parts.find((p) => p.id === partId)!;
  const nb = partBox(now);
  const middle = partToPage(part.place, [stay[0] + (hx * (nb.x1 - nb.x0)) / 2, stay[1] + (hy * (nb.y1 - nb.y0)) / 2]);
  return changeDrawnPart(sized, illustrationId, partId, { place: { ...now.place, xMm: round3(middle[0]), yMm: round3(middle[1]) } });
}

// ---- bending a membrane --------------------------------------------------------------------------------

export { MOST_BEND_DEG };

/** A membrane that can be bent as a whole: a sheet that is not closed. */
const bendable = (part: IllustrationPart): boolean => part.type === 'membrane' && part.params.form === 'sheet' && part.params.closed !== true;
/**
 * The bend of a sheet of membrane, in degrees of a circle (0: straight, 180: a half circle). Null for a part
 * that is not bent as a whole, and for a membrane whose points were set by hand to another shape.
 */
export function bendOfPart(part: IllustrationPart): number | null {
  const points = bendable(part) ? pagePoints(part) : null;
  return points ? bendOf(points) : null;
}
/** The project with a membrane bent to an arc of `bendDeg` between its two ends, which stay where they are. */
export function withBend(ws: SigCurveWorkspace, illustrationId: string, partId: string, bendDeg: number): SigCurveWorkspace {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  const points = part && bendable(part) ? pagePoints(part) : null;
  if (!part || !points || points.length < 2) return ws;
  const now = bendOf(points);
  const bend = Math.max(-MOST_BEND_DEG, Math.min(MOST_BEND_DEG, bendDeg));
  if (now !== null && Math.abs(now - bend) < 0.05) return ws;
  return changeDrawnPart(ws, illustrationId, partId, { pagePoints: arcThrough(points[0]!, points[points.length - 1]!, bend) });
}
/**
 * Where the handle that bends a membrane is: at the middle of its arc, `outMm` beyond the membrane, on the
 * side away from the turn handle (below, for a membrane drawn from left to right). Null for a part without one.
 */
export function bendKnob(part: IllustrationPart, outMm: number): { foot: Point2; knob: Point2 } | null {
  const bend = bendOfPart(part);
  const points = bend === null ? null : pagePoints(part);
  if (bend === null || !points || part.type !== 'membrane') return null;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  const c = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (c < 1e-6) return null;
  const n: Point2 = [(b[1] - a[1]) / c, -(b[0] - a[0]) / c];
  const sag = sagOfBend(bend, c);
  // the turn handle stands above the part: this one goes to the other side
  const [zero, above] = [partToPage(part.place, [0, 0]), partToPage(part.place, [0, -1])];
  const side = n[0] * (above[0] - zero[0]) + n[1] * (above[1] - zero[1]) > 1e-6 ? -1 : 1;
  const top = (far: number): Point2 => [(a[0] + b[0]) / 2 + n[0] * (sag + side * far), (a[1] + b[1]) / 2 + n[1] * (sag + side * far)];
  return { foot: top(part.params.thicknessMm / 2), knob: top(part.params.thicknessMm / 2 + outMm) };
}
/** The bend a membrane gets when its bending handle is dragged by `by` on the page. Near straight, it is straight. */
export function bendFromDrag(part: IllustrationPart, by: Readonly<Point2>): number | null {
  const bend = bendOfPart(part);
  const points = bend === null ? null : pagePoints(part);
  if (bend === null || !points) return null;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  const c = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (c < 1e-6) return null;
  const n: Point2 = [(b[1] - a[1]) / c, -(b[0] - a[0]) / c];
  const asked = bendOfSag(sagOfBend(bend, c) + by[0] * n[0] + by[1] * n[1], c);
  return Math.abs(asked) < 4 ? 0 : Math.max(-MOST_BEND_DEG, Math.min(MOST_BEND_DEG, Math.round(asked)));
}

// ---- several parts as one ------------------------------------------------------------------------------

export type PageBox = { x0: number; y0: number; x1: number; y1: number };
/** The box around several parts on the page; null without parts. */
export function partsPageBox(parts: readonly IllustrationPart[]): PageBox | null {
  if (!parts.length) return null;
  const boxes = parts.map((p) => partPageBox(p));
  return { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) };
}
/** The parts of these that can be worked on by hand on the page: not the locked ones. */
export function freeParts(d: Illustration | undefined, ids: readonly string[]): string[] {
  return ids.filter((id) => d?.parts.find((p) => p.id === id)?.locked !== true);
}

/** The parts that "Select all" selects: everything that is seen and not locked. */
export function selectableParts(d: Illustration | undefined): string[] {
  return d ? d.parts.filter((p) => !p.locked && !partHidden(d, p)).map((p) => p.id) : [];
}
/**
 * The parts that a box drawn on the page takes in: those that lie whole inside it, and a group when all of it
 * does (with `alone`, each part for itself). A part that is hidden or locked is not taken in; the hidden parts
 * of a group that is taken in come along with it, as they do with a click.
 */
export function partsInArea(d: Illustration | undefined, area: PageBox, alone = false): string[] {
  if (!d) return [];
  const slack = 1e-6;
  const inside = (p: IllustrationPart): boolean => {
    const b = partPageBox(p);
    return b.x0 >= area.x0 - slack && b.y0 >= area.y0 - slack && b.x1 <= area.x1 + slack && b.y1 <= area.y1 + slack;
  };
  const units = alone ? d.parts.map((p) => [p.id]) : groupUnits(d, d.parts.map((p) => p.id));
  return units.flatMap((ids) => {
    const free = d.parts.filter((p) => ids.includes(p.id) && !p.locked);
    const seen = free.filter((p) => !partHidden(d, p));
    return seen.length && seen.every(inside) ? free.map((p) => p.id) : [];
  });
}
/**
 * Moves parts together so that the box around them is in the middle of the page: nothing moves against anything
 * else. Without `partIds` the whole drawing, with its locked and its hidden parts. The page keeps its size. The
 * same project when they are in the middle already.
 */
export function centeredOnPage(ws: SigCurveWorkspace, illustrationId: string, partIds?: readonly string[]): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  if (!d) return ws;
  const moved = partIds ? d.parts.filter((p) => partIds.includes(p.id)) : d.parts;
  const seen = moved.filter((p) => !partHidden(d, p));
  const box = partsPageBox(seen.length ? seen : moved);
  if (!box) return ws;
  const [dx, dy] = [round3((d.widthMm - box.x0 - box.x1) / 2), round3((d.heightMm - box.y0 - box.y1) / 2)];
  // a middle that is off by the rounding of a place is the middle
  if (Math.abs(dx) < 2e-3 && Math.abs(dy) < 2e-3) return ws;
  return moveParts(ws, illustrationId, moved.map((p) => p.id), dx, dy);
}

const unitBoxes = (d: Illustration, units: readonly string[][]): PageBox[] => units.map((ids) => partsPageBox(d.parts.filter((p) => ids.includes(p.id)))!);
/** Lines parts up as `alignParts` does, with the parts of a group kept together: a group is lined up as one. */
export function alignUnits(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], how: AlignHow): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  if (!d) return ws;
  const units = groupUnits(d, partIds);
  if (units.every((u) => u.length === 1)) return alignParts(ws, illustrationId, partIds, how);
  const boxes = unitBoxes(d, units);
  const frame = units.length > 1 ? { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) } : { x0: 0, y0: 0, x1: d.widthMm, y1: d.heightMm };
  let next = ws;
  units.forEach((ids, i) => {
    const b = boxes[i]!;
    const dx = how === 'left' ? frame.x0 - b.x0 : how === 'right' ? frame.x1 - b.x1 : how === 'center' ? (frame.x0 + frame.x1 - b.x0 - b.x1) / 2 : 0;
    const dy = how === 'top' ? frame.y0 - b.y0 : how === 'bottom' ? frame.y1 - b.y1 : how === 'middle' ? (frame.y0 + frame.y1 - b.y0 - b.y1) / 2 : 0;
    if (Math.abs(dx) < 5e-4 && Math.abs(dy) < 5e-4) return;
    next = moveParts(next, illustrationId, ids, round3(dx), round3(dy));
  });
  return next;
}
/** Spreads parts evenly as `distributeParts` does, with a group spread as one. Three or more parts or groups. */
export function distributeUnits(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], how: DistributeHow): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  if (!d) return ws;
  const units = groupUnits(d, partIds);
  if (units.every((u) => u.length === 1)) return distributeParts(ws, illustrationId, partIds, how);
  if (units.length < 3) return ws;
  const [lo, hi] = how === 'across' ? (['x0', 'x1'] as const) : (['y0', 'y1'] as const);
  const boxes = unitBoxes(d, units);
  const inOrder = units.map((ids, i) => ({ ids, box: boxes[i]! })).sort((a, b) => a.box[lo] + a.box[hi] - (b.box[lo] + b.box[hi]));
  const [first, last] = [inOrder[0]!.box, inOrder[inOrder.length - 1]!.box];
  const taken = inOrder.reduce((sum, u) => sum + (u.box[hi] - u.box[lo]), 0);
  const gap = (Math.max(last[hi], first[hi]) - first[lo] - taken) / (inOrder.length - 1);
  let at = first[lo];
  let next = ws;
  for (const u of inOrder) {
    const move = round3(at - u.box[lo]);
    at += u.box[hi] - u.box[lo] + gap;
    if (Math.abs(move) < 5e-4) continue;
    next = how === 'across' ? moveParts(next, illustrationId, u.ids, move, 0) : moveParts(next, illustrationId, u.ids, 0, move);
  }
  return next;
}
/** How many parts or groups these are: a group counts once. */
export function unitCount(d: Illustration | undefined, partIds: readonly string[]): number {
  return d ? groupUnits(d, partIds).length : 0;
}

export const GROUP_HANDLES: readonly HandleId[] = CORNER_HANDLES;
/** A corner of the box around several parts. */
export function groupHandlePoint(box: PageBox, handle: HandleId): Point2 {
  const [hx, hy] = HANDLE_SIDES[handle];
  return [hx < 0 ? box.x0 : box.x1, hy < 0 ? box.y0 : box.y1];
}
/**
 * What a corner of the box around several parts, dragged to a point of the page, asks for: everything larger
 * or smaller by one factor, about the corner across, which stays.
 */
export function groupScaleFromHandle(box: PageBox, handle: HandleId, to: Readonly<Point2>): { factor: number; about: Point2; corners: Corners } {
  const [hx, hy] = HANDLE_SIDES[handle];
  const about: Point2 = [hx < 0 ? box.x1 : box.x0, hy < 0 ? box.y1 : box.y0];
  const from = groupHandlePoint(box, handle);
  const [dx, dy] = [from[0] - about[0], from[1] - about[1]];
  const length2 = dx * dx + dy * dy;
  // how far along the diagonal the pointer is
  const factor = length2 > 1e-9 ? Math.max(0.05, ((to[0] - about[0]) * dx + (to[1] - about[1]) * dy) / length2) : 1;
  const at = (x: number, y: number): Point2 => [about[0] + (x - about[0]) * factor, about[1] + (y - about[1]) * factor];
  return { factor: Math.round(factor * 1e4) / 1e4, about, corners: [at(box.x0, box.y0), at(box.x1, box.y0), at(box.x1, box.y1), at(box.x0, box.y1)] };
}
/** The project with several parts resized as one by a corner of the box around them. */
export function withGroupScale(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], handle: HandleId, to: Readonly<Point2>): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  const box = d && partsPageBox(d.parts.filter((p) => partIds.includes(p.id)));
  if (!box) return ws;
  const asked = groupScaleFromHandle(box, handle, to);
  return Math.abs(asked.factor - 1) < 1e-4 ? ws : scaleParts(ws, illustrationId, partIds, asked.factor, asked.about);
}

const turn360 = (deg: number): number => round3(((deg % 360) + 360) % 360) % 360;
/** A place with this turn; a turn of zero is left out. */
export function placeTurned(place: PartPlace, turnDeg: number): PartPlace {
  const { turnDeg: _was, ...rest } = place;
  const turn = turn360(turnDeg);
  return turn ? { ...rest, turnDeg: turn } : rest;
}
/**
 * The place of a part whose turn handle was dragged from one point of the page to another: it turns about its
 * place by the angle between the two, seen from there. With `steps`, in steps of 15 degrees.
 */
export function turnedPlace(part: IllustrationPart, from: Readonly<Point2>, to: Readonly<Point2>, steps = false): PartPlace {
  const angle = (p: Readonly<Point2>): number => (Math.atan2(p[1] - part.place.yMm, p[0] - part.place.xMm) * 180) / Math.PI;
  const turn = (part.place.turnDeg ?? 0) + angle(to) - angle(from);
  return placeTurned(part.place, steps ? Math.round(turn / 15) * 15 : Math.round(turn * 10) / 10);
}

// ---- moving --------------------------------------------------------------------------------------------

const hostsOf = (p: IllustrationPart): string[] => [p.attach?.to, p.type === 'arrow' ? p.attachEnd?.to : undefined].filter((id): id is string => id !== undefined);

/** The parts that ride on a part, directly or on something that rides on it. */
export function ridersOf(illustration: Illustration, partId: string): string[] {
  const out = new Set<string>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of illustration.parts) {
      if (out.has(p.id) || p.id === partId) continue;
      if (hostsOf(p).some((id) => id === partId || out.has(id))) {
        out.add(p.id);
        grew = true;
      }
    }
  }
  return [...out];
}

const pagePoints = (part: IllustrationPart): Point2[] | null => partPoints(part)?.map((p) => partToPage(part.place, p)) ?? null;
/** The points of a line, an arrow or a sheet of membrane on the page, or null for a part without points. */
export const pointsOnPage = pagePoints;

/**
 * Moves parts by the same distance, as one change. A part that rides on another part of the set is carried
 * by it and not moved twice; a part that rides on something else stays attached to it, at its new distance.
 */
export function moveParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], dx: number, dy: number): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  if (!d || (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9)) return ws;
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  const depth = (id: string, seen = 0): number => {
    const p = byId.get(id);
    if (!p || seen > d.parts.length) return 0;
    return hostsOf(p).reduce((most, host) => Math.max(most, 1 + depth(host, seen + 1)), 0);
  };
  // hosts first, so that what rides on them is where they brought it when its own turn comes
  const order = d.parts.filter((p) => partIds.includes(p.id)).sort((a, b) => depth(a.id) - depth(b.id));
  let next = ws;
  for (const was of order) {
    const now = findIllustration(next, illustrationId)!.parts.find((p) => p.id === was.id)!;
    const points = was.type === 'arrow' && (was.attach || was.attachEnd) ? pagePoints(was) : null;
    if (points) {
      const asked = points.map(([x, y]): Point2 => [round3(x + dx), round3(y + dy)]);
      const have = pagePoints(now) ?? [];
      if (have.length === asked.length && have.every((p, i) => near(p[0], asked[i][0]) && near(p[1], asked[i][1]))) continue;
      next = changeDrawnPart(next, illustrationId, was.id, { pagePoints: asked });
      continue;
    }
    const [x, y] = [round3(was.place.xMm + dx), round3(was.place.yMm + dy)];
    if (near(now.place.xMm, x) && near(now.place.yMm, y)) continue;
    next = changeDrawnPart(next, illustrationId, was.id, { place: { ...now.place, xMm: x, yMm: y } });
  }
  return next;
}

// ---- snapping ------------------------------------------------------------------------------------------

/** What a part snaps to when it is dragged: one ion or a marker to anything, a molecule or a shape to a membrane. */
export function snapKind(part: IllustrationPart): 'any' | 'membrane' | null {
  if (isCloud(part)) return null;
  if (part.type === 'ion' || part.type === 'marker') return 'any';
  if (part.type === 'molecule' || part.type === 'shape' || part.type === 'protein') return 'membrane';
  return null;
}
/** Where a molecule or a shape meets a membrane it sits in: the oily band of a molecule, the middle of a shape. On the page. */
export function bandPoint(ws: SigCurveWorkspace, part: IllustrationPart, place: PartPlace = part.place): Point2 {
  const below = part.type === 'molecule' ? (suggestedMembraneBand(ws, part)?.belowMiddleMm ?? 0) : part.type === 'protein' ? (proteinBand(part.params) ?? 0) : 0;
  return partToPage(place, [0, below]);
}
/**
 * What a dragged part would attach to, or null. Never itself, and nothing that rides on it. An ion or a marker
 * takes what is under the pointer. A molecule or a shape takes a membrane that it lies on itself, wherever it
 * was held (`by` is how far it was dragged), and otherwise one under the pointer.
 */
export function snapForPart(ws: SigCurveWorkspace, illustration: Illustration, part: IllustrationPart, at: Readonly<Point2>, reachMm?: number, by?: Readonly<Point2>): SnapTarget | null {
  const kind = snapKind(part);
  if (!kind) return null;
  const own = [part.id, ...ridersOf(illustration, part.id)];
  if (kind === 'any') return snapAt(ws, illustration, at, { except: own, ...(reachMm ? { reachMm } : {}) });
  const others = illustration.parts.filter((p) => p.type !== 'membrane').map((p) => p.id);
  const options = { except: [...own, ...others], outlineOnly: true };
  if (by) {
    const lies = snapAt(ws, illustration, bandPoint(ws, part, { ...part.place, xMm: part.place.xMm + by[0], yMm: part.place.yMm + by[1] }), { ...options, reachMm: Math.max(reachMm ?? 0, 3) });
    if (lies) return lies;
  }
  return snapAt(ws, illustration, at, { ...options, ...(reachMm ? { reachMm } : {}) });
}
/** What the end of an arrow or of a leader would attach to at a point of the page. */
export function snapForEnd(ws: SigCurveWorkspace, illustration: Illustration, partId: string, at: Readonly<Point2>, reachMm?: number): SnapTarget | null {
  return snapAt(ws, illustration, at, { except: [partId, ...ridersOf(illustration, partId)], ...(reachMm ? { reachMm } : {}) });
}

const degrees = (v: Readonly<Point2>): number => (Math.atan2(v[1], v[0]) * 180) / Math.PI;

/**
 * A part that was dragged by a distance and let go over a snap target. An ion or a marker goes onto the target
 * and is attached there. A molecule or a shape sits down in the membrane, at the place that was pointed at;
 * one that sits in this membrane already is only moved, and keeps the way it stands to the membrane.
 * `quick` leaves out what draws a molecule turned anew, for the picture shown while the mouse is down.
 */
export function withDrop(ws: SigCurveWorkspace, illustrationId: string, partId: string, target: SnapTarget, by: Readonly<Point2>, quick = false): SigCurveWorkspace {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  if (!part) return ws;
  if (part.type === 'ion' || part.type === 'marker') return attachPart(ws, illustrationId, partId, target, { onto: true });
  const moved = moveParts(ws, illustrationId, [partId], by[0], by[1]);
  if (part.type !== 'molecule' && part.type !== 'shape' && part.type !== 'protein') return moved;
  // a protein shape in solution (an antibody, a fluorescent protein) is not stood in a membrane by being dropped on one
  if (part.type === 'protein' && proteinBand(part.params) === null) return moved;
  if (quick && part.type === 'molecule') return moved;
  if (part.attach?.to === target.hostId && part.attach.anchor.kind === 'path') {
    // it rides this membrane already: it keeps its side and its turn to the membrane where it is now
    const now = findIllustration(moved, illustrationId)!.parts.find((p) => p.id === partId)!;
    const host = findIllustration(moved, illustrationId)!.parts.find((p) => p.id === target.hostId);
    const along = host && now.attach ? anchorPlace(moved, host, now.attach.anchor)?.along : undefined;
    if (!along || part.attach.turnDeg === undefined) return moved;
    const place = placeTurned(now.place, degrees(along) + part.attach.turnDeg);
    return near(place.turnDeg ?? 0, now.place.turnDeg ?? 0) ? moved : changeDrawnPart(moved, illustrationId, partId, { place });
  }
  return sitInMembrane(moved, illustrationId, partId, target.hostId, target.anchor.kind === 'path' ? { at: target.anchor.at } : {});
}

/**
 * A protein shape that was just put on the page: when it is one that lives in a membrane and it lies on one,
 * it stands in that membrane at once, as if it had been dropped there.
 */
export function seatedWhereItLies(ws: SigCurveWorkspace, illustrationId: string, partId: string): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  const part = d?.parts.find((p) => p.id === partId);
  if (!d || part?.type !== 'protein' || proteinBand(part.params) === null) return ws;
  const target = snapForPart(ws, d, part, bandPoint(ws, part), 3, [0, 0]);
  return target ? withDrop(ws, illustrationId, partId, target, [0, 0]) : ws;
}

/**
 * Where a ready shape that is added with one click goes: the place nearest to a point at which it lies on no
 * other part. One that lives in a membrane goes into a membrane, beside what stands in it already (and when
 * something else is in the way there, still beside the others in the membrane); any other keeps clear of the
 * membranes too. A part that fills much of the page (a cell, a background) is not in the
 * way. The point itself when no place is free.
 */
export function freePlaceNear(illustration: Illustration, size: { widthMm: number; heightMm: number }, near: Readonly<Point2>, inMembrane: boolean): Point2 {
  const [hw, hh] = [size.widthMm / 2, size.heightMm / 2];
  const page = illustration.widthMm * illustration.heightMm;
  const shown = illustration.parts.filter((p) => !partHidden(illustration, p));
  const boxes = shown
    .map((p) => ({ part: p, box: partPageBox(p) }))
    .filter(({ part, box }) => !(part.type === 'membrane' && part.params.closed) && (box.x1 - box.x0) * (box.y1 - box.y0) < page / 3);
  const membranes = new Set(shown.filter((p) => p.type === 'membrane').map((p) => p.id));
  const rides = (p: IllustrationPart): boolean => p.attach !== undefined && membranes.has(p.attach.to);
  /** Whether the shape at a place lies on nothing; `inIt`: in a membrane, where the membrane itself is not in the way, and with `ridersOnly` nothing but what stands in a membrane is. */
  const freeAt = ([x, y]: Readonly<Point2>, inIt: boolean, gap: number, ridersOnly = false): boolean =>
    boxes.every(({ part, box }) => (inIt && part.type === 'membrane') || (ridersOnly && !rides(part)) || x + hw + gap <= box.x0 || x - hw - gap >= box.x1 || y + hh + gap <= box.y0 || y - hh - gap >= box.y1);
  const far = (p: Readonly<Point2>): number => Math.hypot(p[0] - near[0], p[1] - near[1]);
  const nearest = (points: readonly Point2[]): Point2 | null => points.reduce<Point2 | null>((best, p) => (!best || far(p) < far(best) - 1e-9 ? p : best), null);
  const rounded = ([x, y]: Readonly<Point2>): Point2 => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000];
  if (inMembrane) {
    const along: Point2[] = [];
    for (const m of shown) {
      const line = m.type === 'membrane' ? partLine(m) : null;
      if (!line) continue;
      // not past an end of a sheet of membrane
      const [length, margin] = [lineLength(line), hw + 0.5];
      for (let i = 1; i <= 79; i++) {
        if (!line.closed && Math.min(i, 80 - i) * (length / 80) < margin) continue;
        const on = pointOnLine(line, i / 80);
        if (on) along.push(partToPage(m.place, on.point));
      }
    }
    const free = nearest(along.filter((p) => freeAt(p, true, 0.5))) ?? nearest(along.filter((p) => freeAt(p, true, 0.5, true)));
    if (free) return rounded(free);
  }
  if (freeAt(near, false, 1)) return rounded(near);
  // the nearest free point of a grid of whole millimeters. It is looked for outward from the point, ring by
  // ring, so a large page costs no more than a small one; of two points equally near, the one further left
  // wins, then the one further up.
  const [x0, x1, y0, y1] = [Math.ceil(hw), Math.floor(illustration.widthMm - hw), Math.ceil(hh), Math.floor(illustration.heightMm - hh)];
  if (x0 > x1 || y0 > y1) return rounded(near);
  const [cx, cy] = [Math.min(x1, Math.max(x0, Math.round(near[0]))), Math.min(y1, Math.max(y0, Math.round(near[1])))];
  let best: Point2 | null = null;
  let least = Infinity;
  const look = (x: number, y: number): void => {
    if (x < x0 || x > x1 || y < y0 || y > y1 || !freeAt([x, y], false, 1)) return;
    const d = far([x, y]);
    if (d < least - 1e-9 || (best !== null && Math.abs(d - least) <= 1e-9 && (x < best[0] || (x === best[0] && y < best[1])))) {
      best = [x, y];
      least = Math.min(least, d);
    }
  };
  const rings = Math.max(cx - x0, x1 - cx, cy - y0, y1 - cy);
  // how far the middle of the rings is from the point itself: a ring is that much nearer than its number says
  const off = far([cx, cy]);
  for (let r = 0; r <= rings && r - off <= least + 1e-9; r++) {
    if (r === 0) {
      look(cx, cy);
      continue;
    }
    for (let x = cx - r; x <= cx + r; x++) {
      look(x, cy - r);
      look(x, cy + r);
    }
    for (let y = cy - r + 1; y <= cy + r - 1; y++) {
      look(cx - r, y);
      look(cx + r, y);
    }
  }
  return rounded(best ?? near);
}

/** Whether a part that sits in a membrane stands the other way round (its top to the right of the way the membrane runs). */
export function sitsTurnedOver(part: IllustrationPart): boolean {
  const t = part.attach?.turnDeg;
  return t !== undefined && t > 90 && t < 270;
}
/** The membrane a molecule or a shape sits in, or null. */
export function membraneOf(illustration: Illustration, part: IllustrationPart): IllustrationPart | null {
  if (part.type !== 'molecule' && part.type !== 'shape' && part.type !== 'protein') return null;
  const host = part.attach ? illustration.parts.find((p) => p.id === part.attach!.to) : undefined;
  return host?.type === 'membrane' ? host : null;
}

// ---- points --------------------------------------------------------------------------------------------

/** One point of a line, an arrow or a sheet of membrane moved to a place on the page. */
export function withPointMoved(ws: SigCurveWorkspace, illustrationId: string, partId: string, index: number, to: Readonly<Point2>): SigCurveWorkspace {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  const points = part && pagePoints(part);
  if (!points || index < 0 || index >= points.length) return ws;
  if (near(points[index][0], to[0]) && near(points[index][1], to[1])) return ws;
  return changeDrawnPart(ws, illustrationId, partId, { pagePoints: points.map((p, i): Point2 => (i === index ? [round3(to[0]), round3(to[1])] : p)) });
}

/** Whether the line of a part is smooth through its points, and whether it is closed. */
function lineKind(part: IllustrationPart): { curved: boolean; closed: boolean } {
  if (part.type === 'arrow') return { curved: part.params.curved === true, closed: false };
  if (part.type === 'membrane') return { curved: true, closed: part.params.closed === true && (part.params.points?.length ?? 0) > 2 };
  if (part.type === 'strand') return { curved: true, closed: false };
  if (part.type === 'shape' && (part.params.shape === 'line' || part.params.shape === 'curve')) return { curved: part.params.shape === 'curve', closed: part.params.closed === true };
  return { curved: false, closed: false };
}

/**
 * A new point on the line of a part, at the place of the line nearest to a point of the page, between its two
 * neighbors. Returns the project and the number of the new point, or null for a part without points.
 */
export function withPointAdded(ws: SigCurveWorkspace, illustrationId: string, partId: string, at: Readonly<Point2>): { workspace: SigCurveWorkspace; index: number } | null {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  const own = part && partPoints(part);
  if (!part || !own || own.length < 2) return null;
  // the line leaves out a point that repeats the one before it: `kept` says which points its pieces run between
  const kept = own.map((_, i) => i).filter((i) => i === 0 || own[i][0] !== own[i - 1][0] || own[i][1] !== own[i - 1][1]);
  const { curved, closed } = lineKind(part);
  const line = lineThrough(own, curved, closed);
  const local = pageToPart(part.place, at);
  let best = { piece: -1, point: local as Point2, distance: Infinity };
  line.pieces.forEach((piece, i) => {
    for (let k = 1; k < 24; k++) {
      const p = pieceAt(piece, k / 24);
      const distance = Math.hypot(p[0] - local[0], p[1] - local[1]);
      if (distance < best.distance) best = { piece: i, point: [p[0], p[1]], distance };
    }
  });
  if (best.piece < 0) return null;
  const index = (kept[best.piece] ?? own.length - 1) + 1;
  const points = [...own.slice(0, index), best.point, ...own.slice(index)].map((p): Point2 => partToPage(part.place, p));
  return { workspace: changeDrawnPart(ws, illustrationId, partId, { pagePoints: points }), index };
}

/** Takes a point of a line away. Two points always stay. */
export function withPointRemoved(ws: SigCurveWorkspace, illustrationId: string, partId: string, index: number): SigCurveWorkspace {
  const part = findIllustration(ws, illustrationId)?.parts.find((p) => p.id === partId);
  const points = part && pagePoints(part);
  if (!points || points.length <= 2 || index < 0 || index >= points.length) return ws;
  return changeDrawnPart(ws, illustrationId, partId, { pagePoints: points.filter((_, i) => i !== index) });
}

// ---- labels and what parts are attached to ---------------------------------------------------------------

/** Where the leader of a label ends on the page, or null for a label without one. */
export function leaderEnd(part: IllustrationPart): Point2 | null {
  if (part.type !== 'label' || !part.params.leader) return null;
  if (part.attach) return [part.place.xMm - (part.attach.offsetMm?.[0] ?? 0), part.place.yMm - (part.attach.offsetMm?.[1] ?? 0)];
  return part.params.leaderTo ? [part.place.xMm + part.params.leaderTo[0], part.place.yMm + part.params.leaderTo[1]] : null;
}

/**
 * Points the leader of a label at a place of the page. With a part there (and `snap`), the label is attached
 * to it and its leader follows that part from then on; without one the leader ends at the point, free.
 */
export function withLabelPointed(ws: SigCurveWorkspace, illustrationId: string, labelId: string, at: Readonly<Point2>, snap = true, reachMm?: number): { workspace: SigCurveWorkspace; target: SnapTarget | null } {
  const d = findIllustration(ws, illustrationId);
  const label = d?.parts.find((p) => p.id === labelId);
  if (!d || label?.type !== 'label') return { workspace: ws, target: null };
  const target = snap ? snapForEnd(ws, d, labelId, at, reachMm) : null;
  if (target) {
    const attached = attachPart(ws, illustrationId, labelId, target);
    // a leader that was switched off comes back: pointing at something asks for it
    return { workspace: label.params.leader === false ? changeDrawnPart(attached, illustrationId, labelId, { params: { leader: true } }) : attached, target };
  }
  const free = label.attach ? attachPart(ws, illustrationId, labelId, null) : ws;
  const to: Point2 = [round3(at[0] - label.place.xMm), round3(at[1] - label.place.yMm)];
  return { workspace: changeDrawnPart(free, illustrationId, labelId, { params: { leader: true, leaderTo: to } }), target: null };
}

/** What a part is attached to, in words: "residue 12 of chain A in Channel", "the site Gate of Channel", "Cell". */
export function attachmentText(illustration: Illustration, attach: PartAttachment): string {
  const host = illustration.parts.find((p) => p.id === attach.to);
  if (!host) return 'a part that is gone';
  const a = attach.anchor;
  if (a.kind === 'residue') return `residue ${a.number}${a.insertion ?? ''}${a.chainId ? ` of chain ${a.chainId}` : ''} in ${host.name}`;
  if (a.kind === 'site') {
    const site = host.type === 'molecule' ? host.params.sites?.find((s) => s.id === a.siteId) : undefined;
    return site ? `the site ${site.name} of ${host.name}` : host.name;
  }
  return host.name;
}

/** The named sites of the molecules of a drawing. */
export function sitesOf(illustration: Illustration): { partId: string; partName: string; siteId: string; siteName: string }[] {
  return illustration.parts.flatMap((p) => (p.type === 'molecule' ? (p.params.sites ?? []).map((s) => ({ partId: p.id, partName: p.name, siteId: s.id, siteName: s.name })) : []));
}

/** Residues as they are typed: "A 12-15, A 40". */
export function residueListText(residues: readonly { chainId: string; number: number }[]): string {
  const runs: { chainId: string; first: number; last: number }[] = [];
  for (const r of residues) {
    const run = runs[runs.length - 1];
    if (run && run.chainId === r.chainId && r.number === run.last + 1) run.last = r.number;
    else runs.push({ chainId: r.chainId, first: r.number, last: r.number });
  }
  return runs.map((r) => `${r.chainId} ${r.first}${r.last > r.first ? `-${r.last}` : ''}`).join(', ');
}

// ---- pieces of a molecule ---------------------------------------------------------------------------------

/**
 * A piece of a molecule that is chosen: one that is written down, or a chain that becomes a piece when it is
 * first moved (`residue` is where it was clicked, which says which chain).
 */
export type PieceRef = { pieceId: string } | { chainId: string; residue: { chainId: string; number: number; insertion?: string } };
export type Corners = [Point2, Point2, Point2, Point2];

/** The piece a choice names, when it is written down in the molecule. */
export function pieceOf(part: IllustrationPart | undefined, ref: PieceRef | null | undefined): MoleculePiece | undefined {
  return part?.type === 'molecule' && ref && 'pieceId' in ref ? part.params.pieces?.find((p) => p.id === ref.pieceId) : undefined;
}
/** Whether a choice still names something of the molecule: its piece may have been taken away by an undo. */
export function pieceIsThere(part: IllustrationPart | undefined, ref: PieceRef | null | undefined): ref is PieceRef {
  if (part?.type !== 'molecule' || !ref) return false;
  return 'pieceId' in ref ? part.params.pieces?.some((p) => p.id === ref.pieceId) === true : true;
}
/** What a chosen piece is called: its name, or "Chain A" for a chain that is not written down as a piece yet. */
export function pieceRefName(part: MoleculePart, ref: PieceRef): string {
  if ('pieceId' in ref) return pieceOf(part, ref)?.name ?? 'the piece';
  const text = rangeText({ chainId: ref.chainId });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The corners of the box around a piece on the page, clockwise from its upper left; null when it has nothing drawn. */
export function pieceCorners(ws: Pick<SigCurveWorkspace, 'assets'>, part: MoleculePart, ref: PieceRef): Corners | null {
  const b = pieceBox(ws, part, 'pieceId' in ref ? ref.pieceId : { chainId: ref.chainId });
  if (!b) return null;
  const at = (x: number, y: number): Point2 => partToPage(part.place, [x, y]);
  return [at(b.x0, b.y0), at(b.x1, b.y0), at(b.x1, b.y1), at(b.x0, b.y1)];
}
export const cornersMiddle = (c: Readonly<Corners>): Point2 => [(c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4];
export const cornersMoved = (c: Readonly<Corners>, by: Readonly<Point2>): Corners => c.map((p): Point2 => [p[0] + by[0], p[1] + by[1]]) as Corners;
/** The corners turned about their middle, degrees clockwise on the page. */
export function cornersTurned(c: Readonly<Corners>, byDeg: number): Corners {
  const [mx, my] = cornersMiddle(c);
  const [cos, sin] = [Math.cos((byDeg * Math.PI) / 180), Math.sin((byDeg * Math.PI) / 180)];
  return c.map(([x, y]): Point2 => [mx + (x - mx) * cos - (y - my) * sin, my + (x - mx) * sin + (y - my) * cos]) as Corners;
}
/** The knob that turns a piece: `stemMm` outside the middle of the first side of its box. Also the foot of its stem. */
export function pieceKnob(c: Readonly<Corners>, stemMm: number): { foot: Point2; knob: Point2 } {
  const foot: Point2 = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2];
  const [mx, my] = cornersMiddle(c);
  const [dx, dy] = [foot[0] - mx, foot[1] - my];
  const long = Math.hypot(dx, dy);
  // a box without a height: straight up the page
  const [ux, uy] = long > 1e-9 ? [dx / long, dy / long] : [0, -1];
  return { foot, knob: [foot[0] + ux * stemMm, foot[1] + uy * stemMm] };
}
/**
 * The angle a knob was dragged through about a point of the page, degrees clockwise, from -180 to 180. With
 * `steps`, in steps of 15 degrees.
 */
export function turnAbout(center: Readonly<Point2>, from: Readonly<Point2>, to: Readonly<Point2>, steps = false): number {
  const angle = (p: Readonly<Point2>): number => (Math.atan2(p[1] - center[1], p[0] - center[0]) * 180) / Math.PI;
  const turn = ((((angle(to) - angle(from)) % 360) + 540) % 360) - 180;
  return (steps ? Math.round(turn / 15) * 15 : Math.round(turn * 10) / 10) + 0;
}
/**
 * A piece of a molecule pulled or turned as the page shows it. A chain that is not written down as a piece yet
 * becomes one first, in the same step.
 */
export function withPieceMoved(ws: SigCurveWorkspace, illustrationId: string, partId: string, ref: PieceRef, move: PieceMove): { workspace: SigCurveWorkspace; pieceId: string } {
  const held = 'pieceId' in ref ? { workspace: ws, pieceId: ref.pieceId } : pieceWith(ws, illustrationId, partId, ref.residue);
  return { workspace: movePiece(held.workspace, illustrationId, partId, held.pieceId, move).workspace, pieceId: held.pieceId };
}
/**
 * How far a piece is turned in the plane of the page from its place in the structure, degrees clockwise, 0 to
 * 360: what the Turn field of a piece shows. In the conformation that is shown.
 */
export function pieceRollDeg(part: MoleculePart, pieceId: string): number {
  const turn = piecePlace(part.params, pieceId).turn as Turn | undefined;
  if (!turn) return 0;
  const view = part.params.view.turn as Turn;
  const back = [0, 1, 2].map((i) => [0, 1, 2].map((k) => view[k][i])) as Turn;
  // the turn as the eye sees it: about the line of sight, it is a turn in the page
  const seen = combineTurns(view, combineTurns(turn, back));
  const against = (Math.atan2(seen[1][0], seen[0][0]) * 180) / Math.PI;
  const roll = part.place.flipped ? against : -against;
  return (Math.round((((roll % 360) + 360) % 360) * 10) / 10) % 360;
}

// ---- conformations, states and placing, in words ------------------------------------------------------------

const residuesWord = (n: number): string => `${n} ${n === 1 ? 'residue' : 'residues'}`;
/** "56 residues matched, r.m.s.d. 0.42 Å. Largest move 9.3 Å." Without `movedMost`, the first sentence only. */
export function fitText(fit: { pairs: number; rmsd: number; movedMost?: number }): string {
  const matched = `${residuesWord(fit.pairs)} matched, r.m.s.d. ${fit.rmsd.toFixed(2)} Å.`;
  return fit.movedMost === undefined ? matched : `${matched} Largest move ${fit.movedMost.toFixed(1)} Å.`;
}
/** Where a conformation comes from and how it was laid onto the first structure, as one quiet line. */
export function conformationLine(part: Pick<MoleculePart, 'params'>, c: MoleculeConformation): string {
  if (c.structureAssetId === part.params.structureAssetId && !c.fit) return 'Same structure, pieces moved';
  const from = c.model !== undefined ? `Model ${c.model} of ${c.source.fileName}` : c.source.fileName;
  const on = c.matchedOn.length ? c.matchedOn.map((r) => rangeText(r)).join(', ') : 'everything both have';
  const fit = c.fit ? `, ${residuesWord(c.fit.pairs)}, r.m.s.d. ${c.fit.rmsd.toFixed(2)} Å` : '';
  return `${from}, matched on ${on}${fit}`;
}
/**
 * What a state shows differently from the first, for the line beside the states. '' for a drawing that has no
 * states: there is nothing to tell apart.
 */
export function stateNote(illustration: Illustration, stateId: string | undefined): string {
  if (!illustration.states?.length) return '';
  if (stateId === undefined || !illustration.states.some((s) => s.id === stateId)) return 'The other states follow this one where they do not differ';
  const differs = stateDifferences(illustration, stateId);
  if (!differs) return `Same as ${statesOf(illustration)[0].name}`;
  // a state that changes much: the first two, and the table has them all
  const each = differs.split('; ');
  const short = each.length > 3 ? `${each.slice(0, 2).join('; ')}; and ${each.length - 2} more (see Table)` : differs;
  return short.charAt(0).toUpperCase() + short.slice(1);
}
/** "at A 12", "A 12 to 20": where a piece that was added by hand is drawn. */
export function addedPlaceText(a: Pick<MoleculeAddedPiece, 'from' | 'to'>): string {
  const number = (r: { number: number; insertion?: string }): string => `${r.number}${r.insertion ?? ''}`;
  return a.to ? `${a.from.chainId} ${number(a.from)} to ${number(a.to)}` : `at ${a.from.chainId} ${number(a.from)}`;
}
/** "Its chain C is chain A of Channel, residues 357 to 372 (13 the same)". */
export function placeSuggestionText(s: Pick<PlaceSuggestion, 'chainId' | 'hostChainId' | 'on' | 'same'>, hostName: string): string {
  const stretch = s.on.first && s.on.last ? `, residues ${s.on.first.number} to ${s.on.last.number}` : '';
  return `Its chain ${s.chainId} is chain ${s.hostChainId} of ${hostName}${stretch} (${s.same} the same)`;
}
/** "Placed on Channel by matching chain A residues 357 to 372 (16 residues, r.m.s.d. 0.40 Å)". */
export function placedText(placed: MoleculePlaced, hostName: string | undefined): string {
  const on = placed.matchedOn.length ? placed.matchedOn.map((r) => rangeText(r)).join(', ') : 'everything both have';
  return `Placed on ${hostName ?? placed.onStructure} by matching ${on} (${residuesWord(placed.fit.pairs)}, r.m.s.d. ${placed.fit.rmsd.toFixed(2)} Å)`;
}

// ---- states in the figure -----------------------------------------------------------------------------

/**
 * A second panel of a drawing that shows another state: to the right of the panel, at its size, or below it
 * when there is no room to the right. It shows the next state of the list after the panel's that no panel of
 * this figure shows yet; when there is none, a new state that starts as what the panel shows. In a layout grid
 * the new panel takes the next empty cell. Null when the panel does not show a drawing of the project.
 */
export function withStatePanel(ws: SigCurveWorkspace, layoutId: string, panelId: string, newPanelId: string): { workspace: SigCurveWorkspace; stateId: string | undefined; madeState: boolean } | null {
  const layout = ws.layouts.find((l) => l.id === layoutId);
  const panel = layout?.panels.find((p) => p.id === panelId);
  const content = panel?.content;
  if (!layout || !panel || content?.kind !== 'illustration') return null;
  const d = findIllustration(ws, content.illustrationId);
  if (!d) return null;
  const list = statesOf(d);
  const known = (id: string | undefined): string | undefined => (list.some((s) => s.id === id) ? id : undefined);
  const at = list.findIndex((s) => s.id === known(content.stateId));
  const shown = new Set(layout.panels.flatMap((p) => (p.content?.kind === 'illustration' && p.content.illustrationId === d.id ? [known(p.content.stateId)] : [])));
  const free = list.slice(at + 1).find((s) => !shown.has(s.id));
  const made = free ? null : copyState(ws, d.id, list[at].id);
  const stateId = made ? made.stateId : free!.id;
  const from = made ? made.workspace : ws;
  const added: LayoutPanel = {
    id: newPanelId,
    plotId: '',
    content: { kind: 'illustration', illustrationId: d.id, ...(stateId ? { stateId } : {}) },
    xMm: panel.xMm,
    yMm: panel.yMm,
    widthMm: panel.widthMm,
    heightMm: panel.heightMm,
  };
  const placed = (l: LayoutSpec): LayoutSpec => {
    if (l.template) return addPanelToLayout(l, added).layout;
    const gap = l.gapMm ?? 4;
    const right = l.marginMm?.right ?? 4;
    const others = l.panels.filter((p) => isArrangeablePanel(p) && !p.unplaced);
    const clear = (x: number, y: number): boolean =>
      others.every((b) => x + added.widthMm <= b.xMm + 0.05 || b.xMm + b.widthMm <= x + 0.05 || y + added.heightMm <= b.yMm + 0.05 || b.yMm + b.heightMm <= y + 0.05);
    const beside: Point2 = [Math.round((panel.xMm + panel.widthMm + gap) * 10) / 10, panel.yMm];
    const below: Point2 = [panel.xMm, Math.round((panel.yMm + panel.heightMm + gap) * 10) / 10];
    const fitsBeside = beside[0] + added.widthMm <= l.widthMm - right + 0.05 && clear(beside[0], beside[1]);
    const spot = fitsBeside ? beside : clear(below[0], below[1]) ? below : null;
    if (spot) return pageHoldingPanel({ ...l, panels: [...l.panels, { ...added, xMm: spot[0], yMm: spot[1] }] }, added.id);
    // neither place is free: where there is room, and the page grows for it
    const { artboardHeightMm, ...rect } = findFreePanelRect(l, added.widthMm, added.heightMm);
    return { ...l, heightMm: artboardHeightMm, panels: [...l.panels, { ...added, ...rect }] };
  };
  return { workspace: { ...from, layouts: from.layouts.map((l) => (l.id === layoutId ? placed(l) : l)) }, stateId, madeState: made !== null };
}

// ---- the page ------------------------------------------------------------------------------------------

/**
 * The box on the page that holds everything a drawing draws: its parts with what reaches past them (the names of
 * ions and of sites, the ends of arrows, shadows and glows) and the ends of free leaders.
 */
export function inkBox(illustration: Illustration): { x0: number; y0: number; x1: number; y1: number } | null {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const take = (x: number, y: number): void => {
    b.x0 = Math.min(b.x0, x);
    b.y0 = Math.min(b.y0, y);
    b.x1 = Math.max(b.x1, x);
    b.y1 = Math.max(b.y1, y);
  };
  for (const p of illustration.parts) {
    const box = partInkBox(p);
    take(box.x0, box.y0);
    take(box.x1, box.y1);
    const end = !p.attach ? leaderEnd(p) : null;
    if (end) take(end[0], end[1]);
  }
  return Number.isFinite(b.x0) ? b : null;
}

/**
 * The page made to fit the parts with a margin around them. All parts move together, so nothing moves against
 * anything else. The same project for a drawing without parts. Only on the user's own word (Fit page to parts,
 * or a new drawing that begins with a diagram): the page of a drawing never changes by itself.
 */
export function fitPageToParts(ws: SigCurveWorkspace, illustrationId: string, marginMm = 1): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  const box = d && inkBox(d);
  if (!d || !box) return ws;
  const moved = moveParts(ws, illustrationId, d.parts.map((p) => p.id), round3(marginMm - box.x0), round3(marginMm - box.y0));
  return changeIllustration(moved, illustrationId, { widthMm: round3(box.x1 - box.x0 + 2 * marginMm), heightMm: round3(box.y1 - box.y0 + 2 * marginMm) });
}

/**
 * A diagram that is larger than its page, made to fit on it with a little room: narrower and lower as far as it
 * has to be (its names keep their size), and moved onto the page. The page stays as it is, so the figure does
 * not change under it. The same project for a part that fits already.
 */
export function fittedOnPage(ws: SigCurveWorkspace, illustrationId: string, partId: string, marginMm = 1): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  const part = d?.parts.find((p) => p.id === partId);
  if (!d || !part || part.type === 'molecule' || plainBox(part)) return ws;
  const [roomW, roomH] = [d.widthMm - 2 * marginMm, d.heightMm - 2 * marginMm];
  if (roomW < 5 || roomH < 5) return ws;
  // a part that lies on its side has its width along the height of the page
  const turn = (((part.place.turnDeg ?? 0) % 180) + 180) % 180;
  const upright = Math.abs(turn - 90) > 45;
  const b = partBox(part);
  const [w, h] = [b.x1 - b.x0, b.y1 - b.y0];
  const [mostW, mostH] = upright ? [roomW, roomH] : [roomH, roomW];
  // a little slack: a box that was made to fit comes out a hair off, and is not fitted a second time
  const sx = w > mostW + 0.05 ? factorForSize(part, mostW, w, 0) : 1;
  const sy = h > mostH + 0.05 ? factorForSize(part, mostH, h, 1) : 1;
  let next = Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6 ? resizePart(ws, illustrationId, partId, sx, sy) : ws;
  const now = findIllustration(next, illustrationId)!.parts.find((p) => p.id === partId)!;
  const on = partPageBox(now);
  const into = (lo: number, hi: number, most: number): number => (hi - lo > most - 2 * marginMm ? (most - hi - lo) / 2 : lo < marginMm ? marginMm - lo : hi > most - marginMm ? most - marginMm - hi : 0);
  const [dx, dy] = [into(on.x0, on.x1, d.widthMm), into(on.y0, on.y1, d.heightMm)];
  if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) next = changeDrawnPart(next, illustrationId, partId, { place: { ...now.place, xMm: round3(now.place.xMm + dx), yMm: round3(now.place.yMm + dy) } });
  return next;
}

/**
 * Parts that were just placed from the library and hang over an edge of the page: made smaller as one thing if
 * they are larger than the page (their names and lines keep their size), and moved onto it with a little room.
 * The page stays as it is, so the figure does not change under it. Parts that lie on the page are left alone,
 * and parts that would get too small to keep are left at their size, in the middle of the page.
 */
export function placedOnPage(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], marginMm = 1): SigCurveWorkspace {
  const d = findIllustration(ws, illustrationId);
  if (!d || !partIds.length) return ws;
  const boxOf = (w: SigCurveWorkspace): { x0: number; y0: number; x1: number; y1: number } | null => {
    const now = findIllustration(w, illustrationId);
    return now ? inkBox({ ...now, parts: now.parts.filter((p) => partIds.includes(p.id)) }) : null;
  };
  const first = boxOf(ws);
  if (!first) return ws;
  if (first.x0 >= -0.05 && first.y0 >= -0.05 && first.x1 <= d.widthMm + 0.05 && first.y1 <= d.heightMm + 0.05) return ws;
  const [roomW, roomH] = [d.widthMm - 2 * marginMm, d.heightMm - 2 * marginMm];
  let next = ws;
  // names and lines keep their size, so one pass can leave it a little too large: a few passes at most
  for (let pass = 0; pass < 4 && roomW >= 5 && roomH >= 5; pass++) {
    const b = boxOf(next)!;
    const factor = Math.min(roomW / (b.x1 - b.x0), roomH / (b.y1 - b.y0));
    if (!(factor < 1 - 1e-3)) break;
    try {
      next = scaleParts(next, illustrationId, partIds, factor, [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]);
    } catch {
      // something in it would get too small to keep: it stays at its size
      break;
    }
  }
  const on = boxOf(next)!;
  const into = (lo: number, hi: number, most: number): number => (hi - lo > most - 2 * marginMm ? (most - hi - lo) / 2 : lo < marginMm ? marginMm - lo : hi > most - marginMm ? most - marginMm - hi : 0);
  const [dx, dy] = [into(on.x0, on.x1, d.widthMm), into(on.y0, on.y1, d.heightMm)];
  return Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05 ? moveParts(next, illustrationId, partIds, round3(dx), round3(dy)) : next;
}

/**
 * A drawing that was just begun from a ready scene, put on the page the drawing had before: the scene is made
 * smaller if its own page is larger, and set in the middle, with what its states hold. The page stays as it
 * was, so the figure does not change under it.
 */
export function sceneOnPage(ws: SigCurveWorkspace, illustrationId: string, widthMm: number, heightMm: number): SigCurveWorkspace {
  const scene = findIllustration(ws, illustrationId);
  if (!scene || !scene.parts.length) return ws;
  if (Math.abs(scene.widthMm - widthMm) < 1e-6 && Math.abs(scene.heightMm - heightMm) < 1e-6) return ws;
  let next = ws;
  const factor = Math.min(1, widthMm / scene.widthMm, heightMm / scene.heightMm);
  if (factor < 1 - 1e-6) {
    try {
      // through the states, so that what each of them holds of its own is scaled with the page
      next = editInState(ws, illustrationId, undefined, (w) => scaleIllustration(w, illustrationId, factor));
    } catch {
      // something in it would get too small to keep: the scene stays at its size, in the middle of the page
    }
  }
  const d = findIllustration(next, illustrationId)!;
  const [dx, dy] = [round3((widthMm - d.widthMm) / 2), round3((heightMm - d.heightMm) / 2)];
  const all = d.parts.map((p) => p.id);
  return editInState(next, illustrationId, undefined, (w) => changeIllustration(moveParts(w, illustrationId, all, dx, dy), illustrationId, { widthMm, heightMm }));
}

/** Whether these parts reach over an edge of the page. */
export function overPage(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[]): boolean {
  const d = findIllustration(ws, illustrationId);
  const box = d && inkBox({ ...d, parts: d.parts.filter((p) => partIds.includes(p.id)) });
  return !!d && !!box && (box.x0 < -0.05 || box.y0 < -0.05 || box.x1 > d.widthMm + 0.05 || box.y1 > d.heightMm + 0.05);
}

/**
 * The page of a drawing never changes by itself, and the panel that shows it with it. After a change, the name
 * of a part that lay on the page and now reaches over its edge because it got larger (another conformation of a
 * molecule, a tail added by hand, more helices, a longer map), so that it can be told: the user resizes the part
 * or the page. Null when there is none, and when the page itself was changed in the same step.
 */
export function outgrewPage(was: Illustration | undefined, now: Illustration | undefined): string | null {
  if (!was || !now || was === now) return null;
  if (was.widthMm !== now.widthMm || was.heightMm !== now.heightMm) return null;
  const old = new Map(was.parts.map((p) => [p.id, p]));
  const on = (p: IllustrationPart): boolean => {
    const b = partPageBox(p);
    return b.x0 >= -0.05 && b.y0 >= -0.05 && b.x1 <= now.widthMm + 0.05 && b.y1 <= now.heightMm + 0.05;
  };
  const size = (p: IllustrationPart): [number, number] => {
    const b = partBox(p);
    return [b.x1 - b.x0, b.y1 - b.y0];
  };
  const found = now.parts.find((p) => {
    const before = old.get(p.id);
    if (!before || before === p || p.hidden || on(p) || !on(before)) return false;
    const [a, b] = [size(p), size(before)];
    return a[0] > b[0] + 1e-6 || a[1] > b[1] + 1e-6;
  });
  return found ? found.name?.trim() || 'A part' : null;
}

/**
 * The figure with a panel made large enough for its drawing, when the page of the drawing no longer fits in
 * it. A panel is never made smaller, and a panel in a layout grid keeps its cell.
 */
export function panelGrownForDrawing(layout: LayoutSpec, panelId: string, page: { widthMm: number; heightMm: number }): LayoutSpec {
  const panel = layout.panels.find((p) => p.id === panelId);
  if (!panel || panel.unplaced || layout.template) return layout;
  const room = figurePanelContentRect(layout, panel);
  if (room.w + 1e-6 >= page.widthMm && room.h + 1e-6 >= page.heightMm) return layout;
  const needed = illustrationPanelSize(layout, page, panel.title);
  const [w, h] = [Math.max(panel.widthMm, needed.widthMm), Math.max(panel.heightMm, needed.heightMm)];
  if (w === panel.widthMm && h === panel.heightMm) return layout;
  // a panel that got wider stays on the page when it can
  const x = Math.max(0, Math.min(panel.xMm, layout.widthMm - w));
  return pageHoldingPanel({ ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, xMm: Math.round(x * 10) / 10, widthMm: w, heightMm: h } : p)) }, panelId);
}

// ---- the layers the page is drawn in ------------------------------------------------------------------------

/**
 * One layer of the page. The picture of a molecule is a layer of its own: its drawing can be large, so it is
 * written once and only moved afterward. Everything else is drawn anew each time.
 */
export type SheetLayer = { kind: 'picture'; key: string; partId: string; node: SceneVectorNode } | { kind: 'drawn'; key: string; nodes: SceneNode[] };

export function sheetLayers(doc: SceneDocument): SheetLayer[] {
  const out: SheetLayer[] = [];
  for (const layer of doc.layers) {
    let run: SceneNode[] | null = null;
    let runs = 0;
    for (const node of layer.nodes) {
      if (node.kind === 'vector') {
        run = null;
        out.push({ kind: 'picture', key: node.id ?? `${layer.id}-picture-${out.length}`, partId: node.dataAttr?.partId ?? '', node });
        continue;
      }
      if (!run) {
        run = [];
        out.push({ kind: 'drawn', key: `${layer.id}-${runs++}`, nodes: run });
      }
      run.push(node);
    }
  }
  return out;
}
