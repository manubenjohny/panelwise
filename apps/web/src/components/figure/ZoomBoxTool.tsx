/**
 * Zoom insets on a picture: the boxes on the picture page (drag the region or its corner, drag
 * the enlarged copy or its corner) and the card that sets where the copy goes, its size, colour,
 * frame, connector lines and label.
 *
 * The enlarged copy is the picture's own pixels drawn larger (no resampling) at the region's
 * proportions, so it is never stretched and exports stay lossless.
 */
import { useMemo, useState, type PointerEvent } from 'react';
import {
  ZOOM_COLOURS,
  ZOOM_DEFAULT_BORDER_PT,
  ZOOM_DEFAULT_COLOR,
  ZOOM_DEFAULT_SIZE,
  describeZoomMagnification,
  dragZoomInset,
  figurePanelContentRect,
  figureTypography,
  isSplitChannelView,
  layoutImagePanel,
  layoutSplitView,
  pictureComposite,
  workspaceAssetSize,
  zoomInsetGeometry,
  zoomInsetHandleCorner,
  type ImageZoomInset,
  type ImagePanelContent,
  type ImagePanelLayout,
  type LayoutSpec,
  type WorkspaceAsset,
  type ZoomDragPart,
} from '@sigcurve/stat-core';
import { Check, NumberInput, Row, Segmented, TextInput } from './panelFields';

// ---------------------------------------------------------------------------
// Boxes on the picture page
// ---------------------------------------------------------------------------

interface ZoomDrag {
  zoomId: string;
  part: ZoomDragPart;
  orig: ImageZoomInset;
  startX: number;
  startY: number;
  moved: boolean;
}

const PART_CURSOR: Record<ZoomDragPart, string> = {
  region: 'move',
  'region-corner': 'nwse-resize',
  inset: 'move',
  'inset-corner': 'nwse-resize',
};

const PART_TIP: Record<ZoomDragPart, string> = {
  region: 'Drag to move the zoomed region; click to edit',
  'region-corner': 'Drag to resize the zoomed region',
  inset: 'Drag to move the enlarged copy; click to edit',
  'inset-corner': 'Drag to resize the enlarged copy',
};

/**
 * Handles of every zoom inset, in the page's overlay (mm units). `zooms` is what is drawn (live
 * while dragging); `onLive` sends the dragged state (null when done), `onCommit` the result.
 */
export function ZoomOverlay({
  zooms,
  geo,
  pxPerMm,
  activeId,
  interactive,
  onActivate,
  onLive,
  onCommit,
}: {
  zooms: readonly ImageZoomInset[];
  geo: ImagePanelLayout;
  pxPerMm: number;
  activeId: string | null;
  interactive: boolean;
  onActivate: (id: string) => void;
  onLive: (zooms: ImageZoomInset[] | null) => void;
  onCommit: (zooms: ImageZoomInset[], summary: string) => void;
}) {
  const [drag, setDrag] = useState<ZoomDrag | null>(null);
  const base = drag ? zooms.map((z) => (z.id === drag.zoomId ? drag.orig : z)) : zooms;
  const sw = 1.3 / pxPerMm;
  const knob = 10 / pxPerMm;

  const events = (zoom: ImageZoomInset, part: ZoomDragPart) =>
    interactive
      ? {
          onPointerDown: (ev: PointerEvent<SVGElement>) => {
            if (ev.button !== 0) return;
            ev.stopPropagation();
            try {
              ev.currentTarget.setPointerCapture(ev.pointerId);
            } catch {
              // ignore synthetic pointer events
            }
            onActivate(zoom.id);
            const orig = base.find((z) => z.id === zoom.id) ?? zoom;
            setDrag({ zoomId: zoom.id, part, orig, startX: ev.clientX, startY: ev.clientY, moved: false });
          },
          onPointerMove: (ev: PointerEvent<SVGElement>) => {
            if (!drag || drag.zoomId !== zoom.id || drag.part !== part) return;
            ev.stopPropagation();
            const dx = (ev.clientX - drag.startX) / pxPerMm;
            const dy = (ev.clientY - drag.startY) / pxPerMm;
            const moved = drag.moved || Math.hypot(dx, dy) * pxPerMm > 3;
            if (moved !== drag.moved) setDrag({ ...drag, moved });
            if (moved) onLive(base.map((z) => (z.id === drag.zoomId ? dragZoomInset(drag.orig, part, geo, dx, dy) : z)));
          },
          onPointerUp: (ev: PointerEvent<SVGElement>) => {
            ev.stopPropagation();
            const d = drag;
            setDrag(null);
            onLive(null);
            if (!d || !d.moved) return;
            const dx = (ev.clientX - d.startX) / pxPerMm;
            const dy = (ev.clientY - d.startY) / pxPerMm;
            const next = base.map((z) => (z.id === d.zoomId ? dragZoomInset(d.orig, d.part, geo, dx, dy) : z));
            const what = d.part.startsWith('region') ? 'zoomed region' : 'enlarged copy';
            onCommit(next, d.part.endsWith('corner') ? `Resized ${what}` : `Moved ${what}`);
          },
          onPointerCancel: () => {
            setDrag(null);
            onLive(null);
          },
        }
      : {};

  return (
    <g data-testid="picture-zooms">
      {zooms.map((zoom) => {
        const g = zoomInsetGeometry(zoom, geo);
        if (!g) return null;
        const active = activeId === zoom.id;
        const pe = interactive ? 'all' : 'none';
        const hc = zoomInsetHandleCorner(zoom);
        const outline = (r: { x: number; y: number; w: number; h: number }, testId: string, part: ZoomDragPart) => (
          <rect
            data-testid={testId}
            data-zoom={zoom.id}
            x={r.x}
            y={r.y}
            width={Math.max(0, r.w)}
            height={Math.max(0, r.h)}
            fill="transparent"
            stroke={active ? 'var(--accent)' : 'rgba(29, 78, 216, 0.35)'}
            strokeWidth={sw}
            strokeDasharray={active ? undefined : `${4 / pxPerMm} ${3 / pxPerMm}`}
            style={{ cursor: PART_CURSOR[part], pointerEvents: pe }}
            {...events(zoom, part)}
          >
            <title>{PART_TIP[part]}</title>
          </rect>
        );
        const corner = (x: number, y: number, testId: string, part: ZoomDragPart) => (
          <rect
            data-testid={testId}
            data-zoom={zoom.id}
            x={x - knob / 2}
            y={y - knob / 2}
            width={knob}
            height={knob}
            fill="#FFFFFF"
            stroke="var(--accent)"
            strokeWidth={sw}
            style={{ cursor: hc.cx === hc.cy || part === 'region-corner' ? 'nwse-resize' : 'nesw-resize', pointerEvents: pe }}
            {...events(zoom, part)}
          >
            <title>{PART_TIP[part]}</title>
          </rect>
        );
        return (
          <g key={zoom.id}>
            {outline(g.region, 'picture-zoom-region', 'region')}
            {outline(g.inset, 'picture-zoom-inset', 'inset')}
            {active && interactive && (
              <>
                {corner(g.region.x + g.region.w, g.region.y + g.region.h, 'picture-zoom-region-corner', 'region-corner')}
                {corner(g.inset.x + hc.cx * g.inset.w, g.inset.y + hc.cy * g.inset.h, 'picture-zoom-inset-corner', 'inset-corner')}
              </>
            )}
          </g>
        );
      })}
    </g>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

const PLACEMENTS: Array<{ id: NonNullable<ImageZoomInset['placement']>; label: string }> = [
  { id: 'top_right', label: 'Top right' },
  { id: 'top_left', label: 'Top left' },
  { id: 'bottom_right', label: 'Bottom right' },
  { id: 'bottom_left', label: 'Bottom left' },
  { id: 'custom', label: 'Where dragged' },
];

/** The picture as laid out in its panel (the merge tile of a split view), for zoom geometry. */
export function usePictureLayoutForZoom(
  layout: LayoutSpec | undefined,
  panelId: string | undefined,
  content: ImagePanelContent,
  assets: readonly WorkspaceAsset[],
): ImagePanelLayout | null {
  return useMemo(() => {
    const panel = layout?.panels.find((p) => p.id === panelId);
    if (!layout || !panel) return null;
    const ws = { assets: [...assets] };
    const composite = pictureComposite(content, workspaceAssetSize(ws));
    if (!composite) return null;
    const typo = figureTypography(layout);
    const rect = figurePanelContentRect(layout, panel);
    if (isSplitChannelView(content)) {
      const tiles = layoutSplitView(content, composite.widthPx, composite.heightPx, { x: 0, y: 0, w: rect.w, h: rect.h }, typo);
      return (tiles.find((t) => t.tile.kind === 'merge') ?? tiles[0])?.layout ?? null;
    }
    return layoutImagePanel(content, composite.widthPx, composite.heightPx, rect.w, rect.h, typo);
  }, [layout, panelId, content, assets]);
}

export interface ZoomInsetsEditorProps {
  content: ImagePanelContent;
  onChange: (zooms: ImageZoomInset[], summary: string) => void;
  activeId: string | null;
  onActiveChange: (id: string | null) => void;
  /** The picture as laid out (for the enlargement shown next to each zoom). */
  geo?: ImagePanelLayout | null;
}

/** List of zoom insets with the settings of the one selected. */
export function ZoomInsetsEditor({ content, onChange, activeId, onActiveChange, geo }: ZoomInsetsEditorProps) {
  const list = content.zooms ?? [];
  const replace = (z: ImageZoomInset, summary: string) => onChange(list.map((x) => (x.id === z.id ? z : x)), summary);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="zoom-insets-editor">
      <div className="sc-field-label">Zoom insets</div>
      {list.length === 0 && (
        <div className="sc-section-muted" style={{ fontSize: 11 }}>
          Choose Zoom box above the picture and drag across a region to show it enlarged.
        </div>
      )}
      {list.map((z, i) => {
        const isOpen = activeId === z.id;
        const g = geo ? zoomInsetGeometry(z, geo) : null;
        const mag = describeZoomMagnification(g);
        const color = (z.color ?? ZOOM_DEFAULT_COLOR).toUpperCase();
        return (
          <div
            key={z.id}
            data-testid={`zoom-item-${i + 1}`}
            data-zoom={z.id}
            style={{ border: '1px solid var(--edge)', borderRadius: 6, padding: '3px 6px', display: 'flex', flexDirection: 'column', gap: 5 }}
          >
            <div className="sc-spread" style={{ gap: 4 }}>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                aria-expanded={isOpen}
                style={{ flex: 1, justifyContent: 'flex-start', minWidth: 0 }}
                onClick={() => onActiveChange(isOpen ? null : z.id)}
              >
                <span aria-hidden="true" style={{ width: 10, display: 'inline-block' }}>
                  {isOpen ? '▾' : '▸'}
                </span>
                <span style={{ fontWeight: 600 }}>Zoom {z.label?.trim() ? `“${z.label.trim()}”` : i + 1}</span>
                <span style={{ color: 'var(--mute)', marginLeft: 6 }}>{g ? `${mag} on the page` : 'outside the crop'}</span>
              </button>
              <button
                type="button"
                className="sc-btn sc-btn-ghost sc-btn-sm"
                aria-label="Remove zoom inset"
                data-testid="zoom-remove"
                title="Remove this zoom inset"
                onClick={() => {
                  onChange(
                    list.filter((x) => x.id !== z.id),
                    'Removed zoom inset',
                  );
                  if (isOpen) onActiveChange(null);
                }}
              >
                ×
              </button>
            </div>
            {isOpen && (
              <>
                <Row label="Enlarged copy">
                  <select
                    className="sc-select"
                    aria-label="Where the enlarged copy goes"
                    data-testid="zoom-placement"
                    value={z.placement ?? 'top_right'}
                    onChange={(e) => {
                      const placement = e.target.value as NonNullable<ImageZoomInset['placement']>;
                      // "Where dragged" starts from where the copy is now.
                      if (placement === 'custom' && g && geo) {
                        const d = geo.dest;
                        replace(
                          {
                            ...z,
                            placement,
                            cx: Math.round(((g.inset.x + g.inset.w / 2 - d.x) / d.w) * 10000) / 10000,
                            cy: Math.round(((g.inset.y + g.inset.h / 2 - d.y) / d.h) * 10000) / 10000,
                          },
                          'Moved enlarged copy',
                        );
                      } else replace({ ...z, placement }, 'Moved enlarged copy');
                    }}
                  >
                    {PLACEMENTS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row label="Width (% of picture)">
                  <NumberInput
                    value={Math.round((z.size ?? ZOOM_DEFAULT_SIZE) * 100)}
                    min={5}
                    max={100}
                    step={1}
                    ariaLabel="Width of the enlarged copy, percent of the picture width"
                    testId="zoom-size"
                    onCommit={(v) => replace({ ...z, size: Math.max(0.05, Math.min(1, (v ?? ZOOM_DEFAULT_SIZE * 100) / 100)) }, 'Resized enlarged copy')}
                  />
                </Row>
                <Row label="Colour">
                  <Segmented
                    label="Zoom frame colour"
                    value={ZOOM_COLOURS.some((c) => c.id === color) ? color : ZOOM_DEFAULT_COLOR}
                    options={ZOOM_COLOURS.map((c) => ({ id: c.id, label: c.label }))}
                    onChange={(c) => replace({ ...z, color: c === ZOOM_DEFAULT_COLOR ? undefined : c }, 'Changed zoom colour')}
                  />
                </Row>
                <Row label="Frame (pt)">
                  <NumberInput
                    value={z.borderPt ?? ZOOM_DEFAULT_BORDER_PT}
                    min={0}
                    max={4}
                    step={0.25}
                    ariaLabel="Frame width in points"
                    testId="zoom-border"
                    onCommit={(v) => replace({ ...z, borderPt: v === undefined ? undefined : v }, 'Changed zoom frame')}
                  />
                </Row>
                <Check
                  checked={z.connectors !== false}
                  label="Lines to the enlarged copy"
                  testId="zoom-connectors"
                  onChange={(on) => replace({ ...z, connectors: on ? undefined : false }, on ? 'Added zoom lines' : 'Removed zoom lines')}
                />
                <Row label="Label">
                  <TextInput
                    value={z.label ?? ''}
                    placeholder="e.g. i"
                    ariaLabel="Label in the enlarged copy"
                    testId="zoom-label"
                    onCommit={(v) => replace({ ...z, label: v.trim() ? v : undefined }, 'Changed zoom label')}
                  />
                </Row>
                <div className="sc-section-muted" style={{ fontSize: 10.5 }}>
                  The enlarged copy shows the picture's own pixels, at the region's proportions.
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
