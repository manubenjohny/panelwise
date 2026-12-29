/**
 * Earlier versions of the project, kept in IndexedDB next to the picture store.
 *
 * The quick autosave (localStorage, ~5 MB) holds one copy and is overwritten on every change;
 * these versions are the safety net behind it: one every 10 minutes while the project
 * changes, one per day for 14 days, and one right before risky moments (opening a file, a new
 * project or example, restoring a version, a start-up repair). See `backupSchedule.ts` for
 * what is kept. Versions store the project text without picture bytes; the pictures stay in
 * the picture store, and pictures a version refers to are never pruned from it.
 *
 * Every call is best-effort: without IndexedDB (private mode, tests) nothing is kept and
 * nothing breaks.
 */
import { cytometryDataAssetId, type SigCurveWorkspace } from '@sigcurve/stat-core';
import {
  missingCytometryDataIds,
  safeDeserializeWorkspaceWithRepair,
  serializeWorkspace,
  workspaceWithoutAssetData,
  type WorkspaceRepair,
} from '@sigcurve/stat-data';
import {
  addAssetKeepSource,
  fillProjectData,
  fillRawProjectData,
  loadAssetData,
  missingProjectDataIds,
  persistAssetData,
  persistCytometryData,
} from './assetStore';
import {
  backupFingerprint,
  looseBackupSummary,
  versionsToKeep,
  workspaceBackupCounts,
  workspaceHasBackupContent,
  type BackupKind,
  type BackupMeta,
} from './backupSchedule';

const DB_NAME = 'panelwise-backups';
const META = 'meta';
const DATA = 'data';
/** Id of the single "latest changes" slot (projects too large for the quick autosave). */
export const AUTOSAVE_SLOT_ID = 'latest-changes';
/** Set (to the time) while the newest copy of the project is in that slot rather than in the quick autosave. */
export const LATEST_IN_BACKUPS_KEY = 'sigcurve:workspace:v1:latest-in-backups';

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
        const db = req.result;
        if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(DATA)) db.createObjectStore(DATA, { keyPath: 'id' });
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

function done(tx: IDBTransaction): Promise<boolean> {
  return new Promise((resolve) => {
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}

/** Writes run one after another, so "same as the newest?" checks see earlier writes. */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

const listeners = new Set<() => void>();
/** Called after versions are added or removed. */
export function onBackupsChanged(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
function changed() {
  for (const l of listeners) l();
}

/** All versions, newest first. */
export async function listBackups(): Promise<BackupMeta[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(META, 'readonly');
      const req = tx.objectStore(META).getAll();
      req.onsuccess = () => resolve(((req.result ?? []) as BackupMeta[]).sort((a, b) => b.savedAt - a.savedAt));
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

/** Whether versions can be kept here at all (IndexedDB available). */
export async function backupsAvailable(): Promise<boolean> {
  return Boolean(await openDb());
}

/** The stored project text of a version. */
export async function readBackupText(id: string): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(DATA, 'readonly').objectStore(DATA).get(id);
      req.onsuccess = () => resolve(typeof req.result?.text === 'string' ? (req.result.text as string) : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Picture ids any version refers to (kept in the picture store). */
export async function backupAssetIds(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const v of await listBackups()) for (const id of v.assetIds ?? []) out.add(id);
  return out;
}

// Pictures a version still needs must never be pruned from the picture store.
addAssetKeepSource(async () => {
  if (!(await openDb())) return new Set<string>();
  return backupAssetIds();
});

async function prune(now: number): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const all = await listBackups();
  const keep = versionsToKeep(all, now);
  const drop = all.filter((v) => !keep.has(v.id)).map((v) => v.id);
  if (drop.length === 0) return;
  try {
    const tx = db.transaction([META, DATA], 'readwrite');
    for (const id of drop) {
      tx.objectStore(META).delete(id);
      tx.objectStore(DATA).delete(id);
    }
    await done(tx);
  } catch {
    // ignore
  }
}

/** Project text of a version: no picture bytes, no cached results. */
export function backupText(ws: SigCurveWorkspace): string {
  // Same form as the quick autosave, so it reads back exactly like it.
  return serializeWorkspace(workspaceWithoutAssetData(ws), { stripComputedSnapshot: true, pretty: false });
}

async function put(meta: BackupMeta, text: string): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  try {
    const tx = db.transaction([META, DATA], 'readwrite');
    tx.objectStore(META).put(meta);
    tx.objectStore(DATA).put({ id: meta.id, text });
    return await done(tx);
  } catch {
    return false;
  }
}

async function putMeta(meta: BackupMeta): Promise<void> {
  const db = await openDb();
  if (!db) return;
  try {
    const tx = db.transaction(META, 'readwrite');
    tx.objectStore(META).put(meta);
    await done(tx);
  } catch {
    // ignore
  }
}

function newId(now: number): string {
  return `v-${now.toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export interface SaveBackupOptions {
  kind: BackupKind;
  reason: string;
  fileName?: string | null;
  /** Default `Date.now()`. */
  now?: number;
}

/**
 * Keep a version of `ws`. Nothing is stored when the project is empty, or (for every kind but
 * the latest-changes slot) when it is the same as the newest version; a "before …" version of
 * an unchanged project relabels the newest one instead, so it is kept as long.
 */
export function saveBackup(ws: SigCurveWorkspace, opts: SaveBackupOptions): Promise<BackupMeta | null> {
  if (!workspaceHasBackupContent(ws)) return Promise.resolve(null);
  // Snapshot now: the caller is about to replace the project.
  const text = backupText(ws);
  const assets = ws.assets;
  const events = { cytometrySets: ws.cytometrySets };
  return enqueue(async () => {
    if (!(await openDb())) return null;
    const now = opts.now ?? Date.now();
    // Picture and event bytes must be in the asset store for the version to be complete.
    await persistAssetData(assets);
    await persistCytometryData(events);
    const fingerprint = backupFingerprint(text);
    const all = await listBackups();
    const newest = all.find((v) => v.kind !== 'autosave');
    if (opts.kind !== 'autosave' && newest && newest.fingerprint === fingerprint) {
      if (opts.kind === 'before' && newest.kind === 'auto') {
        const relabelled = { ...newest, kind: 'before' as const, reason: opts.reason };
        await putMeta(relabelled);
        changed();
        return relabelled;
      }
      return newest;
    }
    const meta: BackupMeta = {
      id: opts.kind === 'autosave' ? AUTOSAVE_SLOT_ID : newId(now),
      savedAt: now,
      kind: opts.kind,
      reason: opts.reason,
      projectName: ws.name,
      fileName: opts.fileName ?? null,
      counts: workspaceBackupCounts(ws),
      bytes: text.length,
      fingerprint,
      assetIds: [...(ws.assets ?? []).map((a) => a.id), ...(ws.cytometrySets ?? []).map((c) => cytometryDataAssetId(c))],
    };
    if (!(await put(meta, text))) return null;
    await prune(now);
    changed();
    return meta;
  });
}

/** Keep the project text exactly as found at start-up, before it was repaired. */
export function saveRawBackup(text: string, reason: string): Promise<BackupMeta | null> {
  return enqueue(async () => {
    if (!text || !(await openDb())) return null;
    const now = Date.now();
    const fingerprint = backupFingerprint(text);
    const all = await listBackups();
    const same = all.find((v) => v.fingerprint === fingerprint);
    if (same) return same;
    const summary = looseBackupSummary(text);
    const meta: BackupMeta = {
      id: newId(now),
      savedAt: now,
      kind: 'before',
      reason,
      projectName: summary.projectName,
      fileName: null,
      counts: summary.counts,
      bytes: text.length,
      fingerprint,
      assetIds: summary.assetIds,
      raw: true,
    };
    if (!(await put(meta, text))) return null;
    await prune(now);
    changed();
    return meta;
  });
}

/**
 * Move the latest-changes slot into an ordinary version (at start-up, before the slot can be
 * overwritten by a later session), so it is kept like any "before" version.
 */
export function freezeLatestChangesSlot(reason: string): Promise<BackupMeta | null> {
  return enqueue(async () => {
    const all = await listBackups();
    const slot = all.find((v) => v.id === AUTOSAVE_SLOT_ID);
    if (!slot) return null;
    const text = await readBackupText(slot.id);
    if (!text) return null;
    const frozen: BackupMeta = { ...slot, id: newId(slot.savedAt), kind: 'before', reason };
    if (!(await put(frozen, text))) return null;
    const db = await openDb();
    if (db) {
      try {
        const tx = db.transaction([META, DATA], 'readwrite');
        tx.objectStore(META).delete(AUTOSAVE_SLOT_ID);
        tx.objectStore(DATA).delete(AUTOSAVE_SLOT_ID);
        await done(tx);
      } catch {
        // ignore
      }
    }
    changed();
    return frozen;
  });
}

function isEmbed(): boolean {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embed') === 'notion';
}

/** "Before: opened “x”": keep the open project right before it is replaced (fire and forget). */
export function backupBeforeRisk(ws: SigCurveWorkspace, what: string, fileName?: string | null): void {
  if (isEmbed() || !workspaceHasBackupContent(ws)) return;
  const text = what.trim().replace(/^./, (c) => c.toLowerCase());
  void saveBackup(ws, { kind: 'before', reason: `Before: ${text}`, fileName });
}

let lastSlotWriteAt = 0;
const SLOT_MIN_INTERVAL_MS = 30_000;
let slotTimer: ReturnType<typeof setTimeout> | null = null;
let slotPending: SigCurveWorkspace | null = null;

function readFlag(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(LATEST_IN_BACKUPS_KEY) : null;
  } catch {
    return null;
  }
}

function writeFlag(value: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (value === null) localStorage.removeItem(LATEST_IN_BACKUPS_KEY);
    else localStorage.setItem(LATEST_IN_BACKUPS_KEY, value);
  } catch {
    // ignore
  }
}

/**
 * Told after each quick autosave whether it could be written. When the project no longer fits
 * (localStorage is full), the newest copy goes to the latest-changes slot here instead (at
 * most every 30 s), and a flag says so for the next start.
 */
export function noteAutosaveResult(ws: SigCurveWorkspace, ok: boolean, fileName?: string | null): void {
  if (isEmbed()) return;
  if (ok) {
    // A slot write still in flight must not set the flag again afterwards.
    autosaveOkGeneration++;
    if (readFlag() !== null) writeFlag(null);
    slotPending = null;
    return;
  }
  if (!workspaceHasBackupContent(ws)) return;
  slotPending = ws;
  const write = () => {
    slotTimer = null;
    const pending = slotPending;
    slotPending = null;
    if (!pending) return;
    lastSlotWriteAt = Date.now();
    const generation = autosaveOkGeneration;
    // The last session's newest copy, if it is in the slot, is moved out before the slot is reused.
    void rescueLatestChangesAtStartup()
      .then(() => saveBackup(pending, { kind: 'autosave', reason: 'Latest changes (too large for the quick autosave)', fileName }))
      .then((meta) => {
        if (meta && generation === autosaveOkGeneration) writeFlag(String(meta.savedAt));
      });
  };
  const wait = SLOT_MIN_INTERVAL_MS - (Date.now() - lastSlotWriteAt);
  if (wait <= 0) write();
  else if (!slotTimer) slotTimer = setTimeout(write, wait);
}

let autosaveOkGeneration = 0;

function parseFlag(v: string | null): number | null {
  const n = v === null ? Number.NaN : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** The flag as it was when Panelwise started (read before this session's first autosave). */
const FLAG_AT_START = parseFlag(readFlag());

/**
 * At this start, the last session's newest changes were in Earlier versions and not in the quick
 * autosave: the note on the page offers them, so nothing may cover it.
 */
export function latestChangesKeptAtStart(): boolean {
  return FLAG_AT_START !== null && !isEmbed();
}

let rescue: Promise<BackupMeta | null> | null = null;

/**
 * Once per start: when the last session's newest copy is in the latest-changes slot (it was too
 * large for the quick autosave), move it into an ordinary version and return it.
 */
export function rescueLatestChangesAtStartup(): Promise<BackupMeta | null> {
  rescue ??= (async () => {
    if (FLAG_AT_START === null || isEmbed()) return null;
    const frozen = await freezeLatestChangesSlot('Latest changes before Panelwise was closed');
    if (autosaveOkGeneration === 0) writeFlag(null);
    return frozen;
  })();
  return rescue;
}

export type LoadedBackup =
  | { ok: true; workspace: SigCurveWorkspace; repairs: WorkspaceRepair[]; missingPictures: number; missingEvents: number }
  | { ok: false; error: string };

/** A version as a project, picture and flow cytometry event bytes filled in from the asset store. */
export async function loadBackupWorkspace(id: string): Promise<LoadedBackup> {
  const text = await readBackupText(id);
  if (!text) return { ok: false, error: 'This version could not be read from storage.' };
  const parsed = safeDeserializeWorkspaceWithRepair(text);
  if (!parsed.success) return { ok: false, error: `This version does not open as a project (${parsed.error.message}). Save it as a file to keep it.` };
  const need = missingProjectDataIds(parsed.data);
  const found = need.length ? await loadAssetData(need) : new Map<string, string>();
  const workspace = fillProjectData(parsed.data, found);
  return {
    ok: true,
    workspace,
    repairs: parsed.repairs,
    missingPictures: (workspace.assets ?? []).filter((a) => !a.data).length,
    missingEvents: missingCytometryDataIds(workspace).length,
  };
}

/** A version as complete project-file text (pictures and events included where they are still stored). */
export async function backupProjectFileText(id: string): Promise<string | null> {
  const loaded = await loadBackupWorkspace(id);
  if (loaded.ok) return serializeWorkspace(loaded.workspace, { stripComputedSnapshot: true });
  const text = await readBackupText(id);
  if (!text) return null;
  try {
    const raw = JSON.parse(text) as { workspace?: unknown };
    await fillRawProjectData(raw.workspace && typeof raw.workspace === 'object' ? raw.workspace : raw);
    return JSON.stringify(raw);
  } catch {
    return text;
  }
}
