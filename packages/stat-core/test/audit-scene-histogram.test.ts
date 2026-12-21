/**
 * Audit: histogram bins. Panelwise has no Frequency-distribution analysis yet (the analysis
 * catalogue lists it as NOT_YET), so the only histogram in the app is the flow-cytometry
 * histogram (scene/cytometry-plot.ts: histogramCounts + histogramNode).
 *
 * References: numpy 2.5 `np.histogram(values, bins, range)` (left-closed bins, last bin closed).
 */
import { describe, expect, it } from 'vitest';
import {
  buildCytometryPlotScene,
  createCytometrySet,
  cytometryPlotGeometry,
  createDefaultPlotSpec,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}

function setOf(values: number[]) {
  return createCytometrySet({
    id: 'cy',
    name: 'Sample',
    fileName: 's.fcs',
    channels: [{ name: 'FSC-A' }],
    columns: [Float32Array.from(values)],
  });
}

function spec(min: number, max: number, bins: number, histogramY?: 'count' | 'percent_max'): Partial<PlotSpec> {
  return {
    ...createDefaultPlotSpec({ id: 'p', name: 'H', kind: 'cytometry', sourceId: 'cy' }),
    cytometry: {
      mode: 'histogram',
      x: { channel: 'FSC-A', scale: 'linear', min, max },
      bins,
      ...(histogramY ? { histogramY } : {}),
    },
  } as Partial<PlotSpec>;
}

describe('cytometry histogram bins vs numpy.histogram', () => {
  it('counts per bin, values on interior edges go right, the last bin is closed', () => {
    // np.histogram([0,5,10,10,15,50,99.5,100], bins=10, range=(0,100))
    //   → [2, 3, 0, 0, 0, 1, 0, 0, 0, 2]
    const set = setOf([0, 5, 10, 10, 15, 50, 99.5, 100]);
    const g = cytometryPlotGeometry({ set, spec: spec(0, 100, 10) });
    expect(g.histogram!.bins).toEqual([2, 3, 0, 0, 0, 1, 0, 0, 0, 2]);
  });

  it('a value exactly on a bin edge goes into the bin to its right, as in numpy (floating point)', () => {
    // np.histogram([30.0], bins=50, range=(1, 51)) puts 30 in bin 29 = [30, 31).
    // Panelwise: floor(((30 − 1) / 50) · 50) = floor(28.999999999999996) = 28 = [29, 30).
    // Integer-valued channels (FCS channel numbers) with a unit bin width hit this.
    const set = setOf([30]);
    const g = cytometryPlotGeometry({ set, spec: spec(1, 51, 50) });
    expect(g.histogram!.bins.indexOf(1)).toBe(29);
  });

  it('the drawn outline is not smoothed: the plotted height is the count on the y axis', () => {
    // 100 events at 55 with range 0–100 and 10 bins: bin 5 holds 100 events (np.histogram).
    // The y axis is titled "Count" with ticks up to ≥ 100, but histogramNode draws
    // (c[i−1] + 2·c[i] + c[i+1]) / 4 = (0 + 200 + 0) / 4 = 50 at bin 5.
    const set = setOf(new Array(100).fill(55));
    const doc = buildCytometryPlotScene({ set, spec: spec(0, 100, 10) });
    const g = cytometryPlotGeometry({ set, spec: spec(0, 100, 10) });
    expect(g.histogram!.bins[5]).toBe(100);
    const poly = allNodes(doc).find((n) => n.dataAttr?.role === 'cytometry-histogram');
    if (!poly || poly.kind !== 'polygon') throw new Error('no histogram polygon');
    const box = g.box;
    const base = box.y + box.height;
    // points: [box.x, base], then one vertex per bin centre, then [box.x + width, base]
    const drawnCounts = poly.points.slice(1, -1).map(([, y]) => ((base - y) / box.height) * g.histogram!.yMax);
    expect(drawnCounts[5]).toBeCloseTo(100, 6);
  });

  it('a "% of max" histogram peaks at 100% for a one-bin spike', () => {
    const set = setOf(new Array(100).fill(55));
    const sp = spec(0, 100, 10, 'percent_max');
    const doc = buildCytometryPlotScene({ set, spec: sp });
    const g = cytometryPlotGeometry({ set, spec: sp });
    const poly = allNodes(doc).find((n) => n.dataAttr?.role === 'cytometry-histogram');
    if (!poly || poly.kind !== 'polygon') throw new Error('no histogram polygon');
    const base = g.box.y + g.box.height;
    const peak = Math.max(...poly.points.slice(1, -1).map(([, y]) => ((base - y) / g.box.height) * g.histogram!.yMax));
    expect(peak).toBeCloseTo(100, 6);
  });
});
