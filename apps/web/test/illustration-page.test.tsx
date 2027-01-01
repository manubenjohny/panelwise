/**
 * The drawing page of an illustration: its helpers on their own, the page used as a person would use it
 * (tools, the mouse on the sheet, the keyboard, the side panel), and its place in the figure page.
 *
 * The page is mounted with `react-dom/client` on a stand-in page (`stand-in-page.ts`). At 100% a millimeter
 * of the drawing is 96 / 25.4 pixels and the sheet starts at the corner of the window, so a point of the
 * drawing is easy to press. Every structure here is made up.
 */
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setBrowserOnline } from '../src/store/onlineFetch';
import {
  type ArrowPart,
  outlineOf,
  isSmoothPoint,
  type TimelinePart,
  createTraceSet,
  designedProtocol,
  timelineStart,
  statesOf,
  groupParts,
  lockParts,
  STARTER_SOURCE,
  STARTER_SET,
  addDrawnPart,
  addIllustration,
  addMolecule,
  attachPart,
  changeDrawnPart,
  changeIllustration,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  figurePanelContentRect,
  findIllustration,
  addState,
  editInState,
  partToPage,
  proteinBand,
  sitInMembrane,
  unsavableDrawing,
  withProteinKind,
  moleculeStructure,
  partAt,
  partBox,
  partInkBox,
  partPageBox,
  ptmSiteText,
  readMoleculeFile,
  type DomainMapPart,
  type Illustration,
  type IonPart,
  type OrganellePart,
  type ProteinPart,
  type ShapePart,
  READY_SHAPES,
  FIGURE_FONTS,
  type LabelPart,
  type PtmPart,
  PROTEIN_DEFAULTS,
  BARREL_COLORS,
  type StrandPart,
  type IllustrationPart,
  type LayoutSpec,
  type MembranePart,
  type MoleculePart,
  type PartTool,
  type SceneDocument,
  type SigCurveWorkspace,
  type TopologyPart,
  layoutTopology,
  topologyLinkHandle,
  topologyLinkSize,
  topologyNumbers,
  topologyPatch,
  topologyTextBoxes,
  addPtm,
  addTopologyDomain,
  addTopologyMarker,
  domainMapTextBoxes,
} from '@sigcurve/stat-core';
import { FigureComposer } from '../src/components/FigureComposer';
import { IllustrationFields } from '../src/components/figure/IllustrationFields';
import { memoryLibraryFolder, type LibraryFolder } from '../src/store/illustrationLibrary';
import { IllustrationPage } from '../src/components/figure/IllustrationPage';
import {
  bendKnob,
  bendOfPart,
  fitPageToParts,
  fittedOnPage,
  fitZoom,
  groupHandlePoint,
  partsPageBox,
  withBend,
  withGroupScale,
  freePlaceNear,
  canFlip,
  handlePoint,
  inkBox,
  kindName,
  leaderEnd,
  MM_TO_PX,
  moveParts,
  centeredOnPage,
  partsInArea,
  selectableParts,
  panelGrownForDrawing,
  pointsOnPage,
  residueListText,
  resizeFromHandle,
  resizeHandles,
  sheetLayers,
  snapForPart,
  turnedPlace,
  withDrop,
  withLabelPointed,
  withPointAdded,
  withPointRemoved,
  withResize,
  zoomStep,
  type Point2,
  alignUnits,
  distributeUnits,
  freeParts,
  unitCount,
  connectorEnds,
} from '../src/store/illustrationPage';
import { heldParts, holdParts } from '../src/store/drawingClipboard';
import { heldStraight, placeForPoint, pointsEditable, shownOutline } from '../src/store/drawingOutline';
import { rulerSteps } from '../src/components/figure/illustration/IllustrationSheet';
import { illustrationPanelSize } from '../src/store/moleculePanel';
import { ProjectUiProvider } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';
import { SMALL_PDB } from './made-up-molecules';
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
/** A project with one figure and one panel that shows an empty drawing of 80 × 60 mm. */
function project(page = { widthMm: 80, heightMm: 60 }): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: ID, name: 'Drawing', ...page });
  const size = illustrationPanelSize(layout, page);
  return { ...ws, layouts: [{ ...layout, panels: [{ id: 'pan', plotId: '', xMm: 10, yMm: 10, ...size, content: { kind: 'illustration', illustrationId: ID } }] }] };
}
/** The project with one more part, made by a tool at a place. */
function put(ws: SigCurveWorkspace, tool: PartTool, at: Point2, to?: Point2): SigCurveWorkspace {
  return addDrawnPart(ws, ID, defaultPart(tool, at, to)).workspace;
}
const drawingOf = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, ID)!;
const part = (ws: SigCurveWorkspace, id: string): IllustrationPart => drawingOf(ws).parts.find((p) => p.id === id)!;
const places = (ws: SigCurveWorkspace): [number, number][] => drawingOf(ws).parts.map((p) => [p.place.xMm, p.place.yMm]);
const close = (a: readonly number[], b: readonly number[], digits = 2): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], digits));

// ---- the helpers ---------------------------------------------------------------------------------------

describe('drawing page: handles', () => {
  it('gives a box eight handles, a part that keeps its shape four, a flat line one at each end, and text and a line of two points none', () => {
    const ws = (['rect', 'ellipse', 'cell', 'vesicle', 'ions', 'ion', 'marker', 'label', 'line', 'arrow', 'membrane'] as PartTool[]).reduce((w, tool) => put(w, tool, [40, 30]), project());
    const count = Object.fromEntries(drawingOf(ws).parts.map((p) => [p.name, resizeHandles(p).length]));
    expect(count).toEqual({ Rectangle: 8, Ellipse: 8, Cell: 8, Vesicle: 8, Ions: 8, Ion: 4, Marker: 4, Label: 0, Line: 0, Arrow: 0, Membrane: 2 });
    expect(drawingOf(ws).parts.map(kindName)).toEqual(['Rectangle', 'Ellipse', 'Cell', 'Vesicle', 'Ions', 'Ion', 'Marker', 'Label', 'Line', 'Arrow', 'Membrane']);
  });

  it('keeps the side across from a handle where it is, also for a part that is turned', () => {
    let ws = put(project(), 'rect', [20, 20]);
    ws = changeDrawnPart(ws, ID, 'part-1', { place: { xMm: 20, yMm: 20, turnDeg: 90 } });
    const before = part(ws, 'part-1');
    // turned a quarter, the right side of the box looks down the page
    close(handlePoint(before, 'e'), [20, 28]);
    const asked = resizeFromHandle(before, 'e', [20, 40]);
    expect(asked.sx).toBeCloseTo(1.75, 6);
    expect(asked.sy).toBe(1);
    const after = part(withResize(ws, ID, 'part-1', 'e', [20, 40]), 'part-1');
    expect(after.type === 'shape' && after.params.shape === 'rect' && [after.params.widthMm, after.params.heightMm]).toEqual([28, 10]);
    close(handlePoint(after, 'w'), handlePoint(before, 'w'));
    close(handlePoint(after, 'e'), [20, 40]);
  });

  it('stops at a smallest size and does not turn a part inside out', () => {
    const ws = put(project(), 'rect', [20, 20]);
    const asked = resizeFromHandle(part(ws, 'part-1'), 'se', [0, 0]);
    expect(asked.sx).toBeGreaterThan(0);
    expect(asked.sy).toBeGreaterThan(0);
    // the corner at the upper left stays
    close(asked.corners[0], [12, 15]);
  });

  it('makes an ion larger as a whole, and gives a cloud of ions a wider area with ions of the same size', () => {
    let ws = put(put(project(), 'ion', [20, 20]), 'ions', [50, 30]);
    const ion = resizeFromHandle(part(ws, 'part-1'), 'se', [25, 22]);
    expect(ion.sx).toBe(ion.sy);
    ws = withResize(ws, ID, 'part-2', 'e', [64, 30]);
    const cloud = part(ws, 'part-2');
    expect(cloud.type === 'ion' && cloud.params).toMatchObject({ radiusMm: 0.6, count: 12, spreadMm: [21, 10] });
    // the left side stayed at 43
    expect(partPageBox(cloud).x0).toBeCloseTo(43, 3);
  });

  it('turns a part by the angle the handle was dragged through, in steps of 15 degrees with Shift', () => {
    const ws = put(project(), 'rect', [20, 20]);
    const rect = part(ws, 'part-1');
    expect(turnedPlace(rect, [20, 10], [30, 20]).turnDeg).toBe(90);
    expect(turnedPlace(rect, [20, 10], [29, 12], true).turnDeg).toBe(45);
    // back where it began: no turn is written at all
    expect('turnDeg' in turnedPlace(rect, [20, 10], [20, 5])).toBe(false);
  });
});

describe('drawing page: moving, points and the page', () => {
  it('moves a part and what rides on it once, and an arrow between two parts with them', () => {
    let ws = put(put(put(project(), 'rect', [20, 20]), 'ion', [50, 50]), 'rect', [60, 20]);
    ws = attachPart(ws, ID, 'part-2', { hostId: 'part-1', anchor: { kind: 'box', x: 0.5, y: 0.5 } }, { onto: true });
    ws = put(ws, 'arrow', [30, 20], [50, 20]);
    ws = attachPart(ws, ID, 'part-4', { hostId: 'part-1', anchor: { kind: 'path', at: 0 } }, { onto: true });
    ws = attachPart(ws, ID, 'part-4', { hostId: 'part-3', anchor: { kind: 'path', at: 0 } }, { onto: true, end: true });
    const before = places(ws);
    const points = pointsOnPage(part(ws, 'part-4'))!;
    const moved = moveParts(ws, ID, ['part-1', 'part-2', 'part-3', 'part-4'], 5, -3);
    places(moved).forEach((p, i) => close(p, [before[i][0] + 5, before[i][1] - 3]));
    pointsOnPage(part(moved, 'part-4'))!.forEach((p, i) => close(p, [points[i][0] + 5, points[i][1] - 3]));
    // the ion alone: it stays attached, at its new distance
    const alone = moveParts(ws, ID, ['part-2'], 2, 0);
    expect(part(alone, 'part-2').attach).toMatchObject({ to: 'part-1', offsetMm: [2, 0] });
    expect(moveParts(ws, ID, ['part-1'], 0, 0)).toBe(ws);
  });

  it('adds a point to a line between its neighbors, and takes one away while two stay', () => {
    const ws = put(project(), 'line', [10, 10], [30, 10]);
    const added = withPointAdded(ws, ID, 'part-1', [21, 13])!;
    expect(added.index).toBe(1);
    const three = pointsOnPage(part(added.workspace, 'part-1'))!;
    expect(three).toHaveLength(3);
    close(three[0], [10, 10]);
    close(three[1], [21, 10], 0);
    close(three[2], [30, 10]);
    const two = withPointRemoved(added.workspace, ID, 'part-1', 1);
    expect(pointsOnPage(part(two, 'part-1'))).toHaveLength(2);
    expect(withPointRemoved(two, ID, 'part-1', 0)).toBe(two);
    expect(withPointAdded(put(ws, 'rect', [40, 40]), ID, 'part-2', [40, 40])).toBeNull();
  });

  it('fits the page to the parts with a margin and moves nothing against anything else', () => {
    let ws = put(put(project(), 'rect', [20, 20]), 'ion', [50, 40]);
    ws = changeDrawnPart(ws, ID, 'part-2', { params: { label: 'Ca²⁺' } });
    const box = inkBox(drawingOf(ws))!;
    expect([box.x0, box.y0]).toEqual([12, 15]);
    // the name of the ion counts: it is drawn to its right
    expect(box.x1).toBeGreaterThan(51);
    const fitted = fitPageToParts(ws, ID);
    const d = drawingOf(fitted);
    const round = (v: number): number => Math.round(v * 1000) / 1000;
    expect([d.widthMm, d.heightMm]).toEqual([round(box.x1 - box.x0 + 2), round(box.y1 - box.y0 + 2)]);
    expect(d.heightMm).toBeGreaterThanOrEqual(28);
    expect(places(fitted)).toEqual([[9, 6], [39, 26]]);
    expect(fitPageToParts(fitted, ID)).toBe(fitted);
    expect(fitPageToParts(project(), ID)).toEqual(project());
  });

  it('points a label at a part, or lets its leader end free on the page', () => {
    const ws = put(put(project(), 'rect', [20, 20]), 'label', [50, 15]);
    const free = withLabelPointed(ws, ID, 'part-2', [60, 30]);
    expect(free.target).toBeNull();
    expect(part(free.workspace, 'part-2')).toMatchObject({ params: { leader: true, leaderTo: [10, 15] } });
    close(leaderEnd(part(free.workspace, 'part-2'))!, [60, 30]);
    const onto = withLabelPointed(ws, ID, 'part-2', [20, 20]);
    expect(onto.target?.hostId).toBe('part-1');
    expect(part(onto.workspace, 'part-2')).toMatchObject({ attach: { to: 'part-1' }, params: { leader: true } });
    close(leaderEnd(part(onto.workspace, 'part-2'))!, [20, 20]);
    expect(leaderEnd(part(ws, 'part-2'))).toBeNull();
  });

  it('drops an ion onto what is under it, and sits a shape down in a membrane only', () => {
    let ws = put(put(put(project(), 'membrane', [40, 30]), 'ion', [20, 10]), 'rect', [20, 50]);
    const d = drawingOf(ws);
    const target = snapForPart(ws, d, part(ws, 'part-2'), [40, 29])!;
    expect(target).toMatchObject({ hostId: 'part-1', what: 'the membrane Membrane' });
    ws = withDrop(ws, ID, 'part-2', target, [20, 19]);
    expect(part(ws, 'part-2')).toMatchObject({ attach: { to: 'part-1', offsetMm: [0, 0] } });
    close([part(ws, 'part-2').place.xMm, part(ws, 'part-2').place.yMm], [40, 30]);
    // a shape looks through the ion that lies on the membrane, and takes the membrane
    const forShape = snapForPart(ws, drawingOf(ws), part(ws, 'part-3'), [40, 30])!;
    expect(forShape.hostId).toBe('part-1');
    const sat = withDrop(ws, ID, 'part-3', forShape, [20, -20]);
    expect(part(sat, 'part-3').attach).toMatchObject({ to: 'part-1', anchor: { kind: 'path' }, turnDeg: 0 });
    // away from every membrane there is nothing for it, though the other rectangle would hold an ion
    const other = put(sat, 'rect', [65, 50]);
    expect(snapForPart(other, drawingOf(other), part(other, 'part-3'), [65, 50])).toBeNull();
    expect(snapForPart(other, drawingOf(other), part(other, 'part-2'), [65, 50])?.hostId).toBe('part-4');
  });

  it('grows a panel for a drawing that outgrew it, never makes one smaller, and leaves a layout grid alone', () => {
    const layout = project().layouts[0];
    expect(panelGrownForDrawing(layout, 'pan', { widthMm: 80, heightMm: 60 })).toBe(layout);
    expect(panelGrownForDrawing(layout, 'pan', { widthMm: 30, heightMm: 20 })).toBe(layout);
    const grown = panelGrownForDrawing(layout, 'pan', { widthMm: 120, heightMm: 60 });
    const panel = grown.panels[0];
    expect({ widthMm: panel.widthMm, heightMm: panel.heightMm }).toEqual({ widthMm: illustrationPanelSize(layout, { widthMm: 120, heightMm: 60 }).widthMm, heightMm: layout.panels[0].heightMm });
    expect(figurePanelContentRect(grown, panel).w).toBeGreaterThanOrEqual(120);
    // a page that became taller than the figure: the figure grows with the panel
    const tall = panelGrownForDrawing(layout, 'pan', { widthMm: 80, heightMm: 150 });
    expect(tall.heightMm).toBeGreaterThan(layout.heightMm);
    const grid = { ...layout, template: { id: 'grid', name: 'Grid', rows: 1, cols: 1, cells: [] } } as unknown as LayoutSpec;
    expect(panelGrownForDrawing(grid, 'pan', { widthMm: 120, heightMm: 60 })).toBe(grid);
  });

  it('steps the zoom, fits a page into a room, and writes residues as they are typed', () => {
    expect([zoomStep(1, 1), zoomStep(1, -1), zoomStep(8, 1), zoomStep(0.25, -1), zoomStep(1.2, 1)]).toEqual([1.5, 0.75, 8, 0.25, 1.5]);
    expect(fitZoom({ widthMm: 80, heightMm: 60 }, { width: 640, height: 480 })).toBeCloseTo(1.76, 2);
    expect(fitZoom({ widthMm: 80, heightMm: 60 }, { width: 0, height: 0 })).toBe(1);
    expect(MM_TO_PX).toBeCloseTo(3.7795, 4);
    expect(residueListText([{ chainId: 'A', number: 12 }, { chainId: 'A', number: 13 }, { chainId: 'A', number: 14 }, { chainId: 'A', number: 40 }, { chainId: 'B', number: 41 }])).toBe('A 12-14, A 40, B 41');
  });

  it('draws the picture of a molecule as a layer of its own, and everything between two pictures as one', () => {
    const picture = (id: string) => ({ kind: 'vector', id, x: 1, y: 2, width: 10, height: 8, drawing: { viewBox: { x: 0, y: 0, width: 10, height: 8 } }, dataAttr: { partId: id } });
    const line = { kind: 'line', x1: 0, y1: 0, x2: 1, y2: 1 };
    const doc = { widthMm: 80, heightMm: 60, layers: [{ id: 'data-points', nodes: [line, line, picture('a'), line, picture('b')] }, { id: 'annotations', nodes: [line] }, { id: 'empty', nodes: [] }] } as unknown as SceneDocument;
    expect(sheetLayers(doc).map((l) => (l.kind === 'picture' ? `picture ${l.partId}` : `${l.key} ${l.nodes.length}`))).toEqual(['data-points-0 2', 'picture a', 'data-points-1 1', 'picture b', 'annotations-0 1']);
  });
});

// ---- the page, mounted ---------------------------------------------------------------------------------

let root: Root | null = null;
afterEach(async () => {
  setBrowserOnline(false);
  if (root) {
    flushSync(() => root!.unmount());
    // what React still has to tidy up needs the page
    await new Promise((done) => setTimeout(done, 20));
  }
  root = null;
  vi.unstubAllGlobals();
});
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

interface Opened extends StandInPage {
  ws: () => SigCurveWorkspace;
  ill: () => Illustration;
  part: (id: string) => IllustrationPart;
  /** The names of the steps that were stored, in order. */
  commits: string[];
  notes: string[];
  backs: () => number;
  /** Steps that can be undone now. */
  steps: () => number;
  /** A point of the drawing, as the mouse says it at 100%. */
  down: (x: number, y: number, more?: Record<string, unknown>) => void;
  move: (x: number, y: number, more?: Record<string, unknown>) => void;
  up: (x: number, y: number, more?: Record<string, unknown>) => void;
  click: (x: number, y: number, more?: Record<string, unknown>) => void;
  double: (x: number, y: number) => void;
  /** Presses on a handle of the selected part. */
  grab: (testId: string, x: number, y: number, more?: Record<string, unknown>) => void;
  key: (key: string, more?: Record<string, unknown>) => { prevented: boolean };
  /** Types into a field and leaves it. */
  type: (testId: string, text: string) => void;
  tool: (id: string) => Promise<void>;
  /** The parts that are selected, by the boxes drawn around them. */
  chosen: () => string[];
  selected: (...ids: string[]) => Promise<void>;
  pressed: (testId: string) => string | null;
}

/** Opens the drawing page on a project, at 100%. A change goes into a history of its own, as the program keeps one. */
async function open(start: SigCurveWorkspace, more: { libraryFolder?: LibraryFolder } = {}): Promise<Opened> {
  const page = installStandInPage();
  const state = { ws: start, past: [] as SigCurveWorkspace[], future: [] as SigCurveWorkspace[] };
  const commits: string[] = [];
  const notes: string[] = [];
  let backs = 0;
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
        onBack: () => void backs++,
        notify: (m) => void notes.push(m),
        ...more,
      }),
    );
  draw();
  const mouse = (x: number, y: number, more: Record<string, unknown> = {}) => ({ clientX: x * MM_TO_PX, clientY: y * MM_TO_PX, button: 0, pointerId: 1, ...more });
  const chosen = (): string[] => page.findAll('drawing-selected-').map((n) => n.getAttribute('data-testid')!.slice('drawing-selected-'.length));
  const opened: Opened = {
    ...page,
    ws: () => state.ws,
    ill: () => drawingOf(state.ws),
    part: (id) => part(state.ws, id),
    commits,
    notes,
    backs: () => backs,
    steps: () => state.past.length,
    down: (x, y, more) => page.fire('drawing-canvas', 'onPointerDown', mouse(x, y, more)),
    move: (x, y, more) => page.fire('drawing-canvas', 'onPointerMove', mouse(x, y, more)),
    up: (x, y, more) => page.fire('drawing-canvas', 'onPointerUp', mouse(x, y, more)),
    click: (x, y, more) => {
      page.fire('drawing-canvas', 'onPointerDown', mouse(x, y, more));
      page.fire('drawing-canvas', 'onPointerUp', mouse(x, y, more));
    },
    double: (x, y) => page.fire('drawing-canvas', 'onDoubleClick', mouse(x, y)),
    grab: (testId, x, y, more) => page.fire(testId, 'onPointerDown', mouse(x, y, more)),
    key: (key, more = {}) => {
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
        ...more,
      });
      return told;
    },
    type: (testId, text) => {
      page.fire(testId, 'onChange', { target: { value: text } });
      page.fire(testId, 'onBlur');
    },
    tool: async (id) => {
      page.fire(`drawing-tool-${id}`, 'onClick');
      await page.until(() => page.find(`drawing-tool-${id}`)?.getAttribute('aria-pressed') === 'true', `the tool ${id}`);
    },
    chosen,
    selected: async (...ids) => {
      await page.until(() => chosen().join() === ids.join(), `the selection ${ids.join()} (it is ${chosen().join()})`);
    },
    pressed: (testId) => page.find(testId)?.getAttribute('aria-pressed') ?? null,
  };
  await page.until(() => page.find('drawing-page'), 'the drawing page');
  page.fire('drawing-zoom-100', 'onClick');
  await page.until(() => page.text('drawing-zoom-value') === '100%', 'the zoom of 100%');
  return opened;
}

describe('the drawing page: tools', () => {
  it('shows an empty drawing with its name, its page and a hint, and has every tool', async () => {
    const page = await open(project());
    expect(page.find('drawing-page')!.getAttribute('aria-label')).toBe('Drawing: Drawing');
    expect(page.text('drawing-empty-hint')).toBe('Pick a tool on the left, then click on the page. For a ready scene, open the library, the last tool');
    expect(page.find('drawing-name')!.value).toBe('Drawing');
    expect([page.find('drawing-page-width')!.value, page.find('drawing-page-height')!.value]).toEqual(['80.000', '60.000']);
    expect(page.text('drawing-back')).toBe('Back to figure');
    const tools = page.findAll('drawing-tool-').map((n) => [n.getAttribute('data-testid')!.slice('drawing-tool-'.length), n.getAttribute('title')]);
    expect(tools).toEqual([
      ['select', 'Select and move'],
      ['area', 'Select an area: drag a box around several parts. It can begin on top of a part, such as a cell'],
      ['rect', 'Rectangle: click for the usual size, or drag it out to a size (with Shift: a square)'],
      ['ellipse', 'Ellipse: click for the usual size, or drag it out to a size (with Shift: a circle)'],
      ['shape', 'More shapes: triangles, polygons, parts of a circle, block arrows, stars, callouts, flow-chart shapes, signs, brackets, and shapes that come with a gradient'],
      ['line', 'Line'],
      ['curve', 'Curve: click point after point, and the curve runs smooth through them. Double-click or Enter ends it; a click on the first point closes it'],
      ['freeform', 'Freeform shape: click corner after corner. A click on the first corner closes the shape; double-click or Enter ends it as a line'],
      ['scribble', 'Freehand: hold the mouse down and draw. End where you began to close the shape'],
      ['arrow', 'Arrow'],
      ['reaction', 'Reaction arrow: an equilibrium of two half arrows. Its settings turn it into a reversible, a half or a double-headed arrow'],
      ['inhibit', 'Blocking line'],
      ['connector', 'Connector: an arrow from one part to another that finds its way around what lies between, and stays on both'],
      ['label', 'Label'],
      ['ion', 'Ion'],
      ['ions', 'Ions, many at once'],
      ['marker', 'Marker'],
      ['membrane', 'Membrane'],
      ['cell', 'Cell'],
      ['vesicle', 'Vesicle'],
      ['strand', 'DNA, RNA or a filament along a line: drag from its start to its end'],
      ['organelle', 'Organelle: a nucleus, a mitochondrion, ER or a Golgi'],
      ['topology', 'Topology of a membrane protein: helices, loops and tails, no structure needed'],
      ['domains', 'Domain map: a protein as a bar with its domains, no structure needed'],
      ['timeline', 'Timeline: the course of an experiment or a protocol, in rows over an axis of time'],
      ['protein', 'Protein shape: receptors, ion channels, a transporter, a pump, kinases, a phosphatase, ubiquitin ligases, a proteasome, an antibody, a nanobody, a fluorescent protein and more'],
      ['ptm', 'Modification: click the protein, shape or molecule that carries it. A phosphate, ubiquitin, a lipid anchor, a glycan'],
      ['molecule', 'Molecule from a structure file…'],
      ['artwork', 'Art from an SVG file…'],
      ['library', 'Library: ready scenes and items of the starter set, your own saved items, and saving the selected parts'],
    ]);
    expect(page.pressed('drawing-tool-select')).toBe('true');
    expect(page.pressed('drawing-snap')).toBe('true');
    expect(page.pressed('drawing-look-flat')).toBe('true');
    expect(page.text('drawing-parts')).toContain('No parts yet.');
    expect([page.find('drawing-undo')!.hasAttribute('disabled'), page.find('drawing-redo')!.hasAttribute('disabled')]).toEqual([true, true]);
    // the sheet is the page at 96 pixels to the inch
    const sheet = page.find('drawing-sheet')!.style as { width?: number; height?: number };
    expect(sheet.width).toBe(`${80 * MM_TO_PX}px`);
    page.fire('drawing-zoom-in', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '150%');
    page.fire('drawing-zoom-fit', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '176%');
    page.fire('drawing-back', 'onClick');
    expect(page.backs()).toBe(1);
  });

  it('adds a part of each kind with its tool by one click: one step each, the new part selected, the tool put back', async () => {
    const page = await open(project());
    const kinds: [PartTool, string, Record<string, unknown>][] = [
      ['rect', 'Rectangle', { type: 'shape', params: { shape: 'rect', widthMm: 16, heightMm: 10 } }],
      ['ellipse', 'Ellipse', { type: 'shape', params: { shape: 'ellipse' } }],
      ['line', 'Line', { type: 'shape', params: { shape: 'line' } }],
      ['arrow', 'Arrow', { type: 'arrow', params: { head: 'arrow' } }],
      ['inhibit', 'Blocking line', { type: 'arrow', params: { head: 'bar' } }],
      ['connector', 'Connector', { type: 'arrow', params: { head: 'arrow', route: 'elbow' } }],
      ['label', 'Label', { type: 'label', params: { text: 'Label' } }],
      ['ion', 'Ion', { type: 'ion', params: { radiusMm: 1 } }],
      ['ions', 'Ions', { type: 'ion', params: { count: 12, spreadMm: [14, 10], seed: 1 } }],
      ['marker', 'Marker', { type: 'marker', params: { mark: 'dot' } }],
      ['membrane', 'Membrane', { type: 'membrane', params: { form: 'sheet' } }],
      ['cell', 'Cell', { type: 'membrane', params: { form: 'cell' } }],
      ['vesicle', 'Vesicle', { type: 'membrane', params: { form: 'vesicle' } }],
      ['topology', 'Topology', { type: 'topology', params: { start: 'inside' } }],
      ['domains', 'Domain map', { type: 'domains', params: { first: 1, last: 600 } }],
      ['strand', 'DNA', { type: 'strand', params: { kind: 'dna', widthMm: 3 } }],
      ['organelle', 'Nucleus', { type: 'organelle', params: { kind: 'nucleus' } }],
      // the shape that is chosen in the gallery to begin with
      ['shape', 'Triangle', { type: 'shape', params: { shape: 'line', closed: true } }],
    ];
    for (const [i, [tool, name, like]] of kinds.entries()) {
      const id = `part-${i + 1}`;
      await page.tool(tool);
      expect(page.find('drawing-canvas')!.getAttribute('data-tool')).toBe(tool);
      page.click(40, 30);
      expect(page.ill().parts).toHaveLength(i + 1);
      expect(page.part(id)).toMatchObject({ id, name, place: { xMm: 40, yMm: 30 }, ...like });
      await page.selected(id);
      await page.until(() => page.pressed('drawing-tool-select') === 'true', 'the tool put back');
      // a triangle is a closed line with a fill
      expect(page.text('drawing-part-fields')).toContain(name === 'Triangle' ? 'Shape' : name);
    }
    expect(page.commits).toHaveLength(kinds.length);
    expect(page.commits.slice(0, 2).concat(page.commits.slice(3, 6), page.commits.slice(7, 9))).toEqual(['Added a rectangle', 'Added an ellipse', 'Added an arrow', 'Added a blocking line', 'Added a connector', 'Added an ion', 'Added ions']);
    expect(page.find('drawing-empty-hint')).toBeUndefined();
    // the list has them from front to back
    const listed = page.findAll('drawing-part-part-').map((n) => n.textContent);
    expect(listed.slice(0, 3).map((t, i) => t.startsWith(['Triangle', 'Nucleus', 'DNA'][i]))).toEqual([true, true, true]);
    expect(listed.slice(1, 3)).toEqual(['Nucleus', 'DNA']);
    expect(listed.slice(3, 6)).toEqual(['Domain map', 'Topology', 'Vesicle']);
    expect(page.commits.slice(-4)).toEqual(['Added a domain map', 'Added DNA', 'Added a nucleus', 'Added a triangle']);
  });

  it('puts the cursor into the text of a new label, with the text selected', async () => {
    const page = await open(project());
    await page.tool('label');
    page.click(30, 20);
    await page.until(() => (page.find('drawing-label-text')?.focused as number | undefined) === 1, 'the cursor in the text field');
    expect(page.find('drawing-label-text')!.textSelected).toBe(1);
    expect(page.find('drawing-label-text')!.value).toBe('Label');
    // a double-click on a label does the same
    page.double(30, 20);
    await page.until(() => (page.find('drawing-label-text')?.focused as number | undefined) === 2, 'the cursor again');
  });

  it('writes a label in a font of its own, or in that of the figure again', async () => {
    const page = await open(project());
    await page.tool('label');
    page.click(30, 20);
    await page.until(() => page.find('drawing-label-font'), 'the font of the label');
    const label = () => page.ill().parts.find((p) => p.type === 'label') as LabelPart;
    expect(label().params.fontFamily).toBeUndefined();
    expect(optionsOf(page, 'drawing-label-font')).toEqual(['As the figure', 'Arial', 'Times New Roman', 'Courier New']);
    const courier = FIGURE_FONTS[2].id;
    page.fire('drawing-label-font', 'onChange', { target: { value: courier } });
    await page.until(() => label().params.fontFamily === courier, 'the label in Courier');
    expect(page.commits.at(-1)).toBe('Font of Label changed');
    page.fire('drawing-label-font', 'onChange', { target: { value: '' } });
    await page.until(() => label().params.fontFamily === undefined, 'the label in the font of the figure');
    expect('fontFamily' in label().params).toBe(false);
    expect(page.commits.at(-1)).toBe('Label in the font of the figure');
  });

  it('draws an arrow from where the mouse went down to where it was let go', async () => {
    const page = await open(project());
    await page.tool('arrow');
    page.down(10, 10);
    page.move(20, 15);
    page.move(30, 20);
    expect(page.ill().parts).toHaveLength(0);
    page.up(30, 20);
    expect(page.commits).toEqual(['Added an arrow']);
    const arrow = page.part('part-1');
    expect(arrow).toMatchObject({ type: 'arrow', place: { xMm: 20, yMm: 15 }, params: { head: 'arrow' } });
    const [from, to] = pointsOnPage(arrow)!;
    close(from, [10, 10]);
    close(to, [30, 20]);
    await page.selected('part-1');
    // both ends have a handle
    expect(page.findAll('drawing-point-')).toHaveLength(2);
    // a rectangle is drawn out too: from the corner where the mouse went down to the one where it was let go
    await page.tool('rect');
    page.down(50, 40);
    page.move(60, 50);
    page.up(64, 52);
    expect(page.part('part-2')).toMatchObject({ place: { xMm: 57, yMm: 46 }, params: { shape: 'rect', widthMm: 14, heightMm: 12 } });
    // Esc leaves a tool without adding anything
    await page.tool('ellipse');
    expect(page.key('Escape').prevented).toBe(true);
    await page.until(() => page.pressed('drawing-tool-select') === 'true');
    expect(page.ill().parts).toHaveLength(2);
  });
});

describe('the drawing page: drawing by a drag', () => {
  it('draws a sheet of membrane and a curve from where the mouse went down to where it was let go', async () => {
    const page = await open(project());
    await page.tool('membrane');
    page.down(10, 30);
    page.move(40, 32);
    page.up(70, 34);
    expect(page.commits).toEqual(['Added a membrane']);
    const sheet = page.part('part-1');
    expect(sheet).toMatchObject({ type: 'membrane', place: { xMm: 40, yMm: 32 }, params: { form: 'sheet' } });
    const ends = pointsOnPage(sheet)!;
    expect(ends).toHaveLength(3);
    close(ends[0], [10, 30]);
    close(ends[2], [70, 34]);
    // a click alone still gives one of the usual length
    await page.tool('membrane');
    page.down(40, 50);
    page.up(40, 50);
    expect(pointsOnPage(page.part('part-2'))!.map((p) => p[0])).toEqual([15, 40, 65]);
    await page.tool('curve');
    page.down(10, 10);
    page.move(30, 10);
    page.up(50, 10);
    const curve = pointsOnPage(page.part('part-3'))!;
    close(curve[0], [10, 10]);
    close(curve[2], [50, 10]);
    expect(page.steps()).toBe(3);
  });

  it('sits a shape down in a membrane that it lies on, wherever it was held', async () => {
    // a wide rectangle, held near its left end: the pointer never comes near the membrane
    let ws = put(put(project(), 'membrane', [40, 30]), 'rect', [40, 50]);
    ws = changeDrawnPart(ws, ID, 'part-2', { params: { widthMm: 10, heightMm: 30 } });
    const page = await open(ws);
    page.down(40, 63);
    page.move(40, 50);
    page.move(41, 44);
    await page.until(() => page.find('drawing-snap-hint'), 'the hint of the snap');
    expect(page.text('drawing-snap-hint')).toBe('Sit in the membrane Membrane');
    page.up(41, 44);
    expect(page.commits).toEqual(['Put Rectangle in the membrane Membrane']);
    const sat = page.part('part-2');
    expect(sat.attach).toMatchObject({ to: 'part-1', anchor: { kind: 'path' } });
    // its middle is on the membrane, and it stayed where it was along it
    close([sat.place.xMm, sat.place.yMm], [41, 30]);
    // far from the membrane it is only moved
    const far = await open(ws);
    far.down(40, 63);
    far.move(40, 60);
    far.up(40, 58);
    expect(far.part('part-2').attach).toBeUndefined();
    expect(far.commits).toEqual(['Moved Rectangle']);
  });
});

describe('the drawing page: several parts at once', () => {
  // three rectangles of 16 by 10 mm
  const off = (page: Opened, id: string): boolean => page.find(id)!.hasAttribute('disabled');
  const three = (): SigCurveWorkspace => put(put(put(project(), 'rect', [20, 15]), 'rect', [50, 15]), 'rect', [20, 45]);

  it('selects the parts that lie whole inside a box drawn on empty paper, and shows them while it is drawn', async () => {
    const page = await open(three());
    page.down(8, 5);
    page.move(40, 30);
    await page.until(() => page.find('drawing-area'), 'the box');
    expect(page.find('drawing-inside-part-1')).toBeTruthy();
    expect(page.find('drawing-inside-part-2')).toBeFalsy();
    expect(page.chosen()).toEqual([]);
    // the second one is reached by the box, but does not lie in it
    page.move(50, 30);
    page.up(50, 30);
    await page.selected('part-1');
    expect(page.find('drawing-area')).toBeFalsy();
    // from any corner to the one across, beginning beside the page
    page.down(70, 58);
    page.move(30, 20);
    page.up(-5, -5);
    await page.selected('part-1', 'part-2', 'part-3');
    expect(page.commits).toEqual([]);
    // what was selected is moved together, as one step
    page.down(20, 15);
    page.move(22, 16);
    page.up(25, 17);
    expect(page.commits).toEqual(['Moved 3 parts']);
    expect(places(page.ws())).toEqual([[25, 17], [55, 17], [25, 47]]);
  });

  it('adds to the selection with Shift, lets go with an empty box or a click, and Esc drops the box', async () => {
    const page = await open(three());
    page.click(20, 15);
    await page.selected('part-1');
    page.down(38, 5, { shiftKey: true });
    page.move(60, 20, { shiftKey: true });
    page.up(62, 30, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    // a Shift and a click on empty paper changes nothing
    page.click(70, 50, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    page.down(65, 35);
    page.move(70, 40);
    page.up(75, 55);
    await page.selected();
    page.down(8, 5);
    page.move(70, 55);
    await page.until(() => page.find('drawing-area'));
    page.key('Escape');
    await page.until(() => !page.find('drawing-area'));
    page.up(70, 55);
    expect(page.chosen()).toEqual([]);
  });

  it('moves several selected parts when the box around them is dragged between them; a click there lets go', async () => {
    const page = await open(three());
    page.fire('drawing-edit-all', 'onClick');
    await page.selected('part-1', 'part-2', 'part-3');
    // (50, 40) is empty paper inside the box around the three
    page.down(50, 40);
    page.move(52, 41);
    page.up(53, 42);
    expect(page.commits).toEqual(['Moved 3 parts']);
    expect(places(page.ws())).toEqual([[23, 17], [53, 17], [23, 47]]);
    await page.selected('part-1', 'part-2', 'part-3');
    page.click(50, 40);
    await page.selected();
    // with one part selected, beside it a box is drawn
    page.click(23, 17);
    await page.selected('part-1');
    page.down(40, 5);
    page.move(60, 20);
    page.up(64, 30);
    await page.selected('part-2');
  });

  it('takes a group as one, leaves out locked and hidden parts, and has a tool that begins on top of a part', async () => {
    let ws = three();
    ws = groupParts(ws, drawingOf(ws).id, ['part-1', 'part-2']).workspace;
    // a large rectangle behind everything, as a cell would be
    ws = put(ws, 'rect', [40, 30]);
    const id = drawingOf(ws).id;
    ws = changeDrawnPart(ws, id, 'part-4', { params: { widthMm: 78, heightMm: 58 } });
    ws = { ...ws, illustrations: [{ ...drawingOf(ws), parts: [drawingOf(ws).parts[3]!, ...drawingOf(ws).parts.slice(0, 3)] }] };
    const d = drawingOf(ws);
    const left = { x0: 5, y0: 3, x1: 35, y1: 58 };
    expect(partsInArea(d, left)).toEqual(['part-3']);
    expect(partsInArea(d, left, true)).toEqual(['part-1', 'part-3']);
    expect(partsInArea(d, { x0: 5, y0: 3, x1: 65, y1: 30 })).toEqual(['part-1', 'part-2']);
    const locked = lockParts(ws, id, ['part-4'], true);
    expect(partsInArea(drawingOf(locked), { x0: -9, y0: -9, x1: 99, y1: 99 })).toEqual(['part-1', 'part-2', 'part-3']);
    expect(selectableParts(drawingOf(locked))).toEqual(['part-1', 'part-2', 'part-3']);

    const page = await open(ws);
    // the large one is under the mouse everywhere: the tool draws the box all the same, and nothing is moved
    await page.tool('area');
    page.down(5, 3);
    page.move(50, 20);
    page.up(65, 30);
    await page.selected('part-1', 'part-2');
    expect(page.commits).toEqual([]);
    await page.until(() => page.pressed('drawing-tool-select') === 'true', 'the tool put back');
    // a click with the tool is a click on the part
    await page.tool('area');
    page.click(20, 45);
    await page.selected('part-3');
  });

  it('centers the whole drawing with nothing selected, or the selected parts together, and never the page', async () => {
    const page = await open(three());
    page.fire('drawing-center', 'onClick');
    // the box around the three was 12 to 58 and 10 to 50; the page is 80 by 60
    expect(places(page.ws())).toEqual([[25, 15], [55, 15], [25, 45]]);
    expect(page.commits).toEqual(['Centered the drawing on the page']);
    page.fire('drawing-center', 'onClick');
    expect(page.commits).toHaveLength(1);
    expect(page.notes.at(-1)).toBe('The drawing is in the middle of the page already');
    await page.until(() => page.steps() === 1);
    page.click(25, 15);
    await page.selected('part-1');
    page.click(55, 15, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    page.fire('drawing-center', 'onClick');
    expect(places(page.ws())).toEqual([[25, 30], [55, 30], [25, 45]]);
    expect(page.commits.at(-1)).toBe('Centered 2 parts on the page');
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([80, 60]);
  });

  it('centers the drawing with its locked parts, and with what its states hold of their own', () => {
    let ws = three();
    const id = drawingOf(ws).id;
    ws = lockParts(ws, id, ['part-3'], true);
    const made = addState(ws, id, 'Open');
    // in this state the first part stands somewhere else
    ws = editInState(made.workspace, id, made.stateId, (w) => moveParts(w, id, ['part-1'], 2, 0), { own: true });
    const own = (w: SigCurveWorkspace) => drawingOf(w).states!.find((s) => s.id === made.stateId)!.overrides.find((o) => o.partId === 'part-1')!.place;
    expect(own(ws)).toMatchObject({ xMm: 22, yMm: 15 });
    const centered = editInState(ws, id, undefined, (w) => centeredOnPage(w, id), { wholePage: true });
    expect(places(centered)).toEqual([[25, 15], [55, 15], [25, 45]]);
    expect(own(centered)).toMatchObject({ xMm: 27, yMm: 15 });
    // from the state itself: the drawing and the state move by the same
    const fromState = editInState(ws, id, made.stateId, (w) => centeredOnPage(w, id), { own: true, wholePage: true });
    expect(own(fromState)!.xMm - 22).toBeCloseTo(places(fromState)[1]![0]! - 50, 6);
    expect(drawingOf(fromState).states!.find((s) => s.id === made.stateId)!.overrides).toHaveLength(1);
    // in the middle already: the same project
    expect(centeredOnPage(centered, id)).toBe(centered);
    expect(centeredOnPage(project(), drawingOf(project()).id)).toMatchObject({ illustrations: [{ parts: [] }] });
  });

  it('has Select all, Group and Center in the menu of a right click', async () => {
    const page = await open(three());
    page.fire('drawing-canvas', 'onContextMenu', { clientX: 70 * MM_TO_PX, clientY: 55 * MM_TO_PX, button: 2, preventDefault: () => {} });
    await page.until(() => page.find('drawing-menu-all'), 'the menu');
    expect(off(page, 'drawing-menu-group')).toBe(true);
    page.fire('drawing-menu-all', 'onClick');
    await page.selected('part-1', 'part-2', 'part-3');
    // on empty paper between them: they stay selected
    page.fire('drawing-canvas', 'onContextMenu', { clientX: 50 * MM_TO_PX, clientY: 40 * MM_TO_PX, button: 2, preventDefault: () => {} });
    await page.until(() => page.find('drawing-menu-group') && !off(page, 'drawing-menu-group'), 'the menu of the parts');
    page.fire('drawing-menu-group', 'onClick');
    expect(page.commits).toEqual(['Grouped 3 parts']);
  });
});

describe('the drawing page: selecting and moving', () => {
  const two = (): SigCurveWorkspace => put(put(project(), 'rect', [20, 20]), 'rect', [50, 40]);

  it('selects the part under a click, adds and takes away with Shift, and lets go on a click beside everything', async () => {
    const page = await open(two());
    expect(page.chosen()).toEqual([]);
    page.click(20, 20);
    await page.selected('part-1');
    expect(page.find('drawing-x')!.value).toBe('20.000');
    expect(page.findAll('drawing-handle-').map((n) => n.getAttribute('data-testid')!.slice('drawing-handle-'.length)).sort()).toEqual(['e', 'n', 'ne', 'nw', 's', 'se', 'sw', 'turn', 'w']);
    page.click(50, 40, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    // two parts: no handles, and what two parts can do together
    expect(page.findAll('drawing-handle-')).toHaveLength(0);
    expect(page.text('drawing-several')).toContain('2 parts');
    page.click(20, 20, { shiftKey: true });
    await page.selected('part-2');
    page.click(70, 10);
    await page.selected();
    expect(page.commits).toEqual([]);
    // from the list of parts, too
    page.fire('drawing-part-part-1', 'onClick', { shiftKey: false });
    await page.selected('part-1');
    page.fire('drawing-part-part-2', 'onClick', { shiftKey: true });
    await page.selected('part-1', 'part-2');
    // a click on one of them leaves that one
    page.click(50, 40);
    await page.selected('part-2');
    // Ctrl+A takes all, Esc lets go
    page.key('a', { ctrlKey: true });
    await page.selected('part-1', 'part-2');
    page.key('Escape');
    await page.selected();
  });

  it('moves a part by a drag as one step: shown while the mouse is down, stored when it is let go', async () => {
    const page = await open(two());
    page.down(20, 20);
    page.move(25, 22);
    page.move(30, 26);
    // the page shows where it would be; the project has not changed
    await page.until(() => page.find('drawing-x')?.value === '30.000', 'the part shown at its new place');
    expect(page.find('drawing-y')!.value).toBe('26.000');
    expect(page.commits).toEqual([]);
    expect(page.part('part-1').place).toEqual({ xMm: 20, yMm: 20 });
    page.up(30, 26);
    expect(page.commits).toEqual(['Moved Rectangle']);
    expect(page.steps()).toBe(1);
    expect(page.part('part-1').place).toEqual({ xMm: 30, yMm: 26 });
    await page.until(() => !page.find('drawing-undo')!.hasAttribute('disabled'));
    // one undo takes the whole drag back
    page.fire('drawing-undo', 'onClick');
    expect(page.part('part-1').place).toEqual({ xMm: 20, yMm: 20 });
    expect(page.steps()).toBe(0);
    page.fire('drawing-redo', 'onClick');
    expect(page.part('part-1').place).toEqual({ xMm: 30, yMm: 26 });
    // a press that does not move is a click, not a move
    await page.until(() => page.find('drawing-x')?.value === '30.000');
    page.down(30, 26);
    page.move(30.2, 26.1);
    page.up(30.2, 26.1);
    expect(page.commits).toEqual(['Moved Rectangle']);
  });

  it('moves all selected parts together in one step, and by the arrow keys', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.selected('part-1');
    page.click(50, 40, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    page.down(50, 40);
    page.move(55, 45);
    page.up(60, 45);
    expect(page.commits).toEqual(['Moved 2 parts']);
    expect(places(page.ws())).toEqual([[30, 25], [60, 45]]);
    await page.until(() => page.steps() === 1 && page.chosen().length === 2);
    expect(page.key('ArrowRight').prevented).toBe(true);
    page.key('ArrowDown', { shiftKey: true });
    expect(places(page.ws())).toEqual([[30.1, 26], [60.1, 46]]);
    expect(page.commits).toHaveLength(3);
    // a key typed into a field belongs to the field
    expect(page.key('ArrowLeft', { target: { tagName: 'INPUT' } }).prevented).toBe(false);
    expect(page.key('Delete', { target: { tagName: 'INPUT' } }).prevented).toBe(false);
    expect(places(page.ws())).toEqual([[30.1, 26], [60.1, 46]]);
    // Ctrl+Z and Ctrl+Shift+Z are the program's undo and redo
    page.key('z', { ctrlKey: true });
    expect(places(page.ws())).toEqual([[30.1, 25], [60.1, 45]]);
    page.key('z', { ctrlKey: true, shiftKey: true });
    expect(places(page.ws())).toEqual([[30.1, 26], [60.1, 46]]);
    page.key('z', { ctrlKey: true });
    page.key('y', { ctrlKey: true });
    expect(places(page.ws())).toEqual([[30.1, 26], [60.1, 46]]);
  });

  it('resizes a rectangle by a handle: the corner across stays, one step', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.until(() => page.find('drawing-handle-se'));
    page.grab('drawing-handle-se', 28, 25);
    page.move(32, 28);
    page.move(36, 31);
    await page.until(() => page.find('drawing-width')?.value === '24.000', 'the rectangle shown at its new size');
    expect(page.commits).toEqual([]);
    page.up(36, 31);
    expect(page.commits).toEqual(['Resized Rectangle']);
    expect(page.part('part-1')).toMatchObject({ place: { xMm: 24, yMm: 23 }, params: { widthMm: 24, heightMm: 16 } });
    const box = partPageBox(page.part('part-1'));
    close([box.x0, box.y0, box.x1, box.y1], [12, 15, 36, 31]);
    // a side handle changes one of the two
    await page.until(() => page.find('drawing-width')?.value === '24.000' && page.steps() === 1);
    page.grab('drawing-handle-n', 24, 15);
    page.move(24, 12);
    page.up(24, 11);
    expect(page.part('part-1')).toMatchObject({ place: { xMm: 24, yMm: 21 }, params: { widthMm: 24, heightMm: 20 } });
    expect(page.commits).toHaveLength(2);
  });

  it('turns a part by its turn handle, in steps of 15 degrees with Shift, and by the Turn field', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.until(() => page.find('drawing-handle-turn'));
    page.grab('drawing-handle-turn', 20, 10);
    page.move(26, 12, { shiftKey: true });
    page.up(29, 12, { shiftKey: true });
    expect(page.commits).toEqual(['Turned Rectangle']);
    expect(page.part('part-1').place).toEqual({ xMm: 20, yMm: 20, turnDeg: 45 });
    await page.until(() => page.find('drawing-turn')?.value === '45');
    page.type('drawing-turn', '0');
    expect(page.part('part-1').place).toEqual({ xMm: 20, yMm: 20 });
    // an ion looks the same from every side: it has no turn handle
    page.fire('drawing-tool-ion', 'onClick');
    await page.until(() => page.pressed('drawing-tool-ion') === 'true');
    page.click(60, 15);
    await page.selected('part-3');
    expect(page.find('drawing-handle-turn')).toBeUndefined();
    expect(page.find('drawing-turn')).toBeUndefined();
    expect(page.findAll('drawing-handle-')).toHaveLength(4);
  });

  it('moves a point of a line by its handle, adds one by a double-click and takes one away with Alt', async () => {
    const page = await open(put(project(), 'line', [12, 20], [28, 20]));
    page.click(20, 20);
    await page.until(() => page.findAll('drawing-point-').length === 2, 'a handle on each point');
    expect(page.findAll('drawing-handle-').map((n) => n.getAttribute('data-testid'))).toEqual(['drawing-handle-turn']);
    page.grab('drawing-point-1', 28, 20);
    page.move(29, 26);
    page.up(30, 30);
    expect(page.commits).toEqual(['Changed Line']);
    let points = pointsOnPage(page.part('part-1'))!;
    close(points[0], [12, 20]);
    close(points[1], [30, 30]);
    await page.until(() => page.steps() === 1 && page.find('drawing-y')?.value === '25.000');
    // a double-click on the line: a point there, between the two
    page.double(21, 25);
    points = pointsOnPage(page.part('part-1'))!;
    expect(points).toHaveLength(3);
    close(points[1], [21, 25], 0);
    expect(page.commits[1]).toBe('Added a point to Line');
    // its points stay open for editing, with the new one chosen; without that, they are where they were
    await page.until(() => page.findAll('drawing-outline-point-').length === 3, 'the points shown for editing');
    page.key('Escape');
    await page.until(() => page.findAll('drawing-point-').length === 3, 'the handles of the line');
    // with Alt, a click on a point takes it away
    page.grab('drawing-point-1', points[1][0], points[1][1], { altKey: true });
    expect(pointsOnPage(page.part('part-1'))).toHaveLength(2);
    expect(page.commits[2]).toBe('Took a point out of Line');
    await page.until(() => page.findAll('drawing-point-').length === 2);
    page.grab('drawing-point-0', 12, 20, { altKey: true });
    expect(pointsOnPage(page.part('part-1'))).toHaveLength(2);
    expect(page.commits).toHaveLength(3);
  });
});

describe('the drawing page: what the selection can do', () => {
  const two = (): SigCurveWorkspace => put(put(project(), 'rect', [20, 20]), 'rect', [50, 40]);

  it('deletes, duplicates, orders and aligns', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.selected('part-1');
    expect(page.key('Delete').prevented).toBe(true);
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-2']);
    expect(page.commits).toEqual(['Deleted Rectangle']);
    await page.selected();
    // a second one, a little to the right and down, selected
    page.click(50, 40);
    await page.selected('part-2');
    page.fire('drawing-duplicate', 'onClick');
    expect(page.ill().parts.map((p) => [p.id, p.name, p.place.xMm, p.place.yMm])).toEqual([
      ['part-2', 'Rectangle', 50, 40],
      ['part-3', 'Rectangle copy', 53, 43],
    ]);
    await page.selected('part-3');
    page.key('d', { ctrlKey: true });
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-2', 'part-3', 'part-4']);
    await page.selected('part-4');
    // order: all the way back, one step forward, and by the keys
    page.fire('drawing-order-back', 'onClick');
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-4', 'part-2', 'part-3']);
    await page.until(() => page.findAll('drawing-part-part-')[2]?.getAttribute('data-testid') === 'drawing-part-part-4');
    page.fire('drawing-order-forward', 'onClick');
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-2', 'part-4', 'part-3']);
    page.key(']', { ctrlKey: true });
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-2', 'part-3', 'part-4']);
    page.key('[', { ctrlKey: true, shiftKey: true });
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-4', 'part-2', 'part-3']);
    // from the list: one step
    await page.until(() => page.findAll('drawing-part-part-')[2]?.getAttribute('data-testid') === 'drawing-part-part-4');
    page.fire('drawing-up-part-4', 'onClick');
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-2', 'part-4', 'part-3']);
    // align the left edges of two of them
    page.fire('drawing-part-part-2', 'onClick', {});
    await page.selected('part-2');
    page.fire('drawing-part-part-3', 'onClick', { shiftKey: true });
    await page.selected('part-2', 'part-3');
    page.fire('drawing-align-left', 'onClick');
    expect([page.part('part-2').place.xMm, page.part('part-3').place.xMm, page.part('part-4').place.xMm]).toEqual([50, 50, 56]);
    page.fire('drawing-align-bottom', 'onClick');
    expect([page.part('part-2').place.yMm, page.part('part-3').place.yMm]).toEqual([43, 43]);
    expect(page.commits.slice(-2)).toEqual(['Aligned 2 parts', 'Aligned 2 parts']);
    page.fire('drawing-delete', 'onClick');
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-4']);
    expect(page.commits[page.commits.length - 1]).toBe('Deleted 2 parts');
  });

  it('changes the look of the drawn parts, and hides a part from the list', async () => {
    const page = await open(two());
    page.fire('drawing-look-line', 'onClick');
    expect(page.ill().look).toBe('line');
    await page.until(() => page.pressed('drawing-look-line') === 'true');
    expect(page.pressed('drawing-look-flat')).toBe('false');
    page.fire('drawing-look-soft', 'onClick');
    expect(page.ill().look).toBe('soft');
    expect(page.commits).toEqual(['Changed the look to line', 'Changed the look to soft']);
    // hidden: not drawn, not picked by a click, still in the list
    page.fire('drawing-eye-part-1', 'onClick');
    expect(page.part('part-1').hidden).toBe(true);
    await page.until(() => page.find('drawing-eye-part-1')?.getAttribute('aria-label') === 'Show Rectangle');
    page.click(20, 20);
    await pause(20);
    expect(page.chosen()).toEqual([]);
    page.fire('drawing-eye-part-1', 'onClick');
    expect(page.part('part-1').hidden).toBe(false);
    expect(page.commits.slice(2)).toEqual(['Hid Rectangle', 'Showed Rectangle']);
  });

  it('arranges from the bar above the page: align on the page or to each other, spread evenly, order', async () => {
    let start = project();
    for (const at of [[10, 20], [14, 30], [40, 10]] as [number, number][]) start = put(start, 'rect', at);
    const page = await open(start);
    const off = (id: string): boolean => page.find(id)!.hasAttribute('disabled');
    // nothing selected: all of it is there, grayed, and says why
    expect(['arrange-align-left', 'arrange-distribute-across', 'arrange-order-front'].map(off)).toEqual([true, true, true]);
    expect(page.find('arrange-align-left')!.getAttribute('title')).toBe('Align on the page: left edges. Select a part first');
    // one part: on the page
    page.click(10, 20);
    await page.until(() => !off('arrange-align-left'), 'the selection');
    expect(off('arrange-distribute-across')).toBe(true);
    const half = (page.part('part-1') as { params: { widthMm: number } }).params.widthMm / 2;
    page.fire('arrange-align-left', 'onClick');
    await page.until(() => (page.part('part-1') as { place: { xMm: number } }).place.xMm === half, 'the part at the left edge of the page');
    expect(page.commits[page.commits.length - 1]).toBe('Aligned Rectangle on the page: left');
    // three parts: spread evenly, and to the front
    page.click(14, 30, { shiftKey: true });
    page.click(40, 10, { shiftKey: true });
    await page.until(() => !off('arrange-distribute-across'), 'three parts selected');
    expect(page.find('arrange-align-top')!.getAttribute('title')).toBe('Align the top edges of the selected parts');
    page.fire('arrange-distribute-across', 'onClick');
    const x = (id: string): number => (page.part(id) as { place: { xMm: number } }).place.xMm;
    await page.until(() => page.commits[page.commits.length - 1] === 'Spread 3 parts evenly across', 'the parts spread');
    // equal gaps: the one in the middle is halfway between the other two, which did not move
    expect(x('part-1')).toBe(half);
    expect(x('part-3')).toBe(40);
    expect(x('part-2')).toBeCloseTo((half + 40) / 2, 3);
    page.fire('arrange-align-top', 'onClick');
    await page.until(() => page.commits[page.commits.length - 1] === 'Aligned 3 parts: top', 'the parts in line');
    const tops = ['part-1', 'part-2', 'part-3'].map((id) => { const p = page.part(id) as { place: { yMm: number }; params: { heightMm: number } }; return p.place.yMm - p.params.heightMm / 2; });
    expect(new Set(tops.map((t) => Math.round(t * 1000))).size).toBe(1);
  });

  it('gives a shape a fill of two colors, a shadow and a glow from one section of the side panel', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.until(() => page.find('drawing-shape-look'));
    // one color at first: no direction to choose, no settings of a shadow or a glow
    for (const id of ['drawing-fill', 'drawing-fill-to', 'drawing-stroke', 'drawing-weight', 'drawing-dashed', 'drawing-shadow', 'drawing-glow']) expect(page.find(id), id).toBeDefined();
    for (const id of ['drawing-fill-run', 'drawing-shadow-dx', 'drawing-glow-size']) expect(page.find(id), id).toBeUndefined();
    page.type('drawing-fill-hex', '#aaccee');
    page.type('drawing-fill-to-hex', '#224466');
    await page.until(() => page.find('drawing-fill-run'), 'the direction of the fill');
    page.fire('drawing-fill-run', 'onChange', { target: { value: 'right' } });
    page.fire('drawing-shadow', 'onChange', { target: { checked: true } });
    await page.until(() => page.find('drawing-shadow-dx'), 'the settings of the shadow');
    page.type('drawing-shadow-blur', '1.5');
    page.type('drawing-shadow-strength', '45');
    page.fire('drawing-glow', 'onChange', { target: { checked: true } });
    await page.until(() => page.find('drawing-glow-size'), 'the settings of the glow');
    page.type('drawing-glow-size', '2');
    page.type('drawing-glow-color-hex', '#ff8800');
    await page.until(() => (page.part('part-1') as { style?: { glow?: { color: string } } }).style?.glow?.color === '#ff8800', 'the glow colored');
    expect((page.part('part-1') as { style: unknown }).style).toEqual({
      fill: '#aaccee',
      fillTo: '#224466',
      fillAngleDeg: 0,
      shadow: { dxMm: 0.6, dyMm: 0.6, blurMm: 1.5, color: '#000000', strength: 0.45 },
      glow: { sizeMm: 2, color: '#ff8800', strength: 0.6 },
    });
    expect(page.commits.slice(-3)).toEqual(['Glow added', 'Size of the glow changed', 'Glow colored']);
    // each can be taken away again, and the fill is of one color when its second color is emptied
    page.fire('drawing-shadow', 'onChange', { target: { checked: false } });
    page.fire('drawing-glow', 'onChange', { target: { checked: false } });
    page.type('drawing-fill-to-hex', 'none');
    await page.until(() => (page.part('part-1') as { style?: { fillTo?: string } }).style?.fillTo === undefined, 'one color again');
    expect((page.part('part-1') as { style: unknown }).style).toEqual({ fill: '#aaccee', fillAngleDeg: 0 });
  });

  it('lets the fill of a shape run at an angle, round from its middle, and by way of a third color', async () => {
    const page = await open(two());
    const style = (): Record<string, unknown> => (page.part('part-1') as { style?: Record<string, unknown> }).style ?? {};
    page.click(20, 20);
    await page.until(() => page.find('drawing-shape-look'));
    page.type('drawing-fill-hex', '#aaccee');
    page.type('drawing-fill-to-hex', '#224466');
    await page.until(() => page.find('drawing-fill-run'), 'the direction of the fill');
    // the angle is asked for only when the fill is to run at one
    expect(page.find('drawing-fill-angle')).toBeUndefined();
    page.fire('drawing-fill-run', 'onChange', { target: { value: 'angle' } });
    await page.until(() => page.find('drawing-fill-angle'), 'the angle of the fill');
    expect(style().fillAngleDeg).toBe(45);
    page.type('drawing-fill-angle', '30');
    page.type('drawing-fill-via-hex', '#ffffff');
    page.type('drawing-fill-middle', '30');
    await page.until(() => style().fillMiddle === 0.3, 'the middle moved');
    expect(style()).toEqual({ fill: '#aaccee', fillTo: '#224466', fillAngleDeg: 30, fillVia: '#ffffff', fillMiddle: 0.3 });
    // round: no angle to set, and the other settings stay
    page.fire('drawing-fill-run', 'onChange', { target: { value: 'round' } });
    await page.until(() => style().fillKind === 'radial', 'a round fill');
    await page.until(() => !page.find('drawing-fill-angle'), 'no angle for a round fill');
    expect(style()).toEqual({ fill: '#aaccee', fillTo: '#224466', fillKind: 'radial', fillVia: '#ffffff', fillMiddle: 0.3 });
    page.fire('drawing-fill-run', 'onChange', { target: { value: 'down' } });
    await page.until(() => style().fillAngleDeg === 90, 'straight down again');
    expect(style().fillKind).toBeUndefined();
  });

  it('offers a shadow and a glow for a part that is not a shape', async () => {
    const page = await open(put(project(), 'organelle', [30, 20]));
    const style = (): Record<string, unknown> | undefined => (page.part('part-1') as { style?: Record<string, unknown> }).style;
    page.click(30, 20);
    await page.until(() => page.find('drawing-effects'), 'the section of the shadow and the glow');
    expect(page.find('drawing-shape-look')).toBeUndefined();
    expect(page.find('drawing-shadow-dx')).toBeUndefined();
    page.fire('drawing-shadow', 'onChange', { target: { checked: true } });
    await page.until(() => page.find('drawing-shadow-dx'), 'the settings of the shadow');
    page.fire('drawing-glow', 'onChange', { target: { checked: true } });
    await page.until(() => page.find('drawing-glow-size'), 'the settings of the glow');
    page.type('drawing-glow-size', '1.5');
    await page.until(() => (style()?.glow as { sizeMm?: number } | undefined)?.sizeMm === 1.5, 'the size of the glow');
    expect(style()).toEqual({ shadow: { dxMm: 0.6, dyMm: 0.6, blurMm: 0.8, color: '#000000', strength: 0.3 }, glow: { sizeMm: 1.5, color: '#f2c14e', strength: 0.6 } });
    page.fire('drawing-shadow', 'onChange', { target: { checked: false } });
    page.fire('drawing-glow', 'onChange', { target: { checked: false } });
    await page.until(() => !style()?.glow && !style()?.shadow, 'both taken away');
  });

  it('sets a shape from the side panel: place, size, corners, colors, line, opacity, name', async () => {
    const page = await open(two());
    page.click(20, 20);
    await page.until(() => page.find('drawing-width'));
    page.type('drawing-x', '25.5');
    page.type('drawing-y', '18');
    page.type('drawing-width', '30');
    page.type('drawing-height', '12.25');
    page.type('drawing-corner', '2');
    page.type('drawing-fill-hex', '#D1495B');
    page.type('drawing-stroke-hex', '62626b');
    page.type('drawing-weight', '1.5');
    page.fire('drawing-dashed', 'onChange', { target: { checked: true } });
    page.type('drawing-opacity', '50');
    page.fire('drawing-flip', 'onChange', { target: { checked: true } });
    page.type('drawing-field-name', 'Receptor');
    expect(page.part('part-1')).toEqual({
      id: 'part-1',
      type: 'shape',
      name: 'Receptor',
      place: { xMm: 25.5, yMm: 18, flipped: true },
      params: { shape: 'rect', widthMm: 30, heightMm: 12.25, cornerMm: 2 },
      style: { fill: '#d1495b', stroke: '#62626b', strokeWidthPt: 1.5, dashed: true, opacity: 0.5 },
    });
    expect(page.commits).toHaveLength(12);
    // a number that was not changed, or is not one, stores nothing
    await page.until(() => page.find('drawing-width')?.value === '30.000');
    page.type('drawing-width', '30');
    page.type('drawing-width', 'wide');
    expect(page.commits).toHaveLength(12);
    // no fill, from the choices under the swatch
    await page.until(() => page.find('drawing-fill-hex')?.value === '#d1495b');
    page.fire('drawing-fill', 'onClick');
    await page.until(() => page.find('drawing-fill-none'));
    page.fire('drawing-fill-none', 'onClick');
    expect(page.part('part-1').style?.fill).toBe('none');
    page.fire('drawing-fill-swatch-dfe6ee', 'onClick');
    expect(page.part('part-1').style?.fill).toBe('#dfe6ee');
    page.fire('drawing-fill-default', 'onClick');
    expect(page.part('part-1').style && 'fill' in page.part('part-1').style!).toBe(false);
  });
});

describe('the drawing page: labels, ions, membranes', () => {
  it('sets the text and the size of a label, and warns quietly under 5 pt', async () => {
    const page = await open(put(project(), 'label', [40, 20]));
    page.click(40, 20);
    await page.until(() => page.find('drawing-label-text'));
    // the text is shown while it is typed, and stored when the field is left
    page.fire('drawing-label-text', 'onChange', { target: { value: 'Pore' } });
    await page.until(() => page.findAll('drawing-part-part-')[0]?.textContent === 'Label' && page.find('drawing-label-text')?.value === 'Pore');
    expect(page.commits).toEqual([]);
    page.fire('drawing-label-text', 'onBlur');
    expect(page.commits).toEqual(['Changed the text of Label']);
    // a label that was never named goes by its text
    expect(page.part('part-1')).toMatchObject({ name: 'Pore', params: { text: 'Pore' } });
    expect(page.find('drawing-label-size-note')).toBeUndefined();
    await page.until(() => page.find('drawing-label-size')?.value === '8');
    page.type('drawing-label-size', '4');
    expect(page.part('part-1')).toMatchObject({ params: { text: 'Pore', sizePt: 4 } });
    await page.until(() => page.find('drawing-label-size-note'));
    expect(page.text('drawing-label-size-note')).toBe('Journals ask for at least 5 pt');
    page.type('drawing-label-size', '8');
    expect('sizePt' in (page.part('part-1').params as object)).toBe(false);
    page.fire('drawing-label-bold', 'onChange', { target: { checked: true } });
    page.fire('drawing-label-italic', 'onChange', { target: { checked: true } });
    page.fire('drawing-label-align-left', 'onClick');
    page.type('drawing-label-color-hex', '#1d4ed8');
    expect(page.part('part-1').params).toEqual({ text: 'Pore', bold: true, italic: true, align: 'left', color: '#1d4ed8' });
    // an empty text is not stored
    await page.until(() => page.find('drawing-label-text')?.value === 'Pore');
    page.type('drawing-label-text', '  ');
    expect(page.part('part-1').params).toMatchObject({ text: 'Pore' });
    // a leader of its own, free on the page
    page.fire('drawing-label-leader', 'onChange', { target: { checked: true } });
    expect(page.part('part-1').params).toMatchObject({ leader: true, leaderTo: [6, 6] });
    await page.until(() => page.find('drawing-leader-end'));
    page.grab('drawing-leader-end', 46, 26);
    page.move(50, 40);
    page.up(55, 45);
    expect(page.part('part-1').params).toMatchObject({ leader: true, leaderTo: [15, 25] });
    expect(page.commits[page.commits.length - 1]).toBe('Moved the leader of Pore');
  });

  it('points a label at a shape with "Point at…": the leader follows the shape, and Detach sets it free', async () => {
    const page = await open(put(put(project(), 'rect', [20, 20]), 'label', [50, 15]));
    page.click(50, 15);
    await page.until(() => page.find('drawing-label-point'));
    page.fire('drawing-label-point', 'onClick');
    await page.until(() => page.pressed('drawing-label-point') === 'true');
    expect(page.find('drawing-canvas')!.getAttribute('class')).toContain('adding');
    // the next click on the page says what it points at
    page.click(20, 20);
    expect(page.commits).toEqual(['Pointed Label at a place']);
    expect(page.part('part-2')).toMatchObject({ place: { xMm: 50, yMm: 15 }, attach: { to: 'part-1', anchor: { kind: 'box', x: 0.5, y: 0.5 } }, params: { leader: true } });
    close(leaderEnd(page.part('part-2'))!, [20, 20]);
    await page.until(() => page.text('drawing-attached') === 'Points at Rectangle');
    expect(page.pressed('drawing-label-point')).toBe('false');
    await page.selected('part-2');
    // the shape is moved: the label rides with it, and its leader still ends on the shape
    page.down(22, 22);
    page.move(28, 28);
    page.up(32, 32);
    expect(page.part('part-1').place).toEqual({ xMm: 30, yMm: 30 });
    expect(page.part('part-2').place).toEqual({ xMm: 60, yMm: 25 });
    close(leaderEnd(page.part('part-2'))!, [30, 30]);
    expect(page.commits).toHaveLength(2);
    // Detach: the label is free, and its leader ends where it ended
    page.click(60, 25);
    await page.until(() => page.find('drawing-detach') && page.chosen().join() === 'part-2');
    page.fire('drawing-detach', 'onClick');
    expect(page.part('part-2').attach).toBeUndefined();
    expect(page.part('part-2').params).toMatchObject({ leader: true, leaderTo: [-30, 5] });
    expect(page.commits[2]).toBe('Detached Label');
    // its end dragged onto the shape attaches it again
    await page.until(() => page.find('drawing-leader-end') && !page.find('drawing-detach'));
    page.grab('drawing-leader-end', 30, 30);
    page.move(31, 31);
    page.move(33, 31);
    await page.until(() => page.find('drawing-snap-hint'), 'the hint of the snap');
    expect(page.text('drawing-snap-hint')).toBe('Point at a place in Rectangle');
    page.up(33, 31);
    expect(page.part('part-2').attach).toMatchObject({ to: 'part-1' });
    close(leaderEnd(page.part('part-2'))!, [33, 31], 1);
    // Esc leaves "Point at…" without a change
    await page.until(() => page.find('drawing-detach'));
    page.fire('drawing-label-point', 'onClick');
    await page.until(() => page.pressed('drawing-label-point') === 'true');
    page.key('Escape');
    await page.until(() => page.pressed('drawing-label-point') === 'false');
    expect(page.commits).toHaveLength(4);
  });

  it('snaps an ion that is dropped on a membrane onto it, in one step; Alt and Snap off leave it free; Detach', async () => {
    const page = await open(put(put(project(), 'membrane', [40, 30]), 'ion', [20, 10]));
    page.down(20, 10);
    page.move(30, 20);
    await pause(20);
    expect(page.find('drawing-snap-ring')).toBeUndefined();
    page.move(40, 29);
    // over the membrane: a ring where it would sit, and words beside the pointer
    await page.until(() => page.find('drawing-snap-ring'), 'the ring of the snap');
    expect(page.text('drawing-snap-hint')).toBe('Attach to the membrane Membrane');
    expect(Number(page.find('drawing-snap-ring')!.getAttribute('cy'))).toBeCloseTo(30 * MM_TO_PX, 0);
    expect(page.commits).toEqual([]);
    page.up(40, 29);
    expect(page.commits).toEqual(['Attached Ion to the membrane Membrane']);
    expect(page.steps()).toBe(1);
    const ion = page.part('part-2');
    expect(ion.attach).toMatchObject({ to: 'part-1', anchor: { kind: 'path' }, offsetMm: [0, 0] });
    close([ion.place.xMm, ion.place.yMm], [40, 30]);
    await page.until(() => !page.find('drawing-snap-ring') && page.text('drawing-attached') === 'Attached to Membrane', 'the ring gone');
    expect(page.find('drawing-snap-hint')).toBeUndefined();
    // the membrane is moved by the keys: the ion rides it
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.selected('part-1');
    page.key('ArrowDown', { shiftKey: true });
    close([page.part('part-2').place.xMm, page.part('part-2').place.yMm], [40, 31]);
    // Detach sets it free where it is
    page.fire('drawing-part-part-2', 'onClick', {});
    await page.until(() => page.find('drawing-detach'));
    page.fire('drawing-detach', 'onClick');
    expect(page.part('part-2').attach).toBeUndefined();
    close([page.part('part-2').place.xMm, page.part('part-2').place.yMm], [40, 31]);
    expect(page.commits[2]).toBe('Detached Ion');
    await page.until(() => !page.find('drawing-detach'));
    // with Alt held, a drag does not snap
    page.down(40, 31);
    page.move(30, 20);
    page.up(20, 10);
    expect(page.part('part-2').place).toEqual({ xMm: 20, yMm: 10 });
    await page.until(() => page.find('drawing-x')?.value === '20.000');
    page.down(20, 10);
    page.move(30, 20, { altKey: true });
    page.up(40, 31, { altKey: true });
    expect(page.part('part-2')).toMatchObject({ place: { xMm: 40, yMm: 31 } });
    expect(page.part('part-2').attach).toBeUndefined();
    // and with Snap switched off
    page.fire('drawing-snap', 'onClick');
    await page.until(() => page.pressed('drawing-snap') === 'false');
    page.down(40, 31);
    page.move(41, 31);
    page.up(42, 31);
    expect(page.part('part-2')).toMatchObject({ place: { xMm: 42, yMm: 31 } });
    expect(page.part('part-2').attach).toBeUndefined();
  });

  it('attaches the end of an arrow to the part it is dragged onto', async () => {
    const page = await open(put(put(project(), 'rect', [60, 40]), 'arrow', [10, 10], [30, 10]));
    page.click(20, 10);
    await page.until(() => page.findAll('drawing-point-').length === 2);
    page.grab('drawing-point-1', 30, 10);
    page.move(45, 30);
    page.move(52, 39);
    await page.until(() => page.find('drawing-snap-hint'));
    expect(page.text('drawing-snap-hint')).toBe('Attach to the outline of Rectangle');
    page.up(52, 39);
    const arrow = page.part('part-2');
    expect(arrow.type === 'arrow' && arrow.attachEnd).toMatchObject({ to: 'part-1', anchor: { kind: 'path' } });
    expect(arrow.attach).toBeUndefined();
    const end = pointsOnPage(arrow)![1];
    expect(end[0]).toBeCloseTo(52, 1);
    await page.until(() => page.text('drawing-attached-end') === 'End attached to Rectangle');
    // the rectangle is moved: the end of the arrow goes with it, its start stays
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.selected('part-1');
    page.key('ArrowRight', { shiftKey: true });
    const moved = pointsOnPage(page.part('part-2'))!;
    close(moved[0], [10, 10]);
    expect(moved[1][0]).toBeCloseTo(end[0] + 1, 1);
    page.fire('drawing-part-part-2', 'onClick', {});
    await page.until(() => page.find('drawing-detach-end'));
    // its head and its line
    page.fire('drawing-arrow-head', 'onChange', { target: { value: 'bar' } });
    page.fire('drawing-arrow-tail', 'onChange', { target: { value: 'dot' } });
    page.fire('drawing-arrow-curved', 'onChange', { target: { checked: true } });
    expect(page.part('part-2').params).toMatchObject({ head: 'bar', tail: 'dot', curved: true });
    page.fire('drawing-detach-end', 'onClick');
    const free = page.part('part-2');
    expect(free.type === 'arrow' && free.attachEnd).toBeUndefined();
  });

  it('makes a cloud of ions with the Ions tool, and changes its count, its area and its arrangement', async () => {
    const page = await open(project());
    await page.tool('ions');
    page.click(40, 30);
    await page.selected('part-1');
    await page.until(() => page.find('drawing-ion-count'));
    expect(page.find('drawing-ion-count')!.value).toBe('12');
    expect(page.find('drawing-ion-name')).toBeUndefined();
    // a cloud is resized like a box: eight handles
    expect(page.findAll('drawing-handle-')).toHaveLength(8);
    page.fire('drawing-ion-shuffle', 'onClick');
    expect(page.part('part-1').params).toMatchObject({ count: 12, seed: 2, spreadMm: [14, 10] });
    page.type('drawing-ion-count', '30');
    page.type('drawing-ion-area-width', '20');
    page.type('drawing-ion-area-height', '8');
    expect(page.part('part-1').params).toMatchObject({ count: 30, seed: 2, spreadMm: [20, 8], radiusMm: 0.6 });
    page.fire('drawing-ion-choice-K', 'onClick');
    expect(page.part('part-1')).toMatchObject({ name: 'K⁺', params: { color: '#d3a45c', label: 'K⁺' } });
    expect(page.commits.slice(1)).toEqual(['Shuffled Ions', 'Changed the number of ions of Ions', 'Resized Ions', 'Resized Ions', 'Changed Ions']);
    // one ion is an ion again: no area, no arrangement, and a name beside it
    await page.until(() => page.find('drawing-ion-count')?.value === '30');
    page.type('drawing-ion-count', '1');
    const one = page.part('part-1').params as Record<string, unknown>;
    expect(['count' in one, 'spreadMm' in one, 'seed' in one]).toEqual([false, false, false]);
    await page.until(() => page.find('drawing-ion-name'));
    expect(page.find('drawing-ion-shuffle')).toBeUndefined();
    expect(page.findAll('drawing-handle-')).toHaveLength(4);
    page.type('drawing-ion-count', '900');
    expect(page.part('part-1').params).toMatchObject({ count: 500, spreadMm: [14, 10], seed: 1 });
  });

  it('sets a membrane: how it is drawn, its thickness, closed with a colored inside', async () => {
    const page = await open(put(project(), 'membrane', [40, 30]));
    page.click(40, 30);
    await page.until(() => page.find('drawing-membrane-draw'));
    expect(page.findAll('drawing-point-')).toHaveLength(3);
    // a color between the lipids hides what was sent behind the membrane; none opens it again
    page.type('drawing-membrane-between-hex', '#ffffff');
    await page.until(() => (page.part('part-1') as MembranePart).params.between === '#ffffff');
    expect(page.commits.at(-1)).toBe('Membrane filled between its lipids');
    page.fire('drawing-membrane-between', 'onClick');
    await page.until(() => page.find('drawing-membrane-between-none'));
    page.fire('drawing-membrane-between-none', 'onClick');
    await page.until(() => (page.part('part-1') as MembranePart).params.between === undefined);
    expect('between' in page.part('part-1').params).toBe(false);
    page.fire('drawing-membrane-draw', 'onChange', { target: { value: 'band' } });
    page.type('drawing-membrane-thickness', '3');
    page.type('drawing-membrane-color-hex', '#a08c78');
    expect(page.part('part-1').params).toMatchObject({ form: 'sheet', draw: 'band', thicknessMm: 3, color: '#a08c78' });
    // an open sheet has no inside to color
    expect(page.find('drawing-membrane-inside')).toBeUndefined();
    page.fire('drawing-membrane-closed', 'onChange', { target: { checked: true } });
    expect(page.part('part-1').params).toMatchObject({ closed: true });
    await page.until(() => page.find('drawing-membrane-inside-hex'));
    page.type('drawing-membrane-inside-hex', '#dfe6ee');
    expect(page.part('part-1').style).toEqual({ fill: '#dfe6ee' });
    await page.until(() => page.find('drawing-membrane-inside-hex')?.value === '#dfe6ee');
    page.fire('drawing-membrane-inside', 'onClick');
    await page.until(() => page.find('drawing-membrane-inside-none'));
    page.fire('drawing-membrane-inside-none', 'onClick');
    expect(page.part('part-1').style).toBeUndefined();
    // a cell has a width and a height, and always an inside
    await page.tool('cell');
    page.click(40, 30);
    await page.selected('part-2');
    await page.until(() => page.find('drawing-membrane-inside'));
    expect(page.find('drawing-membrane-closed')).toBeUndefined();
    page.type('drawing-width', '40');
    expect(page.part('part-2').params).toMatchObject({ form: 'cell', widthMm: 40, heightMm: 34 });
  });
});

describe('the drawing page: the page itself', () => {
  it('changes the name and the size of the page, fits the page to its parts, and scales the drawing', async () => {
    const page = await open(put(project(), 'rect', [20, 20]));
    page.type('drawing-name', 'Signaling');
    page.type('drawing-page-width', '100');
    page.type('drawing-page-height', '70.5');
    expect(page.ill()).toMatchObject({ name: 'Signaling', widthMm: 100, heightMm: 70.5 });
    expect(page.commits).toEqual(['Renamed the drawing', 'Changed the size of the page', 'Changed the size of the page']);
    // the box around the parts and 1 mm: one step, and the part keeps its size
    page.fire('drawing-fit-page', 'onClick');
    expect(page.ill()).toMatchObject({ widthMm: 18, heightMm: 12 });
    expect(page.part('part-1')).toMatchObject({ place: { xMm: 9, yMm: 6 }, params: { widthMm: 16, heightMm: 10 } });
    expect(page.commits).toHaveLength(4);
    expect(page.commits[3]).toBe('Fitted the page to its parts');
    page.fire('drawing-fit-page', 'onClick');
    expect(page.commits).toHaveLength(4);
    expect(page.notes).toEqual(['The page fits its parts already']);
    await page.until(() => page.find('drawing-page-width')?.value === '18.000');
    expect(page.text('drawing-status')).toContain('Page 18.000 × 12.000 mm');
    // twice the size: the page and the part; one step
    page.fire('drawing-scale', 'onChange', { target: { value: '200' } });
    page.fire('drawing-scale-apply', 'onClick');
    expect(page.ill()).toMatchObject({ widthMm: 36, heightMm: 24 });
    expect(page.part('part-1')).toMatchObject({ place: { xMm: 18, yMm: 12 }, params: { widthMm: 32, heightMm: 20 } });
    expect(page.commits[4]).toBe('Scaled the drawing to 200%');
    await page.until(() => page.find('drawing-scale')?.value === '100');
    page.fire('drawing-scale', 'onChange', { target: { value: 'big' } });
    page.fire('drawing-scale-apply', 'onClick');
    expect(page.commits).toHaveLength(5);
    expect(page.notes[1]).toBe('Give the scale in percent, such as 150');
  });

  it('tells in plain words why something could not be done, and stores nothing', async () => {
    const page = await open(project());
    page.fire('drawing-fit-page', 'onClick');
    expect(page.notes).toEqual(['There are no parts to fit the page to']);
    expect(page.commits).toEqual([]);
    expect(page.key('Delete').prevented).toBe(true);
    expect(page.commits).toEqual([]);
  });
});

// ---- molecules on the page ------------------------------------------------------------------------------

describe('the drawing page: molecules', () => {
  const file = (): ReturnType<typeof readMoleculeFile> => readMoleculeFile({ name: 'made-up.pdb', text: SMALL_PDB });
  /** A larger page with a molecule above a membrane. */
  function withMolecule(): SigCurveWorkspace {
    const read = file();
    let ws = changeIllustration(project(), ID, { widthMm: 140, heightMm: 120 });
    ws = addMolecule(ws, ID, read, defaultMoleculeParams(read), { place: { xMm: 70, yMm: 30 } }).workspace;
    return put(ws, 'membrane', [70, 95]);
  }
  /** A point of the page that the picture of a part covers. */
  function inkOf(ws: SigCurveWorkspace, id: string): Point2 {
    const p = part(ws, id);
    const b = partPageBox(p);
    for (let y = b.y0 + 1; y < b.y1; y += 1) for (let x = b.x0 + 1; x < b.x1; x += 1) if (partAt(ws, drawingOf(ws), [x, y]) === id) return [x, y];
    throw new Error('The part is nowhere to be pressed');
  }

  it('adds a molecule from a structure file to this drawing, not to a panel of its own; a double-click moves its pieces, a button opens its settings', async () => {
    const page = await open(project());
    page.fire('drawing-tool-molecule', 'onClick');
    await page.until(() => page.find('molecule-file-dialog'), 'the Molecule dialog');
    expect(page.text('molecule-done')).toBe('Add to drawing');
    // while the dialog is open, the keys are its own
    expect(page.key('Delete').prevented).toBe(false);
    page.fire('molecule-file-input', 'onChange', { target: { files: [new File([SMALL_PDB], 'made-up.pdb')], value: '' } });
    await page.until(() => page.find('molecule-preview')?.getAttribute('data-state') === 'drawn', 'the picture');
    page.fire('molecule-done', 'onClick');
    await page.until(() => page.ill().parts.length === 1, 'the molecule in the drawing');
    await page.until(() => !page.find('molecule-file-dialog'));
    expect(page.commits).toEqual(['Added molecule made-up']);
    const molecule = page.part('part-1');
    expect(molecule).toMatchObject({ type: 'molecule', name: 'made-up', place: { xMm: 40, yMm: 30 } });
    expect(page.ws().layouts[0].panels).toHaveLength(1);
    expect(page.ws().illustrations).toHaveLength(1);
    await page.selected('part-1');
    // its picture has a size, and four handles that keep its shape
    const size = molecule.type === 'molecule' ? molecule.drawing : { widthMm: 0, heightMm: 0 };
    expect(page.text('drawing-molecule-size')).toBe(`${size.widthMm.toFixed(3)} × ${size.heightMm.toFixed(3)} mm`);
    expect(page.findAll('drawing-handle-').map((n) => n.getAttribute('data-testid')!.slice('drawing-handle-'.length)).sort()).toEqual(['ne', 'nw', 'se', 'sw', 'turn']);
    const [x, y] = inkOf(page.ws(), 'part-1');
    // a double-click goes into the molecule, where its pieces are moved; Esc comes out again
    page.double(x, y);
    await page.until(() => page.pressed('drawing-pieces-mode') === 'true', 'moving the pieces of the molecule');
    expect(page.find('molecule-file-dialog')).toBeUndefined();
    page.key('Escape');
    await page.until(() => page.pressed('drawing-pieces-mode') === 'false');
    await page.selected('part-1');
    // its settings are behind a button
    expect(page.text('drawing-molecule-edit')).toBe('Molecule settings…');
    page.fire('drawing-molecule-edit', 'onClick');
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Edit molecule: made-up');
    page.fire('molecule-cancel', 'onClick');
    await page.until(() => !page.find('molecule-file-dialog'));
    expect(page.commits).toHaveLength(1);
  });

  it('makes a new molecule that is larger than the page fit on it and tells it; the page stays', async () => {
    const page = await open(project({ widthMm: 24, heightMm: 20 }));
    page.fire('drawing-tool-molecule', 'onClick');
    await page.until(() => page.find('molecule-file-dialog'), 'the Molecule dialog');
    page.fire('molecule-file-input', 'onChange', { target: { files: [new File([SMALL_PDB], 'made-up.pdb')], value: '' } });
    await page.until(() => page.find('molecule-preview')?.getAttribute('data-state') === 'drawn', 'the picture');
    page.fire('molecule-done', 'onClick');
    await page.until(() => page.ill().parts.length === 1, 'the molecule in the drawing');
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([24, 20]);
    const b = partPageBox(page.part('part-1'));
    expect(b.x0).toBeGreaterThanOrEqual(1 - 0.06);
    expect(b.y0).toBeGreaterThanOrEqual(1 - 0.06);
    expect(b.x1).toBeLessThanOrEqual(23 + 0.06);
    expect(b.y1).toBeLessThanOrEqual(19 + 0.06);
    // as large as the page lets it be
    expect(Math.max((b.x1 - b.x0) / 22, (b.y1 - b.y0) / 18)).toBeGreaterThan(0.9);
    await page.until(() => page.notes.length === 1, 'the note');
    expect(page.notes).toEqual(['made-up is larger than this page, so it was made to fit on it. The page is as it was: resize it by its handles, or use Fit page to parts']);
    // on a page with room for it, it comes at its own size and nothing is told
    const roomy = await open(project());
    roomy.fire('drawing-tool-molecule', 'onClick');
    await roomy.until(() => roomy.find('molecule-file-dialog'), 'the Molecule dialog');
    roomy.fire('molecule-file-input', 'onChange', { target: { files: [new File([SMALL_PDB], 'made-up.pdb')], value: '' } });
    await roomy.until(() => roomy.find('molecule-preview')?.getAttribute('data-state') === 'drawn', 'the picture');
    roomy.fire('molecule-done', 'onClick');
    await roomy.until(() => roomy.ill().parts.length === 1, 'the molecule in the drawing');
    const full = partPageBox(roomy.part('part-1'));
    expect(full.x1 - full.x0).toBeGreaterThan(b.x1 - b.x0 + 5);
    expect(roomy.notes).toEqual([]);
  });

  it('sits a molecule that is dropped on a membrane down in it; Turn over, Detach, and "Sit in membrane"', async () => {
    const start = withMolecule();
    const page = await open(start);
    const [x, y] = inkOf(start, 'part-1');
    page.down(x, y);
    page.move(x, y + 30);
    page.move(70, 94);
    await page.until(() => page.find('drawing-snap-hint'), 'the hint of the snap');
    expect(page.text('drawing-snap-hint')).toBe('Sit in the membrane Membrane');
    page.up(70, 94);
    expect(page.commits).toEqual(['Put made-up in the membrane Membrane']);
    expect(page.steps()).toBe(1);
    const sat = page.part('part-1');
    expect(sat.attach).toMatchObject({ to: 'part-2', anchor: { kind: 'path' }, turnDeg: 0 });
    // the membrane is straight and level here: the molecule stands upright, at the place that was pointed at
    expect(sat.place.turnDeg ?? 0).toBe(0);
    expect(sat.place.xMm).toBeCloseTo(70, 0);
    await page.until(() => page.text('drawing-attached') === 'Sits in Membrane');
    page.fire('drawing-turn-over', 'onClick');
    expect(page.part('part-1')).toMatchObject({ attach: { to: 'part-2', turnDeg: 180 }, place: { turnDeg: 180 } });
    expect(page.commits[1]).toBe('Turned made-up over in Membrane');
    page.fire('drawing-detach', 'onClick');
    expect(page.part('part-1').attach).toBeUndefined();
    // from the side panel: the membrane is chosen by its name
    await page.until(() => page.find('drawing-sit'));
    page.fire('drawing-sit', 'onChange', { target: { value: 'part-2' } });
    expect(page.part('part-1').attach).toMatchObject({ to: 'part-2', turnDeg: 0 });
    expect(page.commits[3]).toBe('Put made-up in Membrane');
    // the membrane takes the thickness a real one has at the size of the molecule, as one step
    await page.until(() => page.find('drawing-membrane-scale'));
    page.fire('drawing-membrane-scale', 'onClick');
    const scale = (page.part('part-1') as MoleculePart).drawing.frame!.scale;
    expect((page.part('part-2') as MembranePart).params.thicknessMm).toBeCloseTo(38 * scale, 2);
    expect(page.commits[4]).toBe('Gave Membrane the thickness that fits made-up');
    page.fire('drawing-membrane-scale', 'onClick');
    expect(page.commits).toHaveLength(5);
    // the molecule turned by its handle: its picture is turned on the screen, and drawn again once
    await page.until(() => page.find('drawing-handle-turn') && page.text('drawing-attached') === 'Sits in Membrane');
    const at = page.part('part-1').place;
    page.grab('drawing-handle-turn', at.xMm, at.yMm - 30);
    page.move(at.xMm + 30, at.yMm, { shiftKey: true });
    await page.until(() => /rotate\(90deg\)/.test(String((page.container.all().find((n) => n.getAttribute('data-part') === 'part-1')?.style as { transform?: string }).transform)), 'the picture turned on the screen');
    expect(page.commits).toHaveLength(5);
    page.up(at.xMm + 30, at.yMm, { shiftKey: true });
    expect(page.part('part-1').place.turnDeg).toBe(90);
    expect(page.commits[5]).toBe('Turned made-up');
  });

  it('names a site on a molecule, attaches a marker to it, and takes the site away again', async () => {
    const read = file();
    const first = read.model.residues[0];
    const start = put(withMolecule(), 'marker', [20, 20]);
    const page = await open(start);
    const [x, y] = inkOf(start, 'part-1');
    page.click(x, y);
    await page.until(() => page.find('drawing-site-add'));
    // what cannot be read is told, and nothing is stored
    page.fire('drawing-site-name', 'onChange', { target: { value: 'Gate' } });
    page.fire('drawing-site-residues', 'onChange', { target: { value: 'somewhere' } });
    page.fire('drawing-site-add', 'onClick');
    expect(page.commits).toEqual([]);
    expect(page.notes[0]).toContain('is not a residue');
    page.fire('drawing-site-residues', 'onChange', { target: { value: `${first.chainId} ${first.number}-${first.number + 2}` } });
    page.fire('drawing-site-add', 'onClick');
    expect(page.commits).toEqual(['Named the site Gate on made-up']);
    const molecule = page.part('part-1');
    expect(molecule.type === 'molecule' && molecule.params.sites).toEqual([
      { id: 'site-1', name: 'Gate', residues: [0, 1, 2].map((i) => ({ chainId: first.chainId, number: first.number + i })) },
    ]);
    await page.until(() => page.find('drawing-site-site-1'));
    expect(page.text('drawing-site-site-1')).toContain(`Gate${first.chainId} ${first.number}-${first.number + 2}`);
    // the marker goes onto the site
    page.fire('drawing-part-part-3', 'onClick', {});
    await page.until(() => page.find('drawing-attach-site'));
    expect(page.find('drawing-attach-site')!.textContent).toContain('Gate (made-up)');
    page.fire('drawing-attach-site', 'onChange', { target: { value: 'part-1|site-1' } });
    const marker = page.part('part-3');
    expect(marker.attach).toMatchObject({ to: 'part-1', anchor: { kind: 'site', siteId: 'site-1' }, offsetMm: [0, 0] });
    expect(partAt(page.ws(), page.ill(), [marker.place.xMm, marker.place.yMm])).toBe('part-3');
    expect(partBox(molecule).x0 + molecule.place.xMm).toBeLessThan(marker.place.xMm);
    await page.until(() => page.text('drawing-attached') === 'Attached to the site Gate of made-up');
    // without the site, the marker is free where it is
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-site-remove-site-1'));
    page.fire('drawing-site-remove-site-1', 'onClick');
    const bare = page.part('part-1');
    expect(bare.type === 'molecule' && bare.params.sites).toBeUndefined();
    expect(page.part('part-3').attach).toBeUndefined();
    expect(page.part('part-3').place).toEqual(marker.place);
  });
});

// ---- in the figure page ---------------------------------------------------------------------------------

describe('the drawing page: what can be mirrored and made larger', () => {
  it('mirrors every kind of part that looks different in a mirror, and no text', () => {
    const of = (tool: PartTool): IllustrationPart => part(put(project(), tool, [40, 30]), 'part-1');
    for (const tool of ['rect', 'organelle', 'topology', 'domains', 'membrane', 'cell', 'strand', 'ions', 'line', 'arrow'] as PartTool[]) expect([tool, canFlip(of(tool))]).toEqual([tool, true]);
    for (const tool of ['label', 'marker', 'ion', 'timeline'] as PartTool[]) expect([tool, canFlip(of(tool))]).toEqual([tool, false]);
  });

  it('makes a modification larger by its corners, standing where it stands', () => {
    const made = addPtm(put(project(), 'rect', [40, 30]), ID, 'part-1', 'phosphate');
    const mark = part(made.workspace, made.partId) as Extract<IllustrationPart, { type: 'ptm' }>;
    expect(resizeHandles(mark)).toEqual(['nw', 'ne', 'se', 'sw']);
    const corner = handlePoint(mark, 'nw');
    const foot = mark.place;
    const larger = withResize(made.workspace, ID, made.partId, 'nw', [corner[0] + (corner[0] - foot.xMm), corner[1] + (corner[1] - foot.yMm)]);
    const now = part(larger, made.partId) as typeof mark;
    expect(now.params.sizeMm).toBeGreaterThan(mark.params.sizeMm * 1.3);
    close([now.place.xMm, now.place.yMm], [foot.xMm, foot.yMm], 1);
  });
});

describe('the drawing page: the texts and domains of a diagram', () => {
  const topology = (page: Opened): TopologyPart => page.part('part-1') as TopologyPart;
  const middle = (b: { x0: number; y0: number; x1: number; y1: number }): [number, number] => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const textAt = (page: Opened, key: string): Point2 => {
    const [x, y] = middle(topologyTextBoxes(topology(page).params).find((t) => t.key === key)!.box);
    return [topology(page).place.xMm + x, topology(page).place.yMm + y];
  };
  const diagram = (change: (p: TopologyPart['params']) => TopologyPart['params'] = (p) => p): SigCurveWorkspace => {
    const ws = put(project(), 'topology', [40, 30]);
    return changeDrawnPart(ws, ID, 'part-1', { params: topologyPatch(change((part(ws, 'part-1') as TopologyPart).params)) });
  };
  const selectDiagram = async (page: Opened): Promise<void> => {
    const layout = layoutTopology(topology(page).params);
    const [x, y] = middle(layout.helices[1]!.box);
    page.click(topology(page).place.xMm + x, topology(page).place.yMm + y);
    await page.selected('part-1');
  };

  it('drags one text to another place, chooses what it belongs to, and puts it back with a button', async () => {
    const page = await open(diagram());
    await selectDiagram(page);
    const first = layoutTopology(topology(page).params).helices[0]!;
    const key = `helix:${first.id}`;
    await page.until(() => page.find(`drawing-text-${key}`), 'the text to take hold of');
    const from = textAt(page, key);
    page.grab(`drawing-text-${key}`, from[0], from[1]);
    page.move(from[0] + 2, from[1] - 6);
    page.move(from[0] + 4, from[1] - 9);
    expect(page.commits).toEqual([]);
    page.up(from[0] + 4, from[1] - 9);
    expect(page.commits).toHaveLength(1);
    expect(page.commits[0]).toMatch(/^Moved the text /);
    close(textAt(page, key), [from[0] + 4, from[1] - 9], 1);
    // the diagram itself stayed
    expect(topology(page).place).toMatchObject({ xMm: 40, yMm: 30 });
    await page.until(() => page.pressed(`topology-piece-helix-${first.id}`) === 'true', 'the helix of the text chosen');
    page.fire('topology-text-home', 'onClick');
    await page.until(() => topology(page).params.textAt === undefined, 'the text back in its place');
    close(textAt(page, key), from, 2);
  });

  it('drags the label of a variant where the user wants it, in a turned and mirrored diagram as well', async () => {
    let id = '';
    const ws = diagram((p) => {
      const made = addTopologyMarker(p, { kind: 'helix', id: layoutTopology(p).helices[0]!.id, share: 0.5 }, { label: 'V57E' });
      id = made.id;
      return made.params;
    });
    const turned = changeDrawnPart(ws, ID, 'part-1', { place: { xMm: 40, yMm: 30, turnDeg: 90, flipped: true } });
    const page = await open(turned);
    page.key('a', { ctrlKey: true });
    await page.selected('part-1');
    await page.until(() => page.find(`drawing-text-marker:${id}`), 'the label to take hold of');
    const before = topologyTextBoxes(topology(page).params).find((t) => t.key === `marker:${id}`)!.box;
    page.grab(`drawing-text-marker:${id}`, 40, 20);
    page.move(46, 20);
    page.up(46, 20);
    expect(page.commits).toEqual(['Moved the text V57E']);
    const after = topologyTextBoxes(topology(page).params).find((t) => t.key === `marker:${id}`)!.box;
    // 6 mm to the right on the page are 6 mm up or down in a diagram on its side
    expect(Math.abs(after.y0 - before.y0)).toBeCloseTo(6, 1);
    expect(after.x0 - before.x0).toBeCloseTo(0, 1);
  });

  it('moves and resizes a domain, and Delete takes the domain away and not the diagram', async () => {
    let id = '';
    const page = await open(
      diagram((p) => {
        const made = addTopologyDomain(p, { name: 'Made up', at: 'n', link: true, share: 0.5 });
        id = made.id;
        return made.params;
      }),
    );
    await selectDiagram(page);
    const box = () => layoutTopology(topology(page).params).domains.find((d) => d.id === id)!.box;
    await page.until(() => page.find(`drawing-domain-${id}`), 'the domain to take hold of');
    const was = box();
    const [x, y] = middle(was);
    page.grab(`drawing-domain-${id}`, 40 + x, 30 + y);
    page.move(40 + x - 5, 30 + y + 4);
    page.up(40 + x - 5, 30 + y + 4);
    expect(page.commits).toEqual(['Moved Made up']);
    close(middle(box()), [x - 5, y + 4], 1);
    await page.until(() => page.find('drawing-domainknob') && page.find('topology-domain-fields'), 'its corner and its settings');
    const corner = box();
    page.grab('drawing-domainknob', 40 + corner.x1, 30 + corner.y1);
    page.move(40 + corner.x1 + 3, 30 + corner.y1 + 2);
    page.up(40 + corner.x1 + 3, 30 + corner.y1 + 2);
    expect(page.commits[1]).toBe('Resized Made up');
    expect(box().x1 - box().x0).toBeGreaterThan(corner.x1 - corner.x0 + 1);
    page.key('Delete');
    await page.until(() => topology(page).params.domains === undefined, 'the domain gone');
    expect(page.ill().parts).toHaveLength(1);
    expect(page.commits[2]).toBe('Took away Made up');
    await page.until(() => !page.find('topology-domain-fields'), 'its settings gone');
    page.key('Delete');
    await page.until(() => page.ill().parts.length === 0, 'the diagram gone');
  });

  it('adds a domain of the user on the loop that is chosen, and colors that loop alone', async () => {
    const page = await open(diagram());
    await selectDiagram(page);
    const loop = layoutTopology(topology(page).params).links.find((l) => l.kind === 'loop')!;
    page.fire(`topology-piece-link-${loop.id}`, 'onClick');
    await page.until(() => page.find('topology-link-color-hex'), 'the color of the loop');
    page.type('topology-link-color-hex', '#c0392b');
    await page.until(() => JSON.stringify(topology(page).params).includes('#c0392b'), 'the loop colored');
    expect(layoutTopology(topology(page).params).links.filter((l) => l.color === '#c0392b').map((l) => l.id)).toEqual([loop.id]);
    page.fire('topology-domain-add-here', 'onClick');
    await page.until(() => topology(page).params.domains?.length === 1, 'the domain');
    expect(topology(page).params.domains![0]).toMatchObject({ at: loop.id, link: true });
    await page.until(() => page.find('topology-domain-name'), 'the settings of the domain');
    page.type('topology-domain-name', 'Made up');
    await page.until(() => topology(page).params.domains![0]!.name === 'Made up', 'its name');
  });

  it('writes all texts in one size and font, and one of them in another', async () => {
    const page = await open(diagram());
    await selectDiagram(page);
    page.type('topology-texts-size', '6.5');
    await page.until(() => topology(page).params.textLook?.sizePt === 6.5, 'the size of all texts');
    page.fire('drawing-text-end:n', 'onPointerDown', { clientX: 100, clientY: 100, button: 0, pointerId: 1 });
    page.fire('drawing-canvas', 'onPointerUp', { clientX: 100, clientY: 100, button: 0, pointerId: 1 });
    await page.until(() => page.find('topology-text-size') && !page.find('topology-piece-name'), 'the fields of the one text, in place of the helix');
    expect(page.commits).toHaveLength(1);
    page.type('topology-text-size', '12');
    await page.until(() => topology(page).params.textLooks?.['end:n']?.sizePt === 12, 'the size of one text');
    expect(topology(page).params.textLook).toEqual({ sizePt: 6.5 });
  });

  it('changes the lipids of the diagram and of a membrane on the page', async () => {
    const page = await open(diagram((p) => ({ ...p, membrane: { draw: 'lipids', thicknessMm: 4 } })));
    await selectDiagram(page);
    page.type('topology-lipids-tails-hex', '#7a9e5a');
    await page.until(() => topology(page).params.membrane?.lipids?.tailColor === '#7a9e5a', 'the tails colored');
    page.type('topology-lipids-second', '25');
    await page.until(() => topology(page).params.membrane?.lipids?.second?.percent === 25, 'a second lipid');
    await page.until(() => page.find('topology-lipids-second-color'), 'the color of the second lipid');
    page.type('topology-lipids-second', '0');
    await page.until(() => topology(page).params.membrane?.lipids?.second === undefined, 'one kind of lipid');
    const other = await open(put(project(), 'membrane', [40, 30]));
    other.click(40, 30);
    await other.selected('part-1');
    other.type('drawing-lipids-head', '1.2');
    await other.until(() => (other.part('part-1') as Extract<IllustrationPart, { type: 'membrane' }>).params.lipids?.headMm === 1.2, 'larger heads');
  });

  it('moves a text of a domain map', async () => {
    const page = await open(put(project({ widthMm: 120, heightMm: 60 }), 'domains', [60, 30]));
    page.key('a', { ctrlKey: true });
    await page.selected('part-1');
    const map = () => page.part('part-1') as Extract<IllustrationPart, { type: 'domains' }>;
    const text = domainMapTextBoxes(map().params).find((t) => t.role === 'domain')!;
    await page.until(() => page.find(`drawing-text-${text.key}`), 'the text to take hold of');
    page.grab(`drawing-text-${text.key}`, 60, 30);
    page.move(63, 24);
    page.up(63, 24);
    expect(page.commits).toEqual([`Moved the text ${text.text}`]);
    expect(domainMapTextBoxes(map().params).find((t) => t.key === text.key)!.box.y0 - text.box.y0).toBeCloseTo(-6, 1);
    await page.until(() => page.find('domain-text-size'), 'how this text is written');
  });
});

describe('the drawing page: keys while a window is in front', () => {
  it('leaves the drawing behind the library alone, and Escape closes the library', async () => {
    const page = await open(put(project(), 'rect', [40, 30]));
    page.click(40, 30);
    await page.selected('part-1');
    page.key('ArrowRight');
    await page.until(() => page.commits.length === 1, 'the part moved');
    page.fire('drawing-tool-library', 'onClick');
    await page.until(() => page.find('library-dialog'), 'the library');
    let stopped = 0;
    const more = { stopPropagation: () => void stopped++ };
    page.key('z', { ctrlKey: true, ...more });
    page.key('Delete', more);
    page.key('ArrowRight', more);
    expect(page.commits).toHaveLength(1);
    expect(page.steps()).toBe(1);
    expect(page.ill().parts).toHaveLength(1);
    // the program behind does not hear them either
    expect(stopped).toBe(2);
    // a field of the window keeps its own undo
    expect(page.key('z', { ctrlKey: true, target: { tagName: 'INPUT', closest: () => ({}) } }).prevented).toBe(false);
    page.key('Escape');
    await page.until(() => !page.find('library-dialog'), 'the library closed');
    page.key('z', { ctrlKey: true });
    await page.until(() => page.steps() === 0, 'the move undone');
  });
});

describe('the drawing page: a topology diagram', () => {
  const topology = (page: Opened): TopologyPart => page.part('part-1') as TopologyPart;
  /** A point of the diagram's own frame, on the page. */
  const onPage = (page: Opened, p: readonly [number, number]): Point2 => [topology(page).place.xMm + p[0], topology(page).place.yMm + p[1]];

  it('chooses the helix or the loop under a click, shows it on the sheet and in the side panel, and lets go beside it', async () => {
    const page = await open(put(project(), 'topology', [40, 30]));
    const layout = layoutTopology(topology(page).params);
    const second = layout.helices[1];
    const at = onPage(page, [(second.box.x0 + second.box.x1) / 2, (second.box.y0 + second.box.y1) / 2]);
    // one click selects the diagram and chooses the helix under it
    page.click(at[0], at[1]);
    await page.selected('part-1');
    await page.until(() => page.pressed(`topology-piece-helix-${second.id}`) === 'true', 'the helix chosen in the side panel');
    expect(page.find('drawing-piecebox')).toBeDefined();
    expect(page.find('drawing-linkknob')).toBeUndefined();
    expect(page.find('topology-piece-name')).toBeDefined();
    expect(page.commits).toEqual([]);
    // a loop: it has a handle
    const loop = layout.links.find((l) => l.kind === 'loop')!;
    const top = onPage(page, topologyLinkHandle(topology(page).params, loop.id)!);
    page.click(top[0], top[1]);
    await page.until(() => page.pressed(`topology-piece-link-${loop.id}`) === 'true', 'the loop chosen in the side panel');
    expect(page.pressed(`topology-piece-helix-${second.id}`)).toBe('false');
    expect(page.find('drawing-linkknob')).toBeDefined();
    expect(page.find('topology-link-size')).toBeDefined();
    // a button of the side panel chooses a piece as well, and the sheet follows
    page.fire(`topology-piece-helix-${second.id}`, 'onClick');
    await page.until(() => !page.find('drawing-linkknob'), 'the handle of the loop gone');
    expect(page.find('drawing-piecebox')).toBeDefined();
    // a click beside the diagram lets go of everything
    page.click(2, 2);
    await page.selected();
    expect(page.find('drawing-piecebox')).toBeUndefined();
    expect(page.commits).toEqual([]);
  });

  it('makes a loop longer by its handle: shown while the mouse is down, one step when it is let go', async () => {
    const page = await open(put(project(), 'topology', [40, 30]));
    const loop = layoutTopology(topology(page).params).links.find((l) => l.kind === 'loop')!;
    const before = topologyLinkSize(topology(page).params, loop.id);
    const knob = onPage(page, topologyLinkHandle(topology(page).params, loop.id)!);
    page.click(knob[0], knob[1]);
    await page.until(() => page.find('drawing-linkknob'), 'the handle of the loop');
    // away from the membrane: outside is above, inside below
    const away = loop.side === 'outside' ? -1 : 1;
    page.grab('drawing-linkknob', knob[0], knob[1]);
    page.move(knob[0], knob[1] + away * 3);
    expect(page.commits).toEqual([]);
    page.up(knob[0], knob[1] + away * 3);
    expect(page.commits).toEqual(['Changed a loop of Topology']);
    const after = topologyLinkSize(topology(page).params, loop.id);
    expect(after).toBeGreaterThan(before + 2);
    // the handle is where the mouse let go
    expect(onPage(page, topologyLinkHandle(topology(page).params, loop.id)!)[1]).toBeCloseTo(knob[1] + away * 3, 1);
    await page.until(() => page.find('topology-link-size')?.value === after.toFixed(3), 'the length in the side panel');
    // and back with undo
    page.fire('drawing-undo', 'onClick');
    await page.until(() => topologyLinkSize(topology(page).params, loop.id) === before, 'the loop as it was');
  });

  it('never changes the page for the diagram: more repeats reach over the edge and are told once, a ready diagram is made to fit, a move says nothing', async () => {
    const page = await open(put(project({ widthMm: 90, heightMm: 50 }), 'topology', [45, 25]));
    const size = (): number[] => [page.ill().widthMm, page.ill().heightMm];
    const first = partPageBox(topology(page));
    expect(first.x0).toBeGreaterThan(0);
    expect(first.x1).toBeLessThan(90);
    page.click(45, 25);
    await page.until(() => page.find('topology-repeats'), 'the Topology section');
    page.type('topology-repeats', '4');
    await page.until(() => topologyNumbers(topology(page).params).repeats === 4, 'four repeats');
    // the diagram is much wider than the page now; the page is as it was, and that is told
    const wide = partPageBox(topology(page));
    expect(wide.x1 - wide.x0).toBeGreaterThan(90);
    expect(size()).toEqual([90, 50]);
    expect(page.commits).toHaveLength(1);
    await page.until(() => page.notes.length === 1, 'the note');
    expect(page.notes).toEqual(['Topology is now larger than the page. The page is as it was: resize it by its handles, or use Fit page to parts']);
    // one more change while it is over the edge already: not told again
    page.type('topology-repeats', '3');
    await page.until(() => topologyNumbers(topology(page).params).repeats === 3, 'three repeats');
    expect(size()).toEqual([90, 50]);
    expect(page.notes).toHaveLength(1);
    // a ready diagram is made to fit on the page, which stays
    page.fire('topology-start', 'onChange', { target: { value: 'seven' } });
    await page.until(() => topology(page).params.elements.length === 7, 'the seven-helix diagram');
    expect(size()).toEqual([90, 50]);
    const ready = partPageBox(topology(page));
    expect(ready.x0).toBeGreaterThanOrEqual(1 - 0.06);
    expect(ready.y0).toBeGreaterThanOrEqual(1 - 0.06);
    expect(ready.x1).toBeLessThanOrEqual(89 + 0.06);
    expect(ready.y1).toBeLessThanOrEqual(49 + 0.06);
    // a ready diagram that is too large for the page is made smaller to fit on it, which is told
    page.fire('topology-start', 'onChange', { target: { value: 'four-by-six' } });
    await page.until(() => topologyNumbers(topology(page).params).repeats === 4 && page.notes.length === 2, 'four repeats of six helices, and the note');
    expect(size()).toEqual([90, 50]);
    const large = partPageBox(topology(page));
    expect(large.x0).toBeGreaterThanOrEqual(1 - 0.06);
    expect(large.x1).toBeLessThanOrEqual(89 + 0.06);
    expect(large.x1 - large.x0).toBeGreaterThan(80);
    expect(page.notes[1]).toBe('Topology was made to fit on the page. The page is as it was: resize it by its handles, or use Fit page to parts');
    // a part that is moved past the edge by hand leaves the page alone, and nothing is told
    const [x, y] = [(large.x0 + large.x1) / 2, (large.y0 + large.y1) / 2];
    page.down(x, y - 4);
    page.move(x + 60, y - 4);
    page.up(x + 60, y - 4);
    expect(page.commits[page.commits.length - 1]).toBe('Moved Topology');
    expect(partPageBox(topology(page)).x1).toBeGreaterThan(90);
    expect(size()).toEqual([90, 50]);
    expect(page.notes).toHaveLength(2);
  });
});

/** The choices of a select, as they are written. */
const optionsOf = (page: Opened, testId: string): string[] => page.find(testId)!.options.map((o) => o.textContent);
/** The choice of a select that is on. */
const chosenOf = (page: Opened, testId: string): string | undefined => page.find(testId)!.options.find((o) => o.selected)?.textContent;

describe('the drawing page: a domain map', () => {
  const map = (page: Opened, id = 'part-1'): DomainMapPart => page.part(id) as DomainMapPart;
  /** A made-up entry in the flat text form: two domains and a site. */
  const ENTRY = ['ID   MADE_UPKIN              Reviewed;         820 AA.', 'AC   X0MADE9;', 'DE   RecName: Full=Made-up receptor kinase;', 'FT   DOMAIN          40..130', 'FT                   /note="Ig-like"', 'FT   DOMAIN          420..700', 'FT                   /note="Protein kinase"', 'FT   MOD_RES         505', 'FT                   /note="Phosphotyrosine"', 'SQ   SEQUENCE   820 AA;', '//', ''].join('\n');

  it('is set in the side panel: domains, marks and what is written; a bar longer than the page takes the page along', async () => {
    const page = await open(put(project(), 'domains', [40, 30]));
    page.click(40, 30);
    await page.until(() => page.find('domain-add'), 'the Domain map section');
    expect([page.find('domain-first')!.value, page.find('domain-last')!.value, page.find('domain-width')!.value]).toEqual(['1', '600', '70.000']);
    page.fire('domain-add', 'onClick');
    await page.until(() => map(page).params.domains.length === 3 && page.find('domain-d3-name'), 'a third domain');
    page.type('domain-d3-name', 'Kinase');
    await page.until(() => map(page).params.domains[2].name === 'Kinase');
    page.type('domain-d3-from', '500');
    await page.until(() => map(page).params.domains[2].from === 500);
    page.fire('domain-d3-shape', 'onClick');
    await page.until(() => map(page).params.domains[2].shape === 'oval');
    page.type('domain-mark-at', '88');
    await page.until(() => map(page).params.markers?.length === 1 && page.find('domain-mark-m1-label'), 'a mark');
    expect(map(page).params.markers![0]).toMatchObject({ residue: 88, mark: 'dot' });
    page.type('domain-mark-m1-label', 'G88R');
    await page.until(() => map(page).params.markers![0].label === 'G88R');
    expect(page.commits.slice(-2)).toEqual(['Mark at residue 88', 'Mark labeled']);
    // what is written
    page.fire('domain-numbers', 'onChange', { target: { value: 'ends' } });
    await page.until(() => map(page).params.names?.numbers === 'ends');
    page.fire('domain-names', 'onChange', { target: { checked: false } });
    await page.until(() => map(page).params.names?.domains === false);
    page.fire('domain-names', 'onChange', { target: { checked: true } });
    await page.until(() => map(page).params.names?.domains === undefined);
    page.fire('domain-numbers', 'onChange', { target: { value: 'all' } });
    await page.until(() => map(page).params.names === undefined, 'nothing kept of what is written by default');
    // the labels of the marks can be left out as a whole
    page.fire('domain-mark-names', 'onChange', { target: { checked: false } });
    await page.until(() => map(page).params.names?.marks === false);
    page.fire('domain-mark-names', 'onChange', { target: { checked: true } });
    await page.until(() => map(page).params.names === undefined);
    // a longer bar than the page holds: the page, and the figure with it, stay as they are
    expect(page.ill().widthMm).toBe(80);
    page.type('domain-width', '120');
    await page.until(() => map(page).params.widthMm === 120);
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([80, 60]);
    page.fire('domain-d1-remove', 'onClick');
    await page.until(() => map(page).params.domains.length === 2);
    page.fire('domain-mark-m1-remove', 'onClick');
    await page.until(() => map(page).params.markers === undefined);
  });

  it('marks typed variants by class, with a key that can count, and writes the labels as it is told', async () => {
    const page = await open(put(project({ widthMm: 120, heightMm: 70 }), 'domains', [60, 35]));
    page.click(60, 35);
    await page.until(() => page.find('domain-class-add'), 'the Variants section');
    expect(page.find('domain-variant-typed')).toBeUndefined();
    page.fire('domain-class-add', 'onClick');
    await page.until(() => map(page).params.variantClasses?.length === 1 && page.find('domain-variant-typed'), 'a class and the place to type');
    expect(map(page).params.variantClasses![0]).toMatchObject({ id: 'v1', name: 'Loss of function', mark: 'star' });
    page.fire('domain-variant-typed', 'onChange', { target: { value: 'V57E, V57G nope' } });
    await page.until(() => page.find('domain-variant-add')?.hasAttribute('disabled') === false, 'the Mark button ready');
    page.fire('domain-variant-add', 'onClick');
    await page.until(() => map(page).params.markers?.length === 2, 'two variants on the map');
    expect(page.commits.slice(-1)).toEqual(['2 variants marked']);
    expect(map(page).params.markers!.map((m) => [m.residue, m.label, m.variantClass])).toEqual([[57, 'V57E', 'v1'], [57, 'V57G', 'v1']]);
    await page.until(() => page.find('domain-variant-problem'), 'what could not be read');
    expect(page.text('domain-variant-problem')).toContain('“nope” is not read as a variant');
    // the key counts when that is asked for, and can be left out
    await page.until(() => page.find('domain-variant-counts'));
    page.fire('domain-variant-counts', 'onChange', { target: { checked: true } });
    await page.until(() => map(page).params.variantKey === 'counts');
    page.fire('domain-variant-key', 'onChange', { target: { checked: false } });
    await page.until(() => map(page).params.variantKey === false && !page.find('domain-variant-counts'), 'no key, and no numbers to ask for');
    page.fire('domain-variant-key', 'onChange', { target: { checked: true } });
    await page.until(() => map(page).params.variantKey === undefined);
    // how the labels are written
    page.fire('domain-mark-labels', 'onChange', { target: { value: 'upright' } });
    await page.until(() => map(page).params.markLabels === 'upright');
    page.fire('domain-mark-labels', 'onChange', { target: { value: 'auto' } });
    await page.until(() => map(page).params.markLabels === undefined);
    // a variant shows its class and not a mark of its own; taken out of the class it is a mark by hand again
    await page.until(() => page.find('domain-mark-m1-class'));
    expect(page.find('domain-mark-m1-mark')).toBeUndefined();
    page.fire('domain-mark-m1-class', 'onChange', { target: { value: '' } });
    await page.until(() => map(page).params.markers![0].variantClass === undefined && page.find('domain-mark-m1-mark'), 'a mark by hand');
    // the page stayed as it was through all of it
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([120, 70]);
  });

  it('gets the entry from UniProt by its accession once internet access is turned on, and sends nothing but the accession', async () => {
    let start = changeIllustration(project(), ID, { widthMm: 140, heightMm: 120 });
    start = put(start, 'domains', [70, 100]);
    const page = await open(start);
    page.click(70, 100);
    await page.until(() => page.find('domain-uniprot-online-off'), 'the note that internet access is off');
    expect(page.text('domain-uniprot-online-off')).toContain('Internet access is off.');
    expect(page.text('domain-uniprot-online-off')).toContain('sends nothing but the accession you type, to rest.uniprot.org');
    expect(page.find('domain-uniprot-online-typed')).toBeUndefined();
    const fetched = vi.fn(async (_url: string, _how: unknown) => ({ ok: true, status: 200, url: '', text: async () => ENTRY }));
    vi.stubGlobal('fetch', fetched);
    page.fire('domain-uniprot-online-turn-on', 'onClick');
    await page.until(() => page.find('domain-uniprot-online-typed'), 'the box for the accession');
    expect(page.find('domain-uniprot-online-get')!.hasAttribute('disabled')).toBe(true);
    page.fire('domain-uniprot-online-typed', 'onChange', { target: { value: ' x0made9 ' } });
    await page.until(() => !page.find('domain-uniprot-online-get')!.hasAttribute('disabled'), 'the button');
    page.fire('domain-uniprot-online-get', 'onClick');
    await page.until(() => map(page).params.source?.accession === 'X0MADE9', 'the entry read');
    expect(fetched.mock.calls).toEqual([['https://rest.uniprot.org/uniprotkb/X0MADE9.txt', { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }]]);
    expect(page.text('domain-source')).toContain('(file X0MADE9.txt)');
    expect(page.commits[page.commits.length - 1]).toBe('Domains read from MADE_UPKIN');
    // the box is empty again; a wrong accession says so in plain words, and nothing is asked of the site
    await page.until(() => page.find('domain-uniprot-online-get')!.hasAttribute('disabled'), 'the box emptied');
    page.fire('domain-uniprot-online-typed', 'onChange', { target: { value: '../x' } });
    await page.until(() => !page.find('domain-uniprot-online-get')!.hasAttribute('disabled'), 'the button again');
    page.fire('domain-uniprot-online-get', 'onClick');
    await page.until(() => page.find('domain-uniprot-online-problem'), 'the problem');
    expect(page.text('domain-uniprot-online-problem')).toContain('Type a UniProt accession');
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('is filled in from a UniProt file with its sites to mark, and from a chain of a molecule on the same page', async () => {
    const read = readMoleculeFile({ name: 'made-up.pdb', text: SMALL_PDB });
    let start = changeIllustration(project(), ID, { widthMm: 140, heightMm: 120 });
    start = put(start, 'domains', [70, 100]);
    start = addMolecule(start, ID, read, defaultMoleculeParams(read), { place: { xMm: 70, yMm: 40 } }).workspace;
    const page = await open(start);
    page.click(70, 100);
    await page.until(() => page.find('domain-uniprot-open'), 'the Domain map section');
    expect(page.text('drawing-domains-uniprot')).toContain('Panelwise goes online only when you ask it to.');
    // the entry of the protein comes first in the panel, setting the map up by hand after it
    const order = page.container.all().map((n) => n.getAttribute('data-testid'));
    expect(order.indexOf('drawing-domains-uniprot')).toBeGreaterThan(-1);
    expect(order.indexOf('drawing-domains-uniprot')).toBeLessThan(order.indexOf('drawing-kind-domains'));
    expect(page.text('drawing-domains-uniprot')).toContain('Start with your protein');
    page.fire('domain-uniprot-input', 'onChange', { target: { files: [new File([ENTRY], 'made-up.txt')], value: '' } });
    await page.until(() => map(page).params.source?.accession === 'X0MADE9' && page.find('domain-site-505'), 'the entry read');
    expect(map(page).params).toMatchObject({ first: 1, last: 820, widthMm: 70, domains: [{ name: 'Ig-like', from: 40, to: 130 }, { name: 'Protein kinase', from: 420, to: 700 }] });
    expect(page.text('domain-source')).toContain('X0MADE9 · MADE_UPKIN · Made-up receptor kinase (file made-up.txt).');
    expect(page.findAll('domain-uniprot-note').map((n) => n.textContent)).toEqual(['Made-up receptor kinase: 820 residues, 2 domains read from made-up.txt.']);
    expect(page.commits[page.commits.length - 1]).toBe('Domains read from MADE_UPKIN');
    page.fire('domain-site-505', 'onClick');
    await page.until(() => map(page).params.markers?.length === 1, 'the site marked');
    expect(map(page).params.markers![0]).toMatchObject({ residue: 505, label: 'Phosphotyrosine 505' });
    // a file that is something else says so, and nothing is stored
    const steps = page.commits.length;
    page.fire('domain-uniprot-input', 'onChange', { target: { files: [new File(['These are my notes.'], 'notes.txt')], value: '' } });
    await page.until(() => page.find('domain-problem'), 'the problem');
    expect(page.text('domain-problem')).toContain('This file is not a UniProt entry');
    expect(page.commits).toHaveLength(steps);
    // the chains of the molecule on the page
    const chains = optionsOf(page, 'domain-molecule-chain');
    expect(chains).toEqual(['made-up: chain A', 'made-up: chain B']);
    page.fire('domain-molecule-chain', 'onChange', { target: { value: 'part-2|B' } });
    await page.until(() => chosenOf(page, 'domain-molecule-chain') === 'made-up: chain B', 'chain B chosen');
    page.fire('domain-molecule-use', 'onClick');
    await page.until(() => map(page).params.source === undefined && map(page).params.markers === undefined, 'the map of the chain');
    const molecule = page.part('part-2') as MoleculePart;
    const numbers = moleculeStructure(page.ws(), molecule).residues.filter((r) => r.chainId === 'B' && r.chain >= 0).map((r) => r.number);
    expect([map(page).params.first, map(page).params.last]).toEqual([Math.min(...numbers), Math.max(...numbers)]);
    // the group that is the whole chain gives the bar its color
    expect(map(page).params.color).toBe(molecule.params.groups.find((g) => g.parts.some((r) => r.chainId === 'B'))!.color);
    expect(page.commits[page.commits.length - 1]).toBe('Domain map of made-up: chain B');
  });
});

describe('the drawing page: biology shapes', () => {
  it('sets a strand in the side panel: what it is, its width, the length of a turn and its colors', async () => {
    const page = await open(put(project(), 'strand', [25, 30], [55, 30]));
    const strand = (): StrandPart => page.part('part-1') as StrandPart;
    page.click(40, 30);
    await page.until(() => page.find('drawing-strand-kind'), 'the section of the strand');
    expect(optionsOf(page, 'drawing-strand-kind')).toEqual(['DNA', 'RNA', 'Actin filament', 'Microtubule']);
    expect([page.find('drawing-strand-width')!.value, page.find('drawing-strand-pitch')!.value]).toEqual(['3.000', '7.800']);
    expect(page.find('drawing-strand-color2')).toBeDefined();
    page.fire('drawing-strand-kind', 'onChange', { target: { value: 'actin' } });
    await page.until(() => strand().params.kind === 'actin');
    expect(strand()).toMatchObject({ name: 'Actin filament', params: { widthMm: 2.4 } });
    expect(page.commits).toEqual(['DNA as Actin filament']);
    await page.until(() => !page.find('drawing-strand-color2'), 'one color for actin');
    page.type('drawing-strand-width', '4');
    await page.until(() => strand().params.widthMm === 4);
    page.type('drawing-strand-pitch', '12');
    await page.until(() => strand().params.pitchMm === 12);
    // a microtubule has no turn to set; the width that was set by hand stays
    page.fire('drawing-strand-kind', 'onChange', { target: { value: 'microtubule' } });
    await page.until(() => strand().params.kind === 'microtubule' && !page.find('drawing-strand-pitch'));
    expect([strand().name, strand().params.widthMm]).toEqual(['Microtubule', 4]);
    expect(strand().params.pitchMm).toBeUndefined();
  });

  it('sets an organelle in the side panel: which one, its size and its color', async () => {
    const page = await open(put(project(), 'organelle', [40, 30]));
    const organelle = (): OrganellePart => page.part('part-1') as OrganellePart;
    page.click(40, 30);
    await page.until(() => page.find('drawing-organelle-kind'), 'the section of the organelle');
    expect(optionsOf(page, 'drawing-organelle-kind')).toEqual(['Nucleus', 'Mitochondrion', 'Endoplasmic reticulum', 'Golgi']);
    page.fire('drawing-organelle-kind', 'onChange', { target: { value: 'mitochondrion' } });
    await page.until(() => organelle().params.kind === 'mitochondrion');
    expect(organelle()).toMatchObject({ name: 'Mitochondrion', params: { widthMm: 22, heightMm: 9.9 } });
    expect(page.commits).toEqual(['Nucleus as Mitochondrion']);
    page.type('drawing-organelle-height', '12');
    await page.until(() => organelle().params.heightMm === 12);
    page.type('drawing-organelle-width', '30');
    await page.until(() => organelle().params.widthMm === 30);
  });

  it('lets a cloud of ions thin out toward one side, and be even again', async () => {
    const page = await open(put(project(), 'ions', [40, 30]));
    const cloud = (): IonPart => page.part('part-1') as IonPart;
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-ion-thins'), 'the setting');
    expect(optionsOf(page, 'drawing-ion-thins')).toEqual(['No, even', 'Toward the right', 'Toward the left', 'Downward', 'Upward']);
    page.fire('drawing-ion-thins', 'onChange', { target: { value: 'down' } });
    await page.until(() => cloud().params.thins === 'down');
    expect(page.commits).toEqual(['Ions thins out']);
    page.fire('drawing-ion-thins', 'onChange', { target: { value: 'even' } });
    await page.until(() => cloud().params.thins === undefined);
  });
});

describe('the drawing page: ready protein shapes', () => {
  it('adds a shape with one click on its picture, and a click on the page adds the kind that was chosen last', async () => {
    const page = await open(project());
    await page.tool('protein');
    await page.until(() => page.find('drawing-protein-picker'), 'the protein shapes');
    expect(page.findAll('drawing-pick-protein-').map((n) => n.getAttribute('data-testid')!.slice('drawing-pick-protein-'.length))).toEqual([
      'gpcr', 'receptor', 'ligand-channel', 'transporter', 'pump', 'ion-channel', 'voltage-channel', 'rtk',
      'g-protein', 'kinase', 'kinase-complex', 'phosphatase', 'enzyme', 'gtpase', 'transcription-factor', 'scaffold',
      'e2', 'e3-ring', 'e3-hect', 'crl', 'proteasome', 'protease',
      'igg', 'fab', 'nanobody', 'barrel',
    ]);
    // in their groups, each with its name
    for (const group of ['In a membrane', 'Signaling and enzymes', 'Ubiquitin and breakdown', 'Antibodies and tags']) expect(page.text('drawing-protein-picker')).toContain(group);
    expect(page.find('drawing-pick-protein-e3-ring')!.getAttribute('title')).toBe('Add: RING E3 ligase');
    page.fire('drawing-pick-protein-igg', 'onClick');
    await page.until(() => page.ill().parts.length === 1);
    expect(page.part('part-1')).toMatchObject({ type: 'protein', name: 'Antibody (IgG)', params: { kind: 'igg', widthMm: PROTEIN_DEFAULTS.igg.widthMm } });
    expect(page.commits).toEqual(['Added an antibody (igg)']);
    await page.selected('part-1');
    // the shape is on the page, and the tool is put down
    expect(page.pressed('drawing-tool-select')).toBe('true');
    expect(page.find('drawing-protein-picker')).toBeUndefined();
    const at = page.part('part-1').place;
    expect(at.xMm).toBeGreaterThanOrEqual(0);
    expect(at.xMm).toBeLessThanOrEqual(80);
    // the tool again: a click on the page puts an antibody there, the kind chosen last
    await page.tool('protein');
    page.click(20, 15);
    await page.until(() => page.ill().parts.length === 2);
    expect(page.part('part-2')).toMatchObject({ type: 'protein', params: { kind: 'igg' }, place: { xMm: 20, yMm: 15 } });
    expect(page.steps()).toBe(2);
  });

  it('stands a receptor that is added over a membrane in that membrane, and one that is dropped on it', async () => {
    const page = await open(put(project(), 'membrane', [10, 30], [70, 30]));
    await page.tool('protein');
    page.click(30, 30);
    await page.until(() => page.ill().parts.length === 2);
    const receptor = (): ProteinPart => page.part('part-2') as ProteinPart;
    expect(receptor()).toMatchObject({ type: 'protein', params: { kind: 'gpcr' }, attach: { to: 'part-1', anchor: { kind: 'path' } } });
    expect(receptor().place.yMm).toBeCloseTo(30, 1);
    expect(page.steps()).toBe(1);
    await page.until(() => page.text('drawing-attached') === 'Sits in Membrane');
    expect(page.find('drawing-turn-over')).toBeDefined();
    const apart = (a: string, b: string): boolean => {
      const [p, q] = [partPageBox(page.part(a)), partPageBox(page.part(b))];
      return p.x1 <= q.x0 || p.x0 >= q.x1 || p.y1 <= q.y0 || p.y0 >= q.y1;
    };
    // a second receptor, picked from the pictures: into the membrane, beside the first and not past its end
    await page.tool('protein');
    page.fire('drawing-pick-protein-gpcr', 'onClick');
    await page.until(() => page.ill().parts.length === 3);
    expect(page.part('part-3')).toMatchObject({ params: { kind: 'gpcr' }, attach: { to: 'part-1', anchor: { kind: 'path' } } });
    expect(apart('part-3', 'part-2')).toBe(true);
    expect(partPageBox(page.part('part-3')).x1).toBeLessThanOrEqual(70);
    // an antibody has no place in a membrane: it goes to a free place beside it and is not attached
    await page.tool('protein');
    page.fire('drawing-pick-protein-igg', 'onClick');
    await page.until(() => page.ill().parts.length === 4);
    expect(page.part('part-4').attach).toBeUndefined();
    for (const id of ['part-1', 'part-2', 'part-3']) expect(apart('part-4', id), id).toBe(true);
    // one more receptor: the antibody may be in its way above the membrane, and it still goes into the membrane
    await page.tool('protein');
    page.fire('drawing-pick-protein-receptor', 'onClick');
    await page.until(() => page.ill().parts.length === 5);
    expect(page.part('part-5').attach).toMatchObject({ to: 'part-1' });
    expect(apart('part-5', 'part-2') && apart('part-5', 'part-3')).toBe(true);
    expect(page.commits).toEqual(['Added a seven-helix receptor', 'Added a seven-helix receptor', 'Added an antibody (igg)', 'Added a single-pass receptor']);
  });

  it('is set in the side panel: which shape, its form, its size and its color', async () => {
    const page = await open(put(project(), 'protein', [40, 30]));
    const shape = (): ProteinPart => page.part('part-1') as ProteinPart;
    page.click(40, 30);
    await page.until(() => page.find('drawing-protein-kind'), 'the section of the protein shape');
    expect(optionsOf(page, 'drawing-protein-kind')).toEqual([
      'Seven-helix receptor', 'Single-pass receptor', 'Ligand-gated channel', 'Transporter', 'Pump', 'Ion channel', 'Voltage-gated channel', 'Receptor tyrosine kinase',
      'G protein', 'Kinase', 'Kinase with a regulatory subunit', 'Phosphatase', 'Enzyme', 'Small GTPase', 'Transcription factor', 'Scaffold protein',
      'E2 enzyme', 'RING E3 ligase', 'HECT E3 ligase', 'Cullin-RING ligase', 'Proteasome', 'Protease',
      'Antibody (IgG)', 'Fab', 'Nanobody', 'Fluorescent protein',
    ]);
    expect(page.find('drawing-protein-form')).toBeUndefined();
    page.fire('drawing-protein-kind', 'onChange', { target: { value: 'transporter' } });
    await page.until(() => shape().params.kind === 'transporter');
    expect(shape()).toMatchObject({ name: 'Transporter', params: { widthMm: PROTEIN_DEFAULTS.transporter.widthMm, heightMm: PROTEIN_DEFAULTS.transporter.heightMm } });
    expect(page.commits).toEqual(['Seven-helix receptor as Transporter']);
    await page.until(() => page.find('drawing-protein-form'), 'the form of a transporter');
    expect(optionsOf(page, 'drawing-protein-form')).toEqual(['Open to the outside', 'Open to the inside']);
    page.fire('drawing-protein-form', 'onChange', { target: { value: 'inward' } });
    await page.until(() => shape().params.form === 'inward');
    page.fire('drawing-protein-form', 'onChange', { target: { value: 'outward' } });
    await page.until(() => shape().params.form === undefined);
    page.type('drawing-protein-width', '22');
    await page.until(() => shape().params.widthMm === 22);
    page.type('drawing-protein-height', '18');
    await page.until(() => shape().params.heightMm === 18);
    // a fluorescent protein has its five colors as buttons
    expect(page.find('drawing-barrel-red')).toBeUndefined();
    page.fire('drawing-protein-kind', 'onChange', { target: { value: 'barrel' } });
    await page.until(() => shape().params.kind === 'barrel' && page.find('drawing-barrel-red'));
    expect(shape().params.form).toBeUndefined();
    page.fire('drawing-barrel-red', 'onClick');
    await page.until(() => shape().params.color === BARREL_COLORS[3]!.color);
    page.fire('drawing-barrel-green', 'onClick');
    await page.until(() => shape().params.color === undefined);
  });
});

describe('the drawing page: modifications of a protein', () => {
  const withAntibody = (): SigCurveWorkspace => {
    const ws = put(project(), 'protein', [40, 30]);
    return changeDrawnPart(ws, ID, 'part-1', { name: 'Antibody', params: { kind: 'igg', widthMm: PROTEIN_DEFAULTS.igg.widthMm, heightMm: PROTEIN_DEFAULTS.igg.heightMm } });
  };
  const marks = (page: Opened): PtmPart[] => page.ill().parts.filter((p): p is PtmPart => p.type === 'ptm');

  it('adds one with a click in the side panel, names its site there, and takes it away', async () => {
    const page = await open(withAntibody());
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-ptms'), 'the modifications of the selected part');
    expect(page.findAll('drawing-ptm-add-').map((n) => n.textContent)).toEqual(['P', 'Ub', 'Poly-Ub', 'SUMO', 'Ac', 'Me', 'Palmitoyl', 'Myristoyl', 'Prenyl', 'GPI', 'N-glycan', 'Complex', 'O-glycan', 'Other']);
    expect(page.find('drawing-ptm-list')).toBeUndefined();
    page.fire('drawing-ptm-add-phosphate', 'onClick');
    await page.until(() => marks(page).length === 1);
    expect(marks(page)[0]).toMatchObject({ id: 'part-2', name: 'Phosphate', params: { kind: 'phosphate' }, attach: { to: 'part-1', anchor: { kind: 'path' } } });
    expect(page.commits).toEqual(['Added phosphate to Antibody']);
    // the antibody stays selected, so the next one is one click too
    await page.selected('part-1');
    page.fire('drawing-ptm-add-poly-ubiquitin', 'onClick');
    await page.until(() => marks(page).length === 2);
    expect(marks(page)[1]).toMatchObject({ name: 'Poly-ubiquitin', params: { kind: 'ubiquitin', count: 4 } });
    page.fire('drawing-ptm-add-n-glycan-complex', 'onClick');
    await page.until(() => marks(page).length === 3);
    expect(marks(page)[2]!.params).toMatchObject({ kind: 'n-glycan', form: 'complex' });
    expect(page.steps()).toBe(3);
    // the marks do not lie on each other
    const feet = marks(page).map((m) => [m.place.xMm, m.place.yMm]);
    expect(Math.hypot(feet[0]![0]! - feet[1]![0]!, feet[0]![1]! - feet[1]![1]!)).toBeGreaterThan(2);
    // the list of what it carries: the site of one, and one taken away
    await page.until(() => page.findAll('drawing-ptm-open-').length === 3, 'the list of three');
    page.type('drawing-ptm-site-part-2', 'S845');
    await page.until(() => marks(page)[0]!.params.site === 'S845');
    page.fire('drawing-ptm-remove-part-3', 'onClick');
    await page.until(() => marks(page).length === 2);
    expect(page.commits.slice(-2)).toEqual(['Site named', 'Removed Poly-ubiquitin']);
    expect(marks(page).map((m) => m.id)).toEqual(['part-2', 'part-4']);
  });

  it('sets a selected modification: its kind, the length of a chain, its letters, its site, its size and its color', async () => {
    const page = await open(withAntibody());
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-ptm-add-ubiquitin'));
    page.fire('drawing-ptm-add-ubiquitin', 'onClick');
    await page.until(() => marks(page).length === 1);
    const mark = (): PtmPart => page.part('part-2') as PtmPart;
    await page.until(() => page.find('drawing-ptm-open-part-2'), 'the list of what it carries');
    page.fire('drawing-ptm-open-part-2', 'onClick');
    await page.selected('part-2');
    await page.until(() => page.find('drawing-kind-ptm'), 'the section of the modification');
    expect(optionsOf(page, 'drawing-ptm-kind')).toEqual(['Phosphate', 'Ubiquitin', 'SUMO', 'Acetyl', 'Methyl', 'Other mark', 'Palmitoyl', 'Myristoyl', 'Prenyl', 'GPI anchor', 'N-glycan', 'O-glycan']);
    page.type('drawing-ptm-count', '6');
    await page.until(() => mark().params.count === 6 && page.find('drawing-ptm-count')!.value === '6', 'a chain of six');
    expect(mark().name).toBe('Poly-ubiquitin');
    page.type('drawing-ptm-count', '1');
    await page.until(() => mark().params.count === undefined, 'one alone');
    expect(mark().name).toBe('Ubiquitin');
    page.type('drawing-ptm-site', 'K48');
    await page.until(() => mark().params.site === 'K48', 'the site');
    page.type('drawing-ptm-text', 'Ub*');
    await page.until(() => mark().params.text === 'Ub*', 'the letters');
    page.type('drawing-ptm-size', '4');
    await page.until(() => mark().params.sizeMm === 4, 'the size');
    // another kind: what only the old kind had is gone, the site stays
    page.fire('drawing-ptm-kind', 'onChange', { target: { value: 'n-glycan' } });
    await page.until(() => mark().params.kind === 'n-glycan', 'the kind');
    expect(mark()).toMatchObject({ name: 'N-glycan', params: { site: 'K48' } });
    expect(mark().params.text).toBeUndefined();
    await page.until(() => page.find('drawing-ptm-form') && !page.find('drawing-ptm-count') && !page.find('drawing-ptm-text') && !page.find('drawing-ptm-color'), 'the fields of a glycan');
    page.fire('drawing-ptm-form', 'onChange', { target: { value: 'high-mannose' } });
    await page.until(() => mark().params.form === 'high-mannose', 'the form');
    // a mark carries no marks of its own
    expect(page.find('drawing-ptms')).toBeUndefined();
  });

  it('has the Modification tool: with a part selected a click on a picture adds it; without, the next click on a part does, at that place', async () => {
    const page = await open(put(withAntibody(), 'ellipse', [15, 45]));
    await page.tool('ptm');
    await page.until(() => page.find('drawing-ptm-picker'), 'the modifications');
    expect(page.findAll('drawing-pick-ptm-')).toHaveLength(14);
    expect(page.text('drawing-ptm-picker-note')).toBe('Choose one, then click the protein, shape or molecule that carries it, at the place where it goes.');
    // nothing is selected: the choice waits for a click on a part
    page.fire('drawing-pick-ptm-sumo', 'onClick');
    await page.until(() => page.find('drawing-pick-ptm-sumo')!.getAttribute('class')!.includes(' on'), 'SUMO chosen');
    expect(page.ill().parts).toHaveLength(2);
    const oval = page.part('part-2');
    const box = partBox(oval);
    page.click(oval.place.xMm + box.x1 - 0.3, oval.place.yMm);
    await page.until(() => marks(page).length === 1);
    expect(marks(page)[0]).toMatchObject({ name: 'SUMO', attach: { to: 'part-2' } });
    expect(marks(page)[0]!.place.xMm).toBeCloseTo(oval.place.xMm + box.x1, 0);
    expect(page.commits).toEqual(['Added sumo to Ellipse']);
    await page.selected('part-3');
    // a click beside every part adds nothing, and says what to click
    await page.tool('ptm');
    page.click(70, 5);
    expect(marks(page)).toHaveLength(1);
    expect(page.notes[page.notes.length - 1]).toBe('Click the protein, shape or molecule that carries the modification');
    // with the antibody selected, a click on a picture adds that one to it
    page.fire('drawing-tool-select', 'onClick');
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.selected('part-1');
    await page.tool('ptm');
    await page.until(() => page.text('drawing-ptm-picker-note').startsWith('Click one to add it to Antibody'));
    page.fire('drawing-pick-ptm-phosphate', 'onClick');
    await page.until(() => marks(page).length === 2);
    expect(marks(page)[1]).toMatchObject({ name: 'Phosphate', attach: { to: 'part-1' } });
  });

  it('moves, copies and deletes the modifications with their protein', async () => {
    const page = await open(withAntibody());
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-ptm-add-phosphate'));
    page.fire('drawing-ptm-add-phosphate', 'onClick');
    await page.until(() => marks(page).length === 1);
    const before = marks(page)[0]!.place;
    // the arrow keys move the antibody: the phosphate goes along
    page.key('ArrowRight', { shiftKey: true });
    await page.until(() => page.part('part-1').place.xMm === 41);
    expect(marks(page)[0]!.place.xMm).toBeCloseTo(before.xMm + 1, 2);
    page.fire('drawing-duplicate', 'onClick');
    await page.until(() => marks(page).length === 2);
    const copy = page.ill().parts.find((p) => p.type === 'protein' && p.id !== 'part-1')!;
    expect(marks(page)[1]!.attach!.to).toBe(copy.id);
    // the copy is selected: Delete takes it and its phosphate, and leaves the first
    page.key('Delete');
    await page.until(() => page.ill().parts.length === 2);
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-1', 'part-2']);
  });

  /** An antibody with one phosphate on it, the antibody selected. */
  const withPhosphate = async (): Promise<Opened> => {
    const page = await open(withAntibody());
    page.fire('drawing-part-part-1', 'onClick', {});
    await page.until(() => page.find('drawing-ptm-add-phosphate'));
    page.fire('drawing-ptm-add-phosphate', 'onClick');
    await page.until(() => marks(page).length === 1);
    return page;
  };

  it('copies a protein and its modification once when both are selected, by Ctrl+D and by the button', async () => {
    const page = await withPhosphate();
    // everything: the antibody and its phosphate
    page.key('a', { ctrlKey: true });
    await page.selected('part-1', 'part-2');
    page.key('d', { ctrlKey: true });
    await page.until(() => page.ill().parts.length > 2);
    expect(page.ill().parts.map((p) => p.type)).toEqual(['protein', 'ptm', 'protein', 'ptm']);
    expect(marks(page).map((m) => m.attach?.to)).toEqual(['part-1', 'part-3']);
    expect(page.commits[page.commits.length - 1]).toBe('Duplicated 2 parts');
    // the pair that was made is selected, and the button copies it the same way
    await page.selected('part-3', 'part-4');
    await page.until(() => page.find('drawing-duplicate'), 'the button for several parts');
    page.fire('drawing-duplicate', 'onClick');
    await page.until(() => page.ill().parts.length > 4);
    expect(page.ill().parts.map((p) => p.type)).toEqual(['protein', 'ptm', 'protein', 'ptm', 'protein', 'ptm']);
    expect(marks(page).map((m) => m.attach?.to)).toEqual(['part-1', 'part-3', 'part-5']);
    // no two marks lie on each other
    expect(new Set(marks(page).map((m) => `${m.place.xMm} ${m.place.yMm}`)).size).toBe(3);
    // each copy is one step: undone, redone, and the copy deleted as a pair
    const steps = page.steps();
    page.key('z', { ctrlKey: true });
    expect(page.ill().parts).toHaveLength(4);
    page.key('y', { ctrlKey: true });
    expect(page.ill().parts).toHaveLength(6);
    expect(page.steps()).toBe(steps);
    await page.selected('part-5', 'part-6');
    page.key('Delete');
    await page.until(() => page.ill().parts.length === 4);
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-1', 'part-2', 'part-3', 'part-4']);
  });

  it('fits the page around the name of a site too', async () => {
    const page = await withPhosphate();
    await page.until(() => page.find('drawing-ptm-site-part-2'), 'the field for the site');
    page.type('drawing-ptm-site-part-2', 'S845');
    await page.until(() => marks(page)[0]!.params.site === 'S845');
    page.fire('drawing-fit-page', 'onClick');
    await page.until(() => page.commits[page.commits.length - 1] === 'Fitted the page to its parts');
    const d = page.ill();
    const name = ptmSiteText(marks(page)[0]!)!;
    // a whole millimeter of page on every side of the name (places are kept to a thousandth)
    expect(name.at[0] - name.widthMm / 2).toBeGreaterThanOrEqual(1 - 2e-3);
    expect(name.at[1] - name.heightMm / 2).toBeGreaterThanOrEqual(1 - 2e-3);
    expect(name.at[0] + name.widthMm / 2).toBeLessThanOrEqual(d.widthMm - 1 + 2e-3);
    expect(name.at[1] + name.heightMm / 2).toBeLessThanOrEqual(d.heightMm - 1 + 2e-3);
    // and no more page than what is drawn needs
    const ink = d.parts.map((p) => partInkBox(p));
    expect(Math.min(...ink.map((b) => b.x0))).toBeCloseTo(1, 2);
    expect(Math.min(...ink.map((b) => b.y0))).toBeCloseTo(1, 2);
    expect(Math.max(...ink.map((b) => b.x1))).toBeCloseTo(d.widthMm - 1, 2);
    expect(Math.max(...ink.map((b) => b.y1))).toBeCloseTo(d.heightMm - 1, 2);
    // the page is larger than the boxes of the parts alone would make it
    const plain = d.parts.map((p) => partPageBox(p));
    const [w, h] = [Math.max(...plain.map((b) => b.x1)) - Math.min(...plain.map((b) => b.x0)) + 2, Math.max(...plain.map((b) => b.y1)) - Math.min(...plain.map((b) => b.y0)) + 2];
    expect(d.widthMm * d.heightMm).toBeGreaterThan(w * h + 1);
    page.fire('drawing-fit-page', 'onClick');
    expect(page.notes[page.notes.length - 1]).toBe('The page fits its parts already');
  });

  it('hides a modification with its protein, says so in the list, and brings it back as it was', async () => {
    const page = await withPhosphate();
    await page.until(() => page.find('drawing-eye-part-2'), 'the phosphate in the list');
    expect(page.find('drawing-eye-part-1')!.getAttribute('title')).toBe('Hide, with its modifications');
    expect(page.find('drawing-eye-part-2')!.getAttribute('title')).toBe('Hide');
    const mark = marks(page)[0]!;
    const turn = ((mark.place.turnDeg ?? 0) * Math.PI) / 180;
    const body: [number, number] = [mark.place.xMm + Math.sin(turn) * 0.7 * mark.params.sizeMm, mark.place.yMm - Math.cos(turn) * 0.7 * mark.params.sizeMm];
    page.fire('drawing-eye-part-1', 'onClick');
    await page.until(() => page.find('drawing-eye-part-1')?.getAttribute('aria-label') === 'Show Antibody');
    // the phosphate keeps its own setting; the list says what hides it, and its own eye waits for the antibody
    expect(page.part('part-2').hidden).toBeUndefined();
    await page.until(() => page.find('drawing-eye-part-2')?.getAttribute('aria-label') === 'Phosphate is hidden with Antibody');
    expect(page.find('drawing-eye-part-2')!.hasAttribute('disabled')).toBe(true);
    expect(page.find('drawing-eye-part-2')!.getAttribute('title')).toBe('Hidden with Antibody. Show Antibody to see it again');
    // nothing to click on where it stood, and nothing for Ctrl+A to take
    page.key('Escape');
    await page.selected();
    page.click(body[0], body[1]);
    await pause(20);
    expect(page.chosen()).toEqual([]);
    page.key('a', { ctrlKey: true });
    await pause(20);
    expect(page.chosen()).toEqual([]);
    // back with the antibody
    page.fire('drawing-eye-part-1', 'onClick');
    await page.until(() => page.find('drawing-eye-part-2')?.getAttribute('aria-label') === 'Hide Phosphate');
    expect(page.find('drawing-eye-part-2')!.hasAttribute('disabled')).toBe(false);
    page.click(body[0], body[1]);
    await page.selected('part-2');
    expect(page.commits.slice(-2)).toEqual(['Hid Antibody', 'Showed Antibody']);
  });
});

describe('the drawing page: shape math', () => {
  const oval = (ws: SigCurveWorkspace, at: Point2): SigCurveWorkspace => addDrawnPart(ws, ID, { ...defaultPart('ellipse', at), params: { shape: 'ellipse', widthMm: 14, heightMm: 8 } } as never).workspace;
  const off = (page: Opened, ...ids: string[]): boolean[] => ids.map((id) => page.find(`drawing-${id}`)!.hasAttribute('disabled'));
  const ALL = ['combine-join', 'combine-cut', 'combine-overlap', 'combine-exclude', 'divide', 'outline'];

  it('is in the bar above the page, each button with its name, and grayed until closed shapes are selected', async () => {
    const page = await open(put(oval(put(project(), 'rect', [30, 30]), [38, 30]), 'label', [70, 50]));
    expect(page.text('drawing-combine')).toBe('Shape mathUnionSubtractIntersectExcludeDivideOutline');
    expect(off(page, ...ALL)).toEqual([true, true, true, true, true, true]);
    expect(page.find('drawing-combine-join')!.getAttribute('title')).toContain('Select two or more closed shapes');
    // one shape: its outline can be drawn
    page.click(24, 30);
    await page.selected('part-1');
    expect(off(page, ...ALL)).toEqual([true, true, true, true, true, false]);
    page.click(44, 30, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    expect(off(page, ...ALL)).toEqual([false, false, false, false, false, false]);
    expect(page.find('drawing-combine-cut')!.getAttribute('title')).toBe(
      'Subtract: the other selected shapes are cut out of the one that was selected first. Selected together by a box: out of the one that lies farthest back. The new shape has the look of the one that was selected first.',
    );
    page.fire('drawing-combine-cut', 'onClick');
    await page.until(() => page.ill().parts.length === 2, 'one shape for the two');
    expect(page.ill().parts.map((p) => p.name)).toEqual(['Cut shape', 'Label']);
    expect(page.commits).toEqual(['Cut shapes out of another']);
    await page.selected('part-4');
    // a shape and a label: nothing to combine, and the buttons say why
    page.fire('drawing-part-part-3', 'onClick', { shiftKey: true });
    await page.selected('part-4', 'part-3');
    expect(off(page, ...ALL)).toEqual([true, true, true, true, true, true]);
    expect(page.find('drawing-combine-join')!.getAttribute('title')).toContain('Only closed shapes can be combined');
  });

  it('says so when the two shapes do not overlap, and leaves them as they are', async () => {
    const page = await open(put(put(project(), 'rect', [20, 20]), 'rect', [60, 40]));
    page.click(20, 20);
    page.click(60, 40, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    page.fire('drawing-combine-overlap', 'onClick');
    await page.until(() => page.notes.length === 1, 'the note');
    expect(page.notes).toEqual(['The two shapes do not overlap']);
    expect(page.ill().parts).toHaveLength(2);
    expect(page.commits).toEqual([]);
    // joined, they are one part of two pieces
    page.fire('drawing-combine-join', 'onClick');
    await page.until(() => page.ill().parts.length === 1);
    expect(page.ill().parts[0]).toMatchObject({ name: 'Joined shape', params: { shape: 'path' } });
    expect(page.commits).toEqual(['Joined shapes']);
  });

  it('joins three shapes at once, leaves out what two cover, divides two into their pieces and draws an outline', async () => {
    const three = (): SigCurveWorkspace => put(put(put(project(), 'rect', [20, 30]), 'rect', [32, 30]), 'rect', [44, 30]);
    /** Selects the parts that lie at these places of the row, one after another. */
    const pick = async (page: Opened, ...xs: number[]): Promise<void> => {
      for (const [i, x] of xs.entries()) {
        page.click(x, 30, i ? { shiftKey: true } : {});
        await page.until(() => page.chosen().length === i + 1, `${i + 1} selected`);
      }
    };
    // three rectangles of 16 by 10 in a row, each 12 on from the last: one of 40 by 10
    const joined = await open(three());
    await pick(joined, 14, 32, 50);
    joined.fire('drawing-combine-join', 'onClick');
    await joined.until(() => joined.ill().parts.length === 1, 'one shape for the three');
    const box = partPageBox(joined.ill().parts[0]);
    close([box.x0, box.y0, box.x1, box.y1], [12, 25, 52, 35]);
    root!.unmount();
    root = null;
    // two of them without the strip they share
    const excluded = await open(three());
    await pick(excluded, 14, 32);
    excluded.fire('drawing-combine-exclude', 'onClick');
    await excluded.until(() => excluded.ill().parts.length === 2, 'one shape for the two');
    expect(excluded.ill().parts.map((p) => p.name)).toEqual(['Excluded shape', 'Rectangle']);
    expect(excluded.commits).toEqual(['Left out the overlap of shapes']);
    // the strip both covered is empty now; what only one of them covered is still there
    const made = excluded.ill().parts[0].id;
    expect(partAt(excluded.ws(), excluded.ill(), [26, 30])).toBeNull();
    expect([14, 32].map((x) => partAt(excluded.ws(), excluded.ill(), [x, 30]))).toEqual([made, made]);
    expect(partAt(excluded.ws(), excluded.ill(), [50, 30])).toBe('part-3');
    root!.unmount();
    root = null;
    // two into their three pieces, all selected
    const divided = await open(three());
    await pick(divided, 14, 32);
    divided.fire('drawing-divide', 'onClick');
    await divided.until(() => divided.ill().parts.length === 4, 'three pieces for the two');
    expect(divided.ill().parts.map((p) => p.name)).toEqual(['Rectangle, piece', 'Overlap', 'Rectangle, piece', 'Rectangle']);
    expect(divided.commits).toEqual(['Divided two shapes into their pieces']);
    await divided.until(() => divided.chosen().length === 3, 'the three pieces selected');
    // the outline around all of it: one line on top, and the shapes stay
    await pick(divided, 14, 26, 32, 50);
    divided.fire('drawing-outline', 'onClick');
    await divided.until(() => divided.ill().parts.length === 5, 'the outline');
    const outline = divided.ill().parts[4];
    expect(outline).toMatchObject({ type: 'shape', name: 'Outline', style: { fill: 'none' }, params: { shape: 'path' } });
    const around = partPageBox(outline);
    close([around.x0, around.y0, around.x1, around.y1], [12, 25, 52, 35]);
    expect(divided.commits.slice(-1)).toEqual(['Drew the outline of shapes']);
    await divided.selected(outline.id);
  });
});

describe('the drawing page: more shapes', () => {
  it('has a gallery of ready shapes in groups: a shape is chosen there, and put on the page by a click or drawn out by a drag', async () => {
    const page = await open(project());
    await page.tool('shape');
    await page.until(() => page.find('drawing-shape-picker'), 'the gallery of shapes');
    expect(page.findAll('drawing-pick-shape-')).toHaveLength(READY_SHAPES.length);
    for (const group of ['Basic shapes', 'Block arrows', 'Stars and banners', 'Callouts', 'Flow chart', 'Signs and brackets', 'Gradients and flow']) expect(page.text('drawing-shape-picker')).toContain(group);
    expect(page.text('drawing-shape-picker-note')).toBe('Choose a shape, then click on the page, or drag to draw it at a size (Shift keeps its proportions). Chosen: Triangle');
    expect(page.pressed('drawing-pick-shape-triangle')).toBe('true');
    // choosing a shape adds nothing yet
    page.fire('drawing-pick-shape-star-5', 'onClick');
    await page.until(() => page.pressed('drawing-pick-shape-star-5') === 'true', 'the star chosen');
    expect(page.ill().parts).toHaveLength(0);
    const star = READY_SHAPES.find((s) => s.id === 'star-5')!;
    expect(page.text('drawing-shape-picker-note')).toContain(`Chosen: ${star.name}`);
    page.click(30, 20);
    await page.until(() => page.ill().parts.length === 1, 'the star');
    expect(page.part('part-1')).toMatchObject({ type: 'shape', name: star.name, place: { xMm: 30, yMm: 20 } });
    const usual = partPageBox(page.part('part-1'));
    close([usual.x1 - usual.x0, usual.y1 - usual.y0], [star.widthMm, star.heightMm], 1);
    await page.selected('part-1');
    await page.until(() => page.pressed('drawing-tool-select') === 'true', 'the tool put back');
    expect(page.find('drawing-shape-picker')).toBeUndefined();
    // the shape chosen last is kept; a drag draws the next one out to a box
    await page.tool('shape');
    await page.until(() => page.find('drawing-shape-picker'), 'the gallery again');
    expect(page.pressed('drawing-pick-shape-star-5')).toBe('true');
    page.fire('drawing-pick-shape-arrow-right', 'onClick');
    await page.until(() => page.pressed('drawing-pick-shape-arrow-right') === 'true', 'the arrow chosen');
    page.down(40, 30);
    page.move(50, 34);
    await page.until(() => page.find('drawing-resize-box'), 'the box of the shape that is drawn out');
    page.up(64, 40);
    await page.until(() => page.ill().parts.length === 2, 'the arrow');
    const arrow = partPageBox(page.part('part-2'));
    close([arrow.x0, arrow.y0, arrow.x1, arrow.y1], [40, 30, 64, 40], 1);
    // a shape that comes with a gradient: the fan that fades out
    await page.tool('shape');
    await page.until(() => page.find('drawing-shape-picker'), 'the gallery once more');
    page.fire('drawing-pick-shape-fan', 'onClick');
    await page.until(() => page.pressed('drawing-pick-shape-fan') === 'true', 'the fan chosen');
    page.click(20, 45);
    await page.until(() => page.ill().parts.length === 3, 'the fan');
    expect(page.part('part-3').style).toMatchObject({ fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 });
    expect(page.commits).toEqual([`Added a ${star.name.toLowerCase()}`, `Added ${/^[aeiou]/i.test(READY_SHAPES.find((s) => s.id === 'arrow-right')!.name) ? 'an' : 'a'} ${READY_SHAPES.find((s) => s.id === 'arrow-right')!.name.toLowerCase()}`, 'Added a fan that fades out']);
    // its side panel says what the gradient does, in plain words
    await page.selected('part-3');
    await page.until(() => page.find('drawing-fill-fade'), 'the rows of the gradient');
    expect(chosenOf(page, 'drawing-fill-run')).toBe('Round, from the left edge');
    expect(page.find('drawing-fill-end')!.value).toBe('0');
  });

  it('draws an ellipse out to a size, and with Shift a circle', async () => {
    const page = await open(project());
    await page.tool('ellipse');
    page.down(10, 10);
    page.move(20, 14);
    page.up(30, 18);
    expect(page.part('part-1')).toMatchObject({ place: { xMm: 20, yMm: 14 }, params: { shape: 'ellipse', widthMm: 20, heightMm: 8 } });
    await page.tool('ellipse');
    page.down(40, 20);
    page.move(50, 24, { shiftKey: true });
    page.up(60, 26, { shiftKey: true });
    expect(page.part('part-2')).toMatchObject({ place: { xMm: 50, yMm: 30 }, params: { shape: 'ellipse', widthMm: 20, heightMm: 20 } });
    expect(page.commits).toEqual(['Added an ellipse', 'Added an ellipse']);
  });
});

describe('the drawing page: a line drawn point by point, or by hand', () => {
  it('draws a freeform shape corner by corner; a click on the first corner closes it', async () => {
    const page = await open(project());
    await page.tool('freeform');
    page.click(20, 20);
    await page.until(() => page.find('drawing-trail'), 'the line so far');
    page.click(40, 20);
    page.click(40, 40);
    await page.until(() => page.findAll('drawing-trail-point-').length === 3, 'three corners');
    expect(page.ill().parts).toHaveLength(0);
    // Backspace takes the last corner back
    expect(page.key('Backspace').prevented).toBe(true);
    await page.until(() => page.findAll('drawing-trail-point-').length === 2, 'two corners');
    page.click(40, 40);
    page.click(20, 40);
    await page.until(() => page.findAll('drawing-trail-point-').length === 4, 'four corners');
    page.click(20, 20);
    await page.until(() => page.ill().parts.length === 1, 'the shape');
    expect(page.part('part-1')).toMatchObject({ type: 'shape', name: 'Freeform shape', place: { xMm: 30, yMm: 30 }, params: { shape: 'line', closed: true, points: [[-10, -10], [10, -10], [10, 10], [-10, 10]] } });
    expect(page.commits).toEqual(['Added a freeform shape']);
    await page.selected('part-1');
    await page.until(() => page.pressed('drawing-tool-select') === 'true', 'the tool put back');
    expect(page.find('drawing-trail')).toBeUndefined();
    // it is a closed shape like any other: it has a fill and can be combined
    expect(page.find('drawing-fill')).toBeDefined();
    expect(page.find('drawing-outline')!.hasAttribute('disabled')).toBe(false);
  });

  it('ends a freeform line by Enter, gives it up by Esc, and ends a curve by a second click on its last point', async () => {
    const page = await open(project());
    await page.tool('freeform');
    page.click(10, 10);
    page.click(30, 10);
    page.click(30, 30);
    await page.until(() => page.findAll('drawing-trail-point-').length === 3, 'three corners');
    expect(page.key('Enter').prevented).toBe(true);
    await page.until(() => page.ill().parts.length === 1, 'the line');
    expect(page.part('part-1')).toMatchObject({ name: 'Freeform line', params: { shape: 'line', points: [[-10, -10], [10, -10], [10, 10]] } });
    expect((page.part('part-1').params as { closed?: boolean }).closed).toBeUndefined();
    // Esc gives up the line that is being drawn, and nothing is added
    await page.tool('freeform');
    page.click(50, 10);
    page.click(60, 20);
    await page.until(() => page.findAll('drawing-trail-point-').length === 2, 'two corners');
    page.key('Escape');
    await page.until(() => !page.find('drawing-trail'), 'the line given up');
    expect(page.ill().parts).toHaveLength(1);
    // a curve through three points, ended by a second click on the last
    await page.tool('curve');
    page.click(10, 40);
    page.click(20, 50);
    page.click(30, 40);
    page.click(30, 40);
    await page.until(() => page.ill().parts.length === 2, 'the curve');
    expect(page.part('part-2')).toMatchObject({ type: 'shape', name: 'Curve', place: { xMm: 20, yMm: 45 }, params: { shape: 'curve', points: [[-10, -5], [0, 5], [10, -5]] } });
    expect(page.commits).toEqual(['Added a freeform line', 'Added a curve']);
  });

  it('draws by hand: the way of the pointer becomes a smooth line of few points, closed when it ends where it began', async () => {
    const page = await open(project());
    await page.tool('scribble');
    page.down(10, 30);
    for (let i = 1; i <= 60; i++) page.move(10 + i * 0.5, 30 + 6 * Math.sin(i / 8));
    await page.until(() => page.find('drawing-trail'), 'the line so far');
    expect(page.ill().parts).toHaveLength(0);
    page.up(40, 30 + 6 * Math.sin(60 / 8));
    await page.until(() => page.ill().parts.length === 1, 'the line');
    const line = page.part('part-1') as ShapePart;
    expect(line).toMatchObject({ type: 'shape', name: 'Curve', params: { shape: 'curve' } });
    const points = (line.params as { points: Point2[]; closed?: boolean }).points;
    expect(points.length).toBeGreaterThanOrEqual(4);
    expect(points.length).toBeLessThan(30);
    const ends = pointsOnPage(line)!;
    close(ends[0], [10, 30], 0);
    close(ends[ends.length - 1], [40, 30 + 6 * Math.sin(60 / 8)], 0);
    await page.selected('part-1');
    // a round that comes back to where it began is a closed shape
    await page.tool('scribble');
    page.down(60, 20);
    for (let i = 1; i < 48; i++) page.move(50 + 10 * Math.cos((i * Math.PI) / 24), 20 + 10 * Math.sin((i * Math.PI) / 24));
    page.up(60, 20);
    await page.until(() => page.ill().parts.length === 2, 'the round');
    expect(page.part('part-2')).toMatchObject({ type: 'shape', name: 'Curved shape', params: { shape: 'curve', closed: true } });
    const round = partPageBox(page.part('part-2'));
    close([round.x0, round.y0, round.x1, round.y1], [40, 10, 60, 30], 0);
    expect(page.commits).toEqual(['Added a curve', 'Added a curved shape']);
  });
});

describe('the drawing page: a gradient and a hole of its own color for a protein shape', () => {
  it('colors the pore of a channel, gives the protein a gradient that fades from one edge, and a receptor its pocket', async () => {
    const page = await open(project());
    const shape = (): ProteinPart => page.part('part-1') as ProteinPart;
    await page.tool('protein');
    await page.until(() => page.find('drawing-protein-picker'), 'the protein shapes');
    page.fire('drawing-pick-protein-ion-channel', 'onClick');
    await page.until(() => page.ill().parts.length === 1, 'the channel');
    await page.selected('part-1');
    await page.until(() => page.find('drawing-protein-hole'), 'the color of the pore');
    expect(page.text('drawing-kind-protein')).toContain('Pore color');
    expect(page.find('drawing-protein-pocket')).toBeUndefined();
    page.type('drawing-protein-hole-hex', '#cfe8f7');
    await page.until(() => shape().params.holeColor === '#cfe8f7', 'the pore in its color');
    await page.until(() => page.find('drawing-protein-hole-hex')!.value === '#cfe8f7', 'the color shown in its field');
    page.type('drawing-protein-hole-hex', 'none');
    await page.until(() => shape().params.holeColor === undefined, 'the pore empty again');
    await page.until(() => page.find('drawing-protein-hole-hex')!.value === '', 'the field empty again');
    page.type('drawing-protein-hole-hex', '#cfe8f7');
    await page.until(() => shape().params.holeColor === '#cfe8f7', 'the pore in its color');
    // a gradient like that of a shape: into a second color, round from an edge, fading out
    expect(page.text('drawing-gradient')).toContain('Gradient to');
    expect(page.find('drawing-fill-run')).toBeUndefined();
    page.type('drawing-fill-to-hex', '#3f3f8f');
    await page.until(() => page.find('drawing-fill-run'), 'the direction of the gradient');
    expect(shape().style).toEqual({ fillTo: '#3f3f8f' });
    page.fire('drawing-fill-run', 'onChange', { target: { value: 'from-left' } });
    await page.until(() => shape().style?.fillKind === 'radial', 'a round gradient');
    expect(shape().style).toMatchObject({ fillTo: '#3f3f8f', fillKind: 'radial', fillFrom: [0, 0.5] });
    page.fire('drawing-fill-fade', 'onChange', { target: { checked: true } });
    await page.until(() => shape().style?.fillEndOpacity === 0, 'a gradient that fades out');
    await page.until(() => page.find('drawing-fill-end'), 'how much is left at the end');
    page.type('drawing-fill-end', '20');
    await page.until(() => shape().style?.fillEndOpacity === 0.2, 'a fifth left');
    page.fire('drawing-fill-fade', 'onChange', { target: { checked: false } });
    await page.until(() => shape().style?.fillEndOpacity === undefined, 'no fade');
    // as a receptor: the pore color does not carry over, and the pocket for its ligand is a switch
    page.fire('drawing-protein-kind', 'onChange', { target: { value: 'receptor' } });
    await page.until(() => shape().params.kind === 'receptor', 'a receptor');
    expect(shape().params).toMatchObject({ pocket: true });
    expect(shape().params.holeColor).toBeUndefined();
    await page.until(() => page.find('drawing-protein-pocket'), 'the switch of the pocket');
    expect(page.text('drawing-kind-protein')).toContain('Pocket color');
    page.type('drawing-protein-hole-hex', '#f2c14e');
    await page.until(() => shape().params.holeColor === '#f2c14e', 'the pocket in its color');
    await page.until(() => page.find('drawing-protein-hole-hex')!.value === '#f2c14e', 'the color shown in its field');
    page.fire('drawing-protein-pocket', 'onChange', { target: { checked: false } });
    await page.until(() => shape().params.pocket === undefined, 'no pocket');
    expect(shape().params.holeColor).toBeUndefined();
    await page.until(() => !page.find('drawing-protein-hole'), 'no color for a pocket that is not there');
    // a kind without a hole has no such row
    page.fire('drawing-protein-kind', 'onChange', { target: { value: 'pump' } });
    await page.until(() => shape().params.kind === 'pump', 'a pump');
    await page.until(() => !page.find('drawing-protein-pocket'), 'no pocket for a pump');
    expect(page.find('drawing-protein-hole')).toBeUndefined();
  });
});

describe('the drawing page: a molecule from another side', () => {
  it('adds a second picture to the right with a turn mark and selects the three new parts; the page stays, and a picture without room on it is told', async () => {
    const read = readMoleculeFile({ name: 'made-up.pdb', text: SMALL_PDB });
    const start = addMolecule(project(), ID, read, defaultMoleculeParams(read), { place: { xMm: 40, yMm: 30 } }).workspace;
    const page = await open(start);
    const first = page.part('part-1') as MoleculePart;
    const b = partPageBox(first);
    let at: Point2 | null = null;
    for (let y = b.y0 + 1; y < b.y1 && !at; y += 1) for (let x = b.x0 + 1; x < b.x1 && !at; x += 1) if (partAt(page.ws(), page.ill(), [x, y]) === 'part-1') at = [x, y];
    page.click(at![0], at![1]);
    await page.until(() => page.find('drawing-molecule-view'), 'the button');
    expect(optionsOf(page, 'drawing-molecule-side')).toEqual(['From above', 'From below', 'From the left', 'From the right', 'From behind']);
    page.fire('drawing-molecule-side', 'onChange', { target: { value: 'behind' } });
    await page.until(() => chosenOf(page, 'drawing-molecule-side') === 'From behind', 'the side chosen');
    page.fire('drawing-molecule-view', 'onClick');
    await page.until(() => page.ill().parts.length === 4, 'the second picture and its mark');
    expect(page.commits).toEqual(['Added made-up from behind']);
    const second = page.part('part-2') as MoleculePart;
    expect(second).toMatchObject({ type: 'molecule', name: 'made-up (from behind)' });
    expect(second.drawing.frame!.scale).toBe(first.drawing.frame!.scale);
    expect(page.part('part-4')).toMatchObject({ type: 'label', params: { text: '180°' } });
    await page.selected('part-2', 'part-3', 'part-4');
    // the second picture lies to the right; the first is as it was, and so is the page
    const now = page.part('part-1') as MoleculePart;
    expect(second.place.xMm).toBeGreaterThan(now.place.xMm + now.drawing.widthMm / 2);
    expect([now.params, now.drawing]).toEqual([first.params, first.drawing]);
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([80, 60]);
    // it has no room beside the first on this page and reaches over the edge, which is told
    expect(partPageBox(second).x1).toBeGreaterThan(80);
    expect(page.notes).toEqual(['The second picture reaches over the page. The page is as it was: move or resize it, or use Fit page to parts']);
    // Fit page to parts, on the user's word, makes room for both
    page.fire('drawing-fit-page', 'onClick');
    await page.until(() => page.ill().widthMm > 80, 'the page fitted to its parts');
    expect(partPageBox(page.part('part-2')).x1).toBeLessThanOrEqual(page.ill().widthMm + 1e-6);
  });
});

describe('the drawing page in the figure', () => {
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

  it('has New panel ▸ Schematic, then the Topology tool: a topology diagram on the page that opened empty', async () => {
    const begin = project();
    const empty: SigCurveWorkspace = { ...begin, illustrations: undefined, layouts: [{ ...begin.layouts[0], panels: [] }] };
    const { page, s } = await figure(empty);
    page.fire('composer-add-panel-btn', 'onClick');
    await page.until(() => page.find('composer-add-schematic'), 'the Schematic entry in the New panel menu');
    expect(page.text('composer-add-schematic')).toBe('Schematic');
    page.fire('composer-add-schematic', 'onClick');
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    // the page opens empty; the tool puts its part where the page is clicked
    expect(s().workspace.illustrations![0]).toMatchObject({ name: 'Drawing', parts: [] });
    page.fire('drawing-zoom-100', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '100%');
    page.fire('drawing-tool-topology', 'onClick');
    await page.until(() => page.find('drawing-tool-topology')?.getAttribute('aria-pressed') === 'true');
    const press = { clientX: 40 * MM_TO_PX, clientY: 30 * MM_TO_PX, button: 0 };
    page.fire('drawing-canvas', 'onPointerDown', press);
    page.fire('drawing-canvas', 'onPointerUp', press);
    await page.until(() => s().workspace.illustrations?.[0].parts.length === 1, 'the diagram');
    const added = s().workspace;
    expect(added.illustrations).toHaveLength(1);
    expect(added.illustrations![0].parts).toMatchObject([{ type: 'topology' }]);
    expect(added.layouts[0].panels).toHaveLength(1);
    expect(s().canUndo).toBe(true);
  });

  it('has New panel ▸ Schematic, then the Domain map tool: a domain map on the page that opened empty', async () => {
    const begin = project();
    const empty: SigCurveWorkspace = { ...begin, illustrations: undefined, layouts: [{ ...begin.layouts[0], panels: [] }] };
    const { page, s } = await figure(empty);
    page.fire('composer-add-panel-btn', 'onClick');
    await page.until(() => page.find('composer-add-schematic'), 'the Schematic entry in the New panel menu');
    expect(page.text('composer-add-schematic')).toBe('Schematic');
    page.fire('composer-add-schematic', 'onClick');
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    // the page opens empty; the tool puts its part where the page is clicked
    expect(s().workspace.illustrations![0]).toMatchObject({ name: 'Drawing', parts: [] });
    page.fire('drawing-zoom-100', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '100%');
    page.fire('drawing-tool-domains', 'onClick');
    await page.until(() => page.find('drawing-tool-domains')?.getAttribute('aria-pressed') === 'true');
    const press = { clientX: 40 * MM_TO_PX, clientY: 30 * MM_TO_PX, button: 0 };
    page.fire('drawing-canvas', 'onPointerDown', press);
    page.fire('drawing-canvas', 'onPointerUp', press);
    await page.until(() => s().workspace.illustrations?.[0].parts.length === 1, 'the map');
    const added = s().workspace;
    expect(added.illustrations).toHaveLength(1);
    expect(added.illustrations![0].parts).toMatchObject([{ type: 'domains' }]);
    expect(added.layouts[0].panels).toHaveLength(1);
    expect(s().canUndo).toBe(true);
  });

  it('has New panel ▸ Schematic: an empty drawing in a panel of its size, one step, and its page open to draw on', async () => {
    const begin = project();
    const empty: SigCurveWorkspace = { ...begin, illustrations: undefined, layouts: [{ ...begin.layouts[0], panels: [] }] };
    const { page, s } = await figure(empty);
    page.fire('composer-add-panel-btn', 'onClick');
    await page.until(() => page.find('composer-add-schematic'), 'the Schematic entry in the New panel menu');
    // the menu has one entry for every kind of schematic, right after the chemical structure
    const entries = page.findAll('composer-add-').map((n) => n.getAttribute('data-testid'));
    expect(entries.indexOf('composer-add-schematic')).toBe(entries.indexOf('composer-add-structure') + 1);
    for (const old of ['illustration', 'drawing', 'topology', 'domains', 'scene']) expect(entries).not.toContain('composer-add-' + old);
    expect(page.text('composer-add-schematic')).toBe('Schematic');
    // no window in between: the empty page opens at once
    page.fire('composer-add-schematic', 'onClick');
    expect(page.find('schematic-dialog')).toBeUndefined();
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    const added = s().workspace;
    expect(added.illustrations).toHaveLength(1);
    expect(added.illustrations![0]).toMatchObject({ name: 'Drawing', widthMm: 80, heightMm: 60, parts: [] });
    const panel = added.layouts[0].panels[0];
    expect(panel.content).toEqual({ kind: 'illustration', illustrationId: added.illustrations![0].id });
    expect({ widthMm: panel.widthMm, heightMm: panel.heightMm }).toEqual(illustrationPanelSize(added.layouts[0], { widthMm: 80, heightMm: 60 }));
    expect(last(added)).toBe('Added drawing');
    expect(page.text('drawing-empty-hint')).toBe('Pick a tool on the left, then click on the page. For a ready scene, open the library, the last tool');
    // a part drawn on the page is a step of the project
    page.fire('drawing-zoom-100', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '100%');
    page.fire('drawing-tool-rect', 'onClick');
    await page.until(() => page.find('drawing-tool-rect')?.getAttribute('aria-pressed') === 'true');
    const press = { clientX: 30 * MM_TO_PX, clientY: 20 * MM_TO_PX, button: 0 };
    page.fire('drawing-canvas', 'onPointerDown', press);
    page.fire('drawing-canvas', 'onPointerUp', press);
    await page.until(() => s().workspace.illustrations?.[0].parts.length === 1, 'the rectangle');
    expect(last(s().workspace)).toBe('Added a rectangle');
    await page.until(() => !page.find('drawing-undo')!.hasAttribute('disabled'));
    // Back shows the figure again; the drawing is in the project as it was left
    page.fire('drawing-back', 'onClick');
    await page.until(() => !page.find('drawing-page'), 'the figure again');
    expect(s().workspace.illustrations![0].parts).toHaveLength(1);
    expect(last(s().workspace)).toBe('Added a rectangle');
    // undo takes the rectangle, then the drawing with its panel
    s().undo();
    await page.until(() => s().workspace.illustrations?.[0].parts.length === 0);
    s().undo();
    await page.until(() => s().workspace.layouts[0].panels.length === 0);
    expect(s().workspace.illustrations ?? []).toEqual([]);
  });

  it('opens the drawing page on a double-click and from the properties, and on Back grows a panel that became too small', async () => {
    const { page, s } = await figure(put(project(), 'rect', [20, 20]));
    page.fire('composer-panel-pan', 'onDoubleClick');
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    expect(page.find('molecule-file-dialog')).toBeUndefined();
    // the page of the drawing is made wider than its panel
    page.fire('drawing-page-width', 'onChange', { target: { value: '120' } });
    page.fire('drawing-page-width', 'onBlur');
    await page.until(() => s().workspace.illustrations![0].widthMm === 120, 'the wider page');
    const before = s().workspace.layouts[0].panels[0];
    expect(figurePanelContentRect(s().workspace.layouts[0], before).w).toBeLessThan(120);
    page.fire('drawing-back', 'onClick');
    await page.until(() => !page.find('drawing-page') && s().workspace.layouts[0].panels[0].widthMm > before.widthMm, 'the panel grown');
    const grown = s().workspace.layouts[0].panels[0];
    expect({ widthMm: grown.widthMm, heightMm: grown.heightMm }).toEqual({ widthMm: illustrationPanelSize(s().workspace.layouts[0], { widthMm: 120, heightMm: 60 }).widthMm, heightMm: before.heightMm });
    expect(last(s().workspace)).toBe('Fitted the panel to its drawing');
    // a step of its own: one undo gives the panel its size back, and leaves the page of the drawing
    s().undo();
    await page.until(() => s().workspace.layouts[0].panels[0].widthMm === before.widthMm);
    expect(s().workspace.illustrations![0].widthMm).toBe(120);
    s().redo();
    await page.until(() => s().workspace.layouts[0].panels[0].widthMm === grown.widthMm);
    // from the properties of the panel: "Edit drawing…"
    s().setSelectedElement({ kind: 'panel', id: 'pan' });
    await page.until(() => page.find('composer-panel-properties'), 'the panel selected');
    if (!page.find('drawing-edit')) page.fire('composer-panel-properties', 'onClick');
    await page.until(() => page.find('drawing-edit'), 'the properties of the panel');
    expect(page.text('drawing-edit')).toBe('Edit drawing…');
    expect(page.text('drawing-facts')).toBe('Page 120.000 × 60.000 mm, 1 part. The drawing keeps this size when the panel is made larger.');
    page.fire('drawing-edit', 'onClick');
    await page.until(() => page.find('drawing-page'));
    // a smaller page never makes the panel smaller
    page.fire('drawing-page-width', 'onChange', { target: { value: '40' } });
    page.fire('drawing-page-width', 'onBlur');
    await page.until(() => s().workspace.illustrations![0].widthMm === 40);
    page.fire('drawing-back', 'onClick');
    await page.until(() => !page.find('drawing-page'));
    await pause(30);
    expect(s().workspace.layouts[0].panels[0].widthMm).toBe(grown.widthMm);
    expect(last(s().workspace)).toBe('Changed the size of the page');
  });

  it('still opens the Molecule dialog for a drawing that is one molecule', async () => {
    const read = readMoleculeFile({ name: 'made-up.pdb', text: SMALL_PDB });
    const one = addMolecule(project(), ID, read, defaultMoleculeParams(read)).workspace;
    const { page } = await figure(one);
    page.fire('composer-panel-pan', 'onDoubleClick');
    await page.until(() => page.find('molecule-file-dialog')?.getAttribute('aria-label') === 'Edit molecule: made-up', 'the Molecule dialog');
    expect(page.find('drawing-page')).toBeUndefined();
    page.fire('molecule-cancel', 'onClick');
    await page.until(() => !page.find('molecule-file-dialog'));
    // with a second part beside the molecule, the double-click opens the drawing
  });

  it('has the ready scenes in the library of the page that opened empty: the chosen one fills the drawing, with its states', async () => {
    const begin = project();
    const empty: SigCurveWorkspace = { ...begin, illustrations: undefined, layouts: [{ ...begin.layouts[0], panels: [] }] };
    const { page, s } = await figure(empty);
    page.fire('composer-add-panel-btn', 'onClick');
    await page.until(() => page.find('composer-add-schematic'), 'the Schematic entry in the New panel menu');
    expect(page.text('composer-add-schematic')).toBe('Schematic');
    page.fire('composer-add-schematic', 'onClick');
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    expect(page.text('drawing-empty-hint')).toContain('For a ready scene, open the library');
    page.fire('drawing-tool-library', 'onClick');
    await page.until(() => page.find('library-dialog'), 'the library');
    page.fire('library-starter', 'onClick');
    await page.until(() => page.find('starter-choose-gating'), 'the starter set');
    expect(page.text('library-starter-note')).toContain('A scene comes whole, with its states, onto a drawing that holds no parts yet');
    page.fire('starter-choose-gating', 'onClick');
    await page.until(() => (s().workspace.illustrations?.[0].parts.length ?? 0) > 0, 'the scene');
    const added = s().workspace;
    expect(added.illustrations).toHaveLength(1);
    const d = added.illustrations![0];
    expect(d.name).toBe('Ion channel: closed and open');
    expect(statesOf(d).map((x) => x.name)).toEqual(['Closed', 'Open']);
    expect(added.layouts[0].panels).toHaveLength(1);
    expect(added.layouts[0].panels[0].content).toEqual({ kind: 'illustration', illustrationId: d.id });
    await page.until(() => !page.find('library-dialog'), 'the library closed');
    await page.until(() => page.text('drawing-state-0') === 'Closed', 'the states on the page');
    expect(page.text('drawing-state-1')).toBe('Open');
    expect(s().canUndo).toBe(true);
    // a state that changes much says the first two changes; the table has them all
    page.fire('drawing-state-1', 'onClick');
    await page.until(() => page.text('drawing-state-note') === 'Subunit, left moved; Subunit, right moved; and 3 more (see Table)', 'the short note beside the states');
  });
});

describe('properties of an illustration panel: a drawing', () => {
  const fields = (ws: SigCurveWorkspace, more: Record<string, unknown> = {}): string =>
    renderToStaticMarkup(<IllustrationFields layout={ws.layouts[0]} panel={ws.layouts[0].panels[0]} illustrations={ws.illustrations ?? []} assets={ws.assets ?? []} onEditDrawing={() => {}} onEdit={() => {}} onLayout={() => {}} onWorkspace={() => {}} {...more} />);

  it('shows the page and the number of parts of a drawing without a molecule, and "Edit drawing…"', () => {
    const html = fields(put(put(project(), 'rect', [20, 20]), 'label', [40, 10]));
    expect(html).toContain('data-testid="drawing-edit"');
    expect(html).toContain('title="Add labels, arrows, a membrane, ions and shapes"');
    expect(html).toContain('Edit drawing…');
    expect(html).toContain('Page 80.000 × 60.000 mm, 2 parts. The drawing keeps this size when the panel is made larger.');
    expect(html).not.toContain('not in the project');
    expect(html).not.toContain('molecule-edit');
    expect(html).not.toContain('drawing-fit-panel');
    expect(fields(project())).toContain('Page 80.000 × 60.000 mm, no parts yet.');
    // a page that outgrew the panel: the panel can be fitted to it
    expect(fields(changeIllustration(project(), ID, { widthMm: 120 }))).toContain('Fit panel to the drawing');
  });

  it('says that the drawing is missing only when it is', () => {
    const ws = project();
    const html = fields({ ...ws, illustrations: [] });
    expect(html).toContain('data-testid="illustration-missing"');
    expect(html).toContain('The drawing of this panel is not in the project.');
    expect(html).not.toContain('drawing-edit');
  });

  it('keeps the molecule fields for a drawing with a molecule, beside "Edit drawing…"', () => {
    const read = readMoleculeFile({ name: 'made-up.pdb', text: SMALL_PDB });
    const one = addMolecule(project(), ID, read, defaultMoleculeParams(read)).workspace;
    const alone = fields(one);
    expect(alone).toContain('data-testid="drawing-edit"');
    expect(alone).toContain('data-testid="molecule-edit"');
    expect(alone).toContain('data-testid="molecule-picture-size"');
    expect(alone).not.toContain('drawing-facts');
    const more = fields(put(one, 'label', [10, 10]));
    expect(more).toContain('data-testid="molecule-edit"');
    expect(more).toContain('Page of the drawing 80.000 × 60.000 mm, 2 parts.');
    // without a way to open the page, the button is not there
    expect(fields(one, { onEditDrawing: undefined })).not.toContain('drawing-edit');
  });
});

describe('the drawing page: art from a file and the library', () => {
  const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="40mm" height="20mm" viewBox="0 0 200 100">
    <rect x="10" y="10" width="120" height="80" rx="12" fill="#7fb3d5"/>
    <circle cx="150" cy="50" r="30" fill="none" stroke="#1b4f72" stroke-width="4"/>
    <text x="100" y="95" font-size="12" text-anchor="middle">Kinase</text>
  </svg>`;
  const give = (page: Opened, testId: string, name: string, text: string | Uint8Array): void =>
    page.fire(testId, 'onChange', { target: { files: [new File([text as BlobPart], name, { type: name.endsWith('.svg') ? 'image/svg+xml' : '' })], value: '' } });

  it('reads an SVG file as art, asks for its license, warns about its limits and takes it apart into shapes', async () => {
    const page = await open(project());
    give(page, 'drawing-artwork-input', 'kinase.svg', SVG);
    await page.selected('part-1');
    expect(page.commits).toEqual(['Added art from kinase.svg']);
    expect(page.part('part-1')).toMatchObject({ type: 'artwork', name: 'kinase', params: { widthMm: 40 }, place: { xMm: 40, yMm: 30 } });
    expect(page.notes[0]).toBe('Added kinase.svg. State its source and license in the panel on the right');
    expect(page.text('drawing-artwork-file')).toBe('kinase.svg · 40.000 × 20.000 mm');
    expect(page.text('drawing-artwork-unstated')).toMatch(/No license is stated/);
    // what the user states
    page.type('drawing-artwork-source', 'A made-up art collection');
    page.type('drawing-artwork-author', 'A. Maker');
    page.fire('drawing-artwork-license', 'onChange', { target: { value: 'CC BY-NC 4.0' } });
    await page.until(() => page.find('drawing-artwork-warning'), 'the warning about the license');
    expect(page.text('drawing-artwork-warning')).toMatch(/does not allow commercial use/);
    expect(page.find('drawing-artwork-unstated')).toBeUndefined();
    expect(page.part('part-1').params).toEqual({ widthMm: 40, source: 'A made-up art collection', author: 'A. Maker', license: 'CC BY-NC 4.0' });
    page.fire('drawing-artwork-license', 'onChange', { target: { value: 'CC BY 4.0' } });
    await page.until(() => !page.find('drawing-artwork-warning'), 'the warning to go');
    expect(page.text('drawing-artwork-means')).toBe('Credit the maker; say what you changed.');
    // another license is typed
    page.fire('drawing-artwork-license', 'onChange', { target: { value: 'other' } });
    await page.until(() => page.find('drawing-artwork-license-text'), 'the field for another license');
    page.type('drawing-artwork-license-text', 'All rights reserved');
    await page.until(() => page.find('drawing-artwork-warning'), 'the warning');
    expect(page.text('drawing-artwork-warning')).toMatch(/permission of its owner/);
    page.fire('drawing-artwork-license', 'onChange', { target: { value: 'CC BY 4.0' } });
    // its width; the height follows
    page.type('drawing-artwork-width', '20');
    await page.until(() => page.text('drawing-artwork-file') === 'kinase.svg · 20.000 × 10.000 mm', 'the new size');
    // taken apart: two shapes and a label where the art was, all selected, the terms on record
    const steps = page.commits.length;
    page.fire('drawing-artwork-shapes', 'onClick');
    await page.selected('part-2', 'part-3', 'part-4');
    expect(page.commits.slice(steps)).toEqual(['Converted kinase to shapes']);
    expect(page.ill().parts.map((p) => p.type)).toEqual(['shape', 'shape', 'label']);
    expect(page.notes.at(-1)).toBe('kinase is now 3 parts, all selected. Text became labels in the font of the figure.');
    expect(page.ws().assets ?? []).toEqual([]);
    // one piece: it says where it came from, and its fill can be changed
    page.click(33, 30);
    await page.selected('part-2');
    expect(page.text('drawing-origin')).toBe('Converted from the art kinase (file kinase.svg). Source: A made-up art collection. Made by: A. Maker. License: CC BY 4.0.');
    expect(page.find('drawing-kind-shape')).toBeDefined();
    // and it finds the other pieces of the same art
    expect(page.text('drawing-origin-select')).toBe('Select all 3 parts from it');
    page.fire('drawing-origin-select', 'onClick');
    await page.selected('part-2', 'part-3', 'part-4');
    // Undo brings the art back
    page.fire('drawing-undo', 'onClick');
    await page.until(() => page.ill().parts.length === 1 && page.ill().parts[0]!.type === 'artwork', 'the art to be back');
    expect((page.ws().assets ?? []).length).toBe(1);
    // a file that is not an SVG is refused in plain words
    give(page, 'drawing-artwork-input', 'notes.txt', 'hello');
    await page.until(() => page.notes.some((n) => n.startsWith('notes.txt is not an SVG file')), 'the refusal');
  });

  it('saves the selected parts as a library item, finds it, and places it in another project', async () => {
    const folder = memoryLibraryFolder('My items');
    const first = await open(project(), { libraryFolder: folder });
    await first.tool('rect');
    first.click(20, 20);
    await first.selected('part-1');
    await first.tool('ellipse');
    first.click(50, 30);
    await first.selected('part-2');
    first.fire('drawing-tool-library', 'onClick');
    await first.until(() => first.find('library-empty'), 'the empty library');
    expect(first.text('library-folder')).toMatch(/^Folder: My items\./);
    expect(first.text('library-save-open')).toBe('Save the 1 selected part as an item…');
    first.fire('library-save-open', 'onClick');
    await first.until(() => first.find('library-save-form'), 'the form');
    expect(first.find('library-save-name')!.value).toBe('Ellipse');
    first.fire('library-save-name', 'onChange', { target: { value: 'Vesicle body' } });
    first.fire('library-save-keywords', 'onChange', { target: { value: 'vesicle, round' } });
    first.fire('library-save-license', 'onChange', { target: { value: 'CC BY-ND 4.0' } });
    await first.until(() => first.find('library-save-warning'), 'the warning');
    expect(first.text('library-save-warning')).toMatch(/does not allow changed versions/);
    first.fire('library-save-credit', 'onChange', { target: { value: 'Made-up Lab' } });
    await first.until(() => first.find('library-save-credit')!.value === 'Made-up Lab', 'the credit line in its field');
    first.fire('library-save', 'onClick');
    await first.until(() => first.find('library-told'), 'the item to be saved');
    expect(first.text('library-told')).toBe('Saved Vesicle body to the library as Vesicle body.pwitem.');
    expect([...folder.files.keys()]).toEqual(['Vesicle body.pwitem']);
    await first.until(() => first.findAll('library-item').length === 1, 'the item in the list');
    expect(first.text('library-item')).toMatch(/Vesicle body1 shape · .* mm · vesicle, roundCC BY-ND 4\.0 · Made-up Lab · check the license/);
    // found by a keyword, not by another word
    first.fire('library-find', 'onChange', { target: { value: 'kinase' } });
    await first.until(() => first.find('library-none'), 'nothing found');
    first.fire('library-find', 'onChange', { target: { value: 'round' } });
    await first.until(() => first.findAll('library-item').length === 1, 'the item found');
    // the project itself was not changed by saving
    expect(first.commits.length).toBe(2);
    first.fire('library-cancel', 'onClick');
    await first.until(() => !first.find('library-dialog'), 'the window to close');
    root!.unmount();
    root = null;

    // another project, the same folder
    const second = await open(project(), { libraryFolder: folder });
    second.fire('drawing-tool-library', 'onClick');
    await second.until(() => second.findAll('library-item').length === 1, 'the item in the list');
    second.fire('library-place', 'onClick');
    await second.selected('part-1');
    expect(second.find('library-dialog')).toBeUndefined();
    expect(second.commits).toEqual(['Placed Vesicle body from the library']);
    expect(second.part('part-1')).toMatchObject({ type: 'shape', params: { shape: 'ellipse' }, place: { xMm: 40, yMm: 30 }, libraryRef: { name: 'Vesicle body', license: 'CC BY-ND 4.0', credit: 'Made-up Lab' } });
    expect(second.notes.at(-1)).toMatch(/^Vesicle body: This license does not allow changed versions/);
    expect(second.text('drawing-origin')).toBe('Placed from the library item Vesicle body. License: CC BY-ND 4.0. Credit: Made-up Lab.');
    expect(second.text('drawing-origin-warning')).toMatch(/changed versions/);
    // an item given as a file is placed the same way; a file that is no item is refused in plain words
    second.fire('drawing-tool-library', 'onClick');
    await second.until(() => second.find('library-dialog'), 'the window');
    give(second, 'library-file-input', 'notes.pwitem', 'hello');
    await second.until(() => second.find('library-problem'), 'the refusal');
    expect(second.text('library-problem')).toBe('This file is not a Panelwise library item');
    give(second, 'library-file-input', 'Vesicle body.pwitem', folder.files.get('Vesicle body.pwitem')!);
    await second.selected('part-2');
    expect(second.ill().parts.length).toBe(2);
  });
});

describe('the starter set on the screen', () => {
  it('lists the starter set in the My library window without a folder, finds in it, and places an item as one step', async () => {
    const page = await open(project());
    page.fire('drawing-tool-library', 'onClick');
    await page.until(() => page.find('library-dialog'), 'the window');
    expect(page.find('starter-list')).toBeUndefined();
    page.fire('library-starter', 'onClick');
    await page.until(() => page.find('starter-list'), 'the starter set');
    expect(page.findAll('starter-item')).toHaveLength(STARTER_SET.length);
    expect(page.text('library-starter')).toBe('Back to my library');
    // a scene says which states it has
    expect(page.findAll('starter-states').map((n) => n.textContent)).toEqual(['States: Closed, Open', 'States: Resting, Stimulated', 'States: Apart, Together', 'States: Closed, Open', 'States: Open to the outside, Open to the inside']);

    page.fire('library-starter-find', 'onChange', { target: { value: 'gradient' } });
    await page.until(() => page.findAll('starter-item').length === 1, 'one match');
    page.fire('library-starter-find', 'onChange', { target: { value: 'no such thing' } });
    await page.until(() => page.find('starter-none'), 'the line that says nothing matches');
    page.fire('library-starter-find', 'onChange', { target: { value: 'gradient' } });
    await page.until(() => page.find('starter-choose-gradient'), 'the item again');

    page.fire('starter-choose-gradient', 'onClick');
    await page.until(() => !page.find('library-dialog'), 'the window to close');
    expect(page.commits).toEqual(['Placed Ion gradient across a membrane from the library']);
    expect(page.ill().parts.map((p) => p.name)).toEqual(['Membrane', 'Ions, many', 'Ions, few', 'Gradient wedge']);
    expect(page.ill().parts.map((p) => p.type)).toEqual(['membrane', 'ion', 'ion', 'shape']);
    for (const p of page.ill().parts) expect(p.libraryRef).toMatchObject({ id: 'panelwise-starter-gradient', name: 'Ion gradient across a membrane', source: STARTER_SOURCE });
  });
});

// ---- what is kept can be opened again --------------------------------------------------------------------

describe('the drawing page: nothing is kept that a saved project could not give back', () => {
  it('leaves a text that is too long in its field with a count, and keeps it once it is shortened', async () => {
    const page = await open(put(project(), 'label', [40, 20]));
    page.click(40, 20);
    await page.until(() => page.find('drawing-label-text'));
    const long = 'x'.repeat(2001);
    // pasted in: the count stands under the field
    page.fire('drawing-label-text', 'onChange', { target: { value: long } });
    await page.until(() => page.find('drawing-label-text-over'), 'the count under the field');
    expect(page.text('drawing-label-text-over')).toBe('2,001 of 2,000 characters. It is not kept until it is shortened; Esc brings the old text back.');
    expect(page.find('drawing-label-text')!.getAttribute('aria-invalid')).toBe('true');
    // leaving the field, or Enter, keeps nothing; what was pasted is still there to be shortened
    page.fire('drawing-label-text', 'onBlur');
    page.fire('drawing-label-text', 'onKeyDown', { key: 'Enter' });
    expect(page.commits).toEqual([]);
    expect(page.part('part-1').params).toMatchObject({ text: 'Label' });
    expect(page.find('drawing-label-text')!.value).toBe(long);
    // one character less
    page.fire('drawing-label-text', 'onChange', { target: { value: long.slice(1) } });
    await page.until(() => !page.find('drawing-label-text-over'), 'the count gone');
    page.fire('drawing-label-text', 'onBlur');
    expect(page.commits).toEqual(['Changed the text of Label']);
    expect((page.part('part-1').params as { text: string }).text).toHaveLength(2000);
    // undone: the old text, in one step
    page.key('z', { ctrlKey: true });
    await page.until(() => (page.part('part-1').params as { text: string }).text === 'Label', 'the old text after undo');
    expect(page.steps()).toBe(0);
    // too long again, and given up with Esc
    await page.until(() => page.find('drawing-label-text')?.value === 'Label');
    page.fire('drawing-label-text', 'onChange', { target: { value: long } });
    await page.until(() => page.find('drawing-label-text-over'));
    page.fire('drawing-label-text', 'onKeyDown', { key: 'Escape' });
    await page.until(() => page.find('drawing-label-text')?.value === 'Label' && !page.find('drawing-label-text-over'), 'the old text after Esc');
    expect(page.steps()).toBe(0);
  });

  it('does the same for the name beside an ion', async () => {
    const page = await open(put(project(), 'ion', [40, 20]));
    page.click(40, 20);
    await page.until(() => page.find('drawing-ion-name'));
    page.type('drawing-ion-name', 'n'.repeat(201));
    await page.until(() => page.find('drawing-ion-name-over'));
    expect(page.text('drawing-ion-name-over')).toContain('201 of 200 characters');
    expect(page.commits).toEqual([]);
    page.type('drawing-ion-name', 'n'.repeat(200));
    expect((page.part('part-1') as IonPart).params.label).toHaveLength(200);
  });

  it('does not scale a drawing down to nothing, and tells the smallest scale that works', async () => {
    const page = await open(put(project(), 'rect', [20, 20]));
    page.fire('drawing-scale', 'onChange', { target: { value: '1.2' } });
    page.fire('drawing-scale-apply', 'onClick');
    expect(page.commits).toEqual([]);
    expect(page.notes).toEqual(['At this scale the page would be smaller than 1 mm. The smallest scale for this drawing is 1.7%.']);
    expect(page.ill()).toMatchObject({ widthMm: 80, heightMm: 60 });
    page.fire('drawing-scale', 'onChange', { target: { value: '1.7' } });
    page.fire('drawing-scale-apply', 'onClick');
    expect(page.commits).toEqual(['Scaled the drawing to 1.7%']);
    expect(page.ill().heightMm).toBeGreaterThanOrEqual(1);
    // what is scaled and what keeps its size is told where the scale is typed
    expect(page.find('drawing-scale-apply')!.getAttribute('title')).toBe('Shapes, markers, ions and modifications are scaled. Labels and line weights keep their size');
  });

  it('checks the states too before a change is kept', async () => {
    const start = put(project(), 'marker', [40, 30]);
    const state = addState(start, ID);
    const own = editInState(state.workspace, ID, state.stateId, (w) => changeDrawnPart(w, ID, 'part-1', { params: { sizeMm: 0.004 } }), { own: true });
    const page = await open(own);
    page.fire('drawing-scale', 'onChange', { target: { value: '10' } });
    page.fire('drawing-scale-apply', 'onClick');
    expect(page.commits).toEqual([]);
    expect(page.notes).toEqual(['Marker would be too small to keep: a size has to be above zero.']);
    expect(page.ill()).toMatchObject({ widthMm: 80, heightMm: 60 });
  });

  it('keeps a protein seated in its membrane when its height is typed', async () => {
    const membrane = addDrawnPart(project(), ID, defaultPart('membrane', [10, 30], [70, 30]));
    const first = defaultPart('protein', [40, 15]) as ProteinPart;
    const host = addDrawnPart(membrane.workspace, ID, withProteinKind({ ...first, name: first.name ?? '' }, 'receptor'));
    const page = await open(sitInMembrane(host.workspace, ID, host.partId, membrane.partId));
    const shape = (): ProteinPart => page.part(host.partId) as ProteinPart;
    const bandY = (): number => partToPage(shape().place, [0, proteinBand(shape().params)!])[1];
    expect(bandY()).toBeCloseTo(30, 2);
    page.fire(`drawing-part-${host.partId}`, 'onClick');
    await page.until(() => page.find('drawing-protein-height'), 'the size of the protein');
    page.type('drawing-protein-height', String(2 * PROTEIN_DEFAULTS.receptor.heightMm));
    await page.until(() => shape().params.heightMm === 2 * PROTEIN_DEFAULTS.receptor.heightMm);
    expect(bandY()).toBeCloseTo(30, 2);
    // and as another kind
    page.fire('drawing-protein-kind', 'onChange', { target: { value: 'pump' } });
    await page.until(() => shape().params.kind === 'pump');
    expect(bandY()).toBeCloseTo(30, 2);
  });
});

describe('drawing page: a free place for a new part', () => {
  /** The search as it was: every whole millimeter of the page is looked at. */
  const everywhere = (d: Illustration, size: { widthMm: number; heightMm: number }, near: Point2): Point2 => {
    const [hw, hh] = [size.widthMm / 2, size.heightMm / 2];
    const boxes = d.parts.map((p) => partPageBox(p)).filter((b) => (b.x1 - b.x0) * (b.y1 - b.y0) < (d.widthMm * d.heightMm) / 3);
    const free = ([x, y]: Point2): boolean => boxes.every((b) => x + hw + 1 <= b.x0 || x - hw - 1 >= b.x1 || y + hh + 1 <= b.y0 || y - hh - 1 >= b.y1);
    if (free(near)) return near;
    let best: Point2 | null = null;
    for (let x = Math.ceil(hw); x <= d.widthMm - hw; x++)
      for (let y = Math.ceil(hh); y <= d.heightMm - hh; y++) if (free([x, y]) && (!best || Math.hypot(x - near[0], y - near[1]) < Math.hypot(best[0] - near[0], best[1] - near[1]) - 1e-9)) best = [x, y];
    return best ?? near;
  };
  /** Numbers that are the same every time. */
  const numbers = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const crowded = (page: { widthMm: number; heightMm: number }, count: number, seed: number): Illustration => {
    const next = numbers(seed);
    let ws = project(page);
    for (let i = 0; i < count; i++) {
      const at: Point2 = [Math.round(8 + next() * (page.widthMm - 16)), Math.round(6 + next() * (page.heightMm - 12))];
      ws = put(ws, i % 3 ? 'rect' : 'ellipse', at);
    }
    return drawingOf(ws);
  };

  it('finds the same place as a look at every millimeter of the page', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const page = seed % 2 ? { widthMm: 80, heightMm: 60 } : { widthMm: 137, heightMm: 91 };
      const d = crowded(page, 6 + seed * 3, seed);
      const next = numbers(seed + 100);
      for (let i = 0; i < 12; i++) {
        const size = { widthMm: 4 + Math.round(next() * 14), heightMm: 4 + Math.round(next() * 10) };
        const near: Point2 = i % 4 === 3 ? [next() * page.widthMm, next() * page.heightMm] : [Math.round(next() * page.widthMm), Math.round(next() * page.heightMm)];
        expect(freePlaceNear(d, size, near, false), `seed ${seed}, try ${i}`).toEqual(everywhere(d, size, near).map((v) => Math.round(v * 1000) / 1000));
      }
    }
  });

  it('stays where it is asked when nothing is free, and on a page too small for the part', () => {
    const full = drawingOf(put(put(project({ widthMm: 30, heightMm: 20 }), 'rect', [8, 10]), 'rect', [22, 10]));
    expect(freePlaceNear(full, { widthMm: 16, heightMm: 10 }, [15, 10], false)).toEqual([15, 10]);
    expect(freePlaceNear(full, { widthMm: 40, heightMm: 30 }, [15, 10], false)).toEqual([15, 10]);
  });

  it('is quick on a very large, crowded page', () => {
    const d = crowded({ widthMm: 1000, heightMm: 1000 }, 200, 7);
    // the middle is taken
    const taken = drawingOf(put({ ...project({ widthMm: 1000, heightMm: 1000 }), illustrations: [d] } as SigCurveWorkspace, 'rect', [500, 500]));
    const started = performance.now();
    let found: Point2 = [0, 0];
    for (let i = 0; i < 3; i++) found = freePlaceNear(taken, { widthMm: 10, heightMm: 10 }, [500, 500], false);
    const each = (performance.now() - started) / 3;
    expect(Math.hypot(found[0] - 500, found[1] - 500)).toBeLessThan(40);
    expect(found).toEqual(everywhere(taken, { widthMm: 10, heightMm: 10 }, [500, 500]));
    // looking at every millimeter took seconds here
    expect(each).toBeLessThan(250);
  });
});

describe('drawing page: every part is resized by its handles', () => {
  it('gives a protein shape, an organelle, a diagram, a strand and a curve handles too', () => {
    let ws = (['protein', 'organelle', 'topology', 'domains', 'strand'] as PartTool[]).reduce((w, tool) => put(w, tool, [40, 30]), project());
    ws = addDrawnPart(ws, ID, { type: 'shape', name: 'Curve', place: { xMm: 40, yMm: 30 }, params: { shape: 'curve', points: [[-10, 0], [0, -6], [10, 0]] } }).workspace;
    const count = drawingOf(ws).parts.map((p) => resizeHandles(p).length);
    expect(count.slice(0, 4)).toEqual([8, 8, 8, 8]);
    // a line through three points or more: a strand as it is made has two, and is resized by its ends
    expect(count[5]).toBe(8);
  });

  it('makes a domain map and a topology diagram as wide as the handle is dragged, with the side across staying', () => {
    for (const tool of ['domains', 'topology', 'protein', 'organelle'] as PartTool[]) {
      const ws = put(project({ widthMm: 200, heightMm: 150 }), tool, [100, 75]);
      const before = part(ws, 'part-1');
      const was = partPageBox(before);
      const from = handlePoint(before, 'e');
      const after = part(withResize(ws, ID, 'part-1', 'e', [from[0] + 12, from[1]]), 'part-1');
      const now = partPageBox(after);
      expect(now.x0, tool).toBeCloseTo(was.x0, 1);
      expect(now.x1, tool).toBeCloseTo(was.x1 + 12, 1);
      expect([now.y0, now.y1].map((v) => Math.round(v * 10)), tool).toEqual([was.y0, was.y1].map((v) => Math.round(v * 10)));
      // a corner, with the corner across staying
      const corner = handlePoint(before, 'nw');
      const smaller = partPageBox(part(withResize(ws, ID, 'part-1', 'nw', [corner[0] + 6, corner[1] + 2]), 'part-1'));
      expect([smaller.x1, smaller.y1].map((v) => Math.round(v * 10)), tool).toEqual([was.x1, was.y1].map((v) => Math.round(v * 10)));
      expect(smaller.x0, tool).toBeCloseTo(was.x0 + 6, 1);
    }
  });

  it('keeps the proportions of a part at a corner with Shift', () => {
    const ws = put(project({ widthMm: 200, heightMm: 150 }), 'rect', [100, 75]);
    const before = part(ws, 'part-1') as Extract<IllustrationPart, { type: 'shape' }>;
    const from = handlePoint(before, 'se');
    const after = part(withResize(ws, ID, 'part-1', 'se', [from[0] + 10, from[1] + 1], true), 'part-1') as typeof before;
    const [a, b] = [before.params as { widthMm: number; heightMm: number }, after.params as { widthMm: number; heightMm: number }];
    expect(b.widthMm / a.widthMm).toBeCloseTo(b.heightMm / a.heightMm, 3);
    expect(b.widthMm).toBeCloseTo(a.widthMm + 10, 2);
  });

  it('resizes several parts as one by a corner of the box around them: places and sizes, and what rides on them', () => {
    let ws = put(put(project({ widthMm: 200, heightMm: 150 }), 'rect', [40, 40]), 'ellipse', [80, 60]);
    ws = put(ws, 'marker', [40, 40]);
    ws = withDrop(ws, ID, 'part-3', snapForPart(ws, drawingOf(ws), part(ws, 'part-3'), [45, 40], 4)!, [5, 0], false);
    const box = partsPageBox([part(ws, 'part-1'), part(ws, 'part-2')])!;
    const corner = groupHandlePoint(box, 'se');
    // dragged along the diagonal to twice the size
    const to: Point2 = [box.x0 + 2 * (corner[0] - box.x0), box.y0 + 2 * (corner[1] - box.y0)];
    const done = withGroupScale(ws, ID, ['part-1', 'part-2'], 'se', to);
    const now = partsPageBox([part(done, 'part-1'), part(done, 'part-2')])!;
    close([now.x0, now.y0], [box.x0, box.y0]);
    close([now.x1 - now.x0, now.y1 - now.y0], [2 * (box.x1 - box.x0), 2 * (box.y1 - box.y0)]);
    const [r0, r1] = [part(ws, 'part-1'), part(done, 'part-1')] as Extract<IllustrationPart, { type: 'shape' }>[];
    expect((r1.params as { widthMm: number }).widthMm).toBeCloseTo(2 * (r0.params as { widthMm: number }).widthMm, 3);
    // the marker that rides on the rectangle went with it, and is twice the size
    const [m0, m1] = [part(ws, 'part-3'), part(done, 'part-3')] as Extract<IllustrationPart, { type: 'marker' }>[];
    expect(m1.attach?.to).toBe('part-1');
    expect(m1.params.sizeMm).toBeCloseTo(2 * m0.params.sizeMm, 3);
    close([m1.place.xMm - r1.place.xMm, m1.place.yMm - r1.place.yMm], [2 * (m0.place.xMm - r0.place.xMm), 2 * (m0.place.yMm - r0.place.yMm)]);
    // the project opens again as it is
    expect(unsavableDrawing(drawingOf(done))).toBeNull();
  });

  it('shows the box and its handles for several selected parts, and resizes them in one step', async () => {
    const page = await open(put(put(project(), 'rect', [20, 20]), 'ellipse', [50, 40]));
    page.click(20, 20);
    page.click(50, 40, { shiftKey: true });
    await page.until(() => page.find('drawing-group-handle-se'), 'the handles of the selection');
    const box = partsPageBox([page.part('part-1'), page.part('part-2')])!;
    const was = [page.part('part-1'), page.part('part-2')].map((p) => partPageBox(p));
    page.grab('drawing-group-handle-se', box.x1, box.y1);
    page.move(box.x1 + (box.x1 - box.x0) / 2, box.y1 + (box.y1 - box.y0) / 2);
    page.up(box.x1 + (box.x1 - box.x0) / 2, box.y1 + (box.y1 - box.y0) / 2);
    expect(page.commits).toEqual(['Resized 2 parts']);
    const now = [page.part('part-1'), page.part('part-2')].map((p) => partPageBox(p));
    now.forEach((b, i) => expect(b.x1 - b.x0).toBeCloseTo(1.5 * (was[i].x1 - was[i].x0), 1));
    expect(now[0].x0).toBeCloseTo(was[0].x0, 2);
    expect(page.steps()).toBe(1);
  });
});

describe('drawing page: a membrane is bent', () => {
  it('lays its points on an arc between its two ends, which stay, and straightens it again', () => {
    const ws = put(project(), 'membrane', [40, 30]);
    const ends = (w: SigCurveWorkspace): Point2[] => {
      const points = pointsOnPage(part(w, 'part-1'))!;
      return [points[0], points[points.length - 1]];
    };
    expect(bendOfPart(part(ws, 'part-1'))).toBe(0);
    const bent = withBend(ws, ID, 'part-1', 90);
    expect(bendOfPart(part(bent, 'part-1'))).toBeCloseTo(90, 0);
    ends(bent).forEach((p, i) => close(p, ends(ws)[i]));
    // above zero the middle rises on the page for a membrane drawn from left to right
    const points = pointsOnPage(part(bent, 'part-1'))!;
    expect(points.length).toBeGreaterThan(3);
    expect(Math.min(...points.map((p) => p[1]))).toBeLessThan(30 - 4);
    expect(Math.max(...points.map((p) => p[1]))).toBeCloseTo(30, 2);
    const straight = withBend(bent, ID, 'part-1', 0);
    expect(pointsOnPage(part(straight, 'part-1'))).toHaveLength(3);
    expect(bendOfPart(part(straight, 'part-1'))).toBe(0);
    // a membrane whose points were set by hand to another shape has no bend of its own, and no handle for one
    const byHand = changeDrawnPart(ws, ID, 'part-1', { pagePoints: [[20, 30], [30, 22], [40, 34], [50, 26], [60, 30]] });
    expect(bendOfPart(part(byHand, 'part-1'))).toBeNull();
    expect(bendKnob(part(byHand, 'part-1'), 3)).toBeNull();
    expect(unsavableDrawing(drawingOf(bent))).toBeNull();
  });

  it('is bent by the round handle at its middle and by the Bend field, and what sits in it stays in it', async () => {
    let start = put(project(), 'membrane', [40, 30]);
    start = put(start, 'protein', [40, 30]);
    start = sitInMembrane(start, ID, 'part-2', 'part-1');
    const page = await open(start);
    page.click(31, 30);
    await page.until(() => page.find('drawing-bend') && page.find('drawing-membrane-bend'), 'the handle and the field for the bend');
    expect(page.find('drawing-membrane-bend')!.value).toBe('0.000');
    const knob = bendKnob(page.part('part-1'), 3)!.knob;
    page.grab('drawing-bend', knob[0], knob[1]);
    page.move(knob[0], knob[1] - 5);
    page.up(knob[0], knob[1] - 5);
    expect(page.commits).toEqual(['Bent Membrane']);
    const bend = bendOfPart(page.part('part-1'))!;
    // 5 mm off the straight way of a membrane of 50 mm: an eighth of a circle
    expect(bend).toBeCloseTo(45, 0);
    // the protein rides the membrane: it is still attached, and went up with the middle
    expect(page.part('part-2').attach?.to).toBe('part-1');
    expect(page.part('part-2').place.yMm).toBeLessThan(28);
    await page.until(() => String(page.find('drawing-membrane-bend')?.value).startsWith('45'), 'the bend shown in its field');
    page.type('drawing-membrane-bend', '0');
    await page.until(() => bendOfPart(page.part('part-1')) === 0, 'the membrane straight again');
    expect(page.commits[1]).toBe('Straightened Membrane');
  });
});

describe('drawing page: a diagram is made to fit the page, and the page stays', () => {
  it('makes a domain map and a topology diagram that are larger than the page narrower, and moves them onto it', () => {
    for (const tool of ['domains', 'topology'] as PartTool[]) {
      const ws = put(project({ widthMm: 50, heightMm: 40 }), tool, [45, 38]);
      const before = partPageBox(part(ws, 'part-1'));
      expect(before.x1 - before.x0, tool).toBeGreaterThan(50);
      const fitted = fittedOnPage(ws, ID, 'part-1');
      const box = partPageBox(part(fitted, 'part-1'));
      expect([drawingOf(fitted).widthMm, drawingOf(fitted).heightMm]).toEqual([50, 40]);
      expect(box.x0, tool).toBeGreaterThanOrEqual(0.9);
      expect(box.x1, tool).toBeLessThanOrEqual(49.1);
      expect(box.y1, tool).toBeLessThanOrEqual(39.1);
      // one that fits is left as it is
      expect(fittedOnPage(fitted, ID, 'part-1')).toBe(fitted);
    }
  });

  it('puts a new domain map on the page with the tool without changing the page', async () => {
    const page = await open(project({ widthMm: 50, heightMm: 40 }));
    page.fire('drawing-tool-domains', 'onClick');
    await page.until(() => page.find('drawing-tool-domains')?.getAttribute('aria-pressed') === 'true', 'the tool');
    page.click(25, 20);
    await page.until(() => page.ill().parts.length === 1);
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([50, 40]);
    const box = partPageBox(page.part('part-1'));
    expect(box.x0).toBeGreaterThanOrEqual(0.9);
    expect(box.x1).toBeLessThanOrEqual(49.1);
  });
});

describe('drawing page: rulers along the page', () => {
  it('has a ruler in millimeters on each of the four sides, which can be switched off', async () => {
    const page = await open(project());
    await page.until(() => page.findAll('drawing-ruler-').length === 4, 'the four rulers');
    expect(page.findAll('drawing-ruler-').map((n) => n.getAttribute('data-testid')!.slice('drawing-ruler-'.length)).sort()).toEqual(['bottom', 'left', 'right', 'top']);
    expect(page.pressed('drawing-rulers')).toBe('true');
    // as long as the page: 80 mm across and 60 mm down, at 96 pixels to the inch
    const top = page.find('drawing-ruler-top')!;
    expect(Number(top.getAttribute('width'))).toBeCloseTo(80 * MM_TO_PX, 3);
    expect(Number(page.find('drawing-ruler-bottom')!.getAttribute('width'))).toBeCloseTo(80 * MM_TO_PX, 3);
    expect(Number(page.find('drawing-ruler-left')!.getAttribute('height'))).toBeCloseTo(60 * MM_TO_PX, 3);
    expect(Number(page.find('drawing-ruler-right')!.getAttribute('height'))).toBeCloseTo(60 * MM_TO_PX, 3);
    // a mark at every millimeter, each where that millimeter of the page is, and a number at every ten
    const marks = top.all().filter((n) => n.nodeName.toLowerCase() === 'line');
    expect(marks).toHaveLength(81);
    expect(Number(marks[10].getAttribute('x1'))).toBeCloseTo(10 * MM_TO_PX, 3);
    expect(top.all().filter((n) => n.nodeName.toLowerCase() === 'text').map((n) => n.textContent)).toEqual(['0', '10', '20', '30', '40', '50', '60', '70', '80']);
    const down = page.find('drawing-ruler-left')!.all().filter((n) => n.nodeName.toLowerCase() === 'line');
    expect(down).toHaveLength(61);
    expect(Number(down[25].getAttribute('y1'))).toBeCloseTo(25 * MM_TO_PX, 3);
    // the rulers are not parts of the drawing, and the sheet is as large as before
    expect(page.ill().parts).toHaveLength(0);
    expect((page.find('drawing-sheet')!.style as { width?: string }).width).toBe(`${80 * MM_TO_PX}px`);

    page.fire('drawing-rulers', 'onClick');
    await page.until(() => page.findAll('drawing-ruler-').length === 0, 'no rulers');
    expect(page.pressed('drawing-rulers')).toBe('false');
    page.fire('drawing-rulers', 'onClick');
    await page.until(() => page.findAll('drawing-ruler-').length === 4, 'the rulers again');
    expect(page.commits).toEqual([]);
  });

  it('follows the size of the page', async () => {
    const page = await open(project({ widthMm: 50, heightMm: 40 }));
    await page.until(() => page.findAll('drawing-ruler-').length === 4, 'the four rulers');
    expect(Number(page.find('drawing-ruler-top')!.getAttribute('width'))).toBeCloseTo(50 * MM_TO_PX, 3);
    expect(page.find('drawing-ruler-right')!.all().filter((n) => n.nodeName.toLowerCase() === 'line')).toHaveLength(41);
  });

  it('thins the marks and the numbers out as the page is shown smaller', () => {
    expect(rulerSteps(MM_TO_PX)).toEqual({ mark: 1, number: 10 });
    expect(rulerSteps(2)).toEqual({ mark: 5, number: 10 });
    expect(rulerSteps(1)).toEqual({ mark: 5, number: 20 });
    expect(rulerSteps(0.5)).toEqual({ mark: 10, number: 50 });
    expect(rulerSteps(0.2)).toEqual({ mark: 10, number: 100 });
  });
});

describe('drawing page: groups and locks', () => {
  it('selects, moves and copies a group as one; with Ctrl one part of it', async () => {
    const page = await open(put(put(put(project(), 'rect', [20, 20]), 'ellipse', [45, 20]), 'rect', [60, 48]));
    expect([page.find('arrange-group')!.hasAttribute('disabled'), page.find('arrange-ungroup')!.hasAttribute('disabled')]).toEqual([true, true]);
    page.click(20, 20);
    await page.selected('part-1');
    page.click(45, 20, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    await page.until(() => !page.find('arrange-group')!.hasAttribute('disabled'), 'Group offered');
    page.key('g', { ctrlKey: true });
    await page.until(() => page.part('part-1').group === 'group-1', 'the group');
    expect(page.part('part-2').group).toBe('group-1');
    expect(page.commits).toEqual(['Grouped 2 parts']);
    await page.until(() => page.find('drawing-group-of-part-1') !== undefined, 'the group in the list of parts');
    expect([page.text('drawing-group-of-part-1'), page.text('drawing-group-of-part-2'), page.find('drawing-group-of-part-3')]).toEqual(['G1', 'G1', undefined]);
    // let go, then a click on one part of the group: both are selected
    page.click(5, 55);
    await page.selected();
    page.click(45, 20);
    await page.selected('part-1', 'part-2');
    // dragged by one of them, both move
    page.down(45, 20);
    page.move(48, 23);
    page.move(50, 26);
    page.up(50, 26);
    await page.until(() => page.part('part-1').place.xMm === 25, 'the group moved');
    expect([page.part('part-1').place.yMm, page.part('part-2').place.xMm, page.part('part-2').place.yMm]).toEqual([26, 50, 26]);
    expect(page.part('part-3').place).toMatchObject({ xMm: 60, yMm: 48 });
    // with Ctrl: that part alone, and it moves alone
    page.click(50, 26, { ctrlKey: true });
    await page.selected('part-2');
    // a click on the group again takes all of it; Shift adds and takes away whole groups
    page.click(25, 26);
    await page.selected('part-1', 'part-2');
    page.click(60, 48, { shiftKey: true });
    await page.selected('part-1', 'part-2', 'part-3');
    page.click(50, 26, { shiftKey: true });
    await page.selected('part-3');
    // copies of a group are a group of their own
    page.click(25, 26);
    await page.selected('part-1', 'part-2');
    page.key('d', { ctrlKey: true });
    await page.until(() => page.ill().parts.length === 5, 'the copies');
    expect(page.ill().parts.slice(3).map((p) => p.group)).toEqual(['group-2', 'group-2']);
    await page.selected('part-4', 'part-5');
    // taken apart again, with the keyboard or the bar
    page.key('g', { ctrlKey: true, shiftKey: true });
    await page.until(() => page.part('part-4').group === undefined, 'no group');
    expect(page.part('part-1').group).toBe('group-1');
    expect(page.commits.slice(-2)).toEqual(['Duplicated 2 parts', 'Ungrouped']);
    await page.until(() => page.find('drawing-group-of-part-4') === undefined, 'the copies shown as parts on their own');
    // the copies lie on the group: they are deleted, and the group is as it was
    page.key('Delete');
    await page.until(() => page.ill().parts.length === 3, 'the copies gone');
    page.click(25, 26);
    await page.selected('part-1', 'part-2');
    page.fire('arrange-ungroup', 'onClick');
    await page.until(() => page.part('part-1').group === undefined, 'no group');
    await page.until(() => page.find('drawing-group-of-part-1') === undefined, 'no group in the list');
    // a click on one of two selected parts that are no group leaves that one
    page.click(25, 26);
    await page.selected('part-1');
    // deleting a group takes all of it
    page.click(50, 26, { shiftKey: true });
    await page.selected('part-1', 'part-2');
    page.fire('arrange-group', 'onClick');
    await page.until(() => page.find('drawing-group-of-part-1') !== undefined, 'a group again');
    page.click(5, 55);
    await page.selected();
    page.click(25, 26);
    await page.selected('part-1', 'part-2');
    page.key('Delete');
    await page.until(() => page.ill().parts.length === 1, 'both gone');
    expect(page.ill().parts.map((p) => p.id)).toEqual(['part-3']);
  });

  it('leaves a locked part where it is: a click goes through it, and the list of parts unlocks it', async () => {
    // a large rectangle in front of a small ellipse
    let ws = put(project(), 'ellipse', [40, 30]);
    const large = defaultPart('rect', [40, 30]);
    ws = addDrawnPart(ws, ID, { ...large, params: { ...large.params, widthMm: 60, heightMm: 40 } } as typeof large).workspace;
    const page = await open(ws);
    expect(page.find('arrange-unlock-all')!.hasAttribute('disabled')).toBe(true);
    page.click(40, 30);
    await page.selected('part-2');
    page.key('2', { ctrlKey: true });
    await page.until(() => page.part('part-2').locked === true, 'the lock');
    await page.selected();
    expect(page.commits).toEqual(['Locked Rectangle']);
    // where both are, the click reaches the ellipse behind; where only the locked one is, nothing
    page.click(40, 30);
    await page.selected('part-1');
    page.click(15, 15);
    await page.selected();
    // Ctrl+A leaves it out
    page.key('a', { ctrlKey: true });
    await page.selected('part-1');
    // chosen from the list it has a box and no handles, and it is neither moved nor deleted
    page.fire('drawing-part-part-2', 'onClick', { shiftKey: false });
    await page.selected('part-2');
    expect(page.findAll('drawing-handle-')).toHaveLength(0);
    expect(page.find('drawing-selected-part-2')!.getAttribute('class')).toContain('ilp-locked');
    page.key('Delete');
    page.key('ArrowRight');
    await pause(30);
    expect(page.ill().parts).toHaveLength(2);
    expect(page.part('part-2').place.xMm).toBe(40);
    expect(page.notes[0]).toBe('Rectangle is locked. Unlock with the lock beside the name in the list of parts.');
    // the lock beside its name
    expect([page.pressed('drawing-lock-part-2'), page.pressed('drawing-lock-part-1')]).toEqual(['true', 'false']);
    page.fire('drawing-lock-part-2', 'onClick');
    await page.until(() => page.part('part-2').locked === undefined, 'free again');
    expect(page.commits[1]).toBe('Unlocked Rectangle');
    await page.until(() => page.findAll('drawing-handle-').length > 0, 'its handles again');
    // from the bar: lock what is selected, and set everything free
    page.fire('arrange-lock', 'onClick');
    await page.until(() => page.part('part-2').locked === true, 'locked from the bar');
    await page.until(() => !page.find('arrange-unlock-all')!.hasAttribute('disabled'), 'Unlock all offered');
    page.fire('arrange-unlock-all', 'onClick');
    await page.until(() => page.part('part-2').locked === undefined, 'everything free');
    expect(page.commits.slice(-2)).toEqual(['Locked Rectangle', 'Unlocked every part']);
  });

  it('lines a group up and spreads it as one', () => {
    let ws = put(put(put(put(project({ widthMm: 120, heightMm: 60 }), 'rect', [20, 20]), 'rect', [30, 30]), 'rect', [60, 45]), 'rect', [100, 20]);
    ws = groupParts(ws, ID, ['part-1', 'part-2']).workspace;
    const all = ['part-1', 'part-2', 'part-3', 'part-4'];
    expect(unitCount(drawingOf(ws), all)).toBe(3);
    const pair = (w: SigCurveWorkspace) => partsPageBox([part(w, 'part-1'), part(w, 'part-2')])!;
    const apart = (w: SigCurveWorkspace): number[] => [part(w, 'part-2').place.xMm - part(w, 'part-1').place.xMm, part(w, 'part-2').place.yMm - part(w, 'part-1').place.yMm];
    // right edges in line: the group goes as one, its parts keep their distance
    const right = alignUnits(ws, ID, all, 'right');
    close([pair(right).x1, partPageBox(part(right, 'part-3')).x1], [108, 108]);
    close(apart(right), [10, 10]);
    // a group alone is lined up on the page, as one part is
    const onPage = alignUnits(ws, ID, ['part-1', 'part-2'], 'left');
    close([pair(onPage).x0, ...apart(onPage)], [0, 10, 10]);
    // spread across: the gap from the group to part-3 is the gap from part-3 to part-4
    const spread = distributeUnits(ws, ID, all, 'across');
    const [g, b3, b4] = [pair(spread), partPageBox(part(spread, 'part-3')), partPageBox(part(spread, 'part-4'))];
    expect(b3.x0 - g.x1).toBeCloseTo(b4.x0 - b3.x1, 2);
    close(apart(spread), [10, 10]);
    close([g.x0, b4.x1], [pair(ws).x0, 108]);
    // a locked part is left out of what is done by hand
    expect(freeParts(drawingOf(lockParts(ws, ID, ['part-3'], true)), all)).toEqual(['part-1', 'part-2', 'part-4']);
  });
});

describe('drawing page: connectors', () => {
  const three = (): SigCurveWorkspace => put(put(put(project({ widthMm: 100, heightMm: 60 }), 'rect', [15, 30]), 'rect', [85, 30]), 'ellipse', [50, 30]);
  const way = (p: IllustrationPart): Point2[] => pointsOnPage(p)!.map(([x, y]): Point2 => [x, y]);

  it('finds the part under each end of a connector and the side that looks at the other end', () => {
    const ws = three();
    const [first, second] = connectorEnds(ws, drawingOf(ws), [15, 30], [85, 30]);
    // on the edge of each, on the side that looks at the other
    expect(first).toMatchObject({ hostId: 'part-1', anchor: { kind: 'path' }, point: [23, 30], what: 'the outline of Rectangle' });
    expect(second).toMatchObject({ hostId: 'part-2', anchor: { kind: 'path' }, point: [77, 30] });
    // across from where the pointer was: a little above the middle of the first, a little below that of the second
    expect(connectorEnds(ws, drawingOf(ws), [12, 27], [88, 33]).map((t) => t?.point)).toEqual([[23, 27], [77, 33]]);
    // one end over nothing: the other holds on by the side that looks at it; both ends over the same part: one holds
    expect(connectorEnds(ws, drawingOf(ws), [15, 30], [18, 55])).toMatchObject([{ hostId: 'part-1', point: [15, 35] }, null]);
    expect(connectorEnds(ws, drawingOf(ws), [12, 30], [18, 30])[1]).toBeNull();
    // one part above the other: from the bottom of the upper to the top of the lower, each under or over the pointer
    const stacked = put(put(project(), 'rect', [40, 10]), 'rect', [44, 45]);
    expect(connectorEnds(stacked, drawingOf(stacked), [40, 10], [44, 45]).map((t) => t?.point)).toEqual([[40, 15], [44, 40]]);
    // on an oval the end is on the oval itself, not on the box around it
    const oval = put(put(project(), 'ellipse', [20, 20]), 'rect', [60, 40]);
    const onOval = connectorEnds(oval, drawingOf(oval), [20, 17], [60, 40])[0]!;
    const e0 = part(oval, 'part-1') as IllustrationPart & { params: { widthMm: number; heightMm: number } };
    expect(((onOval.point[0] - 20) / (e0.params.widthMm / 2)) ** 2 + ((onOval.point[1] - 20) / (e0.params.heightMm / 2)) ** 2).toBeCloseTo(1, 1);
    // on a diagram the end is where it was pointed at
    const map = put(put(project(), 'domains', [40, 40]), 'rect', [40, 8]);
    const box = partPageBox(part(map, 'part-1'));
    const at: Point2 = [(box.x0 + box.x1) / 2 - 5, (box.y0 + box.y1) / 2];
    expect(connectorEnds(map, drawingOf(map), [40, 8], at)[1]).toMatchObject({ hostId: 'part-1', anchor: { kind: 'box' }, point: [Math.round(at[0] * 1000) / 1000, Math.round(at[1] * 1000) / 1000], what: 'a place on Domain map' });
  });

  it('draws a connector from one part to another: it stays on both and goes around what lies between', async () => {
    const page = await open(three());
    await page.tool('connector');
    page.down(15, 30);
    page.move(40, 30);
    page.move(85, 30);
    page.up(85, 30);
    await page.until(() => page.ill().parts.length === 4, 'the connector');
    expect(page.commits).toEqual(['Added a connector']);
    const made = page.part('part-4');
    expect(made).toMatchObject({ type: 'arrow', name: 'Connector', params: { route: 'elbow', head: 'arrow' }, attach: { to: 'part-1', anchor: { kind: 'path' } }, attachEnd: { to: 'part-2', anchor: { kind: 'path' } } });
    const first = way(made);
    expect([first[0], first[first.length - 1]]).toEqual([[23, 30], [77, 30]]);
    // around the ellipse in the middle: more than a straight line, with right angles only
    expect(first.length).toBeGreaterThan(2);
    expect(first.slice(1).every((p, i) => Math.abs(p[0] - first[i][0]) < 1e-6 || Math.abs(p[1] - first[i][1]) < 1e-6)).toBe(true);

    // selected, it is held by its two ends: no points between, no handles to resize it
    await page.tool('select');
    page.fire('drawing-part-part-4', 'onClick', { shiftKey: false });
    await page.selected('part-4');
    await page.until(() => page.findAll('drawing-point-').length === 2, 'its two ends');
    expect(page.findAll('drawing-point-').map((n) => n.getAttribute('data-testid'))).toEqual(['drawing-point-0', `drawing-point-${first.length - 1}`]);
    expect(page.findAll('drawing-handle-')).toHaveLength(0);
    expect(page.find('drawing-arrow-route')!.props.value).toBe('elbow');
    expect(page.find('drawing-arrow-curved')).toBeUndefined();
    expect(page.text('drawing-arrow-note')).toContain('It finds its way again whenever a part moves.');

    // the part in between is dragged out of the way: the connector is straight
    page.click(5, 5);
    await page.selected();
    page.down(50, 30);
    page.move(50, 20);
    page.move(50, 8);
    page.up(50, 8);
    await page.until(() => page.part('part-3').place.yMm === 8, 'the ellipse moved');
    expect(way(page.part('part-4'))).toEqual([[23, 30], [77, 30]]);
    // a part at its end is dragged down: the connector stays on it
    page.down(85, 30);
    page.move(85, 40);
    page.move(85, 50);
    page.up(85, 50);
    await page.until(() => page.part('part-2').place.yMm === 50, 'the end part moved');
    const after = way(page.part('part-4'));
    expect([after[0], after[after.length - 1]]).toEqual([[23, 30], [77, 50]]);
    expect(after).toHaveLength(4);

    // the way of an arrow is a setting: the shortest way around, or as drawn
    page.fire('drawing-part-part-4', 'onClick', { shiftKey: false });
    await page.selected('part-4');
    page.fire('drawing-arrow-route', 'onChange', { target: { value: 'around' } });
    await page.until(() => (page.part('part-4') as ArrowPart).params.route === 'around', 'the shortest way');
    expect(way(page.part('part-4'))).toEqual([[23, 30], [77, 50]]);
    page.fire('drawing-arrow-route', 'onChange', { target: { value: 'drawn' } });
    await page.until(() => (page.part('part-4') as ArrowPart).params.route === undefined, 'as drawn');
    await page.until(() => page.text('drawing-arrow-note').includes('Double-click the line to add a point'), 'the note of a drawn arrow');
    expect(page.find('drawing-arrow-curved')).toBeDefined();
  });
});

describe('drawing page: a timeline', () => {
  const timeline = (page: { part: (id: string) => IllustrationPart }): TimelinePart => page.part('part-1') as TimelinePart;

  it('adds a timeline with its tool: it fits on the page, and its settings are in the side panel', async () => {
    const page = await open(project({ widthMm: 80, heightMm: 60 }));
    await page.tool('timeline');
    page.click(40, 30);
    await page.until(() => page.ill().parts.length === 1, 'the timeline');
    await page.selected('part-1');
    expect(page.commits).toEqual(['Added a timeline']);
    const made = timeline(page);
    expect(made).toMatchObject({ type: 'timeline', name: 'Timeline', params: { from: -7, to: 28, unit: 'days' } });
    // made to fit: the ready timeline is wider than this page with its names
    const box = partPageBox(made);
    expect(box.x0).toBeGreaterThanOrEqual(0);
    expect(box.x1).toBeLessThanOrEqual(80);
    expect(made.params.widthMm).toBeLessThan(timelineStart('treatment').widthMm);
    expect(page.ill()).toMatchObject({ widthMm: 80, heightMm: 60 });
    await page.until(() => page.find('drawing-kind-timeline') !== undefined, 'the settings of the timeline');
    expect(page.text('drawing-part-fields')).toContain('Timeline');
    expect(page.findAll('timeline-row-r').map((n) => n.getAttribute('data-testid'))).toEqual(['timeline-row-r1', 'timeline-row-r2', 'timeline-row-r3']);
    expect(page.find('timeline-r1-items')!.props.value).toBe('-7-0 Acclimation #c9ced6\n0-21 Treatment\n21-28 Washout #c9ced6');
    expect(page.find('timeline-r2-items')!.props.value).toBe('0\n7\n14');

    // its span, its unit, what is under it, what is written
    page.type('timeline-to', '35');
    await page.until(() => timeline(page).params.to === 35, 'the end of the axis');
    page.type('timeline-unit', 'd');
    await page.until(() => timeline(page).params.unit === 'd', 'the unit');
    page.fire('timeline-names-rows', 'onChange', { target: { checked: false } });
    await page.until(() => timeline(page).params.names?.rows === false, 'the names of the rows hidden');
    page.fire('timeline-names-rows', 'onChange', { target: { checked: true } });
    await page.until(() => timeline(page).params.names === undefined, 'the names of the rows shown');
    expect(page.find('timeline-tick')!.props.value).toBe('7');
    page.fire('timeline-axis', 'onChange', { target: { value: 'bar' } });
    await page.until(() => timeline(page).params.axis === 'bar', 'a scale bar');
    await page.until(() => page.find('timeline-tick') === undefined, 'no ticks to set for a scale bar');
    page.fire('timeline-axis', 'onChange', { target: { value: 'numbers' } });
    await page.until(() => timeline(page).params.axis === undefined, 'the axis again');
    expect(page.commits.slice(1)).toEqual(['End of the timeline', 'Unit of time', 'Names of the rows hidden', 'Names of the rows shown', 'Under the timeline', 'Under the timeline']);
  });

  it('takes what a row holds as typed lines, says which line it could not read, and has rows added, changed and removed', async () => {
    const page = await open(project({ widthMm: 120, heightMm: 60 }));
    await page.tool('timeline');
    page.click(60, 30);
    await page.until(() => page.ill().parts.length === 1, 'the timeline');
    await page.until(() => page.find('timeline-r2-items') !== undefined, 'the rows');

    page.fire('timeline-r2-items', 'onChange', { target: { value: '0 First\n7\n14\n21 Last #d1495b' } });
    await page.until(() => page.find('timeline-r2-apply') !== undefined, 'the Apply button while typing');
    expect(timeline(page).params.rows[1]!.items).toHaveLength(3);
    page.fire('timeline-r2-items', 'onBlur');
    await page.until(() => timeline(page).params.rows[1]!.items.length === 4, 'the typed events');
    expect(timeline(page).params.rows[1]!.items).toEqual([{ id: 'i1', from: 0, label: 'First' }, { id: 'i2', from: 7 }, { id: 'i3', from: 14 }, { id: 'i4', from: 21, label: 'Last', color: '#d1495b' }]);
    expect(page.commits.at(-1)).toBe('Row: 4 lines');
    await page.until(() => page.find('timeline-r2-apply') === undefined, 'typing ended');

    // a line that cannot be read: the others are stored, the line stays in the box with what is wrong
    page.fire('timeline-r1-items', 'onChange', { target: { value: '0-21 Treatment\nlater Washout' } });
    await page.until(() => page.find('timeline-r1-apply') !== undefined, 'the Apply button of the first row');
    page.fire('timeline-r1-apply', 'onClick');
    await page.until(() => timeline(page).params.rows[0]!.items.length === 1, 'the line that could be read');
    await page.until(() => page.find('timeline-r1-problem') !== undefined, 'what is wrong');
    expect(page.text('timeline-r1-problem')).toBe('Line 2: "later Washout" does not begin with two times. Write the start and the end, then what it is: 0-14 Vehicle.');
    expect(page.find('timeline-r1-items')!.props.value).toBe('0-21 Treatment\nlater Washout');
    page.fire('timeline-r1-items', 'onChange', { target: { value: '0-21 Treatment\n21-28 Washout' } });
    page.fire('timeline-r1-items', 'onBlur');
    await page.until(() => timeline(page).params.rows[0]!.items.length === 2, 'the line put right');
    await page.until(() => page.find('timeline-r1-problem') === undefined, 'nothing wrong any more');

    // a row of another kind, its mark, a new row, the order of the rows, a row removed
    page.fire('timeline-r3-mark', 'onChange', { target: { value: 'star' } });
    await page.until(() => timeline(page).params.rows[2]!.mark === 'star', 'stars');
    page.fire('timeline-r3-kind', 'onChange', { target: { value: 'periods' } });
    await page.until(() => timeline(page).params.rows[2]!.kind === 'periods', 'a row of periods');
    expect(timeline(page).params.rows[2]!.mark).toBeUndefined();
    expect(timeline(page).params.rows[2]!.items.every((i) => i.to !== undefined && i.to > i.from)).toBe(true);
    page.fire('timeline-add-protocol', 'onClick');
    await page.until(() => timeline(page).params.rows.length === 4, 'a protocol row');
    expect(timeline(page).params.rows[3]).toMatchObject({ id: 'r4', kind: 'protocol', base: 0 });
    await page.until(() => page.find('timeline-r4-base') !== undefined, 'the settings of the protocol row');
    page.type('timeline-r4-base', '-80');
    await page.until(() => timeline(page).params.rows[3]!.base === -80, 'the level between the steps');
    page.type('timeline-r4-unit', 'mV');
    await page.until(() => timeline(page).params.rows[3]!.unit === 'mV', 'the unit of the levels');
    page.fire('timeline-r4-items', 'onChange', { target: { value: '0-14 -60..40/20' } });
    page.fire('timeline-r4-items', 'onBlur');
    await page.until(() => timeline(page).params.rows[3]!.items[0]?.levels?.length === 5, 'a family of steps');
    page.fire('timeline-r4-up', 'onClick');
    await page.until(() => timeline(page).params.rows[2]!.id === 'r4', 'the row moved up');
    await page.until(() => page.findAll('timeline-row-r').map((n) => n.getAttribute('data-testid')).join() === 'timeline-row-r1,timeline-row-r2,timeline-row-r4,timeline-row-r3', 'the rows drawn in their new order');
    page.fire('timeline-r2-remove', 'onClick');
    await page.until(() => timeline(page).params.rows.length === 3, 'a row removed');
    expect(timeline(page).params.rows.map((r) => r.id)).toEqual(['r1', 'r4', 'r3']);

    await page.until(() => page.findAll('timeline-row-r').length === 3, 'three rows drawn');
    // a ready timeline takes its place, at the size this one has
    const width = timeline(page).params.widthMm;
    page.fire('timeline-start', 'onChange', { target: { value: 'steps' } });
    await page.until(() => timeline(page).params.axis === 'bar', 'the voltage steps');
    expect(timeline(page).params).toMatchObject({ from: 0, to: 500, unit: 'ms', widthMm: width, rows: [{ kind: 'protocol', base: -80, unit: 'mV' }] });
    expect(page.commits.at(-1)).toBe('Timeline: Voltage steps (ms)');
  });

  it('takes the protocol of a recording of the project, and a row follows it or is typed here', async () => {
    const bare = createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 5 }, () => new Float32Array(401)) }] });
    const set = { ...bare, protocol: designedProtocol(bare, { holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level: -60, levelDelta: 20, duration: 200 }] }, { name: 'Vcmd', unit: 'mV' }) };
    const page = await open({ ...project({ widthMm: 120, heightMm: 60 }), traceSets: [set] });
    await page.tool('timeline');
    page.click(60, 30);
    await page.until(() => page.ill().parts.length === 1, 'the timeline');
    await page.until(() => page.find('timeline-start') !== undefined, 'the settings of the timeline');
    // no row of the ready timeline is a protocol, so none can follow yet
    expect(page.find('timeline-r1-recording')).toBeUndefined();

    page.fire('timeline-start', 'onChange', { target: { value: 'recording:rec' } });
    await page.until(() => timeline(page).params.rows[0]?.recording?.id === 'rec', 'the protocol of the recording');
    expect(timeline(page).params).toMatchObject({ from: 0, to: 400, unit: 'ms', axis: 'bar', rows: [{ id: 'r1', kind: 'protocol', base: -80, unit: 'mV', recording: { id: 'rec', name: 'Cell 3' }, items: [{ id: 'i1', from: 50, to: 250, value: -60, levels: [-40, -20, 0, 20] }] }] });
    expect(page.commits.at(-1)).toBe('Timeline: protocol of Cell 3');
    await page.until(() => page.find('timeline-r1-follows') !== undefined, 'what the row follows');
    expect(page.text('timeline-r1-follows')).toBe('The steps are those of the protocol Vcmd of Cell 3. Change them in the recording, with its stimulus designer: this row changes with it.');
    // nothing to type, no level or unit to set, and the time is that of the recording already
    for (const id of ['timeline-r1-items', 'timeline-r1-base', 'timeline-r1-unit', 'timeline-r1-time']) expect(page.find(id)).toBeUndefined();
    expect(page.find('timeline-r1-recording')!.props.value).toBe('rec');

    // typed here again: the steps stay, and can be changed
    page.fire('timeline-r1-recording', 'onChange', { target: { value: '' } });
    await page.until(() => timeline(page).params.rows[0]!.recording === undefined, 'steps typed here');
    await page.until(() => page.find('timeline-r1-items') !== undefined, 'the box of the steps');
    expect(page.find('timeline-r1-items')!.props.value).toBe('50-250 -60..20/20');
    expect(page.find('timeline-r1-base')!.props.value).toBe('-80');

    // a row of a timeline with another span of time follows, and takes the time of the recording when asked
    page.type('timeline-to', '1000');
    await page.until(() => timeline(page).params.to === 1000, 'another end');
    await page.until(() => page.find('timeline-to')!.props.value === '1000', 'the new end shown');
    page.fire('timeline-r1-recording', 'onChange', { target: { value: 'rec' } });
    await page.until(() => timeline(page).params.rows[0]!.recording?.id === 'rec', 'the row follows again');
    expect(page.commits.at(-1)).toBe('Row follows Cell 3');
    await page.until(() => page.find('timeline-r1-time') !== undefined, 'the button for the time of the recording');
    page.fire('timeline-r1-time', 'onClick');
    await page.until(() => timeline(page).params.to === 400, 'the time of the recording');
    await page.until(() => page.find('timeline-r1-time') === undefined, 'no button once the time is that of the recording');
  });

  it('keeps a row that follows a recording in the unit of the timeline, and says so when the timeline has no unit of time', async () => {
    const bare = createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: Array.from({ length: 5 }, () => new Float32Array(401)) }] });
    const set = { ...bare, protocol: designedProtocol(bare, { holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level: -60, levelDelta: 20, duration: 200 }] }, { name: 'Vcmd', unit: 'mV' }) };
    const page = await open({ ...project({ widthMm: 120, heightMm: 60 }), traceSets: [set] });
    await page.tool('timeline');
    page.click(60, 30);
    await page.until(() => page.ill().parts.length === 1, 'the timeline');
    await page.until(() => page.find('timeline-start') !== undefined, 'the settings of the timeline');
    // voltage steps typed here, on a timeline from 0 to 500 ms, which is then counted in seconds
    page.fire('timeline-start', 'onChange', { target: { value: 'steps' } });
    await page.until(() => timeline(page).params.axis === 'bar', 'the voltage steps');
    await page.until(() => page.find('timeline-unit')!.props.value === 'ms', 'the unit of the voltage steps shown');
    const typed = timeline(page).params.rows[0]!.items;
    page.type('timeline-unit', 's');
    await page.until(() => timeline(page).params.unit === 's', 'seconds');
    await page.until(() => page.find('timeline-unit')!.props.value === 's', 'seconds shown');
    // steps typed by hand keep their numbers: they are the user's
    expect(timeline(page).params.rows[0]!.items).toEqual(typed);

    // the row follows the recording, which counts in ms: 50 to 250 ms is 0.05 to 0.25 s
    page.fire('timeline-r1-recording', 'onChange', { target: { value: 'rec' } });
    await page.until(() => timeline(page).params.rows[0]!.recording?.id === 'rec', 'the row follows');
    expect(timeline(page).params.rows[0]!.items).toMatchObject([{ from: 0.05, to: 0.25, value: -60 }]);
    expect(timeline(page).params).toMatchObject({ from: 0, to: 500, unit: 's' });
    await page.until(() => page.find('timeline-r1-converted') !== undefined, 'the note that the times are converted');
    expect(page.text('timeline-r1-converted')).toBe('The recording counts in ms: its times are converted to the s of this timeline.');
    expect(page.find('timeline-r1-no-time-unit')).toBeUndefined();

    // the unit of the timeline changes: the steps are converted again
    page.type('timeline-unit', 'ms');
    await page.until(() => timeline(page).params.unit === 'ms', 'milliseconds');
    await page.until(() => page.find('timeline-unit')!.props.value === 'ms', 'milliseconds shown');
    expect(timeline(page).params.rows[0]!.items).toMatchObject([{ from: 50, to: 250 }]);
    expect(page.commits.at(-1)).toBe('Unit of time');
    await page.until(() => page.find('timeline-r1-converted') === undefined, 'nothing to convert');

    // something that is no unit of time: the numbers of the recording, and a warning
    page.type('timeline-unit', 'sweeps');
    await page.until(() => timeline(page).params.unit === 'sweeps', 'sweeps');
    expect(timeline(page).params.rows[0]!.items).toMatchObject([{ from: 50, to: 250 }]);
    await page.until(() => page.find('timeline-r1-no-time-unit') !== undefined, 'the warning');
    expect(page.text('timeline-r1-no-time-unit')).toBe(
      'This timeline counts in “sweeps”, which is not a unit of time Panelwise knows: the steps are placed by the numbers of the recording, which are in ms. Give the timeline a unit of time (ms, s, min, h, days, weeks) and they are converted to it, or use the time of the recording.',
    );
    // the time of the recording puts it right
    page.fire('timeline-r1-time', 'onClick');
    await page.until(() => timeline(page).params.unit === 'ms' && timeline(page).params.to === 400, 'the time of the recording');
    await page.until(() => page.find('timeline-r1-no-time-unit') === undefined, 'no warning');
  });
});

describe('drawing page: cut, copy, paste and duplicate', () => {
  afterEach(() => holdParts(null));
  const off = (page: Opened, id: string): boolean => page.find(id)!.hasAttribute('disabled');
  const right = (page: Opened, x: number, y: number): void => page.fire('drawing-canvas', 'onContextMenu', { clientX: x * MM_TO_PX, clientY: y * MM_TO_PX, button: 2, preventDefault: () => {} });

  it('copies and pastes with the buttons, each copy a step further, and the page stays', async () => {
    const page = await open(put(project(), 'rect', [20, 20]));
    expect(['cut', 'copy', 'paste', 'duplicate'].map((id) => [page.text(`drawing-edit-${id}`), off(page, `drawing-edit-${id}`)])).toEqual([['Cut', true], ['Copy', true], ['Paste', true], ['Duplicate', true]]);
    page.click(20, 20);
    await page.selected('part-1');
    await page.until(() => !off(page, 'drawing-edit-copy'), 'Copy offered');
    page.fire('drawing-edit-copy', 'onClick');
    expect(page.notes).toEqual(['Copied Rectangle. Paste here or in another drawing with Ctrl+V']);
    expect(page.steps()).toBe(0);
    await page.until(() => !off(page, 'drawing-edit-paste'), 'Paste offered');
    page.fire('drawing-edit-paste', 'onClick');
    await page.selected('part-2');
    page.fire('drawing-edit-paste', 'onClick');
    await page.selected('part-3');
    expect(places(page.ws())).toEqual([[20, 20], [23, 23], [26, 26]]);
    expect(page.commits).toEqual(['Pasted Rectangle', 'Pasted Rectangle']);
    page.fire('drawing-edit-duplicate', 'onClick');
    await page.selected('part-4');
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([80, 60]);
  });

  it('does the same with the keys, cuts, and leaves the keys of a text field alone', async () => {
    const page = await open(put(put(project(), 'rect', [70, 52]), 'ellipse', [20, 20]));
    page.click(70, 52);
    await page.selected('part-1');
    expect(page.key('c', { ctrlKey: true, target: { tagName: 'INPUT' } }).prevented).toBe(false);
    expect(heldParts()).toBeNull();
    expect(page.key('x', { ctrlKey: true }).prevented).toBe(true);
    await page.until(() => page.ill().parts.length === 1, 'the rectangle cut');
    await page.selected();
    // the first paste of what was cut brings it back to where it was
    page.key('v', { ctrlKey: true });
    await page.selected('part-3');
    expect(places(page.ws())[1]).toEqual([70, 52]);
    expect(page.part('part-3').name).toBe('Rectangle');
    // near the corner of the page the next one goes where there is room
    page.key('v', { ctrlKey: true });
    await page.selected('part-4');
    expect(places(page.ws())[2]).toEqual([67, 55]);
    page.key('d', { ctrlKey: true });
    await page.until(() => page.ill().parts.length === 4, 'a duplicate');
    expect(page.commits).toEqual(['Cut Rectangle', 'Pasted Rectangle', 'Pasted Rectangle', 'Duplicated Rectangle copy']);
  });

  it('says that there is nothing to paste', async () => {
    const page = await open(project());
    page.key('v', { ctrlKey: true });
    expect(page.notes[0]).toContain('Nothing to paste yet');
    expect(page.steps()).toBe(0);
  });

  it('opens a menu on a right click: it chooses the part, pastes where the click was, and Esc closes it', async () => {
    const page = await open(put(put(project(), 'rect', [20, 20]), 'ellipse', [50, 20]));
    right(page, 20, 20);
    await page.selected('part-1');
    await page.until(() => page.find('drawing-menu'), 'the menu');
    expect(off(page, 'drawing-menu-paste')).toBe(true);
    page.fire('drawing-menu-copy', 'onClick');
    await page.until(() => !page.find('drawing-menu'), 'the menu closed');
    right(page, 40, 45);
    await page.selected();
    await page.until(() => page.find('drawing-menu') && !off(page, 'drawing-menu-paste'), 'the menu of the page');
    page.fire('drawing-menu-paste', 'onClick');
    await page.selected('part-3');
    expect(places(page.ws())[2]).toEqual([40, 45]);
    right(page, 50, 20);
    await page.until(() => page.find('drawing-menu'), 'the menu');
    expect(page.key('Escape').prevented).toBe(true);
    await page.until(() => !page.find('drawing-menu'), 'the menu closed by Esc');
    await page.selected('part-2');
    right(page, 50, 20);
    await page.until(() => page.find('drawing-menu'), 'the menu');
    page.fire('drawing-menu-delete', 'onClick');
    await page.until(() => page.ill().parts.length === 2, 'the ellipse deleted');
  });

  it('pastes into a smaller drawing made to fit, tells so, and changes no page', async () => {
    const first = await open(put(put(project(), 'rect', [10, 20]), 'rect', [70, 20]));
    first.key('a', { ctrlKey: true });
    await first.selected('part-1', 'part-2');
    first.key('c', { ctrlKey: true });
    flushSync(() => root!.unmount());
    root = null;
    vi.unstubAllGlobals();
    const small = project({ widthMm: 40, heightMm: 30 });
    const page = await open({ ...small, id: 'another' });
    page.key('v', { ctrlKey: true });
    await page.until(() => page.ill().parts.length === 2, 'both pasted');
    const box = partsPageBox(page.ill().parts)!;
    expect(box.x0).toBeGreaterThanOrEqual(0);
    expect(box.x1).toBeLessThanOrEqual(40);
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([40, 30]);
    expect(page.notes.join()).toContain('made smaller. The page is as it was');
    expect(page.ws().layouts[0]!.panels[0]).toEqual(small.layouts[0]!.panels[0]);
  });
});

describe('drawing page: Edit points', () => {
  const dots = (page: Opened): string[] => page.findAll('drawing-outline-point-').map((n) => n.getAttribute('data-testid')!.slice('drawing-outline-point-'.length));
  const shapeOf = (page: Opened, id = 'part-1') => shownOutline(page.part(id))!;
  const ats = (page: Opened, id = 'part-1'): number[][] => shapeOf(page, id).points.map((p) => p.at.map((v) => Math.round(v * 100) / 100));
  const drag = (page: Opened, testId: string, from: Point2, to: Point2, more?: Record<string, unknown>): void => {
    page.grab(testId, from[0], from[1], more);
    page.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, more);
    page.up(to[0], to[1], more);
  };
  /** The page with one rectangle from (12, 15) to (28, 25), its points shown. */
  const rectangle = async (): Promise<Opened> => {
    const page = await open(put(project(), 'rect', [20, 20]));
    page.click(20, 20);
    await page.selected('part-1');
    await page.until(() => !page.find('drawing-edit-points')!.hasAttribute('disabled'), 'Edit points offered');
    page.fire('drawing-edit-points', 'onClick');
    await page.until(() => dots(page).length === 4, 'four points');
    return page;
  };

  it('shows the points of a shape from the bar, the side panel, the menu and by a double-click; nothing is changed by that', async () => {
    const page = await rectangle();
    expect(page.pressed('drawing-edit-points')).toBe('true');
    // the points stand in place of the other handles
    expect([page.findAll('drawing-handle-').length, page.chosen().length, page.find('drawing-shape-points')]).toEqual([0, 0, undefined]);
    expect(page.text('drawing-status')).toContain('Double-click the outline to add a point');
    expect(['drawing-points-strip', 'drawing-points'].map((id) => page.find(id) !== undefined)).toEqual([true, true]);
    page.fire('drawing-points-done', 'onClick');
    await page.selected('part-1');
    page.fire('drawing-shape-points', 'onClick');
    await page.until(() => dots(page).length === 4, 'from the side panel');
    page.key('Escape');
    await page.selected('part-1');
    page.double(20, 20);
    await page.until(() => dots(page).length === 4, 'by a double-click');
    page.key('Enter');
    await page.selected('part-1');
    page.fire('drawing-canvas', 'onContextMenu', { clientX: 20 * MM_TO_PX, clientY: 20 * MM_TO_PX, button: 2, preventDefault: () => {} });
    await page.until(() => page.find('drawing-menu-points'), 'the menu');
    page.fire('drawing-menu-points', 'onClick');
    await page.until(() => dots(page).length === 4, 'from the menu');
    expect(page.steps()).toBe(0);
    expect((page.part('part-1') as ShapePart).params.shape).toBe('rect');
  });

  it('moves a point; the others stay, and the page keeps its size; with Shift it goes straight', async () => {
    const page = await rectangle();
    expect(ats(page)).toEqual([[12, 15], [28, 15], [28, 25], [12, 25]]);
    drag(page, 'drawing-outline-point-1', [28, 15], [36, 9]);
    expect(ats(page)).toEqual([[12, 15], [36, 9], [28, 25], [12, 25]]);
    expect(page.commits).toEqual(['Moved a point of Rectangle']);
    await page.until(() => page.find('drawing-point-x')?.value === '36.000', 'its place in the side panel');
    drag(page, 'drawing-outline-point-1', [36, 9], [42, 11], { shiftKey: true });
    expect(ats(page)[1]).toEqual([42, 9]);
    expect([page.ill().widthMm, page.ill().heightMm]).toEqual([80, 60]);
    page.key('ArrowRight', { shiftKey: true });
    expect(ats(page)[1]).toEqual([43, 9]);
    await page.until(() => page.find('drawing-point-y')?.value === '9.000');
    page.type('drawing-point-y', '12');
    expect(ats(page)[1]).toEqual([43, 12]);
    // one step back at a time, to the rectangle it was
    for (let i = 0; i < 4; i++) page.key('z', { ctrlKey: true });
    await page.until(() => page.steps() === 0);
    expect((page.part('part-1') as ShapePart).params).toEqual({ shape: 'rect', widthMm: 16, heightMm: 10 });
  });

  it('adds and deletes points: buttons, double-click, Delete, Alt and a click', async () => {
    const page = await rectangle();
    expect([page.text('drawing-points-add'), page.text('drawing-points-remove'), page.find('drawing-points-remove')!.hasAttribute('disabled')]).toEqual(['Add point', 'Delete point', true]);
    page.fire('drawing-points-add', 'onClick');
    await page.until(() => dots(page).length === 5, 'a fifth point');
    expect(ats(page)[1]).toEqual([20, 15]);
    // the new point is the chosen one: it can be dragged or deleted at once
    await page.until(() => !page.find('drawing-points-remove')!.hasAttribute('disabled'), 'Delete point offered');
    page.fire('drawing-points-remove', 'onClick');
    await page.until(() => dots(page).length === 4, 'four again');
    page.double(28, 21);
    await page.until(() => dots(page).length === 5, 'by a double-click on the outline');
    close(ats(page)[2]!, [28, 21], 0);
    page.key('Delete');
    await page.until(() => dots(page).length === 4, 'by the key');
    page.grab('drawing-outline-point-0', 12, 15, { altKey: true });
    await page.until(() => dots(page).length === 3, 'by Alt and a click');
    page.key('Delete');
    expect(page.notes).toEqual(['A closed shape needs at least three points']);
    expect(page.ill().parts).toHaveLength(1);
    // with no point chosen, Delete does not take the whole shape away
    page.click(25, 20);
    await page.until(() => page.find('drawing-points-remove')!.hasAttribute('disabled'), 'no point chosen');
    page.key('Delete');
    expect(page.ill().parts).toHaveLength(1);
    expect(page.notes[1]).toContain('Click the point to delete first');
  });

  it('bends a side by its dot or where it is taken, and turns the handles of a smooth point', async () => {
    const page = await rectangle();
    drag(page, 'drawing-outline-side-0', [20, 15], [20, 10]);
    expect(page.commits).toEqual(['Bent a side of Rectangle']);
    expect(partPageBox(page.part('part-1')).y0).toBeCloseTo(10, 1);
    await page.until(() => shapeOf(page).points[0]!.out, 'a handle');
    // beside the dot, the side itself
    page.down(20, 25);
    page.move(20, 28);
    page.up(20, 30);
    expect(partPageBox(page.part('part-1')).y1).toBeCloseTo(30, 1);
    await page.until(() => page.steps() === 2);
    page.grab('drawing-outline-point-1', 28, 15);
    page.up(28, 15);
    await page.until(() => page.find('drawing-outline-handle-in'), 'the handle of the chosen point');
    expect(page.pressed('drawing-points-corner')).toBe('true');
    page.fire('drawing-points-smooth', 'onClick');
    await page.until(() => page.find('drawing-outline-handle-out'), 'both handles');
    const was = shapeOf(page).points[1]!;
    drag(page, 'drawing-outline-handle-out', was.out!, [was.out![0] + 4, was.out![1]]);
    const now = shapeOf(page).points[1]!;
    expect(now.smooth).toBe(true);
    close(now.at, was.at);
    close(now.out!, [was.out![0] + 4, was.out![1]]);
    // its other handle turned with it; with Alt it stays, which makes a corner
    expect(now.in![0]).toBeLessThan(was.in![0] - 0.5);
    await page.until(() => page.steps() === 4);
    drag(page, 'drawing-outline-handle-in', now.in!, [now.in![0] + 3, now.in![1] - 3], { altKey: true });
    expect(shapeOf(page).points[1]!.smooth).toBe(false);
    close(shapeOf(page).points[1]!.out!, now.out!);
  });

  it('rounds one corner or all, and sets an angle', async () => {
    const page = await rectangle();
    page.grab('drawing-outline-point-1', 28, 15);
    page.up(28, 15);
    await page.until(() => page.find('drawing-point-angle')?.value === '90', 'the angle of the corner');
    page.type('drawing-point-angle', '60');
    expect(ats(page).filter((_, i) => i !== 1)).toEqual([[12, 15], [28, 25], [12, 25]]);
    await page.until(() => page.find('drawing-point-angle')?.value === '60', 'sixty degrees');
    page.type('drawing-point-round', '2');
    const line = (): Extract<ShapePart['params'], { shape: 'line' }> => (page.part('part-1') as ShapePart).params as never;
    expect(line().roundMm).toEqual([0, 2, 0, 0]);
    // the two sides at the rounded corner are shown on to the point itself
    await page.until(() => page.findAll('drawing-outline-sharp-').length === 2, 'the sharp corner shown');
    await page.until(() => page.find('drawing-round')?.value === '', 'corners that differ');
    page.type('drawing-round', '1.5');
    expect(line().roundMm).toEqual([1.5, 1.5, 1.5, 1.5]);
    page.fire('drawing-point-all-smooth', 'onClick');
    expect(outlineOf(page.part('part-1'))![0]!.nodes.every(isSmoothPoint)).toBe(true);
    page.fire('drawing-point-all-corner', 'onClick');
    expect(line().handles).toBeUndefined();
    page.key('Escape');
    await page.selected('part-1');
    // the same rounding outside the points
    page.type('drawing-round', '3');
    expect(line().roundMm).toEqual([3, 3, 3, 3]);
    await page.until(() => page.find('drawing-round')?.value === '3.000', 'the new radius in its field');
    page.type('drawing-round', '0');
    expect(line().roundMm).toBeUndefined();
  });

  it('goes for ready shapes, curves, freeform shapes and arrows; an arrow has points only', async () => {
    let ws = addDrawnPart(project(), ID, { type: 'shape', name: 'Star', place: { xMm: 15, yMm: 15 }, params: { shape: 'path', commands: [{ op: 'M', x: -6, y: -6 }, { op: 'L', x: 6, y: -6 }, { op: 'C', x1: 8, y1: 0, x2: 8, y2: 2, x: 6, y: 6 }, { op: 'L', x: -6, y: 6 }, { op: 'Z' }] } }).workspace;
    ws = put(put(ws, 'curve', [50, 15]), 'arrow', [20, 45], [60, 45]);
    const page = await open(ws);
    page.double(15, 15);
    await page.until(() => dots(page).length === 4, 'the points of the free outline');
    drag(page, 'drawing-outline-point-0', [9, 9], [6, 7]);
    expect((page.part('part-1') as ShapePart).params.shape).toBe('path');
    expect(ats(page)[0]).toEqual([6, 7]);
    // a press on another part ends it and chooses that part
    page.click(20, 45);
    await page.selected('part-3');
    page.fire('drawing-edit-points', 'onClick');
    await page.until(() => dots(page).length === 2, 'the two ends of the arrow');
    expect([page.find('drawing-points-smooth'), page.find('drawing-points-corner')]).toEqual([undefined, undefined]);
    // the dot in the middle adds a point where it is dragged to
    drag(page, 'drawing-outline-side-0', [40, 45], [40, 52]);
    await page.until(() => dots(page).length === 3, 'a third point');
    expect(ats(page, 'part-3')).toEqual([[20, 45], [40, 52], [60, 45]]);
    page.key('Delete');
    await page.until(() => dots(page).length === 2, 'and away again');
    // a curve stays a curve while its points are moved, and keeps its bends once a handle was turned
    page.key('Escape');
    page.click(5, 55);
    await page.selected();
    const first = pointsOnPage(page.part('part-2'))![0]!;
    page.click(first[0], first[1]);
    await page.selected('part-2');
    page.fire('drawing-edit-points', 'onClick');
    await page.until(() => dots(page).length === 4, 'the points of the curve');
    drag(page, 'drawing-outline-point-0', first, [first[0], first[1] + 3]);
    expect((page.part('part-2') as ShapePart).params.shape).toBe('curve');
    await page.until(() => page.find('drawing-outline-handle-out'), 'its handle');
    const out = shapeOf(page, 'part-2').points[0]!.out!;
    drag(page, 'drawing-outline-handle-out', out, [out[0], out[1] - 4]);
    expect((page.part('part-2') as ShapePart).params).toMatchObject({ shape: 'line', handles: [{}, {}, {}, {}] });
  });

  it('a click beside the shape ends it and leaves the shape selected; another tool ends it too; a locked part has none', async () => {
    const page = await rectangle();
    page.click(60, 50);
    await page.selected('part-1');
    page.fire('drawing-edit-points', 'onClick');
    await page.until(() => dots(page).length === 4);
    await page.tool('ellipse');
    expect(dots(page)).toEqual([]);
    const locked = lockParts(page.ws(), ID, ['part-1'], true);
    expect(pointsEditable(part(locked, 'part-1'))).toEqual({ ok: false, why: 'Rectangle is locked' });
    expect(pointsEditable(part(put(page.ws(), 'ion', [40, 40]), 'part-2')).ok).toBe(false);
  });

  it('keeps straight on with Shift, and adds in the middle of the side after the chosen point', () => {
    close(heldStraight([10, 10], [20, 12]), [20, 10]);
    close(heldStraight([10, 10], [20, 21], 15), [20.5, 20.5]);
    const rect = shownOutline(part(put(project(), 'rect', [20, 20]), 'part-1'))!;
    expect(placeForPoint(rect, { run: 0, node: 1 })).toEqual([28, 20]);
    expect(placeForPoint(rect, null)).toEqual([20, 15]);
  });
});

describe('drawing page: the size of arrowheads, half arrows and reaction arrows', () => {
  it('draws a reaction arrow, changes its kind, the size of its heads, its distance and the line back', async () => {
    const page = await open(project());
    await page.tool('reaction');
    page.down(20, 30);
    page.move(30, 30);
    page.up(60, 30);
    await page.until(() => page.ill().parts.length === 1, 'the arrow');
    const params = (): ArrowPart['params'] => (page.part('part-1') as ArrowPart).params;
    expect(params()).toMatchObject({ head: 'half-left', pair: true });
    await page.selected('part-1');
    await page.until(() => page.pressed('drawing-arrow-kind-equilibrium') === 'true', 'its kind');
    expect([page.find('drawing-arrow-tail'), page.find('drawing-arrow-gap') !== undefined, page.find('drawing-arrow-size')!.value]).toEqual([undefined, true, '100']);
    page.type('drawing-arrow-size', '150');
    expect(params().endScale).toBe(1.5);
    await page.until(() => page.find('drawing-arrow-size')!.value === '150');
    page.fire('drawing-arrow-larger', 'onClick');
    expect(params().endScale).toBe(1.75);
    page.type('drawing-arrow-gap', '2.5');
    page.type('drawing-arrow-back', '60');
    expect(params()).toMatchObject({ gapMm: 2.5, backShare: 0.6 });
    await page.until(() => page.find('drawing-arrow-gap')!.value === '2.500');
    page.type('drawing-arrow-gap', '');
    expect(params().gapMm).toBeUndefined();
    page.fire('drawing-arrow-kind-half', 'onClick');
    expect([params().head, params().pair, params().endScale]).toEqual(['half-left', undefined, 1.75]);
    await page.until(() => page.find('drawing-arrow-tail'), 'its start again');
    page.fire('drawing-arrow-kind-both', 'onClick');
    expect([params().head, params().tail]).toEqual(['arrow', 'arrow']);
    await page.until(() => page.pressed('drawing-arrow-kind-both') === 'true');
    page.type('drawing-arrow-size', '100');
    expect('endScale' in params()).toBe(false);
  });
});
