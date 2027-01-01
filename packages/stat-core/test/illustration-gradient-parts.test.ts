/**
 * A gradient for every part that has a color: a fill that runs into a second color, fades out to nothing, or
 * is round about a point at its edge. Shapes, and the parts with a color of their own (a protein shape, an
 * organelle, a strand, a modification, ions, a marker, a membrane).
 */
import { describe, expect, it } from 'vitest';
import { defaultPart, drawPart, hasOwnColor, IllustrationSchema, withProteinKind, type DrawnPart, type DrawPartContext, type PartStyle, type ProteinKind, type SceneNode } from '../src/index.js';

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
type Vector = Extract<SceneNode, { kind: 'vector' }>;
type Stop = { offset: number; color: string; opacity?: number };
/** A straight fill has its two ends; a round one is the circle of radius 1 about (0, 0), put in its place by `transform`. */
type Paint = { type: string; stops: Stop[]; x1?: number; y1?: number; x2?: number; y2?: number; transform?: number[] };
/** Where a round fill has its middle, and how far it reaches across and down. */
const round = (p: Paint): { at: [number, number]; reach: [number, number] } => ({ at: [p.transform![4]!, p.transform![5]!], reach: [p.transform![0]!, p.transform![3]!] });
const rect = (style: PartStyle): DrawnPart => ({ ...defaultPart('rect', [30, 20]), id: 'p', name: 'p', params: { shape: 'rect', widthMm: 20, heightMm: 10 }, style }) as DrawnPart;
const art = (part: DrawnPart, ctx: DrawPartContext = CTX): SceneNode[] => drawPart(part, part.place, ctx).art;
const fillOf = (style: PartStyle): Paint => ((art(rect(style))[0] as Vector).drawing.items[0] as { fill: Paint }).fill;
const protein = (kind: ProteinKind, style?: PartStyle, color?: string): DrawnPart => {
  const first = { ...defaultPart('protein', [40, 30]), id: 'p', name: 'p' } as DrawnPart & { type: 'protein' };
  const made = withProteinKind(first, kind);
  return { ...made, params: { ...made.params, ...(color ? { color } : {}) }, ...(style ? { style } : {}) } as DrawnPart;
};
/** Every paint of more than one color in what was drawn. */
const runs = (nodes: readonly SceneNode[]): Paint[] =>
  nodes.flatMap((n) => (n.kind === 'vector' ? n.drawing.items.flatMap((item) => [(item as { fill?: Paint | null }).fill, (item as { stroke?: { paint: Paint } | null }).stroke?.paint]).filter((p): p is Paint => !!p && p.type !== 'solid') : []));

describe('a fill that fades out', () => {
  it('ends in nothing where the gradient ends, in one color or in two', () => {
    const one = fillOf({ fill: '#3d7dbf', fillEndOpacity: 0, fillRun: 'right' });
    expect(one).toMatchObject({ type: 'linear', x1: 20, y1: 15, x2: 40, y2: 15 });
    expect(one.stops).toEqual([{ offset: 0, color: '#3d7dbf' }, { offset: 1, color: '#3d7dbf', opacity: 0 }]);
    const two = fillOf({ fill: '#3d7dbf', fillTo: '#d1495b', fillEndOpacity: 0.25 });
    expect(two.stops).toEqual([{ offset: 0, color: '#3d7dbf' }, { offset: 1, color: '#d1495b', opacity: 0.25 }]);
    // by way of a third color, and with its middle moved: the fade stays even along the run
    const three = fillOf({ fill: '#3d7dbf', fillTo: '#d1495b', fillVia: '#ffffff', fillMiddle: 0.25, fillEndOpacity: 0 });
    expect(three.stops.map((s) => [s.offset, s.color, s.opacity])).toEqual([[0, '#3d7dbf', undefined], [0.25, '#ffffff', 0.75], [1, '#d1495b', 0]]);
    expect(fillOf({ fill: '#3d7dbf', fillVia: '#ffffff', fillTo: '#d1495b', fillEndOpacity: 0 }).stops[1]).toEqual({ offset: 0.5, color: '#ffffff', opacity: 0.5 });
  });

  it('leaves a fill that does not fade exactly as it was, and a fill of one color one color', () => {
    expect(fillOf({ fill: '#aaccee', fillTo: '#224466' }).stops).toEqual([{ offset: 0, color: '#aaccee' }, { offset: 1, color: '#224466' }]);
    expect(fillOf({ fill: '#aaccee', fillTo: '#224466', fillEndOpacity: 1 }).stops).toEqual([{ offset: 0, color: '#aaccee' }, { offset: 1, color: '#224466' }]);
    expect(art(rect({ fill: '#aaccee', fillEndOpacity: 1 })).map((n) => n.kind)).toEqual(['path']);
    expect(art(rect({ fill: '#aaccee', fillFrom: [0, 0.5] })).map((n) => n.kind)).toEqual(['path']);
    // nothing to fade: no fill at all, or the Line look
    expect(art(rect({ fill: 'none', fillEndOpacity: 0 })).map((n) => n.kind)).toEqual(['path']);
    expect(art(rect({ fill: '#aaccee', fillEndOpacity: 0 }), { ...CTX, look: 'line' }).map((n) => n.kind)).toEqual(['path']);
  });

  it('can be round about a point at the edge of the part, as far as the farthest point of it', () => {
    // from the middle of the left edge of a box of 20 by 10 at (30, 20): the far corners are the farthest
    const left = fillOf({ fill: '#e07b39', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 });
    expect(left.type).toBe('radial');
    expect(round(left).at).toEqual([20, 20]);
    expect(round(left).reach[0]).toBeCloseTo(Math.hypot(20, 5), 2);
    expect(round(left).reach[1]).toBe(round(left).reach[0]);
    const bottom = fillOf({ fill: '#e07b39', fillTo: '#ffffff', fillKind: 'radial', fillFrom: [0.5, 1] });
    expect(round(bottom).at).toEqual([30, 25]);
    expect(round(bottom).reach[0]).toBeCloseTo(Math.hypot(10, 10), 2);
    // it turns with the part: the point stays on the same edge of it
    const turned = { ...rect({ fill: '#e07b39', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 }), place: { xMm: 30, yMm: 20, turnDeg: 90 } } as DrawnPart;
    const paint = ((art(turned)[0] as Vector).drawing.items[0] as { fill: Paint }).fill;
    expect(round(paint).at[0]).toBeCloseTo(30, 3);
    expect(round(paint).at[1]).toBeCloseTo(10, 3);
    // without a point: about the middle and as wide and high as the part, as before
    const middle = fillOf({ fill: '#e07b39', fillTo: '#ffffff', fillKind: 'radial' });
    expect(middle.type).toBe('radial');
    expect(round(middle)).toEqual({ at: [30, 20], reach: [10, 5] });
  });

  it('is stored and read back, and refused when it is no share of one', () => {
    const drawing = (style: unknown) => ({ id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 40, parts: [{ ...rect({}), style }], nextPart: 2 });
    const style = { fill: '#e07b39', fillKind: 'radial', fillFrom: [0, 0.5], fillEndOpacity: 0 };
    expect(IllustrationSchema.parse(drawing(style)).parts[0]!.style).toEqual(style);
    expect(IllustrationSchema.safeParse(drawing({ fill: '#e07b39', fillEndOpacity: 1.5 })).success).toBe(false);
    expect(IllustrationSchema.safeParse(drawing({ fill: '#e07b39', fillFrom: [0, 2] })).success).toBe(false);
  });
});

describe('a gradient on a part with a color of its own', () => {
  it('is offered for a protein shape, an organelle, a strand, a modification, ions, a marker and a membrane', () => {
    const kinds = ['protein', 'organelle', 'strand', 'ptm', 'ion', 'marker', 'membrane', 'shape', 'label', 'arrow', 'topology', 'domains', 'timeline', 'artwork', 'molecule'] as const;
    expect(kinds.filter((type) => hasOwnColor({ type }))).toEqual(['protein', 'organelle', 'strand', 'ptm', 'ion', 'marker', 'membrane']);
  });

  it('runs from the color of the part into the second one across the whole part, every tone of it', () => {
    const plain = art(protein('ion-channel'));
    expect(runs(plain)).toEqual([]);
    const graded = art(protein('ion-channel', { fillTo: '#3f3f8f', fillRun: 'down' }));
    const paints = runs(graded);
    expect(paints.length).toBeGreaterThanOrEqual(4);
    // one run for the whole part: every paint has the same two ends, from the top of the box of the part to its bottom
    for (const p of paints) {
      expect(p.type).toBe('linear');
      expect([p.x1, p.x2]).toEqual([35, 35]);
      expect(p.y1).toBeCloseTo(30 - 5.8, 3);
      expect(p.y2).toBeCloseTo(30 + 5.8, 3);
      expect(p.stops).toHaveLength(2);
    }
    // the fills begin in the tones the part has without a gradient, and end in those of the second color
    const fills = new Set(plain.filter((n) => n.kind === 'path').map((n) => (n as { fill?: string }).fill));
    const starts = new Set(paints.map((p) => p.stops[0]!.color));
    for (const c of ['#8e9fd6']) {
      expect(fills.has(c)).toBe(true);
      expect(starts.has(c)).toBe(true);
    }
    expect(new Set(paints.map((p) => p.stops[1]!.color)).has('#3f3f8f')).toBe(true);
    // the pore is not part of the run: empty, or of its own color
    expect(paints.some((p) => p.stops.some((s) => s.color === '#ffffff'))).toBe(false);
  });

  it('fades out, is round, and goes by way of a third color like the fill of a shape', () => {
    const faded = runs(art(protein('kinase', { fillEndOpacity: 0, fillRun: 'right' })));
    expect(faded.length).toBeGreaterThan(0);
    for (const p of faded) expect(p.stops[p.stops.length - 1]!.opacity).toBe(0);
    const circles = runs(art(protein('kinase', { fillTo: '#f2e394', fillKind: 'radial' })));
    expect(circles.length).toBeGreaterThan(0);
    for (const p of circles) {
      expect(p.type).toBe('radial');
      expect(round(p)).toEqual({ at: [40, 30], reach: [3.6, 4.3] });
    }
    const three = runs(art(protein('kinase', { fillTo: '#f2e394', fillVia: '#ffffff' })));
    expect(three.every((p) => p.stops.length === 3)).toBe(true);
  });

  it('is left out where it has no meaning: one color, the same color twice, the Line look', () => {
    const plain = art(protein('kinase'));
    expect(art(protein('kinase', { fillRun: 'right' }))).toEqual(plain);
    expect(art(protein('kinase', { fillTo: '#d98f8f' }))).toEqual(plain);
    const line = art(protein('kinase'), { ...CTX, look: 'line' });
    expect(art(protein('kinase', { fillTo: '#224466' }), { ...CTX, look: 'line' })).toEqual(line);
  });

  it('gives each small piece the one color of its place: the ions of a cloud', () => {
    const cloud = { ...defaultPart('ions', [40, 30]), id: 'c', name: 'Ions' } as DrawnPart & { type: 'ion' };
    const both = { ...cloud, params: { ...cloud.params, count: 60, spreadMm: [40, 8], color: '#1d4ed8' }, style: { fillTo: '#dc2626', fillRun: 'right' } } as DrawnPart;
    const nodes = art(both).filter((n) => n.kind === 'circle') as Extract<SceneNode, { kind: 'circle' }>[];
    expect(nodes.length).toBe(60);
    const red = (n: { fill?: string }): number => parseInt((n.fill ?? '#000000').slice(1, 3), 16);
    const byX = [...nodes].sort((a, b) => a.cx - b.cx);
    // blue at the left end, red at the right, and in between in the order of their places
    expect(red(byX[0]!)).toBeLessThan(70);
    expect(red(byX[byX.length - 1]!)).toBeGreaterThan(180);
    for (let i = 1; i < byX.length; i++) expect(red(byX[i]!)).toBeGreaterThanOrEqual(red(byX[i - 1]!));
    expect(runs(art(both))).toEqual([]);
  });
});
