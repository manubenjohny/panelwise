/**
 * Flow cytometry events and the autosave: the localStorage text leaves the event bytes out,
 * the asset store (IndexedDB) keeps them, start-up fills them back in, and earlier versions
 * keep them from being pruned. IndexedDB is replaced by a small in-memory stand-in.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createCytometryPlotSpec, createCytometrySet, createEmptyWorkspace, cytometryColumns, type SigCurveWorkspace } from '@sigcurve/stat-core';
import { safeDeserializeWorkspaceWithRepair, serializeWorkspace, workspaceWithoutAssetData } from '@sigcurve/stat-data';

type Store = Map<unknown, unknown>;

/** Just enough of IndexedDB for assetStore.ts and backupStore.ts. */
function fakeIndexedDb() {
  const dbs = new Map<string, Map<string, Store>>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  return {
    open(name: string) {
      const req: Record<string, unknown> & { result?: unknown } = {};
      later(() => {
        let stores = dbs.get(name);
        const fresh = !stores;
        if (!stores) dbs.set(name, (stores = new Map()));
        const s = stores;
        req.result = {
          objectStoreNames: { contains: (n: string) => s.has(n) },
          createObjectStore: (n: string, opts?: { keyPath?: string }) => {
            const m: Store = new Map();
            (m as Store & { keyPath?: string }).keyPath = opts?.keyPath;
            s.set(n, m);
          },
          transaction() {
            const tx: Record<string, unknown> = {};
            const request = (value: () => unknown) => {
              const r: Record<string, unknown> = {};
              later(() => {
                r.result = value();
                (r.onsuccess as (() => void) | undefined)?.();
              });
              return r;
            };
            tx.objectStore = (n: string) => {
              const m = s.get(n)! as Store & { keyPath?: string };
              return {
                put: (v: Record<string, unknown>, k?: unknown) => m.set(k ?? v[m.keyPath ?? 'id'], v),
                get: (k: unknown) => request(() => m.get(k)),
                getAll: () => request(() => [...m.values()]),
                getAllKeys: () => request(() => [...m.keys()]),
                delete: (k: unknown) => m.delete(k),
              };
            };
            later(() => later(() => (tx.oncomplete as (() => void) | undefined)?.()));
            return tx;
          },
        };
        if (fresh) (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };
}

function project(): SigCurveWorkspace {
  const n = 20_000;
  const columns = Array.from({ length: 10 }, (_, c) => Float32Array.from({ length: n }, (_, i) => Math.cos(i / (c + 2)) * 500 + c));
  const set = createCytometrySet({
    id: 'cyto-b',
    name: 'Tube 2',
    fileName: 'tube2.fcs',
    channels: columns.map((_, c) => ({ name: `FL${c + 1}-A` })),
    columns,
  });
  const ws = createEmptyWorkspace({ id: 'ws', name: 'Flow', now: '2026-01-01T00:00:00.000Z' });
  ws.cytometrySets = [set];
  ws.plots = [createCytometryPlotSpec(set, { id: 'p1' })];
  return ws;
}

let assetStore: typeof import('../src/store/assetStore');
let backupStore: typeof import('../src/store/backupStore');

beforeAll(async () => {
  (globalThis as { indexedDB?: unknown }).indexedDB = fakeIndexedDb();
  assetStore = await import('../src/store/assetStore');
  backupStore = await import('../src/store/backupStore');
});

describe('flow cytometry events and the autosave', () => {
  it('autosaves without the event bytes and loads back with them', async () => {
    const ws = project();
    // What the autosave effect does: small text for localStorage, bytes to the asset store.
    const text = serializeWorkspace(workspaceWithoutAssetData(ws), { stripComputedSnapshot: true, pretty: false });
    expect(text.length).toBeLessThan(20_000);
    expect(text).not.toContain(ws.cytometrySets![0]!.data!.slice(5000, 5100));
    await assetStore.persistCytometryData(ws);

    // Start-up: read the text, then fill the bytes back in from the asset store.
    const parsed = safeDeserializeWorkspaceWithRepair(text);
    if (!parsed.success) throw parsed.error;
    const need = assetStore.missingProjectDataIds(parsed.data);
    expect(need).toEqual(['cyto-b:events']);
    const found = await assetStore.loadAssetData(need);
    const filled = assetStore.fillProjectData(parsed.data, found);
    expect(filled.cytometrySets![0]!.data).toBe(ws.cytometrySets![0]!.data);
    const a = cytometryColumns(ws.cytometrySets![0]!);
    const b = cytometryColumns(filled.cytometrySets![0]!);
    expect(Array.from(b[9]!)).toEqual(Array.from(a[9]!));
  });

  it('an earlier version keeps its event bytes from being pruned', async () => {
    const ws = project();
    const kept = await backupStore.saveBackup(ws, { kind: 'before', reason: 'test' });
    expect(kept?.assetIds).toContain('cyto-b:events');
    // The open project no longer has the set: pruning still keeps the bytes a version needs.
    await assetStore.pruneAssetData(new Set());
    const found = await assetStore.loadAssetData(['cyto-b:events']);
    expect(found.get('cyto-b:events')).toBe(ws.cytometrySets![0]!.data);
    // The version itself stores no event bytes, and restores with them.
    expect(kept!.bytes).toBeLessThan(20_000);
    const restored = await backupStore.loadBackupWorkspace(kept!.id);
    if (!restored.ok) throw new Error(restored.error);
    expect(restored.missingEvents).toBe(0);
    expect(restored.workspace.cytometrySets![0]!.data).toBe(ws.cytometrySets![0]!.data);
  });
});
