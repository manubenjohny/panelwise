/**
 * How the numbers and the title of an axis are written: left to right, bottom to top, top to bottom or at an
 * angle, and bold, italic or underlined. Unset, a graph is drawn exactly as before; set, the graph makes
 * room for the text.
 */
import { describe, expect, it } from 'vitest';
import {
  AxisSpecSchema,
  axisTextTurnDeg,
  buildPlotScene,
  createDefaultPlotSpec,
  estimateTextWidthMm,
  renderSceneToSvg,
  sceneContentBounds,
  sceneNodeBounds,
  type AxisSpec,
  type DataTable,
  type PlotSpec,
  type SceneDocument,
  type SceneNode,
} from '../src/index.js';

type Text = Extract<SceneNode, { kind: 'text' }>;

function axes(doc: SceneDocument): SceneNode[] {
  const out: SceneNode[] = [];
  const walk = (nodes: readonly SceneNode[], dx: number, dy: number) => {
    for (const n of nodes) {
      if (n.kind === 'group') walk(n.children, dx + (n.translateX ?? 0), dy + (n.translateY ?? 0));
      else if (n.kind === 'text') out.push({ ...n, x: n.x + dx, y: n.y + dy });
      else if (n.kind === 'line') out.push({ ...n, x1: n.x1 + dx, x2: n.x2 + dx, y1: n.y1 + dy, y2: n.y2 + dy });
      else out.push(n);
    }
  };
  walk(doc.layers.find((l) => l.id === 'axes')?.nodes ?? [], 0, 0);
  return out;
}
const texts = (doc: SceneDocument): Text[] => axes(doc).filter((n): n is Text => n.kind === 'text');
const title = (doc: SceneDocument, id: 'axis-x-title' | 'axis-y-title'): Text => texts(doc).find((t) => t.id === id)!;
const numbers = (doc: SceneDocument, labels: readonly string[]): Text[] => texts(doc).filter((t) => !t.id && labels.includes(t.text));
const box = (doc: SceneDocument) => doc.metadata!.plotBoxMm!;
const bounds = (t: Text) => sceneNodeBounds(t)!;

const xy: DataTable = {
  id: 'xy', name: 'Dose', kind: 'xy', subcolumnFormat: 'replicates', xFormat: 'numbers', subcolumnCount: 1, exclusions: [],
  xValues: [0, 2500, 5000, 7500, 10000, 12500],
  series: [
    { id: 'a', name: 'Group A', subcolumns: [[1000, 3000, 5000, 7000, 9000, 11000]] },
    { id: 'b', name: 'Group B', subcolumns: [[500, 2000, 4000, 6000, 8000, 10000]] },
  ],
};
const column = {
  id: 'c', name: 'Change', kind: 'column', exclusions: [],
  columns: [
    { id: 'c1', name: 'Wild type', values: [4, 5, 6, 5.5] },
    { id: 'c2', name: 'Variant one', values: [7, 8, 9, 8.5] },
    { id: 'c3', name: 'Variant two', values: [2, 3, 4, 3.5] },
  ],
} as unknown as DataTable;

const plot = (x: Partial<AxisSpec> = {}, y: Partial<AxisSpec> = {}): PlotSpec => {
  const p = createDefaultPlotSpec({ id: 'p', name: 'Dose', kind: 'xy', sourceId: 'xy' });
  return { ...p, xAxis: { ...p.xAxis, title: 'Time (ms)', ...x }, yAxis: { ...p.yAxis, title: 'Current density (pA/pF)', ...y } };
};
const bars = (x: Partial<AxisSpec> = {}, y: Partial<AxisSpec> = {}): PlotSpec => {
  const p = createDefaultPlotSpec({ id: 'pc', name: 'Change', kind: 'column', sourceId: 'c' });
  return { ...p, xAxis: { ...p.xAxis, ...x }, yAxis: { ...p.yAxis, title: 'Change (%)', ...y } };
};
const scene = (p: PlotSpec, table: DataTable = xy): SceneDocument => buildPlotScene(p, table, []);

/** Everything drawn stays on the page of the graph. */
function expectInside(doc: SceneDocument) {
  const b = sceneContentBounds(doc)!;
  expect(b.minX).toBeGreaterThanOrEqual(-0.05);
  expect(b.minY).toBeGreaterThanOrEqual(-0.05);
  expect(b.maxX).toBeLessThanOrEqual(doc.widthMm + 0.05);
  expect(b.maxY).toBeLessThanOrEqual(doc.heightMm + 0.05);
}
const yTicksOf = (doc: SceneDocument): Text[] => texts(doc).filter((t) => !t.id && t.x < box(doc).x && /^[\d,.−-]+$/.test(t.text));
const xTicksOf = (doc: SceneDocument): Text[] => texts(doc).filter((t) => !t.id && t.y > box(doc).y + box(doc).height && /^[\d,.−-]+$/.test(t.text));

describe('nothing set, or set to the usual direction: the graph is drawn as before', () => {
  const plain = scene(plot());
  it('an empty style and "auto" change nothing', () => {
    expect(scene(plot({ numbersText: {}, titleText: {} }, { numbersText: { direction: 'auto' }, titleText: { direction: 'auto' } }))).toEqual(plain);
  });
  it('the usual directions, chosen by name, draw the same texts at the same places', () => {
    const named = scene(plot({ numbersText: { direction: 'horizontal' }, titleText: { direction: 'horizontal' } }, { numbersText: { direction: 'horizontal' }, titleText: { direction: 'up' } }));
    expect(named).toEqual(plain);
    expect(plain.metadata?.axisPlacement).toBeUndefined();
  });
  it('a bar graph too', () => {
    expect(scene(bars({ numbersText: { direction: 'auto' } }), column)).toEqual(scene(bars(), column));
  });
  it('reads the direction as a turn', () => {
    expect(axisTextTurnDeg(undefined)).toBeNull();
    expect(axisTextTurnDeg({ direction: 'auto' })).toBeNull();
    expect(axisTextTurnDeg({ direction: 'horizontal' })).toBe(0);
    expect(axisTextTurnDeg({ direction: 'up' })).toBe(-90);
    expect(axisTextTurnDeg({ direction: 'down' })).toBe(90);
    expect(axisTextTurnDeg({ direction: 'angle', angleDeg: 45 })).toBe(-45);
    expect(axisTextTurnDeg({ direction: 'angle', angleDeg: 200 })).toBe(-90);
    expect(axisTextTurnDeg({ direction: 'angle' })).toBeNull();
    expect(Object.is(axisTextTurnDeg({ direction: 'angle', angleDeg: 0 }), 0)).toBe(true);
  });
});

describe('numbers of the Y axis', () => {
  it('bottom to top: each stands centered on its tick, clear of the line, and the title moves out', () => {
    const plain = scene(plot());
    const doc = scene(plot({}, { numbersText: { direction: 'up' } }));
    const b = box(doc);
    const ticks = yTicksOf(doc);
    expect(ticks.length).toBeGreaterThan(3);
    for (const t of ticks) {
      expect(t.rotateDeg).toBe(-90);
      expect(t.textAnchor).toBe('middle');
      expect(t.dominantBaseline).toBe('central');
      expect(bounds(t).maxX).toBeLessThan(b.x - 1);
      // centered on its tick: the tick line at the same height
      expect(axes(doc).some((n) => n.kind === 'line' && Math.abs(n.y1 - t.y) < 1e-6 && Math.abs(n.y2 - t.y) < 1e-6)).toBe(true);
    }
    // the title stands beyond them, as far from them as from level numbers
    const gap = (d: SceneDocument) => Math.min(...yTicksOf(d).map((t) => bounds(t).minX)) - bounds(title(d, 'axis-y-title')).maxX;
    expect(Math.abs(gap(doc) - gap(plain))).toBeLessThan(0.3);
    expect(gap(doc)).toBeGreaterThan(0.8);
    // upright numbers take less room across than level ones: the plot is at least as wide
    expect(box(doc).width).toBeGreaterThanOrEqual(box(plain).width - 0.05);
    expectInside(doc);
  });
  it('at an angle: the near end of each is at its tick, and the graph makes room', () => {
    const doc = scene(plot({}, { numbersText: { direction: 'angle', angleDeg: 30 } }));
    const ticks = yTicksOf(doc);
    expect(ticks.length).toBeGreaterThan(3);
    for (const t of ticks) {
      expect(t.rotateDeg).toBe(-30);
      expect(t.textAnchor).toBe('end');
      expect(bounds(t).maxX).toBeLessThan(box(doc).x - 0.8);
    }
    expect(bounds(title(doc, 'axis-y-title')).maxX).toBeLessThan(Math.min(...ticks.map((t) => bounds(t).minX)) - 0.3);
    expectInside(doc);
  });
  it('bold: wider numbers, the plot gives up the room, nothing overlaps or leaves the page', () => {
    const plain = scene(plot());
    const doc = scene(plot({}, { numbersText: { bold: true, italic: true, underline: true } }));
    const ticks = yTicksOf(doc);
    for (const t of ticks) {
      expect(t.fontWeight).toBe('bold');
      expect(t.fontStyle).toBe('italic');
      expect(t.underline).toBe(true);
      expect(t.rotateDeg).toBeUndefined();
    }
    expect(bounds(title(doc, 'axis-y-title')).maxX).toBeLessThan(Math.min(...ticks.map((t) => bounds(t).minX)) - 0.3);
    expect(box(doc).x).toBeGreaterThanOrEqual(box(plain).x);
    expect(bounds(title(doc, 'axis-y-title')).minX).toBeLessThan(bounds(title(plain, 'axis-y-title')).minX + box(doc).x - box(plain).x);
    expectInside(doc);
    const svg = renderSceneToSvg(doc);
    const tag = svg.match(new RegExp(`<text [^>]*>${ticks[ticks.length - 1]!.text}<`))?.[0] ?? "";
    for (const part of ['font-weight="bold"', 'font-style="italic"', 'text-decoration="underline"']) expect(tag).toContain(part);
  });
});

describe('numbers of the X axis', () => {
  it('at 45 degrees: each ends below its tick, the title stands below them, the graph makes room', () => {
    const plain = scene(plot());
    const doc = scene(plot({ numbersText: { direction: 'angle', angleDeg: 45 } }));
    const b = box(doc);
    const ticks = xTicksOf(doc);
    expect(ticks.length).toBeGreaterThan(3);
    for (const t of ticks) {
      expect(t.rotateDeg).toBe(-45);
      expect(t.textAnchor).toBe('end');
      expect(bounds(t).minY).toBeGreaterThan(b.y + b.height + 0.8);
      expect(bounds(t).maxX).toBeLessThan(t.x + 1.5);
    }
    const lowest = Math.max(...ticks.map((t) => bounds(t).maxY));
    expect(bounds(title(doc, 'axis-x-title')).minY).toBeGreaterThan(lowest - 0.05);
    expect(doc.heightMm - b.y - b.height).toBeGreaterThanOrEqual(plain.heightMm - box(plain).y - box(plain).height);
    expectInside(doc);
  });
  it('top to bottom and bottom to top: upright, starting or ending at the tick', () => {
    const down = scene(plot({ numbersText: { direction: 'down' } }));
    for (const t of xTicksOf(down)) {
      expect(t.rotateDeg).toBe(90);
      expect(t.textAnchor).toBe('start');
      expect(Math.abs((bounds(t).minX + bounds(t).maxX) / 2 - t.x)).toBeLessThan(1e-6);
    }
    const up = scene(plot({ numbersText: { direction: 'up' } }));
    for (const t of xTicksOf(up)) {
      expect(t.rotateDeg).toBe(-90);
      expect(t.textAnchor).toBe('end');
    }
    expectInside(down);
    expectInside(up);
  });
  it('names of groups: turned as asked, bold as asked, with room below', () => {
    const names = ['Wild type', 'Variant one', 'Variant two'];
    const plain = scene(bars(), column);
    const doc = scene(bars({ numbersText: { direction: 'angle', angleDeg: 60, bold: true } }), column);
    const drawn = numbers(doc, names);
    expect(drawn.map((t) => t.text)).toEqual(names);
    for (const t of drawn) {
      expect(t.rotateDeg).toBe(-60);
      expect(t.fontWeight).toBe('bold');
      expect(bounds(t).minY).toBeGreaterThan(box(doc).y + box(doc).height + 0.8);
    }
    expect(box(doc).height).toBeLessThan(box(plain).height);
    expectInside(doc);
    // level by choice: no turn at all
    const level = scene(bars({ numbersText: { direction: 'horizontal' } }), column);
    for (const t of numbers(level, names)) expect(t.rotateDeg).toBeUndefined();
  });
});

describe('titles', () => {
  it('the Y title left to right: level, beyond the numbers, with room made on the left', () => {
    const plain = scene(plot());
    const doc = scene(plot({}, { titleText: { direction: 'horizontal' } }));
    const t = title(doc, 'axis-y-title');
    expect(t.rotateDeg).toBeUndefined();
    expect(t.textAnchor).toBe('middle');
    const w = estimateTextWidthMm(t.text, t.fontSizePt);
    expect(bounds(t).maxX - bounds(t).minX).toBeCloseTo(w, 3);
    expect(bounds(t).maxX).toBeLessThan(Math.min(...yTicksOf(doc).map((n) => bounds(n).minX)) - 0.3);
    expect(box(doc).x).toBeGreaterThan(box(plain).x + w - 4);
    // in the middle of the axis
    expect(t.y).toBeCloseTo(box(doc).y + box(doc).height / 2, 0);
    expectInside(doc);
  });
  it('the Y title top to bottom, and at an angle', () => {
    const down = scene(plot({}, { titleText: { direction: 'down' } }));
    expect(title(down, 'axis-y-title').rotateDeg).toBe(90);
    expect(bounds(title(down, 'axis-y-title')).maxX).toBeLessThan(Math.min(...yTicksOf(down).map((n) => bounds(n).minX)) - 0.3);
    expectInside(down);
    const lean = scene(plot({}, { titleText: { direction: 'angle', angleDeg: 60 } }));
    expect(title(lean, 'axis-y-title').rotateDeg).toBe(-60);
    expect(bounds(title(lean, 'axis-y-title')).maxX).toBeLessThan(Math.min(...yTicksOf(lean).map((n) => bounds(n).minX)) - 0.3);
    expectInside(lean);
  });
  it('the X title bottom to top: upright below the numbers, with room made below', () => {
    const plain = scene(plot());
    const doc = scene(plot({ titleText: { direction: 'up' } }));
    const t = title(doc, 'axis-x-title');
    expect(t.rotateDeg).toBe(-90);
    expect(bounds(t).minY).toBeGreaterThan(Math.max(...xTicksOf(doc).map((n) => bounds(n).maxY)) - 0.05);
    expect(box(doc).height).toBeLessThan(box(plain).height - 5);
    expectInside(doc);
  });
  it('bold, italic and underlined titles keep their usual place', () => {
    const plain = scene(plot());
    const doc = scene(plot({ titleText: { italic: true, underline: true } }, { titleText: { bold: true } }));
    const [x, y] = [title(doc, 'axis-x-title'), title(doc, 'axis-y-title')];
    expect([x.fontStyle, x.underline, x.fontWeight]).toEqual(['italic', true, 'normal']);
    expect(y.fontWeight).toBe('bold');
    expect(y.rotateDeg).toBe(-90);
    expect(x.y).toBeCloseTo(title(plain, 'axis-x-title').y, 6);
    expectInside(doc);
    const svg = renderSceneToSvg(doc);
    expect(svg).toMatch(/id="axis-x-title"[^>]*font-style="italic"[^>]*text-decoration="underline"/);
    expect(svg).toMatch(/id="axis-y-title"[^>]*font-weight="bold"/);
  });
  it('a placed title keeps its side and its end of the axis when turned', () => {
    const doc = scene(plot({}, { titleText: { direction: 'horizontal' }, titlePlacement: { side: 'right', align: 'end' } }));
    const t = title(doc, 'axis-y-title');
    const b = box(doc);
    expect(bounds(t).minX).toBeGreaterThan(b.x);
    expect(bounds(t).minY).toBeCloseTo(b.y, 1);
    expectInside(doc);
  });
});

describe('in a saved project', () => {
  it('is kept, and an angle beyond a quarter turn is not accepted', () => {
    const axis = { title: 'Dose', scale: 'linear', numbersText: { direction: 'angle', angleDeg: 45, bold: true }, titleText: { direction: 'down', underline: true } };
    const read = AxisSpecSchema.parse(axis);
    expect(read.numbersText).toEqual({ direction: 'angle', angleDeg: 45, bold: true });
    expect(read.titleText).toEqual({ direction: 'down', underline: true });
    expect(AxisSpecSchema.safeParse({ ...axis, numbersText: { direction: 'angle', angleDeg: 120 } }).success).toBe(false);
    expect(AxisSpecSchema.parse({ title: 'Dose', scale: 'linear' }).numbersText).toBeUndefined();
  });
});
