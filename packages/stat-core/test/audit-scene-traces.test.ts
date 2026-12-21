/**
 * Audit: trace mean ± SD / SEM / 95% CI across sweeps (traces/processing.ts averageSweeps) and the
 * band drawn by scene/trace-plot.ts.
 *
 * Reference (NumPy 2.5 / SciPy 1.18):
 *   M = np.array([[1,2,3,4,5,6],[2,4,1,8,3,7],[0,3,5,2,9,4]], float)
 *   M.mean(0)          → [1, 3, 3, 4.666666666666667, 5.666666666666667, 5.666666666666667]
 *   M.std(0, ddof=1)   → [1, 1, 2, 3.055050463303893, 3.055050463303893, 1.5275252316519465]
 *   sem = sd/sqrt(3)   → [0.5773502691896258, 0.5773502691896258, 1.1547005383792517,
 *                         1.7638342073763937, 1.7638342073763937, 0.8819171036881969]
 *   stats.t.ppf(0.975, 2) = 4.302652729749462
 *   ci = t·sem         → [2.4841377117503303, 2.4841377117503303, 4.9682754235006605,
 *                         7.589166067193519, 7.589166067193519, 3.7945830335967594]
 */
import { describe, expect, it } from 'vitest';
import { averageSweeps, createTracePlotSpec, createTraceSet, processTraceSet } from '../src/traces/index.js';
import { buildTracePlotScene, type SceneDocument, type SceneNode } from '../src/scene/index.js';
import type { PlotSpec, TraceErrorKind, TraceProcessingStep } from '../src/schema/types.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}

const SWEEPS = [
  [1, 2, 3, 4, 5, 6],
  [2, 4, 1, 8, 3, 7],
  [0, 3, 5, 2, 9, 4],
];
const MEAN = [1, 3, 3, 4.666666666666667, 5.666666666666667, 5.666666666666667];
const SD = [1, 1, 2, 3.055050463303893, 3.055050463303893, 1.5275252316519465];
const SEM = [0.5773502691896258, 0.5773502691896258, 1.1547005383792517, 1.7638342073763937, 1.7638342073763937, 0.8819171036881969];
const CI = [2.4841377117503303, 2.4841377117503303, 4.9682754235006605, 7.589166067193519, 7.589166067193519, 3.7945830335967594];

function setWith(sweeps: number[][], processing: TraceProcessingStep[]) {
  return createTraceSet({
    id: 'ts',
    name: 'Evoked',
    samplingInterval: 1,
    timeUnit: 'ms',
    channels: [{ name: 'Im', unit: 'pA', sweeps: sweeps.map((s) => Float32Array.from(s)) }],
    processing,
  });
}

/** y data value of a drawn mm position, through the trace plot's linear y mapping. */
function yValue(doc: SceneDocument, yMm: number): number {
  const box = doc.metadata.plotBoxMm as { y: number; height: number };
  const dom = doc.metadata.yDomain as { min: number; max: number };
  return dom.min + ((box.y + box.height - yMm) / box.height) * (dom.max - dom.min);
}

/** Recovered band edges per drawn x (upper = mean + err, lower = mean − err). */
function bandEdges(doc: SceneDocument): Array<{ up: number; dn: number }> {
  const band = allNodes(doc).find((n) => n.dataAttr?.role === 'trace-error-band');
  if (!band || band.kind !== 'polygon') throw new Error('no band');
  const byX = new Map<number, number[]>();
  for (const [x, y] of band.points) {
    const k = Math.round(x * 100);
    byX.set(k, [...(byX.get(k) ?? []), y]);
  }
  return [...byX.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, ys]) => ({ up: yValue(doc, Math.min(...ys)), dn: yValue(doc, Math.max(...ys)) }));
}

describe('averageSweeps: SD (n − 1), SEM, 95% CI with t(n − 1)', () => {
  it('matches numpy / scipy sample by sample', () => {
    const avg = averageSweeps(SWEEPS, 'sd');
    for (let i = 0; i < 6; i++) {
      expect(avg.mean[i]).toBeCloseTo(MEAN[i]!, 12);
      expect(avg.sd[i]).toBeCloseTo(SD[i]!, 12);
      expect(avg.sem[i]).toBeCloseTo(SEM[i]!, 12);
      expect(avg.ci95[i]).toBeCloseTo(CI[i]!, 9);
    }
  });

  it('a missing (NaN) sample uses the sweeps that have one (n = 2 → t(1) = 12.7062)', () => {
    // np.std([1, 2], ddof=1) = 0.7071067811865476; sem = 0.5; stats.t.ppf(0.975, 1) = 12.706204736174698
    const avg = averageSweeps([[1], [2], [Number.NaN]], 'ci95');
    expect(avg.mean[0]).toBeCloseTo(1.5, 12);
    expect(avg.sd[0]).toBeCloseTo(0.7071067811865476, 12);
    expect(avg.ci95[0]).toBeCloseTo(0.5 * 12.706204736174698, 8);
  });
});

describe('trace graph: the drawn band is mean ± the chosen error', () => {
  for (const [kind, ref] of [
    ['sd', SD],
    ['sem', SEM],
    ['ci95', CI],
  ] as Array<[TraceErrorKind, number[]]>) {
    it(`band edges invert to mean ± ${kind}`, () => {
      const set = setWith(SWEEPS, [{ id: 'avg', kind: 'average', error: kind }]);
      const base = createTracePlotSpec(set);
      const spec: PlotSpec = { ...base, trace: { ...base.trace!, display: 'mean', error: kind } };
      const doc = buildTracePlotScene({ set, spec });
      const edges = bandEdges(doc);
      expect(edges).toHaveLength(6);
      edges.forEach((e, i) => {
        expect(e.up).toBeCloseTo(MEAN[i]! + ref[i]!, 2);
        expect(e.dn).toBeCloseTo(MEAN[i]! - ref[i]!, 2);
      });
    });
  }
});

describe('display decimation and averaging', () => {
  // Three sweeps with a 9 pA event at samples 1, 3 and 5 (latency jitter), zero elsewhere.
  // np.zeros((3,16)); S[k, 1+2k] = 9 → S.mean(0).max() = 3.0, S.std(0, ddof=1).max() = 5.196152422706632
  const spikes = [0, 1, 2].map((k) => Array.from({ length: 16 }, (_, i) => (i === 1 + 2 * k ? 9 : 0)));
  const chain: TraceProcessingStep[] = [
    { id: 'dec', kind: 'decimate', factor: 8, method: 'minmax' },
    { id: 'avg', kind: 'average', error: 'sd' },
  ];

  it('measurements (full resolution) see a mean peak of 3 pA', () => {
    const full = processTraceSet(setWith(spikes, chain));
    expect(Math.max(...full.average!.mean)).toBeCloseTo(3, 12);
    expect(Math.max(...full.average!.sd)).toBeCloseTo(5.196152422706632, 12);
  });

  it('a min/max "display-only" decimate step is applied to each sweep BEFORE averaging — the drawn mean peaks at 9 pA, not 3', () => {
    // processing.ts processTraceSet(forDisplay) decimates every sweep, then averageSweeps averages the
    // interleaved per-sweep min/max samples index by index (mean of maxima ≠ maximum of the mean).
    const set = setWith(spikes, chain);
    const disp = processTraceSet(set, { forDisplay: true });
    const base = createTracePlotSpec(set);
    const doc = buildTracePlotScene({ set, spec: { ...base, trace: { ...base.trace!, display: 'mean', error: 'sd' } } });
    const mean = allNodes(doc).find((n) => n.dataAttr?.role === 'trace-mean');
    if (!mean || mean.kind !== 'path') throw new Error('no mean path');
    const ys = mean.commands.filter((c): c is Extract<typeof c, { y: number }> => 'y' in c).map((c) => yValue(doc, c.y));
    expect(Math.max(...disp.average!.mean)).toBeCloseTo(3, 6);
    expect(Math.max(...ys)).toBeCloseTo(3, 1);
  });

  it('the same step inflates the noise of the averaged trace (50 noisy sweeps: drawn mean range 1.04 vs true 0.73)', () => {
    // Deterministic Gaussian noise (σ = 1), 50 sweeps × 800 samples. Min/max decimation of the TRUE
    // mean keeps its range exactly; averaging per-sweep min/max pairs (whose order differs from sweep
    // to sweep) mixes sweep extremes into the mean, so its excursions are ~1.4× too large.
    let s = 12345;
    const rnd = () => ((s = (1103515245 * s + 12345) % 2147483648) + 0.5) / 2147483648;
    const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const noisy = Array.from({ length: 50 }, () => Array.from({ length: 800 }, gauss));
    const set = setWith(noisy, chain);
    const full = processTraceSet(set).average!.mean;
    const disp = processTraceSet(set, { forDisplay: true }).average!.mean;
    const range = (a: ArrayLike<number>) => Math.max(...Array.from(a)) - Math.min(...Array.from(a));
    expect(range(disp)).toBeLessThanOrEqual(range(full) * 1.0001);
  });
});
