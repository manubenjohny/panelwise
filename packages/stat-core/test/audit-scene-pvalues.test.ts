/**
 * AUDIT (plotted geometry): P-value text and significance stars on brackets.
 *
 * Reference convention (GraphPad Prism "summary" asterisks, the convention the brief asked for):
 *   ns P > 0.05 · * P ≤ 0.05 · ** P ≤ 0.01 · *** P ≤ 0.001 · **** P ≤ 0.0001
 *
 * Post-hoc references (SciPy 1.18; script
 * scene/main/p_ref.py, a one-off reference script, not kept in the repository):
 *   A=[1,2,3,4,5] B=[3,4,5,6,7] C=[6,7,8,9,10]
 *   scipy.stats.tukey_hsd(A,B,C).pvalue: A–B 0.154579968, A–C 8.34214637e-04, B–C 2.77219156e-02
 *   unadjusted (Fisher LSD, pooled MSE, df 12): A–B 0.068655014, A–C 3.093112e-04, B–C 0.011066696
 *   scipy.stats.false_discovery_control(raw, method='bh'): A–B 0.06865501, A–C 0.00092793, B–C 0.01660004
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  createEmptyWorkspace,
  evaluateWorkspace,
  formatExactPValue,
  formatPValueLabel,
  formatSignificanceStars,
  type AnalysisResult,
  type ColumnTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

describe('Star thresholds at the boundaries', () => {
  // GraphPad: '*' when P ≤ 0.05, etc.
  const cases: Array<[number, string]> = [
    [0.0499, '*'],
    [0.05000001, 'ns'],
    [0.0504, 'ns'],
    [0.00999, '**'],
    [0.000999, '***'],
    [0.0000999, '****'],
  ];
  for (const [p, stars] of cases) {
    it(`P = ${p} → ${stars} (bracket and analysis table agree)`, () => {
      expect(formatPValueLabel(p, 'stars')).toBe(stars);
      expect(formatSignificanceStars(p)).toBe(stars);
    });
  }

  const boundaries: Array<[number, string]> = [
    [0.05, '*'],
    [0.01, '**'],
    [0.001, '***'],
    [0.0001, '****'],
  ];
  for (const [p, stars] of boundaries) {
    it(`P = ${p} exactly is labelled ${stars} as in GraphPad (P ≤ threshold)`, () => {
      // Panelwise uses strict "<" everywhere (layout.ts formatPValueLabel, schema formatSignificanceStars),
      // so an exact-test P of exactly 0.05 is "ns" here and "*" in Prism.
      expect(formatPValueLabel(p, 'stars')).toBe(stars);
    });
  }
});

describe('Exact P text on brackets', () => {
  it('P = 0.0504 is shown as 0.0504 with no star (no rounding into significance)', () => {
    expect(formatPValueLabel(0.0504, 'exact_p')).toBe('p = 0.0504');
    expect(formatPValueLabel(0.0504, 'both')).toBe('ns (p = 0.0504)');
  });

  it('a P next to 0.05 is not printed as "p = 0.05"', () => {
    // 3 significant figures + Number() drop the trailing zeros: 0.04996 -> "0.05". Under the
    // P ≤ 0.05 rule "p = 0.05" is significant, so neither a starred 0.04996 nor a non-significant
    // 0.050004 may print as 0.05.
    expect(formatPValueLabel(0.050004, 'both')).toBe('ns (p = 0.050004)');
    expect(formatPValueLabel(0.05, 'both')).toBe('* (p = 0.05)');
    expect(formatPValueLabel(0.0100002, 'both')).toBe('* (p = 0.0100002)');
    expect(formatPValueLabel(0.04996, 'both')).toBe('* (p = 0.04996)');
  });

  it('P < 0.0001 is written in scientific form (not "P < 0.0001" as in the results tables)', () => {
    expect(formatExactPValue(0.0000234)).toBe('p = 2.34×10⁻⁵');
    expect(formatExactPValue(0.0001)).toBe('p = 0.0001');
  });

  it('mantissa rounding never prints "10.00×10⁻⁵"', () => {
    // 9.9996e-5: exp = -5, mantissa 9.9996 -> toFixed(2) = "10.00".
    expect(formatExactPValue(9.9996e-5)).toBe('p = 1.00×10⁻⁴');
  });
});

// ---------------------------------------------------------------------------
// End to end: one-way ANOVA with post-hoc tests drawn on a column graph
// ---------------------------------------------------------------------------

const table: ColumnTable = {
  id: 't',
  name: 'T',
  kind: 'column',
  exclusions: [],
  columns: [
    { id: 'A', name: 'A', values: [1, 2, 3, 4, 5] },
    { id: 'B', name: 'B', values: [3, 4, 5, 6, 7] },
    { id: 'C', name: 'C', values: [6, 7, 8, 9, 10] },
  ],
};

function nodesIn(doc: SceneDocument, layerId: string): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
  return out;
}

function anovaBrackets(postHocMethod: string, mode: 'stars' | 'exact_p' | 'both' = 'exact_p') {
  const ws = createEmptyWorkspace({ id: 'w', name: 'W' });
  ws.tables = [table];
  ws.analyses = [
    {
      id: 'a',
      name: 'ANOVA',
      sourceId: 't',
      enabled: true,
      spec: { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: postHocMethod } },
    } as never,
  ];
  const ev = evaluateWorkspace(ws);
  expect(ev.errors).toEqual({});
  const res = ev.snapshot.results['a'] as AnalysisResult;
  const spec: PlotSpec = {
    ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't', analysisIds: ['a'] }),
    defaultBracketLabelMode: mode,
  };
  const doc = buildPlotScene(spec, table, [res]);
  const groups = nodesIn(doc, 'brackets').filter((n) => n.dataAttr?.role === 'significance-bracket');
  const centres = new Map<string, number>();
  for (const n of nodesIn(doc, 'error-bars')) {
    if (n.kind === 'line' && n.dataAttr?.role === 'summary-center') centres.set(String(n.dataAttr.groupId), (n.x1 + n.x2) / 2);
  }
  const out = groups.map((g) => {
    if (g.kind !== 'group') throw new Error();
    const text = g.children.find((c) => c.kind === 'text');
    const line = g.children.find((c) => c.kind === 'polyline');
    const xs = line && line.kind === 'polyline' ? line.points.map((p) => p[0]) : [];
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const name = (x: number) => [...centres.entries()].find(([, cx]) => Math.abs(cx - x) < 1e-6)?.[0] ?? '?';
    return { pair: `${name(lo)}–${name(hi)}`, label: text && text.kind === 'text' ? text.text : '' };
  });
  return { res, brackets: out.sort((a, b) => a.pair.localeCompare(b.pair)) };
}

describe('Post-hoc brackets on a column graph', () => {
  it('Tukey: brackets join the right columns and print the multiplicity-adjusted P (not the raw P)', () => {
    const { brackets } = anovaBrackets('tukey');
    // A–B (adjusted 0.155) is not significant and is not drawn.
    expect(brackets).toEqual([
      { pair: 'A–C', label: 'p = 0.000834' }, // tukey_hsd 8.342e-4 (raw LSD would be 0.000309)
      { pair: 'B–C', label: 'p = 0.0277' }, // tukey_hsd 0.02772 (raw LSD would be 0.0111)
    ]);
  });

  it('Tukey, stars: A–C ***, B–C *', () => {
    const { brackets } = anovaBrackets('tukey', 'stars');
    expect(brackets.map((b) => `${b.pair} ${b.label}`)).toEqual(['A–C ***', 'B–C *']);
  });

  it('a bracket added "from analysis" keeps showing its old P after the data change', () => {
    // The app's "add bracket" action (apps/web/src/components/PlotCanvas.tsx ~l.1523) stores a
    // snapshot `pValue: cmp.adjustedPValue` in the override; collectAutoBracketsFromAnalyses
    // (plots.ts) then draws `ov?.pValue ?? cmp.adjustedPValue`, so the snapshot wins forever.
    const first = anovaBrackets('tukey');
    const bc = (first.res as { postHoc: { comparisons: Array<{ id: string; groupAId: string; groupBId: string; adjustedPValue: number }> } })
      .postHoc.comparisons.find((c) => [c.groupAId, c.groupBId].sort().join() === 'B,C')!;
    expect(bc.adjustedPValue).toBeCloseTo(2.77219156e-2, 6);
    // The user then corrects column C to [8, 9, 10, 11, 12]; Tukey B–C becomes 8.34214637e-04 (tukey_hsd).
    const edited: ColumnTable = { ...table, columns: [table.columns[0]!, table.columns[1]!, { id: 'C', name: 'C', values: [8, 9, 10, 11, 12] }] };
    const ws = createEmptyWorkspace({ id: 'w', name: 'W' });
    ws.tables = [edited];
    ws.analyses = [
      { id: 'a', name: 'ANOVA', sourceId: 't', enabled: true, spec: { kind: 'one_way_anova', method: 'ordinary', postHoc: { method: 'tukey' } } } as never,
    ];
    const res = evaluateWorkspace(ws).snapshot.results['a'] as AnalysisResult;
    const spec: PlotSpec = {
      ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't', analysisIds: ['a'] }),
      autoBrackets: true,
      brackets: [
        { id: 'br-1', comparisonId: bc.id, groupAId: bc.groupAId, groupBId: bc.groupBId, pValue: bc.adjustedPValue, labelMode: 'exact_p', visible: true },
      ],
    };
    const doc = buildPlotScene(spec, edited, [res]);
    const labels = nodesIn(doc, 'brackets')
      .filter((n) => n.kind === 'text')
      .map((n) => (n.kind === 'text' ? n.text : ''));
    // Observed: "p = 0.0277" (stale) next to "p = 3.96×10⁻⁵" for A–C.
    expect(labels).toContain('p = 0.000834');
    expect(labels).not.toContain('p = 0.0277');
  });

  it('Benjamini–Hochberg FDR brackets label the q value as a P value ("p = 0.0166")', () => {
    const { brackets } = anovaBrackets('bh_fdr');
    // The numbers are the BH q values (false_discovery_control: 0.00092793, 0.01660004) — correct —
    // but the label says "p =". The results table calls them q values (isQValue: true).
    expect(brackets.map((b) => b.label)).toEqual(['q = 0.000928', 'q = 0.0166']);
  });
});
