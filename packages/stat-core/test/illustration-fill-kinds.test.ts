/** The fill of a shape beyond straight down: at any angle, round, by way of a third color. */
import { describe, expect, it } from 'vitest';
import { defaultPart, drawPart, IllustrationSchema, type DrawnPart, type DrawPartContext, type PartStyle, type SceneNode } from '../src/index.js';

const CTX: DrawPartContext = { look: 'flat', ink: '#111111', paper: '#ffffff' };
/** A rectangle of 20 x 10 mm about (30, 20). */
const rect = (style: PartStyle, turnDeg?: number): DrawnPart => {
  const part = defaultPart('rect', [30, 20]);
  return { ...part, id: 'p', name: 'p', place: turnDeg ? { ...part.place, turnDeg } : part.place, params: { shape: 'rect', widthMm: 20, heightMm: 10 }, style } as DrawnPart;
};
type Vector = Extract<SceneNode, { kind: 'vector' }>;
interface Fill {
  type: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  cx: number;
  cy: number;
  r: number;
  transform: number[];
  stops: { offset: number; color: string }[];
}
const fillOf = (style: PartStyle, turnDeg?: number, ctx: DrawPartContext = CTX): Fill => {
  const part = rect(style, turnDeg);
  const first = drawPart(part, part.place, ctx).art[0] as Vector;
  expect(first.kind).toBe('vector');
  return (first.drawing.items[0] as unknown as { fill: Fill }).fill;
};
const two = { fill: '#aaccee', fillTo: '#224466' };

describe('a straight fill at an angle', () => {
  it('runs across the whole shape along the angle: 0 to the right, 90 down, 180 to the left', () => {
    const ends = (fillAngleDeg: number): number[] => {
      const g = fillOf({ ...two, fillAngleDeg });
      expect(g.type).toBe('linear');
      return [g.x1, g.y1, g.x2, g.y2];
    };
    expect(ends(0)).toEqual([20, 20, 40, 20]);
    expect(ends(90)).toEqual([30, 15, 30, 25]);
    expect(ends(180)).toEqual([40, 20, 20, 20]);
    expect(ends(270)).toEqual([30, 25, 30, 15]);
  });

  it('runs slanted from the corner that lies farthest back to the one farthest ahead', () => {
    const g = fillOf({ ...two, fillAngleDeg: 45 });
    // along 45 degrees the box of 20 x 10 reaches (10 + 5) / sqrt 2 both ways from its middle
    const reach = 15 / Math.SQRT2 / Math.SQRT2;
    expect(g.x1).toBeCloseTo(30 - reach, 3);
    expect(g.y1).toBeCloseTo(20 - reach, 3);
    expect(g.x2).toBeCloseTo(30 + reach, 3);
    expect(g.y2).toBeCloseTo(20 + reach, 3);
    expect(g.stops).toEqual([{ offset: 0, color: '#aaccee' }, { offset: 1, color: '#224466' }]);
  });

  it('turns with the shape: a fill to the right of a shape turned a quarter runs down the page', () => {
    const g = fillOf({ ...two, fillAngleDeg: 0 }, 90);
    expect([g.x1, g.y1, g.x2, g.y2]).toEqual([30, 10, 30, 30]);
  });

  it('keeps the four ways of a drawing made before there was an angle, straight on the page', () => {
    const g = fillOf({ ...two, fillRun: 'right' }, 90);
    // the box of the turned shape on the page is 10 wide and 20 high
    expect([g.x1, g.y1, g.x2, g.y2]).toEqual([25, 10, 35, 10]);
  });
});

describe('a round fill', () => {
  it('is a circle of radius 1 made as wide and as high as the shape, about its middle', () => {
    const g = fillOf({ ...two, fillKind: 'radial' });
    expect(g).toMatchObject({ type: 'radial', cx: 0, cy: 0, r: 1, transform: [10, 0, 0, 5, 30, 20] });
    expect(g.stops).toEqual([{ offset: 0, color: '#aaccee' }, { offset: 1, color: '#224466' }]);
  });

  it('turns with the shape', () => {
    const g = fillOf({ ...two, fillKind: 'radial' }, 90);
    expect(g.transform[0]).toBeCloseTo(0, 5);
    expect(g.transform[1]).toBeCloseTo(10, 5);
    expect(g.transform[2]).toBeCloseTo(-5, 5);
    expect(g.transform[3]).toBeCloseTo(0, 5);
    expect(g.transform.slice(4)).toEqual([30, 20]);
  });
});

describe('a third color and the place of the middle', () => {
  it('puts the third color halfway, or where the middle is set', () => {
    expect(fillOf({ ...two, fillVia: '#ffffff' }).stops).toEqual([{ offset: 0, color: '#aaccee' }, { offset: 0.5, color: '#ffffff' }, { offset: 1, color: '#224466' }]);
    expect(fillOf({ ...two, fillVia: '#ffffff', fillMiddle: 0.25 }).stops[1]).toEqual({ offset: 0.25, color: '#ffffff' });
  });

  it('moves the even mix of the two colors when only the middle is set', () => {
    const stops = fillOf({ ...two, fillMiddle: 0.8 }).stops;
    expect(stops).toHaveLength(3);
    expect(stops[1]!.offset).toBe(0.8);
    expect(stops[1]!.color.toLowerCase()).toBe('#6688aa');
  });

  it('makes a fill of the same color at both ends when a third lies between', () => {
    expect(fillOf({ fill: '#aaccee', fillTo: '#aaccee', fillVia: '#ffffff' }).stops).toHaveLength(3);
  });
});

describe('the new settings of a fill in a saved project', () => {
  it('are read back as they were written', () => {
    const style = { ...two, fillKind: 'radial' as const, fillAngleDeg: 37.5, fillVia: '#ffffff', fillMiddle: 0.3 };
    const drawing = { id: 'ill', name: 'Scheme', widthMm: 60, heightMm: 40, nextPart: 2, parts: [rect(style)] };
    const read = IllustrationSchema.parse(JSON.parse(JSON.stringify(drawing)));
    expect(read.parts[0]!.style).toEqual(style);
    expect(() => IllustrationSchema.parse({ ...drawing, parts: [rect({ ...two, fillKind: 'spiral' as never })] })).toThrow();
    expect(() => IllustrationSchema.parse({ ...drawing, parts: [rect({ ...two, fillMiddle: 1.5 })] })).toThrow();
  });
});
