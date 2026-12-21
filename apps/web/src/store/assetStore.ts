/**
 * Autosave storage for project assets (images, diagrams) and flow cytometry event bytes.
 *
 * The autosaved workspace lives in localStorage (≈5 MB), which is far too small for
 * microscopy images, so asset bytes are kept in IndexedDB and the localStorage copy carries
 * only their metadata. On start-up the bytes are filled back in.
 *
 * Every call is best-effort: when IndexedDB is unavailable (private mode, tests) nothing
 * breaks; the assets are simply not recovered after a reload.
 */
import type { SigCurveWorkspace, WorkspaceAsset } from '@sigcurve/stat-core';
import {
  cytometryDataEntries,
  fillCytometryData,
  fillRawCytometryData,
  missingCytometryDataIds,
  rawMissingCytometryDataIds,
} from '@sigcurve/stat-data';

const DB_NAME = 'sigcurve-assets';
const STORE = 'assets';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/** Signatures of asset bytes already written this session, so autosave writes each once. */
const written = new Map<string, string>();

function signature(a: { data: string }): string {
  return `${a.data.length}:${a.data.slice(0, 32)}:${a.data.slice(-32)}`;
}

/** Store the bytes of every asset that has them (skips ones already stored this session). */
export async function persistAssetData(assets: readonly WorkspaceAsset[] | undefined): Promise<void> {
  await persistEntries(assets ?? []);
}

/** Store flow cytometry event bytes, which the autosaved project text leaves out like picture bytes. */
export async function persistCytometryData(ws: Pick<SigCurveWorkspace, 'cytometrySets'>): Promise<void> {
  await persistEntries(cytometryDataEntries(ws));
}

/** Picture and event bytes the project refers to but does not carry. */
export function missingProjectDataIds(ws: SigCurveWorkspace): string[] {
  return [...(ws.assets ?? []).filter((a) => !a.data).map((a) => a.id), ...missingCytometryDataIds(ws)];
}

/** Workspace with missing picture and event bytes filled in from `found` (same object when nothing changes). */
export function fillProjectData(ws: SigCurveWorkspace, found: ReadonlyMap<string, string>): SigCurveWorkspace {
  return fillCytometryData(fillAssetData(ws, found), found);
}

/** Fill picture and event bytes into a parsed project text that may not pass the schema, in place. */
export async function fillRawProjectData(rawWorkspace: unknown): Promise<void> {
  if (!rawWorkspace || typeof rawWorkspace !== 'object') return;
  const ws = rawWorkspace as { assets?: { id: string; data?: string }[] };
  const assets = Array.isArray(ws.assets) ? ws.assets : [];
  const need = [...assets.filter((a) => a && typeof a.id === 'string' && !a.data).map((a) => a.id), ...rawMissingCytometryDataIds(rawWorkspace)];
  if (need.length === 0) return;
  const bytes = await loadAssetData(need);
  if (assets.length) ws.assets = assets.map((a) => (a.data || !bytes.has(a.id) ? a : { ...a, data: bytes.get(a.id) }));
  fillRawCytometryData(rawWorkspace, bytes);
}

async function persistEntries(entries: ReadonlyArray<{ id: string; data: string }>): Promise<void> {
  const todo = entries.filter((a) => a.data && written.get(a.id) !== signature(a));
  if (todo.length === 0) return;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const a of todo) store.put(a.data, a.id);
      tx.oncomplete = () => {
        for (const a of todo) written.set(a.id, signature(a));
        resolve();
      };
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Read stored asset bytes by id. */
export async function loadAssetData(ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out;
  const db = await openDb();
  if (!db) return out;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readonly');
      const store = tx.objectStore(STORE);
      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          if (typeof req.result === 'string' && req.result) {
            out.set(id, req.result);
            // Already stored: the next autosave need not write it again.
            written.set(id, signature({ data: req.result }));
          }
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  return out;
}

/** Other holders of picture ids (earlier versions of the project) that pruning must respect. */
const keepSources = new Set<() => Promise<ReadonlySet<string>>>();

/** Register picture ids that must survive `pruneAssetData` (e.g. those earlier versions refer to). */
export function addAssetKeepSource(source: () => Promise<ReadonlySet<string>>): () => void {
  keepSources.add(source);
  return () => keepSources.delete(source);
}

/**
 * Remove stored assets that no project state refers to any more — neither `keepIds` nor any
 * registered holder (earlier versions). When a holder cannot say, nothing is removed.
 */
export async function pruneAssetData(keepIds: ReadonlySet<string>): Promise<void> {
  const keep = new Set(keepIds);
  try {
    for (const source of keepSources) for (const id of await source()) keep.add(id);
  } catch {
    return;
  }
  keepIds = keep;
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const req = store.getAllKeys();
      req.onsuccess = () => {
        for (const key of req.result) {
          if (typeof key === 'string' && !keepIds.has(key)) {
            store.delete(key);
            written.delete(key);
          }
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Workspace with missing asset bytes filled in from `found` (same object when nothing changes). */
export function fillAssetData(ws: SigCurveWorkspace, found: ReadonlyMap<string, string>): SigCurveWorkspace {
  if (!ws.assets?.some((a) => !a.data && found.has(a.id))) return ws;
  return { ...ws, assets: ws.assets.map((a) => (!a.data && found.has(a.id) ? { ...a, data: found.get(a.id)! } : a)) };
}
