/**
 * Copying parts of a drawing and pasting them: into the same drawing, another one, or a drawing of another
 * project. Duplicate is the two in one step. Like `project.ts`, nothing given is changed.
 *
 *     const copied = copyParts(ws, illustrationId, ['part-1', 'part-2']);
 *     const pasted = pasteParts(ws, illustrationId, copied, { by: [3, 3] });
 */
import type { IllustrationPart, PartAttachment } from '../schema/illustration-types.js';
import type { SigCurveWorkspace, WorkspaceAsset } from '../schema/types.js';
import { round3 } from '../structure/draw-paths.js';
import { withContentAssets } from './content-assets.js';
import { freeGroupId } from './groups.js';
import { partPageBox, type Point } from './part-geometry.js';
import { illustrationOf, partOf, withIllustration } from './project.js';
import { timelineAsCopy } from './timeline-recording.js';

type HeldPart = IllustrationPart & { attachEnd?: PartAttachment };

/** Parts as they were when they were copied, with all they need to be drawn elsewhere. */
export interface CopiedParts {
  workspaceId: string;
  illustrationId: string;
  /** The size of the page they were copied from, mm. */
  pageMm: [number, number];
  /** The parts and their modifications, in the order of the drawing. */
  parts: IllustrationPart[];
  /** Which of them were asked for: a modification that only came along with its part is not among them. */
  asked: string[];
  /** The parts they sat on that did not come along, as they were: pasted in place, a part sits there again. */
  hosts: IllustrationPart[];
  /** The pictures and structure files they use. */
  assets: WorkspaceAsset[];
}

/** Takes a copy of parts. The modifications of a part come with it; one that is asked for with its part comes once. */
export function copyParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[]): CopiedParts {
  const d = illustrationOf(ws, illustrationId);
  for (const id of partIds) partOf(ws, illustrationId, id);
  const asked = new Set(partIds);
  const chosen = d.parts.filter((p) => asked.has(p.id));
  const withItsPart = (p: IllustrationPart): boolean => p.type === 'ptm' && p.attach !== undefined && asked.has(p.attach.to);
  const parts = chosen
    .filter((p) => !withItsPart(p))
    .flatMap((p) => (p.type === 'ptm' ? [p] : [p, ...d.parts.filter((m) => m.type === 'ptm' && m.attach?.to === p.id)]));
  const here = new Set(parts.map((p) => p.id));
  const satOn = new Set(parts.flatMap((p) => [p.attach?.to, (p as HeldPart).attachEnd?.to]).filter((id): id is string => id !== undefined && !here.has(id)));
  const text = JSON.stringify(parts);
  return {
    workspaceId: ws.id,
    illustrationId,
    pageMm: [d.widthMm, d.heightMm],
    parts,
    asked: chosen.map((p) => p.id),
    hosts: d.parts.filter((p) => satOn.has(p.id)),
    assets: (ws.assets ?? []).filter((a) => text.includes(`"${a.id}"`)),
  };
}

/** Whether these parts came from this drawing. */
export function copiedFrom(copied: Pick<CopiedParts, 'workspaceId' | 'illustrationId'>, ws: Pick<SigCurveWorkspace, 'id'>, illustrationId: string): boolean {
  return copied.workspaceId === ws.id && copied.illustrationId === illustrationId;
}

/** The box around copied parts on the page they came from. */
export function copiedBox(copied: Pick<CopiedParts, 'parts'>): { x0: number; y0: number; x1: number; y1: number } {
  const boxes = copied.parts.map((p) => partPageBox(p));
  return {
    x0: Math.min(...boxes.map((b) => b.x0)),
    y0: Math.min(...boxes.map((b) => b.y0)),
    x1: Math.max(...boxes.map((b) => b.x1)),
    y1: Math.max(...boxes.map((b) => b.y1)),
  };
}

/**
 * Puts copied parts on a drawing, on top, in their order: `by` from where they were, or with their middle `at` a
 * place. Each gets a new id, and the name it had, with "copy" after it where the drawing has a part of that name.
 * A part stays attached where the part it sat on comes along, and, pasted in place in its own drawing, where that
 * part still is as it was; any other is attached to nothing. Two or more parts of a group are a group again; none
 * is locked. What they need (pictures, structure files) is added to the project.
 * `partIds`: those that were asked for, in the order of the drawing. `all`: with their modifications.
 */
export function pasteParts(
  ws: SigCurveWorkspace,
  illustrationId: string,
  copied: CopiedParts,
  where: { by?: Readonly<Point>; at?: Readonly<Point> } = {},
): { workspace: SigCurveWorkspace; partIds: string[]; all: string[] } {
  const d = illustrationOf(ws, illustrationId);
  if (!copied.parts.length) return { workspace: ws, partIds: [], all: [] };
  let by: Readonly<Point> = where.by ?? [0, 0];
  if (where.at) {
    const b = copiedBox(copied);
    by = [where.at[0] - (b.x0 + b.x1) / 2, where.at[1] - (b.y0 + b.y1) / 2];
  }
  const text = JSON.stringify(copied.parts);
  const need = copied.assets.filter((a) => text.includes(`"${a.id}"`));
  const have = new Set((ws.assets ?? []).filter((a) => a.data).map((a) => a.id));
  const home = copiedFrom(copied, ws, illustrationId);
  const sameProject = copied.workspaceId === ws.id;
  if (!sameProject && need.some((a) => !a.data && !have.has(a.id))) throw new Error('A picture these parts need is not loaded, so they cannot be pasted here');

  let next = d.nextPart;
  const ids = new Map(copied.parts.map((p) => [p.id, `part-${next++}`]));
  const inPlace = home && Math.abs(by[0]) < 1e-9 && Math.abs(by[1]) < 1e-9;
  const stillThere = (id: string): boolean => {
    const was = copied.hosts.find((p) => p.id === id);
    const now = d.parts.find((p) => p.id === id);
    return inPlace && was !== undefined && now !== undefined && JSON.stringify(was) === JSON.stringify(now);
  };
  const held = (a: PartAttachment | undefined): PartAttachment | undefined => (!a ? undefined : ids.has(a.to) ? { ...a, to: ids.get(a.to)! } : stillThere(a.to) ? a : undefined);
  const groups = new Map<string, string>();
  for (const p of copied.parts) {
    if (!p.group || groups.has(p.group) || copied.parts.filter((o) => o.group === p.group).length < 2) continue;
    groups.set(p.group, freeGroupId(d.parts, new Set(groups.values())));
  }
  const names = new Set(d.parts.map((p) => p.name));
  const made = copied.parts.map((p): IllustrationPart => {
    const { attach: _attach, attachEnd: _attachEnd, group: _group, locked: _locked, ...plain } = JSON.parse(JSON.stringify(p)) as HeldPart;
    const [attach, attachEnd] = [held(p.attach), held((p as HeldPart).attachEnd)];
    let part = {
      ...plain,
      id: ids.get(p.id)!,
      // a modification that came with its part keeps its name, as the part's other settings do
      name: (p.type === 'ptm' && attach) || !names.has(p.name) ? p.name : `${p.name} copy`,
      place: { ...plain.place, xMm: round3(p.place.xMm + by[0]), yMm: round3(p.place.yMm + by[1]) },
      ...(attach ? { attach } : {}),
      ...(attachEnd ? { attachEnd } : {}),
      ...(p.group && groups.has(p.group) ? { group: groups.get(p.group)! } : {}),
    } as IllustrationPart;
    if (part.type === 'molecule' && part.params.placed) {
      const { placed, ...params } = part.params;
      // the molecule this one was laid on: its copy, or the one in this drawing
      const on = ids.get(placed.on) ?? (home && d.parts.some((o) => o.id === placed.on) ? placed.on : undefined);
      part = { ...part, params: on === undefined ? params : { ...params, placed: { ...placed, on } } };
    }
    // a recording of another project may have the same id, and is not the same recording
    if (part.type === 'timeline' && !sameProject) part = { ...part, params: timelineAsCopy(part.params) };
    return part;
  });
  const stored = withContentAssets(ws, need.filter((a) => a.data && !have.has(a.id)));
  return {
    workspace: withIllustration(stored, { ...d, nextPart: next, parts: [...d.parts, ...made] }),
    partIds: copied.asked.map((id) => ids.get(id)!),
    all: made.map((p) => p.id),
  };
}
