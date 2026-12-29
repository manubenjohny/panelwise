import type { CorrelationAnalysisResult, CorrelationAnalysisSpec, CorrelationPairResult, FamilyCorrection } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, type ResultFormat } from './resultFormat';
import {
  adjustedHeading,
  ciPercent,
  CORRECTION_NAME,
  decisionHeading,
  divergingColor,
  isFdrCorrection,
  rangeText,
  sequentialColor,
  textOn,
  type Row,
} from './tableResultsCommon';
import { maxOfAll } from '@sigcurve/stat-core';

/* Prism-style results sheet for correlation: the coefficient with its CI and P value for each pair
 * (laid out as Prism's single-pair table when there is one pair), the r and P matrices, and the
 * heat map chosen on the Options tab. */

const COEF: Record<CorrelationAnalysisResult['method'], string> = {
  pearson: 'Pearson r',
  spearman: 'Spearman r',
  kendall: "Kendall's τb",
};

function correctionOf(result: CorrelationAnalysisResult, spec: CorrelationAnalysisSpec | undefined): FamilyCorrection {
  return result.correction ?? spec?.correction ?? (result.qMatrix ? 'bh_fdr' : 'none');
}

function SinglePair({ p, result, fmt, ci }: { p: CorrelationPairResult; result: CorrelationAnalysisResult; fmt: ResultFormat; ci: string }) {
  const coef = COEF[result.method];
  const rows: Row[] = [
    [coef, '', 'head'],
    [result.method === 'pearson' ? 'r' : result.method === 'kendall' ? 'τb' : 'r', fmt.num(p.r)],
    [`${ci} confidence interval`, rangeText(p.ciLower, p.ciUpper, fmt)],
  ];
  if (result.method === 'pearson') rows.push(['R squared', fmt.num(p.rSquared ?? p.r * p.r)]);
  rows.push(['P value', '', 'head']);
  rows.push([result.tails === 'one' ? 'P (one-tailed)' : 'P (two-tailed)', fmt.p(p.pValue)]);
  rows.push(['Significance', fmt.summary(p.pValue)]);
  rows.push([`Significant? (alpha = ${fmt.num(result.alpha)})`, p.significant ? 'Yes' : 'No']);
  rows.push(['Number of XY pairs', String(p.n)]);
  return (
    <Card testId="prism-correlation-single">
      <table className="sc-stat-table sc-prism-kv">
        <thead>
          <tr>
            <th />
            <th className="num">
              {p.varAName} vs. {p.varBName}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, v, head]) => (
            <tr key={k + (head ?? '')} className={head ? 'sc-sheet-kv-head' : undefined}>
              <td>{k}</td>
              <td className="num">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Matrix({
  heading,
  names,
  values,
  show,
  testId,
}: {
  heading: string;
  names: string[];
  values: (number | null)[][];
  show: (v: number, i: number, j: number) => string;
  testId?: string;
}) {
  return (
    <Card>
      <table className="sc-stat-table" data-testid={testId}>
        <thead>
          <tr>
            <th>{heading}</th>
            {names.map((n, j) => (
              <th key={j} className="num">
                {n}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {names.map((n, i) => (
            <tr key={i}>
              <td>{n}</td>
              {names.map((_, j) => {
                const v = values[i]?.[j];
                return (
                  <td key={j} className="num">
                    {v === null || v === undefined || Number.isNaN(v) ? '' : show(v, i, j)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/** Heat map of r (diverging, the sign matters) or r² (one hue, 0 to 1). */
export function CorrelationHeatMap({ result, value }: { result: CorrelationAnalysisResult; value: 'r' | 'r2' }) {
  const names = result.variableNames;
  const n = names.length;
  const cell = n > 12 ? 30 : 44;
  const longest = maxOfAll(names.map((s) => s.length), 1);
  const labelW = Math.min(160, 12 + longest * 6.5);
  const legendH = 46;
  const width = labelW + n * cell + 16;
  const height = labelW + n * cell + legendH;
  const ox = labelW;
  const oy = labelW;
  const shown = (r: number) => (value === 'r2' ? r * r : r);
  const fill = (v: number) => (value === 'r2' ? sequentialColor(v) : divergingColor(v));
  const legendW = Math.min(220, n * cell);
  const stops = value === 'r2' ? [0, 0.25, 0.5, 0.75, 1] : [-1, -0.5, 0, 0.5, 1];
  return (
    <Card title={`Heat map of ${value === 'r2' ? 'r²' : 'r'}`} testId="prism-correlation-heatmap">
      <div className="sc-card-body" style={{ overflowX: 'auto' }}>
        <svg width={width} height={height} role="img" aria-label={`Heat map of ${value === 'r2' ? 'r squared' : 'r'}`} style={{ fontSize: 11 }}>
          {names.map((name, j) => (
            <text key={`c${j}`} transform={`translate(${ox + j * cell + cell / 2 + 4}, ${oy - 6}) rotate(-60)`} fill="currentColor">
              {name}
            </text>
          ))}
          {names.map((name, i) => (
            <text key={`r${i}`} x={ox - 6} y={oy + i * cell + cell / 2 + 4} textAnchor="end" fill="currentColor">
              {name}
            </text>
          ))}
          {names.map((_, i) =>
            names.map((__, j) => {
              const r = result.rMatrix[i]?.[j];
              const has = r !== null && r !== undefined && Number.isFinite(r);
              const v = has ? shown(r) : 0;
              return (
                <g key={`${i}-${j}`}>
                  <rect
                    x={ox + j * cell}
                    y={oy + i * cell}
                    width={cell}
                    height={cell}
                    fill={has ? fill(v) : 'none'}
                    stroke="rgba(128,128,128,0.35)"
                    strokeWidth={0.5}
                  />
                  {has && n <= 16 && (
                    <text
                      x={ox + j * cell + cell / 2}
                      y={oy + i * cell + cell / 2 + 4}
                      textAnchor="middle"
                      fill={textOn(v)}
                      style={{ fontSize: cell < 40 ? 9 : 11 }}
                    >
                      {v.toFixed(2)}
                    </text>
                  )}
                </g>
              );
            }),
          )}
          <defs>
            <linearGradient id="sc-corr-legend" x1="0" x2="1" y1="0" y2="0">
              {stops.map((s, k) => (
                <stop key={k} offset={`${(k / (stops.length - 1)) * 100}%`} stopColor={fill(s)} />
              ))}
            </linearGradient>
          </defs>
          <rect x={ox} y={oy + n * cell + 14} width={legendW} height={10} fill="url(#sc-corr-legend)" stroke="rgba(128,128,128,0.5)" strokeWidth={0.5} />
          {[stops[0]!, stops[2]!, stops[4]!].map((s, k) => (
            <text key={k} x={ox + (k / 2) * legendW} y={oy + n * cell + 38} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'} fill="currentColor">
              {s}
            </text>
          ))}
        </svg>
      </div>
    </Card>
  );
}

export function CorrelationResults({
  result,
  spec,
  tableName,
}: {
  result: CorrelationAnalysisResult;
  spec: CorrelationAnalysisSpec | undefined;
  tableName: string;
}) {
  const fmt = makeFormat(spec?.report);
  const ci = ciPercent(result.alpha);
  const correction = correctionOf(result, spec);
  const multi = result.pairs.length > 1;
  const fdr = isFdrCorrection(correction);
  const control = result.controlId ? result.variableNames[result.variableIds.indexOf(result.controlId)] : undefined;
  const matrixMode = !result.controlId && result.variableNames.length >= 3;
  const adjustedOf = (p: CorrelationPairResult) => p.adjustedPValue ?? p.qValue;

  const settings: Row[] = [
    ['Data table', tableName],
    ['Correlation coefficient', COEF[result.method]],
    ['P value', result.tails === 'one' ? 'One-tailed' : 'Two-tailed'],
  ];
  if (control) settings.push(['Pairs', `${control} vs. each other variable`]);
  if (result.missing === 'listwise') {
    settings.push(['Missing values', `Rows with any missing value excluded (${result.nComplete ?? '—'} rows used)`]);
  } else if (result.variableNames.length >= 3) {
    settings.push(['Missing values', 'Each coefficient uses every row with both values']);
  }
  if (multi) {
    settings.push(['Correction for multiple comparisons', CORRECTION_NAME[correction]]);
    if (fdr) settings.push(['Desired false discovery rate (Q)', `${fmt.num((result.fdrQ ?? spec?.fdrQ ?? result.alpha) * 100)}%`]);
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-correlation">
      <Card title="Data table">
        <KeyValues rows={settings} />
      </Card>

      {result.pairs.length === 1 ? (
        <SinglePair p={result.pairs[0]!} result={result} fmt={fmt} ci={ci} />
      ) : (
        <Card>
          <table className="sc-stat-table" data-testid="prism-correlation-pairs">
            <thead>
              <tr>
                <th>Pair</th>
                <th className="num">{COEF[result.method]}</th>
                <th className="num">{ci} CI</th>
                {result.method === 'pearson' && <th className="num">R squared</th>}
                <th className="num">{result.tails === 'one' ? 'P (one-tailed)' : 'P (two-tailed)'}</th>
                {multi && correction !== 'none' && <th className="num">{adjustedHeading(correction)}</th>}
                {!fdr && <th className="num">Summary</th>}
                <th className="num">{multi ? decisionHeading(correction, result.alpha, result.fdrQ, fmt) : `Significant? (P < ${fmt.num(result.alpha)})`}</th>
                <th className="num">Number of pairs</th>
              </tr>
            </thead>
            <tbody>
              {result.pairs.map((p) => {
                const adj = adjustedOf(p);
                const judged = correction === 'none' ? p.pValue : (adj ?? p.pValue);
                return (
                  <tr key={`${p.varAId}-${p.varBId}`}>
                    <td>
                      {p.varAName} vs. {p.varBName}
                    </td>
                    <td className="num">{fmt.num(p.r)}</td>
                    <td className="num">{rangeText(p.ciLower, p.ciUpper, fmt)}</td>
                    {result.method === 'pearson' && <td className="num">{fmt.num(p.rSquared ?? p.r * p.r)}</td>}
                    <td className="num">{fmt.p(p.pValue)}</td>
                    {multi && correction !== 'none' && <td className="num">{fmt.p(adj)}</td>}
                    {!fdr && <td className="num">{fmt.summary(judged)}</td>}
                    <td className="num">{p.significant ? 'Yes' : 'No'}</td>
                    <td className="num">{p.n}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {matrixMode && (
        <>
          <Matrix
            heading={COEF[result.method]}
            names={result.variableNames}
            values={result.rMatrix}
            show={(v) => fmt.num(v)}
            testId="prism-correlation-r-matrix"
          />
          <Matrix
            heading={result.tails === 'one' ? 'P value (one-tailed)' : 'P value (two-tailed)'}
            names={result.variableNames}
            values={result.pMatrix}
            show={(v, i, j) => (i === j ? '' : fmt.p(v))}
            testId="prism-correlation-p-matrix"
          />
          {fdr && result.qMatrix && (
            <Matrix heading="q value" names={result.variableNames} values={result.qMatrix} show={(v, i, j) => (i === j ? '' : fmt.p(v))} />
          )}
          {result.missing !== 'listwise' && (
            <Matrix heading="Number of pairs" names={result.variableNames} values={result.nMatrix} show={(v) => String(v)} />
          )}
        </>
      )}

      {spec?.heatMap && result.variableNames.length >= 3 && <CorrelationHeatMap result={result} value={spec.heatMap} />}
    </div>
  );
}
