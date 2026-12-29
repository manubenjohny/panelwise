/**
 * Conventional File ▸ Open / Save / Save As for Panelwise project files (.panelwise.json).
 *
 * - Chromium browsers & WebView2: File System Access API, so Save overwrites the
 *   file the project was opened from / last saved to.
 * - Tauri desktop: native Open / Save As dialogs via the IPC bridge; Save overwrites the
 *   project file in place once it has been opened or saved (or opened from Explorer).
 * - Everything else (Safari, Firefox, automated tests): plain download / <input type=file>.
 */
import type { SigCurveWorkspace } from '@sigcurve/stat-core';
import {
  PROJECT_PACKAGE_EXTENSION,
  PROJECT_PACKAGE_MIME,
  packWorkspaceAsync,
  serializeWorkspace,
  workspaceNeedsPackage,
} from '@sigcurve/stat-data';
import {
  isDesktopRuntime,
  openFileWithDesktopDialog,
  readOpenedDesktopFile,
  saveFileWithDesktopDialog,
  saveProjectToDesktopPath,
} from './desktopBridge';
import { slugFilename, triggerFileDownload } from './importers';
import { rememberRecentProject } from './recentProjects';

export const PROJECT_EXTENSION = '.panelwise.json';
export const OPEN_ACCEPT =
  '.panelwise.json,.panelwise,.sigcurve.json,.sigcurve,.zip,.json,.pzfx,.prism,.csv,.tsv,.txt,.xlsx,.xls,.xml,.fcs';

interface WritableLike {
  write: (data: Blob) => Promise<void>;
  close: () => Promise<void>;
}

interface FileHandleLike {
  name: string;
  createWritable: () => Promise<WritableLike>;
  getFile?: () => Promise<File>;
}

interface PickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<FileHandleLike>;
  showOpenFilePicker?: (options?: {
    multiple?: boolean;
    types?: Array<{ description: string; accept: Record<string, string[]> }>;
    excludeAcceptAllOption?: boolean;
  }) => Promise<FileHandleLike[]>;
}

/** Handle of the file the current project lives in (not serializable, session only). */
let currentHandle: FileHandleLike | null = null;

/** Desktop only: absolute path of the project file, so File ▸ Save can overwrite it. */
let currentDesktopPath: string | null = null;

export function forgetProjectHandle(): void {
  setProjectOrigin(null);
}

/**
 * The file a project was opened from, which is where File ▸ Save writes it back.
 * Lives for the session only, and belongs to one project: it is set when that project
 * opens or is saved, and forgotten when another project takes its place.
 */
export interface ProjectOrigin {
  handle?: FileHandleLike | null;
  desktopPath?: string | null;
}

/** Counts the projects opened: a save that began under another count finishes after its project left. */
let projectTurn = 0;

/** The open project now lives in this file (null: in no file yet, so Save asks where). */
export function setProjectOrigin(origin: ProjectOrigin | null): void {
  projectTurn++;
  currentHandle = origin?.handle ?? null;
  setDesktopProjectPath(origin?.desktopPath ?? null);
  // The welcome window lists it among the recent projects (kept on this computer only).
  if (origin) void rememberRecentProject(origin);
}

/** Asks "Save changes?" before another project takes the open one's place. Set by the window. */
let replaceGuard: ((action: () => void) => void) | null = null;

export function setReplaceGuard(guard: ((action: () => void) => void) | null): void {
  replaceGuard = guard;
}

/** Runs the action (which replaces the open project) once unsaved changes are saved or given up. */
export function askBeforeReplacing(action: () => void): void {
  if (replaceGuard) replaceGuard(action);
  else action();
}

function baseName(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

export function isProjectFileName(name: string): boolean {
  return /\.(panelwise|sigcurve)(\.json)?$/i.test(name);
}

/** Desktop: remember where the open project lives (e.g. a file opened from Explorer). */
export function setDesktopProjectPath(path: string | null): void {
  currentDesktopPath = path && isProjectFileName(baseName(path)) ? path : null;
}

function pickerWindow(): PickerWindow | null {
  if (typeof window === 'undefined') return null;
  const automated = typeof navigator !== 'undefined' && Boolean(navigator.webdriver);
  return automated ? null : (window as PickerWindow);
}

function isAbort(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError');
}

export function defaultProjectFileName(ws: SigCurveWorkspace): string {
  return slugFilename(ws.name || 'Untitled project', workspaceNeedsPackage(ws) ? 'panelwise' : 'panelwise.json');
}

function isPackageFileName(name: string | null | undefined): boolean {
  return Boolean(name && /\.(panelwise|sigcurve)$/i.test(name));
}

/**
 * File name a save offers. A project that was never saved is offered its own name. A remembered
 * name that cannot hold what is written now (`.panelwise.json` once there are pictures, or the
 * `.zip` that 1.1.0 wrote by mistake) keeps its base and gets the right ending.
 */
export function suggestedProjectFileName(ws: SigCurveWorkspace, currentFileName: string | null, asPackage: boolean): string {
  if (!currentFileName) return defaultProjectFileName(ws);
  const fits = asPackage ? isPackageFileName(currentFileName) : /\.json$/i.test(currentFileName);
  if (fits) return currentFileName;
  const base = currentFileName
    .replace(/\.(json|zip)$/i, '')
    .replace(/\.(panelwise|sigcurve)$/i, '')
    .trim();
  return base ? base + (asPackage ? PROJECT_PACKAGE_EXTENSION : PROJECT_EXTENSION) : defaultProjectFileName(ws);
}

/**
 * What a save writes: a `.panelwise` package (one file with images and diagrams) when the
 * project has assets or already lives in a package, else plain `.panelwise.json`. Files saved
 * by SigCurve (`.sigcurve`, `.sigcurve.json`) open the same way.
 */
export async function projectSavePayload(
  ws: SigCurveWorkspace,
  currentFileName?: string | null,
): Promise<{ bytes: Uint8Array; mimeType: string; asPackage: boolean }> {
  const asPackage = workspaceNeedsPackage(ws) || isPackageFileName(currentFileName);
  if (asPackage) {
    return { bytes: await packWorkspaceAsync(ws, { stripComputedSnapshot: true }), mimeType: PROJECT_PACKAGE_MIME, asPackage };
  }
  const json = serializeWorkspace(ws, { stripComputedSnapshot: true });
  return { bytes: new TextEncoder().encode(json), mimeType: 'application/json', asPackage };
}

/** Project title shown in the title bar: file name without extension, else workspace name. */
export function projectDisplayName(fileName: string | null, ws: SigCurveWorkspace): string {
  if (fileName) return fileName.replace(/\.(panelwise|sigcurve)(\.json)?$/i, '').replace(/\.json$/i, '');
  return ws.name || 'Untitled project';
}

export interface SaveOutcome {
  /** File name the project was saved as, or null when the user cancelled. */
  fileName: string | null;
  /** True when the browser could only offer a download (no overwrite-in-place). */
  downloaded: boolean;
  /**
   * True when another project was opened while this one was being written. The file holds the
   * project that was saved; the project now open is not tied to that file, and is not "saved".
   */
  replaced?: boolean;
}

/**
 * Save the project. `saveAs` forces a new file choice; otherwise the current file is
 * overwritten when the platform allows it.
 */
export async function saveProject(
  ws: SigCurveWorkspace,
  options: { saveAs?: boolean; currentFileName?: string | null } = {},
): Promise<SaveOutcome> {
  // An empty remembered name means "never saved", the same as none.
  options = { ...options, currentFileName: options.currentFileName?.trim() || null };
  // Where this project lives is read now, before any waiting: packing a project full of pictures
  // takes a moment, and another project opened in that moment brings its own file with it. This
  // save writes to the file of the project it was asked to save, and never ties the other to it.
  const turn = projectTurn;
  const ownHandle = currentHandle;
  const ownDesktopPath = currentDesktopPath;
  const stillOpen = () => projectTurn === turn;
  const done = (out: SaveOutcome): SaveOutcome => (stillOpen() ? out : { ...out, replaced: true });
  const payload = await projectSavePayload(ws, options.currentFileName);
  const blob = new Blob([new Uint8Array(payload.bytes)], { type: payload.mimeType });
  // A project that gained images/diagrams moves from .panelwise.json to a .panelwise package:
  // never write zip bytes under a .json name, so such a save becomes a Save As.
  const formatChanged = payload.asPackage && !isPackageFileName(options.currentFileName);
  const suggested = suggestedProjectFileName(ws, options.currentFileName ?? null, payload.asPackage);
  if (formatChanged) options = { ...options, saveAs: true };

  // 1. Overwrite the file we already have a handle for.
  if (!options.saveAs && ownHandle && ownHandle.name === options.currentFileName) {
    try {
      const w = await ownHandle.createWritable();
      await w.write(blob);
      await w.close();
      void rememberRecentProject({ handle: ownHandle });
      return done({ fileName: ownHandle.name, downloaded: false });
    } catch (err) {
      if (isAbort(err)) return { fileName: null, downloaded: false };
      if (stillOpen()) currentHandle = null; // permission revoked → fall through to Save As
    }
  }

  // 2. Tauri desktop: overwrite the open project file, else a native Save As dialog.
  if (isDesktopRuntime()) {
    const bytes = payload.bytes;
    if (!options.saveAs && ownDesktopPath && baseName(ownDesktopPath) === options.currentFileName) {
      try {
        const written = await saveProjectToDesktopPath(ownDesktopPath, bytes);
        void rememberRecentProject({ desktopPath: ownDesktopPath });
        return done({ fileName: baseName(written), downloaded: false });
      } catch {
        if (stillOpen()) currentDesktopPath = null; // moved, deleted or read-only → fall through to Save As
      }
    }
    const path = await saveFileWithDesktopDialog(suggested, bytes, payload.mimeType);
    if (!path) return { fileName: null, downloaded: false };
    if (stillOpen()) setDesktopProjectPath(path);
    void rememberRecentProject({ desktopPath: path });
    return done({ fileName: baseName(path), downloaded: false });
  }

  // 3. File System Access API Save As.
  const pw = pickerWindow();
  if (pw?.showSaveFilePicker) {
    try {
      const handle = await pw.showSaveFilePicker({
        suggestedName: suggested,
        types: payload.asPackage
          ? [{ description: 'Panelwise Project', accept: { 'application/zip': [PROJECT_PACKAGE_EXTENSION] } }]
          : [{ description: 'Panelwise Project', accept: { 'application/json': [PROJECT_EXTENSION, '.json'] } }],
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      if (stillOpen()) currentHandle = handle;
      void rememberRecentProject({ handle });
      return done({ fileName: handle.name, downloaded: false });
    } catch (err) {
      if (isAbort(err)) return { fileName: null, downloaded: false };
      // fall through to download
    }
  }

  // 4. Plain download.
  if (payload.asPackage) triggerFileDownload(suggested, payload.bytes, payload.mimeType);
  else triggerFileDownload(suggested, new TextDecoder().decode(payload.bytes), 'application/json;charset=utf-8');
  return done({ fileName: suggested, downloaded: true });
}

/** A picked file, with the place it lives in. */
export interface PickedFile {
  file: File;
  origin: ProjectOrigin | null;
}

/**
 * Ask the user for a file to open. Resolves to null when cancelled.
 * The file comes with the place it lives in, which the caller hands to the project once it
 * has really opened (setProjectOrigin): until then Save still belongs to the project on screen.
 */
export async function pickFileToOpen(): Promise<PickedFile | null> {
  if (isDesktopRuntime()) {
    const entry = await openFileWithDesktopDialog('project');
    if (!entry) return null;
    const { name, bytes } = await readOpenedDesktopFile(entry);
    return { file: new File([new Uint8Array(bytes)], name), origin: { desktopPath: entry.path } };
  }
  const pw = pickerWindow();
  if (pw?.showOpenFilePicker) {
    try {
      const [handle] = await pw.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Panelwise Projects & Data',
            accept: {
              'application/json': ['.json'],
              'application/octet-stream': ['.panelwise', '.sigcurve', '.zip', '.pzfx', '.prism', '.xlsx', '.xls', '.fcs'],
              'text/plain': ['.csv', '.tsv', '.txt', '.xml'],
            },
          },
        ],
      });
      if (!handle?.getFile) return null;
      const file = await handle.getFile();
      return { file, origin: isProjectFileName(file.name) || /\.json$/i.test(file.name) ? { handle } : null };
    } catch (err) {
      if (isAbort(err)) return null;
      // fall through to <input type=file>
    }
  }
  if (typeof document === 'undefined') return null;
  return new Promise<PickedFile | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = OPEN_ACCEPT;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      resolve(file ? { file, origin: null } : null);
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}

export const SPREADSHEET_ACCEPT = '.xlsx,.xlsm,.xls,.csv,.tsv,.txt';

/** Ask for an Excel workbook (or CSV/TSV) to run through the Import Excel dialog. */
export async function pickSpreadsheetFile(): Promise<File | null> {
  if (isDesktopRuntime()) {
    const entry = await openFileWithDesktopDialog('spreadsheet');
    if (!entry) return null;
    const { name, bytes } = await readOpenedDesktopFile(entry);
    return new File([new Uint8Array(bytes)], name);
  }
  const pw = pickerWindow();
  if (pw?.showOpenFilePicker) {
    try {
      const [handle] = await pw.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'Spreadsheets',
            accept: {
              'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xlsm'],
              'application/vnd.ms-excel': ['.xls'],
              'text/csv': ['.csv', '.tsv', '.txt'],
            },
          },
        ],
      });
      return handle?.getFile ? await handle.getFile() : null;
    } catch (err) {
      if (isAbort(err)) return null;
      // fall through to <input type=file>
    }
  }
  if (typeof document === 'undefined') return null;
  return new Promise<File | null>((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = SPREADSHEET_ACCEPT;
    input.style.display = 'none';
    input.dataset.testid = 'excel-file-input';
    input.addEventListener('change', () => {
      const file = input.files?.[0] ?? null;
      input.remove();
      resolve(file);
    });
    input.addEventListener('cancel', () => {
      input.remove();
      resolve(null);
    });
    document.body.appendChild(input);
    input.click();
  });
}
