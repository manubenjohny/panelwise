/**
 * Axis fixes.
 *
 * - A log axis with a minimum typed as 0 or less started at 1e-30; a maximum typed less than a
 *   decade above the minimum was raised to ten times the minimum. Now a limit a log axis cannot
 *   use is "automatic", a typed maximum above the minimum is kept, and an axis shorter than two
 *   decades numbers the steps inside it (at least two numbered ticks).
 * - A scale bar on a log axis or an axis with a break is not a calibration: the axis is drawn.
 * - A reversed axis with a break drew its line straight through the gap.
 *
 * All data here are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createAxisMapper,
  createDefaultPlotSpec,
  createEmptySceneDocument,
  DEFAULT_TYPOGRAPHY,
  graphSettings,
  renderAxesToScene,
  scaleBarBlockedBy,
  type AxisMapper,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

const numbered = (axis: AxisMapper) => axis.ticks.filter((t) => t.major && t.label !== '');
const shape = (axis: AxisMapper) => ({
  min: axis.domainMin,
  max: axis.domainMax,
  ticks: axis.ticks.map((t) => [t.value, t.label, t.major, Number(t.positionMm.toFixed(9))]),
});

describe('log axis limits that a log axis cannot use', () => {
  for (const scale of ['log10', 'log2', 'ln'] as const) {
    it(`${scale}: a minimum of 0 or less is the same axis as no minimum`, () => {
      const auto = createAxisMapper(3, 4000, 10, 70, { scale });
      for (const min of [0, -5, Number.NaN]) {
        expect(shape(createAxisMapper(3, 4000, 10, 70, { scale, min }))).toEqual(shape(auto));
      }
      expect(auto.domainMin).toBeGreaterThan(0.5);
    });

    it(`${scale}: a maximum of 0 or less, or at or below the minimum, is the same axis as no maximum`, () => {
      const auto = createAxisMapper(3, 4000, 10, 70, { scale });
      for (const max of [0, -2, auto.domainMin, auto.domainMin / 2]) {
        expect(shape(createAxisMapper(3, 4000, 10, 70, { scale, max }))).toEqual(shape(auto));
      }
      const typedMin = createAxisMapper(3, 4000, 10, 70, { scale, min: 5 });
      expect(shape(createAxisMapper(3, 4000, 10, 70, { scale, min: 5, max: 5 }))).toEqual(shape(typedMin));
      expect(shape(createAxisMapper(3, 4000, 10, 70, { scale, min: 5, max: 2 }))).toEqual(shape(typedMin));
    });
  }

  it('log10: typed limits that are usable are kept as typed (as before)', () => {
    const axis = createAxisMapper(3, 4000, 10, 70, { scale: 'log10', min: 1, max: 10000 });
    expect(axis.domainMin).toBeCloseTo(1, 12);
    expect(axis.domainMax).toBeCloseTo(10000, 8);
    expect(numbered(axis).map((t) => t.value)).toEqual([1, 10, 100, 1000, 10000]);
  });
});

describe('a log axis shorter than two decades', () => {
  it('log10 typed 2 to 8 runs from 2 to 8 and numbers at least two ticks', () => {
    const axis = createAxisMapper(1, 500, 10, 70, { scale: 'log10', min: 2, max: 8 });
    expect(axis.domainMin).toBeCloseTo(2, 12);
    expect(axis.domainMax).toBeCloseTo(8, 12); // was raised to 20
    expect(axis.toMm(2)).toBeCloseTo(10, 9);
    expect(axis.toMm(8)).toBeCloseTo(70, 9);
    const labels = numbered(axis);
    expect(labels.length).toBeGreaterThanOrEqual(2);
    expect(labels.map((t) => t.label)).toEqual(['2', '5']);
    for (const t of axis.ticks) {
      expect(t.positionMm).toBeGreaterThanOrEqual(10 - 1e-9);
      expect(t.positionMm).toBeLessThanOrEqual(70 + 1e-9);
    }
    // The other whole steps are minor ticks.
    expect(axis.ticks.filter((t) => !t.major).map((t) => t.value)).toEqual([3, 4, 6, 7, 8]);
  });

  it('a typed maximum is kept when no minimum is typed', () => {
    // Data from 12: the automatic minimum is 10. A maximum of 50 used to become 120.
    const axis = createAxisMapper(12, 500, 10, 70, { scale: 'log10', max: 50 });
    expect(axis.domainMin).toBeCloseTo(10, 12);
    expect(axis.domainMax).toBeCloseTo(50, 10);
    expect(numbered(axis).map((t) => t.label)).toEqual(['10', '20', '50']);
  });

  it('every short range has at least two numbered ticks inside the axis', () => {
    const ranges: Array<[number, number]> = [[0.5, 5], [2, 80], [2.2, 4.5], [3.2, 3.8], [3.21, 3.215], [0.03, 0.07], [150, 900]];
    for (const scale of ['log10', 'log2', 'ln'] as const) {
      for (const [min, max] of ranges) {
        const axis = createAxisMapper(1, 10, 0, 50, { scale, min, max });
        expect(axis.domainMin).toBeCloseTo(min, 9);
        expect(axis.domainMax).toBeCloseTo(max, 9);
        const labels = numbered(axis);
        expect(labels.length, `${scale} ${min}–${max}`).toBeGreaterThanOrEqual(2);
        expect(new Set(labels.map((t) => t.label)).size).toBe(labels.length);
        for (const t of labels) {
          expect(t.positionMm).toBeGreaterThanOrEqual(-1e-6);
          expect(t.positionMm).toBeLessThanOrEqual(50 + 1e-6);
        }
      }
    }
  });

  it('axes of two decades or more are numbered at the decades, as before', () => {
    expect(numbered(createAxisMapper(1, 10, 0, 50, { scale: 'log10', min: 0.5, max: 50 })).map((t) => t.label)).toEqual(['1', '10']);
    expect(numbered(createAxisMapper(3, 4000, 0, 50, { scale: 'log10' })).map((t) => t.label)).toEqual(['1', '10', '100', '1000', '10⁴']);
    expect(numbered(createAxisMapper(3, 40, 0, 50, { scale: 'log2' })).map((t) => t.value)).toEqual([2, 4, 8, 16, 32, 64]);
  });
});

function axesNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === 'axes') l.nodes.forEach(walk);
  return out;
}

const growth: XYTable = {
  id: 't-growth',
  name: 'Growth',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [1, 2, 3, 4, 5],
  series: [{ id: 'cells', name: 'Cells', subcolumns: [[3, 20, 150, 900, 4000]] }],
};
const growthSpec = (y: Partial<PlotSpec['yAxis']>, x: Partial<PlotSpec['xAxis']> = {}): PlotSpec => {
  const base = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: growth.id });
  return { ...base, xAxis: { ...base.xAxis, ...x }, yAxis: { ...base.yAxis, title: 'Cells', ...y } };
};
const yTickLabels = (doc: SceneDocument) => {
  const box = doc.metadata!.plotBoxMm!;
  return axesNodes(doc).filter((n) => n.kind === 'text' && n.textAnchor === 'end' && n.x < box.x && n.rotateDeg === undefined);
};
const scaleBars = (doc: SceneDocument) => axesNodes(doc).filter((n) => n.dataAttr?.role === 'scale-bar');

describe('scale bar on an axis where it would not be to scale', () => {
  it('a linear axis set to "scale bar" draws the bar and no axis (as before)', () => {
    const doc = buildPlotScene(growthSpec({ style: 'scale_bar' }), growth);
    expect(scaleBars(doc).map((n) => n.dataAttr?.axis)).toEqual(['y']);
    expect(axesNodes(doc).some((n) => n.id === 'axis-y')).toBe(false);
    expect(yTickLabels(doc)).toHaveLength(0);
  });

  it('a log Y axis set to "scale bar" draws the axis with its ticks and no scale bar', () => {
    const bar = buildPlotScene(growthSpec({ style: 'scale_bar', scale: 'log10' }), growth);
    expect(scaleBars(bar)).toHaveLength(0);
    expect(axesNodes(bar).some((n) => n.id === 'axis-y')).toBe(true);
    expect(yTickLabels(bar).length).toBeGreaterThanOrEqual(2);
    // It is the same drawing as the log axis itself.
    const plain = buildPlotScene(growthSpec({ scale: 'log10' }), growth);
    expect(JSON.stringify(bar.layers)).toBe(JSON.stringify(plain.layers));
    expect(bar.metadata!.plotBoxMm).toEqual(plain.metadata!.plotBoxMm);
  });

  it('an axis with a break set to "scale bar" draws the broken axis', () => {
    const brk = { start: 200, end: 800 };
    const bar = buildPlotScene(growthSpec({ style: 'scale_bar', axisBreak: brk }), growth);
    expect(scaleBars(bar)).toHaveLength(0);
    expect(axesNodes(bar).some((n) => n.id === 'axis-y-lower')).toBe(true);
    const plain = buildPlotScene(growthSpec({ axisBreak: brk }), growth);
    expect(JSON.stringify(bar.layers)).toBe(JSON.stringify(plain.layers));
  });

  it('the other axis keeps its own scale bar', () => {
    const doc = buildPlotScene(growthSpec({ style: 'scale_bar', scale: 'log10' }, { style: 'scale_bar' }), growth);
    expect(scaleBars(doc).map((n) => n.dataAttr?.axis)).toEqual(['x']);
    expect(axesNodes(doc).some((n) => n.id === 'axis-y')).toBe(true);
    expect(axesNodes(doc).some((n) => n.id === 'axis-x')).toBe(false);
  });

  it('the drawing itself falls back when it is handed such an axis', () => {
    const doc = createEmptySceneDocument(80, 60);
    const box = { x: 15, y: 5, width: 60, height: 45 };
    const xAxis = createAxisMapper(0, 10, box.x, box.x + box.width, {});
    const yAxis = createAxisMapper(1, 1000, box.y + box.height, box.y, { scale: 'log10' });
    renderAxesToScene(doc, box, xAxis, yAxis, {}, { scale: 'log10', style: 'scale_bar' }, DEFAULT_TYPOGRAPHY);
    expect(scaleBars(doc)).toHaveLength(0);
    expect(axesNodes(doc).some((n) => n.id === 'axis-y')).toBe(true);
  });

  it('the settings panel is told why: log scale, break, or nothing in the way', () => {
    expect(scaleBarBlockedBy({ scale: 'linear' })).toBeNull();
    expect(scaleBarBlockedBy({ scale: 'log10' })).toBe('log');
    expect(scaleBarBlockedBy({ scale: 'ln' })).toBe('log');
    expect(scaleBarBlockedBy({ scale: 'linear', axisBreak: { start: 2, end: 5 } })).toBe('break');
    expect(scaleBarBlockedBy(undefined)).toBeNull();
    // A category axis has neither a scale nor a break, whatever an older graph left in its settings.
    const column = graphSettings({ kind: 'column', representation: 'points_mean_sd' }, undefined);
    expect(scaleBarBlockedBy({ scale: 'log10' }, column.xAxis)).toBeNull();
    expect(scaleBarBlockedBy({ scale: 'log10' }, column.yAxis)).toBe('log');
  });
});

describe('reversed axis with a break', () => {
  const spine = (doc: SceneDocument, id: string) => {
    const n = axesNodes(doc).find((node) => node.id === id);
    if (!n || n.kind !== 'line') throw new Error(`no ${id}`);
    return n;
  };
  const brk = { start: 20, end: 60 };
  const box = { x: 15, y: 5, width: 60, height: 45 };
  const draw = (reverseX: boolean, reverseY: boolean) => {
    const doc = createEmptySceneDocument(80, 60);
    const xSpec = { axisBreak: brk, reverse: reverseX };
    const ySpec = { axisBreak: brk, reverse: reverseY };
    const xAxis = createAxisMapper(0, 100, box.x, box.x + box.width, xSpec);
    const yAxis = createAxisMapper(0, 100, box.y + box.height, box.y, ySpec);
    renderAxesToScene(doc, box, xAxis, yAxis, xSpec, ySpec, DEFAULT_TYPOGRAPHY);
    return { doc, xAxis, yAxis };
  };
  /** True when the gap [a, b] (mm, either order) lies outside the segment from p to q. */
  const clearOf = (p: number, q: number, a: number, b: number) =>
    Math.max(Math.min(p, q), Math.min(a, b)) >= Math.min(Math.max(p, q), Math.max(a, b)) - 1e-9;

  it('Y: no spine segment covers the gap, and each segment holds its own values', () => {
    for (const reverse of [false, true]) {
      const { doc, yAxis } = draw(false, reverse);
      const [gapA, gapB] = yAxis.breakSlashMm!;
      const lower = spine(doc, 'axis-y-lower');
      const upper = spine(doc, 'axis-y-upper');
      expect(clearOf(lower.y1, lower.y2, gapA, gapB), `lower, reverse ${reverse}`).toBe(true);
      expect(clearOf(upper.y1, upper.y2, gapA, gapB), `upper, reverse ${reverse}`).toBe(true);
      // The lower segment runs from the axis minimum to the start of the break.
      expect([lower.y1, lower.y2].sort()).toEqual([yAxis.toMm(0), yAxis.toMm(brk.start)].sort());
      expect([upper.y1, upper.y2].sort()).toEqual([yAxis.toMm(brk.end), yAxis.toMm(100)].sort());
    }
  });

  it('X: no spine segment covers the gap, and each segment holds its own values', () => {
    for (const reverse of [false, true]) {
      const { doc, xAxis } = draw(reverse, false);
      const [gapA, gapB] = xAxis.breakSlashMm!;
      const lower = spine(doc, 'axis-x-lower');
      const upper = spine(doc, 'axis-x-upper');
      expect(clearOf(lower.x1, lower.x2, gapA, gapB), `lower, reverse ${reverse}`).toBe(true);
      expect(clearOf(upper.x1, upper.x2, gapA, gapB), `upper, reverse ${reverse}`).toBe(true);
      expect([lower.x1, lower.x2].sort()).toEqual([xAxis.toMm(0), xAxis.toMm(brk.start)].sort());
      expect([upper.x1, upper.x2].sort()).toEqual([xAxis.toMm(brk.end), xAxis.toMm(100)].sort());
    }
  });

  it('an axis that is not reversed is drawn as before', () => {
    const { doc, yAxis, xAxis } = draw(false, false);
    const yLower = spine(doc, 'axis-y-lower');
    expect([yLower.y1, yLower.y2]).toEqual([box.y + box.height, yAxis.breakSlashMm![0]]);
    const yUpper = spine(doc, 'axis-y-upper');
    expect([yUpper.y1, yUpper.y2]).toEqual([yAxis.breakSlashMm![1], box.y]);
    const xLower = spine(doc, 'axis-x-lower');
    expect([xLower.x1, xLower.x2]).toEqual([box.x, xAxis.breakSlashMm![0]]);
    const xUpper = spine(doc, 'axis-x-upper');
    expect([xUpper.x1, xUpper.x2]).toEqual([xAxis.breakSlashMm![1], box.x + box.width]);
  });
});
