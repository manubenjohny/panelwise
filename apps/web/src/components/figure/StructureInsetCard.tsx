import type { LayoutPanel, LayoutSpec, PanelInset } from '@sigcurve/stat-core/schema';
import { MoleculeFields } from './MoleculeFields';
import { Check } from './panelFields';

export interface StructureInsetCardProps {
  layout: LayoutSpec;
  /** The panel the structure sits on. */
  panel: LayoutPanel;
  inset: PanelInset;
  letter: string;
  onInset: (inset: PanelInset, summary: string) => void;
  onEdit: () => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Properties of a chemical structure placed on a graph, picture or trace. */
export function StructureInsetCard({ layout, panel, inset, letter, onInset, onEdit, onRemove, onClose }: StructureInsetCardProps) {
  return (
    <div
      className="sc-popover-menu"
      role="dialog"
      aria-label="Structure properties"
      data-testid="structure-inset-properties"
      style={{
        position: 'static',
        width: 250,
        maxHeight: 'calc(100vh - 220px)',
        overflowY: 'auto',
        padding: 10,
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="sc-spread">
        <span style={{ fontSize: 12, fontWeight: 600 }}>Structure{letter ? ` on panel ${letter}` : ''}</span>
        <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" onClick={onClose} aria-label="Close structure properties">
          Close
        </button>
      </div>
      <MoleculeFields
        layout={layout}
        panel={panel}
        content={inset.content}
        inset
        onContent={(content, summary) => content.kind === 'molecule' && onInset({ ...inset, content }, summary)}
        onEdit={onEdit}
      />
      <Check
        checked={inset.background === true}
        testId="structure-inset-background"
        label="White box behind it"
        onChange={(on) => onInset({ ...inset, background: on || undefined }, on ? 'Put a white box behind the structure' : 'Removed the box behind the structure')}
      />
      <div style={{ fontSize: 11, color: 'var(--mute)' }}>Drag it to move it. It moves with the panel.</div>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="structure-inset-remove" onClick={onRemove}>
        Remove structure
      </button>
    </div>
  );
}
