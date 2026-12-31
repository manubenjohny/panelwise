/**
 * Opening a project that a check rejects: take out only what cannot be read, one piece at a
 * time and as little as possible, so the rest of the project opens, and say what was taken out.
 * A whole project is never given up because one setting is out of range.
 */
import { unlinkAnalysesOfOtherData, withTextsThatFit, type IllustrationPart } from '@sigcurve/stat-core';
import { condenseProvenance, newerProjectMessage, safeParseWorkspace, type SigCurveWorkspace } from '@sigcurve/stat-core/schema';

export interface WorkspaceRepair {
  /** Where it was, in words: "Figure 1 › panel 4 › scale bar › µm per pixel". */
  where: string;
  /** Why it could not be read. */
  problem: string;
  /** Where it was in the saved project. */
  path: (string | number)[];
  /** For a repair that is not a setting put back to its default: what was done, as a sentence. */
  note?: string;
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
  illustrations: 'illustration',
  parts: 'part',
};

function words(key: string): string {
  return KEY_WORDS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

/**
 * For a complaint about a part of a drawing, or about the settings one of its states holds for a part: the
 * texts of that part cut to what can be kept, in place. Null when no text of it is too long.
 */
function cutLongTexts(work: unknown, path: readonly PathKey[]): { who: string; cut: { what: string; had: number; most: number }[] } | null {
  if (path[0] !== 'illustrations' || typeof path[1] !== 'number') return null;
  const drawing = (work as { illustrations?: { name?: string; parts?: IllustrationPart[]; states?: { name?: string; overrides?: { partId?: string; params?: unknown }[] }[] }[] }).illustrations?.[path[1]];
  if (!drawing) return null;
  const named = (part: IllustrationPart): string => `${drawing.name?.trim() || 'the drawing'} › ${part.name?.trim() || 'a part'}`;
  if (path[2] === 'parts' && typeof path[3] === 'number') {
    const part = drawing.parts?.[path[3]];
    const fitted = part && typeof part.params === 'object' && part.params ? withTextsThatFit(part) : null;
    if (!part || !fitted) return null;
    (part as { params: unknown }).params = fitted.part.params;
    return { who: named(part), cut: fitted.cut };
  }
  if (path[2] === 'states' && typeof path[3] === 'number' && path[4] === 'overrides' && typeof path[5] === 'number') {
    const state = drawing.states?.[path[3]];
    const override = state?.overrides?.[path[5]];
    const part = drawing.parts?.find((p) => p.id === override?.partId);
    const fitted = part && override?.params && typeof override.params === 'object' ? withTextsThatFit({ ...part, params: override.params } as IllustrationPart) : null;
    if (!part || !override || !fitted) return null;
    override.params = fitted.part.params;
    return { who: `${named(part)} in ${state?.name?.trim() || 'a state'}`, cut: fitted.cut };
  }
  return null;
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
  if (first.success) return opened(first.data, []);
  const newer = newerProjectMessage(raw);
  if (newer) return { success: false, error: new Error(newer) };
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
    if (parsed.success) return opened(parsed.data, repairs);
    lastError = parsed.error;
    const issue = parsed.error.issues[0];
    if (!issue) break;
    const path = issue.path as PathKey[];
    // A text of a drawing that is longer than a project can hold is cut to that length. Taking it out instead
    // would take the part along where the text is required: a label is nothing without its text.
    const cut = cutLongTexts(work, path);
    if (cut) {
      const where = describeWorkspacePath(work, path);
      for (const c of cut.cut) {
        const [had, most] = [c.had.toLocaleString('en-US'), c.most.toLocaleString('en-US')];
        repairs.push({ where, problem: issue.message, path: [...path], note: `The ${c.what} of ${cut.who} had ${had} characters, and at most ${most} can be kept. Its first ${most} characters are kept. The file itself still holds all of it until this project is saved over it.` });
      }
      continue;
    }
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

/** A project that reads: its log made short, and what does not hold together put right, with a note for each. */
function opened(data: SigCurveWorkspace, repairs: WorkspaceRepair[]): RepairedWorkspaceParse {
  const ids = withOwnSourceIds(withShortLog(data));
  const links = withSoundLinks(ids.workspace);
  return { success: true, data: links.workspace, repairs: [...repairs, ...ids.repairs, ...links.repairs] };
}

/**
 * A table never shares its id with a calculated table (a transform, or measurements taken from
 * a recording): under a shared id the calculations read the calculated one while the table view
 * and the graphs showed the table. The calculated one gets an id of its own, and whatever used
 * the shared id goes on reading it, as the calculations did, so no reported number changes.
 * Programs do not write such projects; files edited by hand can hold them.
 */
function withOwnSourceIds(ws: SigCurveWorkspace): { workspace: SigCurveWorkspace; repairs: WorkspaceRepair[] } {
  const tableIds = new Set(ws.tables.map((t) => t.id));
  const measurements = ws.traceMeasurements ?? [];
  if (!ws.transforms.some((t) => tableIds.has(t.id)) && !measurements.some((m) => tableIds.has(m.id))) {
    return { workspace: ws, repairs: [] };
  }
  const taken = new Set<string>([
    ...tableIds,
    ...ws.transforms.map((t) => t.id),
    ...measurements.map((m) => m.id),
    ...ws.analyses.map((a) => a.id),
    ...ws.plots.map((p) => p.id),
  ]);
  const renamed = new Map<string, string>();
  const repairs: WorkspaceRepair[] = [];
  const giveOwnId = (node: { id: string; name: string }, kind: 'transform' | 'measurements', list: string, index: number) => {
    if (!tableIds.has(node.id) || renamed.has(node.id)) return;
    let id = `${node.id}-${kind}`;
    for (let n = 2; taken.has(id); n++) id = `${node.id}-${kind}-${n}`;
    taken.add(id);
    renamed.set(node.id, id);
    const table = ws.tables.find((t) => t.id === node.id);
    const [what, short, own] =
      kind === 'transform'
        ? [`transform "${node.name}"`, 'the transform', 'The transform now has its own']
        : [`the measurements "${node.name}"`, 'the measurements', 'The measurements now have their own'];
    repairs.push({
      where: what,
      problem: 'shared its id with a table',
      path: [list, index],
      note: `Table "${table?.name ?? node.id}" and ${what} had the same internal id. ${own}, and the graphs and analyses that used that id read ${short}, as the calculations already did. Please check them.`,
    });
  };
  // The transform comes first: under an id all three share, its output is what the calculations read.
  ws.transforms.forEach((t, i) => giveOwnId(t, 'transform', 'transforms', i));
  const measurementIds = new Map<string, string>();
  measurements.forEach((m, i) => {
    if (!tableIds.has(m.id)) return;
    if (renamed.has(m.id)) {
      // The id went to a transform of the same id: these measurements only need one nobody else has.
      let id = `${m.id}-measurements`;
      for (let n = 2; taken.has(id); n++) id = `${m.id}-measurements-${n}`;
      taken.add(id);
      measurementIds.set(m.id, id);
      return;
    }
    giveOwnId(m, 'measurements', 'traceMeasurements', i);
    measurementIds.set(m.id, renamed.get(m.id)!);
  });
  const moved = (id: string) => renamed.get(id) ?? id;
  const transformRenamed = new Set(ws.transforms.filter((t) => tableIds.has(t.id)).map((t) => t.id));
  return {
    workspace: {
      ...ws,
      transforms: ws.transforms.map((t) =>
        // A renamed transform that named the shared id as its own source meant the table.
        transformRenamed.has(t.id)
          ? { ...t, id: moved(t.id), sourceId: t.sourceId === t.id ? t.sourceId : moved(t.sourceId) }
          : { ...t, sourceId: moved(t.sourceId) },
      ),
      ...(ws.traceMeasurements
        ? { traceMeasurements: measurements.map((m) => (measurementIds.has(m.id) ? { ...m, id: measurementIds.get(m.id)! } : m)) }
        : {}),
      analyses: ws.analyses.map((a) => (renamed.has(a.sourceId) ? { ...a, sourceId: moved(a.sourceId) } : a)),
      plots: ws.plots.map((p) => (renamed.has(p.sourceId) ? { ...p, sourceId: moved(p.sourceId) } : p)),
    },
    repairs,
  };
}

/** A graph draws only analyses of its own data: links to an analysis that reads another table are taken off. */
function withSoundLinks(ws: SigCurveWorkspace): { workspace: SigCurveWorkspace; repairs: WorkspaceRepair[] } {
  const { workspace, unlinked } = unlinkAnalysesOfOtherData(ws);
  const repairs = unlinked.map(({ plotId, analysisId }): WorkspaceRepair => {
    const plot = ws.plots.find((p) => p.id === plotId);
    const analysis = ws.analyses.find((a) => a.id === analysisId);
    return {
      where: `graph "${plot?.name ?? plotId}"`,
      problem: 'was linked to an analysis of other data',
      path: ['plots', ws.plots.findIndex((p) => p.id === plotId), 'analysisIds'],
      note: `Graph "${plot?.name ?? plotId}" no longer draws "${analysis?.name ?? analysisId}", because that analysis reads other data than the graph shows.`,
    };
  });
  return { workspace, repairs };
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
  const said: string[] = [];
  const places = [...new Set(repairs.filter((r) => !r.note).map((r) => r.where))];
  if (places.length > 0) {
    const shown = places.slice(0, 4).join('; ');
    const more = places.length > 4 ? ` and ${places.length - 4} more` : '';
    said.push(`${places.length === 1 ? 'One setting' : `${places.length} settings`} this version could not read ${places.length === 1 ? 'was' : 'were'} reset so the rest opens: ${shown}${more}.`);
  }
  const notes = [...new Set(repairs.flatMap((r) => (r.note ? [r.note] : [])))];
  said.push(...notes.slice(0, 3));
  if (notes.length > 3) said.push(`${notes.length - 3} more of the same kind.`);
  return said.join(' ');
}
