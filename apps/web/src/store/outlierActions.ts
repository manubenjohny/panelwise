import {
  detectColumnOutliers,
  type AnalysisNode,
  type CellExclusion,
  type CellRef,
  type OutliersAnalysisSpec,
  type RemoveOutliersTransformStep,
  type SigCurveWorkspace,
  type TransformNode,
} from '@sigcurve/stat-core';

/* Identify Outliers' two Output options, applied by the store when the analysis is added or edited:
 * - "Exclude the outliers from the data table automatically" (spec.autoExclude): the values the test
 *   flags get CellExclusions on the source data table, tagged with the analysis id. The analysis
 *   itself keeps testing and listing them; every other analysis leaves them out.
 * - "Create a new table of cleaned data" (spec.cleanedTable): a transform of the source with a
 *   remove_outliers step, kept in step with the analysis settings.
 * Pure functions of the workspace, applied inside the same commit (no effects, no re-evaluation loops). */

const sameRef = (a: CellRef, b: CellRef) =>
  a.columnId === b.columnId && a.subcolumnIndex === b.subcolumnIndex && a.rowIndex === b.rowIndex;

const outliersSpec = (a: AnalysisNode | undefined): OutliersAnalysisSpec | undefined =>
  a?.spec.kind === 'outliers' ? a.spec : undefined;

/** Settings that change which values are flagged. */
function detectionKey(a: AnalysisNode): string {
  const s = outliersSpec(a);
  if (!s) return '';
  return JSON.stringify([a.sourceId, s.method, s.method === 'rout' ? (s.qPercent ?? 1) : (s.alpha ?? 0.05), s.columnIds ?? null, s.subcolumns ?? 'pool']);
}

/** Whether adding / editing this analysis can change tables or transforms (the store then re-evaluates everything). */
export function outlierOutputsMayChange(before: AnalysisNode | undefined, after: AnalysisNode | undefined): boolean {
  const b = outliersSpec(before);
  const a = outliersSpec(after);
  return Boolean(b?.autoExclude || b?.cleanedTable || a?.autoExclude || a?.cleanedTable);
}

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/** The exclusions the analysis made, re-synced with its current settings. */
function syncAutoExclusions(
  ws: SigCurveWorkspace,
  before: AnalysisNode | undefined,
  after: AnalysisNode | undefined,
  now: string,
): SigCurveWorkspace {
  const b = outliersSpec(before);
  const a = outliersSpec(after);
  const id = after?.id ?? before?.id;
  if (!id) return ws;
  const wasOn = !!b?.autoExclude;
  const isOn = !!a?.autoExclude;
  if (!wasOn && !isOn) return ws;
  // Nothing that affects the flagged values changed: leave the exclusions (and the user's Restores) alone.
  if (wasOn && isOn && before && after && detectionKey(before) === detectionKey(after)) return ws;

  const tables = ws.tables.map((t) => {
    const touchesOwn = t.exclusions.some((e) => e.analysisId === id);
    const isSource = isOn && after && t.id === after.sourceId;
    if (!touchesOwn && !isSource) return t;
    // Drop this analysis's active exclusions; keep those the user restored (inactive), so they stay restored.
    const kept = t.exclusions.filter((e) => e.analysisId !== id || !e.active);
    if (!isSource || !a || !after) return { ...t, exclusions: kept };
    const result = detectColumnOutliers({ ...t, exclusions: kept.filter((e) => e.analysisId !== id) }, a);
    const added: CellExclusion[] = [];
    const method = a.method === 'rout' ? `ROUT (Q = ${a.qPercent ?? 1}%)` : a.method === 'iterative_grubbs' ? `Iterative Grubbs' (alpha = ${a.alpha ?? 0.05})` : `Grubbs' (alpha = ${a.alpha ?? 0.05})`;
    for (const g of result.perGroup) {
      for (const d of g.detected) {
        if (!d.flagged) continue;
        for (const cellRef of d.cells ?? []) {
          if (kept.some((e) => sameRef(e.cellRef, cellRef))) continue;
          added.push({
            id: uid('ex-auto'),
            cellRef,
            active: true,
            source: a.method === 'rout' ? 'rout' : 'grubbs',
            ruleDetail: method,
            reason: `Outlier identified by ${method} in "${after.name}" (excluded automatically)`,
            timestamp: now,
            analysisId: id,
          });
        }
      }
    }
    return { ...t, exclusions: [...kept, ...added] };
  });
  return { ...ws, tables };
}

function stepFor(a: AnalysisNode, s: OutliersAnalysisSpec, id: string): RemoveOutliersTransformStep {
  return {
    id,
    kind: 'remove_outliers',
    method: s.method,
    ...(s.method === 'rout' ? { qPercent: s.qPercent ?? 1 } : { alpha: s.alpha ?? 0.05 }),
    ...(s.columnIds ? { columnIds: s.columnIds } : {}),
    ...(s.subcolumns && s.subcolumns !== 'pool' ? { subcolumns: s.subcolumns } : {}),
    analysisId: a.id,
  };
}

/** The transform holding this analysis's cleaned data, if any. */
export function cleanedDataTransform(ws: SigCurveWorkspace, analysisId: string): TransformNode | undefined {
  return ws.transforms.find((t) => t.steps.some((st) => st.kind === 'remove_outliers' && st.analysisId === analysisId));
}

function syncCleanedTable(ws: SigCurveWorkspace, after: AnalysisNode | undefined): SigCurveWorkspace {
  const s = outliersSpec(after);
  if (!after || !s?.cleanedTable) return ws; // Unticking keeps the table: other work may use it.
  const existing = cleanedDataTransform(ws, after.id);
  if (existing) {
    const steps = existing.steps.map((st) => (st.kind === 'remove_outliers' && st.analysisId === after.id ? stepFor(after, s, st.id) : st));
    const changed = JSON.stringify(steps) !== JSON.stringify(existing.steps) || existing.sourceId !== after.sourceId;
    if (!changed) return ws;
    return { ...ws, transforms: ws.transforms.map((t) => (t.id === existing.id ? { ...t, sourceId: after.sourceId, steps } : t)) };
  }
  const node: TransformNode = {
    id: uid('tr-clean'),
    name: `Cleaned data of ${after.name}`,
    sourceId: after.sourceId,
    enabled: true,
    steps: [stepFor(after, s, uid('step'))],
  };
  return { ...ws, transforms: [...ws.transforms, node] };
}

/**
 * Apply Identify Outliers' Output options after `before` (undefined when adding) became `after`
 * (undefined when deleting) in `ws`.
 */
export function applyOutlierOutputs(
  ws: SigCurveWorkspace,
  before: AnalysisNode | undefined,
  after: AnalysisNode | undefined,
  now = new Date().toISOString(),
): SigCurveWorkspace {
  if (!outlierOutputsMayChange(before, after)) return ws;
  return syncCleanedTable(syncAutoExclusions(ws, before, after, now), after);
}
