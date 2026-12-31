/**
 * A library item as one file (`.pwitem`): a zip, built like a project package, with
 *   - `mimetype`          — `application/vnd.panelwise.library-item+zip` (stored, first entry)
 *   - `item.json`         — the item (its parts, name, source, license, credit) and a list of its assets without their bytes
 *   - `preview.svg`       — a small picture of it, for a list (drawn by Panelwise; shown as a picture only, never run)
 *   - `assets/<id>.<ext>` — each asset's bytes, named as in a project package
 *
 * A library is a folder of such files. Pure TypeScript (zero DOM, zero Node builtins).
 */

import { buildIllustrationPanelScene, checkLibraryItem, libraryEntry, missingItemAssets, type LibraryEntry, type LibraryItem } from '@sigcurve/stat-core';
import type { WorkspaceAsset } from '@sigcurve/stat-core/schema';
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { exportSceneToSvg } from '../export/svg.js';
import { base64ToBytes, bytesToBase64 } from '../image/base64.js';
import { projectAssetPath } from './project-package.js';

export const LIBRARY_ITEM_EXTENSION = '.pwitem';
export const LIBRARY_ITEM_MIME = 'application/vnd.panelwise.library-item+zip';
/** An item's file may unpack to this much and no more. */
export const MAX_LIBRARY_ITEM_BYTES = 512 * 1024 * 1024;

export interface LibraryItemFile {
  item: LibraryItem;
  assets: WorkspaceAsset[];
  /** SVG text. */
  preview?: string;
}

/** A picture of an item at its real size, as the figure would draw it. */
export function libraryItemPreviewSvg(item: LibraryItem, assets: readonly WorkspaceAsset[]): string {
  const drawing = { id: 'item', name: item.name, widthMm: item.widthMm, heightMm: item.heightMm, nextPart: item.parts.length + 1, parts: item.parts, ...(item.look ? { look: item.look } : {}) };
  const scene = buildIllustrationPanelScene({ assets: [...assets], illustrations: [drawing] }, 'preview', { kind: 'illustration', illustrationId: 'item' }, item.widthMm, item.heightMm);
  return exportSceneToSvg(scene, { xmlDeclaration: false, pretty: false });
}

type ListedAsset = Omit<WorkspaceAsset, 'data'>;

/** Builds the file of an item. Its preview is drawn here when none is given. */
export function packLibraryItem(file: LibraryItemFile): Uint8Array {
  const lost = missingItemAssets(file.item, file.assets);
  if (lost.length) throw new Error('This item cannot be saved: a picture it needs is not in the project');
  const text = JSON.stringify(file.item.parts);
  const assets = file.assets.filter((a) => a.data && text.includes(`"${a.id}"`));
  const files: Zippable = { mimetype: [strToU8(LIBRARY_ITEM_MIME), { level: 0 }] };
  const listed: ListedAsset[] = assets.map(({ data: _bytes, ...rest }) => rest);
  files['item.json'] = [strToU8(JSON.stringify({ ...file.item, assets: listed }, null, 1)), { level: 6 }];
  files['preview.svg'] = [strToU8(file.preview ?? libraryItemPreviewSvg(file.item, assets)), { level: 6 }];
  for (const asset of assets) {
    const path = projectAssetPath(asset);
    if (files[path]) throw new Error(`Two assets share the file name ${path}`);
    files[path] = [base64ToBytes(asset.data), { level: /^image\/(png|jpeg)$/i.test(asset.mimeType) ? 0 : 6 }];
  }
  return zipSync(files, { mtime: new Date('2000-01-01T00:00:00Z') });
}

const isZip = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
const textOf = (bytes: Uint8Array): string => {
  const text = strFromU8(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
};

function unzip(bytes: Uint8Array, wanted?: (name: string) => boolean): Record<string, Uint8Array> {
  if (!isZip(bytes)) throw new Error('This file is not a Panelwise library item');
  let declared = 0;
  try {
    return unzipSync(bytes, {
      filter: (f) => {
        if (wanted && !wanted(f.name)) return false;
        declared += f.originalSize;
        if (declared > MAX_LIBRARY_ITEM_BYTES) throw new Error('it is too large');
        return true;
      },
    });
  } catch (err) {
    throw new Error(`This library item cannot be read: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function itemOf(files: Record<string, Uint8Array>): { item: LibraryItem; listed: ListedAsset[] } {
  const json = files['item.json'];
  if (!json) throw new Error('This file is not a Panelwise library item');
  let raw: unknown;
  try {
    raw = JSON.parse(textOf(json));
  } catch {
    throw new Error('This library item cannot be read: its list of parts is damaged');
  }
  const item = checkLibraryItem(raw);
  const given = (raw as { assets?: unknown }).assets;
  const listed = (Array.isArray(given) ? given : []).filter(
    (a): a is ListedAsset => !!a && typeof a === 'object' && typeof (a as ListedAsset).id === 'string' && typeof (a as ListedAsset).mimeType === 'string' && typeof (a as ListedAsset).name === 'string',
  );
  return { item, listed };
}

/** Reads the file of an item, with everything it needs to be placed. Throws with a sentence a user can read. */
export function readLibraryItemBytes(bytes: Uint8Array): LibraryItemFile {
  const files = unzip(bytes);
  const { item, listed } = itemOf(files);
  const assets: WorkspaceAsset[] = [];
  for (const a of listed) {
    const found = files[projectAssetPath(a)];
    if (found) assets.push({ ...a, data: bytesToBase64(found), byteLength: found.length });
  }
  if (missingItemAssets(item, assets).length) throw new Error('This library item is not whole: a picture it needs is not in its file');
  const preview = files['preview.svg'];
  return { item, assets, ...(preview ? { preview: textOf(preview) } : {}) };
}

/** What a list shows of an item: read without unpacking its assets. */
export function readLibraryItemSummary(bytes: Uint8Array): { entry: LibraryEntry; preview?: string } {
  const files = unzip(bytes, (name) => name === 'item.json' || name === 'preview.svg');
  const { item } = itemOf(files);
  const preview = files['preview.svg'];
  return { entry: libraryEntry(item), ...(preview ? { preview: textOf(preview) } : {}) };
}
