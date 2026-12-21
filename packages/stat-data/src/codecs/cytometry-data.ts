/**
 * Flow cytometry event bytes kept apart from the project text, the way picture bytes are.
 *
 * The open project and a `.panelwise.json` file carry each set's events inline
 * (`CytometrySet.data`). The autosaved copy and earlier versions leave them out and keep them
 * in the asset store under `cytometryDataAssetId(set)`; a `.panelwise` package keeps them as
 * `cytometry/<id>.f32` files next to `workspace.json`.
 *
 * Pure TypeScript (zero DOM, zero Node builtins).
 */
import { cytometryDataAssetId, type CytometrySet, type SigCurveWorkspace } from '@sigcurve/stat-core';

/** Path of a set's event bytes inside a `.panelwise` package. */
export function cytometryPackagePath(set: Pick<CytometrySet, 'id' | 'dataAssetId'>): string {
  return `cytometry/${cytometryDataAssetId(set).replace(/[^A-Za-z0-9_.-]/g, '_')}.f32`;
}

/** Workspace whose cytometry sets refer to their event bytes instead of carrying them (same object when there are none). */
export function workspaceWithoutCytometryData(ws: SigCurveWorkspace): SigCurveWorkspace {
  if (!ws.cytometrySets?.some((s) => s.data)) return ws;
  return {
    ...ws,
    cytometrySets: ws.cytometrySets.map((s) => {
      if (!s.data) return s;
      const { data: _bytes, ...rest } = s;
      return { ...rest, dataAssetId: cytometryDataAssetId(s) };
    }),
  };
}

/** Event bytes the project carries, by asset id (what the asset store keeps). */
export function cytometryDataEntries(ws: Pick<SigCurveWorkspace, 'cytometrySets'>): Array<{ id: string; data: string }> {
  return (ws.cytometrySets ?? []).filter((s) => s.data).map((s) => ({ id: cytometryDataAssetId(s), data: s.data! }));
}

/** Asset ids of sets whose event bytes are not in the project. */
export function missingCytometryDataIds(ws: Pick<SigCurveWorkspace, 'cytometrySets'>): string[] {
  return (ws.cytometrySets ?? []).filter((s) => !s.data && s.keptEvents > 0).map((s) => cytometryDataAssetId(s));
}

/** Workspace with missing event bytes filled in from `found` (same object when nothing changes). */
export function fillCytometryData(ws: SigCurveWorkspace, found: ReadonlyMap<string, string>): SigCurveWorkspace {
  if (!ws.cytometrySets?.some((s) => !s.data && found.has(cytometryDataAssetId(s)))) return ws;
  return {
    ...ws,
    cytometrySets: ws.cytometrySets.map((s) => {
      const bytes = s.data ? undefined : found.get(cytometryDataAssetId(s));
      return bytes ? { ...s, data: bytes } : s;
    }),
  };
}

interface RawSet {
  id?: unknown;
  dataAssetId?: unknown;
  data?: unknown;
  keptEvents?: unknown;
}

function rawSets(rawWorkspace: unknown): RawSet[] {
  if (!rawWorkspace || typeof rawWorkspace !== 'object') return [];
  const sets = (rawWorkspace as { cytometrySets?: unknown }).cytometrySets;
  return Array.isArray(sets) ? sets.filter((s): s is RawSet => Boolean(s) && typeof s === 'object' && typeof (s as RawSet).id === 'string') : [];
}

function rawAssetId(s: RawSet): string {
  return cytometryDataAssetId({ id: s.id as string, dataAssetId: typeof s.dataAssetId === 'string' ? s.dataAssetId : undefined });
}

/** Like `missingCytometryDataIds`, for project text that may not pass the schema (a raw parsed workspace object). */
export function rawMissingCytometryDataIds(rawWorkspace: unknown): string[] {
  return rawSets(rawWorkspace).filter((s) => !s.data).map(rawAssetId);
}

/** Asset ids of every set in a raw parsed workspace object (with or without bytes). */
export function rawCytometryDataIds(rawWorkspace: unknown): string[] {
  return rawSets(rawWorkspace).map(rawAssetId);
}

/** Fill event bytes into a raw parsed workspace object, in place. */
export function fillRawCytometryData(rawWorkspace: unknown, found: ReadonlyMap<string, string>): void {
  for (const s of rawSets(rawWorkspace)) {
    if (s.data) continue;
    const bytes = found.get(rawAssetId(s));
    if (bytes) s.data = bytes;
  }
}
