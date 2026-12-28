/**
 * `.sigcurve` project package: one file holding the whole project.
 *
 * A zip archive with
 *   - `mimetype`        — `application/vnd.sigcurve+zip` (stored, first entry)
 *   - `workspace.json`  — the canonical workspace, with asset bytes left out (`data: ""`)
 *   - `assets/<id>.<ext>` — each asset's original bytes (images, diagrams, …)
 *
 * Projects without assets can still be saved as plain `.panelwise.json`; both open the same way.
 * Pure TypeScript (zero DOM, zero Node builtins).
 */

import { parseWorkspace, type SigCurveWorkspace, type WorkspaceAsset } from '@sigcurve/stat-core/schema';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { base64ToBytes, bytesToBase64 } from '../image/base64.js';
import { serializeWorkspace } from './workspace.js';
import { safeParseWorkspaceWithRepair, type WorkspaceRepair } from './workspace-repair.js';
import { MAX_ZIP_UNPACKED_BYTES, readZipNative, writeZipNative, type ZipEntry } from './native-zip.js';
import { cytometryPackagePath, workspaceWithoutCytometryData } from './cytometry-data.js';

export const PROJECT_PACKAGE_EXTENSION = '.panelwise';
/** Extensions of packages saved by SigCurve, which open the same way. */
export const LEGACY_PROJECT_PACKAGE_EXTENSIONS = ['.sigcurve'] as const;
export const PROJECT_PACKAGE_MIME = 'application/vnd.sigcurve+zip';

const EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/tiff': 'tif',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'application/postscript': 'eps',
  'image/emf': 'emf',
  'application/vnd.sigcurve.vector+json': 'vector.json',
  'application/json': 'json',
};

/** Path of an asset inside a package. */
export function projectAssetPath(asset: Pick<WorkspaceAsset, 'id' | 'mimeType'>): string {
  const safe = asset.id.replace(/[^A-Za-z0-9_.-]/g, '_');
  return `assets/${safe}.${EXT_BY_MIME[asset.mimeType.toLowerCase()] ?? 'bin'}`;
}

/** True when the bytes start with a zip local-file header (a package, not JSON text). */
export function isProjectPackageBytes(bytes: Uint8Array): boolean {
  return isZipBytes(bytes);
}

function isZipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

/** Workspace with asset bytes removed (keeps every other asset field), flow cytometry event bytes included. */
export function workspaceWithoutAssetData(ws: SigCurveWorkspace): SigCurveWorkspace {
  const noEvents = workspaceWithoutCytometryData(ws);
  if (!noEvents.assets?.length) return noEvents;
  return { ...noEvents, assets: noEvents.assets.map((a) => ({ ...a, data: '' })) };
}

export interface PackWorkspaceOptions {
  stripComputedSnapshot?: boolean;
}

/** What a package holds, in order. */
function packageEntries(ws: SigCurveWorkspace, options: PackWorkspaceOptions): ZipEntry[] {
  const files: ZipEntry[] = [{ path: 'mimetype', bytes: strToU8(PROJECT_PACKAGE_MIME), store: true }];
  const json = serializeWorkspace(workspaceWithoutAssetData(ws), { stripComputedSnapshot: options.stripComputedSnapshot });
  files.push({ path: 'workspace.json', bytes: strToU8(json) });
  const used = new Set<string>();
  for (const asset of ws.assets ?? []) {
    if (!asset.data) continue;
    const path = projectAssetPath(asset);
    if (used.has(path)) throw new Error(`Two assets share the file name ${path}`);
    used.add(path);
    // Images are already compressed; store them as they are.
    files.push({ path, bytes: base64ToBytes(asset.data), store: /^image\/(png|jpeg)$/i.test(asset.mimeType) });
  }
  // Flow cytometry events: raw Float32 files next to workspace.json.
  for (const set of ws.cytometrySets ?? []) {
    if (!set.data) continue;
    const path = cytometryPackagePath(set);
    if (used.has(path)) throw new Error(`Two flow cytometry files share the file name ${path}`);
    used.add(path);
    files.push({ path, bytes: base64ToBytes(set.data) });
  }
  return files;
}

function zipEntries(entries: readonly ZipEntry[]): Uint8Array {
  const files: Zippable = {};
  for (const e of entries) files[e.path] = [e.bytes, { level: e.store ? 0 : 6 }];
  return zipSync(files, { mtime: new Date('2000-01-01T00:00:00Z') });
}

/** Build a `.sigcurve` package. */
export function packWorkspace(ws: SigCurveWorkspace, options: PackWorkspaceOptions = {}): Uint8Array {
  return zipEntries(packageEntries(ws, options));
}

/** The same package, compressed beside the window: a project full of pictures saves without a pause. */
export async function packWorkspaceAsync(ws: SigCurveWorkspace, options: PackWorkspaceOptions = {}): Promise<Uint8Array> {
  const entries = packageEntries(ws, options);
  return (await writeZipNative(entries)) ?? zipEntries(entries);
}

export interface ReadProjectResult {
  workspace: SigCurveWorkspace;
  format: 'package' | 'json';
  /** Assets listed in the project whose bytes were not found. */
  missingAssets: string[];
}

function decodeText(bytes: Uint8Array): string {
  const text = strFromU8(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * For the plain JavaScript unzip: refuses a package whose files, by their declared sizes, unpack
 * to more than the limit. (Each file is inflated into a buffer of its declared size, so none
 * can take more than it says.)
 */
function withinUnpackedLimit(): (file: { originalSize: number }) => boolean {
  let declared = 0;
  return (file) => {
    declared += file.originalSize;
    if (declared > MAX_ZIP_UNPACKED_BYTES) {
      throw new Error(`it unpacks to more than ${MAX_ZIP_UNPACKED_BYTES / (1024 * 1024 * 1024)} GB`);
    }
    return true;
  };
}

function unpackRaw(bytes: Uint8Array, unzipped?: Record<string, Uint8Array>): { raw: unknown; files: Record<string, Uint8Array> } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipped ?? unzipSync(bytes, { filter: withinUnpackedLimit() });
  } catch (err) {
    throw new Error(`Not a readable Panelwise package: ${err instanceof Error ? err.message : String(err)}`);
  }
  const ws = files['workspace.json'];
  if (!ws) throw new Error('This package has no workspace.json');
  let raw: unknown;
  try {
    raw = JSON.parse(decodeText(ws));
  } catch (err) {
    throw new Error(`Invalid workspace.json: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { raw, files };
}

function attachAssets(ws: SigCurveWorkspace, files: Record<string, Uint8Array>): { ws: SigCurveWorkspace; missing: string[] } {
  const events = attachCytometryData(ws, files);
  if (!events.ws.assets?.length) return events;
  return attachPictureAssets(events.ws, files, events.missing);
}

function attachCytometryData(ws: SigCurveWorkspace, files: Record<string, Uint8Array>): { ws: SigCurveWorkspace; missing: string[] } {
  const missing: string[] = [];
  if (!ws.cytometrySets?.some((s) => !s.data && s.keptEvents > 0)) return { ws, missing };
  const sets = ws.cytometrySets.map((s) => {
    if (s.data || s.keptEvents === 0) return s;
    const bytes = files[cytometryPackagePath(s)];
    if (!bytes) {
      missing.push(s.fileName || s.name || s.id);
      return s;
    }
    return { ...s, data: bytesToBase64(bytes) };
  });
  return { ws: { ...ws, cytometrySets: sets }, missing };
}

function attachPictureAssets(
  ws: SigCurveWorkspace,
  files: Record<string, Uint8Array>,
  alreadyMissing: string[],
): { ws: SigCurveWorkspace; missing: string[] } {
  if (!ws.assets?.length) return { ws, missing: alreadyMissing };
  const missing: string[] = [...alreadyMissing];
  const assets = ws.assets.map((a) => {
    if (a.data) return a;
    const bytes = files[projectAssetPath(a)];
    if (!bytes) {
      missing.push(a.name || a.id);
      return a;
    }
    return { ...a, data: bytesToBase64(bytes), byteLength: bytes.length };
  });
  return { ws: { ...ws, assets }, missing };
}

/** Read a `.sigcurve` package (throws on invalid content). */
export function unpackWorkspace(bytes: Uint8Array): ReadProjectResult {
  const { raw, files } = unpackRaw(bytes);
  const parsed = parseWorkspace(raw);
  const { ws, missing } = attachAssets(parsed, files);
  return { workspace: ws, format: 'package', missingAssets: missing };
}

/** Read project bytes in either format (package zip or `.panelwise.json` text). */
export function readProjectBytes(bytes: Uint8Array): ReadProjectResult {
  if (isZipBytes(bytes)) return unpackWorkspace(bytes);
  const text = decodeText(bytes);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Invalid .panelwise.json syntax: ${err instanceof Error ? err.message : String(err)}`);
  }
  return { workspace: parseWorkspace(raw), format: 'json', missingAssets: [] };
}

export type SafeReadProjectResult =
  | { success: true; data: SigCurveWorkspace; format: 'package' | 'json'; missingAssets: string[]; repairs: WorkspaceRepair[] }
  | { success: false; error: Error };

/**
 * Non-throwing `readProjectBytes`, shaped like `safeDeserializeWorkspace`. A setting the check
 * rejects is taken out (listed in `repairs`) instead of refusing the whole project.
 */
export function safeReadProjectBytes(bytes: Uint8Array): SafeReadProjectResult {
  return readSafely(bytes);
}

/** The same, with the package opened beside the window: a project full of pictures opens without a long pause. */
export async function safeReadProjectBytesAsync(bytes: Uint8Array): Promise<SafeReadProjectResult> {
  return readSafely(bytes, isZipBytes(bytes) ? ((await readZipNative(bytes)) ?? undefined) : undefined);
}

function readSafely(bytes: Uint8Array, unzipped?: Record<string, Uint8Array>): SafeReadProjectResult {
  try {
    if (isZipBytes(bytes)) {
      const { raw, files } = unpackRaw(bytes, unzipped);
      const parsed = safeParseWorkspaceWithRepair(raw);
      if (!parsed.success) return { success: false, error: parsed.error };
      const { ws, missing } = attachAssets(parsed.data, files);
      return { success: true, data: ws, format: 'package', missingAssets: missing, repairs: parsed.repairs };
    }
    const parsed = safeParseWorkspaceWithRepair(JSON.parse(decodeText(bytes)));
    if (!parsed.success) return { success: false, error: parsed.error };
    return { success: true, data: parsed.data, format: 'json', missingAssets: [], repairs: parsed.repairs };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err : new Error(String(err)) };
  }
}

/** True when a project should be saved as a package (it carries asset bytes). */
export function workspaceNeedsPackage(ws: SigCurveWorkspace): boolean {
  return Boolean(ws.assets?.some((a) => a.data));
}
