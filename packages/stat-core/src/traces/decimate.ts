/**
 * Peak-preserving decimation for drawing long traces.
 *
 * `minMaxDecimate` keeps, for every horizontal bin (e.g. one screen pixel or 0.05 mm of
 * print), the minimum and the maximum sample in time order, plus the first and last sample.
 * It never drops a peak: a single-sample spike is always one of its bin's extremes.
 * `lttbDecimate` (largest-triangle-three-buckets) is provided for smooth overviews.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

export interface DecimatedSeries {
  /** Sample indices (fractional never; ascending). */
  index: Int32Array;
  values: Float64Array;
}

/**
 * Min/max decimation of samples [i0, i1] into `bins` equal-width bins.
 * Returns at most 2·bins + 2 points. When the range already has ≤ 2·bins samples it is
 * returned unchanged.
 */
export function minMaxDecimate(
  y: ArrayLike<number>,
  i0: number,
  i1: number,
  bins: number,
): DecimatedSeries {
  const lo = Math.max(0, Math.floor(i0));
  const hi = Math.min(y.length - 1, Math.ceil(i1));
  const count = hi - lo + 1;
  if (count <= 0) return { index: new Int32Array(0), values: new Float64Array(0) };
  const nb = Math.max(1, Math.floor(bins));
  if (count <= 2 * nb + 2) {
    const index = new Int32Array(count);
    const values = new Float64Array(count);
    for (let k = 0; k < count; k++) {
      index[k] = lo + k;
      values[k] = y[lo + k]!;
    }
    return { index, values };
  }
  const idx: number[] = [lo];
  const vals: number[] = [y[lo]!];
  const per = count / nb;
  for (let b = 0; b < nb; b++) {
    const s = lo + Math.floor(b * per);
    const e = Math.min(hi, lo + Math.floor((b + 1) * per) - 1);
    let mn = Infinity;
    let mx = -Infinity;
    let imn = -1;
    let imx = -1;
    let sawNan = false;
    for (let i = s; i <= e; i++) {
      const v = y[i]!;
      if (!Number.isFinite(v)) {
        sawNan = true;
        continue;
      }
      if (v < mn) {
        mn = v;
        imn = i;
      }
      if (v > mx) {
        mx = v;
        imx = i;
      }
    }
    if (imn < 0) {
      idx.push(s);
      vals.push(NaN);
      continue;
    }
    const first = Math.min(imn, imx);
    const second = Math.max(imn, imx);
    if (first > idx[idx.length - 1]!) {
      idx.push(first);
      vals.push(y[first]!);
    }
    if (second !== first) {
      idx.push(second);
      vals.push(y[second]!);
    }
    if (sawNan) {
      // keep the gap visible
      idx.push(Math.min(e, second + 1));
      vals.push(NaN);
    }
  }
  if (idx[idx.length - 1]! < hi) {
    idx.push(hi);
    vals.push(y[hi]!);
  }
  return { index: Int32Array.from(idx), values: Float64Array.from(vals) };
}

/** Largest-triangle-three-buckets downsampling to `threshold` points (indices ascending). */
export function lttbDecimate(y: ArrayLike<number>, threshold: number): DecimatedSeries {
  const n = y.length;
  if (threshold >= n || threshold < 3) {
    const index = new Int32Array(n);
    const values = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      index[i] = i;
      values[i] = y[i]!;
    }
    return { index, values };
  }
  const index = new Int32Array(threshold);
  const values = new Float64Array(threshold);
  const every = (n - 2) / (threshold - 2);
  let a = 0;
  index[0] = 0;
  values[0] = y[0]!;
  for (let i = 0; i < threshold - 2; i++) {
    let avgX = 0;
    let avgY = 0;
    const avgStart = Math.floor((i + 1) * every) + 1;
    const avgEnd = Math.min(n, Math.floor((i + 2) * every) + 1);
    const len = Math.max(1, avgEnd - avgStart);
    for (let k = avgStart; k < avgEnd; k++) {
      avgX += k;
      avgY += Number.isFinite(y[k]!) ? y[k]! : 0;
    }
    avgX /= len;
    avgY /= len;
    const rangeStart = Math.floor(i * every) + 1;
    const rangeEnd = Math.floor((i + 1) * every) + 1;
    const ax = a;
    const ay = y[a]!;
    let maxArea = -1;
    let next = rangeStart;
    for (let k = rangeStart; k < rangeEnd; k++) {
      const v = y[k]!;
      if (!Number.isFinite(v)) continue;
      const area = Math.abs((ax - avgX) * (v - ay) - (ax - k) * (avgY - ay));
      if (area > maxArea) {
        maxArea = area;
        next = k;
      }
    }
    index[i + 1] = next;
    values[i + 1] = y[next]!;
    a = next;
  }
  index[threshold - 1] = n - 1;
  values[threshold - 1] = y[n - 1]!;
  return { index, values };
}

/** Points per mm used for print export: ≥ 4 samples per 0.1 mm (two min/max pairs). */
export const TRACE_EXPORT_BINS_PER_MM = 20;
/** Points per mm used on screen (≈ one min/max pair per device pixel at 2× zoom). */
export const TRACE_SCREEN_BINS_PER_MM = 8;
