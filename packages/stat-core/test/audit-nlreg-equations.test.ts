/**
 * AUDIT — equation library: formulas, analytic Jacobians, derived parameters, custom-equation functions.
 *
 * References: GraphPad Prism equation library (formulas), SciPy 1.18 brentq/minimize_scalar/quad for derived
 * quantities (scratchpad/audit/nlreg/{ref_phys.py, ref_growth.py}), exact algebra where stated.
 */

import { describe, expect, it } from 'vitest';
import { compileCustomEquation, evaluateExpression, getEquation } from '../src/index.js';

function expectRel(actual: number, expected: number, rel = 1e-9, abs = 1e-12): void {
  const tol = Math.max(rel * Math.abs(expected), abs);
  expect(Math.abs(actual - expected), `actual=${actual} expected=${expected}`).toBeLessThanOrEqual(tol);
}

const eq = (id: string) => {
  const e = getEquation(id);
  if (!e) throw new Error(`missing equation ${id}`);
  return e;
};
const derived = (id: string, p: Record<string, number>) => eq(id).derivedParameters!(p);

describe('AUDIT nlreg 8 — built-in formulas match the GraphPad definitions', () => {
  it('5PL (true LogEC50 parameterisation): Y(LogEC50) is exactly half-way between Bottom and Top', () => {
    // GraphPad: LogXb = LogEC50 + (1/HillSlope)·log10(2^(1/S) − 1); Y = Bottom + (Top − Bottom)/(1 + 10^((LogXb − X)·H))^S
    const p = [3, 97, -7.2, 1.4, 0.45];
    expectRel(eq('dose_response_5pl').evaluate(-7.2, p), 50, 1e-12);
    const logXb = -7.2 + Math.log10(2 ** (1 / 0.45) - 1) / 1.4;
    const x = -6.6;
    expectRel(eq('dose_response_5pl').evaluate(x, p), 3 + 94 / (1 + 10 ** ((logXb - x) * 1.4)) ** 0.45, 1e-12);
  });

  it('enzyme / binding / kinetic formulas at a test point', () => {
    const x = 2.5;
    expectRel(eq('competitive_inhibition').evaluate(x, [20, 4, 0.7, 1.5]), (20 * x) / (4 * (1 + 1.5 / 0.7) + x));
    expectRel(eq('substrate_inhibition').evaluate(x, [20, 4, 9]), (20 * x) / (4 + x * (1 + x / 9)));
    expectRel(eq('allosteric_sigmoidal').evaluate(x, [20, 1.8, 3]), (20 * x ** 1.8) / (3 ** 1.8 + x ** 1.8));
    expectRel(eq('binding_one_site_total').evaluate(x, [50, 3, 1.2, 4]), (50 * x) / (3 + x) + 1.2 * x + 4);
    // Morrison: KiApp = Ki(1 + S/Km); Y = V0(1 − ((Et + X + KiApp) − sqrt((Et + X + KiApp)² − 4·Et·X))/(2·Et))
    const kiApp = 0.4 * (1 + 2 / 1.5);
    const s = 1.2 + x + kiApp;
    expectRel(eq('morrison_tight_binding').evaluate(x, [100, 1.2, 0.4, 2, 1.5]), 100 * (1 - (s - Math.sqrt(s * s - 4 * 1.2 * x)) / (2 * 1.2)));
    expectRel(eq('plateau_then_decay').evaluate(5, [2, 100, 10, 0.3]), 10 + 90 * Math.exp(-0.3 * 3));
    expectRel(eq('plateau_then_decay').evaluate(1, [2, 100, 10, 0.3]), 100);
    expectRel(eq('lorentzian_peak').evaluate(1.7, [10, 1, 0.5]), 10 / (1 + (0.7 / 0.5) ** 2));
  });

  it('analytic Jacobians agree with 5-point finite differences (models that supply one)', () => {
    const cases: Array<[string, number[], number[]]> = [
      // (4PL / 5PL / two-phase decay have no analytic Jacobian — the optimizer differentiates them numerically)
      ['michaelis_menten', [20, 4], [0.2, 1, 2.5, 7]],
      ['one_phase_decay', [100, 10, 0.3], [0.2, 1, 2.5, 7]],
      ['gompertz_growth', [100, 5, 0.5], [0.2, 1, 2.5, 7]],
      ['richards_growth', [100, 3, 0.6, 0.7], [0.2, 1, 2.5, 7]],
      ['gaussian_peak', [25, 0.3, 1.5], [-2, 0.2, 1, 2.5]],
      ['boltzmann_activation', [0.05, 1.0, -30, 8, 22], [-90, -50, -20, 10]],
    ];
    for (const [id, p, xs] of cases) {
      const e = eq(id);
      const out = new Float64Array(p.length);
      for (const x of xs) {
        e.jacobian!(x, p, out);
        for (let j = 0; j < p.length; j++) {
          if (e.parameters[j]!.name === 'TempC') continue; // held constant; not fitted
          const h = 1e-5 * Math.max(Math.abs(p[j]!), 1e-3);
          const f = (d: number) => {
            const q = p.slice();
            q[j] = p[j]! + d;
            return e.evaluate(x, q);
          };
          const fd = (-f(2 * h) + 8 * f(h) - 8 * f(-h) + f(-2 * h)) / (12 * h);
          expect(Math.abs(fd - out[j]!), `${id} x=${x} ∂/∂${e.parameters[j]!.name}`).toBeLessThanOrEqual(
            1e-6 * Math.max(Math.abs(fd), 1e-6),
          );
        }
      }
    }
  });
});

describe('AUDIT nlreg 9 — derived parameters', () => {
  it('Richards and Gompertz inflection point and maximum growth rate (numerical maximisation of dY/dX)', () => {
    // ref_growth.py: minimize_scalar(-dY/dX) → Richards(YM=100, Xmid=10, k=1, nu=0.25): x* = 11.38629, max rate 32.768
    const r = derived('richards_growth', { YM: 100, Xmid: 10, k: 1, nu: 0.25 });
    expectRel(r.inflectionX!, 11.386294361119891, 1e-9);
    expectRel(r.maxGrowthRate!, 32.768, 1e-9);
    // Gompertz(YM=100, Y0=1, k=0.5): x* = 3.0543592516, max rate = k·YM/e = 18.393972058572118
    const g = derived('gompertz_growth', { YM: 100, Y0: 1, k: 0.5 });
    expectRel(g.inflectionX!, 3.0543592516158022, 1e-9);
    expectRel(g.maxGrowthRate!, 18.393972058572118, 1e-9);
  });

  it('Richards "doublingTime" (ln2/k) is not the time for Y to double; early-phase doubling time is ν·ln2/k', () => {
    // Y = YM/(1 + e^{−k(X−Xmid)})^{1/ν} ≈ YM·e^{k(X−Xmid)/ν} for X ≪ Xmid  ⇒  doubling time = ν·ln2/k.
    // ref_growth.py: brentq(lambda t: rich(t,100,10,1,0.25) − 2·rich(0,100,10,1,0.25), …) = 0.1732953851666124
    const p = { YM: 100, Xmid: 10, k: 1, nu: 0.25 };
    const e = eq('richards_growth');
    const y0 = e.evaluate(0, [100, 10, 1, 0.25]);
    expectRel(e.evaluate(0.1732953851666124, [100, 10, 1, 0.25]), 2 * y0, 1e-9); // sanity: reference really doubles Y
    // Panelwise reports ln2/k = 0.6931 (4× too long for ν = 0.25)
    expectRel(derived('richards_growth', p).doublingTime!, 0.1732953851666124, 1e-3);
  });

  it('Gompertz "doublingTime" (ln2/k) is not the time for Y to double from Y0; initial value is ln2/(k·ln(YM/Y0))', () => {
    // d ln Y/dX = k·ln(YM/Y0)·e^{−kX} ⇒ initial doubling time ln2/(k·ln(YM/Y0)) = 0.30103 for YM=100, Y0=1, k=0.5.
    // ref_growth.py: brentq(lambda t: gomp(t,100,1,0.5) − 2·gomp(0,100,1,0.5), …) = 0.32624998583891085
    const T = derived('gompertz_growth', { YM: 100, Y0: 1, k: 0.5 }).doublingTime!;
    // Panelwise reports ln2/k = 1.386, over which Y actually grows 100·0.01^{e^{−0.693}} / 1 = 10-fold.
    const y = (x: number) => eq('gompertz_growth').evaluate(x, [100, 1, 0.5]);
    expectRel(y(T) / y(0), 2, 0.05);
  });

  it('electrophysiology derived values match SciPy root-finding / quadrature', () => {
    // ref_phys.py — alpha synapse A·(t/τ)e^{1−t/τ}: brentq for 10/90 % and half-max crossings, quad for charge
    const a = derived('synaptic_alpha', { A: -50, Tau: 2, T0: 0, Baseline: 0 });
    expectRel(a.TimeToPeak!, 2, 1e-12);
    expectRel(a.Rise10to90!, 1.1402400859732664, 1e-9);
    expectRel(a.HalfWidth!, 4.892772074060255, 1e-9);
    expectRel(a.Charge!, -271.8281828459045, 1e-9);
    // double exponential, peak-normalised: tpeak = τrτd·ln(τd/τr)/(τd − τr)
    const d = derived('synaptic_double_exponential', { A: -50, TauRise: 0.5, TauDecay: 5, T0: 0, Baseline: 0 });
    expectRel(d.TimeToPeak!, 1.2792139405522478, 1e-9);
    expectRel(d.Rise10to90!, 0.673579856628886, 1e-8);
    expectRel(d.HalfWidth!, 5.017721359224819, 1e-8);
    expectRel(d.Charge!, -322.88741625372097, 1e-9);
    // Hodgkin–Huxley A(1 − e^{−t/τm})^N e^{−t/τh}: peak located by brentq on dY/dt
    const h = derived('hodgkin_huxley_current', { A: -500, TauM: 0.4, TauH: 3, Baseline: 0, N: 3, T0: 0 });
    expectRel(h.TimeToPeak!, 1.2628001675255485, 1e-7);
    expectRel(h.PeakAmplitude!, -288.0745708308559, 1e-9);
    const c = derived('calcium_transient', { A: 2, TauRise: 0.05, TauDecay: 0.8, T0: 0, Baseline: 0 });
    expectRel(c.TimeToPeak!, 0.1416606672028108, 1e-9);
    expectRel(c.PeakAmplitude!, 1.5768776559750781, 1e-9);
    expectRel(c.HalfDecayTime!, 0.6030171696933116, 1e-8);
    // GHK: E_rev = (RT/zF)·ln(Co/Ci) at 22 °C (CODATA R, F); I(V) GHK current equation
    expectRel(derived('ghk_current', { P: 2e-3, Ci: 1e-4, Co: 2, z: 2, TempC: 22 }).ReversalPotential!, 125.94294397064535, 1e-9);
    expectRel(eq('ghk_current').evaluate(-50, [2e-3, 1e-4, 2, 2, 22]), -3095.537953341312, 1e-9);
    // Woodhull: fraction unblocked = 1/(1 + B/Kd(V)), Kd(V) = Kd0·exp(side·zδ·V/VT)
    expectRel(eq('woodhull_block_fraction').evaluate(-60, [3, 0.8, 1, 1, 22]), 0.3124648698376111, 1e-9);
    expectRel(derived('woodhull_block_fraction', { Kd0: 3, zDelta: 0.8, Blocker: 1, Side: 1, TempC: 22 }).HalfBlockVoltage!, -34.927712379907454, 1e-9);
  });
});

describe('AUDIT nlreg 10 — custom-equation functions', () => {
  it('ln and log10 are natural and base-10 logarithms', () => {
    expectRel(evaluateExpression('ln(100)', {}), Math.log(100), 1e-15);
    expectRel(evaluateExpression('log10(100)', {}), 2, 1e-15);
  });

  it('log() is the natural log — in GraphPad Prism (and Excel) LOG() is base 10, LN() is natural', () => {
    // A Prism user pasting e.g. the 5PL user equation "LogXb = LogEC50 + (1/HillSlope)*Log((2^(1/S))-1)"
    // silently gets ln instead of log10, which moves every fitted LogEC50. The UI help (NonlinearFitDialog) lists
    // only "ln, log10", so `log` should either be base 10 or be rejected with a message.
    let value: number | undefined;
    try {
      value = evaluateExpression('log(100)', {});
    } catch {
      value = undefined; // rejecting `log` is an acceptable fix
    }
    if (value !== undefined) expect(value).toBeCloseTo(2, 12); // currently 4.605170185988092
    // Same through a compiled custom equation (case-insensitive: LOG / Log behave the same today)
    const ce = (() => {
      try {
        return compileCustomEquation('Y = A*LOG(X)');
      } catch {
        return undefined;
      }
    })();
    if (ce) expect(ce.evaluate(1000, [1])).toBeCloseTo(3, 12); // currently 6.907755278982137
  });
});
