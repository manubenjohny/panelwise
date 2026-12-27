/** The `data:` address of a picture's bytes, made once per picture instead of at every redraw. */
import type { WorkspaceAsset } from '../schema/types.js';

const made = new WeakMap<object, { mimeType: string; data: string; uri: string }>();

export function assetDataUri(asset: Pick<WorkspaceAsset, 'mimeType' | 'data'>): string {
  const kept = made.get(asset);
  if (kept && kept.mimeType === asset.mimeType && kept.data === asset.data) return kept.uri;
  const uri = `data:${asset.mimeType};base64,${asset.data}`;
  made.set(asset, { mimeType: asset.mimeType, data: asset.data, uri });
  return uri;
}
