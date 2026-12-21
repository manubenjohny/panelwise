import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync, zipSync } from 'fflate';
import {
  buildCytometryPlotScene,
  createCytometryPlotSpec,
  createCytometrySet,
  createEmptyWorkspace,
  cytometryColumns,
  cytometryEventsLoaded,
  type SceneNode,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import {
  cytometryDataEntries,
  cytometryPackagePath,
  fillCytometryData,
  missingCytometryDataIds,
  packWorkspace,
  readProjectBytes,
  safeDeserializeWorkspaceWithRepair,
  safeReadProjectBytes,
  serializeWorkspace,
  workspaceWithoutAssetData,
} from '../src/index.js';

/** A ~10-channel file of 20,000 events (about 1 MB of event bytes). */
function project(): SigCurveWorkspace {
  const n = 20_000;
  const columns = Array.from({ length: 10 }, (_, c) => Float32Array.from({ length: n }, (_, i) => Math.sin(i * (c + 1)) * 1000 + c * 10));
  const set = createCytometrySet({
    id: 'cyto-a',
    name: 'Tube 1',
    fileName: 'tube1.fcs',
    channels: columns.map((_, c) => ({ name: c === 0 ? 'FSC-A' : c === 1 ? 'SSC-A' : `FL${c}-A` })),
    columns,
  });
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Flow', now: '2026-01-01T00:00:00.000Z' });
  ws.cytometrySets = [set];
  ws.plots = [createCytometryPlotSpec(set, { id: 'p1' })];
  return ws;
}

function sameColumns(a: SigCurveWorkspace, b: SigCurveWorkspace) {
  const ca = cytometryColumns(a.cytometrySets![0]!);
  const cb = cytometryColumns(b.cytometrySets![0]!);
  expect(cb.length).toBe(ca.length);
  for (let c = 0; c < ca.length; c++) expect(Array.from(cb[c]!)).toEqual(Array.from(ca[c]!));
}

function allNodes(nodes: SceneNode[]): SceneNode[] {
  return nodes.flatMap((n) => (n.kind === 'group' ? [n, ...allNodes(n.children)] : [n]));
}

describe('flow cytometry events are kept apart from the project text', () => {
  it('new sets refer to their bytes by an asset id', () => {
    const set = project().cytometrySets![0]!;
    expect(set.dataAssetId).toBe('cyto-a:events');
    expect(set.data!.length).toBeGreaterThan(1_000_000);
  });

  it('the autosave text leaves the event bytes out, and filling them back restores every value', () => {
    const ws = project();
    const set = ws.cytometrySets![0]!;
    const text = serializeWorkspace(workspaceWithoutAssetData(ws), { stripComputedSnapshot: true, pretty: false });
    expect(text.length).toBeLessThan(20_000);
    expect(text).not.toContain(set.data!.slice(1000, 1100));
    expect(text).toContain('"dataAssetId":"cyto-a:events"');
    // What the asset store keeps.
    const stored = new Map(cytometryDataEntries(ws).map((e) => [e.id, e.data]));
    expect([...stored.keys()]).toEqual(['cyto-a:events']);

    const parsed = safeDeserializeWorkspaceWithRepair(text);
    if (!parsed.success) throw parsed.error;
    expect(parsed.data.cytometrySets![0]!.data).toBeUndefined();
    expect(cytometryEventsLoaded(parsed.data.cytometrySets![0]!)).toBe(false);
    expect(missingCytometryDataIds(parsed.data)).toEqual(['cyto-a:events']);

    const filled = fillCytometryData(parsed.data, stored);
    expect(filled.cytometrySets![0]!.data).toBe(set.data);
    sameColumns(ws, filled);
    // Nothing to fill: the same object comes back (an unchanged project stays "saved").
    expect(fillCytometryData(filled, stored)).toBe(filled);
  });

  it('a graph whose events are not loaded yet says so instead of failing', () => {
    const ws = project();
    const { data: _bytes, ...set } = ws.cytometrySets![0]!;
    const doc = buildCytometryPlotScene({ set, spec: ws.plots[0]! });
    const texts = doc.layers.flatMap((l) => allNodes(l.nodes)).filter((n) => n.kind === 'text').map((n) => (n as { text: string }).text);
    expect(texts).toContain('Events not loaded');
  });

  it('a saved .panelwise.json file carries the events and opens with them', () => {
    const ws = project();
    const json = serializeWorkspace(ws, { stripComputedSnapshot: true });
    expect(json).toContain(ws.cytometrySets![0]!.data!.slice(0, 200));
    const back = readProjectBytes(new TextEncoder().encode(json));
    expect(back.format).toBe('json');
    expect(back.workspace.cytometrySets![0]!.data).toBe(ws.cytometrySets![0]!.data);
    sameColumns(ws, back.workspace);
  });

  it('a .panelwise package keeps the events as their own file and opens with them', () => {
    const ws = project();
    const bytes = packWorkspace(ws, { stripComputedSnapshot: true });
    const files = unzipSync(bytes);
    const path = cytometryPackagePath(ws.cytometrySets![0]!);
    expect(path).toBe('cytometry/cyto-a_events.f32');
    expect(files[path]!.length).toBe(10 * 20_000 * 4);
    const inner = JSON.parse(strFromU8(files['workspace.json']!)) as SigCurveWorkspace;
    expect(inner.cytometrySets![0]!.data).toBeUndefined();

    const back = safeReadProjectBytes(bytes);
    if (!back.success) throw back.error;
    expect(back.format).toBe('package');
    expect(back.missingAssets).toEqual([]);
    sameColumns(ws, back.data);

    // A package without the events file still opens, and says which file is missing.
    delete files[path];
    const broken = safeReadProjectBytes(zipSync(files));
    if (!broken.success) throw broken.error;
    expect(broken.missingAssets).toEqual(['tube1.fcs']);
    expect(cytometryEventsLoaded(broken.data.cytometrySets![0]!)).toBe(false);
  });

  it('an older project with the events inline and no asset id still opens, and autosaves without them', () => {
    const ws = project();
    const { dataAssetId: _id, ...oldSet } = ws.cytometrySets![0]!;
    const oldText = JSON.stringify({ ...ws, cytometrySets: [oldSet] });
    const opened = safeReadProjectBytes(new TextEncoder().encode(oldText));
    if (!opened.success) throw opened.error;
    expect(opened.data.cytometrySets![0]!.dataAssetId).toBeUndefined();
    sameColumns(ws, opened.data);
    // Its bytes get the default asset id, both in the autosave text and in the asset store.
    const stripped = workspaceWithoutAssetData(opened.data);
    expect(stripped.cytometrySets![0]!.dataAssetId).toBe('cyto-a:events');
    expect(stripped.cytometrySets![0]!.data).toBeUndefined();
    expect(cytometryDataEntries(opened.data)[0]!.id).toBe('cyto-a:events');
  });
});
