/**
 * Contingency tests need every count (F8): a blank, excluded, negative or fractional count is an
 * error, never a silent 0 or a rounded number. Whole rows or columns can be left out.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  fisherExact2x2,
  type CellExclusion,
  type ContingencyAnalysisResult,
  type ContingencyAnalysisSpec,
  type ContingencyTable,
} from '../src/index.js';

type Count = number | null;

const table = (
  rowLabels: string[],
  columns: Array<[string, string, Count[]]>,
  exclusions: CellExclusion[] = [],
): ContingencyTable => ({
  id: 't',
  name: 'Made-up counts',
  kind: 'contingency',
  rowLabels,
  exclusions,
  columns: columns.map(([id, name, counts]) => ({ id, name, counts })),
});

const exclude = (columnId: string, rowIndex: number): CellExclusion => ({
  id: `ex-${columnId}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex: 0, rowIndex },
  active: true,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

const run = (t: ContingencyTable, spec: Partial<ContingencyAnalysisSpec> = {}) =>
  evaluateAnalysisNode(
    { id: 'an', name: 'x', sourceId: t.id, enabled: true, spec: { kind: 'contingency', method: 'fisher_exact', ...spec } },
    t,
  ) as ContingencyAnalysisResult;

const ROWS = ['Treated', 'Control'];
const base = (a: Count = 12, b: Count = 14, c: Count = 15, d: Count = 6, ex: CellExclusion[] = []) =>
  table(ROWS, [['y', 'Improved', [a, c]], ['n', 'Not improved', [b, d]]], ex);

describe('F8: contingency counts are used as typed, or not at all', () => {
  it('the complete 2 × 2 table gives the Fisher P value', () => {
    const r = run(base());
    expect(r.pValue).toBeCloseTo(0.137392, 6);
    expect(r.pValue).toBeCloseTo(fisherExact2x2(12, 14, 15, 6).pValue, 12);
    expect(r.observed).toEqual([[12, 14], [15, 6]]);
    expect(r.rowLabels).toEqual(ROWS);
    expect(r.colLabels).toEqual(['Improved', 'Not improved']);
  });

  it('a blank count is an error, not a 0', () => {
    expect(() => run(base(null))).toThrow('"Treated", "Improved" has no count.');
    expect(() => run(base(12, 14, 15, null), { method: 'chi_square' })).toThrow('"Control", "Not improved" has no count.');
  });

  it('a typed 0 is a count and gives the answer it always gave', () => {
    const r = run(base(0));
    expect(r.pValue).toBeCloseTo(0.000017619, 9);
    expect(r.pValue).toBeCloseTo(fisherExact2x2(0, 14, 15, 6).pValue, 12);
    expect(r.observed).toEqual([[0, 14], [15, 6]]);
  });

  it('one excluded count is an error that says what to do instead', () => {
    expect(() => run(base(12, 14, 15, 6, [exclude('y', 0)]))).toThrow(
      '"Treated", "Improved" is excluded; a contingency test needs every count, so exclude the whole row or column instead.',
    );
  });

  it('a negative or fractional count is an error, not rounded', () => {
    expect(() => run(base(12, 3.6))).toThrow('"Treated", "Not improved" must be a whole number of 0 or more (found 3.6).');
    expect(() => run(base(12, 14, -3))).toThrow('"Control", "Improved" must be a whole number of 0 or more (found -3).');
    expect(() => run(base(12, 14, 15, 6.5), { method: 'chi_square' })).toThrow(/must be a whole number/);
  });

  it('a row with no counts at all is skipped', () => {
    const withBlankRows = table(
      ['Treated', '', 'Control', 'Not used'],
      [['y', 'Improved', [12, null, 15, null]], ['n', 'Not improved', [14, null, 6]]],
    );
    const r = run(withBlankRows);
    expect(r.rows).toBe(2);
    expect(r.observed).toEqual([[12, 14], [15, 6]]);
    expect(r.rowLabels).toEqual(ROWS);
    expect(r.pValue).toBeCloseTo(fisherExact2x2(12, 14, 15, 6).pValue, 12);
    expect(r.effectSizes?.oddsRatio).toBeDefined();
  });

  it('a column with no counts at all is skipped', () => {
    const r = run(table(ROWS, [['y', 'Improved', [12, 15]], ['e', 'Empty', [null, null]], ['n', 'Not improved', [14, 6]]]));
    expect(r.cols).toBe(2);
    expect(r.colLabels).toEqual(['Improved', 'Not improved']);
    expect(r.pValue).toBeCloseTo(fisherExact2x2(12, 14, 15, 6).pValue, 12);
  });

  it('a row whose counts are all excluded is left out', () => {
    const three = table(
      ['Treated', 'Withdrawn', 'Control'],
      [['y', 'Improved', [12, 7, 15]], ['n', 'Not improved', [14, 9, 6]]],
      [exclude('y', 1), exclude('n', 1)],
    );
    const r = run(three);
    expect(r.observed).toEqual([[12, 14], [15, 6]]);
    expect(r.rowLabels).toEqual(ROWS);
    expect(r.pValue).toBeCloseTo(fisherExact2x2(12, 14, 15, 6).pValue, 12);
    // What is typed behind the mask does not matter.
    const other = table(
      ['Treated', 'Withdrawn', 'Control'],
      [['y', 'Improved', [12, 700, 15]], ['n', 'Not improved', [14, 2.5, 6]]],
      [exclude('y', 1), exclude('n', 1)],
    );
    expect(run(other).pValue).toBe(r.pValue);
  });

  it('a column whose counts are all excluded is left out', () => {
    const three = table(
      ROWS,
      [['y', 'Improved', [12, 15]], ['u', 'Unclear', [5, 8]], ['n', 'Not improved', [14, 6]]],
      [exclude('u', 0), exclude('u', 1)],
    );
    const r = run(three, { method: 'chi_square', yatesCorrection: false });
    const ref = run(base(), { method: 'chi_square', yatesCorrection: false });
    expect(r.cols).toBe(2);
    expect(r.colLabels).toEqual(['Improved', 'Not improved']);
    expect(r.observed).toEqual([[12, 14], [15, 6]]);
    expect(r.pValue).toBe(ref.pValue);
    expect(r.statistic).toBe(ref.statistic);
  });

  it('a row and a column can both be left out', () => {
    const t = table(
      ['Treated', 'Withdrawn', 'Control'],
      [['y', 'Improved', [12, 7, 15]], ['u', 'Unclear', [5, 1, 8]], ['n', 'Not improved', [14, 9, 6]]],
      [exclude('y', 1), exclude('u', 1), exclude('n', 1), exclude('u', 0), exclude('u', 2)],
    );
    expect(run(t).observed).toEqual([[12, 14], [15, 6]]);
  });

  it('untitled rows and columns are named by their place in the table', () => {
    const t = table(['', '', ''], [['y', '', [12, null, 15]], ['n', '', [14, null, null]]]);
    expect(() => run(t)).toThrow('"Row 3", "Column 2" has no count.');
    // The same names in the result, although the empty second row is left out.
    const r = run(table(['', '', ''], [['y', '', [12, null, 15]], ['n', '', [14, null, 6]]]));
    expect(r.rowLabels).toEqual(['Row 1', 'Row 3']);
    expect(r.colLabels).toEqual(['Column 1', 'Column 2']);
  });

  it('says so when fewer than two rows or columns hold counts', () => {
    expect(() => run(table(ROWS, [['y', 'Improved', [12, null]], ['n', 'Not improved', [14, null]]]))).toThrow(
      'A contingency test needs counts in at least 2 rows and 2 columns (found 1 row and 2 columns with counts).',
    );
    expect(() => run(table(ROWS, [['y', 'Improved', [null, null]], ['n', 'Not improved', [null, null]]]))).toThrow(
      /found 0 rows and 0 columns with counts/,
    );
  });
});
