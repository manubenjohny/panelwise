import { useState, type ReactNode } from 'react';
import {
  GRAPH_TYPE_LABEL,
  GRAPH_TYPE_TITLE,
  ROW_TITLES_LABEL_ID,
  VOLCANO_DEFAULT_COLOURS,
  forestData,
  graphTypeOfPlot,
  graphTypesForTable,
  guessForestColumns,
  guessVolcanoColumns,
  pColumnIsNegLog10,
  rasterTimeStyle,
  tableColumnsView,
  withGraphType,
  type AxisDisplayStyle,
  type DataTable,
  type ForestPlotOptions,
  type PlotSpec,
  type RasterPlotOptions,
  type SpectrumPlotOptions,
  type TableColumnsView,
  type TableGraphType,
  type VolcanoPlotOptions,
} from '@sigcurve/stat-core';
import { CollapsibleSection } from '../UI';
import { NumField } from '../traces/traceControls';
import '../../styles/traces.css';

export type GraphTypeOnPlot = (fn: (p: PlotSpec) => PlotSpec, summary: string) => void;

/** Column choice meaning "no column". */
const NONE = '__none';

const SUMMARY: Record<TableGraphType, string> = {
  graph: 'Drew the data as a graph',
  heatmap: 'Drew the data as a heatmap',
  volcano: 'Drew the data as a volcano plot',
  forest: 'Drew the data as a forest plot',
  spectrum: 'Drew the data as a mass spectrum',
  raster: 'Drew the data as an event raster',
};

const SECTION_TITLE: Record<TableGraphType, string> = {
  graph: 'Graph',
  heatmap: 'Heatmap',
  volcano: 'Volcano plot',
  forest: 'Forest plot',
  spectrum: 'Mass spectrum',
  raster: 'Event raster',
};

// ---------------------------------------------------------------------------
// Draw as
// ---------------------------------------------------------------------------

/** "Draw as": the graph types that fit the table. Nothing when the table has only its own graph. */
export function DrawAsPicker({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  const current = graphTypeOfPlot(plot);
  const types = graphTypesForTable(table);
  if (!types.includes(current)) types.push(current);
  if (types.length < 2) return null;
  return (
    <div className="sc-spread" style={{ gap: 8, alignItems: 'flex-start' }}>
      <span className="sc-field-label" style={{ paddingTop: 6, flex: 'none' }}>
        Draw as
      </span>
      <div className="sc-subtabs" role="group" aria-label="Draw as" style={{ padding: 2, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
        {types.map((t) => (
          <button
            key={t}
            type="button"
            className={`sc-subtab ${current === t ? 'active' : ''}`}
            style={{ minHeight: 24, padding: '0 10px', fontSize: 11 }}
            aria-pressed={current === t}
            title={GRAPH_TYPE_TITLE[t]}
            data-testid={`draw-as-${t}`}
            onClick={() => current !== t && onPlot((p) => withGraphType(p, table, t), SUMMARY[t])}
          >
            {GRAPH_TYPE_LABEL[t]}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Small controls
// ---------------------------------------------------------------------------

function Row({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <label className="sc-spread" style={{ gap: 8, fontSize: 12 }} title={title}>
      <span>{label}</span>
      {children}
    </label>
  );
}

function Select<T extends string>({
  value,
  options,
  onChange,
  testId,
  ariaLabel,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  testId: string;
  ariaLabel?: string;
}) {
  return (
    <select className="sc-select" style={{ maxWidth: 170 }} data-testid={testId} aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

function Check({ checked, onChange, testId, children }: { checked: boolean; onChange: (v: boolean) => void; testId: string; children: ReactNode }) {
  return (
    <label className="sc-row" style={{ gap: 6, fontSize: 12 }}>
      <input type="checkbox" data-testid={testId} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

function Colour({ value, onChange, testId, ariaLabel }: { value: string; onChange: (v: string) => void; testId: string; ariaLabel: string }) {
  return (
    <input
      type="color"
      className="sc-color-input"
      style={{ width: 34, height: 22, padding: 0, border: '1px solid var(--line)', borderRadius: 4, background: 'none' }}
      aria-label={ariaLabel}
      data-testid={testId}
      value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/** A comma-separated list, committed on blur / Enter. */
function ListField({ value, onCommit, testId, placeholder, ariaLabel }: { value: string; onCommit: (v: string) => void; testId: string; placeholder?: string; ariaLabel: string }) {
  return (
    <input
      className="sc-input"
      style={{ width: 150 }}
      aria-label={ariaLabel}
      data-testid={testId}
      placeholder={placeholder}
      defaultValue={value}
      key={value}
      onBlur={(e) => e.target.value !== value && onCommit(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

const Note = ({ children }: { children: ReactNode }) => (
  <span className="sc-section-muted" style={{ fontSize: 11, lineHeight: 1.4 }}>
    {children}
  </span>
);

function numericOptions(view: TableColumnsView, none?: string) {
  return [...(none ? [{ value: NONE, label: none }] : []), ...view.numeric.map((c) => ({ value: c.id, label: c.name }))];
}

function nameOptions(view: TableColumnsView) {
  return [
    ...view.text.map((c) => ({ value: c.id, label: c.name })),
    ...(view.hasRowTitles ? [{ value: ROW_TITLES_LABEL_ID, label: 'Row titles' }] : []),
  ];
}

/** The chosen column, else the guess, else the first. */
const pick = (view: TableColumnsView, chosen: string | undefined, guess: string | undefined) =>
  (chosen && view.numeric.some((c) => c.id === chosen) ? chosen : undefined) ?? guess ?? view.numeric[0]?.id ?? '';

const parseList = (v: string) =>
  v
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);

// ---------------------------------------------------------------------------
// Volcano
// ---------------------------------------------------------------------------

function VolcanoControls({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  const view = tableColumnsView(table);
  if (!view || view.numeric.length < 2) return <Note>A volcano plot needs a table with a fold-change column and a P column, one row per gene or protein.</Note>;
  const o: VolcanoPlotOptions = plot.volcano ?? {};
  const set = (patch: Partial<VolcanoPlotOptions>, summary: string) => onPlot((p) => ({ ...p, volcano: { ...(p.volcano ?? {}), ...patch } }), summary);
  const guess = guessVolcanoColumns(view);
  const fcId = pick(view, o.foldChangeColumnId, guess.foldChangeId);
  const pId = pick(view, o.pValueColumnId, guess.pValueId);
  const pCol = view.numeric.find((c) => c.id === pId);
  const detected = pCol ? pColumnIsNegLog10(pCol) : false;
  const names = nameOptions(view);
  return (
    <>
      <Row label="Fold change">
        <Select testId="volcano-fc-column" ariaLabel="Fold-change column" value={fcId} options={numericOptions(view)} onChange={(v) => set({ foldChangeColumnId: v }, 'Changed the fold-change column')} />
      </Row>
      <Row label="P value">
        <Select testId="volcano-p-column" ariaLabel="P column" value={pId} options={numericOptions(view)} onChange={(v) => set({ pValueColumnId: v }, 'Changed the P column')} />
      </Row>
      <Row label="P column holds">
        <Select
          testId="volcano-p-format"
          value={o.pIsNegLog10 === undefined ? 'auto' : o.pIsNegLog10 ? 'log' : 'p'}
          options={[
            { value: 'auto', label: `Detect (${detected ? '−log10 P' : 'P'})` },
            { value: 'p', label: 'P (0 to 1)' },
            { value: 'log', label: '−log10 P' },
          ]}
          onChange={(v) => set({ pIsNegLog10: v === 'auto' ? undefined : v === 'log' }, 'Changed how P is read')}
        />
      </Row>
      {names.length > 0 && (
        <Row label="Names">
          <Select
            testId="volcano-label-column"
            value={o.labelColumnId && names.some((n) => n.value === o.labelColumnId) ? o.labelColumnId : names[0]!.value}
            options={names}
            onChange={(v) => set({ labelColumnId: v }, 'Changed the name column')}
          />
        </Row>
      )}
      <Row label="Fold-change cutoff (±)" title="A hit changes by at least this much (on the column's scale, usually log2).">
        <NumField testId="volcano-fc-threshold" ariaLabel="Fold-change cutoff" value={o.foldChangeThreshold ?? 1} min={0} onCommit={(v) => set({ foldChangeThreshold: v ?? undefined }, 'Changed the fold-change cutoff')} />
      </Row>
      <Row label="P cutoff">
        <NumField testId="volcano-p-threshold" ariaLabel="P cutoff" value={o.pThreshold ?? 0.05} min={1e-300} max={1} onCommit={(v) => set({ pThreshold: v ?? undefined }, 'Changed the P cutoff')} />
      </Row>
      <Row label="Label top hits">
        <NumField testId="volcano-label-top" ariaLabel="Number of hits to label" value={o.labelTop ?? 10} min={0} max={500} step={1} onCommit={(v) => set({ labelTop: v === null ? undefined : Math.round(v) }, 'Changed how many hits are labelled')} />
      </Row>
      <Row label="Also label">
        <ListField
          testId="volcano-label-names"
          ariaLabel="Names to label"
          placeholder="e.g. Fos, Arc"
          value={(o.labelNames ?? []).join(', ')}
          onCommit={(v) => set({ labelNames: parseList(v) }, 'Changed the labelled names')}
        />
      </Row>
      <Row label="Colours (up, down, other)">
        <span className="sc-row" style={{ gap: 4 }}>
          <Colour testId="volcano-up-colour" ariaLabel="Up colour" value={o.upColor ?? VOLCANO_DEFAULT_COLOURS.up} onChange={(v) => set({ upColor: v }, 'Changed the up colour')} />
          <Colour testId="volcano-down-colour" ariaLabel="Down colour" value={o.downColor ?? VOLCANO_DEFAULT_COLOURS.down} onChange={(v) => set({ downColor: v }, 'Changed the down colour')} />
          <Colour testId="volcano-ns-colour" ariaLabel="Not significant colour" value={o.nsColor ?? VOLCANO_DEFAULT_COLOURS.ns} onChange={(v) => set({ nsColor: v }, 'Changed the colour of other points')} />
        </span>
      </Row>
      <Row label="Point size (pt)">
        <NumField testId="volcano-point-size" ariaLabel="Point size" value={o.pointSizePt ?? 3} min={0.5} max={20} onCommit={(v) => set({ pointSizePt: v ?? undefined }, 'Changed the point size')} />
      </Row>
      <Check testId="volcano-show-counts" checked={o.showCounts !== false} onChange={(v) => set({ showCounts: v ? undefined : false }, v ? 'Showed the hit counts' : 'Hid the hit counts')}>
        Show the number up and down
      </Check>
      <Note>One point per row. P = 0 is drawn at the top. Excluded values are left out.</Note>
    </>
  );
}

// ---------------------------------------------------------------------------
// Forest
// ---------------------------------------------------------------------------

function ForestControls({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  const view = tableColumnsView(table);
  if (!view || !table || view.numeric.length === 0) return <Note>A forest plot needs a table with an estimate, lower and upper limit per row.</Note>;
  const o: ForestPlotOptions = plot.forest ?? {};
  const set = (patch: Partial<ForestPlotOptions>, summary: string) => onPlot((p) => ({ ...p, forest: { ...(p.forest ?? {}), ...patch } }), summary);
  const guess = guessForestColumns(view);
  const data = forestData(table, o);
  const colChoice = (chosen: string | undefined, guessed: string | undefined) =>
    chosen === NONE ? NONE : chosen && view.numeric.some((c) => c.id === chosen) ? chosen : (guessed ?? NONE);
  const names = nameOptions(view);
  const allPositive = data ? data.rows.every((r) => r.heading || (r.estimate > 0 && !(r.lower <= 0) && !(r.upper <= 0))) : false;
  return (
    <>
      {names.length > 0 && (
        <Row label="Labels">
          <Select
            testId="forest-label-column"
            value={o.labelColumnId && names.some((n) => n.value === o.labelColumnId) ? o.labelColumnId : names[0]!.value}
            options={names}
            onChange={(v) => set({ labelColumnId: v }, 'Changed the label column')}
          />
        </Row>
      )}
      <Row label="Estimate">
        <Select testId="forest-estimate-column" value={pick(view, o.estimateColumnId, guess.estimateId)} options={numericOptions(view)} onChange={(v) => set({ estimateColumnId: v }, 'Changed the estimate column')} />
      </Row>
      <Row label="Lower limit">
        <Select testId="forest-lower-column" value={colChoice(o.lowerColumnId, guess.lowerId)} options={numericOptions(view, 'None')} onChange={(v) => set({ lowerColumnId: v }, 'Changed the lower-limit column')} />
      </Row>
      <Row label="Upper limit">
        <Select testId="forest-upper-column" value={colChoice(o.upperColumnId, guess.upperId)} options={numericOptions(view, 'None')} onChange={(v) => set({ upperColumnId: v }, 'Changed the upper-limit column')} />
      </Row>
      <Row label="Marker size by">
        <Select
          testId="forest-weight-column"
          value={o.weightColumnId && view.numeric.some((c) => c.id === o.weightColumnId) ? o.weightColumnId : NONE}
          options={numericOptions(view, 'Same size')}
          onChange={(v) => set({ weightColumnId: v === NONE ? undefined : v }, 'Changed the marker weights')}
        />
      </Row>
      <Row label="Line of no effect">
        <Select
          testId="forest-reference"
          value={o.reference ?? 'auto'}
          options={[
            { value: 'auto', label: `Auto (at ${data?.ratio ? 1 : 0})` },
            { value: 'zero', label: 'At 0 (differences)' },
            { value: 'one', label: 'At 1 (ratios)' },
            { value: 'none', label: 'None' },
          ]}
          onChange={(v) => set({ reference: v === 'auto' ? undefined : v }, 'Changed the line of no effect')}
        />
      </Row>
      <Check
        testId="forest-log"
        checked={data?.logScale ?? false}
        onChange={(v) => set({ logScale: v }, v ? 'Drew the estimates on a log axis' : 'Drew the estimates on a linear axis')}
      >
        Log axis{allPositive ? '' : ' (needs all values above 0)'}
      </Check>
      <Check testId="forest-show-values" checked={o.showValues !== false} onChange={(v) => set({ showValues: v ? undefined : false }, v ? 'Showed the values' : 'Hid the values')}>
        Write the values on the right
      </Check>
      <Row label="Decimals">
        <NumField testId="forest-decimals" ariaLabel="Decimals" value={o.decimals ?? 2} min={0} max={6} step={1} onCommit={(v) => set({ decimals: v === null ? undefined : Math.round(v) }, 'Changed the decimals')} />
      </Row>
      <Row label="Marker size (pt)">
        <NumField testId="forest-marker-size" ariaLabel="Marker size" value={o.markerSizePt ?? 5} min={1} max={20} onCommit={(v) => set({ markerSizePt: v ?? undefined }, 'Changed the marker size')} />
      </Row>
      <Row label="Colour">
        <Colour testId="forest-colour" ariaLabel="Colour" value={o.color ?? '#000000'} onChange={(v) => set({ color: v }, 'Changed the forest plot colour')} />
      </Row>
      <Note>Rows top to bottom as in the table. A row with a name and no estimate is a heading.</Note>
    </>
  );
}

// ---------------------------------------------------------------------------
// Spectrum
// ---------------------------------------------------------------------------

function RangeFields({ plot, onPlot, testPrefix, what }: { plot: PlotSpec; onPlot: GraphTypeOnPlot; testPrefix: string; what: string }) {
  const setAxis = (patch: { min?: number; max?: number }, summary: string) => onPlot((p) => ({ ...p, xAxis: { ...p.xAxis, ...patch } }), summary);
  return (
    <Row label={what}>
      <span className="sc-row" style={{ gap: 4 }}>
        <NumField testId={`${testPrefix}-x-min`} ariaLabel={`${what} from`} placeholder="auto" allowEmpty width={60} value={plot.xAxis.min} onCommit={(v) => setAxis({ min: v ?? undefined }, `Changed the ${what.toLowerCase()}`)} />
        <span>to</span>
        <NumField testId={`${testPrefix}-x-max`} ariaLabel={`${what} to`} placeholder="auto" allowEmpty width={60} value={plot.xAxis.max} onCommit={(v) => setAxis({ max: v ?? undefined }, `Changed the ${what.toLowerCase()}`)} />
      </span>
    </Row>
  );
}

function SpectrumControls({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  if (!table || table.kind !== 'xy') return <Note>A spectrum needs an XY table: X is m/z, Y is intensity.</Note>;
  const o: SpectrumPlotOptions = plot.spectrum ?? {};
  const set = (patch: Partial<SpectrumPlotOptions>, summary: string) => onPlot((p) => ({ ...p, spectrum: { ...(p.spectrum ?? {}), ...patch } }), summary);
  return (
    <>
      {table.series.length > 1 && (
        <Row label="Data set">
          <Select
            testId="spectrum-series"
            value={o.seriesId && table.series.some((s) => s.id === o.seriesId) ? o.seriesId : table.series[0]!.id}
            options={table.series.map((s) => ({ value: s.id, label: s.name }))}
            onChange={(v) => set({ seriesId: v }, 'Changed the spectrum data set')}
          />
        </Row>
      )}
      <Row label="Intensity">
        <Select
          testId="spectrum-intensity"
          value={o.intensity ?? 'relative'}
          options={[
            { value: 'relative', label: '% of tallest peak' },
            { value: 'raw', label: 'As entered' },
          ]}
          onChange={(v) => set({ intensity: v === 'relative' ? undefined : v }, 'Changed the intensity scale')}
        />
      </Row>
      <Row label="Draw">
        <Select
          testId="spectrum-style"
          value={o.style ?? 'sticks'}
          options={[
            { value: 'sticks', label: 'Sticks (centroids)' },
            { value: 'profile', label: 'Profile line' },
          ]}
          onChange={(v) => set({ style: v === 'sticks' ? undefined : v }, 'Changed how the spectrum is drawn')}
        />
      </Row>
      <RangeFields plot={plot} onPlot={onPlot} testPrefix="spectrum" what="m/z range" />
      <Row label="Label tallest peaks">
        <NumField testId="spectrum-label-top" ariaLabel="Number of peaks to label" value={o.labelTop ?? 5} min={0} max={200} step={1} onCommit={(v) => set({ labelTop: v === null ? undefined : Math.round(v) }, 'Changed how many peaks are labelled')} />
      </Row>
      <Row label="Also label m/z">
        <ListField
          testId="spectrum-label-mz"
          ariaLabel="m/z to label"
          placeholder="e.g. 445.12"
          value={(o.labelMz ?? []).join(', ')}
          onCommit={(v) => set({ labelMz: parseList(v).map((s) => Number(s.replace('−', '-'))).filter(Number.isFinite) }, 'Changed the labelled m/z')}
        />
      </Row>
      <Row label="Decimals">
        <NumField testId="spectrum-decimals" ariaLabel="Decimals" value={o.decimals ?? 2} min={0} max={6} step={1} onCommit={(v) => set({ decimals: v === null ? undefined : Math.round(v) }, 'Changed the label decimals')} />
      </Row>
      <Row label="Space between labels (mm)">
        <NumField testId="spectrum-label-gap" ariaLabel="Space between labels" value={o.labelGapMm ?? 1} min={0} max={20} onCommit={(v) => set({ labelGapMm: v ?? undefined }, 'Changed the label spacing')} />
      </Row>
      <Row label="Line (pt)">
        <span className="sc-row" style={{ gap: 4 }}>
          <NumField testId="spectrum-line-width" ariaLabel="Line width" value={o.lineWidthPt ?? 0.75} min={0.1} max={10} width={56} onCommit={(v) => set({ lineWidthPt: v ?? undefined }, 'Changed the line width')} />
          <Colour testId="spectrum-colour" ariaLabel="Colour" value={o.color ?? '#000000'} onChange={(v) => set({ color: v }, 'Changed the spectrum colour')} />
        </span>
      </Row>
      <Note>Replicates are averaged. A peak is labelled only where its label clears the other labels and taller peaks.</Note>
    </>
  );
}

// ---------------------------------------------------------------------------
// Raster
// ---------------------------------------------------------------------------

function RasterControls({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  const view = tableColumnsView(table);
  if (!view || view.numeric.length === 0) return <Note>An event raster needs one column of event times per trial or cell.</Note>;
  const o: RasterPlotOptions = plot.raster ?? {};
  const set = (patch: Partial<RasterPlotOptions>, summary: string) => onPlot((p) => ({ ...p, raster: { ...(p.raster ?? {}), ...patch } }), summary);
  const stim = o.stimulus ?? null;
  const time = rasterTimeStyle(plot);
  return (
    <>
      <Row label="Order of rows">
        <Select
          testId="raster-sort"
          value={o.sort ?? 'none'}
          options={[
            { value: 'none', label: 'As in the table' },
            { value: 'first_event', label: 'By first event' },
            { value: 'count', label: 'By number of events' },
          ]}
          onChange={(v) => set({ sort: v === 'none' ? undefined : v }, 'Changed the order of the rows')}
        />
      </Row>
      <Row label="Row labels">
        <Select
          testId="raster-row-labels"
          value={o.rowLabels ?? 'auto'}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'names', label: 'Column names' },
            { value: 'numbers', label: 'Numbers' },
            { value: 'none', label: 'None' },
          ]}
          onChange={(v) => set({ rowLabels: v === 'auto' ? undefined : v }, 'Changed the row labels')}
        />
      </Row>
      <Row label="Time">
        <Select<AxisDisplayStyle>
          testId="raster-time"
          value={time}
          options={[
            { value: 'axis', label: 'Axis' },
            { value: 'scale_bar', label: 'Scale bar' },
            { value: 'hidden', label: 'None' },
          ]}
          onChange={(v) => onPlot((p) => ({ ...p, xAxis: { ...p.xAxis, style: v } }), v === 'scale_bar' ? 'Showed time as a scale bar' : v === 'axis' ? 'Showed a time axis' : 'Hid the time axis')}
        />
      </Row>
      <RangeFields plot={plot} onPlot={onPlot} testPrefix="raster" what="Time range" />
      <Row label="Tick height (% of row)">
        <NumField
          testId="raster-tick-height"
          ariaLabel="Tick height"
          value={Math.round((o.tickHeight ?? 0.8) * 100)}
          min={5}
          max={100}
          step={5}
          onCommit={(v) => set({ tickHeight: v === null ? undefined : v / 100 }, 'Changed the tick height')}
        />
      </Row>
      <Row label="Tick (pt)">
        <span className="sc-row" style={{ gap: 4 }}>
          <NumField testId="raster-tick-width" ariaLabel="Tick width" value={o.tickWidthPt ?? 0.75} min={0.1} max={10} width={56} onCommit={(v) => set({ tickWidthPt: v ?? undefined }, 'Changed the tick width')} />
          <Colour testId="raster-colour" ariaLabel="Tick colour" value={o.color ?? '#000000'} onChange={(v) => set({ color: v }, 'Changed the tick colour')} />
        </span>
      </Row>
      <Check
        testId="raster-stimulus"
        checked={Boolean(stim)}
        onChange={(v) => set({ stimulus: v ? { start: 0, end: 1 } : null }, v ? 'Shaded the stimulus' : 'Removed the stimulus shading')}
      >
        Shade a stimulus window
      </Check>
      {stim && (
        <>
          <Row label="From / to">
            <span className="sc-row" style={{ gap: 4 }}>
              <NumField testId="raster-stimulus-start" ariaLabel="Stimulus start" width={60} value={stim.start} onCommit={(v) => v !== null && set({ stimulus: { ...stim, start: v } }, 'Changed the stimulus window')} />
              <span>to</span>
              <NumField testId="raster-stimulus-end" ariaLabel="Stimulus end" width={60} value={stim.end} onCommit={(v) => v !== null && set({ stimulus: { ...stim, end: v } }, 'Changed the stimulus window')} />
            </span>
          </Row>
          <Row label="Label">
            <ListField
              testId="raster-stimulus-label"
              ariaLabel="Stimulus label"
              placeholder="e.g. Light"
              value={stim.label ?? ''}
              onCommit={(v) => set({ stimulus: { start: stim.start, end: stim.end, ...(v.trim() ? { label: v.trim() } : {}) } }, 'Changed the stimulus label')}
            />
          </Row>
        </>
      )}
      <Note>Each column is a trial or cell; its values are event times in the table's time unit.</Note>
    </>
  );
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

/** The settings of a volcano, forest, spectrum or raster graph (nothing for other graphs). */
export function FigureGraphSection({ plot, table, onPlot }: { plot: PlotSpec; table: DataTable | undefined; onPlot: GraphTypeOnPlot }) {
  const [open, setOpen] = useState(true);
  const type = graphTypeOfPlot(plot);
  if (type === 'graph' || type === 'heatmap') return null;
  const body =
    type === 'volcano' ? (
      <VolcanoControls plot={plot} table={table} onPlot={onPlot} />
    ) : type === 'forest' ? (
      <ForestControls plot={plot} table={table} onPlot={onPlot} />
    ) : type === 'spectrum' ? (
      <SpectrumControls plot={plot} table={table} onPlot={onPlot} />
    ) : (
      <RasterControls plot={plot} table={table} onPlot={onPlot} />
    );
  return (
    <CollapsibleSection id={`figure-${type}`} title={SECTION_TITLE[type]} open={open} onToggle={() => setOpen((v) => !v)}>
      <div className="sc-col" style={{ gap: 6 }} data-testid={`${type}-controls`}>
        {body}
      </div>
    </CollapsibleSection>
  );
}
