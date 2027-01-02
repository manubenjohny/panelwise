/**
 * What an exported R or Python script is made of, the same for both languages: the data of the
 * graph, the plan of its drawing, and the analyses it shows that a script can repeat.
 */

import {
  evaluateWorkspace,
  getMethodSignatureForAnalysis,
  plainTextDeep,
  type MethodSignature,
} from '@sigcurve/stat-core';
import type { AnalysisNode, AnalysisResult, DataTable, PlotSpec, SigCurveWorkspace } from '@sigcurve/stat-core/schema';
import { analysisForScript, type ScriptLanguage } from './eject-coverage.js';
import { plainGraph, planGraph, type GraphPlan } from './eject-graph.js';
import { withUniqueSeriesNames, type RenamedSeries } from './eject-series.js';
import { resolveExportTarget, type ExportTargetRequest } from './export-target.js';

/** An analysis the script runs. */
export interface ScriptRun {
  node: AnalysisNode;
  result?: AnalysisResult;
  /** Names of the data sets it was run on, when not all of the table's. */
  only?: string[];
}

export interface PreparedScript {
  plot?: PlotSpec;
  /** The data, every data set under a name of its own. */
  table: DataTable;
  renamed: RenamedSeries[];
  plan: GraphPlan;
  runs: ScriptRun[];
  /** What the project shows here and the script leaves out, in sentences. */
  missing: string[];
  signatures: ReadonlyMap<string, MethodSignature>;
}

function namesOf(table: DataTable): Map<string, string> {
  const items =
    table.kind === 'xy' ? table.series : table.kind === 'grouped' || table.kind === 'nested' ? table.groups : table.kind === 'column' ? table.columns : [];
  return new Map(items.map((i) => [i.id, i.name]));
}

/** Results of the analyses a script repeats: those of the project, or worked out here. */
function resultsFor(workspace: SigCurveWorkspace, table: DataTable, sourceId: string, nodes: readonly AnalysisNode[]): Map<string, AnalysisResult> {
  const known = workspace.computedSnapshot?.results ?? {};
  const out = new Map<string, AnalysisResult>();
  const absent: AnalysisNode[] = [];
  for (const n of nodes) {
    const r = known[n.id];
    if (r) out.set(n.id, r);
    else absent.push(n);
  }
  if (absent.length > 0) {
    try {
      const small: SigCurveWorkspace = {
        ...workspace,
        tables: [{ ...table, id: sourceId }],
        transforms: [],
        traceMeasurements: undefined,
        traceSets: undefined,
        analyses: absent,
        plots: [],
        layouts: [],
        computedSnapshot: undefined,
      };
      const evaluated = evaluateWorkspace(small).snapshot.results;
      for (const n of absent) if (evaluated[n.id]) out.set(n.id, evaluated[n.id]!);
    } catch {
      // Without them the script still runs; its axes then follow the data alone.
    }
  }
  return out;
}

export function prepareScript(workspace: SigCurveWorkspace, options: ExportTargetRequest, language: ScriptLanguage): PreparedScript {
  // The graph's own data (or its transform's result), never another table's; names in plain characters.
  const own = resolveExportTarget(workspace, options);
  const target = plainTextDeep(own);
  if (!target.table) throw new Error('Cannot write a script: this project has no data tables');
  // The script keys data sets on their names: two that share one are told apart, not pooled.
  const { table, renamed } = withUniqueSeriesNames(target.table);
  const names = namesOf(table);

  const results = resultsFor(workspace, target.table, target.sourceId, target.analyses);
  const runs: ScriptRun[] = [];
  const missing: string[] = [];
  for (const wanted of target.analyses) {
    const result = results.get(wanted.id);
    const { node, missing: gaps, onlyIds } = analysisForScript(table, wanted, language, result);
    missing.push(...gaps);
    if (!node) continue;
    runs.push({
      node,
      ...(result ? { result } : {}),
      ...(onlyIds ? { only: [...names].filter(([id]) => onlyIds.includes(id)).map(([, name]) => name) } : {}),
    });
  }
  const signatures = new Map(
    runs.map((r) => [r.node.id, r.result?.methodSignature ?? getMethodSignatureForAnalysis(r.node.spec, r.result)] as const),
  );
  // (The labels it draws keep their raised, lowered and italic characters.)
  const plan = planGraph(
    own.plot ?? plainGraph(table, runs[0]?.node),
    own.table!,
    table,
    runs.map((r) => r.node),
    target.analyses.flatMap((a) => results.get(a.id) ?? []),
  );
  return { ...(target.plot ? { plot: target.plot } : {}), table, renamed, plan, runs, missing, signatures };
}

/** Lines of a script without a definition it already has: a helper two analyses need comes once. */
export function withoutRepeats(lines: readonly string[], startsDefinition: (line: string) => boolean, closes?: (line: string) => boolean): string[] {
  const all = lines.join('\n').split('\n');
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < all.length; ) {
    if (!startsDefinition(all[i]!)) {
      out.push(all[i]!);
      i++;
      continue;
    }
    let end = i + 1;
    if (closes) {
      while (end < all.length && !closes(all[end]!)) end++;
      end = Math.min(all.length, end + 1);
    } else {
      while (end < all.length && (all[end] === '' || /^\s/.test(all[end]!))) end++;
      while (end > i + 1 && all[end - 1] === '') end--;
    }
    const block = all.slice(i, end);
    const key = block.join('\n');
    if (!seen.has(key)) out.push(...block);
    seen.add(key);
    i = end;
  }
  return out;
}
