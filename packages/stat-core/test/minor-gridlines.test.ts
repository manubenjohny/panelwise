/**
 * Minor gridlines: thinner lines where an axis has (or would have) its minor ticks, with or
 * without the major gridlines. All data here is made up.
 */
import { describe, expect, it } from 'vitest';
import {
  AxisSpecSchema,
  buildPlotScene,
  createAxisMapper,
  createDefaultPlotSpec,
  minorGridPositionsMm,
  type AxisSpec,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

const sorted = (v: number[]) => [...v].sort((a, b) => a - b);
const rounded = (v: number[]) => sorted(v).map((x) => Number(x.toFixed(3)));

describe('where minor gridlines go', () => {
  it('linear: halfway between the major ticks, whether or not minor ticks are shown', () => {
    // 0–30 over 90 mm: majors at 0, 10, 20, 30.
    const plain = createAxisMapper(0, 30, 0, 90, { min: 0, max: 30, tickStep: 10 });
    expect(plain.ticks.filter((t) => t.major).map((t) => t.value)).toEqual([0, 10, 20, 30]);
    expect(rounded(minorGridPositionsMm(plain))).toEqual([15, 45, 75]);
    const ticked = createAxisMapper(0, 30, 0, 90, { min: 0, max: 30, tickStep: 10, showMinorTicks: true });
    expect(rounded(minorGridPositionsMm(ticked))).toEqual([15, 45, 75]);
    // They stand on the minor ticks.
    expect(rounded(ticked.ticks.filter((t) => !t.major).map((t) => t.positionMm))).toEqual([15, 45, 75]);
  });

  it('linear: follows a reversed axis and ticks the user named', () => {
    const reversed = createAxisMapper(0, 30, 0, 90, { min: 0, max: 30, tickStep: 10, reverse: true });
    expect(rounded(minorGridPositionsMm(reversed))).toEqual([15, 45, 75]);
    const named = createAxisMapper(0, 100, 0, 100, { min: 0, max: 100, explicitTicks: [0, 20, 80, 100] });
    expect(rounded(minorGridPositionsMm(named))).toEqual([10, 50, 90]);
    // One major tick leaves nothing to stand between.
    const one = createAxisMapper(0, 100, 0, 100, { min: 0, max: 100, explicitTicks: [50] });
    expect(minorGridPositionsMm(one)).toEqual([]);
  });

  it('linear with a break: none across the gap', () => {
    const broken = createAxisMapper(0, 100, 0, 100, { min: 0, max: 100, tickStep: 10, axisBreak: { start: 30, end: 70 } });
    const [gapFrom, gapTo] = sorted(broken.breakSlashMm!);
    const at = minorGridPositionsMm(broken);
    expect(at.length).toBeGreaterThan(2);
    for (const p of at) expect(p <= gapFrom || p >= gapTo).toBe(true);
    // 5, 15, 25 below the break and 75, 85, 95 above it.
    expect(rounded(at)).toEqual(rounded([5, 15, 25, 75, 85, 95].map((v) => broken.toMm(v))));
  });

  it('log 10: 2 to 9 of every decade, and none on a decade', () => {
    const log = createAxisMapper(1, 1000, 0, 90, { scale: 'log10', min: 1, max: 1000 });
    const at = minorGridPositionsMm(log);
    expect(at).toHaveLength(24);
    const expected = [1, 10, 100].flatMap((d) => [2, 3, 4, 5, 6, 7, 8, 9].map((m) => log.toMm(m * d)));
    expect(rounded(at)).toEqual(rounded(expected));
    // The same when the minor ticks are switched off.
    const bare = createAxisMapper(1, 1000, 0, 90, { scale: 'log10', min: 1, max: 1000, showMinorTicks: false });
    expect(bare.ticks.every((t) => t.major)).toBe(true);
    expect(rounded(minorGridPositionsMm(bare))).toEqual(rounded(expected));
  });

  it('log 10 over many decades: the decades without a number, not 2 to 9', () => {
    const wide = createAxisMapper(1, 1e12, 0, 120, { scale: 'log10', min: 1, max: 1e12 });
    const majors = wide.ticks.filter((t) => t.major).map((t) => Math.round(Math.log10(t.value)));
    const at = minorGridPositionsMm(wide);
    const decades = Array.from({ length: 13 }, (_, e) => e).filter((e) => !majors.includes(e) && e > 0 && e < 12);
    expect(decades.length).toBeGreaterThan(0);
    expect(rounded(at)).toEqual(rounded(decades.map((e) => wide.toMm(Math.pow(10, e)))));
  });

  it('log 10 that starts part-way through a decade (a ratio axis from 0.5 to 2)', () => {
    const toMm = (v: number) => ((Math.log10(v) - Math.log10(0.5)) / (Math.log10(2) - Math.log10(0.5))) * 80;
    const ratio = {
      scale: 'log10' as const,
      domainMin: 0.5,
      domainMax: 2,
      rangeStartMm: 0,
      rangeEndMm: 80,
      toMm,
      ticks: [0.5, 1, 2].map((v) => ({ value: v, positionMm: toMm(v), label: String(v), major: true })),
    };
    expect(rounded(minorGridPositionsMm(ratio))).toEqual(rounded([0.6, 0.7, 0.8, 0.9].map(toMm)));
  });

  it('log 2 and natural log: the whole powers that carry no number', () => {
    const log2 = createAxisMapper(1, 4096, 0, 120, { scale: 'log2', min: 1, max: 4096 }, 3);
    const majors = log2.ticks.map((t) => Math.round(Math.log2(t.value)));
    expect(majors.length).toBeLessThan(13);
    const between = Array.from({ length: 13 }, (_, e) => e).filter((e) => !majors.includes(e) && e > 0 && e < 12);
    expect(rounded(minorGridPositionsMm(log2))).toEqual(rounded(between.map((e) => log2.toMm(Math.pow(2, e)))));
    // Every whole power has its number: nothing to add.
    const few = createAxisMapper(1, 8, 0, 90, { scale: 'log2', min: 1, max: 8 });
    expect(minorGridPositionsMm(few)).toEqual([]);
    const ln = createAxisMapper(1, Math.exp(12), 0, 120, { scale: 'ln', min: 1, max: Math.exp(12) }, 3);
    expect(minorGridPositionsMm(ln).length).toBeGreaterThan(0);
  });
});

describe('minor gridlines on a graph', () => {
  const table: XYTable = {
    id: 't',
    name: 'T',
    kind: 'xy',
    subcolumnFormat: 'replicates',
    exclusions: [],
    xValues: [0, 1, 2, 3, 4],
    series: [{ id: 's', name: 'S', subcolumns: [[2, 12, 19, 33, 40]] }],
  };
  const scene = (x: Partial<AxisSpec>, y: Partial<AxisSpec>): SceneDocument => {
    const spec = createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' });
    return buildPlotScene({ ...spec, xAxis: { ...spec.xAxis, ...x }, yAxis: { ...spec.yAxis, ...y } }, table, []);
  };
  type Line = Extract<SceneNode, { kind: 'line' }>;
  const gridLines = (doc: SceneDocument): Line[] => {
    const layer = doc.layers.find((l) => l.id === 'grid');
    return (layer?.nodes ?? []).filter((n): n is Line => n.kind === 'line');
  };
  const minor = (doc: SceneDocument) => gridLines(doc).filter((n) => n.dataAttr?.role === 'grid-minor');
  const major = (doc: SceneDocument) => gridLines(doc).filter((n) => n.dataAttr?.role !== 'grid-minor');

  it('draws none unless asked', () => {
    expect(minor(scene({}, {}))).toHaveLength(0);
    expect(minor(scene({ showGrid: true }, { showGrid: true }))).toHaveLength(0);
  });

  it('Y axis: level lines across the plot, thinner than the major ones and between them', () => {
    const doc = scene({}, { showGrid: true, showMinorGrid: true });
    const box = doc.metadata!.plotBoxMm as { x: number; y: number; width: number; height: number };
    const thin = minor(doc);
    const thick = major(doc);
    expect(thick.length).toBeGreaterThan(2);
    expect(thin).toHaveLength(thick.length - 1);
    for (const l of thin) {
      expect(l.y1).toBe(l.y2);
      expect(l.x1).toBeCloseTo(box.x, 6);
      expect(l.x2).toBeCloseTo(box.x + box.width, 6);
      expect(l.y1).toBeGreaterThan(box.y);
      expect(l.y1).toBeLessThan(box.y + box.height);
      expect(l.strokeWidth!).toBeLessThan(thick[0]!.strokeWidth!);
      expect(l.stroke).toBe(thick[0]!.stroke);
    }
    // Each one halfway between two neighbouring major lines.
    const ys = sorted(thick.map((l) => l.y1));
    const mids = ys.slice(1).map((y, i) => (y + ys[i]!) / 2);
    expect(rounded(thin.map((l) => l.y1))).toEqual(rounded(mids));
    // Drawn before the major lines, so those lie on top.
    const all = gridLines(doc);
    expect(all.indexOf(thin[thin.length - 1]!)).toBeLessThan(all.indexOf(thick[0]!));
  });

  it('X axis: upright lines; each axis by itself; without the major lines too', () => {
    const doc = scene({ showMinorGrid: true }, {});
    const box = doc.metadata!.plotBoxMm as { x: number; y: number; width: number; height: number };
    const thin = minor(doc);
    expect(thin.length).toBeGreaterThan(1);
    expect(major(doc)).toHaveLength(0);
    for (const l of thin) {
      expect(l.x1).toBe(l.x2);
      expect(l.y1).toBeCloseTo(box.y, 6);
      expect(l.y2).toBeCloseTo(box.y + box.height, 6);
      expect(l.x1).toBeGreaterThan(box.x);
      expect(l.x1).toBeLessThan(box.x + box.width);
    }
  });

  it('log axis: eight lines in each decade', () => {
    const doc = scene({}, { scale: 'log10', min: 1, max: 100, showGrid: true, showMinorGrid: true });
    expect(minor(doc)).toHaveLength(16);
  });

  it('is kept in the file', () => {
    const axis = { title: 'Y', scale: 'linear', showGrid: true, showMinorGrid: true };
    expect(AxisSpecSchema.parse(axis)).toMatchObject({ showGrid: true, showMinorGrid: true });
  });
});
