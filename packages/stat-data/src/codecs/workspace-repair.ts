/**
 * Opening a project that a check rejects: take out only what cannot be read, one piece at a
 * time and as little as possible, so the rest of the project opens, and say what was taken out.
 * A whole project is never given up because one setting is out of range.
 */
import { condenseProvenance, safeParseWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';

export interface WorkspaceRepair {
  /** Where it was, in words: "Figure 1 › panel 4 › scale bar › µm per pixel". */
  where: string;
  /** Why it could not be read. */
  problem: string;
  /** Where it was in the saved project. */
  path: (string | number)[];
}

export type RepairedWorkspaceParse =
  | { success: true; data: SigCurveWorkspace; repairs: WorkspaceRepair[] }
  | { success: false; error: Error };

type PathKey = string | number;

const MAX_REPAIRS = 200;

const KEY_WORDS: Record<string, string> = {
  scaleBar: 'scale bar',
  umPerPixel: 'µm per pixel',
  lengthUm: 'length (µm)',
  layouts: 'figure',
  panels: 'panel',
  plots: 'graph',
  tables: 'table',
  traceSets: 'recording',
  analyses: 'analysis',
  assets: 'picture',
  annotations: 'mark',
  insets: 'structure',
};

function words(key: string): string {
  return KEY_WORDS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

/** "Figure 1 › panel 4 › scale bar", naming list items by their own names where they have one. */
export function describeWorkspacePath(root: unknown, path: readonly PathKey[]): string {
  const parts: string[] = [];
  let node: unknown = root;
  for (let i = 0; i < path.length; i++) {
    const key = path[i]!;
    const next = node != null && typeof node === 'object' ? (node as Record<PathKey, unknown>)[key] : undefined;
    if (typeof key === 'number') {
      const named = next && typeof next === 'object' ? (next as { name?: unknown; title?: unknown }) : undefined;
      const name = typeof named?.name === 'string' && named.name.trim() ? named.name : typeof named?.title === 'string' && named.title.trim() ? named.title : '';
      const list = typeof path[i - 1] === 'string' ? words(path[i - 1] as string) : 'item';
      if (parts.length && parts[parts.length - 1] === list) parts.pop();
      parts.push(name || `${list} ${key + 1}`);
    } else if (key !== 'content') {
      parts.push(words(key));
    }
    node = next;
  }
  return parts.join(' › ') || 'project';
}

function nodeAt(root: unknown, path: readonly PathKey[]): { parent: unknown; key: PathKey } | null {
  let node: unknown = root;
  for (let i = 0; i < path.length - 1; i++) {
    if (node == null || typeof node !== 'object') return null;
    node = (node as Record<PathKey, unknown>)[path[i]!];
  }
  if (node == null || typeof node !== 'object') return null;
  return { parent: node, key: path[path.length - 1]! };
}

/** Remove what sits at `path`; false when nothing is there to remove. */
function removeAt(root: unknown, path: readonly PathKey[]): boolean {
  const at = nodeAt(root, path);
  if (!at) return false;
  const { parent, key } = at;
  if (Array.isArray(parent)) {
    if (typeof key !== 'number' || key < 0 || key >= parent.length) return false;
    parent.splice(key, 1);
    return true;
  }
  const obj = parent as Record<string, unknown>;
  if (!(String(key) in obj)) return false;
  delete obj[String(key)];
  return true;
}

/**
 * Parse a project, and if the check rejects part of it, take that part out and try again: first
 * the setting itself, then (when the setting is required) the smallest thing around it. The top
 * level of the project (its lists of tables, graphs, figures…) is never removed.
 */
export function safeParseWorkspaceWithRepair(raw: unknown): RepairedWorkspaceParse {
  const first = safeParseWorkspace(raw);
  if (first.success) return { success: true, data: withShortLog(first.data), repairs: [] };
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { success: false, error: first.error as unknown as Error };
  }
  let work: unknown;
  try {
    work = JSON.parse(JSON.stringify(raw));
  } catch {
    return { success: false, error: first.error as unknown as Error };
  }
  const repairs: WorkspaceRepair[] = [];
  // How many levels above the reported spot the next removal for the same complaint goes.
  const climb = new Map<string, number>();
  let lastError: unknown = first.error;
  for (let round = 0; round < MAX_REPAIRS; round++) {
    const parsed = safeParseWorkspace(work);
    if (parsed.success) return { success: true, data: withShortLog(parsed.data), repairs };
    lastError = parsed.error;
    const issue = parsed.error.issues[0];
    if (!issue) break;
    const path = issue.path as PathKey[];
    const key = `${issue.code}|${path.join('.')}`;
    let target = path.slice(0, Math.max(0, path.length - (climb.get(key) ?? 0)));
    let removed = false;
    while (target.length >= 2) {
      const where = describeWorkspacePath(work, target);
      if (removeAt(work, target)) {
        // Taking out the thing around an earlier repair covers that repair: say it once.
        const covered = (p: readonly PathKey[]) => p.length > target.length && target.every((k, i) => p[i] === k);
        for (let i = repairs.length - 1; i >= 0; i--) if (covered(repairs[i]!.path)) repairs.splice(i, 1);
        repairs.push({ where, problem: issue.message, path: [...target] });
        removed = true;
        break;
      }
      target = target.slice(0, -1);
    }
    if (!removed) break;
    climb.set(key, path.length - target.length + 1);
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  return { success: false, error: new Error(`This project could not be read: ${message}`) };
}

/** A project as the program opens it: runs of look-only edits in its change log are one line each. */
function withShortLog(workspace: SigCurveWorkspace): SigCurveWorkspace {
  const log = condenseProvenance(workspace.provenance);
  return log === workspace.provenance ? workspace : { ...workspace, provenance: log };
}

/** `safeDeserializeWorkspace` that repairs what it can (see `safeParseWorkspaceWithRepair`). */
export function safeDeserializeWorkspaceWithRepair(jsonText: string): RepairedWorkspaceParse {
  const cleaned = jsonText.charCodeAt(0) === 0xfeff ? jsonText.slice(1) : jsonText;
  let raw: unknown;
  try {
    raw = JSON.parse(cleaned);
  } catch (err) {
    return { success: false, error: new Error(`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`) };
  }
  return safeParseWorkspaceWithRepair(raw);
}

/** One sentence for the person: what was reset so the project could open. */
export function describeWorkspaceRepairs(repairs: readonly WorkspaceRepair[]): string {
  if (repairs.length === 0) return '';
  const places = [...new Set(repairs.map((r) => r.where))];
  const shown = places.slice(0, 4).join('; ');
  const more = places.length > 4 ? ` and ${places.length - 4} more` : '';
  return `${places.length === 1 ? 'One setting' : `${places.length} settings`} this version could not read ${places.length === 1 ? 'was' : 'were'} reset so the rest opens: ${shown}${more}.`;
}
