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
 *
 * A structure nobody else has: `keepPictureOnly` takes its coordinates and its file out of the project and leaves
 * the picture, `linkOriginalFile` puts them back from the same file. Neither draws anything.
 */

import type { Illustration, IllustrationPart, MoleculeCompare, MoleculePart, MoleculePartParams, PartDrawing, PartOverride, PartPlace, StructureSource } from '../schema/illustration-types.js';
import { withSchemaVersion } from '../schema/schema-version.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import type { StructureModel } from '../structure/model.js';
import { base64ToBytes } from '../traces/samples.js';
import { withContentAssets, withoutUnusedAssets } from './content-assets.js';
import { drawnFrom, makeMoleculePart, moleculeInputsHash, readMoleculeFile, storeMoleculeDrawing, type MoleculeDrawing, type MoleculeFile, type MoleculeFileInput } from './molecule.js';
import { heldAttachments, settleAttachments, withMarkTurns } from './attach.js';
import { partToPage } from './part-geometry.js';
import { conformationModels, moleculeStructure } from './structure-of.js';

export { conformationModels, moleculeStructure };

export function findIllustration(ws: Pick<SigCurveWorkspace, 'illustrations'>, id: string): Illustration | undefined {
  return ws.illustrations?.find((d) => d.id === id);
}
export function illustrationOf(ws: SigCurveWorkspace, id: string): Illustration {
  const found = findIllustration(ws, id);
  if (!found) throw new Error('This illustration is not in the project');
  return found;
}
export function partOf(ws: SigCurveWorkspace, illustrationId: string, partId: string): IllustrationPart {
  const found = illustrationOf(ws, illustrationId).parts.find((p) => p.id === partId);
  if (!found) throw new Error('This part is not in the illustration');
  return found;
}
/** Whether a part is a molecule: the one kind with a structure, a stored picture and a source. */
export function isMolecule(part: IllustrationPart): part is MoleculePart {
  return part.type === 'molecule';
}
function moleculeOf(ws: SigCurveWorkspace, illustrationId: string, partId: string): MoleculePart {
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  return part;
}
function withIllustrations(ws: SigCurveWorkspace, illustrations: Illustration[]): SigCurveWorkspace {
  return withSchemaVersion({ ...ws, illustrations });
}
/** The project with one of its drawings replaced. For the functions of this folder; screens use the ones that keep everything in order. */
export function withIllustration(ws: SigCurveWorkspace, next: Illustration): SigCurveWorkspace {
  return withIllustrations(ws, (ws.illustrations ?? []).map((d) => (d.id === next.id ? next : d)));
}
/**
 * The project with a part that was changed by hand: the part stays attached where it was, at its new distance,
 * and what rides on it follows.
 */
export function withChangedPart(ws: SigCurveWorkspace, illustrationId: string, next: IllustrationPart): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const was = d.parts.find((p) => p.id === next.id);
  if (!was) throw new Error('This part is not in the illustration');
  const turned = (was.place.turnDeg ?? 0) !== (next.place.turnDeg ?? 0) || (was.place.flipped === true) !== (next.place.flipped === true);
  const marked = turned ? withMarkTurns(d, was) : d;
  const held = heldAttachments(ws, marked, next);
  return withIllustration(ws, settleAttachments(ws, { ...marked, parts: marked.parts.map((p) => (p.id === held.id ? held : p)) }));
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

/** Changes the name or the page of a drawing. Its parts keep their places, counted from the left and top edge. */
export function changeIllustration(ws: SigCurveWorkspace, id: string, change: Partial<Pick<Illustration, 'name' | 'widthMm' | 'heightMm' | 'look'>>): SigCurveWorkspace {
  const d = illustrationOf(ws, id);
  const next = { ...d, ...change };
  if (!(next.widthMm > 0) || !(next.heightMm > 0)) throw new Error('An illustration needs a width and a height above zero');
  return next.name === d.name && next.widthMm === d.widthMm && next.heightMm === d.heightMm && next.look === d.look ? ws : withIllustration(ws, next);
}

/**
 * A second drawing with the same parts, for a panel that was duplicated: each can then be changed alone. The
 * structures, files and pictures are stored once and shared until one of the two is changed. `id` has to be new.
 */
export function copyIllustration(ws: SigCurveWorkspace, id: string, of: { id: string; name?: string }): SigCurveWorkspace {
  const d = illustrationOf(ws, id);
  if (findIllustration(ws, of.id)) throw new Error('There is already an illustration with this id');
  const copy = JSON.parse(JSON.stringify(d)) as Illustration;
  return withIllustrations(ws, [...ws.illustrations!, { ...copy, id: of.id, name: of.name ?? d.name }]);
}

/** The drawings that a figure panel shows. */
function shownIllustrations(ws: SigCurveWorkspace): Set<string> {
  return new Set(ws.layouts.flatMap((l) => l.panels.flatMap((p) => (p.content?.kind === 'illustration' ? [p.content.illustrationId] : []))));
}

/**
 * Takes out every drawing that no figure panel shows, with the files only it used: a drawing is reached through
 * its panel, so one without a panel would stay in the project unseen, with its structures. The same object when
 * every drawing is shown.
 */
export function withoutUnshownIllustrations(ws: SigCurveWorkspace): SigCurveWorkspace {
  if (!ws.illustrations?.length) return ws;
  const shown = shownIllustrations(ws);
  return ws.illustrations.filter((d) => !shown.has(d.id)).reduce((next, d) => removeIllustration(next, d.id), ws);
}

/** Takes a drawing and the files only it used out of the project. Not while a figure panel shows it. */
export function removeIllustration(ws: SigCurveWorkspace, id: string): SigCurveWorkspace {
  const d = illustrationOf(ws, id);
  if (shownIllustrations(ws).has(id)) throw new Error('This illustration is still shown in a figure');
  return withoutUnusedAssets(withIllustrations(ws, ws.illustrations!.filter((x) => x !== d)), d.parts.flatMap((p) => assetIdsOf(d, p)));
}

/** The assets a part names, in the drawing and in its states. */
function assetIdsOf(d: Illustration, part: IllustrationPart): string[] {
  if (part.type === 'artwork') return [part.art.assetId];
  if (!isMolecule(part)) return [];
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
  return withChangedPart(ws, illustrationId, { ...partOf(ws, illustrationId, partId), ...change } as IllustrationPart);
}

/** A group that is left with one part is no group any more. */
export function withoutLoneGroups(parts: readonly IllustrationPart[]): IllustrationPart[] {
  const count = new Map<string, number>();
  for (const p of parts) if (p.group) count.set(p.group, (count.get(p.group) ?? 0) + 1);
  return parts.map((p): IllustrationPart => {
    if (!p.group || (count.get(p.group) ?? 0) > 1) return p;
    const { group: _group, ...rest } = p;
    return rest as IllustrationPart;
  });
}

/** Takes a part and the files only it used out. Its number is not given again; parts attached to it stay where they are. */
export function removePart(ws: SigCurveWorkspace, illustrationId: string, partId: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  // the modifications of a part go with it
  const gone = new Set([partId, ...d.parts.filter((p) => p.type === 'ptm' && p.attach?.to === partId).map((p) => p.id)]);
  const next: Illustration = {
    ...d,
    parts: withoutLoneGroups(d.parts.filter((p) => !gone.has(p.id)).map((p) => withoutHost(p, partId))),
    ...(d.states ? { states: d.states.map((s) => ({ ...s, overrides: s.overrides.filter((o) => !gone.has(o.partId)) })) } : {}),
  };
  return withoutUnusedAssets(withIllustration(ws, next), assetIdsOf(d, part));
}

/** A part that no longer rides on `hostId`. It stays where it is. */
function withoutHost(part: IllustrationPart, hostId: string): IllustrationPart {
  let next = part;
  if (next.attach?.to === hostId) {
    const { attach: _gone, ...rest } = next;
    next = rest as IllustrationPart;
  }
  if (next.type === 'arrow' && next.attachEnd?.to === hostId) {
    const { attachEnd: _gone, ...rest } = next;
    next = rest;
  }
  return next;
}


export type MoleculeChange = Partial<Omit<MoleculePartParams, 'structureAssetId'>>;
/**
 * Changes the settings of a molecule; a field set to `undefined` is taken away. The picture is drawn again,
 * with the current method, only when something it depends on is different: `redrawn` tells. Changing the
 * model reads the original file again, so it needs that file; a screen that has read the other model already
 * (from a compressed file, or in a worker) gives it as `read`.
 */
export function changeMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string, change: MoleculeChange, drawn?: MoleculeDrawing, read?: MoleculeFile): { workspace: SigCurveWorkspace; redrawn: boolean } {
  const part = moleculeOf(ws, illustrationId, partId);
  let from = ws;
  const params: MoleculePartParams = { ...part.params, ...change, structureAssetId: part.params.structureAssetId };
  // turned or resized by hand, a molecule is no longer where matching put it on another
  if (params.placed && !('placed' in change) && ('view' in change || 'size' in change || 'assembly' in change)) delete params.placed;
  if (params.model !== part.params.model) {
    const file = read ?? readMoleculeFile(originalFile(ws, part.source), { model: params.model });
    if (file.source.fileHash !== part.source.fileHash) throw new Error(`This is not the file the molecule was made from (${part.source.fileName}), or it was changed since`);
    if (file.model.modelNumber !== params.model) throw new Error(`Model ${params.model} was not read from the file`);
    from = withContentAssets(ws, [file.structure]);
    params.structureAssetId = file.structure.id;
  }
  if (moleculeInputsHash(params) === part.drawing.inputsHash) return { workspace: withChangedPart(from, illustrationId, { ...part, params }), redrawn: false };
  return { workspace: redrawn(from, illustrationId, { ...part, params }, drawn), redrawn: true };
}

/** Draws a molecule again with the current method, for a picture made by an older one or one that is missing. */
export function updateMolecule(ws: SigCurveWorkspace, illustrationId: string, partId: string, drawn?: MoleculeDrawing): SigCurveWorkspace {
  return redrawn(ws, illustrationId, moleculeOf(ws, illustrationId, partId), drawn);
}

/** Whether a comparison shows anything: the other conformation behind, arrows or colors. */
export const comparesSomething = (compare: MoleculeCompare | undefined): compare is MoleculeCompare => !!compare && !!(compare.outline || compare.arrows || compare.color);
/** Whether two comparisons show the same; one that shows nothing is the same as none. */
export function sameCompare(a: MoleculeCompare | undefined, b: MoleculeCompare | undefined): boolean {
  if (!comparesSomething(a) || !comparesSomething(b)) return !comparesSomething(a) && !comparesSomething(b);
  return a.with === b.with && !!a.outline === !!b.outline && !!a.arrows === !!b.arrows && !!a.color === !!b.color;
}
/** The settings a state draws a molecule from: its own conformation, comparison and view, everything else shared. */
export function paramsInState(params: MoleculePartParams, override: Pick<PartOverride, 'conformation' | 'compare' | 'view'> | undefined): MoleculePartParams {
  if (!override || (override.conformation === undefined && override.compare === undefined && !override.view)) return params;
  const { conformation: _shown, compare: _compared, ...rest } = params;
  const conformation = override.conformation === undefined ? params.conformation : override.conformation || undefined;
  const compare = override.compare === undefined ? params.compare : comparesSomething(override.compare) ? override.compare : undefined;
  return { ...rest, ...(override.view ? { view: override.view } : {}), ...(conformation ? { conformation } : {}), ...(compare ? { compare } : {}) };
}

/**
 * Where a molecule lies with a new picture, so that it does not jump: the middle of the molecule (the point its
 * view turns about) stays where it is on the page, whatever the box of the new picture is.
 */
export function placeKeepingMolecule(place: PartPlace, before: Pick<PartDrawing, 'frame' | 'widthMm' | 'heightMm'>, after: Pick<PartDrawing, 'frame' | 'widthMm' | 'heightMm'>): PartPlace {
  if (!before.frame || !after.frame) return place;
  // a picture at another scale grows or shrinks about its own middle
  const k = after.frame.scale / before.frame.scale;
  const from = [(before.frame.left - before.widthMm / 2) * k, (before.frame.top - before.heightMm / 2) * k] as const;
  const to = [after.frame.left - after.widthMm / 2, after.frame.top - after.heightMm / 2] as const;
  if (Math.abs(from[0] - to[0]) < 5e-4 && Math.abs(from[1] - to[1]) < 5e-4) return place;
  const [x, y] = partToPage(place, from);
  const [dx, dy] = partToPage({ ...place, xMm: 0, yMm: 0 }, to);
  // finer than places are shown, so that a picture that grows and shrinks again is back where it was
  return { ...place, xMm: Math.round((x - dx) * 1e6) / 1e6 + 0, yMm: Math.round((y - dy) * 1e6) / 1e6 + 0 };
}

/** Pictures for the part and for each state that has its own; the old ones go. */
function redrawn(ws: SigCurveWorkspace, illustrationId: string, part: MoleculePart, drawn?: MoleculeDrawing): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const before = d.parts.find((p) => p.id === part.id)!;
  const model = moleculeStructure(ws, part);
  const others = conformationModels(ws, part.params);
  const own = storeMoleculeDrawing(part.name, drawnFrom(model, part.params, drawn, others));
  const assets = [own.asset];
  const states = d.states?.map((s) => ({
    ...s,
    overrides: s.overrides.map((o) => {
      if (o.partId !== part.id || !o.drawing) return o;
      const made = storeMoleculeDrawing(part.name, drawnFrom(model, paramsInState(part.params, o), undefined, others));
      assets.push(made.asset);
      return { ...o, drawing: made.drawing satisfies PartDrawing };
    }),
  }));
  const stored = withContentAssets(ws, assets);
  // the molecule stays where it is though its box may be another, and stays attached there
  const place = isMolecule(before) ? placeKeepingMolecule(part.place, before.drawing, own.drawing) : part.place;
  const moved: MoleculePart = { ...part, place, drawing: own.drawing };
  const held = place === part.place ? moved : heldAttachments(stored, { ...d, parts: d.parts.map((p) => (p === before ? moved : p)) }, moved);
  const next: Illustration = { ...d, parts: d.parts.map((p) => (p === before ? held : p)), ...(states ? { states } : {}) };
  // what is attached to a residue of the molecule goes where the residue is in the new picture
  return withoutUnusedAssets(withIllustration(stored, settleAttachments(stored, next)), assetIdsOf(d, before));
}

/**
 * Reads another model from the file a molecule was made from, for a conformation. Needs the file in the
 * project, and not compressed.
 */
export function readModelOfFile(ws: SigCurveWorkspace, source: StructureSource, model: number): MoleculeFile {
  return readMoleculeFile(originalFile(ws, source), { model });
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
    d.parts.map((p) =>
      isMolecule(p)
        ? {
            ...p,
            source: change(p.source),
            params: p.params.conformations ? { ...p.params, conformations: p.params.conformations.map((c) => ({ ...c, source: change(c.source) })) } : p.params,
          }
        : p,
    );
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

/** Every structure in the project with the record of its file: of the parts and of their conformations. */
function structuresOf(ws: SigCurveWorkspace): { structureAssetId: string; source: StructureSource }[] {
  return (ws.illustrations ?? []).flatMap((d) =>
    d.parts.filter(isMolecule).flatMap((p) => [{ structureAssetId: p.params.structureAssetId, source: p.source }, ...(p.params.conformations ?? []).map((c) => ({ structureAssetId: c.structureAssetId, source: c.source }))]),
  );
}

/**
 * Keeps the picture only: takes the structure as it was read (the coordinates) and the original file out of the
 * project, for every molecule that was made from the file of this part. The pictures and the records of the file
 * stay and are marked `pictureOnly`, so that Check Project reports a choice and not a fault. The molecules
 * cannot be changed until `linkOriginalFile` puts the file back. Nothing is drawn.
 */
export function keepPictureOnly(ws: SigCurveWorkspace, illustrationId: string, partId: string): SigCurveWorkspace {
  const { fileHash } = moleculeOf(ws, illustrationId, partId).source;
  const all = structuresOf(ws);
  const ids = (list: typeof all): (string | undefined)[] => list.flatMap((s) => [s.structureAssetId, s.source.fileAssetId]);
  // the same structure can also have come from another file (a compressed copy): then it stays
  const needed = new Set(ids(all.filter((s) => s.source.fileHash !== fileHash)));
  const gone = new Set(ids(all.filter((s) => s.source.fileHash === fileHash)).filter((id) => id !== undefined && !needed.has(id)));
  const marked = all.every((s) => s.source.fileHash !== fileHash || (s.source.pictureOnly && s.source.fileAssetId === undefined));
  if (marked && !ws.assets?.some((a) => gone.has(a.id))) return ws;
  const next = withSources(ws, (s) => {
    if (s.fileHash !== fileHash) return s;
    const { fileAssetId: _gone, ...rest } = s;
    return { ...rest, pictureOnly: true };
  });
  return { ...next, assets: next.assets?.filter((a) => !gone.has(a.id)) };
}

/**
 * Puts a removed file back. It has to be the same file to the last byte. Structure data that went missing, or
 * was taken out by `keepPictureOnly`, is read from it again for every molecule made from this file, each from
 * the model it shows. Nothing is drawn.
 */
export function linkOriginalFile(ws: SigCurveWorkspace, illustrationId: string, partId: string, input: MoleculeFileInput, read?: MoleculeFile): SigCurveWorkspace {
  const part = moleculeOf(ws, illustrationId, partId);
  const file = read?.model.modelNumber === part.params.model ? read : readMoleculeFile(input, { model: part.params.model });
  const { fileHash } = part.source;
  if (file.source.fileHash !== fileHash) throw new Error(`This is not the file the molecule was made from (${part.source.fileName}), or it was changed since`);
  let next = withSources(withContentAssets(ws, [file.original]), (s) => {
    if (s.fileHash !== fileHash) return s;
    const { pictureOnly: _mark, ...rest } = s;
    return { ...rest, fileAssetId: file.original.id };
  });
  const models = new Map([[part.params.model, file]]);
  for (const d of next.illustrations ?? []) {
    for (const p of d.parts) {
      if (!isMolecule(p) || p.source.fileHash !== fileHash || next.assets?.some((a) => a.id === p.params.structureAssetId && a.data)) continue;
      let again = models.get(p.params.model);
      if (!again) models.set(p.params.model, (again = readMoleculeFile(input, { model: p.params.model })));
      next = withPart(withContentAssets(next, [again.structure]), d.id, { ...p, params: { ...p.params, structureAssetId: again.structure.id } });
    }
  }
  return next;
}
