import type { RocAnalysisResult } from '@sigcurve/stat-core';
import { makeFormat } from './resultFormat';

/* Prism's "Sensitivity & Specificity" results of a ROC curve: every cutoff, with the sensitivity and
 * specificity (%), their confidence intervals (Wilson or Clopper-Pearson, as chosen) and the
 * likelihood ratio. */

export function RocCutoffs({ result }: { result: RocAnalysisResult }) {
  const fmt = makeFormat(undefined);
  const pct = (v: number) => fmt.num(v * 100);
  const level = String(Number(((1 - result.alpha) * 100).toFixed(4)));
  const method = result.proportionCi === 'clopper_pearson' ? 'Clopper-Pearson' : 'Wilson';
  return (
    <>
      {result.curves.map((c) => {
        const finite = c.points.filter((p) => Number.isFinite(p.threshold));
        // Points run from no positives to all positives: thresholds falling means "> cutoff" is positive.
        const lowerIsPositive = finite.length >= 2 && finite[1]!.threshold > finite[0]!.threshold;
        return (
          <div className="sc-card" key={c.id} data-testid="prism-roc-cutoffs">
            <div className="sc-card-head">
              <span className="sc-card-title">
                {result.curves.length > 1 ? `${c.name}: sensitivity and specificity` : 'Sensitivity and specificity'}
              </span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="sc-stat-table">
                <thead>
                  <tr>
                    <th>Cutoff</th>
                    <th>Sensitivity%</th>
                    <th>{level}% CI ({method})</th>
                    <th>Specificity%</th>
                    <th>{level}% CI ({method})</th>
                    <th>Likelihood ratio</th>
                  </tr>
                </thead>
                <tbody>
                  {finite.map((p, i) => {
                    const lr = p.specificity < 1 ? p.sensitivity / (1 - p.specificity) : NaN;
                    return (
                      <tr key={i}>
                        <td>
                          {lowerIsPositive ? '< ' : '> '}
                          {fmt.num(p.threshold)}
                        </td>
                        <td>{pct(p.sensitivity)}</td>
                        <td>
                          {pct(p.sensCiLower)} to {pct(p.sensCiUpper)}
                        </td>
                        <td>{pct(p.specificity)}</td>
                        <td>
                          {pct(p.specCiLower)} to {pct(p.specCiUpper)}
                        </td>
                        <td>{Number.isFinite(lr) ? fmt.num(lr) : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </>
  );
}
