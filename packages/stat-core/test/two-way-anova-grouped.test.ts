import { describe, expect, it } from 'vitest';
import { evaluateAnalysisNode, type AnalysisResult, type GroupedTable } from '../src/index.js';

const SPEC = {
  kind: 'two_way_anova' as const,
  method: 'ordinary_type3' as const,
  postHoc: { method: 'tukey' as const, family: 'within_rows' as const, alpha: 0.05 },
  alpha: 0.05,
};

const grouped = (
  groups: Array<Array<Array<number | null>>>,
  rowLabels: string[],
  subcolumnFormat: GroupedTable['subcolumnFormat'] = 'replicates',
): GroupedTable => ({
  id: 't',
  name: 'T',
  kind: 'grouped',
  subcolumnFormat,
  subcolumnCount: groups[0]!.length,
  exclusions: [],
  rowLabels,
  groups: groups.map((subcolumns, i) => ({ id: `g${i}`, name: `Group ${'ABCD'[i]}`, subcolumns })),
});

const run = (t: GroupedTable) =>
  evaluateAnalysisNode({ id: 'a', name: 'x', sourceId: t.id, spec: SPEC, enabled: true }, t) as Extract<
    AnalysisResult,
    { kind: 'two_way_anova' }
  >;

const effect = (r: ReturnType<typeof run>, source: string) => r.effects.find((e) => e.source === source)!;

// 3 rows x 2 data sets, 3 replicates each (subcolumns are replicates; each array is one subcolumn over rows)
const RAW = [
  [
    [10, 14, 20],
    [12, 15, 22],
    [11, 17, 19],
  ],
  [
    [13, 18, 27],
    [15, 20, 25],
    [14, 21, 29],
  ],
];

describe('two-way ANOVA on grouped tables', () => {
  it('fits the main-effects model when each cell has one value (no replicates)', () => {
    const r = run(grouped([[[10, 14, 20]], [[13, 18, 27]]], ['Low', 'Mid', 'High']));
    expect(r.effects.map((e) => e.source)).toEqual(['row_factor', 'column_factor', 'residual']);
    expect(effect(r, 'residual').df).toBe(2);
    expect(effect(r, 'row_factor').df).toBe(2);
    expect(effect(r, 'column_factor').df).toBe(1);
    // Additive-model SS by hand: grand mean 17, row means 11.5/16/23.5, column means 14.667/19.333
    expect(effect(r, 'row_factor').ss).toBeCloseTo(2 * ((11.5 - 17) ** 2 + (16 - 17) ** 2 + (23.5 - 17) ** 2), 8);
    expect(effect(r, 'column_factor').ss).toBeCloseTo(3 * ((14 + 2 / 3 - 17) ** 2 + (19 + 1 / 3 - 17) ** 2), 8);
    expect((r as { warnings?: string[] }).warnings?.[0]).toMatch(/no replicates/i);
  });

  it('gives the same ANOVA from Mean/SD/N as from the raw replicates', () => {
    const raw = run(grouped(RAW, ['Low', 'Mid', 'High']));
    const cells = RAW.map((sub) =>
      [0, 1, 2].map((row) => {
        const v = sub.map((sc) => sc[row]!);
        const m = v.reduce((a, b) => a + b, 0) / v.length;
        const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
        return { m, sd, n: v.length };
      }),
    );
    const summary = grouped(
      cells.map((rows) => [rows.map((c) => c.m), rows.map((c) => c.sd), rows.map((c) => c.n)]),
      ['Low', 'Mid', 'High'],
      'mean_sd_n',
    );
    const fromSummary = run(summary);
    for (const source of ['interaction', 'row_factor', 'column_factor', 'residual']) {
      expect(effect(fromSummary, source).ss).toBeCloseTo(effect(raw, source).ss, 8);
      expect(effect(fromSummary, source).df).toBe(effect(raw, source).df);
    }
    expect(effect(fromSummary, 'column_factor').pValue).toBeCloseTo(effect(raw, 'column_factor').pValue!, 10);
  });

  it('accepts SEM instead of SD', () => {
    const raw = run(grouped(RAW, ['Low', 'Mid', 'High']));
    const semTable = grouped(
      RAW.map((sub) => {
        const rows = [0, 1, 2].map((row) => {
          const v = sub.map((sc) => sc[row]!);
          const m = v.reduce((a, b) => a + b, 0) / 3;
          const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / 2);
          return [m, sd / Math.sqrt(3), 3];
        });
        return [rows.map((x) => x[0]!), rows.map((x) => x[1]!), rows.map((x) => x[2]!)];
      }),
      ['Low', 'Mid', 'High'],
      'mean_sem_n',
    );
    expect(effect(run(semTable), 'residual').ss).toBeCloseTo(effect(raw, 'residual').ss, 8);
  });

  it('ignores empty rows instead of treating them as missing cells', () => {
    const withBlankRows = RAW.map((sub) => sub.map((sc) => [...sc, null, null, null]));
    const a = run(grouped(RAW, ['Low', 'Mid', 'High']));
    const b = run(grouped(withBlankRows, ['Low', 'Mid', 'High', 'Row 4', 'Row 5', 'Row 6']));
    expect(effect(b, 'row_factor').df).toBe(2);
    expect(effect(b, 'interaction').f).toBeCloseTo(effect(a, 'interaction').f!, 10);
  });

  it('keeps rows with blank or repeated titles separate', () => {
    const named = run(grouped(RAW, ['Low', 'Mid', 'High']));
    const blank = run(grouped(RAW, ['', '', '']));
    const repeated = run(grouped(RAW, ['Dose', 'Dose', 'Dose']));
    expect(effect(blank, 'row_factor').df).toBe(2);
    expect(effect(repeated, 'row_factor').ss).toBeCloseTo(effect(named, 'row_factor').ss, 8);
  });

  it('includes values typed below the last row title', () => {
    const r = run(grouped(RAW, ['Low', 'Mid']));
    expect(effect(r, 'row_factor').df).toBe(2);
  });

  it('explains what is missing instead of returning an empty table', () => {
    const oneSet = grouped([RAW[0]!, [[null, null, null], [null, null, null], [null, null, null]]], ['Low', 'Mid', 'High']);
    expect(() => run(oneSet)).toThrow(/at least 2 rows and 2 data sets/);
  });

  it("fits the main-effects model when the interaction is turned off", () => {
    const t = grouped(RAW, ["Low", "Mid", "High"]);
    const r = evaluateAnalysisNode({ id: "a", name: "x", sourceId: "t", spec: { ...SPEC, includeInteraction: false }, enabled: true }, t) as ReturnType<typeof run>;
    expect(r.effects.map((e) => e.source)).toEqual(["row_factor", "column_factor", "residual"]);
    const full = run(t);
    expect(effect(r, "residual").ss).toBeCloseTo(effect(full, "residual").ss + effect(full, "interaction").ss, 8);
  });

  it("compares column means (main column effect) and supports Fisher LSD, BY FDR and swapped direction", () => {
    const t = grouped(RAW, ["Low", "Mid", "High"]);
    const go = (postHoc: Record<string, unknown>) =>
      (evaluateAnalysisNode({ id: "a", name: "x", sourceId: "t", spec: { ...SPEC, postHoc }, enabled: true } as never, t) as ReturnType<typeof run>).postHoc!;
    const lsd = go({ method: "fisher_lsd", family: "main_columns" });
    expect(lsd.family).toBe("main_columns");
    expect(lsd.comparisons).toHaveLength(1);
    expect(lsd.comparisons[0]!.adjustedPValue).toBeCloseTo(lsd.comparisons[0]!.rawPValue, 12);
    const swapped = go({ method: "fisher_lsd", family: "main_columns", swapDirection: true });
    expect(swapped.comparisons[0]!.meanDiff).toBeCloseTo(-lsd.comparisons[0]!.meanDiff, 12);
    const rows = go({ method: "by_fdr", family: "main_rows" });
    expect(rows.comparisons).toHaveLength(3);
    for (const c of rows.comparisons) expect(c.adjustedPValue).toBeGreaterThanOrEqual(c.rawPValue);
    const ctrl = go({ method: "bonferroni", family: "within_rows", compare: "vs_control", controlGroupId: "Group A" });
    expect(ctrl.comparisons).toHaveLength(3);
  });

  it("reports residual normality and heteroscedasticity checks when asked", () => {
    const t = grouped(RAW, ["Low", "Mid", "High"]);
    const r = evaluateAnalysisNode({ id: "a", name: "x", sourceId: "t", spec: { ...SPEC, residuals: { normalityTests: true, spearmanHeteroscedasticity: true } }, enabled: true }, t) as ReturnType<typeof run>;
    expect(r.residualDiagnostics?.n).toBe(18);
    expect(r.residualDiagnostics?.normality?.map((x) => x.test)).toHaveLength(3);
    expect(Number.isFinite(r.residualDiagnostics?.heteroscedasticity?.rho)).toBe(true);
  });

  it("analyzes only the chosen data sets and uses the analysis factor names", () => {
    const t = grouped([...RAW, RAW[0]!], ["Low", "Mid", "High"]);
    const r = evaluateAnalysisNode({ id: "a", name: "x", sourceId: "t", spec: { ...SPEC, columnIds: ["g0", "g1"], rowFactorName: "Dose", columnFactorName: "Strain" }, enabled: true }, t) as ReturnType<typeof run>;
    expect(effect(r, "column_factor").df).toBe(1);
    expect(effect(r, "row_factor").label).toBe("Dose");
    expect(effect(r, "column_factor").label).toBe("Strain");
  });

  it("one-way ANOVA reports residual checks when asked", () => {
    const t = { id: "c", name: "C", kind: "column" as const, exclusions: [], columns: [
      { id: "a", name: "A", values: [1, 2, 3, 4] }, { id: "b", name: "B", values: [3, 5, 4, 6] }, { id: "c", name: "C", values: [7, 8, 6, 9] } ] };
    const r = evaluateAnalysisNode({ id: "a", name: "x", sourceId: "c", spec: { kind: "one_way_anova", method: "ordinary", residuals: { normalityTests: true } }, enabled: true }, t as never) as { residualDiagnostics?: { n: number; residuals: number[]; normality?: unknown[] } };
    expect(r.residualDiagnostics?.n).toBe(12);
    expect(r.residualDiagnostics?.residuals.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 10);
    expect(r.residualDiagnostics?.normality).toHaveLength(3);
  });
});
