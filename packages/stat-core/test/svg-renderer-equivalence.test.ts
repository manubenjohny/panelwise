/**
 * SVG text generation must stay byte-identical when it is made faster.
 *
 * `svg-renderer.ts` has three speed paths that are easy to get subtly wrong:
 *  1. `fmt()` prints most numbers with `String()` instead of `toFixed(3)` + zero stripping;
 *  2. `escapeXmlAttr()` returns early when nothing needs escaping;
 *  3. style and data attributes are served from a one-entry cache per render call.
 *
 * Every assertion here is self-contained: expected strings are written out, or the output is
 * compared with (a) the original formatting rule re-implemented below, or (b) the same node
 * rendered alone in a fresh document, where no cache entry can exist.
 */
import { describe, expect, it } from 'vitest';
import { escapeXmlAttr, escapeXmlText, renderSceneToSvg, serializePathCommands } from '../src/scene/svg-renderer.js';
import {
  buildPlotScene,
  evaluateWorkspace,
  type PathCommand,
  type SceneDocument,
  type SceneNode,
  type SceneStyle,
} from '../src/index.js';
import { BUILTIN_FIXTURES } from '../../stat-data/src/fixtures/fixtures.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Deterministic pseudo-random numbers in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The renderer's original number rule: 3 decimals, trailing zeros dropped, never "-0". */
function fmtReference(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const rounded = Math.abs(n) < 1e-6 ? 0 : Math.round(n * 1000) / 1000;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(3).replace(/\.?0+$/, '');
}

/** `fmt()` is private; a path of `L<x> 0` commands exposes it for many values at once. */
function fmtMany(values: readonly number[]): string[] {
  const cmds: PathCommand[] = values.map((x) => ({ op: 'L', x, y: 0 }));
  const parts = serializePathCommands(cmds).split(' ');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i += 2) out.push(parts[i].slice(1));
  return out;
}
const fmt = (n: number): string => fmtMany([n])[0];

/** The first few values whose text differs from the original rule (short, so a failure is readable). */
function fmtMismatches(values: readonly number[], limit = 5): string[] {
  const got = fmtMany(values);
  const out: string[] = [];
  if (got.length !== values.length) out.push(`${values.length} values gave ${got.length} texts`);
  for (let i = 0; i < values.length && out.length < limit; i++) {
    const want = fmtReference(values[i]);
    if (got[i] !== want) out.push(`fmt(${Object.is(values[i], -0) ? '-0' : values[i]}) = ${JSON.stringify(got[i])}, original rule gives ${JSON.stringify(want)}`);
  }
  return out;
}

const float64 = new DataView(new ArrayBuffer(8));
/** The next representable double above `x` (finite, non-zero `x`). */
function nextUp(x: number): number {
  float64.setFloat64(0, x);
  let hi = float64.getUint32(0);
  let lo = float64.getUint32(4);
  if (x > 0) {
    lo += 1;
    if (lo > 0xffffffff) {
      lo = 0;
      hi += 1;
    }
  } else if (lo === 0) {
    lo = 0xffffffff;
    hi -= 1;
  } else {
    lo -= 1;
  }
  float64.setUint32(0, hi);
  float64.setUint32(4, lo);
  return float64.getFloat64(0);
}
const nextDown = (x: number): number => -nextUp(-x);

function escapeAttrReference(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/** Leaf nodes rendered in ONE document (so the caches are live), one string per node. */
function renderTogether(nodes: readonly SceneNode[], defaultFontFamily?: string): string[] {
  const svg = renderSceneToSvg(
    { widthMm: 10, heightMm: 10, defaultFontFamily, layers: [{ id: 't', nodes: [...nodes] }] },
    { xmlDeclaration: false },
  );
  const lines = svg.split('\n');
  // <svg …>, <g id="layer-t">, …nodes…, </g>, </svg>, ''
  if (lines.length < 5) return [];
  return lines.slice(2, -3).map((l) => l.replace(/^ +/, ''));
}

/** The same node in a fresh document: nothing can be served from a cache. */
function renderAlone(node: SceneNode, defaultFontFamily?: string): string {
  return renderTogether([node], defaultFontFamily)[0] ?? '';
}

const rect = (style: SceneStyle = {}, dataAttr?: Record<string, string>): SceneNode =>
  ({ kind: 'rect', x: 1, y: 2, width: 3, height: 4, ...style, ...(dataAttr ? { dataAttr } : {}) }) as SceneNode;
const circle = (style: SceneStyle = {}, dataAttr?: Record<string, string>): SceneNode =>
  ({ kind: 'circle', cx: 1, cy: 2, r: 0.8, ...style, ...(dataAttr ? { dataAttr } : {}) }) as SceneNode;
const line = (style: SceneStyle = {}): SceneNode => ({ kind: 'line', x1: 1, y1: 2, x2: 3, y2: 4, ...style }) as SceneNode;
const path = (style: SceneStyle = {}): SceneNode =>
  ({ kind: 'path', commands: [{ op: 'M', x: 0, y: 0 }, { op: 'L', x: 1, y: 1 }], ...style }) as SceneNode;

const RECT = '<rect x="1" y="2" width="3" height="4" ';
const CIRCLE = '<circle cx="1" cy="2" r="0.8" ';

// ---------------------------------------------------------------------------
// 1. Numbers
// ---------------------------------------------------------------------------

describe('svg number formatting (fmt)', () => {
  it('prints the documented fixed-precision form', () => {
    const cases: Array<[number, string]> = [
      [0, '0'],
      [-0, '0'],
      [1, '1'],
      [-1, '-1'],
      [0.5, '0.5'],
      [-0.5, '-0.5'],
      [1.25, '1.25'],
      [0.001, '0.001'],
      [-0.001, '-0.001'],
      [0.1 + 0.2, '0.3'],
      [2.0004, '2'],
      [2.0006, '2.001'],
      [-2.0006, '-2.001'],
      [12.3456, '12.346'],
      [123456.789, '123456.789'],
      [89.99999999, '90'],
      [(0.5 * 25.4) / 72, '0.176'],
      // Too small to matter, or rounds to zero: never "-0", never an exponent.
      [1e-7, '0'],
      [-1e-7, '0'],
      [9.99e-7, '0'],
      [0.0004, '0'],
      [-0.0004, '0'],
      [-0.0005, '0'],
      [0.0005, '0.001'],
      [-0.00051, '-0.001'],
      // Not finite.
      [Number.NaN, '0'],
      [Number.POSITIVE_INFINITY, '0'],
      [Number.NEGATIVE_INFINITY, '0'],
      // Large values keep plain digits.
      [999999999.999, '999999999.999'],
      [1e9, '1000000000'],
      [1e9 + 0.5, '1000000000.5'],
      [1234567890.125, '1234567890.125'],
      [-1234567890.125, '-1234567890.125'],
      [123456789012, '123456789012'],
      [2 ** 53, '9007199254740992'],
    ];
    expect(fmtMany(cases.map(([n]) => n))).toEqual(cases.map(([, s]) => s));
    expect(fmt(89.5)).toBe('89.5');
  });

  it('matches the original rule on special and boundary values', () => {
    const values: number[] = [
      0, -0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
      Number.MAX_VALUE, Number.MIN_VALUE, Number.EPSILON, Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER,
      1e-9, 1e-7, 1e-6, 9.999999e-7, 1.0000001e-6, 0.0004, 0.00049999999, 0.0005, 0.00050000001, 0.001, 0.0015,
      1e9, 1e9 - 0.001, 1e9 - 0.0005, 1e9 + 0.001, 999999999.9994, 999999999.9995, 999999999.9996,
      1e12 + 0.3, 1e13 + 0.7, 1e14 + 0.1, 1e15 + 0.3, 2 ** 52 + 0.5, 2 ** 51 + 0.5, 2 ** 53 + 2, 4503599627370495.5,
      1e21, 1e22, 1.5e21, 1e300, 1.7976931348623157e305, 1.8e305, 5e-324, 123456789012.345, 0.1 + 0.2, 1 / 3, 2 / 3,
    ];
    const all = values.flatMap((v) => [v, -v]);
    const withNeighbours = all.flatMap((v) => (Number.isFinite(v) && v !== 0 ? [v, nextUp(v), nextDown(v)] : [v]));
    expect(withNeighbours.length).toBeGreaterThan(250);
    expect(fmtMismatches(withNeighbours)).toEqual([]);
  });

  it('matches the original rule on every k/1000 and k/10000 grid value near zero', () => {
    const grid: number[] = [];
    for (let k = -30_000; k <= 30_000; k++) grid.push(k / 1000, k / 10000, (k + 0.5) / 1000);
    expect(grid).toHaveLength(180_003);
    expect(fmtMismatches(grid)).toEqual([]);
  });

  it('matches the original rule on 2.8 million seeded values from 1e-9 to 1e15 and beyond', () => {
    const rnd = mulberry32(0xc0ffee);
    const sign = () => (rnd() < 0.5 ? 1 : -1);
    let total = 0;
    let firstMismatch: string | null = null;
    for (let round = 0; round < 40 && firstMismatch === null; round++) {
      const values: number[] = [];
      for (let i = 0; i < 5_000; i++) {
        // (a) log-uniform magnitude 1e-9 … 1e15
        values.push(sign() * Math.pow(10, -9 + rnd() * 24) * (0.1 + rnd() * 0.9));
        // (b) exactly on a .0005 rounding boundary, and one ulp either side
        const kb = Math.floor(Math.pow(10, rnd() * 15) * rnd());
        const b = (sign() * (kb + 0.5)) / 1000;
        values.push(b, b === 0 ? 0 : nextUp(b), b === 0 ? 0 : nextDown(b));
        // (c) an exact three-decimal value, and one ulp either side
        const kc = Math.floor(Math.pow(10, rnd() * 15) * rnd());
        const c = (sign() * kc) / 1000;
        values.push(c, c === 0 ? 0 : nextUp(c), c === 0 ? 0 : nextDown(c));
        // (d) any double at all (random bit pattern: every exponent, NaN and infinities included)
        float64.setUint32(0, (rnd() * 4294967296) >>> 0);
        float64.setUint32(4, (rnd() * 4294967296) >>> 0);
        values.push(float64.getFloat64(0));
        // (e) integers and simple fractions up to 1e21
        const ki = Math.floor(Math.pow(10, rnd() * 21) * rnd());
        values.push(sign() * ki, ki + 0.5, -(ki + 0.125));
        // (f) around the 1e9 switch
        values.push(sign() * (1e9 + (rnd() - 0.5) * 20));
        // (g) coordinates as scene builders compute them (float noise from sums and products)
        const g = (rnd() * 300 - 50) * (rnd() < 0.3 ? 25.4 / 72 : 1) + rnd() * 0.3;
        values.push(g, g * 0.1 + 0.2);
      }
      total += values.length;
      firstMismatch = fmtMismatches(values, 1)[0] ?? null;
    }
    expect(firstMismatch).toBeNull();
    expect(total).toBe(2_800_000);
  });

  it('below 1e9 never prints an exponent, "-0", a 4th decimal or a trailing zero, and stays within 0.0005', () => {
    const rnd = mulberry32(20261220);
    const plain = /^-?(?:0|[1-9]\d*)(?:\.\d{0,2}[1-9])?$/;
    const values: number[] = [];
    for (let i = 0; i < 200_000; i++) {
      const v = (rnd() < 0.5 ? 1 : -1) * Math.pow(10, -9 + rnd() * 18) * (0.1 + rnd() * 0.9);
      if (Math.abs(v) < 1e9) values.push(v);
    }
    const got = fmtMany(values);
    const bad: string[] = [];
    for (let i = 0; i < values.length && bad.length < 5; i++) {
      const s = got[i];
      if (!plain.test(s) || s === '-0' || Math.abs(Number(s) - values[i]) > 0.0005 + 1e-6) bad.push(`${values[i]} -> ${s}`);
    }
    expect(bad).toEqual([]);
  });

  it('formats every number that reaches an attribute the same way (geometry, dashes, opacity, font size)', () => {
    const [el] = renderTogether([
      {
        kind: 'rect', x: 0.1 + 0.2, y: -0.0004, width: 1234567890.125, height: 2.0006, rx: 0.3336, ry: 1e-7 + 0.25,
        fill: '#fff', fillOpacity: 0.123456, stroke: '#000', strokeWidth: (0.5 * 25.4) / 72, strokeOpacity: 0.9996,
        strokeDasharray: [1.00049, 2.0006, 1e-7], opacity: 0.99949,
      } as SceneNode,
    ]);
    expect(el).toBe(
      '<rect x="0.3" y="0" width="1234567890.125" height="2.001" rx="0.334" ry="0.25" fill="#fff" fill-opacity="0.123" ' +
        'stroke="#000" stroke-width="0.176" stroke-opacity="1" stroke-dasharray="1 2.001 0" opacity="0.999"/>',
    );
  });
});

// ---------------------------------------------------------------------------
// 2. Escaping
// ---------------------------------------------------------------------------

describe('escapeXmlAttr', () => {
  it('escapes the five special characters and nothing else', () => {
    expect(escapeXmlAttr('')).toBe('');
    expect(escapeXmlAttr('plain text 123 #0072B2')).toBe('plain text 123 #0072B2');
    expect(escapeXmlAttr('µM · Δψ — 日本語 😀')).toBe('µM · Δψ — 日本語 😀');
    expect(escapeXmlAttr('&')).toBe('&amp;');
    expect(escapeXmlAttr('<')).toBe('&lt;');
    expect(escapeXmlAttr('>')).toBe('&gt;');
    expect(escapeXmlAttr('"')).toBe('&quot;');
    expect(escapeXmlAttr("'")).toBe('&#39;');
    expect(escapeXmlAttr(`a & b < c > d "e" 'f'`)).toBe('a &amp; b &lt; c &gt; d &quot;e&quot; &#39;f&#39;');
    // Already-escaped input is escaped again (the ampersand first, exactly once).
    expect(escapeXmlAttr('&amp; &lt; &#39;')).toBe('&amp;amp; &amp;lt; &amp;#39;');
    expect(escapeXmlAttr('url(#g&1)')).toBe('url(#g&amp;1)');
    // The text variant leaves quotes alone.
    expect(escapeXmlText(`a & b < c > d "e" 'f'`)).toBe(`a &amp; b &lt; c &gt; d "e" 'f'`);
  });

  it('gives the same answer twice in a row (the early-exit test keeps no state)', () => {
    for (const s of ['a&b', 'plain', "it's", 'plain', '<', '<', 'x']) {
      expect(escapeXmlAttr(s)).toBe(escapeAttrReference(s));
      expect(escapeXmlAttr(s)).toBe(escapeAttrReference(s));
    }
  });

  it('matches plain replace-all escaping on 60,000 seeded strings', () => {
    const rnd = mulberry32(99);
    const alphabet = ['&', '<', '>', '"', "'", 'a', 'B', '7', ' ', '\n', '\t', 'é', '😀', '\u0000', '\ud800', ';', '#', '&amp;', '&#39;', '\\'];
    let mismatch: string | null = null;
    for (let i = 0; i < 60_000 && mismatch === null; i++) {
      let s = '';
      const len = Math.floor(rnd() * 14);
      for (let j = 0; j < len; j++) s += alphabet[Math.floor(rnd() * (rnd() < 0.5 ? 5 : alphabet.length))];
      if (escapeXmlAttr(s) !== escapeAttrReference(s)) mismatch = JSON.stringify(s);
    }
    expect(mismatch).toBeNull();
  });

  it('never hands a non-string value back unescaped (it must throw or return a string)', () => {
    // Before the early exit was added every non-string threw a TypeError here, so a malformed
    // scene (e.g. an image node without href) failed loudly instead of writing href="undefined".
    const passedThrough: string[] = [];
    for (const [label, value] of [
      ['number', 5],
      ['undefined', undefined],
      ['null', null],
      ['boolean', true],
      ['object', {}],
    ] as Array<[string, unknown]>) {
      try {
        const out: unknown = escapeXmlAttr(value as never);
        if (typeof out !== 'string') passedThrough.push(`${label} came back as ${typeof out}`);
      } catch {
        // Throwing is the original behaviour.
      }
    }
    expect(passedThrough).toEqual([]);

    // The visible symptom: the word "undefined" written into the file as if it were a value.
    const malformed = [
      { kind: 'image', x: 0, y: 0, width: 1, height: 1, pixelWidth: 2, pixelHeight: 2, mimeType: 'image/png' },
      { kind: 'rect', x: 0, y: 0, width: 1, height: 1, dataAttr: { seriesId: undefined } },
    ];
    for (const node of malformed) {
      let written = '';
      try {
        written = renderSceneToSvg({ widthMm: 10, heightMm: 10, layers: [{ id: 't', nodes: [node as unknown as SceneNode] }] });
      } catch {
        // Throwing is the original behaviour.
      }
      expect(written).not.toContain('="undefined"');
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Style attributes (one-entry cache)
// ---------------------------------------------------------------------------

const FULL_STYLE: SceneStyle = {
  fill: '#0072B2',
  fillOpacity: 0.5,
  stroke: '#000',
  strokeWidth: 0.25,
  strokeOpacity: 0.68,
  strokeDasharray: [2, 1],
  strokeLinecap: 'round',
  strokeLinejoin: 'bevel',
  opacity: 0.4,
};
const FULL_STYLE_TEXT =
  'fill="#0072B2" fill-opacity="0.5" stroke="#000" stroke-width="0.25" stroke-opacity="0.68" ' +
  'stroke-dasharray="2 1" stroke-linecap="round" stroke-linejoin="bevel" opacity="0.4"';

const SHARED_DASH = [2, 1];
const STYLE_POOLS: { [K in keyof Required<SceneStyle>]: Array<SceneStyle[K]> } = {
  fill: [undefined, 'none', '#111114', '#0072B2', 'rgb(1,2,3)', 'url(#g&1)', 'a"b', "it's", '<x>', 'é✓', ''],
  fillOpacity: [undefined, 0, -0, 0.5, 0.5000001, 0.9996, 0.9994, 1, 1.2, Number.NaN, 0.35],
  stroke: [undefined, 'none', '', '#000', '#D55E00', 'a&b', '#000000'],
  strokeWidth: [undefined, 0, 0.1764, 0.17640001, 0.25, 1e-7, 1234567.8915, Number.NaN, Number.POSITIVE_INFINITY, 0.3528],
  strokeOpacity: [undefined, 0.3, 1, 0.68, 0.680001, 0],
  strokeDasharray: [undefined, [], SHARED_DASH, [2, 1], [0.5, 1.25, 3], [1e-7, 2.0005], [2, 1.0004], [2, 1, 2]],
  strokeLinecap: [undefined, 'butt', 'round', 'square'],
  strokeLinejoin: [undefined, 'miter', 'round', 'bevel'],
  opacity: [undefined, 0.4, 1, 0.99951, 0.9994, 0],
};
const STYLE_KEYS = Object.keys(STYLE_POOLS) as Array<keyof SceneStyle>;

describe('style attributes are never served stale', () => {
  it('writes each style property, in the fixed order', () => {
    expect(renderAlone(rect(FULL_STYLE))).toBe(`${RECT}${FULL_STYLE_TEXT}/>`);
    expect(renderAlone(rect())).toBe(`${RECT}fill="none"/>`);
    expect(renderAlone(circle())).toBe(`${CIRCLE}fill="#111114"/>`);
    // Stroke details are only written with a visible stroke; full opacity is left out.
    expect(renderAlone(rect({ ...FULL_STYLE, stroke: 'none' }))).toBe(`${RECT}fill="#0072B2" fill-opacity="0.5" opacity="0.4"/>`);
    expect(renderAlone(rect({ ...FULL_STYLE, fillOpacity: 1, strokeOpacity: 1, opacity: 1, strokeDasharray: [] }))).toBe(
      `${RECT}fill="#0072B2" stroke="#000" stroke-width="0.25" stroke-linecap="round" stroke-linejoin="bevel"/>`,
    );
  });

  it('a node that differs from its neighbour in exactly one property gets its own attributes', () => {
    const changes: Array<[Partial<SceneStyle>, string]> = [
      [{ fill: '#D55E00' }, FULL_STYLE_TEXT.replace('fill="#0072B2"', 'fill="#D55E00"')],
      [{ fillOpacity: 0.6 }, FULL_STYLE_TEXT.replace('fill-opacity="0.5"', 'fill-opacity="0.6"')],
      [{ stroke: '#111114' }, FULL_STYLE_TEXT.replace('stroke="#000"', 'stroke="#111114"')],
      [{ strokeWidth: 0.3 }, FULL_STYLE_TEXT.replace('stroke-width="0.25"', 'stroke-width="0.3"')],
      [{ strokeOpacity: 0.7 }, FULL_STYLE_TEXT.replace('stroke-opacity="0.68"', 'stroke-opacity="0.7"')],
      [{ strokeDasharray: [2, 1.5] }, FULL_STYLE_TEXT.replace('stroke-dasharray="2 1"', 'stroke-dasharray="2 1.5"')],
      [{ strokeLinecap: 'square' }, FULL_STYLE_TEXT.replace('stroke-linecap="round"', 'stroke-linecap="square"')],
      [{ strokeLinejoin: 'round' }, FULL_STYLE_TEXT.replace('stroke-linejoin="bevel"', 'stroke-linejoin="round"')],
      [{ opacity: 0.45 }, FULL_STYLE_TEXT.replace(/ opacity="0\.4"$/, ' opacity="0.45"')],
      // Dropping a property is a difference too.
      [{ fill: undefined }, FULL_STYLE_TEXT.replace('fill="#0072B2"', 'fill="none"')],
      [{ fillOpacity: undefined }, FULL_STYLE_TEXT.replace(' fill-opacity="0.5"', '')],
      [{ strokeWidth: undefined }, FULL_STYLE_TEXT.replace(' stroke-width="0.25"', '')],
      [{ strokeOpacity: undefined }, FULL_STYLE_TEXT.replace(' stroke-opacity="0.68"', '')],
      [{ strokeDasharray: undefined }, FULL_STYLE_TEXT.replace(' stroke-dasharray="2 1"', '')],
      [{ strokeLinecap: undefined }, FULL_STYLE_TEXT.replace(' stroke-linecap="round"', '')],
      [{ strokeLinejoin: undefined }, FULL_STYLE_TEXT.replace(' stroke-linejoin="bevel"', '')],
      [{ opacity: undefined }, FULL_STYLE_TEXT.replace(' opacity="0.4"', '')],
    ];
    expect(changes).toHaveLength(17);
    for (const [change, expected] of changes) {
      expect(expected).not.toBe(FULL_STYLE_TEXT);
      const A = FULL_STYLE;
      const B = { ...FULL_STYLE, ...change };
      // A, A (a copy), B, A, B, B (a copy): hits, a miss, and a return to the earlier style.
      expect(renderTogether([rect(A), rect({ ...A }), rect(B), rect(A), rect(B), rect({ ...B })])).toEqual([
        `${RECT}${FULL_STYLE_TEXT}/>`,
        `${RECT}${FULL_STYLE_TEXT}/>`,
        `${RECT}${expected}/>`,
        `${RECT}${FULL_STYLE_TEXT}/>`,
        `${RECT}${expected}/>`,
        `${RECT}${expected}/>`,
      ]);
    }
  });

  it('the default fill of the element is part of the decision (rect "none", circle "#111114")', () => {
    const s: SceneStyle = { stroke: '#000', strokeWidth: 0.25 };
    expect(renderTogether([rect(s), circle(s), circle(s), rect(s), line(s), circle(s), path(s)])).toEqual([
      `${RECT}fill="none" stroke="#000" stroke-width="0.25"/>`,
      `${CIRCLE}fill="#111114" stroke="#000" stroke-width="0.25"/>`,
      `${CIRCLE}fill="#111114" stroke="#000" stroke-width="0.25"/>`,
      `${RECT}fill="none" stroke="#000" stroke-width="0.25"/>`,
      '<line x1="1" y1="2" x2="3" y2="4" fill="none" stroke="#000" stroke-width="0.25"/>',
      `${CIRCLE}fill="#111114" stroke="#000" stroke-width="0.25"/>`,
      '<path d="M0 0 L1 1" fill="none" stroke="#000" stroke-width="0.25"/>',
    ]);
    // An explicit fill equal to the other element's default must not be confused with it.
    expect(renderTogether([circle(), rect({ fill: '#111114' }), rect(), circle({ fill: 'none' }), circle()])).toEqual([
      `${CIRCLE}fill="#111114"/>`,
      `${RECT}fill="#111114"/>`,
      `${RECT}fill="none"/>`,
      `${CIRCLE}fill="none"/>`,
      `${CIRCLE}fill="#111114"/>`,
    ]);
  });

  it('dash arrays: same array, equal copy and different contents', () => {
    const dash = [2, 1];
    const s = (strokeDasharray: number[] | undefined): SceneStyle => ({ stroke: '#000', strokeDasharray });
    const out = renderTogether([line(s(dash)), line(s(dash)), line(s([2, 1])), line(s([1, 2])), line(s(dash)), line(s([])), line(s(undefined)), line(s([2, 1, 2]))]);
    const L = '<line x1="1" y1="2" x2="3" y2="4" fill="none" stroke="#000"';
    expect(out).toEqual([
      `${L} stroke-dasharray="2 1"/>`,
      `${L} stroke-dasharray="2 1"/>`,
      `${L} stroke-dasharray="2 1"/>`,
      `${L} stroke-dasharray="1 2"/>`,
      `${L} stroke-dasharray="2 1"/>`,
      `${L}/>`,
      `${L}/>`,
      `${L} stroke-dasharray="2 1 2"/>`,
    ]);
  });

  it('for every property and every pair of values, a list renders exactly like its nodes rendered alone', () => {
    const bases: SceneStyle[] = [
      {},
      FULL_STYLE,
      { stroke: '#D55E00', strokeWidth: 0.1764 },
      { fill: 'none', stroke: 'none', strokeWidth: 0.25, strokeDasharray: [0.5, 1.25, 3], strokeLinecap: 'square' },
    ];
    const shapes = [rect, circle, line, path] as Array<(s: SceneStyle) => SceneNode>;
    const alone = new Map<string, Map<SceneStyle, string>>();
    let sequences = 0;
    const failures: string[] = [];
    for (const base of bases) {
      for (const key of STYLE_KEYS) {
        const pool = STYLE_POOLS[key] as unknown[];
        const variants = pool.map((v) => ({ ...base, [key]: v }) as SceneStyle);
        for (let si = 0; si < shapes.length; si++) {
          const shapeA = shapes[si];
          // The second shape is the same element, or a circle (whose default fill differs).
          for (const shapeB of [shapeA, circle]) {
            const expected = (shape: (s: SceneStyle) => SceneNode, s: SceneStyle): string => {
              const id = `${shapes.indexOf(shape)}`;
              let m = alone.get(id);
              if (!m) alone.set(id, (m = new Map()));
              let text = m.get(s);
              if (text === undefined) m.set(s, (text = renderAlone(shape(s))));
              return text;
            };
            for (const A of variants) {
              for (const B of variants) {
                const got = renderTogether([shapeA(A), shapeA({ ...A }), shapeB(B), shapeA(A), shapeB({ ...B }), shapeA(A)]);
                const want = [expected(shapeA, A), expected(shapeA, A), expected(shapeB, B), expected(shapeA, A), expected(shapeB, B), expected(shapeA, A)];
                sequences++;
                if (got.join('\n') !== want.join('\n') && failures.length < 5) {
                  failures.push(`${String(key)}: ${JSON.stringify(A[key])} then ${JSON.stringify(B[key])}\n got  ${got.join('\n      ')}\n want ${want.join('\n      ')}`);
                }
              }
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(sequences).toBeGreaterThan(15_000);
  });

  it('keeps nothing between two render calls (a style or data value edited in place shows up)', () => {
    const one = (node: unknown): SceneDocument => ({ widthMm: 10, heightMm: 10, layers: [{ id: 't', nodes: [node as SceneNode] }] });

    // A style value edited in place: the node is its own predecessor in the next render.
    const box = { kind: 'rect', x: 1, y: 2, width: 3, height: 4, stroke: '#000', strokeWidth: 0.25 };
    const boxBefore = renderSceneToSvg(one(box));
    expect(boxBefore).toContain(`${RECT}fill="none" stroke="#000" stroke-width="0.25"/>`);
    box.strokeWidth = 0.5;
    expect(renderSceneToSvg(one(box))).toContain(`${RECT}fill="none" stroke="#000" stroke-width="0.5"/>`);
    box.strokeWidth = 0.25;
    expect(renderSceneToSvg(one(box))).toBe(boxBefore);

    // A dash array edited in place (same array object, new contents).
    const dash = [2, 1];
    const dashed = { kind: 'line', x1: 1, y1: 2, x2: 3, y2: 4, stroke: '#000', strokeDasharray: dash };
    expect(renderSceneToSvg(one(dashed))).toContain('stroke="#000" stroke-dasharray="2 1"/>');
    dash[1] = 3;
    expect(renderSceneToSvg(one(dashed))).toContain('stroke="#000" stroke-dasharray="2 3"/>');

    // A data value edited in place (layout.ts moves a plot title's yMm like this).
    const title = { kind: 'text', x: 1, y: 2, text: 'T', fontSizePt: 8, dataAttr: { role: 'plot-title', yMm: '3' } };
    expect(renderSceneToSvg(one(title))).toContain(' data-role="plot-title" data-yMm="3">T</text>');
    title.dataAttr.yMm = '4.25';
    expect(renderSceneToSvg(one(title))).toContain(' data-role="plot-title" data-yMm="4.25">T</text>');
    (title.dataAttr as Record<string, string>).extra = 'x';
    expect(renderSceneToSvg(one(title))).toContain(' data-extra="x" data-role="plot-title" data-yMm="4.25">T</text>');

    // Two documents rendered alternately do not see each other's last node.
    const a = one(rect({ stroke: '#000' }, { k: 'a' }));
    const b = one(rect({ stroke: '#000', strokeWidth: 1 }, { k: 'b' }));
    const [ra, rb] = [renderSceneToSvg(a), renderSceneToSvg(b)];
    expect(ra).toContain(`${RECT}fill="none" stroke="#000" data-k="a"/>`);
    expect(rb).toContain(`${RECT}fill="none" stroke="#000" stroke-width="1" data-k="b"/>`);
    expect([renderSceneToSvg(a), renderSceneToSvg(b), renderSceneToSvg(a)]).toEqual([ra, rb, ra]);
  });
});

// ---------------------------------------------------------------------------
// 4. Data attributes (one-entry cache)
// ---------------------------------------------------------------------------

/** Objects whose inherited keys must never be written, nor matched against own keys. */
function withPrototype(proto: Record<string, string>, own: Record<string, string>): Record<string, string> {
  return Object.assign(Object.create(proto), own) as Record<string, string>;
}

function dataPool(): Array<Record<string, string> | undefined> {
  const shared = { role: 'point', seriesId: 's1' };
  return [
    undefined,
    {},
    shared,
    shared,
    { seriesId: 's1', role: 'point' },
    { role: 'point', seriesId: 's2' },
    { role: 'point', groupId: 's1' },
    { role: 'point' },
    { seriesId: 's1' },
    { role: 'point', seriesId: 's1', extra: '' },
    { role: 'point', seriesId: '' },
    { role: 'a&b', seriesId: `<"'>` },
    { 'a.b': '1', 'a b': '2' },
    { 'a-b': '1', 'a b': '2' },
    { 'a.b': '1' },
    { 'a-b': '1' },
    { a_b: '1' },
    { b: '1', a: '2' },
    { a: '2', b: '1' },
    { a: '1', b: '2' },
    { '10': 'x', '9': 'y', b: 'z' },
    { '9': 'y', b: 'z', '10': 'x' },
    { é: 'ü', Z: 'z', a: 'A' },
    { toString: 'x', constructor: 'y' },
    { hasOwnProperty: 'x', valueOf: 'y' },
    withPrototype({ inherited: 'x', role: 'proto' }, { seriesId: 's1' }),
    withPrototype({ inherited: 'y' }, { role: 'point', seriesId: 's1' }),
    { inherited: 'x', role: 'proto' },
    { xMm: '12.5', yMm: '3' },
    { xMm: '12.5', yMm: '3.0' },
  ];
}

describe('data attributes are never served stale and always sorted', () => {
  it('writes keys in sorted order whatever the insertion order, with unsafe key characters replaced', () => {
    expect(renderAlone(rect({}, { b: '1', a: '2', C: '3' }))).toBe(`${RECT}fill="none" data-C="3" data-a="2" data-b="1"/>`);
    expect(renderAlone(rect({}, { '10': 'x', '9': 'y', b: 'z' }))).toBe(`${RECT}fill="none" data-10="x" data-9="y" data-b="z"/>`);
    expect(renderAlone(rect({}, { 'x.mm': '1', 'y mm': '2', 'ok_-': '3' }))).toBe(`${RECT}fill="none" data-ok_-="3" data-x-mm="1" data-y-mm="2"/>`);
    expect(renderAlone(rect({}, { role: `a&b<c>"d"'e'` }))).toBe(`${RECT}fill="none" data-role="a&amp;b&lt;c&gt;&quot;d&quot;&#39;e&#39;"/>`);
    expect(renderAlone(rect({}, {}))).toBe(`${RECT}fill="none"/>`);
    // The order of the FIRST object seen must not leak into a later, differently ordered one.
    expect(renderTogether([rect({}, { b: '1', a: '2' }), rect({}, { a: '2', b: '1' }), rect({}, { b: '9', a: '2' }), rect({}, { a: '2', b: '9' })])).toEqual([
      `${RECT}fill="none" data-a="2" data-b="1"/>`,
      `${RECT}fill="none" data-a="2" data-b="1"/>`,
      `${RECT}fill="none" data-a="2" data-b="9"/>`,
      `${RECT}fill="none" data-a="2" data-b="9"/>`,
    ]);
  });

  it('two different objects are never mistaken for each other', () => {
    const R = `${RECT}fill="none"`;
    const seq = (...objs: Array<Record<string, string> | undefined>) => renderTogether(objs.map((o) => rect({}, o)));
    // Same number of keys, different key.
    expect(seq({ a: '1' }, { b: '1' }, { a: '1' })).toEqual([`${R} data-a="1"/>`, `${R} data-b="1"/>`, `${R} data-a="1"/>`]);
    // Same keys, one value differs (also: empty string against a missing key).
    expect(seq({ a: '1', b: '2' }, { a: '1', b: '3' }, { a: '1', b: '' }, { a: '1' })).toEqual([
      `${R} data-a="1" data-b="2"/>`,
      `${R} data-a="1" data-b="3"/>`,
      `${R} data-a="1" data-b=""/>`,
      `${R} data-a="1"/>`,
    ]);
    // A subset, then a superset.
    expect(seq({ a: '1', b: '2' }, { a: '1' }, { a: '1', b: '2', c: '3' }, { a: '1', b: '2' })).toEqual([
      `${R} data-a="1" data-b="2"/>`,
      `${R} data-a="1"/>`,
      `${R} data-a="1" data-b="2" data-c="3"/>`,
      `${R} data-a="1" data-b="2"/>`,
    ]);
    // No attributes between two equal sets; an empty object.
    expect(seq({ a: '1' }, undefined, { a: '1' }, {}, { a: '1' })).toEqual([`${R} data-a="1"/>`, `${R}/>`, `${R} data-a="1"/>`, `${R}/>`, `${R} data-a="1"/>`]);
    // Keys that only differ before sanitising.
    expect(seq({ 'a.b': '1' }, { 'a-b': '2' }, { 'a b': '3' }, { 'a.b': '1' })).toEqual([
      `${R} data-a-b="1"/>`,
      `${R} data-a-b="2"/>`,
      `${R} data-a-b="3"/>`,
      `${R} data-a-b="1"/>`,
    ]);
    // Names that exist on every object's prototype.
    expect(seq({ a: '1' }, { toString: '1' }, { constructor: '1' }, { hasOwnProperty: '1' })).toEqual([
      `${R} data-a="1"/>`,
      `${R} data-toString="1"/>`,
      `${R} data-constructor="1"/>`,
      `${R} data-hasOwnProperty="1"/>`,
    ]);
  });

  it('inherited keys are neither written nor matched', () => {
    const R = `${RECT}fill="none"`;
    const inheritsK = withPrototype({ k: 'v' }, { role: 'p' });
    // The earlier object only INHERITS k="v"; the next one owns it and must get its own text.
    expect(renderTogether([rect({}, inheritsK), rect({}, { k: 'v' }), rect({}, inheritsK), rect({}, { role: 'p' })])).toEqual([
      `${R} data-role="p"/>`,
      `${R} data-k="v"/>`,
      `${R} data-role="p"/>`,
      `${R} data-role="p"/>`,
    ]);
    // The other way round: own keys first, then an object that inherits one of them.
    expect(renderTogether([rect({}, { k: 'v', role: 'p' }), rect({}, withPrototype({ k: 'v' }, { role: 'p', z: '1' })), rect({}, withPrototype({ role: 'p' }, { k: 'v' }))])).toEqual([
      `${R} data-k="v" data-role="p"/>`,
      `${R} data-role="p" data-z="1"/>`,
      `${R} data-k="v"/>`,
    ]);
  });

  it('a hidden (non-enumerable) key on the earlier object is not matched', () => {
    // Only enumerable keys are written, so only those may decide that two objects are the same.
    const R = `${RECT}fill="none"`;
    const hidden: Record<string, string> = { a: '1' };
    Object.defineProperty(hidden, 'b', { value: '2', enumerable: false });
    expect(renderAlone(rect({}, hidden))).toBe(`${R} data-a="1"/>`);
    expect(renderTogether([rect({}, hidden), rect({}, { b: '2' }), rect({}, hidden), rect({}, { a: '1' })])).toEqual([
      `${R} data-a="1"/>`,
      `${R} data-b="2"/>`,
      `${R} data-a="1"/>`,
      `${R} data-a="1"/>`,
    ]);
  });

  it('a key whose value is undefined is not matched against a different earlier object', () => {
    // Not a valid scene (values are strings), but it must not silently reuse the neighbour's text.
    const tryRender = (objs: unknown[]): string[] | 'threw' => {
      try {
        return renderTogether(objs.map((o) => rect({}, o as Record<string, string>)));
      } catch {
        return 'threw';
      }
    };
    for (const objs of [
      [{ a: '1', b: '2' }, { a: '1', c: undefined }],
      [{ a: '1', b: '2' }, { a: '1', b: undefined }],
      [{ a: '1' }, { b: undefined }],
    ]) {
      const out = tryRender(objs);
      if (out !== 'threw') {
        expect(out).toHaveLength(2);
        expect(out[1]).not.toBe(out[0]);
        expect(out[1]).not.toContain('data-b="2"');
        expect(out[1]).not.toContain('data-a="1"/>');
      }
    }
  });

  it('for every ordered pair of attribute objects, a list renders exactly like its nodes rendered alone', () => {
    const pool = dataPool();
    const alone = pool.map((d) => [renderAlone(rect({}, d)), renderAlone({ kind: 'text', x: 1, y: 2, text: 't', fontSizePt: 8, ...(d ? { dataAttr: d } : {}) } as SceneNode)]);
    const text = (d: Record<string, string> | undefined): SceneNode =>
      ({ kind: 'text', x: 1, y: 2, text: 't', fontSizePt: 8, ...(d ? { dataAttr: d } : {}) }) as SceneNode;
    const failures: string[] = [];
    let sequences = 0;
    for (let i = 0; i < pool.length; i++) {
      for (let j = 0; j < pool.length; j++) {
        const A = pool[i];
        const B = pool[j];
        const copy = (d: Record<string, string> | undefined) => (d ? Object.assign(Object.create(Object.getPrototypeOf(d)), d) : d);
        const got = renderTogether([rect({}, A), text(copy(A)), rect({}, B), rect({}, A), text(B), rect({}, copy(B))]);
        const want = [alone[i][0], alone[i][1], alone[j][0], alone[i][0], alone[j][1], alone[j][0]];
        sequences++;
        if (got.join('\n') !== want.join('\n') && failures.length < 5) failures.push(`pool[${i}] then pool[${j}]\n got  ${got.join('\n      ')}\n want ${want.join('\n      ')}`);
      }
    }
    expect(failures).toEqual([]);
    expect(sequences).toBe(pool.length * pool.length);
  });
});

// ---------------------------------------------------------------------------
// 5. Whole documents
// ---------------------------------------------------------------------------

/** Depth-first leaves in drawing order (groups opened up). */
function leaves(nodes: readonly SceneNode[], out: SceneNode[] = []): SceneNode[] {
  for (const n of nodes) {
    if (n.kind === 'group') leaves(n.children, out);
    else out.push(n);
  }
  return out;
}

const LEAF_LINE = /^<(rect|line|circle|polyline|polygon|path|text) /;

/**
 * The style-carrying leaf lines of a full render, against each leaf rendered alone. Any
 * attribute served from the wrong cache entry shows up as a difference. Returns the number
 * of leaves compared (0 for a document with an imported diagram, whose own paths would be
 * mistaken for leaves).
 */
function expectLeavesIndependent(doc: SceneDocument, label: string): number {
  const every = leaves(doc.layers.flatMap((l) => l.nodes));
  if (every.some((n) => n.kind === 'vector')) return 0;
  const all = every.filter((n) => n.kind !== 'image');
  const got = renderSceneToSvg(doc, { xmlDeclaration: false })
    .split('\n')
    .map((l) => l.replace(/^ +/, ''))
    .filter((l) => LEAF_LINE.test(l));
  // A text with a line break spans several output lines; its first line carries every attribute.
  const want = all
    .map((n) => renderAlone(n, doc.defaultFontFamily))
    .filter((s) => s.length > 0)
    .map((s) => s.split('\n')[0]);
  expect(got.length, label).toBe(want.length);
  for (let i = 0; i < want.length; i++) {
    if (got[i] !== want[i]) expect(got[i], `${label}: leaf ${i}`).toBe(want[i]);
  }
  return want.length;
}

function randomLeaf(rnd: () => number, base: { style: SceneStyle; data: Record<string, string> | undefined }, pool: Array<Record<string, string> | undefined>): SceneNode {
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)];
  const c = () => Math.round(((rnd() - 0.2) * 200 + (rnd() < 0.2 ? 0.0005 : 0)) * 1e5) / 1e5;
  if (rnd() < 0.15) {
    const s: SceneStyle = {};
    for (const k of STYLE_KEYS) (s as Record<string, unknown>)[k] = pick(STYLE_POOLS[k] as unknown[]);
    base.style = s;
  }
  if (rnd() < 0.2) base.data = pick(pool);
  // Mostly the current style (cache hits), sometimes one property changed (near misses).
  const style: SceneStyle = { ...base.style };
  if (rnd() < 0.3) {
    const k = pick(STYLE_KEYS);
    (style as Record<string, unknown>)[k] = pick(STYLE_POOLS[k] as unknown[]);
  }
  const data = rnd() < 0.75 ? base.data : pick(pool);
  const extra: Record<string, unknown> = {};
  if (data !== undefined) extra.dataAttr = rnd() < 0.3 ? { ...data } : data;
  if (rnd() < 0.15) extra.id = pick(['n1', 'a&b', 'x"y', 'id with space']);
  const kind = pick(['rect', 'circle', 'rect', 'circle', 'line', 'polyline', 'polygon', 'path', 'text']);
  if (kind !== 'text' && rnd() < 0.2) extra.clipId = pick(['clip-1', 'c&2']);
  switch (kind) {
    case 'rect':
      return { kind, x: c(), y: c(), width: c(), height: c(), ...style, ...extra } as SceneNode;
    case 'circle':
      return { kind, cx: c(), cy: c(), r: rnd() * 2, ...style, ...extra } as SceneNode;
    case 'line':
      return { kind, x1: c(), y1: c(), x2: c(), y2: c(), ...style, ...extra } as SceneNode;
    case 'polyline':
    case 'polygon':
      return { kind, points: rnd() < 0.1 ? [] : [[c(), c()], [c(), c()], [c(), c()]], ...style, ...extra } as SceneNode;
    case 'path':
      return {
        kind,
        commands: rnd() < 0.1 ? [] : [{ op: 'M', x: c(), y: c() }, { op: 'C', x1: c(), y1: c(), x2: c(), y2: c(), x: c(), y: c() }, { op: 'Q', x1: c(), y1: c(), x: c(), y: c() }, { op: 'Z' }],
        ...style,
        ...extra,
      } as SceneNode;
    default:
      return {
        kind: 'text', x: c(), y: c(), text: pick(['plain', `a & b < c > d "e" 'f'`, 'µM · Δψ — 日本語 😀', '']), fontSizePt: pick([8, 7.5, 6.0004]),
        ...(rnd() < 0.5 ? { fill: '#333', opacity: 0.6 } : {}),
        ...(rnd() < 0.3 ? { textAnchor: 'middle', rotateDeg: -90, fontWeight: 700 } : {}),
        ...extra,
      } as SceneNode;
  }
}

describe('whole documents', () => {
  it('seeded random node lists (nested in groups) render like their leaves rendered alone', () => {
    let checked = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const rnd = mulberry32(seed);
      const pool = dataPool();
      const base = { style: {} as SceneStyle, data: undefined as Record<string, string> | undefined };
      const flat = Array.from({ length: 30 + (seed % 50) }, () => randomLeaf(rnd, base, pool));
      // Wrap some runs in (nested) groups; one cache serves the whole document, groups included.
      const nodes: SceneNode[] = [];
      for (let i = 0; i < flat.length; ) {
        const run = 1 + Math.floor(rnd() * 5);
        const chunk = flat.slice(i, i + run);
        i += run;
        if (rnd() < 0.4) {
          const inner: SceneNode = { kind: 'group', children: chunk.slice(1), opacity: 0.5, dataAttr: pool[Math.floor(rnd() * pool.length)] } as SceneNode;
          nodes.push({ kind: 'group', id: `g${i}`, children: [chunk[0], inner], dataAttr: { role: 'group' } } as SceneNode);
        } else nodes.push(...chunk);
      }
      const cut = Math.floor(nodes.length / 3);
      const doc: SceneDocument = {
        widthMm: 100,
        heightMm: 80,
        defaultFontFamily: seed % 2 ? undefined : 'Arial & "Co"',
        clips: [{ id: 'clip-1', x: 1, y: 2, width: 30, height: 40 }],
        layers: [{ id: 'background', nodes: nodes.slice(0, cut) }, { id: 'layer-data', nodes: nodes.slice(cut) }],
      };
      checked += expectLeavesIndependent(doc, `seed ${seed}`);
    }
    expect(checked).toBeGreaterThan(10_000);
  });

  it('built-in example graphs render like their leaves rendered alone', () => {
    let checked = 0;
    let graphs = 0;
    for (const fx of BUILTIN_FIXTURES) {
      const ws = fx.buildWorkspace();
      const { snapshot } = evaluateWorkspace(ws);
      for (const plot of ws.plots) {
        const table = snapshot.derivedTables?.[plot.sourceId] ?? ws.tables.find((t) => t.id === plot.sourceId);
        if (!table) continue;
        const linked = plot.analysisIds.map((aid) => snapshot.results?.[aid]).filter((r): r is NonNullable<typeof r> => Boolean(r));
        const scene = buildPlotScene(plot, table, linked);
        checked += expectLeavesIndependent(scene, `${fx.id}/${plot.id}`);
        graphs++;
      }
    }
    expect(graphs).toBeGreaterThanOrEqual(12);
    expect(checked).toBeGreaterThan(1_000);
  });

  it('a document with every node kind keeps its exact text', () => {
    const svg = renderSceneToSvg(goldenDocument());
    expect(svg.split('\n')).toEqual(GOLDEN_SVG_LINES);
    // Compact output is the same text without line breaks and indentation.
    const compact = renderSceneToSvg(goldenDocument(), { pretty: false });
    expect(compact).toBe(GOLDEN_SVG_LINES.map((l) => l.replace(/^ +/, '')).join('') + '\n');
    // Options that only add to the header.
    const pt = renderSceneToSvg(goldenDocument(), { xmlDeclaration: false, fontSizeMode: 'pt', svgClassName: 'fig "a" & b', includeEmptyLayers: true });
    expect(pt.split('\n')[0]).toBe('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="89mm" height="65.5mm" viewBox="0 0 89 65.5" class="fig &quot;a&quot; &amp; b">');
    expect(pt).toContain('font-size="8pt"');
    expect(pt).toContain('  <g id="layer-empty">\n  </g>');
  });
});

function goldenDocument(): SceneDocument {
  const dash = [2, 1];
  const point = { role: 'point', seriesId: 's&1' };
  const marker: SceneStyle = { fill: '#0072B2', fillOpacity: 0.9, stroke: '#FFFFFF', strokeWidth: 0.16 };
  const nodes: unknown[] = [
    { kind: 'circle', cx: 12.34567, cy: 20, r: 0.8, ...marker, clipId: 'plot-clip', dataAttr: point },
    { kind: 'circle', cx: 14, cy: 21.5, r: 0.8, ...marker, clipId: 'plot-clip', dataAttr: { seriesId: 's&1', role: 'point' } },
    { kind: 'circle', cx: 16, cy: 23, r: 0.8, ...marker, strokeOpacity: 0.5, clipId: 'plot-clip', dataAttr: { role: 'point', seriesId: 's2' } },
    { kind: 'circle', cx: 18, cy: 24.0005, r: 0.8, ...marker, clipId: 'plot-clip', dataAttr: point },
    { kind: 'circle', cx: 18, cy: 24, r: 0.8 },
    { kind: 'rect', x: 20, y: 10, width: 5, height: 30, rx: 0.5, ry: 0.25 },
    { kind: 'rect', id: 'bar "1"', x: 26, y: 12, width: 5, height: 28, fill: '#D55E00', fillOpacity: 0.35, stroke: '#111114', strokeWidth: 0.3528, strokeLinejoin: 'miter', dataAttr: { groupId: 'g1', role: 'bar' } },
    { kind: 'line', x1: 10, y1: 55, x2: 80.25, y2: 55, stroke: '#111114', strokeWidth: 0.3528, strokeLinecap: 'square', dataAttr: { role: 'axis-line', axis: 'x' } },
    { kind: 'line', x1: 10, y1: 5, x2: 10, y2: 55, stroke: '#111114', strokeWidth: 0.3528, strokeLinecap: 'square', dataAttr: { role: 'axis-line', axis: 'y' } },
    { kind: 'line', x1: 10, y1: 30, x2: 80.25, y2: 30, stroke: '#62626B', strokeWidth: 0.1764, strokeDasharray: dash, strokeLinecap: 'butt', strokeLinejoin: 'round', opacity: 0.5 },
    { kind: 'line', x1: 10, y1: 40, x2: 80.25, y2: 40, stroke: '#62626B', strokeWidth: 0.1764, strokeDasharray: dash, strokeLinecap: 'butt', strokeLinejoin: 'round', opacity: 0.75 },
    { kind: 'polyline', points: [[10, 50], [20.0004, 40.0005], [30, -0.0004]], fill: 'none', stroke: '#D55E00', strokeWidth: 0.25, strokeLinejoin: 'round', clipId: 'plot-clip' },
    { kind: 'polyline', points: [], stroke: '#D55E00' },
    { kind: 'polygon', points: [[40, 50], [45, 40], [50, 50]], fill: '#D55E00', fillOpacity: 0.2, stroke: 'none', strokeWidth: 3 },
    {
      kind: 'path', id: 'fit', stroke: 'url(#g&1)', strokeWidth: 1e-7, strokeDasharray: [0.5, 1.25, 3],
      commands: [{ op: 'M', x: 10, y: 50 }, { op: 'L', x: 20, y: 45.5 }, { op: 'C', x1: 25, y1: 40, x2: 30, y2: 20.125, x: 40, y: 15 }, { op: 'Q', x1: 50, y1: 12, x: 60, y: 11.1119 }, { op: 'Z' }],
    },
    { kind: 'text', x: 44.5, y: 63, text: '[Agonist] (µM) — Δ<5 & "n"=3', fontSizePt: 8, textAnchor: 'middle', dataAttr: { role: 'axis-x-title' } },
    { kind: 'text', id: 'y&title', x: 3, y: 30, text: "IC50's", fontSizePt: 7, fontFamily: "Times 'New' Roman", fontWeight: 700, fontStyle: 'italic', fill: '#333333', opacity: 0.8, dominantBaseline: 'middle', rotateDeg: -90 },
    { kind: 'image', id: 'img 1', x: 50, y: 10, width: 20, height: 15, href: 'data:image/png;base64,AAAA', mimeType: 'image/png', pixelWidth: 40, pixelHeight: 30, opacity: 0.5, dataAttr: { role: 'panel-image' } },
    { kind: 'image', x: 50, y: 30, width: 20, height: 10, href: 'data:image/png;base64,BBBB', mimeType: 'image/png', pixelWidth: 40, pixelHeight: 30, sourceRect: { x: 10, y: 5, width: 20, height: 10 }, levels: { black: 0.1, white: 0.9 }, clipId: 'plot-clip' },
    {
      kind: 'group', id: 'legend', className: 'legend "box"', translateX: 60, translateY: 1e-7, opacity: 0.9, clipId: 'plot-clip', dataAttr: { role: 'legend', 'x.mm': '60' },
      children: [
        { kind: 'rect', x: 0, y: 0, width: 4, height: 2, ...marker },
        { kind: 'circle', cx: 2, cy: 5, r: 0.8, ...marker },
        { kind: 'text', x: 6, y: 2, text: 'WT', fontSizePt: 6 },
        { kind: 'group', children: [] },
      ],
    },
  ];
  return {
    widthMm: 89,
    heightMm: 65.5004,
    defaultFontFamily: 'Arial, "Helvetica Neue", sans-serif',
    metadata: { title: 'Dose <response> & "fit"' },
    clips: [{ id: 'plot-clip', x: 10, y: 5.0006, width: 70.25, height: 50 }],
    layers: [
      { id: 'background', nodes: [{ kind: 'rect', x: 0, y: 0, width: 89, height: 65.5004, fill: '#FFFFFF' }] },
      { id: 'empty', nodes: [] },
      { id: 'layer-data', nodes: nodes as SceneNode[] },
    ],
  } as SceneDocument;
}

// Text written by the renderer before any of the speed paths existed.
const GOLDEN_SVG_LINES: string[] = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="89mm" height="65.5mm" viewBox="0 0 89 65.5">',
  '  <title>Dose &lt;response&gt; &amp; "fit"</title>',
  '  <defs>',
  '    <clipPath id="plot-clip"><rect x="10" y="5.001" width="70.25" height="50"/></clipPath>',
  '  </defs>',
  '  <g id="layer-background">',
  '    <rect x="0" y="0" width="89" height="65.5" fill="#FFFFFF"/>',
  '  </g>',
  '  <g id="layer-data">',
  '    <circle cx="12.346" cy="20" r="0.8" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16" clip-path="url(#plot-clip)" data-role="point" data-seriesId="s&amp;1"/>',
  '    <circle cx="14" cy="21.5" r="0.8" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16" clip-path="url(#plot-clip)" data-role="point" data-seriesId="s&amp;1"/>',
  '    <circle cx="16" cy="23" r="0.8" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16" stroke-opacity="0.5" clip-path="url(#plot-clip)" data-role="point" data-seriesId="s2"/>',
  '    <circle cx="18" cy="24.001" r="0.8" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16" clip-path="url(#plot-clip)" data-role="point" data-seriesId="s&amp;1"/>',
  '    <circle cx="18" cy="24" r="0.8" fill="#111114"/>',
  '    <rect x="20" y="10" width="5" height="30" rx="0.5" ry="0.25" fill="none"/>',
  '    <rect id="bar &quot;1&quot;" x="26" y="12" width="5" height="28" fill="#D55E00" fill-opacity="0.35" stroke="#111114" stroke-width="0.353" stroke-linejoin="miter" data-groupId="g1" data-role="bar"/>',
  '    <line x1="10" y1="55" x2="80.25" y2="55" fill="none" stroke="#111114" stroke-width="0.353" stroke-linecap="square" data-axis="x" data-role="axis-line"/>',
  '    <line x1="10" y1="5" x2="10" y2="55" fill="none" stroke="#111114" stroke-width="0.353" stroke-linecap="square" data-axis="y" data-role="axis-line"/>',
  '    <line x1="10" y1="30" x2="80.25" y2="30" fill="none" stroke="#62626B" stroke-width="0.176" stroke-dasharray="2 1" stroke-linecap="butt" stroke-linejoin="round" opacity="0.5"/>',
  '    <line x1="10" y1="40" x2="80.25" y2="40" fill="none" stroke="#62626B" stroke-width="0.176" stroke-dasharray="2 1" stroke-linecap="butt" stroke-linejoin="round" opacity="0.75"/>',
  '    <polyline points="10,50 20,40.001 30,0" fill="none" stroke="#D55E00" stroke-width="0.25" stroke-linejoin="round" clip-path="url(#plot-clip)"/>',
  '    <polygon points="40,50 45,40 50,50" fill="#D55E00" fill-opacity="0.2"/>',
  '    <path id="fit" d="M10 50 L20 45.5 C25 40 30 20.125 40 15 Q50 12 60 11.112 Z" fill="none" stroke="url(#g&amp;1)" stroke-width="0" stroke-dasharray="0.5 1.25 3"/>',
  '    <text x="44.5" y="63" font-family="Arial, &quot;Helvetica Neue&quot;, sans-serif" font-size="2.822" fill="#111114" text-anchor="middle" data-role="axis-x-title">[Agonist] (µM) — Δ&lt;5 &amp; "n"=3</text>',
  '    <text id="y&amp;title" x="3" y="30" font-family="Times &#39;New&#39; Roman" font-size="2.469" font-weight="700" font-style="italic" fill="#333333" opacity="0.8" dominant-baseline="middle" transform="rotate(-90 3 30)">IC50\'s</text>',
  '    <image x="50" y="10" width="20" height="15" preserveAspectRatio="none" xlink:href="data:image/png;base64,AAAA" id="img 1" opacity="0.5" data-role="panel-image"/>',
  '    <g clip-path="url(#plot-clip)"><clipPath id="img-crop-2"><rect x="50" y="30" width="20" height="10"/></clipPath><filter id="img-levels-1" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="linear" slope="1.25" intercept="-0.125"/><feFuncG type="linear" slope="1.25" intercept="-0.125"/><feFuncB type="linear" slope="1.25" intercept="-0.125"/></feComponentTransfer></filter><g clip-path="url(#img-crop-2)"><image x="40" y="25" width="40" height="30" preserveAspectRatio="none" xlink:href="data:image/png;base64,BBBB" filter="url(#img-levels-1)"/></g></g>',
  '    <g id="legend" class="legend &quot;box&quot;" transform="translate(60 0)" clip-path="url(#plot-clip)" opacity="0.9" data-role="legend" data-x-mm="60">',
  '      <rect x="0" y="0" width="4" height="2" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16"/>',
  '      <circle cx="2" cy="5" r="0.8" fill="#0072B2" fill-opacity="0.9" stroke="#FFFFFF" stroke-width="0.16"/>',
  '      <text x="6" y="2" font-family="Arial, &quot;Helvetica Neue&quot;, sans-serif" font-size="2.117" fill="#111114">WT</text>',
  '    </g>',
  '  </g>',
  '</svg>',
  '',
];
