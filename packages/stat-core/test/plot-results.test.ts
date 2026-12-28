import { describe, expect, it } from 'vitest';
import { duplicatePlot, linkAnalysisToPlot, plotAnalysisIds, plotResults } from '../src/scene/plot-results.js';
import { PlotSpecSchema, createDefaultPlotSpec } from '../src/index.js';
import type { AnalysisResult } from '../src/schema/types.js';

const analyses = [
  { id: 'fit', sourceId: 't1', enabled: true },
  { id: 'anova', sourceId: 't1', enabled: true },
  { id: 'off', sourceId: 't1', enabled: false },
  { id: 'other', sourceId: 't2', enabled: true },
];

describe('which analyses a graph draws', () => {
  it('uses the linked analyses when the graph has any', () => {
    expect(plotAnalysisIds({ analysisIds: ['anova'], sourceId: 't1' }, analyses)).toEqual(['anova']);
  });

  it('falls back to every enabled analysis of the graph data when none are linked', () => {
    expect(plotAnalysisIds({ analysisIds: [], sourceId: 't1' }, analyses)).toEqual(['fit', 'anova']);
  });

  it('returns computed results in order and skips ones not computed yet', () => {
    const fit = { kind: 'nonlinear_regression' } as unknown as AnalysisResult;
    expect(plotResults({ analysisIds: [], sourceId: 't1' }, analyses, { fit })).toEqual([fit]);
    expect(plotResults({ analysisIds: [], sourceId: 't1' }, analyses, undefined)).toEqual([]);
  });

  it('linking one analysis keeps the ones an unlinked graph already showed', () => {
    expect(linkAnalysisToPlot({ analysisIds: [], sourceId: 't1' }, analyses, 'other')).toEqual([
      'fit',
      'anova',
      'other',
    ]);
    expect(linkAnalysisToPlot({ analysisIds: ['fit'], sourceId: 't1' }, analyses, 'fit')).toEqual(['fit']);
  });
});

describe('a graph that keeps its own analyses', () => {
  it('draws only what is linked to it, also when that is nothing', () => {
    expect(plotAnalysisIds({ analysisIds: [], sourceId: 't1', ownAnalyses: true }, analyses)).toEqual([]);
    expect(plotAnalysisIds({ analysisIds: ['anova'], sourceId: 't1', ownAnalyses: true }, analyses)).toEqual(['anova']);
    expect(linkAnalysisToPlot({ analysisIds: [], sourceId: 't1', ownAnalyses: true }, analyses, 'fit')).toEqual(['fit']);
  });

  it('a duplicate starts with what the graph drew; afterwards neither picks up the other’s tests', () => {
    const graph = createDefaultPlotSpec({ id: 'g', name: 'Affinity', sourceId: 't1', kind: 'column' });
    const { original, copy } = duplicatePlot({ ...graph, seriesStyles: [{ seriesId: 'c3', visible: false }] }, analyses, { id: 'g2', name: 'Affinity (Copy)' });
    expect(copy).toMatchObject({ id: 'g2', name: 'Affinity (Copy)', sourceId: 't1', analysisIds: ['fit', 'anova'], ownAnalyses: true });
    expect(original).toMatchObject({ id: 'g', analysisIds: ['fit', 'anova'], ownAnalyses: true });
    // The copy shows the same groups, and is its own object: hiding a group in one leaves the other.
    expect(copy.seriesStyles).toEqual(original.seriesStyles);
    expect(copy.seriesStyles).not.toBe(original.seriesStyles);

    // A test run later on the same table, for the groups the copy shows.
    const later = [...analyses, { id: 'subset', sourceId: 't1', enabled: true }];
    const copyWithTest = { ...copy, analysisIds: linkAnalysisToPlot(copy, later, 'subset') };
    expect(plotAnalysisIds(copyWithTest, later)).toEqual(['fit', 'anova', 'subset']);
    expect(plotAnalysisIds(original, later)).toEqual(['fit', 'anova']);
  });

  it('a graph without analyses and its duplicate both start with none of their own', () => {
    const graph = createDefaultPlotSpec({ id: 'g', name: 'Affinity', sourceId: 't9', kind: 'column' });
    const { original, copy } = duplicatePlot(graph, analyses, { id: 'g2', name: 'Affinity (Copy)' });
    const later = [...analyses, { id: 'new', sourceId: 't9', enabled: true }];
    expect(plotAnalysisIds({ ...copy, analysisIds: ['new'] }, later)).toEqual(['new']);
    expect(plotAnalysisIds(original, later)).toEqual([]);
  });

  it('is read back from a saved project', () => {
    const graph = { ...createDefaultPlotSpec({ id: 'g', name: 'Affinity', sourceId: 't1', kind: 'column' }), ownAnalyses: true };
    expect(PlotSpecSchema.parse(graph).ownAnalyses).toBe(true);
    expect(PlotSpecSchema.parse({ ...graph, ownAnalyses: undefined }).ownAnalyses).toBeUndefined();
  });
});
