import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkspace,
  parseWorkspace,
  safeParseWorkspace,
  type SigCurveWorkspace,
  type TraceSet,
} from '../src/schema/index.js';
import {
  averageSweeps,
  boxcarFilter,
  boxcarPointsForCutoff,
  createTraceMeasurementNode,
  createTraceSet,
  decodeSamples,
  describeTraceProcessing,
  designHighpassSos,
  designLowpassSos,
  designNotchSos,
  encodeSamples,
  gaussianKernel,
  gaussianSigmaSamples,
  measureTrace,
  minMaxDecimate,
  lttbDecimate,
  processTraceSet,
  runningPercentile,
  savitzkyGolayFilter,
  sosFiltFilt,
  sosFilter,
  sosMagnitudeDb,
  evaluateTraceMeasurementNode,
} from '../src/traces/index.js';
import { evaluateWorkspace } from '../src/dag/index.js';

const FS = 20_000; // 20 kHz

function sine(freq: number, n: number, fs = FS, amp = 1): Float64Array {
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) y[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return y;
}

function rmsCentre(y: ArrayLike<number>, skip: number): number {
  let s = 0;
  let n = 0;
  for (let i = skip; i < y.length - skip; i++) {
    s += y[i]! * y[i]!;
    n++;
  }
  return Math.sqrt(s / n);
}

describe('trace sample codec', () => {
  it('round-trips Float32 samples through base64 and matches the standard encoding', () => {
    const vals = [0, 1.5, -2.25, 1e-3, 123456.75, NaN, -0];
    const enc = encodeSamples(vals);
    const f = new Float32Array(vals);
    expect(enc).toBe(Buffer.from(f.buffer).toString('base64'));
    const dec = decodeSamples(enc);
    expect(dec.length).toBe(vals.length);
    for (let i = 0; i < vals.length; i++) {
      if (Number.isNaN(vals[i]!)) expect(Number.isNaN(dec[i]!)).toBe(true);
      else expect(dec[i]).toBeCloseTo(Math.fround(vals[i]!), 10);
    }
  });

  it('handles every padding length', () => {
    for (let n = 0; n < 9; n++) {
      const arr = Array.from({ length: n }, (_, i) => i * 0.5 - 1);
      expect(Array.from(decodeSamples(encodeSamples(arr)))).toEqual(arr.map((v) => Math.fround(v)));
    }
  });
});

function demoSet(overrides: Partial<TraceSet> = {}): TraceSet {
  const n = 2000; // 100 ms at 20 kHz
  const sweeps: Float64Array[] = [];
  for (let s = 0; s < 4; s++) {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / 20; // ms
      y[i] = 5 + (t >= 20 ? -(s + 1) * 50 * Math.exp(-(t - 20) / 5) : 0);
    }
    sweeps.push(y);
  }
  return {
    ...createTraceSet({
      id: 'ts1',
      name: 'Cell 1',
      samplingInterval: 0.05,
      timeUnit: 'ms',
      channels: [{ name: 'Im', unit: 'pA', sweeps }],
      sweepValues: [-80, -60, -40, -20],
      sweepValueName: 'Step voltage',
      sweepValueUnit: 'mV',
      group: 'WT',
    }),
    ...overrides,
  };
}

describe('trace data model', () => {
  it('validates trace sets, measurement nodes and trace graphs in a workspace', () => {
    const ws: SigCurveWorkspace = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    const set = demoSet({
      processing: [
        { id: 'p1', kind: 'baseline', method: 'mean', start: 0, end: 10 },
        { id: 'p2', kind: 'lowpass', design: 'bessel', cutoffHz: 2000, poles: 4 },
        { id: 'p3', kind: 'average', error: 'sem' },
      ],
      measure: { start: 15, end: 90, baselineStart: 0, baselineEnd: 10, polarity: 'min' },
    });
    ws.traceSets = [set];
    ws.traceMeasurements = [createTraceMeasurementNode(['ts1'], 'per_sweep', 'peak', 'Peaks')];
    const parsed = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(parsed.traceSets?.[0]?.processing).toHaveLength(3);
    expect(parsed.traceSets?.[0]?.channels[0]?.data[0]).toBe(set.channels[0]!.data[0]);
    expect(parsed.traceMeasurements?.[0]?.output).toBe('per_sweep');
  });

  it('still loads workspaces saved before traces existed', () => {
    const old = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    const res = safeParseWorkspace(JSON.parse(JSON.stringify(old)));
    expect(res.success).toBe(true);
    if (res.success) expect(res.data.traceSets).toBeUndefined();
  });

  it('keeps trace graph options and generic overlays on PlotSpec', () => {
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    ws.traceSets = [demoSet()];
    ws.plots = [
      {
        id: 'p',
        name: 'Traces',
        kind: 'trace',
        sourceId: 'ts1',
        analysisIds: [],
        representation: 'points_mean_sd',
        errorBar: 'none',
        palette: 'okabe_ito',
        widthMm: 60,
        heightMm: 40,
        xAxis: { title: '', scale: 'linear' },
        yAxis: { title: '', scale: 'linear' },
        seriesStyles: [],
        brackets: [],
        legend: { visible: false, position: 'top_right' },
        annotations: [],
        referenceLines: [],
        insets: [],
        trace: { display: 'mean_and_sweeps', error: 'sem', errorOpacity: 0.3 },
        shadedRegions: [{ id: 'r', start: 20, end: 40, label: 'TTX' }],
        eventBars: [{ id: 'e', start: 20, end: 40, label: '10 µM TTX' }],
        eventTicks: [{ id: 't', value: 20 }],
      },
    ];
    const parsed = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(parsed.plots[0]?.trace?.display).toBe('mean_and_sweeps');
    expect(parsed.plots[0]?.eventBars?.[0]?.label).toBe('10 µM TTX');
    expect(parsed.plots[0]?.shadedRegions?.[0]?.end).toBe(40);
    expect(parsed.plots[0]?.eventTicks?.[0]?.value).toBe(20);
  });
});

describe('trace filters: known responses', () => {
  it.each([
    ['bessel', 4],
    ['bessel', 8],
    ['butterworth', 4],
    ['butterworth', 2],
  ] as const)('%s %i-pole low-pass is −3 dB at the cutoff (single pass and zero-phase)', (family, poles) => {
    const fc = 2000;
    const single = designLowpassSos(family, poles, fc, FS, false);
    expect(sosMagnitudeDb(single, fc, FS)).toBeCloseTo(-3.0103, 2);
    expect(sosMagnitudeDb(single, 0.001, FS)).toBeCloseTo(0, 4);
    const fb = designLowpassSos(family, poles, fc, FS, true);
    expect(sosMagnitudeDb(fb, fc, FS, true)).toBeCloseTo(-3.0103, 2);
    // stop band
    expect(sosMagnitudeDb(fb, 4 * fc, FS, true)).toBeLessThan(-20);
  });

  it('zero-phase 4-pole Bessel passes a sine at the cutoff with amplitude 1/√2 (measured)', () => {
    const fc = 1000;
    const sos = designLowpassSos('bessel', 4, fc, FS, true);
    const x = sine(fc, 20000);
    const y = sosFiltFilt(x, sos);
    const ratio = rmsCentre(y, 2000) / rmsCentre(x, 2000);
    expect(ratio).toBeGreaterThan(0.69);
    expect(ratio).toBeLessThan(0.725);
  });

  it('a noisy first or last sample does not pin the filtered trace (no edge tick)', () => {
    // Flat baseline at 0 with small noise, but the very first and last samples are outliers.
    const n = 4000;
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin(i * 1.7);
    x[0] = 25;
    x[n - 1] = -25;
    const y = sosFiltFilt(x, designLowpassSos('bessel', 4, 2000, FS, true));
    // At 2 kHz of 20 kHz one outlier sample is spread over a few samples and shrinks a lot;
    // pinned to the end sample, the output would start near 25.
    expect(Math.abs(y[0]!)).toBeLessThan(8);
    expect(Math.abs(y[n - 1]!)).toBeLessThan(8);
    expect(Math.abs(y[50]!)).toBeLessThan(1);
  });

  it('zero-phase filtering introduces no lag; causal filtering does', () => {
    const n = 4001;
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) x[i] = Math.exp(-((i - 2000) ** 2) / (2 * 30 ** 2));
    const sos = designLowpassSos('bessel', 8, 500, FS, true);
    const yz = sosFiltFilt(x, sos);
    const yc = sosFilter(x, designLowpassSos('bessel', 8, 500, FS, false));
    const argmax = (a: ArrayLike<number>) => {
      let b = 0;
      for (let i = 1; i < a.length; i++) if (a[i]! > a[b]!) b = i;
      return b;
    };
    expect(argmax(yz)).toBe(2000);
    expect(argmax(yc) - 2000).toBeGreaterThan(5);
    // symmetric output around the pulse centre
    expect(yz[1900]).toBeCloseTo(yz[2100]!, 6);
  });

  it('Butterworth high-pass removes drift and is −3 dB at the cutoff', () => {
    const fc = 5;
    const fb = designHighpassSos('butterworth', 2, fc, FS, true);
    expect(sosMagnitudeDb(fb, fc, FS, true)).toBeCloseTo(-3.0103, 2);
    expect(sosMagnitudeDb(fb, 0.05, FS, true)).toBeLessThan(-60);
    expect(sosMagnitudeDb(fb, 500, FS, true)).toBeCloseTo(0, 2);
    const x = new Float64Array(40000);
    for (let i = 0; i < x.length; i++) x[i] = 100 + 0.01 * i + Math.sin((2 * Math.PI * 200 * i) / FS);
    const y = sosFiltFilt(x, fb);
    // the drift is gone in the middle of the record
    let mean = 0;
    for (let i = 10000; i < 30000; i++) mean += y[i]!;
    expect(Math.abs(mean / 20000)).toBeLessThan(0.05);
  });

  it('notch removes 50 Hz and its harmonics deeply and leaves 70 Hz alone', () => {
    const sos = designNotchSos(50, FS, 30, 2);
    expect(sos).toHaveLength(3);
    expect(sosMagnitudeDb(sos, 50, FS, true)).toBeLessThan(-100);
    expect(sosMagnitudeDb(sos, 100, FS, true)).toBeLessThan(-100);
    expect(sosMagnitudeDb(sos, 150, FS, true)).toBeLessThan(-100);
    expect(sosMagnitudeDb(sos, 70, FS, true)).toBeGreaterThan(-1);
    const x = sine(50, 40000);
    const y = sosFiltFilt(x, sos);
    expect(rmsCentre(y, 8000) / rmsCentre(x, 8000)).toBeLessThan(0.01);
  });

  it('Gaussian, boxcar and Savitzky–Golay smoothers behave as designed', () => {
    const fc = 1000;
    const k = gaussianKernel(gaussianSigmaSamples(fc, FS));
    const half = (k.length - 1) / 2;
    let re = 0;
    for (let i = 0; i < k.length; i++) re += k[i]! * Math.cos((2 * Math.PI * fc * (i - half)) / FS);
    expect(re).toBeCloseTo(Math.SQRT1_2, 2);
    const pts = boxcarPointsForCutoff(fc, FS);
    expect(pts % 2).toBe(1);
    const y = boxcarFilter(sine(fc, 20000), pts);
    expect(rmsCentre(y, 1000) / rmsCentre(sine(fc, 20000), 1000)).toBeGreaterThan(0.6);
    expect(rmsCentre(y, 1000) / rmsCentre(sine(fc, 20000), 1000)).toBeLessThan(0.8);
    // Savitzky–Golay (order 2) reproduces a quadratic exactly, edges included.
    const q = Float64Array.from({ length: 50 }, (_, i) => 0.5 * i * i - 3 * i + 2);
    const sg = savitzkyGolayFilter(q, 11, 2);
    for (let i = 0; i < q.length; i++) expect(sg[i]).toBeCloseTo(q[i]!, 6);
  });
});

describe('peak-preserving decimation', () => {
  it('never drops a single-sample spike', () => {
    const n = 1_000_000;
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) y[i] = Math.sin(i / 5000) * 0.1;
    y[654_321] = 50;
    y[123_457] = -40;
    const d = minMaxDecimate(y, 0, n - 1, 400);
    expect(d.values.length).toBeLessThanOrEqual(2 * 400 + 2);
    expect(Math.max(...d.values)).toBe(50);
    expect(Math.min(...d.values)).toBe(-40);
    expect(Array.from(d.index)).toContain(654_321);
    // indices ascending
    for (let i = 1; i < d.index.length; i++) expect(d.index[i]!).toBeGreaterThan(d.index[i - 1]!);
    const l = lttbDecimate(y, 500);
    expect(l.values.length).toBe(500);
  });
});

describe('processing chain', () => {
  it('crops, baselines, filters and averages non-destructively', () => {
    const set = demoSet({
      processing: [
        { id: 'c', kind: 'crop', start: 5, end: 80 },
        { id: 'b', kind: 'baseline', method: 'mean', start: 5, end: 15 },
        { id: 'f', kind: 'lowpass', design: 'bessel', cutoffHz: 2000, poles: 4 },
        { id: 'a', kind: 'average', error: 'sem' },
      ],
    });
    const before = set.channels[0]!.data[0];
    const p = processTraceSet(set);
    expect(set.channels[0]!.data[0]).toBe(before);
    expect(p.t0).toBeCloseTo(5, 9);
    expect(p.sweeps).toHaveLength(4);
    expect(p.sweeps[0]!.y.length).toBe(Math.round(75 / 0.05) + 1);
    expect(Math.abs(p.sweeps[0]!.y[10]!)).toBeLessThan(1e-6); // baseline removed
    expect(p.average?.n).toBe(4);
    // mean of -50,-100,-150,-200 at the peak = -125 (filtered slightly)
    const iPeak = Math.round((20 - 5) / 0.05) + 2;
    expect(p.average!.mean[iPeak]!).toBeLessThan(-110);
    expect(p.average!.sem[iPeak]!).toBeGreaterThan(10);
    const avg = averageSweeps([[1, 2], [3, 4], [5, 6]], 'sd');
    expect(Array.from(avg.mean)).toEqual([3, 4]);
    expect(avg.sd[0]).toBeCloseTo(2, 12);
    expect(avg.ci95[0]).toBeCloseTo((2 / Math.sqrt(3)) * 4.302652729911275, 6);
  });

  it('selects sweeps and computes ΔF/F₀ with a baseline mean or a running percentile', () => {
    const f = Float64Array.from({ length: 1000 }, (_, i) => (i >= 500 && i < 600 ? 200 : 100));
    const set = createTraceSet({
      id: 'img',
      name: 'FOV 1',
      modality: 'imaging',
      samplingInterval: 0.1,
      timeUnit: 's',
      channels: [
        { name: 'F', unit: 'a.u.', sweeps: [f, f, f] },
        { name: 'Fneu', unit: 'a.u.', role: 'neuropil', sweeps: [f.map(() => 10), f.map(() => 10), f.map(() => 10)] },
      ],
      processing: [
        { id: 's', kind: 'select_sweeps', sweepIds: ['sw1', 'sw3'] },
        { id: 'n', kind: 'neuropil', factor: 0.7 },
        { id: 'd', kind: 'dff', f0: 'baseline_mean', start: 0, end: 40 },
      ],
    });
    const p = processTraceSet(set);
    expect(p.sweeps.map((s) => s.id)).toEqual(['sw1', 'sw3']);
    expect(p.channelName).toBe('ΔF/F₀');
    // F − 0.7·10 = 93 baseline; 193 during the transient → (193 − 93)/93
    expect(p.sweeps[0]!.y[550]).toBeCloseTo(100 / 93, 5);
    expect(p.sweeps[0]!.y[100]).toBeCloseTo(0, 9);
    const rp = runningPercentile(f, 301, 8);
    expect(rp[550]).toBe(100);
  });
});

describe('measurements', () => {
  it('measures peak, amplitude, timing, rise, half-width, decay τ and charge of a synthetic EPSC', () => {
    const dt = 0.02; // ms
    const n = 5000; // 100 ms
    const tau = 5;
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i * dt;
      if (t < 10) y[i] = 2;
      else if (t < 11) y[i] = 2 - 100 * (t - 10);
      else y[i] = 2 - 100 * Math.exp(-(t - 11) / tau);
    }
    const m = measureTrace({
      y,
      t0: 0,
      dt,
      settings: { baselineStart: 0, baselineEnd: 9, start: 5, end: 100, polarity: 'min', fitDecay: true },
    });
    expect(m.baseline).toBeCloseTo(2, 9);
    expect(m.peak).toBeCloseTo(-98, 6);
    expect(m.amplitude).toBeCloseTo(-100, 6);
    expect(m.peakTime).toBeCloseTo(11, 6);
    expect(m.time_to_peak).toBeCloseTo(6, 6);
    expect(m.rise_10_90).toBeCloseTo(0.8, 2);
    // half-width: 50% crossing on the rise at 10.5 ms, on the decay at 11 + τ·ln2
    expect(m.half_width).toBeCloseTo(0.5 + tau * Math.LN2, 2);
    expect(m.decay_tau).toBeCloseTo(tau, 2);
    // charge: −100·(0.5 + τ(1 − e^{−89/τ})) pA·ms
    expect(m.area).toBeCloseTo(-100 * (0.5 + tau * (1 - Math.exp(-89 / tau))), 0);
  });

  it('feeds live-linked results, XY and Column tables through the DAG', () => {
    const a = demoSet({
      measure: { start: 15, end: 90, baselineStart: 0, baselineEnd: 10, polarity: 'min', fitDecay: false },
    });
    const b: TraceSet = {
      ...demoSet({ id: 'ts2', name: 'Cell 2', group: 'KO' }),
      id: 'ts2',
      name: 'Cell 2',
      group: 'KO',
      measure: a.measure,
    };
    const c: TraceSet = { ...demoSet(), id: 'ts3', name: 'Cell 3', group: 'KO', measure: a.measure };
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    ws.traceSets = [a, b, c];
    const perSweep = createTraceMeasurementNode(['ts1'], 'per_sweep', 'peak', 'Cell 1 results');
    const iv = createTraceMeasurementNode(['ts1', 'ts2', 'ts3'], 'vs_sweep_value', 'amplitude', 'I–V');
    const pooled = createTraceMeasurementNode(['ts1', 'ts2', 'ts3'], 'per_cell', 'amplitude', 'Amplitude by group');
    ws.traceMeasurements = [perSweep, iv, pooled];
    ws.analyses = [
      {
        id: 'an1',
        name: 't test',
        sourceId: pooled.id,
        enabled: true,
        spec: { kind: 'two_sample_test', method: 'welch_t', alpha: 0.05 },
      } as never,
    ];
    const ev = evaluateWorkspace(ws, { now: '2026-01-01T00:00:00.000Z' });
    const results = ev.resolvedTables[perSweep.id];
    expect(results?.kind).toBe('multiple_variables');
    if (results?.kind === 'multiple_variables') {
      const amp = results.columns.find((c) => c.id === 'amplitude')!;
      expect((amp.values[0] as number)).toBeCloseTo(-50, 0);
      expect((amp.values[3] as number)).toBeCloseTo(-200, 0);
      expect(results.columns.find((c) => c.id === 'sweep_value')?.values).toEqual([-80, -60, -40, -20]);
      expect(results.columns.find((c) => c.id === 'area')?.units).toBe('fC');
    }
    const xy = ev.resolvedTables[iv.id];
    expect(xy?.kind).toBe('xy');
    if (xy?.kind === 'xy') {
      expect(xy.xValues).toEqual([-80, -60, -40, -20]);
      expect(xy.series.map((s) => s.name)).toEqual(['WT', 'KO']);
      expect(xy.subcolumnCount).toBe(2);
      expect(xy.xUnits).toBe('mV');
    }
    const col = ev.resolvedTables[pooled.id];
    expect(col?.kind).toBe('column');
    if (col?.kind === 'column') {
      expect(col.columns.map((cc) => cc.name)).toEqual(['WT', 'KO']);
      expect(col.columns[1]!.values).toHaveLength(2);
    }
    expect(ev.snapshot.derivedTables[pooled.id]).toBeDefined();
    expect(ev.snapshot.results.an1).toBeDefined();

    // Live link: moving the cursors updates the tables.
    const moved = {
      ...ws,
      traceSets: ws.traceSets.map((s) => (s.id === 'ts1' ? { ...s, measure: { ...s.measure!, end: 21 } } : s)),
    };
    const ev2 = evaluateWorkspace(moved, {
      previousSnapshot: ev.snapshot,
      dirtyNodeIds: ['ts1'],
      now: '2026-01-01T00:00:00.000Z',
    });
    const r2 = ev2.resolvedTables[perSweep.id];
    if (r2?.kind === 'multiple_variables') {
      const area1 = results?.kind === 'multiple_variables' ? (results.columns.find((c) => c.id === 'area')!.values[0] as number) : 0;
      const area2 = r2.columns.find((c) => c.id === 'area')!.values[0] as number;
      expect(Math.abs(area2)).toBeLessThan(Math.abs(area1));
    }
    expect(evaluateTraceMeasurementNode(pooled, moved.traceSets).kind).toBe('column');
  });
});

describe('trace Methods prose', () => {
  it('writes the processing chain as a Methods sentence', () => {
    const set = demoSet({
      sweeps: Array.from({ length: 10 }, (_, i) => ({ id: `sw${i + 1}`, label: `Sweep ${i + 1}` })),
      processing: [
        { id: 'f', kind: 'lowpass', design: 'bessel', cutoffHz: 2000, poles: 4 },
        { id: 'a', kind: 'average', error: 'sem' },
      ],
    });
    const text = describeTraceProcessing(set);
    expect(text).toContain('sampled at 20 kHz');
    expect(text).toContain(
      'Traces were low-pass filtered at 2 kHz (4-pole Bessel, zero-phase) and averaged over 10 sweeps (mean ± SEM).',
    );
    const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
    ws.traceSets = [set];
    const ev = evaluateWorkspace(ws, { now: '2026-01-01T00:00:00.000Z' });
    expect(ev.snapshot).toBeDefined();
  });
});
