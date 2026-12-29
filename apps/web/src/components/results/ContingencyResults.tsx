import type { ContingencyAnalysisResult, ContingencyAnalysisSpec, IntervalEstimate } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, type ResultFormat } from './resultFormat';
import {
  adjustedHeading,
  ciPercent,
  correctionRows,
  decisionHeading,
  isFdrCorrection,
  rangeText,
  SheetWarnings,
  type Row,
} from './tableResultsCommon';

/* Prism-style results sheet for a contingency table: the test, the effect sizes ticked in the
 * dialog with the CI method of each, the diagnostic-test values, the analyzed counts, and the
 * pairwise comparisons of rows. */

type Effects = NonNullable<ContingencyAnalysisSpec['effects']>;
const LEGACY_EFFECTS: Effects = { relativeRisk: true, difference: true, oddsRatio: true, diagnostic: true };

const RR_METHOD: Record<string, string> = {
  koopman: 'Koopman asymptotic score',
  katz: 'Katz (log)',
};
const DIFF_METHOD: Record<string, string> = {
  newcombe_wilson_cc: 'Newcombe/Wilson with continuity correction',
  newcombe_wilson: 'Newcombe/Wilson without continuity correction',
  asymptotic: 'Asymptotic (pooled SE)',
};
const OR_METHOD: Record<string, string> = {
  baptista_pike: 'Baptista-Pike',
  woolf: 'Woolf (logit)',
};
const PROP_METHOD: Record<string, string> = {
  wilson_brown: 'Hybrid Wilson/Brown',
  wilson: 'Wilson',
  clopper_pearson: 'Clopper-Pearson',
};

function testName(r: ContingencyAnalysisResult, spec: ContingencyAnalysisSpec | undefined): string {
  if (r.method === 'fisher_exact') {
    if (r.rows === 2 && r.cols === 2) return "Fisher's exact test";
    return r.exact ? "Fisher's exact test (Freeman–Halton)" : "Fisher's exact test (Freeman–Halton), Monte Carlo estimate";
  }
  if (r.method === 'chi_square_trend') return 'Chi-square test for trend';
  if (r.rows === 2 && r.cols === 2) return spec?.yatesCorrection ? "Chi-square with Yates' correction" : 'Chi-square';
  return 'Chi-square';
}

/** One "Effect size | Value | CI" row. */
function estRow(label: string, e: IntervalEstimate | undefined, fmt: ResultFormat): [string, string, string] | null {
  if (!e) return null;
  return [label, fmt.num(e.estimate), rangeText(e.ciLower, e.ciUpper, fmt)];
}

/** The reciprocal of a ratio with its CI (limits swapped), as Prism lists under each ratio. */
function reciprocal(e: IntervalEstimate | undefined): IntervalEstimate | undefined {
  if (!e) return undefined;
  const inv = (x: number) => (x === 0 ? Infinity : 1 / x);
  return { estimate: inv(e.estimate), ciLower: inv(e.ciUpper), ciUpper: inv(e.ciLower) };
}

/** NNT (or NNH) from the reciprocal of the difference; a CI through zero difference runs through infinity. */
function nntRow(e: IntervalEstimate, fmt: ResultFormat): [string, string, string] {
  const spans = e.ciLower > e.ciUpper || !Number.isFinite(e.ciLower) || !Number.isFinite(e.ciUpper);
  if (spans) {
    // ciLower = 1 / (upper limit of the difference) > 0; ciUpper = 1 / (lower limit) < 0.
    const label = e.estimate >= 0 ? 'Number needed to treat (NNT)' : 'Number needed to harm (NNH)';
    const ci = `NNT ${fmt.num(e.ciLower)} to ∞ to NNH ${fmt.num(Math.abs(e.ciUpper))}`;
    return [label, fmt.num(Math.abs(e.estimate)), ci];
  }
  if (e.estimate < 0) {
    return ['Number needed to harm (NNH)', fmt.num(-e.estimate), rangeText(-e.ciUpper, -e.ciLower, fmt)];
  }
  return ['Number needed to treat (NNT)', fmt.num(e.estimate), rangeText(e.ciLower, e.ciUpper, fmt)];
}

function EstimateTable({ heading, rows, ci }: { heading: string; rows: Array<[string, string, string]>; ci: string }) {
  if (rows.length === 0) return null;
  return (
    <Card>
      <table className="sc-stat-table">
        <thead>
          <tr>
            <th>{heading}</th>
            <th className="num">Value</th>
            <th className="num">{ci} CI</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, v, c]) => (
            <tr key={k}>
              <td>{k}</td>
              <td className="num">{v}</td>
              <td className="num">{c}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function CountsTable({
  heading,
  rowLabels,
  colLabels,
  values,
  fmt,
  totals,
  percent,
}: {
  heading: string;
  rowLabels: string[];
  colLabels: string[];
  values: number[][];
  fmt: ResultFormat;
  totals?: boolean;
  percent?: boolean;
}) {
  const show = (v: number) => (percent ? `${fmt.num(v)}%` : fmt.num(v));
  const rowTot = values.map((r) => r.reduce((a, b) => a + b, 0));
  const colTot = colLabels.map((_, j) => values.reduce((a, r) => a + (r[j] ?? 0), 0));
  const total = rowTot.reduce((a, b) => a + b, 0);
  return (
    <Card>
      <table className="sc-stat-table">
        <thead>
          <tr>
            <th>{heading}</th>
            {colLabels.map((c, j) => (
              <th key={j} className="num">
                {c}
              </th>
            ))}
            {totals && <th className="num">Total</th>}
          </tr>
        </thead>
        <tbody>
          {values.map((r, i) => (
            <tr key={i}>
              <td>{rowLabels[i]}</td>
              {r.map((v, j) => (
                <td key={j} className="num">
                  {show(v)}
                </td>
              ))}
              {totals && <td className="num">{show(rowTot[i]!)}</td>}
            </tr>
          ))}
          {totals && (
            <tr>
              <td>Total</td>
              {colTot.map((v, j) => (
                <td key={j} className="num">
                  {show(v)}
                </td>
              ))}
              <td className="num">{show(total)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </Card>
  );
}

export function ContingencyResults({
  result,
  spec,
  tableName,
}: {
  result: ContingencyAnalysisResult;
  spec: ContingencyAnalysisSpec | undefined;
  tableName: string;
}) {
  const fmt = makeFormat(spec?.report);
  const alpha = result.alpha;
  const ci = ciPercent(alpha);
  const is2x2 = result.rows === 2 && result.cols === 2;
  const rowLabels = result.rowLabels ?? Array.from({ length: result.rows }, (_, i) => `Row ${i + 1}`);
  const colLabels = result.colLabels ?? Array.from({ length: result.cols }, (_, j) => `Column ${j + 1}`);
  const effects = spec?.effects ?? LEGACY_EFFECTS;
  const es = result.effectSizes;
  const oneSided = result.tails === 'one';

  const testRows: Row[] = [['Test', testName(result, spec)]];
  if (result.statistic !== undefined && Number.isFinite(result.statistic) && result.method !== 'fisher_exact') {
    testRows.push([
      result.method === 'chi_square_trend' ? 'Chi-square for trend, df' : 'Chi-square, df',
      `${fmt.num(result.statistic)}, ${result.df ?? '—'}`,
    ]);
    if (is2x2 || result.method === 'chi_square_trend') testRows.push(['z', fmt.num(Math.sqrt(result.statistic))]);
  }
  testRows.push(['P value', fmt.p(result.pValue)]);
  testRows.push(['Significance', fmt.summary(result.pValue)]);
  testRows.push(['One- or two-sided', oneSided ? 'One-sided' : 'Two-sided']);
  if (oneSided && result.pValueTwoSided !== undefined) testRows.push(['Two-sided P value', fmt.p(result.pValueTwoSided)]);
  testRows.push([`Statistically significant (P < ${fmt.num(alpha)})?`, result.significant ? 'Yes' : 'No']);
  if (result.method === 'fisher_exact' && !is2x2 && !result.exact) {
    testRows.push(['Note', 'P value estimated from 50,000 random tables with the same row and column totals']);
  }

  const effectRows: Array<[string, string, string]> = [];
  const methodRows: Row[] = [];
  if (is2x2 && es) {
    if (effects.relativeRisk && es.relativeRisk) {
      effectRows.push(estRow('Relative risk', es.relativeRisk, fmt)!);
      effectRows.push(estRow('Reciprocal of relative risk', reciprocal(es.relativeRisk), fmt)!);
      methodRows.push(['Relative risk', RR_METHOD[spec?.rrCiMethod ?? 'katz'] ?? 'Katz (log)']);
    }
    if (effects.difference && es.attributableRisk) {
      effectRows.push(estRow('Difference between proportions (attributable risk)', es.attributableRisk, fmt)!);
      methodRows.push(['Difference', DIFF_METHOD[spec?.diffCiMethod ?? 'newcombe_wilson'] ?? 'Newcombe/Wilson']);
    }
    if (effects.nnt && es.nnt) {
      effectRows.push(nntRow(es.nnt, fmt));
      if (!(effects.difference && es.attributableRisk)) {
        methodRows.push(['Difference (for NNT)', DIFF_METHOD[spec?.diffCiMethod ?? 'newcombe_wilson'] ?? 'Newcombe/Wilson']);
      }
    }
    if (effects.oddsRatio && es.oddsRatio) {
      effectRows.push(estRow('Odds ratio', es.oddsRatio, fmt)!);
      effectRows.push(estRow('Reciprocal of odds ratio', reciprocal(es.oddsRatio), fmt)!);
      methodRows.push(['Odds ratio', OR_METHOD[es.oddsRatio.method] ?? es.oddsRatio.method]);
    }
  }

  const diagRows: Array<[string, string, string]> = [];
  if (is2x2 && es && effects.diagnostic) {
    for (const [label, e] of [
      ['Sensitivity', es.sensitivity],
      ['Specificity', es.specificity],
      ['Positive predictive value (PPV)', es.positivePredictive],
      ['Negative predictive value (NPV)', es.negativePredictive],
      ['Likelihood ratio of a positive test', es.likelihoodRatioPositive],
      ['Likelihood ratio of a negative test', es.likelihoodRatioNegative],
    ] as Array<[string, IntervalEstimate | undefined]>) {
      const row = estRow(label, e, fmt);
      if (row) diagRows.push(row);
    }
    if (es.sensitivity) methodRows.push(['Sensitivity, specificity, predictive values', PROP_METHOD[spec?.propCiMethod ?? 'wilson'] ?? 'Wilson']);
    if (es.likelihoodRatioPositive) methodRows.push(['Likelihood ratios', 'Log method (Simel et al.)']);
  }

  const assoc: Row[] = [];
  if (result.phi !== undefined) assoc.push(['Phi (φ)', fmt.num(result.phi)]);
  if (result.cramersV !== undefined) assoc.push(["Cramér's V", fmt.num(result.cramersV)]);

  const observed = result.observed;
  const grand = observed ? observed.flat().reduce((a, b) => a + b, 0) : 0;
  const pw = result.pairwiseRows;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-contingency">
      <Card title="Data table">
        <KeyValues
          rows={[
            ['Data table', tableName],
            ['Size', `${result.rows} rows × ${result.cols} columns`],
          ]}
        />
      </Card>
      <Card title="P value and statistical significance" testId="prism-contingency-test">
        <KeyValues rows={testRows} />
      </Card>
      <EstimateTable heading="Effect size" rows={effectRows} ci={ci} />
      {methodRows.length > 0 && (
        <Card title={`Methods used to compute the ${ci} CIs`}>
          <KeyValues rows={methodRows} />
        </Card>
      )}
      <EstimateTable heading="Diagnostic test" rows={diagRows} ci={ci} />
      {assoc.length > 0 && (
        <Card title="Strength of association">
          <KeyValues rows={assoc} />
        </Card>
      )}
      {observed && (
        <CountsTable heading="Observed counts" rowLabels={rowLabels} colLabels={colLabels} values={observed} fmt={fmt} totals />
      )}
      {observed && grand > 0 && (
        <CountsTable
          heading="Percentage of row total"
          rowLabels={rowLabels}
          colLabels={colLabels}
          values={observed.map((r) => {
            const t = r.reduce((a, b) => a + b, 0);
            return r.map((v) => (t > 0 ? (100 * v) / t : Number.NaN));
          })}
          fmt={fmt}
          percent
        />
      )}
      {observed && grand > 0 && (
        <CountsTable
          heading="Percentage of column total"
          rowLabels={rowLabels}
          colLabels={colLabels}
          values={observed.map((r) =>
            r.map((v, j) => {
              const t = observed.reduce((a, row) => a + (row[j] ?? 0), 0);
              return t > 0 ? (100 * v) / t : Number.NaN;
            }),
          )}
          fmt={fmt}
          percent
        />
      )}
      {result.method !== 'fisher_exact' && result.expectedCounts.length > 0 && (
        <CountsTable
          heading="Expected counts (if rows and columns were independent)"
          rowLabels={rowLabels}
          colLabels={colLabels}
          values={result.expectedCounts}
          fmt={fmt}
        />
      )}
      {pw && (
        <>
          <Card title="Comparisons of each pair of rows">
            <KeyValues
              rows={[
                ['Test', pw.test === 'fisher_exact' ? "Fisher's exact test of each pair of rows" : 'Chi-square test (no Yates correction) of each pair of rows'],
                ...correctionRows(pw.correction, alpha, pw.fdrQ, pw.comparisons.length, fmt),
              ]}
            />
          </Card>
          <Card>
            <table className="sc-stat-table" data-testid="prism-contingency-pairwise">
              <thead>
                <tr>
                  <th>Comparison</th>
                  <th className="num">P value</th>
                  {pw.correction !== 'none' && <th className="num">{adjustedHeading(pw.correction)}</th>}
                  {!isFdrCorrection(pw.correction) && <th className="num">Summary</th>}
                  <th className="num">{decisionHeading(pw.correction, alpha, pw.fdrQ, fmt)}</th>
                </tr>
              </thead>
              <tbody>
                {pw.comparisons.map((c) => {
                  const shown = pw.correction === 'none' ? c.pValue : c.adjustedPValue;
                  return (
                    <tr key={`${c.rowA}-${c.rowB}`}>
                      <td>
                        {rowLabels[c.rowA]} vs. {rowLabels[c.rowB]}
                      </td>
                      <td className="num">{fmt.p(c.pValue)}</td>
                      {pw.correction !== 'none' && <td className="num">{fmt.p(c.adjustedPValue)}</td>}
                      {!isFdrCorrection(pw.correction) && (
                        <td className="num">{Number.isFinite(shown) ? fmt.summary(shown) : '—'}</td>
                      )}
                      <td className="num">{Number.isFinite(c.pValue) ? (c.significant ? 'Yes' : 'No') : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
      <SheetWarnings warnings={result.warnings} testId="prism-contingency-warnings" />
    </div>
  );
}
