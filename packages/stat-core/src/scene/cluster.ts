/**
 * Hierarchical clustering for heatmaps: average linkage (UPGMA) on Euclidean or correlation
 * (1 − Pearson r) distances, computed with the nearest-neighbour chain algorithm (O(n²) time).
 * Missing values are skipped pairwise. Deterministic: ties go to the lower index, and in the
 * leaf order the branch holding the lower original index comes first.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { PT_TO_MM, getOrCreateLayer, type PathCommand, type SceneDocument } from './types.js';
import { correlationFromSums } from '../stats/scale-free.js';

export type ClusterDistance = 'euclidean' | 'correlation';

export interface ClusterMerge {
  /** Tree nodes joined: 0 … n−1 are the leaves, n + k is the cluster made by merge k. */
  a: number;
  b: number;
  /** Distance at which they join. */
  height: number;
  /** Leaves in the new cluster. */
  size: number;
}

export interface ClusterTree {
  /** Number of leaves. */
  n: number;
  /** n − 1 merges, in the order they were made; the last is the root. */
  merges: ClusterMerge[];
  /** Leaves from left / top to right / bottom. */
  order: number[];
}

/** Most items clustered; larger matrices are drawn unclustered. */
export const MAX_CLUSTER_ITEMS = 2000;

/** Distance between two vectors, missing values skipped pairwise (NaN when nothing is shared). */
export function vectorDistance(a: readonly number[], b: readonly number[], kind: ClusterDistance): number {
  const len = Math.max(a.length, b.length);
  if (kind === 'euclidean') {
    let sum = 0;
    let m = 0;
    for (let j = 0; j < len; j++) {
      const x = a[j];
      const y = b[j];
      if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
      sum += (x - y) * (x - y);
      m++;
    }
    // As R's dist(): scaled up to the full length when values are missing.
    return m > 0 ? Math.sqrt((sum * len) / m) : NaN;
  }
  let m = 0;
  let sx = 0;
  let sy = 0;
  for (let j = 0; j < len; j++) {
    const x = a[j];
    const y = b[j];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    sx += x;
    sy += y;
    m++;
  }
  if (m < 2) return NaN;
  const mx = sx / m;
  const my = sy / m;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let j = 0; j < len; j++) {
    const x = a[j];
    const y = b[j];
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) * (x - mx);
    syy += (y - my) * (y - my);
  }
  if (!(sxx > 0) || !(syy > 0)) return NaN;
  const r = Math.max(-1, Math.min(1, correlationFromSums(sxy, sxx, syy)));
  return 1 - r;
}

/** Average-linkage clustering of the vectors (rows of `vectors`). */
export function clusterVectors(vectors: readonly (readonly number[])[], kind: ClusterDistance = 'euclidean'): ClusterTree {
  const n = vectors.length;
  if (n === 0) return { n: 0, merges: [], order: [] };
  if (n === 1) return { n: 1, merges: [], order: [0] };
  const D = new Float64Array(n * n);
  let maxFinite = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = vectorDistance(vectors[i]!, vectors[j]!, kind);
      D[i * n + j] = d;
      D[j * n + i] = d;
      if (Number.isFinite(d) && d > maxFinite) maxFinite = d;
    }
  }
  // Pairs with nothing in common sit as far apart as the farthest known pair.
  const fill = maxFinite > 0 ? maxFinite : 1;
  for (let k = 0; k < D.length; k++) if (!Number.isFinite(D[k]!)) D[k] = fill;
  for (let i = 0; i < n; i++) D[i * n + i] = 0;
  return averageLinkage(D, n);
}

/** UPGMA on a full n × n distance matrix (modified in place), by nearest-neighbour chains. */
export function averageLinkage(D: Float64Array, n: number): ClusterTree {
  const active = new Uint8Array(n).fill(1);
  const size = new Float64Array(n).fill(1);
  const node = Array.from({ length: n }, (_, i) => i);
  const merges: ClusterMerge[] = [];
  const chain: number[] = [];
  let remaining = n;
  while (remaining > 1) {
    if (chain.length === 0) {
      let first = 0;
      while (!active[first]) first++;
      chain.push(first);
    }
    const a = chain[chain.length - 1]!;
    const prev = chain.length >= 2 ? chain[chain.length - 2]! : -1;
    let best = -1;
    let bestD = Infinity;
    for (let k = 0; k < n; k++) {
      if (k === a || !active[k]) continue;
      const d = D[a * n + k]!;
      if (d < bestD || (d === bestD && k === prev)) {
        bestD = d;
        best = k;
      }
    }
    if (prev >= 0 && (best === prev || D[a * n + prev]! <= bestD)) {
      // Reciprocal nearest neighbours: join them in the lower slot.
      chain.pop();
      chain.pop();
      const lo = Math.min(a, prev);
      const hi = Math.max(a, prev);
      const sa = size[lo]!;
      const sb = size[hi]!;
      merges.push({ a: node[lo]!, b: node[hi]!, height: D[lo * n + hi]!, size: sa + sb });
      for (let k = 0; k < n; k++) {
        if (!active[k] || k === lo || k === hi) continue;
        const d = (sa * D[lo * n + k]! + sb * D[hi * n + k]!) / (sa + sb);
        D[lo * n + k] = d;
        D[k * n + lo] = d;
      }
      active[hi] = 0;
      size[lo] = sa + sb;
      node[lo] = n + merges.length - 1;
      remaining--;
    } else {
      chain.push(best);
    }
  }
  return { n, merges, order: leafOrder(n, merges) };
}

/** Leaves left to right; at each join the branch holding the lower original index comes first. */
function leafOrder(n: number, merges: readonly ClusterMerge[]): number[] {
  if (merges.length === 0) return Array.from({ length: n }, (_, i) => i);
  const minLeaf = new Int32Array(n + merges.length);
  for (let i = 0; i < n; i++) minLeaf[i] = i;
  merges.forEach((m, k) => {
    minLeaf[n + k] = Math.min(minLeaf[m.a]!, minLeaf[m.b]!);
  });
  const out: number[] = [];
  const stack = [n + merges.length - 1];
  while (stack.length) {
    const id = stack.pop()!;
    if (id < n) {
      out.push(id);
      continue;
    }
    const m = merges[id - n]!;
    const [first, second] = minLeaf[m.a]! <= minLeaf[m.b]! ? [m.a, m.b] : [m.b, m.a];
    stack.push(second, first);
  }
  return out;
}

/**
 * Where each tree node sits for drawing: leaves at their position in `order` (0 … n−1), a
 * cluster midway between its two branches, at its join height.
 */
export function dendrogramLayout(tree: ClusterTree): { pos: number[]; height: number[] } {
  const total = tree.n + tree.merges.length;
  const pos = new Array<number>(total).fill(0);
  const height = new Array<number>(total).fill(0);
  tree.order.forEach((leaf, i) => {
    pos[leaf] = i;
  });
  tree.merges.forEach((m, k) => {
    pos[tree.n + k] = (pos[m.a]! + pos[m.b]!) / 2;
    height[tree.n + k] = m.height;
  });
  return { pos, height };
}

/**
 * Draw a dendrogram (0.5 pt lines) as one path. `left`: leaves down the y axis (one per `step`
 * from `start`), the tree growing left from `leaf` to `root` (x, mm). `top`: leaves along x, the
 * tree growing up from `leaf` to `root` (y, mm). Branch lengths are in proportion to join heights.
 */
export function renderDendrogram(
  doc: SceneDocument,
  tree: ClusterTree,
  o: { orientation: 'left' | 'top'; start: number; step: number; leaf: number; root: number; stroke: string; widthPt?: number; role?: string },
): void {
  if (tree.merges.length === 0) return;
  const { pos, height } = dendrogramLayout(tree);
  const maxH = tree.merges.reduce((mx, m) => Math.max(mx, m.height), -Infinity) || 1;
  const along = (p: number) => o.start + (p + 0.5) * o.step;
  const across = (h: number) => o.leaf + (h / maxH) * (o.root - o.leaf);
  const pt = (p: number, h: number) => (o.orientation === 'left' ? { x: across(h), y: along(p) } : { x: along(p), y: across(h) });
  const cmds: PathCommand[] = [];
  tree.merges.forEach((m, k) => {
    const id = tree.n + k;
    const a1 = pt(pos[m.a]!, height[m.a]!);
    const a2 = pt(pos[m.a]!, height[id]!);
    const b2 = pt(pos[m.b]!, height[id]!);
    const b1 = pt(pos[m.b]!, height[m.b]!);
    cmds.push({ op: 'M', x: a1.x, y: a1.y }, { op: 'L', x: a2.x, y: a2.y }, { op: 'L', x: b2.x, y: b2.y }, { op: 'L', x: b1.x, y: b1.y });
  });
  getOrCreateLayer(doc, 'axes').nodes.push({
    kind: 'path',
    commands: cmds,
    fill: 'none',
    stroke: o.stroke,
    strokeWidth: (o.widthPt ?? 0.5) * PT_TO_MM,
    strokeLinejoin: 'miter',
    strokeLinecap: 'butt',
    dataAttr: { role: o.role ?? 'dendrogram', axis: o.orientation === 'left' ? 'rows' : 'columns', merges: String(tree.merges.length) },
  });
}
