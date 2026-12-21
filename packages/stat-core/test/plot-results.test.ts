import { describe, expect, it } from 'vitest';
import { linkAnalysisToPlot, plotAnalysisIds, plotResults } from '../src/scene/plot-results.js';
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
