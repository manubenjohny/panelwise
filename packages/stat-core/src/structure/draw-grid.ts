/**
 * Fields on a grid for the structure drawing: distances, blurs, and closed loops around what is positive.
 * A field is a typed array of w × h values, row by row. All lengths here are in cells.
 */

/** Height of a cell with nothing in it, and the limit below which a height counts as nothing. */
export const NOTHING = -1e9;
export const NOTHING_BELOW = -1e8;

/** Squared distance from every node to the nearest node where `mask` is set (Felzenszwalb and Huttenlocher). */
export function squaredDistances(mask: Uint8Array, w: number, h: number): Float32Array {
  const FAR = 1e12;
  const n = Math.max(w, h);
  const D = new Float32Array(w * h);
  const height = new Float64Array(n);
  const v = new Int32Array(n);
  const z = new Float64Array(n + 1);
  for (let i = 0; i < w; i++) {
    let d = FAR;
    for (let j = 0; j < h; j++) {
      d = mask[j * w + i] ? 0 : d + 1;
      D[j * w + i] = d;
    }
    d = FAR;
    for (let j = h - 1; j >= 0; j--) {
      d = mask[j * w + i] ? 0 : d + 1;
      if (d < D[j * w + i]) D[j * w + i] = d;
    }
  }
  for (let j = 0; j < h; j++) {
    const o = j * w;
    for (let i = 0; i < w; i++) {
      const c = D[o + i];
      height[i] = c >= 1e11 ? FAR : c * c;
    }
    let k = 0;
    v[0] = 0;
    z[0] = -FAR;
    z[1] = FAR;
    for (let q = 1; q < w; q++) {
      let s: number;
      for (;;) {
        const p = v[k];
        s = (height[q] + q * q - (height[p] + p * p)) / (2 * q - 2 * p);
        if (s <= z[k] && k > 0) k--;
        else break;
      }
      if (s <= z[k]) {
        v[k] = q;
        z[k] = -FAR;
        z[k + 1] = FAR;
      } else {
        k++;
        v[k] = q;
        z[k] = s;
        z[k + 1] = FAR;
      }
    }
    k = 0;
    for (let q = 0; q < w; q++) {
      while (z[k + 1] < q) k++;
      const p = v[k];
      D[o + q] = (q - p) * (q - p) + height[p];
    }
  }
  return D;
}

/** Gaussian blur; zero outside the grid. */
export function blurField(src: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const X = new Float32Array(src.length);
  if (sigma < 0.05) {
    X.set(src);
    return X;
  }
  const Y = new Float32Array(src.length);
  if (sigma < 2.2) {
    const R = Math.ceil(3 * sigma);
    const kernel = new Float32Array(2 * R + 1);
    let sum = 0;
    // the sum takes the values before they are rounded into the kernel
    for (let i = -R; i <= R; i++) {
      const value = Math.exp((-i * i) / (2 * sigma * sigma));
      kernel[i + R] = value;
      sum += value;
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
    for (let j = 0; j < h; j++) {
      const o = j * w;
      for (let i = 0; i < w; i++) {
        let value = 0;
        const a = Math.max(-R, -i);
        const b = Math.min(R, w - 1 - i);
        for (let q = a; q <= b; q++) value += src[o + i + q] * kernel[q + R];
        X[o + i] = value;
      }
    }
    for (let j = 0; j < h; j++) {
      const o = j * w;
      const a = Math.max(-R, -j);
      const b = Math.min(R, h - 1 - j);
      for (let i = 0; i < w; i++) {
        let value = 0;
        for (let q = a; q <= b; q++) value += X[o + q * w + i] * kernel[q + R];
        Y[o + i] = value;
      }
    }
    return Y;
  }
  // wide blurs: the recursive Gaussian of Young and van Vliet (1995), run forward and back
  const q = sigma >= 2.5 ? 0.98711 * sigma - 0.9633 : 3.97156 - 4.14554 * Math.sqrt(1 - 0.26891 * sigma);
  const q2 = q * q;
  const q3 = q2 * q;
  const b0 = 1.57825 + 2.44413 * q + 1.4281 * q2 + 0.422205 * q3;
  const b1 = (2.44413 * q + 2.85619 * q2 + 1.26661 * q3) / b0;
  const b2 = -(1.4281 * q2 + 1.26661 * q3) / b0;
  const b3 = (0.422205 * q3) / b0;
  const B = 1 - (b1 + b2 + b3);
  const extra = Math.ceil(3 * sigma);
  const A = new Float64Array(Math.max(w, h) + extra + 3);
  const run = (n: number): void => {
    const m = n + extra;
    for (let i = n; i < m; i++) A[i] = 0;
    let [t1, t2, t3] = [0, 0, 0];
    for (let i = 0; i < m; i++) {
      const t = B * A[i] + b1 * t1 + b2 * t2 + b3 * t3;
      A[i] = t;
      t3 = t2;
      t2 = t1;
      t1 = t;
    }
    t1 = t2 = t3 = 0;
    for (let i = m - 1; i >= 0; i--) {
      const t = B * A[i] + b1 * t1 + b2 * t2 + b3 * t3;
      A[i] = t;
      t3 = t2;
      t2 = t1;
      t1 = t;
    }
  };
  for (let j = 0; j < h; j++) {
    const o = j * w;
    for (let i = 0; i < w; i++) A[i] = src[o + i];
    run(w);
    for (let i = 0; i < w; i++) X[o + i] = A[i];
  }
  for (let i = 0; i < w; i++) {
    for (let j = 0; j < h; j++) A[j] = X[j * w + i];
    run(h);
    for (let j = 0; j < h; j++) Y[j * w + i] = A[j];
  }
  return Y;
}

/** The heights Z, smoothed where there are atoms nearby; `far` elsewhere. Wide blurs work on a coarser grid. */
export function smoothHeight(Z: Float32Array, w: number, h: number, sigma: number, middle: number, far: number): Float32Array {
  const m = Math.floor(sigma / 4);
  const out = new Float32Array(w * h);
  if (m < 2) {
    const n = w * h;
    const sum = new Float32Array(n);
    const weight = new Float32Array(n);
    for (let k = 0; k < n; k++)
      if (Z[k] > NOTHING_BELOW) {
        sum[k] = Z[k] - middle;
        weight[k] = 1;
      }
    const a = blurField(sum, w, h, sigma);
    const b = blurField(weight, w, h, sigma);
    for (let k = 0; k < n; k++) out[k] = b[k] > 2e-3 ? a[k] / b[k] + middle : far;
    return out;
  }
  const cw = Math.ceil(w / m);
  const ch = Math.ceil(h / m);
  const sum = new Float32Array(cw * ch);
  const weight = new Float32Array(cw * ch);
  for (let j = 0; j < h; j++) {
    const o = ((j / m) | 0) * cw;
    for (let i = 0; i < w; i++) {
      const z = Z[j * w + i];
      if (z > NOTHING_BELOW) {
        const k = o + ((i / m) | 0);
        sum[k] += z - middle;
        weight[k] += 1;
      }
    }
  }
  const coarse = Math.sqrt(Math.max(0.25, sigma * sigma - (m * m - 1) / 12)) / m;
  const a = blurField(sum, cw, ch, coarse);
  const b = blurField(weight, cw, ch, coarse);
  const C = new Float32Array(cw * ch);
  for (let k = 0; k < C.length; k++) C[k] = b[k] > 2e-3 * m * m ? a[k] / b[k] + middle : far;
  const half = (m - 1) / 2;
  for (let j = 0; j < h; j++) {
    const y = Math.max(0, Math.min(ch - 1.001, (j - half) / m));
    const j0 = y | 0;
    const fy = y - j0;
    for (let i = 0; i < w; i++) {
      const x = Math.max(0, Math.min(cw - 1.001, (i - half) / m));
      const i0 = x | 0;
      const fx = x - i0;
      const k = j0 * cw + i0;
      out[j * w + i] = (C[k] * (1 - fx) + C[k + 1] * fx) * (1 - fy) + (C[k + cw] * (1 - fx) + C[k + cw + 1] * fx) * fy;
    }
  }
  return out;
}

/** The level of B (0 to 1) above which `target` cells lie. */
export function levelForArea(B: Float32Array, target: number): number {
  const BINS = 4096;
  const count = new Float64Array(BINS + 1);
  for (let k = 0; k < B.length; k++) if (B[k] > 0.002) count[Math.min(BINS, (B[k] * BINS) | 0)]++;
  let above = 0;
  for (let q = BINS; q >= 0; q--) {
    const next = above + count[q];
    if (next >= target) return (q + 1 - (count[q] ? (target - above) / count[q] : 0)) / BINS;
    above = next;
  }
  return 0.002;
}

/** Fills holes and drops islands smaller than `minCells` in place. The largest island always stays. */
export function dropSpecks(B: Float32Array, w: number, h: number, level: number, minCells: number): void {
  const n = w * h;
  const seen = new Uint8Array(n);
  const list = new Int32Array(n);
  const flood = (start: number, inside: boolean, mark: number): number => {
    let head = 0;
    let tail = 0;
    list[tail++] = start;
    seen[start] = mark;
    while (head < tail) {
      const k = list[head++];
      const i = k % w;
      if (i > 0 && !seen[k - 1] && B[k - 1] > level === inside) {
        seen[k - 1] = mark;
        list[tail++] = k - 1;
      }
      if (i < w - 1 && !seen[k + 1] && B[k + 1] > level === inside) {
        seen[k + 1] = mark;
        list[tail++] = k + 1;
      }
      if (k >= w && !seen[k - w] && B[k - w] > level === inside) {
        seen[k - w] = mark;
        list[tail++] = k - w;
      }
      if (k < n - w && !seen[k + w] && B[k + w] > level === inside) {
        seen[k + w] = mark;
        list[tail++] = k + w;
      }
    }
    return tail;
  };
  // the outside, from the border
  const border = (k: number): void => {
    if (!seen[k] && !(B[k] > level)) flood(k, false, 1);
  };
  for (let i = 0; i < w; i++) {
    border(i);
    border(n - w + i);
  }
  for (let j = 0; j < h; j++) {
    border(j * w);
    border(j * w + w - 1);
  }
  // what is left below the level is a hole
  for (let k = 0; k < n; k++) {
    if (seen[k] || B[k] > level) continue;
    const c = flood(k, false, 2);
    if (c < minCells)
      for (let q = 0; q < c; q++) {
        B[list[q]] = level + 0.25;
        seen[list[q]] = 0;
      }
  }
  const small: { start: number; cells: Int32Array }[] = [];
  let largest = -1;
  let size = 0;
  for (let k = 0; k < n; k++) {
    if (seen[k] || !(B[k] > level)) continue;
    const c = flood(k, true, 3);
    if (c > size) {
      size = c;
      largest = k;
    }
    if (c < minCells) small.push({ start: k, cells: list.slice(0, c) });
  }
  for (const { start, cells } of small) if (start !== largest) for (const q of cells) B[q] = level - 0.25;
}

export interface FieldLoop {
  xs: number[];
  ys: number[];
  /** For each point, the node just outside the loop there. */
  outside: number[];
}

const EMPTY = 255;
/**
 * Closed loops where F crosses zero; F > 0 is inside. The border of the grid has to be outside.
 * Marching squares. Edges of a cell: 0 top, 1 right, 2 bottom, 3 left. A segment is one edge | another << 2.
 */
export function traceLoops(F: Float32Array, w: number, h: number): FieldLoop[] {
  const cw = w - 1;
  const cells = cw * (h - 1);
  const segment = new Uint8Array(2 * cells).fill(EMPTY);
  for (let j = 0; j < h - 1; j++)
    for (let i = 0; i < cw; i++) {
      const k = j * w + i;
      const c = (F[k] > 0 ? 8 : 0) | (F[k + 1] > 0 ? 4 : 0) | (F[k + w + 1] > 0 ? 2 : 0) | (F[k + w] > 0 ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const s = 2 * (j * cw + i);
      if (c === 1 || c === 14) segment[s] = 11;
      else if (c === 2 || c === 13) segment[s] = 6;
      else if (c === 3 || c === 12) segment[s] = 7;
      else if (c === 4 || c === 11) segment[s] = 4;
      else if (c === 6 || c === 9) segment[s] = 8;
      else if (c === 7 || c === 8) segment[s] = 12;
      else {
        // two corners across from each other: the middle decides whether they are joined
        const joined = F[k] + F[k + 1] + F[k + w + 1] + F[k + w] > 0;
        [segment[s], segment[s + 1]] = (c === 5) === joined ? [12, 6] : [4, 11];
      }
    }
  const used = new Uint8Array(2 * cells);
  const has = (s: number, edge: number): boolean => segment[s] !== EMPTY && ((segment[s] & 3) === edge || segment[s] >> 2 === edge);
  const loops: FieldLoop[] = [];
  for (let first = 0; first < 2 * cells; first++) {
    if (segment[first] === EMPTY || used[first]) continue;
    const xs: number[] = [];
    const ys: number[] = [];
    const outside: number[] = [];
    let s = first;
    let cell = first >> 1;
    let edge = segment[first] >> 2;
    for (;;) {
      used[s] = 1;
      let i = cell % cw;
      let j = (cell / cw) | 0;
      const flat = edge === 0 || edge === 2;
      const a = (edge === 2 ? j + 1 : j) * w + (edge === 1 ? i + 1 : i);
      const b = flat ? a + 1 : a + w;
      const t = F[a] / (F[a] - F[b]);
      xs.push((a % w) + (flat ? t : 0));
      ys.push(((a / w) | 0) + (flat ? 0 : t));
      outside.push(F[a] > 0 ? b : a);
      if (edge === 0) j--;
      else if (edge === 1) i++;
      else if (edge === 2) j++;
      else i--;
      const enter = (edge + 2) % 4;
      if (i < 0 || j < 0 || i >= cw || j >= h - 1) break;
      cell = j * cw + i;
      let next = 2 * cell;
      if (!has(next, enter) && !has(++next, enter)) break;
      if (used[next]) break;
      s = next;
      edge = (segment[next] & 3) === enter ? segment[next] >> 2 : segment[next] & 3;
    }
    if (xs.length >= 4) loops.push({ xs, ys, outside });
  }
  return loops;
}
export function loopArea({ xs, ys }: FieldLoop): number {
  let s = 0;
  for (let i = 0, n = xs.length; i < n; i++) {
    const k = (i + 1) % n;
    s += xs[i] * ys[k] - xs[k] * ys[i];
  }
  return Math.abs(s) / 2;
}
/** Number of cells inside. */
export function insideCount(F: Float32Array): number {
  let c = 0;
  for (let k = 0; k < F.length; k++) if (F[k] > 0) c++;
  return c;
}
