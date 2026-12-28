/**
 * Data-point markers are never clipped. A marker is drawn whole when its centre lies inside the
 * plot frame (the axis range) and left out, with its own error bar, when it lies outside. Lines,
 * curves and bands keep their clip to the plot area.
 *
 * Before: every XY marker carried the plot clip, whose left edge was the Y axis itself, so a point
 * at the X minimum (X = 0) lost its left half; column and grouped graphs with a typed Y range drew
 * points above the frame; ROC and Q-Q graphs had neither a clip nor a filter.
 *
 * All data here are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  buildColumnPlotScene,
  buildGroupedPlotScene,
  buildPcaBiplotScene,
  buildQqPlotScene,
  buildRocPlotScene,
  buildSurvivalPlotScene,
  buildXyPlotScene,
  createDefaultPlotSpec,
  isInsidePlotBox,
  renderSceneToSvg,
  type AssumptionsAnalysisResult,
  type ColumnTable,
  type GroupedTable,
  type NonlinearRegressionResult,
  type PcaAnalysisResult,
  type PlotSpec,
  type RocAnalysisResult,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

function nodesIn(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}
const byRole = (doc: SceneDocument, layerId: string, role: string) =>
  nodesIn(doc, layerId).filter((n) => n.dataAttr?.role === role);
const frame = (doc: SceneDocument) => doc.metadata!.plotBoxMm!;

/** Centre of a marker node (circle, square or a symbol drawn as a path / polygon / group). */
function centre(n: SceneNode): { x: number; y: number } {
  if (n.kind === 'circle') return { x: n.cx, y: n.cy };
  if (n.kind === 'rect') return { x: n.x + n.width / 2, y: n.y + n.height / 2 };
  if (n.kind === 'line') return { x: (n.x1 + n.x2) / 2, y: (n.y1 + n.y2) / 2 };
  const pts: Array<readonly [number, number]> =
    n.kind === 'polygon' || n.kind === 'polyline'
      ? [...n.points]
      : n.kind === 'path'
        ? n.commands.flatMap((c) => ('x' in c ? [[c.x, c.y] as const] : []))
        : n.kind === 'group'
          ? n.children.map((c) => {
              const p = centre(c);
              return [p.x + (n.translateX ?? 0), p.y + (n.translateY ?? 0)] as const;
            })
          : [];
  if (pts.length === 0) throw new Error(`no centre for a ${n.kind} node`);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

function expectNoClippedMarkers(doc: SceneDocument): void {
  for (const n of nodesIn(doc, 'data-points')) expect('clipId' in n ? n.clipId : undefined).toBeUndefined();
}

const dose: XYTable = {
  id: 't-dose',
  name: 'Dose series',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [0, 1, 2, 4, 8],
  series: [{ id: 'resp', name: 'Response', subcolumns: [[2, 4, 5, 7, 9]] }],
};
const xySpec = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: dose.id }),
  ...patch,
});
const axis = (patch: Partial<PlotSpec['xAxis']>): PlotSpec['xAxis'] => ({ title: '', scale: 'linear', showGrid: false, ...patch });

describe('XY graph: a point at the axis minimum is drawn whole', () => {
  it('the first point (X = 0 = axis minimum) is in the scene, on the Y axis, with no clip', () => {
    const doc = buildXyPlotScene({ table: dose, spec: xySpec() });
    expect(doc.metadata!.xDomain!.min).toBe(0);
    const points = byRole(doc, 'data-points', 'data-point');
    expect(points).toHaveLength(5);
    const first = points[0]!;
    expect(centre(first).x).toBeCloseTo(frame(doc).x, 6);
    expect('clipId' in first ? first.clipId : undefined).toBeUndefined();
    expectNoClippedMarkers(doc);
    // The drawn SVG has no clipped marker either.
    expect(renderSceneToSvg(doc)).not.toMatch(/<circle[^>]*clip-path/);
  });

  it('a typed minimum equal to a point keeps that point, whole', () => {
    const doc = buildXyPlotScene({ table: dose, spec: xySpec({ xAxis: axis({ min: 1, max: 8 }) }) });
    const points = byRole(doc, 'data-points', 'data-point');
    expect(points).toHaveLength(4); // X = 0 is outside
    expect(centre(points[0]!).x).toBeCloseTo(frame(doc).x, 6);
    expect(centre(points[3]!).x).toBeCloseTo(frame(doc).x + frame(doc).width, 6);
    expectNoClippedMarkers(doc);
  });

  it('a point outside a typed X or Y range is not in the scene', () => {
    const xCut = buildXyPlotScene({ table: dose, spec: xySpec({ xAxis: axis({ min: 0.5, max: 5 }) }) });
    expect(byRole(xCut, 'data-points', 'data-point')).toHaveLength(3); // X = 1, 2, 4
    const yCut = buildXyPlotScene({ table: dose, spec: xySpec({ yAxis: axis({ min: 0, max: 6 }) }) });
    expect(byRole(yCut, 'data-points', 'data-point')).toHaveLength(3); // Y = 2, 4, 5
    for (const doc of [xCut, yCut]) {
      for (const n of byRole(doc, 'data-points', 'data-point')) {
        const c = centre(n);
        expect(isInsidePlotBox(frame(doc), c.x, c.y)).toBe(true);
      }
    }
  });

  it('a point left out takes its error bar with it; excluded values follow the same rule', () => {
    const summary: XYTable = {
      id: 't-sum',
      name: 'Summary rows',
      kind: 'xy',
      subcolumnFormat: 'mean_sd_n',
      exclusions: [],
      xValues: [1, 2, 3],
      series: [{ id: 'm', name: 'Mean', subcolumns: [[2, 5, 11], [0.5, 0.5, 0.5], [4, 4, 4]] }],
    };
    const doc = buildXyPlotScene({ table: summary, spec: xySpec({ yAxis: axis({ min: 0, max: 8 }) }) });
    expect(byRole(doc, 'data-points', 'data-point')).toHaveLength(2);
    expect(byRole(doc, 'error-bars', 'error-bar')).toHaveLength(2);

    const withExcluded: XYTable = {
      ...dose,
      series: [{ id: 'resp', name: 'Response', subcolumns: [[2, 4, 5, 7, 9], [3, 30, 6, 8, 10]] }],
      exclusions: [
        { id: 'e1', active: true, cellRef: { tableId: dose.id, columnId: 'resp', subcolumnIndex: 1, rowIndex: 1 }, reason: 'Pipetting error', timestamp: '2026-01-01T00:00:00Z' },
      ],
    } as XYTable;
    const shown = buildXyPlotScene({ table: withExcluded, spec: xySpec({ xy: { points: 'each', connect: false } }) });
    // The excluded 30 lies above the automatic range (which ignores it): no cross is drawn for it.
    expect(shown.metadata!.yDomain!.max).toBeLessThan(30);
    expect(byRole(shown, 'data-points', 'excluded-point')).toHaveLength(0);
    expectNoClippedMarkers(shown);
  });

  it('the fitted curve, its band and the connecting line keep the plot clip', () => {
    const fit = {
      kind: 'nonlinear_regression',
      equationId: 'made_up_line',
      fits: [
        {
          seriesId: 'resp',
          parameters: [],
          curvePoints: [0, 2, 4, 6, 8].map((x) => ({ x, y: 2 + x, ciLower: 1.5 + x, ciUpper: 2.5 + x })),
        },
      ],
    } as unknown as NonlinearRegressionResult;
    const doc = buildXyPlotScene({
      table: dose,
      spec: xySpec({ xy: { points: 'mean', connect: true }, yAxis: axis({ min: 0, max: 6 }) }),
      fits: [fit],
    });
    const curve = byRole(doc, 'fit-curves', 'fit-curve')[0]!;
    const line = byRole(doc, 'fit-curves', 'xy-trace')[0]!;
    const band = byRole(doc, 'confidence-bands', 'confidence-band')[0]!;
    for (const n of [curve, line, band]) {
      expect('clipId' in n ? n.clipId : undefined).toBe('xy-plot-clip');
    }
    expect(doc.clips?.some((c) => c.id === 'xy-plot-clip')).toBe(true);
    // The line still runs to the values outside the typed range (it is cut by the clip, not shortened).
    expect(line.kind === 'polyline' && line.points.length).toBe(5);
    expectNoClippedMarkers(doc);
  });
});

describe('survival graph: censoring marks', () => {
  const arm = {
    id: 'arm1',
    label: 'Treated',
    steps: [
      { time: 0, survival: 1, atRisk: 10 },
      { time: 4, survival: 0.8, atRisk: 8, events: 2 },
      { time: 9, survival: 0.5, atRisk: 5, events: 3 },
      { time: 20, survival: 0.5, atRisk: 2 },
    ],
    censoredTimes: [0, 6, 20],
  };

  it('a mark at time 0 is drawn whole (no clip); the curve keeps its clip', () => {
    const doc = buildSurvivalPlotScene({ arms: [arm], showRiskTable: false });
    const marks = byRole(doc, 'data-points', 'censor-tick');
    expect(marks).toHaveLength(3);
    expect(centre(marks[0]!).x).toBeCloseTo(frame(doc).x, 6);
    expectNoClippedMarkers(doc);
    const curve = byRole(doc, 'fit-curves', 'survival-curve')[0]!;
    expect('clipId' in curve ? curve.clipId : undefined).toBe('km-plot-clip');
  });

  it('a mark beyond a typed X maximum is left out, as ticks and as symbols', () => {
    const ticks = buildSurvivalPlotScene({ arms: [arm], showRiskTable: false, xAxis: { min: 0, max: 10 } });
    expect(byRole(ticks, 'data-points', 'censor-tick')).toHaveLength(2);
    const symbols = buildSurvivalPlotScene({
      arms: [{ ...arm, censorMarker: { shape: 'circle' as const, radiusMm: 0.8, style: { fill: '#333333' } } }],
      showRiskTable: false,
      xAxis: { min: 0, max: 10 },
    });
    expect(byRole(symbols, 'data-points', 'censor-tick')).toHaveLength(2);
    expectNoClippedMarkers(symbols);
  });
});

describe('column and grouped graphs with a typed Y range', () => {
  const cols: ColumnTable = {
    id: 't-col',
    name: 'Two groups',
    kind: 'column',
    exclusions: [
      { id: 'e1', active: true, cellRef: { tableId: 't-col', columnId: 'b', subcolumnIndex: 0, rowIndex: 3 }, reason: 'Air bubble', timestamp: '2026-01-01T00:00:00Z' },
    ],
    columns: [
      { id: 'a', name: 'Vehicle', values: [1, 2, 3, 12] },
      { id: 'b', name: 'Compound', values: [2, 3, 4, 15] },
    ],
  } as ColumnTable;
  const colSpec = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: cols.id }),
    ...patch,
  });

  it('a value above the typed maximum is not drawn, nor the cross of an excluded one', () => {
    const doc = buildColumnPlotScene({ table: cols, spec: colSpec({ yAxis: axis({ min: 0, max: 6 }) }) });
    const b = frame(doc);
    const points = byRole(doc, 'data-points', 'data-point');
    expect(points).toHaveLength(6); // 12 is left out
    for (const n of points) {
      const c = centre(n);
      expect(c.y).toBeGreaterThanOrEqual(b.y - 1e-6);
      expect(c.y).toBeLessThanOrEqual(b.y + b.height + 1e-6);
    }
    expect(byRole(doc, 'data-points', 'excluded-point')).toHaveLength(0); // 15 is left out
    expectNoClippedMarkers(doc);
    // Without a typed range everything is drawn, as before.
    const auto = buildColumnPlotScene({ table: cols, spec: colSpec() });
    expect(byRole(auto, 'data-points', 'data-point')).toHaveLength(7);
    expect(byRole(auto, 'data-points', 'excluded-point')).toHaveLength(1);
  });

  it('a before-after line to a value outside the range is cut at the frame', () => {
    const pairs: ColumnTable = {
      id: 't-pair',
      name: 'Pairs',
      kind: 'column',
      exclusions: [],
      columns: [
        { id: 'before', name: 'Before', values: [1, 2, 3] },
        { id: 'after', name: 'After', values: [2, 9, 4] },
      ],
    } as ColumnTable;
    const spec = { ...colSpec({ yAxis: axis({ min: 0, max: 6 }) }), representation: 'before_after' as const };
    const doc = buildColumnPlotScene({ table: pairs, spec });
    const b = frame(doc);
    const lines = byRole(doc, 'fit-curves', 'paired-line').filter(
      (n): n is Extract<SceneNode, { kind: 'polyline' }> => n.kind === 'polyline',
    );
    expect(lines).toHaveLength(3);
    for (const l of lines) for (const [, y] of l.points) expect(y).toBeGreaterThanOrEqual(b.y - 1e-6);
    // Row 2 (2 → 9) leaves the frame at 6: its line ends on the top edge, (6 − 2) / (9 − 2) of the way across.
    const cut = lines.find((l) => l.dataAttr?.rowIndex === '1')!;
    const whole = lines.find((l) => l.dataAttr?.rowIndex === '0')!;
    const [x0] = whole.points[0]!;
    const [x1] = whole.points[1]!;
    expect(cut.points[0]![0]).toBeCloseTo(x0, 6);
    expect(cut.points[1]![1]).toBeCloseTo(b.y, 6);
    expect(cut.points[1]![0]).toBeCloseTo(x0 + ((6 - 2) / (9 - 2)) * (x1 - x0), 6);
    // The point at 9 is not drawn.
    expect(byRole(doc, 'data-points', 'data-point')).toHaveLength(5);
  });

  it('grouped graph: values above the typed maximum are not drawn', () => {
    const grouped: GroupedTable = {
      id: 't-grp',
      name: 'Grouped',
      kind: 'grouped',
      exclusions: [],
      rowLabels: ['Day 1', 'Day 2'],
      subcolumnFormat: 'replicates',
      subcolumnCount: 3,
      groups: [
        { id: 'g1', name: 'Vehicle', subcolumns: [[1, 2], [2, 3], [3, 14]] },
        { id: 'g2', name: 'Compound', subcolumns: [[2, 3], [3, 4], [4, 5]] },
      ],
    } as GroupedTable;
    const spec = {
      ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'grouped', sourceId: grouped.id }),
      yAxis: axis({ min: 0, max: 6 }),
    };
    const doc = buildGroupedPlotScene({ table: grouped, spec });
    const b = frame(doc);
    const points = byRole(doc, 'data-points', 'data-point');
    expect(points).toHaveLength(11); // 12 values, 14 is left out
    for (const n of points) expect(centre(n).y).toBeGreaterThanOrEqual(b.y - 1e-6);
  });
});

describe('ROC and Q-Q graphs keep their drawing inside the frame', () => {
  const roc: RocAnalysisResult = {
    kind: 'roc',
    seMethod: 'delong',
    curves: [
      {
        id: 'm1',
        name: 'Marker',
        auc: 0.9,
        se: 0.03,
        ciLower: 0.84,
        ciUpper: 0.96,
        pValueVsHalf: 0.0001,
        optimalCutoff: { threshold: 12, sensitivity: 0.85, specificity: 0.86, youdenJ: 0.71 },
        points: [
          { threshold: 90, fpr: 0, sensitivity: 0, specificity: 1 },
          { threshold: 20, fpr: 0.05, sensitivity: 0.6, specificity: 0.95 },
          { threshold: 12, fpr: 0.14, sensitivity: 0.85, specificity: 0.86 },
          { threshold: 4, fpr: 0.5, sensitivity: 0.97, specificity: 0.5 },
          { threshold: 0, fpr: 1, sensitivity: 1, specificity: 0 },
        ],
      },
    ],
  } as RocAnalysisResult;
  const rocSpec = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'roc', sourceId: 't' }),
    ...patch,
  });

  it('ROC: the curve is clipped to the plot area; a cutoff outside a typed range is left out', () => {
    const plain = buildRocPlotScene({ result: roc, spec: rocSpec() });
    const curve = byRole(plain, 'fit-curves', 'roc-curve')[0]!;
    expect('clipId' in curve ? curve.clipId : undefined).toBe('roc-plot-clip');
    const clip = plain.clips!.find((c) => c.id === 'roc-plot-clip')!;
    const b = frame(plain);
    // The clip leaves room for a line that runs along the frame (the rise at FPR 0, the top at 1).
    expect(clip.x).toBeLessThan(b.x);
    expect(clip.y).toBeLessThan(b.y);
    expect(clip.x + clip.width).toBeGreaterThan(b.x + b.width);
    expect(byRole(plain, 'data-points', 'roc-youden-cutoff')).toHaveLength(1);

    const cut = buildRocPlotScene({ result: roc, spec: rocSpec({ xAxis: axis({ min: 0, max: 0.1 }) }) });
    expect(byRole(cut, 'data-points', 'roc-youden-cutoff')).toHaveLength(0); // FPR 0.14 > 0.1
    const log = buildRocPlotScene({ result: roc, spec: rocSpec({ xAxis: axis({ scale: 'log10' }) }) });
    const logCurve = byRole(log, 'fit-curves', 'roc-curve')[0]!;
    expect('clipId' in logCurve ? logCurve.clipId : undefined).toBe('roc-plot-clip');
    expectNoClippedMarkers(log);
  });

  it('Q-Q: points outside a typed range are left out and the reference line is clipped', () => {
    const quantiles = [-1.5, -0.8, -0.3, 0.3, 0.8, 1.5];
    const assumptions = {
      kind: 'assumptions',
      perGroup: [
        {
          groupId: 'g',
          groupName: 'Readings',
          qqPoints: quantiles.map((q, i) => ({ theoretical: q, observed: [3, 5, 6, 7, 8, 20][i]! })),
        },
      ],
    } as unknown as AssumptionsAnalysisResult;
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'qq', sourceId: 't' }), yAxis: axis({ min: 0, max: 10 }) };
    const doc = buildQqPlotScene(assumptions, spec);
    const points = byRole(doc, 'data-points', 'data-point');
    expect(points).toHaveLength(5); // 20 is left out
    for (const n of points) {
      const c = centre(n);
      expect(isInsidePlotBox(frame(doc), c.x, c.y)).toBe(true);
    }
    const lines = nodesIn(doc, 'fit-curves').filter((n) => n.kind === 'line');
    expect(lines).toHaveLength(1);
    expect('clipId' in lines[0]! ? lines[0]!.clipId : undefined).toBe('qq-plot-clip');
    expectNoClippedMarkers(doc);
  });

  it('PCA scores outside a typed range are left out', () => {
    const pca = {
      kind: 'pca',
      scores: [[-2, 1], [0.5, -0.5], [1, 0.2], [6, 0.1]],
      loadings: [[0.7, 0.7], [0.7, -0.7]],
      variableNames: ['Height', 'Mass'],
      sampleLabels: ['s1', 's2', 's3', 's4'],
      varianceExplained: [0.7, 0.3],
      cumulativeVariance: [0.7, 1],
    } as unknown as PcaAnalysisResult;
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'pca_biplot', sourceId: 't' }), xAxis: axis({ min: -3, max: 3 }) };
    const doc = buildPcaBiplotScene({ result: pca, spec });
    expect(byRole(doc, 'data-points', 'pca-score')).toHaveLength(3); // the score at 6 is left out
  });
});
