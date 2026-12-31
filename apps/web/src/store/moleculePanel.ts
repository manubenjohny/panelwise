/**
 * A molecule drawn from a structure file, as the Molecule dialog and the figure page handle it: the Detail
 * slider's scale, groups of chains, views and turning by hand, the quick line drawing shown while a large
 * molecule is turned, sizes, and the changes to a project (make, change, keep the picture only).
 *
 * Nothing here touches the screen. The storage itself is `illustration/` in stat-core; this file only puts its
 * functions together the way the screens need them, one undo step each.
 */
import {
  addIllustration,
  addMolecule,
  buildAssembly,
  changeIllustration,
  changeMolecule,
  changePart,
  combineTurns,
  conformationModels,
  defaultMoleculeParams,
  describePart,
  DETAIL_RANGE,
  drawMolecule,
  figurePanelContentRect,
  findIllustration,
  keepPictureOnly,
  linkOriginalFile,
  MOLECULE_COLORS,
  moleculeChains,
  NO_TURN,
  orientView,
  projectStructure,
  screenBounds,
  STRUCTURE_DRAWING_METHOD,
  STRUCTURE_DRAWING_VERSION,
  turnView,
  updateMolecule,
  type Illustration,
  type LayoutPanel,
  type LayoutSpec,
  type MembraneSlab,
  type MoleculeChange,
  type MoleculeCut,
  type MoleculeDrawing,
  type MoleculeFile,
  type MoleculeFoldLayer,
  type MoleculeGroup,
  type MoleculePart,
  type MoleculePartParams,
  type PartOrigin,
  type SigCurveWorkspace,
  type StructureModel,
  type StructureSource,
  type StructureView,
  type Turn,
} from '@sigcurve/stat-core';
import { moleculeFileInput } from '@sigcurve/stat-data';

// ---- the Detail slider -------------------------------------------------------------------------------

/**
 * The slider runs evenly over the logarithm of Detail, so that the step from atoms to residues gets as much
 * room as the step from a surface to a simple shape. Positions are 0 to 1000, in steps of 5.
 */
export const DETAIL_SLIDER = { max: 1000, step: 5 } as const;
const DETAIL_SPAN = Math.log(DETAIL_RANGE.max / DETAIL_RANGE.min);
const clamp = (v: number, low: number, high: number): number => Math.max(low, Math.min(high, v));

/** Detail in Å at a slider position: one decimal below 10 Å, whole numbers above. */
export function detailAt(position: number): number {
  const d = DETAIL_RANGE.min * Math.exp((clamp(position, 0, DETAIL_SLIDER.max) / DETAIL_SLIDER.max) * DETAIL_SPAN);
  return d < 9.95 ? Math.round(d * 10) / 10 : Math.round(d);
}
/** Where a Detail value lies on the slider, 0 to 1. */
export function detailShare(detail: number): number {
  return Math.log(clamp(detail, DETAIL_RANGE.min, DETAIL_RANGE.max) / DETAIL_RANGE.min) / DETAIL_SPAN;
}
export function detailPosition(detail: number): number {
  return Math.round(detailShare(detail) * DETAIL_SLIDER.max);
}
/** What the molecule looks like at four places on the slider. */
export const DETAIL_STOPS: ReadonlyArray<{ detail: number; label: string }> = [
  { detail: 1, label: 'Atoms' },
  { detail: 3.5, label: 'Residues' },
  { detail: 10, label: 'Surface' },
  { detail: 40, label: 'Simple shape' },
];
/** The stop a Detail value is nearest to, in small letters: "residues". */
export function detailWord(detail: number): string {
  let best = DETAIL_STOPS[0];
  for (const stop of DETAIL_STOPS) if (Math.abs(Math.log(detail / stop.detail)) < Math.abs(Math.log(detail / best.detail))) best = stop;
  return best.label.toLowerCase();
}
export const detailText = (detail: number): string => `${Math.round(detail * 10) / 10} Å`;

export const FOLD_LAYERS: ReadonlyArray<{ id: MoleculeFoldLayer; label: string; title: string }> = [
  { id: 'none', label: 'None', title: 'The body only' },
  { id: 'auto', label: 'Automatic', title: 'Follows Detail: ribbons when fine, cylinders for the long helices in the middle, none when coarse' },
  { id: 'ribbons', label: 'Ribbons', title: 'Helices and strands as ribbons inside a pale body' },
  { id: 'cylinders', label: 'Cylinders', title: 'Helices as cylinders and strands as arrows inside a pale body' },
];

// ---- chains and groups -------------------------------------------------------------------------------

/** The structure as it is shown: the chains of the file, or a biological assembly built from them. */
export function shownStructure(model: StructureModel, assembly?: string): StructureModel {
  return assembly === undefined ? model : buildAssembly(model, assembly);
}

export interface ChainRow {
  id: string;
  residues: number;
  kind: 'protein' | 'nucleic' | 'other';
}
/** The chains by the names the authors use, in the order of the file. Two chains that share a name are one row. */
export function chainRows(shown: StructureModel): ChainRow[] {
  const rows = new Map<string, ChainRow>();
  for (const c of shown.chains) {
    const row = rows.get(c.id);
    if (row) row.residues += c.residueEnd - c.residueStart;
    else rows.set(c.id, { id: c.id, residues: c.residueEnd - c.residueStart, kind: c.kind });
  }
  return [...rows.values()];
}
export const chainName = (id: string): string => (id ? `Chain ${id}` : 'Chain without a name');

/** "Chain A", "Chains A and B": what a group holds, for a group without a name of its own. */
export function groupChainsText(group: Pick<MoleculeGroup, 'parts'>): string {
  const text = moleculeChains({ groups: [group as MoleculeGroup] });
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Empty group';
}
/** Chains that no group draws. */
export function hiddenChains(shown: StructureModel, params: Pick<MoleculePartParams, 'groups'>): ChainRow[] {
  const drawn = new Set(params.groups.flatMap((g) => g.parts.map((p) => p.chainId)));
  return chainRows(shown).filter((c) => !drawn.has(c.id));
}

type GroupLook = Partial<Pick<MoleculeGroup, 'name' | 'color' | 'detail' | 'foldLayer'>>;
const withLook = (g: MoleculeGroup, look: GroupLook): MoleculeGroup => {
  const next = { ...g, ...look };
  if (!next.name?.trim()) delete next.name;
  return next;
};
export function changeGroup(params: MoleculePartParams, groupId: string, look: GroupLook): MoleculePartParams {
  return { ...params, groups: params.groups.map((g) => (g.id === groupId ? withLook(g, look) : g)) };
}
/** Detail or the fold layer for every group at once. */
export function changeAllGroups(params: MoleculePartParams, look: Pick<GroupLook, 'detail' | 'foldLayer'>): MoleculePartParams {
  return { ...params, groups: params.groups.map((g) => withLook(g, look)) };
}
/** The value all groups share, or null when they differ. */
export function sharedByGroups<K extends 'detail' | 'foldLayer'>(params: Pick<MoleculePartParams, 'groups'>, key: K): MoleculeGroup[K] | null {
  const first = params.groups[0]?.[key];
  return first !== undefined && params.groups.every((g) => g[key] === first) ? first : null;
}

/** The first of the app's molecule colors that no group uses yet; when all are used, they are taken in turn. */
function nextColor(groups: readonly MoleculeGroup[]): string {
  const used = new Set(groups.map((g) => g.color.toLowerCase()));
  return MOLECULE_COLORS.find((c) => !used.has(c)) ?? MOLECULE_COLORS[groups.length % MOLECULE_COLORS.length];
}
function freeGroupId(groups: readonly MoleculeGroup[], wanted: string): string {
  let id = wanted;
  for (let n = 2; groups.some((g) => g.id === id); n++) id = `${wanted}-${n}`;
  return id;
}

/** Several groups become one, with the look of the first of them. */
export function mergeGroups(params: MoleculePartParams, groupIds: readonly string[]): MoleculePartParams {
  const picked = params.groups.filter((g) => groupIds.includes(g.id));
  if (picked.length < 2) return params;
  const [first, ...rest] = picked;
  const merged: MoleculeGroup = { ...first, parts: picked.flatMap((g) => g.parts) };
  return { ...params, groups: params.groups.filter((g) => !rest.includes(g)).map((g) => (g === first ? merged : g)) };
}
/** A group of several chains becomes one group for each chain. The first keeps the name and the color. */
export function splitGroup(params: MoleculePartParams, groupId: string): MoleculePartParams {
  const group = params.groups.find((g) => g.id === groupId);
  if (!group || group.parts.length < 2) return params;
  const groups = params.groups.filter((g) => g !== group);
  const made: MoleculeGroup[] = [];
  group.parts.forEach((part, i) => {
    const all = [...groups, ...made];
    if (i === 0) made.push({ ...group, parts: [part] });
    else made.push({ id: freeGroupId(all, `chain-${part.chainId}`), parts: [part], color: nextColor(all), detail: group.detail, foldLayer: group.foldLayer });
  });
  return { ...params, groups: params.groups.flatMap((g) => (g === group ? made : [g])) };
}
/** Takes a group out of the picture. The last group stays: a picture needs something to draw. */
export function hideGroup(params: MoleculePartParams, groupId: string): MoleculePartParams {
  return params.groups.length < 2 ? params : { ...params, groups: params.groups.filter((g) => g.id !== groupId) };
}
/** Draws a hidden chain again, as a group of its own with the Detail and fold layer of the first group. */
export function showChain(params: MoleculePartParams, chainId: string): MoleculePartParams {
  const like = params.groups[0];
  const group: MoleculeGroup = {
    id: freeGroupId(params.groups, `chain-${chainId}`),
    parts: [{ chainId }],
    color: nextColor(params.groups),
    detail: like?.detail ?? 6,
    foldLayer: like?.foldLayer ?? 'auto',
  };
  return { ...params, groups: [...params.groups, group] };
}

/**
 * Settings for another assembly or model of the same file: the groups of the chains that are still there keep
 * their look, new chains (the copies of an assembly) get the default one.
 */
export function paramsForStructure(file: Pick<MoleculeFile, 'model' | 'structure'>, before: MoleculePartParams, assembly: string | undefined): MoleculePartParams {
  const fresh = defaultMoleculeParams(file, { assembly });
  const there = new Set(chainRows(shownStructure(file.model, assembly)).map((c) => c.id));
  const kept = before.groups.map((g) => ({ ...g, parts: g.parts.filter((p) => there.has(p.chainId)) })).filter((g) => g.parts.length > 0);
  const named = new Set(before.groups.flatMap((g) => g.parts.map((p) => p.chainId)));
  const groups = [...kept];
  // a chain that was hidden stays hidden; one that is new is drawn
  for (const g of fresh.groups) {
    if (g.parts.some((p) => named.has(p.chainId))) continue;
    groups.push({ ...g, id: freeGroupId(groups, g.id), color: nextColor(groups), detail: before.groups[0]?.detail ?? g.detail, foldLayer: before.groups[0]?.foldLayer ?? g.foldLayer });
  }
  const { assembly: _was, ...rest } = before;
  return { ...rest, structureAssetId: fresh.structureAssetId, model: fresh.model, ...(assembly === undefined ? {} : { assembly }), groups: groups.length ? groups : fresh.groups };
}

// ---- views -------------------------------------------------------------------------------------------

const rotY = (a: number): Turn => [[Math.cos(a), 0, Math.sin(a)], [0, 1, 0], [-Math.sin(a), 0, Math.cos(a)]];
const rotX = (a: number): Turn => [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
const rotZ = (a: number): Turn => [[Math.cos(a), -Math.sin(a), 0], [Math.sin(a), Math.cos(a), 0], [0, 0, 1]];

/** Keeps a turn that was multiplied many times an exact rotation. */
function tidy(t: Turn): Turn {
  const unit = (v: number[]): [number, number, number] => {
    const n = Math.hypot(v[0], v[1], v[2]);
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const a = unit(t[0]);
  const d = t[1][0] * a[0] + t[1][1] * a[1] + t[1][2] * a[2];
  const b = unit([t[1][0] - d * a[0], t[1][1] - d * a[1], t[1][2] - d * a[2]]);
  return [a, b, [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]];
}

/**
 * A turn made by hand, added to the turns before it. Angles in radians: `right` brings the front of the molecule
 * to the right, `down` brings it down, `inPage` turns the picture counterclockwise. A molecule that is kept
 * upright only turns about the direction that was upright in the view it started from (across the membrane),
 * whatever side it is seen from now.
 */
export function turnedByHand(hand: Turn, by: { right?: number; down?: number; inPage?: number }, upright = false): Turn {
  if (upright) return tidy(combineTurns(hand, rotY(by.right ?? 0)));
  return tidy(combineTurns(rotZ(by.inPage ?? 0), combineTurns(rotX(by.down ?? 0), combineTurns(rotY(by.right ?? 0), hand))));
}

export type StandardView = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';
/** The six views, counted from the starting view. */
export const STANDARD_VIEWS: ReadonlyArray<{ id: StandardView; label: string; title: string; turn: Turn }> = [
  { id: 'front', label: 'Front', title: 'The view you started from', turn: NO_TURN },
  { id: 'back', label: 'Back', title: 'From behind', turn: rotY(Math.PI) },
  { id: 'left', label: 'Left', title: 'From the left side', turn: rotY(Math.PI / 2) },
  { id: 'right', label: 'Right', title: 'From the right side', turn: rotY(-Math.PI / 2) },
  { id: 'top', label: 'Top', title: 'From above', turn: rotX(Math.PI / 2) },
  { id: 'bottom', label: 'Bottom', title: 'From below', turn: rotX(-Math.PI / 2) },
];
/** The standard view a hand turn is, if it is one. */
export function standardViewOf(hand: Turn): StandardView | null {
  const same = (t: Turn): boolean => t.every((row, i) => row.every((v, j) => Math.abs(v - hand[i][j]) < 1e-6));
  return STANDARD_VIEWS.find((v) => same(v.turn))?.id ?? null;
}
/** The view of a molecule: the view it starts from, turned by hand about its middle. */
export function handView(start: StructureView, hand: Turn): StructureView {
  return turnView(start, hand);
}

/** The view that stands a molecule in the membrane that was found: the membrane lies flat, seen from the side. */
export function membraneView(shown: StructureModel, slab: Pick<MembraneSlab, 'normal'>): StructureView {
  return orientView(shown, { up: slab.normal });
}
/**
 * How much to trust a membrane that was found. The search always gives an answer; when another direction scores
 * nearly as well, no band of oily residues stands out and the protein may not sit in a membrane at all.
 */
export function membraneIsWeak(slab: Pick<MembraneSlab, 'score' | 'rivalScore'>): boolean {
  return slab.score <= 0 || (slab.rivalScore !== null && slab.rivalScore > 0.85 * slab.score);
}
/** Half the thickness of the band shown for a membrane, Å. A standard one: the thickness that was found is not to be trusted. */
export const MEMBRANE_HALF = 15;

// ---- the picture's place, and the line drawing shown while a large molecule is turned --------------------

/** As `drawStructure` places a picture: room around the atom centers, Å for the atoms and mm for the lines. */
const MARGIN = { angstrom: 2, mm: 1 };
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

export interface MoleculeSketchSource {
  /** One line per chain that is drawn: its residues' middle atoms (x, y, z in the frame of the file), and where a new stroke begins. */
  lines: { color: string; xyz: Float64Array; starts: number[] }[];
  /** Every atom that counts for the box of the picture: x, y, z. */
  box: Float64Array;
}
export function sketchSource(shown: StructureModel, params: Pick<MoleculePartParams, 'groups' | 'ions'>): MoleculeSketchSource {
  const { x, y, z } = shown.atoms;
  const lines: MoleculeSketchSource['lines'] = [];
  for (const chain of shown.chains) {
    const group = params.groups.find((g) => g.parts.some((p) => p.chainId === chain.id));
    if (!group) continue;
    const n = chain.residueEnd - chain.residueStart;
    const xyz = new Float64Array(3 * n);
    const starts: number[] = [];
    const reach = chain.kind === 'protein' ? 4.4 : 8.5;
    for (let i = 0; i < n; i++) {
      const a = shown.residues[chain.residueStart + i].anchor;
      xyz.set([x[a], y[a], z[a]], 3 * i);
      if (i === 0 || Math.hypot(xyz[3 * i] - xyz[3 * i - 3], xyz[3 * i + 1] - xyz[3 * i - 2], xyz[3 * i + 2] - xyz[3 * i - 1]) > reach) starts.push(i);
    }
    lines.push({ color: group.color, xyz, starts });
  }
  // the box of a picture holds all chains, also hidden ones, and the ions when they are drawn
  const counted = shown.residues.filter((r) => r.chain >= 0 || shown.heteroStart === 0 || (params.ions && r.kind === 'ion'));
  const box = new Float64Array(3 * counted.reduce((sum, r) => sum + r.atomEnd - r.atomStart, 0));
  let at = 0;
  for (const r of counted) for (let a = r.atomStart; a < r.atomEnd; a++) box.set([x[a], y[a], z[a]], 3 * at++);
  return { lines, box };
}

export interface ScreenBox {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** The farthest any atom is from the middle of the view, Å: the same from every side. */
  reach: number;
}
export function screenBox(source: MoleculeSketchSource, view: StructureView): ScreenBox {
  const [a, b, c] = view.turn;
  const s = view.shift;
  const out: ScreenBox = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity, reach: 0 };
  const p = source.box;
  for (let i = 0; i < p.length; i += 3) {
    const u = a[0] * p[i] + a[1] * p[i + 1] + a[2] * p[i + 2] + s[0];
    const v = -(b[0] * p[i] + b[1] * p[i + 1] + b[2] * p[i + 2] + s[1]);
    const w = c[0] * p[i] + c[1] * p[i + 1] + c[2] * p[i + 2] + s[2];
    if (u < out.u0) out.u0 = u;
    if (u > out.u1) out.u1 = u;
    if (v < out.v0) out.v0 = v;
    if (v > out.v1) out.v1 = v;
    const far = u * u + v * v + w * w;
    if (far > out.reach) out.reach = far;
  }
  out.reach = Math.sqrt(out.reach);
  return out;
}

/** Where a picture lies: its size in mm, its scale, and where the middle of the view falls in it. */
export interface PicturePlace {
  widthMm: number;
  heightMm: number;
  /** mm for one Å. */
  scale: number;
  /** The middle of the view (u = 0, v = 0), mm from the left and top edge of the picture. */
  left: number;
  top: number;
}
/** The place a picture of this size has, worked out as the drawing method does it. */
export function picturePlace(box: ScreenBox, size: MoleculePartParams['size']): PicturePlace {
  const wide = box.u1 - box.u0 + 2 * MARGIN.angstrom;
  const high = box.v1 - box.v0 + 2 * MARGIN.angstrom;
  const scale = 'widthMm' in size ? (round3(size.widthMm) - 2 * MARGIN.mm) / wide : size.mmPerAngstrom;
  const widthMm = 'widthMm' in size ? round3(size.widthMm) : round3(wide * scale + 2 * MARGIN.mm);
  const heightMm = round3(high * scale + 2 * MARGIN.mm);
  return { widthMm, heightMm, scale, left: widthMm / 2 - ((box.u0 + box.u1) / 2) * scale, top: heightMm / 2 - ((box.v0 + box.v1) / 2) * scale };
}
/** The same of a picture that was drawn. */
export function drawnPlace(drawing: { widthMm: number; heightMm: number; frame?: { scale: number; left: number; top: number } }): PicturePlace | null {
  return drawing.frame ? { widthMm: drawing.widthMm, heightMm: drawing.heightMm, ...drawing.frame } : null;
}

/** The chains as lines on the screen, in Å from the middle of the view (u to the right, v down). */
export function sketchPaths(source: MoleculeSketchSource, view: StructureView): { color: string; d: string }[] {
  const [a, b] = view.turn;
  const s = view.shift;
  return source.lines.map(({ color, xyz, starts }) => {
    let d = '';
    let next = 0;
    for (let i = 0; i < xyz.length / 3; i++) {
      const [px, py, pz] = [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]];
      const u = a[0] * px + a[1] * py + a[2] * pz + s[0];
      const v = -(b[0] * px + b[1] * py + b[2] * pz + s[1]);
      const move = starts[next] === i;
      if (move) next++;
      d += `${move ? 'M' : 'L'}${u.toFixed(1)} ${v.toFixed(1)}`;
    }
    return { color, d };
  });
}

// ---- size --------------------------------------------------------------------------------------------

export const SIZE_LIMITS = { widthMm: { min: 5, max: 500 }, mmPerAngstrom: { min: 0.005, max: 5 } } as const;
export type SizeKept = 'scale' | 'width';
export const sizeKept = (size: MoleculePartParams['size']): SizeKept => ('widthMm' in size ? 'width' : 'scale');

/** The size that gives the picture as it is now, kept the other way when the molecule is turned. */
export function sizeKeeping(kept: SizeKept, place: Pick<PicturePlace, 'widthMm' | 'scale'>): MoleculePartParams['size'] {
  return kept === 'width' ? { widthMm: round3(place.widthMm) } : { mmPerAngstrom: place.scale };
}
/** A width typed by the user: in this view the picture gets it, whatever is kept afterward. */
export function sizeForWidth(size: MoleculePartParams['size'], widthMm: number, box: ScreenBox): MoleculePartParams['size'] {
  const width = round3(clamp(widthMm, SIZE_LIMITS.widthMm.min, SIZE_LIMITS.widthMm.max));
  return 'widthMm' in size ? { widthMm: width } : { mmPerAngstrom: picturePlace(box, { widthMm: width }).scale };
}
/** A scale typed by the user, in the same way. */
export function sizeForScale(size: MoleculePartParams['size'], mmPerAngstrom: number, box: ScreenBox): MoleculePartParams['size'] {
  const scale = clamp(mmPerAngstrom, SIZE_LIMITS.mmPerAngstrom.min, SIZE_LIMITS.mmPerAngstrom.max);
  return 'widthMm' in size ? { widthMm: clamp(picturePlace(box, { mmPerAngstrom: scale }).widthMm, SIZE_LIMITS.widthMm.min, SIZE_LIMITS.widthMm.max) } : { mmPerAngstrom: scale };
}
/** mm with three decimals, as sizes are written everywhere. */
export const mm3 = (v: number): string => v.toFixed(3);
/** mm per Å with four decimals: at 0.4 mm per Å the last one is a thousandth of a millimeter over 10 Å. */
export const scale4 = (v: number): string => v.toFixed(4);

/** How many ions a structure has: single atoms that are not part of a chain. */
export function ionCount(shown: StructureModel): number {
  return shown.residues.slice(shown.heteroStart).filter((r) => r.kind === 'ion').length;
}

// ---- the cut-away ---------------------------------------------------------------------------------------

export const CUT_SHAPES = ['box', 'oval', 'hourglass', 'candlestick'] as const;
export const CUT_SHAPE_NAMES: Record<CutShape, string> = { box: 'Box', oval: 'Oval', hourglass: 'Hourglass', candlestick: 'Candlestick' };
/** Shapes with narrow places, whose width the Waist setting gives. */
export const cutHasWaist = (shape: CutShape | undefined): boolean => shape === 'hourglass' || shape === 'candlestick';
export type CutShape = (typeof CUT_SHAPES)[number];
/** The waist of an hourglass when none is given, as the drawing method has it. */
export const CUT_WAIST = 0.3;

const share = (v: number): number => Math.round(Math.max(0, Math.min(1, v)) * 100) / 100;

/**
 * The settings with this cut, or without one. Numbers are kept to whole percent, the sides of the window in
 * order, and what says nothing is left out: a side at the edge of the molecule, the shape of a box, the waist
 * of a shape that has none, half of a box (which is a box), an empty list of chains.
 */
export function withCut(params: MoleculePartParams, cut: MoleculeCut | null): MoleculePartParams {
  const { cut: _before, ...rest } = params;
  return cut ? { ...rest, cut: tidyCut(cut) } : rest;
}
function tidyCut(cut: MoleculeCut): MoleculeCut {
  const [left, right] = [share(Math.min(cut.left ?? 0, cut.right ?? 1)), share(Math.max(cut.left ?? 0, cut.right ?? 1))];
  const [top, bottom] = [share(Math.min(cut.top ?? 0, cut.bottom ?? 1)), share(Math.max(cut.top ?? 0, cut.bottom ?? 1))];
  const shape = cut.shape ?? 'box';
  return {
    depth: share(cut.depth),
    ...(left > 0 || right < 1 ? { left, right } : {}),
    ...(top > 0 || bottom < 1 ? { top, bottom } : {}),
    ...(shape !== 'box' ? { shape } : {}),
    ...(cutHasWaist(shape) && cut.waist !== undefined && share(cut.waist) !== CUT_WAIST ? { waist: Math.max(0.05, share(cut.waist)) } : {}),
    ...(shape !== 'box' && cut.half ? { half: cut.half } : {}),
    ...(cut.chains?.length ? { chains: [...cut.chains] } : {}),
  };
}

/** Where things lie in a molecule as it is seen, as shares of the box around it: across, down, and into the depth. */
interface SeenBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
function seen(shown: StructureModel, view: StructureView): { deep: number; chains: Map<string, SeenBox & { residues: number }>; ions: { x: number; y: number; depth: number }[] } | null {
  const screen = projectStructure(shown, view);
  const box = screenBounds(shown, screen);
  if (!box || !(box.w1 > box.w0) || !(box.u1 > box.u0) || !(box.v1 > box.v0)) return null;
  const at = (a: number) => ({ x: (screen.u[a] - box.u0) / (box.u1 - box.u0), y: (screen.v[a] - box.v0) / (box.v1 - box.v0), depth: (box.w1 - screen.w[a]) / (box.w1 - box.w0) });
  const chains = new Map<string, SeenBox & { residues: number }>();
  for (const c of shown.chains) {
    const row = chains.get(c.id) ?? { left: 1, right: 0, top: 1, bottom: 0, residues: 0 };
    row.residues += c.residueEnd - c.residueStart;
    for (const r of shown.residues.slice(c.residueStart, c.residueEnd))
      for (let a = r.atomStart; a < r.atomEnd; a++) {
        const p = at(a);
        row.left = Math.min(row.left, p.x);
        row.right = Math.max(row.right, p.x);
        row.top = Math.min(row.top, p.y);
        row.bottom = Math.max(row.bottom, p.y);
      }
    chains.set(c.id, row);
  }
  const ions = shown.residues.slice(shown.heteroStart).filter((r) => r.kind === 'ion').map((r) => at(r.atomStart));
  return { deep: box.w1 - box.w0, chains, ions };
}
const within = (p: { x: number; y: number }, b: SeenBox): boolean => p.x >= b.left && p.x <= b.right && p.y >= b.top && p.y <= b.bottom;
const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * The cut a molecule begins with: a window in its largest chain that is drawn. With ions inside that chain it is
 * an hourglass around them, as deep as they lie: a pore. Without ions it is an oval in the middle of the chain,
 * half as deep as the molecule.
 */
export function startCut(shown: StructureModel, params: Pick<MoleculePartParams, 'view' | 'groups'>): MoleculeCut {
  const facts = seen(shown, params.view);
  const drawn = new Set(params.groups.flatMap((g) => g.parts.map((p) => p.chainId)));
  const largest = facts && [...facts.chains].filter(([id]) => drawn.has(id)).sort((a, b) => b[1].residues - a[1].residues)[0];
  if (!facts || !largest) return tidyCut({ depth: 0.5, shape: 'oval' });
  const [id, box] = largest;
  const [wide, tall] = [box.right - box.left, box.bottom - box.top];
  const chains = facts.chains.size > 1 ? { chains: [id] } : {};
  const ions = facts.ions.filter((p) => within(p, box));
  if (ions.length) {
    const [x, y] = [mean(ions.map((p) => p.x)), mean(ions.map((p) => p.y))];
    // as far below the ions as the chain reaches above them, so that the waist is where they are
    const half = Math.max(0.1 * tall, Math.min(y - box.top, box.bottom - y));
    return tidyCut({ depth: mean(ions.map((p) => p.depth)), left: x - 0.17 * wide, right: x + 0.17 * wide, top: y - half, bottom: y + half, shape: 'hourglass', ...chains });
  }
  const [x, y] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  return tidyCut({ depth: 0.5, left: x - 0.2 * wide, right: x + 0.2 * wide, top: y - 0.25 * tall, bottom: y + 0.25 * tall, shape: 'oval', ...chains });
}

/**
 * What a cut needs to know about a molecule as it is seen: how deep it is from front to back (Å), and the depth
 * of a cut that goes through the middle of its ions (a share, as in `MoleculeCut`), or null without ions. With
 * a window, only the ions that are seen inside it count, if there are any.
 */
export function cutFacts(shown: StructureModel, view: StructureView, cut?: MoleculeCut): { deepAngstrom: number; throughIons: number | null } {
  const facts = seen(shown, view);
  if (!facts) return { deepAngstrom: 0, throughIons: null };
  const window: SeenBox = { left: Math.min(cut?.left ?? 0, cut?.right ?? 1), right: Math.max(cut?.left ?? 0, cut?.right ?? 1), top: Math.min(cut?.top ?? 0, cut?.bottom ?? 1), bottom: Math.max(cut?.top ?? 0, cut?.bottom ?? 1) };
  const inside = facts.ions.filter((p) => within(p, window));
  const ions = inside.length ? inside : facts.ions;
  return { deepAngstrom: facts.deep, throughIons: ions.length ? share(mean(ions.map((p) => p.depth))) : null };
}

// ---- what the file says ---------------------------------------------------------------------------------

/** The default name of a molecule: its file's name without the endings. */
export function moleculeNameFromFile(fileName: string): string {
  return fileName.replace(/(\.(pdb|ent|cif|mmcif|txt|gz))+$/i, '') || 'Molecule';
}

/** What was left out when the file was read, and what the reader noticed: plain sentences. */
export function readerNotes(model: StructureModel): string[] {
  const c = model.counts;
  const n = (count: number, one: string, many: string): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : many}`;
  const left = [
    c.waterAtoms ? n(c.waterAtoms, 'water atom', 'water atoms') : '',
    c.hydrogens ? n(c.hydrogens, 'hydrogen', 'hydrogens') : '',
    c.alternateAtoms ? `${n(c.alternateAtoms, 'atom', 'atoms')} of second positions` : '',
    c.repeatedAtoms ? n(c.repeatedAtoms, 'repeated atom', 'repeated atoms') : '',
  ].filter(Boolean);
  const listed = left.length > 1 ? `${left.slice(0, -1).join(', ')} and ${left[left.length - 1]}` : left[0];
  return [
    ...(listed ? [`Not read: ${listed}.`] : []),
    ...(c.withoutCa ? [`${n(c.withoutCa, 'residue has', 'residues have')} no Cα atom and cannot be part of a ribbon.`] : []),
    ...model.warnings.map((w) => (/[.!?]$/.test(w) ? w : `${w}.`)),
  ];
}

/** Where a molecule comes from and its license, before it is in a project: the words `describePart` gives. */
export function describeNewMolecule(source: StructureSource, params: MoleculePartParams): Pick<PartOrigin, 'credit' | 'license' | 'reference' | 'entryDoi' | 'emdbId'> {
  const part: MoleculePart = {
    type: 'molecule',
    id: 'new',
    name: '',
    place: { xMm: 0, yMm: 0 },
    params,
    source,
    drawing: { assetId: '', method: STRUCTURE_DRAWING_METHOD, version: STRUCTURE_DRAWING_VERSION, inputsHash: '', widthMm: 1, heightMm: 1 },
  };
  return describePart({ assets: [] }, part);
}

// ---- in a project --------------------------------------------------------------------------------------

export const newIllustrationId = (): string => `illustration-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** The molecule a panel shows, with its drawing; null for any other panel. */
export function moleculeOfPanel(ws: Pick<SigCurveWorkspace, 'illustrations'>, panel: Pick<LayoutPanel, 'content'> | undefined): { illustration: Illustration; part: MoleculePart } | null {
  const c = panel?.content;
  const illustration = c?.kind === 'illustration' ? findIllustration(ws, c.illustrationId) : undefined;
  const part = illustration?.parts.find((p) => p.type === 'molecule');
  return illustration && part ? { illustration, part } : null;
}

/** The panel that just holds a picture of this size, with the strip for its letter and its title, if it has one. */
export function illustrationPanelSize(layout: LayoutSpec, picture: { widthMm: number; heightMm: number }, title?: LayoutPanel['title']): { widthMm: number; heightMm: number } {
  const probe: LayoutPanel = { id: '__probe__', plotId: '', xMm: 0, yMm: 0, widthMm: picture.widthMm, heightMm: 1000, content: { kind: 'illustration', illustrationId: '__probe__' }, ...(title ? { title } : {}) };
  const strip = 1000 - figurePanelContentRect(layout, probe, new Map([['__probe__', 'a']])).h;
  // the strip is at most 40% of a panel's height (60% with a title)
  const most = title ? 0.6 : 0.4;
  const tall = strip <= most * (picture.heightMm + strip) ? picture.heightMm + strip : picture.heightMm / (1 - most);
  const up = (v: number): number => Math.ceil(v * 10 - 1e-6) / 10;
  return { widthMm: up(picture.widthMm), heightMm: up(tall) };
}

export interface NewMolecule {
  file: MoleculeFile;
  params: MoleculePartParams;
  name: string;
  /** The picture of these very settings, when the preview has drawn it. */
  drawn?: MoleculeDrawing;
  /** Keep the structure and its file out of the project. */
  pictureOnly?: boolean;
}
/**
 * The project with a new drawing that holds this molecule, its page the size of the picture. The panel that
 * shows it has to be added in the same step: a drawing without a panel is taken out again.
 */
export function withNewMolecule(ws: SigCurveWorkspace, illustrationId: string, made: NewMolecule): SigCurveWorkspace {
  const drawn = made.drawn ?? drawMolecule(made.file.model, made.params, conformationModels(ws, made.params));
  const name = made.name.trim() || moleculeNameFromFile(made.file.source.fileName);
  const page = addIllustration(ws, { id: illustrationId, name, widthMm: drawn.facts.widthMm, heightMm: drawn.facts.heightMm });
  const added = addMolecule(page, illustrationId, made.file, made.params, { name, drawn });
  return made.pictureOnly ? keepPictureOnly(added.workspace, illustrationId, added.partId) : added.workspace;
}

export interface MoleculeAt {
  illustrationId: string;
  partId: string;
}

/**
 * After a picture changed its size: a drawing that holds only this molecule gets the picture's size as its
 * page, and a panel that just held the old picture just holds the new one. A panel the user made larger stays,
 * unless the picture no longer fits in it. Panels in a layout grid keep their cells.
 */
function fitToPicture(ws: SigCurveWorkspace, at: MoleculeAt, before: { widthMm: number; heightMm: number }): SigCurveWorkspace {
  const d = findIllustration(ws, at.illustrationId);
  const part = d?.parts.find((p) => p.id === at.partId);
  if (!d || part?.type !== 'molecule' || d.parts.length !== 1) return ws;
  const { widthMm, heightMm } = part.drawing;
  let next = changeIllustration(ws, d.id, { widthMm, heightMm });
  if (part.place.xMm !== widthMm / 2 || part.place.yMm !== heightMm / 2) next = changePart(next, d.id, part.id, { place: { ...part.place, xMm: widthMm / 2, yMm: heightMm / 2 } });
  if (widthMm === before.widthMm && heightMm === before.heightMm) return next;
  const layouts = next.layouts.map((l) => {
    if (l.template || !l.panels.some((p) => p.content?.kind === 'illustration' && p.content.illustrationId === d.id)) return l;
    const sized = {
      ...l,
      panels: l.panels.map((p) => {
        if (p.content?.kind !== 'illustration' || p.content.illustrationId !== d.id || p.unplaced) return p;
        const was = illustrationPanelSize(l, before, p.title);
        const now = illustrationPanelSize(l, { widthMm, heightMm }, p.title);
        const exact = Math.abs(p.widthMm - was.widthMm) < 0.11 && Math.abs(p.heightMm - was.heightMm) < 0.11;
        const w = exact ? now.widthMm : Math.max(p.widthMm, now.widthMm);
        const h = exact ? now.heightMm : Math.max(p.heightMm, now.heightMm);
        return w === p.widthMm && h === p.heightMm ? p : { ...p, widthMm: w, heightMm: h };
      }),
    };
    // a picture that became taller may reach under the page: the page grows with it
    return sized.panels.reduce((page, p, i) => (p !== l.panels[i] ? pageHoldingPanel(page, p.id) : page), sized);
  });
  return layouts.some((l, i) => l !== next.layouts[i]) ? { ...next, layouts } : next;
}

export interface MoleculeEdit {
  params: MoleculePartParams;
  name: string;
  /** The picture of these very settings, when the preview has drawn it. */
  drawn?: MoleculeDrawing;
  /** The file as it was read again: for another model, or to link it. */
  read?: MoleculeFile;
  /** The file itself, to put a structure that was taken out back into the project. Checked by its hash. */
  link?: { name: string; bytes: Uint8Array };
  /** Keep the structure and its file out of the project afterward. */
  pictureOnly: boolean;
}
/**
 * The settings of the Molecule dialog, put into the project. The picture is drawn again only when something it
 * depends on changed. `changed` is false, and the project the same object, when nothing changed at all.
 */
export function withMoleculeEdit(ws: SigCurveWorkspace, at: MoleculeAt, edit: MoleculeEdit): { workspace: SigCurveWorkspace; changed: boolean; redrawn: boolean } {
  const before = findIllustration(ws, at.illustrationId)?.parts.find((p) => p.id === at.partId);
  if (before?.type !== 'molecule') throw new Error('This molecule is not in the project any more');
  let next = edit.link ? linkOriginalFile(ws, at.illustrationId, at.partId, moleculeFileInput(edit.link.name, edit.link.bytes), edit.read) : ws;
  // a setting that was taken away (the cut, the assembly) has to be named, or the old one would stay
  const { structureAssetId: _same, ...settings } = edit.params;
  const gone: MoleculeChange = Object.fromEntries(Object.keys(before.params).filter((k) => !(k in edit.params)).map((k) => [k, undefined]));
  const change: MoleculeChange = { ...gone, ...settings };
  const made = changeMolecule(next, at.illustrationId, at.partId, change, edit.drawn, edit.read);
  next = made.workspace;
  const name = edit.name.trim() || before.name;
  if (name !== before.name) {
    next = changePart(next, at.illustrationId, at.partId, { name });
    if (findIllustration(next, at.illustrationId)!.parts.length === 1) next = changeIllustration(next, at.illustrationId, { name });
  }
  next = fitToPicture(next, at, before.drawing);
  if (edit.pictureOnly) next = keepPictureOnly(next, at.illustrationId, at.partId);
  const key = (w: SigCurveWorkspace): string => JSON.stringify([w.illustrations, (w.assets ?? []).map((a) => a.id)]);
  return key(next) === key(ws) ? { workspace: ws, changed: false, redrawn: false } : { workspace: next, changed: true, redrawn: made.redrawn };
}

/** Draws a molecule again with the current method (its picture was made by an older one, or is missing). */
export function withUpdatedDrawing(ws: SigCurveWorkspace, at: MoleculeAt): SigCurveWorkspace {
  const before = findIllustration(ws, at.illustrationId)?.parts.find((p) => p.id === at.partId);
  if (before?.type !== 'molecule') return ws;
  return fitToPicture(updateMolecule(ws, at.illustrationId, at.partId), at, before.drawing);
}

/** A new name for a molecule, and for its drawing when it is the only part. */
export function withMoleculeName(ws: SigCurveWorkspace, at: MoleculeAt, name: string): SigCurveWorkspace {
  const d = findIllustration(ws, at.illustrationId);
  const part = d?.parts.find((p) => p.id === at.partId);
  if (!d || !part || !name.trim() || name.trim() === part.name) return ws;
  const next = changePart(ws, d.id, part.id, { name: name.trim() });
  return d.parts.length === 1 ? changeIllustration(next, d.id, { name: name.trim() }) : next;
}

/** The page made taller when this panel reaches under its bottom margin: an illustration keeps its real size. */
export function pageHoldingPanel(layout: LayoutSpec, panelId: string): LayoutSpec {
  const p = layout.panels.find((q) => q.id === panelId);
  if (!p || p.unplaced || layout.template) return layout;
  const needed = Math.ceil((p.yMm + p.heightMm + (layout.marginMm?.bottom ?? 4)) * 10 - 1e-6) / 10;
  return needed > layout.heightMm ? { ...layout, heightMm: needed } : layout;
}

/** Sizes the panel so that it just holds the picture. Not in a layout grid, where a panel has its cell. */
export function fitPanelToPicture(layout: LayoutSpec, panelId: string, picture: { widthMm: number; heightMm: number }): LayoutSpec {
  if (layout.template) return layout;
  return pageHoldingPanel({ ...layout, panels: layout.panels.map((p) => (p.id === panelId ? { ...p, ...illustrationPanelSize(layout, picture, p.title) } : p)) }, panelId);
}
