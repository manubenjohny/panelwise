/**
 * Graph Inspector controls for how each axis is drawn (axis line, scale bar or hidden), offset
 * ("exploded") axes, the baseline line, and resetting a dragged legend.
 *
 * The components take the plot and an `onUpdate(updater, summary)` callback, so the Inspector
 * passes `s.updatePlot` through and every committed change is one undo step.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import {
  normalizePlotAxisStyles,
  type AxisDisplayStyle,
  type AxisScaleBarSpec,
  type AxisSpec,
  type DataTable,
  type LegendSpec,
  type PlotKind,
  type PlotSpec,
} from '@sigcurve/stat-core';

export type PlotUpdate = (updater: (p: PlotSpec) => PlotSpec, summary: string) => void;
type AxisKey = 'x' | 'y';

/** Offset used when the user turns an offset axis on (mm). */
export const DEFAULT_AXIS_OFFSET_MM = 1.5;
const MAX_AXIS_OFFSET_MM = 5;

const STYLE_OPTIONS: ReadonlyArray<{ id: AxisDisplayStyle; label: string; title: string }> = [
  { id: 'axis', label: 'Axis', title: 'Axis line, ticks, tick labels and title' },
  { id: 'scale_bar', label: 'Scale bar', title: 'A calibrated bar instead of the axis' },
  { id: 'hidden', label: 'Hidden', title: 'Draw nothing for this axis' },
];

const BAR_POSITIONS: ReadonlyArray<{ id: NonNullable<AxisScaleBarSpec['position']>; label: string }> = [
  { id: 'bottom_right', label: 'Bottom right' },
  { id: 'bottom_left', label: 'Bottom left' },
  { id: 'trace_end', label: 'End of trace' },
];

/** Graph kinds whose X axis shows categories, which cannot be replaced by a scale bar. */
const CATEGORY_X_KINDS: ReadonlySet<PlotKind> = new Set<PlotKind>([
  'column',
  'grouped',
  'superplot',
  'contingency',
  'parts_of_whole',
]);

/**
 * Graph kinds whose Y axis is numeric, so the X axis can cross it at a Y value. Forest plots and
 * rasters have rows, heatmaps and pie charts have no value axes, and cytometry keeps a framed box.
 */
const CROSS_X_AXIS_KINDS: ReadonlySet<PlotKind> = new Set<PlotKind>([
  'xy', 'column', 'grouped', 'superplot', 'survival', 'roc', 'contingency', 'pca_biplot', 'qq',
  'trace', 'volcano', 'spectrum',
]);
/** Graph kinds whose X axis is numeric, so the Y axis can cross it at an X value. */
const CROSS_Y_AXIS_KINDS: ReadonlySet<PlotKind> = new Set<PlotKind>([
  'xy', 'survival', 'roc', 'pca_biplot', 'qq', 'trace', 'volcano', 'spectrum',
]);

/** Whether this axis of this graph kind can be moved to cross the other axis at a value. */
export function axisCanCross(kind: PlotKind, axisKey: 'x' | 'y'): boolean {
  return (axisKey === 'x' ? CROSS_X_AXIS_KINDS : CROSS_Y_AXIS_KINDS).has(kind);
}

/** Drop keys whose value is undefined so the saved spec stays tidy. */
function compact<T extends object>(o: T): T {
  const out = { ...o };
  for (const k of Object.keys(out) as Array<keyof T>) {
    if (out[k] === undefined) delete out[k];
  }
  return out;
}

/**
 * Move a legacy graph-wide `axisStyle` / `scaleBars` onto the two axes and drop the legacy
 * fields. Returns the spec unchanged when it has neither.
 */
export function migrateLegacyAxisStyle(p: PlotSpec): PlotSpec {
  if (p.axisStyle === undefined && p.scaleBars === undefined) return p;
  const next: PlotSpec = { ...normalizePlotAxisStyles(p) };
  delete next.axisStyle;
  delete next.scaleBars;
  return next;
}

/** Apply `patch` to one axis, migrating a legacy graph-wide axis style first. */
export function withAxis(p: PlotSpec, key: AxisKey, patch: (axis: AxisSpec) => AxisSpec): PlotSpec {
  const m = migrateLegacyAxisStyle(p);
  return key === 'x' ? { ...m, xAxis: compact(patch(m.xAxis)) } : { ...m, yAxis: compact(patch(m.yAxis)) };
}

/** Set how one axis is drawn. `'axis'` is the default, so it is stored by removing `style`. */
export function withAxisStyle(p: PlotSpec, key: AxisKey, style: AxisDisplayStyle, unitHint?: string): PlotSpec {
  return withAxis(p, key, (a) => {
    const next: AxisSpec = { ...a, style: style === 'axis' ? undefined : style };
    // First switch to a scale bar: start from the table's unit so the label reads "10 ms".
    if (style === 'scale_bar' && unitHint && !a.scaleBar?.unit) {
      next.scaleBar = { ...(a.scaleBar ?? {}), unit: unitHint };
    }
    return next;
  });
}

/** Default legend anchor for a graph kind (see `createDefaultPlotSpec`). */
export function defaultLegendPosition(kind: PlotKind): LegendSpec['position'] {
  return kind === 'roc' ? 'bottom_right' : 'top_right';
}

/** Units recorded on the source table, used to suggest scale-bar units. */
export function tableAxisUnits(table: DataTable | undefined): { x?: string; y?: string } {
  if (!table) return {};
  const clean = (u: string | undefined) => (u && u.trim() ? u.trim() : undefined);
  switch (table.kind) {
    case 'xy':
      return { x: clean(table.xUnits), y: clean(table.yUnits) };
    case 'column':
    case 'grouped':
    case 'nested':
      return { y: clean(table.yUnits) };
    case 'survival':
      return { x: clean(table.timeUnits) };
    default:
      return {};
  }
}

function formatNumber(v: number | null | undefined): string {
  return v === null || v === undefined || !Number.isFinite(v) ? '' : String(Number(v.toPrecision(8)));
}

/** Text-entry number field that commits on blur or Enter (Escape reverts). */
function NumberInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  min,
  max,
  allowEmpty = true,
  testId,
  style,
}: {
  value: number | null | undefined;
  onCommit: (v: number | null) => void;
  ariaLabel: string;
  placeholder?: string;
  min?: number;
  max?: number;
  allowEmpty?: boolean;
  testId?: string;
  style?: CSSProperties;
}) {
  const shown = formatNumber(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const t = draft.trim().replace(',', '.').replace('\u2212', '-');
    if (t === '') {
      if (allowEmpty && shown !== '') onCommit(null);
      else setDraft(shown);
      return;
    }
    let v = Number(t);
    if (!Number.isFinite(v)) {
      setDraft(shown);
      return;
    }
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onCommit(v);
    else setDraft(shown);
  };
  return (
    <input
      className="sc-input"
      inputMode="decimal"
      aria-label={ariaLabel}
      placeholder={placeholder}
      data-testid={testId}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          setDraft(shown);
        }
      }}
      style={{ width: '100%', textAlign: 'right', ...style }}
    />
  );
}

/** Text field that commits on blur or Enter (Escape reverts). Empty commits `undefined`. */
function TextInput({
  value,
  onCommit,
  ariaLabel,
  placeholder,
  testId,
}: {
  value: string | undefined;
  onCommit: (v: string | undefined) => void;
  ariaLabel: string;
  placeholder?: string;
  testId?: string;
}) {
  const shown = value ?? '';
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const commit = () => {
    const t = draft.trim();
    if (t === shown) {
      setDraft(shown);
      return;
    }
    onCommit(t === '' ? undefined : t);
  };
  return (
    <input
      className="sc-input"
      aria-label={ariaLabel}
      placeholder={placeholder}
      data-testid={testId}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          setDraft(shown);
        }
      }}
    />
  );
}

const checkRowStyle: CSSProperties = { gap: 6, fontSize: 12, cursor: 'pointer' };
const smallLabelStyle: CSSProperties = { fontSize: 11, color: 'var(--mute)' };
const blockStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  borderTop: '1px solid var(--line)',
  paddingTop: 8,
};

/**
 * Per-axis display: a three-way Axis | Scale bar | Hidden choice, then the settings for the
 * chosen style (scale-bar length, unit, label, position and nudge; or offset and trimming).
 */
export function AxisDisplayControls({
  plot,
  axisKey,
  table,
  onUpdate,
}: {
  plot: PlotSpec;
  axisKey: AxisKey;
  table?: DataTable;
  onUpdate: PlotUpdate;
}) {
  // Trace graphs keep their own graph-wide scale-bar controls; when they draw axes, the axes can
  // still cross each other.
  if (plot.kind === 'trace') {
    return (plot.axisStyle ?? 'scale_bars') === 'axes' ? (
      <div style={blockStyle} data-testid={`${axisKey}-axis-display`}>
        <AxisCrossingRow plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
      </div>
    ) : null;
  }

  const name = axisKey.toUpperCase();
  const resolved = normalizePlotAxisStyles(plot);
  const axis = axisKey === 'x' ? resolved.xAxis : resolved.yAxis;
  const style: AxisDisplayStyle = axis.style ?? 'axis';
  const bar: AxisScaleBarSpec = axis.scaleBar ?? {};
  const offset = axis.offsetMm ?? 0;
  const offsetOn = offset > 0;
  const unitHint = tableAxisUnits(table)[axisKey];
  const barDisabled = axisKey === 'x' && CATEGORY_X_KINDS.has(plot.kind);
  const crossing = axisCanCross(plot.kind, axisKey) && axis.crossesAt !== null && axis.crossesAt !== undefined;

  const update = (patch: (a: AxisSpec) => AxisSpec, summary: string) =>
    onUpdate((p) => withAxis(p, axisKey, patch), summary);
  const setBar = (patch: Partial<AxisScaleBarSpec>, summary: string) =>
    update((a) => ({ ...a, scaleBar: compact({ ...(a.scaleBar ?? {}), ...patch }) }), summary);

  const styleSummary: Record<AxisDisplayStyle, string> = {
    axis: `Showed the ${name} axis`,
    scale_bar: `Replaced the ${name} axis with a scale bar`,
    hidden: `Hid the ${name} axis`,
  };

  return (
    <div style={blockStyle} data-testid={`${axisKey}-axis-display`}>
      <div className="sc-field-row-2">
        <span className="sc-field-label">Display</span>
        <div
          className="sc-subtabs full"
          role="radiogroup"
          aria-label={`${name} axis display`}
          style={{ padding: 2 }}
        >
          {STYLE_OPTIONS.map((opt) => {
            const active = style === opt.id;
            const disabled = opt.id === 'scale_bar' && barDisabled && !active;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                title={disabled ? 'A category axis cannot be shown as a scale bar' : opt.title}
                data-testid={`${axisKey}-axis-style-${opt.id}`}
                className={`sc-subtab ${active ? 'active' : ''}`}
                onClick={() => {
                  if (active) return;
                  onUpdate((p) => withAxisStyle(p, axisKey, opt.id, unitHint), styleSummary[opt.id]);
                }}
                style={{
                  minHeight: 22,
                  padding: '0 3px',
                  fontSize: 11,
                  ...(disabled ? { opacity: 0.45, cursor: 'not-allowed' } : null),
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {style === 'axis' && (
        <>
          <AxisCrossingRow plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
          <label
            className="sc-row"
            style={{ ...checkRowStyle, ...(crossing ? { opacity: 0.45, cursor: 'not-allowed' } : null) }}
            title={crossing ? 'An axis that crosses inside the graph is not offset' : undefined}
          >
            <input
              type="checkbox"
              data-testid={`${axisKey}-axis-offset`}
              disabled={crossing}
              checked={offsetOn}
              onChange={(e) =>
                update(
                  (a) => ({ ...a, offsetMm: e.target.checked ? DEFAULT_AXIS_OFFSET_MM : undefined }),
                  e.target.checked
                    ? `Offset the ${name} axis by ${DEFAULT_AXIS_OFFSET_MM} mm`
                    : `Removed the ${name} axis offset`,
                )
              }
            />
            <span>Offset axis</span>
          </label>
          {offsetOn && (
            <div className="sc-field-row">
              <span className="sc-field-label">Distance</span>
              <NumberInput
                ariaLabel={`${name} axis offset distance`}
                testId={`${axisKey}-axis-offset-mm`}
                value={offset}
                min={0}
                max={MAX_AXIS_OFFSET_MM}
                allowEmpty={false}
                onCommit={(v) => {
                  const mm = v === null ? DEFAULT_AXIS_OFFSET_MM : Math.round(v * 10) / 10;
                  update(
                    (a) => ({ ...a, offsetMm: mm > 0 ? mm : undefined }),
                    mm > 0 ? `Offset the ${name} axis by ${mm} mm` : `Removed the ${name} axis offset`,
                  );
                }}
              />
              <span className="sc-field-unit">mm</span>
            </div>
          )}
          <label className="sc-row" style={checkRowStyle}>
            <input
              type="checkbox"
              data-testid={`${axisKey}-axis-trim`}
              checked={axis.trimToTicks ?? offsetOn}
              onChange={(e) =>
                update(
                  (a) => ({ ...a, trimToTicks: e.target.checked }),
                  e.target.checked
                    ? `Trimmed the ${name} axis to its tick range`
                    : `Drew the ${name} axis across the full range`,
                )
              }
            />
            <span>Trim to tick range</span>
          </label>
        </>
      )}

      {style === 'scale_bar' && (
        <>
          <div className="sc-field-row">
            <span className="sc-field-label">Bar length</span>
            <NumberInput
              ariaLabel={`${name} scale bar length`}
              testId={`${axisKey}-scale-bar-length`}
              placeholder="Auto"
              value={bar.length ?? null}
              onCommit={(v) =>
                setBar(
                  { length: v !== null && v > 0 ? v : undefined },
                  v !== null && v > 0
                    ? `Set the ${name} scale bar length to ${v}`
                    : `Set the ${name} scale bar length to automatic`,
                )
              }
            />
            <span className="sc-field-unit" title={bar.unit}>
              {bar.unit ?? ''}
            </span>
          </div>
          <div className="sc-field-row-2">
            <span className="sc-field-label">Unit</span>
            <TextInput
              ariaLabel={`${name} scale bar unit`}
              testId={`${axisKey}-scale-bar-unit`}
              placeholder={unitHint ? `e.g. ${unitHint}` : axisKey === 'x' ? 'e.g. ms' : 'e.g. mV'}
              value={bar.unit}
              onCommit={(unit) => setBar({ unit }, `Set the ${name} scale bar unit`)}
            />
          </div>
          <div className="sc-field-row-2">
            <span className="sc-field-label">Label</span>
            <TextInput
              ariaLabel={`${name} scale bar label`}
              testId={`${axisKey}-scale-bar-label`}
              placeholder="Length and unit"
              value={bar.label}
              onCommit={(label) =>
                setBar(
                  { label },
                  label ? `Set the ${name} scale bar label` : `Restored the automatic ${name} scale bar label`,
                )
              }
            />
          </div>
          <div className="sc-field-row-2">
            <span className="sc-field-label">Position</span>
            <select
              className="sc-select"
              aria-label={`${name} scale bar position`}
              data-testid={`${axisKey}-scale-bar-position`}
              value={bar.position ?? 'bottom_right'}
              onChange={(e) => {
                const position = e.target.value as NonNullable<AxisScaleBarSpec['position']>;
                const label = BAR_POSITIONS.find((b) => b.id === position)?.label.toLowerCase() ?? position;
                setBar({ position }, `Moved the ${name} scale bar to the ${label}`);
              }}
            >
              {BAR_POSITIONS.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
              gap: 6,
            }}
          >
            {(['x', 'y'] as const).map((dir) => (
              <label key={dir} style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <span style={smallLabelStyle}>{dir === 'x' ? 'Shift right (mm)' : 'Shift down (mm)'}</span>
                <NumberInput
                  ariaLabel={`${name} scale bar ${dir} offset in mm`}
                  testId={`${axisKey}-scale-bar-offset-${dir}`}
                  placeholder="0"
                  value={bar.offsetMm?.[dir] ?? null}
                  onCommit={(v) =>
                    update((a) => {
                      const prev = a.scaleBar?.offsetMm ?? { x: 0, y: 0 };
                      const nextOffset = { ...prev, [dir]: v ?? 0 };
                      const keep = nextOffset.x !== 0 || nextOffset.y !== 0;
                      return {
                        ...a,
                        scaleBar: compact({ ...(a.scaleBar ?? {}), offsetMm: keep ? nextOffset : undefined }),
                      };
                    }, `Moved the ${name} scale bar`)
                  }
                />
              </label>
            ))}
          </div>
        </>
      )}

      {style === 'hidden' && (
        <span className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
          No line, ticks, tick labels or title are drawn for this axis.
        </span>
      )}
    </div>
  );
}

/** Graph-wide horizontal baseline (zero line). */
export function BaselineControls({
  plot,
  table,
  onUpdate,
}: {
  plot: PlotSpec;
  table?: DataTable;
  onUpdate: PlotUpdate;
}) {
  const baseline = plot.baseline;
  const visible = Boolean(baseline?.visible);
  const unit = tableAxisUnits(table).y;
  return (
    <div style={blockStyle} data-testid="baseline-controls">
      <label className="sc-row" style={checkRowStyle}>
        <input
          type="checkbox"
          data-testid="baseline-visible"
          checked={visible}
          onChange={(e) =>
            onUpdate(
              (p) => ({ ...p, baseline: compact({ ...(p.baseline ?? {}), visible: e.target.checked }) }),
              e.target.checked ? 'Showed the baseline' : 'Hid the baseline',
            )
          }
        />
        <span>Baseline line</span>
      </label>
      {visible && (
        <>
          <div className="sc-field-row">
            <span className="sc-field-label">Value</span>
            <NumberInput
              ariaLabel="Baseline value"
              testId="baseline-value"
              placeholder="0"
              value={baseline?.value ?? 0}
              onCommit={(v) =>
                onUpdate(
                  (p) => ({
                    ...p,
                    baseline: compact({
                      ...(p.baseline ?? { visible: true }),
                      value: v === null || v === 0 ? undefined : v,
                    }),
                  }),
                  `Moved the baseline to y = ${v ?? 0}`,
                )
              }
            />
            <span className="sc-field-unit" title={unit}>
              {unit ?? ''}
            </span>
          </div>
          <label className="sc-row" style={checkRowStyle}>
            <input
              type="checkbox"
              data-testid="baseline-dashed"
              checked={Boolean(baseline?.dashed)}
              onChange={(e) =>
                onUpdate(
                  (p) => ({
                    ...p,
                    baseline: compact({ ...(p.baseline ?? { visible: true }), dashed: e.target.checked || undefined }),
                  }),
                  e.target.checked ? 'Dashed the baseline' : 'Made the baseline solid',
                )
              }
            />
            <span>Dashed</span>
          </label>
        </>
      )}
    </div>
  );
}

/** "Reset position" for a dragged / nudged legend; renders nothing when the legend is anchored. */
export function LegendPositionReset({ plot, onUpdate }: { plot: PlotSpec; onUpdate: PlotUpdate }) {
  if (plot.legend.position !== 'custom' && !plot.legend.offsetMm) return null;
  return (
    <button
      type="button"
      className="sc-btn sc-btn-sm"
      data-testid="legend-reset-position"
      title="Put the legend back at its default anchor"
      style={{ alignSelf: 'flex-start' }}
      onClick={() =>
        onUpdate((p) => {
          const legend: LegendSpec = { ...p.legend, position: defaultLegendPosition(p.kind) };
          delete legend.offsetMm;
          return { ...p, legend };
        }, 'Reset the legend position')
      }
    >
      Reset position
    </button>
  );
}

/**
 * "Crosses Y at" (on the X axis) / "Crosses X at" (on the Y axis): draw the axis through a value
 * of the other axis, e.g. 0 for an I–V curve or for bars below zero. Empty: along the edge.
 */
export function AxisCrossingRow({
  plot,
  axisKey,
  onUpdate,
}: {
  plot: PlotSpec;
  axisKey: AxisKey;
  onUpdate: PlotUpdate;
}) {
  if (!axisCanCross(plot.kind, axisKey)) return null;
  const name = axisKey.toUpperCase();
  const other = axisKey === 'x' ? 'Y' : 'X';
  const axis = axisKey === 'x' ? plot.xAxis : plot.yAxis;
  const edge = axisKey === 'x' ? 'Bottom' : 'Left';
  return (
    <div
      className="sc-field-row"
      title={`Draw the ${name} axis through this ${other} value instead of along the ${edge.toLowerCase()} edge (e.g. 0). Leave empty for the edge.`}
    >
      <span className="sc-field-label">Crosses {other} at</span>
      <NumberInput
        ariaLabel={`${name} axis crosses ${other} at`}
        testId={`${axisKey}-axis-crosses-at`}
        placeholder={edge}
        value={axis.crossesAt ?? null}
        onCommit={(v) =>
          onUpdate(
            (p) => withAxis(p, axisKey, (a) => ({ ...a, crossesAt: v ?? undefined })),
            v === null
              ? `Moved the ${name} axis back to the ${edge.toLowerCase()} edge`
              : `${name} axis crosses ${other} at ${v}`,
          )
        }
      />
      <button
        type="button"
        className="sc-btn sc-btn-ghost sc-btn-sm"
        data-testid={`${axisKey}-axis-crosses-zero`}
        title={`Cross the ${other} axis at 0`}
        disabled={axis.crossesAt === 0}
        onClick={() =>
          onUpdate((p) => withAxis(p, axisKey, (a) => ({ ...a, crossesAt: 0 })), `${name} axis crosses ${other} at 0`)
        }
        style={{ minHeight: 22, padding: '0 6px', fontSize: 11 }}
      >
        0
      </button>
    </div>
  );
}
