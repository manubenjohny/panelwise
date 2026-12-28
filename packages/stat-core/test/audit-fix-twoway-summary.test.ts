/**
 * Two-way ANOVA from Mean / SD / N tables (F4, F5): masked values are never used, a cell with an
 * excluded mean, SD or N is left out whole, impossible N or SD values are errors, and residual
 * checks are not run on stand-in values.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  fSf,
  type CellExclusion,
  type GroupedTable,
  type TwoWayAnovaResult,
  type TwoWayAnovaSpec,
  type XYTable,
} from '../src/index.js';

type Cell = number | null;

/** 2 rows (Control, Treated) × 2 data sets (Day 1, Day 2); each data set holds [means, errors, Ns]. */
const table = (
  day1: [Cell[], Cell[], Cell[]],
  day2: [Cell[], Cell[], Cell[]],
  exclusions: CellExclusion[] = [],
  subcolumnFormat: GroupedTable['subcolumnFormat'] = 'mean_sd_n',
): GroupedTable => ({
  id: 't',
  name: 'Made-up summary',
  kind: 'grouped',
  subcolumnFormat,
  subcolumnCount: 3,
  rowLabels: ['Control', 'Treated'],
  exclusions,
  groups: [
    { id: 'd1', name: 'Day 1', subcolumns: day1 },
    { id: 'd2', name: 'Day 2', subcolumns: day2 },
  ],
});

const exclude = (columnId: string, subcolumnIndex: number, rowIndex: number): CellExclusion => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active: true,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

const run = (t: GroupedTable | XYTable, spec: Partial<TwoWayAnovaSpec> = {}) =>
  evaluateAnalysisNode(
    { id: 'a', name: 'x', sourceId: t.id, enabled: true, spec: { kind: 'two_way_anova', method: 'ordinary_type3', ...spec } },
    t,
  ) as TwoWayAnovaResult;

const effect = (r: TwoWayAnovaResult, source: string) => r.effects.find((e) => e.source === source)!;
const numbers = (r: TwoWayAnovaResult) =>
  r.effects.map((e) => ({ source: e.source, ss: e.ss, df: e.df, f: e.f, p: e.pValue }));

// Means 10, 14 / 15, 22; every cell N = 4 and SD = 2.
const DAY1: [Cell[], Cell[], Cell[]] = [[10, 15], [2, 2], [4, 4]];
const DAY2: [Cell[], Cell[], Cell[]] = [[14, 22], [2, 2], [4, 4]];
const day2With = (sub: 0 | 1 | 2, row: number, v: Cell): [Cell[], Cell[], Cell[]] =>
  DAY2.map((col, k) => (k === sub ? col.map((x, r) => (r === row ? v : x)) : col)) as [Cell[], Cell[], Cell[]];

describe('F4: two-way ANOVA from Mean / SD / N reads every value through the exclusions', () => {
  it('reproduces the balanced 2 × 2 design', () => {
    const r = run(table(DAY1, DAY2));
    // By hand: error MS = SD² = 4 on 12 df; column SS = 16/4 × 5.5² = 121; interaction SS = 4 × 3²/4 = 9.
    expect(effect(r, 'column_factor').pValue).toBeCloseTo(fSf(121 / 4, 1, 12), 12);
    expect(effect(r, 'interaction').pValue).toBeCloseTo(fSf(9 / 4, 1, 12), 12);
    expect(effect(r, 'column_factor').pValue).toBeCloseTo(0.0001363, 7);
    expect(effect(r, 'interaction').pValue).toBeCloseTo(0.15946, 5);
    expect(effect(r, 'residual').df).toBe(12);
  });

  it('an excluded SD leaves the whole cell out, whatever is typed behind the mask', () => {
    const cellOut = run(table(DAY1, day2With(0, 1, null)));
    const masked200 = run(table(DAY1, day2With(1, 1, 200), [exclude('d2', 1, 1)]));
    // The masked 200 was once used as the SD (column effect P = 0.9142).
    expect(effect(masked200, 'column_factor').pValue).toBeLessThan(0.05);
    expect(numbers(masked200)).toEqual(numbers(cellOut));
    expect(masked200.warnings).toEqual(cellOut.warnings);
    expect(effect(masked200, 'residual').df).toBe(9);
    for (const hidden of [5, 0.001, -3, null]) {
      const other = run(table(DAY1, day2With(1, 1, hidden), [exclude('d2', 1, 1)]));
      expect(numbers(other)).toEqual(numbers(masked200));
    }
  });

  it('an excluded N leaves the whole cell out too', () => {
    const cellOut = run(table(DAY1, day2With(0, 1, null)));
    for (const hidden of [4, 400, 3.6, null]) {
      const masked = run(table(DAY1, day2With(2, 1, hidden), [exclude('d2', 2, 1)]));
      expect(numbers(masked)).toEqual(numbers(cellOut));
    }
  });

  it('an excluded mean leaves the cell out and its SD and N are not checked', () => {
    const cellOut = run(table(DAY1, day2With(0, 1, null)));
    const masked = run(table(DAY1, [[14, 22], [2, -5], [4, 3.6]], [exclude('d2', 0, 1)]));
    expect(numbers(masked)).toEqual(numbers(cellOut));
  });

  it('N must be a whole number of 1 or more', () => {
    expect(() => run(table(DAY1, day2With(2, 1, 3.6)))).toThrow(
      '"Treated", "Day 2": N must be a whole number of 1 or more (found 3.6).',
    );
    expect(() => run(table(DAY1, day2With(2, 0, null)))).toThrow(
      '"Control", "Day 2": N must be a whole number of 1 or more (found nothing).',
    );
    expect(() => run(table(DAY1, day2With(2, 1, 0)))).toThrow(/"Treated", "Day 2": N must be a whole number of 1 or more \(found 0\)/);
    expect(() => run(table(DAY1, day2With(2, 1, -4)))).toThrow(/N must be a whole number of 1 or more \(found -4\)/);
  });

  it('with N of 2 or more the SD must be a number of 0 or more', () => {
    expect(() => run(table(DAY1, day2With(1, 1, null)))).toThrow(
      '"Treated", "Day 2": the SD must be a number of 0 or more (found nothing).',
    );
    expect(() => run(table(DAY1, day2With(1, 0, -2)))).toThrow(
      '"Control", "Day 2": the SD must be a number of 0 or more (found -2).',
    );
    expect(() => run(table(DAY1, day2With(1, 1, null), [], 'mean_sem_n'))).toThrow(/the SEM must be a number of 0 or more/);
    expect(() => run(table(DAY1, day2With(1, 1, null), [], 'mean_ci_n'))).toThrow(/the 95% CI must be a number of 0 or more/);
  });

  it('a true SD of 0 is allowed, and N = 1 needs no SD', () => {
    const zeroSd = run(table(DAY1, day2With(1, 1, 0)));
    // The other three cells still give 3 × 3 × 4 = 36 of residual SS on 12 df.
    expect(effect(zeroSd, 'residual').ss).toBeCloseTo(36, 10);
    expect(effect(zeroSd, 'residual').df).toBe(12);
    const single = run(table(DAY1, [[14, 22], [2, null], [4, 1]]));
    expect(effect(single, 'residual').df).toBe(9);
    expect(effect(single, 'residual').ss).toBeCloseTo(36, 10);
  });

  it('applies the same rules to an XY table of means', () => {
    const xy = (ns: Cell[], exclusions: CellExclusion[] = []): XYTable => ({
      id: 'xy',
      name: 'Made-up XY summary',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: [1, 2],
      subcolumnFormat: 'mean_sd_n',
      subcolumnCount: 3,
      exclusions,
      series: [
        { id: 'd1', name: 'Day 1', subcolumns: DAY1 },
        { id: 'd2', name: 'Day 2', subcolumns: [[14, 22], [2, 2], ns] },
      ],
    });
    expect(effect(run(xy([4, 4])), 'column_factor').pValue).toBeCloseTo(fSf(121 / 4, 1, 12), 12);
    expect(() => run(xy([4, 3.6]))).toThrow('"2", "Day 2": N must be a whole number of 1 or more (found 3.6).');
  });
});

describe('F5: residual checks are not run on a table of means', () => {
  const residuals = { normalityTests: true, spearmanHeteroscedasticity: true, qqPlot: true, residualPlot: true };

  it('says so and leaves the ANOVA numbers alone', () => {
    const plain = run(table(DAY1, DAY2));
    const asked = run(table(DAY1, DAY2), { residuals });
    expect(asked.residualDiagnostics).toBeUndefined();
    expect(asked.warnings).toContain(
      'Residual checks need the individual values; this table holds means, so they were not run.',
    );
    expect(numbers(asked)).toEqual(numbers(plain));
    expect(plain.warnings ?? []).not.toContain(
      'Residual checks need the individual values; this table holds means, so they were not run.',
    );
    // Asking for nothing in particular is not a request.
    expect(run(table(DAY1, DAY2), { residuals: { normalityTests: false } }).warnings).toBeUndefined();
  });

  it('still runs them on the individual values of a replicates table', () => {
    const reps: GroupedTable = {
      id: 'r',
      name: 'Made-up replicates',
      kind: 'grouped',
      subcolumnFormat: 'replicates',
      subcolumnCount: 3,
      rowLabels: ['Control', 'Treated'],
      exclusions: [],
      groups: [
        { id: 'd1', name: 'Day 1', subcolumns: [[9, 14], [10, 15], [11, 17]] },
        { id: 'd2', name: 'Day 2', subcolumns: [[13, 20], [14, 23], [16, 22]] },
      ],
    };
    const r = run(reps, { residuals });
    expect(r.residualDiagnostics?.n).toBe(12);
    expect(r.warnings ?? []).not.toContain(
      'Residual checks need the individual values; this table holds means, so they were not run.',
    );
  });
});
