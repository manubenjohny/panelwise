import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultPlotSpec, graphSeries, type PlotSpec } from '@sigcurve/stat-core';
import { DataSetsControls } from '../src/components/inspector/DataSetsControls';
import { LegendPlaceControls, NestedOptions, SurvivalOptions } from '../src/components/inspector/GraphLookControls';
import { plotOptionProfile } from '../src/store/plotOptions';
import { applyPlotStylePatch, extractPlotStyle } from '../src/store/workspaceStore';
import { graphSamples } from '../../../packages/stat-core/test/support/graph-samples';

const samples = graphSamples();
const noop = () => {};
function list(name: string, patch: Partial<PlotSpec> = {}): string {
  const g = samples[name]!;
  const plot = { ...g.plot, ...patch };
  return renderToStaticMarkup(<DataSetsControls plot={plot} table={g.table} results={g.results} palette={['#0072B2', '#D55E00', '#009E73']} onPlot={noop} />);
}
const names = (html: string) => [...html.matchAll(/class="sc-dataset-name"[^>]*><span>([^<]*)/g)].map((m) => m[1]);

describe('the list of data sets', () => {
  it('lists the data sets of every graph that has some, in the order of the graph', () => {
    for (const [name, g] of Object.entries(samples)) {
      const sets = graphSeries(g.plot, g.table, g.results);
      expect(names(list(name)), name).toEqual(sets.map((s) => s.name));
    }
    expect(names(list('column, bar_only', { seriesOrder: ['d', 'a', 'b'] }))).toEqual(['Gd', 'Ga', 'Gb']);
  });

  it('shows a name given on the graph, and what is hidden', () => {
    const html = list('column, bar_only', { seriesStyles: [{ seriesId: 'a', label: 'Wild type' }, { seriesId: 'b', visible: false }] });
    expect(names(html)).toEqual(['Wild type', 'Gb', 'Gd']);
    expect(html).toMatch(/data-testid="series-visible-1" aria-pressed="false"/);
    expect(html).toContain('data-testid="series-show-all"');
    expect(list('column, bar_only')).not.toContain('series-show-all');
  });

  it('keeps the last shown data set from being hidden, and does not offer to hide a slice', () => {
    const html = list('column, bar_only', { seriesStyles: ['a', 'b'].map((seriesId) => ({ seriesId, visible: false })) });
    expect(html).toMatch(/data-testid="series-visible-2"[^>]*disabled=""/);
    expect(list('pie')).not.toContain('series-visible-0');
    expect(list('pie')).toContain('series-drag-0');
  });

  it('is empty for graphs without data sets of their own', () => {
    for (const name of ['volcano', 'heatmap', 'raster']) expect(names(list(name))).toEqual([]);
  });
});

describe('graph options', () => {
  it('offers bar, box and point styles only to graphs that draw them', () => {
    const family = (name: string) => plotOptionProfile(samples[name]!.plot, samples[name]!.table).family;
    for (const name of ['ROC', 'Q–Q', 'PCA', 'survival', 'contingency', 'pie', 'heatmap', 'volcano']) expect(family(name), name).toBe('other');
    for (const name of ['column, bar_only', 'grouped, bar_only', 'nested', 'columns of several variables']) expect(family(name), name).toBe('column');
    expect(family('XY')).toBe('xy');
  });

  it('ticks the legend frame where the graph draws one by itself', () => {
    const frame = (plot: PlotSpec) => /data-testid="legend-frame"[^>]*checked=""/.test(renderToStaticMarkup(<LegendPlaceControls plot={plot} corners onPlot={noop} />));
    expect(frame(samples.survival!.plot)).toBe(true);
    expect(frame(samples.XY!.plot)).toBe(false);
  });

  it('offers an automatic corner only where the graph looks for one', () => {
    const corners = (plot: PlotSpec) => renderToStaticMarkup(<LegendPlaceControls plot={plot} corners onPlot={noop} />);
    expect(corners(samples.PCA!.plot)).toContain('Automatic');
    expect(corners(samples.XY!.plot)).not.toContain('Automatic');
  });

  it('offers the P value and hazard ratio of a survival graph only once they exist', () => {
    const html = (on: boolean) => renderToStaticMarkup(<SurvivalOptions plot={samples.survival!.plot} compared={{ logRank: on, hazardRatio: on }} onPlot={noop} />);
    expect(html(true)).toContain('survival-showLogRankP');
    expect(html(false)).not.toContain('survival-showLogRankP');
    expect(html(false)).toContain('survival-showRiskTable');
  });

  it('names the experiments of a nested graph as its table does', () => {
    expect(renderToStaticMarkup(<NestedOptions plot={samples.nested!.plot} replicate="donor" onPlot={noop} />)).toContain('Join means of the same donor');
  });
});

describe('Style Copy', () => {
  const from = samples['column, bar_points_sd']!;
  const to = samples['grouped, bar_points_sd']!;

  it('takes bars, error bars and symbols to a graph with other groups, place by place', () => {
    const source: PlotSpec = {
      ...from.plot,
      barWidthPct: 80,
      errorBarWidthPt: 1.5,
      seriesStyles: [{ seriesId: 'b', barFill: 'open', errorBarColor: '#111111', color: '#aa0000', label: 'Name of b', visible: false }],
    };
    const table = { ...to.table, groups: (to.table as { groups: Array<{ id: string }> }).groups.map((g, i) => ({ ...g, id: `other-${i}` })) } as typeof to.table;
    const plot = applyPlotStylePatch(createDefaultPlotSpec({ id: 'p2', name: 'Other', kind: 'grouped', sourceId: table.id }), extractPlotStyle(source, from.table), table);
    expect(plot).toMatchObject({ barWidthPct: 80, errorBarWidthPt: 1.5 });
    // Names and visibility belong to the graph they were given on.
    expect(plot.seriesStyles.filter((st) => st.color)).toEqual([expect.objectContaining({ seriesId: 'other-1', barFill: 'open', errorBarColor: '#111111', color: '#aa0000' })]);
    expect(plot.seriesStyles.some((st) => st.label || st.visible === false)).toBe(false);
  });

  it('leaves data sets alone whose counterpart has no look of its own', () => {
    const own: PlotSpec = { ...to.plot, seriesStyles: [{ seriesId: 'a', color: '#00aa00' }] };
    expect(applyPlotStylePatch(own, extractPlotStyle(from.plot, from.table), to.table).seriesStyles).toEqual(own.seriesStyles);
  });
});
