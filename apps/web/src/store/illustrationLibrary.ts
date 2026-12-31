/**
 * My library: a folder on this computer that holds item files (`.pwitem`). The folder is chosen by the user and
 * opened through the browser's own folder access; its handle is remembered so that it need not be chosen again.
 * Where the program cannot keep a folder open, an item is saved as one file and placed from one file.
 *
 * Nothing is sent anywhere, and a project never needs the library: placing an item copies it into the project.
 */
import { libraryItemFileName, type LibraryEntry } from '@sigcurve/stat-core';
import { LIBRARY_ITEM_EXTENSION, LIBRARY_ITEM_MIME, packLibraryItem, readLibraryItemBytes, readLibraryItemSummary, type LibraryItemFile } from '@sigcurve/stat-data';

/** A place that holds item files. */
export interface LibraryFolder {
  name: string;
  /** The names of the item files in it. */
  names(): Promise<string[]>;
  read(fileName: string): Promise<Uint8Array>;
  write(fileName: string, bytes: Uint8Array): Promise<void>;
}

export interface LibraryListing {
  fileName: string;
  /** Absent when the file could not be read. */
  entry?: LibraryEntry;
  /** A picture of the item as SVG text. Show it as a picture only (an `img`), never as part of the page. */
  preview?: string;
  problem?: string;
}

const told = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const isItemName = (name: string): boolean => name.toLowerCase().endsWith(LIBRARY_ITEM_EXTENSION);

/** A folder kept in memory: for tests, and for a session without folder access. */
export function memoryLibraryFolder(name = 'Library', files: Map<string, Uint8Array> = new Map()): LibraryFolder & { files: Map<string, Uint8Array> } {
  return {
    name,
    files,
    names: async () => [...files.keys()].filter(isItemName),
    read: async (fileName) => {
      const bytes = files.get(fileName);
      if (!bytes) throw new Error(`${fileName} is no longer in the folder`);
      return bytes;
    },
    write: async (fileName, bytes) => void files.set(fileName, bytes),
  };
}

// ---- the browser's folder access -----------------------------------------------------------------------

interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Uint8Array): Promise<void>; close(): Promise<void> }>;
}
interface DirectoryHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileHandleLike | DirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandleLike>;
  queryPermission?(options: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
}
type PickerWindow = Window & { showDirectoryPicker?: (options?: { id?: string; mode?: 'readwrite' }) => Promise<DirectoryHandleLike> };

/** Whether this program can keep a folder open as a library here. */
export function canKeepLibraryFolder(): boolean {
  return typeof window !== 'undefined' && typeof (window as PickerWindow).showDirectoryPicker === 'function';
}

function folderOf(handle: DirectoryHandleLike): LibraryFolder {
  return {
    name: handle.name,
    names: async () => {
      const out: string[] = [];
      for await (const entry of handle.values()) if (entry.kind === 'file' && isItemName(entry.name)) out.push(entry.name);
      return out;
    },
    read: async (fileName) => new Uint8Array(await (await (await handle.getFileHandle(fileName)).getFile()).arrayBuffer()),
    write: async (fileName, bytes) => {
      const w = await (await handle.getFileHandle(fileName, { create: true })).createWritable();
      await w.write(bytes);
      await w.close();
    },
  };
}

const DB_NAME = 'panelwise-library';
function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(undefined);
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      try {
        const req = run(open.result.transaction('handles', mode).objectStore('handles'));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(undefined);
      } catch {
        resolve(undefined);
      }
    };
  });
}

/** Asks the user for the folder of the library, and remembers it. Null when they closed the window without choosing. */
export async function chooseLibraryFolder(): Promise<LibraryFolder | null> {
  const pick = (window as PickerWindow).showDirectoryPicker;
  if (!pick) throw new Error('This program cannot keep a library folder open here. Save an item as a file instead');
  let handle: DirectoryHandleLike;
  try {
    handle = await pick.call(window, { id: 'panelwise-library', mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw new Error(`The folder could not be opened: ${told(err)}`);
  }
  await withStore('readwrite', (s) => s.put(handle, 'folder'));
  return folderOf(handle);
}

/**
 * The folder chosen last time. `needsAsk`: the browser wants the user to allow it again, which takes a click:
 * call `allow` from one.
 */
export async function rememberedLibraryFolder(): Promise<{ folder: LibraryFolder; needsAsk: boolean; allow: () => Promise<boolean> } | null> {
  const handle = (await withStore('readonly', (s) => s.get('folder') as IDBRequest<DirectoryHandleLike | undefined>)) ?? null;
  if (!handle || handle.kind !== 'directory') return null;
  const state = handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt' as const) : 'granted';
  if (state === 'denied') return null;
  return {
    folder: folderOf(handle),
    needsAsk: state !== 'granted',
    allow: async () => (handle.requestPermission ? (await handle.requestPermission({ mode: 'readwrite' }).catch(() => 'denied' as const)) === 'granted' : true),
  };
}

// ---- items ---------------------------------------------------------------------------------------------

/** What a folder holds, by name. A file that cannot be read is listed with the reason. */
export async function listLibrary(folder: LibraryFolder): Promise<LibraryListing[]> {
  const names = await folder.names();
  const out = await Promise.all(
    names.map(async (fileName): Promise<LibraryListing> => {
      try {
        return { fileName, ...readLibraryItemSummary(await folder.read(fileName)) };
      } catch (err) {
        return { fileName, problem: told(err) };
      }
    }),
  );
  return out.sort((a, b) => (a.entry?.name ?? a.fileName).localeCompare(b.entry?.name ?? b.fileName, undefined, { sensitivity: 'base', numeric: true }));
}

/** Saves an item into a folder under its name; a second item of the same name gets a number. Returns the file name. */
export async function saveToLibrary(folder: LibraryFolder, file: LibraryItemFile): Promise<string> {
  const taken = new Set((await folder.names()).map((n) => n.toLowerCase()));
  const base = libraryItemFileName(file.item.name, '');
  let fileName = `${base}${LIBRARY_ITEM_EXTENSION}`;
  for (let n = 2; taken.has(fileName.toLowerCase()); n += 1) fileName = `${base} ${n}${LIBRARY_ITEM_EXTENSION}`;
  await folder.write(fileName, packLibraryItem(file));
  return fileName;
}

export async function readFromLibrary(folder: LibraryFolder, fileName: string): Promise<LibraryItemFile> {
  return readLibraryItemBytes(await folder.read(fileName));
}

/** Reads an item file the user gave. Throws with a sentence a user can read. */
export async function readLibraryItemFile(file: File): Promise<LibraryItemFile> {
  return readLibraryItemBytes(new Uint8Array(await file.arrayBuffer()));
}

/** Saves an item as one file where the user says: for a session without a library folder. False when they chose nowhere. */
export async function saveLibraryItemAs(file: LibraryItemFile): Promise<boolean> {
  const bytes = packLibraryItem(file);
  const suggestedName = libraryItemFileName(file.item.name, LIBRARY_ITEM_EXTENSION);
  const pick = (window as Window & { showSaveFilePicker?: (o: unknown) => Promise<FileHandleLike> }).showSaveFilePicker;
  if (pick) {
    try {
      const handle = await pick.call(window, { suggestedName, types: [{ description: 'Panelwise library item', accept: { [LIBRARY_ITEM_MIME]: [LIBRARY_ITEM_EXTENSION] } }] });
      const w = await handle.createWritable();
      await w.write(bytes);
      await w.close();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return false;
      throw new Error(`The item could not be saved: ${told(err)}`);
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: LIBRARY_ITEM_MIME }));
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

/** The address of a preview for an `img`. */
export const previewAddress = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
