import { describe, expect, it } from 'vitest';
import {
  applyMatrix2D,
  drawingTextSizePt,
  multiplyMatrix2D,
  parseSvgDiagram,
  resizeDrawingKeepingSizes,
  type DrawingWindow,
  type Matrix2D,
  type VectorDrawing,
  type VectorItem,
} from '../src/index.js';

interface Drawn {
  kind: 'path' | 'text';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fill?: string;
  stroke?: string;
  line?: number;
  dash?: readonly number[];
  text?: string;
  size?: number;
}

/** Everything in a drawing with its place and size; paths are split into their shapes. */
function drawn(d: VectorDrawing): Drawn[] {
  const out: Drawn[] = [];
  const colour = (p: unknown) => (p && typeof p === 'object' && 'color' in p ? String((p as { color: string }).color).toLowerCase() : undefined);
  const walk = (items: readonly VectorItem[], m: Matrix2D) => {
    for (const it of items) {
      const t = it.transform ? multiplyMatrix2D(m, it.transform) : m;
      const k = Math.sqrt(Math.abs(t[0] * t[3] - t[1] * t[2]));
      if (it.type === 'group') walk(it.items, t);
      else if (it.type === 'text') {
        const [x, y] = applyMatrix2D(t, it.x, it.y);
        out.push({ kind: 'text', x0: x, x1: x, y0: y, y1: y, text: it.text, size: it.fontSize * k });
      } else if (it.type === 'path') {
        let pts: Array<[number, number]> = [];
        const flush = () => {
          if (pts.length > 1) {
            const xs = pts.map((p) => p[0]);
            const ys = pts.map((p) => p[1]);
            out.push({
              kind: 'path',
              x0: Math.min(...xs),
              x1: Math.max(...xs),
              y0: Math.min(...ys),
              y1: Math.max(...ys),
              fill: colour(it.fill),
              stroke: colour(it.stroke?.paint),
              line: it.stroke ? it.stroke.width * k : undefined,
              dash: it.stroke?.dash?.map((v) => v * k),
            });
          }
          pts = [];
        };
        for (const c of it.commands) {
          if (c.op === 'M') flush();
          if (c.op !== 'Z') pts.push(applyMatrix2D(t, c.x, c.y));
        }
        flush();
      }
    }
  };
  walk(d.items, [1, 0, 0, 1, 0, 0]);
  return out;
}

const parse = (body: string, w = 100, h = 70) =>
  parseSvgDiagram(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">${body}</svg>`).drawing;
const whole = (d: VectorDrawing): DrawingWindow => ({ x: d.viewBox.x, y: d.viewBox.y, w: d.viewBox.width, h: d.viewBox.height });
const at = (d: VectorDrawing, factor: number, symbols?: boolean) =>
  resizeDrawingKeepingSizes(d, { scale: 1, ...(symbols === undefined ? {} : { symbols }) }, whole(d), d.viewBox.width * factor, d.viewBox.height * factor)!;
const w = (b: Drawn) => b.x1 - b.x0;
const h = (b: Drawn) => b.y1 - b.y0;
const mx = (b: Drawn) => (b.x0 + b.x1) / 2;
const my = (b: Drawn) => (b.y0 + b.y1) / 2;

const X = [25, 45, 65, 85];
const axes =
  `<path d="M20 6V54H92" fill="none" stroke="#111111" stroke-width="0.3"/>` +
  X.map((x) => `<path d="M${x} 54V55.5" stroke="#222222" stroke-width="0.3"/><text x="${x}" y="60" font-size="3" text-anchor="middle">${x}</text>`).join('') +
  [14, 34, 54].map((y) => `<path d="M20 ${y}H18.5" stroke="#222222" stroke-width="0.3"/><text x="17" y="${y + 1}" font-size="3" text-anchor="end">${54 - y}</text>`).join('') +
  `<text x="56" y="67" font-size="3" text-anchor="middle">Time (s)</text>`;
const Y = [44, 30, 20, 14];
const curve = `<path d="${X.map((x, i) => `${i ? 'L' : 'M'}${x} ${Y[i]}`).join('')}" fill="none" stroke="#c2185b" stroke-width="0.4" stroke-dasharray="2 1"/>`;
const marks = (shape: (x: number, y: number) => string) => X.map((x, i) => shape(x, Y[i])).join('');

describe('a plot resized with its text, lines and symbols kept', () => {
  const plot = parse(axes + curve + marks((x, y) => `<circle cx="${x}" cy="${y}" r="1" fill="#0b7285"/>`));

  it('is unchanged at its original size', () => {
    const out = drawn(at(plot, 1).drawing);
    const was = drawn(plot);
    expect(out).toHaveLength(was.length);
    out.forEach((o, i) => {
      for (const k of ['x0', 'y0', 'x1', 'y1'] as const) expect(o[k]).toBeCloseTo(was[i][k], 5);
      expect(o.line).toEqual(was[i].line === undefined ? undefined : expect.closeTo(was[i].line!, 5));
    });
  });

  for (const factor of [0.6, 1.7]) {
    it(`keeps every size and puts the data where the axes say, at ×${factor}`, () => {
      const r = at(plot, factor);
      const out = drawn(r.drawing);
      expect(r.textScale).toBe(1);
      expect(Math.max(r.widthMm / (100 * factor), r.heightMm / (70 * factor))).toBeCloseTo(1, 5);
      for (const t of out.filter((o) => o.kind === 'text')) expect(t.size).toBeCloseTo(3, 5);
      for (const p of out.filter((o) => o.stroke === '#222222')) {
        expect(p.line).toBeCloseTo(0.3, 5);
        expect(Math.max(w(p), h(p))).toBeCloseTo(1.5, 5);
      }
      const line = out.find((o) => o.stroke === '#c2185b')!;
      expect(line.line).toBeCloseTo(0.4, 5);
      expect(line.dash![0]).toBeCloseTo(2, 5);
      const axis = out.find((o) => o.stroke === '#111111')!;
      // The data keep their place between the ends of the axes.
      const was = drawn(plot);
      const axis0 = was.find((o) => o.stroke === '#111111')!;
      const dots = out.filter((o) => o.fill === '#0b7285');
      const dots0 = was.filter((o) => o.fill === '#0b7285');
      expect(dots).toHaveLength(4);
      dots.forEach((d, i) => {
        expect(w(d)).toBeCloseTo(w(dots0[i]), 5);
        expect((mx(d) - axis.x0) / w(axis)).toBeCloseTo((mx(dots0[i]) - axis0.x0) / w(axis0), 5);
        expect((my(d) - axis.y0) / h(axis)).toBeCloseTo((my(dots0[i]) - axis0.y0) / h(axis0), 5);
      });
      // Ticks stay on the axis and their numbers under them.
      const ticks = out.filter((o) => o.stroke === '#222222' && h(o) > w(o));
      ticks.forEach((t, i) => {
        expect(t.y0).toBeCloseTo(axis.y1, 5);
        expect(mx(t)).toBeCloseTo(mx(dots[i]), 5);
      });
      // Margins hold labels only, so they keep their size.
      expect(axis.x0).toBeCloseTo(20, 1);
    });
  }

  it('scales the symbols with the plot when asked to', () => {
    const r = at(plot, 1.7, false);
    const dot = drawn(r.drawing).find((o) => o.fill === '#0b7285')!;
    expect(w(dot)).toBeCloseTo(w(drawn(plot).find((o) => o.fill === '#0b7285')!) * r.plotScale, 5);
    expect(drawn(r.drawing).find((o) => o.text === 'Time (s)')!.size).toBeCloseTo(3, 5);
  });

  it('shrinks everything together in a box too small for its labels', () => {
    const r = resizeDrawingKeepingSizes(plot, { scale: 1 }, whole(plot), 20, 14)!;
    expect(r.textScale).toBeLessThan(0.7);
    expect(r.widthMm).toBeLessThanOrEqual(20.001);
    expect(r.heightMm).toBeLessThanOrEqual(14.001);
    for (const o of drawn(r.drawing)) if (o.kind === 'path') expect(o.x1).toBeLessThan(20.1);
  });

  it('stretches the plot but not its text when it fills a box of another shape', () => {
    const r = resizeDrawingKeepingSizes(plot, { scale: 1 }, whole(plot), 200, 70, true)!;
    expect([r.widthMm, r.heightMm]).toEqual([expect.closeTo(200, 5), expect.closeTo(70, 5)]);
    const dot = drawn(r.drawing).find((o) => o.fill === '#0b7285')!;
    expect(w(dot)).toBeCloseTo(h(dot), 5);
  });

  it('says how large its text is', () => {
    expect(drawingTextSizePt(plot, 1)).toBeCloseTo((3 * 72) / 25.4, 2);
    expect(drawingTextSizePt(parse(curve), 1)).toBeNull();
  });
});

describe('which symbols keep their size', () => {
  const poly = (n: number, r: number, inner = 0) => (x: number, y: number) =>
    `<path fill="#0b7285" d="${Array.from({ length: inner ? 2 * n : n }, (_, i) => {
      const a = (Math.PI * 2 * i) / (inner ? 2 * n : n) - Math.PI / 2;
      const q = inner && i % 2 ? inner : r;
      return `${i ? 'L' : 'M'}${(x + q * Math.cos(a)).toFixed(4)} ${(y + q * Math.sin(a)).toFixed(4)}`;
    }).join('')}Z"/>`;
  const kinds: Record<string, (x: number, y: number) => string> = {
    circles: (x, y) => `<circle cx="${x}" cy="${y}" r="1.2" fill="#0b7285"/>`,
    'open circles': (x, y) => `<circle cx="${x}" cy="${y}" r="1.2" fill="none" stroke="#0b7285" stroke-width="0.3"/>`,
    squares: (x, y) => `<rect x="${x - 1}" y="${y - 1}" width="2" height="2" fill="#0b7285"/>`,
    triangles: poly(3, 1.3),
    diamonds: poly(4, 1.3),
    stars: poly(5, 1.5, 0.6),
    crosses: (x, y) => `<path d="M${x - 1} ${y - 1}L${x + 1} ${y + 1}M${x - 1} ${y + 1}L${x + 1} ${y - 1}" stroke="#0b7285" stroke-width="0.3"/>`,
    pluses: (x, y) => `<path d="M${x - 1} ${y}H${x + 1}M${x} ${y - 1}V${y + 1}" stroke="#0b7285" stroke-width="0.3"/>`,
    'bubbles of many sizes': (x, y) => `<circle cx="${x}" cy="${y}" r="${(1 + (x - 25) / 40).toFixed(2)}" fill="#0b7285"/><circle cx="${x - 7}" cy="${y + 5}" r="1.2" fill="#0b7285"/>`,
  };
  for (const [name, shape] of Object.entries(kinds)) {
    it(name, () => {
      const d = parse(axes + curve + marks(shape));
      const pick = (v: VectorDrawing) => drawn(v).filter((o) => o.kind === 'path' && (o.fill === '#0b7285' || o.stroke === '#0b7285'));
      const was = pick(d);
      const now = pick(at(d, 1.6).drawing);
      expect(now.length).toBeGreaterThanOrEqual(4);
      now.forEach((o, i) => {
        expect(w(o)).toBeCloseTo(w(was[i]), 4);
        expect(h(o)).toBeCloseTo(h(was[i]), 4);
      });
    });
  }

  it('not bars, heat-map cells or pieces of a longer line', () => {
    const bars = X.map((x, i) => `<rect x="${x - 2}" y="${50 - 2 * i}" width="4" height="${4 + 2 * i}" fill="#0b7285"/>`).join('');
    const cells = Array.from({ length: 16 }, (_, i) => `<rect x="${30 + 4 * (i % 4)}" y="${10 + 4 * Math.floor(i / 4)}" width="4" height="4" fill="#e8590c"/>`).join('');
    const pieces = Array.from({ length: 6 }, (_, i) => `<path d="M${60 + 3 * i} 12H${63 + 3 * i}" stroke="#2f9e44" stroke-width="0.3"/>`).join('');
    const d = parse(axes + bars + cells + pieces);
    const r = at(d, 1.6);
    const was = drawn(d);
    drawn(r.drawing).forEach((o, i) => {
      if (o.fill === '#0b7285' || o.fill === '#e8590c' || o.stroke === '#2f9e44') expect(w(o)).toBeCloseTo(w(was[i]) * r.plotScale, 4);
    });
  });
});

describe('what belongs together stays together', () => {
  it('error bars: stems scale with the data, caps keep their width and stay on their stems', () => {
    const bars = X.map((x, i) => `<path d="M${x} ${Y[i] - 4}V${Y[i] + 4}" stroke="#0b7285" stroke-width="0.3"/><path d="M${x - 1} ${Y[i] - 4}H${x + 1}M${x - 1} ${Y[i] + 4}H${x + 1}" stroke="#e8590c" stroke-width="0.3"/>`).join('');
    const r = at(parse(axes + curve + bars), 1.6);
    const out = drawn(r.drawing);
    const stems = out.filter((o) => o.stroke === '#0b7285');
    const caps = out.filter((o) => o.stroke === '#e8590c');
    expect(caps).toHaveLength(8);
    stems.forEach((s, i) => {
      expect(h(s)).toBeCloseTo(8 * r.plotScale, 4);
      expect(w(caps[2 * i])).toBeCloseTo(2, 4);
      expect(my(caps[2 * i])).toBeCloseTo(s.y0, 4);
      expect(my(caps[2 * i + 1])).toBeCloseTo(s.y1, 4);
      expect(mx(caps[2 * i])).toBeCloseTo(mx(s), 4);
    });
  });

  it('a legend: words, samples and its box move as one', () => {
    const legend =
      `<path d="M24 8H50Q51 8 51 9V17Q51 18 50 18H24Q23 18 23 17V9Q23 8 24 8Z" fill="#ffffff" stroke="#cccccc" stroke-width="0.2"/>` +
      ['WT', 'Rescue'].map((t, i) => `<path d="M25 ${11 + 4 * i}H31" stroke="#0b7285" stroke-width="0.4"/><circle cx="28" cy="${11 + 4 * i}" r="1" fill="#e8590c"/><text x="33" y="${12 + 4 * i}" font-size="3">${t}</text>`).join('');
    const d = parse(axes + curve + marks((x, y) => `<circle cx="${x}" cy="${y}" r="1" fill="#e8590c"/>`) + legend);
    const pick = (v: VectorDrawing) => drawn(v).filter((o) => o.stroke === '#cccccc' || o.stroke === '#0b7285' || o.text === 'WT' || o.text === 'Rescue');
    const was = pick(d);
    for (const factor of [0.8, 1.7]) {
      const now = pick(at(d, factor).drawing);
      expect(now).toHaveLength(5);
      now.forEach((o, i) => {
        expect(w(o)).toBeCloseTo(w(was[i]), 4);
        expect(o.x0 - now[0].x0).toBeCloseTo(was[i].x0 - was[0].x0, 4);
        expect(o.y0 - now[0].y0).toBeCloseTo(was[i].y0 - was[0].y0, 4);
      });
    }
  });

  it('a name written beside a point stays beside it', () => {
    const d = parse(axes + marks((x, y) => `<circle cx="${x}" cy="${y}" r="1" fill="#e8590c"/>`) + `<text x="67" y="21" font-size="3">Gene A</text>`);
    const gap = (v: VectorDrawing) => {
      const o = drawn(v);
      return o.find((t) => t.text === 'Gene A')!.x0 - mx(o.filter((p) => p.fill === '#e8590c')[2]);
    };
    expect(gap(at(d, 1.7).drawing)).toBeCloseTo(gap(d), 3);
    expect(gap(at(d, 0.7).drawing)).toBeCloseTo(gap(d), 3);
  });

  it('letters turned into outlines keep their size and spacing', () => {
    const letter = (x: number, i: number) => `M${x} 66V63Q${x + 1} ${62.5 + 0.1 * i} ${x + 1.6} 64L${x + 1.2 + 0.1 * i} 66Z`;
    const word = `<g>${Array.from({ length: 6 }, (_, i) => `<path d="${letter(48 + 2 * i, i)}" fill="#0b7285"/>`).join('')}</g>`;
    const d = parse(axes.replace(/<text[^>]*>Time \(s\)<\/text>/, '') + curve + word);
    const pick = (v: VectorDrawing) => drawn(v).filter((o) => o.fill === '#0b7285');
    const was = pick(d);
    const now = pick(at(d, 1.6).drawing);
    now.forEach((o, i) => {
      expect(w(o)).toBeCloseTo(w(was[i]), 4);
      expect(o.x0 - now[0].x0).toBeCloseTo(was[i].x0 - was[0].x0, 4);
    });
  });
});

describe('drawings without axes', () => {
  it('scale evenly, so no shape is distorted, with text, lines and repeated symbols kept', () => {
    const d = parse(
      `<path d="M40 20C60 10 60 60 40 50Z" fill="#4c6ef5"/><rect x="66" y="52" width="26" height="12" rx="3" fill="#ffe8cc" stroke="#d9480f" stroke-width="0.5"/><text x="79" y="59" font-size="3" text-anchor="middle">Kinase</text>` +
        [10, 18, 26].map((x) => `<circle cx="${x}" cy="12" r="1.5" fill="#e8590c"/>`).join(''),
    );
    const r = at(d, 1.6);
    const was = drawn(d);
    const now = drawn(r.drawing);
    expect(r.plotScale).toBeCloseTo(1.6, 5);
    now.forEach((o, i) => {
      if (o.fill === '#4c6ef5' || o.fill === '#ffe8cc') {
        expect(w(o)).toBeCloseTo(w(was[i]) * 1.6, 4);
        expect(h(o)).toBeCloseTo(h(was[i]) * 1.6, 4);
        expect(o.x0).toBeCloseTo(was[i].x0 * 1.6, 4);
      }
      if (o.fill === '#e8590c') expect(w(o)).toBeCloseTo(w(was[i]), 4);
      if (o.stroke === '#d9480f') expect(o.line).toBeCloseTo(0.5, 5);
      if (o.text) expect(o.size).toBeCloseTo(3, 5);
    });
  });

  it('gives nothing for an empty window', () => {
    const d = parse(curve);
    expect(resizeDrawingKeepingSizes(d, { scale: 1 }, { x: 0, y: 0, w: 0, h: 10 }, 10, 10)).toBeNull();
  });
});
