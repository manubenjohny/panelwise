/**
 * Draws a structure as flat vector art: a body per group with one Detail setting each, a fold layer inside,
 * ions as small balls, and dashed cords between pieces that were moved apart.
 *
 *     const { structure, cords } = applyPieces(model, pieces);        // or the model as it is, and no cords
 *     const { drawing, facts } = drawStructure(structure, view, {
 *       size: { widthMm: 85 },
 *       groups: [{ id: 'a', parts: [{ chainId: 'A' }], color: '#5f83b8', detail: 6, foldLayer: 'auto' }],
 *       cords,
 *       fold: secondaryStructure(model).fold,
 *     });
 *
 * What comes out: paths with M, L, C and Z only, solid fills and strokes, mm with 3 decimals. The line weights
 * are what they are on the page, so a drawing has to be shown at its own size (`intrinsicWidthMm`). To make a
 * molecule larger, draw it again; do not stretch the drawing. The same inputs give the same bytes.
 */

import type { PathCommand } from '../scene/types.js';
import type { VectorDrawing, VectorItem, VectorPathItem } from '../scene/vector.js';
import { addedExtent, addedShapes, drawAdded, type AddedPiece } from './draw-added.js';
import { drawBodies, type BodyGroup, type DrawingPlace, type LineWeights } from './draw-body.js';
import { darker, hexColor, lighter } from './draw-colors.js';
import { drawFoldLayer, foldPlan, foldRuns, nucleicRuns, palenessFor, RIBBON_WIDTH, type FoldLayer, type FoldSource } from './draw-fold-layer.js';
import { drawLigands, shownLigands, type LigandOptions } from './draw-ligands.js';
import { circlePath, lineMm, round3, smoothLine } from './draw-paths.js';
import { secondaryStructure } from './fold.js';
import { heteroResidues, type Fold, type StructureModel } from './model.js';
import type { PieceCord } from './pieces.js';
import { resolveRange, type ResidueRange } from './ranges.js';
import { pageFrame, projectPoint, projectStructure, screenBounds, toPage, type PageFrame, type ScreenAtoms, type ScreenBounds, type StructureView } from './view.js';

export type { AddedPiece, AddedPieceType } from './draw-added.js';
export type { LineWeights } from './draw-body.js';
export type { FoldLayer } from './draw-fold-layer.js';
export { LIGAND_COLOR, ligandNames, type LigandLook, type LigandOptions } from './draw-ligands.js';

/**
 * Name and version of this way of drawing. They are stored with every picture beside its inputs, so that a
 * picture made by an older version can be told apart and offered an update.
 *
 * Raise the version by one with every change after which the same inputs could give another drawing: shapes,
 * colors, line weights, the order of the paths, rounding, defaults, and also `secondaryStructure` or
 * `projectStructure` when their results change. The stored pictures in `test/fixtures/structure-draw` fail
 * when that happens. Do not raise it for new options that leave the old drawings as they were, or for speed.
 */
export const STRUCTURE_DRAWING_METHOD = 'structure-grid';
export const STRUCTURE_DRAWING_VERSION = 1;

/** The ends of the Detail slider, Å: the size of the smallest feature that is kept. */
export const DETAIL_RANGE = { min: 1, max: 40 } as const;
export const DEFAULT_LINE_WEIGHTS: Readonly<LineWeights> = { outline: 0.5, between: 0.35, inner: 0.25 };
/** Points. Thinner lines do not print. */
export const THINNEST_LINE = 0.25;

export interface DrawingGroup {
  /** Names the group in the drawing (`sourceId`) and in the notes. */
  id: string;
  /** Chains, or stretches of chains. A residue that two groups claim goes with the first. */
  parts: readonly ResidueRange[];
  /** `#rrggbb`. All tones of the group are worked out from it. */
  color: string;
  /** Å, 1 to 40; values beyond the ends count as the ends. */
  detail: number;
  /** Default `none`. `auto` follows the detail. */
  foldLayer?: FoldLayer;
  /** Its residues are not drawn, and no later group gets them: a piece that is hidden. */
  hidden?: boolean;
}

export type DrawingSize =
  /** The width of the whole drawing, with a small margin around the molecule. */
  | { widthMm: number }
  /** The same scale for several molecules. */
  | { mmPerAngstrom: number }
  /** A place in a page of a given size, for drawings that have to fit each other exactly. Nothing is added around it. */
  | { frame: PageFrame; widthMm: number; heightMm: number };

export interface DrawStructureOptions {
  size: DrawingSize;
  /** Residues in no group are not drawn. */
  groups: readonly DrawingGroup[];
  /** Points; at least 0.25. */
  lines?: Partial<LineWeights>;
  /** The cords `applyPieces` returns. Drawn dashed over the bodies: they are not in the structure. */
  cords?: readonly PieceCord[];
  /**
   * One letter per residue, from `secondaryStructure`. Worked out when left out. For moved pieces, give the
   * letters of the structure before the move: strands that were pulled apart are still strands.
   */
  fold?: readonly Fold[];
  /** Default true. */
  ions?: boolean;
  /** Absent: the whole structure is drawn. */
  cut?: StructureCut;
  /** Pieces drawn by hand at a residue: a tail, a loop, a phosphate, a lipid anchor, a motif. They are not in the structure. */
  added?: readonly AddedPiece[];
  /** The small molecules bound to the chains, as sticks or as one shape each. Absent: they are not drawn. */
  ligands?: LigandOptions;
  /** `ladder`: nucleic acids get a backbone cord and a rung for each base inside a pale body. Absent: a body only. */
  nucleic?: 'ladder';
}

/** A box on the screen, Å: u to the right, v down. */
export interface ScreenBox {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/**
 * The box around everything a drawing of this structure shows: its chains, its ions, the cords between moved
 * pieces and the pieces added by hand. For drawings that have to share one page (`pageForBox`), such as two
 * conformations of one molecule.
 */
export function structureBox(model: StructureModel, view: StructureView, options: Pick<DrawStructureOptions, 'ions' | 'cords' | 'added' | 'ligands'> = {}): ScreenBox {
  const screen = projectStructure(model, view);
  const bounds = screenBounds(model, screen);
  if (!bounds) throw new Error('This structure has no atoms to draw');
  const ions = options.ions === false ? [] : heteroResidues(model).filter((r) => r.kind === 'ion');
  const cordPoints = (options.cords ?? []).map((c) => c.points.map((p) => projectPoint(view, p)));
  return boxAround(bounds, screen, [...ions, ...shownLigands(model, options.ligands)], cordPoints, addedShapes(model, screen, bounds, options.added ?? []).shapes);
}

function boxAround(bounds: ScreenBounds, screen: ScreenAtoms, ions: readonly { atomStart: number; atomEnd: number }[], cordPoints: readonly (readonly number[])[][], added: Parameters<typeof addedExtent>[0]): ScreenBounds {
  // ions, cords and added pieces can lie outside the box around the chains
  const box = { ...bounds };
  const include = (u: number, v: number): void => {
    box.u0 = Math.min(box.u0, u);
    box.u1 = Math.max(box.u1, u);
    box.v0 = Math.min(box.v0, v);
    box.v1 = Math.max(box.v1, v);
  };
  for (const r of ions) for (let a = r.atomStart; a < r.atomEnd; a++) include(screen.u[a], screen.v[a]);
  for (const [u, v] of cordPoints.flat()) include(u, v);
  for (const [u, v] of addedExtent(added)) include(u, v);
  return box;
}

/** The page for a box: the frame that puts the middle of the box on the middle of the page, with a small margin around it. */
export function pageForBox(box: ScreenBox, size: { widthMm: number } | { mmPerAngstrom: number }): { frame: PageFrame; widthMm: number; heightMm: number } {
  const wide = box.u1 - box.u0 + 2 * MARGIN.angstrom;
  const high = box.v1 - box.v0 + 2 * MARGIN.angstrom;
  let scale: number;
  let widthMm: number;
  if ('widthMm' in size) {
    widthMm = round3(positive(size.widthMm, 'The width of a drawing'));
    if (widthMm <= 2 * MARGIN.mm) throw new Error(`A drawing has to be wider than ${2 * MARGIN.mm} mm`);
    scale = (widthMm - 2 * MARGIN.mm) / wide;
  } else {
    scale = positive(size.mmPerAngstrom, 'The scale of a drawing');
    widthMm = round3(wide * scale + 2 * MARGIN.mm);
  }
  const heightMm = round3(high * scale + 2 * MARGIN.mm);
  return { frame: pageFrame(scale, widthMm / 2, heightMm / 2, { ...box, w0: 0, w1: 0 }), widthMm, heightMm };
}

export type CutShape = 'box' | 'oval' | 'hourglass' | 'candlestick';

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
/**
 * How wide a window shape is at a height, as a share of the window's width: `down` runs from 0 at its top to 1
 * at its bottom. `waist` is the width of the narrow places of an hourglass and a candlestick.
 */
export function cutShapeWidth(shape: CutShape, down: number, waist: number): number {
  const t = Math.max(0, Math.min(1, down));
  if (shape === 'oval') return Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
  if (shape === 'hourglass') return waist + (1 - waist) * (2 * t - 1) ** 2;
  if (shape === 'candlestick') {
    const knob = Math.max(waist, 0.62);
    const foot = Math.max(waist, 0.8);
    if (t < 0.2) return 1 - (1 - waist) * smooth(t / 0.2);
    if (t < 0.34) return waist;
    if (t < 0.62) return waist + (knob - waist) * Math.sin((Math.PI * (t - 0.34)) / 0.28) ** 2;
    if (t < 0.84) return waist;
    return waist + (foot - waist) * smooth((t - 0.84) / 0.16);
  }
  return 1;
}

/**
 * A cut-away, so that the inside shows: a window laid over the structure and taken out of it, like a shape
 * subtracted from the one below. Inside the window the atoms nearer to the viewer than a plane are not drawn.
 * The rest of the structure stays whole, and so do the chains that are not named.
 *
 * All numbers are shares of the box around the whole structure as it is seen: `depth` from its front (0 cuts
 * nothing, 1 goes through), `left` and `right` from its left side, `top` and `bottom` down from its top. An
 * edge left out is the side of the box. The picture keeps its size and place. Ions are never cut: they are
 * what a cut is made to show.
 */
export interface StructureCut {
  depth: number;
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  /**
   * Default a box. `oval`: the ellipse that fits the window. `hourglass`: as wide as the window at its top and
   * bottom, and `waist` times as wide halfway (default 0.3), with curved sides: a pore between its two mouths.
   * `candlestick`: a cup at the top, a narrow neck, a knob, a narrow stem and a foot: a pore with its outer
   * mouth, filter, cavity and gate.
   */
  shape?: CutShape;
  waist?: number;
  /** Only the upper or the lower half of the shape, drawn over the whole window: half an hourglass is a funnel. */
  half?: 'top' | 'bottom';
  /** Chain names (`StructureChain.id`). Only these are opened. Absent: every chain. */
  chains?: readonly string[];
}

export interface DrawingFacts {
  method: string;
  version: number;
  widthMm: number;
  heightMm: number;
  /** Screen Å to mm in the drawing, to put a label on a residue. */
  frame: PageFrame;
  paths: number;
  /** The area the bodies cover together, Å². */
  silhouetteArea: number;
  /** Plain sentences for the user: what was left out, and what is too small to read. */
  notes: string[];
}
export interface StructureDrawing {
  drawing: VectorDrawing;
  facts: DrawingFacts;
}

const ION = { color: '#e2762f', radius: 1.9, smallestMm: 0.45 };
/** The inside of a cut-away: how much darker than its chain, and how far it reaches under the edge of the window, Å. */
const CUT_INSIDE = 0.24;
const CUT_RIM = 5;
const CUT_WAIST = 0.3;
const CORD = { color: '#2a3140', points: 1.25, dashMm: 1.5, gapMm: 1 };
/** Room around the atom centers: Å for the atoms, mm for the lines. */
const MARGIN = { angstrom: 2, mm: 1 };

const positive = (value: number, what: string): number => {
  if (!(value > 0) || !Number.isFinite(value)) throw new Error(`${what} has to be above zero`);
  return value;
};

export function drawStructure(model: StructureModel, view: StructureView, options: DrawStructureOptions): StructureDrawing {
  const lines: LineWeights = { ...DEFAULT_LINE_WEIGHTS, ...options.lines };
  for (const points of Object.values(lines)) if (!(points >= THINNEST_LINE) || !Number.isFinite(points)) throw new Error(`Lines have to be at least ${THINNEST_LINE} pt`);
  if (options.fold && options.fold.length !== model.residues.length) throw new Error('The helices and strands do not belong to this structure');
  const notes: string[] = [];
  const leftOut: string[] = [];
  const cords = options.cords ?? [];

  // ---- the groups
  const taken = new Uint8Array(model.residues.length);
  const named = options.groups.flatMap((g) => {
    if (g.hidden) {
      for (const part of g.parts) for (const r of resolveRange(model, part).residues) taken[r] = 1;
      return [];
    }
    const color = hexColor(g.color);
    if (!Number.isFinite(g.detail)) throw new Error(`The detail of ${g.id} is not a number`);
    const detail = Math.max(DETAIL_RANGE.min, Math.min(DETAIL_RANGE.max, g.detail));
    const residues: number[] = [];
    for (const part of g.parts) {
      const found = resolveRange(model, part);
      if (found.status === 'none') leftOut.push(found.message);
      for (const r of found.residues)
        if (!taken[r]) {
          taken[r] = 1;
          residues.push(r);
        }
    }
    residues.sort((a, b) => a - b);
    return residues.length ? [{ id: g.id, color, detail, layer: g.foldLayer ?? 'none', residues }] : [];
  });
  if (!named.length) throw new Error('There is nothing to draw: no group has residues in this structure');

  // ---- its place on the page
  const screen = projectStructure(model, view);
  const bounds = screenBounds(model, screen);
  if (!bounds) throw new Error('This structure has no atoms to draw');
  // ---- the cut-away: a window taken out of its chains. What lay in front of its plane is gone; what lies behind
  // is the inside, a body of its own in a darker tone, so that the edge of the window throws its shade on it
  const share = (value: number | undefined, otherwise: number): number => (value !== undefined && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : otherwise);
  const { cut } = options;
  const cutDepth = share(cut?.depth, 0);
  type Drawn = (typeof named)[number] & { folded: number[]; skip?: Uint8Array };
  let groups: Drawn[] = named.map((g) => ({ ...g, folded: g.residues }));
  if (cut && cutDepth > 0) {
    const plane = bounds.w1 - cutDepth * (bounds.w1 - bounds.w0);
    const [wide, tall] = [bounds.u1 - bounds.u0, bounds.v1 - bounds.v0];
    const [l, r] = [share(cut.left, 0), share(cut.right, 1)];
    const [t, b] = [share(cut.top, 0), share(cut.bottom, 1)];
    const [ua, ub] = [bounds.u0 + Math.min(l, r) * wide, bounds.u0 + Math.max(l, r) * wide];
    const [va, vb] = [bounds.v0 + Math.min(t, b) * tall, bounds.v0 + Math.max(t, b) * tall];
    const [cu, ru, rv] = [(ua + ub) / 2, (ub - ua) / 2, (vb - va) / 2];
    const shape = cut.shape ?? 'box';
    const waist = share(cut.waist, CUT_WAIST);
    const [from, part] = cut.half === 'top' ? [0, 0.5] : cut.half === 'bottom' ? [0.5, 0.5] : [0, 1];
    /** Inside the window made larger by `more` Å all around. */
    const inWindow = (u: number, v: number, more: number): boolean => {
      if (!(ru > 0 && rv > 0) || v < va - more - 1e-6 || v > vb + more + 1e-6) return false;
      const down = Math.max(0, Math.min(1, (v - va) / (vb - va)));
      return Math.abs(u - cu) <= ru * cutShapeWidth(shape, from + part * down, waist) + more + 1e-6;
    };
    const only = cut.chains ? new Set(cut.chains) : null;
    const through = cutDepth >= 1;
    // per atom: 0 as it was, FRONT cut away, INSIDE behind the plane in the window, RIM behind the plane just
    // around it (part of the body, and also of the inside, which so reaches under the edge of the window)
    const [FRONT, INSIDE, RIM] = [1, 2, 3];
    const mark = new Uint8Array(screen.u.length);
    let any = false;
    for (const g of named)
      for (const i of g.residues) {
        const { chain, atomStart, atomEnd } = model.residues[i];
        if (only && !(chain >= 0 && only.has(model.chains[chain].id))) continue;
        for (let a = atomStart; a < atomEnd; a++) {
          const behind = !through && screen.w[a] <= plane;
          if (inWindow(screen.u[a], screen.v[a], 0)) {
            mark[a] = behind ? INSIDE : FRONT;
            any = true;
          } else if (behind && inWindow(screen.u[a], screen.v[a], CUT_RIM)) mark[a] = RIM;
        }
      }
    if (any) {
      const notBody = mark.map((m) => (m === FRONT || m === INSIDE ? 1 : 0));
      const notInside = mark.map((m) => (m === INSIDE || m === RIM ? 0 : 1));
      const has = (i: number, skip: Uint8Array): boolean => {
        const { atomStart, atomEnd } = model.residues[i];
        for (let a = atomStart; a < atomEnd; a++) if (!skip[a]) return true;
        return false;
      };
      // a residue has its ribbon or cylinder where its Cα is: in the body, in the inside, or cut away
      const folds = (i: number, skip: Uint8Array, inside: boolean): boolean => {
        const { ca } = model.residues[i];
        return ca >= 0 ? (inside ? mark[ca] === INSIDE : !skip[ca]) : has(i, skip);
      };
      groups = named.flatMap((g): Drawn[] => {
        const body: Drawn = { ...g, residues: g.residues.filter((i) => has(i, notBody)), folded: g.residues.filter((i) => folds(i, notBody, false)), skip: notBody };
        const within = g.residues.filter((i) => model.residues[i].atomEnd > model.residues[i].atomStart && has(i, notInside) && hasInside(i));
        const inside: Drawn = { ...g, id: `${g.id}-inside`, color: darker(g.color, CUT_INSIDE), residues: within, folded: within.filter((i) => folds(i, notInside, true)), skip: notInside };
        return [body, inside].filter((x) => x.residues.length);
      });
      if (!groups.length) throw new Error('The cut-away leaves nothing to draw: make it less deep, or its window smaller');
    }
    function hasInside(i: number): boolean {
      const { atomStart, atomEnd } = model.residues[i];
      for (let a = atomStart; a < atomEnd; a++) if (mark[a] === INSIDE) return true;
      return false;
    }
  }
  const ions = options.ions === false ? [] : heteroResidues(model).filter((r) => r.kind === 'ion');
  const ligandsShown = shownLigands(model, options.ligands);
  const cordPoints = cords.map((c) => c.points.map((p) => projectPoint(view, p)));
  const byHand = addedShapes(model, screen, bounds, options.added ?? []);
  leftOut.push(...byHand.notes);
  const { size } = options;
  let { frame, widthMm, heightMm }: { frame: PageFrame; widthMm: number; heightMm: number } = { frame: { scale: 1, left: 0, top: 0 }, widthMm: 0, heightMm: 0 };
  if ('frame' in size) {
    positive(size.frame.scale, 'The scale of a drawing');
    frame = size.frame;
    widthMm = positive(size.widthMm, 'The width of a drawing');
    heightMm = positive(size.heightMm, 'The height of a drawing');
  } else {
    ({ frame, widthMm, heightMm } = pageForBox(boxAround(bounds, screen, [...ions, ...ligandsShown], cordPoints, byHand.shapes), size));
  }
  const place: DrawingPlace = { frame, bounds };

  // ---- the bodies, each with its fold layer
  const layered = groups.some((g) => g.layer !== 'none');
  const source: FoldSource = {
    model,
    fold: options.fold ?? (layered ? secondaryStructure(model).fold : []),
    cordTo: new Set(cords.map((c) => c.to)),
  };
  const planned = groups.map((g) => {
    // only residues with a Cα have a fold to draw
    const folds = g.layer !== 'none' && g.folded.some((r) => model.residues[r].ca >= 0);
    const plan = foldPlan(folds ? g.layer : 'none', g.detail);
    const runs = folds ? foldRuns(source, g.folded) : [];
    const nucleic = options.nucleic === 'ladder' ? nucleicRuns(model, g.folded) : [];
    return { ...g, plan, runs, nucleic };
  });
  const bodies = drawBodies(
    model,
    screen,
    place,
    planned.map((g): BodyGroup => ({ residues: g.residues, color: g.color, detail: g.detail, pale: g.nucleic.length ? 1 : palenessFor(g.runs, g.plan), ...(g.skip ? { skip: g.skip } : {}) })),
    lines,
  );
  const items: VectorItem[] = [];
  let paths = 0;
  const addGroup = (sourceId: string, list: VectorPathItem[]): void => {
    if (!list.length) return;
    paths += list.length;
    items.push({ type: 'group', sourceId, items: list });
  };
  for (const layer of bodies.layers) {
    const g = planned[layer.group];
    const list = layer.items;
    if (g.plan.mode !== 'none' || g.nucleic.length) {
      const fold = drawFoldLayer(source, screen, place, bodies, { group: layer.group, runs: g.plan.mode !== 'none' ? g.runs : [], plan: g.plan, color: g.color, bodyFill: layer.fill, ...(g.nucleic.length ? { nucleic: g.nucleic } : {}) }, lines);
      for (const item of fold) list.push(item);
      const ribbon = RIBBON_WIDTH * frame.scale;
      if (g.plan.mode === 'ribbons' && ribbon < 0.5) notes.push(`The ribbons of ${g.id} are ${ribbon.toFixed(2)} mm wide at this size. Cylinders or no fold layer would read better`);
    }
    addGroup(g.id, list);
  }
  if (options.ligands) addGroup('ligands', drawLigands(model, ligandsShown, screen, frame, lines, options.ligands));
  addGroup('ions', drawIons(ions.flatMap((r) => Array.from({ length: r.atomEnd - r.atomStart }, (_, k) => r.atomStart + k)), screen, frame, lines));
  addGroup('cords', cordPoints.flatMap((points) => drawCord(points.map(([u, v]) => toPage(frame, u, v)))));
  addGroup('added', drawAdded(byHand.shapes, frame, { dashed: CORD.points, solid: Math.max(lines.outline, 0.5) }));

  const drawnLigands = new Set(ligandsShown);
  const ligands = heteroResidues(model).filter((r) => r.kind !== 'ion' && !drawnLigands.has(r));
  if (ligands.length) {
    const names = [...new Set(ligands.map((r) => r.name))];
    const list = names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '');
    leftOut.push(`${ligands.length === 1 ? '1 ligand is' : `${ligands.length} ligands are`} not drawn (${list})`);
  }
  return {
    drawing: { viewBox: { x: 0, y: 0, width: widthMm, height: heightMm }, intrinsicWidthMm: widthMm, intrinsicHeightMm: heightMm, items, warnings: leftOut },
    facts: { method: STRUCTURE_DRAWING_METHOD, version: STRUCTURE_DRAWING_VERSION, widthMm, heightMm, frame, paths, silhouetteArea: bodies.silhouetteArea, notes: [...leftOut, ...notes] },
  };
}

/** Ions as small balls with an outline and a flat light spot, the farthest first. */
function drawIons(atoms: readonly number[], screen: ScreenAtoms, frame: PageFrame, lines: LineWeights): VectorPathItem[] {
  return atoms
    .slice()
    .sort((a, b) => screen.w[a] - screen.w[b])
    .flatMap((a): VectorPathItem[] => {
      const [x, y] = toPage(frame, screen.u[a], screen.v[a]);
      const r = Math.max(ION.smallestMm, ION.radius * frame.scale);
      return [
        { type: 'path', commands: circlePath(x, y, r), fill: { type: 'solid', color: ION.color }, stroke: { paint: { type: 'solid', color: darker(ION.color, 0.5) }, width: lineMm(lines.between) } },
        { type: 'path', commands: circlePath(x - 0.3 * r, y - 0.32 * r, 0.3 * r), fill: { type: 'solid', color: lighter(ION.color, 0.45) } },
      ];
    });
}

/** A dashed line made of short pieces, so that it looks the same in every program. It starts and ends on a dash. */
function drawCord(points: readonly [number, number][]): VectorPathItem[] {
  const along = [0];
  for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const length = along[along.length - 1];
  const period = CORD.dashMm + CORD.gapMm;
  const on = CORD.dashMm / period;
  const count = Math.max(1, Math.round((length + CORD.gapMm) / period));
  const unit = length / (count - (1 - on));
  const at = (s: number): [number, number] => {
    let i = 1;
    while (i < points.length - 1 && along[i] < s) i++;
    const t = (s - along[i - 1]) / (along[i] - along[i - 1] || 1);
    const [a, b] = [points[i - 1], points[i]];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const commands: PathCommand[] = [];
  for (let i = 0; i < count; i++) commands.push(...smoothLine([0, 1, 2, 3, 4].flatMap((k) => at(Math.min(length, (i + (k * on) / 4) * unit)))));
  return commands.length ? [{ type: 'path', commands, fill: null, stroke: { paint: { type: 'solid', color: CORD.color }, width: lineMm(CORD.points) } }] : [];
}
