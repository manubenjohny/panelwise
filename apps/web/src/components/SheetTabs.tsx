import { useProjectUi } from '../store/projectUi';
import type { SheetKind } from '../store/projectTree';
import { useStudio } from '../store/workspaceStore';
import { closePictureEditor, useOpenPicture } from '../store/pictureEditor';
import { panelContentName, panelDisplayLabel } from '../store/projectTree';
import { Icon, type IconName } from './UI';

/**
 * Breadcrumb (Project › Figure › Panel) + linked-sheet tabs for the current panel:
 * Data · Results · Graph · Figure — the Prism "go to linked sheet" workflow.
 */
export function SheetTabs() {
  const s = useStudio();
  const ui = useProjectUi();
  const fig = ui.currentFigure;
  const panel = ui.currentPanel;
  const picture = useOpenPicture();

  // A picture open on its own page: Project › Figure › Picture, with Picture | Figure tabs.
  if (picture && fig) {
    const index = picture.layout.panels.findIndex((p) => p.id === picture.panel.id);
    const letter = panelDisplayLabel(picture.layout, picture.panel, index);
    return (
      <div className="ps-bar" data-testid="sheet-tabs">
        <nav className="ps-crumbs" aria-label="Location">
          <span className="ps-crumb ps-crumb-project">
            <Icon name="project" size={13} />
            <span>{s.workspace.name}</span>
          </span>
          <span className="ps-sep">›</span>
          <button type="button" className="ps-crumb" onClick={closePictureEditor}>
            <Icon name="figure" size={13} />
            <span>{fig.layout.name}</span>
          </button>
          <span className="ps-sep">›</span>
          <span className="ps-crumb ps-crumb-panel">
            <span className="ps-panel-letter">{letter}</span>
            <span>{panelContentName(picture.panel, s.workspace.assets) ?? 'Picture'}</span>
          </span>
        </nav>
        <div className="ps-tabs" role="tablist" aria-label="Linked sheets">
          <button type="button" role="tab" aria-selected className="ps-tab active" data-testid="sheet-tab-picture">
            <Icon name="eye" size={13} />
            <span>Picture</span>
          </button>
          <button type="button" role="tab" aria-selected={false} className="ps-tab" data-testid="sheet-tab-figure" onClick={closePictureEditor}>
            <Icon name="figure" size={13} />
            <span>Figure</span>
            <span className="ps-tab-detail">{fig.layout.name}</span>
          </button>
        </div>
      </div>
    );
  }

  const resultsCount = panel ? panel.analyses.length + panel.transforms.length : 0;
  const tabs: Array<{ id: SheetKind; label: string; icon: IconName; detail?: string; disabled?: boolean }> = panel
    ? [
        { id: 'data', label: 'Data', icon: 'table', detail: panel.table?.name },
        { id: 'results', label: 'Results', icon: 'analysis', detail: resultsCount > 0 ? String(resultsCount) : 'Analyze…' },
        { id: 'graph', label: 'Graph', icon: 'graph', disabled: !panel.plot },
        { id: 'figure', label: 'Figure', icon: 'figure', detail: fig?.layout.name },
      ]
    : fig
      ? [{ id: 'figure', label: 'Figure', icon: 'figure', detail: `${fig.panels.length} panel${fig.panels.length === 1 ? '' : 's'}` }]
      : [];

  // Sheet that is not part of any figure yet.
  const looseGraph = !panel && s.section === 'graphs' ? s.activePlot : undefined;
  const looseTable = !panel && s.section === 'tables' ? s.activeTable : undefined;
  const placeTarget = s.workspace.layouts[0];

  const results = panel ? [...panel.transforms.map((t) => ({ sec: 'transforms' as const, id: t.id, name: t.name })), ...panel.analyses.map((a) => ({ sec: 'analyses' as const, id: a.id, name: a.name }))] : [];

  return (
    <div className="ps-bar" data-testid="sheet-tabs">
      <nav className="ps-crumbs" aria-label="Location">
        <span className="ps-crumb ps-crumb-project">
          <Icon name="project" size={13} />
          <span>{s.workspace.name}</span>
        </span>
        {fig && (
          <>
            <span className="ps-sep">›</span>
            <button type="button" className="ps-crumb" onClick={() => s.setSelection('layouts', fig.layout.id)}>
              <Icon name="figure" size={13} />
              <span>{fig.layout.name}</span>
            </button>
          </>
        )}
        {panel && (
          <>
            <span className="ps-sep">›</span>
            <span className="ps-crumb ps-crumb-panel">
              <span className="ps-panel-letter">{panel.label}</span>
              <span>{panel.plot?.name ?? 'Panel'}</span>
            </span>
          </>
        )}
        {!fig && !panel && (looseGraph || looseTable) && (
          <>
            <span className="ps-sep">›</span>
            <span className="ps-crumb ps-loose">Not in a figure</span>
            {looseGraph && placeTarget && (
              <button
                type="button"
                className="ps-place"
                data-testid="sheet-place-in-figure"
                onClick={() => s.addPlotToFigure(placeTarget.id, looseGraph.id)}
              >
                Place in “{placeTarget.name}”
              </button>
            )}
          </>
        )}
      </nav>

      <div className="ps-tabs" role="tablist" aria-label="Linked sheets">
        {tabs.map((t) => {
          const active = ui.activeSheet === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              disabled={t.disabled}
              className={`ps-tab ${active ? 'active' : ''}`}
              data-testid={`sheet-tab-${t.id}`}
              onClick={() => ui.goToSheet(t.id)}
            >
              <Icon name={t.icon} size={13} />
              <span>{t.label}</span>
              {t.detail && <span className="ps-tab-detail">{t.detail}</span>}
            </button>
          );
        })}
        {ui.activeSheet === 'results' && results.length > 1 && (
          <select
            className="ps-results-select"
            aria-label="Results sheet"
            value={`${s.section}:${s.activeId}`}
            onChange={(e) => {
              const [sec, id] = e.target.value.split(':') as ['analyses' | 'transforms', string];
              s.setSelection(sec, id);
            }}
          >
            {results.map((r) => (
              <option key={r.id} value={`${r.sec}:${r.id}`}>
                {r.name}
              </option>
            ))}
          </select>
        )}
      </div>
    </div>
  );
}
