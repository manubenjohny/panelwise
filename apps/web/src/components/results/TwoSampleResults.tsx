import {
  normalQuantile,
  type DescriptiveSummary,
  type ResidualDiagnosticsResult,
  type TwoSampleTestResult,
  type TwoSampleTestSpec,
} from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, type ResultFormat } from './resultFormat';
import { ColumnPlot, XYPlot } from './resultPlots';

/* Prism-style results sheet for t tests and their nonparametric counterparts: the test, how big
 * the difference is, the F test of variances or the pairing, the data analyzed, and the extras chosen
 * on the Options and Residuals tabs (descriptive statistics, AICc, graphs, residuals). */

type Row = [string, string] | [string, string, 'head'];

const TITLES: Record<TwoSampleTestResult['method'], string> = {
  student_t: 'Unpaired t test',
  welch_t: "Unpaired t test with Welch's correction",
  paired_t: 'Paired t test',
  ratio_paired_t: 'Ratio paired t test',
  mann_whitney: 'Mann Whitney test',
  wilcoxon_signed_rank: 'Wilcoxon matched-pairs signed rank test',
  kolmogorov_smirnov: 'Kolmogorov-Smirnov test',
};

const isPaired = (m: TwoSampleTestResult['method']) => m === 'paired_t' || m === 'ratio_paired_t' || m === 'wilcoxon_signed_rank';

function DescriptivesTable({ rows, fmt, conf }: { rows: DescriptiveSummary[]; fmt: ResultFormat; conf: string }) {
  const lines: Array<[string, (d: DescriptiveSummary) => string]> = [
    ['Number of values', (d) => String(d.n)],
    ['Minimum', (d) => fmt.num(d.min)],
    ['25% Percentile', (d) => fmt.num(d.q1)],
    ['Median', (d) => fmt.num(d.median)],
    ['75% Percentile', (d) => fmt.num(d.q3)],
    ['Maximum', (d) => fmt.num(d.max)],
    ['Mean', (d) => fmt.num(d.mean)],
    ['Std. Deviation', (d) => fmt.num(d.sd)],
    ['Std. Error of Mean', (d) => fmt.num(d.sem)],
    [`Lower ${conf} CI of mean`, (d) => fmt.num(d.ciLower)],
    [`Upper ${conf} CI of mean`, (d) => fmt.num(d.ciUpper)],
  ];
  return (
    <Card title="Descriptive statistics" testId="ttest-descriptives">
      <table className="sc-stat-table">
        <thead>
          <tr>
            <th />
            {rows.map((d) => (
              <th key={d.groupId} className="num">
                {d.groupName}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.map(([label, f]) => (
            <tr key={label}>
              <td>{label}</td>
              {rows.map((d) => (
                <td key={d.groupId} className="num">
                  {f(d)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Prism's t test residual graphs: X is the value analyzed (each value, or each paired difference). */
function TTestResidualsCard({
  diag,
  options,
  fmt,
  xLabel,
}: {
  diag: ResidualDiagnosticsResult;
  options: NonNullable<TwoSampleTestSpec['residuals']>;
  fmt: ResultFormat;
  xLabel: string;
}) {
  const values = diag.predicted.map((p, i) => p + diag.residuals[i]!);
  const pts = values.map((v, i) => [v, diag.residuals[i]!] as [number, number]);
  const n = diag.residuals.length;
  const mean = diag.residuals.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const sd = Math.sqrt(diag.residuals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const sorted = [...diag.residuals].sort((a, b) => a - b);
  // Actual residual (X) vs. the residual expected from a Gaussian distribution (Y).
  const qq = sorted.map((r, i) => [r, mean + sd * normalQuantile((i + 1 - 0.375) / (n + 0.25))] as [number, number]);
  return (
    <Card title="Residuals" testId="ttest-residuals">
      <div className="sc-row" style={{ gap: 12, flexWrap: 'wrap', padding: '6px 4px' }}>
        {options.residualPlot && <XYPlot points={pts} xLabel={xLabel} yLabel="Residual" title="Residual plot" refLine="zero" />}
        {options.homoscedasticityPlot && (
          <XYPlot points={pts.map(([x, y]) => [x, Math.abs(y)])} xLabel={xLabel} yLabel="|Residual|" title="Homoscedasticity plot" />
        )}
        {options.qqPlot && <XYPlot points={qq} xLabel="Actual residual" yLabel="Predicted residual" title="QQ plot" refLine="identity" />}
      </div>
      {diag.normality && (
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>Normality of residuals</th>
              <th className="num">Statistic</th>
              <th className="num">P value</th>
              <th>Passed normality test (alpha = 0.05)?</th>
            </tr>
          </thead>
          <tbody>
            {diag.normality.map((t) => (
              <tr key={t.test}>
                <td>{t.test}</td>
                <td className="num">{fmt.num(t.statistic)}</td>
                <td className="num">{fmt.p(t.pValue)}</td>
                <td>{Number.isFinite(t.pValue) ? (t.passed ? 'Yes' : 'No') : 'n too small'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

export function TwoSampleResults({
  result,
  spec,
  tableName,
}: {
  result: TwoSampleTestResult;
  spec: TwoSampleTestSpec;
  tableName: string;
}) {
  const fmt = makeFormat(spec.report);
  const m = result.method;
  const paired = isPaired(m);
  const ks = m === 'kolmogorov_smirnov';
  const ratio = m === 'ratio_paired_t';
  const tTest = m === 'student_t' || m === 'welch_t' || m === 'paired_t' || ratio;
  // Engine order: unpaired tests report A − B, paired tests B − A.
  const [first, second] = paired ? [result.groupBName, result.groupAName] : [result.groupAName, result.groupBName];
  const [estFirst, estSecond] = paired ? [result.estimateB, result.estimateA] : [result.estimateA, result.estimateB];
  const conf = `${fmt.num((1 - result.alpha) * 100)}%`;
  const sig = result.pValue < result.alpha;
  const alphaText = fmt.num(result.alpha);

  const main: Row[] = [[TITLES[m], '', 'head'], ['P value', fmt.p(result.pValue)]];
  if (m === 'mann_whitney' || m === 'wilcoxon_signed_rank' || ks)
    main.push(['Exact or approximate P value?', result.exact ? 'Exact' : 'Approximate']);
  main.push(
    ['Significance', fmt.summary(result.pValue)],
    [`Significant (P < ${alphaText})?`, sig ? 'Yes' : 'No'],
    ['Tails', result.tail === 'two_sided' ? 'Two-tailed' : 'One-tailed'],
  );
  if (tTest) main.push(['t, df', `t = ${fmt.num(Math.abs(result.statistic))}, df = ${fmt.num(result.df)}`]);
  if (m === 'mann_whitney') {
    const n = result.nA + result.nB;
    const sumA = result.statistic + (result.nA * (result.nA + 1)) / 2;
    const sumB = (n * (n + 1)) / 2 - sumA;
    main.push(
      [`Sum of ranks in ${result.groupAName}, ${result.groupBName}`, `${fmt.num(sumA)}, ${fmt.num(sumB)}`],
      ['Mann-Whitney U', fmt.num(Math.min(result.statistic, result.nA * result.nB - result.statistic))],
    );
  }
  if (m === 'wilcoxon_signed_rank') main.push([`Sum of positive ranks (${result.groupBName} − ${result.groupAName})`, fmt.num(result.statistic)]);
  if (ks) main.push(['Kolmogorov-Smirnov D', fmt.num(result.statistic)]);

  const size: Row[] = [];
  const ci = `${fmt.num(result.ciLower)} to ${fmt.num(result.ciUpper)}`;
  const rSq = tTest && result.df !== undefined ? result.statistic ** 2 / (result.statistic ** 2 + result.df) : Number.NaN;
  if (m === 'student_t' || m === 'welch_t') {
    size.push(
      [`Mean of ${first}`, fmt.num(estFirst)],
      [`Mean of ${second}`, fmt.num(estSecond)],
      [`Difference between means (${first} − ${second}) ± SEM`, `${fmt.num(result.difference)} ± ${fmt.num(result.se)}`],
      [`${conf} confidence interval`, ci],
      ['R squared (eta squared)', fmt.num(rSq)],
    );
  } else if (m === 'paired_t') {
    const n = result.nA;
    size.push(
      [`Mean of differences (${first} − ${second})`, fmt.num(result.difference)],
      ['SD of differences', fmt.num((result.se ?? Number.NaN) * Math.sqrt(n))],
      ['SEM of differences', fmt.num(result.se)],
      [`${conf} confidence interval`, ci],
      ['R squared (partial eta squared)', fmt.num(rSq)],
    );
  } else if (ratio) {
    size.push(
      [`Mean of log10 ratios (log10 of ${first} / ${second})`, fmt.num(result.difference / Math.LN10)],
      [`Geometric mean of ratios (${first} / ${second})`, fmt.num(result.effectSize.geometricMeanRatio)],
      [`${conf} CI of the geometric mean ratio`, `${fmt.num(result.effectSize.geometricCiLower)} to ${fmt.num(result.effectSize.geometricCiUpper)}`],
      ['R squared (partial eta squared)', fmt.num(rSq)],
    );
  } else if (m === 'mann_whitney') {
    size.push(
      [`Median of ${first}`, fmt.num(estFirst)],
      [`Median of ${second}`, fmt.num(estSecond)],
      ['Difference: Actual', fmt.num(estFirst - estSecond)],
      ['Difference: Hodges-Lehmann', fmt.num(result.difference)],
      [`${conf} CI of the Hodges-Lehmann difference`, ci],
    );
  } else if (m === 'wilcoxon_signed_rank') {
    size.push(
      [`Hodges-Lehmann median of differences (${first} − ${second})`, fmt.num(result.difference)],
      [`${conf} confidence interval`, ci],
    );
  } else if (ks) {
    size.push([`Median of ${result.groupAName}`, fmt.num(result.estimateA)], [`Median of ${result.groupBName}`, fmt.num(result.estimateB)]);
  }

  const effect: Row[] = [];
  if (result.effectSize.cohensD !== undefined) effect.push(["Cohen's d", fmt.num(result.effectSize.cohensD)]);
  if (result.effectSize.hedgesG !== undefined) effect.push(["Hedges' g", fmt.num(result.effectSize.hedgesG)]);
  if (result.effectSize.rankBiserialR !== undefined) effect.push(['Rank-biserial correlation', fmt.num(result.effectSize.rankBiserialR)]);

  const f = result.fTestVariance;
  const pe = result.pairingEffectiveness;
  const aicc = result.aicc;
  const g = result.graphData;
  const graphs = spec.graphs ?? {};

  const graphCards = [];
  if (g) {
    if (graphs.estimationPlot && tTest) {
      const est = ratio
        ? {
            value: result.effectSize.geometricMeanRatio ?? Number.NaN,
            lo: result.effectSize.geometricCiLower ?? Number.NaN,
            hi: result.effectSize.geometricCiUpper ?? Number.NaN,
            ref: 1,
            label: `${first} / ${second}`,
          }
        : { value: result.difference, lo: result.ciLower, hi: result.ciUpper, ref: 0, label: `${first} − ${second}` };
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
      graphCards.push(
        <ColumnPlot
          key="est"
          title="Estimation plot"
          yLabel="Value"
          paired={paired}
          columns={[
            { label: result.groupAName, values: g.valuesA, center: paired ? undefined : mean(g.valuesA) },
            { label: result.groupBName, values: g.valuesB, center: paired ? undefined : mean(g.valuesB) },
          ]}
          estimate={est}
        />,
      );
    }
    if (graphs.differences && g.differences) {
      graphCards.push(
        <ColumnPlot
          key="diff"
          title={ratio ? 'Ratios (log10)' : 'Differences'}
          yLabel={g.differencesLabel ?? 'Difference'}
          refY={0}
          columns={[{ label: g.differencesLabel ?? '', values: g.differences }]}
        />,
      );
    }
    if (graphs.ranks && g.ranksA && g.ranksB) {
      graphCards.push(
        <ColumnPlot
          key="ranks"
          title="Ranks"
          yLabel="Rank"
          columns={[
            { label: result.groupAName, values: g.ranksA },
            { label: result.groupBName, values: g.ranksB },
          ]}
        />,
      );
    }
    if (graphs.ranks && g.signedRanks) {
      graphCards.push(
        <ColumnPlot key="sranks" title="Signed ranks" yLabel="Signed rank of difference" refY={0} columns={[{ label: `${first} − ${second}`, values: g.signedRanks }]} />,
      );
    }
    if (graphs.correlation && g.paired) {
      graphCards.push(
        <XYPlot
          key="corr"
          title="Correlation of pairs"
          xLabel={result.groupAName}
          yLabel={result.groupBName}
          refLine="identity"
          points={g.valuesA.map((a, i) => [a, g.valuesB[i]!] as [number, number])}
        />,
      );
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-two-sample">
      <Card title="Data table">
        <KeyValues
          rows={[
            ['Data table', tableName],
            ['Data sets compared', `${first} vs. ${second}`],
          ]}
        />
      </Card>
      <Card>
        <KeyValues rows={main} />
      </Card>
      {size.length > 0 && (
        <Card title={ks ? 'Medians' : 'Size of the difference'}>
          <KeyValues rows={size} />
        </Card>
      )}
      {effect.length > 0 && (
        <Card title="Effect size">
          <KeyValues rows={effect} />
        </Card>
      )}
      {f && (
        <Card title="F test to compare variances">
          <KeyValues
            rows={[
              ['F, DFn, Dfd', `${fmt.num(f.f)}, ${fmt.num(f.df1)}, ${fmt.num(f.df2)}`],
              ['P value', fmt.p(f.pValue)],
              ['Significance', fmt.summary(f.pValue)],
              [`Significant (P < ${alphaText})?`, f.pValue < result.alpha ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
      {pe && (
        <Card title="Pairing">
          <KeyValues
            rows={[
              [pe.method === 'spearman' ? 'Spearman r' : 'Correlation coefficient (r)', fmt.num(pe.r)],
              ['P value (one tailed)', fmt.p(pe.pValue)],
              ['Significance', fmt.summary(pe.pValue)],
              ['Was the pairing significantly effective?', pe.significant ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
      <Card title="Data">
        <KeyValues
          rows={
            paired
              ? [['Number of pairs', String(result.nA)]]
              : [
                  [`Sample size, ${result.groupAName}`, String(result.nA)],
                  [`Sample size, ${result.groupBName}`, String(result.nB)],
                ]
          }
        />
      </Card>
      {result.descriptives && <DescriptivesTable rows={result.descriptives} fmt={fmt} conf={conf} />}
      {aicc && (
        <Card title="Compare models using AICc">
          <KeyValues
            rows={[
              ['Null hypothesis', 'One mean for both data sets'],
              ['Alternative hypothesis', 'A separate mean for each data set'],
              ['Sum of squares (null, alternative)', `${fmt.num(aicc.sumOfSquaresNull)}, ${fmt.num(aicc.sumOfSquaresAlt)}`],
              ['Number of parameters (null, alternative)', `${aicc.parametersNull}, ${aicc.parametersAlt}`],
              ['AICc (null, alternative)', `${fmt.num(aicc.aiccNull)}, ${fmt.num(aicc.aiccAlt)}`],
              ['Difference in AICc (null − alternative)', fmt.num(aicc.difference)],
              ['Probability the null model is correct', `${fmt.num(100 * aicc.probabilityNull)}%`],
              ['Probability the alternative model is correct', `${fmt.num(100 * aicc.probabilityAlt)}%`],
              ['Preferred model', aicc.preferred === 'alternative' ? 'Alternative (separate means)' : 'Null (one mean)'],
            ]}
          />
        </Card>
      )}
      {graphCards.length > 0 && (
        <Card title="Graphs" testId="ttest-graphs">
          <div className="sc-row" style={{ gap: 12, flexWrap: 'wrap', padding: '6px 4px' }}>
            {graphCards}
          </div>
        </Card>
      )}
      {result.residualDiagnostics && spec.residuals && (
        <TTestResidualsCard
          diag={result.residualDiagnostics}
          options={spec.residuals}
          fmt={fmt}
          xLabel={paired ? (ratio ? 'log10 ratio' : 'Difference') : 'Value'}
        />
      )}
    </div>
  );
}
