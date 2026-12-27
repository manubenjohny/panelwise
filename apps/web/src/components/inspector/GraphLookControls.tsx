/**
 * Settings of a whole graph beyond its data sets: bar width, how error bars are drawn, the legend's
 * corner and frame, and what survival, ROC, pie and nested graphs show.
 */
import type { ReactNode } from 'react';
import { ERROR_BAR_PT, legendCornerIsAutomatic, legendIsFramed, type LegendSpec, type PlotSpec, type SuperPlotOptions, type SurvivalPlotOptions } from '@sigcurve/stat-core';
import { NumField } from '../traces/traceControls';

export type PlotEdit = (fn: (p: PlotSpec) => PlotSpec, summary?: string) => void;

/** What a nested graph draws when it says nothing else. */
export const NESTED_DEFAULTS: SuperPlotOptions = {
  showTechDots: true,
  techDotOpacity: 0.3,
  techDotSizePt: 2.5,
  bioMeanSizePt: 6,
  colorBy: 'batch',
};

/** What a survival graph draws when it says nothing else. */
const SURVIVAL_DEFAULTS: SurvivalPlotOptions = {
  showCensorTicks: true,
  showConfidenceBand: true,
  showRiskTable: true,
  showMedianLines: false,
  showLogRankP: true,
  showHazardRatio: true,
};

function Check({ testId, checked, onChange, title, children }: { testId: string; checked: boolean; onChange: (on: boolean) => void; title?: string; children: ReactNode }) {
  return (
    <label className="sc-row" style={{ gap: 6, fontSize: 12, cursor: 'pointer' }} title={title}>
      <input type="checkbox" data-testid={testId} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/** A slider with its number: for a setting that is `auto` until it is moved. */
function SliderRow({
  label,
  title,
  testId,
  value,
  auto,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  title: string;
  testId: string;
  value: number | undefined;
  /** Where the slider stands while the setting is automatic. */
  auto: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (v: number | undefined, summary?: string) => void;
}) {
  return (
    <div className="sc-field-row" data-testid={`${testId}-row`} style={{ gridTemplateColumns: 'auto minmax(0, 1fr) 52px 16px' }} title={title}>
      <span className="sc-field-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value ?? auto}
        aria-label={`${label} slider`}
        style={{ minWidth: 0, width: '100%' }}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <NumField
        value={value}
        min={min}
        max={max}
        step={step}
        width={52}
        allowEmpty
        placeholder="auto"
        ariaLabel={label}
        testId={testId}
        onCommit={(v) => onChange(v ?? undefined, v === null ? `Reset ${label.toLowerCase()}` : `Set ${label.toLowerCase()} to ${v}${unit === '%' ? '%' : ` ${unit}`}`)}
      />
      <span className="sc-field-unit">{unit}</span>
    </div>
  );
}

/** Width of the bars, boxes or violins. */
export function BarWidthRow({ plot, what, onPlot }: { plot: PlotSpec; what: string; onPlot: PlotEdit }) {
  return (
    <SliderRow
      label={`${what} width`}
      title={`Width of every ${what.toLowerCase()}, as a share of the room it has: at 100 they touch.`}
      testId="bar-width"
      value={plot.barWidthPct}
      auto={60}
      min={5}
      max={100}
      step={5}
      unit="%"
      onChange={(v, summary) => onPlot((p) => ({ ...p, barWidthPct: v }), summary)}
    />
  );
}

/** Thickness, caps and direction of every error bar. Colours belong to the data sets. */
export function ErrorBarLookControls({ plot, caps, upOnly, onPlot }: { plot: PlotSpec; caps: boolean; upOnly: boolean; onPlot: PlotEdit }) {
  const none = plot.errorCapWidthPt === 0;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="error-bar-look">
      {upOnly && (
        <div className="sc-field-row-2">
          <span className="sc-field-label">Direction</span>
          <select
            className="sc-select"
            aria-label="Error bar direction"
            data-testid="error-bar-direction"
            value={plot.errorBarDirection ?? 'both'}
            onChange={(e) =>
              onPlot((p) => ({ ...p, errorBarDirection: e.target.value === 'up' ? 'up' : undefined }), e.target.value === 'up' ? 'Drew error bars upwards only' : 'Drew error bars both ways')
            }
          >
            <option value="both">Both ways</option>
            <option value="up">Up only</option>
          </select>
        </div>
      )}
      <div className="sc-field-row sc-field-size" title="Line thickness of the error bars. The mean line stays a third heavier.">
        <span className="sc-field-label">Thickness</span>
        <NumField
          value={plot.errorBarWidthPt}
          min={0.1}
          max={10}
          step={0.25}
          width={56}
          allowEmpty
          placeholder={String(ERROR_BAR_PT)}
          ariaLabel="Error bar thickness in points"
          testId="error-bar-width"
          onCommit={(v) => onPlot((p) => ({ ...p, errorBarWidthPt: v ?? undefined }), v === null ? 'Reset error bar thickness' : `Set error bar thickness to ${v} pt`)}
        />
        <span className="sc-field-unit">pt</span>
      </div>
      {caps && (
        <div className="sc-spread" style={{ gap: 6 }}>
          <Check
            testId="error-bar-caps"
            checked={!none}
            onChange={(on) => onPlot((p) => ({ ...p, errorCapWidthPt: on ? undefined : 0 }), on ? 'Drew caps on the error bars' : 'Removed the caps of the error bars')}
          >
            Caps
          </Check>
          {!none && (
            <label className="sc-row" style={{ gap: 4 }} title="Width of the caps. Empty: the standard width.">
              <NumField
                value={plot.errorCapWidthPt}
                min={0.5}
                max={60}
                step={0.5}
                width={56}
                allowEmpty
                placeholder="auto"
                ariaLabel="Error bar cap width in points"
                testId="error-bar-cap-width"
                onCommit={(v) => onPlot((p) => ({ ...p, errorCapWidthPt: v ?? undefined }), v === null ? 'Reset the caps of the error bars' : `Set error bar caps to ${v} pt`)}
              />
              <span className="sc-field-unit">pt</span>
            </label>
          )}
        </div>
      )}
    </div>
  );
}

/** What a survival graph draws beside its curves. */
export function SurvivalOptions({ plot, compared, onPlot }: { plot: PlotSpec; compared: { logRank: boolean; hazardRatio: boolean }; onPlot: PlotEdit }) {
  const now: SurvivalPlotOptions = {
    ...SURVIVAL_DEFAULTS,
    ...(plot.showConfidenceBands === undefined ? {} : { showConfidenceBand: plot.showConfidenceBands }),
    ...plot.survival,
  };
  const row = (key: keyof SurvivalPlotOptions, label: string) => (
    <Check key={key} testId={`survival-${key}`} checked={now[key]} onChange={(on) => onPlot((p) => ({ ...p, survival: { ...now, ...p.survival, [key]: on } }), `${on ? 'Showed' : 'Hid'} ${label.toLowerCase()}`)}>
      {label}
    </Check>
  );
  return (
    <>
      {row('showConfidenceBand', '95% confidence bands')}
      {row('showCensorTicks', 'Censored subjects')}
      {row('showMedianLines', 'Median survival lines')}
      {row('showRiskTable', 'Numbers at risk')}
      {compared.logRank && row('showLogRankP', 'P value of the comparison')}
      {compared.hazardRatio && row('showHazardRatio', 'Hazard ratio')}
    </>
  );
}

/** What a ROC graph draws beside its curves. */
export function RocOptions({ plot, onPlot }: { plot: PlotSpec; onPlot: PlotEdit }) {
  const row = (key: 'showCutoff' | 'showAuc' | 'showChanceLine', label: string) => (
    <Check testId={`roc-${key}`} checked={plot.roc?.[key] !== false} onChange={(on) => onPlot((p) => ({ ...p, roc: { ...p.roc, [key]: on ? undefined : false } }), `${on ? 'Showed' : 'Hid'} ${label.toLowerCase()}`)}>
      {label}
    </Check>
  );
  return (
    <>
      {row('showAuc', 'Area under the curve in the legend')}
      {row('showCutoff', 'Best cutoff on each curve')}
      {row('showChanceLine', 'Chance line')}
    </>
  );
}

/** Size of the hole of a pie; none makes it a full pie. */
export function PieHoleRow({ plot, onPlot }: { plot: PlotSpec; onPlot: PlotEdit }) {
  return (
    <SliderRow
      label="Hole"
      title="Size of the hole, as a share of the width. 0 draws a full pie."
      testId="pie-hole"
      value={plot.pieHolePct}
      auto={48}
      min={0}
      max={90}
      step={5}
      unit="%"
      onChange={(v, summary) => onPlot((p) => ({ ...p, pieHolePct: v }), summary)}
    />
  );
}

/** Colours, sizes and values of a nested graph (values, with the mean of each experiment). */
export function NestedOptions({ plot, replicate, onPlot }: { plot: PlotSpec; /** What one experiment is called. */ replicate: string; onPlot: PlotEdit }) {
  const now = { ...NESTED_DEFAULTS, ...plot.superplot };
  const set = (patch: Partial<SuperPlotOptions>, summary: string) => onPlot((p) => ({ ...p, superplot: { ...NESTED_DEFAULTS, ...p.superplot, ...patch } }), summary);
  const size = (key: 'techDotSizePt' | 'bioMeanSizePt', label: string, testId: string) => (
    <div className="sc-field-row sc-field-size">
      <span className="sc-field-label">{label}</span>
      <NumField value={now[key]} min={0.5} max={20} step={0.5} width={56} ariaLabel={`${label} in points`} testId={testId} onCommit={(v) => v !== null && set({ [key]: v }, `Set ${label.toLowerCase()} to ${v} pt`)} />
      <span className="sc-field-unit">pt</span>
    </div>
  );
  return (
    <>
      <div className="sc-field-row-2">
        <span className="sc-field-label">Color by</span>
        <select
          className="sc-select"
          aria-label="Color the values by"
          data-testid="nested-color-by"
          value={now.colorBy}
          onChange={(e) => set({ colorBy: e.target.value as SuperPlotOptions['colorBy'] }, `Colored the values by ${e.target.value === 'group' ? 'group' : replicate}`)}
        >
          <option value="batch">{replicate.charAt(0).toUpperCase() + replicate.slice(1)}</option>
          <option value="group">Group</option>
        </select>
      </div>
      {size('bioMeanSizePt', 'Mean size', 'nested-mean-size')}
      <Check testId="nested-values" checked={now.showTechDots} onChange={(on) => set({ showTechDots: on }, `${on ? 'Showed' : 'Hid'} the individual values`)}>
        Individual values
      </Check>
      {now.showTechDots && (
        <>
          {size('techDotSizePt', 'Value size', 'nested-value-size')}
          <div className="sc-field-row sc-field-size">
            <span className="sc-field-label">Value strength</span>
            <NumField
              value={Math.round(now.techDotOpacity * 100)}
              min={5}
              max={100}
              step={5}
              width={56}
              ariaLabel="Strength of the individual values in percent"
              testId="nested-value-opacity"
              onCommit={(v) => v !== null && set({ techDotOpacity: v / 100 }, `Set the strength of the values to ${v}%`)}
            />
            <span className="sc-field-unit">%</span>
          </div>
        </>
      )}
      <Check testId="nested-connect" checked={now.showConnectingLines === true} onChange={(on) => set({ showConnectingLines: on || undefined }, `${on ? 'Joined' : 'Separated'} the means of the same ${replicate}`)}>
        Join means of the same {replicate}
      </Check>
    </>
  );
}

/** Graphs that find an empty corner for their legend until the user picks one. */
const FINDS_CORNER: ReadonlySet<PlotSpec['kind']> = new Set<PlotSpec['kind']>(['roc', 'qq', 'pca_biplot']);

/** Where the legend is, for the section's badge. */
export function legendPlaceLabel(plot: PlotSpec): string {
  if (!plot.legend.visible) return 'Hidden';
  if (FINDS_CORNER.has(plot.kind) && legendCornerIsAutomatic(plot.legend)) return 'automatic';
  return plot.legend.position.replace('_', ' ');
}

/** Where the legend goes, and its frame. */
export function LegendPlaceControls({ plot, corners, onPlot }: { plot: PlotSpec; corners: boolean; onPlot: PlotEdit }) {
  const finds = FINDS_CORNER.has(plot.kind);
  const setLegend = (patch: Partial<LegendSpec>, summary?: string) => onPlot((p) => ({ ...p, legend: { ...p.legend, ...patch } }), summary);
  return (
    <>
      <div className="sc-row" style={{ gap: 14 }}>
        <Check testId="legend-visible" checked={plot.legend.visible} onChange={(on) => setLegend({ visible: on }, on ? 'Showed the legend' : 'Hid the legend')}>
          Visible
        </Check>
        <Check
          testId="legend-frame"
          checked={legendIsFramed(plot)}
          onChange={(on) => setLegend({ frame: on, frameOff: on ? undefined : true }, on ? 'Framed the legend' : 'Removed the frame of the legend')}
        >
          Frame
        </Check>
      </div>
      {corners && (
        <div className="sc-field-row-2">
          <span className="sc-field-label">Position</span>
          <select
            className="sc-select"
            aria-label="Legend anchor"
            data-testid="legend-position"
            value={finds && legendCornerIsAutomatic(plot.legend) ? 'auto' : plot.legend.position}
            onChange={(e) => {
              const position = e.target.value === 'auto' ? 'top_right' : (e.target.value as LegendSpec['position']);
              onPlot((p) => ({
                ...p,
                legend: {
                  ...p.legend,
                  position,
                  cornerChosen: finds && e.target.value !== 'auto' ? true : undefined,
                  offsetMm: position === 'custom' ? p.legend.offsetMm : undefined,
                },
              }), 'Moved the legend');
            }}
          >
            {finds && <option value="auto">Automatic</option>}
            <option value="top_right">Top Right</option>
            <option value="top_left">Top Left</option>
            <option value="bottom_right">Bottom Right</option>
            <option value="bottom_left">Bottom Left</option>
            <option value="outside_right">Outside Right</option>
            <option value="outside_top">Outside Top</option>
            <option value="custom">Custom (Dragged)</option>
          </select>
        </div>
      )}
    </>
  );
}
