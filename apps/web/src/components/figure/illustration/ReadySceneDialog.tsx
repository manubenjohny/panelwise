/**
 * Ready scenes: whole drawings of general biology from the starter set, to begin from. Choosing one adds it
 * to the figure as a new panel and opens it on the drawing page, where every part can be changed. Some
 * scenes come with states.
 */
import { useState } from 'react';
import type { StarterEntry } from '@sigcurve/stat-core';
import { StarterList } from './StarterList';

export interface ReadySceneDialogProps {
  onCancel: () => void;
  onChoose: (entry: StarterEntry) => void;
}

export function ReadySceneDialog({ onCancel, onChoose }: ReadySceneDialogProps) {
  const [query, setQuery] = useState('');
  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Ready scene"
      data-testid="scene-dialog"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
        if (e.key === 'Escape') onCancel();
      }}
    >
      <div className="pw-window ilp-window ilp-library">
        <div className="pw-titlebar">
          <span>Ready scene</span>
          <button type="button" className="pw-close" aria-label="Close" title="Close" data-testid="scene-close" onClick={onCancel}>
            ×
          </button>
        </div>
        <div className="ilp-window-body">
          <div className="ilp-window-quiet">
            A scene is a whole drawing to begin from, made of the same parts you draw yourself: move, rename, recolor or delete any of them. Nothing is fetched from anywhere.
          </div>
          <input className="pw-input" type="search" placeholder="Find by name or keyword" aria-label="Find a scene" data-testid="scene-find" value={query} onChange={(e) => setQuery(e.target.value)} />
          <StarterList only="scene" query={query} action="Open" actionTitle="Adds this scene to the figure as a new panel and opens it for drawing" onChoose={onChoose} />
        </div>
        <div className="pw-footer">
          <span />
          <div className="pw-footer-actions">
            <button type="button" className="pw-btn" data-testid="scene-cancel" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
