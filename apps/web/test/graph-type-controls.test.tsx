import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultPlotSpec, type MultipleVariablesTable, type NestedTable, type PlotSpec, type XYTable } from '@sigcurve/stat-core';
import { HeatmapControls } from '../src/components/inspector/HeatmapControls';
import { plotOptionProfile } from '../src/store/plotOptions';

const noop = () => {};

const deTable: MultipleVariablesTable = {
  id: 't1',
  name: 'DE',
  kind: 'multiple_variables',
  exclusions: [],
  columns: [
    { id: 'gene', name: 'Gene', kind: 'id', values: ['Fos', 'Arc'] },
    { id: 'fc', name: 'log2FoldChange', kind: 'numeric', values: [2, -1.5] },
    { id: 'p', name: 'padj', kind: 'numeric', values: [0.001, 0.02] },
  ],
};

const msTable: XYTable = {
  id: 't2',
  name: 'MS',
  kind: 'xy',
  xFormat: 'numbers',
  xValues: [100, 200],
  subcolumnFormat: 'replicates',
  subcolumnCount: 1,
  exclusions: [],
  series: [{ id: 's', name: 'Intensity', subcolumns: [[1, 2]] }],
};

function plot(kind: PlotSpec['kind'], patch: Partial<PlotSpec> = {}): PlotSpec {
  return { ...createDefaultPlotSpec({ id: 'p1', name: 'Graph', sourceId: 't1', kind }), ...patch };
}

describe('Draw as: graph types for the table', () => {
  it('offers the types that fit the table, keeping Graph and Heatmap', () => {
    const html = renderToStaticMarkup(<HeatmapControls plot={plot('column')} table={deTable} onPlot={noop} />);
    for (const t of ['graph', 'heatmap', 'volcano', 'raster']) expect(html).toContain(`data-testid="draw-as-${t}"`);
    expect(html).not.toContain('draw-as-forest'); // needs a third number column
    expect(html).not.toContain('draw-as-spectrum'); // XY tables only
    expect(html).toMatch(/aria-pressed="true"[^>]*data-testid="draw-as-graph"/);
    const ms = renderToStaticMarkup(<HeatmapControls plot={plot('xy')} table={msTable} onPlot={noop} />);
    expect(ms).toContain('data-testid="draw-as-spectrum"');
  });

  it('shows nothing for tables with only their own graph', () => {
    const nested: NestedTable = { id: 't3', name: 'N', kind: 'nested', exclusions: [], groups: [] } as unknown as NestedTable;
    expect(renderToStaticMarkup(<HeatmapControls plot={plot('column')} table={nested} onPlot={noop} />)).toBe('');
  });

  it('shows the settings of the chosen type', () => {
    const v = renderToStaticMarkup(<HeatmapControls plot={plot('volcano')} table={deTable} onPlot={noop} />);
    expect(v).toMatch(/aria-pressed="true"[^>]*data-testid="draw-as-volcano"/);
    expect(v).toContain('data-testid="volcano-controls"');
    expect(v).toContain('data-testid="volcano-fc-column"');
    expect(v).toMatch(/<option value="fc" selected="">log2FoldChange/);
    expect(v).toMatch(/<option value="p" selected="">padj/);
    expect(v).toContain('data-testid="volcano-p-threshold"');
    expect(v).not.toContain('heatmap-colours');
    const r = renderToStaticMarkup(<HeatmapControls plot={plot('raster', { raster: { stimulus: { start: 0, end: 1 } } })} table={deTable} onPlot={noop} />);
    expect(r).toContain('data-testid="raster-sort"');
    expect(r).toContain('data-testid="raster-stimulus-start"');
    const s = renderToStaticMarkup(<HeatmapControls plot={plot('spectrum')} table={msTable} onPlot={noop} />);
    expect(s).toContain('data-testid="spectrum-label-top"');
    expect(s).toContain('data-testid="spectrum-x-min"');
  });

  it('offers clustering on table heatmaps', () => {
    const h = renderToStaticMarkup(<HeatmapControls plot={plot('heatmap', { heatmap: { values: 'table' } })} table={deTable} onPlot={noop} />);
    expect(h).toContain('data-testid="heatmap-cluster"');
    expect(h).not.toContain('data-testid="heatmap-distance"');
    const c = renderToStaticMarkup(<HeatmapControls plot={plot('heatmap', { heatmap: { values: 'table', cluster: 'rows' } })} table={deTable} onPlot={noop} />);
    expect(c).toContain('data-testid="heatmap-distance"');
  });

  it('hides graph-only options for the new types', () => {
    for (const kind of ['volcano', 'forest', 'spectrum', 'raster'] as const) {
      expect(plotOptionProfile(plot(kind), deTable).family).toBe('other');
    }
  });
});
