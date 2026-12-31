/**
 * Arrange, in the bar above the drawing page: line the selected parts up, spread them evenly, and move them
 * in front of or behind the others. Always in view; what cannot be done with the present selection is grayed.
 */
import type { ReactNode } from 'react';
import type { AlignHow, DistributeHow } from '@sigcurve/stat-core';

export type OrderTo = 'front' | 'forward' | 'backward' | 'back';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const bar = (x: number, y: number, w: number, h: number) => <rect x={x} y={y} width={w} height={h} rx="0.8" fill="currentColor" fillOpacity="0.28" />;

const ALIGN: ReadonlyArray<{ how: AlignHow; name: string; icon: ReactNode }> = [
  { how: 'left', name: 'left edges', icon: <><path d="M2.5 1.5v13" />{bar(4.5, 3.2, 9, 3.6)}{bar(4.5, 9.2, 5.5, 3.6)}</> },
  { how: 'center', name: 'centers, one above the other', icon: <><path d="M8 1.5v13" />{bar(3.5, 3.2, 9, 3.6)}{bar(5.25, 9.2, 5.5, 3.6)}</> },
  { how: 'right', name: 'right edges', icon: <><path d="M13.5 1.5v13" />{bar(2.5, 3.2, 9, 3.6)}{bar(6, 9.2, 5.5, 3.6)}</> },
  { how: 'top', name: 'top edges', icon: <><path d="M1.5 2.5h13" />{bar(3.2, 4.5, 3.6, 9)}{bar(9.2, 4.5, 3.6, 5.5)}</> },
  { how: 'middle', name: 'middles, side by side', icon: <><path d="M1.5 8h13" />{bar(3.2, 3.5, 3.6, 9)}{bar(9.2, 5.25, 3.6, 5.5)}</> },
  { how: 'bottom', name: 'bottom edges', icon: <><path d="M1.5 13.5h13" />{bar(3.2, 2.5, 3.6, 9)}{bar(9.2, 6, 3.6, 5.5)}</> },
];
const DISTRIBUTE: ReadonlyArray<{ how: DistributeHow; title: string; icon: ReactNode }> = [
  { how: 'across', title: 'Spread evenly across: equal gaps between the parts, the two at the ends stay', icon: <><path d="M1.5 1.5v13M14.5 1.5v13" />{bar(4, 4, 2.6, 8)}{bar(9.4, 4, 2.6, 8)}</> },
  { how: 'down', title: 'Spread evenly down: equal gaps between the parts, the two at the ends stay', icon: <><path d="M1.5 1.5h13M1.5 14.5h13" />{bar(4, 4, 8, 2.6)}{bar(4, 9.4, 8, 2.6)}</> },
];
const ORDER: ReadonlyArray<{ to: OrderTo; title: string; icon: ReactNode }> = [
  { to: 'front', title: 'To the front: in front of everything', icon: <><rect x="2" y="2" width="8" height="8" rx="1" /><rect x="6" y="6" width="8" height="8" rx="1" fill="currentColor" /></> },
  { to: 'forward', title: 'Forward: one step toward the front', icon: <><rect x="2.5" y="6.5" width="8" height="8" rx="1" /><path d="M12.5 8V2.5M10.2 4.6l2.3-2.3 2.3 2.3" /></> },
  { to: 'backward', title: 'Backward: one step toward the back', icon: <><rect x="2.5" y="1.5" width="8" height="8" rx="1" /><path d="M12.5 8v5.5M10.2 11.4l2.3 2.3 2.3-2.3" /></> },
  { to: 'back', title: 'To the back: behind everything', icon: <><rect x="2" y="2" width="8" height="8" rx="1" fill="currentColor" /><rect x="6" y="6" width="8" height="8" rx="1" fill="var(--pw-surface, #fff)" /></> },
];

export interface ArrangeBarProps {
  /** How many parts are selected. */
  count: number;
  onAlign: (how: AlignHow) => void;
  onDistribute: (how: DistributeHow) => void;
  onOrder: (to: OrderTo) => void;
}

export function ArrangeBar({ count, onAlign, onDistribute, onOrder }: ArrangeBarProps) {
  const none = count === 0 ? ' Select a part first' : '';
  return (
    <span className="ilp-group ilp-arrange" role="group" aria-label="Arrange the selected parts" data-testid="drawing-arrange">
      <span className="ilp-bar-label">Arrange</span>
      <span className="ilp-arrange-set" role="group" aria-label="Align">
        {ALIGN.map((a) => {
          const title = count > 1 ? `Align the ${a.name} of the selected parts` : `Align on the page: ${a.name}.${none}`;
          return (
            <button key={a.how} type="button" className="ilp-arrange-btn" aria-label={title} title={title} disabled={count === 0} data-testid={`arrange-align-${a.how}`} onClick={() => onAlign(a.how)}>
              <Icon>{a.icon}</Icon>
            </button>
          );
        })}
      </span>
      <span className="ilp-arrange-set" role="group" aria-label="Spread evenly">
        {DISTRIBUTE.map((d) => {
          const title = count < 3 ? `${d.title}. Select three or more parts` : d.title;
          return (
            <button key={d.how} type="button" className="ilp-arrange-btn" aria-label={title} title={title} disabled={count < 3} data-testid={`arrange-distribute-${d.how}`} onClick={() => onDistribute(d.how)}>
              <Icon>{d.icon}</Icon>
            </button>
          );
        })}
      </span>
      <span className="ilp-arrange-set" role="group" aria-label="Order">
        {ORDER.map((o) => (
          <button key={o.to} type="button" className="ilp-arrange-btn" aria-label={`${o.title}.${none}`} title={`${o.title}.${none}`} disabled={count === 0} data-testid={`arrange-order-${o.to}`} onClick={() => onOrder(o.to)}>
            <Icon>{o.icon}</Icon>
          </button>
        ))}
      </span>
    </span>
  );
}
