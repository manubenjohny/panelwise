/**
 * Recent projects: the project files opened or saved on this computer lately, listed in the
 * welcome window so that one click opens one again.
 *
 * The list (file name, folder where known, when) is kept in this browser's localStorage and the
 * files' handles in its IndexedDB. Both stay on this computer: nothing here goes into a project
 * file, an export or the earlier versions, and nothing is sent anywhere.
 *
 * There is a list only where a file opened now can be opened again in a later session:
 * - A browser with the File System Access API keeps a handle to the file, and asks for
 *   permission again when it needs to.
 * - A browser that only uploads and downloads has no way back to the file: no list.
 * - The desktop app keeps the list itself, in its own data folder (`createDesktopRecentProjects`):
 *   only project files that were opened or saved through its dialogs are on it, and only a file
 *   on it can be opened again by its path.
 */
import {
  clearDesktopRecentProjects,
  forgetDesktopRecentProject,
  isDesktopRuntime,
  listDesktopRecentProjects,
  readOpenedDesktopFile,
  rememberDesktopRecentProject,
  reopenDesktopRecentProject,
} from './desktopBridge';
import type { ProjectOrigin } from './projectFile';

/** localStorage key of the list. Not part of the project, its autosave or its earlier versions. */
export const RECENT_PROJECTS_KEY = 'panelwise:recent-projects:v1';
export const MAX_RECENT_PROJECTS = 6;

export interface RecentProject {
  id: string;
  /** The file's name, as in "plate-3.panelwise.json". */
  name: string;
  /** The folder it is in, where that is known (a browser does not tell). */
  folder?: string;
  /** When it was last opened or saved here (ms since 1970). */
  usedAt: number;
}

// ---------------------------------------------------------------------------------------------
// Plain functions
// ---------------------------------------------------------------------------------------------

const NONE: RecentProject[] = [];

function newestFirst(list: RecentProject[]): RecentProject[] {
  // Stable: two files used in the same millisecond keep their order.
  return list
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.usedAt - a.entry.usedAt || a.index - b.index)
    .map((x) => x.entry);
}

/** The stored list as it is read back: anything that is not an entry is left out. Newest first. */
export function parseRecentProjects(text: string | null | undefined): RecentProject[] {
  if (!text) return [];
  let stored: unknown;
  try {
    stored = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  const out: RecentProject[] = [];
  for (const item of stored) {
    if (!item || typeof item !== 'object') continue;
    const { id, name, folder, usedAt } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !id || seen.has(id)) continue;
    if (typeof name !== 'string' || !name.trim()) continue;
    if (typeof usedAt !== 'number' || !Number.isFinite(usedAt)) continue;
    seen.add(id);
    out.push({ id, name, usedAt, ...(typeof folder === 'string' && folder.trim() ? { folder } : {}) });
  }
  return newestFirst(out).slice(0, MAX_RECENT_PROJECTS);
}

/** The list with `entry` in it (in place of the one with its id), newest first, at most `max` long. */
export function addRecentProject(list: readonly RecentProject[], entry: RecentProject, max = MAX_RECENT_PROJECTS): RecentProject[] {
  return newestFirst([entry, ...list.filter((e) => e.id !== entry.id)]).slice(0, Math.max(0, max));
}

/**
 * A folder short enough for one line. A long one keeps its start and its last folders, with the
 * middle left out: "C:\…\Assays\Plate 3".
 */
export function shortenFolder(folder: string, max = 36): string {
  if (folder.length <= max) return folder;
  const sep = folder.includes('\\') ? '\\' : '/';
  const parts = folder.split(sep);
  // The start: the drive ("C:"), the first folder of "/home/…", or the server of "\\server\…".
  let headEnd = 0;
  while (headEnd < parts.length - 1 && parts[headEnd] === '') headEnd++;
  const head = parts.slice(0, headEnd + 1);
  let tail: string[] = [];
  for (let i = parts.length - 1; i > headEnd; i--) {
    const longer = [parts[i], ...tail];
    if ([...head, '…', ...longer].join(sep).length > max) break;
    tail = longer;
  }
  if (tail.length > 0 && tail.length < parts.length - head.length) return [...head, '…', ...tail].join(sep);
  // One long name, or nothing that fits: both ends of the text.
  const keep = Math.max(2, max - 1);
  const front = Math.ceil(keep / 2);
  return `${folder.slice(0, front)}…${folder.slice(folder.length - (keep - front))}`;
}

/** When a file was last used, in plain words: "today", "yesterday", or the date. */
export function describeLastUsed(usedAt: number, now: number = Date.now()): string {
  const startOfDay = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const days = Math.round((startOfDay(now) - startOfDay(usedAt)) / 86_400_000);
  // A clock that was set back does not make it "tomorrow".
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  const then = new Date(usedAt);
  const sameYear = then.getFullYear() === new Date(now).getFullYear();
  return then.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

// ---------------------------------------------------------------------------------------------
// The list and its files
// ---------------------------------------------------------------------------------------------

type PermissionAnswer = 'granted' | 'denied' | 'prompt';
type PermissionAsk = (options?: { mode?: 'read' | 'readwrite' }) => Promise<PermissionAnswer>;

/** A File System Access file handle, with what a handle kept between sessions needs. */
export type RecentFileHandle = NonNullable<ProjectOrigin['handle']> & {
  queryPermission?: PermissionAsk;
  requestPermission?: PermissionAsk;
  isSameEntry?: (other: unknown) => Promise<boolean>;
};

/** Where the handles are kept, by the id of their entry. Every call is best-effort and never throws. */
export interface RecentHandleStore {
  get: (id: string) => Promise<RecentFileHandle | null>;
  /** False when the handle could not be kept. */
  put: (id: string, handle: RecentFileHandle) => Promise<boolean>;
  remove: (ids: readonly string[]) => Promise<void>;
  clear: () => Promise<void>;
}

export interface RecentProjectsEnv {
  /** Can a file opened now be opened again in a later session? */
  supported: () => boolean;
  /** The stored list as text (null: none). */
  read: () => string | null;
  /** Store the list (null: remove it). */
  write: (text: string | null) => void;
  handles: RecentHandleStore;
  now?: () => number;
  newId?: () => string;
}

/**
 * Why an entry did not open: its file is 'gone' (moved, renamed, deleted), the browser gave no
 * 'permission' to read it, or it is 'unreadable' for another reason.
 */
export type RecentProblemReason = 'gone' | 'permission' | 'unreadable';

export interface RecentProblem {
  id: string;
  name: string;
  reason: RecentProblemReason;
  /** A sentence for the user. */
  message: string;
}

export type RecentLookup =
  | {
      ok: true;
      name: string;
      /** The place the project lives in: File ▸ Save writes back to it. */
      origin: ProjectOrigin;
      /** The file as it is now. */
      read: () => Promise<File>;
    }
  | { ok: false; problem: RecentProblem };

function errorName(err: unknown): string {
  return err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
}

function randomId(): string {
  return `recent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface RecentProjects {
  /** The list, newest first. The same array until it changes. Empty where there is no list. */
  list: () => RecentProject[];
  /** Calls `listener` after the list changed. Returns the way to stop. */
  subscribe: (listener: () => void) => () => void;
  /** Read the list from storage again (another window changed it). */
  refresh: () => void;
  /** A project was opened from, or saved to, this file. Never throws. */
  remember: (origin: ProjectOrigin | null | undefined) => Promise<void>;
  /** Take one entry off the list. */
  forget: (id: string) => Promise<void>;
  /** Empty the list. */
  clear: () => Promise<void>;
  /** The file of an entry, ready to be read, or why it cannot be. Never throws. */
  find: (id: string) => Promise<RecentLookup>;
}

export function createRecentProjects(env: RecentProjectsEnv): RecentProjects {
  let cache: RecentProject[] | null = null;
  const listeners = new Set<() => void>();
  const now = env.now ?? (() => Date.now());
  const newId = env.newId ?? randomId;

  // One change at a time, so "is this file on the list already?" sees the change before it.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>, otherwise: T): Promise<T> => {
    const next = queue.then(job, job).catch(() => otherwise);
    queue = next;
    return next;
  };

  const list = (): RecentProject[] => {
    if (!env.supported()) return NONE;
    if (!cache) {
      let text: string | null = null;
      try {
        text = env.read();
      } catch {
        // Storage that cannot be read holds no list.
      }
      const read = parseRecentProjects(text);
      cache = read.length > 0 ? read : NONE;
    }
    return cache;
  };

  const told = () => {
    for (const listener of [...listeners]) listener();
  };

  const store = (next: RecentProject[]) => {
    cache = next.length > 0 ? next : NONE;
    try {
      env.write(next.length > 0 ? JSON.stringify(next) : null);
    } catch {
      // Storage is full or switched off: the list lasts until the page closes.
    }
    told();
  };

  /** Is `handle` the file of `entry`? */
  const sameFile = async (handle: RecentFileHandle, entry: RecentProject): Promise<boolean> => {
    const kept = await env.handles.get(entry.id);
    // An entry that lost its handle is this file's if it has its name: the entry works again.
    if (!kept) return entry.name === handle.name;
    if (kept === handle) return true;
    if (typeof handle.isSameEntry !== 'function') return entry.name === handle.name;
    try {
      return await handle.isSameEntry(kept);
    } catch {
      return false;
    }
  };

  const remember: RecentProjects['remember'] = (origin) =>
    inTurn(async () => {
      const handle = (origin?.handle ?? null) as RecentFileHandle | null;
      // A project opened by its path (the desktop app) is not listed: see the top of this file.
      if (!handle || !handle.name || !env.supported()) return;
      const current = list();
      let id: string | null = null;
      for (const entry of current) {
        if (await sameFile(handle, entry)) {
          id = entry.id;
          break;
        }
      }
      id ??= newId();
      // No handle kept, no entry: it could not be opened from the list.
      if (!(await env.handles.put(id, handle))) return;
      const next = addRecentProject(current, { id, name: handle.name, usedAt: now() });
      const dropped = current.filter((e) => !next.some((n) => n.id === e.id)).map((e) => e.id);
      if (dropped.length > 0) await env.handles.remove(dropped);
      store(next);
    }, undefined);

  const forget: RecentProjects['forget'] = (id) =>
    inTurn(async () => {
      const current = list();
      if (current.some((e) => e.id === id)) store(current.filter((e) => e.id !== id));
      await env.handles.remove([id]);
    }, undefined);

  const clear: RecentProjects['clear'] = () =>
    inTurn(async () => {
      if (list().length > 0) store([]);
      await env.handles.clear();
    }, undefined);

  const find: RecentProjects['find'] = async (id) => {
    const entry = list().find((e) => e.id === id);
    const name = entry?.name ?? 'This file';
    const problem = (reason: RecentProblemReason, message: string): RecentLookup => ({
      ok: false,
      problem: { id, name, reason, message },
    });
    try {
      const handle = entry ? await env.handles.get(id) : null;
      const getFile = handle?.getFile;
      if (!handle || !getFile) {
        return problem('gone', `Panelwise can no longer reach "${name}" from this list. Use Open… to find it.`);
      }
      // A handle kept from an earlier session is read only after the browser's own question.
      let allowed: PermissionAnswer = handle.queryPermission ? await handle.queryPermission({ mode: 'read' }) : 'granted';
      if (allowed !== 'granted' && handle.requestPermission) allowed = await handle.requestPermission({ mode: 'read' });
      if (allowed !== 'granted') {
        return problem('permission', `Your browser did not let Panelwise read "${name}". Click it again and allow it.`);
      }
      // It is still there, and can be read.
      await getFile.call(handle);
      return { ok: true, name: handle.name, origin: { handle }, read: () => getFile.call(handle) };
    } catch (err) {
      const kind = errorName(err);
      if (kind === 'NotFoundError') {
        return problem('gone', `"${name}" was not found. It may have been moved, renamed or deleted.`);
      }
      if (kind === 'NotAllowedError' || kind === 'SecurityError') {
        return problem('permission', `Your browser did not let Panelwise read "${name}". Click it again and allow it.`);
      }
      return problem('unreadable', `"${name}" could not be opened.`);
    }
  };

  return {
    list,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh: () => {
      cache = null;
      told();
    },
    remember,
    forget,
    clear,
    find,
  };
}

// ---------------------------------------------------------------------------------------------
// The desktop app
// ---------------------------------------------------------------------------------------------

/** What the desktop program offers: it keeps the list, and reads a file only once it is reopened from it. */
export interface DesktopRecentBridge {
  list: () => Promise<ReadonlyArray<{ path: string; name: string; folder?: string; usedAt: number }>>;
  remember: (path: string) => Promise<void>;
  /** Rejects with a text that starts with "not found" when the file is gone. */
  reopen: (path: string) => Promise<{ path: string; name: string }>;
  forget: (path: string) => Promise<void>;
  clear: () => Promise<void>;
  read: (file: { path: string; name: string }) => Promise<File>;
}

/**
 * The recent projects of the desktop app. An entry's id is its path. The list is read from the
 * program when first asked for (empty until it arrives) and again after every change.
 */
export function createDesktopRecentProjects(bridge: DesktopRecentBridge): RecentProjects {
  let cache: RecentProject[] = NONE;
  let asked = false;
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const load = (): Promise<void> => {
    asked = true;
    loading ??= bridge
      .list()
      .then(
        (entries) => {
          const next = (Array.isArray(entries) ? entries : [])
            .filter((e) => e && typeof e.path === 'string' && e.path && typeof e.name === 'string')
            .slice(0, MAX_RECENT_PROJECTS)
            .map((e): RecentProject => ({ id: e.path, name: e.name, ...(e.folder ? { folder: e.folder } : {}), usedAt: Number(e.usedAt) || 0 }));
          // The same array until something changes, as `list` promises.
          if (JSON.stringify(next) === JSON.stringify(cache)) return;
          cache = next.length > 0 ? next : NONE;
          for (const listener of [...listeners]) listener();
        },
        () => {
          // A desktop program from before the list existed: no list.
        },
      )
      .finally(() => {
        loading = null;
      });
    return loading;
  };

  const reload = async () => {
    // A read that began before the change may be stale: wait for it, then read again.
    if (loading) await loading;
    await load();
  };

  const find: RecentProjects['find'] = async (id) => {
    const name = cache.find((e) => e.id === id)?.name ?? 'This file';
    try {
      const opened = await bridge.reopen(id);
      return { ok: true, name: opened.name, origin: { desktopPath: opened.path }, read: () => bridge.read(opened) };
    } catch (err) {
      const text = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
      const gone = text.startsWith('not found');
      return {
        ok: false,
        problem: {
          id,
          name,
          reason: gone ? 'gone' : 'unreadable',
          message: gone ? `"${name}" was not found. It may have been moved, renamed or deleted.` : `"${name}" could not be opened.`,
        },
      };
    }
  };

  return {
    list: () => {
      if (!asked) void load();
      return cache;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh: () => void reload(),
    remember: async (origin) => {
      const path = origin?.desktopPath;
      if (!path) return;
      try {
        await bridge.remember(path);
      } catch {
        // Not a project file, or not one opened through the program: it is not listed.
        return;
      }
      await reload();
    },
    forget: async (id) => {
      try {
        await bridge.forget(id);
      } catch {
        // The list could not be written: it stays as it is.
      }
      await reload();
    },
    clear: async () => {
      try {
        await bridge.clear();
      } catch {
        // As above.
      }
      await reload();
    },
    find,
  };
}

// ---------------------------------------------------------------------------------------------
// This browser
// ---------------------------------------------------------------------------------------------

/**
 * True in a browser that can keep a handle to a picked file (File System Access API) and has
 * somewhere to keep it (IndexedDB).
 *
 * False in the desktop app, whose files are opened by path: it keeps a list of its own
 * (`createDesktopRecentProjects`).
 */
export function canReopenFilesLater(): boolean {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return false;
  if (isDesktopRuntime()) return false;
  return typeof (window as { showOpenFilePicker?: unknown }).showOpenFilePicker === 'function';
}

const DB_NAME = 'panelwise-recent-projects';
const HANDLES = 'handles';

/** The handles, in an IndexedDB database of their own (not the pictures' and not the earlier versions'). */
function indexedDbHandles(): RecentHandleStore {
  let dbPromise: Promise<IDBDatabase | null> | null = null;
  const open = (): Promise<IDBDatabase | null> => {
    dbPromise ??= new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') {
          resolve(null);
          return;
        }
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains(HANDLES)) req.result.createObjectStore(HANDLES);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  };
  /** One transaction on the handles; resolves to whether it went through. */
  const change = async (work: (store: IDBObjectStore) => void): Promise<boolean> => {
    const db = await open();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(HANDLES, 'readwrite');
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
        work(tx.objectStore(HANDLES));
      } catch {
        resolve(false);
      }
    });
  };
  return {
    get: async (id) => {
      const db = await open();
      if (!db) return null;
      return new Promise((resolve) => {
        try {
          const req = db.transaction(HANDLES, 'readonly').objectStore(HANDLES).get(id);
          req.onsuccess = () => resolve((req.result as RecentFileHandle | undefined) ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    },
    put: (id, handle) => change((store) => void store.put(handle, id)),
    remove: async (ids) => {
      await change((store) => {
        for (const id of ids) store.delete(id);
      });
    },
    clear: async () => {
      await change((store) => void store.clear());
    },
  };
}

function browserRecentProjects(): RecentProjects {
  return createRecentProjects({
    supported: canReopenFilesLater,
    read: () => window.localStorage.getItem(RECENT_PROJECTS_KEY),
    write: (text) => {
      if (text === null) window.localStorage.removeItem(RECENT_PROJECTS_KEY);
      else window.localStorage.setItem(RECENT_PROJECTS_KEY, text);
    },
    handles: indexedDbHandles(),
  });
}

function desktopRecentProjects(): RecentProjects {
  return createDesktopRecentProjects({
    list: listDesktopRecentProjects,
    remember: rememberDesktopRecentProject,
    reopen: reopenDesktopRecentProject,
    forget: forgetDesktopRecentProject,
    clear: clearDesktopRecentProjects,
    read: async (file) => {
      const { name, bytes } = await readOpenedDesktopFile(file);
      return new File([new Uint8Array(bytes)], name);
    },
  });
}

// Chosen at first use: by then the page knows whether it runs in the desktop app.
let chosen: RecentProjects | null = null;
const recent = (): RecentProjects => (chosen ??= isDesktopRuntime() ? desktopRecentProjects() : browserRecentProjects());

/** The recent projects of this computer, newest first (the same array until the list changes). */
export const listRecentProjects: RecentProjects['list'] = () => recent().list();
export const rememberRecentProject: RecentProjects['remember'] = (origin) => recent().remember(origin);
export const forgetRecentProject: RecentProjects['forget'] = (id) => recent().forget(id);
export const clearRecentProjects: RecentProjects['clear'] = () => recent().clear();
export const findRecentProject: RecentProjects['find'] = (id) => recent().find(id);

const NO_RECENT_PROJECTS: RecentProject[] = [];
/** For `useSyncExternalStore` where the page is drawn without a window: there is no list. */
export const noRecentProjects = (): RecentProject[] => NO_RECENT_PROJECTS;

/** For `useSyncExternalStore`: tells when the list changed, here or in another window. */
export function subscribeRecentProjects(listener: () => void): () => void {
  const stop = recent().subscribe(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === RECENT_PROJECTS_KEY || e.key === null) recent().refresh();
  };
  const win = typeof window !== 'undefined' && typeof window.addEventListener === 'function' ? window : null;
  win?.addEventListener('storage', onStorage);
  return () => {
    stop();
    win?.removeEventListener('storage', onStorage);
  };
}
