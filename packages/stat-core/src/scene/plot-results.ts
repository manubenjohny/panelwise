import type { AnalysisNode, AnalysisResult, PlotSpec } from '../schema/types.js';

/**
 * Which analyses a graph draws (fitted curves, significance brackets, ...). One rule for the
 * graph view, figure panels, previews and every export, so a fit never shows in one and not the
 * other: the analyses linked to the graph, or, when none are linked, every enabled analysis of
 * the graph's data.
 */
export function plotAnalysisIds(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
): string[] {
  if (plot.analysisIds.length > 0) return [...plot.analysisIds];
  return analyses.filter((a) => a.sourceId === plot.sourceId && a.enabled !== false).map((a) => a.id);
}

/** The computed results of {@link plotAnalysisIds}, in order, skipping any not computed yet. */
export function plotResults(
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId'>,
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
  plot: Pick<PlotSpec, 'analysisIds' | 'sourceId'>,
  analyses: readonly Pick<AnalysisNode, 'id' | 'sourceId' | 'enabled'>[],
  analysisId: string,
): string[] {
  const current = plotAnalysisIds(plot, analyses);
  return current.includes(analysisId) ? current : [...current, analysisId];
}
