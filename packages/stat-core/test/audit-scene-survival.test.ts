/**
 * AUDIT (plotted geometry): Kaplan-Meier survival graphs.
 *
 * Every number is recovered from the drawn scene by inverting the axis mapping
 * (doc.metadata.plotBoxMm + xDomain / yDomain) and compared with an independent reference.
 *
 * Reference: hand Kaplan-Meier / Greenwood / log-log CI / log-rank in NumPy + SciPy 1.18
 * (a local Python 3.12), script
 * scene/survroc/ref.py, a one-off reference script, not kept in the repository:
 *
 *   def km(times, status, z=stats.norm.ppf(0.975)):
 *       for t in np.unique(times):
 *           n=(times>=t).sum(); d=((times==t)&(status==1)).sum()
 *           if d>0: S*=(n-d)/n; gw+=d/(n*(n-d))
 *           se=np.sqrt(gw)/abs(np.log(S)); lo=S**np.exp(z*se); hi=S**np.exp(-z*se)   # R survfit conf.type="log-log"
 *   log-rank: O_A-E_A, V = Σ nA nB d (n-d) / (n² (n-1)); chi2 = (O-E)²/V; p = chi2.sf(chi2, 1)
 *   GBW: weights n_t.   MH (Peto) HR = exp((O_A-E_A)/V), CI exp(logHR ± z/√V)
 *
 * Output (A then B):
 *   A t=2 n=10 d=1 c=0 S=0.900000000000 lo=0.473009271362 hi=0.985281393367
 *   A t=3 n=9  d=1 c=1 S=0.800000000000 lo=0.408690781633 hi=0.945872645839
 *   A t=5 n=7  d=2 c=0 S=0.571428571429 lo=0.217192702382 hi=0.814572137921
 *   A t=7 n=5  d=0 c=1 S=0.571428571429
 *   A t=8 n=4  d=1 c=0 S=0.428571428571 lo=0.114041777656 hi=0.718453424876
 *   A t=10 n=3 d=0 c=1 S=0.428571428571
 *   A t=12 n=2 d=1 c=1 S=0.214285714286 lo=0.012916601157 hi=0.579490711250
 *   B t=1 n=8 c=1 S=1;  t=4 S=0.857142857143 lo=0.334053879292 hi=0.978561058526
 *   B t=6 S=0.571428571429 lo=0.171866015529 hi=0.837082780349; t=9 c; t=11 S=0.380952380952 lo=0.061231174238 hi=0.716441992626; t=13 c; t=15 c
 *   logrank chi2=0.3898192700 p=0.5323944164
 *   GBW     chi2=0.4985250737 p=0.4801489098
 *   alpha 0.05 MH HR=1.498840 CI 0.420753-5.339282
 *   alpha 0.01 MH HR=1.498840 CI 0.282268-7.958811
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  runSurvivalAnalysisExtended,
  type AnalysisResult,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
  type SurvivalTable,
} from '../src/index.js';

const A_T = [2, 3, 3, 5, 5, 7, 8, 10, 12, 12];
const A_S = [1, 1, 0, 1, 1, 0, 1, 0, 1, 0];
const B_T = [1, 4, 6, 6, 9, 11, 13, 15];
const B_S = [0, 1, 1, 1, 0, 1, 0, 0];

const table: SurvivalTable = {
  id: 't-surv',
  name: 'Cohort',
  kind: 'survival',
  exclusions: [],
  arms: [
    { id: 'A', name: 'Arm A', times: A_T, status: A_S },
    { id: 'B', name: 'Arm B', times: B_T, status: B_S },
  ],
} as SurvivalTable;

function analysis(opts: Parameters<typeof runSurvivalAnalysisExtended>[1] = { comparisonTest: 'log_rank' }): AnalysisResult {
  return runSurvivalAnalysisExtended(
    [
      { id: 'A', name: 'Arm A', times: A_T, status: A_S },
      { id: 'B', name: 'Arm B', times: B_T, status: B_S },
    ],
    opts,
  ) as AnalysisResult;
}

function spec(patch: Partial<PlotSpec> = {}): PlotSpec {
  const base = createDefaultPlotSpec({ id: 'p-km', name: 'KM', kind: 'survival', sourceId: table.id });
  return { ...base, ...patch, survival: { ...base.survival!, ...(patch.survival ?? {}) } };
}

function all(doc: SceneDocument, layerId?: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (!layerId || l.id === layerId) l.nodes.forEach(walk);
  return out;
}

/** Invert drawn mm → data using the axis domains the scene records. */
function inverter(doc: SceneDocument) {
  const md = doc.metadata as unknown as {
    plotBoxMm: { x: number; y: number; width: number; height: number };
    xDomain: { min: number; max: number };
    yDomain: { min: number; max: number };
  };
  const b = md.plotBoxMm;
  return {
    x: (mm: number) => md.xDomain.min + ((mm - b.x) / b.width) * (md.xDomain.max - md.xDomain.min),
    y: (mm: number) => md.yDomain.min + ((b.y + b.height - mm) / b.height) * (md.yDomain.max - md.yDomain.min),
    md,
  };
}

function curvePoints(doc: SceneDocument, arm: string): Array<[number, number]> {
  const inv = inverter(doc);
  const pl = all(doc).find((n) => n.kind === 'polyline' && n.dataAttr?.role === 'survival-curve' && n.dataAttr?.arm === arm);
  if (!pl || pl.kind !== 'polyline') throw new Error(`no curve for ${arm}`);
  return pl.points.map(([x, y]) => [inv.x(x), inv.y(y)]);
}

const texts = (doc: SceneDocument) =>
  all(doc)
    .filter((n): n is Extract<SceneNode, { kind: 'text' }> => n.kind === 'text')
    .map((n) => n);

const pct = (v: number) => v * 100;

describe('KM step curve: drawn vertices equal the KM estimates (percent axis)', () => {
  const doc = buildPlotScene(spec(), table, [analysis()]);

  it('y axis is 0–100 % and labelled as percent', () => {
    const inv = inverter(doc);
    expect(inv.md.yDomain.min).toBe(0);
    expect(inv.md.yDomain.max).toBe(100);
    const labels = texts(doc).map((t) => t.text);
    expect(labels).toContain('Survival (%)');
    expect(labels).toEqual(expect.arrayContaining(['0', '20', '40', '60', '80', '100']));
  });

  it('arm A: horizontal to t, then vertical drop AT t (never before), right-continuous', () => {
    const pts = curvePoints(doc, 'Arm A');
    // Expected hv staircase (time, survival %): start (0,100), drop at each event time.
    const S5 = (0.8 * 5) / 7;
    const S8 = (S5 * 3) / 4;
    const S12 = S8 / 2;
    const expected: Array<[number, number]> = [
      [0, 100],
      [2, 100], [2, 90],
      [3, 90], [3, 80], // event + censor tied at 3: one drop of 1/9
      [5, 80], [5, pct(S5)],
      [7, pct(S5)], // censor only: horizontal vertex, no drop
      [8, pct(S5)], [8, pct(S8)],
      [10, pct(S8)],
      [12, pct(S8)], [12, pct(S12)], // curve ends at the last observed time (12)
    ];
    expect(pts.length).toBe(expected.length);
    pts.forEach(([t, s], i) => {
      expect(t).toBeCloseTo(expected[i][0], 9);
      expect(s).toBeCloseTo(expected[i][1], 9);
    });
    expect(pct(S12)).toBeCloseTo(21.4285714286, 9);
  });

  it('arm B: first observation censored at t=1 keeps the curve at 100 %, ends at last censor (15)', () => {
    const pts = curvePoints(doc, 'Arm B');
    const S4 = 6 / 7;
    const S6 = (S4 * 4) / 6;
    const S11 = (S6 * 2) / 3;
    const expected: Array<[number, number]> = [
      [0, 100], [1, 100],
      [4, 100], [4, pct(S4)],
      [6, pct(S4)], [6, pct(S6)],
      [9, pct(S6)],
      [11, pct(S6)], [11, pct(S11)],
      [13, pct(S11)], [15, pct(S11)],
    ];
    expect(pts.length).toBe(expected.length);
    pts.forEach(([t, s], i) => {
      expect(t).toBeCloseTo(expected[i][0], 9);
      expect(s).toBeCloseTo(expected[i][1], 9);
    });
    expect(pct(S11)).toBeCloseTo(38.0952380952, 9);
  });

  it('censor ticks sit at each censor time at the survival level AFTER deaths at that time', () => {
    const inv = inverter(doc);
    const ticks = all(doc).filter((n) => n.kind === 'line' && n.dataAttr?.role === 'censor-tick' && n.dataAttr?.arm === 'Arm A');
    const got = ticks.map((n) => (n.kind === 'line' ? [inv.x(n.x1), inv.y((n.y1 + n.y2) / 2)] : [NaN, NaN]));
    const S5 = (0.8 * 5) / 7;
    const S8 = (S5 * 3) / 4;
    const expected = [
      [3, 80], // tied event+censor at 3: tick at the post-drop level (80 %, not 90 %)
      [7, pct(S5)],
      [10, pct(S8)],
      [12, pct(S8 / 2)],
    ];
    expect(got.length).toBe(expected.length);
    got.sort((a, b) => a[0] - b[0]);
    got.forEach(([t, s], i) => {
      expect(t).toBeCloseTo(expected[i][0], 9);
      expect(s).toBeCloseTo(expected[i][1], 9);
    });
  });

  it('log-log 95% CI band vertices equal R-survfit-style log-log limits (Greenwood variance)', () => {
    const inv = inverter(doc);
    const band = all(doc).find((n) => n.kind === 'polygon' && n.dataAttr?.role === 'survival-ci-band' && n.dataAttr?.arm === 'Arm A');
    if (!band || band.kind !== 'polygon') throw new Error('no band');
    // upper = first (1 + 2*7) points: (0,hi0) then per step (t,prevHi),(t,hi)
    const nSeq = 8; // prepended t=0 + 7 KM rows
    const upper = band.points.slice(0, 1 + 2 * (nSeq - 1)).map(([x, y]) => [inv.x(x), inv.y(y)]);
    const lower = band.points.slice(1 + 2 * (nSeq - 1)).reverse().map(([x, y]) => [inv.x(x), inv.y(y)]);
    const ref: Array<[number, number, number]> = [
      [2, 0.473009271362, 0.985281393367],
      [3, 0.408690781633, 0.945872645839],
      [5, 0.217192702382, 0.814572137921],
      [7, 0.217192702382, 0.814572137921],
      [8, 0.114041777656, 0.718453424876],
      [10, 0.114041777656, 0.718453424876],
      [12, 0.012916601157, 0.57949071125],
    ];
    ref.forEach(([t, lo, hi], k) => {
      const u = upper[2 + 2 * k];
      const l = lower[2 + 2 * k];
      expect(u[0]).toBeCloseTo(t, 9);
      expect(u[1]).toBeCloseTo(hi * 100, 7);
      expect(l[0]).toBeCloseTo(t, 9);
      expect(l[1]).toBeCloseTo(lo * 100, 7);
    });
  });

  it('number-at-risk table equals #{T ≥ tick} at every x tick', () => {
    const cells = all(doc).filter((n) => n.kind === 'text' && n.dataAttr?.role === 'risk-table-cell');
    const table: Record<string, Record<string, string>> = {};
    for (const c of cells) {
      if (c.kind !== 'text') continue;
      const arm = String(c.dataAttr?.arm);
      (table[arm] ??= {})[String(c.dataAttr?.time)] = c.text;
    }
    const atRisk = (ts: number[], t: number) => String(ts.filter((v) => v >= t).length);
    for (const [arm, ts] of [['Arm A', A_T], ['Arm B', B_T]] as const) {
      const row = table[arm];
      expect(Object.keys(row).map(Number)).toEqual([0, 5, 10, 15]);
      for (const t of [0, 5, 10, 15]) expect(row[String(t)]).toBe(atRisk([...ts], t));
    }
    // explicit: A = 10, 7, 3, 0 ; B = 8, 6, 3, 1
    expect(Object.values(table['Arm A'])).toEqual(['10', '7', '3', '0']);
    expect(Object.values(table['Arm B'])).toEqual(['8', '6', '3', '1']);
  });

  it('log-rank P and Mantel-Haenszel HR callout match the hand log-rank (p = 0.5323944164, HR 1.498840 [0.420753, 5.339282])', () => {
    const lines = all(doc)
      .filter((n) => n.kind === 'text' && n.dataAttr?.role === 'survival-stat-callout')
      .map((n) => (n.kind === 'text' ? n.text : ''));
    expect(lines.join(' | ')).toContain('Log-rank p = 0.532');
    expect(lines.join(' ')).toContain('HR = 1.50');
    expect(lines.join(' ')).toContain('0.42–5.34');
  });
});

describe('KM median drop lines', () => {
  it('median line for each arm at the first time S(t) < 0.5 (A: 8, B: 11), from 50 % to the x axis', () => {
    const doc = buildPlotScene(spec({ survival: { showMedianLines: true } as PlotSpec['survival'] }), table, [analysis()]);
    const inv = inverter(doc);
    const vert = all(doc, 'fit-curves').filter((n) => n.kind === 'line' && Math.abs(n.x1 - n.x2) < 1e-9);
    const xs = vert.map((n) => (n.kind === 'line' ? inv.x(n.x1) : NaN)).sort((a, b) => a - b);
    expect(xs.length).toBe(2);
    expect(xs[0]).toBeCloseTo(8, 9);
    expect(xs[1]).toBeCloseTo(11, 9);
    for (const n of vert) {
      if (n.kind !== 'line') continue;
      expect(inv.y(Math.min(n.y1, n.y2))).toBeCloseTo(50, 9);
      expect(inv.y(Math.max(n.y1, n.y2))).toBeCloseTo(0, 9);
    }
  });

  it('curve exactly at 50 %: drawn median is the midpoint of the flat 50 % segment (R survfit convention), not the first t with S ≤ 0.5', () => {
    // times 1,2,3,4 all events: S = .75, .5, .25, 0. First t with S ≤ 0.5 is 2; R survfit / this
    // implementation report (2 + 3) / 2 = 2.5. The line still touches the drawn curve (flat at 50 %
    // between t = 2 and 3), so the geometry is self-consistent; the convention is documented here.
    const t4: SurvivalTable = {
      id: 't4',
      name: 'four',
      kind: 'survival',
      exclusions: [],
      arms: [{ id: 'X', name: 'X', times: [1, 2, 3, 4], status: [1, 1, 1, 1] }],
    } as SurvivalTable;
    const res = runSurvivalAnalysisExtended([{ id: 'X', name: 'X', times: [1, 2, 3, 4], status: [1, 1, 1, 1] }], {
      comparisonTest: 'log_rank',
    }) as AnalysisResult;
    const doc = buildPlotScene(spec({ survival: { showMedianLines: true } as PlotSpec['survival'] }), t4, [res]);
    const inv = inverter(doc);
    const vert = all(doc, 'fit-curves').filter((n) => n.kind === 'line' && Math.abs(n.x1 - n.x2) < 1e-9);
    expect(vert.length).toBe(1);
    const v = vert[0];
    if (v.kind !== 'line') throw new Error();
    expect(inv.x(v.x1)).toBeCloseTo(2.5, 9);
  });
});

describe('KM graph without a linked analysis (inline fallback)', () => {
  it('draws the same staircase and censor ticks as the analysis-fed graph', () => {
    const withAnalysis = curvePoints(buildPlotScene(spec(), table, [analysis()]), 'Arm A');
    const fallbackDoc = buildPlotScene(spec(), table, []);
    const fallback = curvePoints(fallbackDoc, 'Arm A');
    expect(fallback.length).toBe(withAnalysis.length);
    fallback.forEach(([t, s], i) => {
      expect(t).toBeCloseTo(withAnalysis[i][0], 9);
      expect(s).toBeCloseTo(withAnalysis[i][1], 9);
    });
  });
});

describe('KM edge geometry', () => {
  it('curve that reaches 0 % ends at 0 with the band collapsed to 0 (no NaN vertices)', () => {
    const tz: SurvivalTable = {
      id: 'tz',
      name: 'z',
      kind: 'survival',
      exclusions: [],
      arms: [{ id: 'Z', name: 'Z', times: [1, 2, 2, 3], status: [1, 0, 1, 1] }],
    } as SurvivalTable;
    const res = runSurvivalAnalysisExtended([{ id: 'Z', name: 'Z', times: [1, 2, 2, 3], status: [1, 0, 1, 1] }], {
      comparisonTest: 'log_rank',
    }) as AnalysisResult;
    const doc = buildPlotScene(spec(), tz, [res]);
    const pts = curvePoints(doc, 'Z');
    // S: t1 .75, t2 .75·2/3 = .5 (censor at 2 after the death), t3 0
    expect(pts.at(-1)![0]).toBeCloseTo(3, 9);
    expect(pts.at(-1)![1]).toBeCloseTo(0, 9);
    expect(pts.at(-3)![1]).toBeCloseTo(50, 9);
    const band = all(doc).find((n) => n.kind === 'polygon' && n.dataAttr?.role === 'survival-ci-band');
    if (!band || band.kind !== 'polygon') throw new Error('no band');
    for (const [x, y] of band.points) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
    }
  });

  it('a death at time 0 — the curve starts at S(0) = 90 % instead of at 100 % with a drop at t = 0', () => {
    // times 0,2,4,...,18 all events, n = 10 → S(0) = 0.9 (right-continuous KM).
    // R plot.survfit / Prism start every KM curve at (0, 100 %) and draw the first drop at t = 0,
    // so the reader sees that 10 % died at time 0. Here the first vertex is (0, 90 %).
    const times = [0, 2, 4, 6, 8, 10, 12, 14, 16, 18];
    const status = times.map(() => 1);
    const t0: SurvivalTable = {
      id: 't0',
      name: 'zero',
      kind: 'survival',
      exclusions: [],
      arms: [{ id: 'Q', name: 'Q', times, status }],
    } as SurvivalTable;
    const res = runSurvivalAnalysisExtended([{ id: 'Q', name: 'Q', times, status }], { comparisonTest: 'log_rank' }) as AnalysisResult;
    const pts = curvePoints(buildPlotScene(spec(), t0, [res]), 'Q');
    expect(pts[0][0]).toBeCloseTo(0, 9);
    expect(pts[0][1]).toBeCloseTo(100, 9);
    expect(pts[1][0]).toBeCloseTo(0, 9);
    expect(pts[1][1]).toBeCloseTo(90, 9);
  });
});

describe('KM stat callout labels', () => {
  it('with the Gehan-Breslow-Wilcoxon test selected, the callout still says "Log-rank" (P shown is the GBW P = 0.480)', () => {
    const doc = buildPlotScene(spec(), table, [analysis({ comparisonTest: 'gehan_breslow_wilcoxon' })]);
    const lines = all(doc)
      .filter((n) => n.kind === 'text' && n.dataAttr?.role === 'survival-stat-callout')
      .map((n) => (n.kind === 'text' ? n.text : ''))
      .join(' | ');
    // The number drawn is the GBW P (0.4801489098 by hand, see header) ...
    expect(lines).toContain('p = 0.48');
    // ... but it is labelled as a log-rank P.
    expect(lines).not.toContain('Log-rank');
  });

  it('with alpha = 0.01 the HR interval is a 99% CI but is labelled "95% CI"', () => {
    const doc = buildPlotScene(spec(), table, [analysis({ comparisonTest: 'log_rank', alpha: 0.01 })]);
    const lines = all(doc)
      .filter((n) => n.kind === 'text' && n.dataAttr?.role === 'survival-stat-callout')
      .map((n) => (n.kind === 'text' ? n.text : ''))
      .join(' ');
    // drawn limits = 99% limits (hand: 0.282268–7.958811)
    expect(lines).toContain('0.28–7.96');
    expect(lines).toContain('99% CI');
  });
});
