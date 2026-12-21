import { describe, expect, it } from 'vitest';
import {
  createDefaultPlotSpec,
  PlotSpecSchema,
  type ColumnTable,
  type DataTable,
  type MultipleVariablesTable,
  type PlotKind,
  type PlotSpec,
  type XYTable,
} from '../src/schema/index.js';
import {
  buildPlotScene,
  clusterHeatmap,
  clusterVectors,
  estimateTextWidthMm,
  forestData,
  forestLogTicks,
  graphTypeOfPlot,
  graphTypesForTable,
  guessForestColumns,
  guessVolcanoColumns,
  rasterData,
  renderSceneToSvg,
  spectrumData,
  spectrumPeaks,
  tableColumnsView,
  tableHeatmapDrawnOrder,
  vectorDistance,
  volcanoData,
  withGraphType,
  type SceneDocument,
  type SceneNode,
  type SceneTextNode,
} from '../src/scene/index.js';
import { placeLabelsMm } from '../src/scene/figure-kit.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(visit);
  };
  doc.layers.forEach((l) => l.nodes.forEach(visit));
  return out;
}
const byRole = (doc: SceneDocument, role: string) => allNodes(doc).filter((n) => 'dataAttr' in n && n.dataAttr?.role === role);
const texts = (doc: SceneDocument, role: string) => byRole(doc, role) as SceneTextNode[];
const plot = (kind: PlotKind, patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: `p-${kind}`, name: kind, sourceId: 't', kind }),
  ...patch,
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** 12 genes: 3 up, 2 down, the rest not significant (one P = 0, one excluded). */
function volcanoTable(): MultipleVariablesTable {
  return {
    id: 't-volcano',
    name: 'DE',
    kind: 'multiple_variables',
    exclusions: [
      { id: 'ex', cellRef: { columnId: 'fc', subcolumnIndex: 0, rowIndex: 11 }, active: true, source: 'manual', reason: 'Bad probe', timestamp: '2026-01-01T00:00:00Z' },
    ],
    columns: [
      { id: 'gene', name: 'Gene', kind: 'id', values: ['Fos', 'Arc', 'Egr1', 'Npas4', 'Bdnf', 'Actb', 'Gapdh', 'Tubb3', 'Rbfox3', 'Syp', 'Camk2a', 'Bad'] },
      { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: [3.1, 2.2, 1.4, -2.5, -1.2, 0.2, -0.1, 1.8, 0.4, -0.3, 0.05, 9] },
      { id: 'p', name: 'padj', kind: 'numeric', values: [0, 1e-8, 0.001, 1e-6, 0.01, 0.5, 0.9, 0.2, 0.04, 0.3, 0.7, 1e-20] },
    ],
  };
}

function forestTable(): MultipleVariablesTable {
  return {
    id: 't-forest',
    name: 'Effects',
    kind: 'multiple_variables',
    exclusions: [],
    columns: [
      { id: 'name', name: 'Experiment', kind: 'id', values: ['Slices', 'Mouse 1', 'Mouse 2', 'In vivo', 'Cohort A', 'Pooled'] },
      { id: 'hr', name: 'Hazard ratio', kind: 'numeric', values: [null, 1.5, 0.8, null, 2.0, 1.3] },
      { id: 'lo', name: 'Lower 95% CI', kind: 'numeric', values: [null, 1.1, 0.6, null, 1.2, 1.1] },
      { id: 'hi', name: 'Upper 95% CI', kind: 'numeric', values: [null, 2.0, 1.1, null, 3.4, 1.6] },
      { id: 'n', name: 'n', kind: 'numeric', values: [null, 10, 10, null, 40, 60] },
    ],
  };
}

function spectrumTable(): XYTable {
  const mz = [100, 150.05, 150.1, 200, 250.2, 251.2, 300.3, 400];
  const y = [5, 80, 30, 1, 100, 25, 50, 0.2];
  return {
    id: 't-ms',
    name: 'Spectrum',
    kind: 'xy',
    xTitle: 'm/z',
    xFormat: 'numbers',
    xValues: mz,
    subcolumnFormat: 'replicates',
    subcolumnCount: 1,
    exclusions: [],
    series: [{ id: 's', name: 'Intensity', subcolumns: [y] }],
  };
}

function rasterTable(): ColumnTable {
  return {
    id: 't-raster',
    name: 'Spikes',
    kind: 'column',
    yTitle: 'Time',
    yUnits: 's',
    exclusions: [
      { id: 'ex', cellRef: { columnId: 'c3', subcolumnIndex: 0, rowIndex: 0 }, active: true, source: 'manual', timestamp: '2026-01-01T00:00:00Z' },
    ],
    columns: [
      { id: 'c1', name: 'Trial 1', values: [0.5, 0.1, 0.9] },
      { id: 'c2', name: 'Trial 2', values: [0.05, 0.2, 0.3, 0.4, 0.6] },
      { id: 'c3', name: 'Trial 3', values: [0.01, 0.7] },
    ],
  };
}

// ---------------------------------------------------------------------------
// Graph types
// ---------------------------------------------------------------------------

describe('graph types per table', () => {
  it('offers the types that fit each table kind', () => {
    // Two numbers per named row: a volcano; three or more: also a forest plot.
    expect(graphTypesForTable(volcanoTable())).toEqual(['graph', 'heatmap', 'volcano', 'raster']);
    expect(graphTypesForTable(forestTable())).toEqual(['graph', 'heatmap', 'volcano', 'forest', 'raster']);
    expect(graphTypesForTable(spectrumTable())).toEqual(['graph', 'heatmap', 'spectrum']);
    // A column table without row names: no volcano or forest, but a raster.
    expect(graphTypesForTable(rasterTable())).toEqual(['graph', 'heatmap', 'raster']);
    expect(graphTypesForTable(undefined)).toEqual(['graph']);
  });

  it('switches type, keeps each type’s settings and clears axis titles taken from the table', () => {
    const t = spectrumTable();
    const p = plot('xy', { xAxis: { title: 'm/z', scale: 'linear' }, heatmap: { cluster: 'rows' }, spectrum: { labelTop: 3 } });
    const s = withGraphType(p, t, 'spectrum');
    expect(s.kind).toBe('spectrum');
    expect(s.xAxis.title).toBe('');
    expect(s.spectrum?.labelTop).toBe(3);
    const h = withGraphType(s, t, 'heatmap');
    expect(h.kind).toBe('heatmap');
    expect(h.heatmap).toEqual({ cluster: 'rows', values: 'table' });
    expect(withGraphType(h, t, 'graph').kind).toBe('xy');
    expect(graphTypeOfPlot(s)).toBe('spectrum');
    expect(graphTypeOfPlot(plot('column'))).toBe('graph');
  });

  it('keeps the new settings through the schema (save / reload)', () => {
    const p = plot('volcano', {
      volcano: { foldChangeColumnId: 'fc', pValueColumnId: 'p', pIsNegLog10: false, foldChangeThreshold: 0.5, pThreshold: 0.01, labelTop: 4, labelNames: ['Fos'], showCounts: false, upColor: '#FF0000', pointSizePt: 2 },
      forest: { reference: 'one', logScale: true, showValues: false, decimals: 3, weightColumnId: 'n', markerSizePt: 4 },
      spectrum: { seriesId: 's', intensity: 'raw', style: 'profile', labelTop: 2, decimals: 4, labelGapMm: 2, labelMz: [150.1], lineWidthPt: 0.5 },
      raster: { tickHeight: 0.6, tickWidthPt: 1, sort: 'count', stimulus: { start: 0, end: 0.5, label: 'Light' }, rowLabels: 'numbers', color: '#111111' },
      heatmap: { cluster: 'both', distance: 'correlation' },
    });
    const back = PlotSpecSchema.parse(JSON.parse(JSON.stringify(p)));
    expect(back.volcano).toEqual(p.volcano);
    expect(back.forest).toEqual(p.forest);
    expect(back.spectrum).toEqual(p.spectrum);
    expect(back.raster).toEqual(p.raster);
    expect(back.heatmap).toEqual(p.heatmap);
    // Old files (no new fields) still parse.
    expect(PlotSpecSchema.parse(JSON.parse(JSON.stringify(plot('column')))).volcano).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Volcano
// ---------------------------------------------------------------------------

describe('volcano plot', () => {
  it('guesses the columns and classifies hits', () => {
    const view = tableColumnsView(volcanoTable())!;
    expect(guessVolcanoColumns(view)).toEqual({ foldChangeId: 'fc', pValueId: 'p', pIsNegLog10: false });
    const d = volcanoData(volcanoTable())!;
    expect(d.adjusted).toBe(true);
    expect(d.points).toHaveLength(11); // the excluded row is left out
    expect(d.up).toBe(3); // Fos, Arc, Egr1 (Tubb3: P 0.2)
    expect(d.down).toBe(2); // Npas4, Bdnf
    const fos = d.points.find((p) => p.name === 'Fos')!;
    expect(fos.capped).toBe(true);
    expect(fos.negLog10P).toBeCloseTo(8, 6); // P = 0 drawn at the highest finite −log10 P
    // Most significant hits first.
    expect(d.labelled.map((i) => d.points[i]!.name)).toEqual(['Fos', 'Arc', 'Npas4', 'Egr1', 'Bdnf']);
  });

  it('reads a −log10 P column and named labels', () => {
    const t = volcanoTable();
    t.columns[2] = { id: 'p', name: '-log10 P', kind: 'numeric', values: t.columns[2]!.values.map((v) => (typeof v === 'number' && v > 0 ? -Math.log10(v) : 300)) };
    const d = volcanoData(t, { labelTop: 1, labelNames: ['camk2a', 'Arc'] })!;
    expect(d.pIsNegLog10).toBe(true);
    expect(d.adjusted).toBe(false);
    expect(d.up).toBe(3);
    expect(d.labelled.map((i) => d.points[i]!.name)).toEqual(['Camk2a', 'Arc', 'Fos']);
  });

  it('draws points, dashed thresholds, counts and non-overlapping labels', () => {
    const doc = buildPlotScene(plot('volcano'), volcanoTable());
    expect(byRole(doc, 'volcano-point')).toHaveLength(11);
    expect(byRole(doc, 'volcano-point').filter((n) => n.kind === 'circle' && n.dataAttr?.status === 'ns')).toHaveLength(6);
    const thr = byRole(doc, 'volcano-threshold');
    expect(thr).toHaveLength(3);
    expect(thr.every((n) => n.kind === 'line' && (n.strokeDasharray?.length ?? 0) > 0)).toBe(true);
    expect(texts(doc, 'volcano-count').map((t) => t.text).sort()).toEqual(['2 down', '3 up']);
    const labels = texts(doc, 'volcano-label');
    expect(labels).toHaveLength(5);
    const boxes = labels.map((l) => ({ x: l.x, y: l.y - (l.fontSizePt * 25.4) / 72 / 2, w: estimateTextWidthMm(l.text, l.fontSizePt), h: (l.fontSizePt * 25.4) / 72 }));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!;
        const b = boxes[j]!;
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${labels[i]!.text} / ${labels[j]!.text}`).toBe(false);
      }
    }
    expect(byRole(doc, 'axis-x-title').map((n) => (n as SceneTextNode).text)).toEqual(['log₂ fold change']);
    expect(byRole(doc, 'axis-y-title').map((n) => (n as SceneTextNode).text)).toEqual(['−log₁₀ adjusted P']);
    expect(renderSceneToSvg(doc)).toContain('<svg');
  });

  it('says what is missing when the table has no P column', () => {
    const t: MultipleVariablesTable = { ...volcanoTable(), columns: volcanoTable().columns.slice(0, 2) };
    const doc = buildPlotScene(plot('volcano'), t);
    expect(texts(doc, 'figure-message')).toHaveLength(1);
    expect(byRole(doc, 'volcano-point')).toHaveLength(0);
  });
});

describe('label placement', () => {
  it('moves a label off a crowded spot and off other labels', () => {
    const pts = [
      { x: 10, y: 10, r: 0.5 },
      { x: 10.2, y: 10, r: 0.5 },
      { x: 14, y: 10, r: 0.5 },
    ];
    const placed = placeLabelsMm(
      pts.map((p) => ({ ...p, w: 6, h: 2 })),
      pts,
      { x: 0, y: 0, w: 40, h: 30 },
    );
    expect(placed.every((p) => p.overlap === 0)).toBe(true);
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]!;
        const b = placed[j]!;
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
      }
    }
    // Same input, same layout.
    expect(placeLabelsMm(pts.map((p) => ({ ...p, w: 6, h: 2 })), pts, { x: 0, y: 0, w: 40, h: 30 })).toEqual(placed);
  });
});

// ---------------------------------------------------------------------------
// Forest
// ---------------------------------------------------------------------------

describe('forest plot', () => {
  it('reads estimate and limits, spots ratios and keeps headings', () => {
    const view = tableColumnsView(forestTable())!;
    expect(guessForestColumns(view)).toEqual({ estimateId: 'hr', lowerId: 'lo', upperId: 'hi', weightId: 'n' });
    const d = forestData(forestTable())!;
    expect(d.rows.map((r) => r.label)).toEqual(['Slices', 'Mouse 1', 'Mouse 2', 'In vivo', 'Cohort A', 'Pooled']);
    expect(d.rows.filter((r) => r.heading).map((r) => r.label)).toEqual(['Slices', 'In vivo']);
    expect(d.ratio).toBe(true);
    expect(d.reference).toBe(1);
    expect(d.logScale).toBe(true);
    expect(forestData(forestTable(), { reference: 'zero', logScale: false })).toMatchObject({ reference: 0, logScale: false });
  });

  it('draws rows top to bottom in table order with a reference line and the values', () => {
    const doc = buildPlotScene(plot('forest', { forest: { weightColumnId: 'n' } }), forestTable());
    const marks = byRole(doc, 'forest-marker').filter((n) => n.kind === 'rect');
    expect(marks.map((m) => m.dataAttr?.row)).toEqual(['1', '2', '4', '5']);
    const ys = marks.map((m) => (m.kind === 'rect' ? m.y + m.height / 2 : 0));
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    // Marker area in proportion to n: Pooled (60) larger than Mouse 1 (10).
    const side = (row: string) => {
      const m = marks.find((n) => n.dataAttr?.row === row);
      return m?.kind === 'rect' ? m.width : 0;
    };
    expect(side('5')).toBeGreaterThan(side('1'));
    expect(side('5') / side('2')).toBeCloseTo(Math.sqrt(60 / 10), 5);
    expect(byRole(doc, 'forest-ci')).toHaveLength(4);
    expect(texts(doc, 'forest-heading').map((t) => t.text)).toEqual(['Slices', 'In vivo']);
    expect(texts(doc, 'forest-value').map((t) => t.text)).toEqual(['1.50 [1.10, 2.00]', '0.80 [0.60, 1.10]', '2.00 [1.20, 3.40]', '1.30 [1.10, 1.60]']);
    const ref = byRole(doc, 'forest-reference');
    expect(ref).toHaveLength(1);
    expect(ref[0]!.dataAttr?.value).toBe('1');
    expect(doc.metadata?.xDomain?.scale).toBe('log10');
  });

  it('uses a linear axis at 0 for differences and arrows for intervals off the axis', () => {
    const t = forestTable();
    t.columns[1] = { id: 'hr', name: 'Mean difference', kind: 'numeric', values: [null, 1.5, -0.8, null, 2.0, 0.3] };
    t.columns[2] = { id: 'lo', name: 'Lower', kind: 'numeric', values: [null, 0.1, -2.6, null, -1, -0.5] };
    const d = forestData(t)!;
    expect(d.ratio).toBe(false);
    expect(d.reference).toBe(0);
    expect(d.logScale).toBe(false);
    const doc = buildPlotScene(plot('forest', { xAxis: { title: '', scale: 'linear', min: -1, max: 4 } }), t);
    expect(doc.metadata?.xDomain).toMatchObject({ min: -1, max: 4, scale: 'linear' });
    expect(byRole(doc, 'forest-ci-arrow').length).toBeGreaterThanOrEqual(1);
    expect(texts(doc, 'forest-value')[1]!.text).toBe('−0.80 [−2.60, 1.10]');
  });

  it('picks log ticks that suit the range', () => {
    expect(forestLogTicks(0.6, 3.4)).toEqual({ ticks: [0.5, 1, 2, 4], min: 0.5, max: 4 });
    expect(forestLogTicks(0.05, 30).ticks).toEqual([0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50]);
  });
});

// ---------------------------------------------------------------------------
// Spectrum
// ---------------------------------------------------------------------------

describe('mass spectrum', () => {
  it('gives relative intensity and finds peaks', () => {
    const d = spectrumData(spectrumTable())!;
    expect(d.basePeak).toBe(100);
    expect(d.points.map((p) => p.relative)).toEqual([5, 80, 30, 1, 100, 25, 50, 0.2]);
    // Sticks: every ion, tallest first. A profile: local maxima only.
    expect(spectrumPeaks(d.points).map((i) => d.points[i]!.mz)).toEqual([250.2, 150.05, 300.3, 150.1, 251.2, 100, 200, 400]);
    expect(spectrumPeaks(d.points, true).map((i) => d.points[i]!.mz)).toEqual([250.2, 150.05, 300.3]);
    const ranged = spectrumData(spectrumTable(), { xAxis: { title: '', scale: 'linear', min: 140, max: 260 } })!;
    expect(ranged.points.map((p) => p.mz)).toEqual([150.05, 150.1, 200, 250.2, 251.2]);
  });

  it('draws sticks from the baseline and labels the tallest peaks without collisions', () => {
    const doc = buildPlotScene(plot('spectrum', { spectrum: { labelTop: 5 } }), spectrumTable());
    const sticks = byRole(doc, 'spectrum-sticks');
    expect(sticks).toHaveLength(1);
    expect(sticks[0]!.dataAttr?.sticks).toBe('8');
    const box = doc.metadata!.plotBoxMm!;
    if (sticks[0]!.kind !== 'path') throw new Error('sticks are a path');
    const tops = sticks[0]!.commands.filter((c) => c.op === 'L').map((c) => (c.op === 'L' ? c.y : 0));
    expect(Math.min(...tops)).toBeCloseTo(box.y, 6); // the base peak reaches 100%
    // Tallest first; 150.1 and 251.2 sit under taller neighbours' labels and are skipped; the
    // 0.2% peak is noise and is not labelled.
    expect(texts(doc, 'spectrum-label').map((t) => t.text)).toEqual(['250.20', '150.05', '300.30', '100.00', '200.00']);
    expect(byRole(doc, 'axis-y-title').map((n) => (n as SceneTextNode).text)).toEqual(['Relative intensity (%)']);
  });

  it('leaves out a label that would sit on a taller neighbour, and adds asked-for labels', () => {
    // A peak right next to a taller one: its label would cross the taller stick.
    const t = spectrumTable();
    t.xValues = [100, 100.5, 200];
    t.series[0]!.subcolumns = [[100, 60, 30]];
    const doc = buildPlotScene(plot('spectrum', { spectrum: { labelTop: 5, decimals: 1 } }), t);
    expect(texts(doc, 'spectrum-label').map((l) => l.text)).toEqual(['100.0', '200.0']);
    const asked = buildPlotScene(plot('spectrum', { spectrum: { labelTop: 0, labelMz: [100.4] } }), t);
    const labels = texts(asked, 'spectrum-label');
    expect(labels.map((l) => l.text)).toEqual(['100.50']);
    expect(labels[0]!.dataAttr?.manual).toBe('true');
  });

  it('can show raw intensity as a profile', () => {
    const doc = buildPlotScene(plot('spectrum', { spectrum: { intensity: 'raw', style: 'profile' } }), spectrumTable());
    expect(byRole(doc, 'spectrum-profile')).toHaveLength(1);
    expect(byRole(doc, 'axis-y-title').map((n) => (n as SceneTextNode).text)).toEqual(['Intensity']);
  });
});

// ---------------------------------------------------------------------------
// Raster
// ---------------------------------------------------------------------------

describe('event raster', () => {
  it('reads event times per column and sorts rows', () => {
    const d = rasterData(rasterTable())!;
    expect(d.rows.map((r) => r.events)).toEqual([[0.1, 0.5, 0.9], [0.05, 0.2, 0.3, 0.4, 0.6], [0.7]]); // excluded 0.01 left out
    expect(d.timeTitle).toBe('Time (s)');
    expect(d.rowWord).toBe('Trial');
    expect(rasterData(rasterTable(), { raster: { sort: 'count' } })!.rows.map((r) => r.name)).toEqual(['Trial 2', 'Trial 1', 'Trial 3']);
    expect(rasterData(rasterTable(), { raster: { sort: 'first_event' } })!.rows.map((r) => r.name)).toEqual(['Trial 2', 'Trial 1', 'Trial 3']);
  });

  it('draws one row of ticks per trial, the stimulus window, row names and a time axis', () => {
    const doc = buildPlotScene(plot('raster', { raster: { stimulus: { start: 0.2, end: 0.4, label: 'Light' }, tickHeight: 0.5 } }), rasterTable());
    const rows = byRole(doc, 'raster-row');
    expect(rows.map((r) => r.dataAttr?.events)).toEqual(['3', '5', '1']);
    const first = rows[0]!;
    if (first.kind !== 'path') throw new Error('rows are paths');
    expect(first.commands.filter((c) => c.op === 'M')).toHaveLength(3);
    // Tick height is half the row.
    const box = doc.metadata!.plotBoxMm!;
    const m = first.commands[0]!;
    const l = first.commands[1]!;
    if (m.op !== 'M' || l.op !== 'L') throw new Error('M then L');
    expect(l.y - m.y).toBeCloseTo((box.height / 3) * 0.5, 6);
    expect(byRole(doc, 'raster-stimulus')).toHaveLength(1);
    expect(texts(doc, 'raster-stimulus-label').map((t) => t.text)).toEqual(['Light']);
    expect(texts(doc, 'raster-row-label').map((t) => t.text)).toEqual(['1', '2', '3']);
    expect(texts(doc, 'raster-row-title').map((t) => t.text)).toEqual(['Trials']);
    expect(byRole(doc, 'axis-x-title').map((n) => (n as SceneTextNode).text)).toEqual(['Time (s)']);
  });

  it('draws a scale bar instead of the axis, and numbers many rows', () => {
    const many: ColumnTable = {
      ...rasterTable(),
      exclusions: [],
      columns: Array.from({ length: 40 }, (_, k) => ({ id: `c${k}`, name: `Cell ${k + 1}`, values: [k / 40, 0.5 + k / 80] })),
    };
    const doc = buildPlotScene(plot('raster', { xAxis: { title: '', scale: 'linear', style: 'scale_bar' } }), many);
    expect(byRole(doc, 'axis-x-title')).toHaveLength(0);
    expect(byRole(doc, 'scale-bar').filter((n) => n.dataAttr?.axis === 'x')).toHaveLength(1);
    expect(texts(doc, 'raster-row-number').map((t) => t.text)).toEqual(['1', '40']);
    expect(texts(doc, 'raster-row-title').map((t) => t.text)).toEqual(['Cells']);
  });
});

// ---------------------------------------------------------------------------
// Clustering
// ---------------------------------------------------------------------------

describe('heatmap clustering', () => {
  it('joins the nearest clusters by average linkage (UPGMA)', () => {
    const tree = clusterVectors([[10], [0], [30], [11], [1]], 'euclidean');
    expect(tree.merges.map((m) => m.height)).toEqual([1, 1, 10, 24.5]);
    expect(tree.merges.map((m) => m.size)).toEqual([2, 2, 4, 5]);
    // The branch holding the lower original index comes first.
    expect(tree.order).toEqual([0, 3, 1, 4, 2]);
    // Deterministic.
    expect(clusterVectors([[10], [0], [30], [11], [1]]).order).toEqual(tree.order);
  });

  it('measures correlation distance and skips missing values pairwise', () => {
    expect(vectorDistance([1, 2, 3], [2, 4, 6], 'correlation')).toBeCloseTo(0, 12);
    expect(vectorDistance([1, 2, 3], [3, 2, 1], 'correlation')).toBeCloseTo(2, 12);
    // Euclidean over the shared values, scaled to the full length (as R's dist()).
    expect(vectorDistance([1, NaN, 3], [1, 5, 5], 'euclidean')).toBeCloseTo(Math.sqrt((4 * 3) / 2), 12);
    expect(vectorDistance([NaN, 1], [2, NaN], 'euclidean')).toBeNaN();
    const tree = clusterVectors([[1, 2, 3], [3, 2, 1], [2, 4, 6.5], [6, 4, 2]], 'correlation');
    expect(tree.order).toEqual([0, 2, 1, 3]);
  });

  it('reorders the heatmap and draws both dendrograms', () => {
    const t: MultipleVariablesTable = {
      id: 't-hm',
      name: 'Cells',
      kind: 'multiple_variables',
      exclusions: [],
      columns: [
        { id: 'cell', name: 'Cell', kind: 'id', values: ['A', 'B', 'C', 'D'] },
        { id: 'x', name: 'X', kind: 'numeric', values: [10, 0, 11, 1] },
        { id: 'y', name: 'Y', kind: 'numeric', values: [0, 5, 1, null] },
        { id: 'z', name: 'Z', kind: 'numeric', values: [10, 0, 10, 1] },
      ],
    };
    const doc = buildPlotScene(plot('heatmap', { heatmap: { values: 'table', cluster: 'both', showValues: false } }), t);
    expect(texts(doc, 'heatmap-row-label').map((n) => n.text)).toEqual(['A', 'C', 'B', 'D']);
    expect(texts(doc, 'heatmap-col-label').map((n) => n.text)).toEqual(['X', 'Z', 'Y']);
    const dendro = byRole(doc, 'heatmap-dendrogram');
    expect(dendro.map((d) => d.dataAttr?.axis).sort()).toEqual(['columns', 'rows']);
    for (const d of dendro) {
      if (d.kind !== 'path') throw new Error('dendrogram is a path');
      expect(d.commands.filter((c) => c.op === 'M')).toHaveLength(Number(d.dataAttr?.merges));
      expect(d.strokeWidth).toBeCloseTo((0.5 * 25.4) / 72, 9);
    }
    // The row dendrogram sits left of the row names, the column one above the cells.
    const box = doc.metadata!.plotBoxMm!;
    const xs = (n: SceneNode) => (n.kind === 'path' ? n.commands.flatMap((c) => ('x' in c ? [c.x] : [])) : []);
    const ys = (n: SceneNode) => (n.kind === 'path' ? n.commands.flatMap((c) => ('y' in c ? [c.y] : [])) : []);
    const rowsD = dendro.find((d) => d.dataAttr?.axis === 'rows')!;
    const colsD = dendro.find((d) => d.dataAttr?.axis === 'columns')!;
    const nameLeft = Math.min(...texts(doc, 'heatmap-row-label').map((n) => n.x - estimateTextWidthMm(n.text, n.fontSizePt)));
    expect(Math.max(...xs(rowsD))).toBeLessThan(nameLeft);
    expect(Math.max(...ys(colsD))).toBeLessThan(box.y);
    expect(tableHeatmapDrawnOrder(t, { cluster: 'both' })).toEqual({ rowNames: ['A', 'C', 'B', 'D'], colNames: ['X', 'Z', 'Y'], rowsClustered: true, colsClustered: true });
  });

  it('leaves the heatmap as it was without clustering', () => {
    const t = volcanoTable() as DataTable;
    const a = renderSceneToSvg(buildPlotScene(plot('heatmap', { heatmap: { values: 'table' } }), t));
    const b = renderSceneToSvg(buildPlotScene(plot('heatmap', { heatmap: { values: 'table', cluster: 'none' } }), t));
    expect(a).toBe(b);
    expect(clusterHeatmap([[1, 2], [3, 4]], {})).toEqual({ rowOrder: [0, 1], colOrder: [0, 1] });
  });
});
