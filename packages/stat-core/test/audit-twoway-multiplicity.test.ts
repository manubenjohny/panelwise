/**
 * Numbers audit: two-way ANOVA multiple comparisons, repeated-measures mixed models and multiple
 * t tests, run end to end through evaluateAnalysisNode (the path the app uses).
 *
 * References: NumPy least squares with sum-to-zero coding (Type III SS) and least-squares (LS) means,
 * SciPy t / studentized-range distributions — see the Python in each comment (scratch copy:
 * %TEMP%/claude/.../scratchpad/audit/core/r4.py). Tests whose title names a wrong behaviour (they
 * were titled "BUG: …") are regression tests for bugs the audit found and that have been fixed; their
 * "today" comments describe the old, wrong numbers.
 */

import { describe, expect, it } from 'vitest';
import { evaluateAnalysisNode } from '../src/index.js';

const run = (spec: any, table: any): any =>
  evaluateAnalysisNode({ id: 'a', name: 'a', sourceId: table.id, enabled: true, spec } as any, table);

// 3 rows (Low/Mid/High) × 2 data sets (A, B), 3 replicate subcolumns, two cells with a blank → unbalanced.
// Cells: Low/A 10,12,11  Mid/A 14,15  High/A 20,22,19  Low/B 13,15,14  Mid/B 18,20,21  High/B 27,29
const UNBALANCED: any = {
  id: 't',
  name: 'T',
  kind: 'grouped',
  subcolumnFormat: 'replicates',
  subcolumnCount: 3,
  exclusions: [],
  rowLabels: ['Low', 'Mid', 'High'],
  groups: [
    { id: 'g0', name: 'A', subcolumns: [[10, 14, 20], [12, 15, 22], [11, null, 19]] },
    { id: 'g1', name: 'B', subcolumns: [[13, 18, 27], [15, 20, null], [14, 21, 29]] },
  ],
};

const twoWay = (postHoc: any) => run({ kind: 'two_way_anova', method: 'ordinary_type3', alpha: 0.05, postHoc }, UNBALANCED);

describe('audit: ordinary two-way ANOVA (unbalanced, Type III)', () => {
  it('Type III ANOVA table matches OLS with sum-to-zero contrasts', () => {
    // r4.py: SS row 364.1666666666666 (2, F 115, p 1.25586741255144e-07); col 107.4404761904762 (1, F 67.85714285714288,
    // p 9.10450451613637e-06); interaction 14.525641025641036 (2, F 4.587044534412959, p 0.03858569238947691); SSE 15.8333 df 10
    const r = twoWay(undefined);
    const e = (s: string) => r.effects.find((x: any) => x.source === s);
    expect(e('row_factor').ss).toBeCloseTo(364.1666666666666, 9);
    expect(e('column_factor').ss).toBeCloseTo(107.4404761904762, 9);
    expect(e('column_factor').pValue).toBeCloseTo(9.10450451613637e-6, 14);
    expect(e('interaction').ss).toBeCloseTo(14.525641025641036, 9);
    expect(e('interaction').pValue).toBeCloseTo(0.03858569238947691, 12);
    expect(e('residual').df).toBe(10);
  });

  it('within-row comparisons use the pooled MSE (1.58333, df 10): raw P per row is right', () => {
    // r4.py within rows: Low diff -3 se 1.0274023338281626 p 0.015300851165890007; Mid -5.1667 p 0.001146727595429036;
    // High -7.6667 p 5.538327749929516e-05
    const c = twoWay({ method: 'sidak', family: 'within_rows', alpha: 0.05 }).postHoc.comparisons;
    expect(c.map((x: any) => x.rawPValue)).toEqual(
      [0.015300851165890007, 0.001146727595429036, 5.538327749929516e-5].map((v) => expect.closeTo(v, 13)),
    );
    expect(c[0].se).toBeCloseTo(1.0274023338281626, 12);
  });

  it('"Šídák" within-row comparisons are not corrected across rows (each row is its own family; with two data sets nothing is corrected)', () => {
    // Family = the 3 within-row comparisons the user asked for. Šídák: 1-(1-p)^3
    // -> Low 0.04520378753324927, Mid 0.0034362393416812465, High 0.0001661406307456037
    // (GraphPad Prism's output for this layout reports "Number of families 1, Number of comparisons per family 3".)
    // Panelwise today: adjustedPValue === rawPValue (0.0153, 0.00115, 5.5e-5).
    const c = twoWay({ method: 'sidak', family: 'within_rows', alpha: 0.05 }).postHoc.comparisons;
    expect(c.map((x: any) => x.adjustedPValue)).toEqual(
      [0.04520378753324927, 0.0034362393416812465, 0.0001661406307456037].map((v) => expect.closeTo(v, 12)),
    );
  });

  it('main column-effect comparison on unbalanced data compares raw pooled means, not LS means, so it contradicts the Type III F test', () => {
    // LS (unweighted cell-mean) marginal means: A 15.2778, B 20.5556 -> diff -5.27777777777778,
    // SE sqrt(MSE*Σ(1/n_ij)/9) = 0.6406979219261553, t -8.237544710479145, t^2 = 67.857 = the Type III column F,
    // two-sided P 9.104504516136313e-06 (identical to the ANOVA's column-factor P).
    // Panelwise today: diff -4.25 (raw means 15.375 vs 19.625), SE 0.6292, P 5.01e-05.
    const c = twoWay({ method: 'sidak', family: 'main_columns', alpha: 0.05 }).postHoc.comparisons[0];
    expect(c.meanDiff).toBeCloseTo(-5.27777777777778, 10);
    expect(c.se).toBeCloseTo(0.6406979219261553, 10);
    expect(c.adjustedPValue).toBeCloseTo(9.104504516136313e-6, 12);
  });

  it('main row-effect Tukey comparisons on unbalanced data use raw pooled means, not LS means', () => {
    // LS means over columns: Low 12.5, Mid 17.0833, High 24.1667.
    // Low-Mid diff -4.583333333333336 se 0.770551750371122 Tukey P stats.studentized_range.sf(|d|/se*√2, 3, 10) = 0.0003772884089552342
    // Panelwise today: diff -5.1, se 0.7619, P 0.000145.
    const c = twoWay({ method: 'tukey', family: 'main_rows', alpha: 0.05 }).postHoc.comparisons[0];
    expect(c.meanDiff).toBeCloseTo(-4.583333333333336, 10);
    expect(c.se).toBeCloseTo(0.770551750371122, 10);
    expect(c.adjustedPValue).toBeCloseTo(0.0003772884089552342, 9);
  });
});

// Mixed design: rows = time (repeated), columns = 2 groups, 4 subjects (subcolumns) per group.
const mixed = (rowLabels: string[]): any => ({
  id: 't',
  name: 'T',
  kind: 'grouped',
  subcolumnFormat: 'replicates',
  subcolumnCount: 4,
  exclusions: [],
  rowLabels,
  groups: [
    { id: 'a', name: 'Ctrl', subcolumns: [[10, 12, 15], [8, 9, 13], [11, 14, 14], [9, 10, 16]] },
    { id: 'b', name: 'Drug', subcolumns: [[12, 16, 22], [10, 15, 20], [13, 17, 19], [11, 18, 23]] },
  ],
});
const remlRow = (labels: string[], postHoc?: any) =>
  run({ kind: 'reml_mixed', design: 'two_way_rm_row', dfMethod: 'satterthwaite', ...(postHoc ? { postHoc } : {}) }, mixed(labels));

describe('audit: repeated-measures two-way (the mixed model the app uses whenever comparisons are requested)', () => {
  it('with titled rows, F tests equal the uncorrected RM ANOVA and between-group comparisons use the pooled error with Satterthwaite df', () => {
    // Balanced RM ANOVA (hand): SS time 210.5833 (2), group 126.0417 (1), int 21.5833 (2), subj(group) 23.5833 (6), resid 21.1667 (12)
    // F int = 10.7917/1.76389 = 6.11811023622047, F time 59.69291338582676, F group 126.0417/3.93056 = 32.06713780918725
    // Comparison at a time point: MS_pooled = (MS_subj + 2 MS_res)/3 = 2.48611, SE = sqrt(MS_pooled·(1/4+1/4)) = 1.114924013354971,
    // Satterthwaite df = (MS_subj + 2 MS_res)^2 / (MS_subj^2/6 + (2 MS_res)^2/12) = 15.4006248497957
    const r = remlRow(['T1', 'T2', 'T3'], { method: 'sidak', family: 'within_rows' });
    const fe = (s: string) => r.fixedEffects.find((f: any) => f.source === s);
    expect(fe('Row Factor × Column Factor').f).toBeCloseTo(6.11811023622047, 5);
    expect(fe('Row Factor').f).toBeCloseTo(59.69291338582676, 4);
    expect(fe('Column Factor').f).toBeCloseTo(32.06713780918725, 4);
    expect(r.postHoc.comparisons[0].se).toBeCloseTo(1.114924013354971, 6);
    expect(r.postHoc.comparisons[0].df).toBeCloseTo(15.4006248497957, 4);
  });

  it('rows below the last row title are silently dropped from the mixed model (here time point 3 disappears)', () => {
    // Same data, only the first two rows titled. The ordinary-ANOVA path names the third row "Row 3" and keeps it;
    // the mixed model drops it: Row Factor dfNum becomes 1 and F 62.49 instead of 2 and 59.69, with no warning.
    const r = remlRow(['T1', 'T2']);
    const fe = (s: string) => r.fixedEffects.find((f: any) => f.source === s);
    expect(fe('Row Factor').dfNum).toBe(2);
    expect(fe('Row Factor').f).toBeCloseTo(59.69291338582676, 4);
  });

  it('repeated or blank row titles merge time points; the mixed model then returns no F or P at all', () => {
    // Titles ['', '', ''] or ['Day 1', 'Day 1', 'Day 2'] are separate rows of data. Today: varianceComponents [] and
    // every fixed effect has f = NaN/null, P = null (the GLM path, which de-duplicates names, gives the right answer).
    for (const labels of [['', '', ''], ['Day 1', 'Day 1', 'Day 2']]) {
      const r = remlRow(labels);
      const fe = (s: string) => r.fixedEffects.find((f: any) => f.source === s);
      expect(fe('Row Factor × Column Factor').f).toBeCloseTo(6.11811023622047, 5);
    }
  });
});

describe('audit: one-way repeated-measures mixed model', () => {
  const M = [[10, 12, 15], [8, 9, 13], [11, 14, 14], [9, 10, 16], [12, 12, 18], [7, 11, 12]];
  const col = (rowTitles?: string[]): any => ({
    id: 't',
    name: 'T',
    kind: 'column',
    matchedRows: true,
    exclusions: [],
    rowTitles,
    columns: [0, 1, 2].map((j) => ({ id: `c${j}`, name: `C${j}`, values: M.map((r) => r[j]) })),
  });

  it('untitled rows: F equals the RM ANOVA F (24.21568627450978, df 2,10, P 0.000146814706115124)', () => {
    const r = run({ kind: 'reml_mixed', design: 'one_way_rm' }, col());
    expect(r.fixedEffects[0].f).toBeCloseTo(24.21568627450978, 5);
    expect(r.fixedEffects[0].dfDen).toBeCloseTo(10, 6);
  });

  it('rows that share a title (e.g. labelled by sex M/F) are merged into one subject', () => {
    // Six subjects titled M,F,M,F,M,F. Today the model sees 2 subjects: F 21.52, dfDen 14, P 5.36e-05.
    const r = run({ kind: 'reml_mixed', design: 'one_way_rm' }, col(['M', 'F', 'M', 'F', 'M', 'F']));
    expect(r.fixedEffects[0].f).toBeCloseTo(24.21568627450978, 5);
    expect(r.fixedEffects[0].dfDen).toBeCloseTo(10, 6);
    expect(r.fixedEffects[0].pValue).toBeCloseTo(0.000146814706115124, 9);
  });
});

describe('audit: multiple t tests (one per row)', () => {
  // Rows R1, R2; A = 10..14 / 20..24, B = 15,17,16,19,18 / 26,27,29,28,30 (replicate i of A paired with replicate i of B)
  const T: any = {
    id: 't',
    name: 'T',
    kind: 'grouped',
    subcolumnFormat: 'replicates',
    subcolumnCount: 5,
    exclusions: [],
    rowLabels: ['R1', 'R2'],
    groups: [
      { id: 'a', name: 'A', subcolumns: [[10, 20], [11, 21], [12, 22], [13, 23], [14, 24]] },
      { id: 'b', name: 'B', subcolumns: [[15, 26], [17, 27], [16, 29], [19, 28], [18, 30]] },
    ],
  };

  it('parametric paired / unpaired and Mann-Whitney report the difference as A − B (negative here)', () => {
    for (const opt of [{ paired: true }, {}, { nonparametric: true }]) {
      const r = run({ kind: 'multiple_t_tests', correction: 'none', ...opt }, T);
      expect(r.rows[0].difference).toBeCloseTo(-5, 10);
      expect(r.rows[1].difference).toBeCloseTo(-6, 10);
    }
  });

  it('paired nonparametric (Wilcoxon) reports the difference as B − A, the opposite sign of every other variant and of the "Mean of A / Mean of B" columns', () => {
    // Hodges-Lehmann of A−B for R1 (diffs -5,-6,-4,-6,-4) = -5; today +5 (wilcoxonSignedRank(a, b) differences b − a).
    const r = run({ kind: 'multiple_t_tests', correction: 'none', paired: true, nonparametric: true }, T);
    expect(r.rows[0].difference).toBeCloseTo(-5, 10);
    expect(r.rows[1].difference).toBeCloseTo(-6, 10);
  });
});

describe('follow-ups to the audit fixes', () => {
  const raw = [0.015300851165890007, 0.001146727595429036, 5.538327749929516e-5]; // within-row P values above

  it('Holm–Šídák corrects the whole within-row family and reports no confidence interval (as Prism)', () => {
    const ph = twoWay({ method: 'holm_sidak', family: 'within_rows', alpha: 0.05 }).postHoc;
    // Step-down over m = 3: smallest P × 3 comparisons, next × 2, largest as is.
    expect(ph.comparisons.map((x: any) => x.adjustedPValue)).toEqual(
      [raw[0]!, 1 - (1 - raw[1]!) ** 2, 1 - (1 - raw[2]!) ** 3].map((v) => expect.closeTo(v, 12)),
    );
    for (const c of ph.comparisons) expect(c.ciLower === undefined && c.ciUpper === undefined).toBe(true);
    const col: any = { id: 'c', name: 'C', kind: 'column', exclusions: [], columns: [
      { id: 'a', name: 'A', values: [1, 2, 3, 4] }, { id: 'b', name: 'B', values: [3, 5, 4, 6] }, { id: 'c', name: 'C', values: [7, 8, 6, 9] }] };
    const one = run({ kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'holm_sidak', family: 'all_pairs' } }, col).postHoc;
    for (const c of one.comparisons) expect(c.ciLower === undefined && c.ciUpper === undefined).toBe(true);
  });

  it('reports the family: one family of 3 for Šídák within rows, one family per row for Tukey', () => {
    const sidak = twoWay({ method: 'sidak', family: 'within_rows', alpha: 0.05 }).postHoc;
    expect([sidak.familyCount, sidak.comparisonsPerFamily]).toEqual([1, 3]);
    const tukey = twoWay({ method: 'tukey', family: 'within_rows', alpha: 0.05 }).postHoc;
    expect([tukey.familyCount, tukey.comparisonsPerFamily]).toEqual([3, 1]);
    // Mixed model: same one-family Šídák correction.
    const reml = remlRow(['T1', 'T2', 'T3'], { method: 'sidak', family: 'within_rows' }).postHoc;
    expect(reml.familyCount).toBe(1);
    for (const c of reml.comparisons) expect(c.adjustedPValue).toBeCloseTo(1 - (1 - c.rawPValue) ** 3, 12);
  });

  it('main-effect comparison agrees with the column F test in the main-effects model and with an empty cell', () => {
    const colF = (r: any) => r.effects.find((e: any) => e.source === 'column_factor');
    const missing: any = {
      ...UNBALANCED,
      groups: [UNBALANCED.groups[0], { id: 'g1', name: 'B', subcolumns: [[13, 18, null], [15, 20, null], [14, 21, null]] }],
    };
    for (const r of [
      run({ kind: 'two_way_anova', method: 'ordinary_type3', alpha: 0.05, includeInteraction: false, postHoc: { method: 'sidak', family: 'main_columns' } }, UNBALANCED),
      run({ kind: 'two_way_anova', method: 'ordinary_type3', alpha: 0.05, postHoc: { method: 'sidak', family: 'main_columns' } }, missing),
    ]) {
      const c = r.postHoc.comparisons[0];
      expect((c.meanDiff / c.se) ** 2).toBeCloseTo(colF(r).f, 8);
      expect(c.adjustedPValue).toBeCloseTo(colF(r).pValue, 12);
    }
  });
});
