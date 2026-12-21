/**
 * Electrophysiology, calcium-imaging and fluorescence equations for the nonlinear regression
 * engine, grouped by what X is:
 *
 *  - Voltage dependence (X = membrane potential, mV): Boltzmann activation and steady-state
 *    inactivation (free and normalized plateaus), double Boltzmann activation, linear I–V through a
 *    reversal potential, Boltzmann conductance through a reversal potential, Goldman–Hodgkin–Katz
 *    (GHK) current, GHK current × Boltzmann activation, Woodhull voltage-dependent block.
 *  - Time course (X = time): Hodgkin–Huxley m^N·h step response, recovery from inactivation,
 *    three-phase exponential decay, alpha-function and double-exponential synaptic currents,
 *    calcium transient, photobleaching-corrected decay, FRAP recovery (one and two components).
 *  - Concentration (X = concentration): Hill equation for Ca²⁺ dependence, ratiometric
 *    (Grynkiewicz) and single-wavelength Ca²⁺ indicator calibration, GHK voltage equation for the
 *    permeability ratio of two ions (X = concentration or log10 concentration).
 *
 * Conventions: membrane potential is inside relative to outside, in mV; ion concentrations in
 * the GHK models are in mM (= mol/m³); temperatures in °C. Physical constants are the exact
 * CODATA 2018 values R = 8.314462618 J/(mol·K) and F = 96485.33212 C/mol; RT/F is computed in mV
 * from the temperature parameter (mV = V × 1000).
 *
 * Temperatures, ion concentrations, valences, dye Kd and similar experimental quantities are
 * parameters held constant by default (`isConstantByDefault` + `defaultFixedValue`): the user
 * enters the values for their experiment and may free any of them. Every Jacobian has columns
 * for those parameters too, so a freed constant still gets an analytic derivative.
 *
 * Initial estimates are data driven: the nonlinear parameters are scanned on a grid scaled to the
 * data, and for each grid point the parameters that enter linearly (plateaus, amplitudes,
 * conductances, baselines) are solved exactly by least squares (variable projection).
 *
 * Zero DOM / zero Node-only imports; only type imports from `equations.ts` (no runtime cycle).
 */

import type { EquationCategory, EquationDefinition, ParameterSpec } from './equations.js';

// ---------- Physical constants ----------

/** Molar gas constant R, J/(mol·K) (CODATA 2018, exact). */
export const GAS_CONSTANT = 8.314462618;
/** Faraday constant F, C/mol (CODATA 2018, exact). */
export const FARADAY_CONSTANT = 96485.33212;
const KELVIN_OFFSET = 273.15;
/** Default recording temperature (°C) for gating-charge and GHK calculations. */
export const DEFAULT_RECORDING_TEMPERATURE_C = 22;

/** RT/F in millivolts at a temperature in °C (25.43 mV at 22 °C). */
export function thermalVoltageMv(tempC: number): number {
  return (1000 * GAS_CONSTANT * (tempC + KELVIN_OFFSET)) / FARADAY_CONSTANT;
}

/** Effective gating charge z = RT/(F·k) (elementary charges) from a Boltzmann slope factor k (mV). */
export function gatingChargeFromSlope(kMv: number, tempC: number = DEFAULT_RECORDING_TEMPERATURE_C): number {
  return thermalVoltageMv(tempC) / kMv;
}

// ---------- Keyword lists (searchable in the model picker) ----------

const KW_EPHYS = ['electrophysiology', 'patch clamp', 'voltage clamp'] as const;
const KW_IMAGING = ['calcium imaging', 'fluorescence'] as const;

/**
 * A second listing of an existing catalog model under another category, so it can be found where
 * a user looks for it without duplicating the model. `key` is also accepted by `getEquation()`.
 */
export interface EquationCrossListing {
  readonly key: string;
  readonly equationId: string;
  readonly name: string;
  readonly category: EquationCategory;
  readonly keywords?: readonly string[];
}

export const EQUATION_CROSS_LISTINGS: readonly EquationCrossListing[] = Object.freeze([
  {
    key: 'exp_decay_1',
    equationId: 'one_phase_decay',
    name: 'Exponential decay, one component (current or fluorescence decay)',
    category: 'time_course',
    keywords: [...KW_EPHYS, ...KW_IMAGING, 'deactivation', 'inactivation', 'tail current', 'tau'],
  },
  {
    key: 'exp_decay_2',
    equationId: 'two_phase_decay',
    name: 'Exponential decay, two components (weighted τ)',
    category: 'time_course',
    keywords: [...KW_EPHYS, ...KW_IMAGING, 'biexponential', 'deactivation', 'inactivation', 'weighted tau'],
  },
  {
    key: 'exp_decay_3',
    equationId: 'three_phase_decay',
    name: 'Exponential decay, three components (weighted τ)',
    category: 'time_course',
    keywords: [...KW_EPHYS, ...KW_IMAGING, 'triexponential', 'multi-exponential', 'weighted tau'],
  },
  {
    key: 'hill_log_concentration',
    equationId: 'dose_response_4pl_log_agonist',
    name: 'Hill equation vs log concentration (log EC50, Hill slope)',
    category: 'concentration',
    keywords: ['calcium', 'Ca2+ dependence', 'pCa', 'agonist', 'Hill coefficient', 'cooperativity'],
  },
  {
    key: 'hill_inhibition',
    equationId: 'dose_response_4pl_linear_inhibitor',
    name: 'Hill equation: inhibition by blocker concentration (IC50)',
    category: 'concentration',
    keywords: [...KW_EPHYS, 'channel block', 'antagonist', 'IC50', 'Hill coefficient'],
  },
] satisfies EquationCrossListing[]);

// ---------- Numerical building blocks ----------

/** Stable logistic 1 / (1 + exp(-t)). */
function logistic(t: number): number {
  if (t >= 0) {
    const z = Math.exp(-Math.min(t, 700));
    return 1 / (1 + z);
  }
  const z = Math.exp(Math.max(t, -700));
  return z / (1 + z);
}

/** exp() clamped so trial steps never overflow to Infinity. */
function clampedExp(t: number): number {
  if (t > 700) return Math.exp(700);
  if (t < -745) return 0;
  return Math.exp(t);
}

/**
 * Bernoulli function B(u) = u / (e^u − 1), B(0) = 1. The GHK current is written with it so the
 * V → 0 limit is analytic (no 0/0): u/(1 − e^(−u)) = B(−u) and u·e^(−u)/(1 − e^(−u)) = B(u).
 */
export function bernoulliFunction(u: number): number {
  if (Number.isNaN(u)) return Number.NaN;
  if (Math.abs(u) < 1e-2) {
    const u2 = u * u;
    return 1 - u / 2 + u2 / 12 - (u2 * u2) / 720 + (u2 * u2 * u2) / 30240;
  }
  if (u > 700) return u * Math.exp(-u);
  if (u < -700) return -u;
  return u / Math.expm1(u);
}

/** dB/du for the Bernoulli function (B'(0) = −1/2). */
function bernoulliDerivative(u: number): number {
  if (Number.isNaN(u)) return Number.NaN;
  if (Math.abs(u) < 1e-2) {
    const u2 = u * u;
    return -0.5 + u / 6 - (u * u2) / 180 + (u * u2 * u2) / 5040;
  }
  if (u > 700) return Math.exp(-u) * (1 - u);
  if (u < -700) return -1;
  const em = Math.expm1(u);
  const b = u / em;
  return b * (1 / u - (em + 1) / em);
}

interface GhkUnit {
  /** zF·(Ci·B(−u) − Co·B(u)); the GHK current is P times this. */
  readonly g: number;
  readonly dCi: number;
  readonly dCo: number;
  readonly dz: number;
  readonly dTempC: number;
}

/**
 * Goldman–Hodgkin–Katz current per unit permeability at membrane potential v (mV):
 *   I/P = z²F²V/(RT) · (Ci − Co·e^(−u)) / (1 − e^(−u)),  u = zFV/(RT),  V = v/1000
 *       = zF · (Ci·B(−u) − Co·B(u)).
 */
function ghkUnit(v: number, ci: number, co: number, z: number, tempC: number): GhkUnit {
  const vt = thermalVoltageMv(tempC);
  const tk = tempC + KELVIN_OFFSET;
  const u = (z * v) / vt;
  const bm = bernoulliFunction(-u);
  const bp = bernoulliFunction(u);
  const q = ci * bm - co * bp;
  const dqdu = -ci * bernoulliDerivative(-u) - co * bernoulliDerivative(u);
  const zF = z * FARADAY_CONSTANT;
  return {
    g: zF * q,
    dCi: zF * bm,
    dCo: -zF * bp,
    dz: FARADAY_CONSTANT * q + zF * dqdu * (v / vt),
    dTempC: zF * dqdu * (-u / tk),
  };
}

interface DiffExp {
  /** H(s) = (e^(−b·s) − e^(−a·s)) / (a − b), → s·e^(−b·s) as a → b. */
  readonly h: number;
  /** ∂H/∂δ at fixed b, where δ = a − b. */
  readonly hd: number;
}

/** Difference of exponentials with a removable singularity at a = b (series near it). */
function diffExp(s: number, a: number, b: number): DiffExp {
  const d = a - b;
  const x = d * s;
  const eb = Math.exp(-b * s);
  if (Math.abs(x) < 1e-2) {
    const x2 = x * x;
    const phi = s * (1 - x / 2 + x2 / 6 - (x2 * x) / 24 + (x2 * x2) / 120);
    const phid = s * s * (-0.5 + x / 3 - x2 / 8 + (x2 * x) / 30 - (x2 * x2) / 144);
    return { h: eb * phi, hd: eb * phid };
  }
  const ea = Math.exp(-a * s);
  const h = (eb - ea) / d;
  return { h, hd: (s * ea - h) / d };
}

/** Time of the maximum of e^(−b·s) − e^(−a·s): ln(a/b)/(a − b), → 1/b as a → b. */
function diffExpPeakTime(a: number, b: number): number {
  const y = (a - b) / b;
  if (Math.abs(y) < 1e-6) return (1 / b) * (1 - y / 2 + (y * y) / 3);
  return Math.log1p(y) / (a - b);
}

/** Bisection for f(s) = target on [lo, hi]; `rising` says whether f increases on the bracket. */
function bisect(f: (s: number) => number, lo: number, hi: number, target: number, rising: boolean): number {
  let a = lo;
  let b = hi;
  for (let i = 0; i < 120; i++) {
    const m = 0.5 * (a + b);
    const v = f(m);
    if (v < target === rising) a = m;
    else b = m;
  }
  return 0.5 * (a + b);
}

/** Alpha-function shape s·e^(1−s) (peak 1 at s = 1) and its level crossings, in units of τ. */
const alphaShape = (s: number): number => (s <= 0 ? 0 : s * Math.exp(1 - s));
const ALPHA_S10 = bisect(alphaShape, 0, 1, 0.1, true);
const ALPHA_S90 = bisect(alphaShape, 0, 1, 0.9, true);
const ALPHA_S50_RISE = bisect(alphaShape, 0, 1, 0.5, true);
const ALPHA_S50_DECAY = bisect(alphaShape, 1, 60, 0.5, false);

interface StepTerms {
  readonly value: number;
  readonly dA: number;
  readonly dTauM: number;
  readonly dTauH: number;
  readonly dN: number;
  readonly dT0: number;
}

/**
 * A·(1 − e^(−s/τm))^N·e^(−s/τh) for s = X − T0 > 0 (0 before onset) with its derivatives. Shared
 * by the Hodgkin–Huxley step response (N = 3 by default) and the calcium transient (N = 1).
 */
function stepResponse(s: number, A: number, tm: number, th: number, N: number): StepTerms {
  if (s <= 0) return { value: 0, dA: 0, dTauM: 0, dTauH: 0, dN: 0, dT0: 0 };
  const em = Math.exp(-s / tm);
  const g = -Math.expm1(-s / tm);
  const h = Math.exp(-s / th);
  const gN = Math.pow(g, N);
  const gN1 = g > 0 ? Math.pow(g, N - 1) : 0;
  return {
    value: A * gN * h,
    dA: gN * h,
    dTauM: A * h * N * gN1 * ((-em * s) / (tm * tm)),
    dTauH: (A * gN * h * s) / (th * th),
    dN: g > 0 ? A * gN * h * Math.log(g) : 0,
    dT0: -A * h * ((N * gN1 * em) / tm - gN / th),
  };
}

/** Time of the peak of (1 − e^(−s/τm))^N·e^(−s/τh) and the shape's value there. */
function stepPeak(tm: number, th: number, N: number): { tp: number; frac: number } {
  const tp = tm * Math.log1p((N * th) / tm);
  const frac = Math.pow(-Math.expm1(-tp / tm), N) * Math.exp(-tp / th);
  return { tp, frac };
}

// ---------- Data preparation and least-squares helpers for initial estimates ----------

interface Prepared {
  /** Sorted finite data, evenly subsampled to at most `maxPoints` for grid scans. */
  readonly xs: number[];
  readonly ys: number[];
  /** All sorted finite data. */
  readonly fx: number[];
  readonly fy: number[];
  readonly xMin: number;
  readonly xMax: number;
  readonly xSpan: number;
  readonly yMin: number;
  readonly yMax: number;
}

function prepare(x: ArrayLike<number>, y: ArrayLike<number>, maxPoints = 1200): Prepared {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < x.length; i++) {
    const xi = x[i]!;
    const yi = y[i]!;
    if (Number.isFinite(xi) && Number.isFinite(yi)) pairs.push([xi, yi]);
  }
  if (pairs.length === 0) {
    return { xs: [0, 1], ys: [0, 0], fx: [0, 1], fy: [0, 0], xMin: 0, xMax: 1, xSpan: 1, yMin: 0, yMax: 1 };
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const fx = pairs.map((p) => p[0]);
  const fy = pairs.map((p) => p[1]);
  let xs = fx;
  let ys = fy;
  if (pairs.length > maxPoints) {
    xs = [];
    ys = [];
    const n = pairs.length;
    for (let k = 0; k < maxPoints; k++) {
      const idx = Math.round((k * (n - 1)) / (maxPoints - 1));
      xs.push(fx[idx]!);
      ys.push(fy[idx]!);
    }
  }
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const v of fy) {
    if (v < yMin) yMin = v;
    if (v > yMax) yMax = v;
  }
  const xMin = fx[0]!;
  const xMax = fx[fx.length - 1]!;
  return { xs, ys, fx, fy, xMin, xMax, xSpan: Math.max(xMax - xMin, 1e-9), yMin, yMax };
}

function linspace(a: number, b: number, n: number): number[] {
  if (n <= 1) return [0.5 * (a + b)];
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / (n - 1));
  return out;
}

function logspace(a: number, b: number, n: number): number[] {
  const la = Math.log(Math.max(a, 1e-300));
  const lb = Math.log(Math.max(b, a * 1.0001, 1e-300));
  return linspace(la, lb, n).map(Math.exp);
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : 0.5 * (s[m - 1]! + s[m]!);
}

/** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
function solveDense(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    if (!(Math.abs(M[piv]![c]!) > 1e-300)) return null;
    if (piv !== c) [M[c], M[piv]] = [M[piv]!, M[c]!];
    const rowC = M[c]!;
    for (let r = c + 1; r < n; r++) {
      const row = M[r]!;
      const f = row[c]! / rowC[c]!;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) row[k] = row[k]! - f * rowC[k]!;
    }
  }
  const out = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    const row = M[r]!;
    let acc = row[n]!;
    for (let k = r + 1; k < n; k++) acc -= row[k]! * out[k]!;
    out[r] = acc / row[r]!;
  }
  return out.every(Number.isFinite) ? out : null;
}

/**
 * Least squares for Y ≈ Σ c_j·φ_j(x). Coefficients with a finite entry in `fixed` are held at that
 * value; the rest are solved exactly (tiny ridge for near-collinear bases). Returns null if the
 * basis is unusable.
 */
function projectLinear(
  basis: readonly ArrayLike<number>[],
  ys: readonly number[],
  fixed: readonly (number | undefined)[],
): { coefs: number[]; sse: number } | null {
  const L = basis.length;
  const n = ys.length;
  const free: number[] = [];
  for (let j = 0; j < L; j++) if (fixed[j] === undefined) free.push(j);
  const r = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let v = ys[i]!;
    for (let j = 0; j < L; j++) {
      const c = fixed[j];
      if (c !== undefined) v -= c * basis[j]![i]!;
    }
    r[i] = v;
  }
  const coefs = fixed.map((c) => c ?? 0);
  const m = free.length;
  if (m > 0) {
    const A: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const b = new Array<number>(m).fill(0);
    for (let i = 0; i < n; i++) {
      for (let p = 0; p < m; p++) {
        const bp = basis[free[p]!]![i]!;
        b[p] = b[p]! + bp * r[i]!;
        const rowP = A[p]!;
        for (let q = p; q < m; q++) rowP[q] = rowP[q]! + bp * basis[free[q]!]![i]!;
      }
    }
    let scale = 0;
    for (let p = 0; p < m; p++) {
      for (let q = 0; q < p; q++) A[p]![q] = A[q]![p]!;
      scale = Math.max(scale, A[p]![p]!);
    }
    if (!(scale > 0) || !Number.isFinite(scale)) return null;
    for (let p = 0; p < m; p++) A[p]![p] = A[p]![p]! + 1e-11 * scale;
    const sol = solveDense(A, b);
    if (!sol) return null;
    for (let p = 0; p < m; p++) coefs[free[p]!] = sol[p]!;
  }
  let sse = 0;
  for (let i = 0; i < n; i++) {
    let pred = 0;
    for (const j of free) pred += coefs[j]! * basis[j]![i]!;
    const d = r[i]! - pred;
    sse += d * d;
  }
  return Number.isFinite(sse) && coefs.every(Number.isFinite) ? { coefs, sse } : null;
}

function ovNum(ov: Readonly<Record<string, number>> | undefined, name: string): number | undefined {
  if (!ov || !Object.hasOwn(ov, name)) return undefined;
  const v = ov[name];
  return v !== undefined && Number.isFinite(v) ? v : undefined;
}

/** Value of a parameter that is normally held constant: the override, else its default. */
function constOf(ov: Readonly<Record<string, number>> | undefined, spec: ParameterSpec): number {
  return ovNum(ov, spec.name) ?? spec.defaultFixedValue ?? 0;
}

function withOverrides(
  params: readonly ParameterSpec[],
  guess: number[],
  ov?: Readonly<Record<string, number>>,
): number[] {
  const out = guess.map((v, i) => (Number.isFinite(v) ? v : (params[i]!.defaultFixedValue ?? 1)));
  if (!ov) return out;
  for (let i = 0; i < params.length; i++) {
    const v = ovNum(ov, params[i]!.name);
    if (v !== undefined) out[i] = v;
  }
  return out;
}

function tempOf(p: Readonly<Record<string, number>>): number {
  const t = p.TempC;
  return t !== undefined && Number.isFinite(t) ? t : DEFAULT_RECORDING_TEMPERATURE_C;
}

/** Baseline (median of the first ~10% of points) and the point of largest deviation from it. */
function eventSummary(d: Prepared): { baseline: number; peakX: number; peakY: number } {
  const n = d.fx.length;
  const head = Math.max(3, Math.ceil(n * 0.1));
  const baseline = medianOf(d.fy.slice(0, Math.min(head, n)));
  let best = 0;
  let bestDev = -1;
  for (let i = 0; i < n; i++) {
    const dev = Math.abs(d.fy[i]! - baseline);
    if (dev > bestDev) {
      bestDev = dev;
      best = i;
    }
  }
  return { baseline, peakX: d.fx[best]!, peakY: d.fy[best]! };
}

/** Grid of onset times between the start of the data and the peak. */
function onsetGrid(d: Prepared, peakX: number, n: number): number[] {
  if (peakX - d.xMin <= 1e-9 * d.xSpan) return [d.xMin - 0.02 * d.xSpan];
  return linspace(d.xMin, peakX - 0.05 * (peakX - d.xMin), n);
}

/** Log grid of positive time constants spanning the data. */
function tauGrid(d: Prepared, n: number): number[] {
  const hi = 3 * Math.max(Math.abs(d.xMax), d.xSpan);
  return logspace(hi * 2e-4, hi, n);
}

// ---------- Shared parameter specifications ----------

const TEMP_FOR_CHARGE: ParameterSpec = {
  name: 'TempC',
  description:
    'Recording temperature (°C). Held constant; used only to convert the slope factor to the gating charge z = RT/(F·k)',
  defaultFixedValue: DEFAULT_RECORDING_TEMPERATURE_C,
  isConstantByDefault: true,
};

const TEMP_IN_MODEL: ParameterSpec = {
  name: 'TempC',
  description: 'Temperature (°C). Held constant; sets RT/F',
  defaultFixedValue: DEFAULT_RECORDING_TEMPERATURE_C,
  isConstantByDefault: true,
};

const VHALF: ParameterSpec = { name: 'Vhalf', description: 'Half-maximal voltage V½ (mV)' };
const SLOPE_K: ParameterSpec = {
  name: 'k',
  description: 'Slope factor (mV per e-fold change in the Boltzmann ratio); positive',
  defaultMin: 1e-3,
};

/** Grid search for Y = Bottom·(1 − m) + Top·m, m = logistic(dir·(V − Vhalf)/k). */
function gridBoltzmann(
  d: Prepared,
  dir: 1 | -1,
  fixedBottom: number | undefined,
  fixedTop: number | undefined,
  fixedVhalf: number | undefined,
  fixedK: number | undefined,
): { bottom: number; top: number; vhalf: number; k: number } {
  const span = d.xSpan;
  const vhs = fixedVhalf !== undefined ? [fixedVhalf] : linspace(d.xMin - 0.1 * span, d.xMax + 0.1 * span, 25);
  const ks = fixedK !== undefined ? [fixedK] : [0.008, 0.015, 0.03, 0.05, 0.08, 0.13, 0.2].map((f) => f * span);
  const n = d.xs.length;
  const m = new Float64Array(n);
  const om = new Float64Array(n);
  let best: { bottom: number; top: number; vhalf: number; k: number; sse: number } | null = null;
  for (const vh of vhs) {
    for (const k of ks) {
      for (let i = 0; i < n; i++) {
        m[i] = logistic((dir * (d.xs[i]! - vh)) / k);
        om[i] = 1 - m[i]!;
      }
      const pr = projectLinear([om, m], d.ys, [fixedBottom, fixedTop]);
      if (pr && (!best || pr.sse < best.sse)) {
        best = { bottom: pr.coefs[0]!, top: pr.coefs[1]!, vhalf: vh, k, sse: pr.sse };
      }
    }
  }
  if (best) return best;
  return {
    bottom: fixedBottom ?? (dir > 0 ? d.yMin : d.yMax),
    top: fixedTop ?? (dir > 0 ? d.yMax : d.yMin),
    vhalf: fixedVhalf ?? d.xMin + 0.5 * span,
    k: fixedK ?? 0.1 * span,
  };
}

/**
 * Grid search for I = Gmax·(V − Erev)·m(V), m = logistic(dir·(V − Vhalf)/k). For fixed (Vhalf, k)
 * the model is linear in (Gmax, Gmax·Erev), so both are solved exactly.
 */
function gridConductanceIV(
  d: Prepared,
  dir: 1 | -1,
  fixedG: number | undefined,
  fixedErev: number | undefined,
  candidates: ReadonlyArray<{ vhalf: number; k: number }>,
): { gmax: number; erev: number; vhalf: number; k: number } | null {
  const n = d.xs.length;
  const span = d.xSpan;
  const m = new Float64Array(n);
  const vm = new Float64Array(n);
  const dm = new Float64Array(n);
  const ysAdj = new Array<number>(n);
  let best: { gmax: number; erev: number; vhalf: number; k: number; sse: number } | null = null;
  for (const c of candidates) {
    for (let i = 0; i < n; i++) {
      const v = d.xs[i]!;
      m[i] = logistic((dir * (v - c.vhalf)) / c.k);
      vm[i] = v * m[i]!;
      if (fixedErev !== undefined) dm[i] = (v - fixedErev) * m[i]!;
    }
    let gmax: number;
    let erev: number;
    let sse: number;
    if (fixedErev !== undefined) {
      const pr = projectLinear([dm], d.ys, [fixedG]);
      if (!pr) continue;
      gmax = pr.coefs[0]!;
      erev = fixedErev;
      sse = pr.sse;
    } else if (fixedG !== undefined) {
      for (let i = 0; i < n; i++) ysAdj[i] = d.ys[i]! - fixedG * vm[i]!;
      const pr = projectLinear([m], ysAdj, [undefined]);
      if (!pr || Math.abs(fixedG) < 1e-300) continue;
      gmax = fixedG;
      erev = -pr.coefs[0]! / fixedG;
      sse = pr.sse;
    } else {
      const pr = projectLinear([vm, m], d.ys, [undefined, undefined]);
      if (!pr) continue;
      gmax = pr.coefs[0]!;
      if (!(Math.abs(gmax) > 1e-300)) continue;
      erev = -pr.coefs[1]! / gmax;
      sse = pr.sse;
    }
    if (!Number.isFinite(erev) || erev < d.xMin - 4 * span || erev > d.xMax + 4 * span) continue;
    if (!best || sse < best.sse) best = { gmax, erev, vhalf: c.vhalf, k: c.k, sse };
  }
  return best;
}

function vhalfKGrid(d: Prepared, fixedVhalf?: number, fixedK?: number): Array<{ vhalf: number; k: number }> {
  const span = d.xSpan;
  const vhs = fixedVhalf !== undefined ? [fixedVhalf] : linspace(d.xMin - 0.1 * span, d.xMax + 0.1 * span, 25);
  const ks = fixedK !== undefined ? [fixedK] : [0.01, 0.02, 0.035, 0.06, 0.1, 0.16].map((f) => f * span);
  const out: Array<{ vhalf: number; k: number }> = [];
  for (const vhalf of vhs) for (const k of ks) out.push({ vhalf, k });
  return out;
}

function gatingSeeds(x: ArrayLike<number>, y: ArrayLike<number>, base: readonly number[], iV: number, iK: number): number[][] {
  const d = prepare(x, y, 50);
  const shift = 0.12 * d.xSpan;
  const mk = (dv: number, fk: number): number[] => {
    const s = base.slice();
    s[iV] = base[iV]! + dv;
    s[iK] = Math.max(base[iK]! * fk, 1e-3);
    return s;
  };
  return [mk(0, 0.5), mk(0, 2), mk(-shift, 1), mk(shift, 1)];
}

// ==================== 1. VOLTAGE DEPENDENCE (X = membrane potential, mV) ====================

const KW_GATING = [...KW_EPHYS, 'gating', 'V1/2', 'Vhalf', 'slope factor', 'gating charge', 'Boltzmann'] as const;

function makeBoltzmannGating(cfg: {
  id: string;
  name: string;
  inactivation: boolean;
  normalized: boolean;
}): EquationDefinition {
  // m = logistic(dir·(V − Vhalf)/k): dir = +1 rises with depolarization (activation), −1 falls.
  const dir: 1 | -1 = cfg.inactivation ? -1 : 1;
  const lower = cfg.inactivation
    ? 'Lower plateau at depolarized potentials (non-inactivating fraction)'
    : 'Lower plateau at hyperpolarized potentials';
  const upper = cfg.inactivation
    ? 'Upper plateau at hyperpolarized potentials (maximal availability)'
    : 'Upper plateau at depolarized potentials (maximal activation, e.g. Gmax)';
  const parameters: ParameterSpec[] = cfg.normalized
    ? [
        {
          name: 'Bottom',
          description: `${lower}; held at 0 for data normalized to 0–1 (free it to fit an offset)`,
          defaultFixedValue: 0,
          isConstantByDefault: true,
        },
        {
          name: 'Top',
          description: `${upper}; held at 1 for normalized data (enter 100 for percent)`,
          defaultFixedValue: 1,
          isConstantByDefault: true,
        },
        VHALF,
        SLOPE_K,
        TEMP_FOR_CHARGE,
      ]
    : [
        { name: 'Bottom', description: `${lower} (Y units)` },
        { name: 'Top', description: `${upper} (Y units)` },
        VHALF,
        SLOPE_K,
        TEMP_FOR_CHARGE,
      ];
  return {
    id: cfg.id,
    name: cfg.name,
    category: 'voltage_dependence',
    keywords: cfg.inactivation
      ? [...KW_GATING, 'steady-state inactivation', 'availability', 'h infinity', 'prepulse']
      : [...KW_GATING, 'activation', 'G-V', 'conductance-voltage', 'tail current'],
    formula: cfg.inactivation
      ? 'Y = Bottom + (Top - Bottom) / (1 + exp((X - Vhalf) / k)); z = RT / (F * k)'
      : 'Y = Bottom + (Top - Bottom) / (1 + exp((Vhalf - X) / k)); z = RT / (F * k)',
    parameters,
    evaluate: (x, p) => p[0]! + (p[1]! - p[0]!) * logistic((dir * (x - p[2]!)) / p[3]!),
    jacobian: (x, p, out) => {
      const span = p[1]! - p[0]!;
      const k = p[3]!;
      const dv = x - p[2]!;
      const m = logistic((dir * dv) / k);
      const dm = m * (1 - m);
      out[0] = 1 - m;
      out[1] = m;
      out[2] = span * dm * (-dir / k);
      out[3] = span * dm * ((-dir * dv) / (k * k));
      out[4] = 0;
    },
    initialGuess: (x, y, ov) => {
      const d = prepare(x, y);
      const g = gridBoltzmann(
        d,
        dir,
        ovNum(ov, 'Bottom'),
        ovNum(ov, 'Top'),
        ovNum(ov, 'Vhalf'),
        ovNum(ov, 'k'),
      );
      return withOverrides(parameters, [g.bottom, g.top, g.vhalf, g.k, constOf(ov, TEMP_FOR_CHARGE)], ov);
    },
    multiStartSeeds: (x, y, base) => gatingSeeds(x, y, base, 2, 3),
    derivedParameters: (p) => ({
      GatingCharge: gatingChargeFromSlope(p.k!, tempOf(p)),
      Span: p.Top! - p.Bottom!,
    }),
  };
}

const BOLTZMANN_ACTIVATION = makeBoltzmannGating({
  id: 'boltzmann_activation',
  name: 'Boltzmann activation (conductance–voltage)',
  inactivation: false,
  normalized: false,
});

const BOLTZMANN_ACTIVATION_NORMALIZED = makeBoltzmannGating({
  id: 'boltzmann_activation_normalized',
  name: 'Boltzmann activation, normalized (G/Gmax from 0 to 1)',
  inactivation: false,
  normalized: true,
});

const BOLTZMANN_INACTIVATION = makeBoltzmannGating({
  id: 'boltzmann_inactivation',
  name: 'Boltzmann steady-state inactivation (availability h∞)',
  inactivation: true,
  normalized: false,
});

const BOLTZMANN_INACTIVATION_NORMALIZED = makeBoltzmannGating({
  id: 'boltzmann_inactivation_normalized',
  name: 'Boltzmann steady-state inactivation, normalized (I/Imax from 1 to 0)',
  inactivation: true,
  normalized: true,
});

const DOUBLE_BOLTZMANN_PARAMS: readonly ParameterSpec[] = [
  { name: 'Bottom', description: 'Lower plateau at hyperpolarized potentials (Y units)' },
  { name: 'Top', description: 'Upper plateau at depolarized potentials (Y units)' },
  {
    name: 'Fraction1',
    description: 'Fraction of the span carried by component 1 (0–1)',
    defaultMin: 0,
    defaultMax: 1,
  },
  { name: 'Vhalf1', description: 'Half-activation voltage of component 1 (mV)' },
  { name: 'k1', description: 'Slope factor of component 1 (mV); positive', defaultMin: 1e-3 },
  { name: 'Vhalf2', description: 'Half-activation voltage of component 2 (mV)' },
  { name: 'k2', description: 'Slope factor of component 2 (mV); positive', defaultMin: 1e-3 },
  TEMP_FOR_CHARGE,
];

const DOUBLE_BOLTZMANN_ACTIVATION: EquationDefinition = {
  id: 'double_boltzmann_activation',
  name: 'Double Boltzmann activation (two components)',
  category: 'voltage_dependence',
  keywords: [...KW_GATING, 'activation', 'two components', 'biphasic'],
  formula:
    'Y = Bottom + (Top - Bottom) * (Fraction1 / (1 + exp((Vhalf1 - X) / k1)) + (1 - Fraction1) / (1 + exp((Vhalf2 - X) / k2)))',
  parameters: DOUBLE_BOLTZMANN_PARAMS,
  evaluate: (x, p) => {
    const f = p[2]!;
    const m1 = logistic((x - p[3]!) / p[4]!);
    const m2 = logistic((x - p[5]!) / p[6]!);
    return p[0]! + (p[1]! - p[0]!) * (f * m1 + (1 - f) * m2);
  },
  jacobian: (x, p, out) => {
    const span = p[1]! - p[0]!;
    const f = p[2]!;
    const k1 = p[4]!;
    const k2 = p[6]!;
    const d1 = x - p[3]!;
    const d2 = x - p[5]!;
    const m1 = logistic(d1 / k1);
    const m2 = logistic(d2 / k2);
    const s = f * m1 + (1 - f) * m2;
    const dm1 = m1 * (1 - m1);
    const dm2 = m2 * (1 - m2);
    out[0] = 1 - s;
    out[1] = s;
    out[2] = span * (m1 - m2);
    out[3] = span * f * dm1 * (-1 / k1);
    out[4] = span * f * dm1 * (-d1 / (k1 * k1));
    out[5] = span * (1 - f) * dm2 * (-1 / k2);
    out[6] = span * (1 - f) * dm2 * (-d2 / (k2 * k2));
    out[7] = 0;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const fb = ovNum(ov, 'Bottom');
    const ft = ovNum(ov, 'Top');
    const single = gridBoltzmann(d, 1, fb, ft, undefined, undefined);
    const n = d.xs.length;
    const S = new Float64Array(n);
    const oS = new Float64Array(n);
    let best: { g: number[]; sse: number } | null = null;
    for (const sep of [0.06, 0.12, 0.2, 0.3]) {
      for (const f of [0.3, 0.5, 0.7]) {
        for (const kf of [0.4, 0.7]) {
          const vh1 = ovNum(ov, 'Vhalf1') ?? single.vhalf - sep * d.xSpan;
          const vh2 = ovNum(ov, 'Vhalf2') ?? single.vhalf + sep * d.xSpan;
          const k1 = ovNum(ov, 'k1') ?? Math.max(single.k * kf, 1e-3);
          const k2 = ovNum(ov, 'k2') ?? Math.max(single.k * kf, 1e-3);
          const frac = ovNum(ov, 'Fraction1') ?? f;
          for (let i = 0; i < n; i++) {
            S[i] = frac * logistic((d.xs[i]! - vh1) / k1) + (1 - frac) * logistic((d.xs[i]! - vh2) / k2);
            oS[i] = 1 - S[i]!;
          }
          const pr = projectLinear([oS, S], d.ys, [fb, ft]);
          if (pr && (!best || pr.sse < best.sse)) {
            best = { g: [pr.coefs[0]!, pr.coefs[1]!, frac, vh1, k1, vh2, k2], sse: pr.sse };
          }
        }
      }
    }
    const g = best?.g ?? [
      single.bottom,
      single.top,
      0.5,
      single.vhalf - 0.12 * d.xSpan,
      single.k,
      single.vhalf + 0.12 * d.xSpan,
      single.k,
    ];
    return withOverrides(DOUBLE_BOLTZMANN_PARAMS, [...g, constOf(ov, TEMP_FOR_CHARGE)], ov);
  },
  multiStartSeeds: (x, y, base) => {
    const d = prepare(x, y, 50);
    const mid = 0.5 * (base[3]! + base[5]!);
    const seeds: number[][] = [];
    for (const sep of [0.08, 0.25]) {
      for (const f of [0.3, 0.7]) {
        const s = base.slice();
        s[2] = f;
        s[3] = mid - sep * d.xSpan;
        s[5] = mid + sep * d.xSpan;
        seeds.push(s);
      }
    }
    return seeds;
  },
  derivedParameters: (p) => ({
    GatingCharge1: gatingChargeFromSlope(p.k1!, tempOf(p)),
    GatingCharge2: gatingChargeFromSlope(p.k2!, tempOf(p)),
    Span: p.Top! - p.Bottom!,
  }),
};

const LINEAR_IV_PARAMS: readonly ParameterSpec[] = [
  { name: 'G', description: 'Slope conductance (Y units per mV; pA/mV = nS)' },
  { name: 'Erev', description: 'Reversal (zero-current) potential (mV)' },
];

const LINEAR_IV: EquationDefinition = {
  id: 'linear_iv_reversal',
  name: 'Linear I–V with reversal potential',
  category: 'voltage_dependence',
  keywords: [...KW_EPHYS, 'I-V', 'current-voltage', 'reversal potential', 'Erev', 'input resistance', 'ohmic', 'leak'],
  formula: 'Y = G * (X - Erev)',
  parameters: LINEAR_IV_PARAMS,
  evaluate: (x, p) => p[0]! * (x - p[1]!),
  jacobian: (x, p, out) => {
    out[0] = x - p[1]!;
    out[1] = -p[0]!;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 100000);
    const n = d.fx.length;
    let mx = 0;
    let my = 0;
    for (let i = 0; i < n; i++) {
      mx += d.fx[i]!;
      my += d.fy[i]!;
    }
    mx /= n;
    my /= n;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < n; i++) {
      sxx += (d.fx[i]! - mx) ** 2;
      sxy += (d.fx[i]! - mx) * (d.fy[i]! - my);
    }
    const fixedErev = ovNum(ov, 'Erev');
    let g = sxx > 0 ? sxy / sxx : 1;
    if (fixedErev !== undefined) {
      let num = 0;
      let den = 0;
      for (let i = 0; i < n; i++) {
        const dv = d.fx[i]! - fixedErev;
        num += dv * d.fy[i]!;
        den += dv * dv;
      }
      if (den > 0) g = num / den;
    }
    const gg = ovNum(ov, 'G') ?? g;
    const erev = Math.abs(gg) > 1e-300 ? mx - my / gg : mx;
    return withOverrides(LINEAR_IV_PARAMS, [gg, Number.isFinite(erev) ? erev : mx], ov);
  },
  derivedParameters: (p) => ({
    Resistance: 1 / p.G!,
    CurrentAt0mV: -p.G! * p.Erev!,
  }),
};

const BOLTZMANN_IV_PARAMS: readonly ParameterSpec[] = [
  { name: 'Gmax', description: 'Maximal conductance (Y units per mV; pA/mV = nS)' },
  { name: 'Erev', description: 'Reversal potential (mV)' },
  { name: 'Vhalf', description: 'Half-activation voltage V½ (mV)' },
  SLOPE_K,
  TEMP_FOR_CHARGE,
];

const BOLTZMANN_IV: EquationDefinition = {
  id: 'boltzmann_iv',
  name: 'Boltzmann conductance with reversal potential (I–V)',
  category: 'voltage_dependence',
  keywords: [...KW_GATING, 'I-V', 'current-voltage', 'reversal potential', 'Erev', 'peak current', 'sodium current'],
  formula: 'Y = Gmax * (X - Erev) / (1 + exp((Vhalf - X) / k)); z = RT / (F * k)',
  parameters: BOLTZMANN_IV_PARAMS,
  evaluate: (x, p) => p[0]! * (x - p[1]!) * logistic((x - p[2]!) / p[3]!),
  jacobian: (x, p, out) => {
    const gmax = p[0]!;
    const k = p[3]!;
    const dv = x - p[2]!;
    const drive = x - p[1]!;
    const m = logistic(dv / k);
    const dm = m * (1 - m);
    out[0] = drive * m;
    out[1] = -gmax * m;
    out[2] = gmax * drive * dm * (-1 / k);
    out[3] = gmax * drive * dm * (-dv / (k * k));
    out[4] = 0;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const best = gridConductanceIV(
      d,
      1,
      ovNum(ov, 'Gmax'),
      ovNum(ov, 'Erev'),
      vhalfKGrid(d, ovNum(ov, 'Vhalf'), ovNum(ov, 'k')),
    );
    const g = best ?? {
      gmax: (d.yMax - d.yMin) / d.xSpan,
      erev: d.xMax,
      vhalf: d.xMin + 0.5 * d.xSpan,
      k: 0.08 * d.xSpan,
    };
    return withOverrides(
      BOLTZMANN_IV_PARAMS,
      [g.gmax, g.erev, g.vhalf, g.k, constOf(ov, TEMP_FOR_CHARGE)],
      ov,
    );
  },
  multiStartSeeds: (x, y, base) => gatingSeeds(x, y, base, 2, 3),
  derivedParameters: (p) => ({ GatingCharge: gatingChargeFromSlope(p.k!, tempOf(p)) }),
};

const GHK_CI: ParameterSpec = {
  name: 'Ci',
  description:
    'Intracellular concentration of the permeant ion (mM; default 100 nM free Ca²⁺). Held constant; free it to estimate it',
  defaultFixedValue: 1e-4,
  isConstantByDefault: true,
  defaultMin: 0,
};
const GHK_CO: ParameterSpec = {
  name: 'Co',
  description: 'Extracellular concentration of the permeant ion (mM). Held constant',
  defaultFixedValue: 2,
  isConstantByDefault: true,
  defaultMin: 0,
};
const GHK_Z: ParameterSpec = {
  name: 'z',
  description: 'Valence of the permeant ion (Ca²⁺ = 2, Na⁺ or K⁺ = 1, Cl⁻ = −1). Held constant',
  defaultFixedValue: 2,
  isConstantByDefault: true,
};

const GHK_CURRENT_PARAMS: readonly ParameterSpec[] = [
  {
    name: 'P',
    description:
      'Permeability × membrane area. With Y in pA and concentrations in mM it is in 10⁻¹² m³/s; with Y in A/m² it is the permeability in m/s',
  },
  GHK_CI,
  GHK_CO,
  GHK_Z,
  TEMP_IN_MODEL,
];

const KW_GHK = [...KW_EPHYS, 'GHK', 'Goldman-Hodgkin-Katz', 'permeability', 'rectification', 'I-V', 'calcium current'] as const;

const GHK_CURRENT: EquationDefinition = {
  id: 'ghk_current',
  name: 'Goldman–Hodgkin–Katz current (one permeant ion)',
  category: 'voltage_dependence',
  keywords: KW_GHK,
  formula:
    'u = z * F * (X / 1000) / (R * T); Y = P * z^2 * F^2 * (X / 1000) / (R * T) * (Ci - Co * exp(-u)) / (1 - exp(-u))',
  parameters: GHK_CURRENT_PARAMS,
  evaluate: (x, p) => p[0]! * ghkUnit(x, p[1]!, p[2]!, p[3]!, p[4]!).g,
  jacobian: (x, p, out) => {
    const P = p[0]!;
    const u = ghkUnit(x, p[1]!, p[2]!, p[3]!, p[4]!);
    out[0] = u.g;
    out[1] = P * u.dCi;
    out[2] = P * u.dCo;
    out[3] = P * u.dz;
    out[4] = P * u.dTempC;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 100000);
    const co = constOf(ov, GHK_CO);
    const z = constOf(ov, GHK_Z);
    const tc = constOf(ov, TEMP_IN_MODEL);
    const ciFixed = ovNum(ov, 'Ci');
    const fixedP = ovNum(ov, 'P');
    let P = 1;
    let ci = ciFixed ?? (GHK_CI.defaultFixedValue as number);
    if (ciFixed !== undefined || fixedP !== undefined) {
      const basis = d.fx.map((v) => ghkUnit(v, ci, co, z, tc).g);
      const pr = projectLinear([basis], d.fy, [fixedP]);
      if (pr) P = pr.coefs[0]!;
    } else {
      // I = (P·Ci)·zF·B(−u) − P·zF·Co·B(u): linear in (P·Ci, P).
      const bIn = d.fx.map((v) => ghkUnit(v, 1, 0, z, tc).g);
      const bOut = d.fx.map((v) => ghkUnit(v, 0, co, z, tc).g);
      const pr = projectLinear([bIn, bOut], d.fy, [undefined, undefined]);
      if (pr && Math.abs(pr.coefs[1]!) > 1e-300) {
        P = pr.coefs[1]!;
        const ciEst = pr.coefs[0]! / P;
        ci = ciEst > 0 ? ciEst : ci;
      }
    }
    return withOverrides(GHK_CURRENT_PARAMS, [P, ci, co, z, tc], ov);
  },
  derivedParameters: (p) => {
    const vt = thermalVoltageMv(tempOf(p));
    const ci = p.Ci!;
    const co = p.Co!;
    const z = p.z!;
    return {
      ReversalPotential: ci > 0 && co > 0 && z !== 0 ? (vt / z) * Math.log(co / ci) : Number.NaN,
      CurrentAt0mV: p.P! * z * FARADAY_CONSTANT * (ci - co),
    };
  },
};

const GHK_BOLTZMANN_PARAMS: readonly ParameterSpec[] = [
  {
    name: 'Pmax',
    description:
      'Maximal permeability × membrane area (fully activated). With Y in pA and concentrations in mM it is in 10⁻¹² m³/s',
  },
  { name: 'Vhalf', description: 'Half-activation voltage V½ (mV)' },
  SLOPE_K,
  GHK_CI,
  GHK_CO,
  GHK_Z,
  TEMP_IN_MODEL,
];

const GHK_BOLTZMANN_IV: EquationDefinition = {
  id: 'ghk_boltzmann_iv',
  name: 'GHK current × Boltzmann activation (I–V, e.g. Ca²⁺ currents)',
  category: 'voltage_dependence',
  keywords: [...KW_GHK, 'activation', 'Vhalf', 'gating charge', 'Boltzmann', 'calcium channel'],
  formula:
    'u = z * F * (X / 1000) / (R * T); Y = Pmax / (1 + exp((Vhalf - X) / k)) * z^2 * F^2 * (X / 1000) / (R * T) * (Ci - Co * exp(-u)) / (1 - exp(-u)); z_gating = RT / (F * k)',
  parameters: GHK_BOLTZMANN_PARAMS,
  evaluate: (x, p) => p[0]! * logistic((x - p[1]!) / p[2]!) * ghkUnit(x, p[3]!, p[4]!, p[5]!, p[6]!).g,
  jacobian: (x, p, out) => {
    const P = p[0]!;
    const k = p[2]!;
    const dv = x - p[1]!;
    const m = logistic(dv / k);
    const dm = m * (1 - m);
    const u = ghkUnit(x, p[3]!, p[4]!, p[5]!, p[6]!);
    out[0] = m * u.g;
    out[1] = P * u.g * dm * (-1 / k);
    out[2] = P * u.g * dm * (-dv / (k * k));
    out[3] = P * m * u.dCi;
    out[4] = P * m * u.dCo;
    out[5] = P * m * u.dz;
    out[6] = P * m * u.dTempC;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const ci = constOf(ov, GHK_CI);
    const co = constOf(ov, GHK_CO);
    const z = constOf(ov, GHK_Z);
    const tc = constOf(ov, TEMP_IN_MODEL);
    const ghk = d.xs.map((v) => ghkUnit(v, ci, co, z, tc).g);
    const fixedP = ovNum(ov, 'Pmax');
    const n = d.xs.length;
    const basis = new Float64Array(n);
    let best: { P: number; vhalf: number; k: number; sse: number } | null = null;
    for (const c of vhalfKGrid(d, ovNum(ov, 'Vhalf'), ovNum(ov, 'k'))) {
      for (let i = 0; i < n; i++) basis[i] = logistic((d.xs[i]! - c.vhalf) / c.k) * ghk[i]!;
      const pr = projectLinear([basis], d.ys, [fixedP]);
      if (pr && (!best || pr.sse < best.sse)) best = { P: pr.coefs[0]!, vhalf: c.vhalf, k: c.k, sse: pr.sse };
    }
    const g = best ?? { P: 1e-3, vhalf: d.xMin + 0.4 * d.xSpan, k: 0.08 * d.xSpan };
    return withOverrides(GHK_BOLTZMANN_PARAMS, [g.P, g.vhalf, g.k, ci, co, z, tc], ov);
  },
  multiStartSeeds: (x, y, base) => gatingSeeds(x, y, base, 1, 2),
  derivedParameters: (p) => {
    const t = tempOf(p);
    const ci = p.Ci!;
    const co = p.Co!;
    const z = p.z!;
    return {
      GatingCharge: gatingChargeFromSlope(p.k!, t),
      ReversalPotential: ci > 0 && co > 0 && z !== 0 ? (thermalVoltageMv(t) / z) * Math.log(co / ci) : Number.NaN,
    };
  },
};

const WOODHULL_KD0: ParameterSpec = {
  name: 'Kd0',
  description: 'Dissociation constant of the blocker at 0 mV (same units as Blocker, e.g. mM)',
  defaultMin: 1e-12,
  positive: true,
};
const WOODHULL_ZDELTA: ParameterSpec = {
  name: 'zDelta',
  description: 'Effective valence of block z·δ (blocker valence × fraction of the field crossed to the site)',
};
const WOODHULL_BLOCKER: ParameterSpec = {
  name: 'Blocker',
  description: 'Blocker concentration (e.g. mM). Held constant',
  defaultFixedValue: 1,
  isConstantByDefault: true,
};
const WOODHULL_SIDE: ParameterSpec = {
  name: 'Side',
  description:
    '+1: blocker applied outside, block relieved by depolarization (e.g. Mg²⁺ at NMDA receptors); −1: blocker on the cytoplasmic side, block grows with depolarization (e.g. polyamines in Kir channels). Held constant',
  defaultFixedValue: 1,
  isConstantByDefault: true,
};

interface WoodhullTerms {
  readonly y: number;
  readonly dKd0: number;
  readonly dZd: number;
  readonly dB: number;
  readonly dSide: number;
  readonly dTempC: number;
}

/** Fraction unblocked y = 1/(1 + [B]/Kd(V)), Kd(V) = Kd0·exp(Side·zδ·FV/RT), with derivatives. */
function woodhull(v: number, kd0: number, zd: number, blocker: number, side: number, tempC: number): WoodhullTerms {
  if (!(kd0 > 0) || !(blocker >= 0)) {
    return { y: Number.NaN, dKd0: Number.NaN, dZd: Number.NaN, dB: Number.NaN, dSide: Number.NaN, dTempC: Number.NaN };
  }
  if (blocker === 0) return { y: 1, dKd0: 0, dZd: 0, dB: -1 / kd0, dSide: 0, dTempC: 0 };
  const vt = thermalVoltageMv(tempC);
  const L = Math.log(blocker / kd0) - (side * zd * v) / vt;
  const y = logistic(-L);
  const dydL = -y * (1 - y);
  return {
    y,
    dKd0: dydL * (-1 / kd0),
    dZd: dydL * ((-side * v) / vt),
    dB: dydL * (1 / blocker),
    dSide: dydL * ((-zd * v) / vt),
    dTempC: dydL * ((side * zd * v) / (vt * (tempC + KELVIN_OFFSET))),
  };
}

const WOODHULL_FRACTION_PARAMS: readonly ParameterSpec[] = [
  WOODHULL_KD0,
  WOODHULL_ZDELTA,
  WOODHULL_BLOCKER,
  WOODHULL_SIDE,
  TEMP_IN_MODEL,
];

function woodhullDerived(p: Readonly<Record<string, number>>): Record<string, number> {
  const vt = thermalVoltageMv(tempOf(p));
  const zd = p.zDelta!;
  const side = p.Side!;
  const b = p.Blocker!;
  return {
    HalfBlockVoltage: zd !== 0 && side !== 0 && b > 0 ? (vt * Math.log(b / p.Kd0!)) / (side * zd) : Number.NaN,
    EFoldVoltage: zd !== 0 ? vt / Math.abs(zd) : Number.NaN,
  };
}

const KW_WOODHULL = [...KW_EPHYS, 'Woodhull', 'voltage-dependent block', 'Mg2+ block', 'magnesium', 'NMDA', 'polyamine', 'Kir', 'inward rectifier'] as const;

const WOODHULL_BLOCK_FRACTION: EquationDefinition = {
  id: 'woodhull_block_fraction',
  name: 'Woodhull voltage-dependent block: fraction unblocked',
  category: 'voltage_dependence',
  keywords: KW_WOODHULL,
  formula: 'Kd(X) = Kd0 * exp(Side * zDelta * F * (X / 1000) / (R * T)); Y = 1 / (1 + Blocker / Kd(X))',
  parameters: WOODHULL_FRACTION_PARAMS,
  evaluate: (x, p) => woodhull(x, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!).y,
  jacobian: (x, p, out) => {
    const w = woodhull(x, p[0]!, p[1]!, p[2]!, p[3]!, p[4]!);
    out[0] = w.dKd0;
    out[1] = w.dZd;
    out[2] = w.dB;
    out[3] = w.dSide;
    out[4] = w.dTempC;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 100000);
    const blocker = constOf(ov, WOODHULL_BLOCKER);
    const side = constOf(ov, WOODHULL_SIDE) || 1;
    const vt = thermalVoltageMv(constOf(ov, TEMP_IN_MODEL));
    // logit: ln(1/y − 1) = ln(B/Kd0) − Side·zδ·V/(RT/F), linear in V.
    const vs: number[] = [];
    const ls: number[] = [];
    for (let i = 0; i < d.fx.length; i++) {
      const yi = d.fy[i]!;
      if (yi > 0.02 && yi < 0.98) {
        vs.push(d.fx[i]!);
        ls.push(Math.log(1 / yi - 1));
      }
    }
    let kd0 = blocker > 0 ? blocker : 1;
    let zd = 1;
    if (vs.length >= 2) {
      const ones = vs.map(() => 1);
      const pr = projectLinear([ones, vs], ls, [undefined, undefined]);
      if (pr) {
        const c0 = pr.coefs[0]!;
        const c1 = pr.coefs[1]!;
        if (blocker > 0) kd0 = blocker * Math.exp(-Math.max(-600, Math.min(600, c0)));
        zd = (-c1 * vt) / side;
      }
    }
    return withOverrides(
      WOODHULL_FRACTION_PARAMS,
      [kd0, Number.isFinite(zd) ? zd : 1, blocker, side, constOf(ov, TEMP_IN_MODEL)],
      ov,
    );
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]! * 0.1, base[1]!, ...base.slice(2)],
    [base[0]! * 10, base[1]!, ...base.slice(2)],
    [base[0]!, base[1]! * 0.5, ...base.slice(2)],
    [base[0]!, base[1]! * 2, ...base.slice(2)],
  ],
  derivedParameters: woodhullDerived,
};

const WOODHULL_IV_PARAMS: readonly ParameterSpec[] = [
  { name: 'Gmax', description: 'Conductance without block (Y units per mV; pA/mV = nS)' },
  { name: 'Erev', description: 'Reversal potential (mV)' },
  WOODHULL_KD0,
  WOODHULL_ZDELTA,
  WOODHULL_BLOCKER,
  WOODHULL_SIDE,
  TEMP_IN_MODEL,
];

const WOODHULL_BLOCK_IV: EquationDefinition = {
  id: 'woodhull_block_iv',
  name: 'Woodhull voltage-dependent block of a linear I–V',
  category: 'voltage_dependence',
  keywords: [...KW_WOODHULL, 'I-V', 'current-voltage', 'negative slope conductance'],
  formula:
    'Kd(X) = Kd0 * exp(Side * zDelta * F * (X / 1000) / (R * T)); Y = Gmax * (X - Erev) / (1 + Blocker / Kd(X))',
  parameters: WOODHULL_IV_PARAMS,
  evaluate: (x, p) => p[0]! * (x - p[1]!) * woodhull(x, p[2]!, p[3]!, p[4]!, p[5]!, p[6]!).y,
  jacobian: (x, p, out) => {
    const gmax = p[0]!;
    const drive = x - p[1]!;
    const w = woodhull(x, p[2]!, p[3]!, p[4]!, p[5]!, p[6]!);
    const s = gmax * drive;
    out[0] = drive * w.y;
    out[1] = -gmax * w.y;
    out[2] = s * w.dKd0;
    out[3] = s * w.dZd;
    out[4] = s * w.dB;
    out[5] = s * w.dSide;
    out[6] = s * w.dTempC;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const blocker = constOf(ov, WOODHULL_BLOCKER);
    const side = constOf(ov, WOODHULL_SIDE) || 1;
    const dir: 1 | -1 = side >= 0 ? 1 : -1;
    const vt = thermalVoltageMv(constOf(ov, TEMP_IN_MODEL));
    // The unblocked fraction is a Boltzmann in V with slope |k| = (RT/F)/zδ and
    // Vhalf = Side·|k|·ln([B]/Kd0): scan (Vhalf, |k|) and convert back.
    const fz = ovNum(ov, 'zDelta');
    const fkd = ovNum(ov, 'Kd0');
    const kFixed = fz !== undefined && fz !== 0 ? vt / Math.abs(fz) : undefined;
    let cands = vhalfKGrid(d, undefined, kFixed);
    if (fkd !== undefined && blocker > 0) {
      const ks = kFixed !== undefined ? [kFixed] : [0.01, 0.02, 0.035, 0.06, 0.1, 0.16].map((f) => f * d.xSpan);
      cands = ks.map((k) => ({ k, vhalf: side * k * Math.log(blocker / fkd) }));
    }
    const best = gridConductanceIV(d, dir, ovNum(ov, 'Gmax'), ovNum(ov, 'Erev'), cands);
    let gmax = (d.yMax - d.yMin) / d.xSpan;
    let erev = d.xMin + 0.5 * d.xSpan;
    let kd0 = blocker > 0 ? blocker : 1;
    let zd = 1;
    if (best) {
      gmax = best.gmax;
      erev = best.erev;
      zd = vt / best.k;
      if (blocker > 0) kd0 = blocker * Math.exp(-Math.max(-600, Math.min(600, (side * best.vhalf) / best.k)));
    }
    return withOverrides(
      WOODHULL_IV_PARAMS,
      [gmax, erev, kd0, zd, blocker, side, constOf(ov, TEMP_IN_MODEL)],
      ov,
    );
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.2, base[3]!, ...base.slice(4)],
    [base[0]!, base[1]!, base[2]! * 5, base[3]!, ...base.slice(4)],
    [base[0]!, base[1]!, base[2]!, base[3]! * 0.6, ...base.slice(4)],
    [base[0]!, base[1]!, base[2]!, base[3]! * 1.6, ...base.slice(4)],
  ],
  derivedParameters: woodhullDerived,
};

// ==================== 2. TIME COURSE (X = time) ====================

const HH_PARAMS: readonly ParameterSpec[] = [
  {
    name: 'A',
    description: 'Amplitude scale: the current with full activation and no inactivation (Y units)',
  },
  { name: 'TauM', description: 'Activation time constant τm (X units, e.g. ms)', defaultMin: 1e-9, positive: true },
  { name: 'TauH', description: 'Inactivation time constant τh (X units, e.g. ms)', defaultMin: 1e-9, positive: true },
  { name: 'Baseline', description: 'Holding current before the step (Y units)' },
  {
    name: 'N',
    description: 'Exponent of the activation gate (3 for Na⁺ channels, 4 for delayed-rectifier K⁺). Held constant',
    defaultFixedValue: 3,
    isConstantByDefault: true,
    defaultMin: 1,
    defaultMax: 8,
  },
  {
    name: 'T0',
    description: 'Time of the voltage step (X units). Held constant',
    defaultFixedValue: 0,
    isConstantByDefault: true,
  },
];

const HODGKIN_HUXLEY_CURRENT: EquationDefinition = {
  id: 'hodgkin_huxley_current',
  name: 'Hodgkin–Huxley current after a voltage step (m^N·h)',
  category: 'time_course',
  keywords: [...KW_EPHYS, 'Hodgkin-Huxley', 'm3h', 'activation', 'inactivation', 'sodium current', 'tau m', 'tau h'],
  formula:
    'Y = Baseline + A * (1 - exp(-(X - T0) / TauM))^N * exp(-(X - T0) / TauH) for X >= T0; Y = Baseline for X < T0',
  parameters: HH_PARAMS,
  evaluate: (x, p) => {
    const tm = p[1]!;
    const th = p[2]!;
    if (!(tm > 0) || !(th > 0)) return Number.NaN;
    return p[3]! + stepResponse(x - p[5]!, p[0]!, tm, th, p[4]!).value;
  },
  jacobian: (x, p, out) => {
    const t = stepResponse(x - p[5]!, p[0]!, p[1]!, p[2]!, p[4]!);
    out[0] = t.dA;
    out[1] = t.dTauM;
    out[2] = t.dTauH;
    out[3] = 1;
    out[4] = t.dN;
    out[5] = t.dT0;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const N = ovNum(ov, 'N') ?? 3;
    const t0 = ovNum(ov, 'T0') ?? 0;
    const tEnd = Math.max(d.xMax - t0, 1e-9 * d.xSpan, 1e-12);
    const tms = ovNum(ov, 'TauM') !== undefined ? [ovNum(ov, 'TauM')!] : logspace(tEnd * 0.002, tEnd * 0.3, 11);
    const ths = ovNum(ov, 'TauH') !== undefined ? [ovNum(ov, 'TauH')!] : logspace(tEnd * 0.01, tEnd * 20, 12);
    const n = d.xs.length;
    const basis = new Float64Array(n);
    const ones = new Float64Array(n).fill(1);
    const fixed = [ovNum(ov, 'A'), ovNum(ov, 'Baseline')];
    let best: { g: number[]; sse: number } | null = null;
    for (const tm of tms) {
      for (const th of ths) {
        for (let i = 0; i < n; i++) basis[i] = stepResponse(d.xs[i]! - t0, 1, tm, th, N).value;
        const pr = projectLinear([basis, ones], d.ys, fixed);
        if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, tm, th, pr.coefs[1]!], sse: pr.sse };
      }
    }
    const g = best?.g ?? [d.yMin - d.yMax, tEnd * 0.02, tEnd * 0.3, d.fy[0]!];
    return withOverrides(HH_PARAMS, [...g, N, t0], ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]! * 0.5, base[2]!, ...base.slice(3)],
    [base[0]!, base[1]! * 2, base[2]!, ...base.slice(3)],
    [base[0]!, base[1]!, base[2]! * 0.5, ...base.slice(3)],
    [base[0]!, base[1]!, base[2]! * 2, ...base.slice(3)],
  ],
  derivedParameters: (p) => {
    const { tp, frac } = stepPeak(p.TauM!, p.TauH!, p.N!);
    return { TimeToPeak: tp, PeakAmplitude: p.A! * frac };
  },
};

/** Single-exponential rise from Y0 toward a plateau: shared by recovery and FRAP models. */
function riseValue(x: number, y0: number, plateau: number, tau: number): number {
  if (!(tau > 0)) return Number.NaN;
  return plateau - (plateau - y0) * clampedExp(-x / tau);
}

function riseJacobian(x: number, y0: number, plateau: number, tau: number, out: Float64Array): void {
  const e = clampedExp(-x / tau);
  out[0] = e;
  out[1] = 1 - e;
  out[2] = (-(plateau - y0) * e * x) / (tau * tau);
}

/** Grid over τ with (Y0, Plateau) solved by least squares. */
function riseGuess(
  d: Prepared,
  fixedY0: number | undefined,
  fixedPlateau: number | undefined,
  fixedTau: number | undefined,
): [number, number, number] {
  const taus = fixedTau !== undefined ? [fixedTau] : tauGrid(d, 40);
  const n = d.xs.length;
  const e = new Float64Array(n);
  const oe = new Float64Array(n);
  let best: { g: [number, number, number]; sse: number } | null = null;
  for (const tau of taus) {
    for (let i = 0; i < n; i++) {
      e[i] = clampedExp(-d.xs[i]! / tau);
      oe[i] = 1 - e[i]!;
    }
    const pr = projectLinear([e, oe], d.ys, [fixedY0, fixedPlateau]);
    if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, pr.coefs[1]!, tau], sse: pr.sse };
  }
  return best?.g ?? [d.fy[0]!, d.fy[d.fy.length - 1]!, 0.25 * d.xSpan];
}

const RECOVERY_PARAMS: readonly ParameterSpec[] = [
  { name: 'Y0', description: 'Fraction available at zero recovery interval (extrapolated)' },
  { name: 'Plateau', description: 'Fraction available after complete recovery (1 for normalized data)' },
  { name: 'Tau', description: 'Time constant of recovery τ (X units, e.g. ms)', defaultMin: 1e-12, positive: true },
];

const RECOVERY_FROM_INACTIVATION: EquationDefinition = {
  id: 'recovery_from_inactivation',
  name: 'Recovery from inactivation (single exponential)',
  category: 'time_course',
  keywords: [...KW_EPHYS, 'recovery from inactivation', 'paired pulse', 'two-pulse', 'repriming', 'tau'],
  formula: 'Y = Plateau - (Plateau - Y0) * exp(-X / Tau); X = recovery interval',
  parameters: RECOVERY_PARAMS,
  evaluate: (x, p) => riseValue(x, p[0]!, p[1]!, p[2]!),
  jacobian: (x, p, out) => riseJacobian(x, p[0]!, p[1]!, p[2]!, out),
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    return withOverrides(
      RECOVERY_PARAMS,
      riseGuess(d, ovNum(ov, 'Y0'), ovNum(ov, 'Plateau'), ovNum(ov, 'Tau')),
      ov,
    );
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.3],
    [base[0]!, base[1]!, base[2]! * 3],
  ],
  derivedParameters: (p) => ({
    HalfTime: Math.LN2 * p.Tau!,
    RateConstant: 1 / p.Tau!,
  }),
};

const THREE_PHASE_PARAMS: readonly ParameterSpec[] = [
  { name: 'Plateau', description: 'Asymptotic Y at infinite X' },
  { name: 'SpanFast', description: 'Amplitude of the fast component at X = 0' },
  { name: 'SpanMedium', description: 'Amplitude of the intermediate component at X = 0' },
  { name: 'SpanSlow', description: 'Amplitude of the slow component at X = 0' },
  { name: 'KFast', description: 'Fast rate constant (1/X)', defaultMin: 1e-15, positive: true },
  { name: 'KMedium', description: 'Intermediate rate constant (1/X)', defaultMin: 1e-15, positive: true },
  { name: 'KSlow', description: 'Slow rate constant (1/X)', defaultMin: 1e-15, positive: true },
];

/**
 * Three-phase exponential decay (sum of three exponentials with a plateau). Listed with the other
 * exponentials and cross-listed under Time course.
 */
export const THREE_PHASE_DECAY_EQUATION: EquationDefinition = {
  id: 'three_phase_decay',
  name: 'Three phase decay',
  category: 'exponential_growth',
  keywords: ['triexponential', 'multi-exponential', 'weighted tau', 'current decay', 'fluorescence decay'],
  formula:
    'Y = Plateau + SpanFast * exp(-KFast * X) + SpanMedium * exp(-KMedium * X) + SpanSlow * exp(-KSlow * X); TauWeighted = sum(Span_i / K_i) / sum(Span_i)',
  parameters: THREE_PHASE_PARAMS,
  evaluate: (x, p) =>
    p[0]! + p[1]! * clampedExp(-p[4]! * x) + p[2]! * clampedExp(-p[5]! * x) + p[3]! * clampedExp(-p[6]! * x),
  jacobian: (x, p, out) => {
    const e1 = clampedExp(-p[4]! * x);
    const e2 = clampedExp(-p[5]! * x);
    const e3 = clampedExp(-p[6]! * x);
    out[0] = 1;
    out[1] = e1;
    out[2] = e2;
    out[3] = e3;
    out[4] = -p[1]! * x * e1;
    out[5] = -p[2]! * x * e2;
    out[6] = -p[3]! * x * e3;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 1000);
    const n = d.xs.length;
    let uniq = 1;
    for (let i = 1; i < n; i++) if (d.xs[i]! > d.xs[i - 1]!) uniq++;
    const dx = d.xSpan / Math.max(uniq - 1, 1);
    const kLo = 0.3 / d.xSpan;
    const kHi = Math.max(kLo * 40, Math.min(1 / dx, 2000 / d.xSpan));
    const grid = logspace(kLo, kHi, 10);
    const names = ['KFast', 'KMedium', 'KSlow'] as const;
    const fixedK = names.map((nm) => ovNum(ov, nm));
    const lists = fixedK.map((f) => (f !== undefined ? [f] : grid));
    // Work in shifted time u = X − Xmin so amplitudes stay O(data) for any X offset.
    const u = d.xs.map((v) => v - d.xMin);
    const ones = new Float64Array(n).fill(1);
    const e1 = new Float64Array(n);
    const e2 = new Float64Array(n);
    const e3 = new Float64Array(n);
    const back = (k: number): number => Math.exp(Math.max(-700, Math.min(600, k * d.xMin)));
    const fixedSpan = (nm: string, k: number): number | undefined => {
      const v = ovNum(ov, nm);
      return v === undefined ? undefined : v / back(k);
    };
    let best: { g: number[]; sse: number } | null = null;
    for (const k1 of lists[0]!) {
      for (let i = 0; i < n; i++) e1[i] = Math.exp(-k1 * u[i]!);
      for (const k2 of lists[1]!) {
        if (fixedK[0] === undefined && fixedK[1] === undefined && !(k1 > k2)) continue;
        for (let i = 0; i < n; i++) e2[i] = Math.exp(-k2 * u[i]!);
        for (const k3 of lists[2]!) {
          if (fixedK[1] === undefined && fixedK[2] === undefined && !(k2 > k3)) continue;
          for (let i = 0; i < n; i++) e3[i] = Math.exp(-k3 * u[i]!);
          const pr = projectLinear([ones, e1, e2, e3], d.ys, [
            ovNum(ov, 'Plateau'),
            fixedSpan('SpanFast', k1),
            fixedSpan('SpanMedium', k2),
            fixedSpan('SpanSlow', k3),
          ]);
          if (pr && (!best || pr.sse < best.sse)) {
            best = {
              g: [
                pr.coefs[0]!,
                pr.coefs[1]! * back(k1),
                pr.coefs[2]! * back(k2),
                pr.coefs[3]! * back(k3),
                k1,
                k2,
                k3,
              ],
              sse: pr.sse,
            };
          }
        }
      }
    }
    const span0 = d.fy[0]! - d.fy[d.fy.length - 1]!;
    const fallback = [
      d.fy[d.fy.length - 1]!,
      span0 / 3,
      span0 / 3,
      span0 / 3,
      10 / d.xSpan,
      3 / d.xSpan,
      1 / d.xSpan,
    ];
    return withOverrides(THREE_PHASE_PARAMS, best?.g ?? fallback, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]!, base[3]!, base[4]! * 1.5, base[5]!, base[6]! * 0.67],
    [base[0]!, base[1]!, base[2]!, base[3]!, base[4]! * 0.67, base[5]!, base[6]! * 1.5],
    [base[0]!, base[1]!, base[2]!, base[3]!, base[4]! * 2, base[5]! * 0.5, base[6]!],
  ],
  derivedParameters: (p) => {
    const spans = [p.SpanFast!, p.SpanMedium!, p.SpanSlow!];
    const taus = [1 / p.KFast!, 1 / p.KMedium!, 1 / p.KSlow!];
    const total = spans[0]! + spans[1]! + spans[2]!;
    return {
      Y0: p.Plateau! + total,
      TauFast: taus[0]!,
      TauMedium: taus[1]!,
      TauSlow: taus[2]!,
      TauWeighted:
        total !== 0 ? (spans[0]! * taus[0]! + spans[1]! * taus[1]! + spans[2]! * taus[2]!) / total : Number.NaN,
      PercentFast: total !== 0 ? (100 * spans[0]!) / total : Number.NaN,
      PercentMedium: total !== 0 ? (100 * spans[1]!) / total : Number.NaN,
      PercentSlow: total !== 0 ? (100 * spans[2]!) / total : Number.NaN,
    };
  },
};

const KW_SYNAPTIC = [...KW_EPHYS, 'synaptic', 'EPSC', 'IPSC', 'mEPSC', 'mIPSC', 'PSC', 'EPSP', 'event'] as const;

const ALPHA_PARAMS: readonly ParameterSpec[] = [
  { name: 'A', description: 'Peak amplitude above baseline (Y units; negative for inward currents)' },
  {
    name: 'Tau',
    description: 'Time constant τ, equal to the time from onset to peak (X units, e.g. ms)',
    defaultMin: 1e-9,
    positive: true,
  },
  { name: 'T0', description: 'Onset time (X units)' },
  { name: 'Baseline', description: 'Baseline before the event (Y units)' },
];

const SYNAPTIC_ALPHA: EquationDefinition = {
  id: 'synaptic_alpha',
  name: 'Alpha function synaptic current',
  category: 'time_course',
  keywords: [...KW_SYNAPTIC, 'alpha function'],
  formula: 'Y = Baseline + A * ((X - T0) / Tau) * exp(1 - (X - T0) / Tau) for X >= T0; Y = Baseline for X < T0',
  parameters: ALPHA_PARAMS,
  evaluate: (x, p) => {
    const tau = p[1]!;
    if (!(tau > 0)) return Number.NaN;
    const s = (x - p[2]!) / tau;
    return s <= 0 ? p[3]! : p[3]! + p[0]! * s * Math.exp(1 - s);
  },
  jacobian: (x, p, out) => {
    const A = p[0]!;
    const tau = p[1]!;
    const s = (x - p[2]!) / tau;
    out[3] = 1;
    if (s <= 0) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      return;
    }
    const e = Math.exp(1 - s);
    out[0] = s * e;
    out[1] = (A * e * s * (s - 1)) / tau;
    out[2] = (-A * e * (1 - s)) / tau;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const ev = eventSummary(d);
    const t0s = ovNum(ov, 'T0') !== undefined ? [ovNum(ov, 'T0')!] : onsetGrid(d, ev.peakX, 12);
    const n = d.xs.length;
    const basis = new Float64Array(n);
    const ones = new Float64Array(n).fill(1);
    const fixed = [ovNum(ov, 'A'), ovNum(ov, 'Baseline')];
    let best: { g: number[]; sse: number } | null = null;
    for (const t0 of t0s) {
      const rise = Math.max(ev.peakX - t0, 1e-3 * d.xSpan);
      const taus = ovNum(ov, 'Tau') !== undefined ? [ovNum(ov, 'Tau')!] : [0.5, 0.7, 1, 1.4, 2].map((f) => f * rise);
      for (const tau of taus) {
        for (let i = 0; i < n; i++) basis[i] = alphaShape((d.xs[i]! - t0) / tau);
        const pr = projectLinear([basis, ones], d.ys, fixed);
        if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, tau, t0, pr.coefs[1]!], sse: pr.sse };
      }
    }
    const g = best?.g ?? [ev.peakY - ev.baseline, Math.max(ev.peakX - d.xMin, 0.05 * d.xSpan), d.xMin, ev.baseline];
    return withOverrides(ALPHA_PARAMS, g, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]! * 0.6, base[2]!, base[3]!],
    [base[0]!, base[1]! * 1.6, base[2]!, base[3]!],
  ],
  derivedParameters: (p) => {
    const tau = p.Tau!;
    return {
      TimeToPeak: tau,
      Rise10to90: tau * (ALPHA_S90 - ALPHA_S10),
      HalfWidth: tau * (ALPHA_S50_DECAY - ALPHA_S50_RISE),
      Charge: p.A! * Math.E * tau,
    };
  },
};

const DEXP_PARAMS: readonly ParameterSpec[] = [
  { name: 'A', description: 'Peak amplitude above baseline (Y units; negative for inward currents)' },
  { name: 'TauRise', description: 'Rise time constant (X units, e.g. ms)', defaultMin: 1e-9, positive: true },
  { name: 'TauDecay', description: 'Decay time constant (X units, e.g. ms)', defaultMin: 1e-9, positive: true },
  { name: 'T0', description: 'Onset time (X units)' },
  { name: 'Baseline', description: 'Baseline before the event (Y units)' },
];

/** Peak-normalized difference of exponentials w(s) (0 at onset, 1 at the peak). */
function dexpShape(s: number, tr: number, td: number): number {
  if (!(tr > 0) || !(td > 0)) return Number.NaN;
  if (s <= 0) return 0;
  const a = 1 / tr;
  const b = 1 / td;
  const tp = diffExpPeakTime(a, b);
  return diffExp(s, a, b).h / diffExp(tp, a, b).h;
}

const SYNAPTIC_DOUBLE_EXPONENTIAL: EquationDefinition = {
  id: 'synaptic_double_exponential',
  name: 'Double-exponential synaptic current (rise and decay)',
  category: 'time_course',
  keywords: [...KW_SYNAPTIC, 'double exponential', 'difference of exponentials', 'rise time', 'decay time'],
  formula:
    'tpeak = TauRise * TauDecay * ln(TauDecay / TauRise) / (TauDecay - TauRise); Y = Baseline + A * (exp(-(X - T0) / TauDecay) - exp(-(X - T0) / TauRise)) / (exp(-tpeak / TauDecay) - exp(-tpeak / TauRise)) for X >= T0; Y = Baseline for X < T0',
  parameters: DEXP_PARAMS,
  evaluate: (x, p) => {
    const w = dexpShape(x - p[3]!, p[1]!, p[2]!);
    return Number.isNaN(w) ? w : p[4]! + p[0]! * w;
  },
  jacobian: (x, p, out) => {
    const A = p[0]!;
    const tr = p[1]!;
    const td = p[2]!;
    const s = x - p[3]!;
    out[4] = 1;
    if (s <= 0 || !(tr > 0) || !(td > 0)) {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }
    const a = 1 / tr;
    const b = 1 / td;
    const tp = diffExpPeakTime(a, b);
    const hs = diffExp(s, a, b);
    const hp = diffExp(tp, a, b);
    const w = hs.h / hp.h;
    // ln w = ln H(s) − ln H(tp); tp is a stationary point of H, so the dtp terms vanish.
    const dLnWdDelta = hs.hd / hs.h - hp.hd / hp.h; // at fixed b
    const dLnWdBAtFixedDelta = tp - s;
    out[0] = w;
    out[1] = A * w * dLnWdDelta * (-a * a); // ∂/∂a|b = ∂/∂δ|b; τr = 1/a
    out[2] = A * w * (dLnWdBAtFixedDelta - dLnWdDelta) * (-b * b); // ∂/∂b|a; τd = 1/b
    out[3] = (-A * (Math.exp(-a * s) - b * hs.h)) / hp.h;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const ev = eventSummary(d);
    const t0s = ovNum(ov, 'T0') !== undefined ? [ovNum(ov, 'T0')!] : onsetGrid(d, ev.peakX, 8);
    const n = d.xs.length;
    const basis = new Float64Array(n);
    const ones = new Float64Array(n).fill(1);
    const fixed = [ovNum(ov, 'A'), ovNum(ov, 'Baseline')];
    const fTr = ovNum(ov, 'TauRise');
    const fTd = ovNum(ov, 'TauDecay');
    let best: { g: number[]; sse: number } | null = null;
    for (const t0 of t0s) {
      const rise = Math.max(ev.peakX - t0, 1e-3 * d.xSpan);
      const tail = Math.max(d.xMax - ev.peakX, rise);
      const trs = fTr !== undefined ? [fTr] : [0.08, 0.2, 0.4].map((f) => f * rise);
      const tds = fTd !== undefined ? [fTd] : logspace(0.7 * rise, Math.max(1.5 * rise, 0.8 * tail), 6);
      for (const tr of trs) {
        for (const td of tds) {
          if (fTr === undefined && fTd === undefined && !(td > tr * 1.05)) continue;
          for (let i = 0; i < n; i++) basis[i] = dexpShape(d.xs[i]! - t0, tr, td);
          const pr = projectLinear([basis, ones], d.ys, fixed);
          if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, tr, td, t0, pr.coefs[1]!], sse: pr.sse };
        }
      }
    }
    const rise0 = Math.max(ev.peakX - d.xMin, 0.02 * d.xSpan);
    const g = best?.g ?? [ev.peakY - ev.baseline, 0.2 * rise0, 2 * rise0, d.xMin, ev.baseline];
    return withOverrides(DEXP_PARAMS, g, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]! * 0.5, base[2]!, base[3]!, base[4]!],
    [base[0]!, base[1]!, base[2]! * 1.8, base[3]!, base[4]!],
    [base[0]!, base[1]! * 1.5, base[2]! * 0.7, base[3]!, base[4]!],
  ],
  derivedParameters: (p) => {
    const tr = Math.min(p.TauRise!, p.TauDecay!);
    const td = Math.max(p.TauRise!, p.TauDecay!);
    if (!(tr > 0) || !(td > 0)) return {} as Record<string, number>;
    const a = 1 / tr;
    const b = 1 / td;
    const tp = diffExpPeakTime(a, b);
    const w = (s: number): number => dexpShape(s, tr, td);
    const s10 = bisect(w, 0, tp, 0.1, true);
    const s90 = bisect(w, 0, tp, 0.9, true);
    const s50a = bisect(w, 0, tp, 0.5, true);
    const s50b = bisect(w, tp, tp + 60 * td, 0.5, false);
    return {
      TimeToPeak: tp,
      Rise10to90: s90 - s10,
      HalfWidth: s50b - s50a,
      Charge: (p.A! * tr * td) / diffExp(tp, a, b).h,
    };
  },
};

const CA_TRANSIENT_PARAMS: readonly ParameterSpec[] = [
  {
    name: 'A',
    description:
      'Amplitude scale (Y units, e.g. ΔF/F0). The observed peak is smaller when the decay overlaps the rise; see PeakAmplitude',
  },
  { name: 'TauRise', description: 'Rise time constant (X units, e.g. s or ms)', defaultMin: 1e-12, positive: true },
  { name: 'TauDecay', description: 'Decay time constant (X units)', defaultMin: 1e-12, positive: true },
  { name: 'T0', description: 'Onset time (X units)' },
  { name: 'Baseline', description: 'Baseline before the transient (Y units, e.g. F0 or 0 for ΔF/F0)' },
];

const CALCIUM_TRANSIENT: EquationDefinition = {
  id: 'calcium_transient',
  name: 'Calcium transient (exponential rise and decay)',
  category: 'time_course',
  keywords: [...KW_IMAGING, 'calcium transient', 'Ca2+ transient', 'dF/F', 'GCaMP', 'fluo-4', 'fura-2', 'rise time', 'decay time', 'half-decay'],
  formula:
    'Y = Baseline + A * (1 - exp(-(X - T0) / TauRise)) * exp(-(X - T0) / TauDecay) for X >= T0; Y = Baseline for X < T0',
  parameters: CA_TRANSIENT_PARAMS,
  evaluate: (x, p) => {
    const tr = p[1]!;
    const td = p[2]!;
    if (!(tr > 0) || !(td > 0)) return Number.NaN;
    return p[4]! + stepResponse(x - p[3]!, p[0]!, tr, td, 1).value;
  },
  jacobian: (x, p, out) => {
    const t = stepResponse(x - p[3]!, p[0]!, p[1]!, p[2]!, 1);
    out[0] = t.dA;
    out[1] = t.dTauM;
    out[2] = t.dTauH;
    out[3] = t.dT0;
    out[4] = 1;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const ev = eventSummary(d);
    const t0s = ovNum(ov, 'T0') !== undefined ? [ovNum(ov, 'T0')!] : onsetGrid(d, ev.peakX, 8);
    const n = d.xs.length;
    const basis = new Float64Array(n);
    const ones = new Float64Array(n).fill(1);
    const fixed = [ovNum(ov, 'A'), ovNum(ov, 'Baseline')];
    const fTr = ovNum(ov, 'TauRise');
    const fTd = ovNum(ov, 'TauDecay');
    let best: { g: number[]; sse: number } | null = null;
    for (const t0 of t0s) {
      const rise = Math.max(ev.peakX - t0, 1e-3 * d.xSpan);
      const tail = Math.max(d.xMax - ev.peakX, rise);
      const trs = fTr !== undefined ? [fTr] : [0.1, 0.25, 0.5, 1].map((f) => f * rise);
      const tds = fTd !== undefined ? [fTd] : logspace(0.7 * rise, Math.max(2 * rise, 1.5 * tail), 7);
      for (const tr of trs) {
        for (const td of tds) {
          for (let i = 0; i < n; i++) basis[i] = stepResponse(d.xs[i]! - t0, 1, tr, td, 1).value;
          const pr = projectLinear([basis, ones], d.ys, fixed);
          if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, tr, td, t0, pr.coefs[1]!], sse: pr.sse };
        }
      }
    }
    const rise0 = Math.max(ev.peakX - d.xMin, 0.02 * d.xSpan);
    const g = best?.g ?? [ev.peakY - ev.baseline, 0.3 * rise0, 3 * rise0, d.xMin, ev.baseline];
    return withOverrides(CA_TRANSIENT_PARAMS, g, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]! * 0.5, base[2]!, base[3]!, base[4]!],
    [base[0]!, base[1]! * 2, base[2]!, base[3]!, base[4]!],
    [base[0]!, base[1]!, base[2]! * 0.6, base[3]!, base[4]!],
    [base[0]!, base[1]!, base[2]! * 1.7, base[3]!, base[4]!],
  ],
  derivedParameters: (p) => {
    const tr = p.TauRise!;
    const td = p.TauDecay!;
    if (!(tr > 0) || !(td > 0)) return {} as Record<string, number>;
    const { tp, frac } = stepPeak(tr, td, 1);
    const shape = (s: number): number => stepResponse(s, 1, tr, td, 1).value;
    const sHalf = bisect(shape, tp, tp + 60 * td + 60 * tr, 0.5 * frac, false);
    return {
      PeakAmplitude: p.A! * frac,
      TimeToPeak: tp,
      HalfDecayTime: sHalf - tp,
    };
  },
};

const BLEACH_PARAMS: readonly ParameterSpec[] = [
  { name: 'A', description: 'Amplitude of the decay of interest at X = 0 (Y units)' },
  { name: 'Tau', description: 'Time constant of the decay of interest (X units)', defaultMin: 1e-12, positive: true },
  { name: 'B', description: 'Amplitude of the photobleaching component at X = 0 (Y units)' },
  {
    name: 'TauBleach',
    description:
      'Photobleaching time constant (X units), slower than Tau. Hold it constant at a value measured without stimulation if you have one',
    defaultMin: 1e-12,
    positive: true,
  },
  { name: 'C', description: 'Offset (background) at infinite time (Y units)' },
];

const BLEACH_CORRECTED_DECAY: EquationDefinition = {
  id: 'bleach_corrected_decay',
  name: 'Exponential decay with photobleaching (exponential bleach term)',
  category: 'time_course',
  keywords: [...KW_IMAGING, 'photobleaching', 'bleach correction', 'calcium decay', 'decay time'],
  formula: 'Y = A * exp(-X / Tau) + B * exp(-X / TauBleach) + C',
  parameters: BLEACH_PARAMS,
  evaluate: (x, p) => {
    const tau = p[1]!;
    const tb = p[3]!;
    if (!(tau > 0) || !(tb > 0)) return Number.NaN;
    return p[0]! * clampedExp(-x / tau) + p[2]! * clampedExp(-x / tb) + p[4]!;
  },
  jacobian: (x, p, out) => {
    const tau = p[1]!;
    const tb = p[3]!;
    const e1 = clampedExp(-x / tau);
    const e2 = clampedExp(-x / tb);
    out[0] = e1;
    out[1] = (p[0]! * e1 * x) / (tau * tau);
    out[2] = e2;
    out[3] = (p[2]! * e2 * x) / (tb * tb);
    out[4] = 1;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const n = d.xs.length;
    const u = d.xs.map((v) => v - d.xMin);
    const back = (tau: number): number => Math.exp(Math.max(-700, Math.min(600, d.xMin / tau)));
    const grid = logspace(d.xSpan / 300, d.xSpan * 20, 14);
    const fTau = ovNum(ov, 'Tau');
    const fTb = ovNum(ov, 'TauBleach');
    const taus = fTau !== undefined ? [fTau] : grid;
    const tbs = fTb !== undefined ? [fTb] : grid;
    const ones = new Float64Array(n).fill(1);
    const e1 = new Float64Array(n);
    const e2 = new Float64Array(n);
    const fA = ovNum(ov, 'A');
    const fB = ovNum(ov, 'B');
    let best: { g: number[]; sse: number } | null = null;
    for (const tau of taus) {
      for (let i = 0; i < n; i++) e1[i] = Math.exp(-u[i]! / tau);
      for (const tb of tbs) {
        if (fTau === undefined && fTb === undefined && !(tb > tau * 1.5)) continue;
        for (let i = 0; i < n; i++) e2[i] = Math.exp(-u[i]! / tb);
        const pr = projectLinear([e1, e2, ones], d.ys, [
          fA === undefined ? undefined : fA / back(tau),
          fB === undefined ? undefined : fB / back(tb),
          ovNum(ov, 'C'),
        ]);
        if (pr && (!best || pr.sse < best.sse)) {
          best = { g: [pr.coefs[0]! * back(tau), tau, pr.coefs[1]! * back(tb), tb, pr.coefs[2]!], sse: pr.sse };
        }
      }
    }
    const span = d.fy[0]! - d.fy[d.fy.length - 1]!;
    const g = best?.g ?? [0.7 * span, 0.1 * d.xSpan, 0.3 * span, 3 * d.xSpan, d.fy[d.fy.length - 1]!];
    return withOverrides(BLEACH_PARAMS, g, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]! * 0.5, base[2]!, base[3]!, base[4]!],
    [base[0]!, base[1]! * 2, base[2]!, base[3]!, base[4]!],
    [base[0]!, base[1]!, base[2]!, base[3]! * 2, base[4]!],
  ],
  derivedParameters: (p) => ({
    HalfLife: Math.LN2 * p.Tau!,
    BleachHalfLife: Math.LN2 * p.TauBleach!,
  }),
};

const FRAP_FPRE: ParameterSpec = {
  name: 'Fpre',
  description: 'Pre-bleach intensity (1 for data normalized to the pre-bleach level). Held constant',
  defaultFixedValue: 1,
  isConstantByDefault: true,
};

const FRAP_PARAMS: readonly ParameterSpec[] = [
  { name: 'Y0', description: 'Intensity immediately after the bleach (X = 0)' },
  { name: 'Ymax', description: 'Recovered plateau intensity' },
  { name: 'Tau', description: 'Recovery time constant (X units)', defaultMin: 1e-12, positive: true },
  FRAP_FPRE,
];

function mobileFractions(p: Readonly<Record<string, number>>): Record<string, number> {
  const denom = p.Fpre! - p.Y0!;
  const mobile = denom !== 0 ? (p.Ymax! - p.Y0!) / denom : Number.NaN;
  return { MobileFraction: mobile, ImmobileFraction: 1 - mobile };
}

const KW_FRAP = [...KW_IMAGING, 'FRAP', 'fluorescence recovery after photobleaching', 'mobile fraction', 'immobile fraction', 'diffusion', 'half-time'] as const;

const FRAP_RECOVERY: EquationDefinition = {
  id: 'frap_recovery',
  name: 'FRAP recovery, single exponential (mobile fraction)',
  category: 'time_course',
  keywords: KW_FRAP,
  formula:
    'Y = Y0 + (Ymax - Y0) * (1 - exp(-X / Tau)); X = time after the bleach; MobileFraction = (Ymax - Y0) / (Fpre - Y0)',
  parameters: FRAP_PARAMS,
  evaluate: (x, p) => riseValue(x, p[0]!, p[1]!, p[2]!),
  jacobian: (x, p, out) => {
    riseJacobian(x, p[0]!, p[1]!, p[2]!, out);
    out[3] = 0;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const g = riseGuess(d, ovNum(ov, 'Y0'), ovNum(ov, 'Ymax'), ovNum(ov, 'Tau'));
    return withOverrides(FRAP_PARAMS, [...g, constOf(ov, FRAP_FPRE)], ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.3, base[3]!],
    [base[0]!, base[1]!, base[2]! * 3, base[3]!],
  ],
  derivedParameters: (p) => ({
    HalfTime: Math.LN2 * p.Tau!,
    ...mobileFractions(p),
  }),
};

const FRAP2_PARAMS: readonly ParameterSpec[] = [
  { name: 'Y0', description: 'Intensity immediately after the bleach (X = 0)' },
  { name: 'Ymax', description: 'Recovered plateau intensity' },
  {
    name: 'Fraction1',
    description: 'Fraction of the recovery carried by the fast component (0–1)',
    defaultMin: 0,
    defaultMax: 1,
  },
  { name: 'Tau1', description: 'Fast recovery time constant (X units)', defaultMin: 1e-12, positive: true },
  { name: 'Tau2', description: 'Slow recovery time constant (X units)', defaultMin: 1e-12, positive: true },
  FRAP_FPRE,
];

const FRAP_RECOVERY_TWO_PHASE: EquationDefinition = {
  id: 'frap_recovery_two_phase',
  name: 'FRAP recovery, two exponentials (mobile fraction)',
  category: 'time_course',
  keywords: [...KW_FRAP, 'biexponential', 'two components'],
  formula:
    'Y = Y0 + (Ymax - Y0) * (Fraction1 * (1 - exp(-X / Tau1)) + (1 - Fraction1) * (1 - exp(-X / Tau2))); MobileFraction = (Ymax - Y0) / (Fpre - Y0)',
  parameters: FRAP2_PARAMS,
  evaluate: (x, p) => {
    const t1 = p[3]!;
    const t2 = p[4]!;
    if (!(t1 > 0) || !(t2 > 0)) return Number.NaN;
    const f = p[2]!;
    const s = f * (1 - clampedExp(-x / t1)) + (1 - f) * (1 - clampedExp(-x / t2));
    return p[0]! + (p[1]! - p[0]!) * s;
  },
  jacobian: (x, p, out) => {
    const span = p[1]! - p[0]!;
    const f = p[2]!;
    const t1 = p[3]!;
    const t2 = p[4]!;
    const e1 = clampedExp(-x / t1);
    const e2 = clampedExp(-x / t2);
    const g1 = 1 - e1;
    const g2 = 1 - e2;
    const s = f * g1 + (1 - f) * g2;
    out[0] = 1 - s;
    out[1] = s;
    out[2] = span * (g1 - g2);
    out[3] = (-span * f * e1 * x) / (t1 * t1);
    out[4] = (-span * (1 - f) * e2 * x) / (t2 * t2);
    out[5] = 0;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const n = d.xs.length;
    const grid = tauGrid(d, 14);
    const fT1 = ovNum(ov, 'Tau1');
    const fT2 = ovNum(ov, 'Tau2');
    const t1s = fT1 !== undefined ? [fT1] : grid;
    const t2s = fT2 !== undefined ? [fT2] : grid;
    const fracs = ovNum(ov, 'Fraction1') !== undefined ? [ovNum(ov, 'Fraction1')!] : [0.3, 0.5, 0.7];
    const S = new Float64Array(n);
    const oS = new Float64Array(n);
    const fixed = [ovNum(ov, 'Y0'), ovNum(ov, 'Ymax')];
    let best: { g: number[]; sse: number } | null = null;
    for (const t1 of t1s) {
      for (const t2 of t2s) {
        if (fT1 === undefined && fT2 === undefined && !(t2 > t1 * 1.5)) continue;
        for (const f of fracs) {
          for (let i = 0; i < n; i++) {
            S[i] = f * (1 - clampedExp(-d.xs[i]! / t1)) + (1 - f) * (1 - clampedExp(-d.xs[i]! / t2));
            oS[i] = 1 - S[i]!;
          }
          const pr = projectLinear([oS, S], d.ys, fixed);
          if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, pr.coefs[1]!, f, t1, t2], sse: pr.sse };
        }
      }
    }
    const single = riseGuess(d, fixed[0], fixed[1], undefined);
    const g = best?.g ?? [single[0], single[1], 0.5, single[2] * 0.3, single[2] * 3];
    return withOverrides(FRAP2_PARAMS, [...g, constOf(ov, FRAP_FPRE)], ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, 0.3, base[3]!, base[4]!, base[5]!],
    [base[0]!, base[1]!, 0.7, base[3]!, base[4]!, base[5]!],
    [base[0]!, base[1]!, base[2]!, base[3]! * 0.5, base[4]! * 2, base[5]!],
  ],
  derivedParameters: (p) => ({
    HalfTime1: Math.LN2 * p.Tau1!,
    HalfTime2: Math.LN2 * p.Tau2!,
    ...mobileFractions(p),
  }),
};

// ==================== 3. CONCENTRATION (X = concentration) ====================

/** Grid over a positive half-saturation constant K for Y = Lo·(1 − f) + Hi·f, f = X/(X + K). */
function hyperbolicCalibrationGuess(
  d: Prepared,
  fixedLo: number | undefined,
  fixedHi: number | undefined,
  fixedK: number | undefined,
): [number, number, number] {
  const pos = d.fx.filter((v) => v > 0);
  const lo = pos.length > 0 ? pos[0]! : 1;
  const hi = pos.length > 0 ? pos[pos.length - 1]! : 1;
  const ks = fixedK !== undefined ? [fixedK] : logspace(lo / 10, hi * 10, 40);
  const n = d.xs.length;
  const f = new Float64Array(n);
  const of = new Float64Array(n);
  let best: { g: [number, number, number]; sse: number } | null = null;
  for (const K of ks) {
    for (let i = 0; i < n; i++) {
      const c = Math.max(d.xs[i]!, 0);
      f[i] = c / (c + K);
      of[i] = 1 - f[i]!;
    }
    const pr = projectLinear([of, f], d.ys, [fixedLo, fixedHi]);
    if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, pr.coefs[1]!, K], sse: pr.sse };
  }
  return best?.g ?? [d.yMin, d.yMax, Math.sqrt(lo * hi)];
}

const HILL_CA_PARAMS: readonly ParameterSpec[] = [
  { name: 'Bottom', description: 'Response at zero concentration (Y units)' },
  { name: 'Top', description: 'Response at saturating concentration (Y units)' },
  {
    name: 'Kd',
    description: 'Concentration giving the half-maximal response (X units, e.g. µM [Ca²⁺])',
    defaultMin: 1e-15,
    positive: true,
  },
  { name: 'n', description: 'Hill coefficient', defaultMin: 1e-3, positive: true },
];

const HILL_CALCIUM: EquationDefinition = {
  id: 'hill_calcium',
  name: 'Hill equation for Ca²⁺ dependence (Kd, n)',
  category: 'concentration',
  keywords: ['calcium', 'Ca2+ dependence', 'Ca2+ sensitivity', 'Hill coefficient', 'cooperativity', 'concentration-response', ...KW_EPHYS, ...KW_IMAGING],
  formula: 'Y = Bottom + (Top - Bottom) * X^n / (Kd^n + X^n)',
  parameters: HILL_CA_PARAMS,
  evaluate: (x, p) => {
    const kd = p[2]!;
    const n = p[3]!;
    if (!(kd > 0)) return Number.NaN;
    if (x <= 0) return n >= 0 ? p[0]! : p[1]!;
    return p[0]! + (p[1]! - p[0]!) * logistic(n * (Math.log(x) - Math.log(kd)));
  },
  jacobian: (x, p, out) => {
    const kd = p[2]!;
    const n = p[3]!;
    if (x <= 0) {
      out[0] = 1;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }
    const lr = Math.log(x) - Math.log(kd);
    const f = logistic(n * lr);
    const df = f * (1 - f);
    const span = p[1]! - p[0]!;
    out[0] = 1 - f;
    out[1] = f;
    out[2] = span * df * (-n / kd);
    out[3] = span * df * lr;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const pos = d.fx.filter((v) => v > 0);
    const lo = pos.length > 0 ? pos[0]! : 1;
    const hi = pos.length > 0 ? pos[pos.length - 1]! : 1;
    const kds = ovNum(ov, 'Kd') !== undefined ? [ovNum(ov, 'Kd')!] : logspace(lo / 3, hi * 3, 24);
    const ns = ovNum(ov, 'n') !== undefined ? [ovNum(ov, 'n')!] : [0.7, 1, 1.5, 2.5, 4];
    const N = d.xs.length;
    const f = new Float64Array(N);
    const of = new Float64Array(N);
    const fixed = [ovNum(ov, 'Bottom'), ovNum(ov, 'Top')];
    let best: { g: number[]; sse: number } | null = null;
    for (const kd of kds) {
      for (const nh of ns) {
        for (let i = 0; i < N; i++) {
          const xi = d.xs[i]!;
          f[i] = xi > 0 ? logistic(nh * (Math.log(xi) - Math.log(kd))) : 0;
          of[i] = 1 - f[i]!;
        }
        const pr = projectLinear([of, f], d.ys, fixed);
        if (pr && (!best || pr.sse < best.sse)) best = { g: [pr.coefs[0]!, pr.coefs[1]!, kd, nh], sse: pr.sse };
      }
    }
    return withOverrides(HILL_CA_PARAMS, best?.g ?? [d.yMin, d.yMax, Math.sqrt(lo * hi), 1], ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.3, base[3]!],
    [base[0]!, base[1]!, base[2]! * 3, base[3]!],
    [base[0]!, base[1]!, base[2]!, base[3]! * 0.5],
    [base[0]!, base[1]!, base[2]!, base[3]! * 2],
  ],
  derivedParameters: (p) => ({
    LogKd: Math.log10(p.Kd!),
    Span: p.Top! - p.Bottom!,
  }),
};

const RATIO_CAL_PARAMS: readonly ParameterSpec[] = [
  { name: 'Rmin', description: 'Ratio with no Ca²⁺ (Ca²⁺-free standard)' },
  { name: 'Rmax', description: 'Ratio at saturating Ca²⁺' },
  {
    name: 'Beta',
    description:
      'β: fluorescence at the denominator wavelength (e.g. 380 nm) in Ca²⁺-free over Ca²⁺-saturating conditions',
    defaultMin: 1e-12,
    positive: true,
  },
  {
    name: 'Kd',
    description: 'Dissociation constant of the indicator, in the units of X (default 224 nM, fura-2). Held constant',
    defaultFixedValue: 224,
    isConstantByDefault: true,
    defaultMin: 1e-15,
  },
];

const CALCIUM_RATIO_CALIBRATION: EquationDefinition = {
  id: 'calcium_ratio_calibration',
  name: 'Ratiometric Ca²⁺ indicator calibration (Grynkiewicz)',
  category: 'concentration',
  keywords: [...KW_IMAGING, 'calibration', 'Grynkiewicz', 'ratiometric', 'fura-2', 'indo-1', '340/380', 'Rmin', 'Rmax', 'Kd', 'beta'],
  formula:
    'Calibration fit (X = [Ca2+] of the standard, Y = ratio R): Y = Rmin + (Rmax - Rmin) * X / (X + Kd * Beta). Converts a ratio to [Ca2+] as [Ca2+] = Kd * Beta * (R - Rmin) / (Rmax - R)',
  parameters: RATIO_CAL_PARAMS,
  evaluate: (x, p) => {
    const K = p[3]! * p[2]!;
    if (!(K > 0)) return Number.NaN;
    const c = Math.max(x, 0);
    return p[0]! + ((p[1]! - p[0]!) * c) / (c + K);
  },
  jacobian: (x, p, out) => {
    const beta = p[2]!;
    const kd = p[3]!;
    const K = kd * beta;
    const c = Math.max(x, 0);
    const f = c / (c + K);
    const dfdK = -c / ((c + K) * (c + K));
    const span = p[1]! - p[0]!;
    out[0] = 1 - f;
    out[1] = f;
    out[2] = span * dfdK * kd;
    out[3] = span * dfdK * beta;
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const kd = constOf(ov, RATIO_CAL_PARAMS[3]!);
    const fb = ovNum(ov, 'Beta');
    const g = hyperbolicCalibrationGuess(
      d,
      ovNum(ov, 'Rmin'),
      ovNum(ov, 'Rmax'),
      fb !== undefined && kd > 0 ? fb * kd : undefined,
    );
    return withOverrides(RATIO_CAL_PARAMS, [g[0], g[1], kd > 0 ? g[2] / kd : 1, kd], ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.3, base[3]!],
    [base[0]!, base[1]!, base[2]! * 3, base[3]!],
  ],
  derivedParameters: (p) => ({
    KdEffective: p.Kd! * p.Beta!,
    DynamicRange: p.Rmax! / p.Rmin!,
  }),
};

const SINGLE_WL_PARAMS: readonly ParameterSpec[] = [
  { name: 'Fmin', description: 'Fluorescence with no Ca²⁺' },
  { name: 'Fmax', description: 'Fluorescence at saturating Ca²⁺' },
  {
    name: 'Kd',
    description: 'Dissociation constant of the indicator (X units, e.g. nM)',
    defaultMin: 1e-15,
    positive: true,
  },
];

const CALCIUM_SINGLE_WAVELENGTH_CALIBRATION: EquationDefinition = {
  id: 'calcium_single_wavelength_calibration',
  name: 'Single-wavelength Ca²⁺ indicator calibration (Fmin, Fmax, Kd)',
  category: 'concentration',
  keywords: [...KW_IMAGING, 'calibration', 'single wavelength', 'fluo-4', 'fluo-3', 'Oregon Green', 'Cal-520', 'GCaMP', 'Fmin', 'Fmax', 'Kd'],
  formula:
    'Calibration fit (X = [Ca2+] of the standard, Y = fluorescence F): Y = Fmin + (Fmax - Fmin) * X / (X + Kd). Converts F to [Ca2+] as [Ca2+] = Kd * (F - Fmin) / (Fmax - F)',
  parameters: SINGLE_WL_PARAMS,
  evaluate: (x, p) => {
    const K = p[2]!;
    if (!(K > 0)) return Number.NaN;
    const c = Math.max(x, 0);
    return p[0]! + ((p[1]! - p[0]!) * c) / (c + K);
  },
  jacobian: (x, p, out) => {
    const K = p[2]!;
    const c = Math.max(x, 0);
    const f = c / (c + K);
    out[0] = 1 - f;
    out[1] = f;
    out[2] = ((p[1]! - p[0]!) * -c) / ((c + K) * (c + K));
  },
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y);
    const g = hyperbolicCalibrationGuess(d, ovNum(ov, 'Fmin'), ovNum(ov, 'Fmax'), ovNum(ov, 'Kd'));
    return withOverrides(SINGLE_WL_PARAMS, g, ov);
  },
  multiStartSeeds: (_x, _y, base) => [
    [base[0]!, base[1]!, base[2]! * 0.3],
    [base[0]!, base[1]!, base[2]! * 3],
  ],
  derivedParameters: (p) => ({ DynamicRange: p.Fmax! / p.Fmin! }),
};

const GHK_RATIO_PARAMS: readonly ParameterSpec[] = [
  {
    name: 'PRatio',
    description: 'Permeability ratio P_B / P_A of the second ion B relative to the varied ion A',
    defaultMin: 0,
  },
  {
    name: 'Ai',
    description: 'Intracellular concentration of ion A (mM). Held constant',
    defaultFixedValue: 140,
    isConstantByDefault: true,
  },
  {
    name: 'Bi',
    description: 'Intracellular concentration of ion B (mM). Held constant',
    defaultFixedValue: 0,
    isConstantByDefault: true,
  },
  {
    name: 'Bo',
    description: 'Extracellular concentration of ion B (mM) when no A is added. Held constant',
    defaultFixedValue: 140,
    isConstantByDefault: true,
  },
  {
    name: 'Subst',
    description:
      '1 if each mM of A added outside replaces 1 mM of B ([B]o = Bo − [A]o); 0 if [B]o stays at Bo. Held constant',
    defaultFixedValue: 0,
    isConstantByDefault: true,
  },
  {
    name: 'z',
    description: 'Valence shared by both ions (+1 monovalent cations, −1 monovalent anions). Held constant',
    defaultFixedValue: 1,
    isConstantByDefault: true,
  },
  TEMP_IN_MODEL,
];

function ghkRatioEval(conc: number, p: ArrayLike<number>): number {
  const r = p[0]!;
  const boEff = Math.max(p[3]! - p[4]! * conc, 0);
  const num = conc + r * boEff;
  const den = p[1]! + r * p[2]!;
  const z = p[5]!;
  if (!(num > 0) || !(den > 0) || z === 0) return Number.NaN;
  return (thermalVoltageMv(p[6]!) / z) * Math.log(num / den);
}

function ghkRatioJacobian(conc: number, p: ArrayLike<number>, out: Float64Array): void {
  const r = p[0]!;
  const bo = p[3]!;
  const subst = p[4]!;
  const z = p[5]!;
  const tc = p[6]!;
  const active = bo - subst * conc > 0;
  const boEff = active ? bo - subst * conc : 0;
  const num = conc + r * boEff;
  const den = p[1]! + r * p[2]!;
  const c = thermalVoltageMv(tc) / z;
  const e = c * Math.log(num / den);
  out[0] = c * (boEff / num - p[2]! / den);
  out[1] = -c / den;
  out[2] = (-c * r) / den;
  out[3] = active ? (c * r) / num : 0;
  out[4] = active ? (-c * r * conc) / num : 0;
  out[5] = -e / z;
  out[6] = e / (tc + KELVIN_OFFSET);
}

function ghkRatioGuess(concs: readonly number[], erevs: readonly number[], ov?: Readonly<Record<string, number>>): number[] {
  const cst = GHK_RATIO_PARAMS.map((s) => constOf(ov, s));
  const ai = cst[1]!;
  const bi = cst[2]!;
  const bo = cst[3]!;
  const subst = cst[4]!;
  const z = cst[5]!;
  const vt = thermalVoltageMv(cst[6]!);
  // Solve each point for the ratio: [A]o + r·Bo_eff = e·(Ai + r·Bi), e = exp(z·E/(RT/F)).
  const est: number[] = [];
  for (let i = 0; i < concs.length; i++) {
    const conc = concs[i]!;
    const e = Math.exp(Math.max(-700, Math.min(700, (z * erevs[i]!) / vt)));
    const boEff = Math.max(bo - subst * conc, 0);
    const denom = boEff - e * bi;
    if (Math.abs(denom) < 1e-300) continue;
    const r = (e * ai - conc) / denom;
    if (Number.isFinite(r) && r > 0) est.push(r);
  }
  const r = est.length > 0 ? medianOf(est) : 0.05;
  return withOverrides(GHK_RATIO_PARAMS, [r, ai, bi, bo, subst, z, cst[6]!], ov);
}

const GHK_RATIO_SEEDS = (_x: ArrayLike<number>, _y: ArrayLike<number>, base: readonly number[]): number[][] => [
  [base[0]! * 0.1, ...base.slice(1)],
  [base[0]! * 10, ...base.slice(1)],
];

const KW_SELECTIVITY = [...KW_EPHYS, 'GHK voltage equation', 'Goldman', 'reversal potential', 'selectivity', 'permeability ratio', 'PNa/PK', 'ion substitution', 'bi-ionic'] as const;

const GHK_PERMEABILITY_RATIO: EquationDefinition = {
  id: 'ghk_permeability_ratio',
  name: 'GHK reversal potential vs [A]o: permeability ratio of two ions',
  category: 'concentration',
  keywords: KW_SELECTIVITY,
  formula:
    'Bo_eff = max(Bo - Subst * X, 0); Y = (R * T / (z * F)) * ln((X + PRatio * Bo_eff) / (Ai + PRatio * Bi)); X = [A]o (mM), Y = reversal potential (mV)',
  parameters: GHK_RATIO_PARAMS,
  evaluate: (x, p) => ghkRatioEval(x, p),
  jacobian: (x, p, out) => ghkRatioJacobian(x, p, out),
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 100000);
    return ghkRatioGuess(d.fx, d.fy, ov);
  },
  multiStartSeeds: GHK_RATIO_SEEDS,
  derivedParameters: (p) => ({ InversePermeabilityRatio: 1 / p.PRatio! }),
};

const GHK_PERMEABILITY_RATIO_LOG: EquationDefinition = {
  id: 'ghk_permeability_ratio_log',
  name: 'GHK reversal potential vs log[A]o: permeability ratio of two ions',
  category: 'concentration',
  keywords: [...KW_SELECTIVITY, 'log concentration', 'Nernst slope'],
  formula:
    'A = 10^X (X = log10 [A]o, [A]o in mM); Bo_eff = max(Bo - Subst * A, 0); Y = (R * T / (z * F)) * ln((A + PRatio * Bo_eff) / (Ai + PRatio * Bi))',
  parameters: GHK_RATIO_PARAMS,
  evaluate: (x, p) => ghkRatioEval(Math.pow(10, x), p),
  jacobian: (x, p, out) => ghkRatioJacobian(Math.pow(10, x), p, out),
  initialGuess: (x, y, ov) => {
    const d = prepare(x, y, 100000);
    return ghkRatioGuess(
      d.fx.map((v) => Math.pow(10, v)),
      d.fy,
      ov,
    );
  },
  multiStartSeeds: GHK_RATIO_SEEDS,
  derivedParameters: (p) => ({ InversePermeabilityRatio: 1 / p.PRatio! }),
};

/** Models added for electrophysiology and imaging, in listing order (three-phase decay is separate). */
export const PHYSIOLOGY_EQUATIONS: readonly EquationDefinition[] = Object.freeze([
  // Voltage dependence
  BOLTZMANN_ACTIVATION,
  BOLTZMANN_ACTIVATION_NORMALIZED,
  BOLTZMANN_INACTIVATION,
  BOLTZMANN_INACTIVATION_NORMALIZED,
  DOUBLE_BOLTZMANN_ACTIVATION,
  LINEAR_IV,
  BOLTZMANN_IV,
  GHK_CURRENT,
  GHK_BOLTZMANN_IV,
  WOODHULL_BLOCK_FRACTION,
  WOODHULL_BLOCK_IV,
  // Time course
  HODGKIN_HUXLEY_CURRENT,
  RECOVERY_FROM_INACTIVATION,
  SYNAPTIC_ALPHA,
  SYNAPTIC_DOUBLE_EXPONENTIAL,
  CALCIUM_TRANSIENT,
  BLEACH_CORRECTED_DECAY,
  FRAP_RECOVERY,
  FRAP_RECOVERY_TWO_PHASE,
  // Concentration
  HILL_CALCIUM,
  CALCIUM_RATIO_CALIBRATION,
  CALCIUM_SINGLE_WAVELENGTH_CALIBRATION,
  GHK_PERMEABILITY_RATIO,
  GHK_PERMEABILITY_RATIO_LOG,
]);

/** Short aliases accepted by `getEquation()` for these models and the cross-listings. */
export const PHYSIOLOGY_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  boltzmann: 'boltzmann_activation',
  boltzmann_normalized: 'boltzmann_activation_normalized',
  steady_state_activation: 'boltzmann_activation',
  steady_state_inactivation: 'boltzmann_inactivation',
  h_infinity: 'boltzmann_inactivation',
  double_boltzmann: 'double_boltzmann_activation',
  linear_iv: 'linear_iv_reversal',
  iv_boltzmann: 'boltzmann_iv',
  ghk: 'ghk_current',
  ghk_boltzmann: 'ghk_boltzmann_iv',
  ghk_voltage: 'ghk_permeability_ratio',
  permeability_ratio: 'ghk_permeability_ratio',
  woodhull: 'woodhull_block_fraction',
  woodhull_iv: 'woodhull_block_iv',
  hodgkin_huxley: 'hodgkin_huxley_current',
  hh_current: 'hodgkin_huxley_current',
  recovery_inactivation: 'recovery_from_inactivation',
  alpha_synapse: 'synaptic_alpha',
  alpha_function: 'synaptic_alpha',
  double_exponential_synapse: 'synaptic_double_exponential',
  decay_3phase: 'three_phase_decay',
  ca_transient: 'calcium_transient',
  photobleaching_decay: 'bleach_corrected_decay',
  frap: 'frap_recovery',
  frap_2phase: 'frap_recovery_two_phase',
  hill_ca: 'hill_calcium',
  grynkiewicz: 'calcium_ratio_calibration',
  fura2_calibration: 'calcium_ratio_calibration',
  single_wavelength_calibration: 'calcium_single_wavelength_calibration',
  ...Object.fromEntries(EQUATION_CROSS_LISTINGS.map((c) => [c.key, c.equationId])),
});
