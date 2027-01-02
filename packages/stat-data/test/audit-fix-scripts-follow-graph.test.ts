/**
 * An exported R or Python script draws the graph as it is in the project, and runs the analyses that graph
 * shows: never one it does not show, and never another one in its place.
 *
 * The first part reads the scripts and runs everywhere. The second part runs them in Python and in R, where
 * those are installed, and compares what they drew and worked out with the project.
 *
 * All numbers and names are made up.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { evaluateWorkspace, tQuantile } from '@sigcurve/stat-core';
import {
  createDefaultPlotSpec,
  createEmptyWorkspace,
  type AnalysisNode,
  type DataTable,
  type PlotSpec,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core/schema';
import { ejectToPythonScript } from '../src/export/eject-python.js';
import { ejectToRScript } from '../src/export/eject-r.js';
import { exportGraphScript } from '../src/export/script-export.js';
import { createClinicalContingencyWorkspace, createKaplanMeierWorkspace, createNestedSuperPlotWorkspace } from '../src/index.js';
import { PYTHON, RSCRIPT, runScripts, type DrawnByScript } from './script-runner.js';

const X = [-9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5];
const wobble = [0.8, -1.1, 0.4, 1.3, -0.7, 0.2, -1.4, 0.9, -0.3];
const sigmoid = (top: number, middle: number) => [0, 3, 6].map((shift) => X.map((x, i) => Number((4 + (top - 4) / (1 + 10 ** (middle - x)) + wobble[(i + shift) % 9]!).toFixed(3))));

const excluded = (columnId: string, subcolumnIndex: number, rowIndex: number) => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active: true,
  source: 'manual' as const,
  reason: 'bubble',
  timestamp: '2026-01-01T00:00:00.000Z',
});

const dose = {
  id: 't',
  kind: 'xy',
  name: 'Dose',
  xFormat: 'numbers',
  xTitle: 'log dose',
  yTitle: 'Response',
  xValues: X,
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions: [excluded('a', 1, 4)],
  series: [
    { id: 'a', name: 'Alpha', subcolumns: sigmoid(95, -7) },
    { id: 'b', name: 'Beta', subcolumns: sigmoid(70, -6.4) },
  ],
} as unknown as Extract<DataTable, { kind: 'xy' }>;
dose.series[0]!.subcolumns[1]![4] = 300; // left out

const entered = {
  ...dose,
  subcolumnFormat: 'mean_sem_n',
  exclusions: [],
  series: [{ id: 'a', name: 'Alpha', subcolumns: [[5, 9, 20, 41, 62, 78, 88, 92, 94], [1, 1.5, 2, 2.5, 3, 2.5, 2, 1.5, 1], X.map(() => 4)] }],
} as unknown as DataTable;

const groups = {
  id: 't',
  kind: 'column',
  name: 'Groups',
  yTitle: 'Current',
  exclusions: [excluded('g1', 0, 3)],
  columns: [
    { id: 'g0', name: 'Control', values: [10.1, 12.4, 11.2, 13.9, 12.7, 10.8] },
    { id: 'g1', name: 'Drug', values: [15.2, 18.1, 16.4, 60, 17.7, 14.9] },
    { id: 'g2', name: 'Wash', values: [11.3, 12.8, 10.6, 13.1, 14.2, 12.2] },
  ],
} as unknown as Extract<DataTable, { kind: 'column' }>;

const graph = (kind: PlotSpec['kind'], sourceId: string, more: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'g', name: 'Graph', kind, sourceId }),
  analysisIds: [],
  ownAnalyses: true,
  errorBar: 'sd',
  ...more,
});
const run = (spec: unknown, id = 'an', name = 'Test'): AnalysisNode => ({ id, name, enabled: true, sourceId: 't', spec }) as unknown as AnalysisNode;
const project = (table: DataTable, plots: PlotSpec[], analyses: AnalysisNode[] = []): SigCurveWorkspace => {
  const ws = { ...createEmptyWorkspace({ id: 'ws', name: 'Scripts', now: '2026-01-01T00:00:00.000Z' }), tables: [table], plots, analyses: analyses.map((a) => ({ ...a, sourceId: table.id })) };
  return { ...ws, computedSnapshot: evaluateWorkspace(ws).snapshot };
};
const both = (ws: SigCurveWorkspace, plotId = 'g') => ({ python: ejectToPythonScript(ws, { plotId }), r: ejectToRScript(ws, { plotId }) });

/** What a test or a fit needs in either language. */
const ANY_ANALYSIS = /curve_fit|least_squares\(|ttest|f_oneway|kruskal|mannwhitney|logrank|fisher|chi2_contingency|\bnls\(|drc::|t\.test\(|aov\(|oneway\.test\(|lmer\(|survdiff\(|wilcox|\blm\(/;

const fit = run({ kind: 'nonlinear_regression', equationId: 'log_agonist_4pl', alpha: 0.05, weighting: 'none' }, 'fit', 'Curve fit');
const anova = run({ kind: 'one_way_anova', method: 'ordinary', alpha: 0.05 }, 'anova', 'Groups compared');
const ttest = run({ kind: 'two_sample_test', method: 'welch_t', alpha: 0.05, columnIds: ['g0', 'g1'] }, 'welch', 'Control and drug');

describe('a graph that shows no analysis', () => {
  const own = (ws: SigCurveWorkspace): SigCurveWorkspace => ({ ...ws, analyses: [], plots: [{ ...ws.plots.find((p) => p.sourceId === ws.tables[0]!.id)!, id: 'g', analysisIds: [], ownAnalyses: true }] });
  const cases: [string, SigCurveWorkspace][] = [
    ['XY', project(dose, [graph('xy', 't')])],
    ['column', project(groups, [graph('column', 't')])],
    ['survival', own(createKaplanMeierWorkspace())],
    ['contingency', own(createClinicalContingencyWorkspace())],
    ['nested', own(createNestedSuperPlotWorkspace())],
  ];
  it.each(cases)('%s data: the script runs none and says so', (_, ws) => {
    for (const code of Object.values(both(ws))) {
      expect(code).toContain('# Analysis: none (the graph shows none)');
      expect(code).not.toMatch(ANY_ANALYSIS);
      expect(code).not.toContain('NOT INCLUDED');
      expect(code).not.toContain('Method Provenance');
    }
  });

  it('is not given the analysis that another graph of the same table shows', () => {
    const ws = project(groups, [graph('column', 't', { id: 'tested', analysisIds: ['anova'] }), graph('column', 't')], [anova]);
    const plain = both(ws);
    const tested = both(ws, 'tested');
    for (const language of ['python', 'r'] as const) {
      expect(plain[language]).not.toMatch(ANY_ANALYSIS);
      expect(plain[language]).not.toContain('Groups compared');
      expect(tested[language]).toContain('# Analysis: Groups compared (one_way_anova)');
      expect(tested[language]).toMatch(ANY_ANALYSIS);
    }
  });

  it('draws a line that joins the points as such, not as a fit', () => {
    const { python, r } = both(project(dose, [graph('xy', 't', { xy: { connect: true } as PlotSpec['xy'] })], [fit]));
    for (const code of [python, r]) expect(code).not.toMatch(ANY_ANALYSIS);
    expect(python).toContain('"connected": True');
    expect(r).toContain('connected = c(TRUE, TRUE)');
  });
});

describe('an analysis that a script cannot run', () => {
  it('is named with the reason, and nothing else runs in its place', () => {
    const friedman = run({ kind: 'one_way_anova', method: 'friedman', alpha: 0.05 }, 'fr', 'Friedman of groups');
    const ws = project({ ...groups, exclusions: [] } as DataTable, [graph('column', 't', { analysisIds: ['fr'] })], [friedman]);
    for (const language of ['python', 'r'] as const) {
      const { code, notIncluded } = exportGraphScript(ws, { plotId: 'g' }, language);
      expect(notIncluded).toHaveLength(1);
      expect(notIncluded[0]).toContain('Friedman of groups');
      expect(code).toContain(`# NOT INCLUDED: ${notIncluded[0]}`);
      expect(code).not.toMatch(ANY_ANALYSIS);
    }
  });

  it('leaves the others that the graph shows in the script', () => {
    const friedman = run({ kind: 'one_way_anova', method: 'friedman', alpha: 0.05 }, 'fr', 'Friedman of groups');
    const ws = project({ ...groups, exclusions: [] } as DataTable, [graph('column', 't', { analysisIds: ['fr', 'welch'] })], [friedman, ttest]);
    const { python, r } = both(ws);
    expect(python).toMatch(/ttest_ind/);
    expect(r).toMatch(/t\.test\(/);
    for (const code of [python, r]) expect(code).toContain('Friedman of groups');
  });
});

describe('labels', () => {
  it('keep their small and italic characters', () => {
    const table = { ...groups, yTitle: '𝘒_{a,EFF}', columns: groups.columns.map((c, i) => (i === 1 ? { ...c, name: 'Site_{1-40}' } : c)) } as DataTable;
    const { python, r } = both(project(table, [graph('column', 't', { yAxis: { title: '𝘒_{a,EFF}', scale: 'linear' } })]));
    expect(python).toContain('ax.set_ylabel("$\\\\mathit{K}$$_{a{,}EFF}$")');
    expect(python).toContain('"label": "Site$_{1{-}40}$"');
    expect(r).toContain('y = expression(italic("K")["a,EFF"])');
    expect(r).toContain('"Site"["1-40"]');
  });

  it('are plain text where they have none, whatever they hold', () => {
    const { python, r } = both(project(groups, [graph('column', 't', { yAxis: { title: 'Cost ($) of 50% "best"_case', scale: 'linear' } })]));
    expect(python).toContain('ax.set_ylabel("Cost (\\\\$) of 50% \\"best\\"_case")');
    expect(r).toContain('y = "Cost ($) of 50% \\"best\\"_case"');
  });
});

// ---------------------------------------------------------------------------------------------------------
// The same scripts, run.

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: readonly number[]) => Math.sqrt(v.reduce((a, b) => a + (b - mean(v)) ** 2, 0) / (v.length - 1));
const half = (v: readonly number[], kind: string) => (kind === 'sd' ? sd(v) : (sd(v) / Math.sqrt(v.length)) * (kind === 'ci95' ? tQuantile(0.975, v.length - 1) : 1));
const kept = (values: readonly number[], left: number[] = []) => values.filter((_, i) => !left.includes(i));

const sortedEnds = (d: DrawnByScript) => d.bars.flatMap((b) => [b.to]).sort((a, b) => a - b);
function expectNumbers(got: readonly number[], want: readonly number[], what: string): void {
  expect(got.length, `${what}: how many`).toBe(want.length);
  const w = [...want].sort((a, b) => a - b);
  [...got].sort((a, b) => a - b).forEach((v, i) => expect(Math.abs(v - w[i]!), `${what}: ${v} for ${w[i]}`).toBeLessThan(1e-6 * Math.max(1, Math.abs(w[i]!))));
}

const ERRORS = ['sd', 'sem', 'ci95', 'none'] as const;
const wide = { scale: 'linear' as const, min: -50, max: 320, title: '' };
const runs: Record<string, SigCurveWorkspace> = {
  ...Object.fromEntries(ERRORS.map((e) => [`xy-${e}`, project(dose, [graph('xy', 't', { errorBar: e, yAxis: wide, xy: { points: 'mean' } as PlotSpec['xy'] })])])),
  ...Object.fromEntries(ERRORS.map((e) => [`groups-${e}`, project(groups, [graph('column', 't', { errorBar: e, yAxis: wide, representation: e === 'sem' ? 'points_mean_sem' : 'points_mean_sd' })])])),
  joined: project(dose, [graph('xy', 't', { yAxis: wide, xy: { connect: true, points: 'mean' } as PlotSpec['xy'] })]),
  hidden: project(dose, [graph('xy', 't', { yAxis: wide, xy: { points: 'mean' } as PlotSpec['xy'], seriesStyles: [{ seriesId: 'b', visible: false }] as unknown as PlotSpec['seriesStyles'] })]),
  entered: project(entered, [graph('xy', 't', { errorBar: 'sem', yAxis: wide })]),
  fitted: project(dose, [graph('xy', 't', { analysisIds: ['fit'], yAxis: wide, xy: { points: 'mean' } as PlotSpec['xy'] })], [fit]),
  shared: project(groups, [graph('column', 't', { id: 'tested', analysisIds: ['welch'] }), graph('column', 't', { yAxis: wide })], [ttest]),
  tested: project(groups, [graph('column', 't', { analysisIds: ['welch'], yAxis: wide })], [ttest]),
};

describe.each([['python', PYTHON], ['r', RSCRIPT]] as const)('run in %s', (language, program) => {
  const code = Object.fromEntries(Object.entries(runs).map(([name, ws]) => [name, both(ws)[language]]));
  let drawn: Record<string, DrawnByScript> | undefined;
  const of = (name: string): DrawnByScript => (drawn ??= runScripts(language, code))[name]!;
  const parity = (name: string) => {
    const line = of(name).stdout.split(/\r?\n/).find((l) => l.includes('SIGCURVE_PARITY_JSON'));
    return line ? (JSON.parse(line.slice(line.indexOf('{'), line.lastIndexOf('}') + 1).replaceAll('\\"', '"')) as Record<string, any>) : undefined;
  };
  const crosses = language === 'python' ? 'x' : '4';
  const marks = (name: string) => of(name).points.filter((p) => p.shape !== crosses);

  const alpha = X.map((_, r) => kept(dose.series[0]!.subcolumns.map((s) => s[r] as number), r === 4 ? [1] : []));
  const beta = X.map((_, r) => dose.series[1]!.subcolumns.map((s) => s[r] as number));
  const columns = groups.columns.map((c, i) => kept(c.values as number[], i === 1 ? [3] : []));

  describe.skipIf(!program)('with the program installed', () => {
    // all scripts of one language are run once, before the first test that needs them
    beforeAll(() => void (drawn ??= runScripts(language, code)), 240_000);

    it.each(ERRORS)('XY data without a fit: means without the value left out, error bars %s', (kind) => {
      const name = `xy-${kind}`;
      const rows = [...alpha, ...beta];
      const means = marks(name).filter((p) => rows.some((v) => Math.abs(mean(v) - p.y) < 1e-6));
      expect(new Set(means.map((p) => `${p.x} ${p.y.toFixed(6)}`)).size).toBe(rows.length);
      if (kind === 'none') expect(of(name).bars).toEqual([]);
      else expectNumbers(sortedEnds(of(name)), rows.flatMap((v) => [mean(v) - half(v, kind), mean(v) + half(v, kind)]), name);
      expect(of(name).lines, 'no line').toEqual([]);
      expect(parity(name), 'no analysis').toBeUndefined();
    });

    it.each(ERRORS)('groups: every value, and error bars %s', (kind) => {
      const name = `groups-${kind}`;
      expectNumbers(marks(name).map((p) => p.y), columns.flat(), `${name} values`);
      if (kind === 'none') expect(of(name).bars).toEqual([]);
      else expectNumbers(sortedEnds(of(name)), columns.flatMap((v) => [mean(v) - half(v, kind), mean(v) + half(v, kind)]), name);
      expect(parity(name)).toBeUndefined();
    });

    it('a line that joins the points goes through the means', () => {
      const lines = of('joined').lines;
      expect(lines).toHaveLength(2);
      expectNumbers(lines.flatMap((l) => l.y), [...alpha, ...beta].map(mean), 'line');
      expect(parity('joined')).toBeUndefined();
    });

    it('a data set hidden on the graph is not drawn', () => {
      expectNumbers(sortedEnds(of('hidden')), alpha.flatMap((v) => [mean(v) - sd(v), mean(v) + sd(v)]), 'hidden');
    });

    it('a summary table keeps the means and errors that were typed', () => {
      const [means, errors] = (entered as typeof dose).series[0]!.subcolumns as number[][];
      expectNumbers(sortedEnds(of('entered')), means!.flatMap((m, i) => [m - errors![i]!, m + errors![i]!]), 'entered');
    });

    it('a fit the graph shows is run on the same values, and drawn', () => {
      const result = runs.fitted!.computedSnapshot!.results.fit as any;
      const got = parity('fitted')!;
      expect(got.analysisKind).toBe('nonlinear_regression');
      const text = JSON.stringify(got);
      for (const f of result.fits) {
        const ec50 = f.parameters.find((p: any) => p.name === 'LogEC50').value as number;
        const near = (text.match(/-?\d+\.\d+/g) ?? []).map(Number).some((v) => Math.abs(v - ec50) < 1e-4);
        expect(near, `LogEC50 ${ec50} in ${text.slice(0, 300)}`).toBe(true);
      }
      expect(of('fitted').lines).toHaveLength(2);
    });

    it('of two graphs of one table, only the one that shows the test runs it', () => {
      expect(parity('shared')).toBeUndefined();
      const got = parity('tested')!;
      const want = runs.tested!.computedSnapshot!.results.welch as any;
      expect(Math.abs(got.pValue - want.pValue)).toBeLessThan(1e-9);
      expect(Math.abs(Math.abs(got.df) - want.df)).toBeLessThan(1e-6);
    });
  });
});
