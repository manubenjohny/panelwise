/**
 * A drawing in a window of its own: the drawing page and nothing else. The project stays with the window that
 * opened it; closing this one closes the drawing page only.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { findIllustration } from '@sigcurve/stat-core';
import { passOnHeldParts, takeHeldParts } from '../../store/drawingClipboard';
import { DrawingGuest, type DrawingView } from '../../store/drawingGuest';
import { openDrawingLine, type DrawingAddress, type DrawingLine } from '../../store/drawingLink';
import { keepDrawingWindowSize } from '../../store/drawingWindows';
import { OnlineWayContext, type OnlineWay } from '../../store/onlineFetch';
import { getInitialFontPreset, getInitialLook, getInitialTheme } from '../../store/workspaceStore';
import { TextScriptBar } from '../TextScriptBar';
import { ToastProvider, ToastViewport, useToast } from '../ToastStack';
import { IllustrationPage } from './IllustrationPage';

/** Stores what is being typed in a field: a field stores its text when it is left. */
function finishTyping(): void {
  const el = document.activeElement as (HTMLElement & { tagName: string }) | null;
  if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) el.blur();
}

const NOTHING: DrawingView = { phase: 'joining', project: null, layout: null, drawingId: '', look: null, internet: { desktop: false, on: false }, canUndo: false, canRedo: false, asked: { n: 0 } };
const nothing = (): DrawingView => NOTHING;
const noNews = () => () => {};

/** How often an answer is asked for, and after how many times the wait is explained. */
const ASK_MS = 1000;
const LONG_WAIT = 8;

export function DrawingWindow({ address, line }: { address: DrawingAddress; line?: DrawingLine }) {
  return (
    <ToastProvider renderStack={false}>
      <DrawingWindowPage address={address} line={line} />
    </ToastProvider>
  );
}

function DrawingWindowPage({ address, line: given }: { address: DrawingAddress; line?: DrawingLine }) {
  const toast = useToast();
  const push = useRef(toast.push);
  push.current = toast.push;
  const notify = useCallback((text: string) => void push.current(text), []);
  const [guest, setGuest] = useState<DrawingGuest | null>(null);
  const [noLine, setNoLine] = useState(false);
  const view = useSyncExternalStore(guest?.subscribe ?? noNews, guest?.read ?? nothing, guest?.read ?? nothing);

  useEffect(() => {
    const line = given ?? openDrawingLine(address.project);
    if (!line) {
      setNoLine(true);
      return;
    }
    const key = `panelwise.drawing.of.${address.window}`;
    const made = new DrawingGuest(address.window, line, {
      notify,
      hold: takeHeldParts,
      finishTyping,
      remember: (id) => {
        try {
          globalThis.sessionStorage?.setItem(key, id);
        } catch {
          // loaded again, this window then does not find its drawing
        }
      },
      recall: () => {
        try {
          return globalThis.sessionStorage?.getItem(key) ?? undefined;
        } catch {
          return undefined;
        }
      },
    });
    setGuest(made);
    const unpass = passOnHeldParts(made.held);
    const closing = () => {
      finishTyping();
      made.bye();
    };
    window.addEventListener('pagehide', closing);
    return () => {
      window.removeEventListener('pagehide', closing);
      unpass();
      made.end();
      setGuest(null);
      if (!given) line.close();
    };
  }, [address.project, address.window, given, notify]);

  // no answer yet: asked again, and told after a while
  const waiting = guest !== null && (view.phase === 'joining' || view.phase === 'away');
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    setAsked(0);
    if (!waiting || !guest) return;
    const again = setInterval(() => {
      guest.hello();
      setAsked((n) => n + 1);
    }, ASK_MS);
    return () => clearInterval(again);
  }, [waiting, guest]);

  // the keys of the program that matter here, and what a browser would do with a dropped file
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== 's' && k !== 'p') return;
      e.preventDefault();
      if (k === 's' && !e.repeat) guest?.save(e.shiftKey);
    };
    const drop = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
    };
    window.addEventListener('keydown', key);
    window.addEventListener('dragover', drop);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('dragover', drop);
      window.removeEventListener('drop', drop);
    };
  }, [guest]);

  // the next drawing opens in a window of this size; a window over the whole screen is not taken as a size
  useEffect(() => {
    let timer = 0;
    const resized = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (window.outerWidth >= window.screen.availWidth && window.outerHeight >= window.screen.availHeight) return;
        keepDrawingWindowSize(window.innerWidth, window.innerHeight);
      }, 500);
    };
    window.addEventListener('resize', resized);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', resized);
    };
  }, []);

  const look = useMemo(() => view.look ?? { theme: getInitialTheme(), look: getInitialLook(), font: getInitialFontPreset() }, [view.look]);
  useEffect(() => {
    document.documentElement.setAttribute('data-font-preset', look.font);
    document.documentElement.style.background = look.theme === 'dark' ? '#0c0c0e' : '#f4f4f2';
  }, [look.font, look.theme]);
  const name = view.project ? findIllustration(view.project, view.drawingId)?.name : undefined;
  useEffect(() => {
    document.title = `${name ? `${name} — ` : ''}Schematic — Panelwise`;
  }, [name]);

  const way = useMemo((): OnlineWay | null => (guest ? { ...view.internet, turnOn: guest.turnOnInternet, fetchFile: guest.fetchFile } : null), [guest, view.internet]);

  const message =
    noLine ? 'This browser cannot keep two windows of Panelwise in step. Close this window and open the drawing from its figure.'
    : view.phase === 'gone' ? 'This drawing is no longer in the project that is open in Panelwise. You can close this window.'
    : view.phase === 'away' ? 'The Panelwise window with the project is closed or is being loaded again. This drawing waits for it; what you drew is in the project.'
    : view.phase === 'joining' ? (asked >= LONG_WAIT ? 'The Panelwise window with the project does not answer. Is it still open?' : 'Opening the drawing…')
    : null;

  return (
    <div className="app drawing-window" data-theme={look.theme} data-look={look.look} data-testid="drawing-window">
      {view.project && view.layout && guest && view.phase !== 'gone' && (
        <OnlineWayContext.Provider value={way}>
          <IllustrationPage
            key={view.asked.n}
            ownWindow
            workspace={view.project}
            layout={view.layout}
            illustrationId={view.drawingId}
            onCommit={guest.commit}
            onUndo={guest.undo}
            onRedo={guest.redo}
            canUndo={view.canUndo}
            canRedo={view.canRedo}
            onBack={guest.figure}
            notify={notify}
            stateId={view.asked.stateId}
          />
        </OnlineWayContext.Provider>
      )}
      {message && (
        <div className="ilp-window-note" role="status" data-testid="drawing-window-note">
          <div>
            <p>{message}</p>
            {view.phase !== 'joining' || asked >= LONG_WAIT || noLine ? (
              <button type="button" className="sc-btn" data-testid="drawing-window-close" onClick={() => window.close()}>
                Close this window
              </button>
            ) : null}
          </div>
        </div>
      )}
      <ToastViewport />
      <TextScriptBar />
    </div>
  );
}
