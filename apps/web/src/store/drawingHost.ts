/**
 * The side of the project: keeps the windows of its drawings in step with it (see `drawingLink.ts`).
 *
 * Undo in the window of a drawing takes back the changes of that drawing and nothing else. Where the last step
 * of the project is such a change it is the project's own Undo; where a graph was changed since, the drawing goes
 * back to how it was and the graph stays as it is.
 */
import { findIllustration, type Illustration, type OnlineRequest, type SigCurveWorkspace, type WorkspaceAsset } from '@sigcurve/stat-core';
import type { HeldParts } from './drawingClipboard';
import type { OnlineFile } from './onlineFetch';
import {
  assetsOfDrawing,
  figureForDrawing,
  figureOfDrawing,
  onlyDrawingDiffers,
  projectForDrawing,
  recordingsForDrawing,
  withDrawing,
  type DrawingLine,
  type DrawingMessage,
  type ToDrawing,
  type ToProject,
  type WindowInternet,
  type WindowLook,
} from './drawingLink';

/** The project as the windows of its drawings reach it. */
export interface ProjectDesk {
  workspace: () => SigCurveWorkspace;
  /** What Undo and Redo of the project lead to: the next one last in `past`, first in `future`. */
  steps: () => { past: readonly SigCurveWorkspace[]; future: readonly SigCurveWorkspace[] };
  look: () => WindowLook;
  internet: () => WindowInternet;
  /** Stores a change as one step. The project is changed when this returns. */
  commit: (fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string, figureId: string | undefined) => void;
  undo: () => void;
  redo: () => void;
  save: (as: boolean) => Promise<boolean>;
  /** Whether the project was saved to a file before, so that saving it asks nothing. */
  hasFile: () => boolean;
  turnOnInternet: () => void;
  fetchFile: (request: OnlineRequest) => Promise<OnlineFile>;
  /** Shows a figure in the window of the project, with this panel chosen. */
  showFigure: (figureId: string, panelId: string) => void;
  held: () => HeldParts | null;
  /** Parts were copied or cut in the window of a drawing. */
  hold: (held: HeldParts | null) => void;
  /** The window of a drawing was closed. */
  closed: (drawingId: string, panelId: string) => void;
}

/** How windows are opened: by the browser, or by the desktop app. */
export interface DrawingWindows {
  /** False when no window can be opened. Started in the click that asked for it, as a browser wants it. */
  open: (window: string) => boolean | Promise<boolean>;
  front: (window: string) => void;
  close: (window: string) => void;
  /** The window of the project to the front. */
  frontProject: () => void;
}

/** One state of a drawing, and a project that has the files it uses. */
interface Version {
  drawing: Illustration;
  ws: SigCurveWorkspace;
}
interface Open {
  window: string;
  drawingId: string;
  panelId: string;
  stateId?: string;
  /** It has answered and is kept in step. */
  joined: boolean;
  waiting: ReturnType<typeof setTimeout> | null;
  refused: (() => void) | null;
  /** The drawing as it is in the project, and how it was before. */
  now: Version;
  past: Version[];
  future: Version[];
  ack: number;
  /** What the window has. */
  had: { drawing: Illustration | null; assets: Map<string, WorkspaceAsset>; figure: string; recordings: string; look: string; internet: string; ack: number; canUndo: boolean; canRedo: boolean };
}

const MAX_STEPS = 80;
/** How long a new window may take to answer: a slow computer starts the program in some seconds. */
export const ANSWER_MS = 25_000;
const nothingHad = (): Open['had'] => ({ drawing: null, assets: new Map(), figure: '', recordings: '', look: '', internet: '', ack: -1, canUndo: false, canRedo: false });
const sameAsset = (a: WorkspaceAsset | undefined, b: WorkspaceAsset): boolean => a === b || (a !== undefined && a.name === b.name && a.data === b.data);

/** The states a drawing was in, from the steps of the project: each one once. */
function versionsIn(steps: readonly SigCurveWorkspace[], drawingId: string): Version[] {
  const out: Version[] = [];
  for (const ws of steps) {
    const drawing = findIllustration(ws, drawingId);
    if (drawing && out[out.length - 1]?.drawing !== drawing) out.push({ drawing, ws });
  }
  return out;
}

export class DrawingHost {
  private readonly opened = new Map<string, Open>();
  /** Windows that were asked to say goodbye, and are closed when they have. */
  private readonly finishing = new Set<string>();
  private readonly stop: () => void;
  private recordings: { of: SigCurveWorkspace['traceSets']; text: string; sets: ReturnType<typeof recordingsForDrawing> } | null = null;

  constructor(
    private readonly line: DrawingLine,
    private readonly desk: ProjectDesk,
    private readonly windows: DrawingWindows,
    private readonly newName: () => string = () => `w${Math.random().toString(36).slice(2, 10)}`,
  ) {
    this.stop = line.listen((m) => this.hear(m));
    // a window of a drawing that is still open from before this page was loaded again reports back
    this.say({ to: 'drawing', window: '*', kind: 'here' });
  }

  /** The page of the project goes (it is loaded again, or closed): its drawings wait for it. */
  leave(): void {
    this.say({ to: 'drawing', window: '*', kind: 'leaving' });
  }
  end(): void {
    for (const o of this.opened.values()) if (o.waiting) clearTimeout(o.waiting);
    this.opened.clear();
    this.stop();
  }

  isOpen(drawingId: string): boolean {
    return this.of(drawingId) !== undefined;
  }

  /**
   * Opens a drawing in a window of its own, or brings its window to the front. `refused` is called when no
   * window could be opened or the window did not answer.
   */
  open(place: { drawingId: string; panelId: string; stateId?: string }, refused: () => void): void {
    const there = this.of(place.drawingId);
    if (there) {
      if (there.panelId !== place.panelId) {
        there.panelId = place.panelId;
        // another panel may show the drawing in another state
        if (there.joined) this.say({ to: 'drawing', window: there.window, kind: 'state', ...(place.stateId ? { stateId: place.stateId } : {}) });
      }
      this.windows.front(there.window);
      return;
    }
    const o = this.begin(this.newName(), place);
    if (!o) return refused();
    o.refused = refused;
    o.waiting = setTimeout(() => this.refuse(o), ANSWER_MS);
    const answer = this.windows.open(o.window);
    if (typeof answer === 'boolean') {
      if (!answer) this.refuse(o);
    } else {
      answer.then(
        (ok) => {
          if (!ok) this.refuse(o);
        },
        () => this.refuse(o),
      );
    }
  }

  /** The project was changed, by whatever: told to every window it matters to. */
  projectChanged(): void {
    const ws = this.desk.workspace();
    for (const o of [...this.opened.values()]) {
      const drawing = ws.id === o.now.ws.id ? findIllustration(ws, o.drawingId) : undefined;
      if (!drawing) {
        this.drop(o);
        this.say({ to: 'drawing', window: o.window, kind: 'gone' });
        this.windows.close(o.window);
        continue;
      }
      if (drawing !== o.now.drawing) {
        // Undo and Redo put the very drawing back that was there: everything else is a new step.
        if (drawing === o.past[o.past.length - 1]?.drawing) {
          o.past.pop();
          o.future.unshift(o.now);
        } else if (drawing === o.future[0]?.drawing) {
          o.future.shift();
          o.past.push(o.now);
        } else {
          o.past = [...o.past.slice(-(MAX_STEPS - 1)), o.now];
          o.future = [];
        }
      }
      o.now = { drawing, ws };
      this.tell(o);
    }
  }

  /** Parts were copied or cut somewhere else: they can be pasted in every window. */
  tellHeld(held: HeldParts | null, except?: string): void {
    for (const o of this.opened.values()) if (o.joined && o.window !== except) this.say({ to: 'drawing', window: o.window, kind: 'held', held });
  }

  /** The user closes the window of a drawing: it stores what is being typed, says goodbye and is closed then. */
  askToFinish(window: string): void {
    if (!this.opened.get(window)?.joined) return this.windows.close(window);
    this.finishing.add(window);
    this.say({ to: 'drawing', window, kind: 'finish' });
  }
  /** The window of a drawing is closed. */
  windowGone(window: string): void {
    const o = this.opened.get(window);
    if (!o) return;
    this.drop(o);
    this.desk.closed(o.drawingId, o.panelId);
  }

  // ---- what the windows say --------------------------------------------------------------------------------

  private hear(m: DrawingMessage): void {
    if (m.to !== 'project') return;
    if (m.kind === 'hello') return this.join(m);
    const o = this.opened.get(m.window);
    if (!o) return;
    switch (m.kind) {
      case 'change': {
        o.ack = m.n;
        // the window has what it sent
        o.had.drawing = m.drawing;
        for (const id of m.assets.gone) o.had.assets.delete(id);
        for (const a of m.assets.add) o.had.assets.set(a.id, a);
        this.desk.commit((ws) => withDrawing(ws, m.drawing, m.assets), m.summary, this.figureId(o));
        return this.settle(o);
      }
      case 'undo':
      case 'redo':
        o.ack = m.n;
        this.step(o, m.kind);
        return this.settle(o);
      case 'save':
        // the question where to save it belongs to the window of the project: it must not open behind the drawing
        if (m.as || !this.desk.hasFile()) this.windows.frontProject();
        void this.desk.save(m.as).then((saved) => this.say({ to: 'drawing', window: o.window, kind: 'notice', text: saved ? 'Saved the project' : 'The project was not saved. If something went wrong, the Panelwise window says what' }));
        return;
      case 'figure': {
        const at = figureOfDrawing(this.desk.workspace(), o.drawingId, o.panelId);
        if (at) this.desk.showFigure(at.layout.id, at.panelId);
        return this.windows.frontProject();
      }
      case 'held':
        this.desk.hold(m.held);
        return this.tellHeld(m.held, o.window);
      case 'fetch': {
        const answer = (rest: { file?: OnlineFile; problem?: string }) => this.say({ to: 'drawing', window: o.window, kind: 'fetched', n: m.n, ...rest });
        void this.desk.fetchFile(m.request).then(
          (file) => answer({ file }),
          (e: unknown) => answer({ problem: e instanceof Error ? e.message : String(e) }),
        );
        return;
      }
      case 'internet':
        return this.desk.turnOnInternet();
      case 'bye':
        this.windowGone(o.window);
        // without having been asked to, it is closing already, or its page is loaded again
        if (this.finishing.delete(o.window)) this.windows.close(o.window);
        return;
    }
  }

  private join(m: Extract<ToProject, { kind: 'hello' }>): void {
    let o = this.opened.get(m.window);
    // the page of the project was loaded again while the window stayed open
    if (!o && m.drawingId && !this.of(m.drawingId)) o = this.begin(m.window, { drawingId: m.drawingId, panelId: '' });
    if (!o) return this.say({ to: 'drawing', window: m.window, kind: 'gone' });
    if (o.waiting) clearTimeout(o.waiting);
    o.waiting = null;
    o.refused = null;
    o.joined = true;
    o.ack = 0;
    const ws = this.desk.workspace();
    const at = figureOfDrawing(ws, o.drawingId, o.panelId);
    if (!at) return;
    const project = projectForDrawing(ws, o.now.drawing, at.layout);
    const [look, internet] = [this.desk.look(), this.desk.internet()];
    const can = { canUndo: o.past.length > 0, canRedo: o.future.length > 0 };
    o.had = {
      drawing: o.now.drawing,
      assets: new Map((project.assets ?? []).map((a) => [a.id, a])),
      figure: JSON.stringify(project.layouts[0]),
      recordings: JSON.stringify(project.traceSets ?? []),
      look: JSON.stringify(look),
      internet: JSON.stringify(internet),
      ack: 0,
      ...can,
    };
    this.say({ to: 'drawing', window: o.window, kind: 'open', ack: 0, project, drawingId: o.drawingId, ...(o.stateId ? { stateId: o.stateId } : {}), look, internet, ...can, held: this.desk.held() });
  }

  // ---- steps -----------------------------------------------------------------------------------------------

  private step(o: Open, which: 'undo' | 'redo'): void {
    const target = which === 'undo' ? o.past[o.past.length - 1] : o.future[0];
    if (!target) return;
    const ws = this.desk.workspace();
    const { past, future } = this.desk.steps();
    const near = which === 'undo' ? past[past.length - 1] : future[0];
    if (near && findIllustration(near, o.drawingId) === target.drawing && onlyDrawingDiffers(near, ws, o.drawingId)) (which === 'undo' ? this.desk.undo : this.desk.redo)();
    else {
      // something else was changed in between: only the drawing goes back
      const files = { add: assetsOfDrawing(target.ws, target.drawing), gone: assetsOfDrawing(ws, o.now.drawing).map((a) => a.id) };
      this.desk.commit((w) => withDrawing(w, target.drawing, files), `${which === 'undo' ? 'Undid' : 'Redid'} a change of the drawing ${target.drawing.name}`, this.figureId(o));
    }
    this.say({ to: 'drawing', window: o.window, kind: 'notice', text: which === 'undo' ? 'Undid last change' : 'Redid change' });
  }

  // ---- telling ---------------------------------------------------------------------------------------------

  /** After a request that changed nothing the window still hears that it was done. */
  private settle(o: Open): void {
    if (this.opened.get(o.window) === o && o.had.ack !== o.ack) this.tell(o);
  }

  private tell(o: Open): void {
    if (!o.joined) return;
    const { drawing, ws } = o.now;
    const at = figureOfDrawing(ws, o.drawingId, o.panelId);
    if (!at) return;
    const out: Extract<ToDrawing, { kind: 'update' }> = { to: 'drawing', window: o.window, kind: 'update', ack: o.ack, canUndo: o.past.length > 0, canRedo: o.future.length > 0 };
    let news = o.had.ack !== o.ack || o.had.canUndo !== out.canUndo || o.had.canRedo !== out.canRedo;
    Object.assign(o.had, { ack: o.ack, canUndo: out.canUndo, canRedo: out.canRedo });
    if (drawing !== o.had.drawing) {
      out.drawing = o.had.drawing = drawing;
      news = true;
    }
    const used = assetsOfDrawing(ws, drawing);
    const add = used.filter((a) => !sameAsset(o.had.assets.get(a.id), a));
    const use = new Set(used.map((a) => a.id));
    const gone = [...o.had.assets.keys()].filter((id) => !use.has(id));
    if (add.length || gone.length) {
      out.assets = { add, gone };
      for (const a of add) o.had.assets.set(a.id, a);
      for (const id of gone) o.had.assets.delete(id);
      news = true;
    }
    const figure = figureForDrawing(at.layout, o.drawingId);
    const text = JSON.stringify(figure);
    if (text !== o.had.figure) {
      out.layout = figure;
      o.had.figure = text;
      news = true;
    }
    if (this.recordings?.of !== ws.traceSets || !this.recordings) {
      const sets = recordingsForDrawing(ws);
      this.recordings = { of: ws.traceSets, sets, text: JSON.stringify(sets) };
    }
    if (this.recordings.text !== o.had.recordings) {
      out.recordings = this.recordings.sets;
      o.had.recordings = this.recordings.text;
      news = true;
    }
    const [look, internet] = [this.desk.look(), this.desk.internet()];
    const [lookText, internetText] = [JSON.stringify(look), JSON.stringify(internet)];
    if (lookText !== o.had.look) {
      out.look = look;
      o.had.look = lookText;
      news = true;
    }
    if (internetText !== o.had.internet) {
      out.internet = internet;
      o.had.internet = internetText;
      news = true;
    }
    if (news) this.say(out);
  }

  // ---- the list of windows --------------------------------------------------------------------------------

  private of(drawingId: string): Open | undefined {
    return [...this.opened.values()].find((o) => o.drawingId === drawingId);
  }
  private begin(window: string, place: { drawingId: string; panelId: string; stateId?: string }): Open | undefined {
    const ws = this.desk.workspace();
    const drawing = findIllustration(ws, place.drawingId);
    const at = drawing ? figureOfDrawing(ws, drawing.id, place.panelId) : null;
    if (!drawing || !at) return undefined;
    const { past, future } = this.desk.steps();
    const before = versionsIn(past, drawing.id);
    const after = versionsIn(future, drawing.id);
    if (before[before.length - 1]?.drawing === drawing) before.pop();
    if (after[0]?.drawing === drawing) after.shift();
    const o: Open = { window, drawingId: drawing.id, panelId: at.panelId, stateId: place.stateId, joined: false, waiting: null, refused: null, now: { drawing, ws }, past: before, future: after, ack: 0, had: nothingHad() };
    this.opened.set(window, o);
    return o;
  }
  private refuse(o: Open): void {
    if (this.opened.get(o.window) !== o || o.joined) return;
    const tell = o.refused;
    this.drop(o);
    this.windows.close(o.window);
    tell?.();
  }
  private drop(o: Open): void {
    if (o.waiting) clearTimeout(o.waiting);
    o.waiting = null;
    this.opened.delete(o.window);
  }
  private figureId(o: Open): string | undefined {
    return figureOfDrawing(this.desk.workspace(), o.drawingId, o.panelId)?.layout.id;
  }
  private say(m: ToDrawing): void {
    this.line.send(m);
  }
}
