import { isValidElement, type ReactNode } from 'react';
import {
  normalQuantile,
  tQuantile,
  type MultipleTTestsResult,
  type MultipleTTestsSpec,
  type OneWayAnovaResult,
  type OneWayAnovaSpec,
  type PostHocMethod,
  type PostHocResult,
  type ReportOptions,
  type ResidualDiagnosticsResult,
  type ResidualOptions,
  type TwoWayAnovaResult,
  type TwoWayAnovaSpec,
  maxOfAll,
  minOfAll,
} from '@sigcurve/stat-core';
import { fStat, makeFormat, pEquals, type ResultFormat } from './resultFormat';

/* Prism-style results sheets for one-way and two-way ANOVA: the summary and ANOVA tables laid out as
 * Prism's, plus the extras chosen on the Options and Residuals tabs. */

const TEST_NAMES: Record<PostHocMethod, string> = {
  tukey: "Tukey's",
  dunnett: "Dunnett's",
  sidak: 'Šídák’s',
  holm_sidak: 'Holm–Šídák’s',
  bonferroni: "Bonferroni's",
  games_howell: 'Games–Howell’s',
  dunnett_t3: "Dunnett's T3",
  tamhane_t2: "Tamhane's T2",
  dunn: "Dunn's",
  bh_fdr: 'Benjamini–Hochberg FDR',
  bky_fdr: 'Two-stage step-up (Benjamini, Krieger, Yekutieli) FDR',
  by_fdr: 'Benjamini–Yekutieli FDR',
  fisher_lsd: "Uncorrected Fisher's LSD",
};

const FAMILY_TEXT: Record<string, string> = {
  all_pairs: 'Compare all means with each other',
  vs_control: 'Compare each mean with the control',
  selected_pairs: 'Compare selected pairs of means',
  within_rows: 'Within each row, compare columns (simple effects within rows)',
  within_columns: 'Within each column, compare rows (simple effects within columns)',
  main_columns: 'Compare column means (main column effect)',
  main_rows: 'Compare row means (main row effect)',
};

/** Label–value rows. A row marked 'head' is a bold section heading (as "Two-way ANOVA | Ordinary"
 * in Prism); the rows under it are indented. */
type KvRow = [string, string] | [string, string, 'head'];

export function KeyValues({ rows }: { rows: KvRow[] }) {
  return (
    <table className="sc-stat-table sc-prism-kv">
      <tbody>
        {rows.map(([k, v, head]) => (
          <tr key={k} className={head ? 'sc-sheet-kv-head' : undefined}>
            <td>{k}</td>
            <td>{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** One section of the results sheet. Leave the title out when the table's first header cell already
 * names the section (e.g. "Source" and "ANOVA table"). */
export function Card({ title, children, testId }: { title?: string; children: ReactNode; testId?: string }) {
  // A titled list of values reads as Prism's: the title is the bold first row, the values indented
  // under it (and a first row that repeats the title becomes that heading).
  if (title && isValidElement<{ rows: KvRow[] }>(children) && children.type === KeyValues) {
    const rows = children.props.rows;
    const merged: KvRow[] = rows[0]?.[0] === title ? [[title, rows[0][1], 'head'], ...rows.slice(1)] : [[title, '', 'head'], ...rows];
    return (
      <div className="sc-card" data-testid={testId}>
        <div style={{ overflowX: 'auto' }}>
          <KeyValues rows={merged} />
        </div>
      </div>
    );
  }
  return (
    <div className="sc-card" data-testid={testId}>
      {title && (
        <div className="sc-card-head">
          <span className="sc-card-title">{title}</span>
        </div>
      )}
      <div style={{ overflowX: 'auto' }}>{children}</div>
    </div>
  );
}

/** Multiple comparisons as Prism lists them: one family per row/column slice, mean difference with its
 * CI, whether it is below the threshold, the summary and the multiplicity-adjusted P value. */
export function PrismPostHoc({ postHoc, fmt, alpha }: { postHoc: PostHocResult; fmt: ResultFormat; alpha: number }) {
  const families = new Map<string, typeof postHoc.comparisons>();
  for (const c of postHoc.comparisons) {
    const k = c.sliceLabel ?? '';
    families.set(k, [...(families.get(k) ?? []), c]);
  }
  const isQ = postHoc.comparisons.some((c) => c.isQValue);
  const conf = `${((1 - (postHoc.alpha ?? alpha)) * 100).toFixed(2)}%`;
  // Rows are listed under their slice (row/column), but the correction may span slices: two-way
  // Bonferroni/Šídák/Holm–Šídák/FDR comparisons within rows are one family, so trust the engine's count.
  const familyCount = postHoc.familyCount ?? families.size;
  const perFamily = postHoc.comparisonsPerFamily ?? maxOfAll(0, [...families.values()].map((v) => v.length));
  // Tukey/Dunnett-type tests have no unadjusted P; uncorrected tests need no second column.
  const showRaw = postHoc.method !== 'fisher_lsd' && postHoc.comparisons.some((c) => c.rawPValue !== undefined);
  // Rank-based (Dunn's) comparisons report mean-rank differences and no CI, as in Prism.
  const ranks = postHoc.comparisons.some((c) => c.statisticName === 'z');
  const showCi = postHoc.comparisons.some((c) => c.ciLower !== undefined && c.ciUpper !== undefined);
  return (
    <Card title="Multiple comparisons" testId="prism-posthoc">
      <KeyValues
        rows={[
          ['Comparison', ranks ? (FAMILY_TEXT[postHoc.family] ?? postHoc.family).replace(/means/g, 'mean ranks') : (FAMILY_TEXT[postHoc.family] ?? postHoc.family)],
          ['Test', /test$/i.test(TEST_NAMES[postHoc.method] ?? '') ? TEST_NAMES[postHoc.method]! : `${TEST_NAMES[postHoc.method]} multiple comparisons test`],
          ['Families', String(familyCount)],
          ['Comparisons per family', String(perFamily)],
          [isQ ? 'Desired FDR (Q)' : 'Alpha', fmt.num(postHoc.alpha ?? alpha)],
        ]}
      />
      <table className="sc-stat-table">
        <thead>
          <tr>
            <th>{TEST_NAMES[postHoc.method]}{/test$/i.test(TEST_NAMES[postHoc.method] ?? '') ? '' : ' test'}</th>
            <th className="num">{ranks ? 'Mean rank diff.' : 'Mean Diff.'}</th>
            {showCi && <th className="num">{conf} CI of diff.</th>}
            <th>{isQ ? 'Discovery?' : 'Significant?'}</th>
            <th>Summary</th>
            <th className="num">{isQ ? 'q value' : postHoc.method === 'fisher_lsd' ? 'Unadjusted P' : 'Adjusted P'}</th>
            {showRaw && <th className="num">Unadjusted P</th>}
          </tr>
        </thead>
        <tbody>
          {[...families.entries()].flatMap(([slice, comps]) => [
            ...(slice
              ? [
                  <tr key={`h-${slice}`} className="sc-prism-family">
                    <td colSpan={5 + (showCi ? 1 : 0) + (showRaw ? 1 : 0)}>{slice}</td>
                  </tr>,
                ]
              : []),
            ...comps.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.groupAName} vs. {c.groupBName}
                </td>
                <td className="num">{fmt.num(c.meanDiff)}</td>
                {showCi && (
                  <td className="num">
                    {c.ciLower !== undefined && c.ciUpper !== undefined ? `${fmt.num(c.ciLower)} to ${fmt.num(c.ciUpper)}` : '—'}
                  </td>
                )}
                <td>{c.significant ? 'Yes' : 'No'}</td>
                <td>{fmt.summary(c.adjustedPValue)}</td>
                <td className="num">{fmt.p(c.adjustedPValue)}</td>
                {showRaw && <td className="num">{fmt.p(c.rawPValue)}</td>}
              </tr>
            )),
          ])}
        </tbody>
      </table>
    </Card>
  );
}

function Scatter({
  points,
  xLabel,
  yLabel,
  title,
  refLine,
}: {
  points: Array<[number, number]>;
  xLabel: string;
  yLabel: string;
  title: string;
  refLine: 'zero' | 'identity' | 'none';
}) {
  const W = 260;
  const H = 190;
  const m = { l: 44, r: 10, t: 22, b: 34 };
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  let x0 = minOfAll(xs);
  let x1 = maxOfAll(xs);
  let y0 = minOfAll(ys, refLine === 'zero' ? 0 : Infinity);
  let y1 = maxOfAll(ys, refLine === 'zero' ? 0 : -Infinity);
  if (refLine === 'identity') {
    x0 = y0 = Math.min(x0, y0);
    x1 = y1 = Math.max(x1, y1);
  }
  const pad = (a: number, b: number) => (b - a || Math.abs(a) || 1) * 0.06;
  const px = pad(x0, x1);
  const py = pad(y0, y1);
  x0 -= px;
  x1 += px;
  y0 -= py;
  y1 += py;
  const sx = (v: number) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (v: number) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const tick = (v: number) => (Math.abs(v) >= 1000 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(1) : Number(v.toPrecision(3)).toString());
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="sc-prism-plot" role="img" aria-label={title}>
      <text x={W / 2} y={13} textAnchor="middle" fontSize="11" fontStyle="italic" fill="currentColor">
        {title}
      </text>
      <line x1={m.l} y1={H - m.b} x2={W - m.r} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      <line x1={m.l} y1={m.t} x2={m.l} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      {[x0 + px, x1 - px].map((v, i) => (
        <text key={`x${i}`} x={sx(v)} y={H - m.b + 12} textAnchor="middle" fontSize="9" fill="currentColor">
          {tick(v)}
        </text>
      ))}
      {[y0 + py, y1 - py].map((v, i) => (
        <text key={`y${i}`} x={m.l - 4} y={sy(v) + 3} textAnchor="end" fontSize="9" fill="currentColor">
          {tick(v)}
        </text>
      ))}
      <text x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle" fontSize="10" fill="currentColor">
        {xLabel}
      </text>
      <text x={11} y={(m.t + H - m.b) / 2} textAnchor="middle" fontSize="10" fill="currentColor" transform={`rotate(-90 11 ${(m.t + H - m.b) / 2})`}>
        {yLabel}
      </text>
      {refLine === 'zero' && <line x1={m.l} y1={sy(0)} x2={W - m.r} y2={sy(0)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />}
      {refLine === 'identity' && <line x1={sx(x0)} y1={sy(x0)} x2={sx(x1)} y2={sy(x1)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />}
      {points.map(([x, y], i) => (
        <circle key={i} cx={sx(x)} cy={sy(y)} r={2.6} fill="none" stroke="var(--accent)" strokeWidth="1" />
      ))}
    </svg>
  );
}

/** Residual graphs and tests chosen on the Residuals tab. */
export function ResidualDiagnosticsCard({
  diag,
  options,
  fmt,
}: {
  diag: ResidualDiagnosticsResult;
  options: ResidualOptions;
  fmt: ResultFormat;
}) {
  const pts = diag.predicted.map((p, i) => [p, diag.residuals[i]!] as [number, number]);
  const n = diag.residuals.length;
  const mean = diag.residuals.reduce((a, b) => a + b, 0) / Math.max(1, n);
  const sd = Math.sqrt(diag.residuals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  const sorted = [...diag.residuals].sort((a, b) => a - b);
  // Prism's QQ plot: actual residual (X) vs. the residual expected from a Gaussian distribution (Y).
  const qq = sorted.map((r, i) => [r, mean + sd * normalQuantile((i + 1 - 0.375) / (n + 0.25))] as [number, number]);
  return (
    <Card title="Residuals" testId="prism-residuals">
      <div className="sc-row" style={{ gap: 12, flexWrap: 'wrap', padding: '6px 4px' }}>
        {options.residualPlot && <Scatter points={pts} xLabel="Predicted Y" yLabel="Residual" title="Residual plot" refLine="zero" />}
        {options.homoscedasticityPlot && (
          <Scatter points={pts.map(([x, y]) => [x, Math.abs(y)])} xLabel="Predicted Y" yLabel="|Residual|" title="Homoscedasticity plot" refLine="none" />
        )}
        {options.qqPlot && <Scatter points={qq} xLabel="Actual residual" yLabel="Predicted residual" title="QQ plot" refLine="identity" />}
      </div>
      {(diag.normality || diag.heteroscedasticity) && (
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>Test</th>
              <th className="num">Statistic</th>
              <th className="num">P value</th>
              <th>Passed (alpha = 0.05)?</th>
            </tr>
          </thead>
          <tbody>
            {diag.normality?.map((t) => (
              <tr key={t.test}>
                <td>Normality of residuals: {t.test}</td>
                <td className="num">{fmt.num(t.statistic)}</td>
                <td className="num">{fmt.p(t.pValue)}</td>
                <td>{Number.isFinite(t.pValue) ? (t.passed ? 'Yes' : 'No') : 'n too small'}</td>
              </tr>
            ))}
            {diag.heteroscedasticity && (
              <tr>
                <td>Heteroscedasticity: Spearman r between |residual| and predicted Y</td>
                <td className="num">r = {fmt.num(diag.heteroscedasticity.rho)}</td>
                <td className="num">{fmt.p(diag.heteroscedasticity.pValue)}</td>
                <td>{diag.heteroscedasticity.passed ? 'Yes (no evidence of unequal variance)' : 'No'}</td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function Warnings({ warnings }: { warnings?: string[] }) {
  if (!warnings || warnings.length === 0) return null;
  return (
    <div className="sc-ap-note" role="note" data-testid="prism-warnings">
      {warnings.map((w, i) => (
        <div key={i}>{w}</div>
      ))}
    </div>
  );
}

const pct = (part: number, whole: number) => (whole > 0 ? (100 * part) / whole : Number.NaN);

export function TwoWayAnovaResults({
  result,
  spec,
  tableName,
}: {
  result: TwoWayAnovaResult & { warnings?: string[]; residualDiagnostics?: ResidualDiagnosticsResult };
  spec: TwoWayAnovaSpec;
  tableName: string;
}) {
  const fmt = makeFormat(spec.report);
  const report: ReportOptions = spec.report ?? {};
  const ordinary = result.method === 'ordinary_type3';
  const residual = result.effects.find((e) => e.source === 'residual');
  const tested = result.effects.filter((e) => e.source !== 'residual' && e.source !== 'subject');

  // Total SS from the cells (n, mean, SD), so % of total variation is right for unbalanced data too.
  const cells = result.cellSummaries.filter((c) => c.summary.n > 0);
  const N = cells.reduce((a, c) => a + c.summary.n, 0);
  const grand = N > 0 ? cells.reduce((a, c) => a + c.summary.n * c.summary.mean, 0) / N : Number.NaN;
  const ssTotal = cells.reduce(
    (a, c) => a + (c.summary.n - 1) * (Number.isFinite(c.summary.sd) ? c.summary.sd : 0) ** 2 + c.summary.n * (c.summary.mean - grand) ** 2,
    0,
  );
  const rowNames = [...new Set(cells.map((c) => c.rowLabel))];
  const colNames = [...new Set(cells.map((c) => c.groupName))];
  const dfRes = residual?.df ?? Number.NaN;
  const missingCells = ((result as { missingCells?: unknown[] }).missingCells ?? []) as unknown[];

  const mainOnly = !result.effects.some((e) => e.source === 'interaction');
  const title = ordinary ? `Two-way ANOVA: Ordinary${mainOnly ? ' (main effects only)' : ''}` : `Two-way ANOVA: Repeated measures (${result.method.replace('rm_', 'matched by ')})`;

  const narrative = tested.map((e) => {
    const share = pct(e.ss, ssTotal);
    const stat = ordinary ? fStat(e.f, e.df, dfRes, fmt) : `F = ${fmt.num(e.f)}`;
    return `${e.label} accounts for ${fmt.num(share)}% of the total variation (${stat}, ${pEquals(e.pValue, fmt)}); ${
      (e.pValue ?? 1) < (result.alpha ?? 0.05) ? 'this effect is statistically significant' : 'this effect is not statistically significant'
    } at alpha = ${fmt.num(result.alpha)}.`;
  });

  const weightedMean = (filter: (c: (typeof cells)[number]) => boolean) => {
    const sel = cells.filter(filter);
    const n = sel.reduce((a, c) => a + c.summary.n, 0);
    return n > 0 ? sel.reduce((a, c) => a + c.summary.n * c.summary.mean, 0) / n : Number.NaN;
  };

  // Prism's "Difference between column means" for two columns: least-squares means (every row
  // weighted equally) and the SE from the residual mean square.
  const colDiff = (() => {
    if (colNames.length !== 2 || !residual || !(dfRes > 0) || !(residual.ms > 0)) return null;
    const r = rowNames.length;
    const col = (c: string) => rowNames.map((rn) => cells.find((x) => x.rowLabel === rn && x.groupName === c));
    const a = col(colNames[0]!);
    const b = col(colNames[1]!);
    if (r === 0 || a.some((x) => !x) || b.some((x) => !x)) return null;
    const meanA = a.reduce((s, x) => s + x!.summary.mean, 0) / r;
    const meanB = b.reduce((s, x) => s + x!.summary.mean, 0) / r;
    const se = Math.sqrt((residual.ms / (r * r)) * [...a, ...b].reduce((s, x) => s + 1 / x!.summary.n, 0));
    const diff = meanA - meanB;
    const half = tQuantile(1 - result.alpha / 2, dfRes) * se;
    return { meanA, meanB, diff, se, lo: diff - half, hi: diff + half };
  })();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-two-way">
      <Warnings warnings={result.warnings} />
      <Card>
        <KeyValues rows={[['Data table', tableName, 'head']]} />
      </Card>

      <Card>
        <KeyValues
          rows={[
            ['Two-way ANOVA', title.replace(/^Two-way ANOVA: /, ''), 'head'],
            ['Alpha', fmt.num(result.alpha)],
          ]}
        />
      </Card>

      <Card>
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>Source</th>
              <th className="num">% of total variation</th>
              <th className="num">P value</th>
              <th>Significance</th>
              <th>Significant?</th>
            </tr>
          </thead>
          <tbody>
            {tested.map((e) => (
              <tr key={e.source}>
                <td>{e.label}</td>
                <td className="num">{fmt.num(pct(e.ss, ssTotal))}</td>
                <td className="num">{fmt.p(e.pValue)}</td>
                <td>{fmt.summary(e.pValue)}</td>
                <td>{(e.pValue ?? 1) < result.alpha ? 'Yes' : 'No'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card>
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>ANOVA table</th>
              <th className="num">SS</th>
              <th className="num">DF</th>
              <th className="num">MS</th>
              <th className="num">F (DFn, DFd)</th>
              <th className="num">P value</th>
              {report.reportEffectSizes && <th className="num">η²</th>}
              {report.reportEffectSizes && <th className="num">Partial η²</th>}
            </tr>
          </thead>
          <tbody>
            {result.effects.map((e) => (
              <tr key={e.source}>
                <td>{e.label}</td>
                <td className="num">{fmt.num(e.ss)}</td>
                <td className="num">{fmt.num(e.df)}</td>
                <td className="num">{fmt.num(e.ms)}</td>
                <td className="num">{e.f === undefined ? '' : ordinary ? fStat(e.f, e.df, dfRes, fmt) : fmt.num(e.f)}</td>
                <td className="num">{e.pValue === undefined ? '' : pEquals(e.pValue, fmt).replace(/ /g, '')}</td>
                {report.reportEffectSizes && <td className="num">{e.source === 'residual' ? '' : fmt.num(e.ss / ssTotal)}</td>}
                {report.reportEffectSizes && <td className="num">{e.source === 'residual' ? '' : fmt.num(e.partialEtaSquared)}</td>}
              </tr>
            ))}
            {ordinary && Number.isFinite(ssTotal) && N > 1 && (
              <tr>
                <td>Total</td>
                <td className="num">{fmt.num(ssTotal)}</td>
                <td className="num">{N - 1}</td>
                <td className="num" />
                <td className="num" />
                <td className="num" />
                {report.reportEffectSizes && <td className="num" />}
                {report.reportEffectSizes && <td className="num" />}
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      {ordinary && colDiff && (
        <Card>
          <KeyValues
            rows={[
              ['Difference between column means', '', 'head'],
              [`Mean of ${colNames[0]}`, fmt.num(colDiff.meanA)],
              [`Mean of ${colNames[1]}`, fmt.num(colDiff.meanB)],
              ['Difference between means', fmt.num(colDiff.diff)],
              ['SE of difference', fmt.num(colDiff.se)],
              [`${Math.round((1 - result.alpha) * 100)}% CI of difference`, `${fmt.num(colDiff.lo)} to ${fmt.num(colDiff.hi)}`],
            ]}
          />
        </Card>
      )}

      {report.reportGoodnessOfFit && residual && (
        <Card title="Goodness of fit">
          <KeyValues
            rows={[
              ['R squared', fmt.num(1 - residual.ss / ssTotal)],
              ['Residual SD (√MS residual)', fmt.num(Math.sqrt(residual.ms))],
            ]}
          />
        </Card>
      )}

      {report.narrative && (
        <Card title="In words">
          <div className="sc-prism-narrative">
            {narrative.map((t, i) => (
              <p key={i}>{t}</p>
            ))}
          </div>
        </Card>
      )}

      {report.showMeans && (
        <Card title="Cell, row, column and grand means">
          <table className="sc-stat-table">
            <thead>
              <tr>
                <th />
                {colNames.map((c) => (
                  <th key={c} className="num">
                    {c}
                  </th>
                ))}
                <th className="num">Row mean</th>
              </tr>
            </thead>
            <tbody>
              {rowNames.map((r) => (
                <tr key={r}>
                  <td>{r}</td>
                  {colNames.map((c) => {
                    const cell = cells.find((x) => x.rowLabel === r && x.groupName === c);
                    return (
                      <td key={c} className="num">
                        {cell ? fmt.num(cell.summary.mean) : ''}
                      </td>
                    );
                  })}
                  <td className="num">{fmt.num(weightedMean((x) => x.rowLabel === r))}</td>
                </tr>
              ))}
              <tr>
                <td>Column mean</td>
                {colNames.map((c) => (
                  <td key={c} className="num">
                    {fmt.num(weightedMean((x) => x.groupName === c))}
                  </td>
                ))}
                <td className="num">Grand mean {fmt.num(grand)}</td>
              </tr>
            </tbody>
          </table>
        </Card>
      )}

      <Card title="Data">
        <KeyValues
          rows={[
            [`Number of columns (${spec.columnFactorName?.trim() || 'Column Factor'})`, String(colNames.length)],
            [`Number of rows (${spec.rowFactorName?.trim() || 'Row Factor'})`, String(rowNames.length)],
            ['Number of values', String(N)],
            ...(missingCells.length > 0 ? [['Empty cells', String(missingCells.length)] as [string, string]] : []),
          ]}
        />
      </Card>

      {result.postHoc && <PrismPostHoc postHoc={result.postHoc} fmt={fmt} alpha={result.alpha} />}
      {result.residualDiagnostics && spec.residuals && (
        <ResidualDiagnosticsCard diag={result.residualDiagnostics} options={spec.residuals} fmt={fmt} />
      )}
    </div>
  );
}

const ONE_WAY_TITLES: Record<OneWayAnovaResult['method'], string> = {
  ordinary: 'Ordinary one-way ANOVA',
  welch: 'Welch ANOVA',
  brown_forsythe: 'Brown–Forsythe ANOVA',
  rm_one_way: 'Repeated measures one-way ANOVA',
  kruskal_wallis: 'Kruskal–Wallis test',
  friedman: 'Friedman test',
};

export function OneWayAnovaResults({
  result,
  spec,
  tableName,
}: {
  result: OneWayAnovaResult & { residualDiagnostics?: ResidualDiagnosticsResult };
  spec: OneWayAnovaSpec;
  tableName: string;
}) {
  const fmt = makeFormat(spec.report);
  const report: ReportOptions = spec.report ?? {};
  const o = result.omnibus;
  const between = result.table[0];
  const resid = result.table.find((r) => /residual|within/i.test(r.source));
  const total = result.table.find((r) => /^total/i.test(r.source));
  const ssTotal = total?.ss ?? (between && resid ? between.ss + resid.ss : Number.NaN);
  const rSq = result.method === 'ordinary' && between ? between.ss / ssTotal : Number.NaN;
  const statText =
    o.statisticName === 'F' || o.statisticName === 'W'
      ? `${o.statisticName} (${fmt.num(o.df1)}, ${fmt.num(o.df2)}) = ${fmt.num(o.statistic)}`
      : `${o.statisticName} = ${fmt.num(o.statistic)} (df = ${fmt.num(o.df1)})`;
  const groups = result.groupSummaries;
  const nValues = groups.reduce((a, g) => a + g.n, 0);
  const sig = o.pValue < result.alpha;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-one-way">
      <Card title="Data table">
        <KeyValues
          rows={[
            ['Data table', tableName],
            ['Data sets analyzed', groups.map((g) => g.groupName).join(', ')],
            ['Analysis', ONE_WAY_TITLES[result.method]],
          ]}
        />
      </Card>
      <Card title={result.method === 'kruskal_wallis' || result.method === 'friedman' ? `${ONE_WAY_TITLES[result.method]}` : 'ANOVA summary'}>
        <KeyValues
          rows={[
            [o.statisticName === 'F' || o.statisticName === 'W' ? o.statisticName : `${o.statisticName} statistic`, statText],
            ['P value', fmt.p(o.pValue)],
            ['Significance', fmt.summary(o.pValue)],
            [`Significant diff. among ${result.method === 'kruskal_wallis' || result.method === 'friedman' ? 'medians' : 'means'} (P < ${fmt.num(result.alpha)})?`, sig ? 'Yes' : 'No'],
            ...(Number.isFinite(rSq) ? [['R squared', fmt.num(rSq)] as [string, string]] : []),
            ...(result.sphericity ? [['Geisser–Greenhouse epsilon', fmt.num(result.sphericity.epsilonGG)] as [string, string]] : []),
          ]}
        />
      </Card>
      {result.method !== 'kruskal_wallis' && result.method !== 'friedman' && (
        <Card>
          <table className="sc-stat-table">
            <thead>
              <tr>
                <th>ANOVA table</th>
                <th className="num">SS</th>
                <th className="num">DF</th>
                <th className="num">MS</th>
                <th className="num">F (DFn, DFd)</th>
                <th className="num">P value</th>
              </tr>
            </thead>
            <tbody>
              {result.table.map((r) => (
                <tr key={r.source}>
                  <td>{r.source}</td>
                  <td className="num">{fmt.num(r.ss)}</td>
                  <td className="num">{fmt.num(r.df)}</td>
                  <td className="num">{fmt.num(r.ms)}</td>
                  <td className="num">{r.f !== undefined && Number.isFinite(r.f) && resid ? `F (${fmt.num(r.df)}, ${fmt.num(resid.df)}) = ${fmt.num(r.f)}` : ''}</td>
                  <td className="num">{r.pValue !== undefined ? pEquals(r.pValue, fmt).replace(/ /g, '') : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {report.reportEffectSizes && result.effectSize && (
        <Card title="Effect size">
          <KeyValues
            rows={[
              ...(result.effectSize.etaSquared !== undefined ? [['η²', fmt.num(result.effectSize.etaSquared)] as [string, string]] : []),
              ...(result.effectSize.omegaSquared !== undefined ? [['ω²', fmt.num(result.effectSize.omegaSquared)] as [string, string]] : []),
              ...(result.effectSize.partialEtaSquared !== undefined ? [['Partial η²', fmt.num(result.effectSize.partialEtaSquared)] as [string, string]] : []),
              ...(result.effectSize.epsilonSquared !== undefined ? [['ε²', fmt.num(result.effectSize.epsilonSquared)] as [string, string]] : []),
              ...(result.effectSize.kendallW !== undefined ? [["Kendall's W", fmt.num(result.effectSize.kendallW)] as [string, string]] : []),
            ]}
          />
        </Card>
      )}
      {report.narrative && (
        <Card title="In words">
          <div className="sc-prism-narrative">
            <p>
              {ONE_WAY_TITLES[result.method]} of {groups.length} data sets ({nValues} values): {statText}, {pEquals(o.pValue, fmt)}.{' '}
              {sig
                ? `The ${result.method === 'kruskal_wallis' || result.method === 'friedman' ? 'distributions' : 'means'} differ more than expected by chance at alpha = ${fmt.num(result.alpha)}.`
                : `No statistically significant difference at alpha = ${fmt.num(result.alpha)}.`}
            </p>
          </div>
        </Card>
      )}
      {report.showMeans && (
        <Card title="Descriptive statistics">
          <table className="sc-stat-table">
            <thead>
              <tr>
                <th>Data set</th>
                <th className="num">N</th>
                <th className="num">Mean</th>
                <th className="num">SD</th>
                <th className="num">SEM</th>
                <th className="num">Median</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => (
                <tr key={g.groupId}>
                  <td>{g.groupName}</td>
                  <td className="num">{g.n}</td>
                  <td className="num">{fmt.num(g.mean)}</td>
                  <td className="num">{fmt.num(g.sd)}</td>
                  <td className="num">{fmt.num(g.sem)}</td>
                  <td className="num">{fmt.num(g.median)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card title="Data">
        <KeyValues
          rows={[
            ['Number of treatments (columns)', String(groups.length)],
            ['Number of values (total)', String(nValues)],
          ]}
        />
      </Card>
      {result.postHoc && <PrismPostHoc postHoc={result.postHoc} fmt={fmt} alpha={result.alpha} />}
      {result.residualDiagnostics && spec.residuals && (
        <ResidualDiagnosticsCard diag={result.residualDiagnostics} options={spec.residuals} fmt={fmt} />
      )}
    </div>
  );
}

const CORRECTION_TEXT: Record<MultipleTTestsResult['correction'], string> = {
  bky_fdr: 'Two-stage step-up method of Benjamini, Krieger and Yekutieli',
  bh_fdr: 'Original FDR method of Benjamini and Hochberg',
  by_fdr: 'Two-stage method of Benjamini and Yekutieli',
  holm_sidak: 'Holm–Šídák method',
  sidak: 'Šídák–Bonferroni method',
  bonferroni: 'Bonferroni–Dunn method',
  none: 'None (each P value stands alone)',
};

export function MultipleTTestsResults({
  result,
  spec,
  tableName,
}: {
  result: MultipleTTestsResult;
  spec: MultipleTTestsSpec;
  tableName: string;
}) {
  const fmt = makeFormat(spec.report);
  const fdr = result.correction === 'bky_fdr' || result.correction === 'bh_fdr' || result.correction === 'by_fdr';
  const test = result.nonparametric
    ? result.paired
      ? 'Wilcoxon matched-pairs signed rank test'
      : 'Mann–Whitney test'
    : result.paired
      ? 'Paired t test'
      : result.welch
        ? "Welch's unpaired t test"
        : 'Unpaired t test';
  const found = result.rows.filter((r) => r.significant).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-multiple-t">
      <Warnings warnings={result.warnings} />
      <Card title="Data table">
        <KeyValues
          rows={[
            ['Data table', tableName],
            ['Column A', result.groupAName],
            ['Compared with', result.groupBName],
            ['Test', `${test}${!result.nonparametric ? (result.pooledSd ? ', one SD pooled over all rows' : ', each row analyzed individually') : ''}`],
            ['Multiple comparisons', CORRECTION_TEXT[result.correction]],
            [fdr ? 'Desired FDR (Q)' : 'Alpha', fdr ? `${fmt.num(result.fdrQ * 100)}%` : fmt.num(result.alpha)],
            [fdr ? 'Discoveries' : 'Significant rows', `${found} of ${result.rows.length}`],
          ]}
        />
      </Card>
      <Card title={`${test} — one per row`}>
        <table className="sc-stat-table">
          <thead>
            <tr>
              <th>Row</th>
              <th>{fdr ? 'Discovery?' : 'Significant?'}</th>
              <th className="num">P value</th>
              <th className="num">{fdr ? 'q value' : result.correction === 'none' ? 'Significance' : 'Adjusted P value'}</th>
              <th className="num">Mean of {result.groupAName}</th>
              <th className="num">Mean of {result.groupBName}</th>
              <th className="num">Difference</th>
              {!result.nonparametric && <th className="num">SE of difference</th>}
              <th className="num">{result.rows[0]?.statisticName === 't' ? 't ratio' : result.rows[0]?.statisticName ?? 'Statistic'}</th>
              {!result.nonparametric && <th className="num">df</th>}
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.rowLabel}>
                <td>{r.rowLabel}</td>
                <td>{Number.isFinite(r.pValue) ? (r.significant ? 'Yes' : 'No') : '—'}</td>
                <td className="num">{fmt.p(r.pValue)}</td>
                <td className="num">{result.correction === 'none' ? fmt.summary(r.pValue) : fmt.p(r.adjustedPValue)}</td>
                <td className="num">{fmt.num(r.meanA)}</td>
                <td className="num">{fmt.num(r.meanB)}</td>
                <td className="num">{fmt.num(r.difference)}</td>
                {!result.nonparametric && <td className="num">{fmt.num(r.se)}</td>}
                <td className="num">{fmt.num(r.statistic)}</td>
                {!result.nonparametric && <td className="num">{fmt.num(r.df)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
