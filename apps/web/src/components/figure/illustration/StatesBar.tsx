/**
 * The states of a drawing, in a row under the bar of the drawing page. A state shows the same parts with
 * another conformation of a molecule, another comparison, or other parts hidden; everything else is shared.
 * The first state is the drawing itself. A panel of the figure shows one state.
 */
import { useRef, useState } from 'react';
import { statesOf, type Illustration } from '@sigcurve/stat-core';
import { stateNote } from '../../../store/illustrationPage';
import { TextField } from './fields';

export interface StatesBarProps {
  /** The drawing as the project has it. */
  illustration: Illustration;
  /** The state that is shown. Without one: the first, which is the drawing itself. */
  stateId: string | undefined;
  onChoose: (stateId: string | undefined) => void;
  /** A new state that starts as what is shown. */
  onAdd: () => void;
  /** A new name for the state that is shown. */
  onRename: (name: string) => void;
  /** Takes the state that is shown away. Not asked for the first. */
  onDelete: () => void;
}

export function StatesBar({ illustration, stateId, onChoose, onAdd, onRename, onDelete }: StatesBarProps) {
  /** Counts up each time a name is opened for typing, so that its field gets the cursor. */
  const [renaming, setRenaming] = useState(0);
  const count = useRef(0);
  const states = statesOf(illustration);
  const at = Math.max(0, states.findIndex((s) => s.id === stateId));
  const note = stateNote(illustration, states[at].id);
  return (
    <div className="ilp-states" data-testid="drawing-states" role="group" aria-label="States of the drawing">
      <span className="ilp-bar-label" title="A state shows this drawing with another conformation of a molecule, or with other parts hidden. Everything else is the same in all states">
        State:
      </span>
      <span className="ilp-choice">
        {states.map((s, i) =>
          renaming && i === at ? (
            <span key={s.id ?? 'first'} className="ilp-state-name">
              <TextField
                value={s.name}
                ariaLabel="Name of the state"
                title="Enter stores the name. Esc leaves it as it is"
                testId="drawing-state-name"
                focus={renaming}
                onLive={(v) => {
                  if (v === null) setRenaming(0);
                }}
                onCommit={(v) => {
                  if (v.trim()) onRename(v.trim());
                }}
              />
            </span>
          ) : (
            <button
              key={s.id ?? 'first'}
              type="button"
              className={i === at ? 'on' : ''}
              aria-pressed={i === at}
              data-testid={`drawing-state-${i}`}
              title={i === 0 ? 'The drawing itself. The other states follow it where they do not differ' : 'Show the drawing as this state has it'}
              onClick={() => {
                setRenaming(0);
                onChoose(s.id);
              }}
            >
              {s.name}
            </button>
          ),
        )}
      </span>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-state-add" title="A new state that starts as what is shown now. Then choose another conformation in it, or hide parts" onClick={onAdd}>
        New state
      </button>
      <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-state-rename" title="A new name for the state that is shown" onClick={() => setRenaming(++count.current)}>
        Rename
      </button>
      {at > 0 && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-state-delete" title="Takes this state away. Panels of the figure that showed it show the first state" onClick={onDelete}>
          Delete
        </button>
      )}
      {note && (
        <span className="ilp-states-note" data-testid="drawing-state-note" aria-live="polite">
          {note}
        </span>
      )}
    </div>
  );
}
