import type { SurvivalAnalysisResult, SurvivalAnalysisSpec } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, type ResultFormat } from './resultFormat';
import {
  adjustedHeading,
  ciPercent,
  correctionRows,
  decisionHeading,
  isFdrCorrection,
  rangeText,
  type Row,
} from './tableResultsCommon';

/* Prism-style results sheet for survival curves: curve comparison(s), median survival, hazard
 * ratio, observed / expected events, pairwise comparisons, survival proportions and the number at
 * risk. */

type TestKind = SurvivalAnalysisResult['comparisonTest'];
type TestRow = NonNullable<SurvivalAnalysisResult['tests']>[number];

const TEST_TITLE: Record<TestKind, string> = {
  log_rank: 'Log-rank (Mantel-Cox) test',
  gehan_breslow_wilcoxon: 'Gehan-Breslow-Wilcoxon test',
  log_rank_trend: 'Log-rank test for trend',
};

function TestCard({ t, result, fmt }: { t: TestRow; result: SurvivalAnalysisResult; fmt: ResultFormat }) {
  const rows: Row[] = [
    ['Chi square', fmt.num(t.chi2)],
    ['df', String(t.df)],
    ['P value', fmt.p(t.pValue)],
    ['Significance', fmt.summary(t.pValue)],
    [
      t.test === 'log_rank_trend'
        ? `Is there a significant trend (P < ${fmt.num(result.alpha)})?`
        : `Are the survival curves sig different (P < ${fmt.num(result.alpha)})?`,
      t.significant ? 'Yes' : 'No',
    ],
  ];
  if (result.multiGroupPMethod && result.curves.length >= 3 && t.test !== 'gehan_breslow_wilcoxon') {
    rows.push([
      'P value calculation',
      result.multiGroupPMethod === 'prism5' ? 'Older conservative method' : 'As SPSS and SAS',
    ]);
  }
  return (
    <Card title={TEST_TITLE[t.test]} testId={`prism-survival-test-${t.test}`}>
      <KeyValues rows={rows} />
    </Card>
  );
}

export function SurvivalResults({
  result,
  spec,
  tableName,
  timeUnits,
}: {
  result: SurvivalAnalysisResult;
  spec: SurvivalAnalysisSpec | undefined;
  tableName: string;
  timeUnits?: string;
}) {
  const fmt = makeFormat(spec?.report);
  const ci = ciPercent(result.alpha);
  const names = new Map(result.curves.map((c) => [c.armId, c.armName]));
  const deaths = Boolean(spec?.display?.showDeaths);
  const percent = Boolean(spec?.display?.percent);
  const scale = percent ? 100 : 1;
  const show = (s: number) => fmt.num((deaths ? 1 - s : s) * scale);
  const units = timeUnits ? ` (${timeUnits})` : '';

  const tests: TestRow[] = result.tests ?? (result.comparison ? [result.comparison] : []);
  const hr = result.hazardRatio;
  const nameA = hr ? (names.get(hr.armAId) ?? 'A') : '';
  const nameB = hr ? (names.get(hr.armBId) ?? 'B') : '';
  const pw = result.pairwise;
  const risk = result.riskTable;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-survival">
      <Card title="Data table">
        <KeyValues
          rows={[
            ['Data table', tableName],
            ['Survival curves', result.curves.map((c) => c.armName).join(', ')],
          ]}
        />
      </Card>

      {tests.length > 0 && (
        <>
          <Card title="Comparison of survival curves">
            <KeyValues
              rows={[
                ['Main comparison', TEST_TITLE[result.comparisonTest]],
                ...(spec?.trendScores && result.comparisonTest === 'log_rank_trend'
                  ? ([['Trend scores', spec.trendScores.map((x) => fmt.num(x)).join(', ')]] as Row[])
                  : []),
              ]}
            />
          </Card>
          {tests.map((t) => (
            <TestCard key={t.test} t={t} result={result} fmt={fmt} />
          ))}
        </>
      )}

      <Card>
        <table className="sc-stat-table" data-testid="prism-survival-median">
          <thead>
            <tr>
              <th>Median survival{units}</th>
              <th className="num">Median</th>
              <th className="num">{ci} CI</th>
            </tr>
          </thead>
          <tbody>
            {result.curves.map((c) => (
              <tr key={c.armId}>
                <td>{c.armName}</td>
                <td className="num">{c.medianSurvival !== null ? fmt.num(c.medianSurvival) : 'Undefined'}</td>
                <td className="num">
                  {c.medianSurvival === null
                    ? '—'
                    : `${c.medianCiLower !== null ? fmt.num(c.medianCiLower) : '—'} to ${c.medianCiUpper !== null ? fmt.num(c.medianCiUpper) : 'Undefined'}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {hr && (
        <Card>
          <table className="sc-stat-table" data-testid="prism-survival-hr">
            <thead>
              <tr>
                <th>Hazard ratio</th>
                <th className="num">
                  {nameA}/{nameB}
                </th>
                <th className="num">
                  {nameB}/{nameA}
                </th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Mantel-Haenszel', hr.mantelHaenszel],
                  ['Log-rank', hr.logRank],
                ] as const
              ).flatMap(([label, h]) => [
                <tr key={`${label}-r`}>
                  <td>{label}: ratio (and its reciprocal)</td>
                  <td className="num">{fmt.num(h.hr)}</td>
                  <td className="num">{fmt.num(h.hr === 0 ? Infinity : 1 / h.hr)}</td>
                </tr>,
                <tr key={`${label}-ci`}>
                  <td>
                    {label}: {ci} CI of ratio
                  </td>
                  <td className="num">{rangeText(h.ciLower, h.ciUpper, fmt)}</td>
                  <td className="num">{rangeText(h.ciUpper === 0 ? Infinity : 1 / h.ciUpper, h.ciLower === 0 ? Infinity : 1 / h.ciLower, fmt)}</td>
                </tr>,
              ])}
            </tbody>
          </table>
        </Card>
      )}

      {result.observedExpected && result.observedExpected.length >= 2 && (
        <Card>
          <table className="sc-stat-table" data-testid="prism-survival-oe">
            <thead>
              <tr>
                <th>Observed and expected deaths (log-rank)</th>
                <th className="num">Observed</th>
                <th className="num">Expected</th>
                <th className="num">O/E</th>
              </tr>
            </thead>
            <tbody>
              {result.observedExpected.map((o) => (
                <tr key={o.armId}>
                  <td>{names.get(o.armId) ?? o.armId}</td>
                  <td className="num">{fmt.num(o.observed)}</td>
                  <td className="num">{fmt.num(o.expected)}</td>
                  <td className="num">{fmt.num(o.expected > 0 ? o.observed / o.expected : Number.NaN)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {pw && (
        <>
          <Card title="Comparisons of each pair of curves">
            <KeyValues
              rows={[
                ['Test', TEST_TITLE[pw.test]],
                ...correctionRows(pw.correction, result.alpha, pw.fdrQ, pw.comparisons.length, fmt),
              ]}
            />
          </Card>
          <Card>
            <table className="sc-stat-table" data-testid="prism-survival-pairwise">
              <thead>
                <tr>
                  <th>Comparison</th>
                  <th className="num">Chi square</th>
                  <th className="num">P value</th>
                  {pw.correction !== 'none' && <th className="num">{adjustedHeading(pw.correction)}</th>}
                  {!isFdrCorrection(pw.correction) && <th className="num">Summary</th>}
                  <th className="num">{decisionHeading(pw.correction, result.alpha, pw.fdrQ, fmt)}</th>
                </tr>
              </thead>
              <tbody>
                {pw.comparisons.map((c) => {
                  const shown = pw.correction === 'none' ? c.pValue : c.adjustedPValue;
                  return (
                    <tr key={`${c.armAId}-${c.armBId}`}>
                      <td>
                        {names.get(c.armAId)} vs. {names.get(c.armBId)}
                      </td>
                      <td className="num">{fmt.num(c.chi2)}</td>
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

      <Card title="Data">
        <KeyValues
          rows={result.curves.flatMap((c): Row[] => [
            [c.armName, '', 'head'],
            ['Number of subjects', String(c.nTotal)],
            ['Number of deaths/events', String(c.nEvents)],
            ['Number censored', String(c.nCensored)],
          ])}
        />
      </Card>

      {result.curves.map((c) =>
        c.points.length === 0 ? null : (
          <Card key={c.armId}>
            <table className="sc-stat-table" data-testid={`prism-survival-proportions-${c.armId}`}>
              <thead>
                <tr>
                  <th>
                    {deaths ? 'Deaths' : 'Survival'} {percent ? '(%)' : '(fraction)'}: {c.armName}
                  </th>
                  <th className="num">At risk</th>
                  <th className="num">Events</th>
                  <th className="num">Censored</th>
                  <th className="num">{deaths ? 'Deaths' : 'Survival'}</th>
                  <th className="num">SE</th>
                  <th className="num">{ci} CI</th>
                </tr>
              </thead>
              <tbody>
                {c.points.map((p) => {
                  const lo = deaths ? 1 - p.ciUpper : p.ciLower;
                  const hi = deaths ? 1 - p.ciLower : p.ciUpper;
                  return (
                    <tr key={p.time}>
                      <td>
                        {fmt.num(p.time)}
                        {timeUnits ? ` ${timeUnits}` : ''}
                      </td>
                      <td className="num">{p.atRisk}</td>
                      <td className="num">{p.events}</td>
                      <td className="num">{p.censored}</td>
                      <td className="num">{show(p.survival)}</td>
                      <td className="num">{fmt.num(p.se * scale)}</td>
                      <td className="num">
                        {fmt.num(lo * scale)} to {fmt.num(hi * scale)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        ),
      )}

      {risk.times.length > 0 && (
        <Card>
          <table className="sc-stat-table" data-testid="prism-survival-risk">
            <thead>
              <tr>
                <th>Number at risk (time{units})</th>
                {risk.arms.map((a) => (
                  <th key={a.armId} className="num">
                    {a.armName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {risk.times.map((t, i) => (
                <tr key={t}>
                  <td>{fmt.num(t)}</td>
                  {risk.arms.map((a) => (
                    <td key={a.armId} className="num">
                      {a.atRisk[i] ?? '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
