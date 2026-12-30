/**
 * Assets named by their content: the id is made from the SHA-256 of the bytes, so equal bytes get the same
 * id and are stored once, whoever adds them. Assets of pictures and imported drawings keep their own ids and
 * are never shared with these.
 */

import type { SigCurveWorkspace, WorkspaceAsset } from '../schema/types.js';
import { bytesToBase64 } from '../traces/samples.js';
import { sha256Hex } from './sha256.js';

/** `drawing` a finished picture, `structure` a structure as it was read, `file` a file as the user gave it. */
export type ContentAssetKind = 'drawing' | 'structure' | 'file';

export function contentAsset(kind: ContentAssetKind, name: string, mimeType: string, bytes: Uint8Array): WorkspaceAsset {
  const contentHash = sha256Hex(bytes);
  return { id: `${kind}-${contentHash.slice(0, 32)}`, name, mimeType, data: bytesToBase64(bytes), byteLength: bytes.length, contentHash };
}

/** The project with these assets. One that is there already is not added again; one whose bytes were lost gets them back. */
export function withContentAssets(ws: SigCurveWorkspace, add: readonly WorkspaceAsset[]): SigCurveWorkspace {
  let assets = ws.assets ?? [];
  for (const a of add) {
    const there = assets.find((x) => x.id === a.id);
    if (!there) assets = [...assets, a];
    else if (!there.data) assets = assets.map((x) => (x === there ? { ...a, name: x.name } : x));
  }
  return assets === ws.assets ? ws : { ...ws, assets };
}

/** Takes those of the named assets out of the project that no figure and no illustration uses. */
export function withoutUnusedAssets(ws: SigCurveWorkspace, ids: readonly (string | undefined)[]): SigCurveWorkspace {
  const text = JSON.stringify([ws.layouts, ws.illustrations]);
  const gone = new Set(ids.filter((id) => id !== undefined && !text.includes(id)));
  return gone.size && ws.assets?.some((a) => gone.has(a.id)) ? { ...ws, assets: ws.assets.filter((a) => !gone.has(a.id)) } : ws;
}
