/**
 * AUDIT (plotted geometry): axis tick values, tick positions and tick labels.
 *
 * Reference: exact arithmetic. A tick label must name the value at which the tick is drawn.
 * Every tick position is checked by inverting it through the axis mapping.
 */
import { describe, expect, it } from 'vitest';
import {
  buildPlotScene,
  computeNiceLinearTicks,
  createAxisMapper,
  createDefaultPlotSpec,
  formatTickNumber,
  renderSceneToSvg,
  type SceneDocument,
  type SceneNode,
  type XYTable,
} from '../src/index.js';

/** Parse a tick label back to a number (handles −, ×10^n, 10^n, ×10ⁿ, 10ⁿ, %). */
function parseLabel(s: string): number {
  const sup: Record<string, string> = { '⁻': '-', '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
  let t = s.replace(/−/g, '-').replace(/%$/, '');
  t = t.replace(/[⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => '^' + [...m].map((c) => sup[c]).join(''));
  const m = /^(-?[\d.]+)?×?10\^(-?\d+)$/.exec(t);
  // Read "1.025×10⁵" as the decimal 1.025e5 (exactly 102500); multiplying 1.025 * 10^5 in
  // binary floating point gives 102499.99999999999.
  if (m) return Number(`${m[1] ?? '1'}e${m[2]}`);
  return Number(t);
}

describe('Linear tick values are clean (no floating-point junk)', () => {
  const ranges: Array<[number, number]> = [
    [0, 0.3],
    [0.1, 0.7],
    [-0.35, 0.35],
    [0, 1.2e-7],
    [1.1, 1.7],
    [0, 35],
    [-1234, 5678],
  ];
  for (const [lo, hi] of ranges) {
    it(`[${lo}, ${hi}]: ticks are multiples of the step and labels read back exactly`, () => {
      const nice = computeNiceLinearTicks(lo, hi, 5);
      for (const v of nice.ticks) {
        expect(String(v)).not.toMatch(/\d{9,}/); // no 0.30000000000000004 style junk
        const k = v / nice.step;
        expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-9);
      }
      const ax = createAxisMapper(lo, hi, 100, 0, {}, 5);
      for (const t of ax.ticks.filter((tt) => tt.major)) {
        expect(parseLabel(t.label)).toBeCloseTo(t.value, 12);
        // position inverts to the value
        const v = ax.domainMin + ((100 - t.positionMm) / 100) * (ax.domainMax - ax.domainMin);
        expect(v).toBeCloseTo(t.value, 9);
      }
    });
  }
});

describe('Large / small linear tick labels', () => {
  it('ticks between 1.0e5 and 1.1e5 are labelled with their own values (3-significant-figure mantissa)', () => {
    const ax = createAxisMapper(100000, 110000, 100, 0, {}, 5);
    const labels = ax.ticks.filter((t) => t.major).map((t) => [t.value, t.label] as const);
    // Observed: 102500 -> "1.02×10^5" (=102000), 107500 -> "1.07×10^5" (=107000).
    for (const [v, label] of labels) expect(parseLabel(label)).toBe(v);
  });

  it('ticks between 1.000e6 and 1.010e6 get distinct labels', () => {
    const ax = createAxisMapper(1_000_000, 1_010_000, 100, 0, {}, 5);
    const labels = ax.ticks.filter((t) => t.major).map((t) => t.label);
    // Observed: "10^6", "1×10^6", "1×10^6", "1.01×10^6", "1.01×10^6" for 1000000 … 1010000.
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('a column graph of luminescence-sized values (~1.005e6) gets a readable y axis', () => {
    const doc = buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't' }), {
      id: 't',
      name: 'T',
      kind: 'column',
      exclusions: [],
      columns: [
        { id: 'a', name: 'A', values: [1002000, 1004000, 1006000, 1008000] },
        { id: 'b', name: 'B', values: [1001000, 1003500, 1005000, 1009000] },
      ],
    }, []);
    const texts: string[] = [];
    const walk = (n: SceneNode) => {
      if (n.kind === 'text') texts.push(n.text);
      if (n.kind === 'group') n.children.forEach(walk);
    };
    for (const l of doc.layers) if (l.id === 'axes') l.nodes.forEach(walk);
    const tickLabels = texts.filter((t) => /\d/.test(t));
    // Observed y axis (domain 1,000,000 – 1,010,000, step 2,500):
    //   "10^6", "1×10^6", "1×10^6", "1.01×10^6", "1.01×10^6"
    expect(tickLabels).toEqual(['1,000,000', '1,002,500', '1,005,000', '1,007,500', '1,010,000'].map((s) => s.replace(/,/g, '')));
  });

  it('exponent labels are typeset (no literal caret "10^5" in the exported SVG)', () => {
    expect(formatTickNumber(100000)).not.toContain('^');
    expect(formatTickNumber(0.0005)).not.toContain('^');
    const t: XYTable = {
      id: 't',
      name: 'Big',
      kind: 'xy',
      subcolumnFormat: 'replicates',
      exclusions: [],
      xValues: [1, 2, 3],
      series: [{ id: 's', name: 'S', subcolumns: [[50000, 150000, 250000]] }],
    };
    const svg = renderSceneToSvg(buildPlotScene(createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'xy', sourceId: 't' }), t, []));
    expect(svg).not.toMatch(/10\^\d/);
  });

  it('"integer" tick format never labels a non-integer tick with a rounded number', () => {
    const ax = createAxisMapper(0, 2, 100, 0, { tickFormat: 'integer' }, 5);
    const major = ax.ticks.filter((t) => t.major);
    // Ticks 0, 0.5, 1, 1.5, 2 labelled "0", "1", "1", "2", "2".
    for (const t of major) expect(parseLabel(t.label)).toBe(t.value);
  });

  it('"scientific" tick format keeps enough digits to name the tick (102500 is not "1×10⁵")', () => {
    const ax = createAxisMapper(100000, 110000, 100, 0, { tickFormat: 'scientific' }, 5);
    for (const t of ax.ticks.filter((tt) => tt.major)) expect(parseLabel(t.label)).toBe(t.value);
  });
});

describe('Log ticks', () => {
  it('log10: majors at decades, labels name the decade, positions invert to the value', () => {
    const ax = createAxisMapper(0.02, 3000, 100, 0, { scale: 'log10' }, 5);
    expect(ax.domainMin).toBeCloseTo(0.01, 15);
    expect(ax.domainMax).toBeCloseTo(1e4, 9);
    // Six decades: every decade gets a tick, every second decade a label (thinning, by design).
    const decades = ax.ticks.filter((t) => Math.abs(Math.log10(t.value) - Math.round(Math.log10(t.value))) < 1e-12);
    expect(decades.map((t) => t.value)).toEqual([0.01, 0.1, 1, 10, 100, 1000, 10000]);
    const major = ax.ticks.filter((t) => t.major);
    expect(major.map((t) => t.label)).toEqual(['0.01', '1', '100', '10⁴']);
    for (const t of major) expect(parseLabel(t.label) / t.value).toBeCloseTo(1, 12);
    for (const t of ax.ticks) {
      const v = Math.pow(10, -2 + ((100 - t.positionMm) / 100) * 6);
      expect(v / t.value).toBeCloseTo(1, 9);
    }
    // minors at 2..9 × decade
    const minors = ax.ticks.filter((t) => !t.major).map((t) => t.value);
    expect(minors.slice(0, 8).map((v) => Number((v / 0.01).toPrecision(6)))).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('log2: majors at powers of two, labels match', () => {
    const ax = createAxisMapper(1, 64, 100, 0, { scale: 'log2' }, 5);
    for (const t of ax.ticks) {
      expect(Math.log2(t.value) % 1).toBe(0);
      expect(parseLabel(t.label)).toBe(t.value);
    }
  });

  it('log10 axis: values ≤ 0 are pinned 6 decades below the axis minimum (drawn off-axis, not dropped)', () => {
    const ax = createAxisMapper(1, 1000, 100, 0, { scale: 'log10' }, 5);
    // 3-decade axis on 100 mm: 0 and -5 both map to 100 + 2*100 = 300 mm (two plot-heights below the x axis).
    expect(ax.toMm(0)).toBeCloseTo(300, 9);
    expect(ax.toMm(-5)).toBeCloseTo(300, 9);
  });
});

describe('Column graph on a log10 Y axis', () => {
  function nodesIn(doc: SceneDocument, layerId: string): SceneNode[] {
    const out: SceneNode[] = [];
    const walk = (n: SceneNode) => {
      out.push(n);
      if (n.kind === 'group') n.children.forEach(walk);
    };
    for (const l of doc.layers) if (l.id === layerId) l.nodes.forEach(walk);
    return out;
  }

  it('mean ± SD on a log axis — the lower SD end ≤ 0 is not drawn below the plot area', () => {
    // Values 10, 100, 1000: mean 370, SD 547.0 -> mean − SD = −177 (cannot be shown on a log axis).
    const doc = buildPlotScene(
      {
        ...createDefaultPlotSpec({ id: 'p', name: 'P', kind: 'column', sourceId: 't' }),
        yAxis: { title: 'Y', scale: 'log10', showGrid: false },
      },
      { id: 't', name: 'T', kind: 'column', exclusions: [], columns: [{ id: 'a', name: 'A', values: [10, 100, 1000] }] },
      [],
    );
    const box = doc.metadata?.plotBoxMm as { y: number; height: number };
    const bottom = box.y + box.height;
    const ys = nodesIn(doc, 'error-bars').flatMap((n) => (n.kind === 'line' ? [n.y1, n.y2] : []));
    // Observed: the SD stem runs to toMm(domainMin*1e-6), i.e. far below the x axis (column graphs are not clipped).
    expect(Math.max(...ys)).toBeLessThanOrEqual(bottom + 1e-6);
  });
});
