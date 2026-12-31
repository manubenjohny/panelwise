/**
 * What is placed from the library never changes the page: an item or a ready scene that is larger than the page
 * is made to fit on it, and the figure stays as it is.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addStarterScene,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  findIllustration,
  illustrationInState,
  libraryItemFromParts,
  placeLibraryItem,
  startFromStarterScene,
  STARTER_SET,
  statesOf,
  type Illustration,
  type SigCurveWorkspace,
} from '@sigcurve/stat-core';
import { inkBox, placedOnPage, sceneOnPage } from '../src/store/illustrationPage';

const ID = 'ill';
const empty = (widthMm: number, heightMm: number, id = ID): SigCurveWorkspace =>
  addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id, name: 'Drawing', widthMm, heightMm });
const drawing = (ws: SigCurveWorkspace, id = ID): Illustration => findIllustration(ws, id)!;

/** An item of two boxes that lie `apart` mm from each other, each `size` mm wide. */
function twoBoxes(apart: number, size: number) {
  let ws = empty(200, 100, 'src');
  for (const x of [50, 50 + apart]) {
    const made = addDrawnPart(ws, 'src', defaultPart('rect', [x, 50]));
    ws = changeDrawnPart(made.workspace, 'src', made.partId, { params: { widthMm: size, heightMm: 10 } });
  }
  return libraryItemFromParts(ws, 'src', undefined, { name: 'Two boxes', now: '2026-01-01T00:00:00Z' });
}

describe('an item from the library on a page', () => {
  it('is made smaller as one thing when it is larger than the page, and the page stays as it is', () => {
    const { item, assets } = twoBoxes(50, 10);
    const placed = placeLibraryItem(empty(40, 30), ID, item, assets);
    const fitted = placedOnPage(placed.workspace, ID, placed.partIds);
    const d = drawing(fitted);
    expect([d.widthMm, d.heightMm]).toEqual([40, 30]);
    const box = inkBox(d)!;
    expect(box.x0).toBeGreaterThanOrEqual(0.95);
    expect(box.x1).toBeLessThanOrEqual(39.05);
    expect(box.y0).toBeGreaterThanOrEqual(0.95);
    expect(box.y1).toBeLessThanOrEqual(29.05);
    // both boxes by the same amount, and the distance between them with them
    const [a, b] = d.parts as unknown as { place: { xMm: number; yMm: number }; params: { widthMm: number; heightMm: number } }[];
    const factor = a.params.widthMm / 10;
    expect(factor).toBeLessThan(0.7);
    expect(factor).toBeGreaterThan(0.5);
    expect(b.params.widthMm).toBeCloseTo(a.params.widthMm, 3);
    expect(a.params.heightMm).toBeCloseTo(10 * factor, 2);
    expect(b.place.xMm - a.place.xMm).toBeCloseTo(50 * factor, 2);
    expect(a.place.yMm).toBeCloseTo(b.place.yMm, 3);
    // in the middle of the page
    expect((box.x0 + box.x1) / 2).toBeCloseTo(20, 1);
    expect((a.place.yMm + b.place.yMm) / 2).toBeCloseTo(15, 1);
    // done once: a second time changes nothing
    expect(placedOnPage(fitted, ID, placed.partIds)).toBe(fitted);
  });

  it('leaves an item that lies on the page alone', () => {
    const { item, assets } = twoBoxes(20, 10);
    const placed = placeLibraryItem(empty(80, 60), ID, item, assets);
    expect(placedOnPage(placed.workspace, ID, placed.partIds)).toBe(placed.workspace);
  });

  it('moves an item that fits but hangs over an edge onto the page, at its size, and leaves the other parts where they are', () => {
    const { item, assets } = twoBoxes(20, 10);
    const first = addDrawnPart(empty(80, 60), ID, defaultPart('ellipse', [20, 40]));
    const placed = placeLibraryItem(first.workspace, ID, item, assets, [75, 30]);
    const fitted = placedOnPage(placed.workspace, ID, placed.partIds);
    const d = drawing(fitted);
    expect([d.widthMm, d.heightMm]).toEqual([80, 60]);
    const mine = d.parts.filter((p) => placed.partIds.includes(p.id)) as unknown as { place: { xMm: number }; params: { widthMm: number } }[];
    expect(mine.map((p) => p.params.widthMm)).toEqual([10, 10]);
    expect(mine[1].place.xMm - mine[0].place.xMm).toBeCloseTo(20, 3);
    const box = inkBox({ ...d, parts: d.parts.filter((p) => placed.partIds.includes(p.id)) })!;
    expect(box.x1).toBeLessThanOrEqual(79.05);
    expect(box.x1).toBeGreaterThan(78.5);
    // the part that was there
    expect(d.parts.find((p) => p.id === first.partId)!.place).toEqual(drawing(first.workspace).parts[0].place);
  });
});

describe('a ready scene onto an empty drawing', () => {
  const scenes = STARTER_SET.filter((e) => e.kind === 'scene');

  it('has scenes with states to try', () => {
    expect(scenes.filter((e) => e.states).length).toBeGreaterThanOrEqual(4);
  });

  for (const page of [
    { widthMm: 80, heightMm: 60 },
    { widthMm: 40, heightMm: 30 },
    { widthMm: 120, heightMm: 20 },
  ]) {
    for (const entry of scenes) {
      it(`${entry.name} on a page of ${page.widthMm} × ${page.heightMm} mm: the page stays, and every state is the scene's own, smaller where it has to be and in the middle`, () => {
        // the scene as it is made: on its own page
        const own = drawing(addStarterScene(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), entry.id, 'own').workspace, 'own');
        const begun = startFromStarterScene(empty(page.widthMm, page.heightMm), entry.id, ID).workspace;
        const ws = sceneOnPage(begun, ID, page.widthMm, page.heightMm);
        const d = drawing(ws);
        expect([d.widthMm, d.heightMm]).toEqual([page.widthMm, page.heightMm]);
        expect(statesOf(d).map((s) => s.name)).toEqual(statesOf(own).map((s) => s.name));

        const factor = Math.min(1, page.widthMm / own.widthMm, page.heightMm / own.heightMm);
        const shift = [(page.widthMm - own.widthMm * factor) / 2, (page.heightMm - own.heightMm * factor) / 2];
        const ownStates = statesOf(own);
        statesOf(d).forEach((state, i) => {
          const now = illustrationInState(ws, d, state.id);
          const then = illustrationInState(ws, own, ownStates[i].id);
          expect(now.parts.map((p) => p.id)).toEqual(then.parts.map((p) => p.id));
          now.parts.forEach((p, k) => {
            const was = then.parts[k];
            // a mark that rides on the edge of a shape keeps its own size, so it stands a little off the scaled place
            const within = p.attach ? 0.4 : 0.05;
            expect(Math.abs(p.place.xMm - (was.place.xMm * factor + shift[0])), `${state.name}: ${p.name}, x`).toBeLessThan(within);
            expect(Math.abs(p.place.yMm - (was.place.yMm * factor + shift[1])), `${state.name}: ${p.name}, y`).toBeLessThan(within);
            expect(Boolean(p.hidden), `${state.name}: ${p.name}, hidden`).toBe(Boolean(was.hidden));
          });
        });
        // done once: nothing more to do on the same page
        expect(sceneOnPage(ws, ID, page.widthMm, page.heightMm)).toBe(ws);
      });
    }
  }
});
