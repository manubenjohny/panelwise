/**
 * An excluded X value leaves its whole row out of Grouped analyses on an XY table (F6), the same as
 * it does in a curve fit: the result equals that of the table with the row deleted.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  xyTableAsGrouped,
  type AnalysisSpec,
  type CellExclusion,
  type MultipleTTestsResult,
  type RemlMixedResult,
  type TwoWayAnovaResult,
  type XYTable,
} from '../src/index.js';

const exclude = (columnId: string, subcolumnIndex: number, rowIndex: number, active = true): CellExclusion => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

// Four doses, two data sets, three replicates. Row 2 (dose 1) is the one masked or deleted.
const X = [0, 1, 10, 100];
const SET_A = [
  [10.2, 31.0, 14.9, 20.3],
  [11.9, 35.5, 16.2, 22.8],
  [11.1, 28.4, 17.4, 19.6],
];
const SET_B = [
  [12.8, 9.1, 19.7, 30.2],
  [14.6, 7.4, 21.9, 27.1],
  [13.9, 10.8, 20.6, 33.5],
];

const table = (rows: number[], exclusions: CellExclusion[] = []): XYTable => ({
  id: 'xy',
  name: 'Made-up doses',
  kind: 'xy',
  xTitle: 'Dose',
  xFormat: 'numbers',
  xValues: rows.map((r) => X[r]!),
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions,
  series: [
    { id: 'a', name: 'Set A', subcolumns: SET_A.map((sc) => rows.map((r) => sc[r]!)) },
    { id: 'b', name: 'Set B', subcolumns: SET_B.map((sc) => rows.map((r) => sc[r]!)) },
  ],
});

const ALL = [0, 1, 2, 3];
const masked = (extra: CellExclusion[] = []) => table(ALL, [exclude('__x__', 0, 1), ...extra]);
const deleted = (extra: CellExclusion[] = []) => table([0, 2, 3], extra);

const run = <R>(spec: AnalysisSpec, t: XYTable) =>
  evaluateAnalysisNode({ id: 'an', name: 'x', sourceId: t.id, spec, enabled: true }, t) as R;

const effects = (r: TwoWayAnovaResult) =>
  r.effects.map((e) => ({ source: e.source, ss: e.ss, df: e.df, f: e.f, p: e.pValue }));
const effect = (r: TwoWayAnovaResult, source: string) => r.effects.find((e) => e.source === source)!;

describe('F6: an XY row with an excluded X adds nothing to a Grouped analysis', () => {
  it('the grouped view keeps the row in place but empty', () => {
    const view = xyTableAsGrouped(masked());
    expect(view.rowLabels).toEqual(['0', '', '10', '100']);
    for (const g of view.groups) {
      for (const sc of g.subcolumns) {
        expect(sc).toHaveLength(4);
        expect(sc[1]).toBeNull();
      }
    }
    expect(view.groups[0]!.subcolumns[0]).toEqual([10.2, null, 14.9, 20.3]);
    // The table itself is not touched, and nothing is copied when no X is excluded.
    const plain = table(ALL);
    expect(xyTableAsGrouped(plain).groups[0]!.subcolumns).toBe(plain.series[0]!.subcolumns);
    const m = masked();
    xyTableAsGrouped(m);
    expect(m.series[0]!.subcolumns[0]).toEqual(SET_A[0]);
  });

  it('ordinary two-way ANOVA: masked X row = row deleted', () => {
    const spec: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    const kept = run<TwoWayAnovaResult>(spec, table(ALL));
    const a = run<TwoWayAnovaResult>(spec, masked());
    const b = run<TwoWayAnovaResult>(spec, deleted());
    expect(effects(a)).toEqual(effects(b));
    expect(effect(a, 'row_factor').df).toBe(2);
    expect(effect(a, 'residual').df).toBe(12);
    // The masked row carries most of the interaction, so keeping it gave a very different answer.
    expect(effect(kept, 'interaction').pValue!).toBeLessThan(effect(a, 'interaction').pValue! / 100);
    expect(a.cellSummaries.map((c) => c.rowLabel)).toEqual(b.cellSummaries.map((c) => c.rowLabel));
  });

  it('three rows, as in the audit: masking the middle X leaves a 2 × 2 design', () => {
    const three = (rows: number[], ex: CellExclusion[] = []) => table(rows, ex);
    const spec: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    const a = run<TwoWayAnovaResult>(spec, three([0, 1, 2], [exclude('__x__', 0, 1)]));
    const b = run<TwoWayAnovaResult>(spec, three([0, 2]));
    expect(effects(a)).toEqual(effects(b));
    expect(effect(a, 'interaction').df).toBe(1);
    const t = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', correction: 'holm_sidak' }, three([0, 1, 2], [exclude('__x__', 0, 1)]));
    expect(t.rows.map((r) => r.rowLabel)).toEqual(['0', '10']);
  });

  it('repeated-measures two-way ANOVA: masked X row = row deleted', () => {
    for (const method of ['rm_row', 'rm_column', 'rm_both'] as const) {
      const spec: AnalysisSpec = { kind: 'two_way_anova', method };
      const a = run<TwoWayAnovaResult>(spec, masked());
      const b = run<TwoWayAnovaResult>(spec, deleted());
      expect(a.effects.length).toBeGreaterThan(0);
      expect(effects(a)).toEqual(effects(b));
    }
  });

  it('two-way mixed-effects model: masked X row = row deleted', () => {
    const spec: AnalysisSpec = { kind: 'reml_mixed', design: 'two_way_rm_row' };
    const a = run<RemlMixedResult>(spec, masked());
    const b = run<RemlMixedResult>(spec, deleted());
    expect(a.fixedEffects).toEqual(b.fixedEffects);
    expect(a.fixedEffects.length).toBeGreaterThan(0);
  });

  it('multiple t tests: the masked row is not a comparison', () => {
    const variants: AnalysisSpec[] = [
      { kind: 'multiple_t_tests', correction: 'holm_sidak' },
      { kind: 'multiple_t_tests', correction: 'bonferroni', welch: true },
      { kind: 'multiple_t_tests', correction: 'bh_fdr', pooledSd: true },
      { kind: 'multiple_t_tests', correction: 'holm_sidak', paired: true },
      { kind: 'multiple_t_tests', correction: 'bky_fdr', nonparametric: true },
    ];
    for (const spec of variants) {
      const kept = run<MultipleTTestsResult>(spec, table(ALL));
      const a = run<MultipleTTestsResult>(spec, masked());
      const b = run<MultipleTTestsResult>(spec, deleted());
      expect(kept.rows).toHaveLength(4);
      expect(a.rows).toHaveLength(3);
      expect(a.rows.map((r) => r.rowLabel)).toEqual(['0', '10', '100']);
      expect(a.rows).toEqual(b.rows);
      expect(a.warnings).toEqual(b.warnings);
    }
    // Three comparisons, not four: a Bonferroni-corrected P is 3 × the raw P.
    const bonf = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', correction: 'bonferroni' }, masked());
    for (const r of bonf.rows) expect(r.adjustedPValue).toBeCloseTo(Math.min(1, 3 * r.pValue), 12);
  });

  it('row indexes do not shift: an exclusion below the masked row still hits its own cell', () => {
    const spec: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    // Set A, first replicate, dose 100: row 4 of the full table, row 3 once dose 1 is deleted.
    const a = run<TwoWayAnovaResult>(spec, masked([exclude('a', 0, 3)]));
    const b = run<TwoWayAnovaResult>(spec, deleted([exclude('a', 0, 2)]));
    expect(effects(a)).toEqual(effects(b));
    expect(effect(a, 'residual').df).toBe(11);
  });

  it('an exclusion that is switched off, or one on the X error, leaves the row in', () => {
    const spec: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    const full = effects(run<TwoWayAnovaResult>(spec, table(ALL)));
    expect(effects(run<TwoWayAnovaResult>(spec, table(ALL, [exclude('__x__', 0, 1, false)])))).toEqual(full);
    expect(effects(run<TwoWayAnovaResult>(spec, table(ALL, [exclude('__x__', 1, 1)])))).toEqual(full);
  });

  it('means with SD and N: the masked row is left out as well', () => {
    const summary = (rows: number[], exclusions: CellExclusion[] = []): XYTable => ({
      id: 'xy',
      name: 'Made-up means',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: rows.map((r) => X[r]!),
      subcolumnFormat: 'mean_sd_n',
      subcolumnCount: 3,
      exclusions,
      series: [
        { id: 'a', name: 'Set A', subcolumns: [[11, 31, 16, 21], [0.9, 3.6, 1.3, 1.7], [3, 3, 3, 3]].map((sc) => rows.map((r) => sc[r]!)) },
        { id: 'b', name: 'Set B', subcolumns: [[14, 9, 21, 30], [0.9, 1.7, 1.1, 3.2], [3, 3, 3, 3]].map((sc) => rows.map((r) => sc[r]!)) },
      ],
    });
    const anova: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    expect(effects(run<TwoWayAnovaResult>(anova, summary(ALL, [exclude('__x__', 0, 1)])))).toEqual(
      effects(run<TwoWayAnovaResult>(anova, summary([0, 2, 3]))),
    );
    const tt: AnalysisSpec = { kind: 'multiple_t_tests', correction: 'holm_sidak' };
    const a = run<MultipleTTestsResult>(tt, summary(ALL, [exclude('__x__', 0, 1)]));
    expect(a.rows).toEqual(run<MultipleTTestsResult>(tt, summary([0, 2, 3])).rows);
    expect(a.rows).toHaveLength(3);
  });
});
