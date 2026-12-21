import { describe, expect, it } from 'vitest';
import {
  adjustBenjaminiHochberg,
  evaluateAnalysisNode,
  studentTTest,
  welchTTest,
  xyTableAsGrouped,
  type AnalysisSpec,
  type GroupedTable,
  type MultipleTTestsResult,
  type TwoWayAnovaResult,
  type XYTable,
} from '../src/index.js';

// Dose (X) × strain (data set), 3 replicates.
const XY: XYTable = {
  id: 'xy',
  name: 'Dose response',
  kind: 'xy',
  xTitle: 'Dose',
  xFormat: 'numbers',
  xValues: [0, 1, 10],
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions: [],
  series: [
    { id: 'wt', name: 'WT', subcolumns: [[10, 14, 20], [12, 15, 22], [11, 17, 19]] },
    { id: 'ko', name: 'KO', subcolumns: [[13, 18, 27], [15, 20, 25], [14, 21, 29]] },
  ],
};

const run = <R>(spec: AnalysisSpec, table: XYTable | GroupedTable) =>
  evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: table.id, spec, enabled: true }, table) as R;

const asGrouped = (): GroupedTable => ({
  id: 'g',
  name: 'G',
  kind: 'grouped',
  rowLabels: ['0', '1', '10'],
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions: [],
  groups: XY.series.map((s) => ({ id: s.id, name: s.name, subcolumns: s.subcolumns })),
});

describe('Grouped analyses on XY tables (X as the row factor)', () => {
  it('views an XY table as grouped with X values as row labels', () => {
    const g = xyTableAsGrouped(XY);
    expect(g.rowLabels).toEqual(['0', '1', '10']);
    expect(g.rowFactorName).toBe('Dose');
    expect(g.groups.map((x) => x.name)).toEqual(['WT', 'KO']);
  });

  it('two-way ANOVA on XY data equals the same data entered as a grouped table', () => {
    const spec: AnalysisSpec = { kind: 'two_way_anova', method: 'ordinary_type3' };
    const a = run<TwoWayAnovaResult>(spec, XY);
    const b = run<TwoWayAnovaResult>(spec, asGrouped());
    for (const src of ['interaction', 'row_factor', 'column_factor', 'residual'] as const) {
      const ea = a.effects.find((e) => e.source === src)!;
      const eb = b.effects.find((e) => e.source === src)!;
      expect(ea.ss).toBeCloseTo(eb.ss, 10);
      expect(ea.df).toBe(eb.df);
    }
    expect(a.effects.find((e) => e.source === 'row_factor')!.label).toBe('Dose');
  });
});

describe('Multiple t tests (one per row)', () => {
  const rowsA = [[10, 12, 11], [14, 15, 17], [20, 22, 19]];
  const rowsB = [[13, 15, 14], [18, 20, 21], [27, 25, 29]];

  it('unpaired t test per row matches Student t, with BH-corrected P values', () => {
    const r = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', correction: 'bh_fdr', fdrQ: 0.05 }, XY);
    expect(r.rows.map((x) => x.rowLabel)).toEqual(['0', '1', '10']);
    const raw = rowsA.map((a, i) => studentTTest(a, rowsB[i]!).pValue);
    r.rows.forEach((row, i) => {
      expect(row.pValue).toBeCloseTo(raw[i]!, 10);
      expect(row.df).toBe(4);
    });
    const bh = adjustBenjaminiHochberg(raw);
    r.rows.forEach((row, i) => expect(row.adjustedPValue).toBeCloseTo(bh[i]!, 10));
  });

  it("Welch's correction matches Welch's t test", () => {
    const r = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', welch: true, correction: 'none' }, XY);
    r.rows.forEach((row, i) => expect(row.pValue).toBeCloseTo(welchTTest(rowsA[i]!, rowsB[i]!).pValue, 10));
  });

  it('pooled SD uses every row: df = total N − 2 × rows', () => {
    const r = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', pooledSd: true, correction: 'holm_sidak' }, XY);
    r.rows.forEach((row) => expect(row.df).toBe(18 - 6));
    for (const row of r.rows) expect(row.adjustedPValue).toBeGreaterThanOrEqual(row.pValue);
  });

  it('paired and nonparametric tests run per row; summary data refuses them', () => {
    const paired = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', paired: true, correction: 'none' }, XY);
    expect(paired.rows[0]!.df).toBe(2);
    const mw = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', nonparametric: true, correction: 'bky_fdr' }, XY);
    expect(mw.rows[0]!.statisticName).toBe('U');
    const summary: XYTable = {
      ...XY,
      subcolumnFormat: 'mean_sd_n',
      series: [
        { id: 'wt', name: 'WT', subcolumns: [[11, 15, 20], [1, 1.5, 1.5], [3, 3, 3]] },
        { id: 'ko', name: 'KO', subcolumns: [[14, 20, 27], [1, 1.5, 2], [3, 3, 3]] },
      ],
    };
    expect(() => run({ kind: 'multiple_t_tests', paired: true }, summary)).toThrow(/replicate/);
    const fromSummary = run<MultipleTTestsResult>({ kind: 'multiple_t_tests', correction: 'none' }, summary);
    expect(fromSummary.rows[0]!.difference).toBeCloseTo(-3, 10);
  });
});
