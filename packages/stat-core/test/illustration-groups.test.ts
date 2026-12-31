/**
 * Groups and locks of the parts of a drawing: parts that are chosen, moved, copied and deleted together, and
 * parts that stay where they are.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addState,
  createEmptyWorkspace,
  defaultPart,
  duplicateParts,
  editInState,
  findIllustration,
  groupMembers,
  groupParts,
  groupsOf,
  groupUnits,
  libraryItemFromParts,
  lockParts,
  partAt,
  placeLibraryItem,
  removePart,
  ungroupParts,
  unlockAllParts,
  unsavableDrawing,
  withWholeGroups,
  type Illustration,
  type PartTool,
  type SigCurveWorkspace,
} from '../src/index.js';

const ID = 'ill';
/** A drawing with one part for each tool, side by side: part-1, part-2, and so on. */
function drawing(...tools: PartTool[]): SigCurveWorkspace {
  let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 120, heightMm: 60 });
  tools.forEach((tool, i) => {
    ws = addDrawnPart(ws, ID, defaultPart(tool, [15 + i * 22, 30])).workspace;
  });
  return ws;
}
const of = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, ID)!;
const groupOf = (ws: SigCurveWorkspace, partId: string): string | undefined => of(ws).parts.find((p) => p.id === partId)?.group;

describe('a group of parts', () => {
  it('holds two or more parts, which know each other; the rest of the drawing is as it was', () => {
    const ws = drawing('rect', 'ellipse', 'label', 'rect');
    const made = groupParts(ws, ID, ['part-1', 'part-3']);
    expect(made.group).toBe('group-1');
    expect([groupOf(made.workspace, 'part-1'), groupOf(made.workspace, 'part-2'), groupOf(made.workspace, 'part-3')]).toEqual(['group-1', undefined, 'group-1']);
    const d = of(made.workspace);
    expect(groupMembers(d, 'part-3')).toEqual(['part-1', 'part-3']);
    expect(groupMembers(d, 'part-2')).toEqual(['part-2']);
    expect(groupMembers(d, 'part-99')).toEqual([]);
    expect(withWholeGroups(d, ['part-3', 'part-4'])).toEqual(['part-1', 'part-3', 'part-4']);
    expect(groupsOf(d)).toEqual([{ id: 'group-1', number: 1, partIds: ['part-1', 'part-3'] }]);
    expect(groupUnits(d, ['part-1', 'part-2', 'part-3', 'part-4'])).toEqual([['part-1', 'part-3'], ['part-2'], ['part-4']]);
    // the order of the parts, their places and everything else are untouched
    expect(d.parts.map((p) => p.id)).toEqual(['part-1', 'part-2', 'part-3', 'part-4']);
    expect(d.parts.map(({ group: _group, ...rest }) => rest)).toEqual(of(ws).parts);
    expect(unsavableDrawing(d)).toBeNull();
  });

  it('needs two parts, leaves a whole group as it is, and takes a part out of the group it was in', () => {
    const ws = drawing('rect', 'ellipse', 'label', 'rect');
    expect(() => groupParts(ws, ID, ['part-1'])).toThrow('Select two or more parts to group them.');
    expect(() => groupParts(ws, ID, ['part-1', 'part-9'])).toThrow();
    const first = groupParts(ws, ID, ['part-1', 'part-2']).workspace;
    // the same parts again: nothing to do
    expect(groupParts(first, ID, ['part-2', 'part-1']).workspace).toBe(first);
    // a second group beside the first
    const second = groupParts(first, ID, ['part-3', 'part-4']);
    expect(second.group).toBe('group-2');
    expect(groupsOf(of(second.workspace)).map((g) => g.partIds)).toEqual([['part-1', 'part-2'], ['part-3', 'part-4']]);
    // part-2 goes over to a new group with part-3: both old groups are left with one part, which is no group
    const third = groupParts(second.workspace, ID, ['part-2', 'part-3']);
    expect(groupsOf(of(third.workspace)).map((g) => g.partIds)).toEqual([['part-2', 'part-3']]);
    expect([groupOf(third.workspace, 'part-1'), groupOf(third.workspace, 'part-4')]).toEqual([undefined, undefined]);
  });

  it('is taken apart by any of its parts, and ends when it is left with one part', () => {
    const ws = groupParts(drawing('rect', 'ellipse', 'label'), ID, ['part-1', 'part-2', 'part-3']).workspace;
    const apart = ungroupParts(ws, ID, ['part-2']);
    expect(of(apart).parts.map((p) => p.group)).toEqual([undefined, undefined, undefined]);
    expect(ungroupParts(apart, ID, ['part-2'])).toBe(apart);
    // deleting parts of a group: with two left it is a group still, with one it is not
    const two = removePart(ws, ID, 'part-3');
    expect(of(two).parts.map((p) => p.group)).toEqual(['group-1', 'group-1']);
    const one = removePart(two, ID, 'part-1');
    expect(of(one).parts.map((p) => [p.id, p.group])).toEqual([['part-2', undefined]]);
  });

  it('is copied as a group of its own; the copy of one of its parts is on its own', () => {
    const ws = groupParts(drawing('rect', 'ellipse', 'label'), ID, ['part-1', 'part-2']).workspace;
    const whole = duplicateParts(ws, ID, ['part-1', 'part-2']);
    expect(whole.partIds).toEqual(['part-4', 'part-5']);
    expect(of(whole.workspace).parts.map((p) => p.group)).toEqual(['group-1', 'group-1', undefined, 'group-2', 'group-2']);
    const part = duplicateParts(ws, ID, ['part-2', 'part-3']);
    expect(of(part.workspace).parts.slice(3).map((p) => p.group)).toEqual([undefined, undefined]);
    expect(unsavableDrawing(of(whole.workspace))).toBeNull();
  });

  it('is the same in every state of the drawing', () => {
    const ws = drawing('rect', 'ellipse');
    const state = addState(ws, ID, 'Open');
    const grouped = editInState(state.workspace, ID, state.stateId, (w) => groupParts(w, ID, ['part-1', 'part-2']).workspace, { own: true });
    expect(of(grouped).parts.map((p) => p.group)).toEqual(['group-1', 'group-1']);
    expect(JSON.stringify(of(grouped).states)).not.toContain('group');
  });

  it('goes into a library item and comes out as a group of its own each time it is placed', () => {
    let ws = groupParts(drawing('rect', 'ellipse', 'label'), ID, ['part-1', 'part-2']).workspace;
    ws = lockParts(ws, ID, ['part-1'], true);
    const saved = libraryItemFromParts(ws, ID, ['part-1', 'part-2', 'part-3'], { name: 'Pair with a name', now: '2026-01-01T00:00:00Z' });
    expect(saved.item.parts.map((p) => p.group)).toEqual(['group-1', 'group-1', undefined]);
    // nothing in an item is locked
    expect(saved.item.parts.some((p) => p.locked)).toBe(false);
    // one part of a group alone is no group in the item
    expect(libraryItemFromParts(ws, ID, ['part-2', 'part-3'], { name: 'Half', now: '2026-01-01T00:00:00Z' }).item.parts.map((p) => p.group)).toEqual([undefined, undefined]);
    const once = placeLibraryItem(ws, ID, saved.item, saved.assets, [60, 30]);
    const twice = placeLibraryItem(once.workspace, ID, saved.item, saved.assets, [90, 30]);
    expect(groupsOf(of(twice.workspace)).map((g) => g.partIds)).toEqual([['part-1', 'part-2'], ['part-4', 'part-5'], ['part-7', 'part-8']]);
    expect(of(twice.workspace).parts.filter((p) => p.locked).map((p) => p.id)).toEqual(['part-1']);
    expect(unsavableDrawing(of(twice.workspace))).toBeNull();
  });
});

describe('a locked part', () => {
  it('is locked and set free again, one part or all of them', () => {
    const ws = drawing('rect', 'ellipse', 'label');
    const locked = lockParts(ws, ID, ['part-1', 'part-3'], true);
    expect(of(locked).parts.map((p) => p.locked)).toEqual([true, undefined, true]);
    expect(lockParts(locked, ID, ['part-1'], true)).toBe(locked);
    expect(unsavableDrawing(of(locked))).toBeNull();
    const one = lockParts(locked, ID, ['part-1'], false);
    expect(of(one).parts.map((p) => p.locked)).toEqual([undefined, undefined, true]);
    expect(of(one).parts[0]).toEqual(of(ws).parts[0]);
    expect(of(unlockAllParts(locked, ID)).parts).toEqual(of(ws).parts);
    expect(unlockAllParts(ws, ID)).toBe(ws);
  });

  it('lets a click through to what lies behind it, when the click is one that picks a part up', () => {
    // a large rectangle in front of a small one, at the same place
    let ws = drawing('rect');
    const large = defaultPart('rect', [15, 30]);
    ws = addDrawnPart(ws, ID, { ...large, params: { ...large.params, widthMm: 30, heightMm: 20 } } as typeof large).workspace;
    expect(partAt(ws, of(ws), [15, 30])).toBe('part-2');
    const locked = lockParts(ws, ID, ['part-2'], true);
    // found as before by anything that only looks
    expect(partAt(locked, of(locked), [15, 30])).toBe('part-2');
    expect(partAt(locked, of(locked), [15, 30], 1, false)).toBe('part-1');
    // beside the small one there is only the locked one: nothing to pick up
    expect(partAt(locked, of(locked), [28, 38], 1, false)).toBeNull();
  });

  it('is copied as a part that is free', () => {
    const ws = lockParts(drawing('rect'), ID, ['part-1'], true);
    const copy = duplicateParts(ws, ID, ['part-1']);
    expect(of(copy.workspace).parts.map((p) => p.locked)).toEqual([true, undefined]);
  });
});
