import { describe, expect, it } from 'vitest';
import {
  createDefaultPlotSpec,
  linkedAnalysisIds,
  plotAnalysisIds,
  plotResults,
  unlinkAnalysesOfOtherData,
  type AnalysisResult,
  type PlotSpec,
} from '../src/index.js';

/** A graph of table A with the given links; brackets may take their text from an analysis. */
function graph(id: string, sourceId: string, analysisIds: string[], tiedTo: string[] = []): PlotSpec {
  return {
    ...createDefaultPlotSpec({ id, name: `Graph ${id}`, sourceId, kind: 'xy', representation: 'xy_scatter' }),
    analysisIds,
    brackets: tiedTo.map((sourceAnalysisId, i) => ({ id: `b${i}`, groupA: 'x', groupB: 'y', label: 'P = 0.012', sourceAnalysisId })) as never,
  };
}

const fitOnA = { id: 'fit', sourceId: 'tbl-a', enabled: true };
const fitOnB = { ...fitOnA, sourceId: 'tbl-b' };
const testOnA = { id: 'ttest', sourceId: 'tbl-a', enabled: true };

describe('a graph draws only analyses of its own data', () => {
  it('draws a linked fit while the fit reads the graph\'s table', () => {
    expect(plotAnalysisIds(graph('a', 'tbl-a', ['fit']), [fitOnA, testOnA])).toEqual(['fit']);
  });

  it('stops drawing a linked fit once the fit reads another table, and does not draw every analysis instead', () => {
    const plot = graph('a', 'tbl-a', ['fit']);
    expect(plotAnalysisIds(plot, [fitOnB, testOnA])).toEqual([]);
    expect(linkedAnalysisIds(plot, [fitOnB, testOnA])).toEqual([]);
    const results = { fit: { kind: 'nonlinear_regression' }, ttest: { kind: 'two_sample_test' } } as unknown as Record<string, AnalysisResult>;
    expect(plotResults(plot, [fitOnB, testOnA], results)).toEqual([]);
    expect(plotResults(plot, [fitOnA, testOnA], results)).toEqual([results.fit]);
  });

  it('keeps a link whose analysis is not in the list it is given', () => {
    expect(plotAnalysisIds(graph('a', 'tbl-a', ['elsewhere']), [fitOnA])).toEqual(['elsewhere']);
  });

  it('still draws every enabled analysis of its data when nothing is linked by hand', () => {
    expect(plotAnalysisIds(graph('a', 'tbl-a', []), [fitOnA, { ...fitOnB, id: 'other' }, { ...testOnA, enabled: false }])).toEqual(['fit']);
  });
});

describe('pointing an analysis at other data', () => {
  it('takes it off the graphs of the earlier data, with the brackets tied to it, and leaves the rest', () => {
    const a = graph('a', 'tbl-a', ['fit', 'ttest'], ['fit', 'ttest']);
    const b = graph('b', 'tbl-b', []);
    const before = { plots: [a, b], analyses: [fitOnB, testOnA] };
    const { workspace, unlinked } = unlinkAnalysesOfOtherData(before);

    expect(unlinked).toEqual([{ plotId: 'a', analysisId: 'fit' }]);
    expect(workspace.plots[0]!.analysisIds).toEqual(['ttest']);
    expect(workspace.plots[0]!.ownAnalyses).toBe(true);
    // The bracket keeps its text; only its tie to the moved analysis goes.
    expect(workspace.plots[0]!.brackets.map((br) => [br.label, br.sourceAnalysisId])).toEqual([
      ['P = 0.012', undefined],
      ['P = 0.012', 'ttest'],
    ]);
    expect(workspace.plots[1]).toBe(b);
    expect(before.plots[0]).toBe(a);
    expect(a.analysisIds).toEqual(['fit', 'ttest']);
  });

  it('leaves a graph that lost its only link drawing nothing, not every analysis of its data', () => {
    const { workspace } = unlinkAnalysesOfOtherData({ plots: [graph('a', 'tbl-a', ['fit'])], analyses: [fitOnB, testOnA] });
    expect(workspace.plots[0]!.analysisIds).toEqual([]);
    expect(plotAnalysisIds(workspace.plots[0]!, [fitOnB, testOnA])).toEqual([]);
  });

  it('returns the same project when every link is sound', () => {
    const sound = { plots: [graph('a', 'tbl-a', ['fit'], ['fit']), graph('b', 'tbl-b', [])], analyses: [fitOnA, testOnA] };
    const out = unlinkAnalysesOfOtherData(sound);
    expect(out.workspace).toBe(sound);
    expect(out.unlinked).toEqual([]);
  });
});
