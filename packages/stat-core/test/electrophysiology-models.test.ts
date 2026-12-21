/**
 * Voltage-dependence, time-course and concentration models (electrophysiology, calcium imaging,
 * fluorescence): parameter recovery from seeded noisy synthetic data through the public fitting
 * entry points, derived quantities, numerical behaviour of the GHK equations, and analytic
 * Jacobians against central finite differences.
 */
import { describe, expect, it } from 'vitest';
import {
  EQUATION_CROSS_LISTINGS,
  EquationIdSchema,
  FARADAY_CONSTANT,
  PHYSIOLOGY_EQUATIONS,
  createEmptyWorkspace,
  evaluateWorkspace,
  fitNonlinear,
  gatingChargeFromSlope,
  getEquation,
  listEquations,
  thermalVoltageMv,
  type EquationDefinition,
  type NlregParameterConstraint,
  type NonlinearRegressionResult,
  type ParameterConstraint,
  type XYTable,
} from '../src/index.js';

// ---------- Seeded noise ----------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rng: () => number): () => number {
  return () => {
    const u = Math.max(rng(), 1e-300);
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
}

function range(a: number, b: number, step: number): number[] {
  const out: number[] = [];
  const n = Math.round((b - a) / step);
  for (let i = 0; i <= n; i++) out.push(a + i * step);
  return out;
}

function logRange(a: number, b: number, n: number): number[] {
  return range(0, n - 1, 1).map((i) => a * Math.pow(b / a, i / (n - 1)));
}

function eqOf(id: string): EquationDefinition {
  const eq = getEquation(id);
  if (!eq) throw new Error(`missing equation ${id}`);
  return eq;
}

function vecOf(eq: EquationDefinition, rec: Readonly<Record<string, number>>): number[] {
  return eq.parameters.map((p) => {
    const v = rec[p.name];
    if (v === undefined) throw new Error(`${eq.id}: no value for ${p.name}`);
    return v;
  });
}

function synth(eq: EquationDefinition, x: readonly number[], truth: Record<string, number>, noise: number, seed: number): number[] {
  const p = vecOf(eq, truth);
  const g = gaussian(mulberry32(seed));
  return x.map((xi) => eq.evaluate(xi, p) + noise * g());
}

// ---------- Recovery cases ----------

type Check = readonly [name: string, tol: number, kind: 'abs' | 'rel'];

interface RecoveryCase {
  readonly id: string;
  readonly label?: string;
  readonly x: readonly number[];
  readonly truth: Record<string, number>;
  /** Extra constraints; constants are otherwise fixed at their true values. */
  readonly constraints?: Record<string, NlregParameterConstraint>;
  readonly noise: number;
  readonly seed: number;
  readonly checks: readonly Check[];
  /** X values near which the model has a kink (onset times); skipped in the Jacobian check. */
  readonly kinks?: readonly number[];
}

const VT22 = thermalVoltageMv(22);

const CASES: readonly RecoveryCase[] = [
  // ----- Voltage dependence -----
  {
    id: 'boltzmann_activation',
    x: range(-80, 40, 5),
    truth: { Bottom: 0.3, Top: 10, Vhalf: -22, k: 7, TempC: 22 },
    noise: 0.15,
    seed: 11,
    checks: [['Vhalf', 1.5, 'abs'], ['k', 0.15, 'rel'], ['Top', 0.05, 'rel']],
  },
  {
    id: 'boltzmann_activation_normalized',
    x: range(-80, 30, 5),
    truth: { Bottom: 0, Top: 1, Vhalf: -30, k: 6, TempC: 22 },
    noise: 0.02,
    seed: 12,
    checks: [['Vhalf', 1.5, 'abs'], ['k', 0.15, 'rel']],
  },
  {
    id: 'boltzmann_inactivation',
    x: range(-130, -10, 5),
    truth: { Bottom: 0.05, Top: 1.1, Vhalf: -68, k: 6.5, TempC: 22 },
    noise: 0.02,
    seed: 13,
    checks: [['Vhalf', 1.5, 'abs'], ['k', 0.15, 'rel'], ['Bottom', 0.04, 'abs']],
  },
  {
    id: 'boltzmann_inactivation_normalized',
    x: range(-120, -20, 5),
    truth: { Bottom: 0, Top: 1, Vhalf: -75, k: 5, TempC: 22 },
    noise: 0.02,
    seed: 14,
    checks: [['Vhalf', 1.5, 'abs'], ['k', 0.15, 'rel']],
  },
  {
    id: 'double_boltzmann_activation',
    x: range(-110, 40, 2.5),
    truth: { Bottom: 0, Top: 1, Fraction1: 0.35, Vhalf1: -60, k1: 5, Vhalf2: -5, k2: 7, TempC: 22 },
    noise: 0.01,
    seed: 15,
    checks: [['Vhalf1', 3, 'abs'], ['Vhalf2', 3, 'abs'], ['Fraction1', 0.06, 'abs'], ['k1', 0.3, 'rel'], ['k2', 0.3, 'rel']],
  },
  {
    id: 'linear_iv_reversal',
    x: range(-100, 40, 10),
    truth: { G: 1.8, Erev: -12 },
    noise: 2,
    seed: 16,
    checks: [['Erev', 2.5, 'abs'], ['G', 0.05, 'rel']],
  },
  {
    id: 'boltzmann_iv',
    x: range(-90, 60, 5),
    truth: { Gmax: 15, Erev: 50, Vhalf: -28, k: 6, TempC: 22 },
    noise: 15,
    seed: 17,
    checks: [['Erev', 3, 'abs'], ['Vhalf', 2, 'abs'], ['k', 0.2, 'rel'], ['Gmax', 0.1, 'rel']],
  },
  {
    id: 'ghk_current',
    label: 'Ca2+ (P only)',
    x: range(-60, 80, 5),
    truth: { P: 3e-4, Ci: 1e-4, Co: 2, z: 2, TempC: 22 },
    noise: 2,
    seed: 18,
    checks: [['P', 0.05, 'rel']],
  },
  {
    id: 'ghk_current',
    label: 'K+ (P and [K+]i)',
    x: range(-100, 60, 10),
    truth: { P: 1e-4, Ci: 140, Co: 5, z: 1, TempC: 22 },
    constraints: { Ci: {} },
    noise: 20,
    seed: 19,
    checks: [['P', 0.1, 'rel'], ['Ci', 0.1, 'rel']],
  },
  {
    id: 'ghk_boltzmann_iv',
    x: range(-70, 70, 5),
    truth: { Pmax: 5e-4, Vhalf: -15, k: 6, Ci: 1e-4, Co: 2, z: 2, TempC: 22 },
    noise: 2,
    seed: 20,
    checks: [['Vhalf', 2, 'abs'], ['k', 0.2, 'rel'], ['Pmax', 0.1, 'rel']],
  },
  {
    id: 'woodhull_block_fraction',
    x: range(-100, 40, 10),
    truth: { Kd0: 3.6, zDelta: 0.8, Blocker: 1, Side: 1, TempC: 22 },
    noise: 0.01,
    seed: 21,
    checks: [['Kd0', 0.2, 'rel'], ['zDelta', 0.1, 'rel']],
  },
  {
    id: 'woodhull_block_iv',
    x: range(-100, 50, 10),
    truth: { Gmax: 2, Erev: 0, Kd0: 3.6, zDelta: 0.8, Blocker: 1, Side: 1, TempC: 22 },
    noise: 2,
    seed: 22,
    checks: [['Erev', 3, 'abs'], ['zDelta', 0.15, 'rel'], ['Kd0', 0.35, 'rel'], ['Gmax', 0.1, 'rel']],
  },
  // ----- Time course -----
  {
    id: 'hodgkin_huxley_current',
    x: range(0, 10, 0.05),
    truth: { A: -3000, TauM: 0.25, TauH: 1.2, Baseline: -20, N: 3, T0: 0 },
    noise: 20,
    seed: 23,
    checks: [['TauM', 0.1, 'rel'], ['TauH', 0.05, 'rel'], ['A', 0.08, 'rel']],
    kinks: [0],
  },
  {
    id: 'recovery_from_inactivation',
    x: [1, 2, 3, 5, 7, 10, 15, 20, 30, 50, 70, 100, 150, 200, 300, 500],
    truth: { Y0: 0.05, Plateau: 1, Tau: 40 },
    noise: 0.02,
    seed: 24,
    checks: [['Tau', 0.15, 'rel'], ['Plateau', 0.04, 'abs']],
  },
  {
    id: 'three_phase_decay',
    x: range(0, 100, 0.5),
    truth: { Plateau: 2, SpanFast: 30, SpanMedium: 20, SpanSlow: 10, KFast: 2, KMedium: 0.3, KSlow: 0.04 },
    noise: 0.2,
    seed: 25,
    checks: [['KFast', 0.2, 'rel'], ['KMedium', 0.2, 'rel'], ['KSlow', 0.2, 'rel'], ['SpanSlow', 0.2, 'rel']],
  },
  {
    id: 'synaptic_alpha',
    x: range(0, 30, 0.1),
    truth: { A: -50, Tau: 2, T0: 5, Baseline: -5 },
    noise: 1,
    seed: 26,
    checks: [['Tau', 0.05, 'rel'], ['T0', 0.2, 'abs'], ['A', 0.05, 'rel']],
    kinks: [5],
  },
  {
    id: 'synaptic_double_exponential',
    x: range(0, 60, 0.1),
    truth: { A: -80, TauRise: 0.8, TauDecay: 6, T0: 5, Baseline: 0 },
    noise: 1.5,
    seed: 27,
    checks: [['A', 0.05, 'rel'], ['TauRise', 0.2, 'rel'], ['TauDecay', 0.06, 'rel'], ['T0', 0.3, 'abs']],
    kinks: [5],
  },
  {
    id: 'calcium_transient',
    x: range(0, 5, 0.02),
    truth: { A: 2, TauRise: 0.05, TauDecay: 0.6, T0: 0.5, Baseline: 0 },
    noise: 0.03,
    seed: 28,
    checks: [['TauDecay', 0.08, 'rel'], ['TauRise', 0.35, 'rel'], ['T0', 0.05, 'abs']],
    kinks: [0.5],
  },
  {
    id: 'bleach_corrected_decay',
    x: range(0, 60, 0.1),
    truth: { A: 1.5, Tau: 2, B: 1, TauBleach: 40, C: 0.2 },
    noise: 0.02,
    seed: 29,
    checks: [['Tau', 0.08, 'rel'], ['TauBleach', 0.25, 'rel'], ['A', 0.08, 'rel']],
  },
  {
    id: 'frap_recovery',
    x: range(0, 60, 0.5),
    truth: { Y0: 0.2, Ymax: 0.8, Tau: 5, Fpre: 1 },
    noise: 0.02,
    seed: 30,
    checks: [['Tau', 0.1, 'rel'], ['Y0', 0.03, 'abs'], ['Ymax', 0.03, 'abs']],
  },
  {
    id: 'frap_recovery_two_phase',
    x: range(0, 100, 0.25),
    truth: { Y0: 0.1, Ymax: 0.85, Fraction1: 0.4, Tau1: 1.5, Tau2: 20, Fpre: 1 },
    noise: 0.01,
    seed: 31,
    checks: [['Tau1', 0.2, 'rel'], ['Tau2', 0.15, 'rel'], ['Fraction1', 0.07, 'abs'], ['Ymax', 0.03, 'abs']],
  },
  // ----- Concentration -----
  {
    id: 'hill_calcium',
    x: logRange(0.01, 100, 15),
    truth: { Bottom: 0.02, Top: 1, Kd: 1.2, n: 2.5 },
    noise: 0.02,
    seed: 32,
    checks: [['Kd', 0.1, 'rel'], ['n', 0.2, 'rel']],
  },
  {
    id: 'calcium_ratio_calibration',
    x: [0, 17, 38, 65, 100, 150, 225, 351, 602, 1350, 3000, 10000, 39800],
    truth: { Rmin: 0.3, Rmax: 6, Beta: 8, Kd: 224 },
    noise: 0.04,
    seed: 33,
    checks: [['Beta', 0.15, 'rel'], ['Rmin', 0.1, 'abs'], ['Rmax', 0.1, 'rel']],
  },
  {
    id: 'calcium_single_wavelength_calibration',
    x: [0, 17, 38, 65, 100, 150, 225, 351, 602, 1350, 3000, 10000, 39800],
    truth: { Fmin: 100, Fmax: 1500, Kd: 345 },
    noise: 10,
    seed: 34,
    checks: [['Kd', 0.1, 'rel'], ['Fmin', 0.15, 'rel'], ['Fmax', 0.05, 'rel']],
  },
  {
    id: 'ghk_permeability_ratio',
    x: [2.5, 5, 10, 20, 40, 80, 140],
    truth: { PRatio: 0.04, Ai: 140, Bi: 10, Bo: 145, Subst: 1, z: 1, TempC: 22 },
    noise: 0.5,
    seed: 35,
    checks: [['PRatio', 0.2, 'rel']],
  },
  {
    id: 'ghk_permeability_ratio_log',
    x: [2.5, 5, 10, 20, 40, 80, 140].map(Math.log10),
    truth: { PRatio: 0.04, Ai: 140, Bi: 10, Bo: 145, Subst: 1, z: 1, TempC: 22 },
    noise: 0.5,
    seed: 36,
    checks: [['PRatio', 0.2, 'rel']],
  },
];

function constraintsFor(eq: EquationDefinition, c: RecoveryCase): Record<string, NlregParameterConstraint> {
  const out: Record<string, NlregParameterConstraint> = {};
  for (const p of eq.parameters) {
    if (p.isConstantByDefault) out[p.name] = { fixed: c.truth[p.name]! };
  }
  return { ...out, ...(c.constraints ?? {}) };
}

function fitCase(c: RecoveryCase) {
  const eq = eqOf(c.id);
  const y = synth(eq, c.x, c.truth, c.noise, c.seed);
  return { eq, y, fit: fitNonlinear([...c.x], y, c.id, { constraints: constraintsFor(eq, c) }) };
}

describe('physiology models: catalog and schema', () => {
  it('registers every model with an X-based category, keywords and a schema id', () => {
    const ids = PHYSIOLOGY_EQUATIONS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const eq of [...PHYSIOLOGY_EQUATIONS, eqOf('three_phase_decay')]) {
      expect(getEquation(eq.id)).toBe(eq);
      expect(EquationIdSchema.safeParse(eq.id).success).toBe(true);
      expect(eq.keywords?.length ?? 0).toBeGreaterThan(0);
      expect(eq.jacobian).toBeTypeOf('function');
      for (const p of eq.parameters) {
        expect(p.description.length).toBeGreaterThan(5);
        if (p.isConstantByDefault) expect(Number.isFinite(p.defaultFixedValue)).toBe(true);
      }
    }
    for (const eq of PHYSIOLOGY_EQUATIONS) {
      expect(['voltage_dependence', 'time_course', 'concentration']).toContain(eq.category);
    }
    expect(listEquations('voltage_dependence').length).toBe(11);
    expect(listEquations('time_course').length).toBe(8);
    expect(listEquations('concentration').length).toBe(5);
  });

  it('resolves cross-listings and short aliases to existing models instead of duplicates', () => {
    for (const c of EQUATION_CROSS_LISTINGS) {
      expect(getEquation(c.equationId)?.id).toBe(c.equationId);
      expect(getEquation(c.key)?.id).toBe(c.equationId);
    }
    expect(getEquation('exp_decay_1')?.id).toBe('one_phase_decay');
    expect(getEquation('exp_decay_2')?.id).toBe('two_phase_decay');
    expect(getEquation('boltzmann')?.id).toBe('boltzmann_activation');
    expect(getEquation('GHK')?.id).toBe('ghk_current');
    expect(getEquation('grynkiewicz')?.id).toBe('calcium_ratio_calibration');
    expect(getEquation('FRAP')?.id).toBe('frap_recovery');
  });

  it('uses the CODATA constants and the RT/F conversion in millivolts', () => {
    expect(FARADAY_CONSTANT).toBe(96485.33212);
    expect(VT22).toBeCloseTo((1000 * 8.314462618 * 295.15) / 96485.33212, 12);
    expect(VT22).toBeCloseTo(25.434, 3);
    expect(gatingChargeFromSlope(VT22 / 4, 22)).toBeCloseTo(4, 12);
  });
});

describe('physiology models: parameter recovery from noisy synthetic data (fitNonlinear)', () => {
  for (const c of CASES) {
    it(`${c.id}${c.label ? ` (${c.label})` : ''}`, () => {
      const { fit } = fitCase(c);
      expect(fit.rSquared).toBeGreaterThan(0.95);
      for (const [name, tol, kind] of c.checks) {
        const got = fit.parameters[name]!;
        const want = c.truth[name]!;
        if (kind === 'abs') expect(Math.abs(got - want), `${name}: ${got} vs ${want}`).toBeLessThanOrEqual(tol);
        else expect(Math.abs(got - want) / Math.abs(want), `${name}: ${got} vs ${want}`).toBeLessThanOrEqual(tol);
      }
      for (const v of Object.values(fit.derivedParameters)) expect(Number.isNaN(v)).toBe(false);
    });
  }

  it('holds normalized plateaus and temperature constant unless freed', () => {
    const c = CASES.find((k) => k.id === 'boltzmann_activation_normalized')!;
    const eq = eqOf(c.id);
    const y = synth(eq, c.x, c.truth, c.noise, c.seed);
    const fit = fitNonlinear([...c.x], y, c.id);
    expect(fit.freeParameterNames).toEqual(['Vhalf', 'k']);
    expect(fit.parameters.Bottom).toBe(0);
    expect(fit.parameters.Top).toBe(1);
    expect(fit.parameters.TempC).toBe(22);
  });
});

describe('physiology models: derived quantities', () => {
  it('reports the gating charge z = RT/(F·k) at the stated temperature', () => {
    const c = CASES[0]!;
    const { fit } = fitCase(c);
    expect(fit.derivedParameters.GatingCharge).toBeCloseTo(VT22 / fit.parameters.k!, 12);
    expect(fit.derivedParameters.GatingCharge).toBeCloseTo(VT22 / 7, 0);
    const eq = eqOf(c.id);
    const y = synth(eq, c.x, c.truth, c.noise, c.seed);
    const warm = fitNonlinear([...c.x], y, c.id, { constraints: { TempC: { fixed: 35 } } });
    expect(warm.derivedParameters.GatingCharge).toBeCloseTo(thermalVoltageMv(35) / warm.parameters.k!, 12);
  });

  it('computes amplitude-weighted τ for two- and three-component decays', () => {
    const two = eqOf('two_phase_decay').derivedParameters!({ Y0: 10, Plateau: 0, PercentFast: 30, KFast: 1, KSlow: 0.1 });
    expect(two.TauFast).toBeCloseTo(1, 12);
    expect(two.TauSlow).toBeCloseTo(10, 12);
    expect(two.TauWeighted).toBeCloseTo(0.3 * 1 + 0.7 * 10, 12);
    const three = eqOf('three_phase_decay').derivedParameters!({
      Plateau: 2,
      SpanFast: 30,
      SpanMedium: 20,
      SpanSlow: 10,
      KFast: 2,
      KMedium: 0.3,
      KSlow: 0.04,
    });
    expect(three.TauWeighted).toBeCloseTo((30 * 0.5 + 20 / 0.3 + 10 * 25) / 60, 12);
    expect(three.Y0).toBeCloseTo(62, 12);
    expect(three.PercentFast! + three.PercentMedium! + three.PercentSlow!).toBeCloseTo(100, 12);
  });

  /** Brute-force crossings of a peaked waveform sampled finely after onset. */
  function waveformStats(f: (t: number) => number, t0: number, tEnd: number) {
    const dt = (tEnd - t0) / 400000;
    let peak = 0;
    let tPeak = t0;
    for (let t = t0; t <= tEnd; t += dt) {
      const v = Math.abs(f(t));
      if (v > peak) {
        peak = v;
        tPeak = t;
      }
    }
    const cross = (level: number, from: number, to: number, step: number): number => {
      for (let t = from; step > 0 ? t <= to : t >= to; t += step) if (Math.abs(f(t)) >= level) return t;
      return Number.NaN;
    };
    const firstBelow = (level: number): number => {
      for (let t = tPeak; t <= tEnd; t += dt) if (Math.abs(f(t)) <= level) return t;
      return Number.NaN;
    };
    const t10 = cross(0.1 * peak, t0, tPeak, dt);
    const t90 = cross(0.9 * peak, t0, tPeak, dt);
    const t50a = cross(0.5 * peak, t0, tPeak, dt);
    const t50b = firstBelow(0.5 * peak);
    return { peak, tPeak: tPeak - t0, rise: t90 - t10, halfWidth: t50b - t50a, halfDecay: t50b - tPeak, dt };
  }

  it('double-exponential synaptic current: A is the peak; rise time, time to peak, half-width', () => {
    const eq = eqOf('synaptic_double_exponential');
    const p = { A: -80, TauRise: 0.8, TauDecay: 6, T0: 5, Baseline: 0 };
    const v = vecOf(eq, p);
    const s = waveformStats((t) => eq.evaluate(t, v), 5, 80);
    const d = eq.derivedParameters!(p);
    expect(s.peak).toBeCloseTo(80, 6);
    expect(Math.abs(d.TimeToPeak! - s.tPeak)).toBeLessThan(5 * s.dt);
    expect(Math.abs(d.Rise10to90! - s.rise)).toBeLessThan(5 * s.dt);
    expect(Math.abs(d.HalfWidth! - s.halfWidth)).toBeLessThan(5 * s.dt);
    expect(d.TimeToPeak).toBeCloseTo((0.8 * 6 * Math.log(6 / 0.8)) / (6 - 0.8), 12);
  });

  it('alpha function: time to peak = τ, 10–90% rise and half-width', () => {
    const eq = eqOf('synaptic_alpha');
    const p = { A: -50, Tau: 2, T0: 5, Baseline: 0 };
    const v = vecOf(eq, p);
    const s = waveformStats((t) => eq.evaluate(t, v), 5, 60);
    const d = eq.derivedParameters!(p);
    expect(s.peak).toBeCloseTo(50, 6);
    expect(d.TimeToPeak).toBe(2);
    expect(Math.abs(d.Rise10to90! - s.rise)).toBeLessThan(5 * s.dt);
    expect(Math.abs(d.HalfWidth! - s.halfWidth)).toBeLessThan(5 * s.dt);
  });

  it('calcium transient: peak amplitude, time to peak and half-decay time', () => {
    const eq = eqOf('calcium_transient');
    const p = { A: 2, TauRise: 0.05, TauDecay: 0.6, T0: 0.5, Baseline: 0 };
    const v = vecOf(eq, p);
    const s = waveformStats((t) => eq.evaluate(t, v), 0.5, 10);
    const d = eq.derivedParameters!(p);
    expect(d.PeakAmplitude).toBeCloseTo(s.peak, 6);
    expect(Math.abs(d.TimeToPeak! - s.tPeak)).toBeLessThan(5 * s.dt);
    expect(Math.abs(d.HalfDecayTime! - s.halfDecay)).toBeLessThan(5 * s.dt);
    expect(d.PeakAmplitude!).toBeLessThan(2);
  });

  it('Hodgkin–Huxley m³h: time to peak and peak amplitude', () => {
    const eq = eqOf('hodgkin_huxley_current');
    const p = { A: -3000, TauM: 0.25, TauH: 1.2, Baseline: 0, N: 3, T0: 0 };
    const v = vecOf(eq, p);
    const s = waveformStats((t) => eq.evaluate(t, v), 0, 15);
    const d = eq.derivedParameters!(p);
    expect(d.TimeToPeak).toBeCloseTo(0.25 * Math.log(1 + (3 * 1.2) / 0.25), 12);
    expect(Math.abs(d.TimeToPeak! - s.tPeak)).toBeLessThan(5 * s.dt);
    expect(Math.abs(d.PeakAmplitude!)).toBeCloseTo(s.peak, 6);
  });

  it('FRAP: half-time = τ·ln2 and mobile fraction = (Ymax − Y0)/(Fpre − Y0)', () => {
    const c = CASES.find((k) => k.id === 'frap_recovery')!;
    const { fit } = fitCase(c);
    expect(fit.derivedParameters.HalfTime).toBeCloseTo(fit.parameters.Tau! * Math.LN2, 12);
    expect(fit.derivedParameters.MobileFraction).toBeCloseTo(
      (fit.parameters.Ymax! - fit.parameters.Y0!) / (1 - fit.parameters.Y0!),
      12,
    );
    expect(Math.abs(fit.derivedParameters.MobileFraction! - 0.75)).toBeLessThan(0.03);
    const d2 = eqOf('frap_recovery_two_phase').derivedParameters!({
      Y0: 0.2,
      Ymax: 0.6,
      Fraction1: 0.5,
      Tau1: 1,
      Tau2: 10,
      Fpre: 0.9,
    });
    expect(d2.MobileFraction).toBeCloseTo(0.4 / 0.7, 12);
    expect(d2.ImmobileFraction).toBeCloseTo(1 - 0.4 / 0.7, 12);
  });

  it('Ca²⁺ calibration curves invert to [Ca²⁺] = Kd·β·(R − Rmin)/(Rmax − R) and Kd·(F − Fmin)/(Fmax − F)', () => {
    const ratio = eqOf('calcium_ratio_calibration');
    const rp = { Rmin: 0.3, Rmax: 6, Beta: 8, Kd: 224 };
    const single = eqOf('calcium_single_wavelength_calibration');
    const sp = { Fmin: 100, Fmax: 1500, Kd: 345 };
    for (const ca of [10, 100, 224, 1000, 5000]) {
      const R = ratio.evaluate(ca, vecOf(ratio, rp));
      expect((rp.Kd * rp.Beta * (R - rp.Rmin)) / (rp.Rmax - R)).toBeCloseTo(ca, 8);
      const F = single.evaluate(ca, vecOf(single, sp));
      expect((sp.Kd * (F - sp.Fmin)) / (sp.Fmax - F)).toBeCloseTo(ca, 8);
    }
  });

  it('Woodhull: half-block voltage and the sign convention for the blocker side', () => {
    const eq = eqOf('woodhull_block_fraction');
    const p = { Kd0: 3.6, zDelta: 0.8, Blocker: 1, Side: 1, TempC: 22 };
    const d = eq.derivedParameters!(p);
    expect(eq.evaluate(d.HalfBlockVoltage!, vecOf(eq, p))).toBeCloseTo(0.5, 12);
    // External blocker: relieved by depolarization.
    expect(eq.evaluate(40, vecOf(eq, p))).toBeGreaterThan(eq.evaluate(-80, vecOf(eq, p)));
    // Internal blocker (Side = −1): block grows with depolarization.
    const inside = { ...p, Side: -1 };
    expect(eq.evaluate(40, vecOf(eq, inside))).toBeLessThan(eq.evaluate(-80, vecOf(eq, inside)));
    expect(d.EFoldVoltage).toBeCloseTo(VT22 / 0.8, 12);
  });

  it('GHK permeability ratio: the fitted ratio reproduces the reversal potentials', () => {
    const eq = eqOf('ghk_permeability_ratio');
    const p = { PRatio: 0.04, Ai: 140, Bi: 10, Bo: 145, Subst: 1, z: 1, TempC: 22 };
    const e = eq.evaluate(5, vecOf(eq, p));
    expect(e).toBeCloseTo(VT22 * Math.log((5 + 0.04 * 140) / (140 + 0.04 * 10)), 12);
    const logEq = eqOf('ghk_permeability_ratio_log');
    expect(logEq.evaluate(Math.log10(5), vecOf(logEq, p))).toBeCloseTo(e, 10);
  });
});

describe('GHK current: V → 0 limit and numerical continuity', () => {
  const eq = eqOf('ghk_current');
  const ca = { P: 3e-4, Ci: 1e-4, Co: 2, z: 2, TempC: 22 };
  const k = { P: 1e-4, Ci: 140, Co: 5, z: 1, TempC: 22 };

  /** Textbook form P·z²F²V/(RT)·(Ci − Co·e^(−u))/(1 − e^(−u)), V in volts. */
  function textbook(vMv: number, r: typeof ca): number {
    const vt = thermalVoltageMv(r.TempC) / 1000;
    const V = vMv / 1000;
    const u = (r.z * V) / vt;
    return ((r.P * r.z * r.z * FARADAY_CONSTANT * V) / vt) * ((r.Ci - r.Co * Math.exp(-u)) / (1 - Math.exp(-u)));
  }

  it('is finite at V = 0 and equals the analytic limit P·z·F·(Ci − Co)', () => {
    for (const r of [ca, k]) {
      const v = vecOf(eq, r);
      const limit = r.P * r.z * FARADAY_CONSTANT * (r.Ci - r.Co);
      expect(eq.evaluate(0, v)).toBeCloseTo(limit, 10);
      expect(eq.evaluate(-0, v)).toBeCloseTo(limit, 10);
      for (const tiny of [1e-15, 1e-12, 1e-9, 1e-6]) {
        expect(Math.abs(eq.evaluate(tiny, v) - limit)).toBeLessThan(1e-3 * Math.abs(limit) * Math.max(tiny, 1e-9) * 1e3 + 1e-12);
        expect(Number.isFinite(eq.evaluate(-tiny, v))).toBe(true);
      }
      const jac = new Float64Array(eq.parameters.length);
      eq.jacobian!(0, v, jac);
      for (const j of jac) expect(Number.isFinite(j)).toBe(true);
    }
  });

  it('matches the textbook formula on both sides of the series switch and far from 0', () => {
    for (const r of [ca, k]) {
      const v = vecOf(eq, r);
      const vtz = thermalVoltageMv(r.TempC) / r.z;
      // |u| = 1e-2 is where the Bernoulli function switches to its series.
      for (const vm of [0.5e-2 * vtz, 0.99e-2 * vtz, 1.01e-2 * vtz, 2e-2 * vtz, 1, 10, 30, 80, 150]) {
        for (const sgn of [1, -1]) {
          const want = textbook(sgn * vm, r);
          expect(Math.abs(eq.evaluate(sgn * vm, v) - want)).toBeLessThanOrEqual(1e-9 * Math.abs(want) + 1e-12);
        }
      }
    }
  });

  it('is smooth through 0 (no step at the series switch)', () => {
    const v = vecOf(eq, ca);
    const xs = range(-1, 1, 0.001);
    const ys = xs.map((x) => eq.evaluate(x, v));
    for (let i = 1; i < ys.length - 1; i++) {
      const second = ys[i + 1]! - 2 * ys[i]! + ys[i - 1]!;
      expect(Math.abs(second)).toBeLessThan(1e-6 * Math.abs(ys[i]!));
    }
  });

  it('GHK × Boltzmann is also finite at 0 mV and the reversal potential is the Nernst potential', () => {
    const gb = eqOf('ghk_boltzmann_iv');
    const p = { Pmax: 5e-4, Vhalf: -15, k: 6, Ci: 1e-4, Co: 2, z: 2, TempC: 22 };
    expect(Number.isFinite(gb.evaluate(0, vecOf(gb, p)))).toBe(true);
    const d = eq.derivedParameters!(k);
    expect(d.ReversalPotential).toBeCloseTo(VT22 * Math.log(5 / 140), 12);
    expect(Math.abs(eq.evaluate(d.ReversalPotential!, vecOf(eq, k)))).toBeLessThan(1e-6);
  });
});

describe('physiology models: analytic Jacobians match central finite differences', () => {
  const seen = new Set<string>();
  for (const c of CASES) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    it(c.id, () => {
      const eq = eqOf(c.id);
      const p = vecOf(eq, c.truth);
      const np = p.length;
      const xs = c.x.filter((x) => !(c.kinks ?? []).some((k) => Math.abs(x - k) < 1e-3));
      const analytic: number[][] = [];
      const numeric: number[][] = [];
      const out = new Float64Array(np);
      for (const x of xs) {
        eq.jacobian!(x, p, out);
        analytic.push(Array.from(out));
        const row: number[] = [];
        for (let j = 0; j < np; j++) {
          const h = 1e-6 * (p[j] !== 0 ? Math.abs(p[j]!) : 1);
          const up = p.slice();
          const dn = p.slice();
          up[j] = p[j]! + h;
          dn[j] = p[j]! - h;
          row.push((eq.evaluate(x, up) - eq.evaluate(x, dn)) / (2 * h));
        }
        numeric.push(row);
      }
      for (let j = 0; j < np; j++) {
        let scale = 0;
        for (let i = 0; i < xs.length; i++) scale = Math.max(scale, Math.abs(numeric[i]![j]!), Math.abs(analytic[i]![j]!));
        for (let i = 0; i < xs.length; i++) {
          const a = analytic[i]![j]!;
          const n = numeric[i]![j]!;
          expect(Number.isFinite(a), `${eq.parameters[j]!.name} at x=${xs[i]}`).toBe(true);
          expect(Math.abs(a - n), `${eq.parameters[j]!.name} at x=${xs[i]}: ${a} vs ${n}`).toBeLessThanOrEqual(
            1e-5 * scale + 1e-12,
          );
        }
      }
    });
  }
});

describe('physiology models through the app pipeline (evaluateWorkspace)', () => {
  function run(
    equationId: string,
    x: readonly number[],
    y: readonly number[],
    constraints?: Record<string, ParameterConstraint>,
  ) {
    const ws = createEmptyWorkspace();
    const table: XYTable = {
      id: 't-xy',
      name: 'Data',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: [...x],
      subcolumnFormat: 'replicates',
      subcolumnCount: 1,
      series: [{ id: 's1', name: 'Cell 1', subcolumns: [[...y]] }],
      exclusions: [],
    } as unknown as XYTable;
    ws.tables = [table];
    ws.analyses = [
      {
        id: 'a-fit',
        name: 'Fit',
        sourceId: 't-xy',
        enabled: true,
        spec: {
          kind: 'nonlinear_regression',
          equationId,
          ciMethod: 'profile_likelihood',
          ...(constraints ? { constraints } : {}),
        },
      } as never,
    ];
    const res = evaluateWorkspace(ws);
    expect(Object.keys(res.errors)).toEqual([]);
    return res.snapshot.results['a-fit'] as NonlinearRegressionResult;
  }

  it('linear I–V: Erev with a profile-likelihood confidence interval', () => {
    const c = CASES.find((k) => k.id === 'linear_iv_reversal')!;
    const y = synth(eqOf(c.id), c.x, c.truth, c.noise, c.seed);
    const r = run(c.id, c.x, y);
    const erev = r.fits[0]!.parameters.find((p) => p.name === 'Erev')!;
    expect(erev.ciStatus).toBe('bounded');
    expect(erev.ciLower!).toBeLessThan(-12);
    expect(erev.ciUpper!).toBeGreaterThan(-12);
    expect(r.fits[0]!.derivedMetrics?.Resistance).toBeDefined();
  });

  it('normalized Boltzmann: reports V½, k and the gating charge', () => {
    const c = CASES.find((k) => k.id === 'boltzmann_activation_normalized')!;
    const y = synth(eqOf(c.id), c.x, c.truth, c.noise, c.seed);
    const r = run(c.id, c.x, y);
    const fit = r.fits[0]!;
    const vh = fit.parameters.find((p) => p.name === 'Vhalf')!;
    expect(Math.abs(vh.value - -30)).toBeLessThan(1.5);
    expect(vh.ciLower!).toBeLessThan(vh.value);
    expect(fit.derivedMetrics?.GatingCharge?.value).toBeCloseTo(VT22 / fit.parameters.find((p) => p.name === 'k')!.value, 8);
  });

  it('a parameter held constant by default can be freed with mode "free" (GHK [K+]i)', () => {
    const c = CASES.find((k) => k.id === 'ghk_current' && k.label?.startsWith('K+'))!;
    const y = synth(eqOf(c.id), c.x, c.truth, c.noise, c.seed);
    const r = run(c.id, c.x, y, {
      Ci: { mode: 'free', initialGuess: 100 },
      Co: { mode: 'fixed', value: 5 },
      z: { mode: 'fixed', value: 1 },
    });
    const ci = r.fits[0]!.parameters.find((p) => p.name === 'Ci')!;
    expect(Math.abs(ci.value - 140) / 140).toBeLessThan(0.1);
    // Without the explicit "free", [Ci] stays at its default (100 nM).
    const held = run(c.id, c.x, y, { Co: { mode: 'fixed', value: 5 }, z: { mode: 'fixed', value: 1 } });
    expect(held.fits[0]!.parameters.find((p) => p.name === 'Ci')!.value).toBe(1e-4);
  });

  it('three-phase decay through the app keeps KFast ≥ KMedium ≥ KSlow', () => {
    const c = CASES.find((k) => k.id === 'three_phase_decay')!;
    const y = synth(eqOf(c.id), c.x, c.truth, c.noise, c.seed);
    const fit = run(c.id, c.x, y).fits[0]!;
    const val = (n: string) => fit.parameters.find((p) => p.name === n)!.value;
    expect(val('KFast')).toBeGreaterThanOrEqual(val('KMedium'));
    expect(val('KMedium')).toBeGreaterThanOrEqual(val('KSlow'));
    expect(fit.derivedMetrics?.TauWeighted?.value).toBeGreaterThan(0);
  });
});
