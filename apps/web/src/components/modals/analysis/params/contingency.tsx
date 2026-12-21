import { getEffectiveCellValue, type AnalysisSpec, type ContingencyAnalysisSpec, maxOfAll } from '@sigcurve/stat-core';
import type { ParamsContext, ParamsFormDef, ParamsFormProps } from '../types';
import { Check, ConfidenceLevel, confidencePercent, DataArrangement, Field, Group, Note, Question, Radio, Select } from '../widgets';
import { uniqueNames } from '../dataSets';
import { cleanReport, correctionLine, FamilyCorrectionChooser, OutputOptions, outputLine } from './tableOptions';

/* Parameters: Contingency Table (Chi-square and Fisher's exact test) — Prism's two tabs,
 * "Main Calculations" and "Options". */

type Draft = ContingencyAnalysisSpec;
type Method = Draft['method'];
type Effects = NonNullable<Draft['effects']>;

/** The table exactly as the engine reads it: every row up to the longest column, every column,
 * blank or excluded cells counted as 0 and decimals rounded. */
interface Shape {
  rows: number;
  cols: number;
  rowNames: string[];
  colNames: string[];
  total: number;
  emptyRows: string[];
  emptyCols: string[];
  /** Smallest expected count (only when no row or column is empty). */
  minExpected: number | null;
  hasDecimals: boolean;
  is2x2: boolean;
  /** Two columns (or two rows) and three or more ordered categories on the other side. */
  trendOk: boolean;
}

function shapeOf(ctx: ParamsContext): Shape | null {
  const t = ctx.table;
  if (t.kind !== 'contingency') return null;
  const rows = maxOfAll(t.rowLabels.length, 0, t.columns.map((c) => c.counts.length));
  const cols = t.columns.length;
  let hasDecimals = false;
  const counts = Array.from({ length: rows }, (_, r) =>
    t.columns.map((c) => {
      const v = getEffectiveCellValue(t, { columnId: c.id, subcolumnIndex: 0, rowIndex: r });
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return 0;
      if (!Number.isInteger(v)) hasDecimals = true;
      return Math.round(v);
    }),
  );
  const rowNames = uniqueNames(
    Array.from({ length: rows }, (_, r) => t.rowLabels[r]),
    'Row',
  );
  const colNames = t.columns.map((c, j) => c.name?.trim() || ctx.dataSets[j]?.name || `Column ${j + 1}`);
  const rowTot = counts.map((row) => row.reduce((a, b) => a + b, 0));
  const colTot = Array.from({ length: cols }, (_, j) => counts.reduce((a, row) => a + (row[j] ?? 0), 0));
  const total = rowTot.reduce((a, b) => a + b, 0);
  const emptyRows = rowNames.filter((_, i) => rowTot[i] === 0);
  const emptyCols = colNames.filter((_, j) => colTot[j] === 0);
  let minExpected: number | null = null;
  if (total > 0 && emptyRows.length === 0 && emptyCols.length === 0) {
    for (let r = 0; r < rows; r++) {
      for (let j = 0; j < cols; j++) {
        const e = ((rowTot[r] ?? 0) * (colTot[j] ?? 0)) / total;
        minExpected = minExpected === null ? e : Math.min(minExpected, e);
      }
    }
  }
  return {
    rows,
    cols,
    rowNames,
    colNames,
    total,
    emptyRows,
    emptyCols,
    minExpected,
    hasDecimals,
    is2x2: rows === 2 && cols === 2,
    trendOk: (rows === 2 || cols === 2) && Math.max(rows, cols) >= 3,
  };
}

/** What an analysis without `effects` reported (before the effect sizes could be chosen). */
const LEGACY_EFFECTS: Effects = { relativeRisk: true, difference: true, oddsRatio: true, diagnostic: true };

const ODDS_CI: Record<NonNullable<Draft['ciMethod']>, string> = {
  baptista_pike: 'Baptista-Pike',
  woolf: 'Woolf (logit)',
};
const RR_CI: Record<NonNullable<Draft['rrCiMethod']>, string> = {
  koopman: 'Koopman asymptotic score',
  katz: 'Katz (log)',
};
const DIFF_CI: Record<NonNullable<Draft['diffCiMethod']>, string> = {
  newcombe_wilson_cc: 'Newcombe/Wilson with continuity correction',
  newcombe_wilson: 'Newcombe/Wilson without continuity correction',
  asymptotic: 'asymptotic (pooled SE)',
};
const PROP_CI: Record<NonNullable<Draft['propCiMethod']>, string> = {
  wilson_brown: 'hybrid Wilson/Brown',
  wilson: 'Wilson',
  clopper_pearson: 'Clopper-Pearson',
};

function testLine(d: Draft, sh: Shape): string {
  const size = `${sh.rows} × ${sh.cols}`;
  const one = d.tails === 'one' && sh.is2x2;
  if (d.method === 'fisher_exact') {
    return sh.is2x2
      ? one
        ? "Fisher's exact test, one-sided P value (the tail in the direction of the data)"
        : "Fisher's exact test, two-sided P value"
      : `Fisher's exact test extended to the ${size} table (Freeman–Halton), two-sided P value`;
  }
  if (d.method === 'chi_square_trend') {
    // The engine treats the columns as the ordered groups when there are two rows.
    const byCols = sh.rows === 2;
    const k = byCols ? sh.cols : sh.rows;
    return byCols
      ? `Chi-square test for trend (Cochran–Armitage), df = 1: the proportion in the top row across the ${k} columns, ordered left to right (scores 1 to ${k})`
      : `Chi-square test for trend (Cochran–Armitage), df = 1: the proportion in the left column across the ${k} rows, ordered top to bottom (scores 1 to ${k})`;
  }
  const df = Math.max(0, (sh.rows - 1) * (sh.cols - 1));
  const yates = sh.is2x2 ? (d.yatesCorrection ? " with Yates' continuity correction" : " without Yates' correction") : '';
  return `Chi-square test${yates}, df = ${df}, ${one ? 'one-sided P value (half the two-sided P)' : 'two-sided P value'}`;
}

function Body({ tab, spec, set, ctx }: ParamsFormProps<Draft>) {
  const sh = shapeOf(ctx);
  if (!sh) {
    return (
      <div className="sc-ap-tab">
        <Note tone="warn">Chi-square and Fisher's exact tests analyze a Contingency table. Choose a Contingency table to analyze.</Note>
      </div>
    );
  }
  const big = !sh.is2x2;
  const setMethod = (m: Method) => set({ method: m });
  const effects = spec.effects ?? LEGACY_EFFECTS;
  const setEffect = (patch: Partial<Effects>) => set((s) => ({ ...s, effects: { ...(s.effects ?? LEGACY_EFFECTS), ...patch } }));

  if (tab === 'options') {
    return (
      <div className="sc-ap-tab">
        <Question disabled={big}>P value</Question>
        <Group disabled={big}>
          <Radio
            name="ap-ct-tails"
            value="two"
            current={big ? 'two' : (spec.tails ?? 'two')}
            onChange={() => set({ tails: 'two' })}
            label="Two-sided. Recommended."
            testId="ap-ct-two-sided"
          />
          <Radio
            name="ap-ct-tails"
            value="one"
            current={big ? 'two' : (spec.tails ?? 'two')}
            onChange={() => set({ tails: 'one' })}
            label="One-sided."
            hint={
              big
                ? 'Only for 2 × 2 tables.'
                : "Only if you predicted the direction of the difference before collecting data. Fisher's test reports the tail in the direction of the data; the chi-square P is halved."
            }
            testId="ap-ct-one-sided"
          />
        </Group>

        <Question disabled={big}>Methods to compute confidence intervals (2 × 2 tables only)</Question>
        <Group disabled={big}>
          <Field label="Relative risk:" disabled={big}>
            <Select
              value={spec.rrCiMethod ?? 'katz'}
              onChange={(v) => set({ rrCiMethod: v })}
              width={360}
              options={[
                { value: 'koopman', label: 'Koopman asymptotic score (recommended)' },
                { value: 'katz', label: 'Katz (log)' },
              ]}
              disabled={big}
              testId="ap-ct-rr-ci"
            />
          </Field>
          <Field label="Difference between proportions (and NNT):" disabled={big}>
            <Select
              value={spec.diffCiMethod ?? 'newcombe_wilson'}
              onChange={(v) => set({ diffCiMethod: v })}
              width={360}
              options={[
                { value: 'newcombe_wilson_cc', label: 'Newcombe/Wilson with continuity correction (recommended)' },
                { value: 'newcombe_wilson', label: 'Newcombe/Wilson without continuity correction' },
                { value: 'asymptotic', label: 'Asymptotic' },
              ]}
              disabled={big}
              testId="ap-ct-diff-ci"
            />
          </Field>
          <Field label="Odds ratio:" disabled={big}>
            <Select
              value={spec.ciMethod ?? 'baptista_pike'}
              onChange={(v) => set({ ciMethod: v })}
              width={360}
              options={[
                { value: 'baptista_pike', label: 'Baptista-Pike (recommended)' },
                { value: 'woolf', label: 'Woolf (logit)' },
              ]}
              disabled={big}
              testId="ap-ct-or-ci"
            />
          </Field>
          <Field label="Sensitivity, specificity, predictive values:" disabled={big}>
            <Select
              value={spec.propCiMethod ?? 'wilson'}
              onChange={(v) => set({ propCiMethod: v })}
              width={360}
              options={[
                { value: 'wilson_brown', label: 'Hybrid Wilson/Brown (recommended)' },
                { value: 'wilson', label: 'Wilson' },
                { value: 'clopper_pearson', label: 'Clopper-Pearson "exact"' },
              ]}
              disabled={big}
              testId="ap-ct-prop-ci"
            />
          </Field>
        </Group>

        <Question>Confidence level</Question>
        <Field label="Confidence level:">
          <ConfidenceLevel alpha={spec.alpha} onChange={(a) => set({ alpha: a })} testId="ap-ct-conf" />
        </Field>
        <p className="sc-ap-text muted">
          Also the significance threshold: a P value below α = {Number((spec.alpha ?? 0.05).toFixed(4))} is reported as
          statistically significant.
        </p>

        <OutputOptions report={spec.report} setReport={(r) => set({ report: r })} prefix="ap-ct" />
      </div>
    );
  }

  const chiChosen = spec.method === 'chi_square' || spec.method === 'chi_square_trend';
  const pairs = (sh.rows * (sh.rows - 1)) / 2;
  return (
    <div className="sc-ap-tab">
      <Question>Data arrangement</Question>
      <DataArrangement kind="contingency" dataSetNames={sh.colNames} highlight="none" />
      <p className="sc-ap-text muted" data-testid="ap-ct-size">
        Your table has {sh.rows} row{sh.rows === 1 ? '' : 's'} × {sh.cols} column{sh.cols === 1 ? '' : 's'} ({sh.total}{' '}
        subject{sh.total === 1 ? '' : 's'}).
      </p>
      <Note>
        For a 2 × 2 table, enter the groups (treatments or exposures) as rows, with the group of interest on top, and the
        outcomes as columns, with the outcome of interest on the left. For a diagnostic test, enter positive / negative test
        results as rows and disease present / absent as columns. Enter actual counts, not percentages or means.
      </Note>

      <Question disabled={big}>Calculations for tables with two rows and two columns</Question>
      <Group disabled={big}>
        <p className="sc-ap-text">
          <strong>Effect sizes</strong>
        </p>
        <Check
          checked={!big && Boolean(effects.relativeRisk)}
          onChange={(v) => setEffect({ relativeRisk: v })}
          label="Relative risk"
          hint="For prospective and experimental studies."
          testId="ap-ct-rr"
        />
        <Check
          checked={!big && Boolean(effects.difference)}
          onChange={(v) => setEffect({ difference: v })}
          label="Difference between proportions (attributable risk)"
          hint="For prospective and experimental studies."
          testId="ap-ct-diff"
        />
        <Check
          checked={!big && Boolean(effects.nnt)}
          onChange={(v) => setEffect({ nnt: v })}
          label="Number needed to treat (NNT)"
          hint="The reciprocal of the difference between proportions, with the reciprocals of its confidence limits."
          testId="ap-ct-nnt"
        />
        <Check
          checked={!big && Boolean(effects.oddsRatio)}
          onChange={(v) => setEffect({ oddsRatio: v })}
          label="Odds ratio"
          hint="For case-control (retrospective) studies."
          testId="ap-ct-or"
        />
        <Check
          checked={!big && Boolean(effects.diagnostic)}
          onChange={(v) => setEffect({ diagnostic: v })}
          label="Sensitivity, specificity, predictive values and likelihood ratios"
          hint="For diagnostic tests. Predictive values assume the prevalence in your table."
          testId="ap-ct-diag"
        />
        <Check
          checked={!big && Boolean(effects.phi)}
          onChange={(v) => setEffect({ phi: v })}
          label="Phi coefficient (φ)"
          hint="Strength of association, 0 to 1, from the uncorrected chi-square."
          testId="ap-ct-phi"
        />
        <p className="sc-ap-text">
          <strong>Which test?</strong>
        </p>
        <Radio
          name="ap-ct-test-2x2"
          value="fisher_exact"
          current={big ? undefined : spec.method}
          onChange={setMethod}
          label="Fisher's exact test. Recommended."
          hint="Computes the exact P value from all tables with the same row and column totals."
          testId="ap-ct-fisher"
        />
        <Radio
          name="ap-ct-test-2x2"
          value="chi_square"
          current={big ? undefined : spec.method}
          onChange={setMethod}
          label="Chi-square test."
          hint="An approximation that is inaccurate when any expected count is small."
          testId="ap-ct-chi"
        >
          <Check
            checked={Boolean(spec.yatesCorrection)}
            disabled={big || spec.method !== 'chi_square'}
            onChange={(v) => set({ yatesCorrection: v })}
            label="Use Yates' continuity correction."
            hint="Not recommended: it overcorrects, so P values are too high."
            testId="ap-ct-yates"
          />
        </Radio>
      </Group>

      <Question disabled={!big}>Calculations for larger tables</Question>
      <Group disabled={!big}>
        <Radio
          name="ap-ct-test-big"
          value="chi_square"
          current={big ? spec.method : undefined}
          onChange={setMethod}
          label="Chi-square test."
          hint="Tests whether the distribution of outcomes differs among the rows."
          testId="ap-ct-big-chi"
        />
        <Radio
          name="ap-ct-test-big"
          value="chi_square_trend"
          current={big ? spec.method : undefined}
          onChange={setMethod}
          disabled={!sh.trendOk}
          label="Chi-square test for trend (Cochran–Armitage)."
          hint={
            sh.trendOk
              ? 'Only when there are two outcome columns and the rows are in a natural, equally spaced order (or two rows with ordered columns).'
              : 'Needs exactly two columns (or two rows) and three or more ordered categories.'
          }
          testId="ap-ct-trend"
        />
        <Radio
          name="ap-ct-test-big"
          value="fisher_exact"
          current={big ? spec.method : undefined}
          onChange={setMethod}
          label="Fisher's exact test (Freeman–Halton extension)."
          hint="Exact network algorithm; if a very large table needs too many steps, the P value is estimated from 50,000 random tables."
          testId="ap-ct-big-fisher"
        />
        <Check
          checked={big && Boolean(effects.phi)}
          onChange={(v) => setEffect({ phi: v })}
          label="Cramér's V"
          hint="Strength of association, 0 to 1, adjusted for the table's size."
          testId="ap-ct-cramer"
        />
        <Check
          checked={big && Boolean(spec.pairwiseRows)}
          disabled={sh.rows < 3}
          onChange={(v) =>
            set((s) => {
              const next = { ...s };
              if (v) next.pairwiseRows = { correction: 'holm_sidak' };
              else delete next.pairwiseRows;
              return next;
            })
          }
          label={`Compare each pair of rows (${pairs} comparison${pairs === 1 ? '' : 's'}), correcting for multiple comparisons.`}
          hint={`Each pair of rows is analyzed as its own table with the ${spec.method === 'fisher_exact' ? "Fisher's exact" : 'chi-square'} test.`}
          testId="ap-ct-pairwise"
        />
        {big && spec.pairwiseRows && (
          <FamilyCorrectionChooser
            name="ap-ct-mc"
            correction={spec.pairwiseRows.correction}
            fdrQ={spec.pairwiseRows.fdrQ}
            alpha={spec.alpha ?? 0.05}
            onChange={(next) => set({ pairwiseRows: next })}
          />
        )}
      </Group>

      {ctx.chosen.length > 0 && ctx.chosen.length < ctx.dataSets.length && (
        <Note tone="warn">
          Panelwise analyzes every row and column of the table. To leave a column out, exclude its values on the data table.
        </Note>
      )}
      {chiChosen && (sh.emptyRows.length > 0 || sh.emptyCols.length > 0) && (
        <Note tone="warn">
          No counts in {[...sh.emptyRows.map((n) => `row "${n}"`), ...sh.emptyCols.map((n) => `column "${n}"`)].join(', ')}. The
          chi-square test is undefined when a row or column is empty: delete it, or use Fisher's exact test (which ignores empty
          rows and columns).
        </Note>
      )}
      {!sh.is2x2 && sh.rows - sh.emptyRows.length === 2 && sh.cols - sh.emptyCols.length === 2 && (
        <Note tone="warn">
          Only two rows and two columns hold counts, but the empty ones still count toward the table size. Delete them so the
          table is 2 × 2 and the effect sizes (relative risk, odds ratio…) are computed.
        </Note>
      )}
      {spec.method === 'chi_square' && sh.minExpected !== null && sh.minExpected < 5 && (
        <Note tone="warn">
          The smallest expected count is {Number(sh.minExpected.toFixed(2))}. With expected counts below 5 the chi-square
          approximation can be inaccurate; Fisher's exact test is exact.
        </Note>
      )}
      {sh.hasDecimals && (
        <Note tone="warn">Some counts are not whole numbers. They are rounded; enter actual counts, not means or percentages.</Note>
      )}
    </div>
  );
}

export const contingencyForm: ParamsFormDef<Draft> = {
  title: 'Association between categorical variables',
  tabs: [
    { id: 'main', label: 'Calculations' },
    { id: 'options', label: 'Options' },
  ],
  defaults: (ctx) => {
    const sh = shapeOf(ctx);
    return {
      kind: 'contingency',
      // Prism: Fisher's exact test for 2 × 2 tables, the chi-square test for larger ones.
      method: sh && sh.rows >= 2 && sh.cols >= 2 && !sh.is2x2 ? 'chi_square' : 'fisher_exact',
      yatesCorrection: false,
      tails: 'two',
      // Prism's recommended CI methods.
      ciMethod: 'baptista_pike',
      rrCiMethod: 'koopman',
      diffCiMethod: 'newcombe_wilson_cc',
      propCiMethod: 'wilson_brown',
      effects: { relativeRisk: true, difference: true, oddsRatio: true },
      alpha: 0.05,
    };
  },
  // A stored spec keeps the methods it was computed with (older analyses used Katz, Newcombe without
  // correction and Wilson, and reported every effect size).
  fromSpec: (spec, ctx) =>
    spec.kind === 'contingency'
      ? {
          ...contingencyForm.defaults(ctx),
          ...spec,
          rrCiMethod: spec.rrCiMethod ?? 'katz',
          diffCiMethod: spec.diffCiMethod ?? 'newcombe_wilson',
          propCiMethod: spec.propCiMethod ?? 'wilson',
          effects: spec.effects ?? LEGACY_EFFECTS,
        }
      : contingencyForm.defaults(ctx),
  Body,
  summary: (d, ctx) => {
    const sh = shapeOf(ctx);
    if (!sh) return ['Nothing: choose a Contingency table.'];
    const alpha = d.alpha ?? 0.05;
    const ci = confidencePercent(alpha);
    const lines = [`Analysis of the ${sh.rows} × ${sh.cols} table (${sh.total} subjects), all rows and columns`];
    lines.push(testLine(d, sh));
    if (d.method === 'fisher_exact' && !sh.is2x2) {
      lines.push('If exact enumeration needs too many steps, the P value is estimated from 50,000 random tables');
    }
    lines.push('Expected count for each cell (if rows and columns were independent)');
    const e = d.effects ?? LEGACY_EFFECTS;
    if (sh.is2x2) {
      const items: string[] = [];
      if (e.relativeRisk) items.push(`relative risk (${RR_CI[d.rrCiMethod ?? 'katz']} CI)`);
      if (e.difference) items.push(`difference between proportions (${DIFF_CI[d.diffCiMethod ?? 'newcombe_wilson']} CI)`);
      if (e.nnt) items.push('number needed to treat (reciprocals of the difference and its CI)');
      if (e.oddsRatio) items.push(`odds ratio (${ODDS_CI[d.ciMethod ?? 'baptista_pike']} CI)`);
      if (e.diagnostic) {
        items.push(
          `sensitivity, specificity and positive / negative predictive values (${PROP_CI[d.propCiMethod ?? 'wilson']} CI), likelihood ratios of a positive and a negative test (log-method CI)`,
        );
      }
      if (e.phi) items.push('phi (from the uncorrected chi-square)');
      lines.push(
        items.length > 0
          ? `Top row vs. bottom row, for the outcome in the left column: ${items.join('; ')}`
          : 'No effect sizes (none ticked)',
      );
      lines.push(`${ci} confidence intervals; P < ${alpha} is called significant`);
    } else {
      if (e.phi) lines.push("Cramér's V (from the uncorrected chi-square)");
      if (d.pairwiseRows && sh.rows >= 3) {
        const n = (sh.rows * (sh.rows - 1)) / 2;
        lines.push(
          `Each pair of rows tested as its own ${sh.cols}-column table (${d.method === 'fisher_exact' ? "Fisher's exact test" : 'chi-square test'})`,
        );
        lines.push(correctionLine(d.pairwiseRows.correction, alpha, d.pairwiseRows.fdrQ ?? alpha, n, 'pairs of rows'));
      }
      lines.push(`P < ${alpha} is called significant (relative risk, odds ratio and the other effect sizes need a 2 × 2 table)`);
    }
    lines.push(outputLine(d.report));
    return lines;
  },
  validate: (d, ctx) => {
    const sh = shapeOf(ctx);
    if (!sh) return "Chi-square and Fisher's exact tests need a Contingency table.";
    if (sh.rows < 2 || sh.cols < 2) return 'The table needs at least two rows and two columns.';
    if (d.method === 'chi_square_trend' && !sh.trendOk)
      return 'The chi-square test for trend needs exactly two columns (or two rows) and three or more ordered categories.';
    const a = d.alpha ?? 0.05;
    if (!(a > 0 && a < 1)) return 'Choose a confidence level between 0 and 100%.';
    return null;
  },
  name: (_d, ctx) => `Contingency of ${ctx.table.name}`,
  finalize: (d, ctx): AnalysisSpec => {
    const sh = shapeOf(ctx);
    const out: ContingencyAnalysisSpec = {
      kind: 'contingency',
      method: d.method,
      ciMethod: d.ciMethod ?? 'baptista_pike',
      alpha: d.alpha ?? 0.05,
    };
    // CI methods are stored only where they differ from the engine's defaults (Katz, Newcombe/Wilson
    // without correction, Wilson), so older analyses reopen and save unchanged.
    if (d.rrCiMethod && d.rrCiMethod !== 'katz') out.rrCiMethod = d.rrCiMethod;
    if (d.diffCiMethod && d.diffCiMethod !== 'newcombe_wilson') out.diffCiMethod = d.diffCiMethod;
    if (d.propCiMethod && d.propCiMethod !== 'wilson') out.propCiMethod = d.propCiMethod;
    const effects = d.effects ?? LEGACY_EFFECTS;
    out.effects = Object.fromEntries(Object.entries(effects).filter(([, v]) => v)) as Effects;
    if (d.method === 'chi_square' && d.yatesCorrection && sh?.is2x2) out.yatesCorrection = true;
    if (d.tails === 'one' && sh?.is2x2) out.tails = 'one';
    if (d.pairwiseRows && sh && !sh.is2x2 && sh.rows >= 3) out.pairwiseRows = { ...d.pairwiseRows };
    const report = cleanReport(d.report);
    if (report) out.report = report;
    return out;
  },
};
