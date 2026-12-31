/**
 * Groups and locks of the parts of a drawing.
 *
 * A group has one level: a part is in one group or in none. The parts of a group are chosen, moved, resized,
 * copied and deleted together on the page; each keeps its own settings and its own place in the order. A locked
 * part stays where it is: on the page it is not picked up, moved, resized or deleted. Both are the same in every
 * state of the drawing.
 *
 *     const made = groupParts(ws, illustrationId, ['part-1', 'part-2']);
 *     groupMembers(findIllustration(made.workspace, illustrationId)!, 'part-1'); // ['part-1', 'part-2']
 *     ws = lockParts(made.workspace, illustrationId, ['part-3'], true);
 */
import type { Illustration, IllustrationPart } from '../schema/illustration-types.js';
import type { SigCurveWorkspace } from '../schema/types.js';
import { illustrationOf, partOf, withIllustration, withoutLoneGroups } from './project.js';

/** The parts of the group a part is in, in the order of the drawing. A part in no group: itself. */
export function groupMembers(d: Illustration, partId: string): string[] {
  const part = d.parts.find((p) => p.id === partId);
  if (!part) return [];
  return part.group ? d.parts.filter((p) => p.group === part.group).map((p) => p.id) : [partId];
}

/** These parts with every other part of their groups, in the order of the drawing. */
export function withWholeGroups(d: Illustration, partIds: readonly string[]): string[] {
  const asked = new Set(partIds);
  const groups = new Set(d.parts.filter((p) => asked.has(p.id) && p.group).map((p) => p.group!));
  return d.parts.filter((p) => asked.has(p.id) || (p.group !== undefined && groups.has(p.group))).map((p) => p.id);
}

/** The groups of a drawing in the order of their first part, each with a number to call it by, from 1. */
export function groupsOf(d: Illustration): { id: string; number: number; partIds: string[] }[] {
  const found = new Map<string, string[]>();
  for (const p of d.parts) if (p.group) found.set(p.group, [...(found.get(p.group) ?? []), p.id]);
  return [...found].map(([id, partIds], i) => ({ id, number: i + 1, partIds }));
}

/** The parts chosen together: those of one group are one unit, a part in no group is a unit of its own. In the order of the drawing. */
export function groupUnits(d: Illustration, partIds: readonly string[]): string[][] {
  const asked = new Set(partIds);
  const units: string[][] = [];
  const at = new Map<string, number>();
  for (const p of d.parts) {
    if (!asked.has(p.id)) continue;
    const known = p.group ? at.get(p.group) : undefined;
    if (known !== undefined) units[known]!.push(p.id);
    else {
      if (p.group) at.set(p.group, units.length);
      units.push([p.id]);
    }
  }
  return units;
}

/** A name for a group that no part of the drawing uses. */
export function freeGroupId(parts: readonly IllustrationPart[], alsoTaken: ReadonlySet<string> = new Set()): string {
  const used = new Set(parts.map((p) => p.group));
  let n = 1;
  while (used.has(`group-${n}`) || alsoTaken.has(`group-${n}`)) n++;
  return `group-${n}`;
}

/**
 * Makes one group of two or more parts. A part that was in another group leaves it; a group that is left with
 * one part is no group any more. Parts that are one whole group already stay as they are.
 */
export function groupParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[]): { workspace: SigCurveWorkspace; group: string } {
  const d = illustrationOf(ws, illustrationId);
  for (const id of partIds) partOf(ws, illustrationId, id);
  const ids = new Set(partIds);
  if (ids.size < 2) throw new Error('Select two or more parts to group them.');
  const chosen = d.parts.filter((p) => ids.has(p.id));
  const first = chosen[0]!.group;
  if (first && chosen.every((p) => p.group === first) && d.parts.filter((p) => p.group === first).length === chosen.length) return { workspace: ws, group: first };
  const group = freeGroupId(d.parts);
  const parts = withoutLoneGroups(d.parts.map((p) => (ids.has(p.id) ? ({ ...p, group } as IllustrationPart) : p)));
  return { workspace: withIllustration(ws, { ...d, parts }), group };
}

/** Takes the groups of these parts apart: every part of them is on its own again, where it is. */
export function ungroupParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[]): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const asked = new Set(partIds);
  const groups = new Set(d.parts.filter((p) => asked.has(p.id) && p.group).map((p) => p.group!));
  if (!groups.size) return ws;
  const parts = d.parts.map((p): IllustrationPart => {
    if (!p.group || !groups.has(p.group)) return p;
    const { group: _group, ...rest } = p;
    return rest as IllustrationPart;
  });
  return withIllustration(ws, { ...d, parts });
}

/** Locks parts where they are, or sets them free again. */
export function lockParts(ws: SigCurveWorkspace, illustrationId: string, partIds: readonly string[], locked: boolean): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  const asked = new Set(partIds);
  if (!d.parts.some((p) => asked.has(p.id) && (p.locked === true) !== locked)) return ws;
  const parts = d.parts.map((p): IllustrationPart => {
    if (!asked.has(p.id) || (p.locked === true) === locked) return p;
    const { locked: _locked, ...rest } = p;
    return (locked ? { ...rest, locked: true } : rest) as IllustrationPart;
  });
  return withIllustration(ws, { ...d, parts });
}

/** Sets every locked part of the drawing free. */
export function unlockAllParts(ws: SigCurveWorkspace, illustrationId: string): SigCurveWorkspace {
  const d = illustrationOf(ws, illustrationId);
  return lockParts(ws, illustrationId, d.parts.filter((p) => p.locked).map((p) => p.id), false);
}
