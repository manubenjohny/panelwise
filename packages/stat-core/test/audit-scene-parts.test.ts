/**
 * Audit: parts-of-whole (donut) geometry and labels, and the contingency bar chart.
 *
 * Reference values are exact hand calculations: a slice's share is value / Σ(values) and its
 * sweep is share · 360°. Recovered from the drawn path: the first outer point P0 and the first
 * inner point Q0 lie on the same ray at radii R and 0.48·R (plots.ts buildPartsOfWholeScene), so
 * the centre is (Q0 − 0.48·P0) / 0.52 and each slice's sweep is the angle between its first and
 * last outer points.
 */
import { describe, expect, it } from 'vitest';
import {
  buildContingencyPlotScene,
  buildPartsOfWholeScene,
  createDefaultPlotSpec,
  getEffectiveCellValue,
  type ContingencyTable,
  type PartsOfWholeTable,
  type PathCommand,
  type SceneDocument,
  type SceneNode,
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

const spec = (id: string) => createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'parts_of_whole', sourceId: id });

function table(values: Array<number | null>, extra: Partial<PartsOfWholeTable> = {}): PartsOfWholeTable {
  return {
    id: 't',
    name: 'Composition',
    kind: 'parts_of_whole',
    exclusions: [],
    slices: values.map((v, i) => ({ id: `s${i}`, label: String.fromCharCode(65 + i), value: v })),
    ...extra,
  } as PartsOfWholeTable;
}

/** Sweep (degrees) of each drawn slice, in drawing order, plus its slice id. */
function sliceSweeps(doc: SceneDocument): Array<{ id: string; deg: number }> {
  const slices = allNodes(doc).filter((n) => n.dataAttr?.role === 'donut-slice');
  return slices.map((n) => {
    if (n.kind !== 'path') throw new Error('slice is not a path');
    const pts = n.commands.filter((c): c is Extract<PathCommand, { x: number }> => 'x' in c);
    // outer points: steps + 1, then inner points steps + 1 (reversed)
    const half = pts.length / 2;
    const p0 = pts[0]!;
    const pEnd = pts[half - 1]!;
    const q0 = pts[pts.length - 1]!; // inner point i = 0 is the last before Z
    const cx = (q0.x - 0.48 * p0.x) / 0.52;
    const cy = (q0.y - 0.48 * p0.y) / 0.52;
    let a0 = Math.atan2(p0.y - cy, p0.x - cx);
    let a1 = Math.atan2(pEnd.y - cy, pEnd.x - cx);
    let d = a1 - a0;
    while (d < 0) d += 2 * Math.PI;
    if (d === 0 && pts.length > 4) d = 2 * Math.PI;
    return { id: String(n.dataAttr?.sliceId), deg: (d * 180) / Math.PI };
  });
}

const legendLabels = (doc: SceneDocument) =>
  allNodes(doc)
    .filter((n) => n.kind === 'text')
    .map((n) => (n.kind === 'text' ? n.text : ''))
    .filter((t) => /%\)$/.test(t));

describe('parts of whole: slice angles and percentage labels', () => {
  it('slice sweeps equal value / total × 360° (50 : 30 : 20)', () => {
    // exact: 0.5·360 = 180°, 0.3·360 = 108°, 0.2·360 = 72°
    const doc = buildPartsOfWholeScene(table([50, 30, 20]), spec('t'));
    const sw = sliceSweeps(doc);
    expect(sw.map((s) => s.id)).toEqual(['s0', 's1', 's2']);
    expect(sw[0]!.deg).toBeCloseTo(180, 6);
    expect(sw[1]!.deg).toBeCloseTo(108, 6);
    expect(sw[2]!.deg).toBeCloseTo(72, 6);
  });

  it('legend percentages match value / total to 1 decimal', () => {
    // 7 / 9 = 77.777…% → 77.8 ; 2 / 9 = 22.222…% → 22.2
    const doc = buildPartsOfWholeScene(table([7, 2]), spec('t'));
    expect(legendLabels(doc)).toEqual(['A (77.8%)', 'B (22.2%)']);
  });

  it('three equal parts are labelled 33.3% each (labels sum to 99.9, not 100: rounding, cosmetic)', () => {
    const doc = buildPartsOfWholeScene(table([1, 1, 1]), spec('t'));
    const labels = legendLabels(doc);
    expect(labels).toEqual(['A (33.3%)', 'B (33.3%)', 'C (33.3%)']);
    const sum = labels.map((l) => Number(/\(([\d.]+)%\)/.exec(l)![1])).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(99.9, 6);
  });

  it('zero / negative / blank slices are dropped and the rest renormalised (no warning drawn)', () => {
    // [60, 0, −10, null, 40] → drawn: A 60%, E 40%; the −10 disappears without a trace.
    const doc = buildPartsOfWholeScene(table([60, 0, -10, null, 40]), spec('t'));
    expect(legendLabels(doc)).toEqual(['A (60.0%)', 'E (40.0%)']);
    const sw = sliceSweeps(doc);
    expect(sw[0]!.deg).toBeCloseTo(216, 6);
    expect(sw[1]!.deg).toBeCloseTo(144, 6);
  });

  it('an excluded slice is still drawn and still counted in every percentage', () => {
    // The grid excludes a parts-of-whole value with cellRef {columnId: 'values', subcolumnIndex: 0,
    // rowIndex: sliceIndex} (apps/web DataGrid.tsx), and getEffectiveCellValue returns null for it
    // (schema/index.ts parts_of_whole branch), so analyses leave it out. The donut reads
    // `slice.value` directly (plots.ts buildPartsOfWholeScene) and ignores exclusions.
    // Expected with C (20) excluded: A = 50/80 = 62.5%, B = 30/80 = 37.5%, two slices (225°, 135°).
    const t = table([50, 30, 20], {
      exclusions: [
        {
          id: 'ex1',
          cellRef: { columnId: 'values', subcolumnIndex: 0, rowIndex: 2 },
          active: true,
          source: 'manual',
          reason: 'contaminated',
          timestamp: '2026-01-01T00:00:00Z',
        },
      ],
    });
    // the analysis layer does treat it as excluded:
    expect(getEffectiveCellValue(t, { columnId: 's2', subcolumnIndex: 0, rowIndex: 0 })).toBeNull();
    const doc = buildPartsOfWholeScene(t, spec('t'));
    expect(legendLabels(doc)).toEqual(['A (62.5%)', 'B (37.5%)']);
    const sw = sliceSweeps(doc);
    expect(sw).toHaveLength(2);
    expect(sw[0]!.deg).toBeCloseTo(225, 6);
  });
});

describe('contingency bar chart (side-by-side counts; Panelwise has no stacked bars)', () => {
  it('bar tops invert to the counts through the y axis', () => {
    const t: ContingencyTable = {
      id: 'c',
      name: 'Outcome',
      kind: 'contingency',
      exclusions: [],
      rowLabels: ['Treated', 'Control'],
      columns: [
        { id: 'yes', name: 'Yes', counts: [12, 5] },
        { id: 'no', name: 'No', counts: [3, 17] },
      ],
    } as unknown as ContingencyTable;
    const doc = buildContingencyPlotScene(t, createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'contingency', sourceId: 'c' }));
    const box = doc.metadata.plotBoxMm as { x: number; y: number; width: number; height: number };
    const ticks = allNodes(doc).filter((n) => n.kind === 'text' && /^\d+$/.test(n.text)) as Array<Extract<SceneNode, { kind: 'text' }>>;
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    // tick label y positions give the mapping: value = a + b·y (text is centred on the tick)
    const tA = ticks[0]!;
    const tB = ticks[ticks.length - 1]!;
    const slope = (Number(tB.text) - Number(tA.text)) / (tB.y - tA.y);
    const toVal = (y: number) => Number(tA.text) + (y - tA.y) * slope;
    const rects = allNodes(doc).filter((n) => n.kind === 'rect' && n.fillOpacity === 0.85) as Array<Extract<SceneNode, { kind: 'rect' }>>;
    const counts = rects.map((r) => Math.round(toVal(r.y) * 100) / 100);
    expect(counts).toEqual([12, 3, 5, 17]);
    for (const r of rects) expect(r.y + r.height).toBeCloseTo(box.y + box.height, 6);
  });
});
