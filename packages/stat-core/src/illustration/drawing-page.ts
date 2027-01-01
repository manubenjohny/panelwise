/**
 * The page of an illustration: adding, changing, ordering, copying, aligning, resizing and attaching its parts.
 * Like `project.ts`, every function takes a project and returns a new one; errors are sentences for the user.
 *
 *     const made = addDrawnPart(ws, illustrationId, defaultPart('label', [20, 12]));
 *     ws = changeDrawnPart(made.workspace, illustrationId, made.partId, { params: { text: 'Pore' } });
 *     const target = snapAt(ws, findIllustration(ws, illustrationId)!, [31, 40], { except: [made.partId] });
 *     if (target) ws = attachPart(ws, illustrationId, made.partId, target);
 *
 * A part that was changed by hand stays attached to its host at its new distance; what rides on it follows.
 */

import { ORGANELLE_DEFAULTS, STRAND_DEFAULTS } from './biology.js';
import { PROTEIN_DEFAULTS, PROTEIN_KINDS, proteinBand } from './proteins.js';
import { PTM_DEFAULTS, ptmName } from './ptm.js';
import { defaultDomainMap } from './domain-map.js';
import { defaultTimeline } from './timeline.js';
import { TOPOLOGY_STARTS, topologyFromNumbers } from './topology.js';
import type { ArrowPart, DrawnPart, Illustration, IllustrationLook, IllustrationPart, MoleculePart, MoleculePartParams, PartAttachment, PartPathCommand, PartPlace, PartPoint, PartStyle } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import type { Turn } from '../structure/geometry.js';
import { turnView } from '../structure/view.js';
import { withContentAssets } from './content-assets.js';
import { anchorPlace, settleAttachments, suggestedMembraneBand, wouldCircle, type PartAnchor } from './attach.js';
import { drawnFrom, storeMoleculeDrawing, type MoleculeDrawing } from './molecule.js';
import { nearestOnLine, pageToPart, partLine, partPageBox, partPoints, partToPage, withPartPoints, type Point } from './part-geometry.js';
import { partTextProblem, unsavableDrawing } from './checks.js';
import { copyParts, pasteParts } from './clipboard.js';
import { readyShapePart, shapeThrough } from './ready-shapes.js';
import { changeIllustration, changeMolecule, conformationModels, illustrationOf, isMolecule, moleculeStructure, partOf, withChangedPart, withIllustration } from './project.js';

type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
/** A drawn part before it is in a drawing: without its id, and with a name only when one is wanted. */
export type NewDrawnPart = OmitEach<DrawnPart, 'id' | 'name'> & { name?: string };

/** What can be put on the page from the tool bar. */
export type PartTool = 'rect' | 'ellipse' | 'line' | 'curve' | 'arrow' | 'reaction' | 'inhibit' | 'connector' | 'label' | 'ion' | 'ions' | 'membrane' | 'cell' | 'vesicle' | 'marker' | 'topology' | 'domains' | 'timeline' | 'strand' | 'organelle' | 'protein' | 'ptm' | 'shape' | 'freeform' | 'scribble';
const TOOL_NAMES: Record<PartTool, string> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  curve: 'Curve',
  arrow: 'Arrow',
  reaction: 'Reaction arrow',
  inhibit: 'Blocking line',
  connector: 'Connector',
  label: 'Label',
  ion: 'Ion',
  ions: 'Ions',
  membrane: 'Membrane',
  cell: 'Cell',
  vesicle: 'Vesicle',
  marker: 'Marker',
  topology: 'Topology',
  domains: 'Domain map',
  timeline: 'Timeline',
  strand: 'DNA',
  organelle: 'Nucleus',
  protein: 'Seven-helix receptor',
  ptm: 'Phosphate',
  shape: 'Shape',
  freeform: 'Freeform shape',
  scribble: 'Freehand line',
};

/** The arrows that are drawn most often, by what is at their ends and whether they are two. */
export type ArrowKind = 'arrow' | 'both' | 'half' | 'equilibrium' | 'reversible' | 'blocks';
export const ARROW_KINDS: ReadonlyArray<{ id: ArrowKind; name: string; params: Pick<ArrowPart['params'], 'head' | 'tail' | 'pair'> }> = [
  { id: 'arrow', name: 'Arrow', params: { head: 'arrow' } },
  { id: 'both', name: 'Arrow at both ends', params: { head: 'arrow', tail: 'arrow' } },
  { id: 'half', name: 'Half arrow', params: { head: 'half-left' } },
  { id: 'equilibrium', name: 'Equilibrium: two half arrows', params: { head: 'half-left', pair: true } },
  { id: 'reversible', name: 'Reversible: two arrows', params: { head: 'arrow', pair: true } },
  { id: 'blocks', name: 'Blocking line', params: { head: 'bar' } },
];
/** Which of them an arrow is, or null for another combination of ends. */
export const arrowKindOf = (p: ArrowPart['params']): ArrowKind | null =>
  ARROW_KINDS.find((k) => k.params.head === p.head && (k.params.pair === true) === (p.pair === true) && (p.pair === true || (k.params.tail ?? 'none') === (p.tail ?? 'none')))?.id ?? null;

/**
 * A new part of a usual size with its middle at a point of the page. `to` is the far end of a line, an arrow,
 * a curve or a sheet of membrane that was drawn by dragging: the part then runs from `at` to `to`. For a
 * rectangle or an ellipse it is the far corner of the box that was dragged, which the part then fills.
 */
export function defaultPart(tool: PartTool, at: Readonly<Point>, to?: Readonly<Point>): NewDrawnPart {
  const place: PartPlace = { xMm: round3(at[0]), yMm: round3(at[1]) };
  const name = TOOL_NAMES[tool];
  const span = (half: number): PartPoint[] => {
    if (!to) return [[-half, 0], [half, 0]];
    const [dx, dy] = [(to[0] - at[0]) / 2, (to[1] - at[1]) / 2];
    return [[round3(-dx), round3(-dy)], [round3(dx), round3(dy)]];
  };
  const middle: PartPlace = to ? { xMm: round3((at[0] + to[0]) / 2), yMm: round3((at[1] + to[1]) / 2) } : place;
  const boxed = (): { widthMm: number; heightMm: number } => ({ widthMm: round3(Math.max(0.5, Math.abs(to![0] - at[0]))), heightMm: round3(Math.max(0.5, Math.abs(to![1] - at[1]))) });
  switch (tool) {
    case 'rect':
      return to ? { type: 'shape', name, place: middle, params: { shape: 'rect', ...boxed() } } : { type: 'shape', name, place, params: { shape: 'rect', widthMm: 16, heightMm: 10 } };
    case 'ellipse':
      return to ? { type: 'shape', name, place: middle, params: { shape: 'ellipse', ...boxed() } } : { type: 'shape', name, place, params: { shape: 'ellipse', widthMm: 14, heightMm: 10 } };
    case 'line':
      return { type: 'shape', name, place: middle, params: { shape: 'line', points: span(8) } };
    case 'curve': {
      if (!to) return { type: 'shape', name, place, params: { shape: 'curve', points: [[-10, 3], [-3, -3], [4, 3], [10, -2]] } };
      // a shallow bow from the start to the end, with a point in the middle to pull at
      const [a, b] = span(0);
      return { type: 'shape', name, place: middle, params: { shape: 'curve', points: [a, [round3(-b[1] * 0.2), round3(b[0] * 0.2)], b] } };
    }
    case 'arrow':
      return { type: 'arrow', name, place: middle, params: { points: span(8), head: 'arrow' } };
    case 'reaction':
      return { type: 'arrow', name, place: middle, params: { points: span(8), ...ARROW_KINDS.find((k) => k.id === 'equilibrium')!.params } };
    case 'inhibit':
      return { type: 'arrow', name, place: middle, params: { points: span(8), head: 'bar' } };
    case 'connector':
      // an arrow that finds its way around what lies between its ends
      return { type: 'arrow', name, place: middle, params: { points: span(8), head: 'arrow', route: 'elbow' } };
    case 'label':
      return { type: 'label', name, place, params: { text: 'Label' } };
    case 'ion':
      return { type: 'ion', name, place, params: { radiusMm: 1, color: '#4f9d74' } };
    case 'ions':
      return { type: 'ion', name, place, params: { radiusMm: 0.6, color: '#e07b39', count: 12, spreadMm: [14, 10], seed: 1 } };
    case 'membrane': {
      const [a, b] = span(25);
      return { type: 'membrane', name, place: middle, params: { form: 'sheet', points: [a, [0, 0], b], thicknessMm: 4, draw: 'lipids' } };
    }
    case 'cell':
      return { type: 'membrane', name, place, params: { form: 'cell', widthMm: 50, heightMm: 34, thicknessMm: 1.6, draw: 'band' } };
    case 'vesicle':
      return { type: 'membrane', name, place, params: { form: 'vesicle', widthMm: 12, heightMm: 12, thicknessMm: 3, draw: 'lipids' } };
    case 'marker':
      return { type: 'marker', name, place, params: { mark: 'dot', sizeMm: 1.6, color: '#d1495b' } };
    case 'topology':
      return { type: 'topology', name, place, params: topologyFromNumbers(TOPOLOGY_STARTS[0]!.numbers) };
    case 'domains':
      return { type: 'domains', name, place, params: defaultDomainMap() };
    case 'timeline':
      return { type: 'timeline', name, place, params: defaultTimeline() };
    case 'strand':
      return { type: 'strand', name, place: middle, params: { kind: 'dna', points: span(15), widthMm: STRAND_DEFAULTS.dna.widthMm } };
    case 'organelle':
      return { type: 'organelle', name, place, params: { kind: 'nucleus', widthMm: ORGANELLE_DEFAULTS.nucleus.widthMm, heightMm: ORGANELLE_DEFAULTS.nucleus.heightMm } };
    case 'protein':
      // a receptor that is new has the pocket where its ligand binds
      return { type: 'protein', name, place, params: { kind: 'gpcr', widthMm: PROTEIN_DEFAULTS.gpcr.widthMm, heightMm: PROTEIN_DEFAULTS.gpcr.heightMm, pocket: true } };
    case 'ptm':
      return { type: 'ptm', name, place, params: { kind: 'phosphate', sizeMm: PTM_DEFAULTS.phosphate.sizeMm } };
    case 'shape':
      // the ready shape that was chosen goes through `readyShapePart`; without a choice, a triangle
      return readyShapePart('triangle', [at[0], at[1]], to ? [to[0], to[1]] : undefined);
    case 'freeform':
      // drawn point by point on the page; as it is when nothing was drawn
      return shapeThrough([[at[0] - 6, at[1] + 4], [at[0], at[1] - 5], [at[0] + 6, at[1] + 4]], { closed: true });
    case 'scribble':
      return shapeThrough([[at[0] - 8, at[1]], [at[0] - 3, at[1] - 3], [at[0] + 3, at[1] + 3], [at[0] + 8, at[1]]], { smooth: true });
  }
}

/** Puts a drawn part on top of the drawing. */
export function addDrawnPart(ws: SigCurveWorkspace, illustrationId: string, part: NewDrawnPart): { workspace: SigCurveWorkspace; partId: string } {
  const d = illustrationOf(ws, illustrationId);
  const partId = `part-${d.nextPart}`;
  const kind = part.type === 'shape' ? (part.params.shape === 'path' ? 'Shape' : TOOL_NAMES[part.params.shape]) : part.type === 'membrane' ? TOOL_NAMES[part.params.form === 'sheet' ? 'membrane' : part.params.form] : part.type === 'artwork' ? 'Artwork' : part.type === 'protein' ? PROTEIN_KINDS.find((k) => k.id === part.params.kind)!.name : part.type === 'ptm' ? ptmName(part.params) : TOOL_NAMES[part.type];
  const made = { ...part, id: partId, name: part.name?.trim() || kind } as DrawnPart;
  return { workspace: withIllustration(ws, { ...d, nextPart: d.nextPart + 1, parts: [...d.parts, made] }), partId };
}

export interface DrawnPartChange {
  name?: string;
  place?: PartPlace;
  hidden?: boolean;
  /** Settings to change; one set to `undefined` is taken away. */
  style?: Partial<PartStyle>;
  /** Settings of its kind to change; one set to `undefined` is taken away. */
  params?: Record<string, unknown>;
  /** For a line, a curve, an arrow or a sheet of membrane: its points on the page, mm. */
  pagePoints?: readonly Readonly<Point>[];
}
const without = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** Changes a part of any kind: name, place, look, and for a drawn part its own settings and points. */
/**
 * A protein shape that sits in a membrane, after a change of its size, kind or form: where the membrane crosses
 * it depends on its height, so the shape is moved until that place is where it was. A protein that was put a
 * little above or below the membrane by hand stays that far from it. A kind that does not live in a membrane
 * stays where it is.
 */
function keptSeated(ws: SigCurveWorkspace, illustrationId: string, was: IllustrationPart, next: IllustrationPart): IllustrationPart {
  if (was.type !== 'protein' || next.type !== 'protein' || !was.attach) return next;
  const now = proteinBand(next.params);
  const before = proteinBand(was.params) ?? 0;
  if (now === null || now === before) return next;
  if (illustrationOf(ws, illustrationId).parts.find((p) => p.id === was.attach?.to)?.type !== 'membrane') return next;
  const [held, moved] = [partToPage(was.place, [0, before]), partToPage(next.place, [0, now])];
  // a resize by a handle gives the shape a new place: what that moved is kept, the rest is put back
  const [dx, dy] = [next.place.xMm - was.place.xMm, next.place.yMm - was.place.yMm];
  const along = partToPage({ ...next.place, xMm: 0, yMm: 0 }, [0, 1]);
  const slid = dx * -along[1] + dy * along[0];
  const target: Point = [held[0] - along[1] * slid, held[1] + along[0] * slid];
  return { ...next, place: { ...next.place, xMm: round3(next.place.xMm + target[0] - moved[0]), yMm: round3(next.place.yMm + target[1] - moved[1]) } } as IllustrationPart;
}

export function changeDrawnPart(ws: SigCurveWorkspace, illustrationId: string, partId: string, change: DrawnPartChange): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  let next: IllustrationPart = {
    ...part,
    ...(change.name !== undefined ? { name: change.name } : {}),
    ...(change.place ? { place: change.place } : {}),
    ...(change.hidden !== undefined ? { hidden: change.hidden } : {}),
  } as IllustrationPart;
  if (change.style) {
    const style = without({ ...part.style, ...change.style });
    const { style: _old, ...rest } = next;
    next = (Object.keys(style).length ? { ...rest, style } : rest) as IllustrationPart;
  }
  if (change.params || change.pagePoints) {
    if (next.type === 'molecule') throw new Error('The settings of a molecule are changed in its own window');
    if (change.params) next = { ...next, params: without({ ...next.params, ...change.params }) } as DrawnPart;
    if (change.pagePoints) {
      if (partPoints(next) === null) throw new Error('This part has no points to move');
      if (change.pagePoints.length < 2) throw new Error('A line needs two points');
      // the points are laid out afresh about their middle, upright
      const { turnDeg: _turn, flipped: _flip, ...flat } = next.place;
      // the handles of its points turn with the line
      const was = next.place;
      const turned = (v: PartPoint | undefined): PartPoint | undefined => {
        if (!v) return undefined;
        const [a, b] = [partToPage({ ...was, xMm: 0, yMm: 0 }, [0, 0]), partToPage({ ...was, xMm: 0, yMm: 0 }, v)];
        return [round3(b[0] - a[0]), round3(b[1] - a[1])];
      };
      if (next.type === 'shape' && next.params.shape === 'line' && next.params.handles) {
        next = { ...next, params: { ...next.params, handles: next.params.handles.map((h) => h && without({ in: turned(h.in), out: turned(h.out) })) } };
      }
      next = withPartPoints({ ...(next as DrawnPart), place: { ...flat, xMm: 0, yMm: 0 } }, change.pagePoints);
      next = { ...next, params: without(next.params as object) } as IllustrationPart;
    }
    // a text that a saved project cannot hold is not taken: it would be lost when the project is opened again
    const long = partTextProblem(next);
    if (long && !partTextProblem(part)) throw new Error(long);
    if (!change.place) next = keptSeated(ws, illustrationId, part, next);
  }
  return withChangedPart(ws, illustrationId, next);
}

export type OrderTo = 'front' | 'back' | 'forward' | 'backward';
/**
 * Moves parts in the order of the drawing: one step, or all the way. Several parts keep the order they have
 * among themselves; one that is at the edge already, or is stopped by one that is, stays where it is.
 */
export function orderParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], to: OrderTo): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const asked = new Set(partIds);
  if ([...asked].some((id) => !d.parts.some((p) => p.id === id))) throw new Error('This part is not in the illustration');
  let parts = [...d.parts];
  const [moved, rest] = [parts.filter((p) => asked.has(p.id)), parts.filter((p) => !asked.has(p.id))];
  if (to === 'front') parts = [...rest, ...moved];
  else if (to === 'back') parts = [...moved, ...rest];
  else {
    // from the edge they go to: each takes the place of the next part that is not moved itself
    const step = to === 'forward' ? 1 : -1;
    for (let i = to === 'forward' ? parts.length - 2 : 1; i >= 0 && i < parts.length; i -= step) {
      if (asked.has(parts[i].id) && !asked.has(parts[i + step].id)) [parts[i], parts[i + step]] = [parts[i + step], parts[i]];
    }
  }
  return parts.every((p, i) => p === d.parts[i]) ? ws : withIllustration(ws, { ...d, parts });
}
/** As `orderParts`, for one part. */
export function orderPart(ws: SigCurveWorkspace, illustrationId: string, partId: string, to: OrderTo): SigCurveWorkspace {
  return orderParts(ws, illustrationId, [partId], to);
}

const same = (a: number, b: number): boolean => Math.abs(a - b) < 5e-4;
/**
 * Moves parts, each by its own distance from where it is now, as one change. A part that rides on another one
 * of them is not moved twice: it ends where its own distance says, whatever carried it on the way. A part that
 * rides on something else stays attached to it, at its new distance.
 */
export function movePartsBy(ws: SigCurveWorkspace, illustrationId: string, moves: ReadonlyMap<string, Readonly<Point>>): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const byId = new Map(d.parts.map((p) => [p.id, p]));
  const hostsOf = (p: IllustrationPart): string[] => [p.attach?.to, p.type === 'arrow' ? p.attachEnd?.to : undefined].filter((id): id is string => id !== undefined);
  const depth = (id: string, seen = 0): number => {
    const p = byId.get(id);
    if (!p || seen > d.parts.length) return 0;
    return hostsOf(p).reduce((most, host) => Math.max(most, 1 + depth(host, seen + 1)), 0);
  };
  // hosts first, so that what rides on them is where they brought it when its own turn comes
  const order = d.parts.filter((p) => moves.has(p.id)).sort((a, b) => depth(a.id) - depth(b.id));
  let next = ws;
  for (const was of order) {
    const [dx, dy] = moves.get(was.id)!;
    const now = partOf(next, illustrationId, was.id);
    const pagePoints = (p: IllustrationPart): Point[] => (partPoints(p) ?? []).map((q) => partToPage(p.place, q));
    const points = was.type === 'arrow' && (was.attach || was.attachEnd) ? pagePoints(was) : [];
    if (points.length) {
      const asked = points.map(([x, y]): Point => [round3(x + dx), round3(y + dy)]);
      const have = pagePoints(now);
      if (have.length === asked.length && have.every((p, i) => same(p[0], asked[i][0]) && same(p[1], asked[i][1]))) continue;
      next = changeDrawnPart(next, illustrationId, was.id, { pagePoints: asked });
      continue;
    }
    const [x, y] = [round3(was.place.xMm + dx), round3(was.place.yMm + dy)];
    if (same(now.place.xMm, x) && same(now.place.yMm, y)) continue;
    next = changeDrawnPart(next, illustrationId, was.id, { place: { ...now.place, xMm: x, yMm: y } });
  }
  return next;
}
/** The chosen parts without the marks that stand on one of them: a modification goes where its part goes. */
export const withoutOwnMarks = (parts: readonly IllustrationPart[]): IllustrationPart[] => parts.filter((p) => !(p.type === 'ptm' && p.attach && parts.some((h) => h.id === p.attach!.to)));

/**
 * Copies of parts, a little to the right and down, on top, in the order of the drawing. The modifications of a
 * part are copied with it, each on the copy where it was on the part; one that was chosen together with its part
 * is therefore copied once, not twice. A copy stays attached where the part it was attached to is copied too (a
 * protein with its membrane, a label with its molecule); any other copy is not attached to anything. The copies of
 * two or more parts of a group are a group of their own; no copy is locked.
 * `partIds`: the copies of the parts that were asked for, in the order of the drawing.
 */
export function duplicateParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], by: Readonly<Point> = [3, 3]): { workspace: SigCurveWorkspace; partIds: string[] } {
  const made = pasteParts(ws, illustrationId, copyParts(ws, illustrationId, partIds), { by });
  return { workspace: made.workspace, partIds: made.partIds };
}

/** A second part like this one, a little to the right and down, on top, with its modifications. It is not attached to anything. */
export function duplicatePart(ws: SigCurveWorkspace, illustrationId: string, partId: string, by: Readonly<Point> = [3, 3]): { workspace: SigCurveWorkspace; partId: string } {
  const made = duplicateParts(ws, illustrationId, [partId], by);
  return { workspace: made.workspace, partId: made.partIds[0] };
}

/** The other sides a molecule can be shown from. */
export type MoleculeSide = 'above' | 'below' | 'left' | 'right' | 'behind';
export const MOLECULE_SIDES: ReadonlyArray<{ id: MoleculeSide; name: string }> = [
  { id: 'above', name: 'From above' },
  { id: 'below', name: 'From below' },
  { id: 'left', name: 'From the left' },
  { id: 'right', name: 'From the right' },
  { id: 'behind', name: 'From behind' },
];
/** In the eye's frame (x to the right, y up, z toward the viewer): the turn that brings that side to the front. */
const SIDE_TURNS: Record<MoleculeSide, Turn> = {
  above: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  below: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  right: [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
  left: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]],
  behind: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
};
/**
 * The settings of a second picture of a molecule, seen from another side: everything as it is, turned by a
 * quarter (from behind: a half), at the same scale. A window that was cut belongs to the first view and is left out.
 */
export function otherViewParams(part: Pick<MoleculePart, 'params' | 'drawing'>, side: MoleculeSide): MoleculePartParams {
  const { cut: _cut, placed: _placed, ...rest } = part.params;
  const scale = part.drawing.frame?.scale;
  return { ...rest, view: turnView(part.params.view, SIDE_TURNS[side]), ...(scale ? { size: { mmPerAngstrom: scale } } : {}) };
}
export interface OtherViewOptions {
  /** The picture, when it was drawn already from `otherViewParams`. */
  drawn?: MoleculeDrawing;
  /** Between the two pictures, mm. */
  gapMm?: number;
  /** Set to false for no arrow with "90°" between the two. */
  mark?: boolean;
}
/**
 * Puts a second picture of a molecule to the right of the first: the same molecule from another side, at the
 * same scale, with a bent arrow and "90°" (or "180°") between them. The second is a molecule of its own: what
 * is changed in one later is not changed in the other.
 */
export function addMoleculeView(ws: SigCurveWorkspace, illustrationId: string, partId: string, side: MoleculeSide, options: OtherViewOptions = {}): { workspace: SigCurveWorkspace; partId: string; markIds: string[] } {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('Only a molecule can be shown from another side');
  const params = otherViewParams(part, side);
  const name = `${part.name} (${MOLECULE_SIDES.find((s) => s.id === side)!.name.toLowerCase()})`;
  const made = storeMoleculeDrawing(name, drawnFrom(moleculeStructure(ws, part), params, options.drawn, conformationModels(ws, params)));
  const gap = options.gapMm ?? 10;
  const id = `part-${d.nextPart}`;
  const edge = part.place.xMm + part.drawing.widthMm / 2;
  const copy: MoleculePart = {
    type: 'molecule',
    id,
    name,
    place: { xMm: round3(edge + gap + made.drawing.widthMm / 2), yMm: part.place.yMm },
    params,
    drawing: made.drawing,
    source: part.source,
    ...(part.style ? { style: { ...part.style } } : {}),
  };
  let next = withIllustration(withContentAssets(ws, [made.asset]), { ...d, nextPart: d.nextPart + 1, parts: [...d.parts, copy] });
  const markIds: string[] = [];
  if (options.mark !== false) {
    const at: PartPlace = { xMm: round3(edge + gap / 2), yMm: part.place.yMm };
    const reach = round3(Math.min(2.8, gap / 2 - 1.2));
    const arrow = addDrawnPart(next, illustrationId, { type: 'arrow', name: 'Turn', place: at, params: { points: [[-reach, 0.9], [0, -0.7], [reach, 0.9]], curved: true, head: 'arrow' } });
    const label = addDrawnPart(arrow.workspace, illustrationId, { type: 'label', name: 'Turn', place: { xMm: at.xMm, yMm: round3(at.yMm - 2.9) }, params: { text: side === 'behind' ? '180°' : '90°' } });
    next = label.workspace;
    markIds.push(arrow.partId, label.partId);
  }
  return { workspace: next, partId: id, markIds };
}

export type AlignHow = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type DistributeHow = 'across' | 'down';
type Box4 = { x0: number; y0: number; x1: number; y1: number };
/** How far each box has to move to line up by an edge or the middle of `frame`, or of the box around them all. */
export function alignMoves(boxes: readonly Box4[], how: AlignHow, page: { widthMm: number; heightMm: number }): Point[] {
  const frame = boxes.length > 1 ? { x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)), x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)) } : { x0: 0, y0: 0, x1: page.widthMm, y1: page.heightMm };
  return boxes.map((b) => [
    how === 'left' ? frame.x0 - b.x0 : how === 'right' ? frame.x1 - b.x1 : how === 'center' ? (frame.x0 + frame.x1 - b.x0 - b.x1) / 2 : 0,
    how === 'top' ? frame.y0 - b.y0 : how === 'bottom' ? frame.y1 - b.y1 : how === 'middle' ? (frame.y0 + frame.y1 - b.y0 - b.y1) / 2 : 0,
  ]);
}
/** How far each box has to move for equal gaps, the two at the ends staying where they are. */
export function distributeMoves(boxes: readonly Box4[], how: DistributeHow): Point[] {
  const [lo, hi] = how === 'across' ? (['x0', 'x1'] as const) : (['y0', 'y1'] as const);
  const inOrder = boxes.map((box, i) => ({ box, i })).sort((a, b) => a.box[lo] + a.box[hi] - (b.box[lo] + b.box[hi]));
  const [first, last] = [inOrder[0]!.box, inOrder[inOrder.length - 1]!.box];
  const taken = inOrder.reduce((sum, p) => sum + (p.box[hi] - p.box[lo]), 0);
  const gap = (Math.max(last[hi], first[hi]) - first[lo] - taken) / (inOrder.length - 1);
  const moves: Point[] = boxes.map(() => [0, 0]);
  let at = first[lo];
  for (const { box, i } of inOrder) {
    moves[i] = how === 'across' ? [at - box[lo], 0] : [0, at - box[lo]];
    at += box[hi] - box[lo] + gap;
  }
  return moves;
}
const moved = (ids: readonly string[], by: readonly Point[]): Map<string, Point> => new Map(ids.map((id, i) => [id, by[i]!]));

/** Lines parts up by an edge or the middle of the box around them all. With one part: on the page. */
export function alignParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], how: AlignHow): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const chosen = withoutOwnMarks(d.parts.filter((p) => partIds.includes(p.id)));
  if (!chosen.length) return ws;
  return movePartsBy(ws, illustrationId, moved(chosen.map((p) => p.id), alignMoves(chosen.map((p) => partPageBox(p)), how, d)));
}

/**
 * Spreads three or more parts evenly, across the page or down it: the gaps between one part and the next become
 * equal. The two parts at the ends stay where they are; the others move between them, in the order they had.
 */
export function distributeParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], how: DistributeHow): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const chosen = withoutOwnMarks(d.parts.filter((p) => partIds.includes(p.id)));
  if (chosen.length < 3) return ws;
  return movePartsBy(ws, illustrationId, moved(chosen.map((p) => p.id), distributeMoves(chosen.map((p) => partPageBox(p)), how)));
}

const scaledPoints = (points: readonly Readonly<PartPoint>[], sx: number, sy: number): PartPoint[] => points.map(([x, y]) => [round3(x * sx), round3(y * sy)]);
/** The settings of a drawn part made wider by `sx` and higher by `sy`. Text and line weights stay as they are. */
export function scaledParams(part: DrawnPart, sx: number, sy: number, thickness: number): DrawnPart['params'] {
  const both = Math.sqrt(Math.abs(sx * sy));
  switch (part.type) {
    case 'shape': {
      const p = part.params;
      if (p.shape === 'rect') return { ...p, widthMm: round3(p.widthMm * Math.abs(sx)), heightMm: round3(p.heightMm * Math.abs(sy)), ...(p.cornerMm ? { cornerMm: round3(p.cornerMm * Math.min(Math.abs(sx), Math.abs(sy))) } : {}) };
      if (p.shape === 'ellipse') return { ...p, widthMm: round3(p.widthMm * Math.abs(sx)), heightMm: round3(p.heightMm * Math.abs(sy)) };
      // rounded corners stay round: they go by the smaller of the two factors, as those of a rectangle do
      const narrower = Math.min(Math.abs(sx), Math.abs(sy));
      if (p.shape === 'path') {
        const at = (x: number, y: number): [number, number] => [round3(x * sx), round3(y * sy)];
        return {
          ...p,
          commands: p.commands.map((c): PartPathCommand => {
            if (c.op === 'Z') return c;
            const [x, y] = at(c.x, c.y);
            const r = c.r ? { r: round3(c.r * narrower) } : {};
            if (c.op === 'C') return { op: 'C', x1: at(c.x1, c.y1)[0], y1: at(c.x1, c.y1)[1], x2: at(c.x2, c.y2)[0], y2: at(c.x2, c.y2)[1], x, y, ...r };
            if (c.op === 'Q') return { op: 'Q', x1: at(c.x1, c.y1)[0], y1: at(c.x1, c.y1)[1], x, y, ...r };
            return { op: c.op, x, y, ...r };
          }),
        };
      }
      const points = scaledPoints(p.points, sx, sy);
      if (p.shape === 'curve') return { ...p, points };
      const scaledHandle = (h: PartPoint | undefined): PartPoint | undefined => h && scaledPoints([h], sx, sy)[0];
      return {
        ...p,
        points,
        ...(p.handles ? { handles: p.handles.map((h) => h && without({ in: scaledHandle(h.in), out: scaledHandle(h.out) })) } : {}),
        ...(p.roundMm ? { roundMm: p.roundMm.map((r) => round3(r * narrower)) } : {}),
      };
    }
    case 'arrow':
      return { ...part.params, points: scaledPoints(part.params.points, sx, sy) };
    case 'label':
      return part.params.leaderTo ? { ...part.params, leaderTo: scaledPoints([part.params.leaderTo], sx, sy)[0] } : part.params;
    case 'ion': {
      // a cloud gets a wider or higher area and keeps the size of its ions; one ion gets bigger
      const p = part.params;
      if ((p.count ?? 1) > 1) return { ...p, radiusMm: round3(p.radiusMm * thickness), spreadMm: [round3((p.spreadMm?.[0] ?? 10) * Math.abs(sx)), round3((p.spreadMm?.[1] ?? 10) * Math.abs(sy))] };
      return { ...p, radiusMm: round3(p.radiusMm * both) };
    }
    case 'marker':
      return { ...part.params, sizeMm: round3(part.params.sizeMm * both) };
    case 'artwork': {
      // it keeps its shape: a side handle sets the size by that side, a corner by both
      const p = part.params;
      const k = Math.abs(Math.abs(sy) - 1) < 1e-9 ? Math.abs(sx) : Math.abs(Math.abs(sx) - 1) < 1e-9 ? Math.abs(sy) : both;
      return { ...p, widthMm: round3(p.widthMm * k) };
    }
    case 'strand': {
      const p = part.params;
      return { ...p, points: scaledPoints(p.points, sx, sy), widthMm: round3(p.widthMm * thickness), ...(p.pitchMm ? { pitchMm: round3(p.pitchMm * thickness) } : {}) };
    }
    case 'organelle':
    case 'protein':
      return { ...part.params, widthMm: round3(part.params.widthMm * Math.abs(sx)), heightMm: round3(part.params.heightMm * Math.abs(sy)) };
    case 'ptm':
      return { ...part.params, sizeMm: round3(part.params.sizeMm * both) };
    case 'domains':
      // the bar gets longer and its domains higher; names and numbers keep their size
      return { ...part.params, widthMm: round3(part.params.widthMm * Math.abs(sx)), heightMm: round3(part.params.heightMm * Math.abs(sy)) };
    case 'timeline':
      // the axis gets longer and the rows higher; what is written keeps its size
      return { ...part.params, widthMm: round3(part.params.widthMm * Math.abs(sx)), rowMm: round3(part.params.rowMm * Math.abs(sy)) };
    case 'topology': {
      // helices and gaps get wider, helices, loops and the membrane higher; names keep their size
      const p = part.params;
      const [w, h] = [Math.abs(sx), Math.abs(sy)];
      const link = <T extends { sizeMm?: number }>(l: T): T => (l.sizeMm !== undefined ? { ...l, sizeMm: round3(l.sizeMm * h) } : l);
      return {
        ...p,
        helixWidthMm: round3(p.helixWidthMm * w),
        gapMm: round3(p.gapMm * w),
        repeatGapMm: round3(p.repeatGapMm * w),
        helixHeightMm: round3(p.helixHeightMm * h),
        ...(p.membrane ? { membrane: { ...p.membrane, thicknessMm: round3(p.membrane.thicknessMm * h) } } : {}),
        ...(p.nTail ? { nTail: link(p.nTail) } : {}),
        elements: p.elements.map((e) => (e.after ? { ...e, after: link(e.after) } : e)),
      };
    }
    case 'membrane': {
      const p = part.params;
      return {
        ...p,
        ...(p.points ? { points: scaledPoints(p.points, sx, sy) } : {}),
        ...(p.widthMm ? { widthMm: round3(p.widthMm * Math.abs(sx)) } : {}),
        ...(p.heightMm ? { heightMm: round3(p.heightMm * Math.abs(sy)) } : {}),
        thicknessMm: round3(p.thicknessMm * thickness),
      };
    }
  }
}

/**
 * Makes a part wider by `sx` and higher by `sy`, about its place or with a new place. Lines keep their weight
 * and text its size. A molecule keeps its shape (the mean of the two is used) and is drawn again at the new
 * size, which takes up to a second.
 */
export function resizePart(ws: SigCurveWorkspace, illustrationId: string, partId: string, sx: number, sy: number, place?: PartPlace, drawn?: MoleculeDrawing): SigCurveWorkspace {
  if (!(Math.abs(sx) > 1e-6) || !(Math.abs(sy) > 1e-6)) throw new Error('A part cannot be made that small');
  const part = partOf(ws, illustrationId, partId);
  if (part.type === 'molecule') {
    const s = Math.sqrt(Math.abs(sx * sy));
    const size = 'widthMm' in part.params.size ? { widthMm: round3(part.params.size.widthMm * s) } : { mmPerAngstrom: part.params.size.mmPerAngstrom * s };
    const sized = changeMolecule(ws, illustrationId, partId, { size }, drawn).workspace;
    return place ? changeDrawnPart(sized, illustrationId, partId, { place }) : sized;
  }
  return withChangedPart(ws, illustrationId, keptSeated(ws, illustrationId, part, { ...part, ...(place ? { place } : {}), params: scaledParams(part, sx, sy, 1) } as DrawnPart));
}

/**
 * Scales the whole drawing: its page, the places and sizes of its parts, and each molecule (drawn again). Line
 * weights and text stay as they are, in points. Takes up to a second for each molecule.
 */
export function scaleIllustration(ws: SigCurveWorkspace, illustrationId: string, factor: number): SigCurveWorkspace {
  if (!(factor > 0.01) || !(factor < 100)) throw new Error('The scale has to be between 0.01 and 100');
  if (Math.abs(factor - 1) < 1e-9) return ws;
  const d = illustrationOf(ws, illustrationId);
  const small = factor < 1 ? tooSmallAt(d, factor) : null;
  if (small) {
    // the smallest scale at which everything is still kept, to a tenth of a percent
    let [fails, holds] = [factor, 1];
    for (let i = 0; i < 16 && holds / fails > 1.0005; i++) {
      const middle = Math.sqrt(fails * holds);
      if (tooSmallAt(d, middle)) fails = middle;
      else holds = middle;
    }
    const least = Math.ceil(holds * 1000) / 10;
    throw new Error(least < 100 ? `${small} The smallest scale for this drawing is ${least}%.` : `${small} This drawing cannot be made smaller.`);
  }
  let next = withIllustration(ws, scaledDrawn(d, factor));
  for (const p of d.parts) {
    if (p.type !== 'molecule') continue;
    const size = 'widthMm' in p.params.size ? { widthMm: round3(p.params.size.widthMm * factor) } : { mmPerAngstrom: p.params.size.mmPerAngstrom * factor };
    next = changeMolecule(next, illustrationId, p.id, { size }).workspace;
  }
  return withIllustration(next, settleAttachments(next, illustrationOf(next, illustrationId)));
}

/**
 * Scales several parts as one thing about a point of the page: their places, their sizes, and what rides on
 * them. Line weights and text stay as they are. A molecule is drawn again at its new size, which takes up to a
 * second for each.
 */
export function scaleParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], factor: number, about: Readonly<[number, number]>): SigCurveWorkspace {
  if (!(factor > 0.01) || !(factor < 100)) throw new Error('The scale has to be between 0.01 and 100');
  if (Math.abs(factor - 1) < 1e-9) return ws;
  const d = illustrationOf(ws, illustrationId);
  const set = new Set(partIds.filter((id) => d.parts.some((p) => p.id === id)));
  if (!set.size) return ws;
  // what rides on a part of the set goes with it
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of d.parts) {
      if (set.has(p.id) || p.type === 'arrow' || !p.attach || !set.has(p.attach.to)) continue;
      set.add(p.id);
      grew = true;
    }
  }
  const inside = (a: PartAttachment | undefined): boolean => a !== undefined && set.has(a.to);
  const offset = <A extends PartAttachment | undefined>(a: A): A => (a?.offsetMm ? { ...a, offsetMm: [round3(a.offsetMm[0] * factor), round3(a.offsetMm[1] * factor)] } : a);
  const at = (v: number, c: number): number => round3(c + (v - c) * factor);
  // attached to something that is not scaled: it stays attached to it, from where it is afterward
  const held: string[] = [];
  const parts = d.parts.map((p): IllustrationPart => {
    if (!set.has(p.id)) return p;
    if ((p.attach && !inside(p.attach)) || (p.type === 'arrow' && p.attachEnd && !inside(p.attachEnd))) held.push(p.id);
    const moved = { ...p, place: { ...p.place, xMm: at(p.place.xMm, about[0]), yMm: at(p.place.yMm, about[1]) }, ...(inside(p.attach) ? { attach: offset(p.attach) } : {}) } as IllustrationPart;
    if (moved.type === 'molecule') return moved;
    const sized = { ...moved, params: scaledParams(moved as DrawnPart, factor, factor, factor) } as DrawnPart;
    return sized.type === 'arrow' && inside(sized.attachEnd) ? { ...sized, attachEnd: offset(sized.attachEnd) } : sized;
  });
  const scaled: Illustration = { ...d, parts };
  if (factor < 1 && !unsavableDrawing(d) && unsavableDrawing(scaled)) {
    const lost = scaled.parts.find((p) => set.has(p.id) && unsavableDrawing({ ...scaled, parts: [p], states: undefined } as Illustration));
    throw new Error(`${lost?.name ?? 'A part'} would be too small to keep at this size.`);
  }
  let next = withIllustration(ws, scaled);
  for (const p of d.parts) {
    if (p.type !== 'molecule' || !set.has(p.id)) continue;
    if ('widthMm' in p.params.size && round3(p.params.size.widthMm * factor) < 0.1) throw new Error(`${p.name} would be too small to keep at this size.`);
    const size = 'widthMm' in p.params.size ? { widthMm: round3(p.params.size.widthMm * factor) } : { mmPerAngstrom: p.params.size.mmPerAngstrom * factor };
    next = changeMolecule(next, illustrationId, p.id, { size }).workspace;
  }
  for (const id of held) next = withChangedPart(next, illustrationId, partOf(next, illustrationId, id));
  return withIllustration(next, settleAttachments(next, illustrationOf(next, illustrationId)));
}

/** The smallest page a drawing is scaled down to, mm: the smallest the fields of the page take. */
export const SMALLEST_PAGE_MM = 1;

/** A drawing with its page and every part but its molecules at another scale. A molecule is drawn again at its new size. */
function scaledDrawn(d: Illustration, factor: number): Illustration {
  const offset = <A extends PartAttachment | undefined>(a: A): A => (a?.offsetMm ? { ...a, offsetMm: [round3(a.offsetMm[0] * factor), round3(a.offsetMm[1] * factor)] } : a);
  const parts = d.parts.map((p): IllustrationPart => {
    const moved = { ...p, place: { ...p.place, xMm: round3(p.place.xMm * factor), yMm: round3(p.place.yMm * factor) }, ...(p.attach ? { attach: offset(p.attach) } : {}) };
    if (moved.type === 'molecule') return moved;
    const sized = { ...moved, params: scaledParams(moved as DrawnPart, factor, factor, factor) } as DrawnPart;
    return sized.type === 'arrow' && sized.attachEnd ? { ...sized, attachEnd: offset(sized.attachEnd) } : sized;
  });
  return { ...d, widthMm: round3(d.widthMm * factor), heightMm: round3(d.heightMm * factor), parts };
}

/**
 * Why a drawing cannot be made as small as a scale asks, as a sentence; null when it can. Sizes are kept to a
 * thousandth of a millimeter, so a part that is scaled down far enough gets a size of zero and is lost when the
 * project is opened again.
 */
function tooSmallAt(d: Illustration, factor: number): string | null {
  if (round3(d.widthMm * factor) < SMALLEST_PAGE_MM || round3(d.heightMm * factor) < SMALLEST_PAGE_MM) return `At this scale the page would be smaller than ${SMALLEST_PAGE_MM} mm.`;
  for (const p of d.parts) {
    if (p.type === 'molecule' && 'widthMm' in p.params.size && round3(p.params.size.widthMm * factor) < 0.1) return `At this scale ${p.name} would be too small to keep.`;
  }
  // only for a drawing that is in order now: one that is not is not held back by this
  if (unsavableDrawing(d)) return null;
  const scaled = scaledDrawn(d, factor);
  if (!unsavableDrawing(scaled)) return null;
  const lost = scaled.parts.find((p) => unsavableDrawing({ ...scaled, parts: [p], states: undefined } as Illustration));
  return `At this scale ${lost?.name ?? 'a part'} would be too small to keep.`;
}

export interface AttachOptions {
  /** For an arrow: its last point and not its first. */
  end?: boolean;
  /** Move the part onto the anchor. Default: it stays where it is and keeps that distance. */
  onto?: boolean;
}
/**
 * Attaches a part to a place on another part, or with `null` sets it free where it is. A label gets its leader
 * line. Refused when the host rides on the part itself.
 */
export function attachPart(ws: SigCurveWorkspace, illustrationId: string, partId: string, target: { hostId: string; anchor: PartAnchor } | null, options: AttachOptions = {}): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  const end = options.end === true && part.type === 'arrow';
  if (!target) {
    const { attach: _a, ...free } = part;
    const { attachEnd: _b, ...freeEnd } = part as ArrowPart;
    const next = (end ? freeEnd : free) as IllustrationPart;
    return withIllustration(ws, { ...d, parts: d.parts.map((p) => (p.id === partId ? next : p)) });
  }
  const host = d.parts.find((p) => p.id === target.hostId);
  if (!host) throw new Error('The part to attach to is not in the illustration');
  if (host.id === partId) throw new Error('A part cannot be attached to itself');
  if (wouldCircle(d, partId, host.id)) throw new Error(`${host.name} is attached to ${part.name}, so ${part.name} cannot be attached to it`);
  if (!anchorPlace(ws, host, target.anchor)?.point.every(Number.isFinite)) throw new Error(`This place was not found on ${host.name}`);
  const attach: PartAttachment = { to: host.id, anchor: target.anchor, ...(options.onto ? { offsetMm: [0, 0] as [number, number] } : {}) };
  let next = (end ? { ...part, attachEnd: attach } : { ...part, attach }) as IllustrationPart;
  if (next.type === 'label' && next.params.leader === undefined && !options.onto) next = { ...next, params: { ...next.params, leader: true } };
  const replaced: Illustration = { ...d, parts: d.parts.map((p) => (p.id === partId ? next : p)) };
  // with `onto` the part goes to the anchor; otherwise the attachment is made to fit where the part is
  return options.onto ? withIllustration(ws, settleAttachments(ws, replaced)) : withChangedPart(withIllustration(ws, replaced), illustrationId, next);
}

export interface SitOptions {
  /** How far along the membrane, 0 to 1. Default: the place of the membrane nearest to the molecule. */
  at?: number;
  /** The molecule stands with its top to the left of the way the membrane runs (outside, for a cell). `true` turns it over. */
  otherSide?: boolean;
  /** mm from the middle of the picture down to where the membrane crosses. Default: the oily band of the molecule, or its middle. */
  belowMiddleMm?: number;
}
/**
 * Seats a molecule or a shape in a membrane: upright to the membrane, with its oily band on the middle of the
 * membrane, and attached, so that it rides the membrane from then on. The band is a suggestion: the part can
 * be moved across the membrane and turned by hand afterwards.
 */
export function sitInMembrane(ws: SigCurveWorkspace, illustrationId: string, partId: string, membraneId: string, options: SitOptions = {}): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  const membrane = d.parts.find((p) => p.id === membraneId);
  if (membrane?.type !== 'membrane') throw new Error('The part to sit in is not a membrane');
  if (part.type !== 'molecule' && part.type !== 'shape' && part.type !== 'protein') throw new Error('Only a molecule, a protein shape or a shape can sit in a membrane');
  if (wouldCircle(d, partId, membraneId)) throw new Error(`${membrane.name} is attached to ${part.name}, so ${part.name} cannot sit in it`);
  const line = partLine(membrane)!;
  const at = options.at ?? nearestOnLine(line, pageToPart(membrane.place, [part.place.xMm, part.place.yMm]))?.share ?? 0.5;
  const below = options.belowMiddleMm ?? (part.type === 'molecule' ? (suggestedMembraneBand(ws, part)?.belowMiddleMm ?? 0) : part.type === 'protein' ? (proteinBand(part.params) ?? 0) : 0);
  const over = options.otherSide === true;
  const attach: PartAttachment = { to: membraneId, anchor: { kind: 'path', at: Math.round(at * 1e6) / 1e6 }, offsetMm: [0, (over ? below : -below) + 0], turnDeg: over ? 180 : 0 };
  const next = { ...part, attach } as IllustrationPart;
  return withIllustration(ws, settleAttachments(ws, { ...d, parts: d.parts.map((p) => (p.id === partId ? next : p)) }));
}

/** "A 12-15, A 40, B 7" as residues; a chain name may be left out after the first. Throws a sentence for the user when it cannot be read. */
export function parseResidueList(text: string): { chainId: string; number: number }[] {
  const out: { chainId: string; number: number }[] = [];
  let chain: string | null = null;
  for (const item of text.split(/[,;]/).map((s) => s.trim()).filter(Boolean)) {
    const m = /^(?:([A-Za-z][A-Za-z0-9-]*?)\s*:?\s*)?(-?\d+)(?:\s*(?:-|to|–)\s*(-?\d+))?$/.exec(item);
    if (!m) throw new Error(`"${item}" is not a residue: write a chain and a number, such as A 120, or a range, such as A 120-125`);
    chain = m[1] ?? chain;
    if (chain === null) throw new Error(`"${item}" has no chain: write it as A ${item}`);
    const [first, last] = [Number(m[2]), Number(m[3] ?? m[2])];
    if (last < first || last - first > 2000) throw new Error(`"${item}" is not a range of residues`);
    for (let n = first; n <= last; n++) out.push({ chainId: chain, number: n });
  }
  if (!out.length) throw new Error('Name at least one residue, such as A 120');
  return out;
}

/**
 * Names a place on a molecule, a site: some residues that parts can be attached to as one (their middle). The
 * picture is not drawn again. Returns the id of the site. Residues that are not in the structure are refused.
 */
export function addMoleculeSite(ws: SigCurveWorkspace, illustrationId: string, partId: string, name: string, residues: readonly { chainId: string; number: number; insertion?: string }[]): { workspace: SigCurveWorkspace; siteId: string } {
  const part = partOf(ws, illustrationId, partId);
  if (part.type !== 'molecule') throw new Error('Only a molecule has sites');
  if (!name.trim()) throw new Error('A site needs a name');
  if (!residues.length) throw new Error('A site needs at least one residue');
  const sites = part.params.sites ?? [];
  let n = sites.length + 1;
  while (sites.some((s) => s.id === `site-${n}`)) n++;
  const siteId = `site-${n}`;
  const next = changeMolecule(ws, illustrationId, partId, { sites: [...sites, { id: siteId, name: name.trim(), residues: residues.map((r) => ({ ...r })) }] }).workspace;
  if (!anchorPlace(next, partOf(next, illustrationId, partId), { kind: 'site', siteId })) throw new Error('None of these residues is in the structure of this molecule');
  return { workspace: next, siteId };
}
/** Takes a site away; what was attached to it is set free where it is. */
export function removeMoleculeSite(ws: SigCurveWorkspace, illustrationId: string, partId: string, siteId: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  if (part.type !== 'molecule' || !part.params.sites?.some((s) => s.id === siteId)) return ws;
  const onSite = (a: PartAttachment | undefined): boolean => a?.to === partId && a.anchor.kind === 'site' && a.anchor.siteId === siteId;
  const parts = d.parts.map((p): IllustrationPart => {
    let next = p;
    if (onSite(next.attach)) {
      const { attach: _gone, ...rest } = next;
      next = rest as IllustrationPart;
    }
    if (next.type === 'arrow' && onSite(next.attachEnd)) {
      const { attachEnd: _gone, ...rest } = next;
      next = rest;
    }
    return next;
  });
  const sites = part.params.sites.filter((s) => s.id !== siteId);
  return changeMolecule(withIllustration(ws, { ...d, parts }), illustrationId, partId, { sites: sites.length ? sites : undefined }).workspace;
}

/** The look of the drawn parts of a drawing. */
export function setIllustrationLook(ws: SigCurveWorkspace, illustrationId: string, look: IllustrationLook): SigCurveWorkspace {
  return changeIllustration(ws, illustrationId, { look });
}
