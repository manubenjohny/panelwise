/**
 * The table of states: the parts of a drawing down the side, its states across the top. Each cell says what
 * that state shows differently from the drawing itself, lets the part be hidden or shown there, and makes it
 * as in the drawing again. The first column is the drawing itself.
 */
import { stateOf, stateTable, type Illustration } from '@sigcurve/stat-core';

export interface StatesTableDialogProps {
  /** The drawing as the project has it. */
  illustration: Illustration;
  /** The state that is shown on the page: its column is marked. */
  stateId: string | undefined;
  onClose: () => void;
  /** Shows a part in a state, or hides it there. Without a state: in the drawing itself. */
  onShown: (stateId: string | undefined, partId: string, shown: boolean) => void;
  /** Makes a part in a state as the drawing itself has it. */
  onClear: (stateId: string, partId: string) => void;
}

export function StatesTableDialog({ illustration, stateId, onClose, onShown, onClear }: StatesTableDialogProps) {
  const table = stateTable(illustration);
  const first = table.states[0].name;
  const hiddenIn = (partId: string, id: string | undefined): boolean => {
    const part = illustration.parts.find((p) => p.id === partId);
    const own = stateOf(illustration, id)?.overrides.find((o) => o.partId === partId)?.hidden;
    return own ?? part?.hidden ?? false;
  };
  return (
    <div
      className="pw-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Table of states"
      data-testid="states-table"
      onKeyDown={(e) => {
        // Undo, redo and the sheet shortcuts belong to the project behind this window, which must not change under it.
        if ((e.ctrlKey || e.metaKey) && /^[zy1-5]$/i.test(e.key)) e.nativeEvent.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="pw-window ilp-window ilp-states-window">
        <div className="pw-titlebar">
          <span>Table of states</span>
          <button type="button" className="pw-close" aria-label="Close" title="Close" data-testid="states-table-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="ilp-window-body">
          <p className="ilp-states-table-note">
            Each cell says what a state shows differently from {first}, which is the drawing itself. An empty cell follows {first}.
          </p>
          <div className="ilp-states-table-scroll">
            <table className="ilp-states-table">
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  {table.states.map((s, i) => (
                    <th key={s.id ?? 'first'} scope="col" className={s.id === stateId ? 'on' : ''} data-testid={`states-table-head-${i}`}>
                      {s.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.length === 0 && (
                  <tr>
                    <td colSpan={table.states.length + 1}>No parts yet.</td>
                  </tr>
                )}
                {table.rows.map((row) => (
                  <tr key={row.partId} data-testid={`states-table-row-${row.partId}`}>
                    <th scope="row">{row.name}</th>
                    {table.states.map((s, i) => {
                      const words = row.cells[i].filter((w) => w !== 'Hidden' && w !== 'Shown');
                      const shown = !hiddenIn(row.partId, s.id);
                      return (
                        <td key={s.id ?? 'first'} className={s.id === stateId ? 'on' : ''} data-testid={`states-table-cell-${i}-${row.partId}`}>
                          <label className="ilp-states-table-shown" title={i === 0 ? `Whether ${row.name} is shown in the drawing itself` : `Whether ${row.name} is shown in ${s.name}`}>
                            <input type="checkbox" checked={shown} data-testid={`states-table-shown-${i}-${row.partId}`} onChange={(e) => onShown(s.id, row.partId, e.target.checked)} />
                            Shown
                          </label>
                          {words.length > 0 && <span className="ilp-states-table-words">{words.join(', ')}</span>}
                          {s.id !== undefined && row.cells[i].length > 0 && (
                            <button
                              type="button"
                              className="sc-btn sc-btn-sm"
                              data-testid={`states-table-clear-${i}-${row.partId}`}
                              title={`${row.name} in ${s.name} follows ${first} again: its place, its look, its settings and whether it is shown`}
                              onClick={() => onClear(s.id!, row.partId)}
                            >
                              As in {first}
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
