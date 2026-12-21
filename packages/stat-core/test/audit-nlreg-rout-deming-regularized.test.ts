/**
 * AUDIT — ROUT outlier fitting, Deming error-ratio convention, ridge / LASSO fits.
 *
 * ROUT reference: Motulsky & Brown (2006) BMC Bioinformatics 7:123, and the Prism guide —
 *   (1) robust (Lorentzian) fit, (2) flag outliers by FDR Q, (3) REMOVE them and fit the remaining points by
 *   ordinary least squares; the reported parameters/SE/CI/df/Sy.x come from step 3.
 * Step-3 numbers come from SciPy (scratchpad/audit/nlreg/ref_rout.py, reflib.fit = least_squares + GN polish):
 *   keep = arange(21) != 10; fit(f4, xA[keep], yO[keep], [2, 100, -7, 1])
 * Deming reference: closed form + scipy.odr (scratchpad/audit/nlreg/ref_deming.py).
 * Ridge / LASSO reference: closed-form penalised least squares (scratchpad/audit/nlreg/ref_reg.py).
 */

import { describe, expect, it } from 'vitest';
import {
  createEmptyWorkspace,
  demingRegression,
  evaluateWorkspace,
  fitNonlinear,
  fitRegularizedNonlinear,
  type NonlinearRegressionResult,
  type XYTable,
} from '../src/index.js';

function expectRel(actual: number, expected: number, rel = 1e-8, abs = 1e-12): void {
  const tol = Math.max(rel * Math.abs(expected), abs);
  expect(Math.abs(actual - expected), `actual=${actual} expected=${expected}`).toBeLessThanOrEqual(tol);
}

const rep = (a: readonly number[], k: number): number[] => a.flatMap((v) => Array<number>(k).fill(v));
const XA = rep([-9, -8, -7.5, -7, -6.5, -6, -5], 3);
const YA = [
  2.1, 3.4, 1.2, 5.0, 6.8, 4.1, 12.5, 15.1, 10.9, 38.0, 41.2, 35.5, 70.3, 66.1, 73.9, 91.0, 88.7, 93.5, 99.1,
  101.8, 97.2,
];

function xyWorkspace(xv: number[], subcolumns: number[][], spec: Record<string, unknown>) {
  const table: XYTable = {
    id: 't',
    name: 't',
    kind: 'xy',
    xFormat: 'numbers',
    xValues: xv,
    subcolumnFormat: 'replicates',
    subcolumnCount: subcolumns.length,
    series: [{ id: 's', name: 's', subcolumns }],
    exclusions: [],
  };
  const ws = createEmptyWorkspace({ id: 'w', name: 'w' });
  ws.tables = [table];
  ws.analyses = [
    { id: 'a', name: 'a', sourceId: 't', enabled: true, spec: { kind: 'nonlinear_regression', ...spec } as never },
  ];
  return evaluateWorkspace(ws).snapshot.results.a as NonlinearRegressionResult;
}

describe('AUDIT nlreg 11 — ROUT (Q = 1%)', () => {
  const yOut = YA.slice();
  yOut[10] = 80; // gross outlier at X = −7.5 (true ≈ 12)

  it('flags the injected outlier (index 10) and nothing else', () => {
    const f = fitNonlinear(XA, yOut, 'log_agonist_4pl', { routQ: 0.01 });
    expect(f.routOutliers?.outlierIndices).toEqual([10]);
  });

  it('ROUT reports the IRLS-Lorentzian fit; Prism/Motulsky–Brown report an OLS refit without the outlier (df = 16)', () => {
    const f = fitNonlinear(XA, yOut, 'log_agonist_4pl', { routQ: 0.01 });
    // SciPy: OLS on the 20 retained points
    //   p  [2.1855587593676864, 99.97610158437031, -6.786461384316137, 1.2593114959004879]
    //   se [1.001334531221568, 1.2096359160947352, 0.0203573874248517, 0.06210605598132501]
    //   ss 72.08095713972816  df 16  r2 0.9976472578305574  syx 2.1225126198053594
    // Panelwise today: LogEC50 −6.7931215, SE 0.0179620, df 17, Sy.x 1.5972362 (IRLS-weighted SS 43.37)
    expect(f.df).toBe(16);
    const L = f.parameterList.find((p) => p.name === 'LogEC50')!;
    expectRel(L.estimate, -6.786461384316137, 1e-7);
    expectRel(L.se, 0.0203573874248517, 1e-5);
    expectRel(L.waldLower, -6.8296171177963805, 1e-7);
    expectRel(L.waldUpper, -6.743305650835894, 1e-7);
    expectRel(f.syx, 2.1225126198053594, 1e-7);
    expectRel(f.rSquared, 0.9976472578305574, 1e-9);
  });

  it('with ROUT on and no point flagged, results should equal plain least squares on all points', () => {
    const y30 = YA.slice();
    y30[10] = 30; // large residual but below the Q = 1% threshold
    const f = fitNonlinear(XA, y30, 'log_agonist_4pl', { routQ: 0.01 });
    expect(f.routOutliers?.outlierIndices ?? []).toEqual([]);
    // SciPy OLS on all 21 points: LogEC50 −6.76782639986647, SE 0.021676916672985855, SS 104.1079931577973, Sy.x 2.4746716140768026
    // Panelwise today: LogEC50 −6.7827843, SE 0.0175707, Sy.x 1.6070422
    const L = f.parameterList.find((p) => p.name === 'LogEC50')!;
    expectRel(L.estimate, -6.76782639986647, 1e-7);
    expectRel(L.se, 0.021676916672985855, 1e-5);
    expectRel(f.syx, 2.4746716140768026, 1e-7);
  });

  it('DAG "Robust (Lorentzian / ROUT)" analysis excludes the flagged point from n and df', () => {
    const xv = [-9, -8, -7.5, -7, -6.5, -6, -5];
    const subs = [0, 1, 2].map((k) => xv.map((_, r) => yOut[3 * r + k]!));
    const res = xyWorkspace(xv, subs, {
      equationId: 'log_agonist_4pl',
      robustLoss: 'lorentzian',
      routQPercent: 1,
      ciMethod: 'asymptotic',
    });
    const f = res.fits[0]!;
    // Panelwise today: nPoints 21, nExcluded 0, df 17, LogEC50 −6.7931215
    expect(f.df).toBe(16);
    expectRel(f.parameters.find((p) => p.name === 'LogEC50')!.value, -6.786461384316137, 1e-7);
  });
});

describe('AUDIT nlreg 12 — Deming regression error-variance ratio', () => {
  const x = [1.0, 2.1, 2.9, 4.2, 5.0, 6.1, 6.8, 8.2, 9.1, 9.8];
  const y = [1.3, 1.9, 3.4, 3.9, 5.4, 5.8, 7.3, 7.9, 9.4, 10.4];
  // ref_deming.py: b = (Syy − δSxx + sqrt((Syy − δSxx)² + 4δSxy²)) / (2Sxy), δ = σ²_y/σ²_x
  //   δ = 4    → b = 1.021708013863147,  a = 0.030171763475428826
  //   δ = 0.25 → b = 1.0308344173076411, a = −0.020205983538179595
  //   scipy.odr(RealData(x, y, sx=2, sy=1)) → [1.030833331357564, −0.02019850433601393]   (σ²_x/σ²_y = 4)

  it('engine: demingRegression({ varianceRatio: λ }) uses λ = σ²_y/σ²_x as documented in deming.ts', () => {
    const d = demingRegression(x, y, { varianceRatio: 4 });
    expectRel(d.slope, 1.021708013863147, 1e-12);
    expectRel(d.intercept, 0.030171763475428826, 1e-10);
  });

  it('the dialog asks for "Variance of X errors ÷ variance of Y errors" but the DAG passes it as σ²_y/σ²_x', () => {
    // User enters 4 in NonlinearFitDialog ("Variance of X errors ÷ variance of Y errors") → spec.demingVarianceRatio = 4.
    // Methods text (fitModels.ts) also says "ratio of X to Y error variance set to 4". Correct slope is the δ = 0.25 one.
    const res = xyWorkspace(x, [y], { equationId: 'deming', demingVarianceRatio: 4 });
    const slope = res.fits[0]!.parameters.find((p) => p.name === 'Slope')!.value;
    // Panelwise today: 1.0217080138631467 (δ = 4)
    expectRel(slope, 1.0308344173076411, 1e-9);
  });
});

describe('AUDIT nlreg 13 — ridge / LASSO penalised fits', () => {
  const x = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const y = [1.1, 1.9, 3.2, 3.8, 5.1, 6.2, 6.8, 8.1, 9.0, 9.9];

  it('ridge (λ = 1, Slope → 0.5, scale 0.1): estimates, sandwich SE, edf = tr(A⁻¹JᵀJ), df = n − edf', () => {
    // ref_reg.py: c = λσ²/scale² with σ from the unpenalised fit (0.15897398300579646);
    //   b = solve(XᵀX + diag(c, 0), Xᵀy + (c·0.5, 0)); cov = s²A⁻¹XᵀXA⁻¹, s² = SS/(n − edf)
    const r = fitRegularizedNonlinear(x, y, 'simple_linear', {}, { kind: 'ridge', lambda: 1, terms: { Slope: { target: 0.5, scale: 0.1 } } });
    const [slope, icpt] = r.parameterList;
    expectRel(slope!.estimate, 0.9763177590078057, 1e-11);
    expectRel(icpt!.estimate, 1.1165700844648738, 1e-11);
    expectRel(slope!.se, 0.017671750264278696, 1e-10);
    expectRel(icpt!.se, 0.09518693769500061, 1e-10);
    expectRel(slope!.waldLower, 0.9355928716154036, 1e-11);
    expectRel(icpt!.waldUpper, 1.3359302078756443, 1e-11);
    expectRel(r.ssWeighted, 0.21974664293072907, 1e-10);
    expectRel(r.regularization.effectiveParameters, 1.9702769164973808, 1e-12);
    expectRel(r.df, 8.029723083502619, 1e-12);
    expectRel(r.regularization.sigmaRef, 0.15897398300579646, 1e-12);
  });

  it('LASSO (λ = 3, Slope → 0, scale 0.05) equals the soft-threshold solution', () => {
    // slope = sign(b)·max(|Sxy| − λσ²/scale, 0)/Sxx = 0.9725289256198347; intercept = ȳ − slope·x̄ = 1.1336198347107436
    const l = fitRegularizedNonlinear(x, y, 'simple_linear', {}, { kind: 'lasso', lambda: 3, terms: { Slope: { target: 0, scale: 0.05 } } });
    expectRel(l.parameterList[0]!.estimate, 0.9725289256198347, 1e-9);
    expectRel(l.parameterList[1]!.estimate, 1.1336198347107436, 1e-9);
  });

  it('a LASSO-shrunk parameter is reported as a user-fixed constant (constraint "fixed", SE 0, CI [0, 0])', () => {
    // λ = 200: λσ²/scale = 101.1 > |Sxy| = 81.75, so Slope is shrunk exactly to 0 (regularization.terms says
    // shrunkToTarget: true). The DAG result labels it constraint 'fixed' / ciStatus 'fixed' with SE 0 and a
    // zero-width CI — indistinguishable from "HillSlope constrained to 1" in the results table.
    const res = xyWorkspace(x, [y], {
      equationId: 'linear',
      regularization: { kind: 'lasso', lambda: 200, terms: { Slope: { target: 0, scale: 0.05 } } },
    });
    const s = res.fits[0]!.parameters.find((p) => p.name === 'Slope')!;
    expect(s.value).toBe(0);
    expect(s.constraint).not.toBe('fixed');
    expect(s.ciStatus).not.toBe('fixed');
  });
});
