/**
 * Shape math, in the bar above the drawing page: closed shapes combined into one (Union, Subtract, Intersect,
 * Exclude), two shapes divided into their pieces, and the outline around shapes as a line of its own. Always
 * in view, each button with its name; what cannot be done with the present selection is grayed and says why.
 */
import type { ReactNode } from 'react';
import { COMBINE_NAMES, type CombineHow } from '@sigcurve/stat-core';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
/** Two squares that overlap: the one behind at the upper left, the one in front at the lower right. */
const BACK = 'M2 2h8v8H2z';
const FRONT = 'M6 6h8v8H6z';
const BOTH = 'M2 2h8v4h4v8H6v-4H2z';
const shade = { fill: 'currentColor', fillOpacity: 0.3 };
const COMBINE: ReadonlyArray<{ how: CombineHow; icon: ReactNode }> = [
  { how: 'join', icon: <path d={BOTH} {...shade} /> },
  { how: 'cut', icon: <><path d="M2 2h8v4H6v4H2z" {...shade} /><path d={FRONT} strokeDasharray="1.6 1.4" /></> },
  { how: 'overlap', icon: <><path d={BACK} /><path d={FRONT} /><path d="M6 6h4v4H6z" {...shade} stroke="none" /></> },
  { how: 'exclude', icon: <path d={`${BACK}${FRONT}`} fillRule="evenodd" {...shade} /> },
];

export interface ShapeMathBarProps {
  /** How many parts are selected, and how many of them are closed shapes. */
  count: number;
  shapes: number;
  onCombine: (how: CombineHow) => void;
  onDivide: () => void;
  onOutline: () => void;
}

export function ShapeMathBar({ count, shapes, onCombine, onDivide, onOutline }: ShapeMathBarProps) {
  const all = count > 0 && shapes === count;
  const several = all && count >= 2;
  const why = count >= 2 && !all ? ' Only closed shapes can be combined: rectangles, ellipses, ready shapes, closed lines and curves' : ' Select two or more closed shapes';
  return (
    <span className="ilp-group ilp-arrange" role="group" aria-label="Shape math: combine the selected shapes" data-testid="drawing-combine">
      <span className="ilp-bar-label">Shape math</span>
      <span className="ilp-arrange-set">
        {COMBINE.map((c) => {
          const name = COMBINE_NAMES[c.how];
          const title = `${name.title}. The new shape has the look of the one that was selected first.${several ? '' : why}`;
          return (
            <button key={c.how} type="button" className="ilp-arrange-btn ilp-math-btn" title={title} disabled={!several} data-testid={`drawing-combine-${c.how}`} onClick={() => onCombine(c.how)}>
              <Icon>{c.icon}</Icon>
              {name.button}
            </button>
          );
        })}
        <button
          type="button"
          className="ilp-arrange-btn ilp-math-btn"
          title={`Divide: two shapes that overlap become their pieces, each a shape of its own: the first without the second, the overlap, and the second without the first.${all && count === 2 ? '' : ' Select two closed shapes'}`}
          disabled={!(all && count === 2)}
          data-testid="drawing-divide"
          onClick={onDivide}
        >
          <Icon>
            <path d="M2 2h8v4H6v4H2z" {...shade} />
            <path d="M6.9 6.9h2.2v2.2H6.9z" fill="currentColor" stroke="none" />
            <path d="M10.9 6.9H14v7.1H6.9v-3.1h4z" {...shade} />
          </Icon>
          Divide
        </button>
        <button
          type="button"
          className="ilp-arrange-btn ilp-math-btn"
          title={`Outline: the outline around the selected shapes as a line of its own, on top. Around shapes that overlap it is one line. The shapes stay.${all ? '' : ' Select one or more closed shapes'}`}
          disabled={!all}
          data-testid="drawing-outline"
          onClick={onOutline}
        >
          <Icon>
            <path d={BOTH} />
          </Icon>
          Outline
        </button>
      </span>
    </span>
  );
}
