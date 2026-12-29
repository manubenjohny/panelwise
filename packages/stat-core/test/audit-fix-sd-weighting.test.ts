/**
 * 1/SD² weighting must use real SDs (F3), and a 95% CI half-width is always a 95% interval (F9).
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import {
  evaluateAnalysisNode,
  fitNonlinear,
  tQuantile,
  type CellExclusion,
  type NonlinearRegressionResult,
  type NonlinearRegressionSpec,
  type XYTable,
} from '../src/index.js';

const X = [1, 2, 3, 4, 5, 6, 7, 8];
// Three replicates at each X; the last row is very noisy.
const REPS = [
  [5.1, 8.2, 10.9, 14.3, 16.8, 20.1, 23.2, 20.0],
  [4.8, 7.9, 11.2, 13.8, 17.3, 19.7, 22.6, 38.0],
  [5.3, 8.0, 11.0, 14.0, 17.1, 20.4, 23.1, 62.0],
];

const replicateTable = (subcolumns: (number | null)[][], exclusions: CellExclusion[] = []): XYTable => ({
  id: 't',
  name: 'Made-up line',
  kind: 'xy',
  xFormat: 'numbers',
  xValues: X,
  subcolumnFormat: 'replicates',
  subcolumnCount: subcolumns.length,
  series: [{ id: 's', name: 'Set A', subcolumns }],
  exclusions,
});

const exclude = (columnId: string, subcolumnIndex: number, rowIndex: number): CellExclusion => ({
  id: `ex-${columnId}-${subcolumnIndex}-${rowIndex}`,
  cellRef: { columnId, subcolumnIndex, rowIndex },
  active: true,
  source: 'manual',
  reason: 'test',
  timestamp: '2020-01-01T00:00:00.000Z',
});

const fit = (table: XYTable, spec: Partial<NonlinearRegressionSpec> = {}) => {
  const res = evaluateAnalysisNode(
    {
      id: 'a',
      name: 'fit',
      sourceId: table.id,
      enabled: true,
      spec: { kind: 'nonlinear_regression', equationId: 'linear', ciMethod: 'asymptotic', ...spec },
    },
    table,
  ) as NonlinearRegressionResult;
  const f = res.fits[0]!;
  const value = (name: string) => f.parameters.find((p) => p.name === name)!.value;
  return { f, slope: value('Slope'), intercept: value('YIntercept') };
};

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]) => {
  const m = mean(v);
  return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
};

/** Inverse-variance weighted least-squares line through points (x, y) with weights w. */
function weightedLine(x: number[], y: number[], w: number[]): { slope: number; intercept: number } {
  const sw = w.reduce((a, b) => a + b, 0);
  const xb = x.reduce((a, v, i) => a + w[i]! * v, 0) / sw;
  const yb = y.reduce((a, v, i) => a + w[i]! * v, 0) / sw;
  const sxy = x.reduce((a, v, i) => a + w[i]! * (v - xb) * (y[i]! - yb), 0);
  const sxx = x.reduce((a, v, i) => a + w[i]! * (v - xb) ** 2, 0);
  const slope = sxy / sxx;
  return { slope, intercept: yb - slope * xb };
}

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('F3: 1/SD² weighting on a replicates table uses each row\u2019s own SD', () => {
  const rows = X.map((_, r) => REPS.map((sc) => sc[r]!));

  it('differs from the unweighted fit and equals a weighted line through the row means (weights n/SD²)', () => {
    const table = replicateTable(REPS);
    const unweighted = fit(table, { weighting: 'none' });
    const weighted = fit(table, { weighting: '1/SD2' });
    expect(Math.abs(weighted.slope - unweighted.slope)).toBeGreaterThan(0.5);

    const ref = weightedLine(X, rows.map(mean), rows.map((v) => v.length / sd(v) ** 2));
    expect(rel(weighted.slope, ref.slope)).toBeLessThan(1e-6);
    expect(rel(weighted.intercept, ref.intercept)).toBeLessThan(1e-6);

    // Every replicate carries 1/SD² of its row, so a row of n replicates weighs n/SD².
    expect(weighted.f.nPoints).toBe(24);
    for (const pt of weighted.f.residuals) {
      expect(rel(pt.weight, 1 / sd(rows[pt.rowIndex]!) ** 2)).toBeLessThan(1e-12);
    }
  });

  it('does not depend on the units of Y: Y × 1000 gives slope × 1000', () => {
    const base = fit(replicateTable(REPS), { weighting: '1/SD2' });
    const scaled = fit(replicateTable(REPS.map((sc) => sc.map((v) => v * 1000))), { weighting: '1/SD2' });
    expect(rel(scaled.slope, base.slope * 1000)).toBeLessThan(1e-9);
    expect(rel(scaled.intercept, base.intercept * 1000)).toBeLessThan(1e-9);
  });

  it('leaves an excluded replicate out of its row\u2019s SD', () => {
    // Last row without its third replicate (62): SD of 20 and 38.
    const table = replicateTable(REPS, [exclude('s', 2, 7)]);
    const weighted = fit(table, { weighting: '1/SD2' });
    expect(weighted.f.nPoints).toBe(23);
    const lastRow = weighted.f.residuals.filter((pt) => pt.rowIndex === 7);
    expect(lastRow).toHaveLength(2);
    for (const pt of lastRow) expect(rel(pt.weight, 1 / sd([20, 38]) ** 2)).toBeLessThan(1e-12);

    const kept = rows.map((v, r) => (r === 7 ? [20, 38] : v));
    const ref = weightedLine(X, kept.map(mean), kept.map((v) => v.length / sd(v) ** 2));
    expect(rel(weighted.slope, ref.slope)).toBeLessThan(1e-6);
  });

  it('refuses a row that cannot give an SD, naming the data set and the row', () => {
    // Row 3 with one value left.
    const oneLeft = replicateTable(REPS, [exclude('s', 0, 2), exclude('s', 1, 2)]);
    expect(() => fit(oneLeft, { weighting: '1/SD2' })).toThrow(/"Set A", row 3 has only one value/);
    expect(() => fit(oneLeft, { weighting: '1/SD2' })).toThrow(/Add replicates, exclude that row, or choose another weighting/);
    // A blank replicate counts the same as an excluded one.
    const blanks = replicateTable(REPS.map((sc, k) => sc.map((v, r) => (r === 4 && k > 0 ? null : v))));
    expect(() => fit(blanks, { weighting: '1/SD2' })).toThrow(/"Set A", row 5 has only one value/);
    // Replicates that are all the same have an SD of 0.
    const same = replicateTable(REPS.map((sc) => sc.map((v, r) => (r === 1 ? 8 : v))));
    expect(() => fit(same, { weighting: '1/SD2' })).toThrow(/"Set A", row 2 has replicates that are all the same/);
    // One subcolumn only: no row has replicates.
    expect(() => fit(replicateTable([REPS[0]!]), { weighting: '1/SD2' })).toThrow(/row 1 has only one value/);
  });

  it('a row with no value at all, or with its X excluded, is simply not used', () => {
    const emptyRow = replicateTable(REPS, [exclude('s', 0, 2), exclude('s', 1, 2), exclude('s', 2, 2)]);
    expect(fit(emptyRow, { weighting: '1/SD2' }).f.nPoints).toBe(21);
    // Row 3 has one value left, but its X is excluded, so it is not a used row.
    const xOut = replicateTable(REPS, [exclude('s', 0, 2), exclude('s', 1, 2), exclude('__x__', 0, 2)]);
    expect(fit(xOut, { weighting: '1/SD2' }).f.nPoints).toBe(21);
  });

  it('leaves other weightings as they were', () => {
    const oneLeft = replicateTable(REPS, [exclude('s', 0, 2), exclude('s', 1, 2)]);
    for (const weighting of ['none', '1/Y', '1/Y2', '1/X', '1/X2'] as const) {
      const viaTable = fit(oneLeft, { weighting });
      const xs: number[] = [];
      const ys: number[] = [];
      X.forEach((x, r) =>
        REPS.forEach((sc, k) => {
          if (r === 2 && k < 2) return;
          xs.push(x);
          ys.push(sc[r]!);
        }),
      );
      const direct = fitNonlinear(xs, ys, 'simple_linear', { weighting });
      expect(viaTable.slope).toBe(direct.parameters.Slope);
      expect(viaTable.intercept).toBe(direct.parameters.YIntercept);
    }
  });

  it('Deming regression uses no weighting, so it asks for no SDs', () => {
    const single = replicateTable([REPS[0]!]);
    expect(() => fit(single, { equationId: 'deming', weighting: '1/SD2' })).not.toThrow();
  });
});

describe('F3: 1/SD² weighting on a Mean / SD / N table needs an SD in every used row', () => {
  const means = [5.0, 8.1, 11.0, 14.1, 17.0, 20.2, 22.9, 27.0];
  const sds: (number | null)[] = [0.25, 0.15, 0.15, 0.25, 0.25, 0.35, 0.32, 13.5];
  const ns = [3, 3, 3, 3, 3, 3, 3, 3];
  const summaryTable = (sdColumn: (number | null)[], exclusions: CellExclusion[] = []): XYTable => ({
    id: 't',
    name: 'Made-up means',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: X,
    subcolumnFormat: 'mean_sd_n',
    subcolumnCount: 3,
    series: [{ id: 's', name: 'Set B', subcolumns: [means, sdColumn, ns] }],
    exclusions,
  });
  const withSd = (row: number, v: number | null) => sds.map((s, r) => (r === row ? v : s));

  it('weights each mean by N/SD²', () => {
    const weighted = fit(summaryTable(sds), { weighting: '1/SD2' });
    const ref = weightedLine(X, means, sds.map((s, i) => ns[i]! / (s as number) ** 2));
    expect(rel(weighted.slope, ref.slope)).toBeLessThan(1e-6);
  });

  it('refuses a blank, zero, negative or excluded SD instead of using 1', () => {
    expect(() => fit(summaryTable(withSd(3, null)), { weighting: '1/SD2' })).toThrow(/"Set B", row 4 has no SD/);
    expect(() => fit(summaryTable(withSd(3, 0)), { weighting: '1/SD2' })).toThrow(/"Set B", row 4 has an SD of 0/);
    expect(() => fit(summaryTable(withSd(5, -2)), { weighting: '1/SD2' })).toThrow(/"Set B", row 6 has an SD of -2/);
    expect(() => fit(summaryTable(sds, [exclude('s', 1, 0)]), { weighting: '1/SD2' })).toThrow(/"Set B", row 1 has no SD/);
    expect(() => fit(summaryTable(withSd(3, null)), { weighting: '1/SD2' })).toThrow(
      /Enter it, exclude that row, or choose another weighting/,
    );
  });

  it('refuses a blank, zero, single, fractional or excluded N instead of counting it as 1', () => {
    const withN = (row: number, v: number | null): XYTable => {
      const t = summaryTable(sds);
      return { ...t, series: [{ ...t.series[0]!, subcolumns: [means, sds, ns.map((n, r) => (r === row ? v : n))] }] };
    };
    const refuse = (table: XYTable, what: RegExp) => expect(() => fit(table, { weighting: '1/SD2' })).toThrow(what);
    refuse(withN(7, null), /needs a whole N of 2 or more at every X\. "Set B", row 8 has no N/);
    refuse(withN(7, 0), /"Set B", row 8 has an N of 0/);
    refuse(withN(7, 1), /"Set B", row 8 has an N of 1/);
    refuse(withN(2, 1.5), /"Set B", row 3 has an N of 1\.5/);
    refuse(withN(2, -3), /"Set B", row 3 has an N of -3/);
    refuse(summaryTable(sds, [exclude('s', 2, 0)]), /"Set B", row 1 has no N/);
    refuse(withN(7, null), /Enter it, exclude that row, or choose another weighting/);
    // The same holds where N turns an SEM or a 95% CI into an SD.
    for (const subcolumnFormat of ['mean_sem_n', 'mean_ci_n'] as const) {
      refuse({ ...withN(7, null), subcolumnFormat }, /row 8 has no N/);
      refuse({ ...withN(7, 2.5), subcolumnFormat }, /row 8 has an N of 2\.5/);
    }
  });

  it('does not ask for N in a row that is excluded, or under another weighting', () => {
    const blankN: XYTable = (() => {
      const t = summaryTable(sds);
      return { ...t, series: [{ ...t.series[0]!, subcolumns: [means, sds, ns.map((n, r) => (r === 7 ? null : n))] }] };
    })();
    expect(() => fit({ ...blankN, exclusions: [exclude('s', 0, 7)] }, { weighting: '1/SD2' })).not.toThrow();
    for (const weighting of ['none', '1/Y2'] as const) {
      expect(fit(blankN, { weighting }).slope).toBe(fit(summaryTable(sds), { weighting }).slope);
    }
  });

  it('does not mind a missing SD in a row that is excluded, or under another weighting', () => {
    expect(() => fit(summaryTable(withSd(3, null), [exclude('s', 0, 3)]), { weighting: '1/SD2' })).not.toThrow();
    const a = fit(summaryTable(withSd(3, null)), { weighting: 'none' });
    const b = fit(summaryTable(sds), { weighting: 'none' });
    expect(a.slope).toBe(b.slope);
  });
});

describe('F9: a 95% CI half-width becomes an SD at 95%, whatever confidence the fit reports', () => {
  const means = [5.0, 8.1, 11.0, 14.1, 17.0, 20.2, 22.9, 27.0];
  const halfWidths = [0.6, 0.4, 0.9, 0.5, 1.4, 0.7, 2.2, 1.1];
  // Different N in each row: the t quantile then differs from row to row.
  const ns = [3, 8, 4, 12, 3, 6, 5, 20];
  const table: XYTable = {
    id: 't',
    name: 'Made-up means with CI',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: X,
    subcolumnFormat: 'mean_ci_n',
    subcolumnCount: 3,
    series: [{ id: 's', name: 'Set C', subcolumns: [means, halfWidths, ns] }],
    exclusions: [],
  };

  it('gives the same estimates and weights at alpha 0.05, 0.01 and 0.10', () => {
    const at05 = fit(table, { weighting: '1/SD2', alpha: 0.05 });
    const at01 = fit(table, { weighting: '1/SD2', alpha: 0.01 });
    const at10 = fit(table, { weighting: '1/SD2', alpha: 0.1 });
    for (const other of [at01, at10]) {
      expect(other.slope).toBe(at05.slope);
      expect(other.intercept).toBe(at05.intercept);
      expect(other.f.residuals.map((p) => p.weight)).toEqual(at05.f.residuals.map((p) => p.weight));
    }
    // N/SD² with SD = half-width / t(0.975, N − 1) × √N is t² / half-width².
    at01.f.residuals.forEach((pt, i) => {
      const t = tQuantile(0.975, ns[i]! - 1);
      expect(rel(pt.weight, (t * t) / halfWidths[i]! ** 2)).toBeLessThan(1e-10);
    });
    // The interval itself still follows the confidence level asked for.
    const width = (r: typeof at05) => {
      const p = r.f.parameters.find((q) => q.name === 'Slope')!;
      return p.ciUpper! - p.ciLower!;
    };
    expect(width(at01)).toBeGreaterThan(width(at05));
    expect(width(at05)).toBeGreaterThan(width(at10));
  });
});
