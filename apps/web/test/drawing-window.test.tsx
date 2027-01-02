/**
 * A drawing in a window of its own: the two sides that keep the windows in step, each on its own with a line
 * between them that copies what it carries as a browser does, and then both as the program uses them.
 */
import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  changeIllustration,
  copyParts,
  createDefaultLayoutSpec,
  createEmptyWorkspace,
  createTraceSet,
  defaultPart,
  designedProtocol,
  findIllustration,
  recordingProtocol,
  withContentAssets,
  contentAsset,
  type Illustration,
  type PartTool,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { DrawingWindow } from '../src/components/figure/DrawingWindow';
import { DrawingWindowsHost } from '../src/components/figure/DrawingWindowsHost';
import { FigureComposer } from '../src/components/FigureComposer';
import { takeHeldParts, heldParts, type HeldParts } from '../src/store/drawingClipboard';
import { DrawingGuest } from '../src/store/drawingGuest';
import { ANSWER_MS, DrawingHost, type DrawingWindows, type ProjectDesk } from '../src/store/drawingHost';
import { drawingAddress, drawingSearch, onlyDrawingDiffers, projectForDrawing, recordingsForDrawing, withDrawing, type DrawingLine, type DrawingMessage } from '../src/store/drawingLink';
import { MM_TO_PX } from '../src/store/illustrationPage';
import { illustrationPanelSize } from '../src/store/moleculePanel';
import type { OnlineFile } from '../src/store/onlineFetch';
import { ProjectUiProvider } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';
import { installStandInPage, type StandInPage } from './stand-in-page';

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

const ID = 'ill';
function project(page = { widthMm: 80, heightMm: 60 }): SigCurveWorkspace {
  const layout = createDefaultLayoutSpec({ id: 'L', name: 'Figure 1', journalPreset: 'nature-2col', widthMm: 174, heightMm: 120 });
  layout.panels = [];
  const ws = addIllustration({ ...createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), layouts: [layout] }, { id: ID, name: 'Drawing', ...page });
  const size = illustrationPanelSize(layout, page);
  return { ...ws, layouts: [{ ...layout, panels: [{ id: 'pan', plotId: '', xMm: 10, yMm: 10, ...size, content: { kind: 'illustration', illustrationId: ID } }] }] };
}
const put = (ws: SigCurveWorkspace, tool: PartTool, at: [number, number] = [40, 30]): SigCurveWorkspace => addDrawnPart(ws, ID, defaultPart(tool, at)).workspace;
const drawn = (ws: SigCurveWorkspace | null): Illustration => findIllustration(ws!, ID)!;
const names = (ws: SigCurveWorkspace | null): string[] => drawn(ws).parts.map((p) => p.name);

// ---- a line and a project to work with -----------------------------------------------------------------------

/** A line that carries copies, one after another, when `run` is called. */
function makeLine(): { end: () => DrawingLine; run: () => void; sent: DrawingMessage[]; hold: boolean } {
  const ends: Array<{ heard: Set<(m: DrawingMessage) => void> }> = [];
  const queue: Array<{ from: object; message: DrawingMessage }> = [];
  const wire = {
    sent: [] as DrawingMessage[],
    hold: false,
    end: (): DrawingLine => {
      const me = { heard: new Set<(m: DrawingMessage) => void>() };
      ends.push(me);
      return {
        send: (message) => {
          const copy = structuredClone(message);
          wire.sent.push(copy);
          queue.push({ from: me, message: copy });
        },
        listen: (heard) => {
          me.heard.add(heard);
          return () => me.heard.delete(heard);
        },
        close: () => void ends.splice(ends.indexOf(me), 1),
      };
    },
    run: () => {
      for (let n = 0; queue.length && n < 1000; n++) {
        const { from, message } = queue.shift()!;
        for (const e of ends) if (e !== from) for (const heard of [...e.heard]) heard(structuredClone(message));
      }
    },
  };
  return wire;
}

/** A project with its steps, as the program keeps them. */
function makeDesk(start: SigCurveWorkspace) {
  const state = { ws: start, past: [] as SigCurveWorkspace[], future: [] as SigCurveWorkspace[], summaries: [] as string[], undos: 0, redos: 0, saves: [] as boolean[], shown: [] as string[], closed: [] as string[], held: null as HeldParts | null, online: false, theme: 'light' };
  let changed = () => {};
  const desk: ProjectDesk = {
    workspace: () => state.ws,
    steps: () => ({ past: state.past, future: state.future }),
    look: () => ({ theme: state.theme, look: 'colour', font: 'native' }),
    internet: () => ({ desktop: true, on: state.online }),
    commit: (fn, summary) => change(fn, summary),
    undo: () => {
      const before = state.past.at(-1);
      if (!before) return;
      state.undos++;
      state.future = [state.ws, ...state.future];
      state.past = state.past.slice(0, -1);
      state.ws = before;
      changed();
    },
    redo: () => {
      const after = state.future[0];
      if (!after) return;
      state.redos++;
      state.past = [...state.past, state.ws];
      state.future = state.future.slice(1);
      state.ws = after;
      changed();
    },
    hasFile: () => true,
    save: async (as) => {
      state.saves.push(as);
      return true;
    },
    turnOnInternet: () => {
      state.online = true;
      changed();
    },
    fetchFile: async (request) => {
      if (!state.online) throw new Error('Internet access is off');
      return { request, text: 'ATOM', fetchedOn: '2026-01-01' } satisfies OnlineFile;
    },
    showFigure: (figure, panel) => void state.shown.push(`${figure}/${panel}`),
    held: () => state.held,
    hold: (h) => void (state.held = h),
    closed: (drawing, panel) => void state.closed.push(`${drawing}/${panel}`),
  };
  function change(fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string): void {
    const next = fn(state.ws);
    if (next === state.ws) return;
    state.past = [...state.past, state.ws];
    state.future = [];
    state.ws = { ...next, updatedAt: `step ${state.summaries.length}` };
    state.summaries.push(summary);
    changed();
  }
  return { state, desk, change, onChange: (fn: () => void) => void (changed = fn) };
}

function makeWindows(answer: () => boolean | Promise<boolean> = () => true) {
  const did: string[] = [];
  const windows: DrawingWindows = {
    open: (w) => {
      did.push(`open ${w}`);
      return answer();
    },
    front: (w) => void did.push(`front ${w}`),
    close: (w) => void did.push(`close ${w}`),
    frontProject: () => void did.push('front project'),
  };
  return { did, windows };
}

function makeGuest(line: DrawingLine, name = 'w1') {
  const notes: string[] = [];
  const held: Array<HeldParts | null> = [];
  const kept = { id: undefined as string | undefined, typing: () => {} };
  const guest = new DrawingGuest(name, line, { notify: (t) => void notes.push(t), hold: (h) => void held.push(h), finishTyping: () => kept.typing(), remember: (id) => void (kept.id = id), recall: () => kept.id });
  return { guest, notes, held, kept, ws: () => guest.read().project };
}

/** A project and the window of its drawing, in step. */
function opened(start = project()) {
  const wire = makeLine();
  const p = makeDesk(start);
  const w = makeWindows();
  let n = 0;
  const host = new DrawingHost(wire.end(), p.desk, w.windows, () => `w${++n}`);
  p.onChange(() => host.projectChanged());
  const refused = vi.fn();
  host.open({ drawingId: ID, panelId: 'pan' }, refused);
  const g = makeGuest(wire.end());
  wire.run();
  return { wire, ...p, ...w, host, refused, ...g };
}

describe('a drawing in its own window: what it is given', () => {
  it('has an address of its own, and every other address is the program', () => {
    expect(drawingSearch({ window: 'w1a', project: 'p2b' })).toBe('?drawing=w1a&project=p2b');
    expect(drawingAddress('?drawing=w1a&project=p2b')).toEqual({ window: 'w1a', project: 'p2b' });
    for (const other of ['', '?theme=dark', '?drawing=w1a', '?project=p2b', '?drawing=a%20b&project=p', '?drawing=../x&project=p']) expect(drawingAddress(other)).toBeNull();
  });

  it('gets the drawing with what it uses, and nothing of the data or the other panels', () => {
    const own = contentAsset('file', 'mine.svg', 'image/svg+xml', new TextEncoder().encode('<svg/>'));
    const other = contentAsset('file', 'other.svg', 'image/svg+xml', new TextEncoder().encode('<svg id="o"/>'));
    let ws = withContentAssets(put(project(), 'rect'), [own, other]);
    // a drawing that names one of the two files
    ws = { ...ws, illustrations: [{ ...drawn(ws), note: own.id } as Illustration] };
    ws = { ...ws, layouts: [{ ...ws.layouts[0], fontFamily: 'Georgia', panels: [...ws.layouts[0].panels, { id: 'other', plotId: 'x', xMm: 0, yMm: 0, widthMm: 40, heightMm: 30 }] }] };
    const given = projectForDrawing(ws, drawn(ws), ws.layouts[0]);
    expect(given).toMatchObject({ id: 'ws', tables: [], plots: [], analyses: [], provenance: [] });
    expect(given.layouts[0]).toMatchObject({ fontFamily: 'Georgia', panels: [{ id: 'pan' }] });
    expect(given.assets).toEqual([own]);
    expect(given.illustrations).toEqual([drawn(ws)]);
    expect(given.traceSets).toBeUndefined();
  });

  it('gets the protocols of the recordings without their samples', () => {
    const bare = createTraceSet({ id: 'rec', name: 'Cell 3', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Im', unit: 'pA', sweeps: [Array.from({ length: 400 }, (_, i) => i), Array.from({ length: 400 }, () => 1)] }] } as never);
    const set = { ...bare, protocol: designedProtocol(bare, { holding: -80, delay: 50, epochs: [{ id: 'e1', type: 'step', level: -60, levelDelta: 20, duration: 200 }] }, { name: 'Vcmd', unit: 'mV' }) };
    const [given] = recordingsForDrawing({ traceSets: [set, { ...bare, id: 'none' }] });
    expect(recordingsForDrawing({ traceSets: [{ ...bare, id: 'none' }] })).toEqual([]);
    expect(given.channels.every((c) => c.data.length === 0)).toBe(true);
    // a timeline that follows it finds the same steps
    expect(recordingProtocol(given)).toEqual(recordingProtocol(set));
  });
});

describe('a drawing in its own window: in step with the project', () => {
  it('shows the drawing when it is open, and a change there is one step of the project', () => {
    const t = opened(put(project(), 'rect'));
    expect(t.did).toEqual(['open w1']);
    expect(t.guest.read()).toMatchObject({ phase: 'open', drawingId: ID, canUndo: false, canRedo: false, look: { theme: 'light' } });
    expect(names(t.ws())).toEqual(['Rectangle']);
    const before = t.wire.sent.length;
    t.guest.commit((w) => put(w, 'ellipse'), 'Added an ellipse');
    // it is seen at once, before the project has answered
    expect(names(t.ws())).toEqual(['Rectangle', 'Ellipse']);
    expect(names(t.state.ws)).toEqual(['Rectangle']);
    t.wire.run();
    expect(names(t.state.ws)).toEqual(['Rectangle', 'Ellipse']);
    expect(t.state.summaries).toEqual(['Added an ellipse']);
    expect(t.guest.read().canUndo).toBe(true);
    // the drawing is not sent back to the window it came from
    const answers = t.wire.sent.slice(before).filter((m) => m.to === 'drawing');
    expect(answers).toEqual([{ to: 'drawing', window: 'w1', kind: 'update', ack: 1, canUndo: true, canRedo: false }]);
  });

  it('brings the files of a change into the project, and takes out those nothing uses', () => {
    const t = opened();
    const file = contentAsset('file', 'art.svg', 'image/svg+xml', new TextEncoder().encode('<svg/>'));
    const naming = (w: SigCurveWorkspace, note: string | undefined): SigCurveWorkspace => ({ ...w, illustrations: [{ ...drawn(w), note } as Illustration] });
    t.guest.commit((w) => naming(withContentAssets(w, [file]), file.id), 'Added art');
    t.wire.run();
    expect(t.state.ws.assets?.map((a) => a.id)).toEqual([file.id]);
    t.guest.commit((w) => ({ ...naming(w, undefined), assets: [] }), 'Deleted art');
    t.wire.run();
    expect(t.state.ws.assets).toEqual([]);
    // undone, the file is back in both
    t.guest.undo();
    t.wire.run();
    expect(t.state.ws.assets?.map((a) => a.id)).toEqual([file.id]);
    expect(t.ws()!.assets?.map((a) => a.id)).toEqual([file.id]);
    // a file that another drawing uses stays in the project when this drawing lets it go
    t.change((w) => ({ ...w, illustrations: [...w.illustrations!, { ...drawn(w), id: 'second' }] }), 'Another drawing');
    t.guest.commit((w) => ({ ...naming(w, undefined), assets: [] }), 'Deleted art');
    t.wire.run();
    expect(t.state.ws.assets?.map((a) => a.id)).toEqual([file.id]);
  });

  it('shows what is changed in the other window: the drawing, the font of the figure, the look, the recordings', () => {
    const t = opened(put(project(), 'rect'));
    t.change((w) => put(w, 'ion'), 'Added an ion');
    t.wire.run();
    expect(names(t.ws())).toEqual(['Rectangle', 'Ion']);
    t.change((w) => ({ ...w, layouts: w.layouts.map((l) => ({ ...l, fontFamily: 'Georgia' })) }), 'Font');
    t.wire.run();
    expect(t.guest.read().layout!.fontFamily).toBe('Georgia');
    // a font is no change of the drawing: there is one step to undo here, and two in the project
    expect(t.state.past).toHaveLength(2);
    t.state.theme = 'dark';
    t.host.projectChanged();
    t.wire.run();
    expect(t.guest.read().look).toEqual({ theme: 'dark', look: 'colour', font: 'native' });
    // a graph, a table or another panel is nothing it has to hear about
    const before = t.wire.sent.length;
    t.change((w) => ({ ...w, name: 'Paper 2', notes: [], layouts: w.layouts.map((l) => ({ ...l, panels: [...l.panels, { id: 'g', plotId: 'x', xMm: 0, yMm: 0, widthMm: 40, heightMm: 30 }] })) }), 'Added a graph');
    expect(t.wire.sent.length).toBe(before);
  });

  it('does not jump back when an answer does not know the latest change yet', () => {
    const t = opened(put(project(), 'rect'));
    // both change the drawing at the same moment
    t.change((w) => changeIllustration(w, ID, { name: 'From the project' }), 'Renamed');
    t.guest.commit((w) => put(w, 'ellipse'), 'Added an ellipse');
    const seen: string[][] = [];
    t.guest.subscribe(() => seen.push(names(t.ws())));
    t.wire.run();
    expect(seen.every((s) => s.join() === 'Rectangle,Ellipse')).toBe(true);
    // the last one counts, in both windows
    expect(names(t.state.ws)).toEqual(['Rectangle', 'Ellipse']);
    expect(drawn(t.ws())).toEqual(drawn(t.state.ws));
  });

  it('sends nothing when nothing changed', () => {
    const t = opened();
    const before = t.wire.sent.length;
    t.guest.commit((w) => w, 'Nothing');
    expect(t.wire.sent.length).toBe(before);
  });
});

describe('a drawing in its own window: Undo', () => {
  it("is the project's own Undo while the drawing was changed last", () => {
    const t = opened();
    t.guest.commit((w) => put(w, 'rect'), 'Added a rectangle');
    t.guest.commit((w) => put(w, 'ellipse'), 'Added an ellipse');
    t.wire.run();
    t.guest.undo();
    t.wire.run();
    expect(names(t.ws())).toEqual(['Rectangle']);
    expect(names(t.state.ws)).toEqual(['Rectangle']);
    expect([t.state.undos, t.state.past.length, t.state.future.length]).toEqual([1, 1, 1]);
    expect(t.guest.read()).toMatchObject({ canUndo: true, canRedo: true });
    t.guest.redo();
    t.wire.run();
    expect(names(t.ws())).toEqual(['Rectangle', 'Ellipse']);
    expect(t.state.redos).toBe(1);
    expect(t.notes).toEqual(['Undid last change', 'Redid change']);
  });

  it('takes back the drawing and leaves a graph that was changed since as it is', () => {
    const t = opened();
    t.guest.commit((w) => put(w, 'rect'), 'Added a rectangle');
    t.guest.commit((w) => put(w, 'ellipse'), 'Added an ellipse');
    t.wire.run();
    t.change((w) => ({ ...w, notes: [{ id: 'n', title: 'Blue now' }] as never }), 'Changed a graph');
    t.wire.run();
    for (const left of [['Rectangle'], []]) {
      t.guest.undo();
      t.wire.run();
      expect(names(t.ws())).toEqual(left);
      expect(names(t.state.ws)).toEqual(left);
      expect(t.state.ws.notes).toHaveLength(1);
    }
    expect(t.state.undos).toBe(0);
    expect(t.state.summaries.slice(-2)).toEqual(['Undid a change of the drawing Drawing', 'Undid a change of the drawing Drawing']);
    expect(t.guest.read()).toMatchObject({ canUndo: false, canRedo: true });
    // nothing is left to undo: asked again, the window only hears that it was done
    t.guest.undo();
    t.wire.run();
    expect(names(t.state.ws)).toEqual([]);
    for (const back of [['Rectangle'], ['Rectangle', 'Ellipse']]) {
      t.guest.redo();
      t.wire.run();
      expect(names(t.ws())).toEqual(back);
      expect(t.state.ws.notes).toHaveLength(1);
    }
    expect(t.guest.read()).toMatchObject({ canUndo: true, canRedo: false });
    // a new change ends what can be redone
    t.guest.undo();
    t.guest.commit((w) => put(w, 'ion'), 'Added an ion');
    t.wire.run();
    expect(t.guest.read().canRedo).toBe(false);
  });

  it('follows Undo and Redo of the other window', () => {
    const t = opened();
    t.guest.commit((w) => put(w, 'rect'), 'Added a rectangle');
    t.wire.run();
    t.desk.undo();
    t.wire.run();
    expect(names(t.ws())).toEqual([]);
    expect(t.guest.read()).toMatchObject({ canUndo: false, canRedo: true });
    t.guest.redo();
    t.wire.run();
    expect(names(t.state.ws)).toEqual(['Rectangle']);
    expect(t.state.future).toHaveLength(0);
  });

  it('knows the steps from before the window was opened, and does not go back past the making of the drawing', () => {
    const wire = makeLine();
    const empty = { ...project(), illustrations: undefined } as SigCurveWorkspace;
    const p = makeDesk(empty);
    p.change(() => project(), 'Added drawing');
    p.change((w) => put(w, 'rect'), 'Added a rectangle');
    p.change((w) => ({ ...w, notes: [] }), 'A note');
    const host = new DrawingHost(wire.end(), p.desk, makeWindows().windows, () => 'w1');
    p.onChange(() => host.projectChanged());
    host.open({ drawingId: ID, panelId: 'pan' }, () => {});
    const g = makeGuest(wire.end());
    wire.run();
    expect(g.guest.read().canUndo).toBe(true);
    g.guest.undo();
    wire.run();
    expect(names(p.state.ws)).toEqual([]);
    expect(g.guest.read()).toMatchObject({ phase: 'open', canUndo: false });
  });

  it('tells two versions that differ in one drawing from those that differ in more', () => {
    const a = put(project(), 'rect');
    const b = put(a, 'ellipse');
    expect(onlyDrawingDiffers(a, { ...b, updatedAt: 'later' }, ID)).toBe(true);
    expect(onlyDrawingDiffers(a, { ...b, notes: [] }, ID)).toBe(false);
    expect(onlyDrawingDiffers(a, { ...b, illustrations: [...b.illustrations!, { ...drawn(b), id: 'two' }] }, ID)).toBe(false);
    expect(withDrawing(a, { ...drawn(b), id: 'not there' }, { add: [], gone: [] })).toBe(a);
  });
});

describe('a drawing in its own window: opening and closing', () => {
  afterEach(() => vi.useRealTimers());

  it('brings the window to the front when the drawing is opened again, in the state of the other panel', () => {
    const t = opened();
    t.host.open({ drawingId: ID, panelId: 'pan' }, t.refused);
    expect(t.did).toEqual(['open w1', 'front w1']);
    t.host.open({ drawingId: ID, panelId: 'pan2', stateId: 's2' }, t.refused);
    t.wire.run();
    expect(t.did).toEqual(['open w1', 'front w1', 'front w1']);
    expect(t.guest.read().asked).toEqual({ stateId: 's2', n: 2 });
    expect(t.refused).not.toHaveBeenCalled();
    expect(t.host.isOpen(ID)).toBe(true);
  });

  it('says when no window can be opened, or when it does not answer', async () => {
    vi.useFakeTimers();
    for (const answer of [() => false, () => Promise.resolve(false), () => Promise.reject(new Error('no'))]) {
      const w = makeWindows(answer);
      const host = new DrawingHost(makeLine().end(), makeDesk(project()).desk, w.windows, () => 'w1');
      const refused = vi.fn();
      host.open({ drawingId: ID, panelId: 'pan' }, refused);
      await vi.advanceTimersByTimeAsync(1);
      expect(refused).toHaveBeenCalledTimes(1);
      expect(host.isOpen(ID)).toBe(false);
    }
    const w = makeWindows();
    const host = new DrawingHost(makeLine().end(), makeDesk(project()).desk, w.windows, () => 'w1');
    const refused = vi.fn();
    host.open({ drawingId: ID, panelId: 'pan' }, refused);
    await vi.advanceTimersByTimeAsync(ANSWER_MS - 1);
    expect(refused).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(refused).toHaveBeenCalledTimes(1);
    expect(w.did).toEqual(['open w1', 'close w1']);
    // a drawing that is not in the project
    const none = vi.fn();
    host.open({ drawingId: 'nope', panelId: 'pan' }, none);
    expect(none).toHaveBeenCalledTimes(1);
  });

  it('stores what is being typed before the window closes, and the project stays as it is', () => {
    const t = opened();
    t.kept.typing = () => t.guest.commit((w) => changeIllustration(w, ID, { name: 'Typed last' }), 'Renamed the drawing');
    t.host.askToFinish('w1');
    t.wire.run();
    expect(drawn(t.state.ws).name).toBe('Typed last');
    expect(t.state.closed).toEqual(['ill/pan']);
    expect(t.did).toEqual(['open w1', 'close w1']);
    expect(t.host.isOpen(ID)).toBe(false);
    // the drawing can be opened again
    t.host.open({ drawingId: ID, panelId: 'pan' }, t.refused);
    expect(t.did.at(-1)).toBe('open w2');
  });

  it('closes the window when the drawing goes or another project is opened', () => {
    for (const next of [(w: SigCurveWorkspace) => ({ ...w, illustrations: [], layouts: w.layouts.map((l) => ({ ...l, panels: [] })) }), (w: SigCurveWorkspace) => ({ ...w, id: 'another' })]) {
      const t = opened();
      t.change(next, 'Away');
      t.wire.run();
      expect(t.did).toEqual(['open w1', 'close w1']);
      expect(t.guest.read().phase).toBe('gone');
      expect(t.state.closed).toEqual([]);
      // what is still done there goes nowhere
      t.guest.commit((w) => put(w, 'rect'), 'Late');
      t.wire.run();
      expect(t.state.summaries).toEqual(['Away']);
    }
  });

  it('finds the project again after the page of the project, or its own, was loaded again', () => {
    const t = opened(put(project(), 'rect'));
    t.host.leave();
    t.host.end();
    t.wire.run();
    expect(t.guest.read().phase).toBe('away');
    // nothing can be changed until the project is back
    t.guest.commit((w) => put(w, 'ellipse'), 'Away');
    expect(names(t.ws())).toEqual(['Rectangle']);
    const again = new DrawingHost(t.wire.end(), t.desk, t.windows, () => 'w9');
    t.onChange(() => again.projectChanged());
    t.wire.run();
    expect(t.guest.read().phase).toBe('open');
    expect(again.isOpen(ID)).toBe(true);
    t.guest.commit((w) => put(w, 'ellipse'), 'Added an ellipse');
    t.wire.run();
    expect(names(t.state.ws)).toEqual(['Rectangle', 'Ellipse']);
    // now the window itself is loaded again: it says goodbye, and its new page asks for the drawing it showed
    t.guest.bye();
    t.guest.end();
    t.wire.run();
    expect(again.isOpen(ID)).toBe(false);
    const line = t.wire.end();
    const fresh = new DrawingGuest('w1', line, { notify: () => {}, hold: () => {}, finishTyping: () => {}, remember: () => {}, recall: () => ID });
    t.wire.run();
    expect(names(fresh.read().project)).toEqual(['Rectangle', 'Ellipse']);
    expect(t.did).toEqual(['open w1']);
  });

  it('tells a window whose drawing is not known here', () => {
    const wire = makeLine();
    new DrawingHost(wire.end(), makeDesk(project()).desk, makeWindows().windows);
    const g = makeGuest(wire.end(), 'from-yesterday');
    wire.run();
    expect(g.guest.read().phase).toBe('gone');
  });

  it('asks more than once while there is no answer, and takes one', () => {
    const wire = makeLine();
    const p = makeDesk(project());
    const host = new DrawingHost(wire.end(), p.desk, makeWindows().windows, () => 'w1');
    p.onChange(() => host.projectChanged());
    host.open({ drawingId: ID, panelId: 'pan' }, () => {});
    const g = makeGuest(wire.end());
    g.guest.hello();
    g.guest.hello();
    wire.run();
    g.guest.commit((w) => put(w, 'rect'), 'Added a rectangle');
    wire.run();
    p.change((w) => put(w, 'ion'), 'Added an ion');
    wire.run();
    expect(names(g.ws())).toEqual(['Rectangle', 'Ion']);
  });
});

describe('a drawing in its own window: what goes through the project', () => {
  it('saves, shows the figure and goes online by way of the window of the project', async () => {
    const t = opened();
    t.guest.save(false);
    t.wire.run();
    // saved to its file without a question: the drawing stays in front
    expect(t.did).toEqual(['open w1']);
    t.guest.save(true);
    t.wire.run();
    // "Save as" asks where: the window of the project comes to the front with its question
    expect(t.did).toEqual(['open w1', 'front project']);
    t.guest.figure();
    t.wire.run();
    await Promise.resolve();
    t.wire.run();
    expect(t.state.saves).toEqual([false, true]);
    expect(t.notes).toEqual(['Saved the project', 'Saved the project']);
    expect(t.state.shown).toEqual(['L/pan']);
    expect(t.did).toEqual(['open w1', 'front project', 'front project']);

    const request = { source: 'pdb', url: 'https://files.rcsb.org/download/0XXX.cif' } as never;
    const first = t.guest.fetchFile(request);
    t.wire.run();
    await new Promise((done) => setTimeout(done));
    t.wire.run();
    await expect(first).rejects.toThrow('Internet access is off');
    expect(t.guest.read().internet).toEqual({ desktop: true, on: false });
    t.guest.turnOnInternet();
    t.wire.run();
    expect(t.guest.read().internet).toEqual({ desktop: true, on: true });
    const second = t.guest.fetchFile(request);
    t.wire.run();
    await new Promise((done) => setTimeout(done));
    t.wire.run();
    await expect(second).resolves.toMatchObject({ text: 'ATOM' });
    const third = t.guest.fetchFile(request);
    t.guest.end();
    await expect(third).rejects.toThrow('The window of the project was closed');
  });

  it('carries copied parts from one window to the others', () => {
    const start = put(project(), 'rect');
    const two: SigCurveWorkspace = { ...start, illustrations: [...start.illustrations!, { ...drawn(start), id: 'two' }], layouts: [{ ...start.layouts[0], panels: [...start.layouts[0].panels, { ...start.layouts[0].panels[0], id: 'pan2', content: { kind: 'illustration', illustrationId: 'two' } }] }] };
    const t = opened(two);
    t.host.open({ drawingId: 'two', panelId: 'pan2' }, t.refused);
    const other = makeGuest(t.wire.end(), 'w2');
    t.wire.run();
    expect(other.held).toEqual([null]);
    const held: HeldParts = { copied: copyParts(two, ID, ['part-1']), cut: false };
    t.guest.held(held);
    t.wire.run();
    expect(t.state.held).toEqual(held);
    expect(other.held).toEqual([null, held]);
    expect(t.held).toEqual([null]);
    // copied in the window of the project: both have it
    t.host.tellHeld({ ...held, cut: true });
    t.wire.run();
    expect([t.held.at(-1)?.cut, other.held.at(-1)?.cut]).toEqual([true, true]);
  });
});

// ---- as the program uses it -----------------------------------------------------------------------------------

describe('a drawing in its own window: in the program', () => {
  let roots: Root[] = [];
  beforeEach(() => takeHeldParts(null));
  afterEach(async () => {
    for (const r of roots) r.unmount();
    roots = [];
    await new Promise((done) => setTimeout(done, 20));
    vi.unstubAllGlobals();
  });

  async function program(start: SigCurveWorkspace): Promise<{ page: StandInPage; s: () => StudioContextValue; wire: ReturnType<typeof makeLine>; did: string[] }> {
    const page = installStandInPage();
    const wire = makeLine();
    const { did, windows } = makeWindows();
    const end = wire.end();
    let studio: StudioContextValue | null = null;
    function Page(): ReactNode {
      studio = useStudio();
      const layout = studio.workspace.layouts[0];
      return layout ? <FigureComposer layout={layout} /> : null;
    }
    const root = createRoot(page.container as never);
    roots.push(root);
    root.render(
      <StudioProvider initialWorkspace={start}>
        <ProjectUiProvider disableStartupWelcome>
          <Page />
          <DrawingWindowsHost line={end} windows={windows} />
        </ProjectUiProvider>
      </StudioProvider>,
    );
    await page.until(() => page.find('figure-composer') && studio, 'the figure page');
    return { page, s: () => studio!, wire, did };
  }

  it('opens New panel ▸ Schematic in a window, with the figure left as it is, and keeps both in step', async () => {
    const begin = project();
    const { page, s, wire, did } = await program({ ...begin, illustrations: undefined, layouts: [{ ...begin.layouts[0], panels: [] }] });
    page.fire('composer-add-panel-btn', 'onClick');
    await page.until(() => page.find('composer-add-schematic'), 'the Schematic entry');
    page.fire('composer-add-schematic', 'onClick');
    await page.until(() => did.length === 1, 'the window');
    expect(page.find('drawing-page')).toBeUndefined();
    expect(page.find('figure-composer')).toBeDefined();
    expect(s().workspace.illustrations).toHaveLength(1);

    const name = did[0]!.slice('open '.length);
    const g = makeGuest(wire.end(), name);
    wire.run();
    expect(g.guest.read().phase).toBe('open');
    const id = g.guest.read().drawingId;
    g.guest.commit((w) => addDrawnPart(w, id, defaultPart('rect', [40, 30])).workspace, 'Added a rectangle');
    wire.run();
    // the project has it when the answer is sent
    expect(s().steps().now.illustrations![0].parts.map((p) => p.name)).toEqual(['Rectangle']);
    expect(g.guest.read().canUndo).toBe(true);
    expect(s().workspace.provenance.at(-1)!.summary).toBe('Added a rectangle');

    // a change in the window of the project between them stays when the drawing is undone
    s().renameWorkspace('Renamed in the other window');
    await page.until(() => s().workspace.name === 'Renamed in the other window', 'the new name');
    g.guest.undo();
    wire.run();
    expect(s().steps().now.illustrations![0].parts).toEqual([]);
    expect(s().steps().now.name).toBe('Renamed in the other window');
    g.guest.redo();
    wire.run();
    expect(s().steps().now.illustrations![0].parts).toHaveLength(1);

    // closed: the figure and the program are as they were, with the drawing in its panel
    g.guest.bye();
    wire.run();
    expect(s().workspace.layouts[0].panels).toHaveLength(1);
    expect(page.find('figure-composer')).toBeDefined();
    expect(s().workspace.layouts[0].panels[0]).toEqual(s().steps().now.layouts[0].panels[0]);
  });

  it('gives a page that was made larger than its panel a panel that holds it when the window closes', async () => {
    const { page, s, wire, did } = await program(project());
    const before = s().workspace.layouts[0].panels[0];
    page.fire('composer-panel-pan', 'onDoubleClick', { clientX: 60, clientY: 60 });
    await page.until(() => did.length === 1, 'the window');
    const g = makeGuest(wire.end(), did[0]!.slice('open '.length));
    wire.run();
    g.guest.commit((w) => changeIllustration(w, ID, { widthMm: 100 }), 'Page 100 mm wide');
    wire.run();
    expect(s().workspace.layouts[0].panels[0].widthMm).toBe(before.widthMm);
    g.guest.bye();
    wire.run();
    await page.until(() => s().workspace.layouts[0].panels[0].widthMm > before.widthMm, 'the larger panel');
    expect(s().workspace.provenance.at(-1)!.summary).toBe('Fitted the panel to its drawing');
  });

  it('shows the drawing page alone in the window, and what is drawn there is sent', async () => {
    const wire = makeLine();
    const p = makeDesk(put(project(), 'rect', [20, 20]));
    const host = new DrawingHost(wire.end(), p.desk, makeWindows().windows, () => 'w1');
    p.onChange(() => host.projectChanged());
    host.open({ drawingId: ID, panelId: 'pan' }, () => {});
    const page = installStandInPage();
    const end = wire.end();
    const root = createRoot(page.container as never);
    roots.push(root);
    root.render(<DrawingWindow address={{ window: 'w1', project: 'p1' }} line={end} />);
    await page.until(() => page.find('drawing-window-note'), 'the note');
    expect(page.text('drawing-window-note')).toContain('Opening the drawing');
    // the window asks for its drawing just after the note is on the page
    await page.until(() => wire.sent.some((m) => m.kind === 'hello'), 'the first question');
    wire.run();
    await page.until(() => page.find('drawing-page'), 'the drawing page');
    expect(page.find('drawing-window-note')).toBeUndefined();
    expect(page.text('drawing-back')).toBe('Go to figure');
    page.fire('drawing-zoom-100', 'onClick');
    await page.until(() => page.text('drawing-zoom-value') === '100%', 'the zoom');
    page.fire('drawing-tool-ellipse', 'onClick');
    await page.until(() => page.find('drawing-tool-ellipse')?.getAttribute('aria-pressed') === 'true', 'the tool');
    const press = { clientX: 50 * MM_TO_PX, clientY: 30 * MM_TO_PX, button: 0, pointerId: 1 };
    page.fire('drawing-canvas', 'onPointerDown', press);
    page.fire('drawing-canvas', 'onPointerUp', press);
    await page.until(() => page.findAll('drawing-selected-').length === 1, 'the ellipse selected');
    wire.run();
    expect(names(p.state.ws)).toEqual(['Rectangle', 'Ellipse']);
    // copied here, it can be pasted in the other windows
    await page.until(() => page.find('drawing-edit-copy')?.hasAttribute('disabled') === false, 'the Copy button');
    page.fire('drawing-edit-copy', 'onClick');
    wire.run();
    expect(p.state.held?.copied.parts.map((x) => x.name)).toEqual(['Ellipse']);
    expect(heldParts()).not.toBeNull();
    // Undo of the window
    await page.until(() => !page.find('drawing-undo')!.hasAttribute('disabled'), 'the Undo button');
    page.fire('drawing-undo', 'onClick');
    wire.run();
    expect(names(p.state.ws)).toEqual(['Rectangle']);
    page.fire('drawing-back', 'onClick');
    wire.run();
    expect(p.state.shown).toEqual(['L/pan']);
    // the project goes: the page waits under a note
    host.leave();
    wire.run();
    await page.until(() => page.find('drawing-window-note'), 'the note');
    expect(page.text('drawing-window-note')).toContain('This drawing waits for it');
    expect(page.find('drawing-page')).toBeDefined();
  });
});
