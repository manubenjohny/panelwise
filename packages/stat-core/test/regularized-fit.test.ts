import { describe, expect, it } from 'vitest';
import {
  AnalysisSpecSchema,
  DEFAULT_LAMBDA_GRID,
  evaluateAnalysisNode,
  fitNonlinear,
  fitRegularizedNonlinear,
  type AnalysisNode,
  type NonlinearRegressionResult,
  type XYTable,
} from '../src/index.js';

// Deterministic "noise" so every run sees the same data.
const jitter = (i: number, amp: number) => amp * Math.sin(i * 12.9898 + 78.233);

const logX = [-10, -9.5, -9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5, -4.5];
const inhibitorY = logX.map((x, i) => 5 + 95 / (1 + 10 ** ((x + 7.2) * 1.1)) + jitter(i, 3));

const linX = Array.from({ length: 15 }, (_, i) => i / 2);
const linearY = linX.map((x, i) => 2 + 3 * x + jitter(i, 0.4));

describe('regularized nonlinear regression', () => {
  it('λ = 0 gives the ordinary least-squares fit', () => {
    const ordinary = fitNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor');
    const ridge0 = fitRegularizedNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor', {}, {
      kind: 'ridge',
      lambda: 0,
      terms: { HillSlope: { target: -3, scale: 1 } },
    });
    for (const name of ['Bottom', 'Top', 'LogIC50', 'HillSlope']) {
      expect(ridge0.parameters[name]).toBeCloseTo(ordinary.parameters[name]!, 4);
    }
    expect(ridge0.regularization.effectiveParameters).toBeCloseTo(4, 6);
    expect(ridge0.ssWeighted).toBeCloseTo(ordinary.ssWeighted, 6);
  });

  it('ridge pulls the penalized parameter toward its target, more as λ grows', () => {
    const target = -3;
    const distances = [0.1, 1, 10, 100, 10000].map((lambda) => {
      const fit = fitRegularizedNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor', {}, {
        kind: 'ridge',
        lambda,
        terms: { HillSlope: { target, scale: 1 } },
      });
      expect(fit.regularization.lambdaChosenBy).toBe('user');
      expect(fit.regularization.effectiveParameters).toBeLessThan(4);
      return Math.abs(fit.parameters.HillSlope! - target);
    });
    for (let i = 1; i < distances.length; i++) expect(distances[i]!).toBeLessThan(distances[i - 1]!);
    expect(distances.at(-1)!).toBeLessThan(0.05);
  });

  it('a penalty leaves the fit worse on the data but never better (it trades fit for stability)', () => {
    const ordinary = fitNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor');
    const ridge = fitRegularizedNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor', {}, {
      kind: 'ridge',
      lambda: 10,
      terms: { HillSlope: { target: -3, scale: 1 } },
    });
    expect(ridge.ssWeighted).toBeGreaterThanOrEqual(ordinary.ssWeighted * (1 - 1e-9));
    expect(ridge.regularization.penalty).toBeGreaterThan(0);
    const hill = ridge.parameterList.find((p) => p.name === 'HillSlope')!;
    expect(Number.isFinite(hill.se)).toBe(true);
    expect(hill.waldLower).toBeLessThan(hill.estimate);
    expect(hill.waldUpper).toBeGreaterThan(hill.estimate);
  });

  it('LASSO sets a weak term exactly to its target', () => {
    // The data are linear; the quadratic coefficient B2 only fits noise (|B2| ≈ 0.03).
    const ordinary = fitNonlinear(linX, linearY, 'polynomial_quadratic');
    expect(ordinary.parameters.B2).not.toBe(0);
    const lasso = fitRegularizedNonlinear(linX, linearY, 'polynomial_quadratic', {}, {
      kind: 'lasso',
      lambda: 5,
      terms: { B2: { target: 0, scale: 0.01 } },
    });
    const term = lasso.regularization.terms.find((t) => t.name === 'B2')!;
    expect(term.shrunkToTarget).toBe(true);
    expect(lasso.parameters.B2).toBe(0);
    // With B2 at 0 the remaining terms are exactly the straight-line fit.
    const line = fitNonlinear(linX, linearY, 'simple_linear');
    expect(lasso.parameters.B1).toBeCloseTo(line.parameters.Slope!, 4);
    expect(lasso.parameters.B0).toBeCloseTo(line.parameters.YIntercept!, 4);
    expect(lasso.parameterList.find((p) => p.name === 'B2')!.fixed).toBe(true);
  });

  it('LASSO keeps a term the data need', () => {
    const lasso = fitRegularizedNonlinear(linX, linearY, 'simple_linear', {}, {
      kind: 'lasso',
      lambda: 1,
      terms: { Slope: { target: 0, scale: 1 } },
    });
    expect(lasso.regularization.terms[0]!.shrunkToTarget).toBe(false);
    expect(lasso.parameters.Slope).toBeGreaterThan(2.5);
  });

  it('automatic strength picks a grid value by cross-validation', () => {
    const fit = fitRegularizedNonlinear(logX, inhibitorY, 'dose_response_4pl_log_inhibitor', {}, {
      kind: 'ridge',
      lambda: 'auto',
      terms: { HillSlope: { target: -1, scale: 1 } },
    });
    expect(fit.regularization.lambdaChosenBy).toBe('cross_validation');
    expect(DEFAULT_LAMBDA_GRID).toContain(fit.regularization.lambda);
    expect(fit.regularization.cv?.folds).toBe(5);
    expect(fit.regularization.cv?.grid).toHaveLength(DEFAULT_LAMBDA_GRID.length);
    const best = Math.min(...fit.regularization.cv!.grid.map((g) => g.cvError));
    expect(fit.regularization.cv!.grid.find((g) => g.lambda === fit.regularization.lambda)!.cvError).toBe(best);
  });

  it('rejects a penalty without a positive scale', () => {
    expect(() =>
      fitRegularizedNonlinear(linX, linearY, 'simple_linear', {}, {
        kind: 'ridge',
        lambda: 1,
        terms: { Slope: { target: 0, scale: 0 } },
      }),
    ).toThrow(/scale/);
  });
});

describe('regularized fits through the analysis DAG', () => {
  const table: XYTable = {
    id: 't',
    name: 'Dose response',
    kind: 'xy',
    xFormat: 'numbers',
    subcolumnCount: 1,
    subcolumnFormat: 'replicates',
    exclusions: [],
    xValues: logX,
    series: [{ id: 'a', name: 'Compound A', subcolumns: [inhibitorY] }],
  };
  const spec = {
    kind: 'nonlinear_regression' as const,
    equationId: 'log_inhibitor_4pl' as const,
    ciMethod: 'profile_likelihood' as const,
    robustLoss: 'lorentzian' as const,
    regularization: { kind: 'ridge' as const, lambda: 2, terms: { HillSlope: { target: -1, scale: 0.5 } } },
  };

  it('the saved spec validates', () => {
    expect(AnalysisSpecSchema.safeParse(spec).success).toBe(true);
    expect(
      AnalysisSpecSchema.safeParse({ ...spec, regularization: { kind: 'lasso', autoLambda: true, terms: {} } }).success,
    ).toBe(true);
    expect(
      AnalysisSpecSchema.safeParse({ ...spec, regularization: { kind: 'ridge', terms: { H: { target: 0, scale: -1 } } } })
        .success,
    ).toBe(false);
  });

  it('reports the penalty, Wald intervals and why the iterations stopped', () => {
    const node: AnalysisNode = { id: 'an', name: 'fit', sourceId: 't', enabled: true, spec };
    const result = evaluateAnalysisNode(node, table) as NonlinearRegressionResult;
    expect(result.kind).toBe('nonlinear_regression');
    expect(result.ciMethod).toBe('asymptotic');
    expect(result.robustLoss).toBe('none');
    const fit = result.fits[0]!;
    expect(fit.regularization?.kind).toBe('ridge');
    expect(fit.regularization?.lambda).toBe(2);
    expect(fit.regularization?.terms[0]?.name).toBe('HillSlope');
    expect(typeof fit.stopReason).toBe('string');
    expect(fit.curvePoints.length).toBeGreaterThan(10);
  });

  it('ordinary fits are unchanged and still report a stop reason', () => {
    const node: AnalysisNode = {
      id: 'an',
      name: 'fit',
      sourceId: 't',
      enabled: true,
      spec: { kind: 'nonlinear_regression', equationId: 'log_inhibitor_4pl' },
    };
    const result = evaluateAnalysisNode(node, table) as NonlinearRegressionResult;
    expect(result.ciMethod).toBe('profile_likelihood');
    expect(result.fits[0]!.regularization).toBeUndefined();
    expect(result.fits[0]!.stopReason).toMatch(/converged/i);
  });
});
