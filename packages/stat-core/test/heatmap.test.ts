import { inflateRawSync, inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { createTracePlotSpec, createTraceSet } from '../src/traces/index.js';
import { createDefaultPlotSpec } from '../src/schema/index.js';
import {
  buildPlotScene,
  buildTracePlotScene,
  deflateRuns,
  encodeIndexedPng,
  heatmapColour,
  heatmapLimits,
  renderSceneToSvg,
  tableHeatmapMatrix,
  traceHeatmapOrder,
  zScoreMatrix,
  type SceneDocument,
  type SceneNode,
} from '../src/scene/index.js';
import { processTraceSet } from '../src/traces/processing.js';

function allNodes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const visit = (n: SceneNode) => {
    out.push(n);
    if (n.kind === 'group') n.children.forEach(visit);
  };
  doc.layers.forEach((l) => l.nodes.forEach(visit));
  return out;
}
const byRole = (doc: SceneDocument, role: string) => allNodes(doc).filter((n) => 'dataAttr' in n && n.dataAttr?.role === role);

/** Calcium-imaging-like field: cell k responds at 2 + k·0.5 s with amplitude 0.2 + 0.05·k. */
function imagingSet(cells = 24) {
  const dt = 0.1;
  const points = 300;
  const sweeps = Array.from({ length: cells }, (_, k) =>
    Float32Array.from({ length: points }, (_, i) => {
      const t = i * dt;
      const on = 2 + ((k * 7) % cells) * 0.5;
      return t >= on ? (0.2 + 0.05 * k) * Math.exp(-(t - on) / 1.5) : 0;
    }),
  );
  return createTraceSet({
    id: 'field',
    name: 'Field 1',
    modality: 'imaging',
    samplingInterval: dt,
    timeUnit: 's',
    channels: [{ name: 'ΔF/F₀', unit: '', sweeps }],
  });
}

describe('lossless heatmap image', () => {
  it('deflates runs so zlib reads back the same bytes', () => {
    const data = new Uint8Array(5000);
    for (let i = 0; i < data.length; i++) data[i] = i < 1200 ? (i * 37) % 251 : i < 3000 ? 7 : (i >> 4) % 3;
    const out = inflateRawSync(deflateRuns(data));
    expect(Buffer.compare(out, Buffer.from(data))).toBe(0);
    // Runs cost almost nothing.
    expect(deflateRuns(new Uint8Array(100000)).length).toBeLessThan(700);
  });

  it('writes an indexed PNG whose rows read back exactly, repeated rows included', () => {
    const palette = new Uint8Array(256 * 3).map((_, i) => i % 256);
    const rows = [Uint8Array.from([0, 1, 2, 3, 254]), Uint8Array.from([9, 9, 9, 9, 9])];
    const png = encodeIndexedPng(5, rows, [3, 2], palette);
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // Find IHDR and IDAT.
    const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
    let o = 8;
    let w = 0;
    let h = 0;
    const idat: Uint8Array[] = [];
    while (o < png.length) {
      const len = view.getUint32(o);
      const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
      const body = png.subarray(o + 8, o + 8 + len);
      if (type === 'IHDR') {
        w = new DataView(body.buffer, body.byteOffset).getUint32(0);
        h = new DataView(body.buffer, body.byteOffset).getUint32(4);
        expect(body[8]).toBe(8);
        expect(body[9]).toBe(3); // indexed colour
      }
      if (type === 'IDAT') idat.push(body);
      o += 12 + len;
    }
    expect([w, h]).toEqual([5, 5]);
    const raw = inflateSync(Buffer.concat(idat));
    // Undo the filters: none for a new row, up for a repeat.
    const pixels: number[][] = [];
    for (let y = 0; y < h; y++) {
      const f = raw[y * 6]!;
      const line = [...raw.subarray(y * 6 + 1, y * 6 + 6)];
      pixels.push(f === 2 ? line.map((v, x) => (v + pixels[y - 1]![x]!) & 255) : line);
    }
    expect(pixels).toEqual([
      [0, 1, 2, 3, 254],
      [0, 1, 2, 3, 254],
      [0, 1, 2, 3, 254],
      [9, 9, 9, 9, 9],
      [9, 9, 9, 9, 9],
    ]);
  });

  it('sets colour limits from the 1st–99th percentile, around zero for blue–white–red', () => {
    const vals = Array.from({ length: 1000 }, (_, i) => i / 10); // 0 … 99.9
    const lim = heatmapLimits(vals, 'viridis');
    expect(lim.min).toBeCloseTo(1, 0);
    expect(lim.max).toBeCloseTo(98.9, 0);
    const div = heatmapLimits([-0.2, 0.1, 0.5], 'blue_white_red');
    expect(div.min).toBeCloseTo(-div.max, 9);
    expect(heatmapLimits(vals, 'viridis', 0, 50)).toEqual({ min: 0, max: 50 });
    expect(heatmapColour('blue_white_red', 0.5)).toBe('#F7F7F7');
  });
});

describe('recording heatmap', () => {
  it('draws one row per cell with a colour bar and a time scale bar', () => {
    const set = imagingSet();
    const spec = { ...createTracePlotSpec(set), widthMm: 70, heightMm: 45 };
    spec.trace = { ...spec.trace!, display: 'heatmap' };
    const doc = buildTracePlotScene({ set, spec });
    const grid = byRole(doc, 'heatmap-grid');
    expect(grid).toHaveLength(1);
    const img = grid[0] as Extract<SceneNode, { kind: 'image' }>;
    expect(img.href.startsWith('data:image/png;base64,')).toBe(true);
    expect(img.pixelWidth).toBeLessThanOrEqual(300);
    expect(img.pixelHeight % 24).toBe(0); // every row the same number of pixels
    expect(byRole(doc, 'heatmap-colourbar')).toHaveLength(1);
    expect(byRole(doc, 'heatmap-colourbar-label').map((n) => (n as { text: string }).text)).toEqual(['ΔF/F₀']);
    // 24 cells do not fit as names at this height: numbered 1 and 24, titled "Cells".
    expect(byRole(doc, 'heatmap-row-number').map((n) => (n as { text: string }).text)).toEqual(['1', '24']);
    expect(byRole(doc, 'heatmap-row-title').map((n) => (n as { text: string }).text)).toEqual(['Cells']);
    expect(allNodes(doc).some((n) => n.id === 'trace-scalebar-x')).toBe(true);
    expect(allNodes(doc).some((n) => n.id === 'trace-scalebar-y')).toBe(false);
    // Everything stays inside the graph.
    const box = doc.metadata!.plotBoxMm!;
    expect(box.x + box.width).toBeLessThan(70);
    expect(renderSceneToSvg(doc)).toContain('<image');
  });

  it('sorts rows by when they respond, or by how strongly', () => {
    const set = imagingSet(6);
    const p = processTraceSet(set, {});
    const onset = (k: number) => 2 + ((k * 7) % 6) * 0.5;
    const byTime = traceHeatmapOrder(p.sweeps, 'peak_time', 0, 299);
    expect(byTime.map(onset)).toEqual([...byTime.map(onset)].sort((a, b) => a - b));
    const bySize = traceHeatmapOrder(p.sweeps, 'peak', 0, 299);
    expect(bySize).toEqual([5, 4, 3, 2, 1, 0]);
    expect(traceHeatmapOrder(p.sweeps, 'none', 0, 299)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('names a few rows, and takes the colour limits given', () => {
    const set = imagingSet(5);
    const spec = { ...createTracePlotSpec(set), widthMm: 70, heightMm: 45, axisStyle: 'axes' as const };
    spec.trace = { ...spec.trace!, display: 'heatmap', heatmap: { min: 0, max: 0.5, colourMap: 'magma' } };
    const doc = buildTracePlotScene({ set, spec });
    // "ROI" is written once, beside the rows, not in front of every number.
    expect(byRole(doc, 'heatmap-row-label').map((n) => (n as { text: string }).text)).toEqual(['1', '2', '3', '4', '5']);
    expect(byRole(doc, 'heatmap-row-title').map((n) => (n as { text: string }).text)).toEqual(['ROI']);
    const ticks = byRole(doc, 'heatmap-colourbar-tick').map((n) => (n as { text: string }).text);
    expect(ticks[0]).toBe('0.0');
    expect(ticks[ticks.length - 1]).toBe('0.5');
  });
});

describe('table heatmap', () => {
  const grouped = {
    id: 'g',
    name: 'Responses',
    kind: 'grouped' as const,
    exclusions: [],
    rowFactorName: 'Cell type',
    columnFactorName: 'Drug',
    yTitle: 'ΔF/F₀',
    rowLabels: ['PV', 'SST', 'VIP'],
    subcolumnFormat: 'replicates' as const,
    subcolumnCount: 2,
    groups: [
      { id: 'a', name: 'Vehicle', subcolumns: [[0.1, 0.2, 0.3], [0.3, 0.4, 0.5]] },
      { id: 'b', name: 'Muscimol', subcolumns: [[1.0, 2.0, 3.0], [1.2, 2.2, null]] },
    ],
  };

  it('averages replicates into one cell each, keeping the table’s rows and columns', () => {
    const m = tableHeatmapMatrix(grouped)!;
    expect(m.rowNames).toEqual(['PV', 'SST', 'VIP']);
    expect(m.colNames).toEqual(['Vehicle', 'Muscimol']);
    expect(m.values[0]![0]).toBeCloseTo(0.2, 9);
    expect(m.values[2]![1]).toBeCloseTo(3.0, 9); // the empty replicate is left out
    expect(m.rowTitle).toBe('Cell type');
    expect(m.valueTitle).toBe('ΔF/F₀');
  });

  it('leaves out excluded values', () => {
    const m = tableHeatmapMatrix({ ...grouped, exclusions: [{ id: 'x1', cellRef: { columnId: 'b', subcolumnIndex: 0, rowIndex: 2 }, active: true, source: 'manual', reason: 'test' } as never] })!;
    expect(Number.isNaN(m.values[2]![1]!)).toBe(true);
  });

  it('gives z-scores by row', () => {
    const z = zScoreMatrix([[1, 2, 3], [10, 10, 10]], 'rows');
    expect(z[0]).toEqual([-1, 0, 1]);
    expect(z[1]).toEqual([0, 0, 0]);
  });

  it('draws a cell per value, names rows and columns, writes values that fit, and a colour bar', () => {
    const spec = { ...createDefaultPlotSpec({ id: 'p', name: 'H', sourceId: 'g', kind: 'heatmap' }), widthMm: 80, heightMm: 50 };
    const doc = buildPlotScene(spec, grouped);
    expect(byRole(doc, 'heatmap-cell')).toHaveLength(6);
    expect(byRole(doc, 'heatmap-row-label').map((n) => (n as { text: string }).text)).toEqual(['PV', 'SST', 'VIP']);
    expect(byRole(doc, 'heatmap-col-label').map((n) => (n as { text: string }).text)).toEqual(['Vehicle', 'Muscimol']);
    expect(byRole(doc, 'heatmap-value')).toHaveLength(6);
    expect(byRole(doc, 'heatmap-colourbar-label').map((n) => (n as { text: string }).text)).toEqual(['ΔF/F₀']);
    // z-scores: blue–white–red by default, labelled as such.
    const z = buildPlotScene({ ...spec, heatmap: { scale: 'rows' } }, grouped);
    expect(byRole(z, 'heatmap-colourbar-label').map((n) => (n as { text: string }).text)).toEqual(['z-score']);
    // Turned on its side.
    const tr = buildPlotScene({ ...spec, heatmap: { transpose: true } }, grouped);
    expect(byRole(tr, 'heatmap-row-label').map((n) => (n as { text: string }).text)).toEqual(['Vehicle', 'Muscimol']);
  });
});
