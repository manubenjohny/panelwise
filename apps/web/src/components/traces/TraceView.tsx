/**
 * Recording view (section "traces"): sweep list, zoomable trace view with measurement cursors,
 * overview strip, processing chain and per-sweep measurements. A measurement table opens in
 * the same section.
 */
import '../../styles/traces.css';
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import {
  TRACE_MEASURE_IDS,
  TRACE_MEASURE_LABEL,
  TRACE_SCREEN_BINS_PER_MM,
  TRACE_TIME_UNIT_LABEL,
  buildTracePlotScene,
  createTracePlotSpec,
  describeTraceMeasurement,
  describeTraceProcessing,
  effectiveMeasureSettings,
  evaluateTraceMeasurementNode,
  measureTraceSet,
  newTraceId,
  primaryTraceChannel,
  traceMeasureUnit,
  traceSampleRateHz,
  traceSetDuration,
  formatHz,
  type DataTable,
  type PlotSpec,
  type SceneDocument,
  type TraceMeasureId,
  type TraceMeasureSettings,
  type TraceMeasurementNode,
  type TraceProcessingStep,
  type TraceSelectSweepsStep,
  type TraceSet,
  maxOfAll,
} from '@sigcurve/stat-core';
import { useStudio } from '../../store/workspaceStore';
import { TRACE_OUTPUT_LABEL, useTraceActions } from '../../store/traceActions';
import { openTraceImport } from '../../store/traceUi';
import { EmptyState } from '../UI';
import { TraceProcessingEditor } from './TraceProcessingEditor';
import { Choice, Field, NumField, SceneSvg, formatValue } from './traceControls';

const PX_PER_MM = 96 / 25.4;

function useElementSize<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setSize((prev) => (Math.abs(prev.width - r.width) < 1 && Math.abs(prev.height - r.height) < 1 ? prev : { width: r.width, height: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export function TraceView() {
  const s = useStudio();
  const sets = s.workspace.traceSets ?? [];
  const node = s.workspace.traceMeasurements?.find((m) => m.id === s.activeId);
  if (node) return <TraceMeasurementView key={node.id} node={node} />;
  const set = sets.find((t) => t.id === s.activeId) ?? sets[0];
  if (!set) {
    return (
      <EmptyState
        icon="graph"
        title="No recordings yet"
        description="Import electrophysiology sweeps (ABF, CSV, Excel) or fluorescence traces (Suite2p, Fiji Multi Measure, CSV) to filter, measure and draw them."
        actions={
          <button type="button" className="sc-btn sc-btn-primary" data-testid="traces-empty-import" onClick={() => openTraceImport()}>
            Import recordings…
          </button>
        }
      />
    );
  }
  return <TraceSetView key={set.id} set={set} />;
}

// ---------------------------------------------------------------------------
// Recording
// ---------------------------------------------------------------------------

type CursorKind = 'start' | 'end' | 'baselineStart' | 'baselineEnd';
type DragState =
  | { mode: 'cursor'; kind: CursorKind; settings: TraceMeasureSettings }
  | { mode: 'pan'; originT: number; start: number; end: number };

function TraceSetView({ set }: { set: TraceSet }) {
  const a = useTraceActions();
  const tu = TRACE_TIME_UNIT_LABEL[set.timeUnit];
  const viewable = set.channels.filter((c) => c.role !== 'neuropil');
  const [channelId, setChannelId] = useState<string | undefined>(
    () => set.primaryChannelId ?? viewable.find((c) => c.role !== 'command')?.id ?? set.channels[0]?.id,
  );
  const [display, setDisplay] = useState<'overlay' | 'mean_and_sweeps' | 'stacked'>('overlay');
  const [view, setView] = useState<{ start: number; end: number } | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [measure, setMeasure] = useState<TraceMeasureId>('amplitude');
  const [plotRef, plotSize] = useElementSize<HTMLDivElement>();
  const [ovRef, ovSize] = useElementSize<HTMLDivElement>();

  const fullStart = set.t0;
  const fullEnd = set.t0 + Math.max(traceSetDuration(set), set.samplingInterval);
  const xStart = view?.start ?? fullStart;
  const xEnd = view?.end ?? fullEnd;
  const savedSettings = useMemo(() => effectiveMeasureSettings(set), [set]);
  const settings = drag?.mode === 'cursor' ? drag.settings : savedSettings;
  const channel = primaryTraceChannel(set, channelId);
  const base = useMemo(() => createTracePlotSpec(set, { id: `view-${set.id}` }), [set]);

  const widthMm = Math.max(40, plotSize.width / PX_PER_MM);
  const heightMm = Math.max(25, plotSize.height / PX_PER_MM);
  const doc = useMemo<SceneDocument | null>(() => {
    if (plotSize.width < 10 || plotSize.height < 10) return null;
    const spec: Partial<PlotSpec> = {
      ...base,
      widthMm,
      heightMm,
      fontSizePt: 7,
      axisStyle: 'axes',
      xAxis: { ...base.xAxis, min: xStart, max: xEnd },
      yAxis: { ...base.yAxis, min: undefined, max: undefined, title: channel ? `${channel.name}${channel.unit ? ` (${channel.unit})` : ''}` : '' },
      trace: { ...base.trace!, display, channelId, error: 'auto', lineWidthPt: 0.6 },
    };
    const d = buildTracePlotScene({ set, spec, binsPerMm: TRACE_SCREEN_BINS_PER_MM });
    if (highlight) {
      const layer = d.layers.find((l) => l.nodes.some((n) => n.kind === 'path' && n.dataAttr?.sweep === highlight));
      if (layer) {
        const idx = layer.nodes.findIndex((n) => n.kind === 'path' && n.dataAttr?.sweep === highlight);
        const hit = layer.nodes[idx]!;
        if (hit.kind === 'path') {
          layer.nodes.splice(idx, 1);
          layer.nodes.push({ ...hit, stroke: '#0F6E73', strokeWidth: (hit.strokeWidth ?? 0.2) * 1.8 });
        }
      }
    }
    return d;
  }, [set, base, widthMm, heightMm, xStart, xEnd, display, channelId, highlight, channel, plotSize.width, plotSize.height]);

  const ovWidthMm = Math.max(40, ovSize.width / PX_PER_MM);
  const ovHeightMm = Math.max(6, ovSize.height / PX_PER_MM);
  const overview = useMemo<SceneDocument | null>(() => {
    if (ovSize.width < 10) return null;
    return buildTracePlotScene({
      set,
      spec: {
        ...base,
        widthMm: ovWidthMm,
        heightMm: ovHeightMm,
        axisStyle: 'none',
        trace: { ...base.trace!, display: 'overlay', channelId, error: 'none', lineWidthPt: 0.4, color: '#6B6B73' },
      },
      binsPerMm: 3,
    });
  }, [set, base, ovWidthMm, ovHeightMm, channelId, ovSize.width]);

  const measured = useMemo(() => {
    try {
      return measureTraceSet(set);
    } catch {
      return null;
    }
  }, [set]);

  // ---- sweep selection (select_sweeps step) ----
  const selStep = set.processing.find((p): p is TraceSelectSweepsStep => p.kind === 'select_sweeps' && p.enabled !== false);
  const selected = new Set(selStep ? selStep.sweepIds : set.sweeps.map((sw) => sw.id));
  const setSelected = (ids: Set<string>, summary: string) => {
    const keep = set.sweeps.filter((sw) => ids.has(sw.id)).map((sw) => sw.id);
    let steps: TraceProcessingStep[] = set.processing.filter((p) => p.kind !== 'select_sweeps');
    if (keep.length !== set.sweeps.length) {
      steps = [{ id: selStep?.id ?? newTraceId('step'), kind: 'select_sweeps', sweepIds: keep }, ...steps];
    }
    a.updateTraceSet(set.id, (t) => ({ ...t, processing: steps }), summary);
  };
  const what = set.modality === 'imaging' ? 'ROIs' : 'Sweeps';

  // ---- pointer → time ----
  const box = doc?.metadata?.plotBoxMm;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tFromEvent = useCallback(
    (e: { clientX: number }) => {
      const el = svgRef.current;
      if (!el || !box) return xStart;
      const r = el.getBoundingClientRect();
      const mm = ((e.clientX - r.left) / r.width) * widthMm;
      return xStart + ((mm - box.x) / box.width) * (xEnd - xStart);
    },
    [box, widthMm, xStart, xEnd],
  );
  const tToMm = (t: number) => (box ? box.x + ((t - xStart) / (xEnd - xStart)) * box.width : 0);
  const yDomain = doc?.metadata?.yDomain;
  const vToMm = (v: number) =>
    box && yDomain ? box.y + box.height - ((v - yDomain.min) / (yDomain.max - yDomain.min)) * box.height : 0;

  const clampView = (start: number, end: number) => {
    const span = Math.min(fullEnd - fullStart, Math.max(set.samplingInterval * 8, end - start));
    let a0 = start;
    if (a0 < fullStart) a0 = fullStart;
    if (a0 + span > fullEnd) a0 = fullEnd - span;
    const next = { start: a0, end: a0 + span };
    setView(Math.abs(next.start - fullStart) < 1e-12 && Math.abs(next.end - fullEnd) < 1e-12 ? null : next);
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    const target = e.target as Element;
    const kind = target.getAttribute('data-cursor') as CursorKind | null;
    (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
    if (kind) setDrag({ mode: 'cursor', kind, settings: { ...savedSettings } });
    else setDrag({ mode: 'pan', originT: tFromEvent(e), start: xStart, end: xEnd });
  };
  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    if (drag.mode === 'cursor') {
      const t = Math.min(fullEnd, Math.max(fullStart, tFromEvent(e)));
      const st = { ...drag.settings };
      if (drag.kind === 'start') st.start = Math.min(t, st.end - set.samplingInterval);
      if (drag.kind === 'end') st.end = Math.max(t, st.start + set.samplingInterval);
      if (drag.kind === 'baselineStart') st.baselineStart = Math.min(t, st.baselineEnd - set.samplingInterval);
      if (drag.kind === 'baselineEnd') st.baselineEnd = Math.max(t, st.baselineStart + set.samplingInterval);
      setDrag({ ...drag, settings: st });
    } else {
      const el = svgRef.current;
      if (!el || !box) return;
      const r = el.getBoundingClientRect();
      const mm = ((e.clientX - r.left) / r.width) * widthMm;
      const t = drag.start + ((mm - box.x) / box.width) * (drag.end - drag.start);
      const dt = t - drag.originT;
      if (drag.end - drag.start < fullEnd - fullStart) clampView(drag.start - dt, drag.end - dt);
    }
  };
  const onPointerUp = () => {
    if (drag?.mode === 'cursor') {
      const st = drag.settings;
      a.updateTraceSet(set.id, (t) => ({ ...t, measure: st }), 'Moved measurement cursors');
    }
    setDrag(null);
  };
  const onWheel = (e: WheelEvent) => {
    if (!box) return;
    e.preventDefault();
    const t = tFromEvent(e);
    const f = e.deltaY > 0 ? 1.25 : 0.8;
    clampView(t - (t - xStart) * f, t + (xEnd - t) * f);
  };
  // Native, non-passive listener so zooming does not also scroll the pane.
  const wheelRef = useRef(onWheel);
  wheelRef.current = onWheel;
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => wheelRef.current(e);
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [plotRef]);

  const commitSettings = (patch: Partial<TraceMeasureSettings>, summary = 'Changed measurement window') =>
    a.updateTraceSet(set.id, (t) => ({ ...t, measure: { ...effectiveMeasureSettings(t), ...patch } }), summary);

  // ---- overview brush ----
  const ovSvgRef = useRef<SVGSVGElement | null>(null);
  const ovBox = overview?.metadata?.plotBoxMm;
  const [ovDrag, setOvDrag] = useState<{ anchor: number; pan: boolean; start: number; end: number } | null>(null);
  const ovT = (e: { clientX: number }) => {
    const el = ovSvgRef.current;
    if (!el || !ovBox) return fullStart;
    const r = el.getBoundingClientRect();
    const mm = ((e.clientX - r.left) / r.width) * ovWidthMm;
    return fullStart + ((mm - ovBox.x) / ovBox.width) * (fullEnd - fullStart);
  };
  const ovToMm = (t: number) => (ovBox ? ovBox.x + ((t - fullStart) / (fullEnd - fullStart)) * ovBox.width : 0);

  const sweepCount = selected.size;
  const fs = traceSampleRateHz(set);
  const methods = useMemo(() => describeTraceProcessing(set), [set]);
  const hasAverage = set.processing.some((p) => p.kind === 'average' && p.enabled !== false);
  const unit = channel?.unit ?? '';

  return (
    <div className="tr-view" data-testid="trace-view">
      <header className="tr-head">
        <input
          className="sc-input tr-name"
          aria-label="Recording name"
          defaultValue={set.name}
          key={set.name}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== set.name) a.updateTraceSet(set.id, (t) => ({ ...t, name: v }), `Renamed recording to "${v}"`);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="tr-info" data-testid="trace-info">
          {formatHz(fs)} · {set.sweeps.length} {what.toLowerCase()} · {formatValue(traceSetDuration(set), 4)} {tu}
          {set.group ? ` · ${set.group}` : ''}
          {set.cellId ? ` · ${set.cellId}` : ''}
        </span>
        <span className="tr-spacer" />
        {viewable.length > 1 && (
          <Choice
            ariaLabel="Channel"
            value={channelId ?? ''}
            options={viewable.map((c) => ({ value: c.id, label: `${c.name}${c.unit ? ` (${c.unit})` : ''}` }))}
            onChange={setChannelId}
          />
        )}
        <Choice
          ariaLabel="Show"
          value={display}
          options={[
            { value: 'overlay', label: hasAverage ? 'Mean' : 'Overlay' },
            { value: 'mean_and_sweeps', label: 'Mean over sweeps' },
            { value: 'stacked', label: 'Stacked' },
          ]}
          onChange={setDisplay}
        />
        <button type="button" className="sc-btn sc-btn-sm" onClick={() => setView(null)} disabled={!view}>
          Full length
        </button>
        <button
          type="button"
          className="sc-btn sc-btn-sm"
          onClick={() => {
            const pad = (settings.end - Math.min(settings.start, settings.baselineStart)) * 0.2;
            clampView(Math.min(settings.start, settings.baselineStart) - pad, settings.end + pad);
          }}
        >
          Zoom to windows
        </button>
        <button type="button" className="sc-btn sc-btn-sm sc-btn-primary" data-testid="trace-make-graph" onClick={() => a.addTracePlot(set.id)}>
          Trace graph
        </button>
      </header>

      <div className="tr-body">
        <aside className="tr-sweeps" aria-label={what}>
          <div className="tr-sweeps-head">
            <span>
              {what} ({sweepCount} of {set.sweeps.length})
            </span>
            <button type="button" className="tr-link" onClick={() => setSelected(new Set(set.sweeps.map((sw) => sw.id)), `Used all ${what.toLowerCase()}`)}>
              All
            </button>
            <button type="button" className="tr-link" onClick={() => setSelected(new Set(), `Cleared ${what.toLowerCase()}`)}>
              None
            </button>
          </div>
          <ul className="tr-sweep-list" data-testid="trace-sweep-list">
            {set.sweeps.map((sw) => (
              <li key={sw.id} className={`tr-sweep ${highlight === sw.id ? 'active' : ''}`}>
                <input
                  type="checkbox"
                  aria-label={`Use ${sw.label}`}
                  checked={selected.has(sw.id)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(sw.id);
                    else next.delete(sw.id);
                    setSelected(next, `${e.target.checked ? 'Included' : 'Excluded'} ${sw.label}`);
                  }}
                />
                <button type="button" className="tr-sweep-label" onClick={() => setHighlight(highlight === sw.id ? null : sw.id)}>
                  {sw.label}
                </button>
                {sw.value !== undefined && sw.value !== null && (
                  <span className="tr-sweep-value">
                    {formatValue(sw.value)} {set.sweepValueUnit ?? ''}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </aside>

        <section className="tr-main">
          <div className="tr-plot" ref={plotRef} onDoubleClick={() => setView(null)}>
            {doc && <SceneSvg doc={doc} className="tr-plot-scene" testId="trace-view-scene" />}
            {doc && box && (
              <svg
                ref={svgRef}
                className={`tr-overlay ${drag?.mode === 'pan' ? 'panning' : ''}`}
                viewBox={`0 0 ${widthMm} ${heightMm}`}
                preserveAspectRatio="none"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
              >
                <rect x={box.x} y={box.y} width={box.width} height={box.height} fill="transparent" />
                {(() => {
                  const b0 = Math.max(box.x, tToMm(settings.baselineStart));
                  const b1 = Math.min(box.x + box.width, tToMm(settings.baselineEnd));
                  const m0 = Math.max(box.x, tToMm(settings.start));
                  const m1 = Math.min(box.x + box.width, tToMm(settings.end));
                  return (
                    <>
                      {b1 > b0 && <rect className="tr-win tr-win-base" x={b0} y={box.y} width={b1 - b0} height={box.height} />}
                      {m1 > m0 && <rect className="tr-win tr-win-meas" x={m0} y={box.y} width={m1 - m0} height={box.height} />}
                      {(
                        [
                          ['baselineStart', settings.baselineStart, 'tr-cur-base'],
                          ['baselineEnd', settings.baselineEnd, 'tr-cur-base'],
                          ['start', settings.start, 'tr-cur-meas'],
                          ['end', settings.end, 'tr-cur-meas'],
                        ] as const
                      ).map(([k, t, cls]) => {
                        const x = tToMm(t);
                        if (x < box.x - 0.01 || x > box.x + box.width + 0.01) return null;
                        return (
                          <g key={k}>
                            <line className={`tr-cur ${cls}`} x1={x} x2={x} y1={box.y} y2={box.y + box.height} vectorEffect="non-scaling-stroke" />
                            <line data-cursor={k} className="tr-cur-hit" x1={x} x2={x} y1={box.y} y2={box.y + box.height} />
                          </g>
                        );
                      })}
                      {display !== 'stacked' &&
                        measured &&
                        (hasAverage && measured.mean ? [{ sweepId: 'mean', values: measured.mean }] : measured.sweeps).map((m) => {
                          const v = m.values;
                          if (!Number.isFinite(v.peak) || !Number.isFinite(v.peakTime)) return null;
                          const x = tToMm(v.peakTime);
                          if (x < box.x || x > box.x + box.width) return null;
                          return <circle key={m.sweepId} className="tr-peak" cx={x} cy={vToMm(v.peak)} r={0.6} vectorEffect="non-scaling-stroke" />;
                        })}
                    </>
                  );
                })()}
              </svg>
            )}
          </div>
          <div className="tr-overview" ref={ovRef}>
            {overview && <SceneSvg doc={overview} />}
            {overview && ovBox && (
              <svg
                ref={ovSvgRef}
                className="tr-overlay"
                viewBox={`0 0 ${ovWidthMm} ${ovHeightMm}`}
                preserveAspectRatio="none"
                aria-label="Overview: drag to choose the time range"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const t = ovT(e);
                  const inside = view && t >= view.start && t <= view.end;
                  setOvDrag({ anchor: t, pan: Boolean(inside), start: xStart, end: xEnd });
                }}
                onPointerMove={(e) => {
                  if (!ovDrag) return;
                  const t = ovT(e);
                  if (ovDrag.pan) clampView(ovDrag.start + (t - ovDrag.anchor), ovDrag.end + (t - ovDrag.anchor));
                  else if (Math.abs(t - ovDrag.anchor) > (fullEnd - fullStart) * 0.002) clampView(Math.min(t, ovDrag.anchor), Math.max(t, ovDrag.anchor));
                }}
                onPointerUp={(e) => {
                  if (ovDrag && !ovDrag.pan && Math.abs(ovT(e) - ovDrag.anchor) <= (fullEnd - fullStart) * 0.002 && view) {
                    const half = (view.end - view.start) / 2;
                    clampView(ovDrag.anchor - half, ovDrag.anchor + half);
                  }
                  setOvDrag(null);
                }}
              >
                <rect x={0} y={0} width={ovWidthMm} height={ovHeightMm} fill="transparent" />
                {view && (
                  <rect className="tr-brush" x={ovToMm(view.start)} y={0.2} width={Math.max(0.3, ovToMm(view.end) - ovToMm(view.start))} height={ovHeightMm - 0.4} vectorEffect="non-scaling-stroke" />
                )}
              </svg>
            )}
          </div>

          <div className="tr-panels">
            <section className="tr-panel" aria-label="Processing">
              <h3 className="tr-panel-title">Processing</h3>
              <TraceProcessingEditor
                set={set}
                view={view}
                onChange={(steps, summary) => a.updateTraceSet(set.id, (t) => ({ ...t, processing: steps }), summary)}
              />
              <p className="tr-methods" data-testid="trace-methods">
                {methods}
              </p>
            </section>

            <section className="tr-panel tr-panel-wide" aria-label="Measurements">
              <h3 className="tr-panel-title">Measurements</h3>
              <div className="tr-params tr-measure-fields">
                <Field label="Baseline" unit={tu}>
                  <NumField ariaLabel="Baseline window start" width={64} value={settings.baselineStart} onCommit={(v) => v !== null && commitSettings({ baselineStart: v })} />
                  <span className="tr-dash">–</span>
                  <NumField ariaLabel="Baseline window end" width={64} value={settings.baselineEnd} onCommit={(v) => v !== null && commitSettings({ baselineEnd: v })} />
                </Field>
                <Field label="Measure" unit={tu}>
                  <NumField ariaLabel="Measurement window start" width={64} value={settings.start} onCommit={(v) => v !== null && commitSettings({ start: v })} />
                  <span className="tr-dash">–</span>
                  <NumField ariaLabel="Measurement window end" width={64} value={settings.end} onCommit={(v) => v !== null && commitSettings({ end: v })} />
                </Field>
                <Field label="Peak">
                  <Choice
                    ariaLabel="Peak direction"
                    value={settings.polarity}
                    options={[
                      { value: 'abs', label: 'Largest deflection' },
                      { value: 'max', label: 'Positive (maximum)' },
                      { value: 'min', label: 'Negative (minimum)' },
                    ]}
                    onChange={(polarity) => commitSettings({ polarity }, 'Changed peak direction')}
                  />
                </Field>
                <label className="tr-check">
                  <input type="checkbox" checked={settings.fitDecay !== false} onChange={(e) => commitSettings({ fitDecay: e.target.checked }, 'Changed decay fit')} />
                  Fit decay τ (single exponential)
                </label>
              </div>
              <MeasurementGrid set={set} measured={measured} unit={unit} hasAverage={hasAverage} highlight={highlight} onPick={setHighlight} />
              <div className="tr-make">
                <button type="button" className="sc-btn sc-btn-sm" data-testid="trace-make-results" onClick={() => a.addTraceMeasurement([set.id], 'per_sweep')}>
                  Results table
                </button>
                <span className="tr-make-sep" />
                <Choice
                  ariaLabel="Measurement for new tables"
                  value={measure}
                  options={TRACE_MEASURE_IDS.map((m) => ({ value: m, label: TRACE_MEASURE_LABEL[m] }))}
                  onChange={setMeasure}
                />
                <button
                  type="button"
                  className="sc-btn sc-btn-sm"
                  data-testid="trace-make-xy"
                  disabled={!set.sweeps.some((sw) => sw.value !== undefined && sw.value !== null)}
                  title={set.sweeps.some((sw) => sw.value !== undefined && sw.value !== null) ? undefined : 'The sweeps have no values (e.g. step voltages)'}
                  onClick={() => a.addTraceMeasurement([set.id], 'vs_sweep_value', measure)}
                >
                  vs {(set.sweepValueName ?? 'sweep value').toLowerCase()} (XY)
                </button>
                <PoolButton set={set} measure={measure} />
              </div>
            </section>
          </div>
        </section>
      </div>
    </div>
  );
}

/** Pool one value per recording (cell) by group across recordings into a Column table. */
function PoolButton({ set, measure }: { set: TraceSet; measure: TraceMeasureId }) {
  const a = useTraceActions();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(a.traceSets.map((t) => t.id)));
  if (!open) {
    return (
      <button type="button" className="sc-btn sc-btn-sm" data-testid="trace-make-pooled" onClick={() => setOpen(true)}>
        Pool by group (column table)…
      </button>
    );
  }
  return (
    <div className="tr-pool" role="dialog" aria-label="Recordings to pool">
      <div className="tr-muted">One value per recording, in columns by group. Set each recording's group in the inspector.</div>
      <ul>
        {a.traceSets.map((t) => (
          <li key={t.id}>
            <label className="tr-check">
              <input
                type="checkbox"
                checked={chosen.has(t.id)}
                onChange={(e) => {
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(t.id);
                  else next.delete(t.id);
                  setChosen(next);
                }}
              />
              {t.name}
              <span className="tr-muted"> {t.group ? `(${t.group})` : '(no group)'}</span>
            </label>
          </li>
        ))}
      </ul>
      <div className="tr-row">
        <button
          type="button"
          className="sc-btn sc-btn-sm sc-btn-primary"
          disabled={chosen.size === 0}
          onClick={() => {
            a.addTraceMeasurement([...chosen].length ? [...chosen] : [set.id], 'per_cell', measure);
            setOpen(false);
          }}
        >
          Create column table
        </button>
        <button type="button" className="sc-btn sc-btn-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function MeasurementGrid({
  set,
  measured,
  unit,
  hasAverage,
  highlight,
  onPick,
}: {
  set: TraceSet;
  measured: ReturnType<typeof measureTraceSet> | null;
  unit: string;
  hasAverage: boolean;
  highlight: string | null;
  onPick: (id: string | null) => void;
}) {
  if (!measured) return <div className="tr-warn">Measurements could not be computed for these settings.</div>;
  const cols = TRACE_MEASURE_IDS.filter((m) => m !== 'decay_tau' || measured.settings.fitDecay !== false);
  const rows = [
    ...measured.sweeps.map((r) => ({ id: r.sweepId, label: r.label, values: r.values })),
    ...(hasAverage && measured.mean ? [{ id: 'mean', label: 'Mean trace', values: measured.mean }] : []),
  ];
  return (
    <div className="tr-grid-wrap">
      <table className="tr-grid" data-testid="trace-measure-grid">
        <thead>
          <tr>
            <th>{set.modality === 'imaging' ? 'ROI' : 'Sweep'}</th>
            {cols.map((m) => (
              <th key={m}>
                {TRACE_MEASURE_LABEL[m]}
                <span className="tr-unit">{traceMeasureUnit(m, measured.unit || unit, set.timeUnit)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className={highlight === r.id ? 'active' : ''} onClick={() => onPick(highlight === r.id ? null : r.id)}>
              <th>{r.label}</th>
              {cols.map((m) => (
                <td key={m}>{formatValue((r.values as unknown as Record<string, number>)[m])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Measurement table
// ---------------------------------------------------------------------------

function TraceMeasurementView({ node }: { node: TraceMeasurementNode }) {
  const s = useStudio();
  const a = useTraceActions();
  const sets = a.traceSets;
  const live = s.resolvedTables[node.id];
  const table = useMemo<DataTable | null>(() => {
    if (live) return live;
    try {
      return evaluateTraceMeasurementNode(node, sets);
    } catch {
      return null;
    }
  }, [live, node, sets]);
  const graphs = s.workspace.plots.filter((p) => p.sourceId === node.id);
  const analyses = s.workspace.analyses.filter((x) => x.sourceId === node.id);
  const error = s.analysisErrors[node.id];
  return (
    <div className="tr-view tr-mview" data-testid="trace-measurement-view">
      <header className="tr-head">
        <input
          className="sc-input tr-name"
          aria-label="Table name"
          defaultValue={node.name}
          key={node.name}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== node.name) a.updateTraceMeasurement(node.id, (m) => ({ ...m, name: v }));
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
        <span className="tr-info">{TRACE_OUTPUT_LABEL[node.output]} · updates when the recordings change</span>
        <span className="tr-spacer" />
        <button type="button" className="sc-btn sc-btn-sm" onClick={() => s.addPlot(node.id, { name: node.name })} disabled={!live}>
          Graph
        </button>
        <button type="button" className="sc-btn sc-btn-sm" onClick={() => s.setActiveModal('analyze')} disabled={!live}>
          Analyze…
        </button>
        <button type="button" className="sc-btn sc-btn-sm" onClick={() => a.deleteTraceMeasurement(node.id)}>
          Delete
        </button>
      </header>
      <div className="tr-mbody">
        <aside className="tr-mside">
          {node.output !== 'per_sweep' && (
            <Field label="Measurement">
              <Choice
                ariaLabel="Measurement"
                value={node.measure}
                options={TRACE_MEASURE_IDS.map((m) => ({ value: m, label: TRACE_MEASURE_LABEL[m] }))}
                onChange={(measure) => a.updateTraceMeasurement(node.id, (m) => ({ ...m, measure }))}
              />
            </Field>
          )}
          {node.output === 'per_cell' && (
            <Field label="Per recording">
              <Choice
                ariaLabel="Combine sweeps"
                value={node.combine ?? 'mean'}
                options={[
                  { value: 'mean', label: 'Mean of sweeps' },
                  { value: 'median', label: 'Median of sweeps' },
                  { value: 'first', label: 'First sweep' },
                ]}
                onChange={(combine) => a.updateTraceMeasurement(node.id, (m) => ({ ...m, combine }))}
              />
            </Field>
          )}
          <div className="tr-panel-title">Recordings</div>
          <ul className="tr-sweep-list">
            {sets.map((t) => (
              <li key={t.id} className="tr-sweep">
                <input
                  type="checkbox"
                  aria-label={`Include ${t.name}`}
                  checked={node.traceSetIds.includes(t.id)}
                  onChange={(e) =>
                    a.updateTraceMeasurement(node.id, (m) => ({
                      ...m,
                      traceSetIds: e.target.checked ? [...m.traceSetIds, t.id] : m.traceSetIds.filter((x) => x !== t.id),
                    }))
                  }
                />
                <button type="button" className="tr-sweep-label" onClick={() => s.setSelection('traces', t.id)}>
                  {t.name}
                </button>
                {t.group && <span className="tr-sweep-value">{t.group}</span>}
              </li>
            ))}
          </ul>
          <p className="tr-methods">{describeTraceMeasurement(node, sets)}</p>
          {(graphs.length > 0 || analyses.length > 0) && (
            <>
              <div className="tr-panel-title">Linked</div>
              <ul className="tr-links">
                {graphs.map((p) => (
                  <li key={p.id}>
                    <button type="button" className="tr-link" onClick={() => s.setSelection('graphs', p.id)}>
                      {p.name}
                    </button>
                  </li>
                ))}
                {analyses.map((x) => (
                  <li key={x.id}>
                    <button type="button" className="tr-link" onClick={() => s.setSelection('analyses', x.id)}>
                      {x.name}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </aside>
        <section className="tr-mtable">
          {error && <div className="tr-warn">{error}</div>}
          {table ? <DataTablePreview table={table} /> : <div className="tr-muted">No values yet.</div>}
        </section>
      </div>
    </div>
  );
}

function DataTablePreview({ table }: { table: DataTable }) {
  let head: string[] = [];
  let rows: Array<Array<string | number | null>> = [];
  if (table.kind === 'multiple_variables') {
    head = table.columns.map((c) => (c.units ? `${c.name} (${c.units})` : c.name));
    const n = maxOfAll(0, table.columns.map((c) => c.values.length));
    rows = Array.from({ length: n }, (_, i) => table.columns.map((c) => c.values[i] ?? null));
  } else if (table.kind === 'xy') {
    head = [table.xTitle ?? 'X'];
    for (const sr of table.series) sr.subcolumns.forEach((_, k) => head.push(sr.subcolumns.length > 1 ? `${sr.name} · ${sr.subcolumnLabels?.[k] ?? k + 1}` : sr.name));
    rows = table.xValues.map((x, i) => [x, ...table.series.flatMap((sr) => sr.subcolumns.map((sc) => sc[i] ?? null))]);
  } else if (table.kind === 'column') {
    head = table.columns.map((c) => c.name);
    const n = maxOfAll(0, table.columns.map((c) => c.values.length));
    rows = Array.from({ length: n }, (_, i) => table.columns.map((c) => c.values[i] ?? null));
  } else {
    return <div className="tr-muted">{table.name}</div>;
  }
  return (
    <div className="tr-grid-wrap">
      <table className="tr-grid" data-testid="trace-measurement-table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, k) => (
                <td key={k} className={typeof v === 'string' ? 'txt' : ''}>
                  {typeof v === 'number' ? formatValue(v) : (v ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
