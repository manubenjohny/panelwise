/**
 * Gates on a cytometry graph and the share of events inside each one.
 *
 * Which cells a gate stands for is the person's decision; this only counts. Rectangles,
 * quadrants and intervals are tested in data units (the same in any display scale); a polygon
 * is straight in the displayed scale, so it is tested there, matching what is drawn.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import type { CytometryGate, CytometryPlotOptions, CytometrySet } from '../schema/cytometry-types.js';
import { cytometryChannelValues, cytometryColumns } from './events.js';
import { cytometryAxisTransform } from './scales.js';

export const DEFAULT_QUADRANT_NAMES = ['Q1', 'Q2', 'Q3', 'Q4'] as const;

/** Quadrant names in order upper-left, upper-right, lower-right, lower-left. */
export function quadrantNames(gate: Pick<CytometryGate, 'quadrantNames'>): string[] {
  return DEFAULT_QUADRANT_NAMES.map((d, i) => gate.quadrantNames?.[i]?.trim() || d);
}

/** Whether a gate can be drawn on a graph of this mode (quadrants and polygons need two channels). */
export function cytometryGateApplies(gate: Pick<CytometryGate, 'kind'>, mode: CytometryPlotOptions['mode']): boolean {
  if ((mode ?? 'density') === 'histogram') return gate.kind === 'interval' || gate.kind === 'rectangle';
  return true;
}

export function pointInPolygon(x: number, y: number, poly: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-300) + xi) inside = !inside;
  }
  return inside;
}

export interface CytometryGateStat {
  gateId: string;
  /** The gate's name; for a quadrant, `gate name: quadrant name`. */
  name: string;
  /** Quadrant name (quadrant gates only). */
  region?: string;
  /** Events inside. */
  count: number;
  /** Events on the graph (with a value in each plotted channel). */
  total: number;
  /** 100 × count / total; NaN when the graph has no events. */
  percent: number;
}

/** Events inside each gate of a graph, as counts and percent of the events on the graph. */
export function cytometryGateStats(set: CytometrySet, opts: CytometryPlotOptions | undefined): CytometryGateStat[] {
  const mode = opts?.mode ?? 'density';
  const xs = cytometryChannelValues(set, opts?.x?.channel);
  const ys = mode === 'histogram' ? undefined : cytometryChannelValues(set, opts?.y?.channel);
  const gates = (opts?.gates ?? []).filter((g) => cytometryGateApplies(g, mode));
  if (!xs || gates.length === 0) {
    return gates.flatMap((g) =>
      g.kind === 'quadrant'
        ? quadrantNames(g).map((q) => ({ gateId: g.id, name: `${g.name || 'Quadrants'}: ${q}`, region: q, count: 0, total: 0, percent: Number.NaN }))
        : [{ gateId: g.id, name: g.name, count: 0, total: 0, percent: Number.NaN }],
    );
  }
  const twoD = mode !== 'histogram' && Boolean(ys);
  const trx = cytometryAxisTransform(opts?.x);
  const try_ = cytometryAxisTransform(opts?.y);

  type Tester = { gate: CytometryGate; counts: number[]; test: (x: number, y: number) => number };
  const testers: Tester[] = [];
  for (const g of gates) {
    const pts = g.points;
    if (g.kind === 'rectangle' && pts.length >= 2) {
      const x0 = Math.min(pts[0]![0], pts[1]![0]);
      const x1 = Math.max(pts[0]![0], pts[1]![0]);
      const y0 = Math.min(pts[0]![1], pts[1]![1]);
      const y1 = Math.max(pts[0]![1], pts[1]![1]);
      testers.push({ gate: g, counts: [0], test: twoD ? (x, y) => (x >= x0 && x <= x1 && y >= y0 && y <= y1 ? 0 : -1) : (x) => (x >= x0 && x <= x1 ? 0 : -1) });
    } else if (g.kind === 'interval' && pts.length >= 1) {
      const a = Math.min(pts[0]![0], pts[0]![1]);
      const b = Math.max(pts[0]![0], pts[0]![1]);
      testers.push({ gate: g, counts: [0], test: (x) => (x >= a && x <= b ? 0 : -1) });
    } else if (g.kind === 'polygon' && pts.length >= 3 && twoD) {
      const poly = pts.map(([px, py]) => [trx.fwd(px), try_.fwd(py)] as const);
      testers.push({ gate: g, counts: [0], test: (x, y) => (pointInPolygon(trx.fwd(x), try_.fwd(y), poly) ? 0 : -1) });
    } else if (g.kind === 'quadrant' && pts.length >= 1 && twoD) {
      const [qx, qy] = pts[0]!;
      // upper-left, upper-right, lower-right, lower-left
      testers.push({ gate: g, counts: [0, 0, 0, 0], test: (x, y) => (y >= qy ? (x >= qx ? 1 : 0) : x >= qx ? 2 : 3) });
    } else {
      testers.push({ gate: g, counts: g.kind === 'quadrant' ? [0, 0, 0, 0] : [0], test: () => -1 });
    }
  }

  let total = 0;
  const n = xs.length;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    if (!Number.isFinite(x)) continue;
    let y = 0;
    if (twoD) {
      y = ys![i]!;
      if (!Number.isFinite(y)) continue;
    }
    total++;
    for (const t of testers) {
      const r = t.test(x, y);
      if (r >= 0) t.counts[r]! += 1;
    }
  }
  const pct = (c: number) => (total > 0 ? (100 * c) / total : Number.NaN);
  return testers.flatMap(({ gate, counts }) =>
    gate.kind === 'quadrant'
      ? quadrantNames(gate).map((q, i) => ({
          gateId: gate.id,
          name: `${gate.name || 'Quadrants'}: ${q}`,
          region: q,
          count: counts[i] ?? 0,
          total,
          percent: pct(counts[i] ?? 0),
        }))
      : [{ gateId: gate.id, name: gate.name, count: counts[0] ?? 0, total, percent: pct(counts[0] ?? 0) }],
  );
}

/** "85.2%", "<0.1%" for tiny shares, "–" when nothing is on the graph. */
export function formatGatePercent(p: number): string {
  if (!Number.isFinite(p)) return '–';
  if (p > 0 && p < 0.05) return '<0.1%';
  return `${p.toFixed(1)}%`;
}

export interface CytometryChannelSummary {
  name: string;
  label?: string;
  range?: number;
  /** Events with a value. */
  n: number;
  min: number;
  median: number;
  mean: number;
  max: number;
}

/** Per channel: how many events have a value, and their minimum, median, mean and maximum. */
export function cytometryChannelSummary(set: CytometrySet): CytometryChannelSummary[] {
  const cols = cytometryColumns(set);
  return set.channels.map((ch, c) => {
    const col = cols[c]!;
    const vals: number[] = [];
    let sum = 0;
    for (let i = 0; i < col.length; i++) {
      const v = col[i]!;
      if (Number.isFinite(v)) {
        vals.push(v);
        sum += v;
      }
    }
    vals.sort((a, b) => a - b);
    const n = vals.length;
    const median = n === 0 ? Number.NaN : n % 2 ? vals[(n - 1) / 2]! : (vals[n / 2 - 1]! + vals[n / 2]!) / 2;
    return {
      name: ch.name,
      ...(ch.label ? { label: ch.label } : {}),
      ...(ch.range !== undefined ? { range: ch.range } : {}),
      n,
      min: n ? vals[0]! : Number.NaN,
      median,
      mean: n ? sum / n : Number.NaN,
      max: n ? vals[n - 1]! : Number.NaN,
    };
  });
}
