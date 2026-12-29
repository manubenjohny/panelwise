import { tQuantile, type OneSampleGroupResult, type OneSampleTestResult, type OneSampleTestSpec, pushAll } from '@sigcurve/stat-core';
import { ColumnSheet, type SheetRow } from './ColumnSheet';
import { makeFormat, type ResultFormat } from './resultFormat';

/* Results sheet of the one sample t, ratio t and Wilcoxon signed rank tests, laid out as Prism's
 * (one column per data set), with the Options-tab output choices: significant digits, P value style,
 * descriptive statistics, effect sizes and a narrative summary. */

function tailText(tail: OneSampleTestResult['tail']): string {
  return tail === 'two_sided' ? 'two-tailed' : 'one-tailed';
}

function ciText(lo: number, hi: number, fmt: ResultFormat): string {
  if (!Number.isFinite(lo) && !Number.isFinite(hi)) return '—';
  return `${fmt.num(lo)} to ${fmt.num(hi)}`;
}

/** SEM of the discrepancy, recovered from the two-sided CI half-width, or from t (= discrepancy / SEM). */
function semOf(r: OneSampleGroupResult, result: OneSampleTestResult): number {
  if (result.tail === 'two_sided' && r.df && Number.isFinite(r.ciLower) && Number.isFinite(r.ciUpper)) {
    return (r.ciUpper - r.ciLower) / (2 * tQuantile(1 - result.alpha / 2, r.df));
  }
  return r.statistic !== 0 && Number.isFinite(r.statistic) ? Math.abs(r.difference / r.statistic) : NaN;
}

function narrativeOf(result: OneSampleTestResult, r: OneSampleGroupResult, fmt: ResultFormat, ci: string): string {
  const p = fmt.p(r.pValue);
  const pText = p.startsWith('<') ? `P ${p.replace('<', '< ')}` : `P = ${p}`;
  const sig = r.significant ? 'differs significantly from' : 'does not differ significantly from';
  const hyp = fmt.num(r.hypotheticalMean);
  if (result.method === 'one_sample_ratio_t') {
    return `${r.groupName}: the geometric mean (${fmt.num(r.sampleEstimate)}, n = ${r.n}) ${sig} ${hyp} (ratio ${fmt.num(r.ratio)}, ${ci}% CI ${ciText(r.ratioCiLower ?? NaN, r.ratioCiUpper ?? NaN, fmt)}; t(${r.df}) = ${fmt.num(r.statistic)}, ${tailText(result.tail)} ${pText}).`;
  }
  if (result.method === 'wilcoxon_signed_rank') {
    return `${r.groupName}: the median (${fmt.num(r.sampleEstimate)}, n = ${r.n}) ${sig} ${hyp} (Wilcoxon signed rank test, W+ = ${fmt.num(r.statistic)}, ${tailText(result.tail)} ${pText}).`;
  }
  return `${r.groupName}: the mean (${fmt.num(r.sampleEstimate)}, n = ${r.n}) ${sig} ${hyp} (discrepancy ${fmt.num(r.difference)}, ${ci}% CI ${ciText(r.ciLower - r.hypotheticalMean, r.ciUpper - r.hypotheticalMean, fmt)}; t(${r.df}) = ${fmt.num(r.statistic)}, ${tailText(result.tail)} ${pText}).`;
}

export function OneSampleResults({
  result,
  spec,
  title,
}: {
  result: OneSampleTestResult;
  spec: OneSampleTestSpec | undefined;
  title: string;
}) {
  const report = spec?.report;
  const fmt = makeFormat(report);
  const rs = result.results;
  const columns = rs.map((r) => r.groupName);
  const cell = (f: (r: OneSampleGroupResult) => string) => rs.map((r) => (r.n === 0 ? '' : f(r)));
  const ci = String(Number(((1 - result.alpha) * 100).toFixed(4)));
  const pLabel = `P value (${tailText(result.tail)})`;
  const sigRows: SheetRow[] = [
    { label: pLabel, cells: cell((r) => fmt.p(r.pValue)) },
    { label: 'Significance', cells: cell((r) => fmt.summary(r.pValue)) },
    { label: `Significant (alpha=${result.alpha})?`, cells: cell((r) => (Number.isFinite(r.pValue) ? (r.significant ? 'Yes' : 'No') : '—')) },
  ];
  const rows: SheetRow[] = [];

  if (result.method === 'one_sample_ratio_t') {
    pushAll(rows, [{ label: 'One sample ratio t test', head: true }], [{ label: 'Hypothetical geometric mean', cells: cell((r) => fmt.num(r.hypotheticalMean)) }], [{ label: 'Actual geometric mean', cells: cell((r) => fmt.num(r.sampleEstimate)) }], [{ label: 'Number of values', cells: rs.map((r) => String(r.n)) }], [{ label: 't test of the logarithms', head: true }], [{ label: 't, df', cells: cell((r) => (Number.isFinite(r.statistic) ? `t = ${fmt.num(r.statistic)}, df = ${r.df}` : 'Not possible: a value ≤ 0 or n < 2')) }], sigRows, [{ label: 'How big is the ratio?', head: true }], [{ label: 'Ratio (actual / hypothetical geometric mean)', cells: cell((r) => fmt.num(r.ratio)) }], [{ label: `${ci}% CI of ratio`, cells: cell((r) => ciText(r.ratioCiLower ?? NaN, r.ratioCiUpper ?? NaN, fmt)) }], [{ label: `${ci}% CI of geometric mean`, cells: cell((r) => ciText(r.ciLower, r.ciUpper, fmt)) }]);
  } else if (result.method === 'wilcoxon_signed_rank') {
    pushAll(rows, [{ label: 'Wilcoxon signed rank test', head: true }], [{ label: 'Theoretical median', cells: cell((r) => fmt.num(r.hypotheticalMean)) }], [{ label: 'Actual median', cells: cell((r) => fmt.num(r.sampleEstimate)) }], [{ label: 'Number of values', cells: rs.map((r) => String(r.n)) }], [{ label: 'Sum of positive ranks (W+)', cells: cell((r) => fmt.num(r.statistic)) }], sigRows.slice(0, 1), [{ label: 'Exact or estimate?', cells: cell((r) => (r.exact ? 'Exact' : 'Estimate')) }], sigRows.slice(1), [{ label: 'How big is the discrepancy?', head: true }], [{ label: 'Discrepancy (Hodges-Lehmann estimate)', cells: cell((r) => fmt.num(r.difference)) }], [{ label: `${ci}% CI of discrepancy`, cells: cell((r) => ciText(r.ciLower - r.hypotheticalMean, r.ciUpper - r.hypotheticalMean, fmt)) }]);
  } else {
    pushAll(rows, [{ label: 'One sample t test', head: true }], [{ label: 'Theoretical mean', cells: cell((r) => fmt.num(r.hypotheticalMean)) }], [{ label: 'Actual mean', cells: cell((r) => fmt.num(r.sampleEstimate)) }], [{ label: 'Number of values', cells: rs.map((r) => String(r.n)) }], [{ label: 't test', head: true }], [{ label: 't, df', cells: cell((r) => `t = ${fmt.num(r.statistic)}, df = ${r.df}`) }], sigRows, [{ label: 'How big is the discrepancy?', head: true }], [{ label: 'Discrepancy', cells: cell((r) => fmt.num(r.difference)) }], [{ label: 'SD of discrepancy', cells: cell((r) => fmt.num(semOf(r, result) * Math.sqrt(r.n))) }], [{ label: 'SEM of discrepancy', cells: cell((r) => fmt.num(semOf(r, result))) }], [{ label: `${ci}% confidence interval`, cells: cell((r) => ciText(r.ciLower - r.hypotheticalMean, r.ciUpper - r.hypotheticalMean, fmt)) }], [{
        label: 'R squared (partial eta squared)',
        cells: cell((r) => (r.df ? fmt.num((r.statistic * r.statistic) / (r.statistic * r.statistic + r.df)) : '—')),
      }]);
  }

  if (report?.reportEffectSizes) {
    rows.push({ label: 'Effect size', head: true });
    if (result.method === 'wilcoxon_signed_rank') {
      rows.push({ label: 'Rank-biserial r', cells: cell((r) => fmt.num(r.effectSize.rankBiserialR)) });
    } else {
      rows.push({
        label: result.method === 'one_sample_ratio_t' ? "Cohen's d (of the logarithms)" : "Cohen's d",
        cells: cell((r) => fmt.num(r.effectSize.cohensD)),
      });
      if (result.method === 'one_sample_t') rows.push({ label: "Hedges' g", cells: cell((r) => fmt.num(r.effectSize.hedgesG)) });
    }
  }

  if (report?.showMeans) {
    rows.push({ label: 'Descriptive statistics', head: true });
    if (result.method === 'one_sample_ratio_t') {
      rows.push(
        { label: 'Geometric mean', cells: cell((r) => fmt.num(r.sampleEstimate)) },
        { label: 'Geometric SD factor', cells: cell((r) => fmt.num(r.geometricSdFactor)) },
        { label: `${ci}% CI of geometric mean`, cells: cell((r) => ciText(r.ciLower, r.ciUpper, fmt)) },
      );
    } else if (result.method === 'wilcoxon_signed_rank') {
      rows.push({ label: 'Median', cells: cell((r) => fmt.num(r.sampleEstimate)) });
    } else {
      rows.push(
        { label: 'Mean', cells: cell((r) => fmt.num(r.sampleEstimate)) },
        { label: 'SD', cells: cell((r) => fmt.num(semOf(r, result) * Math.sqrt(r.n))) },
        { label: 'SEM', cells: cell((r) => fmt.num(semOf(r, result))) },
        { label: `${ci}% CI of mean`, cells: cell((r) => ciText(r.ciLower, r.ciUpper, fmt)) },
      );
    }
  }

  return (
    <>
      <ColumnSheet title={title} columns={columns} rows={rows} testId="prism-one-sample" />
      {report?.narrative && (
        <div className="sc-card" data-testid="prism-one-sample-narrative">
          <div className="sc-card-body">
            {rs
              .filter((r) => r.n > 0 && Number.isFinite(r.pValue))
              .map((r) => (
                <p key={r.groupId} style={{ margin: '4px 0' }}>
                  {narrativeOf(result, r, fmt, ci)}
                </p>
              ))}
          </div>
        </div>
      )}
    </>
  );
}
