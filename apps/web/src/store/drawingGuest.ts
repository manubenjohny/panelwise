/**
 * The side of a drawing in its own window: holds the drawing as the window shows it and keeps it in step with
 * the window of the project (see `drawingLink.ts`). Nothing is saved here: the project does that.
 */
import { findIllustration, type LayoutSpec, type OnlineRequest, type SigCurveWorkspace } from '@sigcurve/stat-core';
import type { HeldParts } from './drawingClipboard';
import type { OnlineFile } from './onlineFetch';
import { assetsChanged, type DrawingLine, type DrawingMessage, type ToDrawing, type ToProject, type WindowInternet, type WindowLook } from './drawingLink';

export interface DrawingView {
  /**
   * `joining`: waiting for the first answer of the project. `open`: in step. `away`: the window of the project
   * went, so nothing can be changed until it is back. `gone`: the drawing is not in the project any more.
   */
  phase: 'joining' | 'open' | 'away' | 'gone';
  project: SigCurveWorkspace | null;
  layout: LayoutSpec | null;
  drawingId: string;
  look: WindowLook | null;
  internet: WindowInternet;
  canUndo: boolean;
  canRedo: boolean;
  /** The state to show, and a number that grows each time another one is asked for. */
  asked: { stateId?: string; n: number };
}

/** What the guest does outside itself. */
export interface GuestDesk {
  notify: (text: string) => void;
  /** Parts were copied or cut in another window. */
  hold: (held: HeldParts | null) => void;
  /** Stores what is being typed. */
  finishTyping: () => void;
  /** Keeps and recalls which drawing this window shows, over the page being loaded again. */
  remember: (drawingId: string) => void;
  recall: () => string | undefined;
}

export class DrawingGuest {
  private view: DrawingView = { phase: 'joining', project: null, layout: null, drawingId: '', look: null, internet: { desktop: false, on: false }, canUndo: false, canRedo: false, asked: { n: 0 } };
  private readonly heard = new Set<() => void>();
  private readonly stop: () => void;
  /** The number of the last thing asked of the project that changes the drawing. */
  private sent = 0;
  private fetches = new Map<number, { done: (file: OnlineFile) => void; failed: (e: Error) => void }>();
  private fetched = 0;

  constructor(
    private readonly window: string,
    private readonly line: DrawingLine,
    private readonly desk: GuestDesk,
  ) {
    this.stop = line.listen((m) => this.hear(m));
    this.hello();
  }

  readonly read = (): DrawingView => this.view;
  readonly subscribe = (tell: () => void): (() => void) => {
    this.heard.add(tell);
    return () => this.heard.delete(tell);
  };
  end(): void {
    this.stop();
    for (const f of this.fetches.values()) f.failed(new Error('The window of the project was closed'));
    this.fetches.clear();
  }

  /** Asks for the drawing; again, while there is no answer. */
  hello(): void {
    const drawingId = this.view.drawingId || this.desk.recall();
    this.say({ to: 'project', window: this.window, kind: 'hello', ...(drawingId ? { drawingId } : {}) });
  }

  /** A change made on the page: shown at once, and sent as the drawing it led to. */
  readonly commit = (fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string): void => {
    const { project, phase, drawingId } = this.view;
    if (!project || phase !== 'open') return;
    const next = fn(project);
    const drawing = findIllustration(next, drawingId);
    if (next === project || !drawing) return;
    this.show({ project: next });
    this.say({ to: 'project', window: this.window, kind: 'change', n: ++this.sent, drawing, assets: assetsChanged(project.assets, next.assets), summary });
  };
  readonly undo = (): void => this.ask('undo');
  readonly redo = (): void => this.ask('redo');
  readonly save = (as: boolean): void => {
    if (this.view.phase !== 'open') return this.desk.notify('The project is not open, so it cannot be saved from here');
    this.desk.finishTyping();
    this.say({ to: 'project', window: this.window, kind: 'save', as });
  };
  readonly figure = (): void => this.say({ to: 'project', window: this.window, kind: 'figure' });
  readonly turnOnInternet = (): void => this.say({ to: 'project', window: this.window, kind: 'internet' });
  /** Parts were copied or cut here. */
  readonly held = (held: HeldParts | null): void => this.say({ to: 'project', window: this.window, kind: 'held', held });
  /** A public file, fetched by the window of the project: only that one may go online. */
  readonly fetchFile = (request: OnlineRequest): Promise<OnlineFile> =>
    new Promise((done, failed) => {
      if (this.view.phase !== 'open') return failed(new Error('The window of the project is not open'));
      const n = ++this.fetched;
      this.fetches.set(n, { done, failed });
      this.say({ to: 'project', window: this.window, kind: 'fetch', n, request });
    });
  /** The window closes. */
  readonly bye = (): void => {
    if (this.view.phase === 'open') this.say({ to: 'project', window: this.window, kind: 'bye' });
  };

  private ask(kind: 'undo' | 'redo'): void {
    if (this.view.phase === 'open') this.say({ to: 'project', window: this.window, kind, n: ++this.sent });
  }

  private hear(m: DrawingMessage): void {
    if (m.to !== 'drawing' || (m.window !== this.window && m.window !== '*')) return;
    switch (m.kind) {
      case 'open':
        // asked for more than once while the project was slow to answer: the first answer counts
        if (this.view.phase === 'open') return;
        this.sent = 0;
        this.desk.remember(m.drawingId);
        this.desk.hold(m.held);
        return this.show({
          phase: 'open',
          project: m.project,
          layout: m.project.layouts[0] ?? null,
          drawingId: m.drawingId,
          look: m.look,
          internet: m.internet,
          canUndo: m.canUndo,
          canRedo: m.canRedo,
          // after the page of the project was loaded again the window stays in the state it shows
          asked: this.view.drawingId ? this.view.asked : { ...(m.stateId ? { stateId: m.stateId } : {}), n: 1 },
        });
      case 'update':
        return this.update(m);
      case 'state':
        return this.show({ asked: { ...(m.stateId ? { stateId: m.stateId } : {}), n: this.view.asked.n + 1 } });
      case 'notice':
        return this.desk.notify(m.text);
      case 'held':
        return this.desk.hold(m.held);
      case 'fetched': {
        const f = this.fetches.get(m.n);
        this.fetches.delete(m.n);
        if (m.file) f?.done(m.file);
        else f?.failed(new Error(m.problem ?? 'The file could not be fetched'));
        return;
      }
      case 'finish':
        this.desk.finishTyping();
        return this.bye();
      case 'gone':
        return this.show({ phase: 'gone' });
      case 'leaving':
        if (this.view.phase === 'open') this.show({ phase: 'away' });
        return;
      case 'here':
        if (this.view.phase === 'gone') return;
        if (this.view.phase === 'open') this.show({ phase: 'away' });
        return this.hello();
    }
  }

  private update(m: Extract<ToDrawing, { kind: 'update' }>): void {
    const { project } = this.view;
    if (!project || this.view.phase !== 'open') return;
    // An answer from before the latest change made here: the drawing is further on than it says.
    const late = m.ack < this.sent;
    let next = project;
    if (m.assets) {
      const gone = new Set(late ? [] : m.assets.gone);
      const add = new Map(m.assets.add.map((a) => [a.id, a]));
      const assets = (next.assets ?? []).filter((a) => !gone.has(a.id) && !add.has(a.id));
      next = { ...next, assets: [...assets, ...add.values()] };
    }
    if (m.drawing && !late) next = { ...next, illustrations: [m.drawing] };
    if (m.recordings) next = { ...next, traceSets: m.recordings };
    if (m.layout) next = { ...next, layouts: [m.layout] };
    this.show({
      project: next,
      ...(m.layout ? { layout: m.layout } : {}),
      ...(m.look ? { look: m.look } : {}),
      ...(m.internet ? { internet: m.internet } : {}),
      canUndo: m.canUndo,
      canRedo: m.canRedo,
    });
  }

  private show(news: Partial<DrawingView>): void {
    this.view = { ...this.view, ...news };
    for (const tell of this.heard) tell();
  }
  private say(m: ToProject): void {
    this.line.send(m);
  }
}
