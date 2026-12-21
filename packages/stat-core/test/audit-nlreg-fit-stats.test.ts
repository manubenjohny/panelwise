/**
 * AUDIT — nonlinear regression fit statistics vs SciPy 1.18 / NumPy 2.5.
 *
 * Reference values were produced by `scipy.optimize.least_squares(method='lm', x_scale='jac',
 * xtol=ftol=gtol=1e-15)` followed by Gauss-Newton polishing with a 5-point-stencil Jacobian;
 * covariance = s²(JᵀWJ)⁻¹ with s² = SS/(n − k); CI = est ± t(0.975, df)·SE;
 * R² = 1 − SS/SS_tot (weighted mean for weighted fits); adjR² = 1 − (1 − R²)(n − 1)/df.
 * Scripts: %TEMP%/claude/.../scratchpad/audit/nlreg/{reflib.py, ref_core.py, ref_bands.py,
 * ref_global.py, ref_profile.py, ref_profileA.py, ref_compare.py}.
 *
 *   def fit(f, x, y, p0, w=None):
 *       r = lambda p: sqrt(w)*(y - f(x, p))
 *       p = least_squares(r, p0, method='lm', x_scale='jac', xtol=1e-15, ftol=1e-15, gtol=1e-15).x
 *       ... Gauss-Newton polish ...; J = sqrt(w)*df/dp (5-point stencil)
 *       ss = sum(r(p)**2); df = n - k; cov = ss/df * inv(J.T @ J); t = stats.t.ppf(0.975, df)
 *
 * Extends textbook-reference-parity.test.ts §1–2 (4PL profile CI, 5PL weighting) — no overlap.
 */

import { describe, expect, it } from 'vitest';
import {
  computeProfileLikelihoodCIs,
  createEmptyWorkspace,
  evaluateWorkspace,
  fitGlobalNonlinear,
  fitNonlinear,
  interpolateXFromY,
  interpolateYFromX,
  runsTest,
  type NonlinearFitResult,
  type NonlinearRegressionResult,
  type XYTable,
} from '../src/index.js';

const rep = (a: readonly number[], k: number): number[] => a.flatMap((v) => Array<number>(k).fill(v));

/** Dataset A: 4PL agonist, 7 doses × triplicates, each replicate an individual point (Prism default). */
const XA = rep([-9, -8, -7.5, -7, -6.5, -6, -5], 3);
const YA = [
  2.1, 3.4, 1.2, 5.0, 6.8, 4.1, 12.5, 15.1, 10.9, 38.0, 41.2, 35.5, 70.3, 66.1, 73.9, 91.0, 88.7, 93.5, 99.1,
  101.8, 97.2,
];

interface Ref {
  p: number[];
  se: number[];
  lo: number[];
  hi: number[];
  ss: number;
  df: number;
  r2: number;
  adj: number;
  syx: number;
}

/** Relative closeness (parameters ~ 6–7 s.f.) with an absolute floor for values near zero. */
function expectRel(actual: number, expected: number, rel = 2e-6, abs = 1e-9): void {
  const tol = Math.max(rel * Math.abs(expected), abs);
  expect(Math.abs(actual - expected), `actual=${actual} expected=${expected}`).toBeLessThanOrEqual(tol);
}

function expectFitMatches(fit: NonlinearFitResult, ref: Ref, rel = 2e-6): void {
  const free = fit.parameterList.filter((p) => !p.fixed);
  expect(free.length).toBe(ref.p.length);
  expect(fit.df).toBe(ref.df);
  free.forEach((p, i) => {
    expectRel(p.estimate, ref.p[i]!, rel, 1e-7);
    expectRel(p.se, ref.se[i]!, 1e-5, 1e-9);
    expectRel(p.waldLower, ref.lo[i]!, rel, 1e-6);
    expectRel(p.waldUpper, ref.hi[i]!, rel, 1e-6);
  });
  expectRel(fit.ssWeighted, ref.ss, 1e-9, 1e-14);
  expectRel(fit.rSquared, ref.r2, 1e-10);
  expectRel(fit.adjustedRSquared, ref.adj, 1e-10);
  expectRel(fit.syx, ref.syx, 1e-9);
}

describe('AUDIT nlreg 1 — best-fit values, SE, Wald CI, df, R², adj R², Sy.x vs SciPy', () => {
  it('4PL agonist with triplicates: n counts every replicate (n = 21, df = 17)', () => {
    const fit = fitNonlinear(XA, YA, 'log_agonist_4pl');
    expect(fit.n).toBe(21);
    expectFitMatches(fit, {
      p: [1.8728423789305637, 99.97543921378087, -6.800891560523451, 1.2322928070622585],
      se: [1.0933102332762719, 1.3194783688095726, 0.02104143101970308, 0.0639563735169745],
      lo: [-0.43384058264029113, 97.19158319665235, -6.845285099468725, 1.0973566539144195],
      hi: [4.179525340501419, 102.7592952309094, -6.756498021578176, 1.3672289602100975],
      ss: 90.13595752784886,
      df: 17,
      r2: 0.9970598800437327,
      adj: 0.9965410353455679,
      syx: 2.302632221762084,
    }, 5e-6);
    // EC50 = 10^LogEC50; Span = Top − Bottom
    expectRel(fit.derivedParameters.EC50!, 10 ** -6.800891560523451, 1e-6);
    expectRel(fit.derivedParameters.Span!, 99.97543921378087 - 1.8728423789305637, 1e-6);
  });

  it('fixing HillSlope = 1 removes it from k: df = n − 3 = 18 and equals the 3PL fit', () => {
    const ref: Ref = {
      p: [-0.8472291679524272, 103.32990279799503, -6.793294715982469],
      se: [1.3534951907109147, 1.638394229589912, 0.03362342042764391],
      lo: [-3.6908170454772353, 99.88776425044585, -6.863934901027197],
      hi: [1.9963587095723812, 106.77204134554421, -6.722654530937741],
      ss: 180.64260533045845,
      df: 18,
      r2: 0.9941076686435587,
      adj: 0.9934529651595096,
      syx: 3.1679173436402315,
    };
    const fixedHill = fitNonlinear(XA, YA, 'log_agonist_4pl', { constraints: { HillSlope: { fixed: 1 } } });
    expect(fixedHill.nFreeParams).toBe(3);
    expectFitMatches(fixedHill, ref);
    const hill = fixedHill.parameterList.find((p) => p.name === 'HillSlope')!;
    expect(hill.fixed).toBe(true);
    expect(hill.se).toBe(0);
    expectFitMatches(fitNonlinear(XA, YA, 'log_agonist_3pl'), ref);
  });

  it('Michaelis–Menten', () => {
    expectFitMatches(
      fitNonlinear([0.5, 1, 2, 4, 8, 16, 32, 64], [1.9, 3.6, 6.1, 9.4, 12.2, 14.8, 16.1, 17.4], 'michaelis_menten'),
      {
        p: [18.360217897364656, 3.9824800401250515],
        se: [0.13634199909385472, 0.10877878954905536],
        lo: [18.026601043973105, 3.7163079308242626],
        hi: [18.693834750756206, 4.2486521494258405],
        ss: 0.14897257926837376,
        df: 6,
        r2: 0.9993836690675518,
        adj: 0.9992809472454771,
        syx: 0.15757145430374,
      },
    );
  });

  it('one-phase decay incl. HalfLife = ln2/K and Tau = 1/K', () => {
    const fit = fitNonlinear(
      [0, 1, 2, 3, 4, 6, 8, 10, 15, 20],
      [101.2, 74.9, 57.3, 44.0, 35.8, 24.1, 18.9, 16.3, 14.0, 13.5],
      'one_phase_decay',
    );
    expectFitMatches(fit, {
      p: [101.02567913959942, 13.51483946883803, 0.3483122042311205],
      se: [0.28247852043144844, 0.18615952771180075, 0.0028645835088200347],
      lo: [100.35772357963317, 13.074642134945647, 0.3415385405954519],
      hi: [101.69363469956566, 13.955036802730413, 0.35508586786678914],
      ss: 0.6887819082952301,
      df: 7,
      r2: 0.9999131897664714,
      adj: 0.9998883868426061,
      syx: 0.31368362321094667,
    });
    // Python: log(2)/K = 1.9900169220025707, 1/K = 2.8709875446582283
    expectRel(fit.derivedParameters.HalfLife!, 1.9900169220025707, 1e-7);
    expectRel(fit.derivedParameters.Tau!, 2.8709875446582283, 1e-7);
    expectRel(fit.derivedParameters.Span!, 101.02567913959942 - 13.51483946883803, 1e-7);
  });

  it('Gaussian peak (+ FWHM = 2√(2ln2)·SD, Area = A·SD·√(2π))', () => {
    const fit = fitNonlinear(
      [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5],
      [0.3, 1.1, 3.9, 10.2, 18.7, 24.6, 19.9, 11.1, 4.4, 1.0, 0.6],
      'gaussian_peak',
    );
    expectFitMatches(fit, {
      p: [24.057176649387934, 0.06026407736618648, 1.5737411493576616],
      se: [0.25812005464279064, 0.01949723993119546, 0.01949853052550949],
      lo: [23.46195073600253, 0.015303361459781964, 1.528777457335432],
      hi: [24.652402562773336, 0.105224793272591, 1.6187048413798912],
      ss: 0.9911345539091527,
      df: 8,
      r2: 0.9987309564441107,
      adj: 0.9984136955551384,
      syx: 0.3519826973569071,
    });
    expectRel(fit.derivedParameters.FWHM!, 2 * Math.sqrt(2 * Math.LN2) * 1.5737411493576616, 1e-6);
    expectRel(fit.derivedParameters.Area!, 24.057176649387934 * 1.5737411493576616 * Math.sqrt(2 * Math.PI), 1e-6);
  });

  it('exponential growth (+ DoublingTime = ln2/k)', () => {
    const fit = fitNonlinear([0, 1, 2, 3, 4, 5, 6], [10.4, 13.1, 17.9, 23.2, 31.8, 41.5, 55.9], 'exponential_growth');
    expectFitMatches(fit, {
      p: [10.00206638929292, 0.2863004207155387],
      se: [0.15665082629715685, 0.003105894420326127],
      lo: [9.59938262067603, 0.27831646493524415],
      hi: [10.404750157909811, 0.2942843764958332],
      ss: 0.6899319120799179,
      df: 5,
      r2: 0.9995770476779501,
      adj: 0.9994924572135401,
      syx: 0.37146518331599204,
    });
    expectRel(fit.derivedParameters.DoublingTime!, 2.421048417699113, 1e-7);
  });

  it('quadratic polynomial equals the exact linear least-squares solution (numpy.linalg.lstsq)', () => {
    const fit = fitNonlinear([0, 1, 2, 3, 4, 5, 6, 7], [1.2, 2.9, 7.1, 12.8, 21.3, 31.0, 43.2, 56.9], 'polynomial_quadratic');
    // np.linalg.lstsq: [1.0666666666666482, 0.9952380952381008, 0.9999999999999997], rss 0.219047619048
    expectFitMatches(fit, {
      p: [1.0666666666666482, 0.9952380952381008, 0.9999999999999997],
      se: [0.17615829821652293, 0.11756216090919894, 0.016148404721850383],
      lo: [0.6138373543681995, 0.6930349388095438, 0.9584892040651543],
      hi: [1.5194959975521973, 1.2974412495922245, 1.0415107957701388],
      ss: 0.21904761904761755,
      df: 5,
      r2: 0.9999232225434636,
      adj: 0.999892511560849,
      syx: 0.2093072473889127,
    }, 1e-7);
  });

  it('Boltzmann activation (TempC held constant, not counted in k) + gating charge z = RT/(F·k)', () => {
    const fit = fitNonlinear(
      Array.from({ length: 13 }, (_, i) => -80 + 10 * i),
      [0.02, 0.01, 0.05, 0.12, 0.3, 0.55, 0.78, 0.9, 0.97, 0.99, 1.01, 0.98, 1.0],
      'boltzmann_activation',
    );
    expect(fit.nFreeParams).toBe(4);
    expectFitMatches(fit, {
      p: [0.002828740648678868, 0.998273664940964, -31.809657481036982, 9.346211151359189],
      se: [0.00742164729709999, 0.005093205226967445, 0.33509058608838943, 0.2997793726228173],
      lo: [-0.013960191944217812, 0.9867520342551783, -32.56768505054308, 8.66806309632133],
      hi: [0.019617673241575546, 1.0097952956267497, -31.051629911530885, 10.024359206397047],
      ss: 0.0009583473023078361,
      df: 9,
      r2: 0.9995629358031923,
      adj: 0.9994172477375898,
      syx: 0.010319061662271409,
    });
    // 1000·R·T/F/k at 22 °C, CODATA 2018 R and F
    expectRel(fit.derivedParameters.GatingCharge!, 2.721322973740698, 1e-6);
  });

  it('two-phase decay (PercentFast parameterization)', () => {
    expectFitMatches(
      fitNonlinear(
        [0, 0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32],
        [100.3, 72.1, 55.8, 45.2, 39.6, 33.1, 29.9, 25.7, 22.4, 17.3, 13.9, 10.2, 8.6],
        'two_phase_decay',
      ),
      {
        p: [100.4002780894914, 6.779316915984099, 65.30120631102619, 1.1647913129940486, 0.09292832352760956],
        se: [0.2738246516753294, 0.4306835423957099, 0.502887894870168, 0.02053094343139956, 0.004399525430139088],
        lo: [99.76883731040725, 5.786158886255214, 64.14154474591146, 1.1174468725415985, 0.08278299969277293],
        hi: [101.03171886857554, 7.772474945712984, 66.46086787614092, 1.2121357534464987, 0.10307364736244619],
        ss: 0.6373723578634135,
        df: 8,
        r2: 0.9999251528032989,
        adj: 0.9998877292049483,
        syx: 0.2822614829071205,
      },
      2e-5,
    );
  });
});

describe('AUDIT nlreg 2 — profile-likelihood CIs (non-4PL model) and the DAG replicate path', () => {
  it('one-phase decay: profile CI for Plateau and K equals SciPy brentq on the F(1, df) contour', () => {
    const x = [0, 1, 2, 3, 5, 8];
    const y = [98.0, 70.5, 55.1, 40.2, 31.5, 22.0];
    const fit = fitNonlinear(x, y, 'one_phase_decay');
    expect(fit.df).toBe(3);
    const pr = computeProfileLikelihoodCIs(x, y, 'one_phase_decay', fit);
    // ref_profile.py: SS_target = SS_min·(1 + F(0.95;1,3)/3); least_squares re-fits of the nuisance params
    expectRel(pr.ssTarget, 46.106060494857125, 1e-8);
    expectRel(pr.parameters.Plateau!.lower!, 11.715084911402293, 1e-7);
    expectRel(pr.parameters.Plateau!.upper!, 26.649614046320398, 1e-7);
    expectRel(pr.parameters.K!.lower!, 0.3154339060518339, 1e-7);
    expectRel(pr.parameters.K!.upper!, 0.5401126829220494, 1e-7);
  });

  it('DAG: replicate XY table → n = 21, df = 17, profile CI of LogEC50 and back-transformed EC50 CI', () => {
    const xv = [-9, -8, -7.5, -7, -6.5, -6, -5];
    const subs = [0, 1, 2].map((k) => xv.map((_, r) => YA[3 * r + k]!));
    const table: XYTable = {
      id: 't',
      name: 'reps',
      kind: 'xy',
      xFormat: 'numbers',
      xValues: xv,
      subcolumnFormat: 'replicates',
      subcolumnCount: 3,
      series: [{ id: 's', name: 's', subcolumns: subs }],
      exclusions: [],
    };
    const ws = createEmptyWorkspace({ id: 'w', name: 'w' });
    ws.tables = [table];
    ws.analyses = [
      { id: 'a', name: 'a', sourceId: 't', enabled: true, spec: { kind: 'nonlinear_regression', equationId: 'log_agonist_4pl' } },
    ];
    const out = evaluateWorkspace(ws);
    const res = out.snapshot.results.a as NonlinearRegressionResult;
    const f = res.fits[0]!;
    expect(res.ciMethod).toBe('profile_likelihood');
    expect(f.nPoints).toBe(21);
    expect(f.df).toBe(17);
    const logEc = f.parameters.find((p) => p.name === 'LogEC50')!;
    // ref_profileA.py: brentq on least_squares profile, F(0.95; 1, 17)
    expectRel(logEc.ciLower!, -6.845348354899374, 1e-8);
    expectRel(logEc.ciUpper!, -6.75622701260878, 1e-8);
    expectRel(f.derivedMetrics!.EC50!.ciLower!, 1.427748278210025e-7, 1e-7);
    expectRel(f.derivedMetrics!.EC50!.ciUpper!, 1.7529639602726466e-7, 1e-7);
  });
});

describe('AUDIT nlreg 3 — confidence / prediction bands and interpolation', () => {
  const fit = fitNonlinear(XA, YA, 'log_agonist_4pl');

  it('Y from X: ŷ ± t·sqrt(gᵀΣg) and prediction ŷ ± t·sqrt(gᵀΣg + s²) match NumPy', () => {
    // ref_bands.py (g by central differences, Σ = s²(JᵀJ)⁻¹, t = t(0.975, 17))
    const ref = [
      [-8.5, 2.656986851423529, 0.9673307589506618, 0.6160973472720985, 4.697876355574959, -2.612420190140395, 7.926393892987453],
      [-7.2, 25.781282576338995, 1.0629443182873706, 23.53866609524689, 28.0238990574311, 20.430511670871827, 31.132053481806164],
      [-6.0, 90.81005634887296, 0.8833646358968593, 88.9463198791507, 92.67379281859522, 85.60669837251763, 96.0134143252283],
    ];
    const pts = interpolateYFromX(ref.map((r) => r[0]!), 'log_agonist_4pl', fit, [-9, -5]);
    pts.forEach((pt, i) => {
      const r = ref[i]!;
      expectRel(pt.interpolated, r[1]!, 1e-7);
      expectRel(pt.se, r[2]!, 1e-6);
      expectRel(pt.ciLower, r[3]!, 1e-7);
      expectRel(pt.ciUpper, r[4]!, 1e-7);
      expectRel(pt.predLower!, r[5]!, 1e-7);
      expectRel(pt.predUpper!, r[6]!, 1e-7);
    });
  });

  it('X from Y: root and delta-method SE = SE(ŷ)/|dŷ/dx| match NumPy (≈ Prism inverse-band CI to 1e-4)', () => {
    const [pt] = interpolateXFromY([50], 'log_agonist_4pl', fit, [-9, -5]);
    expectRel(pt!.interpolated, -6.814172824885745, 1e-9);
    expectRel(pt!.se, 0.014761334473630134, 1e-6);
    expectRel(pt!.ciLower, -6.8453165183078175, 1e-8);
    expectRel(pt!.ciUpper, -6.783029131463672, 1e-8);
    // Inverse-band (where the 95% confidence band crosses Y = 50): [-6.8453960446704505, -6.782993190444343]
    expect(Math.abs(pt!.ciLower - -6.8453960446704505)).toBeLessThan(1e-4);
    expect(Math.abs(pt!.ciUpper - -6.782993190444343)).toBeLessThan(1e-4);
  });
});

describe('AUDIT nlreg 4 — global (shared-parameter) fit vs stacked SciPy least squares', () => {
  it('shared Bottom/Top/HillSlope, separate LogEC50: params, SE, df = 18 − 5', () => {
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
    expect(g.totalN).toBe(18);
    expect(g.nFreeParams).toBe(5);
    expect(g.df).toBe(13);
    const byName = new Map(g.globalParameterList.map((p) => [p.name, p]));
    // ref_global.py order [Bottom, Top, HillSlope, LogEC50_a, LogEC50_b]
    const ref: Array<[string, number, number]> = [
      ['Bottom', 0.66064417806004, 0.2358194099072421],
      ['Top', 100.41923729047224, 0.3200516396015035],
      ['HillSlope', 0.993192096597993, 0.012008015783333093],
      ['a:LogEC50', -6.989494749716727, 0.006689026338139242],
      ['b:LogEC50', -6.46046906085004, 0.006650607442718198],
    ];
    for (const [name, est, se] of ref) {
      expectRel(byName.get(name)!.estimate, est, 1e-7, 1e-8);
      expectRel(byName.get(name)!.se, se, 1e-6);
    }
    expectRel(g.ssWeighted, 2.55515366518724, 1e-9);
    expectRel(g.syx, 0.4433399169232114, 1e-9);
    expectRel(g.rSquared, 0.9999053652963347, 1e-12);
    // AICc with K = 5 + 1: −15.50430543977087
    expectRel(g.aicc, -15.50430543977087, 1e-9);
  });
});

describe('AUDIT nlreg 5 — Wald–Wolfowitz runs test', () => {
  it('exact P(R ≤ r) matches the closed-form combinatorial CDF', () => {
    // ref_compare.py runs_cdf(10, 11, 14) = 0.9150988330554894 ; runs_cdf(6, 7, 6) = 0.29603729603729606
    const fit = fitNonlinear(XA, YA, 'log_agonist_4pl');
    expect(fit.runsTest.nRuns).toBe(14);
    expectRel(fit.runsTest.pValue, 0.9150988330554894, 1e-10);
    const signs = [1, 1, -1, -1, -1, 1, 1, 1, -1, -1, 1, -1, -1];
    const r = runsTest(signs.map((_, i) => i), signs);
    expect(r.nRuns).toBe(6);
    expectRel(r.pValue, 0.29603729603729606, 1e-10);
  });

  it('runs-test P depends on the arbitrary order in which replicate Y values are entered', () => {
    // Same 21 (X, Y) pairs, same best fit — only the order of the three replicates within each X differs.
    // Ties in X are left in input order before counting sign changes, so the number of runs (and P) changes.
    const reordered = [
      1.2, 2.1, 3.4, 6.8, 5, 4.1, 12.5, 10.9, 15.1, 38, 41.2, 35.5, 70.3, 66.1, 73.9, 91, 93.5, 88.7, 99.1, 97.2,
      101.8,
    ];
    const a = fitNonlinear(XA, YA, 'log_agonist_4pl');
    const b = fitNonlinear(XA, reordered, 'log_agonist_4pl');
    expect(b.parameters.LogEC50).toBeCloseTo(a.parameters.LogEC50!, 8);
    expect(b.ssWeighted).toBeCloseTo(a.ssWeighted, 8);
    // Currently: a → 14 runs, P = 0.915 ; b → 8 runs, P = 0.092.  The P value of a data set must not depend on
    // replicate column order (e.g. use the mean residual per distinct X, or average over orderings).
    expect(b.runsTest.pValue).toBeCloseTo(a.runsTest.pValue, 6);
  });
});
