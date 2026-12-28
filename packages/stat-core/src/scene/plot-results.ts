import type { AnalysisNode, AnalysisResult, PlotSpec } from '../schema/types.js';

/**
 * The analyses linked to a graph by hand, less any that read other data than the graph does.
 * An analysis pointed at another table keeps its place in the list of every graph it was on;
 * drawing it there would put that table's curve or P value over this graph's points.
 */
export function linkedAnalysisIds(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId'>[],
): string[] {
  return plot.analysisIds.filter((id) => {
    const analysis = analyses.find((a) => a.id === id);
    return !analysis || analysis.sourceId === plot.sourceId;
  });
}

/**
 * Which analyses a graph draws (fitted curves, significance brackets, ...). One rule for the
 * graph view, figure panels, previews and every export, so a fit never shows in one and not the
 * other: the analyses linked to the graph, or, when none are linked, every enabled analysis of
 * the graph's data. A graph that keeps its own analyses (`ownAnalyses`) draws only its links.
 * Either way only analyses of the graph's own data (see {@link linkedAnalysisIds}).
 */
export function plotAnalysisIds(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId' | 'ownAnalyses'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
): string[] {
  if (plot.analysisIds.length > 0 || plot.ownAnalyses) return linkedAnalysisIds(plot, analyses);
  return analyses.filter((a) => a.sourceId === plot.sourceId && a.enabled !== false).map((a) => a.id);
}

/** A graph's link to an analysis that reads other data than the graph. */
export interface StrayAnalysisLink {
  plotId: string;
  analysisId: string;
}

/**
 * Takes every analysis that reads other data off the graphs it is linked to, for good: used when
 * an analysis is pointed at another table, and when a project opens. Brackets and notes that
 * took their text from such an analysis keep the text and lose the tie. A graph that lost a link
 * keeps its own list from then on (`ownAnalyses`), so an emptied list does not turn into "every
 * analysis of its data". Returns the same workspace when there was nothing to take off.
 */
export function unlinkAnalysesOfOtherData<W extends { plots: PlotSpec[]; analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId'>[] }>(
  workspace: W,
): { workspace: W; unlinked: StrayAnalysisLink[] } {
  const sourceOf = new Map(workspace.analyses.map((a) => [a.id, a.sourceId]));
  const stray = (plot: PlotSpec, id: string | undefined) =>
    id !== undefined && sourceOf.has(id) && sourceOf.get(id) !== plot.sourceId;
  const unlinked: StrayAnalysisLink[] = [];
  let changed = false;
  const plots = workspace.plots.map((plot) => {
    const gone = plot.analysisIds.filter((id) => stray(plot, id));
    const tied =
      plot.brackets.some((b) => stray(plot, b.sourceAnalysisId)) ||
      plot.annotations.some((n) => stray(plot, n.sourceAnalysisId));
    if (gone.length === 0 && !tied) return plot;
    changed = true;
    for (const analysisId of gone) unlinked.push({ plotId: plot.id, analysisId });
    return {
      ...plot,
      ...(gone.length > 0 ? { analysisIds: plot.analysisIds.filter((id) => !stray(plot, id)), ownAnalyses: true } : {}),
      brackets: plot.brackets.map((b) => (stray(plot, b.sourceAnalysisId) ? { ...b, sourceAnalysisId: undefined } : b)),
      annotations: plot.annotations.map((n) => (stray(plot, n.sourceAnalysisId) ? { ...n, sourceAnalysisId: undefined } : n)),
    };
  });
  return changed ? { workspace: { ...workspace, plots }, unlinked } : { workspace, unlinked };
}

/** The computed results of {@link plotAnalysisIds}, in order, skipping any not computed yet. */
export function plotResults(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId' | 'ownAnalyses'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
  results: Readonly<Record<string, AnalysisResult | undefined>> | undefined,
): AnalysisResult[] {
  const out: AnalysisResult[] = [];
  for (const id of plotAnalysisIds(plot, analyses)) {
    const r = results?.[id];
    if (r) out.push(r);
  }
  return out;
}

/**
 * The analysis ids a graph should store once `analysisId` is linked to it explicitly. A graph
 * with no links shows every analysis of its data; linking one would hide the others, so those
 * are written in first and the graph keeps showing what it showed before, plus the new one.
 */
export function linkAnalysisToPlot(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId' | 'ownAnalyses'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
  analysisId: string,
): string[] {
  const current = plotAnalysisIds(plot, analyses);
  return current.includes(analysisId) ? current : [...current, analysisId];
}

/**
 * A graph and its duplicate. Both draw what the graph drew until now, and from here on each
 * keeps its own analyses: a test run for the groups one of them shows is not drawn on the other.
 */
export function duplicatePlot<P extends PlotSpec>(
  plot: P,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
  copy: { id: string; name: string },
): { original: P; copy: P } {
  const analysisIds = plotAnalysisIds(plot, analyses);
  const original: P = { ...plot, analysisIds, ownAnalyses: true };
  return { original, copy: { ...(JSON.parse(JSON.stringify(original)) as P), id: copy.id, name: copy.name } };
}
