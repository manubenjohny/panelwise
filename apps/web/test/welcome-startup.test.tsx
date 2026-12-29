/**
 * The welcome window: when it shows, and the empty project behind it.
 *
 * 1. The start-up decision, the "is a project open?" check and the empty project, as plain
 *    functions.
 * 2. The real `StudioProvider` and `ProjectUiProvider` (mounted with react-dom/client on a stand-in
 *    container, as no DOM library is installed), started with what a browser would hold from the
 *    last session, and driven through File ▸ New Project… and File ▸ Close Project.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { safeDeserializeWorkspace, serializeWorkspace } from '@sigcurve/stat-data';
import { buildStudioFixture } from '../src/store/fixtures';
import {
  buildEmptyProject,
  projectIsOpen,
  shouldShowWelcomeAtStartup,
  UNTITLED_PROJECT,
  type StartupWelcomeInput,
} from '../src/store/projectStart';
import { ProjectUiProvider, useProjectUi, type ProjectUiValue } from '../src/store/projectUi';
import { StudioProvider, useStudio, type StudioContextValue } from '../src/store/workspaceStore';

const WS_KEY = 'sigcurve:workspace:v1';
const FILE_KEY = 'sigcurve:project-file-name:v1';

const stored = (ws: SigCurveWorkspace) => serializeWorkspace(ws, { stripComputedSnapshot: true, pretty: false });

// ---------------------------------------------------------------------------------------------
// 1. Plain functions
// ---------------------------------------------------------------------------------------------

describe('the start-up decision', () => {
  const nothingOpen: StartupWelcomeInput = { hasOpenProject: false, search: '', hash: '', webdriver: false };

  it('shows the window when no project is open', () => {
    expect(shouldShowWelcomeAtStartup(nothingOpen)).toBe(true);
  });

  it('shows nothing over a project that came back from the last session', () => {
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, hasOpenProject: true })).toBe(false);
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, hasOpenProject: true, search: '?welcome=1' })).toBe(false);
  });

  it('shows nothing when the address asks for an example, a graph, a figure, an embedded view or a handoff', () => {
    for (const search of ['?fixture=dose-response-4pl', '?plot=plot-1', '?layout=layout-1', '?embed=notion', '?handoff=z1.abc']) {
      expect(shouldShowWelcomeAtStartup({ ...nothingOpen, search }), search).toBe(false);
    }
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, hash: '#handoff=z1.abc' })).toBe(false);
    // Other options of the address do not matter.
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, search: '?theme=dark&look=plain' })).toBe(true);
  });

  it('stays away in an automated browser, unless the address asks for it', () => {
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, webdriver: true })).toBe(false);
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, webdriver: true, search: '?welcome=1' })).toBe(true);
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, webdriver: true, search: '?welcome=1&fixture=roc-diagnostic' })).toBe(false);
  });

  it('leaves the page clear when the newest changes of the last session wait in Earlier versions', () => {
    expect(shouldShowWelcomeAtStartup({ ...nothingOpen, latestChangesKept: true })).toBe(false);
  });
});

describe('is a project open?', () => {
  it('an empty project with no file is not', () => {
    expect(projectIsOpen(buildEmptyProject(), null)).toBe(false);
    expect(projectIsOpen(buildEmptyProject('Channel gating figures'), '')).toBe(false);
    expect(projectIsOpen(createEmptyWorkspace(), null)).toBe(false);
  });

  it('a project with a file is, even when it holds nothing yet', () => {
    expect(projectIsOpen(buildEmptyProject(), 'gating.panelwise')).toBe(true);
  });

  it('anything in it makes it one: a table, a graph, an analysis, a panel, a picture', () => {
    const example = buildStudioFixture('dose-response-4pl');
    const empty = buildEmptyProject();
    expect(projectIsOpen(example, null)).toBe(true);
    expect(projectIsOpen({ ...empty, tables: example.tables.slice(0, 1) }, null)).toBe(true);
    expect(projectIsOpen({ ...empty, plots: example.plots.slice(0, 1) }, null)).toBe(true);
    expect(projectIsOpen({ ...empty, analyses: example.analyses.slice(0, 1) }, null)).toBe(true);
    // A panel with no graph in it (a text box, a drawing, a picture).
    const panel = { id: 'panel-1', plotId: '', xMm: 4, yMm: 4, widthMm: 40, heightMm: 10 };
    expect(projectIsOpen({ ...empty, layouts: [{ ...empty.layouts[0]!, panels: [panel] }] }, null)).toBe(true);
    const picture = { id: 'asset-1', name: 'gel.png', mimeType: 'image/png', data: '' };
    expect(projectIsOpen({ ...empty, assets: [picture] }, null)).toBe(true);
  });
});

describe('the empty project', () => {
  it('has one figure with no panel, and no data table, graph or analysis', () => {
    const ws = buildEmptyProject('  Channel gating figures  ', 'abc');
    expect(ws.name).toBe('Channel gating figures');
    expect(ws.id).toBe('ws-abc');
    expect(ws.layouts.map((l) => [l.id, l.name, l.panels.length])).toEqual([['layout-abc', 'Figure 1', 0]]);
    expect([ws.tables, ws.plots, ws.analyses, ws.transforms].map((list) => list.length)).toEqual([0, 0, 0, 0]);
    expect(buildEmptyProject().name).toBe(UNTITLED_PROJECT);
    expect(buildEmptyProject('   ').name).toBe(UNTITLED_PROJECT);
  });

  it('is a valid project file: it saves and opens again as it was', () => {
    const ws = buildEmptyProject('Channel gating figures', 'abc');
    const again = safeDeserializeWorkspace(stored(ws));
    expect(again.success).toBe(true);
    if (again.success) {
      expect(again.data.name).toBe('Channel gating figures');
      expect(again.data.layouts).toHaveLength(1);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The real providers
// ---------------------------------------------------------------------------------------------

interface Browser {
  title: () => string;
  container: Element;
}

/** The least of a browser the providers and React DOM touch when nothing but `null` is rendered. */
function installBrowserStandIn(storage: Record<string, string> = {}, search = ''): Browser {
  const noop = () => {};
  const fakeDocument: Record<string, unknown> = {
    nodeType: 9,
    addEventListener: noop,
    removeEventListener: noop,
    activeElement: null,
    body: null,
    title: '',
    documentElement: { setAttribute: noop, style: {} },
  };
  let timerId = 0;
  const fakeWindow: Record<string, unknown> = {
    document: fakeDocument,
    HTMLIFrameElement: class {},
    addEventListener: noop,
    removeEventListener: noop,
    // Toast and autosave timers never fire: nothing here depends on wall-clock time.
    setTimeout: () => ++timerId,
    clearTimeout: noop,
    location: { search, hash: '', hostname: 'panelwise.test', pathname: '/', href: `http://panelwise.test/${search}` },
    history: { replaceState: noop },
    innerWidth: 1440,
    innerHeight: 900,
    event: undefined,
  };
  fakeDocument.defaultView = fakeWindow;
  const store = new Map<string, string>(Object.entries(storage));
  const local = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  fakeWindow.localStorage = local;
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDocument);
  vi.stubGlobal('localStorage', local);
  // A browser a person started: not an automated one.
  vi.stubGlobal('navigator', { webdriver: false, userAgent: 'stand-in', platform: 'stand-in' });
  vi.stubGlobal('BroadcastChannel', undefined);
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = {
    nodeType: 1,
    tagName: 'DIV',
    nodeName: 'DIV',
    namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: fakeDocument,
    addEventListener: noop,
    removeEventListener: noop,
    firstChild: null,
    lastChild: null,
    childNodes: [],
    textContent: '',
  } as unknown as Element;
  return { title: () => String(fakeDocument.title), container };
}

interface Started {
  readonly studio: StudioContextValue;
  readonly ui: ProjectUiValue;
  title: () => string;
  root: Root;
}

let started: Started | null = null;

/** Start Panelwise as a browser would, with `storage` left over from the last session. */
async function start(storage: Record<string, string> = {}, search = ''): Promise<Started> {
  const browser = installBrowserStandIn(storage, search);
  let studio: StudioContextValue | null = null;
  let ui: ProjectUiValue | null = null;
  function Probe(): ReactNode {
    studio = useStudio();
    ui = useProjectUi();
    return null;
  }
  const root = createRoot(browser.container);
  await act(async () => {
    root.render(createElement(StudioProvider, { children: createElement(ProjectUiProvider, { children: createElement(Probe) }) }));
  });
  started = {
    get studio() {
      if (!studio) throw new Error('the store did not render');
      return studio;
    },
    get ui() {
      if (!ui) throw new Error('the project UI did not render');
      return ui;
    },
    title: browser.title,
    root,
  };
  return started;
}

/** One user action; what it starts (state updates, the calculation's reply) is flushed before it returns. */
const user = (fn: () => void) =>
  act(async () => {
    fn();
    await new Promise<void>((resolve) => setImmediate(resolve));
  });

const counts = (ws: SigCurveWorkspace) => ({
  tables: ws.tables.length,
  graphs: ws.plots.length,
  analyses: ws.analyses.length,
  figures: ws.layouts.length,
  panels: ws.layouts.reduce((n, l) => n + l.panels.length, 0),
});

const EMPTY = { tables: 0, graphs: 0, analyses: 0, figures: 1, panels: 0 };

describe('start-up', () => {
  afterEach(async () => {
    if (started) {
      const m = started;
      started = null;
      await act(async () => m.root.unmount());
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('a first run shows the welcome window over an empty project', async () => {
    const app = await start();
    expect(counts(app.studio.workspace)).toEqual(EMPTY);
    expect(app.studio.workspace.name).toBe(UNTITLED_PROJECT);
    expect(app.studio.projectFileName).toBeNull();
    expect(app.studio.isDirty).toBe(false);
    // The figure page is what is behind the window.
    expect(app.studio.section).toBe('layouts');
    expect(app.studio.activeLayout?.id).toBe(app.studio.workspace.layouts[0]!.id);
    expect(app.ui.welcome).toMatchObject({ mode: 'startup', tab: 'create' });
    expect(app.title()).toBe('Untitled project — Panelwise');
  });

  it('the project of the last session comes back with no window over it', async () => {
    const last = buildStudioFixture('dose-response-4pl');
    const app = await start({ [WS_KEY]: stored(last), [FILE_KEY]: 'Dose response.panelwise' });
    expect(app.studio.workspace.name).toBe(last.name);
    expect(counts(app.studio.workspace)).toEqual(counts(last));
    expect(app.studio.projectFileName).toBe('Dose response.panelwise');
    expect(app.ui.welcome).toBeNull();
  });

  it('a project that was never saved to a file comes back as well', async () => {
    const last = buildStudioFixture('nested-superplot');
    const app = await start({ [WS_KEY]: stored(last), [FILE_KEY]: '' });
    expect(app.studio.workspace.name).toBe(last.name);
    expect(app.studio.projectFileName).toBeNull();
    expect(app.ui.welcome).toBeNull();
  });

  it('an empty project left from the last session keeps its name, and the window shows', async () => {
    const app = await start({ [WS_KEY]: stored(buildEmptyProject('Channel gating figures', 'abc')), [FILE_KEY]: '' });
    expect(app.studio.workspace.name).toBe('Channel gating figures');
    expect(counts(app.studio.workspace)).toEqual(EMPTY);
    expect(app.ui.welcome).toMatchObject({ mode: 'startup' });
  });

  it('an empty project that has a file is an open project: no window', async () => {
    const app = await start({ [WS_KEY]: stored(buildEmptyProject('Channel gating figures', 'abc')), [FILE_KEY]: 'gating.panelwise' });
    expect(app.studio.workspace.name).toBe('Channel gating figures');
    expect(app.studio.projectFileName).toBe('gating.panelwise');
    expect(app.ui.welcome).toBeNull();
  });

  it('a saved project that cannot be read leaves an empty project, says so, and takes no file name', async () => {
    const app = await start({ [WS_KEY]: '{"not":"a project"', [FILE_KEY]: 'Dose response.panelwise' });
    expect(counts(app.studio.workspace)).toEqual(EMPTY);
    expect(app.studio.projectFileName).toBeNull();
    expect(app.studio.startupNotice).toContain('could not be read');
    expect(app.ui.welcome).toMatchObject({ mode: 'startup' });
  });

  it('an example asked for in the address opens with no window', async () => {
    const app = await start({}, '?fixture=roc-diagnostic');
    expect(app.studio.workspace.name).toBe(buildStudioFixture('roc-diagnostic').name);
    expect(app.ui.welcome).toBeNull();
  });
});

describe('File ▸ New Project… and File ▸ Close Project', () => {
  afterEach(async () => {
    if (started) {
      const m = started;
      started = null;
      await act(async () => m.root.unmount());
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const startOnExample = () => start({ [WS_KEY]: stored(buildStudioFixture('dose-response-4pl')), [FILE_KEY]: 'Dose response.panelwise' });

  it('New Project… opens the window; Create makes an empty project with one figure, on its figure page', async () => {
    const app = await startOnExample();
    await user(() => app.ui.newProject());
    expect(app.ui.welcome).toMatchObject({ mode: 'project', guarded: true });
    // Nothing changes until the project is created.
    expect(app.studio.workspace.tables.length).toBeGreaterThan(0);

    await user(() => {
      app.studio.newProject({ projectName: '  Channel gating figures ' });
      app.ui.closeWelcome();
    });
    const ws = app.studio.workspace;
    expect(ws.name).toBe('Channel gating figures');
    expect(counts(ws)).toEqual(EMPTY);
    expect(app.studio.section).toBe('layouts');
    expect(app.studio.activeId).toBe(ws.layouts[0]!.id);
    expect(app.studio.activeLayout?.name).toBe('Figure 1');
    expect(app.studio.activeTable).toBeUndefined();
    expect(app.studio.activePlot).toBeUndefined();
    expect(app.studio.panelContext).toBeNull();
    // A new project is not the old one's file, and has nothing unsaved.
    expect(app.studio.projectFileName).toBeNull();
    expect(app.studio.isDirty).toBe(false);
    expect(app.ui.welcome).toBeNull();
    expect(app.title()).toBe('Channel gating figures — Panelwise');
    // The project list has the one figure and nothing under it.
    expect(app.ui.tree.figures.map((f) => [f.layout.name, f.panels.length])).toEqual([['Figure 1', 0]]);
    expect(app.ui.currentFigure?.layout.id).toBe(ws.layouts[0]!.id);
    expect(app.ui.activeSheet).toBe('figure');
  });

  it('a new project without a name is "Untitled project"', async () => {
    const app = await start();
    await user(() => app.studio.newProject());
    expect(app.studio.workspace.name).toBe(UNTITLED_PROJECT);
    await user(() => app.studio.newProject({ projectName: '   ' }));
    expect(app.studio.workspace.name).toBe(UNTITLED_PROJECT);
    expect(counts(app.studio.workspace)).toEqual(EMPTY);
  });

  it('a new project with a kind of table still starts with that table, its graph and panel A', async () => {
    const app = await start();
    await user(() => app.studio.newProject({ kind: 'column', tableName: 'Amplitudes', projectName: 'Channel gating figures' }));
    const ws = app.studio.workspace;
    expect(counts(ws)).toEqual({ tables: 1, graphs: 1, analyses: 0, figures: 1, panels: 1 });
    expect(ws.tables[0]!.name).toBe('Amplitudes');
    expect(app.studio.section).toBe('tables');
    expect(app.studio.activeTable?.id).toBe(ws.tables[0]!.id);
    expect(app.studio.panelContext).toEqual({ layoutId: ws.layouts[0]!.id, panelId: ws.layouts[0]!.panels[0]!.id });
    expect(app.studio.isDirty).toBe(false);
  });

  it('the first panel of an empty project goes into its figure', async () => {
    const app = await start();
    await user(() => app.studio.newProject({ projectName: 'Channel gating figures' }));
    const figureId = app.studio.workspace.layouts[0]!.id;
    await user(() => app.studio.addPanel(figureId, { kind: 'xy', tableName: 'Activation' }));
    const ws = app.studio.workspace;
    expect(counts(ws)).toEqual({ tables: 1, graphs: 1, analyses: 0, figures: 1, panels: 1 });
    expect(ws.layouts[0]!.id).toBe(figureId);
    expect(app.studio.activeTable?.name).toBe('Activation');
    expect(app.studio.isDirty).toBe(true);
  });

  it('Close Project leaves no project open and shows the window; Undo brings the project back', async () => {
    const app = await startOnExample();
    const open = app.studio.workspace;
    await user(() => app.ui.closeProject());
    expect(counts(app.studio.workspace)).toEqual(EMPTY);
    expect(app.studio.workspace.name).toBe(UNTITLED_PROJECT);
    expect(app.studio.projectFileName).toBeNull();
    expect(app.studio.isDirty).toBe(false);
    expect(app.studio.section).toBe('layouts');
    expect(app.ui.welcome).toMatchObject({ mode: 'startup', guarded: true });
    expect(app.title()).toBe('Untitled project — Panelwise');

    await user(() => app.ui.closeWelcome());
    await user(() => app.studio.undo());
    expect(app.studio.workspace.name).toBe(open.name);
    expect(counts(app.studio.workspace)).toEqual(counts(open));
  });

  it('Close Project with nothing open keeps the empty project as it is', async () => {
    const app = await start({ [WS_KEY]: stored(buildEmptyProject('Channel gating figures', 'abc')), [FILE_KEY]: '' });
    await user(() => app.ui.closeWelcome());
    const before = app.studio.workspace;
    await user(() => app.ui.closeProject());
    expect(app.studio.workspace).toBe(before);
    expect(app.ui.welcome).toMatchObject({ mode: 'startup' });
  });

  it('File ▸ Open Example… opens the window on its list of examples; an example closes it', async () => {
    const app = await start();
    await user(() => app.ui.closeWelcome());
    await user(() => app.ui.openWelcome('startup', null, 'samples', true));
    expect(app.ui.welcome).toMatchObject({ mode: 'startup', tab: 'samples' });
    await user(() => app.ui.openSample('roc-diagnostic', true));
    expect(app.ui.welcome).toBeNull();
    expect(app.studio.workspace.name).toBe(buildStudioFixture('roc-diagnostic').name);
  });
});
