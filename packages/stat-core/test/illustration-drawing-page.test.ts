/**
 * The drawing page of an illustration: shapes, labels, arrows, ions, membranes and markers, how they are drawn,
 * and how they ride on each other. Every structure here is made up: a barrel with three ions on its axis.
 */
import { describe, expect, it } from 'vitest';
import {
  PT_TO_MM,
  addDrawnPart,
  addIllustration,
  addMolecule,
  addMoleculeSite,
  alignParts,
  anchorPlace,
  attachPart,
  buildIllustrationPanelScene,
  changeDrawnPart,
  changeMolecule,
  createEmptyWorkspace,
  defaultMoleculeParams,
  defaultPart,
  describeDrawnParts,
  drawPart,
  duplicatePart,
  findIllustration,
  labelSize,
  lineLength,
  lineThrough,
  maskCovers,
  nearestOnLine,
  orderPart,
  pageToPart,
  parseResidueList,
  parseWorkspace,
  partAt,
  ionPlaces,
  partBox,
  partPageBox,
  partPoints,
  partToPage,
  pictureMask,
  pointOnLine,
  readMoleculeFile,
  removeMoleculeSite,
  removePart,
  resizePart,
  scaleIllustration,
  setIllustrationLook,
  sitInMembrane,
  snapAt,
  storedDrawing,
  suggestedMembraneBand,
  trimLine,
  turnView,
  type ArrowPart,
  type IonPart,
  type DrawPartContext,
  type DrawnPart,
  type Illustration,
  type IllustrationPart,
  type LabelPart,
  type MembranePart,
  type MoleculePart,
  type SceneDocument,
  type SceneNode,
  type ShapePart,
  type SigCurveWorkspace,
} from '../src/index.js';
import { barrel, pdbText, type MadeAtom } from './support/made-up-structures.js';

const ion = (number: number, at: [number, number, number]): MadeAtom => ({ chain: 'A', number, residue: 'CA', name: 'CA', element: 'CA', at, hetero: true, ligand: true });
const PORE = { atoms: [...barrel(), ion(901, [0, 0, -8]), ion(902, [0, 0, 0]), ion(903, [0, 0, 8])] };

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
/** A turn in space about the upright axis of the screen. */
const aboutUpright = (degrees: number): [[number, number, number], [number, number, number], [number, number, number]] => {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [[c, 0, s], [0, 1, 0], [-s, 0, c]];
};
const pt = (mm: number): number => mm / PT_TO_MM;
/** Every node of a list, groups opened. */
const flat = (nodes: readonly SceneNode[]): SceneNode[] => nodes.flatMap((n) => (n.kind === 'group' ? flat(n.children) : [n]));
const allNodes = (doc: SceneDocument): SceneNode[] => flat(doc.layers.flatMap((l) => l.nodes));
const starts = (nodes: readonly SceneNode[]): number => nodes.reduce((n, node) => n + (node.kind === 'path' ? node.commands.filter((c) => c.op === 'M').length : 0), 0);

const empty = (): SigCurveWorkspace => addIllustration(createEmptyWorkspace({ id: 'ws', name: 'Paper' }), { id: 'ill', name: 'Scheme', widthMm: 100, heightMm: 80 });
const ill = (ws: SigCurveWorkspace): Illustration => findIllustration(ws, 'ill')!;
const part = <T extends IllustrationPart = IllustrationPart>(ws: SigCurveWorkspace, id: string): T => ill(ws).parts.find((p) => p.id === id) as T;
/** A project with the made-up pore as part-1, 40 mm wide, in the middle of the page. */
const withPore = (): SigCurveWorkspace => {
  const file = readMoleculeFile({ name: 'made-up-pore.pdb', text: pdbText(PORE) });
  return addMolecule(empty(), 'ill', file, defaultMoleculeParams(file, { widthMm: 40 })).workspace;
};

describe('the geometry of parts', () => {
  it('goes from the frame of a part to the page and back, mirrored and turned', () => {
    const place = { xMm: 30, yMm: 20, turnDeg: 90, flipped: true };
    // mirrored first: 5 to the right becomes 5 to the left, then a quarter turn clockwise puts that above
    const [x, y] = partToPage(place, [5, 0]);
    expect(x).toBeCloseTo(30, 9);
    expect(y).toBeCloseTo(15, 9);
    const back = pageToPart(place, partToPage(place, [3.5, -2.25]));
    expect(back[0]).toBeCloseTo(3.5, 9);
    expect(back[1]).toBeCloseTo(-2.25, 9);
  });

  it('draws a curve through every one of its points, and measures along it', () => {
    const points: [number, number][] = [[0, 0], [10, 5], [20, 0], [30, 8]];
    const curve = lineThrough(points, true);
    for (const p of points) expect(nearestOnLine(curve, p)!.distance).toBeLessThan(0.05);
    const straight = lineThrough([[0, 0], [30, 0], [30, 40]], false);
    expect(lineLength(straight)).toBeCloseTo(70, 6);
    expect(pointOnLine(straight, 0.5)!.point[0]).toBeCloseTo(30, 1);
    expect(pointOnLine(straight, 0.5)!.point[1]).toBeCloseTo(5, 1);
    expect(lineLength(trimLine(straight, 4, 6))).toBeCloseTo(60, 3);
    expect(lineLength(trimLine(curve, 2, 3))).toBeCloseTo(lineLength(curve) - 5, 2);
  });

  it('knows the box of each kind of part', () => {
    const rect = { ...defaultPart('rect', [0, 0]), id: 'a', name: 'a' } as ShapePart;
    expect(partBox(rect)).toEqual({ x0: -8, y0: -5, x1: 8, y1: 5 });
    const label = { ...defaultPart('label', [0, 0]), id: 'b', name: 'b', params: { text: 'Pore', align: 'left' } } as LabelPart;
    const size = labelSize(label.params);
    expect(partBox(label).x0).toBe(0);
    expect(partBox(label).x1).toBeCloseTo(size.widthMm, 9);
    // 8 pt text is about 3.4 mm high with its air
    expect(size.heightMm).toBeCloseTo(8 * PT_TO_MM * 1.2, 6);
    // a part turned by a quarter takes a box that is as wide as it was high
    const box = partPageBox(rect, { xMm: 50, yMm: 40, turnDeg: 90 });
    expect(box.x1 - box.x0).toBeCloseTo(10, 6);
    expect(box.y1 - box.y0).toBeCloseTo(16, 6);
  });
});

describe('a drawn part', () => {
  const made = (tool: Parameters<typeof defaultPart>[0], more: Record<string, unknown> = {}): DrawnPart => ({ ...defaultPart(tool, [20, 20]), id: 'p', name: 'p', ...more }) as DrawnPart;

  it('has its lines in points, whatever its size', () => {
    for (const size of [4, 40]) {
      const rect = made('rect', { params: { shape: 'rect', widthMm: size, heightMm: size } });
      const [node] = drawPart(rect, rect.place, CTX).art;
      expect(node.kind).toBe('path');
      expect(pt((node as { strokeWidth: number }).strokeWidth)).toBeCloseTo(0.5, 3);
    }
    const thin = made('line', { style: { strokeWidthPt: 0.1 } });
    expect(pt((drawPart(thin, thin.place, CTX).art[0] as { strokeWidth: number }).strokeWidth)).toBeCloseTo(0.1, 3);
    const arrow = made('arrow');
    expect(pt((drawPart(arrow, arrow.place, CTX).art[0] as { strokeWidth: number }).strokeWidth)).toBeCloseTo(0.75, 3);
  });

  it('writes a label as text of the figure, 8 pt unless another size is set, on top of the art', () => {
    const label = made('label', { params: { text: 'Selectivity filter' } });
    const { art, top } = drawPart(label, label.place, CTX);
    expect(art).toHaveLength(0);
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({ kind: 'text', text: 'Selectivity filter', fontSizePt: 8, x: 20, y: 20, textAnchor: 'middle', fill: '#111111' });
    const small = made('label', { params: { text: 'tiny', sizePt: 4, bold: true, align: 'left' } });
    expect(drawPart(small, small.place, CTX).top[0]).toMatchObject({ fontSizePt: 4, fontWeight: 'bold', textAnchor: 'start' });
  });

  it('draws a leader from a label to its free end, starting at the edge of the text', () => {
    const label = made('label', { params: { text: 'Pore', leader: true, leaderTo: [0, 12] } });
    const { top } = drawPart(label, label.place, CTX);
    const line = top.find((n) => n.kind === 'path')!;
    expect(line.kind === 'path' && line.commands).toEqual([
      { op: 'M', x: 20, y: expect.any(Number) },
      { op: 'L', x: 20, y: 32 },
    ]);
    // it does not run through the letters
    expect(line.kind === 'path' && (line.commands[0] as { y: number }).y).toBeGreaterThan(21.5);
    expect(pt((line as { strokeWidth: number }).strokeWidth)).toBeCloseTo(0.35, 3);
    // without an end there is no leader
    expect(drawPart(made('label', { params: { text: 'Pore', leader: true } }), label.place, CTX).top).toHaveLength(1);
  });

  it('ends an arrow with a head, a bar or a dot, and ends the line inside a head', () => {
    const arrow = made('arrow') as ArrowPart;
    const nodes = drawPart(arrow, arrow.place, CTX).art;
    expect(nodes).toHaveLength(2);
    const shaft = nodes[0].kind === 'path' ? nodes[0].commands : [];
    // the head has its tip at the last point; the line stops short of it
    expect((shaft[shaft.length - 1] as { x: number }).x).toBeLessThan(28);
    expect(nodes[1]).toMatchObject({ kind: 'path', fill: '#111111' });
    expect(nodes[1].kind === 'path' && nodes[1].commands[0]).toEqual({ op: 'M', x: 28, y: 20 });
    const both = { ...arrow, params: { ...arrow.params, tail: 'dot' as const, head: 'bar' as const } };
    const blocked = drawPart(both, both.place, CTX).art;
    expect(blocked).toHaveLength(3);
    // a bar is across the line, and the line reaches it
    const bar = blocked[2].kind === 'path' ? blocked[2].commands : [];
    expect((bar[0] as { x: number }).x).toBe(28);
    expect((bar[1] as { x: number }).x).toBe(28);
    expect((bar[0] as { y: number }).y).not.toBe((bar[1] as { y: number }).y);
    const dashed = drawPart({ ...arrow, style: { dashed: true } }, arrow.place, CTX).art[0];
    expect(dashed.kind === 'path' && dashed.strokeDasharray?.length).toBe(2);
  });

  it('has three looks: flat, lines only, and soft with a paler tone inside', () => {
    const oval = made('ellipse', { style: { fill: '#88aacc' } });
    const flatLook = drawPart(oval, oval.place, CTX).art;
    expect(flatLook).toHaveLength(1);
    expect(flatLook[0]).toMatchObject({ fill: '#88aacc' });
    expect(drawPart(oval, oval.place, { ...CTX, look: 'line' }).art[0]).toMatchObject({ fill: '#ffffff', stroke: '#111111' });
    const soft = drawPart(oval, oval.place, { ...CTX, look: 'soft' }).art;
    expect(soft).toHaveLength(2);
    expect(soft[1]).toMatchObject({ stroke: 'none' });
    expect((soft[1] as { fill: string }).fill).not.toBe('#88aacc');
    // an open line has no fill in any look; a shape can have none
    for (const look of ['flat', 'line', 'soft'] as const) expect(drawPart(made('curve'), [20, 20] as never, { ...CTX, look }).art[0]).toMatchObject({ fill: 'none' });
    expect(drawPart(made('rect', { style: { fill: 'none' } }), oval.place, CTX).art[0]).toMatchObject({ fill: 'none' });
  });

  it('draws an ion as a ball with its name beside it, and a marker in four marks', () => {
    const ball = made('ion', { params: { radiusMm: 1.2, color: '#4f9d74', label: 'Ca²⁺' } });
    const nodes = drawPart(ball, ball.place, CTX).art;
    expect(nodes[0]).toMatchObject({ kind: 'circle', cx: 20, cy: 20, r: 1.2, fill: '#4f9d74' });
    expect(nodes[1]).toMatchObject({ kind: 'text', text: 'Ca²⁺', fontSizePt: 8, textAnchor: 'start' });
    expect((nodes[1] as { x: number }).x).toBeGreaterThan(21.2);
    for (const mark of ['dot', 'ring', 'star', 'triangle'] as const) {
      const marker = made('marker', { params: { mark, sizeMm: 2, color: '#d1495b' } });
      const [node] = drawPart(marker, marker.place, CTX).art;
      expect(node.kind).toBe('path');
      expect(mark === 'ring' ? (node as { stroke: string }).stroke : (node as { fill: string }).fill).toBe('#d1495b');
    }
  });

  it('makes a line, an arrow, a curve and a sheet of membrane from where a drag began to where it ended', () => {
    for (const tool of ['line', 'arrow', 'inhibit', 'curve', 'membrane'] as const) {
      const drawn = defaultPart(tool, [10, 20], [50, 40]);
      expect(drawn.place).toEqual({ xMm: 30, yMm: 30 });
      const points = partPoints({ ...drawn, id: 'p', name: 'p' } as DrawnPart)!;
      expect(partToPage(drawn.place, points[0])).toEqual([10, 20]);
      expect(partToPage(drawn.place, points[points.length - 1])).toEqual([50, 40]);
      expect(points).toHaveLength(tool === 'curve' || tool === 'membrane' ? 3 : 2);
    }
    // a click alone gives the usual size
    expect(defaultPart('membrane', [30, 30]).params).toMatchObject({ points: [[-25, 0], [0, 0], [25, 0]] });
  });

  it('draws a cloud of ions as one part: evenly spread, the same each time, inside its area', () => {
    const cloud = made('ions', { params: { radiusMm: 0.6, color: '#e07b39', count: 30, spreadMm: [20, 12], seed: 4 } });
    const balls = drawPart(cloud, cloud.place, CTX).art.filter((n) => n.kind === 'circle') as { cx: number; cy: number; r: number }[];
    expect(balls).toHaveLength(30);
    for (const b of balls) {
      expect(Math.abs(b.cx - 20)).toBeLessThanOrEqual(10 - 0.6 + 1e-9);
      expect(Math.abs(b.cy - 20)).toBeLessThanOrEqual(6 - 0.6 + 1e-9);
    }
    // none on top of another
    for (let i = 0; i < balls.length; i++) for (let j = 0; j < i; j++) expect(Math.hypot(balls[i].cx - balls[j].cx, balls[i].cy - balls[j].cy)).toBeGreaterThan(1.2);
    expect(drawPart(cloud, cloud.place, CTX)).toEqual(drawPart(cloud, cloud.place, CTX));
    // five more leave the first thirty where they are; another seed moves them
    const places = ionPlaces(cloud.params);
    expect(ionPlaces({ ...cloud.params, count: 35 }).slice(0, 30)).toEqual(places);
    expect(ionPlaces({ ...cloud.params, seed: 5 })).not.toEqual(places);
    expect(partBox(cloud)).toEqual({ x0: -10, y0: -6, x1: 10, y1: 6 });
    // it has no name beside it, and turns with its place
    expect(drawPart({ ...cloud, params: { ...cloud.params, label: 'Ca²⁺' } }, cloud.place, CTX).art.some((n) => n.kind === 'text')).toBe(false);
    const turned = drawPart(cloud, { ...cloud.place, turnDeg: 90 }, CTX).art.filter((n) => n.kind === 'circle') as { cx: number; cy: number }[];
    expect(turned[0].cx - 20).toBeCloseTo(-(balls[0].cy - 20), 2);
    expect(turned[0].cy - 20).toBeCloseTo(balls[0].cx - 20, 2);
    // resized by hand, the area changes and the ions keep their size; with the whole drawing, both change
    const added = addDrawnPart(empty(), 'ill', defaultPart('ions', [30, 30]));
    const resized = resizePart(added.workspace, 'ill', added.partId, 2, 1);
    const wide = part<IonPart>(resized, added.partId);
    expect(wide.params).toMatchObject({ radiusMm: 0.6, spreadMm: [28, 10], count: 12 });
    const half = part<IonPart>(scaleIllustration(added.workspace, 'ill', 0.5), added.partId);
    expect(half.params).toMatchObject({ radiusMm: 0.3, spreadMm: [7, 5] });
    // picked by one of its ions, not by the space between them
    const first = partToPage(wide.place, ionPlaces(wide.params)[0]);
    expect(partAt(resized, ill(resized), first, 0.5)).toBe(added.partId);
    const gap = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k): [number, number] => [17 + k * 2.6, 26.3]).find((p) => ionPlaces(wide.params).every((q) => Math.hypot(...([partToPage(wide.place, q)[0] - p[0], partToPage(wide.place, q)[1] - p[1]] as [number, number])) > 1.6))!;
    expect(partAt(resized, ill(resized), gap, 0.5)).toBeNull();
    expect(parseWorkspace(JSON.parse(JSON.stringify(added.workspace))).illustrations).toEqual(added.workspace.illustrations);
    expect(describeDrawnParts(ill(added.workspace))).toBe('Drawn in Panelwise: 12 ions.');
  });

  it('draws a membrane as lipids, as a band or as a line, along a sheet or round a cell', () => {
    const sheet = made('membrane') as MembranePart;
    const lipids = drawPart(sheet, sheet.place, CTX).art;
    // tails first, heads on top: one path each
    expect(lipids).toHaveLength(2);
    const heads = starts([lipids[1]]);
    // a head is 0.68 mm wide and they stand shoulder to shoulder on both sides of 50 mm
    expect(heads).toBeGreaterThan(120);
    expect(heads).toBeLessThan(136);
    expect(starts([lipids[0]])).toBe(2 * heads);
    for (const n of lipids) expect(pt((n as { strokeWidth: number }).strokeWidth)).toBeCloseTo(0.35, 3);
    const band = drawPart({ ...sheet, params: { ...sheet.params, draw: 'band' } }, sheet.place, CTX).art;
    expect(band).toHaveLength(3);
    expect(band[0]).toMatchObject({ stroke: 'none' });
    const line = drawPart({ ...sheet, params: { ...sheet.params, draw: 'line' } }, sheet.place, CTX).art;
    expect(line).toHaveLength(1);
    expect(pt((line[0] as { strokeWidth: number }).strokeWidth)).toBeCloseTo(1.5, 3);
    const cell = made('cell') as MembranePart;
    const ring = drawPart(cell, cell.place, CTX).art;
    expect(ring).toHaveLength(3);
    // twice as long a sheet has twice the lipids, of the same size
    const long = { ...sheet, params: { ...sheet.params, points: [[-50, 0], [0, 0], [50, 0]] as [number, number][] } };
    expect(starts([drawPart(long, long.place, CTX).art[1]])).toBeGreaterThan(1.9 * heads);
  });

  it('leaves out the lipids under what rides the membrane', () => {
    const sheet = made('membrane') as MembranePart;
    const all = starts([drawPart(sheet, sheet.place, CTX).art[1]]);
    // something 10 mm wide sits in the middle
    const covered = (x: number, _y: number, reach: number): boolean => Math.abs(x - 20) < 5 + reach;
    const open = drawPart(sheet, sheet.place, { ...CTX, covered });
    const left = starts([open.art[1]]);
    expect(left).toBeLessThan(all - 24);
    expect(left).toBeGreaterThan(all - 34);
    // no head reaches into it
    for (const n of open.art) if (n.kind === 'path') for (const c of n.commands) if (c.op !== 'Z') expect(Math.abs(c.x - 20)).toBeGreaterThan(4.9);
    // a band is opened there too
    const band = drawPart({ ...sheet, params: { ...sheet.params, draw: 'band' } }, sheet.place, { ...CTX, covered }).art;
    expect(band).toHaveLength(6);
  });

  it('is drawn the same every time', () => {
    for (const tool of ['rect', 'ellipse', 'line', 'curve', 'arrow', 'inhibit', 'label', 'ion', 'membrane', 'cell', 'vesicle', 'marker'] as const) {
      const p = made(tool);
      const place = { ...p.place, turnDeg: 33 };
      expect(JSON.stringify(drawPart(p, place, CTX))).toBe(JSON.stringify(drawPart(p, place, CTX)));
      const nodes = [...drawPart(p, place, CTX).art, ...drawPart(p, place, CTX).top];
      expect(nodes.length).toBeGreaterThan(0);
      for (const n of nodes) if (n.kind === 'path') for (const c of n.commands) if (c.op !== 'Z') expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true);
    }
  });
});

describe('the page of an illustration', () => {
  it('adds parts on top, each with the next number and a name of its kind', () => {
    const a = addDrawnPart(empty(), 'ill', defaultPart('rect', [20, 20]));
    const b = addDrawnPart(a.workspace, 'ill', defaultPart('cell', [50, 40]));
    const c = addDrawnPart(b.workspace, 'ill', { ...defaultPart('label', [10, 10]), name: 'Title' });
    expect(ill(c.workspace).parts.map((p) => [p.id, p.name, p.type])).toEqual([
      ['part-1', 'Rectangle', 'shape'],
      ['part-2', 'Cell', 'membrane'],
      ['part-3', 'Title', 'label'],
    ]);
    expect(ill(c.workspace).nextPart).toBe(4);
    expect(c.workspace.schemaVersion).toBe('1.1.0');
  });

  it('changes the settings, the look and the points of a part', () => {
    const made = addDrawnPart(empty(), 'ill', defaultPart('arrow', [20, 20], [40, 30]));
    let ws = made.workspace;
    expect(part<ArrowPart>(ws, made.partId).place).toEqual({ xMm: 30, yMm: 25 });
    ws = changeDrawnPart(ws, 'ill', made.partId, { params: { head: 'bar', curved: true }, style: { stroke: '#aa3333', strokeWidthPt: 1 }, name: 'Blocks' });
    expect(part<ArrowPart>(ws, made.partId)).toMatchObject({ name: 'Blocks', params: { head: 'bar', curved: true }, style: { stroke: '#aa3333', strokeWidthPt: 1 } });
    // a setting given as undefined is taken away, and a style without settings is gone
    ws = changeDrawnPart(ws, 'ill', made.partId, { params: { curved: undefined }, style: { stroke: undefined, strokeWidthPt: undefined } });
    expect(part<ArrowPart>(ws, made.partId).params).toEqual({ points: [[-10, -5], [10, 5]], head: 'bar' });
    expect(part(ws, made.partId).style).toBeUndefined();
    // points are given on the page; the place goes to their middle
    ws = changeDrawnPart(ws, 'ill', made.partId, { pagePoints: [[10, 10], [30, 10], [50, 40]] });
    expect(part<ArrowPart>(ws, made.partId)).toMatchObject({ place: { xMm: 30, yMm: 25 }, params: { points: [[-20, -15], [0, -15], [20, 15]] } });
    expect(() => changeDrawnPart(ws, 'ill', made.partId, { pagePoints: [[1, 1]] })).toThrow('A line needs two points');
    const rect = addDrawnPart(ws, 'ill', defaultPart('rect', [20, 20]));
    expect(() => changeDrawnPart(rect.workspace, 'ill', rect.partId, { pagePoints: [[1, 1], [2, 2]] })).toThrow('This part has no points to move');
    expect(ill(setIllustrationLook(ws, 'ill', 'soft')).look).toBe('soft');
  });

  it('orders, copies and lines up parts', () => {
    let ws = empty();
    for (const [tool, at] of [['rect', [20, 20]], ['ellipse', [50, 30]], ['label', [70, 60]]] as const) ws = addDrawnPart(ws, 'ill', defaultPart(tool, [...at])).workspace;
    const order = (w: SigCurveWorkspace): string => ill(w).parts.map((p) => p.id).join(' ');
    expect(order(orderPart(ws, 'ill', 'part-1', 'front'))).toBe('part-2 part-3 part-1');
    expect(order(orderPart(ws, 'ill', 'part-3', 'back'))).toBe('part-3 part-1 part-2');
    expect(order(orderPart(ws, 'ill', 'part-1', 'forward'))).toBe('part-2 part-1 part-3');
    expect(orderPart(ws, 'ill', 'part-1', 'backward')).toBe(ws);
    const copy = duplicatePart(ws, 'ill', 'part-2');
    expect(copy.partId).toBe('part-4');
    expect(part(copy.workspace, 'part-4')).toMatchObject({ name: 'Ellipse copy', place: { xMm: 53, yMm: 33 }, params: part(ws, 'part-2').params });
    const left = alignParts(ws, 'ill', ['part-1', 'part-2'], 'left');
    expect(partPageBox(part(left, 'part-1')).x0).toBeCloseTo(12, 6);
    expect(partPageBox(part(left, 'part-2')).x0).toBeCloseTo(12, 6);
    const middle = alignParts(ws, 'ill', ['part-1', 'part-2'], 'middle');
    expect(part(middle, 'part-1').place.yMm).toBeCloseTo(part(middle, 'part-2').place.yMm, 6);
    // one part alone is lined up on the page
    expect(part(alignParts(ws, 'ill', ['part-1'], 'center'), 'part-1').place.xMm).toBeCloseTo(50, 6);
  });

  it('tells which part is at a point: the frontmost, text first', () => {
    let ws = empty();
    ws = addDrawnPart(ws, 'ill', defaultPart('rect', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('ellipse', [24, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('label', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('line', [60, 60], [80, 60])).workspace;
    expect(partAt(ws, ill(ws), [20, 20])).toBe('part-3');
    expect(partAt(ws, ill(ws), [26, 17])).toBe('part-2');
    expect(partAt(ws, ill(ws), [13, 24])).toBe('part-1');
    expect(partAt(ws, ill(ws), [70, 60.6])).toBe('part-4');
    expect(partAt(ws, ill(ws), [70, 64])).toBeNull();
    // a shape without a fill is hit on its line only
    const hollow = changeDrawnPart(ws, 'ill', 'part-2', { style: { fill: 'none' } });
    expect(partAt(hollow, ill(hollow), [26, 17])).toBe('part-1');
  });

  it('resizes a part without touching its text or its lines', () => {
    let ws = addDrawnPart(empty(), 'ill', defaultPart('rect', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', { ...defaultPart('label', [40, 40]), params: { text: 'Pore', sizePt: 8 } }).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('membrane', [50, 60])).workspace;
    const big = resizePart(ws, 'ill', 'part-1', 2, 3, { xMm: 28, yMm: 30 });
    expect(part<ShapePart>(big, 'part-1')).toMatchObject({ place: { xMm: 28, yMm: 30 }, params: { widthMm: 32, heightMm: 30 } });
    const line = (w: SigCurveWorkspace): number => pt((drawPart(part<ShapePart>(w, 'part-1'), part(w, 'part-1').place, CTX).art[0] as { strokeWidth: number }).strokeWidth);
    expect(line(big)).toBeCloseTo(line(ws), 9);
    // a label has nothing to resize, and a longer membrane is not a thicker one
    expect(part<LabelPart>(resizePart(ws, 'ill', 'part-2', 3, 3), 'part-2').params).toEqual({ text: 'Pore', sizePt: 8 });
    const long = part<MembranePart>(resizePart(ws, 'ill', 'part-3', 2, 1), 'part-3').params;
    expect(long.points).toEqual([[-50, 0], [0, 0], [50, 0]]);
    expect(long.thicknessMm).toBe(4);
    expect(() => resizePart(ws, 'ill', 'part-1', 0, 1)).toThrow('A part cannot be made that small');
  });

  it('scales the whole drawing with its molecule, and text and lines stay as they are', () => {
    let ws = withPore();
    ws = addDrawnPart(ws, 'ill', defaultPart('rect', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', { ...defaultPart('label', [50, 10]), params: { text: 'Pore' } }).workspace;
    const half = scaleIllustration(ws, 'ill', 0.5);
    expect(ill(half)).toMatchObject({ widthMm: 50, heightMm: 40 });
    expect(part<MoleculePart>(half, 'part-1').drawing.widthMm).toBeCloseTo(part<MoleculePart>(ws, 'part-1').drawing.widthMm / 2, 1);
    expect(part<MoleculePart>(half, 'part-1').place).toEqual({ xMm: 25, yMm: 20 });
    expect(part<ShapePart>(half, 'part-2')).toMatchObject({ place: { xMm: 10, yMm: 10 }, params: { widthMm: 8, heightMm: 5 } });
    const text = (w: SigCurveWorkspace): SceneNode => drawPart(part<LabelPart>(w, 'part-3'), part(w, 'part-3').place, CTX).top[0];
    expect(text(half)).toMatchObject({ fontSizePt: 8, x: 25, y: 5 });
    const weight = (w: SigCurveWorkspace): number => (drawPart(part<ShapePart>(w, 'part-2'), part(w, 'part-2').place, CTX).art[0] as { strokeWidth: number }).strokeWidth;
    expect(weight(half)).toBe(weight(ws));
    expect(scaleIllustration(ws, 'ill', 1)).toBe(ws);
    expect(() => scaleIllustration(ws, 'ill', 0)).toThrow('The scale has to be between 0.01 and 100');
  });
});

describe('parts that ride on other parts', () => {
  it('finds the residue under a point of a molecule, and names it', () => {
    const ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const target = snapAt(ws, ill(ws), [pore.place.xMm - 12, pore.place.yMm]);
    expect(target).toMatchObject({ hostId: 'part-1', anchor: { kind: 'residue', chainId: 'A' } });
    expect(target!.what).toMatch(/^[A-Z][a-z]{2} \d+ of chain A in made-up-pore$/);
    // the anchor is on the molecule, near the point
    expect(Math.hypot(target!.point[0] - (pore.place.xMm - 12), target!.point[1] - pore.place.yMm)).toBeLessThan(2.5);
    const picture = storedDrawing(ws.assets!.find((a) => a.id === pore.drawing.assetId))!;
    expect(maskCovers(pictureMask(picture), target!.point[0] - (pore.place.xMm - pore.drawing.widthMm / 2), target!.point[1] - (pore.place.yMm - pore.drawing.heightMm / 2), 0.3)).toBe(true);
    // off the molecule there is nothing to attach to
    expect(snapAt(ws, ill(ws), [3, 3])).toBeNull();
    expect(snapAt(ws, ill(ws), [pore.place.xMm - 12, pore.place.yMm], { except: ['part-1'] })).toBeNull();
  });

  it('keeps a label on its residue when the molecule is moved, turned on the page, or turned in space', () => {
    let ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const target = snapAt(ws, ill(ws), [pore.place.xMm - 12, pore.place.yMm])!;
    const label = addDrawnPart(ws, 'ill', { ...defaultPart('label', [12, 12]), params: { text: 'Gate' } });
    ws = attachPart(label.workspace, 'ill', label.partId, target);
    const offset = [12 - target.point[0], 12 - target.point[1]];
    // attaching leaves the label where it was, with a leader to the residue
    expect(part<LabelPart>(ws, label.partId)).toMatchObject({ place: { xMm: 12, yMm: 12 }, params: { leader: true }, attach: { to: 'part-1', anchor: target.anchor } });
    expect(part(ws, label.partId).attach!.offsetMm![0]).toBeCloseTo(offset[0], 2);
    const follows = (next: SigCurveWorkspace): void => {
      const at = anchorPlace(next, part(next, 'part-1'), target.anchor)!.point;
      expect(part(next, label.partId).place.xMm).toBeCloseTo(at[0] + offset[0], 2);
      expect(part(next, label.partId).place.yMm).toBeCloseTo(at[1] + offset[1], 2);
    };
    const moved = changeDrawnPart(ws, 'ill', 'part-1', { place: { xMm: 60, yMm: 50 } });
    expect(part(moved, label.partId).place.xMm).toBeCloseTo(12 + 60 - pore.place.xMm, 2);
    follows(moved);
    const onPage = changeDrawnPart(ws, 'ill', 'part-1', { place: { ...pore.place, turnDeg: 90 } });
    expect(part(onPage, label.partId).place).not.toEqual(part(ws, label.partId).place);
    follows(onPage);
    // a turn in space draws the molecule again; the residue is elsewhere in the new picture
    const turned = changeMolecule(ws, 'ill', 'part-1', { view: turnView(pore.params.view, aboutUpright(70)) });
    expect(turned.redrawn).toBe(true);
    const before = anchorPlace(ws, part(ws, 'part-1'), target.anchor)!.point;
    const after = anchorPlace(turned.workspace, part(turned.workspace, 'part-1'), target.anchor)!.point;
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(1);
    follows(turned.workspace);
    // the leader ends on the residue
    const leader = drawPart(part<LabelPart>(turned.workspace, label.partId), part(turned.workspace, label.partId).place, CTX).top.find((n) => n.kind === 'path')!;
    const end = leader.kind === 'path' ? (leader.commands[1] as { x: number; y: number }) : { x: 0, y: 0 };
    expect(end.x).toBeCloseTo(after[0], 2);
    expect(end.y).toBeCloseTo(after[1], 2);
  });

  it('marks a residue that has gone to the far side, and draws its leader dashed', () => {
    let ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const target = snapAt(ws, ill(ws), [pore.place.xMm - 12, pore.place.yMm])!;
    const label = addDrawnPart(ws, 'ill', { ...defaultPart('label', [12, 12]), params: { text: 'Gate' } });
    ws = attachPart(label.workspace, 'ill', label.partId, target);
    expect(part(ws, label.partId).attach!.far).toBeUndefined();
    const behind = changeMolecule(ws, 'ill', 'part-1', { view: turnView(pore.params.view, aboutUpright(180)) }).workspace;
    expect(part(behind, label.partId).attach!.far).toBe(true);
    const leader = drawPart(part<LabelPart>(behind, label.partId), part(behind, label.partId).place, CTX).top.find((n) => n.kind === 'path')!;
    expect(leader.kind === 'path' && leader.strokeDasharray?.length).toBe(2);
  });

  it('puts a marker onto a residue, and keeps a part that is moved by hand attached at its new distance', () => {
    let ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const target = snapAt(ws, ill(ws), [pore.place.xMm + 10, pore.place.yMm - 4])!;
    const marker = addDrawnPart(ws, 'ill', defaultPart('marker', [5, 5]));
    ws = attachPart(marker.workspace, 'ill', marker.partId, target, { onto: true });
    expect(part(ws, marker.partId).place.xMm).toBeCloseTo(target.point[0], 2);
    expect(part(ws, marker.partId).place.yMm).toBeCloseTo(target.point[1], 2);
    // dragged 3 mm to the right: still on the same residue, 3 mm from it
    const dragged = changeDrawnPart(ws, 'ill', marker.partId, { place: { xMm: target.point[0] + 3, yMm: target.point[1] } });
    expect(part(dragged, marker.partId).attach).toMatchObject({ to: 'part-1', anchor: target.anchor });
    expect(part(dragged, marker.partId).attach!.offsetMm![0]).toBeCloseTo(3, 2);
    const moved = changeDrawnPart(dragged, 'ill', 'part-1', { place: { xMm: pore.place.xMm + 7, yMm: pore.place.yMm } });
    expect(part(moved, marker.partId).place.xMm).toBeCloseTo(target.point[0] + 10, 2);
    // set free, it stays where it is and no longer follows
    const free = attachPart(moved, 'ill', marker.partId, null);
    expect(part(free, marker.partId).attach).toBeUndefined();
    expect(part(free, marker.partId).place).toEqual(part(moved, marker.partId).place);
    const away = changeDrawnPart(free, 'ill', 'part-1', { place: { xMm: 10, yMm: 10 } });
    expect(part(away, marker.partId).place).toEqual(part(moved, marker.partId).place);
  });

  it('keeps a label on a drawn shape when the shape is moved, turned or made larger', () => {
    let ws = addDrawnPart(empty(), 'ill', defaultPart('ellipse', [40, 40])).workspace;
    const label = addDrawnPart(ws, 'ill', { ...defaultPart('label', [60, 30]), params: { text: 'Nucleus' } });
    // the right end of the oval
    const target = snapAt(label.workspace, ill(label.workspace), [47.2, 40.3], { except: [label.partId] })!;
    expect(target).toMatchObject({ hostId: 'part-1', anchor: { kind: 'path' }, what: 'the outline of Ellipse' });
    expect(target.point[0]).toBeCloseTo(47, 1);
    ws = attachPart(label.workspace, 'ill', label.partId, target);
    expect(part(ws, label.partId).place).toEqual({ xMm: 60, yMm: 30 });
    const moved = changeDrawnPart(ws, 'ill', 'part-1', { place: { xMm: 50, yMm: 45 } });
    expect(part(moved, label.partId).place.xMm).toBeCloseTo(70, 2);
    expect(part(moved, label.partId).place.yMm).toBeCloseTo(35, 2);
    // twice as wide: its right end is 7 mm further out, and so is the label's anchor
    const wide = resizePart(ws, 'ill', 'part-1', 2, 1);
    const end = anchorPlace(wide, part(wide, 'part-1'), part(wide, label.partId).attach!.anchor)!.point;
    expect(end[0]).toBeCloseTo(54, 1);
    const leader = drawPart(part<LabelPart>(wide, label.partId), part(wide, label.partId).place, CTX).top.find((n) => n.kind === 'path')!;
    expect(leader.kind === 'path' && (leader.commands[1] as { x: number }).x).toBeCloseTo(end[0], 2);
    // inside a filled shape a part attaches to a place in it
    expect(snapAt(ws, ill(ws), [40, 40], { except: [label.partId] })).toMatchObject({ anchor: { kind: 'box', x: 0.5, y: 0.5 }, what: 'a place in Ellipse' });
  });

  it('lets a molecule ride a membrane: it follows the line and turns with it, and the lipids under it are left out', () => {
    let ws = withPore();
    const sheet = addDrawnPart(ws, 'ill', { ...defaultPart('membrane', [50, 40]), params: { form: 'sheet', points: [[-45, 0], [0, 0], [45, 0]], thicknessMm: 5, draw: 'lipids' } });
    ws = orderPart(sheet.workspace, 'ill', sheet.partId, 'back');
    const free = buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 80);
    const target = snapAt(ws, ill(ws), [50, 40.5], { except: ['part-1'], outlineOnly: true })!;
    expect(target).toMatchObject({ hostId: sheet.partId, anchor: { kind: 'path' }, what: 'the membrane Membrane' });
    ws = attachPart(ws, 'ill', 'part-1', target);
    expect(part(ws, 'part-1')).toMatchObject({ place: { xMm: 50, yMm: 40 }, attach: { to: sheet.partId, turnDeg: 0 } });
    // the membrane moves: the molecule goes with it
    const moved = changeDrawnPart(ws, 'ill', sheet.partId, { place: { xMm: 55, yMm: 30 } });
    expect(part(moved, 'part-1').place).toMatchObject({ xMm: 55, yMm: 30 });
    // the membrane is tilted: the molecule stays in it and tilts with it
    const tilted = changeDrawnPart(ws, 'ill', sheet.partId, { place: { xMm: 50, yMm: 40, turnDeg: 20 } });
    expect(part(tilted, 'part-1').place.turnDeg).toBeCloseTo(20, 2);
    // the molecule is slid along by hand: it stays attached, further along
    const slid = changeDrawnPart(ws, 'ill', 'part-1', { place: { xMm: 70, yMm: 41 } });
    expect(part(slid, 'part-1').attach!.anchor).toMatchObject({ kind: 'path' });
    expect((part(slid, 'part-1').attach!.anchor as { at: number }).at).toBeGreaterThan(0.65);
    expect(part(slid, 'part-1').attach!.offsetMm![1]).toBeCloseTo(1, 1);
    // in the scene the membrane is behind the molecule and has no lipids under it
    const riding = buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 80);
    const lipids = (doc: SceneDocument): number => starts(flat(doc.layers.flatMap((l) => l.nodes).filter((n) => n.dataAttr?.partId === sheet.partId)).slice(-1));
    expect(lipids(riding)).toBeLessThan(lipids(free) - 20);
    const kinds = riding.layers.flatMap((l) => l.nodes).map((n) => `${n.kind} ${n.dataAttr?.partId}`);
    expect(kinds).toEqual([`group ${sheet.partId}`, 'vector part-1']);
  });

  it('draws a membrane whole over a part that sits in it but was sent behind it', () => {
    let ws = empty();
    const sheet = addDrawnPart(ws, 'ill', { ...defaultPart('membrane', [50, 40]), params: { form: 'sheet', points: [[-45, 0], [0, 0], [45, 0]], thicknessMm: 5, draw: 'lipids' } });
    const box = addDrawnPart(sheet.workspace, 'ill', { ...defaultPart('rect', [50, 40]), params: { shape: 'rect', widthMm: 20, heightMm: 12 } });
    const lipids = (w: typeof ws): number => {
      const doc = buildIllustrationPanelScene(w, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 80);
      return starts(flat(doc.layers.flatMap((l) => l.nodes).filter((n) => n.dataAttr?.partId === sheet.partId)).slice(-1));
    };
    const free = lipids(box.workspace);
    // the shape sits in the membrane and lies in front of it: the lipids under it are left out
    ws = sitInMembrane(box.workspace, 'ill', box.partId, sheet.partId);
    expect(part(ws, box.partId).attach?.to).toBe(sheet.partId);
    expect(lipids(ws)).toBeLessThan(free - 20);
    // sent to the back it is behind the membrane, which is drawn whole; it still rides the membrane
    const behind = orderPart(ws, 'ill', box.partId, 'back');
    expect(ill(behind).parts.map((p) => p.id)).toEqual([box.partId, sheet.partId]);
    expect(part(behind, box.partId).attach?.to).toBe(sheet.partId);
    expect(lipids(behind)).toBe(free);
    // and brought to the front again it opens the membrane as before
    expect(lipids(orderPart(behind, 'ill', box.partId, 'front'))).toBe(lipids(ws));
  });

  it('fills a membrane between its lipids, which hides what lies behind it', () => {
    const at = (params: Partial<MembranePart['params']>, look: 'flat' | 'line' | 'soft' = 'flat', covered?: DrawPartContext['covered']) => {
      const sheet = { ...defaultPart('membrane', [50, 40]), id: 'm', name: 'Membrane', params: { form: 'sheet', points: [[-40, 0], [40, 0]], thicknessMm: 5, draw: 'lipids', ...params } } as MembranePart;
      return drawPart(sheet, sheet.place, { ...CTX, look, ...(covered ? { covered } : {}) }).art as Extract<SceneNode, { kind: 'path' }>[];
    };
    const box = (n: Extract<SceneNode, { kind: 'path' }>) => {
      const pts = (n.commands as { op: string; x: number; y: number }[]).filter((c) => c.op !== 'Z');
      return { x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)), y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)) };
    };
    // open as before without a color: only tails and heads
    const open = at({});
    expect(open).toHaveLength(2);
    // with one: a fill under both, from the middle of the heads on one side to those on the other, over the whole length
    const filled = at({ between: '#ffffff' });
    expect(filled.slice(1)).toEqual(open);
    expect(filled[0]).toMatchObject({ fill: '#ffffff', stroke: 'none' });
    const b = box(filled[0]!);
    expect([b.x0, b.x1]).toEqual([10, 90]);
    expect(b.y1 - b.y0).toBeGreaterThan(5 * 0.8);
    expect(b.y1 - b.y0).toBeLessThan(5);
    // in the line look it is the paper; in the soft look it takes the place of the pale band
    expect(at({ between: '#ffcc00' }, 'line')[0]!.fill).toBe('#ffffff');
    expect(at({ between: '#ffcc00' }, 'soft').map((n) => n.fill)[0]).toBe('#ffcc00');
    expect(at({ between: '#ffcc00' }, 'soft')).toHaveLength(at({}, 'soft').length);
    // a part that sits in the membrane opens the fill as it opens the lipids
    const halves = at({ between: '#ffffff' }, 'flat', (x) => x > 45 && x < 55);
    expect(halves.filter((n) => n.fill === '#ffffff').map((n) => box(n)).map((h) => [Math.round(h.x0), Math.round(h.x1)])).toEqual([[10, 45], [55, 90]]);
    // around a cell it is a ring without a slit: its outline comes back to where it began, on both sides
    const ring = at({ form: 'vesicle', points: undefined, widthMm: 20, heightMm: 20, between: '#ffffff' })[0]!;
    const pts = (ring.commands as { op: string; x: number; y: number }[]).filter((c) => c.op !== 'Z').map((c) => `${c.x} ${c.y}`);
    const half = pts.length / 2;
    expect(pts[half - 1]).toBe(pts[0]);
    expect(pts[half]).toBe(pts.at(-1));
    // kept in the project file
    const ws = addDrawnPart(empty(), 'ill', { ...defaultPart('membrane', [50, 40]), params: { form: 'sheet', points: [[-40, 0], [40, 0]], thicknessMm: 5, draw: 'lipids', between: '#fff4d6' } });
    expect(part<MembranePart>(parseWorkspace(JSON.parse(JSON.stringify(ws.workspace))), ws.partId).params.between).toBe('#fff4d6');
  });

  it('makes an arrow with both ends attached follow both parts', () => {
    let ws = empty();
    ws = addDrawnPart(ws, 'ill', defaultPart('rect', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('ellipse', [70, 20])).workspace;
    const arrow = addDrawnPart(ws, 'ill', { ...defaultPart('arrow', [28, 20], [63, 20]), params: { points: [[-17.5, 0], [0, -6], [17.5, 0]], curved: true, head: 'arrow' } });
    ws = arrow.workspace;
    ws = attachPart(ws, 'ill', arrow.partId, snapAt(ws, ill(ws), [28, 20], { except: [arrow.partId] }));
    ws = attachPart(ws, 'ill', arrow.partId, snapAt(ws, ill(ws), [63, 20], { except: [arrow.partId] }), { end: true });
    expect(part<ArrowPart>(ws, arrow.partId)).toMatchObject({ attach: { to: 'part-1' }, attachEnd: { to: 'part-2' } });
    const ends = (w: SigCurveWorkspace): [number, number][] => {
      const a = part<ArrowPart>(w, arrow.partId);
      return [partToPage(a.place, a.params.points[0]), partToPage(a.place, a.params.points[2])];
    };
    expect(ends(ws)[0][0]).toBeCloseTo(28, 1);
    // the second shape goes down the page: the end of the arrow goes with it, its start stays, its bend follows
    const moved = changeDrawnPart(ws, 'ill', 'part-2', { place: { xMm: 70, yMm: 60 } });
    expect(ends(moved)[0][0]).toBeCloseTo(28, 1);
    expect(ends(moved)[0][1]).toBeCloseTo(20, 1);
    expect(ends(moved)[1][0]).toBeCloseTo(63, 1);
    expect(ends(moved)[1][1]).toBeCloseTo(60, 1);
    const bend = partToPage(part<ArrowPart>(moved, arrow.partId).place, part<ArrowPart>(moved, arrow.partId).params.points[1]);
    expect(bend[1]).toBeGreaterThan(30);
    // taking a host away sets the arrow's end free, where it is
    const gone = removePart(moved, 'ill', 'part-2');
    expect(part<ArrowPart>(gone, arrow.partId).attachEnd).toBeUndefined();
    expect(ends(gone)[1][1]).toBeCloseTo(60, 1);
  });

  it('seats a molecule in a membrane at its oily band, upright to the membrane', () => {
    let ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const band = suggestedMembraneBand(ws, pore)!;
    // the barrel is oily in its middle band, and a membrane at its scale is 38 Å thick
    expect(Math.abs(band.belowMiddleMm)).toBeLessThan(pore.drawing.heightMm * 0.2);
    expect(band.thicknessMm).toBeCloseTo(38 * pore.drawing.frame!.scale, 2);
    const sheet = addDrawnPart(ws, 'ill', { ...defaultPart('membrane', [50, 60]), params: { form: 'sheet', points: [[-45, 0], [0, 0], [45, 0]], thicknessMm: band.thicknessMm, draw: 'lipids' } });
    ws = sitInMembrane(sheet.workspace, 'ill', 'part-1', sheet.partId);
    // the band is on the line of the membrane: the molecule's middle is that much above it
    expect(part(ws, 'part-1').place.xMm).toBeCloseTo(50, 1);
    expect(part(ws, 'part-1').place.yMm).toBeCloseTo(60 - band.belowMiddleMm, 2);
    expect(part(ws, 'part-1').attach).toMatchObject({ to: sheet.partId, anchor: { kind: 'path' }, turnDeg: 0 });
    // moved across the membrane by hand, it keeps that band and still rides
    const across = changeDrawnPart(ws, 'ill', 'part-1', { place: { ...part(ws, 'part-1').place, yMm: 57 } });
    expect(part(across, 'part-1').attach!.offsetMm![1]).toBeCloseTo(-3, 2);
    const moved = changeDrawnPart(across, 'ill', sheet.partId, { place: { xMm: 50, yMm: 40 } });
    expect(part(moved, 'part-1').place.yMm).toBeCloseTo(37, 2);
    // the other way up, and at a chosen place along the membrane
    const over = sitInMembrane(ws, 'ill', 'part-1', sheet.partId, { otherSide: true, at: 0.25 });
    expect(part(over, 'part-1').place.turnDeg).toBeCloseTo(180, 2);
    expect(part(over, 'part-1').place.xMm).toBeCloseTo(27.5, 0);
    expect(() => sitInMembrane(ws, 'ill', sheet.partId, 'part-1')).toThrow('The part to sit in is not a membrane');
    const label = addDrawnPart(ws, 'ill', defaultPart('label', [5, 5]));
    expect(() => sitInMembrane(label.workspace, 'ill', label.partId, sheet.partId)).toThrow('Only a molecule, a protein shape or a shape can sit in a membrane');
  });

  it('closes a sheet of membrane into a cell of any outline', () => {
    const made = addDrawnPart(empty(), 'ill', { ...defaultPart('membrane', [50, 40]), params: { form: 'sheet', points: [[-30, -10], [0, -16], [30, -8], [26, 12], [-28, 14]], closed: true, thicknessMm: 2, draw: 'band' } });
    const cell = part<MembranePart>(made.workspace, made.partId);
    const nodes = drawPart(cell, cell.place, CTX).art;
    // a ring: the fill, and its outer and inner edge as closed lines
    expect(nodes).toHaveLength(3);
    for (const n of nodes) expect(n.kind === 'path' && n.commands[n.commands.length - 1]).toEqual({ op: 'Z' });
    // with a fill, its inside is colored under the membrane; not in the look with lines only
    const filled = { ...cell, style: { fill: '#f6ead9' } };
    expect(drawPart(filled, cell.place, CTX).art).toHaveLength(4);
    expect(drawPart(filled, cell.place, CTX).art[0]).toMatchObject({ fill: '#f6ead9', stroke: 'none' });
    expect(drawPart(filled, cell.place, { ...CTX, look: 'line' }).art).toHaveLength(3);
    // a part attached at the end of the line is at its start too
    const a = anchorPlace(made.workspace, cell, { kind: 'path', at: 0 })!.point;
    const b = anchorPlace(made.workspace, cell, { kind: 'path', at: 1 })!.point;
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.05);
    expect(parseWorkspace(JSON.parse(JSON.stringify(made.workspace))).illustrations).toEqual(made.workspace.illustrations);
  });

  it('names a site of a molecule, and holds a part on the middle of its residues', () => {
    let ws = withPore();
    const pore = part<MoleculePart>(ws, 'part-1');
    const residues = parseResidueList('A 1-3, 21, A:41');
    expect(residues).toEqual([{ chainId: 'A', number: 1 }, { chainId: 'A', number: 2 }, { chainId: 'A', number: 3 }, { chainId: 'A', number: 21 }, { chainId: 'A', number: 41 }]);
    expect(parseResidueList('A12; B7 to 8')).toEqual([{ chainId: 'A', number: 12 }, { chainId: 'B', number: 7 }, { chainId: 'B', number: 8 }]);
    expect(() => parseResidueList('12')).toThrow('"12" has no chain: write it as A 12');
    expect(() => parseResidueList('A twelve')).toThrow('"A twelve" is not a residue');
    expect(() => parseResidueList(' ')).toThrow('Name at least one residue, such as A 120');
    const site = addMoleculeSite(ws, 'ill', 'part-1', 'Rim', residues);
    ws = site.workspace;
    expect(site.siteId).toBe('site-1');
    // a site is a name, not a new picture
    expect(part<MoleculePart>(ws, 'part-1').drawing).toEqual(pore.drawing);
    expect(part<MoleculePart>(ws, 'part-1').params.sites).toEqual([{ id: 'site-1', name: 'Rim', residues }]);
    const at = anchorPlace(ws, part(ws, 'part-1'), { kind: 'site', siteId: 'site-1' })!.point;
    const one = residues.map((r) => anchorPlace(ws, part(ws, 'part-1'), { kind: 'residue', ...r })!.point);
    expect(at[0]).toBeCloseTo(one.reduce((s, p) => s + p[0], 0) / one.length, 6);
    expect(at[1]).toBeCloseTo(one.reduce((s, p) => s + p[1], 0) / one.length, 6);
    const marker = addDrawnPart(ws, 'ill', defaultPart('marker', [5, 5]));
    ws = attachPart(marker.workspace, 'ill', marker.partId, { hostId: 'part-1', anchor: { kind: 'site', siteId: 'site-1' } }, { onto: true });
    expect(part(ws, marker.partId).place.xMm).toBeCloseTo(at[0], 2);
    expect(() => addMoleculeSite(ws, 'ill', 'part-1', 'Nowhere', [{ chainId: 'Z', number: 5 }])).toThrow('None of these residues is in the structure of this molecule');
    expect(() => addMoleculeSite(ws, 'ill', 'part-1', ' ', residues)).toThrow('A site needs a name');
    // taken away, the marker is free where it was
    const gone = removeMoleculeSite(ws, 'ill', 'part-1', 'site-1');
    expect(part<MoleculePart>(gone, 'part-1').params.sites).toBeUndefined();
    expect(part(gone, marker.partId).attach).toBeUndefined();
    expect(part(gone, marker.partId).place).toEqual(part(ws, marker.partId).place);
  });

  it('refuses a circle and a place that is not there', () => {
    let ws = empty();
    ws = addDrawnPart(ws, 'ill', defaultPart('rect', [20, 20])).workspace;
    ws = addDrawnPart(ws, 'ill', defaultPart('ellipse', [60, 20])).workspace;
    ws = attachPart(ws, 'ill', 'part-2', { hostId: 'part-1', anchor: { kind: 'box', x: 1, y: 0.5 } });
    expect(() => attachPart(ws, 'ill', 'part-1', { hostId: 'part-2', anchor: { kind: 'box', x: 0, y: 0 } })).toThrow('Ellipse is attached to Rectangle, so Rectangle cannot be attached to it');
    expect(() => attachPart(ws, 'ill', 'part-1', { hostId: 'part-1', anchor: { kind: 'box', x: 0, y: 0 } })).toThrow('A part cannot be attached to itself');
    expect(() => attachPart(ws, 'ill', 'part-2', { hostId: 'part-1', anchor: { kind: 'residue', chainId: 'A', number: 4 } })).toThrow('This place was not found on Rectangle');
    expect(() => attachPart(ws, 'ill', 'part-2', { hostId: 'part-9', anchor: { kind: 'box', x: 0, y: 0 } })).toThrow('The part to attach to is not in the illustration');
  });
});

describe('a drawing with drawn parts, in a project', () => {
  const full = (): SigCurveWorkspace => {
    let ws = withPore();
    for (const tool of ['rect', 'ellipse', 'line', 'curve', 'arrow', 'inhibit', 'label', 'ion', 'membrane', 'cell', 'vesicle', 'marker'] as const) ws = addDrawnPart(ws, 'ill', defaultPart(tool, [30, 30])).workspace;
    ws = attachPart(ws, 'ill', 'part-8', snapAt(ws, ill(ws), [48, 40], { except: ['part-8'] }));
    return setIllustrationLook(ws, 'ill', 'soft');
  };

  it('is saved and read back the same', () => {
    const ws = full();
    const again = parseWorkspace(JSON.parse(JSON.stringify(ws)));
    expect(again.illustrations).toEqual(ws.illustrations);
    expect(JSON.stringify(buildIllustrationPanelScene(again, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 80))).toBe(
      JSON.stringify(buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 100, 80)),
    );
  });

  it('is refused when a part is damaged', () => {
    const broken = (change: (parts: Record<string, unknown>[]) => void): (() => unknown) => {
      const copy = JSON.parse(JSON.stringify(full())) as { illustrations: { parts: Record<string, unknown>[] }[] };
      change(copy.illustrations[0].parts);
      return () => parseWorkspace(copy);
    };
    expect(broken(() => undefined)).not.toThrow();
    expect(broken((parts) => ((parts[3].params as { points: unknown[] }).points = [[1, 1]]))).toThrow();
    expect(broken((parts) => ((parts[12].params as { mark: string }).mark = 'heart'))).toThrow();
    expect(broken((parts) => (parts[1].type = 'blob'))).toThrow();
    expect(broken((parts) => ((parts[7].params as { sizePt: number }).sizePt = -2))).toThrow();
  });

  it('draws every part in the scene of its panel: the art in order, text on top', () => {
    const ws = full();
    const doc = buildIllustrationPanelScene(ws, 'p', { kind: 'illustration', illustrationId: 'ill' }, 120, 90);
    const art = doc.layers.find((l) => l.id === 'data-points')!.nodes;
    expect(art.map((n) => n.dataAttr?.partId)).toEqual(ill(ws).parts.filter((p) => p.type !== 'label').map((p) => p.id));
    expect(art.every((n) => n.dataAttr?.role === 'illustration-part')).toBe(true);
    const top = doc.layers.find((l) => l.id === 'annotations')!.nodes;
    expect(top.map((n) => n.dataAttr?.partId)).toEqual(['part-8']);
    // the page of the drawing is in the middle of a larger panel
    expect(top[0]).toMatchObject({ kind: 'group', translateX: 10, translateY: 5 });
    expect(allNodes(doc).filter((n) => n.kind === 'text').map((n) => (n.kind === 'text' ? n.fontSizePt : 0))).toEqual([8]);
    // a hidden part is not drawn
    const hidden = changeDrawnPart(ws, 'ill', 'part-2', { hidden: true });
    const fewer = buildIllustrationPanelScene(hidden, 'p', { kind: 'illustration', illustrationId: 'ill' }, 120, 90);
    expect(fewer.layers.find((l) => l.id === 'data-points')!.nodes.some((n) => n.dataAttr?.partId === 'part-2')).toBe(false);
  });

  it('says in the Source record what was drawn by hand', () => {
    expect(describeDrawnParts(ill(full()))).toBe('Drawn in Panelwise: 4 shapes, 2 arrows, 3 membranes, 1 label, 1 ion and 1 marker.');
    expect(describeDrawnParts(ill(withPore()))).toBe('');
    const one = addDrawnPart(empty(), 'ill', defaultPart('label', [5, 5])).workspace;
    expect(describeDrawnParts(ill(one))).toBe('Drawn in Panelwise: 1 label.');
  });
});
