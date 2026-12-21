/**
 * Digital filters for continuous recordings.
 *
 * - Bessel (any order; 4- and 8-pole are the electrophysiology standards) and Butterworth
 *   low-pass, Butterworth high-pass: analog prototypes → bilinear transform with frequency
 *   pre-warping, realised as cascaded second-order sections (Float64, transposed direct form II).
 * - Notch (RBJ biquad) at the mains frequency and its harmonics.
 * - Gaussian (Colquhoun & Sigworth), boxcar (moving average) and Savitzky–Golay smoothing:
 *   symmetric FIR kernels, inherently zero-phase.
 * - Zero-phase forward–backward filtering with odd-reflection padding and steady-state
 *   initial conditions. For forward–backward IIR filtering the prototype is re-normalised so
 *   that the COMBINED response is −3 dB at the requested cutoff (each pass is −1.5 dB there).
 *
 * Bessel prototype poles are computed (Bessel polynomial roots, then normalised to the −3 dB
 * point), not tabulated.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

export interface Complex {
  re: number;
  im: number;
}

/** One second-order section `[b0, b1, b2, a1, a2]` (a0 = 1). */
export type Biquad = [number, number, number, number, number];
export type Sos = Biquad[];

// ---------------------------------------------------------------------------
// Complex helpers
// ---------------------------------------------------------------------------

const cAdd = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
const cSub = (a: Complex, b: Complex): Complex => ({ re: a.re - b.re, im: a.im - b.im });
const cMul = (a: Complex, b: Complex): Complex => ({
  re: a.re * b.re - a.im * b.im,
  im: a.re * b.im + a.im * b.re,
});
const cDiv = (a: Complex, b: Complex): Complex => {
  const d = b.re * b.re + b.im * b.im;
  return { re: (a.re * b.re + a.im * b.im) / d, im: (a.im * b.re - a.re * b.im) / d };
};
const cAbs2 = (a: Complex): number => a.re * a.re + a.im * a.im;
const cScale = (a: Complex, k: number): Complex => ({ re: a.re * k, im: a.im * k });

// ---------------------------------------------------------------------------
// Analog prototypes (all-pole, unit DC gain)
// ---------------------------------------------------------------------------

function factorial(n: number): number {
  let f = 1;
  for (let i = 2; i <= n; i++) f *= i;
  return f;
}

/** Roots of Σ c[k] s^k (real coefficients, c[N] ≠ 0) by Durand–Kerner iteration. */
function polynomialRoots(coeffs: readonly number[]): Complex[] {
  const n = coeffs.length - 1;
  const lead = coeffs[n]!;
  const c = coeffs.map((v) => v / lead);
  const radius = Math.pow(Math.abs(c[0]!) || 1, 1 / n);
  let roots: Complex[] = [];
  for (let k = 0; k < n; k++) {
    const ang = (2 * Math.PI * k) / n + 0.4;
    roots.push({ re: radius * Math.cos(ang), im: radius * Math.sin(ang) });
  }
  const evalPoly = (z: Complex): Complex => {
    let acc: Complex = { re: 1, im: 0 };
    for (let k = n - 1; k >= 0; k--) acc = cAdd(cMul(acc, z), { re: c[k]!, im: 0 });
    return acc;
  };
  for (let iter = 0; iter < 2000; iter++) {
    let maxStep = 0;
    const next: Complex[] = [];
    for (let i = 0; i < n; i++) {
      let denom: Complex = { re: 1, im: 0 };
      for (let j = 0; j < n; j++) if (j !== i) denom = cMul(denom, cSub(roots[i]!, roots[j]!));
      const step = cDiv(evalPoly(roots[i]!), denom);
      maxStep = Math.max(maxStep, Math.sqrt(cAbs2(step)));
      next.push(cSub(roots[i]!, step));
    }
    roots = next;
    if (maxStep < 1e-14 * radius) break;
  }
  // Clean tiny imaginary parts of real roots.
  return roots.map((r) => (Math.abs(r.im) < 1e-10 * Math.max(1, Math.abs(r.re)) ? { re: r.re, im: 0 } : r));
}

/** Squared magnitude of an all-pole unit-DC-gain analog filter at s = jω. */
function allPoleMag2(poles: readonly Complex[], w: number): number {
  let num = 1;
  let den = 1;
  for (const p of poles) {
    num *= cAbs2(p);
    den *= cAbs2({ re: -p.re, im: w - p.im });
  }
  return num / den;
}

/** Scale prototype poles so that |H(j·1)|² equals `targetMag2`. */
function normalisePoles(poles: readonly Complex[], targetMag2: number): Complex[] {
  let lo = 0;
  let hi = 1;
  while (allPoleMag2(poles, hi) > targetMag2) hi *= 2;
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi);
    if (allPoleMag2(poles, mid) > targetMag2) lo = mid;
    else hi = mid;
  }
  const w = 0.5 * (lo + hi);
  return poles.map((p) => cScale(p, 1 / w));
}

const rawPoleCache = new Map<string, Complex[]>();

/** Bessel prototype poles (roots of the reverse Bessel polynomial θ_N), unnormalised. */
function besselRawPoles(order: number): Complex[] {
  const key = `bessel:${order}`;
  const hit = rawPoleCache.get(key);
  if (hit) return hit;
  const coeffs: number[] = [];
  for (let k = 0; k <= order; k++) {
    coeffs.push(factorial(2 * order - k) / (Math.pow(2, order - k) * factorial(k) * factorial(order - k)));
  }
  const roots = polynomialRoots(coeffs);
  rawPoleCache.set(key, roots);
  return roots;
}

function butterworthRawPoles(order: number): Complex[] {
  const poles: Complex[] = [];
  for (let k = 1; k <= order; k++) {
    const theta = (Math.PI * (2 * k + order - 1)) / (2 * order);
    poles.push({ re: Math.cos(theta), im: Math.sin(theta) });
  }
  return poles;
}

/**
 * Analog prototype poles normalised so the magnitude at ω = 1 is −3 dB (single pass) or
 * −1.5 dB (each pass of a forward–backward pair, giving −3 dB combined).
 */
export function prototypePoles(
  family: 'bessel' | 'butterworth',
  order: number,
  forwardBackward = false,
): Complex[] {
  if (!Number.isInteger(order) || order < 1 || order > 12) {
    throw new Error(`Filter order must be an integer from 1 to 12 (got ${order})`);
  }
  const raw = family === 'bessel' ? besselRawPoles(order) : butterworthRawPoles(order);
  const target = forwardBackward ? Math.SQRT1_2 : 0.5;
  return normalisePoles(raw, target);
}

// ---------------------------------------------------------------------------
// Bilinear transform → second-order sections
// ---------------------------------------------------------------------------

function prewarp(cutoffHz: number, fs: number): number {
  if (!(cutoffHz > 0)) throw new Error('Filter cutoff must be positive');
  if (cutoffHz >= fs / 2) {
    throw new Error(
      `Filter cutoff ${cutoffHz} Hz must be below the Nyquist frequency (${fs / 2} Hz)`,
    );
  }
  return 2 * fs * Math.tan((Math.PI * cutoffHz) / fs);
}

function bilinear(s: Complex, fs: number): Complex {
  const k = 2 * fs;
  return cDiv({ re: k + s.re, im: s.im }, { re: k - s.re, im: -s.im });
}

/** Group digital poles into conjugate pairs and real singletons. */
function pairPoles(zPoles: readonly Complex[]): Array<[Complex] | [Complex, Complex]> {
  const used = new Array<boolean>(zPoles.length).fill(false);
  const groups: Array<[Complex] | [Complex, Complex]> = [];
  const complexFirst = zPoles
    .map((p, i) => ({ p, i }))
    .sort((a, b) => Math.abs(b.p.im) - Math.abs(a.p.im));
  for (const { p, i } of complexFirst) {
    if (used[i]) continue;
    used[i] = true;
    if (Math.abs(p.im) > 1e-12) {
      let best = -1;
      let bestD = Infinity;
      for (let j = 0; j < zPoles.length; j++) {
        if (used[j]) continue;
        const q = zPoles[j]!;
        const d = Math.abs(q.re - p.re) + Math.abs(q.im + p.im);
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      if (best >= 0) {
        used[best] = true;
        groups.push([p, zPoles[best]!]);
        continue;
      }
    }
    groups.push([p]);
  }
  // Real singletons are paired into one biquad where possible (fewer sections).
  const singles = groups.filter((g) => g.length === 1) as Array<[Complex]>;
  const pairs = groups.filter((g) => g.length === 2);
  const out: Array<[Complex] | [Complex, Complex]> = [...pairs];
  for (let i = 0; i < singles.length; i += 2) {
    if (i + 1 < singles.length) out.push([singles[i]![0], singles[i + 1]![0]]);
    else out.push(singles[i]!);
  }
  return out;
}

function sectionsFromPoles(
  zPoles: readonly Complex[],
  kind: 'lowpass' | 'highpass',
): Sos {
  const sos: Sos = [];
  for (const group of pairPoles(zPoles)) {
    if (group.length === 2) {
      const [p, q] = group;
      // (1 − p z⁻¹)(1 − q z⁻¹) with p, q conjugate or both real.
      const a1 = -(p.re + q.re);
      const a2 = p.re * q.re - p.im * q.im;
      if (kind === 'lowpass') {
        const k = (1 + a1 + a2) / 4;
        sos.push([k, 2 * k, k, a1, a2]);
      } else {
        const k = (1 - a1 + a2) / 4;
        sos.push([k, -2 * k, k, a1, a2]);
      }
    } else {
      const p = group[0].re;
      if (kind === 'lowpass') {
        const k = (1 - p) / 2;
        sos.push([k, k, 0, -p, 0]);
      } else {
        const k = (1 + p) / 2;
        sos.push([k, -k, 0, -p, 0]);
      }
    }
  }
  return sos;
}

/** Bessel or Butterworth low-pass as second-order sections. */
export function designLowpassSos(
  family: 'bessel' | 'butterworth',
  order: number,
  cutoffHz: number,
  fs: number,
  forwardBackward = false,
): Sos {
  const wa = prewarp(cutoffHz, fs);
  const proto = prototypePoles(family, order, forwardBackward);
  const zPoles = proto.map((p) => bilinear(cScale(p, wa), fs));
  return sectionsFromPoles(zPoles, 'lowpass');
}

/** Butterworth (or Bessel) high-pass as second-order sections. */
export function designHighpassSos(
  family: 'bessel' | 'butterworth',
  order: number,
  cutoffHz: number,
  fs: number,
  forwardBackward = false,
): Sos {
  const wa = prewarp(cutoffHz, fs);
  const proto = prototypePoles(family, order, forwardBackward);
  // Low-pass → high-pass: s → wa / s, so analog poles become wa / p.
  const zPoles = proto.map((p) => bilinear(cDiv({ re: wa, im: 0 }, p), fs));
  return sectionsFromPoles(zPoles, 'highpass');
}

/** Notch biquads at f0 and its harmonics below Nyquist (RBJ cookbook, quality factor q). */
export function designNotchSos(f0: number, fs: number, q = 30, harmonics = 0): Sos {
  if (!(f0 > 0)) throw new Error('Notch frequency must be positive');
  const sos: Sos = [];
  for (let h = 1; h <= harmonics + 1; h++) {
    const f = f0 * h;
    if (f >= fs / 2) break;
    const w0 = (2 * Math.PI * f) / fs;
    const alpha = Math.sin(w0) / (2 * q);
    const cosw = Math.cos(w0);
    const a0 = 1 + alpha;
    sos.push([1 / a0, (-2 * cosw) / a0, 1 / a0, (-2 * cosw) / a0, (1 - alpha) / a0]);
  }
  if (sos.length === 0) {
    throw new Error(`Notch frequency ${f0} Hz is above the Nyquist frequency (${fs / 2} Hz)`);
  }
  return sos;
}

/** Complex frequency response of a cascade at `freqHz`. */
export function sosFrequencyResponse(sos: Sos, freqHz: number, fs: number): Complex {
  const w = (2 * Math.PI * freqHz) / fs;
  const z1: Complex = { re: Math.cos(w), im: -Math.sin(w) }; // z⁻¹
  const z2 = cMul(z1, z1);
  let h: Complex = { re: 1, im: 0 };
  for (const [b0, b1, b2, a1, a2] of sos) {
    const num = cAdd(cAdd({ re: b0, im: 0 }, cScale(z1, b1)), cScale(z2, b2));
    const den = cAdd(cAdd({ re: 1, im: 0 }, cScale(z1, a1)), cScale(z2, a2));
    h = cMul(h, cDiv(num, den));
  }
  return h;
}

/** Magnitude response in dB; `forwardBackward` squares it (zero-phase filtering). */
export function sosMagnitudeDb(sos: Sos, freqHz: number, fs: number, forwardBackward = false): number {
  const m2 = cAbs2(sosFrequencyResponse(sos, freqHz, fs));
  return (forwardBackward ? 2 : 1) * 10 * Math.log10(m2);
}

// ---------------------------------------------------------------------------
// Running the filters
// ---------------------------------------------------------------------------

/** Steady-state section states for a unit constant input. */
function sosUnitZi(sos: Sos): Array<[number, number]> {
  const zi: Array<[number, number]> = [];
  let u = 1;
  for (const [b0, b1, b2, a1, a2] of sos) {
    const g = (b0 + b1 + b2) / (1 + a1 + a2);
    const y = Number.isFinite(g) ? g * u : 0;
    zi.push([y - b0 * u, b2 * u - a2 * y]);
    u = y;
  }
  return zi;
}

/** Causal filtering (transposed direct form II). `x0Init` primes the states for a constant input. */
export function sosFilter(x: ArrayLike<number>, sos: Sos, x0Init?: number): Float64Array {
  const n = x.length;
  const y = Float64Array.from(x as ArrayLike<number>);
  const zi = x0Init !== undefined && Number.isFinite(x0Init) ? sosUnitZi(sos) : null;
  for (let s = 0; s < sos.length; s++) {
    const [b0, b1, b2, a1, a2] = sos[s]!;
    let s1 = zi ? zi[s]![0] * x0Init! : 0;
    let s2 = zi ? zi[s]![1] * x0Init! : 0;
    for (let i = 0; i < n; i++) {
      const xi = y[i]!;
      const yi = b0 * xi + s1;
      s1 = b1 * xi - a1 * yi + s2;
      s2 = b2 * xi - a2 * yi;
      y[i] = yi;
    }
  }
  return y;
}

/**
 * Odd (point-symmetric) extension of `pad` samples on each side.
 *
 * The pivot is the median of the first (last) stretch of samples, not the single end sample:
 * mirroring a noisy recording about one sample pins the filtered trace to that sample's noise,
 * which draws a spurious tick at the start or end of every filtered sweep.
 */
function oddExtend(x: ArrayLike<number>, pad: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n + 2 * pad);
  const k = Math.max(1, Math.min(n, Math.max(9, pad)));
  const median = (from: number, step: 1 | -1): number => {
    const v: number[] = [];
    for (let i = 0; i < k; i++) {
      const s = x[from + step * i]!;
      if (Number.isFinite(s)) v.push(s);
    }
    if (v.length === 0) return x[from]!;
    v.sort((a, b) => a - b);
    const m = v.length >> 1;
    return v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
  };
  const x0 = median(0, 1);
  const xn = median(n - 1, -1);
  for (let i = 0; i < pad; i++) out[i] = 2 * x0 - x[pad - i]!;
  for (let i = 0; i < n; i++) out[pad + i] = x[i]!;
  for (let i = 0; i < pad; i++) out[pad + n + i] = 2 * xn - x[n - 2 - i]!;
  return out;
}

/** Slowest decay time constant (samples) of a cascade: −1 / ln(max pole radius). */
export function sosSlowestTimeConstant(sos: Sos): number {
  let rMax = 0;
  for (const [, , , a1, a2] of sos) {
    const disc = a1 * a1 - 4 * a2;
    let r: number;
    if (disc < 0) r = Math.sqrt(Math.max(0, a2));
    else {
      const s = Math.sqrt(disc);
      r = Math.max(Math.abs((-a1 + s) / 2), Math.abs((-a1 - s) / 2));
    }
    rMax = Math.max(rMax, r);
  }
  if (rMax <= 0) return 0;
  if (rMax >= 1) return Infinity;
  return -1 / Math.log(rMax);
}

/**
 * Zero-phase forward–backward filtering (no lag; magnitude response squared).
 * The record is extended by odd reflection over about five time constants of the slowest
 * pole (at least 3 × (2·sections + 1) samples) so edge transients die out before the data.
 */
export function sosFiltFilt(x: ArrayLike<number>, sos: Sos, padLength?: number): Float64Array {
  const n = x.length;
  if (n === 0) return new Float64Array(0);
  if (n < 3) return Float64Array.from(x as ArrayLike<number>);
  const tau = sosSlowestTimeConstant(sos);
  const auto = Math.max(3 * (2 * sos.length + 1), Number.isFinite(tau) ? Math.ceil(5 * tau) : n);
  const pad = Math.max(0, Math.min(n - 1, padLength ?? auto));
  const ext = oddExtend(x, pad);
  const fwd = sosFilter(ext, sos, ext[0]);
  fwd.reverse();
  const bwd = sosFilter(fwd, sos, fwd[0]);
  bwd.reverse();
  return bwd.slice(pad, pad + n);
}

// ---------------------------------------------------------------------------
// FIR smoothing (inherently zero-phase)
// ---------------------------------------------------------------------------

/** In-place iterative radix-2 complex FFT. `inverse` scales by 1/n. */
export function fftInPlace(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      let t = re[i]!;
      re[i] = re[j]!;
      re[j] = t;
      t = im[i]!;
      im[i] = im[j]!;
      im[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < half; k++) {
        const ar = re[i + k + half]!;
        const ai = im[i + k + half]!;
        const tr = ar * cr - ai * ci;
        const ti = ar * ci + ai * cr;
        re[i + k + half] = re[i + k]! - tr;
        im[i + k + half] = im[i + k]! - ti;
        re[i + k] = re[i + k]! + tr;
        im[i + k] = im[i + k]! + ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] = re[i]! / n;
      im[i] = im[i]! / n;
    }
  }
}

/** Even (mirror) extension of `pad` samples on each side. */
function evenExtend(x: ArrayLike<number>, pad: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n + 2 * pad);
  const at = (i: number): number => {
    // reflect without repeating the edge sample
    let k = i;
    const period = 2 * (n - 1);
    if (n === 1) return x[0]!;
    k = ((k % period) + period) % period;
    if (k >= n) k = period - k;
    return x[k]!;
  };
  for (let i = 0; i < out.length; i++) out[i] = at(i - pad);
  return out;
}

/** Centred convolution with a symmetric odd-length kernel (mirror edges). */
export function convolveSymmetric(x: ArrayLike<number>, kernel: ArrayLike<number>): Float64Array {
  const n = x.length;
  const m = kernel.length;
  const half = (m - 1) >> 1;
  if (n === 0) return new Float64Array(0);
  const ext = evenExtend(x, half);
  const out = new Float64Array(n);
  if (m <= 129) {
    for (let i = 0; i < n; i++) {
      let acc = 0;
      for (let k = 0; k < m; k++) acc += kernel[k]! * ext[i + k]!;
      out[i] = acc;
    }
    return out;
  }
  // FFT convolution for long kernels.
  let size = 1;
  while (size < ext.length + m) size <<= 1;
  const xr = new Float64Array(size);
  const xi = new Float64Array(size);
  const kr = new Float64Array(size);
  const ki = new Float64Array(size);
  xr.set(ext);
  for (let k = 0; k < m; k++) kr[k] = kernel[m - 1 - k]!;
  fftInPlace(xr, xi);
  fftInPlace(kr, ki);
  for (let i = 0; i < size; i++) {
    const r = xr[i]! * kr[i]! - xi[i]! * ki[i]!;
    const im = xr[i]! * ki[i]! + xi[i]! * kr[i]!;
    xr[i] = r;
    xi[i] = im;
  }
  fftInPlace(xr, xi, true);
  for (let i = 0; i < n; i++) out[i] = xr[i + m - 1]!;
  return out;
}

/** σ (in samples) of the Gaussian filter with −3 dB cutoff `cutoffHz` (Colquhoun & Sigworth). */
export function gaussianSigmaSamples(cutoffHz: number, fs: number): number {
  return (Math.sqrt(Math.LN2) / (2 * Math.PI)) * (fs / cutoffHz);
}

export function gaussianKernel(sigma: number): Float64Array {
  const half = Math.max(1, Math.ceil(4 * sigma));
  const k = new Float64Array(2 * half + 1);
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + half] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] = k[i]! / sum;
  return k;
}

/** Gaussian low-pass with −3 dB at `cutoffHz`. */
export function gaussianFilter(x: ArrayLike<number>, cutoffHz: number, fs: number): Float64Array {
  if (!(cutoffHz > 0)) throw new Error('Filter cutoff must be positive');
  const sigma = gaussianSigmaSamples(cutoffHz, fs);
  if (sigma < 0.25) return Float64Array.from(x as ArrayLike<number>);
  return convolveSymmetric(x, gaussianKernel(sigma));
}

/** Moving-average length (odd) whose −3 dB point is closest to `cutoffHz`. */
export function boxcarPointsForCutoff(cutoffHz: number, fs: number): number {
  const n = Math.max(1, Math.round((0.443 * fs) / cutoffHz));
  return n % 2 === 0 ? n + 1 : n;
}

/** Centred moving average over `points` samples (odd; even lengths are rounded up). */
export function boxcarFilter(x: ArrayLike<number>, points: number): Float64Array {
  const n = x.length;
  let m = Math.max(1, Math.round(points));
  if (m % 2 === 0) m += 1;
  if (m === 1 || n === 0) return Float64Array.from(x as ArrayLike<number>);
  const half = (m - 1) >> 1;
  const ext = evenExtend(x, half);
  const out = new Float64Array(n);
  let acc = 0;
  for (let k = 0; k < m; k++) acc += ext[k]!;
  out[0] = acc / m;
  for (let i = 1; i < n; i++) {
    acc += ext[i + m - 1]! - ext[i - 1]!;
    out[i] = acc / m;
  }
  return out;
}

/** Solve a small dense linear system (Gaussian elimination with partial pivoting). */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r]![c]!) > Math.abs(m[piv]![c]!)) piv = r;
    [m[c], m[piv]] = [m[piv]!, m[c]!];
    const d = m[c]![c]!;
    if (Math.abs(d) < 1e-300) throw new Error('Singular Savitzky–Golay system');
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / d;
      for (let k = c; k <= n; k++) m[r]![k] = m[r]![k]! - f * m[c]![k]!;
    }
  }
  return m.map((row, i) => row[n]! / row[i]!);
}

/**
 * Savitzky–Golay hat-matrix rows: row j gives the weights that evaluate, at window position j,
 * the least-squares polynomial of `order` fitted to the whole window.
 */
export function savitzkyGolayHat(window: number, order: number): number[][] {
  const m = window;
  const p = Math.min(order, m - 1);
  const half = (m - 1) / 2;
  // Normal matrix AᵀA for A[i][k] = (i − half)^k
  const ata: number[][] = [];
  for (let r = 0; r <= p; r++) {
    const row: number[] = [];
    for (let c = 0; c <= p; c++) {
      let s = 0;
      for (let i = 0; i < m; i++) s += Math.pow(i - half, r + c);
      row.push(s);
    }
    ata.push(row);
  }
  // Solve (AᵀA) W = Aᵀ column by column → W is (p+1) × m.
  const w: number[][] = Array.from({ length: p + 1 }, () => new Array<number>(m).fill(0));
  for (let i = 0; i < m; i++) {
    const rhs: number[] = [];
    for (let k = 0; k <= p; k++) rhs.push(Math.pow(i - half, k));
    const col = solveLinear(ata, rhs);
    for (let k = 0; k <= p; k++) w[k]![i] = col[k]!;
  }
  // Hat = A W
  const hat: number[][] = [];
  for (let j = 0; j < m; j++) {
    const row = new Array<number>(m).fill(0);
    for (let k = 0; k <= p; k++) {
      const a = Math.pow(j - half, k);
      for (let i = 0; i < m; i++) row[i] = row[i]! + a * w[k]![i]!;
    }
    hat.push(row);
  }
  return hat;
}

/** Approximate −3 dB cutoff of a Savitzky–Golay smoother (Schafer 2011). */
export function savitzkyGolayCutoffHz(window: number, order: number, fs: number): number {
  const halfWidth = (window - 1) / 2;
  return ((order + 1) / Math.max(0.5, 3.2 * halfWidth - 4.6)) * (fs / 2);
}

/** Odd window length whose approximate −3 dB point matches `cutoffHz`. */
export function savitzkyGolayWindowForCutoff(cutoffHz: number, order: number, fs: number): number {
  const halfWidth = Math.max(
    Math.ceil((order + 2) / 2),
    Math.round(((order + 1) * (fs / 2)) / cutoffHz / 3.2 + 4.6 / 3.2),
  );
  return 2 * halfWidth + 1;
}

/** Savitzky–Golay smoothing; edges use the polynomial fitted to the first / last window. */
export function savitzkyGolayFilter(x: ArrayLike<number>, window: number, order = 2): Float64Array {
  const n = x.length;
  let m = Math.max(3, Math.round(window));
  if (m % 2 === 0) m += 1;
  if (n < m) return Float64Array.from(x as ArrayLike<number>);
  const hat = savitzkyGolayHat(m, order);
  const half = (m - 1) >> 1;
  const centre = hat[half]!;
  const out = new Float64Array(n);
  for (let i = half; i < n - half; i++) {
    let acc = 0;
    for (let k = 0; k < m; k++) acc += centre[k]! * x[i - half + k]!;
    out[i] = acc;
  }
  for (let j = 0; j < half; j++) {
    let a = 0;
    let b = 0;
    const rowA = hat[j]!;
    const rowB = hat[m - half + j]!;
    for (let k = 0; k < m; k++) {
      a += rowA[k]! * x[k]!;
      b += rowB[k]! * x[n - m + k]!;
    }
    out[j] = a;
    out[n - half + j] = b;
  }
  return out;
}

// ---------------------------------------------------------------------------
// NaN-safe wrapper
// ---------------------------------------------------------------------------

/**
 * Run `fn` over a signal that may contain NaN gaps: gaps are bridged by linear interpolation
 * for filtering and restored to NaN afterwards.
 */
export function withNanGaps(
  x: ArrayLike<number>,
  fn: (filled: Float64Array) => Float64Array,
): Float64Array {
  const n = x.length;
  let hasNan = false;
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x[i]!)) {
      hasNan = true;
      break;
    }
  }
  if (!hasNan) return fn(Float64Array.from(x as ArrayLike<number>));
  const filled = new Float64Array(n);
  let last = -1;
  for (let i = 0; i < n; i++) {
    const v = x[i]!;
    if (Number.isFinite(v)) {
      if (last < i - 1) {
        const from = last >= 0 ? x[last]! : v;
        for (let k = last + 1; k < i; k++) {
          const f = last >= 0 ? (k - last) / (i - last) : 1;
          filled[k] = from + (v - from) * f;
        }
      }
      filled[i] = v;
      last = i;
    }
  }
  if (last < 0) return Float64Array.from(x as ArrayLike<number>);
  for (let k = last + 1; k < n; k++) filled[k] = x[last]!;
  const y = fn(filled);
  for (let i = 0; i < n; i++) if (!Number.isFinite(x[i]!)) y[i] = NaN;
  return y;
}
