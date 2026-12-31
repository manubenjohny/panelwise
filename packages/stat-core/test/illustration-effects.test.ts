/** The look of a drawn shape beyond one color: a fill that runs to a second color, a shadow, a glow. */
import { describe, expect, it } from 'vitest';
import { defaultPart, drawPart, IllustrationSchema, type DrawnPart, type DrawPartContext, type PartStyle, type SceneNode } from '../src/index.js';

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
const rect = (style: PartStyle): DrawnPart => ({ ...defaultPart('rect', [30, 20]), id: 'p', name: 'p', params: { shape: 'rect', widthMm: 20, heightMm: 10 }, style }) as DrawnPart;
const drawn = (style: PartStyle, ctx: DrawPartContext = CTX): SceneNode[] => {
  const part = rect(style);
  return drawPart(part, part.place, ctx).art;
};
type Path = Extract<SceneNode, { kind: 'path' }>;
type Vector = Extract<SceneNode, { kind: 'vector' }>;

describe('a fill that runs to a second color', () => {
  it('is one small drawing under the line of the shape, from the first color to the second, down the shape', () => {
    const nodes = drawn({ fill: '#aaccee', fillTo: '#224466' });
    expect(nodes.map((n) => n.kind)).toEqual(['vector', 'path']);
    const fill = (nodes[0] as Vector).drawing.items[0]!;
    expect(fill).toMatchObject({ type: 'path', stroke: null, fill: { type: 'linear', x1: 20, y1: 15, x2: 20, y2: 25, stops: [{ offset: 0, color: '#aaccee' }, { offset: 1, color: '#224466' }] } });
    // the line of the shape is on top, with no fill of its own
    expect(nodes[1]).toMatchObject({ kind: 'path', fill: 'none', stroke: '#111111' });
  });

  it('runs up, right or left when told to, always straight on the page', () => {
    const ends = (fillRun: PartStyle['fillRun']): number[] => {
      const g = ((drawn({ fill: '#aaccee', fillTo: '#224466', fillRun })[0] as Vector).drawing.items[0] as { fill: { x1: number; y1: number; x2: number; y2: number } }).fill;
      return [g.x1, g.y1, g.x2, g.y2];
    };
    expect(ends('up')).toEqual([20, 25, 20, 15]);
    expect(ends('right')).toEqual([20, 15, 40, 15]);
    expect(ends('left')).toEqual([40, 15, 20, 15]);
  });

  it('is left out where it has no meaning: the same color twice, a shape with no fill, the Line look', () => {
    expect(drawn({ fill: '#aaccee', fillTo: '#AACCEE' }).map((n) => n.kind)).toEqual(['path']);
    expect(drawn({ fill: 'none', fillTo: '#224466' }).map((n) => n.kind)).toEqual(['path']);
    const line = drawn({ fill: '#aaccee', fillTo: '#224466' }, { ...CTX, look: 'line' });
    expect(line.map((n) => n.kind)).toEqual(['path']);
    expect(line[0]).toMatchObject({ fill: '#ffffff' });
  });

  it('leaves a shape of one color exactly as it was', () => {
    expect(drawn({ fill: '#aaccee' })).toEqual(drawn({ fill: '#aaccee', fillRun: 'right' }));
    expect(drawn({ fill: '#aaccee' })).toHaveLength(1);
  });
});

describe('a shadow and a glow', () => {
  it('draws a soft shadow as faint copies of the shape behind it, moved aside, wider and wider', () => {
    const nodes = drawn({ fill: '#aaccee', shadow: { dxMm: 1, dyMm: 2, blurMm: 1.2, color: '#000000', strength: 0.4 } }) as Path[];
    expect(nodes).toHaveLength(7);
    const layers = nodes.slice(0, 6);
    const plain = drawn({ fill: '#aaccee' })[0] as Path;
    expect(nodes[6]).toEqual(plain);
    const first = plain.commands[0] as { x: number; y: number };
    for (const l of layers) {
      expect(l).toMatchObject({ kind: 'path', fill: '#000000', stroke: '#000000' });
      const at = l.commands[0] as { x: number; y: number };
      expect([at.x - first.x, at.y - first.y].map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 2]);
    }
    // the widest first; each reaches a fifth of a millimeter less on both sides than the one before
    const widths = layers.map((l) => l.strokeWidth!);
    expect(widths[0]! - plain.strokeWidth!).toBeCloseTo(2.4, 3);
    for (let i = 1; i < widths.length; i++) expect(widths[i - 1]! - widths[i]!).toBeCloseTo(0.4, 3);
    // together they are as dark as asked for
    const each = layers[0]!.opacity!;
    expect(layers.every((l) => l.opacity === each)).toBe(true);
    expect(1 - Math.pow(1 - each, 6)).toBeCloseTo(0.4, 2);
  });

  it('draws a sharp shadow as one copy, and a shape that is less than solid has a fainter one', () => {
    const sharp = drawn({ fill: '#aaccee', shadow: { dxMm: 0.5, dyMm: 0.5, blurMm: 0, color: '#333333', strength: 0.5 } }) as Path[];
    expect(sharp).toHaveLength(2);
    expect(sharp[0]).toMatchObject({ fill: '#333333', opacity: 0.5 });
    const faint = drawn({ fill: '#aaccee', opacity: 0.5, shadow: { dxMm: 0.5, dyMm: 0.5, blurMm: 0, color: '#333333', strength: 0.5 } }) as Path[];
    expect(faint[0]!.opacity).toBeCloseTo(0.25, 4);
  });

  it('draws a glow around the outline only, in its color, and behind the shape', () => {
    const nodes = drawn({ fill: '#aaccee', glow: { sizeMm: 1.5, color: '#ffcc33', strength: 0.6 } }) as Path[];
    expect(nodes).toHaveLength(7);
    for (const l of nodes.slice(0, 6)) expect(l).toMatchObject({ fill: 'none', stroke: '#ffcc33' });
    const plain = drawn({ fill: '#aaccee' })[0] as Path;
    expect(nodes[0]!.strokeWidth! - plain.strokeWidth!).toBeCloseTo(3, 3);
    expect((nodes[0]!.commands[0] as { x: number }).x).toBe((plain.commands[0] as { x: number }).x);
    // a shadow lies behind a glow, and a fill of two colors goes with both
    const all = drawn({ fill: '#aaccee', fillTo: '#224466', shadow: { dxMm: 1, dyMm: 1, blurMm: 1, color: '#000000', strength: 0.3 }, glow: { sizeMm: 1, color: '#ffcc33', strength: 0.6 } });
    expect(all.map((n) => n.kind)).toEqual([...Array(12).fill('path'), 'vector', 'path']);
    expect((all[0] as Path).stroke).toBe('#000000');
    expect((all[6] as Path).stroke).toBe('#ffcc33');
  });

  it('is kept in a saved file, and what is out of range is refused', () => {
    const part = rect({ fill: '#aaccee', fillTo: '#224466', fillRun: 'left', shadow: { dxMm: 1, dyMm: 1, blurMm: 1, color: '#000000', strength: 0.3 }, glow: { sizeMm: 1, color: '#ffcc33', strength: 0.6 } });
    const drawing = { id: 'drawing-1', name: 'Made-up drawing', widthMm: 80, heightMm: 60, nextPart: 2, parts: [{ ...part, id: 'part-1' }] };
    const kept = IllustrationSchema.safeParse(drawing);
    expect(kept.success ? [] : kept.error.issues).toEqual([]);
    const wrong = IllustrationSchema.safeParse({ ...drawing, parts: [{ ...part, id: 'part-1', style: { glow: { sizeMm: 1, color: '#ffcc33', strength: 3 } } }] });
    expect(wrong.success).toBe(false);
  });
});
