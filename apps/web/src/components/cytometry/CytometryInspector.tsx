/**
 * Inspector of a flow cytometry graph: which events, how they are drawn (density, dots or
 * histogram; channels; linear, log or arcsinh axes), the gates with exact coordinates and the
 * share of events inside each, size and export.
 */
import { figureOfPlot, figureTypography, plotInItsFigure, plotOwnFont, plotOwnFontSize, withPlotFont, withPlotFontSize, withPlotFontSizeOwn } from '@sigcurve/stat-core';
import { FontField } from '../figure/FigureTextMenu';
import { usePlotAsShown } from '../../store/plotAsShown';
import '../../styles/traces.css';
import { useMemo, useState, type ReactNode } from 'react';
import {
  CYTOMETRY_DEFAULT_COFACTOR,
  HEATMAP_COLOUR_MAPS,
  buildCytometryPlotScene,
  cytometryChannelTitle,
  cytometryEventsLoaded,
  cytometryGateApplies,
  cytometryGateStats,
  cytometryPlotGeometry,
  defaultCytometryScale,
  describeCytometryEvents,
  formatGatePercent,
  quadrantNames,
  type CytometryAxisOptions,
  type CytometryGate,
  type CytometryGateKind,
  type CytometryPlotOptions,
  type CytometryScale,
  type HeatmapColourMap,
  type PlotSpec,
} from '@sigcurve/stat-core';
import { downloadSceneExport, sceneExportLabel, type SceneExportFormat } from '../../store/importers';
import { PictureExport } from '../PictureExport';
import { useStudio } from '../../store/workspaceStore';
import { CollapsibleSection } from '../UI';
import { Choice, Field, NumField, formatValue } from '../traces/traceControls';

function TextField({ value, onCommit, ariaLabel, placeholder, testId }: { value: string; onCommit: (v: string) => void; ariaLabel: string; placeholder?: string; testId?: string }) {
  return (
    <input
      className="sc-input tr-text"
      data-formatted-text
      aria-label={ariaLabel}
      placeholder={placeholder}
      defaultValue={value}
      key={value}
      data-testid={testId}
      onBlur={(e) => {
        if (e.target.value !== value) onCommit(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

const MODES = [
  { value: 'density', label: 'Density' },
  { value: 'dot', label: 'Dots' },
  { value: 'histogram', label: 'Histogram' },
] as const;

const SCALES: ReadonlyArray<{ value: CytometryScale; label: string }> = [
  { value: 'linear', label: 'Linear' },
  { value: 'log', label: 'Log' },
  { value: 'arcsinh', label: 'Arcsinh (biexponential-style)' },
];

const GATE_KINDS: ReadonlyArray<{ kind: CytometryGateKind; label: string }> = [
  { kind: 'rectangle', label: 'Rectangle' },
  { kind: 'polygon', label: 'Polygon' },
  { kind: 'quadrant', label: 'Quadrants' },
  { kind: 'interval', label: 'Interval' },
];

const KIND_LABEL: Record<CytometryGateKind, string> = { rectangle: 'Rectangle', polygon: 'Polygon', quadrant: 'Quadrants', interval: 'Interval' };

function round(v: number): number {
  return Number(v.toPrecision(4));
}

function Section({ id, title, open, onToggle, children }: { id: string; title: string; open: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <CollapsibleSection id={id} title={title} open={open} onToggle={onToggle}>
      {children}
    </CollapsibleSection>
  );
}

export function CytometryPlotInspector({ plot }: { plot: PlotSpec }) {
  const s = useStudio();
  const sets = s.workspace.cytometrySets ?? [];
  const set = sets.find((c) => c.id === plot.sourceId);
  const opts: CytometryPlotOptions = plot.cytometry ?? {};
  const mode = opts.mode ?? 'density';
  const [open, setOpen] = useState<Record<string, boolean>>({ events: true, graph: true, gates: true, size: false });
  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const [layoutId, setLayoutId] = useState<string>(s.workspace.layouts[0]?.id ?? '');

  const update = (patch: Partial<PlotSpec>, summary?: string) => s.updatePlot(plot.id, (p) => ({ ...p, ...patch }), summary);
  const setOpts = (patch: Partial<CytometryPlotOptions>, summary?: string) =>
    s.updatePlot(plot.id, (p) => ({ ...p, cytometry: { ...(p.cytometry ?? {}), ...patch } }), summary);
  const setAxis = (which: 'x' | 'y', patch: Partial<CytometryAxisOptions>, summary?: string) =>
    s.updatePlot(
      plot.id,
      (p) => {
        const cur = p.cytometry?.[which] ?? { channel: set?.channels[which === 'x' ? 0 : 1]?.name ?? '' };
        return { ...p, cytometry: { ...(p.cytometry ?? {}), [which]: { ...cur, ...patch } } };
      },
      summary,
    );
  const gates = opts.gates ?? [];
  const setGates = (next: CytometryGate[], summary?: string) => setOpts({ gates: next }, summary);
  const patchGate = (id: string, patch: Partial<CytometryGate>, summary?: string) =>
    setGates(gates.map((g) => (g.id === id ? { ...g, ...patch } : g)), summary);

  const stats = useMemo(() => (set ? cytometryGateStats(set, opts) : []), [set, opts]);
  const shown = usePlotAsShown(plot);
  const geom = useMemo(() => (set ? cytometryPlotGeometry({ set, spec: shown }) : null), [set, shown]);
  const channelOptions = (set?.channels ?? []).map((c) => ({ value: c.name, label: cytometryChannelTitle(c) }));
  const usedSetIds = new Set(s.workspace.plots.filter((p) => p.kind === 'cytometry').map((p) => p.sourceId));
  const unused = sets.filter((c) => !usedSetIds.has(c.id));

  /** A new gate in the middle of what is shown (display units), in data units. */
  const newGate = (kind: CytometryGateKind): CytometryGate | null => {
    if (!geom) return null;
    const X = (f: number) => round(geom.x.tr.inv(geom.x.range.lo + f * (geom.x.range.hi - geom.x.range.lo)));
    const Y = (f: number) => (geom.y ? round(geom.y.tr.inv(geom.y.range.lo + f * (geom.y.range.hi - geom.y.range.lo))) : 0);
    const n = gates.filter((g) => g.kind !== 'quadrant').length + 1;
    const id = `gate-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
    const name = kind === 'quadrant' ? 'Quadrants' : `Gate ${n}`;
    switch (kind) {
      case 'rectangle':
        return { id, name, kind, points: [[X(0.3), Y(0.3)], [X(0.7), Y(0.7)]] };
      case 'polygon':
        return { id, name, kind, points: [[X(0.5), Y(0.3)], [X(0.7), Y(0.5)], [X(0.5), Y(0.7)], [X(0.3), Y(0.5)]] };
      case 'quadrant':
        return { id, name, kind, points: [[X(0.5), Y(0.5)]] };
      case 'interval':
        return { id, name, kind, points: [[X(0.5), X(0.9)]] };
    }
  };

  const exportAs = (format: SceneExportFormat) => {
    if (!set) return;
    try {
      downloadSceneExport(buildCytometryPlotScene({ set, spec: { ...shown, cvdSimulation: 'none' } }), plot.name, format);
    } catch (err) {
      s.notify(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    s.notify(`Exported "${plot.name}" as ${sceneExportLabel(format)}`);
  };

  const axisControls = (which: 'x' | 'y') => {
    const axis = opts[which];
    const channel = axis?.channel ?? '';
    const scale = axis?.scale ?? defaultCytometryScale(channel);
    const label = which === 'x' ? 'x' : 'y';
    return (
      <>
        <Field label={`${label.toUpperCase()} channel`}>
          <Choice
            ariaLabel={`${label} channel`}
            testId={`cytometry-${which}-channel`}
            value={channel}
            options={[...channelOptions, ...(channelOptions.some((o) => o.value === channel) ? [] : [{ value: channel, label: channel ? `${channel} (missing)` : '(none)' }])]}
            onChange={(c) => setAxis(which, { channel: c, scale: defaultCytometryScale(c), min: null, max: null }, `Changed ${label} channel`)}
          />
        </Field>
        <Field label="Scale">
          <Choice ariaLabel={`${label} scale`} testId={`cytometry-${which}-scale`} value={scale} options={SCALES} onChange={(v) => setAxis(which, { scale: v }, `Changed ${label} scale`)} />
        </Field>
        {scale === 'arcsinh' && (
          <Field label="Cofactor">
            <NumField
              ariaLabel={`${label} arcsinh cofactor`}
              testId={`cytometry-${which}-cofactor`}
              value={axis?.cofactor ?? CYTOMETRY_DEFAULT_COFACTOR}
              min={0.001}
              onCommit={(v) => setAxis(which, { cofactor: v ?? CYTOMETRY_DEFAULT_COFACTOR }, `Changed ${label} cofactor`)}
            />
          </Field>
        )}
        <Field label="Limits">
          <NumField
            ariaLabel={`${label} minimum`}
            width={70}
            allowEmpty
            placeholder={geom ? formatValue(which === 'x' ? geom.x.range.min : geom.y?.range.min, 3) : 'auto'}
            value={axis?.min ?? null}
            onCommit={(v) => setAxis(which, { min: v }, `Changed ${label} limits`)}
          />
          <span className="tr-dash">–</span>
          <NumField
            ariaLabel={`${label} maximum`}
            width={70}
            allowEmpty
            placeholder={geom ? formatValue(which === 'x' ? geom.x.range.max : geom.y?.range.max, 3) : 'auto'}
            value={axis?.max ?? null}
            onCommit={(v) => setAxis(which, { max: v }, `Changed ${label} limits`)}
          />
        </Field>
        <Field label="Title">
          <TextField
            ariaLabel={`${label} axis title`}
            value={axis?.title ?? ''}
            placeholder={cytometryChannelTitle(set?.channels.find((c) => c.name === channel), channel)}
            onCommit={(t) => setAxis(which, { title: t.trim() || undefined }, `Changed ${label} title`)}
          />
        </Field>
      </>
    );
  };

  const coord = (gate: CytometryGate, i: number, j: 0 | 1, label: string) => (
    <NumField
      ariaLabel={`${gate.name} ${label}`}
      width={64}
      value={gate.points[i]?.[j] ?? null}
      onCommit={(v) => {
        if (v === null) return;
        const pts = gate.points.map((p) => [...p] as [number, number]);
        if (!pts[i]) return;
        pts[i]![j] = v;
        patchGate(gate.id, { points: pts }, `Moved gate "${gate.name}"`);
      }}
    />
  );

  return (
    <div className="sc-inspector-scroll tr-inspector" data-testid="cytometry-plot-inspector">
      <Section id="cytometry-events" title="Events" open={open.events!} onToggle={() => toggle('events')}>
        <Field label="Events">
          <Choice
            ariaLabel="Flow cytometry events"
            testId="cytometry-set"
            value={plot.sourceId}
            options={[...sets.map((c) => ({ value: c.id, label: c.name })), ...(set ? [] : [{ value: plot.sourceId, label: '(missing)' }])]}
            onChange={(id) => update({ sourceId: id }, 'Changed events')}
          />
        </Field>
        {set && (
          <div className="tr-muted" style={{ fontSize: 12, lineHeight: '17px', padding: '2px 0 6px' }} data-testid="cytometry-events-info">
            <div>{set.fileName}</div>
            <div>{describeCytometryEvents(set)}.</div>
            {!cytometryEventsLoaded(set) && <div data-testid="cytometry-events-missing">Events not loaded. Open the saved project file, or import the FCS file again.</div>}
            {Object.entries(set.metadata ?? {})
              .filter(([k]) => ['Instrument', 'Date', 'Compensation', 'Data sets'].includes(k))
              .map(([k, v]) => (
                <div key={k}>
                  {k}: {String(v)}
                </div>
              ))}
          </div>
        )}
        {unused.length > 0 && (
          <button
            type="button"
            className="sc-btn sc-btn-ghost sc-btn-sm"
            data-testid="cytometry-remove-unused"
            title={unused.map((c) => c.fileName).join(', ')}
            onClick={() => {
              const drop = new Set(unused.map((c) => c.id));
              s.commitWorkspace(
                (prev) => ({ ...prev, cytometrySets: (prev.cytometrySets ?? []).filter((c) => !drop.has(c.id)) }),
                { action: 'delete_cytometry', summary: `Removed ${unused.length} flow cytometry file${unused.length === 1 ? '' : 's'} no graph uses` },
              );
            }}
          >
            Remove {unused.length} unused event file{unused.length === 1 ? '' : 's'}
          </button>
        )}
      </Section>

      <Section id="cytometry-graph" title="Graph" open={open.graph!} onToggle={() => toggle('graph')}>
        <Field label="Show">
          <Choice ariaLabel="Graph type" testId="cytometry-mode" value={mode} options={MODES} onChange={(v) => setOpts({ mode: v }, 'Changed graph type')} />
        </Field>
        {axisControls('x')}
        {mode !== 'histogram' && axisControls('y')}
        {mode === 'histogram' && (
          <Field label="Y axis">
            <Choice
              ariaLabel="Histogram y axis"
              testId="cytometry-histogram-y"
              value={opts.histogramY ?? 'count'}
              options={[
                { value: 'count', label: 'Count' },
                { value: 'percent_max', label: '% of max' },
              ]}
              onChange={(v) => setOpts({ histogramY: v }, 'Changed histogram y axis')}
            />
          </Field>
        )}
        {mode !== 'dot' && (
          <Field label="Bins">
            <NumField ariaLabel="Bins" value={opts.bins ?? (mode === 'density' ? 256 : 128)} min={8} max={1024} onCommit={(v) => setOpts({ bins: v === null ? undefined : Math.round(v) }, 'Changed bins')} />
          </Field>
        )}
        {mode === 'density' && (
          <Field label="Colours">
            <Choice
              ariaLabel="Density colours"
              testId="cytometry-colour-map"
              value={opts.colourMap ?? 'viridis'}
              options={HEATMAP_COLOUR_MAPS.filter((m) => m.id !== 'blue_white_red').map((m) => ({ value: m.id, label: m.label }))}
              onChange={(v: HeatmapColourMap) => setOpts({ colourMap: v }, 'Changed density colours')}
            />
          </Field>
        )}
        {mode === 'dot' && (
          <Field label="Dot size" unit="pt">
            <NumField ariaLabel="Dot size" value={opts.dotSizePt ?? 1} min={0.2} max={12} onCommit={(v) => setOpts({ dotSizePt: v ?? 1 }, 'Changed dot size')} />
          </Field>
        )}
        {mode !== 'density' && (
          <Field label="Colour">
            <input
              type="color"
              aria-label="Colour"
              value={opts.colour ?? (mode === 'dot' ? '#1f1f24' : '#8e8e96')}
              onChange={(e) => setOpts({ colour: e.target.value }, 'Changed colour')}
            />
          </Field>
        )}
        {mode === 'density' && <div className="tr-muted" style={{ fontSize: 11, padding: '2px 0 4px' }}>Colour shows the number of events per bin, on a log scale.</div>}
      </Section>

      <Section id="cytometry-gates" title="Gates" open={open.gates!} onToggle={() => toggle('gates')}>
        <div className="tr-muted" style={{ fontSize: 11, lineHeight: '15px', paddingBottom: 6 }}>
          Gates are yours to set; Panelwise draws them and counts the events inside. Percentages are of the events on this graph
          {set && set.keptEvents < set.eventCount ? ` (the ${set.keptEvents.toLocaleString('en-US')} kept events)` : ''}. Coordinates are in channel units.
        </div>
        <label className="tr-check">
          <input type="checkbox" checked={opts.showGatePercent !== false} onChange={(e) => setOpts({ showGatePercent: e.target.checked }, 'Changed gate percentages')} /> Show percentages on the graph
        </label>
        <div data-testid="cytometry-gate-list" style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
          {gates.length === 0 && <div className="tr-muted" style={{ fontSize: 12 }}>No gates yet.</div>}
          {gates.map((gate) => {
            const own = stats.filter((st) => st.gateId === gate.id);
            const applies = cytometryGateApplies(gate, mode);
            return (
              <div key={gate.id} data-testid="cytometry-gate" data-gate-id={gate.id} style={{ border: '1px solid var(--line)', borderRadius: 6, padding: 6 }}>
                <div className="sc-row" style={{ gap: 6, alignItems: 'center' }}>
                  <TextField ariaLabel="Gate name" testId="cytometry-gate-name" value={gate.name} onCommit={(name) => patchGate(gate.id, { name }, 'Renamed gate')} />
                  <span className="tr-muted" style={{ fontSize: 11 }}>{KIND_LABEL[gate.kind]}</span>
                  <button
                    type="button"
                    className="sc-btn sc-btn-ghost sc-btn-sm"
                    aria-label={`Delete gate ${gate.name}`}
                    data-testid="cytometry-gate-delete"
                    onClick={() => setGates(gates.filter((g) => g.id !== gate.id), `Deleted gate "${gate.name}"`)}
                  >
                    ×
                  </button>
                </div>
                {!applies && <div className="tr-muted" style={{ fontSize: 11 }}>Not drawn on a histogram (needs two channels).</div>}
                {applies && (
                  <div style={{ fontSize: 12, padding: '3px 0' }} data-testid="cytometry-gate-percent">
                    {own.map((st) => (
                      <div key={st.name}>
                        {gate.kind === 'quadrant' ? `${st.region}: ` : ''}
                        <strong>{formatGatePercent(st.percent)}</strong>{' '}
                        <span className="tr-muted">
                          ({st.count.toLocaleString('en-US')} of {st.total.toLocaleString('en-US')})
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {gate.kind === 'rectangle' && (
                  <>
                    <Field label="x">
                      {coord(gate, 0, 0, 'x from')}
                      <span className="tr-dash">–</span>
                      {coord(gate, 1, 0, 'x to')}
                    </Field>
                    {mode !== 'histogram' && (
                      <Field label="y">
                        {coord(gate, 0, 1, 'y from')}
                        <span className="tr-dash">–</span>
                        {coord(gate, 1, 1, 'y to')}
                      </Field>
                    )}
                  </>
                )}
                {gate.kind === 'interval' && (
                  <Field label="x">
                    {coord(gate, 0, 0, 'from')}
                    <span className="tr-dash">–</span>
                    {coord(gate, 0, 1, 'to')}
                  </Field>
                )}
                {gate.kind === 'quadrant' && (
                  <>
                    <Field label="Cross at">
                      {coord(gate, 0, 0, 'x')}
                      <span className="tr-dash">,</span>
                      {coord(gate, 0, 1, 'y')}
                    </Field>
                    {(['Upper left', 'Upper right', 'Lower right', 'Lower left'] as const).map((where, i) => (
                      <Field key={where} label={where}>
                        <TextField
                          ariaLabel={`${where} quadrant name`}
                          value={gate.quadrantNames?.[i] ?? ''}
                          placeholder={quadrantNames({})[i]}
                          onCommit={(v) => {
                            const names = [0, 1, 2, 3].map((k) => (k === i ? v.trim() : (gate.quadrantNames?.[k] ?? '')));
                            patchGate(gate.id, { quadrantNames: names.some(Boolean) ? names : undefined }, 'Renamed quadrant');
                          }}
                        />
                      </Field>
                    ))}
                  </>
                )}
                {gate.kind === 'polygon' && (
                  <>
                    {gate.points.map((_, i) => (
                      <Field key={i} label={`Corner ${i + 1}`}>
                        {coord(gate, i, 0, `corner ${i + 1} x`)}
                        <span className="tr-dash">,</span>
                        {coord(gate, i, 1, `corner ${i + 1} y`)}
                        {gate.points.length > 3 && (
                          <button
                            type="button"
                            className="sc-btn sc-btn-ghost sc-btn-sm"
                            aria-label={`Remove corner ${i + 1}`}
                            onClick={() => patchGate(gate.id, { points: gate.points.filter((__, k) => k !== i) }, 'Removed a gate corner')}
                          >
                            ×
                          </button>
                        )}
                      </Field>
                    ))}
                    <button
                      type="button"
                      className="sc-btn sc-btn-ghost sc-btn-sm"
                      onClick={() => {
                        const a = gate.points[gate.points.length - 1]!;
                        const b = gate.points[0]!;
                        patchGate(gate.id, { points: [...gate.points, [round((a[0] + b[0]) / 2), round((a[1] + b[1]) / 2)]] }, 'Added a gate corner');
                      }}
                    >
                      Add corner
                    </button>
                  </>
                )}
                <label className="tr-check">
                  <input type="checkbox" checked={gate.showLabel !== false} onChange={(e) => patchGate(gate.id, { showLabel: e.target.checked }, 'Changed gate label')} /> Label on the graph
                </label>
              </div>
            );
          })}
        </div>
        <div className="sc-row" style={{ gap: 4, flexWrap: 'wrap', marginTop: 8 }}>
          <span className="tr-muted" style={{ fontSize: 12 }}>Add:</span>
          {GATE_KINDS.filter((k) => mode !== 'histogram' || k.kind === 'interval').map((k) => (
            <button
              key={k.kind}
              type="button"
              className="sc-btn sc-btn-sm"
              data-testid={`cytometry-add-${k.kind}`}
              disabled={!geom}
              onClick={() => {
                const g = newGate(k.kind);
                if (g) setGates([...gates, g], `Added gate "${g.name}"`);
              }}
            >
              {k.label}
            </button>
          ))}
        </div>
      </Section>

      <Section id="cytometry-size" title="Size and export" open={open.size!} onToggle={() => toggle('size')}>
        <Field label="Size" unit="mm">
          <NumField ariaLabel="Width in mm" width={52} value={plot.widthMm} min={15} max={300} onCommit={(v) => update({ widthMm: v ?? plot.widthMm }, 'Resized graph')} />
          <span className="tr-dash">×</span>
          <NumField ariaLabel="Height in mm" width={52} value={plot.heightMm} min={15} max={300} onCommit={(v) => update({ heightMm: v ?? plot.heightMm }, 'Resized graph')} />
        </Field>
        <Field label="Text" unit="pt">
          <NumField ariaLabel="Text size" value={plotInItsFigure(s.workspace, plot).fontSizePt ?? 7} min={5} max={14} onCommit={(v) => s.updatePlot(plot.id, (p) => withPlotFontSize(p, v ?? 7), 'Changed text size')} />
        </Field>
        <label className="tr-check" title="On: in a figure that has a text size set (Text, on the figure page), this graph is written at the size of the figure. Off: at its own size everywhere">
          <input
            type="checkbox"
            data-testid="plot-size-as-figure"
            checked={!plotOwnFontSize(plot)}
            onChange={(e) => s.updatePlot(plot.id, (p) => (e.target.checked ? withPlotFontSizeOwn(p, false) : withPlotFontSize(p, plotInItsFigure(s.workspace, p).fontSizePt ?? 7)), e.target.checked ? 'Graph at the text size of its figure' : 'Graph at its own text size')}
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
        <div className="sc-row" style={{ gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>
          {(['svg', 'pdf'] as const).map((f) => (
            <button key={f} type="button" className="sc-btn sc-btn-sm" disabled={!set} data-testid={`cytometry-export-${f}`} onClick={() => exportAs(f)}>
              {f === 'svg' ? 'SVG' : 'PDF'}
            </button>
          ))}
        </div>
        <PictureExport widthMm={plot.widthMm} heightMm={plot.heightMm} onExport={exportAs} disabled={!set} testId="cytometry-picture-export" />
        {s.workspace.layouts.length > 0 && (
          <div className="tr-item">
            <Choice ariaLabel="Figure" value={layoutId || s.workspace.layouts[0]!.id} options={s.workspace.layouts.map((l) => ({ value: l.id, label: l.name }))} onChange={setLayoutId} />
            <button type="button" className="sc-btn sc-btn-sm" data-testid="cytometry-add-to-figure" onClick={() => s.addPlotToFigure(layoutId || s.workspace.layouts[0]!.id, plot.id)}>
              Add to figure
            </button>
          </div>
        )}
      </Section>
    </div>
  );
}
