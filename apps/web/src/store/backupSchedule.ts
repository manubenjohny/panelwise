/**
 * Which earlier versions of the project to keep, and how to describe them. Pure functions
 * (no storage, no clock of their own) so the schedule is easy to test.
 *
 * Kept: the newest version; the latest "every 10 minutes" versions (about two hours of work);
 * the last version of each of the last 14 days; versions saved right before risky moments
 * (opening a file, a new project or example, restoring, a start-up repair) for 14 days; and
 * the single "latest changes" copy written when a project is too large for the quick
 * autosave. At most 40 versions and about 300 MB, oldest dropped first.
 */
import type { SigCurveWorkspace } from '@sigcurve/stat-core';
import { rawCytometryDataIds } from '@sigcurve/stat-data';

/** `auto`: every 10 minutes while the project changes; `before`: right before a risky moment; `autosave`: latest changes of a project too large for the quick autosave (one slot). */
export type BackupKind = 'auto' | 'before' | 'autosave';

export interface BackupCounts {
  figures: number;
  panels: number;
  tables: number;
  recordings: number;
  cytometry: number;
}

export interface BackupMeta {
  id: string;
  /** When it was saved (ms since 1970). */
  savedAt: number;
  kind: BackupKind;
  /** Why it was saved, in words: "Every 10 minutes", "Before: opened “x.panelwise”". */
  reason: string;
  projectName: string;
  /** File the project had been saved to, if any. */
  fileName?: string | null;
  counts: BackupCounts;
  /** Size of the stored project text (characters). */
  bytes: number;
  /** Hash of the stored text, to skip storing the same project twice in a row. */
  fingerprint: string;
  /** Pictures the version refers to (their bytes stay in the picture store). */
  assetIds: string[];
  /** Stored exactly as found at start-up (it may not open as a project). */
  raw?: boolean;
}

export interface BackupPolicy {
  /** "Every 10 minutes" versions kept. */
  recentAutos: number;
  /** Days for which the last version of the day is kept. */
  dailyDays: number;
  /** "Before …" versions kept, at most this many … */
  beforeKeep: number;
  /** … and for at most this many days. */
  beforeMaxAgeDays: number;
  /** Most versions in all. */
  maxVersions: number;
  /** Most stored characters in all. */
  maxBytes: number;
  /** Calendar day of a time (default: local date). */
  dayOf?: (ms: number) => string;
}

export const BACKUP_INTERVAL_MS = 10 * 60 * 1000;

export const DEFAULT_BACKUP_POLICY: BackupPolicy = {
  recentAutos: 12,
  dailyDays: 14,
  beforeKeep: 10,
  beforeMaxAgeDays: 14,
  maxVersions: 40,
  maxBytes: 300 * 1024 * 1024,
};

const DAY_MS = 24 * 60 * 60 * 1000;

function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Ids of the versions to keep (everything else may be deleted). */
export function versionsToKeep(versions: readonly BackupMeta[], now: number, policy: BackupPolicy = DEFAULT_BACKUP_POLICY): Set<string> {
  const dayOf = policy.dayOf ?? localDay;
  const sorted = [...versions].sort((a, b) => b.savedAt - a.savedAt || (a.id < b.id ? 1 : -1));
  const keep = new Set<string>();
  const pinned = new Set<string>();
  // The single "latest changes" slot and the newest version are never dropped.
  const slot = sorted.find((v) => v.kind === 'autosave');
  if (slot) pinned.add(slot.id);
  const newest = sorted.find((v) => v.kind !== 'autosave');
  if (newest) pinned.add(newest.id);
  for (const id of pinned) keep.add(id);

  let autos = 0;
  let befores = 0;
  const days = new Set<string>();
  for (const v of sorted) {
    if (v.kind === 'autosave') continue;
    const age = now - v.savedAt;
    if (v.kind === 'auto' && autos < policy.recentAutos) {
      autos++;
      keep.add(v.id);
    }
    if (v.kind === 'before' && befores < policy.beforeKeep && age < policy.beforeMaxAgeDays * DAY_MS) {
      befores++;
      keep.add(v.id);
    }
    if (age < policy.dailyDays * DAY_MS) {
      const day = dayOf(v.savedAt);
      if (!days.has(day)) {
        days.add(day);
        keep.add(v.id);
      }
    }
  }

  // Caps: drop the oldest kept versions (never the pinned ones) until within both limits.
  const kept = sorted.filter((v) => keep.has(v.id));
  let count = kept.length;
  let bytes = kept.reduce((s, v) => s + v.bytes, 0);
  for (let i = kept.length - 1; i >= 0 && (count > policy.maxVersions || bytes > policy.maxBytes); i--) {
    const v = kept[i]!;
    if (pinned.has(v.id)) continue;
    keep.delete(v.id);
    count--;
    bytes -= v.bytes;
  }
  return keep;
}

/** Take an "every 10 minutes" version now? Only when the project changed since the last one. */
export function rollingBackupDue(input: { now: number; lastBackupAt: number; changedSinceBackup: boolean; intervalMs?: number }): boolean {
  return input.changedSinceBackup && input.now - input.lastBackupAt >= (input.intervalMs ?? BACKUP_INTERVAL_MS);
}

/** Anything worth keeping: data, recordings, flow cytometry events, graphs, figure panels or pictures. */
export function workspaceHasBackupContent(ws: SigCurveWorkspace): boolean {
  return (
    ws.tables.length > 0 ||
    ws.plots.length > 0 ||
    (ws.traceSets?.length ?? 0) > 0 ||
    (ws.cytometrySets?.length ?? 0) > 0 ||
    (ws.assets?.length ?? 0) > 0 ||
    ws.layouts.some((l) => l.panels.length > 0)
  );
}

export function workspaceBackupCounts(ws: Pick<SigCurveWorkspace, 'layouts' | 'tables' | 'traceSets' | 'cytometrySets'>): BackupCounts {
  return {
    figures: ws.layouts?.length ?? 0,
    panels: (ws.layouts ?? []).reduce((s, l) => s + (l.panels?.length ?? 0), 0),
    tables: ws.tables?.length ?? 0,
    recordings: ws.traceSets?.length ?? 0,
    cytometry: ws.cytometrySets?.length ?? 0,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 figures · 7 panels · 3 tables · 1 recording". */
export function describeBackupCounts(c: BackupCounts): string {
  const parts = [plural(c.figures, 'figure'), plural(c.panels, 'panel'), plural(c.tables, 'table'), plural(c.recordings, 'recording')];
  if (c.cytometry > 0) parts.push(plural(c.cytometry, 'flow cytometry file'));
  return parts.join(' · ');
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Today 14:05", "Yesterday 09:12", "18 Dec 2026, 16:40" (local time). */
export function formatBackupTime(ms: number, now: number): string {
  const d = new Date(ms);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = localDay(now);
  if (localDay(ms) === today) return `Today ${hm}`;
  if (localDay(ms + DAY_MS) === today || localDay(now - DAY_MS) === localDay(ms)) return `Yesterday ${hm}`;
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${hm}`;
}

/** FNV-1a hash of a text with its length, as hex: equal texts give equal fingerprints. */
export function backupFingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16).padStart(8, '0')}-${text.length.toString(16)}`;
}

/** Counts, name and picture ids of project text that may not open as a project (best effort). */
export function looseBackupSummary(text: string): { projectName: string; counts: BackupCounts; assetIds: string[] } {
  try {
    const raw = JSON.parse(text) as { workspace?: unknown };
    const ws = (raw && typeof raw === 'object' && raw.workspace && typeof raw.workspace === 'object' ? raw.workspace : raw) as Partial<SigCurveWorkspace>;
    const arr = <T,>(v: T[] | undefined): T[] => (Array.isArray(v) ? v : []);
    return {
      projectName: typeof ws.name === 'string' && ws.name ? ws.name : 'Project',
      counts: workspaceBackupCounts({
        layouts: arr(ws.layouts).map((l) => ({ ...l, panels: arr(l?.panels) })),
        tables: arr(ws.tables),
        traceSets: arr(ws.traceSets),
        cytometrySets: arr(ws.cytometrySets),
      }),
      assetIds: [...arr(ws.assets).map((a) => a?.id).filter((id): id is string => typeof id === 'string'), ...rawCytometryDataIds(ws)],
    };
  } catch {
    return { projectName: 'Project', counts: { figures: 0, panels: 0, tables: 0, recordings: 0, cytometry: 0 }, assetIds: [] };
  }
}
