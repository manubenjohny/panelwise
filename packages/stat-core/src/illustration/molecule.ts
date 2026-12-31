/**
 * Molecules in an illustration: from a structure file and settings to a part with a stored picture.
 *
 *     const file = readMoleculeFile({ name: 'my-protein.cif', text });
 *     const params = defaultMoleculeParams(file, { widthMm: 60 });      // change them as the user does
 *     const drawn = drawMolecule(file.model, params);                   // the picture, for a preview
 *     const { part, assets } = makeMoleculePart(file, params, { id: 'part-1', name: 'Channel', place });
 *
 * In a project use the functions of `project.ts`, which call these and keep the assets in order.
 */

import type { MoleculeConformation, MoleculeGroup, MoleculePart, MoleculePartParams, MoleculePiece, MoleculeRange, PartDrawing, PartPlace, StructureSource } from '../schema/illustration-types.js';
import type { WorkspaceAsset } from '../schema/types.js';
import { VECTOR_DRAWING_MIME } from '../scene/figure-scene.js';
import type { VectorItem, VectorPathItem } from '../scene/vector.js';
import { buildAssembly } from '../structure/assembly.js';
import { lighter } from '../structure/draw-colors.js';
import { CLOSE, lineMm, lineTo, moveTo } from '../structure/draw-paths.js';
import { DEFAULT_LINE_WEIGHTS, drawStructure, pageForBox, structureBox, STRUCTURE_DRAWING_METHOD, STRUCTURE_DRAWING_VERSION, type DrawingGroup, type DrawingSize, type ScreenBox, type StructureDrawing } from '../structure/draw.js';
import { secondaryStructure } from '../structure/fold.js';
import { residueMovement } from '../structure/match.js';
import { atomPosition, moveStructure, type StructureModel } from '../structure/model.js';
import { applyPieces, type PieceCord } from '../structure/pieces.js';
import { inRange } from '../structure/ranges.js';
import { projectPoint, toPage } from '../structure/view.js';
import { readStructure } from '../structure/read.js';
import { packStructure, unpackStructure } from '../structure/stored-model.js';
import { orientView } from '../structure/view.js';
import { contentAsset } from './content-assets.js';
import { canonicalText, sha256Hex } from './sha256.js';

export const STRUCTURE_MODEL_MIME = 'application/vnd.sigcurve.structure+json';

export interface MoleculeFileInput {
  /** The file's name, for the Source part. */
  name: string;
  /** PDB or mmCIF text, unpacked. */
  text: string;
  /** The file's own bytes, when they are not the text in UTF-8 (a compressed file). They are what is kept. */
  bytes?: Uint8Array;
}
export interface MoleculeFile {
  /** The structure as the drawing will read it from the project. */
  model: StructureModel;
  /** The two assets: the structure as it was read, and the file itself. */
  structure: WorkspaceAsset;
  original: WorkspaceAsset;
  source: StructureSource;
}

/** Reads a structure file. Throws an error with a sentence for the user when it cannot. */
export function readMoleculeFile(file: MoleculeFileInput, options: { model?: number } = {}): MoleculeFile {
  const read = readStructure(file.text, options.model === undefined ? {} : { model: options.model });
  const packed = packStructure(read);
  // from here on only what is stored counts, so a picture made now and one made after reopening are the same
  const { model } = unpackStructure(packed);
  const bytes = file.bytes ?? new TextEncoder().encode(file.text);
  const mime = bytes[0] === 0x1f && bytes[1] === 0x8b ? 'application/gzip' : model.format === 'pdb' ? 'chemical/x-pdb' : 'chemical/x-mmcif';
  const original = contentAsset('file', file.name, mime, bytes);
  return {
    model,
    structure: contentAsset('structure', `${file.name} (structure)`, STRUCTURE_MODEL_MIME, packed),
    original,
    source: {
      fileName: file.name,
      format: model.format,
      fileHash: original.contentHash!,
      fileBytes: original.byteLength!,
      fileAssetId: original.id,
      ...(model.entryId ? { entryId: model.entryId } : {}),
      ...(model.title ? { title: model.title } : {}),
      read: { atoms: model.atoms.count, residues: model.residues.length, chains: model.chains.length },
      // where the file says it was published: only the model as it was just read has it
      ...(read.references ?? {}),
    },
  };
}

/** Colors for chains, of about equal lightness, used in turn. */
export const MOLECULE_COLORS = ['#5f83b8', '#d3a45c', '#7fa895', '#bd7480', '#8a78b4', '#a08c78'] as const;

export interface DefaultMoleculeOptions {
  /** Default 40. */
  widthMm?: number;
  /** Id of the assembly to show. Absent: the chains as they are in the file. */
  assembly?: string;
}
/** Settings to begin with: every chain a group with its own color, seen along the molecule's own directions. */
export function defaultMoleculeParams(file: Pick<MoleculeFile, 'model' | 'structure'>, options: DefaultMoleculeOptions = {}): MoleculePartParams {
  const { assembly, widthMm = 40 } = options;
  const shown = assembly === undefined ? file.model : buildAssembly(file.model, assembly);
  // two chains can share a name; they are then one group
  const chains = [...new Set(shown.chains.map((c) => c.id))];
  return {
    structureAssetId: file.structure.id,
    model: file.model.modelNumber,
    ...(assembly === undefined ? {} : { assembly }),
    view: orientView(shown),
    size: { widthMm },
    groups: chains.map((id, i): MoleculeGroup => ({ id: `chain-${id}`, parts: [{ chainId: id }], color: MOLECULE_COLORS[i % MOLECULE_COLORS.length], detail: 6, foldLayer: 'auto' })),
    lines: { ...DEFAULT_LINE_WEIGHTS },
    ions: true,
    // DNA and RNA read as what they are only with their backbone and bases
    ...(shown.chains.some((c) => c.kind === 'nucleic') ? { nucleic: 'ladder' as const } : {}),
    fold: 'auto',
  };
}

/**
 * The hash of everything a picture depends on. Names and sites are not drawn, so changing them does not count.
 * A structure counts by its id, which is made from its content. All pictures of a molecule with conformations
 * share one page, so there every conformation counts for every picture.
 */
export function moleculeInputsHash(params: MoleculePartParams): string {
  const { sites: _sites, placed: _placed, conformations, conformation, compare, groups, pieces, model: _model, ...rest } = params;
  const others = conformations?.length ? conformations : undefined;
  const inputs = {
    ...rest,
    groups: groups.map(({ name: _name, ...g }) => g),
    pieces: pieces?.length ? pieces.map(({ name: _name, ...p }) => p) : undefined,
    added: rest.added?.length ? rest.added.map(({ name: _name, ...a }) => a) : undefined,
    conformations: others?.map(({ name: _name, source: _source, model: _model, matchedOn: _on, fit: _fit, ...c }) => c),
    conformation: others && conformation ? conformation : undefined,
    compare: others && compare && (compare.outline || compare.arrows || compare.color) ? compare : undefined,
  };
  return sha256Hex(new TextEncoder().encode(canonicalText(inputs)));
}

/** A picture and the hash of the inputs it was made from. */
export type MoleculeDrawing = StructureDrawing & { inputsHash: string };

/** The structures of the conformations of a molecule, by the id of their asset. The first structure need not be in it. */
export type ConformationModels = Readonly<Record<string, StructureModel>>;

/** The same structure with other chain names (its own name → the new one) and its residue numbers shifted. */
export function renamedStructure(model: StructureModel, chains?: Readonly<Record<string, string>>, numberShift = 0): StructureModel {
  const named = chains && Object.keys(chains).some((k) => chains[k] !== k) ? chains : undefined;
  if (!named && !numberShift) return model;
  const name = (id: string): string => (named && Object.hasOwn(named, id) ? named[id] : id);
  return {
    ...model,
    chains: model.chains.map((c) => ({ ...c, id: name(c.id) })),
    residues: model.residues.map((r) => ({ ...r, chainId: name(r.chainId), number: r.number + numberShift })),
  };
}

/** A molecule as one of its conformations shows it. */
export interface ShownMolecule {
  /** The structure with every piece in its place: helices and strands are read from it. */
  whole: StructureModel;
  /** The structure with its pieces moved, in the frame of the first structure. */
  structure: StructureModel;
  cords: PieceCord[];
  /** The pieces with their places in this conformation. */
  pieces: MoleculePiece[];
  /** Absent: the first structure. */
  conformation?: MoleculeConformation;
}

/**
 * The structure a picture is drawn from: the first structure (`conformationId` absent or '') or one of the
 * conformations, laid onto the first, with the pieces where that conformation has them.
 */
export function shownMolecule(model: StructureModel, params: MoleculePartParams, others: ConformationModels = {}, conformationId: string | undefined = params.conformation): ShownMolecule {
  const c = conformationId ? params.conformations?.find((x) => x.id === conformationId) : undefined;
  if (conformationId && !c) throw new Error('This conformation is not one of the molecule');
  const defined = params.pieces ?? [];
  if (!c) {
    const whole = params.assembly === undefined ? model : buildAssembly(model, params.assembly);
    return { whole, ...applyPieces(whole, defined), pieces: defined };
  }
  const own = c.structureAssetId === params.structureAssetId ? model : others[c.structureAssetId];
  if (!own) throw new Error(`The structure of the conformation ${c.name} is not in the project. Link its file again`);
  const built = c.assembly === undefined ? own : buildAssembly(own, c.assembly);
  const whole = moveStructure(renamedStructure(built, c.chains, c.numberShift), c.move);
  // a piece is defined once, with its look; a conformation only says where it is
  const pieces = defined.map((p): MoleculePiece => {
    const { turn: _turn, shift: _shift, scale: _scale, ...rest } = p;
    const at = c.pieces?.find((x) => x.id === p.id);
    return { ...rest, ...(at?.turn ? { turn: at.turn } : {}), ...(at?.shift ? { shift: at.shift } : {}), ...(at?.scale !== undefined ? { scale: at.scale } : {}) };
  });
  // a piece that this structure does not have is left where it is: it has nothing to move
  const there = pieces.filter((p) => whole.residues.some((r) => r.chain >= 0 && inRange(p.part, r)));
  return { whole, ...applyPieces(whole, there), pieces, conformation: c };
}

/** Pictures made lately, by the first structure and the hash of the inputs: asking for the same picture again costs nothing. */
const drawnBefore = new WeakMap<StructureModel, Map<string, MoleculeDrawing>>();

/**
 * Draws a molecule. This is the only place that calls the drawing method, and the slow step (up to about a
 * second), so a screen may run it in a worker: `model`, `params` and `others` are plain data. `others` are
 * the structures of its conformations; a molecule without conformations needs none.
 *
 * All pictures of a molecule with conformations are drawn on one page, large enough for each of them: the same
 * residue is at the same place of the picture unless it moved, and the pictures can be laid on each other.
 */
export function drawMolecule(model: StructureModel, params: MoleculePartParams, others: ConformationModels = {}): MoleculeDrawing {
  const inputsHash = moleculeInputsHash(params);
  let known = drawnBefore.get(model);
  if (!known) drawnBefore.set(model, (known = new Map()));
  const before = known.get(inputsHash);
  if (before) return before;
  // the numbers exactly as a saved project gives them back (a zero has no sign there)
  const p = JSON.parse(canonicalText(params)) as MoleculePartParams;
  const { view, lines, ions, fold, cut, added = [], ligands, nucleic } = p;
  const shown = shownMolecule(model, p, others);
  const all = p.conformations?.length ? ['', ...p.conformations.map((c) => c.id)] : [];
  const shownId = shown.conformation?.id ?? '';
  const of = (id: string): ShownMolecule => (id === shownId ? shown : shownMolecule(model, p, others, id));
  let size: DrawingSize = p.size;
  if (all.length) {
    const union: ScreenBox = { u0: Infinity, u1: -Infinity, v0: Infinity, v1: -Infinity };
    for (const id of all) {
      const s = of(id);
      const box = structureBox(s.structure, view, { ions, cords: s.cords, added, ...(ligands ? { ligands } : {}) });
      [union.u0, union.u1, union.v0, union.v1] = [Math.min(union.u0, box.u0), Math.max(union.u1, box.u1), Math.min(union.v0, box.v0), Math.max(union.v1, box.v1)];
    }
    size = pageForBox(union, p.size);
  }
  const compare = p.compare && all.includes(p.compare.with) && p.compare.with !== shownId ? p.compare : undefined;
  const other = compare ? of(compare.with) : undefined;
  const nameOf = (s: ShownMolecule): string => s.conformation?.name || 'the first structure';
  let groups: DrawingGroup[] = [...pieceGroups(shown.whole, p.groups, shown.pieces), ...p.groups];
  const notes: string[] = [];
  if (other && compare?.color) {
    const moved = movementGroups(shown.structure, other.structure, groups);
    groups = moved.groups;
    notes.push(`Colors show how far each residue is from its place in ${nameOf(other)}: ${MOVED.words}${moved.alone ? `. ${moved.alone} ${moved.alone === 1 ? 'residue has' : 'residues have'} no partner there and ${moved.alone === 1 ? 'is' : 'are'} gray` : ''}`);
  }
  const drawn = drawStructure(shown.structure, view, {
    size,
    groups,
    lines,
    cords: shown.cords,
    ions,
    fold: secondaryStructure(shown.whole, fold).fold,
    ...(cut ? { cut } : {}),
    ...(added.length ? { added } : {}),
    ...(ligands ? { ligands } : {}),
    ...(nucleic ? { nucleic } : {}),
  });
  const { frame } = drawn.facts;
  let items = drawn.drawing.items;
  let paths = drawn.facts.paths;
  if (other && compare?.outline) {
    // the other conformation, pale and plain, on the same page and behind
    const pale = [...pieceGroups(other.whole, p.groups, other.pieces), ...p.groups].map((g): DrawingGroup => ({ ...g, color: lighter(g.color, PALE), foldLayer: 'none' }));
    const behind = drawStructure(other.structure, view, { size: { frame, widthMm: drawn.facts.widthMm, heightMm: drawn.facts.heightMm }, groups: pale, lines, ions: false });
    items = [{ type: 'group', sourceId: 'other-conformation', items: behind.drawing.items }, ...items];
    paths += behind.facts.paths;
    notes.push(`The pale shape behind is ${nameOf(other)}`);
  }
  if (other && compare?.arrows) {
    const arrows = movementArrows(shown, other, (point) => {
      const [u, v] = projectPoint(view, point);
      return toPage(frame, u, v);
    });
    if (arrows.length) {
      items = [...items, { type: 'group', sourceId: 'movement', items: arrows }];
      paths += arrows.length;
      notes.push(`Arrows run from where a piece is in ${nameOf(other)} to where it is in ${nameOf(shown)}`);
    }
  }
  const made: MoleculeDrawing = { drawing: { ...drawn.drawing, items }, facts: { ...drawn.facts, paths, notes: [...drawn.facts.notes, ...notes] }, inputsHash };
  if (known.size >= 12) known.delete(known.keys().next().value!);
  known.set(inputsHash, made);
  return made;
}

/** How much paler the other conformation is drawn behind the one that is shown. */
const PALE = 0.72;
/** Colors for how far a residue moved: the upper ends of the steps in Å, and one color more than steps. */
const MOVED = {
  steps: [1.5, 4, 8, 15],
  colors: ['#cfd3da', '#f0d3b0', '#eba66e', '#dd6f3a', '#b83a22'],
  words: 'gray under 1.5 Å, then from pale to dark red 1.5 to 4, 4 to 8, 8 to 15 and over 15 Å',
} as const;

/**
 * Groups that color every drawn residue by how far its Cα is from the same residue of another conformation.
 * The distances are evened out over five residues, so that the colors come in stretches and not in specks.
 */
function movementGroups(shown: StructureModel, other: StructureModel, groups: readonly DrawingGroup[]): { groups: DrawingGroup[]; alone: number } {
  const far = new Float64Array(shown.residues.length).fill(-1);
  for (const m of residueMovement(shown, other)) far[m.moving] = m.distance;
  const out: DrawingGroup[] = [];
  let alone = 0;
  const taken = new Uint8Array(shown.residues.length);
  for (const g of groups) {
    if (g.hidden) {
      out.push(g);
      continue;
    }
    const runs: { step: number; chainId: string; first: number; last: number }[] = [];
    for (const chain of shown.chains) {
      for (let i = chain.residueStart; i < chain.residueEnd; i++) {
        const r = shown.residues[i];
        if (taken[i] || !g.parts.some((part) => inRange(part, r))) continue;
        taken[i] = 1;
        let [sum, n] = [0, 0];
        for (let k = Math.max(chain.residueStart, i - 2); k <= Math.min(chain.residueEnd - 1, i + 2); k++)
          if (far[k] >= 0) {
            sum += far[k];
            n++;
          }
        if (far[i] < 0) alone++;
        const mean = n ? sum / n : 0;
        const step = far[i] < 0 ? 0 : MOVED.steps.filter((s) => mean >= s).length;
        const run = runs[runs.length - 1];
        if (run && run.step === step && run.chainId === r.chainId && run.last === i - 1) run.last = i;
        else runs.push({ step, chainId: r.chainId, first: i, last: i });
      }
    }
    const number = (i: number): { number: number; insertion?: string } => ({ number: shown.residues[i].number, ...(shown.residues[i].insertion ? { insertion: shown.residues[i].insertion } : {}) });
    MOVED.colors.forEach((color, step) => {
      const parts = runs.filter((run) => run.step === step).map((run): MoleculeRange => ({ chainId: run.chainId, first: number(run.first), last: number(run.last) }));
      if (parts.length) out.push({ ...g, id: `${g.id}-moved-${step}`, parts, color });
    });
  }
  return { groups: out, alone };
}

const ARROW = { color: '#2a3140', points: 0.75, headMm: 1.3, shortestMm: 1.5, leastAngstrom: 2 };
/**
 * An arrow for each piece, and for each chain that is in no piece, from where it is in `other` to where it is
 * in `shown`. Of a body that moved only in part (a chain with one domain that swings), the arrow is for the
 * part that moved: the residues that went at least half as far as the one that went farthest.
 */
function movementArrows(shown: ShownMolecule, other: ShownMolecule, page: (point: [number, number, number]) => [number, number]): VectorPathItem[] {
  const pieces = shown.pieces.filter((p) => !p.hidden).map((p) => p.part);
  const chains = [...new Set(shown.structure.chains.map((c) => c.id))].map((chainId): MoleculeRange => ({ chainId }));
  const moves = residueMovement(shown.structure, other.structure);
  const taken = new Uint8Array(shown.structure.residues.length);
  const items: VectorPathItem[] = [];
  for (const range of [...pieces, ...chains]) {
    const own = moves.filter((m) => !taken[m.moving] && inRange(range, shown.structure.residues[m.moving]));
    for (const m of own) taken[m.moving] = 1;
    const most = Math.max(0, ...own.map((m) => m.distance));
    if (most < ARROW.leastAngstrom) continue;
    const moved = own.filter((m) => m.distance >= Math.max(ARROW.leastAngstrom, most / 2));
    const middle = (model: StructureModel, residues: readonly number[]): [number, number, number] => {
      const sum: [number, number, number] = [0, 0, 0];
      for (const i of residues) {
        const at = atomPosition(model, model.residues[i].ca);
        for (let k = 0; k < 3; k++) sum[k] += at[k] / residues.length;
      }
      return sum;
    };
    const [a, b] = [page(middle(other.structure, moved.map((m) => m.fixed))), page(middle(shown.structure, moved.map((m) => m.moving)))];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < ARROW.shortestMm) continue;
    const [dx, dy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const head = Math.min(ARROW.headMm, long * 0.45);
    const neck: [number, number] = [b[0] - dx * head, b[1] - dy * head];
    const half = head * 0.38;
    items.push({ type: 'path', commands: [moveTo(a[0], a[1]), lineTo(neck[0], neck[1])], fill: null, stroke: { paint: { type: 'solid', color: ARROW.color }, width: lineMm(ARROW.points) } });
    items.push({ type: 'path', commands: [moveTo(b[0], b[1]), lineTo(neck[0] - dy * half, neck[1] + dx * half), lineTo(neck[0] + dy * half, neck[1] - dx * half), CLOSE], fill: { type: 'solid', color: ARROW.color } });
  }
  return items;
}

/** Pieces with a look of their own, to go before the groups: a residue that two groups name goes with the first. */
function pieceGroups(model: StructureModel, groups: readonly MoleculeGroup[], pieces: NonNullable<MoleculePartParams['pieces']>): DrawingGroup[] {
  const holds = (parts: readonly MoleculeRange[], r: StructureModel['residues'][number]): boolean => parts.some((part) => inRange(part, r));
  return pieces.flatMap((p): DrawingGroup[] => {
    // a hidden piece takes its residues and draws nothing
    if (p.hidden) return [{ id: p.id, parts: [p.part], color: '#000000', detail: 6, hidden: true }];
    if (p.color === undefined && p.detail === undefined && p.foldLayer === undefined) return [];
    const first = model.residues.find((r) => inRange(p.part, r));
    const group = first && groups.find((g) => holds(g.parts, first));
    // in no group and without a look of its own, a piece is not drawn, like any other residue
    const color = p.color ?? group?.color;
    const detail = p.detail ?? group?.detail;
    return color === undefined || detail === undefined ? [] : [{ id: p.id, parts: [p.part], color, detail, foldLayer: p.foldLayer ?? group?.foldLayer ?? 'none' }];
  });
}

/** The picture as an asset, and the record of how it was made. */
export function storeMoleculeDrawing(name: string, drawn: MoleculeDrawing): { drawing: PartDrawing; asset: WorkspaceAsset } {
  const { facts } = drawn;
  const asset = contentAsset('drawing', `${name} (picture)`, VECTOR_DRAWING_MIME, new TextEncoder().encode(JSON.stringify(drawn.drawing)));
  return {
    asset,
    drawing: {
      assetId: asset.id,
      method: facts.method,
      version: facts.version,
      inputsHash: drawn.inputsHash,
      widthMm: facts.widthMm,
      heightMm: facts.heightMm,
      frame: { ...facts.frame },
      ...(facts.notes.length ? { notes: [...facts.notes] } : {}),
    },
  };
}

export interface NewMoleculePart {
  id: string;
  name: string;
  place: PartPlace;
  /** The picture, if these very settings were already drawn (for a preview, in a worker). Absent: drawn now. */
  drawn?: MoleculeDrawing;
}
/** A finished part with the assets it needs. */
export function makeMoleculePart(file: MoleculeFile, params: MoleculePartParams, part: NewMoleculePart, others: ConformationModels = {}): { part: MoleculePart; assets: WorkspaceAsset[] } {
  if (params.structureAssetId !== file.structure.id) throw new Error('These settings belong to another structure');
  const { drawing, asset } = storeMoleculeDrawing(part.name, drawnFrom(file.model, params, part.drawn, others));
  return {
    part: { type: 'molecule', id: part.id, name: part.name, place: part.place, params, drawing, source: file.source },
    assets: [file.structure, file.original, asset],
  };
}

/** The given picture when it was made from these settings, or a new one when none is given. */
export function drawnFrom(model: StructureModel, params: MoleculePartParams, drawn?: MoleculeDrawing, others: ConformationModels = {}): MoleculeDrawing {
  if (!drawn) return drawMolecule(model, params, others);
  if (drawn.inputsHash !== moleculeInputsHash(params)) throw new Error('This picture was drawn from other settings');
  return drawn;
}

/** Whether a newer way of drawing is there. The picture stays as it is until the user asks for an update. */
export function isDrawnByOlderMethod(drawing: Pick<PartDrawing, 'method' | 'version'>): boolean {
  return drawing.method !== STRUCTURE_DRAWING_METHOD || drawing.version < STRUCTURE_DRAWING_VERSION;
}
