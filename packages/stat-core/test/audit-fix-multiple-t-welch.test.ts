/**
 * Multiple t tests with Welch's correction (G1): a row with no scatter in either group is still
 * tested (an exact difference gives P = 0, no difference gives P = 1) and counts in the correction,
 * the same as the single Welch t test. Fractional N in a table of means is refused.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  runMultipleTTests,
  welchTTest,
  type GroupedTable,
  type MultipleTTestsResult,
  type MultipleTTestsSpec,
} from '../src/index.js';

const ROWS = [
  { label: 'Exact difference', a: [5, 5, 5], b: [7, 7, 7] },
  { label: 'No difference', a: [5, 5, 5], b: [5, 5, 5] },
  { label: 'Ordinary', a: [10, 12, 11], b: [13, 15, 14.5] },
  { label: 'One flat group', a: [4, 4, 4], b: [6, 7, 9] },
];
const NAMES = { a: 'Set A', b: 'Set B' };
const spec = (extra: Partial<MultipleTTestsSpec> = {}): MultipleTTestsSpec => ({
  kind: 'multiple_t_tests',
  welch: true,
  correction: 'bonferroni',
  ...extra,
});

describe('G1: Welch multiple t tests when neither group has any scatter', () => {
  it('tests the row the way the single Welch t test does', () => {
    const r = runMultipleTTests(ROWS, spec(), NAMES);
    const [exact, none, ordinary, oneFlat] = r.rows;

    expect(exact!.pValue).toBe(0);
    expect(exact!.statistic).toBe(-Infinity);
    expect(exact!.df).toBe(4);
    expect(exact!.se).toBe(0);
    expect(exact!.significant).toBe(true);
    expect(exact!.pValue).toBe(welchTTest(ROWS[0]!.a, ROWS[0]!.b).pValue);
    expect(exact!.df).toBe(welchTTest(ROWS[0]!.a, ROWS[0]!.b).df);

    expect(none!.pValue).toBe(1);
    expect(none!.statistic).toBe(0);
    expect(none!.df).toBe(4);
    expect(none!.significant).toBe(false);
    expect(none!.pValue).toBe(welchTTest(ROWS[1]!.a, ROWS[1]!.b).pValue);

    // Rows with scatter keep the Welch–Satterthwaite df.
    for (const [row, input] of [[ordinary!, ROWS[2]!], [oneFlat!, ROWS[3]!]] as const) {
      const ref = welchTTest(input.a, input.b);
      expect(row.pValue).toBeCloseTo(ref.pValue, 12);
      expect(row.df).toBeCloseTo(ref.df!, 12);
    }
    expect(oneFlat!.df).toBeCloseTo(2, 12);
  });

  it('counts those rows in the correction and leaves no row out', () => {
    const r = runMultipleTTests(ROWS, spec(), NAMES);
    expect(r.warnings).toBeUndefined();
    // Four comparisons: Bonferroni multiplies each P by 4.
    for (const row of r.rows) expect(row.adjustedPValue).toBeCloseTo(Math.min(1, 4 * row.pValue), 12);
    expect(r.rows[2]!.adjustedPValue).toBeGreaterThan(r.rows[2]!.pValue * 3.9);
    const fdr = runMultipleTTests(ROWS, spec({ correction: 'bh_fdr', fdrQ: 0.05 }), NAMES);
    for (const row of fdr.rows) expect(Number.isFinite(row.adjustedPValue)).toBe(true);
    expect(fdr.rows[0]!.adjustedPValue).toBe(0);
    expect(fdr.rows[1]!.adjustedPValue).toBe(1);
  });

  it('does the same from means with an SD of 0, and through the analysis of a table', () => {
    const summary = runMultipleTTests(
      [
        { label: 'Exact difference', a: [], b: [], summaryA: { mean: 5, sd: 0, n: 3 }, summaryB: { mean: 7, sd: 0, n: 3 } },
        { label: 'No difference', a: [], b: [], summaryA: { mean: 5, sd: 0, n: 3 }, summaryB: { mean: 5, sd: 0, n: 3 } },
      ],
      spec(),
      NAMES,
    );
    expect(summary.rows.map((x) => x.pValue)).toEqual([0, 1]);
    expect(summary.warnings).toBeUndefined();

    const table: GroupedTable = {
      id: 't',
      name: 'Made-up rows',
      kind: 'grouped',
      rowLabels: ROWS.map((x) => x.label),
      subcolumnFormat: 'replicates',
      subcolumnCount: 3,
      exclusions: [],
      groups: [
        { id: 'a', name: 'Set A', subcolumns: [0, 1, 2].map((k) => ROWS.map((x) => x.a[k]!)) },
        { id: 'b', name: 'Set B', subcolumns: [0, 1, 2].map((k) => ROWS.map((x) => x.b[k]!)) },
      ],
    };
    const viaTable = evaluateAnalysisNode(
      { id: 'an', name: 'x', sourceId: 't', enabled: true, spec: spec() },
      table,
    ) as MultipleTTestsResult;
    expect(viaTable.rows.map((x) => x.pValue).slice(0, 2)).toEqual([0, 1]);
    expect(viaTable.warnings).toBeUndefined();
  });

  it('too few values in a row is still "not enough values"', () => {
    const r = runMultipleTTests([{ label: 'Lone values', a: [5], b: [7] }, ROWS[2]!], spec(), NAMES);
    expect(Number.isNaN(r.rows[0]!.pValue)).toBe(true);
    expect(r.warnings?.[0]).toMatch(/Lone values/);
    expect(r.rows[1]!.adjustedPValue).toBeCloseTo(r.rows[1]!.pValue, 12);
  });
});

describe('F4 (multiple t tests from means): a typed N must be a count', () => {
  const means = (nB: (number | null)[]): GroupedTable => ({
    id: 't',
    name: 'Made-up means',
    kind: 'grouped',
    rowLabels: ['Week 1', 'Week 2'],
    subcolumnFormat: 'mean_sd_n',
    subcolumnCount: 3,
    exclusions: [],
    groups: [
      { id: 'a', name: 'Set A', subcolumns: [[11, 15], [1.2, 1.4], [4, 4]] },
      { id: 'b', name: 'Set B', subcolumns: [[14, 20], [1.1, 1.6], nB] },
    ],
  });
  const run = (t: GroupedTable) =>
    evaluateAnalysisNode(
      { id: 'an', name: 'x', sourceId: 't', enabled: true, spec: { kind: 'multiple_t_tests', correction: 'none' } },
      t,
    ) as MultipleTTestsResult;

  it('refuses a fractional N and still skips a row with a blank N', () => {
    expect(run(means([4, 4])).rows.map((x) => x.df)).toEqual([6, 6]);
    expect(() => run(means([4, 3.6]))).toThrow('"Week 2", "Set B": N must be a whole number of 1 or more (found 3.6).');
    const blank = run(means([4, null]));
    expect(Number.isNaN(blank.rows[1]!.pValue)).toBe(true);
    expect(blank.warnings?.[0]).toMatch(/Week 2/);
  });
});
