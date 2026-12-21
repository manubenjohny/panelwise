import { describe, expect, it } from 'vitest';
import { buildPlotScene, createDefaultPlotSpec, PT_TO_MM, type ColumnTable, type SceneDocument } from '../src/index.js';

const table: ColumnTable = {
  id: 'tbl',
  name: 'Amplitudes',
  kind: 'column',
  columns: [
    { id: 'a', name: 'Control', values: [10.1, 10.4, 9.8, 10.2, 9.9] },
    { id: 'b', name: 'Drug', values: [14.1, 14.4, 13.8, 14.2, 13.9] },
  ],
  exclusions: [],
};

/** Radii of every circle symbol in the data layer. */
function circleRadii(doc: SceneDocument): number[] {
  const out: number[] = [];
  const walk = (nodes: readonly unknown[]): void => {
    for (const n of nodes as Array<Record<string, unknown>>) {
      if (n.kind === 'circle' && typeof n.r === 'number') out.push(n.r);
      if (Array.isArray(n.children)) walk(n.children);
    }
  };
  for (const layer of doc.layers) {
    if (layer.id === 'data-points') walk(layer.nodes);
  }
  return out;
}

describe('graph symbol size', () => {
  const base = createDefaultPlotSpec({
    id: 'p',
    name: 'Graph',
    sourceId: 'tbl',
    kind: 'column',
    representation: 'points_mean_sd',
  });

  it('defaults to 4 pt symbols', () => {
    const radii = circleRadii(buildPlotScene(base, table, []));
    expect(radii.length).toBeGreaterThan(0);
    for (const r of radii) expect(r).toBeCloseTo(2 * PT_TO_MM, 6);
  });

  it('changes every symbol of a column graph when the graph size is set', () => {
    const radii = circleRadii(buildPlotScene({ ...base, symbolSizePt: 7 }, table, []));
    expect(radii.length).toBeGreaterThan(0);
    for (const r of radii) expect(r).toBeCloseTo(3.5 * PT_TO_MM, 6);
  });

  it("uses a data set's own size over the graph size", () => {
    const spec = {
      ...base,
      symbolSizePt: 7,
      seriesStyles: [
        { seriesId: 'a', symbol: 'circle' as const },
        { seriesId: 'b', symbol: 'circle' as const, symbolSizePt: 3 },
      ],
    };
    const radii = circleRadii(buildPlotScene(spec, table, [])).map((r) => Number((r / PT_TO_MM).toFixed(4)));
    // Control keeps the graph's 7 pt (radius 3.5 pt); Drug uses its own 3 pt (radius 1.5 pt).
    expect(radii.filter((r) => r === 3.5).length).toBeGreaterThan(0);
    expect(radii.filter((r) => r === 1.5).length).toBeGreaterThan(0);
    expect(radii.every((r) => r === 3.5 || r === 1.5)).toBe(true);
  });
});
