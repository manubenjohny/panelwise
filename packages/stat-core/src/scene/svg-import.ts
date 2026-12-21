/**
 * SVG diagram importer: converts SVG files written by Inkscape, Adobe Illustrator, BioRender,
 * Canvas X (and most other editors) into a resolution-independent `VectorDrawing`.
 *
 * Pure TypeScript — no DOM, no Node builtins. Everything (XML tokenizer, CSS cascade, path
 * grammar, colour parsing, image header readers) is implemented here so the importer runs the
 * same way in the browser, in a worker and in Node.
 *
 * Design notes
 * - The XML tokenizer is linear-time (`indexOf` driven, no backtracking regexes on document
 *   text), keeps huge attribute values (base64 images) as the original string slices and caps
 *   element nesting at `MAX_XML_DEPTH` so every recursive walk stays shallow.
 * - Everything that `VectorDrawing` can express stays vector: paths (arcs → cubic Béziers),
 *   text runs, embedded PNG/JPEG pictures, gradients, clip paths, group opacity, markers.
 * - Elements that cannot be expressed (filters, masks, pattern fills, GIF/WebP pictures) become
 *   placeholder images plus a `PendingRaster` holding a standalone, sanitised SVG fragment for
 *   just that element. The browser rasterises the fragment and calls `applyRasterFallbacks`.
 */

import type { PathCommand } from './types.js';
import { IDENTITY_MATRIX, applyMatrix2D, invertMatrix2D, multiplyMatrix2D } from './vector.js';
import type {
  Matrix2D,
  VectorClip,
  VectorDrawing,
  VectorGradientStop,
  VectorGroupItem,
  VectorImageItem,
  VectorItem,
  VectorPaint,
  VectorPathItem,
  VectorStroke,
  VectorTextItem,
} from './vector.js';
import { pushAll } from '../math/spread-safe.js';

// ============================================================================
// Public API types
// ============================================================================

export interface PendingRaster {
  /** Matches the `sourceId` of the placeholder `VectorImageItem` in the drawing. */
  placeholderId: string;
  /** Standalone, sanitised SVG document containing just that element (plus the defs it needs); viewBox = `bbox`. */
  svgFragment: string;
  /** Region to rasterise, in drawing user units (the drawing's root coordinate system). */
  bbox: { x: number; y: number; width: number; height: number };
  /** Human-readable reason, e.g. `<g id=shadow> uses filter feGaussianBlur`. */
  reason: string;
}

export interface ParsedSvgDiagram {
  drawing: VectorDrawing;
  pendingRasters: PendingRaster[];
}

export interface RasterFallbackResult {
  placeholderId: string;
  href: string;
  mimeType: 'image/png';
  pixelWidth: number;
  pixelHeight: number;
}

export interface SanitizedSvg {
  svg: string;
  removed: string[];
}

// ============================================================================
// Small utilities
// ============================================================================

const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

/** Deepest element nesting kept by the tokenizer; deeper content is dropped with a warning. */
const MAX_XML_DEPTH = 200;
/** Deepest render recursion (element nesting + `<use>` / marker instantiation). */
const MAX_RENDER_DEPTH = 240;
/** Total `<use>` instantiations per document (guards exponential `<use>` bombs). */
const MAX_USE_EXPANSIONS = 50_000;
/** Total characters produced by internal DTD entity expansion (guards "billion laughs"). */
const MAX_ENTITY_EXPANSION = 2_000_000;

/** Deduplicating message collector (`"msg (×3)"`). */
class NoteList {
  private readonly counts = new Map<string, number>();
  add(msg: string): void {
    this.counts.set(msg, (this.counts.get(msg) ?? 0) + 1);
  }
  list(): string[] {
    const out: string[] = [];
    for (const [m, n] of this.counts) out.push(n > 1 ? `${m} (×${n})` : m);
    return out;
  }
}

function shorten(s: string, max = 60): string {
  const t = s.slice(0, max + 40).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

function isWsCode(c: number): boolean {
  return c === 32 || c === 9 || c === 10 || c === 13 || c === 12;
}

function isAllWhitespace(s: string): boolean {
  for (let i = 0; i < s.length; i++) if (!isWsCode(s.charCodeAt(i))) return false;
  return true;
}

function escAttr(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;');
}

function escText(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Compact, deterministic number for generated SVG fragments. */
function num(n: number): string {
  if (!Number.isFinite(n)) return '0';
  const r = Math.round(n * 1e6) / 1e6;
  return Object.is(r, -0) ? '0' : String(r);
}

// ---------------------------------------------------------------- matrices

function isIdentity(m: Matrix2D): boolean {
  return (
    Math.abs(m[0] - 1) < 1e-12 &&
    Math.abs(m[1]) < 1e-12 &&
    Math.abs(m[2]) < 1e-12 &&
    Math.abs(m[3] - 1) < 1e-12 &&
    Math.abs(m[4]) < 1e-12 &&
    Math.abs(m[5]) < 1e-12
  );
}

function translateM(x: number, y: number): Matrix2D {
  return [1, 0, 0, 1, x, y];
}

function scaleM(sx: number, sy: number): Matrix2D {
  return [sx, 0, 0, sy, 0, 0];
}

function rotateM(deg: number): Matrix2D {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
}

function mul(...ms: Matrix2D[]): Matrix2D {
  let m: Matrix2D = [...IDENTITY_MATRIX] as Matrix2D;
  for (const x of ms) m = multiplyMatrix2D(m, x);
  return m;
}

/** Combine a parent transform with an optional child transform. */
function composeOpt(parent: Matrix2D, child: Matrix2D | undefined): Matrix2D {
  return child ? multiplyMatrix2D(parent, child) : parent;
}

function matrixScale(m: Matrix2D): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

// ---------------------------------------------------------------- bounding boxes

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function emptyBox(): Box {
  return { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
}

function boxValid(b: Box): boolean {
  return b.x0 <= b.x1 && b.y0 <= b.y1 && Number.isFinite(b.x0) && Number.isFinite(b.y1);
}

function addPt(b: Box, x: number, y: number): void {
  if (x < b.x0) b.x0 = x;
  if (x > b.x1) b.x1 = x;
  if (y < b.y0) b.y0 = y;
  if (y > b.y1) b.y1 = y;
}

function addTransformedRect(b: Box, m: Matrix2D, x0: number, y0: number, x1: number, y1: number): void {
  for (const [x, y] of [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ] as const) {
    const p = applyMatrix2D(m, x, y);
    addPt(b, p[0], p[1]);
  }
}

function cubicAxisExtrema(p0: number, p1: number, p2: number, p3: number, out: number[]): void {
  const a = p3 - 3 * p2 + 3 * p1 - p0;
  const b = 2 * (p2 - 2 * p1 + p0);
  const c = p1 - p0;
  if (Math.abs(a) < 1e-12) {
    if (Math.abs(b) > 1e-12) {
      const t = -c / b;
      if (t > 0 && t < 1) out.push(t);
    }
    return;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return;
  const sq = Math.sqrt(disc);
  for (const t of [(-b + sq) / (2 * a), (-b - sq) / (2 * a)]) if (t > 0 && t < 1) out.push(t);
}

/** Exact bounding box of path commands (curve extrema included), after mapping through `m`. */
function addCommandsToBox(b: Box, cmds: readonly PathCommand[], m: Matrix2D | null): void {
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  const ts: number[] = [];
  const map = (x: number, y: number): [number, number] => (m ? applyMatrix2D(m, x, y) : [x, y]);
  for (const c of cmds) {
    switch (c.op) {
      case 'M': {
        [cx, cy] = map(c.x, c.y);
        sx = cx;
        sy = cy;
        addPt(b, cx, cy);
        break;
      }
      case 'L': {
        [cx, cy] = map(c.x, c.y);
        addPt(b, cx, cy);
        break;
      }
      case 'C': {
        const [x1, y1] = map(c.x1, c.y1);
        const [x2, y2] = map(c.x2, c.y2);
        const [x3, y3] = map(c.x, c.y);
        addPt(b, x3, y3);
        ts.length = 0;
        cubicAxisExtrema(cx, x1, x2, x3, ts);
        cubicAxisExtrema(cy, y1, y2, y3, ts);
        for (const t of ts) {
          const u = 1 - t;
          const w0 = u * u * u;
          const w1 = 3 * u * u * t;
          const w2 = 3 * u * t * t;
          const w3 = t * t * t;
          addPt(b, w0 * cx + w1 * x1 + w2 * x2 + w3 * x3, w0 * cy + w1 * y1 + w2 * y2 + w3 * y3);
        }
        cx = x3;
        cy = y3;
        break;
      }
      case 'Q': {
        const [x1, y1] = map(c.x1, c.y1);
        const [x2, y2] = map(c.x, c.y);
        addPt(b, x2, y2);
        for (const [p0, p1, p2] of [
          [cx, x1, x2],
          [cy, y1, y2],
        ] as const) {
          const den = p0 - 2 * p1 + p2;
          if (Math.abs(den) > 1e-12) {
            const t = (p0 - p1) / den;
            if (t > 0 && t < 1) {
              const u = 1 - t;
              addPt(
                b,
                u * u * cx + 2 * u * t * x1 + t * t * x2,
                u * u * cy + 2 * u * t * y1 + t * t * y2,
              );
            }
          }
        }
        cx = x2;
        cy = y2;
        break;
      }
      case 'Z':
        cx = sx;
        cy = sy;
        break;
    }
  }
}

function commandsBox(cmds: readonly PathCommand[]): Box {
  const b = emptyBox();
  addCommandsToBox(b, cmds, null);
  return b;
}

// ---------------------------------------------------------------- text metrics

/** Helvetica / Arial advance widths (1/1000 em) for ASCII 32–126. */
const HELVETICA_WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

function charAdvance(code: number): number {
  if (code >= 32 && code <= 126) return HELVETICA_WIDTHS[code - 32];
  if (code >= 0x2e80) return 1000;
  return 580;
}

/** Estimated advance width of `text` (no font metrics are available headlessly). */
function estimateTextWidth(text: string, fontSize: number, bold: boolean): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) w += charAdvance(text.charCodeAt(i));
  return (w / 1000) * fontSize * (bold ? 1.06 : 1);
}

function textItemBox(t: VectorTextItem): Box {
  const w = estimateTextWidth(t.text, t.fontSize, t.fontWeight === 'bold');
  const x0 = t.anchor === 'middle' ? t.x - w / 2 : t.anchor === 'end' ? t.x - w : t.x;
  return { x0, y0: t.y - t.fontSize * 0.8, x1: x0 + w, y1: t.y + t.fontSize * 0.22 };
}

/** Bounding box of items mapped through `m`; strokes expand the box when `withStroke`. */
function addItemsToBox(b: Box, items: readonly VectorItem[], m: Matrix2D, withStroke: boolean, depth = 0): void {
  if (depth > MAX_RENDER_DEPTH + 20) return;
  for (const it of items) {
    const im = composeOpt(m, it.transform);
    switch (it.type) {
      case 'path': {
        if (withStroke && it.stroke && it.stroke.width > 0) {
          const pb = emptyBox();
          addCommandsToBox(pb, it.commands, im);
          if (boxValid(pb)) {
            const pad = (it.stroke.width / 2) * matrixScale(im) * (it.stroke.lineJoin === 'miter' || it.stroke.lineCap === 'square' ? 1.42 : 1);
            addPt(b, pb.x0 - pad, pb.y0 - pad);
            addPt(b, pb.x1 + pad, pb.y1 + pad);
          }
        } else {
          addCommandsToBox(b, it.commands, im);
        }
        break;
      }
      case 'text': {
        const tb = textItemBox(it);
        addTransformedRect(b, im, tb.x0, tb.y0, tb.x1, tb.y1);
        break;
      }
      case 'image':
        addTransformedRect(b, im, it.x, it.y, it.x + it.width, it.y + it.height);
        break;
      case 'group': {
        if (it.clip) {
          const inner = emptyBox();
          addItemsToBox(inner, it.items, im, withStroke, depth + 1);
          const cb = emptyBox();
          addCommandsToBox(cb, it.clip.commands, composeOpt(im, it.clip.transform));
          if (boxValid(inner) && boxValid(cb)) {
            const x0 = Math.max(inner.x0, cb.x0);
            const y0 = Math.max(inner.y0, cb.y0);
            const x1 = Math.min(inner.x1, cb.x1);
            const y1 = Math.min(inner.y1, cb.y1);
            if (x0 <= x1 && y0 <= y1) {
              addPt(b, x0, y0);
              addPt(b, x1, y1);
            }
          }
        } else {
          addItemsToBox(b, it.items, im, withStroke, depth + 1);
        }
        break;
      }
    }
  }
}

// ============================================================================
// XML tokenizer
// ============================================================================

interface XmlElement {
  /** Qualified name as written (`svg:path`, `sodipodi:namedview`). */
  name: string;
  local: string;
  prefix: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  parent: XmlElement | null;
  /** True for elements in the SVG namespace (set after parsing). */
  svg: boolean;
  /** Cached class list. */
  cls?: string[];
}

interface XmlText {
  text: string;
}

type XmlNode = XmlElement | XmlText;

function isEl(n: XmlNode): n is XmlElement {
  return (n as XmlElement).name !== undefined;
}

function newElement(name: string, parent: XmlElement | null, attrs: Record<string, string>): XmlElement {
  const colon = name.indexOf(':');
  return {
    name,
    local: colon === -1 ? name : name.slice(colon + 1),
    prefix: colon === -1 ? '' : name.slice(0, colon),
    attrs,
    children: [],
    parent,
    svg: true,
  };
}

/** Elements whose whitespace-only text content must be kept. */
const TEXT_PARENTS = new Set([
  'text',
  'tspan',
  'textPath',
  'tref',
  'a',
  'altGlyph',
  'style',
  'title',
  'desc',
  'flowRoot',
  'flowPara',
  'flowSpan',
  'flowDiv',
  'flowLine',
]);

const XML_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

/** A few HTML entities that sometimes leak into hand-edited SVG (not valid XML, but harmless). */
const HTML_ENTITIES = new Map<string, string>([
  ['nbsp', '\u00a0'],
  ['deg', '\u00b0'],
  ['micro', '\u00b5'],
  ['plusmn', '\u00b1'],
  ['times', '\u00d7'],
  ['divide', '\u00f7'],
  ['copy', '\u00a9'],
  ['reg', '\u00ae'],
  ['middot', '\u00b7'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['hellip', '\u2026'],
  ['minus', '\u2212'],
  ['le', '\u2264'],
  ['ge', '\u2265'],
  ['ne', '\u2260'],
  ['asymp', '\u2248'],
  ['infin', '\u221e'],
  ['larr', '\u2190'],
  ['rarr', '\u2192'],
  ['uarr', '\u2191'],
  ['darr', '\u2193'],
  ['harr', '\u2194'],
  ['sup2', '\u00b2'],
  ['sup3', '\u00b3'],
  ['frac12', '\u00bd'],
  ['bull', '\u2022'],
  ['prime', '\u2032'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['thinsp', '\u2009'],
  ['ensp', '\u2002'],
  ['emsp', '\u2003'],
  ['alpha', '\u03b1'],
  ['beta', '\u03b2'],
  ['gamma', '\u03b3'],
  ['delta', '\u03b4'],
  ['epsilon', '\u03b5'],
  ['zeta', '\u03b6'],
  ['eta', '\u03b7'],
  ['theta', '\u03b8'],
  ['kappa', '\u03ba'],
  ['lambda', '\u03bb'],
  ['mu', '\u03bc'],
  ['nu', '\u03bd'],
  ['xi', '\u03be'],
  ['pi', '\u03c0'],
  ['rho', '\u03c1'],
  ['sigma', '\u03c3'],
  ['tau', '\u03c4'],
  ['phi', '\u03c6'],
  ['chi', '\u03c7'],
  ['psi', '\u03c8'],
  ['omega', '\u03c9'],
  ['Gamma', '\u0393'],
  ['Delta', '\u0394'],
  ['Theta', '\u0398'],
  ['Lambda', '\u039b'],
  ['Pi', '\u03a0'],
  ['Sigma', '\u03a3'],
  ['Phi', '\u03a6'],
  ['Psi', '\u03a8'],
  ['Omega', '\u03a9'],
]);

interface EntityBudget {
  left: number;
  exhausted: boolean;
}

function decodeEntities(s: string, entities: Map<string, string>, budget: EntityBudget, depth: number): string {
  let k = s.indexOf('&');
  if (k === -1) return s;
  let out = '';
  let last = 0;
  while (k !== -1) {
    const semi = s.indexOf(';', k + 1);
    if (semi === -1) break;
    if (semi - k > 48) {
      k = s.indexOf('&', k + 1);
      continue;
    }
    const ent = s.slice(k + 1, semi);
    let rep: string | undefined;
    if (ent.charCodeAt(0) === 35) {
      const hex = ent.charCodeAt(1) === 120 || ent.charCodeAt(1) === 88;
      const digits = hex ? ent.slice(2) : ent.slice(1);
      if (digits && (hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) {
        const code = parseInt(digits, hex ? 16 : 10);
        if (code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) rep = String.fromCodePoint(code);
      }
    } else if (/^[A-Za-z_:][\w.:-]*$/.test(ent)) {
      rep = XML_ENTITIES.get(ent);
      if (rep === undefined) {
        const v = entities.get(ent);
        if (v !== undefined) {
          if (depth < 6 && budget.left > 0) {
            rep = v.indexOf('&') !== -1 ? decodeEntities(v, entities, budget, depth + 1) : v;
            budget.left -= rep.length;
          } else {
            budget.exhausted = true;
            rep = '';
          }
        }
      }
      if (rep === undefined) rep = HTML_ENTITIES.get(ent);
    }
    if (rep !== undefined) {
      out += s.slice(last, k) + rep;
      last = semi + 1;
      k = s.indexOf('&', last);
    } else {
      k = s.indexOf('&', k + 1);
    }
  }
  return last === 0 ? s : out + s.slice(last);
}

interface ParsedXml {
  doc: XmlElement;
  comments: string[];
  entities: Map<string, string>;
  processingInstructions: string[];
  truncatedElements: number;
  entityBudgetExhausted: boolean;
}

function isNameStartCode(c: number): boolean {
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 58 || c >= 0xc0;
}

function isNameCode(c: number): boolean {
  return isNameStartCode(c) || (c >= 48 && c <= 57) || c === 45 || c === 46 || c === 0xb7;
}

function parseEntityDeclarations(subset: string, entities: Map<string, string>): void {
  let k = subset.indexOf('<!ENTITY');
  while (k !== -1 && entities.size < 1000) {
    let j = k + 8;
    while (j < subset.length && isWsCode(subset.charCodeAt(j))) j++;
    if (subset.charCodeAt(j) === 37) {
      // Parameter entity — not expanded.
      k = subset.indexOf('<!ENTITY', j);
      continue;
    }
    const ns = j;
    while (j < subset.length && isNameCode(subset.charCodeAt(j))) j++;
    const name = subset.slice(ns, j);
    while (j < subset.length && isWsCode(subset.charCodeAt(j))) j++;
    const q = subset.charCodeAt(j);
    if (name && (q === 34 || q === 39)) {
      const e = subset.indexOf(q === 34 ? '"' : "'", j + 1);
      if (e !== -1) {
        if (!entities.has(name)) entities.set(name, subset.slice(j + 1, e));
        j = e + 1;
      }
    }
    // SYSTEM / PUBLIC (external) entities are never resolved.
    k = subset.indexOf('<!ENTITY', j);
  }
}

function parseDoctype(src: string, i: number, entities: Map<string, string>): number {
  const n = src.length;
  let j = i + 9;
  let quote = 0;
  while (j < n) {
    const c = src.charCodeAt(j);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 91) break;
    else if (c === 62) return j + 1;
    j++;
  }
  if (j >= n) return n;
  const subStart = j + 1;
  j = subStart;
  quote = 0;
  while (j < n) {
    const c = src.charCodeAt(j);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 60 && src.startsWith('<!--', j)) {
      const e = src.indexOf('-->', j + 4);
      j = e === -1 ? n : e + 3;
      continue;
    } else if (c === 93) break;
    j++;
  }
  parseEntityDeclarations(src.slice(subStart, Math.min(j, n)), entities);
  const e = src.indexOf('>', j);
  return e === -1 ? n : e + 1;
}

/** Skip the raw content of `<script>` (so `<` inside scripts cannot derail the tokenizer). */
function skipRawElement(src: string, from: number, tag: string): number {
  let k = from;
  for (;;) {
    const lt = src.indexOf('</', k);
    if (lt === -1) return src.length;
    if (src.slice(lt + 2, lt + 2 + tag.length).toLowerCase() === tag) {
      const gt = src.indexOf('>', lt);
      return gt === -1 ? src.length : gt + 1;
    }
    k = lt + 2;
  }
}

/**
 * Lenient, linear-time XML parser. Tolerates unclosed / mismatched tags, unquoted attribute
 * values, stray `<`, HTML entities; resolves internal DTD general entities (with an expansion
 * budget); never fetches anything.
 */
function parseXml(src: string): ParsedXml {
  const doc = newElement('#document', null, Object.create(null) as Record<string, string>);
  const entities = new Map<string, string>();
  const comments: string[] = [];
  const pis: string[] = [];
  const stack: XmlElement[] = [doc];
  const budget: EntityBudget = { left: MAX_ENTITY_EXPANSION, exhausted: false };
  let skip = 0;
  let truncated = 0;
  const n = src.length;
  let i = src.charCodeAt(0) === 0xfeff ? 1 : 0;

  const pushText = (raw: string, decode: boolean): void => {
    if (skip > 0) return;
    const parent = stack[stack.length - 1];
    if (parent === doc) return;
    if (!TEXT_PARENTS.has(parent.local) && isAllWhitespace(raw)) return;
    parent.children.push({ text: decode ? decodeEntities(raw, entities, budget, 0) : raw });
  };

  while (i < n) {
    const lt = src.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) pushText(src.slice(i, textEnd), true);
    if (lt === -1) break;
    i = lt;
    const c1 = src.charCodeAt(i + 1);
    if (c1 === 33) {
      // '<!'
      if (src.startsWith('<!--', i)) {
        const e = src.indexOf('-->', i + 4);
        const stop = e === -1 ? n : e;
        if (comments.length < 64) comments.push(src.slice(i + 4, Math.min(stop, i + 4 + 2000)));
        i = stop + 3;
        continue;
      }
      if (src.startsWith('<![CDATA[', i)) {
        const e = src.indexOf(']]>', i + 9);
        const stop = e === -1 ? n : e;
        pushText(src.slice(i + 9, stop), false);
        i = stop + 3;
        continue;
      }
      if (src.slice(i, i + 9).toUpperCase() === '<!DOCTYPE') {
        i = parseDoctype(src, i, entities);
        continue;
      }
      const e = src.indexOf('>', i + 2);
      i = e === -1 ? n : e + 1;
      continue;
    }
    if (c1 === 63) {
      // '<?' processing instruction
      const e = src.indexOf('?>', i + 2);
      const stop = e === -1 ? n : e;
      if (pis.length < 32) pis.push(src.slice(i + 2, Math.min(stop, i + 202)));
      i = stop + 2;
      continue;
    }
    if (c1 === 47) {
      // '</name>'
      const e = src.indexOf('>', i + 2);
      const stop = e === -1 ? n : e;
      const name = src.slice(i + 2, stop).trim();
      i = stop + 1;
      if (skip > 0) {
        skip--;
        continue;
      }
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    if (!isNameStartCode(c1)) {
      pushText('<', false);
      i++;
      continue;
    }
    let j = i + 1;
    while (j < n && isNameCode(src.charCodeAt(j))) j++;
    const name = src.slice(i + 1, j);
    const attrs = Object.create(null) as Record<string, string>;
    let selfClose = false;
    while (j < n) {
      const c = src.charCodeAt(j);
      if (c === 62) {
        j++;
        break;
      }
      if (c === 47) {
        if (src.charCodeAt(j + 1) === 62) {
          selfClose = true;
          j += 2;
          break;
        }
        j++;
        continue;
      }
      if (c === 60) break; // malformed: a new tag starts before '>'
      if (c <= 32) {
        j++;
        continue;
      }
      const ns = j;
      while (j < n) {
        const d = src.charCodeAt(j);
        if (d <= 32 || d === 61 || d === 62 || d === 47 || d === 60) break;
        j++;
      }
      if (j === ns) {
        j++;
        continue;
      }
      const an = src.slice(ns, j);
      while (j < n && src.charCodeAt(j) <= 32) j++;
      let value = '';
      if (src.charCodeAt(j) === 61) {
        j++;
        while (j < n && src.charCodeAt(j) <= 32) j++;
        const q = src.charCodeAt(j);
        if (q === 34 || q === 39) {
          const e = src.indexOf(q === 34 ? '"' : "'", j + 1);
          const stop = e === -1 ? n : e;
          value = src.slice(j + 1, stop);
          j = stop + 1;
        } else {
          const vs = j;
          while (j < n) {
            const d = src.charCodeAt(j);
            if (d <= 32 || d === 62) break;
            j++;
          }
          value = src.slice(vs, j);
        }
        if (value.indexOf('&') !== -1) value = decodeEntities(value, entities, budget, 0);
      }
      if (!(an in attrs)) attrs[an] = value;
    }
    i = j;
    const colon = name.indexOf(':');
    const lowerLocal = (colon === -1 ? name : name.slice(colon + 1)).toLowerCase();
    let rawSkipped = false;
    if (!selfClose && lowerLocal === 'script') {
      i = skipRawElement(src, i, name.toLowerCase());
      rawSkipped = true;
    }
    if (skip > 0) {
      if (!selfClose && !rawSkipped) skip++;
      continue;
    }
    const parent = stack[stack.length - 1];
    if (stack.length > MAX_XML_DEPTH) {
      truncated++;
      if (!selfClose && !rawSkipped) skip = 1;
      continue;
    }
    const el = newElement(name, parent, attrs);
    parent.children.push(el);
    if (!selfClose && !rawSkipped) stack.push(el);
  }
  return {
    doc,
    comments,
    entities,
    processingInstructions: pis,
    truncatedElements: truncated,
    entityBudgetExhausted: budget.exhausted,
  };
}

/** Iterative pre-order walk (no recursion). */
function walkElements(root: XmlElement, visit: (el: XmlElement) => boolean | void): void {
  const stack: XmlElement[] = [root];
  while (stack.length) {
    const el = stack.pop() as XmlElement;
    if (visit(el) === false) continue;
    for (let k = el.children.length - 1; k >= 0; k--) {
      const c = el.children[k];
      if (isEl(c)) stack.push(c);
    }
  }
}

/** Namespace prefixes declared anywhere in the document (`xmlns:p="uri"`). */
function collectNamespaces(doc: XmlElement): Map<string, string> {
  const ns = new Map<string, string>();
  walkElements(doc, (el) => {
    for (const k in el.attrs) {
      if (k === 'xmlns') {
        if (!ns.has('')) ns.set('', el.attrs[k]);
      } else if (k.startsWith('xmlns:')) {
        const p = k.slice(6);
        if (!ns.has(p)) ns.set(p, el.attrs[k]);
      }
    }
  });
  return ns;
}

function markSvgElements(doc: XmlElement, ns: Map<string, string>): void {
  walkElements(doc, (el) => {
    el.svg = el.prefix === '' ? true : ns.get(el.prefix) === SVG_NS;
  });
}

function findSvgRoot(doc: XmlElement): XmlElement | null {
  let found: XmlElement | null = null;
  walkElements(doc, (el) => {
    if (found) return false;
    if (el !== doc && el.local === 'svg' && el.svg) {
      found = el;
      return false;
    }
    return true;
  });
  return found;
}

function getHref(el: XmlElement): string | undefined {
  const a = el.attrs;
  if (a.href !== undefined) return a.href.trim();
  if (a['xlink:href'] !== undefined) return a['xlink:href'].trim();
  for (const k in a) if (k.endsWith(':href')) return a[k].trim();
  return undefined;
}

function isDescendantOrSelf(node: XmlElement, ancestor: XmlElement): boolean {
  for (let p: XmlElement | null = node; p; p = p.parent) if (p === ancestor) return true;
  return false;
}

function describeElement(el: XmlElement): string {
  const id = el.attrs.id ?? el.attrs['inkscape:label'];
  return id ? `<${el.local} id=${shorten(id, 40)}>` : `<${el.local}>`;
}

function sourceIdOf(el: XmlElement): string | undefined {
  const id = el.attrs.id || el.attrs['inkscape:label'];
  return id ? id : undefined;
}

// ============================================================================
// Sanitisation
// ============================================================================

const BLOCKED_ELEMENTS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'frame',
  'frameset',
  'embed',
  'object',
  'applet',
  'handler',
  'listener',
  'base',
  'link',
  'meta',
  'animate',
  'animatemotion',
  'animatetransform',
  'animatecolor',
  'set',
  'discard',
  'audio',
  'video',
  'canvas',
  'noscript',
  'portal',
]);

const ALLOWED_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp)[;,]/i;

function isAllowedReference(v: string): boolean {
  const t = v.slice(0, 64).trim();
  if (t.startsWith('#')) return true;
  return ALLOWED_DATA_IMAGE.test(t);
}

function hasScriptScheme(v: string): boolean {
  const colon = v.indexOf(':');
  if (colon === -1 || colon > 4096) return false;
  const head = (v.length > 4096 ? v.slice(0, 4096) : v).replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
  return head.includes('javascript:') || head.includes('vbscript:') || head.includes('data:text/html');
}

/** Neutralise external `@import`, `url(…)` targets and script-ish CSS in a style sheet / style attribute. */
function sanitizeCss(css: string, removed: NoteList): string {
  let out = css;
  let lower = out.toLowerCase();
  if (lower.includes('@import')) {
    let res = '';
    let k = 0;
    for (;;) {
      const at = lower.indexOf('@import', k);
      if (at === -1) break;
      let end = out.indexOf(';', at);
      const nl = out.indexOf('\n', at);
      if (end === -1 || (nl !== -1 && nl < end)) end = nl === -1 ? out.length - 1 : nl;
      res += out.slice(k, at);
      removed.add(`CSS @import ${shorten(out.slice(at + 7, end), 50)}`);
      k = end + 1;
    }
    out = res + out.slice(k);
    lower = out.toLowerCase();
  }
  if (lower.includes('url(')) {
    let res = '';
    let k = 0;
    for (;;) {
      const at = lower.indexOf('url(', k);
      if (at === -1) break;
      let j = at + 4;
      while (j < out.length && isWsCode(out.charCodeAt(j))) j++;
      const q = out.charCodeAt(j);
      let close: number;
      if (q === 34 || q === 39) {
        const qe = out.indexOf(q === 34 ? '"' : "'", j + 1);
        close = qe === -1 ? -1 : out.indexOf(')', qe);
      } else close = out.indexOf(')', j);
      if (close === -1) close = out.length - 1;
      const inner = out
        .slice(at + 4, close)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (isAllowedReference(inner)) {
        res += out.slice(k, close + 1);
      } else {
        res += out.slice(k, at) + 'none';
        removed.add(`external CSS url(${shorten(inner, 50)})`);
      }
      k = close + 1;
    }
    out = res + out.slice(k);
    lower = out.toLowerCase();
  }
  if (/expression\s*\(|behavior\s*:|-moz-binding\s*:|javascript:/.test(lower)) {
    out = out.replace(/expression\s*\(/gi, 'x-blocked(').replace(/(behavior|-moz-binding)\s*:/gi, 'x-blocked:').replace(/javascript:/gi, 'x-blocked:');
    removed.add('script-like CSS');
  }
  return out;
}

function sanitizeAttributes(el: XmlElement, removed: NoteList): void {
  for (const name of Object.keys(el.attrs)) {
    const v = el.attrs[name];
    const lname = name.toLowerCase();
    const local = lname.slice(lname.indexOf(':') + 1);
    if (local.startsWith('on')) {
      delete el.attrs[name];
      removed.add(`event handler attribute ${name}`);
      continue;
    }
    if (lname === 'xml:base') {
      delete el.attrs[name];
      removed.add('xml:base attribute');
      continue;
    }
    if (local === 'href' || lname === 'src') {
      if (!isAllowedReference(v)) {
        delete el.attrs[name];
        removed.add(`external reference "${shorten(v, 50)}" on <${el.local}>`);
      }
      continue;
    }
    if (hasScriptScheme(v)) {
      delete el.attrs[name];
      removed.add(`script URL in ${name} on <${el.local}>`);
      continue;
    }
    if (lname === 'style' || v.indexOf('url(') !== -1 || /url\s*\(/i.test(v.slice(0, 256))) {
      const r = sanitizeCss(v, removed);
      if (r !== v) el.attrs[name] = r;
    }
  }
}

/** Remove dangerous elements / attributes from the parsed tree in place. */
function sanitizeTree(doc: XmlElement, removed: NoteList): void {
  const stack: XmlElement[] = [doc];
  while (stack.length) {
    const el = stack.pop() as XmlElement;
    const kids = el.children;
    let w = 0;
    for (let r = 0; r < kids.length; r++) {
      const ch = kids[r];
      if (isEl(ch)) {
        const l = ch.local.toLowerCase();
        if (BLOCKED_ELEMENTS.has(l)) {
          // Illustrator's <switch><foreignObject requiredExtensions="…AdobeIllustrator…"> is a
          // private-data stub that viewers skip anyway; do not report it as unsafe content.
          if (!(l === 'foreignobject' && /adobe/i.test(ch.attrs.requiredExtensions ?? ''))) removed.add(`<${ch.local}> element`);
          continue;
        }
        sanitizeAttributes(ch, removed);
        if (l === 'style') {
          for (const t of ch.children) if (!isEl(t)) t.text = sanitizeCss(t.text, removed);
        }
        stack.push(ch);
      }
      kids[w++] = ch;
    }
    kids.length = w;
  }
}

interface SerializeOptions {
  /** Prefixes that may be written (declared in the document, plus xml / xmlns). */
  declared: Set<string>;
}

function serializeElement(el: XmlElement, out: string[], opts: SerializeOptions, extraRootAttrs: string, depth: number): void {
  if (el.prefix && !opts.declared.has(el.prefix)) return;
  out.push('<', el.name);
  if (extraRootAttrs) out.push(extraRootAttrs);
  for (const k in el.attrs) {
    const colon = k.indexOf(':');
    if (colon !== -1) {
      const p = k.slice(0, colon);
      if (p !== 'xmlns' && p !== 'xml' && !opts.declared.has(p)) continue;
    }
    out.push(' ', k, '="', escAttr(el.attrs[k]), '"');
  }
  if (!el.children.length) {
    out.push('/>');
    return;
  }
  out.push('>');
  for (const c of el.children) {
    if (isEl(c)) {
      if (depth < MAX_XML_DEPTH + 5) serializeElement(c, out, opts, '', depth + 1);
    } else out.push(escText(c.text));
  }
  out.push('</', el.name, '>');
}

/**
 * Strip scripts, event handlers, external references and other active content from an SVG
 * document. Robust to malformed markup (the output is re-serialised from a lenient parse, so it
 * is always well-formed XML). Comments, the DOCTYPE and processing instructions are dropped;
 * internal entities are expanded.
 */
export function sanitizeSvg(svgText: string): SanitizedSvg {
  const parsed = parseXml(svgText);
  const removed = new NoteList();
  for (const pi of parsed.processingInstructions) {
    if (!/^xml\s/i.test(pi) && pi.trim().toLowerCase() !== 'xml') removed.add(`processing instruction <?${shorten(pi, 30)}?>`);
  }
  if (parsed.truncatedElements) removed.add(`${parsed.truncatedElements} elements nested deeper than ${MAX_XML_DEPTH} levels`);
  if (parsed.entityBudgetExhausted) removed.add('excessive entity expansion');
  sanitizeTree(parsed.doc, removed);
  const ns = collectNamespaces(parsed.doc);
  markSvgElements(parsed.doc, ns);
  const root = findSvgRoot(parsed.doc) ?? (parsed.doc.children.find(isEl) as XmlElement | undefined) ?? null;
  if (!root) return { svg: '', removed: removed.list() };
  const declared = new Set<string>(['xml', 'xmlns']);
  for (const p of ns.keys()) if (p) declared.add(p);
  let extra = '';
  if (root.attrs.xmlns === undefined) extra += ` xmlns="${SVG_NS}"`;
  if (root.attrs['xmlns:xlink'] === undefined && !ns.has('xlink')) extra += ` xmlns:xlink="${XLINK_NS}"`;
  declared.add('xlink');
  const out: string[] = [];
  serializeElement(root, out, { declared }, extra, 0);
  return { svg: out.join(''), removed: removed.list() };
}

// ============================================================================
// CSS
// ============================================================================

interface Decl {
  prop: string;
  value: string;
  important: boolean;
}

interface SimpleSelector {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: Array<{ name: string; op: '' | '=' | '~='; value: string }>;
  root: boolean;
}

interface ComplexSelector {
  parts: SimpleSelector[];
  /** Combinator between parts[i] and parts[i + 1]. */
  combs: Array<' ' | '>'>;
  spec: number;
}

interface CssRule {
  sel: ComplexSelector;
  decls: Decl[];
  order: number;
}

function stripCssComments(css: string): string {
  if (css.indexOf('/*') === -1) return css;
  let out = '';
  let k = 0;
  for (;;) {
    const s = css.indexOf('/*', k);
    if (s === -1) break;
    const e = css.indexOf('*/', s + 2);
    out += css.slice(k, s) + ' ';
    if (e === -1) return out;
    k = e + 2;
  }
  return out + css.slice(k);
}

/** Split `a:b; c:url(data:x;y)` respecting quotes and parentheses. */
function parseDeclarations(body: string): Decl[] {
  const out: Decl[] = [];
  let depth = 0;
  let quote = 0;
  let start = 0;
  const flush = (end: number): void => {
    const part = body.slice(start, end);
    const colon = part.indexOf(':');
    if (colon <= 0) return;
    const prop = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    let important = false;
    const bang = value.lastIndexOf('!');
    if (bang !== -1 && /^!\s*important$/i.test(value.slice(bang))) {
      important = true;
      value = value.slice(0, bang).trim();
    }
    if (prop && value) out.push({ prop, value, important });
  };
  for (let i = 0; i < body.length; i++) {
    const c = body.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 40) depth++;
    else if (c === 41) depth = Math.max(0, depth - 1);
    else if (c === 59 && depth === 0) {
      flush(i);
      start = i + 1;
    }
  }
  flush(body.length);
  return out;
}

function findBlockEnd(css: string, open: number): number {
  let depth = 0;
  let quote = 0;
  for (let i = open; i < css.length; i++) {
    const c = css.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 123) depth++;
    else if (c === 125) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return css.length;
}

function isIdentCode(c: number): boolean {
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95 || c >= 0x80;
}

function readIdent(s: string, i: number): [string, number] {
  let j = i;
  let out = '';
  while (j < s.length) {
    const c = s.charCodeAt(j);
    if (c === 92 && j + 1 < s.length) {
      out += s[j + 1];
      j += 2;
      continue;
    }
    if (!isIdentCode(c)) break;
    out += s[j];
    j++;
  }
  return [out, j];
}

function compileSelector(src: string): ComplexSelector | null {
  const s = src.trim();
  if (!s) return null;
  const parts: SimpleSelector[] = [];
  const combs: Array<' ' | '>'> = [];
  let pendingComb: ' ' | '>' | null = null;
  let i = 0;
  const n = s.length;
  while (i < n) {
    let sawWs = false;
    while (i < n && isWsCode(s.charCodeAt(i))) {
      i++;
      sawWs = true;
    }
    if (i >= n) break;
    const ch = s[i];
    if (ch === '>' || ch === '+' || ch === '~') {
      if (ch !== '>' || parts.length === 0) return null;
      pendingComb = '>';
      i++;
      continue;
    }
    if (parts.length > 0) {
      if (!pendingComb && !sawWs) return null;
      combs.push(pendingComb ?? ' ');
    }
    pendingComb = null;
    const simple: SimpleSelector = { tag: null, id: null, classes: [], attrs: [], root: false };
    while (i < n) {
      const c = s[i];
      if (isWsCode(s.charCodeAt(i)) || c === '>' || c === '+' || c === '~') break;
      if (c === '*') {
        i++;
        continue;
      }
      if (c === '#') {
        const [id, j] = readIdent(s, i + 1);
        if (!id) return null;
        simple.id = id;
        i = j;
        continue;
      }
      if (c === '.') {
        const [cl, j] = readIdent(s, i + 1);
        if (!cl) return null;
        simple.classes.push(cl);
        i = j;
        continue;
      }
      if (c === '[') {
        const close = s.indexOf(']', i);
        if (close === -1) return null;
        const inner = s.slice(i + 1, close).trim();
        const m = /^([\w:-]+)\s*(?:(~?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?$/.exec(inner);
        if (!m) return null;
        simple.attrs.push({ name: m[1], op: (m[2] as '=' | '~=' | undefined) ?? '', value: m[3] ?? m[4] ?? m[5] ?? '' });
        i = close + 1;
        continue;
      }
      if (c === ':') {
        const [pseudo, j] = readIdent(s, s[i + 1] === ':' ? i + 2 : i + 1);
        if (pseudo.toLowerCase() !== 'root') return null;
        simple.root = true;
        i = j;
        continue;
      }
      if (isIdentCode(s.charCodeAt(i))) {
        let [tag, j] = readIdent(s, i);
        if (s[j] === '|') {
          // namespace-qualified type selector `svg|rect`
          [tag, j] = readIdent(s, j + 1);
        }
        simple.tag = tag;
        i = j;
        continue;
      }
      return null;
    }
    parts.push(simple);
    if (parts.length > 12) return null;
  }
  if (!parts.length || pendingComb || combs.length !== parts.length - 1) return null;
  let ids = 0;
  let classes = 0;
  let tags = 0;
  for (const p of parts) {
    if (p.id) ids++;
    classes += p.classes.length + p.attrs.length + (p.root ? 1 : 0);
    if (p.tag) tags++;
  }
  return { parts, combs, spec: ids * 10000 + classes * 100 + tags };
}

function splitTopLevel(s: string, sep: number): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (quote) {
      if (c === quote) quote = 0;
    } else if (c === 34 || c === 39) quote = c;
    else if (c === 40 || c === 91) depth++;
    else if (c === 41 || c === 93) depth = Math.max(0, depth - 1);
    else if (c === sep && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

class StyleSheet {
  private readonly byId = new Map<string, CssRule[]>();
  private readonly byClass = new Map<string, CssRule[]>();
  private readonly byTag = new Map<string, CssRule[]>();
  private readonly universal: CssRule[] = [];
  private order = 0;
  ruleCount = 0;
  unsupportedSelectors = 0;

  add(cssText: string, depth = 0): void {
    const css = depth === 0 ? stripCssComments(cssText) : cssText;
    let i = 0;
    const n = css.length;
    while (i < n) {
      while (i < n && (isWsCode(css.charCodeAt(i)) || css.charCodeAt(i) === 125 || css.charCodeAt(i) === 59)) i++;
      if (i >= n) break;
      if (css.charCodeAt(i) === 64) {
        // at-rule
        const [kw] = readIdent(css, i + 1);
        const semi = css.indexOf(';', i);
        const brace = css.indexOf('{', i);
        if (brace === -1 || (semi !== -1 && semi < brace)) {
          i = semi === -1 ? n : semi + 1;
          continue;
        }
        const end = findBlockEnd(css, brace);
        const k = kw.toLowerCase();
        if ((k === 'media' || k === 'supports' || k === 'layer') && depth < 4) this.add(css.slice(brace + 1, end), depth + 1);
        i = end + 1;
        continue;
      }
      const brace = css.indexOf('{', i);
      if (brace === -1) break;
      const end = findBlockEnd(css, brace);
      const selText = css.slice(i, brace);
      const decls = parseDeclarations(css.slice(brace + 1, end));
      i = end + 1;
      if (!decls.length) continue;
      for (const part of splitTopLevel(selText, 44)) {
        if (!part.trim()) continue;
        const sel = compileSelector(part);
        if (!sel) {
          this.unsupportedSelectors++;
          continue;
        }
        this.insert({ sel, decls, order: this.order++ });
      }
    }
  }

  private insert(rule: CssRule): void {
    this.ruleCount++;
    const subject = rule.sel.parts[rule.sel.parts.length - 1];
    const push = (m: Map<string, CssRule[]>, k: string): void => {
      const l = m.get(k);
      if (l) l.push(rule);
      else m.set(k, [rule]);
    };
    if (subject.id) push(this.byId, subject.id);
    else if (subject.classes.length) push(this.byClass, subject.classes[0]);
    else if (subject.tag) push(this.byTag, subject.tag);
    else this.universal.push(rule);
  }

  matching(el: XmlElement, root: XmlElement | null): CssRule[] {
    if (this.ruleCount === 0) return [];
    const out: CssRule[] = [];
    const test = (rules: CssRule[] | undefined): void => {
      if (!rules) return;
      for (const r of rules) if (matchComplex(r.sel, el, root)) out.push(r);
    };
    const id = el.attrs.id;
    if (id) test(this.byId.get(id));
    for (const c of classListOf(el)) test(this.byClass.get(c));
    test(this.byTag.get(el.local));
    test(this.universal);
    return out;
  }
}

function classListOf(el: XmlElement): string[] {
  if (el.cls) return el.cls;
  const raw = el.attrs.class;
  el.cls = raw ? raw.split(/\s+/).filter(Boolean) : [];
  return el.cls;
}

function matchSimple(sel: SimpleSelector, el: XmlElement, root: XmlElement | null): boolean {
  if (sel.tag && sel.tag !== el.local) return false;
  if (sel.id && el.attrs.id !== sel.id) return false;
  if (sel.root && el !== root) return false;
  if (sel.classes.length) {
    const cl = classListOf(el);
    for (const c of sel.classes) if (!cl.includes(c)) return false;
  }
  for (const a of sel.attrs) {
    const v = el.attrs[a.name];
    if (v === undefined) return false;
    if (a.op === '=' && v !== a.value) return false;
    if (a.op === '~=' && !v.split(/\s+/).includes(a.value)) return false;
  }
  return true;
}

function matchComplex(sel: ComplexSelector, el: XmlElement, root: XmlElement | null): boolean {
  const last = sel.parts.length - 1;
  if (!matchSimple(sel.parts[last], el, root)) return false;
  if (last === 0) return true;
  const budget = { steps: 4000 };
  return matchAncestors(sel, last - 1, el, root, budget);
}

function matchAncestors(sel: ComplexSelector, k: number, child: XmlElement, root: XmlElement | null, budget: { steps: number }): boolean {
  if (k < 0) return true;
  const comb = sel.combs[k];
  if (comb === '>') {
    const p = child.parent;
    if (!p || p.name === '#document') return false;
    return matchSimple(sel.parts[k], p, root) && matchAncestors(sel, k - 1, p, root, budget);
  }
  for (let p = child.parent; p && p.name !== '#document'; p = p.parent) {
    if (--budget.steps < 0) return false;
    if (matchSimple(sel.parts[k], p, root) && matchAncestors(sel, k - 1, p, root, budget)) return true;
  }
  return false;
}

/** SVG presentation attributes (lowest cascade priority). */
const PRESENTATION_ATTRIBUTES = new Set([
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'opacity',
  'display',
  'visibility',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-stretch',
  'text-anchor',
  'text-decoration',
  'letter-spacing',
  'word-spacing',
  'writing-mode',
  'direction',
  'dominant-baseline',
  'alignment-baseline',
  'baseline-shift',
  'clip-path',
  'clip-rule',
  'mask',
  'filter',
  'stop-color',
  'stop-opacity',
  'flood-color',
  'flood-opacity',
  'lighting-color',
  'color-interpolation-filters',
  'overflow',
  'vector-effect',
  'mix-blend-mode',
  'isolation',
  'marker-start',
  'marker-mid',
  'marker-end',
  'paint-order',
  'shape-rendering',
  'text-rendering',
  'image-rendering',
  'pointer-events',
  'cursor',
]);

// ============================================================================
// Values: lengths, colours, paints, transforms
// ============================================================================

const ABS_UNIT_PX: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  mm: 96 / 25.4,
  cm: 96 / 2.54,
  in: 96,
  q: 96 / 101.6,
};

interface LenValue {
  value: number;
  unit: string;
}

const LENGTH_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([a-zA-Z%]*)$/;

function parseLengthUnit(v: string | undefined): LenValue | null {
  if (v === undefined) return null;
  const t = v.trim();
  if (!t || t.length > 64) return null;
  const m = LENGTH_RE.exec(t);
  if (!m) return null;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return null;
  return { value, unit: m[2].toLowerCase() };
}

interface Viewport {
  w: number;
  h: number;
}

/** Length → user units. `axis` selects what `%` refers to (x: width, y: height, o: normalised diagonal). */
function toUser(v: string | undefined, axis: 'x' | 'y' | 'o', vp: Viewport, fontSize: number): number | null {
  const l = parseLengthUnit(v);
  if (!l) return null;
  if (l.unit in ABS_UNIT_PX) return l.value * ABS_UNIT_PX[l.unit];
  if (l.unit === '%') {
    const ref = axis === 'x' ? vp.w : axis === 'y' ? vp.h : Math.sqrt((vp.w * vp.w + vp.h * vp.h) / 2);
    return (l.value / 100) * ref;
  }
  if (l.unit === 'em' || l.unit === 'rem') return l.value * fontSize;
  if (l.unit === 'ex') return l.value * fontSize * 0.5;
  if (l.unit === 'ch') return l.value * fontSize * 0.55;
  return null;
}

/** Number or percentage as a fraction (objectBoundingBox values, offsets). */
function parseFraction(v: string | undefined, fallback: number): number {
  const l = parseLengthUnit(v);
  if (!l) return fallback;
  return l.unit === '%' ? l.value / 100 : l.value;
}

function parseNumberList(v: string | undefined): number[] {
  if (!v) return [];
  const out: number[] = [];
  const re = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(v)) !== null) out.push(Number(m[0]));
  return out;
}

interface ColorV {
  hex: string;
  a: number;
}

const NAMED_COLORS: Map<string, string> = (() => {
  const src =
    'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,' +
    'black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,' +
    'chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,' +
    'darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,' +
    'darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,' +
    'darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,' +
    'darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,' +
    'dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,' +
    'ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,grey:808080,green:008000,greenyellow:adff2f,' +
    'honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,' +
    'lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,' +
    'lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,' +
    'lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,' +
    'lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,' +
    'mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,' +
    'mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,' +
    'midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,' +
    'oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,' +
    'palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,' +
    'pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,' +
    'royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,' +
    'sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,' +
    'springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,' +
    'violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';
  const m = new Map<string, string>();
  for (const pair of src.split(',')) {
    const [k, v] = pair.split(':');
    m.set(k, `#${v}`);
  }
  return m;
})();

/** Number of CSS named colours known to the importer (exported for tests). */
export const SVG_NAMED_COLOR_COUNT = NAMED_COLORS.size;

function hex2(n: number): string {
  const v = Math.max(0, Math.min(255, Math.round(n)));
  return v.toString(16).padStart(2, '0');
}

function rgbHex(r: number, g: number, b: number): string {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hh = (((h % 360) + 360) % 360) / 360;
  const f = (n: number): number => {
    const k = (n + hh * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function parseColor(v: string): ColorV | null {
  let t = v.trim().toLowerCase();
  if (!t) return null;
  if (t.charCodeAt(0) === 35) {
    const sp = t.search(/\s/);
    if (sp !== -1) t = t.slice(0, sp); // "#cd853f icc-color(...)"
    const h = t.slice(1);
    if (!/^[0-9a-f]+$/.test(h)) return null;
    if (h.length === 3 || h.length === 4) {
      const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
      return { hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`, a };
    }
    if (h.length === 6 || h.length === 8) {
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { hex: `#${h.slice(0, 6)}`, a };
    }
    return null;
  }
  if (t === 'transparent') return { hex: '#000000', a: 0 };
  const named = NAMED_COLORS.get(t);
  if (named) return { hex: named, a: 1 };
  const fn = /^(rgba?|hsla?)\(([^)]*)\)/.exec(t);
  if (fn) {
    const args = fn[2]
      .split(/[\s,/]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    if (args.length < 3) return null;
    const alphaOf = (x: string | undefined): number => {
      if (x === undefined) return 1;
      const n = parseFloat(x);
      if (!Number.isFinite(n)) return 1;
      return Math.max(0, Math.min(1, x.endsWith('%') ? n / 100 : n));
    };
    if (fn[1].startsWith('rgb')) {
      const ch = (x: string): number => {
        const n = parseFloat(x);
        if (!Number.isFinite(n)) return NaN;
        return x.endsWith('%') ? (n / 100) * 255 : n;
      };
      const r = ch(args[0]);
      const g = ch(args[1]);
      const b = ch(args[2]);
      if (![r, g, b].every(Number.isFinite)) return null;
      return { hex: rgbHex(r, g, b), a: alphaOf(args[3]) };
    }
    let hue = parseFloat(args[0]);
    if (args[0].endsWith('rad')) hue = (hue * 180) / Math.PI;
    else if (args[0].endsWith('turn')) hue *= 360;
    const s = parseFloat(args[1]) / 100;
    const l = parseFloat(args[2]) / 100;
    if (![hue, s, l].every(Number.isFinite)) return null;
    const [r, g, b] = hslToRgb(hue, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)));
    return { hex: rgbHex(r, g, b), a: alphaOf(args[3]) };
  }
  return null;
}

type Paint =
  | { k: 'none' }
  | { k: 'color'; c: ColorV }
  | { k: 'current' }
  | { k: 'url'; id: string; fb: Paint | null }
  | { k: 'ctx'; which: 'fill' | 'stroke' };

const PAINT_NONE: Paint = { k: 'none' };
const BLACK: ColorV = { hex: '#000000', a: 1 };
const PAINT_BLACK: Paint = { k: 'color', c: BLACK };

/** `url(#id)` / `url('#id')` → `id`. */
function urlId(v: string): string | null {
  const t = v.trim();
  if (!/^url\(/i.test(t)) return null;
  const close = t.indexOf(')');
  const inner = t
    .slice(4, close === -1 ? t.length : close)
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim();
  if (!inner.startsWith('#')) return null;
  try {
    return decodeURIComponent(inner.slice(1));
  } catch {
    return inner.slice(1);
  }
}

function parsePaint(v: string): Paint | null {
  const t = v.trim();
  const lower = t.toLowerCase();
  if (lower === 'none') return PAINT_NONE;
  if (lower === 'currentcolor') return { k: 'current' };
  if (lower === 'context-fill') return { k: 'ctx', which: 'fill' };
  if (lower === 'context-stroke') return { k: 'ctx', which: 'stroke' };
  if (lower.startsWith('url(')) {
    const close = t.indexOf(')');
    const id = urlId(t) ?? '';
    const rest = close === -1 ? '' : t.slice(close + 1).trim();
    return { k: 'url', id, fb: rest ? parsePaint(rest) : null };
  }
  const c = parseColor(t);
  return c ? { k: 'color', c } : null;
}

function parseOpacity(v: string): number | null {
  const l = parseLengthUnit(v);
  if (!l) return null;
  const n = l.unit === '%' ? l.value / 100 : l.value;
  return Math.max(0, Math.min(1, n));
}

// ---------------------------------------------------------------- transforms

function parseTransform(src: string | undefined): Matrix2D | null {
  if (!src) return null;
  const t = src.trim();
  if (!t || t === 'none') return null;
  let m: Matrix2D = [...IDENTITY_MATRIX] as Matrix2D;
  const re = /([a-zA-Z][a-zA-Z0-9]*)\s*\(([^)]*)\)/g;
  let match: RegExpExecArray | null;
  let any = false;
  let consumed = 0;
  while ((match = re.exec(t)) !== null) {
    if (t.slice(consumed, match.index).replace(/[\s,]/g, '') !== '') return null;
    consumed = match.index + match[0].length;
    const name = match[1].toLowerCase();
    const rawArgs = match[2]
      .split(/[\s,]+/)
      .map((a) => a.trim())
      .filter(Boolean);
    const args = rawArgs.map((a) => {
      const l = parseLengthUnit(a);
      if (!l) return NaN;
      switch (l.unit) {
        case '':
        case 'px':
        case 'deg':
          return l.value;
        case 'rad':
          return (l.value * 180) / Math.PI;
        case 'turn':
          return l.value * 360;
        case 'grad':
          return l.value * 0.9;
        default:
          return l.unit in ABS_UNIT_PX ? l.value * ABS_UNIT_PX[l.unit] : NaN;
      }
    });
    if (args.some((a) => !Number.isFinite(a))) return null;
    let step: Matrix2D;
    switch (name) {
      case 'matrix':
        if (args.length !== 6) return null;
        step = [args[0], args[1], args[2], args[3], args[4], args[5]];
        break;
      case 'translate':
        if (args.length < 1) return null;
        step = translateM(args[0], args[1] ?? 0);
        break;
      case 'translatex':
        step = translateM(args[0] ?? 0, 0);
        break;
      case 'translatey':
        step = translateM(0, args[0] ?? 0);
        break;
      case 'scale':
        if (args.length < 1) return null;
        step = scaleM(args[0], args[1] ?? args[0]);
        break;
      case 'scalex':
        step = scaleM(args[0] ?? 1, 1);
        break;
      case 'scaley':
        step = scaleM(1, args[0] ?? 1);
        break;
      case 'rotate':
        if (args.length < 1) return null;
        step =
          args.length >= 3
            ? mul(translateM(args[1], args[2]), rotateM(args[0]), translateM(-args[1], -args[2]))
            : rotateM(args[0]);
        break;
      case 'skewx':
        step = [1, 0, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 1, 0, 0];
        break;
      case 'skewy':
        step = [1, Math.tan(((args[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0];
        break;
      default:
        return null;
    }
    m = multiplyMatrix2D(m, step);
    any = true;
  }
  if (!any || t.slice(consumed).replace(/[\s,]/g, '') !== '') return null;
  return isIdentity(m) ? null : m;
}

// ---------------------------------------------------------------- viewBox / preserveAspectRatio

interface ViewBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function parseViewBox(v: string | undefined): ViewBox | null {
  const n = parseNumberList(v);
  if (n.length !== 4 || !(n[2] > 0) || !(n[3] > 0)) return null;
  return { x: n[0], y: n[1], width: n[2], height: n[3] };
}

interface AspectRatio {
  none: boolean;
  ax: number;
  ay: number;
  slice: boolean;
}

function parseAspectRatio(v: string | undefined): AspectRatio {
  const t = (v ?? '').trim().replace(/^defer\s+/, '');
  const [align = 'xMidYMid', mode = 'meet'] = t.split(/\s+/);
  if (align === 'none') return { none: true, ax: 0, ay: 0, slice: false };
  const pos = (s: string): number => (s === 'Min' ? 0 : s === 'Max' ? 1 : 0.5);
  const m = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(align);
  return { none: false, ax: m ? pos(m[1]) : 0.5, ay: m ? pos(m[2]) : 0.5, slice: mode === 'slice' };
}

/** viewBox → viewport (x, y, w, h) mapping per SVG preserveAspectRatio rules. */
function viewportTransform(vb: ViewBox | null, par: AspectRatio, x: number, y: number, w: number, h: number): Matrix2D {
  if (!vb) return translateM(x, y);
  const sx = w / vb.width;
  const sy = h / vb.height;
  if (par.none) return [sx, 0, 0, sy, x - vb.x * sx, y - vb.y * sy];
  const s = par.slice ? Math.max(sx, sy) : Math.min(sx, sy);
  const tx = x - vb.x * s + (w - vb.width * s) * par.ax;
  const ty = y - vb.y * s + (h - vb.height * s) * par.ay;
  return [s, 0, 0, s, tx, ty];
}

// ============================================================================
// Path grammar
// ============================================================================

const KAPPA = 0.5522847498307936;

function rectCommands(x: number, y: number, w: number, h: number): PathCommand[] {
  return [
    { op: 'M', x, y },
    { op: 'L', x: x + w, y },
    { op: 'L', x: x + w, y: y + h },
    { op: 'L', x, y: y + h },
    { op: 'Z' },
  ];
}

function roundRectCommands(x: number, y: number, w: number, h: number, rx: number, ry: number): PathCommand[] {
  if (rx <= 0 || ry <= 0) return rectCommands(x, y, w, h);
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  const r = x + w;
  const b = y + h;
  return [
    { op: 'M', x: x + rx, y },
    { op: 'L', x: r - rx, y },
    { op: 'C', x1: r - rx + kx, y1: y, x2: r, y2: y + ry - ky, x: r, y: y + ry },
    { op: 'L', x: r, y: b - ry },
    { op: 'C', x1: r, y1: b - ry + ky, x2: r - rx + kx, y2: b, x: r - rx, y: b },
    { op: 'L', x: x + rx, y: b },
    { op: 'C', x1: x + rx - kx, y1: b, x2: x, y2: b - ry + ky, x, y: b - ry },
    { op: 'L', x, y: y + ry },
    { op: 'C', x1: x, y1: y + ry - ky, x2: x + rx - kx, y2: y, x: x + rx, y },
    { op: 'Z' },
  ];
}

function ellipseCommands(cx: number, cy: number, rx: number, ry: number): PathCommand[] {
  const kx = KAPPA * rx;
  const ky = KAPPA * ry;
  return [
    { op: 'M', x: cx + rx, y: cy },
    { op: 'C', x1: cx + rx, y1: cy + ky, x2: cx + kx, y2: cy + ry, x: cx, y: cy + ry },
    { op: 'C', x1: cx - kx, y1: cy + ry, x2: cx - rx, y2: cy + ky, x: cx - rx, y: cy },
    { op: 'C', x1: cx - rx, y1: cy - ky, x2: cx - kx, y2: cy - ry, x: cx, y: cy - ry },
    { op: 'C', x1: cx + kx, y1: cy - ry, x2: cx + rx, y2: cy - ky, x: cx + rx, y: cy },
    { op: 'Z' },
  ];
}

/**
 * Elliptical arc (SVG endpoint parameterisation) → cubic Béziers, ≤ 90° per segment
 * (max radial error ≈ 2.7e-4 × radius). Implements SVG 1.1 F.6.5 / F.6.6.
 */
export function arcToCubicCommands(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): PathCommand[] {
  const out: PathCommand[] = [];
  if (x1 === x2 && y1 === y2) return out;
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx === 0 || ry === 0) {
    out.push({ op: 'L', x: x2, y: y2 });
    return out;
  }
  const phi = ((phiDeg % 360) * Math.PI) / 180;
  const cosP = Math.cos(phi);
  const sinP = Math.sin(phi);
  const dx2 = (x1 - x2) / 2;
  const dy2 = (y1 - y2) / 2;
  const x1p = cosP * dx2 + sinP * dy2;
  const y1p = -sinP * dx2 + cosP * dy2;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const s = Math.sqrt(lambda);
    rx *= s;
    ry *= s;
  }
  const rx2 = rx * rx;
  const ry2 = ry * ry;
  const numr = rx2 * ry2 - rx2 * y1p * y1p - ry2 * x1p * x1p;
  const den = rx2 * y1p * y1p + ry2 * x1p * x1p;
  const coef = (largeArc !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, den === 0 ? 0 : numr / den));
  const cxp = (coef * (rx * y1p)) / ry;
  const cyp = (coef * -(ry * x1p)) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;
  const theta1 = ang(1, 0, ux, uy);
  let dTheta = ang(ux, uy, vx, vy);
  if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI;
  else if (sweep && dTheta < 0) dTheta += 2 * Math.PI;
  const segs = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2) - 1e-9));
  const delta = dTheta / segs;
  const k = (4 / 3) * Math.tan(delta / 4);
  const pt = (t: number): [number, number] => {
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [cx + rx * c * cosP - ry * s * sinP, cy + rx * c * sinP + ry * s * cosP];
  };
  const deriv = (t: number): [number, number] => {
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [-rx * s * cosP - ry * c * sinP, -rx * s * sinP + ry * c * cosP];
  };
  for (let i = 0; i < segs; i++) {
    const t1 = theta1 + i * delta;
    const t2 = t1 + delta;
    const p1 = pt(t1);
    const d1 = deriv(t1);
    const p2 = i === segs - 1 ? ([x2, y2] as [number, number]) : pt(t2);
    const d2 = deriv(t2);
    out.push({
      op: 'C',
      x1: p1[0] + k * d1[0],
      y1: p1[1] + k * d1[1],
      x2: p2[0] - k * d2[0],
      y2: p2[1] - k * d2[1],
      x: p2[0],
      y: p2[1],
    });
  }
  return out;
}

/**
 * Parse SVG path data (full grammar: implicit command repeats, exponents, compact flags such as
 * `a1 1 0 00.5.5`, H/V/S/T/A) into absolute M/L/C/Q/Z commands. Stops at the first error and
 * keeps what was parsed before it (SVG error handling).
 */
export function parseSvgPathData(d: string): PathCommand[] {
  const out: PathCommand[] = [];
  const n = d.length;
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let prev = '';
  let cmd = '';
  let needMove = false;

  const skipSep = (): void => {
    while (i < n) {
      const c = d.charCodeAt(i);
      if (isWsCode(c) || c === 44) i++;
      else break;
    }
  };
  const readNum = (): number => {
    skipSep();
    const start = i;
    let c = d.charCodeAt(i);
    if (c === 43 || c === 45) {
      i++;
      c = d.charCodeAt(i);
    }
    let digits = 0;
    while (c >= 48 && c <= 57) {
      i++;
      digits++;
      c = d.charCodeAt(i);
    }
    if (c === 46) {
      i++;
      c = d.charCodeAt(i);
      while (c >= 48 && c <= 57) {
        i++;
        digits++;
        c = d.charCodeAt(i);
      }
    }
    if (digits === 0) {
      i = start;
      return NaN;
    }
    if (c === 101 || c === 69) {
      const save = i;
      i++;
      c = d.charCodeAt(i);
      if (c === 43 || c === 45) {
        i++;
        c = d.charCodeAt(i);
      }
      let ed = 0;
      while (c >= 48 && c <= 57) {
        i++;
        ed++;
        c = d.charCodeAt(i);
      }
      if (ed === 0) i = save;
    }
    return Number(d.slice(start, i));
  };
  const readFlag = (): number => {
    skipSep();
    const c = d.charCodeAt(i);
    if (c === 48 || c === 49) {
      i++;
      return c - 48;
    }
    return NaN;
  };
  const ensureMove = (): void => {
    if (needMove) {
      out.push({ op: 'M', x: cx, y: cy });
      needMove = false;
    }
  };

  for (;;) {
    skipSep();
    if (i >= n) break;
    const ch = d[i];
    const code = d.charCodeAt(i);
    const isLetter = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (isLetter) {
      if (!'MmLlHhVvCcSsQqTtAaZz'.includes(ch)) break;
      cmd = ch;
      i++;
    } else {
      if (!cmd || cmd === 'Z' || cmd === 'z') break;
      if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
    }
    if (out.length === 0 && cmd !== 'M' && cmd !== 'm') break;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    const up = cmd.toUpperCase();
    let ok = true;
    switch (up) {
      case 'M': {
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          ok = false;
          break;
        }
        cx = ox + x;
        cy = oy + y;
        sx = cx;
        sy = cy;
        out.push({ op: 'M', x: cx, y: cy });
        needMove = false;
        break;
      }
      case 'L': {
        const x = readNum();
        const y = readNum();
        if (!Number.isFinite(x) || !Number.isFinite(y)) {
          ok = false;
          break;
        }
        ensureMove();
        cx = ox + x;
        cy = oy + y;
        out.push({ op: 'L', x: cx, y: cy });
        break;
      }
      case 'H': {
        const x = readNum();
        if (!Number.isFinite(x)) {
          ok = false;
          break;
        }
        ensureMove();
        cx = ox + x;
        out.push({ op: 'L', x: cx, y: cy });
        break;
      }
      case 'V': {
        const y = readNum();
        if (!Number.isFinite(y)) {
          ok = false;
          break;
        }
        ensureMove();
        cy = oy + y;
        out.push({ op: 'L', x: cx, y: cy });
        break;
      }
      case 'C': {
        const a = [readNum(), readNum(), readNum(), readNum(), readNum(), readNum()];
        if (!a.every(Number.isFinite)) {
          ok = false;
          break;
        }
        ensureMove();
        const c: PathCommand = { op: 'C', x1: ox + a[0], y1: oy + a[1], x2: ox + a[2], y2: oy + a[3], x: ox + a[4], y: oy + a[5] };
        out.push(c);
        lastCtrlX = c.x2;
        lastCtrlY = c.y2;
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'S': {
        const a = [readNum(), readNum(), readNum(), readNum()];
        if (!a.every(Number.isFinite)) {
          ok = false;
          break;
        }
        ensureMove();
        const refl = prev === 'C' || prev === 'S';
        const x1 = refl ? 2 * cx - lastCtrlX : cx;
        const y1 = refl ? 2 * cy - lastCtrlY : cy;
        const c: PathCommand = { op: 'C', x1, y1, x2: ox + a[0], y2: oy + a[1], x: ox + a[2], y: oy + a[3] };
        out.push(c);
        lastCtrlX = c.x2;
        lastCtrlY = c.y2;
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Q': {
        const a = [readNum(), readNum(), readNum(), readNum()];
        if (!a.every(Number.isFinite)) {
          ok = false;
          break;
        }
        ensureMove();
        const q: PathCommand = { op: 'Q', x1: ox + a[0], y1: oy + a[1], x: ox + a[2], y: oy + a[3] };
        out.push(q);
        lastCtrlX = q.x1;
        lastCtrlY = q.y1;
        cx = q.x;
        cy = q.y;
        break;
      }
      case 'T': {
        const a = [readNum(), readNum()];
        if (!a.every(Number.isFinite)) {
          ok = false;
          break;
        }
        ensureMove();
        const refl = prev === 'Q' || prev === 'T';
        const x1 = refl ? 2 * cx - lastCtrlX : cx;
        const y1 = refl ? 2 * cy - lastCtrlY : cy;
        const q: PathCommand = { op: 'Q', x1, y1, x: ox + a[0], y: oy + a[1] };
        out.push(q);
        lastCtrlX = x1;
        lastCtrlY = y1;
        cx = q.x;
        cy = q.y;
        break;
      }
      case 'A': {
        const rx = readNum();
        const ry = readNum();
        const rot = readNum();
        const fa = readFlag();
        const fs = readFlag();
        const x = readNum();
        const y = readNum();
        if (![rx, ry, rot, fa, fs, x, y].every(Number.isFinite)) {
          ok = false;
          break;
        }
        ensureMove();
        const ex = ox + x;
        const ey = oy + y;
        for (const c of arcToCubicCommands(cx, cy, rx, ry, rot, fa === 1, fs === 1, ex, ey)) out.push(c);
        cx = ex;
        cy = ey;
        break;
      }
      case 'Z': {
        if (!needMove) out.push({ op: 'Z' });
        cx = sx;
        cy = sy;
        needMove = true;
        break;
      }
    }
    if (!ok) break;
    prev = up;
  }
  return out;
}

function transformCommands(cmds: readonly PathCommand[], m: Matrix2D | null): PathCommand[] {
  if (!m || isIdentity(m)) return cmds.slice();
  const out: PathCommand[] = [];
  for (const c of cmds) {
    switch (c.op) {
      case 'M': {
        const [x, y] = applyMatrix2D(m, c.x, c.y);
        out.push({ op: 'M', x, y });
        break;
      }
      case 'L': {
        const [x, y] = applyMatrix2D(m, c.x, c.y);
        out.push({ op: 'L', x, y });
        break;
      }
      case 'C': {
        const [x1, y1] = applyMatrix2D(m, c.x1, c.y1);
        const [x2, y2] = applyMatrix2D(m, c.x2, c.y2);
        const [x, y] = applyMatrix2D(m, c.x, c.y);
        out.push({ op: 'C', x1, y1, x2, y2, x, y });
        break;
      }
      case 'Q': {
        const [x1, y1] = applyMatrix2D(m, c.x1, c.y1);
        const [x, y] = applyMatrix2D(m, c.x, c.y);
        out.push({ op: 'Q', x1, y1, x, y });
        break;
      }
      case 'Z':
        out.push({ op: 'Z' });
        break;
    }
  }
  return out;
}

/** Signed area (shoelace on end points; good enough to orient simple clip shapes). */
function signedArea(cmds: readonly PathCommand[]): number {
  let a = 0;
  let px = 0;
  let py = 0;
  let sx = 0;
  let sy = 0;
  for (const c of cmds) {
    if (c.op === 'M') {
      a += px * sy - sx * py;
      px = sx = c.x;
      py = sy = c.y;
    } else if (c.op === 'Z') {
      a += px * sy - sx * py;
      px = sx;
      py = sy;
    } else {
      a += px * c.y - c.x * py;
      px = c.x;
      py = c.y;
    }
  }
  return a / 2;
}

function reverseSinglePath(cmds: readonly PathCommand[]): PathCommand[] {
  // Rebuild as a list of segments from end to start.
  const pts: Array<{ x: number; y: number }> = [];
  const segs: PathCommand[] = [];
  let closed = false;
  for (const c of cmds) {
    if (c.op === 'Z') closed = true;
    else {
      pts.push({ x: c.x, y: c.y });
      segs.push(c);
    }
  }
  if (pts.length < 2) return cmds.slice();
  const out: PathCommand[] = [{ op: 'M', x: pts[pts.length - 1].x, y: pts[pts.length - 1].y }];
  for (let k = segs.length - 1; k >= 1; k--) {
    const s = segs[k];
    const to = pts[k - 1];
    if (s.op === 'C') out.push({ op: 'C', x1: s.x2, y1: s.y2, x2: s.x1, y2: s.y1, x: to.x, y: to.y });
    else if (s.op === 'Q') out.push({ op: 'Q', x1: s.x1, y1: s.y1, x: to.x, y: to.y });
    else out.push({ op: 'L', x: to.x, y: to.y });
  }
  if (closed) out.push({ op: 'Z' });
  return out;
}

// ============================================================================
// Embedded image headers
// ============================================================================

const B64_LOOKUP: Int16Array = (() => {
  const t = new Int16Array(128).fill(-1);
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < 64; i++) t[a.charCodeAt(i)] = i;
  t[45] = 62; // '-' (url-safe)
  t[95] = 63; // '_'
  return t;
})();

/** Random access to bytes of a base64 payload without decoding (or copying) it. */
class Base64Bytes {
  readonly length: number;
  constructor(
    private readonly s: string,
    private readonly start: number,
  ) {
    this.length = Math.floor(((s.length - start) * 3) / 4);
  }
  private dec(pos: number): number {
    if (pos >= this.s.length) return -1;
    const c = this.s.charCodeAt(pos);
    return c < 128 ? B64_LOOKUP[c] : -1;
  }
  at(i: number): number {
    if (i < 0) return -1;
    const g = this.start + Math.floor(i / 3) * 4;
    const r = i % 3;
    const c0 = this.dec(g);
    const c1 = this.dec(g + 1);
    if (c0 < 0 || c1 < 0) return -1;
    if (r === 0) return ((c0 << 2) | (c1 >> 4)) & 255;
    const c2 = this.dec(g + 2);
    if (c2 < 0) return -1;
    if (r === 1) return (((c1 & 15) << 4) | (c2 >> 2)) & 255;
    const c3 = this.dec(g + 3);
    if (c3 < 0) return -1;
    return (((c2 & 3) << 6) | c3) & 255;
  }
}

interface ByteSource {
  length: number;
  at(i: number): number;
}

function u16be(b: ByteSource, p: number): number {
  return (b.at(p) << 8) | b.at(p + 1);
}

function u32be(b: ByteSource, p: number): number {
  return ((b.at(p) << 24) >>> 0) + ((b.at(p + 1) << 16) | (b.at(p + 2) << 8) | b.at(p + 3));
}

function u16le(b: ByteSource, p: number): number {
  return b.at(p) | (b.at(p + 1) << 8);
}

type ImageKind = 'png' | 'jpeg' | 'gif' | 'webp' | 'bmp' | 'unknown';

function sniffImage(b: ByteSource): ImageKind {
  if (b.at(0) === 0x89 && b.at(1) === 0x50 && b.at(2) === 0x4e && b.at(3) === 0x47) return 'png';
  if (b.at(0) === 0xff && b.at(1) === 0xd8) return 'jpeg';
  if (b.at(0) === 0x47 && b.at(1) === 0x49 && b.at(2) === 0x46) return 'gif';
  if (b.at(0) === 0x52 && b.at(1) === 0x49 && b.at(2) === 0x46 && b.at(3) === 0x46 && b.at(8) === 0x57 && b.at(9) === 0x45) return 'webp';
  if (b.at(0) === 0x42 && b.at(1) === 0x4d) return 'bmp';
  return 'unknown';
}

/** PNG: IHDR width/height. */
function readPngSize(b: ByteSource): { width: number; height: number } | null {
  if (sniffImage(b) !== 'png') return null;
  if (b.at(12) !== 0x49 || b.at(13) !== 0x48 || b.at(14) !== 0x44 || b.at(15) !== 0x52) return null;
  const width = u32be(b, 16);
  const height = u32be(b, 20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** JPEG: first SOFn marker. */
function readJpegSize(b: ByteSource): { width: number; height: number } | null {
  if (b.at(0) !== 0xff || b.at(1) !== 0xd8) return null;
  let p = 2;
  let guard = 0;
  while (p + 8 < b.length + 4 && guard++ < 20000) {
    if (b.at(p) !== 0xff) {
      p++;
      continue;
    }
    let m = b.at(p + 1);
    while (m === 0xff) {
      p++;
      m = b.at(p + 1);
    }
    if (m < 0) return null;
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += 2;
      continue;
    }
    if (m === 0xd9 || m === 0xda) return null;
    const len = u16be(b, p + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const height = u16be(b, p + 5);
      const width = u16be(b, p + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (len < 2) return null;
    p += 2 + len;
  }
  return null;
}

/** GIF: logical screen size. */
function readGifSize(b: ByteSource): { width: number; height: number } | null {
  if (sniffImage(b) !== 'gif') return null;
  const width = u16le(b, 6);
  const height = u16le(b, 8);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** WebP: VP8 / VP8L / VP8X canvas size. */
function readWebpSize(b: ByteSource): { width: number; height: number } | null {
  if (sniffImage(b) !== 'webp') return null;
  const tag = String.fromCharCode(b.at(12), b.at(13), b.at(14), b.at(15));
  if (tag === 'VP8 ') {
    const width = u16le(b, 26) & 0x3fff;
    const height = u16le(b, 28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (tag === 'VP8L') {
    const b0 = b.at(21);
    const b1 = b.at(22);
    const b2 = b.at(23);
    const b3 = b.at(24);
    const width = 1 + (((b1 & 0x3f) << 8) | b0);
    const height = 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width, height };
  }
  if (tag === 'VP8X') {
    const width = 1 + (b.at(24) | (b.at(25) << 8) | (b.at(26) << 16));
    const height = 1 + (b.at(27) | (b.at(28) << 8) | (b.at(29) << 16));
    return { width, height };
  }
  return null;
}

function readBmpSize(b: ByteSource): { width: number; height: number } | null {
  const width = b.at(18) | (b.at(19) << 8) | (b.at(20) << 16) | (b.at(21) << 24);
  const height = Math.abs(b.at(22) | (b.at(23) << 8) | (b.at(24) << 16) | (b.at(25) << 24));
  return width > 0 && height > 0 ? { width, height } : null;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64_CHARS[a >> 2] + B64_CHARS[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[c & 63] : '=';
  }
  return out;
}

interface EmbeddedImage {
  /** Canonical `data:image/…;base64,…` URI. */
  href: string;
  kind: ImageKind;
  width: number;
  height: number;
}

/** Parse a data: URI (base64 or percent-encoded), sniff the real format, read the pixel size. */
function readDataImage(hrefIn: string): EmbeddedImage | null {
  let href = hrefIn;
  if (!/^\s*data:/i.test(href.slice(0, 16))) return null;
  if (href.charCodeAt(0) <= 32) href = href.trim();
  const comma = href.indexOf(',');
  if (comma === -1 || comma > 300) return null;
  const header = href.slice(5, comma).toLowerCase();
  const isB64 = /;\s*base64\s*$/.test(header) || header.includes(';base64');
  let payloadStart = comma + 1;
  if (isB64) {
    if (/\s/.test(href)) {
      href = `data:${header.split(';')[0]};base64,${href.slice(comma + 1).replace(/\s+/g, '')}`;
      payloadStart = href.indexOf(',') + 1;
    }
  } else {
    // Percent-encoded binary — re-encode as base64 (rare; small images only).
    const raw = href.slice(comma + 1);
    if (raw.length > 8_000_000) return null;
    const bytes: number[] = [];
    for (let k = 0; k < raw.length; k++) {
      const c = raw.charCodeAt(k);
      if (c === 37 && k + 2 < raw.length) {
        const v = parseInt(raw.slice(k + 1, k + 3), 16);
        if (Number.isFinite(v)) {
          bytes.push(v);
          k += 2;
          continue;
        }
      }
      bytes.push(c & 255);
    }
    href = `data:${header.split(';')[0]};base64,${bytesToBase64(bytes)}`;
    payloadStart = href.indexOf(',') + 1;
  }
  const b = new Base64Bytes(href, payloadStart);
  const kind = sniffImage(b);
  const size =
    kind === 'png'
      ? readPngSize(b)
      : kind === 'jpeg'
        ? readJpegSize(b)
        : kind === 'gif'
          ? readGifSize(b)
          : kind === 'webp'
            ? readWebpSize(b)
            : kind === 'bmp'
              ? readBmpSize(b)
              : null;
  if ((kind === 'png' || kind === 'jpeg') && size) {
    const canonical = kind === 'png' ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
    if (!href.startsWith(canonical)) href = canonical + href.slice(payloadStart);
  }
  return { href, kind, width: size?.width ?? 0, height: size?.height ?? 0 };
}

// ============================================================================
// Computed style
// ============================================================================

interface CStyle {
  // inherited
  fill: Paint;
  fillOpacity: number;
  fillRule: 'nonzero' | 'evenodd';
  stroke: Paint;
  strokeWidth: number;
  strokeOpacity: number;
  lineCap: 'butt' | 'round' | 'square';
  lineJoin: 'miter' | 'round' | 'bevel';
  miterLimit: number;
  dash: number[] | null;
  dashOffset: number;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
  textAnchor: 'start' | 'middle' | 'end';
  visible: boolean;
  color: ColorV;
  clipRule: 'nonzero' | 'evenodd';
  markerStart: string | null;
  markerMid: string | null;
  markerEnd: string | null;
  preserveSpace: boolean;
  letterSpacing: number;
  /** Accumulated baseline shift inside a text element (user units, positive = up). */
  baselineShift: number;
  /** dominant-baseline / alignment-baseline keyword. */
  domBaseline: string;
  // not inherited
  opacity: number;
  display: boolean;
  clipPath: string | null;
  mask: string | null;
  filter: string | null;
  stopColor: Paint;
  stopOpacity: number;
  overflowVisible: boolean | null;
  nonScalingStroke: boolean;
  cssTransform: string | null;
  blend: string;
}

const DEFAULT_STYLE: CStyle = {
  fill: PAINT_BLACK,
  fillOpacity: 1,
  fillRule: 'nonzero',
  stroke: PAINT_NONE,
  strokeWidth: 1,
  strokeOpacity: 1,
  lineCap: 'butt',
  lineJoin: 'miter',
  miterLimit: 4,
  dash: null,
  dashOffset: 0,
  fontFamily: '',
  fontSize: 16,
  fontWeight: 400,
  fontStyle: 'normal',
  textAnchor: 'start',
  visible: true,
  color: BLACK,
  clipRule: 'nonzero',
  markerStart: null,
  markerMid: null,
  markerEnd: null,
  preserveSpace: false,
  letterSpacing: 0,
  baselineShift: 0,
  domBaseline: 'auto',
  opacity: 1,
  display: true,
  clipPath: null,
  mask: null,
  filter: null,
  stopColor: PAINT_BLACK,
  stopOpacity: 1,
  overflowVisible: null,
  nonScalingStroke: false,
  cssTransform: null,
  blend: 'normal',
};

const PROP_FIELDS: Record<string, Array<keyof CStyle>> = {
  fill: ['fill'],
  'fill-opacity': ['fillOpacity'],
  'fill-rule': ['fillRule'],
  stroke: ['stroke'],
  'stroke-width': ['strokeWidth'],
  'stroke-opacity': ['strokeOpacity'],
  'stroke-linecap': ['lineCap'],
  'stroke-linejoin': ['lineJoin'],
  'stroke-miterlimit': ['miterLimit'],
  'stroke-dasharray': ['dash'],
  'stroke-dashoffset': ['dashOffset'],
  'font-family': ['fontFamily'],
  'font-weight': ['fontWeight'],
  'font-style': ['fontStyle'],
  'text-anchor': ['textAnchor'],
  visibility: ['visible'],
  color: ['color'],
  'clip-rule': ['clipRule'],
  'marker-start': ['markerStart'],
  'marker-mid': ['markerMid'],
  'marker-end': ['markerEnd'],
  'letter-spacing': ['letterSpacing'],
  opacity: ['opacity'],
  display: ['display'],
  'clip-path': ['clipPath'],
  mask: ['mask'],
  filter: ['filter'],
  'stop-color': ['stopColor'],
  'stop-opacity': ['stopOpacity'],
  overflow: ['overflowVisible'],
};

function copyFields(target: CStyle, source: CStyle, fields: Array<keyof CStyle>): void {
  const t = target as unknown as Record<string, unknown>;
  const s = source as unknown as Record<string, unknown>;
  for (const f of fields) t[f] = s[f];
}

const FONT_SIZE_KEYWORDS: Record<string, number> = {
  'xx-small': 9,
  'x-small': 10,
  small: 13,
  medium: 16,
  large: 18,
  'x-large': 24,
  'xx-large': 32,
  'xxx-large': 48,
};

function parseFontSize(v: string, parentSize: number): number | null {
  const t = v.trim().toLowerCase();
  if (t in FONT_SIZE_KEYWORDS) return FONT_SIZE_KEYWORDS[t];
  if (t === 'smaller') return parentSize / 1.2;
  if (t === 'larger') return parentSize * 1.2;
  const l = parseLengthUnit(t);
  if (!l || l.value < 0) return null;
  if (l.unit === '%') return (l.value / 100) * parentSize;
  if (l.unit === 'em' || l.unit === 'rem') return l.value * parentSize;
  if (l.unit === 'ex') return l.value * parentSize * 0.5;
  if (l.unit in ABS_UNIT_PX) return l.value * ABS_UNIT_PX[l.unit];
  return null;
}

function parseFontWeight(v: string, parent: number): number | null {
  const t = v.trim().toLowerCase();
  if (t === 'normal') return 400;
  if (t === 'bold') return 700;
  if (t === 'bolder') return parent >= 600 ? 900 : 700;
  if (t === 'lighter') return parent >= 600 ? 400 : 100;
  const n = Number(t);
  return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : null;
}

/** Split the CSS `font` shorthand into longhands (best effort). */
function expandFontShorthand(v: string): Array<[string, string]> {
  const t = v.trim();
  const m = /^((?:(?:italic|oblique|normal|bold|bolder|lighter|small-caps|[1-9]00)\s+)*)([\d.]+(?:px|pt|pc|mm|cm|in|em|ex|%|rem)?|xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger)(?:\s*\/\s*\S+)?\s+(.+)$/i.exec(
    t,
  );
  if (!m) return [];
  const out: Array<[string, string]> = [['font-size', m[2]], ['font-family', m[3]]];
  let weight = 'normal';
  let style = 'normal';
  for (const tok of m[1].trim().split(/\s+/).filter(Boolean)) {
    const lt = tok.toLowerCase();
    if (lt === 'italic' || lt === 'oblique') style = 'italic';
    else if (lt === 'bold' || lt === 'bolder' || lt === 'lighter' || /^[1-9]00$/.test(lt)) weight = lt;
  }
  out.push(['font-weight', weight], ['font-style', style]);
  return out;
}

function parseDashArray(v: string, s: CStyle, vp: Viewport): number[] | null | undefined {
  const t = v.trim();
  if (t === 'none') return null;
  const parts = t.split(/[\s,]+/).filter(Boolean);
  const vals: number[] = [];
  for (const p of parts) {
    const n = toUser(p, 'o', vp, s.fontSize);
    if (n === null || n < 0) return undefined;
    vals.push(n);
  }
  if (!vals.length || vals.every((x) => x === 0)) return null;
  return vals.length % 2 === 1 ? vals.concat(vals) : vals;
}

// ---------------------------------------------------------------- fonts

const STYLE_WORDS_BOLD = /(bold|black|heavy|semibold|demibold|demi|extrabold|ultrabold)/i;
const STYLE_WORDS_ITALIC = /(italic|oblique|^it$)/i;

interface FontInfo {
  family: string | undefined;
  bold: boolean;
  italic: boolean;
}

/**
 * Clean a CSS font-family list; convert PostScript names that Illustrator writes
 * (`ArialMT`, `Arial-BoldMT`, `MyriadPro-Regular`) into family names plus weight/style hints.
 */
function normalizeFontFamily(raw: string): FontInfo {
  const fams = splitTopLevel(raw, 44)
    .map((f) => f.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean);
  if (!fams.length) return { family: undefined, bold: false, italic: false };
  let bold = false;
  let italic = false;
  const out: string[] = [];
  for (let idx = 0; idx < fams.length; idx++) {
    const f = fams[idx];
    if (idx === 0 && !/\s/.test(f) && (/-/.test(f) || /(PSMT|MT|PS)$/.test(f))) {
      const hy = f.indexOf('-');
      let base = hy === -1 ? f : f.slice(0, hy);
      const styleWord = hy === -1 ? '' : f.slice(hy + 1);
      const hadSuffix = /(PSMT|MT|PS)$/.test(base) || /(PSMT|MT|PS)$/.test(styleWord);
      base = base.replace(/(PSMT|PS|MT)$/, '');
      const sw = styleWord.replace(/(PSMT|PS|MT)$/, '');
      const known = /^(regular|roman|book|normal|medium|light|thin|bold|black|heavy|semibold|demibold|demi|extrabold|ultrabold|italic|oblique|it|bolditalic|boldoblique|boldit|semibolditalic|lightitalic|mediumitalic|condensed|cond|narrow)$/i.test(
        sw,
      );
      if ((known || hadSuffix) && base) {
        if (STYLE_WORDS_BOLD.test(sw)) bold = true;
        if (STYLE_WORDS_ITALIC.test(sw) || /italic|oblique/i.test(sw)) italic = true;
        const spaced = base.replace(/([a-z])([A-Z])/g, '$1 $2');
        out.push(spaced);
        if (spaced !== f) out.push(f);
        continue;
      }
    }
    out.push(f);
  }
  const family = out.map((f) => (f.includes(',') ? `'${f}'` : f)).join(', ');
  return { family, bold, italic };
}

// ============================================================================
// Source application detection
// ============================================================================

function detectSourceApp(parsed: ParsedXml, root: XmlElement, ns: Map<string, string>, src: string): string | undefined {
  const uris = [...ns.values()].join(' ').toLowerCase();
  const comments = parsed.comments.join('\n');
  if (uris.includes('inkscape') || uris.includes('sodipodi') || root.attrs['inkscape:version'] !== undefined) {
    const v = root.attrs['inkscape:version'];
    return v ? `Inkscape ${v.trim().split(/\s+/)[0]}` : 'Inkscape';
  }
  const ai = /Generator:\s*Adobe Illustrator\s*([\d.]+)?/i.exec(comments);
  if (
    ai ||
    uris.includes('ns.adobe.com/adobeillustrator') ||
    uris.includes('ns.adobe.com/extensibility') ||
    parsed.entities.has('ns_extend') ||
    parsed.entities.has('ns_ai')
  ) {
    return ai?.[1] ? `Adobe Illustrator ${ai[1]}` : 'Adobe Illustrator';
  }
  // Gather metadata-ish text and identifiers.
  let meta = comments;
  let bio = false;
  let count = 0;
  walkElements(root, (el) => {
    if (bio || count++ > 20000) return false;
    const l = el.local.toLowerCase();
    if (l === 'metadata' || l === 'title' || l === 'desc' || l === 'creator' || l === 'description' || l === 'generator') {
      for (const c of el.children) if (!isEl(c) && meta.length < 20000) meta += `\n${c.text.slice(0, 2000)}`;
    }
    for (const k of ['id', 'class', 'data-name', 'generator', 'content']) {
      const v = el.attrs[k];
      if (v && v.length < 500 && v.toLowerCase().includes('biorender')) bio = true;
    }
    return true;
  });
  const head = (src.length > 200_000 ? src.slice(0, 100_000) + src.slice(-100_000) : src).toLowerCase();
  if (bio || /biorender/i.test(meta) || uris.includes('biorender') || head.includes('biorender')) return 'BioRender';
  if (/canvas\s*(x|draw|gfx|\d+)\b|acd\s*systems|canvasgfx|deneba/i.test(meta) || /generator[^>\n]{0,40}canvas/i.test(head)) return 'Canvas X';
  if (uris.includes('serif.com')) return 'Affinity Designer';
  if (/Generator:\s*Sketch/i.test(comments)) return 'Sketch';
  if (/CorelDRAW/i.test(comments) || uris.includes('corel')) return 'CorelDRAW';
  if (/matplotlib/i.test(meta)) return 'Matplotlib';
  if (/Created with Figma|figma/i.test(comments)) return 'Figma';
  return undefined;
}

// ============================================================================
// Converter
// ============================================================================

interface ResolvedPaint {
  paint: VectorPaint | null;
  /** Extra alpha from rgba() / single-stop gradients, multiplied into fill/stroke opacity. */
  alpha: number;
}

interface Ctx {
  /** Computed style of the parent (inheritance source). */
  style: CStyle;
  /** Parent user space → drawing (root) space. */
  ctm: Matrix2D;
  vp: Viewport;
  depth: number;
  useStack: XmlElement[];
  /** Geometry-only pass (bbox of rasterised elements): no rasters, no warnings. */
  geometryOnly: boolean;
  contextFill: ResolvedPaint | null;
  contextStroke: ResolvedPaint | null;
  markerDepth: number;
  /** Convert this element as if it had no filter (vector part of a split drop shadow). */
  ignoreFilterOn?: XmlElement;
}

const RENDERABLE = new Set([
  'g',
  'a',
  'switch',
  'svg',
  'use',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'image',
  'flowRoot',
]);

const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const MARKABLE = new Set(['path', 'line', 'polyline', 'polygon']);

const SILENT_NON_RENDERING = new Set([
  'defs',
  'symbol',
  'clipPath',
  'mask',
  'pattern',
  'marker',
  'linearGradient',
  'radialGradient',
  'meshgradient',
  'meshGradient',
  'hatch',
  'solidcolor',
  'solidColor',
  'filter',
  'style',
  'title',
  'desc',
  'metadata',
  'font',
  'font-face',
  'glyph',
  'missing-glyph',
  'cursor',
  'view',
  'stop',
  'color-profile',
]);

interface PaintOwner {
  /** Lazily computed geometry bbox for objectBoundingBox paint servers. */
  bbox: () => Box | null;
  vp: Viewport;
}

class SvgConverter {
  readonly warnings = new NoteList();
  readonly pending: PendingRaster[] = [];
  readonly rasterized: string[] = [];
  private silent = 0;
  private rasterSeq = 0;
  private useCount = 0;
  private readonly cascadeCache = new Map<XmlElement, Map<string, string>>();
  private readonly treeStyleCache = new Map<XmlElement, CStyle>();
  private readonly imageCache = new Map<XmlElement, EmbeddedImage | null>();
  /** Replacement markup for specific elements while a fragment is being serialised. */
  private overrides: Map<XmlElement, string> | null = null;

  constructor(
    private readonly root: XmlElement,
    private readonly ids: Map<string, XmlElement>,
    private readonly sheet: StyleSheet,
    private readonly rootVp: Viewport,
  ) {}

  warn(msg: string): void {
    if (this.silent === 0) this.warnings.add(msg);
  }

  // ------------------------------------------------------------ cascade

  cascade(el: XmlElement): Map<string, string> {
    const cached = this.cascadeCache.get(el);
    if (cached) return cached;
    const weights = new Map<string, { v: string; w: number }>();
    const set = (prop: string, value: string, w: number): void => {
      const apply = (p: string, v: string): void => {
        const cur = weights.get(p);
        if (!cur || w >= cur.w) weights.set(p, { v, w });
      };
      if (prop === 'font') {
        for (const [p, v] of expandFontShorthand(value)) apply(p, v);
        return;
      }
      if (prop === 'marker') {
        apply('marker-start', value);
        apply('marker-mid', value);
        apply('marker-end', value);
        return;
      }
      apply(prop, value);
    };
    for (const name in el.attrs) {
      if (PRESENTATION_ATTRIBUTES.has(name)) set(name, el.attrs[name].trim(), 0);
    }
    for (const r of this.sheet.matching(el, this.root)) {
      for (const d of r.decls) set(d.prop, d.value, (d.important ? 2e14 : 1) + r.sel.spec * 1e7 + r.order);
    }
    const inline = el.attrs.style;
    if (inline) for (const d of parseDeclarations(inline)) set(d.prop, d.value, d.important ? 9e14 : 1e14);
    const out = new Map<string, string>();
    for (const [k, v] of weights) out.set(k, v.v);
    this.cascadeCache.set(el, out);
    return out;
  }

  computeStyle(el: XmlElement, parent: CStyle, vp: Viewport): CStyle {
    const d = this.cascade(el);
    const s: CStyle = {
      ...parent,
      opacity: 1,
      display: true,
      clipPath: null,
      mask: null,
      filter: null,
      stopColor: PAINT_BLACK,
      stopOpacity: 1,
      overflowVisible: null,
      nonScalingStroke: false,
      cssTransform: null,
      blend: 'normal',
      baselineShift: el.local === 'text' ? 0 : parent.baselineShift,
    };
    const xs = el.attrs['xml:space'];
    if (xs === 'preserve') s.preserveSpace = true;
    else if (xs === 'default') s.preserveSpace = false;
    if (d.size === 0) return s;
    const fsRaw = d.get('font-size');
    if (fsRaw !== undefined) {
      if (fsRaw === 'inherit') s.fontSize = parent.fontSize;
      else {
        const fsz = parseFontSize(fsRaw, parent.fontSize);
        if (fsz !== null) s.fontSize = fsz;
      }
    }
    for (const [prop, v] of d) {
      if (prop === 'font-size') continue;
      if (v === 'inherit' || v === 'unset' || v === 'initial') {
        const f = PROP_FIELDS[prop];
        if (f) copyFields(s, v === 'initial' ? DEFAULT_STYLE : parent, f);
        continue;
      }
      switch (prop) {
        case 'fill':
        case 'stroke': {
          const p = parsePaint(v);
          if (p) {
            if (prop === 'fill') s.fill = p;
            else s.stroke = p;
          }
          break;
        }
        case 'fill-opacity':
        case 'stroke-opacity':
        case 'opacity':
        case 'stop-opacity': {
          const o = parseOpacity(v);
          if (o !== null) {
            if (prop === 'fill-opacity') s.fillOpacity = o;
            else if (prop === 'stroke-opacity') s.strokeOpacity = o;
            else if (prop === 'opacity') s.opacity = o;
            else s.stopOpacity = o;
          }
          break;
        }
        case 'fill-rule':
        case 'clip-rule':
          if (v === 'evenodd' || v === 'nonzero') {
            if (prop === 'fill-rule') s.fillRule = v;
            else s.clipRule = v;
          }
          break;
        case 'stroke-width': {
          const w = toUser(v, 'o', vp, s.fontSize);
          if (w !== null && w >= 0) s.strokeWidth = w;
          break;
        }
        case 'stroke-linecap':
          if (v === 'butt' || v === 'round' || v === 'square') s.lineCap = v;
          break;
        case 'stroke-linejoin':
          if (v === 'round' || v === 'bevel') s.lineJoin = v;
          else if (v === 'miter' || v === 'miter-clip' || v === 'arcs') s.lineJoin = 'miter';
          break;
        case 'stroke-miterlimit': {
          const m = Number(v);
          if (Number.isFinite(m) && m >= 1) s.miterLimit = m;
          break;
        }
        case 'stroke-dasharray': {
          const da = parseDashArray(v, s, vp);
          if (da !== undefined) s.dash = da;
          break;
        }
        case 'stroke-dashoffset': {
          const o = toUser(v, 'o', vp, s.fontSize);
          if (o !== null) s.dashOffset = o;
          break;
        }
        case 'font-family':
          s.fontFamily = v;
          break;
        case 'font-weight': {
          const w = parseFontWeight(v, parent.fontWeight);
          if (w !== null) s.fontWeight = w;
          break;
        }
        case 'font-style': {
          const t = v.toLowerCase();
          if (t.startsWith('italic') || t.startsWith('oblique')) s.fontStyle = 'italic';
          else if (t === 'normal') s.fontStyle = 'normal';
          break;
        }
        case 'text-anchor':
          if (v === 'start' || v === 'middle' || v === 'end') s.textAnchor = v;
          break;
        case 'dominant-baseline':
        case 'alignment-baseline':
          s.domBaseline = v.toLowerCase();
          break;
        case 'visibility':
          if (v === 'hidden' || v === 'collapse') s.visible = false;
          else if (v === 'visible') s.visible = true;
          break;
        case 'display':
          s.display = v.toLowerCase() !== 'none';
          break;
        case 'color': {
          if (v.toLowerCase() === 'currentcolor') break;
          const c = parseColor(v);
          if (c) s.color = c;
          break;
        }
        case 'clip-path':
          s.clipPath = v === 'none' ? null : urlId(v);
          if (v !== 'none' && s.clipPath === null && !/^url\(/i.test(v)) this.warn(`CSS clip-path shape "${shorten(v, 30)}" not supported; ignored`);
          break;
        case 'mask':
          s.mask = v === 'none' ? null : urlId(v);
          break;
        case 'filter':
          s.filter = v === 'none' || !v ? null : v;
          break;
        case 'stop-color': {
          if (v.toLowerCase() === 'currentcolor') s.stopColor = { k: 'current' };
          else {
            const c = parseColor(v);
            if (c) s.stopColor = { k: 'color', c };
          }
          break;
        }
        case 'overflow':
          if (v === 'visible' || v === 'auto') s.overflowVisible = true;
          else if (v === 'hidden' || v === 'scroll' || v === 'clip') s.overflowVisible = false;
          break;
        case 'vector-effect':
          s.nonScalingStroke = v === 'non-scaling-stroke';
          break;
        case 'marker-start':
        case 'marker-mid':
        case 'marker-end': {
          const id = v === 'none' ? null : urlId(v);
          if (prop === 'marker-start') s.markerStart = id;
          else if (prop === 'marker-mid') s.markerMid = id;
          else s.markerEnd = id;
          break;
        }
        case 'baseline-shift': {
          let shift = 0;
          if (v === 'super') shift = parent.fontSize * 0.33;
          else if (v === 'sub') shift = -parent.fontSize * 0.2;
          else if (v !== 'baseline') {
            const l = parseLengthUnit(v);
            if (l && l.unit === '%') shift = (l.value / 100) * s.fontSize;
            else shift = toUser(v, 'o', vp, s.fontSize) ?? 0;
          }
          s.baselineShift = (el.local === 'text' ? 0 : parent.baselineShift) + shift;
          break;
        }
        case 'transform':
          s.cssTransform = v;
          break;
        case 'mix-blend-mode':
          s.blend = v;
          break;
        case 'white-space':
          if (/^pre/.test(v) || v === 'break-spaces') s.preserveSpace = true;
          else if (v === 'normal' || v === 'nowrap') s.preserveSpace = false;
          break;
        case 'letter-spacing': {
          const ls = v === 'normal' ? 0 : toUser(v, 'o', vp, s.fontSize);
          if (ls !== null) s.letterSpacing = ls;
          break;
        }
        default:
          break;
      }
    }
    return s;
  }

  /** Computed style of an element in its original tree position (markers, gradients, clipPaths). */
  styleInTree(el: XmlElement): CStyle {
    const cached = this.treeStyleCache.get(el);
    if (cached) return cached;
    const chain: XmlElement[] = [];
    for (let p: XmlElement | null = el; p && p.name !== '#document'; p = p.parent) {
      if (this.treeStyleCache.has(p)) break;
      chain.push(p);
    }
    const top = chain.length ? chain[chain.length - 1].parent : el;
    let st = top && top.name !== '#document' ? (this.treeStyleCache.get(top) ?? DEFAULT_STYLE) : DEFAULT_STYLE;
    if (!chain.length) return st;
    for (let k = chain.length - 1; k >= 0; k--) {
      st = this.computeStyle(chain[k], st, this.rootVp);
      this.treeStyleCache.set(chain[k], st);
    }
    return st;
  }

  elementTransform(el: XmlElement, s: CStyle): Matrix2D {
    const t = s.cssTransform ? parseTransform(s.cssTransform) : parseTransform(el.attrs.transform);
    return t ?? IDENTITY_MATRIX;
  }

  len(el: XmlElement, name: string, axis: 'x' | 'y' | 'o', vp: Viewport, s: CStyle, def = 0): number {
    const v = toUser(el.attrs[name], axis, vp, s.fontSize);
    return v === null ? def : v;
  }

  // ------------------------------------------------------------ paints

  resolvePaint(p: Paint, s: CStyle, owner: PaintOwner, ctx: Ctx, el: XmlElement): ResolvedPaint {
    switch (p.k) {
      case 'none':
        return { paint: null, alpha: 1 };
      case 'color':
        return { paint: { type: 'solid', color: p.c.hex }, alpha: p.c.a };
      case 'current':
        return { paint: { type: 'solid', color: s.color.hex }, alpha: s.color.a };
      case 'ctx': {
        const c = p.which === 'fill' ? ctx.contextFill : ctx.contextStroke;
        if (!c || !c.paint) return { paint: null, alpha: 1 };
        if (c.paint.type !== 'solid') {
          const first = c.paint.stops[0];
          return { paint: { type: 'solid', color: first ? first.color : '#000000' }, alpha: c.alpha * (first?.opacity ?? 1) };
        }
        return c;
      }
      case 'url': {
        const target = this.ids.get(p.id);
        if (!target) {
          if (p.fb) return this.resolvePaint(p.fb, s, owner, ctx, el);
          this.warn(`paint server #${p.id} not found; painted as none`);
          return { paint: null, alpha: 1 };
        }
        if (target.local === 'linearGradient' || target.local === 'radialGradient') return this.buildGradient(target, owner);
        if (target.local === 'solidcolor' || target.local === 'solidColor') {
          const d = this.cascade(target);
          const c = parseColor(d.get('solid-color') ?? '#000000') ?? BLACK;
          const op = parseOpacity(d.get('solid-opacity') ?? '1') ?? 1;
          return { paint: { type: 'solid', color: c.hex }, alpha: c.a * op };
        }
        // Pattern / mesh / hatch: normally turned into a raster before we get here.
        if (!ctx.geometryOnly) this.warn(`<${target.local}> paint on ${describeElement(el)} replaced by a solid colour`);
        return { paint: { type: 'solid', color: this.firstColorIn(target) }, alpha: 1 };
      }
    }
  }

  private firstColorIn(el: XmlElement): string {
    let found: string | null = null;
    walkElements(el, (e) => {
      if (found) return false;
      if (e === el) return true;
      const d = this.cascade(e);
      for (const k of ['stop-color', 'fill', 'stroke']) {
        const v = d.get(k);
        const c = v ? parseColor(v) : null;
        if (c && c.a > 0) {
          found = c.hex;
          return false;
        }
      }
      return true;
    });
    return found ?? '#808080';
  }

  private gradientChain(el: XmlElement): XmlElement[] {
    const chain: XmlElement[] = [];
    const seen = new Set<XmlElement>();
    let cur: XmlElement | undefined = el;
    while (cur && !seen.has(cur) && chain.length < 32) {
      seen.add(cur);
      chain.push(cur);
      const h = getHref(cur);
      cur = h && h.startsWith('#') ? this.ids.get(h.slice(1)) : undefined;
      if (cur && cur.local !== 'linearGradient' && cur.local !== 'radialGradient') break;
    }
    return chain;
  }

  buildGradient(el: XmlElement, owner: PaintOwner): ResolvedPaint {
    const chain = this.gradientChain(el);
    const attr = (name: string): string | undefined => {
      for (const g of chain) {
        const v = g.attrs[name];
        if (v !== undefined) return v;
      }
      return undefined;
    };
    const stopParent = chain.find((g) => g.children.some((c) => isEl(c) && c.local === 'stop'));
    const stops: VectorGradientStop[] = [];
    if (stopParent) {
      const gStyle = this.styleInTree(stopParent);
      let last = 0;
      for (const c of stopParent.children) {
        if (!isEl(c) || c.local !== 'stop' || !c.svg) continue;
        const st = this.computeStyle(c, gStyle, this.rootVp);
        let off = Math.max(0, Math.min(1, parseFraction(c.attrs.offset ?? this.cascade(c).get('offset'), 0)));
        off = Math.max(off, last);
        last = off;
        const col = st.stopColor.k === 'color' ? st.stopColor.c : st.stopColor.k === 'current' ? st.color : BLACK;
        const opacity = st.stopOpacity * col.a;
        const stop: VectorGradientStop = { offset: off, color: col.hex };
        if (opacity < 1) stop.opacity = opacity;
        stops.push(stop);
      }
    }
    if (!stops.length) return { paint: null, alpha: 1 };
    const solidOf = (stop: VectorGradientStop): ResolvedPaint => ({ paint: { type: 'solid', color: stop.color }, alpha: stop.opacity ?? 1 });
    if (stops.length === 1) return solidOf(stops[0]);
    const obb = attr('gradientUnits') !== 'userSpaceOnUse';
    const gt = parseTransform(attr('gradientTransform'));
    let base: Matrix2D | null = null;
    if (obb) {
      const b = owner.bbox();
      if (!b || !boxValid(b) || b.x1 - b.x0 <= 0 || b.y1 - b.y0 <= 0) return { paint: null, alpha: 1 };
      base = [b.x1 - b.x0, 0, 0, b.y1 - b.y0, b.x0, b.y0];
    }
    const transform = base ? (gt ? multiplyMatrix2D(base, gt) : base) : gt;
    const coord = (name: string, def: string, axis: 'x' | 'y' | 'o'): number => {
      const raw = attr(name) ?? def;
      if (obb) return parseFraction(raw, parseFraction(def, 0));
      return toUser(raw, axis, owner.vp, 16) ?? toUser(def, axis, owner.vp, 16) ?? 0;
    };
    const spreadRaw = attr('spreadMethod');
    const spread = spreadRaw === 'reflect' || spreadRaw === 'repeat' ? spreadRaw : undefined;
    if (el.local === 'linearGradient') {
      const x1 = coord('x1', '0%', 'x');
      const y1 = coord('y1', '0%', 'y');
      const x2 = coord('x2', '100%', 'x');
      const y2 = coord('y2', '0%', 'y');
      if (x1 === x2 && y1 === y2) return solidOf(stops[stops.length - 1]);
      const paint: VectorPaint = { type: 'linear', x1, y1, x2, y2, stops };
      if (transform) paint.transform = transform;
      if (spread) paint.spread = spread;
      return { paint, alpha: 1 };
    }
    const cx = coord('cx', '50%', 'x');
    const cy = coord('cy', '50%', 'y');
    const r = coord('r', '50%', 'o');
    if (!(r > 0)) return solidOf(stops[stops.length - 1]);
    const fx = attr('fx') !== undefined ? coord('fx', '50%', 'x') : cx;
    const fy = attr('fy') !== undefined ? coord('fy', '50%', 'y') : cy;
    const paint: VectorPaint = { type: 'radial', cx, cy, r, stops };
    if (fx !== cx || fy !== cy) {
      paint.fx = fx;
      paint.fy = fy;
    }
    if (transform) paint.transform = transform;
    if (spread) paint.spread = spread;
    return { paint, alpha: 1 };
  }

  // ------------------------------------------------------------ rasterisation decisions

  private paintNeedsRaster(p: Paint): string | null {
    if (p.k !== 'url') return null;
    const t = this.ids.get(p.id);
    if (!t) return null;
    const l = t.local;
    if (l === 'pattern') return 'pattern paint';
    if (l === 'meshgradient' || l === 'meshGradient') return 'mesh gradient';
    if (l === 'hatch') return 'hatch paint';
    return null;
  }

  private filterDescription(f: string): string | null {
    const id = urlId(f);
    if (id === null) {
      if (/^url\(/i.test(f.trim())) return null;
      return `CSS filter ${shorten(f, 40)}`;
    }
    const fe = this.ids.get(id);
    if (!fe || fe.local !== 'filter') {
      this.warn(`filter #${id} not found; ignored`);
      return null;
    }
    const prims = new Set<string>();
    for (const c of fe.children) if (isEl(c)) prims.add(c.local);
    if (!prims.size) return null; // empty filter: SVG renders nothing… treat as no-op
    return `filter ${[...prims].join(', ')}`;
  }

  rasterReason(el: XmlElement, s: CStyle): string | null {
    const reasons: string[] = [];
    if (s.filter) {
      const f = this.filterDescription(s.filter);
      if (f) reasons.push(f);
    }
    if (s.mask) {
      const m = this.ids.get(s.mask);
      if (m && m.local === 'mask') reasons.push('mask');
      else this.warn(`mask #${s.mask} not found; ignored`);
    }
    const l = el.local;
    if (SHAPES.has(l) || l === 'text') {
      const f = this.paintNeedsRaster(s.fill);
      if (f) reasons.push(`${f} (fill)`);
      const st = s.strokeWidth > 0 ? this.paintNeedsRaster(s.stroke) : null;
      if (st) reasons.push(`${st} (stroke)`);
    }
    if (l === 'image') {
      const info = this.imageInfo(el);
      if (info && info.kind !== 'png' && info.kind !== 'jpeg') reasons.push(`${info.kind.toUpperCase()} picture (needs conversion to PNG)`);
      else if (info && (info.width <= 0 || info.height <= 0)) reasons.push('picture with unreadable header');
    }
    return reasons.length ? reasons.join(' and ') : null;
  }

  // ------------------------------------------------------------ tree walk

  convertChildren(parent: XmlElement, ctx: Ctx): VectorItem[] {
    const out: VectorItem[] = [];
    for (const ch of parent.children) {
      if (!isEl(ch)) continue;
      const item = this.convertElement(ch, ctx);
      if (item) out.push(item);
    }
    return out;
  }

  convertElement(el: XmlElement, ctx: Ctx): VectorItem | null {
    if (!el.svg) return null; // foreign namespaces: sodipodi:namedview, i:pgf, rdf:RDF, …
    const local = el.local;
    if (!RENDERABLE.has(local)) {
      if (!SILENT_NON_RENDERING.has(local) && !local.startsWith('fe')) this.warn(`unsupported element <${local}> ignored`);
      return null;
    }
    if (ctx.depth > MAX_RENDER_DEPTH) {
      this.warn(`content nested deeper than ${MAX_RENDER_DEPTH} levels skipped`);
      return null;
    }
    let s = this.computeStyle(el, ctx.style, ctx.vp);
    if (!s.display) return null;
    if (s.opacity <= 0) return null;
    if (ctx.ignoreFilterOn === el) s = { ...s, filter: null };
    if (!ctx.geometryOnly) {
      const split = this.shadowSplit(el, s);
      if (split) return this.convertSplitShadow(el, s, ctx, split);
      const reason = this.rasterReason(el, s);
      if (reason) return this.placeholder(el, s, ctx, reason);
      if (s.blend && s.blend !== 'normal') this.warn(`mix-blend-mode ${s.blend} not supported; drawn as normal`);
    }
    switch (local) {
      case 'g':
      case 'a':
      case 'switch':
        return this.convertGroup(el, s, ctx);
      case 'svg':
        return this.convertViewport(el, s, ctx, null);
      case 'use':
        return this.convertUse(el, s, ctx);
      case 'text':
        return this.convertText(el, s, ctx);
      case 'image':
        return this.convertImage(el, s, ctx);
      case 'flowRoot':
        return this.convertFlowRoot(el, s, ctx);
      default:
        return this.convertShape(el, s, ctx);
    }
  }

  childCtx(ctx: Ctx, s: CStyle, m: Matrix2D, vp?: Viewport): Ctx {
    return { ...ctx, style: s, ctm: multiplyMatrix2D(ctx.ctm, m), depth: ctx.depth + 1, vp: vp ?? ctx.vp };
  }

  /**
   * Apply an element's transform, opacity and clip-path to its content. Content items live in the
   * element's local space (inside `T`).
   */
  finish(el: XmlElement, s: CStyle, ctx: Ctx, T: Matrix2D, items: VectorItem[], outerIdWins = false): VectorItem | null {
    if (!items.length) return null;
    let clips: VectorClip[] = [];
    if (s.clipPath) {
      const res = this.resolveClipRef(s.clipPath, items, ctx, 0);
      if (res === null) return null;
      clips = res;
    }
    const opacity = s.opacity < 1 ? s.opacity : undefined;
    const sourceId = sourceIdOf(el);
    const hasT = !isIdentity(T);
    if (!clips.length && items.length === 1) {
      const it = items[0];
      if (hasT) it.transform = it.transform ? multiplyMatrix2D(T, it.transform) : T;
      if (opacity !== undefined) it.opacity = (it.opacity ?? 1) * opacity;
      if (sourceId && (outerIdWins || !it.sourceId)) it.sourceId = sourceId;
      return it;
    }
    let inner: VectorItem[] = items;
    for (let k = clips.length - 1; k >= 1; k--) inner = [{ type: 'group', items: inner, clip: clips[k] }];
    const g: VectorGroupItem = { type: 'group', items: inner };
    if (hasT) g.transform = T;
    if (opacity !== undefined) g.opacity = opacity;
    if (clips.length) g.clip = clips[0];
    if (sourceId) g.sourceId = sourceId;
    return g;
  }

  convertGroup(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    const T = this.elementTransform(el, s);
    const cctx = this.childCtx(ctx, s, T);
    let items: VectorItem[];
    if (el.local === 'switch') {
      items = [];
      const chosen = this.switchChild(el);
      if (chosen) {
        const it = this.convertElement(chosen, cctx);
        if (it) items.push(it);
      }
    } else items = this.convertChildren(el, cctx);
    return this.finish(el, s, ctx, T, items);
  }

  private switchChild(el: XmlElement): XmlElement | null {
    for (const c of el.children) {
      if (!isEl(c) || !c.svg) continue;
      const ext = c.attrs.requiredExtensions;
      if (ext !== undefined && ext.trim() !== '') continue;
      const feats = c.attrs.requiredFeatures;
      if (feats !== undefined && feats.trim() === '') continue;
      const lang = c.attrs.systemLanguage;
      if (lang !== undefined && !lang.split(/[\s,]+/).some((l) => /^en\b/i.test(l))) continue;
      return c;
    }
    return null;
  }

  /** Nested `<svg>` or a `<symbol>` / `<svg>` instantiated by `<use>`. */
  convertViewport(el: XmlElement, s: CStyle, ctx: Ctx, use: XmlElement | null): VectorItem | null {
    const vp = ctx.vp;
    const x = el.local === 'svg' || el.attrs.x !== undefined ? this.len(el, 'x', 'x', vp, s) : 0;
    const y = el.local === 'svg' || el.attrs.y !== undefined ? this.len(el, 'y', 'y', vp, s) : 0;
    const wRaw = (use && use.attrs.width) ?? el.attrs.width;
    const hRaw = (use && use.attrs.height) ?? el.attrs.height;
    const w = wRaw === undefined || wRaw === 'auto' ? vp.w : (toUser(wRaw, 'x', vp, s.fontSize) ?? vp.w);
    const h = hRaw === undefined || hRaw === 'auto' ? vp.h : (toUser(hRaw, 'y', vp, s.fontSize) ?? vp.h);
    if (!(w > 0) || !(h > 0)) return null;
    const vb = parseViewBox(el.attrs.viewBox);
    const par = parseAspectRatio(el.attrs.preserveAspectRatio);
    const VT = viewportTransform(vb, par, x, y, w, h);
    const T = el.local === 'svg' ? this.elementTransform(el, s) : IDENTITY_MATRIX;
    const M = multiplyMatrix2D(T, VT);
    const childVp: Viewport = vb ? { w: vb.width, h: vb.height } : { w, h };
    const items = this.convertChildren(el, this.childCtx(ctx, s, M, childVp));
    if (!items.length) return null;
    const g: VectorGroupItem = { type: 'group', items };
    if (!isIdentity(M)) g.transform = M;
    const clipToViewport = s.overflowVisible !== true && (el.local === 'svg' || vb !== null);
    if (clipToViewport) {
      const inv = invertMatrix2D(VT);
      if (inv) g.clip = { commands: transformCommands(rectCommands(x, y, w, h), inv) };
    }
    const sid = sourceIdOf(el);
    if (sid) g.sourceId = sid;
    return this.finish(el, { ...s, cssTransform: null }, ctx, IDENTITY_MATRIX, [g]);
  }

  convertUse(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    const href = getHref(el);
    if (!href || !href.startsWith('#')) return null;
    let id = href.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* keep raw */
    }
    const target = this.ids.get(id);
    if (!target) {
      this.warn(`<use> target #${shorten(id, 40)} not found`);
      return null;
    }
    if (!target.svg) return null;
    if (ctx.useStack.includes(target) || isDescendantOrSelf(el, target)) {
      this.warn(`circular <use> reference to #${shorten(id, 40)} skipped`);
      return null;
    }
    if (++this.useCount > MAX_USE_EXPANSIONS) {
      this.warn(`more than ${MAX_USE_EXPANSIONS} <use> instances; the rest were skipped`);
      return null;
    }
    const x = this.len(el, 'x', 'x', ctx.vp, s);
    const y = this.len(el, 'y', 'y', ctx.vp, s);
    const T = multiplyMatrix2D(this.elementTransform(el, s), translateM(x, y));
    const inner: Ctx = { ...this.childCtx(ctx, s, T), useStack: [...ctx.useStack, target] };
    let item: VectorItem | null;
    if (target.local === 'symbol' || target.local === 'svg') {
      const ts = this.computeStyle(target, s, inner.vp);
      item = this.convertViewport(target, { ...ts, display: true }, inner, el);
    } else item = this.convertElement(target, inner);
    if (!item) return null;
    return this.finish(el, s, ctx, T, [item], true);
  }

  // ------------------------------------------------------------ clipping

  resolveClipRef(id: string, items: VectorItem[], ctx: Ctx, depth: number): VectorClip[] | null {
    const cp = this.ids.get(id);
    if (!cp || cp.local !== 'clipPath') {
      this.warn(`clip-path #${shorten(id, 40)} not found; ignored`);
      return [];
    }
    if (depth > 4) return [];
    const bbox = (): Box => {
      const b = emptyBox();
      addItemsToBox(b, items, IDENTITY_MATRIX, false);
      return b;
    };
    const cpStyle = this.styleInTree(cp);
    let M = parseTransform(cpStyle.cssTransform ?? cp.attrs.transform) ?? IDENTITY_MATRIX;
    if (cp.attrs.clipPathUnits === 'objectBoundingBox') {
      const b = bbox();
      if (!boxValid(b)) return null;
      M = multiplyMatrix2D(M, [b.x1 - b.x0, 0, 0, b.y1 - b.y0, b.x0, b.y0]);
    }
    const shapes: Array<{ cmds: PathCommand[]; rule: 'nonzero' | 'evenodd' }> = [];
    for (const c of cp.children) if (isEl(c)) this.collectClipShapes(c, cpStyle, M, ctx, shapes, 0);
    if (!shapes.length) return null; // an empty clip path hides the element
    let clip: VectorClip;
    if (shapes.length === 1) {
      clip = { commands: shapes[0].cmds };
      if (shapes[0].rule === 'evenodd') clip.fillRule = 'evenodd';
    } else {
      const commands: PathCommand[] = [];
      let mixed = false;
      for (const sh of shapes) {
        const subpaths = sh.cmds.filter((c) => c.op === 'M').length;
        if (subpaths === 1 && signedArea(sh.cmds) < 0) pushAll(commands, reverseSinglePath(sh.cmds));
        else {
          if (subpaths > 1 && sh.rule === 'evenodd') mixed = true;
          pushAll(commands, sh.cmds);
        }
      }
      if (mixed) this.warn('clip path made of several even-odd shapes approximated as their union');
      clip = { commands };
    }
    const out: VectorClip[] = [clip];
    if (cpStyle.clipPath && cpStyle.clipPath !== id) {
      const nested = this.resolveClipRef(cpStyle.clipPath, items, ctx, depth + 1);
      if (nested === null) return null;
      pushAll(out, nested);
    }
    return out;
  }

  private collectClipShapes(
    el: XmlElement,
    parentStyle: CStyle,
    M: Matrix2D,
    ctx: Ctx,
    out: Array<{ cmds: PathCommand[]; rule: 'nonzero' | 'evenodd' }>,
    depth: number,
  ): void {
    if (!el.svg || depth > 16) return;
    const s = this.computeStyle(el, parentStyle, ctx.vp);
    if (!s.display) return;
    const T = multiplyMatrix2D(M, this.elementTransform(el, s));
    if (s.clipPath) this.warn('clip-path on a clipPath child ignored');
    const l = el.local;
    if (SHAPES.has(l)) {
      if (!s.visible || l === 'line') return;
      const cmds = this.shapeCommands(el, s, ctx.vp);
      if (cmds && cmds.length) out.push({ cmds: transformCommands(cmds, T), rule: s.clipRule });
      return;
    }
    if (l === 'use') {
      const h = getHref(el);
      const t = h && h.startsWith('#') ? this.ids.get(h.slice(1)) : undefined;
      if (!t || isDescendantOrSelf(el, t)) return;
      const x = this.len(el, 'x', 'x', ctx.vp, s);
      const y = this.len(el, 'y', 'y', ctx.vp, s);
      this.collectClipShapes(t, s, multiplyMatrix2D(T, translateM(x, y)), ctx, out, depth + 1);
      return;
    }
    if (l === 'g' || l === 'a') {
      for (const c of el.children) if (isEl(c)) this.collectClipShapes(c, s, T, ctx, out, depth + 1);
      return;
    }
    if (l === 'text') {
      this.warn('text used as a clip path is not supported; ignored');
      return;
    }
  }

  // ------------------------------------------------------------ shapes

  shapeCommands(el: XmlElement, s: CStyle, vp: Viewport): PathCommand[] | null {
    const L = (n: string, axis: 'x' | 'y' | 'o', def = 0): number => this.len(el, n, axis, vp, s, def);
    switch (el.local) {
      case 'path':
        return parseSvgPathData(el.attrs.d ?? '');
      case 'rect': {
        const x = L('x', 'x');
        const y = L('y', 'y');
        const w = L('width', 'x');
        const h = L('height', 'y');
        if (!(w > 0) || !(h > 0)) return null;
        const rxA = el.attrs.rx !== undefined && el.attrs.rx !== 'auto' ? toUser(el.attrs.rx, 'x', vp, s.fontSize) : null;
        const ryA = el.attrs.ry !== undefined && el.attrs.ry !== 'auto' ? toUser(el.attrs.ry, 'y', vp, s.fontSize) : null;
        let rx = rxA !== null && rxA >= 0 ? rxA : null;
        let ry = ryA !== null && ryA >= 0 ? ryA : null;
        if (rx === null) rx = ry ?? 0;
        if (ry === null) ry = rx;
        rx = Math.min(rx, w / 2);
        ry = Math.min(ry, h / 2);
        return rx > 0 && ry > 0 ? roundRectCommands(x, y, w, h, rx, ry) : rectCommands(x, y, w, h);
      }
      case 'circle': {
        const r = L('r', 'o');
        if (!(r > 0)) return null;
        return ellipseCommands(L('cx', 'x'), L('cy', 'y'), r, r);
      }
      case 'ellipse': {
        let rx = el.attrs.rx !== undefined && el.attrs.rx !== 'auto' ? L('rx', 'x') : NaN;
        let ry = el.attrs.ry !== undefined && el.attrs.ry !== 'auto' ? L('ry', 'y') : NaN;
        if (Number.isNaN(rx)) rx = ry;
        if (Number.isNaN(ry)) ry = rx;
        if (!(rx > 0) || !(ry > 0)) return null;
        return ellipseCommands(L('cx', 'x'), L('cy', 'y'), rx, ry);
      }
      case 'line':
        return [
          { op: 'M', x: L('x1', 'x'), y: L('y1', 'y') },
          { op: 'L', x: L('x2', 'x'), y: L('y2', 'y') },
        ];
      case 'polyline':
      case 'polygon': {
        const pts = parseNumberList(el.attrs.points);
        if (pts.length < 4) return null;
        const cmds: PathCommand[] = [{ op: 'M', x: pts[0], y: pts[1] }];
        for (let k = 2; k + 1 < pts.length; k += 2) cmds.push({ op: 'L', x: pts[k], y: pts[k + 1] });
        if (el.local === 'polygon') cmds.push({ op: 'Z' });
        return cmds;
      }
      default:
        return null;
    }
  }

  convertShape(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    const cmds = this.shapeCommands(el, s, ctx.vp);
    if (!cmds || cmds.length < 2) return null;
    const T = this.elementTransform(el, s);
    const items: VectorItem[] = [];
    let geoBox: Box | null = null;
    const owner: PaintOwner = {
      bbox: () => {
        if (!geoBox) geoBox = commandsBox(cmds);
        return geoBox;
      },
      vp: ctx.vp,
    };
    let fillRes: ResolvedPaint = { paint: null, alpha: 1 };
    let strokeRes: ResolvedPaint = { paint: null, alpha: 1 };
    if (s.visible) {
      if (el.local !== 'line') fillRes = this.resolvePaint(s.fill, s, owner, ctx, el);
      if (s.strokeWidth > 0) strokeRes = this.resolvePaint(s.stroke, s, owner, ctx, el);
      const fillOpacity = s.fillOpacity * fillRes.alpha;
      const strokeOpacity = s.strokeOpacity * strokeRes.alpha;
      const fill = fillRes.paint && fillOpacity > 0 ? fillRes.paint : null;
      let stroke: VectorStroke | null = null;
      if (strokeRes.paint && strokeOpacity > 0) {
        let width = s.strokeWidth;
        if (s.nonScalingStroke) {
          const sc = matrixScale(multiplyMatrix2D(ctx.ctm, T));
          if (sc > 0) width /= sc;
          this.warn('vector-effect: non-scaling-stroke approximated at the imported size');
        }
        stroke = { paint: strokeRes.paint, width, lineCap: s.lineCap, lineJoin: s.lineJoin, miterLimit: s.miterLimit };
        if (strokeOpacity < 1) stroke.opacity = strokeOpacity;
        if (s.dash) {
          stroke.dash = s.dash.slice();
          if (s.dashOffset) stroke.dashOffset = s.dashOffset;
        }
      }
      if (fill || stroke) {
        const p: VectorPathItem = { type: 'path', commands: cmds, fill, stroke };
        if (fill && fillOpacity < 1) p.fillOpacity = fillOpacity;
        if (s.fillRule === 'evenodd') p.fillRule = 'evenodd';
        items.push(p);
      }
    }
    if (s.visible && MARKABLE.has(el.local) && (s.markerStart || s.markerMid || s.markerEnd)) {
      pushAll(items, this.markers(cmds, s, ctx, T, fillRes, strokeRes));
    }
    return this.finish(el, s, ctx, T, items);
  }

  // ------------------------------------------------------------ markers

  private markers(cmds: PathCommand[], s: CStyle, ctx: Ctx, T: Matrix2D, fillRes: ResolvedPaint, strokeRes: ResolvedPaint): VectorItem[] {
    if (ctx.markerDepth > 2) return [];
    const verts = markerVertices(cmds);
    if (!verts.length) return [];
    const out: VectorItem[] = [];
    const angleAt = (v: MarkerVertex): number => {
      if (v.inA !== null && v.outA !== null) {
        let d = v.outA - v.inA;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d <= -Math.PI) d += 2 * Math.PI;
        return v.inA + d / 2;
      }
      return v.inA ?? v.outA ?? 0;
    };
    const place = (id: string, v: MarkerVertex, isStart: boolean): void => {
      const m = this.ids.get(id);
      if (!m || m.local !== 'marker') {
        this.warn(`marker #${shorten(id, 40)} not found`);
        return;
      }
      const ms = this.styleInTree(m);
      const vp = ctx.vp;
      const mw = toUser(m.attrs.markerWidth ?? '3', 'x', vp, ms.fontSize) ?? 3;
      const mh = toUser(m.attrs.markerHeight ?? '3', 'y', vp, ms.fontSize) ?? 3;
      if (!(mw > 0) || !(mh > 0)) return;
      const vb = parseViewBox(m.attrs.viewBox);
      const VB = viewportTransform(vb, parseAspectRatio(m.attrs.preserveAspectRatio), 0, 0, mw, mh);
      const refCoord = (raw: string | undefined, axis: 'x' | 'y'): number => {
        const t = (raw ?? '0').trim();
        const extent = vb ? (axis === 'x' ? vb.width : vb.height) : axis === 'x' ? mw : mh;
        const origin = vb ? (axis === 'x' ? vb.x : vb.y) : 0;
        if (t === 'left' || t === 'top') return origin;
        if (t === 'center') return origin + extent / 2;
        if (t === 'right' || t === 'bottom') return origin + extent;
        const l = parseLengthUnit(t);
        if (l && l.unit === '%') return origin + (l.value / 100) * extent;
        return toUser(t, axis, vp, ms.fontSize) ?? 0;
      };
      const [rx, ry] = applyMatrix2D(VB, refCoord(m.attrs.refX, 'x'), refCoord(m.attrs.refY, 'y'));
      const units = m.attrs.markerUnits === 'userSpaceOnUse' ? 1 : s.strokeWidth;
      const orient = (m.attrs.orient ?? '0').trim();
      let deg: number;
      if (orient === 'auto') deg = (angleAt(v) * 180) / Math.PI;
      else if (orient === 'auto-start-reverse') deg = (angleAt(v) * 180) / Math.PI + (isStart ? 180 : 0);
      else {
        const l = parseLengthUnit(orient);
        deg = !l ? 0 : l.unit === 'rad' ? (l.value * 180) / Math.PI : l.unit === 'turn' ? l.value * 360 : l.unit === 'grad' ? l.value * 0.9 : l.value;
      }
      const M = mul(translateM(v.x, v.y), rotateM(deg), scaleM(units, units), translateM(-rx, -ry));
      const innerCtx: Ctx = {
        ...ctx,
        style: ms,
        ctm: mul(ctx.ctm, T, M, VB),
        vp: vb ? { w: vb.width, h: vb.height } : { w: mw, h: mh },
        depth: ctx.depth + 1,
        contextFill: fillRes,
        contextStroke: strokeRes,
        markerDepth: ctx.markerDepth + 1,
      };
      const items = this.convertChildren(m, innerCtx);
      if (!items.length) return;
      if (ms.overflowVisible === true) {
        out.push({ type: 'group', transform: multiplyMatrix2D(M, VB), items });
      } else {
        out.push({ type: 'group', transform: M, clip: { commands: rectCommands(0, 0, mw, mh) }, items: [{ type: 'group', transform: VB, items }] });
      }
    };
    if (s.markerStart) place(s.markerStart, verts[0], true);
    if (s.markerMid) for (let k = 1; k < verts.length - 1; k++) place(s.markerMid, verts[k], false);
    if (s.markerEnd) place(s.markerEnd, verts[verts.length - 1], false);
    return out;
  }

  // ------------------------------------------------------------ text

  convertText(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    const T = this.elementTransform(el, s);
    const items = this.layoutText(el, s, ctx);
    return this.finish(el, s, ctx, T, items);
  }

  private layoutText(textEl: XmlElement, textStyle: CStyle, ctx: Ctx): VectorItem[] {
    interface PosState {
      x: number[];
      y: number[];
      dx: number[];
      dy: number[];
      idx: number;
    }
    interface Ch {
      ch: string;
      st: CStyle;
      x?: number;
      y?: number;
      dx: number;
      dy: number;
      src: XmlElement;
    }
    const chars: Ch[] = [];
    const active: PosState[] = [];
    let lastWasSpace = true; // drops leading spaces in default xml:space mode
    let pendingAbs: { x: number; y: number } | null = null;
    const vp = ctx.vp;
    const lengthList = (raw: string | undefined, axis: 'x' | 'y', st: CStyle): number[] => {
      if (!raw) return [];
      const out: number[] = [];
      for (const part of raw.trim().split(/[\s,]+/)) {
        if (!part) continue;
        const v = toUser(part, axis, vp, st.fontSize);
        if (v === null) break;
        out.push(v);
      }
      return out;
    };
    const pushChar = (c: string, st: CStyle, src: XmlElement): void => {
      const ch: Ch = { ch: c, st, dx: 0, dy: 0, src };
      let gotX = false;
      let gotY = false;
      let gotDx = false;
      let gotDy = false;
      for (let k = active.length - 1; k >= 0; k--) {
        const a = active[k];
        if (!gotX && a.idx < a.x.length) {
          ch.x = a.x[a.idx];
          gotX = true;
        }
        if (!gotY && a.idx < a.y.length) {
          ch.y = a.y[a.idx];
          gotY = true;
        }
        if (!gotDx && a.idx < a.dx.length) {
          ch.dx = a.dx[a.idx];
          gotDx = true;
        }
        if (!gotDy && a.idx < a.dy.length) {
          ch.dy = a.dy[a.idx];
          gotDy = true;
        }
      }
      for (const a of active) a.idx++;
      if (pendingAbs) {
        if (ch.x === undefined) ch.x = pendingAbs.x;
        if (ch.y === undefined) ch.y = pendingAbs.y;
        pendingAbs = null;
      }
      chars.push(ch);
    };
    let warnedRotate = false;
    const walk = (node: XmlElement, st: CStyle, depth: number): void => {
      if (depth > 32) return;
      const ps: PosState = {
        x: lengthList(node.attrs.x, 'x', st),
        y: lengthList(node.attrs.y, 'y', st),
        dx: lengthList(node.attrs.dx, 'x', st),
        dy: lengthList(node.attrs.dy, 'y', st),
        idx: 0,
      };
      const hasPos = ps.x.length + ps.y.length + ps.dx.length + ps.dy.length > 0;
      if (hasPos) active.push(ps);
      if (node.attrs.rotate && !warnedRotate) {
        warnedRotate = true;
        this.warn('per-glyph text rotate ignored');
      }
      if (node.local === 'textPath') {
        this.warn('text on a path (textPath) converted to plain text');
        const h = getHref(node);
        const path = h && h.startsWith('#') ? this.ids.get(h.slice(1)) : undefined;
        if (path) {
          const pc = this.shapeCommands(path, this.styleInTree(path), vp);
          const first = pc && pc[0];
          if (first && first.op === 'M') {
            const pt = path.attrs.transform ? applyMatrix2D(parseTransform(path.attrs.transform) ?? IDENTITY_MATRIX, first.x, first.y) : [first.x, first.y];
            pendingAbs = { x: pt[0], y: pt[1] };
          }
        }
      }
      for (const c of node.children) {
        if (isEl(c)) {
          if (!c.svg) continue;
          const l = c.local;
          if (l === 'tspan' || l === 'a' || l === 'textPath' || l === 'altGlyph') {
            const cs = this.computeStyle(c, st, vp);
            if (!cs.display) continue;
            walk(c, cs, depth + 1);
          } else if (l === 'tref') this.warn('<tref> text references ignored');
          continue;
        }
        const text = c.text;
        for (const cp of text) {
          let ch = cp;
          if (ch === '\n' || ch === '\r' || ch === '\t') ch = ' ';
          if (!st.preserveSpace) {
            if (ch === ' ') {
              if (lastWasSpace) continue;
              lastWasSpace = true;
            } else lastWasSpace = false;
          } else lastWasSpace = ch === ' ';
          pushChar(ch, st, node);
        }
      }
      if (hasPos) active.pop();
    };
    walk(textEl, textStyle, 0);
    // Trim trailing collapsible spaces.
    while (chars.length && chars[chars.length - 1].ch === ' ' && !chars[chars.length - 1].st.preserveSpace) chars.pop();
    if (!chars.length) return [];
    if (textStyle.letterSpacing) this.warn('letter-spacing ignored');

    interface Run {
      text: string;
      st: CStyle;
      x: number;
      y: number;
      width: number;
      chunk: number;
      src: XmlElement;
    }
    const runs: Run[] = [];
    let curX = 0;
    let curY = 0;
    let chunk = 0;
    let run: Run | null = null;
    for (const c of chars) {
      const abs = c.x !== undefined || c.y !== undefined;
      const shift = c.dx !== 0 || c.dy !== 0;
      if (!run || abs || shift || c.st !== run.st || c.src !== run.src) {
        if (abs && runs.length) chunk++;
        run = { text: '', st: c.st, x: (c.x ?? curX) + c.dx, y: (c.y ?? curY) + c.dy, width: 0, chunk, src: c.src };
        runs.push(run);
        curX = run.x;
        curY = run.y;
      }
      run.text += c.ch;
      const adv = estimateTextWidth(c.ch, c.st.fontSize, c.st.fontWeight >= 600);
      run.width += adv;
      curX += adv;
    }
    // Anchor whole chunks: single-run chunks keep the anchor (exact in any renderer); multi-run
    // chunks are laid out from their start using estimated advances.
    const out: VectorItem[] = [];
    let k = 0;
    while (k < runs.length) {
      let e = k;
      while (e + 1 < runs.length && runs[e + 1].chunk === runs[k].chunk) e++;
      const anchor = runs[k].st.textAnchor;
      let shiftX = 0;
      let keepAnchor = true;
      const inked: Run[] = [];
      for (let r = k; r <= e; r++) if (runs[r].text.trim()) inked.push(runs[r]);
      if (inked.length > 1 && anchor !== 'start') {
        const first = inked[0];
        const lastRun = inked[inked.length - 1];
        const extent = lastRun.x + lastRun.width - first.x;
        // runs were laid out from the chunk's anchor point; centre / end-align the inked extent on it
        shiftX = runs[k].x - first.x - (anchor === 'middle' ? extent / 2 : extent);
        keepAnchor = false;
      }
      for (let r = k; r <= e; r++) {
        const R = runs[r];
        if (!R.st.visible || !R.text.trim()) continue;
        const item = this.textItem(R.text, R.x + shiftX, R.y - R.st.baselineShift, R.st, keepAnchor ? anchor : 'start', ctx, R.src);
        if (item) out.push(item);
      }
      k = e + 1;
    }
    return out;
  }

  private textItem(text: string, x: number, y: number, st: CStyle, anchor: 'start' | 'middle' | 'end', ctx: Ctx, src: XmlElement): VectorTextItem | null {
    if (!(st.fontSize > 0)) return null;
    const font = normalizeFontFamily(st.fontFamily);
    const bold = st.fontWeight >= 600 || font.bold;
    const item: VectorTextItem = { type: 'text', x, y: y + baselineOffset(st.domBaseline) * st.fontSize, text, fontSize: st.fontSize };
    if (font.family) item.fontFamily = font.family;
    item.fontWeight = bold ? 'bold' : 'normal';
    item.fontStyle = st.fontStyle === 'italic' || font.italic ? 'italic' : 'normal';
    if (anchor !== 'start') item.anchor = anchor;
    const owner: PaintOwner = { bbox: () => textItemBox(item), vp: ctx.vp };
    const fillRes = this.resolvePaint(st.fill, st, owner, ctx, src);
    const hasStroke = st.stroke.k !== 'none' && st.strokeWidth > 0;
    if (fillRes.paint && st.fillOpacity * fillRes.alpha > 0) {
      item.fill = fillRes.paint;
      const fo = st.fillOpacity * fillRes.alpha;
      if (fo < 1) item.fillOpacity = fo;
      if (hasStroke) this.warn('text outline (stroke) dropped; only the text fill is kept');
    } else if (hasStroke) {
      const sr = this.resolvePaint(st.stroke, st, owner, ctx, src);
      if (!sr.paint) return null;
      this.warn('outlined (stroke-only) text drawn filled with its stroke colour');
      item.fill = sr.paint;
      const so = st.strokeOpacity * sr.alpha;
      if (so < 1) item.fillOpacity = so;
    } else return null;
    const sid = src.local !== 'text' ? sourceIdOf(src) : undefined;
    if (sid) item.sourceId = sid;
    return item;
  }

  /** Inkscape 0.92 flowed text: lines placed at the top of the flow region, no wrapping. */
  convertFlowRoot(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    let region: { x: number; y: number; w: number } | null = null;
    for (const c of el.children) {
      if (!isEl(c) || c.local !== 'flowRegion') continue;
      for (const r of c.children) {
        if (isEl(r) && r.local === 'rect') {
          const rs = this.computeStyle(r, s, ctx.vp);
          region = { x: this.len(r, 'x', 'x', ctx.vp, rs), y: this.len(r, 'y', 'y', ctx.vp, rs), w: this.len(r, 'width', 'x', ctx.vp, rs) };
          break;
        }
      }
    }
    if (!region) {
      this.warn('flowed text (flowRoot) without a rectangular region skipped');
      return null;
    }
    this.warn('Inkscape flowed text (flowRoot) approximated as lines without wrapping — use Text ▸ Convert to Text in Inkscape for exact layout');
    const items: VectorItem[] = [];
    let y = region.y;
    for (const c of el.children) {
      if (!isEl(c) || !(c.local === 'flowPara' || c.local === 'flowDiv')) continue;
      const ps = this.computeStyle(c, s, ctx.vp);
      let text = '';
      walkElements(c, (e) => {
        for (const t of e.children) if (!isEl(t)) text += t.text;
      });
      text = text.replace(/\s+/g, ' ').trim();
      y += ps.fontSize * (items.length === 0 ? 1 : 1.25);
      if (!text) continue;
      const align = (this.cascade(c).get('text-align') ?? this.cascade(el).get('text-align') ?? 'start').toLowerCase();
      const anchor = align === 'center' ? 'middle' : align === 'end' || align === 'right' ? 'end' : 'start';
      const x = anchor === 'middle' ? region.x + region.w / 2 : anchor === 'end' ? region.x + region.w : region.x;
      const it = this.textItem(text, x, y, ps, anchor, ctx, c);
      if (it) items.push(it);
    }
    return this.finish(el, s, ctx, this.elementTransform(el, s), items);
  }

  // ------------------------------------------------------------ images

  imageInfo(el: XmlElement): EmbeddedImage | null {
    if (this.imageCache.has(el)) return this.imageCache.get(el) ?? null;
    const href = getHref(el);
    let info: EmbeddedImage | null = null;
    if (href && /^\s*data:/i.test(href.slice(0, 16))) {
      info = readDataImage(href);
      if (!info) this.warn(`embedded picture on ${describeElement(el)} could not be decoded`);
    } else if (!href) {
      this.warn(`${describeElement(el)} has no embedded picture (linked files are not imported; embed images before exporting)`);
    }
    this.imageCache.set(el, info);
    return info;
  }

  convertImage(el: XmlElement, s: CStyle, ctx: Ctx): VectorItem | null {
    if (!s.visible) return null;
    const info = this.imageInfo(el);
    if (!info) return null;
    const vp = ctx.vp;
    const x = this.len(el, 'x', 'x', vp, s);
    const y = this.len(el, 'y', 'y', vp, s);
    const wRaw = el.attrs.width;
    const hRaw = el.attrs.height;
    let w = wRaw === undefined || wRaw === 'auto' ? NaN : (toUser(wRaw, 'x', vp, s.fontSize) ?? NaN);
    let h = hRaw === undefined || hRaw === 'auto' ? NaN : (toUser(hRaw, 'y', vp, s.fontSize) ?? NaN);
    const pw = info.width;
    const ph = info.height;
    if (Number.isNaN(w) && Number.isNaN(h)) {
      w = pw;
      h = ph;
    } else if (Number.isNaN(w)) w = ph > 0 ? (h * pw) / ph : 0;
    else if (Number.isNaN(h)) h = pw > 0 ? (w * ph) / pw : 0;
    if (!(w > 0) || !(h > 0)) return null;
    const par = parseAspectRatio(el.attrs.preserveAspectRatio);
    let rx = x;
    let ry = y;
    let rw = w;
    let rh = h;
    let clip: VectorClip | undefined;
    if (pw > 0 && ph > 0 && !par.none) {
      const sc = par.slice ? Math.max(w / pw, h / ph) : Math.min(w / pw, h / ph);
      rw = pw * sc;
      rh = ph * sc;
      rx = x + (w - rw) * par.ax;
      ry = y + (h - rh) * par.ay;
      if (par.slice && (rw > w + 1e-9 || rh > h + 1e-9)) clip = { commands: rectCommands(x, y, w, h) };
    }
    const usable = (info.kind === 'png' || info.kind === 'jpeg') && pw > 0 && ph > 0;
    const img: VectorImageItem = {
      type: 'image',
      x: rx,
      y: ry,
      width: rw,
      height: rh,
      href: usable ? info.href : '',
      mimeType: info.kind === 'jpeg' ? 'image/jpeg' : 'image/png',
      pixelWidth: Math.max(1, pw),
      pixelHeight: Math.max(1, ph),
    };
    const item: VectorItem = clip ? { type: 'group', clip, items: [img] } : img;
    return this.finish(el, s, ctx, this.elementTransform(el, s), [item]);
  }

  // ------------------------------------------------------------ raster placeholders

  /**
   * Drop shadows / outer glows: when the filter composites `SourceGraphic` on top of everything
   * else, only the effect layer is rasterised (a fragment whose filter omits the source) and the
   * element itself stays vector on top of it.
   */
  private shadowSplit(el: XmlElement, s: CStyle): { filterDesc: string; last: XmlElement; replacement: string } | null {
    if (!s.filter || s.mask) return null;
    const id = urlId(s.filter);
    const fe = id !== null ? this.ids.get(id) : undefined;
    if (!fe || fe.local !== 'filter') return null;
    const l = el.local;
    if ((SHAPES.has(l) || l === 'text') && (this.paintNeedsRaster(s.fill) || this.paintNeedsRaster(s.stroke))) return null;
    if (l === 'image') return null;
    const prims = fe.children.filter((c): c is XmlElement => isEl(c) && c.svg);
    if (prims.length < 2) return null;
    const last = prims[prims.length - 1];
    let replacement: string | null = null;
    if (last.local === 'feMerge') {
      const nodes = last.children.filter((c): c is XmlElement => isEl(c) && c.local === 'feMergeNode');
      if (nodes.length >= 2 && (nodes[nodes.length - 1].attrs.in ?? '').trim() === 'SourceGraphic') {
        replacement = `<feMerge>${nodes
          .slice(0, -1)
          .map((nd) => `<feMergeNode in="${escAttr(nd.attrs.in ?? '')}"/>`)
          .join('')}</feMerge>`;
      }
    } else if (
      (last.local === 'feComposite' && (last.attrs.operator ?? 'over') === 'over') ||
      (last.local === 'feBlend' && (last.attrs.mode ?? 'normal') === 'normal')
    ) {
      if ((last.attrs.in ?? '').trim() === 'SourceGraphic' && last.attrs.in2) replacement = `<feMerge><feMergeNode in="${escAttr(last.attrs.in2)}"/></feMerge>`;
    }
    if (!replacement) return null;
    const desc = this.filterDescription(s.filter);
    return desc ? { filterDesc: desc, last, replacement } : null;
  }

  private convertSplitShadow(el: XmlElement, s: CStyle, ctx: Ctx, split: { filterDesc: string; last: XmlElement; replacement: string }): VectorItem | null {
    const under = this.placeholder(el, s, ctx, `${split.filterDesc} (shadow/glow layer only; the element itself stays vector)`, new Map([[split.last, split.replacement]]));
    const vector = this.convertElement(el, { ...ctx, ignoreFilterOn: el });
    if (!under) return vector;
    if (!vector) return under;
    return { type: 'group', items: [under, vector] };
  }

  placeholder(el: XmlElement, s: CStyle, ctx: Ctx, reason: string, overrides?: Map<XmlElement, string>): VectorItem | null {
    const desc = `${describeElement(el)} uses ${reason}`;
    this.silent++;
    let geo: VectorItem | null;
    try {
      geo = this.convertElement(el, { ...ctx, geometryOnly: true });
    } finally {
      this.silent--;
    }
    if (!geo) return null;
    const content = emptyBox();
    addItemsToBox(content, [geo], ctx.ctm, true);
    if (!boxValid(content)) return null;
    let region = content;
    if (s.filter) region = this.filterRegion(s.filter, geo, ctx, content);
    const bbox = { x: region.x0, y: region.y0, width: region.x1 - region.x0, height: region.y1 - region.y0 };
    if (!(bbox.width > 0) || !(bbox.height > 0)) return null;
    const inv = invertMatrix2D(ctx.ctm);
    if (!inv) return null;
    const placeholderId = `svg-raster-${++this.rasterSeq}`;
    this.overrides = overrides ?? null;
    let svgFragment: string;
    try {
      svgFragment = this.buildFragment(el, ctx, bbox);
    } finally {
      this.overrides = null;
    }
    this.pending.push({ placeholderId, svgFragment, bbox, reason: desc });
    this.rasterized.push(desc);
    const item: VectorImageItem = {
      type: 'image',
      x: bbox.x,
      y: bbox.y,
      width: bbox.width,
      height: bbox.height,
      href: '',
      mimeType: 'image/png',
      pixelWidth: 0,
      pixelHeight: 0,
      rasterizedFrom: desc,
      sourceId: placeholderId,
    };
    if (!isIdentity(inv)) item.transform = inv;
    return item;
  }

  /** Filter effects region in drawing space (defaults: bbox −10 % / 120 %). */
  private filterRegion(filter: string, geo: VectorItem, ctx: Ctx, content: Box): Box {
    const id = urlId(filter);
    const fe = id !== null ? this.ids.get(id) : undefined;
    const elM = composeOpt(ctx.ctm, geo.transform);
    if (!fe || fe.local !== 'filter') {
      // CSS filter function (drop-shadow / blur): pad generously.
      const pad = 0.15 * Math.max(content.x1 - content.x0, content.y1 - content.y0);
      return { x0: content.x0 - pad, y0: content.y0 - pad, x1: content.x1 + pad, y1: content.y1 + pad };
    }
    const local = emptyBox();
    addItemsToBox(local, [{ ...geo, transform: undefined } as VectorItem], IDENTITY_MATRIX, false);
    if (!boxValid(local)) return content;
    const bw = local.x1 - local.x0;
    const bh = local.y1 - local.y0;
    let rx: number;
    let ry: number;
    let rw: number;
    let rh: number;
    if (fe.attrs.filterUnits === 'userSpaceOnUse') {
      const st = this.styleInTree(fe);
      rx = toUser(fe.attrs.x ?? '-10%', 'x', ctx.vp, st.fontSize) ?? local.x0;
      ry = toUser(fe.attrs.y ?? '-10%', 'y', ctx.vp, st.fontSize) ?? local.y0;
      rw = toUser(fe.attrs.width ?? '120%', 'x', ctx.vp, st.fontSize) ?? bw;
      rh = toUser(fe.attrs.height ?? '120%', 'y', ctx.vp, st.fontSize) ?? bh;
    } else {
      rx = local.x0 + parseFraction(fe.attrs.x, -0.1) * bw;
      ry = local.y0 + parseFraction(fe.attrs.y, -0.1) * bh;
      rw = parseFraction(fe.attrs.width, 1.2) * bw;
      rh = parseFraction(fe.attrs.height, 1.2) * bh;
    }
    if (!(rw > 0) || !(rh > 0)) return content;
    const out = emptyBox();
    addTransformedRect(out, elM, rx, ry, rx + rw, ry + rh);
    return out;
  }

  private inheritedStyleCss(s: CStyle, refs: Set<string>): string {
    const paintCss = (p: Paint, which: 'fill' | 'stroke'): string => {
      switch (p.k) {
        case 'none':
          return 'none';
        case 'color':
          return colorCss(p.c);
        case 'current':
          return 'currentColor';
        case 'url': {
          refs.add(p.id);
          const fb = p.fb ? ` ${paintCss(p.fb, which)}` : '';
          return `url(#${p.id})${fb}`;
        }
        case 'ctx':
          return which === 'fill' ? 'context-fill' : 'context-stroke';
      }
    };
    const parts = [
      `fill:${paintCss(s.fill, 'fill')}`,
      `fill-opacity:${num(s.fillOpacity)}`,
      `fill-rule:${s.fillRule}`,
      `stroke:${paintCss(s.stroke, 'stroke')}`,
      `stroke-width:${num(s.strokeWidth)}`,
      `stroke-opacity:${num(s.strokeOpacity)}`,
      `stroke-linecap:${s.lineCap}`,
      `stroke-linejoin:${s.lineJoin}`,
      `stroke-miterlimit:${num(s.miterLimit)}`,
      `stroke-dasharray:${s.dash ? s.dash.map(num).join(' ') : 'none'}`,
      `stroke-dashoffset:${num(s.dashOffset)}`,
      `font-size:${num(s.fontSize)}px`,
      `font-weight:${s.fontWeight}`,
      `font-style:${s.fontStyle}`,
      `text-anchor:${s.textAnchor}`,
      `visibility:${s.visible ? 'visible' : 'hidden'}`,
      `color:${colorCss(s.color)}`,
      `clip-rule:${s.clipRule}`,
    ];
    if (s.fontFamily) parts.push(`font-family:${s.fontFamily.replace(/[;{}<>]/g, '')}`);
    for (const [k, v] of [
      ['marker-start', s.markerStart],
      ['marker-mid', s.markerMid],
      ['marker-end', s.markerEnd],
    ] as const) {
      if (v) {
        refs.add(v);
        parts.push(`${k}:url(#${v})`);
      }
    }
    return parts.join(';');
  }

  private collectRefs(el: XmlElement, refs: Set<string>): void {
    walkElements(el, (e) => {
      if (!e.svg) return false;
      for (const k in e.attrs) {
        const v = e.attrs[k];
        if (k === 'href' || k.endsWith(':href')) {
          if (v.trim().startsWith('#')) refs.add(v.trim().slice(1));
        } else if (v.length < 2000 && v.indexOf('url(') !== -1) collectUrlIds(v, refs);
      }
      for (const v of this.cascade(e).values()) if (v.indexOf('url(') !== -1) collectUrlIds(v, refs);
      return true;
    });
  }

  /** Standalone SVG for one element: defs it references + the element under its parent CTM. */
  buildFragment(el: XmlElement, ctx: Ctx, bbox: { x: number; y: number; width: number; height: number }): string {
    const refs = new Set<string>();
    const wrapperStyle = this.inheritedStyleCss(ctx.style, refs);
    this.collectRefs(el, refs);
    const defs: XmlElement[] = [];
    const seen = new Set<XmlElement>();
    const queue = [...refs];
    while (queue.length) {
      const id = queue.shift() as string;
      const t = this.ids.get(id);
      if (!t || seen.has(t) || isDescendantOrSelf(t, el) || isDescendantOrSelf(el, t)) continue;
      seen.add(t);
      defs.push(t);
      const more = new Set<string>();
      this.collectRefs(t, more);
      for (const m of more) queue.push(m);
      if (defs.length > 500) break;
    }
    const out: string[] = [
      `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" version="1.1" viewBox="${num(bbox.x)} ${num(bbox.y)} ${num(bbox.width)} ${num(bbox.height)}" width="${num(bbox.width)}" height="${num(bbox.height)}" preserveAspectRatio="none">`,
    ];
    if (defs.length) {
      out.push('<defs>');
      for (const d of defs) this.serializeInlined(d, out, 0);
      out.push('</defs>');
    }
    const m = ctx.ctm;
    out.push(
      `<g transform="matrix(${m.map(num).join(' ')})" style="${escAttr(wrapperStyle)}"${ctx.style.preserveSpace ? ' xml:space="preserve"' : ''}>`,
    );
    this.serializeInlined(el, out, 0);
    out.push('</g></svg>');
    return out.join('');
  }

  /** Serialise an element with its cascaded CSS written inline (so the fragment needs no style sheet). */
  private serializeInlined(el: XmlElement, out: string[], depth: number): void {
    if (!el.svg || depth > MAX_XML_DEPTH) return;
    const override = this.overrides?.get(el);
    if (override !== undefined) {
      out.push(override);
      return;
    }
    const casc = this.cascade(el);
    out.push('<', el.local);
    for (const k in el.attrs) {
      if (k === 'style' || k === 'class' || PRESENTATION_ATTRIBUTES.has(k) || k === 'xmlns' || k.startsWith('xmlns:')) continue;
      const colon = k.indexOf(':');
      let name = k;
      if (colon !== -1) {
        const local = k.slice(colon + 1);
        if (local === 'href') name = 'xlink:href';
        else if (k === 'xml:space') name = k;
        else continue;
      }
      out.push(' ', name, '="', escAttr(el.attrs[k]), '"');
    }
    if (casc.size) {
      const decls: string[] = [];
      for (const [p, v] of casc) decls.push(`${p}:${v}`);
      out.push(' style="', escAttr(decls.join(';')), '"');
    }
    if (!el.children.length) {
      out.push('/>');
      return;
    }
    out.push('>');
    for (const c of el.children) {
      if (isEl(c)) this.serializeInlined(c, out, depth + 1);
      else if (el.local !== 'style') out.push(escText(c.text));
    }
    out.push('</', el.local, '>');
  }
}

/** Approximate distance (in em, y down) from a dominant-baseline reference point to the alphabetic baseline. */
function baselineOffset(b: string): number {
  switch (b) {
    case 'middle':
      return 0.27;
    case 'central':
    case 'mathematical':
      return 0.35;
    case 'hanging':
      return 0.8;
    case 'text-before-edge':
    case 'text-top':
    case 'before-edge':
      return 0.9;
    case 'text-after-edge':
    case 'text-bottom':
    case 'after-edge':
    case 'ideographic':
      return -0.21;
    default:
      return 0;
  }
}

function colorCss(c: ColorV): string {
  if (c.a >= 1) return c.hex;
  const r = parseInt(c.hex.slice(1, 3), 16);
  const g = parseInt(c.hex.slice(3, 5), 16);
  const b = parseInt(c.hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${num(c.a)})`;
}

function collectUrlIds(v: string, refs: Set<string>): void {
  let k = v.indexOf('url(');
  while (k !== -1) {
    const close = v.indexOf(')', k);
    if (close === -1) break;
    const id = urlId(v.slice(k, close + 1));
    if (id) refs.add(id);
    k = v.indexOf('url(', close);
  }
}

interface MarkerVertex {
  x: number;
  y: number;
  inA: number | null;
  outA: number | null;
}

function dirAngle(x0: number, y0: number, pts: Array<[number, number]>): number | null {
  for (const [x, y] of pts) {
    if (Math.abs(x - x0) > 1e-12 || Math.abs(y - y0) > 1e-12) return Math.atan2(y - y0, x - x0);
  }
  return null;
}

/** Vertices of a path with incoming / outgoing tangent angles (for markers). */
function markerVertices(cmds: readonly PathCommand[]): MarkerVertex[] {
  const v: MarkerVertex[] = [];
  let cx = 0;
  let cy = 0;
  let startIdx = -1;
  for (const c of cmds) {
    const last = v[v.length - 1];
    switch (c.op) {
      case 'M':
        v.push({ x: c.x, y: c.y, inA: null, outA: null });
        startIdx = v.length - 1;
        cx = c.x;
        cy = c.y;
        break;
      case 'L': {
        const a = dirAngle(cx, cy, [[c.x, c.y]]);
        if (last && a !== null) last.outA = a;
        v.push({ x: c.x, y: c.y, inA: a ?? last?.inA ?? null, outA: null });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'C': {
        const a0 = dirAngle(cx, cy, [
          [c.x1, c.y1],
          [c.x2, c.y2],
          [c.x, c.y],
        ]);
        const a1 = dirAngle(c.x, c.y, [
          [c.x2, c.y2],
          [c.x1, c.y1],
          [cx, cy],
        ]);
        if (last && a0 !== null) last.outA = a0;
        v.push({ x: c.x, y: c.y, inA: a1 === null ? null : a1 + Math.PI, outA: null });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Q': {
        const a0 = dirAngle(cx, cy, [
          [c.x1, c.y1],
          [c.x, c.y],
        ]);
        const a1 = dirAngle(c.x, c.y, [
          [c.x1, c.y1],
          [cx, cy],
        ]);
        if (last && a0 !== null) last.outA = a0;
        v.push({ x: c.x, y: c.y, inA: a1 === null ? null : a1 + Math.PI, outA: null });
        cx = c.x;
        cy = c.y;
        break;
      }
      case 'Z': {
        if (startIdx < 0) break;
        const s = v[startIdx];
        const a = dirAngle(cx, cy, [[s.x, s.y]]);
        if (last && a !== null) last.outA = a;
        const closingIn = a ?? last?.inA ?? null;
        v.push({ x: s.x, y: s.y, inA: closingIn, outA: s.outA });
        s.inA = closingIn;
        cx = s.x;
        cy = s.y;
        break;
      }
    }
  }
  return v;
}

// ============================================================================
// Public entry points
// ============================================================================

function absoluteLengthMm(v: string | undefined, pxPerInch: number): number | null {
  const l = parseLengthUnit(v);
  if (!l || !(l.value > 0)) return null;
  switch (l.unit) {
    case '':
    case 'px':
      return (l.value / pxPerInch) * 25.4;
    case 'pt':
      return (l.value / 72) * 25.4;
    case 'pc':
      return (l.value / 6) * 25.4;
    case 'mm':
      return l.value;
    case 'cm':
      return l.value * 10;
    case 'in':
      return l.value * 25.4;
    case 'q':
      return l.value / 4;
    default:
      return null;
  }
}

/**
 * Convert an SVG document into a `VectorDrawing`. Elements that cannot be expressed as vector
 * (filters, masks, pattern fills, GIF/WebP pictures) become placeholder images listed in
 * `pendingRasters`; rasterise their fragments and call `applyRasterFallbacks`.
 *
 * Throws only when the text contains no `<svg>` element at all.
 */
export function parseSvgDiagram(svgText: string): ParsedSvgDiagram {
  const parsed = parseXml(svgText);
  const removed = new NoteList();
  sanitizeTree(parsed.doc, removed);
  const ns = collectNamespaces(parsed.doc);
  markSvgElements(parsed.doc, ns);
  const root = findSvgRoot(parsed.doc);
  if (!root) throw new Error('Not an SVG file: no <svg> element found');

  const ids = new Map<string, XmlElement>();
  const sheet = new StyleSheet();
  walkElements(parsed.doc, (el) => {
    const id = el.attrs.id;
    if (id && !ids.has(id)) ids.set(id, el);
    if (el.svg && el.local === 'style') {
      const type = (el.attrs.type ?? 'text/css').toLowerCase();
      if (!type || type.includes('css')) {
        let text = '';
        for (const c of el.children) if (!isEl(c)) text += c.text;
        sheet.add(text);
      }
    }
    return true;
  });

  const sourceApp = detectSourceApp(parsed, root, ns, svgText);
  const isIllustrator = sourceApp?.startsWith('Adobe Illustrator') ?? false;

  // ---- root viewport / physical size
  const vb = parseViewBox(root.attrs.viewBox);
  const wl = parseLengthUnit(root.attrs.width);
  const hl = parseLengthUnit(root.attrs.height);
  // Illustrator writes "px" that are really points (72 per inch).
  const pxPerInch = (l: LenValue | null): number => (isIllustrator && l && (l.unit === 'px' || l.unit === '') ? 72 : 96);
  const wMm = absoluteLengthMm(root.attrs.width, pxPerInch(wl));
  const hMm = absoluteLengthMm(root.attrs.height, pxPerInch(hl));
  const warnings = new NoteList();
  let viewBox: ViewBox | null = null;
  let intrinsicW: number | undefined;
  let intrinsicH: number | undefined;
  if (vb) {
    viewBox = { ...vb };
    if (wMm !== null && hMm !== null) {
      intrinsicW = wMm;
      intrinsicH = hMm;
      const par = parseAspectRatio(root.attrs.preserveAspectRatio);
      const vpAspect = wMm / hMm;
      const vbAspect = vb.width / vb.height;
      if (!par.none && Math.abs(vpAspect / vbAspect - 1) > 1e-6) {
        // Expand (meet) or crop (slice) the viewBox to the viewport's aspect ratio.
        const widen = par.slice ? vpAspect < vbAspect : vpAspect > vbAspect;
        if (widen) {
          const nw = vb.height * vpAspect;
          viewBox = { x: vb.x - (nw - vb.width) * par.ax, y: vb.y, width: nw, height: vb.height };
        } else {
          const nh = vb.width / vpAspect;
          viewBox = { x: vb.x, y: vb.y - (nh - vb.height) * par.ay, width: vb.width, height: nh };
        }
      }
    } else if (wMm !== null) {
      intrinsicW = wMm;
      intrinsicH = (wMm * vb.height) / vb.width;
    } else if (hMm !== null) {
      intrinsicH = hMm;
      intrinsicW = (hMm * vb.width) / vb.height;
    } else if (isIllustrator) {
      // Illustrator user units are points.
      intrinsicW = (vb.width / 72) * 25.4;
      intrinsicH = (vb.height / 72) * 25.4;
    }
  } else if (wMm !== null && hMm !== null) {
    const wPx = toUser(root.attrs.width, 'x', { w: 0, h: 0 }, 16) ?? 0;
    const hPx = toUser(root.attrs.height, 'y', { w: 0, h: 0 }, 16) ?? 0;
    if (wPx > 0 && hPx > 0) viewBox = { x: 0, y: 0, width: wPx, height: hPx };
    intrinsicW = wMm;
    intrinsicH = hMm;
  }
  const rootVp: Viewport = viewBox
    ? { w: vb ? vb.width : viewBox.width, h: vb ? vb.height : viewBox.height }
    : { w: toUser(root.attrs.width, 'x', { w: 300, h: 150 }, 16) ?? 300, h: toUser(root.attrs.height, 'y', { w: 300, h: 150 }, 16) ?? 150 };

  const conv = new SvgConverter(root, ids, sheet, rootVp);
  const rootStyle = conv.computeStyle(root, DEFAULT_STYLE, rootVp);
  const ctx: Ctx = {
    style: rootStyle,
    ctm: [...IDENTITY_MATRIX] as Matrix2D,
    vp: rootVp,
    depth: 0,
    useStack: [],
    geometryOnly: false,
    contextFill: null,
    contextStroke: null,
    markerDepth: 0,
  };
  let items: VectorItem[] = [];
  if (rootStyle.display) {
    const T = parseTransform(rootStyle.cssTransform ?? root.attrs.transform) ?? IDENTITY_MATRIX;
    const children = conv.convertChildren(root, { ...ctx, ctm: T });
    if (children.length && (!isIdentity(T) || rootStyle.opacity < 1 || rootStyle.clipPath)) {
      const wrapped = conv.finish(root, rootStyle, ctx, T, children);
      items = wrapped ? [wrapped] : [];
    } else items = children;
  }
  if (!viewBox) {
    const b = emptyBox();
    addItemsToBox(b, items, IDENTITY_MATRIX, true);
    if (boxValid(b) && b.x1 > b.x0 && b.y1 > b.y0) viewBox = { x: b.x0, y: b.y0, width: b.x1 - b.x0, height: b.y1 - b.y0 };
    else viewBox = { x: 0, y: 0, width: rootVp.w, height: rootVp.h };
    warnings.add('the SVG declares no viewBox or absolute size; the drawing is framed to its content');
  }

  if (parsed.truncatedElements) warnings.add(`${parsed.truncatedElements} elements nested deeper than ${MAX_XML_DEPTH} levels were dropped`);
  if (parsed.entityBudgetExhausted) warnings.add('DTD entity expansion limit reached; some text may be missing');
  if (sheet.unsupportedSelectors) warnings.add(`${sheet.unsupportedSelectors} CSS selectors not supported (pseudo-classes / sibling combinators) were ignored`);
  for (const r of removed.list()) warnings.add(`removed unsafe content: ${r}`);
  for (const w of conv.warnings.list()) warnings.add(w);
  if (!items.length) warnings.add('the SVG contains no visible content');

  const drawing: VectorDrawing = { viewBox, items, warnings: warnings.list() };
  if (intrinsicW !== undefined && intrinsicH !== undefined && intrinsicW > 0 && intrinsicH > 0) {
    drawing.intrinsicWidthMm = intrinsicW;
    drawing.intrinsicHeightMm = intrinsicH;
  }
  if (conv.rasterized.length) drawing.rasterizedElements = conv.rasterized.slice();
  if (sourceApp) drawing.sourceApp = sourceApp;
  return { drawing, pendingRasters: conv.pending };
}

/**
 * Fill raster placeholders with the pictures the browser rendered from `PendingRaster`
 * fragments. Pure: returns a new drawing. Placeholders without a result are removed (with a
 * warning) so no empty pictures reach the exporters.
 */
export function applyRasterFallbacks(drawing: VectorDrawing, results: readonly RasterFallbackResult[]): VectorDrawing {
  const map = new Map<string, RasterFallbackResult>();
  for (const r of results) if (r && typeof r.placeholderId === 'string') map.set(r.placeholderId, r);
  const dropped: string[] = [];
  const isPlaceholder = (it: VectorItem): it is VectorImageItem =>
    it.type === 'image' && it.href === '' && it.rasterizedFrom !== undefined && it.sourceId !== undefined;
  const mapItems = (items: readonly VectorItem[], depth: number): VectorItem[] => {
    const out: VectorItem[] = [];
    for (const it of items) {
      if (isPlaceholder(it)) {
        const r = map.get(it.sourceId as string);
        if (r && typeof r.href === 'string' && /^data:image\/png[;,]/i.test(r.href) && r.pixelWidth > 0 && r.pixelHeight > 0) {
          out.push({ ...it, href: r.href, mimeType: 'image/png', pixelWidth: r.pixelWidth, pixelHeight: r.pixelHeight });
        } else dropped.push(it.rasterizedFrom as string);
      } else if (it.type === 'group') {
        out.push({ ...it, items: depth > MAX_RENDER_DEPTH + 20 ? it.items.slice() : mapItems(it.items, depth + 1) });
      } else out.push(it);
    }
    return out;
  };
  const items = mapItems(drawing.items, 0);
  const warnings = drawing.warnings.slice();
  if (dropped.length) {
    warnings.push(
      `${dropped.length} element(s) needing rasterisation could not be rendered and were left out: ${dropped.slice(0, 5).join('; ')}${dropped.length > 5 ? '; …' : ''}`,
    );
  }
  const out: VectorDrawing = { ...drawing, items, warnings };
  if (drawing.rasterizedElements) out.rasterizedElements = drawing.rasterizedElements.slice();
  return out;
}
