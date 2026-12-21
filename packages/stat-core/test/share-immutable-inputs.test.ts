/**
 * `evaluateWorkspace(..., { shareImmutableInputs: true })` returns raw tables, cached derived
 * tables, cached measurement tables and cached results BY REFERENCE instead of cloning them.
 * These tests prove that sharing is safe: nothing in the evaluator (transforms, resolvers,
 * analysis evaluators, guardrails, Methods text) or in the scene builders writes into a shared
 * object, and a shared evaluation gives exactly the numbers of a from-scratch, non-shared one.
 *
 * Method: every input (workspace, previous snapshot) is deep-frozen. ES modules run in strict
 * mode, so any in-place write throws a TypeError. Writes inside an analysis or transform are
 * caught by the evaluator and reported in `errors`, so `errors` is compared too.
 */
import { describe, expect, it } from 'vitest';
import {
  buildLayoutScene,
  buildPlotScene,
  createDefaultLayoutSpec,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  createTraceMeasurementNode,
  createTraceSet,
  evaluateGuardrails,
  evaluateWorkspace,
  generateWorkspaceMethodsSection,
  plotResults,
  type AnalysisNode,
  type AnalysisResult,
  type ColumnTable,
  type ComputedWorkspaceSnapshot,
  type ContingencyTable,
  type DataTable,
  type GroupedTable,
  type MultipleVariablesTable,
  type NestedTable,
  type PlotSpec,
  type SigCurveWorkspace,
  type SurvivalTable,
  type TransformNode,
  type WorkspaceEvaluationResult,
  type XYTable,
} from '../src/index.js';

const NOW = '2026-01-01T00:00:00.000Z';

/** Recursively freeze plain objects and arrays (typed arrays cannot be frozen; they are skipped). */
function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') return value;
  const obj = value as unknown as object;
  if (seen.has(obj)) return value;
  seen.add(obj);
  if (ArrayBuffer.isView(obj) || obj instanceof ArrayBuffer) return value;
  for (const key of Object.keys(obj)) deepFreeze((obj as Record<string, unknown>)[key], seen);
  Object.freeze(obj);
  return value;
}

/** Deterministic pseudo-random numbers, so the data never changes between runs. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function traceSet(id: string, name: string, group: string, gain: number) {
  const n = 2000; // 100 ms at 20 kHz
  const sweeps: Float64Array[] = [];
  for (let s = 0; s < 4; s++) {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / 20;
      y[i] = 5 + (t >= 20 ? -(s + 1) * gain * Math.exp(-(t - 20) / 5) : 0);
    }
    sweeps.push(y);
  }
  return {
    ...createTraceSet({
      id,
      name,
      samplingInterval: 0.05,
      timeUnit: 'ms',
      channels: [{ name: 'Im', unit: 'pA', sweeps }],
      sweepValues: [-80, -60, -40, -20],
      sweepValueName: 'Step voltage',
      sweepValueUnit: 'mV',
      group,
    }),
    measure: { start: 15, end: 90, baselineStart: 0, baselineEnd: 10, polarity: 'min' as const, fitDecay: false },
  };
}

/**
 * One workspace exercising every table kind, every transform step kind, live-linked measurement
 * tables and every analysis kind (several variants of most).
 */
function buildFullWorkspace(): SigCurveWorkspace {
  const rnd = lcg(20261220);
  const ws = createEmptyWorkspace({ id: 'ws-share', name: 'Shared inputs', now: NOW });

  const xyDose: XYTable = {
    id: 't-xy',
    name: 'IC50 assay',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: [1e-9, 1e-8, 1e-7, 3e-7, 1e-6, 3e-6, 1e-5, 1e-4, 1e-3],
    subcolumnFormat: 'replicates',
    subcolumnCount: 2,
    series: [
      { id: 'drug1', name: 'Inhibitor X', subcolumns: [[100, 99, 92, 76, 52, 26, 10, 2, 999], [101, 97, 90, 78, 50, 28, 11, 3, 1]] },
      { id: 'drug2', name: 'Inhibitor Y', subcolumns: [[99, 98, 96, 88, 71, 49, 24, 6, 2], [100, 99, 95, 86, 73, 47, 26, 5, 1]] },
    ],
    exclusions: [
      {
        id: 'ex-out',
        cellRef: { columnId: 'drug1', subcolumnIndex: 0, rowIndex: 8 },
        active: true,
        source: 'rout',
        ruleDetail: 'ROUT (Q = 1.0%)',
        reason: 'Pipetting error',
        timestamp: NOW,
      },
    ],
  };

  const xyLine: XYTable = {
    id: 't-line',
    name: 'Standard curve',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: [1, 2, 3, 4, 5, 6, 7, 8],
    subcolumnFormat: 'replicates',
    subcolumnCount: 3,
    series: [
      {
        id: 'std',
        name: 'Standard',
        subcolumns: [0, 1, 2].map(() => [1, 2, 3, 4, 5, 6, 7, 8].map((x) => 2 * x + 1 + (rnd() - 0.5) * 0.4)),
      },
      {
        id: 'smp',
        name: 'Sample',
        subcolumns: [0, 1, 2].map(() => [1, 2, 3, 4, 5, 6, 7, 8].map((x) => 3 * x - 1 + (rnd() - 0.5) * 0.4)),
      },
    ],
    exclusions: [],
  };

  const col: ColumnTable = {
    id: 't-col',
    name: 'Treatment groups',
    kind: 'column',
    exclusions: [
      {
        id: 'ex-col',
        cellRef: { columnId: 'c2', subcolumnIndex: 0, rowIndex: 7 },
        active: true,
        source: 'manual',
        reason: 'Bubble in well',
        timestamp: NOW,
      },
    ],
    columns: [
      { id: 'c1', name: 'Ctrl', values: [10.1, 11.0, 9.8, 10.5, 10.2, 10.8, 9.9, 10.4] },
      { id: 'c2', name: 'Low', values: [13.9, 14.5, 14.1, 15.0, 14.3, 14.8, 14.0, 55.0] },
      { id: 'c3', name: 'High', values: [19.0, 18.4, 19.5, 18.8, 19.2, 18.9, 19.9, 18.1] },
    ],
  };

  const grp: GroupedTable = {
    id: 't-grp',
    name: 'Two-way factorial',
    kind: 'grouped',
    rowLabels: ['WT', 'KO', 'Het'],
    subcolumnFormat: 'replicates',
    subcolumnCount: 3,
    exclusions: [],
    groups: [
      { id: 'g-veh', name: 'Veh', subcolumns: [[10, 12, 11], [11, 13, 12], [10.5, 12.5, 11.4]] },
      { id: 'g-drg', name: 'Drug', subcolumns: [[15, 22, 18], [16, 23, 19], [15.5, 22.5, 18.2]] },
    ],
  };

  const qpcr: GroupedTable = {
    id: 't-qpcr',
    name: 'qPCR Ct',
    kind: 'grouped',
    rowLabels: ['GAPDH', 'IL6'],
    subcolumnFormat: 'replicates',
    subcolumnCount: 2,
    exclusions: [],
    groups: [
      { id: 'veh', name: 'Vehicle', subcolumns: [[18, 25], [18.2, 25.1]] },
      { id: 'stim', name: 'LPS', subcolumns: [[18, 23], [18.1, 22.8]] },
    ],
  };

  const nst: NestedTable = {
    id: 't-nst',
    name: 'Microscopy nested',
    kind: 'nested',
    exclusions: [],
    groups: [
      {
        id: 'ng1',
        name: 'Ctrl',
        replicates: [
          { id: 'r1', name: 'Exp1', batchId: 'B1', values: [10.1, 10.3, 9.9] },
          { id: 'r2', name: 'Exp2', batchId: 'B2', values: [11.0, 11.2, 10.8] },
          { id: 'r3', name: 'Exp3', batchId: 'B3', values: [10.5, 10.4, 10.6] },
        ],
      },
      {
        id: 'ng2',
        name: 'Treated',
        replicates: [
          { id: 'r4', name: 'Exp1', batchId: 'B1', values: [15.1, 15.3, 14.9] },
          { id: 'r5', name: 'Exp2', batchId: 'B2', values: [16.2, 16.0, 16.4] },
          { id: 'r6', name: 'Exp3', batchId: 'B3', values: [15.6, 15.8, 15.4] },
        ],
      },
    ],
  };

  const cont: ContingencyTable = {
    id: 't-cont',
    name: 'Responder 2x2',
    kind: 'contingency',
    rowLabels: ['Drug', 'Placebo'],
    exclusions: [],
    columns: [
      { id: 'resp', name: 'Response', counts: [14, 4] },
      { id: 'non', name: 'No response', counts: [3, 15] },
    ],
  };

  const surv: SurvivalTable = {
    id: 't-surv',
    name: 'Cohort survival',
    kind: 'survival',
    exclusions: [],
    arms: [
      { id: 'a1', name: 'Control', times: [2, 4, 6, 8, 10, 12], status: [1, 1, 0, 1, 1, 0] },
      { id: 'a2', name: 'Treated', times: [5, 9, 12, 15, 18, 20], status: [1, 0, 1, 0, 1, 0] },
    ],
  };

  const mv: MultipleVariablesTable = {
    id: 't-mv',
    name: 'Biomarkers',
    kind: 'multiple_variables',
    exclusions: [],
    columns: [
      { id: 'm1', name: 'MarkerA', kind: 'numeric', values: [1, 2, 3, 4, 5, 6, 7, 8] },
      { id: 'm2', name: 'MarkerB', kind: 'numeric', values: [2.1, 4.0, 5.9, 8.2, 10.1, 11.8, 14.1, 16.0] },
      { id: 'm3', name: 'MarkerC', kind: 'numeric', values: [8, 7.2, 6.1, 5.3, 3.9, 3.2, 2.4, 0.7] },
      { id: 'grp', name: 'Arm', kind: 'categorical', values: ['A', 'A', 'A', 'A', 'B', 'B', 'B', 'B'] },
    ],
  };

  ws.tables = [xyDose, xyLine, col, grp, qpcr, nst, cont, surv, mv];

  ws.traceSets = [traceSet('ts1', 'Cell 1', 'WT', 50), traceSet('ts2', 'Cell 2', 'KO', 35), traceSet('ts3', 'Cell 3', 'KO', 42), traceSet('ts4', 'Cell 4', 'WT', 55)];
  const perSweep = createTraceMeasurementNode(['ts1'], 'per_sweep', 'peak', 'Cell 1 results');
  const iv = createTraceMeasurementNode(['ts1', 'ts2', 'ts3', 'ts4'], 'vs_sweep_value', 'amplitude', 'I-V');
  const pooled = createTraceMeasurementNode(['ts1', 'ts2', 'ts3', 'ts4'], 'per_cell', 'amplitude', 'Amplitude by group');
  ws.traceMeasurements = [
    { ...perSweep, id: 'tm-sweep' },
    { ...iv, id: 'tm-iv' },
    { ...pooled, id: 'tm-cell' },
  ];

  ws.transforms = [
    { id: 'tr-logx', name: 'Log10 concentration', sourceId: 't-xy', enabled: true, steps: [{ id: 's1', kind: 'log10', target: 'x' }] },
    // Chained: normalise the log-X table (transform of a transform).
    {
      id: 'tr-norm',
      name: 'Normalised',
      sourceId: 'tr-logx',
      enabled: true,
      steps: [{ id: 's1', kind: 'normalize_0_100', zeroDef: 'smallest_in_series', hundredDef: 'largest_in_series' }],
    },
    { id: 'tr-ln', name: 'ln Y', sourceId: 't-col', enabled: true, steps: [{ id: 's1', kind: 'ln', target: 'y' }] },
    {
      id: 'tr-base',
      name: 'Baseline subtracted',
      sourceId: 't-line',
      enabled: true,
      steps: [{ id: 's1', kind: 'baseline_subtract', mode: 'subtract', baselineSource: 'first_row' }],
    },
    {
      id: 'tr-fold',
      name: 'Fold change',
      sourceId: 't-col',
      enabled: true,
      steps: [{ id: 's1', kind: 'fold_change', controlSource: 'first_column', log2Output: true }],
    },
    {
      id: 'tr-ddct',
      name: 'Livak fold change',
      sourceId: 't-qpcr',
      enabled: true,
      steps: [{ id: 's1', kind: 'ddCt', referenceGeneRowLabel: 'GAPDH', calibratorColumnId: 'veh', efficiency: 2, outputMode: 'fold_change' }],
    },
    {
      id: 'tr-prune',
      name: 'Rows 2-7',
      sourceId: 't-xy',
      enabled: true,
      steps: [{ id: 's1', kind: 'prune_rows', mode: 'range', startRow: 1, endRow: 7 }],
    },
    {
      id: 'tr-formula',
      name: 'Ratio column',
      sourceId: 't-col',
      enabled: true,
      steps: [{ id: 's1', kind: 'formula_col', outputColumnName: 'Ratio', expression: 'c3 / c1 + log(c2)' }],
    },
    {
      id: 'tr-clean',
      name: 'Outliers removed',
      sourceId: 't-col',
      enabled: true,
      steps: [{ id: 's1', kind: 'remove_outliers', method: 'grubbs', alpha: 0.05 }],
    },
    // A transform of a live-linked measurement table.
    { id: 'tr-iv-ln', name: 'I-V baseline', sourceId: 'tm-iv', enabled: true, steps: [{ id: 's1', kind: 'baseline_subtract', mode: 'subtract', baselineSource: 'first_row' }] },
    // Disabled transform: passes its source through.
    { id: 'tr-off', name: 'Disabled', sourceId: 't-grp', enabled: false, steps: [{ id: 's1', kind: 'log10', target: 'y' }] },
  ] as TransformNode[];

  const a = (id: string, sourceId: string, spec: AnalysisNode['spec'], enabled = true): AnalysisNode => ({ id, name: id, sourceId, enabled, spec });
  ws.analyses = [
    a('a-desc', 't-col', { kind: 'descriptive' }),
    a('a-desc-grp', 't-grp', { kind: 'descriptive', subcolumns: 'each' }),
    a('a-assump', 't-col', { kind: 'assumptions' }),
    a('a-out-rout', 't-col', { kind: 'outliers', method: 'rout', qPercent: 1 }),
    a('a-out-grubbs', 't-col', { kind: 'outliers', method: 'grubbs', alpha: 0.05 }),
    a('a-1s', 't-col', { kind: 'one_sample_test', method: 'one_sample_t', hypotheticalMean: 10 }),
    a('a-1s-w', 't-col', { kind: 'one_sample_test', method: 'wilcoxon_signed_rank', hypotheticalMean: 10 }),
    a('a-2s-welch', 't-col', { kind: 'two_sample_test', method: 'welch_t', groupAId: 'c1', groupBId: 'c3' }),
    a('a-2s-student', 't-col', { kind: 'two_sample_test', method: 'student_t', groupAId: 'c1', groupBId: 'c2', descriptives: true }),
    a('a-2s-paired', 't-col', { kind: 'two_sample_test', method: 'paired_t', groupAId: 'c1', groupBId: 'c3' }),
    a('a-2s-mw', 't-col', { kind: 'two_sample_test', method: 'mann_whitney', groupAId: 'c1', groupBId: 'c3' }),
    a('a-2s-wsr', 't-col', { kind: 'two_sample_test', method: 'wilcoxon_signed_rank', groupAId: 'c1', groupBId: 'c3' }),
    a('a-2s-ks', 't-col', { kind: 'two_sample_test', method: 'kolmogorov_smirnov', groupAId: 'c1', groupBId: 'c3' }),
    a('a-1w', 't-col', { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'tukey' }, linearTrend: true, equalSdTests: true }),
    a('a-1w-welch', 't-col', { kind: 'one_way_anova', method: 'welch', postHoc: { method: 'games_howell' } }),
    a('a-1w-bf', 't-col', { kind: 'one_way_anova', method: 'brown_forsythe', postHoc: { method: 'dunnett_t3' } }),
    a('a-1w-rm', 't-col', { kind: 'one_way_anova', method: 'rm_one_way', postHoc: { method: 'holm_sidak' } }),
    a('a-1w-kw', 't-col', { kind: 'one_way_anova', method: 'kruskal_wallis', postHoc: { method: 'dunn' } }),
    a('a-1w-fr', 't-col', { kind: 'one_way_anova', method: 'friedman', postHoc: { method: 'dunn' } }),
    a('a-1w-ln', 'tr-ln', { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'dunnett', family: 'vs_control', controlGroupId: 'c1' } }),
    a('a-2w', 't-grp', { kind: 'two_way_anova', method: 'ordinary_type3', postHoc: { method: 'sidak', family: 'within_rows' } }),
    a('a-2w-rm', 't-grp', { kind: 'two_way_anova', method: 'rm_column' }),
    a('a-2w-rmrow', 't-grp', { kind: 'two_way_anova', method: 'rm_row' }),
    a('a-2w-rmboth', 't-grp', { kind: 'two_way_anova', method: 'rm_both' }),
    a('a-mtt', 't-grp', { kind: 'multiple_t_tests', correction: 'holm_sidak' }),
    a('a-reml', 't-col', { kind: 'reml_mixed', design: 'one_way_rm' }),
    a('a-reml-2w', 't-grp', { kind: 'reml_mixed', design: 'two_way_rm_column' }),
    a('a-nst', 't-nst', { kind: 'nested_model', method: 'nested_t' }),
    a('a-nst-aov', 't-nst', { kind: 'nested_model', method: 'nested_one_way_anova' }),
    a('a-cont', 't-cont', { kind: 'contingency', method: 'fisher_exact' }),
    a('a-cont-chi', 't-cont', { kind: 'contingency', method: 'chi_square', yatesCorrection: true }),
    a('a-surv', 't-surv', { kind: 'survival', comparisonTest: 'log_rank', reportBothTests: true }),
    a('a-roc', 't-col', { kind: 'roc', controlColumnId: 'c1', caseColumnId: 'c3' }),
    a('a-corr', 't-mv', { kind: 'correlation', method: 'pearson' }),
    a('a-corr-sp', 't-mv', { kind: 'correlation', method: 'spearman', correction: 'holm_sidak' }),
    a('a-pca', 't-mv', { kind: 'pca', standardize: true, groupColumnId: 'grp' }),
    a('a-nl', 'tr-logx', { kind: 'nonlinear_regression', equationId: 'log_inhibitor_4pl', ciMethod: 'profile_likelihood' }),
    a('a-nl-norm', 'tr-norm', { kind: 'nonlinear_regression', equationId: 'log_inhibitor_3pl', ciMethod: 'asymptotic' }),
    a('a-nl-rout', 'tr-logx', { kind: 'nonlinear_regression', equationId: 'log_inhibitor_4pl', ciMethod: 'asymptotic', routQPercent: 1, robustLoss: 'lorentzian' } as AnalysisNode['spec']),
    a('a-nl-cmp', 'tr-logx', {
      kind: 'nonlinear_regression',
      equationId: 'log_inhibitor_4pl',
      ciMethod: 'asymptotic',
      compareWith: { mode: 'shared_parameters', sharedParams: ['LogIC50'], method: 'extra_ss_f' },
    }),
    a('a-lin', 't-line', {
      kind: 'nonlinear_regression',
      equationId: 'linear',
      ciMethod: 'asymptotic',
      interpolateUnknowns: { direction: 'x_from_y', values: [5, 9] },
    }),
    a('a-lin-base', 'tr-base', { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' }),
    a('a-custom', 't-line', { kind: 'nonlinear_regression', equationId: 'custom', customExpression: 'Y = m * X + b', ciMethod: 'asymptotic' } as AnalysisNode['spec']),
    a('a-trace-t', 'tm-cell', { kind: 'two_sample_test', method: 'welch_t' }),
    a('a-trace-desc', 'tm-sweep', { kind: 'descriptive' }),
    a('a-clean-desc', 'tr-clean', { kind: 'descriptive' }),
    a('a-fold-desc', 'tr-fold', { kind: 'descriptive' }),
    a('a-ddct-desc', 'tr-ddct', { kind: 'descriptive' }),
    a('a-formula-desc', 'tr-formula', { kind: 'descriptive' }),
    a('a-prune-nl', 'tr-prune', { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic' }),
    // Fails on purpose (wrong table kind): errors must be reported identically with and without sharing.
    a('a-bad', 't-col', { kind: 'survival', comparisonTest: 'log_rank' }),
    // Points at a source that does not exist.
    a('a-missing', 't-none', { kind: 'descriptive' }),
    // Disabled: never evaluated.
    a('a-disabled', 't-col', { kind: 'descriptive' }, false),
  ];

  ws.plots = [
    createDefaultPlotSpec({ id: 'p-col', name: 'Groups', sourceId: 't-col', kind: 'column', representation: 'bar_only', analysisIds: ['a-1w'] }),
    createDefaultPlotSpec({ id: 'p-xy', name: 'Dose response', sourceId: 'tr-logx', kind: 'xy', analysisIds: ['a-nl'] }),
    createDefaultPlotSpec({ id: 'p-grp', name: 'Factorial', sourceId: 't-grp', kind: 'grouped', analysisIds: ['a-2w'] }),
    createDefaultPlotSpec({ id: 'p-surv', name: 'Survival', sourceId: 't-surv', kind: 'survival', analysisIds: ['a-surv'] }),
    createDefaultPlotSpec({ id: 'p-line', name: 'Standard curve', sourceId: 't-line', kind: 'xy', analysisIds: ['a-lin'] }),
    createDefaultPlotSpec({ id: 'p-nst', name: 'Nested', sourceId: 't-nst', kind: 'nested', analysisIds: ['a-nst'] }),
    createDefaultPlotSpec({ id: 'p-iv', name: 'I-V', sourceId: 'tm-iv', kind: 'xy' }),
  ];
  ws.layouts = [
    {
      ...createDefaultLayoutSpec({ id: 'l-1', name: 'Figure 1' }),
      panels: ['p-col', 'p-xy', 'p-grp', 'p-surv'].map((plotId, i) => ({
        id: `panel-${i + 1}`,
        plotId,
        xMm: 4 + (i % 2) * 88,
        yMm: 4 + Math.floor(i / 2) * 70,
        widthMm: 84,
        heightMm: 66,
      })),
    },
  ];
  return ws;
}

const evalFresh = (ws: SigCurveWorkspace): WorkspaceEvaluationResult => evaluateWorkspace(ws, { now: NOW, generateMethods: true });

/** Compare everything a caller can observe from an evaluation. */
function expectSameEvaluation(shared: WorkspaceEvaluationResult, fresh: WorkspaceEvaluationResult, label: string) {
  expect(shared.errors, `${label}: errors`).toEqual(fresh.errors);
  expect(Object.keys(shared.snapshot.results).sort(), `${label}: result ids`).toEqual(Object.keys(fresh.snapshot.results).sort());
  for (const id of Object.keys(fresh.snapshot.results)) {
    expect(shared.snapshot.results[id], `${label}: result ${id}`).toEqual(fresh.snapshot.results[id]);
  }
  expect(Object.keys(shared.snapshot.derivedTables).sort(), `${label}: derived ids`).toEqual(Object.keys(fresh.snapshot.derivedTables).sort());
  expect(shared.snapshot.derivedTables, `${label}: derived tables`).toEqual(fresh.snapshot.derivedTables);
  expect(Object.keys(shared.resolvedTables).sort(), `${label}: resolved ids`).toEqual(Object.keys(fresh.resolvedTables).sort());
  expect(shared.resolvedTables, `${label}: resolved tables`).toEqual(fresh.resolvedTables);
  expect(shared.snapshot.diagnostics, `${label}: diagnostics`).toEqual(fresh.snapshot.diagnostics);
  expect(shared.snapshot.methodsParagraphs, `${label}: methods`).toEqual(fresh.snapshot.methodsParagraphs);
}

const FROZEN_WRITE = /read[- ]only|not extensible|Cannot (assign|add|delete|define)|frozen/i;

function expectNoFrozenWriteErrors(errors: Readonly<Record<string, string>>, label: string) {
  for (const [id, msg] of Object.entries(errors)) {
    expect(msg, `${label}: ${id} failed by writing into a shared object`).not.toMatch(FROZEN_WRITE);
  }
}

const replaceTable = (ws: SigCurveWorkspace, id: string, fn: (t: DataTable) => DataTable): SigCurveWorkspace => ({
  ...ws,
  tables: ws.tables.map((t) => (t.id === id ? fn(t) : t)),
});

interface EditStep {
  label: string;
  /** Immutable edit, as the store makes them. */
  edit: (ws: SigCurveWorkspace) => SigCurveWorkspace;
  /** Dirty ids the store would send; `undefined` = full recalculation. */
  dirty: string[] | undefined;
}

const EDIT_SEQUENCE: EditStep[] = [
  {
    label: 'edit one cell of the column table',
    edit: (ws) =>
      replaceTable(ws, 't-col', (t) => {
        const c = t as ColumnTable;
        return { ...c, columns: c.columns.map((x) => (x.id === 'c1' ? { ...x, values: x.values.map((v, i) => (i === 0 ? 10.9 : v)) } : x)) };
      }),
    dirty: ['t-col'],
  },
  {
    label: 'plot styling only (empty dirty list)',
    edit: (ws) => ({ ...ws, plots: ws.plots.map((p) => (p.id === 'p-col' ? { ...p, representation: 'points_mean_sd', errorBar: 'sem' } : p)) as PlotSpec[] }),
    dirty: [],
  },
  {
    label: 'exclude a value of the XY table',
    edit: (ws) =>
      replaceTable(ws, 't-xy', (t) => ({
        ...t,
        exclusions: [
          ...t.exclusions,
          { id: 'ex-2', cellRef: { columnId: 'drug2', subcolumnIndex: 1, rowIndex: 0 }, active: true, source: 'manual', reason: 'Edge well', timestamp: NOW },
        ],
      })),
    dirty: ['t-xy'],
  },
  {
    label: 'switch an exclusion off again',
    edit: (ws) => replaceTable(ws, 't-xy', (t) => ({ ...t, exclusions: t.exclusions.map((e) => (e.id === 'ex-2' ? { ...e, active: false } : e)) })),
    dirty: ['t-xy'],
  },
  {
    label: 'change a transform step (normalise to a fraction)',
    edit: (ws) => ({
      ...ws,
      transforms: ws.transforms.map((t) =>
        t.id === 'tr-norm'
          ? { ...t, steps: [{ id: 's1', kind: 'normalize_0_100', zeroDef: 'smallest_overall', hundredDef: 'largest_overall', outputScale: 'fraction' }] }
          : t,
      ) as TransformNode[],
    }),
    dirty: ['tr-norm'],
  },
  {
    label: 'change a formula column',
    edit: (ws) => ({
      ...ws,
      transforms: ws.transforms.map((t) =>
        t.id === 'tr-formula' ? { ...t, steps: [{ id: 's1', kind: 'formula_col', outputColumnName: 'Diff', expression: 'c3 - c1' }] } : t,
      ) as TransformNode[],
    }),
    dirty: ['tr-formula'],
  },
  {
    label: 'change an analysis (Tukey to Bonferroni)',
    edit: (ws) => ({
      ...ws,
      analyses: ws.analyses.map((n) => (n.id === 'a-1w' ? { ...n, spec: { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'bonferroni' } } } : n)) as AnalysisNode[],
    }),
    dirty: ['a-1w'],
  },
  {
    label: 'switch an analysis off',
    edit: (ws) => ({ ...ws, analyses: ws.analyses.map((n) => (n.id === 'a-pca' ? { ...n, enabled: false } : n)) }),
    dirty: ['a-pca'],
  },
  {
    label: 'switch it on again',
    edit: (ws) => ({ ...ws, analyses: ws.analyses.map((n) => (n.id === 'a-pca' ? { ...n, enabled: true } : n)) }),
    dirty: ['a-pca'],
  },
  {
    label: 'edit the grouped table and the survival table together',
    edit: (ws) =>
      replaceTable(
        replaceTable(ws, 't-grp', (t) => {
          const g = t as GroupedTable;
          return { ...g, groups: g.groups.map((x) => (x.id === 'g-drg' ? { ...x, subcolumns: x.subcolumns.map((sc, i) => (i === 0 ? [15.4, 21.1, 18.6] : sc)) } : x)) };
        }),
        't-surv',
        (t) => {
          const s = t as SurvivalTable;
          return { ...s, arms: s.arms.map((x) => (x.id === 'a2' ? { ...x, times: [5, 9, 12, 15, 18, 26] } : x)) };
        },
      ),
    dirty: ['t-grp', 't-surv'],
  },
  {
    label: 'move a measurement cursor of a recording',
    edit: (ws) => ({ ...ws, traceSets: ws.traceSets!.map((s) => (s.id === 'ts1' ? { ...s, measure: { ...s.measure!, end: 40 } } : s)) }),
    dirty: ['ts1'],
  },
  {
    label: 'move a figure panel and restyle a graph in one commit (empty dirty list)',
    edit: (ws) => ({
      ...ws,
      plots: ws.plots.map((p) => (p.id === 'p-xy' ? { ...p, name: 'Dose response (renamed)' } : p)),
      layouts: ws.layouts.map((l) => ({ ...l, panels: l.panels.map((p, i) => (i === 0 ? { ...p, xMm: p.xMm + 3 } : p)) })),
    }),
    dirty: [],
  },
  {
    label: 'delete a table that has transforms and analyses (full recalculation)',
    edit: (ws) => ({
      ...ws,
      tables: ws.tables.filter((t) => t.id !== 't-qpcr'),
      transforms: ws.transforms.filter((t) => t.id !== 'tr-ddct'),
      analyses: ws.analyses.filter((n) => n.id !== 'a-ddct-desc'),
    }),
    dirty: undefined,
  },
  {
    label: 'edit the standard curve',
    edit: (ws) =>
      replaceTable(ws, 't-line', (t) => {
        const x = t as XYTable;
        return { ...x, series: x.series.map((s) => (s.id === 'std' ? { ...s, subcolumns: s.subcolumns.map((sc) => sc.map((v) => (typeof v === 'number' ? v * 1.5 : v))) } : s)) };
      }),
    dirty: ['t-line'],
  },
];

describe('evaluateWorkspace with shareImmutableInputs: shared objects are never written to', () => {
  it('builds a workspace where every analysis kind and transform step actually runs', () => {
    const ev = evalFresh(buildFullWorkspace());
    // Only the two analyses that are wrong on purpose fail.
    expect(Object.keys(ev.errors).sort()).toEqual(['a-bad', 'a-missing']);
    const kinds = new Set(Object.values(ev.snapshot.results).map((r) => r.kind));
    expect([...kinds].sort()).toEqual(
      [
        'assumptions',
        'contingency',
        'correlation',
        'descriptive',
        'multiple_t_tests',
        'nested_model',
        'nonlinear_regression',
        'one_sample_test',
        'one_way_anova',
        'outliers',
        'pca',
        'reml_mixed',
        'roc',
        'survival',
        'two_sample_test',
        'two_way_anova',
      ].sort(),
    );
    expect(Object.keys(ev.snapshot.derivedTables).sort()).toEqual(
      ['tm-cell', 'tm-iv', 'tm-sweep', 'tr-base', 'tr-clean', 'tr-ddct', 'tr-fold', 'tr-formula', 'tr-iv-ln', 'tr-ln', 'tr-logx', 'tr-norm', 'tr-off', 'tr-prune'].sort(),
    );
  });

  it('full evaluation of a deep-frozen workspace: no write, same output as a non-shared evaluation', () => {
    const ws = deepFreeze(buildFullWorkspace());
    const fresh = evalFresh(buildFullWorkspace());
    const shared = evaluateWorkspace(ws, { now: NOW, generateMethods: true, shareImmutableInputs: true });
    expectNoFrozenWriteErrors(shared.errors, 'full');
    expectSameEvaluation(shared, fresh, 'full');
    // Raw tables are the workspace's own objects; nothing else is.
    for (const t of ws.tables) expect(shared.resolvedTables[t.id]).toBe(t);
    for (const id of Object.keys(shared.snapshot.derivedTables)) {
      expect(ws.tables.includes(shared.resolvedTables[id]!)).toBe(false);
    }
  });

  it('a derived table never aliases arrays of its (shared) source table', () => {
    const ws = deepFreeze(buildFullWorkspace());
    const shared = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    const reachable = (root: unknown): Set<object> => {
      const out = new Set<object>();
      const walk = (v: unknown) => {
        if (v === null || typeof v !== 'object' || out.has(v as object)) return;
        out.add(v as object);
        if (ArrayBuffer.isView(v)) return;
        for (const k of Object.keys(v as object)) walk((v as Record<string, unknown>)[k]);
      };
      walk(root);
      return out;
    };
    const rawObjects = reachable(ws.tables);
    for (const [id, table] of Object.entries(shared.snapshot.derivedTables)) {
      for (const obj of reachable(table)) {
        expect(rawObjects.has(obj), `derived table ${id} shares an object with a raw table`).toBe(false);
      }
      // A derived table is new, so it is not frozen: it can be handed to code that owns it.
      expect(Object.isFrozen(table), `derived table ${id}`).toBe(false);
    }
  });

  it('incremental edit sequence on frozen inputs equals a from-scratch evaluation at every step', () => {
    let ws = deepFreeze(buildFullWorkspace());
    let prev = deepFreeze(evaluateWorkspace(ws, { now: NOW, generateMethods: true, shareImmutableInputs: true }).snapshot);

    for (const step of EDIT_SEQUENCE) {
      const before = structuredClone(prev);
      const next = deepFreeze(step.edit(ws));
      const shared = evaluateWorkspace(next, {
        now: NOW,
        generateMethods: true,
        shareImmutableInputs: true,
        ...(step.dirty ? { previousSnapshot: prev, dirtyNodeIds: step.dirty } : {}),
      });
      expectNoFrozenWriteErrors(shared.errors, step.label);
      // A from-scratch, non-shared evaluation of an unfrozen copy of the same project.
      const fresh = evalFresh(structuredClone(next));
      expectSameEvaluation(shared, fresh, step.label);
      // The previous snapshot was not changed by being reused.
      expect(prev, `${step.label}: previous snapshot changed`).toEqual(before);

      if (step.dirty) {
        // Reused results and tables are the previous objects themselves (that is the point).
        for (const id of shared.skippedAnalysisIds) expect(shared.snapshot.results[id]).toBe(prev.results[id]);
      }
      ws = next;
      prev = deepFreeze(shared.snapshot);
      deepFreeze(shared.resolvedTables);
    }
  });

  it('the same edit sequence with every step run as an empty-dirty or full pass after a full pass stays consistent', () => {
    // Guards the other direction: a snapshot produced with sharing can seed a non-shared run.
    let ws = buildFullWorkspace();
    let prev = evaluateWorkspace(deepFreeze(structuredClone(ws)), { now: NOW, shareImmutableInputs: true }).snapshot;
    for (const step of EDIT_SEQUENCE.slice(0, 6)) {
      ws = step.edit(ws);
      const viaShared = evaluateWorkspace(ws, { now: NOW, ...(step.dirty ? { previousSnapshot: prev, dirtyNodeIds: step.dirty } : {}) });
      expectSameEvaluation(viaShared, evalFresh(ws), step.label);
      prev = viaShared.snapshot;
    }
  });

  it('a reused result without a method signature is copied before the signature is added (the guard)', () => {
    const ws = deepFreeze(buildFullWorkspace());
    const first = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    // A snapshot from an older build: results carry no methodSignature.
    const legacyResults: Record<string, AnalysisResult> = {};
    for (const [id, r] of Object.entries(first.snapshot.results)) {
      const { methodSignature: _dropped, ...rest } = r;
      legacyResults[id] = rest as AnalysisResult;
    }
    const legacy: ComputedWorkspaceSnapshot = deepFreeze({ ...structuredClone(first.snapshot), results: legacyResults });
    const again = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true, previousSnapshot: legacy, dirtyNodeIds: [] });
    expect(again.errors).toEqual(first.errors);
    for (const id of Object.keys(first.snapshot.results)) {
      expect(again.snapshot.results[id]!.methodSignature, id).toEqual(first.snapshot.results[id]!.methodSignature);
      expect(again.snapshot.results[id], id).not.toBe(legacy.results[id]);
      expect(legacy.results[id]!.methodSignature, `${id}: legacy snapshot was written to`).toBeUndefined();
    }
    expectSameEvaluation(again, evalFresh(buildFullWorkspace()), 'legacy snapshot');
  });

  it('guardrails and Methods text read shared results and tables without writing', () => {
    const ws = deepFreeze(buildFullWorkspace());
    const ev = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    deepFreeze(ev.snapshot);
    deepFreeze(ev.resolvedTables);
    expect(() => evaluateGuardrails({ workspace: ws, resolvedTables: ev.resolvedTables, results: ev.snapshot.results })).not.toThrow();
    expect(() => generateWorkspaceMethodsSection(ws, ev.snapshot.results, ev.resolvedTables)).not.toThrow();
    expect(evaluateGuardrails({ workspace: ws, resolvedTables: ev.resolvedTables, results: ev.snapshot.results })).toEqual(ev.snapshot.diagnostics);
  });

  it('graphs and figures draw from frozen tables and results without writing', () => {
    const ws = deepFreeze(buildFullWorkspace());
    const ev = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    deepFreeze(ev.snapshot);
    deepFreeze(ev.resolvedTables);
    const unfrozen = buildFullWorkspace();
    const plain = evalFresh(unfrozen);
    for (const plot of ws.plots) {
      const table = ev.resolvedTables[plot.sourceId]!;
      const scene = buildPlotScene(plot, table, plotResults(plot, ws.analyses, ev.snapshot.results));
      const plainPlot = unfrozen.plots.find((p) => p.id === plot.id)!;
      const expected = buildPlotScene(plainPlot, plain.resolvedTables[plot.sourceId]!, plotResults(plainPlot, unfrozen.analyses, plain.snapshot.results));
      expect(scene, `graph ${plot.id}`).toEqual(expected);
    }
    // Figures read the snapshot through the workspace, as the app passes it.
    const frozenWs = deepFreeze({ ...ws, computedSnapshot: ev.snapshot });
    const plainWs = { ...unfrozen, computedSnapshot: plain.snapshot };
    for (const layout of frozenWs.layouts) {
      const expected = buildLayoutScene(plainWs.layouts.find((l) => l.id === layout.id)!, plainWs);
      expect(buildLayoutScene(layout, frozenWs), `figure ${layout.id}`).toEqual(expected);
    }
  });
});

describe('what crosses back from the compute worker', () => {
  it('every resolved table is either a raw workspace table or in snapshot.derivedTables', () => {
    const ws = buildFullWorkspace();
    const ev = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    const rawIds = new Set(ws.tables.map((t) => t.id));
    for (const id of Object.keys(ev.resolvedTables)) {
      expect(rawIds.has(id) || id in ev.snapshot.derivedTables, `resolved table ${id} would be lost`).toBe(true);
    }
    // Rebuilding the map on the main thread from the reply (as computeClient does) gives the old map.
    const reply = structuredClone({ snapshot: ev.snapshot });
    const rebuilt = { ...Object.fromEntries(ws.tables.map((t) => [t.id, t])), ...reply.snapshot.derivedTables };
    const before = evalFresh(ws).resolvedTables; // what the worker used to post
    expect(Object.keys(rebuilt).sort()).toEqual(Object.keys(before).sort());
    expect(rebuilt).toEqual(before);
  });

  it('a transform or measurement whose id equals a raw table id resolves the same way in both maps', () => {
    // The evaluator lets a derived table replace a raw one of the same id; the rebuilt map must agree.
    const ws = buildFullWorkspace();
    ws.transforms = [...ws.transforms, { id: 't-cont', name: 'Shadow', sourceId: 't-col', enabled: true, steps: [{ id: 's1', kind: 'ln', target: 'y' }] }];
    const ev = evaluateWorkspace(ws, { now: NOW, shareImmutableInputs: true });
    const rebuilt: Record<string, DataTable> = { ...Object.fromEntries(ws.tables.map((t) => [t.id, t])), ...structuredClone(ev.snapshot.derivedTables) };
    expect(rebuilt).toEqual(ev.resolvedTables);
  });
});
