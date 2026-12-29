/**
 * Project-level UI state shared by the menu bar, ribbon, navigator and sheet tabs:
 * the welcome window and the New panel window, File ▸ New / Open / Save / Close actions with a
 * "Save changes?" guard, and Ctrl+N / Ctrl+O / Ctrl+S shortcuts.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Modal } from '../components/UI';
import {
  forgetProjectHandle,
  pickFileToOpen,
  pickSpreadsheetFile,
  projectDisplayName,
  saveProject as saveProjectToDisk,
  setReplaceGuard,
} from './projectFile';
import {
  buildProjectTree,
  findSelectionContext,
  type FigureNode,
  type PanelNode,
  type ProjectTree,
  type SheetKind,
} from './projectTree';
import { pictureSize, unusedPictures } from './fluorescence';
import { latestChangesKeptAtStart } from './backupStore';
import { projectIsOpen, shouldShowWelcomeAtStartup } from './projectStart';
import { findRecentProject, type RecentProblem } from './recentProjects';
import { useStudio } from './workspaceStore';
import { requestFigurePicture, type FigurePictureKind } from './figurePicture';

/**
 * 'startup' and 'project' are the welcome window (no project is open, or File ▸ New Project…);
 * 'panel' is the window that asks what a new panel holds.
 */
export type WelcomeMode = 'startup' | 'project' | 'panel';
export type WelcomeTab = 'create' | 'samples';

export interface WelcomeState {
  mode: WelcomeMode;
  /** Target figure when mode === 'panel' (null = new figure). */
  layoutId: string | null;
  /** 'samples' opens the welcome window on its list of examples. */
  tab: WelcomeTab;
  /** True when the user already answered "Save changes?" before this dialog opened. */
  guarded?: boolean;
}

type GuardChoice = 'save' | 'discard' | 'cancel';

export interface ProjectUiValue {
  tree: ProjectTree;
  /** Figure / panel that the current selection belongs to. */
  currentFigure: FigureNode | undefined;
  currentPanel: PanelNode | undefined;
  projectTitle: string;

  welcome: WelcomeState | null;
  openWelcome: (mode: WelcomeMode, layoutId?: string | null, tab?: WelcomeTab, guarded?: boolean) => void;
  closeWelcome: () => void;

  newProject: () => void;
  openProject: (skipGuard?: boolean) => void;
  /**
   * Open one of the recent projects (`listRecentProjects`) by its id, after offering to save
   * unsaved changes. Resolves to null once the file was found, and to the reason when it cannot
   * be opened (moved, deleted, no permission); it never rejects.
   */
  openRecentProject: (id: string, skipGuard?: boolean) => Promise<RecentProblem | null>;
  /** File ▸ Import Excel…: pick a workbook and open the rule-based Excel import dialog. */
  importExcel: () => void;
  /** Resolves to true when the project as it is on screen is in its file. */
  saveProject: (saveAs?: boolean) => Promise<boolean>;
  closeProject: () => void;
  openSample: (fixtureId: string, skipGuard?: boolean) => void;
  newFigure: () => void;
  newPanel: (layoutId?: string | null) => void;
  /** Pick an image (blot, gel, micrograph) or diagram file and place it in a figure. '__new__' makes a new figure. */
  addPicture: (layoutId?: string | null, kind?: FigurePictureKind) => void;
  /** Run `action` after offering to save unsaved changes. */
  guardUnsaved: (action: () => void) => void;
  /** Jump to a linked sheet of the current panel. */
  goToSheet: (sheet: SheetKind) => void;
  activeSheet: SheetKind;

  navigatorHidden: boolean;
  inspectorHidden: boolean;
  toggleNavigator: () => void;
  toggleInspector: () => void;
}

const ProjectUiContext = createContext<ProjectUiValue | null>(null);

export function ProjectUiProvider({
  children,
  disableStartupWelcome,
}: {
  children: ReactNode;
  disableStartupWelcome?: boolean;
}) {
  const s = useStudio();
  const [welcome, setWelcome] = useState<WelcomeState | null>(null);
  const [guard, setGuard] = useState<{ resolve: (c: GuardChoice) => void } | null>(null);
  const [navigatorHidden, setNavigatorHidden] = useState(false);
  const [inspectorHidden, setInspectorHidden] = useState(false);
  const sRef = useRef(s);
  sRef.current = s;

  const tree = useMemo(() => buildProjectTree(s.workspace), [s.workspace]);

  const { figure: currentFigure, panel: currentPanel } = useMemo(
    () => findSelectionContext(tree, s.section, s.activeId, s.panelContext),
    [tree, s.section, s.activeId, s.panelContext],
  );

  const projectTitle = projectDisplayName(s.projectFileName, s.workspace);

  // At start-up the welcome window shows only when no project is open. The last project comes
  // back with the first render (it is read from storage as the store is made), so what is open
  // is known here.
  useEffect(() => {
    if (disableStartupWelcome || typeof window === 'undefined') return;
    const cur = sRef.current;
    const show = shouldShowWelcomeAtStartup({
      hasOpenProject: projectIsOpen(cur.workspace, cur.projectFileName),
      search: window.location.search,
      hash: window.location.hash,
      webdriver: typeof navigator !== 'undefined' && Boolean(navigator.webdriver),
      latestChangesKept: latestChangesKeptAtStart(),
    });
    if (show) setWelcome({ mode: 'startup', layoutId: null, tab: 'create' });
  }, [disableStartupWelcome]);

  // A project file double-clicked in Explorer shows itself, not the welcome window over it.
  useEffect(() => {
    if (s.outsideOpens > 0) setWelcome(null);
  }, [s.outsideOpens]);

  // Reflect project name + unsaved marker in the window title like a desktop app.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = `${s.isDirty ? '• ' : ''}${projectTitle} — Panelwise`;
  }, [projectTitle, s.isDirty]);

  const openWelcome = useCallback(
    (mode: WelcomeMode, layoutId: string | null = null, tab: WelcomeTab = 'create', guarded = false) => {
      setWelcome({ mode, layoutId, tab, guarded });
    },
    [],
  );
  const closeWelcome = useCallback(() => setWelcome(null), []);

  const saving = useRef<Promise<unknown> | null>(null);
  const toldUnused = useRef(new Set<string>());
  const saveOnce = useCallback(async (saveAs: boolean): Promise<boolean> => {
    const cur = sRef.current;
    const ws = cur.workspace;
    try {
      const out = await saveProjectToDisk(ws, { saveAs, currentFileName: cur.projectFileName });
      if (!out.fileName) return false;
      // Another project opened while this one was being written: the file is this project's, and
      // the open project keeps its own name and its own unsaved changes.
      if (!out.replaced) sRef.current.markProjectSaved(out.fileName, ws);
      // Said once per project: pictures left over from deleted panels, when they weigh something.
      const unused = unusedPictures(ws);
      const tell = unused.bytes > 2e6 && !toldUnused.current.has(ws.id);
      if (tell) toldUnused.current.add(ws.id);
      const extra = tell ? `. ${unused.ids.size} unused picture${unused.ids.size === 1 ? '' : 's'} (${pictureSize(unused.bytes)}) can be removed in Project info` : '';
      sRef.current.notify(`${out.downloaded ? 'Downloaded' : 'Saved'} "${out.fileName}"${extra}`);
      // Saved, unless the project was edited (or another one opened) while the file was being written.
      return !out.replaced && sRef.current.workspace === ws;
    } catch (err) {
      sRef.current.notify(`Save failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }, []);
  /** One save at a time: a second one waits for the first, then saves the project as it is then. */
  const saveProject = useCallback(
    async (saveAs = false) => {
      while (saving.current) {
        await saving.current;
        await new Promise((done) => setTimeout(done));
      }
      const run = saveOnce(saveAs);
      saving.current = run;
      const saved = await run;
      saving.current = null;
      return saved;
    },
    [saveOnce],
  );

  const guardUnsaved = useCallback(
    (action: () => void) => {
      if (!sRef.current.isDirty) {
        action();
        return;
      }
      setGuard({
        resolve: (choice) => {
          setGuard(null);
          if (choice === 'cancel') return;
          if (choice === 'discard') {
            action();
            return;
          }
          // The save's own answer decides: the window has not redrawn yet, so its "unsaved"
          // mark still shows the state from before the save.
          void saveProject(false).then((saved) => {
            if (saved) action();
          });
        },
      });
    },
    [saveProject],
  );

  // A file dropped on the window or opened from Explorer takes the project's place as well:
  // the store asks through this before it lets one.
  useEffect(() => {
    setReplaceGuard(guardUnsaved);
    return () => setReplaceGuard(null);
  }, [guardUnsaved]);

  const newProject = useCallback(() => {
    guardUnsaved(() => setWelcome({ mode: 'project', layoutId: null, tab: 'create', guarded: true }));
  }, [guardUnsaved]);

  const openProject = useCallback((skipGuard = false) => {
    const run = skipGuard ? (fn: () => void) => fn() : guardUnsaved;
    run(() => {
      void (async () => {
        const picked = await pickFileToOpen();
        if (!picked) return;
        // Save writes to the picked file only once it is the project on screen.
        await sRef.current.openProjectFile(picked.file, { origin: picked.origin });
        setWelcome(null);
      })().catch((err) => sRef.current.notify(`Could not open the file: ${err instanceof Error ? err.message : String(err)}`));
    });
  }, [guardUnsaved]);

  const openRecentProject = useCallback(
    async (id: string, skipGuard = false): Promise<RecentProblem | null> => {
      // The file is looked for first: there is nothing to save or give up for a file that is gone.
      const found = await findRecentProject(id);
      if (!found.ok) return found.problem;
      const run = skipGuard ? (fn: () => void) => fn() : guardUnsaved;
      run(() => {
        void (async () => {
          // Read now, not before the question: saving may have written to this very file.
          await sRef.current.openProjectFile(await found.read(), { origin: found.origin });
          setWelcome(null);
        })().catch((err) => sRef.current.notify(`Could not open the file: ${err instanceof Error ? err.message : String(err)}`));
      });
      return null;
    },
    [guardUnsaved],
  );

  const importExcel = useCallback(() => {
    void (async () => {
      const file = await pickSpreadsheetFile();
      if (!file) return;
      setWelcome(null);
      await sRef.current.openExcelImport(file);
    })().catch((err) => sRef.current.notify(`Could not open the file: ${err instanceof Error ? err.message : String(err)}`));
  }, []);

  // Closing leaves no project open: an empty one on screen, and the welcome window over it.
  const closeProject = useCallback(() => {
    guardUnsaved(() => {
      const cur = sRef.current;
      if (projectIsOpen(cur.workspace, cur.projectFileName)) cur.closeProject();
      setWelcome({ mode: 'startup', layoutId: null, tab: 'create', guarded: true });
    });
  }, [guardUnsaved]);

  const openSample = useCallback(
    (fixtureId: string, skipGuard = false) => {
      const run = skipGuard ? (fn: () => void) => fn() : guardUnsaved;
      run(() => {
        forgetProjectHandle();
        sRef.current.loadFixture(fixtureId);
        setWelcome(null);
      });
    },
    [guardUnsaved],
  );

  const newFigure = useCallback(() => {
    sRef.current.addFigure();
  }, []);

  const newPanel = useCallback(
    (layoutId?: string | null) => {
      const target =
        layoutId !== undefined
          ? layoutId
          : (currentFigure?.layout.id ?? sRef.current.workspace.layouts[0]?.id ?? null);
      setWelcome({ mode: 'panel', layoutId: target, tab: 'create' });
    },
    [currentFigure],
  );

  const addPicture = useCallback(
    (layoutId?: string | null, kind: FigurePictureKind = 'picture') => {
      const cur = sRef.current;
      const target =
        layoutId === '__new__'
          ? cur.addFigure()
          : ((layoutId ? cur.workspace.layouts.find((l) => l.id === layoutId) : undefined) ??
            currentFigure?.layout ??
            cur.workspace.layouts[0] ??
            cur.addFigure());
      cur.setSelection('layouts', target.id);
      requestFigurePicture(target.id, kind);
    },
    [currentFigure],
  );

  const activeSheet: SheetKind =
    s.section === 'tables'
      ? 'data'
      : s.section === 'graphs'
        ? 'graph'
        : s.section === 'layouts'
          ? 'figure'
          : 'results';

  const goToSheet = useCallback(
    (sheet: SheetKind) => {
      const cur = sRef.current;
      const ws = cur.workspace;
      const panel = currentPanel;
      if (sheet === 'data') {
        const id = panel?.table?.id ?? cur.activeTable?.id ?? cur.splitTable?.id ?? ws.tables[0]?.id;
        if (id) cur.setSelection('tables', id);
        else setWelcome({ mode: 'panel', layoutId: currentFigure?.layout.id ?? ws.layouts[0]?.id ?? null, tab: 'create' });
        return;
      }
      if (sheet === 'results') {
        const an = panel?.analyses[0];
        const tr = panel?.transforms[0];
        if (an) cur.setSelection('analyses', an.id);
        else if (tr) cur.setSelection('transforms', tr.id);
        else if (!panel && (cur.activeAnalysis ?? ws.analyses[0])) {
          cur.setSelection('analyses', (cur.activeAnalysis ?? ws.analyses[0]).id);
        } else {
          if (panel?.table) cur.setSelection('tables', panel.table.id);
          cur.setActiveModal('analyze');
        }
        return;
      }
      if (sheet === 'graph') {
        const id = panel?.plot?.id ?? cur.activePlot?.id ?? ws.plots[0]?.id;
        if (id) cur.setSelection('graphs', id);
        else if (panel?.table ?? ws.tables[0]) cur.addPlot((panel?.table ?? ws.tables[0]).id);
        return;
      }
      const figId = currentFigure?.layout.id ?? ws.layouts[0]?.id;
      if (figId) cur.setSelection('layouts', figId);
      else cur.addFigure();
    },
    [currentPanel, currentFigure],
  );

  const toggleNavigator = useCallback(() => setNavigatorHidden((v) => !v), []);
  const toggleInspector = useCallback(() => setInspectorHidden((v) => !v), []);

  // File shortcuts: Ctrl/⌘+N, O, S, Shift+S.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.altKey && !mod && !e.shiftKey && e.key >= '1' && e.key <= '4') {
        e.preventDefault();
        goToSheet((['data', 'results', 'graph', 'figure'] as const)[Number(e.key) - 1]);
        return;
      }
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 's') {
        e.preventDefault();
        void saveProject(e.shiftKey);
      } else if (key === 'o' && !e.shiftKey) {
        e.preventDefault();
        openProject();
      } else if (key === 'n' && !e.shiftKey) {
        e.preventDefault();
        newProject();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [saveProject, openProject, newProject, goToSheet]);

  const value = useMemo<ProjectUiValue>(
    () => ({
      tree,
      currentFigure,
      currentPanel,
      projectTitle,
      welcome,
      openWelcome,
      closeWelcome,
      newProject,
      openProject,
      openRecentProject,
      importExcel,
      saveProject,
      closeProject,
      openSample,
      newFigure,
      newPanel,
      addPicture,
      guardUnsaved,
      goToSheet,
      activeSheet,
      navigatorHidden,
      inspectorHidden,
      toggleNavigator,
      toggleInspector,
    }),
    [
      tree,
      currentFigure,
      currentPanel,
      projectTitle,
      welcome,
      openWelcome,
      closeWelcome,
      newProject,
      openProject,
      openRecentProject,
      importExcel,
      saveProject,
      closeProject,
      openSample,
      newFigure,
      newPanel,
      addPicture,
      guardUnsaved,
      goToSheet,
      activeSheet,
      navigatorHidden,
      inspectorHidden,
      toggleNavigator,
      toggleInspector,
    ],
  );

  return (
    <ProjectUiContext.Provider value={value}>
      {children}
      {guard && (
        <Modal
          id="save-changes-dialog"
          title="Save changes?"
          close={() => guard.resolve('cancel')}
          footer={
            <>
              <button type="button" className="sc-btn" onClick={() => guard.resolve('cancel')}>
                Cancel
              </button>
              <button
                type="button"
                className="sc-btn"
                data-testid="save-changes-discard"
                onClick={() => guard.resolve('discard')}
              >
                Don&rsquo;t Save
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-primary"
                data-testid="save-changes-save"
                autoFocus
                onClick={() => guard.resolve('save')}
              >
                Save
              </button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: 13, color: 'var(--text)' }}>
            Do you want to save the changes you made to <strong>{projectTitle}</strong>?
          </p>
          <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--mute)' }}>
            If you don&rsquo;t save, you can still get them back with Edit ▸ Undo.
          </p>
        </Modal>
      )}
    </ProjectUiContext.Provider>
  );
}

export function useProjectUi(): ProjectUiValue {
  const ctx = useContext(ProjectUiContext);
  if (!ctx) throw new Error('useProjectUi must be used inside ProjectUiProvider');
  return ctx;
}
