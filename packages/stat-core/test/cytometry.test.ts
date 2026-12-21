import { describe, expect, it } from 'vitest';
import {
  buildCytometryPlotScene,
  buildPlotScene,
  createCytometryPlotSpec,
  createCytometrySet,
  createEmptyWorkspace,
  cytometryAxisRange,
  cytometryAxisTransform,
  cytometryChannelSummary,
  cytometryColumns,
  cytometryGateStats,
  cytometrySubsampleIndices,
  cytometryTicks,
  defaultCytometryScale,
  formatGatePercent,
  renderSceneToSvg,
  renderWorkspaceGraph,
  type CytometryPlotOptions,
  type CytometrySet,
  type DataTable,
  type SceneNode,
} from '../src/index.js';

function grid(): CytometrySet {
  // 10 × 10 events on a grid: x = 0..900, y = 0..900 (steps of 100); CD4 = x − 200.
  const xs: number[] = [];
  const ys: number[] = [];
  const cd4: number[] = [];
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 10; j++) {
      xs.push(i * 100);
      ys.push(j * 100);
      cd4.push(i * 100 - 200);
    }
  }
  return createCytometrySet({
    id: 'set-1',
    name: 'Grid',
    fileName: 'grid.fcs',
    channels: [{ name: 'FSC-A' }, { name: 'SSC-A' }, { name: 'BV421-A', label: 'CD4' }],
    columns: [xs, ys, cd4],
  });
}

function allNodes(nodes: readonly SceneNode[]): SceneNode[] {
  return nodes.flatMap((n) => (n.kind === 'group' ? [n, ...allNodes(n.children)] : [n]));
}

describe('cytometry events', () => {
  it('stores events column-major as Float32 and reads them back', () => {
    const set = grid();
    expect(set.keptEvents).toBe(100);
    expect(set.eventCount).toBe(100);
    const cols = cytometryColumns(set);
    expect(cols).toHaveLength(3);
    expect(cols[0]![15]).toBe(100);
    expect(cols[1]![15]).toBe(500);
    expect(cols[2]![15]).toBe(-100);
  });

  it('keeps a deterministic, ordered subsample of large files', () => {
    const a = cytometrySubsampleIndices(1000, 100);
    const b = cytometrySubsampleIndices(1000, 100);
    expect(a.length).toBe(100);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).toEqual([...a].sort((x, y) => x - y));
    expect(new Set(a).size).toBe(100);
    expect(a[a.length - 1]).toBeLessThan(1000);
    // Spread over the whole file, not just the start.
    expect(a[a.length - 1]!).toBeGreaterThan(800);
    expect(Array.from(cytometrySubsampleIndices(5, 10))).toEqual([0, 1, 2, 3, 4]);

    const big = createCytometrySet({
      name: 'Big',
      fileName: 'big.fcs',
      channels: [{ name: 'FSC-A' }],
      columns: [Array.from({ length: 1000 }, (_, i) => i)],
      maxEvents: 100,
    });
    expect(big.keptEvents).toBe(100);
    expect(big.eventCount).toBe(1000);
    expect(Array.from(cytometryColumns(big)[0]!)).toEqual(Array.from(a));
  });

  it('starts a graph on forward against side scatter with sensible scales', () => {
    const plot = createCytometryPlotSpec(grid());
    expect(plot.kind).toBe('cytometry');
    expect(plot.cytometry?.x).toEqual({ channel: 'FSC-A', scale: 'linear' });
    expect(plot.cytometry?.y).toEqual({ channel: 'SSC-A', scale: 'linear' });
    expect(defaultCytometryScale('BV421-A')).toBe('arcsinh');
    expect(defaultCytometryScale('Time')).toBe('linear');
  });
});

describe('cytometry scales', () => {
  it('arcsinh is linear near zero and logarithmic far out, and inverts', () => {
    const tr = cytometryAxisTransform({ channel: 'PE-A', scale: 'arcsinh', cofactor: 150 });
    expect(tr.fwd(0)).toBe(0);
    expect(tr.fwd(-300)).toBeCloseTo(-tr.fwd(300), 12);
    expect(tr.inv(tr.fwd(12345))).toBeCloseTo(12345, 6);
    expect(tr.fwd(1e5) - tr.fwd(1e4)).toBeCloseTo(Math.log(10), 2);
  });

  it('log ticks are decades with minor ticks; arcsinh ticks include 0 and powers of ten', () => {
    const log = cytometryAxisTransform({ channel: 'PE-A', scale: 'log' });
    const lt = cytometryTicks(log, 1, 5);
    expect(lt.filter((t) => t.major).map((t) => t.label)).toEqual(['10¹', '10²', '10³', '10⁴', '10⁵']);
    expect(lt.some((t) => !t.major && Math.abs(t.value - 200) < 1e-9)).toBe(true);
    const as = cytometryAxisTransform({ channel: 'PE-A', scale: 'arcsinh', cofactor: 150 });
    const at = cytometryTicks(as, as.fwd(-1000), as.fwd(2e5));
    const labels = at.filter((t) => t.major).map((t) => t.label);
    expect(labels).toContain('0');
    expect(labels).toContain('10³');
    expect(labels).toContain('10⁵');
    expect(labels).toContain('−10³');
  });

  it('axis limits come from the data unless set', () => {
    const values = Float32Array.from({ length: 1000 }, (_, i) => i * 10);
    const auto = cytometryAxisRange(values, { channel: 'FSC-A', scale: 'linear' });
    expect(auto.min).toBe(0);
    expect(auto.max).toBeGreaterThan(9900);
    const set = cytometryAxisRange(values, { channel: 'FSC-A', scale: 'linear', min: 100, max: 5000 });
    expect(set.min).toBe(100);
    expect(set.max).toBe(5000);
  });
});

describe('cytometry gates', () => {
  const set = grid();
  const base: CytometryPlotOptions = { mode: 'density', x: { channel: 'FSC-A', scale: 'linear' }, y: { channel: 'SSC-A', scale: 'linear' } };

  it('counts events in rectangles, polygons, quadrants and intervals', () => {
    const stats = cytometryGateStats(set, {
      ...base,
      gates: [
        { id: 'r', name: 'Live', kind: 'rectangle', points: [[250, 250], [650, 950]] },
        { id: 'p', name: 'Tri', kind: 'polygon', points: [[-50, -50], [950, -50], [-50, 950]] },
        { id: 'q', name: 'CD4/CD8', kind: 'quadrant', points: [[450, 450]] },
        { id: 'i', name: 'Mid', kind: 'interval', points: [[150, 350]] },
      ],
    });
    const by = (name: string) => stats.find((s) => s.name === name)!;
    // x ∈ {300..600} (4 values) × y ∈ {300..900} (7 values)
    expect(by('Live').count).toBe(28);
    expect(by('Live').total).toBe(100);
    expect(by('Live').percent).toBeCloseTo(28, 10);
    // Strictly below the hypotenuse x + y = 900: i + j ≤ 8, 45 events.
    expect(by('Tri').count).toBe(45);
    // Quadrants: upper-left, upper-right, lower-right, lower-left; 5 × 5 each.
    expect(stats.filter((s) => s.gateId === 'q').map((s) => [s.region, s.count])).toEqual([
      ['Q1', 25],
      ['Q2', 25],
      ['Q3', 25],
      ['Q4', 25],
    ]);
    expect(by('Mid').count).toBe(20);
  });

  it('tests polygons in the displayed scale', () => {
    // On arcsinh axes the same data-unit vertices enclose a different set of events than on linear ones.
    const tri: CytometryPlotOptions['gates'] = [{ id: 'p', name: 'Tri', kind: 'polygon', points: [[1, 1], [900, 1], [1, 900]] }];
    const lin = cytometryGateStats(set, { ...base, gates: tri })[0]!.count;
    const asinh = cytometryGateStats(set, {
      ...base,
      x: { channel: 'FSC-A', scale: 'arcsinh', cofactor: 10 },
      y: { channel: 'SSC-A', scale: 'arcsinh', cofactor: 10 },
      gates: tri,
    })[0]!.count;
    expect(lin).not.toBe(asinh);
  });

  it('histograms use interval and rectangle gates along x only', () => {
    const stats = cytometryGateStats(set, {
      mode: 'histogram',
      x: { channel: 'BV421-A', scale: 'arcsinh' },
      gates: [
        { id: 'i', name: 'CD4+', kind: 'interval', points: [[50, 1e6]] },
        { id: 'q', name: 'Quad', kind: 'quadrant', points: [[0, 0]] },
      ],
    });
    expect(stats).toHaveLength(1);
    expect(stats[0]!.count).toBe(70); // CD4 = 100..700
    expect(formatGatePercent(stats[0]!.percent)).toBe('70.0%');
    expect(formatGatePercent(0.01)).toBe('<0.1%');
  });

  it('summarises every channel', () => {
    const sum = cytometryChannelSummary(set);
    expect(sum[2]).toMatchObject({ name: 'BV421-A', label: 'CD4', n: 100, min: -200, max: 700, median: 250, mean: 250 });
  });
});

describe('cytometry graph scene', () => {
  const set = grid();
  const plotOf = (cytometry: CytometryPlotOptions) => ({ ...createCytometryPlotSpec(set, { id: 'plot-1' }), cytometry });

  it('draws a density plot as one lossless picture with framed axes and labelled gates', () => {
    const spec = plotOf({
      mode: 'density',
      x: { channel: 'FSC-A', scale: 'linear' },
      y: { channel: 'SSC-A', scale: 'linear' },
      gates: [{ id: 'r', name: 'Live', kind: 'rectangle', points: [[250, 250], [650, 950]] }],
    });
    const doc = buildCytometryPlotScene({ set, spec });
    const nodes = allNodes(doc.layers.flatMap((l) => l.nodes));
    const img = nodes.find((n) => n.kind === 'image');
    expect(img && img.kind === 'image' && img.href.startsWith('data:image/png;base64,')).toBe(true);
    expect(img && img.kind === 'image' && img.dataAttr?.role).toBe('cytometry-density');
    const gate = nodes.find((n) => n.kind === 'rect' && n.dataAttr?.role === 'cytometry-gate');
    expect(gate && gate.kind === 'rect' && gate.strokeWidth).toBeCloseTo(0.75 * (25.4 / 72), 6);
    const label = nodes.find((n) => n.kind === 'text' && n.dataAttr?.role === 'cytometry-gate-label');
    expect(label && label.kind === 'text' && label.text).toBe('Live 28.0%');
    const titles = nodes.filter((n) => n.kind === 'text' && /cytometry-[xy]-title/.test(n.dataAttr?.role ?? '')).map((n) => (n.kind === 'text' ? n.text : ''));
    expect(titles).toEqual(['FSC-A', 'SSC-A']);
    expect(renderSceneToSvg(doc)).toContain('Live 28.0%');
  });

  it('draws few events as vector dots, many as a picture', () => {
    const few = buildCytometryPlotScene({ set, spec: plotOf({ mode: 'dot', x: { channel: 'FSC-A' }, y: { channel: 'SSC-A' } }) });
    expect(allNodes(few.layers.flatMap((l) => l.nodes)).filter((n) => n.kind === 'circle')).toHaveLength(100);
    const many = createCytometrySet({
      name: 'Many',
      fileName: 'many.fcs',
      channels: [{ name: 'FSC-A' }, { name: 'SSC-A' }],
      columns: [Array.from({ length: 5000 }, (_, i) => i % 97), Array.from({ length: 5000 }, (_, i) => (i * 7) % 89)],
    });
    const doc = buildCytometryPlotScene({ set: many, spec: { ...createCytometryPlotSpec(many), cytometry: { mode: 'dot', x: { channel: 'FSC-A' }, y: { channel: 'SSC-A' } } } });
    const nodes = allNodes(doc.layers.flatMap((l) => l.nodes));
    expect(nodes.filter((n) => n.kind === 'circle')).toHaveLength(0);
    expect(nodes.some((n) => n.kind === 'image' && n.dataAttr?.role === 'cytometry-dots')).toBe(true);
  });

  it('draws a histogram as a filled outline with counts or percent of max', () => {
    const doc = buildCytometryPlotScene({
      set,
      spec: plotOf({ mode: 'histogram', x: { channel: 'BV421-A', scale: 'arcsinh' }, histogramY: 'percent_max', gates: [{ id: 'i', name: 'CD4+', kind: 'interval', points: [[50, 1e6]] }] }),
    });
    const nodes = allNodes(doc.layers.flatMap((l) => l.nodes));
    expect(nodes.some((n) => n.kind === 'polygon' && n.dataAttr?.role === 'cytometry-histogram')).toBe(true);
    const yTitle = nodes.find((n) => n.kind === 'text' && n.dataAttr?.role === 'cytometry-y-title');
    expect(yTitle && yTitle.kind === 'text' && yTitle.text).toBe('% of max');
    const xTitle = nodes.find((n) => n.kind === 'text' && n.dataAttr?.role === 'cytometry-x-title');
    expect(xTitle && xTitle.kind === 'text' && xTitle.text).toBe('CD4 (BV421-A)');
    expect(nodes.some((n) => n.kind === 'text' && n.text === 'CD4+ 70.0%')).toBe(true);
  });

  it('is reached through buildPlotScene and figure panels', () => {
    const spec = plotOf({ mode: 'density', x: { channel: 'FSC-A' }, y: { channel: 'SSC-A' } });
    const dummy = { id: 't', name: 't', kind: 'column', columns: [], exclusions: [] } as unknown as DataTable;
    const viaDispatch = buildPlotScene(spec, dummy, [], { cytometrySet: set });
    expect(allNodes(viaDispatch.layers.flatMap((l) => l.nodes)).some((n) => n.kind === 'image')).toBe(true);
    const ws = { ...createEmptyWorkspace(), cytometrySets: [set], plots: [spec] };
    const panel = renderWorkspaceGraph(ws, spec, 40, 40);
    expect(panel?.widthMm).toBe(40);
    expect(renderWorkspaceGraph({ ...ws, cytometrySets: [] }, spec, 40, 40)).toBeNull();
  });
});
