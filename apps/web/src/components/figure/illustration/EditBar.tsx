/**
 * Select all, cut, copy, paste and duplicate for the parts of a drawing: as buttons in the bar above the page, and as the
 * menu of a right click on the page.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const ICONS = {
  all: <><rect x="1.8" y="1.8" width="12.4" height="12.4" rx="1.2" strokeDasharray="2.2 1.9" /><rect x="4.3" y="4.3" width="3.4" height="3.4" rx="0.6" fill="currentColor" stroke="none" /><rect x="8.3" y="8.3" width="3.4" height="3.4" rx="0.6" fill="currentColor" stroke="none" /></>,
  cut: <><circle cx="4" cy="12" r="1.9" /><circle cx="12" cy="12" r="1.9" /><path d="M5.1 10.5 11 2.2M10.9 10.5 5 2.2" /></>,
  copy: <><rect x="5.5" y="5.5" width="8" height="8.5" rx="1.2" /><path d="M10.5 5.5V3.2A1.2 1.2 0 0 0 9.3 2H3.7a1.2 1.2 0 0 0-1.2 1.2v6.1a1.2 1.2 0 0 0 1.2 1.2h1.8" /></>,
  paste: <><rect x="3" y="3" width="10" height="11" rx="1.2" /><path d="M6 3V2h4v1.9H6zM5.5 7.5h5M5.5 10.5h3.4" /></>,
  points: <><path d="M3.5 12.5C4 6.5 7 3.8 12.5 3.5" /><rect x="1.8" y="10.8" width="3.4" height="3.4" fill="currentColor" stroke="none" /><rect x="10.8" y="1.8" width="3.4" height="3.4" fill="currentColor" stroke="none" /></>,
  duplicate: <><rect x="2" y="2" width="8" height="8" rx="1.2" /><rect x="6" y="6" width="8" height="8" rx="1.2" fill="currentColor" fillOpacity="0.28" /><path d="M10 8.2v3.6M8.2 10h3.6" /></>,
};

export interface EditActions {
  onCut: () => void;
  onCopy: () => void;
  onPaste: () => void;
  onDuplicate: () => void;
}

export function EditBar({ count, canSelect, canPaste, onSelectAll, onCut, onCopy, onPaste, onDuplicate }: EditActions & { /** How many parts are selected. */ count: number; /** How many parts can be selected. */ canSelect: number; canPaste: boolean; onSelectAll: () => void }) {
  const none = count ? '' : '. Select a part first';
  const button = (id: keyof typeof ICONS, name: string, title: string, disabled: boolean, onClick: () => void) => (
    <button type="button" className="ilp-arrange-btn ilp-math-btn" title={title} disabled={disabled} data-testid={`drawing-edit-${id}`} onClick={onClick}>
      <Icon>{ICONS[id]}</Icon>
      {name}
    </button>
  );
  return (
    <span className="ilp-group" role="group" aria-label="Cut, copy, paste and duplicate" data-testid="drawing-edit">
      <span className="ilp-arrange-set">
        {button('all', 'Select all', canSelect ? 'Selects every part, to move, resize, copy or group them together (Ctrl+A). Parts that are locked or hidden are left out' : 'Select all (Ctrl+A). There is nothing to select yet', canSelect === 0, onSelectAll)}
      </span>
      <span className="ilp-arrange-set">
        {button('cut', 'Cut', `Cut the selected parts, to paste them elsewhere (Ctrl+X)${none}`, count === 0, onCut)}
        {button('copy', 'Copy', `Copy the selected parts (Ctrl+C)${none}`, count === 0, onCopy)}
        {button('paste', 'Paste', canPaste ? 'Paste what was copied, here or in another drawing (Ctrl+V)' : 'Paste (Ctrl+V). Nothing has been copied yet', !canPaste, onPaste)}
        {button('duplicate', 'Duplicate', `A second one of each selected part, a little to the right and down (Ctrl+D)${none}`, count === 0, onDuplicate)}
      </span>
    </span>
  );
}

/** "Edit points" of the one selected part: whether it is on, and whether the part has points. It stands with the shape math. */
export function PointsButton({ on, can, why, onToggle }: { on: boolean; can: boolean; why?: string; onToggle: () => void }) {
  return (
    <span className="ilp-group">
      <span className="ilp-arrange-set">
        <button
          type="button"
          className={`ilp-arrange-btn ilp-math-btn${on ? ' on' : ''}`}
          aria-pressed={on}
          title={on ? 'Ends editing points (Esc)' : can ? 'Shows the points of the selected shape or line: move, add and delete them, bend its sides, round its corners. A double-click on a shape does the same' : `Edit points. ${why ?? ''}`}
          disabled={!on && !can}
          data-testid="drawing-edit-points"
          onClick={onToggle}
        >
          <Icon>{ICONS.points}</Icon>
          Edit points
        </button>
      </span>
    </span>
  );
}

export interface PartMenuItem {
  id: string;
  name: string;
  /** The keys that do the same. */
  keys?: string;
  disabled?: boolean;
  /** A line above it. */
  apart?: boolean;
  onPick: () => void;
}

/** The menu of a right click on the page. A click beside it closes it; so does Esc, which the page listens for. */
export function PartMenu({ x, y, title, items, onClose }: { x: number; y: number; title: string; items: readonly PartMenuItem[]; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: x, top: y });
  // near the right or lower edge of the window it opens to the other side of the pointer
  useLayoutEffect(() => {
    const b = box.current?.getBoundingClientRect?.();
    if (!b || typeof window === 'undefined') return;
    setAt({ left: Math.max(4, x + b.width > window.innerWidth - 4 ? x - b.width : x), top: Math.max(4, y + b.height > window.innerHeight - 4 ? y - b.height : y) });
  }, [x, y]);
  return (
    <div
      className="ilp-menu-back"
      data-testid="drawing-menu-back"
      onPointerDown={onClose}
      onContextMenu={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div ref={box} className="sc-context-menu" role="menu" aria-label={title} data-testid="drawing-menu" style={{ left: at.left, top: at.top, minWidth: 190 }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="sc-popover-label">{title}</div>
        {items.map((i) => (
          <div key={i.id} role="none">
            {i.apart && <div className="sc-popover-sep" />}
            <button
              type="button"
              role="menuitem"
              className="sc-context-item"
              disabled={i.disabled}
              data-testid={`drawing-menu-${i.id}`}
              onClick={() => {
                onClose();
                i.onPick();
              }}
            >
              <span>{i.name}</span>
              {i.keys && <span className="ilp-menu-keys">{i.keys}</span>}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
