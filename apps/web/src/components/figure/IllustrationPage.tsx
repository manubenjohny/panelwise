/**
 * The drawing page: one illustration on a page of its own, at its real size. Parts are added with the tools
 * on the left, moved, resized and turned on the sheet, and set in the panel on the right. "Back to figure"
 * leaves the page; the drawing is in the project all the time.
 *
 * Every change is one step that can be undone. While the mouse is down the page shows what the change would
 * give, worked out on a copy; the project gets it once, when the mouse is let go.
 *
 * A drawing can have states: the same parts with another conformation of a molecule, or with other parts
 * hidden. The page shows and changes the drawing as the chosen state has it (`world`); what a change means for
 * the drawing and its states is sorted out when it is stored (`editInState`).
 */
import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, Fragment } from 'react';
import {
  addConformation,
  addDrawnPart,
  addMolecule,
  attachPart,
  changeDrawnPart,
  changeIllustration,
  copyState,
  defaultPart,
  copiedFrom,
  copyParts,
  duplicateParts,
  groupMembers,
  groupParts,
  ungroupParts,
  lockParts,
  unlockAllParts,
  changePart,
  clearStateOverride,
  editInState,
  figureTypography,
  findIllustration,
  keepPictureOnly,
  moleculeStructure,
  orderParts,
  type AlignHow,
  type DistributeHow,
  partAt,
  partHidden,
  unsavableDrawing,
  removePart,
  removeState,
  renameState,
  residueAt,
  scaleIllustration,
  setIllustrationLook,
  stateWorld,
  statesOf,
  type AddConformationOptions,
  type Illustration,
  type IllustrationLook,
  type LayoutSpec,
  type MoleculeFile,
  type MoleculePart,
  type PartTool,
  type PieceMove,
  type SigCurveWorkspace,
  pageToPart,
  partToPage,
  changeTopologyLink,
  topologyLinkHandle,
  topologyLinkSizeAt,
  topologyPatch,
  topologyPieceAt,
  topologyPieceBox,
  topologyDomainSizeAt,
  topologyTextBoxes,
  changeTopologyDomain,
  domainMapPatch,
  domainMapTextBoxes,
  layoutTopology,
  moveDomainMapText,
  moveTopologyDomain,
  moveTopologyText,
  removeTopologyDomain,
  removeTopologyMarker,
  type DomainMapPart,
  type PartPlace,
  type TopologyPart,
  addArtwork,
  licenseWarning,
  outlineOf,
  pasteParts,
  setOutlineAngle,
  setOutlineKind,
  setOutlineRound,
  type OutlineRef,
  placeLibraryItem,
  type AddArtworkOptions,
  startFromStarterScene,
  addPtm,
  canCarryPtm,
  PROTEIN_DEFAULTS,
  withProteinKind,
  type ProteinKind,
  type ArtworkFile,
  READY_SHAPES,
  readyShapePart,
  shapeThrough,
  simplifyTrail,
  partBox,
  canCombine,
  combineParts,
  divideShapes,
  outlineShapes,
  COMBINE_NAMES,
  type CombineHow,
} from '@sigcurve/stat-core';
import { PTM_CHOICES, ProteinPicker, PtmPicker, ShapePicker, type PtmChoice } from './illustration/ToolPicker';
import { ShapeMathBar } from './illustration/ShapeMathBar';
import type { LibraryItemFile } from '@sigcurve/stat-data';
import { ArrangeBar } from './illustration/ArrangeBar';
import { EditBar, PartMenu, PointsButton } from './illustration/EditBar';
import { PointFields, PointStrip, type OutlineGrab } from './illustration/PointEditor';
import { countPaste, heldParts, holdParts, nextPasteStep, useHeldParts } from '../../store/drawingClipboard';

/** The first tool of each group of the tool rail: shapes, arrows, text, small things, cell parts, proteins, art. */
const TOOL_GROUP_STARTS: ReadonlySet<string> = new Set(['rect', 'arrow', 'label', 'ion', 'membrane', 'topology', 'artwork']);
import { LibraryDialog } from './illustration/LibraryDialog';
import { ARTWORK_ACCEPT, readArtworkFile } from '../../store/illustrationArt';
import type { LibraryFolder } from '../../store/illustrationLibrary';
import type { TopologyChoice } from './illustration/TopologySection';
import { Icon } from '../UI';
import { MoleculeFileDialog } from './MoleculeFileDialog';
import { ConformationDialog } from './illustration/ConformationDialog';
import { IllustrationSheet, type HandleGrab, type SheetDiagram, type SheetExtras } from './illustration/IllustrationSheet';
import { IllustrationSide } from './illustration/IllustrationSide';
import { StatesBar } from './illustration/StatesBar';
import { StatesTableDialog } from './illustration/StatesTableDialog';
import { NumField, TextField } from './illustration/fields';
import { BackIcon, ToolIcon, TOOLS, type PageTool } from './illustration/icons';
import { mm3, moleculeNameFromFile, withMoleculeEdit, type MoleculeEdit, type NewMolecule } from '../../store/moleculePanel';
import {
  cornersMiddle,
  cornersMoved,
  cornersTurned,
  fitPageToParts,
  fitZoom,
  MM_TO_PX,
  centeredOnPage,
  moveParts,
  partsInArea,
  selectableParts,
  pieceCorners,
  pieceIsThere,
  pieceRefName,
  pointsOnPage,
  placeTurned,
  resizeFromHandle,
  groupHandlePoint,
  bendFromDrag,
  fittedOnPage,
  withBend,
  groupScaleFromHandle,
  handlePoint,
  partsPageBox,
  withGroupScale,
  round3,
  snapForEnd,
  outgrewPage,
  placedOnPage,
  sceneOnPage,
  snapForPart,
  seatedWhereItLies,
  freePlaceNear,
  turnAbout,
  turnedPlace,
  withDrop,
  withLabelPointed,
  withPieceMoved,
  withPointMoved,
  withResize,
  zoomStep,
  type HandleId,
  type PieceRef,
  type Corners,
  type PageBox,
  type Point2,
  alignUnits,
  distributeUnits,
  freeParts,
  unitCount,
  connectorEnds,
  findsItsWay,
} from '../../store/illustrationPage';
import {
  heldStraight,
  nearestSide,
  placeForPoint,
  pointsEditable,
  samePoint,
  shownOutline,
  shownPoint,
  sidePlace,
  withOutlineHandleMoved,
  withOutlinePointAdded,
  withOutlinePointMoved,
  withOutlinePointRemoved,
  withShape,
  withSideBent,
} from '../../store/drawingOutline';
import { useOnPhone } from '../../store/phone';
import { usePinch } from '../usePinch';
import '../../styles/illustration-page.css';

export interface IllustrationPageProps {
  workspace: SigCurveWorkspace;
  /** The figure the drawing is shown in: its font and ink are the drawing's. */
  layout: LayoutSpec;
  illustrationId: string;
  /** Stores one change as one step that can be undone. */
  onCommit: (fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onBack: () => void;
  /** The page is in a window of its own: the button for the figure shows the window of the project and this one stays open. */
  ownWindow?: boolean;
  notify: (message: string) => void;
  /** A library folder to work with in place of the one the user chooses (for tests). */
  libraryFolder?: LibraryFolder;
  /** The state of the drawing the page opens in. Absent: the first, which is the drawing itself. */
  stateId?: string;
  /** Told when another state is shown. */
  onState?: (stateId: string | undefined) => void;
}

type Op = (ws: SigCurveWorkspace) => SigCurveWorkspace;
/** The pieces of one molecule: the one that is chosen, and whether pieces are moved on the sheet. */
interface PiecesOf {
  partId: string;
  chosen: PieceRef | null;
  moving: boolean;
}
type OpenDialog = { mode: 'add' } | { mode: 'edit'; partId: string } | { mode: 'conformation'; partId: string };

/** What a click on a text of a diagram chooses: the piece it belongs to, or the text itself. */
function choiceOfText(host: TopologyPart | DomainMapPart, key: string): TopologyChoice {
  const t = host.type === 'topology' ? topologyTextBoxes(host.params).find((x) => x.key === key) : undefined;
  if (t?.on && (t.role === 'helix' || t.role === 'link' || t.role === 'marker' || t.role === 'domain')) return { kind: t.role, id: t.on, share: 0.5 };
  return { kind: 'text', id: key, share: 0.5 };
}
/** The corners on the page of a box in the frame of a part. */
const boxOnPage = (place: PartPlace, b: { x0: number; y0: number; x1: number; y1: number }): Corners => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map((c) => partToPage(place, c as [number, number])) as Corners;
/** Where the choice for the rulers of the drawing page is kept on this computer. */
const RULERS_KEY = 'panelwise.drawing.rulers';

/** What the mouse is doing between going down and being let go. */
type Drag =
  /** `hit`: the part under the mouse; null when several selected parts are taken hold of between them. */
  | { kind: 'move'; ids: string[]; hit: string | null; wasChosen: boolean }
  /** A box drawn around parts to select them. `base`: what stays selected with them; `alone`: the parts of a group each for itself. */
  | { kind: 'area'; base: string[]; alone: boolean }
  | { kind: 'resize'; partId: string; handle: HandleId }
  | { kind: 'group-resize'; ids: string[]; handle: HandleId }
  | { kind: 'turn'; partId: string }
  | { kind: 'bend'; partId: string }
  | { kind: 'point'; partId: string; index: number }
  | { kind: 'outline-point'; partId: string; ref: OutlineRef; from: Point2 }
  | { kind: 'outline-handle'; partId: string; ref: OutlineRef; side: 'in' | 'out'; at: Point2; from: Point2 }
  | { kind: 'outline-side'; partId: string; ref: OutlineRef; t: number; from: Point2 }
  | { kind: 'outline-new'; partId: string; from: Point2 }
  | { kind: 'leader'; partId: string }
  | { kind: 'draw'; tool: PartTool }
  | { kind: 'piece'; partId: string; ref: PieceRef }
  | { kind: 'piece-turn'; partId: string; ref: PieceRef }
  | { kind: 'topology-size'; partId: string; linkId: string }
  /** A text of a topology diagram or a domain map, by its key; a domain of a topology diagram, and its corner. */
  | { kind: 'diagram-text'; partId: string; key: string }
  | { kind: 'diagram-domain'; partId: string; domainId: string }
  | { kind: 'diagram-domain-size'; partId: string; domainId: string };
interface Dragging {
  drag: Drag;
  start: Point2;
  startPx: Point2;
  last: Point2;
  moved: boolean;
  alt: boolean;
  shift: boolean;
  pointerId?: number;
  /** Where the pointer went while a line is drawn by hand. */
  trail?: Point2[];
}
/** What a drag gives: the change, its name for the history, and what to show meanwhile. */
interface Outcome {
  op: Op;
  summary: string;
  extras: SheetExtras;
  /** The change is not shown while the mouse is down (a molecule would be drawn again each time). */
  quiet?: boolean;
  /** The part that is new afterward. */
  made?: string;
  /** The piece of a molecule that was moved, once the change was made: a chain becomes a piece when it is first moved. */
  piece?: () => string | undefined;
  /** The point that is new afterward, while the points of a part are edited. */
  madePoint?: () => OutlineRef | null;
}

const LOOKS: ReadonlyArray<{ id: IllustrationLook; label: string; title: string }> = [
  { id: 'flat', label: 'Flat', title: 'Fills and outlines' },
  { id: 'line', label: 'Line', title: 'Outlines only, on white' },
  { id: 'soft', label: 'Soft', title: 'Fills with a paler tone inside, for a little depth' },
];
/** Tools that also draw from where the mouse went down to where it is let go. */
const LINE_TOOLS: readonly PartTool[] = ['line', 'arrow', 'reaction', 'inhibit', 'connector', 'curve', 'membrane', 'strand'];
/** Tools that also draw a box: from the corner where the mouse went down to the one where it is let go. */
const BOX_TOOLS: readonly PartTool[] = ['rect', 'ellipse', 'shape'];
/** Tools that draw point by point, a click each: a curve through the points, or straight sides. */
type PenTool = 'curve' | 'freeform';
const isPenTool = (tool: PartTool): tool is PenTool => tool === 'curve' || tool === 'freeform';
/** A line that is being drawn point by point. */
interface Pen {
  tool: PenTool;
  points: Point2[];
  /** Where the pointer is. */
  hover: Point2 | null;
}
/** The box of a part that is not in the drawing yet, on the page. */
const boxOfNew = (part: ReturnType<typeof defaultPart>): [Point2, Point2, Point2, Point2] => {
  const b = partBox(part as never);
  const [x, y] = [part.place.xMm, part.place.yMm];
  return [[x + b.x0, y + b.y0], [x + b.x1, y + b.y0], [x + b.x1, y + b.y1], [x + b.x0, y + b.y1]];
};
const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** "a rectangle", "an ion", "ions". */
/** A new protein shape of one kind at a point of the page, at the usual size of that kind. */
const newProtein = (kind: ProteinKind, at: Point2): ReturnType<typeof defaultPart> => {
  const first = defaultPart('protein', at);
  return first.type === 'protein' ? withProteinKind({ ...first, name: first.name ?? '' }, kind) : first;
};
const withArticle = (name: string): string => (name === 'Ions' ? 'ions' : name === 'DNA' ? 'DNA' : `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name.toLowerCase()}`);
const partIn = (d: Illustration | undefined, id: string) => d?.parts.find((p) => p.id === id);
const moleculeIn = (d: Illustration | undefined, id: string): MoleculePart | undefined => {
  const part = partIn(d, id);
  return part?.type === 'molecule' ? part : undefined;
};
/** The project as a state of the drawing shows it; the project itself for the first state. */
function worldOf(ws: SigCurveWorkspace, illustrationId: string, stateId: string | undefined): SigCurveWorkspace {
  if (stateId === undefined) return ws;
  try {
    return stateWorld(ws, illustrationId, stateId);
  } catch {
    return ws;
  }
}
/** How far the arrow keys move a piece of a molecule, mm; with Shift. */
const PIECE_STEP = { small: 0.5, large: 2 };

export function IllustrationPage({ workspace, layout, illustrationId, onCommit, onUndo, onRedo, canUndo = true, canRedo = true, onBack, ownWindow = false, notify, stateId: openIn, onState, libraryFolder }: IllustrationPageProps) {
  const artRef = useRef<HTMLInputElement>(null);
  const [library, setLibrary] = useState(false);
  const [tool, setTool] = useState<PageTool>('select');
  /** The protein shape and the modification that a click on the page adds: the ones chosen last. */
  const [picked, setPicked] = useState<{ protein: ProteinKind; ptm: PtmChoice; shape: string }>({ protein: 'gpcr', ptm: PTM_CHOICES[0]!, shape: 'triangle' });
  const pickedRef = useRef(picked);
  pickedRef.current = picked;
  /** A curve or a freeform shape that is being drawn point by point. */
  const [pen, setPen] = useState<Pen | null>(null);
  const penRef = useRef<Pen | null>(null);
  const setPenNow = useCallback((next: Pen | null) => {
    penRef.current = next;
    setPen(next);
  }, []);
  // another tool ends what was begun with this one
  useEffect(() => {
    if (penRef.current && penRef.current.tool !== tool) setPenNow(null);
  }, [tool, setPenNow]);
  const [stateChosen, setStateChosen] = useState<string | undefined>(openIn);
  const [pieces, setPieces] = useState<PiecesOf | null>(null);
  /** The piece of the selected topology diagram that is chosen: a helix, a loop, a tail, a marker. */
  const [topologyPiece, setTopologyPiece] = useState<{ partId: string; piece: TopologyChoice } | null>(null);
  const [selection, setSelection] = useState<string[]>([]);
  /** "Edit points": the part whose points are shown for editing, and the point that is chosen. */
  const [pointsOf, setPointsOf] = useState<{ partId: string; chosen: OutlineRef | null } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [snapOn, setSnapOn] = useState(true);
  // on a phone the settings of the part come up from the bottom, when they are asked for
  const phone = useOnPhone();
  const [sideOpen, setSideOpen] = useState(false);
  // rulers along the four sides of the page; the choice is remembered on this computer
  const [rulersOn, setRulersOn] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(RULERS_KEY) !== 'off';
    } catch {
      return true;
    }
  });
  const switchRulers = () =>
    setRulersOn((on) => {
      try {
        globalThis.localStorage?.setItem(RULERS_KEY, on ? 'off' : 'on');
      } catch {
        // not remembered then
      }
      return !on;
    });
  /** The project as a change in progress would leave it: shown, not stored. */
  const [preview, setPreview] = useState<SigCurveWorkspace | null>(null);
  const [extras, setExtras] = useState<SheetExtras>({});
  const [pointing, setPointing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [focusText, setFocusText] = useState<{ partId: string; n: number } | null>(null);
  const [scaleText, setScaleText] = useState('100');

  const canvasRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Dragging | null>(null);
  const frame = useRef<number | null>(null);
  const focusCount = useRef(0);
  const scaleTyped = useRef('100');
  /** The menu of a right click: where it opened in the window, and on the page. */
  const [menu, setMenu] = useState<{ x: number; y: number; at: Point2 } | null>(null);
  const menuRef = useRef(menu);
  const setMenuNow = (next: { x: number; y: number; at: Point2 } | null) => {
    menuRef.current = next;
    setMenu(next);
  };
  const canPaste = useHeldParts() !== null;
  /** The drawing as the project has it, with all its states. */
  const stored = findIllustration(workspace, illustrationId);
  // The state that is shown: the one chosen while the drawing has it (an undo may take it away), or else the first.
  const stateId = stateChosen !== undefined && stored?.states?.some((s) => s.id === stateChosen) ? stateChosen : undefined;
  /** The project as that state shows it: what the page draws, reads and changes. */
  const world = useMemo(() => worldOf(workspace, illustrationId, stateId), [workspace, illustrationId, stateId]);
  // What the handlers read: the state as of the last picture of the page, and what they changed since.
  // `ws` is the project as the chosen state shows it, `base` the project as it is stored.
  /** "Only this state": a part moved, its look and its settings then change only in the state that is shown. */
  const [own, setOwn] = useState(false);
  const ownRef = useRef(own);
  ownRef.current = own;
  /** Whether the table of states is open. */
  const [table, setTable] = useState(false);
  const live = useRef({ ws: world, base: workspace, stateId, selection, tool, zoom, snapOn, pointing, pieces, points: pointsOf, dialog: dialog !== null || library });
  live.current = { ws: world, base: workspace, stateId, selection, tool, zoom, snapOn, pointing, pieces, points: pointsOf, dialog: dialog !== null || library || table };

  const typography = useMemo(() => figureTypography(layout), [layout.journalPreset, layout.fontFamily, layout.fontSizePt]); // eslint-disable-line react-hooks/exhaustive-deps
  const committed = findIllustration(world, illustrationId);
  const illustration = findIllustration(preview ?? world, illustrationId) ?? committed;
  const pxPerMm = zoom * MM_TO_PX;

  const shownState = useRef(stateId);
  useEffect(() => {
    if (shownState.current === stateId) return;
    shownState.current = stateId;
    onState?.(stateId);
  }, [stateId, onState]);

  const pageAt = (e: { clientX: number; clientY: number }): Point2 => {
    const box = sheetRef.current?.getBoundingClientRect?.();
    const k = live.current.zoom * MM_TO_PX;
    return [(e.clientX - (box?.left ?? 0)) / k, (e.clientY - (box?.top ?? 0)) / k];
  };
  /** How near a click has to be to a line, mm: about five pixels, and never less than a millimeter. */
  const reachMm = (): number => Math.max(1, 5 / (live.current.zoom * MM_TO_PX));
  const drawing = (): Illustration | undefined => findIllustration(live.current.ws, illustrationId);

  const setPiecesNow = useCallback((next: PiecesOf | null) => {
    live.current.pieces = next;
    setPieces(next);
  }, []);
  const setPointsNow = useCallback((next: { partId: string; chosen: OutlineRef | null } | null) => {
    live.current.points = next;
    setPointsOf(next);
  }, []);
  const select = useCallback(
    (ids: string[]) => {
      live.current.selection = ids;
      setSelection(ids);
      // the pieces of a molecule are chosen and moved only while that molecule alone is selected
      const of = live.current.pieces;
      if (of && !(ids.length === 1 && ids[0] === of.partId)) setPiecesNow(null);
      setTopologyPiece((t) => (t && !(ids.length === 1 && ids[0] === t.partId) ? null : t));
      const edited = live.current.points;
      if (edited && !(ids.length === 1 && ids[0] === edited.partId)) setPointsNow(null);
    },
    [setPiecesNow, setPointsNow],
  );

  /**
   * Stores a change to the project as it is stored, as one step. False when it changed nothing or could not be
   * made (the reason is told). For the states themselves; everything else goes through `apply`.
   */
  const applyStored = useCallback(
    (op: Op, summary: string): boolean => {
      const L = live.current;
      const base = L.base;
      let done: SigCurveWorkspace;
      try {
        done = op(base);
      } catch (err) {
        notify(told(err));
        return false;
      }
      if (done === base) return false;
      // what a saved project could not give back is not kept: the reader of a project would repair it away
      const [was, now] = [findIllustration(base, illustrationId), findIllustration(done, illustrationId)];
      const problem = now && now !== was ? unsavableDrawing(now) : null;
      if (problem && !(was && unsavableDrawing(was))) {
        notify(problem);
        return false;
      }
      L.base = done;
      L.ws = worldOf(done, illustrationId, L.stateId);
      onCommit((prev) => {
        if (prev === base) return done;
        try {
          return op(prev);
        } catch {
          return prev;
        }
      }, summary);
      return true;
    },
    [onCommit, notify, illustrationId],
  );
  /**
   * Stores a change as one step. The change is made to the drawing as the chosen state shows it; which
   * conformation a molecule shows and what is hidden then go to that state, everything else to the drawing.
   */
  const apply = useCallback(
    (op: Op, summary: string, how?: { byHand?: boolean; wholePage?: boolean }): boolean => {
      const at = live.current.stateId;
      // The page never changes by itself. A part that a change made larger than the page is told, once, when it
      // first reaches over the edge; not after a drag on the page, where it is seen as it happens.
      const told: { over: string | null } = { over: null };
      const seen = (w: SigCurveWorkspace): Illustration | undefined => findIllustration(worldOf(w, illustrationId, at), illustrationId);
      // also without a state: what the states hold of their own goes along when the whole page moves
      const done = applyStored((ws) => {
        const next = editInState(ws, illustrationId, at, op, { own: ownRef.current, wholePage: how?.wholePage });
        told.over = how?.byHand ? null : outgrewPage(seen(ws), seen(next));
        return next;
      }, summary);
      if (done && told.over) notify(`${told.over} is now larger than the page. The page is as it was: resize it by its handles, or use Fit page to parts`);
      return done;
    },
    [applyStored, illustrationId, notify],
  );
  const show = useCallback((op: Op | null) => {
    if (!op) return setPreview(null);
    try {
      setPreview(op(live.current.ws));
    } catch {
      setPreview(null);
    }
  }, []);

  // ---- the zoom ------------------------------------------------------------------------------------------

  const fit = useCallback(() => {
    const d = findIllustration(live.current.ws, illustrationId);
    const room = canvasRef.current;
    if (d && room) setZoom(fitZoom(d, { width: room.clientWidth, height: room.clientHeight }, phone ? 26 : undefined));
  }, [illustrationId, phone]);
  useLayoutEffect(() => fit(), [fit]);

  // ---- what a drag gives ---------------------------------------------------------------------------------

  /** The box that is drawn around parts, and the parts that lie in it. */
  const areaOf = (d: Dragging, alone: boolean): { box: PageBox; inside: string[] } => {
    const box = { x0: Math.min(d.start[0], d.last[0]), y0: Math.min(d.start[1], d.last[1]), x1: Math.max(d.start[0], d.last[0]), y1: Math.max(d.start[1], d.last[1]) };
    return { box, inside: partsInArea(drawing(), box, alone) };
  };
  /** Worked out from the project as it is stored, every time: nothing of an earlier picture of the drag is kept. */
  const outcome = (d: Dragging, final: boolean): Outcome | null => {
    const ws = live.current.ws;
    const ill = findIllustration(ws, illustrationId);
    if (!ill) return null;
    const snapping = live.current.snapOn && !d.alt;
    const reach = reachMm();
    const by: Point2 = [d.last[0] - d.start[0], d.last[1] - d.start[1]];
    const g = d.drag;
    if (g.kind === 'area') return null;
    if (g.kind === 'move') {
      const ids = g.ids.filter((id) => partIn(ill, id));
      if (!ids.length) return null;
      const single = ids.length === 1 ? partIn(ill, ids[0]) : undefined;
      const what = single ? single.name : `${ids.length} parts`;
      const target = single && snapping ? snapForPart(ws, ill, single, d.last, reach, by) : null;
      if (single && target) {
        const sits = single.type === 'molecule' || single.type === 'shape';
        const already = sits && single.attach?.to === target.hostId;
        return {
          op: (w) => withDrop(w, illustrationId, single.id, target, by, !final),
          summary: already ? `Moved ${what}` : sits ? `Put ${what} in ${target.what}` : `Attached ${what} to ${target.what}`,
          extras: already ? {} : { snap: { point: target.point, pointer: d.last, text: `${sits ? 'Sit in' : 'Attach to'} ${target.what}` } },
        };
      }
      return { op: (w) => moveParts(w, illustrationId, ids, by[0], by[1]), summary: `Moved ${what}`, extras: {} };
    }
    if (g.kind === 'group-resize') {
      // several parts are resized as one, about the corner across from the handle
      const parts = g.ids.map((id) => partIn(ill, id)).filter((p) => p !== undefined);
      const box = partsPageBox(parts);
      if (!box) return null;
      const from = groupHandlePoint(box, g.handle);
      const to: Point2 = [from[0] + by[0], from[1] + by[1]];
      // a molecule is drawn again at its new size: only the box follows the mouse
      const slow = parts.some((p) => p.type === 'molecule');
      return { op: (w) => withGroupScale(w, illustrationId, g.ids, g.handle, to), summary: `Resized ${parts.length} parts`, extras: slow ? { box: groupScaleFromHandle(box, g.handle, to).corners } : {}, quiet: slow };
    }
    if (g.kind === 'topology-size') {
      // a loop or a tail of a topology diagram follows its handle, up or down
      const host = partIn(ill, g.partId);
      if (host?.type !== 'topology') return null;
      const size = topologyLinkSizeAt(host.params, g.linkId, pageToPart(host.place, d.last));
      if (size === null) return null;
      const changed: Op = (w) => changeDrawnPart(w, illustrationId, host.id, { params: topologyPatch(changeTopologyLink(host.params, g.linkId, { sizeMm: size })) });
      return { op: changed, summary: `Changed a loop of ${host.name}`, extras: {} };
    }
    if (g.kind === 'diagram-text' || g.kind === 'diagram-domain' || g.kind === 'diagram-domain-size') {
      const host = partIn(ill, g.partId);
      if (host?.type !== 'topology' && host?.type !== 'domains') return null;
      // the way the mouse went, as the diagram sees it: it may be turned, mirrored or scaled
      const [from, to] = [pageToPart(host.place, d.start), pageToPart(host.place, d.last)];
      const way: Point2 = [to[0] - from[0], to[1] - from[1]];
      if (host.type === 'domains') {
        if (g.kind !== 'diagram-text') return null;
        const text = domainMapTextBoxes(host.params).find((t) => t.key === g.key)?.text ?? 'a text';
        return { op: (w) => changeDrawnPart(w, illustrationId, host.id, { params: domainMapPatch(moveDomainMapText(host.params, g.key, way)) }), summary: `Moved the text ${text}`, extras: {} };
      }
      const store = (params: TopologyPart['params']): Op => (w) => changeDrawnPart(w, illustrationId, host.id, { params: topologyPatch(params) });
      if (g.kind === 'diagram-text') {
        const text = topologyTextBoxes(host.params).find((t) => t.key === g.key)?.text ?? 'a text';
        return { op: store(moveTopologyText(host.params, g.key, way)), summary: `Moved the text ${text}`, extras: {} };
      }
      const name = host.params.domains?.find((x) => x.id === g.domainId)?.name ?? 'a domain';
      if (g.kind === 'diagram-domain') return { op: store(moveTopologyDomain(host.params, g.domainId, way)), summary: `Moved ${name}`, extras: {} };
      const box = layoutTopology(host.params).domains.find((x) => x.id === g.domainId)?.box;
      // the corner goes as far as the mouse went
      const size = box ? topologyDomainSizeAt(host.params, g.domainId, [box.x1 + way[0], box.y1 + way[1]]) : null;
      return size ? { op: store(changeTopologyDomain(host.params, g.domainId, size)), summary: `Resized ${name}`, extras: {} } : null;
    }
    if (g.kind === 'draw' && g.tool === 'ptm') {
      // a modification goes on the part that was clicked, at the place of its edge nearest to the click
      const hit = partIn(ill, partAt(ws, ill, d.start, reach) ?? '');
      // a click on a mark that is there puts the new one on the same part
      const host = hit?.type === 'ptm' ? partIn(ill, hit.attach?.to ?? '') : hit;
      if (!host || !canCarryPtm(host)) {
        if (final) throw new Error('Click the protein, shape or molecule that carries the modification');
        return null;
      }
      const c = pickedRef.current.ptm;
      return { op: (w) => addPtm(w, illustrationId, host.id, c.kind, { near: d.start, ...(c.count ? { count: c.count } : {}), ...(c.form ? { form: c.form } : {}) }).workspace, summary: `Added ${c.title.toLowerCase()} to ${host.name}`, extras: {}, quiet: true, made: `part-${ill.nextPart}` };
    }
    if (g.kind === 'draw' && g.tool === 'scribble' && d.moved) {
      // drawn by hand: the way the pointer went, with only the points that matter for its course
      const trail = [...(d.trail ?? [d.start]), d.last];
      if (!final) return { op: (w) => w, summary: '', extras: { trail: { points: trail } }, quiet: true };
      const closes = trail.length > 8 && Math.hypot(d.last[0] - d.start[0], d.last[1] - d.start[1]) <= Math.max(1.5, reach);
      const points = simplifyTrail(closes ? trail.slice(0, -1) : trail, Math.max(0.12, reach / 8));
      if (points.length < 2) return null;
      const part = shapeThrough(points, { smooth: true, closed: closes });
      return { op: (w) => addDrawnPart(w, illustrationId, part).workspace, summary: `Added ${withArticle(part.name ?? 'line')}`, extras: {}, quiet: true, made: `part-${ill.nextPart}` };
    }
    if (g.kind === 'draw') {
      const drawn = LINE_TOOLS.includes(g.tool) && d.moved;
      // a rectangle, an ellipse or a ready shape dragged out to a size; with Shift square, or in its own proportions
      const boxed = BOX_TOOLS.includes(g.tool) && d.moved;
      const side = Math.max(Math.abs(by[0]), Math.abs(by[1]));
      const corner: Point2 = boxed && d.shift && g.tool !== 'shape' ? [d.start[0] + (Math.sign(by[0]) || 1) * side, d.start[1] + (Math.sign(by[1]) || 1) * side] : d.last;
      const first = g.tool === 'shape' ? readyShapePart(pickedRef.current.shape, d.start, boxed ? d.last : undefined, d.shift) : drawn || boxed ? defaultPart(g.tool, d.start, corner) : defaultPart(g.tool, d.start);
      const part = g.tool === 'protein' ? newProtein(pickedRef.current.protein, d.start) : first;
      // a connector holds on to the part under each of its ends, at the side that looks at the other end
      const ends = g.tool === 'connector' && drawn && snapping ? connectorEnds(ws, ill, d.start, d.last, reach) : null;
      const add: Op = (w) => {
        const added = addDrawnPart(w, illustrationId, part);
        if (ends) {
          const first = ends[0] ? attachPart(added.workspace, illustrationId, added.partId, ends[0], { onto: true }) : added.workspace;
          return ends[1] ? attachPart(first, illustrationId, added.partId, ends[1], { onto: true, end: true }) : first;
        }
        // a diagram that is larger than the page is made to fit on it: the page, and the figure with it, stay as they are
        if (part.type === 'domains' || part.type === 'topology' || part.type === 'timeline') return fittedOnPage(added.workspace, illustrationId, added.partId);
        // a receptor, a channel, a transporter or a pump put on a membrane stands in it
        return part.type === 'protein' ? seatedWhereItLies(added.workspace, illustrationId, added.partId) : added.workspace;
      };
      return { op: add, summary: `Added ${withArticle(part.name ?? 'part')}`, extras: drawn ? { line: [d.start, d.last] } : boxed ? { box: boxOfNew(part) } : {}, quiet: true, made: `part-${ill.nextPart}` };
    }
    if (g.kind === 'piece' || g.kind === 'piece-turn') {
      // only the box of the piece follows the mouse: the picture is drawn once, when it is let go
      const host = moleculeIn(ill, g.partId);
      const corners = host ? pieceCorners(ws, host, g.ref) : null;
      if (!host || !corners) return null;
      const name = pieceRefName(host, g.ref);
      const turned = g.kind === 'piece-turn' ? turnAbout(cornersMiddle(corners), d.start, d.last, d.shift) : 0;
      const move: PieceMove = g.kind === 'piece' ? { byMm: [round3(by[0]), round3(by[1])] } : { rollDeg: turned };
      let piece: string | undefined;
      return {
        op: (w) => {
          const moved = withPieceMoved(w, illustrationId, host.id, g.ref, move);
          piece = moved.pieceId;
          return moved.workspace;
        },
        summary: g.kind === 'piece' ? `Moved ${name} of ${host.name}` : `Turned ${name}`,
        extras: { piece: g.kind === 'piece' ? cornersMoved(corners, by) : cornersTurned(corners, turned) },
        quiet: true,
        piece: () => piece,
      };
    }
    const part = partIn(ill, g.partId);
    if (!part) return null;
    if (g.kind === 'resize') {
      const picture = part.type === 'molecule';
      // the handle goes as far as the mouse went, wherever on the handle it was taken
      const from = handlePoint(part, g.handle);
      const to: Point2 = [from[0] + by[0], from[1] + by[1]];
      return { op: (w) => withResize(w, illustrationId, part.id, g.handle, to, d.shift), summary: `Resized ${part.name}`, extras: picture ? { box: resizeFromHandle(part, g.handle, to).corners } : {}, quiet: picture };
    }
    if (g.kind === 'bend') {
      // a membrane curves as far as its handle is pulled off the straight way between its ends
      const bend = bendFromDrag(part, by);
      if (bend === null) return null;
      return { op: (w) => withBend(w, illustrationId, part.id, bend), summary: bend ? `Bent ${part.name}` : `Straightened ${part.name}`, extras: {} };
    }
    if (g.kind === 'turn') {
      const place = turnedPlace(part, d.start, d.last, d.shift);
      const picture = part.type === 'molecule';
      return {
        op: (w) => {
          const now = partIn(findIllustration(w, illustrationId), part.id);
          return now ? changeDrawnPart(w, illustrationId, part.id, { place: placeTurned(now.place, place.turnDeg ?? 0) }) : w;
        },
        summary: `Turned ${part.name}`,
        extras: picture ? { turning: { partId: part.id, byDeg: (place.turnDeg ?? 0) - (part.place.turnDeg ?? 0), place } } : {},
        quiet: picture,
      };
    }
    if (g.kind === 'point') {
      const points = pointsOnPage(part) ?? [];
      const isEnd = part.type === 'arrow' && (g.index === 0 || g.index === points.length - 1);
      const target = isEnd && snapping ? snapForEnd(ws, ill, part.id, d.last, reach) : null;
      return {
        op: (w) => {
          const moved = withPointMoved(w, illustrationId, part.id, g.index, target ? target.point : d.last);
          return target ? attachPart(moved, illustrationId, part.id, target, { onto: true, ...(g.index > 0 ? { end: true } : {}) }) : moved;
        },
        summary: target ? `Attached ${part.name} to ${target.what}` : `Changed ${part.name}`,
        extras: target ? { snap: { point: target.point, pointer: d.last, text: `Attach to ${target.what}` } } : {},
      };
    }
    if (g.kind === 'outline-point') {
      const asked: Point2 = [g.from[0] + by[0], g.from[1] + by[1]];
      const to = d.shift ? heldStraight(g.from, asked) : asked;
      return { op: (w) => withOutlinePointMoved(w, illustrationId, part.id, g.ref, to), summary: `Moved a point of ${part.name}`, extras: {} };
    }
    if (g.kind === 'outline-handle') {
      const asked: Point2 = [g.from[0] + by[0], g.from[1] + by[1]];
      const to = d.shift ? heldStraight(g.at, asked, 15) : asked;
      return { op: (w) => withOutlineHandleMoved(w, illustrationId, part.id, g.ref, g.side, to, d.alt), summary: `Bent ${part.name} at a point`, extras: {} };
    }
    if (g.kind === 'outline-side') {
      const to: Point2 = [g.from[0] + by[0], g.from[1] + by[1]];
      return { op: (w) => withSideBent(w, illustrationId, part.id, g.ref, to, g.t), summary: `Bent a side of ${part.name}`, extras: {} };
    }
    if (g.kind === 'outline-new') {
      const to: Point2 = [g.from[0] + by[0], g.from[1] + by[1]];
      return {
        op: (w) => {
          const made = withOutlinePointAdded(w, illustrationId, part.id, g.from);
          return made ? withOutlinePointMoved(made.workspace, illustrationId, part.id, made.ref, to) : w;
        },
        summary: `Added a point to ${part.name}`,
        extras: {},
        madePoint: () => withOutlinePointAdded(ws, illustrationId, part.id, g.from)?.ref ?? null,
      };
    }
    // the end of a label's leader
    const target = snapping ? withLabelPointed(ws, illustrationId, part.id, d.last, true, reach).target : null;
    return {
      op: (w) => withLabelPointed(w, illustrationId, part.id, d.last, snapping, reach).workspace,
      summary: target ? `Pointed ${part.name} at ${target.what}` : `Moved the leader of ${part.name}`,
      extras: target ? { snap: { point: target.point, pointer: d.last, text: `Point at ${target.what}` } } : {},
    };
  };

  const endPreview = () => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    setPreview(null);
    setExtras({});
  };
  const showDrag = () => {
    if (frame.current !== null) return;
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null;
      const d = dragRef.current;
      if (!d || !d.moved) return;
      if (d.drag.kind === 'area') return setExtras({ area: areaOf(d, d.drag.alone) });
      try {
        const out = outcome(d, false);
        if (!out) return;
        setExtras(out.extras);
        setPreview(out.quiet ? null : out.op(live.current.ws));
      } catch {
        // what cannot be made is told when the mouse is let go
        setPreview(null);
      }
    });
  };

  const begin = (drag: Drag, e: ReactPointerEvent, at: Point2) => {
    dragRef.current = { drag, start: at, startPx: [e.clientX, e.clientY], last: at, moved: false, alt: e.altKey === true, shift: e.shiftKey === true, pointerId: e.pointerId };
    try {
      canvasRef.current?.setPointerCapture?.(e.pointerId);
    } catch {
      // a pointer that is gone already cannot be held
    }
  };
  const track = (d: Dragging, e: ReactPointerEvent) => {
    if (typeof e.clientX !== 'number' || typeof e.clientY !== 'number') return;
    d.last = pageAt(e);
    d.alt = e.altKey === true;
    d.shift = e.shiftKey === true;
    if (!d.moved && Math.hypot(e.clientX - d.startPx[0], e.clientY - d.startPx[1]) >= 3) d.moved = true;
    if (d.drag.kind === 'draw' && d.drag.tool === 'scribble') {
      const trail = d.trail ?? (d.trail = [d.start]);
      const was = trail[trail.length - 1]!;
      if (Math.hypot(d.last[0] - was[0], d.last[1] - was[1]) >= Math.max(0.05, reachMm() / 12)) trail.push(d.last);
    }
  };
  /** Ends a line that was drawn point by point: it becomes a part. */
  const penDone = (tool: PenTool, points: Point2[], closed: boolean) => {
    setPenNow(null);
    if (points.length < 2) return;
    const part = shapeThrough(points, { smooth: tool === 'curve', closed });
    let made = '';
    const done = apply((w) => {
      const added = addDrawnPart(w, illustrationId, part);
      made = added.partId;
      return added.workspace;
    }, `Added ${withArticle(part.name ?? 'shape')}`);
    if (!done) return;
    select([made]);
    setTool('select');
  };
  /** One more point of a line that is drawn point by point. On the first point it closes; on the last one again it ends. */
  const penPoint = (tool: PenTool, d: Dragging) => {
    const now = penRef.current?.tool === tool ? penRef.current.points : [];
    const at = d.last;
    const near = (p: Point2): boolean => Math.hypot(at[0] - p[0], at[1] - p[1]) <= reachMm();
    if (now.length >= 3 && near(now[0]!)) return penDone(tool, now, true);
    if (now.length >= 2 && near(now[now.length - 1]!)) return penDone(tool, now, false);
    if (now.length && near(now[now.length - 1]!)) return;
    setPenNow({ tool, points: d.moved && !now.length ? [d.start, at] : [...now, at], hover: null });
  };
  const finish = (d: Dragging) => {
    endPreview();
    const g = d.drag;
    if (g.kind === 'area') {
      const ill = drawing();
      // with the tool for it, a click is a click on the part under it
      const hit = !d.moved && live.current.tool === 'area' && ill ? partAt(live.current.ws, ill, d.start, reachMm(), false) : null;
      const inside = d.moved ? areaOf(d, g.alone).inside : hit && ill ? (g.alone ? [hit] : freeParts(ill, groupMembers(ill, hit))) : [];
      if (!inside.length) return;
      select([...g.base, ...inside.filter((id) => !g.base.includes(id))]);
      // what was selected is moved with the tool for that
      return setTool('select');
    }
    // a curve or a freeform shape is drawn point by point; a curve can also be dragged out as a simple bow
    if (g.kind === 'draw' && isPenTool(g.tool) && (penRef.current !== null || !d.moved || g.tool === 'freeform')) return penPoint(g.tool, d);
    if (g.kind === 'diagram-text' || g.kind === 'diagram-domain') {
      // what was clicked or moved is chosen, for its settings
      const host = partIn(drawing(), g.partId);
      if (host?.type === 'topology' || host?.type === 'domains') setTopologyPiece({ partId: host.id, piece: g.kind === 'diagram-text' ? choiceOfText(host, g.key) : { kind: 'domain', id: g.domainId, share: 0.5 } });
    }
    if (!d.moved && g.kind !== 'draw') {
      // a click between selected parts lets go of them, as a click on empty paper does
      if (g.kind === 'move' && g.hit === null) return select([]);
      const edited = live.current.points;
      if (edited && g.kind === 'move' && edited.chosen) setPointsNow({ ...edited, chosen: null });
      // a click on one of several selected parts leaves that one selected
      if (g.kind === 'move' && g.hit !== null && g.wasChosen && !d.shift && live.current.selection.length > 1) {
        const whole = drawing();
        select(whole ? freeParts(whole, groupMembers(whole, g.hit)) : [g.hit]);
      }
      // a click on a topology diagram chooses the helix, loop or tail under it
      const hit = g.kind === 'move' && g.hit !== null && !d.shift ? partIn(drawing(), g.hit) : undefined;
      if (hit?.type === 'topology' && live.current.selection.length === 1) {
        const piece = topologyPieceAt(hit.params, pageToPart(hit.place, d.start), Math.max(0.6, reachMm()));
        setTopologyPiece(piece ? { partId: hit.id, piece } : null);
      }
      return;
    }
    let out: Outcome | null;
    try {
      out = outcome(d, true);
    } catch (err) {
      notify(told(err));
      return;
    }
    const madePoint = out?.madePoint?.();
    if (!out || !apply(out.op, out.summary, { byHand: true })) return;
    if (madePoint && 'partId' in g) setPointsNow({ partId: g.partId, chosen: madePoint });
    // a chain that was moved for the first time is a piece now
    const piece = out.piece?.();
    if (piece && (g.kind === 'piece' || g.kind === 'piece-turn')) setPiecesNow({ partId: g.partId, chosen: { pieceId: piece }, moving: live.current.pieces?.moving ?? true });
    if (g.kind === 'draw' && out.made) {
      select([out.made]);
      setTool('select');
      if (g.tool === 'label') setFocusText({ partId: out.made, n: ++focusCount.current });
    }
  };

  // ---- the mouse on the page -----------------------------------------------------------------------------

  /** The piece a residue belongs to: the one that names it, or its chain, which becomes a piece when it is moved. */
  const pieceUnder = (r: { chainId: string; number: number; insertion?: string; pieceId?: string }): PieceRef =>
    r.pieceId ? { pieceId: r.pieceId } : { chainId: r.chainId, residue: { chainId: r.chainId, number: r.number, ...(r.insertion ? { insertion: r.insertion } : {}) } };
  /**
   * Turns moving the pieces of a molecule on the sheet on or off. On: the molecule alone is selected, and a
   * click on it chooses a piece. Off: the piece that was chosen stays chosen in the side panel.
   */
  const movePieces = (partId: string, on: boolean, chosen?: PieceRef | null) => {
    const L = live.current;
    const host = moleculeIn(drawing(), partId);
    if (!host) return;
    const before = L.pieces?.partId === partId ? L.pieces.chosen : null;
    if (!on) return setPiecesNow(before ? { partId, chosen: before, moving: false } : null);
    try {
      moleculeStructure(L.ws, host);
    } catch (err) {
      return notify(told(err));
    }
    if (!host.drawing.frame) return notify('The picture of this molecule was made by an older version. Update it in Molecule settings first');
    if (dragRef.current) onCanvasCancel();
    L.pointing = null;
    setPointing(null);
    L.tool = 'select';
    setTool('select');
    if (!(L.selection.length === 1 && L.selection[0] === partId)) select([partId]);
    setPiecesNow({ partId, chosen: chosen === undefined ? before : chosen, moving: true });
  };
  const choosePiece = (partId: string, ref: PieceRef | null) => {
    const moving = live.current.pieces?.partId === partId && live.current.pieces.moving;
    setPiecesNow(ref || moving ? { partId, chosen: ref, moving } : null);
  };

  // ---- the points of a part ------------------------------------------------------------------------------

  /** The part whose points are edited, when it is there and may be changed. */
  const editedPart = () => {
    const of = live.current.points;
    const part = of ? partIn(drawing(), of.partId) : undefined;
    return of && part && pointsEditable(part).ok ? { part, chosen: of.chosen } : null;
  };
  const endPoints = () => {
    if (live.current.points) setPointsNow(null);
  };
  /** Shows the points of one part for editing; or tells why it has none to edit. */
  const beginPoints = (partId?: string, chosen: OutlineRef | null = null) => {
    const L = live.current;
    const id = partId ?? (L.selection.length === 1 ? L.selection[0] : undefined);
    const part = id ? partIn(drawing(), id) : undefined;
    const can = pointsEditable(part);
    if (!part || !can.ok) return notify(can.why ?? 'This part has no points to edit');
    if (dragRef.current) onCanvasCancel();
    L.pointing = null;
    setPointing(null);
    setPenNow(null);
    L.tool = 'select';
    setTool('select');
    if (!(L.selection.length === 1 && L.selection[0] === part.id)) select([part.id]);
    setPointsNow({ partId: part.id, chosen });
  };
  const addPointHere = (at?: Point2) => {
    const now = editedPart();
    const outline = now && shownOutline(now.part);
    const where = at ?? (outline && placeForPoint(outline, now.chosen));
    if (!now || !where) return;
    let made: OutlineRef | null = null;
    const done = apply((w) => {
      const added = withOutlinePointAdded(w, illustrationId, now.part.id, where);
      made = added?.ref ?? null;
      return added?.workspace ?? w;
    }, `Added a point to ${now.part.name}`);
    if (done) setPointsNow({ partId: now.part.id, chosen: made });
  };
  const removePointHere = (ref?: OutlineRef) => {
    const now = editedPart();
    if (!now) return;
    const gone = ref ?? now.chosen;
    if (!gone) return notify('Click the point to delete first. To delete the whole shape, press Esc, then Delete');
    if (!apply((w) => withOutlinePointRemoved(w, illustrationId, now.part.id, gone), `Took a point out of ${now.part.name}`)) return;
    // the one before it is chosen then, so that several can be taken away one after another
    const left = partIn(drawing(), now.part.id);
    const outline = left && shownOutline(left);
    const before = outline && (shownPoint(outline, { run: gone.run, node: gone.node - 1 }) ?? shownPoint(outline, { run: gone.run, node: 0 }));
    setPointsNow({ partId: now.part.id, chosen: before ? before.ref : null });
  };
  const pointKind = (kind: 'corner' | 'smooth', all = false, at?: OutlineRef) => {
    const now = editedPart();
    const ref = all ? null : (at ?? now?.chosen ?? null);
    if (!now || (!all && !ref)) return;
    apply((w) => withShape(w, illustrationId, now.part.id, (runs) => setOutlineKind(runs, ref, kind)), all ? `Made every point of ${now.part.name} ${kind === 'smooth' ? 'smooth' : 'a corner'}` : `Made a point of ${now.part.name} ${kind === 'smooth' ? 'smooth' : 'a corner'}`);
  };
  const placePoint = (to: Point2) => {
    const now = editedPart();
    const ref = now?.chosen;
    if (now && ref) apply((w) => withOutlinePointMoved(w, illustrationId, now.part.id, ref, to), `Moved a point of ${now.part.name}`);
  };
  const chosenPlace = (): Point2 | undefined => {
    const now = editedPart();
    return now ? shownPoint(shownOutline(now.part), now.chosen)?.at : undefined;
  };
  const placeAlong = (axis: 0 | 1, mm: number) => {
    const at = chosenPlace();
    if (at) placePoint(axis === 0 ? [mm, at[1]] : [at[0], mm]);
  };
  const nudgePoint = (dx: number, dy: number) => {
    const at = chosenPlace();
    if (at) placePoint([at[0] + dx, at[1] + dy]);
    else nudge(dx, dy);
  };
  const roundPoints = (mm: number, all: boolean) => {
    const now = editedPart();
    const ref = all ? null : (now?.chosen ?? null);
    if (now && (all || ref)) apply((w) => withShape(w, illustrationId, now.part.id, (runs) => setOutlineRound(runs, ref, mm)), all ? `Rounded the corners of ${now.part.name}` : `Rounded a corner of ${now.part.name}`);
  };
  const anglePoint = (degrees: number) => {
    const now = editedPart();
    const ref = now?.chosen;
    if (now && ref) apply((w) => withShape(w, illustrationId, now.part.id, (runs) => setOutlineAngle(runs, ref, degrees)), `Changed an angle of ${now.part.name}`);
  };
  const onOutlineGrab = (grab: OutlineGrab, e: ReactPointerEvent) => {
    e.stopPropagation();
    if (e.button !== undefined && e.button !== 0) return;
    const now = editedPart();
    const outline = now && shownOutline(now.part);
    if (!now || !outline) return;
    const partId = now.part.id;
    if (grab.kind === 'outline-side') {
      const side = outline.sides.find((s) => samePoint(s.ref, grab.ref));
      if (side) begin(outline.shape ? { kind: 'outline-side', partId, ref: grab.ref, t: 0.5, from: side.middle } : { kind: 'outline-new', partId, from: side.middle }, e, pageAt(e));
      return;
    }
    const point = shownPoint(outline, grab.ref);
    if (!point) return;
    if (grab.kind === 'outline-handle') {
      const from = point[grab.side];
      if (from) begin({ kind: 'outline-handle', partId, ref: grab.ref, side: grab.side, at: point.at, from }, e, pageAt(e));
      return;
    }
    if (e.altKey) return removePointHere(grab.ref);
    setPointsNow({ partId, chosen: grab.ref });
    // the end of an arrow attaches to what it is let go on, as always
    if (now.part.type === 'arrow') begin({ kind: 'point', partId, index: grab.ref.node }, e, pageAt(e));
    else begin({ kind: 'outline-point', partId, ref: grab.ref, from: point.at }, e, pageAt(e));
  };
  /** A press on the page while points are edited. True when it was for the points. */
  const pressedOnPoints = (e: ReactPointerEvent, at: Point2): boolean => {
    const now = editedPart();
    if (!now || e.shiftKey || e.ctrlKey || e.metaKey) {
      if (live.current.points) endPoints();
      return false;
    }
    const partId = now.part.id;
    const side = nearestSide(now.part, at);
    if (side && side.distance <= Math.max(0.3, 6 / (live.current.zoom * MM_TO_PX))) {
      // a side is bent where it is taken hold of, but not right beside one of its ends
      const t = Math.min(0.8, Math.max(0.2, side.t));
      begin({ kind: 'outline-side', partId, ref: side.ref, t, from: sidePlace(now.part, side.ref, t) ?? at }, e, at);
      return true;
    }
    const ill = drawing();
    const hit = ill ? partAt(live.current.ws, ill, at, reachMm(), false) : null;
    if (hit === partId) {
      begin({ kind: 'move', ids: [partId], hit: partId, wasChosen: true }, e, at);
      return true;
    }
    endPoints();
    // beside everything: the points are done with, and the part stays selected
    return !hit;
  };

  /** A press on a scroll bar beside the page is not a press on the page. */
  const onScrollBar = (e: ReactPointerEvent): boolean => {
    const room = canvasRef.current;
    const box = room && e.target === room ? room.getBoundingClientRect?.() : undefined;
    if (!room || !box || !(room.clientWidth > 0)) return false;
    return e.clientX >= box.left + room.clientLeft + room.clientWidth || e.clientY >= box.top + room.clientTop + room.clientHeight;
  };
  /** The selected parts that can be moved, when the place is inside the box around them: two or more. */
  const betweenChosen = (ill: Illustration, at: Point2): string[] | null => {
    const ids = freeParts(ill, live.current.selection);
    const seen = ill.parts.filter((p) => ids.includes(p.id) && !partHidden(ill, p));
    const box = seen.length > 1 ? partsPageBox(seen) : null;
    return box && at[0] >= box.x0 && at[0] <= box.x1 && at[1] >= box.y0 && at[1] <= box.y1 ? ids : null;
  };

  /** What was selected when the first finger came down: a second finger makes it a zoom, which selects nothing. */
  const selectedBefore = useRef<string[]>([]);
  const onCanvasDown = (e: ReactPointerEvent) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (e.isPrimary === false) return;
    selectedBefore.current = [...live.current.selection];
    if (onScrollBar(e)) return;
    const L = live.current;
    const ill = drawing();
    if (!ill) return;
    const at = pageAt(e);
    if (L.pointing) {
      const labelId = L.pointing;
      L.pointing = null;
      setPointing(null);
      const name = partIn(ill, labelId)?.name ?? 'the label';
      apply((w) => withLabelPointed(w, illustrationId, labelId, at, true, reachMm()).workspace, `Pointed ${name} at a place`);
      return;
    }
    const alone = e.ctrlKey || e.metaKey;
    /** A box is drawn around parts from here; what was selected stays selected with Shift. */
    const area = () => {
      const base = e.shiftKey ? L.selection : [];
      if (base.length !== L.selection.length) select([]);
      begin({ kind: 'area', base: [...base], alone }, e, at);
    };
    if (L.tool === 'area') return area();
    if (L.tool !== 'select' && L.tool !== 'molecule' && L.tool !== 'artwork' && L.tool !== 'library') return begin({ kind: 'draw', tool: L.tool }, e, at);
    const of = L.pieces;
    const host = of?.moving ? moleculeIn(ill, of.partId) : undefined;
    if (of && host) {
      // the pieces of this molecule are moved: a press chooses the piece under it, and beside the molecule none
      const under = residueAt(L.ws, host, at);
      const ref = under ? pieceUnder(under) : null;
      setPiecesNow({ ...of, chosen: ref });
      if (ref) begin({ kind: 'piece', partId: host.id, ref }, e, at);
      return;
    }
    if (L.points && pressedOnPoints(e, at)) return;
    // a click goes through a locked part; a part of a group stands for its whole group, with Ctrl for itself
    const hit = partAt(L.ws, ill, at, reachMm(), false);
    const picked = hit ? (alone ? [hit] : freeParts(ill, groupMembers(ill, hit))) : [];
    if (e.shiftKey) {
      if (hit) select(picked.every((id) => L.selection.includes(id)) ? L.selection.filter((s) => !picked.includes(s)) : [...L.selection, ...picked.filter((id) => !L.selection.includes(id))]);
      else area();
      return;
    }
    if (!hit) {
      // between several selected parts: they are moved together. Anywhere else a box is drawn around others
      const between = alone ? null : betweenChosen(ill, at);
      return between ? begin({ kind: 'move', ids: between, hit: null, wasChosen: true }, e, at) : area();
    }
    const wasChosen = !alone && L.selection.includes(hit);
    if (!wasChosen) select(picked);
    begin({ kind: 'move', ids: wasChosen ? freeParts(ill, L.selection) : picked, hit, wasChosen }, e, at);
  };
  const onCanvasMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d) {
      // a line that is drawn point by point follows the pointer
      const drawn = penRef.current;
      if (drawn && typeof e.clientX === 'number') setPenNow({ ...drawn, hover: pageAt(e) });
      return;
    }
    track(d, e);
    if (d.moved) showDrag();
  };
  const release = (d: Dragging) => {
    dragRef.current = null;
    try {
      if (d.pointerId !== undefined) canvasRef.current?.releasePointerCapture?.(d.pointerId);
    } catch {
      // it was let go already
    }
  };
  const onCanvasUp = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    track(d, e);
    release(d);
    finish(d);
  };
  const onCanvasCancel = () => {
    const d = dragRef.current;
    if (!d) return;
    release(d);
    endPreview();
  };
  const onPinch = () => {
    onCanvasCancel();
    const ill = drawing();
    if (ill) select(selectedBefore.current.filter((id) => partIn(ill, id)));
  };
  usePinch(canvasRef, { zoom: () => live.current.zoom, setZoom: (z) => setZoom(Math.max(0.1, Math.min(8, z))), onStart: onPinch, handles: () => (live.current.tool === 'select' ? '.ilp-overlay .ilp-handle' : undefined) });
  const onGrab = (grab: HandleGrab, e: ReactPointerEvent) => {
    e.stopPropagation();
    if (e.button !== undefined && e.button !== 0) return;
    if (e.isPrimary === false) return;
    selectedBefore.current = [...live.current.selection];
    const L = live.current;
    if (grab.kind === 'piece-turn') {
      const of = L.pieces;
      if (of?.moving && of.chosen) begin({ kind: 'piece-turn', partId: of.partId, ref: of.chosen }, e, pageAt(e));
      return;
    }
    if (grab.kind === 'group-resize') {
      const ids = freeParts(drawing(), L.selection);
      if (ids.length > 1) begin({ kind: 'group-resize', ids, handle: grab.handle }, e, pageAt(e));
      return;
    }
    const part = L.selection.length === 1 ? partIn(drawing(), L.selection[0]) : undefined;
    if (!part) return;
    const partId = part.id;
    if (grab.kind === 'topology-size') {
      if (topologyPiece?.partId === partId && topologyPiece.piece.kind === 'link') begin({ kind: 'topology-size', partId, linkId: topologyPiece.piece.id }, e, pageAt(e));
      return;
    }
    if (grab.kind === 'diagram-text' || grab.kind === 'diagram-domain') {
      // with Shift or Ctrl a press is for choosing parts, as anywhere else
      if (e.shiftKey || e.ctrlKey || e.metaKey) return onCanvasDown(e);
      begin(grab.kind === 'diagram-text' ? { kind: 'diagram-text', partId, key: grab.key } : { kind: 'diagram-domain', partId, domainId: grab.id }, e, pageAt(e));
      return;
    }
    if (grab.kind === 'diagram-domain-size') {
      if (topologyPiece?.partId === partId && topologyPiece.piece.kind === 'domain') begin({ kind: 'diagram-domain-size', partId, domainId: topologyPiece.piece.id }, e, pageAt(e));
      return;
    }
    if (grab.kind === 'point' && e.altKey) {
      apply((w) => withOutlinePointRemoved(w, illustrationId, partId, { run: 0, node: grab.index }), `Took a point out of ${part.name}`);
      return;
    }
    const drag: Drag = grab.kind === 'resize' ? { kind: 'resize', partId, handle: grab.handle } : grab.kind === 'bend' ? { kind: 'bend', partId } : grab.kind === 'turn' ? { kind: 'turn', partId } : grab.kind === 'point' ? { kind: 'point', partId, index: grab.index } : { kind: 'leader', partId };
    begin(drag, e, pageAt(e));
  };
  const onCanvasDouble = (e: ReactMouseEvent) => {
    const L = live.current;
    const ill = drawing();
    if (!ill || L.tool !== 'select' || L.pointing) return;
    const at = pageAt(e);
    const px = (p: Readonly<Point2>): number => Math.hypot(p[0] - at[0], p[1] - at[1]) * L.zoom * MM_TO_PX;
    const now = editedPart();
    if (now) {
      // while points are edited: on a point, corner or smooth; on the outline, a new point
      const outline = shownOutline(now.part);
      const on = outline?.points.find((p) => px(p.at) < 6);
      if (on) return outline?.shape ? pointKind(on.smooth ? 'corner' : 'smooth', false, on.ref) : undefined;
      const side = nearestSide(now.part, at);
      const beside = side ? side.distance : outline ? 0 : Infinity;
      if (beside * L.zoom * MM_TO_PX <= 6 && (side || partAt(L.ws, ill, at, reachMm(), false) === now.part.id)) addPointHere(at);
      return;
    }
    const hit = partAt(L.ws, ill, at, reachMm(), false);
    const part = hit ? partIn(ill, hit) : undefined;
    if (!part) return;
    if (part.type === 'molecule') {
      // a double-click goes into the molecule: its pieces are moved, beginning with the one under the pointer
      const under = residueAt(L.ws, part, at);
      return movePieces(part.id, true, under ? pieceUnder(under) : undefined);
    }
    select([part.id]);
    if (part.type === 'label') return setFocusText({ partId: part.id, n: ++focusCount.current });
    const points = pointsOnPage(part);
    // a rectangle, an ellipse, a ready or a combined shape shows its points
    if (part.type === 'shape' && !points) return beginPoints(part.id);
    // the points of an arrow that finds its own way are worked out, not set by hand
    if (!points || findsItsWay(part)) return;
    // on a point that is there already, a second one would lie under it
    const k = L.zoom * MM_TO_PX;
    if (points.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) * k < 6)) return part.type === 'shape' ? beginPoints(part.id) : undefined;
    let made: OutlineRef | null = null;
    const done = apply((w) => {
      const added = withOutlinePointAdded(w, illustrationId, part.id, at);
      made = added?.ref ?? null;
      return added?.workspace ?? w;
    }, `Added a point to ${part.name}`);
    // the points of a shape stay open for editing, with the new one chosen
    if (done && part.type === 'shape') beginPoints(part.id, made);
  };

  /** A right click chooses the part under it, unless it is chosen already, and opens the menu. */
  const onCanvasMenu = (e: ReactMouseEvent) => {
    e.preventDefault();
    const L = live.current;
    const ill = drawing();
    if (!ill || penRef.current || dragRef.current || L.pointing || L.pieces?.moving) return;
    const at = pageAt(e);
    const hit = partAt(L.ws, ill, at, reachMm(), false);
    // between several selected parts the menu is about them
    if (!hit) {
      if (!betweenChosen(ill, at)) select([]);
    } else if (!L.selection.includes(hit)) select(freeParts(ill, groupMembers(ill, hit)));
    // beside the page, what is pasted comes to the edge of it
    setMenuNow({ x: e.clientX, y: e.clientY, at: [Math.min(Math.max(at[0], 0), ill.widthMm), Math.min(Math.max(at[1], 0), ill.heightMm)] });
  };

  // ---- what the selection can do -------------------------------------------------------------------------

  const chosenIds = (): string[] => {
    const ill = drawing();
    return ill ? ill.parts.filter((p) => live.current.selection.includes(p.id)).map((p) => p.id) : [];
  };
  const called = (ids: readonly string[]): string => (ids.length === 1 ? (partIn(drawing(), ids[0])?.name ?? 'a part') : `${ids.length} parts`);
  /** The selected parts that can be moved, resized and deleted: a locked part stays, and the user is told when nothing else is selected. */
  const freeIds = (): string[] => {
    const ids = chosenIds();
    const free = freeParts(drawing(), ids);
    if (ids.length && !free.length) notify(`${ids.length === 1 ? `${called(ids)} is` : 'These parts are'} locked. Unlock with the lock beside the name in the list of parts.`);
    return free;
  };
  const selectAll = () => {
    const all = selectableParts(drawing());
    setPointing(null);
    setPenNow(null);
    select(all);
    if (all.length) setTool('select');
  };
  /** The selected parts together in the middle of the page; with nothing selected the whole drawing. */
  const centerOnPage = () => {
    if (!drawing()?.parts.length) return;
    const some = chosenIds().length > 0;
    const ids = freeIds();
    if (some && !ids.length) return;
    const what = some ? called(ids) : 'the drawing';
    if (!apply((w) => centeredOnPage(w, illustrationId, some ? ids : undefined), `Centered ${what} on the page`, { byHand: true, wholePage: !some })) notify(`${some ? (ids.length === 1 ? `${what} is` : 'These parts are') : 'The drawing is'} in the middle of the page already`);
  };
  const groupChosen = () => {
    const ids = chosenIds();
    if (ids.length < 2) return;
    apply((w) => groupParts(w, illustrationId, ids).workspace, `Grouped ${ids.length} parts`);
  };
  const ungroupChosen = () => {
    const ids = chosenIds();
    if (!ids.some((id) => partIn(drawing(), id)?.group)) return;
    apply((w) => ungroupParts(w, illustrationId, ids), 'Ungrouped');
  };
  const lockChosen = () => {
    const ids = chosenIds().filter((id) => partIn(drawing(), id)?.locked !== true);
    if (!ids.length) return;
    // what is locked is let go of: it is chosen again from the list of parts
    if (apply((w) => lockParts(w, illustrationId, ids, true), `Locked ${called(ids)}`)) select([]);
  };
  const unlockAll = () => {
    if (!drawing()?.parts.some((p) => p.locked)) return;
    apply((w) => unlockAllParts(w, illustrationId), 'Unlocked every part');
  };
  const removeIds = (ids: readonly string[], summary: string): boolean => {
    const done = apply((w) => ids.reduce((next, id) => (partIn(findIllustration(next, illustrationId), id) ? removePart(next, illustrationId, id) : next), w), summary);
    if (done) select([]);
    return done;
  };
  const removeChosen = () => {
    const ids = freeIds();
    if (ids.length) removeIds(ids, `Deleted ${called(ids)}`);
  };
  const copyChosen = () => {
    const ids = chosenIds();
    if (!ids.length) return;
    holdParts(copyParts(live.current.ws, illustrationId, ids));
    notify(`Copied ${called(ids)}. Paste here or in another drawing with Ctrl+V`);
  };
  const cutChosen = () => {
    const ids = freeIds();
    if (!ids.length) return;
    const copied = copyParts(live.current.ws, illustrationId, ids);
    if (removeIds(ids, `Cut ${called(ids)}`)) holdParts(copied, true);
  };
  /** What was copied, a step from where it was; from the menu of a right click, with its middle where the click was. */
  const pasteHere = (at?: Point2) => {
    const held = heldParts();
    const ill = drawing();
    if (!ill) return;
    if (!held) return notify('Nothing to paste yet. Select a part of a drawing and choose Copy (Ctrl+C) first');
    const { copied } = held;
    const where = at ? { at } : { by: nextPasteStep(held, live.current.ws, ill) };
    // On another page it is made to fit when it is larger than that page, as everything new is. A part that
    // reached over the edge of a page no larger than this one may do so here too.
    const roomy = copiedFrom(copied, live.current.ws, illustrationId) || (copied.pageMm[0] <= ill.widthMm + 1e-6 && copied.pageMm[1] <= ill.heightMm + 1e-6);
    let made: string[] = [];
    let fitted = false;
    const what = copied.asked.length === 1 ? (copied.parts.find((p) => p.id === copied.asked[0])?.name ?? 'a part') : `${copied.asked.length} parts`;
    const done = apply((w) => {
      const pasted = pasteParts(w, illustrationId, copied, where);
      made = pasted.partIds;
      if (roomy) return pasted.workspace;
      const onPage = placedOnPage(pasted.workspace, illustrationId, pasted.all);
      const width = (x: SigCurveWorkspace): number => {
        const b = partsPageBox((findIllustration(x, illustrationId)?.parts ?? []).filter((p) => pasted.all.includes(p.id)));
        return b ? b.x1 - b.x0 : 0;
      };
      fitted = onPage !== pasted.workspace && width(onPage) < width(pasted.workspace) - 1e-3;
      return onPage;
    }, `Pasted ${what}`);
    if (!done) return;
    countPaste(live.current.ws, illustrationId);
    select(made);
    setTool('select');
    if (fitted) notify(`${what} did not fit on this page at its size, so it was made smaller. The page is as it was`);
  };
  const duplicateChosen = () => {
    const ids = chosenIds();
    if (!ids.length) return;
    // all at once: a modification that is chosen with its protein is copied once, with the protein
    let made: string[] = [];
    const done = apply((w) => {
      const copy = duplicateParts(w, illustrationId, ids);
      made = copy.partIds;
      return copy.workspace;
    }, `Duplicated ${called(ids)}`);
    if (done) select(made);
  };
  const orderChosen = (to: 'front' | 'back' | 'forward' | 'backward') => {
    const ids = chosenIds();
    if (!ids.length) return;
    apply((w) => orderParts(w, illustrationId, ids, to), `Moved ${called(ids)} ${to === 'front' ? 'to the front' : to === 'back' ? 'to the back' : to}`);
  };
  const alignChosen = (how: AlignHow) => {
    const ids = freeIds();
    if (!ids.length) return;
    // one part, or one group: on the page
    const onPage = unitCount(drawing(), ids) === 1;
    apply((w) => alignUnits(w, illustrationId, ids, how), onPage ? `Aligned ${called(ids)} on the page: ${how}` : `Aligned ${called(ids)}: ${how}`);
  };
  const distributeChosen = (how: DistributeHow) => {
    const ids = freeIds();
    if (unitCount(drawing(), ids) < 3) return;
    apply((w) => distributeUnits(w, illustrationId, ids, how), `Spread ${called(ids)} evenly ${how}`);
  };
  const nudge = (dx: number, dy: number) => {
    const ids = freeIds();
    if (ids.length) apply((w) => moveParts(w, illustrationId, ids, dx, dy), `Moved ${called(ids)}`);
  };
  /** The chosen piece of the molecule whose pieces are moved, pushed across the page. */
  const nudgePiece = (dx: number, dy: number) => {
    const of = live.current.pieces;
    const host = of ? moleculeIn(drawing(), of.partId) : undefined;
    if (!of || !host || !pieceIsThere(host, of.chosen)) return;
    const ref = of.chosen;
    let piece: string | undefined;
    const done = apply((w) => {
      const moved = withPieceMoved(w, illustrationId, host.id, ref, { byMm: [dx, dy] });
      piece = moved.pieceId;
      return moved.workspace;
    }, `Moved ${pieceRefName(host, ref)} of ${host.name}`);
    if (done && piece) setPiecesNow({ ...of, chosen: { pieceId: piece } });
  };

  /** Takes the chosen domain or marker of the selected topology diagram away. True when there was one. */
  const removePieceOfDiagram = (): boolean => {
    const L = live.current;
    const of = topologyPiece;
    const host = L.selection.length === 1 && of?.partId === L.selection[0] ? partIn(drawing(), of.partId) : undefined;
    if (!of || host?.type !== 'topology' || host.locked) return false;
    const { kind, id } = of.piece;
    const there = kind === 'domain' ? host.params.domains?.find((d) => d.id === id)?.name ?? '' : kind === 'marker' ? host.params.markers?.find((m) => m.id === id)?.label ?? '' : null;
    if (there === null || !(kind === 'domain' ? host.params.domains : host.params.markers)?.some((x) => x.id === id)) return false;
    const params = kind === 'domain' ? removeTopologyDomain(host.params, id) : removeTopologyMarker(host.params, id);
    if (apply((w) => changeDrawnPart(w, illustrationId, host.id, { params: topologyPatch(params) }), `Took away ${there || (kind === 'domain' ? 'a domain' : 'a marker')}`)) setTopologyPiece(null);
    return true;
  };

  // ---- the keyboard --------------------------------------------------------------------------------------

  const onKey = (e: KeyboardEvent) => {
    const L = live.current;
    if (L.dialog) {
      // A window in front hears its own keys. With nothing in it chosen, a key must not change what lies behind it.
      const inWindow = (e.target as { closest?: (what: string) => unknown } | null)?.closest?.('[role="dialog"]');
      if (inWindow) return;
      const command = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() !== 'c';
      const closes = e.key === 'Escape' && (library || table);
      if (closes) {
        setLibrary(false);
        setTable(false);
      }
      if (closes || command || e.key === 'Delete' || e.key === 'Backspace') {
        if (closes || /^[zydg]$/i.test(e.key)) e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
      }
      return;
    }
    if (menuRef.current && e.key === 'Escape') {
      setMenuNow(null);
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation?.();
      return;
    }
    const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
    const tag = target?.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const step = e.shiftKey ? 1 : 0.1;
    // while the pieces of a molecule are moved, the arrows move the chosen piece, and nothing is deleted
    const moving = L.pieces?.moving === true && L.tool === 'select';
    const points = L.points !== null && L.tool === 'select' && editedPart() !== null;
    const push = moving ? nudgePiece : points ? nudgePoint : nudge;
    const far = moving ? (e.shiftKey ? PIECE_STEP.large : PIECE_STEP.small) : step;
    let mine = true;
    if (mod && key === 'z') (e.shiftKey ? onRedo : onUndo)();
    else if (mod && key === 'y') onRedo();
    else if (mod && key === 'd') duplicateChosen();
    else if (mod && !e.altKey && !e.shiftKey && key === 'c') copyChosen();
    else if (mod && !e.altKey && !e.shiftKey && key === 'x') {
      if (!moving) cutChosen();
    } else if (mod && !e.altKey && !e.shiftKey && key === 'v') pasteHere();
    else if (mod && key === ']') orderChosen(e.shiftKey ? 'front' : 'forward');
    else if (mod && key === '[') orderChosen(e.shiftKey ? 'back' : 'backward');
    else if (mod && key === 'g') (e.shiftKey ? ungroupChosen : groupChosen)();
    else if (mod && key === '2') (e.altKey ? unlockAll : lockChosen)();
    else if (mod && key === 'a') selectAll();
    else if (mod || e.altKey) mine = false;
    else if (penRef.current && key === 'Enter') penDone(penRef.current.tool, penRef.current.points, false);
    else if (penRef.current && (key === 'Delete' || key === 'Backspace')) setPenNow(penRef.current.points.length > 1 ? { ...penRef.current, points: penRef.current.points.slice(0, -1) } : null);
    else if (key === 'Delete' || key === 'Backspace') {
      if (points) removePointHere();
      else if (!moving && !removePieceOfDiagram()) removeChosen();
    } else if (points && key === 'Enter') endPoints();
    else if (key === 'ArrowLeft') push(-far, 0);
    else if (key === 'ArrowRight') push(far, 0);
    else if (key === 'ArrowUp') push(0, -far);
    else if (key === 'ArrowDown') push(0, far);
    else if (key === 'Escape') {
      // first what is in progress, then moving pieces, then the tool, then the selection
      if (dragRef.current) onCanvasCancel();
      else if (penRef.current) setPenNow(null);
      else if (L.pointing) setPointing(null);
      else if (moving && L.pieces) movePieces(L.pieces.partId, false);
      else if (points) endPoints();
      else if (L.tool !== 'select') setTool('select');
      else if (L.selection.length) select([]);
      else mine = false;
    } else mine = false;
    // A key that is not the page's does not reach the figure under it either: it would move, copy or
    // delete a panel nobody sees. The program's own keys (save, the command palette, Esc) pass.
    const programs = key === 'Escape' || (mod && !/^[1-5cvx]$/.test(key));
    if (mine) e.preventDefault();
    if (mine || !programs) {
      e.stopPropagation();
      e.stopImmediatePropagation?.();
    }
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    // before the program's own keys: on this page Ctrl+Z, Delete and the arrows belong to the drawing
    const heard = (e: KeyboardEvent) => keys.current(e);
    // What is pasted here does not become a panel of the figure under this page. A field still gets its text.
    const pasted = (e: Event) => {
      if (!live.current.dialog) e.stopPropagation();
    };
    window.addEventListener('keydown', heard, true);
    window.addEventListener('paste', pasted, true);
    return () => {
      window.removeEventListener('keydown', heard, true);
      window.removeEventListener('paste', pasted, true);
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    };
  }, []);

  // ---- molecules -----------------------------------------------------------------------------------------

  const addMoleculeHere = (made: NewMolecule) => {
    setDialog(null);
    live.current.dialog = false;
    const ill = drawing();
    if (!ill) return;
    const name = made.name.trim() || moleculeNameFromFile(made.file.source.fileName);
    const partId = `part-${ill.nextPart}`;
    let fitted = false;
    const done = apply((w) => {
      const d = findIllustration(w, illustrationId)!;
      const added = addMolecule(w, illustrationId, made.file, made.params, { name, drawn: made.drawn, place: { xMm: round3(d.widthMm / 2), yMm: round3(d.heightMm / 2) } });
      // a molecule larger than the page is made to fit on it (while its structure is at hand to draw it again):
      // the page, and the figure with it, stay as they are
      const onPage = placedOnPage(added.workspace, illustrationId, [added.partId]);
      fitted = onPage !== added.workspace;
      return made.pictureOnly ? keepPictureOnly(onPage, illustrationId, added.partId) : onPage;
    }, `Added molecule ${name}`);
    if (!done) return;
    select([partId]);
    setTool('select');
    if (fitted) notify(`${name} is larger than this page, so it was made to fit on it. The page is as it was: resize it by its handles, or use Fit page to parts`);
  };
  const changeMoleculeHere = (edit: MoleculeEdit) => {
    const at = dialog?.mode === 'edit' ? { illustrationId, partId: dialog.partId } : null;
    setDialog(null);
    live.current.dialog = false;
    if (!at) return;
    const name = edit.name.trim() || partIn(drawing(), at.partId)?.name || 'the molecule';
    apply((w) => withMoleculeEdit(w, at, edit).workspace, `Changed molecule ${name}`);
  };
  const addConformationHere = (file: MoleculeFile, options: AddConformationOptions) => {
    const partId = dialog?.mode === 'conformation' ? dialog.partId : null;
    setDialog(null);
    live.current.dialog = false;
    const host = partId ? moleculeIn(drawing(), partId) : undefined;
    if (!host) return;
    const name = options.name?.trim();
    apply((w) => addConformation(w, illustrationId, host.id, file, options).workspace, name ? `Added the conformation ${name} to ${host.name}` : `Added a conformation to ${host.name}`);
  };

  // ---- states --------------------------------------------------------------------------------------------

  /** Makes a part in a state as the drawing itself has it. */
  const clearOwn = (inState: string | undefined, partId: string) => {
    const d = findIllustration(live.current.base, illustrationId);
    const name = d?.parts.find((p) => p.id === partId)?.name ?? 'The part';
    if (!d || inState === undefined) return;
    applyStored((ws) => clearStateOverride(ws, illustrationId, inState, partId), `${name} as in ${statesOf(d)[0].name}`);
  };
  /** From the table of states: a part shown or hidden in one state, or in the drawing itself. */
  const shownIn = (inState: string | undefined, partId: string, shown: boolean) => {
    const d = findIllustration(live.current.base, illustrationId);
    const name = d?.parts.find((p) => p.id === partId)?.name ?? 'The part';
    const where = d ? (statesOf(d).find((s) => s.id === inState)?.name ?? '') : '';
    applyStored((ws) => editInState(ws, illustrationId, inState, (w) => changePart(w, illustrationId, partId, { hidden: !shown })), `${name} ${shown ? 'shown' : 'hidden'} in ${where}`);
  };
  const chooseState = (to: string | undefined) => {
    setOwn(false);
    if (dragRef.current) onCanvasCancel();
    endPreview();
    const L = live.current;
    L.stateId = to;
    L.ws = worldOf(L.base, illustrationId, to);
    setStateChosen(to);
  };
  const addStateHere = () => {
    const L = live.current;
    const d = findIllustration(L.base, illustrationId);
    if (!d) return;
    const from = L.stateId;
    let made: string | undefined;
    const done = applyStored(
      (ws) => {
        const copy = copyState(ws, illustrationId, from);
        made = copy.stateId;
        return copy.workspace;
      },
      `Added the state State ${(d.states?.length ?? 0) + 2}`,
    );
    if (done && made) chooseState(made);
  };
  const renameStateHere = (name: string) => {
    const at = live.current.stateId;
    applyStored((ws) => renameState(ws, illustrationId, at, name), `Renamed the state to ${name.trim()}`);
  };
  const removeStateHere = () => {
    const L = live.current;
    const at = L.stateId;
    const d = findIllustration(L.base, illustrationId);
    if (at === undefined || !d) return;
    const name = statesOf(d).find((s) => s.id === at)?.name ?? 'state';
    if (applyStored((ws) => removeState(ws, illustrationId, at), `Deleted the state ${name}`)) chooseState(undefined);
  };

  // ---- shape math ----------------------------------------------------------------------------------------

  /** The selected parts in the order they were selected: the first gives its look, and is what the others are cut out of. */
  const chosenInOrder = (): string[] => {
    const d = drawing();
    return d ? live.current.selection.filter((id) => d.parts.some((p) => p.id === id)) : [];
  };
  const combineChosen = (how: CombineHow) => {
    const ids = chosenInOrder();
    let made = '';
    const done = apply((w) => {
      const out = combineParts(w, illustrationId, ids, how);
      made = out.partId;
      return out.workspace;
    }, COMBINE_NAMES[how].step);
    if (done) select([made]);
  };
  const divideChosen = () => {
    const ids = chosenInOrder();
    let made: string[] = [];
    const done = apply((w) => {
      const out = divideShapes(w, illustrationId, ids[0] ?? '', ids[1] ?? '');
      made = out.partIds;
      return out.workspace;
    }, 'Divided two shapes into their pieces');
    if (done) select(made);
  };
  const outlineChosen = () => {
    const ids = chosenInOrder();
    let made = '';
    const done = apply((w) => {
      const out = outlineShapes(w, illustrationId, ids);
      made = out.partId;
      return out.workspace;
    }, 'Drew the outline of shapes');
    if (done) select([made]);
  };

  // ---- the bar -------------------------------------------------------------------------------------------

  const pickTool = (id: PageTool) => {
    setPointing(null);
    // another tool ends moving the pieces of a molecule
    const of = live.current.pieces;
    if (of?.moving && id !== 'select') setPiecesNow(of.chosen ? { ...of, moving: false } : null);
    endPoints();
    if (id === 'molecule') return setDialog({ mode: 'add' });
    if (id === 'artwork') return artRef.current?.click();
    if (id === 'library') return setLibrary(true);
    setPenNow(null);
    setTool(id);
  };
  /** A ready shape is chosen: the next click or drag on the page draws it. */
  const pickShape = (id: string) => setPicked((p) => ({ ...p, shape: id }));
  /** A ready protein shape, put in the middle of what is seen of the page, or at the free place nearest to it; one that lives in a membrane goes into the membrane. */
  const addProteinHere = (kind: ProteinKind) => {
    setPicked((p) => ({ ...p, protein: kind }));
    const d = drawing();
    if (!d) return;
    const room = canvasRef.current?.getBoundingClientRect?.();
    const seen: Point2 = room && room.width > 0 ? pageAt({ clientX: room.left + room.width / 2, clientY: room.top + room.height / 2 }) : [d.widthMm / 2, d.heightMm / 2];
    const middle: Point2 = [Math.min(d.widthMm, Math.max(0, seen[0])), Math.min(d.heightMm, Math.max(0, seen[1]))];
    const usual = PROTEIN_DEFAULTS[kind];
    const part = newProtein(kind, freePlaceNear(d, usual, middle, usual.band !== undefined));
    let made = '';
    const done = apply((w) => {
      const added = addDrawnPart(w, illustrationId, part);
      made = added.partId;
      return seatedWhereItLies(added.workspace, illustrationId, added.partId);
    }, `Added ${withArticle(part.name ?? 'protein shape')}`);
    if (!done) return;
    select([made]);
    setTool('select');
  };
  /** A modification: onto the one selected part that can carry it, at a free place of its edge; without one, it is what the next click on a part adds. */
  const pickPtm = (choice: PtmChoice) => {
    setPicked((p) => ({ ...p, ptm: choice }));
    const d = drawing();
    const host = live.current.selection.length === 1 ? d?.parts.find((p) => p.id === live.current.selection[0]) : undefined;
    if (!host || !canCarryPtm(host)) return;
    apply((w) => addPtm(w, illustrationId, host.id, choice.kind, { ...(choice.count ? { count: choice.count } : {}), ...(choice.form ? { form: choice.form } : {}) }).workspace, `Added ${choice.title.toLowerCase()} to ${host.name}`);
  };
  /** Art from an SVG file, put in the middle of the page at the size the file states. */
  const addArtHere = async (file: File, terms?: AddArtworkOptions) => {
    let art: ArtworkFile;
    try {
      art = await readArtworkFile(file);
    } catch (err) {
      return notify(told(err));
    }
    let made = '';
    const done = apply((w) => {
      const added = addArtwork(w, illustrationId, art, terms ?? {});
      made = added.partId;
      return added.workspace;
    }, `Added art from ${file.name}`);
    if (!done) return;
    select([made]);
    setTool('select');
    const notes = [...art.drawing.warnings, ...(art.drawing.rasterizedElements ?? []).map((r) => `drawn as a picture: ${r}`)];
    if (terms && !notes.length) return notify(`Added ${terms.name ?? file.name}, with its source, license and credit line as the collection states them`);
    notify(notes.length ? `Added ${file.name}. When it was read: ${notes.join('; ')}. State its source and license in the panel on the right` : `Added ${file.name}. State its source and license in the panel on the right`);
  };
  /** An item from the library, copied onto the page with everything it needs. */
  const placeItemHere = (file: LibraryItemFile, starter?: { id: string; scene: boolean }) => {
    setLibrary(false);
    let made: string[] = [];
    let fitted = false;
    const done = apply((w) => {
      const was = findIllustration(w, illustrationId);
      // A ready scene onto a drawing that holds no parts yet comes whole, with its states. The page stays as it
      // is, and the figure with it: a scene whose own page is larger is made smaller to fit.
      if (starter?.scene && was?.parts.length === 0) {
        const begun = startFromStarterScene(w, starter.id, illustrationId).workspace;
        const scene = findIllustration(begun, illustrationId)!;
        fitted = scene.widthMm > was.widthMm + 1e-6 || scene.heightMm > was.heightMm + 1e-6;
        return sceneOnPage(begun, illustrationId, was.widthMm, was.heightMm);
      }
      const placed = placeLibraryItem(w, illustrationId, file.item, file.assets);
      made = placed.partIds;
      // an item larger than the page is made to fit on it: the page stays as it is
      const onPage = placedOnPage(placed.workspace, illustrationId, made);
      fitted = onPage !== placed.workspace;
      return onPage;
    }, `Placed ${file.item.name} from the library`);
    if (!done) return;
    select(made);
    setTool('select');
    if (fitted) notify(`${file.item.name} is larger than this page, so it was made to fit on it. The page is as it was: resize the selection by its handles, or use Fit page to parts`);
    const warning = licenseWarning(file.item.license);
    if (warning) notify(`${file.item.name}: ${warning}`);
  };
  const scaleDrawing = () => {
    const percent = Number(scaleTyped.current.trim().replace(',', '.').replace(/%$/, ''));
    if (!Number.isFinite(percent) || percent <= 0) return notify('Give the scale in percent, such as 150');
    if (Math.abs(percent - 100) < 1e-9) return;
    if (!apply((w) => scaleIllustration(w, illustrationId, percent / 100), `Scaled the drawing to ${Math.round(percent * 100) / 100}%`)) return;
    scaleTyped.current = '100';
    setScaleText('100');
  };
  const fitPage = () => {
    if (!drawing()?.parts.length) return notify('There are no parts to fit the page to');
    if (!apply((w) => fitPageToParts(w, illustrationId), 'Fitted the page to its parts')) notify('The page fits its parts already');
  };

  // The pieces of a molecule are chosen and moved only while that molecule alone is selected.
  const piecesHost = pieces && selection.length === 1 && selection[0] === pieces.partId ? moleculeIn(illustration, pieces.partId) : undefined;
  const piece = piecesHost && pieces && pieceIsThere(piecesHost, pieces.chosen) ? pieces.chosen : null;
  const movingPieces = Boolean(piecesHost && pieces?.moving && tool === 'select');
  // the chosen piece of a topology diagram, as a box on the page
  const topologyHost = selection.length === 1 ? illustration?.parts.find((p): p is TopologyPart => p.id === selection[0] && p.type === 'topology') : undefined;
  /** The one selected diagram whose texts can be moved: a topology diagram or a domain map. */
  const diagramHost = topologyHost ?? (selection.length === 1 ? illustration?.parts.find((p): p is DomainMapPart => p.id === selection[0] && p.type === 'domains') : undefined);
  const diagramChosen = diagramHost && topologyPiece?.partId === diagramHost.id ? topologyPiece.piece : null;
  const diagramTexts = diagramHost ? (diagramHost.type === 'topology' ? topologyTextBoxes(diagramHost.params) : domainMapTextBoxes(diagramHost.params)) : [];
  const diagramShapes = topologyHost ? layoutTopology(topologyHost.params).domains : [];
  const sheetDiagram: SheetDiagram | null =
    diagramHost && tool === 'select' && !diagramHost.locked && !pointing
      ? {
          texts: diagramTexts.map((t) => ({ key: t.key, text: t.text, corners: boxOnPage(diagramHost.place, t.box) })),
          domains: diagramShapes.map((d) => ({ id: d.id, name: topologyHost?.params.domains?.find((x) => x.id === d.id)?.name ?? '', corners: boxOnPage(diagramHost.place, d.box) })),
          knob: diagramChosen?.kind === 'domain' ? (diagramShapes.filter((d) => d.id === diagramChosen.id).map((d) => partToPage(diagramHost.place, [d.box.x1, d.box.y1]))[0] ?? null) : null,
        }
      : null;
  const topologyBox =
    diagramChosen?.kind === 'text' ? (diagramTexts.find((t) => t.key === diagramChosen.id)?.box ?? null) : topologyHost && diagramChosen ? topologyPieceBox(topologyHost.params, { kind: diagramChosen.kind as 'helix', id: diagramChosen.id }) : null;
  const topologyKnobAt = topologyHost && topologyPiece?.partId === topologyHost.id && topologyPiece.piece.kind === 'link' && tool === 'select' ? topologyLinkHandle(topologyHost.params, topologyPiece.piece.id) : null;
  const topologyKnob: Point2 | null = topologyHost && topologyKnobAt ? partToPage(topologyHost.place, topologyKnobAt) : null;
  const topologyCorners: Corners | null = diagramHost && topologyBox ? boxOnPage(diagramHost.place, topologyBox) : null;
  const shownAssets = (preview ?? world).assets;
  const pieceBox = useMemo(() => (piecesHost && piece ? pieceCorners({ assets: shownAssets }, piecesHost, piece) : null), [shownAssets, piecesHost, piece]);

  // While something is dragged, the drawing comes first: the settings beside it follow as soon as there is time.
  const shownWorld = preview ?? world;
  const sideWorld = useDeferredValue(shownWorld);
  const sideShown = useRef<ReactElement | null>(null);

  if (!stored || !committed || !illustration) return null;
  const chosen = selection.filter((id) => partIn(illustration, id));
  /** The one selected part, when it can carry a modification: its name, for the list of modifications. */
  const onlyChosen = chosen.length === 1 ? partIn(illustration, chosen[0]!) : undefined;
  const ptmHost = onlyChosen && canCarryPtm(onlyChosen) ? onlyChosen.name : null;
  const look = committed.look ?? 'flat';
  const boxHint = 'Click on the page, or drag to draw it at a size; Shift keeps it as wide as it is high. Esc leaves the tool.';
  const toolHints: Partial<Record<PageTool, string>> = {
    select: 'Click a part to select it, or drag a box around several; Shift adds. Drag what is selected to move it, with Alt without snapping. Right-click for more. Arrow keys move by 0.1 mm, with Shift by 1 mm.',
    area: 'Drag a box around the parts to select: those that lie whole inside it. Shift adds to what is selected. Esc leaves the tool.',
    rect: boxHint,
    ellipse: boxHint,
    shape: `Click on the page, or drag to draw the chosen shape (${READY_SHAPES.find((s) => s.id === picked.shape)?.name ?? 'shape'}) at a size; Shift keeps its proportions. Esc leaves the tool.`,
    curve: 'Click point after point: the curve runs smooth through them. Double-click or Enter ends it, a click on the first point closes it, Backspace takes the last point back. Or drag for a simple bow.',
    freeform: 'Click corner after corner. A click on the first corner closes the shape; double-click or Enter ends it as a line. Backspace takes the last corner back.',
    scribble: 'Hold the mouse down and draw. End where you began to close the shape. Esc leaves the tool.',
    ptm: 'Click the protein, shape or molecule that carries the modification, at the place where it goes. Esc leaves the tool.',
    protein: 'Click a picture to add that shape, or click on the page to put it there. Esc leaves the tool.',
  };
  // the points that are edited: of the part as a drag in progress shows it
  const pointsPart = pointsOf && tool === 'select' && chosen.length === 1 && chosen[0] === pointsOf.partId ? partIn(illustration, pointsOf.partId) : undefined;
  const outline = pointsPart && pointsEditable(pointsPart).ok ? shownOutline(pointsPart) : null;
  const pointChosen = shownPoint(outline, pointsOf?.chosen)?.ref ?? null;
  const editable = pointsEditable(chosen.length === 1 ? partIn(illustration, chosen[0]) : undefined);
  const pointActions = { onAdd: () => addPointHere(), onRemove: () => removePointHere(), onKind: (kind: 'corner' | 'smooth', all?: boolean) => pointKind(kind, all), onDone: endPoints };
  const hint = pointing
    ? 'Click on the part the label names. Esc leaves it as it is.'
    : movingPieces && piecesHost
      ? `Click a piece of ${piecesHost.name} to choose it. Drag to move it. Esc when done.`
      : outline
        ? outline.shape
          ? 'Drag a point to move it, or a side to bend it. Double-click the outline to add a point, a point to make it smooth or a corner. Esc when done.'
          : 'Drag a point to move it, or the dot in the middle of a side to add one. Esc when done.'
        : (toolHints[tool] ?? (LINE_TOOLS.includes(tool as PartTool) ? 'Click on the page, or drag from the start to the end. Esc leaves the tool.' : 'Click on the page. Esc leaves the tool.'));
  const editing = dialog?.mode === 'edit' && partIn(committed, dialog.partId)?.type === 'molecule' ? dialog.partId : null;
  const conforming = dialog?.mode === 'conformation' && partIn(committed, dialog.partId)?.type === 'molecule' ? dialog.partId : null;

  if (preview === null || sideWorld === shownWorld || !sideShown.current) {
    sideShown.current = (
      <IllustrationSide
        workspace={preview ?? world}
        illustration={illustration}
        selection={chosen}
        ink={typography.inkColor}
        onSelect={select}
        apply={apply}
        show={show}
        onDuplicate={duplicateChosen}
        onDelete={removeChosen}
        onEditMolecule={(partId) => setDialog({ mode: 'edit', partId })}
        inState={stateId !== undefined}
        piece={piece}
        movingPieces={movingPieces}
        onPiece={(ref) => chosen.length === 1 && choosePiece(chosen[0], ref)}
        onMovePieces={(on) => chosen.length === 1 && movePieces(chosen[0], on)}
        onAddConformation={(partId) => setDialog({ mode: 'conformation', partId })}
        onTell={notify}
        topologyPiece={diagramChosen}
        onTopologyPiece={(piece) => setTopologyPiece(piece && diagramHost ? { partId: diagramHost.id, piece } : null)}
        pointing={pointing}
        onPointAt={setPointing}
        focusText={focusText}
        onEditPoints={editable.ok && !outline ? () => beginPoints() : undefined}
        points={
          outline && pointsPart ? (
            <PointFields
              outline={outline}
              runs={outlineOf(pointsPart)}
              chosen={pointChosen}
              onChoose={(ref) => setPointsNow({ partId: pointsPart.id, chosen: ref })}
              onPlace={placeAlong}
              onRound={roundPoints}
              onAngle={anglePoint}
              {...pointActions}
            />
          ) : null
        }
      />
    );
  }

  return (
    <div className={`ilp-page${sideOpen ? ' ilp-side-open' : ''}`} data-testid="drawing-page" role="region" aria-label={`Drawing: ${committed.name}`}>
      <header className="ilp-bar">
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-back" title={ownWindow ? 'Shows the figure in the Panelwise window. This window stays open; close it when you are done. The drawing is kept in the project as you draw' : 'Back to the figure. The drawing stays as it is here'} onClick={onBack}>
          <BackIcon />
          {ownWindow ? 'Go to figure' : 'Back to figure'}
        </button>
        <span className="ilp-name">
          <TextField value={committed.name} ariaLabel="Name of the drawing" testId="drawing-name" onCommit={(v) => v.trim() && apply((w) => changeIllustration(w, illustrationId, { name: v.trim() }), 'Renamed the drawing')} />
        </span>
        <span className="ilp-group">
          <button type="button" className="sc-btn sc-btn-sm sc-btn-icon" data-testid="drawing-undo" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo} onClick={onUndo}>
            <Icon name="undo" size={14} />
          </button>
          <button type="button" className="sc-btn sc-btn-sm sc-btn-icon" data-testid="drawing-redo" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={onRedo}>
            <Icon name="redo" size={14} />
          </button>
        </span>
        {phone && (
          <button type="button" className={`sc-btn sc-btn-sm${sideOpen ? ' sc-btn-active' : ''}`} data-testid="drawing-side-toggle" aria-pressed={sideOpen} title="Settings of the selected part, and the list of parts" onClick={() => setSideOpen((on) => !on)}>
            <Icon name="sliders" size={14} />
            {chosen.length ? 'Settings' : 'Parts'}
          </button>
        )}
        <EditBar
          count={chosen.length}
          canSelect={selectableParts(illustration).length}
          canPaste={canPaste}
          onSelectAll={selectAll}
          onCut={cutChosen}
          onCopy={copyChosen}
          onPaste={() => pasteHere()}
          onDuplicate={duplicateChosen}
        />
        <span className="ilp-group" role="group" aria-label="Look of the drawn parts">
          <span className="ilp-bar-label">Look</span>
          <span className="ilp-choice">
            {LOOKS.map((l) => (
              <button key={l.id} type="button" className={look === l.id ? 'on' : ''} aria-pressed={look === l.id} title={l.title} data-testid={`drawing-look-${l.id}`} onClick={() => apply((w) => setIllustrationLook(w, illustrationId, l.id), `Changed the look to ${l.label.toLowerCase()}`)}>
                {l.label}
              </button>
            ))}
          </span>
        </span>
        <button
          type="button"
          className={`sc-btn sc-btn-sm${snapOn ? ' sc-btn-active' : ''}`}
          data-testid="drawing-snap"
          aria-pressed={snapOn}
          title="A dragged ion or marker attaches to the part it is let go on, a molecule or a shape sits down in a membrane. Hold Alt to drag without it"
          onClick={() => setSnapOn((on) => !on)}
        >
          Snap
        </button>
        <button type="button" className={`sc-btn sc-btn-sm${rulersOn ? ' sc-btn-active' : ''}`} data-testid="drawing-rulers" aria-pressed={rulersOn} title="Rulers in millimeters along the four sides of the page" onClick={switchRulers}>
          Rulers
        </button>
        <span className="ilp-group" role="group" aria-label="Zoom">
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-zoom-fit" title="The whole page" onClick={fit}>
            Fit
          </button>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-zoom-100" title="The size it has in print" onClick={() => setZoom(1)}>
            100%
          </button>
          <button type="button" className="sc-btn sc-btn-sm sc-btn-icon" data-testid="drawing-zoom-out" aria-label="Zoom out" title="Zoom out" onClick={() => setZoom((z) => zoomStep(z, -1))}>
            <Icon name="zoom-out" size={14} />
          </button>
          <span className="ilp-zoom" data-testid="drawing-zoom-value" aria-live="polite">
            {Math.round(zoom * 100)}%
          </span>
          <button type="button" className="sc-btn sc-btn-sm sc-btn-icon" data-testid="drawing-zoom-in" aria-label="Zoom in" title="Zoom in" onClick={() => setZoom((z) => zoomStep(z, 1))}>
            <Icon name="zoom-in" size={14} />
          </button>
        </span>
        <span className="ilp-bar-break" aria-hidden="true" />
        <span className="ilp-group" role="group" aria-label="Size of the page">
          <span className="ilp-bar-label">Page</span>
          <span className="ilp-bar-size">
            <NumField value={committed.widthMm} min={1} max={2000} ariaLabel="Width of the page, mm" testId="drawing-page-width" onCommit={(v) => apply((w) => changeIllustration(w, illustrationId, { widthMm: round3(v) }), 'Changed the size of the page')} />
          </span>
          <span className="ilp-bar-label">×</span>
          <span className="ilp-bar-size">
            <NumField value={committed.heightMm} min={1} max={2000} unit="mm" ariaLabel="Height of the page, mm" testId="drawing-page-height" onCommit={(v) => apply((w) => changeIllustration(w, illustrationId, { heightMm: round3(v) }), 'Changed the size of the page')} />
          </span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-fit-page" title="The page gets the size of everything on it, with 1 mm around. Nothing moves against anything else" onClick={fitPage}>
            Fit page to parts
          </button>
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid="drawing-center"
            disabled={!illustration.parts.length}
            title={chosen.length ? 'Moves the selected parts together to the middle of the page. Nothing moves against anything else. With nothing selected: the whole drawing' : 'Moves the whole drawing to the middle of the page. Nothing moves against anything else. With parts selected: only these, together'}
            onClick={centerOnPage}
          >
            Center on page
          </button>
        </span>
        <span className="ilp-group" role="group" aria-label="Scale the drawing" title="Makes the page and everything on it larger or smaller, markers, ions and modifications too. Labels and line weights keep their size">
          <span className="ilp-bar-label">Scale drawing</span>
          <span className="ilp-bar-size ilp-bar-size-short">
            <span className="ilp-num">
              <input
                className="sc-input"
                type="text"
                inputMode="decimal"
                aria-label="Scale of the drawing, percent"
                data-testid="drawing-scale"
                value={scaleText}
                onChange={(e) => {
                  scaleTyped.current = e.target.value;
                  setScaleText(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') scaleDrawing();
                }}
              />
              <span className="ilp-unit">%</span>
            </span>
          </span>
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-scale-apply" title="Shapes, markers, ions and modifications are scaled. Labels and line weights keep their size" onClick={scaleDrawing}>
            Apply
          </button>
        </span>
        <ArrangeBar
          count={unitCount(illustration, freeParts(illustration, chosen))}
          onAlign={alignChosen}
          onDistribute={distributeChosen}
          onOrder={orderChosen}
          canGroup={chosen.length > 1}
          canUngroup={chosen.some((id) => illustration?.parts.find((p) => p.id === id)?.group !== undefined)}
          locked={illustration?.parts.filter((p) => p.locked).length ?? 0}
          onGroup={groupChosen}
          onUngroup={ungroupChosen}
          onLock={lockChosen}
          onUnlockAll={unlockAll}
        />
        <PointsButton on={outline !== null} can={editable.ok} why={editable.why} onToggle={() => (outline ? endPoints() : beginPoints())} />
        <ShapeMathBar
          count={chosen.length}
          shapes={(illustration?.parts ?? []).filter((p) => chosen.includes(p.id) && canCombine(p)).length}
          onCombine={combineChosen}
          onDivide={divideChosen}
          onOutline={outlineChosen}
        />
      </header>
      <StatesBar
        illustration={stored}
        stateId={stateId}
        onChoose={chooseState}
        onAdd={addStateHere}
        onRename={renameStateHere}
        onDelete={removeStateHere}
        own={own}
        onOwn={setOwn}
        onTable={() => setTable(true)}
        selection={chosen}
        onClear={(partId) => clearOwn(stateId, partId)}
      />
      <div className="ilp-body">
        <nav className="ilp-tools" aria-label="Tools">
          {TOOLS.map((t) => (
            <Fragment key={t.id}>
            {TOOL_GROUP_STARTS.has(t.id) && <span className="ilp-tool-sep" aria-hidden="true" />}
            <button type="button" className={`ilp-tool${tool === t.id ? ' on' : ''}`} aria-pressed={tool === t.id} aria-label={t.title} title={t.title} data-testid={`drawing-tool-${t.id}`} onClick={() => pickTool(t.id)}>
              <ToolIcon tool={t.id} />
            </button>
            </Fragment>
          ))}
        </nav>
        {tool === 'shape' && <ShapePicker armed={picked.shape} onPick={pickShape} onClose={() => setTool('select')} />}
        {tool === 'protein' && <ProteinPicker armed={picked.protein} onAdd={addProteinHere} onClose={() => setTool('select')} />}
        {tool === 'ptm' && <PtmPicker armed={picked.ptm.id} host={ptmHost} onPick={pickPtm} onClose={() => setTool('select')} />}
        <div className="ilp-middle">
          <div
            className={`ilp-canvas${tool !== 'select' || pointing ? ' adding' : ''}`}
            ref={canvasRef}
            data-testid="drawing-canvas"
            data-tool={tool}
            onPointerDown={onCanvasDown}
            onPointerMove={onCanvasMove}
            onPointerUp={onCanvasUp}
            onPointerCancel={onCanvasCancel}
            onDoubleClick={onCanvasDouble}
            onContextMenu={onCanvasMenu}
          >
            <div className="ilp-board">
              <IllustrationSheet
                workspace={preview ?? world}
                illustration={illustration}
                typography={typography}
                pxPerMm={pxPerMm}
                selection={chosen}
                extras={pen ? { ...extras, trail: { points: pen.points, smooth: pen.tool === 'curve', dots: true, to: pen.hover } } : extras}
                piece={piecesHost ? { corners: pieceBox, moving: movingPieces } : topologyCorners ? { corners: topologyCorners, moving: false } : null}
                linkKnob={topologyKnob}
                diagram={sheetDiagram}
                draft={preview !== null}
                rulers={rulersOn}
                sheetRef={sheetRef}
                onGrab={onGrab}
                outline={outline ? { shown: outline, chosen: pointChosen, onGrab: onOutlineGrab } : null}
              />
            </div>
          </div>
          {outline && pointsPart && <PointStrip name={pointsPart.name} outline={outline} chosen={pointChosen} {...pointActions} />}
          <div className="ilp-status" data-testid="drawing-status">
            <span>{hint}</span>
            <span className="ilp-status-size">
              Page {mm3(committed.widthMm)} × {mm3(committed.heightMm)} mm
            </span>
          </div>
        </div>
        {sideShown.current}
      </div>
      {menu && (
        <PartMenu
          x={menu.x}
          y={menu.y}
          title={chosen.length === 1 ? (partIn(illustration, chosen[0])?.name ?? 'Part') : chosen.length ? `${chosen.length} parts` : 'Page'}
          onClose={() => setMenuNow(null)}
          items={[
            { id: 'cut', name: 'Cut', keys: 'Ctrl+X', disabled: !chosen.length, onPick: cutChosen },
            { id: 'copy', name: 'Copy', keys: 'Ctrl+C', disabled: !chosen.length, onPick: copyChosen },
            { id: 'paste', name: 'Paste here', disabled: !canPaste, onPick: () => pasteHere(menu.at) },
            { id: 'duplicate', name: 'Duplicate', keys: 'Ctrl+D', disabled: !chosen.length, onPick: duplicateChosen },
            { id: 'points', name: 'Edit points', disabled: !editable.ok, onPick: () => beginPoints() },
            { id: 'delete', name: 'Delete', keys: 'Del', disabled: !chosen.length, onPick: removeChosen },
            { id: 'all', name: 'Select all', keys: 'Ctrl+A', apart: true, disabled: !selectableParts(illustration).length, onPick: selectAll },
            { id: 'group', name: 'Group', keys: 'Ctrl+G', disabled: chosen.length < 2, onPick: groupChosen },
            { id: 'ungroup', name: 'Ungroup', keys: 'Ctrl+Shift+G', disabled: !chosen.some((id) => partIn(illustration, id)?.group), onPick: ungroupChosen },
            { id: 'center', name: 'Center on page', disabled: !illustration.parts.length, onPick: centerOnPage },
            { id: 'front', name: 'To front', keys: 'Ctrl+Shift+]', apart: true, disabled: !chosen.length, onPick: () => orderChosen('front') },
            { id: 'back', name: 'To back', keys: 'Ctrl+Shift+[', disabled: !chosen.length, onPick: () => orderChosen('back') },
          ]}
        />
      )}
      {dialog?.mode === 'add' && <MoleculeFileDialog addLabel="Add to drawing" onCancel={() => setDialog(null)} onCreate={addMoleculeHere} onApply={() => setDialog(null)} />}
      {editing && <MoleculeFileDialog editing={{ workspace: world, illustrationId, partId: editing }} onCancel={() => setDialog(null)} onCreate={() => setDialog(null)} onApply={changeMoleculeHere} />}
      {table && <StatesTableDialog illustration={stored} stateId={stateId} onClose={() => setTable(false)} onShown={shownIn} onClear={clearOwn} />}
      {library && <LibraryDialog workspace={world} illustrationId={illustrationId} selection={chosen} onCancel={() => setLibrary(false)} onPlace={placeItemHere}
          onArt={async (file, terms) => {
            setLibrary(false);
            await addArtHere(file, terms);
          }}
          folder={libraryFolder}
        />
      }
      <input
        ref={artRef}
        type="file"
        accept={ARTWORK_ACCEPT}
        style={{ display: 'none' }}
        data-testid="drawing-artwork-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void addArtHere(f);
        }}
      />
      {conforming && <ConformationDialog workspace={world} illustrationId={illustrationId} partId={conforming} onCancel={() => setDialog(null)} onAdd={addConformationHere} />}
    </div>
  );
}
