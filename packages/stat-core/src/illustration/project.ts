/**
 * Illustrations in a project. Every function takes a project and returns a new one, or the same object when
 * nothing changed; nothing given is ever changed. Errors are sentences for the user.
 *
 *     let ws = addIllustration(project, { id: newAssetId('illustration'), name: 'Scheme', widthMm: 80, heightMm: 60 });
 *     const added = addMolecule(ws, 'illustration-…', readMoleculeFile({ name, text }), params);
 *     panel.content = { kind: 'illustration', illustrationId: 'illustration-…' };
 *     const changed = changeMolecule(added.workspace, illustrationId, added.partId, { view });
 *
 * Use these and do not edit `workspace.illustrations` by hand: they keep the project's version, its assets and
 * the numbers of the parts in order.
 */

import type { Illustration, IllustrationPart, MoleculePartParams, PartDrawing, PartPlace, StructureSource } from '../schema/illustration-types.js';
import { withSchemaVersion } from '../schema/schema-version.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import type { StructureModel } from '../structure/model.js';
import { unpackStructure } from '../structure/stored-model.js';
import { base64ToBytes } from '../traces/samples.js';
import { withContentAssets, withoutUnusedAssets } from './content-assets.js';
import { drawnFrom, makeMoleculePart, moleculeInputsHash, readMoleculeFile, storeMoleculeDrawing, type MoleculeDrawing, type MoleculeFile, type MoleculeFileInput } from './molecule.js';

export function findIllustration(ws: Pick<SigCurveWorkspace, 'illustrations'>, id: string): Illustration | undefined {
  return ws.illustrations?.find((d) => d.id === id);
}
function illustrationOf(ws: SigCurveWorkspace, id: string): Illustration {
  const found = findIllustration(ws, id);
  if (!found) throw new Error('This illustration is not in the project');
  return found;
}
function partOf(ws: SigCurveWorkspace, illustrationId: string, partId: string): IllustrationPart {
  const found = illustrationOf(ws, illustrationId).parts.find((p) => p.id === partId);
  if (!found) throw new Error('This part is not in the illustration');
  return found;
}
function withIllustrations(ws: SigCurveWorkspace, illustrations: Illustration[]): SigCurveWorkspace {
  return withSchemaVersion({ ...ws, illustrations });
}
function withIllustration(ws: SigCurveWorkspace, next: Illustration): SigCurveWorkspace {
  return withIllustrations(ws, (ws.illustrations ?? []).map((d) => (d.id === next.id ? next : d)));
}
function withPart(ws: SigCurveWorkspace, illustrationId: string, next: IllustrationPart): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  return withIllustration(ws, { ...d, parts: d.parts.map((p) => (p.id === next.id ? next : p)) });
}

/** An empty drawing. `id` has to be new in the project. */
export function addIllustration(ws: SigCurveWorkspace, of: { id: string; name: string; widthMm: number; heightMm: number }): SigCurveWorkspace {
  if (findIllustration(ws, of.id)) throw new Error('There is already an illustration with this id');
  if (!(of.widthMm > 0) || !(of.heightMm > 0)) throw new Error('An illustration needs a width and a height above zero');
  return withIllustrations(ws, [...(ws.illustrations ?? []), { id: of.id, name: of.name, widthMm: of.widthMm, heightMm: of.heightMm, nextPart: 1, parts: [] }]);
}

/** Takes a drawing and the files only it used out of the project. Not while a figure panel shows it. */
export function removeIllustration(ws: SigCurveWorkspace, id: string): SigCurveWorkspace {
  const d = illustrationOf(ws, id);
  if (ws.layouts.some((l) => l.panels.some((p) => p.content?.kind === 'illustration' && p.content.illustrationId === id))) throw new Error('This illustration is still shown in a figure');
  return withoutUnusedAssets(withIllustrations(ws, ws.illustrations!.filter((x) => x !== d)), d.parts.flatMap((p) => assetIdsOf(d, p)));
}

/** The assets a part names, in the drawing and in its states. */
function assetIdsOf(d: Illustration, part: IllustrationPart): string[] {
  const { params, source, drawing } = part;
  return [
    drawing.assetId,
    params.structureAssetId,
    source.fileAssetId,
    ...(params.conformations ?? []).flatMap((c) => [c.structureAssetId, c.source.fileAssetId]),
    ...(d.states ?? []).flatMap((s) => s.overrides.filter((o) => o.partId === part.id).map((o) => o.drawing?.assetId)),
  ].filter((id): id is string => id !== undefined);
}

export interface AddMoleculeOptions {
  /** Default: the file's name without its ending. */
  name?: string;
  /** Default: the middle of the drawing. */
  place?: PartPlace;
  drawn?: MoleculeDrawing;
}
/** Puts a molecule on top of the drawing. */
export function addMolecule(ws: SigCurveWorkspace, illustrationId: string, file: MoleculeFile, params: MoleculePartParams, options: AddMoleculeOptions = {}): { workspace: SigCurveWorkspace; partId: string } {
  const d = illustrationOf(ws, illustrationId);
  const partId = `part-${d.nextPart}`;
  const { part, assets } = makeMoleculePart(file, params, {
    id: partId,
    name: options.name ?? (file.source.fileName.replace(/(\.(pdb|ent|cif|mmcif|txt|gz))+$/i, '') || 'Molecule'),
    place: options.place ?? { xMm: d.widthMm / 2, yMm: d.heightMm / 2 },
    drawn: options.drawn,
  });
  return { workspace: withIllustration(withContentAssets(ws, assets), { ...d, nextPart: d.nextPart + 1, parts: [...d.parts, part] }), partId };
}

/** Changes that need no new picture: name, place, look, and whether the part is shown. */
export function changePart(ws: SigCurveWorkspace, illustrationId: string, partId: string, change: Partial<Pick<IllustrationPart, 'name' | 'place' | 'hidden' | 'style'>>): SigCurveWorkspace {
  return withPart(ws, illustrationId, { ...partOf(ws, illustrationId, partId), ...change });
}

/** Takes a part and the files only it used out. Its number is not given again; parts attached to it stay where they are. */
export function removePart(ws: SigCurveWorkspace, illustrationId: string, partId: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  const next: Illustration = {
    ...d,
    parts: d.parts.filter((p) => p !== part).map((p) => (p.attach?.to === partId ? { ...p, attach: undefined } : p)),
    ...(d.states ? { states: d.states.map((s) => ({ ...s, overrides: s.overrides.filter((o) => o.partId !== partId) })) } : {}),
  };
  return withoutUnusedAssets(withIllustration(ws, next), assetIdsOf(d, part));
}

const unpacked = new Map<string, { data: string; model: StructureModel }>();
/** The structure of a molecule, for its settings and for finding residues. Read from the project once and then kept. */
export function moleculeStructure(ws: Pick<SigCurveWorkspace, 'assets'>, part: { params: Pick<MoleculePartParams, 'structureAssetId'> }): StructureModel {
  const id = part.params.structureAssetId;
  const data = ws.assets?.find((a) => a.id === id)?.data;
  if (!data) throw new Error('The structure data of this molecule is not in the project. Link its file again to change it');
  const known = unpacked.get(id);
  if (known?.data === data) return known.model;
  const { model } = unpackStructure(base64ToBytes(data));
  if (unpacked.size >= 4) unpacked.clear();
  unpacked.set(id, { data, model });
  return model;
}

export type MoleculeChange = Partial<Omit<MoleculePartParams, 'structureAssetId'>>;
/**
 * Changes the settings of a molecule; a field set to `undefined` is taken away. The picture is drawn again,
 * with the current method, only when something it depends on is different: `redrawn` tells. Changing the
 * model reads the original file again, so it needs that file.
 */
export function changeMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string, change: MoleculeChange, drawn?: MoleculeDrawing): { workspace: SigCurveWorkspace; redrawn: boolean } {
  const part = partOf(ws, illustrationId, partId);
  let from = ws;
  const params: MoleculePartParams = { ...part.params, ...change, structureAssetId: part.params.structureAssetId };
  if (params.model !== part.params.model) {
    const file = readMoleculeFile(originalFile(ws, part.source), { model: params.model });
    from = withContentAssets(ws, [file.structure]);
    params.structureAssetId = file.structure.id;
  }
  if (moleculeInputsHash(params) === part.drawing.inputsHash) return { workspace: withPart(from, illustrationId, { ...part, params }), redrawn: false };
  return { workspace: redrawn(from, illustrationId, { ...part, params }, drawn), redrawn: true };
}

/** Draws a molecule again with the current method, for a picture made by an older one or one that is missing. */
export function updateMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string, drawn?: MoleculeDrawing): SigCurveWorkspace {
  return redrawn(ws, illustrationId, partOf(ws, illustrationId, partId), drawn);
}

/** Pictures for the part and for each state that has its own; the old ones go. */
function redrawn(ws: SigCurveWorkspace, illustrationId: string, part: IllustrationPart, drawn?: MoleculeDrawing): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const before = d.parts.find((p) => p.id === part.id)!;
  const model = moleculeStructure(ws, part);
  const own = storeMoleculeDrawing(part.name, drawnFrom(model, part.params, drawn));
  const assets = [own.asset];
  const states = d.states?.map((s) => ({
    ...s,
    overrides: s.overrides.map((o) => {
      if (o.partId !== part.id || !o.drawing) return o;
      const params = { ...part.params, ...(o.view ? { view: o.view } : {}), ...(o.conformation !== undefined ? { conformation: o.conformation } : {}) };
      const made = storeMoleculeDrawing(part.name, drawnFrom(model, params));
      assets.push(made.asset);
      return { ...o, drawing: made.drawing satisfies PartDrawing };
    }),
  }));
  const next: Illustration = { ...d, parts: d.parts.map((p) => (p === before ? { ...part, drawing: own.drawing } : p)), ...(states ? { states } : {}) };
  return withoutUnusedAssets(withIllustration(withContentAssets(ws, assets), next), assetIdsOf(d, before));
}

function originalFile(ws: SigCurveWorkspace, source: StructureSource): MoleculeFileInput {
  const asset = ws.assets?.find((a) => a.id === source.fileAssetId);
  if (!asset?.data) throw new Error(`The file ${source.fileName} is not in the project. Link it again to read another model from it`);
  const bytes = base64ToBytes(asset.data);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) throw new Error(`The file ${source.fileName} is compressed. Open it again to read another model from it`);
  return { name: source.fileName, text: new TextDecoder().decode(bytes), bytes };
}

/** Every source of a structure in the project, changed by `change`. */
function withSources(ws: SigCurveWorkspace, change: (source: StructureSource) => StructureSource): SigCurveWorkspace {
  const parts = (d: Illustration): IllustrationPart[] =>
    d.parts.map((p) => ({
      ...p,
      source: change(p.source),
      params: p.params.conformations ? { ...p.params, conformations: p.params.conformations.map((c) => ({ ...c, source: change(c.source) })) } : p.params,
    }));
  return withIllustrations(ws, (ws.illustrations ?? []).map((d) => ({ ...d, parts: parts(d) })));
}

/**
 * Takes an original structure file out of the project, for every part that was made from it. The record of the
 * file, the structure as it was read (the coordinates) and the pictures stay, so the molecules can still be changed.
 */
export function removeOriginalFile(ws: SigCurveWorkspace, fileAssetId: string): SigCurveWorkspace {
  const next = withSources(ws, (s) => {
    if (s.fileAssetId !== fileAssetId) return s;
    const { fileAssetId: _gone, ...rest } = s;
    return rest;
  });
  return withoutUnusedAssets(next, [fileAssetId]);
}

/**
 * Puts a removed file back. It has to be the same file to the last byte. Structure data that went missing is
 * read from it again. Nothing is drawn.
 */
export function linkOriginalFile(ws: SigCurveWorkspace, illustrationId: string, partId: string, input: MoleculeFileInput): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  const file = readMoleculeFile(input, { model: part.params.model });
  const { fileHash } = part.source;
  if (file.source.fileHash !== fileHash) throw new Error(`This is not the file the molecule was made from (${part.source.fileName}), or it was changed since`);
  const linked = withSources(withContentAssets(ws, [file.original]), (s) => (s.fileHash === fileHash ? { ...s, fileAssetId: file.original.id } : s));
  if (ws.assets?.some((a) => a.id === part.params.structureAssetId && a.data)) return linked;
  const again = partOf(linked, illustrationId, partId);
  return withPart(withContentAssets(linked, [file.structure]), illustrationId, { ...again, params: { ...again.params, structureAssetId: file.structure.id } });
}
