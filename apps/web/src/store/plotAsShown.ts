/**
 * A graph as the figure that shows it writes it: in the font and the text size of that figure, unless the
 * graph has its own. The page of a graph draws it so, and a graph saved or copied on its own leaves so, which
 * keeps the graph the same wherever it is looked at. A graph in no figure is as it is.
 */
import { useMemo } from 'react';
import { figureOfPlot, plotInFigure, type PlotSpec } from '@sigcurve/stat-core';
import { useStudio } from './workspaceStore';

export function usePlotAsShown(plot: PlotSpec): PlotSpec {
  const s = useStudio();
  const figure = figureOfPlot(s.workspace.layouts, plot.id);
  const fontFamily = figure?.fontFamily;
  const fontSizePt = figure?.fontSizePt;
  return useMemo(() => plotInFigure({ fontFamily, fontSizePt }, plot), [plot, fontFamily, fontSizePt]);
}
