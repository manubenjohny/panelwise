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
  { to: 'back', title: 'To the back: behind everything', icon: <><rect x="2" y="2" width="8" height="8" rx="1" fill="currentColor" /><rect x="6" y="6" width="8" height="8" rx="1" fill="var(--panel, #fff)" /></> },
];

export interface ArrangeBarProps {
  /** How many parts are selected. */
  count: number;
  onAlign: (how: AlignHow) => void;
  onDistribute: (how: DistributeHow) => void;
  onOrder: (to: OrderTo) => void;
  /** Whether the selected parts can be made a group, and whether any of them is in one. */
  canGroup: boolean;
  canUngroup: boolean;
  /** How many parts of the drawing are locked. */
  locked: number;
  onGroup: () => void;
  onUngroup: () => void;
  onLock: () => void;
  onUnlockAll: () => void;
}

export function ArrangeBar({ count, onAlign, onDistribute, onOrder, canGroup, canUngroup, locked, onGroup, onUngroup, onLock, onUnlockAll }: ArrangeBarProps) {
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
      <span className="ilp-arrange-set" role="group" aria-label="Group and lock">
        <button type="button" className="ilp-arrange-btn" aria-label="Group the selected parts (Ctrl+G)" title={canGroup ? 'Group: the selected parts are chosen, moved, resized and copied together (Ctrl+G)' : 'Group (Ctrl+G). Select two or more parts first'} disabled={!canGroup} data-testid="arrange-group" onClick={onGroup}>
          <Icon>
            <rect x="1.5" y="1.5" width="13" height="13" rx="1.2" strokeDasharray="2 1.7" />
            {bar(4, 4, 4.5, 4.5)}
            {bar(7.5, 7.5, 4.5, 4.5)}
          </Icon>
        </button>
        <button type="button" className="ilp-arrange-btn" aria-label="Ungroup (Ctrl+Shift+G)" title={canUngroup ? 'Ungroup: every part of the group is on its own again (Ctrl+Shift+G)' : 'Ungroup (Ctrl+Shift+G). Select a group first'} disabled={!canUngroup} data-testid="arrange-ungroup" onClick={onUngroup}>
          <Icon>
            {bar(2, 2, 5, 5)}
            {bar(9, 9, 5, 5)}
            <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4" />
          </Icon>
        </button>
        <button type="button" className="ilp-arrange-btn" aria-label="Lock the selected parts (Ctrl+2)" title={count ? 'Lock: the selected parts stay where they are, and a click goes through them (Ctrl+2). Unlock them in the list of parts' : 'Lock (Ctrl+2). Select a part first'} disabled={count === 0} data-testid="arrange-lock" onClick={onLock}>
          <Icon>
            <rect x="3.5" y="7.5" width="9" height="6.5" rx="1.2" fill="currentColor" fillOpacity="0.28" />
            <path d="M5.5 7.5V5.3a2.5 2.5 0 0 1 5 0v2.2" />
          </Icon>
        </button>
        <button type="button" className="ilp-arrange-btn" aria-label="Unlock every locked part (Ctrl+Alt+2)" title={locked ? `Unlock all: ${locked} locked part${locked === 1 ? '' : 's'} can be moved again (Ctrl+Alt+2)` : 'Unlock all (Ctrl+Alt+2). Nothing is locked'} disabled={locked === 0} data-testid="arrange-unlock-all" onClick={onUnlockAll}>
          <Icon>
            <rect x="3.5" y="7.5" width="9" height="6.5" rx="1.2" />
            <path d="M5.5 7.5V5.3a2.5 2.5 0 0 1 4.6-1.3" />
          </Icon>
        </button>
      </span>
    </span>
  );
}
