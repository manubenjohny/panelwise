/**
 * Which graph, data and analysis an R / Python export is about when the request names only some
 * of them (resolveExportTarget).
 */
import { describe, expect, it } from 'vitest';
import { createDefaultPlotSpec, createEmptyWorkspace, type DataTable, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { resolveExportTarget } from '../src/export/export-target.js';

const column = (id: string, name: string, a: number[], b: number[]): DataTable =>
  ({
    id, name, kind: 'column', subcolumnFormat: 'replicates', exclusions: [],
    columns: [
      { id: `${id}-a`, name: 'A', values: a },
      { id: `${id}-b`, name: 'B', values: b },
    ],
  }) as DataTable;

function project(): SigCurveWorkspace {
  const ws = createEmptyWorkspace({ now: '2026-01-01T00:00:00.000Z' });
  ws.tables.push(column('t1', 'First', [1, 2, 3], [4, 5, 6]), column('t2', 'Second', [10, 11, 12], [20, 21, 22]));
  ws.analyses.push(
    { id: 'an1', name: 'Test on First', sourceId: 't1', enabled: true, spec: { kind: 'two_sample_test', method: 'welch_t', groupAId: 't1-a', groupBId: 't1-b', alpha: 0.05 } },
    { id: 'an2', name: 'Test on Second', sourceId: 't2', enabled: true, spec: { kind: 'two_sample_test', method: 'welch_t', groupAId: 't2-a', groupBId: 't2-b', alpha: 0.05 } },
  );
  ws.plots.push(
    { ...createDefaultPlotSpec({ id: 'p1', name: 'Graph of First', kind: 'column', sourceId: 't1' }), analysisIds: ['an1'] },
    { ...createDefaultPlotSpec({ id: 'p2', name: 'Graph of Second', kind: 'column', sourceId: 't2' }), analysisIds: ['an2'] },
  );
  return ws;
}

describe('resolveExportTarget', () => {
  it('an analysis alone exports its own data and graph, not the first graph', () => {
    const t = resolveExportTarget(project(), { analysisId: 'an2' });
    expect(t.sourceId).toBe('t2');
    expect(t.table.name).toBe('Second');
    expect(t.plot?.id).toBe('p2');
    expect(t.analysis?.id).toBe('an2');
  });

  it('a graph exports its own data and linked analysis', () => {
    const t = resolveExportTarget(project(), { plotId: 'p2' });
    expect(t.sourceId).toBe('t2');
    expect(t.analysis?.id).toBe('an2');
  });

  it('an analysis on other data than the named graph is not used', () => {
    const t = resolveExportTarget(project(), { plotId: 'p1', analysisId: 'an2' });
    expect(t.sourceId).toBe('t1');
    expect(t.analysis?.id).toBe('an1');
  });

  it('nothing named: the first graph whose data is present', () => {
    const ws = project();
    ws.plots[0] = { ...ws.plots[0], sourceId: 'gone' };
    const t = resolveExportTarget(ws, {});
    expect(t.plot?.id).toBe('p2');
    expect(t.sourceId).toBe('t2');
  });

  it('a named graph whose data is missing is refused, not filled from another table', () => {
    const ws = project();
    ws.plots[1] = { ...ws.plots[1], sourceId: 'gone' };
    expect(() => resolveExportTarget(ws, { plotId: 'p2' })).toThrow(/data of graph "Graph of Second" is missing/);
  });

  it('an analysis whose data is missing is refused', () => {
    const ws = project();
    ws.analyses[1] = { ...ws.analyses[1], sourceId: 'gone' };
    expect(() => resolveExportTarget(ws, { analysisId: 'an2' })).toThrow(/data of analysis "Test on Second" is missing/);
  });
});
