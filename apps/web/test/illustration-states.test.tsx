/**
 * The drawing page for a molecule that is more than its settings: the states of a drawing, other conformations,
 * pieces that are moved on the sheet, what is added by hand, one molecule placed on another, and what the
 * figure page does with states.
 *
 * The page is mounted with `react-dom/client` on a stand-in page (`stand-in-page.ts`) and used as a person
 * would use it. At 100% a millimeter of the drawing is 96 / 25.4 pixels and the sheet starts at the corner of
 * the window, so a point of the drawing is easy to press. Every structure here is made up.
 */
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addConformation,
  addDrawnPart,
  addIllustration,
  addMolecule,
  addPiece,
  addState,
  anchorPlace,
  changeIllustration,
  changeMolecule,
  copyState,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  findIllustration,
  illustrationInState,
  movePiece,
  piecePlace,
  placeOnMolecule,
  readMoleculeFile,
  setStateConformation,
  statesOf,
  stillPlaced,
  type Illustration,
  type IllustrationPart,
  type MoleculePart,
  type PartTool,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { FigureComposer } from '../src/components/FigureComposer';
import { IllustrationFields } from '../src/components/figure/IllustrationFields';
import { IllustrationPage } from '../src/components/figure/IllustrationPage';
import {
  addedPlaceText,
  conformationLine,
  cornersMiddle,
  cornersMoved,
  cornersTurned,
  fitText,
  MM_TO_PX,
  pieceCorners,
  pieceIsThere,
  pieceKnob,
  pieceOf,
  pieceRefName,
  pieceRollDeg,
  placedText,
  placeSuggestionText,
  stateNote,
  turnAbout,
  withPieceMoved,
  withStatePanel,
  type Corners,
  type Point2,
} from '../src/store/illustrationPage';
import { detailAt, illustrationPanelSize, mm3 } from '../src/store/moleculePanel';
import { ProjectUiProvider } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';
import { GUEST_PDB, HOST_PDB, OPEN_PDB, SMALL_PDB, STRANGER_PDB, TWO_CONFORMATIONS_PDB } from './made-up-molecules';
import { installStandInPage, type StandInPage } from './stand-in-page';

/** The figure's own drawing needs a browser's HTML parser. Here it is an empty box: what is drawn is tested with the scene. */
vi.mock('../src/components/Drawing', async () => {
  const react = await import('react');
  return {
    Drawing: (props: Record<string, unknown>) => {
      const rest = { ...props };
      delete rest.markup;
      return react.createElement('div', rest);
    },
  };
});

// ---- projects ------------------------------------------------------------------------------------------

const ID = 'ill';
/** A project with one figure and one panel that shows an empty drawing. */
function project(page = { widthMm: 140, heightMm: 120 }, figure = { widthMm: 174, heightMm: 120 }): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', ...figure });
  layout.panels = [];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: ID, name: 'Drawing', ...page });
  const size = illustrationPanelSize(layout, page);
  return { ...ws, layouts: [{ ...layout, panels: [{ id: 'pan', plotId: '', xMm: 10, yMm: 10, ...size, content: { kind: 'illustration', illustrationId: ID } }] }] };
}
function put(ws: SigCurveWorkspace, tool: PartTool, at: Point2): SigCurveWorkspace {
  return addDrawnPart(ws, ID, defaultPart(tool, at)).workspace;
}
const read = (name: string, text: string): ReturnType<typeof readMoleculeFile> => readMoleculeFile({ name, text });
/** The made-up molecule in the middle of a page of 140 × 120 mm, as `part-1`. */
function withMolecule(text = SMALL_PDB, name = 'made-up.pdb'): SigCurveWorkspace {
  const file = read(name, text);
  return addMolecule(project(), ID, file, defaultMoleculeParams(file), { place: { xMm: 70, yMm: 55 } }).workspace;
}
/** The molecule with a second structure of it, called Open, laid on by chain A. It is not shown yet. */
function withOpen(): SigCurveWorkspace {
  return addConformation(withMolecule(), ID, 'part-1', read('made-up-open.pdb', OPEN_PDB), { name: 'Open', on: [{ chainId: 'A' }] }).workspace;
}
const drawingOf = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, ID)!;
const part = (ws: SigCurveWorkspace, id: string): IllustrationPart => drawingOf(ws).parts.find((p) => p.id === id)!;
const mol = (ws: SigCurveWorkspace, id = 'part-1'): MoleculePart => part(ws, id) as MoleculePart;
/** Where a residue of a molecule is on the page. */
const at = (ws: SigCurveWorkspace, chainId: string, number: number, id = 'part-1'): Point2 => {
  const found = anchorPlace(ws, mol(ws, id), { kind: 'residue', chainId, number })!;
  return [found.point[0], found.point[1]];
};
const close = (a: readonly number[], b: readonly number[], digits = 2): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));
const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

// ---- the helpers ---------------------------------------------------------------------------------------

describe('drawing page: the pieces of a molecule, worked out', () => {
  it('gives the box of a piece on the page, also of a chain that is not a piece yet, and of a part that is turned', () => {
    const ws = withMolecule();
    const chain = pieceCorners(ws, mol(ws), { chainId: 'B', residue: { chainId: 'B', number: 4 } })!;
    expect(chain).toHaveLength(4);
    // the residues of the chain lie inside it
    for (const n of [2, 4, 12]) {
      const [x, y] = at(ws, 'B', n);
      expect(x).toBeGreaterThan(Math.min(...chain.map((c) => c[0])) - 0.01);
      expect(x).toBeLessThan(Math.max(...chain.map((c) => c[0])) + 0.01);
      expect(y).toBeGreaterThan(Math.min(...chain.map((c) => c[1])) - 0.01);
      expect(y).toBeLessThan(Math.max(...chain.map((c) => c[1])) + 0.01);
    }
    // written down as a piece, it has the same box
    const made = addPiece(ws, ID, 'part-1', { part: { chainId: 'B' } }).workspace;
    const piece = pieceCorners(made, mol(made), { pieceId: 'piece-1' })!;
    piece.forEach((c, i) => close(c, chain[i], 3));
    expect(pieceCorners(made, mol(made), { pieceId: 'nope' })).toBeNull();
    // a part that is turned a quarter: the box is turned with it about the place of the part
    const turned = { ...mol(made), place: { ...mol(made).place, turnDeg: 90 } };
    const [px, py] = [turned.place.xMm, turned.place.yMm];
    pieceCorners(made, turned, { pieceId: 'piece-1' })!.forEach((c, i) => close(c, [px - (piece[i][1] - py), py + (piece[i][0] - px)], 3));
  });

  it('moves and turns a box, and finds the knob that turns it', () => {
    const box: Corners = [[10, 10], [30, 10], [30, 20], [10, 20]];
    expect(cornersMiddle(box)).toEqual([20, 15]);
    expect(cornersMoved(box, [2, -3])).toEqual([[12, 7], [32, 7], [32, 17], [12, 17]]);
    // a quarter turn clockwise about the middle: the upper left corner goes to the upper right
    const quarter = cornersTurned(box, 90);
    close(quarter[0], [25, 5]);
    close(quarter[1], [25, 25]);
    close(cornersMiddle(quarter), [20, 15]);
    // the knob stands out from the middle of the first side, away from the middle of the box
    expect(pieceKnob(box, 4)).toEqual({ foot: [20, 10], knob: [20, 6] });
    const turnedKnob = pieceKnob(quarter, 4);
    close(turnedKnob.foot, [25, 15]);
    close(turnedKnob.knob, [29, 15]);
    // a box without a height still has a knob, straight up
    expect(pieceKnob([[0, 0], [10, 0], [10, 0], [0, 0]], 3).knob).toEqual([5, -3]);
  });

  it('measures the angle a knob was dragged through, clockwise, in steps of 15 degrees with Shift', () => {
    expect(turnAbout([0, 0], [0, -10], [10, 0])).toBe(90);
    expect(turnAbout([0, 0], [0, -10], [-10, 0])).toBe(-90);
    expect(turnAbout([5, 5], [5, -5], [5, -5])).toBe(0);
    // across the line where the angle jumps from 180 to -180
    expect(turnAbout([0, 0], [-10, -1], [-10, 1])).toBeCloseTo(-11.4, 1);
    expect(turnAbout([0, 0], [0, -10], [7.66, -6.43])).toBeCloseTo(50, 0);
    expect(turnAbout([0, 0], [0, -10], [7.66, -6.43], true)).toBe(45);
    expect(turnAbout([0, 0], [0, -10], [0.5, -10], true)).toBe(0);
  });

  it('moves a chain that is not a piece yet as a piece, in one go, and reads how far a piece is turned', () => {
    const ws = withMolecule();
    const before = at(ws, 'B', 4);
    const ref = { chainId: 'B', residue: { chainId: 'B', number: 4 } };
    expect(pieceRefName(mol(ws), ref)).toBe('Chain B');
    expect(pieceIsThere(mol(ws), ref)).toBe(true);
    expect(pieceIsThere(mol(ws), { pieceId: 'piece-1' })).toBe(false);
    expect(pieceIsThere(mol(ws), null)).toBe(false);
    const moved = withPieceMoved(ws, ID, 'part-1', ref, { byMm: [4, -3] });
    expect(moved.pieceId).toBe('piece-1');
    expect(mol(moved.workspace).params.pieces).toMatchObject([{ id: 'piece-1', name: 'Chain B', part: { chainId: 'B' } }]);
    const after = at(moved.workspace, 'B', 4);
    close([after[0] - before[0], after[1] - before[1]], [4, -3], 1);
    expect(pieceOf(mol(moved.workspace), { pieceId: 'piece-1' })?.name).toBe('Chain B');
    expect(pieceRefName(mol(moved.workspace), { pieceId: 'piece-1' })).toBe('Chain B');
    // a piece that is written down is moved as it is
    const again = withPieceMoved(moved.workspace, ID, 'part-1', { pieceId: 'piece-1' }, { byMm: [1, 0] });
    expect(mol(again.workspace).params.pieces).toHaveLength(1);
    // the turn of a piece in the plane of the page, as the Turn field shows it
    expect(pieceRollDeg(mol(moved.workspace), 'piece-1')).toBe(0);
    const turned = movePiece(moved.workspace, ID, 'part-1', 'piece-1', { rollDeg: 30 }).workspace;
    expect(pieceRollDeg(mol(turned), 'piece-1')).toBeCloseTo(30, 1);
    expect(pieceRollDeg(mol(movePiece(turned, ID, 'part-1', 'piece-1', { rollDeg: -45 }).workspace), 'piece-1')).toBeCloseTo(345, 1);
    // whatever way the molecule itself is turned to the eye
    const view = changeMolecule(ws, ID, 'part-1', { view: { ...mol(ws).params.view, turn: [[0, 0, 1], [0, 1, 0], [-1, 0, 0]] } }).workspace;
    const seen = movePiece(addPiece(view, ID, 'part-1', { part: { chainId: 'B' } }).workspace, ID, 'part-1', 'piece-1', { rollDeg: 70 }).workspace;
    expect(pieceRollDeg(mol(seen), 'piece-1')).toBeCloseTo(70, 1);
  });

  it('says in words how a structure fits, where a conformation comes from, and what a state shows', () => {
    expect(fitText({ pairs: 56, rmsd: 0.416, movedMost: 9.34 })).toBe('56 residues matched, r.m.s.d. 0.42 Å. Largest move 9.3 Å.');
    expect(fitText({ pairs: 1, rmsd: 0 })).toBe('1 residue matched, r.m.s.d. 0.00 Å.');
    const ws = withOpen();
    const [open] = mol(ws).params.conformations!;
    expect(conformationLine(mol(ws), open)).toMatch(/^made-up-open\.pdb, matched on chain A, \d+ residues, r\.m\.s\.d\. 0\.00 Å$/);
    expect(conformationLine(mol(ws), { ...open, matchedOn: [] })).toContain('matched on everything both have');
    expect(conformationLine(mol(ws), { ...open, model: 2 })).toMatch(/^Model 2 of made-up-open\.pdb, /);
    const pieces = addConformation(ws, ID, 'part-1', 'pieces', { name: 'Up' }).workspace;
    expect(conformationLine(mol(pieces), mol(pieces).params.conformations![1])).toBe('Same structure, pieces moved');
    // beside the states: nothing for a drawing without states
    expect(stateNote(drawingOf(ws), undefined)).toBe('');
    const made = addState(ws, ID);
    expect(stateNote(drawingOf(made.workspace), undefined)).toBe('The other states follow this one where they do not differ');
    expect(stateNote(drawingOf(made.workspace), made.stateId)).toBe('Same as State 1');
    const shown = setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1');
    expect(stateNote(drawingOf(shown), made.stateId)).toBe('Made-up as Open');
    expect(addedPlaceText({ from: { chainId: 'A', number: 12 } })).toBe('at A 12');
    expect(addedPlaceText({ from: { chainId: 'A', number: 12 }, to: { chainId: 'A', number: 20 } })).toBe('A 12 to 20');
    expect(placeSuggestionText({ chainId: 'P', hostChainId: 'B', on: { chainId: 'B', first: { number: 1 }, last: { number: 16 } }, same: 13 }, 'Host')).toBe('Its chain P is chain B of Host, residues 1 to 16 (13 the same)');
  });

  it('adds a second panel of a drawing with another state: beside the panel, or below it where there is no room', () => {
    // a wide figure: the new panel lies to the right, at the same size
    const wide = project({ widthMm: 60, heightMm: 40 }, { widthMm: 240, heightMm: 120 });
    const first = withStatePanel(wide, 'L', 'pan', 'second')!;
    expect(first.madeState).toBe(true);
    expect(first.stateId).toBe('state-1');
    expect(statesOf(drawingOf(first.workspace)).map((s) => s.name)).toEqual(['State 1', 'State 2']);
    const [pan, second] = first.workspace.layouts[0].panels;
    expect(second).toMatchObject({ id: 'second', yMm: pan.yMm, widthMm: pan.widthMm, heightMm: pan.heightMm, content: { kind: 'illustration', illustrationId: ID, stateId: 'state-1' } });
    expect(second.xMm).toBeCloseTo(pan.xMm + pan.widthMm + (first.workspace.layouts[0].gapMm ?? 4), 1);
    // from the second panel: no state after its own is free, so a third state is made, from what it shows
    const next = withStatePanel(first.workspace, 'L', 'second', 'third')!;
    expect(next).toMatchObject({ stateId: 'state-2', madeState: true });
    expect(next.workspace.layouts[0].panels).toHaveLength(3);
    // a state that no panel shows yet is shown before a new one is made
    const spare = copyState(wide, ID, undefined).workspace;
    const shown = withStatePanel(spare, 'L', 'pan', 'second')!;
    expect(shown).toMatchObject({ stateId: 'state-1', madeState: false });
    expect(drawingOf(shown.workspace).states).toHaveLength(1);
    // no room to the right: below, and the page of the figure grows to hold it
    const narrow = project();
    const below = withStatePanel(narrow, 'L', 'pan', 'second')!;
    const [a, b] = below.workspace.layouts[0].panels;
    expect(b.xMm).toBe(a.xMm);
    expect(b.yMm).toBeGreaterThanOrEqual(a.yMm + a.heightMm);
    expect(below.workspace.layouts[0].heightMm).toBeGreaterThanOrEqual(b.yMm + b.heightMm);
    // not for a panel that shows no drawing
    expect(withStatePanel(narrow, 'L', 'nope', 'second')).toBeNull();
    expect(withStatePanel({ ...narrow, illustrations: [] }, 'L', 'pan', 'second')).toBeNull();
  });
});

// ---- the page, mounted ---------------------------------------------------------------------------------

let root: Root | null = null;
/** Takes the page away, so that a test can open another. */
async function shut(): Promise<void> {
  if (root) {
    flushSync(() => root!.unmount());
    // what React still has to tidy up needs the page
    await new Promise((done) => setTimeout(done, 20));
  }
  root = null;
  vi.unstubAllGlobals();
}
afterEach(shut);
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

interface Opened extends StandInPage {
  ws: () => SigCurveWorkspace;
  ill: () => Illustration;
  mol: (id?: string) => MoleculePart;
  /** The names of the steps that were stored, in order. */
  commits: string[];
  notes: string[];
  /** The states the page said it shows, in order. */
  states: (string | undefined)[];
  /** Steps that can be undone now. */
  steps: () => number;
  /** A point of the drawing, as the mouse says it at 100%. */
  down: (x: number, y: number, more?: Record<string, unknown>) => void;
  move: (x: number, y: number, more?: Record<string, unknown>) => void;
  up: (x: number, y: number, more?: Record<string, unknown>) => void;
  click: (x: number, y: number, more?: Record<string, unknown>) => void;
  double: (x: number, y: number) => void;
  grab: (testId: string, x: number, y: number, more?: Record<string, unknown>) => void;
  key: (key: string, more?: Record<string, unknown>) => { prevented: boolean };
  /** Types into a field and leaves it. */
  type: (testId: string, text: string) => void;
  /** Sets a select or what is typed into a plain field; a checkbox or a radio button; presses a button. */
  choose: (testId: string, value: string) => void;
  check: (testId: string, on?: boolean) => void;
  press: (testId: string) => void;
  chosen: () => string[];
  /** Selects a part from the list of parts. */
  pick: (id: string) => Promise<void>;
  pressed: (testId: string) => string | null;
  checked: (testId: string) => boolean;
  /** Opens a section of the side panel that is folded. */
  unfold: (testId: string) => Promise<void>;
  /** Waits until this many steps were stored, and no more. */
  stored: (count: number) => Promise<void>;
}

/** Opens the drawing page on a project, at 100%. A change goes into a history of its own, as the program keeps one. */
async function open(start: SigCurveWorkspace, more: { stateId?: string } = {}): Promise<Opened> {
  const page = installStandInPage();
  const state = { ws: start, past: [] as SigCurveWorkspace[], future: [] as SigCurveWorkspace[] };
  const commits: string[] = [];
  const notes: string[] = [];
  const states: (string | undefined)[] = [];
  root = createRoot(page.container as never);
  const draw = (): void =>
    root!.render(
      createElement(IllustrationPage, {
        workspace: state.ws,
        layout: state.ws.layouts[0],
        illustrationId: ID,
        onCommit: (fn, summary) => {
          const next = fn(state.ws);
          if (next === state.ws) return;
          state.past.push(state.ws);
          state.future = [];
          state.ws = next;
          commits.push(summary);
          draw();
        },
        onUndo: () => {
          const before = state.past.pop();
          if (!before) return;
          state.future.push(state.ws);
          state.ws = before;
          draw();
        },
        onRedo: () => {
          const after = state.future.pop();
          if (!after) return;
          state.past.push(state.ws);
          state.ws = after;
          draw();
        },
        canUndo: state.past.length > 0,
        canRedo: state.future.length > 0,
        onBack: () => {},
        notify: (m) => void notes.push(m),
        stateId: more.stateId,
        onState: (id) => void states.push(id),
      }),
    );
  draw();
  const mouse = (x: number, y: number, extra: Record<string, unknown> = {}) => ({ clientX: x * MM_TO_PX, clientY: y * MM_TO_PX, button: 0, pointerId: 1, ...extra });
  const chosen = (): string[] => page.findAll('drawing-selected-').map((n) => n.getAttribute('data-testid')!.slice('drawing-selected-'.length));
  const opened: Opened = {
    ...page,
    ws: () => state.ws,
    ill: () => drawingOf(state.ws),
    mol: (id = 'part-1') => mol(state.ws, id),
    commits,
    notes,
    states,
    steps: () => state.past.length,
    down: (x, y, extra) => page.fire('drawing-canvas', 'onPointerDown', mouse(x, y, extra)),
    move: (x, y, extra) => page.fire('drawing-canvas', 'onPointerMove', mouse(x, y, extra)),
    up: (x, y, extra) => page.fire('drawing-canvas', 'onPointerUp', mouse(x, y, extra)),
    click: (x, y, extra) => {
      page.fire('drawing-canvas', 'onPointerDown', mouse(x, y, extra));
      page.fire('drawing-canvas', 'onPointerUp', mouse(x, y, extra));
    },
    double: (x, y) => page.fire('drawing-canvas', 'onDoubleClick', mouse(x, y)),
    grab: (testId, x, y, extra) => page.fire(testId, 'onPointerDown', mouse(x, y, extra)),
    key: (key, extra = {}) => {
      const told = { prevented: false };
      (window as unknown as { dispatchEvent: (e: unknown) => void }).dispatchEvent({
        type: 'keydown',
        key,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        altKey: false,
        target: { tagName: 'BODY' },
        preventDefault: () => void (told.prevented = true),
        stopPropagation: () => {},
        stopImmediatePropagation: () => {},
        ...extra,
      });
      return told;
    },
    type: (testId, text) => {
      page.fire(testId, 'onChange', { target: { value: text } });
      page.fire(testId, 'onBlur');
    },
    choose: (testId, value) => page.fire(testId, 'onChange', { target: { value } }),
    check: (testId, on = true) => page.fire(testId, 'onChange', { target: { checked: on } }),
    press: (testId) => page.fire(testId, 'onClick'),
    chosen,
    pick: async (id) => {
      page.fire(`drawing-part-${id}`, 'onClick', { shiftKey: false });
      await page.until(() => chosen().join() === id, `${id} selected`);
    },
    pressed: (testId) => page.find(testId)?.getAttribute('aria-pressed') ?? null,
    checked: (testId) => page.find(testId)?.checked === true,
    unfold: async (testId) => {
      if (page.find(`${testId}-toggle`)?.getAttribute('aria-expanded') !== 'true') page.fire(`${testId}-toggle`, 'onClick');
      await page.until(() => page.find(`${testId}-toggle`)?.getAttribute('aria-expanded') === 'true', `the section ${testId} open`);
    },
    stored: async (count) => {
      await page.until(() => commits.length >= count, `step ${count} (there are ${commits.length}: ${commits.join(' | ')}; told: ${notes.join(' | ')})`);
      expect(commits).toHaveLength(count);
    },
  };
  await page.until(() => page.find('drawing-page'), 'the drawing page');
  page.fire('drawing-zoom-100', 'onClick');
  await page.until(() => page.text('drawing-zoom-value') === '100%', 'the zoom of 100%');
  return opened;
}

describe('the drawing page: states', () => {
  it('has one state to begin with; adds one from what is shown, hides a part in it only, renames and deletes it, each as one step', async () => {
    const page = await open(put(put(project(), 'rect', [30, 30]), 'label', [60, 20]));
    expect(page.find('drawing-states')).toBeDefined();
    expect(page.findAll('drawing-state-').map((n) => n.getAttribute('data-testid'))).toEqual(['drawing-state-0', 'drawing-state-add', 'drawing-state-rename']);
    expect(page.text('drawing-state-0')).toBe('State 1');
    expect(page.pressed('drawing-state-0')).toBe('true');
    expect(page.find('drawing-state-note')).toBeUndefined();
    expect(page.find('drawing-eye-part-1')!.getAttribute('title')).toBe('Hide');

    // a new state starts as what is shown, and is the one that is shown
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true', 'the new state shown');
    await page.stored(1);
    expect(page.commits).toEqual(['Added the state State 2']);
    expect(page.ill().states).toEqual([{ id: 'state-1', name: 'State 2', overrides: [] }]);
    expect(page.text('drawing-state-1')).toBe('State 2');
    expect(page.pressed('drawing-state-0')).toBe('false');
    expect(page.text('drawing-state-note')).toBe('Same as State 1');
    expect(page.find('drawing-state-delete')).toBeDefined();
    await page.until(() => page.states.length === 1);
    expect(page.states).toEqual(['state-1']);

    // hiding a part while this state is shown hides it here only, and the button says so
    expect(page.find('drawing-eye-part-1')!.getAttribute('title')).toBe('Hide. In this state only');
    page.press('drawing-eye-part-1');
    await page.stored(2);
    expect(page.commits[1]).toBe('Hid Rectangle');
    expect(page.ill().parts[0].hidden).toBeUndefined();
    expect(page.ill().states![0].overrides).toEqual([{ partId: 'part-1', hidden: true }]);
    await page.until(() => page.text('drawing-state-note') === 'Rectangle hidden', 'the note beside the states');
    expect(page.find('drawing-eye-part-1')!.getAttribute('aria-label')).toBe('Show Rectangle');
    // the first state still shows it
    page.press('drawing-state-0');
    await page.until(() => page.pressed('drawing-state-0') === 'true');
    expect(page.find('drawing-eye-part-1')!.getAttribute('aria-label')).toBe('Hide Rectangle');
    expect(page.text('drawing-state-note')).toBe('The other states follow this one where they do not differ');
    expect(page.find('drawing-state-delete')).toBeUndefined();
    expect(page.commits).toHaveLength(2);
    page.press('drawing-state-1');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    expect(page.find('drawing-eye-part-1')!.getAttribute('aria-label')).toBe('Show Rectangle');
    await page.until(() => page.states.length === 3);
    expect(page.states).toEqual(['state-1', undefined, 'state-1']);

    // a part that is moved here moves in every state
    await page.pick('part-2');
    page.key('ArrowRight', { shiftKey: true });
    await page.stored(3);
    expect(page.ill().parts[1].place.xMm).toBe(61);

    // Rename: the name becomes a field; Enter stores it, Esc leaves it
    page.press('drawing-state-rename');
    await page.until(() => page.find('drawing-state-name'), 'the field for the name');
    expect(page.find('drawing-state-1')).toBeUndefined();
    page.fire('drawing-state-name', 'onChange', { target: { value: 'Open' } });
    page.fire('drawing-state-name', 'onKeyDown', { key: 'Enter' });
    await page.until(() => page.text('drawing-state-1') === 'Open', 'the new name');
    await page.stored(4);
    expect(page.commits[3]).toBe('Renamed the state to Open');
    expect(page.ill().states![0].name).toBe('Open');
    page.press('drawing-state-rename');
    await page.until(() => page.find('drawing-state-name'));
    page.fire('drawing-state-name', 'onChange', { target: { value: 'Something else' } });
    page.fire('drawing-state-name', 'onKeyDown', { key: 'Escape' });
    await page.until(() => page.text('drawing-state-1') === 'Open');
    expect(page.commits).toHaveLength(4);
    // the first state has a name too
    page.press('drawing-state-0');
    await page.until(() => page.pressed('drawing-state-0') === 'true');
    page.press('drawing-state-rename');
    await page.until(() => page.find('drawing-state-name'));
    page.type('drawing-state-name', 'Closed');
    await page.until(() => page.text('drawing-state-0') === 'Closed');
    await page.stored(5);
    expect(page.ill().stateName).toBe('Closed');

    // each of these was one step: undo takes the last one back
    page.press('drawing-undo');
    await page.until(() => page.text('drawing-state-0') === 'State 1');
    expect(page.steps()).toBe(4);
    page.press('drawing-redo');
    await page.until(() => page.text('drawing-state-0') === 'Closed');

    // Delete takes the state that is shown away, and the first is shown
    page.press('drawing-state-1');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    page.press('drawing-state-delete');
    await page.until(() => !page.find('drawing-state-1'), 'the state gone');
    await page.stored(6);
    expect(page.commits[5]).toBe('Deleted the state Open');
    expect(page.ill().states).toBeUndefined();
    expect(page.pressed('drawing-state-0')).toBe('true');
    expect(page.find('drawing-state-note')).toBeUndefined();
    // undo brings it back with what it hid
    page.press('drawing-undo');
    await page.until(() => page.text('drawing-state-1') === 'Open');
    expect(page.ill().states![0].overrides).toEqual([{ partId: 'part-1', hidden: true }]);
  });

  it('falls back to the first state when an undo takes the shown state away, and opens in the state it is given', async () => {
    const page = await open(put(project(), 'rect', [30, 30]));
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    page.press('drawing-undo');
    await page.until(() => !page.find('drawing-state-1'), 'the state taken back');
    expect(page.pressed('drawing-state-0')).toBe('true');
    expect(page.find('drawing-state-delete')).toBeUndefined();
    // a change now goes to the drawing itself
    page.press('drawing-eye-part-1');
    await page.until(() => page.ill().parts[0].hidden === true, 'the part hidden in the drawing');
    expect(page.ill().states).toBeUndefined();
    await shut();

    const made = addState(put(project(), 'rect', [30, 30]), ID, 'Second');
    const second = await open(made.workspace, { stateId: made.stateId });
    expect(second.pressed('drawing-state-1')).toBe('true');
    expect(second.text('drawing-state-1')).toBe('Second');
    await shut();
    // a state the drawing does not have: the first
    const none = await open(made.workspace, { stateId: 'state-9' });
    expect(none.pressed('drawing-state-0')).toBe('true');
  });
});

describe('the drawing page: conformations of a molecule', () => {
  it('adds a conformation from a second structure file in a small window that tells how well it fits', async () => {
    const page = await open(withMolecule());
    await page.pick('part-1');
    expect(page.text('drawing-molecule-edit')).toBe('Molecule settings…');
    // the three sections are folded to their headings while they hold nothing
    expect(page.text('drawing-conformations-count')).toBe('0');
    expect(page.text('drawing-pieces-count')).toBe('0');
    expect(page.text('drawing-added-count')).toBe('0');
    expect(page.find('drawing-conformation-file')).toBeUndefined();
    expect(page.find('drawing-placed')).toBeUndefined();
    await page.unfold('drawing-conformations');
    expect(page.text('drawing-conformation-file')).toBe('Add from a file…');
    expect(page.find('drawing-compare-with')).toBeUndefined();
    expect(page.find('drawing-conformation-model')).toBeUndefined();

    page.press('drawing-conformation-file');
    await page.until(() => page.find('drawing-conformation-dialog'), 'the window');
    expect(page.find('drawing-conformation-dialog')!.getAttribute('aria-label')).toBe('Conformation from a file: made-up');
    expect(page.find('drawing-conformation-add')!.hasAttribute('disabled')).toBe(true);
    // while the window is open, the keys are its own
    expect(page.key('Delete').prevented).toBe(false);
    expect(page.ill().parts).toHaveLength(1);
    // a file that is no structure
    page.fire('drawing-conformation-input', 'onChange', { target: { files: [new File(['These are my notes.\n'], 'notes.pdb')], value: '' } });
    await page.until(() => page.find('drawing-conformation-error'), 'the sentence about the file');
    expect(page.text('drawing-conformation-error').length).toBeGreaterThan(10);
    expect(page.find('drawing-conformation-result')).toBeUndefined();

    page.fire('drawing-conformation-input', 'onChange', { target: { files: [new File([OPEN_PDB], 'made-up-open.pdb')], value: '' } });
    await page.until(() => page.find('drawing-conformation-result'), 'how it fits');
    expect(page.find('drawing-conformation-error')).toBeUndefined();
    expect(page.text('drawing-conformation-filename')).toBe('made-up-open.pdb');
    expect(page.find('drawing-conformation-newname')!.value).toBe('made-up-open');
    // by everything both have, the part that moved pulls the fit away
    expect(page.checked('drawing-conformation-match-all')).toBe(true);
    const all = /^(\d+) residues matched, r\.m\.s\.d\. (\d+\.\d\d) Å\. Largest move (\d+\.\d) Å\.$/.exec(page.text('drawing-conformation-result'))!;
    expect(all).not.toBeNull();
    expect(Number(all[2])).toBeGreaterThan(1);
    // by the chain that does not move, it fits
    page.check('drawing-conformation-match-chain');
    await page.until(() => page.find('drawing-conformation-match-chainid'), 'the chain to match on');
    expect(page.find('drawing-conformation-match-chainid')!.options.map((o) => o.textContent)).toEqual(['Chain A', 'Chain B']);
    await page.until(() => /r\.m\.s\.d\. 0\.00 Å/.test(page.text('drawing-conformation-result')), 'the fit by chain A');
    const chain = /^(\d+) residues matched, r\.m\.s\.d\. 0\.00 Å\. Largest move (\d+\.\d) Å\.$/.exec(page.text('drawing-conformation-result'))!;
    expect(Number(chain[1])).toBeLessThan(Number(all[1]));
    expect(Number(chain[2])).toBeGreaterThan(5);
    // a stretch that neither has: the reason in plain words, and nothing to add
    page.check('drawing-conformation-match-stretch');
    await page.until(() => page.find('drawing-conformation-match-first'));
    await page.until(() => page.text('drawing-conformation-result') === 'Give the first and the last residue number of the stretch.');
    expect(page.find('drawing-conformation-add')!.hasAttribute('disabled')).toBe(true);
    page.choose('drawing-conformation-match-first', '900');
    page.choose('drawing-conformation-match-last', '950');
    await page.until(() => page.text('drawing-conformation-result').startsWith('Matching needs at least three residues that both structures have.'), 'why it cannot be matched');
    expect(page.find('drawing-conformation-result')!.getAttribute('role')).toBe('alert');
    expect(page.find('drawing-conformation-add')!.hasAttribute('disabled')).toBe(true);
    page.press('drawing-conformation-add');
    expect(page.commits).toEqual([]);
    page.choose('drawing-conformation-match-last', '899');
    await page.until(() => page.text('drawing-conformation-result') === 'The last residue number has to be the first one or above it.');
    // a stretch of chain A
    page.choose('drawing-conformation-match-first', '2');
    page.choose('drawing-conformation-match-last', '20');
    await page.until(() => page.text('drawing-conformation-result').startsWith('19 residues matched, r.m.s.d. 0.00 Å.'), 'the fit by the stretch');
    page.check('drawing-conformation-match-chain');
    await page.until(() => page.text('drawing-conformation-result') === chain[0]);

    page.choose('drawing-conformation-newname', 'Open');
    await page.until(() => !page.find('drawing-conformation-add')!.hasAttribute('disabled'));
    page.press('drawing-conformation-add');
    await page.until(() => !page.find('drawing-conformation-dialog'), 'the window closed');
    await page.stored(1);
    expect(page.commits).toEqual(['Added the conformation Open to made-up']);
    expect(page.mol().params.conformations).toMatchObject([{ id: 'conformation-1', name: 'Open', matchedOn: [{ chainId: 'A' }], source: { fileName: 'made-up-open.pdb' }, fit: { pairs: Number(chain[1]) } }]);
    // it is in the list, not shown yet, with where it comes from
    await page.until(() => page.find('drawing-conformation-conformation-1'), 'the conformation in the list');
    expect(page.text('drawing-conformations-count')).toBe('1');
    expect(page.text('drawing-conformation-fit-conformation-1')).toBe(`made-up-open.pdb, matched on chain A, ${chain[1]} residues, r.m.s.d. 0.00 Å`);
    expect(page.checked('drawing-conformation-show-first')).toBe(true);
    expect(page.checked('drawing-conformation-show-conformation-1')).toBe(false);
    expect(page.mol().params.conformation).toBeUndefined();
    // Cancel and Esc close the window and store nothing
    page.press('drawing-conformation-file');
    await page.until(() => page.find('drawing-conformation-dialog'));
    page.press('drawing-conformation-cancel');
    await page.until(() => !page.find('drawing-conformation-dialog'));
    page.press('drawing-conformation-file');
    await page.until(() => page.find('drawing-conformation-dialog'));
    // the window listens for its keys a moment after it is drawn
    await pause(30);
    page.key('Escape');
    await page.until(() => !page.find('drawing-conformation-dialog'));
    expect(page.commits).toHaveLength(1);
    expect(page.chosen()).toEqual(['part-1']);
  });

  it('reads a chain that the second file calls otherwise as the chain it is', async () => {
    const page = await open(withMolecule());
    await page.pick('part-1');
    await page.unfold('drawing-conformations');
    page.press('drawing-conformation-file');
    await page.until(() => page.find('drawing-conformation-dialog'));
    // the same structure with chain B called X
    const renamed = OPEN_PDB.split('\n')
      .map((l) => (/^(ATOM|HETATM|TER)/.test(l) && l[21] === 'B' ? `${l.slice(0, 21)}X${l.slice(22)}` : /^SHEET/.test(l) ? l.replace(/ B /g, ' X ') : l))
      .join('\n');
    page.fire('drawing-conformation-input', 'onChange', { target: { files: [new File([renamed], 'made-up-renamed.pdb')], value: '' } });
    await page.until(() => page.find('drawing-conformation-chains'), 'the line about the chain names');
    expect(page.text('drawing-conformation-chains')).toBe('Chain X is read as chain B');
    page.press('drawing-conformation-add');
    await page.stored(1);
    expect(page.commits).toEqual(['Added the conformation made-up-renamed to made-up']);
    expect(page.mol().params.conformations).toMatchObject([{ name: 'made-up-renamed', chains: { X: 'B' } }]);
  });

  it('shows a conformation; while a state is shown, in that state only, and the line beside the states says so', async () => {
    const start = withOpen();
    const page = await open(start);
    await page.pick('part-1');
    expect(page.text('drawing-conformations-count')).toBe('1');
    expect(page.find('drawing-conformation-show-conformation-1')!.getAttribute('title')).toBe('Show this conformation.');
    const first = at(start, 'B', 4);
    page.check('drawing-conformation-show-conformation-1');
    await page.stored(1);
    expect(page.commits).toEqual(['Showed made-up as Open']);
    expect(page.mol().params.conformation).toBe('conformation-1');
    expect(far(at(page.ws(), 'B', 4), first)).toBeGreaterThan(1);
    await page.until(() => page.checked('drawing-conformation-show-conformation-1'));
    page.check('drawing-conformation-show-first');
    await page.stored(2);
    expect(page.commits[1]).toBe('Showed made-up as its first structure');
    expect(page.mol().params.conformation).toBeUndefined();
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);

    // in a second state
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    await page.stored(3);
    expect(page.find('drawing-conformation-show-conformation-1')!.getAttribute('title')).toBe('Show this conformation. In this state only.');
    page.check('drawing-conformation-show-conformation-1');
    await page.stored(4);
    // the drawing itself shows its first structure; the state shows the other
    expect(page.mol().params.conformation).toBeUndefined();
    expect(page.ill().states![0].overrides).toMatchObject([{ partId: 'part-1', conformation: 'conformation-1' }]);
    await page.until(() => page.text('drawing-state-note') === 'Made-up as Open', 'the note beside the states');
    await page.until(() => page.checked('drawing-conformation-show-conformation-1'));
    const seen = illustrationInState(page.ws(), page.ill(), 'state-1').parts[0] as MoleculePart;
    expect(seen.drawing.assetId).not.toBe(page.mol().drawing.assetId);
    expect(page.text('drawing-molecule-size')).toBe(`${mm3(seen.drawing.widthMm)} × ${mm3(seen.drawing.heightMm)} mm`);
    // the first state is as it was
    page.press('drawing-state-0');
    await page.until(() => page.pressed('drawing-state-0') === 'true');
    await page.until(() => page.checked('drawing-conformation-show-first'));
    expect(page.text('drawing-molecule-size')).toBe(`${mm3(page.mol().drawing.widthMm)} × ${mm3(page.mol().drawing.heightMm)} mm`);
    // one undo takes the choice of the state back
    page.press('drawing-undo');
    await page.until(() => page.ill().states![0].overrides.length === 0);
    expect(page.steps()).toBe(3);
  });

  it('compares the conformation that is shown with another: a pale shape, arrows, colors; in a state, for that state', async () => {
    const start = withOpen();
    const page = await open(start);
    await page.pick('part-1');
    const options = (): (string | null)[] => page.find('drawing-compare-with')!.options.map((o) => o.textContent);
    // the first structure is shown: it is compared with the other
    expect(options()).toEqual(['None', 'Open']);
    for (const id of ['outline', 'arrows', 'color']) expect(page.find(`drawing-compare-${id}`)!.hasAttribute('disabled')).toBe(true);
    page.choose('drawing-compare-with', 'conformation-1');
    await page.stored(1);
    expect(page.commits).toEqual(['Compared made-up with Open']);
    expect(page.mol().params.compare).toEqual({ with: 'conformation-1', outline: true });
    await page.until(() => page.checked('drawing-compare-outline'));
    expect(page.mol().drawing.assetId).not.toBe(mol(start).drawing.assetId);
    page.check('drawing-compare-arrows');
    await page.stored(2);
    expect(page.mol().params.compare).toEqual({ with: 'conformation-1', outline: true, arrows: true });
    await page.until(() => page.checked('drawing-compare-arrows'));
    page.check('drawing-compare-color');
    await page.stored(3);
    await page.until(() => page.checked('drawing-compare-color'));
    page.check('drawing-compare-outline', false);
    await page.stored(4);
    expect(page.mol().params.compare).toEqual({ with: 'conformation-1', arrows: true, color: true });
    await page.until(() => !page.checked('drawing-compare-outline'));
    // with nothing left to show of it, there is no comparison
    page.check('drawing-compare-arrows', false);
    await page.stored(5);
    await page.until(() => !page.checked('drawing-compare-arrows'));
    page.check('drawing-compare-color', false);
    await page.stored(6);
    expect(page.commits[5]).toBe('Showed made-up without a comparison');
    expect(page.mol().params.compare).toBeUndefined();
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);
    await page.until(() => page.find('drawing-compare-color')!.hasAttribute('disabled'));
    // showing the conformation that is compared with ends the comparison: nothing is compared with itself
    page.choose('drawing-compare-with', 'conformation-1');
    await page.stored(7);
    await page.until(() => page.checked('drawing-compare-outline'));
    page.check('drawing-conformation-show-conformation-1');
    await page.stored(8);
    expect(page.mol().params).toMatchObject({ conformation: 'conformation-1' });
    expect(page.mol().params.compare).toBeUndefined();
    await page.until(() => options().join() === 'None,First structure');
    page.choose('drawing-compare-with', 'first');
    await page.stored(9);
    expect(page.commits[8]).toBe('Compared made-up with its first structure');
    expect(page.mol().params.compare).toEqual({ with: '', outline: true });
    await page.until(() => page.checked('drawing-compare-outline'));

    // a state takes the comparison off for itself; the drawing keeps it
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    await page.stored(10);
    expect(page.find('drawing-compare-with')!.getAttribute('title')).toBe('Another conformation to look at beside the one that is shown. In this state only.');
    for (const id of ['outline', 'arrows', 'color']) expect(page.find(`drawing-compare-${id}`)!.parentNode!.getAttribute('title')).toContain('In this state only.');
    page.choose('drawing-compare-with', 'none');
    await page.stored(11);
    expect(page.mol().params.compare).toEqual({ with: '', outline: true });
    expect(page.ill().states![0].overrides).toMatchObject([{ partId: 'part-1', compare: { with: '' } }]);
    await page.until(() => page.text('drawing-state-note') === 'Made-up not compared', 'the note beside the states');
    for (const id of ['outline', 'arrows', 'color']) expect(page.find(`drawing-compare-${id}`)!.hasAttribute('disabled')).toBe(true);
    // and with arrows, for this state only
    page.choose('drawing-compare-with', 'first');
    await page.stored(12);
    await page.until(() => page.checked('drawing-compare-outline'));
    page.check('drawing-compare-arrows');
    await page.stored(13);
    expect(page.mol().params.compare).toEqual({ with: '', outline: true });
    expect(page.ill().states![0].overrides).toMatchObject([{ partId: 'part-1', compare: { with: '', outline: true, arrows: true } }]);
    await page.until(() => page.text('drawing-state-note') === 'Made-up compared with the first structure');
  });

  it('adds a second arrangement of the same structure and another model of the same file, renames and removes a conformation', async () => {
    const page = await open(withMolecule(TWO_CONFORMATIONS_PDB, 'made-up-two.pdb'));
    await page.pick('part-1');
    await page.unfold('drawing-conformations');
    // the file has a second model
    expect(page.find('drawing-conformation-model')!.options.map((o) => o.textContent)).toEqual(['Model 2']);
    expect(page.find('drawing-conformation-model-add')!.getAttribute('title')).toBe('Another model of the same file, laid onto the one shown by every residue both have');
    page.press('drawing-conformation-model-add');
    await page.stored(1);
    expect(page.commits).toEqual(['Added model 2 of made-up-two as a conformation']);
    expect(page.mol().params.conformations).toMatchObject([{ id: 'conformation-1', name: 'Model 2', model: 2, source: { fileName: 'made-up-two.pdb' } }]);
    await page.until(() => page.find('drawing-conformation-fit-conformation-1'));
    expect(page.text('drawing-conformation-fit-conformation-1')).toMatch(/^Model 2 of made-up-two\.pdb, matched on everything both have, \d+ residues, r\.m\.s\.d\. \d+\.\d\d Å$/);
    // every model of the file is used now
    await page.until(() => !page.find('drawing-conformation-model'));

    // from the pieces as they are
    expect(page.find('drawing-conformation-pieces')!.getAttribute('title')).toBe('A second arrangement of the same structure: move its pieces after choosing it');
    page.press('drawing-conformation-pieces');
    await page.stored(2);
    expect(page.commits[1]).toBe('Added a conformation of made-up-two from its pieces');
    const [, arrangement] = page.mol().params.conformations!;
    expect(arrangement.structureAssetId).toBe(page.mol().params.structureAssetId);
    await page.until(() => page.find(`drawing-conformation-fit-${arrangement.id}`));
    expect(page.text(`drawing-conformation-fit-${arrangement.id}`)).toBe('Same structure, pieces moved');
    // while it is shown, the Pieces section says whose moves they are
    page.check(`drawing-conformation-show-${arrangement.id}`);
    await page.stored(3);
    await page.unfold('drawing-pieces');
    await page.until(() => page.find('drawing-pieces-conformation'));
    expect(page.text('drawing-pieces-conformation')).toBe(`Moves belong to ${arrangement.name}. Colors and names are the same in every conformation.`);

    // its name is a field
    page.type(`drawing-conformation-name-${arrangement.id}`, 'Up');
    await page.stored(4);
    expect(page.commits[3]).toBe(`Renamed the conformation ${arrangement.name} to Up`);
    expect(page.mol().params.conformations![1].name).toBe('Up');
    await page.until(() => page.text('drawing-pieces-conformation').startsWith('Moves belong to Up.'));
    // Remove takes it away; where it was shown, the first structure is shown again
    page.press(`drawing-conformation-remove-${arrangement.id}`);
    await page.stored(5);
    expect(page.commits[4]).toBe('Removed the conformation Up');
    expect(page.mol().params.conformations).toHaveLength(1);
    expect(page.mol().params.conformation).toBeUndefined();
    await page.until(() => page.checked('drawing-conformation-show-first'));
    expect(page.notes).toEqual([]);
  });
});

describe('the drawing page: pieces of a molecule', () => {
  it('moves pieces on the sheet: a click chooses one, a drag moves it in one step, its knob turns it, the arrow keys push it', async () => {
    const start = withMolecule();
    const page = await open(start);
    const [bx, by] = at(start, 'B', 4);
    const a0 = at(start, 'A', 10);
    // a double-click on the molecule goes into it, with the piece under the pointer chosen
    page.double(bx, by);
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true', 'moving pieces');
    expect(page.chosen()).toEqual(['part-1']);
    expect(page.text('drawing-status')).toContain('Click a piece of made-up to choose it. Drag to move it. Esc when done.');
    await page.until(() => page.find('drawing-piecebox'), 'the box of the chosen piece');
    expect(page.text('drawing-piece-unwritten')).toBe('Chain B is chosen. It becomes a piece when it is moved.');
    expect(page.find('drawing-pieceknob')!.textContent).toBe('Turn this piece. With Shift: in steps of 15 degrees');
    // the handles of the part itself are away meanwhile
    expect(page.findAll('drawing-handle-')).toEqual([]);
    // a click beside the molecule chooses no piece, and the pieces are still moved
    page.click(2, 2);
    await page.until(() => !page.find('drawing-piecebox'), 'no piece chosen');
    expect(page.pressed('drawing-pieces-mode')).toBe('true');
    expect(page.chosen()).toEqual(['part-1']);
    expect(page.find('drawing-piece-unwritten')).toBeUndefined();
    // Delete does nothing here
    expect(page.key('Delete').prevented).toBe(true);
    expect(page.ill().parts).toHaveLength(1);
    expect(page.commits).toEqual([]);

    // a drag: the box follows, and the molecule is drawn once, when the mouse is let go
    page.down(bx, by);
    await page.until(() => page.find('drawing-piecebox'));
    const boxBefore = page.find('drawing-piecebox')!.getAttribute('points');
    page.move(bx + 3, by - 1);
    page.move(bx + 6, by - 2);
    await page.until(() => page.find('drawing-piecebox')?.getAttribute('points') !== boxBefore, 'the box under the mouse');
    expect(page.find('drawing-pieceknob')).toBeUndefined();
    expect(page.commits).toEqual([]);
    page.up(bx + 6, by - 2);
    await page.stored(1);
    expect(page.commits).toEqual(['Moved Chain B of made-up']);
    expect(page.mol().params.pieces).toMatchObject([{ id: 'piece-1', name: 'Chain B', part: { chainId: 'B' } }]);
    const b1 = at(page.ws(), 'B', 4);
    close([b1[0] - bx, b1[1] - by], [6, -2], 1);
    close(at(page.ws(), 'A', 10), a0, 1);
    // the chain is a piece now, chosen on the sheet and in the list alike
    await page.until(() => page.pressed('drawing-piece-piece-1') === 'true', 'the piece chosen in the list');
    expect(page.text('drawing-piece-piece-1')).toBe('Chain B');
    expect(page.find('drawing-piece-fields')).toBeDefined();
    expect(page.find('drawing-piece-unwritten')).toBeUndefined();
    expect(page.text('drawing-pieces-count')).toBe('1');
    // one undo takes the move and the piece back
    page.press('drawing-undo');
    await page.until(() => !page.mol().params.pieces?.length);
    close(at(page.ws(), 'B', 4), [bx, by], 2);
    page.press('drawing-redo');
    await page.until(() => page.mol().params.pieces?.length === 1);
    await page.until(() => page.find('drawing-pieceknob'), 'the knob of the piece');

    // the knob: a quarter turn clockwise about the middle of the piece
    const middle = (): Point2 => cornersMiddle(pieceCorners(page.ws(), page.mol(), { pieceId: 'piece-1' })!);
    let [mx, my] = middle();
    page.grab('drawing-pieceknob', mx, my - 10);
    page.move(mx + 7, my - 7);
    page.move(mx + 10, my);
    page.up(mx + 10, my);
    await page.stored(2);
    expect(page.commits[1]).toBe('Turned Chain B');
    expect(pieceRollDeg(page.mol(), 'piece-1')).toBeCloseTo(90, 0);
    await page.until(() => page.find('drawing-piece-turn')?.value === '90', 'the Turn field');
    // with Shift, in steps of 15 degrees
    await page.until(() => page.find('drawing-pieceknob'));
    [mx, my] = middle();
    page.grab('drawing-pieceknob', mx, my - 10);
    page.move(mx + 7.66, my - 6.43, { shiftKey: true });
    page.up(mx + 7.66, my - 6.43, { shiftKey: true });
    await page.stored(3);
    expect(pieceRollDeg(page.mol(), 'piece-1')).toBeCloseTo(135, 0);

    // the arrow keys push the chosen piece by 0.5 mm, with Shift by 2 mm
    const b2 = at(page.ws(), 'B', 4);
    expect(page.key('ArrowRight').prevented).toBe(true);
    await page.stored(4);
    expect(page.commits[3]).toBe('Moved Chain B of made-up');
    close([at(page.ws(), 'B', 4)[0] - b2[0], at(page.ws(), 'B', 4)[1] - b2[1]], [0.5, 0], 1);
    page.key('ArrowUp', { shiftKey: true });
    await page.stored(5);
    close([at(page.ws(), 'B', 4)[0] - b2[0], at(page.ws(), 'B', 4)[1] - b2[1]], [0.5, -2], 1);
    // the rest of the molecule is where it was all the time
    close(at(page.ws(), 'A', 10), a0, 1);

    // Esc leaves moving pieces; the piece stays chosen in the list, without its knob
    page.key('Escape');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'false', 'moving pieces left');
    expect(page.chosen()).toEqual(['part-1']);
    expect(page.pressed('drawing-piece-piece-1')).toBe('true');
    expect(page.find('drawing-piecebox')).toBeDefined();
    expect(page.find('drawing-pieceknob')).toBeUndefined();
    expect(page.findAll('drawing-handle-').length).toBeGreaterThan(0);
    // the arrows move the molecule again
    const placeBefore = page.mol().place;
    page.key('ArrowRight', { shiftKey: true });
    await page.stored(6);
    expect(page.commits[5]).toBe('Moved made-up');
    expect(page.mol().place.xMm).toBeCloseTo(placeBefore.xMm + 1, 3);

    // the button goes in and out; another tool, and choosing another part, go out as well
    page.press('drawing-pieces-mode');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true');
    page.press('drawing-pieces-mode');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'false');
    page.press('drawing-pieces-mode');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true');
    page.press('drawing-tool-rect');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'false');
    page.key('Escape');
    await page.until(() => page.pressed('drawing-tool-select') === 'true');
    page.press('drawing-pieces-mode');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true');
    page.key('Escape');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'false');
    page.key('Escape');
    await page.until(() => page.chosen().length === 0, 'nothing selected');
    expect(page.find('drawing-pieces-mode')).toBeUndefined();
    expect(page.find('drawing-piecebox')).toBeUndefined();
    expect(page.commits).toHaveLength(6);
    expect(page.notes).toEqual([]);
  });

  it('moves a piece while a state shows a second arrangement: the first structure keeps its place', async () => {
    let start = addPiece(withMolecule(), ID, 'part-1', { name: 'Sensor', part: { chainId: 'B' } }).workspace;
    start = addConformation(start, ID, 'part-1', 'pieces', { name: 'Up' }).workspace;
    const made = addState(start, ID, 'Activated');
    start = setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1');
    const before = at(start, 'B', 4);
    const page = await open(start, { stateId: made.stateId });
    await page.pick('part-1');
    expect(page.text('drawing-pieces-conformation')).toBe('Moves belong to Up. Colors and names are the same in every conformation.');
    page.press('drawing-pieces-mode');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true');
    page.down(before[0], before[1]);
    page.move(before[0], before[1] - 3);
    page.up(before[0], before[1] - 5);
    await page.stored(1);
    expect(page.commits).toEqual(['Moved Sensor of made-up']);
    // the drawing itself has the piece where it was; the arrangement of the state has it 5 mm higher
    expect(piecePlace(page.mol().params, 'piece-1', '')).toEqual({ id: 'piece-1' });
    expect(piecePlace(page.mol().params, 'piece-1', 'conformation-1').shift).toBeDefined();
    close(at(page.ws(), 'B', 4), before, 1);
    const shown = illustrationInState(page.ws(), page.ill(), made.stateId).parts[0] as MoleculePart;
    const there = anchorPlace(page.ws(), shown, { kind: 'residue', chainId: 'B', number: 4 })!.point;
    close([there[0], there[1]], [before[0], before[1] - 5], 1);
  });

  it('makes a piece of a chain or a stretch, gives it a look of its own, hides it, turns and resizes it, and puts it back', async () => {
    const start = withMolecule();
    const page = await open(start);
    await page.pick('part-1');
    // the button that moves pieces is there before any piece is
    expect(page.find('drawing-pieces-mode')).toBeDefined();
    expect(page.find('drawing-piece-add')).toBeUndefined();
    await page.unfold('drawing-pieces');
    expect(page.find('drawing-piece-chain')!.options.map((o) => o.textContent)).toEqual(['Chain A', 'Chain B']);
    // a stretch the structure does not have: the reason, and nothing stored
    page.choose('drawing-piece-first', '900');
    page.choose('drawing-piece-last', '950');
    page.press('drawing-piece-add');
    await page.until(() => page.find('drawing-piece-error'), 'why no piece was made');
    expect(page.text('drawing-piece-error').length).toBeGreaterThan(10);
    page.choose('drawing-piece-first', 'two');
    page.press('drawing-piece-add');
    await page.until(() => page.text('drawing-piece-error') === 'Give residue numbers as whole numbers, such as 81 and 147. Leave both empty for the whole chain.');
    expect(page.commits).toEqual([]);
    // a whole chain
    page.choose('drawing-piece-first', '');
    page.choose('drawing-piece-last', '');
    page.choose('drawing-piece-chain', 'B');
    page.press('drawing-piece-add');
    await page.stored(1);
    expect(page.commits).toEqual(['Made a piece of made-up']);
    expect(page.mol().params.pieces).toEqual([{ id: 'piece-1', name: 'Chain B', part: { chainId: 'B' } }]);
    // a piece in its place draws nothing new
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);
    await page.until(() => page.pressed('drawing-piece-piece-1') === 'true', 'the new piece chosen');
    expect(page.find('drawing-piece-error')).toBeUndefined();
    await page.until(() => page.find('drawing-piecebox'), 'its box on the sheet');
    expect(page.find('drawing-pieceknob')).toBeUndefined();

    // Turn and Size, as numbers
    expect(page.find('drawing-piece-turn')!.value).toBe('0');
    expect(page.find('drawing-piece-size')!.value).toBe('100');
    page.type('drawing-piece-turn', '30');
    await page.stored(2);
    expect(page.commits[1]).toBe('Turned Chain B');
    expect(pieceRollDeg(page.mol(), 'piece-1')).toBeCloseTo(30, 1);
    await page.until(() => page.find('drawing-piece-turn')!.value === '30');
    page.type('drawing-piece-turn', '20');
    await page.stored(3);
    expect(pieceRollDeg(page.mol(), 'piece-1')).toBeCloseTo(20, 1);
    page.type('drawing-piece-size', '150');
    await page.stored(4);
    expect(page.commits[3]).toBe('Resized Chain B');
    expect(piecePlace(page.mol().params, 'piece-1').scale).toBe(1.5);
    expect(page.mol().drawing.assetId).not.toBe(mol(start).drawing.assetId);
    // "Back to the structure": the first picture again
    expect(page.find('drawing-piece-back')!.getAttribute('title')).toBe('Puts this piece where the structure has it, at its real size. Its color and name stay');
    page.press('drawing-piece-back');
    await page.stored(5);
    expect(page.commits[4]).toBe('Put Chain B back to the structure');
    expect(piecePlace(page.mol().params, 'piece-1')).toEqual({ id: 'piece-1' });
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);
    await page.until(() => page.find('drawing-piece-size')!.value === '100');

    // a name, a color and a Detail of its own
    page.type('drawing-piece-name', 'Hairpin');
    await page.stored(6);
    expect(page.commits[5]).toBe('Renamed the piece Chain B');
    await page.until(() => page.text('drawing-piece-piece-1') === 'Hairpin');
    expect(page.find('drawing-piece-color')).toBeUndefined();
    page.check('drawing-piece-own-color');
    await page.stored(7);
    const own = page.mol().params.pieces![0].color!;
    expect(own).toMatch(/^#[0-9a-f]{6}$/);
    expect(page.mol().params.groups.map((g) => g.color.toLowerCase())).not.toContain(own);
    await page.until(() => page.find('drawing-piece-color'));
    page.type('drawing-piece-color-hex', '#12ab34');
    await page.stored(8);
    expect(page.mol().params.pieces![0].color).toBe('#12ab34');
    page.check('drawing-piece-own-detail');
    await page.stored(9);
    const group = page.mol().params.groups.find((g) => g.parts.some((r) => r.chainId === 'B'))!;
    expect(page.mol().params.pieces![0].detail).toBe(group.detail);
    await page.until(() => page.find('drawing-piece-detail'));
    // the slider stores when it is let go, not at every step
    page.choose('drawing-piece-detail', '0');
    page.choose('drawing-piece-detail', '5');
    await page.until(() => String(page.find('drawing-piece-detail')!.value) === '5', 'the slider at its new place');
    expect(page.commits).toHaveLength(9);
    page.fire('drawing-piece-detail', 'onPointerUp');
    await page.stored(10);
    expect(page.mol().params.pieces![0].detail).toBe(detailAt(5));
    page.check('drawing-piece-own-detail', false);
    await page.stored(11);
    expect(page.mol().params.pieces![0].detail).toBeUndefined();
    page.check('drawing-piece-own-color', false);
    await page.stored(12);
    expect(page.mol().params.pieces![0].color).toBeUndefined();

    // Hidden, and shown again
    page.check('drawing-piece-hidden');
    await page.stored(13);
    expect(page.commits[12]).toBe('Hid Hairpin of made-up');
    expect(page.mol().params.pieces![0].hidden).toBe(true);
    await page.until(() => page.text('drawing-piece-piece-1') === 'Hairpinhidden', 'the mark in the list');
    page.check('drawing-piece-hidden', false);
    await page.stored(14);
    expect(page.mol().params.pieces![0].hidden).toBeUndefined();

    // a second piece, of a stretch; "All back to the structure"; Remove
    page.choose('drawing-piece-chain', 'A');
    page.choose('drawing-piece-first', '1');
    page.choose('drawing-piece-last', '24');
    page.fire('drawing-piece-last', 'onKeyDown', { key: 'Enter' });
    await page.stored(15);
    expect(page.mol().params.pieces![1]).toMatchObject({ id: 'piece-2', part: { chainId: 'A', first: { number: 1 }, last: { number: 24 } } });
    await page.until(() => page.pressed('drawing-piece-piece-2') === 'true');
    await page.until(() => page.find('drawing-piece-first')!.value === '');
    page.type('drawing-piece-size', '120');
    await page.stored(16);
    page.press('drawing-pieces-back');
    await page.stored(17);
    expect(page.commits[16]).toBe('Put the pieces of made-up back to the structure');
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);
    expect(page.find('drawing-piece-remove')!.getAttribute('title')).toBe('The residues go back to their place and look');
    page.press('drawing-piece-remove');
    await page.stored(18);
    expect(page.mol().params.pieces).toMatchObject([{ id: 'piece-1', name: 'Hairpin' }]);
    await page.until(() => !page.find('drawing-piece-fields'), 'no piece chosen');
    // choosing in the list, and letting go again
    page.press('drawing-piece-piece-1');
    await page.until(() => page.pressed('drawing-piece-piece-1') === 'true');
    page.press('drawing-piece-piece-1');
    await page.until(() => page.pressed('drawing-piece-piece-1') === 'false');
    expect(page.find('drawing-piecebox')).toBeUndefined();
    expect(page.notes).toEqual([]);
  });
});

describe('the drawing page: what is added to a molecule by hand', () => {
  it('adds a tail and a loop at residues, changes one, and removes it', async () => {
    const start = withMolecule();
    const page = await open(start);
    await page.pick('part-1');
    await page.unfold('drawing-added');
    expect(page.text('drawing-added')).toContain('Drawn dashed: not in the structure. The Source part says so.');
    expect(page.find('drawing-added-kind')!.options.map((o) => o.textContent)).toEqual(['Tail', 'Loop', 'Phosphate', 'Lipid anchor', 'Motif']);
    expect(page.find('drawing-added-to')).toBeUndefined();
    expect(page.find('drawing-added-length')).toBeDefined();
    // without a residue: a sentence, nothing stored
    page.press('drawing-added-add');
    await page.until(() => page.text('drawing-added-error') === 'Give the number of the residue it is drawn at.');
    page.choose('drawing-added-number', '999');
    page.press('drawing-added-add');
    await page.until(() => page.find('drawing-added-error') && page.text('drawing-added-error') !== 'Give the number of the residue it is drawn at.', 'why it cannot be drawn there');
    expect(page.text('drawing-added-error').length).toBeGreaterThan(10);
    expect(page.commits).toEqual([]);

    // a tail of 30 residues at residue 20 of chain A
    page.choose('drawing-added-number', '20');
    page.choose('drawing-added-length', '30');
    page.press('drawing-added-add');
    await page.stored(1);
    expect(page.commits).toEqual(['Added a tail to made-up']);
    expect(page.mol().params.added).toEqual([{ id: 'added-1', name: 'Tail', type: 'tail', from: { chainId: 'A', number: 20 }, residues: 30 }]);
    expect(page.mol().drawing.assetId).not.toBe(mol(start).drawing.assetId);
    await page.until(() => page.find('drawing-added-added-1'), 'the tail in the list');
    expect(page.text('drawing-added-pick-added-1')).toBe('Tailat A 20');
    expect(page.text('drawing-added-count')).toBe('1');
    expect(page.find('drawing-added-error')).toBeUndefined();
    // it is chosen, with its fields; the row for a new one is empty again
    await page.until(() => page.pressed('drawing-added-pick-added-1') === 'true');
    expect(page.find('drawing-added-number')!.value).toBe('');
    expect(page.find('drawing-added-at-length')!.value).toBe('30');
    page.type('drawing-added-at-length', '12');
    await page.stored(2);
    expect(page.mol().params.added![0].residues).toBe(12);
    page.type('drawing-added-at-direction', '90');
    await page.stored(3);
    expect(page.mol().params.added![0].directionDeg).toBe(90);
    await page.until(() => page.find('drawing-added-at-direction')!.value === '90');
    page.type('drawing-added-at-direction', '');
    await page.stored(4);
    expect(page.mol().params.added![0].directionDeg).toBeUndefined();
    page.type('drawing-added-name', 'C-terminal tail');
    await page.stored(5);
    await page.until(() => page.text('drawing-added-pick-added-1') === 'C-terminal tailat A 20');

    // a loop needs a residue at each end, in a direction and a color of its own
    page.choose('drawing-added-kind', 'loop');
    await page.until(() => page.find('drawing-added-to'), 'the second residue of a loop');
    page.choose('drawing-added-number', '27');
    page.press('drawing-added-add');
    await page.until(() => page.text('drawing-added-error') === 'A loop needs a residue at each end. Give the number of the second one.');
    page.choose('drawing-added-to', '30');
    page.choose('drawing-added-direction', '45');
    page.type('drawing-added-color-hex', '#88aa55');
    page.press('drawing-added-add');
    await page.stored(6);
    expect(page.commits[5]).toBe('Added a loop to made-up');
    expect(page.mol().params.added![1]).toEqual({ id: 'added-2', name: 'Loop', type: 'loop', from: { chainId: 'A', number: 27 }, to: { chainId: 'A', number: 30 }, color: '#88aa55', directionDeg: 45 });
    await page.until(() => page.text('drawing-added-pick-added-2') === 'LoopA 27 to 30');
    // a phosphate has no length
    page.choose('drawing-added-kind', 'phosphate');
    await page.until(() => !page.find('drawing-added-length'));

    // Remove takes each out of the picture; with none left it is the first picture again
    page.press('drawing-added-remove-added-2');
    await page.stored(7);
    expect(page.commits[6]).toBe('Removed Loop from made-up');
    page.press('drawing-added-remove-added-1');
    await page.stored(8);
    expect(page.mol().params.added ?? []).toEqual([]);
    expect(page.mol().drawing.assetId).toBe(mol(start).drawing.assetId);
    await page.until(() => !page.find('drawing-added-fields'));
    expect(page.notes).toEqual([]);
  });
});

describe('the drawing page: one molecule placed on another', () => {
  /** The host in the middle of the page and the guest in a corner, as each was read. */
  function two(): SigCurveWorkspace {
    const guest = read('made-up-guest.pdb', GUEST_PDB);
    return addMolecule(withMolecule(HOST_PDB), ID, guest, defaultMoleculeParams(guest, { widthMm: 20 }), { name: 'Guest', place: { xMm: 115, yMm: 95 } }).workspace;
  }

  it('offers the stretch both have, tells how well it fits, places the molecule in one step, and sets it free again', async () => {
    const start = two();
    const page = await open(start);
    // only with a second molecule in the drawing
    await page.pick('part-2');
    expect(page.text('drawing-placed-count')).toBe('');
    await page.unfold('drawing-placed');
    // the only other molecule is chosen already
    expect(page.find('drawing-placed-host')!.options.map((o) => o.textContent)).toEqual(['Choose a molecule…', 'made-up']);
    await page.until(() => page.find('drawing-placed-choice-0'), 'a stretch to match on');
    expect(page.find('drawing-placed-choice-0')!.parentNode!.textContent).toMatch(/^Its chain P is chain B of made-up, residues \d+ to \d+ \(\d+ the same\)$/);
    expect(page.checked('drawing-placed-choice-0')).toBe(true);
    expect(page.find('drawing-placed-none')).toBeUndefined();
    expect(page.text('drawing-placed-fit')).toMatch(/^16 residues matched, r\.m\.s\.d\. 0\.\d\d Å\.$/);
    expect(page.text('drawing-placed')).toContain('The Source part calls the result a composite model.');

    page.press('drawing-placed-go');
    await page.stored(1);
    expect(page.commits).toEqual(['Placed Guest on made-up']);
    const guest = page.mol('part-2');
    expect(guest.params.placed).toMatchObject({ on: 'part-1', chains: { P: 'B' }, numberShift: -100 });
    expect(guest.attach?.to).toBe('part-1');
    // its matched residues lie on those of the host
    close(at(page.ws(), 'P', 104, 'part-2'), at(page.ws(), 'B', 4), 1);
    await page.until(() => page.find('drawing-placed-line'), 'the line that says where it was placed');
    expect(page.text('drawing-placed-count')).toBe('placed');
    expect(page.text('drawing-placed-line')).toBe(placedText(guest.params.placed!, 'made-up'));
    expect(page.text('drawing-placed-line')).toMatch(/^Placed on made-up by matching chain B.* \(\d+ residues, r\.m\.s\.d\. 0\.\d\d Å\)$/);
    expect(page.find('drawing-placed-since')).toBeUndefined();
    expect(page.find('drawing-placed-again')).toBeUndefined();
    expect(stillPlaced(page.ill(), guest)).toBe('placed');

    // moved by hand since: said, with a way to place it again
    page.key('ArrowRight', { shiftKey: true });
    await page.stored(2);
    await page.until(() => page.find('drawing-placed-since'), 'the line about the move by hand');
    expect(page.text('drawing-placed-since')).toBe('Moved, turned or resized by hand since.');
    page.press('drawing-placed-again');
    await page.stored(3);
    expect(page.commits[2]).toBe('Placed Guest on made-up again');
    close(at(page.ws(), 'P', 104, 'part-2'), at(page.ws(), 'B', 4), 1);
    await page.until(() => !page.find('drawing-placed-since'));

    // Set free: it stays where it is, and neither the record nor the attachment is left
    expect(page.find('drawing-placed-free')!.getAttribute('title')).toBe('It stays where it is and no longer follows the other molecule');
    const where = page.mol('part-2').place;
    page.press('drawing-placed-free');
    await page.stored(4);
    expect(page.commits[3]).toBe('Set Guest free');
    expect(page.mol('part-2').params.placed).toBeUndefined();
    expect(page.mol('part-2').attach).toBeUndefined();
    expect(page.mol('part-2').place).toEqual(where);
    await page.until(() => page.find('drawing-placed-go'), 'the choice of a molecule again');
    expect(page.notes).toEqual([]);
  });

  it('says so when two structures have nothing in common, and when the molecule it was placed on is gone', async () => {
    // a second molecule with a sequence of its own: no stretch of the host is in it
    const helix = read('made-up-helix.pdb', STRANGER_PDB);
    const start = addMolecule(withMolecule(HOST_PDB), ID, helix, defaultMoleculeParams(helix, { widthMm: 20 }), { name: 'Helix', place: { xMm: 115, yMm: 95 } }).workspace;
    const page = await open(start);
    await page.pick('part-2');
    await page.unfold('drawing-placed');
    await page.until(() => page.find('drawing-placed-none'), 'nothing in common');
    expect(page.text('drawing-placed-none')).toBe('These two structures have no stretch of residues in common.');
    expect(page.find('drawing-placed-go')!.hasAttribute('disabled')).toBe(true);
    await shut();

    // placed, and then the host is deleted
    const placed = placeOnMolecule(two(), ID, 'part-2', 'part-1', { on: [{ chainId: 'B' }], chains: { P: 'B' }, numberShift: -100 }).workspace;
    const lost = await open(placed);
    await lost.pick('part-1');
    lost.key('Delete');
    await lost.stored(1);
    await lost.pick('part-2');
    await lost.until(() => lost.find('drawing-placed-since'), 'the line about the molecule that is gone');
    expect(lost.text('drawing-placed-since')).toBe('The molecule it was placed on is no longer in the drawing.');
    expect(lost.find('drawing-placed-again')).toBeUndefined();
    expect(lost.find('drawing-placed-free')).toBeDefined();
  });
});

// ---- the figure page -----------------------------------------------------------------------------------

describe('states of a drawing in the figure', () => {
  async function figure(start: SigCurveWorkspace): Promise<{ page: StandInPage; s: () => StudioContextValue }> {
    const page = installStandInPage();
    let studio: StudioContextValue | null = null;
    function Page(): ReactNode {
      studio = useStudio();
      const layout = studio.workspace.layouts[0];
      return layout ? <FigureComposer layout={layout} /> : null;
    }
    root = createRoot(page.container as never);
    root.render(
      <StudioProvider initialWorkspace={start}>
        <ProjectUiProvider disableStartupWelcome>
          <Page />
        </ProjectUiProvider>
      </StudioProvider>,
    );
    await page.until(() => page.find('figure-composer') && studio, 'the figure page');
    return { page, s: () => studio! };
  }
  const last = (ws: SigCurveWorkspace): string => ws.provenance[ws.provenance.length - 1].summary;
  /** The properties of a panel, open. */
  async function properties(page: StandInPage, s: () => StudioContextValue, panelId: string): Promise<void> {
    s().setSelectedElement({ kind: 'panel', id: panelId });
    await page.until(() => page.find('composer-panel-properties'), 'the panel selected');
    if (!page.find('drawing-edit')) page.fire('composer-panel-properties', 'onClick');
    await page.until(() => page.find('drawing-edit'), 'the properties of the panel');
  }
  const fields = (ws: SigCurveWorkspace, more: Record<string, unknown> = {}): string =>
    renderToStaticMarkup(
      <IllustrationFields layout={ws.layouts[0]} panel={ws.layouts[0].panels[0]} illustrations={ws.illustrations ?? []} assets={ws.assets ?? []} onEditDrawing={() => {}} onEdit={() => {}} onStatePanel={() => {}} onLayout={() => {}} onWorkspace={() => {}} {...more} />,
    );

  it('offers "New panel with another state" always, and the choice of a state once the drawing has more than one', () => {
    const plain = put(project(), 'rect', [20, 20]);
    const html = fields(plain);
    expect(html).toContain('data-testid="panel-state-new"');
    expect(html).toContain('New panel with another state');
    expect(html).toContain('title="A second panel of this drawing that shows another state: the same parts, with another conformation or other parts hidden"');
    expect(html).not.toContain('data-testid="panel-state"');
    expect(fields(plain, { onStatePanel: undefined })).not.toContain('panel-state-new');
    const made = addState(plain, ID, 'Second');
    const both = fields(made.workspace);
    expect(both).toContain('data-testid="panel-state"');
    expect(both).toMatch(/<option value="" selected="">State 1<\/option><option value="state-1">Second<\/option>/);
    // also for a drawing that is one molecule
    expect(fields(withMolecule())).toContain('data-testid="panel-state-new"');
  });

  it('tells the size and the source of a molecule as the state of the panel shows it', () => {
    const made = addState(withOpen(), ID, 'Opened');
    const ws = setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1');
    const shown = illustrationInState(ws, drawingOf(ws), made.stateId).parts[0] as MoleculePart;
    expect(shown.drawing.assetId).not.toBe(mol(ws).drawing.assetId);
    const inState: SigCurveWorkspace = { ...ws, layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p) => ({ ...p, content: { kind: 'illustration' as const, illustrationId: ID, stateId: made.stateId } })) })) };
    expect(fields(ws)).toContain(`Picture ${mm3(mol(ws).drawing.widthMm)} × ${mm3(mol(ws).drawing.heightMm)} mm`);
    expect(fields(inState)).toContain(`Picture ${mm3(shown.drawing.widthMm)} × ${mm3(shown.drawing.heightMm)} mm`);
    expect(fields(inState)).toMatch(/<option value="state-1" selected="">Opened<\/option>/);
    // a state the drawing no longer has: the first is shown
    const gone: SigCurveWorkspace = { ...inState, illustrations: inState.illustrations!.map((d) => ({ ...d, states: undefined })) };
    expect(fields(gone)).toContain(`Picture ${mm3(mol(ws).drawing.widthMm)} × ${mm3(mol(ws).drawing.heightMm)} mm`);
    // the structure of the conformation was taken out of the project: said for the state that needs it
    const without: SigCurveWorkspace = { ...inState, assets: inState.assets!.filter((a) => a.id !== mol(ws).params.conformations![0].structureAssetId) };
    expect(fields(without)).toContain('data-testid="molecule-structure-missing"');
    expect(fields({ ...without, layouts: ws.layouts })).not.toContain('molecule-structure-missing');
  });

  it('adds a second panel of the drawing with a new state in one step, then a third, and lets a panel show any of them', async () => {
    const start = put(project({ widthMm: 50, heightMm: 40 }), 'rect', [20, 20]);
    const { page, s } = await figure(start);
    await properties(page, s, 'pan');
    expect(page.find('panel-state')).toBeUndefined();
    page.fire('panel-state-new', 'onClick');
    await page.until(() => s().workspace.layouts[0].panels.length === 2, 'the second panel');
    const [pan, second] = s().workspace.layouts[0].panels;
    expect(s().workspace.illustrations![0].states).toEqual([{ id: 'state-1', name: 'State 2', overrides: [] }]);
    expect(second.content).toEqual({ kind: 'illustration', illustrationId: ID, stateId: 'state-1' });
    expect(pan.content).toEqual({ kind: 'illustration', illustrationId: ID });
    // beside the first, at its size
    expect({ y: second.yMm, w: second.widthMm, h: second.heightMm }).toEqual({ y: pan.yMm, w: pan.widthMm, h: pan.heightMm });
    expect(second.xMm).toBeGreaterThanOrEqual(pan.xMm + pan.widthMm);
    expect(last(s().workspace)).toBe('Added a panel with the new state State 2');
    // the new panel is the selected one, and shows its state
    await page.until(() => s().selectedElement?.kind === 'panel' && s().selectedElement?.id === second.id, 'the new panel selected');
    await page.until(() => page.find('panel-state'), 'the choice of a state');
    await page.until(() => page.find('panel-state')!.options.find((o) => o.selected)?.textContent === 'State 2');
    expect(page.find('panel-state')!.options.map((o) => o.textContent)).toEqual(['State 1', 'State 2']);

    // again, from the new panel: every state is shown already, so a third one is made
    page.fire('panel-state-new', 'onClick');
    await page.until(() => s().workspace.layouts[0].panels.length === 3, 'the third panel');
    expect(s().workspace.illustrations![0].states!.map((st) => st.name)).toEqual(['State 2', 'State 3']);
    expect(s().workspace.layouts[0].panels[2].content).toEqual({ kind: 'illustration', illustrationId: ID, stateId: 'state-2' });
    expect(last(s().workspace)).toBe('Added a panel with the new state State 3');
    // one undo takes the panel and its state away together
    s().undo();
    await page.until(() => s().workspace.layouts[0].panels.length === 2);
    expect(s().workspace.illustrations![0].states).toHaveLength(1);
    s().undo();
    await page.until(() => s().workspace.layouts[0].panels.length === 1);
    expect(s().workspace.illustrations![0].states).toBeUndefined();
    s().redo();
    await page.until(() => s().workspace.layouts[0].panels.length === 2);

    // "State" of the first panel: any state of the drawing; the first leaves nothing in the panel
    await properties(page, s, 'pan');
    await page.until(() => page.find('panel-state')?.options.find((o) => o.selected)?.textContent === 'State 1');
    page.fire('panel-state', 'onChange', { target: { value: 'state-1' } });
    await page.until(() => (s().workspace.layouts[0].panels[0].content as { stateId?: string }).stateId === 'state-1', 'the state in the panel');
    expect(last(s().workspace)).toBe('Showed the state State 2 in the panel');
    page.fire('panel-state', 'onChange', { target: { value: '' } });
    await page.until(() => !('stateId' in s().workspace.layouts[0].panels[0].content!), 'the first state in the panel');
    expect(s().workspace.layouts[0].panels[0].content).toEqual({ kind: 'illustration', illustrationId: ID });
    expect(last(s().workspace)).toBe('Showed the state State 1 in the panel');
  });

  it('opens the drawing page in the state of the panel, also for a drawing that is one molecule with states', async () => {
    const made = addState(withOpen(), ID, 'Opened');
    let start = setStateConformation(made.workspace, ID, made.stateId, 'part-1', 'conformation-1');
    start = withStatePanel(start, 'L', 'pan', 'second')!.workspace;
    expect(start.layouts[0].panels[1].content).toMatchObject({ stateId: 'state-1' });
    const { page, s } = await figure(start);
    // a molecule alone, but with a state: the page, not the Molecule dialog
    page.fire('composer-panel-second', 'onDoubleClick');
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    expect(page.find('molecule-file-dialog')).toBeUndefined();
    expect(page.find('drawing-state-1')!.getAttribute('aria-pressed')).toBe('true');
    expect(page.text('drawing-state-note')).toBe('Made-up as Open');
    page.fire('drawing-back', 'onClick');
    await page.until(() => !page.find('drawing-page'));
    // the first panel opens in the first state
    page.fire('composer-panel-pan', 'onDoubleClick');
    await page.until(() => page.find('drawing-page'));
    expect(page.find('drawing-state-0')!.getAttribute('aria-pressed')).toBe('true');
    page.fire('drawing-back', 'onClick');
    await page.until(() => !page.find('drawing-page'));
    // from the properties: the Molecule dialog on the molecule as the state shows it
    await properties(page, s, 'second');
    page.fire('molecule-edit', 'onClick');
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Edit molecule: made-up', 'the Molecule dialog');
    await page.until(() => page.find('molecule-preview')?.getAttribute('data-state') === 'drawn', 'the picture of the conformation');
    page.fire('molecule-cancel', 'onClick');
    await page.until(() => !page.find('molecule-file-dialog'));
    expect(s().workspace.illustrations).toEqual(start.illustrations);
  });

  it('opens the drawing page for a molecule alone that has pieces, conformations or states', async () => {
    for (const start of [addPiece(withMolecule(), ID, 'part-1', { part: { chainId: 'B' } }).workspace, withOpen(), changeIllustration(addState(withMolecule(), ID).workspace, ID, { name: 'Scheme' })]) {
      const { page } = await figure(start);
      page.fire('composer-panel-pan', 'onDoubleClick');
      await page.until(() => page.find('drawing-page'), 'the drawing page');
      expect(page.find('molecule-file-dialog')).toBeUndefined();
      await shut();
    }
  });
});

describe('the drawing page: a state with parts of its own', () => {
  it('moves a part in only this state when asked, says what the state holds, and makes it as in the first state again', async () => {
    const page = await open(put(put(project(), 'rect', [30, 30]), 'ellipse', [80, 30]));
    // nothing to choose in the first state, which is the drawing itself
    expect(page.find('drawing-state-scope-own')).toBeUndefined();
    expect(page.find('drawing-state-table')).toBeUndefined();
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true', 'the new state shown');
    await page.stored(1);
    expect(page.pressed('drawing-state-scope-all')).toBe('true');
    expect(page.pressed('drawing-state-scope-own')).toBe('false');
    expect(page.find('drawing-state-table')).toBeDefined();

    // a move for all states is shared, as before
    await page.pick('part-1');
    page.type('drawing-x', '40');
    await page.stored(2);
    expect(page.ill().parts[0].place.xMm).toBe(40);
    expect(page.ill().states![0].overrides).toEqual([]);

    // a move for only this state leaves the drawing where it was
    page.press('drawing-state-scope-own');
    await page.until(() => page.pressed('drawing-state-scope-own') === 'true', 'only this state chosen');
    page.type('drawing-x', '55');
    await page.stored(3);
    expect(page.ill().parts[0].place.xMm).toBe(40);
    expect(page.ill().states![0].overrides).toHaveLength(1);
    expect(page.ill().states![0].overrides[0]).toMatchObject({ partId: 'part-1', place: { xMm: 55, yMm: 30 } });
    await page.until(() => page.text('drawing-state-note') === 'Rectangle moved', 'the note beside the states');
    expect(page.text('drawing-state-own')).toContain('Rectangle here: Moved');

    // and back to what the drawing has
    page.press('drawing-state-own-clear');
    await page.stored(4);
    expect(page.commits[3]).toBe('Rectangle as in State 1');
    expect(page.ill().states![0].overrides).toEqual([]);
    await page.until(() => page.find('drawing-state-own') === undefined, 'nothing of its own any more');

    // another state shown: changes go to all states again
    page.press('drawing-state-0');
    await page.until(() => page.pressed('drawing-state-0') === 'true');
    page.press('drawing-state-1');
    await page.until(() => page.pressed('drawing-state-1') === 'true');
    expect(page.pressed('drawing-state-scope-all')).toBe('true');
  });

  it('shows parts by states in a table, where a part is hidden in one state and made as in the first again', async () => {
    const page = await open(put(put(project(), 'rect', [30, 30]), 'ellipse', [80, 30]));
    page.press('drawing-state-add');
    await page.until(() => page.pressed('drawing-state-1') === 'true', 'the new state shown');
    await page.stored(1);
    page.press('drawing-state-table');
    await page.until(() => page.find('states-table') !== undefined, 'the table of states');
    expect(page.text('states-table-head-0')).toBe('State 1');
    expect(page.text('states-table-head-1')).toBe('State 2');
    expect(page.checked('states-table-shown-1-part-2')).toBe(true);
    expect(page.find('states-table-clear-1-part-2')).toBeUndefined();

    page.check('states-table-shown-1-part-2', false);
    await page.stored(2);
    expect(page.commits[1]).toBe('Ellipse hidden in State 2');
    expect(page.ill().parts[1].hidden).toBeUndefined();
    expect(page.ill().states![0].overrides).toEqual([{ partId: 'part-2', hidden: true }]);
    await page.until(() => page.find('states-table-clear-1-part-2') !== undefined, 'the button that makes it as in the first state');
    expect(page.checked('states-table-shown-1-part-2')).toBe(false);
    expect(page.checked('states-table-shown-0-part-2')).toBe(true);

    page.press('states-table-clear-1-part-2');
    await page.stored(3);
    expect(page.commits[2]).toBe('Ellipse as in State 1');
    expect(page.ill().states![0].overrides).toEqual([]);

    // the first column is the drawing itself
    await page.until(() => page.checked('states-table-shown-1-part-2') === true, 'shown again');
    page.check('states-table-shown-0-part-2', false);
    await page.stored(4);
    expect(page.commits[3]).toBe('Ellipse hidden in State 1');
    expect(page.ill().parts[1].hidden).toBe(true);

    page.press('states-table-close');
    await page.until(() => page.find('states-table') === undefined, 'the table closed');
  });
});
