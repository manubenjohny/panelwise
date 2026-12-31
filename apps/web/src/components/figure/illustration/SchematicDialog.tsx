/**
 * New panel ▸ Schematic: the ways to begin a schematic, in one window. Each of them makes a new panel and opens
 * it on the drawing page, where everything the others offer can still be added.
 */
import { DomainMapWelcomeCard, DrawingWelcomeCard, IllustrationWelcomeCard, SceneWelcomeCard, TopologyWelcomeCard } from '../IllustrationWelcomeCard';

/** How a schematic begins. */
export type SchematicStart = 'scene' | 'drawing' | 'illustration' | 'topology' | 'domains';

export interface SchematicDialogProps {
  onCancel: () => void;
  onChoose: (start: SchematicStart) => void;
}

export function SchematicDialog({ onCancel, onChoose }: SchematicDialogProps) {
  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Schematic"
      data-testid="schematic-dialog"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div className="pw-window ilp-window ilp-schematic">
        <div className="pw-titlebar">
          <span>Schematic</span>
          <button type="button" className="pw-close" aria-label="Close" title="Close" data-testid="schematic-close" onClick={onCancel}>
            ×
          </button>
        </div>
        <div className="ilp-window-body">
          <div className="ilp-window-quiet">
            A schematic is a drawing made of parts you can change. Choose how to begin: each of these makes a new panel and opens it on the drawing page, where the others can still be added.
          </div>
          <div className="pw-kind-grid" data-testid="schematic-kinds">
            <SceneWelcomeCard testId="schematic-kind-scene" onOpen={() => onChoose('scene')} />
            <DrawingWelcomeCard testId="schematic-kind-drawing" onOpen={() => onChoose('drawing')} />
            <IllustrationWelcomeCard testId="schematic-kind-illustration" onOpen={() => onChoose('illustration')} />
            <TopologyWelcomeCard testId="schematic-kind-topology" onOpen={() => onChoose('topology')} />
            <DomainMapWelcomeCard testId="schematic-kind-domains" onOpen={() => onChoose('domains')} />
          </div>
        </div>
        <div className="pw-footer">
          <span />
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="schematic-cancel" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
