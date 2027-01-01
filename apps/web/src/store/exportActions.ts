import { exportReady } from './exportReady';
import { buildLayoutScene, buildPlotScene, buildTracePlotScene, plotInItsFigure, plotResults, type LayoutSpec, type PlotSpec, type SceneDocument } from '@sigcurve/stat-core';
import { buildCytometryPlotScene } from '@sigcurve/stat-core';
import { copySceneWithNotice, type CopyForm } from './copyPicture';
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

  /** A graph as it leaves the app (never with a color-vision preview), or the reason it cannot be drawn. */
  const sceneOfGraph = (own: PlotSpec, to: 'export' | 'copy'): SceneDocument | string => {
    // as the figure that shows it writes it: the same as on the page of the graph
    const plot = plotInItsFigure(s.workspace, own);
    if (plot.kind === 'trace') {
      const traceSet = s.workspace.traceSets?.find((t) => t.id === plot.sourceId);
      return traceSet ? buildTracePlotScene({ set: traceSet, spec: { ...plot, cvdSimulation: 'none' } }) : `This graph has no recording to ${to}`;
    }
    if (plot.kind === 'cytometry') {
      const cytoSet = s.workspace.cytometrySets?.find((c) => c.id === plot.sourceId);
      return cytoSet ? buildCytometryPlotScene({ set: cytoSet, spec: { ...plot, cvdSimulation: 'none' } }) : `This graph has no flow cytometry events to ${to}`;
    }
    const table = s.resolvedTables[plot.sourceId] ?? s.workspace.tables.find((t) => t.id === plot.sourceId);
    if (!table) return `This graph has no data to ${to}`;
    return buildPlotScene({ ...plot, cvdSimulation: 'none' }, table, plotResults(plot, s.workspace.analyses, s.snapshot.results));
  };
  /** A figure as it leaves the app. */
  const sceneOfFigure = (layout: LayoutSpec): SceneDocument =>
    buildLayoutScene(layout, {
      ...s.workspace,
      plots: s.workspace.plots.map((p) => ({ ...p, cvdSimulation: 'none' as const })),
      computedSnapshot: s.snapshot,
    });

  const exportGraph = (format: FigureFormat) => {
    if (!exportReady(s)) return;
    const plot = graph ?? s.workspace.plots[0];
    if (!plot) {
      s.notify('Create a graph to export it');
      return;
    }
    const scene = sceneOfGraph(plot, 'export');
    if (typeof scene === 'string') {
      s.notify(scene);
      return;
    }
    if (!saveGraph(scene, plot.name, format)) return;
    s.notify(`Exported graph "${plot.name}" as ${sceneExportLabel(format)}`);
  };

  /** Puts the graph in front on the clipboard: as a picture, or as an SVG drawing. */
  const copyGraph = (form: CopyForm) => {
    if (!exportReady(s)) return;
    const plot = graph;
    if (!plot) {
      s.notify('Open a graph to copy it');
      return;
    }
    void copySceneWithNotice(s.notify, 'graph', plot.name, () => sceneOfGraph(plot, 'copy'), form);
  };

  /** Puts the figure in front on the clipboard: as a picture, or as an SVG drawing. */
  const copyFigure = (form: CopyForm) => {
    if (!exportReady(s)) return;
    const layout = figure;
    if (!layout) {
      s.notify('Open a figure to copy it');
      return;
    }
    void copySceneWithNotice(s.notify, 'figure', layout.name, () => sceneOfFigure(layout), form);
  };

  const exportFigure = (format: FigureFormat) => {
    if (!exportReady(s)) return;
    const layout = figure ?? s.workspace.layouts[0];
    if (!layout) {
      s.notify('Create a figure to export it');
      return;
    }
    const scene = sceneOfFigure(layout);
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
    copyGraph,
    copyFigure,
  };
}
