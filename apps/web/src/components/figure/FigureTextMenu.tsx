/**
 * The text of a figure: its font and its text size, on a button that says what they are. They hold for the
 * titles of panels, text panels, labels on pictures and in drawings, and every graph that has no font or
 * size of its own. Also the list of fonts as a field for one text (`FontField`).
 */
import { useEffect, useRef, useState } from 'react';
import { FIGURE_FONTS, FIGURE_TEXT_SIZE_PT, figureFontId, figureFontName, figureTypography, type LayoutSpec } from '@sigcurve/stat-core';

/** A choice of font for one text: "As the figure" (its own font taken away) or one of the three fonts. */
export function FontField({
  value,
  figureFont,
  onChange,
  ariaLabel,
  testId,
  className = 'sc-input',
}: {
  /** The font of this text, when it has its own. */
  value: string | undefined;
  /** The font of the figure, named in the first choice. Absent: the first choice says "As the figure". */
  figureFont?: string;
  onChange: (family: string | undefined) => void;
  ariaLabel: string;
  testId?: string;
  className?: string;
}) {
  return (
    <select className={className} aria-label={ariaLabel} data-testid={testId} value={value ? figureFontId(value) : ''} onChange={(e) => onChange(e.target.value || undefined)}>
      <option value="">{figureFont ? `As the figure (${figureFontName(figureFont)})` : 'As the figure'}</option>
      {FIGURE_FONTS.map((f) => (
        <option key={f.id} value={f.id} style={{ fontFamily: f.id }}>
          {f.name}
        </option>
      ))}
    </select>
  );
}

export interface FigureTextMenuProps {
  layout: LayoutSpec;
  /** `undefined`: the font of the journal style again. */
  onFont: (family: string | undefined) => void;
  /** `undefined`: 8 pt again. */
  onSize: (sizePt: number | undefined) => void;
  /** How many graphs, titles, text panels and drawings of the figure are written in another font or size. */
  own: number;
  /** The font and the size of the figure for all of them. */
  onAll: () => void;
}

export function FigureTextMenu(props: FigureTextMenuProps) {
  const { layout } = props;
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (wrap.current && target && !wrap.current.contains(target)) setOpen(false);
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
  const family = figureTypography(layout).fontFamily;
  const size = layout.fontSizePt ?? FIGURE_TEXT_SIZE_PT;
  return (
    <div ref={wrap} className="sc-popover-wrap">
      <button
        type="button"
        className={`sc-btn sc-btn-sm ${open ? 'sc-btn-active' : ''}`}
        data-testid="composer-text-btn"
        title="The font and the text size of the whole figure. A graph, a title, a text panel and a label can each have their own"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        Text: {figureFontName(family)}, {size} pt
      </button>
      {open && <FigureTextPanel {...props} />}
    </div>
  );
}

/** What the Text button opens: the font and the text size of the figure, and what of it is written otherwise. */
export function FigureTextPanel({ layout, onFont, onSize, own, onAll }: FigureTextMenuProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const family = figureTypography(layout).fontFamily;
  const size = layout.fontSizePt ?? FIGURE_TEXT_SIZE_PT;
  const commitSize = () => {
    if (draft === null) return;
    const v = Number(draft);
    setDraft(null);
    if (!Number.isFinite(v) || v <= 0) return;
    const next = Math.max(4, Math.min(36, Math.round(v * 2) / 2));
    if (next !== size) onSize(next === FIGURE_TEXT_SIZE_PT && layout.fontSizePt === undefined ? undefined : next);
  };
  return (
        <div className="sc-popover-menu" role="dialog" aria-label="Figure text" data-testid="figure-text-menu" style={{ width: 284, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 600 }}>Text of the figure</div>
          <label className="sc-field-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 164px' }}>
            <span className="sc-field-label">Font</span>
            <select
              className="sc-input"
              aria-label="Font of the figure"
              data-testid="figure-font"
              value={figureFontId(family)}
              onChange={(e) => onFont(e.target.value === FIGURE_FONTS[0].id && !layout.fontFamily ? undefined : e.target.value)}
            >
              {FIGURE_FONTS.map((f) => (
                <option key={f.id} value={f.id} style={{ fontFamily: f.id }}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <label className="sc-field-row" style={{ gridTemplateColumns: 'minmax(0, 1fr) 64px 24px' }}>
            <span className="sc-field-label">Text size</span>
            <input
              type="number"
              className="sc-input"
              aria-label="Text size of the figure, points"
              data-testid="figure-font-size"
              min={4}
              max={36}
              step={0.5}
              value={draft ?? String(size)}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commitSize}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitSize();
              }}
            />
            <span className="sc-field-unit" style={{ fontSize: 11, color: 'var(--mute)' }}>
              pt
            </span>
          </label>
          {size < 5 && (
            <div className="sc-section-muted" style={{ fontSize: 11 }} data-testid="figure-font-size-note">
              Journals ask for at least 5 pt
            </div>
          )}
          {own > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '6px 8px', border: '1px solid var(--edge)', borderRadius: 6 }} data-testid="figure-text-own">
              <span style={{ fontSize: 11 }}>
                {own === 1 ? '1 graph, title or text of this figure is' : `${own} graphs, titles or texts of this figure are`} in another font or size.
              </span>
              <button
                type="button"
                className="sc-btn sc-btn-sm"
                data-testid="figure-text-all"
                title="Every graph, panel title and text panel of this figure gives up its own font and size, and every label in its drawings its own font. Sizes of labels in drawings, of legends and of notes on a graph stay"
                onClick={onAll}
              >
                Use this font and size for all
              </button>
            </div>
          )}
          <div className="sc-section-muted" style={{ fontSize: 11 }}>
            The font is for all text of the figure. The size is for graphs, titles of panels, text panels and labels on pictures. Each graph, title, text panel and label can have its own font and size, in its own settings. A label in a drawing and the panel letters keep their own size.
          </div>
          <div className="sc-section-muted" style={{ fontSize: 11 }}>
            These three fonts are the ones every export writes as itself: PDF and EPS use Helvetica for Arial, Times and Courier.
          </div>
        </div>
  );
}
