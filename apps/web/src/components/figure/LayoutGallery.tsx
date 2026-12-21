/**
 * Layout gallery: thumbnails of figure arrangements. Templates that fit the current number
 * of panels come first; hovering one previews it on the artboard, clicking applies it.
 */
import { useMemo } from 'react';
import {
  findLayoutTemplate,
  layoutTemplatesForCount,
  type FigureLayoutTemplate,
} from '@sigcurve/stat-core';

const THUMB_W = 54;

function TemplateThumb({ template, count }: { template: FigureLayoutTemplate; count: number }) {
  const h = Math.max(22, Math.min(64, Math.round(THUMB_W * template.aspect)));
  const pad = 2;
  const gap = 2;
  const cols = template.cols;
  const rows = template.rows;
  const usableW = THUMB_W - 2 * pad - (cols.length - 1) * gap;
  const usableH = h - 2 * pad - (rows.length - 1) * gap;
  const cs = cols.reduce((a, b) => a + b, 0);
  const rs = rows.reduce((a, b) => a + b, 0);
  const colW = cols.map((c) => (c / cs) * usableW);
  const rowH = rows.map((r) => (r / rs) * usableH);
  const colX = colW.map((_, i) => pad + colW.slice(0, i).reduce((a, b) => a + b, 0) + i * gap);
  const rowY = rowH.map((_, i) => pad + rowH.slice(0, i).reduce((a, b) => a + b, 0) + i * gap);
  return (
    <svg width={THUMB_W} height={h} viewBox={`0 0 ${THUMB_W} ${h}`} aria-hidden style={{ display: 'block' }}>
      {template.cells.map((c, i) => {
        const span = (arr: number[], from: number, n: number) => arr.slice(from, from + n).reduce((a, b) => a + b, 0);
        const w = span(colW, c.col, c.colSpan ?? 1) + ((c.colSpan ?? 1) - 1) * gap;
        const ch = span(rowH, c.row, c.rowSpan ?? 1) + ((c.rowSpan ?? 1) - 1) * gap;
        const filled = i < count;
        return (
          <rect
            key={i}
            x={colX[c.col] + 0.5}
            y={rowY[c.row] + 0.5}
            width={Math.max(1, w - 1)}
            height={Math.max(1, ch - 1)}
            fill={filled ? 'var(--line, #e4e4e7)' : 'none'}
            stroke="var(--mute, #8a8a93)"
            strokeWidth={0.8}
            strokeDasharray={filled ? undefined : '2 1.5'}
          />
        );
      })}
    </svg>
  );
}

export interface LayoutGalleryProps {
  /** Number of panels the layout should hold (graphs, pictures, diagrams). */
  panelCount: number;
  currentTemplateId?: string;
  recentTemplateIds?: string[];
  onPreview: (template: FigureLayoutTemplate | null) => void;
  onApply: (template: FigureLayoutTemplate) => void;
  onFreeLayout?: () => void;
}

export function LayoutGallery({
  panelCount,
  currentTemplateId,
  recentTemplateIds,
  onPreview,
  onApply,
  onFreeLayout,
}: LayoutGalleryProps) {
  const ordered = useMemo(() => layoutTemplatesForCount(panelCount), [panelCount]);
  const fitting = ordered.filter((t) => t.cells.length === Math.max(1, panelCount));
  const roomier = ordered.filter((t) => t.cells.length > Math.max(1, panelCount));
  const smaller = ordered.filter((t) => t.cells.length < Math.max(1, panelCount));
  const recent = (recentTemplateIds ?? [])
    .map((id) => findLayoutTemplate(id.replace(/\*$/, '')))
    .filter((t): t is FigureLayoutTemplate => Boolean(t))
    .slice(0, 4);

  const tile = (t: FigureLayoutTemplate) => {
    const active = currentTemplateId?.replace(/\*$/, '') === t.id;
    const spare = t.cells.length - panelCount;
    const note =
      spare === 0 ? `${t.cells.length} panels` : spare > 0 ? `${spare} empty` : `${-spare} set aside`;
    return (
      <button
        key={t.id}
        type="button"
        role="menuitem"
        data-testid={`layout-template-${t.id}`}
        title={`${t.name}: ${note}`}
        aria-pressed={active}
        onMouseEnter={() => onPreview(t)}
        onFocus={() => onPreview(t)}
        onMouseLeave={() => onPreview(null)}
        onBlur={() => onPreview(null)}
        onClick={() => onApply(t)}
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 3,
          minWidth: 0,
          padding: 5,
          background: 'transparent',
          border: `1px solid ${active ? 'var(--accent)' : 'var(--line)'}`,
          borderRadius: 4,
          cursor: 'pointer',
          color: 'var(--text)',
        }}
      >
        <TemplateThumb template={t} count={panelCount} />
        <span style={{ fontSize: 10.5, lineHeight: 1.2, color: 'var(--mute)', textAlign: 'center', overflowWrap: 'anywhere' }}>{t.name}</span>
      </button>
    );
  };

  const section = (label: string, items: FigureLayoutTemplate[]) =>
    items.length === 0 ? null : (
      <div style={{ marginBottom: 8 }}>
        <div className="sc-popover-label" style={{ padding: '0 0 4px' }}>
          {label}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 5 }}>
          {items.map(tile)}
        </div>
      </div>
    );

  return (
    <div
      className="sc-popover-menu"
      role="menu"
      data-testid="layout-gallery"
      style={{ width: 316, maxHeight: 420, overflowY: 'auto', padding: 10 }}
      onMouseLeave={() => onPreview(null)}
    >
      <div className="sc-spread" style={{ marginBottom: 8 }}>
        <span style={{ fontSize: 12, fontWeight: 600 }}>Layout</span>
        <span className="sc-section-muted" style={{ fontSize: 11 }}>
          {panelCount} {panelCount === 1 ? 'panel' : 'panels'}
        </span>
      </div>
      {section('Recent', recent)}
      {section(`For ${panelCount} ${panelCount === 1 ? 'panel' : 'panels'}`, fitting)}
      {section('With room to add', roomier)}
      {section('Fewer cells (extra panels set aside)', smaller)}
      {onFreeLayout && currentTemplateId && (
        <button type="button" className="sc-popover-item" onClick={onFreeLayout} data-testid="layout-free">
          <span>Free arrangement</span>
          <span className="sc-section-muted" style={{ fontSize: 10.5 }}>
            keep positions
          </span>
        </button>
      )}
    </div>
  );
}
