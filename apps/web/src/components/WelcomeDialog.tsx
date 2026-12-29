/**
 * The welcome window: a small window that shows when no project is open (at start-up, or after
 * File ▸ Close Project) and for File ▸ New Project…. It names a new, empty project and sets the
 * width of its figure, and under that offers a file, an Excel workbook, the examples and the
 * Quick guide. Where the browser can open a file again later, the recent projects follow.
 *
 * The window that asks what a new panel holds is NewPanelDialog; both open from the same state.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { PANELWISE_VERSION } from '@sigcurve/stat-core';
import { STUDIO_FIXTURES, STUDIO_FIXTURE_CATEGORIES } from '../store/fixtures';
import { DEFAULT_FIRST_FIGURE_WIDTH, FIRST_FIGURE_WIDTHS, UNTITLED_PROJECT, type FirstFigureWidth } from '../store/projectStart';
import { useProjectUi, type WelcomeState } from '../store/projectUi';
import {
  clearRecentProjects,
  describeLastUsed,
  forgetRecentProject,
  listRecentProjects,
  shortenFolder,
  noRecentProjects,
  subscribeRecentProjects,
  type RecentProblem,
} from '../store/recentProjects';
import { useStudio } from '../store/workspaceStore';
import { NewPanelDialog } from './NewPanelDialog';
import { AppLogoMark } from './UI';

export function WelcomeDialog({ state }: { state: WelcomeState }) {
  return state.mode === 'panel' ? <NewPanelDialog layoutId={state.layoutId} /> : <StartWindow state={state} />;
}

function StartWindow({ state }: { state: WelcomeState }) {
  const s = useStudio();
  const ui = useProjectUi();
  const guarded = Boolean(state.guarded);
  // File ▸ Open Example… opens straight on the list, with nothing to go back to.
  const examplesOnly = state.tab === 'samples';

  const [view, setView] = useState<'start' | 'examples'>(examplesOnly ? 'examples' : 'start');
  const [projectName, setProjectName] = useState(UNTITLED_PROJECT);
  const [figureWidth, setFigureWidth] = useState<FirstFigureWidth>(DEFAULT_FIRST_FIGURE_WIDTH);
  // Project files opened or saved on this computer lately (none where they cannot be opened again).
  const recents = useSyncExternalStore(subscribeRecentProjects, listRecentProjects, noRecentProjects);
  const [recentProblem, setRecentProblem] = useState<RecentProblem | null>(null);
  const openingRecent = useRef(false);
  const [sampleId, setSampleId] = useState<string>(STUDIO_FIXTURES[0]?.id ?? '');
  const dialogRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // The name is ready to be typed over; in the list of examples the chosen one has the keyboard.
  useEffect(() => {
    if (view === 'start') {
      nameRef.current?.focus();
      nameRef.current?.select();
    } else {
      dialogRef.current?.querySelector<HTMLElement>('.pw-sample.active')?.focus();
    }
  }, [view]);

  const close = () => ui.closeWelcome();

  const createProject = () => {
    const run = () => {
      s.newProject({ projectName, figureWidth });
      ui.closeWelcome();
    };
    if (guarded) run();
    else ui.guardUnsaved(run);
  };

  const openExample = (id: string = sampleId) => {
    if (id) ui.openSample(id, guarded);
  };

  const openRecent = async (id: string) => {
    if (openingRecent.current) return;
    openingRecent.current = true;
    setRecentProblem(null);
    try {
      // A file that is gone, or that the browser will not read, is said here in the window.
      setRecentProblem(await ui.openRecentProject(id, guarded));
    } finally {
      openingRecent.current = false;
    }
  };

  const removeRecent = (id: string) => {
    setRecentProblem(null);
    void forgetRecentProject(id);
    nameRef.current?.focus();
  };

  const clearRecents = () => {
    setRecentProblem(null);
    void clearRecentProjects();
    nameRef.current?.focus();
  };

  const confirm = () => (view === 'examples' ? openExample() : createProject());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Keys typed in another window on top of this one (Save changes?) are that window's.
      const inDialog = e.target instanceof Element ? e.target.closest('[role="dialog"]') : null;
      if (inDialog && inDialog !== dialogRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (
        e.key === 'Enter' &&
        !e.isComposing &&
        !(e.target instanceof HTMLSelectElement) &&
        (!(e.target instanceof HTMLButtonElement) || e.target.getAttribute('role') === 'option')
      ) {
        // In the name box it creates the project; on an example it opens that example. On a
        // button and in the list of widths, Enter is that control's own.
        e.preventDefault();
        confirm();
      } else if (view === 'examples' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        // Up and down the list: the example that takes the keyboard is the chosen one.
        const options = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('.pw-sample') ?? []);
        const next = options[options.findIndex((o) => o.classList.contains('active')) + (e.key === 'ArrowDown' ? 1 : -1)];
        e.preventDefault();
        next?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const title = view === 'examples' ? 'Examples' : state.mode === 'project' ? 'New project' : 'Panelwise';
  const label = view === 'examples' ? 'Examples' : state.mode === 'project' ? 'New project' : 'Welcome to Panelwise';
  const selectedSample = STUDIO_FIXTURES.find((f) => f.id === sampleId);

  const row = (name: string, hint: string, onClick: () => void, testId: string, opensHere = false) => (
    <button type="button" className="pw-start-row" data-testid={testId} onClick={onClick}>
      <span className="pw-start-row-name">{name}</span>
      <span className="pw-start-row-hint">{hint}</span>
      {opensHere && (
        <span className="pw-start-row-more" aria-hidden>
          ›
        </span>
      )}
    </button>
  );

  return (
    <div className="pw-backdrop" role="dialog" aria-modal="true" aria-label={label} data-testid="welcome-dialog" ref={dialogRef}>
      <div className="pw-window pw-start" data-view={view}>
        <div className="pw-titlebar">
          <span>{title}</span>
          <button type="button" className="pw-close" aria-label="Close" data-testid="welcome-close" onClick={close}>
            ✕
          </button>
        </div>

        {view === 'start' ? (
          <div className="pw-start-body">
            <div className="pw-brand">
              <AppLogoMark size={36} />
              <div>
                <div className="pw-brand-name">Panelwise</div>
                <div className="pw-brand-version">Figures, data and statistics · {PANELWISE_VERSION}</div>
              </div>
            </div>

            <div className="pw-start-new">
              <label className="pw-start-label" htmlFor="pw-start-name">
                Project name
              </label>
              <div className="pw-start-name-row">
                <input
                  id="pw-start-name"
                  ref={nameRef}
                  className="pw-input"
                  data-testid="welcome-project-name"
                  autoComplete="off"
                  spellCheck={false}
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                />
                <button type="button" className="pw-btn pw-btn-primary" data-testid="welcome-create" onClick={createProject}>
                  Create project
                </button>
              </div>
              <div className="pw-start-width">
                <label className="pw-start-label" htmlFor="pw-start-width">
                  Figure width
                </label>
                <select
                  id="pw-start-width"
                  className="pw-select"
                  data-testid="welcome-figure-width"
                  title="The width of the first figure. You can change it later on the figure page."
                  value={figureWidth}
                  onChange={(e) => setFigureWidth(e.target.value as FirstFigureWidth)}
                >
                  {FIRST_FIGURE_WIDTHS.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.label} ({w.widthMm} mm)
                    </option>
                  ))}
                </select>
              </div>
              <p className="pw-hint">Starts with one empty figure. Add graphs, pictures and data as you go.</p>
            </div>

            <div className="pw-start-list">
              {row('Open…', 'A project or a data file', () => ui.openProject(guarded), 'welcome-open-file')}
              {row('Import from Excel…', 'Choose the sheets and columns', () => ui.importExcel(), 'welcome-import-excel')}
              {row('Examples', 'Finished figures with their data', () => setView('examples'), 'welcome-samples', true)}
              {row(
                'Quick guide',
                'Where things are, and the shortcuts',
                () => {
                  ui.closeWelcome();
                  s.setActiveModal('help-guide');
                },
                'welcome-learn',
              )}
            </div>

            {recents.length > 0 && (
              <div className="pw-recent" data-testid="welcome-recent">
                <div className="pw-recent-head">
                  <span className="pw-start-label" id="pw-recent-title">
                    Recent projects
                  </span>
                  <button type="button" className="pw-recent-link" data-testid="welcome-recent-clear" onClick={clearRecents}>
                    Clear list
                  </button>
                </div>
                <ul className="pw-recent-list" aria-labelledby="pw-recent-title">
                  {recents.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        className="pw-recent-row"
                        data-testid="welcome-recent-item"
                        title={r.folder ? `${r.name} in ${r.folder}` : r.name}
                        onClick={() => void openRecent(r.id)}
                      >
                        <span className="pw-recent-name">{r.name}</span>
                        <span className="pw-recent-folder">{r.folder ? shortenFolder(r.folder) : ''}</span>
                        <span className="pw-recent-when">{describeLastUsed(r.usedAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {recentProblem && (
                  <p className="pw-recent-problem" role="alert" data-testid="welcome-recent-problem">
                    <span>{recentProblem.message}</span>
                    {recentProblem.reason !== 'permission' && (
                      <button
                        type="button"
                        className="pw-recent-link"
                        data-testid="welcome-recent-remove"
                        onClick={() => removeRecent(recentProblem.id)}
                      >
                        Remove from list
                      </button>
                    )}
                  </p>
                )}
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="pw-start-body pw-start-examples">
              <p className="pw-lede">
                Complete figures with their data, analyses and graphs. Open one to see how a project is put together.
              </p>
              <div className="pw-sample-list" role="listbox" aria-label="Examples">
                {STUDIO_FIXTURE_CATEGORIES.map((cat) => {
                  const group = STUDIO_FIXTURES.filter((f) => f.category === cat);
                  if (group.length === 0) return null;
                  return (
                    <div key={cat} className="pw-sample-group">
                      <div className="pw-sample-cat">{cat}</div>
                      {group.map((f) => (
                        <button
                          key={f.id}
                          type="button"
                          role="option"
                          aria-selected={sampleId === f.id}
                          className={`pw-sample ${sampleId === f.id ? 'active' : ''}`}
                          data-testid={`welcome-sample-${f.id}`}
                          onClick={() => setSampleId(f.id)}
                          onFocus={() => setSampleId(f.id)}
                          onDoubleClick={() => openExample(f.id)}
                        >
                          {f.name}
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
              {selectedSample && <p className="pw-sample-desc">{selectedSample.description}</p>}
            </div>

            <footer className="pw-footer">
              {examplesOnly ? (
                <span />
              ) : (
                <button type="button" className="pw-btn pw-start-back" data-testid="welcome-back" onClick={() => setView('start')}>
                  ‹ Back
                </button>
              )}
              <div className="pw-footer-actions">
                <button type="button" className="pw-btn" data-testid="welcome-cancel" onClick={close}>
                  Cancel
                </button>
                <button type="button" className="pw-btn pw-btn-primary" data-testid="welcome-create" onClick={() => openExample()}>
                  Open
                </button>
              </div>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
