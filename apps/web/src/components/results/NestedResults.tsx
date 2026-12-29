import type { NestedModelResult, NestedModelSpec, RemlMixedResult, RemlMixedSpec } from '@sigcurve/stat-core';
import { Card, KeyValues, ResidualDiagnosticsCard } from './AnovaResults';
import { makeFormat } from './resultFormat';
import { CiPlot } from './resultPlots';

/* Nested t test / nested one-way ANOVA: the test with its denominator df method, the variance
 * components, notes from the fit, and the extras chosen in the dialog (goodness of fit, graph of
 * the CI, residuals). Shown after the group table. */

type Row = [string, string] | [string, string, 'head'];

const DF_NAMES = { kenward_roger: 'Kenward-Roger', satterthwaite: 'Satterthwaite', legacy: 'Legacy' } as const;

export function NestedModelExtras({ result, spec }: { result: NestedModelResult; spec: NestedModelSpec }) {
  const fmt = makeFormat(spec.report);
  const fe = result.fixedEffect;
  const prism = result.prism;
  const isT = result.method === 'nested_t';
  const alpha = fmt.num(result.alpha);
  const conf = `${fmt.num((1 - result.alpha) * 100)}%`;
  const g = result.groupSummaries;
  const label = prism?.differenceLabel ?? (g.length === 2 ? `${g[1]!.groupName} − ${g[0]!.groupName}` : 'Difference');
  const dfMethod = prism?.randomTermRemoved ? 'legacy' : (prism?.dfMethod ?? 'satterthwaite');

  const test: Row[] = [
    [isT ? 'Nested t test' : 'Nested one-way ANOVA', '', 'head'],
    ['P value', fmt.p(fe.pValue)],
    ['Significance', fmt.summary(fe.pValue)],
    [`Significant (P < ${alpha})?`, fe.pValue < result.alpha ? 'Yes' : 'No'],
    isT
      ? ['t, df', `t = ${fmt.num(Math.abs(fe.statistic))}, df = ${fmt.num(fe.dfDen)}`]
      : ['F (DFn, DFd)', `F (${fmt.num(fe.dfNum)}, ${fmt.num(fe.dfDen)}) = ${fmt.num(fe.statistic)}`],
    ['Denominator df', DF_NAMES[dfMethod]],
  ];
  if (isT && fe.difference !== undefined) {
    test.push(
      [`Difference between means (${label}) ± SE`, `${fmt.num(fe.difference)} ± ${fmt.num(fe.se)}`],
      [`${conf} confidence interval`, `${fmt.num(fe.ciLower)} to ${fmt.num(fe.ciUpper)}`],
    );
  }

  const sd = (v: number) => (v >= 0 ? fmt.num(Math.sqrt(v)) : '—');
  const random: Row[] = prism?.randomTermRemoved
    ? [
        ['Subcolumns (random effect)', 'Removed from the model'],
        ['Residual variance', fmt.num(result.withinTechVariance)],
      ]
    : [
        ['Subcolumns: variance (SD)', `${fmt.num(result.betweenBioVariance)} (${sd(result.betweenBioVariance)})`],
        ['Residual: variance (SD)', `${fmt.num(result.withinTechVariance)} (${sd(result.withinTechVariance)})`],
        ['Intraclass correlation', fmt.num(result.icc)],
      ];

  const gof = prism?.goodnessOfFit;

  return (
    <>
      <Card>
        <KeyValues rows={test} />
      </Card>
      <Card title="Random effects">
        <KeyValues rows={random} />
      </Card>
      {prism && prism.notes.length > 0 && (
        <div className="sc-ap-note" role="note" data-testid="nested-notes">
          {prism.notes.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </div>
      )}
      {gof && (
        <Card title="Goodness of fit">
          <KeyValues
            rows={[
              ['Number of parameters', String(gof.parameters)],
              ['REML log-likelihood', fmt.num(gof.remlLogLik)],
              ['REML criterion (−2 log-likelihood)', fmt.num(gof.remlCriterion)],
              ['AIC', fmt.num(gof.aic)],
              ['BIC', fmt.num(gof.bic)],
            ]}
          />
        </Card>
      )}
      {spec.graphCi && (
        <Card title="Graph" testId="nested-graph">
          <div className="sc-row" style={{ padding: '6px 4px' }}>
            {isT ? (
              <CiPlot
                title={`Difference between means, ${conf} CI`}
                yLabel={label}
                refY={0}
                items={[{ label, value: fe.difference ?? Number.NaN, lo: fe.ciLower ?? Number.NaN, hi: fe.ciUpper ?? Number.NaN }]}
              />
            ) : (
              <CiPlot
                title={`Mean of each group, ${conf} CI`}
                yLabel="Mean"
                items={g.map((x) => ({ label: x.groupName, value: x.grandMean, lo: x.ciLower, hi: x.ciUpper }))}
              />
            )}
          </div>
        </Card>
      )}
      {prism?.residualDiagnostics && spec.residuals && (
        <ResidualDiagnosticsCard diag={prism.residualDiagnostics} options={spec.residuals} fmt={fmt} />
      )}
    </>
  );
}

/** Residuals of a mixed-effects model (value − fitted value including the subject's random effect). */
export function RemlMixedResiduals({ result, spec }: { result: RemlMixedResult; spec: RemlMixedSpec }) {
  if (!result.residualDiagnostics || !spec.residuals) return null;
  return <ResidualDiagnosticsCard diag={result.residualDiagnostics} options={spec.residuals} fmt={makeFormat(spec.report)} />;
}
