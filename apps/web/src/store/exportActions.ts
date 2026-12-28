import { exportReady } from './exportReady';
import { buildLayoutScene, buildPlotScene, buildTracePlotScene, plotResults, type LayoutSpec, type PlotSpec, type SceneDocument } from '@sigcurve/stat-core';
import { buildCytometryPlotScene } from '@sigcurve/stat-core';
import { downloadSceneExport, downloadWorkspaceExport, sceneExportLabel, type SceneExportFormat } from './importers';
import { lowResolutionWarning } from './pictureResolution';
import { useProjectUi } from './projectUi';
import { useStudio } from './workspaceStore';

export type FigureFormat = SceneExportFormat;
export type TableFormat = 'pzfx' | 'prism' | 'xlsx';


export function useExportActions() {
  const s = useStudio();
  const ui = useProjectUi();

  const graph: PlotSpec | undefined = s.activePlot ?? ui.currentPanel?.plot;
  const figure: LayoutSpec | undefined = s.activeLayout ?? ui.currentFigure?.layout;

  /** Saves the graph; false (and a message) when the picture cannot be made, e.g. too large. */
  const saveGraph = (scene: SceneDocument, name: string, format: FigureFormat): boolean => {
    try {
      downloadSceneExport(scene, name, format);
      return true;
    } catch (err) {
      s.notify(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  };

  const exportGraph = (format: FigureFormat) => {
    if (!exportReady(s)) return;
    const plot = graph ?? s.workspace.plots[0];
    if (!plot) {
      s.notify('Create a graph to export it');
      return;
    }
    if (plot.kind === 'trace') {
      const traceSet = s.workspace.traceSets?.find((t) => t.id === plot.sourceId);
      if (!traceSet) {
        s.notify('This graph has no recording to export');
        return;
      }
      if (!saveGraph(buildTracePlotScene({ set: traceSet, spec: { ...plot, cvdSimulation: 'none' } }), plot.name, format)) return;
      s.notify(`Exported graph "${plot.name}" as ${sceneExportLabel(format)}`);
      return;
    }
    if (plot.kind === 'cytometry') {
      const cytoSet = s.workspace.cytometrySets?.find((c) => c.id === plot.sourceId);
      if (!cytoSet) {
        s.notify('This graph has no flow cytometry events to export');
        return;
      }
      if (!saveGraph(buildCytometryPlotScene({ set: cytoSet, spec: { ...plot, cvdSimulation: 'none' } }), plot.name, format)) return;
      s.notify(`Exported graph "${plot.name}" as ${sceneExportLabel(format)}`);
      return;
    }
    const table = s.resolvedTables[plot.sourceId] ?? s.workspace.tables.find((t) => t.id === plot.sourceId);
    if (!table) {
      s.notify('This graph has no data to export');
      return;
    }
    const linked = plotResults(plot, s.workspace.analyses, s.snapshot.results);
    if (!saveGraph(buildPlotScene({ ...plot, cvdSimulation: 'none' }, table, linked), plot.name, format)) return;
    s.notify(`Exported graph "${plot.name}" as ${sceneExportLabel(format)}`);
  };

  const exportFigure = (format: FigureFormat) => {
    if (!exportReady(s)) return;
    const layout = figure ?? s.workspace.layouts[0];
    if (!layout) {
      s.notify('Create a figure to export it');
      return;
    }
    const scene = buildLayoutScene(layout, {
      ...s.workspace,
      plots: s.workspace.plots.map((p) => ({ ...p, cvdSimulation: 'none' as const })),
      computedSnapshot: s.snapshot,
    });
    try {
      downloadSceneExport(scene, layout.name, format);
    } catch (err) {
      s.notify(`Could not export: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }
    const low = lowResolutionWarning(layout, scene);
    // Graph panels whose graph or data no longer exists are drawn empty: say which.
    const emptyPanels = layout.panels
      .filter((p) => p.plotId)
      .map((p) => s.workspace.plots.find((g) => g.id === p.plotId) ?? p.plotId!)
      .filter((g) =>
        typeof g === 'string' ||
        !(s.resolvedTables[g.sourceId] ?? s.workspace.tables.find((t) => t.id === g.sourceId)),
      )
      .map((g) => (typeof g === 'string' ? g : g.name));
    const missing = emptyPanels.length
      ? `${emptyPanels.length === 1 ? 'One panel was' : `${emptyPanels.length} panels were`} left empty because the data is missing (${emptyPanels.map((n) => `"${n}"`).join(', ')})`
      : '';
    const notes = [low, missing].filter(Boolean).map((n) => `. ${n}`).join('');
    s.notify(`Exported figure "${layout.name}" as ${sceneExportLabel(format)}${notes}`);
  };

  const exportTables = (format: TableFormat) => {
    downloadWorkspaceExport(s.workspace, format);
    s.notify(
      format === 'pzfx'
        ? 'Exported data tables as Prism .pzfx'
        : format === 'prism'
          ? 'Exported data tables as Prism 10 .prism'
          : 'Exported data tables as Excel .xlsx',
    );
  };

  return {
    graph,
    figure,
    exportGraph,
    exportFigure,
    exportTables,
  };
}
