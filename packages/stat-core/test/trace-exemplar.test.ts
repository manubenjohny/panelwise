import { describe, expect, it } from 'vitest';
import { createTracePlotSpec, createTraceSet, drawnTraceSweeps, EXEMPLAR_NOTE, rankExemplarSweeps, traceExemplarRanking } from '../src/traces/index.js';
import { buildTracePlotScene, type SceneDocument, type SceneNode } from '../src/scene/index.js';
import { parseWorkspace, createEmptyWorkspace } from '../src/schema/index.js';

function byRole(doc: SceneDocument, role: string): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    if ('dataAttr' in n && n.dataAttr?.role === role) out.push(n);
    if (n.kind === 'group') n.children.forEach(visit);
  };
  doc.layers.forEach((l) => l.nodes.forEach(visit));
  return out;
}

/** Five sweeps: a shared waveform plus a different offset each; sweep 3 has the mean offset. */
function family() {
  const offsets = [-2, -1, 0, 1, 2.5];
  const n = 200;
  const sweeps = offsets.map((o) => Float32Array.from({ length: n }, (_, i) => Math.sin(i / 10) * 5 + o));
  return createTraceSet({ id: 'fam', name: 'Family', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'Vm', unit: 'mV', sweeps }] });
}

describe('exemplar sweeps', () => {
  it('ranks sweeps by RMS difference from the mean, closest first', () => {
    const r = traceExemplarRanking(family());
    // Mean offset 0.1: distances 2.1, 1.1, 0.1, 0.9, 2.4.
    expect(r.ranked.map((x) => x.label)).toEqual(['Sweep 3', 'Sweep 4', 'Sweep 2', 'Sweep 1', 'Sweep 5']);
    expect(r.ranked[0]!.rms).toBeCloseTo(0.1, 5);
    expect(r.ranked[1]!.rms).toBeCloseTo(0.9, 5);
    expect(r.ranked[4]!.rms).toBeCloseTo(2.4, 5);
    expect(r.unit).toBe('mV');
    expect(r.sweepCount).toBe(5);
    expect(r.ranked[0]!.n).toBe(200);
    expect(EXEMPLAR_NOTE).toMatch(/root-mean-square difference from the mean/);
  });

  it('compares only over the time window shown', () => {
    // Sweep 2 differs only late in the recording.
    const n = 100;
    const a = Float32Array.from({ length: n }, () => 0);
    const b = Float32Array.from({ length: n }, (_, i) => (i >= 80 ? 10 : 0.3));
    const c = Float32Array.from({ length: n }, () => 1);
    const set = createTraceSet({ name: 'W', samplingInterval: 1, timeUnit: 'ms', channels: [{ name: 'I', unit: 'pA', sweeps: [a, b, c] }] });
    const whole = traceExemplarRanking(set);
    expect(whole.ranked[0]!.label).not.toBe('Sweep 2');
    const early = traceExemplarRanking(set, { start: 0, end: 50 });
    expect(early.ranked[0]!.label).toBe('Sweep 2');
    expect(early.ranked[0]!.n).toBe(51);
    expect(early.start).toBe(0);
    expect(early.end).toBe(50);
  });

  it('puts sweeps with nothing to compare last, and works on processed values', () => {
    const r = rankExemplarSweeps({
      t0: 0,
      dt: 1,
      unit: 'mV',
      sweeps: [
        { id: 'a', label: 'A', y: Float64Array.from([1, 1, 1]) },
        { id: 'b', label: 'B', y: Float64Array.from([NaN, NaN, NaN]) },
        { id: 'c', label: 'C', y: Float64Array.from([3, 3, 3]) },
      ],
    } as never);
    expect(r.ranked.map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(Number.isNaN(r.ranked[2]!.rms)).toBe(true);
    expect(r.ranked[0]!.rms).toBeCloseTo(1, 9);
  });

  it('shows only the chosen sweep on the graph, without changing the recording', () => {
    const set = family();
    const spec = createTracePlotSpec(set);
    const all = buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display: 'overlay' } } });
    expect(byRole(all, 'trace-sweep')).toHaveLength(5);
    const one = buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display: 'overlay', sweepIds: ['sw3'] } } });
    expect(byRole(one, 'trace-sweep')).toHaveLength(1);
    // Unknown ids fall back to every sweep.
    expect(drawnTraceSweeps([{ id: 'x' }, { id: 'y' }], ['z'])).toHaveLength(2);
    expect(drawnTraceSweeps([{ id: 'x' }, { id: 'y' }], ['y'])).toEqual([{ id: 'y' }]);
    expect(set.processing).toEqual([]);
    // A recording averaged in its processing shows the chosen sweep instead of its mean.
    const averaged = { ...set, processing: [{ id: 'avg', kind: 'average' as const, error: 'sem' as const }] };
    const meanOnly = buildTracePlotScene({ set: averaged, spec: { ...spec, trace: { ...spec.trace!, display: 'overlay' } } });
    expect(byRole(meanOnly, 'trace-mean')).toHaveLength(1);
    expect(byRole(meanOnly, 'trace-sweep')).toHaveLength(0);
    const example = buildTracePlotScene({ set: averaged, spec: { ...spec, trace: { ...spec.trace!, display: 'overlay', sweepIds: ['sw3'] } } });
    expect(byRole(example, 'trace-mean')).toHaveLength(0);
    expect(byRole(example, 'trace-sweep')).toHaveLength(1);
  });

  it('draws a chosen sweep on its own in the mean modes, without the mean or band of the rest', () => {
    const set = family();
    const spec = createTracePlotSpec(set);
    for (const display of ['mean_and_sweeps', 'mean'] as const) {
      const all = buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display, error: 'sem' } } });
      expect(byRole(all, 'trace-mean')).toHaveLength(1);
      expect(byRole(all, 'trace-error-band').length).toBeGreaterThan(0);
      const one = buildTracePlotScene({ set, spec: { ...spec, trace: { ...spec.trace!, display, error: 'sem', sweepIds: ['sw3'] } } });
      expect(byRole(one, 'trace-mean')).toHaveLength(0);
      expect(byRole(one, 'trace-error-band')).toHaveLength(0);
      expect(byRole(one, 'trace-sweep')).toHaveLength(1);
    }
  });

  it('keeps the shown sweep with the saved graph', () => {
    const set = family();
    const spec = createTracePlotSpec(set);
    const ws = { ...createEmptyWorkspace(), traceSets: [set], plots: [{ ...spec, trace: { ...spec.trace!, sweepIds: ['sw3'] } }] };
    const parsed = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(parsed.plots.find((p) => p.id === spec.id)?.trace?.sweepIds).toEqual(['sw3']);
  });
});
