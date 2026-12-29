import type { AssumptionTestKind, AssumptionsAnalysisResult, GroupAssumptionsResult, NormalityTestSet } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { ColumnSheet, type SheetRow } from './ColumnSheet';
import { makeFormat, type ResultFormat } from './resultFormat';
import { maxOfAll, minOfAll, pushAll } from '@sigcurve/stat-core';

/* Results sheet of Normality and Lognormality Tests, laid out as Prism's: tests for a normal and for a
 * lognormal distribution (one column per data set), the likelihood comparison, QQ plots and, when
 * asked, the equal-variance tests. */

type MethodKind = 'dagostino_pearson' | 'anderson_darling' | 'shapiro_wilk' | 'kolmogorov_smirnov';

const METHODS: Array<{ kind: MethodKind; field: keyof NormalityTestSet; title: string; stat: string; minN: number }> = [
  { kind: 'dagostino_pearson', field: 'dagostinoPearson', title: "D'Agostino & Pearson test", stat: 'K2', minN: 8 },
  { kind: 'anderson_darling', field: 'andersonDarling', title: 'Anderson-Darling test', stat: 'A2*', minN: 3 },
  { kind: 'shapiro_wilk', field: 'shapiroWilk', title: 'Shapiro-Wilk test', stat: 'W', minN: 3 },
  { kind: 'kolmogorov_smirnov', field: 'kolmogorovSmirnov', title: 'Kolmogorov-Smirnov test', stat: 'KS distance', minN: 5 },
];

interface AnyTest {
  pValue: number;
  passed: boolean;
  k2?: number;
  a2?: number;
  w?: number;
  ks?: number;
  pValueAbove10?: boolean;
}

function statOf(t: AnyTest): number | undefined {
  return t.k2 ?? t.a2 ?? t.w ?? t.ks;
}

function testRows(
  groups: GroupAssumptionsResult[],
  pick: (g: GroupAssumptionsResult) => (NormalityTestSet & { notTested?: string }) | undefined,
  wanted: (k: MethodKind) => boolean,
  alpha: number,
  fmt: ResultFormat,
  passLabel: string,
): SheetRow[] {
  const rows: SheetRow[] = [];
  for (const m of METHODS) {
    if (!wanted(m.kind)) continue;
    const tests = groups.map((g) => pick(g)?.[m.field] as AnyTest | undefined);
    const why = (g: GroupAssumptionsResult) => {
      const set = pick(g);
      if (set?.notTested) return 'Not possible: a value ≤ 0';
      return g.n < m.minN ? 'N too small' : '—';
    };
    rows.push({ label: m.title, head: true });
    rows.push({ label: m.stat, cells: tests.map((t, i) => (t ? fmt.num(statOf(t)) : why(groups[i]!))) });
    rows.push({
      label: 'P value',
      cells: tests.map((t) => (t ? (t.pValueAbove10 ? '> 0.1000' : fmt.p(t.pValue)) : '')),
    });
    rows.push({ label: `${passLabel} (alpha=${alpha})?`, cells: tests.map((t) => (t ? (t.passed ? 'Yes' : 'No') : '')) });
    rows.push({
      label: 'Significance',
      cells: tests.map((t) => (t ? (t.pValueAbove10 ? 'ns' : fmt.summary(t.pValue)) : '')),
    });
  }
  return rows;
}

/** Akaike weights of the two fits (equal parameter counts, so the AICc difference is the likelihood ratio). */
function likelihoods(g: GroupAssumptionsResult) {
  const l = g.lognormality;
  if (!l) return undefined;
  const ratio = Math.exp(-0.5 * (l.aiccLognormal - l.aiccNormal)); // lognormal / Gaussian
  const pNormal = 1 / (1 + ratio);
  return { pNormal, pLognormal: 1 - pNormal, ratio };
}

export function NormalityResults({ result, title }: { result: AssumptionsAnalysisResult; title: string }) {
  const fmt = makeFormat(undefined);
  const groups = result.perGroup;
  const columns = groups.map((g) => g.groupName);
  const requested = result.tests;
  const distributions = result.distributions ?? ['normal'];
  const askedFor = (k: AssumptionTestKind, present: (g: GroupAssumptionsResult) => unknown) =>
    requested ? requested.includes(k) : groups.some((g) => present(g) !== undefined);

  const rows: SheetRow[] = [];
  if (distributions.includes('normal')) {
    const normal = testRows(groups, (g) => g, (k) => askedFor(k, (g) => g[METHODS.find((m) => m.kind === k)!.field]), result.alpha, fmt, 'Passed normality test');
    if (normal.length) pushAll(rows, [{ label: 'Test for normal distribution', head: true }], normal);
  }
  if (distributions.includes('lognormal')) {
    const logn = testRows(
      groups,
      (g) => g.lognormal,
      (k) => (requested ? requested.includes(k) : groups.some((g) => g.lognormal?.[METHODS.find((m) => m.kind === k)!.field])),
      result.alpha,
      fmt,
      'Passed lognormality test',
    );
    if (logn.length) pushAll(rows, [{ label: 'Test for lognormal distribution', head: true }], logn);
  }
  if (askedFor('lognormality', (g) => g.lognormality)) {
    const lk = groups.map(likelihoods);
    const missing = (i: number) => (groups[i]!.n < 4 ? 'N too small' : 'Not possible: a value ≤ 0');
    rows.push(
      { label: 'Lognormal vs. Gaussian (likelihood)', head: true },
      { label: 'Probability of Gaussian distribution', cells: lk.map((l, i) => (l ? fmt.num(l.pNormal) : missing(i))) },
      { label: 'Probability of lognormal distribution', cells: lk.map((l) => (l ? fmt.num(l.pLognormal) : '')) },
      { label: 'Ratio of probabilities (lognormal / Gaussian)', cells: lk.map((l) => (l ? fmt.num(l.ratio) : '')) },
      { label: 'More likely distribution', cells: lk.map((l) => (l ? (l.ratio > 1 ? 'Lognormal' : 'Gaussian') : '')) },
      { label: 'AICc, Gaussian', cells: groups.map((g) => (g.lognormality ? fmt.num(g.lognormality.aiccNormal) : '')) },
      { label: 'AICc, lognormal', cells: groups.map((g) => (g.lognormality ? fmt.num(g.lognormality.aiccLognormal) : '')) },
    );
  }
  rows.push({ label: 'Number of values', cells: groups.map((g) => String(g.n)) });

  const h = result.homoscedasticity;
  const variance: Array<[string, string] | [string, string, 'head']> = [];
  if (h?.brownForsythe) {
    variance.push(
      ['Brown-Forsythe test', '', 'head'],
      ['F (DFn, DFd)', `${fmt.num(h.brownForsythe.f)} (${h.brownForsythe.df1}, ${fmt.num(h.brownForsythe.df2)})`],
      ['P value', fmt.p(h.brownForsythe.pValue)],
      ['Are SDs significantly different?', h.brownForsythe.passed ? 'No' : 'Yes'],
    );
  }
  if (h?.levene) {
    variance.push(
      ["Levene's test", '', 'head'],
      ['F (DFn, DFd)', `${fmt.num(h.levene.f)} (${h.levene.df1}, ${fmt.num(h.levene.df2)})`],
      ['P value', fmt.p(h.levene.pValue)],
      ['Are SDs significantly different?', h.levene.passed ? 'No' : 'Yes'],
    );
  }
  if (h?.bartlett) {
    variance.push(
      ["Bartlett's test", '', 'head'],
      ["Bartlett's statistic", fmt.num(h.bartlett.chi2)],
      ['df', String(h.bartlett.df)],
      ['P value', fmt.p(h.bartlett.pValue)],
      ['Are SDs significantly different?', h.bartlett.passed ? 'No' : 'Yes'],
    );
  }

  return (
    <>
      <ColumnSheet title={title} columns={columns} rows={rows} testId="prism-normality" />
      {variance.length > 0 && (
        <Card title="Equal variances" testId="prism-normality-variances">
          <KeyValues rows={variance} />
        </Card>
      )}
      {result.qqPlot && (
        <div className="sc-card" data-testid="prism-qq">
          <div className="sc-card-head">
            <span className="sc-card-title">Normal QQ plot</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, padding: '8px 12px' }}>
            {groups.map((g) => (
              <QqPlot key={g.groupId} name={g.groupName} points={g.qqPoints} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/**
 * Prism's QQ plot: each actual value (X) against the value predicted for its rank from a Gaussian
 * distribution with the sample's mean and SD (Y), with the line of identity.
 */
export function QqPlot({ name, points }: { name: string; points: Array<{ theoretical: number; observed: number }> }) {
  const n = points.length;
  if (n < 3) {
    return (
      <div style={{ width: 220, fontSize: 12 }}>
        <div style={{ fontWeight: 700 }}>{name}</div>
        <div>Too few values for a QQ plot.</div>
      </div>
    );
  }
  const obs = points.map((p) => p.observed);
  const mean = obs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(obs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
  const pts = points.map((p) => ({ x: p.observed, y: mean + sd * p.theoretical }));
  let lo = minOfAll(pts.map((p) => Math.min(p.x, p.y)));
  let hi = maxOfAll(pts.map((p) => Math.max(p.x, p.y)));
  if (!(hi > lo)) {
    lo -= 1;
    hi += 1;
  }
  const pad = (hi - lo) * 0.06;
  lo -= pad;
  hi += pad;
  const W = 240;
  const H = 240;
  const m = { l: 46, r: 10, t: 10, b: 38 };
  const sx = (v: number) => m.l + ((v - lo) / (hi - lo)) * (W - m.l - m.r);
  const sy = (v: number) => H - m.b - ((v - lo) / (hi - lo)) * (H - m.t - m.b);
  const ticks = niceTicks(lo, hi);
  const fmt = makeFormat({ significantDigits: 3 });
  return (
    <figure style={{ margin: 0 }} aria-label={`QQ plot of ${name}`}>
      <figcaption style={{ fontSize: 12, fontWeight: 700, marginBottom: 2 }}>{name}</figcaption>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" style={{ color: 'var(--ink)', fontSize: 10 }}>
        <line x1={sx(lo)} y1={sy(lo)} x2={sx(hi)} y2={sy(hi)} stroke="#999" strokeWidth={1} />
        <line x1={m.l} y1={H - m.b} x2={W - m.r} y2={H - m.b} stroke="currentColor" strokeWidth={1} />
        <line x1={m.l} y1={m.t} x2={m.l} y2={H - m.b} stroke="currentColor" strokeWidth={1} />
        {ticks.map((t) => (
          <g key={`x${t}`}>
            <line x1={sx(t)} x2={sx(t)} y1={H - m.b} y2={H - m.b + 4} stroke="currentColor" />
            <text x={sx(t)} y={H - m.b + 14} textAnchor="middle" fill="currentColor">
              {fmt.num(t)}
            </text>
            <line x1={m.l - 4} x2={m.l} y1={sy(t)} y2={sy(t)} stroke="currentColor" />
            <text x={m.l - 6} y={sy(t) + 3} textAnchor="end" fill="currentColor">
              {fmt.num(t)}
            </text>
          </g>
        ))}
        {pts.map((p, i) => (
          <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={3} fill="none" stroke="currentColor" strokeWidth={1} />
        ))}
        <text x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle" fill="currentColor">
          Actual
        </text>
        <text x={10} y={(m.t + H - m.b) / 2} textAnchor="middle" fill="currentColor" transform={`rotate(-90 10 ${(m.t + H - m.b) / 2})`}>
          Predicted
        </text>
      </svg>
    </figure>
  );
}
