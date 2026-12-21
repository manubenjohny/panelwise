import { evaluateWorkspace, type AnalysisNode, type DataTable, type PlotSpec, type SigCurveWorkspace } from '@sigcurve/stat-core';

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
  readonly analysis?: AnalysisNode;
}

/**
 * The graph, data and analysis an export is about.
 *
 * A graph's own source decides its data: a graph drawn from a transform uses the transformed
 * table, and a graph whose source is missing is refused with a message instead of being filled
 * from another table (which used to put the first table's numbers into a script or bundle
 * labelled as this graph). Only an export that names no graph and no table falls back to the
 * project's first graph or table.
 */
export function resolveExportTarget(
  workspace: SigCurveWorkspace,
  request: ExportTargetRequest = {},
  resolvedTables?: Readonly<Record<string, DataTable>>,
): ExportTarget {
  let plot: PlotSpec | undefined;
  if (request.plotId) {
    plot = workspace.plots.find((p) => p.id === request.plotId);
    if (!plot) throw new Error(`Graph "${request.plotId}" is not in this project`);
  } else if (request.tableId) {
    plot = workspace.plots.find((p) => p.sourceId === request.tableId);
  } else {
    plot = workspace.plots[0];
  }

  let evaluated: Readonly<Record<string, DataTable>> | undefined;
  const lookup = (id: string): DataTable | undefined => {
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

  let sourceId: string;
  let table: DataTable | undefined;
  if (plot && (request.plotId || !request.tableId)) {
    // A graph is exported with its own data, whatever table happens to be open.
    sourceId = plot.sourceId;
    table = lookup(sourceId);
    if (!table) {
      throw new Error(`The data of graph "${plot.name}" is missing (its source "${plot.sourceId}" is not in this project)`);
    }
  } else if (request.tableId) {
    sourceId = request.tableId;
    table = lookup(sourceId);
    if (!table) throw new Error(`Table "${request.tableId}" is not in this project`);
  } else {
    table = workspace.tables[0];
    if (!table) throw new Error('This project has no data tables');
    sourceId = table.id;
  }

  // The analysis must belong to this data: asked for by id, linked to the graph, or run on it.
  const belongs = (a: AnalysisNode | undefined) =>
    a !== undefined && (a.sourceId === sourceId || (plot?.analysisIds.includes(a.id) ?? false));
  const asked = request.analysisId ? workspace.analyses.find((a) => a.id === request.analysisId) : undefined;
  const analysis =
    (belongs(asked) ? asked : undefined) ??
    (plot?.analysisIds.map((id) => workspace.analyses.find((a) => a.id === id)).find(Boolean)) ??
    workspace.analyses.find((a) => a.sourceId === sourceId);

  return { ...(plot ? { plot } : {}), table, sourceId, ...(analysis ? { analysis } : {}) };
}
