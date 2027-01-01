/**
 * Copying parts of a drawing and pasting them: names, places, modifications, attachments, groups and locks,
 * into the same drawing, another one, and a drawing of another project. Also the size of the ends of an arrow.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  ARROW_KINDS,
  arrowEndMm,
  arrowKindOf,
  attachPart,
  changeDrawnPart,
  copyParts,
  createEmptyWorkspace,
  defaultPart,
  drawPart,
  duplicateParts,
  findIllustration,
  groupParts,
  IllustrationSchema,
  lineBeside,
  lineLoop,
  lineThrough,
  lockParts,
  nearestOnLine,
  pairGapMm,
  partAt,
  pasteParts,
  removePart,
  sitInMembrane,
  type ArrowPart,
  type DrawnPart,
  type IllustrationPart,
  type PartTool,
  type SigCurveWorkspace,
} from '../src/index.js';

const empty = (id = 'w'): SigCurveWorkspace =>
  addIllustration(addIllustration(createEmptyWorkspace({ id, name: 'Made up', now: '2026-01-01T00:00:00.000Z' } as never), { id: 'one', name: 'One', widthMm: 80, heightMm: 60 }), { id: 'two', name: 'Two', widthMm: 60, heightMm: 40 });
const parts = (ws: SigCurveWorkspace, id = 'one'): IllustrationPart[] => findIllustration(ws, id)!.parts;
const get = (ws: SigCurveWorkspace, partId: string, id = 'one'): IllustrationPart => parts(ws, id).find((p) => p.id === partId)!;
const put = (ws: SigCurveWorkspace, tool: PartTool, at: [number, number], id = 'one'): { ws: SigCurveWorkspace; id: string } => {
  const made = addDrawnPart(ws, id, defaultPart(tool, at));
  return { ws: made.workspace, id: made.partId };
};
const at = (p: IllustrationPart): number[] => [p.place.xMm, p.place.yMm];

describe('copy and paste', () => {
  it('puts a copy where it is asked for, on top, and changes nothing else', () => {
    const a = put(empty(), 'rect', [20, 20]);
    const b = put(a.ws, 'ellipse', [50, 20]);
    const copied = copyParts(b.ws, 'one', [a.id]);
    const pasted = pasteParts(b.ws, 'one', copied, { by: [3, 4] });
    expect(pasted.partIds).toEqual(['part-3']);
    expect(parts(pasted.workspace).map((p) => p.id)).toEqual(['part-1', 'part-2', 'part-3']);
    expect(parts(pasted.workspace).slice(0, 2)).toEqual(parts(b.ws));
    expect([get(pasted.workspace, 'part-3').name, at(get(pasted.workspace, 'part-3'))]).toEqual([`${get(b.ws, a.id).name} copy`, [23, 24]]);
    // with its middle where a click was
    const there = pasteParts(b.ws, 'one', copyParts(b.ws, 'one', [a.id, b.id]), { at: [40, 30] });
    expect(there.partIds.map((id) => at(get(there.workspace, id)))).toEqual([[25.5, 30], [55.5, 30]]);
    // pasted again, the next numbers are used
    expect(pasteParts(pasted.workspace, 'one', copied, { by: [6, 8] }).partIds).toEqual(['part-4']);
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(there.workspace, 'one'))))).toEqual(findIllustration(there.workspace, 'one'));
  });

  it('is what was copied, whatever happens to the part afterward, and keeps its name where that is free', () => {
    const a = put(empty(), 'rect', [20, 20]);
    const copied = copyParts(a.ws, 'one', [a.id]);
    const gone = removePart(changeDrawnPart(a.ws, 'one', a.id, { style: { fill: '#ff0000' }, name: 'Other' }), 'one', a.id);
    const back = pasteParts(gone, 'one', copied);
    const part = get(back.workspace, back.partIds[0]!);
    expect({ ...part, id: a.id }).toEqual(get(a.ws, a.id));
    expect(get(pasteParts(gone, 'two', copied).workspace, 'part-1', 'two').name).toBe(get(a.ws, a.id).name);
  });

  it('copies a modification once, with its protein, and keeps it on the copy', () => {
    const a = put(empty(), 'protein', [30, 30]);
    const mark = addPtm(a.ws, 'one', a.id, 'phosphate', { near: [30, 20] });
    for (const asked of [[a.id], [a.id, mark.partId]]) {
      const pasted = pasteParts(mark.workspace, 'one', copyParts(mark.workspace, 'one', asked), { by: [10, 0] });
      expect(pasted.all).toHaveLength(2);
      const [protein, its] = pasted.all.map((id) => get(pasted.workspace, id));
      expect(its!.attach!.to).toBe(protein!.id);
      expect(its!.place.xMm - get(mark.workspace, mark.partId).place.xMm).toBeCloseTo(10, 2);
      expect(its!.name).toBe(get(mark.workspace, mark.partId).name);
      expect(pasted.partIds).toHaveLength(asked.length);
    }
  });

  it('stays attached to what comes along, and, cut and pasted in place, to what is still there', () => {
    const membrane = put(empty(), 'membrane', [40, 30]);
    const shape = put(membrane.ws, 'rect', [40, 30]);
    const ws = sitInMembrane(shape.ws, 'one', shape.id, membrane.id, {});
    const both = pasteParts(ws, 'one', copyParts(ws, 'one', [membrane.id, shape.id]), { by: [0, 12] });
    expect(get(both.workspace, both.partIds[1]!).attach!.to).toBe(both.partIds[0]);
    // without the membrane, and beside where it was: attached to nothing
    const alone = copyParts(ws, 'one', [shape.id]);
    expect(get(pasteParts(ws, 'one', alone, { by: [5, 5] }).workspace, 'part-3').attach).toBeUndefined();
    const cut = removePart(ws, 'one', shape.id);
    const back = pasteParts(cut, 'one', alone);
    expect(get(back.workspace, 'part-3').attach).toEqual(get(ws, shape.id).attach);
    // the membrane went somewhere else meanwhile
    const moved = changeDrawnPart(cut, 'one', membrane.id, { place: { xMm: 40, yMm: 40 } });
    expect(get(pasteParts(moved, 'one', alone).workspace, 'part-3').attach).toBeUndefined();
    expect(get(pasteParts(cut, 'two', alone).workspace, 'part-1', 'two').attach).toBeUndefined();
  });

  it('keeps both ends of an arrow on parts that come along', () => {
    const a = put(empty(), 'rect', [15, 20]);
    const b = put(a.ws, 'rect', [60, 20]);
    const arrow = put(b.ws, 'arrow', [40, 20]);
    const on = (id: string) => ({ hostId: id, anchor: { kind: 'path' as const, at: 0.2 }, point: [0, 0] as [number, number], what: 'the outline' });
    const held = attachPart(attachPart(arrow.ws, 'one', arrow.id, on(a.id), { onto: true }), 'one', arrow.id, on(b.id), { onto: true, end: true });
    const whole = pasteParts(held, 'one', copyParts(held, 'one', [a.id, b.id, arrow.id]), { by: [2, 20] });
    const copy = get(whole.workspace, whole.partIds[2]!) as ArrowPart;
    expect([copy.attach!.to, copy.attachEnd!.to]).toEqual([whole.partIds[0], whole.partIds[1]]);
    const half = pasteParts(held, 'one', copyParts(held, 'one', [b.id, arrow.id]), { by: [2, 20] });
    const loose = get(half.workspace, half.partIds[1]!) as ArrowPart;
    expect([loose.attach, loose.attachEnd!.to]).toEqual([undefined, half.partIds[0]]);
  });

  it('makes groups anew, locks nothing, and is what Duplicate does', () => {
    const a = put(empty(), 'rect', [15, 20]);
    const b = put(a.ws, 'rect', [35, 20]);
    const grouped = groupParts(b.ws, 'one', [a.id, b.id]).workspace;
    const pasted = pasteParts(grouped, 'one', copyParts(grouped, 'one', [a.id, b.id]), { by: [3, 3] });
    const groups = parts(pasted.workspace).map((p) => p.group);
    expect(groups[2]).toBe(groups[3]);
    expect(groups[2]).not.toBe(groups[0]);
    expect(get(pasteParts(grouped, 'one', copyParts(grouped, 'one', [a.id])).workspace, 'part-3').group).toBeUndefined();
    const locked = lockParts(grouped, 'one', [a.id], true);
    expect(get(pasteParts(locked, 'one', copyParts(locked, 'one', [a.id])).workspace, 'part-3').locked).toBeUndefined();
    const twin = duplicateParts(grouped, 'one', [a.id, b.id], [3, 3]);
    expect(twin).toEqual({ workspace: twin.workspace, partIds: pasted.partIds });
    expect(parts(twin.workspace)).toEqual(parts(pasted.workspace));
  });

  it('goes into another project with the pictures it needs, or says that one is missing', () => {
    const picture = { id: 'asset-1', kind: 'image', name: 'Made up', mimeType: 'image/svg+xml', data: 'PHN2Zy8+' } as never;
    const a = put(empty(), 'rect', [20, 20]);
    const art = { ...get(a.ws, a.id), id: 'part-9', type: 'artwork', name: 'Art', params: { assetId: 'asset-1', widthMm: 10, heightMm: 10 } } as unknown as IllustrationPart;
    const ws: SigCurveWorkspace = { ...a.ws, assets: [picture], illustrations: a.ws.illustrations!.map((d) => (d.id === 'one' ? { ...d, nextPart: 10, parts: [...d.parts, art] } : d)) };
    const copied = copyParts(ws, 'one', ['part-9']);
    expect(copied.assets.map((x) => x.id)).toEqual(['asset-1']);
    const other = empty('other');
    const pasted = pasteParts(other, 'two', copied);
    expect(pasted.workspace.assets!.map((x) => x.id)).toEqual(['asset-1']);
    expect(other.assets ?? []).toEqual([]);
    expect(() => pasteParts(other, 'two', { ...copied, assets: [{ ...(picture as object), data: undefined } as never] })).toThrow('not loaded');
  });

  it('pastes nothing when nothing was copied, and tells of a part that is not there', () => {
    const ws = empty();
    expect(pasteParts(ws, 'one', copyParts(ws, 'one', []))).toEqual({ workspace: ws, partIds: [], all: [] });
    expect(() => copyParts(ws, 'one', ['part-7'])).toThrow();
  });
});

describe('the ends of an arrow: their size, half arrows and pairs', () => {
  const arrow = (params: Partial<ArrowPart['params']>, pt?: number): DrawnPart =>
    ({ ...defaultPart('arrow', [40, 30]), id: 'a', name: 'Arrow', params: { points: [[-20, 0], [20, 0]], head: 'arrow', ...params }, ...(pt ? { style: { strokeWidthPt: pt } } : {}) }) as DrawnPart;
  const drawn = (part: DrawnPart) => drawPart(part, part.place, { look: 'flat', ink: '#111111', paper: '#ffffff' }).art;
  /** How long and how wide the head is: the second thing drawn, after the line. */
  const size = (part: DrawnPart): [number, number] => {
    const points = (drawn(part).at(-1) as { commands: { x?: number; y?: number }[] }).commands.filter((c) => c.x !== undefined) as { x: number; y: number }[];
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
  };

  it('follows the line weight, and can be set without touching the line', () => {
    expect(size(arrow({}))[0]).toBeCloseTo(arrowEndMm(0.75), 2);
    expect(size(arrow({}, 2))[0]).toBeCloseTo(arrowEndMm(2), 2);
    const [length, width] = size(arrow({}));
    const big = arrow({ endScale: 2 });
    expect(size(big)[0]).toBeCloseTo(2 * length, 2);
    expect(size(big)[1]).toBeCloseTo(2 * width, 2);
    expect((drawn(big)[0] as { strokeWidth: number }).strokeWidth).toBe((drawn(arrow({}))[0] as { strokeWidth: number }).strokeWidth);
    // the tip stays where the arrow ends, and the line still ends inside the head
    const ends = (part: DrawnPart): number[] => (drawn(part)[0] as { commands: { x: number }[] }).commands.map((c) => c.x);
    expect(Math.max(...(drawn(big).at(-1) as { commands: { x?: number }[] }).commands.map((c) => c.x ?? 0))).toBe(60);
    expect(ends(big).at(-1)!).toBeGreaterThan(60 - 2 * length);
    expect(ends(big).at(-1)!).toBeLessThan(60 - length);
  });

  it('goes for the bar and the dot too, and leaves an arrow without it as it was', () => {
    for (const head of ['bar', 'dot'] as const) {
      const [one, three] = [size(arrow({ head })), size(arrow({ head, endScale: 3 }))];
      expect(three[1] / one[1]).toBeCloseTo(3, 1);
    }
    expect(drawn(arrow({ endScale: 1 }))).toEqual(drawn(arrow({})));
    const made = addDrawnPart(empty(), 'one', { ...defaultPart('arrow', [40, 30]) });
    const set = changeDrawnPart(made.workspace, 'one', made.partId, { params: { endScale: 1.5 } });
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(findIllustration(set, 'one'))))).toEqual(findIllustration(set, 'one'));
  });

  type Drawn = { commands: { op: string; x?: number; y?: number }[]; fill?: string; stroke?: string };
  const spots = (n: unknown): { x: number; y: number }[] => (n as Drawn).commands.filter((c) => c.x !== undefined) as { x: number; y: number }[];
  const reach = (n: unknown): { x0: number; x1: number; y0: number; y1: number } => {
    const p = spots(n);
    return { x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)), y0: Math.min(...p.map((q) => q.y)), y1: Math.max(...p.map((q) => q.y)) };
  };
  const LINE = (0.75 * 25.4) / 72;

  it('has a barb on one side only for a half arrow, the left as seen along the line or the right', () => {
    const [left, right] = (['half-left', 'half-right'] as const).map((head) => reach(drawn(arrow({ head })).at(-1)));
    // the arrow runs to the right at a height of 30: its left is up
    expect(left!.y0).toBeCloseTo(30 - 0.42 * arrowEndMm(0.75), 2);
    expect(left!.y1).toBeCloseTo(30 + LINE / 2, 2);
    expect(right!.y1).toBeCloseTo(30 + 0.42 * arrowEndMm(0.75), 2);
    expect(right!.y0).toBeCloseTo(30 - LINE / 2, 2);
    expect([left!.x1, right!.x1]).toEqual([60, 60]);
    // at the start of an arrow "left" is the left of the way out at that end
    const tail = reach(drawn(arrow({ head: 'none', tail: 'half-left' })).at(-1));
    expect([tail.x0, tail.y1 > 30.5]).toEqual([20, true]);
  });

  it('draws an equilibrium as two half arrows, one each way, with their barbs outside', () => {
    const made = defaultPart('reaction', [40, 30]) as DrawnPart;
    expect([made.name, (made as ArrowPart).params.pair, (made as ArrowPart).params.head]).toEqual(['Reaction arrow', true, 'half-left']);
    const [there, itsHead, back, backHead] = drawn(arrow({ head: 'half-left', pair: true })).map(reach);
    const gap = pairGapMm(arrow({ head: 'half-left', pair: true }).params as ArrowPart['params'], 0.75);
    expect(there!.y0).toBeCloseTo(30 - gap / 2, 2);
    expect(back!.y0).toBeCloseTo(30 + gap / 2, 2);
    expect([itsHead!.x1, backHead!.x0]).toEqual([60, 20]);
    expect(itsHead!.y0).toBeLessThan(there!.y0 - 0.5);
    expect(backHead!.y1).toBeGreaterThan(back!.y0 + 0.5);
    // nothing of one is in the other
    expect(itsHead!.y1).toBeLessThan(backHead!.y0);
  });

  it('keeps the heads of two full arrows off each other, at any size, and takes a distance that is set', () => {
    for (const endScale of [0.5, 1, 3]) {
      const [there, itsHead, back, backHead] = drawn(arrow({ pair: true, endScale })).map(reach);
      expect(itsHead!.y1).toBeLessThan(back!.y0 - LINE / 2);
      expect(backHead!.y0).toBeGreaterThan(there!.y0 + LINE / 2);
    }
    const [there, , back] = drawn(arrow({ pair: true, gapMm: 4 })).map(reach);
    expect(back!.y0 - there!.y0).toBeCloseTo(4, 3);
  });

  it('can have a shorter line back, and corners and curves that stay side by side', () => {
    const [there, , back, backHead] = drawn(arrow({ pair: true, head: 'half-left', backShare: 0.5 })).map(reach);
    expect(there!.x0).toBe(20);
    expect([backHead!.x0, back!.x1]).toEqual([30, 50]);
    const bent: [number, number][] = [[-20, 0], [0, 0], [0, 15]];
    const corner = drawn(arrow({ points: bent, pair: true, gapMm: 2, head: 'none' })).map((n) => spots(n).map((p) => [p.x, p.y]));
    expect(corner[0]).toEqual([[20, 29], [41, 29], [41, 45]]);
    expect(corner[1]).toEqual([[39, 45], [39, 31], [20, 31]]);
    const line = lineThrough([[0, 0], [10, 8], [20, 0], [30, 9]], true);
    for (const by of [1, -1]) {
      const beside = lineLoop(lineBeside(line, by));
      for (const p of beside) expect(nearestOnLine(line, p)!.distance).toBeGreaterThan(0.93);
      for (const p of beside) expect(nearestOnLine(line, p)!.distance).toBeLessThan(1.07);
    }
  });

  it('is taken hold of on either line, saved and read', () => {
    const made = addDrawnPart(empty(), 'one', { ...defaultPart('reaction', [40, 30]), params: { ...(defaultPart('reaction', [40, 30]) as ArrowPart).params, gapMm: 6, backShare: 0.6, endScale: 1.2 } } as never);
    const d = findIllustration(made.workspace, 'one')!;
    expect([partAt(made.workspace, d, [40, 27], 0.5), partAt(made.workspace, d, [40, 33], 0.5), partAt(made.workspace, d, [40, 36], 0.5)]).toEqual([made.partId, made.partId, null]);
    expect(IllustrationSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(ARROW_KINDS.map((k) => arrowKindOf({ points: [[0, 0], [1, 0]], ...k.params }))).toEqual(ARROW_KINDS.map((k) => k.id));
    expect(arrowKindOf({ points: [[0, 0], [1, 0]], head: 'dot', tail: 'bar' })).toBeNull();
  });
});
