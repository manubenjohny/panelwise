/**
 * Workspace actions for continuous recordings (trace sets), their measurement tables and
 * trace graphs. Built on `commitWorkspace` so every edit is undoable and re-evaluates the
 * live-linked measurement tables, analyses and graphs downstream.
 */
import { useCallback } from 'react';
import {
  createTraceMeasurementNode,
  createTracePlotSpec,
  evaluateTraceMeasurementNode,
  TRACE_MEASURE_LABEL,
  type PlotSpec,
  type TraceMeasureId,
  type TraceMeasurementNode,
  type TraceSet,
} from '@sigcurve/stat-core';
import { createStarterPlotForTable } from './importers';
import { useStudio } from './workspaceStore';

export const TRACE_OUTPUT_LABEL: Record<TraceMeasurementNode['output'], string> = {
  per_sweep: 'Results, one row per sweep',
  vs_sweep_value: 'XY table: value vs sweep value',
  per_cell: 'Column table: one value per cell, by group',
};

export function useTraceActions() {
  const s = useStudio();
  const { commitWorkspace, setSelection, notify } = s;

  const addTraceSets = useCallback(
    (sets: TraceSet[], options: { select?: boolean } = {}) => {
      if (sets.length === 0) return;
      commitWorkspace(
        (prev) => ({ ...prev, traceSets: [...(prev.traceSets ?? []), ...sets] }),
        {
          action: 'import_traces',
          targetId: sets[0]!.id,
          summary: sets.length === 1 ? `Imported recording "${sets[0]!.name}"` : `Imported ${sets.length} recordings`,
        },
        sets.map((t) => t.id),
      );
      if (options.select !== false) setSelection('traces', sets[0]!.id);
      notify(sets.length === 1 ? `Imported "${sets[0]!.name}"` : `Imported ${sets.length} recordings`);
    },
    [commitWorkspace, setSelection, notify],
  );

  const updateTraceSet = useCallback(
    (id: string, updater: (t: TraceSet) => TraceSet, summary?: string) => {
      commitWorkspace(
        (prev) => ({
          ...prev,
          traceSets: (prev.traceSets ?? []).map((t) => (t.id === id ? updater(t) : t)),
        }),
        summary ? { action: 'edit_traces', targetId: id, summary } : undefined,
        [id],
        summary ? undefined : { coalesceKey: `traces:${id}` },
      );
    },
    [commitWorkspace],
  );

  const deleteTraceSet = useCallback(
    (id: string) => {
      const ws = s.workspace;
      const target = ws.traceSets?.find((t) => t.id === id);
      if (!target) return;
      const removedPlots = new Set(ws.plots.filter((p) => p.kind === 'trace' && p.sourceId === id).map((p) => p.id));
      commitWorkspace(
        (prev) => ({
          ...prev,
          traceSets: (prev.traceSets ?? []).filter((t) => t.id !== id),
          traceMeasurements: (prev.traceMeasurements ?? [])
            .map((m) => ({ ...m, traceSetIds: m.traceSetIds.filter((x) => x !== id) }))
            .filter((m) => m.traceSetIds.length > 0),
          plots: prev.plots.filter((p) => !removedPlots.has(p.id)),
          layouts: prev.layouts.map((l) => ({ ...l, panels: l.panels.filter((p) => !removedPlots.has(p.plotId)) })),
        }),
        { action: 'delete_traces', targetId: id, summary: `Deleted recording "${target.name}"` },
        [id, ...(ws.traceMeasurements ?? []).filter((m) => m.traceSetIds.includes(id)).map((m) => m.id)],
      );
      const next = (ws.traceSets ?? []).find((t) => t.id !== id);
      setSelection('traces', next?.id ?? '');
      notify(`Deleted "${target.name}"`);
    },
    [s.workspace, commitWorkspace, setSelection, notify],
  );

  const addTracePlot = useCallback(
    (setId: string, patch: Partial<PlotSpec> = {}): PlotSpec | null => {
      const set = s.workspace.traceSets?.find((t) => t.id === setId);
      if (!set) return null;
      const base = createTracePlotSpec(set, { name: `${set.name} traces` });
      const plot: PlotSpec = { ...base, ...patch, trace: { ...base.trace!, ...(patch.trace ?? {}) } };
      commitWorkspace(
        (prev) => ({ ...prev, plots: [...prev.plots, plot] }),
        { action: 'create_plot', targetId: plot.id, summary: `Created trace graph "${plot.name}"` },
      );
      setSelection('graphs', plot.id);
      notify(`Created trace graph "${plot.name}"`);
      return plot;
    },
    [s.workspace.traceSets, commitWorkspace, setSelection, notify],
  );

  /**
   * New measurement table over one or more recordings. Results tables open in the recording
   * view; XY and column tables also get a starter graph, ready for an analysis.
   */
  const addTraceMeasurement = useCallback(
    (traceSetIds: string[], output: TraceMeasurementNode['output'], measure: TraceMeasureId = 'amplitude') => {
      const sets = (s.workspace.traceSets ?? []).filter((t) => traceSetIds.includes(t.id));
      if (sets.length === 0) return null;
      const label = TRACE_MEASURE_LABEL[measure];
      const name =
        output === 'per_sweep'
          ? `${sets.length === 1 ? sets[0]!.name : `${sets.length} recordings`}: measurements`
          : output === 'vs_sweep_value'
            ? `${label} vs ${(sets[0]!.sweepValueName ?? 'sweep value').toLowerCase()}`
            : `${label} by group`;
      const node = createTraceMeasurementNode(
        sets.map((t) => t.id),
        output,
        measure,
        name,
      );
      let plot: PlotSpec | null = null;
      if (output !== 'per_sweep') {
        try {
          const table = evaluateTraceMeasurementNode(node, sets);
          const starter = createStarterPlotForTable({ ...table, id: node.id }, s.workspace.plots.length);
          plot = { ...starter, id: `plot-${Date.now().toString(36)}`, name: node.name, sourceId: node.id };
        } catch {
          plot = null;
        }
      }
      commitWorkspace(
        (prev) => ({
          ...prev,
          traceMeasurements: [...(prev.traceMeasurements ?? []), node],
          plots: plot ? [...prev.plots, plot] : prev.plots,
        }),
        { action: 'create_trace_measurement', targetId: node.id, summary: `Created measurement table "${node.name}"` },
        [node.id],
      );
      setSelection('traces', node.id);
      notify(`Created "${node.name}"${plot ? ' and its graph' : ''}`);
      return node;
    },
    [s.workspace.traceSets, s.workspace.plots.length, commitWorkspace, setSelection, notify],
  );

  const updateTraceMeasurement = useCallback(
    (id: string, updater: (m: TraceMeasurementNode) => TraceMeasurementNode) => {
      commitWorkspace(
        (prev) => ({
          ...prev,
          traceMeasurements: (prev.traceMeasurements ?? []).map((m) => (m.id === id ? updater(m) : m)),
        }),
        { action: 'edit_trace_measurement', targetId: id, summary: 'Changed measurement table' },
        [id],
      );
    },
    [commitWorkspace],
  );

  const deleteTraceMeasurement = useCallback(
    (id: string) => {
      const node = s.workspace.traceMeasurements?.find((m) => m.id === id);
      if (!node) return;
      const removedPlots = new Set(s.workspace.plots.filter((p) => p.sourceId === id).map((p) => p.id));
      const removedAnalyses = new Set(s.workspace.analyses.filter((a) => a.sourceId === id).map((a) => a.id));
      commitWorkspace(
        (prev) => ({
          ...prev,
          traceMeasurements: (prev.traceMeasurements ?? []).filter((m) => m.id !== id),
          plots: prev.plots.filter((p) => !removedPlots.has(p.id)),
          analyses: prev.analyses.filter((a) => !removedAnalyses.has(a.id)),
          layouts: prev.layouts.map((l) => ({ ...l, panels: l.panels.filter((p) => !removedPlots.has(p.plotId)) })),
        }),
        { action: 'delete_trace_measurement', targetId: id, summary: `Deleted measurement table "${node.name}"` },
        [id],
      );
      setSelection('traces', node.traceSetIds[0] ?? '');
    },
    [s.workspace, commitWorkspace, setSelection],
  );

  return {
    traceSets: s.workspace.traceSets ?? [],
    traceMeasurements: s.workspace.traceMeasurements ?? [],
    addTraceSets,
    updateTraceSet,
    deleteTraceSet,
    addTracePlot,
    addTraceMeasurement,
    updateTraceMeasurement,
    deleteTraceMeasurement,
  };
}
