/**
 * Very large data must not crash. `Math.max(...values)` and `list.push(...values)` pass every value
 * as a separate argument and overflow the call stack somewhere above ~120 000 values ("Maximum
 * call stack size exceeded"). They are replaced by maxOfAll / minOfAll / pushAll everywhere; these
 * tests pin down that the helpers behave exactly like the built-ins, and that the graph types that
 * crashed at 300 000 points now build.
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  createDefaultPlotSpec,
  maxOfAll,
  minOfAll,
  pushAll,
  withGraphType,
  type DataTable,
  type PlotSpec,
} from '../src/index.js';

const N = 200_000;

describe('maxOfAll / minOfAll / pushAll match the built-ins', () => {
  it('numbers, arrays, typed arrays and iterables, in any mix', () => {
    const a = [3, -1, 7];
    expect(maxOfAll(a)).toBe(Math.max(...a));
    expect(minOfAll(a)).toBe(Math.min(...a));
    expect(maxOfAll(0, a, 9)).toBe(9);
    expect(minOfAll(Float32Array.from([2.5, -4]), new Set([1]), 0)).toBe(-4);
    expect(maxOfAll(new Map([['a', 5], ['b', 6]]).values())).toBe(6);
  });

  it('empty input, NaN and signed zero as Math.max / Math.min', () => {
    expect(maxOfAll()).toBe(-Infinity);
    expect(minOfAll([])).toBe(Infinity);
    expect(maxOfAll([1, NaN, 3])).toBeNaN();
    expect(minOfAll(2, [NaN])).toBeNaN();
    expect(Object.is(maxOfAll(-0, 0), Math.max(-0, 0))).toBe(true);
    expect(Object.is(maxOfAll(0, -0), Math.max(0, -0))).toBe(true);
    expect(Object.is(minOfAll(0, -0), Math.min(0, -0))).toBe(true);
    expect(Object.is(minOfAll(-0, 0), Math.min(-0, 0))).toBe(true);
  });

  it('pushAll appends in order and returns the new length', () => {
    const out = [1];
    expect(pushAll(out, [2, 3], new Set([4]))).toBe(4);
    expect(out).toEqual([1, 2, 3, 4]);
  });

  it(`handles ${N.toLocaleString('en-US')} values, where a spread overflows the call stack`, () => {
    const big = Array.from({ length: N }, (_, i) => (i * 7919) % 100_003);
    expect(maxOfAll(big)).toBe(100_002);
    expect(minOfAll(big)).toBe(0);
    const out: number[] = [];
    pushAll(out, big);
    expect(out.length).toBe(N);
  });
});

describe(`graph types that crashed with ${N.toLocaleString('en-US')} rows now build`, () => {
  const spec = (kind: PlotSpec['kind'], src: string): PlotSpec => createDefaultPlotSpec({ id: `p-${kind}`, name: kind, kind, sourceId: src });
  const wave = (i: number) => Math.sin(i * 0.37) * 3;
  const mv = {
    id: 'mv',
    name: 'Proteins',
    kind: 'multiple_variables',
    exclusions: [],
    columns: [
      { id: 'gene', name: 'Gene', kind: 'id', values: Array.from({ length: N }, (_, i) => `g${i}`) },
      { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: Array.from({ length: N }, (_, i) => wave(i)) },
      { id: 'p', name: 'padj', kind: 'numeric', values: Array.from({ length: N }, (_, i) => ((i % 1000) + 1) / 1001) },
    ],
  } as DataTable;

  it('volcano, forest and table heat map', () => {
    for (const type of ['volcano', 'forest', 'heatmap'] as const) {
      expect(() => buildPlotScene(withGraphType(spec('xy', 'mv'), mv, type), mv, []), type).not.toThrow();
    }
  });

  it('mass spectrum', () => {
    const xs = Array.from({ length: N }, (_, i) => 100 + i / 100);
    const xy: DataTable = {
      id: 'ms', name: 'Spectrum', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
      xValues: xs, series: [{ id: 's', name: 'Intensity', subcolumns: [xs.map((_, i) => Math.abs(wave(i)) * 1000)] }],
    };
    expect(() => buildPlotScene(withGraphType(spec('xy', 'ms'), xy, 'spectrum'), xy, [])).not.toThrow();
  });

  it('grouped graph with a row label per row', () => {
    const grouped: DataTable = {
      id: 'g', name: 'Rows', kind: 'grouped', subcolumnFormat: 'replicates', subcolumnCount: 1, exclusions: [],
      rowLabels: Array.from({ length: N }, (_, i) => `r${i}`),
      groups: [{ id: 'a', name: 'A', subcolumns: [Array.from({ length: N }, (_, i) => 5 + wave(i))] }],
    };
    expect(() => buildPlotScene(spec('grouped', 'g'), grouped, [])).not.toThrow();
  });
});
