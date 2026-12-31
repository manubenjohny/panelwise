// States that hold a part's own place, look and settings, and the table of states.
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  addState,
  changeDrawnPart,
  changeIllustration,
  changePart,
  clearStateOverride,
  createEmptyWorkspace,
  defaultPart,
  editInState,
  illustrationInState,
  illustrationOf,
  parseWorkspace,
  scaleIllustration,
  stateDifferences,
  stateOwn,
  stateTable,
  type DrawnPart,
  type Illustration,
  type IllustrationPart,
  type ShapePart,
  type SigCurveWorkspace,
} from '../src/index.js';

const ID = 'ill';

/** A page of 100 × 60 mm with a box (part-1) and an oval (part-2), and the states Open and Shut. */
function scene(): { ws: SigCurveWorkspace; open: string; shut: string } {
  let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 100, heightMm: 60 });
  ws = addDrawnPart(ws, ID, { ...defaultPart('rect', [30, 30]), name: 'Box' } as never).workspace;
  ws = addDrawnPart(ws, ID, { ...defaultPart('ellipse', [70, 30]), name: 'Oval' } as never).workspace;
  const a = addState(ws, ID, 'Open');
  const b = addState(a.workspace, ID, 'Shut');
  return { ws: b.workspace, open: a.stateId, shut: b.stateId };
}

const drawing = (ws: SigCurveWorkspace): Illustration => illustrationOf(ws, ID);
const part = (d: Illustration, id: string): IllustrationPart => d.parts.find((p) => p.id === id)!;
const shownIn = (ws: SigCurveWorkspace, stateId: string | undefined, id: string): IllustrationPart => part(illustrationInState(ws, drawing(ws), stateId), id);
const moveTo = (id: string, xMm: number, yMm: number) => (w: SigCurveWorkspace): SigCurveWorkspace => changePart(w, ID, id, { place: { xMm, yMm } });
const widened = (id: string, widthMm: number) => (w: SigCurveWorkspace): SigCurveWorkspace =>
  changeDrawnPart(w, ID, id, { params: { ...(part(drawing(w), id) as ShapePart).params, widthMm } as DrawnPart['params'] });

describe('a state with a part of its own', () => {
  it('keeps a move made for only this state out of the drawing and the other states', () => {
    const { ws, open, shut } = scene();
    const next = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });

    expect(part(drawing(next), 'part-1').place).toEqual({ xMm: 30, yMm: 30 });
    expect(shownIn(next, open, 'part-1').place).toEqual({ xMm: 40, yMm: 20 });
    expect(shownIn(next, shut, 'part-1').place).toEqual({ xMm: 30, yMm: 30 });
    expect(stateDifferences(drawing(next), open)).toBe('Box moved');
    expect(stateOwn(drawing(next), open, 'part-1')).toEqual(['Moved']);
    expect(stateOwn(drawing(next), shut, 'part-1')).toEqual([]);
  });

  it('shares a move made for all states, except for a part the state holds already', () => {
    const { ws, open, shut } = scene();
    const held = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });

    // the part the state holds: a later move there stays in that state, also without being asked
    const again = editInState(held, ID, open, moveTo('part-1', 45, 25));
    expect(part(drawing(again), 'part-1').place).toEqual({ xMm: 30, yMm: 30 });
    expect(shownIn(again, open, 'part-1').place).toEqual({ xMm: 45, yMm: 25 });

    // a part it does not hold: the move is seen everywhere
    const shared = editInState(again, ID, open, moveTo('part-2', 80, 40));
    expect(part(drawing(shared), 'part-2').place).toEqual({ xMm: 80, yMm: 40 });
    expect(shownIn(shared, shut, 'part-2').place).toEqual({ xMm: 80, yMm: 40 });
    expect(stateOwn(drawing(shared), open, 'part-2')).toEqual([]);

    // in the drawing itself the held part moves there, and the state keeps its own
    const first = editInState(shared, ID, undefined, moveTo('part-1', 10, 10));
    expect(part(drawing(first), 'part-1').place).toEqual({ xMm: 10, yMm: 10 });
    expect(shownIn(first, open, 'part-1').place).toEqual({ xMm: 45, yMm: 25 });
  });

  it('holds a look and settings of its own', () => {
    const { ws, open, shut } = scene();
    const before = part(drawing(ws), 'part-1') as ShapePart;
    let next = editInState(ws, ID, open, (w) => changePart(w, ID, 'part-1', { style: { fill: '#ff0000' } }), { own: true });
    next = editInState(next, ID, open, widened('part-1', 33), { own: true });

    const base = part(drawing(next), 'part-1') as ShapePart;
    expect(base.style).toEqual(before.style);
    expect(base.params).toEqual(before.params);
    const there = shownIn(next, open, 'part-1') as ShapePart;
    expect(there.style).toEqual({ fill: '#ff0000' });
    expect((there.params as { widthMm: number }).widthMm).toBe(33);
    expect((shownIn(next, shut, 'part-1') as ShapePart).params).toEqual(before.params);
    expect(stateDifferences(drawing(next), open)).toBe('Box with its own look; Box with its own settings');

    const table = stateTable(drawing(next));
    expect(table.states.map((s) => s.name)).toEqual(['State 1', 'Open', 'Shut']);
    expect(table.rows.map((r) => r.name)).toEqual(['Oval', 'Box']);
    expect(table.rows[1].cells).toEqual([[], ['Own look', 'Own settings'], []]);
    expect(table.rows[0].cells).toEqual([[], [], []]);
  });

  it('follows the drawing again when a part is put back, or made as in the drawing', () => {
    const { ws, open } = scene();
    const moved = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });
    const back = editInState(moved, ID, open, moveTo('part-1', 30, 30), { own: true });
    expect(drawing(back).states!.find((s) => s.id === open)!.overrides).toEqual([]);

    let both = editInState(moved, ID, open, (w) => changePart(w, ID, 'part-1', { style: { fill: '#00aa00' } }), { own: true });
    both = editInState(both, ID, open, (w) => changePart(w, ID, 'part-1', { hidden: true }));
    expect(stateOwn(drawing(both), open, 'part-1')).toEqual(['Hidden', 'Moved', 'Own look']);
    const placed = clearStateOverride(both, ID, open, 'part-1', 'place');
    expect(stateOwn(drawing(placed), open, 'part-1')).toEqual(['Hidden', 'Own look']);
    expect(shownIn(placed, open, 'part-1').place).toEqual({ xMm: 30, yMm: 30 });
    const all = clearStateOverride(both, ID, open, 'part-1');
    expect(drawing(all).states!.find((s) => s.id === open)!.overrides).toEqual([]);
    expect(clearStateOverride(all, ID, open, 'part-1')).toBe(all);
  });

  it('takes everything along when the whole page moves', () => {
    const { ws, open, shut } = scene();
    let next = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });
    next = editInState(next, ID, shut, moveTo('part-1', 20, 40), { own: true });
    // the page grows by 10 mm on its left: every part goes 10 mm to the right
    const grow = (w: SigCurveWorkspace): SigCurveWorkspace => {
      let out = changeIllustration(w, ID, { widthMm: drawing(w).widthMm + 10 });
      for (const p of drawing(w).parts) out = changePart(out, ID, p.id, { place: { ...p.place, xMm: p.place.xMm + 10 } });
      return out;
    };
    for (const own of [false, true]) {
      const grown = editInState(next, ID, open, grow, { own });
      expect(drawing(grown).widthMm).toBe(110);
      expect(part(drawing(grown), 'part-1').place).toEqual({ xMm: 40, yMm: 30 });
      expect(part(drawing(grown), 'part-2').place).toEqual({ xMm: 80, yMm: 30 });
      expect(shownIn(grown, open, 'part-1').place).toEqual({ xMm: 50, yMm: 20 });
      expect(shownIn(grown, shut, 'part-1').place).toEqual({ xMm: 30, yMm: 40 });
      // the oval was not moved by hand: no state holds it
      expect(stateOwn(drawing(grown), open, 'part-2')).toEqual([]);
    }
    // the same from the drawing itself
    const first = editInState(next, ID, undefined, grow);
    expect(shownIn(first, open, 'part-1').place).toEqual({ xMm: 50, yMm: 20 });
    expect(shownIn(first, shut, 'part-1').place).toEqual({ xMm: 30, yMm: 40 });
  });

  it('scales what the states hold with the drawing', () => {
    const { ws, open, shut } = scene();
    let next = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });
    next = editInState(next, ID, open, widened('part-1', 30), { own: true });
    next = editInState(next, ID, shut, widened('part-1', 10), { own: true });
    const baseWidth = (part(drawing(next), 'part-1') as ShapePart).params as { widthMm: number };
    const width = (w: SigCurveWorkspace, stateId: string | undefined): number => ((shownIn(w, stateId, 'part-1') as ShapePart).params as { widthMm: number }).widthMm;

    for (const from of [open, undefined]) {
      const twice = editInState(next, ID, from, (w) => scaleIllustration(w, ID, 2), { own: true });
      expect(drawing(twice).widthMm).toBe(200);
      expect(width(twice, undefined)).toBeCloseTo(baseWidth.widthMm * 2, 6);
      expect(width(twice, open)).toBeCloseTo(60, 6);
      expect(width(twice, shut)).toBeCloseTo(20, 6);
      expect(part(drawing(twice), 'part-1').place).toEqual({ xMm: 60, yMm: 60 });
      expect(shownIn(twice, open, 'part-1').place).toEqual({ xMm: 80, yMm: 40 });
      expect(stateOwn(drawing(twice), open, 'part-2')).toEqual([]);
    }
  });

  it('scales what the states hold also when a mark that keeps its own size rides on a part', () => {
    const { ws, open, shut } = scene();
    // a phosphate on the box: it stands on the edge and keeps its size, so it is never exactly at the scaled place
    let next = addPtm(ws, ID, 'part-1', 'phosphate').workspace;
    next = editInState(next, ID, open, moveTo('part-1', 40, 20), { own: true });
    next = editInState(next, ID, shut, widened('part-2', 10), { own: true });
    const half = editInState(next, ID, undefined, (w) => scaleIllustration(w, ID, 0.5));
    expect(drawing(half).widthMm).toBe(50);
    expect(part(drawing(half), 'part-1').place).toEqual({ xMm: 15, yMm: 15 });
    // the place and the size the states hold went along
    expect(shownIn(half, open, 'part-1').place).toEqual({ xMm: 20, yMm: 10 });
    expect(((shownIn(half, shut, 'part-2') as ShapePart).params as { widthMm: number }).widthMm).toBeCloseTo(5, 6);
    // and the mark is still on its box in each state
    const mark = drawing(half).parts.find((p) => p.type === 'ptm')!;
    const off = (stateId: string | undefined): number => {
      const [m, host] = [shownIn(half, stateId, mark.id), shownIn(half, stateId, 'part-1')];
      return Math.hypot(m.place.xMm - host.place.xMm, m.place.yMm - host.place.yMm);
    };
    expect(off(open)).toBeCloseTo(off(undefined), 2);
    expect(off(undefined)).toBeLessThan(12);
  });

  it('is saved and read back, and settings of another kind of part are refused', () => {
    const { ws, open } = scene();
    let next = editInState(ws, ID, open, moveTo('part-1', 40, 20), { own: true });
    next = editInState(next, ID, open, widened('part-1', 33), { own: true });
    next = editInState(next, ID, open, (w) => changePart(w, ID, 'part-1', { style: { fill: '#ff0000' } }), { own: true });
    const read = parseWorkspace(JSON.parse(JSON.stringify(next)));
    expect(read.illustrations![0].states).toEqual(drawing(next).states);

    const bad = JSON.parse(JSON.stringify(next));
    bad.illustrations[0].states[0].overrides[0].params = { text: 'not a shape' };
    expect(() => parseWorkspace(bad)).toThrow();
  });
});
