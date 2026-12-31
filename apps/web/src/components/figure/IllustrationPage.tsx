/**
 * The drawing page: one illustration on a page of its own, at its real size. Parts are added with the tools
 * on the left, moved, resized and turned on the sheet, and set in the panel on the right. "Back to figure"
 * leaves the page; the drawing is in the project all the time.
 *
 * Every change is one step that can be undone. While the mouse is down the page shows what the change would
 * give, worked out on a copy; the project gets it once, when the mouse is let go.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import {
  addDrawnPart,
  addMolecule,
  attachPart,
  changeDrawnPart,
  changeIllustration,
  defaultPart,
  duplicatePart,
  figureTypography,
  findIllustration,
  keepPictureOnly,
  orderPart,
  partAt,
  removePart,
  scaleIllustration,
  setIllustrationLook,
  type Illustration,
  type IllustrationLook,
  type LayoutSpec,
  type PartTool,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { Icon } from '../UI';
import { MoleculeFileDialog } from './MoleculeFileDialog';
import { IllustrationSheet, type HandleGrab, type SheetExtras } from './illustration/IllustrationSheet';
import { IllustrationSide } from './illustration/IllustrationSide';
import { NumField, TextField } from './illustration/fields';
import { BackIcon, ToolIcon, TOOLS, type PageTool } from './illustration/icons';
import { mm3, moleculeNameFromFile, withMoleculeEdit, type MoleculeEdit, type NewMolecule } from '../../store/moleculePanel';
import {
  fitPageToParts,
  fitZoom,
  MM_TO_PX,
  moveParts,
  pointsOnPage,
  placeTurned,
  resizeFromHandle,
  round3,
  snapForEnd,
  snapForPart,
  turnedPlace,
  withDrop,
  withLabelPointed,
  withPointAdded,
  withPointMoved,
  withPointRemoved,
  withResize,
  zoomStep,
  type HandleId,
  type Point2,
} from '../../store/illustrationPage';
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
  notify: (message: string) => void;
}

type Op = (ws: SigCurveWorkspace) => SigCurveWorkspace;

/** What the mouse is doing between going down and being let go. */
type Drag =
  | { kind: 'move'; ids: string[]; hit: string; wasChosen: boolean }
  | { kind: 'resize'; partId: string; handle: HandleId }
  | { kind: 'turn'; partId: string }
  | { kind: 'point'; partId: string; index: number }
  | { kind: 'leader'; partId: string }
  | { kind: 'draw'; tool: PartTool };
interface Dragging {
  drag: Drag;
  start: Point2;
  startPx: Point2;
  last: Point2;
  moved: boolean;
  alt: boolean;
  shift: boolean;
  pointerId?: number;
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
}

const LOOKS: ReadonlyArray<{ id: IllustrationLook; label: string; title: string }> = [
  { id: 'flat', label: 'Flat', title: 'Fills and outlines' },
  { id: 'line', label: 'Line', title: 'Outlines only, on white' },
  { id: 'soft', label: 'Soft', title: 'Fills with a paler tone inside, for a little depth' },
];
/** Tools that also draw from where the mouse went down to where it is let go. */
const LINE_TOOLS: readonly PartTool[] = ['line', 'arrow', 'inhibit', 'curve', 'membrane'];
const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
/** "a rectangle", "an ion", "ions". */
const withArticle = (name: string): string => (name === 'Ions' ? 'ions' : `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name.toLowerCase()}`);
const partIn = (d: Illustration | undefined, id: string) => d?.parts.find((p) => p.id === id);

export function IllustrationPage({ workspace, layout, illustrationId, onCommit, onUndo, onRedo, canUndo = true, canRedo = true, onBack, notify }: IllustrationPageProps) {
  const [tool, setTool] = useState<PageTool>('select');
  const [selection, setSelection] = useState<string[]>([]);
  const [zoom, setZoom] = useState(1);
  const [snapOn, setSnapOn] = useState(true);
  /** The project as a change in progress would leave it: shown, not stored. */
  const [preview, setPreview] = useState<SigCurveWorkspace | null>(null);
  const [extras, setExtras] = useState<SheetExtras>({});
  const [pointing, setPointing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ mode: 'add' } | { mode: 'edit'; partId: string } | null>(null);
  const [focusText, setFocusText] = useState<{ partId: string; n: number } | null>(null);
  const [scaleText, setScaleText] = useState('100');

  const canvasRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Dragging | null>(null);
  const frame = useRef<number | null>(null);
  const focusCount = useRef(0);
  const scaleTyped = useRef('100');
  // What the handlers read: the state as of the last picture of the page, and what they changed since.
  const live = useRef({ ws: workspace, selection, tool, zoom, snapOn, pointing, dialog: dialog !== null });
  live.current = { ws: workspace, selection, tool, zoom, snapOn, pointing, dialog: dialog !== null };

  const typography = useMemo(() => figureTypography(layout), [layout.journalPreset]); // eslint-disable-line react-hooks/exhaustive-deps
  const committed = findIllustration(workspace, illustrationId);
  const illustration = findIllustration(preview ?? workspace, illustrationId) ?? committed;
  const pxPerMm = zoom * MM_TO_PX;

  const pageAt = (e: { clientX: number; clientY: number }): Point2 => {
    const box = sheetRef.current?.getBoundingClientRect?.();
    const k = live.current.zoom * MM_TO_PX;
    return [(e.clientX - (box?.left ?? 0)) / k, (e.clientY - (box?.top ?? 0)) / k];
  };
  /** How near a click has to be to a line, mm: about five pixels, and never less than a millimeter. */
  const reachMm = (): number => Math.max(1, 5 / (live.current.zoom * MM_TO_PX));
  const drawing = (): Illustration | undefined => findIllustration(live.current.ws, illustrationId);

  const select = useCallback((ids: string[]) => {
    live.current.selection = ids;
    setSelection(ids);
  }, []);

  /** Stores a change as one step. False when it changed nothing or could not be made (the reason is told). */
  const apply = useCallback(
    (op: Op, summary: string): boolean => {
      const base = live.current.ws;
      let done: SigCurveWorkspace;
      try {
        done = op(base);
      } catch (err) {
        notify(told(err));
        return false;
      }
      if (done === base) return false;
      live.current.ws = done;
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
    [onCommit, notify],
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
    if (d && room) setZoom(fitZoom(d, { width: room.clientWidth, height: room.clientHeight }));
  }, [illustrationId]);
  useLayoutEffect(() => fit(), [fit]);

  // ---- what a drag gives ---------------------------------------------------------------------------------

  /** Worked out from the project as it is stored, every time: nothing of an earlier picture of the drag is kept. */
  const outcome = (d: Dragging, final: boolean): Outcome | null => {
    const ws = live.current.ws;
    const ill = findIllustration(ws, illustrationId);
    if (!ill) return null;
    const snapping = live.current.snapOn && !d.alt;
    const reach = reachMm();
    const by: Point2 = [d.last[0] - d.start[0], d.last[1] - d.start[1]];
    const g = d.drag;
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
    if (g.kind === 'draw') {
      const drawn = LINE_TOOLS.includes(g.tool) && d.moved;
      const part = drawn ? defaultPart(g.tool, d.start, d.last) : defaultPart(g.tool, d.start);
      return { op: (w) => addDrawnPart(w, illustrationId, part).workspace, summary: `Added ${withArticle(part.name ?? 'part')}`, extras: drawn ? { line: [d.start, d.last] } : {}, quiet: true, made: `part-${ill.nextPart}` };
    }
    const part = partIn(ill, g.partId);
    if (!part) return null;
    if (g.kind === 'resize') {
      const picture = part.type === 'molecule';
      return { op: (w) => withResize(w, illustrationId, part.id, g.handle, d.last), summary: `Resized ${part.name}`, extras: picture ? { box: resizeFromHandle(part, g.handle, d.last).corners } : {}, quiet: picture };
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
  };
  const finish = (d: Dragging) => {
    endPreview();
    const g = d.drag;
    if (!d.moved && g.kind !== 'draw') {
      // a click on one of several selected parts leaves that one selected
      if (g.kind === 'move' && g.wasChosen && !d.shift && live.current.selection.length > 1) select([g.hit]);
      return;
    }
    let out: Outcome | null;
    try {
      out = outcome(d, true);
    } catch (err) {
      notify(told(err));
      return;
    }
    if (!out || !apply(out.op, out.summary)) return;
    if (g.kind === 'draw' && out.made) {
      select([out.made]);
      setTool('select');
      if (g.tool === 'label') setFocusText({ partId: out.made, n: ++focusCount.current });
    }
  };

  // ---- the mouse on the page -----------------------------------------------------------------------------

  const onCanvasDown = (e: ReactPointerEvent) => {
    if (e.button !== undefined && e.button !== 0) return;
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
    if (L.tool !== 'select' && L.tool !== 'molecule') return begin({ kind: 'draw', tool: L.tool }, e, at);
    const hit = partAt(L.ws, ill, at, reachMm());
    if (e.shiftKey) {
      if (hit) select(L.selection.includes(hit) ? L.selection.filter((s) => s !== hit) : [...L.selection, hit]);
      return;
    }
    if (!hit) return select([]);
    const wasChosen = L.selection.includes(hit);
    if (!wasChosen) select([hit]);
    begin({ kind: 'move', ids: wasChosen ? L.selection : [hit], hit, wasChosen }, e, at);
  };
  const onCanvasMove = (e: ReactPointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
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
  const onGrab = (grab: HandleGrab, e: ReactPointerEvent) => {
    e.stopPropagation();
    if (e.button !== undefined && e.button !== 0) return;
    const L = live.current;
    const part = L.selection.length === 1 ? partIn(drawing(), L.selection[0]) : undefined;
    if (!part) return;
    const partId = part.id;
    if (grab.kind === 'point' && e.altKey) {
      apply((w) => withPointRemoved(w, illustrationId, partId, grab.index), `Took a point out of ${part.name}`);
      return;
    }
    const drag: Drag = grab.kind === 'resize' ? { kind: 'resize', partId, handle: grab.handle } : grab.kind === 'turn' ? { kind: 'turn', partId } : grab.kind === 'point' ? { kind: 'point', partId, index: grab.index } : { kind: 'leader', partId };
    begin(drag, e, pageAt(e));
  };
  const onCanvasDouble = (e: ReactMouseEvent) => {
    const L = live.current;
    const ill = drawing();
    if (!ill || L.tool !== 'select' || L.pointing) return;
    const at = pageAt(e);
    const hit = partAt(L.ws, ill, at, reachMm());
    const part = hit ? partIn(ill, hit) : undefined;
    if (!part) return;
    select([part.id]);
    if (part.type === 'molecule') return setDialog({ mode: 'edit', partId: part.id });
    if (part.type === 'label') return setFocusText({ partId: part.id, n: ++focusCount.current });
    const points = pointsOnPage(part);
    if (!points) return;
    // on a point that is there already, a second one would lie under it
    const k = L.zoom * MM_TO_PX;
    if (points.some((p) => Math.hypot(p[0] - at[0], p[1] - at[1]) * k < 6)) return;
    apply((w) => withPointAdded(w, illustrationId, part.id, at)?.workspace ?? w, `Added a point to ${part.name}`);
  };

  // ---- what the selection can do -------------------------------------------------------------------------

  const chosenIds = (): string[] => {
    const ill = drawing();
    return ill ? ill.parts.filter((p) => live.current.selection.includes(p.id)).map((p) => p.id) : [];
  };
  const called = (ids: readonly string[]): string => (ids.length === 1 ? (partIn(drawing(), ids[0])?.name ?? 'a part') : `${ids.length} parts`);
  const removeChosen = () => {
    const ids = chosenIds();
    if (!ids.length) return;
    const done = apply((w) => ids.reduce((next, id) => (partIn(findIllustration(next, illustrationId), id) ? removePart(next, illustrationId, id) : next), w), `Deleted ${called(ids)}`);
    if (done) select([]);
  };
  const duplicateChosen = () => {
    const ids = chosenIds();
    if (!ids.length) return;
    let made: string[] = [];
    const done = apply((w) => {
      made = [];
      return ids.reduce((next, id) => {
        const copy = duplicatePart(next, illustrationId, id);
        made.push(copy.partId);
        return copy.workspace;
      }, w);
    }, `Duplicated ${called(ids)}`);
    if (done) select(made);
  };
  const orderChosen = (to: 'front' | 'back' | 'forward' | 'backward') => {
    const ids = chosenIds();
    if (!ids.length) return;
    // so that several parts keep their own order: the one that goes first is the one nearest to where they go
    const inTurn = to === 'forward' || to === 'back' ? [...ids].reverse() : ids;
    apply((w) => inTurn.reduce((next, id) => orderPart(next, illustrationId, id, to), w), `Moved ${called(ids)} ${to === 'front' ? 'to the front' : to === 'back' ? 'to the back' : to}`);
  };
  const nudge = (dx: number, dy: number) => {
    const ids = chosenIds();
    if (ids.length) apply((w) => moveParts(w, illustrationId, ids, dx, dy), `Moved ${called(ids)}`);
  };

  // ---- the keyboard --------------------------------------------------------------------------------------

  const onKey = (e: KeyboardEvent) => {
    const L = live.current;
    if (L.dialog) return;
    const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
    const tag = target?.tagName?.toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const step = e.shiftKey ? 1 : 0.1;
    let mine = true;
    if (mod && key === 'z') (e.shiftKey ? onRedo : onUndo)();
    else if (mod && key === 'y') onRedo();
    else if (mod && key === 'd') duplicateChosen();
    else if (mod && key === ']') orderChosen(e.shiftKey ? 'front' : 'forward');
    else if (mod && key === '[') orderChosen(e.shiftKey ? 'back' : 'backward');
    else if (mod && key === 'a') select(drawing()?.parts.filter((p) => !p.hidden).map((p) => p.id) ?? []);
    else if (mod || e.altKey) mine = false;
    else if (key === 'Delete' || key === 'Backspace') removeChosen();
    else if (key === 'ArrowLeft') nudge(-step, 0);
    else if (key === 'ArrowRight') nudge(step, 0);
    else if (key === 'ArrowUp') nudge(0, -step);
    else if (key === 'ArrowDown') nudge(0, step);
    else if (key === 'Escape') {
      // first what is in progress, then the tool, then the selection
      if (dragRef.current) onCanvasCancel();
      else if (L.pointing) setPointing(null);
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
    const done = apply((w) => {
      const d = findIllustration(w, illustrationId)!;
      const added = addMolecule(w, illustrationId, made.file, made.params, { name, drawn: made.drawn, place: { xMm: round3(d.widthMm / 2), yMm: round3(d.heightMm / 2) } });
      return made.pictureOnly ? keepPictureOnly(added.workspace, illustrationId, added.partId) : added.workspace;
    }, `Added molecule ${name}`);
    if (!done) return;
    select([partId]);
    setTool('select');
  };
  const changeMoleculeHere = (edit: MoleculeEdit) => {
    const at = dialog?.mode === 'edit' ? { illustrationId, partId: dialog.partId } : null;
    setDialog(null);
    live.current.dialog = false;
    if (!at) return;
    const name = edit.name.trim() || partIn(drawing(), at.partId)?.name || 'the molecule';
    apply((w) => withMoleculeEdit(w, at, edit).workspace, `Changed molecule ${name}`);
  };

  // ---- the bar -------------------------------------------------------------------------------------------

  const pickTool = (id: PageTool) => {
    setPointing(null);
    if (id === 'molecule') return setDialog({ mode: 'add' });
    setTool(id);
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

  if (!committed || !illustration) return null;
  const chosen = selection.filter((id) => partIn(illustration, id));
  const look = committed.look ?? 'flat';
  const hint = pointing
    ? 'Click on the part the label names. Esc leaves it as it is.'
    : tool === 'select'
      ? 'Click a part to select it, Shift adds. Drag to move; hold Alt to move without snapping. Arrow keys move by 0.1 mm, with Shift by 1 mm.'
      : LINE_TOOLS.includes(tool as PartTool)
        ? 'Click on the page, or drag from the start to the end. Esc leaves the tool.'
        : 'Click on the page. Esc leaves the tool.';
  const editing = dialog?.mode === 'edit' && partIn(committed, dialog.partId)?.type === 'molecule' ? dialog.partId : null;

  return (
    <div className="ilp-page" data-testid="drawing-page" role="region" aria-label={`Drawing: ${committed.name}`}>
      <header className="ilp-bar">
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-back" title="Back to the figure. The drawing stays as it is here" onClick={onBack}>
          <BackIcon />
          Back to figure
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
        </span>
        <span className="ilp-group" role="group" aria-label="Scale the drawing" title="Makes the page and everything on it larger or smaller. Text and line weights keep their size">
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
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-scale-apply" title="Text and line weights keep their size" onClick={scaleDrawing}>
            Apply
          </button>
        </span>
      </header>
      <div className="ilp-body">
        <nav className="ilp-tools" aria-label="Tools">
          {TOOLS.map((t) => (
            <button key={t.id} type="button" className={`ilp-tool${tool === t.id ? ' on' : ''}`} aria-pressed={tool === t.id} aria-label={t.title} title={t.title} data-testid={`drawing-tool-${t.id}`} onClick={() => pickTool(t.id)}>
              <ToolIcon tool={t.id} />
            </button>
          ))}
        </nav>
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
          >
            <div className="ilp-board">
              <IllustrationSheet workspace={preview ?? workspace} illustration={illustration} typography={typography} pxPerMm={pxPerMm} selection={chosen} extras={extras} sheetRef={sheetRef} onGrab={onGrab} />
            </div>
          </div>
          <div className="ilp-status" data-testid="drawing-status">
            <span>{hint}</span>
            <span className="ilp-status-size">
              Page {mm3(committed.widthMm)} × {mm3(committed.heightMm)} mm
            </span>
          </div>
        </div>
        <IllustrationSide
          illustration={illustration}
          selection={chosen}
          ink={typography.inkColor}
          onSelect={select}
          apply={apply}
          show={show}
          onDuplicate={duplicateChosen}
          onDelete={removeChosen}
          onEditMolecule={(partId) => setDialog({ mode: 'edit', partId })}
          pointing={pointing}
          onPointAt={setPointing}
          focusText={focusText}
        />
      </div>
      {dialog?.mode === 'add' && <MoleculeFileDialog addLabel="Add to drawing" onCancel={() => setDialog(null)} onCreate={addMoleculeHere} onApply={() => setDialog(null)} />}
      {editing && <MoleculeFileDialog editing={{ workspace, illustrationId, partId: editing }} onCancel={() => setDialog(null)} onCreate={() => setDialog(null)} onApply={changeMoleculeHere} />}
    </div>
  );
}
