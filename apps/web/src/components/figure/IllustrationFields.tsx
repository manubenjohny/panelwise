/**
 * Properties of an illustration panel that shows a molecule drawn from a structure file: the molecule itself
 * (opens the Molecule dialog), its name, the size of its picture, and whether the project holds its structure.
 */
import { useState } from 'react';
import { describePart, keepPictureOnly, type Illustration, type LayoutPanel, type LayoutSpec, type SigCurveWorkspace, type WorkspaceAsset } from '@sigcurve/stat-core';
import { Row, TextInput } from './panelFields';
import {
  fitPanelToPicture,
  illustrationPanelSize,
  mm3,
  moleculeOfPanel,
  scale4,
  withMoleculeName,
  withUpdatedDrawing,
} from '../../store/moleculePanel';

export interface IllustrationFieldsProps {
  layout: LayoutSpec;
  panel: LayoutPanel;
  illustrations: readonly Illustration[];
  assets: readonly WorkspaceAsset[];
  /** Open the Molecule dialog on this panel's molecule. */
  onEdit?: () => void;
  onLayout?: (fn: (l: LayoutSpec) => LayoutSpec, summary: string) => void;
  /** Change the project (the molecule is kept outside the figure's own record). */
  onWorkspace?: (fn: (ws: SigCurveWorkspace) => SigCurveWorkspace, summary: string) => void;
}

const quiet = { fontSize: 11, color: 'var(--mute)', lineHeight: 1.4 } as const;

export function IllustrationFields({ layout, panel, illustrations, assets, onEdit, onLayout, onWorkspace }: IllustrationFieldsProps) {
  // The question of "Keep the picture only" belongs to one panel: selecting another panel takes it back.
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const asking = askingFor === panel.id;
  const setAsking = (on: boolean) => setAskingFor(on ? panel.id : null);
  const found = moleculeOfPanel({ illustrations: [...illustrations] }, panel);
  if (!found) {
    return (
      <div data-testid="illustration-missing" style={{ ...quiet, color: '#8a5a00' }}>
        The drawing of this panel is not in the project.
      </div>
    );
  }
  const { illustration, part } = found;
  const at = { illustrationId: illustration.id, partId: part.id };
  const origin = describePart({ assets: [...assets] }, part);
  const { widthMm, heightMm, frame } = part.drawing;
  const fit = illustrationPanelSize(layout, part.drawing, panel.title);
  const fits = Math.abs(panel.widthMm - fit.widthMm) < 0.05 && Math.abs(panel.heightMm - fit.heightMm) < 0.05;
  const canUpdate = origin.structure === 'ok' && (origin.olderMethod || origin.picture !== 'ok');
  const holds = origin.structure === 'ok' || origin.originalFile === 'kept';

  return (
    <>
      {onEdit && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="molecule-edit" onClick={onEdit} title="Turn it, change its groups, Detail, fold layer or size">
          Edit molecule…
        </button>
      )}
      <Row label="Name">
        <TextInput
          value={part.name}
          drawn={false}
          ariaLabel="Name of the molecule"
          testId="molecule-name-field"
          onCommit={(v) => v.trim() && onWorkspace?.((ws) => withMoleculeName(ws, at, v), 'Renamed molecule')}
        />
      </Row>
      <div data-testid="molecule-picture-size" style={quiet}>
        Picture {mm3(widthMm)} × {mm3(heightMm)} mm{frame ? `, ${scale4(frame.scale)} mm per Å` : ''}. It keeps this size when the panel is made larger.
      </div>
      {!fits && !layout.template && onLayout && (
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          data-testid="molecule-fit-panel"
          title={`${mm3(fit.widthMm)} × ${mm3(fit.heightMm)} mm: the picture and the panel letter, no room to spare`}
          onClick={() => onLayout((l) => fitPanelToPicture(l, panel.id, part.drawing), 'Fitted the panel to its molecule')}
        >
          Fit panel to the picture
        </button>
      )}
      {(origin.olderMethod || origin.picture !== 'ok') && (
        <div data-testid="molecule-update-note" style={{ ...quiet, color: '#8a5a00' }}>
          {origin.picture !== 'ok' ? 'The picture of this molecule is not in the project.' : 'This picture was drawn by an earlier version of the drawing method. It stays as it is until you update it.'}
          {!canUpdate && ' To draw it again, use Edit molecule and give its file.'}
        </div>
      )}
      {canUpdate && onWorkspace && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="molecule-update" onClick={() => onWorkspace((ws) => withUpdatedDrawing(ws, at), 'Drew the molecule again')}>
          Update drawing
        </button>
      )}
      {origin.structure === 'removed' && (
        <div data-testid="molecule-picture-only-note" style={quiet}>
          Kept as a picture only: the structure is not in this project. Edit molecule asks for {origin.fileName} again.
        </div>
      )}
      {origin.structure === 'missing' && (
        <div data-testid="molecule-structure-missing" style={{ ...quiet, color: '#8a5a00' }}>
          The structure of this molecule is missing from the project. Edit molecule asks for {origin.fileName} again.
        </div>
      )}
      {holds && onWorkspace && (
        <>
          {origin.privateNote && (
            <div data-testid="molecule-private-note" style={{ ...quiet, color: 'inherit' }}>
              {origin.privateNote}
            </div>
          )}
          {!asking ? (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid="molecule-keep-picture-only"
              title="Takes the structure and its file out of the project and leaves the picture"
              onClick={() => setAsking(true)}
            >
              Keep the picture only…
            </button>
          ) : (
            <div data-testid="molecule-keep-picture-only-ask" style={{ display: 'grid', gap: 5 }}>
              <div style={{ ...quiet, color: 'inherit' }}>
                The structure and the file {origin.fileName} are taken out of this project. The picture and its Source record stay. To change the molecule afterward, you open {origin.fileName} again. Earlier saved copies of the project still hold the structure.
              </div>
              <div className="sc-row" style={{ gap: 6 }}>
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="molecule-keep-picture-only-yes"
                  onClick={() => {
                    setAsking(false);
                    onWorkspace((ws) => keepPictureOnly(ws, at.illustrationId, at.partId), `Kept only the picture of ${part.name}`);
                  }}
                >
                  Keep the picture only
                </button>
                <button type="button" className="sc-btn sc-btn-ghost sc-btn-sm" onClick={() => setAsking(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
