/**
 * Paired tests keep each pair together on every kind of table (F7): a blank or excluded value drops
 * its own pair and never shifts the pairs below it.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  pairedTTest,
  ratioPairedTTest,
  welchTTest,
  wilcoxonSignedRank,
  type CellExclusion,
  type ColumnTable,
  type DataTable,
  type GroupedTable,
  type MultipleVariablesTable,
  type NestedTable,
  type TwoSampleTestResult,
  type TwoSampleTestSpec,
  type XYTable,
} from '../src/index.js';

// Six subjects, before and after. Subject 2 has no "before", subject 3 no "after".
const BEFORE: (number | null)[] = [1, null, 3, 10, 14, 21];
const AFTER: (number | null)[] = [2, 90, null, 13, 19, 23];
// The four complete pairs.
const PAIRS_A = [1, 10, 14, 21];
const PAIRS_B = [2, 13, 19, 23];

const exclude = (columnId: string, subcolumnIndex: number, rowIndex: number): CellExclusion => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active: true,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

const columnTable = (exclusions: CellExclusion[] = []): ColumnTable => ({
  id: 't',
  name: 'Made-up pairs',
  kind: 'column',
  exclusions,
  columns: [
    { id: 'a', name: 'Before', values: BEFORE },
    { id: 'b', name: 'After', values: AFTER },
  ],
});

const variablesTable = (exclusions: CellExclusion[] = []): MultipleVariablesTable => ({
  id: 't',
  name: 'Made-up pairs',
  kind: 'multiple_variables',
  exclusions,
  columns: [
    { id: 'who', name: 'Subject', kind: 'id', values: ['s1', 's2', 's3', 's4', 's5', 's6'] },
    { id: 'a', name: 'Before', kind: 'numeric', values: BEFORE },
    { id: 'b', name: 'After', kind: 'numeric', values: AFTER },
  ],
});

/** One subcolumn: each row is a pair. */
const xyByRow = (exclusions: CellExclusion[] = []): XYTable => ({
  id: 't',
  name: 'Made-up pairs',
  kind: 'xy',
  xFormat: 'numbers',
  xValues: [1, 2, 3, 4, 5, 6],
  subcolumnFormat: 'replicates',
  subcolumnCount: 1,
  exclusions,
  series: [
    { id: 'a', name: 'Before', subcolumns: [BEFORE] },
    { id: 'b', name: 'After', subcolumns: [AFTER] },
  ],
});

/** Two subcolumns: a pair is the same row and the same replicate. Same six pairs, row by row. */
const xyByRowAndReplicate = (exclusions: CellExclusion[] = []): XYTable => ({
  id: 't',
  name: 'Made-up pairs',
  kind: 'xy',
  xFormat: 'numbers',
  xValues: [1, 2, 3],
  subcolumnFormat: 'replicates',
  subcolumnCount: 2,
  exclusions,
  series: [
    { id: 'a', name: 'Before', subcolumns: [[1, 3, 14], [null, 10, 21]] },
    { id: 'b', name: 'After', subcolumns: [[2, null, 19], [90, 13, 23]] },
  ],
});

const groupedByRowAndReplicate = (): GroupedTable => ({
  id: 't',
  name: 'Made-up pairs',
  kind: 'grouped',
  rowLabels: ['Week 1', 'Week 2', 'Week 3'],
  subcolumnFormat: 'replicates',
  subcolumnCount: 2,
  exclusions: [],
  groups: [
    { id: 'a', name: 'Before', subcolumns: [[1, 3, 14], [null, 10, 21]] },
    { id: 'b', name: 'After', subcolumns: [[2, null, 19], [90, 13, 23]] },
  ],
});

const run = (table: DataTable, spec: Partial<TwoSampleTestSpec>) =>
  evaluateAnalysisNode(
    { id: 'an', name: 'x', sourceId: table.id, enabled: true, spec: { kind: 'two_sample_test', method: 'paired_t', ...spec } },
    table,
  ) as TwoSampleTestResult;

const TABLES: Array<[string, () => DataTable]> = [
  ['column', () => columnTable()],
  ['multiple variables', () => variablesTable()],
  ['XY, pairs by row', () => xyByRow()],
  ['XY, pairs by row and replicate', () => xyByRowAndReplicate()],
  ['grouped, pairs by row and replicate', () => groupedByRowAndReplicate()],
];

describe('F7: paired tests use the four complete pairs on every kind of table', () => {
  for (const [label, make] of TABLES) {
    it(`paired t test: ${label}`, () => {
      const r = run(make(), { method: 'paired_t' });
      const ref = pairedTTest(PAIRS_A, PAIRS_B);
      expect(r.nA).toBe(4);
      expect(r.nB).toBe(4);
      expect(r.df).toBe(3);
      expect(r.pValue).toBeCloseTo(0.04856686, 7);
      expect(r.pValue).toBeCloseTo(ref.pValue, 12);
      expect(r.difference).toBeCloseTo(2.75, 12);
      expect(r.statistic).toBeCloseTo(ref.statistic, 12);
    });

    it(`ratio paired t test: ${label}`, () => {
      const r = run(make(), { method: 'ratio_paired_t' });
      const ref = ratioPairedTTest(PAIRS_A, PAIRS_B);
      expect(r.nA).toBe(4);
      expect(r.pValue).toBeCloseTo(ref.pValue, 12);
      expect(r.statistic).toBeCloseTo(ref.statistic, 12);
    });

    it(`Wilcoxon signed rank test: ${label}`, () => {
      const r = run(make(), { method: 'wilcoxon_signed_rank' });
      const ref = wilcoxonSignedRank(PAIRS_A, PAIRS_B);
      expect(r.nA).toBe(4);
      expect(r.pValue).toBeCloseTo(ref.pValue, 12);
      expect(r.statistic).toBeCloseTo(ref.statistic, 12);
    });
  }

  it('an excluded value drops its own pair only', () => {
    // The 10 of subject 4 excluded: pairs (1, 2), (14, 19), (21, 23) remain.
    const ref = pairedTTest([1, 14, 21], [2, 19, 23]);
    const cases: Array<[string, DataTable]> = [
      ['column', columnTable([exclude('a', 0, 3)])],
      ['multiple variables', variablesTable([exclude('a', 0, 3)])],
      ['XY by row', xyByRow([exclude('a', 0, 3)])],
      ['XY by row and replicate', xyByRowAndReplicate([exclude('a', 1, 1)])],
    ];
    for (const [, t] of cases) {
      const r = run(t, { method: 'paired_t' });
      expect(r.nA).toBe(3);
      expect(r.pValue).toBeCloseTo(ref.pValue, 12);
      expect(r.difference).toBeCloseTo(ref.difference, 12);
    }
  });

  it('on an XY table a row with an excluded X gives no pair', () => {
    // Row 6 out: pairs (1, 2), (10, 13), (14, 19) remain.
    const ref = pairedTTest([1, 10, 14], [2, 13, 19]);
    const r = run(xyByRow([exclude('__x__', 0, 5)]), { method: 'paired_t' });
    expect(r.nA).toBe(3);
    expect(r.pValue).toBeCloseTo(ref.pValue, 12);
  });

  it('the extras of a paired test (differences, pairing) use the same pairs', () => {
    const r = run(xyByRow(), { method: 'paired_t', graphs: { differences: true } }) as TwoSampleTestResult & {
      graphData?: { differences?: number[] };
      pairingEffectiveness?: { n: number };
    };
    expect(r.graphData?.differences).toEqual([1, 3, 5, 2]);
    expect(r.pairingEffectiveness?.n).toBe(4);
  });

  it('unpaired tests still use every value of each data set', () => {
    const ref = welchTTest([1, 3, 10, 14, 21], [2, 90, 13, 19, 23]);
    for (const [, make] of TABLES) {
      const r = run(make(), { method: 'welch_t' });
      expect(r.nA).toBe(5);
      expect(r.nB).toBe(5);
      expect(r.pValue).toBeCloseTo(ref.pValue, 12);
    }
  });

  it('refuses tables that hold no matched pairs', () => {
    const xyMeans: XYTable = {
      id: 't',
      name: 'Made-up means',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: [1, 2, 3],
      subcolumnFormat: 'mean_sd_n',
      subcolumnCount: 3,
      exclusions: [],
      series: [
        { id: 'a', name: 'Before', subcolumns: [[5, 6, 7], [1, 1, 1], [4, 4, 4]] },
        { id: 'b', name: 'After', subcolumns: [[6, 8, 9], [1, 1, 1], [4, 4, 4]] },
      ],
    };
    const groupedMeans: GroupedTable = {
      id: 't',
      name: 'Made-up means',
      kind: 'grouped',
      rowLabels: ['Week 1', 'Week 2', 'Week 3'],
      subcolumnFormat: 'mean_sem_n',
      subcolumnCount: 3,
      exclusions: [],
      groups: xyMeans.series.map((s) => ({ id: s.id, name: s.name, subcolumns: s.subcolumns })),
    };
    const nested: NestedTable = {
      id: 't',
      name: 'Made-up nested',
      kind: 'nested',
      exclusions: [],
      groups: [
        { id: 'a', name: 'Before', replicates: [{ id: 'a1', name: 'Dish 1', values: [1, 2, 3] }] },
        { id: 'b', name: 'After', replicates: [{ id: 'b1', name: 'Dish 1', values: [2, 4, 5] }] },
      ],
    };
    for (const method of ['paired_t', 'ratio_paired_t', 'wilcoxon_signed_rank'] as const) {
      expect(() => run(xyMeans, { method })).toThrow(/Paired tests need each pair of values/);
      expect(() => run(groupedMeans, { method })).toThrow(/Paired tests need each pair of values/);
      expect(() => run(nested, { method })).toThrow(/Paired tests need two data sets with matched values/);
    }
    // Unpaired tests on the same tables are untouched.
    expect(() => run(xyMeans, { method: 'welch_t' })).not.toThrow();
    expect(() => run(nested, { method: 'welch_t' })).not.toThrow();
  });
});
