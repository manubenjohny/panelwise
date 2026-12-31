/**
 * The states of a drawing, in a row under the bar of the drawing page. A state shows the same parts with
 * another conformation of a molecule, another comparison, or other parts hidden, and it can hold a part's own
 * place, look and settings ("Only this state"); everything else is shared.
 * The first state is the drawing itself. A panel of the figure shows one state.
 */
import { useRef, useState } from 'react';
import { stateDifferences, stateOwn, statesOf, type Illustration } from '@sigcurve/stat-core';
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
  /** Whether moving a part, its look and its settings change only the state that is shown. */
  own: boolean;
  onOwn: (own: boolean) => void;
  /** Opens the table of parts by states. */
  onTable: () => void;
  /** The parts that are selected. For a single one, what the shown state holds of it is said here. */
  selection: readonly string[];
  /** Makes a part in the state that is shown as the drawing itself has it. */
  onClear: (partId: string) => void;
}

export function StatesBar({ illustration, stateId, onChoose, onAdd, onRename, onDelete, own, onOwn, onTable, selection, onClear }: StatesBarProps) {
  /** Counts up each time a name is opened for typing, so that its field gets the cursor. */
  const [renaming, setRenaming] = useState(0);
  const count = useRef(0);
  const states = statesOf(illustration);
  const at = Math.max(0, states.findIndex((s) => s.id === stateId));
  const note = stateNote(illustration, states[at].id);
  const chosen = at > 0 && selection.length === 1 ? illustration.parts.find((p) => p.id === selection[0]) : undefined;
  const held = chosen ? stateOwn(illustration, states[at].id, chosen.id) : [];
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
      {states.length > 1 && (
        <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-state-table" title="All parts by states: what each state shows differently, and where a part is hidden" onClick={onTable}>
          Table
        </button>
      )}
      {at > 0 && (
        <>
          <span className="ilp-bar-label" title="Where a part you move, recolor or change here is changed">
            Changes go to:
          </span>
          <span className="ilp-choice" role="group" aria-label="Where changes go">
            <button
              type="button"
              className={own ? '' : 'on'}
              aria-pressed={!own}
              data-testid="drawing-state-scope-all"
              title="A part you move, its look and its settings change in every state. What this state already holds of its own stays its own"
              onClick={() => onOwn(false)}
            >
              All states
            </button>
            <button
              type="button"
              className={own ? 'on' : ''}
              aria-pressed={own}
              data-testid="drawing-state-scope-own"
              title="A part you move, its look and its settings change in this state only. The other states stay as they are"
              onClick={() => onOwn(true)}
            >
              Only this state
            </button>
          </span>
        </>
      )}
      {chosen && held.length > 0 && (
        <span className="ilp-states-own" data-testid="drawing-state-own">
          {chosen.name} here: {held.join(', ')}
          <button type="button" className="sc-btn sc-btn-sm" data-testid="drawing-state-own-clear" title={`${chosen.name} follows ${states[0].name} again in this state`} onClick={() => onClear(chosen.id)}>
            As in {states[0].name}
          </button>
        </span>
      )}
      {note && (
        <span className="ilp-states-note" data-testid="drawing-state-note" aria-live="polite" title={stateDifferences(illustration, states[at].id) || undefined}>
          {note}
        </span>
      )}
    </div>
  );
}
