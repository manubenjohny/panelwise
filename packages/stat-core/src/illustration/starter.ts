/**
 * The starter set: ready items and ready scenes of general biology, drawn with Panelwise's own shapes. Nothing
 * is read from a file and nothing comes from outside: each one is built here, from the same parts a user
 * draws, so every part of it can be changed afterwards.
 *
 *     STARTER_SET                                   // what there is, for a list
 *     const item = starterItem('channel');          // a library item: place it with `placeLibraryItem`
 *     addStarterScene(ws, 'gating', 'ill-2');       // a whole new drawing; some scenes come with states
 *
 * An item is placed on a drawing like one from the user's own library, and says in the Source part that it
 * is from the starter set. A scene is a drawing of its own; a scene with states shows what states are for
 * (a channel closed and open, a pathway at rest and stimulated).
 */

import type { PartStyle } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { ORGANELLE_DEFAULTS, STRAND_DEFAULTS } from './biology.js';
import { addDrawnPart, defaultPart, type NewDrawnPart, type PartTool } from './drawing-page.js';
import { illustrationFromLibraryItem, libraryItemFromParts, type LibraryItem } from './library.js';
import { addIllustration, changePart, illustrationOf } from './project.js';
import { addState, editInState, renameState } from './states.js';

export interface StarterEntry {
  id: string;
  name: string;
  /** An item is a few parts to place on a drawing. A scene is a whole drawing to start from. */
  kind: 'item' | 'scene';
  keywords: string[];
  /** One line on what it is for. */
  note: string;
  /** For a scene with states: their names, the first one first. */
  states?: string[];
}

/** Where a placed starter item says it is from. */
export const STARTER_SOURCE = 'Panelwise starter set, drawn with its own shapes';
const STARTER_TIME = '2026-12-31T00:00:00.000Z';
const SCRATCH = 'starter';
/** The middle of the scratch page the parts are drawn on, mm. */
const MID = 150;

type Pt = readonly [number, number];
interface More {
  to?: Pt;
  name?: string;
  params?: Record<string, unknown>;
  style?: PartStyle;
  turnDeg?: number;
}
/** Draws one part, about the middle of the scene. `key` names it for the states of a scene. */
type Add = (key: string, tool: PartTool, at: Pt, more?: More) => void;

/** What a state changes, by the keys of the parts. */
interface StateEdit {
  move: (key: string, dxMm: number, dyMm: number) => void;
  hide: (key: string) => void;
  show: (key: string) => void;
  look: (key: string, style: PartStyle) => void;
}

interface StarterDef extends StarterEntry {
  draw: (add: Add) => void;
  /** Parts that the first state does not show. */
  hiddenAtFirst?: string[];
  /** The states after the first, each with what it changes. */
  more?: { name: string; change: (edit: StateEdit) => void }[];
}

// ---------- colors, the same family the tools use

const BLUE: PartStyle = { fill: '#a9c1dc', stroke: '#3f5f86', strokeWidthPt: 0.75 };
const GOLD: PartStyle = { fill: '#ecd08a', stroke: '#9a7b1f', strokeWidthPt: 0.75 };
const QUIET: PartStyle = { fill: '#eef1f5', stroke: '#8b95a3', strokeWidthPt: 0.75 };
const ACTIVE: PartStyle = { fill: '#f3c98b', stroke: '#b3741d', strokeWidthPt: 0.75 };
const ION = '#e07b39';
const LIGAND = '#4f9d74';

// ---------- pieces used by more than one

/** A channel of two subunits in a membrane that is open between them. `gapMm` is the width of the pore. */
function channel(add: Add, gapMm: number, halfMm = 22): void {
  add('membrane-left', 'membrane', [-halfMm, 0], { to: [-5, 0], name: 'Membrane, left', params: { thicknessMm: 5 } });
  add('membrane-right', 'membrane', [5, 0], { to: [halfMm, 0], name: 'Membrane, right', params: { thicknessMm: 5 } });
  const x = 2.5 + gapMm / 2;
  add('left', 'rect', [-x, 0], { name: 'Subunit, left', params: { widthMm: 5, heightMm: 11, cornerMm: 2.4 }, style: BLUE });
  add('right', 'rect', [x, 0], { name: 'Subunit, right', params: { widthMm: 5, heightMm: 11, cornerMm: 2.4 }, style: BLUE });
}

/**
 * A cell: the nucleus, the ER about it with its hollow side to the nucleus, a Golgi beyond the ER with its hollow
 * face to the cell membrane, and mitochondria in the room that is left, each lying along the membrane near it.
 */
function cell(add: Add): void {
  const mitochondrion = (key: string, name: string, at: Pt, widthMm: number, heightMm: number, turnDeg: number): void =>
    add(key, 'organelle', at, { name, params: { kind: 'mitochondrion', widthMm, heightMm }, turnDeg });
  add('cell', 'cell', [0, 0], { name: 'Cell membrane', params: { widthMm: 60, heightMm: 42 } });
  add('nucleus', 'organelle', [-10.5, 0], { name: 'Nucleus', params: { kind: 'nucleus', widthMm: 19, heightMm: 17 } });
  add('er', 'organelle', [4.6, 0], { name: 'Endoplasmic reticulum', params: { kind: 'er', widthMm: 11.5, heightMm: 21 }, turnDeg: 180 });
  add('golgi', 'organelle', [18, 3.5], { name: 'Golgi', params: { kind: 'golgi', widthMm: 9, heightMm: 14 }, turnDeg: 180 });
  mitochondrion('mito-1', 'Mitochondrion', [14, -13.6], 12, 5.4, 18);
  mitochondrion('mito-2', 'Mitochondrion 2', [-11, -13.2], 12.5, 5.6, -16);
  mitochondrion('mito-3', 'Mitochondrion 3', [-7, 15], 12.5, 5.6, 5);
  mitochondrion('mito-4', 'Mitochondrion 4', [-24.3, 1], 4.6, 9.5, 8);
  mitochondrion('mito-5', 'Mitochondrion 5', [11.5, 15], 10, 4.8, -22);
}

const label = (add: Add, key: string, text: string, at: Pt, params: Record<string, unknown> = {}): void => add(key, 'label', at, { name: text, params: { text, ...params } });

/** A rounded box with its name in it. */
function box(add: Add, key: string, text: string, at: Pt, style: PartStyle, widthMm = 15): void {
  add(key, 'rect', at, { name: text, params: { widthMm, heightMm: 6.5, cornerMm: 2 }, style });
  label(add, `${key}-name`, text, at);
}

// ---------- the set

const SET: StarterDef[] = [
  {
    id: 'channel',
    name: 'Ion channel in a membrane',
    kind: 'item',
    keywords: ['channel', 'pore', 'membrane', 'transport'],
    note: 'Two subunits with an open pore between them, in a sheet of membrane',
    draw: (add) => channel(add, 2.4),
  },
  {
    id: 'gradient',
    name: 'Ion gradient across a membrane',
    kind: 'item',
    keywords: ['gradient', 'ions', 'concentration', 'membrane'],
    note: 'Many ions on one side, few on the other, and a wedge that says which way it falls',
    draw: (add) => {
      add('membrane', 'membrane', [-20, 0], { to: [20, 0] });
      add('many', 'ions', [0, -8.5], { name: 'Ions, many', params: { count: 40, spreadMm: [38, 9], color: ION } });
      add('few', 'ions', [0, 8.5], { name: 'Ions, few', params: { count: 7, spreadMm: [38, 9], color: ION, seed: 3 } });
      add('wedge', 'wedge', [24.5, 0], { params: { points: [[-12, -1.6], [12, 1.6], [-12, 1.6]] }, turnDeg: 90 });
    },
  },
  {
    id: 'vesicle',
    name: 'Vesicle with cargo',
    kind: 'item',
    keywords: ['vesicle', 'cargo', 'release', 'transport'],
    note: 'A vesicle of lipids with a few molecules inside',
    draw: (add) => {
      add('vesicle', 'vesicle', [0, 0], { params: { widthMm: 15, heightMm: 15 } });
      add('cargo', 'ions', [0, 0], { name: 'Cargo', params: { count: 9, spreadMm: [6, 6], radiusMm: 0.55, color: LIGAND, seed: 2 } });
    },
  },
  {
    id: 'dna-factor',
    name: 'DNA with a bound factor',
    kind: 'item',
    keywords: ['dna', 'transcription factor', 'promoter', 'gene'],
    note: 'A stretch of DNA, a factor bound to it, and an arrow for the start of transcription',
    draw: (add) => {
      add('dna', 'strand', [-20, 0], { to: [20, 0] });
      add('factor', 'ellipse', [-6, -1], { name: 'Factor', params: { widthMm: 10, heightMm: 6.5 }, style: GOLD });
      label(add, 'factor-name', 'Factor', [-6, -6.2]);
      add('start', 'arrow', [2, -4], { to: [11, -4], name: 'Start of transcription' });
    },
  },
  {
    id: 'filaments',
    name: 'Actin filament and microtubule',
    kind: 'item',
    keywords: ['cytoskeleton', 'actin', 'microtubule', 'filament'],
    note: 'The two filaments side by side: drag a point to bend one',
    draw: (add) => {
      add('actin', 'strand', [-18, -4], { to: [18, -4], name: 'Actin filament', params: { kind: 'actin', widthMm: STRAND_DEFAULTS.actin.widthMm } });
      add('microtubule', 'strand', [-18, 4], { to: [18, 4], name: 'Microtubule', params: { kind: 'microtubule', widthMm: STRAND_DEFAULTS.microtubule.widthMm } });
    },
  },
  {
    id: 'cascade',
    name: 'Three-step cascade with an inhibitor',
    kind: 'item',
    keywords: ['pathway', 'signaling', 'kinase', 'cascade', 'inhibitor'],
    note: 'Three boxes that act on each other in turn, and something that blocks the second',
    draw: (add) => {
      box(add, 'one', 'Kinase 1', [0, -12], QUIET);
      box(add, 'two', 'Kinase 2', [0, 0], QUIET);
      box(add, 'three', 'Kinase 3', [0, 12], QUIET);
      add('one-two', 'arrow', [0, -8.2], { to: [0, -3.8], name: 'Kinase 1 to 2' });
      add('two-three', 'arrow', [0, 3.8], { to: [0, 8.2], name: 'Kinase 2 to 3' });
      label(add, 'inhibitor', 'Inhibitor', [-15, 0], { align: 'right' });
      add('blocks', 'inhibit', [-14, 0], { to: [-8.2, 0], name: 'Blocks Kinase 2' });
    },
  },
  {
    id: 'cell',
    name: 'Cell with organelles',
    kind: 'item',
    keywords: ['cell', 'nucleus', 'mitochondrion', 'er', 'golgi', 'organelle'],
    note: 'A cell with its nucleus, the ER about it, a Golgi and mitochondria, without names',
    draw: cell,
  },
  {
    id: 'gating',
    name: 'Ion channel: closed and open',
    kind: 'scene',
    keywords: ['channel', 'gating', 'open', 'closed', 'states'],
    note: 'One drawing with two states. In Open the subunits stand apart and ions pass',
    states: ['Closed', 'Open'],
    draw: (add) => {
      channel(add, 0.2, 24);
      add('outside-ions', 'ions', [0, -9.5], { name: 'Ions outside', params: { count: 36, spreadMm: [46, 8], color: ION } });
      add('inside-ions', 'ions', [0, 9.5], { name: 'Ions inside', params: { count: 6, spreadMm: [46, 8], color: ION, seed: 4 } });
      add('pass-1', 'ion', [0, -3.3], { name: 'Ion in the pore 1', params: { radiusMm: 0.6, color: ION } });
      add('pass-2', 'ion', [0, 0], { name: 'Ion in the pore 2', params: { radiusMm: 0.6, color: ION } });
      add('pass-3', 'ion', [0, 3.3], { name: 'Ion in the pore 3', params: { radiusMm: 0.6, color: ION } });
      label(add, 'outside', 'Outside', [-24, -16.5], { align: 'left' });
      label(add, 'inside', 'Inside', [-24, 16.5], { align: 'left' });
    },
    hiddenAtFirst: ['pass-1', 'pass-2', 'pass-3'],
    more: [
      {
        name: 'Open',
        change: (edit) => {
          edit.move('left', -1.4, 0);
          edit.move('right', 1.4, 0);
          for (const key of ['pass-1', 'pass-2', 'pass-3']) edit.show(key);
        },
      },
    ],
  },
  {
    id: 'gene-to-protein',
    name: 'From gene to protein',
    kind: 'scene',
    keywords: ['dna', 'rna', 'protein', 'transcription', 'translation', 'central dogma'],
    note: 'DNA, its messenger RNA and the protein, with the two steps between them named',
    draw: (add) => {
      add('dna', 'strand', [-22, -13], { to: [22, -13] });
      label(add, 'dna-name', 'DNA', [-25, -13], { align: 'right' });
      add('transcribed', 'arrow', [0, -9.5], { to: [0, -4], name: 'Transcription' });
      label(add, 'transcription', 'Transcription', [2, -6.8], { align: 'left' });
      add('rna', 'strand', [-16, 0], { to: [16, 0], name: 'mRNA', params: { kind: 'rna', widthMm: STRAND_DEFAULTS.rna.widthMm } });
      label(add, 'rna-name', 'mRNA', [-19, 0], { align: 'right' });
      add('translated', 'arrow', [0, 4], { to: [0, 9.5], name: 'Translation' });
      label(add, 'translation', 'Translation', [2, 6.8], { align: 'left' });
      add('protein', 'domains', [0, 16.5], { name: 'Protein', params: { widthMm: 32, names: { numbers: false, ends: false } } });
      label(add, 'protein-name', 'Protein', [-19, 16.5], { align: 'right' });
    },
  },
  {
    id: 'cell-named',
    name: 'Cell with its organelles named',
    kind: 'scene',
    keywords: ['cell', 'nucleus', 'mitochondrion', 'er', 'golgi', 'organelle', 'labels'],
    note: 'The cell of the starter set with a name and a thin line for each organelle',
    draw: (add) => {
      cell(add);
      label(add, 'nucleus-name', 'Nucleus', [-33, -15], { align: 'right', leader: true, leaderTo: [18, 9.5] });
      label(add, 'mito-name', 'Mitochondrion', [33, -18], { align: 'left', leader: true, leaderTo: [-17, 4.8] });
      label(add, 'er-name', 'ER', [33, -6], { align: 'left', leader: true, leaderTo: [-23.2, 0] });
      label(add, 'golgi-name', 'Golgi', [33, 9], { align: 'left', leader: true, leaderTo: [-11.5, -3.5] });
    },
  },
  {
    id: 'signal',
    name: 'Signal from a receptor to the nucleus',
    kind: 'scene',
    keywords: ['receptor', 'ligand', 'signaling', 'pathway', 'nucleus', 'states'],
    note: 'One drawing with two states. In Stimulated the ligand sits on the receptor and the pathway lights up',
    states: ['Resting', 'Stimulated'],
    draw: (add) => {
      add('membrane-left', 'membrane', [-28, -16], { to: [-3, -16], name: 'Membrane, left' });
      add('membrane-right', 'membrane', [3, -16], { to: [28, -16], name: 'Membrane, right' });
      add('receptor', 'rect', [0, -16], { name: 'Receptor', params: { widthMm: 6, heightMm: 12, cornerMm: 2.5 }, style: BLUE });
      add('ligand', 'ion', [-13, -26], { name: 'Ligand', params: { radiusMm: 1.3, color: LIGAND, label: 'Ligand' } });
      box(add, 'first', 'Kinase A', [0, -3], QUIET);
      box(add, 'second', 'Kinase B', [0, 8], QUIET);
      add('to-first', 'arrow', [0, -9.5], { to: [0, -6.8], name: 'Receptor to Kinase A', style: { stroke: '#8b95a3' } });
      add('to-second', 'arrow', [0, 0.8], { to: [0, 4.2], name: 'Kinase A to Kinase B', style: { stroke: '#8b95a3' } });
      add('to-nucleus', 'arrow', [0, 11.8], { to: [0, 15.6], name: 'Kinase B to the nucleus', style: { stroke: '#8b95a3' } });
      add('nucleus', 'organelle', [0, 25], { name: 'Nucleus', params: { kind: 'nucleus', widthMm: ORGANELLE_DEFAULTS.nucleus.widthMm, heightMm: 17 } });
      label(add, 'nucleus-name', 'Nucleus', [13, 25], { align: 'left' });
    },
    more: [
      {
        name: 'Stimulated',
        change: (edit) => {
          edit.move('ligand', 13, 2.7);
          for (const key of ['first', 'second']) edit.look(key, ACTIVE);
          for (const key of ['to-first', 'to-second', 'to-nucleus']) edit.look(key, { stroke: '#b3741d' });
        },
      },
    ],
  },
];

/** What the starter set holds, items first and then scenes. */
export const STARTER_SET: readonly StarterEntry[] = SET.map(({ id, name, kind, keywords, note, states }) => ({ id, name, kind, keywords, note, ...(states ? { states } : {}) }));

const defOf = (id: string): StarterDef => {
  const def = SET.find((d) => d.id === id);
  if (!def) throw new Error('The starter set has nothing of this name');
  return def;
};

const built = new Map<string, { item: LibraryItem; keys: string[] }>();

/** One of the set drawn on a scratch page and taken as a library item, with the keys of its parts in order. */
function build(def: StarterDef): { item: LibraryItem; keys: string[] } {
  const known = built.get(def.id);
  if (known) return known;
  let ws = addIllustration({ illustrations: [] } as unknown as SigCurveWorkspace, { id: SCRATCH, name: def.name, widthMm: MID * 2, heightMm: MID * 2 });
  const keys: string[] = [];
  def.draw((key, tool, at, more = {}) => {
    const part = defaultPart(tool, [MID + at[0], MID + at[1]], more.to ? [MID + more.to[0], MID + more.to[1]] : undefined);
    const style = more.style ? { ...part.style, ...more.style } : part.style;
    const made = {
      ...part,
      ...(more.name ? { name: more.name } : {}),
      place: more.turnDeg ? { ...part.place, turnDeg: more.turnDeg } : part.place,
      params: { ...part.params, ...more.params },
      ...(style ? { style } : {}),
    } as NewDrawnPart;
    ws = addDrawnPart(ws, SCRATCH, made).workspace;
    if (keys.includes(key)) throw new Error(`Two parts of "${def.id}" are called ${key}`);
    keys.push(key);
  });
  const { item } = libraryItemFromParts(ws, SCRATCH, undefined, { name: def.name, keywords: def.keywords, note: def.note, source: STARTER_SOURCE, now: STARTER_TIME });
  if (item.parts.length !== keys.length) throw new Error('A part of the starter set was lost');
  const made = { item: { ...item, id: `panelwise-starter-${def.id}` }, keys };
  built.set(def.id, made);
  return made;
}

/**
 * One of the starter set as a library item, to place on a drawing with `placeLibraryItem` (it needs no
 * pictures, so its assets are none). A scene comes as its first state shows it, with every part shown.
 */
export function starterItem(id: string): LibraryItem {
  return build(defOf(id)).item;
}

/**
 * One of the starter set as a new drawing of its own, with its states where it has them. `illustrationId` is
 * the id of the new drawing. The parts are named, and each says in the Source part where it is from.
 */
export function addStarterScene(ws: SigCurveWorkspace, id: string, illustrationId: string): { workspace: SigCurveWorkspace; illustrationId: string } {
  const def = defOf(id);
  const { item, keys } = build(def);
  const placed = illustrationFromLibraryItem(ws, item, [], illustrationId);
  const idOf = (key: string): string => {
    const at = keys.indexOf(key);
    if (at < 0) throw new Error(`"${def.id}" has no part called ${key}`);
    return placed.partIds[at]!;
  };
  let next = placed.workspace;
  for (const key of def.hiddenAtFirst ?? []) next = changePart(next, illustrationId, idOf(key), { hidden: true });
  if (def.states?.[0]) next = renameState(next, illustrationId, undefined, def.states[0]);
  for (const state of def.more ?? []) {
    const added = addState(next, illustrationId, state.name);
    next = added.workspace;
    const edit = (change: (w: SigCurveWorkspace) => SigCurveWorkspace): void => {
      next = editInState(next, illustrationId, added.stateId, change, { own: true });
    };
    const partIn = (w: SigCurveWorkspace, key: string) => illustrationOf(w, illustrationId).parts.find((p) => p.id === idOf(key))!;
    state.change({
      move: (key, dx, dy) =>
        edit((w) => {
          const place = partIn(w, key).place;
          return changePart(w, illustrationId, idOf(key), { place: { ...place, xMm: Math.round((place.xMm + dx) * 1000) / 1000, yMm: Math.round((place.yMm + dy) * 1000) / 1000 } });
        }),
      hide: (key) => edit((w) => changePart(w, illustrationId, idOf(key), { hidden: true })),
      show: (key) => edit((w) => changePart(w, illustrationId, idOf(key), { hidden: false })),
      look: (key, style) => edit((w) => changePart(w, illustrationId, idOf(key), { style: { ...partIn(w, key).style, ...style } })),
    });
  }
  return { workspace: next, illustrationId };
}

/**
 * One of the starter set into a drawing that holds no parts yet: the drawing becomes the scene whole, with
 * its page and its states, and keeps its id, so the panel that shows it shows the scene.
 */
export function startFromStarterScene(ws: SigCurveWorkspace, id: string, illustrationId: string): { workspace: SigCurveWorkspace; illustrationId: string } {
  if (illustrationOf(ws, illustrationId).parts.length > 0) throw new Error('This drawing already holds parts: a scene comes whole only onto an empty one');
  return addStarterScene({ ...ws, illustrations: (ws.illustrations ?? []).filter((d) => d.id !== illustrationId) }, id, illustrationId);
}
