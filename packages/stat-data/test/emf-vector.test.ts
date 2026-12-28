import { describe, expect, it } from 'vitest';
import type { VectorGroupItem, VectorImageItem, VectorPathItem, VectorTextItem } from '@sigcurve/stat-core';
import { importEmfAsVectorDrawing, isEmf } from '../src/import/emf-vector.js';
import { VectorImportError } from '../src/import/pdf-vector.js';
import { sniffImageType } from '../src/image/index.js';
import { decodePng } from '../src/image/png.js';
import { base64ToBytes } from '../src/image/base64.js';

// --- a small metafile writer -------------------------------------------------------------------

type Field = number | { f32: number } | { u16: number[] } | { bytes: number[] } | { text: string };

function record(type: number, ...fields: Field[]): number[] {
  const out: number[] = [];
  const push32 = (v: number) => out.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  for (const f of fields) {
    if (typeof f === 'number') push32(f);
    else if ('f32' in f) out.push(...new Uint8Array(new Float32Array([f.f32]).buffer));
    else if ('u16' in f) for (const v of f.u16) out.push(v & 255, (v >> 8) & 255);
    else if ('bytes' in f) out.push(...f.bytes);
    else for (const c of f.text) out.push(c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8);
  }
  while (out.length % 4) out.push(0);
  const head: number[] = [];
  for (const v of [type, out.length + 8]) head.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  return [...head, ...out];
}

const DESCRIPTION = 'Test Drawer\0Secret title\0\0';

interface Recording {
  description: string;
  /** Bounds in pixels and frame in 0.01 mm: right and bottom. */
  bounds: [number, number];
  frame: [number, number];
  /** The device it was recorded on: pixels, and millimetres. */
  device: [number, number];
  mm: [number, number];
}

function emfFrom(r: Recording, ...records: number[][]): Uint8Array {
  const body = [...records, record(14, 0, 16, 20)].flat();
  const header = record(
    1, 0, 0, ...r.bounds, 0, 0, ...r.frame, 0x464d4520, 0x10000, 108 + r.description.length * 2 + body.length, records.length + 2,
    { u16: [10, 0] }, r.description.length, 108, 0, ...r.device, ...r.mm, 0, 0, 0, r.mm[0] * 1000, r.mm[1] * 1000, { text: r.description },
  );
  return new Uint8Array([...header, ...body]);
}

/** A 60 × 45 mm metafile recorded on a screen with 0.1 mm pixels. */
const emf = (...records: number[][]) => emfFrom({ description: DESCRIPTION, bounds: [600, 450], frame: [6000, 4500], device: [1000, 1000], mm: [100, 100] }, ...records);

const rgb = (r: number, g: number, b: number) => r | (g << 8) | (b << 16);
const NO_BOUNDS = [0, 0, 0, 0];
/** Wide pen: flat ends, mitred corners. */
const pen = (id: number, width: number, color: number, style = 0x12200, dashes: number[] = []) =>
  record(95, id, 0, 0, 0, 0, style, width, 0, color, 0, dashes.length, ...dashes);
const brush = (id: number, color: number, style = 0) => record(39, id, style, color, 0);
const font = (id: number, height: number, face: string, o: { angle?: number; weight?: number; charset?: number } = {}) =>
  record(82, id, height, 0, (o.angle ?? 0) * 10, (o.angle ?? 0) * 10, o.weight ?? 400, { bytes: [0, 0, 0, o.charset ?? 0, 0, 0, 0, 0] }, { text: face.padEnd(32, '\0') });
const select = (id: number) => record(37, id);
const textOut = (x: number, y: number, text: string, options = 0) =>
  record(84, ...NO_BOUNDS, 1, { f32: 1 }, { f32: 1 }, x, y, text.length, 76, options, ...NO_BOUNDS, 0, { text });
const NULL_BRUSH = 0x80000005;
const NULL_PEN = 0x80000008;

const read = (...records: number[][]) => importEmfAsVectorDrawing(emf(...records)).drawing;
const path = (item: unknown) => item as VectorPathItem;
const points = (item: unknown) => path(item).commands.map((c) => ('x' in c ? `${c.op}${c.x},${c.y}` : c.op)).join(' ');

// -----------------------------------------------------------------------------------------------

describe('metafile basics', () => {
  it('is recognised by its content, whatever it is called', () => {
    const file = emf(record(43, 100, 100, 200, 200));
    expect(isEmf(file)).toBe(true);
    expect(sniffImageType(file)).toBe('emf');
    expect(isEmf(new Uint8Array(200))).toBe(false);
  });

  it('keeps the stated size, and the program but not the document title', () => {
    const d = read(record(43, 100, 100, 200, 200));
    expect([d.intrinsicWidthMm, d.intrinsicHeightMm]).toEqual([60, 45]);
    expect(d.viewBox).toEqual({ x: 0, y: 0, width: 60, height: 45 });
    expect(d.sourceApp).toBe('Test Drawer');
    expect(JSON.stringify(d)).not.toContain('Secret');
  });

  it('reads a copy from Canvas at its real size, not at the monitor’s pixel size', () => {
    // Canvas lays the copy out in pixels of 1/96 inch (here 148 × 176 of them, drawn in units of
    // 1/150 inch), and states its size for the monitor's own pixels: 0.175 mm on this one.
    const screen = { bounds: [147, 175] as [number, number], frame: [2572, 3062] as [number, number], device: [1920, 1200] as [number, number], mm: [336, 210] as [number, number] };
    const records = [record(17, 8), record(9, 231, 275), record(11, 148, 176), font(1, -17, 'Arial'), select(1), textOut(30, 60, 'Label'), pen(2, 2, rgb(0, 0, 0)), select(2), record(27, 0, 90), record(54, 150, 90)];
    const canvas = importEmfAsVectorDrawing(emfFrom({ ...screen, description: 'Canvas 9.0\0Enhanced Metafile\0\0' }, ...records)).drawing;
    const inch = 25.4;
    expect(canvas.intrinsicWidthMm).toBeCloseTo((147 / 96) * inch, 1);
    expect(canvas.intrinsicHeightMm).toBeCloseTo((175 / 96) * inch, 1);
    expect(canvas.viewBox.width).toBeCloseTo(canvas.intrinsicWidthMm!, 3);
    // 17 units of 1/150 inch: 8 pt text, as it was drawn.
    const label = canvas.items.find((i): i is VectorTextItem => i.type === 'text')!;
    expect((label.fontSize / inch) * 72).toBeCloseTo(8.16, 1);
    expect(label.x).toBeCloseTo((30 / 150) * inch, 1);
    // An inch-long line is an inch long.
    const line = path(canvas.items.find((i) => i.type === 'path'));
    const xs = line.commands.flatMap((c) => ('x' in c ? [c.x] : []));
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(inch, 1);

    // Another program's figures are taken as they are.
    const other = importEmfAsVectorDrawing(emfFrom({ ...screen, description: 'Another Drawer\0\0' }, ...records)).drawing;
    expect(other.intrinsicWidthMm).toBeCloseTo(25.72, 2);
    // And so is a Canvas copy recorded on a screen whose pixels are 1/96 inch.
    const plain = importEmfAsVectorDrawing(emfFrom({ ...screen, frame: [3889, 4630], device: [1920, 1200], mm: [508, 318], description: 'Canvas 9.0\0\0' }, ...records)).drawing;
    expect(plain.intrinsicWidthMm).toBeCloseTo(38.89, 2);
  });

  it('draws a rectangle with its pen and brush, in millimetres', () => {
    const [item] = read(pen(1, 5, rgb(11, 114, 133)), brush(2, rgb(255, 224, 178)), select(1), select(2), record(43, 100, 50, 500, 350)).items;
    expect(points(item)).toBe('M10,5 L50,5 L50,35 L10,35 Z');
    expect(path(item).fill).toEqual({ type: 'solid', color: '#ffe0b2' });
    expect(path(item).stroke).toMatchObject({ paint: { color: '#0b7285' }, width: 0.5, lineCap: 'butt', lineJoin: 'miter' });
  });

  it('joins a chain of single segments into one line, so dashes and corners run on', () => {
    const d = read(pen(1, 5, 0), select(1), record(27, 0, 0), record(54, 100, 0), record(54, 100, 100), record(27, 300, 0), record(54, 400, 0));
    expect(d.items.map(points)).toEqual(['M0,0 L10,0 L10,10', 'M30,0 L40,0']);
  });

  it('draws one-pixel lines as hairlines, not as wide as an old screen pixel', () => {
    const big = read(record(38, 1, 0, 0, 0, 0), select(1), record(27, 0, 0), record(54, 100, 0));
    expect(path(big.items[0]).stroke!.width).toBeCloseTo(0.1, 5);
  });
});

describe('the frame', () => {
  const ROUND = 0x10000; // a wide pen with round ends and corners
  const box = (...records: number[][]) => {
    const { viewBox: v, intrinsicWidthMm, intrinsicHeightMm } = read(...records);
    expect([intrinsicWidthMm, intrinsicHeightMm]).toEqual([v.width, v.height]);
    return [v.x, v.y, v.width, v.height];
  };

  it('is widened by the pen of a shape drawn along its edge, which programs leave out', () => {
    // A 60 × 45 mm rectangle, which is the whole frame, drawn with a 1 mm pen.
    expect(box(pen(1, 10, 0), select(1), select(NULL_BRUSH), record(43, 0, 0, 600, 450))).toEqual([-0.5, -0.5, 61, 46]);
    // A shape rounded to the next screen pixel still counts as lying in the frame.
    expect(box(pen(1, 10, 0), select(1), select(NULL_BRUSH), record(43, 0, 0, 601, 450))).toEqual([-0.5, -0.5, 61.1, 46]);
  });

  it('stays as stated when nothing touches its edge', () => {
    expect(box(pen(1, 10, 0), select(1), record(43, 100, 100, 500, 350))).toEqual([0, 0, 60, 45]);
    // Half the pen fits between the shape and the edge.
    expect(box(pen(1, 10, 0), select(1), record(43, 5, 5, 595, 445))).toEqual([0, 0, 60, 45]);
  });

  it('gives a line that ends on the edge only what its end needs', () => {
    const line = [record(27, 0, 200), record(54, 600, 200)];
    // A flat end stops at the edge; a round one reaches half the pen beyond it.
    expect(box(pen(1, 10, 0), select(1), ...line)).toEqual([0, 0, 60, 45]);
    expect(box(pen(1, 10, 0, ROUND), select(1), ...line)).toEqual([-0.5, 0, 61, 45]);
    // Along the top edge it needs half its width above.
    expect(box(pen(1, 10, 0), select(1), record(27, 100, 0), record(54, 500, 0))).toEqual([0, -0.5, 60, 45.5]);
  });

  it('follows a pointed corner to its point, and a curve along the edge', () => {
    // A right angle at the top left corner of the frame: its point lies half a pen out both ways.
    const corner = box(pen(1, 10, 0), select(1), record(27, 300, 0), record(54, 0, 0), record(54, 0, 300));
    expect(corner).toEqual([-0.5, -0.5, 60.5, 45.5]);
    // An ellipse that fills the frame.
    const [x, y, w, h] = box(pen(1, 10, 0), select(1), select(NULL_BRUSH), record(42, 0, 0, 600, 450));
    expect(x).toBeCloseTo(-0.5, 2);
    expect(y).toBeCloseTo(-0.5, 2);
    expect(w).toBeCloseTo(61, 2);
    expect(h).toBeCloseTo(46, 2);
  });

  it('still cuts what the program left outside it', () => {
    // A shape that runs well beyond the frame was not framed: it stays cut, pen and all.
    expect(box(pen(1, 10, 0), select(1), record(43, -200, -200, 300, 300))).toEqual([0, 0, 60, 45]);
    // A shape shown through a clip needs no more room than the clip lets through.
    expect(box(pen(1, 10, 0), select(1), record(30, 0, 0, 200, 200), record(43, 0, 0, 200, 200))).toEqual([0, 0, 60, 45]);
  });

  it('is widened for a copy from Canvas, whose shapes sit on the frame', () => {
    const screen = { bounds: [147, 175] as [number, number], frame: [2572, 3062] as [number, number], device: [1920, 1200] as [number, number], mm: [336, 210] as [number, number] };
    // The frame is 147 × 175 pixels of 1/96 inch; a shape with a 2-unit pen (of 1/150 inch) fills it.
    const d = importEmfAsVectorDrawing(
      emfFrom({ ...screen, description: 'Canvas 9.0\0Enhanced Metafile\0\0' }, record(17, 8), record(9, 231, 275), record(11, 148, 176), pen(1, 2, 0), select(1), select(NULL_BRUSH), record(43, 0, 0, 229, 273)),
    ).drawing;
    const half = 25.4 / 150;
    expect(d.viewBox.x).toBeCloseTo(-half, 2);
    expect(d.viewBox.y).toBeCloseTo(-half, 2);
    const px = (units: number) => units * (148 / 231) * (25.4 / 96);
    expect(d.viewBox.width).toBeCloseTo(px(229) + 2 * half, 1);
    expect(d.intrinsicHeightMm).toBeCloseTo(px(273) + 2 * half, 1);
    // Without the pen it is the stated frame.
    expect(d.viewBox.width - 2 * half).toBeCloseTo((147 / 96) * 25.4, 0);
  });
});

describe('a shaded fill cut out by screen pixels', () => {
  /** Region clip: the rectangles, in pixels, and how it combines (1 = with the clip so far). */
  const region = (rects: number[][], mode = 1) => {
    const xs = rects.flatMap((r) => [r[0], r[2]]);
    const ys = rects.flatMap((r) => [r[1], r[3]]);
    return record(75, 32 + rects.length * 16, mode, 32, 1, rects.length, rects.length * 16, Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), ...rects.flat());
  };
  /** A triangle traced as a path and thrown away, as a program does to find the pixels it covers. */
  const traced = [record(59), record(27, 100, 100), record(54, 300, 100), record(54, 200, 300), record(61), record(60), record(68)];
  const steps = [
    [100, 100, 300, 150],
    [125, 150, 275, 200],
    [150, 200, 250, 250],
    [175, 250, 225, 300],
  ];
  const fill = [brush(1, rgb(250, 220, 0)), select(1), select(NULL_PEN), record(43, 0, 0, 400, 400)];
  const clipOf = (...records: number[][]) => {
    const group = read(...records).items[0] as VectorGroupItem;
    expect(group.type).toBe('group');
    return points({ commands: group.clip!.commands });
  };

  it('is cut out by the shape traced just before, not by the staircase', () => {
    expect(clipOf(...traced, region(steps), ...fill)).toBe('M10,10 L30,10 L20,30 Z');
    // The same when the clip replaces the one before.
    expect(clipOf(...traced, region(steps, 5), ...fill)).toBe('M10,10 L30,10 L20,30 Z');
  });

  it('keeps the rectangles when they are not that shape', () => {
    const staircase = 'M10,10 L30,10 L30,15 L10,15 Z M12.5,15 L27.5,15 L27.5,20 L12.5,20 Z M15,20 L25,20 L25,25 L15,25 Z M17.5,25 L22.5,25 L22.5,30 L17.5,30 Z';
    // No shape was traced.
    expect(clipOf(region(steps), ...fill)).toBe(staircase);
    // The rectangles lie somewhere else.
    const moved = steps.map((r) => [r[0] + 200, r[1], r[2] + 200, r[3]]);
    expect(clipOf(...traced, region(moved), ...fill)).toContain('M30,10 L50,10');
    // Something was drawn in between: the traced shape belongs to that.
    const group = read(...traced, ...fill, region(steps), ...fill).items[1] as VectorGroupItem;
    expect(points({ commands: group.clip!.commands })).toBe(staircase);
    // One rectangle is a rectangle.
    expect(clipOf(...traced, region([[100, 100, 300, 300]]), ...fill)).toBe('M10,10 L30,10 L30,30 L10,30 Z');
  });

  it('draws the traced shape itself only when it is painted', () => {
    // Traced and thrown away: nothing is drawn. Traced and filled: one shape, no clip.
    expect(() => read(...traced)).toThrow(VectorImportError);
    const d = read(brush(1, rgb(1, 2, 3)), select(1), select(NULL_PEN), ...traced.slice(0, 6), record(62, ...NO_BOUNDS));
    expect(d.items.map((i) => i.type)).toEqual(['path']);
  });
});

describe('mapping and transforms', () => {
  it('follows window and viewport, with y pointing up', () => {
    const [item] = read(
      record(17, 8), record(9, 6000, -4500), record(10, 0, 4500), record(11, 600, 450),
      select(NULL_PEN), record(43, 1000, 500, 5000, 3500),
    ).items;
    expect(points(item)).toBe('M10,40 L50,40 L50,10 L10,10 Z');
  });

  it('applies, combines and restores world transforms', () => {
    const f = (...v: number[]) => v.map((x) => ({ f32: x }));
    const d = read(
      select(NULL_PEN), record(33), record(35, ...f(1, 0, 0, 1, 100, 0)), record(36, ...f(2, 0, 0, 2, 0, 0), 2),
      record(43, 0, 0, 50, 50), record(34, -1), record(43, 0, 0, 50, 50),
    );
    expect(d.items.map(points)).toEqual(['M10,0 L20,0 L20,10 L10,10 Z', 'M0,0 L5,0 L5,5 L0,5 Z']);
  });

  it('turns an arc in the stored direction', () => {
    const quarter = (dir: number) => read(record(57, dir), record(45, 100, 100, 300, 300, 300, 200, 200, 100)).items[0];
    expect(path(quarter(1)).commands).toHaveLength(2); // a quarter turn
    expect(path(quarter(2)).commands).toHaveLength(4); // the other three
  });
});

describe('lines and fills', () => {
  it('scales ready-made and custom dashes, leaving room for round ends', () => {
    const dash = (style: number, own: number[] = []) => path(read(pen(1, 5, 0, style, own), select(1), record(27, 0, 0), record(54, 500, 0)).items[0]).stroke!.dash;
    expect(dash(0x12201)).toEqual([1.5, 0.5]);
    expect(dash(0x10001)).toEqual([1, 1]);
    expect(dash(0x12207, [20, 8])).toEqual([2, 0.8]);
    expect(dash(0x12200)).toBeUndefined();
  });

  it('fills overlapping shapes by the chosen rule and paints a path once', () => {
    const d = read(record(19, 2), brush(1, rgb(1, 2, 3)), select(1), select(NULL_PEN), record(59), record(43, 0, 0, 100, 100), record(43, 20, 20, 60, 60), record(60), record(62, ...NO_BOUNDS));
    expect(d.items).toHaveLength(1);
    expect(path(d.items[0]).fillRule).toBe('nonzero');
    expect(path(d.items[0]).commands).toHaveLength(10);
  });

  it('draws a two-colour gradient as a gradient', () => {
    const d = read(record(118, ...NO_BOUNDS, 2, 1, 0, 0, 0, { u16: [0xff00, 0, 0, 0] }, 100, 50, { u16: [0, 0, 0xff00, 0] }, 0, 1));
    expect(path(d.items[0]).fill).toMatchObject({ type: 'linear', x1: 0, x2: 10, y1: 0, y2: 0, stops: [{ color: '#ff0000' }, { color: '#0000ff' }] });
  });

  it('clips, and leaves out a clip that covers the whole drawing', () => {
    const d = read(select(NULL_PEN), record(30, -10, -10, 700, 500), record(43, 0, 0, 50, 50), record(30, 0, 0, 20, 20), record(43, 0, 0, 50, 50), record(43, 5, 5, 50, 50));
    expect(d.items.map((i) => i.type)).toEqual(['path', 'group']);
    const group = d.items[1] as VectorGroupItem;
    expect(group.items).toHaveLength(2);
    expect(group.clip!.commands).toHaveLength(5);
  });
});

describe('text', () => {
  const one = (...records: number[][]) => read(...records).items[0] as VectorTextItem;

  it('stays text, with font, weight, colour, size and alignment', () => {
    const t = one(font(1, -28, 'Arial', { weight: 700 }), select(1), record(24, rgb(194, 24, 91)), record(22, 24 | 6), textOut(300, 200, 'Time (s)'));
    expect(t).toMatchObject({ type: 'text', text: 'Time (s)', x: 30, y: 20, fontSize: 2.8, fontFamily: 'Arial', fontWeight: 'bold', anchor: 'middle', fill: { color: '#c2185b' } });
  });

  it('puts text given by its top edge on the right baseline', () => {
    expect(one(font(1, -100, 'Arial'), select(1), textOut(0, 0, 'A')).y).toBeCloseTo(9.05, 2);
  });

  it('turns a vertical axis title', () => {
    const t = one(font(1, -28, 'Arial', { angle: 90 }), select(1), record(22, 24), textOut(50, 300, 'Count'));
    expect(t.transform!.map((v) => Math.round(v * 100) / 100 + 0)).toEqual([0, -1, 1, 0, 5, 30]);
  });

  it('reads Greek letters of the Symbol font', () => {
    expect(one(font(1, -28, 'Symbol', { charset: 2 }), select(1), textOut(0, 0, 'mA')).text).toBe('μΑ');
  });

  it('reads glyph numbers of the core Windows fonts and refuses those of others', () => {
    const glyphs = (s: string) => [...s].map((c) => String.fromCharCode(c.charCodeAt(0) - 29)).join('');
    expect(one(font(1, -28, 'Arial'), select(1), textOut(0, 0, glyphs('10 mV'), 0x10)).text).toBe('10 mV');
    expect(() => read(font(1, -28, 'Calibri'), select(1), textOut(0, 0, glyphs('10 mV'), 0x10))).toThrow(/without its letters/);
  });
});

describe('pictures', () => {
  /** A 2 × 2 bottom-up bitmap: red, green over blue, white. */
  const bits = [255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0];
  const info = [40, 2, 2, { u16: [1, 24] }, 0, 16, 0, 0, 0, 0] as Field[];
  const stretch = (o: { src?: number[]; rop?: number; bits?: number[] } = {}) =>
    record(81, ...NO_BOUNDS, 100, 100, ...(o.src ?? [0, 0, 2, 2]), 80, 40, 120, 16, 0, o.rop ?? 0x00cc0020, 200, 100, ...info, { bytes: o.bits ?? bits });
  const pixels = (i: unknown) => {
    const { rgba } = decodePng(base64ToBytes((i as VectorImageItem).href.split(',')[1]));
    return Array.from({ length: rgba.length / 4 }, (_, k) => [...rgba.slice(k * 4, k * 4 + 4)].map((v) => v.toString(16).padStart(2, '0')).join(''));
  };

  it('places a bitmap at its size, top row first', () => {
    const [item] = read(stretch()).items;
    expect(item).toMatchObject({ type: 'image', x: 10, y: 10, width: 20, height: 10, pixelWidth: 2, pixelHeight: 2 });
    expect(pixels(item)).toEqual(['ff0000ff', '00ff00ff', '0000ffff', 'ffffffff']);
  });

  it('takes part of a bitmap, measured from its bottom row', () => {
    expect(pixels(read(stretch({ src: [0, 0, 1, 1] })).items[0])).toEqual(['0000ffff']);
  });

  it('cuts a picture out with its mask', () => {
    const mask = [0, 0, 0, 255, 255, 255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0];
    const d = read(stretch({ rop: 0x008800c6, bits: mask }), stretch({ rop: 0x00ee0086 }));
    expect(d.items).toHaveLength(1);
    expect(pixels(d.items[0]).map((p) => p.slice(6))).toEqual(['00', 'ff', 'ff', '00']);
  });
});

describe('files it cannot read', () => {
  const plus = (dual: boolean) => record(70, 16, 0x2b464d45, { u16: [0x4001, dual ? 1 : 0] }, 12, 0);

  it('refuses a file with EMF+ commands only, and reads a dual one', () => {
    expect(() => read(plus(false), record(43, 0, 0, 10, 10))).toThrow(VectorImportError);
    expect(read(plus(true), record(43, 0, 0, 10, 10)).items).toHaveLength(1);
  });

  it('says so when it is empty, damaged or something else', () => {
    expect(() => read()).toThrow(/empty/);
    expect(() => importEmfAsVectorDrawing(new Uint8Array(200))).toThrow(/not a Windows metafile/);
    const whole = emf(record(43, 0, 0, 10, 10), record(43, 0, 0, 20, 20));
    expect(importEmfAsVectorDrawing(whole.slice(0, whole.length - 30)).drawing.warnings.join()).toContain('damaged');
    // A count far beyond the record's size must not run away.
    expect(read(record(3, ...NO_BOUNDS, 0x7fffffff, 1, 2), record(43, 0, 0, 10, 10)).items).toHaveLength(1);
  });
});
