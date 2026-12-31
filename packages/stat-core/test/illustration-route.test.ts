/**
 * A line that finds its way around boxes, and arrows that are laid out with it whenever the drawing changes.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  aroundRoute,
  attachPart,
  buildIllustrationPanelScene,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  elbowRoute,
  findIllustration,
  partToPage,
  renderSceneToSvg,
  sideOfBox,
  tidyRoute,
  unsavableDrawing,
  type ArrowPart,
  type RouteBox,
  type SigCurveWorkspace,
} from '../src/index.js';

type P = [number, number];
const lengthOf = (way: readonly P[]): number => way.slice(1).reduce((sum, p, i) => sum + Math.hypot(p[0] - way[i]![0], p[1] - way[i]![1]), 0);
const square = (way: readonly P[]): boolean => way.slice(1).every((p, i) => Math.abs(p[0] - way[i]![0]) < 1e-6 || Math.abs(p[1] - way[i]![1]) < 1e-6);
/** Whether a way keeps out of a box, checked at many places along it. */
function keepsOut(way: readonly P[], box: RouteBox, clear = 1.4): boolean {
  for (let i = 1; i < way.length; i++) {
    const [a, b] = [way[i - 1]!, way[i]!];
    for (let k = 0; k <= 60; k++) {
      const [x, y] = [a[0] + ((b[0] - a[0]) * k) / 60, a[1] + ((b[1] - a[1]) * k) / 60];
      if (x > box.x0 - clear && x < box.x1 + clear && y > box.y0 - clear && y < box.y1 + clear) return false;
    }
  }
  return true;
}

describe('a way with right angles', () => {
  it('is straight when nothing is in the way, and a step in the middle when the ends are not in line', () => {
    expect(elbowRoute([0, 10], [40, 10], [])).toEqual([[0, 10], [40, 10]]);
    expect(elbowRoute([0, 0], [40, 20], [])).toEqual([[0, 0], [20, 0], [20, 20], [40, 20]]);
    // down first when the ends are further apart that way
    expect(elbowRoute([0, 0], [10, 40], [])).toEqual([[0, 0], [0, 20], [10, 20], [10, 40]]);
    // told which sides to leave by and come from
    const way = elbowRoute([0, 0], [40, 20], [], { leave: 'down', arrive: 'up' });
    expect(way[1]![0]).toBe(0);
    expect(way[way.length - 2]![0]).toBe(40);
    expect(square(way)).toBe(true);
  });

  it('goes around a box by the nearer side, keeping clear of it', () => {
    const box = { x0: 15, y0: 2, x1: 25, y1: 30 };
    const way = elbowRoute([0, 10], [40, 10], [box]);
    expect(square(way)).toBe(true);
    expect(keepsOut(way, box)).toBe(true);
    expect([way[0], way[way.length - 1]]).toEqual([[0, 10], [40, 10]]);
    // over the top, which is nearer than under the bottom
    expect(Math.min(...way.map((p) => p[1]))).toBeCloseTo(0.5, 3);
    expect(way).toHaveLength(6);
    // the same the other way round
    const back = elbowRoute([40, 10], [0, 10], [box]);
    expect(keepsOut(back, box)).toBe(true);
    expect(lengthOf(back)).toBeCloseTo(lengthOf(way), 3);
  });

  it('threads between several boxes and does not count a box that holds one of its ends', () => {
    const boxes = [
      { x0: 10, y0: 0, x1: 16, y1: 22 },
      { x0: 24, y0: 12, x1: 30, y1: 40 },
    ];
    const way = elbowRoute([0, 10], [40, 20], boxes, { within: { x0: 0, y0: 0, x1: 40, y1: 40 } });
    expect(square(way)).toBe(true);
    for (const box of boxes) expect(keepsOut(way, box)).toBe(true);
    // a cell around everything is no obstacle
    const cell = { x0: -5, y0: -5, x1: 45, y1: 45 };
    expect(elbowRoute([0, 10], [40, 10], [cell])).toEqual([[0, 10], [40, 10]]);
  });

  it('goes straight through when there is no way around on the page', () => {
    // a wall from the top of the page to its bottom
    const wall = { x0: 18, y0: -10, x1: 22, y1: 70 };
    const way = elbowRoute([0, 10], [40, 30], [wall], { within: { x0: 0, y0: 0, x1: 40, y1: 60 } });
    expect(square(way)).toBe(true);
    expect([way[0], way[way.length - 1]]).toEqual([[0, 10], [40, 30]]);
  });
});

describe('the stretches at the ends of a way with right angles', () => {
  it('are as long as asked, and a way that has to turn does so nearest the middle', () => {
    // from the bottom of one box to the top of another, with a box between them
    const between = { x0: 16, y0: 14, x1: 28, y1: 24 };
    const options = { leave: 'down', arrive: 'up' } as const;
    const way = elbowRoute([10, 5], [35, 40], [between], options);
    expect(square(way)).toBe(true);
    expect(keepsOut(way, between)).toBe(true);
    // the crossing is right under the box in the way, not right over the end
    expect(way).toEqual([[10, 5], [10, 25.5], [35, 25.5], [35, 40]]);
    // room for an arrowhead at the end, when the only way to cross is near it
    const low = { x0: 16, y0: 14, x1: 28, y1: 36 };
    expect(elbowRoute([10, 5], [35, 40], [low], options)).toEqual([[10, 5], [10, 12.5], [35, 12.5], [35, 40]]);
    const tight = elbowRoute([10, 30], [35, 40], [{ x0: 16, y0: 0, x1: 28, y1: 36 }], { ...options, arriveMm: 4 });
    expect(tight[tight.length - 2]).toEqual([35, 37.5]);
    const roomy = elbowRoute([10, 30], [35, 44], [{ x0: 16, y0: 0, x1: 28, y1: 36 }], { ...options, arriveMm: 4 });
    expect(roomy[roomy.length - 1]![1] - roomy[roomy.length - 2]![1]).toBeGreaterThanOrEqual(4);
  });
});

describe('the shortest way around', () => {
  it('is the straight line when nothing is in the way', () => {
    expect(aroundRoute([0, 10], [40, 10], [])).toEqual([[0, 10], [40, 10]]);
    expect(aroundRoute([0, 10], [40, 10], [{ x0: 15, y0: 20, x1: 25, y1: 30 }])).toEqual([[0, 10], [40, 10]]);
  });

  it('passes the corners of what is in the way, and is shorter than the way with right angles', () => {
    const box = { x0: 15, y0: 2, x1: 25, y1: 30 };
    const way = aroundRoute([0, 10], [40, 10], [box]);
    expect(keepsOut(way, box)).toBe(true);
    expect(way.length).toBeGreaterThanOrEqual(3);
    expect(lengthOf(way)).toBeLessThan(lengthOf(elbowRoute([0, 10], [40, 10], [box])));
    // over the top
    expect(Math.min(...way.map((p) => p[1]))).toBeCloseTo(0.5, 3);
  });
});

describe('helpers of a way', () => {
  it('tells the side of a box a point looks out of, and drops points that say nothing', () => {
    const box = { x0: 0, y0: 0, x1: 20, y1: 10 };
    expect([sideOfBox(box, [20, 5]), sideOfBox(box, [0, 5]), sideOfBox(box, [10, 0]), sideOfBox(box, [10, 10])]).toEqual(['right', 'left', 'up', 'down']);
    expect(sideOfBox(box, [10, 5])).toBeNull();
    expect(tidyRoute([[0, 0], [0, 0], [5, 0], [10, 0], [10, 10]])).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});

describe('an arrow that finds its own way', () => {
  const ID = 'ill';
  const boxAt = (ws: SigCurveWorkspace, x: number, y: number, w = 12, h = 10): SigCurveWorkspace => {
    const rect = defaultPart('rect', [x, y]);
    return addDrawnPart(ws, ID, { ...rect, params: { ...rect.params, widthMm: w, heightMm: h } } as typeof rect).workspace;
  };
  /** Two boxes with a third between them, and a connector from the first to the second. */
  function scene(): SigCurveWorkspace {
    let ws = addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 100, heightMm: 60 });
    ws = boxAt(boxAt(boxAt(ws, 15, 30), 85, 30), 50, 30, 10, 24);
    ws = addDrawnPart(ws, ID, defaultPart('connector', [20, 30], [80, 30])).workspace;
    ws = attachPart(ws, ID, 'part-4', { hostId: 'part-1', anchor: { kind: 'box', x: 1, y: 0.5 } }, { onto: true });
    return attachPart(ws, ID, 'part-4', { hostId: 'part-2', anchor: { kind: 'box', x: 0, y: 0.5 } }, { onto: true, end: true });
  }
  const arrow = (ws: SigCurveWorkspace): ArrowPart => findIllustration(ws, ID)!.parts.find((p) => p.id === 'part-4') as ArrowPart;
  const onPage = (ws: SigCurveWorkspace): P[] => arrow(ws).params.points.map((p) => partToPage(arrow(ws).place, p) as P);

  it('is a part of its own tool, attached at both ends, and goes around what lies between them', () => {
    expect(defaultPart('connector', [0, 0], [10, 0])).toMatchObject({ type: 'arrow', name: 'Connector', params: { head: 'arrow', route: 'elbow' } });
    const ws = scene();
    const way = onPage(ws);
    expect([way[0], way[way.length - 1]]).toEqual([[21, 30], [79, 30]]);
    expect(square(way)).toBe(true);
    expect(keepsOut(way, { x0: 45, y0: 18, x1: 55, y1: 42 })).toBe(true);
    expect(way.length).toBeGreaterThan(2);
    expect(unsavableDrawing(findIllustration(ws, ID)!)).toBeNull();
  });

  it('finds its way again when a part moves: out of the way, into the way, or one of its two ends', () => {
    const ws = scene();
    // the part between is moved away: the way is straight
    const clear = changeDrawnPart(ws, ID, 'part-3', { place: { xMm: 50, yMm: 8 } });
    expect(onPage(clear)).toEqual([[21, 30], [79, 30]]);
    // and back into the way
    const again = changeDrawnPart(clear, ID, 'part-3', { place: { xMm: 50, yMm: 30 } });
    expect(onPage(again)).toEqual(onPage(ws));
    // the part at its end is moved: the arrow stays on it
    const moved = changeDrawnPart(ws, ID, 'part-2', { place: { xMm: 85, yMm: 48 } });
    const way = onPage(moved);
    expect(way[way.length - 1]).toEqual([79, 48]);
    expect(square(way)).toBe(true);
    expect(keepsOut(way, { x0: 45, y0: 18, x1: 55, y1: 42 })).toBe(true);
  });

  it('keeps its way when its ends are at places that are not round numbers, and is the same drawing when nothing moved', () => {
    let ws = scene();
    ws = changeDrawnPart(ws, ID, 'part-1', { place: { xMm: 14.337, yMm: 29.4415 } });
    ws = changeDrawnPart(ws, ID, 'part-2', { place: { xMm: 84.6661, yMm: 33.2227 } });
    const way = onPage(ws);
    expect(way.length).toBeGreaterThan(2);
    expect(square(way)).toBe(true);
    expect(keepsOut(way, { x0: 45, y0: 18, x1: 55, y1: 42 })).toBe(true);
    // a change that moves nothing leaves the arrow as the same object
    const again = changeDrawnPart(ws, ID, 'part-3', { name: 'In the way' });
    expect(arrow(again)).toBe(arrow(ws));
    expect(onPage(again)).toEqual(way);
  });

  it('takes the shortest way around when asked, and keeps the way it has when it is set back to as drawn', () => {
    const ws = scene();
    const around = changeDrawnPart(ws, ID, 'part-4', { params: { ...arrow(ws).params, route: 'around' } });
    const way = onPage(around);
    expect(square(way)).toBe(false);
    expect(lengthOf(way)).toBeLessThan(lengthOf(onPage(ws)));
    expect(keepsOut(way, { x0: 45, y0: 18, x1: 55, y1: 42 })).toBe(true);
    const kept = changeDrawnPart(ws, ID, 'part-4', { params: { route: undefined } });
    expect(arrow(kept).params.route).toBeUndefined();
    expect(onPage(kept)).toEqual(onPage(ws));
    // as drawn, it is stretched with its ends as any arrow is, and no longer goes around
    const moved = changeDrawnPart(kept, ID, 'part-3', { place: { xMm: 50, yMm: 8 } });
    expect(onPage(moved)).toEqual(onPage(ws));
  });

  it('is drawn with its corners rounded off', () => {
    const ws = scene();
    const svg = renderSceneToSvg(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: ID }, 100, 60) as never, { xmlDeclaration: false, pretty: false } as never);
    // the shaft of the arrow is one path of curves: straight stretches with a small bow at each corner
    const curves = (d: string): number => (d.match(/C/g) ?? []).length;
    const shafts = [...svg.matchAll(/<path[^>]* d="([^"]+)"/g)].map((m) => m[1]!).filter((d) => curves(d) >= 5 && !/[LZ]/.test(d));
    expect(shafts).toHaveLength(1);
    // as drawn, the same points are joined by straight lines
    const plain = changeDrawnPart(ws, ID, 'part-4', { params: { route: undefined } });
    const svgPlain = renderSceneToSvg(buildIllustrationPanelScene(plain, 'p', { kind: 'illustration', illustrationId: ID }, 100, 60) as never, { xmlDeclaration: false, pretty: false } as never);
    expect([...svgPlain.matchAll(/<path[^>]* d="([^"]+)"/g)].map((m) => m[1]!).filter((d) => curves(d) >= 5 && !/[LZ]/.test(d))).toHaveLength(0);
  });
});
