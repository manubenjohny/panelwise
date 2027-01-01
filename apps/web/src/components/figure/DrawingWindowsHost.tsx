/**
 * Keeps the windows of drawings in step with the project, whatever the window of the project shows: a graph, a
 * table or another figure. Draws nothing.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { findIllustration } from '@sigcurve/stat-core';
import { isDesktopRuntime } from '../../store/desktopBridge';
import { heldParts, passOnHeldParts, takeHeldParts } from '../../store/drawingClipboard';
import { DrawingHost, type DrawingWindows, type ProjectDesk } from '../../store/drawingHost';
import { figureOfDrawing, openDrawingLine, type DrawingLine } from '../../store/drawingLink';
import { programWindows, projectWindowName, setDrawingHost } from '../../store/drawingWindows';
import { panelGrownForDrawing } from '../../store/illustrationPage';
import { fetchOnlineText, setBrowserOnline, useBrowserOnline } from '../../store/onlineFetch';
import { closePictureEditor } from '../../store/pictureEditor';
import { useProjectUi } from '../../store/projectUi';
import { useStudio } from '../../store/workspaceStore';

interface DrawingWindowsHostProps {
  /** A line and windows to work with in place of the real ones (for tests). */
  line?: DrawingLine;
  windows?: DrawingWindows;
}

export function DrawingWindowsHost({ line: givenLine, windows: givenWindows }: DrawingWindowsHostProps) {
  const s = useStudio();
  const ui = useProjectUi();
  const browserOnline = useBrowserOnline();
  const now = useRef({ s, ui, browserOnline });
  now.current = { s, ui, browserOnline };
  const [host, setHost] = useState<DrawingHost | null>(null);

  useEffect(() => {
    const project = projectWindowName();
    const line = givenLine ?? openDrawingLine(project);
    if (!line) return;
    const at = () => now.current.s;
    const desk: ProjectDesk = {
      workspace: () => at().steps().now,
      steps: () => at().steps(),
      look: () => ({ theme: at().theme, look: at().look, font: at().fontPreset }),
      internet: () => {
        const desktop = isDesktopRuntime();
        return { desktop, on: desktop ? !at().strictOffline : now.current.browserOnline };
      },
      // the answer to the window goes out with the change already made
      commit: (fn, summary, figureId) => flushSync(() => at().commitWorkspace(fn, { action: 'edit_layout', targetId: figureId, summary })),
      undo: () => flushSync(() => at().undo()),
      redo: () => flushSync(() => at().redo()),
      save: (as) => now.current.ui.saveProject(as),
      hasFile: () => !!at().projectFileName?.trim(),
      turnOnInternet: () => (isDesktopRuntime() ? void at().toggleStrictOffline(false) : setBrowserOnline(true)),
      fetchFile: (request) => fetchOnlineText(request, desk.internet().on),
      showFigure: (figureId, panelId) => {
        closePictureEditor();
        at().setSelection('layouts', figureId);
        at().setSelectedElement({ kind: 'panel', id: panelId });
      },
      held: heldParts,
      hold: takeHeldParts,
      closed: (drawingId, panelId) => {
        // As when the page is left in this window: a page the user made larger than its panel gets a panel that holds it.
        const ws = at().steps().now;
        const drawing = findIllustration(ws, drawingId);
        const figure = drawing ? figureOfDrawing(ws, drawingId, panelId) : null;
        if (!drawing || !figure) return;
        const page = { widthMm: drawing.widthMm, heightMm: drawing.heightMm };
        if (panelGrownForDrawing(figure.layout, figure.panelId, page) !== figure.layout) at().updateLayout(figure.layout.id, (l) => panelGrownForDrawing(l, figure.panelId, page), 'Fitted the panel to its drawing');
      },
    };
    let made: DrawingHost | null = null;
    const opened = givenWindows ?? programWindows(project, (w) => made?.askToFinish(w), (w) => made?.windowGone(w));
    made = new DrawingHost(line, desk, opened);
    const unpass = passOnHeldParts((held) => made?.tellHeld(held));
    const leave = () => made?.leave();
    window.addEventListener('pagehide', leave);
    setDrawingHost(made);
    setHost(made);
    return () => {
      window.removeEventListener('pagehide', leave);
      unpass();
      setDrawingHost(null);
      setHost(null);
      made?.end();
      if ('stop' in opened) (opened as { stop: () => void }).stop();
      if (!givenLine) line.close();
    };
  }, [givenLine, givenWindows]);

  // After every change of the project, of the look and of the internet switch.
  useLayoutEffect(() => {
    host?.projectChanged();
  }, [host, s.workspace, s.theme, s.look, s.fontPreset, s.strictOffline, browserOnline]);

  return null;
}
