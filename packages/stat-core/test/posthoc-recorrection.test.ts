import { describe, expect, it } from 'vitest';
import {
  adjustBenjaminiYekutieli,
  adjustSidak,
  dunnTest,
  kruskalWallis,
  runPostHoc,
  welchOneWayAnova,
  welchTTest,
} from '../src/index.js';

const G = [
  { id: 'a', name: 'A', values: [3.1, 2.8, 3.5, 3.0, 2.9, 3.3] },
  { id: 'b', name: 'B', values: [4.2, 5.1, 3.9, 4.8, 5.5, 4.0] },
  { id: 'c', name: 'C', values: [3.6, 3.9, 3.2, 4.4, 3.8, 3.1] },
];
const pairs = [
  ['a', 'b'],
  ['a', 'c'],
  ['b', 'c'],
] as const;
const welchP = pairs.map(([x, y]) => welchTTest(G.find((g) => g.id === x)!.values, G.find((g) => g.id === y)!.values).pValue);
const byPair = (r: { comparisons: Array<{ groupAId: string; groupBId: string; adjustedPValue: number; rawPValue?: number }> }) =>
  pairs.map(([x, y]) => r.comparisons.find((c) => (c.groupAId === x && c.groupBId === y) || (c.groupAId === y && c.groupBId === x))!);

describe('Prism multiple-comparison choices after Welch ANOVA and rank tests', () => {
  it('uncorrected Welch t after Welch ANOVA equals separate Welch t tests', () => {
    const r = welchOneWayAnova(G, { postHoc: { method: 'fisher_lsd', family: 'all_pairs' } }).postHoc!;
    byPair(r).forEach((c, i) => expect(c.adjustedPValue).toBeCloseTo(welchP[i]!, 8));
  });

  it("Tamhane's T2 is Sidak-adjusted Welch t", () => {
    const r = runPostHoc(G, { method: 'tamhane_t2', family: 'all_pairs' });
    const sidak = adjustSidak(welchP);
    byPair(r).forEach((c, i) => expect(c.adjustedPValue).toBeCloseTo(sidak[i]!, 8));
  });

  it('FDR after Kruskal-Wallis corrects the uncorrected Dunn P values', () => {
    const dunn = dunnTest(G, { family: 'all_pairs' });
    const raw = dunn.comparisons.map((c) => c.rawPValue!);
    const r = kruskalWallis(G, { postHoc: { method: 'by_fdr', family: 'all_pairs', fdrQ: 0.1 } }).postHoc!;
    const by = adjustBenjaminiYekutieli(raw);
    r.comparisons.forEach((c, i) => {
      expect(c.adjustedPValue).toBeCloseTo(by[i]!, 10);
      expect(c.isQValue).toBe(true);
    });
    expect(r.alpha).toBe(0.1);
  });

  it("swap direction applies to Dunn's test", () => {
    const plain = kruskalWallis(G, { postHoc: { method: 'dunn', family: 'all_pairs' } }).postHoc!;
    const swapped = kruskalWallis(G, { postHoc: { method: 'dunn', family: 'all_pairs', swapDirection: true } }).postHoc!;
    expect(swapped.comparisons[0]!.meanDiff).toBeCloseTo(-plain.comparisons[0]!.meanDiff, 10);
  });

  it('BY FDR uses the chosen Q', () => {
    const r = runPostHoc(G, { method: 'by_fdr', family: 'all_pairs', fdrQ: 0.2 });
    expect(r.alpha).toBe(0.2);
  });
});
