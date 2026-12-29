/**
 * What a figure with no panel shows on its empty page: the ways to add the first panel, and
 * where a data table or a file comes in. The figure page mounts it over the page while the
 * figure has no panel (see the mount note in welcome.css, ".pw-first-panel").
 *
 * Only the buttons take the pointer: a file dropped anywhere else lands on the page under it.
 */
import { useProjectUi } from '../../store/projectUi';
import { openTraceImport } from '../../store/traceUi';
import { useStudio } from '../../store/workspaceStore';

export interface EmptyFigureHintProps {
  /** The figure the first panel goes into. */
  layoutId: string;
  /** The figure page's own "add a text box"; the Text button shows when it is given. */
  onAddText?: () => void;
}

export function EmptyFigureHint({ layoutId, onAddText }: EmptyFigureHintProps) {
  const s = useStudio();
  const ui = useProjectUi();
  return (
    <div className="pw-first-panel" data-testid="empty-figure-hint">
      <div className="pw-first-panel-card" role="group" aria-label="Add the first panel">
        <div className="pw-first-panel-title">Add the first panel</div>
        <div className="pw-first-panel-actions">
          <button type="button" className="sc-btn sc-btn-primary" data-testid="empty-figure-graph" onClick={() => ui.newPanel(layoutId)}>
            Graph from data…
          </button>
          <button type="button" className="sc-btn" data-testid="empty-figure-picture" onClick={() => ui.addPicture(layoutId)}>
            Picture or drawing…
          </button>
          <button type="button" className="sc-btn" data-testid="empty-figure-recording" onClick={() => openTraceImport()}>
            Recording…
          </button>
          {onAddText && (
            <button type="button" className="sc-btn" data-testid="empty-figure-text" onClick={onAddText}>
              Text
            </button>
          )}
        </div>
        <p className="pw-first-panel-note">
          Or drop a file on the page, or copy a plot, drawing or picture in another program and press Ctrl+V (⌘V on a Mac).
        </p>
        <p className="pw-first-panel-note">
          Data only:{' '}
          <button type="button" className="pw-first-panel-link" data-testid="empty-figure-table" onClick={() => s.setActiveModal('new-table')}>
            New data table…
          </button>
          <button type="button" className="pw-first-panel-link" data-testid="empty-figure-import" onClick={() => s.setActiveModal('import-wizard')}>
            Import a file…
          </button>
        </p>
      </div>
    </div>
  );
}
