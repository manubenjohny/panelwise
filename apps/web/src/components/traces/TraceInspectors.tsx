/** Inspector panels for trace graphs and for recordings (trace sets). */
import { figureOfPlot, figureTypography, plotInItsFigure, plotOwnFont, plotOwnFontSize, withPlotFont, withPlotFontSize, withPlotFontSizeOwn } from '@sigcurve/stat-core';
import { FontField } from '../figure/FigureTextMenu';
import '../../styles/traces.css';
import { useState, type ReactNode } from 'react';
import {
  TRACE_TIME_UNIT_LABEL,
  buildTracePlotScene,
  formatHz,
  newTraceId,
  primaryTraceChannel,
  traceSampleRateHz,
  traceSetDuration,
  HEATMAP_COLOUR_MAPS,
  type EventBarSpec,
  type EventTickSpec,
  type PlotSpec,
  type ReferenceLineSpec,
  type ScaleBarSpec,
  type ShadedRegionSpec,
  type TracePlotOptions,
  type TraceSet,
} from '@sigcurve/stat-core';
import { downloadSceneExport, sceneExportLabel, type SceneExportFormat } from '../../store/importers';
import { PictureExport } from '../PictureExport';
import { useTraceActions } from '../../store/traceActions';
import { useStudio } from '../../store/workspaceStore';
import { CollapsibleSection } from '../UI';
import { Choice, Field, NumField, formatValue } from './traceControls';
import { LineColourPicker, ReferenceLineStyleControls } from '../inspector/ReferenceLineControls';
import { StimulusDesigner } from './StimulusDesigner';
import { ExemplarPicker } from './ExemplarPicker';

const PROTOCOL_COLOURS = [
  { value: '', label: 'Same as traces' },
  { value: '#808080', label: 'Grey' },
  { value: '#BDBDC2', label: 'Light grey' },
  { value: '#000000', label: 'Black' },
  { value: 'custom', label: 'Other…' },
];

function useSections(defaults: Record<string, boolean>) {
  const [open, setOpen] = useState<Record<string, boolean>>(defaults);
  return {
    isOpen: (k: string) => Boolean(open[k]),
    toggle: (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] })),
  };
}

function TextField({ value, onCommit, ariaLabel, placeholder }: { value: string; onCommit: (v: string) => void; ariaLabel: string; placeholder?: string }) {
  return (
    <input
      className="sc-input tr-text"
      data-formatted-text
      aria-label={ariaLabel}
      placeholder={placeholder}
      defaultValue={value}
      key={value}
      onBlur={(e) => {
        if (e.target.value !== value) onCommit(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

function ListBlock({ title, onAdd, addLabel, children }: { title: string; onAdd: () => void; addLabel: string; children: ReactNode }) {
  return (
    <div className="tr-listblock">
      <div className="tr-listblock-head">
        <span>{title}</span>
        <button type="button" className="sc-btn sc-btn-sm" onClick={onAdd}>
          {addLabel}
        </button>
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Trace graph
// ---------------------------------------------------------------------------

export function TracePlotInspector({ plot }: { plot: PlotSpec }) {
  const s = useStudio();
  const a = useTraceActions();
  const set = a.traceSets.find((t) => t.id === plot.sourceId);
  const { isOpen, toggle } = useSections({ source: true, traces: true, error: true, bars: true });
  const [layoutId, setLayoutId] = useState<string>(s.workspace.layouts[0]?.id ?? '');
  const opts: TracePlotOptions = plot.trace ?? { display: 'overlay' };
  const tu = set ? TRACE_TIME_UNIT_LABEL[set.timeUnit] : '';
  const ch = set ? primaryTraceChannel(set, opts.channelId) : undefined;
  const yUnit = ch?.unit ?? '';
  const sb: ScaleBarSpec = plot.scaleBars ?? {};

  const update = (patch: Partial<PlotSpec>, summary?: string) => s.updatePlot(plot.id, (p) => ({ ...p, ...patch }), summary);
  const setTrace = (patch: Partial<TracePlotOptions>, summary?: string) =>
    s.updatePlot(plot.id, (p) => ({ ...p, trace: { ...(p.trace ?? { display: 'overlay' }), ...patch } }), summary);
  const setBars = (patch: Partial<ScaleBarSpec>) => s.updatePlot(plot.id, (p) => ({ ...p, scaleBars: { ...(p.scaleBars ?? {}), ...patch } }));

  const refLines = plot.referenceLines ?? [];
  const regions = plot.shadedRegions ?? [];
  const bars = plot.eventBars ?? [];
  const ticks = plot.eventTicks ?? [];
  const setRef = (next: ReferenceLineSpec[]) => update({ referenceLines: next }, 'Changed reference lines');
  const setRegions = (next: ShadedRegionSpec[]) => update({ shadedRegions: next }, 'Changed shaded regions');
  const setEventBars = (next: EventBarSpec[]) => update({ eventBars: next }, 'Changed event bars');
  const setTicks = (next: EventTickSpec[]) => update({ eventTicks: next }, 'Changed event marks');
  const mid = set ? set.t0 + traceSetDuration(set) / 2 : 0;
  const span = set ? traceSetDuration(set) : 1;
  const hasValues = Boolean(set?.sweeps.some((sw) => sw.value !== undefined && sw.value !== null));
  const protocolSources = set
    ? [
        ...(set.protocol ? [{ value: 'epochs', label: `Protocol (${set.protocol.name})` }] : []),
        ...set.channels.filter((c) => c.role === 'command' || c.id !== ch?.id).map((c) => ({ value: c.id, label: `Channel ${c.name}` })),
      ]
    : [];

  const protoPosition = opts.protocolPosition ?? 'below';
  const protoLabels = opts.protocolLabels ?? (protoPosition === 'inset' ? 'levels' : 'scale_bar');
  const protoSourceId = opts.protocolSource ?? protocolSources[0]?.value;
  const protoUnit = protoSourceId === 'epochs' ? set?.protocol?.unit ?? '' : set?.channels.find((c) => c.id === protoSourceId)?.unit ?? '';

  const exportAs = (format: SceneExportFormat) => {
    if (!set) return;
    try {
      downloadSceneExport(buildTracePlotScene({ set, spec: { ...plotInItsFigure(s.workspace, plot), cvdSimulation: 'none' } }), plot.name, format);
    } catch (err) {
      s.notify(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    s.notify(`Exported "${plot.name}" as ${sceneExportLabel(format)}`);
  };

  return (
    <div className="sc-inspector-scroll tr-inspector" data-testid="trace-plot-inspector">
      <CollapsibleSection id="trace-source" title="Recording" open={isOpen('source')} onToggle={() => toggle('source')}>
        <Field label="Recording">
          <Choice
            ariaLabel="Recording drawn"
            value={plot.sourceId}
            options={[...a.traceSets.map((t) => ({ value: t.id, label: t.name })), ...(set ? [] : [{ value: plot.sourceId, label: '(missing)' }])]}
            onChange={(id) => {
              const next = a.traceSets.find((t) => t.id === id);
              const nc = next ? primaryTraceChannel(next) : undefined;
              update(
                {
                  sourceId: id,
                  trace: { ...opts, channelId: undefined },
                  scaleBars: { ...sb, xUnit: next ? TRACE_TIME_UNIT_LABEL[next.timeUnit] : sb.xUnit, yUnit: nc?.unit ?? '' },
                },
                'Changed recording',
              );
            }}
          />
        </Field>
        {set && set.channels.filter((c) => c.role !== 'neuropil').length > 1 && (
          <Field label="Channel">
            <Choice
              ariaLabel="Channel drawn"
              value={opts.channelId ?? ch?.id ?? ''}
              options={set.channels.filter((c) => c.role !== 'neuropil').map((c) => ({ value: c.id, label: `${c.name}${c.unit ? ` (${c.unit})` : ''}` }))}
              onChange={(channelId) => {
                const c = set.channels.find((x) => x.id === channelId);
                s.updatePlot(plot.id, (p) => ({ ...p, trace: { ...(p.trace ?? { display: 'overlay' }), channelId }, scaleBars: { ...(p.scaleBars ?? {}), yUnit: c?.unit ?? '' } }), 'Changed channel');
              }}
            />
          </Field>
        )}
        {set && (
          <div className="tr-muted tr-pad">
            {formatHz(traceSampleRateHz(set))} · {set.sweeps.length} {set.modality === 'imaging' ? 'ROIs' : 'sweeps'} ·{' '}
            <button type="button" className="tr-link" onClick={() => s.setSelection('traces', set.id)}>
              Open recording
            </button>
          </div>
        )}
      </CollapsibleSection>

      <CollapsibleSection id="trace-lines" title="Traces" open={isOpen('traces')} onToggle={() => toggle('traces')}>
        <Field label="Show">
          <Choice
            ariaLabel="Display"
            testId="trace-display"
            value={opts.display}
            options={[
              { value: 'overlay', label: 'Overlay' },
              { value: 'stacked', label: 'Stacked' },
              { value: 'mean', label: 'Mean only' },
              { value: 'mean_and_sweeps', label: 'Mean over sweeps in grey' },
              { value: 'colour_by_sweep', label: hasValues ? 'Colour by sweep value' : 'Colour by sweep' },
              { value: 'heatmap', label: set?.modality === 'imaging' ? 'Heatmap (a row per cell)' : 'Heatmap (a row per sweep)' },
            ]}
            onChange={(display) => setTrace({ display }, 'Changed trace display')}
          />
        </Field>
        {opts.display === 'heatmap' && (
          <>
            <Field label="Colours">
              <Choice
                ariaLabel="Heatmap colours"
                testId="trace-heatmap-colours"
                value={opts.heatmap?.colourMap ?? 'viridis'}
                options={HEATMAP_COLOUR_MAPS.map((m) => ({ value: m.id, label: m.label }))}
                onChange={(colourMap) => setTrace({ heatmap: { ...opts.heatmap, colourMap } }, 'Changed heatmap colours')}
              />
            </Field>
            <Field label="Order">
              <Choice
                ariaLabel="Row order"
                testId="trace-heatmap-sort"
                value={opts.heatmap?.sort ?? 'none'}
                options={[
                  { value: 'none', label: 'As recorded' },
                  { value: 'peak_time', label: 'By when they peak' },
                  { value: 'peak', label: 'By peak size (largest on top)' },
                  ...(hasValues ? [{ value: 'value' as const, label: `By ${set?.sweepValueName ?? 'sweep value'}` }] : []),
                ]}
                onChange={(sort) => setTrace({ heatmap: { ...opts.heatmap, sort } }, 'Changed heatmap order')}
              />
            </Field>
            <Field label="From" unit={yUnit}>
              <NumField
                ariaLabel="Lowest colour value"
                testId="trace-heatmap-min"
                value={opts.heatmap?.min ?? null}
                allowEmpty
                placeholder="auto"
                onCommit={(min) => setTrace({ heatmap: { ...opts.heatmap, min } }, 'Changed heatmap range')}
              />
            </Field>
            <Field label="To" unit={yUnit}>
              <NumField
                ariaLabel="Highest colour value"
                testId="trace-heatmap-max"
                value={opts.heatmap?.max ?? null}
                allowEmpty
                placeholder="auto"
                onCommit={(max) => setTrace({ heatmap: { ...opts.heatmap, max } }, 'Changed heatmap range')}
              />
            </Field>
            <Field label="Rows">
              <Choice
                ariaLabel="Row labels"
                value={opts.heatmap?.rowLabels ?? 'auto'}
                options={[
                  { value: 'auto', label: 'Names when they fit' },
                  { value: 'names', label: 'Names' },
                  { value: 'numbers', label: 'First and last number' },
                  { value: 'none', label: 'No labels' },
                ]}
                onChange={(rowLabels) => setTrace({ heatmap: { ...opts.heatmap, rowLabels } }, 'Changed heatmap row labels')}
              />
            </Field>
            <div className="tr-muted tr-pad">
              Auto colour range: the 1st to 99th percentile of what is shown. The colour grid is a lossless picture inside the vector figure.
            </div>
          </>
        )}
        {opts.display === 'colour_by_sweep' && (
          <Field label="Colours">
            <Choice
              ariaLabel="Colour ramp"
              value={opts.colourRamp ?? 'viridis'}
              options={[
                { value: 'viridis', label: 'Viridis' },
                { value: 'magma', label: 'Magma' },
                { value: 'blues', label: 'Blues' },
                { value: 'greys', label: 'Greys' },
              ]}
              onChange={(colourRamp) => setTrace({ colourRamp }, 'Changed colour ramp')}
            />
          </Field>
        )}
        {opts.display !== 'colour_by_sweep' && opts.display !== 'heatmap' && (
          <Field label="Line colour">
            <input type="color" className="tr-color" aria-label="Line colour" value={opts.color ?? '#111114'} onChange={(e) => setTrace({ color: e.target.value })} />
          </Field>
        )}
        {opts.display === 'mean_and_sweeps' && (
          <Field label="Sweep colour">
            <input type="color" className="tr-color" aria-label="Sweep colour" value={opts.sweepColor ?? '#bdbdc2'} onChange={(e) => setTrace({ sweepColor: e.target.value })} />
          </Field>
        )}
        {opts.display !== 'heatmap' && <Field label="Line width" unit="pt">
          <NumField ariaLabel="Line width" value={opts.lineWidthPt ?? 0.5} min={0.1} max={4} onCommit={(v) => setTrace({ lineWidthPt: v ?? 0.5 }, 'Changed line width')} />
        </Field>}
        {opts.display === 'stacked' && (
          <Field label="Offset" unit={yUnit}>
            <NumField ariaLabel="Stack offset" value={opts.stackOffset ?? null} allowEmpty placeholder="auto" onCommit={(v) => setTrace({ stackOffset: v }, 'Changed stack offset')} />
          </Field>
        )}
      </CollapsibleSection>

      {set && set.sweeps.length > 1 && (
        <CollapsibleSection id="trace-exemplar" title="Example trace" open={isOpen('exemplar')} onToggle={() => toggle('exemplar')}>
          {isOpen('exemplar') && <ExemplarPicker plot={plot} set={set} opts={opts} setTrace={setTrace} />}
        </CollapsibleSection>
      )}

      {opts.display !== 'heatmap' && (
      <CollapsibleSection id="trace-error" title="Error band" open={isOpen('error')} onToggle={() => toggle('error')}>
        <Field label="Band">
          <Choice
            ariaLabel="Error band"
            testId="trace-error"
            value={opts.error ?? 'auto'}
            options={[
              { value: 'auto', label: 'As in the average step' },
              { value: 'none', label: 'None' },
              { value: 'sem', label: '± SEM' },
              { value: 'sd', label: '± SD' },
              { value: 'ci95', label: '95% CI' },
            ]}
            onChange={(error) => setTrace({ error }, 'Changed error band')}
          />
        </Field>
        <Field label="Opacity">
          <input
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            aria-label="Error band opacity"
            value={opts.errorOpacity ?? 0.25}
            onChange={(e) => setTrace({ errorOpacity: Number(e.target.value) })}
          />
          <span className="tr-field-unit">{Math.round((opts.errorOpacity ?? 0.25) * 100)}%</span>
        </Field>
        <div className="tr-muted tr-pad">The band is drawn around the mean in the mean modes, and in overlay when the processing averages.</div>
      </CollapsibleSection>
      )}

      <CollapsibleSection id="trace-bars" title="Scale bars and axes" open={isOpen('bars')} onToggle={() => toggle('bars')}>
        <Field label="Style">
          <Choice
            ariaLabel="Axis style"
            testId="trace-axis-style"
            value={plot.axisStyle ?? 'scale_bars'}
            options={[
              { value: 'scale_bars', label: 'Scale bars' },
              { value: 'axes', label: 'Axes' },
              { value: 'none', label: 'Neither' },
            ]}
            onChange={(axisStyle) => update({ axisStyle }, 'Changed axis style')}
          />
        </Field>
        {(plot.axisStyle ?? 'scale_bars') === 'scale_bars' && (
          <>
            <Field label="Time bar" unit={tu}>
              <NumField ariaLabel="Time scale bar length" value={sb.xLength ?? null} allowEmpty placeholder="auto" onCommit={(v) => setBars({ xLength: v })} />
            </Field>
            <Field label={`${ch?.name ?? 'Signal'} bar`} unit={yUnit}>
              <NumField ariaLabel="Signal scale bar length" value={sb.yLength ?? null} allowEmpty placeholder="auto" onCommit={(v) => setBars({ yLength: v })} />
            </Field>
            <Field label="Time label">
              <TextField ariaLabel="Time bar label" value={sb.xLabel ?? ''} placeholder="automatic" onCommit={(v) => setBars({ xLabel: v || undefined })} />
            </Field>
            <Field label="Signal label">
              <TextField ariaLabel="Signal bar label" value={sb.yLabel ?? ''} placeholder="automatic" onCommit={(v) => setBars({ yLabel: v || undefined })} />
            </Field>
            <label className="tr-check">
              <input type="checkbox" checked={sb.showX !== false} onChange={(e) => setBars({ showX: e.target.checked })} /> Time bar
            </label>
            <label className="tr-check">
              <input type="checkbox" checked={sb.showY !== false} onChange={(e) => setBars({ showY: e.target.checked })} /> Signal bar
            </label>
            <Field label="Corner">
              <Choice
                ariaLabel="Scale bar corner"
                value={sb.position === 'bottom_left' ? 'bottom_left' : 'bottom_right'}
                options={[
                  { value: 'bottom_right', label: 'Bottom right' },
                  { value: 'bottom_left', label: 'Bottom left' },
                ]}
                onChange={(position) => setBars({ position })}
              />
            </Field>
            <Field label="Shape">
              <Choice
                ariaLabel="Scale bar shape"
                value={sb.style ?? 'l_shape'}
                options={[
                  { value: 'l_shape', label: 'L-shaped' },
                  { value: 'separate', label: 'Separate bars' },
                ]}
                onChange={(style) => setBars({ style })}
              />
            </Field>
          </>
        )}
        {plot.axisStyle === 'axes' && (
          <>
            <Field label="X title">
              <TextField ariaLabel="X axis title" value={plot.xAxis.title} onCommit={(title) => update({ xAxis: { ...plot.xAxis, title } })} />
            </Field>
            <Field label="Y title">
              <TextField ariaLabel="Y axis title" value={plot.yAxis.title} onCommit={(title) => update({ yAxis: { ...plot.yAxis, title } })} />
            </Field>
          </>
        )}
      </CollapsibleSection>

      <CollapsibleSection id="trace-range" title="Range" open={isOpen('range')} onToggle={() => toggle('range')}>
        <Field label="Time" unit={tu}>
          <NumField ariaLabel="Time from" width={60} value={plot.xAxis.min ?? null} allowEmpty placeholder="start" onCommit={(v) => update({ xAxis: { ...plot.xAxis, min: v ?? undefined } }, 'Changed time range')} />
          <span className="tr-dash">–</span>
          <NumField ariaLabel="Time to" width={60} value={plot.xAxis.max ?? null} allowEmpty placeholder="end" onCommit={(v) => update({ xAxis: { ...plot.xAxis, max: v ?? undefined } }, 'Changed time range')} />
        </Field>
        <Field label={ch?.name ?? 'Signal'} unit={yUnit}>
          <NumField ariaLabel="Signal from" width={60} value={plot.yAxis.min ?? null} allowEmpty placeholder="auto" onCommit={(v) => update({ yAxis: { ...plot.yAxis, min: v ?? undefined } }, 'Changed signal range')} />
          <span className="tr-dash">–</span>
          <NumField ariaLabel="Signal to" width={60} value={plot.yAxis.max ?? null} allowEmpty placeholder="auto" onCommit={(v) => update({ yAxis: { ...plot.yAxis, max: v ?? undefined } }, 'Changed signal range')} />
        </Field>
      </CollapsibleSection>

      <CollapsibleSection
        id="trace-marks"
        title="Lines, regions and events"
        badge={refLines.length + regions.length + bars.length + ticks.length > 0 ? String(refLines.length + regions.length + bars.length + ticks.length) : undefined}
        open={isOpen('marks')}
        onToggle={() => toggle('marks')}
      >
        <ListBlock
          title="Reference lines"
          addLabel="Add"
          onAdd={() => setRef([...refLines, { id: newTraceId('ref'), axis: 'y', value: 0, lineStyle: 'dashed' }])}
        >
          {refLines.map((r, i) => (
            <div key={r.id} className="tr-item tr-refline" data-testid={`trace-refline-${i + 1}`}>
              <Choice
                ariaLabel="Line direction"
                value={r.axis}
                options={[
                  { value: 'y', label: 'Horizontal at' },
                  { value: 'x', label: 'Vertical at' },
                ]}
                onChange={(axis) => setRef(refLines.map((x, k) => (k === i ? { ...x, axis } : x)))}
              />
              <NumField ariaLabel="Line position" width={56} value={r.value} onCommit={(v) => setRef(refLines.map((x, k) => (k === i ? { ...x, value: v ?? 0 } : x)))} />
              <span className="tr-field-unit">{r.axis === 'x' ? tu : yUnit}</span>
              <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" style={{ marginLeft: 'auto' }} aria-label="Remove line" onClick={() => setRef(refLines.filter((_, k) => k !== i))}>
                ×
              </button>
              <span style={{ display: 'flex', flex: '1 1 100%' }}>
                <TextField ariaLabel="Line label" value={r.label ?? ''} placeholder="label (optional)" onCommit={(label) => setRef(refLines.map((x, k) => (k === i ? { ...x, label: label || undefined } : x)))} />
              </span>
              <ReferenceLineStyleControls
                line={r}
                testId={`trace-refline-${i + 1}`}
                onChange={(patch, summary) => update({ referenceLines: refLines.map((x, k) => (k === i ? { ...x, ...patch } : x)) }, summary)}
              />
            </div>
          ))}
        </ListBlock>

        <ListBlock
          title="Shaded regions"
          addLabel="Add"
          onAdd={() => setRegions([...regions, { id: newTraceId('region'), start: mid - span * 0.1, end: mid + span * 0.1 }])}
        >
          {regions.map((r, i) => (
            <div key={r.id} className="tr-item">
              <NumField ariaLabel="Region start" width={52} value={r.start} onCommit={(v) => setRegions(regions.map((x, k) => (k === i ? { ...x, start: v ?? x.start } : x)))} />
              <span className="tr-dash">–</span>
              <NumField ariaLabel="Region end" width={52} value={r.end} onCommit={(v) => setRegions(regions.map((x, k) => (k === i ? { ...x, end: v ?? x.end } : x)))} />
              <span className="tr-field-unit">{tu}</span>
              <TextField ariaLabel="Region label" value={r.label ?? ''} placeholder="label" onCommit={(label) => setRegions(regions.map((x, k) => (k === i ? { ...x, label: label || undefined } : x)))} />
              <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Remove region" onClick={() => setRegions(regions.filter((_, k) => k !== i))}>
                ×
              </button>
            </div>
          ))}
        </ListBlock>

        <ListBlock
          title="Event bars (e.g. drug application)"
          addLabel="Add"
          onAdd={() => setEventBars([...bars, { id: newTraceId('event'), start: mid - span * 0.2, end: mid + span * 0.2, label: 'Drug' }])}
        >
          {bars.map((b, i) => (
            <div key={b.id} className="tr-item">
              <NumField ariaLabel="Event start" width={52} value={b.start} onCommit={(v) => setEventBars(bars.map((x, k) => (k === i ? { ...x, start: v ?? x.start } : x)))} />
              <span className="tr-dash">–</span>
              <NumField ariaLabel="Event end" width={52} value={b.end} onCommit={(v) => setEventBars(bars.map((x, k) => (k === i ? { ...x, end: v ?? x.end } : x)))} />
              <span className="tr-field-unit">{tu}</span>
              <TextField ariaLabel="Event label" value={b.label ?? ''} placeholder="label" onCommit={(label) => setEventBars(bars.map((x, k) => (k === i ? { ...x, label: label || undefined } : x)))} />
              <NumField ariaLabel="Event row" width={34} value={b.row ?? 0} min={0} max={5} onCommit={(v) => setEventBars(bars.map((x, k) => (k === i ? { ...x, row: Math.round(v ?? 0) } : x)))} />
              <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Remove event bar" onClick={() => setEventBars(bars.filter((_, k) => k !== i))}>
                ×
              </button>
            </div>
          ))}
          {bars.length > 0 && <div className="tr-muted">Row 0 sits just above the traces; higher rows stack upwards.</div>}
        </ListBlock>

        <ListBlock title="Event marks (e.g. stimuli)" addLabel="Add" onAdd={() => setTicks([...ticks, { id: newTraceId('tick'), value: mid }])}>
          {ticks.map((t, i) => (
            <div key={t.id} className="tr-item">
              <NumField ariaLabel="Mark time" width={56} value={t.value} onCommit={(v) => setTicks(ticks.map((x, k) => (k === i ? { ...x, value: v ?? x.value } : x)))} />
              <span className="tr-field-unit">{tu}</span>
              <TextField ariaLabel="Mark label" value={t.label ?? ''} placeholder="label" onCommit={(label) => setTicks(ticks.map((x, k) => (k === i ? { ...x, label: label || undefined } : x)))} />
              <button type="button" className="sc-btn sc-btn-sm tr-icon-btn" aria-label="Remove mark" onClick={() => setTicks(ticks.filter((_, k) => k !== i))}>
                ×
              </button>
            </div>
          ))}
        </ListBlock>
      </CollapsibleSection>

      <CollapsibleSection
        id="trace-protocol"
        title="Stimulus / protocol"
        badge={opts.showProtocol && protocolSources.length > 0 ? 'shown' : undefined}
        open={isOpen('protocol')}
        onToggle={() => toggle('protocol')}
      >
        {set && (
          <StimulusDesigner
            set={set}
            onDesigned={() => setTrace({ showProtocol: true, protocolSource: 'epochs' }, 'Showed the stimulus')}
          />
        )}
        {protocolSources.length > 0 && (
          <>
            <div className="tr-panel-title">On this graph</div>
            <label className="tr-check">
              <input
                type="checkbox"
                data-testid="trace-show-protocol"
                checked={Boolean(opts.showProtocol)}
                onChange={(e) => setTrace({ showProtocol: e.target.checked }, 'Changed protocol display')}
              />
              Draw the stimulus with the traces
            </label>
            {opts.showProtocol && (
              <>
                <Field label="Where">
                  <Choice
                    ariaLabel="Stimulus position"
                    testId="trace-protocol-position"
                    value={protoPosition}
                    options={[
                      { value: 'below', label: 'Below the traces' },
                      { value: 'above', label: 'Above the traces' },
                      { value: 'inset', label: 'Inset in a corner' },
                    ]}
                    onChange={(protocolPosition) => setTrace({ protocolPosition }, 'Moved the stimulus')}
                  />
                </Field>
                {protocolSources.length > 1 && (
                  <Field label="From">
                    <Choice
                      ariaLabel="Protocol source"
                      value={opts.protocolSource ?? protocolSources[0]!.value}
                      options={protocolSources}
                      onChange={(protocolSource) => setTrace({ protocolSource })}
                    />
                  </Field>
                )}
                {protoPosition === 'inset' ? (
                  <>
                    <Field label="Corner">
                      <Choice
                        ariaLabel="Inset corner"
                        testId="trace-protocol-corner"
                        value={opts.protocolInsetCorner ?? 'top_right'}
                        options={[
                          { value: 'top_right', label: 'Top right' },
                          { value: 'top_left', label: 'Top left' },
                          { value: 'bottom_right', label: 'Bottom right' },
                          { value: 'bottom_left', label: 'Bottom left' },
                        ]}
                        onChange={(protocolInsetCorner) => setTrace({ protocolInsetCorner }, 'Moved the stimulus inset')}
                      />
                    </Field>
                    <Field label="Size" unit="% of plot">
                      <NumField
                        ariaLabel="Inset width"
                        testId="trace-protocol-inset-width"
                        width={44}
                        value={Math.round((opts.protocolInsetWidthFraction ?? 0.35) * 100)}
                        min={10}
                        max={100}
                        onCommit={(v) => setTrace({ protocolInsetWidthFraction: (v ?? 35) / 100 }, 'Resized the stimulus inset')}
                      />
                      <span className="tr-dash">×</span>
                      <NumField
                        ariaLabel="Inset height"
                        width={44}
                        value={Math.round((opts.protocolHeightFraction ?? 0.3) * 100)}
                        min={5}
                        max={60}
                        onCommit={(v) => setTrace({ protocolHeightFraction: (v ?? 30) / 100 }, 'Resized the stimulus inset')}
                      />
                    </Field>
                  </>
                ) : (
                  <Field label="Height" unit="%">
                    <NumField
                      ariaLabel="Protocol height"
                      value={Math.round((opts.protocolHeightFraction ?? 0.22) * 100)}
                      min={5}
                      max={60}
                      onCommit={(v) => setTrace({ protocolHeightFraction: (v ?? 22) / 100 })}
                    />
                  </Field>
                )}
                <Field label="Labels">
                  <Choice
                    ariaLabel="Stimulus labels"
                    testId="trace-protocol-labels"
                    value={protoLabels}
                    options={[
                      { value: 'scale_bar', label: 'Scale bar' },
                      { value: 'levels', label: 'Levels written on it' },
                      { value: 'both', label: 'Both' },
                      { value: 'none', label: 'None' },
                    ]}
                    onChange={(protocolLabels) => setTrace({ protocolLabels }, 'Changed the stimulus labels')}
                  />
                </Field>
                {(protoLabels === 'scale_bar' || protoLabels === 'both') && (
                  <Field label="Scale bar" unit={protoUnit}>
                    <NumField ariaLabel="Protocol scale bar" value={opts.protocolScaleBar ?? null} allowEmpty placeholder="auto" onCommit={(v) => setTrace({ protocolScaleBar: v })} />
                  </Field>
                )}
                <Field label="Colour">
                  <LineColourPicker
                    color={opts.protocolColor}
                    testId="trace-protocol-color"
                    choices={PROTOCOL_COLOURS}
                    onChange={(protocolColor) => setTrace({ protocolColor }, 'Changed the stimulus colour')}
                  />
                </Field>
              </>
            )}
          </>
        )}
      </CollapsibleSection>

      <CollapsibleSection id="trace-size" title="Size and export" open={isOpen('size')} onToggle={() => toggle('size')}>
        <Field label="Size" unit="mm">
          <NumField ariaLabel="Width in mm" width={52} value={plot.widthMm} min={15} max={300} onCommit={(v) => update({ widthMm: v ?? plot.widthMm }, 'Resized trace graph')} />
          <span className="tr-dash">×</span>
          <NumField ariaLabel="Height in mm" width={52} value={plot.heightMm} min={10} max={300} onCommit={(v) => update({ heightMm: v ?? plot.heightMm }, 'Resized trace graph')} />
        </Field>
        <Field label="Text" unit="pt">
          <NumField ariaLabel="Text size" value={plotInItsFigure(s.workspace, plot).fontSizePt ?? 8} min={5} max={14} onCommit={(v) => s.updatePlot(plot.id, (p) => withPlotFontSize(p, v ?? 8), 'Changed text size')} />
        </Field>
        <label className="tr-check" title="On: in a figure that has a text size set (Text, on the figure page), this graph is written at the size of the figure. Off: at its own size everywhere">
          <input
            type="checkbox"
            data-testid="plot-size-as-figure"
            checked={!plotOwnFontSize(plot)}
            onChange={(e) => s.updatePlot(plot.id, (p) => (e.target.checked ? withPlotFontSizeOwn(p, false) : withPlotFontSize(p, plotInItsFigure(s.workspace, p).fontSizePt ?? 8)), e.target.checked ? 'Graph at the text size of its figure' : 'Graph at its own text size')}
          />{' '}
          Size as the figure it is in
        </label>
        <Field label="Font">
          <FontField
            value={plotOwnFont(plot)}
            figureFont={figureOfPlot(s.workspace.layouts, plot.id) ? figureTypography(figureOfPlot(s.workspace.layouts, plot.id)!).fontFamily : undefined}
            ariaLabel="Font of the graph"
            testId="plot-font"
            onChange={(fontFamily) => s.updatePlot(plot.id, (p) => withPlotFont(p, fontFamily), fontFamily ? 'Changed the font of the graph' : 'Graph in the font of its figure')}
          />
        </Field>
        <label className="tr-check">
          <input type="checkbox" checked={Boolean(plot.showTitle)} onChange={(e) => update({ showTitle: e.target.checked }, 'Changed title')} /> Title
        </label>
        {plot.showTitle && (
          <Field label="Title">
            <TextField ariaLabel="Title" value={plot.title ?? ''} onCommit={(title) => update({ title })} />
          </Field>
        )}
        {s.workspace.layouts.length > 0 && (
          <div className="tr-item">
            <Choice ariaLabel="Figure" value={layoutId || s.workspace.layouts[0]!.id} options={s.workspace.layouts.map((l) => ({ value: l.id, label: l.name }))} onChange={setLayoutId} />
            <button type="button" className="sc-btn sc-btn-sm" onClick={() => s.addPlotToFigure(layoutId || s.workspace.layouts[0]!.id, plot.id)}>
              Add to figure
            </button>
          </div>
        )}
        <div className="tr-item">
          <button type="button" className="sc-btn sc-btn-sm" onClick={() => exportAs('svg')} disabled={!set}>
            SVG
          </button>
          <button type="button" className="sc-btn sc-btn-sm" onClick={() => exportAs('pdf')} disabled={!set}>
            PDF
          </button>
        </div>
        <PictureExport widthMm={plot.widthMm} heightMm={plot.heightMm} onExport={exportAs} disabled={!set} testId="trace-picture-export" />
      </CollapsibleSection>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

export function TraceSetInspector() {
  const s = useStudio();
  const a = useTraceActions();
  const { isOpen, toggle } = useSections({ about: true, sweeps: false, notes: false });
  const node = a.traceMeasurements.find((m) => m.id === s.activeId);
  if (node) {
    return (
      <div className="sc-inspector-scroll tr-inspector">
        <div className="tr-muted tr-pad">
          This table is computed from the recordings and updates when their processing or measurement windows change. Use Analyze for statistics on it.
        </div>
      </div>
    );
  }
  const set = a.traceSets.find((t) => t.id === s.activeId) ?? a.traceSets[0];
  if (!set) return null;
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit];
  const upd = (patch: Partial<TraceSet>, summary: string) => a.updateTraceSet(set.id, (t) => ({ ...t, ...patch }), summary);
  return (
    <div className="sc-inspector-scroll tr-inspector" data-testid="trace-set-inspector">
      <CollapsibleSection id="trace-about" title="Recording" open={isOpen('about')} onToggle={() => toggle('about')}>
        <Field label="Kind">
          <Choice
            ariaLabel="Kind of recording"
            value={set.modality ?? 'ephys'}
            options={[
              { value: 'ephys', label: 'Electrophysiology' },
              { value: 'imaging', label: 'Imaging / fluorescence' },
            ]}
            onChange={(modality) => upd({ modality }, 'Changed kind of recording')}
          />
        </Field>
        <Field label="Group">
          <TextField ariaLabel="Group" value={set.group ?? ''} placeholder="e.g. WT" onCommit={(v) => upd({ group: v || undefined }, 'Changed group')} />
        </Field>
        <Field label="Cell / animal">
          <TextField ariaLabel="Cell id" value={set.cellId ?? ''} placeholder="e.g. cell 3" onCommit={(v) => upd({ cellId: v || undefined }, 'Changed cell id')} />
        </Field>
        <Field label="Sampling interval" unit={tu}>
          <NumField
            ariaLabel="Sampling interval"
            value={set.samplingInterval}
            min={1e-9}
            onCommit={(v) => v && upd({ samplingInterval: v }, 'Changed sampling interval')}
          />
        </Field>
        <Field label="Start time" unit={tu}>
          <NumField ariaLabel="Start time" value={set.t0} onCommit={(v) => upd({ t0: v ?? 0 }, 'Changed start time')} />
        </Field>
        <div className="tr-muted tr-pad">
          {formatHz(traceSampleRateHz(set))}, {formatValue(traceSetDuration(set))} {tu} per sweep
          {set.sourceFile ? ` · from ${set.sourceFile}` : ''}
        </div>
        <div className="tr-panel-title">Channels</div>
        {set.channels.map((c, i) => (
          <div key={c.id} className="tr-item">
            <TextField
              ariaLabel="Channel name"
              value={c.name}
              onCommit={(name) => upd({ channels: set.channels.map((x, k) => (k === i ? { ...x, name } : x)) }, 'Renamed channel')}
            />
            <TextField
              ariaLabel="Channel unit"
              value={c.unit}
              placeholder="unit"
              onCommit={(unit) => upd({ channels: set.channels.map((x, k) => (k === i ? { ...x, unit } : x)) }, 'Changed channel unit')}
            />
            <span className="tr-muted">{c.role === 'command' ? 'command' : c.role === 'neuropil' ? 'neuropil' : ''}</span>
          </div>
        ))}
      </CollapsibleSection>
      <CollapsibleSection id="trace-stimulus" title="Stimulus" open={isOpen('stimulus')} onToggle={() => toggle('stimulus')}>
        <StimulusDesigner set={set} />
      </CollapsibleSection>
      <CollapsibleSection id="trace-sweepvals" title="Sweep values" open={isOpen('sweeps')} onToggle={() => toggle('sweeps')}>
        <Field label="Name">
          <TextField ariaLabel="Sweep value name" value={set.sweepValueName ?? ''} placeholder="e.g. Step voltage" onCommit={(v) => upd({ sweepValueName: v || undefined }, 'Changed sweep value name')} />
        </Field>
        <Field label="Unit">
          <TextField ariaLabel="Sweep value unit" value={set.sweepValueUnit ?? ''} placeholder="e.g. mV" onCommit={(v) => upd({ sweepValueUnit: v || undefined }, 'Changed sweep value unit')} />
        </Field>
        <div className="tr-sweepvals">
          {set.sweeps.map((sw, i) => (
            <div key={sw.id} className="tr-item">
              <span className="tr-sweepvals-label">{sw.label}</span>
              <NumField
                ariaLabel={`Value of ${sw.label}`}
                width={64}
                value={sw.value ?? null}
                allowEmpty
                onCommit={(v) =>
                  upd(
                    {
                      sweeps: set.sweeps.map((x, k) => {
                        if (k !== i) return x;
                        const { value: _old, ...rest } = x;
                        return v === null ? rest : { ...rest, value: v };
                      }),
                    },
                    'Changed sweep value',
                  )
                }
              />
            </div>
          ))}
        </div>
      </CollapsibleSection>
      <CollapsibleSection id="trace-notes" title="Notes" open={isOpen('notes')} onToggle={() => toggle('notes')}>
        <textarea
          className="sc-input tr-notes"
          aria-label="Notes"
          defaultValue={set.notes ?? ''}
          key={set.id}
          onBlur={(e) => e.target.value !== (set.notes ?? '') && upd({ notes: e.target.value || undefined }, 'Changed notes')}
        />
        <button type="button" className="sc-btn sc-btn-sm tr-danger" onClick={() => a.deleteTraceSet(set.id)}>
          Delete recording
        </button>
      </CollapsibleSection>
    </div>
  );
}
