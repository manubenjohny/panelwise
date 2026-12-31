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

import type { MoleculeGroup, MoleculePart, MoleculePartParams, MoleculeRange, PartDrawing, PartPlace, StructureSource } from '../schema/illustration-types.js';
import type { WorkspaceAsset } from '../schema/types.js';
import { VECTOR_DRAWING_MIME } from '../scene/figure-scene.js';
import { buildAssembly } from '../structure/assembly.js';
import { DEFAULT_LINE_WEIGHTS, drawStructure, STRUCTURE_DRAWING_METHOD, STRUCTURE_DRAWING_VERSION, type DrawingGroup, type StructureDrawing } from '../structure/draw.js';
import { secondaryStructure } from '../structure/fold.js';
import type { StructureModel } from '../structure/model.js';
import { applyPieces } from '../structure/pieces.js';
import { inRange } from '../structure/ranges.js';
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
    fold: 'auto',
  };
}

/**
 * The hash of everything a picture depends on. Names, sites and conformations that are not shown are not
 * drawn, so changing them does not count. The structure counts by its id, which is made from its content.
 */
export function moleculeInputsHash(params: MoleculePartParams): string {
  const { sites: _sites, conformations, conformation, groups, pieces, model: _model, ...rest } = params;
  const inputs = {
    ...rest,
    groups: groups.map(({ name: _name, ...g }) => g),
    pieces: pieces?.length ? pieces.map(({ name: _name, ...p }) => p) : undefined,
    added: rest.added?.length ? rest.added : undefined,
    conformation: conformation === undefined ? undefined : (conformations?.find((c) => c.id === conformation) ?? conformation),
  };
  return sha256Hex(new TextEncoder().encode(canonicalText(inputs)));
}

/** A picture and the hash of the inputs it was made from. */
export type MoleculeDrawing = StructureDrawing & { inputsHash: string };

/**
 * Draws a molecule. This is the only place that calls the drawing method, and the slow step (up to about a
 * second), so a screen may run it in a worker: `model` and `params` are plain data.
 */
export function drawMolecule(model: StructureModel, params: MoleculePartParams): MoleculeDrawing {
  // Better no picture than one that leaves something out without a word.
  if (params.added?.length) throw new Error('This version cannot draw pieces added by hand yet');
  if (params.conformation !== undefined) throw new Error('This version cannot draw conformations yet');
  if (params.pieces?.some((p) => p.hidden)) throw new Error('This version cannot hide a piece of a molecule yet');
  const inputsHash = moleculeInputsHash(params);
  // the numbers exactly as a saved project gives them back (a zero has no sign there)
  const { assembly, view, size, groups, lines, ions, fold, cut, pieces = [] } = JSON.parse(canonicalText(params)) as MoleculePartParams;
  const whole = assembly === undefined ? model : buildAssembly(model, assembly);
  const { structure, cords } = applyPieces(whole, pieces);
  const drawn = drawStructure(structure, view, {
    size,
    groups: [...pieceGroups(whole, groups, pieces), ...groups],
    lines,
    cords,
    ions,
    fold: secondaryStructure(whole, fold).fold,
    ...(cut ? { cut } : {}),
  });
  return { ...drawn, inputsHash };
}

/** Pieces with a look of their own, to go before the groups: a residue that two groups name goes with the first. */
function pieceGroups(model: StructureModel, groups: readonly MoleculeGroup[], pieces: NonNullable<MoleculePartParams['pieces']>): DrawingGroup[] {
  const holds = (parts: readonly MoleculeRange[], r: StructureModel['residues'][number]): boolean => parts.some((part) => inRange(part, r));
  return pieces.flatMap((p): DrawingGroup[] => {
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
export function makeMoleculePart(file: MoleculeFile, params: MoleculePartParams, part: NewMoleculePart): { part: MoleculePart; assets: WorkspaceAsset[] } {
  if (params.structureAssetId !== file.structure.id) throw new Error('These settings belong to another structure');
  const { drawing, asset } = storeMoleculeDrawing(part.name, drawnFrom(file.model, params, part.drawn));
  return {
    part: { type: 'molecule', id: part.id, name: part.name, place: part.place, params, drawing, source: file.source },
    assets: [file.structure, file.original, asset],
  };
}

/** The given picture when it was made from these settings, or a new one when none is given. */
export function drawnFrom(model: StructureModel, params: MoleculePartParams, drawn?: MoleculeDrawing): MoleculeDrawing {
  if (!drawn) return drawMolecule(model, params);
  if (drawn.inputsHash !== moleculeInputsHash(params)) throw new Error('This picture was drawn from other settings');
  return drawn;
}

/** Whether a newer way of drawing is there. The picture stays as it is until the user asks for an update. */
export function isDrawnByOlderMethod(drawing: Pick<PartDrawing, 'method' | 'version'>): boolean {
  return drawing.method !== STRUCTURE_DRAWING_METHOD || drawing.version < STRUCTURE_DRAWING_VERSION;
}
