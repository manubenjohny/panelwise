/**
 * AUDIT — model comparison (extra-SS F test, AICc) and observation weighting vs SciPy 1.18.
 *
 * AICc (GraphPad / Burnham–Anderson): AICc = N·ln(SS/N) + 2K + 2K(K+1)/(N−K−1), K = #fitted params + 1;
 * probability(model 2) = exp(−0.5Δ)/(1 + exp(−0.5Δ)), Δ = AICc₂ − AICc₁.
 * Extra-SS F = ((SS₁ − SS₂)/(df₁ − df₂)) / (SS₂/df₂), P = scipy.stats.f.sf(F, df₁ − df₂, df₂).
 * Weighted references: least_squares on sqrt(w)·(y − f) == curve_fit(sigma = 1/sqrt(w), absolute_sigma=False).
 * Scripts: scratchpad/audit/nlreg/{ref_compare.py, ref_global.py, ref_weight.py, reflib.py}.
 */

import { describe, expect, it } from 'vitest';
import {
  compareModels,
  compareModelsAICc,
  computeInformationCriteria,
  createEmptyWorkspace,
  evaluateWorkspace,
  fitGlobalNonlinear,
  fitNonlinear,
  type NonlinearRegressionResult,
  type XYTable,
} from '../src/index.js';

const rep = (a: readonly number[], k: number): number[] => a.flatMap((v) => Array<number>(k).fill(v));
const XA = rep([-9, -8, -7.5, -7, -6.5, -6, -5], 3);
const YA = [
  2.1, 3.4, 1.2, 5.0, 6.8, 4.1, 12.5, 15.1, 10.9, 38.0, 41.2, 35.5, 70.3, 66.1, 73.9, 91.0, 88.7, 93.5, 99.1,
  101.8, 97.2,
];

function expectRel(actual: number, expected: number, rel = 1e-8, abs = 1e-12): void {
  const tol = Math.max(rel * Math.abs(expected), abs);
  expect(Math.abs(actual - expected), `actual=${actual} expected=${expected}`).toBeLessThanOrEqual(tol);
}

describe('AUDIT nlreg 6 — extra sum-of-squares F test and AICc', () => {
  it('3PL (HillSlope = 1) vs 4PL on replicate data: F, DFn, DFd, P, AICc, Δ, probability, evidence ratio', () => {
    const f3 = fitNonlinear(XA, YA, 'log_agonist_3pl');
    const f4 = fitNonlinear(XA, YA, 'log_agonist_4pl');
    const cmp = compareModels({
      nullModel: { n: f3.n, nFreeParams: f3.nFreeParams, ssWeighted: f3.ssWeighted, df: f3.df },
      altModel: { n: f4.n, nFreeParams: f4.nFreeParams, ssWeighted: f4.ssWeighted, df: f4.df },
    });
    expect(cmp.method).toBe('extra_ss_f');
    expect(cmp.fTest!.dfNum).toBe(1);
    expect(cmp.fTest!.dfDen).toBe(17);
    // ref_compare.py
    expectRel(cmp.fTest!.fStat, 17.06991365980647, 1e-8);
    expectRel(cmp.fTest!.pValue, 0.0006974403824546617, 1e-7);
    expectRel(f4.aicc, 44.592731370689116, 1e-9);
    expectRel(f3.aicc, 55.69195979237182, 1e-9);
    expectRel(cmp.deltaAicc, -11.099228421682703, 1e-8);
    expectRel(cmp.probabilityAlternative, 0.9961261081283, 1e-10);
    expect(cmp.preferredModel).toBe('alternative');
    const ac = compareModelsAICc([
      { id: '3', name: '3PL', n: f3.n, nFreeParams: 3, ssWeighted: f3.ssWeighted },
      { id: '4', name: '4PL', n: f4.n, nFreeParams: 4, ssWeighted: f4.ssWeighted },
    ]);
    expect(ac.preferredModelId).toBe('4');
    expectRel(ac.models[0]!.evidenceRatio, 257.1383355858016, 1e-8);
    // AIC = N ln(SS/N) + 2K ; BIC = N ln(SS/N) + K ln N, with K = 4 + 1
    const ic = computeInformationCriteria(f4.ssWeighted, 21, 4);
    expectRel(ic.aic, 40.592731370689116, 1e-9);
    expectRel(ic.bic, 45.81534355930623, 1e-9);
  });

  it('global shared-parameter null vs separate fits: F(3, 10), P and AICc probability', () => {
    const x = [-9, -8.5, -8, -7.5, -7, -6.5, -6, -5.5, -5];
    const y1 = [1.5, 3.9, 9.8, 24.0, 50.1, 76.2, 90.3, 97.5, 99.0];
    const y2 = [0.8, 1.9, 3.5, 9.1, 22.8, 48.9, 74.0, 90.5, 97.7];
    const g = fitGlobalNonlinear(
      [
        { id: 'a', x, y: y1 },
        { id: 'b', x, y: y2 },
      ],
      'log_agonist_4pl',
      { sharedParameters: ['Bottom', 'Top', 'HillSlope'] },
    );
    const s1 = fitNonlinear(x, y1, 'log_agonist_4pl');
    const s2 = fitNonlinear(x, y2, 'log_agonist_4pl');
    const cmp = compareModels({
      nullModel: { n: 18, nFreeParams: g.nFreeParams, ssWeighted: g.ssWeighted, df: g.df },
      altModel: { n: 18, nFreeParams: 8, ssWeighted: s1.ssWeighted + s2.ssWeighted, df: s1.df + s2.df },
    });
    expect(cmp.fTest!.dfNum).toBe(3);
    expect(cmp.fTest!.dfDen).toBe(10);
    expectRel(cmp.fTest!.fStat, 0.6934369399789168, 1e-8);
    expectRel(cmp.fTest!.pValue, 0.5767376610090029, 1e-8);
    expectRel(cmp.deltaAicc, 17.461783436077543, 1e-8);
    expectRel(cmp.probabilityAlternative, 0.00016149227918324575, 1e-7);
    expect(cmp.preferredModel).toBe('null');
  });

  it('confidence level other than 95%: 99% Wald CI uses t(0.995, df)', () => {
    const f = fitNonlinear(XA, YA, 'log_agonist_4pl', { confidenceLevel: 0.99 });
    const p = f.parameterList.find((q) => q.name === 'LogEC50')!;
    // scipy.stats.t.ppf(0.995, 17) = 2.8982305196774183
    expectRel(p.waldLower, -6.861874478082441, 2e-8);
    expectRel(p.waldUpper, -6.73990864296446, 2e-8);
  });
});

describe('AUDIT nlreg 7 — weighting (relative weights, s² = SS_w/df) vs SciPy', () => {
  const x = [0.5, 1, 2, 4, 8, 16, 32, 64];
  const y = [1.9, 3.6, 6.1, 9.4, 12.2, 14.8, 16.1, 17.4];
  const sd = [0.2, 0.3, 0.4, 0.6, 0.9, 1.0, 1.3, 1.5];
  const nn = [3, 3, 4, 3, 3, 5, 3, 3];
  // ref_weight.py: w = 1/y², 1/y, 1/x, 1/x², n/sd² (observed-Y weights, fixed during the fit)
  const refs = {
    '1/Y2': { p: [18.625717352933545, 4.221098700127219], se: [0.29467529331179315, 0.12260064354249581], ss: 0.0036921468463758243, r2: 0.9989761167085227, adj: 0.9988054694932765, syx: 0.02480640658639022, ssU: 0.268303086270412 },
    '1/Y': { p: [18.44700168061678, 4.077086621614577], se: [0.185250010820057, 0.10987655183443984], ss: 0.020029197005495384, r2: 0.9994085445352568, adj: 0.9993099686244663, syx: 0.05777715379729169, ssU: 0.16752056350085123 },
    '1/X': { p: [18.68167188549033, 4.181067279170001], se: [0.33408740033440915, 0.1369912810359932], ss: 0.043938221818151046, r2: 0.9989424966913603, adj: 0.9987662461399203, syx: 0.08557474492916611, ssU: 0.28511795822904973 },
    '1/X2': { p: [19.82802186284882, 4.604081706150556], se: [0.7435332202327687, 0.22459614419995014], ss: 0.020838055943821324, r2: 0.9981311282784219, adj: 0.9978196496581588, syx: 0.05893224350022847, ssU: 3.280022583091748 },
    '1/SD2': { p: [18.606654209265493, 4.15370226658724], se: [0.2667446388651844, 0.11825516275208206], ss: 1.6876604288324575, r2: 0.9991579984972727, adj: 0.9990176649134849, syx: 0.5303552942497538, ssU: 0.23116656140169078 },
  } as const;

  for (const [mode, ref] of Object.entries(refs)) {
    it(`Michaelis–Menten weighted ${mode}`, () => {
      const f = fitNonlinear(x, y, 'michaelis_menten', { weighting: mode as '1/Y2', sd, nReplicates: nn });
      expect(f.df).toBe(6);
      f.parameterList.forEach((p, i) => {
        expectRel(p.estimate, ref.p[i]!, 3e-8);
        expectRel(p.se, ref.se[i]!, 1e-7);
      });
      expectRel(f.ssWeighted, ref.ss, 1e-9);
      expectRel(f.rSquared, ref.r2, 1e-10);
      expectRel(f.adjustedRSquared, ref.adj, 1e-10);
      expectRel(f.syx, ref.syx, 1e-9);
      expectRel(f.ssUnweighted, ref.ssU, 1e-6);
    });
  }

  it('DAG Mean/SEM/N table with 1/SD² weighting → w = N/SD² = 1/SEM² (curve_fit sigma = SEM)', () => {
    const sem = sd.map((s, i) => s / Math.sqrt(nn[i]!));
    const table: XYTable = {
      id: 't',
      name: 'means',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: x,
      subcolumnFormat: 'mean_sem_n',
      subcolumnCount: 3,
      series: [{ id: 's', name: 's', subcolumns: [y, sem, nn] }],
      exclusions: [],
    };
    const ws = createEmptyWorkspace({ id: 'w', name: 'w' });
    ws.tables = [table];
    ws.analyses = [
      {
        id: 'a',
        name: 'a',
        sourceId: 't',
        enabled: true,
        spec: { kind: 'nonlinear_regression', equationId: 'michaelis_menten', weighting: '1/SD2', ciMethod: 'asymptotic' },
      },
    ];
    const res = evaluateWorkspace(ws).snapshot.results.a as NonlinearRegressionResult;
    const f = res.fits[0]!;
    expect(f.nPoints).toBe(8); // means are fitted; n = number of X rows
    expect(f.df).toBe(6);
    expectRel(f.parameters[0]!.value, refs['1/SD2'].p[0], 3e-8);
    expectRel(f.parameters[1]!.value, refs['1/SD2'].p[1], 3e-8);
    expectRel(f.parameters[0]!.se!, refs['1/SD2'].se[0], 1e-7);
  });
});
