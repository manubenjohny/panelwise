/** One made-up sample of every type of graph, with the analysis it draws. */
import {
  createDefaultPlotSpec,
  evaluateAnalysisNode,
  runRocAnalysis,
  type AnalysisResult,
  type AnalysisSpec,
  type ColumnRepresentation,
  type DataTable,
  type PlotKind,
  type PlotSpec,
} from '@sigcurve/stat-core';

export interface GraphSample {
  plot: PlotSpec;
  table: DataTable;
  results: AnalysisResult[];
}

export const COLUMN_STYLES: readonly ColumnRepresentation[] = [
  'points_mean_sd',
  'points_mean_sem',
  'points_median_iqr',
  'bar_points_sd',
  'bar_only',
  'box_points',
  'violin_points',
  'raincloud',
  'before_after',
];

/** The same numbers on every run. */
function randomNumbers(): () => number {
  let a = 7;
  return () => (a = (a * 16807) % 2147483647) / 2147483647;
}

export function graphSamples(): Record<string, GraphSample> {
  const rnd = randomNumbers();
  const near = (mean: number, n: number, sd = 1) =>
    Array.from({ length: n }, () => Number((mean + (rnd() + rnd() + rnd() - 1.5) * 1.6 * sd).toFixed(3)));
  const ids = ['a', 'b', 'd'];

  const column = {
    id: 'c', name: 'Column', kind: 'column', yTitle: 'Y',
    exclusions: [{ id: 'x1', active: true, cellRef: { tableId: 'c', columnId: 'a', subcolumnIndex: 0, rowIndex: 0 }, reason: 'Lost seal', timestamp: '2026-01-01T00:00:00Z' }],
    columns: ids.map((id, i) => ({ id, name: `G${id}`, values: near(5 + 3 * i, 9) })),
  } as unknown as DataTable;
  const grouped = {
    id: 'g', name: 'Grouped', kind: 'grouped', yTitle: 'Y', rowFactorName: 'Day', columnFactorName: 'Tx', subcolumnFormat: 'replicates', exclusions: [], rowLabels: ['D1', 'D2'],
    groups: ids.map((id, i) => ({ id, name: `G${id}`, subcolumnLabels: ['1', '2', '3', '4'], subcolumns: [1, 2, 3, 4].map(() => [near(4 + i, 1)[0], near(6 + i, 1)[0]]) })),
  } as unknown as DataTable;
  const nested = {
    id: 'n', name: 'Nested', kind: 'nested', yTitle: 'Y', groupFactorName: 'Tx', bioReplicateLabel: 'Donor', techReplicateLabel: 'Cell', exclusions: [],
    groups: ids.map((id, i) => ({ id, name: `G${id}`, replicates: ['1', '2', '3'].map((r) => ({ id: id + r, name: `D${r}`, batchId: `D${r}`, values: near(5 + 2 * i, 8) })) })),
  } as unknown as DataTable;
  const doses = [0.1, 0.3, 1, 3, 10, 30, 100];
  const xy = {
    id: 'x', name: 'XY', kind: 'xy', xTitle: 'Dose', yTitle: 'Response', xFormat: 'numbers', xValues: doses, subcolumnFormat: 'replicates', exclusions: [],
    series: ids.map((id, i) => ({ id, name: `S${id}`, subcolumnLabels: ['1', '2', '3'], subcolumns: [0, 1, 2].map(() => doses.map((x) => 100 / (1 + (3 + i * 5) / x) + (rnd() - 0.5) * 8)) })),
  } as unknown as DataTable;
  const survival = {
    id: 's', name: 'Survival', kind: 'survival', timeTitle: 'Days', exclusions: [],
    arms: ids.map((id, i) => ({ id, name: `Arm ${id}`, times: [3, 6, 8, 10, 14, 17, 20, 24].map((t) => t + i * 3), status: [1, 0, 1, 1, 0, 1, 1, 0] })),
  } as unknown as DataTable;
  const contingency = {
    id: 'k', name: 'Counts', kind: 'contingency', rowFactorName: 'Outcome', columnFactorName: 'Tx', rowLabels: ['Yes', 'No'], exclusions: [],
    columns: [['a', [38, 12]], ['b', [16, 34]], ['d', [25, 21]]].map(([id, counts]) => ({ id, name: `T${String(id)}`, counts })),
  } as unknown as DataTable;
  const parts = {
    id: 'p', name: 'Parts', kind: 'parts_of_whole', exclusions: [],
    slices: [['a', 40], ['b', 35], ['d', 25]].map(([id, value]) => ({ id, label: `Part ${id}`, value })),
  } as unknown as DataTable;
  const cohorts = [...'AAAABBBBDDDD'];
  const variables = {
    id: 'm', name: 'Variables', kind: 'multiple_variables', exclusions: [],
    columns: [
      { id: 'sm', name: 'Sample', kind: 'id', values: cohorts.map((_, i) => `S${i + 1}`) },
      { id: 'coh', name: 'Cohort', kind: 'categorical', values: cohorts },
      ...[0, 1, 2].map((k) => ({ id: `v${k + 1}`, name: `V${k + 1}`, kind: 'numeric', values: [...near(2 + k, 4), ...near(6 - k, 4), ...near(11 + k, 4)] })),
    ],
  } as unknown as DataTable;
  const controls = near(4, 15);
  const cases = near(6, 15);
  const markers = {
    id: 'r', name: 'Marker', kind: 'column', exclusions: [],
    columns: [{ id: 'ctl', name: 'Control', values: controls }, { id: 'cas', name: 'Case', values: cases }],
  } as unknown as DataTable;
  const genes = {
    id: 'o', name: 'Genes', kind: 'multiple_variables', exclusions: [],
    columns: [
      { id: 'nm', name: 'Gene', kind: 'id', values: Array.from({ length: 30 }, (_, i) => `G${i}`) },
      { id: 'fc', name: 'log2FC', kind: 'numeric', values: near(0, 30, 2) },
      { id: 'pv', name: 'P', kind: 'numeric', values: Array.from({ length: 30 }, () => 10 ** (-5 * rnd())) },
    ],
  } as unknown as DataTable;
  const studies = {
    id: 'f', name: 'Studies', kind: 'multiple_variables', exclusions: [],
    columns: [
      { id: 'nm', name: 'Study', kind: 'id', values: ['A', 'B', 'C'] },
      { id: 'e', name: 'Estimate', kind: 'numeric', values: [1.2, 0.8, 1.6] },
      { id: 'l', name: 'Lower', kind: 'numeric', values: [0.9, 0.5, 1.1] },
      { id: 'u', name: 'Upper', kind: 'numeric', values: [1.6, 1.2, 2.4] },
    ],
  } as unknown as DataTable;

  const analysis = (table: DataTable, spec: AnalysisSpec) =>
    evaluateAnalysisNode({ id: `on-${table.id}`, name: spec.kind, sourceId: table.id, spec, enabled: true } as Parameters<typeof evaluateAnalysisNode>[0], table);
  const sample = (kind: PlotKind, table: DataTable, results: AnalysisResult[] = [], extra: Partial<PlotSpec> = {}): GraphSample => ({
    plot: { ...createDefaultPlotSpec({ id: 'plot', name: 'Graph', sourceId: table.id, kind }), ...extra },
    table,
    results,
  });
  const out: Record<string, GraphSample> = {
    XY: sample('xy', xy),
    'XY joined': sample('xy', xy, [], { xy: { points: 'mean', connect: true } }),
    'XY with a fit': sample('xy', xy, [analysis(xy, { kind: 'nonlinear_regression', equationId: 'log_agonist_4pl', method: 'least_squares', alpha: 0.05 } as AnalysisSpec)]),
    survival: sample('survival', survival, [analysis(survival, { kind: 'survival', comparisonTest: 'log_rank', alpha: 0.05 } as AnalysisSpec)]),
    'survival with symbols': sample('survival', survival, [], { seriesStyles: [{ seriesId: 'a', symbol: 'circle' }] }),
    ROC: sample('roc', markers, [
      runRocAnalysis([{ id: 'a', name: 'Marker 1', controls, cases }, { id: 'b', name: 'Marker 2', controls: near(4, 15), cases: near(5, 15) }], { alpha: 0.05 }) as AnalysisResult,
    ]),
    'Q–Q': sample('qq', column, [analysis(column, { kind: 'assumptions', tests: ['shapiro_wilk'], distributions: ['normal'], qqPlot: true, alpha: 0.05 } as unknown as AnalysisSpec)]),
    PCA: sample('pca_biplot', variables, [
      { ...analysis(variables, { kind: 'pca', standardize: true, groupColumnId: 'coh', labelColumnId: 'sm' } as unknown as AnalysisSpec), sampleGroups: cohorts } as AnalysisResult,
    ]),
    contingency: sample('contingency', contingency),
    pie: sample('parts_of_whole', parts),
    nested: sample('superplot', nested, [], { superplot: { showTechDots: true, techDotOpacity: 0.3, techDotSizePt: 2.5, bioMeanSizePt: 6, colorBy: 'group' } }),
    'columns of several variables': sample('column', variables),
    'column with an ANOVA': sample('column', column, [
      analysis(column, { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'tukey', family: 'all_pairs', alpha: 0.05 }, alpha: 0.05 } as unknown as AnalysisSpec),
    ]),
    volcano: sample('volcano', genes),
    forest: sample('forest', studies),
    spectrum: sample('spectrum', xy),
    raster: sample('raster', column),
    heatmap: sample('heatmap', variables),
    'correlation heatmap': sample('heatmap', variables, [analysis(variables, { kind: 'correlation', method: 'pearson', alpha: 0.05 } as unknown as AnalysisSpec)], { heatmap: { values: 'correlation' } }),
  };
  for (const representation of COLUMN_STYLES) {
    out[`column, ${representation}`] = sample('column', column, [], { representation });
    out[`grouped, ${representation}`] = sample('grouped', grouped, [], { representation });
  }
  return out;
}
