/**
 * Graph Inspector controls for how each axis is drawn (axis line, scale bar or hidden), offset
 * ("exploded") axes, where each axis and its numbers and title go, the baseline line, and
 * resetting a dragged legend.
 *
 * The components take the plot and an `onUpdate(updater, summary)` callback, so the Inspector
 * passes `s.updatePlot` through and every committed change is one undo step.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  graphSettings,
  normalizePlotAxisStyles,
  scaleBarBlockedBy,
  type AxisDisplayStyle,
  type AxisScaleBarSpec,
  type AxisSpec,
  type AxisTextStyle,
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

/**
 * Why a log axis or an axis with a break has no scale bar: on the disabled choice, and under the
 * choice when it was made before the axis became log or got its break (the axis is then drawn).
 */
const SCALE_BAR_BLOCKED: Record<'log' | 'break', { title: string; note: string }> = {
  log: {
    title: 'A scale bar is not to scale on a log axis',
    note: 'A scale bar is not to scale on a log axis, so the axis is drawn. Choose a linear scale to show the bar.',
  },
  break: {
    title: 'A scale bar is not to scale on an axis with a break',
    note: 'A scale bar is not to scale on an axis with a break, so the axis is drawn. Remove the break to show the bar.',
  },
};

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
        <AxisPlacementControls plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
        <AxisTextControls plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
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
  // A scale bar is a calibration only on a linear axis without a break.
  const barBlocked = barDisabled ? null : scaleBarBlockedBy(axis, graphSettings(plot, table)[axisKey === 'x' ? 'xAxis' : 'yAxis']);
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
            const disabled = opt.id === 'scale_bar' && (barDisabled || barBlocked !== null) && !active;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                title={
                  !disabled
                    ? opt.title
                    : barBlocked
                      ? SCALE_BAR_BLOCKED[barBlocked].title
                      : 'A category axis cannot be shown as a scale bar'
                }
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
          <AxisPlacementControls plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
          <AxisTextControls plot={plot} axisKey={axisKey} onUpdate={onUpdate} />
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
                  const mm = v === null ? DEFAULT_AXIS_OFFSET_MM : Math.round(v * 1000) / 1000;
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

      {style === 'scale_bar' && barBlocked && (
        <span className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.4 }} data-testid={`${axisKey}-scale-bar-blocked`}>
          {SCALE_BAR_BLOCKED[barBlocked].note}
        </span>
      )}

      {style === 'scale_bar' && !barBlocked && (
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

/** A small segmented choice (radio group) in the Inspector's style. */
function Segmented<T extends string>({
  label,
  ariaLabel,
  testId,
  value,
  options,
  disabled,
  title,
  onPick,
}: {
  label: string;
  ariaLabel: string;
  testId: string;
  value: T;
  options: ReadonlyArray<{ id: T; label: string; title?: string }>;
  disabled?: boolean;
  title?: string;
  onPick: (id: T) => void;
}) {
  return (
    <div className="sc-field-row-2" title={title}>
      <span className="sc-field-label">{label}</span>
      <div
        className="sc-subtabs full"
        role="radiogroup"
        aria-label={ariaLabel}
        style={{ padding: 2, ...(disabled ? { opacity: 0.45 } : null) }}
      >
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              title={opt.title ?? opt.label}
              data-testid={`${testId}-${opt.id}`}
              className={`sc-subtab ${active ? 'active' : ''}`}
              onClick={() => {
                if (!active) onPick(opt.id);
              }}
              style={{ minHeight: 22, padding: '0 3px', fontSize: 11, ...(disabled ? { cursor: 'not-allowed' } : null) }}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type NumbersSide = NonNullable<AxisSpec['numbersSide']>;
type TitleAlign = NonNullable<NonNullable<AxisSpec['titlePlacement']>['align']>;

/** Drop an empty title placement so a reset axis saves as automatic. */
export function tidyTitlePlacement(tp: AxisSpec['titlePlacement']): AxisSpec['titlePlacement'] {
  if (!tp) return undefined;
  const next = compact({ ...tp });
  if (next.side === 'auto') delete next.side;
  if (next.align === 'center') delete next.align;
  if (next.offsetMm && next.offsetMm.x === 0 && next.offsetMm.y === 0) delete next.offsetMm;
  return Object.keys(next).length > 0 ? next : undefined;
}

/**
 * Where the axis goes (X: bottom / top, Y: left / right), which side of its line the numbers go,
 * and where its title sits (side and alignment; dragging the title on the graph fine-tunes it).
 * Everything is automatic until changed; "Automatic" puts it all back.
 */
export function AxisPlacementControls({
  plot,
  axisKey,
  onUpdate,
}: {
  plot: PlotSpec;
  axisKey: AxisKey;
  onUpdate: PlotUpdate;
}) {
  const name = axisKey.toUpperCase();
  const axis = axisKey === 'x' ? plot.xAxis : plot.yAxis;
  const isX = axisKey === 'x';
  const crossing = axisCanCross(plot.kind, axisKey) && axis.crossesAt !== null && axis.crossesAt !== undefined;
  const update = (patch: (a: AxisSpec) => AxisSpec, summary: string) =>
    onUpdate((p) => withAxis(p, axisKey, patch), summary);
  const setTitle = (patch: Partial<NonNullable<AxisSpec['titlePlacement']>>, summary: string) =>
    update((a) => ({ ...a, titlePlacement: tidyTitlePlacement({ ...(a.titlePlacement ?? {}), ...patch }) }), summary);

  const sides = isX
    ? ([
        { id: 'bottom', label: 'Bottom', title: 'X axis along the bottom of the graph' },
        { id: 'top', label: 'Top', title: 'X axis along the top of the graph' },
      ] as const)
    : ([
        { id: 'left', label: 'Left', title: 'Y axis on the left of the graph' },
        { id: 'right', label: 'Right', title: 'Y axis on the right of the graph' },
      ] as const);
  const defaultSide = isX ? 'bottom' : 'left';
  const side = axis.side ?? defaultSide;
  const numberOptions: ReadonlyArray<{ id: NumbersSide; label: string; title: string }> = isX
    ? [
        { id: 'auto', label: 'Auto', title: 'Outside the graph' },
        { id: 'below', label: 'Below', title: 'Numbers below the axis line' },
        { id: 'above', label: 'Above', title: 'Numbers above the axis line' },
      ]
    : [
        { id: 'auto', label: 'Auto', title: 'Outside the graph' },
        { id: 'left', label: 'Left', title: 'Numbers to the left of the axis line' },
        { id: 'right', label: 'Right', title: 'Numbers to the right of the axis line' },
      ];
  const titleSideOptions: ReadonlyArray<{ id: NumbersSide; label: string; title: string }> = isX
    ? [
        { id: 'auto', label: 'Auto', title: 'Beyond the numbers' },
        { id: 'below', label: 'Below', title: 'Title below the axis line' },
        { id: 'above', label: 'Above', title: 'Title above the axis line' },
      ]
    : [
        { id: 'auto', label: 'Auto', title: 'Beyond the numbers' },
        { id: 'left', label: 'Left', title: 'Title to the left of the axis line' },
        { id: 'right', label: 'Right', title: 'Title to the right of the axis line' },
      ];
  const alignOptions: ReadonlyArray<{ id: TitleAlign; label: string; title: string }> = isX
    ? [
        { id: 'start', label: 'Left', title: 'Title at the left end of the axis' },
        { id: 'center', label: 'Centre', title: 'Title centred on the axis' },
        { id: 'end', label: 'Right', title: 'Title at the right end of the axis' },
      ]
    : [
        { id: 'start', label: 'Bottom', title: 'Title at the bottom end of the axis' },
        { id: 'center', label: 'Middle', title: 'Title centred on the axis' },
        { id: 'end', label: 'Top', title: 'Title at the top end of the axis' },
      ];
  const numbersSide = axis.numbersSide ?? 'auto';
  const tp = axis.titlePlacement;
  const dragged = !!tp?.offsetMm && (tp.offsetMm.x !== 0 || tp.offsetMm.y !== 0);
  const custom = axis.side !== undefined || numbersSide !== 'auto' || tp !== undefined;
  const label = (opts: ReadonlyArray<{ id: string; label: string }>, id: string) =>
    (opts.find((o) => o.id === id)?.label ?? id).toLowerCase();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid={`${axisKey}-axis-placement`}>
      <Segmented
        label="Position"
        ariaLabel={`${name} axis position`}
        testId={`${axisKey}-axis-side`}
        value={side}
        options={sides}
        disabled={crossing}
        title={crossing ? `The ${name} axis runs through its crossing value; clear "Crosses at" to place it on an edge` : undefined}
        onPick={(id) =>
          update(
            (a) => ({ ...a, side: id === defaultSide ? undefined : id }),
            `Moved the ${name} axis to the ${id}`,
          )
        }
      />
      <Segmented
        label="Numbers"
        ariaLabel={`${name} axis numbers side`}
        testId={`${axisKey}-axis-numbers`}
        value={numbersSide}
        options={numberOptions}
        onPick={(id) =>
          update(
            (a) => ({ ...a, numbersSide: id === 'auto' ? undefined : id }),
            id === 'auto'
              ? `${name} axis numbers placed automatically`
              : `Put the ${name} axis numbers ${label(numberOptions, id)} the line`,
          )
        }
      />
      <Segmented
        label="Title"
        ariaLabel={`${name} axis title side`}
        testId={`${axisKey}-axis-title-side`}
        value={tp?.side ?? 'auto'}
        options={titleSideOptions}
        onPick={(id) =>
          setTitle(
            { side: id },
            id === 'auto'
              ? `${name} axis title placed automatically`
              : `Put the ${name} axis title ${label(titleSideOptions, id)} the line`,
          )
        }
      />
      <Segmented
        label="Align"
        ariaLabel={`${name} axis title alignment`}
        testId={`${axisKey}-axis-title-align`}
        value={tp?.align ?? 'center'}
        options={alignOptions}
        onPick={(id) =>
          setTitle({ align: id }, `Aligned the ${name} axis title: ${label(alignOptions, id)}`)
        }
      />
      <span className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
        Drag the axis title on the graph to fine-tune it.
      </span>
      {(dragged || custom) && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {dragged && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid={`${axisKey}-axis-title-reset`}
              title={`Undo dragging the ${name} axis title`}
              onClick={() => setTitle({ offsetMm: undefined }, `Reset the ${name} axis title position`)}
            >
              Reset title position
            </button>
          )}
          {custom && (
            <button
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid={`${axisKey}-axis-placement-reset`}
              title={`Put the ${name} axis, its numbers and its title back where they go automatically`}
              onClick={() =>
                update(
                  (a) => ({ ...a, side: undefined, numbersSide: undefined, titlePlacement: undefined }),
                  `${name} axis placed automatically`,
                )
              }
            >
              Automatic
            </button>
          )}
        </div>
      )}
    </div>
  );
}

type TextDirection = NonNullable<AxisTextStyle['direction']>;

/** Drop what says nothing (the usual direction, an angle without "angle", switches that are off) so an untouched axis saves as before. */
export function tidyAxisText(style: AxisTextStyle | undefined): AxisTextStyle | undefined {
  if (!style) return undefined;
  const next: AxisTextStyle = {};
  if (style.direction && style.direction !== 'auto') next.direction = style.direction;
  if (next.direction === 'angle') next.angleDeg = Math.max(-90, Math.min(90, Number.isFinite(style.angleDeg) ? (style.angleDeg as number) : 45));
  if (style.bold) next.bold = true;
  if (style.italic) next.italic = true;
  if (style.underline) next.underline = true;
  return Object.keys(next).length > 0 ? next : undefined;
}

const DIRECTIONS: ReadonlyArray<{ id: TextDirection; label: string; title: string; said: string }> = [
  { id: 'auto', label: 'Auto', title: 'The usual direction', said: 'the usual way' },
  { id: 'horizontal', label: 'Level', title: 'Left to right', said: 'left to right' },
  { id: 'up', label: 'Up', title: 'Bottom to top', said: 'bottom to top' },
  { id: 'down', label: 'Down', title: 'Top to bottom', said: 'top to bottom' },
  { id: 'angle', label: 'Angle', title: 'At an angle you set', said: 'at an angle' },
];

/**
 * How the numbers and the title of an axis are written: left to right, bottom to top, top to bottom or at an
 * angle, and bold, italic or underlined. (Single words or letters of a title are set in the small bar above
 * the title box.) Everything is the usual until changed; the graph makes room for turned or bold text.
 */
export function AxisTextControls({
  plot,
  axisKey,
  onUpdate,
}: {
  plot: PlotSpec;
  axisKey: AxisKey;
  onUpdate: PlotUpdate;
}) {
  const name = axisKey.toUpperCase();
  const axis = axisKey === 'x' ? plot.xAxis : plot.yAxis;
  const row = (which: 'numbers' | 'title') => {
    const field = which === 'numbers' ? 'numbersText' : 'titleText';
    const style = axis[field];
    const what = `${name} axis ${which}`;
    const set = (patch: Partial<AxisTextStyle>, summary: string) =>
      onUpdate((p) => withAxis(p, axisKey, (a) => ({ ...a, [field]: tidyAxisText({ ...(a[field] ?? {}), ...patch }) })), summary);
    const direction = style?.direction ?? 'auto';
    const toggles: ReadonlyArray<{ id: 'bold' | 'italic' | 'underline'; face: ReactNode; word: string }> = [
      { id: 'bold', face: <b>B</b>, word: 'bold' },
      { id: 'italic', face: <i>I</i>, word: 'italic' },
      { id: 'underline', face: <u>U</u>, word: 'underlined' },
    ];
    return (
      <>
        <Segmented
          label={which === 'numbers' ? 'Numbers' : 'Title'}
          ariaLabel={`Direction of the ${what}`}
          testId={`${axisKey}-axis-${which}-text`}
          value={direction}
          options={DIRECTIONS}
          onPick={(id) => set({ direction: id }, `${what} written ${DIRECTIONS.find((d) => d.id === id)!.said}`)}
        />
        <div className="sc-field-row-2">
          <span className="sc-field-label">{direction === 'angle' ? 'Angle (°)' : ''}</span>
          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            {direction === 'angle' && (
              <span title="Degrees counterclockwise from level: 45 rises to the right, -45 falls. From -90 to 90." style={{ flex: '0 0 64px' }}>
                <NumberInput
                  value={style?.angleDeg ?? 45}
                  min={-90}
                  max={90}
                  allowEmpty={false}
                  ariaLabel={`Angle of the ${what}, degrees`}
                  testId={`${axisKey}-axis-${which}-angle`}
                  onCommit={(v) => v !== null && set({ angleDeg: v }, `${what} at ${v}°`)}
                />
              </span>
            )}
            <div className="sc-subtabs" role="group" aria-label={`Look of the ${what}`} style={{ padding: 2, marginLeft: 'auto' }}>
              {toggles.map((t) => {
                const on = style?.[t.id] === true;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    aria-label={`${what} ${t.word}`}
                    title={`${on ? 'Not ' : ''}${t.word}: the whole of the ${what}`}
                    data-testid={`${axisKey}-axis-${which}-${t.id}`}
                    className={`sc-subtab ${on ? 'active' : ''}`}
                    onClick={() => set({ [t.id]: !on }, `${what} ${on ? 'no longer ' : ''}${t.word}`)}
                    style={{ minHeight: 22, minWidth: 26, padding: '0 6px', fontSize: 12 }}
                  >
                    {t.face}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </>
    );
  };
  const set = axis.numbersText !== undefined || axis.titleText !== undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid={`${axisKey}-axis-text`}>
      <span className="sc-field-label" style={{ fontWeight: 600 }}>
        Text direction and look
      </span>
      {row('numbers')}
      {row('title')}
      {set && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="sc-btn sc-btn-sm"
            data-testid={`${axisKey}-axis-text-reset`}
            title={`Write the numbers and the title of the ${name} axis the usual way again`}
            onClick={() => onUpdate((p) => withAxis(p, axisKey, (a) => ({ ...a, numbersText: undefined, titleText: undefined })), `${name} axis text written the usual way`)}
          >
            Usual text
          </button>
        </div>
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
