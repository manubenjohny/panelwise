/**
 * Per-data-set symbol fill controls: filled or open, fill colour, edge colour and edge width.
 * Shown in each data set's row under Per-Series Color & Symbol.
 */
import {
  FILLED_SYMBOL_EDGE_PT,
  OPEN_SYMBOL_EDGE_PT,
  hasSeriesSymbolStyle,
  type SeriesStyleOverride,
} from '@sigcurve/stat-core';
import { NumField } from '../traces/traceControls';

export type SeriesStylePatch = Partial<Omit<SeriesStyleOverride, 'seriesId'>>;

/** The symbol fill / edge fields cleared by a data set's Reset. */
export const CLEARED_SYMBOL_STYLE: SeriesStylePatch = {
  symbolFill: undefined,
  symbolFillColor: undefined,
  symbolEdgeColor: undefined,
  symbolEdgeWidthPt: undefined,
};

/** True when a data set's row has any custom style (colour, symbol, line, size, fill or edge). */
export function hasCustomSeriesStyle(st: SeriesStyleOverride | undefined): boolean {
  return Boolean(st && (st.color || st.symbol || st.lineStyle || st.symbolSizePt || hasSeriesSymbolStyle(st)));
}

const HEX = /^#[0-9a-f]{6}$/i;

function ColourSwatch({
  label,
  value,
  isSet,
  disabled,
  title,
  testId,
  onChange,
}: {
  label: string;
  value: string;
  isSet: boolean;
  disabled?: boolean;
  title: string;
  testId: string;
  onChange: (hex: string) => void;
}) {
  return (
    <label className="sc-row" style={{ gap: 3, fontSize: 11, color: 'var(--mute)', opacity: disabled ? 0.45 : 1 }} title={title}>
      <span>{label}</span>
      <input
        type="color"
        aria-label={title}
        data-testid={testId}
        disabled={disabled}
        value={HEX.test(value) ? value : '#000000'}
        onChange={(e) => onChange(e.target.value)}
        style={{
          width: 22,
          height: 20,
          padding: 0,
          // Dashed until the data set sets its own colour.
          border: `1px ${isSet ? 'solid' : 'dashed'} var(--edge)`,
          borderRadius: 4,
          background: 'transparent',
          cursor: disabled ? 'not-allowed' : 'pointer',
        }}
      />
    </label>
  );
}

export function SeriesSymbolStyleControls({
  name,
  index,
  override,
  seriesColor,
  onChange,
}: {
  /** Data set name, for labels and undo summaries. */
  name: string;
  /** Row index, for test ids. */
  index: number;
  override: SeriesStyleOverride | undefined;
  /** The data set's colour as drawn (its own or the palette's). */
  seriesColor: string;
  onChange: (patch: SeriesStylePatch, summary: string) => void;
}) {
  const open = override?.symbolFill === 'open';
  const fillColor = override?.symbolFillColor ?? seriesColor;
  const edgeColor = override?.symbolEdgeColor ?? (open ? seriesColor : '#FFFFFF');
  const defaultWidth = open ? String(OPEN_SYMBOL_EDGE_PT) : override?.symbolEdgeColor ? String(FILLED_SYMBOL_EDGE_PT) : 'auto';
  return (
    <div
      data-testid={`series-symbol-style-${index}`}
      style={{ display: 'grid', gridTemplateColumns: 'auto auto auto minmax(0, 1fr)', gap: 6, alignItems: 'center' }}
    >
      <div className="sc-subtabs" role="radiogroup" aria-label={`${name} symbols filled or open`} style={{ padding: 2 }}>
        {(
          [
            { id: 'filled', label: '● Filled', title: `Filled symbols, in ${name}'s fill color` },
            { id: 'open', label: '○ Open', title: `Open (hollow) symbols, edged in ${name}'s color` },
          ] as const
        ).map((opt) => {
          const active = (opt.id === 'open') === open;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              title={opt.title}
              data-testid={`series-symbol-${opt.id}-${index}`}
              className={`sc-subtab ${active ? 'active' : ''}`}
              onClick={() => {
                if (active) return;
                onChange({ symbolFill: opt.id === 'open' ? 'open' : undefined }, `Set ${name} symbols to ${opt.id}`);
              }}
              style={{ minHeight: 20, padding: '0 6px', fontSize: 11 }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
      <ColourSwatch
        label="Fill"
        value={fillColor}
        isSet={Boolean(override?.symbolFillColor)}
        disabled={open}
        title={open ? 'Open symbols have no fill' : `${name} symbol fill color (default: the data set color)`}
        testId={`series-symbol-fill-color-${index}`}
        onChange={(hex) => onChange({ symbolFillColor: hex }, `Set ${name} symbol fill color to ${hex}`)}
      />
      <ColourSwatch
        label="Edge"
        value={edgeColor}
        isSet={Boolean(override?.symbolEdgeColor)}
        title={`${name} symbol edge color (default: ${open ? 'the data set color' : 'thin white edge'})`}
        testId={`series-symbol-edge-color-${index}`}
        onChange={(hex) => onChange({ symbolEdgeColor: hex }, `Set ${name} symbol edge color to ${hex}`)}
      />
      <label
        className="sc-row"
        style={{ gap: 2, fontSize: 11, justifySelf: 'end' }}
        title={`Edge width of ${name}'s symbols in pt; 0 = no edge. Empty: ${defaultWidth === 'auto' ? 'the thin default edge' : `${defaultWidth} pt`}.`}
      >
        <NumField
          value={override?.symbolEdgeWidthPt}
          min={0}
          max={5}
          step={0.25}
          width={44}
          allowEmpty
          placeholder={defaultWidth}
          ariaLabel={`${name} symbol edge width in points`}
          testId={`series-symbol-edge-width-${index}`}
          onCommit={(v) =>
            onChange(
              { symbolEdgeWidthPt: v === null ? undefined : v },
              v === null ? `Reset ${name} symbol edge width` : `Set ${name} symbol edge width to ${v} pt`,
            )
          }
        />
        <span className="sc-field-unit">pt</span>
      </label>
    </div>
  );
}
