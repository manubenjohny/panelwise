/**
 * The starter set as a list: ready items and scenes drawn with Panelwise's own shapes, each with a small
 * picture. Used in the My library window (every entry, to place on the drawing) and in the Ready scene
 * window (the scenes, to open as a drawing of their own).
 */
import { useMemo } from 'react';
import { STARTER_SET, findLibraryItems, libraryEntry, starterItem, type StarterEntry } from '@sigcurve/stat-core';
import { libraryItemPreviewSvg } from '@sigcurve/stat-data';
import { previewAddress } from '../../../store/illustrationLibrary';
import { mm3 } from '../../../store/moleculePanel';

export interface StarterListProps {
  /** `scene`: only the scenes. Absent: everything. */
  only?: 'scene';
  /** Typed to find an entry by its name, a keyword or what it holds. */
  query?: string;
  /** What the button of each entry says, and what it is for. */
  action: string;
  actionTitle: string;
  onChoose: (entry: StarterEntry) => void;
}

interface Row {
  entry: StarterEntry;
  name: string;
  keywords: string[];
  note: string;
  holds: string;
  size: string;
  /** SVG text of Panelwise's own making. Shown as a picture only. */
  preview: string;
}

/** Built once: the set never changes while the program runs. */
let rows: Row[] | undefined;
function allRows(): Row[] {
  rows ??= STARTER_SET.map((entry) => {
    const item = starterItem(entry.id);
    const listed = libraryEntry(item);
    return { entry, name: entry.name, keywords: entry.keywords, note: entry.note, holds: listed.holds, size: `${mm3(item.widthMm)} × ${mm3(item.heightMm)} mm`, preview: libraryItemPreviewSvg(item, []) };
  });
  return rows;
}

export function StarterList({ only, query = '', action, actionTitle, onChoose }: StarterListProps) {
  const shown = useMemo(() => {
    const list = allRows().filter((r) => !only || r.entry.kind === only);
    return query.trim() ? findLibraryItems(list, query) : list;
  }, [only, query]);
  return (
    <div className="ilp-library-list" data-testid="starter-list">
      {!shown.length ? (
        <div className="ilp-window-quiet" data-testid="starter-none">
          Nothing in the starter set matches “{query.trim()}”.
        </div>
      ) : (
        shown.map((r) => (
          <div key={r.entry.id} className="ilp-library-item" data-testid="starter-item" data-starter={r.entry.id}>
            <div className="ilp-library-picture">
              <img alt="" src={previewAddress(r.preview)} />
            </div>
            <div className="ilp-library-text">
              <div className="ilp-library-name">{r.name}</div>
              <div className="ilp-window-quiet">
                {r.entry.kind === 'scene' ? 'Scene' : 'Item'} · {r.holds} · {r.size}
              </div>
              <div className="ilp-window-quiet">{r.note}</div>
              {r.entry.states && (
                <div className="ilp-window-quiet" data-testid="starter-states">
                  States: {r.entry.states.join(', ')}
                </div>
              )}
            </div>
            <button type="button" className="pw-btn" data-testid={`starter-choose-${r.entry.id}`} title={actionTitle} onClick={() => onChoose(r.entry)}>
              {action}
            </button>
          </div>
        ))
      )}
    </div>
  );
}
