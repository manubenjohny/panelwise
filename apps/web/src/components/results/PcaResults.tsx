import type { ReactNode } from 'react';
import type { PcaAnalysisResult, PcaAnalysisSpec } from '@sigcurve/stat-core';
import { Card, KeyValues } from './AnovaResults';
import { makeFormat, type ResultFormat } from './resultFormat';
import { niceTicks, rangeText, SheetWarnings, sequentialColor, tickText, type Row } from './tableResultsCommon';
import { maxOfAll, minOfAll } from '@sigcurve/stat-core';

/* Prism-style results sheet for principal component analysis: PC summary with the selection,
 * loadings, scores, the optional tables, principal component regression and the graphs chosen in
 * the dialog (scree, proportion of variance, PC scores, loadings, biplot). */

const INK = 'rgb(33, 82, 135)';
const LIGHT = 'rgb(170, 189, 210)';
const GRID = 'rgba(128,128,128,0.35)';

function selectionText(r: PcaAnalysisResult): string {
  const s = r.selection;
  if (!s) return r.selectedComponents !== undefined && r.selectedComponents < r.eigenvalues.length ? `First ${r.selectedComponents}` : 'All PCs';
  switch (s.method) {
    case 'parallel':
      return `Parallel analysis (${s.simulations} simulations, ${s.percentile}th percentile, seed ${s.seed})`;
    case 'kaiser':
      return 'Kaiser rule (eigenvalue > 1)';
    case 'eigenvalue':
      return `Eigenvalue > ${s.cutoff}`;
    case 'variance':
      return `Cumulative proportion of variance ≥ ${s.percent}%`;
    case 'first_k':
      return `The first ${r.selectedComponents ?? ''} PCs`;
    default:
      return 'All PCs';
  }
}

const pcName = (i: number) => `PC${i + 1}`;

/** A table with row labels down the side and PCs (or other names) across. */
function Grid({
  heading,
  rowNames,
  colNames,
  values,
  fmt,
  percent,
  testId,
}: {
  heading: string;
  rowNames: string[];
  colNames: string[];
  values: number[][];
  fmt: ResultFormat;
  percent?: boolean;
  testId?: string;
}) {
  return (
    <Card>
      <div style={{ overflowX: 'auto' }}>
        <table className="sc-stat-table" data-testid={testId}>
          <thead>
            <tr>
              <th>{heading}</th>
              {colNames.map((c) => (
                <th key={c} className="num">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowNames.map((rn, i) => (
              <tr key={`${rn}-${i}`}>
                <td>{rn}</td>
                {colNames.map((c, j) => (
                  <td key={c} className="num">
                    {percent ? `${fmt.num((values[i]?.[j] ?? Number.NaN) * 100)}%` : fmt.num(values[i]?.[j])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

// ---- Graph frame -------------------------------------------------------------------------

interface Frame {
  W: number;
  H: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
  x: (v: number) => number;
  y: (v: number) => number;
  xTicks: number[];
  yTicks: number[];
}

function frame(xLo: number, xHi: number, yLo: number, yHi: number, opts: { W?: number; H?: number } = {}): Frame {
  const W = opts.W ?? 440;
  const H = opts.H ?? 300;
  const left = 56;
  const top = 14;
  const right = W - 16;
  const bottom = H - 44;
  const pad = (lo: number, hi: number) => {
    if (hi === lo) return [lo - 1, hi + 1] as const;
    return [lo, hi] as const;
  };
  const [x0, x1] = pad(xLo, xHi);
  const [y0, y1] = pad(yLo, yHi);
  const xTicks = niceTicks(x0, x1);
  const yTicks = niceTicks(y0, y1);
  const xa = Math.min(x0, xTicks[0] ?? x0);
  const xb = Math.max(x1, xTicks[xTicks.length - 1] ?? x1);
  const ya = Math.min(y0, yTicks[0] ?? y0);
  const yb = Math.max(y1, yTicks[yTicks.length - 1] ?? y1);
  return {
    W,
    H,
    left,
    top,
    right,
    bottom,
    x: (v) => left + ((v - xa) / (xb - xa)) * (right - left),
    y: (v) => bottom - ((v - ya) / (yb - ya)) * (bottom - top),
    xTicks,
    yTicks,
  };
}

function Axes({ f, xLabel, yLabel, xTickText }: { f: Frame; xLabel: string; yLabel: string; xTickText?: (v: number) => string }) {
  return (
    <g fill="currentColor" style={{ fontSize: 11 }}>
      <line x1={f.left} y1={f.bottom} x2={f.right} y2={f.bottom} stroke="currentColor" />
      <line x1={f.left} y1={f.top} x2={f.left} y2={f.bottom} stroke="currentColor" />
      {f.xTicks.map((t) => (
        <g key={`x${t}`}>
          <line x1={f.x(t)} y1={f.bottom} x2={f.x(t)} y2={f.bottom + 4} stroke="currentColor" />
          <text x={f.x(t)} y={f.bottom + 16} textAnchor="middle">
            {xTickText ? xTickText(t) : tickText(t)}
          </text>
        </g>
      ))}
      {f.yTicks.map((t) => (
        <g key={`y${t}`}>
          <line x1={f.left - 4} y1={f.y(t)} x2={f.left} y2={f.y(t)} stroke="currentColor" />
          <text x={f.left - 7} y={f.y(t) + 4} textAnchor="end">
            {tickText(t)}
          </text>
        </g>
      ))}
      <text x={(f.left + f.right) / 2} y={f.H - 8} textAnchor="middle">
        {xLabel}
      </text>
      <text transform={`translate(14, ${(f.top + f.bottom) / 2}) rotate(-90)`} textAnchor="middle">
        {yLabel}
      </text>
    </g>
  );
}

function GraphCard({ title, children, testId, caption }: { title: string; children: ReactNode; testId: string; caption?: ReactNode }) {
  return (
    <Card title={title} testId={testId}>
      <div className="sc-card-body" style={{ overflowX: 'auto' }}>
        {children}
        {caption && <div className="sc-ap-text muted" style={{ marginTop: 4 }}>{caption}</div>}
      </div>
    </Card>
  );
}

function ScreePlot({ r }: { r: PcaAnalysisResult }) {
  const ev = r.eigenvalues;
  const thr = r.selection?.simulatedThresholds;
  const cutoff = r.selection?.method === 'kaiser' ? 1 : r.selection?.method === 'eigenvalue' ? r.selection.cutoff : undefined;
  const hi = maxOfAll(ev, (thr ?? []), cutoff ?? 0);
  const f = frame(1, Math.max(2, ev.length), 0, hi);
  f.xTicks = ev.map((_, i) => i + 1);
  const k = r.selectedComponents ?? ev.length;
  const path = (vals: number[]) => vals.map((v, i) => `${i === 0 ? 'M' : 'L'}${f.x(i + 1)},${f.y(v)}`).join(' ');
  return (
    <GraphCard
      title="Scree plot"
      testId="prism-pca-scree"
      caption={
        thr
          ? `Solid: eigenvalues (filled = selected). Dashed: ${r.selection?.percentile}th percentile of the eigenvalues of ${r.selection?.simulations} simulated data sets.`
          : cutoff !== undefined
            ? `Filled points: selected PCs. Dashed line: eigenvalue ${cutoff}.`
            : 'Filled points: selected PCs.'
      }
    >
      <svg width={f.W} height={f.H} role="img" aria-label="Scree plot">
        <Axes f={f} xLabel="Principal component" yLabel="Eigenvalue" xTickText={(t) => pcName(t - 1)} />
        {cutoff !== undefined && (
          <line x1={f.left} x2={f.right} y1={f.y(cutoff)} y2={f.y(cutoff)} stroke="currentColor" strokeDasharray="4 3" strokeOpacity={0.6} />
        )}
        {thr && <path d={path(thr)} fill="none" stroke="currentColor" strokeOpacity={0.6} strokeDasharray="4 3" />}
        {thr && thr.map((v, i) => <circle key={`t${i}`} cx={f.x(i + 1)} cy={f.y(v)} r={2.5} fill="none" stroke="currentColor" strokeOpacity={0.6} />)}
        <path d={path(ev)} fill="none" stroke={INK} strokeWidth={1.5} />
        {ev.map((v, i) => (
          <circle key={i} cx={f.x(i + 1)} cy={f.y(v)} r={3.5} fill={i < k ? INK : 'white'} stroke={INK} strokeWidth={1.5} />
        ))}
      </svg>
    </GraphCard>
  );
}

function VariancePlot({ r }: { r: PcaAnalysisResult }) {
  const prop = r.varianceExplained.map((v) => v * 100);
  const cum = r.cumulativeVariance.map((v) => v * 100);
  const m = prop.length;
  const f = frame(0.5, m + 0.5, 0, 100);
  f.xTicks = prop.map((_, i) => i + 1);
  const bw = Math.max(6, ((f.right - f.left) / m) * 0.6);
  return (
    <GraphCard title="Proportion of variance" testId="prism-pca-variance" caption="Bars: proportion of variance of each PC. Line: cumulative proportion.">
      <svg width={f.W} height={f.H} role="img" aria-label="Proportion of variance">
        <Axes f={f} xLabel="Principal component" yLabel="Percent of total variance" xTickText={(t) => pcName(t - 1)} />
        {prop.map((v, i) => (
          <rect key={i} x={f.x(i + 1) - bw / 2} y={f.y(v)} width={bw} height={f.bottom - f.y(v)} fill={LIGHT} stroke={INK} strokeWidth={0.75} />
        ))}
        <path d={cum.map((v, i) => `${i === 0 ? 'M' : 'L'}${f.x(i + 1)},${f.y(v)}`).join(' ')} fill="none" stroke={INK} strokeWidth={1.5} />
        {cum.map((v, i) => (
          <circle key={i} cx={f.x(i + 1)} cy={f.y(v)} r={3} fill={INK} />
        ))}
      </svg>
    </GraphCard>
  );
}

const SHAPES = ['circle', 'square', 'triangle', 'diamond', 'down', 'cross'] as const;

function Marker({ x, y, size, shape, fill, stroke }: { x: number; y: number; size: number; shape: (typeof SHAPES)[number]; fill: string; stroke: string }) {
  const s = size;
  switch (shape) {
    case 'square':
      return <rect x={x - s} y={y - s} width={2 * s} height={2 * s} fill={fill} stroke={stroke} />;
    case 'triangle':
      return <path d={`M${x},${y - s * 1.2} L${x + s * 1.1},${y + s * 0.8} L${x - s * 1.1},${y + s * 0.8} Z`} fill={fill} stroke={stroke} />;
    case 'down':
      return <path d={`M${x},${y + s * 1.2} L${x + s * 1.1},${y - s * 0.8} L${x - s * 1.1},${y - s * 0.8} Z`} fill={fill} stroke={stroke} />;
    case 'diamond':
      return <path d={`M${x},${y - s * 1.3} L${x + s * 1.3},${y} L${x},${y + s * 1.3} L${x - s * 1.3},${y} Z`} fill={fill} stroke={stroke} />;
    case 'cross':
      return (
        <path
          d={`M${x - s},${y - s} L${x + s},${y + s} M${x - s},${y + s} L${x + s},${y - s}`}
          stroke={stroke}
          strokeWidth={1.5}
          fill="none"
        />
      );
    default:
      return <circle cx={x} cy={y} r={s} fill={fill} stroke={stroke} />;
  }
}

function rangeOf(vals: readonly (number | null)[]): [number, number] | null {
  const xs = vals.filter((v): v is number => v !== null && Number.isFinite(v));
  if (xs.length === 0) return null;
  return [minOfAll(xs), maxOfAll(xs)];
}

/** PC1 vs PC2 scores, with the groups, symbol colour and size, and connecting lines chosen in the dialog. */
function ScoresPlot({ r, biplot, fmt }: { r: PcaAnalysisResult; biplot?: boolean; fmt: ResultFormat }) {
  const pts = r.scores.map((row) => [row[0] ?? 0, row[1] ?? 0] as const);
  const gv = r.graphVariables;
  const groups = r.sampleGroups;
  const groupNames = groups ? [...new Set(groups.filter((g): g is string => g !== null && g !== ''))] : [];
  const colorRange = gv?.color ? rangeOf(gv.color.values) : null;
  const sizeRange = gv?.size ? rangeOf(gv.size.values) : null;

  // Biplot: loadings (eigenvector × √eigenvalue) scaled to the scores.
  const load = r.loadings.map((row) => [(row[0] ?? 0) * Math.sqrt(r.eigenvalues[0] ?? 0), (row[1] ?? 0) * Math.sqrt(r.eigenvalues[1] ?? 0)] as const);
  const maxScore = maxOfAll(pts.flatMap(([a, b]) => [Math.abs(a), Math.abs(b)]), 1e-12);
  const maxLoad = maxOfAll(load.flatMap(([a, b]) => [Math.abs(a), Math.abs(b)]), 1e-12);
  const k = biplot ? (0.85 * maxScore) / maxLoad : 0;

  const xs = [...pts.map((p) => p[0]), ...(biplot ? load.map((l) => l[0] * k) : []), 0];
  const ys = [...pts.map((p) => p[1]), ...(biplot ? load.map((l) => l[1] * k) : []), 0];
  const f = frame(minOfAll(xs), maxOfAll(xs), minOfAll(ys), maxOfAll(ys), { W: 480, H: 360 });

  const size = (i: number) => {
    if (!sizeRange || !gv?.size) return 3.5;
    const v = gv.size.values[i];
    if (v === null || v === undefined || !Number.isFinite(v)) return 2;
    const t = sizeRange[1] > sizeRange[0] ? (v - sizeRange[0]) / (sizeRange[1] - sizeRange[0]) : 0.5;
    return 2.5 + 6.5 * Math.sqrt(t);
  };
  const fillOf = (i: number) => {
    if (colorRange && gv?.color) {
      const v = gv.color.values[i];
      if (v === null || v === undefined || !Number.isFinite(v)) return 'white';
      const t = colorRange[1] > colorRange[0] ? (v - colorRange[0]) / (colorRange[1] - colorRange[0]) : 0.5;
      return sequentialColor(0.12 + 0.88 * t);
    }
    if (groups) {
      const g = groupNames.indexOf(groups[i] ?? '');
      return g >= SHAPES.length ? 'white' : INK;
    }
    return INK;
  };
  const shapeOf = (i: number) => {
    if (!groups) return 'circle' as const;
    const g = groupNames.indexOf(groups[i] ?? '');
    return g < 0 ? ('circle' as const) : SHAPES[g % SHAPES.length]!;
  };

  // Connecting lines: points sharing a value, in row order.
  const lines: string[] = [];
  if (gv?.line) {
    const by = new Map<string, number[]>();
    gv.line.values.forEach((v, i) => {
      if (v === null || v === '') return;
      by.set(v, [...(by.get(v) ?? []), i]);
    });
    for (const idx of by.values()) {
      if (idx.length >= 2) lines.push(idx.map((i, n) => `${n === 0 ? 'M' : 'L'}${f.x(pts[i]![0])},${f.y(pts[i]![1])}`).join(' '));
    }
  }
  const showLabels = pts.length <= 30;
  const pct = (i: number) => `${fmt.num((r.varianceExplained[i] ?? 0) * 100)}%`;

  const legend: ReactNode[] = [];
  if (groups && groupNames.length > 0) {
    legend.push(
      <span key="g" style={{ display: 'inline-flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        {groupNames.map((g, gi) => (
          <span key={g} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <svg width={14} height={14}>
              <Marker x={7} y={7} size={4} shape={SHAPES[gi % SHAPES.length]!} fill={gi >= SHAPES.length ? 'white' : INK} stroke={INK} />
            </svg>
            {g}
          </span>
        ))}
      </span>,
    );
  }
  if (colorRange && gv?.color) {
    legend.push(
      <span key="c" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
        {gv.color.name}: {fmt.num(colorRange[0])}
        <svg width={80} height={10}>
          <defs>
            <linearGradient id="sc-pca-color" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor={sequentialColor(0.12)} />
              <stop offset="100%" stopColor={sequentialColor(1)} />
            </linearGradient>
          </defs>
          <rect x={0} y={0} width={80} height={10} fill="url(#sc-pca-color)" stroke={GRID} />
        </svg>
        {fmt.num(colorRange[1])}
      </span>,
    );
  }
  if (sizeRange && gv?.size) {
    legend.push(
      <span key="s">
        Symbol size: {gv.size.name} ({fmt.num(sizeRange[0])} to {fmt.num(sizeRange[1])})
      </span>,
    );
  }
  if (gv?.line) legend.push(<span key="l">Lines join points with the same {gv.line.name}</span>);
  if (biplot) legend.push(<span key="b">Arrows: loadings of each variable, multiplied by {fmt.num(k)} to share the axes with the scores.</span>);

  return (
    <GraphCard
      title={biplot ? 'Biplot' : 'PC scores'}
      testId={biplot ? 'prism-pca-biplot' : 'prism-pca-scores-plot'}
      caption={legend.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{legend}</div> : undefined}
    >
      <svg width={f.W} height={f.H} role="img" aria-label={biplot ? 'Biplot' : 'PC scores plot'} style={{ fontSize: 10 }}>
        <Axes f={f} xLabel={`PC1 (${pct(0)})`} yLabel={`PC2 (${pct(1)})`} />
        <line x1={f.x(0)} x2={f.x(0)} y1={f.top} y2={f.bottom} stroke={GRID} strokeDasharray="3 3" />
        <line x1={f.left} x2={f.right} y1={f.y(0)} y2={f.y(0)} stroke={GRID} strokeDasharray="3 3" />
        {lines.map((d, i) => (
          <path key={i} d={d} fill="none" stroke="currentColor" strokeOpacity={0.45} />
        ))}
        {pts.map(([a, b], i) => (
          <g key={i} opacity={biplot ? 0.75 : 1}>
            <Marker x={f.x(a)} y={f.y(b)} size={size(i)} shape={shapeOf(i)} fill={fillOf(i)} stroke={INK} />
            {showLabels && !biplot && (
              <text x={f.x(a) + size(i) + 2} y={f.y(b) - 2} fill="currentColor" opacity={0.75}>
                {r.sampleLabels[i]}
              </text>
            )}
          </g>
        ))}
        {biplot &&
          load.map(([a, b], j) => (
            <g key={`l${j}`}>
              <line x1={f.x(0)} y1={f.y(0)} x2={f.x(a * k)} y2={f.y(b * k)} stroke="currentColor" strokeWidth={1.25} />
              <circle cx={f.x(a * k)} cy={f.y(b * k)} r={2} fill="currentColor" />
              <text x={f.x(a * k) + 4} y={f.y(b * k) - 4} fill="currentColor" style={{ fontSize: 11 }}>
                {r.variableNames[j]}
              </text>
            </g>
          ))}
      </svg>
    </GraphCard>
  );
}

function LoadingsPlot({ r, fmt }: { r: PcaAnalysisResult; fmt: ResultFormat }) {
  const load = r.loadings.map((row) => [(row[0] ?? 0) * Math.sqrt(r.eigenvalues[0] ?? 0), (row[1] ?? 0) * Math.sqrt(r.eigenvalues[1] ?? 0)] as const);
  const m = maxOfAll(load.flatMap(([a, b]) => [Math.abs(a), Math.abs(b)]), r.standardize ? 1 : 1e-12) * 1.08;
  const f = frame(-m, m, -m, m, { W: 400, H: 380 });
  const pct = (i: number) => `${fmt.num((r.varianceExplained[i] ?? 0) * 100)}%`;
  return (
    <GraphCard
      title="Loadings"
      testId="prism-pca-loadings-plot"
      caption={r.standardize ? 'Loadings of standardized data are the correlations between each variable and the PC; the circle has radius 1.' : undefined}
    >
      <svg width={f.W} height={f.H} role="img" aria-label="Loadings plot" style={{ fontSize: 11 }}>
        <Axes f={f} xLabel={`PC1 (${pct(0)})`} yLabel={`PC2 (${pct(1)})`} />
        <line x1={f.x(0)} x2={f.x(0)} y1={f.top} y2={f.bottom} stroke={GRID} strokeDasharray="3 3" />
        <line x1={f.left} x2={f.right} y1={f.y(0)} y2={f.y(0)} stroke={GRID} strokeDasharray="3 3" />
        {r.standardize && (
          <ellipse cx={f.x(0)} cy={f.y(0)} rx={f.x(1) - f.x(0)} ry={f.y(0) - f.y(1)} fill="none" stroke={GRID} />
        )}
        {load.map(([a, b], j) => (
          <g key={j}>
            <line x1={f.x(0)} y1={f.y(0)} x2={f.x(a)} y2={f.y(b)} stroke={INK} strokeWidth={1.25} />
            <circle cx={f.x(a)} cy={f.y(b)} r={3} fill={INK} />
            <text x={f.x(a) + 5} y={f.y(b) - 4} fill="currentColor">
              {r.variableNames[j]}
            </text>
          </g>
        ))}
      </svg>
    </GraphCard>
  );
}

// ---- Sheet ---------------------------------------------------------------------------------

export function PcaResults({ result, spec, tableName }: { result: PcaAnalysisResult; spec: PcaAnalysisSpec | undefined; tableName: string }) {
  const fmt = makeFormat(spec?.report);
  const r = result;
  if (r.eigenvalues.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-pca">
        <Card title="Data table">
          <KeyValues rows={[['Data table', tableName], ['Result', 'Too few complete rows or variables for PCA']]} />
        </Card>
        <SheetWarnings warnings={r.warnings} />
      </div>
    );
  }
  const k = r.selectedComponents ?? r.scores[0]?.length ?? r.eigenvalues.length;
  const pcs = Array.from({ length: k }, (_, i) => pcName(i));
  const allPcs = r.eigenvalues.map((_, i) => pcName(i));
  const thr = r.selection?.simulatedThresholds;
  const loadings = r.loadings.map((row) => row.map((v, c) => v * Math.sqrt(r.eigenvalues[c] ?? 0)));
  const t = r.tables;
  const g = spec?.graphs;
  const pcr = r.pcr;

  const info: Row[] = [
    ['Data table', tableName],
    ['Method', r.standardize ? 'Standardize (PCA on the correlation matrix)' : 'Center (PCA on the covariance matrix)'],
    ['Number of variables', String(r.nVariables)],
    ['Number of rows analyzed', String(r.nSamples)],
    ['Method for selecting PCs', selectionText(r)],
    ['Selected PCs', pcs.join(', ')],
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-testid="prism-pca">
      <Card title="Data table">
        <KeyValues rows={info} />
      </Card>

      <Card>
        <div style={{ overflowX: 'auto' }}>
          <table className="sc-stat-table" data-testid="prism-pca-summary">
            <thead>
              <tr>
                <th>PC summary</th>
                {allPcs.map((c) => (
                  <th key={c} className="num">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Eigenvalue</td>
                {r.eigenvalues.map((v, i) => (
                  <td key={i} className="num">
                    {fmt.num(v)}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Proportion of variance</td>
                {r.varianceExplained.map((v, i) => (
                  <td key={i} className="num">
                    {fmt.num(v * 100)}%
                  </td>
                ))}
              </tr>
              <tr>
                <td>Cumulative proportion of variance</td>
                {r.cumulativeVariance.map((v, i) => (
                  <td key={i} className="num">
                    {fmt.num(v * 100)}%
                  </td>
                ))}
              </tr>
              {thr && (
                <tr>
                  <td>Simulated eigenvalue ({r.selection?.percentile}th percentile)</td>
                  {r.eigenvalues.map((_, i) => (
                    <td key={i} className="num">
                      {fmt.num(thr[i])}
                    </td>
                  ))}
                </tr>
              )}
              <tr>
                <td>Selected?</td>
                {r.eigenvalues.map((_, i) => (
                  <td key={i} className="num">
                    {i < k ? 'Yes' : 'No'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      <Grid heading="Loadings" rowNames={r.variableNames} colNames={pcs} values={loadings} fmt={fmt} testId="prism-pca-loadings" />
      <Grid heading="PC scores" rowNames={r.sampleLabels} colNames={pcs} values={r.scores} fmt={fmt} testId="prism-pca-scores" />

      {t?.data && (
        <Grid
          heading={r.standardize ? 'Standardized data' : 'Centered data'}
          rowNames={r.sampleLabels}
          colNames={r.variableNames}
          values={t.data}
          fmt={fmt}
          testId="prism-pca-data"
        />
      )}
      {t?.eigenvectors && <Grid heading="Eigenvectors" rowNames={r.variableNames} colNames={pcs} values={t.eigenvectors} fmt={fmt} testId="prism-pca-eigenvectors" />}
      {t?.contributionVariables && (
        <Grid heading="Contribution of variables" rowNames={r.variableNames} colNames={pcs} values={t.contributionVariables} fmt={fmt} percent testId="prism-pca-contrib-vars" />
      )}
      {t?.correlationVariablesPcs && (
        <Grid heading="Correlation of variables and PCs" rowNames={r.variableNames} colNames={pcs} values={t.correlationVariablesPcs} fmt={fmt} testId="prism-pca-corr-vars" />
      )}
      {t?.contributionCases && (
        <Grid heading="Contribution of cases" rowNames={r.sampleLabels} colNames={pcs} values={t.contributionCases} fmt={fmt} percent testId="prism-pca-contrib-cases" />
      )}
      {t?.variableMatrix && (
        <Grid
          heading={t.variableMatrix.kind === 'correlation' ? 'Correlation matrix' : 'Covariance matrix'}
          rowNames={r.variableNames}
          colNames={r.variableNames}
          values={t.variableMatrix.values}
          fmt={fmt}
          testId="prism-pca-variable-matrix"
        />
      )}

      {pcr && (
        <>
          <Card title="Principal component regression" testId="prism-pca-pcr">
            <KeyValues
              rows={[
                ['Dependent variable (Y)', pcr.responseName],
                ['PCs used as predictors', Array.from({ length: pcr.components }, (_, i) => pcName(i)).join(', ')],
                ['Number of rows used', String(pcr.nRows)],
                ...(pcr.nSkipped > 0 ? ([['Rows skipped (Y missing)', String(pcr.nSkipped)]] as Row[]) : []),
                ['R squared', fmt.num(pcr.rSquared)],
                ['Adjusted R squared', fmt.num(pcr.adjustedRSquared)],
              ]}
            />
          </Card>
          <Card>
            <div style={{ overflowX: 'auto' }}>
              <table className="sc-stat-table" data-testid="prism-pca-pcr-coefficients">
                <thead>
                  <tr>
                    <th>Parameter estimates (original variables)</th>
                    <th className="num">Estimate</th>
                    <th className="num">SE</th>
                    <th className="num">95% CI</th>
                    <th className="num">|t|</th>
                    <th className="num">P value</th>
                  </tr>
                </thead>
                <tbody>
                  {pcr.coefficients.map((c) => (
                    <tr key={c.name}>
                      <td>{c.name}</td>
                      <td className="num">{fmt.num(c.estimate)}</td>
                      <td className="num">{fmt.num(c.se)}</td>
                      <td className="num">{rangeText(c.ciLower, c.ciUpper, fmt)}</td>
                      <td className="num">{fmt.num(Math.abs(c.t))}</td>
                      <td className="num">{fmt.p(c.pValue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card>
            <table className="sc-stat-table" data-testid="prism-pca-pcr-pcs">
              <thead>
                <tr>
                  <th>Parameter estimates (PCs)</th>
                  <th className="num">Estimate</th>
                  <th className="num">SE</th>
                  <th className="num">|t|</th>
                  <th className="num">P value</th>
                </tr>
              </thead>
              <tbody>
                {pcr.pcCoefficients.map((c) => (
                  <tr key={c.name}>
                    <td>{c.name}</td>
                    <td className="num">{fmt.num(c.estimate)}</td>
                    <td className="num">{fmt.num(c.se)}</td>
                    <td className="num">{fmt.num(Math.abs(c.t))}</td>
                    <td className="num">{fmt.p(c.pValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <Card>
            <table className="sc-stat-table" data-testid="prism-pca-pcr-anova">
              <thead>
                <tr>
                  <th>ANOVA</th>
                  <th className="num">SS</th>
                  <th className="num">DF</th>
                  <th className="num">MS</th>
                  <th className="num">F (DFn, DFd)</th>
                  <th className="num">P value</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Regression</td>
                  <td className="num">{fmt.num(pcr.ssRegression)}</td>
                  <td className="num">{pcr.dfRegression}</td>
                  <td className="num">{fmt.num(pcr.ssRegression / pcr.dfRegression)}</td>
                  <td className="num">
                    F ({pcr.dfRegression}, {pcr.dfResidual}) = {fmt.num(pcr.fStatistic)}
                  </td>
                  <td className="num">{fmt.p(pcr.pValue)}</td>
                </tr>
                <tr>
                  <td>Residual</td>
                  <td className="num">{fmt.num(pcr.ssResidual)}</td>
                  <td className="num">{pcr.dfResidual}</td>
                  <td className="num">{fmt.num(pcr.ssResidual / pcr.dfResidual)}</td>
                  <td className="num" />
                  <td className="num" />
                </tr>
                <tr>
                  <td>Total</td>
                  <td className="num">{fmt.num(pcr.ssRegression + pcr.ssResidual)}</td>
                  <td className="num">{pcr.dfRegression + pcr.dfResidual}</td>
                  <td className="num" />
                  <td className="num" />
                  <td className="num" />
                </tr>
              </tbody>
            </table>
          </Card>
        </>
      )}

      {g?.scree && <ScreePlot r={r} />}
      {g?.variance && <VariancePlot r={r} />}
      {(g?.scores || g?.loadings || g?.biplot) && k < 2 && (
        <Card title="Graphs of PC1 vs. PC2">
          <KeyValues rows={[['Not drawn', 'Only one PC was selected; the scores, loadings and biplot graphs need two.']]} />
        </Card>
      )}
      {g?.scores && k >= 2 && <ScoresPlot r={r} fmt={fmt} />}
      {g?.loadings && k >= 2 && <LoadingsPlot r={r} fmt={fmt} />}
      {g?.biplot && k >= 2 && <ScoresPlot r={r} fmt={fmt} biplot />}

      <SheetWarnings warnings={r.warnings} testId="prism-pca-warnings" />
    </div>
  );
}
