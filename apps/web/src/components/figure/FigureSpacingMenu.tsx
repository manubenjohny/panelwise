/**
 * Spacing popover: page margins, the gap between panels, space for panel letters, and a
 * rows × columns grid that may leave cells empty.
 */
import { useState } from 'react';
import type { LayoutSpec } from '@sigcurve/stat-core';

type Margins = LayoutSpec['marginMm'];

function NumberField({
  label,
  value,
  min = 0,
  max = 40,
  step = 0.5,
  onCommit,
  testId,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onCommit: (v: number) => void;
  testId?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = Number(draft);
    setDraft(null);
    if (Number.isFinite(v)) onCommit(Math.max(min, Math.min(max, Math.round(v * 1000) / 1000)));
  };
  return (
    <label className="sc-field-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 64px 24px' }}>
      <span className="sc-field-label">{label}</span>
      <input
        type="number"
        className="sc-input"
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={draft ?? String(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
      />
      <span className="sc-field-unit" style={{ fontSize: 11, color: 'var(--mute)' }}>
        mm
      </span>
    </label>
  );
}

export interface FigureSpacingMenuProps {
  layout: LayoutSpec;
  onMargins: (m: Margins) => void;
  onGap: (gapMm: number) => void;
  onReserveLabelSpace: (on: boolean) => void;
  /** Extra space (mm) under panel letters and titles. */
  onLabelPadding: (mm: number) => void;
  onGrid: (rows: number, cols: number) => void;
  onKeepBoxy?: (on: boolean) => void;
}

export function FigureSpacingMenu({ layout, onMargins, onGap, onReserveLabelSpace, onLabelPadding, onGrid, onKeepBoxy }: FigureSpacingMenuProps) {
  const m = layout.marginMm;
  const [rows, setRows] = useState(2);
  const [cols, setCols] = useState(2);
  const [hover, setHover] = useState<{ r: number; c: number } | null>(null);
  const shown = hover ?? { r: rows, c: cols };
  return (
    <div
      className="sc-popover-menu"
      role="dialog"
      aria-label="Figure spacing"
      data-testid="figure-spacing-menu"
      style={{ width: 252, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}
    >
      <div style={{ fontSize: 12, fontWeight: 600 }}>Margins</div>
      <NumberField label="Top" value={m.top} onCommit={(v) => onMargins({ ...m, top: v })} testId="figure-margin-top" />
      <NumberField label="Bottom" value={m.bottom} onCommit={(v) => onMargins({ ...m, bottom: v })} />
      <NumberField label="Left" value={m.left} onCommit={(v) => onMargins({ ...m, left: v })} />
      <NumberField label="Right" value={m.right} onCommit={(v) => onMargins({ ...m, right: v })} />
      <div className="sc-popover-sep" />
      <NumberField
        label="Gap between panels"
        value={layout.gapMm ?? 4}
        max={30}
        onCommit={onGap}
        testId="figure-gap"
      />
      <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
        <input
          type="checkbox"
          checked={layout.reserveLabelSpace === true}
          onChange={(e) => onReserveLabelSpace(e.target.checked)}
          data-testid="figure-reserve-label-space"
        />
        <span>Keep space above panels for letters</span>
      </label>
      <div title="More room between a panel's letter or title and what the panel shows. Applies wherever a panel keeps space for them: pictures and drawings always, graphs with a title or with the box above ticked. The panels stay where they are; their content gives up the space.">
        <NumberField
          label="Space below letters and titles"
          value={layout.labelPaddingMm ?? 0}
          max={20}
          onCommit={onLabelPadding}
          testId="figure-label-padding"
        />
      </div>
      {onKeepBoxy && (
        <label className="sc-row" style={{ gap: 6, fontSize: 12, alignItems: 'flex-start' }} title="When a picture is added or labels are put around it, size its panel to fit and even out the rows. Cropping never changes the size of other panels.">
          <input
            type="checkbox"
            checked={layout.keepBoxy !== false}
            onChange={(e) => onKeepBoxy(e.target.checked)}
            data-testid="figure-keep-boxy"
            style={{ marginTop: 2 }}
          />
          <span>Even out the rows when pictures are added or labelled</span>
        </label>
      )}
      <div className="sc-popover-sep" />
      <div className="sc-spread">
        <span style={{ fontSize: 12, fontWeight: 600 }}>Grid</span>
        <span className="sc-mono" style={{ fontSize: 11, color: 'var(--mute)' }}>
          {shown.r} rows × {shown.c} columns
        </span>
      </div>
      <div
        role="grid"
        aria-label="Choose rows and columns"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 18px)', gap: 3 }}
        onMouseLeave={() => setHover(null)}
      >
        {Array.from({ length: 25 }, (_, i) => {
          const r = Math.floor(i / 5) + 1;
          const c = (i % 5) + 1;
          const on = r <= shown.r && c <= shown.c;
          return (
            <button
              key={i}
              type="button"
              aria-label={`${r} rows by ${c} columns`}
              data-testid={`figure-grid-${r}x${c}`}
              onMouseEnter={() => setHover({ r, c })}
              onClick={() => {
                setRows(r);
                setCols(c);
                onGrid(r, c);
              }}
              style={{
                width: 18,
                height: 14,
                padding: 0,
                borderRadius: 2,
                border: `1px solid ${on ? 'var(--mute)' : 'var(--line)'}`,
                background: on ? 'var(--line)' : 'transparent',
                cursor: 'pointer',
              }}
            />
          );
        })}
      </div>
      <div className="sc-section-muted" style={{ fontSize: 11 }}>
        Cells without a panel stay empty so you can add pictures or text later.
      </div>
    </div>
  );
}
