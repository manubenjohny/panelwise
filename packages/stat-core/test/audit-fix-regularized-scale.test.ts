/**
 * Regularized fits (G2): standard errors must not depend on the units of the parameters. A
 * linear-scale EC50 near 1e-9 beside a Top near 100 used to make the well-determined parameters
 * look singular (infinite standard errors), and the finite-difference step ignored both the size
 * of small parameters and their bounds.
 *
 * All numbers are made up.
 */
import { describe, expect, it } from 'vitest';
import { fitNonlinear, fitRegularizedNonlinear, type EquationDefinition } from '../src/index.js';

// Deterministic "noise" so every run sees the same data.
const jitter = (i: number, amp: number) => amp * Math.sin(i * 12.9898 + 78.233);
const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);
const ses = (fit: { parameterList: ReadonlyArray<{ se: number }> }) => fit.parameterList.map((p) => p.se);

const PENALTY = { kind: 'ridge' as const, lambda: 1, terms: { HillSlope: { target: 1, scale: 0.5 } } };
const MODEL = 'dose_response_4pl_linear_agonist';

describe('G2: regularized fit with parameters of very different size', () => {
  // Molar concentrations: EC50 near 2e-9 M, Top near 100.
  const molar = [1e-11, 3e-11, 1e-10, 3e-10, 1e-9, 3e-9, 1e-8, 3e-8, 1e-7, 3e-7, 1e-6];
  const response = molar.map((x, i) => 2 + 98 / (1 + (2e-9 / x) ** 1.2) + jitter(i, 2.5));

  it('gives finite standard errors for every parameter and is not ambiguous', () => {
    const fit = fitRegularizedNonlinear(molar, response, MODEL, {}, PENALTY);
    expect(fit.parameters.EC50!).toBeGreaterThan(1e-9);
    expect(fit.parameters.EC50!).toBeLessThan(4e-9);
    expect(fit.parameters.Top!).toBeGreaterThan(90);
    for (const p of fit.parameterList) {
      expect(Number.isFinite(p.se)).toBe(true);
      expect(p.se).toBeGreaterThan(0);
      expect(Number.isFinite(p.waldLower) && Number.isFinite(p.waldUpper)).toBe(true);
    }
    expect(fit.ambiguous).toBe(false);
    expect(fit.rank).toBe(4);
    expect(Number.isFinite(fit.conditionNumber)).toBe(true);
    expect(fit.regularization.effectiveParameters).toBeGreaterThan(3.5);
    expect(fit.regularization.effectiveParameters).toBeLessThanOrEqual(4);
  });

  it('gives the same answer in nanomolar as in molar', () => {
    const inMolar = fitRegularizedNonlinear(molar, response, MODEL, {}, PENALTY);
    const inNano = fitRegularizedNonlinear(molar.map((x) => x * 1e9), response, MODEL, {}, PENALTY);
    const [seBottom, seTop, seEc50, seHill] = ses(inMolar);
    const [nBottom, nTop, nEc50, nHill] = ses(inNano);
    expect(rel(inMolar.parameters.EC50! * 1e9, inNano.parameters.EC50!)).toBeLessThan(1e-5);
    expect(rel(seBottom!, nBottom!)).toBeLessThan(1e-4);
    expect(rel(seTop!, nTop!)).toBeLessThan(1e-4);
    expect(rel(seHill!, nHill!)).toBeLessThan(1e-4);
    expect(rel(seEc50! * 1e9, nEc50!)).toBeLessThan(1e-4);
  });

  it('with no penalty its standard errors are those of the ordinary fit', () => {
    const ordinary = fitNonlinear(molar, response, MODEL);
    const ridge0 = fitRegularizedNonlinear(molar, response, MODEL, {}, { ...PENALTY, lambda: 0 });
    ordinary.parameterList.forEach((p, i) => {
      expect(rel(ridge0.parameterList[i]!.se, p.se)).toBeLessThan(1e-4);
    });
  });

  it('also works at picomolar size, where the old step was larger than the EC50', () => {
    const pico = molar.map((x) => x * 1e-3);
    const fit = fitRegularizedNonlinear(pico, response, MODEL, {}, PENALTY);
    const inMolar = fitRegularizedNonlinear(molar, response, MODEL, {}, PENALTY);
    expect(fit.ambiguous).toBe(false);
    for (const p of fit.parameterList) expect(Number.isFinite(p.se) && p.se > 0).toBe(true);
    expect(rel(ses(fit)[2]! * 1e3, ses(inMolar)[2]!)).toBeLessThan(1e-4);
  });
});

describe('G2: ordinary-size problems keep their standard errors', () => {
  it('equation without an analytic Jacobian (finite differences)', () => {
    const dose = [0.1, 0.3, 1, 3, 10, 30, 100, 300, 1000, 3000];
    const y = dose.map((x, i) => 4 + 90 / (1 + (25 / x) ** 0.9) + jitter(i, 2));
    const fit = fitRegularizedNonlinear(dose, y, MODEL, {}, { ...PENALTY, lambda: 2 });
    // Standard errors of the same fit before the change.
    const before = [0.3758947951617411, 0.46931327314500354, 0.6776495367867182, 0.018798660336839173];
    ses(fit).forEach((se, i) => expect(rel(se, before[i]!)).toBeLessThan(1e-6));
    expect(fit.ambiguous).toBe(false);
  });

  it('equation with an analytic Jacobian', () => {
    const logX = [-10, -9.5, -9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5, -4.5];
    const y = logX.map((x, i) => 6 + 90 / (1 + 10 ** ((x + 7.4) * 1.3)) + jitter(i, 3));
    const fit = fitRegularizedNonlinear(logX, y, 'dose_response_4pl_log_inhibitor', {}, {
      kind: 'ridge',
      lambda: 3,
      terms: { HillSlope: { target: -1, scale: 0.5 } },
    });
    const before = [0.6435739077540996, 0.7234541091979121, 0.017846673197046654, 0.05904684409511152];
    ses(fit).forEach((se, i) => expect(rel(se, before[i]!)).toBeLessThan(1e-6));
  });
});

describe('G2: the finite-difference step stays inside the bounds', () => {
  // A line whose Rate cannot go below a wall: beyond it the model has no value at all.
  const walled = (wall: number, withJacobian: boolean): EquationDefinition => ({
    id: `walled_line_${wall}_${withJacobian ? 'analytic' : 'numeric'}`,
    name: 'Line with a lower wall on the rate',
    category: 'linear_polynomial',
    formula: 'Y = Offset + Rate * X',
    parameters: [
      { name: 'Offset', description: 'Value at X = 0' },
      { name: 'Rate', description: 'Change per unit of X', defaultMin: wall },
    ],
    evaluate: (x, p) => (p[1]! < wall ? Number.NaN : p[0]! + p[1]! * x),
    ...(withJacobian
      ? {
          jacobian: (x: number, _p: ArrayLike<number>, out: Float64Array) => {
            out[0] = 1;
            out[1] = x;
          },
        }
      : {}),
    initialGuess: () => [1, wall + 1],
  });
  const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const ys = xs.map((x, i) => 10 - 1.5 * x + jitter(i, 0.6));
  const penalty = { kind: 'ridge' as const, lambda: 1, terms: { Offset: { target: 0, scale: 50 } } };

  for (const wall of [2, 0]) {
    it(`a parameter held at its lower bound of ${wall} gets a one-sided step`, () => {
      const numeric = fitRegularizedNonlinear(xs, ys, walled(wall, false), {}, penalty);
      const analytic = fitRegularizedNonlinear(xs, ys, walled(wall, true), {}, penalty);
      expect(numeric.parameters.Rate).toBe(wall);
      expect(numeric.parameterList[1]!.atBound).toBe('min');
      for (const p of numeric.parameterList) expect(Number.isFinite(p.se) && p.se > 0).toBe(true);
      expect(numeric.ambiguous).toBe(false);
      ses(numeric).forEach((se, i) => expect(rel(se, ses(analytic)[i]!)).toBeLessThan(1e-3));
    });
  }
});
