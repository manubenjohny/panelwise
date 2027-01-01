/**
 * States of a drawing: named versions that share its parts. A state says which conformation each molecule
 * shows and which parts are hidden, and it can hold a part's own place, look and settings. Everything a state
 * does not hold is the same in every state, so a change made in one is seen in all. A figure panel shows one state, and "New panel with
 * another state" puts resting, open and inactivated side by side.
 *
 *     const { workspace, stateId } = addState(ws, id, 'Open');
 *     next = setStateConformation(workspace, id, stateId, partId, conformationId);
 *     panel.content = { kind: 'illustration', illustrationId: id, stateId };
 *
 * For a screen that edits a drawing while a state is shown:
 *
 *     const world = stateWorld(ws, id, stateId);                     // the project as the state shows it: read and preview from this
 *     const next = editInState(ws, id, stateId, (w) => changePart(w, id, partId, { place }));   // any change, made in that world
 *
 * `illustrationInState` is what everything that only reads uses (the figure, the exports, Check Project).
 */

import type { DrawnPart, Illustration, IllustrationPart, IllustrationState, MoleculeCompare, MoleculePart, PartOverride, PartPlace } from '../schema/illustration-types.js';
import type { SigCurveWorkspace, WorkspaceAsset } from '../schema/types.js';
import { attachmentForBand, settleAttachments } from './attach.js';
import { proteinBand } from './proteins.js';
import { withContentAssets, withoutUnusedAssets } from './content-assets.js';
import { scaledParams } from './drawing-page.js';
import { drawnFrom, moleculeInputsHash, storeMoleculeDrawing, type MoleculeDrawing } from './molecule.js';
import { comparesSomething, conformationModels, illustrationOf, isMolecule, moleculeStructure, paramsInState, partOf, sameCompare, withIllustration } from './project.js';

type Assets = Pick<SigCurveWorkspace, 'assets'>;

export function stateOf(illustration: Pick<Illustration, 'states'>, stateId: string | undefined): IllustrationState | undefined {
  return stateId === undefined ? undefined : illustration.states?.find((s) => s.id === stateId);
}

/** One part as a state shows it. The same object when the state says nothing about it. */
function partInState(part: IllustrationPart, o: PartOverride | undefined): IllustrationPart {
  if (!o) return part;
  let next = part;
  if (o.place) next = { ...next, place: o.place };
  if (o.style) {
    const { style: _style, ...rest } = next;
    next = (Object.keys(o.style).length ? { ...rest, style: o.style } : rest) as IllustrationPart;
  }
  if (o.params && !isMolecule(next)) next = { ...next, params: o.params } as IllustrationPart;
  if (o.hidden !== undefined && o.hidden !== (part.hidden ?? false)) {
    const { hidden: _hidden, ...rest } = next;
    next = (o.hidden ? { ...rest, hidden: true } : rest) as IllustrationPart;
  }
  if (isMolecule(next) && o.drawing) next = { ...next, drawing: o.drawing, params: paramsInState(next.params, o) };
  return next;
}

/**
 * A protein shape that sits in a membrane and has a size of its own in a state: the membrane crosses it there
 * where it crosses it in the drawing itself. What is stored is the seat of the drawing's own size.
 */
function seatedAs(d: Pick<Illustration, 'parts'>, base: IllustrationPart, shown: IllustrationPart, back = false): IllustrationPart {
  if (base.type !== 'protein' || shown.type !== 'protein' || !shown.attach || shown.params === base.params) return shown;
  const [own, here] = [proteinBand(base.params), proteinBand(shown.params)];
  if (own === null || here === null || own === here) return shown;
  if (d.parts.find((x) => x.id === shown.attach!.to)?.type !== 'membrane') return shown;
  return { ...shown, attach: back ? attachmentForBand(shown.attach, here, own) : attachmentForBand(shown.attach, own, here) };
}

const resolved = new WeakMap<Illustration, Map<string, { assets: WorkspaceAsset[] | undefined; shown: Illustration }>>();

/**
 * A drawing as one of its states shows it: every molecule with the conformation and the picture of the state,
 * hidden parts hidden, and what is attached to a residue where that residue is in this conformation. A plain
 * drawing comes back, so everything that draws or describes a drawing works on it unchanged. Without a state,
 * or with one that is not there, the drawing itself.
 */
export function illustrationInState(ws: Assets, illustration: Illustration, stateId: string | undefined): Illustration {
  const state = stateOf(illustration, stateId);
  if (!state || !state.overrides.length) return illustration;
  let known = resolved.get(illustration);
  if (!known) resolved.set(illustration, (known = new Map()));
  const before = known.get(state.id);
  if (before && before.assets === ws.assets) return before.shown;
  const by = new Map(state.overrides.map((o) => [o.partId, o]));
  const parts = illustration.parts.map((p) => seatedAs(illustration, p, partInState(p, by.get(p.id))));
  const shown = parts.every((p, i) => p === illustration.parts[i]) ? illustration : settleAttachments(ws, { ...illustration, parts });
  known.set(state.id, { assets: ws.assets, shown });
  return shown;
}

/** The project as a state of one drawing shows it: for reading and for previews on a screen that edits the drawing in that state. */
export function stateWorld(ws: SigCurveWorkspace, illustrationId: string, stateId: string | undefined): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const shown = illustrationInState(ws, d, stateId);
  return shown === d ? ws : { ...ws, illustrations: ws.illustrations!.map((x) => (x === d ? shown : x)) };
}

/** The drawing itself is the first state of the list; it has no id. */
export const FIRST_STATE_NAME = 'State 1';
/** The states a panel can show, the drawing itself first. One entry when the drawing has no states. */
export function statesOf(illustration: Pick<Illustration, 'states' | 'stateName'>): { id: string | undefined; name: string }[] {
  return [{ id: undefined, name: illustration.stateName?.trim() || FIRST_STATE_NAME }, ...(illustration.states ?? []).map((s) => ({ id: s.id as string | undefined, name: s.name }))];
}
/** The name of the state a panel shows; '' for a drawing without states, which has nothing to tell apart. */
export function stateLabel(illustration: Pick<Illustration, 'states' | 'stateName'>, stateId: string | undefined): string {
  if (!illustration.states?.length) return '';
  return stateOf(illustration, stateId)?.name ?? (illustration.stateName?.trim() || FIRST_STATE_NAME);
}
const nextStateId = (states: readonly IllustrationState[]): string => `state-${1 + Math.max(0, ...states.map((s) => Number(/-(\d+)$/.exec(s.id)?.[1] ?? 0)))}`;

/** A new state that shows the drawing as it is: nothing differs yet. */
export function addState(ws: SigCurveWorkspace, illustrationId: string, name?: string): { workspace: SigCurveWorkspace; stateId: string } {
  const d = illustrationOf(ws, illustrationId);
  const states = d.states ?? [];
  const stateId = nextStateId(states);
  const made: IllustrationState = { id: stateId, name: name?.trim() || `State ${states.length + 2}`, overrides: [] };
  return { workspace: withIllustration(ws, { ...d, states: [...states, made] }), stateId };
}

/** A new state that shows what another state shows, to change from there. */
export function copyState(ws: SigCurveWorkspace, illustrationId: string, fromStateId: string | undefined, name?: string): { workspace: SigCurveWorkspace; stateId: string } {
  const added = addState(ws, illustrationId, name);
  const d = illustrationOf(added.workspace, illustrationId);
  const from = stateOf(d, fromStateId);
  if (!from) return added;
  return { workspace: withIllustration(added.workspace, { ...d, states: d.states!.map((s) => (s.id === added.stateId ? { ...s, overrides: from.overrides.map((o) => ({ ...o })) } : s)) }), stateId: added.stateId };
}

/** Names a state; without a state id, the drawing itself as the first of its states. */
export function renameState(ws: SigCurveWorkspace, illustrationId: string, stateId: string | undefined, name: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const next = name.trim();
  if (stateId === undefined) return !next || next === (d.stateName ?? '') ? ws : withIllustration(ws, { ...d, stateName: next });
  const state = stateOf(d, stateId);
  if (!state) throw new Error('This state is not one of the drawing');
  return !next || next === state.name ? ws : withIllustration(ws, { ...d, states: d.states!.map((s) => (s === state ? { ...s, name: next } : s)) });
}

/** Takes a state away, with the pictures only it used. Panels that showed it show the drawing itself. */
export function removeState(ws: SigCurveWorkspace, illustrationId: string, stateId: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const state = stateOf(d, stateId);
  if (!state) return ws;
  const states = d.states!.filter((s) => s !== state);
  const { states: _states, ...rest } = d;
  const layouts = ws.layouts.map((l) =>
    l.panels.some((p) => p.content?.kind === 'illustration' && p.content.illustrationId === illustrationId && p.content.stateId === stateId)
      ? {
          ...l,
          panels: l.panels.map((p) => {
            if (p.content?.kind !== 'illustration' || p.content.illustrationId !== illustrationId || p.content.stateId !== stateId) return p;
            const { stateId: _gone, ...content } = p.content;
            return { ...p, content };
          }),
        }
      : l,
  );
  const next = withIllustration({ ...ws, layouts }, states.length ? { ...rest, states } : rest);
  return withoutUnusedAssets(next, state.overrides.map((o) => o.drawing?.assetId));
}

/** The override of a part in a state with something changed; an override that says nothing any more is dropped. */
function withOverride(d: Illustration, stateId: string, partId: string, change: (o: PartOverride) => PartOverride): Illustration {
  const state = stateOf(d, stateId);
  if (!state) throw new Error('This state is not one of the drawing');
  const before = state.overrides.find((o) => o.partId === partId);
  const made = change(before ?? { partId });
  const says = Object.entries(made).some(([k, v]) => k !== 'partId' && v !== undefined);
  const overrides = [...state.overrides.filter((o) => o !== before), ...(says ? [Object.fromEntries(Object.entries(made).filter(([, v]) => v !== undefined)) as unknown as PartOverride] : [])];
  return { ...d, states: d.states!.map((s) => (s === state ? { ...s, overrides } : s)) };
}

/** No comparison in a state, whatever the drawing itself compares with. */
const NO_COMPARE: MoleculeCompare = { with: '' };

/**
 * What a molecule shows in a state, changed: its conformation and what it is compared with. What is the same
 * as the drawing itself shows is not written down, so the state follows the drawing there. The picture of the
 * state is drawn when the one it has does not fit.
 */
function withStateShows(ws: SigCurveWorkspace, illustrationId: string, stateId: string, partId: string, change: (o: PartOverride) => PartOverride, drawn?: MoleculeDrawing): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  const old = stateOf(d, stateId)?.overrides.find((o) => o.partId === partId);
  let wanted = change(old ?? { partId });
  if (wanted.conformation !== undefined && (wanted.conformation || undefined) === part.params.conformation) wanted = { ...wanted, conformation: undefined };
  if (wanted.compare !== undefined && sameCompare(wanted.compare, part.params.compare)) wanted = { ...wanted, compare: undefined };
  if (wanted.compare !== undefined && !comparesSomething(wanted.compare)) wanted = { ...wanted, compare: NO_COMPARE };
  const own = wanted.conformation !== undefined || wanted.compare !== undefined || !!wanted.view;
  if (!own) {
    if (!old || (old.conformation === undefined && old.compare === undefined && !old.drawing)) return ws;
    const next = withOverride(d, stateId, partId, () => ({ ...wanted, drawing: undefined }));
    return withoutUnusedAssets(withIllustration(ws, next), [old.drawing?.assetId]);
  }
  const params = paramsInState(part.params, wanted);
  const fits = old?.drawing?.inputsHash === moleculeInputsHash(params);
  if (fits && old.conformation === wanted.conformation && JSON.stringify(old.compare) === JSON.stringify(wanted.compare)) return ws;
  const made = fits ? undefined : storeMoleculeDrawing(part.name, drawnFrom(moleculeStructure(ws, part), params, drawn, conformationModels(ws, part.params)));
  const stored = made ? withContentAssets(ws, [made.asset]) : ws;
  const next = withOverride(d, stateId, partId, () => ({ ...wanted, drawing: made ? made.drawing : old!.drawing }));
  return withoutUnusedAssets(withIllustration(stored, next), [old?.drawing?.assetId]);
}

/**
 * Which conformation a molecule shows in a state: the id of a conformation, '' for the first structure, or
 * `undefined` for what the drawing itself shows. The picture of the state is drawn when it is not there yet.
 */
export function setStateConformation(ws: SigCurveWorkspace, illustrationId: string, stateId: string, partId: string, conformationId: string | undefined, drawn?: MoleculeDrawing): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  if (conformationId && !part.params.conformations?.some((c) => c.id === conformationId)) throw new Error('This conformation is not one of the molecule');
  return withStateShows(ws, illustrationId, stateId, partId, (o) => ({ ...o, conformation: conformationId }), drawn);
}

/**
 * What a molecule is compared with in a state: a comparison, `null` for none here (though the drawing itself
 * may have one), or `undefined` for what the drawing itself shows. So one state can show a conformation on its
 * own and another the same conformation over a pale shape of the first.
 */
export function setStateCompare(ws: SigCurveWorkspace, illustrationId: string, stateId: string, partId: string, compare: MoleculeCompare | null | undefined, drawn?: MoleculeDrawing): SigCurveWorkspace {
  const part = partOf(ws, illustrationId, partId);
  if (!isMolecule(part)) throw new Error('This part is not a molecule');
  if (compare && compare.with && !part.params.conformations?.some((c) => c.id === compare.with)) throw new Error('This conformation is not one of the molecule');
  return withStateShows(ws, illustrationId, stateId, partId, (o) => ({ ...o, compare: compare === null ? NO_COMPARE : compare }), drawn);
}

/** Whether a part is hidden in a state: true, false, or `undefined` for as the drawing itself has it. */
export function setStateHidden(ws: SigCurveWorkspace, illustrationId: string, stateId: string, partId: string, hidden: boolean | undefined): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const part = partOf(ws, illustrationId, partId);
  const value = hidden === undefined || hidden === (part.hidden ?? false) ? undefined : hidden;
  const old = stateOf(d, stateId)?.overrides.find((o) => o.partId === partId);
  if (old?.hidden === value) return ws;
  return withIllustration(ws, withOverride(d, stateId, partId, (o) => ({ ...o, hidden: value })));
}

/** What a state can hold of a part besides what it shows of a molecule and whether the part is hidden. */
export type StateOwnField = 'place' | 'style' | 'params';
const OWN_FIELDS: readonly StateOwnField[] = ['place', 'style', 'params'];

const round3 = (v: number): number => Math.round(v * 1000) / 1000;
const field = (part: IllustrationPart, key: StateOwnField): unknown => (part as unknown as Record<string, unknown>)[key];

/** The whole page moved under its parts (grown or fitted), or scaled with them. */
type PageMove = { shift: [number, number] } | { factor: number };

/**
 * How a change moved the whole page, read from the page and its parts before and after; nothing when it did not.
 * On a page that kept its size this is only looked for when the change is said to be one of the whole drawing
 * (`asked`): a drawing of one part would otherwise be moved as a whole whenever that part is.
 */
function pageMove(before: Illustration, after: Illustration, asked = false): PageMove | undefined {
  if (!asked && before.widthMm === after.widthMm && before.heightMm === after.heightMm) return undefined;
  const then = new Map(before.parts.map((p) => [p.id, p]));
  // What rides on another part is where that part brings it, and a mark that keeps its own size stands a little
  // off the scaled place: the page is read from the parts that stand on their own.
  const rides = (p: IllustrationPart): boolean => Boolean(p.attach) || (p.type === 'arrow' && Boolean(p.attachEnd));
  const pairs = after.parts.flatMap((p) => {
    const was = then.get(p.id);
    return was && !rides(p) && !rides(was) ? [[was.place, p.place] as const] : [];
  });
  if (!pairs.length) return undefined;
  const factor = after.widthMm / before.widthMm;
  const scaled =
    Math.abs(factor - 1) > 1e-9 &&
    Math.abs(after.heightMm / before.heightMm - factor) < 1e-3 &&
    pairs.every(([a, b]) => Math.abs(b.xMm - a.xMm * factor) < 2e-3 && Math.abs(b.yMm - a.yMm * factor) < 2e-3) &&
    pairs.some(([a]) => Math.abs(a.xMm) + Math.abs(a.yMm) > 0.5);
  if (scaled) return { factor };
  const shift: [number, number] = [pairs[0][1].xMm - pairs[0][0].xMm, pairs[0][1].yMm - pairs[0][0].yMm];
  if (Math.abs(shift[0]) + Math.abs(shift[1]) < 1e-9) return undefined;
  return pairs.every(([a, b]) => Math.abs(b.xMm - a.xMm - shift[0]) < 2e-3 && Math.abs(b.yMm - a.yMm - shift[1]) < 2e-3) ? { shift } : undefined;
}

/** A place, a look or the settings of a part after the whole page moved or was scaled. */
function movedValue(part: IllustrationPart, key: StateOwnField, value: unknown, page: PageMove): unknown {
  if (value === undefined || key === 'style') return value;
  if (key === 'place') {
    const at = value as PartPlace;
    return 'shift' in page ? { ...at, xMm: round3(at.xMm + page.shift[0]), yMm: round3(at.yMm + page.shift[1]) } : { ...at, xMm: round3(at.xMm * page.factor), yMm: round3(at.yMm * page.factor) };
  }
  return 'shift' in page || isMolecule(part) ? value : scaledParams({ ...part, params: value } as DrawnPart, page.factor, page.factor, page.factor);
}

/** What states hold of their own, gone along with the page. */
function statesAfterPageMove(states: IllustrationState[], parts: ReadonlyMap<string, IllustrationPart>, page: PageMove, except?: string): IllustrationState[] {
  return states.map((x) =>
    x.id === except
      ? x
      : {
          ...x,
          overrides: x.overrides.map((o): PartOverride => {
            const part = parts.get(o.partId);
            if (!part || (!o.place && !o.params)) return o;
            return { ...o, ...(o.place ? { place: movedValue(part, 'place', o.place, page) as PartPlace } : {}), ...(o.params ? { params: movedValue(part, 'params', o.params, page) as DrawnPart['params'] } : {}) };
          }),
        },
  );
}

/** In a word or two each, what a state holds of a part. */
function ownWords(part: IllustrationPart, o: PartOverride | undefined): string[] {
  if (!o) return [];
  const words: string[] = [];
  if (isMolecule(part) && o.conformation !== undefined) words.push(part.params.conformations?.find((c) => c.id === o.conformation)?.name ?? 'First structure');
  if (isMolecule(part) && o.compare !== undefined) words.push(comparesSomething(o.compare) ? 'Compared' : 'Not compared');
  if (o.hidden !== undefined) words.push(o.hidden ? 'Hidden' : 'Shown');
  if (o.place) words.push('Moved');
  if (o.style) words.push('Own look');
  if (o.params) words.push('Own settings');
  return words;
}

export interface StateTable {
  states: { id: string | undefined; name: string }[];
  rows: { partId: string; name: string; cells: string[][] }[];
}

/**
 * Parts by states: in each cell what that state shows differently from the drawing itself, in a word or two
 * each. The first state is the drawing itself, so its cells are empty. Parts from front to back.
 */
export function stateTable(illustration: Illustration): StateTable {
  const states = statesOf(illustration);
  const rows = [...illustration.parts].reverse().map((part) => ({
    partId: part.id,
    name: part.name,
    cells: states.map((s) => ownWords(part, stateOf(illustration, s.id)?.overrides.find((o) => o.partId === part.id))),
  }));
  return { states, rows };
}

/** What a state holds of a part, in the words of the table; nothing when it follows the drawing. */
export function stateOwn(illustration: Illustration, stateId: string | undefined, partId: string): string[] {
  const part = illustration.parts.find((p) => p.id === partId);
  return part ? ownWords(part, stateOf(illustration, stateId)?.overrides.find((o) => o.partId === partId)) : [];
}

/**
 * Makes a part in a state as the drawing itself has it again: all of it, or only its place, its look, its
 * settings or whether it is hidden. The same project when the state held nothing of that.
 */
export function clearStateOverride(ws: SigCurveWorkspace, illustrationId: string, stateId: string, partId: string, what: StateOwnField | 'hidden' | 'all' = 'all'): SigCurveWorkspace {
  const held = stateOf(illustrationOf(ws, illustrationId), stateId)?.overrides.find((o) => o.partId === partId);
  if (!held) return ws;
  let next = ws;
  if (what === 'all' && held.conformation !== undefined) next = setStateConformation(next, illustrationId, stateId, partId, undefined);
  if (what === 'all' && held.compare !== undefined) next = setStateCompare(next, illustrationId, stateId, partId, undefined);
  const keys: readonly (StateOwnField | 'hidden')[] = what === 'all' ? [...OWN_FIELDS, 'hidden'] : [what];
  const d = illustrationOf(next, illustrationId);
  const now = stateOf(d, stateId)?.overrides.find((o) => o.partId === partId);
  if (!now || keys.every((k) => now[k] === undefined)) return next;
  return withIllustration(next, withOverride(d, stateId, partId, (o) => ({ ...o, ...Object.fromEntries(keys.map((k) => [k, undefined])) })));
}

/** In plain words what a state shows differently from the drawing: "Channel as Open; Calcium hidden". '' when nothing differs. */
export function stateDifferences(illustration: Illustration, stateId: string | undefined): string {
  const state = stateOf(illustration, stateId);
  if (!state) return '';
  return state.overrides
    .flatMap((o) => {
      const part = illustration.parts.find((p) => p.id === o.partId);
      if (!part) return [];
      const says: string[] = [];
      if (isMolecule(part) && o.conformation !== undefined) says.push(`${part.name} as ${part.params.conformations?.find((c) => c.id === o.conformation)?.name ?? 'the first structure'}`);
      if (isMolecule(part) && o.compare !== undefined)
        says.push(comparesSomething(o.compare) ? `${part.name} compared with ${part.params.conformations?.find((c) => c.id === o.compare!.with)?.name ?? 'the first structure'}` : `${part.name} not compared`);
      if (o.hidden !== undefined) says.push(`${part.name} ${o.hidden ? 'hidden' : 'shown'}`);
      if (o.place) says.push(part.name + ' moved');
      if (o.style) says.push(part.name + ' with its own look');
      if (o.params) says.push(part.name + ' with its own settings');
      return says;
    })
    .join('; ');
}

/**
 * Makes a change to a drawing while one of its states is shown. `change` is any function of this folder; it is
 * given the project as the state shows it (`stateWorld`), so that it sees every part where the user sees it.
 * What it changed is then sorted out: which conformation a molecule shows and whether a part is hidden belong
 * to the state, everything else is shared by the drawing and all its states. Pictures that no longer fit their
 * settings are drawn again. Without a state this is `change(ws)`.
 *
 * A part's place, look and settings are the state's own where the state holds its own already, and where the
 * change is made with `own` ("only this state"): the drawing itself and the other states keep what they had.
 * A change of the whole page (grown, fitted, scaled) is not a change of a part: what the drawing and every
 * state hold goes along with it, also when it is made without a state. So does a change made with `wholePage`
 * (the whole drawing moved on a page that keeps its size).
 */
export function editInState(
  ws: SigCurveWorkspace,
  illustrationId: string,
  stateId: string | undefined,
  change: (world: SigCurveWorkspace) => SigCurveWorkspace,
  options?: { own?: boolean; wholePage?: boolean },
): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const state = stateOf(d, stateId);
  if (!state) {
    const made = change(ws);
    const now = made === ws ? undefined : made.illustrations?.find((x) => x.id === illustrationId);
    const moved = now && now !== d && now.states?.some((x) => x.overrides.some((o) => o.place || o.params)) ? pageMove(d, now, options?.wholePage) : undefined;
    return now && moved ? withIllustration(made, { ...now, states: statesAfterPageMove(now.states!, new Map(d.parts.map((p) => [p.id, p])), moved) }) : made;
  }
  const shown = illustrationInState(ws, d, state.id);
  const world = shown === d ? ws : { ...ws, illustrations: ws.illustrations!.map((x) => (x === d ? shown : x)) };
  const after = change(world);
  if (after === world) return ws;
  const edited = after.illustrations?.find((x) => x.id === illustrationId);
  // the drawing itself was taken away
  if (!edited) return after;
  // a new drawing object with the same parts and states: nothing of this drawing was changed
  if (edited === shown) return { ...after, illustrations: after.illustrations!.map((x) => (x === shown ? d : x)) };

  const base = new Map(d.parts.map((p) => [p.id, p]));
  const seen = new Map(shown.parts.map((p) => [p.id, p]));
  const page = pageMove(shown, edited, options?.wholePage);
  const carried = (part: IllustrationPart, key: StateOwnField): unknown => (page ? movedValue(part, key, field(part, key), page) : field(part, key));
  // places are rounded when the page moves, so they are compared to a hundredth of a millimeter then
  const coarse = (_key: string, v: unknown): unknown => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a, page ? coarse : undefined) === JSON.stringify(b, page ? coarse : undefined);
  const assets: WorkspaceAsset[] = [];
  let stored = after;
  const draw = (part: MoleculePart, params: MoleculePart['params'], known: readonly MoleculePart['drawing'][]): MoleculePart['drawing'] => {
    const hash = moleculeInputsHash(params);
    const found = known.find((k) => k.inputsHash === hash);
    if (found) return found;
    const made = storeMoleculeDrawing(part.name, drawnFrom(moleculeStructure(stored, part), params, undefined, conformationModels(stored, params)));
    assets.push(made.asset);
    return made.drawing;
  };
  let states = edited.states ?? [];
  const override = (partId: string, to: (o: PartOverride) => PartOverride): void => {
    states = withOverride({ ...edited, states }, state.id, partId, to).states!;
  };
  // the state may have been taken away by the change itself
  const still = states.some((s) => s.id === state.id);
  const parts = edited.parts.map((p): IllustrationPart => {
    const b = base.get(p.id);
    const s = seen.get(p.id);
    // a part that is new belongs to the drawing, as it is
    if (!b || !s || !still) return p;
    let next = p;
    // shown or hidden: what the user changed here belongs to the state
    const hidden = p.hidden ?? false;
    if (hidden !== (b.hidden ?? false)) {
      const { hidden: _hidden, ...rest } = next;
      next = (b.hidden ? { ...rest, hidden: true } : rest) as IllustrationPart;
    }
    override(p.id, (o) => ({ ...o, hidden: hidden === (b.hidden ?? false) ? undefined : hidden }));
    // where it is, how it looks and, for a drawn part, its settings: this state's own where the state holds its
    // own already, or where the change was asked to stay in this state; shared by every state otherwise
    const mine = stateOf({ states }, state.id)?.overrides.find((o) => o.partId === p.id);
    for (const key of OWN_FIELDS) {
      if (key === 'params' && isMolecule(p)) continue;
      // a part that rides on another keeps to its host in every state
      if (key === 'place' && p.attach) continue;
      const here = field(p, key);
      const held = mine?.[key] !== undefined;
      if (!held && !(options?.own && !same(here, carried(s, key)))) continue;
      const shared = carried(b, key);
      const { [key]: _own, ...rest } = next as unknown as Record<string, unknown>;
      next = (shared === undefined ? rest : { ...rest, [key]: shared }) as unknown as IllustrationPart;
      override(p.id, (o) => ({ ...o, [key]: same(here ?? {}, shared ?? {}) ? undefined : (here ?? {}) }));
    }
    // a protein shape in a membrane with a size of its own here: the drawing itself keeps the seat of its own size
    if (next.type === 'protein' && p.type === 'protein' && next.params !== p.params) {
      const kept = seatedAs(edited, next, { ...p, attach: next.attach } as IllustrationPart, true);
      if (kept.attach !== next.attach) next = { ...next, attach: kept.attach } as IllustrationPart;
    }
    if (isMolecule(next) && isMolecule(b) && isMolecule(p)) {
      // the conformation shown here and what it is compared with belong to the state, every other setting to the molecule
      const own = stateOf({ states }, state.id)?.overrides.find((o) => o.partId === p.id);
      const { conformation: _here, compare: _compared, ...settings } = p.params;
      const params = { ...settings, ...(own?.view ? { view: b.params.view } : {}), ...(b.params.conformation ? { conformation: b.params.conformation } : {}), ...(b.params.compare ? { compare: b.params.compare } : {}) };
      const known = [b.drawing, p.drawing];
      next = { ...next, params, drawing: draw(next, params, known) };
      const differs = (p.params.conformation ?? '') !== (params.conformation ?? '');
      const compares = !sameCompare(p.params.compare, params.compare);
      override(p.id, (o) => ({
        ...o,
        conformation: differs ? (p.params.conformation ?? '') : undefined,
        compare: compares ? (comparesSomething(p.params.compare) ? p.params.compare : NO_COMPARE) : undefined,
        drawing: differs || compares || o.view ? p.drawing : undefined,
      }));
      // the pictures of the other states follow the shared settings
      for (const other of states) {
        if (other.id === state.id) continue;
        const theirs = other.overrides.find((o) => o.partId === p.id);
        if (!theirs?.drawing) continue;
        const drawing = draw(next, paramsInState(params, theirs), [theirs.drawing, b.drawing, p.drawing]);
        if (drawing !== theirs.drawing) states = states.map((x) => (x === other ? { ...x, overrides: x.overrides.map((o) => (o === theirs ? { ...o, drawing } : o)) } : x));
      }
    }
    return next;
  });
  // what the other states hold of their own goes with the page
  if (page) states = statesAfterPageMove(states, base, page, state.id);
  // a picture the change took out of the project, because the drawing as this state shows it no longer uses it,
  // may still be the picture of the drawing itself or of another state: those come back
  const wanted = new Set([...parts.flatMap((p) => (isMolecule(p) ? [p.drawing.assetId] : [])), ...states.flatMap((x) => x.overrides.flatMap((o) => (o.drawing ? [o.drawing.assetId] : [])))]);
  stored = withContentAssets(after, [...assets, ...(ws.assets ?? []).filter((a) => wanted.has(a.id))]);
  const { states: _old, ...rest } = edited;
  const next: Illustration = { ...rest, parts, ...(states.length ? { states } : {}) };
  // in the drawing itself, what is attached goes where its anchor is there
  const settled = settleAttachments(stored, next);
  const pictures = [...d.parts, ...shown.parts, ...edited.parts].flatMap((p) => (isMolecule(p) ? [p.drawing.assetId] : []));
  const ofStates = [...(d.states ?? []), ...(edited.states ?? [])].flatMap((x) => x.overrides.map((o) => o.drawing?.assetId));
  return withoutUnusedAssets(withIllustration(stored, settled), [...pictures, ...ofStates]);
}
