/**
 * Editing a molecule beyond its settings: pieces that are moved, turned or hidden, pieces added by hand, and
 * conformations. Every function takes a project and returns a new one; nothing given is changed. Errors are
 * sentences for the user.
 *
 *     const { workspace, pieceId } = addPiece(ws, id, partId, { name: 'Domain II', part: { chainId: 'A', first: { number: 120 }, last: { number: 240 } } });
 *     next = movePiece(workspace, id, partId, pieceId, { byMm: [6, -2], rollDeg: 20 }).workspace;   // pulled out and turned
 *     next = addAddedPiece(next, id, partId, { type: 'tail', from: { chainId: 'A', number: 400 }, residues: 30 }).workspace;
 *     next = piecesBackToStructure(next, id, partId).workspace;                                      // the picture as it was
 *
 *     const added = addConformation(ws, id, partId, readMoleculeFile(other), { name: 'Open', on: [{ chainId: 'A', first: { number: 1 }, last: { number: 90 } }] });
 *     next = changeMolecule(added.workspace, id, partId, { conformation: added.conformationId }).workspace;
 *
 * The structure itself is never changed. What differs from it is read from the stored places and written into
 * the Source part (`describePart`).
 */

import type { MoleculeAddedPiece, MoleculeConformation, MoleculePart, MoleculePartParams, MoleculePiece, MoleculePiecePlace, MoleculeRange } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { buildAssembly } from '../structure/assembly.js';
export { ADDED_PIECE_COLORS } from '../structure/draw-added.js';
import { combineTurns, NO_MOVE, NO_TURN, turnPoint, type Turn, type Vec3 } from '../structure/geometry.js';
import { fitPoints, pairResidues, residueMovement } from '../structure/match.js';
import { atomPosition, moveStructure, type StructureModel } from '../structure/model.js';
import { inRange, rangeText, resolveRange } from '../structure/ranges.js';
import { withContentAssets, withoutUnusedAssets } from './content-assets.js';
import { renamedStructure, type MoleculeDrawing, type MoleculeFile } from './molecule.js';
import { pageToPart } from './part-geometry.js';
import { changeMolecule, illustrationOf, isMolecule, moleculeStructure, partOf, readModelOfFile, withIllustration } from './project.js';

type Changed = { workspace: SigCurveWorkspace; redrawn: boolean };

/**
 * The piece that holds a residue, for a screen where a click on a molecule picks "the piece under the pointer":
 * every chain is a piece there, though only those that were changed are written down. When no piece holds the
 * residue, its whole chain becomes one (`made`); the picture stays the same.
 */
export function pieceWith(ws: SigCurveWorkspace, illustrationId: string, partId: string, residue: { chainId: string; number: number; insertion?: string }): { workspace: SigCurveWorkspace; pieceId: string; made: boolean } {
  const part = molecule(ws, illustrationId, partId);
  const held = part.params.pieces?.find((p) => inRange(p.part, { chain: 0, insertion: '', ...residue }));
  if (held) return { workspace: ws, pieceId: held.id, made: false };
  return { ...addPiece(ws, illustrationId, partId, { part: { chainId: residue.chainId } }), made: true };
}

function molecule(ws: SigCurveWorkspace, illustrationId: string, partId: string): MoleculePart {
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  return part;
}
/**
 * The size setting that keeps the scale of the picture as it is. A molecule that was given a width would shrink
 * as a whole when a piece is pulled out of it or a tail is added, since its picture gets wider; with its scale
 * kept, only the picture grows.
 */
function scaleKept(part: MoleculePart): Pick<MoleculePartParams, 'size'> | Record<string, never> {
  const scale = part.drawing.frame?.scale;
  return 'widthMm' in part.params.size && scale ? { size: { mmPerAngstrom: scale } } : {};
}
/** The next id of a list whose ids end in a number: one above the highest there is. */
const nextId = (prefix: string, ids: readonly string[]): string => `${prefix}-${1 + Math.max(0, ...ids.map((id) => Number(/-(\d+)$/.exec(id)?.[1] ?? 0)))}`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const round = (n: number, digits: number): number => Math.round(n * 10 ** digits) / 10 ** digits + 0;

// ---------------------------------------------------------------------------------------------- pieces

/** The place of a piece in the conformation that is shown, or in the one named ('' is the first structure). */
export function piecePlace(params: MoleculePartParams, pieceId: string, conformationId: string | undefined = params.conformation): MoleculePiecePlace {
  const c = conformationId ? params.conformations?.find((x) => x.id === conformationId) : undefined;
  const { turn, shift, scale } = (c ? c.pieces?.find((p) => p.id === pieceId) : params.pieces?.find((p) => p.id === pieceId)) ?? {};
  return { id: pieceId, ...(turn ? { turn } : {}), ...(shift ? { shift } : {}), ...(scale !== undefined ? { scale } : {}) };
}

/** Makes a chain or a stretch of one a piece: something that can be moved, turned, hidden or given its own look. */
export function addPiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, piece: { name?: string; part: MoleculeRange }): { workspace: SigCurveWorkspace; pieceId: string } {
  const part = molecule(ws, illustrationId, partId);
  const model = moleculeStructure(ws, part);
  const whole = part.params.assembly === undefined ? model : buildAssembly(model, part.params.assembly);
  const found = resolveRange(whole, piece.part);
  if (found.status === 'none') throw new Error(found.message);
  const pieces = part.params.pieces ?? [];
  const pieceId = nextId('piece', pieces.map((p) => p.id));
  const made: MoleculePiece = { id: pieceId, name: piece.name?.trim() || capital(rangeText(piece.part)), part: piece.part };
  return { workspace: changeMolecule(ws, illustrationId, partId, { pieces: [...pieces, made] }).workspace, pieceId };
}

export type PieceChange = Partial<Pick<MoleculePiece, 'name' | 'part' | 'turn' | 'shift' | 'scale' | 'detail' | 'foldLayer' | 'color' | 'hidden'>>;
export interface PieceOptions {
  /** Whose places to change: the id of a conformation, or '' for the first structure. Absent: the conformation that is shown. */
  conformation?: string;
  /** The picture, if these very settings were already drawn. */
  drawn?: MoleculeDrawing;
}

/**
 * Changes a piece; a field set to `undefined` is taken away. Its name, range and look are the same in every
 * conformation. Its place (turn, shift, scale) belongs to one conformation: the one that is shown, or the one
 * named in `options`.
 */
export function changePiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, pieceId: string, change: PieceChange, options: PieceOptions = {}): Changed {
  const part = molecule(ws, illustrationId, partId);
  const { params } = part;
  const pieces = params.pieces ?? [];
  const piece = pieces.find((p) => p.id === pieceId);
  if (!piece) throw new Error('This piece is not one of the molecule');
  const { turn, shift, scale, ...shared } = change;
  const places = (['turn', 'shift', 'scale'] as const).filter((k) => k in change);
  const conformationId = options.conformation ?? params.conformation ?? '';
  const c = conformationId ? params.conformations?.find((x) => x.id === conformationId) : undefined;
  if (conformationId && !c) throw new Error('This conformation is not one of the molecule');
  if (scale !== undefined && (!(scale > 0) || !Number.isFinite(scale))) throw new Error('The size of a piece has to be above zero');
  const placed = <T extends { turn?: Turn; shift?: Vec3; scale?: number }>(p: T): T => {
    const next = { ...p };
    for (const k of places) delete next[k];
    return { ...next, ...(turn && places.includes('turn') ? { turn } : {}), ...(shift && places.includes('shift') ? { shift } : {}), ...(scale !== undefined && places.includes('scale') ? { scale } : {}) };
  };
  const clean = <T extends object>(p: T): T => Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) as T;
  const nextPieces = pieces.map((p) => (p.id === pieceId ? clean({ ...(c ? p : placed(p)), ...shared }) : p));
  let conformations = params.conformations;
  if (c && places.length) {
    const own = placed(c.pieces?.find((p) => p.id === pieceId) ?? { id: pieceId });
    const rest = (c.pieces ?? []).filter((p) => p.id !== pieceId);
    const list = own.turn || own.shift || own.scale !== undefined ? [...rest, own] : rest;
    conformations = params.conformations!.map((x) => (x === c ? { ...x, pieces: list.length ? list : undefined } : x)).map((x) => clean(x));
  }
  return changeMolecule(ws, illustrationId, partId, { pieces: nextPieces, ...(conformations !== params.conformations ? { conformations } : {}), ...(places.length ? scaleKept(part) : {}) }, options.drawn);
}

export interface PieceMove {
  /** Pulled across the page, mm to the right and down. */
  byMm?: readonly [number, number];
  /** Turned in the plane of the page, degrees clockwise. */
  rollDeg?: number;
  /** Turned on its own in 3-D: about the upright of the page, and about the level. */
  spinDeg?: number;
  tiltDeg?: number;
  /** Made this many times larger. */
  scaleBy?: number;
}

/** The turn about an axis of the eye (x right, y up, z toward the viewer), written in the frame of the file. */
function turnInFile(view: Turn, axis: 'x' | 'y' | 'z', degrees: number): Turn {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  const eye: Turn = axis === 'z' ? [[c, -s, 0], [s, c, 0], [0, 0, 1]] : axis === 'y' ? [[c, 0, s], [0, 1, 0], [-s, 0, c]] : [[1, 0, 0], [0, c, -s], [0, s, c]];
  const back: Turn = [0, 1, 2].map((i) => [0, 1, 2].map((k) => view[k][i])) as Turn;
  return combineTurns(back, combineTurns(eye, view));
}

/**
 * Where a piece is after it was pulled, turned or resized as the page shows it: the drag of a mouse becomes a
 * shift in Å in the frame of the structure, whatever the view, the scale and the turn of the part are.
 */
export function movedPiecePlace(part: MoleculePart, from: MoleculePiecePlace, move: PieceMove): MoleculePiecePlace {
  const view = part.params.view.turn as Turn;
  let turn = (from.turn as Turn | undefined) ?? NO_TURN;
  let shift: Vec3 = from.shift ? [...from.shift] : [0, 0, 0];
  let scale = from.scale ?? 1;
  if (move.byMm) {
    const mm = part.drawing.frame?.scale;
    if (!mm) throw new Error('The picture of this molecule does not tell its scale. Update the drawing first');
    // across the page → across the picture as it lies there → Å on the screen (down is the eye's -y) → the file's frame
    const [dx, dy] = pageToPart({ ...part.place, xMm: 0, yMm: 0 }, [move.byMm[0], move.byMm[1]]);
    const back: Turn = [0, 1, 2].map((i) => [0, 1, 2].map((k) => view[k][i])) as Turn;
    const d = turnPoint(back, [dx / mm, -dy / mm, 0]);
    shift = [shift[0] + d[0], shift[1] + d[1], shift[2] + d[2]];
  }
  // clockwise on the page is against the eye's z; a mirrored part turns the other way
  if (move.rollDeg) turn = combineTurns(turnInFile(view, 'z', part.place.flipped ? move.rollDeg : -move.rollDeg), turn);
  if (move.spinDeg) turn = combineTurns(turnInFile(view, 'y', move.spinDeg), turn);
  if (move.tiltDeg) turn = combineTurns(turnInFile(view, 'x', move.tiltDeg), turn);
  if (move.scaleBy !== undefined) {
    if (!(move.scaleBy > 0) || !Number.isFinite(move.scaleBy)) throw new Error('The size of a piece has to be above zero');
    scale = Math.max(0.1, Math.min(10, scale * move.scaleBy));
  }
  const still = turn.every((row, i) => row.every((v, k) => Math.abs(v - NO_TURN[i][k]) < 1e-9));
  const there = shift.every((v) => Math.abs(v) < 5e-4);
  return {
    id: from.id,
    ...(still ? {} : { turn: turn.map((row) => row.map((v) => round(v, 9))) as Turn }),
    ...(there ? {} : { shift: shift.map((v) => round(v, 3)) as Vec3 }),
    ...(Math.abs(scale - 1) < 5e-4 ? {} : { scale: round(scale, 3) }),
  };
}

/** Pulls, turns or resizes a piece as the page shows it, in the conformation that is shown (or the one named). */
export function movePiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, pieceId: string, move: PieceMove, options: PieceOptions = {}): Changed {
  const part = molecule(ws, illustrationId, partId);
  const to = movedPiecePlace(part, piecePlace(part.params, pieceId, options.conformation ?? part.params.conformation), move);
  return changePiece(ws, illustrationId, partId, pieceId, { turn: to.turn, shift: to.shift, scale: to.scale }, options);
}

/**
 * Back to the structure: the piece with this id, or without an id every piece, is put where the structure has
 * it, at its real size, in the conformation that is shown (or the one named). Looks and hidden pieces stay.
 */
export function piecesBackToStructure(ws: SigCurveWorkspace, illustrationId: string, partId: string, pieceId?: string, options: PieceOptions = {}): Changed {
  const part = molecule(ws, illustrationId, partId);
  let next: Changed = { workspace: ws, redrawn: false };
  for (const p of part.params.pieces ?? []) {
    if (pieceId !== undefined && p.id !== pieceId) continue;
    const done = changePiece(next.workspace, illustrationId, partId, p.id, { turn: undefined, shift: undefined, scale: undefined }, { conformation: options.conformation });
    next = { workspace: done.workspace, redrawn: next.redrawn || done.redrawn };
  }
  return next;
}

/** Takes a piece away: its residues are again drawn in their place, as their group draws them. */
export function removePiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, pieceId: string): Changed {
  const { params } = molecule(ws, illustrationId, partId);
  const pieces = (params.pieces ?? []).filter((p) => p.id !== pieceId);
  const conformations = params.conformations?.map((c) => {
    if (!c.pieces?.some((p) => p.id === pieceId)) return c;
    const { pieces: own, ...rest } = c;
    const left = own!.filter((p) => p.id !== pieceId);
    return left.length ? { ...rest, pieces: left } : rest;
  });
  return changeMolecule(ws, illustrationId, partId, { pieces: pieces.length ? pieces : undefined, ...(conformations ? { conformations } : {}) });
}

// ------------------------------------------------------------------------------------- pieces added by hand

const ADDED_NAMES: Record<MoleculeAddedPiece['type'], string> = { tail: 'Tail', loop: 'Loop', motif: 'Motif', phosphate: 'Phosphate', lipid: 'Lipid anchor' };

/** Draws something at a residue that the structure does not have. The Source part says so. */
export function addAddedPiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, piece: Omit<MoleculeAddedPiece, 'id' | 'name'> & { name?: string }): { workspace: SigCurveWorkspace; addedId: string } {
  const part = molecule(ws, illustrationId, partId);
  const { params } = part;
  if (piece.type === 'loop' && !piece.to) throw new Error('A loop needs a residue at each end');
  const added = params.added ?? [];
  const addedId = nextId('added', added.map((a) => a.id));
  const { name, ...rest } = piece;
  const made: MoleculeAddedPiece = { ...rest, id: addedId, name: name?.trim() || ADDED_NAMES[piece.type] };
  return { workspace: changeMolecule(ws, illustrationId, partId, { added: [...added, made], ...scaleKept(part) }).workspace, addedId };
}

/** Changes a piece that was added by hand; a field set to `undefined` is taken away. */
export function changeAddedPiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, addedId: string, change: Partial<Omit<MoleculeAddedPiece, 'id'>>): Changed {
  const { params } = molecule(ws, illustrationId, partId);
  if (!params.added?.some((a) => a.id === addedId)) throw new Error('This piece is not one of the molecule');
  const added = params.added.map((a) => (a.id === addedId ? (Object.fromEntries(Object.entries({ ...a, ...change }).filter(([, v]) => v !== undefined)) as unknown as MoleculeAddedPiece) : a));
  return changeMolecule(ws, illustrationId, partId, { added });
}

export function removeAddedPiece(ws: SigCurveWorkspace, illustrationId: string, partId: string, addedId: string): Changed {
  const { params } = molecule(ws, illustrationId, partId);
  const added = (params.added ?? []).filter((a) => a.id !== addedId);
  return changeMolecule(ws, illustrationId, partId, { added: added.length ? added : undefined });
}

// ---------------------------------------------------------------------------------------- conformations

export interface MatchChoice {
  /** The part to match on, by the names and numbers of the first structure: the part that does not move. Empty or absent: everything both have. */
  on?: readonly MoleculeRange[];
  /** Chain names of the other structure that differ: its own name → the name in the first. */
  chains?: Readonly<Record<string, string>>;
  /** Added to the other structure's residue numbers to get those of the first. */
  numberShift?: number;
  /** The biological assembly of the other structure to use. Absent: its chains as they are in the file. */
  assembly?: string;
}
export interface ConformationFit {
  /** Moves the other structure onto the first. */
  move: { turn: Turn; shift: Vec3 };
  /** Residues matched, and how far apart they still are (Å, root mean square). */
  pairs: number;
  rmsd: number;
  /** Matched residues with another name in the two structures. Many of them mean the numbers or chains do not fit. */
  differentNames: number;
  /** Residues that both structures have, in the matched part or not, and how far they are apart after matching, Å. */
  shared: number;
  movedMost: number;
  movedMean: number;
}

/**
 * For each chain of another structure that the first does not have under the same name, the chain of the first
 * that shares the most residues with it (the same number and the same residue name). Chains without a partner
 * are left out.
 */
export function suggestChainNames(first: StructureModel, other: StructureModel): Record<string, string> {
  const residuesOf = (m: StructureModel): Map<string, Set<string>> => {
    const out = new Map<string, Set<string>>();
    for (const r of m.residues) {
      if (r.chain < 0) continue;
      let set = out.get(r.chainId);
      if (!set) out.set(r.chainId, (set = new Set()));
      set.add(`${r.number}${r.insertion}${r.name}`);
    }
    return out;
  };
  const [a, b] = [residuesOf(first), residuesOf(other)];
  const out: Record<string, string> = {};
  const taken = new Set([...b.keys()].filter((id) => a.has(id)));
  for (const [id, own] of b) {
    if (a.has(id)) continue;
    let best = '';
    let most = 2;
    for (const [name, theirs] of a) {
      if (taken.has(name)) continue;
      let n = 0;
      for (const key of own) if (theirs.has(key)) n++;
      if (n > most) [best, most] = [name, n];
    }
    if (most > 2) {
      out[id] = best;
      taken.add(best);
    }
  }
  return out;
}

/** The other structure as it is laid on the first: its assembly built, its chains renamed, its numbers shifted. Not moved yet. */
function otherStructure(model: StructureModel, choice: MatchChoice): StructureModel {
  return renamedStructure(choice.assembly === undefined ? model : buildAssembly(model, choice.assembly), choice.chains, choice.numberShift);
}

/** Lays another structure onto the first by the Cα atoms of the chosen part, and tells how well it fits. Neither is changed. */
export function fitConformation(first: StructureModel, other: StructureModel, choice: MatchChoice = {}): ConformationFit {
  const moving = otherStructure(other, choice);
  const on = choice.on ?? [];
  const pairs = pairResidues(moving, first).filter((p) => !on.length || on.some((range) => inRange(range, first.residues[p.fixed])));
  if (pairs.length < 3) {
    const where = on.length ? on.map(rangeText).join(', ') : 'the two structures';
    throw new Error(`Matching needs at least three residues that both structures have. There ${pairs.length === 1 ? 'is' : 'are'} ${pairs.length} in ${where}. Check the chain names and the residue numbers`);
  }
  const fit = fitPoints(
    pairs.map((p) => atomPosition(moving, moving.residues[p.moving].ca)),
    pairs.map((p) => atomPosition(first, first.residues[p.fixed].ca)),
  );
  if (!fit.determined) throw new Error('The residues to match on lie on one line, so the two structures cannot be laid on each other by them. Choose a larger part');
  const movement = residueMovement(moveStructure(moving, fit.move), first);
  return {
    move: fit.move,
    pairs: pairs.length,
    rmsd: round(fit.rmsd, 3),
    differentNames: pairs.filter((p) => moving.residues[p.moving].name !== first.residues[p.fixed].name).length,
    shared: movement.length,
    movedMost: round(Math.max(0, ...movement.map((m) => m.distance)), 2),
    movedMean: round(movement.reduce((s, m) => s + m.distance, 0) / (movement.length || 1), 2),
  };
}

/** The first structure of a molecule as conformations are matched on it: its assembly built, its pieces in their places. */
function firstStructure(ws: SigCurveWorkspace, part: MoleculePart): StructureModel {
  const model = moleculeStructure(ws, part);
  return part.params.assembly === undefined ? model : buildAssembly(model, part.params.assembly);
}

/** How another structure file would fit this molecule, before it is added: for showing the numbers while the user chooses what to match on. */
export function previewConformation(ws: SigCurveWorkspace, illustrationId: string, partId: string, file: Pick<MoleculeFile, 'model'>, choice: MatchChoice = {}): ConformationFit {
  return fitConformation(firstStructure(ws, molecule(ws, illustrationId, partId)), file.model, choice);
}

export interface AddConformationOptions extends MatchChoice {
  /** Default: "Conformation 2", counted with the first structure as 1. */
  name?: string;
}
/**
 * Adds a conformation. From a file (another structure of the same molecule, or another model of the same
 * file): it is laid onto the first structure by the chosen part. From `'pieces'`: the same structure, with the
 * pieces where they are now, to be moved to other places. The conformation is not shown yet; all pictures of
 * the molecule are drawn again, since they share one page that has to hold every conformation.
 */
export function addConformation(ws: SigCurveWorkspace, illustrationId: string, partId: string, from: MoleculeFile | 'pieces', options: AddConformationOptions = {}): { workspace: SigCurveWorkspace; conformationId: string; fit?: ConformationFit } {
  const part = molecule(ws, illustrationId, partId);
  const { params } = part;
  const list = params.conformations ?? [];
  const conformationId = nextId('conformation', list.map((c) => c.id));
  const name = options.name?.trim() || `Conformation ${list.length + 2}`;
  let made: MoleculeConformation;
  let stored = ws;
  let fit: ConformationFit | undefined;
  if (from === 'pieces') {
    const places = (params.pieces ?? []).map((p) => piecePlace(params, p.id)).filter((p) => p.turn || p.shift || p.scale !== undefined);
    made = {
      id: conformationId,
      name,
      structureAssetId: params.structureAssetId,
      source: part.source,
      ...(params.assembly !== undefined ? { assembly: params.assembly } : {}),
      matchedOn: [],
      move: { turn: NO_MOVE.turn, shift: NO_MOVE.shift },
      ...(places.length ? { pieces: places } : {}),
    };
  } else {
    fit = fitConformation(firstStructure(ws, part), from.model, options);
    stored = withContentAssets(ws, [from.structure, from.original]);
    const chains = options.chains && Object.keys(options.chains).some((k) => options.chains![k] !== k) ? { ...options.chains } : undefined;
    made = {
      id: conformationId,
      name,
      structureAssetId: from.structure.id,
      source: from.source,
      ...(from.model.modelNumbers.length > 1 ? { model: from.model.modelNumber } : {}),
      ...(options.assembly !== undefined ? { assembly: options.assembly } : {}),
      ...(chains ? { chains } : {}),
      ...(options.numberShift ? { numberShift: options.numberShift } : {}),
      matchedOn: (options.on ?? []).map((r) => ({ ...r })),
      move: fit.move,
      fit: { pairs: fit.pairs, rmsd: fit.rmsd },
    };
  }
  return { workspace: changeMolecule(stored, illustrationId, partId, { conformations: [...list, made], ...scaleKept(part) }).workspace, conformationId, ...(fit ? { fit } : {}) };
}

/** The models of a molecule's file that it does not show yet: each can be added as a conformation. Empty for a file with one model. */
export function otherModels(ws: SigCurveWorkspace, illustrationId: string, partId: string): number[] {
  const part = molecule(ws, illustrationId, partId);
  const used = new Set([part.params.model, ...(part.params.conformations ?? []).filter((c) => c.source.fileHash === part.source.fileHash && c.model !== undefined).map((c) => c.model!)]);
  return moleculeStructure(ws, part).modelNumbers.filter((n) => !used.has(n));
}
/**
 * Adds another model of the molecule's own file as a conformation (an ensemble from NMR, or a file with
 * several states). Needs the original file in the project. Named "Model 5" unless a name is given; it gets
 * the assembly of the first structure.
 */
export function addModelConformation(ws: SigCurveWorkspace, illustrationId: string, partId: string, model: number, options: AddConformationOptions = {}): { workspace: SigCurveWorkspace; conformationId: string; fit?: ConformationFit } {
  const part = molecule(ws, illustrationId, partId);
  const file = readModelOfFile(ws, part.source, model);
  return addConformation(ws, illustrationId, partId, file, { name: `Model ${model}`, ...(part.params.assembly !== undefined ? { assembly: part.params.assembly } : {}), ...options });
}

export function renameConformation(ws: SigCurveWorkspace, illustrationId: string, partId: string, conformationId: string, name: string): SigCurveWorkspace {
  const { params } = molecule(ws, illustrationId, partId);
  if (!params.conformations?.some((c) => c.id === conformationId)) throw new Error('This conformation is not one of the molecule');
  return changeMolecule(ws, illustrationId, partId, { conformations: params.conformations.map((c) => (c.id === conformationId ? { ...c, name: name.trim() || c.name } : c)) }).workspace;
}

/**
 * Takes a conformation away, with the files only it used. Where it was shown (in the drawing, in a state, as
 * the one to compare with), the first structure is shown again.
 */
export function removeConformation(ws: SigCurveWorkspace, illustrationId: string, partId: string, conformationId: string): SigCurveWorkspace {
  const part = molecule(ws, illustrationId, partId);
  const { params } = part;
  const gone = params.conformations?.find((c) => c.id === conformationId);
  if (!gone) throw new Error('This conformation is not one of the molecule');
  const left = params.conformations!.filter((c) => c !== gone);
  // states that showed it show what the drawing shows
  const d = illustrationOf(ws, illustrationId);
  const states = d.states?.map((s) => ({
    ...s,
    overrides: s.overrides.flatMap((o) => {
      if (o.partId !== partId || (o.conformation !== conformationId && o.compare?.with !== conformationId && left.length)) return [o];
      // what it showed or compared with is gone; without any conformation left there is nothing to compare
      const { conformation, compare, drawing, ...rest } = o;
      const shows = conformation !== undefined && conformation !== conformationId && left.length > 0;
      const compares = compare !== undefined && compare.with !== conformationId && left.length > 0;
      const kept = { ...rest, ...(shows ? { conformation } : {}), ...(compares ? { compare } : {}), ...((shows || compares) && drawing ? { drawing } : {}) };
      return Object.keys(kept).length > 1 ? [kept] : [];
    }),
  }));
  const before = states ? withIllustration(ws, { ...d, states }) : ws;
  const next = changeMolecule(before, illustrationId, partId, {
    conformations: left.length ? left : undefined,
    ...(params.conformation === conformationId ? { conformation: undefined } : {}),
    ...(params.compare?.with === conformationId || !left.length ? { compare: undefined } : {}),
  }).workspace;
  const drawings = (d.states ?? []).flatMap((s) => s.overrides.filter((o) => o.partId === partId).map((o) => o.drawing?.assetId));
  return withoutUnusedAssets(next, [gone.structureAssetId, gone.source.fileAssetId, ...drawings]);
}

/** "the first structure", or the name of a conformation: for menus and sentences. */
export function conformationName(part: Pick<MoleculePart, 'params'>, conformationId: string | undefined): string {
  return (conformationId && part.params.conformations?.find((c) => c.id === conformationId)?.name) || 'the first structure';
}
