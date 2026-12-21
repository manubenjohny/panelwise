import type { ReactNode } from 'react';
import { maxOfAll, minOfAll } from '@sigcurve/stat-core';

/* Small, plain SVG graphs for results sheets (open circles, thin lines, no colour fills), used for
 * the graphs that Prism's t test and nested dialogs add on request. */

const tick = (v: number) =>
  Math.abs(v) >= 1e4 || (Math.abs(v) < 0.01 && v !== 0) ? v.toExponential(1) : Number(v.toPrecision(3)).toString();

function range(values: number[], include: number[] = []): [number, number] {
  const all = [...values, ...include].filter((v) => Number.isFinite(v));
  if (all.length === 0) return [0, 1];
  let lo = minOfAll(all);
  let hi = maxOfAll(all);
  const pad = (hi - lo || Math.abs(lo) || 1) * 0.08;
  lo -= pad;
  hi += pad;
  return [lo, hi];
}

/** Deterministic horizontal spread so that equal values stay visible. */
function jitter(values: number[], width: number): number[] {
  const order = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(values.length).fill(0);
  let k = 0;
  for (let j = 0; j < order.length; j++) {
    k = j > 0 && Math.abs(order[j]![0] - order[j - 1]![0]) < 1e-12 ? k + 1 : 0;
    const step = Math.ceil(k / 2) * (k % 2 === 0 ? 1 : -1);
    out[order[j]![1]] = Math.max(-width, Math.min(width, step * 5));
  }
  return out;
}

function Frame({
  W,
  H,
  m,
  title,
  yLabel,
  ys,
  children,
}: {
  W: number;
  H: number;
  m: { l: number; r: number; t: number; b: number };
  title: string;
  yLabel: string;
  ys: [number, number, (v: number) => number];
  children: ReactNode;
}) {
  const [y0, y1, sy] = ys;
  const inner0 = y0 + (y1 - y0) * 0.08 / 1.16;
  const inner1 = y1 - (y1 - y0) * 0.08 / 1.16;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="sc-prism-plot" role="img" aria-label={title}>
      <text x={W / 2} y={13} textAnchor="middle" fontSize="11" fontStyle="italic" fill="currentColor">
        {title}
      </text>
      <line x1={m.l} y1={m.t} x2={m.l} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      {[inner0, inner1].map((v, i) => (
        <text key={i} x={m.l - 4} y={sy(v) + 3} textAnchor="end" fontSize="9" fill="currentColor">
          {tick(v)}
        </text>
      ))}
      <text x={11} y={(m.t + H - m.b) / 2} textAnchor="middle" fontSize="10" fill="currentColor" transform={`rotate(-90 11 ${(m.t + H - m.b) / 2})`}>
        {yLabel}
      </text>
      {children}
    </svg>
  );
}

export interface PlotEstimate {
  value: number;
  lo: number;
  hi: number;
  /** Reference value of "no difference" (0 for a difference, 1 for a ratio). */
  ref: number;
  label: string;
}

/**
 * Values of each column as a scatter with a horizontal line at the centre (mean or median).
 * `paired` joins the i-th values of the first two columns. `estimate` adds a right-hand panel with
 * the difference (or ratio) and its CI on its own axis, as in an estimation plot.
 */
export function ColumnPlot({
  columns,
  title,
  yLabel,
  refY,
  paired = false,
  estimate,
}: {
  columns: Array<{ label: string; values: number[]; center?: number }>;
  title: string;
  yLabel: string;
  refY?: number;
  paired?: boolean;
  estimate?: PlotEstimate;
}) {
  const colW = 70;
  const m = { l: 46, r: estimate ? 92 : 12, t: 22, b: 34 };
  const W = m.l + m.r + colW * Math.max(1, columns.length);
  const H = 210;
  const [y0, y1] = range(
    columns.flatMap((c) => c.values),
    refY !== undefined ? [refY] : [],
  );
  const sy = (v: number) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const cx = (j: number) => m.l + colW * (j + 0.5);
  const jit = columns.map((c) => (paired ? c.values.map(() => 0) : jitter(c.values, colW / 2 - 8)));

  let est: ReactNode = null;
  if (estimate && [estimate.value, estimate.lo, estimate.hi].every(Number.isFinite)) {
    const [e0, e1] = range([estimate.lo, estimate.hi, estimate.value], [estimate.ref]);
    const se = (v: number) => H - m.b - ((v - e0) / (e1 - e0)) * (H - m.t - m.b);
    const ax = W - m.r + 30;
    est = (
      <g>
        <line x1={ax + 22} y1={m.t} x2={ax + 22} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
        {[estimate.ref, estimate.lo, estimate.hi].map((v, i) => (
          <text key={i} x={ax + 26} y={se(v) + 3} fontSize="9" fill="currentColor">
            {tick(v)}
          </text>
        ))}
        <line x1={ax - 18} y1={se(estimate.ref)} x2={ax + 22} y2={se(estimate.ref)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />
        <line x1={ax} y1={se(estimate.lo)} x2={ax} y2={se(estimate.hi)} stroke="currentColor" strokeWidth="1" />
        <line x1={ax - 5} y1={se(estimate.lo)} x2={ax + 5} y2={se(estimate.lo)} stroke="currentColor" strokeWidth="1" />
        <line x1={ax - 5} y1={se(estimate.hi)} x2={ax + 5} y2={se(estimate.hi)} stroke="currentColor" strokeWidth="1" />
        <circle cx={ax} cy={se(estimate.value)} r={3} fill="currentColor" />
        <text x={ax} y={H - m.b + 13} textAnchor="middle" fontSize="9" fill="currentColor">
          {estimate.label}
        </text>
      </g>
    );
  }

  return (
    <Frame W={W} H={H} m={m} title={title} yLabel={yLabel} ys={[y0, y1, sy]}>
      <line x1={m.l} y1={H - m.b} x2={m.l + colW * columns.length} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      {refY !== undefined && (
        <line x1={m.l} y1={sy(refY)} x2={m.l + colW * columns.length} y2={sy(refY)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />
      )}
      {paired &&
        columns.length >= 2 &&
        columns[0]!.values.map((v, i) => {
          const w = columns[1]!.values[i];
          return w === undefined ? null : (
            <line key={`p${i}`} x1={cx(0)} y1={sy(v)} x2={cx(1)} y2={sy(w)} stroke="currentColor" strokeWidth="0.6" opacity="0.6" />
          );
        })}
      {columns.map((c, j) => (
        <g key={j}>
          {c.values.map((v, i) => (
            <circle key={i} cx={cx(j) + jit[j]![i]!} cy={sy(v)} r={2.6} fill="none" stroke="currentColor" strokeWidth="1" />
          ))}
          {c.center !== undefined && Number.isFinite(c.center) && (
            <line x1={cx(j) - 16} y1={sy(c.center)} x2={cx(j) + 16} y2={sy(c.center)} stroke="currentColor" strokeWidth="1.6" />
          )}
          <text x={cx(j)} y={H - m.b + 13} textAnchor="middle" fontSize="9" fill="currentColor">
            {c.label.length > 14 ? `${c.label.slice(0, 13)}…` : c.label}
          </text>
        </g>
      ))}
      {est}
    </Frame>
  );
}

/** X–Y scatter with an optional reference line (y = 0 or y = x). */
export function XYPlot({
  points,
  title,
  xLabel,
  yLabel,
  refLine = 'none',
}: {
  points: Array<[number, number]>;
  title: string;
  xLabel: string;
  yLabel: string;
  refLine?: 'zero' | 'identity' | 'none';
}) {
  const W = 260;
  const H = 200;
  const m = { l: 46, r: 12, t: 22, b: 34 };
  let [x0, x1] = range(points.map((p) => p[0]));
  let [y0, y1] = range(
    points.map((p) => p[1]),
    refLine === 'zero' ? [0] : [],
  );
  if (refLine === 'identity') {
    x0 = y0 = Math.min(x0, y0);
    x1 = y1 = Math.max(x1, y1);
  }
  const sx = (v: number) => m.l + ((v - x0) / (x1 - x0)) * (W - m.l - m.r);
  const sy = (v: number) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const xi0 = x0 + (x1 - x0) * 0.08 / 1.16;
  const xi1 = x1 - (x1 - x0) * 0.08 / 1.16;
  return (
    <Frame W={W} H={H} m={m} title={title} yLabel={yLabel} ys={[y0, y1, sy]}>
      <line x1={m.l} y1={H - m.b} x2={W - m.r} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      {[xi0, xi1].map((v, i) => (
        <text key={i} x={sx(v)} y={H - m.b + 12} textAnchor="middle" fontSize="9" fill="currentColor">
          {tick(v)}
        </text>
      ))}
      <text x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle" fontSize="10" fill="currentColor">
        {xLabel}
      </text>
      {refLine === 'zero' && <line x1={m.l} y1={sy(0)} x2={W - m.r} y2={sy(0)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />}
      {refLine === 'identity' && <line x1={sx(x0)} y1={sy(x0)} x2={sx(x1)} y2={sy(x1)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />}
      {points.map(([x, y], i) => (
        <circle key={i} cx={sx(x)} cy={sy(y)} r={2.6} fill="none" stroke="currentColor" strokeWidth="1" />
      ))}
    </Frame>
  );
}

/** Means (or estimates) with their CIs, one per group, with an optional reference line. */
export function CiPlot({
  items,
  title,
  yLabel,
  refY,
}: {
  items: Array<{ label: string; value: number; lo: number; hi: number }>;
  title: string;
  yLabel: string;
  refY?: number;
}) {
  const colW = 64;
  const m = { l: 46, r: 12, t: 22, b: 34 };
  const W = m.l + m.r + colW * Math.max(1, items.length);
  const H = 200;
  const [y0, y1] = range(
    items.flatMap((it) => [it.lo, it.hi, it.value]),
    refY !== undefined ? [refY] : [],
  );
  const sy = (v: number) => H - m.b - ((v - y0) / (y1 - y0)) * (H - m.t - m.b);
  const cx = (j: number) => m.l + colW * (j + 0.5);
  return (
    <Frame W={W} H={H} m={m} title={title} yLabel={yLabel} ys={[y0, y1, sy]}>
      <line x1={m.l} y1={H - m.b} x2={W - m.r} y2={H - m.b} stroke="currentColor" strokeWidth="0.8" />
      {refY !== undefined && <line x1={m.l} y1={sy(refY)} x2={W - m.r} y2={sy(refY)} stroke="currentColor" strokeDasharray="3 3" strokeWidth="0.7" />}
      {items.map((it, j) => (
        <g key={j}>
          {Number.isFinite(it.lo) && Number.isFinite(it.hi) && (
            <>
              <line x1={cx(j)} y1={sy(it.lo)} x2={cx(j)} y2={sy(it.hi)} stroke="currentColor" strokeWidth="1" />
              <line x1={cx(j) - 5} y1={sy(it.lo)} x2={cx(j) + 5} y2={sy(it.lo)} stroke="currentColor" strokeWidth="1" />
              <line x1={cx(j) - 5} y1={sy(it.hi)} x2={cx(j) + 5} y2={sy(it.hi)} stroke="currentColor" strokeWidth="1" />
            </>
          )}
          <circle cx={cx(j)} cy={sy(it.value)} r={3} fill="currentColor" />
          <text x={cx(j)} y={H - m.b + 13} textAnchor="middle" fontSize="9" fill="currentColor">
            {it.label.length > 13 ? `${it.label.slice(0, 12)}…` : it.label}
          </text>
        </g>
      ))}
    </Frame>
  );
}
