/**
 * Numbers audit: descriptive statistics and the classical hypothesis tests, checked against
 * SciPy 1.18.1 / NumPy 2.5.3 (Python 3.12) or exact numerical integration / hand calculation.
 * Every reference value below is a literal printed by the Python snippet in its comment.
 *
 * All of these PASS: they document what was verified, so a regression is caught.
 */

import { describe, expect, it } from 'vitest';
import {
  bonferroniPostHoc,
  brownForsytheOneWayAnova,
  computeDescriptive,
  dagostinoPearson,
  dunnTest,
  dunnettTest,
  fisherExact2x2,
  fisherLsdPostHoc,
  friedmanTest,
  holmSidakPostHoc,
  kruskalWallis,
  mannWhitneyU,
  oneSampleTTest,
  oneWayAnova,
  pairedTTest,
  pearsonChiSquare,
  pearsonCorrelation,
  rmOneWayAnova,
  runContingencyAnalysisExtended,
  runPrismDescriptiveAnalysis,
  shapiroWilk,
  sidakPostHoc,
  spearmanCorrelation,
  studentTTest,
  tukeyHsd,
  welchOneWayAnova,
  welchTTest,
  wilcoxonSignedRank,
  evaluateAnalysisNode,
} from '../src/index.js';

const A = [4.2, 5.1, 3.9, 6.3, 5.5, 4.8, 7.1];
const B = [6.0, 7.2, 5.8, 8.1, 6.9, 7.7, 9.4, 6.4];
const C = [5.0, 5.9, 6.6, 4.4, 6.1, 5.2];
const G = [
  { id: 'A', name: 'A', values: A },
  { id: 'B', name: 'B', values: B },
  { id: 'C', name: 'C', values: C },
];

describe('audit 1: descriptive statistics', () => {
  it('mean, SD (n-1), SEM, t-based 95% CI, geometric mean/SD factor, CV, G1/G2 match SciPy', () => {
    // a=np.array(A); a.mean(), a.std(ddof=1), stats.sem(a), stats.t.interval(0.95,6,a.mean(),stats.sem(a))
    // stats.gmean(a), stats.gstd(a), stats.skew(a,bias=False), stats.kurtosis(a,bias=False)
    const d = computeDescriptive(A);
    expect(d.mean).toBeCloseTo(5.271428571428571, 13);
    expect(d.sd).toBeCloseTo(1.1353623294119013, 13);
    expect(d.sem).toBeCloseTo(0.4291266245106979, 13);
    expect(d.ciLower).toBeCloseTo(4.221393548271504, 12);
    expect(d.ciUpper).toBeCloseTo(6.321463594585639, 12);
    expect(d.geometricMean!).toBeCloseTo(5.169410082085429, 12);
    expect(d.geometricSdFactor!).toBeCloseTo(1.2372208669770655, 12);
    expect(d.cvPercent!).toBeCloseTo((1.1353623294119013 / 5.271428571428571) * 100, 10);
    expect(d.skewness!).toBeCloseTo(0.5253421073283246, 12);
    expect(d.kurtosis!).toBeCloseTo(-0.5672804939075595, 12);
  });

  it('quartile definitions: computeDescriptive is type 7 (np.percentile default); the Descriptive Statistics analysis is Prism type 6 (method="weibull")', () => {
    // np.percentile(A,[25,50,75]) -> [4.5 5.1 5.9]
    // np.percentile(A,[10,25,50,75,90],method='weibull') -> [3.9 4.2 5.1 6.3 7.1]
    const d7 = computeDescriptive(A);
    expect([d7.q1, d7.median, d7.q3]).toEqual([4.5, 5.1, 5.9].map((v) => expect.closeTo(v, 12)));
    const d6 = runPrismDescriptiveAnalysis([{ id: 'a', name: 'a', values: A }]).groups[0]!;
    expect(d6.q1).toBeCloseTo(4.2, 12);
    expect(d6.q3).toBeCloseTo(6.3, 12);
    expect(d6.p10).toBeCloseTo(3.9, 12);
    expect(d6.p90).toBeCloseTo(7.1, 12);
    // exp(stats.t.interval(0.95,6,log(A).mean(),stats.sem(log(A)))) -> [4.24562422 6.29419826]
    expect(d6.geometricCiLower!).toBeCloseTo(4.24562422, 7);
    expect(d6.geometricCiUpper!).toBeCloseTo(6.29419826, 7);
    // stats.hmean(A) -> 5.071322095246673
    expect(d6.harmonicMean!).toBeCloseTo(5.071322095246673, 12);
    // Zar binomial median CI, n=7: [x(1), x(7)], level 1 - 2/128 = 0.984375
    expect(d6.medianCiLower).toBe(3.9);
    expect(d6.medianCiUpper).toBe(7.1);
    expect(d6.medianCiLevel!).toBeCloseTo(0.984375, 12);
  });
});

describe('audit 2: t tests (two-sided and one-sided, with CIs)', () => {
  it('unpaired Student t, Welch t, paired t, one-sample t match scipy.stats', () => {
    // r=stats.ttest_ind(A,B); r, r.confidence_interval()
    const s = studentTTest(A, B);
    expect(s.statistic).toBeCloseTo(-3.167183021418416, 12);
    expect(s.df).toBe(13);
    expect(s.pValue).toBeCloseTo(0.007422001366425626, 14);
    expect(s.ciLower).toBeCloseTo(-3.2230437853428313, 11);
    expect(s.ciUpper).toBeCloseTo(-0.6090990718000262, 11);
    // F test for unequal variances: F=varA/varB=0.899746561967676, 2*min(cdf,sf) = 0.9136268556031243
    expect(s.fTestVariance!.pValue).toBeCloseTo(0.9136268556031243, 12);
    // stats.ttest_ind(A,B,equal_var=False)
    const w = welchTTest(A, B);
    expect(w.statistic).toBeCloseTo(-3.179202275440181, 12);
    expect(w.df!).toBeCloseTo(12.892912480845759, 10);
    expect(w.pValue).toBeCloseTo(0.007318795402745531, 14);
    expect(w.ciLower).toBeCloseTo(-3.2192028498722607, 11);
    // stats.ttest_rel(B[:7],A)
    const p = pairedTTest(A, B.slice(0, 7));
    expect(p.statistic).toBeCloseTo(11.296913435295366, 11);
    expect(p.pValue).toBeCloseTo(2.8783192832565317e-5, 15);
    expect(p.ciLower).toBeCloseTo(1.5891827851250566, 11);
    expect(p.ciUpper).toBeCloseTo(2.467960072017801, 11);
    // stats.ttest_1samp(A,5) / alternative='greater'
    const o = oneSampleTTest(A, 5);
    expect(o.pValue).toBeCloseTo(0.5503793711217563, 13);
    const og = oneSampleTTest(A, 5, { tail: 'greater' });
    expect(og.pValue).toBeCloseTo(0.27518968556087814, 13);
    expect(og.ciLower).toBeCloseTo(4.437558176835288, 11);
    // stats.ttest_ind(A,B,alternative='less') ; welch alternative='greater'
    expect(studentTTest(A, B, { tail: 'less' }).pValue).toBeCloseTo(0.003711000683212813, 14);
    expect(studentTTest(A, B, { tail: 'less' }).ciUpper!).toBeCloseTo(-0.8446982685720532, 11);
    expect(welchTTest(A, B, { tail: 'greater' }).pValue).toBeCloseTo(0.9963406022986272, 13);
  });
});

describe('audit 3: one-way ANOVA family and multiple comparisons', () => {
  it('ordinary, Welch and Brown-Forsythe ANOVA and effect sizes', () => {
    // stats.f_oneway(*G) -> F 6.923035785530162, p 0.005887755199912933
    const r = oneWayAnova(G);
    expect(r.omnibus.statistic).toBeCloseTo(6.923035785530162, 11);
    expect(r.omnibus.pValue).toBeCloseTo(0.005887755199912933, 14);
    // Welch (1951) and Brown-Forsythe (1974) by formula (see audit/core/r3.py)
    const w = welchOneWayAnova(G).omnibus;
    expect(w.statistic).toBeCloseTo(5.978869020169157, 11);
    expect(w.df2!).toBeCloseTo(11.939250907382872, 10);
    expect(w.pValue).toBeCloseTo(0.01588390340106397, 13);
    const bf = brownForsytheOneWayAnova(G).omnibus;
    expect(bf.statistic).toBeCloseTo(7.309214308302722, 11);
    expect(bf.df2!).toBeCloseTo(17.555463663582387, 10);
    expect(bf.pValue).toBeCloseTo(0.004905182028997059, 13);
    expect(r.effectSize!.etaSquared!).toBeCloseTo(0.43478114844289756, 12);
    expect(r.effectSize!.omegaSquared!).toBeCloseTo(0.3606541362315465, 12);
  });

  it('Tukey, Bonferroni, Šídák, Holm-Šídák, Fisher LSD on pooled MSE (df 18)', () => {
    // r=stats.tukey_hsd(*G): p01 0.008080283340887284, p02 0.9013176227876063, p12 0.028298031919280264
    const tk = tukeyHsd(G).comparisons;
    expect(tk[0]!.adjustedPValue).toBeCloseTo(0.008080283340887284, 10);
    expect(tk[1]!.adjustedPValue).toBeCloseTo(0.9013176227876063, 10);
    expect(tk[2]!.adjustedPValue).toBeCloseTo(0.028298031919280264, 10);
    expect(tk[0]!.ciLower!).toBeCloseTo(-3.344008926592749, 9);
    expect(tk[2]!.ciUpper!).toBeCloseTo(3.1442171461584327, 9);
    // pooled-t raw P (mse = SSW/18): 0.003022167948045687, 0.6684061681309267, 0.01102134243229796
    const lsd = fisherLsdPostHoc(G).comparisons;
    expect(lsd.map((c) => c.adjustedPValue)).toEqual(
      [0.003022167948045687, 0.6684061681309267, 0.01102134243229796].map((v) => expect.closeTo(v, 13)),
    );
    // bonf = min(1, 3p); sidak = 1-(1-p)^3; holm-sidak step-down (see r2.py)
    expect(bonferroniPostHoc(G).comparisons.map((c) => c.adjustedPValue)).toEqual(
      [0.0090665, 1, 0.03306403].map((v) => expect.closeTo(v, 6)),
    );
    expect(sidakPostHoc(G).comparisons.map((c) => c.adjustedPValue)).toEqual(
      [0.00903913, 0.96353978, 0.03270096].map((v) => expect.closeTo(v, 7)),
    );
    expect(holmSidakPostHoc(G).comparisons.map((c) => c.adjustedPValue)).toEqual(
      [0.00903913, 0.66840617, 0.02192121].map((v) => expect.closeTo(v, 7)),
    );
    // Bonferroni CI uses t(1 - 0.05/6, 18): lower -3.392675209899797; Šídák t(1-(1-0.95^(1/3))/2): -3.388167557897612
    expect(bonferroniPostHoc(G).comparisons[0]!.ciLower!).toBeCloseTo(-3.392675209899797, 10);
    expect(sidakPostHoc(G).comparisons[0]!.ciLower!).toBeCloseTo(-3.388167557897612, 10);
  });

  it('Dunnett (unequal n) matches exact numerical integration of the multivariate t', () => {
    // audit/core/dunnett.py: 1 - ∫∫ f_s(s) φ(w) Π_i [Φ((c s + λ_i w)/√(1-λ_i²)) - Φ((-c s + λ_i w)/√(1-λ_i²))]
    // with λ_i = √(n_i/(n_i+n0)), scipy.integrate.quad (epsrel 1e-12) -> 0.005720412149575971, 0.8729061934530145
    // (scipy.stats.dunnett is quasi-Monte-Carlo: 0.00569972, 0.87289913 — not precise enough to be the reference)
    const d = dunnettTest(G, 'A').comparisons;
    expect(d[0]!.adjustedPValue).toBeCloseTo(0.005720412149575971, 9);
    expect(d[1]!.adjustedPValue).toBeCloseTo(0.8729061934530145, 9);
  });

  it('Kruskal-Wallis, Dunn (tie-corrected, Bonferroni), Friedman', () => {
    // stats.kruskal(*G) -> H 8.551638837353124, p 0.013900653595714081
    const kw = kruskalWallis(G).omnibus;
    expect(kw.statistic).toBeCloseTo(8.551638837353124, 11);
    expect(kw.pValue).toBeCloseTo(0.013900653595714081, 13);
    // Dunn z by formula (r2.py): z -2.713624891077309 p 0.006655147683461644 adj 0.01996544305038493
    const dn = dunnTest(G).comparisons;
    expect(dn[0]!.statistic).toBeCloseTo(-2.713624891077309, 12);
    expect(dn[0]!.adjustedPValue).toBeCloseTo(0.01996544305038493, 13);
    expect(dn[2]!.adjustedPValue).toBeCloseTo(0.0859203829936532, 13);
    // stats.friedmanchisquare(*M.T) -> 8.0, 0.018315638888734182
    const fr = friedmanTest([[1, 2, 3], [2, 3, 1], [1, 3, 2], [1, 2, 3], [2, 3, 4], [1, 4, 3], [2, 5, 3]]).omnibus;
    expect(fr.statistic).toBeCloseTo(8, 12);
    expect(fr.pValue).toBeCloseTo(0.018315638888734182, 13);
  });

  it('RM one-way ANOVA with Geisser-Greenhouse and Huynh-Feldt epsilon', () => {
    // r3.py: F 24.21568627450978 p 0.000146814706115124 GG eps 0.5829224562976242 p_GG 0.0024783419069350407 HF 0.6513911620294596
    const rm = rmOneWayAnova([[10, 12, 15], [8, 9, 13], [11, 14, 14], [9, 10, 16], [12, 12, 18], [7, 11, 12]]) as any;
    expect(rm.table[0].f).toBeCloseTo(24.21568627450978, 10);
    expect(rm.table[0].pValue).toBeCloseTo(0.000146814706115124, 14);
    expect(rm.sphericity.epsilonGG).toBeCloseTo(0.5829224562976242, 12);
    expect(rm.sphericity.epsilonHF).toBeCloseTo(0.6513911620294596, 12);
    expect(rm.omnibus.pValue).toBeCloseTo(0.0024783419069350407, 13);
  });
});

describe('audit 4: rank tests on two samples', () => {
  it('Mann-Whitney: exact P without ties, normal approximation with tie correction + continuity', () => {
    // stats.mannwhitneyu(A,B,method='exact') -> U 6, p 0.009324009324009324 ; 'asymptotic' -> 0.012841262337219548
    const ex = mannWhitneyU(A, B);
    expect(ex.statistic).toBe(6);
    expect(ex.exact).toBe(true);
    expect(ex.pValue).toBeCloseTo(0.009324009324009324, 15);
    expect(mannWhitneyU(A, B, { exact: false }).pValue).toBeCloseTo(0.012841262337219548, 13);
    // ties: stats.mannwhitneyu([1,2,2,3,4,5,5,5],[3,4,5,6,6,7,8],method='asymptotic') -> 9.5, 0.03489001932168141
    // (exact permutation P with ties, method='exact': 0.04009324009324009 — Panelwise reports the approximation and says so)
    const t = mannWhitneyU([1, 2, 2, 3, 4, 5, 5, 5], [3, 4, 5, 6, 6, 7, 8]);
    expect(t.statistic).toBe(9.5);
    expect(t.exact).toBe(false);
    expect(t.pValue).toBeCloseTo(0.03489001932168141, 13);
  });

  it('Wilcoxon matched pairs exact P', () => {
    // stats.wilcoxon(wb-wa) -> W 5, p 0.0390625 (exact, n=9, no ties/zeros)
    const wa = [1.83, 0.5, 1.62, 2.48, 1.68, 1.88, 1.55, 3.06, 1.3];
    const wb = [0.878, 0.647, 0.598, 2.05, 1.06, 1.29, 1.06, 3.14, 1.29];
    const w = wilcoxonSignedRank(wa, wb);
    expect(w.statistic).toBe(5);
    expect(w.exact).toBe(true);
    expect(w.pValue).toBeCloseTo(0.0390625, 15);
  });
});

describe('audit 5: correlation, contingency, normality, linear regression', () => {
  const x = [1.2, 2.3, 3.1, 4.8, 5.0, 6.7, 7.2, 8.9, 9.1, 10.4];
  const y = [2.0, 2.9, 3.5, 5.2, 4.4, 7.9, 6.8, 9.6, 8.1, 11.9];

  it('Pearson r with Fisher-z CI and Spearman rho with tie handling', () => {
    // r=stats.pearsonr(x,y); r, r.pvalue, r.confidence_interval()
    const p = pearsonCorrelation(x, y);
    expect(p.r).toBeCloseTo(0.9680608077848198, 13);
    expect(p.pValue).toBeCloseTo(4.380567835638968e-6, 16);
    expect(p.ciLower).toBeCloseTo(0.8667063944073721, 12);
    expect(p.ciUpper).toBeCloseTo(0.9926503167547965, 12);
    // stats.spearmanr(x,y) ; stats.spearmanr([1,2,2,3,4,5,5,6],[2,1,3,3,5,4,6,6])
    expect(spearmanCorrelation(x, y).r).toBeCloseTo(0.9636363636363635, 13);
    expect(spearmanCorrelation(x, y).pValue).toBeCloseTo(7.3209748095299185e-6, 16);
    const st = spearmanCorrelation([1, 2, 2, 3, 4, 5, 5, 6], [2, 1, 3, 3, 5, 4, 6, 6]);
    expect(st.r).toBeCloseTo(0.8902439024390245, 13);
    expect(st.pValue).toBeCloseTo(0.0030392955684888086, 14);
  });

  it('chi-square (with/without Yates, 2x3), Fisher exact, Koopman RR CI, Newcombe CI, Wilson CI', () => {
    // stats.chi2_contingency([[12,5],[7,14]],correction=False/True); [[12,5,9],[7,14,3]]
    expect(pearsonChiSquare([[12, 5], [7, 14]]).pValue).toBeCloseTo(0.022384010692177766, 14);
    expect(pearsonChiSquare([[12, 5], [7, 14]], { yatesCorrection: true }).pValue).toBeCloseTo(0.05028491606049412, 14);
    expect(pearsonChiSquare([[12, 5, 9], [7, 14, 3]]).chi2).toBeCloseTo(8.512567476383268, 12);
    // stats.fisher_exact([[12,5],[7,14]]) -> OR 4.8, p 0.04885311168621127 ; 'greater' 0.024426555843105636
    const f = fisherExact2x2(12, 5, 7, 14);
    expect(f.pValue).toBeCloseTo(0.04885311168621127, 13);
    expect(f.pGreater).toBeCloseTo(0.024426555843105636, 13);
    // r7.py: Koopman score CI by brentq on the restricted-MLE Pearson chi2 = z^2 -> [1.1111284830644124, 4.314140021517167]
    // Newcombe method 11 (with cc) -> [0.017650014304866513, 0.6263127723834884]
    // stats.binomtest(12,19).proportion_ci(method='wilson') -> [0.41039533164803066, 0.8085048725486492]
    const r = runContingencyAnalysisExtended([[12, 5], [7, 14]], {
      method: 'fisher_exact',
      rrCiMethod: 'koopman',
      diffCiMethod: 'newcombe_wilson_cc',
    } as any);
    const es = r.effectSizes!;
    expect(es.relativeRisk!.ciLower).toBeCloseTo(1.1111284830644124, 7);
    expect(es.relativeRisk!.ciUpper).toBeCloseTo(4.314140021517167, 7);
    expect(es.attributableRisk!.ciLower).toBeCloseTo(0.017650014304866513, 12);
    expect(es.attributableRisk!.ciUpper).toBeCloseTo(0.6263127723834884, 12);
    expect(es.sensitivity!.ciLower).toBeCloseTo(0.41039533164803066, 12);
    expect(es.sensitivity!.ciUpper).toBeCloseTo(0.8085048725486492, 12);
  });

  it("Shapiro-Wilk and D'Agostino-Pearson K2", () => {
    const nv = [2.1, 3.4, 1.9, 5.6, 4.4, 3.3, 2.8, 7.9, 3.1, 4.0, 2.2, 3.6, 9.8, 4.1, 3.0];
    // stats.shapiro(nv) -> W 0.8119878050108359, p 0.005260883655153064
    const sw = shapiroWilk(nv);
    expect(sw.w).toBeCloseTo(0.8119878050108359, 12);
    expect(sw.pValue).toBeCloseTo(0.005260883655153064, 12);
    // stats.normaltest(nv) -> K2 11.062211470484627 p 0.003961606178800378
    const dp = dagostinoPearson(nv);
    expect(dp.k2).toBeCloseTo(11.062211470484627, 11);
    expect(dp.pValue).toBeCloseTo(0.003961606178800378, 13);
  });

  it('linear regression (XY table, equation "linear") matches scipy.stats.linregress', () => {
    // r=stats.linregress(x,y); slope 0.9914438256016423 se 0.09078240868269499; t=stats.t.ppf(0.975,8)
    // CI slope [0.7820992157755531, 1.2007884354277316]; intercept 0.41022474371835926 se 0.5961923454109871
    // R^2 0.9371417275689975 ; Sy.x 0.8454031078867361
    const t: any = {
      id: 't', name: 'T', kind: 'xy', xFormat: 'numbers', subcolumnFormat: 'replicates', subcolumnCount: 1,
      exclusions: [], xValues: x, series: [{ id: 's', name: 'S', subcolumns: [y] }],
    };
    const r: any = evaluateAnalysisNode(
      { id: 'a', name: 'a', sourceId: 't', enabled: true, spec: { kind: 'nonlinear_regression', equationId: 'linear' } } as any,
      t,
    );
    const f = r.fits[0];
    const slope = f.parameters.find((p: any) => p.name === 'Slope');
    const icpt = f.parameters.find((p: any) => p.name === 'YIntercept');
    expect(slope.value).toBeCloseTo(0.9914438256016423, 11);
    expect(slope.se).toBeCloseTo(0.09078240868269499, 11);
    expect(slope.ciLower).toBeCloseTo(0.7820992157755531, 8);
    expect(slope.ciUpper).toBeCloseTo(1.2007884354277316, 8);
    expect(icpt.value).toBeCloseTo(0.41022474371835926, 10);
    expect(icpt.se).toBeCloseTo(0.5961923454109871, 10);
    expect(f.rSquared).toBeCloseTo(0.9371417275689975, 12);
    expect(f.syx).toBeCloseTo(0.8454031078867361, 11);
    expect(f.df).toBe(8);
  });
});
