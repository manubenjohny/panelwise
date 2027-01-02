/**
 * The windows of drawings: opened by the desktop app or by the browser, and the one place the program asks for
 * one. Where no window can be opened (a browser that blocks it, the Notion page) the drawing page opens in the
 * window of the project instead.
 */
import { invokeDesktop, isDesktopRuntime } from './desktopBridge';
import { drawingSearch } from './drawingLink';
import type { DrawingHost, DrawingWindows } from './drawingHost';
import { onPhone } from './phone';

// ---- the size of the window, as the user left it ------------------------------------------------------------

const SIZE_KEY = 'panelwise.drawing.window';
const USUAL = { width: 1280, height: 860 };
const SMALLEST = { width: 900, height: 600 };

/** The size the window of a drawing had last, in CSS pixels. */
export function drawingWindowSize(): { width: number; height: number } {
  try {
    const [width, height] = (globalThis.localStorage?.getItem(SIZE_KEY) ?? '').split('x').map(Number);
    if (width && height && width >= SMALLEST.width && height >= SMALLEST.height && width < 20_000 && height < 20_000) return { width: Math.round(width), height: Math.round(height) };
  } catch {
    // the usual size then
  }
  return USUAL;
}
export function keepDrawingWindowSize(width: number, height: number): void {
  try {
    globalThis.localStorage?.setItem(SIZE_KEY, `${Math.round(width)}x${Math.round(height)}`);
  } catch {
    // not remembered then
  }
}

// ---- the name of this window for the windows of its drawings -------------------------------------------------

const NAME_KEY = 'panelwise.drawing.project';
/** Kept while this window is open, so that its drawings find it again after the page was loaded again. */
export function projectWindowName(): string {
  const made = `p${Math.random().toString(36).slice(2, 12)}`;
  try {
    const kept = globalThis.sessionStorage?.getItem(NAME_KEY);
    if (kept) return kept;
    globalThis.sessionStorage?.setItem(NAME_KEY, made);
  } catch {
    // a new name each time then
  }
  return made;
}

// ---- opening ---------------------------------------------------------------------------------------------------

/** Windows of the browser. `gone` is called when one was closed. */
export function browserWindows(project: string, gone: (window: string) => void): DrawingWindows & { stop: () => void } {
  const open = new Map<string, Window>();
  let watch: number | undefined;
  const look = () => {
    for (const [name, w] of open) {
      if (!w.closed) continue;
      open.delete(name);
      gone(name);
    }
    if (!open.size && watch !== undefined) {
      window.clearInterval(watch);
      watch = undefined;
    }
  };
  return {
    open: (name) => {
      // a phone shows one page at a time and puts the others to sleep: the drawing opens over its figure there
      if (onPhone()) return false;
      const { width, height } = drawingWindowSize();
      let w: Window | null = null;
      try {
        w = window.open(`${window.location.pathname}${drawingSearch({ window: name, project })}`, `panelwise-${name}`, `popup,width=${width},height=${height}`);
      } catch {
        // blocked
      }
      if (!w) return false;
      open.set(name, w);
      watch ??= window.setInterval(look, 1000);
      return true;
    },
    front: (name) => {
      // after this page was loaded again the window is found by its name
      let w = open.get(name) ?? null;
      try {
        w ??= window.open('', `panelwise-${name}`);
      } catch {
        // it stays where it is
      }
      if (w) open.set(name, w);
      w?.focus();
    },
    close: (name) => {
      open.get(name)?.close();
      open.delete(name);
    },
    frontProject: () => window.focus(),
    stop: () => window.clearInterval(watch),
  };
}

/** Windows of the desktop app. `closing` is called when the user closes one, `gone` when it is closed. */
export function desktopWindows(project: string, closing: (window: string) => void, gone: (window: string) => void): DrawingWindows & { stop: () => void } {
  let stopped = false;
  let unlisten: (() => void) | undefined;
  void window
    .__TAURI__!.event?.listen<{ window: string; closed: boolean }>('panelwise:drawing-window', ({ payload }) => (payload.closed ? gone : closing)(payload.window))
    .then((stop) => {
      if (stopped) stop();
      else unlisten = stop;
    });
  const tell = (command: string, args: Record<string, unknown> = {}) => void invokeDesktop(command, args).catch(() => {});
  return {
    open: async (name) => {
      await invokeDesktop('drawing_window_open', { name, project, ...drawingWindowSize() });
      return true;
    },
    front: (name) => tell('drawing_window_front', { name }),
    close: (name) => tell('drawing_window_close', { name }),
    frontProject: () => tell('main_window_front'),
    stop: () => {
      stopped = true;
      unlisten?.();
    },
  };
}

export function programWindows(project: string, closing: (window: string) => void, gone: (window: string) => void): DrawingWindows & { stop: () => void } {
  return isDesktopRuntime() ? desktopWindows(project, closing, gone) : browserWindows(project, gone);
}

// ---- the one host of this window -----------------------------------------------------------------------------

let host: DrawingHost | null = null;
export function setDrawingHost(next: DrawingHost | null): void {
  host = next;
}
/** Opens a drawing in a window of its own, or brings its window to the front. Without one, `here` is called. */
export function openDrawingWindow(place: { drawingId: string; panelId: string; stateId?: string }, here: () => void): void {
  if (host) host.open(place, here);
  else here();
}
/** Whether this window of the program opens drawings in windows of their own. */
export const drawingHasWindows = (): boolean => host !== null;
export const drawingWindowIsOpen = (drawingId: string): boolean => host?.isOpen(drawingId) ?? false;
