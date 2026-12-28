/**
 * The error bar of a point on the left or right edge of an XY graph keeps both halves of its cap.
 * Before, error bars shared the clip of the lines, whose left edge is the Y axis itself, so the
 * cap of a point at the X minimum lost its left half. They are still cut where they run past the
 * top or the bottom of the frame. All data here are made up.
 */
import { describe, expect, it } from 'vitest';
import { buildXyPlotScene, createDefaultPlotSpec, type PlotSpec, type SceneDocument, type SceneNode, type XYTable } from '../src/index.js';

const table: XYTable = {
  id: 't-made-up',
  name: 'Made-up series',
  kind: 'xy',
  subcolumnFormat: 'replicates',
  exclusions: [],
  xValues: [0, 1, 2, 4],
  series: [{ id: 's1', name: 'Response', subcolumns: [[2, 4, 6, 8], [3, 5, 7, 9], [4, 6, 8, 10]] }],
};
const spec = (patch: Partial<PlotSpec> = {}): PlotSpec => ({
  ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: table.id }),
  ...patch,
});
const lines = (doc: SceneDocument) =>
  (doc.layers.find((l) => l.id === 'error-bars')?.nodes ?? []).filter((n): n is Extract<SceneNode, { kind: 'line' }> => n.kind === 'line');

describe('XY error bars at the edge of the frame', () => {
  it('the cap of the point at the X minimum lies wholly inside its clip', () => {
    const doc = buildXyPlotScene({ table, spec: spec() });
    const box = doc.metadata!.plotBoxMm!;
    const clip = doc.clips!.find((c) => c.id === 'xy-error-clip')!;
    const bars = lines(doc);
    expect(bars.length).toBeGreaterThanOrEqual(12); // four points: a stem and two caps each
    // Caps are the horizontal lines; the first point's are centred on the Y axis.
    const caps = bars.filter((n) => Math.abs(n.y1 - n.y2) < 1e-9 && Math.abs((n.x1 + n.x2) / 2 - box.x) < 1e-6);
    expect(caps.length).toBe(2);
    for (const cap of caps) {
      expect(cap.clipId).toBe('xy-error-clip');
      expect(Math.min(cap.x1, cap.x2)).toBeLessThan(box.x); // it reaches left of the Y axis
      expect(Math.min(cap.x1, cap.x2)).toBeGreaterThan(clip.x); // and the clip leaves it whole
    }
    // The same for a point at the X maximum (typed, so that the last point stands on it).
    const typed = buildXyPlotScene({ table, spec: spec({ xAxis: { title: '', scale: 'linear', showGrid: false, min: 0, max: 4 } }) });
    const right = lines(typed).filter((n) => Math.abs(n.y1 - n.y2) < 1e-9 && Math.abs((n.x1 + n.x2) / 2 - (box.x + box.width)) < 1e-6);
    expect(right.length).toBe(2);
    for (const cap of right) expect(Math.max(cap.x1, cap.x2)).toBeLessThan(clip.x + clip.width);
  });

  it('an error bar that runs past a typed Y range is still cut at the frame', () => {
    // Typed maximum 9.5: the last mean (9) is inside, its upper error end (10) is outside.
    const doc = buildXyPlotScene({ table, spec: spec({ yAxis: { title: '', scale: 'linear', showGrid: false, min: 0, max: 9.5 } }) });
    const box = doc.metadata!.plotBoxMm!;
    const clip = doc.clips!.find((c) => c.id === 'xy-error-clip')!;
    expect(clip.y).toBeCloseTo(box.y - 0.5, 6);
    expect(clip.y + clip.height).toBeCloseTo(box.y + box.height + 0.5, 6);
    const stems = lines(doc).filter((n) => Math.abs(n.x1 - n.x2) < 1e-9);
    expect(stems.some((n) => Math.min(n.y1, n.y2) < box.y - 0.5)).toBe(true); // one runs past the top
    for (const stem of stems) expect(stem.clipId).toBe('xy-error-clip');
  });
});
