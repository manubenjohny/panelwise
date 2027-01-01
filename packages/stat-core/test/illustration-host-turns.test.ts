/**
 * What goes with a part: marks on a diagram or a piece of art turn and are mirrored with it, parts in a stack
 * keep their order, parts that ride on others are lined up once. And the looking up along an outline, the
 * rougher edge of a shadow during a drag, and names that differ between two drawings in one page.
 */
import { describe, expect, it } from 'vitest';
import {
  addDrawnPart,
  addIllustration,
  addPtm,
  alignParts,
  attachPart,
  bioArtFileRequest,
  buildIllustrationPanelScene,
  changeDrawnPart,
  createEmptyWorkspace,
  defaultPart,
  distributeParts,
  findIllustration,
  movePartsBy,
  nearestOnLine,
  orderParts,
  ovalLine,
  partPageBox,
  pointOnLine,
  renderSceneToSvg,
  silhouetteOfNodes,
  walkLine,
  type IllustrationPart,
  type SigCurveWorkspace,
} from '../src/index.js';

const ID = 'scheme';
const project = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper', now: '2026-01-01T00:00:00Z' }), { id: ID, name: 'Scheme', widthMm: 120, heightMm: 90 });
const put = (ws: SigCurveWorkspace, kind: Parameters<typeof defaultPart>[0], at: [number, number]) => addDrawnPart(ws, ID, defaultPart(kind, at) as Parameters<typeof addDrawnPart>[2]);
const partsOf = (ws: SigCurveWorkspace): IllustrationPart[] => findIllustration(ws, ID)!.parts;
const part = (ws: SigCurveWorkspace, id: string): IllustrationPart => partsOf(ws).find((p) => p.id === id)!;
const turn = (ws: SigCurveWorkspace, id: string): number => part(ws, id).place.turnDeg ?? 0;

describe('a mark on a part without an outline', () => {
  const host = put(project(), 'topology', [60, 45]);
  const made = addPtm(host.workspace, ID, host.partId, 'phosphate', { near: [60, 20] });
  const before = turn(made.workspace, made.partId);

  it('turns with its host and keeps its distance', () => {
    const turned = changeDrawnPart(made.workspace, ID, host.partId, { place: { ...part(made.workspace, host.partId).place, turnDeg: 90 } });
    expect((turn(turned, made.partId) - before + 360) % 360).toBeCloseTo(90, 1);
    const far = (ws: SigCurveWorkspace) => Math.hypot(part(ws, made.partId).place.xMm - 60, part(ws, made.partId).place.yMm - 45);
    expect(far(turned)).toBeCloseTo(far(made.workspace), 1);
  });

  it('is mirrored with its host, and comes back when the host is mirrored again', () => {
    // a mark at the left side: a mirrored host has it at the right
    const made = addPtm(host.workspace, ID, host.partId, 'phosphate', { near: [5, 45] });
    const place = part(made.workspace, host.partId).place;
    const tilted = changeDrawnPart(made.workspace, ID, host.partId, { place: { ...place, turnDeg: 20 } });
    const mirrored = changeDrawnPart(tilted, ID, host.partId, { place: { ...place, turnDeg: 20, flipped: true } });
    expect((turn(mirrored, made.partId) - turn(tilted, made.partId) + 720) % 360).toBeCloseTo(180, 0);
    expect(part(mirrored, made.partId).place.xMm).toBeGreaterThan(60);
    const back = changeDrawnPart(mirrored, ID, host.partId, { place: { ...place, turnDeg: 20 } });
    expect(turn(back, made.partId)).toBeCloseTo(turn(tilted, made.partId), 1);
  });

  it('turns also in a drawing that was made before marks turned with their host', () => {
    const old = structuredClone(made.workspace);
    const mark = partsOf(old).find((p) => p.id === made.partId)!;
    delete mark.attach!.turnDeg;
    const turned = changeDrawnPart(old, ID, host.partId, { place: { ...part(old, host.partId).place, turnDeg: 90 } });
    expect((turn(turned, made.partId) - before + 360) % 360).toBeCloseTo(90, 1);
  });
});

describe('several parts at once', () => {
  it('sends them forward or back without changing the order among them', () => {
    let ws = project();
    const ids = Array.from({ length: 4 }, (_, i) => {
      const r = put(ws, 'rect', [10 + 20 * i, 30]);
      ws = r.workspace;
      return r.partId;
    });
    const [a, b, c, d] = ids as [string, string, string, string];
    const order = (w: SigCurveWorkspace) => partsOf(w).map((p) => p.id);
    // the two in front cannot go further, and do not change places
    expect(order(orderParts(ws, ID, [c, d], 'forward'))).toEqual([a, b, c, d]);
    expect(order(orderParts(ws, ID, [b, d], 'forward'))).toEqual([a, c, b, d]);
    expect(order(orderParts(ws, ID, [a, b], 'backward'))).toEqual([a, b, c, d]);
    expect(order(orderParts(ws, ID, [a, c], 'front'))).toEqual([b, d, a, c]);
    expect(order(orderParts(ws, ID, [b, d], 'back'))).toEqual([b, d, a, c]);
    expect(() => orderParts(ws, ID, ['gone'], 'front')).toThrow(/not in the illustration/);
  });

  it('lines up a part and what rides on it, each once', () => {
    const one = put(project(), 'rect', [30, 30]);
    const two = put(one.workspace, 'rect', [70, 50]);
    const ion = put(two.workspace, 'ion', [71, 55]);
    const ws = attachPart(ion.workspace, ID, ion.partId, { hostId: two.partId, anchor: { kind: 'box', x: 0.5, y: 0.5 } });
    const lined = alignParts(ws, ID, [one.partId, two.partId, ion.partId], 'top');
    const top = partPageBox(part(ws, one.partId)).y0;
    for (const id of [one.partId, two.partId, ion.partId]) expect(partPageBox(part(lined, id)).y0).toBeCloseTo(top, 2);
  });

  it('spreads a part, its rider and another evenly', () => {
    const one = put(project(), 'ion', [10, 30]);
    const two = put(one.workspace, 'ion', [20, 30]);
    const three = put(two.workspace, 'ion', [70, 30]);
    const ws = attachPart(three.workspace, ID, two.partId, { hostId: one.partId, anchor: { kind: 'box', x: 0.5, y: 0.5 } });
    const spread = distributeParts(ws, ID, [one.partId, two.partId, three.partId], 'across');
    expect([one, two, three].map((p) => Math.round(part(spread, p.partId).place.xMm * 100) / 100)).toEqual([10, 40, 70]);
  });
});

describe('looking things up along an outline', () => {
  it('gives the same place as walking the line anew, however often it is asked', () => {
    const line = ovalLine(20, 10);
    const walked = walkLine(line, 0.25);
    for (const share of [0, 0.13, 0.5, 0.77]) {
      const on = pointOnLine(line, share)!;
      expect(pointOnLine(structuredClone(line), share)).toEqual(on);
      const near = nearestOnLine(line, on.point)!;
      expect(near.distance).toBeLessThan(0.13);
      // what is given out is the caller's: changing it changes nothing in the next answer
      near.on.point[0] = 999;
      on.along[0] = 999;
      expect(nearestOnLine(line, pointOnLine(line, share)!.point)!.on.point[0]).toBeLessThan(11);
      expect(Math.abs(pointOnLine(line, share)!.along[0])).toBeLessThanOrEqual(1);
    }
    expect(walkLine(line, 0.25)).toEqual(walked);
  });
});

describe('a shadow while its part is dragged', () => {
  it('has a rougher edge in the same place, and the exact one at rest', () => {
    const golgi = put(project(), 'organelle', [60, 45]);
    const ws = changeDrawnPart(golgi.workspace, ID, golgi.partId, { style: { shadow: { color: '#000000', opacity: 0.4, blurMm: 1, dxMm: 1, dyMm: 1 } } } as Parameters<typeof changeDrawnPart>[3]);
    const content = { kind: 'illustration', illustrationId: ID } as const;
    const svg = (draft?: boolean) => renderSceneToSvg(buildIllustrationPanelScene(ws, 'pan', content, 120, 90, undefined, draft ? { draft } : undefined));
    const rough = svg(true);
    const exact = svg();
    expect(exact).not.toBe(rough);
    expect(exact.length).toBeGreaterThan(rough.length);
    // a drag after it shows the exact edge that is known by now, and the exact picture stays what it was
    expect(svg()).toBe(exact);
    expect(svg(true)).toBe(exact);
  });

  it('covers the same area to within the coarser grid', () => {
    const area = (draft: boolean): number => {
      let [sum, x0, y0, x, y] = [0, 0, 0, 0, 0];
      for (const c of silhouetteOfNodes([{ kind: 'circle', cx: 40, cy: 40, r: 30, fill: '#000000' }], draft)) {
        if (c.op === 'M') [x0, y0, x, y] = [c.x, c.y, c.x, c.y];
        else if (c.op === 'L') {
          sum += x * c.y - c.x * y;
          [x, y] = [c.x, c.y];
        } else sum += x * y0 - x0 * y;
      }
      return Math.abs(sum / 2);
    };
    expect(Math.abs(area(false) / (Math.PI * 900) - 1)).toBeLessThan(0.006);
    expect(Math.abs(area(true) - area(false)) / area(false)).toBeLessThan(0.02);
  });
});

describe('two drawings in one page', () => {
  it('give their clips and gradients names of their own', () => {
    const rect = put(project(), 'rect', [40, 40]);
    const ws = changeDrawnPart(rect.workspace, ID, rect.partId, { style: { fill: '#8fa7cf', fillTo: '#ffffff' } } as Parameters<typeof changeDrawnPart>[3]);
    const doc = buildIllustrationPanelScene(ws, 'pan', { kind: 'illustration', illustrationId: ID }, 120, 90);
    const ids = (svg: string) => [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]!);
    const used = (svg: string) => [...svg.matchAll(/url\(#([^)]+)\)/g)].map((m) => m[1]!);
    const [one, two] = [renderSceneToSvg(doc, { idPrefix: 'a-' }), renderSceneToSvg(doc, { idPrefix: 'b-' })];
    expect(used(one).length).toBeGreaterThan(0);
    for (const svg of [one, two]) for (const name of used(svg)) expect(ids(svg)).toContain(name);
    expect(used(one).filter((name) => used(two).includes(name))).toEqual([]);
  });
});

describe('the page of an art entry', () => {
  const page = (files: string, cite = 'A Made-Up Group') => `<script>"filemapping":${files},"other":{"SVG":7}}</script><h6>Cite This Entry</h6><h6>${cite}. (1/2/2030). Made-up. NIAID NIH BIOART Source</h6>`;
  it('takes the file of this entry only, in whichever group it is named', () => {
    expect(bioArtFileRequest(page('{"77":{"AI":1},"78":{"PNG":2,"SVG":9003}}'), 12).request.url).toMatch(/\/12\/files\/9003$/);
    // no SVG in the list: a number that stands further on in the page is not taken for it
    expect(() => bioArtFileRequest(page('{"77":{"AI":1}}'), 12)).toThrow(/does not say where its SVG file is/);
  });
  it('reads written-out signs once', () => {
    expect(bioArtFileRequest(page('{"1":{"SVG":5}}', 'Smith &amp;amp; Made &lt;b&gt; &amp;lt;i&amp;gt;'), 12).author).toBe('Smith &amp; Made <b> &lt;i&gt;');
  });
});

describe('moving', () => {
  it('moves a mark with its host and no second time when both are chosen', () => {
    const host = put(project(), 'topology', [60, 45]);
    const made = addPtm(host.workspace, ID, host.partId, 'phosphate', { near: [60, 20] });
    const to = part(made.workspace, made.partId).place;
    const moved = movePartsBy(made.workspace, ID, new Map([[made.partId, [5, 3]], [host.partId, [5, 3]]]));
    expect(part(moved, made.partId).place.xMm).toBeCloseTo(to.xMm + 5, 2);
    expect(part(moved, made.partId).place.yMm).toBeCloseTo(to.yMm + 3, 2);
  });
});
