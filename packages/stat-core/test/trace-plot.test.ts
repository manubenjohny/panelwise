import { describe, expect, it } from 'vitest';
import { createEmptyWorkspace, createDefaultPlotSpec, type PlotSpec, type XYTable } from '../src/schema/index.js';
import { createTracePlotSpec, createTraceSet } from '../src/traces/index.js';
import {
  buildLayoutScene,
  buildPlotScene,
  buildTracePlotScene,
  formatTraceBarLabel,
  niceTraceBarLength,
  renderSceneToSvg,
  type SceneDocument,
  type SceneNode,
} from '../src/scene/index.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(visit);
  };
  doc.layers.forEach((l) => l.nodes.forEach(visit));
  return out;
}

function byRole(doc: SceneDocument, role: string): SceneNode[] {
  return allNodes(doc).filter((n) => 'dataAttr' in n && n.dataAttr?.role === role);
}

function ivSet(points = 4000) {
  const steps = [-80, -60, -40, -20, 0];
  const sweeps = steps.map((v, s) =>
    Float32Array.from({ length: points }, (_, i) => {
      const t = i * 0.05;
      return t > 20 && t < 150 ? (v + 70) * 10 * Math.exp(-(t - 20) / 30) + 0.5 * Math.sin(i + s) : 0.5 * Math.sin(i + s);
    }),
  );
  return createTraceSet({
    id: 'iv',
    name: 'IV family',
    samplingInterval: 0.05,
    timeUnit: 'ms',
    channels: [{ name: 'Im', unit: 'pA', sweeps }],
    sweepValues: steps,
    sweepValueName: 'Step voltage',
    sweepValueUnit: 'mV',
    protocol: {
      name: 'Vcmd',
      unit: 'mV',
      source: 'manual',
      waveforms: steps.map((v) => [0, -70, 20, -70, 20, v, 150, v, 150, -70, 199.95, -70]),
    },
  });
}

describe('trace graph scene', () => {
  it('draws lines only with calibrated scale bars, 0.5 pt lines and 8 pt text by default', () => {
    const set = ivSet();
    const spec = createTracePlotSpec(set);
    expect(spec.kind).toBe('trace');
    expect(spec.axisStyle).toBe('scale_bars');
    const doc = buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display: 'overlay' } } });
    const sweeps = byRole(doc, 'trace-sweep');
    expect(sweeps).toHaveLength(5);
    for (const s of sweeps) {
      expect(s.kind).toBe('path');
      if (s.kind === 'path') {
        expect(s.strokeWidth).toBeCloseTo((0.5 * 25.4) / 72, 6);
        expect(s.fill).toBe('none');
      }
    }
    const bars = byRole(doc, 'scale-bar');
    expect(bars).toHaveLength(2);
    for (const b of bars) if (b.kind === 'line') expect(b.strokeLinecap).toBe('round');
    const labels = byRole(doc, 'scale-bar-label').map((n) => (n.kind === 'text' ? n.text : ''));
    expect(labels.some((l) => / ms$/.test(l))).toBe(true);
    expect(labels.some((l) => / (pA|nA)$/.test(l))).toBe(true);
    for (const t of allNodes(doc)) if (t.kind === 'text') expect(t.fontSizePt).toBe(8);
    const svg = renderSceneToSvg(doc);
    expect(svg).toContain('data-role="trace-sweep"');
    expect(svg).toContain('stroke-linecap="round"');
  });

  it('min/max decimation keeps a single-sample spike in a million-point sweep, quickly', () => {
    const n = 1_000_000;
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) y[i] = Math.sin(i / 3000);
    y[777_777] = 40;
    const set = createTraceSet({
      name: 'long',
      samplingInterval: 0.02,
      timeUnit: 'ms',
      channels: [{ name: 'Vm', unit: 'mV', sweeps: [y] }],
    });
    const t0 = performance.now();
    const doc = buildTracePlotScene({ set, spec: { widthMm: 80, heightMm: 40 }, binsPerMm: 8 });
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000);
    const path = byRole(doc, 'trace-sweep')[0]!;
    expect(path.kind).toBe('path');
    if (path.kind !== 'path') return;
    const ys = path.commands.map((c) => ('y' in c ? c.y : NaN));
    expect(path.commands.length).toBeLessThanOrEqual(2 * Math.round(doc.metadata!.plotBoxMm!.width * 8) + 4);
    // the spike is the topmost point of the line (smallest y in mm)
    const box = doc.metadata!.plotBoxMm!;
    expect(Math.min(...ys)).toBeLessThan(box.y + box.height * 0.1);
    // print density: ≥ 4 points per 0.1 mm
    const exportDoc = buildTracePlotScene({ set, spec: { widthMm: 80, heightMm: 40 } });
    const p2 = byRole(exportDoc, 'trace-sweep')[0]!;
    if (p2.kind === 'path') expect(p2.commands.length / exportDoc.metadata!.plotBoxMm!.width).toBeGreaterThanOrEqual(39);
  });

  it('mean with a shaded SEM band, individual sweeps in grey, adjustable opacity', () => {
    const set = ivSet();
    const doc = buildTracePlotScene({
      set,
      spec: { trace: { display: 'mean_and_sweeps', error: 'sem', errorOpacity: 0.4 } },
    });
    expect(byRole(doc, 'trace-mean')).toHaveLength(1);
    expect(byRole(doc, 'trace-sweep')).toHaveLength(5);
    const band = byRole(doc, 'trace-error-band');
    expect(band).toHaveLength(1);
    if (band[0]!.kind === 'polygon') {
      expect(band[0]!.fillOpacity).toBe(0.4);
      expect(band[0]!.dataAttr?.error).toBe('sem');
    }
    const grey = byRole(doc, 'trace-sweep')[0]!;
    if (grey.kind === 'path') expect(grey.stroke).toBe('#BDBDC2');
    // Drawing order: grey sweeps, then the band over them, then the mean on top.
    const order = allNodes(doc).map((n) => ('dataAttr' in n ? n.dataAttr?.role : undefined));
    const lastSweep = order.lastIndexOf('trace-sweep');
    const bandAt = order.indexOf('trace-error-band');
    const meanAt = order.indexOf('trace-mean');
    expect(lastSweep).toBeLessThan(bandAt);
    expect(bandAt).toBeLessThan(meanAt);
    const none = buildTracePlotScene({ set, spec: { trace: { display: 'mean', error: 'none' } } });
    expect(byRole(none, 'trace-error-band')).toHaveLength(0);
    // 'auto' follows the averaging step
    const avgSet = { ...set, processing: [{ id: 'a', kind: 'average' as const, error: 'ci95' as const }] };
    const auto = buildTracePlotScene({ set: avgSet, spec: { trace: { display: 'mean' } } });
    expect(byRole(auto, 'trace-error-band')[0]?.dataAttr?.error).toBe('ci95');
  });

  it('colours a sweep family with a sequential ramp and stacks sweeps with an offset', () => {
    const set = ivSet();
    const doc = buildTracePlotScene({ set, spec: { trace: { display: 'colour_by_sweep', colourRamp: 'viridis' } } });
    const colours = byRole(doc, 'trace-sweep').map((n) => (n.kind === 'path' ? n.stroke : ''));
    expect(new Set(colours).size).toBe(5);
    expect(colours[0]).toBe('#440154');
    const stacked = buildTracePlotScene({ set, spec: { trace: { display: 'stacked' } } });
    const firstY = byRole(stacked, 'trace-sweep').map((n) => (n.kind === 'path' && n.commands[0]!.op !== 'Z' ? (n.commands[0] as { y: number }).y : 0));
    for (let i = 1; i < firstY.length; i++) expect(firstY[i]!).toBeGreaterThan(firstY[i - 1]!);
  });

  it('draws shaded windows, event bars, tick marks and reference lines', () => {
    const set = ivSet();
    const doc = buildTracePlotScene({
      set,
      spec: {
        trace: { display: 'overlay' },
        shadedRegions: [{ id: 'drug', start: 40, end: 120, label: 'Wash-in' }],
        eventBars: [
          { id: 'ttx', start: 40, end: 120, label: '10 µM TTX' },
          { id: 'light', start: 60, end: 70, label: 'light', row: 1, color: '#0072B2' },
        ],
        eventTicks: [{ id: 's1', value: 20 }, { id: 's2', value: 25, label: 'stim' }],
        referenceLines: [
          { id: 'zero', axis: 'y', value: 0, dashArray: '1 1' },
          { id: 'onset', axis: 'x', value: 20, label: 'onset' },
        ],
      },
    });
    expect(byRole(doc, 'shaded-region')).toHaveLength(1);
    expect(byRole(doc, 'event-bar')).toHaveLength(2);
    const barLabels = byRole(doc, 'event-bar-label').map((n) => (n.kind === 'text' ? n.text : ''));
    expect(barLabels).toContain('10 µM TTX');
    expect(byRole(doc, 'event-tick')).toHaveLength(2);
    expect(byRole(doc, 'reference-line')).toHaveLength(2);
    // event bars sit above the data box
    const box = doc.metadata!.plotBoxMm!;
    for (const b of byRole(doc, 'event-bar')) if (b.kind === 'rect') expect(b.y + b.height).toBeLessThanOrEqual(box.y);
  });

  it('draws the protocol beneath the trace with its own scale bar, and optional axes', () => {
    const set = ivSet();
    const doc = buildTracePlotScene({ set, spec: { heightMm: 50, trace: { display: 'colour_by_sweep', showProtocol: true } } });
    const proto = byRole(doc, 'trace-protocol');
    expect(proto).toHaveLength(5);
    const box = doc.metadata!.plotBoxMm!;
    for (const p of proto) if (p.kind === 'path') for (const c of p.commands) if ('y' in c) expect(c.y).toBeGreaterThan(box.y + box.height);
    expect(allNodes(doc).some((n) => n.id === 'trace-protocol-scalebar')).toBe(true);
    const axes = buildTracePlotScene({ set, spec: { axisStyle: 'axes' } });
    expect(byRole(axes, 'scale-bar')).toHaveLength(0);
    expect(allNodes(axes).filter((n) => n.kind === 'text').length).toBeGreaterThan(4);
  });

  it('formats scale-bar lengths and units', () => {
    expect(niceTraceBarLength(230, 0.2)).toBe(20);
    expect(niceTraceBarLength(0.9, 0.2)).toBe(0.1);
    expect(formatTraceBarLabel(50, 'ms')).toBe('50 ms');
    expect(formatTraceBarLabel(2000, 'ms')).toBe('2 s');
    expect(formatTraceBarLabel(500, 'pA')).toBe('500 pA');
    expect(formatTraceBarLabel(2000, 'pA')).toBe('2 nA');
    expect(formatTraceBarLabel(10, '%')).toBe('10%');
    expect(formatTraceBarLabel(0.5, '')).toBe('0.5');
  });

  it('dispatches through buildPlotScene and buildLayoutScene', () => {
    const set = ivSet();
    const spec = createTracePlotSpec(set, { id: 'tp' });
    const doc = buildPlotScene(spec, { id: 'x', name: 'x', kind: 'column', exclusions: [], columns: [] }, [], { traceSet: set });
    expect(byRole(doc, 'trace-sweep').length + byRole(doc, 'trace-mean').length).toBeGreaterThan(0);
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    ws.traceSets = [set];
    ws.plots = [spec];
    ws.layouts = [
      {
        id: 'L',
        name: 'Figure 1',
        journalPreset: 'nature-1col',
        widthMm: 89,
        heightMm: 60,
        marginMm: { top: 2, right: 2, bottom: 2, left: 2 },
        panelLabelStyle: 'lowercase-bold',
        panelLabelFontSizePt: 8,
        panels: [{ id: 'pa', plotId: 'tp', xMm: 2, yMm: 2, widthMm: 60, heightMm: 40 }],
      },
    ];
    const fig = buildLayoutScene(ws.layouts[0]!, ws);
    expect(renderSceneToSvg(fig)).toContain('trace-sweep');
  });

  it('lets XY graphs use shaded regions and event bars', () => {
    const table: XYTable = {
      id: 't',
      name: 'xy',
      kind: 'xy',
      exclusions: [],
      xFormat: 'numbers',
      xValues: [0, 1, 2, 3, 4],
      subcolumnFormat: 'replicates',
      subcolumnCount: 1,
      series: [{ id: 's', name: 'A', subcolumns: [[1, 2, 3, 2, 1]] }],
    };
    const spec: PlotSpec = {
      ...createDefaultPlotSpec({ id: 'p', name: 'p', sourceId: 't', kind: 'xy' }),
      shadedRegions: [{ id: 'r', start: 1, end: 2 }],
      eventBars: [{ id: 'e', start: 1, end: 3, label: 'drug' }],
    };
    const doc = buildPlotScene(spec, table);
    expect(byRole(doc, 'shaded-region')).toHaveLength(1);
    expect(byRole(doc, 'event-bar')).toHaveLength(1);
  });
});
