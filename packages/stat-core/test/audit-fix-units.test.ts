/**
 * The unit of the data must not change a result: a current in amperes (1e-12), a velocity in mol/s (1e-18) or
 * values of 1e90 give the same t, df, P, r and R² as the same numbers in everyday units.
 */
import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkspace,
  evaluateWorkspace,
  float32Number,
  fitNonlinear,
  type AnalysisDefinition,
  type ColumnTable,
  type DataTable,
  type XYTable,
} from '../src/index.js';
import { binaryScale, correlationFromSums, welchSatterthwaiteDf } from '../src/stats/scale-free.js';
import { lineCrossing } from '../src/nlreg/line-crossing.js';
import { welchTTest } from '../src/stats/ttest.js';

const SCALES = [1e-90, 1e-60, 1e-18, 1e-12, 1e-6, 1, 1e12, 1e60, 1e90];
const A = [12.1, 14.3, 11.8, 15.2, 13.9, 12.7, 16.1];
const B = [18.4, 21.7, 16.9, 24.3, 19.8, 22.6, 17.5];
const C = [13.2, 19.6, 15.5, 22.8, 14.1, 20.2, 18.8];

const close = (got: number | undefined, want: number | undefined, what: string): void => {
  expect(Number.isFinite(got), `${what}: ${got}`).toBe(true);
  expect(Math.abs(got! - want!), `${what}: ${got} instead of ${want}`).toBeLessThanOrEqual(1e-9 * Math.max(1e-12, Math.abs(want!)));
};

function evaluated(table: DataTable, spec: AnalysisDefinition['spec']): any {
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Units', now: '2026-01-01T00:00:00Z' });
  const analysis = { id: 'an', enabled: true, name: 'A', sourceId: table.id, spec } as AnalysisDefinition;
  return evaluateWorkspace({ ...ws, tables: [table], analyses: [analysis] }).snapshot.results.an;
}

const columns = (k: number): ColumnTable => ({
  id: 't',
  kind: 'column',
  name: 'Columns',
  exclusions: [],
  columns: [A, B, C].map((values, i) => ({ id: `c${i}`, name: `Group ${i + 1}`, values: values.map((v) => v * k) })),
} as unknown as ColumnTable);

const curve = (xs: number[], ys: number[], kx: number, ky: number): XYTable => ({
  id: 't',
  kind: 'xy',
  name: 'Curve',
  xFormat: 'numbers',
  xTitle: 'X',
  yTitle: 'Y',
  xValues: xs.map((x) => x * kx),
  subcolumnFormat: 'single',
  subcolumnCount: 1,
  exclusions: [],
  series: [{ id: 's', name: 'S', subcolumns: [ys.map((y) => y * ky)] }],
} as unknown as XYTable);

describe('ratios of squares', () => {
  it('give the very same degrees of freedom as the textbook formula for ordinary values', () => {
    for (const [vA, nA, vB, nB] of [[0.31, 6, 1.9, 9], [1e-7, 3, 4e-3, 12], [12.5, 30, 12.5, 30]] as const) {
      const textbook = ((vA + vB) * (vA + vB)) / ((vA * vA) / (nA - 1) + (vB * vB) / (nB - 1));
      expect(welchSatterthwaiteDf(vA, nA - 1, vB, nB - 1)).toBeCloseTo(textbook, 10);
    }
    expect(welchSatterthwaiteDf(0, 4, 2, 7)).toBe(7);
    expect(welchSatterthwaiteDf(0, 4, 0, 7)).toBeNaN();
  });

  it('scales by a power of two, and by 1 where there is no size', () => {
    expect(binaryScale(5)).toBe(4);
    expect(binaryScale(0)).toBe(1);
    expect(binaryScale(Number.NaN)).toBe(1);
    expect(binaryScale(Infinity)).toBe(1);
    expect(correlationFromSums(3, 2, 8)).toBeCloseTo(0.75, 15);
    expect(correlationFromSums(3e-180, 2e-180, 8e-180)).toBeCloseTo(0.75, 12);
    expect(correlationFromSums(3e180, 2e180, 8e180)).toBeCloseTo(0.75, 12);
  });

  it('finds where a shallow line crosses the X axis, and not where a level one would', () => {
    expect(lineCrossing(2e-18, -8e-18)).toBe(4);
    expect(lineCrossing(0, 3)).toBeNaN();
    expect(lineCrossing(3e-17, 2)).toBeNaN();
  });
});

describe('tests at any unit', () => {
  const welch = (k: number) => welchTTest(A.map((v) => v * k), B.map((v) => v * k));
  it.each(SCALES)('Welch t test at %s', (k) => {
    const got = welch(k);
    const want = welch(1);
    close(got.statistic, want.statistic, 't');
    close(got.df as number, want.df as number, 'df');
    close(got.pValue, want.pValue, 'P');
  });

  it.each(SCALES)('Pearson correlation at %s', (k) => {
    const spec = { kind: 'correlation', method: 'pearson' } as unknown as AnalysisDefinition['spec'];
    const flat = (r: unknown): number[] => (JSON.stringify(r).match(/-?\d+\.\d+(?:e-?\d+)?/g) ?? []).map(Number);
    const got = evaluated(columns(k), spec);
    const want = evaluated(columns(1), spec);
    expect(got, 'a result').toBeTruthy();
    const key = 'rMatrix';
    const g = flat(got[key]);
    const w = flat(want[key]);
    expect(g.length).toBe(w.length);
    g.forEach((v, i) => close(v, w[i], `r ${i}`));
  });

  it.each(['games_howell', 'dunnett_t3', 'tamhane_t2'])('%s keeps its P values', (method) => {
    const run = (k: number) =>
      evaluated(columns(k), { kind: 'one_way_anova', method: 'welch', postHoc: { method, family: 'all_pairs' } } as unknown as AnalysisDefinition['spec']);
    const p = (r: any): number[] => (r.postHoc?.comparisons ?? r.comparisons).map((c: any) => c.adjustedPValue ?? c.pValueAdjusted ?? c.pAdjusted ?? c.pValue);
    const want = p(run(1));
    expect(want).toHaveLength(3);
    for (const k of [1e-90, 1e-60, 1e90]) p(run(k)).forEach((v, i) => close(v, want[i], `${method} ${k} P ${i}`));
  });

  it('keeps the sphericity correction of repeated measures', () => {
    const run = (k: number) =>
      evaluated(columns(k), { kind: 'one_way_anova', method: 'rm_one_way', sphericityCorrection: 'geisser_greenhouse' } as unknown as AnalysisDefinition['spec']);
    const numbers = (r: any) => JSON.stringify(r, (key, v) => (/epsilon|pvalue|^f$|^df/i.test(key) || typeof v === 'object' ? v : undefined)).match(/-?\d+\.\d+(?:e-?\d+)?/g)!.map(Number);
    const want = numbers(run(1));
    expect(want.length).toBeGreaterThan(1);
    for (const k of [1e-90, 1e90]) numbers(run(k)).forEach((v, i) => close(v, want[i], `${k} number ${i}`));
  });
});

describe('fits at any unit', () => {
  const xs = [0.5, 1, 2, 4, 8, 16, 32, 64];
  const mm = [10.4, 18.1, 30.9, 46.2, 62.8, 74.9, 84.1, 87.2];
  const fit = (id: string, kx: number, ky: number): any => evaluated(curve(xs, mm, kx, ky), { kind: 'nonlinear_regression', equationId: id, alpha: 0.05, weighting: 'none' } as AnalysisDefinition['spec']).fits[0];

  it.each([1e-60, 1e-24, 1e-18, 1e-15, 1e-9, 1e30, 1e90])('a Michaelis–Menten curve with velocities of %s', (ky) => {
    const want = fit('michaelis_menten', 1, 1);
    const got = fit('michaelis_menten', 1, ky);
    expect(want.rSquared).toBeGreaterThan(0.99);
    expect(got.rSquared).toBeCloseTo(want.rSquared, 8);
    const km = (f: any) => f.parameters.find((p: any) => p.name === 'Km');
    for (const key of ['value', 'se', 'ciLower', 'ciUpper']) expect(km(got)[key] / km(want)[key], key).toBeCloseTo(1, 4);
  });

  it.each(['polynomial_quadratic', 'polynomial_cubic'])('%s against a concentration in mol/L', (id) => {
    const want = fit(id, 1, 1);
    for (const kx of [1e-6, 1e-9, 1e-12]) {
      const got = fit(id, kx, 1);
      expect(got.rSquared, `${kx}`).toBeCloseTo(want.rSquared, 8);
      got.parameters.forEach((p: any, j: number) => expect(p.value / p.se / (want.parameters[j].value / want.parameters[j].se), p.name).toBeCloseTo(1, 5));
    }
  });

  it('a falling, a growing and a dose-response curve in a unit of 1e-18', () => {
    const t = [0, 1, 2, 3, 4, 5, 6, 8, 10, 12];
    const logX = [-9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5];
    const data: Array<[string, number[], number[]]> = [
      ['one_phase_decay', t, t.map((x, i) => 10 + 90 * Math.exp(-0.35 * x) + (i % 3) - 1)],
      ['logistic_growth', t, t.map((x, i) => 90 / (1 + 30 * Math.exp(-0.9 * x)) + 0.4 * (i % 2))],
      ['dose_response_4pl_log_agonist', logX, logX.map((x, i) => 5 + 90 / (1 + 10 ** (-7 - x)) + (i % 3) - 1)],
    ];
    for (const [equation, x, y] of data) {
      const want = fitNonlinear(x, y, equation);
      const got = fitNonlinear(x, y.map((v) => v * 1e-18), equation);
      expect(want.rSquared, equation).toBeGreaterThan(0.98);
      expect(got.rSquared, equation).toBeCloseTo(want.rSquared, 7);
    }
  });
});

describe('a sample of a recording as text', () => {
  it('reads back as the very same 32-bit number, in as few digits as that takes', () => {
    const samples = new Float32Array([0, -0, 0.1, -61.73291, 1 / 3, 123456.789, 1e-30, 3.4e38, -1.17549435e-38, 1e-45, 16777217]);
    for (const v of samples) {
      const text = float32Number(v);
      expect(Math.fround(Number(text))).toBe(v === 0 ? 0 : v);
    }
    expect(Number(float32Number(Math.fround(0.1)))).toBe(0.1);
  });
});
