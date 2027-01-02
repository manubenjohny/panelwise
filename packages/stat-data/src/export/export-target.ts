import { evaluateWorkspace, plotAnalysisIds, type AnalysisNode, type DataTable, type PlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core';

export interface ExportTargetRequest {
  readonly plotId?: string;
  readonly tableId?: string;
  readonly analysisId?: string;
}

export interface ExportTarget {
  readonly plot?: PlotSpec;
  /** The data the export is about: a project table, or the result of a transform. */
  readonly table: DataTable;
  /** Id the table is known by in the project (a table id or a transform id). */
  readonly sourceId: string;
  /** The analysis the export is about: the one asked for, or the first the graph shows. */
  readonly analysis?: AnalysisNode;
  /** All of them: the one asked for first, then the others the graph shows. */
  readonly analyses: readonly AnalysisNode[];
}

/**
 * The graph, data and analysis an export is about.
 *
 * A graph's own source decides its data: a graph drawn from a transform uses the transformed
 * table, and a graph whose source is missing is refused with a message instead of being filled
 * from another table (which used to put the first table's numbers into a script or bundle
 * labelled as this graph). An export that names only an analysis uses that analysis' data and a
 * graph of it. One that names nothing uses the project's first graph whose data is present, or
 * else the first table.
 */
export function resolveExportTarget(
  workspace: SigCurveWorkspace,
  request: ExportTargetRequest = {},
  resolvedTables?: Readonly<Record<string, DataTable>>,
): ExportTarget {
  let evaluated: Readonly<Record<string, DataTable>> | undefined;
  const lookup = (id: string | undefined): DataTable | undefined => {
    if (!id) return undefined;
    const raw = workspace.tables.find((t) => t.id === id);
    if (raw) return raw;
    if (resolvedTables?.[id]) return resolvedTables[id];
    const known =
      workspace.transforms.some((t) => t.id === id) ||
      (workspace.traceMeasurements ?? []).some((m) => m.id === id);
    if (!known) return undefined;
    const snapshot = workspace.computedSnapshot;
    if (snapshot && !snapshot.pending && snapshot.derivedTables?.[id]) return snapshot.derivedTables[id];
    evaluated ??= evaluateWorkspace({ ...workspace, computedSnapshot: undefined }).resolvedTables;
    return evaluated[id];
  };

  const asked = request.analysisId ? workspace.analyses.find((a) => a.id === request.analysisId) : undefined;
  let plot: PlotSpec | undefined;
  let sourceId: string;
  let table: DataTable | undefined;
  if (request.plotId) {
    // A graph is exported with its own data, whatever table happens to be open.
    plot = workspace.plots.find((p) => p.id === request.plotId);
    if (!plot) throw new Error(`Graph "${request.plotId}" is not in this project`);
    if (plot.kind === 'trace' || plot.kind === 'cytometry') {
      throw new Error(`Graph "${plot.name}" shows ${plot.kind === 'trace' ? 'a recording' : 'flow cytometry events'}, not a table of values, so it cannot be exported this way`);
    }
    sourceId = plot.sourceId;
    table = lookup(sourceId);
    if (!table) {
      throw new Error(`The data of graph "${plot.name}" is missing (its source "${plot.sourceId}" is not in this project)`);
    }
  } else if (request.tableId) {
    sourceId = request.tableId;
    table = lookup(sourceId);
    if (!table) throw new Error(`Table "${request.tableId}" is not in this project`);
    plot =
      workspace.plots.find((p) => p.sourceId === sourceId && asked !== undefined && p.analysisIds.includes(asked.id)) ??
      workspace.plots.find((p) => p.sourceId === sourceId);
  } else if (asked) {
    // Only an analysis: its own data, drawn by a graph of that data (one linked to it first).
    sourceId = asked.sourceId;
    table = lookup(sourceId);
    if (!table) {
      throw new Error(`The data of analysis "${asked.name}" is missing (its source "${asked.sourceId}" is not in this project)`);
    }
    plot =
      workspace.plots.find((p) => p.sourceId === sourceId && p.analysisIds.includes(asked.id)) ??
      workspace.plots.find((p) => p.sourceId === sourceId);
  } else {
    plot = workspace.plots.find((p) => lookup(p.sourceId) !== undefined);
    if (plot) {
      sourceId = plot.sourceId;
      table = lookup(sourceId);
    } else {
      table = workspace.tables[0];
      if (!table) throw new Error('This project has no data tables');
      sourceId = table.id;
    }
  }
  if (!table) throw new Error('This project has no data tables');

  // The analysis must belong to this data: asked for by id, linked to the graph, or run on it.
  const belongs = (a: AnalysisNode | undefined) =>
    a !== undefined && (a.sourceId === sourceId || (plot?.analysisIds.includes(a.id) ?? false));
  // Otherwise only what the graph itself shows: another graph of the same table may have a fit or
  // a test of its own, and this one may have none on purpose.
  const shown = plot
    ? plotAnalysisIds(plot, workspace.analyses).flatMap((id) => workspace.analyses.find((a) => a.id === id) ?? [])
    : workspace.analyses.filter((a) => a.sourceId === sourceId && a.enabled !== false);
  const analyses = belongs(asked) ? [asked!, ...shown.filter((a) => a.id !== asked!.id)] : shown;

  return { ...(plot ? { plot } : {}), table, sourceId, analyses, ...(analyses[0] ? { analysis: analyses[0] } : {}) };
}
