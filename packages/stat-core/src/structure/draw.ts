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
import { drawBodies, type BodyGroup, type DrawingPlace, type LineWeights } from './draw-body.js';
import { darker, hexColor, lighter } from './draw-colors.js';
import { drawFoldLayer, foldPlan, foldRuns, palenessFor, RIBBON_WIDTH, type FoldLayer, type FoldSource } from './draw-fold-layer.js';
import { circlePath, lineMm, round3, smoothLine } from './draw-paths.js';
import { secondaryStructure } from './fold.js';
import { heteroResidues, type Fold, type StructureModel } from './model.js';
import type { PieceCord } from './pieces.js';
import { resolveRange, type ResidueRange } from './ranges.js';
import { pageFrame, projectPoint, projectStructure, screenBounds, toPage, type PageFrame, type ScreenAtoms, type StructureView } from './view.js';

export type { LineWeights } from './draw-body.js';
export type { FoldLayer } from './draw-fold-layer.js';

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
  const groups = options.groups.flatMap((g) => {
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
  if (!groups.length) throw new Error('There is nothing to draw: no group has residues in this structure');

  // ---- its place on the page
  const screen = projectStructure(model, view);
  const bounds = screenBounds(model, screen);
  if (!bounds) throw new Error('This structure has no atoms to draw');
  const ions = options.ions === false ? [] : heteroResidues(model).filter((r) => r.kind === 'ion');
  const cordPoints = cords.map((c) => c.points.map((p) => projectPoint(view, p)));
  const { size } = options;
  let { frame, widthMm, heightMm }: { frame: PageFrame; widthMm: number; heightMm: number } = { frame: { scale: 1, left: 0, top: 0 }, widthMm: 0, heightMm: 0 };
  if ('frame' in size) {
    positive(size.frame.scale, 'The scale of a drawing');
    frame = size.frame;
    widthMm = positive(size.widthMm, 'The width of a drawing');
    heightMm = positive(size.heightMm, 'The height of a drawing');
  } else {
    // ions and cords can lie outside the box around the chains
    const box = { ...bounds };
    const include = (u: number, v: number): void => {
      box.u0 = Math.min(box.u0, u);
      box.u1 = Math.max(box.u1, u);
      box.v0 = Math.min(box.v0, v);
      box.v1 = Math.max(box.v1, v);
    };
    for (const r of ions) for (let a = r.atomStart; a < r.atomEnd; a++) include(screen.u[a], screen.v[a]);
    for (const [u, v] of cordPoints.flat()) include(u, v);
    const wide = box.u1 - box.u0 + 2 * MARGIN.angstrom;
    const high = box.v1 - box.v0 + 2 * MARGIN.angstrom;
    let scale: number;
    if ('widthMm' in size) {
      widthMm = round3(positive(size.widthMm, 'The width of a drawing'));
      if (widthMm <= 2 * MARGIN.mm) throw new Error(`A drawing has to be wider than ${2 * MARGIN.mm} mm`);
      scale = (widthMm - 2 * MARGIN.mm) / wide;
    } else {
      scale = positive(size.mmPerAngstrom, 'The scale of a drawing');
      widthMm = round3(wide * scale + 2 * MARGIN.mm);
    }
    heightMm = round3(high * scale + 2 * MARGIN.mm);
    frame = pageFrame(scale, widthMm / 2, heightMm / 2, box);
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
    const folds = g.layer !== 'none' && g.residues.some((r) => model.residues[r].ca >= 0);
    const plan = foldPlan(folds ? g.layer : 'none', g.detail);
    const runs = folds ? foldRuns(source, g.residues) : [];
    return { ...g, plan, runs };
  });
  const bodies = drawBodies(
    model,
    screen,
    place,
    planned.map((g): BodyGroup => ({ residues: g.residues, color: g.color, detail: g.detail, pale: palenessFor(g.runs, g.plan) })),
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
    if (g.plan.mode !== 'none') {
      const fold = drawFoldLayer(source, screen, place, bodies, { group: layer.group, runs: g.runs, plan: g.plan, color: g.color, bodyFill: layer.fill }, lines);
      for (const item of fold) list.push(item);
      const ribbon = RIBBON_WIDTH * frame.scale;
      if (g.plan.mode === 'ribbons' && ribbon < 0.5) notes.push(`The ribbons of ${g.id} are ${ribbon.toFixed(2)} mm wide at this size. Cylinders or no fold layer would read better`);
    }
    addGroup(g.id, list);
  }
  addGroup('ions', drawIons(ions.flatMap((r) => Array.from({ length: r.atomEnd - r.atomStart }, (_, k) => r.atomStart + k)), screen, frame, lines));
  addGroup('cords', cordPoints.flatMap((points) => drawCord(points.map(([u, v]) => toPage(frame, u, v)))));

  const ligands = heteroResidues(model).filter((r) => r.kind !== 'ion');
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
