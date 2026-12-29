import type { OneWayAnovaResult, OneWayAnovaSpec } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, pEquals } from './resultFormat';

/* One-way ANOVA results that Prism adds on request: the test for linear trend, the second unequal-SD
 * ANOVA (Welch's and Brown-Forsythe are reported together), and the equal-SD tests. Shown after the
 * main one-way sheet. */

type Row = [string, string] | [string, string, 'head'];

export function hasOneWayExtras(result: OneWayAnovaResult): boolean {
  return Boolean(result.linearTrend || result.unequalVarianceTests || result.equalSdTests);
}

export function OneWayAnovaExtras({ result, spec }: { result: OneWayAnovaResult; spec: OneWayAnovaSpec }) {
  const fmt = makeFormat(spec.report);
  const alpha = fmt.num(result.alpha);
  const t = result.linearTrend;
  const u = result.unequalVarianceTests;
  const sd = result.equalSdTests;
  const fText = (name: string, s: number, d1: number, d2: number) => `${name} (${fmt.num(d1)}, ${fmt.num(d2)}) = ${fmt.num(s)}`;

  const other: Row[] = [];
  if (u) {
    const showBf = result.method !== 'brown_forsythe';
    const test = showBf ? u.brownForsythe : u.welch;
    other.push(
      [showBf ? 'Brown-Forsythe ANOVA test' : "Welch's ANOVA test", '', 'head'],
      [showBf ? 'F* (DFn, DFd)' : 'W (DFn, DFd)', fText(showBf ? 'F*' : 'W', test.statistic, test.df1, test.df2)],
      ['P value', fmt.p(test.pValue)],
      ['Significance', fmt.summary(test.pValue)],
      [`Significant diff. among means (P < ${alpha})?`, test.pValue < result.alpha ? 'Yes' : 'No'],
    );
  }

  return (
    <>
      {other.length > 0 && (
        <Card>
          <KeyValues rows={other} />
        </Card>
      )}
      {t && (
        <Card title="Test for linear trend" testId="one-way-trend">
          <KeyValues
            rows={[
              ['Slope', fmt.num(t.slope)],
              ['R squared', fmt.num(t.rSquared)],
              ['Alerting R squared', fmt.num(t.alertingRSquared)],
              ['P value', fmt.p(t.linear.pValue)],
              ['Significance', fmt.summary(t.linear.pValue)],
              [`Is there a significant linear trend (P < ${alpha})?`, t.linear.pValue < result.alpha ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
      {t?.nonlinear && (
        <Card title="Nonlinear variation">
          <KeyValues
            rows={[
              ['P value', fmt.p(t.nonlinear.pValue)],
              ['Significance', fmt.summary(t.nonlinear.pValue)],
              [`Is nonlinear variation significant (P < ${alpha})?`, t.nonlinear.pValue < result.alpha ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
      {t && (
        <Card>
          <table className="sc-stat-table">
            <thead>
              <tr>
                <th>Test for trend</th>
                <th className="num">SS</th>
                <th className="num">DF</th>
                <th className="num">MS</th>
                <th className="num">F (DFn, DFd)</th>
                <th className="num">P value</th>
              </tr>
            </thead>
            <tbody>
              {(
                [
                  ['Linear trend', t.linear],
                  ...(t.nonlinear ? [['Nonlinear variation', t.nonlinear] as const] : []),
                ] as const
              ).map(([label, c]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td className="num">{fmt.num(c.ss)}</td>
                  <td className="num">{fmt.num(c.df)}</td>
                  <td className="num">{fmt.num(c.ms)}</td>
                  <td className="num">{fText('F', c.f, c.df, c.dfDen)}</td>
                  <td className="num">{pEquals(c.pValue, fmt).replace(/ /g, '')}</td>
                </tr>
              ))}
              <tr>
                <td>{t.repeatedMeasures ? 'Residual' : 'Residual (within columns)'}</td>
                <td className="num">{fmt.num(t.residual.ss)}</td>
                <td className="num">{fmt.num(t.residual.df)}</td>
                <td className="num">{fmt.num(t.residual.ms)}</td>
                <td />
                <td />
              </tr>
              <tr>
                <td>Total</td>
                <td className="num">{fmt.num(t.total.ss)}</td>
                <td className="num">{fmt.num(t.total.df)}</td>
                <td />
                <td />
                <td />
              </tr>
            </tbody>
          </table>
        </Card>
      )}
      {sd && (
        <Card title="Brown-Forsythe test (are the SDs equal?)" testId="one-way-sd-tests">
          <KeyValues
            rows={[
              ['F (DFn, DFd)', fText('F', sd.brownForsythe.statistic, sd.brownForsythe.df1, sd.brownForsythe.df2)],
              ['P value', fmt.p(sd.brownForsythe.pValue)],
              ['Significance', fmt.summary(sd.brownForsythe.pValue)],
              [`Are SDs significantly different (P < ${alpha})?`, sd.brownForsythe.pValue < result.alpha ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
      {sd && (
        <Card title="Bartlett's test (are the SDs equal?)">
          <KeyValues
            rows={[
              ["Bartlett's statistic (corrected)", fmt.num(sd.bartlett.statistic)],
              ['DF', fmt.num(sd.bartlett.df)],
              ['P value', fmt.p(sd.bartlett.pValue)],
              ['Significance', fmt.summary(sd.bartlett.pValue)],
              [`Are SDs significantly different (P < ${alpha})?`, sd.bartlett.pValue < result.alpha ? 'Yes' : 'No'],
            ]}
          />
        </Card>
      )}
    </>
  );
}
