/** The eight resize handles of the selected figure panel, drawn in the page's millimetres. */
import type { PointerEvent } from 'react';
import { PANEL_RESIZE_HANDLES, type PanelResizeHandle } from '@sigcurve/stat-core';

const CURSOR: Record<PanelResizeHandle, string> = {
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
};

const CORNER = 2.6;
/** Thickness of the strip along an edge that can be dragged. */
const EDGE = 1.8;

export function PanelResizeHandles({
  box,
  panelId,
  onStart,
  stretchSides = false,
}: {
  box: { xMm: number; yMm: number; widthMm: number; heightMm: number };
  panelId: string;
  onStart: (ev: PointerEvent<SVGElement>, handle: PanelResizeHandle) => void;
  /** A drawing: its sides stretch it one way, its corners keep its shape. */
  stretchSides?: boolean;
}) {
  const { xMm: x, yMm: y, widthMm: w, heightMm: h } = box;
  // A small panel keeps room in its middle for moving it.
  const corner = Math.min(CORNER, Math.max(1.2, Math.min(w, h) / 4));
  const at = (handle: PanelResizeHandle) => ({
    cx: handle.includes('w') ? x : handle.includes('e') ? x + w : x + w / 2,
    cy: handle.includes('n') ? y : handle.includes('s') ? y + h : y + h / 2,
  });
  // Corners last, so they win where they meet an edge.
  const order = [...PANEL_RESIZE_HANDLES].sort((a, b) => a.length - b.length);
  return (
    <g data-testid="composer-resize-handles" data-finger="">
      {order.map((handle) => {
        const { cx, cy } = at(handle);
        const common = {
          className: 'sc-overlay-hit',
          'data-testid': handle === 'se' ? `composer-resize-${panelId}` : `composer-resize-${handle}-${panelId}`,
          style: { cursor: CURSOR[handle] },
          onPointerDown: (ev: PointerEvent<SVGElement>) => onStart(ev, handle),
        };
        if (handle.length === 2) {
          return (
            <rect key={handle} {...common} x={cx - corner / 2} y={cy - corner / 2} width={corner} height={corner} rx={0.4} fill="#ffffff" stroke="var(--accent)" strokeWidth={0.45}>
              {stretchSides && <title>Drag to make the drawing larger or smaller in its shape</title>}
            </rect>
          );
        }
        const along = handle === 'n' || handle === 's';
        const thick = Math.min(EDGE, corner);
        const pill = Math.min(5, (along ? w : h) / 3);
        return (
          <g key={handle}>
            <rect
              {...common}
              x={along ? x : cx - thick / 2}
              y={along ? cy - thick / 2 : y}
              width={along ? w : thick}
              height={along ? thick : h}
              fill="transparent"
              stroke="none"
            >
              {stretchSides && <title>{along ? 'Drag to stretch the drawing up or down; text, lines and symbols keep their size' : 'Drag to stretch the drawing sideways; text, lines and symbols keep their size'}</title>}
            </rect>
            <rect
              x={cx - (along ? pill : 1) / 2}
              y={cy - (along ? 1 : pill) / 2}
              width={along ? pill : 1}
              height={along ? 1 : pill}
              rx={0.5}
              fill="#ffffff"
              stroke="var(--accent)"
              strokeWidth={0.35}
              pointerEvents="none"
            />
          </g>
        );
      })}
    </g>
  );
}
