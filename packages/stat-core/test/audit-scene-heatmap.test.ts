/**
 * Audit: correlation heatmap (plots.ts buildHeatmapPlotScene) and table heatmap (table-heatmap.ts).
 *
 * Reference (SciPy 1.18):
 *   x = [1..8]; y = [1,2,3,4,8,7,6,5]; z = [5,3,6,2,4,8,1,7]
 *   stats.pearsonr(x, y) → r = 0.7619047619047618, p = 0.028004939153071888
 *   stats.pearsonr(x, z) → r = 0.14285714285714285, p = 0.7357648598798121
 *   stats.pearsonr(y, z) → r = 0.09523809523809518, p = 0.8225054302036117
 *   Bonferroni (3 pairs): p_xy · 3 = 0.08401481745921566 (not significant at 0.05)
 *   stats.false_discovery_control([...], method='bh') → [0.0840148…, 0.8225054…, 0.8225054…]
 */
import { describe, expect, it } from 'vitest';
import {
  buildHeatmapPlotScene,
  buildTableHeatmapScene,
  createDefaultPlotSpec,
  runCorrelationAnalysis,
  type ColumnTable,
  type SceneDocument,
  type SceneNode,
  type SceneTextNode,
} from '../src/index.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(walk);
  };
  doc.layers.forEach((l) => l.nodes.forEach(walk));
  return out;
}

const vars = [
  { id: 'x', name: 'X', values: [1, 2, 3, 4, 5, 6, 7, 8] },
  { id: 'y', name: 'Y', values: [1, 2, 3, 4, 8, 7, 6, 5] },
  { id: 'z', name: 'Z', values: [5, 3, 6, 2, 4, 8, 1, 7] },
];

/** Text drawn in the cell at (row, col), found from the cell rect it sits in. */
function cellText(doc: SceneDocument, row: number, col: number): string | undefined {
  const nodes = allNodes(doc);
  const cell = nodes.find((n) => n.dataAttr?.role === 'heatmap-cell' && n.dataAttr.row === String(row) && n.dataAttr.col === String(col));
  if (!cell || cell.kind !== 'rect') return undefined;
  const t = nodes.find(
    (n): n is SceneTextNode =>
      n.kind === 'text' &&
      Math.abs(n.x - (cell.x + cell.width / 2)) < 1e-9 &&
      Math.abs(n.y - (cell.y + cell.height / 2)) < 1e-9,
  );
  return t?.text;
}

describe('correlation heatmap: drawn r = Pearson r', () => {
  const res = runCorrelationAnalysis(vars, { method: 'pearson', correction: 'none' });
  const doc = buildHeatmapPlotScene({ result: res, spec: { widthMm: 89, heightMm: 80 } });

  it('cell text is r to 2 decimals, symmetric, diagonal 1.00', () => {
    expect(res.rMatrix[0]![1]).toBeCloseTo(0.7619047619047618, 12);
    expect(res.rMatrix[0]![2]).toBeCloseTo(0.14285714285714285, 12);
    expect(res.rMatrix[1]![2]).toBeCloseTo(0.09523809523809518, 12);
    expect(cellText(doc, 0, 1)).toBe('0.76*'); // raw p = 0.028 < 0.05, no correction asked
    expect(cellText(doc, 1, 0)).toBe('0.76*');
    expect(cellText(doc, 0, 2)).toBe('0.14');
    expect(cellText(doc, 2, 1)).toBe('0.10');
    expect(cellText(doc, 0, 0)).toBe('1.00');
  });

  it('colour endpoints: r = +1 → #B91C1C, r = 0 → white, colour bar labelled +1 / 0 / −1', () => {
    const cell = allNodes(doc).find((n) => n.dataAttr?.role === 'heatmap-cell' && n.dataAttr.row === '0' && n.dataAttr.col === '0');
    expect(cell && cell.kind === 'rect' ? cell.fill?.toUpperCase() : '').toBe('#B91C1C');
    const labels = allNodes(doc).filter((n): n is SceneTextNode => n.kind === 'text').map((t) => t.text);
    expect(labels).toEqual(expect.arrayContaining(['+1', '0', '−1']));
  });

  it('BH FDR (the default): stars follow the q value (q = 0.084 → no star)', () => {
    const bh = runCorrelationAnalysis(vars, { method: 'pearson' });
    expect(bh.qMatrix?.[0]?.[1]).toBeCloseTo(0.08401481745921566, 12);
    const d = buildHeatmapPlotScene({ result: bh, spec: { widthMm: 89, heightMm: 80 } });
    expect(cellText(d, 0, 1)).toBe('0.76');
  });

  it('with Bonferroni (or Šídák / Holm–Šídák) the heatmap stars use the RAW P, not the corrected one', () => {
    // runCorrelationAnalysis only fills qMatrix for FDR corrections; buildHeatmapPlotScene falls back
    // to pMatrix (raw) and stars r_xy although the analysis reports it as not significant
    // (Bonferroni P = 0.0840, pair.significant = false, pair.stars = 'ns').
    const bonf = runCorrelationAnalysis(vars, { method: 'pearson', correction: 'bonferroni' });
    const pair = bonf.pairs.find((p) => p.varAId === 'x' && p.varBId === 'y')!;
    expect(pair.significant).toBe(false);
    expect(pair.stars).toBe('ns');
    const d = buildHeatmapPlotScene({ result: bonf, spec: { widthMm: 89, heightMm: 80 } });
    expect(cellText(d, 0, 1)).toBe('0.76');
  });
});

describe('table heatmap values', () => {
  it('cell value text equals the table value; colour limits are min/max for a small table', () => {
    const t: ColumnTable = {
      id: 'tc',
      name: 'T',
      kind: 'column',
      exclusions: [],
      columns: [
        { id: 'a', name: 'A', values: [1.25, 2.5] },
        { id: 'b', name: 'B', values: [3.75, 5] },
      ],
    };
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'H', kind: 'heatmap', sourceId: 'tc' }), widthMm: 60, heightMm: 50 };
    const doc = buildTableHeatmapScene({ table: t, spec });
    const vals = allNodes(doc)
      .filter((n): n is SceneTextNode => n.kind === 'text' && n.dataAttr?.role === 'heatmap-value')
      .map((n) => n.text);
    expect(vals).toEqual(['1.25', '3.75', '2.50', '5.00']);
  });
});
